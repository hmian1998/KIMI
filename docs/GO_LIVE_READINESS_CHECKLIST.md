# Go-Live Readiness Checklist

This checklist is for the real on-site start of the platform.

The goal is simple:
- avoid financial mistakes
- avoid master-data surprises
- avoid user-access confusion
- make sure the live machine can recover cleanly

## Launch Decision Rule

Do **not** start live billing, finance, or service operations until every `MUST CLEAR` item below is marked complete.

## MUST CLEAR Before Live Start

### 1. Production Runtime
- [ ] App opens on the live LAN URL
- [ ] API health shows `ONLINE`
- [ ] Database health shows `ONLINE`
- [ ] API launch agent is `running`
- [ ] Web launch agent is `running`
- [ ] Live machine restarts cleanly and both services come back automatically
- [ ] Current LAN IP is known by the team
- [ ] A non-admin operator can open the system from another device on the same LAN

Reference:
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/LAN_HOSTING.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/LAN_HOSTING.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/go-live-smoke.sh](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/go-live-smoke.sh)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/DAY_ONE_LIVE_OPENING_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/DAY_ONE_LIVE_OPENING_CHECKLIST.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_FUTURE_CUTOVER_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_FUTURE_CUTOVER_CHECKLIST.md)

Run the DB-backed readiness audit too:
```sh
npm run launch:readiness --workspace @bmp/api
```

If the audit finds legacy finance rows or missing stock-row initialization, these safe repair helpers are available:
```sh
npm run finance:repair:legacy-postings --workspace @bmp/api
npm run inventory:backfill:missing-stocks --workspace @bmp/api
```

### 2. Secure Environment
- [ ] `JWT_SECRET` is not a demo or placeholder secret
- [ ] live `DATABASE_URL` points to the correct production database
- [ ] `CLIENT_URL` matches the live app URL policy
- [ ] `FBR_POS_LAUNCH_MODE` is set intentionally:
  - `deferred` for current domain/live operations without fiscal issuance
  - `required` before FBR/tax-live rollout
- [ ] any optional external credentials are either configured or intentionally left disabled
- [ ] only trusted admins can edit integration and channel setup

### 3. Backup and Restore
- [ ] at least one real backup snapshot has been created on the live system
- [ ] backup location is known
- [ ] restore command has been tested on a non-production copy or controlled restore target
- [ ] one responsible person knows the restore procedure
- [ ] backup responsibility is assigned

Reference:
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/BACKUP_AND_RESTORE.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/BACKUP_AND_RESTORE.md)

### 4. Finance UAT Signoff
- [ ] daily closing flow is tested with real shop logic
- [ ] cash sale flow is tested end to end
- [ ] credit sale and collection flow is tested end to end
- [ ] purchase receive and payment flow is tested end to end
- [ ] expense posting flow is tested end to end
- [ ] treasury / cash movement flow is tested end to end
- [ ] voucher cancellation approval flow is tested end to end
- [ ] reports and ledgers match the source transactions
- [ ] finance owner signs off that results match current business practice

Reference:
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FINANCE_UAT_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FINANCE_UAT_CHECKLIST.md)

### 5. Master Data Readiness
- [ ] all live shops are created correctly
- [ ] all live users are created correctly
- [ ] all live roles and permissions are reviewed
- [ ] customers are loaded or ready to be created cleanly
- [ ] suppliers are loaded correctly
- [ ] parts and categories are loaded correctly
- [ ] opening stock is reviewed and approved
- [ ] account heads are complete and correct
- [ ] service types and platforms are complete for each service shop
- [ ] employees are loaded correctly where HR and service workflows need them

Reference:
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/MASTER_DATA_READINESS_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/MASTER_DATA_READINESS_CHECKLIST.md)

### 6. Role and Access Signoff
- [ ] owner/admin access is confirmed
- [ ] finance desk access is confirmed
- [ ] finance approver access is confirmed
- [ ] service desk access is confirmed
- [ ] parts desk access is confirmed
- [ ] HR access is confirmed
- [ ] reports access is confirmed
- [ ] each user can see only what they should see

### 7. External Compliance and Integrations
- [ ] FBR POS bridge is installed and tested if live fiscalization is required
- [ ] WhatsApp delivery is configured only if you are ready to use it
- [ ] SMTP is configured only if you are ready to use it
- [ ] optional integrations left disabled are documented as intentionally off

Reference:
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_POS_FISCALIZATION_DEPLOYMENT.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_POS_FISCALIZATION_DEPLOYMENT.md)

## Can Stay Disabled At Launch

These are useful, but they are **not** required to start live operations if your core flows are ready:
- WhatsApp Cloud API delivery
- SMTP / email delivery
- AI report assistant use
- scheduled custom report delivery channels beyond in-app delivery
- advanced search/polish items

## Launch Day Cutover Steps

### Before Opening Time
- [ ] run the LAN smoke script
- [ ] verify app login from at least 2 devices
- [ ] verify one finance user login
- [ ] verify one service user login
- [ ] verify one reports user login
- [ ] confirm system clock and timezone on the live machine
- [ ] create a fresh backup snapshot before first live transaction

### First Live Transaction Set
- [ ] one cash sale
- [ ] one service job and bill
- [ ] one purchase receive
- [ ] one expense or treasury movement if used that day
- [ ] verify reports / ledgers / dashboard reflect those actions correctly

### End Of First Live Day
- [ ] complete daily closing
- [ ] verify cash and closing totals
- [ ] create end-of-day backup snapshot
- [ ] log any gap, confusion, or permission mistake for next-day correction

## First 7 Days Monitoring
- [ ] watch finance exceptions daily
- [ ] watch service waiting-bill queue daily
- [ ] watch low-stock and parts-desk unresolved lines daily
- [ ] review user permission mistakes immediately
- [ ] review backup creation every day

## Launch Owners

| Area | Owner | Status | Notes |
|---|---|---|---|
| Runtime / LAN |  |  |  |
| Database / backup |  |  |  |
| Finance signoff |  |  |  |
| Master data |  |  |  |
| User roles |  |  |  |
| FBR / compliance |  |  |  |
| Staff training |  |  |  |

## Final Go / No-Go
- [ ] Go live approved
- [ ] No-go held until blockers close

If anything fails in the `MUST CLEAR` section, treat the launch as `NO-GO` until that item is fixed.
