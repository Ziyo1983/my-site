import re

import pytest
from fastapi.testclient import TestClient

from app import billing, catalog, services
from app.db import today_local
from app.main import create_app
from tests.helpers import add_staff, approved_request, dish, full_menu, tariff


class _Session:
    async def close(self): ...


class FakeBot:
    def __init__(self):
        self.sent = []
        self.session = _Session()

    async def send_message(self, chat_id, text):
        self.sent.append((chat_id, text))


def token(c, path):
    return re.search(r'name="csrf" value="([^"]+)"', c.get(path).text).group(1)


def login_as(c, login):
    c.post("/login", data={"login": login, "password": "correct-horse-1", "csrf": token(c, "/login")})


@pytest.fixture
def app_client():
    for login, role in (("diet", "dietitian"), ("adm", "admin"), ("boss", "owner"), ("cook", "kitchen"),
                        ("cour", "courier")):
        add_staff(login, role)
    with TestClient(create_app(), follow_redirects=False) as c:
        c.app.state.bot = FakeBot()
        yield c


def as_role(c, login):
    c.cookies.clear()
    login_as(c, login)
    return c


PAGES = {"/requests": {"diet", "adm", "boss"}, "/dishes": {"diet", "adm", "boss"},
         "/menus": {"diet", "adm", "boss"}, "/subscriptions": {"adm", "boss"}, "/tariffs": {"adm", "boss"},
         "/kitchen": {"diet", "adm", "boss", "cook"}, "/deliveries": {"adm", "boss", "cour"},
         "/report": {"adm", "boss"}}


def test_roles_access_matrix(app_client):
    for path in PAGES:
        app_client.cookies.clear()
        assert app_client.get(path).headers["location"] == "/login"            # без входа
    for login in ("diet", "adm", "boss", "cook", "cour"):
        as_role(app_client, login)
        for path, allowed in PAGES.items():
            expected = 200 if login in allowed else 403
            assert app_client.get(path).status_code == expected, (login, path)


def test_roles_land_on_their_own_page(app_client):
    for login, target in (("cook", "/kitchen"), ("cour", "/deliveries"), ("diet", "/requests"), ("boss", "/requests")):
        as_role(app_client, login)
        assert app_client.get("/").headers["location"] == target


def test_dietitian_cannot_post_billing_actions(app_client):
    rid = approved_request()
    as_role(app_client, "diet")
    tok = token(app_client, "/dishes")
    assert app_client.post("/tariffs/new", data={"name": "x", "kcal": "1500", "price": "1", "csrf": tok}).status_code == 403
    assert app_client.post("/subscriptions/new", data={"request_id": rid, "csrf": tok}).status_code == 403


def test_dish_and_menu_flow_through_web(app_client):
    tariff(kcal=1600)
    as_role(app_client, "diet")
    tok = token(app_client, "/dishes/new")
    r = app_client.post("/dishes/new", data={"name": "Каша", "kcal": "300", "meals": ["1", "2"], "csrf": tok})
    assert r.status_code == 303
    assert "Каша" in app_client.get("/dishes").text
    bad = app_client.post("/dishes/new", data={"name": "Без приёма", "kcal": "300", "csrf": tok})
    assert "хотя бы один приём" in bad.text

    day = today_local().isoformat()
    assert app_client.get(f"/menus/1600/{day}").status_code == 200           # страница «создать»
    assert app_client.get(f"/menus/1700/{day}").status_code == 404           # нет такого тарифа
    app_client.post(f"/menus/1600/{day}/create", data={"csrf": tok})
    menu = catalog.menu_get(1600, day)
    app_client.post(f"/menus/{menu['id']}/add", data={"meal_no": "1", "dish_id": "1", "portions": "1", "csrf": tok})
    page = app_client.get(f"/menus/1600/{day}").text
    assert "Каша × 1" in page and "Итого: 300 ккал" in page
    approve = app_client.post(f"/menus/{menu['id']}/approve", data={"csrf": tok})
    assert approve.status_code == 303
    assert "Не заполнено" in app_client.get(f"/menus/1600/{day}").text         # flash с причиной
    assert catalog.menu_by_id(menu["id"])["status"] == "draft"


