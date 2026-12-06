"""База данных (SQLite — один файл, ничего устанавливать не нужно)."""
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, date, timedelta

import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS clients (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id   INTEGER UNIQUE NOT NULL,
    username      TEXT,
    name          TEXT,
    phone         TEXT,
    contact_pref  TEXT,
    consent_at    TEXT,
    profile       TEXT NOT NULL DEFAULT '{}',  -- анкета, собранная в переписке
    attention     TEXT,                        -- почему клиенту нужен ответ диетолога
    created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id      INTEGER NOT NULL REFERENCES clients(id),
    created_at     TEXT NOT NULL,
    gender         TEXT,
    age            INTEGER,
    height_cm      INTEGER,
    weight_kg      REAL,
    goal           TEXT,
    wanted_kcal    INTEGER,          -- что назвал клиент (может быть пусто)
    hint_kcal      INTEGER,          -- подсказка программы (не решение!)
    approved_kcal  INTEGER,          -- что утвердил диетолог
    special        INTEGER NOT NULL DEFAULT 0,   -- 1 = особый случай
    special_reason TEXT,
    health_note    TEXT,
    preferences    TEXT,
    district       TEXT,
    address        TEXT,
    status         TEXT NOT NULL DEFAULT 'new',
    dietitian_note TEXT,
    updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id    INTEGER NOT NULL REFERENCES clients(id),
    request_id   INTEGER REFERENCES requests(id),
    weeks        INTEGER NOT NULL,
    price        INTEGER NOT NULL,
    start_date   TEXT NOT NULL,
    end_date     TEXT NOT NULL,
    created_at   TEXT NOT NULL,
    reminded_at  TEXT
);

CREATE TABLE IF NOT EXISTS payments (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    subscription_id INTEGER NOT NULL REFERENCES subscriptions(id),
    amount          INTEGER NOT NULL,
    method          TEXT,
    paid_at         TEXT NOT NULL,
    note            TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id  INTEGER NOT NULL REFERENCES clients(id),
    direction  TEXT NOT NULL,        -- 'in' от клиента, 'bot' ответ помощника, 'out' от диетолога
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL,
    delivered  INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bot_state (
    telegram_id INTEGER PRIMARY KEY,
    state       TEXT NOT NULL,
    data        TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);

CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
CREATE INDEX IF NOT EXISTS idx_subs_client ON subscriptions(client_id);
CREATE INDEX IF NOT EXISTS idx_msgs_client ON messages(client_id);
"""

# Статусы заявки (что видит диетолог)
REQUEST_STATUSES = {
    "new": "Новая",
    "review": "На проверке",
    "special": "Нужен специалист",
    "approved": "Калорийность утверждена",
    "closed": "Закрыта",
}


def now():
    """Текущее время в Ташкенте, строкой."""
    return datetime.now(config.TZ).strftime("%Y-%m-%d %H:%M:%S")


def today():
    return datetime.now(config.TZ).date()


def connect():
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def session():
    """Открывает базу, сохраняет изменения при успехе и откатывает при ошибке."""
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with session() as conn:
        conn.executescript(SCHEMA)
        # Старые базы (первая версия) дополняем новыми колонками
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(clients)")}
        if "profile" not in cols:
            conn.execute("ALTER TABLE clients ADD COLUMN profile TEXT NOT NULL DEFAULT '{}'")
        if "attention" not in cols:
            conn.execute("ALTER TABLE clients ADD COLUMN attention TEXT")


# ---------- состояние бота ----------

def get_state(conn, telegram_id):
    row = conn.execute(
        "SELECT state, data FROM bot_state WHERE telegram_id = ?", (telegram_id,)
    ).fetchone()
    if not row:
        return "idle", {}
    return row["state"], json.loads(row["data"])


def set_state(conn, telegram_id, state, data):
    conn.execute(
        "INSERT INTO bot_state (telegram_id, state, data) VALUES (?, ?, ?) "
        "ON CONFLICT(telegram_id) DO UPDATE SET state = excluded.state, data = excluded.data",
        (telegram_id, state, json.dumps(data, ensure_ascii=False)),
    )


def get_meta(conn, key, default=None):
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_meta(conn, key, value):
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)),
    )


# ---------- абонементы ----------

def paid_total(conn, subscription_id):
    row = conn.execute(
        "SELECT COALESCE(SUM(amount), 0) AS s FROM payments WHERE subscription_id = ?",
        (subscription_id,),
    ).fetchone()
    return row["s"]


def subscription_status(sub, paid, on_date=None):
    """Статус абонемента считаем из данных, отдельно его не храним.

    Возвращает (код, подпись).
    """
    on_date = on_date or today()
    start = date.fromisoformat(sub["start_date"])
    end = date.fromisoformat(sub["end_date"])
    if paid < sub["price"]:
        return "unpaid", "Ждёт оплаты" if paid == 0 else "Оплачен частично"
    if on_date < start:
        return "upcoming", "Оплачен, ещё не начался"
    if on_date > end:
        return "ended", "Закончился"
    return "active", "Активен"


def make_end_date(start, weeks):
    """Абонемент на N недель: 7 дней в неделю, день старта включается."""
    return start + timedelta(days=7 * weeks - 1)


# ---------- профиль клиента из переписки ----------

def get_profile(conn, client_id):
    row = conn.execute("SELECT profile FROM clients WHERE id = ?", (client_id,)).fetchone()
    return json.loads(row["profile"]) if row else {}


def set_profile(conn, client_id, profile):
    conn.execute("UPDATE clients SET profile = ? WHERE id = ?",
                 (json.dumps(profile, ensure_ascii=False), client_id))


def log_message(conn, client_id, direction, text, delivered=1):
    conn.execute(
        "INSERT INTO messages (client_id, direction, text, created_at, delivered) "
        "VALUES (?, ?, ?, ?, ?)", (client_id, direction, text, now(), delivered))
