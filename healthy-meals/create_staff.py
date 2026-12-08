"""Создаёт (или обновляет пароль) сотрудника для входа в панель.

Запуск:  python create_staff.py dietolog
Пароль вводится в терминале и нигде не сохраняется открытым текстом.
"""
import getpass
import sys

from app.db import connect, hash_password, init_db, now_iso


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("Использование: python create_staff.py <логин> [роль]")
    login = sys.argv[1].strip()
    role = sys.argv[2] if len(sys.argv) > 2 else "dietitian"
    password = getpass.getpass("Пароль (не короче 10 символов): ")
    if len(password) < 10:
        sys.exit("Пароль слишком короткий.")
    if password != getpass.getpass("Повторите пароль: "):
        sys.exit("Пароли не совпали.")
    init_db()
    with connect() as conn:
        conn.execute(
            """INSERT INTO staff (login, password_hash, role, created_at) VALUES (?, ?, ?, ?)
               ON CONFLICT(login) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role""",
            (login, hash_password(password), role, now_iso()),
        )
    print(f"Готово: сотрудник «{login}» ({role}) сохранён.")


if __name__ == "__main__":
    main()
