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


# ----------------------------------------------------------------- этап 2: абонемент и меню

from datetime import timedelta  # noqa: E402

from app.db import today_local  # noqa: E402
from tests.helpers import active_subscription, approved_request, full_menu, tariff  # noqa: E402


@pytest.mark.asyncio
async def test_menu_without_subscription():
    chat = Chat_(user_id=1)
    assert "после оплаты" in await chat.say("/menu")
    assert "нет действующего абонемента" in await chat.say("/subscription")


@pytest.mark.asyncio
async def test_pending_subscription_shows_payment_info(monkeypatch):
    monkeypatch.setenv("PAYMENT_INSTRUCTIONS", "Карта 1111")
    rid = approved_request(telegram_id=1)
    from app import billing
    billing.subscription_create(request_id=rid, tariff_id=tariff(), start=today_local().isoformat(),
                                price="900000", notes="", actor="a")
    chat = Chat_(user_id=1)
    reply = await chat.say("/subscription")
    assert "Ждёт оплаты" in reply and "Карта 1111" in reply
    assert "после оплаты" in await chat.say("/menu")              # до оплаты меню не выдаётся
    assert "Абонемент №1" in await chat.say("/start")             # /start не запускает анкету заново


@pytest.mark.asyncio
async def test_approved_request_without_subscription_waits():
    approved_request(telegram_id=1)
    chat = Chat_(user_id=1)
    assert "утвердил ваш план" in await chat.say("/start")


@pytest.mark.asyncio
async def test_menu_for_active_subscription():
    rid = approved_request(telegram_id=1, restrictions="не ем рыбу")
    active_subscription(rid)
    full_menu(1600, today_local())                                # на сегодня утверждено
    full_menu(1600, today_local() + timedelta(days=1), approve=False)   # на завтра только черновик
    chat = Chat_(user_id=1)
    reply = await chat.say("/menu")
    assert "Меню на" in reply and "Блюдо 3" in reply and "Итого: 1600 ккал" in reply
    assert "ещё готовится" in reply                               # черновик клиенту не показывается
    assert f"Блюдо 1 1600 {(today_local() + timedelta(days=1)).isoformat()}" not in reply
    assert "не ем рыбу" in reply and "заменим" in reply
    assert "Активен" not in reply and "активен" in await chat.say("/subscription")


@pytest.mark.asyncio
async def test_special_case_does_not_get_automatic_menu():
    rid = approved_request(telegram_id=1, health_flag=True)
    active_subscription(rid)
    full_menu(1600, today_local())
    reply = await Chat_(user_id=1).say("/menu")
    assert "индивидуально" in reply and "Блюдо" not in reply


@pytest.mark.asyncio
async def test_menu_before_start_date():
    rid = approved_request(telegram_id=1)
    active_subscription(rid, start=today_local() + timedelta(days=10))
    assert "начнётся" in await Chat_(user_id=1).say("/menu")


@pytest.mark.asyncio
async def test_order_status_follows_delivery():
    from app import delivery
    rid = approved_request(telegram_id=1)
    active_subscription(rid)
    chat = Chat_(user_id=1)
    delivery.ensure(today_local().isoformat())
    assert "готовим" in await chat.say("/order")
    did = delivery.list_for(today_local().isoformat())[0]["id"]
    delivery.set_status(did, "ready", actor="k", role="kitchen")
    delivery.set_status(did, "on_way", actor="c", role="courier")
    assert "в пути" in await chat.say("/order")


@pytest.mark.asyncio
async def test_order_without_subscription_or_before_start():
    assert "нет действующего абонемента" in await Chat_(user_id=1).say("/order")
    rid = approved_request(telegram_id=2)
    active_subscription(rid, start=today_local() + timedelta(days=5))
    assert "начнётся" in await Chat_(user_id=2).say("/order")
