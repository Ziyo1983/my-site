import re

import pytest
from fastapi.testclient import TestClient

from app import services
from app.db import connect, hash_password, now_iso
from app.main import create_app

APPLICATION = dict(height_cm=175, weight_kg=70, age=30, sex="male", goal="lose", desired_kcal=None,
                   health_flag=False, restrictions="нет", address="ул. Мира 1", contact="+998901234567")


@pytest.fixture
def client():
    with connect() as conn:
        conn.execute("INSERT INTO staff (login, password_hash, role, created_at) VALUES (?, ?, 'dietitian', ?)",
                     ("diet", hash_password("correct-horse-1"), now_iso()))
    with TestClient(create_app(), follow_redirects=False) as c:
        yield c


def token(client, path="/login"):
    html = client.get(path).text
    return re.search(r'name="csrf" value="([^"]+)"', html).group(1)


def login(client, password="correct-horse-1"):
    return client.post("/login", data={"login": "diet", "password": password, "csrf": token(client)})


def test_requires_login(client):
    assert client.get("/requests").headers["location"] == "/login"
    assert client.get("/requests/1").headers["location"] == "/login"


def test_login_wrong_and_right_password(client):
    assert "Неверный логин" in login(client, "wrong").text
    assert login(client).status_code == 303
    assert client.get("/requests").status_code == 200


def test_bruteforce_limit(client):
    for _ in range(5):
        login(client, "bad")
    assert "Слишком много попыток" in login(client).text


def test_csrf_required(client):
    login(client)
    r = client.post("/logout", data={"csrf": "bad"})
    assert r.status_code == 403


def test_list_and_card_show_special_flag(client):
    services.create_application(telegram_id=1, username="ann", name="Анна", data=APPLICATION)
    sp = dict(APPLICATION, restrictions="аллергия на мёд")
    services.create_application(telegram_id=2, username=None, name="Борис", data=sp)
    login(client)
    page = client.get("/requests").text
    assert "Анна" in page and "Борис" in page
    # особый случай показывается первым
    assert page.index("Борис") < page.index("Анна")
    assert "Особый случай" in client.get("/requests/2").text
    assert "Особый случай" not in client.get("/requests/1").text


def test_approve_flow_and_special_confirmation(client):
    services.create_application(telegram_id=1, username="ann", name="Анна", data=APPLICATION)
    services.create_application(telegram_id=2, username=None, name="Борис",
                                data=dict(APPLICATION, health_flag=True))
    login(client)
    tok = token(client, "/requests/1")

    # обычная заявка: утверждение с правкой калорийности
    r = client.post("/requests/1", data={"action": "approve", "kcal": "1650", "comment": "ок", "csrf": tok})
    assert r.status_code == 303
    req = services.get_request(1)
    assert (req["status"], req["approved_kcal"], req["approved_by"]) == ("approved", 1650, "diet")

    # закрытую заявку менять нельзя
    r = client.post("/requests/1", data={"action": "reject", "comment": "x", "csrf": tok})
    assert "уже закрыта" in r.text

    # особый случай без галочки не утверждается
    r = client.post("/requests/2", data={"action": "approve", "kcal": "1800", "csrf": tok})
    assert "особый случай" in r.text.lower()
    assert services.get_request(2)["status"] == "new"
    # с галочкой — утверждается
    client.post("/requests/2", data={"action": "approve", "kcal": "1800", "confirm_special": "1", "csrf": tok})
    assert services.get_request(2)["status"] == "approved"

    with connect() as conn:
        actions = [row["action"] for row in conn.execute("SELECT action FROM audit_log ORDER BY id")]
    assert "request_approve" in actions


def test_validation_errors(client):
    services.create_application(telegram_id=1, username="ann", name="Анна", data=APPLICATION)
    login(client)
    tok = token(client, "/requests/1")
    assert "от 800 до 5000" in client.post("/requests/1", data={"action": "save", "kcal": "50", "csrf": tok}).text
    assert "укажите калорийность" in client.post("/requests/1", data={"action": "approve", "csrf": tok}).text
    assert "причину" in client.post("/requests/1", data={"action": "reject", "csrf": tok}).text


def test_html_is_escaped(client):
    services.create_application(telegram_id=1, username=None, name="<script>alert(1)</script>",
                                data=dict(APPLICATION, restrictions="<img src=x onerror=alert(1)>"))
    login(client)
    page = client.get("/requests/1").text
    assert "<script>alert(1)" not in page and "<img src=x" not in page


def test_special_case_kcal_field_not_prefilled(client):
    services.create_application(telegram_id=1, username=None, name="Анна", data=APPLICATION)
    services.create_application(telegram_id=2, username=None, name="Борис", data=dict(APPLICATION, health_flag=True))
    login(client)
    regular = client.get("/requests/1").text
    special = client.get("/requests/2").text
    assert re.search(r'name="kcal"[^>]*value="\d+"', regular)
    assert re.search(r'name="kcal"[^>]*value=""', special)   # диетолог вводит число сам
