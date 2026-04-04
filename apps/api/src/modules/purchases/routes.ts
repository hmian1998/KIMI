import {
  FinancialDirection,
  FinancialSource,
  InventoryTxnType,
  Prisma,
  PrismaClient,
  PurchaseCancellationRequestStatus,
  PurchaseReturnRequestStatus,
  PurchasePaymentStatus,
  PurchaseOrderStatus,
  VoucherCancellationStatus,
  VoucherCancellationType
} from '@prisma/client';
import dayjs from 'dayjs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { createFinancialEntry } from '../../utils/financial.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { calculatePurchaseSettlement, computePurchasePaymentStatus } from '../../utils/purchase-settlement.js';
import {
  buildBrandProfile,
  buildTrackingCode,
  buildTrackingUrl,
  createPrintLog,
  formatMoney,
  renderThermalReceiptPage
} from '../../utils/thermal-print.js';

const purchaseDraftSchema = z.object({
  shopId: z.string().uuid(),
  supplierId: z.string().uuid(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        quantity: z.coerce.number().int().min(1),
        unitCost: z.coerce.number().positive()
      })
    )
    .min(1, 'At least one product line is required')
});

const purchaseSubmitSchema = z.object({
  ahlOrderNo: z.string().min(1).max(80),
  paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'ONLINE', 'CREDIT'])
});

const draftOrderItemSchema = z.object({
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  unitCost: z.coerce.number().positive()
});

const draftOrderItemUpdateSchema = z.object({
  quantity: z.coerce.number().int().min(1),
  unitCost: z.coerce.number().positive()
});

const receiveSchema = z.object({
  doNo: z.string().trim().min(1).max(80),
  notes: z.string().trim().min(8, 'Receive note is required').max(500),
  receivedItems: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        receivedQty: z.coerce.number().int().min(1)
      })
    )
    .min(1, 'At least one line is required for receiving')
});

const purchaseCancellationRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500)
});

const purchaseReturnRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500),
  items: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantity: z.coerce.number().int().min(1)
      })
    )
    .min(1, 'Select at least one purchase line to return')
});

const purchaseCancellationReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required when rejecting a purchase cancellation.'
      });
    }
  });

const purchaseReturnReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required when rejecting a supplier return.'
      });
    }
  });

const orderListQuerySchema = z.object({
  shopId: z.string().uuid(),
  query: z.string().trim().max(120).optional()
});

const registerQuerySchema = z.object({
  shopId: z.string().uuid(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  query: z.string().trim().max(120).optional()
});

const voucherListQuerySchema = z.object({
  shopId: z.string().uuid(),
  query: z.string().trim().max(120).optional()
});

const MAX_CODE_RETRIES = 12;
const MAIN_PURCHASE_SHOP_CODE = 'MAIN';
const SUPPLIER_PAYMENT_TREASURY_GROUP_CODES = ['CASH', 'CASH_ADMIN', 'MMM', 'MHM'] as const;
const SUPPLIER_PAYMENT_TREASURY_MAJOR_ACCOUNT_CODES = ['CASH_ADMIN', 'MMM', 'MHM'] as const;

type PurchaseOrderWithRelations = Prisma.PurchaseOrderGetPayload<{
  include: {
    supplier: true;
    items: { include: { part: true } };
    deliveries: {
      include: {
        receivedBy: { select: { id: true; fullName: true; username: true } };
        items: true;
      };
    };
    submittedBy: { select: { id: true; fullName: true; username: true } };
  };
}>;

function isOrderNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('orderNo');
  }

  if (typeof target === 'string') {
    return target.includes('orderNo');
  }

  return false;
}

function normalizeDoNo(value: string): string {
  return value.trim().toUpperCase();
}

function normalizeAhlOrderNo(value: string): string {
  return value.trim().toUpperCase();
}

async function assertMainStorePurchasingShop(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { code: true, name: true }
  });
  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  if (shop.code !== MAIN_PURCHASE_SHOP_CODE) {
    throw new HttpError(
      403,
      `Purchasing is allowed only in Main Store (${MAIN_PURCHASE_SHOP_CODE}). Current shop: ${shop.code} - ${shop.name}`
    );
  }
}

function computeOrderQuantities(order: {
  items: Array<{ quantity: number; receivedQty: number; returnedQty?: number }>;
  deliveries: Array<{ doNo: string; receivedAt: Date }>;
}) {
  const orderedQty = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const receivedQty = order.items.reduce((sum, item) => sum + item.receivedQty, 0);
  const returnedQty = order.items.reduce((sum, item) => sum + Number(item.returnedQty ?? 0), 0);
  const pendingQty = Math.max(orderedQty - receivedQty, 0);
  const returnableQty = order.items.reduce(
    (sum, item) => sum + Math.max(Number(item.receivedQty ?? 0) - Number(item.returnedQty ?? 0), 0),
    0
  );
  const sortedDeliveries = [...order.deliveries].sort(
    (first, second) => dayjs(second.receivedAt).valueOf() - dayjs(first.receivedAt).valueOf()
  );

  return {
    orderedQty,
    receivedQty,
    returnedQty,
    pendingQty,
    returnableQty,
    deliveryCount: order.deliveries.length,
    lastDoNo: sortedDeliveries[0]?.doNo ?? null
  };
}

function buildSupplierPaymentVoucherWhere(
  shopId: string,
  purchaseOrderId?: string
): Prisma.FinancialTransactionWhereInput {
  return {
    shopId,
    source: FinancialSource.PURCHASE,
    direction: FinancialDirection.CREDIT,
    ...(purchaseOrderId ? { sourceRefId: purchaseOrderId } : {}),
    OR: [
      { accountHead: { code: { in: [...SUPPLIER_PAYMENT_TREASURY_GROUP_CODES] } } },
      {
        accountHead: {
          parentAccountHead: {
            code: { in: [...SUPPLIER_PAYMENT_TREASURY_MAJOR_ACCOUNT_CODES] }
          }
        }
      }
    ]
  };
}

function buildPurchaseOrderLineAuditSummary(
  items: Array<{
    part: { code: string; name: string };
    quantity: number | Prisma.Decimal;
    unitCost: number | Prisma.Decimal;
    lineTotal: number | Prisma.Decimal;
  }>
) {
  return items.map((item) => ({
    partCode: item.part.code,
    partName: item.part.name,
    quantity: Number(item.quantity),
    unitCost: Number(item.unitCost),
    lineTotal: Number(item.lineTotal)
  }));
}

function toOrderResponse<
  T extends {
    items: Array<{ quantity: number; receivedQty: number }>;
    deliveries: Array<{ doNo: string; receivedAt: Date }>;
  }
>(order: T) {
  return {
    ...order,
    ...computeOrderQuantities(order)
  };
}

async function getLatestPurchaseCancellationMap(
  tx: Prisma.TransactionClient | PrismaClient,
  orderIds: string[]
) {
  if (!orderIds.length) {
    return new Map<
      string,
      {
        id: string;
        status: PurchaseCancellationRequestStatus;
        reason: string;
        reviewNotes: string | null;
        requestedAt: Date;
        reviewedAt: Date | null;
      }
    >();
  }

  const requests = await tx.purchaseCancellationRequest.findMany({
    where: {
      purchaseOrderId: { in: orderIds }
    },
    select: {
      id: true,
      purchaseOrderId: true,
      status: true,
      reason: true,
      reviewNotes: true,
      requestedAt: true,
      reviewedAt: true
    },
    orderBy: [{ requestedAt: 'desc' }]
  });

  const latestByOrderId = new Map<
    string,
    {
      id: string;
      status: PurchaseCancellationRequestStatus;
      reason: string;
      reviewNotes: string | null;
      requestedAt: Date;
      reviewedAt: Date | null;
    }
  >();

  for (const request of requests) {
    if (!latestByOrderId.has(request.purchaseOrderId)) {
      latestByOrderId.set(request.purchaseOrderId, request);
    }
  }

  return latestByOrderId;
}

async function getLatestPurchaseCancellationRequest(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string
) {
  return tx.purchaseCancellationRequest.findFirst({
    where: { purchaseOrderId },
    orderBy: [{ requestedAt: 'desc' }],
    include: {
      requestedBy: { select: { id: true, fullName: true, username: true } },
      reviewedBy: { select: { id: true, fullName: true, username: true } }
    }
  });
}

async function getLatestPurchaseReturnMap(
  tx: Prisma.TransactionClient | PrismaClient,
  orderIds: string[]
) {
  if (!orderIds.length) {
    return new Map<
      string,
      {
        id: string;
        status: PurchaseReturnRequestStatus;
        reason: string;
        reviewNotes: string | null;
        requestedAt: Date;
        reviewedAt: Date | null;
        requestAmount: Prisma.Decimal;
      }
    >();
  }

  const requests = await tx.purchaseReturnRequest.findMany({
    where: {
      purchaseOrderId: { in: orderIds }
    },
    select: {
      id: true,
      purchaseOrderId: true,
      status: true,
      reason: true,
      reviewNotes: true,
      requestedAt: true,
      reviewedAt: true,
      requestAmount: true
    },
    orderBy: [{ requestedAt: 'desc' }]
  });

  const latestByOrderId = new Map<
    string,
    {
      id: string;
      status: PurchaseReturnRequestStatus;
      reason: string;
      reviewNotes: string | null;
      requestedAt: Date;
      reviewedAt: Date | null;
      requestAmount: Prisma.Decimal;
    }
  >();

  for (const request of requests) {
    if (!latestByOrderId.has(request.purchaseOrderId)) {
      latestByOrderId.set(request.purchaseOrderId, request);
    }
  }

  return latestByOrderId;
}

async function getLatestPurchaseReturnRequest(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string
) {
  return tx.purchaseReturnRequest.findFirst({
    where: { purchaseOrderId },
    orderBy: [{ requestedAt: 'desc' }],
    include: {
      items: {
        include: {
          part: { select: { id: true, code: true, name: true } }
        }
      },
      requestedBy: { select: { id: true, fullName: true, username: true } },
      reviewedBy: { select: { id: true, fullName: true, username: true } }
    }
  });
}

async function countActiveSupplierPaymentVouchers(
  tx: Prisma.TransactionClient | PrismaClient,
  shopId: string,
  purchaseOrderId: string
) {
  const vouchers = await tx.financialTransaction.findMany({
    where: buildSupplierPaymentVoucherWhere(shopId, purchaseOrderId),
    select: { id: true }
  });

  if (!vouchers.length) {
    return 0;
  }

  const approvedCancellations = await tx.voucherCancellationRequest.findMany({
    where: {
      voucherType: VoucherCancellationType.SUPPLIER_PAYMENT,
      voucherId: { in: vouchers.map((voucher) => voucher.id) },
      status: VoucherCancellationStatus.APPROVED
    },
    select: { voucherId: true }
  });

  const cancelledVoucherIds = new Set(approvedCancellations.map((request) => request.voucherId));
  return vouchers.filter((voucher) => !cancelledVoucherIds.has(voucher.id)).length;
}

async function assertPurchaseOrderCancelable(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string
) {
  const order = await tx.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      supplier: true,
      items: true,
      deliveries: true
    }
  });

  if (!order) {
    throw new HttpError(404, 'Purchase order not found');
  }

  if (order.status === PurchaseOrderStatus.DRAFT) {
    throw new HttpError(409, 'Draft purchase orders are not recorded yet. Edit the draft instead of requesting cancellation.');
  }

  if (order.status === PurchaseOrderStatus.CANCELLED) {
    throw new HttpError(409, `${order.orderNo} is already cancelled.`);
  }

  if (order.items.some((item) => Number(item.receivedQty ?? 0) > 0) || order.deliveries.length > 0) {
    throw new HttpError(409, `${order.orderNo} already has delivery activity. Use a supplier return flow instead of purchase cancellation.`);
  }

  const activeSupplierPaymentVoucherCount = await countActiveSupplierPaymentVouchers(tx, order.shopId, order.id);
  if (activeSupplierPaymentVoucherCount > 0 || Number(order.prepaymentAmount ?? 0) > 0) {
    throw new HttpError(409, `${order.orderNo} has supplier payment activity. Cancel or reverse those vouchers before cancelling the purchase order.`);
  }

  return order;
}

async function assertNoPendingPurchaseCancellationRequest(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string,
  orderNo: string
) {
  const pendingRequest = await tx.purchaseCancellationRequest.findFirst({
    where: {
      purchaseOrderId,
      status: PurchaseCancellationRequestStatus.REQUESTED
    },
    select: { id: true }
  });

  if (pendingRequest) {
    throw new HttpError(409, `${orderNo} already has a pending cancellation approval.`);
  }
}

