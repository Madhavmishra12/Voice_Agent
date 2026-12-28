#!/usr/bin/env bash
# Starts the local WhatsApp Web (QR) bridge with settings from api/.env.
set -e
BASE_DIR="$(cd "$(dirname "$(dirname "${BASH_SOURCE[0]}")")" && pwd)"
cd "$BASE_DIR/whatsapp-bridge"
if [[ ! -d node_modules ]]; then
  echo "WhatsApp bridge: run 'npm install' in whatsapp-bridge/ first." >&2
  sleep 60
  exit 1
fi
set -a
# shellcheck disable=SC1091
source "$BASE_DIR/api/.env"
set +a
if [[ -z "${WHATSAPP_BRIDGE_TOKEN:-}" ]]; then
  echo "WhatsApp bridge disabled: WHATSAPP_BRIDGE_TOKEN is not set in api/.env." >&2
  sleep 300
  exit 0
fi
exec node index.mjs
