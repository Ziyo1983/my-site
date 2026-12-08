"""Запуск одной командой:  python start.py

При первом запуске сам подготовит всё нужное: окружение, пакеты, файл .env (с секретным ключом),
логин владельца для входа в панель. Потом запустит программу. Секреты вводятся скрытно и сохраняются
только в файле .env на вашем компьютере (в репозиторий он не попадает).

Параметры:  --no-run  только подготовить, не запускать;  --port 8000  другой порт.
"""
import getpass
import secrets
import subprocess
import sys
import venv
from pathlib import Path

HERE = Path(__file__).resolve().parent
VENV = HERE / ".venv"
PY = VENV / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
ENV = HERE / ".env"


def say(text: str) -> None:
    print(f"\n{text}")


def read_env() -> dict[str, str]:
    values = {}
    if ENV.exists():
        for line in ENV.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, _, value = line.partition("=")
                values[key.strip()] = value.strip()
    return values


def set_env(key: str, value: str) -> None:
    """Записывает KEY=value в .env (заменяет строку, если она уже есть)."""
    lines = ENV.read_text(encoding="utf-8").splitlines() if ENV.exists() else []
    for i, line in enumerate(lines):
        if line.split("=", 1)[0].strip() == key and not line.lstrip().startswith("#"):
            lines[i] = f"{key}={value}"
            break
    else:
        lines.append(f"{key}={value}")
    ENV.write_text("\n".join(lines) + "\n", encoding="utf-8")


def step_python() -> None:
    if sys.version_info < (3, 11):
        sys.exit("Нужен Python 3.11 или новее. Скачайте его с python.org и запустите снова.")


def step_packages() -> None:
    if not PY.exists():
        say("Готовлю окружение (один раз)…")
        venv.create(VENV, with_pip=True)
    say("Проверяю и ставлю нужные пакеты…")
    subprocess.run([str(PY), "-m", "pip", "install", "-q", "-r", str(HERE / "requirements.txt")], check=True)


def step_env() -> None:
    first_time = not ENV.exists()
    if first_time:
        ENV.write_text((HERE / ".env.example").read_text(encoding="utf-8"), encoding="utf-8")
        say("Создал файл .env.")
    env = read_env()
    if not env.get("SECRET_KEY"):
        set_env("SECRET_KEY", secrets.token_urlsafe(48))
        say("Создал секретный ключ для защиты входа.")
    if first_time:      # вопросы только при первом запуске; позже всё меняется прямо в файле .env
        say("Токен Telegram-бота нужен, чтобы клиенты писали боту. Его выдаёт @BotFather (команда /newbot).\n"
            "Ввод не виден на экране. Можно нажать Enter и пропустить: тогда заработает только панель.")
        token = getpass.getpass("Токен бота: ").strip()
        if token:
            set_env("BOT_TOKEN", token)
    if first_time:
        zone = input("\nВаш часовой пояс (Enter = Asia/Tashkent): ").strip() or "Asia/Tashkent"
        set_env("TIMEZONE", zone)


def staff_count() -> int:
    code = ("from app.db import connect, init_db\n"
            "init_db()\n"
            "with connect() as conn:\n"
            "    print(conn.execute('SELECT COUNT(*) FROM staff').fetchone()[0])")
    out = subprocess.run([str(PY), "-c", code], cwd=HERE, capture_output=True, text=True, check=True)
    return int(out.stdout.strip().splitlines()[-1])


def step_owner() -> None:
    if staff_count():
        return
    say("Нужен логин для входа в панель. Он будет с ролью «владелец» (видит всё).\n"
        "Остальных сотрудников можно добавить позже командой create_staff.py.")
    login = ""
    while not login:
        login = input("Придумайте логин (латиницей, например owner): ").strip()
    subprocess.run([str(PY), "create_staff.py", login, "owner"], cwd=HERE, check=True)


def main() -> None:
    port = sys.argv[sys.argv.index("--port") + 1] if "--port" in sys.argv else "8000"
    step_python()
    step_packages()
    step_env()
    step_owner()
    if "--no-run" in sys.argv:
        say("Всё готово. Запуск: python start.py")
        return
    say(f"Запускаю. Откройте в браузере http://localhost:{port} и войдите. Остановить: Ctrl+C.")
    try:
        subprocess.run([str(PY), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", port], cwd=HERE)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        sys.exit(f"\nШаг не удался (команда завершилась с ошибкой {exc.returncode}). Прочитайте сообщение выше "
                 "и запустите python start.py снова: уже сделанное повторяться не будет.")
    except (EOFError, KeyboardInterrupt):
        sys.exit("\nОстановлено. Запустите python start.py снова, когда будете готовы.")
