"""Точка входа: запускает веб-панель и (если задан токен) Telegram-бота в одном процессе.

Запуск:  uvicorn app.main:app --host 0.0.0.0 --port 8000
"""
import asyncio
import logging
from contextlib import asynccontextmanager

from aiogram import Bot
from aiogram.types import BotCommand
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.middleware.sessions import SessionMiddleware

from . import bot as bot_module
from . import faq, reminders
from .config import BASE_DIR, settings
from .db import init_db
from .web import router
from .web_billing import router as billing_router
from .web_catalog import router as catalog_router
from .web_delivery import router as delivery_router
from .web_faq import router as faq_router
from .web_report import router as report_router

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    faq.ensure_defaults()
    app.state.bot = None
    polling: asyncio.Task | None = None
    reminder_task: asyncio.Task | None = None
    token = settings.bot_token
    if token:
        app.state.bot = Bot(token)
        try:  # меню команд в Telegram; ошибка не мешает запуску
            await app.state.bot.set_my_commands([
                BotCommand(command="start", description="Оставить заявку"),
                BotCommand(command="subscription", description="Мой абонемент"),
                BotCommand(command="menu", description="Меню на сегодня и завтра"),
                BotCommand(command="order", description="Где мой заказ"),
                BotCommand(command="renew", description="Продлить абонемент"),
                BotCommand(command="cancel", description="Отменить анкету")])
        except Exception:  # noqa: BLE001
            log.exception("Не удалось задать список команд бота")
        dp = bot_module.build_dispatcher()
        polling = asyncio.create_task(dp.start_polling(app.state.bot, handle_signals=False))
        log.info("Telegram-бот запущен")
    else:
        log.warning("BOT_TOKEN не задан: работает только веб-панель")
    try:
        yield
    finally:
        for task in (polling, reminder_task):
            if task:
                task.cancel()
        await asyncio.gather(*(t for t in (polling, reminder_task) if t), return_exceptions=True)
        if app.state.bot:
            await app.state.bot.session.close()


def create_app() -> FastAPI:
    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(SessionMiddleware, secret_key=settings.secret_key, https_only=settings.cookie_secure,
                       same_site="lax", max_age=60 * 60 * 12)
    app.mount("/static", StaticFiles(directory=str(BASE_DIR / "app" / "static")), name="static")
    app.include_router(router)
    app.include_router(catalog_router)
    app.include_router(billing_router)
    app.include_router(delivery_router)
    app.include_router(faq_router)
    app.include_router(report_router)
    return app


app = create_app()
