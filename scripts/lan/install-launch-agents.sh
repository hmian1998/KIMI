#!/bin/zsh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
LAN_RUNTIME_DIR="$HOME/.bmp-lan"
API_TARGET="$LAUNCH_AGENTS_DIR/com.bmp.api.lan.plist"
WEB_TARGET="$LAUNCH_AGENTS_DIR/com.bmp.web.lan.plist"
SHOWROOM_API_TARGET="$LAUNCH_AGENTS_DIR/com.bmp.showroom-legacy.api.lan.plist"
SHOWROOM_WEB_TARGET="$LAUNCH_AGENTS_DIR/com.bmp.showroom-legacy.web.lan.plist"
GUI_DOMAIN="gui/$(id -u)"

mkdir -p "$LAUNCH_AGENTS_DIR"
mkdir -p "$LAN_RUNTIME_DIR"

cp "$SCRIPT_DIR/common.sh" "$LAN_RUNTIME_DIR/common.sh"
cp "$SCRIPT_DIR/run-api-lan.sh" "$LAN_RUNTIME_DIR/run-api-lan.sh"
cp "$SCRIPT_DIR/run-web-lan.sh" "$LAN_RUNTIME_DIR/run-web-lan.sh"
cp "$SCRIPT_DIR/run-showroom-legacy-api-lan.sh" "$LAN_RUNTIME_DIR/run-showroom-legacy-api-lan.sh"
cp "$SCRIPT_DIR/run-showroom-legacy-web-lan.sh" "$LAN_RUNTIME_DIR/run-showroom-legacy-web-lan.sh"
cp "$SCRIPT_DIR/status-lan.sh" "$LAN_RUNTIME_DIR/status-lan.sh"
chmod +x \
  "$LAN_RUNTIME_DIR/common.sh" \
  "$LAN_RUNTIME_DIR/run-api-lan.sh" \
  "$LAN_RUNTIME_DIR/run-web-lan.sh" \
  "$LAN_RUNTIME_DIR/run-showroom-legacy-api-lan.sh" \
  "$LAN_RUNTIME_DIR/run-showroom-legacy-web-lan.sh" \
  "$LAN_RUNTIME_DIR/status-lan.sh"

cp "$SCRIPT_DIR/com.bmp.api.lan.plist" "$API_TARGET"
cp "$SCRIPT_DIR/com.bmp.web.lan.plist" "$WEB_TARGET"
cp "$SCRIPT_DIR/com.bmp.showroom-legacy.api.lan.plist" "$SHOWROOM_API_TARGET"
cp "$SCRIPT_DIR/com.bmp.showroom-legacy.web.lan.plist" "$SHOWROOM_WEB_TARGET"

launchctl bootout "$GUI_DOMAIN" "$API_TARGET" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN" "$WEB_TARGET" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN" "$SHOWROOM_API_TARGET" 2>/dev/null || true
launchctl bootout "$GUI_DOMAIN" "$SHOWROOM_WEB_TARGET" 2>/dev/null || true

launchctl bootstrap "$GUI_DOMAIN" "$API_TARGET"
launchctl bootstrap "$GUI_DOMAIN" "$WEB_TARGET"
launchctl bootstrap "$GUI_DOMAIN" "$SHOWROOM_API_TARGET"
launchctl bootstrap "$GUI_DOMAIN" "$SHOWROOM_WEB_TARGET"

launchctl kickstart -k "$GUI_DOMAIN/com.bmp.api.lan"
launchctl kickstart -k "$GUI_DOMAIN/com.bmp.web.lan"
launchctl kickstart -k "$GUI_DOMAIN/com.bmp.showroom-legacy.api.lan"
launchctl kickstart -k "$GUI_DOMAIN/com.bmp.showroom-legacy.web.lan"

echo "Installed and restarted BMP LAN agents, including the integrated 3S showroom services"
