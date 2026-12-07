#!/usr/bin/env bash
# Reboot Tint — serverga bir buyruq bilan o'rnatish (toza Ubuntu 22.04 / 24.04, root sifatida).
# Ishlatish:  bash setup.sh sizning.domen.uz
# Qayta ishga tushirsa ham xavfsiz (mavjud ma'lumot va O'rnatish kodi o'chmaydi).
set -euo pipefail

DOMAIN="${1:-}"
REPO="${REPO:-https://github.com/Ziyo1983/my-site.git}"
BRANCH="${BRANCH:-claude/tinting-accounting-app-ybwjs3}"
APP_DIR=/opt/tint
DATA_DIR=/var/lib/tint
ENV_FILE=/etc/tint.env

[ "$(id -u)" = 0 ] || { echo "Xato: root sifatida ishga tushiring (sudo -i)."; exit 1; }
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { echo "Foydalanish: bash setup.sh sizning.domen.uz   (kichik harflarda, http:// siz)"; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || [ "${ID:-}" = debian ] || { echo "Faqat Ubuntu/Debian qo'llab-quvvatlanadi (sizda: ${ID:-?})."; exit 1; }

echo "==> 1/7  Tizim paketlari"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg ufw fail2ban unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https

echo "==> 2/7  Node.js 22"
need_node=1
if command -v node >/dev/null 2>&1; then
  v="$(node -p 'process.versions.node')"
  if [ "$(printf '%s\n22.13.0\n' "$v" | sort -V | head -1)" = "22.13.0" ]; then need_node=0; fi
fi
if [ "$need_node" = 1 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -p '"Node " + process.versions.node'

echo "==> 3/7  Caddy (avtomatik HTTPS)"
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> 4/7  Ilova kodi"
id tint >/dev/null 2>&1 || useradd --system --home-dir "$APP_DIR" --shell /usr/sbin/nologin tint
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$APP_DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  rm -rf "$APP_DIR"
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
chown -R root:root "$APP_DIR"            # kodni ilovaning o'zi o'zgartira olmaydi
mkdir -p "$DATA_DIR"; chown -R tint:tint "$DATA_DIR"; chmod 750 "$DATA_DIR"

echo "==> 5/7  Sozlamalar va O'rnatish kodi"
# Port: avval o'rnatilgan bo'lsa o'sha; aks holda birinchi BO'SH port (3100 dan) — boshqa ilovalarga (masalan, 3000) tegmaymiz
if [ -f "$ENV_FILE" ] && grep -q '^PORT=' "$ENV_FILE"; then
  PORT="$(grep '^PORT=' "$ENV_FILE" | cut -d= -f2)"
else
  PORT=3100
  while ss -tln | awk '{print $4}' | grep -qE "[:.]${PORT}$"; do PORT=$((PORT+1)); done
fi
if [ ! -f "$ENV_FILE" ]; then
  code="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 16)"
  umask 077
  cat > "$ENV_FILE" <<ENV
PORT=$PORT
HOST=127.0.0.1
TRUST_PROXY=1
DATA_DIR=$DATA_DIR
SETUP_CODE=$code
ENV
fi
chmod 600 "$ENV_FILE"
SETUP_CODE_SHOWN="$(grep '^SETUP_CODE=' "$ENV_FILE" | cut -d= -f2)"

echo "==> 6/7  Avtozapusk (systemd) va kunlik zaxira nusxa"
cat > /etc/systemd/system/tint.service <<UNIT
[Unit]
Description=Reboot Tint
After=network-online.target
Wants=network-online.target

[Service]
User=tint
Group=tint
WorkingDirectory=$APP_DIR/tint
EnvironmentFile=$ENV_FILE
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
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

cat > /etc/systemd/system/tint-backup.service <<UNIT
[Unit]
Description=Reboot Tint: baza nusxasi

[Service]
Type=oneshot
User=tint
Group=tint
WorkingDirectory=$APP_DIR/tint
Environment=DATA_DIR=$DATA_DIR
Environment=KEEP_DAYS=30
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning backup.js
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DATA_DIR
UNIT

cat > /etc/systemd/system/tint-backup.timer <<UNIT
[Unit]
Description=Reboot Tint: kunlik nusxa

[Timer]
OnCalendar=*-*-* 03:30:00
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# Caddy: mavjud sozlamalarni (boshqa saytlar, masalan ombor) O'CHIRMAYMIZ. O'zimizning blokni alohida faylga yozamiz.
umask 022                                # Caddy (alohida foydalanuvchi) fayllarni o'qiy olishi kerak
mkdir -p /etc/caddy/conf.d
chmod 755 /etc/caddy/conf.d
[ -f /etc/caddy/Caddyfile ] || touch /etc/caddy/Caddyfile
if ! grep -qE '^\s*import\s+/etc/caddy/conf\.d/' /etc/caddy/Caddyfile; then
  cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak-tint-$(date +%s)"
  printf '\n# Reboot Tint (setup.sh qo'\''shdi)\nimport /etc/caddy/conf.d/*.caddy\n' >> /etc/caddy/Caddyfile
fi
cat > /etc/caddy/conf.d/tint.caddy <<CADDY
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:$PORT
	header Strict-Transport-Security "max-age=31536000"
}
CADDY
chmod 644 /etc/caddy/conf.d/tint.caddy
if ! caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  echo "Xato: Caddy sozlamasi o'tmadi. Tekshiring: caddy validate --config /etc/caddy/Caddyfile"
  rm -f /etc/caddy/conf.d/tint.caddy
  exit 1
fi

systemctl daemon-reload
systemctl enable --now tint.service tint-backup.timer
systemctl restart tint.service
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

echo "==> 7/7  Xavfsizlik (otashqin devor, brute-force himoyasi, avto-yangilanish)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
systemctl enable --now fail2ban >/dev/null 2>&1 || true
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

sleep 2
if curl -fsS http://127.0.0.1:$PORT/api/status >/dev/null; then
  echo
  echo "================================================================"
  echo " TAYYOR. Ilova ishlayapti."
  echo
  echo "   Manzil:            https://$DOMAIN"
  echo "   O'rnatish kodi:    $SETUP_CODE_SHOWN"
  echo
  echo " Hoziroq manzilni oching va egasi hisobini yarating"
  echo " (kod faqat birinchi marta so'raladi). Kodni yozib qo'ying."
  echo " Agar sahifa ochilmasa: DNS (domen -> server IP) sozlanganini tekshiring,"
  echo " sertifikat bir-ikki daqiqada o'zi olinadi."
  echo "================================================================"
else
  echo "Xato: ilova javob bermadi. Jurnal:  journalctl -u tint -n 50 --no-pager"
  exit 1
fi
