"""Ответы бота на вопросы: только готовые тексты, здоровье — только диетологу, ничего не теряется."""
import json
import re
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app import ai, faq
from app import bot as bot_module
from app.db import connect
from app.main import create_app
from tests.helpers import add_staff
from tests.test_bot import Chat_

SECRET = "sk-ant-test-secret-do-not-leak"
DIET_CHAT, ADMIN_CHAT = 111, 222


@pytest.fixture(autouse=True)
def entries(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")                       # по умолчанию ИИ выключен
    monkeypatch.setenv("DIETITIAN_CHAT_ID", str(DIET_CHAT))
    monkeypatch.setenv("ADMIN_CHAT_ID", str(ADMIN_CHAT))
    monkeypatch.setenv("PAYMENT_INSTRUCTIONS", "Карта 0000 (пример)")
    faq.ensure_defaults()


class FakeAI:
    def __init__(self, *replies):
        self.replies, self.requests, self.messages = list(replies), [], self

    def create(self, **kw):
        self.requests.append(kw)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=json.dumps(reply))],
                               usage=SimpleNamespace(input_tokens=1, output_tokens=1))


def with_ai(monkeypatch, *replies):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    fake = FakeAI(*replies)
    monkeypatch.setattr(ai, "_client_factory", lambda **kw: fake)
    return fake


def entry_id(question_part):
    return next(e["id"] for e in faq.faq_list() if question_part in e["question"])


def questions():
    with connect() as conn:
        return conn.execute("SELECT * FROM client_questions ORDER BY id").fetchall()


# ---------------------------------------------------------------- стартовые ответы

def test_defaults_created_once_and_payment_only_when_known(monkeypatch):
    titles = [e["question"] for e in faq.faq_list()]
    assert "Как оплатить?" in titles and len(titles) == 7
    assert faq.ensure_defaults() == 0 and len(faq.faq_list()) == 7


def test_payment_entry_not_invented_without_instructions(monkeypatch, tmp_path):
    monkeypatch.setenv("DB_PATH", str(tmp_path / "other.db"))
    monkeypatch.setenv("PAYMENT_INSTRUCTIONS", "")
    from app.db import init_db
    init_db()
    faq.ensure_defaults()
    assert "Как оплатить?" not in [e["question"] for e in faq.faq_list()]


def test_validation():
    with pytest.raises(faq.FaqError):
        faq.faq_save(None, dict(question="", answer="x"), "a")
    with pytest.raises(faq.FaqError):
        faq.faq_save(None, dict(question="q", answer="  "), "a")
    with pytest.raises(faq.FaqError):
        faq.faq_save(None, dict(question="q", answer="x" * 3001), "a")


# ---------------------------------------------------------------- бот без ИИ (по ключевым словам)

@pytest.mark.asyncio
async def test_keyword_answer_is_sent_verbatim_with_footer():
    reply = await Chat_().say("Подскажите, где посмотреть меню на сегодня?")
    assert "/menu" in reply and "напишите «менеджер»" in reply
    assert questions() == []


@pytest.mark.asyncio
async def test_disabled_entry_is_not_used():
    faq.faq_set_active(entry_id("меню"), False, "a")
    chat = Chat_()
    reply = await chat.say("покажите меню на сегодня")
    assert "передал вопрос менеджеру" in reply and len(questions()) == 1


@pytest.mark.asyncio
async def test_unknown_question_goes_to_manager_and_is_saved():
    chat = Chat_()
    reply = await chat.say("Можно ли привезти заказ на другой адрес?")
    assert "передал вопрос менеджеру" in reply
    q = questions()[0]
    assert q["kind"] == "other" and q["status"] == "new" and q["telegram_id"] == chat.user.id
    assert [c for c, t in chat.session.sent if c == ADMIN_CHAT and "другой адрес" in t]


