"""Общее для всех страниц панели: шаблоны, роли, защита от подделки запросов, всплывающие сообщения."""
import logging
import secrets
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request
from fastapi.templating import Jinja2Templates

from . import billing, calc, catalog, delivery, services
from .config import BASE_DIR, settings
from .db import connect

log = logging.getLogger(__name__)
templates = Jinja2Templates(directory=str(BASE_DIR / "app" / "templates"))

ROLES = {"dietitian": "Диетолог", "admin": "Администратор", "kitchen": "Кухня", "courier": "Курьер", "owner": "Владелец"}

# Какая роль в какой раздел может заходить. Владелец видит всё.
ACCESS = {
    "requests": {"dietitian", "admin", "owner"},
    "dishes": {"dietitian", "admin", "owner"},
    "menus": {"dietitian", "admin", "owner"},
    "subscriptions": {"admin", "owner"},
    "tariffs": {"admin", "owner"},
    "kitchen": {"kitchen", "dietitian", "admin", "owner"},      # диетолог видит список только для просмотра
    "deliveries": {"courier", "admin", "owner"},
    "report": {"admin", "owner"},
    "faq": {"dietitian", "admin", "owner"},
}
NAV = [("requests", "/requests", "Заявки"), ("menus", "/menus", "Меню"), ("dishes", "/dishes", "Блюда"),
       ("subscriptions", "/subscriptions", "Абонементы"), ("tariffs", "/tariffs", "Тарифы"),
       ("kitchen", "/kitchen", "Кухня"), ("deliveries", "/deliveries", "Доставки"),
       ("faq", "/faq", "Вопросы"), ("report", "/report", "Отчёт")]


def local_time(value: str | None) -> str:
    if not value:
        return "—"
    return datetime.fromisoformat(value).astimezone(ZoneInfo(settings.timezone)).strftime("%d.%m.%Y %H:%M")


def date_ru(value: str | date | None) -> str:
    if not value:
        return "—"
    day = value if isinstance(value, date) else date.fromisoformat(value)
    return day.strftime("%d.%m.%Y")


def money(value) -> str:
    text = f"{int(value):,}".replace(",", " ")
    return f"{text} {settings.currency}".strip()


def num(value) -> str:
    """Число без лишних нулей: 1.0 → 1, 74.5 → 74.5. Пустое значение показывает как «—», не-число возвращает как есть."""
    if value is None:
        return "—"
    try:
        return f"{float(str(value).replace(',', '.')):.1f}".rstrip("0").rstrip(".")
    except ValueError:
        return str(value)


templates.env.filters.update(local_time=local_time, date_ru=date_ru, money=money, num=num, meaningful=calc.meaningful)
templates.env.globals.update(
    STATUSES=services.STATUSES, GOALS=calc.GOALS, SEXES=calc.SEXES, MEALS=catalog.MEALS,
    SUB_STATUSES=billing.SUB_STATUSES, DELIVERY_STATUSES=delivery.STATUSES, ROLES=ROLES, effective_status=billing.effective_status,
    currency=settings.currency)


def current_staff(request: Request):
    """Сотрудник из сессии. Проверяем по базе при каждом запросе: удалённый сотрудник теряет доступ сразу."""
    login = request.session.get("user")
    if not login:
        return None
    with connect() as conn:
        return conn.execute("SELECT * FROM staff WHERE login = ?", (login,)).fetchone()


def require(*areas: str):
    """Зависимость FastAPI: пускает в раздел только нужные роли, остальных отправляет на вход.

    Если разделов несколько, достаточно доступа к любому из них.
    """
    allowed = {"owner"}.union(*(ACCESS[a] for a in areas))

    def dependency(request: Request):
        staff = current_staff(request)
        if staff is None:
            raise HTTPException(303, headers={"Location": "/login"})
        if staff["role"] not in allowed:
            raise HTTPException(403, "У вашей роли нет доступа к этому разделу")
        return staff

    return dependency


def csrf_token(request: Request) -> str:
    if "csrf" not in request.session:
        request.session["csrf"] = secrets.token_urlsafe(24)
    return request.session["csrf"]


def check_csrf(request: Request, token: str) -> None:
    if not token or not secrets.compare_digest(token, request.session.get("csrf", "")):
        raise HTTPException(403, "Сессия устарела. Обновите страницу и повторите.")


def flash(request: Request, text: str, kind: str = "ok") -> None:
    request.session["flash"] = [kind, text]


def render(request: Request, name: str, **context):
    staff = current_staff(request)
    role = staff["role"] if staff else None
    context.update(
        user=staff["login"] if staff else None, role=role, csrf=csrf_token(request),
        nav=[(href, label, key) for key, href, label in NAV if role and (role == "owner" or role in ACCESS[key])],
        flash=request.session.pop("flash", None))
    return templates.TemplateResponse(request, name, context)


def landing_for(role: str) -> str | None:
    for key, href, _ in NAV:
        if role == "owner" or role in ACCESS[key]:
            return href
    return None


async def notify_client(request: Request, telegram_id: int, text: str) -> None:
    """Пишет клиенту в Telegram. Если бот выключен или Telegram отказал, основное действие не отменяется."""
    bot = getattr(request.app.state, "bot", None)
    if bot is None:
        return
    try:
        await bot.send_message(telegram_id, text)
    except Exception:  # noqa: BLE001
        log.exception("Не удалось отправить сообщение клиенту")
