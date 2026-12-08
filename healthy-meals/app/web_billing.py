"""Веб-панель: тарифы, абонементы и оплаты (администратор)."""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import billing, delivery, reminders, services
from .billing import BillingError
from .config import settings
from .db import today_local
from .web_common import check_csrf, flash, money, notify_client, render, require

router = APIRouter()
tariff_guard = Depends(require("tariffs"))
sub_guard = Depends(require("subscriptions"))


# ---------------------------------------------------------------- тарифы

@router.get("/tariffs")
def tariffs_list(request: Request, staff=tariff_guard):
    return render(request, "tariffs.html", rows=billing.tariff_list())


def _tariff_form(request: Request, tariff, error: str | None = None, form: dict | None = None):
    return render(request, "tariff_form.html", tariff=tariff, error=error, form=form)


@router.get("/tariffs/new")
def tariff_new(request: Request, staff=tariff_guard):
    return _tariff_form(request, None)


@router.post("/tariffs/new")
def tariff_create(request: Request, name: str = Form(""), kcal: str = Form(""), days: str = Form("30"),
                  price: str = Form(""), active: str = Form("1"), csrf: str = Form(""), staff=tariff_guard):
    check_csrf(request, csrf)
    form = dict(name=name, kcal=kcal, days=days, price=price, active=active)
    try:
        billing.tariff_save(None, form, staff["login"])
    except BillingError as exc:
        return _tariff_form(request, None, str(exc), form)
    flash(request, "Тариф добавлен")
    return RedirectResponse("/tariffs", status_code=303)


@router.get("/tariffs/{tariff_id}")
def tariff_edit(request: Request, tariff_id: int, staff=tariff_guard):
    tariff = billing.tariff_get(tariff_id)
    if tariff is None:
        raise HTTPException(404, "Тариф не найден")
    return _tariff_form(request, tariff)


@router.post("/tariffs/{tariff_id}")
def tariff_update(request: Request, tariff_id: int, name: str = Form(""), kcal: str = Form(""),
                  days: str = Form("30"), price: str = Form(""), active: str = Form(""), csrf: str = Form(""),
                  staff=tariff_guard):
    check_csrf(request, csrf)
    tariff = billing.tariff_get(tariff_id)
    if tariff is None:
        raise HTTPException(404, "Тариф не найден")
    form = dict(name=name, kcal=kcal, days=days, price=price, active=active)
    try:
        billing.tariff_save(tariff_id, form, staff["login"])
    except BillingError as exc:
        return _tariff_form(request, tariff, str(exc), form)
    flash(request, "Тариф сохранён. Уже оформленные абонементы не меняются.")
    return RedirectResponse("/tariffs", status_code=303)


# ---------------------------------------------------------------- абонементы

@router.get("/subscriptions")
def subscriptions_list(request: Request, status: str | None = None, staff=sub_guard):
    today = today_local()
    return render(request, "subscriptions.html", rows=billing.subscription_list(status, today),
                  counts=billing.subscription_counts(today), active=status, today=today,
                  waiting=billing.approved_requests_without_subscription(), renewals=billing.renewals_open())


def _new_form(request: Request, request_id: int, error: str | None = None, form: dict | None = None):
    req = services.get_request(request_id)
    if req is None or req["status"] != "approved":
        raise HTTPException(404, "Заявка не найдена или не утверждена диетологом")
    tariffs = billing.tariff_list(active_only=True)
    suggested = billing.nearest_tariff(req["approved_kcal"])
    today = today_local()
    age = (today - date.fromisoformat(req["approved_at"][:10])).days if req["approved_at"] else 0
    return render(request, "subscription_new.html", r=req, tariffs=tariffs, suggested=suggested, error=error,
                  form=form, today=today.isoformat(), plan_age=age,
                  start_default=billing.suggest_start(req["client_id"], today).isoformat())


@router.get("/subscriptions/new")
def subscription_new(request: Request, request_id: int, staff=sub_guard):
    return _new_form(request, request_id)


