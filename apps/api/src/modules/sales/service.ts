import {
  FinancialDirection,
  FinancialSource,
  InventoryTxnType,
  Prisma,
  PrismaClient,
  SalePricingMode,
  SaleReturnRequestStatus,
  SaleStatus,
  ScrapAutoTrackSource,
  ScrapEntryType,
  ScrapMetricUnit,
  ServiceJobStatus,
  VoucherCancellationStatus,
  VoucherCancellationType,
  WarrantyStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { audit } from '../../utils/audit.js';
import { buildCode } from '../../utils/codes.js';
import { moneyGreaterThan, toMoney } from '../../utils/decimals.js';
import { createFinancialEntry } from '../../utils/financial.js';
import { HttpError } from '../../utils/errors.js';
import { isPageInBookRange, MANUAL_VOUCHER_MODULES, manualVoucherLabel } from '../../utils/manual-vouchers.js';

export interface CreateSaleItemInput {
  partId?: string;
  description?: string;
  quantity: number;
  unitPrice?: number;
  discount?: number;
  warrantyMonths?: number;
  warrantyProvider?: string;
}

export interface CreateSaleInput {
  shopId: string;
  customerId?: string;
  serviceJobId?: string;
  servicePlatformId?: string;
  servicePlatformNoSnapshot?: number;
  servicePlatformNameSnapshot?: string;
  onlineOrderId?: string;
  pricingMode?: SalePricingMode;
  paymentMethod?: string;
  discountTotal?: number;
  taxTotal?: number;
  paidTotal?: number;
  notes?: string;
  campaignId?: string;
  campaignNameSnapshot?: string;
  items: CreateSaleItemInput[];
}

export interface CreateSaleFlowOptions {
  skipInventoryImpact?: boolean;
}

const INVOICE_PREFIX = 'INV';
const MAX_INVOICE_RETRIES = 12;
const AUTO_OIL_SCRAP_CATEGORY_NAME = 'Old Bottles';
export const SALE_PAYMENT_METHODS = ['CASH', 'CARD', 'ONLINE_TRANSFER'] as const;
export type SalePaymentMethodValue = (typeof SALE_PAYMENT_METHODS)[number];

export function normalizeSalePaymentMethod(value?: string | null): SalePaymentMethodValue | null {
  if (!value) {
    return null;
  }
  const normalized = value.toUpperCase();
  return SALE_PAYMENT_METHODS.includes(normalized as SalePaymentMethodValue)
    ? (normalized as SalePaymentMethodValue)
    : null;
}

export function getSalePaymentAccountHeadCode(paymentMethod?: string | null): string {
  const normalized = normalizeSalePaymentMethod(paymentMethod);
  switch (normalized) {
    case 'CARD':
      return 'CARD';
    case 'ONLINE_TRANSFER':
      return 'ONLINE_TRANSFER';
    case 'CASH':
    default:
      return 'CASH';
  }
}

function getSalePaymentMethodLabel(paymentMethod?: string | null): string {
  const normalized = normalizeSalePaymentMethod(paymentMethod);
  switch (normalized) {
    case 'CARD':
      return 'Card';
    case 'ONLINE_TRANSFER':
      return 'Online Transfer';
    case 'CASH':
    default:
      return 'Cash';
  }
}

function isGenuineOilCategory(name?: string | null) {
  return String(name || '').trim().toLowerCase() === 'genuine oil';
}

async function ensureAutoOilScrapCategory(db: PrismaClient | Prisma.TransactionClient, shopId: string) {
  const existingBySource = await db.scrapCategory.findFirst({
    where: {
      shopId,
      autoTrackSource: ScrapAutoTrackSource.SERVICE_GENUINE_OIL_BOTTLE
    },
    select: { id: true }
  });

  if (existingBySource) {
    return existingBySource;
  }

  return db.scrapCategory.upsert({
    where: {
      shopId_name: {
        shopId,
        name: AUTO_OIL_SCRAP_CATEGORY_NAME
      }
    },
    update: {
      metricUnit: ScrapMetricUnit.QTY,
      autoTrackSource: ScrapAutoTrackSource.SERVICE_GENUINE_OIL_BOTTLE,
      isActive: true
    },
    create: {
      shopId,
      name: AUTO_OIL_SCRAP_CATEGORY_NAME,
      metricUnit: ScrapMetricUnit.QTY,
      defaultRate: 0,
      autoTrackSource: ScrapAutoTrackSource.SERVICE_GENUINE_OIL_BOTTLE,
      isActive: true
    },
    select: { id: true }
  });
}

export function getSaleReceiptDescription(invoiceNo: string, paymentMethod?: string | null): string {
  return `${getSalePaymentMethodLabel(paymentMethod)} received for ${invoiceNo}`;
}

export function getSaleReceiptReversalDescription(invoiceNo: string, paymentMethod?: string | null): string {
  return `${getSalePaymentMethodLabel(paymentMethod)} reversal for ${invoiceNo}`;
}

async function getManualVoucherModuleState(
  db: PrismaClient | Prisma.TransactionClient,
  shopId: string,
  moduleKey: string
) {
  const row = await db.manualVoucherModuleSequence.findUnique({
    where: {
      shopId_moduleKey: {
        shopId,
        moduleKey
      }
    }
  });

  return {
    moduleKey,
    label: manualVoucherLabel(moduleKey),
    initialized: row?.initialized === true,
    nextBookNo: row?.nextBookNo ?? null,
    nextPageNo: row?.nextPageNo ?? null
  };
}

export async function reserveCreditSaleVoucherRef(
  db: PrismaClient | Prisma.TransactionClient,
  saleId: string,
  shopId: string,
  updatedById?: string
) {
  const state = await getManualVoucherModuleState(db, shopId, MANUAL_VOUCHER_MODULES.CUSTOMER_CREDIT_SALE.key);

  if (!state.initialized || !state.nextBookNo || !state.nextPageNo) {
    throw new HttpError(409, `${state.label} is not initialized. System Admin must set B# and P# first.`);
  }

  if (!isPageInBookRange(state.nextBookNo, state.nextPageNo)) {
    throw new HttpError(400, 'Configured credit sale P# does not belong to the selected B# range.');
  }

  const existingSale = await db.sale.findFirst({
    where: {
      shopId,
      manualBookNo: state.nextBookNo,
      manualPageNo: state.nextPageNo,
      id: { not: saleId }
    },
    select: { id: true }
  });

  if (existingSale) {
    throw new HttpError(409, `B# ${state.nextBookNo} and P# ${state.nextPageNo} are already used in a credit sale voucher.`);
  }

  await db.sale.update({
    where: { id: saleId },
    data: {
      manualBookNo: state.nextBookNo,
      manualPageNo: state.nextPageNo
    }
  });

  const nextPageNo = state.nextPageNo + 1;
  const nextBookNo = Math.floor((nextPageNo - 1) / 100) + 1;

  await db.manualVoucherModuleSequence.upsert({
    where: {
      shopId_moduleKey: {
        shopId,
        moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_CREDIT_SALE.key
      }
    },
    update: {
      initialized: true,
      nextBookNo,
      nextPageNo,
      updatedById: updatedById ?? null
    },
    create: {
      shopId,
      moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_CREDIT_SALE.key,
      initialized: true,
      nextBookNo,
      nextPageNo,
      updatedById: updatedById ?? null
    }
  });

  return {
    manualBookNo: state.nextBookNo,
    manualPageNo: state.nextPageNo
  };
}

async function getLatestCustomerPaymentCancellationMap(
  db: PrismaClient | Prisma.TransactionClient,
  voucherIds: string[]
) {
  if (!voucherIds.length) {
    return new Map<string, VoucherCancellationStatus>();
  }

  const requests = await db.voucherCancellationRequest.findMany({
    where: {
      voucherType: VoucherCancellationType.CUSTOMER_PAYMENT,
      voucherId: { in: voucherIds }
    },
    select: {
      voucherId: true,
      status: true,
      requestedAt: true
    },
    orderBy: [{ requestedAt: 'desc' }]
  });

  const latestMap = new Map<string, VoucherCancellationStatus>();
  for (const request of requests) {
    if (!latestMap.has(request.voucherId)) {
      latestMap.set(request.voucherId, request.status);
    }
  }

  return latestMap;
}

export async function getCreditSaleVoidCandidate(
  db: PrismaClient | Prisma.TransactionClient,
  saleId: string
) {
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    include: {
      customer: true,
      serviceJob: {
        select: {
          id: true,
          jobNo: true,
          vehicleRegistrationNo: true
        }
      },
      items: {
        include: {
          part: true
        }
      },
      payments: {
        select: {
          id: true,
          voucherNo: true,
          amount: true,
          paymentMethod: true,
          paymentDate: true
        }
      },
      returnRequests: {
        where: {
          status: SaleReturnRequestStatus.REQUESTED
        },
        select: {
          id: true,
          requestNo: true
        }
      }
    }
  });

  if (!sale) {
    throw new HttpError(404, 'Sale invoice was not found.');
  }

  if (sale.status === SaleStatus.DRAFT) {
    throw new HttpError(400, 'Draft demands cannot use credit sale void. Cancel them from the draft workflow.');
  }

  if (sale.status === SaleStatus.CANCELLED) {
    throw new HttpError(409, `Invoice ${sale.invoiceNo} is already cancelled.`);
  }

  if (!sale.manualBookNo || !sale.manualPageNo) {
    throw new HttpError(400, 'Only manual customer credit sale invoices can use the credit void workflow.');
  }

  if ((sale.returnRequests ?? []).length > 0) {
    throw new HttpError(
      409,
      `Resolve pending return approval ${(sale.returnRequests ?? [])[0]?.requestNo ?? ''} before cancelling this credit sale.`
    );
  }

  if (sale.items.some((item) => Number(item.quantityReturned ?? 0) > 0)) {
    throw new HttpError(409, 'This invoice already has returned items. Use the sale return workflow instead of credit void.');
  }

  const paymentCancellationMap = await getLatestCustomerPaymentCancellationMap(
    db,
    sale.payments.map((payment) => payment.id)
  );

  const activePaymentVouchers = sale.payments.filter(
    (payment) => paymentCancellationMap.get(payment.id) !== VoucherCancellationStatus.APPROVED
  );

  const pendingVoucherCancellation = activePaymentVouchers.find(
    (payment) => paymentCancellationMap.get(payment.id) === VoucherCancellationStatus.REQUESTED
  );

  if (pendingVoucherCancellation) {
    throw new HttpError(
      409,
      `Resolve pending voucher cancellation ${pendingVoucherCancellation.voucherNo} before requesting credit void.`
    );
  }

  return sale;
}

