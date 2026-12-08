"""Веб-панель: список для кухни и доставки (кухня, курьер, администратор)."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import delivery
from .config import settings
from .db import today_local
from .delivery import DeliveryError
from .web_common import check_csrf, flash, notify_client, render, require

router = APIRouter()
kitchen_guard = Depends(require("kitchen"))
delivery_guard = Depends(require("deliveries"))
action_guard = Depends(require("kitchen", "deliveries"))


def pick_day(value: str | None) -> date:
    try:
        return date.fromisoformat(value) if value else delivery.default_day()
    except ValueError:
        return delivery.default_day()


def _day_context(day: date) -> dict:
    today = today_local()
    return dict(day=day.isoformat(), day_obj=day, prev_day=(day - timedelta(days=1)).isoformat(),
                next_day=(day + timedelta(days=1)).isoformat(), today=today, slot=settings.delivery_slot,
                cutoff=settings.cutoff_hour, is_tomorrow=day == today + timedelta(days=1), is_past=day < today)


@router.get("/kitchen")
def kitchen_page(request: Request, date: str | None = None, staff=kitchen_guard):
    day = pick_day(date)
    delivery.ensure(day.isoformat())
    return render(request, "kitchen.html", sheet=delivery.kitchen_sheet(day.isoformat()),
                  can_act=staff["role"] in delivery.ROLE_CAN["ready"], **_day_context(day))


@router.get("/deliveries")
def deliveries_page(request: Request, date: str | None = None, staff=delivery_guard):
    day = pick_day(date)
    delivery.ensure(day.isoformat())
    rows = delivery.list_for(day.isoformat())
    return render(request, "deliveries.html", rows=rows, counts=delivery.counts(rows),
                  FLOW=delivery.FLOW, ROLE_CAN=delivery.ROLE_CAN, **_day_context(day))


def _back(page: str, day: str):
    if page not in ("kitchen", "deliveries"):
        page = "deliveries"
    return RedirectResponse(f"/{page}?date={day}", status_code=303)


@router.post("/deliveries/{delivery_id}/status")
async def delivery_status(request: Request, delivery_id: int, status: str = Form(...), note: str = Form(""),
                          back: str = Form("deliveries"), csrf: str = Form(""), staff=action_guard):
    check_csrf(request, csrf)
    row = delivery.get(delivery_id)
    if row is None:
        raise HTTPException(404, "Доставка не найдена")
    try:
        result = delivery.set_status(delivery_id, status, actor=staff["login"], role=staff["role"], note=note)
    except DeliveryError as exc:
        flash(request, str(exc), "error")
        return _back(back, row["delivery_date"])
    if result["text"]:
        await notify_client(request, result["telegram_id"], result["text"])
    return _back(back, row["delivery_date"])


@router.post("/kitchen/ready")
def kitchen_all_ready(request: Request, date: str = Form(...), csrf: str = Form(""), staff=action_guard):
    check_csrf(request, csrf)
    day = pick_day(date).isoformat()
    try:
        n = delivery.mark_all_ready(day, actor=staff["login"], role=staff["role"])
        flash(request, f"Отмечено собранными: {n}")
    except DeliveryError as exc:
        flash(request, str(exc), "error")
    return _back("kitchen", day)
