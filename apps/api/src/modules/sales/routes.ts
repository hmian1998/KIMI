import { Router } from 'express';
import {
  CreditSaleVoidRequestStatus,
  CreditVoucherEditRequestStatus,
  FbrPosInvoiceStatus,
  FinancialDirection,
  FinancialSource,
  IntegrationProvider,
  InventoryTxnType,
  Prisma,
  PrismaClient,
  PurchaseOrderStatus,
  SaleDraftStage,
  SalePricingMode,
  SaleReturnRequestStatus,
  SaleStatus,
  ServiceJobStatus,
  WarrantyStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { hasApprovalAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import { parseFbrPosSettings, syncSaleToFbrPos } from '../../utils/fbr-pos.js';
import { buildSalesRevenuePostingSplitFromBaseAmounts, createBalancedFinancialEntries } from '../../utils/financial.js';
import { assertFinancialPeriodOpen } from '../../utils/financial-period-lock.js';
import { materializeReferenceAllocationsAsIncomingBatches } from '../../utils/inventory-costing.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';
import {
  buildBrandProfile,
  buildTrackingCode,
  buildTrackingUrl,
  createPrintLog,
  formatMoney,
  renderThermalReceiptPage
} from '../../utils/thermal-print.js';
import {
  buildSaleRevenueEntries,
  createSaleFlow,
  executeCreditSaleVoidFlow,
  getCreditSaleVoidCandidate,
  getSalePaymentAccountHeadCode,
  getSaleReceiptDescription,
  getSaleReceiptReversalDescription,
  reserveCreditSaleVoucherRef
} from './service.js';

const saleSchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  serviceJobId: z.string().uuid().optional(),
  onlineOrderId: z.string().uuid().optional(),
  pricingMode: z.nativeEnum(SalePricingMode).optional(),
  discountTotal: z.coerce.number().nonnegative().optional(),
  taxTotal: z.coerce.number().nonnegative().optional(),
  paidTotal: z.coerce.number().nonnegative().optional(),
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  invoiceType: z.enum(['SERVICE', 'QUICK']).optional(),
  adminPriceOverride: z.boolean().optional(),
  wholesaleDemandOverride: z.boolean().optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid().optional(),
      description: z.string().trim().transform(normalizeUppercaseText).optional(),
      quantity: z.coerce.number().int().min(1),
      unitPrice: z.coerce.number().positive().optional(),
      discount: z.coerce.number().nonnegative().optional(),
      warrantyMonths: z.coerce.number().int().nonnegative().optional()
    })
  )
});

const saleListQuerySchema = z.object({
  shopId: z.string().uuid(),
  q: z.string().trim().min(1).max(120).optional(),
  invoiceNo: z.string().trim().min(1).max(60).optional(),
  customerId: z.string().uuid().optional(),
  serviceJobId: z.string().uuid().optional(),
  status: z.nativeEnum(SaleStatus).optional(),
  limit: z.coerce.number().int().min(1).max(300).default(120)
});

function buildSaleReturnRevenueEntries(
  input: {
    shopId: string;
    saleId: string;
    invoiceNo: string;
    selectedItems: Array<{
      item: {
        partId?: string | null;
        quantity: number;
        unitPrice: Prisma.Decimal | number | string;
        discount: Prisma.Decimal | number | string;
      };
      requestedQty: number;
    }>;
    invoiceDiscountShare: number;
    taxShare: number;
    createdById?: string;
  }
) {
  const partsBaseAmount = input.selectedItems.reduce((sum, entry) => {
    if (!entry.item.partId) {
      return sum;
    }
    const baseQty = Number(entry.item.quantity);
    const lineSubTotal = entry.requestedQty * Number(entry.item.unitPrice);
    const lineDiscountShare = baseQty > 0 ? Number(entry.item.discount) * (entry.requestedQty / baseQty) : 0;
    return sum + (lineSubTotal - lineDiscountShare);
  }, 0);
  const labourBaseAmount = input.selectedItems.reduce((sum, entry) => {
    if (entry.item.partId) {
      return sum;
    }
    const baseQty = Number(entry.item.quantity);
    const lineSubTotal = entry.requestedQty * Number(entry.item.unitPrice);
    const lineDiscountShare = baseQty > 0 ? Number(entry.item.discount) * (entry.requestedQty / baseQty) : 0;
    return sum + (lineSubTotal - lineDiscountShare);
  }, 0);
  const revenueEntries = buildSalesRevenuePostingSplitFromBaseAmounts({
    partsBaseAmount,
    labourBaseAmount,
    netAdjustmentAmount: input.taxShare - input.invoiceDiscountShare
  });

  return revenueEntries.map((entry) => ({
      shopId: input.shopId,
      accountHeadCode: entry.accountHeadCode,
      source: FinancialSource.SALE,
      sourceRefId: input.saleId,
      description: `${entry.accountHeadCode === 'WORKSHOP_LABOUR' ? 'Workshop labour' : 'Parts sales'} return ${input.invoiceNo}`,
      direction: FinancialDirection.DEBIT,
      amount: entry.amount,
      createdById: input.createdById
    }));
}

const wholesaleReserveQuerySchema = z.object({
  shopId: z.string().uuid()
});

const saleDraftListQuerySchema = z.object({
  shopId: z.string().uuid(),
  q: z.string().trim().min(1).max(120).optional(),
  stage: z.nativeEnum(SaleDraftStage).optional(),
  limit: z.coerce.number().int().min(1).max(300).default(120)
});

const saleDraftCreateSchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid().nullable().optional(),
  pricingMode: z.nativeEnum(SalePricingMode).optional(),
  notes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
});

const saleDraftUpdateSchema = z.object({
  pricingMode: z.nativeEnum(SalePricingMode).optional(),
  notes: z.string().trim().max(500).transform(normalizeUppercaseText).nullable().optional()
});

const saleDraftStageSchema = z.object({
  stage: z.nativeEnum(SaleDraftStage)
});

const saleDraftItemSchema = z.object({
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  unitPrice: z.coerce.number().positive().optional(),
  discount: z.coerce.number().nonnegative().optional()
});

const saleDraftItemUpdateSchema = z.object({
  quantity: z.coerce.number().int().min(1),
  unitPrice: z.coerce.number().positive(),
  discount: z.coerce.number().nonnegative().optional()
});

const saleDraftConfirmSchema = z.object({
  customerId: z.string().uuid().nullable().optional(),
  pricingMode: z.nativeEnum(SalePricingMode).optional(),
  discountTotal: z.coerce.number().nonnegative().optional(),
  taxTotal: z.coerce.number().nonnegative().optional(),
  paidTotal: z.coerce.number().nonnegative().optional(),
  notes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
});

const saleDraftCancelSchema = z.object({
  reason: z.string().trim().min(3).max(400).transform(normalizeUppercaseText).optional()
});

const saleReturnSchema = z.object({
  reason: z.string().trim().min(5).max(400).transform(normalizeUppercaseText),
  items: z
    .array(
      z.object({
        saleItemId: z.string().uuid(),
        quantity: z.coerce.number().int().min(1)
      })
    )
    .min(1, 'Select at least one bill item to return')
});

const saleReturnRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  q: z.string().trim().min(1).max(120).optional(),
  status: z.nativeEnum(SaleReturnRequestStatus).optional(),
  limit: z.coerce.number().int().min(1).max(300).default(120)
});

const saleReturnReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required to reject a return request (minimum 5 characters)'
      });
    }
  });

const creditSaleVoidRequestSchema = z.object({
  reason: z.string().trim().min(5).max(500).transform(normalizeUppercaseText)
});

const creditVoucherEditRequestSchema = z.object({
  newBookNo: z.coerce.number().int().min(1),
  newPageNo: z.coerce.number().int().min(1),
  reason: z.string().trim().min(5).max(500).transform(normalizeUppercaseText),
  detailNotes: z.string().trim().max(1000).transform(normalizeUppercaseText).optional()
});

const creditVoucherEditReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required when rejecting a voucher edit request (minimum 5 characters)'
      });
    }
  });

const creditSaleVoidReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required to reject a credit sale void request (minimum 5 characters)'
      });
    }
  });

const DRAFT_DEMAND_PREFIX = 'DMD';
const INVOICE_PREFIX = 'INV';
const RETURN_REQUEST_PREFIX = 'RTR';
const MAX_DOCUMENT_RETRIES = 12;

async function attachFbrPosSnapshot<T extends { id: string }>(sale: T) {
  const snapshot = await syncSaleToFbrPos(prisma, sale.id);
  return {
    ...sale,
    ...snapshot
  };
}

type DraftSaleWithRelations = Prisma.SaleGetPayload<{
  include: {
    customer: true;
    shop: true;
    items: { include: { part: true } };
  };
}>;

export const salesRouter = Router();
salesRouter.use(authRequired);

