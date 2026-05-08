# Release Process

Use this process for every live-site change after launch.

## Version Rule

- Patch version: small fix with no workflow change, for example `1.0.1`.
- Minor version: new feature or visible workflow improvement, for example `1.1.0`.
- Major version: breaking workflow, data model, or deployment architecture change, for example `2.0.0`.

## Before Any Release

1. Create a database backup.
2. Write the release goal in `CHANGELOG.md`.
3. Confirm whether the change touches cash, ledgers, inventory, approvals, reporting, user roles, or integrations.
4. If it touches finance or inventory, run the launch readiness audit before deployment.
5. Build and test both API and web apps.

## Standard Commands

```sh
npm run backup:create --workspace @bmp/api
npm run db:generate --workspace @bmp/api
npm run build --workspace @bmp/api
npm run build --workspace @bmp/web
npm run test --workspace @bmp/api
npm run test --workspace @bmp/web
npm run launch:readiness --workspace @bmp/api
```

## Deployment Rule

- Deploy normal changes after business hours.
- Deploy emergency fixes only after a fresh backup.
- Never change live database structure without `db:generate`, schema review, and a backup.
- Keep old version notes so any issue can be traced back to the exact release.

## After Release

1. Confirm login, dashboard, reports, sales, purchase, cash, and approvals open normally.
2. Review `Communications -> Trial Feedback Desk` daily during the first live week.
3. Convert repeated feedback into a planned improvement release instead of ad-hoc edits.
