#!/usr/bin/env bash
# Ilovani yangilash: avval baza nusxasi, keyin yangi kod, keyin qayta ishga tushirish.
#   sudo bash /opt/tint/tint/deploy/update.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root sifatida ishga tushiring (sudo)."; exit 1; }
APP_DIR=/opt/tint
BRANCH="$(git -C "$APP_DIR" rev-parse --abbrev-ref HEAD)"
systemctl enable --now tint-backup.timer >/dev/null 2>&1 || true   # kunlik nusxa taymeri yoqilganiga ishonch hosil qilamiz
systemctl start tint-backup.service                       # yangilashdan oldin nusxa
git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
chown -R root:root "$APP_DIR"
systemctl restart tint.service
sleep 2
PORT="$(grep '^PORT=' /etc/tint.env | cut -d= -f2)"
curl -fsS "http://127.0.0.1:${PORT}/api/status" >/dev/null && echo "Yangilandi va ishlayapti." || { echo "Xato! Jurnal: journalctl -u tint -n 50 --no-pager"; exit 1; }
