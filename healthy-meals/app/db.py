"""База данных SQLite. Для сотен клиентов этого достаточно; позже можно перейти на PostgreSQL."""
import hashlib
import hmac
import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS staff (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'dietitian',      -- dietitian / admin / kitchen / owner
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER NOT NULL UNIQUE,
    telegram_username TEXT,
    name TEXT NOT NULL,
    contact TEXT,                                 -- телефон или «Telegram»
    address TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    height_cm REAL NOT NULL,
    weight_kg REAL NOT NULL,
    age INTEGER NOT NULL,
    sex TEXT NOT NULL,                            -- male / female
    goal TEXT NOT NULL,                           -- lose / maintain / gain
    desired_kcal INTEGER,                         -- что назвал клиент (может быть пусто)
    restrictions TEXT,
    health_flag INTEGER NOT NULL DEFAULT 0,       -- клиент отметил болезнь/беременность/аллергию
    special_case INTEGER NOT NULL DEFAULT 0,      -- «особый случай»: только специалист
    special_reasons TEXT,                         -- почему отмечен особый случай
    suggested_kcal INTEGER,                       -- черновик по формуле, не решение
    approved_kcal INTEGER,                        -- утверждает только диетолог
    contact TEXT,
    address TEXT,
    status TEXT NOT NULL DEFAULT 'new',           -- new / review / approved / rejected
    dietitian_comment TEXT,
    approved_by TEXT,
    approved_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);

CREATE TABLE IF NOT EXISTS dishes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    composition TEXT,                             -- состав блюда
    portion_g INTEGER,                            -- вес порции, г
    kcal INTEGER NOT NULL,                        -- ккал на 1 порцию
    protein REAL, fat REAL, carbs REAL,           -- белки/жиры/углеводы на порцию, г
    allergens TEXT,                               -- например: орехи, молоко, глютен
    meals TEXT NOT NULL,                          -- для каких приёмов подходит: ",1,4,"
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tariffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    kcal INTEGER NOT NULL,                        -- уровень калорийности плана
    days INTEGER NOT NULL DEFAULT 30,             -- длительность абонемента в днях
    price INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS menus (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kcal INTEGER NOT NULL,                        -- для какого плана калорийности
    menu_date TEXT NOT NULL,                      -- YYYY-MM-DD
    status TEXT NOT NULL DEFAULT 'draft',         -- draft / approved
    approved_by TEXT,
    approved_at TEXT,
    ai_generated INTEGER NOT NULL DEFAULT 0,      -- 1: черновик составил ИИ, нужна проверка диетологом
    ai_note TEXT,                                 -- пояснение ИИ к черновику
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (kcal, menu_date)
);

CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    menu_id INTEGER NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
    meal_no INTEGER NOT NULL,                     -- 1..5
    dish_id INTEGER NOT NULL REFERENCES dishes(id),
    portions REAL NOT NULL DEFAULT 1,
    UNIQUE (menu_id, meal_no, dish_id)
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    request_id INTEGER NOT NULL REFERENCES requests(id),
    tariff_id INTEGER REFERENCES tariffs(id),
    tariff_name TEXT NOT NULL,                    -- копия на момент оформления
    kcal INTEGER NOT NULL,
    days INTEGER NOT NULL,
    price INTEGER NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_payment',  -- pending_payment / active / cancelled
    notes TEXT,                                   -- отметки для меню и кухни (замены, ограничения)
    cancel_reason TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_client ON subscriptions(client_id);

CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
    amount INTEGER NOT NULL,
    method TEXT NOT NULL,
    note TEXT,
    confirmed_by TEXT NOT NULL,
    confirmed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
    delivery_date TEXT NOT NULL,                  -- YYYY-MM-DD
    status TEXT NOT NULL DEFAULT 'planned',       -- planned / ready / on_way / delivered / problem / skipped
    note TEXT,                                    -- причина проблемы или пропуска
    updated_by TEXT,
    delivered_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (subscription_id, delivery_date)
);
CREATE INDEX IF NOT EXISTS idx_deliveries_date ON deliveries(delivery_date);

CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
    kind TEXT NOT NULL,                           -- before (за N дней до конца) / ended (после окончания)
    ok INTEGER NOT NULL,                          -- 1 доставлено, 0 клиент заблокировал бота
    sent_at TEXT NOT NULL,
    UNIQUE (subscription_id, kind)
);

CREATE TABLE IF NOT EXISTS renewals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id),
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),   -- какой абонемент продлеваем
    status TEXT NOT NULL DEFAULT 'new',           -- new / done / closed
    created_at TEXT NOT NULL,
    handled_by TEXT,
    handled_at TEXT
);

CREATE TABLE IF NOT EXISTS faq (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    question TEXT NOT NULL,                       -- как звучит вопрос («Как оплатить?»)
    keywords TEXT,                                -- слова через запятую для поиска без ИИ
    answer TEXT NOT NULL,                         -- готовый ответ, написанный сотрудником
    active INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS client_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id INTEGER NOT NULL,
    client_name TEXT,
    username TEXT,
    text TEXT NOT NULL,
    kind TEXT NOT NULL,                           -- medical (вопрос о здоровье) / other
    status TEXT NOT NULL DEFAULT 'new',           -- new / done
    created_at TEXT NOT NULL,
    handled_by TEXT,
    handled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_client_questions_status ON client_questions(status);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    request_id INTEGER,
    details TEXT
);
"""


def today_local() -> date:
    """Сегодняшняя дата по часовому поясу из настроек (а не по серверному времени)."""
    return datetime.now(ZoneInfo(settings.timezone)).date()


def local_date(iso: str) -> date:
    """Дата по времени бизнеса для момента, сохранённого в UTC."""
    return datetime.fromisoformat(iso).astimezone(ZoneInfo(settings.timezone)).date()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@contextmanager
def connect():
    """Открывает соединение; при успехе сохраняет изменения, при ошибке откатывает."""
    path = settings.db_path
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# Столбцы, добавленные после первых версий: у уже созданной базы их надо дописать (данные не теряются)
MIGRATIONS = [
    ("menus", "ai_generated", "INTEGER NOT NULL DEFAULT 0"),
    ("menus", "ai_note", "TEXT"),
]


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)
        for table, column, definition in MIGRATIONS:
            have = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
            if column not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


# --- Пароли сотрудников: храним только «отпечаток» (scrypt), а не сам пароль ---

def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_hex, digest_hex = stored.split("$")
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1)
        return hmac.compare_digest(digest.hex(), digest_hex)
    except (ValueError, TypeError):
        return False


def log_action(conn: sqlite3.Connection, actor: str, action: str, request_id: int | None = None, details: str = "") -> None:
    conn.execute(
        "INSERT INTO audit_log (at, actor, action, request_id, details) VALUES (?, ?, ?, ?, ?)",
        (now_iso(), actor, action, request_id, details),
    )
