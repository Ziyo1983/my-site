"""Резервная копия базы: безопасная копия «на лету» (можно делать, пока программа работает).

Запуск вручную:  /opt/healthy-meals/.venv/bin/python /opt/healthy-meals/deploy/backup.py
По расписанию его вызывает cron (ставится установщиком). Хранятся копии за последние 14 дней.
"""
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from app.config import settings  # noqa: E402

KEEP_DAYS = 14


def main() -> None:
    source = settings.db_path
    if not source.exists():
        sys.exit(f"Базы данных нет: {source}")
    target_dir = source.parent / "backups"
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / f"meals-{datetime.now():%Y-%m-%d_%H%M}.db"
    src, dst = sqlite3.connect(source), sqlite3.connect(target)
    with dst:
        src.backup(dst)
    src.close()
    dst.close()
    target.chmod(0o600)
    cutoff = time.time() - KEEP_DAYS * 86400
    for old in target_dir.glob("meals-*.db"):
        if old.stat().st_mtime < cutoff:
            old.unlink()
    print(f"Копия сохранена: {target}")


if __name__ == "__main__":
    main()