@pytest.mark.asyncio
async def test_health_question_never_gets_a_ready_answer():
    # в вопросе есть слова из готового ответа («оплат», «меню»), но речь об аллергии: ответа быть не должно
    chat = Chat_()
    reply = await chat.say("У меня аллергия на орехи, что в меню и как оплатить?")
    assert "диетолог" in reply and "Карта 0000" not in reply and "/menu" not in reply
    assert questions()[0]["kind"] == "medical"
    assert [c for c, t in chat.session.sent if c == DIET_CHAT and "здоровье" in t]


@pytest.mark.asyncio
async def test_health_question_never_calls_ai(monkeypatch):
    fake = with_ai(monkeypatch)
    await Chat_().say("Я беременна, можно ли ваше питание?")
    assert fake.requests == []


@pytest.mark.parametrize("text", ["привет", "Спасибо!", "ок", "да"])
@pytest.mark.asyncio
async def test_small_talk_gets_hint_not_manager(text):
    reply = await Chat_().say(text)
    assert "/start" in reply and questions() == []


@pytest.mark.asyncio
async def test_manager_request_goes_straight_to_staff(monkeypatch):
    fake = with_ai(monkeypatch)
    reply = await Chat_().say("Хочу поговорить с менеджером")
    assert "менеджеру" in reply and questions()[0]["kind"] == "other" and fake.requests == []


@pytest.mark.asyncio
async def test_rate_limit_stops_spam():
    chat = Chat_()
    for _ in range(8):
        await chat.say("Можно ли привезти заказ на другой адрес?")
    assert "слишком часто" in await chat.say("Можно ли привезти заказ на другой адрес?")
    assert len(questions()) == 8
    assert len([1 for c, t in chat.session.sent if c == ADMIN_CHAT]) == 5      # сотрудников не заспамить


@pytest.mark.asyncio
async def test_question_survives_failed_notification(monkeypatch):
    chat = Chat_()
    original = chat.session.make_request

    async def broken(bot, method, timeout=None):
        if getattr(method, "chat_id", None) == ADMIN_CHAT:
            raise RuntimeError("telegram down")
        return await original(bot, method, timeout)

    monkeypatch.setattr(chat.session, "make_request", broken)
    reply = await chat.say("Можно ли привезти заказ на другой адрес?")
    assert "передал вопрос" in reply and len(questions()) == 1


@pytest.mark.asyncio
async def test_without_staff_chats_question_still_saved(monkeypatch):
    monkeypatch.setenv("DIETITIAN_CHAT_ID", "")
    monkeypatch.setenv("ADMIN_CHAT_ID", "")
    chat = Chat_()
    await chat.say("Можно ли привезти заказ на другой адрес?")
    assert len(questions()) == 1 and all(c == chat.user.id for c, _ in chat.session.sent)


# ---------------------------------------------------------------- бот с ИИ

@pytest.mark.asyncio
async def test_ai_picks_an_entry_and_bot_sends_the_staff_text(monkeypatch):
    pay = entry_id("оплатить")
    fake = with_ai(monkeypatch, {"entry_id": pay, "medical": False})
    reply = await Chat_().say("Куда перевести деньги за подписку?")
    assert "Карта 0000 (пример)" in reply
    sent = json.dumps(fake.requests, ensure_ascii=False)
    assert "Куда перевести деньги" in sent and "Тест" not in sent and "tester" not in sent and SECRET not in sent
    assert fake.requests[0]["output_config"]["format"]["type"] == "json_schema"


@pytest.mark.asyncio
async def test_ai_cannot_invent_an_id(monkeypatch):
    with_ai(monkeypatch, {"entry_id": 987654, "medical": False})
    reply = await Chat_().say("Куда перевести деньги за подписку?")
    assert "передал вопрос менеджеру" in reply and "Карта" not in reply


