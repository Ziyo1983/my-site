"""Веб-панель: готовые ответы бота и вопросы клиентов, которые бот передал сотрудникам."""
from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import RedirectResponse

from . import ai, faq
from .faq import FaqError
from .web_common import check_csrf, flash, render, require

router = APIRouter()
guard = Depends(require("faq"))


@router.get("/faq")
def faq_page(request: Request, staff=guard):
    return render(request, "faq.html", entries=faq.faq_list(), questions=faq.questions_open(),
                  ai_ready=ai.is_configured())


def _form(request: Request, entry, error: str | None = None, form: dict | None = None):
    return render(request, "faq_form.html", entry=entry, error=error, form=form)


@router.get("/faq/new")
def faq_new(request: Request, staff=guard):
    return _form(request, None)


@router.post("/faq/new")
def faq_create(request: Request, question: str = Form(""), keywords: str = Form(""), answer: str = Form(""),
               csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    form = dict(question=question, keywords=keywords, answer=answer)
    try:
        faq.faq_save(None, form, staff["login"])
    except FaqError as exc:
        return _form(request, None, str(exc), form)
    flash(request, "Ответ добавлен")
    return RedirectResponse("/faq", status_code=303)


@router.get("/faq/{faq_id}")
def faq_edit(request: Request, faq_id: int, staff=guard):
    entry = faq.faq_get(faq_id)
    if entry is None:
        raise HTTPException(404, "Запись не найдена")
    return _form(request, entry)


@router.post("/faq/{faq_id}")
def faq_update(request: Request, faq_id: int, question: str = Form(""), keywords: str = Form(""),
               answer: str = Form(""), csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    entry = faq.faq_get(faq_id)
    if entry is None:
        raise HTTPException(404, "Запись не найдена")
    form = dict(question=question, keywords=keywords, answer=answer)
    try:
        faq.faq_save(faq_id, form, staff["login"])
    except FaqError as exc:
        return _form(request, entry, str(exc), form)
    flash(request, "Ответ сохранён")
    return RedirectResponse("/faq", status_code=303)


@router.post("/faq/{faq_id}/{action}")
def faq_toggle(request: Request, faq_id: int, action: str, csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    if action not in ("disable", "enable") or faq.faq_get(faq_id) is None:
        raise HTTPException(404)
    faq.faq_set_active(faq_id, action == "enable", staff["login"])
    flash(request, "Ответ выключен: бот его больше не показывает" if action == "disable" else "Ответ включён")
    return RedirectResponse("/faq", status_code=303)


@router.post("/questions/{question_id}/done")
def question_done(request: Request, question_id: int, csrf: str = Form(""), staff=guard):
    check_csrf(request, csrf)
    faq.question_done(question_id, staff["login"])
    flash(request, "Вопрос отмечен как обработанный")
    return RedirectResponse("/faq", status_code=303)
