# LAN Hosting

The platform is configured to run on LAN through user launch agents on macOS.
The launchers are now hardened to:

- rebuild API/Web automatically when the checked-in source is newer than the built output
- export a production-style LAN runtime with the current detected LAN IP
- keep the live client URLs aligned for printing, links, and CORS
- throttle restart loops through launchd instead of hammering the machine
- publish runnable launcher scripts into `~/.bmp-lan`, which avoids macOS background-access issues with `Documents`

## Access URLs

- App: `http://<current-lan-ip>:5173`
- API health: `http://<current-lan-ip>:4310/api/health`
- Local fallback: `http://127.0.0.1:5173`

Use the status helper to see the currently detected LAN IP:

```sh
/Users/hamzamushtaq/.bmp-lan/status-lan.sh
```

## Launch Agent Source

- `/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/com.bmp.api.lan.plist`
- `/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/com.bmp.web.lan.plist`

Install or refresh the user launch agents with:

```sh
/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/install-launch-agents.sh
```

## Installed Launch Agents

- `~/Library/LaunchAgents/com.bmp.api.lan.plist`
- `~/Library/LaunchAgents/com.bmp.web.lan.plist`
- `~/.bmp-lan/run-api-lan.sh`
- `~/.bmp-lan/run-web-lan.sh`
- `~/.bmp-lan/status-lan.sh`

## Runtime Mode

- API runs through:
  - `/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/run-api-lan.sh`
- Web runs through:
  - `/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/run-web-lan.sh`

The web client talks directly to the API on port `4310` when no explicit
`VITE_API_URL` is configured, which keeps LAN hosting working without a separate proxy.
The launcher scripts auto-detect the current LAN IP and export:

- `NODE_ENV=production`
- `APP_MODE=local`
- `HOST=0.0.0.0`
- `CLIENT_URL=http://<lan-ip>:5173,http://127.0.0.1:5173,http://localhost:5173`
- `ONLINE_STORE_URL=http://<lan-ip>:5173/store`

## Common Commands

Reload both services:

```sh
launchctl kickstart -k gui/$(id -u)/com.bmp.api.lan
launchctl kickstart -k gui/$(id -u)/com.bmp.web.lan
```

Unload both services:

```sh
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.bmp.api.lan.plist
launchctl bootout gui/$(id -u) ~/Library/LaunchAgents/com.bmp.web.lan.plist
```

Load both services:

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.bmp.api.lan.plist
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.bmp.web.lan.plist
```

LAN status check:

```sh
/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/status-lan.sh
```

Check live ports:

```sh
lsof -nP -iTCP:4310 -sTCP:LISTEN
lsof -nP -iTCP:5173 -sTCP:LISTEN
```

Check runtime logs:

```sh
tail -n 100 /Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/api-lan.out.log
tail -n 100 /Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/api-lan.err.log
tail -n 100 /Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/web-lan.out.log
tail -n 100 /Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/web-lan.err.log
```
