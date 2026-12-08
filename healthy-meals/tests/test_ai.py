"""ИИ-черновик меню: проверка ответа, повторная попытка, лимиты, безопасность и экран диетолога."""
import json
from datetime import date
import re
import sqlite3
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import ai, billing, catalog
from app.config import settings
from app.db import connect, init_db, today_local
from app.main import create_app
from tests.helpers import add_staff, dish, tariff

SECRET = "sk-ant-test-secret-do-not-leak"
PLAN = 1600


@pytest.fixture(autouse=True)
def ai_env(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    tariff(kcal=PLAN)


class FakeClient:
    """Заглушка вместо настоящего ИИ: отдаёт заранее заготовленные ответы и запоминает запросы."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.requests = []
        self.messages = self

    def create(self, **kwargs):
        self.requests.append(kwargs)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        stop = "end_turn"
        if isinstance(reply, tuple):
            reply, stop = reply
        text = reply if isinstance(reply, str) else json.dumps(reply)
        return SimpleNamespace(stop_reason=stop, content=[SimpleNamespace(type="text", text=text)],
                               usage=SimpleNamespace(input_tokens=100, output_tokens=50))


def use(monkeypatch, client):
    monkeypatch.setattr(ai, "_client_factory", lambda **kw: client)
    return client


def library(per_meal=2, kcal=320):
    """По два блюда на каждый приём; ккал на порцию подобраны так, чтобы 1 порция × 5 приёмов = 1600."""
    return {no: [dish(f"Блюдо {no}{chr(97 + i)}", kcal, meals=(no,)) for i in range(per_meal)]
            for no in range(1, 6)}


def good_plan(lib, portions=1):
    return {"meals": [{"meal_no": no, "items": [{"dish_id": ids[0], "portions": portions}]}
                      for no, ids in lib.items()], "note": "Сбалансированный день."}


def day():
    return today_local().isoformat()


def cands_for(lib):
    return {no: [catalog.dish_get(i) for i in ids] for no, ids in lib.items()}


# ---------------------------------------------------------------- проверка ответа ИИ

def test_validate_accepts_good_plan_and_counts_kcal_itself():
    lib = library()
    items, total = ai.validate_plan(good_plan(lib), PLAN, cands_for(lib))
    assert total == 1600 and len(items) == 5


@pytest.mark.parametrize("mutate, reason", [
    (lambda p, lib: p["meals"].pop(), "все пять приёмов"),
    (lambda p, lib: p["meals"].append(p["meals"][0]), "ровно один раз"),
    (lambda p, lib: p["meals"][0]["items"][0].update(dish_id=999999), "нет в списке"),
    (lambda p, lib: p["meals"][0]["items"][0].update(dish_id=lib[2][0]), "нет в списке"),   # блюдо чужого приёма
    (lambda p, lib: p["meals"][0]["items"][0].update(portions=1.3), "из набора"),
    (lambda p, lib: p["meals"][0]["items"][0].update(portions=True), "из набора"),
    (lambda p, lib: p["meals"][0].update(items=[]), "от 1 до 3"),
    (lambda p, lib: p["meals"][0]["items"].append(dict(p["meals"][0]["items"][0])), "повторяется"),
    (lambda p, lib: [m["items"][0].update(portions=2) for m in p["meals"]], "от цели"),      # слишком калорийно
])
def test_validate_rejects_bad_plans(mutate, reason):
    lib = library()
    plan = good_plan(lib)
    mutate(plan, lib)
    with pytest.raises(ai.PlanProblem, match=reason):
        ai.validate_plan(plan, PLAN, cands_for(lib))


@pytest.mark.parametrize("junk", [None, [], "text", {"meals": "x"}, {"meals": [1, 2]}, {"meals": [{"meal_no": [1]}]}])
def test_validate_rejects_garbage(junk):
    lib = library()
    with pytest.raises(ai.PlanProblem):
        ai.validate_plan(junk, PLAN, cands_for(lib))


# ---------------------------------------------------------------- составление черновика

def test_generate_saves_draft_flagged_as_ai(monkeypatch):
    lib = library()
    client = use(monkeypatch, FakeClient(good_plan(lib)))
    menu_id = ai.generate_menu(PLAN, day(), wishes="больше рыбы", exclude="", actor="diet")
    detail = catalog.menu_detail(menu_id)
    assert detail["menu"]["status"] == "draft" and detail["menu"]["ai_generated"] == 1
    assert detail["menu"]["ai_note"] == "Сбалансированный день."
    assert detail["total"]["kcal"] == 1600 and detail["empty_meals"] == []
    request = client.requests[0]
    assert request["model"] == settings.ai_model == "claude-opus-5-5"
    assert request["output_config"]["format"]["type"] == "json_schema"
    assert "больше рыбы" in request["messages"][0]["content"]
    with connect() as conn:
        actions = [r["action"] for r in conn.execute("SELECT action FROM audit_log")]
    assert "ai_call" in actions and "menu_ai_draft" in actions


def test_prompt_contains_no_personal_data_or_secret(monkeypatch):
    from tests.helpers import approved_request
    approved_request(name="Секретная Клиентка", address="ул. Тайная 7")
    lib = library()
    client = use(monkeypatch, FakeClient(good_plan(lib)))
    ai.generate_menu(PLAN, day(), actor="diet")
    sent = json.dumps(client.requests, ensure_ascii=False)
    for forbidden in ("Секретная", "Тайная", "+998901234567", SECRET):
        assert forbidden not in sent


def test_second_attempt_gets_the_reason_and_can_succeed(monkeypatch):
    lib = library()
    too_much = good_plan(lib, portions=2)
    client = use(monkeypatch, FakeClient(too_much, good_plan(lib)))
    menu_id = ai.generate_menu(PLAN, day(), actor="diet")
    assert len(client.requests) == 2
    assert "отклонён" in client.requests[1]["messages"][0]["content"]
    assert "3200" in client.requests[1]["messages"][0]["content"]       # итог, который посчитали мы
    assert catalog.menu_detail(menu_id)["total"]["kcal"] == 1600


def test_two_bad_answers_save_nothing(monkeypatch):
    lib = library()
    use(monkeypatch, FakeClient(good_plan(lib, 2), "это не json"))
    with pytest.raises(ai.AIError, match="не смог"):
        ai.generate_menu(PLAN, day(), actor="diet")
    assert catalog.menu_get(PLAN, day()) is None


def test_not_configured_never_calls_ai(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    library()
    client = use(monkeypatch, FakeClient())
    with pytest.raises(ai.AIError, match="не подключён"):
        ai.generate_menu(PLAN, day(), actor="diet")
    assert client.requests == []


def test_daily_limit_stops_calls(monkeypatch):
    monkeypatch.setenv("AI_DAILY_LIMIT", "1")
    lib = library()
    client = use(monkeypatch, FakeClient(good_plan(lib, 2), good_plan(lib)))
    with pytest.raises(ai.AIError, match="лимит"):
        ai.generate_menu(PLAN, day(), actor="diet")                 # первая попытка плохая, вторая упёрлась в лимит
    assert len(client.requests) == 1 and catalog.menu_get(PLAN, day()) is None


def test_existing_menu_is_not_overwritten(monkeypatch):
    lib = library()
    menu_id = catalog.menu_create(PLAN, day(), "diet")
    catalog.menu_add_item(menu_id, 1, lib[1][0], "1", "diet")        # диетолог уже начал вручную
    client = use(monkeypatch, FakeClient(good_plan(lib)))
    with pytest.raises(ai.AIError, match="уже заполнено"):
        ai.generate_menu(PLAN, day(), actor="diet")
    assert client.requests == [] and len(catalog.menu_detail(menu_id)["meals"][1]["items"]) == 1


def test_saving_refuses_to_overwrite_even_if_the_menu_changed_meanwhile():
    """Страховка на случай, когда меню заполнили, пока ИИ думал (два человека или двойное нажатие)."""
    lib = library()
    items = [(no, ids[0], 1.0) for no, ids in lib.items()]
    manual = catalog.menu_create(PLAN, day(), "diet")
    catalog.menu_add_item(manual, 1, lib[1][1], "1", "diet")
    with pytest.raises(catalog.CatalogError, match="уже заполнено"):
        catalog.menu_fill_from_ai(PLAN, day(), items, "x", "diet")
    assert catalog.menu_by_id(manual)["ai_generated"] == 0
    assert len(catalog.menu_detail(manual)["meals"][1]["items"]) == 1
    from tests.helpers import full_menu
    approved = full_menu(PLAN, day=date(2031, 5, 5), approve=True)
    with pytest.raises(catalog.CatalogError, match="уже заполнено"):
        catalog.menu_fill_from_ai(PLAN, "2031-05-05", items, "x", "diet")
    assert catalog.menu_by_id(approved)["ai_generated"] == 0


def test_fills_an_empty_draft_and_clear_resets_it(monkeypatch):
    lib = library()
    empty_id = catalog.menu_create(PLAN, day(), "diet")
    use(monkeypatch, FakeClient(good_plan(lib)))
    assert ai.generate_menu(PLAN, day(), actor="diet") == empty_id
    assert catalog.menu_by_id(empty_id)["ai_generated"] == 1
    catalog.menu_clear(empty_id, "diet")
    menu = catalog.menu_by_id(empty_id)
    assert menu["ai_generated"] == 0 and menu["ai_note"] is None and catalog.menu_detail(empty_id)["empty_meals"]


def test_excluded_words_remove_dishes_before_the_ai_sees_them(monkeypatch):
    lib = library()
    catalog.dish_save(lib[1][0], dict(name="Омлет", kcal="320", meals=["1"], allergens="яйца"), "diet")
    plan = good_plan(lib)
    plan["meals"][0]["items"][0]["dish_id"] = lib[1][1]
    client = use(monkeypatch, FakeClient(plan))
    ai.generate_menu(PLAN, day(), exclude="Яйца; ", actor="diet")
    assert "Омлет" not in client.requests[0]["messages"][0]["content"]


def test_everything_excluded_is_reported_without_calling_ai(monkeypatch):
    library()
    client = use(monkeypatch, FakeClient())
    with pytest.raises(ai.AIError, match="нет подходящих блюд"):
        ai.generate_menu(PLAN, day(), exclude="блюдо", actor="diet")
    assert client.requests == []


def test_dish_missing_for_a_meal_is_reported(monkeypatch):
    dish("Только завтрак", 300, meals=(1,))
    client = use(monkeypatch, FakeClient())
    with pytest.raises(ai.AIError, match="нет подходящих блюд"):
        ai.generate_menu(PLAN, day(), actor="diet")
    assert client.requests == []


def test_unknown_plan_or_bad_date(monkeypatch):
    library()
    use(monkeypatch, FakeClient())
    with pytest.raises(ai.AIError, match="тарифа"):
        ai.generate_menu(2500, day(), actor="diet")
    with pytest.raises(ai.AIError, match="дата"):
        ai.generate_menu(PLAN, "не-дата", actor="diet")


def test_errors_are_explained_without_leaking_the_key(monkeypatch):
    library()
    use(monkeypatch, FakeClient(RuntimeError(f"boom {SECRET}")))
    with pytest.raises(ai.AIError) as err:
        ai.generate_menu(PLAN, day(), actor="diet")
    assert SECRET not in str(err.value) and "ответ ИИ" in str(err.value)


def test_refusal_and_cut_off_answers(monkeypatch):
    lib = library()
    use(monkeypatch, FakeClient(("", "refusal")))
    with pytest.raises(ai.AIError, match="отказался"):
        ai.generate_menu(PLAN, day(), actor="diet")
    use(monkeypatch, FakeClient((json.dumps(good_plan(lib)), "max_tokens"), good_plan(lib)))
    assert ai.generate_menu(PLAN, day(), actor="diet")              # оборванный ответ не принимаем, повторяем


# ---------------------------------------------------------------- утверждение и копии

def test_ai_draft_needs_the_dietitians_review_flag_to_be_approved(monkeypatch):
    lib = library()
    use(monkeypatch, FakeClient(good_plan(lib)))
    menu_id = ai.generate_menu(PLAN, day(), actor="diet")
    with pytest.raises(catalog.CatalogError, match="составил ИИ"):
        catalog.menu_approve(menu_id, "diet")
    catalog.menu_approve(menu_id, "diet", confirm_reviewed=True)
    assert catalog.menu_by_id(menu_id)["status"] == "approved"


def test_manual_menu_does_not_need_the_ai_flag():
    from tests.helpers import full_menu
    assert catalog.menu_by_id(full_menu(1600))["status"] == "approved"


def test_copies_of_an_ai_draft_stay_marked(monkeypatch):
    lib = library()
    use(monkeypatch, FakeClient(good_plan(lib)))
    menu_id = ai.generate_menu(PLAN, day(), actor="diet")
    catalog.menu_copy(menu_id, "2031-01-01", 1, "diet")
    copy = catalog.menu_get(PLAN, "2031-01-01")
    assert copy["ai_generated"] == 1 and copy["status"] == "draft"


def test_old_database_gets_the_new_columns():
    path = settings.db_path
    with sqlite3.connect(path) as conn:
        conn.executescript("""DROP TABLE menu_items; DROP TABLE menus;
            CREATE TABLE menus (id INTEGER PRIMARY KEY AUTOINCREMENT, kcal INTEGER NOT NULL, menu_date TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'draft', approved_by TEXT, approved_at TEXT,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (kcal, menu_date));
            INSERT INTO menus (kcal, menu_date, created_at, updated_at) VALUES (1600, '2030-01-01', 'x', 'x');""")
    init_db()
    init_db()                                                       # повторный запуск безопасен
    menu = catalog.menu_get(1600, "2030-01-01")
    assert menu["ai_generated"] == 0 and menu["ai_note"] is None


# ---------------------------------------------------------------- веб-экран

def token(c, path):
    return re.search(r'name="csrf" value="([^"]+)"', c.get(path).text).group(1)


def login_as(c, login):
    c.cookies.clear()
    c.post("/login", data={"login": login, "password": "correct-horse-1", "csrf": token(c, "/login")})


@pytest.fixture
def client():
    for login, role in (("diet", "dietitian"), ("cook", "kitchen")):
        add_staff(login, role)
    with TestClient(create_app(), follow_redirects=False) as c:
        yield c


def test_web_flow_generate_review_approve(client, monkeypatch):
    lib = library()
    use(monkeypatch, FakeClient(good_plan(lib)))
    login_as(client, "diet")
    page = f"/menus/{PLAN}/{day()}"
    assert "Составить черновик с ИИ" in client.get(page).text
    r = client.post(f"{page}/ai", data={"csrf": token(client, page), "wishes": "", "exclude": ""})
    assert r.status_code == 303
    html = client.get(page).text
    assert "Черновик составил ИИ" in html and "Сбалансированный день." in html and 'name="confirm_reviewed"' in html
    assert SECRET not in html
    menu = catalog.menu_get(PLAN, day())
    refused = client.post(f"/menus/{menu['id']}/approve", data={"csrf": token(client, page)})
    assert refused.status_code == 303 and catalog.menu_by_id(menu["id"])["status"] == "draft"
    assert "составил ИИ" in client.get(page).text
    client.post(f"/menus/{menu['id']}/approve", data={"csrf": token(client, page), "confirm_reviewed": "1"})
    assert catalog.menu_by_id(menu["id"])["status"] == "approved"


def test_web_ai_needs_csrf_and_the_right_role(client, monkeypatch):
    library()
    fake = use(monkeypatch, FakeClient())
    login_as(client, "diet")
    assert client.post(f"/menus/{PLAN}/{day()}/ai", data={"csrf": "bad"}).status_code == 403
    login_as(client, "cook")
    assert client.post(f"/menus/{PLAN}/{day()}/ai", data={"csrf": "x"}).status_code == 403
    client.cookies.clear()
    assert client.post(f"/menus/{PLAN}/{day()}/ai", data={"csrf": "x"}).status_code in (303, 401, 403)
    assert fake.requests == [] and catalog.menu_get(PLAN, day()) is None


def test_web_without_key_shows_hint_instead_of_form(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    login_as(client, "diet")
    html = client.get(f"/menus/{PLAN}/{day()}").text
    assert "ИИ-помощник не подключён" in html and "Составить черновик с ИИ" not in html


def test_web_error_is_shown_to_the_dietitian(client, monkeypatch):
    use(monkeypatch, FakeClient())
    login_as(client, "diet")                                        # справочник пуст
    page = f"/menus/{PLAN}/{day()}"
    client.post(f"{page}/ai", data={"csrf": token(client, page)})
    assert "нет подходящих блюд" in client.get(page).text
