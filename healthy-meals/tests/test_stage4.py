import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from aiogram.exceptions import TelegramForbiddenError
from fastapi.testclient import TestClient

from app import billing, delivery, reminders, report
from app.db import connect, today_local
from app.main import create_app
from tests.helpers import add_staff, approved_request, tariff
from tests.test_web_stage2 import FakeBot, as_role, token

TODAY = today_local()
NOON = datetime(TODAY.year, TODAY.month, TODAY.day, 12, 0, tzinfo=ZoneInfo("UTC"))   # TIMEZONE=UTC в тестах


class Bot:
    def __init__(self, fail=None):
        self.sent, self.fail = [], fail

    async def send_message(self, chat_id, text):
        if self.fail:
            raise self.fail
        self.sent.append((chat_id, text))


def paid_sub(tg=1, days=30, start_offset=0, price=900000, name=None):
    """Оплаченный абонемент, который начался start_offset дней от сегодня."""
    rid = approved_request(telegram_id=tg, name=name or f"Клиент{tg}")
    t = tariff(name=f"T{tg}-{days}", days=days, price=price)
    sub = billing.subscription_create(request_id=rid, tariff_id=t, start=(TODAY + timedelta(days=start_offset)).isoformat(),
                                      price=str(price), notes="", actor="a")
    billing.payment_add(sub, amount=str(price), method="Наличные", note="", actor="a")
    return sub


def start_so_ends_in(days_left, tg=1, days=30):
    return paid_sub(tg=tg, days=days, start_offset=days_left - days + 1)


# ------------------------------------------------------------------ напоминания

@pytest.mark.asyncio
async def test_reminder_sent_once_n_days_before_end():
    sub = start_so_ends_in(3)
    bot = Bot()
    assert await reminders.run_once(bot, NOON) == 1
    chat, text = bot.sent[0]
    assert chat == 1 and "через 3 дн." in text and "/renew" in text
    assert await reminders.run_once(bot, NOON) == 0                      # второй раз не шлём
    assert len(reminders.of_subscription(sub)) == 1


@pytest.mark.asyncio
async def test_reminder_not_too_early_and_wording_for_last_days():
    start_so_ends_in(5, tg=1)
    start_so_ends_in(1, tg=2)
    start_so_ends_in(0, tg=3)
    bot = Bot()
    assert await reminders.run_once(bot, NOON) == 2
    texts = {chat: t for chat, t in bot.sent}
    assert 1 not in texts and "Завтра заканчивается" in texts[2] and "Сегодня последний день" in texts[3]


@pytest.mark.asyncio
async def test_no_reminders_at_night():
    start_so_ends_in(2)
    bot = Bot()
    night = NOON.replace(hour=3)
    assert await reminders.run_once(bot, night) == 0 and bot.sent == []
    assert await reminders.run_once(bot, NOON.replace(hour=20)) == 0     # после 20:00 тоже тихо
    assert await reminders.run_once(bot, NOON.replace(hour=9)) == 1


@pytest.mark.asyncio
async def test_ended_reminder_and_grace_period():
    paid_sub(tg=1, days=10, start_offset=-11)                             # закончился вчера
    paid_sub(tg=2, days=10, start_offset=-20)                             # закончился 11 дней назад: поздно
    bot = Bot()
    assert await reminders.run_once(bot, NOON) == 1
    assert bot.sent[0][0] == 1 and "закончился" in bot.sent[0][1]


@pytest.mark.asyncio
async def test_no_reminder_if_already_renewed_or_unpaid_or_cancelled():
    first = start_so_ends_in(2, tg=1)
    rid = billing.subscription_get(first)["request_id"]
    billing.subscription_create(request_id=rid, tariff_id=tariff(name="next"), start=(TODAY + timedelta(days=3)).isoformat(),
                                price="1", notes="", actor="a")               # продление оформлено (даже без оплаты)
    unpaid_rid = approved_request(telegram_id=2)
    billing.subscription_create(request_id=unpaid_rid, tariff_id=tariff(name="u", days=30), start=TODAY.isoformat(),
                                price="1", notes="", actor="a")               # не оплачен
    cancelled = start_so_ends_in(2, tg=3)
    billing.subscription_cancel(cancelled, "x", "a")
    bot = Bot()
    assert await reminders.run_once(bot, NOON) == 0 and bot.sent == []


@pytest.mark.asyncio
async def test_short_subscription_is_not_pestered():
    paid_sub(tg=1, days=3)                                                # длиннее напоминания не получается
    assert await reminders.run_once(Bot(), NOON) == 0


@pytest.mark.asyncio
async def test_blocked_bot_recorded_once_temporary_error_retried():
    sub = start_so_ends_in(2)
    forbidden = TelegramForbiddenError(method=None, message="Forbidden: bot was blocked by the user")
    assert await reminders.run_once(Bot(fail=forbidden), NOON) == 0
    rows = reminders.of_subscription(sub)
    assert len(rows) == 1 and rows[0]["ok"] == 0                          # записали, чтобы не повторять бесконечно
    assert await reminders.run_once(Bot(), NOON) == 0

    sub2 = start_so_ends_in(2, tg=2)
    assert await reminders.run_once(Bot(fail=RuntimeError("сеть")), NOON) == 0
    assert reminders.of_subscription(sub2) == []                          # временная ошибка: не записываем
    assert await reminders.run_once(Bot(), NOON) == 1                     # и в следующий раз отправится