async function assertNoPendingPurchaseReturnRequest(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string,
  orderNo: string
) {
  const pendingRequest = await tx.purchaseReturnRequest.findFirst({
    where: {
      purchaseOrderId,
      status: PurchaseReturnRequestStatus.REQUESTED
    },
    select: { id: true }
  });

  if (pendingRequest) {
    throw new HttpError(409, `${orderNo} already has a pending supplier return approval.`);
  }
}

async function assertPurchaseOrderReturnable(
  tx: Prisma.TransactionClient | PrismaClient,
  purchaseOrderId: string
) {
  const order = await tx.purchaseOrder.findUnique({
    where: { id: purchaseOrderId },
    include: {
      supplier: true,
      items: {
        include: {
          part: true
        }
      },
      deliveries: true
    }
  });

  if (!order) {
    throw new HttpError(404, 'Purchase order not found');
  }

  if (order.status === PurchaseOrderStatus.DRAFT) {
    throw new HttpError(409, 'Draft purchase orders cannot go through supplier return.');
  }

  if (order.status === PurchaseOrderStatus.CANCELLED) {
    throw new HttpError(409, `${order.orderNo} is already cancelled.`);
  }

  if (order.deliveries.length === 0 || order.items.every((item) => Number(item.receivedQty ?? 0) <= 0)) {
    throw new HttpError(409, `${order.orderNo} has no received stock to return.`);
  }

  if (order.items.every((item) => Math.max(Number(item.receivedQty ?? 0) - Number(item.returnedQty ?? 0), 0) <= 0)) {
    throw new HttpError(409, `${order.orderNo} has no remaining received quantity available for supplier return.`);
  }

  const pendingCancellation = await tx.purchaseCancellationRequest.findFirst({
    where: {
      purchaseOrderId: order.id,
      status: PurchaseCancellationRequestStatus.REQUESTED
    },
    select: { id: true }
  });
  if (pendingCancellation) {
    throw new HttpError(409, `${order.orderNo} already has a pending cancellation approval.`);
  }

  return order;
}

async function getPurchaseOrderForResponse(tx: Prisma.TransactionClient | PrismaClient, orderId: string) {
  return tx.purchaseOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      supplier: true,
      submittedBy: { select: { id: true, fullName: true, username: true } },
      items: { include: { part: true } },
      deliveries: {
        include: {
          receivedBy: { select: { id: true, fullName: true, username: true } },
          items: true
        },
        orderBy: { receivedAt: 'desc' }
      }
    }
  });
}

function assertDraftOrderEditable(order: { status: PurchaseOrderStatus }) {
  if (order.status !== PurchaseOrderStatus.DRAFT) {
    throw new HttpError(400, `Only draft orders can be edited (current status: ${order.status})`);
  }
}

async function recalcDraftOrderTotal(tx: Prisma.TransactionClient, orderId: string) {
  const totals = await tx.purchaseOrderItem.aggregate({
    where: { purchaseOrderId: orderId },
    _sum: { lineTotal: true }
  });

  await tx.purchaseOrder.update({
    where: { id: orderId },
    data: { totalAmount: totals._sum.lineTotal ?? 0 }
  });
}

