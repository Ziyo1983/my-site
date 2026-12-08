"""Блюда и меню: справочник блюд, меню на день для каждого плана калорийности."""
from datetime import date, timedelta

from .db import connect, log_action, now_iso

MEALS = {1: "Завтрак", 2: "Второй завтрак", 3: "Обед", 4: "Полдник", 5: "Ужин"}
PORTION_CHOICES = (0.5, 1, 1.5, 2, 3)
DEVIATION_LIMIT = 0.07   # допустимое отклонение калорийности меню от плана (7%)


class CatalogError(ValueError):
    """Понятная человеку причина ошибки."""


def parse_date(text: str) -> date:
    try:
        return date.fromisoformat((text or "").strip())
    except ValueError:
        raise CatalogError("Неверная дата") from None


# ---------------------------------------------------------------- блюда

def _number(text: str, name: str, *, lo: float, hi: float, integer: bool = False, required: bool = False):
    text = (text or "").strip().replace(",", ".")
    if not text:
        if required:
            raise CatalogError(f"Заполните поле «{name}»")
        return None
    try:
        value = float(text)
    except ValueError:
        raise CatalogError(f"«{name}» должно быть числом") from None
    if not lo <= value <= hi:
        raise CatalogError(f"«{name}» должно быть от {lo:g} до {hi:g}")
    return int(value) if integer else value


def dish_list(meal_no: int | None = None, *, include_inactive: bool = True, query: str = ""):
    sql, params = "SELECT * FROM dishes WHERE 1=1", []
    if not include_inactive:
        sql += " AND active = 1"
    if meal_no:
        sql += " AND meals LIKE ?"
        params.append(f"%,{int(meal_no)},%")
    if query.strip():
        sql += " AND name LIKE ?"
        params.append(f"%{query.strip()}%")
    sql += " ORDER BY active DESC, name COLLATE NOCASE"
    with connect() as conn:
        return conn.execute(sql, params).fetchall()


