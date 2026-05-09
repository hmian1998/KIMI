# Business ERP Frontend Redesign Brief

Date: 2026-05-09
Source: `D:\SW\business-management-platform`

## Goal

Redesign the visual frontend for the working Business ERP modules. This is a UI/UX visual refinement pass only.

## Strict Constraints

- Do not change backend/API logic.
- Do not replace real ERP data with mock/demo data.
- Keep all routes, API calls, auth, roles, permissions, shop access, approvals, reports, finance rules, transfers, service workflows, and print workflows intact.
- Keep cash/accounts logic strict.
- Keep 3S as an ERP shop/module, not a separate platform.
- Keep 3S excluded from inter-shop transfers.
- Keep unified approval flow.
- Keep the shared ERP dashboard behavior with live data.

## Screens Included

- Login
- Dashboard
- Shops admin
- Customers
- Inventory
- Transfers
- Sales
- Purchases
- Services / 3S service shop / platform management
- Showroom / POS / designer route support
- Warranty
- Finance
- HR & Payroll
- Communications
- Online
- Reports
- Users
- Settings
- Complaints
- Customer board
- Store disabled / storefront support screens

## Main Files

- `apps/web/src/App.tsx`
- `apps/web/src/main.tsx`
- `apps/web/src/index.css`
- `apps/web/src/components/*`
- `apps/web/src/pages/*`
- `apps/web/src/api/client.ts`
- `apps/web/src/context/AuthContext.tsx`
- `apps/web/src/hooks/*`
- `apps/web/src/types/*`
- `apps/web/src/utils/*`

## Expected Output From Redesign

- Cleaner, more professional visual design for all modules.
- Better spacing, responsive behavior, readable controls, and no clipped/overlapping boxes.
- Preserve current working behavior and live API integration.
- Return changed frontend files only, preferably in the same folder structure.
