# Module Ownership And Risk Map

## Purpose
This is a recommended ownership model and risk map based on current code coupling. It is not a record of officially assigned people; it is a practical way to reduce change collisions and missed side effects.

## Ownership Model
| Area | Recommended Owner | Why |
|---|---|---|
| Auth / Roles / Shops / Users | Platform Admin owner | Access control mistakes affect the whole app |
| Inventory / Parts / Stock | Inventory owner | Central dependency for sales, purchases, services, transfers, reports |
| Sales / Drafts / Returns | Sales owner | Strong coupling to inventory, finance, customers |
| Purchases / Supplier payables | Purchasing owner | Strong coupling to inventory and finance |
| Services / Platforms / Parts desk | Service Ops owner | Heavy workflow state machine, large UI surface |
| Warranty / AHL | Warranty owner | Policy-heavy workflow with financial implications |
| Finance / Daily closing / Treasury | Finance owner | Most sensitive monetary traceability area |
| HR / Payroll | HR owner | Lower coupling but high correctness importance |
| Reports | Reporting owner | Reads from nearly every business module |
| Online / Integrations / Communications | Integration owner | External-system volatility |

## Risk Levels
### Very High Risk
#### Finance
Why:
- money movement traceability
- daily closing
- treasury balances
- supplier/customer payment postings
- account-head discipline

Guardrails:
- every treasury outflow must credit a real treasury account
- every customer receipt must post to the correct channel
- never rely on UI-only calculations for balance truth

#### Inventory
Why:
- stock is shared by sales, services, purchases, and transfers
- reserved quantity logic affects real availability

Guardrails:
- validate reserved-aware availability in backend
- keep movement history transaction-based
- do not bypass inventory transactions for operational flows

#### Services
Why:
- largest workflow/state surface
- platform assignment, inspection, parts issue, billing, customer board all interact

Guardrails:
- preserve explicit status transitions
- keep parts-desk verification rules intact
- avoid silent async failures in desk actions

### High Risk
#### Sales
Why:
- touches customers, inventory, finance, returns, and drafts

Guardrails:
- line-wise return logic only
- draft stock reservation must remain enforced
- payment and invoice totals must reconcile exactly

#### Purchases
Why:
- affects inventory valuation and payables
- partial receive/payment states matter

Guardrails:
- receiving must use actual quantities
- payables must reconcile to posted payments
- supplier voucher traceability must stay printable and searchable

#### Warranty
Why:
- policy differs by shop
- AHL review and receivable adjustments have accounting consequences

Guardrails:
- keep claim statuses explicit
- do not let rejected or partial AHL reviews silently distort receivables

### Medium Risk
#### Reports
Why:
- wide read-coupling across modules
- heavy render and data-shaping cost

Guardrails:
- separate display shaping from route shell when possible
- avoid rebuilding heavy search indexes each keystroke
- validate report assumptions against transaction truth

#### Auth / Users / Roles / Shops
Why:
- role rules affect every screen, but data model is stable

Guardrails:
- always enforce permissions on backend, not only UI
- keep page visibility and action permission aligned

### Lower Relative Risk
#### HR / Payroll
Why:
- more isolated than sales/services/inventory
- still important for salary and attendance correctness

Guardrails:
- keep date locks intact
- payroll generation must remain idempotent and auditable

#### Communications / Online / Integrations
Why:
- lower core coupling, but external volatility exists

Guardrails:
- fail visibly
- isolate provider-specific logic
- do not let sync jobs mutate core accounting without explicit checks

## Cross-Module Coupling Map
| Module | Coupled To |
|---|---|
| Inventory | Sales, Purchases, Services, Transfers, Warranty, Reports |
| Sales | Customers, Inventory, Finance, Reports |
| Purchases | Suppliers, Inventory, Finance, Reports |
| Services | Customers, Inventory, Sales, Warranty, Customer Board, Reports |
| Warranty | Sales, Services, Inventory, Finance |
| Finance | Sales, Purchases, Daily Closing, Treasury |
| Reports | Almost all core business modules |

## Change-Review Priority
When these files change, review more aggressively:
- `apps/api/prisma/schema.prisma`
- `apps/api/src/modules/finance/routes.ts`
- `apps/api/src/modules/services/routes.ts`
- `apps/api/src/modules/sales/routes.ts`
- `apps/api/src/modules/sales/service.ts`
- `apps/api/src/modules/inventory/routes.ts`
- `apps/api/src/modules/reports/routes.ts`
- `apps/web/src/pages/ServicesPage.tsx`
- `apps/web/src/pages/ReportsPageContent.tsx`
- `apps/web/src/pages/FinancePage.tsx`

## Recommended Approval Pattern
- Finance changes: require finance + platform review
- Inventory reservation or movement changes: require inventory + at least one downstream workflow review
- Service workflow changes: require service ops review
- Schema changes: require Prisma regenerate + API restart + flow smoke test

## Current Operational Risks To Keep Watching
1. Treasury discipline can still be bypassed if future work posts money without a treasury-linked head.
2. Reports remain one of the biggest bundle/runtime hotspots.
3. Services remains the heaviest operational UI and needs continued render-thinning.
4. Any schema change without Prisma regenerate/restart will create runtime mismatch risk.
