# Developer Onboarding

## What This Platform Is
A multi-shop ERP for parts, services, accounts, warranty, HR, and operational reporting. The frontend and backend are both TypeScript and live in one npm-workspaces monorepo.

## Prerequisites
- Node.js 20+
- npm
- PostgreSQL reachable from `.env`
- jq is helpful for local API smoke tests

## First-Time Setup
```bash
npm install
npm run db:generate --workspace @bmp/api
npm run db:push --workspace @bmp/api
npm run db:seed --workspace @bmp/api
npm run dev
```

## App Layout
- Backend: `apps/api`
- Frontend: `apps/web`
- Docs: `docs`
- Generated PDF artifacts: `output/pdf`

## Backend Basics
Important entry points:
- `apps/api/src/server.ts`
- `apps/api/src/app.ts`
- `apps/api/src/routes/index.ts`

Typical backend module shape:
- `src/modules/<module>/routes.ts`
- optional helper/service files beside it

Important shared backend utilities:
- `src/lib/prisma.ts`
- `src/middleware/*`
- `src/utils/financial.ts`
- `src/utils/permissions.ts`
- `src/utils/codes.ts`

## Frontend Basics
Important entry points:
- `apps/web/src/main.tsx`
- `apps/web/src/App.tsx`
- `apps/web/src/context/AuthContext.tsx`

Typical frontend page shape:
- `src/pages/<PageName>.tsx`
- optional CSS file beside it

## Development Rules That Matter Here
### Prisma rule
After schema changes, always do all three:
```bash
npm run db:push --workspace @bmp/api
npm run db:generate --workspace @bmp/api
# then restart the API process
```

### Error handling rule
When adding or changing actions:
- surface backend failures with detailed inline feedback, not only toasts
- keep API validation messages readable
- do not leave forms in silent-failure states

### Finance rule
Any value moving through:
- Cash Drawer
- Cash Admin
- MMM
- MHM
- MMM/MHM subaccounts
must be countable through finance routes and financial transactions.

### Date rule
Operational bill/payment flows are intended to lock to today's date unless the workflow explicitly needs future scheduling.

## Common Commands
### Build
```bash
npm run build --workspace @bmp/api
npm run build --workspace @bmp/web
```

### Backend tests
```bash
npm run test --workspace @bmp/api
npm run test:integration --workspace @bmp/api
```

### Useful scripts
- AHL workbook import:
```bash
npm run catalog:import:ahl-price-list --workspace @bmp/api -- "/absolute/path/to/file.xlsx"
```
- Purchase finance backfill:
```bash
npm run finance:backfill:purchase-ledger --workspace @bmp/api
```
- Draft reservation backfill:
```bash
npm run sales:backfill:draft-reserved --workspace @bmp/api
```

## High-Coupling Areas To Read Carefully
- `finance/routes.ts`
- `services/routes.ts`
- `sales/routes.ts` and `sales/service.ts`
- `inventory/routes.ts`
- `reports/routes.ts`
- `ServicesPage.tsx`
- `ReportsPageContent.tsx`

## Suggested Reading Order For New Contributors
1. `README.md`
2. `apps/api/prisma/schema.prisma`
3. `apps/api/src/routes/index.ts`
4. `apps/web/src/App.tsx`
5. `apps/web/src/context/AuthContext.tsx`
6. The specific module you plan to touch

## Safe Change Workflow
1. Read the module route/page and any connected finance or inventory side effects.
2. Check whether the workflow is shop-scoped.
3. Update backend validation first.
4. Update frontend UI and inline errors second.
5. Run build(s).
6. If Prisma changed, regenerate and restart API.
7. Smoke-test the exact business flow you touched.

## Common Footguns
- Prisma client stale after schema updates.
- Reusing current prices where transaction-time price is needed.
- Overcommitting stock by forgetting reserved quantities.
- Treating workflow tables like generic CRUD lists; many rows represent operational actions, not detail records.
- Breaking finance traceability by bypassing account-head postings.

## Debugging Tips
- API health check:
```bash
curl http://127.0.0.1:4310/api/health
```
- Quick login test:
```bash
curl -X POST http://127.0.0.1:4310/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"inventory1","password":"Pass@12345"}'
```
- If a route starts failing after schema work, suspect stale Prisma client first.

## Current Performance Focus
The biggest remaining performance targets are:
- shared vendor chunk
- shared table chunk
- `ReportsPageContent`
- `ServicesPage`

## Recommended Team Habits
- Keep user-facing failures explicit.
- Prefer end-to-end fixes over UI-only workarounds.
- For finance/inventory/services changes, verify the real business flow, not just the compile step.
