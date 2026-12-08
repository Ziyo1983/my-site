"""Веб-панель: справочник блюд и меню (диетолог)."""
from datetime import timedelta

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import ai, billing, catalog
from .catalog import CatalogError
from .db import today_local
from .web_common import check_csrf, flash, render, require

router = APIRouter()
guard = Depends(require("dishes"))
menu_guard = Depends(require("menus"))


# ---------------------------------------------------------------- блюда

@router.get("/dishes")
def dishes_list(request: Request, meal: int | None = None, q: str = "", archived: int = 0, staff=guard):
    rows = catalog.dish_list(meal, query=q)
    if not archived:
        rows = [r for r in rows if r["active"]]
    return render(request, "dishes.html", rows=rows, meal=meal, q=q, archived=archived)


def _dish_form(request: Request, dish, error: str | None = None, form: dict | None = None):
    usage = catalog.dish_usage(dish["id"]) if dish else None
    return render(request, "dish_form.html", dish=dish, error=error, form=form, usage=usage)


@router.get("/dishes/new")
def dish_new(request: Request, staff=guard):
    return _dish_form(request, None)


@router.post("/dishes/new")
def dish_create(request: Request, name: str = Form(""), composition: str = Form(""), portion_g: str = Form(""),
                kcal: str = Form(""), protein: str = Form(""), fat: str = Form(""), carbs: str = Form(""),
                allergens: str = Form(""), meals: list[str] = Form([]), csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    form = dict(name=name, composition=composition, portion_g=portion_g, kcal=kcal, protein=protein, fat=fat,
                carbs=carbs, allergens=allergens, meals=meals)
    try:
        catalog.dish_save(None, form, staff["login"])
    except CatalogError as exc:
        return _dish_form(request, None, str(exc), form)
    flash(request, f"Блюдо «{name.strip()}» добавлено")
    return RedirectResponse("/dishes", status_code=303)


@router.get("/dishes/{dish_id}")
def dish_edit(request: Request, dish_id: int, staff=guard):
    dish = catalog.dish_get(dish_id)
    if dish is None:
        raise HTTPException(404, "Блюдо не найдено")
    return _dish_form(request, dish)


@router.post("/dishes/{dish_id}")
def dish_update(request: Request, dish_id: int, name: str = Form(""), composition: str = Form(""),
                portion_g: str = Form(""), kcal: str = Form(""), protein: str = Form(""), fat: str = Form(""),
                carbs: str = Form(""), allergens: str = Form(""), meals: list[str] = Form([]),
                csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    dish = catalog.dish_get(dish_id)
    if dish is None:
        raise HTTPException(404, "Блюдо не найдено")
    form = dict(name=name, composition=composition, portion_g=portion_g, kcal=kcal, protein=protein, fat=fat,
                carbs=carbs, allergens=allergens, meals=meals)
    try:
        _, reverted = catalog.dish_save(dish_id, form, staff["login"])
    except CatalogError as exc:
        return _dish_form(request, dish, str(exc), form)
    if reverted:
        flash(request, f"Блюдо сохранено. Утверждённых меню с этим блюдом: {reverted}. Они возвращены в черновик "
                       "и требуют повторного утверждения.", "warn")
    else:
        flash(request, "Блюдо сохранено")
    return RedirectResponse("/dishes", status_code=303)


@router.post("/dishes/{dish_id}/{action}")
def dish_toggle(request: Request, dish_id: int, action: str, csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    if action not in ("archive", "restore") or catalog.dish_get(dish_id) is None:
        raise HTTPException(404)
    catalog.dish_set_active(dish_id, action == "restore", staff["login"])
    flash(request, "Блюдо убрано в архив" if action == "archive" else "Блюдо возвращено")
    return RedirectResponse("/dishes", status_code=303)


# ---------------------------------------------------------------- меню

@router.get("/menus")
def menus_overview(request: Request, start: str | None = None, staff=menu_guard):
    try:
        first = catalog.parse_date(start) if start else today_local()
    except CatalogError:
        first = today_local()
    levels = billing.kcal_levels()
    days = [first + timedelta(days=i) for i in range(14)]
    return render(request, "menus.html", levels=levels, days=days, matrix=catalog.menu_matrix(levels, first),
                  prev_start=(first - timedelta(days=14)).isoformat(),
                  next_start=(first + timedelta(days=14)).isoformat(), today=today_local())


@router.get("/menus/{kcal}/{day}")
def menu_page(request: Request, kcal: int, day: str, staff=menu_guard):
    try:
        catalog.parse_date(day)
    except CatalogError:
        raise HTTPException(404, "Неверная дата") from None
    menu = catalog.menu_get(kcal, day)
    if menu is None and kcal not in billing.kcal_levels():
        raise HTTPException(404, "Нет тарифа с такой калорийностью")
    detail = catalog.menu_detail(menu["id"]) if menu else None
    options = {no: catalog.dish_list(no, include_inactive=False) for no in catalog.MEALS}
    deviation = None
    if detail and detail["total"]["kcal"]:
        deviation = (detail["total"]["kcal"] - kcal) / kcal * 100
    return render(request, "menu_edit.html", kcal=kcal, day=day, detail=detail, options=options,
                  deviation=deviation, portions=catalog.PORTION_CHOICES, limit=catalog.DEVIATION_LIMIT * 100,
                  ai_ready=ai.is_configured(),
                  copy_start=(catalog.parse_date(day) + timedelta(days=1)).isoformat())


def _back(kcal: int, day: str):
    return RedirectResponse(f"/menus/{kcal}/{day}", status_code=303)


def _menu_or_404(menu_id: int):
    menu = catalog.menu_by_id(menu_id)
    if menu is None:
        raise HTTPException(404, "Меню не найдено")
    return menu


@router.post("/menus/{kcal}/{day}/create")
def menu_create(request: Request, kcal: int, day: str, csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    if kcal not in billing.kcal_levels():
        raise HTTPException(404, "Нет тарифа с такой калорийностью")
    try:
        catalog.menu_create(kcal, day, staff["login"])
    except CatalogError as exc:
        flash(request, str(exc), "error")
    return _back(kcal, day)


@router.post("/menus/{kcal}/{day}/ai")
def menu_ai(request: Request, kcal: int, day: str, wishes: str = Form(""), exclude: str = Form(""),
            csrf: str = Form(""), staff=menu_guard):
    """Черновик меню от ИИ. Это обычная (не async) функция, поэтому долгое ожидание ответа не блокирует бота."""
    check_csrf(request, csrf)
    try:
        ai.generate_menu(kcal, day, wishes=wishes, exclude=exclude, actor=staff["login"])
        flash(request, "Черновик готов. Он ещё не утверждён.", "warn")
    except ai.AIError as exc:
        flash(request, str(exc), "error")
    return _back(kcal, day)


@router.post("/menus/{menu_id}/clear")
def menu_clear(request: Request, menu_id: int, csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    try:
        catalog.menu_clear(menu_id, staff["login"])
        flash(request, "Черновик очищен")
    except CatalogError as exc:
        flash(request, str(exc), "error")
    return _back(menu["kcal"], menu["menu_date"])


@router.post("/menus/{menu_id}/add")
def menu_add(request: Request, menu_id: int, meal_no: int = Form(...), dish_id: int = Form(...),
             portions: str = Form("1"), csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    try:
        catalog.menu_add_item(menu_id, meal_no, dish_id, portions, staff["login"])
    except CatalogError as exc:
        flash(request, str(exc), "error")
    return _back(menu["kcal"], menu["menu_date"])


@router.post("/menus/{menu_id}/remove")
def menu_remove(request: Request, menu_id: int, item_id: int = Form(...), csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    try:
        catalog.menu_remove_item(menu_id, item_id, staff["login"])
    except CatalogError as exc:
        flash(request, str(exc), "error")
    return _back(menu["kcal"], menu["menu_date"])


@router.post("/menus/{menu_id}/approve")
def menu_approve(request: Request, menu_id: int, confirm_deviation: str = Form(""),
                 confirm_reviewed: str = Form(""), csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    try:
        catalog.menu_approve(menu_id, staff["login"], bool(confirm_deviation), bool(confirm_reviewed))
        flash(request, "Меню утверждено")
    except CatalogError as exc:
        flash(request, str(exc), "error")
    return _back(menu["kcal"], menu["menu_date"])


@router.post("/menus/{menu_id}/draft")
def menu_draft(request: Request, menu_id: int, csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    catalog.menu_to_draft(menu_id, staff["login"])
    flash(request, "Меню возвращено в черновик")
    return _back(menu["kcal"], menu["menu_date"])


@router.post("/menus/{menu_id}/copy")
def menu_copy(request: Request, menu_id: int, start: str = Form(""), days: int = Form(1),
              csrf: str = Form(""), staff=menu_guard):
    check_csrf(request, csrf)
    menu = _menu_or_404(menu_id)
    try:
        created, skipped = catalog.menu_copy(menu_id, start, days, staff["login"])
    except CatalogError as exc:
        flash(request, str(exc), "error")
        return _back(menu["kcal"], menu["menu_date"])
    text = f"Создано черновиков: {created}. Их нужно проверить и утвердить."
    if skipped:
        text += f" Пропущено (меню уже есть): {', '.join(s[8:] + '.' + s[5:7] for s in skipped)}."
    flash(request, text, "warn" if skipped else "ok")
    return _back(menu["kcal"], menu["menu_date"])
