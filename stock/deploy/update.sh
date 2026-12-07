#!/usr/bin/env bash
# Обновление приложения до последней версии ветки. Запускать от root:  bash /opt/stock-app/stock/deploy/update.sh
set -euo pipefail
APP_DIR=/opt/stock-app
BRANCH="${BRANCH:-$(git -C "$APP_DIR" rev-parse --abbrev-ref HEAD)}"
git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
echo "==> Зависимости (npm)"
(cd "$APP_DIR/stock" && npm ci --omit=dev --no-audit --no-fund)
systemctl restart stock
sleep 1
systemctl is-active --quiet stock && echo "Обновлено, служба работает." || { echo "Ошибка: journalctl -u stock -n 50"; exit 1; }
