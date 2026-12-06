"""Telegram-бот: собирает заявки клиентов и передаёт вопросы диетологу.

Запуск:  python bot.py
"""
import sys
import time
import traceback

import assistant
import checklist
import config
import db
import intake
import tg

MENU_APPLY = "📋 Оставить заявку"
MENU_STATUS = "ℹ️ Моя заявка"
MENU_QUESTION = "💬 Задать вопрос"
BTN_CONSENT = "✅ Согласен(на)"
BTN_SEND = "✅ Отправить заявку"
BTN_REDO = "🔄 Заполнить заново"

WELCOME = (
    "Здравствуйте! Мы готовим и доставляем здоровое питание по Ташкенту.\n\n"
    "В день — 5 приёмов пищи: завтрак, перекус, обед, перекус и ужин.\n"
    "Неделя (7 дней) — {price}.\n\n"
    "Калорийность вам подбирает диетолог лично. Нажмите «Оставить заявку» — "
    "это займёт пару минут. Или просто напишите свой вопрос сюда."
)

CONSENT_CHAT = (
    "Прежде чем продолжить, нужно ваше согласие. Я виртуальный помощник диетолога: ваши "
    "сообщения обрабатываются автоматически с помощью ИИ-сервиса и видны диетологу. "
    "Всё, что касается здоровья, ИИ не читает: такие сообщения получает только диетолог. "
    "Нажимая «Согласен(на)», вы разрешаете обработку данных."
)

CONSENT_TEXT = (
    "Чтобы подобрать питание, мне нужно задать несколько вопросов о вас: рост, вес, "
    "возраст, цель, состояние здоровья и адрес. Эти данные видит только диетолог, "
    "они нужны для расчёта питания и доставки.\n\n"
    "Нажимая «Согласен(на)», вы разрешаете обработку этих данных. "
    "В любой момент можно написать /cancel, чтобы остановиться."
)

# Что клиент видит о статусе заявки (без внутренних подробностей)
CLIENT_STATUS_TEXT = {
    "new": "Заявка принята, диетолог изучает данные.",
    "review": "Заявка принята, диетолог изучает данные.",
    "special": "Диетолог свяжется с вами лично.",
    "approved": "Диетолог утвердил калорийность и скоро пришлёт детали.",
    "closed": "Заявка закрыта.",
}


def main_menu():
    return tg.keyboard([[MENU_APPLY], [MENU_STATUS, MENU_QUESTION]], one_time=False)


# ---------- вопросы анкеты ----------

def ask(step, data):
    """Возвращает (текст вопроса, клавиатура)."""
    if step == "gender":
        kb = tg.keyboard([[intake.GENDERS["f"], intake.GENDERS["m"]]])
    elif step == "goal":
        kb = tg.keyboard([[v] for v in intake.GOALS.values()])
    elif step == "wanted":
        kb = tg.keyboard([[intake.BTN_DONT_KNOW]])
    elif step == "health":
        kb = tg.keyboard([[intake.BTN_NO], [intake.BTN_YES]])
    elif step == "district":
        d = config.DISTRICTS
        kb = tg.keyboard([d[i:i + 2] for i in range(0, len(d), 2)])
    elif step == "phone":
        kb = tg.contact_keyboard("📱 Отправить мой номер")
    elif step == "contact":
        kb = tg.keyboard([intake.CONTACTS])
    elif step == "confirm":
        return intake.summary_text(data), tg.keyboard([[BTN_SEND], [BTN_REDO]])
    else:
        kb = tg.remove_keyboard()
    return intake.PROMPTS[step], kb


def _by_label(text, mapping):
    """Находит код по подписи кнопки: {'f': 'Женщина'} и текст 'Женщина' -> 'f'."""
    for code, label in mapping.items():
        if text.strip().lower() == label.lower():
            return code
    return None