function escapeCsvValue(value: string | number): string {
  const text = String(value ?? '');
  if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function buildRegisterCsv(rows: Array<Record<string, unknown>>): string {
  const columns = [
    'invoice',
    'date',
    'status',
    'ahl_order_no',
    'supplier',
    'amount',
    'returned_amount',
    'net_amount',
    'prepayment',
    'supplier_credit',
    'payment_status',
    'ordered_qty',
    'received_qty',
    'returned_qty',
    'returnable_qty',
    'pending_qty',
    'deliveries',
    'last_do_no'
  ];

  const lines = [columns.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.invoice ?? '',
        row.date ?? '',
        row.status ?? '',
        row.ahlOrderNo ?? '',
        row.supplier ?? '',
        Number(row.amount ?? 0).toFixed(2),
        Number(row.returnedAmount ?? 0).toFixed(2),
        Number(row.netAmount ?? 0).toFixed(2),
        Number(row.prepayment ?? 0).toFixed(2),
        Number(row.supplierCreditAmount ?? 0).toFixed(2),
        row.paymentStatus ?? '',
        row.orderedQty ?? 0,
        row.receivedQty ?? 0,
        row.returnedQty ?? 0,
        row.returnableQty ?? 0,
        row.pendingQty ?? 0,
        row.deliveries ?? 0,
        row.lastDoNo ?? ''
      ]
        .map((value) => escapeCsvValue(typeof value === 'number' ? value : String(value ?? '')))
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\n')}\n`;
}

function renderRegisterPrintPage(shopName: string, rows: Array<Record<string, unknown>>) {
  const bodyRows = rows
    .map(
      (row) => `
      <tr>
        <td>${row.invoice ?? ''}</td>
        <td>${row.date ?? ''}</td>
        <td>${row.status ?? ''}</td>
        <td>${row.ahlOrderNo ?? '-'}</td>
        <td>${row.supplier ?? '-'}</td>
        <td class="num">${Number(row.amount ?? 0).toFixed(2)}</td>
        <td class="num">${Number(row.returnedAmount ?? 0).toFixed(2)}</td>
        <td class="num">${Number(row.netAmount ?? 0).toFixed(2)}</td>
        <td class="num">${Number(row.prepayment ?? 0).toFixed(2)}</td>
        <td class="num">${Number(row.supplierCreditAmount ?? 0).toFixed(2)}</td>
        <td>${row.paymentStatus ?? ''}</td>
        <td class="num">${Number(row.orderedQty ?? 0)}</td>
        <td class="num">${Number(row.receivedQty ?? 0)}</td>
        <td class="num">${Number(row.returnedQty ?? 0)}</td>
        <td class="num">${Number(row.returnableQty ?? 0)}</td>
        <td class="num">${Number(row.pendingQty ?? 0)}</td>
        <td class="num">${Number(row.deliveries ?? 0)}</td>
        <td>${row.lastDoNo ?? '-'}</td>
      </tr>
    `
    )
    .join('');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Purchase Register</title>
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 100%; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; }
      .title { font-size: 20px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      table { width: 100%; border-collapse: collapse; }
      th, td { border: 1px solid #ddd; padding: 6px; font-size: 11px; }
      th { background: #f7f7f7; text-align: left; }
      .num { text-align: right; }
    </style>
  </head>
  <body>
    <div class="sheet">
      <div class="head">
        <h1 class="title">Purchase Register</h1>
        <div class="muted">${shopName} | Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Date</th>
            <th>Status</th>
            <th>AHL</th>
            <th>Supplier</th>
            <th>Amount</th>
            <th>Returned</th>
            <th>Net</th>
            <th>Paid</th>
            <th>Supplier Credit</th>
            <th>Payment Status</th>
            <th>Ordered</th>
            <th>Received</th>
            <th>Returned Qty</th>
            <th>Returnable</th>
            <th>Pending</th>
            <th>Deliveries</th>
            <th>Last DO</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function escapeHtml(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderPurchaseOrderPrintPage(
  shopName: string,
  order: PurchaseOrderWithRelations,
  vouchers: Array<{
    transactionNo: string;
    transactionDate: Date;
    amount: Prisma.Decimal | number;
    description: string;
  }>,
  latestCancellation?: {
    status: PurchaseCancellationRequestStatus;
    reason: string;
    reviewNotes: string | null;
  } | null,
  latestReturn?: {
    status: PurchaseReturnRequestStatus;
    reason: string;
    reviewNotes: string | null;
    requestAmount: Prisma.Decimal | number;
  } | null
) {
  const quantities = computeOrderQuantities(order);
  const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
  const isCancelled = order.status === PurchaseOrderStatus.CANCELLED;
  const watermark = isCancelled ? '<div class="watermark"><span>CANCELLED</span></div>' : '';
  const banners = [
    latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
      ? `<div class="status-banner status-banner--warning">Cancellation request is pending approval for ${escapeHtml(order.orderNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
      : latestCancellation?.status === PurchaseCancellationRequestStatus.REJECTED
        ? `<div class="status-banner status-banner--muted">Cancellation request was rejected for ${escapeHtml(order.orderNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
        : null,
    latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
      ? `<div class="status-banner status-banner--warning">Supplier return is pending approval for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}. Reason: ${escapeHtml(latestReturn.reason)}</div>`
      : latestReturn?.status === PurchaseReturnRequestStatus.REJECTED
        ? `<div class="status-banner status-banner--muted">Supplier return request was rejected for ${escapeHtml(order.orderNo)}.${latestReturn.reviewNotes ? ` Review: ${escapeHtml(latestReturn.reviewNotes)}` : ''}</div>`
        : latestReturn?.status === PurchaseReturnRequestStatus.APPROVED
          ? `<div class="status-banner status-banner--muted">Latest supplier return was approved for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}.</div>`
          : null
  ]
    .filter(Boolean)
    .join('');
  const lineRows = order.items
    .map((item) => {
      const pending = Math.max(item.quantity - item.receivedQty, 0);
      const returned = Number(item.returnedQty ?? 0);
      const returnable = Math.max(Number(item.receivedQty ?? 0) - returned, 0);
      return `
        <tr>
          <td>${escapeHtml(item.part.code)}</td>
          <td>${escapeHtml(item.part.name)}</td>
          <td class="num">${Number(item.quantity).toFixed(2)}</td>
          <td class="num">${Number(item.unitCost).toFixed(2)}</td>
          <td class="num">${Number(item.lineTotal).toFixed(2)}</td>
          <td class="num">${Number(item.receivedQty).toFixed(2)}</td>
          <td class="num">${returned.toFixed(2)}</td>
          <td class="num">${returnable.toFixed(2)}</td>
          <td class="num">${Number(pending).toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  const deliveryRows = order.deliveries
    .map(
      (delivery) => `
        <tr>
          <td>${escapeHtml(delivery.doNo)}</td>
          <td>${dayjs(delivery.receivedAt).format('YYYY-MM-DD HH:mm')}</td>
          <td class="num">${Number(delivery.totalReceivedQty).toFixed(2)}</td>
          <td>${escapeHtml(delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-')}</td>
          <td>${escapeHtml(delivery.notes ?? '-')}</td>
        </tr>
      `
    )
    .join('');

  const voucherRows = vouchers
    .map(
      (voucher) => `
        <tr>
          <td>${escapeHtml(voucher.transactionNo)}</td>
          <td>${dayjs(voucher.transactionDate).format('YYYY-MM-DD HH:mm')}</td>
          <td class="num">${Number(voucher.amount ?? 0).toFixed(2)}</td>
          <td>${escapeHtml(voucher.description)}</td>
        </tr>
      `
    )
    .join('');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Purchase Order ${escapeHtml(order.orderNo)}</title>
    <style>
      @page { size: A4 portrait; margin: 10mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 100%; position: relative; isolation: isolate; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; gap: 12px; }
      .title { font-size: 20px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .meta, .grid { width: 100%; border-collapse: collapse; margin-top: 10px; }
      .meta td, .meta th, .grid td, .grid th { border: 1px solid #ddd; padding: 6px; font-size: 12px; vertical-align: top; }
      .meta th, .grid th { background: #f7f7f7; text-align: left; }
      .num { text-align: right; }
      .section-title { margin: 14px 0 6px; font-size: 14px; font-weight: 700; }
      .totals { width: 300px; margin-left: auto; border-collapse: collapse; margin-top: 10px; }
      .totals td { border: 1px solid #ddd; padding: 6px; font-size: 12px; }
      .totals .label { background: #f7f7f7; font-weight: 600; }
      .status-banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
      .status-banner--warning { background: #fff7e6; border: 1px solid #ffd591; color: #ad6800; }
      .status-banner--muted { background: #fafafa; border: 1px solid #d9d9d9; color: #595959; }
      .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
      .watermark span { transform: rotate(-24deg); font-size: 82px; font-weight: 800; letter-spacing: 6px; opacity: 0.08; color: #cf1322; border: 5px solid rgba(207, 19, 34, 0.18); padding: 12px 20px; border-radius: 18px; }
    </style>
  </head>
  <body>
    <div class="sheet">
      ${watermark}
      ${banners}
      <div class="head">
        <div>
          <h1 class="title">Purchase Order ${escapeHtml(order.orderNo)}</h1>
          <div class="muted">${escapeHtml(shopName)}</div>
        </div>
        <div class="muted">Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>

      <table class="meta">
        <tr>
          <th>Status</th>
          <td>${escapeHtml(order.status)}</td>
          <th>Order Date</th>
          <td>${dayjs(order.orderDate).format('YYYY-MM-DD HH:mm')}</td>
        </tr>
        <tr>
          <th>Supplier</th>
          <td>${escapeHtml(`${order.supplier.code} - ${order.supplier.name}`)}</td>
          <th>AHL Order No</th>
          <td>${escapeHtml(order.ahlOrderNo ?? '-')}</td>
        </tr>
        <tr>
          <th>Payment Method</th>
          <td>${escapeHtml(order.paymentMethod ?? '-')}</td>
          <th>Payment Status</th>
          <td>${escapeHtml(order.paymentStatus ?? '-')}</td>
        </tr>
        <tr>
          <th>Submitted By</th>
          <td>${escapeHtml(order.submittedBy?.fullName ?? order.submittedBy?.username ?? '-')}</td>
          <th>Notes</th>
          <td>${escapeHtml(order.notes ?? '-')}</td>
        </tr>
      </table>

      <div class="section-title">Order Lines</div>
      <table class="grid">
        <thead>
          <tr>
            <th>Part Code</th>
            <th>Part Name</th>
            <th>Qty</th>
            <th>Unit Cost</th>
            <th>Line Total</th>
            <th>Received</th>
            <th>Returned</th>
            <th>Returnable</th>
            <th>Pending</th>
          </tr>
        </thead>
        <tbody>${lineRows}</tbody>
      </table>

      <table class="totals">
        <tr><td class="label">Order Total</td><td class="num">${settlement.totalAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Returned Amount</td><td class="num">${settlement.returnedAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Net Purchase</td><td class="num">${settlement.netAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Paid So Far</td><td class="num">${settlement.paidAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Outstanding Payable</td><td class="num">${settlement.payableAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Supplier Credit</td><td class="num">${settlement.supplierCreditAmount.toFixed(2)}</td></tr>
        <tr><td class="label">Ordered Qty</td><td class="num">${Number(quantities.orderedQty).toFixed(2)}</td></tr>
        <tr><td class="label">Received Qty</td><td class="num">${Number(quantities.receivedQty).toFixed(2)}</td></tr>
        <tr><td class="label">Returned Qty</td><td class="num">${Number(quantities.returnedQty).toFixed(2)}</td></tr>
        <tr><td class="label">Returnable Qty</td><td class="num">${Number(quantities.returnableQty).toFixed(2)}</td></tr>
        <tr><td class="label">Pending Qty</td><td class="num">${Number(quantities.pendingQty).toFixed(2)}</td></tr>
      </table>

      <div class="section-title">Receiving History</div>
      <table class="grid">
        <thead>
          <tr>
            <th>DO No</th>
            <th>Received At</th>
            <th>Qty</th>
            <th>Operator</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>${deliveryRows || '<tr><td colspan="5">No delivery entries yet</td></tr>'}</tbody>
      </table>

      <div class="section-title">Related Financial Entries</div>
      <table class="grid">
        <thead>
          <tr>
            <th>Voucher No</th>
            <th>Date</th>
            <th>Amount</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>${voucherRows || '<tr><td colspan="4">No supplier payment voucher posted from Finance yet</td></tr>'}</tbody>
      </table>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function renderPurchaseDeliveryPrintPage(
  shopName: string,
  order: PurchaseOrderWithRelations,
  delivery: Prisma.PurchaseDeliveryGetPayload<{
    include: {
      receivedBy: { select: { id: true; fullName: true; username: true } };
      items: {
        include: {
          part: true;
          purchaseOrderItem: true;
        };
      };
    };
  }>
) {
  const deliveriesInSequence = [...order.deliveries].sort((first, second) => {
    const receivedDiff = dayjs(first.receivedAt).valueOf() - dayjs(second.receivedAt).valueOf();
    if (receivedDiff !== 0) {
      return receivedDiff;
    }
    const createdDiff = dayjs(first.createdAt).valueOf() - dayjs(second.createdAt).valueOf();
    if (createdDiff !== 0) {
      return createdDiff;
    }
    return first.id.localeCompare(second.id);
  });

  const cumulativeReceivedByOrderItemId = new Map<string, number>();
  for (const queuedDelivery of deliveriesInSequence) {
    for (const queuedItem of queuedDelivery.items) {
      cumulativeReceivedByOrderItemId.set(
        queuedItem.purchaseOrderItemId,
        Number(cumulativeReceivedByOrderItemId.get(queuedItem.purchaseOrderItemId) ?? 0) + Number(queuedItem.receivedQty)
      );
    }

    if (queuedDelivery.id === delivery.id) {
      break;
    }
  }

  const deliveryTotalAmount = delivery.items.reduce(
    (sum, item) => sum + Number(item.purchaseOrderItem.unitCost) * Number(item.receivedQty),
    0
  );
  const pendingAfterThisReceiveTotal = delivery.items.reduce((sum, item) => {
    const cumulativeReceived = Number(cumulativeReceivedByOrderItemId.get(item.purchaseOrderItemId) ?? 0);
    const pendingAfterThisReceive = Math.max(0, Number(item.purchaseOrderItem.quantity) - cumulativeReceived);
    return sum + pendingAfterThisReceive;
  }, 0);

  const itemRows = delivery.items
    .map((item) => {
      const cumulativeReceived = Number(cumulativeReceivedByOrderItemId.get(item.purchaseOrderItemId) ?? 0);
      const pendingAfterThisReceive = Math.max(0, Number(item.purchaseOrderItem.quantity) - cumulativeReceived);
      return `
        <tr>
          <td>${escapeHtml(item.part.code)}</td>
          <td>${escapeHtml(item.part.name)}</td>
          <td class="num">${Number(item.purchaseOrderItem.quantity).toFixed(2)}</td>
          <td class="num">${Number(item.purchaseOrderItem.unitCost).toFixed(2)}</td>
          <td class="num">${Number(item.receivedQty).toFixed(2)}</td>
          <td class="num">${pendingAfterThisReceive.toFixed(2)}</td>
          <td class="num">${(Number(item.purchaseOrderItem.unitCost) * Number(item.receivedQty)).toFixed(2)}</td>
        </tr>
      `;
    })
    .join('');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Purchase Receiving ${escapeHtml(delivery.doNo)}</title>
    <style>
      @page { size: A4 portrait; margin: 10mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 100%; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; gap: 12px; }
      .title { font-size: 20px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .meta, .grid { width: 100%; border-collapse: collapse; margin-top: 10px; }
      .meta td, .meta th, .grid td, .grid th { border: 1px solid #ddd; padding: 6px; font-size: 12px; vertical-align: top; }
      .meta th, .grid th { background: #f7f7f7; text-align: left; }
      .num { text-align: right; }
    </style>
  </head>
  <body>
    <div class="sheet">
      <div class="head">
        <div>
          <h1 class="title">Purchase Receiving ${escapeHtml(delivery.doNo)}</h1>
          <div class="muted">${escapeHtml(shopName)}</div>
        </div>
        <div class="muted">Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>

      <table class="meta">
        <tr>
          <th>Order No</th>
          <td>${escapeHtml(order.orderNo)}</td>
          <th>Status</th>
          <td>${escapeHtml(order.status)}</td>
        </tr>
        <tr>
          <th>Supplier</th>
          <td>${escapeHtml(`${order.supplier.code} - ${order.supplier.name}`)}</td>
          <th>Received At</th>
          <td>${dayjs(delivery.receivedAt).format('YYYY-MM-DD HH:mm')}</td>
        </tr>
        <tr>
          <th>Received By</th>
          <td>${escapeHtml(delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-')}</td>
          <th>Notes</th>
          <td>${escapeHtml(delivery.notes ?? '-')}</td>
        </tr>
        <tr>
          <th>Current Receive Amount</th>
          <td class="num">${deliveryTotalAmount.toFixed(2)}</td>
          <th>Total Receive Qty</th>
          <td class="num">${delivery.items.reduce((sum, item) => sum + Number(item.receivedQty), 0).toFixed(2)}</td>
        </tr>
        <tr>
          <th>Pending After This Receive</th>
          <td class="num">${pendingAfterThisReceiveTotal.toFixed(2)}</td>
          <th>DO No</th>
          <td>${escapeHtml(delivery.doNo)}</td>
        </tr>
      </table>

      <table class="grid">
        <thead>
          <tr>
            <th>Part Code</th>
            <th>Part Name</th>
            <th>Ordered Qty</th>
            <th>Unit Cost</th>
            <th>Received Now</th>
            <th>Pending After This Receive</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>${itemRows || '<tr><td colspan="7">No received items</td></tr>'}</tbody>
        <tfoot>
          <tr>
            <td colspan="5" class="num" style="font-weight:700;">Current Receive Total</td>
            <td class="num" style="font-weight:700;">${pendingAfterThisReceiveTotal.toFixed(2)}</td>
            <td class="num" style="font-weight:700;">${deliveryTotalAmount.toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function renderPurchasePaymentRequestPrintPage(
  shopName: string,
  order: PurchaseOrderWithRelations,
  vouchers: Array<{
    transactionNo: string;
    transactionDate: Date;
    amount: Prisma.Decimal | number;
    description: string;
  }>,
  latestCancellation?: {
    status: PurchaseCancellationRequestStatus;
    reason: string;
    reviewNotes: string | null;
  } | null,
  latestReturn?: {
    status: PurchaseReturnRequestStatus;
    reason: string;
    reviewNotes: string | null;
    requestAmount: Prisma.Decimal | number;
  } | null
) {
  const latestVoucher = vouchers[0] ?? null;
  const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
  const paidAmount = settlement.paidAmount;
  const requestedAmount = settlement.payableAmount;
  const isCancelled = order.status === PurchaseOrderStatus.CANCELLED;
  const watermark = isCancelled ? '<div class="watermark"><span>CANCELLED</span></div>' : '';
  const statusBanner = [
    latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
      ? `<div class="status-banner status-banner--warning">Cancellation request is pending approval for ${escapeHtml(order.orderNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
      : latestCancellation?.status === PurchaseCancellationRequestStatus.REJECTED
        ? `<div class="status-banner status-banner--muted">Cancellation request was rejected for ${escapeHtml(order.orderNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
        : null,
    latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
      ? `<div class="status-banner status-banner--warning">Supplier return is pending approval for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}. Reason: ${escapeHtml(latestReturn.reason)}</div>`
      : latestReturn?.status === PurchaseReturnRequestStatus.REJECTED
        ? `<div class="status-banner status-banner--muted">Supplier return request was rejected for ${escapeHtml(order.orderNo)}.${latestReturn.reviewNotes ? ` Review: ${escapeHtml(latestReturn.reviewNotes)}` : ''}</div>`
        : latestReturn?.status === PurchaseReturnRequestStatus.APPROVED
          ? `<div class="status-banner status-banner--muted">Latest supplier return was approved for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}.</div>`
          : null
  ]
    .filter(Boolean)
    .join('');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Payment Request ${escapeHtml(order.orderNo)}</title>
    <style>
      @page { size: A4 portrait; margin: 10mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 100%; position: relative; isolation: isolate; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; gap: 12px; }
      .title { font-size: 20px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .meta, .totals, .grid { width: 100%; border-collapse: collapse; margin-top: 10px; }
      .meta td, .meta th, .totals td, .totals th, .grid td, .grid th { border: 1px solid #ddd; padding: 6px; font-size: 12px; vertical-align: top; }
      .meta th, .totals th, .grid th { background: #f7f7f7; text-align: left; }
      .num { text-align: right; }
      .section-title { margin: 14px 0 6px; font-size: 14px; font-weight: 700; }
      .signature { margin-top: 28px; display: grid; grid-template-columns: 1fr 1fr; gap: 30px; }
      .signature .box { border-top: 1px solid #444; padding-top: 6px; font-size: 12px; }
      .status-banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
      .status-banner--warning { background: #fff7e6; border: 1px solid #ffd591; color: #ad6800; }
      .status-banner--muted { background: #fafafa; border: 1px solid #d9d9d9; color: #595959; }
      .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
      .watermark span { transform: rotate(-24deg); font-size: 82px; font-weight: 800; letter-spacing: 6px; opacity: 0.08; color: #cf1322; border: 5px solid rgba(207, 19, 34, 0.18); padding: 12px 20px; border-radius: 18px; }
    </style>
  </head>
  <body>
    <div class="sheet">
      ${watermark}
      ${statusBanner}
      <div class="head">
        <div>
          <h1 class="title">Supplier Payment Request</h1>
          <div class="muted">${escapeHtml(shopName)}</div>
        </div>
        <div class="muted">Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>

      <table class="meta">
        <tr>
          <th>Order No</th>
          <td>${escapeHtml(order.orderNo)}</td>
          <th>AHL Order No</th>
          <td>${escapeHtml(order.ahlOrderNo ?? '-')}</td>
        </tr>
        <tr>
          <th>Supplier</th>
          <td>${escapeHtml(`${order.supplier.code} - ${order.supplier.name}`)}</td>
          <th>Submitted At</th>
          <td>${order.submittedAt ? dayjs(order.submittedAt).format('YYYY-MM-DD HH:mm') : '-'}</td>
        </tr>
        <tr>
          <th>Payment Method</th>
          <td>${escapeHtml(order.paymentMethod ?? '-')}</td>
          <th>Payment Status</th>
          <td>${escapeHtml(order.paymentStatus ?? '-')}</td>
        </tr>
        <tr>
          <th>Requested By</th>
          <td>${escapeHtml(order.submittedBy?.fullName ?? order.submittedBy?.username ?? '-')}</td>
          <th>Notes</th>
          <td>${escapeHtml(order.notes ?? '-')}</td>
        </tr>
      </table>

      <table class="totals">
        <tr>
          <th>Order Total</th>
          <td class="num">${settlement.totalAmount.toFixed(2)}</td>
        </tr>
        <tr>
          <th>Returned Amount</th>
          <td class="num">${settlement.returnedAmount.toFixed(2)}</td>
        </tr>
        <tr>
          <th>Net Purchase</th>
          <td class="num">${settlement.netAmount.toFixed(2)}</td>
        </tr>
        <tr>
          <th>Paid So Far</th>
          <td class="num">${paidAmount.toFixed(2)}</td>
        </tr>
        <tr>
          <th>Outstanding Request Amount</th>
          <td class="num">${requestedAmount.toFixed(2)}</td>
        </tr>
        <tr>
          <th>Supplier Credit</th>
          <td class="num">${settlement.supplierCreditAmount.toFixed(2)}</td>
        </tr>
      </table>

      <div class="section-title">Order Line Summary</div>
      <table class="grid">
        <thead>
          <tr>
            <th>Part Code</th>
            <th>Part Name</th>
            <th>Qty</th>
            <th>Unit Cost</th>
            <th>Line Total</th>
          </tr>
        </thead>
        <tbody>
          ${order.items
            .map(
              (item) => `
                <tr>
                  <td>${escapeHtml(item.part.code)}</td>
                  <td>${escapeHtml(item.part.name)}</td>
                  <td class="num">${Number(item.quantity).toFixed(2)}</td>
                  <td class="num">${Number(item.unitCost).toFixed(2)}</td>
                  <td class="num">${Number(item.lineTotal).toFixed(2)}</td>
                </tr>
              `
            )
            .join('')}
        </tbody>
      </table>

      <div class="section-title">Related Voucher Posting</div>
      <table class="grid">
        <thead>
          <tr>
            <th>Voucher No</th>
            <th>Date</th>
            <th>Amount</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          ${
            latestVoucher
              ? `
                <tr>
                  <td>${escapeHtml(latestVoucher.transactionNo)}</td>
                  <td>${dayjs(latestVoucher.transactionDate).format('YYYY-MM-DD HH:mm')}</td>
                  <td class="num">${Number(latestVoucher.amount ?? 0).toFixed(2)}</td>
                  <td>${escapeHtml(latestVoucher.description)}</td>
                </tr>
              `
	              : '<tr><td colspan="4">Voucher will appear here once posted from Finance</td></tr>'
          }
        </tbody>
      </table>

      <div class="signature">
        <div class="box">Prepared By</div>
        <div class="box">Approved By</div>
      </div>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function renderPurchaseVoucherPrintPage(
  shopName: string,
  voucher: {
    transactionNo: string;
    transactionDate: Date;
    description: string;
    amount: Prisma.Decimal | number;
    direction: string;
    source: string;
    accountHead: {
      code: string;
      name: string;
      type: string;
    };
    createdBy?: {
      id: string;
      fullName: string;
      username: string;
    } | null;
  },
  order?: PurchaseOrderWithRelations | null,
  latestCancellation?: {
    status: VoucherCancellationStatus;
    reason: string;
    reviewNotes?: string | null;
  } | null
) {
  const statusMarkup =
    latestCancellation?.status === VoucherCancellationStatus.APPROVED
      ? '<div class="watermark"><span>CANCELLED</span></div>'
      : latestCancellation?.status === VoucherCancellationStatus.REQUESTED
        ? `<div class="status-banner status-banner--warning">Cancellation request is pending approval for ${escapeHtml(voucher.transactionNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
        : latestCancellation?.status === VoucherCancellationStatus.REJECTED
          ? `<div class="status-banner status-banner--muted">Cancellation request was rejected for ${escapeHtml(voucher.transactionNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
          : '';
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Voucher ${escapeHtml(voucher.transactionNo)}</title>
    <style>
      @page { size: A4 portrait; margin: 10mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 100%; position: relative; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 10px; gap: 12px; }
      .title { font-size: 20px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .status-banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
      .status-banner--warning { background: #fff7e6; border: 1px solid #ffd591; color: #ad6800; }
      .status-banner--muted { background: #fafafa; border: 1px solid #d9d9d9; color: #595959; }
      .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
      .watermark span { transform: rotate(-24deg); font-size: 82px; font-weight: 800; letter-spacing: 6px; opacity: 0.08; color: #cf1322; border: 5px solid rgba(207, 19, 34, 0.18); padding: 12px 20px; border-radius: 18px; }
      .sheet > * { position: relative; z-index: 1; }
      .meta { width: 100%; border-collapse: collapse; margin-top: 10px; }
      .meta td, .meta th { border: 1px solid #ddd; padding: 6px; font-size: 12px; vertical-align: top; }
      .meta th { background: #f7f7f7; text-align: left; width: 22%; }
      .amount-box { margin-top: 14px; width: 300px; margin-left: auto; border-collapse: collapse; }
      .amount-box td { border: 1px solid #ddd; padding: 8px; font-size: 13px; }
      .amount-box .label { background: #f7f7f7; font-weight: 600; }
      .num { text-align: right; }
      .signature { margin-top: 30px; display: grid; grid-template-columns: 1fr 1fr; gap: 30px; }
      .signature .box { border-top: 1px solid #444; padding-top: 6px; font-size: 12px; }
    </style>
  </head>
  <body>
    <div class="sheet">
      ${statusMarkup}
      <div class="head">
        <div>
          <h1 class="title">Supplier Payment Voucher</h1>
          <div class="muted">${escapeHtml(shopName)}</div>
        </div>
        <div class="muted">Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>

      <table class="meta">
        <tr>
          <th>Voucher No</th>
          <td>${escapeHtml(voucher.transactionNo)}</td>
          <th>Date</th>
          <td>${dayjs(voucher.transactionDate).format('YYYY-MM-DD HH:mm')}</td>
        </tr>
        <tr>
          <th>Source</th>
          <td>${escapeHtml(voucher.source)}</td>
          <th>Direction</th>
          <td>${escapeHtml(voucher.direction)}</td>
        </tr>
        <tr>
          <th>Account Head</th>
          <td>${escapeHtml(`${voucher.accountHead.code} - ${voucher.accountHead.name}`)}</td>
          <th>Prepared By</th>
          <td>${escapeHtml(voucher.createdBy?.fullName ?? voucher.createdBy?.username ?? '-')}</td>
        </tr>
        <tr>
          <th>Purchase Order</th>
          <td>${escapeHtml(order?.orderNo ?? '-')}</td>
          <th>AHL Order No</th>
          <td>${escapeHtml(order?.ahlOrderNo ?? '-')}</td>
        </tr>
        <tr>
          <th>Supplier</th>
          <td>${escapeHtml(order ? `${order.supplier.code} - ${order.supplier.name}` : '-')}</td>
          <th>Payment Method</th>
          <td>${escapeHtml(order?.paymentMethod ?? '-')}</td>
        </tr>
        <tr>
          <th>Description</th>
          <td colspan="3">${escapeHtml(voucher.description)}</td>
        </tr>
        <tr>
          <th>Voucher Status</th>
          <td>${escapeHtml(latestCancellation?.status ?? 'ACTIVE')}</td>
          <th>Review Notes</th>
          <td>${escapeHtml(latestCancellation?.reviewNotes ?? '-')}</td>
        </tr>
      </table>

	      <table class="amount-box">
	        <tr>
	          <td class="label">Voucher Amount</td>
	          <td class="num">${Number(voucher.amount ?? 0).toFixed(2)}</td>
	        </tr>
          ${
            order
              ? `
                <tr>
                  <td class="label">Order Total</td>
                  <td class="num">${Number(order.totalAmount ?? 0).toFixed(2)}</td>
                </tr>
                <tr>
                  <td class="label">Paid So Far</td>
                  <td class="num">${Number(order.prepaymentAmount ?? 0).toFixed(2)}</td>
                </tr>
                <tr>
                  <td class="label">Outstanding Payable</td>
                  <td class="num">${Math.max(Number(order.totalAmount ?? 0) - Number(order.prepaymentAmount ?? 0), 0).toFixed(2)}</td>
                </tr>
              `
              : ''
          }
	      </table>

      <div class="signature">
        <div class="box">Prepared By</div>
        <div class="box">Approved By</div>
      </div>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function buildPurchaseOrderSearchWhere(searchTerm?: string): Prisma.PurchaseOrderWhereInput | undefined {
  if (!searchTerm) {
    return undefined;
  }

  return {
    OR: [
      { orderNo: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
      { ahlOrderNo: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
      { notes: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
      { status: { equals: searchTerm as PurchaseOrderStatus } },
      { supplier: { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
      { supplier: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
      { items: { some: { part: { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } } } },
      { items: { some: { part: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } } } },
      { deliveries: { some: { doNo: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } } },
      { submittedBy: { fullName: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
      { submittedBy: { username: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } }
    ]
  };
}

function toRegisterRows(orders: PurchaseOrderWithRelations[]) {
  return orders.map((order) => {
    const quantities = computeOrderQuantities(order);
    const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
    return {
      id: order.id,
      invoice: order.orderNo,
      date: dayjs(order.orderDate).format('YYYY-MM-DD'),
      status: order.status,
      ahlOrderNo: order.ahlOrderNo ?? '',
      supplier: `${order.supplier.code} - ${order.supplier.name}`,
      amount: settlement.totalAmount,
      returnedAmount: settlement.returnedAmount,
      netAmount: settlement.netAmount,
      prepayment: settlement.paidAmount,
      supplierCreditAmount: settlement.supplierCreditAmount,
      paymentStatus: order.paymentStatus,
      orderedQty: quantities.orderedQty,
      receivedQty: quantities.receivedQty,
      returnedQty: quantities.returnedQty,
      returnableQty: quantities.returnableQty,
      pendingQty: quantities.pendingQty,
      deliveries: quantities.deliveryCount,
      lastDoNo: quantities.lastDoNo
    };
  });
}

async function getOrdersForRegister(shopId: string, from?: string, to?: string, query?: string) {
  const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
  const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

  return prisma.purchaseOrder.findMany({
    where: {
      shopId,
      orderDate: { gte: fromDate, lte: toDate },
      ...(buildPurchaseOrderSearchWhere(query) ?? {})
    },
    include: {
      supplier: true,
      items: { include: { part: true } },
      deliveries: { include: { receivedBy: true, items: true } },
      submittedBy: { select: { id: true, fullName: true, username: true } }
    },
    orderBy: { orderDate: 'desc' }
  });
}

export const purchasesRouter = Router();
purchasesRouter.use(authRequired);

purchasesRouter.get(
  '/orders',
  validateQuery(orderListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim() : undefined;
    assertShopAccess(req, shopId);

    const orders = await prisma.purchaseOrder.findMany({
      where: {
        shopId,
        ...(buildPurchaseOrderSearchWhere(searchTerm) ?? {})
      },
      include: {
        supplier: true,
        submittedBy: { select: { id: true, fullName: true, username: true } },
        items: { include: { part: true } },
        deliveries: {
          include: {
            receivedBy: { select: { id: true, fullName: true, username: true } },
            items: true
          },
          orderBy: { receivedAt: 'desc' }
        }
      },
      orderBy: { orderDate: 'desc' }
    });
    const [latestCancellationByOrderId, latestReturnByOrderId] = await Promise.all([
      getLatestPurchaseCancellationMap(
        prisma,
        orders.map((order) => order.id)
      ),
      getLatestPurchaseReturnMap(
        prisma,
        orders.map((order) => order.id)
      )
    ]);

    res.json(
      orders.map((order) => {
        const latestCancellation = latestCancellationByOrderId.get(order.id);
        const latestReturn = latestReturnByOrderId.get(order.id);
        return {
          ...toOrderResponse(order),
          cancellationStatus: latestCancellation?.status ?? null,
          cancellationRequestId: latestCancellation?.id ?? null,
          cancellationReason: latestCancellation?.reason ?? null,
          cancellationReviewNotes: latestCancellation?.reviewNotes ?? null,
          cancellationRequestedAt: latestCancellation?.requestedAt ?? null,
          cancellationReviewedAt: latestCancellation?.reviewedAt ?? null,
          returnStatus: latestReturn?.status ?? null,
          returnRequestId: latestReturn?.id ?? null,
          returnReason: latestReturn?.reason ?? null,
          returnReviewNotes: latestReturn?.reviewNotes ?? null,
          returnRequestedAt: latestReturn?.requestedAt ?? null,
          returnReviewedAt: latestReturn?.reviewedAt ?? null,
          latestReturnAmount: latestReturn ? Number(latestReturn.requestAmount ?? 0) : null
        };
      })
    );
  })
);

purchasesRouter.get(
  '/orders/register',
  validateQuery(registerQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.query as z.infer<typeof registerQuerySchema>;
    assertShopAccess(req, query.shopId);

    const orders = await getOrdersForRegister(query.shopId, query.from, query.to, query.query);
    const rows = toRegisterRows(orders);
    res.json({ rows });
  })
);

purchasesRouter.get(
  '/orders/register/export',
  validateQuery(registerQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.query as z.infer<typeof registerQuerySchema>;
    assertShopAccess(req, query.shopId);

    const orders = await getOrdersForRegister(query.shopId, query.from, query.to, query.query);
    const rows = toRegisterRows(orders);
    const csvContent = buildRegisterCsv(rows);
    const filename = `purchase-register-${query.shopId}-${dayjs().format('YYYYMMDD-HHmmss')}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  })
);

purchasesRouter.get(
  '/orders/register/print',
  validateQuery(registerQuerySchema),
  asyncHandler(async (req, res) => {
    const query = req.query as z.infer<typeof registerQuerySchema>;
    assertShopAccess(req, query.shopId);

    const [orders, shop] = await Promise.all([
      getOrdersForRegister(query.shopId, query.from, query.to, query.query),
      prisma.shop.findUnique({
        where: { id: query.shopId },
        select: { name: true, code: true }
      })
    ]);

    const rows = toRegisterRows(orders);
    const html = renderRegisterPrintPage(shop ? `${shop.code} - ${shop.name}` : query.shopId, rows);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.get(
  '/orders/:id/print',
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        submittedBy: { select: { id: true, fullName: true, username: true } },
        items: { include: { part: true } },
        deliveries: {
          include: {
            receivedBy: { select: { id: true, fullName: true, username: true } },
            items: true
          },
          orderBy: { receivedAt: 'desc' }
        }
      }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);

    const [shop, vouchers, latestCancellation, latestReturn] = await Promise.all([
      prisma.shop.findUnique({
        where: { id: order.shopId },
        select: { code: true, name: true, address: true, phone: true, email: true }
      }),
      prisma.financialTransaction.findMany({
        where: {
          shopId: order.shopId,
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id
        },
        orderBy: { transactionDate: 'desc' },
        select: {
          transactionNo: true,
          transactionDate: true,
          amount: true,
          description: true
        }
      }),
      getLatestPurchaseCancellationRequest(prisma, order.id),
      getLatestPurchaseReturnRequest(prisma, order.id)
    ]);

    const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
    const statusMarkup =
      latestCancellation?.status === PurchaseCancellationRequestStatus.APPROVED
        ? { kind: 'muted' as const, text: `CANCELLED ${order.orderNo}` }
        : latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
          ? { kind: 'warning' as const, text: `Cancellation approval pending for ${order.orderNo}` }
          : latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
            ? { kind: 'warning' as const, text: `Supplier return approval pending for ${order.orderNo}` }
            : null;
    const trackingCode = buildTrackingCode(shop?.code, 'PURCHASE-ORDER', order.orderNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: order.shopId,
      sourceType: 'PURCHASE_ORDER',
      sourceId: order.id,
      documentRef: order.orderNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        orderNo: order.orderNo,
        supplierName: order.supplier.name,
        amount: Number(order.totalAmount ?? 0),
        status: order.status
      }
    });

    const html = await renderThermalReceiptPage({
      title: 'PURCHASE ORDER',
      brand: buildBrandProfile(shop ?? { name: 'Business ERP' }),
      metaLines: [
        `Order No: ${order.orderNo}`,
        `Date: ${dayjs(order.orderDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Supplier: ${order.supplier.code} - ${order.supplier.name}`,
        `AHL Order: ${order.ahlOrderNo ?? '-'}`,
        `Status: ${order.status}`,
        `Payment Status: ${order.paymentStatus}`,
        `Method: ${order.paymentMethod ?? '-'}`,
        `Submitted By: ${order.submittedBy?.fullName ?? order.submittedBy?.username ?? '-'}`
      ],
      sections: [
        {
          title: 'ITEM DETAIL',
          columns: [
            { label: '#' },
            { label: 'PRODUCT' },
            { label: 'QTY', align: 'right' },
            { label: 'COST', align: 'right' },
            { label: 'AMOUNT', align: 'right' }
          ],
          rows: order.items.map((item, index) => [
            String(index + 1),
            item.part.name,
            String(item.quantity),
            formatMoney(item.unitCost),
            formatMoney(item.lineTotal)
          ])
        }
      ],
      summaryLines: [
        { label: 'Order Total', value: settlement.totalAmount, emphasize: true },
        { label: 'Paid So Far', value: settlement.paidAmount },
        { label: 'Outstanding', value: settlement.payableAmount },
        { label: 'Supplier Credit', value: settlement.supplierCreditAmount }
      ],
      notes: [
        order.notes?.trim() ? `Notes: ${order.notes.trim()}` : 'Notes: -',
        latestReturn?.status ? `Latest Return: ${latestReturn.status}` : `Vouchers Posted: ${vouchers.length}`
      ],
      qrValue,
      qrCaption: 'Internal Purchase Tracking',
      trackingCode,
      statusBanner: statusMarkup
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.get(
  '/orders/:id/payment-request/print',
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        submittedBy: { select: { id: true, fullName: true, username: true } },
        items: { include: { part: true } },
        deliveries: {
          include: {
            receivedBy: { select: { id: true, fullName: true, username: true } },
            items: true
          },
          orderBy: { receivedAt: 'desc' }
        }
      }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);

    const isSubmittedOrder =
      order.status !== PurchaseOrderStatus.DRAFT &&
      Boolean(order.ahlOrderNo) &&
      Boolean(order.paymentMethod);
    if (!isSubmittedOrder) {
      throw new HttpError(400, 'Payment request print is available only after order submission');
    }

    const [shop, vouchers, latestCancellation, latestReturn] = await Promise.all([
      prisma.shop.findUnique({
        where: { id: order.shopId },
        select: { code: true, name: true, address: true, phone: true, email: true }
      }),
      prisma.financialTransaction.findMany({
        where: buildSupplierPaymentVoucherWhere(order.shopId, order.id),
        orderBy: { transactionDate: 'desc' },
        select: {
          transactionNo: true,
          transactionDate: true,
          amount: true,
          description: true
        }
      }),
      getLatestPurchaseCancellationRequest(prisma, order.id),
      getLatestPurchaseReturnRequest(prisma, order.id)
    ]);

    const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
    const statusMarkup =
      latestCancellation?.status === PurchaseCancellationRequestStatus.APPROVED
        ? { kind: 'muted' as const, text: `CANCELLED ${order.orderNo}` }
        : latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
          ? { kind: 'warning' as const, text: `Cancellation approval pending for ${order.orderNo}` }
          : latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
            ? { kind: 'warning' as const, text: `Supplier return approval pending for ${order.orderNo}` }
            : null;
    const trackingCode = buildTrackingCode(shop?.code, 'PURCHASE-PAYMENT-REQUEST', order.orderNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: order.shopId,
      sourceType: 'PURCHASE_PAYMENT_REQUEST',
      sourceId: order.id,
      documentRef: order.orderNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        orderNo: order.orderNo,
        supplierName: order.supplier.name,
        amount: settlement.payableAmount,
        paidAmount: settlement.paidAmount
      }
    });

    const html = await renderThermalReceiptPage({
      title: 'PAYMENT REQUEST',
      brand: buildBrandProfile(shop ?? { name: 'Business ERP' }),
      metaLines: [
        `Order No: ${order.orderNo}`,
        `Date: ${dayjs(order.orderDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Supplier: ${order.supplier.code} - ${order.supplier.name}`,
        `AHL Order: ${order.ahlOrderNo ?? '-'}`,
        `Payment Method: ${order.paymentMethod ?? '-'}`,
        `Status: ${order.paymentStatus}`
      ],
      summaryLines: [
        { label: 'Order Total', value: settlement.totalAmount },
        { label: 'Returned', value: settlement.returnedAmount },
        { label: 'Net Purchase', value: settlement.netAmount },
        { label: 'Paid So Far', value: settlement.paidAmount },
        { label: 'Outstanding', value: settlement.payableAmount, emphasize: true }
      ],
      notes: [
        `Supplier payment vouchers posted: ${vouchers.length}`,
        latestReturn?.status ? `Latest Return: ${latestReturn.status}` : 'Latest Return: -',
        order.notes?.trim() ? `Notes: ${order.notes.trim()}` : 'Notes: -'
      ],
      qrValue,
      qrCaption: 'Internal Payment Tracking',
      trackingCode,
      statusBanner: statusMarkup
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.get(
  '/orders/:id/deliveries',
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { supplier: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }
    assertShopAccess(req, order.shopId);

    const deliveries = await prisma.purchaseDelivery.findMany({
      where: { purchaseOrderId: order.id },
      include: {
        receivedBy: { select: { id: true, fullName: true, username: true } },
        items: {
          include: {
            part: true,
            purchaseOrderItem: true
          }
        }
      },
      orderBy: { receivedAt: 'desc' }
    });

    res.json(deliveries);
  })
);

purchasesRouter.get(
  '/orders/:id/deliveries/:deliveryId/print',
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        submittedBy: { select: { id: true, fullName: true, username: true } },
        items: { include: { part: true } },
        deliveries: {
          include: {
            receivedBy: { select: { id: true, fullName: true, username: true } },
            items: true
          },
          orderBy: { receivedAt: 'desc' }
        }
      }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);

    const delivery = await prisma.purchaseDelivery.findFirst({
      where: {
        id: req.params.deliveryId,
        purchaseOrderId: order.id
      },
      include: {
        receivedBy: { select: { id: true, fullName: true, username: true } },
        items: {
          include: {
            part: true,
            purchaseOrderItem: true
          }
        }
      }
    });
    if (!delivery) {
      throw new HttpError(404, 'Purchase delivery not found');
    }

    const shop = await prisma.shop.findUnique({
      where: { id: order.shopId },
      select: { code: true, name: true, address: true, phone: true, email: true }
    });

    const trackingCode = buildTrackingCode(shop?.code, 'PURCHASE-DELIVERY', delivery.doNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;
    const deliveryValue = delivery.items.reduce(
      (sum, item) => sum + Number(item.purchaseOrderItem.unitCost ?? 0) * Number(item.receivedQty ?? 0),
      0
    );

    await createPrintLog(prisma, {
      shopId: order.shopId,
      sourceType: 'PURCHASE_DELIVERY',
      sourceId: delivery.id,
      documentRef: delivery.doNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        doNo: delivery.doNo,
        orderNo: order.orderNo,
        supplierName: order.supplier.name,
        amount: deliveryValue
      }
    });

    const html = await renderThermalReceiptPage({
      title: 'PURCHASE DELIVERY',
      brand: buildBrandProfile(shop ?? { name: 'Business ERP' }),
      metaLines: [
        `DO No: ${delivery.doNo}`,
        `Received At: ${dayjs(delivery.receivedAt).format('DD-MMM-YYYY hh:mm A')}`,
        `Order No: ${order.orderNo}`,
        `Supplier: ${order.supplier.code} - ${order.supplier.name}`,
        `Received By: ${delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-'}`
      ],
      sections: [
        {
          title: 'RECEIVED ITEMS',
          columns: [
            { label: '#' },
            { label: 'PRODUCT' },
            { label: 'QTY', align: 'right' },
            { label: 'COST', align: 'right' },
            { label: 'AMOUNT', align: 'right' }
          ],
          rows: delivery.items.map((item, index) => [
            String(index + 1),
            order.items.find((orderItem) => orderItem.id === item.purchaseOrderItemId)?.part.name ?? item.purchaseOrderItem.partId,
            String(item.receivedQty),
            formatMoney(item.purchaseOrderItem.unitCost),
            formatMoney(Number(item.purchaseOrderItem.unitCost ?? 0) * Number(item.receivedQty ?? 0))
          ])
        }
      ],
      summaryLines: [
        { label: 'Received Qty', value: Number(delivery.totalReceivedQty ?? 0) },
        { label: 'Delivery Value', value: deliveryValue, emphasize: true }
      ],
      notes: [delivery.notes?.trim() ? `Receive Note: ${delivery.notes.trim()}` : 'Receive Note: -'],
      qrValue,
      qrCaption: 'Internal Delivery Tracking',
      trackingCode
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.get(
  '/payment-vouchers',
  validateQuery(voucherListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim().toLowerCase() : '';
    assertShopAccess(req, shopId);

    const vouchers = await prisma.financialTransaction.findMany({
      where: buildSupplierPaymentVoucherWhere(shopId),
      include: { accountHead: true },
      orderBy: { transactionDate: 'desc' }
    });

    const orderIds = Array.from(
      new Set(vouchers.map((voucher) => voucher.sourceRefId).filter((value): value is string => Boolean(value)))
    );
    const orders = await prisma.purchaseOrder.findMany({
      where: { id: { in: orderIds } },
      include: { supplier: true }
    });
    const orderById = new Map(orders.map((order) => [order.id, order]));

    const rows = vouchers.map((voucher) => ({
        ...voucher,
        purchaseOrder: voucher.sourceRefId ? orderById.get(voucher.sourceRefId) ?? null : null
      }));

    if (!searchTerm) {
      res.json(rows);
      return;
    }

    res.json(
      rows.filter((voucher) => {
        const haystack = [
          voucher.transactionNo,
          voucher.description,
          voucher.purchaseOrder?.orderNo ?? '',
          voucher.purchaseOrder?.ahlOrderNo ?? '',
          voucher.purchaseOrder?.supplier?.code ?? '',
          voucher.purchaseOrder?.supplier?.name ?? ''
        ]
          .join(' ')
          .toLowerCase();

        return haystack.includes(searchTerm);
      })
    );
  })
);

purchasesRouter.get(
  '/payment-vouchers/:id/print',
  asyncHandler(async (req, res) => {
    const voucher = await prisma.financialTransaction.findUnique({
      where: { id: req.params.id },
      include: {
        accountHead: true,
        createdBy: { select: { id: true, fullName: true, username: true } }
      }
    });
    if (!voucher) {
      throw new HttpError(404, 'Voucher not found');
    }

    assertShopAccess(req, voucher.shopId);

    const [shop, order, latestCancellation] = await Promise.all([
      prisma.shop.findUnique({
        where: { id: voucher.shopId },
        select: { code: true, name: true, address: true, phone: true, email: true }
      }),
      voucher.sourceRefId
        ? prisma.purchaseOrder.findUnique({
            where: { id: voucher.sourceRefId },
            include: {
              supplier: true,
              submittedBy: { select: { id: true, fullName: true, username: true } },
              items: { include: { part: true } },
              deliveries: {
                include: {
                  receivedBy: { select: { id: true, fullName: true, username: true } },
                  items: true
                },
                orderBy: { receivedAt: 'desc' }
              }
            }
          })
        : Promise.resolve(null),
      prisma.voucherCancellationRequest.findFirst({
        where: {
          voucherType: VoucherCancellationType.SUPPLIER_PAYMENT,
          voucherId: voucher.id
        },
        select: {
          status: true,
          reason: true,
          reviewNotes: true
        },
        orderBy: [{ requestedAt: 'desc' }]
      })
    ]);
    const statusMarkup =
      latestCancellation?.status === VoucherCancellationStatus.APPROVED
        ? { kind: 'muted' as const, text: `CANCELLED ${voucher.transactionNo}` }
        : latestCancellation?.status === VoucherCancellationStatus.REQUESTED
          ? {
              kind: 'warning' as const,
              text: `Cancellation approval is pending for ${voucher.transactionNo}. Reason: ${latestCancellation.reason}`
            }
          : latestCancellation?.status === VoucherCancellationStatus.REJECTED
            ? {
                kind: 'muted' as const,
                text: `Cancellation request was rejected for ${voucher.transactionNo}${
                  latestCancellation.reviewNotes ? `. Review: ${latestCancellation.reviewNotes}` : ''
                }`
              }
            : null;
    const trackingCode = buildTrackingCode(shop?.code, 'SUPPLIER-PAYMENT', voucher.transactionNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: voucher.shopId,
      sourceType: 'SUPPLIER_PAYMENT',
      sourceId: voucher.id,
      documentRef: voucher.transactionNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        transactionNo: voucher.transactionNo,
        supplierName: order?.supplier?.name ?? '-',
        amount: Number(voucher.amount ?? 0),
        orderNo: order?.orderNo ?? null
      }
    });

    const html = await renderThermalReceiptPage({
      title: 'SUPPLIER PAYMENT',
      brand: buildBrandProfile(
        shop ?? {
          name: 'Business ERP'
        }
      ),
      metaLines: [
        `Voucher: ${voucher.transactionNo}`,
        `Date: ${dayjs(voucher.transactionDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Supplier: ${order ? `${order.supplier.code} - ${order.supplier.name}` : '-'}`,
        `Order No: ${order?.orderNo ?? '-'}`,
        `AHL Order: ${order?.ahlOrderNo ?? '-'}`,
        `Payment Method: ${order?.paymentMethod ?? '-'}`,
        `Account: ${voucher.accountHead.code} - ${voucher.accountHead.name}`,
        `Prepared By: ${voucher.createdBy?.fullName ?? voucher.createdBy?.username ?? '-'}`
      ],
      summaryLines: [
        { label: 'Voucher Amount', value: formatMoney(voucher.amount), emphasize: true },
        order ? { label: 'Order Total', value: formatMoney(order.totalAmount) } : null,
        order ? { label: 'Paid So Far', value: formatMoney(order.prepaymentAmount) } : null,
        order
          ? {
              label: 'Outstanding',
              value: formatMoney(Math.max(Number(order.totalAmount ?? 0) - Number(order.prepaymentAmount ?? 0), 0))
            }
          : null,
        { label: 'Status', value: latestCancellation?.status ?? 'ACTIVE' }
      ].filter(Boolean) as Array<{ label: string; value: string; emphasize?: boolean }>,
      notes: [voucher.description].filter(Boolean),
      qrValue,
      qrCaption: 'Scan to Verify',
      trackingCode,
      statusBanner: statusMarkup
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.post(
  '/orders',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseDraftSchema),
  asyncHandler(async (req, res) => {
    const { shopId, supplierId, items, notes } = req.body;
    assertShopAccess(req, shopId);
    await assertMainStorePurchasingShop(shopId);

    const duplicateLines = new Set<string>();
    for (const item of items) {
      if (duplicateLines.has(item.partId)) {
        throw new HttpError(400, 'Duplicate product lines are not allowed. Update Qty on existing line.');
      }
      duplicateLines.add(item.partId);
    }

    const order = await prisma.$transaction(async (tx) => {
      const totalAmount = items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
      const latest = await tx.purchaseOrder.findFirst({
        where: { orderNo: { startsWith: 'PO-' } },
        select: { orderNo: true },
        orderBy: { orderNo: 'desc' }
      });

      let created: PurchaseOrderWithRelations | null = null;

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const orderNo = nextCodeFromLatest('PO', latest?.orderNo, attempt);
        try {
          created = await tx.purchaseOrder.create({
            data: {
              shopId,
              supplierId,
              orderNo,
              status: PurchaseOrderStatus.DRAFT,
              notes,
              totalAmount,
              createdById: req.user?.id,
              items: {
                create: items.map((item) => ({
                  partId: item.partId,
                  quantity: item.quantity,
                  unitCost: item.unitCost,
                  lineTotal: item.quantity * item.unitCost,
                  receivedQty: 0
                }))
              }
            },
            include: {
              supplier: true,
              submittedBy: { select: { id: true, fullName: true, username: true } },
              items: { include: { part: true } },
              deliveries: { include: { receivedBy: true, items: true } }
            }
          });
          break;
        } catch (error) {
          if (isOrderNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!created) {
        throw new HttpError(500, 'Failed to generate purchase order number. Please retry.');
      }

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'PurchaseOrder',
        entityId: created.id,
        details: {
          orderNo: created.orderNo,
          stage: 'DRAFT',
          supplierCode: created.supplier.code,
          supplierName: created.supplier.name,
          totalAmount: Number(created.totalAmount ?? 0),
          lineCount: created.items.length,
          notes: created.notes ?? null,
          lines: buildPurchaseOrderLineAuditSummary(created.items)
        }
      });

      return created;
    });

    res.status(201).json({
      ...toOrderResponse(order)
    });
  })
);

purchasesRouter.post(
  '/orders/:id/items',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(draftOrderItemSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);
    await assertMainStorePurchasingShop(order.shopId);
    assertDraftOrderEditable(order);

    const updatedOrder = await prisma.$transaction(async (tx) => {
      const part = await tx.part.findFirst({
        where: {
          id: req.body.partId,
          shopId: order.shopId
        },
        select: { id: true, code: true, name: true }
      });
      if (!part) {
        throw new HttpError(404, 'Selected product not found in this shop');
      }

      const duplicateLine = order.items.find((item) => item.partId === req.body.partId);
      if (duplicateLine) {
        throw new HttpError(409, 'Product already exists in this draft order. Edit the existing line instead.');
      }

      await tx.purchaseOrderItem.create({
        data: {
          purchaseOrderId: order.id,
          partId: req.body.partId,
          quantity: req.body.quantity,
          unitCost: req.body.unitCost,
          lineTotal: req.body.quantity * req.body.unitCost,
          receivedQty: 0
        }
      });

      await recalcDraftOrderTotal(tx, order.id);

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'ADD_LINE',
        entity: 'PurchaseOrder',
        entityId: order.id,
        details: {
          orderNo: order.orderNo,
          partCode: part.code,
          partName: part.name,
          quantity: req.body.quantity,
          unitCost: req.body.unitCost
        }
      });

      return getPurchaseOrderForResponse(tx, order.id);
    });

    res.status(201).json(toOrderResponse(updatedOrder));
  })
);

purchasesRouter.patch(
  '/orders/:id/items/:itemId',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(draftOrderItemUpdateSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);
    await assertMainStorePurchasingShop(order.shopId);
    assertDraftOrderEditable(order);

    const existingItem = order.items.find((item) => item.id === req.params.itemId);
    if (!existingItem) {
      throw new HttpError(404, 'Draft order line not found');
    }

    const updatedOrder = await prisma.$transaction(async (tx) => {
      const part = await tx.part.findFirst({
        where: {
          id: existingItem.partId,
          shopId: order.shopId
        },
        select: { id: true, code: true, name: true }
      });
      if (!part) {
        throw new HttpError(404, 'Draft line product is no longer available in this shop');
      }

      await tx.purchaseOrderItem.update({
        where: { id: existingItem.id },
        data: {
          quantity: req.body.quantity,
          unitCost: req.body.unitCost,
          lineTotal: req.body.quantity * req.body.unitCost
        }
      });

      await recalcDraftOrderTotal(tx, order.id);

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'UPDATE_LINE',
        entity: 'PurchaseOrder',
        entityId: order.id,
        details: {
          orderNo: order.orderNo,
          itemId: existingItem.id,
          partCode: part.code,
          partName: part.name,
          quantity: req.body.quantity,
          unitCost: req.body.unitCost
        }
      });

      return getPurchaseOrderForResponse(tx, order.id);
    });

    res.json(toOrderResponse(updatedOrder));
  })
);

purchasesRouter.delete(
  '/orders/:id/items/:itemId',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);
    await assertMainStorePurchasingShop(order.shopId);
    assertDraftOrderEditable(order);

    const existingItem = order.items.find((item) => item.id === req.params.itemId);
    if (!existingItem) {
      throw new HttpError(404, 'Draft order line not found');
    }

    const updatedOrder = await prisma.$transaction(async (tx) => {
      const line = await tx.purchaseOrderItem.findUnique({
        where: { id: existingItem.id },
        include: { part: { select: { code: true, name: true } } }
      });
      if (!line) {
        throw new HttpError(404, 'Draft order line not found');
      }

      await tx.purchaseOrderItem.delete({
        where: { id: existingItem.id }
      });

      await recalcDraftOrderTotal(tx, order.id);

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'REMOVE_LINE',
        entity: 'PurchaseOrder',
        entityId: order.id,
        details: {
          orderNo: order.orderNo,
          itemId: existingItem.id,
          partCode: line.part.code,
          partName: line.part.name
        }
      });

      return getPurchaseOrderForResponse(tx, order.id);
    });

    res.json(toOrderResponse(updatedOrder));
  })
);

