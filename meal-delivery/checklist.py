"""Чек-лист клиента: всё, что нужно диетологу, чтобы отправить питание, на одном экране."""
from datetime import date

import db
import intake


def _fmt_money(n):
    return f"{int(n):,}".replace(",", " ") + " сум"


def _d(value):
    return date.fromisoformat(str(value)[:10]).strftime("%d.%m.%Y")


def build(conn, client_id):
    """Возвращает словарь: text (для копирования), ready (список пунктов), can_send, missing."""
    c = conn.execute("SELECT * FROM clients WHERE id = ?", (client_id,)).fetchone()
    req = conn.execute("SELECT * FROM requests WHERE client_id = ? ORDER BY id DESC LIMIT 1",
                       (client_id,)).fetchone()
    profile = db.get_profile(conn, client_id)
    sub = conn.execute("SELECT * FROM subscriptions WHERE client_id = ? ORDER BY id DESC LIMIT 1",
                       (client_id,)).fetchone()

    if req:  # заявка оформлена — берём данные из неё
        p = {"gender": req["gender"], "age": req["age"], "height": req["height_cm"],
             "weight": req["weight_kg"], "goal": req["goal"], "prefs": req["preferences"],
             "district": req["district"], "address": req["address"],
             "wanted": req["wanted_kcal"]}
        special = bool(req["special"])
        special_note = req["special_reason"] or req["health_note"] or ""
    else:  # анкета ещё собирается в переписке
        p = {k: profile.get(k) for k in ("gender", "age", "height", "weight", "goal", "prefs",
                                         "district", "address", "wanted")}
        special = profile.get("health") == "yes"
        special_note = profile.get("health_note", "")
    phone = c["phone"] or profile.get("phone")
    name = c["name"] or profile.get("name")

    contact = c["contact_pref"] or "Telegram"
    if c["username"]:
        contact += f" (@{c['username']})"

    kcal = []
    if req and req["approved_kcal"]:
        kcal.append(f"утверждено {req['approved_kcal']} ккал")
    if req and req["hint_kcal"]:
        kcal.append(f"ориентир {req['hint_kcal']}")
    if p.get("wanted"):
        kcal.append(f"клиент хочет {p['wanted']}")

    lines = [
        "ЧЕК-ЛИСТ КЛИЕНТА",
        f"Имя: {name or '—'}",
        f"Телефон: {phone or '—'}",
        f"Связь: {contact}",
        f"Пол, возраст: {intake.GENDERS.get(p['gender'], '—')}, {p['age'] or '—'}",
        f"Рост, вес: {p['height'] or '—'} см, {p['weight'] or '—'} кг",
        f"Цель: {intake.GOALS.get(p['goal'], '—')}",
        f"Калорийность: {'; '.join(kcal) or '—'}",
        f"Ограничения, предпочтения: {p['prefs'] or '—'}",
        f"Здоровье: {'ОСОБЫЙ СЛУЧАЙ — ' + special_note if special else 'клиент не указал особых состояний'}",
        f"Район: {p['district'] or '—'}",
        f"Адрес: {p['address'] or '—'}",
    ]

    paid = db.paid_total(conn, sub["id"]) if sub else 0
    if sub:
        code, label = db.subscription_status(sub, paid)
        lines.append(f"Абонемент: {sub['weeks']} нед., {_d(sub['start_date'])} – {_d(sub['end_date'])}, "
                     f"{_fmt_money(sub['price'])}, оплачено {_fmt_money(paid)} ({label})")
    else:
        lines.append("Абонемент: не оформлен")

    # Что мешает отправлять питание
    missing = []
    for key, label in (("age", "возраст"), ("height", "рост"), ("weight", "вес"), ("goal", "цель"),
                       ("district", "район"), ("address", "адрес"), ("prefs", "ограничения")):
        if not p.get(key):
            missing.append(label)
    if not phone:
        missing.append("телефон")
    approved = bool(req and req["approved_kcal"])
    special_ok = (not special) or bool(req and req["status"] == "approved")
    paid_ok = bool(sub and paid >= sub["price"])
    ready = [
        (not missing, "Анкета заполнена" + (f" (не хватает: {', '.join(missing)})" if missing else "")),
        (approved, "Калорийность утверждена диетологом"),
        (special_ok, "Особый случай разобран диетологом" if special else "Особых состояний нет"),
        (bool(sub), "Абонемент оформлен"),
        (paid_ok, "Абонемент оплачен"),
    ]
    can_send = all(ok for ok, _ in ready)
    lines.append("")
    lines.append("ГОТОВНОСТЬ")
    lines += [("[v] " if ok else "[ ] ") + label for ok, label in ready]
    lines.append("→ МОЖНО ОТПРАВЛЯТЬ ПИТАНИЕ" if can_send else "→ Пока нельзя отправлять питание")
    return {"text": "\n".join(lines), "ready": ready, "can_send": can_send, "missing": missing,
            "in_progress": req is None and any(profile.get(k) for k, _ in
                                               [("name", 0), ("age", 0), ("height", 0)])}