export async function executeCreditSaleVoidFlow(
  db: PrismaClient | Prisma.TransactionClient,
  saleId: string,
  reason: string,
  userId?: string
) {
  const sale = await getCreditSaleVoidCandidate(db, saleId);
  const netTotal = Number(sale.netTotal ?? 0);
  const paidTotal = Number(sale.paidTotal ?? 0);
  const dueTotal = Number(sale.dueTotal ?? 0);

  const paymentCancellationMap = await getLatestCustomerPaymentCancellationMap(
    db,
    sale.payments.map((payment) => payment.id)
  );

  const activePaymentVouchers = sale.payments.filter(
    (payment) => paymentCancellationMap.get(payment.id) !== VoucherCancellationStatus.APPROVED
  );

  const pendingVoucherCancellationRequest = activePaymentVouchers.find(
    (payment) => paymentCancellationMap.get(payment.id) === VoucherCancellationStatus.REQUESTED
  );

  if (pendingVoucherCancellationRequest) {
    const voucherSummary = activePaymentVouchers
      .slice(0, 3)
      .map((payment) => payment.voucherNo)
      .join(', ');
    throw new HttpError(
      409,
      `Resolve pending customer payment voucher cancellation${activePaymentVouchers.length === 1 ? '' : 's'} first${
        voucherSummary ? `: ${voucherSummary}` : ''
      }.`
    );
  }

  const activeVoucherPaymentTotal = activePaymentVouchers.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0);
  const inlineReceiptAmount = Math.max(0, paidTotal - activeVoucherPaymentTotal);

  for (const item of sale.items) {
    if (item.partId) {
      const existingStock = await db.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId: sale.shopId,
            partId: item.partId
          }
        }
      });

      if (!existingStock) {
        await db.inventoryStock.create({
          data: {
            shopId: sale.shopId,
            partId: item.partId,
            quantity: Number(item.quantity ?? 0)
          }
        });
      } else {
        await db.inventoryStock.update({
          where: {
            shopId_partId: {
              shopId: sale.shopId,
              partId: item.partId
            }
          },
          data: {
            quantity: {
              increment: Number(item.quantity ?? 0)
            }
          }
        });
      }

      await db.inventoryTransaction.create({
        data: {
          shopId: sale.shopId,
          partId: item.partId,
          txnType: InventoryTxnType.RETURN_IN,
          quantity: Number(item.quantity ?? 0),
          referenceType: 'SALE_VOID',
          referenceId: sale.id,
          notes: `Credit sale void approved for ${sale.invoiceNo}. Reason: ${reason}`,
          createdById: userId
        }
      });
    }

    await db.saleItem.update({
      where: { id: item.id },
      data: {
        quantityReturned: Number(item.quantity ?? 0)
      }
    });
  }

  await db.warranty.updateMany({
    where: {
      saleId: sale.id,
      status: { not: WarrantyStatus.VOID }
    },
    data: {
      status: WarrantyStatus.VOID,
      notes: `Voided due to credit sale cancellation of ${sale.invoiceNo}. Reason: ${reason}`
    }
  });

  if (netTotal > 0) {
    await createFinancialEntry(db, {
      shopId: sale.shopId,
      accountHeadCode: 'SALES',
      source: FinancialSource.SALE,
      sourceRefId: sale.id,
      description: `Credit sale void ${sale.invoiceNo}`,
      direction: FinancialDirection.DEBIT,
      amount: netTotal,
      createdById: userId
    });
  }

  for (const payment of activePaymentVouchers) {
    const paymentMethod = normalizeSalePaymentMethod(payment.paymentMethod) ?? 'CASH';

    await createFinancialEntry(db, {
      shopId: sale.shopId,
      accountHeadCode: getSalePaymentAccountHeadCode(paymentMethod),
      source: FinancialSource.SALE,
      sourceRefId: payment.id,
      description: `Cancellation reversal for ${payment.voucherNo} on ${sale.invoiceNo}`,
      direction: FinancialDirection.CREDIT,
      amount: Number(payment.amount ?? 0),
      createdById: userId
    });

    await db.voucherCancellationRequest.create({
      data: {
        shopId: sale.shopId,
        voucherType: VoucherCancellationType.CUSTOMER_PAYMENT,
        voucherId: payment.id,
        voucherNo: payment.voucherNo,
        voucherDate: payment.paymentDate,
        amount: payment.amount,
        summary: `Auto cancelled through approved credit sale void for ${sale.invoiceNo}`,
        reason: `Auto cancelled through credit sale void for ${sale.invoiceNo}. ${reason}`,
        status: VoucherCancellationStatus.APPROVED,
        reviewNotes: `Approved automatically as part of credit sale void for ${sale.invoiceNo}`,
        requestedById: userId,
        reviewedById: userId,
        reviewedAt: new Date()
      }
    });
  }

  if (inlineReceiptAmount > 0) {
    await createFinancialEntry(db, {
      shopId: sale.shopId,
      accountHeadCode: getSalePaymentAccountHeadCode(sale.paymentMethod),
      source: FinancialSource.SALE,
      sourceRefId: sale.id,
      description: `Sale receipt reversal for voided invoice ${sale.invoiceNo}`,
      direction: FinancialDirection.CREDIT,
      amount: inlineReceiptAmount,
      createdById: userId
    });
  }

  if (dueTotal > 0) {
    await createFinancialEntry(db, {
      shopId: sale.shopId,
      accountHeadCode: 'RECEIVABLE',
      source: FinancialSource.SALE,
      sourceRefId: sale.id,
      description: `Receivable reversal for voided invoice ${sale.invoiceNo}`,
      direction: FinancialDirection.CREDIT,
      amount: dueTotal,
      createdById: userId
    });
  }

  const voidLog = `[CREDIT VOID ${new Date().toISOString()}] ${reason}`;
  const updatedSale = await db.sale.update({
    where: { id: sale.id },
    data: {
      status: SaleStatus.CANCELLED,
      serviceJobId: sale.serviceJobId ? null : sale.serviceJobId,
      subTotal: 0,
      discountTotal: 0,
      taxTotal: 0,
      netTotal: 0,
      paidTotal: 0,
      dueTotal: 0,
      notes: sale.notes?.trim() ? `${sale.notes.trim()}\n${voidLog}` : voidLog
    },
    include: {
      customer: true,
      items: {
        include: {
          part: true
        }
      }
    }
  });

  if (sale.serviceJobId) {
    await db.serviceJob.update({
      where: { id: sale.serviceJobId },
      data: {
        saleId: null,
        status: ServiceJobStatus.WAITING_BILL,
        completedAt: null,
        closedAt: null
      }
    });
  }

  await audit(db, {
    shopId: sale.shopId,
    userId,
    action: 'VOID',
    entity: 'Sale',
    entityId: sale.id,
    details: {
      invoiceNo: sale.invoiceNo,
      manualBookNo: sale.manualBookNo,
      manualPageNo: sale.manualPageNo,
      reason
    }
  });

  return updatedSale;
}