purchasesRouter.post(
  '/orders/:id/submit',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseSubmitSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true, supplier: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);
    await assertMainStorePurchasingShop(order.shopId);

    if (order.status !== PurchaseOrderStatus.DRAFT) {
      throw new HttpError(400, `Only draft orders can be submitted (current status: ${order.status})`);
    }

    if (order.items.length === 0) {
      throw new HttpError(400, 'Cannot submit order without product lines');
    }

    const ahlOrderNo = normalizeAhlOrderNo(req.body.ahlOrderNo);
    const paymentMethod = req.body.paymentMethod;
    const totalAmount = order.items.reduce((sum, item) => sum + Number(item.lineTotal), 0);
    const prepaymentAmount = 0;
    const paymentStatus = PurchasePaymentStatus.UNPAID;
    const payableAmount = totalAmount;

    const submitted = await prisma.$transaction(async (tx) => {
      const duplicateAhl = await tx.purchaseOrder.findFirst({
        where: {
          shopId: order.shopId,
          id: { not: order.id },
          ahlOrderNo: { equals: ahlOrderNo, mode: 'insensitive' }
        },
        select: { id: true }
      });
      if (duplicateAhl) {
        throw new HttpError(409, `AHL order number ${ahlOrderNo} already exists in this shop`);
      }

      const updated = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status: PurchaseOrderStatus.SUBMITTED,
          ahlOrderNo,
          paymentMethod,
          prepaymentAmount,
          paymentStatus,
          submittedAt: new Date(),
          submittedById: req.user?.id,
          totalAmount
        },
        include: {
          supplier: true,
          submittedBy: { select: { id: true, fullName: true, username: true } },
          items: { include: { part: true } },
          deliveries: { include: { receivedBy: true, items: true } }
        }
      });

      await createFinancialEntry(tx, {
        shopId: order.shopId,
        accountHeadCode: 'PURCHASE',
        source: FinancialSource.PURCHASE,
        sourceRefId: order.id,
        description: `Purchase recorded ${updated.orderNo} | AHL ${ahlOrderNo} | Total ${totalAmount.toFixed(2)}`,
        direction: FinancialDirection.DEBIT,
        amount: totalAmount,
        createdById: req.user?.id
      });

      if (payableAmount > 0) {
        await createFinancialEntry(tx, {
          shopId: order.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Accounts payable created for ${updated.orderNo} | AHL ${ahlOrderNo} | Outstanding ${payableAmount.toFixed(2)}`,
          direction: FinancialDirection.CREDIT,
          amount: payableAmount,
          createdById: req.user?.id
        });
      }

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'SUBMIT',
        entity: 'PurchaseOrder',
        entityId: order.id,
        details: {
          orderNo: updated.orderNo,
          supplierCode: updated.supplier.code,
          supplierName: updated.supplier.name,
          ahlOrderNo,
          paymentMethod,
          totalAmount: Number(updated.totalAmount ?? 0),
          payableAmount,
          financePosting: 'Supplier payment stays in Finance. Purchase submit creates purchase and payable only.',
          paymentStatus,
          lines: buildPurchaseOrderLineAuditSummary(updated.items)
        }
      });

      return updated;
    });

    res.json({
      ...toOrderResponse(submitted)
    });
  })
);

purchasesRouter.post(
  '/orders/:id/cancel-request',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseCancellationRequestSchema),
  asyncHandler(async (req, res) => {
    const existingOrder = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: { supplier: true, items: true, deliveries: true }
    });

    if (!existingOrder) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, existingOrder.shopId);
    await assertMainStorePurchasingShop(existingOrder.shopId);

    const request = await prisma.$transaction(async (tx) => {
      const order = await assertPurchaseOrderCancelable(tx, existingOrder.id);
      await assertNoPendingPurchaseCancellationRequest(tx, order.id, order.orderNo);

      const approvedRequest = await tx.purchaseCancellationRequest.findFirst({
        where: {
          purchaseOrderId: order.id,
          status: PurchaseCancellationRequestStatus.APPROVED
        },
        select: { id: true }
      });
      if (approvedRequest) {
        throw new HttpError(409, `${order.orderNo} has already been cancelled through admin approval.`);
      }

      const created = await tx.purchaseCancellationRequest.create({
        data: {
          purchaseOrderId: order.id,
          shopId: order.shopId,
          orderNo: order.orderNo,
          ahlOrderNo: order.ahlOrderNo,
          totalAmount: order.totalAmount,
          summary: `${order.supplier.code} - ${order.supplier.name}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
          reason: req.body.reason.trim(),
          requestedById: req.user?.id
        },
        include: {
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'PurchaseCancellationRequest',
        entityId: created.id,
        details: {
          orderNo: order.orderNo,
          supplierCode: order.supplier.code,
          supplierName: order.supplier.name,
          ahlOrderNo: order.ahlOrderNo ?? null,
          reason: created.reason
        }
      });

      return created;
    });

    res.status(201).json({
      message: `Purchase cancellation approval requested for ${request.orderNo}`,
      request
    });
  })
);

