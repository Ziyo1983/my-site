"""Прогоняем анкету через настоящие обработчики бота, подменив отправку в Telegram."""
import itertools
from datetime import datetime

import pytest
from aiogram import Bot
from aiogram.client.session.base import BaseSession
from aiogram.methods import SendMessage
from aiogram.types import Chat, Message, Update, User

from app import bot as bot_module
from app import services


class FakeSession(BaseSession):
    def __init__(self):
        super().__init__()
        self.sent: list[tuple[int, str]] = []
        self._ids = itertools.count(1)

    async def close(self): ...

    async def stream_content(self, *a, **kw):  # pragma: no cover
        yield b""

    async def make_request(self, bot, method, timeout=None):
        if isinstance(method, SendMessage):
            self.sent.append((method.chat_id, method.text))
            return Message(message_id=next(self._ids), date=datetime.now(),
                           chat=Chat(id=method.chat_id, type="private"), text=method.text)
        return True


class Chat_:
    """Помощник: «пишет» от имени клиента и возвращает ответы бота."""

    def __init__(self, user_id=555):
        self.session = FakeSession()
        self.bot = Bot("123456:TEST", session=self.session)
        bot_module.router._parent_router = None   # роутер можно подключить к диспетчеру только один раз
        self.dp = bot_module.build_dispatcher()
        self.user = User(id=user_id, is_bot=False, first_name="Тест", username="tester")
        self._update_id = itertools.count(1)
        self._msg_id = itertools.count(100)

    async def say(self, text: str) -> str:
        before = len(self.session.sent)
        msg = Message(message_id=next(self._msg_id), date=datetime.now(),
                      chat=Chat(id=self.user.id, type="private"), from_user=self.user, text=text)
        await self.dp.feed_update(self.bot, Update(update_id=next(self._update_id), message=msg))
        return "\n".join(t for _, t in self.session.sent[before:])


async def fill(chat: Chat_, **over):
    answers = dict(height="172", weight="68", age="30", sex="Женщина", goal="Похудеть",
                   kcal="Не знаю", health="Нет", restrictions="не ем рыбу", address="ул. Мира 1",
                   contact="Писать в Telegram")
    answers.update(over)
    await chat.say("/start")
    for key in ["height", "weight", "age", "sex", "goal", "kcal", "health", "restrictions", "address", "contact"]:
        await chat.say(answers[key])
    return await chat.say("Отправить заявку")


@pytest.mark.asyncio
async def test_full_application_regular():
    chat = Chat_()
    reply = await fill(chat)
    assert "принята" in reply
    assert "особ" not in reply.lower() and "специалист" not in reply.split("принята")[0]
    req = services.get_request(1)
    assert (req["height_cm"], req["weight_kg"], req["age"], req["sex"], req["goal"]) == (172, 68, 30, "female", "lose")
    assert req["special_case"] == 0 and req["status"] == "new"
    assert req["suggested_kcal"] and req["approved_kcal"] is None
    # клиенту калорийность НЕ сообщается до проверки диетологом
    assert str(req["suggested_kcal"]) not in "\n".join(t for _, t in chat.session.sent)


@pytest.mark.asyncio
async def test_special_case_goes_to_specialist():
    chat = Chat_()
    reply = await fill(chat, health="Да")
    assert "специалист" in reply
    assert services.get_request(1)["special_case"] == 1


@pytest.mark.asyncio
async def test_validation_and_cancel_and_duplicate():
    chat = Chat_()
    await chat.say("/start")
    assert "цифрами" in await chat.say("много")
    assert "необычным" in await chat.say("500")
    assert "вес" in await chat.say("172")              # перешли к весу
    assert "отменена" in await chat.say("/cancel")
    # после отмены обычный текст не продолжает анкету
    assert "/start" in await chat.say("70")

    chat2 = Chat_(user_id=777)
    await fill(chat2)
    assert "уже принята" in await chat2.say("/start")   # дубликат не создаётся
    assert len(services.list_requests()) == 1


@pytest.mark.asyncio
async def test_notifies_dietitian(monkeypatch):
    monkeypatch.setenv("DIETITIAN_CHAT_ID", "999")
    chat = Chat_()
    await fill(chat, health="Да")
    notes = [t for cid, t in chat.session.sent if cid == 999]
    assert notes and "ОСОБЫЙ СЛУЧАЙ" in notes[0]
