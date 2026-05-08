# Day-1 Live Opening Checklist

Use this on the first live on-site day and on the first few opening days after launch.

Current launch policy:

- platform launch: `READY`
- FBR POS: intentionally deferred for now
- fiscal/tax-live rollout: later, after domain testing and final compliance readiness

Reference:

- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/GO_LIVE_READINESS_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/GO_LIVE_READINESS_CHECKLIST.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FINANCE_UAT_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FINANCE_UAT_CHECKLIST.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/go-live-smoke.sh](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/go-live-smoke.sh)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/OPERATOR_DAILY_OPENING_SHEET.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/OPERATOR_DAILY_OPENING_SHEET.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/ADMIN_DAILY_CLOSING_SHEET.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/ADMIN_DAILY_CLOSING_SHEET.md)

## 1. Before Opening Counter

- [ ] Power on the live machine and confirm internet/LAN is working.
- [ ] Run:

```sh
/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/scripts/lan/go-live-smoke.sh
```

- [ ] Confirm API shows `ONLINE`.
- [ ] Confirm database shows `ONLINE`.
- [ ] Confirm web route opens from the operator machine.
- [ ] Confirm at least one second device on the same LAN can open the system.
- [ ] Confirm the current LAN IP is known by the team.

## 2. Admin Opening Check

- [ ] Login as admin.
- [ ] Open `Dashboard`.
- [ ] Confirm shop scope and date range look correct.
- [ ] Open `Control Suite`.
- [ ] Confirm required users are active and assigned to the right shops.
- [ ] Confirm no emergency access or test user is left enabled by mistake.

## 3. Finance Opening Check

- [ ] Open `Finance`.
- [ ] Confirm account heads are visible.
- [ ] Confirm no obvious opening-balance issue is visible.
- [ ] Confirm cash/ledger screens open without error.
- [ ] Confirm the team knows who is allowed to:
  - receive cash
  - post expenses
  - review closing
  - approve corrections

## 4. Shop-by-Shop Opening Check

For each shop that is going live today:

- [ ] operator can login
- [ ] customers can be searched
- [ ] parts/services needed today are visible
- [ ] reports open
- [ ] printing works if printing is needed at that shop
- [ ] the user sees only the right shop scope

## 5. First Live Transaction Check

Do one real or controlled low-risk transaction first.

- [ ] one sale can be created successfully
- [ ] one receipt/cash movement can be posted successfully
- [ ] if services are active, one service-side flow can complete successfully
- [ ] if purchases are active today, one purchase-side lookup or entry works
- [ ] report totals reflect the transaction afterward

## 6. Day-1 Operating Rules

- [ ] avoid same-day mass master-data edits unless necessary
- [ ] avoid ad-hoc direct finance corrections without admin review
- [ ] if something looks financially wrong, stop and verify before continuing
- [ ] keep user-role changes controlled through admin only
- [ ] keep one person clearly responsible for launch-day decision making

## 7. Midday Check

- [ ] rerun the smoke script if the system feels unstable
- [ ] confirm API/database still show `ONLINE`
- [ ] confirm no page is repeatedly failing to load
- [ ] confirm cash and reports still reconcile at a quick-check level

## 8. End-of-Day Check

- [ ] confirm day transactions are visible in reports
- [ ] confirm finance users review cash and critical ledger movement
- [ ] perform daily closing where the business process requires it
- [ ] create a backup snapshot if day one included meaningful live data entry

## 9. Escalate Immediately If Any Of These Happen

- [ ] sale saves but report does not reflect it
- [ ] cash/ledger amount looks doubled, missing, or negative unexpectedly
- [ ] inventory starts showing impossible negative movement
- [ ] user sees the wrong shop or wrong permissions
- [ ] API or database stops showing `ONLINE`

## 10. Launch-Day Signoff

| Area | Ready | Checked By | Time | Notes |
|---|---|---|---|---|
| Runtime / LAN |  |  |  |  |
| Admin access |  |  |  |  |
| Finance opening |  |  |  |  |
| Shop operators |  |  |  |  |
| First live transaction |  |  |  |  |
| Midday health |  |  |  |  |
| End-of-day closing |  |  |  |  |
