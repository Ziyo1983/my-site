#!/usr/bin/env bash
# Установка и обновление на сервере Ubuntu 22.04/24.04 одной командой, от имени root:
#   sudo bash deploy/install.sh ваш-домен.example
# Запускать из папки healthy-meals (в ней лежит папка deploy). Повторный запуск = обновление программы:
# код заменяется, а .env, база данных и пароли остаются нетронутыми.
set -euo pipefail

DOMAIN="${1:-}"
APP_DIR=/opt/healthy-meals
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

[ "$(id -u)" = 0 ] || { echo "Запустите от root: sudo bash deploy/install.sh ваш-домен.example"; exit 1; }
[ -n "$DOMAIN" ] || { echo "Укажите домен: sudo bash deploy/install.sh ваш-домен.example"; exit 1; }
[ -f "$SRC_DIR/app/main.py" ] || { echo "Запускайте из папки healthy-meals."; exit 1; }
case "$DOMAIN" in *[!A-Za-z0-9.-]*|"") echo "Домен выглядит неверно: $DOMAIN"; exit 1;; esac

# Если на этом сервере уже работает другой сайт на портах 80/443, не ломаем его
BUSY=$(ss -ltnpH 2>/dev/null | awk '$4 ~ /:(80|443)$/ {print $0}' | grep -v '"caddy"' || true)
if [ -n "$BUSY" ] && ! systemctl is-active --quiet healthy-meals; then
  echo "На портах 80/443 уже работает другая программа (не Caddy):"
  echo "$BUSY"
  echo "Чтобы не сломать её, установка остановлена. Используйте отдельный сервер или напишите, как настроить рядом."
  exit 1
fi

echo "== 1/6 Системные пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 python3-venv python3-pip rsync curl gpg debian-keyring debian-archive-keyring apt-transport-https
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq
  apt-get install -y -qq caddy
fi

echo "== 2/6 Программа в $APP_DIR"
id meals >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin meals
mkdir -p "$APP_DIR/data"
rsync -a --delete --exclude '.env' --exclude 'data' --exclude '.venv' --exclude '.git' --exclude '__pycache__' \
  --exclude '.pytest_cache' --exclude 'tests' "$SRC_DIR/" "$APP_DIR/"
[ -d "$APP_DIR/.venv" ] || python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install -q -r "$APP_DIR/requirements.txt"

echo "== 3/6 Настройки (.env)"
FIRST_TIME=0
if [ ! -f "$APP_DIR/.env" ]; then
  FIRST_TIME=1
  cp "$APP_DIR/.env.example" "$APP_DIR/.env"
  python3 - "$APP_DIR/.env" <<'PY'
import secrets, sys
path = sys.argv[1]
lines = open(path, encoding="utf-8").read().splitlines()
values = {"SECRET_KEY": secrets.token_urlsafe(48), "COOKIE_SECURE": "1", "TIMEZONE": "Asia/Tashkent"}
out = []
for line in lines:
    key = line.split("=", 1)[0].strip()
    out.append(f"{key}={values[key]}" if key in values and not line.lstrip().startswith("#") else line)
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY
  if [ -t 0 ]; then
    echo "Токен Telegram-бота (от @BotFather). Ввод не виден. Enter = пропустить, впишете позже в $APP_DIR/.env"
    read -rsp "Токен бота: " BOT_TOKEN_VALUE; echo
    if [ -n "$BOT_TOKEN_VALUE" ]; then
      python3 - "$APP_DIR/.env" "$BOT_TOKEN_VALUE" <<'PY'
import sys
path, token = sys.argv[1], sys.argv[2]
lines = open(path, encoding="utf-8").read().splitlines()
lines = [f"BOT_TOKEN={token}" if l.startswith("BOT_TOKEN=") else l for l in lines]
open(path, "w", encoding="utf-8").write("\n".join(lines) + "\n")
PY
    fi
  fi
fi
chown -R meals:meals "$APP_DIR"
chmod 600 "$APP_DIR/.env"

echo "== 4/6 Логин владельца"
STAFF=$(sudo -u meals "$APP_DIR/.venv/bin/python" -c "
import os; os.chdir('$APP_DIR')
from app.db import connect, init_db
init_db()
with connect() as c: print(c.execute('SELECT COUNT(*) FROM staff').fetchone()[0])")
if [ "$STAFF" = 0 ]; then
  if [ -t 0 ]; then
    read -rp "Придумайте логин владельца (латиницей, например owner): " OWNER
    (cd "$APP_DIR" && sudo -u meals .venv/bin/python create_staff.py "$OWNER" owner)
  else
    echo "Логинов ещё нет. Создайте: cd $APP_DIR && sudo -u meals .venv/bin/python create_staff.py owner owner"
  fi
fi

echo "== 5/6 Служба, https и резервные копии"
cp "$APP_DIR/deploy/healthy-meals.service" /etc/systemd/system/healthy-meals.service
# Caddy: наш сайт лежит в отдельном файле, общий Caddyfile не перезаписываем (на сервере могут быть другие сайты)
mkdir -p /etc/caddy/sites
cat > /etc/caddy/sites/healthy-meals.caddy <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:8000
}
CADDY
if [ ! -f /etc/caddy/Caddyfile ] || grep -q 'root \* /usr/share/caddy' /etc/caddy/Caddyfile; then
  echo 'import /etc/caddy/sites/*.caddy' > /etc/caddy/Caddyfile          # чистая установка Caddy: стандартная заглушка не нужна
elif ! grep -q 'import /etc/caddy/sites/' /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-$(date +%Y%m%d%H%M)"
  printf '\nimport /etc/caddy/sites/*.caddy\n' >> /etc/caddy/Caddyfile      # у вас уже есть сайты: просто подключаем наш
fi
caddy validate --config /etc/caddy/Caddyfile >/dev/null || { echo "Caddy не принял настройки. Исходный файл сохранён рядом с суффиксом .bak-*"; exit 1; }
cat > /etc/cron.d/healthy-meals <<CRON
# Ежедневная копия базы данных в $APP_DIR/data/backups (хранятся 14 дней)
30 3 * * * meals $APP_DIR/.venv/bin/python $APP_DIR/deploy/backup.py >> $APP_DIR/data/backup.log 2>&1
CRON
systemctl daemon-reload
systemctl enable --now healthy-meals
systemctl restart healthy-meals
systemctl enable caddy >/dev/null 2>&1 || true
systemctl reload caddy 2>/dev/null || systemctl restart caddy

echo "== 6/6 Проверка"
sleep 4
systemctl is-active --quiet healthy-meals && echo "Программа работает." || { echo "Программа не запустилась. Смотрите: journalctl -u healthy-meals -n 50"; exit 1; }
echo
echo "Готово. Панель: https://$DOMAIN  (сертификат появится в течение минуты, если домен уже указывает на этот сервер)"
[ "$FIRST_TIME" = 1 ] && echo "Остальные настройки (ключ ИИ, чаты уведомлений, оплата): nano $APP_DIR/.env, затем: systemctl restart healthy-meals"
echo "Логи: journalctl -u healthy-meals -f      Копия вручную: sudo -u meals $APP_DIR/.venv/bin/python $APP_DIR/deploy/backup.py"
