import re

import pytest
from fastapi.testclient import TestClient

from app import billing, catalog, delivery
from app.db import today_local
from app.main import create_app
from tests.helpers import active_subscription, add_staff, approved_request, full_menu
from tests.test_web_stage2 import FakeBot, as_role, token

DAY = today_local().isoformat()


@pytest.fixture
def c():
    for login, role in (("diet", "dietitian"), ("adm", "admin"), ("cook", "kitchen"), ("cour", "courier")):
        add_staff(login, role)
    with TestClient(create_app(), follow_redirects=False) as client:
        client.app.state.bot = FakeBot()
        yield client


def seed():
    rid = approved_request(telegram_id=7, name="Азиза", kcal="1600", address="Секретная ул. 99", restrictions="не ем рыбу")
    sub = active_subscription(rid)
    full_menu(1600, today_local())
    delivery.ensure(DAY)
    return sub, delivery.list_for(DAY)[0]["id"]


def test_kitchen_page_shows_portions_but_no_addresses(c):
    seed()
    as_role(c, "cook")
    page = c.get(f"/kitchen?date={DAY}").text
    assert "Что готовить" in page and "Блюдо 3 1600" in page and "Азиза" in page
    assert "не ем рыбу" in page and "⚠" in page                     # ограничения заметны кухне
    assert "Секретная ул. 99" not in page and "998901234567" not in page   # адрес и телефон кухне не нужны
    assert "Нет утверждённого меню" not in page


def test_kitchen_page_warns_about_missing_menu(c):
    rid = approved_request(telegram_id=7, kcal="1600")
    active_subscription(rid)                                         # меню не создано
    as_role(c, "cook")
    assert "Нет утверждённого меню" in c.get(f"/kitchen?date={DAY}").text


def test_courier_sees_address_and_changes_status_with_client_message(c):
    sub, did = seed()
    as_role(c, "cook")
    tok = token(c, f"/kitchen?date={DAY}")
    c.post(f"/deliveries/{did}/status", data={"status": "ready", "back": "kitchen", "csrf": tok})
    assert delivery.get(did)["status"] == "ready"

    as_role(c, "cour")
    page = c.get(f"/deliveries?date={DAY}").text
    assert "Секретная ул. 99" in page and "Выехал" in page
    tok = token(c, f"/deliveries?date={DAY}")
    c.post(f"/deliveries/{did}/status", data={"status": "on_way", "csrf": tok})
    assert "выехал" in c.app.state.bot.sent[-1][1] and c.app.state.bot.sent[-1][0] == 7
    c.post(f"/deliveries/{did}/status", data={"status": "delivered", "csrf": tok})
    assert delivery.get(did)["status"] == "delivered"
    assert "доставлен" in c.app.state.bot.sent[-1][1]

    as_role(c, "adm")
    detail = c.get(f"/subscriptions/{sub}").text
    assert "История доставок" in detail and "Доставлена" in detail


def test_wrong_role_cannot_set_status(c):
    _, did = seed()
    as_role(c, "cook")
    tok = token(c, f"/kitchen?date={DAY}")
    c.post(f"/deliveries/{did}/status", data={"status": "on_way", "back": "kitchen", "csrf": tok})   # кухня не возит
    assert delivery.get(did)["status"] == "planned"
    assert "нельзя ставить" in c.get(f"/kitchen?date={DAY}").text            # причина показана сообщением

    as_role(c, "diet")                                                       # диетолог только смотрит
    tok = token(c, f"/kitchen?date={DAY}")
    c.post(f"/deliveries/{did}/status", data={"status": "ready", "back": "kitchen", "csrf": tok})
    assert delivery.get(did)["status"] == "planned"
    assert ">Собрано</button>" not in c.get(f"/kitchen?date={DAY}").text        # кнопок у диетолога нет

    as_role(c, "cour")
    tok = token(c, f"/deliveries?date={DAY}")
    c.post("/kitchen/ready", data={"date": DAY, "csrf": tok})                # курьер не отмечает «всё собрано»
    assert delivery.get(did)["status"] == "planned"


def test_problem_needs_reason_and_is_visible(c):
    _, did = seed()
    as_role(c, "adm")
    tok = token(c, f"/deliveries?date={DAY}")
    c.post(f"/deliveries/{did}/status", data={"status": "problem", "note": "", "csrf": tok})
    assert delivery.get(did)["status"] == "planned"
    c.post(f"/deliveries/{did}/status", data={"status": "problem", "note": "Нет дома", "csrf": tok})
    page = c.get(f"/deliveries?date={DAY}").text
    assert "Нет дома" in page and "Проблема" in page
    assert "задержка" in c.app.state.bot.sent[-1][1]


def test_all_ready_button_and_csrf(c):
    seed()
    as_role(c, "cook")
    assert c.post("/kitchen/ready", data={"date": DAY, "csrf": "bad"}).status_code == 403
    tok = token(c, f"/kitchen?date={DAY}")
    c.post("/kitchen/ready", data={"date": DAY, "csrf": tok})
    assert delivery.kitchen_sheet(DAY)["counts"]["ready"] == 1
    assert "Всё собрано" not in c.get(f"/kitchen?date={DAY}").text            # кнопка пропала


def test_bad_date_falls_back_to_default(c):
    as_role(c, "cook")
    assert c.get("/kitchen?date=ерунда").status_code == 200
    assert c.get("/deliveries?date=2026-13-45").status_code == 403           # у кухни нет доступа к доставкам
