"""Веб-панель для сотрудников: вход, список заявок, карточка клиента."""
import logging
import secrets
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Form, HTTPException, Request
from fastapi.responses import RedirectResponse
from fastapi.templating import Jinja2Templates

from . import calc, services
from .config import BASE_DIR, settings
from .db import connect, verify_password

log = logging.getLogger(__name__)
router = APIRouter()
templates = Jinja2Templates(directory=str(BASE_DIR / "app" / "templates"))

# Защита от подбора пароля: не больше 5 неудачных попыток за 5 минут с одного адреса
_failed: dict[str, list[float]] = {}
MAX_FAILS, WINDOW = 5, 300


def local_time(value: str | None) -> str:
    if not value:
        return "—"
    return datetime.fromisoformat(value).astimezone(ZoneInfo(settings.timezone)).strftime("%d.%m.%Y %H:%M")


templates.env.filters["local_time"] = local_time
templates.env.globals.update(STATUSES=services.STATUSES, GOALS=calc.GOALS, SEXES=calc.SEXES)


def current_user(request: Request) -> str | None:
    return request.session.get("user")


def csrf_token(request: Request) -> str:
    if "csrf" not in request.session:
        request.session["csrf"] = secrets.token_urlsafe(24)
    return request.session["csrf"]


def check_csrf(request: Request, token: str) -> None:
    if not token or not secrets.compare_digest(token, request.session.get("csrf", "")):
        raise HTTPException(403, "Сессия устарела. Обновите страницу и повторите.")


def render(request: Request, name: str, **context):
    context.update(user=current_user(request), csrf=csrf_token(request))
    return templates.TemplateResponse(request, name, context)


def login_required(request: Request) -> str | None:
    return current_user(request)


@router.get("/login")
def login_page(request: Request):
    return render(request, "login.html", error=None)


@router.post("/login")
def login(request: Request, login: str = Form(...), password: str = Form(...), csrf: str = Form("")):
    check_csrf(request, csrf)
    ip = request.client.host if request.client else "?"
    now = time.time()
    attempts = [t for t in _failed.get(ip, []) if now - t < WINDOW]
    if len(attempts) >= MAX_FAILS:
        return render(request, "login.html", error="Слишком много попыток. Подождите несколько минут.")
    with connect() as conn:
        staff = conn.execute("SELECT * FROM staff WHERE login = ?", (login.strip(),)).fetchone()
    # Проверяем пароль даже если логина нет, чтобы ответ не выдавал существующие логины
    ok = verify_password(password, staff["password_hash"] if staff else "scrypt$00$00")
    if not (staff and ok):
        attempts.append(now)
        _failed[ip] = attempts
        return render(request, "login.html", error="Неверный логин или пароль.")
    _failed.pop(ip, None)
    request.session.clear()
    request.session["user"] = staff["login"]
    request.session["csrf"] = secrets.token_urlsafe(24)
    return RedirectResponse("/requests", status_code=303)


@router.post("/logout")
def logout(request: Request, csrf: str = Form("")):
    check_csrf(request, csrf)
    request.session.clear()
    return RedirectResponse("/login", status_code=303)


@router.get("/")
def index():
    return RedirectResponse("/requests", status_code=303)


@router.get("/requests")
def requests_list(request: Request, status: str | None = None):
    if not login_required(request):
        return RedirectResponse("/login", status_code=303)
    return render(request, "requests.html", rows=services.list_requests(status),
                  counts=services.status_counts(), active=status)


@router.get("/requests/{request_id}")
def request_detail(request: Request, request_id: int, error: str | None = None):
    if not login_required(request):
        return RedirectResponse("/login", status_code=303)
    req = services.get_request(request_id)
    if req is None:
        raise HTTPException(404, "Заявка не найдена")
    return render(request, "request_detail.html", r=req, error=error,
                  bmi=calc.bmi(req["height_cm"], req["weight_kg"]))


@router.post("/requests/{request_id}")
async def request_update(request: Request, request_id: int, action: str = Form(...),
                         kcal: str = Form(""), comment: str = Form(""),
                         confirm_special: str = Form(""), csrf: str = Form("")):
    user = login_required(request)
    if not user:
        return RedirectResponse("/login", status_code=303)
    check_csrf(request, csrf)
    try:
        result = services.apply_action(request_id, actor=user, action=action, kcal=kcal,
                                       comment=comment, confirm_special=bool(confirm_special))
    except services.ActionError as exc:
        req = services.get_request(request_id)
        if req is None:
            raise HTTPException(404, "Заявка не найдена")
        return render(request, "request_detail.html", r=req, error=str(exc),
                      bmi=calc.bmi(req["height_cm"], req["weight_kg"]))
    if result["notify_client"]:
        await notify_client_approved(request, result)
    return RedirectResponse(f"/requests/{request_id}", status_code=303)


async def notify_client_approved(request: Request, result: dict) -> None:
    """Сообщает клиенту, что диетолог утвердил калорийность. Ошибка Telegram не отменяет утверждение."""
    bot = getattr(request.app.state, "bot", None)
    if bot is None:
        return
    try:
        await bot.send_message(
            result["telegram_id"],
            f"Диетолог изучил вашу заявку и утвердил ваш план: {result['kcal']} ккал в день. "
            "Скоро пришлём меню и условия абонемента.",
        )
    except Exception:  # noqa: BLE001
        log.exception("Не удалось отправить сообщение клиенту")
