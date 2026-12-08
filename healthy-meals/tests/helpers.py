"""Общие помощники для тестов: заявка → утверждение → абонемент."""
from datetime import timedelta

from app import billing, catalog, services
from app.db import connect, hash_password, now_iso, today_local

APPLICATION = dict(height_cm=175, weight_kg=70, age=30, sex="male", goal="lose", desired_kcal=None,
                   health_flag=False, restrictions="нет", address="ул. Мира 1", contact="+998901234567")


def add_staff(login: str, role: str, password: str = "correct-horse-1") -> None:
    with connect() as conn:
        conn.execute("INSERT INTO staff (login, password_hash, role, created_at) VALUES (?, ?, ?, ?)",
                     (login, hash_password(password), role, now_iso()))


def approved_request(telegram_id=1, name="Анна", kcal="1600", **over) -> int:
    rid = services.create_application(telegram_id=telegram_id, username=f"user{telegram_id}", name=name,
                                      data=dict(APPLICATION, **over))
    services.apply_action(rid, actor="diet", action="approve", kcal=kcal, comment="", confirm_special=True)
    return rid


def dish(name="Овсянка", kcal=300, meals=(1,), **over) -> int:
    form = dict(name=name, kcal=str(kcal), meals=[str(m) for m in meals], protein="10", fat="5", carbs="40",
                allergens="", composition="овёс, вода", portion_g="200")
    form.update(over)
    return catalog.dish_save(None, form, "diet")[0]


def tariff(name="Здоровый 1600", kcal=1600, days=30, price=900000) -> int:
    return billing.tariff_save(None, dict(name=name, kcal=str(kcal), days=str(days), price=str(price), active="1"), "admin")


def full_menu(kcal=1600, day=None, approve=True) -> int:
    """Меню из пяти приёмов пищи по одному блюду; калорийность ровно равна плану."""
    day = (day or today_local()).isoformat()
    menu_id = catalog.menu_create(kcal, day, "diet")
    for no in range(1, 6):
        catalog.menu_add_item(menu_id, no, dish(f"Блюдо {no} {kcal} {day}", kcal // 5, meals=(no,)), "1", "diet")
    if approve:
        catalog.menu_approve(menu_id, "diet")
    return menu_id


def active_subscription(request_id, start=None, **kw) -> int:
    t = tariff(**kw)
    start = (start or today_local()).isoformat()
    sub = billing.subscription_create(request_id=request_id, tariff_id=t, start=start, price="900000",
                                      notes="", actor="admin")
    billing.payment_add(sub, amount="900000", method="Наличные", note="", actor="admin")
    return sub