def answer(step, text, data):
    """Проверяет ответ на вопрос. Возвращает (значение, текст ошибки)."""
    if step == "name":
        if not 2 <= len(text) <= 60 or text.startswith("/"):
            return None, "Напишите, пожалуйста, имя (от 2 до 60 символов)."
        return text, None
    if step == "gender":
        code = _by_label(text, intake.GENDERS)
        return (code, None) if code else (None, "Выберите вариант кнопкой ниже.")
    if step == "age":
        return intake.parse_int(text, 10, 100, "возраст")
    if step == "height":
        return intake.parse_int(text, 100, 230, "рост")
    if step == "weight":
        return intake.parse_weight(text)
    if step == "goal":
        code = _by_label(text, intake.GOALS)
        return (code, None) if code else (None, "Выберите цель кнопкой ниже.")
    if step == "wanted":
        return intake.parse_wanted(text)
    if step == "health":
        if text == intake.BTN_YES:
            return "yes", None
        if text == intake.BTN_NO:
            return "no", None
        return None, "Выберите вариант кнопкой ниже."
    if step in ("health_note", "prefs"):
        if not 1 <= len(text) <= 500:
            return None, "Напишите, пожалуйста, коротко (до 500 символов)."
        return text, None
    if step == "district":
        for d in config.DISTRICTS:
            if text.strip().lower() == d.lower():
                return d, None
        return None, "Выберите район кнопкой ниже."
    if step == "address":
        if not 5 <= len(text) <= 300:
            return None, "Напишите адрес подробнее: улица, дом, квартира."
        return text, None
    if step == "phone":
        return intake.parse_phone(text)
    if step == "contact":
        for c in intake.CONTACTS:
            if text.strip().lower() == c.lower():
                return c, None
        return None, "Выберите вариант кнопкой ниже."
    return None, "Не понял ответ."


def next_step(step, data):
    nxt = intake.STEPS[intake.STEPS.index(step) + 1]
    # Если болезней нет, уточняющий вопрос пропускаем
    if nxt == "health_note" and data.get("health") != "yes":
        data["health_note"] = ""
        nxt = intake.STEPS[intake.STEPS.index(nxt) + 1]
    return nxt


# ---------- работа с базой ----------

def ensure_client(conn, user):
    """Находит клиента по Telegram-ID или создаёт нового. Возвращает id."""
    row = conn.execute(
        "SELECT id FROM clients WHERE telegram_id = ?", (user["id"],)
    ).fetchone()
    username = user.get("username")
    if row:
        conn.execute("UPDATE clients SET username = ? WHERE id = ?", (username, row["id"]))
        return row["id"]
    cur = conn.execute(
        "INSERT INTO clients (telegram_id, username, name, created_at) VALUES (?, ?, ?, ?)",
        (user["id"], username, user.get("first_name"), db.now()),
    )
    return cur.lastrowid


def save_request(conn, client_id, data):
    """Сохраняет заявку. Возвращает (id заявки, особый ли случай, причины, подсказка ккал)."""
    hint, hint_note = intake.calorie_hint(
        data["gender"], data["age"], data["height"], data["weight"], data["goal"]
    )
    reasons = intake.detect_special(data)
    special = 1 if reasons else 0
    stamp = db.now()
    conn.execute(
        "UPDATE clients SET name = ?, phone = ?, contact_pref = ?, "
        "consent_at = COALESCE(consent_at, ?) WHERE id = ?",
        (data["name"], data["phone"], data["contact"], stamp, client_id),
    )
    cur = conn.execute(
        "INSERT INTO requests (client_id, created_at, gender, age, height_cm, weight_kg, goal, "
        "wanted_kcal, hint_kcal, special, special_reason, health_note, preferences, district, "
        "address, status, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (client_id, stamp, data["gender"], data["age"], data["height"], data["weight"],
         data["goal"], data.get("wanted"), hint, special, "; ".join(reasons),
         data.get("health_note", ""), data["prefs"], data["district"], data["address"],
         "special" if special else "new", stamp),
    )
    return cur.lastrowid, special, reasons, hint, hint_note


def admin_notice(request_id, data, special, reasons, hint, hint_note):
    lines = [
        f"🆕 Новая заявка №{request_id}",
        f"{data['name']}, {data['age']} лет, {data['height']} см, {data['weight']} кг",
        f"Цель: {intake.GOALS[data['goal']]}",
        f"Район: {data['district']}",
        f"Ориентир по формуле: около {hint} ккал ({hint_note}). Решение за вами.",
    ]
    if special:
        lines.insert(1, "⚠️ ОСОБЫЙ СЛУЧАЙ: " + "; ".join(reasons))
    lines.append("Откройте панель, чтобы посмотреть карточку клиента.")
    return "\n".join(lines)


def status_text(conn, client_id):
    req = conn.execute(
        "SELECT * FROM requests WHERE client_id = ? ORDER BY id DESC LIMIT 1", (client_id,)
    ).fetchone()
    if not req:
        return "У вас пока нет заявки. Нажмите «Оставить заявку»."
    lines = [f"Заявка №{req['id']}: {CLIENT_STATUS_TEXT.get(req['status'], 'в работе')}"]
    sub = conn.execute(
        "SELECT * FROM subscriptions WHERE client_id = ? ORDER BY id DESC LIMIT 1", (client_id,)
    ).fetchone()
    if sub:
        _, label = db.subscription_status(sub, db.paid_total(conn, sub["id"]))
        lines.append(f"Абонемент: {label}, с {sub['start_date']} по {sub['end_date']}.")
    return "\n".join(lines)


