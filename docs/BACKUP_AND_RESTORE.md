# Backup And Restore

The platform now includes an admin-visible snapshot backup flow and a guarded CLI restore path.

## Strategy

- Backup type: application snapshot
- Format: compressed JSON (`.json.gz`) with sidecar metadata (`.meta.json`)
- Default directory: `apps/api/tmp/platform-backups`
- Automatic schedule: enabled by default, once per day after `PLATFORM_BACKUP_DAILY_TIME`
- Retention cleanup: keeps `PLATFORM_BACKUP_RETENTION_DAYS` while never dropping below `PLATFORM_BACKUP_MIN_SNAPSHOTS`
- Optional second copy: set `PLATFORM_BACKUP_MIRROR_DIR` to mirror each backup to another disk or synced folder
- Restore mode: CLI only

This machine does not currently include a normal native PostgreSQL backup toolchain (`pg_dump`, `pg_restore`, `psql`) in the runtime path, so the working backup flow does **not** depend on them.

## Admin UI

Open:

- `Settings -> Backup Center`

This shows:

- backup directory
- database target
- automatic schedule and retention policy
- second-copy mirror directory
- native tool availability
- recent snapshots
- latest snapshot summary

System Admin can create a new snapshot from this screen.

## CLI Create

From `apps/api`:

```sh
npm run backup:create
```

Optional note:

```sh
npm run backup:create -- "Before payroll month close"
```

## Automatic Backup

The API service starts a backup worker on boot. It checks once per minute and creates one automatic full-ERP backup per calendar day after the configured server time.

Recommended live-server settings:

```sh
PLATFORM_BACKUP_AUTO_ENABLED=true
PLATFORM_BACKUP_DAILY_TIME=23:30
PLATFORM_BACKUP_RETENTION_DAYS=90
PLATFORM_BACKUP_MIN_SNAPSHOTS=30
PLATFORM_BACKUP_MIRROR_DIR="/absolute/path/to/external-or-synced-backup-folder"
```

If `PLATFORM_BACKUP_MIRROR_DIR` is blank, the primary backup still works but no second copy is created.

## CLI Restore

Restore is destructive by design, so it requires an explicit confirmation environment variable.

From `apps/api`:

```sh
BMP_RESTORE_CONFIRM=RESTORE npm run backup:restore -- "/absolute/path/to/snapshot.json.gz"
```

You may also pass the matching `.meta.json` path; the script will resolve the compressed snapshot automatically.

## Notes

- restore is intentionally **not** available as a one-click browser action
- restore writes a new `PLATFORM_BACKUP_RESTORED` audit entry after completion
- snapshot creation writes a `PLATFORM_BACKUP_CREATED` audit entry
- automatic snapshot creation writes a `PLATFORM_BACKUP_AUTO_CREATED` audit entry
- new snapshot metadata includes SHA-256 checksum, verification time, full ERP coverage, and mirror-copy status
