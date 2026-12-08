"""Напоминания клиентам о продлении абонемента. Каждое напоминание отправляется один раз."""
import asyncio
import logging
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from aiogram.exceptions import TelegramForbiddenError

from . import billing
from .config import settings
from .db import connect, log_action, now_iso

log = logging.getLogger(__name__)

SEND_FROM_HOUR, SEND_TO_HOUR = 9, 20      # ночью клиентов не будим
ENDED_GRACE_DAYS = 3                      # «абонемент закончился» шлём не позже чем через 3 дня после конца
CHECK_EVERY_SECONDS = 30 * 60


def due(today: date) -> list[dict]:
    """Кому и что пора напомнить. Не включает тех, кто уже продлил или уже получил такое напоминание."""
    n = settings.reminder_days
    result = []
    with connect() as conn:
        subs = conn.execute(
            """SELECT s.*, c.telegram_id FROM subscriptions s JOIN clients c ON c.id = s.client_id
               WHERE s.status = 'active' AND s.end_date >= ?""",
            ((today - timedelta(days=ENDED_GRACE_DAYS)).isoformat(),)).fetchall()
        for sub in subs:
            end = date.fromisoformat(sub["end_date"])
            left = (end - today).days
            if left < 0:
                kind = "ended"
            elif left <= n and sub["days"] > n:           # короткие абонементы (не длиннее N дней) не пугаем
                kind = "before"
            else:
                continue
            if conn.execute("SELECT 1 FROM reminders WHERE subscription_id = ? AND kind = ?", (sub["id"], kind)).fetchone():
                continue
            if conn.execute("SELECT 1 FROM subscriptions WHERE client_id = ? AND status != 'cancelled' AND start_date > ?",
                            (sub["client_id"], sub["end_date"])).fetchone():
                continue                                   # продление уже оформлено
            result.append({"sub": sub, "kind": kind, "left": left, "end": end})
    return result


def message(item: dict) -> str:
    sub, end = item["sub"], item["end"]
    when = f"{end.day:02d}.{end.month:02d}"
    if item["kind"] == "ended":
        return (f"Ваш абонемент №{sub['id']} закончился {when}. "
                "Чтобы продолжить питание, отправьте /renew, и менеджер оформит продление.")
    if item["left"] == 0:
        head = f"Сегодня последний день вашего абонемента №{sub['id']}."
    elif item["left"] == 1:
        head = f"Завтра заканчивается ваш абонемент №{sub['id']} ({when})."
    else:
        head = f"Ваш абонемент №{sub['id']} заканчивается {when} (через {item['left']} дн.)."
    return head + " Чтобы продлить без перерыва, отправьте /renew, и менеджер оформит продление."


async def run_once(bot, now: datetime | None = None) -> int:
    """Отправляет все положенные напоминания. Возвращает, сколько отправлено."""
    now = now or datetime.now(ZoneInfo(settings.timezone))
    if not SEND_FROM_HOUR <= now.hour < SEND_TO_HOUR:
        return 0
    sent = 0
    for item in due(now.date()):
        sub = item["sub"]
        ok = 1
        try:
            await bot.send_message(sub["telegram_id"], message(item))
        except TelegramForbiddenError:
            ok = 0                                         # клиент заблокировал бота: повторять бессмысленно
        except Exception:  # noqa: BLE001 — временная ошибка: попробуем в следующий раз
            log.exception("Не удалось отправить напоминание по абонементу %s", sub["id"])
            continue
        with connect() as conn:
            conn.execute("INSERT OR IGNORE INTO reminders (subscription_id, kind, ok, sent_at) VALUES (?, ?, ?, ?)",
                         (sub["id"], item["kind"], ok, now_iso()))
            log_action(conn, "system", "reminder_sent" if ok else "reminder_blocked", sub["request_id"],
                       f"subscription={sub['id']}; kind={item['kind']}")
        sent += ok
    return sent


async def loop(bot) -> None:
    """Фоновая задача: раз в полчаса проверяет, не пора ли напомнить."""
    while True:
        try:
            await run_once(bot)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            log.exception("Ошибка в цикле напоминаний")
        await asyncio.sleep(CHECK_EVERY_SECONDS)


def of_subscription(sub_id: int):
    with connect() as conn:
        return conn.execute("SELECT * FROM reminders WHERE subscription_id = ? ORDER BY id", (sub_id,)).fetchall()
