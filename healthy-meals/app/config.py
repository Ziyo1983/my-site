"""Настройки из переменных окружения и файла .env (секреты в код не пишем)."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv() -> None:
    """Минимальный загрузчик .env: строки вида KEY=VALUE, без внешних библиотек."""
    env_file = BASE_DIR / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_dotenv()


class Settings:
    """Читает значения при каждом обращении, чтобы тесты могли их подменять."""

    @property
    def bot_token(self) -> str:
        return os.environ.get("BOT_TOKEN", "").strip()

    @property
    def secret_key(self) -> str:
        key = os.environ.get("SECRET_KEY", "").strip()
        if not key:
            raise RuntimeError("Не задан SECRET_KEY. Заполните его в файле .env (см. .env.example).")
        return key

    @property
    def dietitian_chat_id(self) -> int | None:
        raw = os.environ.get("DIETITIAN_CHAT_ID", "").strip()
        return int(raw) if raw.lstrip("-").isdigit() else None

    @property
    def db_path(self) -> Path:
        path = Path(os.environ.get("DB_PATH", "data/meals.db"))
        return path if path.is_absolute() else BASE_DIR / path

    @property
    def timezone(self) -> str:
        return os.environ.get("TIMEZONE", "UTC").strip() or "UTC"

    @property
    def currency(self) -> str:
        return os.environ.get("CURRENCY", "").strip()

    @property
    def payment_instructions(self) -> str:
        """Как платить (реквизиты). Пишите в .env одной строкой; \\n превратится в перенос строки."""
        return os.environ.get("PAYMENT_INSTRUCTIONS", "").replace("\\n", "\n").strip()

    @property
    def delivery_slot(self) -> str:
        """Окно доставки для показа сотрудникам, например 07:00–10:00 (необязательно)."""
        return os.environ.get("DELIVERY_SLOT", "").strip()

    @property
    def cutoff_hour(self) -> int:
        """До какого часа накануне принимаются изменения. После него список на завтра считается итоговым."""
        raw = os.environ.get("ORDER_CUTOFF_HOUR", "18").strip()
        return int(raw) if raw.isdigit() and 0 <= int(raw) <= 23 else 18

    @property
    def admin_chat_id(self) -> int | None:
        raw = os.environ.get("ADMIN_CHAT_ID", "").strip()
        return int(raw) if raw.lstrip("-").isdigit() else None

    @property
    def reminder_days(self) -> int:
        """За сколько дней до конца абонемента напоминать о продлении."""
        raw = os.environ.get("REMINDER_DAYS", "3").strip()
        return int(raw) if raw.isdigit() and 1 <= int(raw) <= 30 else 3

    @property
    def anthropic_api_key(self) -> str:
        """Ключ для ИИ-помощника (необязательно). Хранится только в .env, в код и в базу не попадает."""
        return os.environ.get("ANTHROPIC_API_KEY", "").strip()

    @property
    def ai_model(self) -> str:
        return os.environ.get("AI_MODEL", "").strip() or "claude-opus-5-5"

    @property
    def ai_daily_limit(self) -> int:
        """Сколько обращений к ИИ можно сделать за 24 часа (защита от случайных расходов)."""
        raw = os.environ.get("AI_DAILY_LIMIT", "40").strip()
        return int(raw) if raw.isdigit() and 1 <= int(raw) <= 1000 else 40

    @property
    def cookie_secure(self) -> bool:
        return os.environ.get("COOKIE_SECURE", "0").strip() == "1"


settings = Settings()
