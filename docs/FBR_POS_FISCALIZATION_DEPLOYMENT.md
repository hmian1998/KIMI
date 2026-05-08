# FBR POS Fiscalization Service Deployment

## Purpose

This platform now supports an `FBR_POS` integration provider at the ERP level.

## Launch policy

For current live operations, FBR POS can stay intentionally deferred while you complete full domain testing and operational validation.

Use this environment flag:

```sh
FBR_POS_LAUNCH_MODE=deferred
```

When you are ready for fiscal/tax-live rollout, switch it to:

```sh
FBR_POS_LAUNCH_MODE=required
```

That makes the launch-readiness audit enforce FBR POS as a go-live requirement instead of treating it as an intentional deferment.

That means:

- invoices can be pushed to an external fiscalization / bridge service
- the returned FBR invoice number can be stored on the sale
- the printed invoice can show:
  - FBR invoice number
  - QR block
  - FBR POS verification area

## Current business rule

Only **spare parts** data is shared with FBR POS.

That means:

- part lines are fiscalized
- labour / service-only lines are **not** sent to FBR POS
- service invoices that contain both labour and parts send **only the spare-parts portion** to the fiscalization service
- labour-only or nill/service-only invoices are marked in ERP as `NOT REQUIRED` for FBR POS

What is **still required in production** is the actual server-side fiscalization service.

The ERP does **not** replace the licensed FBR bridge/service. It only connects to it.

## Official reference points

The following official FBR sources are the right reference base for this integration layer:

- Prescribed software / approved software references:
  - <https://www.fbr.gov.pk/Categ/prescribed-software/307>
- Fiscalization overview PDF:
  - <https://download1.fbr.gov.pk/Docs/2019121116123534681FiscSolution_03-12-2019.pdf>
- POS booklet / operational guidance:
  - <https://download1.fbr.gov.pk/Docs/202551615541769POSBooklet.pdf>

Important:

- the prescribed-software page is a compliance reference, **not** the technical API contract by itself
- the exact installer, service port, request shape, headers, and registration credentials still come from the selected fiscalization vendor / bridge provider

## Current ERP-side behavior

When `FBR_POS` is configured for a shop:

1. a confirmed sale/service invoice is created
2. the ERP calls the configured fiscalization service
3. the ERP stores:
   - `fbrPosStatus`
   - `fbrPosInvoiceNo`
   - `fbrPosQrPayload`
   - `fbrPosPostedAt`
   - `fbrPosError`
   - raw response snapshot
4. the invoice print shows the FBR block when sync succeeds

If sync fails:

- the invoice is still saved in ERP
- the user is warned
- retry is available

## What must be installed on the server

One of these must exist:

1. a licensed vendor fiscalization service provided for FBR POS
2. a local bridge service already approved for your POS integration flow

The service must be reachable from the API server.

Examples:

- same machine: `http://127.0.0.1:4320`
- same LAN server: `http://192.168.x.x:4320`
- protected internal endpoint: `http://server-name:4320`

## Required configuration in ERP

Go to:

- `Online / Integration Setup`
- provider: `FBR_POS`

Fill these as provided by your fiscalization vendor or FBR bridge provider:

- `Service / API URL`
- `API Key`
- `API Secret`
- `Access Token`
- `Bridge Secret`
- `Seller Registration No`
- `Software Registration No`
- `Outlet ID`
- optional:
  - `Invoice Path`
  - `Test Path`

## Expected service endpoints

### Health / test endpoint

Used by the ERP `Test` button.

Default path:

- `/health`

Expected:

- HTTP `200` for a healthy service

Example:

```http
GET /health
```

### Invoice fiscalization endpoint

Default path:

- `/invoice`

Example:

```http
POST /invoice
Content-Type: application/json
Authorization: Bearer <token>
x-api-key: <key>
x-api-secret: <secret>
x-bridge-secret: <bridge-secret>
```

## ERP request payload shape

The ERP currently sends this shape:

```json
{
  "saleId": "uuid",
  "invoiceNo": "INV-000123",
  "saleDate": "2026-04-21T12:00:00.000Z",
  "shop": {
    "id": "uuid",
    "code": "MAIN",
    "name": "MAIN - MAIN STORE GHC",
    "address": "Shop address",
    "phone": "0300...",
    "email": "shop@example.com",
    "storeName": "Configured outlet name",
    "sellerRegistrationNo": "value",
    "softwareRegistrationNo": "value",
    "outletId": "value"
  },
  "customer": {
    "id": "uuid",
    "code": "CUS-0001",
    "businessName": "Customer name",
    "fullName": "Customer full name",
    "phone": "0300...",
    "cnic": "00000-0000000-0",
    "address": "Customer address"
  },
  "serviceJob": null,
  "totals": {
    "subTotal": 1000,
    "discountTotal": 0,
    "taxTotal": 0,
    "netTotal": 1000,
    "paidTotal": 1000,
    "dueTotal": 0
  },
  "items": [
    {
      "partCode": "12345-ABC",
      "partName": "PART NAME",
      "description": "PART NAME",
      "quantity": 1,
      "unitPrice": 1000,
      "discount": 0,
      "lineTotal": 1000
    }
  ]
}
```

## Expected response from fiscalization service

The ERP is flexible, but it expects the response to contain an invoice reference and optionally QR data.

These keys are supported:

- invoice number:
  - `fbrInvoiceNo`
  - `fbrInvoiceNumber`
  - `invoiceNumber`
  - `invoiceNo`
  - `invoice_number`
- QR payload:
  - `qrCode`
  - `qrValue`
  - `qrPayload`
  - `invoiceQr`
  - `qr`

Recommended response:

```json
{
  "success": true,
  "fbrInvoiceNo": "AB12CD34EF56GH78",
  "qrPayload": "AB12CD34EF56GH78"
}
```

## Minimum production checklist

Before go-live, confirm:

1. fiscalization service is installed on the server
2. service starts automatically after reboot
3. service health endpoint responds
4. ERP `FBR_POS` config is saved for each required shop
5. ERP `Test` button passes
6. one real invoice returns:
   - FBR invoice number
   - QR payload
7. printed bill shows:
   - FBR invoice number
   - QR code
   - FBR POS verification block

## Recommended server setup

Use one of these:

### Option A: Local bridge on same server

- ERP API on `4310`
- fiscalization bridge on `4320`
- ERP config `Service / API URL = http://127.0.0.1:4320`

### Option B: Separate LAN service

- bridge installed on another machine inside LAN
- ERP config points to LAN IP

## Recommended operations policy

- do not print a final FBR invoice if fiscalization failed
- use retry before handing the bill to the customer
- monitor service uptime
- keep vendor credentials secure

## What is still needed from your side

To complete live production installation, we still need one of these:

1. the actual fiscalization service installer/package
2. vendor integration manual
3. exact API contract from your FBR bridge provider
4. credentials:
   - API key / secret
   - access token
   - outlet identifiers
   - any certificate or secret required by the service

## Notes

- The ERP-side integration has already been wired.
- The missing piece is the real external fiscalization runtime.
- If your vendor provides a Windows service, Linux daemon, Docker image, or EXE installer, this document is the checklist for attaching it to the ERP.
