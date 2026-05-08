# Technical Handover

## Overview
Business ERP platform for multi-shop operations covering inventory, sales, purchases, services, warranty, finance, HR, reports, inter-shop transfers, and customer/supplier management.

## Repo Layout
- `apps/api`: Express + Prisma + PostgreSQL backend
- `apps/web`: React + Vite + Ant Design frontend
- `scripts`: operational and import helpers
- `docs`: handover and onboarding artifacts
- `output/pdf`: generated PDF artifacts

## Stack
### Frontend
- React 19
- TypeScript
- Vite 7
- React Router 7
- Ant Design 5
- Axios
- dayjs
- xlsx for Excel imports

### Backend
- Node.js
- Express 4
- TypeScript
- Prisma ORM
- Zod validation
- JWT auth (`jsonwebtoken`)
- `bcryptjs`
- `helmet`, `cors`, `morgan`

### Database
- PostgreSQL
- Prisma schema at `apps/api/prisma/schema.prisma`

## Runtime Shape
Browser -> React app -> Axios REST calls -> Express routes -> Prisma -> PostgreSQL

## Main Backend Modules
- `auth`
- `shops`
- `users`
- `customers`
- `suppliers`
- `inventory`
- `transfers`
- `purchases`
- `sales`
- `services`
- `warranties`
- `finance`
- `hr`
- `reports`
- `dashboard`
- `settings`
- `communications`
- `integrations`
- `online`

## Main Frontend Pages
- Dashboard
- Customers
- Inventory
- Transfers
- Sales
- Purchases
- Services
- Warranty
- Finance
- HR
- Reports
- Users
- Shops
- Settings
- Customer Board
- Storefront
- Communications
- Online

## Key Business Logic Areas
### Inventory
- Shop-scoped stock and shelfing
- Stock history with in/out movement detail
- AHL workbook import with import history and duplicate-note review
- Product delete requests and archive flow

### Sales
- Draft demand workflow
- Line-wise return request flow
- Customer receivables and payment vouchers
- Overbooked draft prevention based on reserved stock

### Purchases
- Draft to submitted ordering flow
- Receive posting into stock and finance
- Supplier payable tracking and payment vouchers

### Services
- Booking, job card, platform assignment, inspection, waiting bill
- Parts-desk give/return verification flow
- Service billing and invoice lookup
- Customer board synchronization

### Warranty
- Main vs MH split workflow
- Claim receive and deliver lifecycle
- AHL submission and review workflow

### Finance
- Account heads and major heads (`MMM`, `MHM`, `CASH_ADMIN`)
- Customer ledgers and supplier payables
- Daily closing with petty cash carry-forward
- Treasury movement tracking for Cash Admin, MMM, MHM, and subaccounts
- Purchase payments and expense payments posted against treasury accounts

## Treasury / Closing Logic
### Daily Closing Formula
`Opening Amount + Today's Income - Today's Expenses = Closing Amount`

### Allocation Logic
Closing amount can be split into:
- Transfer to MMM
- Transfer to MHM
- Transfer to Cash Admin
- Remaining amount stays in petty cash

Petty cash becomes the next opening amount.

### Treasury Tracking
Balances are now countable through:
- daily closing allocations
- treasury receive entries
- treasury transfer entries
- purchase payments from treasury accounts/subaccounts
- expense payments from treasury accounts/subaccounts

Tracked balance groups:
- Cash Drawer
- Cash Admin
- MMM
- MHM

## Route Map
### Backend API base
- `/api/auth`
- `/api/shops`
- `/api/users`
- `/api/customers`
- `/api/suppliers`
- `/api/inventory`
- `/api/transfers`
- `/api/purchases`
- `/api/sales`
- `/api/services`
- `/api/warranties`
- `/api/finance`
- `/api/hr`
- `/api/communications`
- `/api/integrations`
- `/api/online`
- `/api/reports`
- `/api/dashboard`
- `/api/settings`

### Frontend routes
- `/login`
- `/store`
- `/customer-board`
- `/dashboard`
- `/shops-admin`
- `/customers`
- `/inventory`
- `/transfers`
- `/sales`
- `/purchases`
- `/services`
- `/warranty`
- `/finance`
- `/hr`
- `/communications`
- `/online`
- `/reports`
- `/users`
- `/settings`

## Database Areas
- Access and admin: `Shop`, `User`, `Role`, `Permission`, `UserShop`, `UserRole`
- Customers and suppliers: `Customer`, `Supplier`
- Inventory: `PartCategory`, `Part`, `InventoryStock`, `InventoryTransaction`, `DeleteRequest`
- Transfers: `InterShopRequest`, `InterShopRequestItem`
- Purchases: `PurchaseOrder`, `PurchaseOrderItem`, `PurchaseDelivery`, `PurchaseDeliveryItem`
- Sales: `Sale`, `SaleItem`, `SalePayment`, `SaleReturnRequest`, `SaleReturnRequestItem`
- Services: `ServiceType`, `ServiceBooking`, `ServiceJob`, `ServicePlatform`, `ServiceJobItem`
- Warranty: `Warranty`, `WarrantyClaim`, `WarrantyAhlSubmission`
- Finance: `AccountHead`, `FinancialTransaction`, `Expense`, `DailyClosing`, `TreasuryMovement`
- HR: `Employee`, `Attendance`, `Payroll`
- Other: `SMSLog`, `CallLog`, `IntegrationConfig`, `AuditLog`, `OnlineOrder`, `OnlineOrderItem`

## Runbook
### Install
```bash
npm install
```

### Database sync
```bash
npm run db:generate --workspace @bmp/api
npm run db:push --workspace @bmp/api
```

### Seed
```bash
npm run db:seed --workspace @bmp/api
```

### Run both apps
```bash
npm run dev
```

### Backend only
```bash
npm run dev --workspace @bmp/api
```

### Frontend only
```bash
npm run dev --workspace @bmp/web
```

### Build
```bash
npm run build --workspace @bmp/api
npm run build --workspace @bmp/web
```

## Critical Maintenance Rules
- After any Prisma schema change:
  1. run `npm run db:push --workspace @bmp/api`
  2. run `npm run db:generate --workspace @bmp/api`
  3. restart the API process
- Otherwise Prisma-client mismatch can break live routes.

## Operational Notes
- Username login is case-insensitive; password remains exact-match case-sensitive.
- Most business data is shop-scoped.
- `System Admin` currently acts as the super-admin role in the app.
- Destructive actions for customers/products are routed through archive or delete-request approval flows.

## Current Known Hotspots
- Shared vendor chunk remains large.
- Shared table chunk remains large.
- `ReportsPageContent` is still one of the heaviest route chunks.
- `ServicesPage` is still one of the heaviest operational pages.

## Recommended Next Maintenance Focus
1. Continue render and bundle profiling for `Reports` and `Services`.
2. Standardize remaining inline error patterns in lower-traffic screens.
3. Keep finance treasury discipline strict: every outflow from Cash Admin / MMM / MHM should use treasury-linked routes.
