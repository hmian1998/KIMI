#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

cd "$BMP_PROJECT_ROOT"
export_lan_runtime_env
export HOST="127.0.0.1"
export PORT="4305"

ensure_showroom_legacy_api_build

echo "[lan] Starting private 3S API on ${HOST}:${PORT}"
cd "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend"
exec /usr/local/bin/node dist/server.js