purchasesRouter.post(
  '/cancel-requests/:id/review',
  validateBody(purchaseCancellationReviewSchema),
  asyncHandler(async (req, res) => {
    if (req.user?.roles.includes('System Admin') !== true) {
      throw new HttpError(403, 'Purchase cancellation approval is restricted to System Admin.');
    }

    const existingRequest = await prisma.purchaseCancellationRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!existingRequest) {
      throw new HttpError(404, 'Purchase cancellation request was not found.');
    }

    if (existingRequest.status !== PurchaseCancellationRequestStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending purchase cancellation requests can be reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'APPROVE') {
        const order = await assertPurchaseOrderCancelable(tx, existingRequest.purchaseOrderId);
        await createFinancialEntry(tx, {
          shopId: order.shopId,
          accountHeadCode: 'PURCHASE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Purchase cancellation reversal ${order.orderNo}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
          direction: FinancialDirection.CREDIT,
          amount: Number(order.totalAmount ?? 0),
          createdById: req.user?.id
        });

        await createFinancialEntry(tx, {
          shopId: order.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Accounts payable reversed for cancelled purchase ${order.orderNo}`,
          direction: FinancialDirection.DEBIT,
          amount: Number(order.totalAmount ?? 0),
          createdById: req.user?.id
        });

        await tx.purchaseOrder.update({
          where: { id: order.id },
          data: {
            status: PurchaseOrderStatus.CANCELLED,
            paymentStatus: PurchasePaymentStatus.UNPAID,
            prepaymentAmount: 0
          }
        });
      }

      const updated = await tx.purchaseCancellationRequest.update({
        where: { id: existingRequest.id },
        data: {
          status:
            req.body.decision === 'APPROVE'
              ? PurchaseCancellationRequestStatus.APPROVED
              : PurchaseCancellationRequestStatus.REJECTED,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedById: req.user?.id,
          reviewedAt: new Date()
        },
        include: {
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: existingRequest.shopId,
        userId: req.user?.id,
        action: req.body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
        entity: 'PurchaseCancellationRequest',
        entityId: updated.id,
        details: {
          orderNo: existingRequest.orderNo,
          decision: req.body.decision,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      return updated;
    });

    res.json(reviewed);
  })
);

purchasesRouter.post(
  '/orders/:id/return-request',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseReturnRequestSchema),
  asyncHandler(async (req, res) => {
    const existingOrder = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        items: {
          include: {
            part: true
          }
        },
        deliveries: true
      }
    });

    if (!existingOrder) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, existingOrder.shopId);
    await assertMainStorePurchasingShop(existingOrder.shopId);

    const request = await prisma.$transaction(async (tx) => {
      const order = await assertPurchaseOrderReturnable(tx, existingOrder.id);
      await assertNoPendingPurchaseReturnRequest(tx, order.id, order.orderNo);

      const duplicateLineIds = new Set<string>();
      const itemById = new Map(order.items.map((item) => [item.id, item]));
      const requestItems: Array<{
        purchaseOrderItemId: string;
        partId: string;
        requestedQty: number;
        unitCost: number;
        lineAmount: number;
        partCode: string;
        partName: string;
        receivedQty: number;
        returnedQty: number;
        returnableQty: number;
      }> = [];

      for (const input of req.body.items) {
        if (duplicateLineIds.has(input.itemId)) {
          throw new HttpError(400, 'Duplicate return lines are not allowed. Update the qty on the existing line.');
        }
        duplicateLineIds.add(input.itemId);

        const item = itemById.get(input.itemId);
        if (!item) {
          throw new HttpError(400, `Purchase line not found: ${input.itemId}`);
        }

        const returnableQty = Math.max(Number(item.receivedQty ?? 0) - Number(item.returnedQty ?? 0), 0);
        if (returnableQty <= 0) {
          throw new HttpError(409, `${item.part.code} - ${item.part.name} has no returnable received quantity left.`);
        }
        if (input.quantity > returnableQty) {
          throw new HttpError(
            400,
            `Requested return qty ${input.quantity} exceeds available returnable qty ${returnableQty} for ${item.part.code}.`
          );
        }

        const unitCost = Number(item.unitCost ?? 0);
        requestItems.push({
          purchaseOrderItemId: item.id,
          partId: item.partId,
          requestedQty: input.quantity,
          unitCost,
          lineAmount: unitCost * Number(input.quantity ?? 0),
          partCode: item.part.code,
          partName: item.part.name,
          receivedQty: Number(item.receivedQty ?? 0),
          returnedQty: Number(item.returnedQty ?? 0),
          returnableQty
        });
      }

      const requestAmount = requestItems.reduce((sum, item) => sum + item.lineAmount, 0);
      if (requestAmount <= 0) {
        throw new HttpError(400, 'At least one valid return line is required.');
      }

      const created = await tx.purchaseReturnRequest.create({
        data: {
          purchaseOrderId: order.id,
          shopId: order.shopId,
          orderNo: order.orderNo,
          ahlOrderNo: order.ahlOrderNo,
          requestAmount,
          summary: `${order.supplier.code} - ${order.supplier.name}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
          reason: req.body.reason.trim(),
          requestedById: req.user?.id,
          items: {
            create: requestItems.map((item) => ({
              purchaseOrderItemId: item.purchaseOrderItemId,
              partId: item.partId,
              requestedQty: item.requestedQty,
              unitCost: item.unitCost,
              lineAmount: item.lineAmount
            }))
          }
        },
        include: {
          items: {
            include: {
              part: { select: { id: true, code: true, name: true } }
            }
          },
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'PurchaseReturnRequest',
        entityId: created.id,
        details: {
          orderNo: order.orderNo,
          supplierCode: order.supplier.code,
          supplierName: order.supplier.name,
          ahlOrderNo: order.ahlOrderNo ?? null,
          reason: created.reason,
          requestAmount,
          requestedLines: requestItems.map((item) => ({
            partCode: item.partCode,
            partName: item.partName,
            requestedQty: item.requestedQty,
            receivedQty: item.receivedQty,
            returnedQty: item.returnedQty,
            returnableQty: item.returnableQty,
            unitCost: item.unitCost,
            lineAmount: item.lineAmount
          }))
        }
      });

      return created;
    });

    res.status(201).json({
      message: `Supplier return approval requested for ${request.orderNo}`,
      request
    });
  })
);

