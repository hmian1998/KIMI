#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

cd "$BMP_PROJECT_ROOT"
export_lan_runtime_env
export VITE_API_URL="/showroom-legacy-api"
export VITE_SHOWROOM_LEGACY_BASE="/showroom-legacy/"
export VITE_SHOWROOM_LEGACY_API_PROXY_TARGET="http://127.0.0.1:4305"

ensure_showroom_legacy_web_build

echo "[lan] Starting private 3S web preview on 127.0.0.1:5190 behind /showroom-legacy/"
exec /usr/local/bin/npm run preview --prefix "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend" -- --host 127.0.0.1 --port 5190
