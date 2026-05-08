import {
  ApprovalRequestType,
  FinancialDirection,
  FinancialSource,
  InventoryTxnType,
  PartVendorType,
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
import { hasApprovalAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import {
  buildInventoryAssetPostingSplit,
  buildPurchaseExpensePostingSplit,
  createBalancedFinancialEntries
} from '../../utils/financial.js';
import { assertFinancialPeriodOpen } from '../../utils/financial-period-lock.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { resolvePurchaseSlab } from '../../utils/purchase-slabs.js';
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

const lowStockPlanQuerySchema = z.object({
  shopId: z.string().uuid()
});

const purchasePartOverlapQuerySchema = z.object({
  shopId: z.string().uuid(),
  partId: z.string().uuid(),
  excludeOrderId: z.string().uuid().optional()
});

const lowStockOrderCreateSchema = z.object({
  shopId: z.string().uuid(),
  atlasSupplierId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        quantity: z.coerce.number().int().min(1),
        reviewed: z.boolean()
      })
    )
    .min(1, 'At least one low stock line is required')
});

const PURCHASE_SUBMIT_PAYER_ACCOUNT_CODES = ['MMM', 'MHM', 'CASH_ADMIN', 'CASH'] as const;

const purchaseSubmitSchema = z
  .object({
    ahlOrderNo: z.string().min(1).max(80),
    paymentMethod: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'ONLINE', 'CREDIT']),
    paidAmount: z.coerce.number().min(0).default(0),
    payerAccountCode: z.enum(PURCHASE_SUBMIT_PAYER_ACCOUNT_CODES).optional()
  })
  .superRefine((value, ctx) => {
    if (Number(value.paidAmount ?? 0) > 0 && !value.payerAccountCode) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payerAccountCode'],
        message: 'Select the payment gateway / treasury source for the amount paid now.'
      });
    }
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

const PURCHASE_OVERLAP_STATUSES = [
  PurchaseOrderStatus.DRAFT,
  PurchaseOrderStatus.SUBMITTED,
  PurchaseOrderStatus.ORDERED,
  PurchaseOrderStatus.PARTIALLY_RECEIVED
] as const;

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

type PurchaseOrderRegisterRowPayload = Prisma.PurchaseOrderGetPayload<{
  select: {
    id: true;
    orderNo: true;
    orderDate: true;
    status: true;
    ahlOrderNo: true;
    totalAmount: true;
    returnedAmount: true;
    prepaymentAmount: true;
    paymentStatus: true;
    supplier: {
      select: {
        code: true;
        name: true;
      };
    };
    items: {
      select: {
        quantity: true;
        receivedQty: true;
        returnedQty: true;
      };
    };
    deliveries: {
      select: {
        doNo: true;
        receivedAt: true;
      };
    };
    _count: {
      select: {
        deliveries: true;
      };
    };
  };
}>;

type PurchaseDraftItemInput = {
  partId: string;
  quantity: number;
  unitCost: number;
};

