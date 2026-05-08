#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

cd "$BMP_PROJECT_ROOT"
export_lan_runtime_env
export VITE_SHOWROOM_LEGACY_URL="/showroom-legacy/"
export VITE_SHOWROOM_LEGACY_PATH="/showroom-legacy"
export VITE_SHOWROOM_LEGACY_API_PATH="/showroom-legacy-api"
export VITE_SHOWROOM_LEGACY_PROXY_TARGET="http://127.0.0.1:5190"
export VITE_SHOWROOM_LEGACY_API_PROXY_TARGET="http://127.0.0.1:4305"

ensure_web_build

echo "[lan] Starting web preview on 0.0.0.0:5173 for ${BMP_LAN_IP}"
exec /usr/local/bin/npm run preview --workspace @bmp/web -- --host 0.0.0.0 --port 5173
