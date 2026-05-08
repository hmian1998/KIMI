#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

cd "$BMP_PROJECT_ROOT"
export_lan_runtime_env
export PORT="4310"

ensure_api_build

echo "[lan] Starting compiled API on ${HOST}:${PORT} for ${BMP_LAN_IP}"
cd "$BMP_PROJECT_ROOT/apps/api"
exec /usr/local/bin/node dist/server.js