def test_dish_edit_warns_when_menu_reverted(app_client):
    menu_id = full_menu(kcal=1600)
    tariff(kcal=1600)
    as_role(app_client, "diet")
    d = catalog.menu_detail(menu_id)["meals"][1]["items"][0]
    tok = token(app_client, f"/dishes/{d['id']}")
    app_client.post(f"/dishes/{d['id']}", data={"name": d["name"], "kcal": "999", "meals": ["1"], "csrf": tok})
    assert catalog.menu_by_id(menu_id)["status"] == "draft"
    assert "возвращены в черновик" in app_client.get("/dishes").text


def test_subscription_and_payment_flow_with_client_messages(app_client, monkeypatch):
    monkeypatch.setenv("PAYMENT_INSTRUCTIONS", "Карта 1111 2222")
    monkeypatch.setenv("CURRENCY", "сум")
    rid = approved_request(kcal="1650")
    as_role(app_client, "adm")
    tok = token(app_client, "/tariffs/new")
    app_client.post("/tariffs/new", data={"name": "Здоровый 1600", "kcal": "1600", "days": "30", "price": "900000",
                                          "active": "1", "csrf": tok})
    app_client.post("/tariffs/new", data={"name": "Здоровый 2000", "kcal": "2000", "days": "30", "price": "1100000",
                                          "active": "1", "csrf": tok})
    assert "Оформить" in app_client.get("/subscriptions").text                  # заявка ждёт абонемента
    form = app_client.get(f"/subscriptions/new?request_id={rid}").text
    assert re.search(r'<option value="1" data-price="900000" selected>', form)  # предложен ближайший тариф 1600

    r = app_client.post("/subscriptions/new", data={"request_id": rid, "tariff_id": "1", "price": "900000",
                                                    "start": today_local().isoformat(), "notes": "", "csrf": tok})
    assert r.status_code == 303
    chat, text = app_client.app.state.bot.sent[-1]
    assert chat == 1 and "Карта 1111 2222" in text and "900 000" in text
    sub_id = billing.subscription_list(None, today_local())[0]["id"]

    wrong = app_client.post(f"/subscriptions/{sub_id}/payment", data={"amount": "abc", "method": "Наличные", "csrf": tok})
    assert "целым числом" in wrong.text
    app_client.post(f"/subscriptions/{sub_id}/payment", data={"amount": "400000", "method": "Click", "csrf": tok})
    assert billing.subscription_get(sub_id)["status"] == "pending_payment"
    assert len(app_client.app.state.bot.sent) == 1                               # частичная оплата: сообщения нет
    app_client.post(f"/subscriptions/{sub_id}/payment", data={"amount": "500000", "method": "Click", "csrf": tok})
    assert billing.subscription_get(sub_id)["status"] == "active"
    assert "Оплата получена" in app_client.app.state.bot.sent[-1][1]
    page = app_client.get(f"/subscriptions/{sub_id}").text
    assert "adm" in page and "Активен" in page

    # отмена требует причину; оплаченный абонемент напоминает про ручной возврат
    assert "причину" in app_client.post(f"/subscriptions/{sub_id}/cancel", data={"reason": "", "csrf": tok}).text
    app_client.post(f"/subscriptions/{sub_id}/cancel", data={"reason": "переезд", "csrf": tok})
    assert "возврат делается вручную" in app_client.get(f"/subscriptions/{sub_id}").text


def test_csrf_on_new_post_routes(app_client):
    as_role(app_client, "boss")
    assert app_client.post("/tariffs/new", data={"name": "x", "csrf": "bad"}).status_code == 403
    assert app_client.post("/dishes/new", data={"name": "x", "csrf": "bad"}).status_code == 403
    assert app_client.post("/menus/1600/2026-01-01/create", data={"csrf": "bad"}).status_code == 403
