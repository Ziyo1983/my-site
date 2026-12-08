"""Тарифы, абонементы и оплаты (оплата подтверждается вручную администратором)."""
from datetime import date, timedelta

from .db import connect, log_action, now_iso

SUB_STATUSES = {
    "pending_payment": "Ждёт оплаты",
    "active": "Активен",
    "finished": "Закончился",
    "cancelled": "Отменён",
}
PAYMENT_METHODS = ("Перевод на карту", "Наличные", "Click", "Payme", "Другое")


class BillingError(ValueError):
    """Понятная человеку причина ошибки."""


def effective_status(row, today: date) -> str:
    """Статус для показа: оплаченный абонемент после даты окончания считается закончившимся."""
    if row["status"] == "active" and date.fromisoformat(row["end_date"]) < today:
        return "finished"
    return row["status"]


def _int(text: str, name: str, lo: int, hi: int) -> int:
    text = (text or "").strip().replace(" ", "")
    if not text.isdigit() or not lo <= int(text) <= hi:
        raise BillingError(f"«{name}» должно быть целым числом от {lo} до {hi}")
    return int(text)


# ---------------------------------------------------------------- тарифы

def tariff_list(active_only: bool = False):
    sql = "SELECT * FROM tariffs" + (" WHERE active = 1" if active_only else "") + " ORDER BY active DESC, kcal, days"
    with connect() as conn:
        return conn.execute(sql).fetchall()


