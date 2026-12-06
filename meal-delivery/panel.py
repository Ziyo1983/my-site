"""Веб-панель диетолога и администратора.

Запуск:  python panel.py   (затем открыть http://127.0.0.1:8000)
"""
import hmac
import os
import secrets
import time
from datetime import date, datetime, timedelta

from flask import (Flask, abort, flash, redirect, render_template, request,
                   session, url_for)

import assistant
import checklist
import config
import db
import intake
import tg

ENDING_SOON_DAYS = 3
MAX_LOGIN_FAILS = 10          # попыток входа
LOGIN_WINDOW_SECONDS = 600    # за 10 минут с одного адреса


def money(value):
    return f"{int(value):,}".replace(",", " ") + " сум"


def fmt_date(value):
    """'2026-12-06' или '2026-12-06 18:20:00' -> '06.12.2026'."""
    if not value:
        return ""
    return date.fromisoformat(str(value)[:10]).strftime("%d.%m.%Y")


def fmt_datetime(value):
    if not value:
        return ""
    return datetime.fromisoformat(str(value)).strftime("%d.%m.%Y %H:%M")


def create_app():
    app = Flask(__name__)
    app.secret_key = config.SECRET_KEY
    app.config.update(
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=os.environ.get("PANEL_HTTPS") == "1",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    )
    app.jinja_env.filters.update(money=money, d=fmt_date, dt=fmt_datetime)
    failed_logins = {}  # адрес -> список времён неудачных попыток

    # ---------- защита ----------

    @app.context_processor
    def inject():
        if "csrf" not in session:
            session["csrf"] = secrets.token_hex(16)
        return {
            "csrf_token": session["csrf"],
            "STATUSES": db.REQUEST_STATUSES,
            "GOALS": intake.GOALS,
            "GENDERS": intake.GENDERS,
        }

    @app.before_request
    def guard():
        if request.endpoint in ("login", "static"):
            return None
        if not session.get("auth"):
            return redirect(url_for("login"))
        if request.method == "POST":
            sent = request.form.get("csrf", "")
            expected = session.get("csrf", "")
            if not expected or not hmac.compare_digest(sent, expected):
                abort(400, "Страница устарела. Обновите её и повторите.")
        return None

    @app.after_request
    def no_cache(resp):
        # В страницах личные данные клиентов — не даём браузеру сохранять их в кэше
        resp.headers["Cache-Control"] = "no-store"
        return resp

    @app.route("/login", methods=["GET", "POST"])
    def login():
        ip = request.remote_addr or "?"
        recent = [t for t in failed_logins.get(ip, []) if time.time() - t < LOGIN_WINDOW_SECONDS]
        failed_logins[ip] = recent
        if request.method == "POST":
            if len(recent) >= MAX_LOGIN_FAILS:
                flash("Слишком много попыток. Подождите 10 минут.", "error")
            elif hmac.compare_digest(request.form.get("password", ""), config.ADMIN_PASSWORD):
                session.clear()
                session["auth"] = True
                session.permanent = True
                return redirect(url_for("index"))
            else:
                recent.append(time.time())
                flash("Неверный пароль.", "error")
        return render_template("login.html")

    @app.post("/logout")
    def logout():
        session.clear()
        return redirect(url_for("login"))

    # ---------- главная: заявки и сводка ----------

    @app.get("/")
    def index():
        flt = request.args.get("f", "open")
        with db.session() as conn:
            sql = ("SELECT r.*, c.name, c.username FROM requests r "
                   "JOIN clients c ON c.id = r.client_id ")
            params = ()
            if flt == "open":
                sql += "WHERE r.status != 'closed' "
            elif flt in db.REQUEST_STATUSES:
                sql += "WHERE r.status = ? "
                params = (flt,)
            rows = conn.execute(sql + "ORDER BY r.id DESC LIMIT 200", params).fetchall()
            stats = collect_stats(conn)
        return render_template("index.html", rows=rows, flt=flt, stats=stats)

    def collect_stats(conn):
        """Простая сводка для владельца."""
        today = db.today()
        out = {"new": 0, "special": 0, "active": 0, "ending": 0, "unpaid": 0, "unpaid_sum": 0}
        out["new"] = conn.execute(
            "SELECT COUNT(*) c FROM requests WHERE status IN ('new','review')").fetchone()["c"]
        out["special"] = conn.execute(
            "SELECT COUNT(*) c FROM requests WHERE status = 'special'").fetchone()["c"]
        for sub in conn.execute("SELECT * FROM subscriptions").fetchall():
            paid = db.paid_total(conn, sub["id"])
            code, _ = db.subscription_status(sub, paid, today)
            if code == "active":
                out["active"] += 1
                if (date.fromisoformat(sub["end_date"]) - today).days <= ENDING_SOON_DAYS:
                    out["ending"] += 1
            if code == "unpaid":
                out["unpaid"] += 1
                out["unpaid_sum"] += sub["price"] - paid
        month_start = today.replace(day=1).isoformat()
        out["revenue_month"] = conn.execute(
            "SELECT COALESCE(SUM(amount),0) s FROM payments WHERE paid_at >= ?",
            (month_start,)).fetchone()["s"]
        out["attention"] = conn.execute(
            "SELECT COUNT(*) c FROM clients WHERE attention IS NOT NULL AND attention != ''"
        ).fetchone()["c"]
        out["requests_30d"] = conn.execute(
            "SELECT COUNT(*) c FROM requests WHERE created_at >= ?",
            ((today - timedelta(days=30)).isoformat(),)).fetchone()["c"]
        return out

    # ---------- карточка клиента ----------

    @app.get("/client/<int:client_id>")
    def client(client_id):
        with db.session() as conn:
            c = conn.execute("SELECT * FROM clients WHERE id = ?", (client_id,)).fetchone()
            if not c:
                abort(404)
            requests_ = conn.execute(
                "SELECT * FROM requests WHERE client_id = ? ORDER BY id DESC", (client_id,)
            ).fetchall()
            selected = None
            wanted_id = request.args.get("r", type=int)
            for r in requests_:
                if r["id"] == wanted_id:
                    selected = r
            if selected is None and requests_:
                selected = requests_[0]
            subs = []
            for s in conn.execute(
                    "SELECT * FROM subscriptions WHERE client_id = ? ORDER BY id DESC",
                    (client_id,)).fetchall():
                paid = db.paid_total(conn, s["id"])
                code, label = db.subscription_status(s, paid)
                pays = conn.execute(
                    "SELECT * FROM payments WHERE subscription_id = ? ORDER BY id",
                    (s["id"],)).fetchall()
                subs.append({"row": s, "paid": paid, "code": code, "label": label,
                             "left": max(s["price"] - paid, 0), "payments": pays})
            msgs = conn.execute(
                "SELECT * FROM messages WHERE client_id = ? ORDER BY id DESC LIMIT 50",
                (client_id,)).fetchall()[::-1]
            cl = checklist.build(conn, client_id)
        draft = ""
        if selected and selected["approved_kcal"]:
            draft = (f"Здравствуйте, {c['name']}! Для вас утверждена калорийность "
                     f"{selected['approved_kcal']} ккал в день, 5 приёмов пищи. "
                     f"Неделя питания (7 дней) — {money(config.WEEK_PRICE)}. "
                     f"С какой даты вам удобно начать?")
        return render_template(
            "client.html", c=c, requests_=requests_, r=selected, subs=subs, msgs=msgs, cl=cl,
            draft=draft, week_price=config.WEEK_PRICE, today=db.today().isoformat(),
            pay_methods=config.PAY_METHODS)

    def back(client_id, request_id=None):
        return redirect(url_for("client", client_id=client_id, r=request_id))

    @app.post("/request/<int:request_id>/save")
    def save_request(request_id):
        with db.session() as conn:
            r = conn.execute("SELECT * FROM requests WHERE id = ?", (request_id,)).fetchone()
            if not r:
                abort(404)
            raw = request.form.get("approved_kcal", "").strip()
            kcal = None
            if raw:
                kcal, err = intake.parse_int(raw, 800, 5000, "калорийность")
                if err:
                    flash(err, "error")
                    return back(r["client_id"], request_id)
            status = request.form.get("status", r["status"])
            if status not in db.REQUEST_STATUSES:
                abort(400)
            # Указали калорийность, а статус ещё «новая» — считаем, что она утверждена
            if kcal and status in ("new", "review"):
                status = "approved"
            note = request.form.get("note", "").strip()[:1000]
            conn.execute(
                "UPDATE requests SET approved_kcal = ?, status = ?, dietitian_note = ?, "
                "updated_at = ? WHERE id = ?",
                (kcal, status, note, db.now(), request_id))
        flash("Сохранено.", "ok")
        return back(r["client_id"], request_id)

    # ---------- сообщения клиенту ----------

    def send_to_client(client_id, text):
        """Отправляет сообщение клиенту через бота и записывает в историю."""
        with db.session() as conn:
            c = conn.execute("SELECT telegram_id FROM clients WHERE id = ?",
                             (client_id,)).fetchone()
        if not c:
            return False
        # В личном чате Telegram ID клиента совпадает с ID чата
        ok = tg.send_message(c["telegram_id"], text)
        with db.session() as conn:
            db.log_message(conn, client_id, "out", text, 1 if ok else 0)
            if ok:
                conn.execute("UPDATE clients SET attention = NULL WHERE id = ?", (client_id,))
        return ok

    @app.post("/client/<int:client_id>/resolve")
    def resolve(client_id):
        with db.session() as conn:
            conn.execute("UPDATE clients SET attention = NULL WHERE id = ?", (client_id,))
        flash("Отмечено как решённое.", "ok")
        return back(client_id, request.form.get("r", type=int))

    @app.post("/client/<int:client_id>/message")
    def message(client_id):
        text = request.form.get("text", "").strip()[:2000]
        if not text:
            flash("Сообщение пустое.", "error")
        elif send_to_client(client_id, text):
            flash("Сообщение отправлено клиенту.", "ok")
        else:
            flash("Не удалось отправить. Клиент мог остановить бота или не задан BOT_TOKEN.",
                  "error")
        return back(client_id, request.form.get("r", type=int))

    @app.get("/messages")
    def messages():
        with db.session() as conn:
            rows = conn.execute(
                "SELECT c.id, c.name, c.username, c.attention, m.text, m.created_at, m.direction "
                "FROM clients c JOIN messages m ON m.id = ("
                "  SELECT MAX(id) FROM messages WHERE client_id = c.id) "
                "ORDER BY (c.attention IS NOT NULL AND c.attention != '') DESC, m.id DESC LIMIT 100").fetchall()
        return render_template("messages.html", rows=rows)

    # ---------- ответы помощника: база фактов ----------

    def facts_page(test=None):
        with db.session() as conn:
            text = assistant.get_facts(conn)
        return render_template("facts.html", facts=text, topics=assistant.TOPICS_TO_FILL,
                               ai=config.ai_enabled(), model=config.AI_MODEL, test=test)

    @app.get("/facts")
    def facts():
        return facts_page()

    @app.post("/facts")
    def save_facts():
        text = request.form.get("facts", "").strip()[:8000]
        if len(text) < 50:
            flash("Текст слишком короткий. Помощник отвечает только по нему.", "error")
        else:
            with db.session() as conn:
                db.set_meta(conn, "facts", text)
            flash("Сохранено. Помощник сразу отвечает по новому тексту.", "ok")
        return redirect(url_for("facts"))

    @app.post("/facts/reset")
    def reset_facts():
        with db.session() as conn:
            conn.execute("DELETE FROM meta WHERE key = 'facts'")
        flash("Возвращён исходный текст.", "ok")
        return redirect(url_for("facts"))

    @app.post("/facts/test")
    def test_facts():
        question = request.form.get("question", "").strip()[:500]
        if not question:
            flash("Напишите вопрос.", "error")
            return redirect(url_for("facts"))
        if not config.ai_enabled():
            flash("ИИ не подключён: добавьте ANTHROPIC_API_KEY в файл .env и перезапустите.", "error")
            return redirect(url_for("facts"))
        try:
            with db.session() as conn:
                text = assistant.get_facts(conn)
            reply, needs_human = assistant.ask_once(text, question)
        except Exception as exc:
            flash(f"Не получилось получить ответ: {type(exc).__name__}", "error")
            return redirect(url_for("facts"))
        return facts_page(test={"question": question, "reply": reply, "needs_human": needs_human})

    # ---------- абонементы и оплаты ----------

    @app.post("/client/<int:client_id>/subscription")
    def create_subscription(client_id):
        weeks, err = intake.parse_int(request.form.get("weeks", ""), 1, 12, "число недель")
        if err:
            flash(err, "error")
            return back(client_id)
        try:
            start = date.fromisoformat(request.form.get("start_date", ""))
        except ValueError:
            flash("Укажите дату начала.", "error")
            return back(client_id)
        price, err = intake.parse_int(
            request.form.get("price", "") or str(config.WEEK_PRICE * weeks),
            0, 100_000_000, "цену")
        if err:
            flash(err, "error")
            return back(client_id)
        with db.session() as conn:
            if not conn.execute("SELECT 1 FROM clients WHERE id = ?", (client_id,)).fetchone():
                abort(404)
            req = conn.execute(
                "SELECT id FROM requests WHERE client_id = ? ORDER BY id DESC LIMIT 1",
                (client_id,)).fetchone()
            conn.execute(
                "INSERT INTO subscriptions (client_id, request_id, weeks, price, start_date, "
                "end_date, created_at) VALUES (?,?,?,?,?,?,?)",
                (client_id, req["id"] if req else None, weeks, price, start.isoformat(),
                 db.make_end_date(start, weeks).isoformat(), db.now()))
        flash("Абонемент создан. Отметьте оплату, когда клиент заплатит.", "ok")
        return back(client_id)

    @app.post("/subscription/<int:sub_id>/payment")
    def add_payment(sub_id):
        with db.session() as conn:
            sub = conn.execute("SELECT * FROM subscriptions WHERE id = ?", (sub_id,)).fetchone()
            if not sub:
                abort(404)
            amount, err = intake.parse_int(request.form.get("amount", ""), 1, 100_000_000, "сумму")
            method = request.form.get("method", "")
            if err or method not in config.PAY_METHODS:
                flash(err or "Выберите способ оплаты.", "error")
            else:
                conn.execute(
                    "INSERT INTO payments (subscription_id, amount, method, paid_at, note) "
                    "VALUES (?,?,?,?,?)",
                    (sub_id, amount, method, db.now(), request.form.get("note", "").strip()[:200]))
                flash("Оплата записана.", "ok")
        return back(sub["client_id"])

    @app.post("/payment/<int:payment_id>/delete")
    def delete_payment(payment_id):
        with db.session() as conn:
            row = conn.execute(
                "SELECT s.client_id FROM payments p JOIN subscriptions s "
                "ON s.id = p.subscription_id WHERE p.id = ?", (payment_id,)).fetchone()
            if not row:
                abort(404)
            conn.execute("DELETE FROM payments WHERE id = ?", (payment_id,))
        flash("Оплата удалена.", "ok")
        return back(row["client_id"])

    @app.get("/subscriptions")
    def subscriptions():
        today = db.today()
        items = []
        with db.session() as conn:
            rows = conn.execute(
                "SELECT s.*, c.name, c.username FROM subscriptions s "
                "JOIN clients c ON c.id = s.client_id ORDER BY s.end_date DESC").fetchall()
            for s in rows:
                paid = db.paid_total(conn, s["id"])
                code, label = db.subscription_status(s, paid, today)
                left = (date.fromisoformat(s["end_date"]) - today).days
                items.append({"row": s, "paid": paid, "code": code, "label": label,
                              "left": left,
                              "ending": code == "active" and left <= ENDING_SOON_DAYS,
                              "can_remind": code in ("active", "ended") and left <= ENDING_SOON_DAYS
                              and left >= -14})
        return render_template("subscriptions.html", items=items)

    @app.post("/subscription/<int:sub_id>/remind")
    def remind(sub_id):
        with db.session() as conn:
            sub = conn.execute(
                "SELECT s.*, c.name FROM subscriptions s JOIN clients c ON c.id = s.client_id "
                "WHERE s.id = ?", (sub_id,)).fetchone()
        if not sub:
            abort(404)
        end = fmt_date(sub["end_date"])
        text = (f"Здравствуйте, {sub['name']}! Ваш абонемент действует до {end}. "
                f"Хотите продлить? Неделя питания — {money(config.WEEK_PRICE)}. "
                f"Напишите, с какой даты продолжить.")
        if send_to_client(sub["client_id"], text):
            with db.session() as conn:
                conn.execute("UPDATE subscriptions SET reminded_at = ? WHERE id = ?",
                             (db.now(), sub_id))
            flash("Напоминание отправлено.", "ok")
        else:
            flash("Не удалось отправить напоминание.", "error")
        return redirect(url_for("subscriptions"))

    return app


def main():
    if not config.ADMIN_PASSWORD or not config.SECRET_KEY:
        raise SystemExit("Задайте ADMIN_PASSWORD и SECRET_KEY в файле .env (см. .env.example).")
    db.init_db()
    host = os.environ.get("PANEL_HOST", "127.0.0.1")
    port = int(os.environ.get("PANEL_PORT", "8000"))
    create_app().run(host=host, port=port)


if __name__ == "__main__":
    main()
