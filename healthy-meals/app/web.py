"""Веб-панель: вход и заявки (диетолог)."""
import secrets
import time

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import calc, services
from .db import connect, verify_password
from .web_common import (check_csrf, current_staff, flash, landing_for, notify_client, render, require)

router = APIRouter()

# Защита от подбора пароля: не больше 5 неудачных попыток за 5 минут с одного адреса
_failed: dict[str, list[float]] = {}
MAX_FAILS, WINDOW = 5, 300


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
    return RedirectResponse(landing_for(staff["role"]) or "/", status_code=303)


@router.post("/logout")
def logout(request: Request, csrf: str = Form("")):
    check_csrf(request, csrf)
    request.session.clear()
    return RedirectResponse("/login", status_code=303)


@router.get("/")
def index(request: Request):
    staff = current_staff(request)
    if staff is None:
        return RedirectResponse("/login", status_code=303)
    target = landing_for(staff["role"])
    if target:
        return RedirectResponse(target, status_code=303)
    return render(request, "home.html")


@router.get("/requests")
def requests_list(request: Request, status: str | None = None, staff=Depends(require("requests"))):
    return render(request, "requests.html", rows=services.list_requests(status),
                  counts=services.status_counts(), active=status)


def _detail(request: Request, request_id: int, error: str | None = None):
    req = services.get_request(request_id)
    if req is None:
        raise HTTPException(404, "Заявка не найдена")
    return render(request, "request_detail.html", r=req, error=error,
                  bmi=calc.bmi(req["height_cm"], req["weight_kg"]))


@router.get("/requests/{request_id}")
def request_detail(request: Request, request_id: int, staff=Depends(require("requests"))):
    return _detail(request, request_id)


@router.post("/requests/{request_id}")
async def request_update(request: Request, request_id: int, action: str = Form(...),
                         kcal: str = Form(""), comment: str = Form(""),
                         confirm_special: str = Form(""), csrf: str = Form(""),
                         staff=Depends(require("requests"))):
    check_csrf(request, csrf)
    try:
        result = services.apply_action(request_id, actor=staff["login"], action=action, kcal=kcal,
                                       comment=comment, confirm_special=bool(confirm_special))
    except services.ActionError as exc:
        return _detail(request, request_id, error=str(exc))
    if result["notify_client"]:
        await notify_client(
            request, result["telegram_id"],
            f"Диетолог изучил вашу заявку и утвердил ваш план: {result['kcal']} ккал в день. "
            "Скоро пришлём условия абонемента.")
    return RedirectResponse(f"/requests/{request_id}", status_code=303)