def tariff_get(tariff_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM tariffs WHERE id = ?", (tariff_id,)).fetchone()


def kcal_levels() -> list[int]:
    """Уровни калорийности, для которых нужно составлять меню (по действующим тарифам)."""
    with connect() as conn:
        rows = conn.execute("SELECT DISTINCT kcal FROM tariffs WHERE active = 1 ORDER BY kcal").fetchall()
    return [r["kcal"] for r in rows]


def tariff_save(tariff_id: int | None, form: dict, actor: str) -> int:
    name = (form.get("name") or "").strip()
    if not name:
        raise BillingError("Укажите название тарифа")
    kcal = _int(form.get("kcal"), "Калорийность", 800, 5000)
    days = _int(form.get("days"), "Дней в абонементе", 1, 366)
    price = _int(form.get("price"), "Цена", 1, 1_000_000_000)
    active = 1 if form.get("active") else 0
    with connect() as conn:
        if tariff_id is None:
            tariff_id = conn.execute(
                "INSERT INTO tariffs (name, kcal, days, price, active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (name[:80], kcal, days, price, active, now_iso())).lastrowid
            log_action(conn, actor, "tariff_created", None, f"tariff={tariff_id}")
        else:
            if conn.execute("SELECT 1 FROM tariffs WHERE id = ?", (tariff_id,)).fetchone() is None:
                raise BillingError("Тариф не найден")
            conn.execute("UPDATE tariffs SET name=?, kcal=?, days=?, price=?, active=? WHERE id=?",
                         (name[:80], kcal, days, price, active, tariff_id))
            log_action(conn, actor, "tariff_updated", None, f"tariff={tariff_id}")
    return tariff_id


# ---------------------------------------------------------------- абонементы

def approved_requests_without_subscription():
    """Утверждённые диетологом заявки, по которым ещё нет действующего абонемента."""
    with connect() as conn:
        return conn.execute(
            """SELECT r.*, c.name AS client_name FROM requests r JOIN clients c ON c.id = r.client_id
               WHERE r.status = 'approved' AND NOT EXISTS (
                   SELECT 1 FROM subscriptions s WHERE s.request_id = r.id AND s.status != 'cancelled')
               ORDER BY r.approved_at""").fetchall()


def nearest_tariff(kcal: int | None):
    """Действующий тариф с ближайшей к утверждённой калорийностью (подсказка для администратора)."""
    tariffs = tariff_list(active_only=True)
    if not tariffs or not kcal:
        return None
    return min(tariffs, key=lambda t: (abs(t["kcal"] - kcal), t["days"]))


def subscription_create(*, request_id: int, tariff_id: int, start: str, price: str, notes: str, actor: str) -> int:
    try:
        start_date = date.fromisoformat((start or "").strip())
    except ValueError:
        raise BillingError("Неверная дата начала") from None
    price_value = _int(price, "Цена", 1, 1_000_000_000)
    with connect() as conn:
        req = conn.execute("SELECT * FROM requests WHERE id = ?", (request_id,)).fetchone()
        if req is None or req["status"] != "approved":
            raise BillingError("Абонемент можно оформить только по заявке, утверждённой диетологом")
        tariff = conn.execute("SELECT * FROM tariffs WHERE id = ?", (tariff_id,)).fetchone()
        if tariff is None or not tariff["active"]:
            raise BillingError("Выберите действующий тариф")
        end_date = start_date + timedelta(days=tariff["days"] - 1)
        clash = conn.execute(
            """SELECT id FROM subscriptions WHERE client_id = ? AND status IN ('pending_payment', 'active')
               AND start_date <= ? AND end_date >= ?""",
            (req["client_id"], end_date.isoformat(), start_date.isoformat())).fetchone()
        if clash:
            raise BillingError(f"У клиента уже есть абонемент №{clash['id']} на эти даты. Для продления начните с даты после его окончания")
        sub_id = conn.execute(
            """INSERT INTO subscriptions (client_id, request_id, tariff_id, tariff_name, kcal, days, price,
               start_date, end_date, status, notes, created_by, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?)""",
            (req["client_id"], request_id, tariff_id, tariff["name"], tariff["kcal"], tariff["days"],
             price_value, start_date.isoformat(), end_date.isoformat(), (notes or "").strip()[:1000],
             actor, now_iso(), now_iso())).lastrowid
        conn.execute("UPDATE renewals SET status='done', handled_by=?, handled_at=? WHERE client_id=? AND status='new'",
                     (actor, now_iso(), req["client_id"]))
        log_action(conn, actor, "subscription_created", request_id, f"subscription={sub_id}; price={price_value}")
    return sub_id


_SUB_SELECT = """SELECT s.*, c.name AS client_name, c.telegram_id, c.telegram_username,
                        r.special_case, r.restrictions, r.approved_kcal,
                        COALESCE((SELECT SUM(amount) FROM payments p WHERE p.subscription_id = s.id), 0) AS paid
                 FROM subscriptions s JOIN clients c ON c.id = s.client_id JOIN requests r ON r.id = s.request_id"""


def subscription_get(sub_id: int):
    with connect() as conn:
        return conn.execute(_SUB_SELECT + " WHERE s.id = ?", (sub_id,)).fetchone()


def subscription_list(status: str | None, today: date):
    with connect() as conn:
        rows = conn.execute(_SUB_SELECT + " ORDER BY s.id DESC").fetchall()
    if status in SUB_STATUSES:
        rows = [r for r in rows if effective_status(r, today) == status]
    return rows


def subscription_counts(today: date) -> dict[str, int]:
    counts = {key: 0 for key in SUB_STATUSES}
    for row in subscription_list(None, today):
        counts[effective_status(row, today)] += 1
    return counts


def payments_of(sub_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM payments WHERE subscription_id = ? ORDER BY id", (sub_id,)).fetchall()


def payment_add(sub_id: int, *, amount: str, method: str, note: str, actor: str) -> dict:
    """Подтверждает полученную оплату. Когда оплачено не меньше цены, абонемент становится активным."""
    value = _int(amount, "Сумма", 1, 1_000_000_000)
    if method not in PAYMENT_METHODS:
        raise BillingError("Выберите способ оплаты")
    with connect() as conn:
        sub = conn.execute(_SUB_SELECT + " WHERE s.id = ?", (sub_id,)).fetchone()
        if sub is None:
            raise BillingError("Абонемент не найден")
        if sub["status"] != "pending_payment":
            raise BillingError("Оплату можно подтвердить только для абонемента, который ждёт оплаты")
        conn.execute(
            "INSERT INTO payments (subscription_id, amount, method, note, confirmed_by, confirmed_at) VALUES (?, ?, ?, ?, ?, ?)",
            (sub_id, value, method, (note or "").strip()[:300], actor, now_iso()))
        paid = sub["paid"] + value
        activated = paid >= sub["price"]
        if activated:
            conn.execute("UPDATE subscriptions SET status='active', updated_at=? WHERE id=?", (now_iso(), sub_id))
        log_action(conn, actor, "payment_confirmed", sub["request_id"],
                   f"subscription={sub_id}; amount={value}; method={method}; activated={activated}")
    return {"activated": activated, "paid": paid, "price": sub["price"], "telegram_id": sub["telegram_id"],
            "start_date": sub["start_date"], "end_date": sub["end_date"]}


def subscription_cancel(sub_id: int, reason: str, actor: str) -> dict:
    reason = (reason or "").strip()
    if not reason:
        raise BillingError("Укажите причину отмены")
    with connect() as conn:
        sub = conn.execute(_SUB_SELECT + " WHERE s.id = ?", (sub_id,)).fetchone()
        if sub is None:
            raise BillingError("Абонемент не найден")
        if sub["status"] == "cancelled":
            raise BillingError("Абонемент уже отменён")
        conn.execute("UPDATE subscriptions SET status='cancelled', cancel_reason=?, updated_at=? WHERE id=?",
                     (reason[:300], now_iso(), sub_id))
        from .delivery import cancel_future   # импорт здесь, чтобы модули не зависели друг от друга при загрузке
        skipped = cancel_future(conn, sub_id, reason)
        log_action(conn, actor, "subscription_cancelled", sub["request_id"],
                   f"subscription={sub_id}; paid={sub['paid']}; deliveries_skipped={skipped}; reason={reason[:100]}")
    return {"paid": sub["paid"]}


def subscription_set_notes(sub_id: int, notes: str, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE subscriptions SET notes=?, updated_at=? WHERE id=?",
                     ((notes or "").strip()[:1000], now_iso(), sub_id))
        log_action(conn, actor, "subscription_notes", None, f"subscription={sub_id}")


# ---------------------------------------------------------------- для бота

def client_subscriptions(telegram_id: int, today: date):
    """Абонементы клиента, не отменённые и не закончившиеся, самые ранние первыми."""
    with connect() as conn:
        rows = conn.execute(_SUB_SELECT + " WHERE c.telegram_id = ? AND s.status != 'cancelled' ORDER BY s.start_date",
                            (telegram_id,)).fetchall()
    return [r for r in rows if effective_status(r, today) != "finished"]


def approved_request_waiting(telegram_id: int):
    """Утверждённая заявка клиента, по которой ещё не оформлен абонемент."""
    with connect() as conn:
        return conn.execute(
            """SELECT r.* FROM requests r JOIN clients c ON c.id = r.client_id
               WHERE c.telegram_id = ? AND r.status = 'approved' AND NOT EXISTS (
                   SELECT 1 FROM subscriptions s WHERE s.request_id = r.id AND s.status != 'cancelled')
               ORDER BY r.id DESC LIMIT 1""", (telegram_id,)).fetchone()


# ---------------------------------------------------------------- продления

RENEW_WINDOW_DAYS = 30   # просить продление можно, пока с конца абонемента прошло не больше 30 дней


def renewal_candidate(telegram_id: int, today: date):
    """Последний оплаченный абонемент клиента, который можно продлить, и признак «уже продлён».

    Возвращает (абонемент, уже_продлён) или None, если продлевать нечего.
    """
    with connect() as conn:
        subs = conn.execute(_SUB_SELECT + " WHERE c.telegram_id = ? AND s.status = 'active' ORDER BY s.end_date DESC",
                            (telegram_id,)).fetchall()
        if not subs:
            return None
        last = subs[0]
        if date.fromisoformat(last["end_date"]) < today - timedelta(days=RENEW_WINDOW_DAYS):
            return None
        later = conn.execute(
            """SELECT 1 FROM subscriptions WHERE client_id = ? AND status != 'cancelled' AND start_date > ?""",
            (last["client_id"], last["end_date"])).fetchone()
    return last, later is not None


def renewal_request(telegram_id: int, today: date) -> dict:
    """Клиент просит продлить. Статусы: none (нечего продлевать), renewed (уже оформлено), exists, created."""
    found = renewal_candidate(telegram_id, today)
    if found is None:
        return {"status": "none"}
    sub, renewed = found
    if renewed:
        return {"status": "renewed", "sub": sub}
    with connect() as conn:
        if conn.execute("SELECT 1 FROM renewals WHERE client_id = ? AND status = 'new'", (sub["client_id"],)).fetchone():
            return {"status": "exists", "sub": sub}
        rid = conn.execute("INSERT INTO renewals (client_id, subscription_id, status, created_at) VALUES (?, ?, 'new', ?)",
                           (sub["client_id"], sub["id"], now_iso())).lastrowid
        log_action(conn, f"client:{telegram_id}", "renewal_requested", sub["request_id"], f"renewal={rid}; subscription={sub['id']}")
    return {"status": "created", "sub": sub, "id": rid}


def renewals_open():
    with connect() as conn:
        return conn.execute(
            """SELECT rn.*, c.name AS client_name, s.end_date, s.tariff_name, s.kcal, s.request_id, r.approved_at
               FROM renewals rn JOIN clients c ON c.id = rn.client_id
               JOIN subscriptions s ON s.id = rn.subscription_id JOIN requests r ON r.id = s.request_id
               WHERE rn.status = 'new' ORDER BY rn.id""").fetchall()


def renewal_close(renewal_id: int, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE renewals SET status='closed', handled_by=?, handled_at=? WHERE id=? AND status='new'",
                     (actor, now_iso(), renewal_id))
        log_action(conn, actor, "renewal_closed", None, f"renewal={renewal_id}")


def suggest_start(client_id: int, today: date) -> date:
    """С какой даты предложить новый абонемент: сразу после текущего, иначе сегодня."""
    with connect() as conn:
        row = conn.execute("SELECT MAX(end_date) AS e FROM subscriptions WHERE client_id = ? AND status IN ('active', 'pending_payment')",
                           (client_id,)).fetchone()
    if row["e"] and date.fromisoformat(row["e"]) >= today:
        return date.fromisoformat(row["e"]) + timedelta(days=1)
    return today