# ------------------------------------------------------------------ продление

def test_renewal_request_states():
    assert billing.renewal_request(1, TODAY)["status"] == "none"          # нет абонемента
    sub = start_so_ends_in(2)
    first = billing.renewal_request(1, TODAY)
    assert first["status"] == "created"
    assert billing.renewal_request(1, TODAY)["status"] == "exists"        # не дублируется
    assert len(billing.renewals_open()) == 1
    rid = billing.subscription_get(sub)["request_id"]
    billing.subscription_create(request_id=rid, tariff_id=tariff(name="n"), start=(TODAY + timedelta(days=3)).isoformat(),
                                price="1", notes="", actor="admin")
    assert billing.renewals_open() == []                                  # оформили продление: просьба закрыта сама
    assert billing.renewal_request(1, TODAY)["status"] == "renewed"


def test_renewal_window_and_suggested_start():
    old = paid_sub(tg=1, days=10, start_offset=-60)                       # закончился 51 день назад
    assert billing.renewal_request(1, TODAY)["status"] == "none"
    cid = billing.subscription_get(old)["client_id"]
    assert billing.suggest_start(cid, TODAY) == TODAY
    cur = start_so_ends_in(5, tg=2)
    assert billing.suggest_start(billing.subscription_get(cur)["client_id"], TODAY) == TODAY + timedelta(days=6)


def test_renewal_close():
    start_so_ends_in(2)
    billing.renewal_request(1, TODAY)
    billing.renewal_close(billing.renewals_open()[0]["id"], "adm")
    assert billing.renewals_open() == []
    assert billing.renewal_request(1, TODAY)["status"] == "created"       # можно попросить снова


@pytest.mark.asyncio
async def test_renew_command_in_bot_notifies_admin(monkeypatch):
    from tests.test_bot import Chat_
    monkeypatch.setenv("ADMIN_CHAT_ID", "555")
    chat = Chat_(user_id=1)
    assert "нечего" in await chat.say("/renew")
    start_so_ends_in(2)
    assert "Передали менеджеру" in await chat.say("/renew")
    assert any(cid == 555 and "просит продлить" in t for cid, t in chat.session.sent)
    assert "уже получили" in await chat.say("/renew")


@pytest.mark.asyncio
async def test_start_hints_renew_for_returning_client():
    from tests.test_bot import Chat_
    paid_sub(tg=1, days=10, start_offset=-12)                             # недавно закончился
    reply = await Chat_(user_id=1).say("/start")
    assert "/renew" in reply and "Рост" not in reply and "рост" in reply     # подсказка и анкета


# ------------------------------------------------------------------ отчёт

def test_report_numbers():
    s1 = paid_sub(tg=1, price=900000)
    paid_sub(tg=2, price=500000)
    rid = approved_request(telegram_id=3, name="Не платит")
    billing.subscription_create(request_id=rid, tariff_id=tariff(name="p", price=700000), start=TODAY.isoformat(),
                                price="700000", notes="", actor="a")
    billing.payment_add(billing.subscription_list(None, TODAY)[0]["id"], amount="200000", method="Click", note="", actor="a")
    start_so_ends_in(4, tg=4)
    r = report.build(TODAY.replace(day=1), TODAY)
    assert r["payments"]["total"] == 900000 + 500000 + 200000 + 900000 and r["payments"]["count"] == 4
    assert dict(r["payments"]["by_method"])["Click"] == 200000
    assert r["subscriptions"]["pending"] == 1 and r["subscriptions"]["pending_sum"] == 500000
    assert r["subscriptions"]["active_now"] == 3
    assert r["requests"]["total"] == 4 and r["requests"]["by_status"]["approved"] == 4
    assert [e["sub"]["client_name"] for e in r["ending_soon"]] == ["Клиент4"]
    assert s1 and r["clients_total"] == 4


def test_report_other_month_has_no_money():
    paid_sub(tg=1)
    prev = report.shift_month(TODAY.replace(day=1), -1)
    r = report.build(prev, TODAY)
    assert r["payments"]["total"] == 0 and r["requests"]["total"] == 0 and r["deliveries"]["total"] == 0
    assert report.shift_month(date_(2026, 1, 1), -1) == date_(2025, 12, 1)
    assert report.parse_month("2026-03", TODAY) == date_(2026, 3, 1)
    assert report.parse_month("мусор", TODAY) == TODAY.replace(day=1)


from datetime import date as date_  # noqa: E402