function getEffectiveWholesalePrice(part?: { wholesalePrice?: Prisma.Decimal | null; salePrice?: Prisma.Decimal | null }) {
  const wholesalePrice = Number(part?.wholesalePrice ?? 0);
  if (wholesalePrice > 0) {
    return wholesalePrice;
  }
  return Number(part?.salePrice ?? 0);
}

function parseInvoiceSequence(invoiceNo: string): number {
  const value = invoiceNo.startsWith(`${INVOICE_PREFIX}-`) ? invoiceNo.slice(`${INVOICE_PREFIX}-`.length) : '';
  const sequence = Number.parseInt(value, 10);
  return Number.isNaN(sequence) ? 0 : sequence;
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

async function generateNextInvoiceNo(
  db: PrismaClient | Prisma.TransactionClient,
  offset: number
): Promise<string> {
  const latest = await db.sale.findFirst({
    where: { invoiceNo: { startsWith: `${INVOICE_PREFIX}-` } },
    select: { invoiceNo: true },
    orderBy: { invoiceNo: 'desc' }
  });

  const latestSequence = latest ? parseInvoiceSequence(latest.invoiceNo) : 0;
  return buildCode(INVOICE_PREFIX, latestSequence + offset);
}

export async function createSaleFlow(
  db: PrismaClient | Prisma.TransactionClient,
  input: CreateSaleInput,
  userId?: string,
  options?: CreateSaleFlowOptions
) {
  if (!input.items.length) {
    throw new HttpError(400, 'At least one sale item is required');
  }

  const skipInventoryImpact = options?.skipInventoryImpact === true;

  const mergedInputItems = new Map<
    string,
    {
      partId?: string;
      description?: string;
      quantity: number;
      unitPrice?: number;
      discount: number;
      warrantyMonths?: number;
      warrantyProvider?: string;
    }
  >();

  for (const item of input.items) {
    const normalizedDescription = item.description?.trim();
    const key = item.partId ? `PART:${item.partId}` : `DESC:${normalizedDescription?.toLowerCase() ?? ''}`;

    if (!item.partId && !normalizedDescription) {
      throw new HttpError(400, 'Description is required for non-part sale item');
    }

    const existing = mergedInputItems.get(key);
    if (!existing) {
      mergedInputItems.set(key, {
        partId: item.partId,
        description: normalizedDescription,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discount: item.discount ?? 0,
        warrantyMonths: item.warrantyMonths,
        warrantyProvider: item.warrantyProvider
      });
      continue;
    }

    if (
      existing.unitPrice !== undefined &&
      item.unitPrice !== undefined &&
      Number(existing.unitPrice) !== Number(item.unitPrice)
    ) {
      throw new HttpError(400, `Duplicate item has conflicting unit prices: ${existing.description ?? existing.partId}`);
    }

    existing.quantity += item.quantity;
    existing.discount += item.discount ?? 0;
    if (existing.unitPrice === undefined && item.unitPrice !== undefined) {
      existing.unitPrice = item.unitPrice;
    }
    existing.warrantyMonths = Math.max(existing.warrantyMonths ?? 0, item.warrantyMonths ?? 0);
    existing.warrantyProvider = item.warrantyProvider ?? existing.warrantyProvider;
    mergedInputItems.set(key, existing);
  }

  const mergedItems = Array.from(mergedInputItems.values());

  const pricingMode = input.pricingMode ?? SalePricingMode.RETAIL;

  if (pricingMode === SalePricingMode.WHOLESALE) {
    const shop = await db.shop.findUnique({
      where: { id: input.shopId },
      select: { supportsWholesalePricing: true }
    });

    if (!shop?.supportsWholesalePricing) {
      throw new HttpError(400, 'Wholesale pricing is not enabled for this shop');
    }
  }

  const partsById = new Map<
    string,
    {
      id: string;
      code: string;
      name: string;
      categoryName: string;
      salePrice: Prisma.Decimal;
      wholesalePrice: Prisma.Decimal;
      warrantyApplicable: boolean;
      warrantyMonths: number;
    }
  >();

  const partIds = mergedItems.filter((x) => x.partId).map((x) => x.partId!) as string[];
  if (partIds.length > 0) {
    const parts = await db.part.findMany({
      where: { id: { in: partIds }, shopId: input.shopId },
      include: {
        category: {
          select: {
            name: true
          }
        }
      }
    });
    for (const part of parts) {
      partsById.set(part.id, {
        id: part.id,
        code: part.code,
        name: part.name,
        categoryName: part.category.name,
        salePrice: part.salePrice,
        wholesalePrice: part.wholesalePrice,
        warrantyApplicable: part.warrantyApplicable,
        warrantyMonths: part.warrantyMonths
      });
    }

    if (parts.length !== new Set(partIds).size) {
      throw new HttpError(400, 'Invalid part selected for sale');
    }

    if (!skipInventoryImpact) {
      const stocks = await db.inventoryStock.findMany({
        where: {
          shopId: input.shopId,
          partId: { in: partIds }
        }
      });

      const stockMap = new Map(
        stocks.map((s) => [s.partId, Math.max(0, Number(s.quantity) - Number(s.reserved ?? 0))])
      );

      for (const item of mergedItems.filter((x) => x.partId)) {
        const current = stockMap.get(item.partId!);
        if (current === undefined || current < item.quantity) {
          const part = partsById.get(item.partId!);
          throw new HttpError(
            400,
            `Only ${Math.max(0, Number(current ?? 0))} qty is available right now for part ${part?.name ?? item.partId}`
          );
        }
        stockMap.set(item.partId!, current - item.quantity);
      }
    }
  }

  const normalizedItems = mergedItems.map((item) => {
    const part = item.partId ? partsById.get(item.partId) : undefined;
    const defaultUnitPrice =
      pricingMode === SalePricingMode.WHOLESALE ? getEffectiveWholesalePrice(part) : Number(part?.salePrice ?? 0);
    const unitPrice = item.unitPrice ?? defaultUnitPrice;
    const discount = item.discount ?? 0;
    const lineTotal = item.quantity * unitPrice - discount;

    return {
      partId: item.partId,
      description: item.description ?? part!.name,
      quantity: item.quantity,
      unitPrice,
      discount,
      lineTotal,
      warrantyMonths: item.warrantyMonths ?? (part?.warrantyApplicable ? part.warrantyMonths : 0),
      warrantyProvider: item.warrantyProvider
    };
  });

  const saleItemRows = normalizedItems.map(({ warrantyProvider, ...row }) => row);

  const normalizedItemWarrantyMeta = new Map<string, { months: number; provider?: string }>();
  for (const item of normalizedItems) {
    const key = item.partId ? `PART:${item.partId}` : `DESC:${item.description.toLowerCase()}`;
    normalizedItemWarrantyMeta.set(key, {
      months: item.warrantyMonths ?? 0,
      provider: item.warrantyProvider
    });
  }

  const subTotal = normalizedItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const itemDiscount = normalizedItems.reduce((sum, item) => sum + item.discount, 0);
  const discountTotal = (input.discountTotal ?? 0) + itemDiscount;
  const taxTotal = input.taxTotal ?? 0;
  const netTotal = subTotal - discountTotal + taxTotal;
  const paidTotal = input.paidTotal ?? netTotal;
  const dueTotal = netTotal - paidTotal;
  const normalizedPaymentMethod = normalizeSalePaymentMethod(input.paymentMethod);
  const effectivePaymentMethod = paidTotal > 0 ? normalizedPaymentMethod ?? 'CASH' : null;
  const saleShop = await db.shop.findUnique({
    where: { id: input.shopId },
    select: { id: true, code: true }
  });

  if (!saleShop) {
    throw new HttpError(404, 'Selected shop was not found');
  }

  if (paidTotal < 0) {
    throw new HttpError(400, 'Paid amount cannot be negative');
  }

  if (moneyGreaterThan(toMoney(paidTotal), toMoney(netTotal))) {
    throw new HttpError(400, 'Paid amount cannot be greater than net total');
  }

  if (input.paymentMethod && !normalizedPaymentMethod) {
    throw new HttpError(400, 'Invalid payment method. Use Cash, Card, or Online Transfer.');
  }

  if (saleShop.code === 'MH' && moneyGreaterThan(toMoney(dueTotal), 0)) {
    throw new HttpError(400, 'MH works as POS only. Credit or partial sales are not allowed.');
  }

  if (moneyGreaterThan(toMoney(dueTotal), 0) && !input.customerId) {
    throw new HttpError(400, 'Customer is required for credit sale');
  }

  const serviceWarrantyMeta =
    input.serviceJobId
      ? await db.serviceJob.findUnique({
          where: { id: input.serviceJobId },
          select: {
            id: true,
            shopId: true,
            vehicleChassisNo: true,
            vehicleEngineNo: true,
            vehiclePurchaseDate: true,
            vehicleModel: true
          }
        })
      : null;

  if (input.serviceJobId && (!serviceWarrantyMeta || serviceWarrantyMeta.shopId !== input.shopId)) {
    throw new HttpError(400, 'Invalid service job for sale');
  }

  let createdSale:
    | (Prisma.SaleGetPayload<{
        include: {
          customer: true;
          items: true;
        };
      }>)
    | null = null;

  for (let attempt = 0; attempt < MAX_INVOICE_RETRIES; attempt += 1) {
    const invoiceNo = await generateNextInvoiceNo(db, attempt);

    try {
      createdSale = await db.sale.create({
        data: {
          shopId: input.shopId,
          customerId: input.customerId,
          serviceJobId: input.serviceJobId,
          servicePlatformId: input.servicePlatformId,
          servicePlatformNoSnapshot: input.servicePlatformNoSnapshot,
          servicePlatformNameSnapshot: input.servicePlatformNameSnapshot,
          onlineOrderId: input.onlineOrderId,
          campaignId: input.campaignId ?? null,
          campaignNameSnapshot: input.campaignNameSnapshot ?? null,
          invoiceNo,
          saleDate: new Date(),
          status: SaleStatus.CONFIRMED,
          pricingMode,
          paymentMethod: effectivePaymentMethod,
          subTotal,
          discountTotal,
          taxTotal,
          netTotal,
          paidTotal,
          dueTotal,
          notes: input.notes,
          createdById: userId,
          items: {
            create: saleItemRows
          }
        },
        include: {
          customer: true,
          items: true
        }
      });

      if (moneyGreaterThan(toMoney(dueTotal), 0)) {
        await reserveCreditSaleVoucherRef(db, createdSale.id, input.shopId, userId);
        createdSale = await db.sale.findUniqueOrThrow({
          where: { id: createdSale.id },
          include: {
            customer: true,
            items: true
          }
        });
      }
      break;
    } catch (error) {
      if (isInvoiceNoUniqueError(error) && attempt < MAX_INVOICE_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  if (!createdSale) {
    throw new HttpError(500, 'Failed to generate invoice number. Please retry.');
  }

  if (!skipInventoryImpact) {
    for (const item of normalizedItems.filter((x) => x.partId)) {
      // Atomic check-and-decrement: only proceeds if sufficient stock still exists.
      // This eliminates the race condition between the earlier stock-availability
      // check and this update (another concurrent sale could have consumed stock
      // in between).
      const updated = await db.inventoryStock.updateMany({
        where: {
          shopId: input.shopId,
          partId: item.partId!,
          quantity: { gte: item.quantity }
        },
        data: { quantity: { decrement: item.quantity } }
      });

      if (updated.count === 0) {
        const part = partsById.get(item.partId!);
        throw new HttpError(
          409,
          `Insufficient stock for "${part?.name ?? item.partId}". Stock was updated by another transaction — please retry.`
        );
      }

      await db.inventoryTransaction.create({
        data: {
          shopId: input.shopId,
          partId: item.partId!,
          txnType: input.serviceJobId ? InventoryTxnType.SERVICE_OUT : InventoryTxnType.SALE_OUT,
          quantity: item.quantity,
          referenceType: 'SALE',
          referenceId: createdSale.id,
          notes: `Sold in invoice ${createdSale.invoiceNo}`,
          createdById: userId
        }
      });
    }

    if (input.serviceJobId) {
      const oilItems = normalizedItems.filter((item) => {
        if (!item.partId) {
          return false;
        }
        return isGenuineOilCategory(partsById.get(item.partId)?.categoryName);
      });

      if (oilItems.length > 0) {
        const scrapCategory = await ensureAutoOilScrapCategory(db, input.shopId);
        for (const item of oilItems) {
          const part = partsById.get(item.partId!);
          if (!part) {
            continue;
          }

          await db.scrapLedgerEntry.create({
            data: {
              shopId: input.shopId,
              scrapCategoryId: scrapCategory.id,
              entryType: ScrapEntryType.GENERATED,
              quantity: item.quantity,
              approximate: true,
              sourceLabel: 'Service Genuine Oil Bottle',
              notes: `Approximate old bottle count from ${createdSale.invoiceNo}`,
              modelSnapshot: serviceWarrantyMeta?.vehicleModel ?? null,
              partCodeSnapshot: part.code,
              partNameSnapshot: part.name,
              saleId: createdSale.id,
              serviceJobId: input.serviceJobId,
              partId: item.partId,
              createdById: userId
            }
          });
        }
      }
    }
  }

  for (const item of createdSale.items) {
    const key = item.partId ? `PART:${item.partId}` : `DESC:${item.description.toLowerCase()}`;
    const warrantyMeta = normalizedItemWarrantyMeta.get(key);
    const effectiveWarrantyMonths = warrantyMeta?.months ?? item.warrantyMonths ?? 0;

    if (!effectiveWarrantyMonths || effectiveWarrantyMonths <= 0 || !createdSale.customerId) {
      continue;
    }

    await db.warranty.create({
      data: {
        shopId: input.shopId,
        customerId: createdSale.customerId,
        saleId: createdSale.id,
        saleItemId: item.id,
        partId: item.partId,
        serviceJobId: input.serviceJobId,
        warrantyProvider: warrantyMeta?.provider,
        vehicleChassisNo: serviceWarrantyMeta?.vehicleChassisNo ?? undefined,
        vehicleEngineNo: serviceWarrantyMeta?.vehicleEngineNo ?? undefined,
        vehiclePurchaseDate: serviceWarrantyMeta?.vehiclePurchaseDate ?? undefined,
        startDate: createdSale.saleDate,
        endDate: dayjs(createdSale.saleDate).add(effectiveWarrantyMonths, 'month').toDate(),
        notes: `Auto warranty from sale ${createdSale.invoiceNo}`
      }
    });
  }

  await createFinancialEntry(db, {
    shopId: input.shopId,
    accountHeadCode: 'SALES',
    source: FinancialSource.SALE,
    sourceRefId: createdSale.id,
    description: `Sales invoice ${createdSale.invoiceNo}`,
    direction: FinancialDirection.CREDIT,
    amount: netTotal,
    createdById: userId
  });

  if (Number(createdSale.paidTotal) > 0) {
    await createFinancialEntry(db, {
      shopId: input.shopId,
      accountHeadCode: getSalePaymentAccountHeadCode(createdSale.paymentMethod),
      source: FinancialSource.SALE,
      sourceRefId: createdSale.id,
      description: getSaleReceiptDescription(createdSale.invoiceNo, createdSale.paymentMethod),
      direction: FinancialDirection.DEBIT,
      amount: Number(createdSale.paidTotal),
      createdById: userId
    });
  }

  if (Number(createdSale.dueTotal) > 0) {
    await createFinancialEntry(db, {
      shopId: input.shopId,
      accountHeadCode: 'RECEIVABLE',
      source: FinancialSource.SALE,
      sourceRefId: createdSale.id,
      description: `Receivable for ${createdSale.invoiceNo}`,
      direction: FinancialDirection.DEBIT,
      amount: dueTotal,
      createdById: userId
    });
  }

  await audit(db, {
    shopId: input.shopId,
    userId,
    action: 'CREATE',
    entity: 'Sale',
    entityId: createdSale.id,
    details: { invoiceNo: createdSale.invoiceNo }
  });

  return createdSale;
}
