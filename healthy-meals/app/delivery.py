"""Доставки: создаются на каждый день активного абонемента, статусы ведут кухня и курьер."""
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from . import calc, catalog
from .config import settings
from .db import connect, log_action, now_iso, today_local

STATUSES = {
    "planned": "Запланирована",
    "ready": "Собрана",
    "on_way": "В пути",
    "delivered": "Доставлена",
    "problem": "Проблема",
    "skipped": "Пропуск",
}

# Из какого статуса в какие можно перейти
FLOW = {
    "planned": {"ready", "skipped", "problem"},
    "ready": {"on_way", "problem", "skipped", "planned"},
    "on_way": {"delivered", "problem"},
    "problem": {"ready", "on_way", "delivered", "skipped"},
    "delivered": set(),
    "skipped": {"planned"},
}
# Кто какой статус может ставить
ROLE_CAN = {
    "ready": {"kitchen", "admin", "owner"},
    "on_way": {"courier", "admin", "owner"},
    "delivered": {"courier", "admin", "owner"},
    "problem": {"courier", "kitchen", "admin", "owner"},
    "skipped": {"admin", "owner"},
    "planned": {"admin", "owner"},
}
NEEDS_NOTE = {"problem", "skipped"}

# Что пишем клиенту при смене статуса (None — не пишем)
CLIENT_TEXT = {
    "on_way": "Курьер выехал к вам с заказом. Приятного аппетита!",
    "delivered": "Заказ доставлен. Приятного аппетита! Если что-то не так, напишите нам.",
    "problem": "Возникла задержка с доставкой. Менеджер скоро свяжется с вами.",
}
CLIENT_STATUS_TEXT = {
    "planned": "Заказ на сегодня принят, мы его готовим.",
    "ready": "Заказ собран, скоро его заберёт курьер.",
    "on_way": "Курьер уже в пути.",
    "delivered": "Заказ доставлен.",
    "problem": "Возникла задержка. Менеджер свяжется с вами.",
    "skipped": "Доставка на сегодня отменена.",
}


class DeliveryError(ValueError):
    """Понятная человеку причина ошибки."""


def default_day() -> date:
    """Для какой даты по умолчанию показывать списки: после часа «закрытия» это завтра, иначе сегодня."""
    now = datetime.now(ZoneInfo(settings.timezone))
    return now.date() + timedelta(days=1) if now.hour >= settings.cutoff_hour else now.date()


def ensure(day: str) -> int:
    """Создаёт доставки на дату для всех оплаченных абонементов, у которых они ещё не созданы.

    Только для сегодняшнего и будущих дней (до 14 дней вперёд): по прошлым датам задним числом ничего не создаём.
    """
    d = date.fromisoformat(day)
    today = today_local()
    if d < today or d > today + timedelta(days=14):
        return 0
    now = now_iso()
    with connect() as conn:
        cur = conn.execute(
            """INSERT OR IGNORE INTO deliveries (subscription_id, delivery_date, status, created_at, updated_at)
               SELECT s.id, ?, 'planned', ?, ? FROM subscriptions s
               WHERE s.status = 'active' AND s.start_date <= ? AND s.end_date >= ?""",
            (day, now, now, day, day))
        return cur.rowcount


_SELECT = """SELECT d.*, s.kcal, s.notes, s.tariff_name, s.client_id, c.name AS client_name, c.telegram_id,
                    r.contact, r.address, r.restrictions, r.special_case
             FROM deliveries d JOIN subscriptions s ON s.id = d.subscription_id
             JOIN clients c ON c.id = s.client_id JOIN requests r ON r.id = s.request_id"""


def list_for(day: str):
    with connect() as conn:
        return conn.execute(_SELECT + " WHERE d.delivery_date = ? ORDER BY c.name COLLATE NOCASE, d.id", (day,)).fetchall()


def get(delivery_id: int):
    with connect() as conn:
        return conn.execute(_SELECT + " WHERE d.id = ?", (delivery_id,)).fetchone()


def counts(rows) -> dict[str, int]:
    result = {key: 0 for key in STATUSES}
    for row in rows:
        result[row["status"]] += 1
    return result


