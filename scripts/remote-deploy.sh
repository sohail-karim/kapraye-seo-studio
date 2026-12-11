#!/usr/bin/env bash
# Runs on the Namecheap server after GitHub uploads a new build.
# Installs runtime packages, applies database migrations and restarts the Node.js app.
set -euo pipefail

: "${APP_DIR:?APP_DIR is not set}"
: "${NODEVENV:?NODEVENV is not set}"

cd "$APP_DIR"

if [ ! -f .env ]; then
  echo "Missing $APP_DIR/.env. Create it from .env.example before the first deploy." >&2
  exit 1
fi

# The virtual environment cPanel made for this app (shown on the Setup Node.js App page).
# CloudLinux's activate script reads unset variables, so relax "set -u" while loading it.
set +u
# shellcheck disable=SC1091
source "$NODEVENV/bin/activate"
set -u
echo "Node $(node -v), npm $(npm -v)"

# Only reinstall packages when package-lock.json changed since the last deploy.
LOCK_HASH="$(sha256sum package-lock.json | cut -d' ' -f1)"
if [ ! -f .deploy-lock-hash ] || [ "$(cat .deploy-lock-hash)" != "$LOCK_HASH" ]; then
  echo "Installing packages..."
  npm install --omit=dev --no-audit --no-fund
  echo "$LOCK_HASH" > .deploy-lock-hash
else
  echo "Packages unchanged."
fi

# Prisma reads DATABASE_URL from .env in this folder by itself.
npx prisma generate
npx prisma migrate deploy

# Restart the app (Passenger picks up tmp/restart.txt; the selector command is used when available).
mkdir -p tmp
touch tmp/restart.txt
if command -v cloudlinux-selector >/dev/null 2>&1; then
  cloudlinux-selector restart --json --interpreter nodejs --app-root "${APP_DIR#"$HOME"/}" >/dev/null 2>&1 || true
fi

echo "Deployed at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