function renderPrintPage(title: string, body: string) {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      @page { size: A4; margin: 12mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 760px; margin: 0 auto; position: relative; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px; }
      .title { font-size: 22px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .meta { width: 100%; border-collapse: collapse; margin: 12px 0; }
      .meta td { padding: 6px 8px; border: 1px solid #ddd; font-size: 13px; }
      .status-banner { margin: 0 0 12px; padding: 10px 12px; border-radius: 10px; font-size: 13px; font-weight: 600; }
      .status-banner--warning { background: #fff7e6; border: 1px solid #ffd591; color: #ad6800; }
      .status-banner--muted { background: #fafafa; border: 1px solid #d9d9d9; color: #595959; }
      .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; z-index: 0; }
      .watermark span { transform: rotate(-24deg); font-size: 84px; font-weight: 800; letter-spacing: 6px; opacity: 0.08; color: #cf1322; border: 5px solid rgba(207, 19, 34, 0.18); padding: 14px 22px; border-radius: 18px; }
      .sheet > * { position: relative; z-index: 1; }
      table.items { width: 100%; border-collapse: collapse; margin-top: 12px; }
      table.items th, table.items td { border: 1px solid #ddd; padding: 8px; font-size: 13px; text-align: left; }
      table.items th { background: #fafafa; }
      .num { text-align: right; }
      .totals { margin-top: 14px; margin-left: auto; width: 300px; border-collapse: collapse; }
      .totals td { border: 1px solid #ddd; padding: 8px; font-size: 13px; }
      .totals .label { background: #fafafa; }
      .totals .grand { font-weight: 700; font-size: 15px; }
      .print-note { margin-top: 16px; font-size: 11px; color: #666; }
      @media print { .print-note { display: none; } }
    </style>
  </head>
  <body>
    <div class="sheet">${body}</div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 160);
      });
    </script>
  </body>
</html>`;
}

function parseDocumentSequence(documentNo: string, prefix: string): number {
  const marker = `${prefix}-`;
  const value = documentNo.startsWith(marker) ? documentNo.slice(marker.length) : '';
  const sequence = Number.parseInt(value, 10);
  return Number.isNaN(sequence) ? 0 : sequence;
}

function buildDocumentCode(prefix: string, sequence: number): string {
  return `${prefix}-${String(sequence).padStart(6, '0')}`;
}

function getEffectiveWholesalePrice(part?: { wholesalePrice?: Prisma.Decimal | null; salePrice?: Prisma.Decimal | null }) {
  const wholesalePrice = Number(part?.wholesalePrice ?? 0);
  if (wholesalePrice > 0) {
    return wholesalePrice;
  }
  return Number(part?.salePrice ?? 0);
}

function isInvoiceNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('invoiceNo');
  }

  if (typeof target === 'string') {
    return target.includes('invoiceNo');
  }

  return false;
}

function isReturnRequestNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('requestNo');
  }

  if (typeof target === 'string') {
    return target.includes('requestNo');
  }

  return false;
}

async function generateNextDocumentNo(
  db: PrismaClient | Prisma.TransactionClient,
  prefix: string,
  offset: number
): Promise<string> {
  const latest = await db.sale.findFirst({
    where: { invoiceNo: { startsWith: `${prefix}-` } },
    select: { invoiceNo: true },
    orderBy: { invoiceNo: 'desc' }
  });

  const latestSequence = latest ? parseDocumentSequence(latest.invoiceNo, prefix) : 0;
  return buildDocumentCode(prefix, latestSequence + offset + 1);
}

async function generateNextReturnRequestNo(
  db: PrismaClient | Prisma.TransactionClient,
  offset: number
): Promise<string> {
  const latest = await db.saleReturnRequest.findFirst({
    where: { requestNo: { startsWith: `${RETURN_REQUEST_PREFIX}-` } },
    select: { requestNo: true },
    orderBy: { requestNo: 'desc' }
  });

  const latestSequence = latest ? parseDocumentSequence(latest.requestNo, RETURN_REQUEST_PREFIX) : 0;
  return buildDocumentCode(RETURN_REQUEST_PREFIX, latestSequence + offset + 1);
}

function assertDraftEditable(sale: { status: SaleStatus }) {
  if (sale.status !== SaleStatus.DRAFT) {
    throw new HttpError(400, `Only draft demands can be edited (current status: ${sale.status})`);
  }
}

async function assertPricingModeAllowed(
  db: PrismaClient | Prisma.TransactionClient,
  shopId: string,
  pricingMode: SalePricingMode
) {
  if (pricingMode !== SalePricingMode.WHOLESALE) {
    return;
  }

  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { supportsWholesalePricing: true }
  });

  if (!shop?.supportsWholesalePricing) {
    throw new HttpError(400, 'Wholesale pricing is not enabled for this shop');
  }
}

async function assertDraftCustomerAllowed(
  db: PrismaClient | Prisma.TransactionClient,
  shopId: string,
  customerId?: string | null
) {
  const shop = await db.shop.findUnique({
    where: { id: shopId },
    select: { code: true }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  if (shop.code === 'MAIN' && !customerId) {
    throw new HttpError(400, 'Customer selection is required before creating a Main Store demand draft.');
  }

  if (!customerId) {
    return;
  }

  const customer = await db.customer.findFirst({
    where: {
      id: customerId,
      shopId
    },
    select: { id: true, businessName: true, fullName: true }
  });

  if (!customer) {
    throw new HttpError(400, 'Selected customer does not belong to this shop.');
  }

  const activeDraft = await db.sale.findFirst({
    where: {
      shopId,
      customerId,
      status: SaleStatus.DRAFT
    },
    select: {
      invoiceNo: true,
      draftStage: true
    },
    orderBy: { createdAt: 'desc' }
  });

  if (activeDraft) {
    const customerLabel = customer.businessName?.trim() || customer.fullName;
    const stageLabel = activeDraft.draftStage ?? SaleDraftStage.DEMAND;
    throw new HttpError(
      409,
      `${customerLabel} already has draft demand ${activeDraft.invoiceNo} in process (${stageLabel}). Complete or cancel that draft first.`
    );
  }
}

async function assertDraftPartAvailability(
  db: PrismaClient | Prisma.TransactionClient,
  shopId: string,
  partId: string,
  requestedQuantity: number,
  currentReservedQuantity = 0
) {
  const stock = await db.inventoryStock.findUnique({
    where: {
      shopId_partId: {
        shopId,
        partId
      }
    },
    select: {
      quantity: true,
      reserved: true
    }
  });

  if (!stock) {
    throw new HttpError(400, 'Stock record was not found for this part');
  }

  const availableQuantity = Math.max(0, Number(stock.quantity) - Number(stock.reserved) + Number(currentReservedQuantity));
  if (requestedQuantity > availableQuantity) {
    throw new HttpError(
      400,
      `Only ${availableQuantity} qty is available to place in draft right now for this part.`
    );
  }
}

function computeDraftTotals(items: Array<{ quantity: number; unitPrice: Prisma.Decimal | number; discount: Prisma.Decimal | number }>) {
  const subTotal = items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0);
  const lineDiscountTotal = 0;
  const netTotal = Math.max(0, subTotal - lineDiscountTotal);

  return {
    subTotal,
    lineDiscountTotal,
    netTotal
  };
}

async function recalcDraftTotals(tx: Prisma.TransactionClient, saleId: string) {
  const items = await tx.saleItem.findMany({
    where: { saleId },
    select: {
      quantity: true,
      unitPrice: true,
      discount: true
    }
  });

  const totals = computeDraftTotals(items);

  await tx.sale.update({
    where: { id: saleId },
    data: {
      subTotal: totals.subTotal,
      discountTotal: totals.lineDiscountTotal,
      taxTotal: 0,
      netTotal: totals.netTotal,
      paidTotal: 0,
      dueTotal: totals.netTotal
    }
  });
}

async function loadDraftForResponse(db: PrismaClient | Prisma.TransactionClient, draftId: string) {
  return db.sale.findUniqueOrThrow({
    where: { id: draftId },
    include: {
      customer: true,
      shop: true,
      items: {
        include: {
          part: true
        }
      }
    }
  });
}

async function repriceDraftItems(
  tx: Prisma.TransactionClient,
  saleId: string,
  shopId: string,
  pricingMode: SalePricingMode
) {
  const items = await tx.saleItem.findMany({
    where: { saleId },
    include: {
      part: {
        select: {
          id: true,
          shopId: true,
          salePrice: true,
          wholesalePrice: true
        }
      }
    }
  });

  for (const item of items) {
    if (!item.part || item.part.shopId !== shopId) {
      continue;
    }

    const unitPrice =
      pricingMode === SalePricingMode.WHOLESALE ? getEffectiveWholesalePrice(item.part) : Number(item.part.salePrice);

    await tx.saleItem.update({
      where: { id: item.id },
      data: {
        unitPrice,
        lineTotal: item.quantity * unitPrice - Number(item.discount)
      }
    });
  }
}

function buildDraftPrintBody(draft: DraftSaleWithRelations) {
  const businessName = draft.customer?.businessName?.trim() || draft.customer?.fullName || 'Walk-in / Counter Order';
  const contactName = draft.customer?.fullName?.trim();
  const showContactName = Boolean(contactName && contactName !== businessName);
  const rows = draft.items
    .map(
      (item) =>
        `<tr><td>${item.part?.code ?? '-'}</td><td>${item.description}</td><td class="num">${Number(item.unitPrice).toFixed(2)}</td><td class="num">${item.quantity}</td><td class="num">${Number(item.lineTotal).toFixed(2)}</td></tr>`
    )
    .join('');

  return `
    <div class="head">
      <h1 class="title">Draft Demand ${draft.invoiceNo}</h1>
      <div class="muted">Printed: ${new Date().toLocaleString()}</div>
    </div>
    <table class="meta">
      <tr><td><strong>Shop</strong></td><td>${draft.shop.code} - ${draft.shop.name}</td></tr>
      <tr><td><strong>Business Name</strong></td><td>${businessName}</td></tr>
      ${showContactName ? `<tr><td><strong>Contact Name</strong></td><td>${contactName}</td></tr>` : ''}
      <tr><td><strong>Draft Stage</strong></td><td>${draft.draftStage ?? SaleDraftStage.DEMAND}</td></tr>
      <tr><td><strong>Price Tier</strong></td><td>${draft.pricingMode}</td></tr>
      <tr><td><strong>Notes</strong></td><td>${draft.notes?.trim() || '-'}</td></tr>
    </table>
    <table class="items">
      <thead><tr><th>Code</th><th>Item</th><th class="num">Unit Price</th><th class="num">Qty</th><th class="num">Line Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <table class="totals">
      <tr><td class="label">Sub Total</td><td class="num">${Number(draft.subTotal).toFixed(2)}</td></tr>
      <tr><td class="label grand">Current Estimate</td><td class="num grand">${Number(draft.netTotal).toFixed(2)}</td></tr>
    </table>
    <div class="print-note">Draft — not yet an invoice. Inventory & accounts post on confirmation.</div>
  `;
}

type ReturnableSale = Prisma.SaleGetPayload<{
  include: {
    customer: true;
    items: {
      include: {
        part: true;
      };
    };
    warranties: true;
    serviceJob: {
      select: {
        id: true;
        jobNo: true;
        vehicleRegistrationNo: true;
        vehicleChassisNo: true;
        vehicleEngineNo: true;
      };
    };
  };
}>;

function roundMoney(value: number) {
  return Number(value.toFixed(2));
}

async function executeSaleReturn(
  tx: Prisma.TransactionClient,
  sale: ReturnableSale,
  requestItems: Array<{ saleItemId: string; quantityRequested: number }>,
  userId: string | undefined,
  reason: string
) {
  if (sale.status === SaleStatus.DRAFT) {
    throw new HttpError(400, 'Draft demands must be cancelled from the draft workflow, not returned as invoices');
  }

  if (sale.status === SaleStatus.CANCELLED) {
    throw new HttpError(409, `Invoice ${sale.invoiceNo} is already returned`);
  }

  const requestItemMap = new Map(requestItems.map((item) => [item.saleItemId, Number(item.quantityRequested)]));
  const selectedItems = sale.items
    .map((item) => {
      const requestedQty = Number(requestItemMap.get(item.id) ?? 0);
      const remainingQty = Number(item.quantity) - Number(item.quantityReturned ?? 0);
      return { item, requestedQty, remainingQty };
    })
    .filter((entry) => entry.requestedQty > 0);

  if (selectedItems.length === 0) {
    throw new HttpError(400, 'Select at least one bill item to return');
  }

  for (const entry of selectedItems) {
    if (entry.remainingQty <= 0) {
      throw new HttpError(400, `${entry.item.description} is already fully returned`);
    }
    if (entry.requestedQty > entry.remainingQty) {
      throw new HttpError(
        400,
        `Return qty for ${entry.item.description} cannot exceed remaining qty (${entry.remainingQty})`
      );
    }
  }

  const returnSubTotal = roundMoney(
    selectedItems.reduce((sum, entry) => sum + entry.requestedQty * Number(entry.item.unitPrice), 0)
  );
  const returnLineDiscount = roundMoney(
    selectedItems.reduce((sum, entry) => {
      const baseQty = Number(entry.item.quantity);
      const ratio = baseQty > 0 ? entry.requestedQty / baseQty : 0;
      return sum + Number(entry.item.discount) * ratio;
    }, 0)
  );
  const saleSubTotal = Number(sale.subTotal);
  const saleLineDiscount = sale.items.reduce((sum, item) => sum + Number(item.discount), 0);
  const invoiceDiscountOnly = Math.max(0, Number(sale.discountTotal) - saleLineDiscount);
  const invoiceDiscountShare = saleSubTotal > 0 ? roundMoney(invoiceDiscountOnly * (returnSubTotal / saleSubTotal)) : 0;
  const taxShare = saleSubTotal > 0 ? roundMoney(Number(sale.taxTotal) * (returnSubTotal / saleSubTotal)) : 0;
  const returnNetTotal = roundMoney(returnSubTotal - returnLineDiscount - invoiceDiscountShare + taxShare);
  const refundablePaid = Math.min(Number(sale.paidTotal), returnNetTotal);
  const receivableReduction = roundMoney(returnNetTotal - refundablePaid);

  // Restore stock for all returned parts in parallel — eliminates N sequential
  // findUnique+create/update+create round-trips per item.
  const stockEntries = selectedItems.filter((e) => e.item.partId && e.requestedQty > 0);

  await Promise.all(
    stockEntries.map(async (entry) => {
      const { item, requestedQty } = entry;

      // upsert: increment if row exists, create with the returned qty if not
      await tx.inventoryStock.upsert({
        where: {
          shopId_partId: {
            shopId: sale.shopId,
            partId: item.partId!
          }
        },
        update: { quantity: { increment: requestedQty } },
        create: {
          shopId: sale.shopId,
          partId: item.partId!,
          quantity: requestedQty
        }
      });

      await tx.inventoryTransaction.create({
        data: {
          shopId: sale.shopId,
          partId: item.partId!,
          txnType: InventoryTxnType.RETURN_IN,
          quantity: requestedQty,
          referenceType: 'SALE_RETURN',
          referenceId: sale.id,
          notes: `Returned from ${sale.invoiceNo}. Reason: ${reason}. Item: ${item.description}`,
          createdById: userId
        }
      });

      await materializeReferenceAllocationsAsIncomingBatches(tx, {
        sourceShopId: sale.shopId,
        sourcePartId: item.partId!,
        targetShopId: sale.shopId,
        targetPartId: item.partId!,
        quantity: requestedQty,
        referenceType: 'SALE',
        referenceId: sale.id,
        referenceLineId: item.id,
        fallbackUnitCost: entry.item.part?.purchasePrice
      });
    })
  );

  // Process saleItem quantity updates and warranty voids in parallel per item.
  await Promise.all(
    selectedItems.map(async (entry) => {
      await tx.saleItem.update({
        where: { id: entry.item.id },
        data: { quantityReturned: { increment: entry.requestedQty } }
      });

      if (entry.requestedQty <= 0) return;

      // Collect oldest active warranty IDs up to return qty, then void in one shot.
      const activeWarranties = await tx.warranty.findMany({
        where: {
          saleItemId: entry.item.id,
          status: { not: WarrantyStatus.VOID }
        },
        orderBy: { createdAt: 'asc' },
        take: entry.requestedQty,
        select: { id: true }
      });

      if (activeWarranties.length > 0) {
        await tx.warranty.updateMany({
          where: { id: { in: activeWarranties.map((w) => w.id) } },
          data: {
            status: WarrantyStatus.VOID,
            notes: `Voided due to return of ${sale.invoiceNo}. Reason: ${reason}`
          }
        });
      }
    })
  );

  const returnPostingLines: Array<{
    shopId: string;
    accountHeadCode: string;
    source: FinancialSource;
    sourceRefId?: string;
    description: string;
    direction: FinancialDirection;
    amount: number;
    createdById?: string;
  }> = [
    ...buildSaleReturnRevenueEntries({
      shopId: sale.shopId,
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      selectedItems,
      invoiceDiscountShare,
      taxShare,
      createdById: userId
    })
  ];

  if (refundablePaid > 0) {
    returnPostingLines.push({
      shopId: sale.shopId,
      accountHeadCode: getSalePaymentAccountHeadCode(sale.paymentMethod),
      source: FinancialSource.SALE,
      sourceRefId: sale.id,
      description: getSaleReceiptReversalDescription(sale.invoiceNo, sale.paymentMethod),
      direction: FinancialDirection.CREDIT,
      amount: refundablePaid,
      createdById: userId
    });
  }

  if (receivableReduction > 0) {
    returnPostingLines.push({
      shopId: sale.shopId,
      accountHeadCode: 'RECEIVABLE',
      source: FinancialSource.SALE,
      sourceRefId: sale.id,
      description: `Receivable reversal for ${sale.invoiceNo}`,
      direction: FinancialDirection.CREDIT,
      amount: receivableReduction,
      createdById: userId
    });
  }

  if (returnPostingLines.length > 1) {
    await createBalancedFinancialEntries(tx, returnPostingLines, {
      label: `Sale return ${sale.invoiceNo}`
    });
  }

  const allItemsReturned = sale.items.every((item) => {
    const requestedQty = Number(requestItemMap.get(item.id) ?? 0);
    return Number(item.quantityReturned ?? 0) + requestedQty >= Number(item.quantity);
  });

  const priorNotes = sale.notes?.trim();
  const returnLog = `[RETURNED ${new Date().toISOString()}] ${reason}`;

  const updatedSale = await tx.sale.update({
    where: { id: sale.id },
    data: {
      status: allItemsReturned ? SaleStatus.CANCELLED : SaleStatus.CONFIRMED,
      serviceJobId: allItemsReturned ? null : sale.serviceJobId,
      subTotal: { decrement: returnSubTotal },
      discountTotal: { decrement: roundMoney(returnLineDiscount + invoiceDiscountShare) },
      taxTotal: { decrement: taxShare },
      netTotal: { decrement: returnNetTotal },
      paidTotal: { decrement: refundablePaid },
      dueTotal: { decrement: receivableReduction },
      notes: priorNotes ? `${priorNotes}\n${returnLog}` : returnLog
    },
    include: {
      customer: true,
      serviceJob: {
        select: {
          id: true,
          jobNo: true,
          vehicleRegistrationNo: true,
          vehicleChassisNo: true,
          vehicleEngineNo: true
        }
      },
      items: { include: { part: true } }
    }
  });

  if (sale.serviceJobId && allItemsReturned) {
    await tx.serviceJob.update({
      where: { id: sale.serviceJobId },
      data: {
        saleId: null,
        status: ServiceJobStatus.WAITING_BILL,
        completedAt: null,
        closedAt: null
      }
    });
  }

  await audit(tx, {
    shopId: sale.shopId,
    userId,
    action: 'RETURN',
    entity: 'Sale',
    entityId: sale.id,
    details: {
      invoiceNo: sale.invoiceNo,
      reason,
      returnNetTotal,
      items: selectedItems.map((entry) => ({
        saleItemId: entry.item.id,
        description: entry.item.description,
        quantityReturned: entry.requestedQty
      }))
    }
  });

  return updatedSale;
}

async function createSaleReturnRequest(
  db: PrismaClient | Prisma.TransactionClient,
  sale: {
    id: string;
    shopId: string;
    invoiceNo: string;
    status: SaleStatus;
    serviceJobId?: string | null;
    items: Array<{
      id: string;
      description: string;
      quantity: number;
      quantityReturned?: number | null;
    }>;
  },
  items: Array<{ saleItemId: string; quantityRequested: number }>,
  reason: string,
  userId: string | undefined
) {
  if (sale.status === SaleStatus.DRAFT) {
    throw new HttpError(400, 'Draft demands must be cancelled from the draft workflow, not returned as invoices');
  }

  if (sale.status === SaleStatus.CANCELLED) {
    throw new HttpError(409, `Invoice ${sale.invoiceNo} is already returned`);
  }

  const pendingCreditVoid = await db.creditSaleVoidRequest.findFirst({
    where: {
      saleId: sale.id,
      status: CreditSaleVoidRequestStatus.REQUESTED
    },
    select: {
      id: true,
      requestedAt: true
    }
  });

  if (pendingCreditVoid) {
    throw new HttpError(409, `Credit sale void approval is already pending for ${sale.invoiceNo}.`);
  }

  const existingPendingRequest = await db.saleReturnRequest.findFirst({
    where: {
      saleId: sale.id,
      status: SaleReturnRequestStatus.REQUESTED
    }
  });

  if (existingPendingRequest) {
    throw new HttpError(409, `Return approval is already pending on ${existingPendingRequest.requestNo}`);
  }

  const saleItemsById = new Map(sale.items.map((item) => [item.id, item]));
  const normalizedItems = items.map((item) => ({
    saleItemId: item.saleItemId,
    quantityRequested: Number(item.quantityRequested)
  }));

  if (normalizedItems.length === 0) {
    throw new HttpError(400, 'Select at least one bill item to return');
  }

  const seenItemIds = new Set<string>();
  for (const item of normalizedItems) {
    const saleItem = saleItemsById.get(item.saleItemId);
    if (!saleItem) {
      throw new HttpError(400, 'One or more selected bill items do not belong to this invoice');
    }
    if (seenItemIds.has(item.saleItemId)) {
      throw new HttpError(400, `Duplicate return line selected for ${saleItem.description}`);
    }
    seenItemIds.add(item.saleItemId);
    if (item.quantityRequested <= 0) {
      throw new HttpError(400, `Return qty for ${saleItem.description} must be at least 1`);
    }
    const remainingQty = Number(saleItem.quantity) - Number(saleItem.quantityReturned ?? 0);
    if (remainingQty <= 0) {
      throw new HttpError(400, `${saleItem.description} is already fully returned`);
    }
    if (item.quantityRequested > remainingQty) {
      throw new HttpError(400, `Return qty for ${saleItem.description} cannot exceed remaining qty (${remainingQty})`);
    }
  }

  let createdRequest:
    | Prisma.SaleReturnRequestGetPayload<{
        include: {
          sale: { include: { customer: true, serviceJob: true, items: true } };
          requestedBy: true;
          reviewedBy: true;
          items: {
            include: {
              saleItem: true;
            };
          };
        };
      }>
    | null = null;

  for (let attempt = 0; attempt < MAX_DOCUMENT_RETRIES; attempt += 1) {
    const requestNo = await generateNextReturnRequestNo(db, attempt);

    try {
      createdRequest = await db.saleReturnRequest.create({
        data: {
          shopId: sale.shopId,
          saleId: sale.id,
          requestNo,
          reason,
          requestedById: userId,
          items: {
            create: normalizedItems
          }
        },
        include: {
          sale: {
            include: {
              customer: true,
              serviceJob: true,
              items: true
            }
          },
          requestedBy: true,
          reviewedBy: true,
          items: {
            include: {
              saleItem: true
            }
          }
        }
      });
      break;
    } catch (error) {
      if (isReturnRequestNoUniqueError(error) && attempt < MAX_DOCUMENT_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  if (!createdRequest) {
    throw new HttpError(500, 'Failed to generate return request number. Please retry.');
  }

  await audit(db, {
    shopId: sale.shopId,
    userId,
    action: 'REQUEST_RETURN',
    entity: 'SaleReturnRequest',
    entityId: createdRequest.id,
    details: {
      requestNo: createdRequest.requestNo,
      invoiceNo: sale.invoiceNo,
      reason,
      serviceInvoice: Boolean(sale.serviceJobId),
      items: normalizedItems
    }
  });

  return createdRequest;
}

salesRouter.get(
  '/wholesale-demand-reserve',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateQuery(wholesaleReserveQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof wholesaleReserveQuerySchema>;
    assertShopAccess(req, shopId);

    const shop = await prisma.shop.findUnique({
      where: { id: shopId },
      select: { code: true, supportsWholesalePricing: true }
    });

    if (!shop) {
      throw new HttpError(404, 'Shop not found');
    }

    if (shop.code !== 'MAIN' || !shop.supportsWholesalePricing) {
      return res.json({ rows: [] });
    }

    const mainParts = await prisma.part.findMany({
      where: {
        shopId,
        isArchived: false
      },
      select: {
        id: true,
        uniquePartId: true
      }
    });

    const demandGroupKeyByPartId = new Map<string, string>();
    const demandGroupKeys = new Set<string>();
    for (const part of mainParts) {
      const demandGroupKey = part.uniquePartId || `PART:${part.id}`;
      demandGroupKeyByPartId.set(part.id, demandGroupKey);
      demandGroupKeys.add(demandGroupKey);
    }

    const uniquePartIds = Array.from(
      new Set(mainParts.map((part) => part.uniquePartId).filter((value): value is string => Boolean(value)))
    );
    const linkedParts = uniquePartIds.length
      ? await prisma.part.findMany({
          where: {
            uniquePartId: { in: uniquePartIds },
            isArchived: false
          },
          select: {
            id: true,
            uniquePartId: true
          }
        })
      : [];

    for (const linkedPart of linkedParts) {
      demandGroupKeyByPartId.set(linkedPart.id, linkedPart.uniquePartId);
      demandGroupKeys.add(linkedPart.uniquePartId);
    }

    const currentMonthStart = dayjs().startOf('month').toDate();
    const currentMonthEnd = dayjs().endOf('month').toDate();
    const allPartIds = Array.from(new Set([...mainParts.map((part) => part.id), ...linkedParts.map((part) => part.id)]));

    const soldRows = allPartIds.length
      ? await prisma.saleItem.findMany({
          where: {
            partId: { in: allPartIds },
            sale: {
              status: SaleStatus.CONFIRMED,
              saleDate: { gte: currentMonthStart, lte: currentMonthEnd }
            }
          },
          select: {
            partId: true,
            quantity: true,
            quantityReturned: true
          }
        })
      : [];

    const reserveByGroup = new Map<string, number>();
    for (const row of soldRows) {
      const demandGroupKey = demandGroupKeyByPartId.get(row.partId) ?? `PART:${row.partId}`;
      const netQty = Math.max(0, Number(row.quantity ?? 0) - Number(row.quantityReturned ?? 0));
      reserveByGroup.set(demandGroupKey, (reserveByGroup.get(demandGroupKey) ?? 0) + netQty);
    }

    const openPurchaseRows = allPartIds.length
      ? await prisma.purchaseOrderItem.findMany({
          where: {
            partId: { in: allPartIds },
            purchaseOrder: {
              status: {
                in: [
                  PurchaseOrderStatus.DRAFT,
                  PurchaseOrderStatus.SUBMITTED,
                  PurchaseOrderStatus.ORDERED,
                  PurchaseOrderStatus.PARTIALLY_RECEIVED
                ]
              }
            }
          },
          select: {
            partId: true,
            quantity: true,
            receivedQty: true
          }
        })
      : [];

    const onOrderByGroup = new Map<string, number>();
    for (const row of openPurchaseRows) {
      const demandGroupKey = demandGroupKeyByPartId.get(row.partId) ?? `PART:${row.partId}`;
      const pendingQty = Math.max(0, Number(row.quantity ?? 0) - Number(row.receivedQty ?? 0));
      onOrderByGroup.set(demandGroupKey, (onOrderByGroup.get(demandGroupKey) ?? 0) + pendingQty);
    }

    res.json({
      rows: mainParts.map((part) => {
        const demandGroupKey = demandGroupKeyByPartId.get(part.id) ?? `PART:${part.id}`;
        return {
          partId: part.id,
          reserveQty: Math.max(0, Math.ceil(reserveByGroup.get(demandGroupKey) ?? 0)),
          onOrderQty: Math.max(0, Math.ceil(onOrderByGroup.get(demandGroupKey) ?? 0))
        };
      })
    });
  })
);

salesRouter.get(
  '/',
  validateQuery(saleListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, q, invoiceNo, customerId, serviceJobId, status, limit } = req.query as z.infer<
      typeof saleListQuerySchema
    >;
    assertShopAccess(req, shopId);
    const searchTerm = q?.trim();
    const invoiceTerm = invoiceNo?.trim();

    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        ...(customerId ? { customerId } : {}),
        ...(serviceJobId ? { serviceJobId } : {}),
        ...(status ? { status } : {}),
        ...(invoiceTerm
          ? {
              invoiceNo: {
                contains: invoiceTerm,
                mode: 'insensitive'
              }
            }
          : {}),
        ...(searchTerm
          ? {
              OR: [
                {
                  invoiceNo: {
                    contains: searchTerm,
                    mode: 'insensitive'
                  }
                },
                {
                  customer: {
                    businessName: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  customer: {
                    fullName: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  customer: {
                    phone: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  serviceJob: {
                    jobNo: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  serviceJob: {
                    vehicleRegistrationNo: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  serviceJob: {
                    vehicleChassisNo: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                },
                {
                  serviceJob: {
                    vehicleEngineNo: {
                      contains: searchTerm,
                      mode: 'insensitive'
                    }
                  }
                }
              ]
            }
          : {})
      },
      take: limit,
      include: {
        customer: true,
        serviceJob: {
          select: {
            id: true,
            jobNo: true,
            vehicleRegistrationNo: true,
            vehicleChassisNo: true,
            vehicleEngineNo: true,
            vehicleType: true,
            vehicleMake: true,
            vehicleModel: true,
            odometerKm: true,
            openedAt: true,
            completedAt: true,
            assignedTo: {
              select: {
                fullName: true,
                username: true
              }
            }
          }
        },
        returnRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        },
        items: { include: { part: true } },
        creditSaleVoidRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        }
      },
      orderBy: { saleDate: 'desc' }
    });

    res.json(sales);
  })
);

salesRouter.get(
  '/return-requests',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateQuery(saleReturnRequestListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, q, status, limit } = req.query as z.infer<typeof saleReturnRequestListQuerySchema>;
    assertShopAccess(req, shopId);
    const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
    const searchTerm = q?.trim();

    const requests = await prisma.saleReturnRequest.findMany({
      where: {
        shopId,
        ...(status ? { status } : {}),
        ...(!isSystemAdmin ? { requestedById: req.user?.id } : {}),
        ...(searchTerm
          ? {
              OR: [
                { requestNo: { contains: searchTerm, mode: 'insensitive' } },
                { reason: { contains: searchTerm, mode: 'insensitive' } },
                { sale: { invoiceNo: { contains: searchTerm, mode: 'insensitive' } } },
                { sale: { customer: { fullName: { contains: searchTerm, mode: 'insensitive' } } } },
                { sale: { serviceJob: { jobNo: { contains: searchTerm, mode: 'insensitive' } } } }
              ]
            }
          : {})
      },
      take: limit,
      include: {
        sale: {
          include: {
            customer: true,
            serviceJob: {
              select: {
                id: true,
                jobNo: true,
                vehicleRegistrationNo: true
              }
            }
          }
        },
        items: {
          include: {
            saleItem: {
              include: {
                part: true
              }
            }
          }
        },
        requestedBy: {
          select: {
            id: true,
            fullName: true,
            username: true
          }
        },
        reviewedBy: {
          select: {
            id: true,
            fullName: true,
            username: true
          }
        }
      },
      orderBy: [{ status: 'asc' }, { requestedAt: 'desc' }]
    });

    res.json(requests);
  })
);

salesRouter.post(
  '/return-requests/:id/review',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleReturnReviewSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'sale-return')
    ) {
      throw new HttpError(403, 'Sale return review is restricted to approvers with sale-return queue access.');
    }

    const request = await prisma.saleReturnRequest.findUnique({
      where: { id: req.params.id },
      include: {
        sale: {
          include: {
            customer: true,
            items: { include: { part: true } },
            warranties: true,
            serviceJob: {
              select: {
                id: true,
                jobNo: true,
                vehicleRegistrationNo: true,
                vehicleChassisNo: true,
                vehicleEngineNo: true
              }
            }
          }
        },
        items: {
          include: {
            saleItem: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Return request not found');
    }

    assertShopAccess(req, request.shopId);

    if (request.status !== SaleReturnRequestStatus.REQUESTED) {
      throw new HttpError(409, `${request.requestNo} is already ${request.status.toLowerCase()}`);
    }

    const reviewNotes = req.body.reviewNotes?.trim() || null;

    const result = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        const rejectedRequest = await tx.saleReturnRequest.update({
          where: { id: request.id },
          data: {
            status: SaleReturnRequestStatus.REJECTED,
            reviewedById: req.user?.id,
            reviewedAt: new Date(),
            reviewNotes
          },
          include: {
            sale: {
              include: {
                customer: true,
                serviceJob: true,
                items: { include: { part: true } }
              }
            },
            requestedBy: true,
            reviewedBy: true,
            items: {
              include: {
                saleItem: true
              }
            }
          }
        });

        await audit(tx, {
          shopId: request.shopId,
          userId: req.user?.id,
          action: 'REJECT_RETURN',
          entity: 'SaleReturnRequest',
          entityId: request.id,
          details: {
            requestNo: request.requestNo,
            invoiceNo: request.sale.invoiceNo,
            reviewNotes
          }
        });

        return { request: rejectedRequest, sale: null };
      }

      await assertFinancialPeriodOpen(tx, {
        shopId: request.shopId,
        actionDate: new Date(),
        actionLabel: 'sale return reversals'
      });
      await assertFinancialPeriodOpen(tx, {
        shopId: request.shopId,
        actionDate: request.sale.saleDate,
        actionLabel: 'changes to recorded sales invoices'
      });

      const returnedSale = await executeSaleReturn(
        tx,
        request.sale,
        request.items.map((item) => ({
          saleItemId: item.saleItemId,
          quantityRequested: item.quantityRequested
        })),
        req.user?.id,
        request.reason
      );

      const approvedRequest = await tx.saleReturnRequest.update({
        where: { id: request.id },
        data: {
          status: SaleReturnRequestStatus.APPROVED,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          approvedAt: new Date(),
          reviewNotes
        },
        include: {
            sale: {
              include: {
                customer: true,
                serviceJob: true,
                items: { include: { part: true } }
              }
            },
            requestedBy: true,
            reviewedBy: true,
            items: {
              include: {
                saleItem: true
              }
            }
          }
        });

      await audit(tx, {
        shopId: request.shopId,
        userId: req.user?.id,
        action: 'APPROVE_RETURN',
        entity: 'SaleReturnRequest',
        entityId: request.id,
          details: {
            requestNo: request.requestNo,
            invoiceNo: request.sale.invoiceNo,
            reviewNotes,
            items: request.items.map((item) => ({
              saleItemId: item.saleItemId,
              quantityRequested: item.quantityRequested
            }))
          }
        });

      return { request: approvedRequest, sale: returnedSale };
    });

    res.json(result);
  })
);

salesRouter.get(
  '/drafts',
  validateQuery(saleDraftListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, q, stage, limit } = req.query as z.infer<typeof saleDraftListQuerySchema>;
    assertShopAccess(req, shopId);
    const searchTerm = q?.trim();

    const drafts = await prisma.sale.findMany({
      where: {
        shopId,
        status: SaleStatus.DRAFT,
        ...(stage ? { draftStage: stage } : {}),
        ...(searchTerm
          ? {
              OR: [
                { invoiceNo: { contains: searchTerm, mode: 'insensitive' } },
                { notes: { contains: searchTerm, mode: 'insensitive' } },
                { customer: { businessName: { contains: searchTerm, mode: 'insensitive' } } },
                { customer: { fullName: { contains: searchTerm, mode: 'insensitive' } } },
                { customer: { phone: { contains: searchTerm, mode: 'insensitive' } } },
                { items: { some: { description: { contains: searchTerm, mode: 'insensitive' } } } },
                { items: { some: { part: { code: { contains: searchTerm, mode: 'insensitive' } } } } },
                { items: { some: { part: { name: { contains: searchTerm, mode: 'insensitive' } } } } }
              ]
            }
          : {})
      },
      include: {
        customer: true,
        shop: true,
        items: {
          include: {
            part: true
          }
        }
      },
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit
    });

    res.json(drafts);
  })
);

salesRouter.post(
  '/drafts',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftCreateSchema),
  asyncHandler(async (req, res) => {
    const { shopId, customerId, pricingMode = SalePricingMode.RETAIL, notes } = req.body as z.infer<typeof saleDraftCreateSchema>;
    assertShopAccess(req, shopId);

    await assertPricingModeAllowed(prisma, shopId, pricingMode);
    await assertDraftCustomerAllowed(prisma, shopId, customerId);

    let createdDraft: DraftSaleWithRelations | null = null;

    for (let attempt = 0; attempt < MAX_DOCUMENT_RETRIES; attempt += 1) {
      const draftNo = await generateNextDocumentNo(prisma, DRAFT_DEMAND_PREFIX, attempt);

      try {
        createdDraft = await prisma.$transaction(async (tx) => {
          const created = await tx.sale.create({
            data: {
              shopId,
              invoiceNo: draftNo,
              customerId: customerId ?? null,
              status: SaleStatus.DRAFT,
              pricingMode,
              draftStage: SaleDraftStage.DEMAND,
              subTotal: 0,
              discountTotal: 0,
              taxTotal: 0,
              netTotal: 0,
              paidTotal: 0,
              dueTotal: 0,
              notes: notes?.trim() || null,
              createdById: req.user?.id
            },
            include: {
              customer: true,
              shop: true,
              items: { include: { part: true } }
            }
          });

          await audit(tx, {
            shopId,
            userId: req.user?.id,
            action: 'CREATE_DRAFT',
            entity: 'Sale',
            entityId: created.id,
            details: {
              draftNo: created.invoiceNo,
              stage: created.draftStage
            }
          });

          return created;
        });
        break;
      } catch (error) {
        if (isInvoiceNoUniqueError(error) && attempt < MAX_DOCUMENT_RETRIES - 1) {
          continue;
        }
        throw error;
      }
    }

    if (!createdDraft) {
      throw new HttpError(500, 'Failed to generate draft demand number. Please retry.');
    }

    res.status(201).json(createdDraft);
  })
);

salesRouter.patch(
  '/drafts/:id',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftUpdateSchema),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    const { pricingMode, notes } = req.body as z.infer<typeof saleDraftUpdateSchema>;

    const updatedDraft = await prisma.$transaction(async (tx) => {
      if (pricingMode) {
        await assertPricingModeAllowed(tx, draft.shopId, pricingMode);
      }

      await tx.sale.update({
        where: { id: draft.id },
        data: {
          pricingMode: pricingMode ?? undefined,
          notes: notes === undefined ? undefined : notes,
          updatedAt: new Date()
        }
      });

      if (pricingMode && pricingMode !== draft.pricingMode) {
        await repriceDraftItems(tx, draft.id, draft.shopId, pricingMode);
        await recalcDraftTotals(tx, draft.id);
      }

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'UPDATE_DRAFT',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          customerId: draft.customerId,
          pricingMode: pricingMode ?? draft.pricingMode
        }
      });

      return loadDraftForResponse(tx, draft.id);
    });

    res.json(updatedDraft);
  })
);

salesRouter.post(
  '/drafts/:id/stage',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftStageSchema),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    const { stage } = req.body as z.infer<typeof saleDraftStageSchema>;

    if (stage !== SaleDraftStage.DEMAND && draft.items.length === 0) {
      throw new HttpError(400, 'Add at least one item before moving this draft beyond Demand');
    }

    const updatedDraft = await prisma.$transaction(async (tx) => {
      await tx.sale.update({
        where: { id: draft.id },
        data: {
          draftStage: stage,
          updatedAt: new Date()
        }
      });

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'SET_STAGE',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          stage
        }
      });

      return loadDraftForResponse(tx, draft.id);
    });

    res.json(updatedDraft);
  })
);

salesRouter.post(
  '/drafts/:id/items',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftItemSchema),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    const { partId, quantity, unitPrice } = req.body as z.infer<typeof saleDraftItemSchema>;

    const updatedDraft = await prisma.$transaction(async (tx) => {
      const part = await tx.part.findFirst({
        where: {
          id: partId,
          shopId: draft.shopId
        },
        select: {
          id: true,
          code: true,
          name: true,
          salePrice: true,
          wholesalePrice: true,
          warrantyApplicable: true,
          warrantyMonths: true
        }
      });
      if (!part) {
        throw new HttpError(404, 'Selected part was not found in this shop');
      }

      const duplicateLine = draft.items.find((item) => item.partId === partId);
      if (duplicateLine) {
        throw new HttpError(409, `Part already exists in this draft demand. Edit the existing line for ${part.code} - ${part.name}.`);
      }

      await assertDraftPartAvailability(tx, draft.shopId, partId, quantity);

      const effectiveUnitPrice =
        unitPrice ??
        Number(draft.pricingMode === SalePricingMode.WHOLESALE ? getEffectiveWholesalePrice(part) : part.salePrice);

      await tx.saleItem.create({
        data: {
          saleId: draft.id,
          partId,
          description: part.name,
          quantity,
          unitPrice: effectiveUnitPrice,
          discount: 0,
          lineTotal: quantity * effectiveUnitPrice,
          warrantyMonths: part.warrantyApplicable ? part.warrantyMonths : 0
        }
      });

      await tx.inventoryStock.update({
        where: {
          shopId_partId: {
            shopId: draft.shopId,
            partId
          }
        },
        data: {
          reserved: {
            increment: quantity
          }
        }
      });

      await recalcDraftTotals(tx, draft.id);

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'ADD_LINE',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          partCode: part.code,
          partName: part.name,
          quantity,
          unitPrice: effectiveUnitPrice
        }
      });

      return loadDraftForResponse(tx, draft.id);
    });

    res.status(201).json(updatedDraft);
  })
);

salesRouter.patch(
  '/drafts/:id/items/:itemId',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftItemUpdateSchema),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    const existingItem = draft.items.find((item) => item.id === req.params.itemId);
    if (!existingItem) {
      throw new HttpError(404, 'Draft demand line not found');
    }

    const { quantity, unitPrice } = req.body as z.infer<typeof saleDraftItemUpdateSchema>;

    const updatedDraft = await prisma.$transaction(async (tx) => {
      if (existingItem.partId) {
        await assertDraftPartAvailability(tx, draft.shopId, existingItem.partId, quantity, Number(existingItem.quantity));
      }

      await tx.saleItem.update({
        where: { id: existingItem.id },
        data: {
          quantity,
          unitPrice,
          discount: 0,
          lineTotal: quantity * unitPrice
        }
      });

      if (existingItem.partId) {
        const quantityDelta = Number(quantity) - Number(existingItem.quantity);
        if (quantityDelta !== 0) {
          await tx.inventoryStock.update({
            where: {
              shopId_partId: {
                shopId: draft.shopId,
                partId: existingItem.partId
              }
            },
            data: {
              reserved:
                quantityDelta > 0
                  ? { increment: quantityDelta }
                  : { decrement: Math.abs(quantityDelta) }
            }
          });
        }
      }

      await recalcDraftTotals(tx, draft.id);

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'UPDATE_LINE',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          saleItemId: existingItem.id,
          quantity,
          unitPrice
        }
      });

      return loadDraftForResponse(tx, draft.id);
    });

    res.json(updatedDraft);
  })
);

salesRouter.delete(
  '/drafts/:id/items/:itemId',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    const existingItem = draft.items.find((item) => item.id === req.params.itemId);
    if (!existingItem) {
      throw new HttpError(404, 'Draft demand line not found');
    }

    const updatedDraft = await prisma.$transaction(async (tx) => {
      await tx.saleItem.delete({
        where: { id: existingItem.id }
      });

      if (existingItem.partId) {
        await tx.inventoryStock.update({
          where: {
            shopId_partId: {
              shopId: draft.shopId,
              partId: existingItem.partId
            }
          },
          data: {
            reserved: {
              decrement: Number(existingItem.quantity)
            }
          }
        });
      }

      await recalcDraftTotals(tx, draft.id);

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'REMOVE_LINE',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          saleItemId: existingItem.id,
          description: existingItem.description
        }
      });

      return loadDraftForResponse(tx, draft.id);
    });

    res.json(updatedDraft);
  })
);

salesRouter.post(
  '/drafts/:id/cancel',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftCancelSchema),
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: {
        items: {
          select: { id: true }
        }
      }
    });
    if (!draft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, draft.shopId);
    assertDraftEditable(draft);

    if (draft.items.length > 0) {
      throw new HttpError(
        400,
        `Only blank drafts can be cancelled. Remove all ${draft.items.length} draft line${draft.items.length === 1 ? '' : 's'} from ${draft.invoiceNo} first.`
      );
    }

    const reason = req.body.reason?.trim() || 'Draft demand cancelled';

    const cancelledDraft = await prisma.$transaction(async (tx) => {
      const updated = await tx.sale.update({
        where: { id: draft.id },
        data: {
          status: SaleStatus.CANCELLED,
          notes: draft.notes?.trim() ? `${draft.notes.trim()}\n[CANCELLED ${new Date().toISOString()}] ${reason}` : `[CANCELLED ${new Date().toISOString()}] ${reason}`
        },
        include: {
          customer: true,
          shop: true,
          items: { include: { part: true } }
        }
      });

      await audit(tx, {
        shopId: draft.shopId,
        userId: req.user?.id,
        action: 'CANCEL_DRAFT',
        entity: 'Sale',
        entityId: draft.id,
        details: {
          draftNo: draft.invoiceNo,
          reason
        }
      });

      return updated;
    });

    res.json(cancelledDraft);
  })
);

salesRouter.post(
  '/drafts/:id/confirm',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleDraftConfirmSchema),
  asyncHandler(async (req, res) => {
    const existingDraft = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: {
        items: { include: { part: true } },
        customer: true,
        shop: true
      }
    });
    if (!existingDraft) {
      throw new HttpError(404, 'Draft demand not found');
    }

    assertShopAccess(req, existingDraft.shopId);
    assertDraftEditable(existingDraft);

    if (existingDraft.items.length === 0) {
      throw new HttpError(400, 'Add at least one sale item before saving the bill');
    }

    let confirmedSale: DraftSaleWithRelations | null = null;

    for (let attempt = 0; attempt < MAX_DOCUMENT_RETRIES; attempt += 1) {
      const invoiceNo = await generateNextDocumentNo(prisma, INVOICE_PREFIX, attempt);

      try {
        confirmedSale = await prisma.$transaction(async (tx) => {
          let draft = await loadDraftForResponse(tx, existingDraft.id);
          assertDraftEditable(draft);

          const requestedPricingMode = (req.body as z.infer<typeof saleDraftConfirmSchema>).pricingMode ?? draft.pricingMode;
          await assertPricingModeAllowed(tx, draft.shopId, requestedPricingMode);

          if (requestedPricingMode !== draft.pricingMode) {
            await tx.sale.update({
              where: { id: draft.id },
              data: { pricingMode: requestedPricingMode }
            });
            await repriceDraftItems(tx, draft.id, draft.shopId, requestedPricingMode);
            await recalcDraftTotals(tx, draft.id);
            draft = await loadDraftForResponse(tx, existingDraft.id);
          }

          if (draft.items.some((item) => Number(item.discount ?? 0) > 0)) {
            for (const item of draft.items) {
              await tx.saleItem.update({
                where: { id: item.id },
                data: {
                  discount: 0,
                  lineTotal: Number(item.quantity) * Number(item.unitPrice)
                }
              });
            }
            await recalcDraftTotals(tx, draft.id);
            draft = await loadDraftForResponse(tx, existingDraft.id);
          }

          const itemSubTotal = draft.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0);
          const lineDiscountTotal = 0;
          const invoiceDiscountOnly = Number((req.body as z.infer<typeof saleDraftConfirmSchema>).discountTotal ?? 0);
          const taxTotal = Number((req.body as z.infer<typeof saleDraftConfirmSchema>).taxTotal ?? 0);
          const discountTotal = lineDiscountTotal + invoiceDiscountOnly;
          const netTotal = itemSubTotal - discountTotal + taxTotal;
          const paidTotal = Number((req.body as z.infer<typeof saleDraftConfirmSchema>).paidTotal ?? netTotal);
          const dueTotal = netTotal - paidTotal;
          const customerId =
            (req.body as z.infer<typeof saleDraftConfirmSchema>).customerId === undefined
              ? draft.customerId
              : (req.body as z.infer<typeof saleDraftConfirmSchema>).customerId;

          if (paidTotal < 0) {
            throw new HttpError(400, 'Paid amount cannot be negative');
          }
          if (paidTotal - netTotal > 0.0001) {
            throw new HttpError(400, 'Paid amount cannot be greater than net total');
          }
          if (draft.shop.code === 'MH' && dueTotal > 0.0001) {
            throw new HttpError(400, 'MH works as POS only. Credit or partial sales are not allowed.');
          }
          if (dueTotal > 0.0001 && !customerId) {
            throw new HttpError(400, 'Customer is required for credit sale');
          }

          const partItems = draft.items.filter((item) => !!item.partId);
          const partIds = partItems.map((item) => item.partId!);
          if (partIds.length > 0) {
            const draftReservedByPart = new Map<string, number>();
            for (const item of partItems) {
              draftReservedByPart.set(
                item.partId!,
                Number(draftReservedByPart.get(item.partId!) ?? 0) + Number(item.quantity)
              );
            }

            const stocks = await tx.inventoryStock.findMany({
              where: {
                shopId: draft.shopId,
                partId: { in: partIds }
              }
            });

            const stockMap = new Map(
              stocks.map((stock) => [
                stock.partId,
                Math.max(
                  0,
                  Number(stock.quantity) - Number(stock.reserved ?? 0) + Number(draftReservedByPart.get(stock.partId) ?? 0)
                )
              ])
            );
            for (const item of partItems) {
              const current = stockMap.get(item.partId!);
              if (current === undefined || current < item.quantity) {
                throw new HttpError(
                  400,
                  `Only ${Math.max(0, Number(current ?? 0))} qty is available right now for part ${
                    item.part?.name ?? item.description
                  }`
                );
              }
              stockMap.set(item.partId!, current - item.quantity);
            }
          }

          const mergedNotes = [draft.notes?.trim(), (req.body as z.infer<typeof saleDraftConfirmSchema>).notes?.trim()]
            .filter((value): value is string => Boolean(value))
            .join('\n');

          let updatedSale = await tx.sale.update({
            where: { id: draft.id },
            data: {
              invoiceNo,
              customerId: customerId ?? null,
              status: SaleStatus.CONFIRMED,
              draftStage: null,
              pricingMode: requestedPricingMode,
              paymentMethod: paidTotal > 0 ? 'CASH' : null,
              saleDate: new Date(),
              subTotal: itemSubTotal,
              discountTotal,
              taxTotal,
              netTotal,
              paidTotal,
              dueTotal,
              notes: mergedNotes || null
            },
            include: {
              customer: true,
              shop: true,
              items: { include: { part: true } }
            }
          });

          if (dueTotal > 0.0001) {
            await reserveCreditSaleVoucherRef(tx, updatedSale.id, updatedSale.shopId, req.user?.id);
            updatedSale = await tx.sale.findUniqueOrThrow({
              where: { id: updatedSale.id },
              include: {
                customer: true,
                shop: true,
                items: { include: { part: true } }
              }
            });
          }

          for (const item of updatedSale.items) {
            if (!item.partId || Number(item.quantity) <= 0) {
              continue;
            }

            await tx.inventoryStock.update({
              where: {
                shopId_partId: {
                  shopId: updatedSale.shopId,
                  partId: item.partId
                }
              },
              data: {
                quantity: { decrement: Number(item.quantity) },
                reserved: { decrement: Number(item.quantity) }
              }
            });

            await tx.inventoryTransaction.create({
              data: {
                shopId: updatedSale.shopId,
                partId: item.partId,
                txnType: InventoryTxnType.SALE_OUT,
                quantity: Number(item.quantity),
                referenceType: 'SALE',
                referenceId: updatedSale.id,
                notes: `Sold in invoice ${updatedSale.invoiceNo} from draft demand ${draft.invoiceNo}`,
                createdById: req.user?.id
              }
            });

            if (customerId && Number(item.warrantyMonths) > 0) {
              await tx.warranty.create({
                data: {
                  shopId: updatedSale.shopId,
                  customerId,
                  saleId: updatedSale.id,
                  saleItemId: item.id,
                  partId: item.partId,
                  startDate: updatedSale.saleDate,
                  endDate: dayjs(updatedSale.saleDate).add(Number(item.warrantyMonths), 'month').toDate(),
                  notes: `Auto warranty from sale ${updatedSale.invoiceNo}`
                }
              });
            }
          }

          const draftPostingLines = [
            ...buildSaleRevenueEntries({
              shopId: updatedSale.shopId,
              saleId: updatedSale.id,
              invoiceNo: updatedSale.invoiceNo,
              items: updatedSale.items,
              discountTotal: updatedSale.discountTotal,
              taxTotal: updatedSale.taxTotal,
              direction: FinancialDirection.CREDIT,
              createdById: req.user?.id,
              descriptionPrefix: 'invoice'
            })
          ];

          if (paidTotal > 0) {
            draftPostingLines.push({
              shopId: updatedSale.shopId,
              accountHeadCode: getSalePaymentAccountHeadCode(updatedSale.paymentMethod),
              source: FinancialSource.SALE,
              sourceRefId: updatedSale.id,
              description: getSaleReceiptDescription(updatedSale.invoiceNo, updatedSale.paymentMethod),
              direction: FinancialDirection.DEBIT,
              amount: paidTotal,
              createdById: req.user?.id
            });
          }

          if (dueTotal > 0) {
            draftPostingLines.push({
              shopId: updatedSale.shopId,
              accountHeadCode: 'RECEIVABLE',
              source: FinancialSource.SALE,
              sourceRefId: updatedSale.id,
              description: `Receivable for ${updatedSale.invoiceNo}`,
              direction: FinancialDirection.DEBIT,
              amount: dueTotal,
              createdById: req.user?.id
            });
          }

          if (draftPostingLines.length > 0) {
            await createBalancedFinancialEntries(tx, draftPostingLines, {
              label: `Draft sale confirm ${updatedSale.invoiceNo}`
            });
          }

          await audit(tx, {
            shopId: updatedSale.shopId,
            userId: req.user?.id,
            action: 'CONFIRM_DRAFT',
            entity: 'Sale',
            entityId: updatedSale.id,
            details: {
              draftNo: draft.invoiceNo,
              invoiceNo: updatedSale.invoiceNo,
              netTotal,
              paidTotal,
              dueTotal
            }
          });

          return updatedSale;
        });
        break;
      } catch (error) {
        if (isInvoiceNoUniqueError(error) && attempt < MAX_DOCUMENT_RETRIES - 1) {
          continue;
        }
        throw error;
      }
    }

    if (!confirmedSale) {
      throw new HttpError(500, 'Failed to generate invoice number. Please retry.');
    }

    const sale = await attachFbrPosSnapshot(confirmedSale);
    res.json(sale);
  })
);

salesRouter.get(
  '/drafts/:id/print',
  asyncHandler(async (req, res) => {
    const draft = await prisma.sale.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        customer: true,
        shop: true,
        items: { include: { part: true } }
      }
    });
    assertShopAccess(req, draft.shopId);

    if (draft.status !== SaleStatus.DRAFT) {
      throw new HttpError(400, 'Only active draft demands can be printed from this route');
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintPage(draft.invoiceNo, buildDraftPrintBody(draft)));
  })
);

salesRouter.post(
  '/:id/return',
  validateBody(saleReturnSchema),
  asyncHandler(async (req, res) => {
    const canRequestReturn =
      req.user?.roles.includes('System Admin') ||
      req.user?.permissions.includes(PERMISSIONS.SALES_MANAGE) ||
      req.user?.permissions.includes(PERMISSIONS.SERVICE_MANAGE);

    if (!canRequestReturn) {
      throw new HttpError(403, 'Sales or Service access is required to request an invoice return');
    }

    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true,
        items: true,
        warranties: true
      }
    });

    if (!sale) {
      throw new HttpError(404, 'Sale not found');
    }

    assertShopAccess(req, sale.shopId);

    const reason = req.body.reason.trim();

    const request = await prisma.$transaction((tx) =>
      createSaleReturnRequest(
        tx,
        {
          id: sale.id,
          shopId: sale.shopId,
          invoiceNo: sale.invoiceNo,
          status: sale.status,
          serviceJobId: sale.serviceJobId,
          items: sale.items.map((item) => ({
            id: item.id,
            description: item.description,
            quantity: item.quantity,
            quantityReturned: item.quantityReturned
          }))
        },
        req.body.items.map((item: { saleItemId: string; quantity: number }) => ({
          saleItemId: item.saleItemId,
          quantityRequested: item.quantity
        })),
        reason,
        req.user?.id
      )
    );

    res.status(201).json({
      message: `Return approval requested for ${sale.invoiceNo}`,
      request
    });
  })
);

salesRouter.post(
  '/:id/credit-void-request',
  validateBody(creditSaleVoidRequestSchema),
  asyncHandler(async (req, res) => {
    const canRequestCreditVoid =
      req.user?.roles.includes('System Admin') ||
      req.user?.permissions.includes(PERMISSIONS.SALES_MANAGE) ||
      req.user?.permissions.includes(PERMISSIONS.ACCOUNTS_MANAGE);

    if (!canRequestCreditVoid) {
      throw new HttpError(403, 'Sales or Accounts access is required to request a credit sale void.');
    }

    const sale = await getCreditSaleVoidCandidate(prisma, req.params.id);
    assertShopAccess(req, sale.shopId);

    const request = await prisma.$transaction(async (tx) => {
      const existingPending = await tx.creditSaleVoidRequest.findFirst({
        where: {
          saleId: sale.id,
          status: CreditSaleVoidRequestStatus.REQUESTED
        }
      });

      if (existingPending) {
        throw new HttpError(409, `A credit sale void request is already pending for ${sale.invoiceNo}.`);
      }

      const existingApproved = await tx.creditSaleVoidRequest.findFirst({
        where: {
          saleId: sale.id,
          status: CreditSaleVoidRequestStatus.APPROVED
        }
      });

      if (existingApproved) {
        throw new HttpError(409, `${sale.invoiceNo} has already been voided through credit sale approval.`);
      }

      const customerName = sale.customer?.businessName?.trim() || sale.customer?.fullName || 'Walk-in Customer';
      const created = await tx.creditSaleVoidRequest.create({
        data: {
          saleId: sale.id,
          shopId: sale.shopId,
          invoiceNo: sale.invoiceNo,
          manualBookNo: sale.manualBookNo,
          manualPageNo: sale.manualPageNo,
          netTotal: sale.netTotal,
          paidTotal: sale.paidTotal,
          dueTotal: sale.dueTotal,
          summary: `${customerName}${sale.serviceJob?.jobNo ? ` | Job ${sale.serviceJob.jobNo}` : ''}`,
          reason: req.body.reason.trim(),
          requestedById: req.user?.id
        },
        include: {
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: sale.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'CreditSaleVoidRequest',
        entityId: created.id,
        details: {
          invoiceNo: sale.invoiceNo,
          manualBookNo: sale.manualBookNo,
          manualPageNo: sale.manualPageNo,
          reason: req.body.reason.trim()
        }
      });

      return created;
    });

    res.status(201).json({
      message: `Credit sale void approval requested for ${sale.invoiceNo}`,
      request
    });
  })
);

salesRouter.post(
  '/credit-void-requests/:id/review',
  validateBody(creditSaleVoidReviewSchema),
  asyncHandler(async (req, res) => {
    const canReviewCreditVoid =
      req.user?.roles.includes('System Admin') === true ||
      ((req.user?.permissions.includes(PERMISSIONS.SALES_MANAGE) ||
        req.user?.permissions.includes(PERMISSIONS.ACCOUNTS_MANAGE)) &&
        hasApprovalAccess(req.user?.approvalAccess, 'credit-sale-void'));

    if (!canReviewCreditVoid) {
      throw new HttpError(403, 'Credit sale void approval is restricted to approvers with credit-sale-void queue access.');
    }

    const existingRequest = await prisma.creditSaleVoidRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!existingRequest) {
      throw new HttpError(404, 'Credit sale void request was not found.');
    }

    if (existingRequest.status !== CreditSaleVoidRequestStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending credit sale void requests can be reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'APPROVE') {
        const sale = await getCreditSaleVoidCandidate(tx, existingRequest.saleId);
        await assertFinancialPeriodOpen(tx, {
          shopId: sale.shopId,
          actionDate: new Date(),
          actionLabel: 'credit sale void reversals'
        });
        await assertFinancialPeriodOpen(tx, {
          shopId: sale.shopId,
          actionDate: sale.saleDate,
          actionLabel: 'changes to recorded sales invoices'
        });
        await executeCreditSaleVoidFlow(tx, existingRequest.saleId, existingRequest.reason, req.user?.id);
      }

      const updated = await tx.creditSaleVoidRequest.update({
        where: { id: existingRequest.id },
        data: {
          status:
            req.body.decision === 'APPROVE'
              ? CreditSaleVoidRequestStatus.APPROVED
              : CreditSaleVoidRequestStatus.REJECTED,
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
        entity: 'CreditSaleVoidRequest',
        entityId: updated.id,
        details: {
          invoiceNo: existingRequest.invoiceNo,
          decision: req.body.decision,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      return updated;
    });

    res.json(reviewed);
  })
);

// ── Credit Voucher Edit Request ─────────────────────────────────────────────

salesRouter.post(
  '/:id/voucher-edit-request',
  validateBody(creditVoucherEditRequestSchema),
  asyncHandler(async (req, res) => {
    const canRequest =
      req.user?.roles.includes('System Admin') ||
      req.user?.permissions.includes(PERMISSIONS.SALES_MANAGE) ||
      req.user?.permissions.includes(PERMISSIONS.ACCOUNTS_MANAGE);

    if (!canRequest) {
      throw new HttpError(403, 'Sales or Accounts access is required to request a voucher edit.');
    }

    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: req.params.id },
      select: {
        id: true, shopId: true, invoiceNo: true, status: true,
        manualBookNo: true, manualPageNo: true, paidTotal: true, dueTotal: true
      }
    });
    assertShopAccess(req, sale.shopId);

    if (sale.status !== SaleStatus.CONFIRMED) {
      throw new HttpError(400, 'Voucher edit requests can only be raised on confirmed sales.');
    }
    if (!sale.manualBookNo || !sale.manualPageNo) {
      throw new HttpError(400, 'This sale does not have a manual credit voucher assigned.');
    }

    const { newBookNo, newPageNo, reason, detailNotes } = req.body as z.infer<typeof creditVoucherEditRequestSchema>;

    // Check for duplicate B#/P# on another confirmed sale
    const conflict = await prisma.sale.findFirst({
      where: {
        shopId: sale.shopId,
        manualBookNo: newBookNo,
        manualPageNo: newPageNo,
        id: { not: sale.id },
        status: { not: SaleStatus.CANCELLED }
      },
      select: { invoiceNo: true }
    });
    if (conflict) {
      throw new HttpError(
        409,
        `B# ${newBookNo} / P# ${newPageNo} is already assigned to invoice ${conflict.invoiceNo}.`
      );
    }

    const existing = await prisma.creditVoucherEditRequest.findFirst({
      where: { saleId: sale.id, status: CreditVoucherEditRequestStatus.REQUESTED }
    });
    if (existing) {
      throw new HttpError(409, `A voucher edit request is already pending for ${sale.invoiceNo}.`);
    }

    const created = await prisma.$transaction(async (tx) => {
      const request = await tx.creditVoucherEditRequest.create({
        data: {
          saleId: sale.id,
          shopId: sale.shopId,
          invoiceNo: sale.invoiceNo,
          currentBookNo: sale.manualBookNo!,
          currentPageNo: sale.manualPageNo!,
          newBookNo,
          newPageNo,
          reason: reason.trim(),
          detailNotes: detailNotes?.trim() || null,
          requestedById: req.user?.id
        },
        include: {
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: sale.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'CreditVoucherEditRequest',
        entityId: request.id,
        details: {
          invoiceNo: sale.invoiceNo,
          currentBookNo: sale.manualBookNo,
          currentPageNo: sale.manualPageNo,
          newBookNo,
          newPageNo,
          reason: reason.trim()
        }
      });

      return request;
    });

    res.status(201).json({
      message: `Voucher edit request submitted for ${sale.invoiceNo}`,
      request: created
    });
  })
);

salesRouter.post(
  '/voucher-edit-requests/:id/review',
  requireRole(['System Admin'], 'Voucher edit request approval is restricted to System Admin'),
  validateBody(creditVoucherEditReviewSchema),
  asyncHandler(async (req, res) => {
    const editRequest = await prisma.creditVoucherEditRequest.findUnique({
      where: { id: req.params.id }
    });
    if (!editRequest) throw new HttpError(404, 'Voucher edit request not found.');
    if (editRequest.status !== CreditVoucherEditRequestStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending voucher edit requests can be reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'APPROVE') {
        // Verify B#/P# still free at approval time
        const conflict = await tx.sale.findFirst({
          where: {
            shopId: editRequest.shopId,
            manualBookNo: editRequest.newBookNo,
            manualPageNo: editRequest.newPageNo,
            id: { not: editRequest.saleId },
            status: { not: SaleStatus.CANCELLED }
          },
          select: { invoiceNo: true }
        });
        if (conflict) {
          throw new HttpError(
            409,
            `B# ${editRequest.newBookNo} / P# ${editRequest.newPageNo} is now assigned to ${conflict.invoiceNo}. Reject and re-raise.`
          );
        }

        await tx.sale.update({
          where: { id: editRequest.saleId },
          data: { manualBookNo: editRequest.newBookNo, manualPageNo: editRequest.newPageNo }
        });
      }

      const updated = await tx.creditVoucherEditRequest.update({
        where: { id: editRequest.id },
        data: {
          status:
            req.body.decision === 'APPROVE'
              ? CreditVoucherEditRequestStatus.APPROVED
              : CreditVoucherEditRequestStatus.REJECTED,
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
        shopId: editRequest.shopId,
        userId: req.user?.id,
        action: req.body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
        entity: 'CreditVoucherEditRequest',
        entityId: updated.id,
        details: {
          invoiceNo: editRequest.invoiceNo,
          decision: req.body.decision,
          newBookNo: editRequest.newBookNo,
          newPageNo: editRequest.newPageNo,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      return updated;
    });

    res.json(reviewed);
  })
);

salesRouter.post(
  '/',
  requirePermission(PERMISSIONS.SALES_MANAGE),
  validateBody(saleSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);

    const createdSale = await prisma.$transaction((tx) =>
      createSaleFlow(tx, req.body, req.user?.id, { userRoles: req.user?.roles })
    );
    const sale = await attachFbrPosSnapshot(createdSale);
    res.status(201).json(sale);
  })
);

salesRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        customer: true,
        shop: {
          include: {
            integrationConfigs: {
              where: {
                provider: IntegrationProvider.FBR_POS,
                isActive: true
              },
              orderBy: { updatedAt: 'desc' },
              take: 1
            }
          }
        },
        serviceJob: {
          select: {
            id: true,
            jobNo: true,
            vehicleRegistrationNo: true,
            vehicleChassisNo: true,
            vehicleEngineNo: true,
            vehicleType: true,
            vehicleMake: true,
            vehicleModel: true,
            odometerKm: true,
            assignedTo: {
              select: {
                fullName: true,
                username: true
              }
            }
          }
        },
        items: { include: { part: true } },
        returnRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } },
            items: {
              include: {
                saleItem: {
                  include: { part: { select: { code: true, name: true } } }
                }
              }
            }
          }
        },
        creditSaleVoidRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        },
        voucherEditRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        }
      }
    });
    assertShopAccess(req, sale.shopId);
    res.json(sale);
  })
);

