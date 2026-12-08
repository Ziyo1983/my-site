"""База данных SQLite. Для сотен клиентов этого достаточно; позже можно перейти на PostgreSQL."""
import hashlib
import hmac
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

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

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    request_id INTEGER,
    details TEXT
);
"""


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


def init_db() -> None:
    with connect() as conn:
        conn.executescript(SCHEMA)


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
