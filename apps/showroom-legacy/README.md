# Ghaffar Honda Center - Sales & POS (Phase 1)

Phase 1 implementation for a web-based 3S dealership system focused on Sales, DVRS, and Purchase Receiving with dashboard-driven UI and A5 print workflow.

## Stack

- Frontend: React + Vite + Ant Design + Recharts
- Backend: Node.js + Express + Prisma
- Database: PostgreSQL
- File Storage: S3-compatible (MinIO local option)
- Print: A5 PDF generation with QR code
- Deployment: Docker-compose ready foundation

## Implemented in this phase

- Role-based login (JWT) and seeded users
- Master data endpoints (customers, motorcycle models)
- Booking creation (with or without unit assignment) + advance payment
- Booking to sale conversion with automatic adjustment and receivable creation
- Payment posting with invoice balance updates
- Receivables and reminder schedule tracking
- Purchase order creation, DO receiving, unit inward, confirm-and-lock flow
- Delivery-order unit edit endpoint before confirmation and strict lock blocks after confirm/print
- DVRS draft auto-creation from booking conversion and file movement endpoint
- DVRS admin charge adjustment and credit approval endpoints
- Installment application workflow with compulsory guarantor/cheque/document validations
- Installment schedule admin override endpoint with mandatory reason and audit trail
- Unified A5 print service for booking, sale, payment with lock-on-print
- Expanded A5 print service for purchase order, delivery order, DVRS, installment docs, second-hand, corporate
- Admin unlock endpoint with reason + audit logging
- Reminder worker layer with email/SMS/WhatsApp stubs and manual trigger endpoint
- Dashboard KPIs and charts
- Reports endpoints with Excel export (sales, receivables)
- Frontend admin UI navigation for all requested modules

## Quick start

1. Start infra

```bash
docker compose up -d
```

2. Backend

```bash
cd backend
cp .env.example .env
npm install
npm run prisma:generate
npx prisma migrate dev
npm run prisma:seed
npm run dev
```

3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend URL: `http://localhost:5190`
Backend URL: `http://localhost:4300`

## Seeded users

- Admin: `admin@ghaffarhonda.local` / `Admin@123`
- Sales: `sales@ghaffarhonda.local` / `Sales@123`

## API highlights

- `POST /auth/login`
- `GET /dashboard`
- `GET/POST /masters/customers`
- `GET /masters/models`
- `GET/POST /bookings`
- `POST /bookings/:id/convert-sale`
- `POST /payments`
- `GET /receivables`
- `POST /purchases/orders`
- `POST /purchases/orders/:id/delivery-orders`
- `POST /delivery-orders/:id/confirm`
- `POST /installments/applications`
- `POST /installments/applications/:id/verify`
- `POST /installments/applications/:id/approve`
- `POST /installments/schedules/:id/override`
- `GET /dvrs`
- `POST /dvrs/:id/movement`
- `PATCH /dvrs/:id/charges`
- `POST /dvrs/:id/approve-credit`
- `GET /print/:entity/:id`
- `PATCH /delivery-orders/:id/units/:unitId`
- `POST /delivery-orders/:id/unlock`
- `GET /reports/sales?format=excel`
- `GET /reports/receivables?format=excel`
- `POST /reminders/run`

## Notes

- Date display is aligned with Pakistan format in server print/report utilities.
- UI is responsive for desktop/tablet and keeps English UI labels while accepting Urdu input in text fields.
- This is a strong Phase 1 baseline with extensible module shells for remaining advanced flows.