salesRouter.post(
  '/:id/fbr-pos/retry',
  asyncHandler(async (req, res) => {
    const canRetryFbrPos =
      req.user?.roles.includes('System Admin') ||
      req.user?.permissions.includes(PERMISSIONS.SALES_MANAGE) ||
      req.user?.permissions.includes(PERMISSIONS.SERVICE_MANAGE);

    if (!canRetryFbrPos) {
      throw new HttpError(403, 'Sales or Service access is required to retry FBR POS sync.');
    }

    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: req.params.id },
      select: {
        id: true,
        shopId: true,
        invoiceNo: true,
        status: true
      }
    });
    assertShopAccess(req, sale.shopId);

    if (sale.status !== SaleStatus.CONFIRMED) {
      throw new HttpError(409, `FBR POS sync is allowed only for confirmed invoices. ${sale.invoiceNo} is ${sale.status}.`);
    }

    const snapshot = await syncSaleToFbrPos(prisma, sale.id);
    res.json({
      invoiceNo: sale.invoiceNo,
      ...snapshot
    });
  })
);

salesRouter.get(
  '/:id/print',
  asyncHandler(async (req, res) => {
    const sale = await prisma.sale.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        customer: true,
        shop: {
          include: {
            integrationConfigs: {
              where: {
                provider: IntegrationProvider.FBR_POS,
                isActive: true
              },
              orderBy: { updatedAt: 'desc' },
              take: 1
            }
          }
        },
        serviceJob: {
          select: {
            id: true,
            jobNo: true,
            vehicleRegistrationNo: true,
            vehicleChassisNo: true,
            vehicleEngineNo: true,
            vehicleType: true,
            vehicleMake: true,
            vehicleModel: true,
            odometerKm: true,
            assignedTo: {
              select: {
                fullName: true,
                username: true
              }
            },
            assignedEmployee: {
              select: {
                fullName: true,
                employeeNo: true
              }
            },
            platform: {
              select: {
                platformNo: true,
                name: true
              }
            }
          }
        },
        items: { include: { part: true } },
        creditSaleVoidRequests: {
          orderBy: { requestedAt: 'desc' },
          take: 1,
          include: {
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        }
      }
    });
    assertShopAccess(req, sale.shopId);
    const customerBusinessName = sale.customer?.businessName?.trim() || sale.customer?.fullName || 'Walk-in Customer';
    const isServiceInvoice = Boolean(sale.serviceJob);
    const businessName = isServiceInvoice ? sale.serviceJob?.vehicleRegistrationNo?.trim() || customerBusinessName : customerBusinessName;
    const contactName = sale.customer?.fullName?.trim();
    const customerPhone = sale.customer?.phone?.trim() || '-';
    const latestCreditVoidRequest = sale.creditSaleVoidRequests[0] ?? null;
    const approvedCreditVoid = latestCreditVoidRequest?.status === CreditSaleVoidRequestStatus.APPROVED;
    const pendingCreditVoid = latestCreditVoidRequest?.status === CreditSaleVoidRequestStatus.REQUESTED;
    const rejectedCreditVoid = latestCreditVoidRequest?.status === CreditSaleVoidRequestStatus.REJECTED;
    const fbrPrintSettings = parseFbrPosSettings(sale.shop.integrationConfigs[0]?.settings ?? null);
    const shouldPrintPartsOnlyNote =
      fbrPrintSettings.printPartsOnlyNote === true &&
      sale.items.some((item) => Boolean(item.partId)) &&
      sale.items.some((item) => !item.partId);

    // Payment label for bold display
    const dueAmount = Number(sale.dueTotal ?? 0);
    const paidAmount = Number(sale.paidTotal ?? 0);
    const paymentReceiptLabel =
      paidAmount === 0
        ? 'CREDIT (DUE)'
        : dueAmount === 0
          ? `${(sale.paymentMethod ?? 'CASH').replace(/_/g, ' ')} RECEIVED`
          : 'PARTIAL RECEIVED';

    // Customer past outstanding balance (all prior confirmed/partial sales excluding this one)
    let pastBalanceAmount = 0;
    if (sale.customerId) {
      const pastAgg = await prisma.sale.aggregate({
        where: {
          customerId: sale.customerId,
          shopId: sale.shopId,
          id: { not: sale.id },
          status: { notIn: [SaleStatus.CANCELLED, SaleStatus.DRAFT] },
          dueTotal: { gt: 0 }
        },
        _sum: { dueTotal: true }
      });
      pastBalanceAmount = Number(pastAgg._sum.dueTotal ?? 0);
    }
    const servicePartRows = sale.items
      .filter((item) => Boolean(item.partId))
      .map((item, index) => [
        String(index + 1),
        item.description,
        String(item.quantity),
        formatMoney(item.lineTotal)
      ]);
    const serviceLaborRows = sale.items
      .filter((item) => !item.partId)
      .map((item, index) => [
        String(index + 1),
        item.description,
        String(item.quantity),
        formatMoney(item.lineTotal)
      ]);
    const genericRows = sale.items.map((item, index) => [
      String(index + 1),
      item.description,
      String(item.quantity),
      formatMoney(item.lineTotal)
    ]);
    const trackingCode = buildTrackingCode(
      sale.shop.code,
      isServiceInvoice ? 'SERVICE-BILL' : 'SALE-BILL',
      sale.invoiceNo
    );
    const trackingQrValue = buildTrackingUrl(req, trackingCode) || trackingCode;
    const printQrValue = sale.fbrPosQrPayload?.trim() || trackingQrValue;

    await createPrintLog(prisma, {
      shopId: sale.shopId,
      sourceType: isServiceInvoice ? 'SERVICE_BILL' : 'SALE_BILL',
      sourceId: sale.id,
      documentRef: sale.invoiceNo,
      trackingCode,
      qrValue: printQrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        invoiceNo: sale.invoiceNo,
        fbrPosInvoiceNo: sale.fbrPosInvoiceNo ?? null,
        fbrPosStatus: sale.fbrPosStatus,
        businessName,
        customerName: contactName ?? null,
        regNumber: sale.serviceJob?.vehicleRegistrationNo ?? null,
        amount: Number(sale.netTotal ?? 0),
        paymentMethod: sale.paymentMethod ?? null
      }
    });

    const html = await renderThermalReceiptPage({
      title: isServiceInvoice ? 'SERVICE BILL' : 'PARTS BILL',
      brand: buildBrandProfile(sale.shop),
      metaLines: [
        `Invoice: ${sale.invoiceNo}`,
        sale.fbrPosInvoiceNo ? { text: `FBR Invoice: ${sale.fbrPosInvoiceNo}`, bold: true } : '',
        `Bill Date & Time: ${dayjs(sale.saleDate).format('DD-MMM-YYYY hh:mm A')}`,
        { text: `${isServiceInvoice ? 'Reg Number' : 'Business Name'}: ${businessName}`, bold: true },
        isServiceInvoice && contactName
          ? { text: `Cust Name: ${contactName}`, bold: true }
          : (!isServiceInvoice && contactName && contactName !== businessName ? `Cust Name: ${contactName}` : ''),
        { text: `Mobile: ${customerPhone}`, bold: true },
        isServiceInvoice && sale.serviceJob?.platform
          ? `Platform: P-${sale.serviceJob.platform.platformNo} ${sale.serviceJob.platform.name}`
          : '',
        sale.serviceJob?.vehicleChassisNo ? `Chassis #: ${sale.serviceJob.vehicleChassisNo}` : '',
        sale.serviceJob?.vehicleEngineNo ? `Engine #: ${sale.serviceJob.vehicleEngineNo}` : '',
        sale.serviceJob?.vehicleModel ? `Vehicle: ${[sale.serviceJob.vehicleType, sale.serviceJob.vehicleMake, sale.serviceJob.vehicleModel].filter(Boolean).join(' ')}` : '',
        sale.serviceJob?.assignedEmployee?.fullName || sale.serviceJob?.assignedTo?.fullName || sale.serviceJob?.assignedTo?.username
          ? `Mechanic: ${sale.serviceJob?.assignedEmployee?.fullName ?? sale.serviceJob?.assignedTo?.fullName ?? sale.serviceJob?.assignedTo?.username}`
          : '',
        sale.manualBookNo && sale.manualPageNo
          ? `Credit Voucher: B# ${sale.manualBookNo} | P# ${sale.manualPageNo} | Paid: ${formatMoney(paidAmount)} | Due: ${formatMoney(dueAmount)}`
          : ''
      ].filter(Boolean),
      highlightLines:
        isServiceInvoice && sale.serviceJob?.odometerKm != null
          ? [
              { label: 'READING KM', value: sale.serviceJob.odometerKm, emphasize: true },
              { label: 'NEXT OIL KM', value: Number(sale.serviceJob.odometerKm) + 1000, emphasize: true },
              { label: 'NEXT TUNING KM', value: Number(sale.serviceJob.odometerKm) + 1000, emphasize: true }
            ]
          : [],
      sections: isServiceInvoice
        ? [
            {
              title: 'PART DETAIL',
              columns: [
                { label: '#' },
                { label: 'PRODUCT', bold: true },
                { label: 'QTY', align: 'right' },
                { label: 'BILL', align: 'right', bold: true }
              ],
              rows: servicePartRows
            },
            {
              title: 'SERVICE DETAIL',
              columns: [
                { label: '#' },
                { label: 'SERVICES', bold: true },
                { label: 'QTY', align: 'right' },
                { label: 'BILL', align: 'right', bold: true }
              ],
              rows: serviceLaborRows
            }
          ]
        : [
            {
              title: 'ITEM DETAIL',
              columns: [
                { label: '#' },
                { label: 'ITEM', bold: true },
                { label: 'QTY', align: 'right' },
                { label: 'AMOUNT', align: 'right', bold: true }
              ],
              rows: genericRows
            }
          ],
      summaryLines: [
        { label: 'Subtotal', value: formatMoney(sale.subTotal) },
        Number(sale.discountTotal ?? 0) > 0 ? { label: 'Discount', value: formatMoney(sale.discountTotal) } : null,
        Number(sale.taxTotal ?? 0) > 0 ? { label: 'Tax', value: formatMoney(sale.taxTotal) } : null,
        { label: isServiceInvoice ? 'Total Amount' : 'Net Amount', value: formatMoney(sale.netTotal), emphasize: true },
        // Bold payment receipt label (CASH RECEIVED / CARD RECEIVED / PARTIAL RECEIVED / CREDIT)
        { label: paymentReceiptLabel, value: formatMoney(sale.paidTotal), emphasize: true },
        dueAmount > 0 ? { label: 'DUE', value: formatMoney(sale.dueTotal), emphasize: true } : null,
        // Customer account balance breakdown (only when they carry a prior outstanding balance)
        ...(pastBalanceAmount > 0
          ? [
              { label: '', value: '', separator: true } as const,
              { label: 'Previous Balance', value: formatMoney(pastBalanceAmount) },
              { label: '+ This Bill', value: formatMoney(sale.netTotal) },
              { label: '- Payment', value: formatMoney(sale.paidTotal) },
              { label: 'Balance Payable', value: formatMoney(pastBalanceAmount + dueAmount), emphasize: true }
            ]
          : [])
      ].filter(Boolean) as Array<{ label: string; value: string | number; emphasize?: boolean; separator?: boolean }>,
      notes: [
        approvedCreditVoid
          ? `VOIDED through approved admin control.${latestCreditVoidRequest?.reason ? ` Reason: ${latestCreditVoidRequest.reason}` : ''}`
          : '',
        sale.status === SaleStatus.CANCELLED && !approvedCreditVoid ? 'This invoice has been returned/cancelled.' : '',
        latestCreditVoidRequest?.reviewNotes && !approvedCreditVoid ? `Review: ${latestCreditVoidRequest.reviewNotes}` : '',
        sale.fbrPosStatus === FbrPosInvoiceStatus.FAILED
          ? `FBR POS sync failed${sale.fbrPosError ? `: ${sale.fbrPosError}` : '. Retry sync before using this as a final FBR bill.'}`
          : '',
        sale.fbrPosStatus === FbrPosInvoiceStatus.PENDING
          ? 'FBR POS sync is still pending. Retry sync before using this as a final FBR bill.'
          : '',
        shouldPrintPartsOnlyNote
          ? 'FBR POS covers spare parts only.'
          : ''
      ].filter(Boolean),
      statusBanner: approvedCreditVoid
        ? { kind: 'muted', text: `VOIDED ${sale.invoiceNo}` }
        : pendingCreditVoid
          ? { kind: 'warning', text: `Credit sale void approval is pending for ${sale.invoiceNo}` }
          : rejectedCreditVoid
            ? {
                kind: 'muted',
                text: `Credit sale void request was rejected for ${sale.invoiceNo}${
                  latestCreditVoidRequest?.reviewNotes ? `. Review: ${latestCreditVoidRequest.reviewNotes}` : ''
                }`
              }
            : null,
      qrValue: printQrValue,
      qrCaption: sale.fbrPosInvoiceNo ? 'FBR POS VERIFIED' : sale.shop.qrCaption?.trim() || 'Scan to Verify',
      trackingCode
      ,
      fbrPosInvoiceNo: sale.fbrPosInvoiceNo ?? undefined
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);