async function createDraftPurchaseOrder(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    supplierId: string;
    notes?: string | null;
    createdById?: string;
    items: PurchaseDraftItemInput[];
  }
): Promise<PurchaseOrderWithRelations> {
  const totalAmount = input.items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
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
          shopId: input.shopId,
          supplierId: input.supplierId,
          orderNo,
          status: PurchaseOrderStatus.DRAFT,
          notes: input.notes ?? undefined,
          totalAmount,
          createdById: input.createdById,
          items: {
            create: input.items.map((item) => ({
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
    shopId: input.shopId,
    userId: input.createdById,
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
      lines: created.items.map((item) => ({
        partCode: item.part.code,
        partName: item.part.name,
        quantity: item.quantity,
        unitCost: Number(item.unitCost ?? 0),
        lineTotal: Number(item.lineTotal ?? 0)
      }))
    }
  });

  return created;
}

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

function computeRegisterOrderQuantities(order: {
  items: Array<{ quantity: number; receivedQty: number; returnedQty?: number }>;
  deliveries: Array<{ doNo: string; receivedAt: Date }>;
  _count: { deliveries: number };
}) {
  const quantities = computeOrderQuantities({
    items: order.items,
    deliveries: order.deliveries
  });

  return {
    ...quantities,
    deliveryCount: order._count.deliveries
  };
}

const ATLAS_HONDA_ORDERING_CODES = ['105234', '105948'] as const;
const MARKET_SUPPLIER_CODE = 'MARKET';

function purchaseExpenseHeadLabel(accountHeadCode: string) {
  return accountHeadCode === 'WORKSHOP_CONSUMABLES' ? 'Workshop consumables' : 'Parts procurement';
}

function inventoryAssetHeadLabel(accountHeadCode: string) {
  switch (accountHeadCode) {
    case 'TYRES_STOCK':
      return 'Tyres inventory';
    case 'TUBES_STOCK':
      return 'Tubes inventory';
    case 'OIL_STOCK':
      return 'Oil inventory';
    case 'PARTS_STOCK':
    default:
      return 'Parts inventory';
  }
}

function buildPurchasePostingLines(
  items: Array<{
    amount: number | Prisma.Decimal | string;
    part?: {
      code?: string | null;
      name?: string | null;
      category?: {
        name?: string | null;
      } | null;
    } | null;
  }>
) {
  return items.map((item) => ({
    amount: item.amount,
    categoryName: item.part?.category?.name ?? null,
    partCode: item.part?.code ?? null,
    partName: item.part?.name ?? null
  }));
}

function buildPurchaseExpenseEntries(
  input: {
    shopId: string;
    sourceRefId: string;
    lines: ReturnType<typeof buildPurchasePostingLines>;
    direction: FinancialDirection;
    descriptionSuffix: string;
    createdById?: string;
  }
) {
  const entries = buildPurchaseExpensePostingSplit(input.lines);
  return entries.map((entry) => ({
    shopId: input.shopId,
    accountHeadCode: entry.accountHeadCode,
    source: FinancialSource.PURCHASE,
    sourceRefId: input.sourceRefId,
    description: `${purchaseExpenseHeadLabel(entry.accountHeadCode)} ${input.descriptionSuffix}`,
    direction: input.direction,
    amount: entry.amount,
    createdById: input.createdById
  }));
}

function buildInventoryAssetEntries(
  input: {
    shopId: string;
    sourceRefId: string;
    lines: ReturnType<typeof buildPurchasePostingLines>;
    direction: FinancialDirection;
    descriptionSuffix: string;
    createdById?: string;
  }
) {
  const entries = buildInventoryAssetPostingSplit(input.lines);
  return entries.map((entry) => ({
    shopId: input.shopId,
    accountHeadCode: entry.accountHeadCode,
    source: FinancialSource.PURCHASE,
    sourceRefId: input.sourceRefId,
    description: `${inventoryAssetHeadLabel(entry.accountHeadCode)} ${input.descriptionSuffix}`,
    direction: input.direction,
    amount: entry.amount,
    createdById: input.createdById
  }));
}

function getMinimumLowStockOrderQty(reorderLevel: number): number {
  return Math.max(1, Number(reorderLevel || 0));
}

function resolveLowStockOrderUnitCost(
  part: {
    purchasePrice: Prisma.Decimal | number;
    purchaseSlabs?: Array<{ minQty: number; unitCost: Prisma.Decimal | number; mrp?: Prisma.Decimal | number | null }>;
  },
  quantity: number
): number {
  const slab = resolvePurchaseSlab(
    (part.purchaseSlabs ?? []).map((row) => ({
      minQty: Number(row.minQty),
      unitCost: Number(row.unitCost),
      mrp: row.mrp == null ? null : Number(row.mrp)
    })),
    quantity
  );
  return Number(slab?.unitCost ?? part.purchasePrice ?? 0);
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
      items: {
        include: {
          part: {
            include: {
              category: {
                select: {
                  name: true
                }
              }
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

interface PurchasePrintBrandProfile {
  title: string;
  subtitle: string | null;
  footerLines: string[];
  logoDataUrl: string | null;
}

interface PurchasePrintSummaryCard {
  label: string;
  value: string;
  tone?: 'default' | 'success' | 'warning' | 'muted';
}

function buildPurchasePrintBrandProfile(
  shop:
    | {
        code?: string | null;
        name: string;
        receiptHeaderTitle?: string | null;
        receiptHeaderSubtitle?: string | null;
        receiptFooterLine1?: string | null;
        receiptFooterLine2?: string | null;
        receiptFooterLine3?: string | null;
        printLogoDataUrl?: string | null;
      }
    | null,
  fallbackName: string
): PurchasePrintBrandProfile {
  const brand = buildBrandProfile(
    shop ?? {
      name: fallbackName
    }
  );

  return {
    title: brand.name,
    subtitle: brand.subtitle?.trim() || fallbackName,
    footerLines: brand.footerLines ?? ['Powered by Business ERP'],
    logoDataUrl: shop?.printLogoDataUrl?.trim() || null
  };
}

function renderPurchaseSummaryCards(cards: PurchasePrintSummaryCard[]): string {
  if (!cards.length) {
    return '';
  }

  return `
    <section class="purchase-print-summary-grid">
      ${cards
        .map(
          (card) => `
            <article class="purchase-print-summary-card purchase-print-summary-card--${card.tone ?? 'default'}">
              <span>${escapeHtml(card.label)}</span>
              <strong>${escapeHtml(card.value)}</strong>
            </article>
          `
        )
        .join('')}
    </section>
  `;
}

function renderPurchasePanel(title: string, bodyHtml: string): string {
  return `
    <section class="purchase-print-panel">
      <div class="purchase-print-panel__title">${escapeHtml(title)}</div>
      <div class="purchase-print-panel__body">
        ${bodyHtml}
      </div>
    </section>
  `;
}

function renderPurchaseMetaTable(
  rows: Array<
    Array<{
      label: string;
      value: string;
      numeric?: boolean;
      colSpan?: number;
    }>
  >
): string {
  return `
    <table class="purchase-print-meta-table">
      <tbody>
        ${rows
          .map(
            (row) => `
              <tr>
                ${row
                  .map((cell) => {
                    const colSpan = Math.max(cell.colSpan ?? 1, 1);
                    return `
                      <th>${escapeHtml(cell.label)}</th>
                      <td class="${cell.numeric ? 'num' : ''}" colspan="${colSpan}">${escapeHtml(cell.value)}</td>
                    `;
                  })
                  .join('')}
              </tr>
            `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

function renderPurchasePrintDocument(options: {
  documentTitle: string;
  documentRef?: string | null;
  pageSize?: 'A4 portrait' | 'A4 landscape';
  brand: PurchasePrintBrandProfile;
  statusHtml?: string;
  watermarkHtml?: string;
  summaryCards?: PurchasePrintSummaryCard[];
  bodyHtml: string;
}): string {
  const printedAt = dayjs().format('DD MMM YYYY, hh:mm A');
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.documentTitle)}${options.documentRef ? ` ${escapeHtml(options.documentRef)}` : ''}</title>
    <style>
      @page { size: ${options.pageSize ?? 'A4 portrait'}; margin: 10mm; }
      body {
        font-family: "Segoe UI", Arial, sans-serif;
        margin: 0;
        color: #0f172a;
        background: #ffffff;
      }
      .purchase-print-sheet {
        position: relative;
        isolation: isolate;
        display: grid;
        gap: 12px;
      }
      .purchase-print-watermark {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        z-index: 0;
      }
      .purchase-print-watermark span {
        transform: rotate(-24deg);
        font-size: 82px;
        font-weight: 800;
        letter-spacing: 6px;
        opacity: 0.08;
        color: #cf1322;
        border: 5px solid rgba(207, 19, 34, 0.18);
        padding: 12px 20px;
        border-radius: 18px;
      }
      .purchase-print-sheet > * {
        position: relative;
        z-index: 1;
      }
      .purchase-print-status {
        margin: 0;
        padding: 10px 12px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 600;
      }
      .purchase-print-status--warning {
        background: #fff7e6;
        border: 1px solid #ffd591;
        color: #ad6800;
      }
      .purchase-print-status--muted {
        background: #fafafa;
        border: 1px solid #d9d9d9;
        color: #595959;
      }
      .purchase-print-hero {
        border: 1px solid #dbe5e1;
        border-radius: 18px;
        background: linear-gradient(180deg, #f7fffd 0%, #ffffff 82%);
        padding: 16px 18px;
      }
      .purchase-print-hero__topline {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 10px;
      }
      .purchase-print-hero__eyebrow {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: #0f766e;
      }
      .purchase-print-hero__badge {
        padding: 6px 11px;
        border-radius: 999px;
        border: 1px solid #a7f3d0;
        background: #ecfdf5;
        color: #065f46;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .purchase-print-hero__main {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 16px;
        align-items: end;
      }
      .purchase-print-hero__brand {
        display: flex;
        gap: 14px;
        align-items: center;
      }
      .purchase-print-hero__logo {
        max-height: 58px;
        max-width: 190px;
        object-fit: contain;
        display: block;
      }
      .purchase-print-hero__brand-copy {
        display: grid;
        gap: 4px;
      }
      .purchase-print-hero__shop {
        color: #0f766e;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.14em;
        text-transform: uppercase;
      }
      .purchase-print-hero h1 {
        margin: 0;
        font-size: 26px;
        line-height: 1.12;
        color: #0f172a;
      }
      .purchase-print-hero p {
        margin: 0;
        color: #64748b;
        font-size: 12px;
        line-height: 1.5;
      }
      .purchase-print-hero__print-meta {
        text-align: right;
        display: grid;
        gap: 4px;
      }
      .purchase-print-hero__print-label {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #64748b;
      }
      .purchase-print-hero__print-value {
        font-size: 13px;
        font-weight: 700;
        color: #0f172a;
      }
      .purchase-print-summary-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
      }
      .purchase-print-summary-card {
        padding: 10px 12px;
        border: 1px solid #dbe5e1;
        border-radius: 12px;
        background: #ffffff;
      }
      .purchase-print-summary-card span {
        display: block;
        color: #64748b;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .purchase-print-summary-card strong {
        display: block;
        margin-top: 5px;
        color: #0f172a;
        font-size: 17px;
        line-height: 1.2;
      }
      .purchase-print-summary-card--success {
        background: #f0fdf4;
        border-color: #bbf7d0;
      }
      .purchase-print-summary-card--warning {
        background: #fff7ed;
        border-color: #fed7aa;
      }
      .purchase-print-summary-card--muted {
        background: #f8fafc;
        border-color: #e2e8f0;
      }
      .purchase-print-panels {
        display: grid;
        gap: 12px;
      }
      .purchase-print-panel {
        border: 1px solid #dbe5e1;
        border-radius: 14px;
        background: #ffffff;
        overflow: hidden;
        page-break-inside: avoid;
      }
      .purchase-print-panel__title {
        padding: 10px 14px;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fafc;
        color: #0f766e;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
      }
      .purchase-print-panel__body {
        padding: 12px 14px;
      }
      .purchase-print-panel-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }
      .purchase-print-meta-table,
      .purchase-print-data-table {
        width: 100%;
        border-collapse: collapse;
      }
      .purchase-print-meta-table th,
      .purchase-print-meta-table td {
        border: 1px solid #e2e8f0;
        padding: 8px 9px;
        font-size: 12px;
        vertical-align: top;
      }
      .purchase-print-meta-table th {
        width: 140px;
        background: #f8fafc;
        text-align: left;
        color: #475569;
      }
      .purchase-print-data-table th,
      .purchase-print-data-table td {
        border: 1px solid #e2e8f0;
        padding: 8px 9px;
        font-size: 11px;
        vertical-align: top;
      }
      .purchase-print-data-table thead th {
        background: #f0fdfa;
        color: #115e59;
        text-align: left;
      }
      .purchase-print-data-table tbody tr:nth-child(even) td {
        background: #fafcfb;
      }
      .purchase-print-data-table tfoot td {
        background: #f8fafc;
        font-weight: 700;
      }
      .purchase-print-signature-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 28px;
        margin-top: 18px;
      }
      .purchase-print-signature-box {
        border-top: 1px solid #334155;
        padding-top: 7px;
        font-size: 12px;
        color: #334155;
      }
      .purchase-print-footer {
        display: grid;
        gap: 4px;
        color: #64748b;
        font-size: 11px;
        text-align: center;
      }
      .num {
        text-align: right;
      }
      @media print {
        .purchase-print-summary-grid {
          grid-template-columns: repeat(3, minmax(0, 1fr));
        }
      }
    </style>
  </head>
  <body>
    <div class="purchase-print-sheet">
      ${options.watermarkHtml ?? ''}
      ${options.statusHtml ?? ''}
      <section class="purchase-print-hero">
        <div class="purchase-print-hero__topline">
          <div class="purchase-print-hero__eyebrow">Business ERP Purchases</div>
          ${options.documentRef ? `<div class="purchase-print-hero__badge">${escapeHtml(options.documentRef)}</div>` : ''}
        </div>
        <div class="purchase-print-hero__main">
          <div class="purchase-print-hero__brand">
            ${options.brand.logoDataUrl ? `<img class="purchase-print-hero__logo" src="${options.brand.logoDataUrl}" alt="Shop logo" />` : ''}
            <div class="purchase-print-hero__brand-copy">
              <div class="purchase-print-hero__shop">${escapeHtml(options.brand.title)}</div>
              <h1>${escapeHtml(options.documentTitle)}</h1>
              <p>${escapeHtml(options.brand.subtitle ?? '')}</p>
            </div>
          </div>
          <div class="purchase-print-hero__print-meta">
            <span class="purchase-print-hero__print-label">Printed</span>
            <span class="purchase-print-hero__print-value">${escapeHtml(printedAt)}</span>
          </div>
        </div>
      </section>
      ${renderPurchaseSummaryCards(options.summaryCards ?? [])}
      <div class="purchase-print-panels">
        ${options.bodyHtml}
      </div>
      <footer class="purchase-print-footer">
        ${options.brand.footerLines.map((line) => `<div>${escapeHtml(line)}</div>`).join('')}
      </footer>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

function renderRegisterPrintPage(
  brand: PurchasePrintBrandProfile,
  rows: Array<Record<string, unknown>>,
  rangeLabel?: string
) {
  const totals = rows.reduce<{
    amount: number;
    returnedAmount: number;
    netAmount: number;
    prepayment: number;
    supplierCreditAmount: number;
    pendingQty: number;
    deliveries: number;
  }>(
    (summary, row) => ({
      amount: summary.amount + Number(row.amount ?? 0),
      returnedAmount: summary.returnedAmount + Number(row.returnedAmount ?? 0),
      netAmount: summary.netAmount + Number(row.netAmount ?? 0),
      prepayment: summary.prepayment + Number(row.prepayment ?? 0),
      supplierCreditAmount: summary.supplierCreditAmount + Number(row.supplierCreditAmount ?? 0),
      pendingQty: summary.pendingQty + Number(row.pendingQty ?? 0),
      deliveries: summary.deliveries + Number(row.deliveries ?? 0)
    }),
    {
      amount: 0,
      returnedAmount: 0,
      netAmount: 0,
      prepayment: 0,
      supplierCreditAmount: 0,
      pendingQty: 0,
      deliveries: 0
    }
  );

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

  return renderPurchasePrintDocument({
    documentTitle: 'Purchase Register',
    pageSize: 'A4 landscape',
    brand,
    documentRef: rangeLabel || 'REGISTER',
    summaryCards: [
      { label: 'Orders', value: String(rows.length) },
      { label: 'Gross Purchase', value: formatMoney(totals.amount) },
      { label: 'Net Purchase', value: formatMoney(totals.netAmount), tone: 'success' },
      { label: 'Paid', value: formatMoney(totals.prepayment) },
      { label: 'Supplier Credit', value: formatMoney(totals.supplierCreditAmount), tone: 'muted' },
      { label: 'Pending Qty', value: Number(totals.pendingQty).toFixed(2), tone: 'warning' },
      { label: 'Returned Amount', value: formatMoney(totals.returnedAmount) },
      { label: 'Deliveries Logged', value: String(totals.deliveries) }
    ],
    bodyHtml: [
      renderPurchasePanel(
        'Register Scope',
        renderPurchaseMetaTable([
          [
            { label: 'Range', value: rangeLabel || 'Selected purchase register range' },
            { label: 'Printed For', value: brand.subtitle ?? brand.title }
          ]
        ])
      ),
      renderPurchasePanel(
        'Register Rows',
        `
          <table class="purchase-print-data-table">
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
            <tbody>${bodyRows || '<tr><td colspan="18">No purchase orders found for the selected filters.</td></tr>'}</tbody>
          </table>
        `
      )
    ].join('')
  });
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
  brand: PurchasePrintBrandProfile,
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
  const watermark = isCancelled ? '<div class="purchase-print-watermark"><span>CANCELLED</span></div>' : '';
  const banners = [
    latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
      ? `<div class="purchase-print-status purchase-print-status--warning">Cancellation request is pending approval for ${escapeHtml(order.orderNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
      : latestCancellation?.status === PurchaseCancellationRequestStatus.REJECTED
        ? `<div class="purchase-print-status purchase-print-status--muted">Cancellation request was rejected for ${escapeHtml(order.orderNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
        : null,
    latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
      ? `<div class="purchase-print-status purchase-print-status--warning">Supplier return is pending approval for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}. Reason: ${escapeHtml(latestReturn.reason)}</div>`
      : latestReturn?.status === PurchaseReturnRequestStatus.REJECTED
        ? `<div class="purchase-print-status purchase-print-status--muted">Supplier return request was rejected for ${escapeHtml(order.orderNo)}.${latestReturn.reviewNotes ? ` Review: ${escapeHtml(latestReturn.reviewNotes)}` : ''}</div>`
        : latestReturn?.status === PurchaseReturnRequestStatus.APPROVED
          ? `<div class="purchase-print-status purchase-print-status--muted">Latest supplier return was approved for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}.</div>`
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

  return renderPurchasePrintDocument({
    documentTitle: 'Purchase Order',
    documentRef: order.orderNo,
    brand,
    watermarkHtml: watermark,
    statusHtml: banners,
    summaryCards: [
      { label: 'Order Total', value: formatMoney(settlement.totalAmount) },
      { label: 'Net Purchase', value: formatMoney(settlement.netAmount), tone: 'success' },
      { label: 'Paid So Far', value: formatMoney(settlement.paidAmount) },
      { label: 'Outstanding Payable', value: formatMoney(settlement.payableAmount), tone: 'warning' },
      { label: 'Supplier Credit', value: formatMoney(settlement.supplierCreditAmount), tone: 'muted' },
      { label: 'Pending Qty', value: Number(quantities.pendingQty).toFixed(2), tone: 'warning' },
      { label: 'Received Qty', value: Number(quantities.receivedQty).toFixed(2) },
      { label: 'Returnable Qty', value: Number(quantities.returnableQty).toFixed(2) }
    ],
    bodyHtml: [
      renderPurchasePanel(
        'Order Overview',
        `
          <div class="purchase-print-panel-grid">
            ${renderPurchaseMetaTable([
              [
                { label: 'Status', value: order.status },
                { label: 'Order Date', value: dayjs(order.orderDate).format('DD MMM YYYY, hh:mm A') }
              ],
              [
                { label: 'Supplier', value: `${order.supplier.code} - ${order.supplier.name}` },
                { label: 'AHL Order No', value: order.ahlOrderNo ?? '-' }
              ],
              [
                { label: 'Payment Method', value: order.paymentMethod ?? '-' },
                { label: 'Payment Status', value: order.paymentStatus ?? '-' }
              ],
              [
                { label: 'Submitted By', value: order.submittedBy?.fullName ?? order.submittedBy?.username ?? '-' },
                { label: 'Notes', value: order.notes ?? '-' }
              ]
            ])}
            ${renderPurchaseMetaTable([
              [
                { label: 'Gross Purchase', value: formatMoney(settlement.totalAmount), numeric: true },
                { label: 'Returned Amount', value: formatMoney(settlement.returnedAmount), numeric: true }
              ],
              [
                { label: 'Net Purchase', value: formatMoney(settlement.netAmount), numeric: true },
                { label: 'Supplier Credit', value: formatMoney(settlement.supplierCreditAmount), numeric: true }
              ],
              [
                { label: 'Ordered Qty', value: Number(quantities.orderedQty).toFixed(2), numeric: true },
                { label: 'Returned Qty', value: Number(quantities.returnedQty).toFixed(2), numeric: true }
              ]
            ])}
          </div>
        `
      ),
      renderPurchasePanel(
        'Order Lines',
        `
          <table class="purchase-print-data-table">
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
            <tbody>${lineRows || '<tr><td colspan="9">No order lines found.</td></tr>'}</tbody>
          </table>
        `
      ),
      renderPurchasePanel(
        'Receiving History',
        `
          <table class="purchase-print-data-table">
            <thead>
              <tr>
                <th>DO No</th>
                <th>Received At</th>
                <th>Qty</th>
                <th>Operator</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>${deliveryRows || '<tr><td colspan="5">No delivery entries yet.</td></tr>'}</tbody>
          </table>
        `
      ),
      renderPurchasePanel(
        'Related Financial Entries',
        `
          <table class="purchase-print-data-table">
            <thead>
              <tr>
                <th>Voucher No</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Description</th>
              </tr>
            </thead>
            <tbody>${voucherRows || '<tr><td colspan="4">No supplier payment voucher posted from Finance yet.</td></tr>'}</tbody>
          </table>
        `
      )
    ].join('')
  });
}

function renderPurchaseDeliveryPrintPage(
  brand: PurchasePrintBrandProfile,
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

  return renderPurchasePrintDocument({
    documentTitle: 'Purchase Receiving',
    documentRef: delivery.doNo,
    brand,
    summaryCards: [
      { label: 'Current Receive Amount', value: formatMoney(deliveryTotalAmount), tone: 'success' },
      {
        label: 'Received Qty Now',
        value: delivery.items.reduce((sum, item) => sum + Number(item.receivedQty), 0).toFixed(2)
      },
      { label: 'Pending After Receive', value: pendingAfterThisReceiveTotal.toFixed(2), tone: 'warning' },
      { label: 'Order No', value: order.orderNo },
      { label: 'Supplier', value: order.supplier.code },
      { label: 'Status', value: order.status, tone: 'muted' }
    ],
    bodyHtml: [
      renderPurchasePanel(
        'Receiving Overview',
        `
          <div class="purchase-print-panel-grid">
            ${renderPurchaseMetaTable([
              [
                { label: 'Order No', value: order.orderNo },
                { label: 'Status', value: order.status }
              ],
              [
                { label: 'Supplier', value: `${order.supplier.code} - ${order.supplier.name}` },
                { label: 'Received At', value: dayjs(delivery.receivedAt).format('DD MMM YYYY, hh:mm A') }
              ],
              [
                { label: 'Received By', value: delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-' },
                { label: 'DO No', value: delivery.doNo }
              ],
              [
                { label: 'Notes', value: delivery.notes ?? '-' },
                { label: 'Pending After This Receive', value: pendingAfterThisReceiveTotal.toFixed(2), numeric: true }
              ]
            ])}
            ${renderPurchaseMetaTable([
              [
                { label: 'Current Receive Amount', value: formatMoney(deliveryTotalAmount), numeric: true },
                {
                  label: 'Total Receive Qty',
                  value: delivery.items.reduce((sum, item) => sum + Number(item.receivedQty), 0).toFixed(2),
                  numeric: true
                }
              ]
            ])}
          </div>
        `
      ),
      renderPurchasePanel(
        'Received Items',
        `
          <table class="purchase-print-data-table">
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
            <tbody>${itemRows || '<tr><td colspan="7">No received items.</td></tr>'}</tbody>
            <tfoot>
              <tr>
                <td colspan="5" class="num">Current Receive Total</td>
                <td class="num">${pendingAfterThisReceiveTotal.toFixed(2)}</td>
                <td class="num">${deliveryTotalAmount.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
        `
      )
    ].join('')
  });
}

function renderPurchasePaymentRequestPrintPage(
  brand: PurchasePrintBrandProfile,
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
  const watermark = isCancelled ? '<div class="purchase-print-watermark"><span>CANCELLED</span></div>' : '';
  const statusBanner = [
    latestCancellation?.status === PurchaseCancellationRequestStatus.REQUESTED
      ? `<div class="purchase-print-status purchase-print-status--warning">Cancellation request is pending approval for ${escapeHtml(order.orderNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
      : latestCancellation?.status === PurchaseCancellationRequestStatus.REJECTED
        ? `<div class="purchase-print-status purchase-print-status--muted">Cancellation request was rejected for ${escapeHtml(order.orderNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
        : null,
    latestReturn?.status === PurchaseReturnRequestStatus.REQUESTED
      ? `<div class="purchase-print-status purchase-print-status--warning">Supplier return is pending approval for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}. Reason: ${escapeHtml(latestReturn.reason)}</div>`
      : latestReturn?.status === PurchaseReturnRequestStatus.REJECTED
        ? `<div class="purchase-print-status purchase-print-status--muted">Supplier return request was rejected for ${escapeHtml(order.orderNo)}.${latestReturn.reviewNotes ? ` Review: ${escapeHtml(latestReturn.reviewNotes)}` : ''}</div>`
        : latestReturn?.status === PurchaseReturnRequestStatus.APPROVED
          ? `<div class="purchase-print-status purchase-print-status--muted">Latest supplier return was approved for ${escapeHtml(order.orderNo)}. Amount ${Number(latestReturn.requestAmount ?? 0).toFixed(2)}.</div>`
          : null
  ]
    .filter(Boolean)
    .join('');

  const lineSummaryRows = order.items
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
    .join('');

  return renderPurchasePrintDocument({
    documentTitle: 'Supplier Payment Request',
    documentRef: order.orderNo,
    brand,
    watermarkHtml: watermark,
    statusHtml: statusBanner,
    summaryCards: [
      { label: 'Outstanding Request', value: formatMoney(requestedAmount), tone: 'warning' },
      { label: 'Paid So Far', value: formatMoney(paidAmount) },
      { label: 'Net Purchase', value: formatMoney(settlement.netAmount), tone: 'success' },
      { label: 'Supplier Credit', value: formatMoney(settlement.supplierCreditAmount), tone: 'muted' },
      { label: 'Returned Amount', value: formatMoney(settlement.returnedAmount) },
      { label: 'Payment Method', value: order.paymentMethod ?? '-' }
    ],
    bodyHtml: [
      renderPurchasePanel(
        'Request Overview',
        `
          <div class="purchase-print-panel-grid">
            ${renderPurchaseMetaTable([
              [
                { label: 'Order No', value: order.orderNo },
                { label: 'AHL Order No', value: order.ahlOrderNo ?? '-' }
              ],
              [
                { label: 'Supplier', value: `${order.supplier.code} - ${order.supplier.name}` },
                { label: 'Submitted At', value: order.submittedAt ? dayjs(order.submittedAt).format('DD MMM YYYY, hh:mm A') : '-' }
              ],
              [
                { label: 'Payment Method', value: order.paymentMethod ?? '-' },
                { label: 'Payment Status', value: order.paymentStatus ?? '-' }
              ],
              [
                { label: 'Requested By', value: order.submittedBy?.fullName ?? order.submittedBy?.username ?? '-' },
                { label: 'Notes', value: order.notes ?? '-' }
              ]
            ])}
            ${renderPurchaseMetaTable([
              [
                { label: 'Order Total', value: formatMoney(settlement.totalAmount), numeric: true },
                { label: 'Returned Amount', value: formatMoney(settlement.returnedAmount), numeric: true }
              ],
              [
                { label: 'Net Purchase', value: formatMoney(settlement.netAmount), numeric: true },
                { label: 'Paid So Far', value: formatMoney(paidAmount), numeric: true }
              ],
              [
                { label: 'Outstanding Request', value: formatMoney(requestedAmount), numeric: true },
                { label: 'Supplier Credit', value: formatMoney(settlement.supplierCreditAmount), numeric: true }
              ]
            ])}
          </div>
        `
      ),
      renderPurchasePanel(
        'Order Line Summary',
        `
          <table class="purchase-print-data-table">
            <thead>
              <tr>
                <th>Part Code</th>
                <th>Part Name</th>
                <th>Qty</th>
                <th>Unit Cost</th>
                <th>Line Total</th>
              </tr>
            </thead>
            <tbody>${lineSummaryRows || '<tr><td colspan="5">No order line summary found.</td></tr>'}</tbody>
          </table>
        `
      ),
      renderPurchasePanel(
        'Related Voucher Posting',
        `
          <table class="purchase-print-data-table">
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
                      <td>${dayjs(latestVoucher.transactionDate).format('DD MMM YYYY, hh:mm A')}</td>
                      <td class="num">${Number(latestVoucher.amount ?? 0).toFixed(2)}</td>
                      <td>${escapeHtml(latestVoucher.description)}</td>
                    </tr>
                  `
                  : '<tr><td colspan="4">Voucher will appear here once posted from Finance.</td></tr>'
              }
            </tbody>
          </table>
          <div class="purchase-print-signature-grid">
            <div class="purchase-print-signature-box">Prepared By</div>
            <div class="purchase-print-signature-box">Approved By</div>
          </div>
        `
      )
    ].join('')
  });
}

function renderPurchaseVoucherPrintPage(
  brand: PurchasePrintBrandProfile,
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
      ? '<div class="purchase-print-watermark"><span>CANCELLED</span></div>'
      : latestCancellation?.status === VoucherCancellationStatus.REQUESTED
        ? `<div class="purchase-print-status purchase-print-status--warning">Cancellation request is pending approval for ${escapeHtml(voucher.transactionNo)}. Reason: ${escapeHtml(latestCancellation.reason)}</div>`
      : latestCancellation?.status === VoucherCancellationStatus.REJECTED
          ? `<div class="purchase-print-status purchase-print-status--muted">Cancellation request was rejected for ${escapeHtml(voucher.transactionNo)}.${latestCancellation.reviewNotes ? ` Review: ${escapeHtml(latestCancellation.reviewNotes)}` : ''}</div>`
          : '';
  const outstandingAmount = order
    ? Math.max(Number(order.totalAmount ?? 0) - Number(order.prepaymentAmount ?? 0), 0)
    : 0;
  const orderLineRows = order
    ? order.items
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
        .join('')
    : '';

  return renderPurchasePrintDocument({
    documentTitle: 'Supplier Payment Voucher',
    documentRef: voucher.transactionNo,
    brand,
    statusHtml: statusMarkup,
    summaryCards: [
      { label: 'Voucher Amount', value: formatMoney(voucher.amount), tone: 'success' },
      { label: 'Direction', value: voucher.direction, tone: 'muted' },
      { label: 'Source', value: voucher.source, tone: 'muted' },
      { label: 'Order Total', value: order ? formatMoney(order.totalAmount) : '-', tone: order ? 'default' : 'muted' },
      { label: 'Paid So Far', value: order ? formatMoney(order.prepaymentAmount) : '-', tone: order ? 'default' : 'muted' },
      { label: 'Outstanding', value: order ? formatMoney(outstandingAmount) : '-', tone: order ? 'warning' : 'muted' }
    ],
    bodyHtml: [
      renderPurchasePanel(
        'Voucher Details',
        `
          <div class="purchase-print-panel-grid">
            ${renderPurchaseMetaTable([
              [
                { label: 'Voucher No', value: voucher.transactionNo },
                { label: 'Date', value: dayjs(voucher.transactionDate).format('DD MMM YYYY, hh:mm A') }
              ],
              [
                { label: 'Source', value: voucher.source },
                { label: 'Direction', value: voucher.direction }
              ],
              [
                { label: 'Account Head', value: `${voucher.accountHead.code} - ${voucher.accountHead.name}` },
                { label: 'Prepared By', value: voucher.createdBy?.fullName ?? voucher.createdBy?.username ?? '-' }
              ],
              [
                { label: 'Description', value: voucher.description || '-' },
                { label: 'Voucher Status', value: latestCancellation?.status ?? 'ACTIVE' }
              ]
            ])}
            ${renderPurchaseMetaTable([
              [
                { label: 'Purchase Order', value: order?.orderNo ?? '-' },
                { label: 'AHL Order No', value: order?.ahlOrderNo ?? '-' }
              ],
              [
                { label: 'Supplier', value: order ? `${order.supplier.code} - ${order.supplier.name}` : '-' },
                { label: 'Payment Method', value: order?.paymentMethod ?? '-' }
              ],
              [
                { label: 'Review Notes', value: latestCancellation?.reviewNotes ?? '-' },
                { label: 'Voucher Amount', value: formatMoney(voucher.amount), numeric: true }
              ]
            ])}
          </div>
        `
      ),
      order && orderLineRows
        ? renderPurchasePanel(
            'Order Lines',
            `
              <table class="purchase-print-data-table">
                <thead>
                  <tr>
                    <th>Part Code</th>
                    <th>Part Name</th>
                    <th>Qty</th>
                    <th>Unit Cost</th>
                    <th>Line Total</th>
                  </tr>
                </thead>
                <tbody>${orderLineRows}</tbody>
              </table>
            `
          )
        : '',
      renderPurchasePanel(
        'Approval Signoff',
        `
          <div class="purchase-print-signature-grid">
            <div class="purchase-print-signature-box">Prepared By: ${escapeHtml(voucher.createdBy?.fullName ?? voucher.createdBy?.username ?? '-')}</div>
            <div class="purchase-print-signature-box">Authorized By</div>
          </div>
        `
      )
    ]
      .filter(Boolean)
      .join('')
  });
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

function toRegisterRows(orders: PurchaseOrderRegisterRowPayload[]) {
  return orders.map((order) => {
    const quantities = computeRegisterOrderQuantities(order);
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
    select: {
      id: true,
      orderNo: true,
      orderDate: true,
      status: true,
      ahlOrderNo: true,
      totalAmount: true,
      returnedAmount: true,
      prepaymentAmount: true,
      paymentStatus: true,
      supplier: {
        select: {
          code: true,
          name: true
        }
      },
      items: {
        select: {
          quantity: true,
          receivedQty: true,
          returnedQty: true
        }
      },
      deliveries: {
        select: {
          doNo: true,
          receivedAt: true
        },
        orderBy: { receivedAt: 'desc' },
        take: 1
      },
      _count: {
        select: {
          deliveries: true
        }
      }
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
        select: {
          name: true,
          code: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
      })
    ]);

    const rows = toRegisterRows(orders);
    const html = renderRegisterPrintPage(
      buildPurchasePrintBrandProfile(shop, shop ? `${shop.code} - ${shop.name}` : query.shopId),
      rows,
      `${dayjs(query.from).format('DD MMM YYYY')} → ${dayjs(query.to).format('DD MMM YYYY')}`
    );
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
        select: {
          code: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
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

    // Purchase prints use A4 format (not thermal)
    const html = renderPurchaseOrderPrintPage(
      buildPurchasePrintBrandProfile(shop, shop ? `${shop.code} - ${shop.name}` : order.shopId),
      order,
      vouchers,
      latestCancellation,
      latestReturn
    );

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
        select: {
          code: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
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

    // Purchase prints use A4 format (not thermal)
    const html = renderPurchasePaymentRequestPrintPage(
      buildPurchasePrintBrandProfile(shop, shop ? `${shop.code} - ${shop.name}` : order.shopId),
      order,
      vouchers,
      latestCancellation,
      latestReturn
    );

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
      select: {
        code: true,
        name: true,
        address: true,
        phone: true,
        email: true,
        receiptHeaderTitle: true,
        receiptHeaderSubtitle: true,
        receiptFooterLine1: true,
        receiptFooterLine2: true,
        receiptFooterLine3: true,
      }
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

    // Purchase prints use A4 format (not thermal)
    const html = renderPurchaseDeliveryPrintPage(
      buildPurchasePrintBrandProfile(shop, shop ? `${shop.code} - ${shop.name}` : order.shopId),
      order,
      delivery
    );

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
        select: {
          code: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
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

    const html = renderPurchaseVoucherPrintPage(
      buildPurchasePrintBrandProfile(shop, shop ? `${shop.code} - ${shop.name}` : voucher.shopId),
      voucher,
      order,
      latestCancellation
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  })
);

purchasesRouter.get(
  '/orders/low-stock-plan',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateQuery(lowStockPlanQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof lowStockPlanQuerySchema>;
    assertShopAccess(req, shopId);
    await assertMainStorePurchasingShop(shopId);

    const [rows, suppliers] = await Promise.all([
      prisma.inventoryStock.findMany({
        where: {
          shopId,
          part: {
            isArchived: false,
            reorderLevel: { gt: 0 }
          }
        },
        include: {
          part: {
            include: {
              category: { select: { name: true } },
              purchaseSlabs: { orderBy: { minQty: 'asc' } }
            }
          }
        },
        orderBy: [{ part: { name: 'asc' } }]
      }),
      prisma.supplier.findMany({
        where: {
          shopId,
          OR: [{ code: { in: [...ATLAS_HONDA_ORDERING_CODES, MARKET_SUPPLIER_CODE] } }, { name: { contains: 'Atlas Honda', mode: 'insensitive' } }]
        },
        orderBy: [{ name: 'asc' }, { code: 'asc' }]
      })
    ]);

    const atlasSuppliers = suppliers.filter((supplier) => ATLAS_HONDA_ORDERING_CODES.includes(supplier.code as (typeof ATLAS_HONDA_ORDERING_CODES)[number]));
    const marketSupplier = suppliers.find((supplier) => supplier.code === MARKET_SUPPLIER_CODE) ?? null;

    const lowStockRows = rows
      .filter((row) => Number(row.part.reorderLevel) > 0 && Number(row.quantity) <= Number(row.part.reorderLevel))
      .map((row) => {
        const defaultQty = getMinimumLowStockOrderQty(Number(row.part.reorderLevel));
        const selectedUnitCost = resolveLowStockOrderUnitCost(row.part, defaultQty);
        return {
          stockId: row.id,
          partId: row.partId,
          code: row.part.code,
          name: row.part.name,
          categoryName: row.part.category.name,
          currentQty: Number(row.quantity),
          reservedQty: Number(row.reserved ?? 0),
          reorderLevel: Number(row.part.reorderLevel),
          defaultOrderQty: defaultQty,
          vendorType: row.part.vendorType,
          purchasePrice: Number(row.part.purchasePrice ?? 0),
          salePrice: Number(row.part.salePrice ?? 0),
          slabs: row.part.purchaseSlabs.map((slab) => ({
            minQty: Number(slab.minQty),
            unitCost: Number(slab.unitCost ?? 0),
            mrp: slab.mrp == null ? null : Number(slab.mrp)
          })),
          selectedUnitCost,
          selectedLineTotal: selectedUnitCost * defaultQty
        };
      });

    res.json({
      shopId,
      rows: lowStockRows,
      suppliers: {
        atlasHonda: atlasSuppliers.map((supplier) => ({
          id: supplier.id,
          code: supplier.code,
          name: supplier.name
        })),
        market: marketSupplier
          ? {
              id: marketSupplier.id,
              code: marketSupplier.code,
              name: marketSupplier.name
            }
          : null
      }
    });
  })
);

purchasesRouter.post(
  '/orders/from-low-stock',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(lowStockOrderCreateSchema),
  asyncHandler(async (req, res) => {
    const { shopId, atlasSupplierId, items } = req.body as z.infer<typeof lowStockOrderCreateSchema>;
    assertShopAccess(req, shopId);
    await assertMainStorePurchasingShop(shopId);

    const duplicatePartIds = new Set<string>();
    for (const item of items) {
      if (duplicatePartIds.has(item.partId)) {
        throw new HttpError(400, 'Duplicate low stock rows are not allowed.');
      }
      duplicatePartIds.add(item.partId);
      if (!item.reviewed) {
        throw new HttpError(400, 'Review every low stock line before creating the order.');
      }
    }

    const createdOrders = await prisma.$transaction(async (tx) => {
      const parts = await tx.part.findMany({
        where: {
          shopId,
          id: { in: items.map((item) => item.partId) },
          isArchived: false
        },
        include: {
          category: { select: { name: true } },
          purchaseSlabs: { orderBy: { minQty: 'asc' } },
          inventoryStocks: {
            where: { shopId },
            select: { quantity: true, reserved: true }
          }
        }
      });

      if (parts.length !== items.length) {
        throw new HttpError(400, 'One or more low stock parts are missing. Refresh the list and try again.');
      }

      const partsById = new Map(parts.map((part) => [part.id, part]));
      const supplierIdsNeeded = new Set<string>();
      const itemsBySupplier = new Map<string, PurchaseDraftItemInput[]>();

      let atlasSupplierRecord:
        | { id: string; code: string; name: string }
        | null = null;

      if (parts.some((part) => part.vendorType === PartVendorType.ATLAS_HONDA)) {
        if (!atlasSupplierId) {
          throw new HttpError(400, 'Select an Atlas Honda ordering account before creating the order.');
        }
        atlasSupplierRecord = await tx.supplier.findFirst({
          where: { id: atlasSupplierId, shopId, code: { in: [...ATLAS_HONDA_ORDERING_CODES] } },
          select: { id: true, code: true, name: true }
        });
        if (!atlasSupplierRecord) {
          throw new HttpError(400, 'Selected Atlas Honda ordering account is not valid for Main Store.');
        }
      }

      const marketSupplier = await tx.supplier.findFirst({
        where: { shopId, code: MARKET_SUPPLIER_CODE },
        select: { id: true, code: true, name: true }
      });

      for (const requestedItem of items) {
        const part = partsById.get(requestedItem.partId);
        if (!part) {
          throw new HttpError(400, 'One or more parts are no longer available.');
        }

        const currentQty = Number(part.inventoryStocks[0]?.quantity ?? 0);
        if (Number(part.reorderLevel) <= 0 || currentQty > Number(part.reorderLevel)) {
          throw new HttpError(400, `Part ${part.code} is no longer in low stock. Refresh the list and try again.`);
        }

        const minimumQty = getMinimumLowStockOrderQty(Number(part.reorderLevel));
        if (requestedItem.quantity < minimumQty) {
          throw new HttpError(400, `Order qty for ${part.code} must be at least the reorder level (${minimumQty}).`);
        }

        const supplierId =
          part.vendorType === PartVendorType.ATLAS_HONDA ? atlasSupplierRecord?.id : marketSupplier?.id;
        if (!supplierId) {
          throw new HttpError(
            400,
            part.vendorType === PartVendorType.ATLAS_HONDA
              ? 'Atlas Honda ordering account is missing.'
              : 'Market supplier is missing for Main Store.'
          );
        }

        supplierIdsNeeded.add(supplierId);
        const nextItems = itemsBySupplier.get(supplierId) ?? [];
        nextItems.push({
          partId: part.id,
          quantity: requestedItem.quantity,
          unitCost: resolveLowStockOrderUnitCost(part, requestedItem.quantity)
        });
        itemsBySupplier.set(supplierId, nextItems);
      }

      const orders: PurchaseOrderWithRelations[] = [];
      for (const supplierId of supplierIdsNeeded) {
        const draftItems = itemsBySupplier.get(supplierId) ?? [];
        if (draftItems.length === 0) {
          continue;
        }
        const order = await createDraftPurchaseOrder(tx, {
          shopId,
          supplierId,
          createdById: req.user?.id,
          notes: 'Auto-generated from low stock reorder desk.',
          items: draftItems
        });
        orders.push(order);
      }

      return orders;
    });

    res.status(201).json({
      createdOrders: createdOrders.map((order) => ({
        id: order.id,
        orderNo: order.orderNo,
        supplier: {
          id: order.supplier.id,
          code: order.supplier.code,
          name: order.supplier.name
        },
        itemCount: order.items.length,
        totalAmount: Number(order.totalAmount ?? 0)
      }))
    });
  })
);

purchasesRouter.get(
  '/orders/part-overlaps',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateQuery(purchasePartOverlapQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, partId, excludeOrderId } = req.query as z.infer<typeof purchasePartOverlapQuerySchema>;
    assertShopAccess(req, shopId);
    await assertMainStorePurchasingShop(shopId);

    const part = await prisma.part.findFirst({
      where: {
        id: partId,
        shopId
      },
      select: {
        id: true,
        code: true,
        name: true
      }
    });

    if (!part) {
      throw new HttpError(404, 'Selected product was not found in this shop.');
    }

    const orders = await prisma.purchaseOrder.findMany({
      where: {
        shopId,
        status: { in: [...PURCHASE_OVERLAP_STATUSES] },
        ...(excludeOrderId ? { id: { not: excludeOrderId } } : {}),
        items: {
          some: { partId }
        }
      },
      orderBy: [{ updatedAt: 'desc' }, { orderDate: 'desc' }],
      include: {
        supplier: {
          select: {
            id: true,
            code: true,
            name: true
          }
        },
        items: {
          where: { partId },
          select: {
            quantity: true,
            receivedQty: true,
            returnedQty: true
          }
        }
      }
    });

    const rows = orders
      .map((order) => {
        const orderedQty = order.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
        const receivedQty = order.items.reduce((sum, item) => sum + Number(item.receivedQty ?? 0), 0);
        const returnedQty = order.items.reduce((sum, item) => sum + Number(item.returnedQty ?? 0), 0);
        return {
          id: order.id,
          orderNo: order.orderNo,
          status: order.status,
          supplier: {
            id: order.supplier.id,
            code: order.supplier.code,
            name: order.supplier.name
          },
          orderedQty,
          receivedQty,
          returnedQty,
          pendingQty: Math.max(0, orderedQty - receivedQty),
          updatedAt: order.updatedAt
        };
      })
      .filter((row) => row.orderedQty > 0);

    res.json({
      part,
      rows
    });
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

    const order = await prisma.$transaction((tx) =>
      createDraftPurchaseOrder(tx, {
        shopId,
        supplierId,
        notes,
        createdById: req.user?.id,
        items
      })
    );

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
      include: {
        items: {
          include: {
            part: {
              include: {
                category: {
                  select: {
                    name: true
                  }
                }
              }
            }
          }
        },
        supplier: true
      }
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
    const prepaymentAmount = Number(req.body.paidAmount ?? 0);
    if (prepaymentAmount > totalAmount) {
      throw new HttpError(400, `Paid amount cannot exceed purchase total ${totalAmount.toFixed(2)}.`);
    }
    await assertFinancialPeriodOpen(prisma, {
      shopId: order.shopId,
      actionDate: new Date(),
      actionLabel: 'purchase submissions'
    });
    await assertFinancialPeriodOpen(prisma, {
      shopId: order.shopId,
      actionDate: order.orderDate,
      actionLabel: 'submitting purchase orders dated in a locked month'
    });
    const paymentStatus = computePurchasePaymentStatus(totalAmount, prepaymentAmount);
    const payableAmount = Math.max(totalAmount - prepaymentAmount, 0);
    const payerAccountCode = prepaymentAmount > 0 ? req.body.payerAccountCode ?? null : null;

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
          items: {
            include: {
              part: {
                include: {
                  category: {
                    select: {
                      name: true
                    }
                  }
                }
              }
            }
          },
          deliveries: { include: { receivedBy: true, items: true } }
        }
      });

      const purchasePostingLines = [
        ...buildPurchaseExpenseEntries({
          shopId: order.shopId,
          sourceRefId: order.id,
          lines: buildPurchasePostingLines(
            updated.items.map((item) => ({
              amount: item.lineTotal,
              part: item.part
            }))
          ),
          direction: FinancialDirection.DEBIT,
          descriptionSuffix: `recorded ${updated.orderNo} | AHL ${ahlOrderNo} | Total ${totalAmount.toFixed(2)}`,
          createdById: req.user?.id
        })
      ];

      if (prepaymentAmount > 0 && payerAccountCode) {
        purchasePostingLines.push({
          shopId: order.shopId,
          accountHeadCode: payerAccountCode,
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Purchase submit payment ${updated.orderNo} | AHL ${ahlOrderNo} | Paid From ${payerAccountCode} | Amount ${prepaymentAmount.toFixed(2)}`,
          direction: FinancialDirection.CREDIT,
          amount: prepaymentAmount,
          createdById: req.user?.id
        });
      }

      if (payableAmount > 0) {
        purchasePostingLines.push({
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

      await createBalancedFinancialEntries(tx, purchasePostingLines, {
        label: `Purchase submit ${updated.orderNo}`
      });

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
          paidAmount: prepaymentAmount,
          payerAccountCode,
          totalAmount: Number(updated.totalAmount ?? 0),
          payableAmount,
          partsReceivableQty: updated.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0),
          financePosting:
            prepaymentAmount > 0
              ? 'Purchase submit recorded purchase, paid-now treasury posting, and remaining payable.'
              : 'Purchase submit recorded purchase and remaining payable. Later supplier payments stay in Finance.',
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
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseCancellationReviewSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'purchase-cancellation')
    ) {
      throw new HttpError(403, 'Purchase cancellation approval is restricted to approvers with purchase-cancellation queue access.');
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
        await assertFinancialPeriodOpen(tx, {
          shopId: order.shopId,
          actionDate: new Date(),
          actionLabel: 'purchase cancellation reversals'
        });
        await assertFinancialPeriodOpen(tx, {
          shopId: order.shopId,
          actionDate: order.submittedAt ?? order.createdAt,
          actionLabel: 'changes to recorded purchase orders'
        });
        await createBalancedFinancialEntries(
          tx,
          [
            ...buildPurchaseExpenseEntries({
              shopId: order.shopId,
              sourceRefId: order.id,
              lines: buildPurchasePostingLines(
                order.items.map((item) => ({
                  amount: item.lineTotal,
                  part: item.part
                }))
              ),
              direction: FinancialDirection.CREDIT,
              descriptionSuffix: `cancellation reversal ${order.orderNo}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
              createdById: req.user?.id
            }),
            {
              shopId: order.shopId,
              accountHeadCode: 'PAYABLE',
              source: FinancialSource.PURCHASE,
              sourceRefId: order.id,
              description: `Accounts payable reversed for cancelled purchase ${order.orderNo}`,
              direction: FinancialDirection.DEBIT,
              amount: Number(order.totalAmount ?? 0),
              createdById: req.user?.id
            }
          ],
          { label: `Purchase cancellation ${order.orderNo}` }
        );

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
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(purchaseReturnReviewSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'purchase-return')
    ) {
      throw new HttpError(403, 'Supplier return approval is restricted to approvers with purchase-return queue access.');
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
              part: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  category: {
                    select: {
                      name: true
                    }
                  }
                }
              }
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
        await assertFinancialPeriodOpen(tx, {
          shopId: order.shopId,
          actionDate: new Date(),
          actionLabel: 'supplier return reversals'
        });
        await assertFinancialPeriodOpen(tx, {
          shopId: order.shopId,
          actionDate: order.submittedAt ?? order.createdAt,
          actionLabel: 'changes to recorded purchase orders'
        });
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
                  name: true,
                  category: {
                    select: {
                      name: true
                    }
                  }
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

        await createBalancedFinancialEntries(
          tx,
          [
            ...buildInventoryAssetEntries({
              shopId: order.shopId,
              sourceRefId: order.id,
              lines: buildPurchasePostingLines(
                currentRequest.items.map((item) => ({
                  amount: item.lineAmount,
                  part: item.part
                }))
              ),
              direction: FinancialDirection.CREDIT,
              descriptionSuffix: `supplier return ${order.orderNo}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
              createdById: req.user?.id
            }),
            {
              shopId: order.shopId,
              accountHeadCode: 'PAYABLE',
              source: FinancialSource.PURCHASE,
              sourceRefId: order.id,
              description: `Accounts payable reduced by supplier return ${order.orderNo}`,
              direction: FinancialDirection.DEBIT,
              amount: Number(currentRequest.requestAmount ?? 0),
              createdById: req.user?.id
            }
          ],
          { label: `Supplier return ${order.orderNo}` }
        );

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
                name: true,
                category: {
                  select: {
                    name: true
                  }
                }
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
    await assertFinancialPeriodOpen(prisma, {
      shopId: order.shopId,
      actionDate: new Date(),
      actionLabel: 'purchase receiving'
    });

    const costChanges: Array<{
      partId: string;
      partCode: string;
      partName: string;
      previousCost: number;
      receivedAtCost: number;
    }> = [];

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
              id: true,
              code: true,
              name: true,
              purchasePrice: true,
              category: {
                select: {
                  name: true
                }
              }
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
      const receivedPostingLines: Array<{
        amount: number;
        part: {
          code?: string | null;
          name?: string | null;
          category?: {
            name?: string | null;
          } | null;
        } | null;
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
        receivedPostingLines.push({
          amount: Number(item.unitCost ?? 0) * Number(receivedItem.receivedQty ?? 0),
          part: item.part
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

        // Create FIFO cost batch for this delivery line
        await tx.inventoryCostBatch.create({
          data: {
            shopId: order.shopId,
            partId: item.partId,
            unitCost: item.unitCost,
            originalQty: receivedItem.receivedQty,
            remainingQty: receivedItem.receivedQty,
            purchasedAt: new Date(),
            purchaseDeliveryId: delivery.id
          }
        });

        const isPackagePart = (item.part.code ?? '').trim().toUpperCase().startsWith('99999');

        // Detect cost changes for post-receive notification
        const currentCost = Number(item.part.purchasePrice ?? 0);
        const orderedCost = Number(item.unitCost ?? 0);
        if (Math.abs(currentCost - orderedCost) > 0.001 && !isPackagePart) {
          costChanges.push({
            partId: item.partId,
            partCode: item.part.code,
            partName: item.part.name,
            previousCost: currentCost,
            receivedAtCost: orderedCost
          });
        }

        if (isPackagePart) {
          // 99999-coded parts are packages — stock goes into boxed (sealed) stock, not loose inventory
          const pkgDef = await tx.partPackage.findFirst({
            where: { shopId: order.shopId, code: item.part.code.trim().toUpperCase() }
          });
          if (pkgDef) {
            await tx.partPackageStock.upsert({
              where: { shopId_packageId: { shopId: order.shopId, packageId: pkgDef.id } },
              create: { shopId: order.shopId, packageId: pkgDef.id, boxedQty: receivedItem.receivedQty },
              update: { boxedQty: { increment: receivedItem.receivedQty } }
            });
          } else {
            // No package definition yet — fall back to loose stock until package is set up
            await tx.inventoryStock.upsert({
              where: { shopId_partId: { shopId: order.shopId, partId: item.partId } },
              create: { shopId: order.shopId, partId: item.partId, quantity: receivedItem.receivedQty, reserved: 0 },
              update: { quantity: { increment: receivedItem.receivedQty } }
            });
          }
        } else {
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
        }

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

      await createBalancedFinancialEntries(
        tx,
        [
          ...buildInventoryAssetEntries({
            shopId: order.shopId,
            sourceRefId: delivery.id,
            lines: buildPurchasePostingLines(receivedPostingLines),
            direction: FinancialDirection.DEBIT,
            descriptionSuffix: `received ${doNo} for ${order.orderNo}`,
            createdById: req.user?.id
          }),
          ...buildPurchaseExpenseEntries({
            shopId: order.shopId,
            sourceRefId: delivery.id,
            lines: buildPurchasePostingLines(receivedPostingLines),
            direction: FinancialDirection.CREDIT,
            descriptionSuffix: `capitalized on receive ${doNo} for ${order.orderNo}`,
            createdById: req.user?.id
          })
        ],
        { label: `Purchase receive ${doNo}` }
      );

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
      ...toOrderResponse(received),
      costChanges
    });
  })
);

const costUpdateSchema = z.object({
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        newCost: z.coerce.number().positive(),
        reason: z.string().min(1)
      })
    )
    .min(1, 'At least one item is required')
});

purchasesRouter.patch(
  '/orders/:orderId/cost-update',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(costUpdateSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.params.orderId },
      select: { id: true, shopId: true, orderNo: true }
    });
    if (!order) {
      throw new HttpError(404, 'Purchase order not found');
    }

    assertShopAccess(req, order.shopId);

    const results: Array<{ partId: string; newCost: number }> = [];

    for (const item of req.body.items) {
      await prisma.part.update({
        where: { id: item.partId },
        data: { purchasePrice: item.newCost }
      });

      await prisma.inventoryTransaction.create({
        data: {
          shopId: order.shopId,
          partId: item.partId,
          txnType: InventoryTxnType.ADJUSTMENT_IN,
          quantity: 0,
          referenceType: 'PURCHASE_ORDER',
          referenceId: order.id,
          createdById: req.user?.id,
          notes: `Cost price updated to ${item.newCost} after receiving PO ${order.orderNo}. Reason: ${item.reason}`
        }
      });

      await audit(prisma, {
        shopId: order.shopId,
        userId: req.user?.id,
        action: 'UPDATE',
        entity: 'Part',
        entityId: item.partId,
        details: {
          field: 'purchasePrice',
          newCost: item.newCost,
          reason: item.reason,
          purchaseOrderId: order.id,
          orderNo: order.orderNo
        }
      });

      results.push({ partId: item.partId, newCost: item.newCost });
    }

    res.json({
      message: `Updated purchase price for ${results.length} part(s)`,
      updated: results
    });
  })
);

const costPriceApprovalSchema = z.object({
  shopId: z.string().uuid(),
  orderId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        currentCost: z.coerce.number().nonnegative(),
        proposedCost: z.coerce.number().positive()
      })
    )
    .min(1, 'At least one item is required'),
  reason: z.string().min(1)
});

purchasesRouter.post(
  '/approvals/cost-price',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(costPriceApprovalSchema),
  asyncHandler(async (req, res) => {
    const { shopId, orderId, items, reason } = req.body;

    assertShopAccess(req, shopId);

    const latest = await prisma.approvalRequest.findFirst({
      where: { shopId, requestType: ApprovalRequestType.COST_PRICE_UPDATE },
      select: { requestNo: true },
      orderBy: { requestNo: 'desc' }
    });

    const requestNo = nextCodeFromLatest('CPR', latest?.requestNo, 0);

    const created = await prisma.approvalRequest.create({
      data: {
        shopId,
        requestType: ApprovalRequestType.COST_PRICE_UPDATE,
        requestNo,
        reason,
        requestedById: req.user?.id,
        referenceType: orderId ? 'PURCHASE_ORDER' : null,
        referenceId: orderId ?? null,
        payload: { items }
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'ApprovalRequest',
      entityId: created.id,
      details: {
        requestNo: created.requestNo,
        requestType: ApprovalRequestType.COST_PRICE_UPDATE,
        orderId: orderId ?? null,
        itemCount: items.length,
        reason
      }
    });

    res.status(201).json({
      message: `Cost price update approval request ${created.requestNo} submitted`,
      request: created
    });
  })
);
