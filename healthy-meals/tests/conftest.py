import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
# Приложение создаётся при импорте, поэтому ключ нужен до первого import app.main
os.environ.setdefault("SECRET_KEY", "test-secret-key")


@pytest.fixture(autouse=True)
def temp_env(tmp_path, monkeypatch):
    """Каждый тест работает с чистой временной базой."""
    monkeypatch.setenv("DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setenv("SECRET_KEY", "test-secret-key")
    monkeypatch.setenv("BOT_TOKEN", "")
    monkeypatch.setenv("DIETITIAN_CHAT_ID", "")
    from app import bot, web
    from app.db import init_db
    web._failed.clear()                 # счётчик неудачных входов не должен переходить между тестами
    bot.router._parent_router = None    # роутер бота можно подключить к диспетчеру только один раз
    bot._recent.clear()                 # ограничения частоты вопросов в боте не должны переходить между тестами
    init_db()
