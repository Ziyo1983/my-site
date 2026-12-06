"""Настройки проекта. Секреты берутся только из переменных окружения (файл .env)."""
import os
from pathlib import Path
from zoneinfo import ZoneInfo


def _load_env_file():
    """Подхватывает значения из файла .env рядом с программой (если он есть)."""
    path = Path(__file__).parent / ".env"
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip())


_load_env_file()

BOT_TOKEN = os.environ.get("BOT_TOKEN", "")
ADMIN_CHAT_ID = os.environ.get("ADMIN_CHAT_ID", "")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
SECRET_KEY = os.environ.get("SECRET_KEY", "")
WEEK_PRICE = int(os.environ.get("WEEK_PRICE", "600000"))
# ИИ-помощник. Ключ ANTHROPIC_API_KEY библиотека anthropic читает из окружения сама.
AI_MODEL = os.environ.get("AI_MODEL", "claude-opus-5-5")
AI_DAILY_LIMIT = int(os.environ.get("AI_DAILY_LIMIT", "40"))  # сообщений от одного клиента в день


def ai_enabled():
    return bool(os.environ.get("ANTHROPIC_API_KEY"))


DB_PATH = os.environ.get("DB_PATH", str(Path(__file__).parent / "meal.db"))

# Ташкент: UTC+5. Все даты считаем по местному времени.
TZ = ZoneInfo("Asia/Tashkent")

# Районы Ташкента (клиент выбирает кнопкой)
DISTRICTS = [
    "Алмазарский", "Бектемирский", "Мирабадский", "Мирзо-Улугбекский",
    "Сергелийский", "Учтепинский", "Чиланзарский", "Шайхантахурский",
    "Юнусабадский", "Яккасарайский", "Яшнабадский", "Янгихаётский",
]

# Способы оплаты, которые админ отмечает вручную
PAY_METHODS = ["Click", "Payme", "Перевод на карту", "Наличные"]
