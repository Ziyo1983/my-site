"""Бизнес-логика заявок. Бот и веб-панель работают через эти функции."""
from . import calc
from .db import connect, log_action, now_iso

STATUSES = {
    "new": "Новая",
    "review": "На проверке",
    "approved": "Утверждена",
    "rejected": "Отклонена",
}
OPEN_STATUSES = ("new", "review")


def open_request_for(telegram_id: int):
    """Незакрытая заявка клиента (чтобы не создавать дубли)."""
    with connect() as conn:
        return conn.execute(
            """SELECT r.* FROM requests r JOIN clients c ON c.id = r.client_id
               WHERE c.telegram_id = ? AND r.status IN ('new', 'review')
               ORDER BY r.id DESC LIMIT 1""",
            (telegram_id,),
        ).fetchone()


def create_application(*, telegram_id: int, username: str | None, name: str, data: dict) -> int:
    """Сохраняет клиента и заявку, считает черновик калорийности и признак особого случая."""
    reasons = calc.special_reasons(
        age=data["age"], height_cm=data["height_cm"], weight_kg=data["weight_kg"],
        health_flag=data["health_flag"], restrictions=data["restrictions"],
        desired_kcal=data.get("desired_kcal"),
    )
    suggested = calc.suggest_kcal(data["sex"], data["age"], data["height_cm"], data["weight_kg"], data["goal"])
    now = now_iso()
    with connect() as conn:
        conn.execute(
            """INSERT INTO clients (telegram_id, telegram_username, name, contact, address, created_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(telegram_id) DO UPDATE SET
                 telegram_username = excluded.telegram_username, name = excluded.name,
                 contact = excluded.contact, address = excluded.address""",
            (telegram_id, username, name, data["contact"], data["address"], now),
        )
        client_id = conn.execute("SELECT id FROM clients WHERE telegram_id = ?", (telegram_id,)).fetchone()["id"]
        cur = conn.execute(
            """INSERT INTO requests
               (client_id, height_cm, weight_kg, age, sex, goal, desired_kcal, restrictions,
                health_flag, special_case, special_reasons, suggested_kcal, contact, address,
                status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)""",
            (client_id, data["height_cm"], data["weight_kg"], data["age"], data["sex"], data["goal"],
             data.get("desired_kcal"), data["restrictions"], int(data["health_flag"]),
             int(bool(reasons)), "; ".join(reasons), suggested, data["contact"], data["address"], now, now),
        )
        request_id = cur.lastrowid
        log_action(conn, f"client:{telegram_id}", "request_created", request_id,
                   "особый случай" if reasons else "")
    return request_id


def list_requests(status: str | None = None):
    query = """SELECT r.*, c.name AS client_name, c.telegram_username, c.telegram_id
               FROM requests r JOIN clients c ON c.id = r.client_id"""
    params: tuple = ()
    if status in STATUSES:
        query += " WHERE r.status = ?"
        params = (status,)
    # Сначала особые случаи, затем самые старые: так важное не теряется
    query += " ORDER BY r.special_case DESC, r.created_at ASC" if status in OPEN_STATUSES or status is None \
        else " ORDER BY r.updated_at DESC"
    with connect() as conn:
        return conn.execute(query, params).fetchall()


def status_counts() -> dict[str, int]:
    with connect() as conn:
        rows = conn.execute("SELECT status, COUNT(*) AS n FROM requests GROUP BY status").fetchall()
    counts = {key: 0 for key in STATUSES}
    counts.update({row["status"]: row["n"] for row in rows})
    return counts


def get_request(request_id: int):
    with connect() as conn:
        return conn.execute(
            """SELECT r.*, c.name AS client_name, c.telegram_username, c.telegram_id
               FROM requests r JOIN clients c ON c.id = r.client_id WHERE r.id = ?""",
            (request_id,),
        ).fetchone()


class ActionError(ValueError):
    """Понятная человеку причина, почему действие не выполнено."""


def apply_action(request_id: int, *, actor: str, action: str, kcal: str, comment: str,
                 confirm_special: bool) -> dict:
    """Действие диетолога: сохранить, взять в работу, утвердить или отклонить.

    Возвращает {"notify_client": True/False, ...}, чтобы вызывающий код отправил сообщение клиенту.
    """
    req = get_request(request_id)
    if req is None:
        raise ActionError("Заявка не найдена")
    if req["status"] in ("approved", "rejected"):
        raise ActionError("Заявка уже закрыта")

    kcal_value: int | None = None
    if kcal.strip():
        if not kcal.strip().isdigit() or not 800 <= int(kcal) <= 5000:
            raise ActionError("Калорийность должна быть числом от 800 до 5000")
        kcal_value = int(kcal)
    comment = comment.strip()[:2000]

    new_status = req["status"]
    approved_at = req["approved_at"]
    approved_by = req["approved_by"]
    if action == "review":
        new_status = "review"
    elif action == "approve":
        if kcal_value is None:
            raise ActionError("Чтобы утвердить, укажите калорийность")
        if req["special_case"] and not confirm_special:
            raise ActionError("Это особый случай: подтвердите галочкой, что вы лично учли состояние клиента")
        new_status, approved_at, approved_by = "approved", now_iso(), actor
    elif action == "reject":
        if not comment:
            raise ActionError("Чтобы отклонить, напишите причину в комментарии")
        new_status = "rejected"
    elif action != "save":
        raise ActionError("Неизвестное действие")

    with connect() as conn:
        conn.execute(
            """UPDATE requests SET status = ?, approved_kcal = ?, dietitian_comment = ?,
               approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?""",
            (new_status, kcal_value, comment, approved_by, approved_at, now_iso(), request_id),
        )
        log_action(conn, actor, f"request_{action}", request_id,
                   f"status={new_status}; kcal={kcal_value}")
    return {"notify_client": action == "approve", "kcal": kcal_value,
            "telegram_id": req["telegram_id"], "status": new_status}