@pytest.mark.asyncio
async def test_ai_says_no_match_means_manager(monkeypatch):
    with_ai(monkeypatch, {"entry_id": 0, "medical": False})
    assert "менеджеру" in await Chat_().say("Есть ли у вас вегетарианское питание вообще?")


@pytest.mark.asyncio
async def test_ai_flags_medical_question_missed_by_word_list(monkeypatch):
    with_ai(monkeypatch, {"entry_id": entry_id("меню"), "medical": True})
    chat = Chat_()
    reply = await chat.say("Мне можно такое питание, если я плохо себя чувствую последнее время?")
    assert "диетолог" in reply and questions()[0]["kind"] == "medical"


@pytest.mark.parametrize("failure", [RuntimeError(f"boom {SECRET}"), "junk"])
@pytest.mark.asyncio
async def test_ai_failure_falls_back_to_keywords(monkeypatch, failure):
    with_ai(monkeypatch, failure if isinstance(failure, Exception) else {"entry_id": "x", "medical": 1})
    reply = await Chat_().say("Где посмотреть меню на сегодня?")
    assert "/menu" in reply and SECRET not in reply


# ---------------------------------------------------------------- панель

def token(c, path):
    return re.search(r'name="csrf" value="([^"]+)"', c.get(path).text).group(1)


def login_as(c, login):
    c.cookies.clear()
    c.post("/login", data={"login": login, "password": "correct-horse-1", "csrf": token(c, "/login")})


@pytest.fixture
def panel():
    for login, role in (("diet", "dietitian"), ("cook", "kitchen"), ("cour", "courier")):
        add_staff(login, role)
    with TestClient(create_app(), follow_redirects=False) as c:
        yield c


def test_panel_add_edit_disable_and_close_question(panel):
    bot_module  # noqa: B018
    question_id = faq.question_add(5, "Анна", "anna", "Есть ли скидки?", "other")
    login_as(panel, "diet")
    assert "Есть ли скидки?" in panel.get("/faq").text
    panel.post("/faq/new", data=dict(csrf=token(panel, "/faq/new"), question="Есть ли скидки?",
                                     keywords="скидк", answer="Скидки для постоянных клиентов (пример)."))
    new = next(e for e in faq.faq_list() if e["question"] == "Есть ли скидки?")
    panel.post(f"/faq/{new['id']}", data=dict(csrf=token(panel, f"/faq/{new['id']}"), question="Есть ли скидки?",
                                              keywords="скидк, акци", answer="Новый текст"))
    assert faq.faq_get(new["id"])["answer"] == "Новый текст" and faq.faq_get(new["id"])["keywords"] == "скидк, акци"
    panel.post(f"/faq/{new['id']}/disable", data=dict(csrf=token(panel, "/faq")))
    assert faq.faq_get(new["id"])["active"] == 0
    panel.post(f"/questions/{question_id}/done", data=dict(csrf=token(panel, "/faq")))
    assert faq.questions_open() == []


def test_panel_rejects_empty_answer_and_bad_csrf(panel):
    login_as(panel, "diet")
    r = panel.post("/faq/new", data=dict(csrf=token(panel, "/faq/new"), question="Вопрос", answer=" "))
    assert r.status_code == 200 and "Напишите ответ" in r.text
    assert panel.post("/faq/new", data=dict(csrf="bad", question="q", answer="a")).status_code == 403


def test_panel_roles(panel):
    for login in ("cook", "cour"):
        login_as(panel, login)
        assert panel.get("/faq").status_code == 403
        assert panel.post("/faq/new", data=dict(csrf="x", question="q", answer="a")).status_code == 403
    panel.cookies.clear()
    assert panel.get("/faq").status_code == 303


def test_panel_escapes_client_text(panel):
    faq.question_add(5, "<b>Х</b>", None, "<script>alert(1)</script>", "other")
    login_as(panel, "diet")
    html = panel.get("/faq").text
    assert "<script>alert(1)</script>" not in html and "&lt;script&gt;" in html