@router.post("/subscriptions/new")
async def subscription_create(request: Request, request_id: int = Form(...), tariff_id: int = Form(0),
                              start: str = Form(""), price: str = Form(""), notes: str = Form(""),
                              csrf: str = Form(""), staff=sub_guard):
    check_csrf(request, csrf)
    form = dict(tariff_id=tariff_id, start=start, price=price, notes=notes)
    try:
        sub_id = billing.subscription_create(request_id=request_id, tariff_id=tariff_id, start=start, price=price,
                                             notes=notes, actor=staff["login"])
    except BillingError as exc:
        return _new_form(request, request_id, str(exc), form)
    sub = billing.subscription_get(sub_id)
    how = settings.payment_instructions or "Менеджер сообщит реквизиты для оплаты."
    await notify_client(
        request, sub["telegram_id"],
        f"Абонемент №{sub_id} оформлен: {sub['tariff_name']}, {sub['kcal']} ккал в день, "
        f"с {sub['start_date'][8:]}.{sub['start_date'][5:7]} по {sub['end_date'][8:]}.{sub['end_date'][5:7]}.\n"
        f"К оплате: {money(sub['price'])}.\n{how}\n"
        "Когда оплата поступит, мы пришлём подтверждение.")
    flash(request, "Абонемент оформлен. Клиенту отправлены сумма и реквизиты.")
    return RedirectResponse(f"/subscriptions/{sub_id}", status_code=303)


def _detail(request: Request, sub_id: int, error: str | None = None):
    sub = billing.subscription_get(sub_id)
    if sub is None:
        raise HTTPException(404, "Абонемент не найден")
    return render(request, "subscription_detail.html", s=sub, payments=billing.payments_of(sub_id),
                  methods=billing.PAYMENT_METHODS, today=today_local(), error=error,
                  deliveries=delivery.history(sub_id), reminders=reminders.of_subscription(sub_id))


@router.get("/subscriptions/{sub_id}")
def subscription_detail(request: Request, sub_id: int, staff=sub_guard):
    return _detail(request, sub_id)


@router.post("/subscriptions/{sub_id}/payment")
async def subscription_payment(request: Request, sub_id: int, amount: str = Form(""), method: str = Form(""),
                               note: str = Form(""), csrf: str = Form(""), staff=sub_guard):
    check_csrf(request, csrf)
    try:
        result = billing.payment_add(sub_id, amount=amount, method=method, note=note, actor=staff["login"])
    except BillingError as exc:
        return _detail(request, sub_id, str(exc))
    if result["activated"]:
        s, e = result["start_date"], result["end_date"]
        await notify_client(request, result["telegram_id"],
                            f"Оплата получена, спасибо! Абонемент №{sub_id} активен: с {s[8:]}.{s[5:7]} по {e[8:]}.{e[5:7]}. "
                            "Меню на день можно посмотреть командой /menu.")
        flash(request, "Оплата подтверждена, абонемент активен. Клиенту отправлено сообщение.")
    else:
        left = result["price"] - result["paid"]
        flash(request, f"Оплата записана, но этого недостаточно. Осталось доплатить: {money(left)}.", "warn")
    return RedirectResponse(f"/subscriptions/{sub_id}", status_code=303)


@router.post("/subscriptions/{sub_id}/cancel")
def subscription_cancel(request: Request, sub_id: int, reason: str = Form(""), csrf: str = Form(""),
                        staff=sub_guard):
    check_csrf(request, csrf)
    try:
        result = billing.subscription_cancel(sub_id, reason, staff["login"])
    except BillingError as exc:
        return _detail(request, sub_id, str(exc))
    if result["paid"]:
        flash(request, f"Абонемент отменён. Клиент уже заплатил {money(result['paid'])}: возврат делается вручную.", "warn")
    else:
        flash(request, "Абонемент отменён")
    return RedirectResponse(f"/subscriptions/{sub_id}", status_code=303)


@router.post("/subscriptions/{sub_id}/notes")
def subscription_notes(request: Request, sub_id: int, notes: str = Form(""), csrf: str = Form(""),
                       staff=sub_guard):
    check_csrf(request, csrf)
    if billing.subscription_get(sub_id) is None:
        raise HTTPException(404)
    billing.subscription_set_notes(sub_id, notes, staff["login"])
    flash(request, "Отметки сохранены")
    return RedirectResponse(f"/subscriptions/{sub_id}", status_code=303)


@router.post("/renewals/{renewal_id}/close")
def renewal_close(request: Request, renewal_id: int, csrf: str = Form(""), staff=sub_guard):
    check_csrf(request, csrf)
    billing.renewal_close(renewal_id, staff["login"])
    flash(request, "Просьба о продлении закрыта")
    return RedirectResponse("/subscriptions", status_code=303)
