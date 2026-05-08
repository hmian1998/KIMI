#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

function launch_state() {
  local label="$1"
  local status_line=""
  status_line=$(launchctl print "gui/$(id -u)/${label}" 2>/dev/null | awk -F'= ' '/state =/{print $2; exit}' || true)
  echo "${status_line:-not loaded}"
}

export_lan_runtime_env

echo "LAN IP: ${BMP_LAN_IP}"
echo "API agent: $(launch_state com.bmp.api.lan)"
echo "WEB agent: $(launch_state com.bmp.web.lan)"
echo "3S API agent: $(launch_state com.bmp.showroom-legacy.api.lan)"
echo "3S WEB agent: $(launch_state com.bmp.showroom-legacy.web.lan)"
echo
echo "Ports:"
lsof -nP -iTCP:4310 -sTCP:LISTEN || true
lsof -nP -iTCP:5173 -sTCP:LISTEN || true
lsof -nP -iTCP:4305 -sTCP:LISTEN || true
lsof -nP -iTCP:5190 -sTCP:LISTEN || true
echo
echo "Health:"
curl -s "http://127.0.0.1:4310/api/health" || true
echo
echo "3S health through ERP web proxy:"
curl -s "http://127.0.0.1:5173/showroom-legacy-api/health" || true
echo
echo "Web:"
curl -I -s "http://127.0.0.1:5173/login" | head -5 || true
echo
echo "3S web through ERP web proxy:"
curl -I -s "http://127.0.0.1:5173/showroom-legacy/" | head -5 || true