def forward_question(conn, client_id, user, text, outbox):
    """Сохраняет сообщение клиента и пересылает диетологу."""
    conn.execute(
        "INSERT INTO messages (client_id, direction, text, created_at) VALUES (?, 'in', ?, ?)",
        (client_id, text, db.now()),
    )
    who = user.get("first_name") or "Клиент"
    if user.get("username"):
        who += f" (@{user['username']})"
    if config.ADMIN_CHAT_ID:
        outbox.append((config.ADMIN_CHAT_ID, f"💬 Сообщение от {who}:\n{text}", None))


# ---------- свободный текст: ИИ-помощник ----------

def free_text(conn, client_id, user, text, outbox, reply):
    """Клиент написал своими словами. Отвечает ИИ-помощник (если подключён), иначе диетолог."""
    if not config.ai_enabled():
        forward_question(conn, client_id, user, text, outbox)
        reply("Передано диетологу. Ответ придёт сюда.", main_menu())
        return
    consent = conn.execute("SELECT consent_at FROM clients WHERE id = ?",
                           (client_id,)).fetchone()["consent_at"]
    if not consent:
        db.set_state(conn, user["id"], "consent_chat", {"pending": text})
        reply(CONSENT_CHAT, tg.keyboard([[BTN_CONSENT]]))
        return
    run_ai(conn, client_id, user, text, outbox, reply)


def run_ai(conn, client_id, user, text, outbox, reply):
    outcome = assistant.respond(conn, client_id, text)
    answer = outcome.reply
    db.log_message(conn, client_id, "in", text)
    who = user.get("first_name") or "Клиент"
    if user.get("username"):
        who += f" (@{user['username']})"

    if outcome.complete:
        answer += "\n\n✅ Анкета собрана и передана диетологу. Она свяжется с вами."
    db.log_message(conn, client_id, "bot", answer)
    reply(answer, main_menu())

    if outcome.escalate:
        conn.execute("UPDATE clients SET attention = ? WHERE id = ?",
                     (outcome.escalate[:300], client_id))
        if config.ADMIN_CHAT_ID:
            outbox.append((config.ADMIN_CHAT_ID,
                           f"❗ Нужен ваш ответ: {who}\nПричина: {outcome.escalate}\n"
                           f"Сообщение: {text[:300]}", None))
    if outcome.complete:
        finish_request(conn, client_id, outcome.profile, outbox)


def finish_request(conn, client_id, profile, outbox):
    """Анкета собрана в переписке: создаём заявку и сообщаем диетологу."""
    data = {
        "name": profile["name"], "phone": profile["phone"], "contact": "Telegram",
        "gender": profile["gender"], "age": profile["age"], "height": profile["height"],
        "weight": profile["weight"], "goal": profile["goal"], "wanted": profile.get("wanted"),
        "health": "yes" if profile.get("health") == "yes" else "no",
        "health_note": profile.get("health_note", ""), "prefs": profile["prefs"],
        "district": profile["district"], "address": profile["address"],
    }
    req_id, special, reasons, hint, hint_note = save_request(conn, client_id, data)
    db.set_profile(conn, client_id, {})
    if config.ADMIN_CHAT_ID:
        text = admin_notice(req_id, data, special, reasons, hint, hint_note)
        outbox.append((config.ADMIN_CHAT_ID,
                       text.replace("Новая заявка", "Новая заявка из переписки") + "\n\n"
                       + checklist.build(conn, client_id)["text"], None))


# ---------- обработка сообщения ----------

