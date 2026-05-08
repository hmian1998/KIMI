# FBR Future Cutover Checklist

Use this when domain testing is complete and you are ready to move from:

- `FBR_POS_LAUNCH_MODE=deferred`

to:

- `FBR_POS_LAUNCH_MODE=required`

Reference:

- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_POS_FISCALIZATION_DEPLOYMENT.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/FBR_POS_FISCALIZATION_DEPLOYMENT.md)
- [/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/GO_LIVE_READINESS_CHECKLIST.md](/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/docs/GO_LIVE_READINESS_CHECKLIST.md)

## 1. Business Preconditions

- [ ] domain deployment is stable
- [ ] finance and sales flows have already been tested thoroughly without FBR
- [ ] the team is ready to treat fiscal sync failure as a launch-stop issue
- [ ] the final compliance owner is identified

## 2. Vendor / Bridge Preconditions

- [ ] licensed FBR bridge or fiscalization provider is selected
- [ ] exact API contract is received from the provider
- [ ] service / bridge URL is confirmed
- [ ] credentials are received:
  - API key
  - API secret
  - access token
  - bridge secret
  - seller registration no
  - software registration no
  - outlet ID

## 3. Environment Preconditions

- [ ] domain API server is the real target server
- [ ] bridge is reachable from the API server
- [ ] any firewall or local port rule is confirmed
- [ ] time/date on the server is correct

## 4. ERP Configuration

- [ ] open `Online / Integration Setup`
- [ ] provider `FBR_POS` is configured for the required shop(s)
- [ ] `Test` passes
- [ ] health endpoint returns success
- [ ] invoice path and any test path are correct if the provider requires them

## 5. Switch Launch Policy

- [ ] set environment:

```sh
FBR_POS_LAUNCH_MODE=required
```

- [ ] restart the API with the updated environment
- [ ] rerun:

```sh
npm run launch:readiness --workspace @bmp/api
```

- [ ] confirm the audit no longer allows missing FBR config silently

## 6. Functional Test Matrix

Run these before live fiscal issuance:

- [ ] spare-parts-only invoice syncs successfully
- [ ] service-only invoice is marked `NOT REQUIRED`
- [ ] mixed labour + parts invoice sends spare-parts portion correctly
- [ ] retry flow works for a failed sync
- [ ] invoice print shows:
  - FBR invoice number
  - QR block
  - verification area

## 7. Finance and Reporting Check

- [ ] ERP sale totals still match posted finance values
- [ ] fiscal invoice reference is stored on the sale
- [ ] report and print flow still work after sync
- [ ] failed FBR sync does not silently get treated as success

## 8. Operator SOP Before Go-Live

- [ ] operators know which invoice types are FBR-required
- [ ] operators know that fiscal failure must be escalated immediately
- [ ] operators know not to treat a failed sync invoice as final tax-ready output
- [ ] admin knows how to retry and verify status

## 9. Cutover Decision

Move to FBR live only when all are true:

- [ ] test invoices pass
- [ ] print output is correct
- [ ] retry path is proven
- [ ] launch-readiness audit still passes
- [ ] compliance owner signs off

## 10. Rollback Rule

If the bridge is unstable on cutover day:

- [ ] stop fiscal-live usage
- [ ] switch back to controlled non-fiscal operation only if business/compliance permits it
- [ ] if needed, revert environment:

```sh
FBR_POS_LAUNCH_MODE=deferred
```

- [ ] do not continue tax-live issuance until the bridge and verification flow are stable again

## 11. Signoff Table

| Area | Ready | Checked By | Date | Notes |
|---|---|---|---|---|
| Vendor bridge |  |  |  |  |
| ERP integration config |  |  |  |  |
| Environment switch |  |  |  |  |
| Test invoices |  |  |  |  |
| Print verification |  |  |  |  |
| Finance verification |  |  |  |  |
| Compliance approval |  |  |  |  |