def test_report_deliveries_and_attention_lists():
    sub = paid_sub(tg=1)
    paid_sub(tg=2)
    delivery.ensure(TODAY.isoformat())
    rows = delivery.list_for(TODAY.isoformat())
    delivery.set_status(rows[0]["id"], "ready", actor="k", role="kitchen")
    delivery.set_status(rows[0]["id"], "on_way", actor="c", role="courier")
    delivery.set_status(rows[0]["id"], "delivered", actor="c", role="courier")
    delivery.set_status(rows[1]["id"], "problem", actor="c", role="courier", note="нет дома")
    # прошлые доставки: одна закрыта, одна «забыта»
    with connect() as conn:
        y = (TODAY - timedelta(days=1)).isoformat()
        conn.execute("INSERT INTO deliveries (subscription_id, delivery_date, status, created_at, updated_at) VALUES (?, ?, 'planned', 'x', 'x')", (sub, y))
    r = report.build(TODAY.replace(day=1), TODAY)
    if TODAY.day > 1:
        assert r["deliveries"]["total"] == 3
    assert r["deliveries"]["counts"]["delivered"] == 1 and r["deliveries"]["on_day"] == 1 and r["deliveries"]["late"] == 0
    assert r["open_problems"] == 1 and r["unclosed"] >= 1
    today_row = r["daily"][0]
    assert today_row["day"] == TODAY and today_row["counts"]["delivered"] == 1


def test_report_menu_gaps_and_lost_subscriptions():
    from tests.helpers import full_menu
    paid_sub(tg=1)
    paid_sub(tg=2, days=10, start_offset=-15)                             # закончился 6 дней назад, не продлён
    r = report.build(TODAY.replace(day=1), TODAY)
    assert {(g["kcal"], g["state"]) for g in r["menu_gaps"]} == {(1600, "не создано")}
    assert len(r["menu_gaps"]) == 3                                       # сегодня, завтра, послезавтра
    assert [s["client_name"] for s in r["lost"]] == ["Клиент2"]
    full_menu(1600, TODAY)
    r = report.build(TODAY.replace(day=1), TODAY)
    assert len(r["menu_gaps"]) == 2


def test_report_special_case_not_counted_in_menu_gaps():
    rid = approved_request(telegram_id=1, health_flag=True)
    t = tariff()
    sub = billing.subscription_create(request_id=rid, tariff_id=t, start=TODAY.isoformat(), price="1", notes="", actor="a")
    billing.payment_add(sub, amount="1", method="Наличные", note="", actor="a")
    assert report.build(TODAY.replace(day=1), TODAY)["menu_gaps"] == []   # их меню составляет диетолог лично


# ------------------------------------------------------------------ веб

@pytest.fixture
def c():
    for login, role in (("diet", "dietitian"), ("adm", "admin"), ("boss", "owner")):
        add_staff(login, role)
    with TestClient(create_app(), follow_redirects=False) as client:
        client.app.state.bot = FakeBot()
        yield client


def test_report_page_renders_and_is_restricted(c):
    start_so_ends_in(3, tg=1)
    as_role(c, "diet")
    assert c.get("/report").status_code == 403
    as_role(c, "boss")
    page = c.get("/report").text
    assert "Отчёт" in page and "Получено за месяц" in page and "Клиент1" in page
    assert "Нет утверждённого меню на ближайшие 3 дня" in page
    assert c.get(f"/report?month={report.shift_month(TODAY.replace(day=1), -1):%Y-%m}").status_code == 200
    assert c.get("/report?month=ерунда").status_code == 200


def test_subscriptions_page_shows_renewals_and_prefills_start(c):
    sub = start_so_ends_in(5, tg=1)
    billing.renewal_request(1, TODAY)
    as_role(c, "adm")
    page = c.get("/subscriptions").text
    assert "Просят продлить" in page and "Оформить продление" in page
    assert "заканчивается" in page and "закончился/" not in page
    rid = billing.subscription_get(sub)["request_id"]
    form = c.get(f"/subscriptions/new?request_id={rid}").text
    assert f'value="{(TODAY + timedelta(days=6)).isoformat()}"' in form    # старт сразу после текущего
    tok = token(c, "/subscriptions")
    c.post(f"/renewals/{billing.renewals_open()[0]['id']}/close", data={"csrf": tok})
    assert billing.renewals_open() == []


def test_old_plan_warning_on_renewal(c):
    sub = start_so_ends_in(2, tg=1)
    rid = billing.subscription_get(sub)["request_id"]
    with connect() as conn:
        conn.execute("UPDATE requests SET approved_at = ? WHERE id = ?", ((datetime.now(ZoneInfo('UTC')) - timedelta(days=120)).isoformat(), rid))
    as_role(c, "adm")
    assert "пересмотреть заявку" in c.get(f"/subscriptions/new?request_id={rid}").text


def test_reminders_shown_in_subscription_detail(c):
    sub = start_so_ends_in(2)
    import asyncio
    asyncio.run(reminders.run_once(Bot(), NOON))
    as_role(c, "adm")
    assert "Напоминания клиенту" in c.get(f"/subscriptions/{sub}").text
