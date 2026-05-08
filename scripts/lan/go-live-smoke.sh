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

function pass() {
  echo "[PASS] $1"
}

function warn() {
  echo "[WARN] $1"
}

function fail() {
  echo "[FAIL] $1"
}

function require_launch_running() {
  local label="$1"
  local human="$2"
  local state
  state=$(launch_state "$label")
  if [[ "$state" == "running" ]]; then
    pass "$human launch agent is running"
  else
    fail "$human launch agent is not running (state: $state)"
    return 1
  fi
}

function require_port() {
  local port="$1"
  local label="$2"
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    pass "$label is listening on port $port"
  else
    fail "$label is not listening on port $port"
    return 1
  fi
}

function require_http_200() {
  local url="$1"
  local label="$2"
  local http_code=""
  http_code=$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)
  if [[ "$http_code" == "200" ]]; then
    pass "$label responded 200"
  else
    fail "$label responded $http_code"
    return 1
  fi
}

function require_health_online() {
  local payload=""
  payload=$(curl -s "http://127.0.0.1:4310/api/health" || true)
  if [[ -z "$payload" ]]; then
    fail "API health endpoint did not respond"
    return 1
  fi

  if [[ "$payload" == *'"ok":true'* && "$payload" == *'"api":{"ok":true,"status":"ONLINE"}'* && "$payload" == *'"database":{"ok":true,"status":"ONLINE"}'* ]]; then
    pass "API and database health are ONLINE"
  else
    fail "Health endpoint responded but not in ONLINE state: $payload"
    return 1
  fi
}

function check_latest_backup_snapshot() {
  local backup_dir="$BMP_PROJECT_ROOT/apps/api/tmp/platform-backups"
  if [[ ! -d "$backup_dir" ]]; then
    warn "Backup directory does not exist yet: $backup_dir"
    return 0
  fi

  local latest_meta=""
  latest_meta=$(find "$backup_dir" -type f -name '*.meta.json' -print 2>/dev/null | sort | tail -1 || true)
  if [[ -n "$latest_meta" ]]; then
    pass "Latest backup snapshot found: $latest_meta"
  else
    warn "No backup snapshot meta file found in $backup_dir"
  fi
}

export_lan_runtime_env

failures=0

echo "Go-Live Smoke Check"
echo "LAN IP: $BMP_LAN_IP"
echo

require_launch_running com.bmp.api.lan "API" || ((failures+=1))
require_launch_running com.bmp.web.lan "Web" || ((failures+=1))
require_port 4310 "API" || ((failures+=1))
require_port 5173 "Web" || ((failures+=1))
require_health_online || ((failures+=1))
require_http_200 "http://127.0.0.1:5173/login" "Login page" || ((failures+=1))
require_http_200 "http://127.0.0.1:5173/reports" "Reports route" || ((failures+=1))
require_http_200 "http://127.0.0.1:5173/services" "Services route" || ((failures+=1))
require_http_200 "http://127.0.0.1:5173/finance" "Finance route" || ((failures+=1))
check_latest_backup_snapshot

echo
if (( failures > 0 )); then
  echo "Go-live smoke result: FAIL ($failures blocking issue(s))"
  exit 1
fi

echo "Go-live smoke result: PASS"