purchasesRouter.post(
  '/return-requests/:id/review',
  validateBody(purchaseReturnReviewSchema),
  asyncHandler(async (req, res) => {
    if (req.user?.roles.includes('System Admin') !== true) {
      throw new HttpError(403, 'Supplier return approval is restricted to System Admin.');
    }

    const existingRequest = await prisma.purchaseReturnRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!existingRequest) {
      throw new HttpError(404, 'Purchase return request was not found.');
    }

    if (existingRequest.status !== PurchaseReturnRequestStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending supplier return requests can be reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      const currentRequest = await tx.purchaseReturnRequest.findUnique({
        where: { id: existingRequest.id },
        include: {
          items: {
            include: {
              part: { select: { id: true, code: true, name: true } }
            }
          }
        }
      });

      if (!currentRequest) {
        throw new HttpError(404, 'Purchase return request was not found.');
      }

      if (currentRequest.status !== PurchaseReturnRequestStatus.REQUESTED) {
        throw new HttpError(409, 'Only pending supplier return requests can be reviewed.');
      }

      if (req.body.decision === 'APPROVE') {
        const order = await assertPurchaseOrderReturnable(tx, currentRequest.purchaseOrderId);
        const itemIds = currentRequest.items.map((item) => item.purchaseOrderItemId);
        const partIds = currentRequest.items.map((item) => item.partId);

        const [currentItems, currentStocks] = await Promise.all([
          tx.purchaseOrderItem.findMany({
            where: { id: { in: itemIds } },
            include: {
              part: {
                select: {
                  id: true,
                  code: true,
                  name: true
                }
              }
            }
          }),
          tx.inventoryStock.findMany({
            where: {
              shopId: order.shopId,
              partId: { in: partIds }
            }
          })
        ]);

        const currentItemById = new Map(currentItems.map((item) => [item.id, item]));
        const stockByPartId = new Map(currentStocks.map((stock) => [stock.partId, stock]));
        const returnedLines: Array<{
          partCode: string;
          partName: string;
          requestedQty: number;
          receivedQty: number;
          returnedBefore: number;
          returnedAfter: number;
          returnableBefore: number;
          stockBefore: number;
          reservedStock: number;
          availableBefore: number;
          stockAfter: number;
          unitCost: number;
          lineAmount: number;
        }> = [];

        for (const requestItem of currentRequest.items) {
          const currentItem = currentItemById.get(requestItem.purchaseOrderItemId);
          if (!currentItem) {
            throw new HttpError(404, `Purchase line no longer exists for ${requestItem.part.code}.`);
          }

          const returnableQty = Math.max(Number(currentItem.receivedQty ?? 0) - Number(currentItem.returnedQty ?? 0), 0);
          if (requestItem.requestedQty > returnableQty) {
            throw new HttpError(
              409,
              `${currentItem.part.code} changed since request. Reload the order and create a fresh supplier return request.`
            );
          }

          const stock = stockByPartId.get(requestItem.partId);
          const stockBefore = Number(stock?.quantity ?? 0);
          const reservedStock = Number(stock?.reserved ?? 0);
          const availableBefore = Math.max(stockBefore - reservedStock, 0);

          if (requestItem.requestedQty > availableBefore) {
            throw new HttpError(
              409,
              `${currentItem.part.code} has only ${availableBefore} available in stock. Supplier return cannot exceed current available stock.`
            );
          }

          const itemUpdate = await tx.purchaseOrderItem.updateMany({
            where: {
              id: currentItem.id,
              returnedQty: currentItem.returnedQty
            },
            data: {
              returnedQty: { increment: requestItem.requestedQty }
            }
          });

          if (itemUpdate.count !== 1) {
            throw new HttpError(
              409,
              `${order.orderNo} changed during supplier return approval. Reload and review the request again.`
            );
          }

          const stockUpdate = await tx.inventoryStock.updateMany({
            where: {
              shopId: order.shopId,
              partId: requestItem.partId,
              quantity: stockBefore,
              reserved: reservedStock
            },
            data: {
              quantity: { decrement: requestItem.requestedQty }
            }
          });

          if (stockUpdate.count !== 1) {
            throw new HttpError(
              409,
              `${currentItem.part.code} stock changed during approval. Reload and review the request again.`
            );
          }

          await tx.inventoryTransaction.create({
            data: {
              shopId: order.shopId,
              partId: requestItem.partId,
              txnType: InventoryTxnType.RETURN_OUT,
              quantity: requestItem.requestedQty,
              referenceType: 'PURCHASE_RETURN',
              referenceId: currentRequest.id,
              createdById: req.user?.id,
              notes: `Supplier return ${order.orderNo}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`
            }
          });

          returnedLines.push({
            partCode: currentItem.part.code,
            partName: currentItem.part.name,
            requestedQty: Number(requestItem.requestedQty ?? 0),
            receivedQty: Number(currentItem.receivedQty ?? 0),
            returnedBefore: Number(currentItem.returnedQty ?? 0),
            returnedAfter: Number(currentItem.returnedQty ?? 0) + Number(requestItem.requestedQty ?? 0),
            returnableBefore: returnableQty,
            stockBefore,
            reservedStock,
            availableBefore,
            stockAfter: stockBefore - Number(requestItem.requestedQty ?? 0),
            unitCost: Number(requestItem.unitCost ?? 0),
            lineAmount: Number(requestItem.lineAmount ?? 0)
          });
        }

        await createFinancialEntry(tx, {
          shopId: order.shopId,
          accountHeadCode: 'PURCHASE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Supplier return reversal ${order.orderNo}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
          direction: FinancialDirection.CREDIT,
          amount: Number(currentRequest.requestAmount ?? 0),
          createdById: req.user?.id
        });

        await createFinancialEntry(tx, {
          shopId: order.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Accounts payable reduced by supplier return ${order.orderNo}`,
          direction: FinancialDirection.DEBIT,
          amount: Number(currentRequest.requestAmount ?? 0),
          createdById: req.user?.id
        });

        const updatedOrder = await tx.purchaseOrder.update({
          where: { id: order.id },
          data: {
            returnedAmount: { increment: Number(currentRequest.requestAmount ?? 0) }
          }
        });

        const settlementAfterReturn = calculatePurchaseSettlement(
          updatedOrder.totalAmount,
          updatedOrder.returnedAmount,
          updatedOrder.prepaymentAmount
        );
        const nextPaymentStatus = computePurchasePaymentStatus(
          settlementAfterReturn.netAmount,
          settlementAfterReturn.paidAmount
        );

        if (updatedOrder.paymentStatus !== nextPaymentStatus) {
          await tx.purchaseOrder.update({
            where: { id: order.id },
            data: {
              paymentStatus: nextPaymentStatus
            }
          });
        }

        await audit(tx, {
          shopId: order.shopId,
          userId: req.user?.id,
          action: 'APPROVE',
          entity: 'PurchaseReturnRequest',
          entityId: currentRequest.id,
          details: {
            orderNo: order.orderNo,
            supplierCode: order.supplier.code,
            supplierName: order.supplier.name,
            ahlOrderNo: order.ahlOrderNo ?? null,
            requestAmount: Number(currentRequest.requestAmount ?? 0),
            reason: currentRequest.reason,
            paymentStatusBefore: order.paymentStatus,
            paymentStatusAfter: nextPaymentStatus,
            returnedAmountBefore: Number(order.returnedAmount ?? 0),
            returnedAmountAfter: settlementAfterReturn.returnedAmount,
            payableAfter: settlementAfterReturn.payableAmount,
            supplierCreditAfter: settlementAfterReturn.supplierCreditAmount,
            returnedLines
          }
        });
      }

      const updated = await tx.purchaseReturnRequest.update({
        where: { id: currentRequest.id },
        data: {
          status:
            req.body.decision === 'APPROVE'
              ? PurchaseReturnRequestStatus.APPROVED
              : PurchaseReturnRequestStatus.REJECTED,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedById: req.user?.id,
          reviewedAt: new Date()
        },
        include: {
          items: {
            include: {
              part: { select: { id: true, code: true, name: true } }
            }
          },
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      if (req.body.decision === 'REJECT') {
        await audit(tx, {
          shopId: currentRequest.shopId,
          userId: req.user?.id,
          action: 'REJECT',
          entity: 'PurchaseReturnRequest',
          entityId: updated.id,
          details: {
            orderNo: currentRequest.orderNo,
            decision: req.body.decision,
            reviewNotes: req.body.reviewNotes?.trim() || null
          }
        });
      }

      return updated;
    });

    res.json(reviewed);
  })
);

purchasesRouter.post(
  '/orders/:id/receive',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(receiveSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.id },
      include: {
        supplier: true,
        items: {
          include: {
            part: {
              select: {
                code: true,
                name: true
              }
            }
          }
        },
        deliveries: true
      }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);
    await assertMainStorePurchasingShop(order.shopId);

    const receivableStatuses = new Set<PurchaseOrderStatus>([
      PurchaseOrderStatus.SUBMITTED,
      PurchaseOrderStatus.ORDERED,
      PurchaseOrderStatus.PARTIALLY_RECEIVED
    ]);
    if (!receivableStatuses.has(order.status)) {
      throw new HttpError(
        400,
        'Receiving is allowed only for Submitted, Ordered, or Partially Received orders'
      );
    }

    const doNo = normalizeDoNo(req.body.doNo);
    const receiveNote = req.body.notes.trim();
    if (!doNo) {
      throw new HttpError(400, 'DO Number is required');
    }

    const received = await prisma.$transaction(async (tx) => {
      await assertNoPendingPurchaseCancellationRequest(tx, order.id, order.orderNo);
      await assertNoPendingPurchaseReturnRequest(tx, order.id, order.orderNo);

      const duplicateDo = await tx.purchaseDelivery.findFirst({
        where: {
          purchaseOrderId: order.id,
          doNo: { equals: doNo, mode: 'insensitive' }
        },
        select: { id: true }
      });
      if (duplicateDo) {
        throw new HttpError(409, `DO Number ${doNo} is already used for this order`);
      }

      const currentItems = await tx.purchaseOrderItem.findMany({
        where: { purchaseOrderId: order.id },
        include: {
          part: {
            select: {
              code: true,
              name: true
            }
          }
        }
      });
      const itemMap = new Map(currentItems.map((item) => [item.id, item]));
      let totalReceivedQty = 0;
      const receivedLineDetails: Array<{
        itemId: string;
        partCode: string;
        partName: string;
        orderedQty: number;
        receivedBefore: number;
        receivedNow: number;
        pendingBefore: number;
        pendingAfter: number;
      }> = [];

      for (const receivedItem of req.body.receivedItems) {
        const item = itemMap.get(receivedItem.itemId);
        if (!item) {
          throw new HttpError(400, `Item not found: ${receivedItem.itemId}`);
        }

        const pendingQty = item.quantity - item.receivedQty;
        if (pendingQty <= 0) {
          throw new HttpError(400, `Item ${item.id} is already fully received`);
        }

        if (receivedItem.receivedQty > pendingQty) {
          throw new HttpError(
            400,
            `Received quantity ${receivedItem.receivedQty} exceeds pending quantity ${pendingQty} for item ${item.id}`
          );
        }

        totalReceivedQty += receivedItem.receivedQty;
        receivedLineDetails.push({
          itemId: item.id,
          partCode: item.part.code,
          partName: item.part.name,
          orderedQty: Number(item.quantity),
          receivedBefore: Number(item.receivedQty),
          receivedNow: Number(receivedItem.receivedQty),
          pendingBefore: Number(pendingQty),
          pendingAfter: Number(pendingQty - receivedItem.receivedQty)
        });
      }

      if (totalReceivedQty < 1) {
        throw new HttpError(400, 'At least one item must be received');
      }

      const delivery = await tx.purchaseDelivery.create({
        data: {
          purchaseOrderId: order.id,
          doNo,
          notes: receiveNote,
          totalReceivedQty,
          receivedById: req.user?.id
        }
      });

      for (const receivedItem of req.body.receivedItems) {
        const item = itemMap.get(receivedItem.itemId)!;
        const updatedItem = await tx.purchaseOrderItem.updateMany({
          where: {
            id: item.id,
            receivedQty: item.receivedQty
          },
          data: { receivedQty: { increment: receivedItem.receivedQty } }
        });
        if (updatedItem.count !== 1) {
          throw new HttpError(
            409,
            `Purchase order ${order.orderNo} changed during receiving. Reload and submit the DO again.`
          );
        }

        await tx.purchaseDeliveryItem.create({
          data: {
            deliveryId: delivery.id,
            purchaseOrderItemId: item.id,
            partId: item.partId,
            receivedQty: receivedItem.receivedQty
          }
        });

        await tx.inventoryStock.upsert({
          where: {
            shopId_partId: {
              shopId: order.shopId,
              partId: item.partId
            }
          },
          create: {
            shopId: order.shopId,
            partId: item.partId,
            quantity: receivedItem.receivedQty,
            reserved: 0
          },
          update: {
            quantity: { increment: receivedItem.receivedQty }
          }
        });

        await tx.inventoryTransaction.create({
          data: {
            shopId: order.shopId,
            partId: item.partId,
            txnType: InventoryTxnType.PURCHASE_RECEIVE,
            quantity: receivedItem.receivedQty,
            referenceType: 'PURCHASE_DELIVERY',
            referenceId: delivery.id,
            createdById: req.user?.id,
            notes: `Receive ${doNo} for ${order.orderNo}`
          }
        });
      }

      const refreshed = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true }
      });
      const fullyReceived = refreshed.items.every((item) => item.receivedQty >= item.quantity);

      const updatedOrder = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status: fullyReceived ? PurchaseOrderStatus.RECEIVED : PurchaseOrderStatus.PARTIALLY_RECEIVED,
          receivedDate: fullyReceived ? new Date() : order.receivedDate
        },
        include: {
          supplier: true,
          submittedBy: { select: { id: true, fullName: true, username: true } },
          items: { include: { part: true } },
          deliveries: {
            include: { receivedBy: true, items: true },
            orderBy: { receivedAt: 'desc' }
          }
        }
      });

      await audit(tx, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'RECEIVE',
        entity: 'PurchaseOrder',
        entityId: order.id,
        details: {
          orderNo: order.orderNo,
          supplierCode: order.supplier.code,
          supplierName: order.supplier.name,
          doNo,
          receiveNote,
          totalReceivedQty,
          status: updatedOrder.status,
          receivedLines: receivedLineDetails
        }
      });

      return updatedOrder;
    });

    res.json({
      ...toOrderResponse(received)
    });
  })
);