def dish_get(dish_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM dishes WHERE id = ?", (dish_id,)).fetchone()


def dish_usage(dish_id: int) -> dict:
    """Сколько меню используют блюдо (всего и среди утверждённых)."""
    with connect() as conn:
        row = conn.execute(
            """SELECT COUNT(DISTINCT m.id) AS total,
                      COUNT(DISTINCT CASE WHEN m.status = 'approved' THEN m.id END) AS approved
               FROM menu_items i JOIN menus m ON m.id = i.menu_id WHERE i.dish_id = ?""",
            (dish_id,),
        ).fetchone()
    return {"total": row["total"], "approved": row["approved"]}


def dish_save(dish_id: int | None, form: dict, actor: str) -> tuple[int, int]:
    """Создаёт или обновляет блюдо. Возвращает (id, сколько утверждённых меню вернулось в черновик).

    Если у блюда, уже стоящего в утверждённых меню, меняется состав, калорийность, КБЖУ или аллергены,
    такие меню возвращаются в черновик: диетолог должен утвердить их заново.
    """
    name = (form.get("name") or "").strip()
    if not name:
        raise CatalogError("Укажите название блюда")
    kcal = _number(form.get("kcal"), "Калорийность", lo=1, hi=3000, integer=True, required=True)
    meals = sorted({int(m) for m in form.get("meals", []) if str(m) in {"1", "2", "3", "4", "5"}})
    if not meals:
        raise CatalogError("Отметьте хотя бы один приём пищи, для которого подходит блюдо")
    values = {
        "name": name[:120],
        "composition": (form.get("composition") or "").strip()[:1000],
        "portion_g": _number(form.get("portion_g"), "Вес порции", lo=1, hi=2000, integer=True),
        "kcal": kcal,
        "protein": _number(form.get("protein"), "Белки", lo=0, hi=300),
        "fat": _number(form.get("fat"), "Жиры", lo=0, hi=300),
        "carbs": _number(form.get("carbs"), "Углеводы", lo=0, hi=500),
        "allergens": (form.get("allergens") or "").strip()[:200],
        "meals": "," + ",".join(map(str, meals)) + ",",
    }
    reverted = 0
    with connect() as conn:
        if dish_id is None:
            cur = conn.execute(
                """INSERT INTO dishes (name, composition, portion_g, kcal, protein, fat, carbs, allergens,
                   meals, active, created_at) VALUES (:name, :composition, :portion_g, :kcal, :protein,
                   :fat, :carbs, :allergens, :meals, 1, :created)""",
                {**values, "created": now_iso()},
            )
            dish_id = cur.lastrowid
            log_action(conn, actor, "dish_created", None, f"dish={dish_id}")
        else:
            old = conn.execute("SELECT * FROM dishes WHERE id = ?", (dish_id,)).fetchone()
            if old is None:
                raise CatalogError("Блюдо не найдено")
            conn.execute(
                """UPDATE dishes SET name=:name, composition=:composition, portion_g=:portion_g, kcal=:kcal,
                   protein=:protein, fat=:fat, carbs=:carbs, allergens=:allergens, meals=:meals WHERE id=:id""",
                {**values, "id": dish_id},
            )
            nutrition_keys = ("composition", "portion_g", "kcal", "protein", "fat", "carbs", "allergens")
            if any(old[k] != values[k] for k in nutrition_keys):
                reverted = conn.execute(
                    """UPDATE menus SET status = 'draft', approved_by = NULL, approved_at = NULL, updated_at = ?
                       WHERE status = 'approved' AND id IN (SELECT menu_id FROM menu_items WHERE dish_id = ?)""",
                    (now_iso(), dish_id),
                ).rowcount
            log_action(conn, actor, "dish_updated", None, f"dish={dish_id}; menus_reverted={reverted}")
    return dish_id, reverted


def dish_set_active(dish_id: int, active: bool, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE dishes SET active = ? WHERE id = ?", (int(active), dish_id))
        log_action(conn, actor, "dish_activated" if active else "dish_archived", None, f"dish={dish_id}")


# ---------------------------------------------------------------- меню

def menu_get(kcal: int, day: str):
    with connect() as conn:
        return conn.execute("SELECT * FROM menus WHERE kcal = ? AND menu_date = ?", (kcal, day)).fetchone()


def menu_by_id(menu_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM menus WHERE id = ?", (menu_id,)).fetchone()


def menu_detail(menu_id: int) -> dict | None:
    """Меню целиком: приёмы пищи → блюда, с итогами калорийности и БЖУ."""
    menu = menu_by_id(menu_id)
    if menu is None:
        return None
    with connect() as conn:
        items = conn.execute(
            """SELECT i.id AS item_id, i.meal_no, i.portions, d.*
               FROM menu_items i JOIN dishes d ON d.id = i.dish_id
               WHERE i.menu_id = ? ORDER BY i.meal_no, i.id""",
            (menu_id,),
        ).fetchall()
    meals = {no: {"title": title, "items": [], "kcal": 0.0} for no, title in MEALS.items()}
    total = {"kcal": 0.0, "protein": 0.0, "fat": 0.0, "carbs": 0.0}
    for it in items:
        meals[it["meal_no"]]["items"].append(it)
        meals[it["meal_no"]]["kcal"] += it["kcal"] * it["portions"]
        total["kcal"] += it["kcal"] * it["portions"]
        for key in ("protein", "fat", "carbs"):
            total[key] += (it[key] or 0) * it["portions"]
    allergens = sorted({a.strip().lower() for it in items for a in (it["allergens"] or "").split(",") if a.strip()})
    return {"menu": menu, "meals": meals, "total": total, "allergens": allergens,
            "empty_meals": [no for no, m in meals.items() if not m["items"]]}


def menu_create(kcal: int, day: str, actor: str) -> int:
    parse_date(day)
    with connect() as conn:
        if conn.execute("SELECT 1 FROM menus WHERE kcal = ? AND menu_date = ?", (kcal, day)).fetchone():
            raise CatalogError("Меню на эту дату уже есть")
        now = now_iso()
        cur = conn.execute(
            "INSERT INTO menus (kcal, menu_date, status, created_at, updated_at) VALUES (?, ?, 'draft', ?, ?)",
            (kcal, day, now, now),
        )
        log_action(conn, actor, "menu_created", None, f"menu={cur.lastrowid}; kcal={kcal}; date={day}")
        return cur.lastrowid


def _draft_menu(conn, menu_id: int):
    menu = conn.execute("SELECT * FROM menus WHERE id = ?", (menu_id,)).fetchone()
    if menu is None:
        raise CatalogError("Меню не найдено")
    if menu["status"] != "draft":
        raise CatalogError("Меню утверждено. Чтобы изменить, сначала верните его в черновик")
    return menu


def menu_add_item(menu_id: int, meal_no: int, dish_id: int, portions: str, actor: str) -> None:
    if meal_no not in MEALS:
        raise CatalogError("Неверный приём пищи")
    try:
        qty = float((portions or "1").replace(",", "."))
    except ValueError:
        raise CatalogError("Порции должны быть числом") from None
    if not 0.25 <= qty <= 5:
        raise CatalogError("Порций может быть от 0,25 до 5")
    with connect() as conn:
        _draft_menu(conn, menu_id)
        dish = conn.execute("SELECT * FROM dishes WHERE id = ?", (dish_id,)).fetchone()
        if dish is None or not dish["active"]:
            raise CatalogError("Блюдо не найдено или убрано в архив")
        if conn.execute("SELECT 1 FROM menu_items WHERE menu_id=? AND meal_no=? AND dish_id=?",
                        (menu_id, meal_no, dish_id)).fetchone():
            raise CatalogError("Это блюдо уже есть в приёме пищи")
        conn.execute("INSERT INTO menu_items (menu_id, meal_no, dish_id, portions) VALUES (?, ?, ?, ?)",
                     (menu_id, meal_no, dish_id, qty))
        conn.execute("UPDATE menus SET updated_at = ? WHERE id = ?", (now_iso(), menu_id))
        log_action(conn, actor, "menu_item_added", None, f"menu={menu_id}; meal={meal_no}; dish={dish_id}")


def menu_remove_item(menu_id: int, item_id: int, actor: str) -> None:
    with connect() as conn:
        _draft_menu(conn, menu_id)
        conn.execute("DELETE FROM menu_items WHERE id = ? AND menu_id = ?", (item_id, menu_id))
        conn.execute("UPDATE menus SET updated_at = ? WHERE id = ?", (now_iso(), menu_id))
        log_action(conn, actor, "menu_item_removed", None, f"menu={menu_id}; item={item_id}")


def menu_approve(menu_id: int, actor: str, confirm_deviation: bool = False, confirm_reviewed: bool = False) -> None:
    """Утверждает меню. Нужно 5 заполненных приёмов; при отклонении от плана больше 7% нужно явное подтверждение.

    Черновик, который составил ИИ, утверждается только после отметки, что диетолог сам всё проверил.
    """
    detail = menu_detail(menu_id)
    if detail is None:
        raise CatalogError("Меню не найдено")
    if detail["menu"]["status"] == "approved":
        raise CatalogError("Меню уже утверждено")
    if detail["menu"]["ai_generated"] and not confirm_reviewed:
        raise CatalogError("Этот черновик составил ИИ. Проверьте блюда, порции и аллергены и отметьте галочкой, "
                           "что вы проверили меню")
    if detail["empty_meals"]:
        names = ", ".join(MEALS[n].lower() for n in detail["empty_meals"])
        raise CatalogError(f"В меню должно быть 5 приёмов пищи. Не заполнено: {names}")
    plan = detail["menu"]["kcal"]
    deviation = (detail["total"]["kcal"] - plan) / plan
    if abs(deviation) > DEVIATION_LIMIT and not confirm_deviation:
        raise CatalogError(f"Калорийность меню ({detail['total']['kcal']:.0f}) отличается от плана ({plan}) на "
                           f"{deviation * 100:+.0f}%. Поправьте блюда или отметьте галочкой, что так и задумано")
    with connect() as conn:
        conn.execute("UPDATE menus SET status='approved', approved_by=?, approved_at=?, updated_at=? WHERE id=?",
                     (actor, now_iso(), now_iso(), menu_id))
        log_action(conn, actor, "menu_approved", None,
                   f"menu={menu_id}; kcal_total={detail['total']['kcal']:.0f}; deviation_confirmed={confirm_deviation}; "
                   f"ai_draft_reviewed={bool(detail['menu']['ai_generated'])}")


def menu_to_draft(menu_id: int, actor: str) -> None:
    with connect() as conn:
        conn.execute("UPDATE menus SET status='draft', approved_by=NULL, approved_at=NULL, updated_at=? WHERE id=?",
                     (now_iso(), menu_id))
        log_action(conn, actor, "menu_to_draft", None, f"menu={menu_id}")


def menu_clear(menu_id: int, actor: str) -> None:
    """Убирает все блюда из черновика (и пометку ИИ), чтобы собрать меню заново."""
    with connect() as conn:
        _draft_menu(conn, menu_id)
        conn.execute("DELETE FROM menu_items WHERE menu_id = ?", (menu_id,))
        conn.execute("UPDATE menus SET ai_generated = 0, ai_note = NULL, updated_at = ? WHERE id = ?",
                     (now_iso(), menu_id))
        log_action(conn, actor, "menu_cleared", None, f"menu={menu_id}")


def menu_fill_from_ai(kcal: int, day: str, items: list[tuple[int, int, float]], note: str, actor: str,
                      details: str = "") -> int:
    """Записывает черновик, составленный ИИ: (приём, блюдо, порции). Только в пустое место.

    Создаёт меню, если его нет; заполняет уже существующее только если это пустой черновик.
    Всё делается в одной транзакции: либо меню целиком, либо ничего.
    """
    parse_date(day)
    with connect() as conn:
        menu = conn.execute("SELECT * FROM menus WHERE kcal = ? AND menu_date = ?", (kcal, day)).fetchone()
        now = now_iso()
        if menu is None:
            menu_id = conn.execute(
                "INSERT INTO menus (kcal, menu_date, status, ai_generated, ai_note, created_at, updated_at) "
                "VALUES (?, ?, 'draft', 1, ?, ?, ?)", (kcal, day, note[:1000], now, now)).lastrowid
        else:
            menu_id = menu["id"]
            if menu["status"] != "draft" or conn.execute(
                    "SELECT 1 FROM menu_items WHERE menu_id = ?", (menu_id,)).fetchone():
                raise CatalogError("На эту дату меню уже заполнено. Очистите черновик, если хотите составить заново")
            conn.execute("UPDATE menus SET ai_generated = 1, ai_note = ?, updated_at = ? WHERE id = ?",
                         (note[:1000], now, menu_id))
        conn.executemany("INSERT INTO menu_items (menu_id, meal_no, dish_id, portions) VALUES (?, ?, ?, ?)",
                         [(menu_id, meal_no, dish_id, portions) for meal_no, dish_id, portions in items])
        log_action(conn, actor, "menu_ai_draft", None, f"menu={menu_id}; kcal={kcal}; date={day}; {details}")
        return menu_id


def menu_copy(menu_id: int, start: str, days: int, actor: str) -> tuple[int, list[str]]:
    """Копирует меню (как черновики) на `days` дней подряд. Существующие даты пропускает."""
    first = parse_date(start)
    if not 1 <= days <= 31:
        raise CatalogError("Количество дней: от 1 до 31")
    created, skipped = 0, []
    with connect() as conn:
        src = conn.execute("SELECT * FROM menus WHERE id = ?", (menu_id,)).fetchone()
        if src is None:
            raise CatalogError("Меню не найдено")
        items = conn.execute("SELECT meal_no, dish_id, portions FROM menu_items WHERE menu_id = ?",
                             (menu_id,)).fetchall()
        for offset in range(days):
            day = (first + timedelta(days=offset)).isoformat()
            if conn.execute("SELECT 1 FROM menus WHERE kcal = ? AND menu_date = ?", (src["kcal"], day)).fetchone():
                skipped.append(day)
                continue
            now = now_iso()
            new_id = conn.execute(
                """INSERT INTO menus (kcal, menu_date, status, ai_generated, ai_note, created_at, updated_at)
                   VALUES (?, ?, 'draft', ?, ?, ?, ?)""",
                (src["kcal"], day, src["ai_generated"], src["ai_note"], now, now)).lastrowid
            conn.executemany("INSERT INTO menu_items (menu_id, meal_no, dish_id, portions) VALUES (?, ?, ?, ?)",
                             [(new_id, i["meal_no"], i["dish_id"], i["portions"]) for i in items])
            created += 1
        log_action(conn, actor, "menu_copied", None, f"from={menu_id}; created={created}; skipped={len(skipped)}")
    return created, skipped


def menu_matrix(levels: list[int], start: date, span: int = 14) -> dict:
    """Какие меню уже есть: {(ккал, 'YYYY-MM-DD'): строка меню}."""
    end = start + timedelta(days=span - 1)
    with connect() as conn:
        rows = conn.execute("SELECT * FROM menus WHERE menu_date BETWEEN ? AND ?",
                            (start.isoformat(), end.isoformat())).fetchall()
    return {(r["kcal"], r["menu_date"]): r for r in rows}
