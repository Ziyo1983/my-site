"""Веб-панель: отчёт владельцу."""
from fastapi import APIRouter, Depends, Request

from . import report as report_service
from .db import today_local
from .web_common import render, require

router = APIRouter()


@router.get("/report")
def report_page(request: Request, month: str | None = None, staff=Depends(require("report"))):
    today = today_local()
    current = report_service.parse_month(month, today)
    return render(request, "report.html", r=report_service.build(current, today),
                  prev_month=report_service.shift_month(current, -1).strftime("%Y-%m"),
                  next_month=report_service.shift_month(current, 1).strftime("%Y-%m"),
                  is_current=current == today.replace(day=1))
