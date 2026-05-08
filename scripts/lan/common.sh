#!/bin/zsh
set -euo pipefail

export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

readonly BMP_PROJECT_ROOT="/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform"

function newest_mtime() {
  local newest=0
  local target_path

  for target_path in "$@"; do
    if [[ -d "$target_path" ]]; then
      local candidate=""
      candidate=$(find "$target_path" -type f -print0 2>/dev/null | xargs -0 stat -f '%m' 2>/dev/null | sort -nr | head -1 || true)
      if [[ -n "$candidate" ]] && (( candidate > newest )); then
        newest=$candidate
      fi
    elif [[ -f "$target_path" ]]; then
      local candidate=0
      candidate=$(stat -f '%m' "$target_path")
      if (( candidate > newest )); then
        newest=$candidate
      fi
    fi
  done

  echo "$newest"
}

function detect_primary_lan_ip() {
  local default_interface=""
  default_interface=$(route get default 2>/dev/null | awk '/interface:/{print $2; exit}' || true)

  if [[ -n "$default_interface" ]]; then
    local interface_ip=""
    interface_ip=$(ipconfig getifaddr "$default_interface" 2>/dev/null || true)
    if [[ -n "$interface_ip" ]]; then
      echo "$interface_ip"
      return
    fi
  fi

  local fallback_ip=""
  fallback_ip=$(ifconfig | awk '/inet / && $2 != "127.0.0.1" { print $2; exit }' || true)
  if [[ -n "$fallback_ip" ]]; then
    echo "$fallback_ip"
    return
  fi

  echo "127.0.0.1"
}

function export_lan_runtime_env() {
  local lan_ip="${1:-$(detect_primary_lan_ip)}"
  export BMP_LAN_IP="$lan_ip"
  export NODE_ENV="production"
  export APP_MODE="local"
  export HOST="0.0.0.0"
  export CLIENT_URL="http://${lan_ip}:5173,http://127.0.0.1:5173,http://localhost:5173"
  export ONLINE_STORE_URL="http://${lan_ip}:5173/store"
}

function ensure_api_build() {
  local output="$BMP_PROJECT_ROOT/apps/api/dist/server.js"
  local source_mtime=0
  local output_mtime=0

  source_mtime=$(newest_mtime \
    "$BMP_PROJECT_ROOT/apps/api/src" \
    "$BMP_PROJECT_ROOT/apps/api/prisma" \
    "$BMP_PROJECT_ROOT/apps/api/package.json" \
    "$BMP_PROJECT_ROOT/apps/api/tsconfig.build.json" \
    "$BMP_PROJECT_ROOT/package-lock.json")

  if [[ -f "$output" ]]; then
    output_mtime=$(stat -f '%m' "$output")
  fi

  if (( output_mtime < source_mtime )); then
    echo "[lan] API build is missing or stale. Rebuilding @bmp/api..."
    (cd "$BMP_PROJECT_ROOT" && /usr/local/bin/npm run build --workspace @bmp/api)
  fi
}

function ensure_web_build() {
  local output="$BMP_PROJECT_ROOT/apps/web/dist/index.html"
  local source_mtime=0
  local output_mtime=0

  source_mtime=$(newest_mtime \
    "$BMP_PROJECT_ROOT/apps/web/src" \
    "$BMP_PROJECT_ROOT/apps/web/scripts" \
    "$BMP_PROJECT_ROOT/apps/web/package.json" \
    "$BMP_PROJECT_ROOT/apps/web/tsconfig.json" \
    "$BMP_PROJECT_ROOT/apps/web/tsconfig.app.json" \
    "$BMP_PROJECT_ROOT/apps/web/vite.config.ts" \
    "$BMP_PROJECT_ROOT/package-lock.json")

  if [[ -f "$output" ]]; then
    output_mtime=$(stat -f '%m' "$output")
  fi

  if (( output_mtime < source_mtime )); then
    echo "[lan] Web build is missing or stale. Rebuilding @bmp/web..."
    (cd "$BMP_PROJECT_ROOT" && /usr/local/bin/npm run build --workspace @bmp/web)
  fi
}

function ensure_showroom_legacy_api_build() {
  local output="$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/dist/server.js"
  local source_mtime=0
  local output_mtime=0

  source_mtime=$(newest_mtime \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/src" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/prisma" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/package.json" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/tsconfig.json" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend/package-lock.json")

  if [[ -f "$output" ]]; then
    output_mtime=$(stat -f '%m' "$output")
  fi

  if (( output_mtime < source_mtime )); then
    echo "[lan] 3S API build is missing or stale. Rebuilding showroom legacy backend..."
    (cd "$BMP_PROJECT_ROOT/apps/showroom-legacy/backend" && /usr/local/bin/npm run build)
  fi
}

function ensure_showroom_legacy_web_build() {
  local output="$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/dist/index.html"
  local source_mtime=0
  local output_mtime=0

  source_mtime=$(newest_mtime \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/src" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/public" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/index.html" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/package.json" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/tsconfig.json" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/tsconfig.app.json" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/vite.config.ts" \
    "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend/package-lock.json")

  if [[ -f "$output" ]]; then
    output_mtime=$(stat -f '%m' "$output")
  fi

  if (( output_mtime < source_mtime )); then
    echo "[lan] 3S web build is missing or stale. Rebuilding showroom legacy frontend..."
    (
      cd "$BMP_PROJECT_ROOT/apps/showroom-legacy/frontend"
      VITE_API_URL="/showroom-legacy-api" \
      VITE_SHOWROOM_LEGACY_BASE="/showroom-legacy/" \
      /usr/local/bin/npm run build
    )
  fi
}