def history(sub_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM deliveries WHERE subscription_id = ? ORDER BY delivery_date", (sub_id,)).fetchall()


def set_status(delivery_id: int, new_status: str, *, actor: str, role: str, note: str = "") -> dict:
    """Меняет статус доставки с проверкой порядка переходов и прав роли.

    Возвращает {"text": сообщение клиенту или None, "telegram_id": ...}.
    """
    note = (note or "").strip()[:300]
    if new_status not in STATUSES:
        raise DeliveryError("Неизвестный статус")
    if role not in ROLE_CAN[new_status]:
        raise DeliveryError("Вашей роли нельзя ставить такой статус")
    row = get(delivery_id)
    if row is None:
        raise DeliveryError("Доставка не найдена")
    if new_status not in FLOW[row["status"]]:
        raise DeliveryError(f"Из статуса «{STATUSES[row['status']]}» нельзя перейти в «{STATUSES[new_status]}»")
    if new_status in NEEDS_NOTE and not note:
        raise DeliveryError("Укажите причину")
    delivered_at = now_iso() if new_status == "delivered" else None
    with connect() as conn:
        conn.execute(
            """UPDATE deliveries SET status = ?, note = ?, updated_by = ?, updated_at = ?,
               delivered_at = COALESCE(?, delivered_at) WHERE id = ?""",
            (new_status, note or None, actor, now_iso(), delivered_at, delivery_id))
        log_action(conn, actor, f"delivery_{new_status}", None,
                   f"delivery={delivery_id}; subscription={row['subscription_id']}; date={row['delivery_date']}; note={note[:80]}")
    return {"text": CLIENT_TEXT.get(new_status), "telegram_id": row["telegram_id"]}


def mark_all_ready(day: str, *, actor: str, role: str) -> int:
    """Кухня отмечает: всё на дату собрано. Меняет только «запланированные»."""
    if role not in ROLE_CAN["ready"]:
        raise DeliveryError("Вашей роли нельзя ставить такой статус")
    with connect() as conn:
        n = conn.execute("UPDATE deliveries SET status = 'ready', updated_by = ?, updated_at = ? "
                         "WHERE delivery_date = ? AND status = 'planned'", (actor, now_iso(), day)).rowcount
        log_action(conn, actor, "delivery_all_ready", None, f"date={day}; count={n}")
    return n


def cancel_future(conn, sub_id: int, reason: str) -> int:
    """При отмене абонемента не привозим то, что ещё не собрано: будущие «запланированные» доставки пропускаются."""
    return conn.execute(
        "UPDATE deliveries SET status = 'skipped', note = ?, updated_at = ? "
        "WHERE subscription_id = ? AND status = 'planned' AND delivery_date >= ?",
        (f"Абонемент отменён: {reason}"[:300], now_iso(), sub_id, today_local().isoformat())).rowcount


def today_for_client(telegram_id: int, day: str):
    with connect() as conn:
        return conn.execute(_SELECT + " WHERE c.telegram_id = ? AND d.delivery_date = ? ORDER BY d.id",
                            (telegram_id, day)).fetchall()


def kitchen_sheet(day: str) -> dict:
    """Всё для кухни на дату: сколько порций каждого блюда готовить, чего не хватает и кого собирать."""
    rows = list_for(day)
    active = [r for r in rows if r["status"] != "skipped"]
    regular = [r for r in active if not r["special_case"]]
    special = [r for r in active if r["special_case"]]

    by_plan: dict[int, int] = {}
    for r in regular:
        by_plan[r["kcal"]] = by_plan.get(r["kcal"], 0) + 1

    plans, missing = [], []
    dishes: dict[tuple[int, int], dict] = {}
    for kcal in sorted(by_plan):
        n = by_plan[kcal]
        menu = catalog.menu_get(kcal, day)
        ok = menu is not None and menu["status"] == "approved"
        plans.append({"kcal": kcal, "clients": n, "ok": ok, "menu_status": menu["status"] if menu else None})
        if not ok:
            missing.append({"kcal": kcal, "clients": n, "menu_status": menu["status"] if menu else None})
            continue
        for meal_no, meal in catalog.menu_detail(menu["id"])["meals"].items():
            for it in meal["items"]:
                entry = dishes.setdefault((meal_no, it["id"]), {
                    "meal_no": meal_no, "name": it["name"], "composition": it["composition"],
                    "portion_g": it["portion_g"], "allergens": it["allergens"], "total": 0.0, "per_plan": {}})
                entry["total"] += it["portions"] * n
                entry["per_plan"][kcal] = entry["per_plan"].get(kcal, 0) + it["portions"] * n

    meals = {no: [] for no in catalog.MEALS}
    for (meal_no, _), entry in sorted(dishes.items(), key=lambda kv: (kv[0][0], kv[1]["name"].lower())):
        entry["kg"] = round(entry["total"] * entry["portion_g"] / 1000, 2) if entry["portion_g"] else None
        meals[meal_no].append(entry)

    people = []
    for r in active:
        notes = calc.meaningful(r["notes"])
        restrictions = calc.meaningful(r["restrictions"])
        people.append({"id": r["id"], "name": r["client_name"], "kcal": r["kcal"], "status": r["status"],
                       "special": bool(r["special_case"]), "notes": notes, "restrictions": restrictions,
                       "attention": bool(notes or restrictions or r["special_case"])})
    return {"day": day, "total": len(active), "skipped": len(rows) - len(active), "plans": plans,
            "missing": missing, "meals": meals, "special": special, "people": people,
            "counts": counts(rows)}