def handle_update(update, send=tg.send_message):
    """Обрабатывает одно входящее сообщение. Сообщения отправляются после сохранения в базу."""
    msg = update.get("message")
    if not msg or msg.get("chat", {}).get("type") != "private" or "from" not in msg:
        return
    user = msg["from"]
    chat_id = msg["chat"]["id"]
    contact = msg.get("contact")
    text = (contact.get("phone_number", "") if contact else msg.get("text", "")).strip()[:1000]
    if not text:
        return

    outbox = []

    def reply(t, kb=None):
        outbox.append((chat_id, t, kb))

    with db.session() as conn:
        client_id = ensure_client(conn, user)
        state, data = db.get_state(conn, user["id"])

        if text.split()[0] == "/start":
            db.set_state(conn, user["id"], "idle", {})
            reply(WELCOME.format(price=intake.week_price_text()), main_menu())
        elif text in ("/cancel", "Отмена"):
            db.set_state(conn, user["id"], "idle", {})
            reply("Остановили. Если захотите вернуться, нажмите «Оставить заявку».", main_menu())
        elif state == "consent":
            if text == BTN_CONSENT:
                conn.execute("UPDATE clients SET consent_at = COALESCE(consent_at, ?) WHERE id = ?",
                             (db.now(), client_id))
                db.set_state(conn, user["id"], "step:name", {})
                reply(*ask("name", {}))
            else:
                reply("Чтобы продолжить, нажмите «Согласен(на)» или напишите /cancel.",
                      tg.keyboard([[BTN_CONSENT]]))
        elif state == "consent_chat":
            if text == BTN_CONSENT:
                conn.execute("UPDATE clients SET consent_at = COALESCE(consent_at, ?) WHERE id = ?",
                             (db.now(), client_id))
                db.set_state(conn, user["id"], "idle", {})
                pending = data.get("pending")
                if pending:
                    run_ai(conn, client_id, user, pending, outbox, reply)
                else:
                    reply("Спасибо! Задавайте вопрос.", main_menu())
            else:
                reply("Чтобы продолжить, нажмите «Согласен(на)» или напишите /cancel.",
                      tg.keyboard([[BTN_CONSENT]]))
        elif state.startswith("step:"):
            step = state.split(":", 1)[1]
            if step == "confirm":
                if text == BTN_SEND:
                    req_id, special, reasons, hint, hint_note = save_request(conn, client_id, data)
                    db.set_state(conn, user["id"], "idle", {})
                    if special:
                        reply("Спасибо! Вы указали особые обстоятельства, поэтому диетолог "
                              "свяжется с вами лично, прежде чем что-либо рекомендовать.",
                              main_menu())
                    else:
                        reply(f"Спасибо, {data['name']}! Заявка принята. Диетолог изучит данные "
                              f"и свяжется с вами ({data['contact']}). Неделя питания — "
                              f"{intake.week_price_text()}.", main_menu())
                    if config.ADMIN_CHAT_ID:
                        outbox.append((config.ADMIN_CHAT_ID, admin_notice(
                            req_id, data, special, reasons, hint, hint_note), None))
                elif text == BTN_REDO:
                    db.set_state(conn, user["id"], "step:name", {})
                    reply(*ask("name", {}))
                else:
                    reply(*ask("confirm", data))
            else:
                value, error = answer(step, text, data)
                if error:
                    reply(error, ask(step, data)[1])
                else:
                    data[step] = value
                    nxt = next_step(step, data)
                    db.set_state(conn, user["id"], f"step:{nxt}", data)
                    reply(*ask(nxt, data))
        else:  # idle: главное меню или свободный текст
            if text == MENU_APPLY:
                has_consent = conn.execute(
                    "SELECT consent_at FROM clients WHERE id = ?", (client_id,)
                ).fetchone()["consent_at"]
                if has_consent:
                    db.set_state(conn, user["id"], "step:name", {})
                    reply(*ask("name", {}))
                else:
                    db.set_state(conn, user["id"], "consent", {})
                    reply(CONSENT_TEXT, tg.keyboard([[BTN_CONSENT]]))
            elif text == MENU_STATUS:
                reply(status_text(conn, client_id), main_menu())
            elif text == MENU_QUESTION:
                reply("Напишите вопрос одним сообщением, и я передам его диетологу.",
                      tg.remove_keyboard())
            else:
                free_text(conn, client_id, user, text, outbox, reply)

    for chat, body, kb in outbox:
        send(chat, body, kb)


def run():
    if not config.BOT_TOKEN:
        sys.exit("Не задан BOT_TOKEN. Впишите токен от @BotFather в файл .env")
    db.init_db()
    with db.session() as conn:
        offset = int(db.get_meta(conn, "offset", "0"))
    print("Бот запущен. Остановить: Ctrl+C")
    while True:
        try:
            updates = tg.get_updates(offset)
        except Exception as exc:
            print(f"[ошибка связи с Telegram] {exc}")
            time.sleep(5)
            continue
        for update in updates:
            offset = update["update_id"] + 1
            try:
                handle_update(update)
            except Exception:
                traceback.print_exc()
        if updates:
            with db.session() as conn:
                db.set_meta(conn, "offset", offset)


if __name__ == "__main__":
    run()
