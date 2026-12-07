#!/usr/bin/env bash
# Установка «Склада» на чистый VPS с Ubuntu 22.04/24.04. Запускать от root.
#   DOMAIN=sklad.example.com bash setup.sh
# Повторный запуск безопасен: обновит код и конфигурацию, данные не тронет.
set -euo pipefail

DOMAIN="${DOMAIN:?Укажите домен: DOMAIN=sklad.example.com bash setup.sh}"
REPO="${REPO:-https://github.com/Ziyo1983/my-site.git}"
BRANCH="${BRANCH:-claude/blissful-heisenberg-di736s}"
APP_DIR=/opt/stock-app
DATA_DIR=/var/lib/stock
BACKUP_DIR=/var/backups/stock

[ "$(id -u)" -eq 0 ] || { echo "Запустите от root (sudo -i)"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "==> Пакеты"
apt-get update -y
apt-get install -y curl git ufw gnupg debian-keyring debian-archive-keyring apt-transport-https ca-certificates

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  echo "==> Caddy (автоматический HTTPS)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Пользователь и папки"
id stock >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin stock
mkdir -p "$DATA_DIR" "$BACKUP_DIR"
chown stock:stock "$DATA_DIR" "$BACKUP_DIR"
chmod 700 "$DATA_DIR" "$BACKUP_DIR"

echo "==> Код приложения ($BRANCH)"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
[ -f "$APP_DIR/stock/server.js" ] || { echo "В ветке $BRANCH нет stock/server.js"; exit 1; }
chmod +x "$APP_DIR/stock/deploy/"*.sh

echo "==> Зависимости (npm)"
(cd "$APP_DIR/stock" && npm ci --omit=dev --no-audit --no-fund)

echo "==> Служба stock (systemd)"
cat > /etc/systemd/system/stock.service <<UNIT
[Unit]
Description=Sklad (stock app)
After=network.target

[Service]
User=stock
WorkingDirectory=$APP_DIR/stock
Environment=PORT=3000 HOST=127.0.0.1 DATA_DIR=$DATA_DIR TRUST_PROXY=1 NODE_ENV=production
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA_DIR

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable stock >/dev/null
systemctl restart stock

echo "==> Caddy для $DOMAIN"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:3000
}
CADDY
systemctl enable caddy >/dev/null
systemctl reload caddy || systemctl restart caddy

echo "==> Файрвол (SSH, 80, 443)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

echo "==> Ночная копия данных (03:15)"
cat > /etc/cron.d/stock-backup <<CRON
15 3 * * * stock $APP_DIR/stock/deploy/backup.sh >> $BACKUP_DIR/backup.log 2>&1
CRON
chmod 644 /etc/cron.d/stock-backup

sleep 2
systemctl is-active --quiet stock && echo "Служба работает." || { echo "Служба не запустилась: journalctl -u stock -n 50"; exit 1; }
echo
echo "Готово. Откройте https://$DOMAIN"
echo "Если сайт не открывается: проверьте, что DNS-запись домена указывает на IP этого сервера (подождите до 30 минут)."
