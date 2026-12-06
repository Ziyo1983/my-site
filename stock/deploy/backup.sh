#!/usr/bin/env bash
# Копия данных: согласованный снимок базы + фото. Хранит последние 14 копий.
set -euo pipefail
DATA_DIR="${DATA_DIR:-/var/lib/stock}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/stock}"
KEEP="${KEEP:-14}"
STAMP="$(date +%F)"
TMP="$(mktemp -d "$BACKUP_DIR/.tmp.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
# VACUUM INTO делает целостную копию базы, даже если приложение сейчас работает
DB="$DATA_DIR/stock.db" OUT="$TMP/stock.db" node -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.DB);
db.exec(\"VACUUM INTO '\" + process.env.OUT.replace(/'/g, \"''\") + \"'\");
db.close();" 2>/dev/null
[ -d "$DATA_DIR/photos" ] && cp -r "$DATA_DIR/photos" "$TMP/photos"
tar czf "$BACKUP_DIR/stock-$STAMP.tar.gz" -C "$TMP" .
ls -1t "$BACKUP_DIR"/stock-*.tar.gz | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "$(date -Is) копия: $BACKUP_DIR/stock-$STAMP.tar.gz"
