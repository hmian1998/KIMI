import {
  BookingStatus,
  FinancialDirection,
  FinancialSource,
  InterShopRequestStatus,
  InventoryTxnType,
  SaleStatus,
  ServiceJobStatus,
  WarrantyStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Request, Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateQuery } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { calculatePurchaseSettlement } from '../../utils/purchase-settlement.js';
import { REPORT_ROLE_ACCESS, canAccessReportByRole } from './access.js';

const shopQuery = z.object({ shopId: z.string().uuid() });
const optionalUuidArrayField = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.includes(',')) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [value];
}, z.array(z.string().uuid()).optional());

const optionalShopQuery = z.object({
  shopId: z.string().uuid().optional(),
  shopIds: optionalUuidArrayField
});

const rangeQuery = z.object({
  shopId: z.string().uuid(),
  from: z.string().optional(),
  to: z.string().optional()
});

const optionalRangeQuery = z.object({
  shopId: z.string().uuid().optional(),
  shopIds: optionalUuidArrayField,
  from: z.string().optional(),
  to: z.string().optional()
});

const salesReportQuery = optionalRangeQuery.extend({
  customerId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  status: z.nativeEnum(SaleStatus).optional(),
  saleType: z.enum(['CASH', 'CREDIT']).optional()
});

const customerHistoryQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  partId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional()
});

const inventoryStockQuery = optionalShopQuery.extend({
  categoryId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  lowStockOnly: z.coerce.boolean().optional()
});

const inventoryMovementQuery = optionalRangeQuery.extend({
  categoryId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  txnType: z.nativeEnum(InventoryTxnType).optional()
});

const serviceBookingsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  status: z.nativeEnum(BookingStatus).optional()
});

const serviceJobsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  assignedToId: z.string().uuid().optional(),
  platformId: z.string().uuid().optional(),
  status: z.nativeEnum(ServiceJobStatus).optional()
});

const supplierPurchasesQuery = optionalRangeQuery.extend({
  supplierId: z.string().uuid().optional()
});

const transferQuery = optionalShopQuery.extend({
  fromShopId: z.string().uuid().optional(),
  toShopId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  status: z.nativeEnum(InterShopRequestStatus).optional()
});

const warrantyQuery = optionalShopQuery.extend({
  customerId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  status: z.nativeEnum(WarrantyStatus).optional()
});

const employeeQuery = optionalShopQuery.extend({
  employeeId: z.string().uuid().optional(),
  department: z.string().optional(),
  designation: z.string().optional(),
  isActive: z.coerce.boolean().optional()
});

const payrollQuery = optionalShopQuery.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  employeeId: z.string().uuid().optional()
});

const salesmanSaleQuery = optionalRangeQuery.extend({
  employeeId: z.string().uuid().optional()
});

const financialSummaryQuery = optionalRangeQuery.extend({
  accountHeadId: z.string().uuid().optional(),
  source: z.nativeEnum(FinancialSource).optional(),
  direction: z.nativeEnum(FinancialDirection).optional()
});

const serviceAnalyticsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  status: z.nativeEnum(ServiceJobStatus).optional()
});

type ReportRoleKey = keyof typeof REPORT_ROLE_ACCESS;

const INBOUND_TXN_TYPES: InventoryTxnType[] = [
  InventoryTxnType.PURCHASE_IN,
  InventoryTxnType.PURCHASE_RECEIVE,
  InventoryTxnType.ADJUSTMENT_IN,
  InventoryTxnType.TRANSFER_IN,
  InventoryTxnType.INITIAL_STOCK,
  InventoryTxnType.RETURN_IN
] as const;

const OUTBOUND_TXN_TYPES: InventoryTxnType[] = [
  InventoryTxnType.SALE_OUT,
  InventoryTxnType.SERVICE_OUT,
  InventoryTxnType.ADJUSTMENT_OUT,
  InventoryTxnType.TRANSFER_OUT,
  InventoryTxnType.RETURN_OUT
] as const;

const STOCK_EDIT_TXN_TYPES: InventoryTxnType[] = [InventoryTxnType.ADJUSTMENT_IN, InventoryTxnType.ADJUSTMENT_OUT, InventoryTxnType.INITIAL_STOCK] as const;

function toNumber(value: unknown): number {
  return Number(value ?? 0);
}

function resolveRange(from?: string, to?: string, mode: 'month' | 'today' = 'month') {
  if (mode === 'today') {
    return {
      fromDate: from ? new Date(from) : dayjs().startOf('day').toDate(),
      toDate: to ? new Date(to) : dayjs().endOf('day').toDate()
    };
  }

  return {
    fromDate: from ? new Date(from) : dayjs().startOf('month').toDate(),
    toDate: to ? new Date(to) : dayjs().endOf('month').toDate()
  };
}

function getInventoryDirection(txnType: InventoryTxnType): 'IN' | 'OUT' {
  return INBOUND_TXN_TYPES.includes(txnType) ? 'IN' : 'OUT';
}

function getInventorySignedDelta(txnType: InventoryTxnType, quantity: number): number {
  return getInventoryDirection(txnType) === 'IN' ? quantity : -quantity;
}

function containsTyreText(value: string | null | undefined): boolean {
  const normalized = (value ?? '').toLowerCase();
  return normalized.includes('tyre') || normalized.includes('tire');
}

function isTyrePart(part: { name?: string | null; code?: string | null; category?: { name?: string | null } | null }): boolean {
  return containsTyreText(part.name) || containsTyreText(part.code) || containsTyreText(part.category?.name);
}

function getCustomerLabel(customer: { code?: string | null; fullName?: string | null } | null | undefined): string {
  if (!customer) {
    return 'Walk-in';
  }
  if (customer.code && customer.fullName) {
    return `${customer.code} - ${customer.fullName}`;
  }
  return customer.fullName ?? customer.code ?? 'Walk-in';
}

function getUserLabel(user: { fullName?: string | null; username?: string | null } | null | undefined): string {
  if (!user) {
    return '-';
  }
  return user.fullName ?? user.username ?? '-';
}

function getPartLabel(part: { code?: string | null; name?: string | null } | null | undefined): string {
  if (!part) {
    return '-';
  }
  if (part.code && part.name) {
    return `${part.code} - ${part.name}`;
  }
  return part.name ?? part.code ?? '-';
}

function keywordMatches(value: string | null | undefined, keywords: string[]): boolean {
  const normalized = (value ?? '').toLowerCase();
  return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()));
}

function getJobEndDate(job: {
  closedAt?: Date | null;
  completedAt?: Date | null;
  inspectionDoneAt?: Date | null;
  inspectionAt?: Date | null;
  updatedAt?: Date | null;
  openedAt: Date;
}): Date {
  return job.closedAt ?? job.completedAt ?? job.inspectionDoneAt ?? job.inspectionAt ?? job.updatedAt ?? job.openedAt;
}

function getElapsedMinutes(job: {
  openedAt: Date;
  closedAt?: Date | null;
  completedAt?: Date | null;
  inspectionDoneAt?: Date | null;
  inspectionAt?: Date | null;
  updatedAt?: Date | null;
}): number {
  return Math.max(dayjs(getJobEndDate(job)).diff(dayjs(job.openedAt), 'minute'), 0);
}

async function resolveReportShopIds(req: Request, shopId?: string, shopIds?: string[]): Promise<string[]> {
  const requestedShopIds = Array.from(new Set((shopIds ?? []).filter(Boolean)));

  if (requestedShopIds.length > 0) {
    if (!req.user?.roles.includes('System Admin')) {
      if (requestedShopIds.length > 1) {
        throw new HttpError(403, 'Multi-shop reports are available only to System Admin');
      }
      requestedShopIds.forEach((id) => assertShopAccess(req, id));
    }
    return requestedShopIds;
  }

  if (shopId) {
    assertShopAccess(req, shopId);
    return [shopId];
  }

  if (!req.user?.roles.includes('System Admin')) {
    throw new HttpError(400, 'Shop is required');
  }

  const shops = await prisma.shop.findMany({ select: { id: true } });
  return shops.map((shop) => shop.id);
}

function getShopLabel(shop: { code?: string | null; name?: string | null } | null | undefined): string {
  if (!shop) {
    return '-';
  }
  if (shop.code && shop.name) {
    return `${shop.code} - ${shop.name}`;
  }
  return shop.name ?? shop.code ?? '-';
}

function isLedgerPaymentSource(source: FinancialSource): boolean {
  return source !== FinancialSource.TREASURY && source !== FinancialSource.OTHER;
}

function getPhaseMinutes(start?: Date | null, end?: Date | null): number {
  if (!start) {
    return 0;
  }
  return Math.max(dayjs(end ?? new Date()).diff(dayjs(start), 'minute'), 0);
}

function formatPlatformLabel(platformNo?: number | null, platformName?: string | null): string {
  if (!platformNo) {
    return '-';
  }
  return platformName ? `P-${String(platformNo).padStart(2, '0')} - ${platformName}` : `P-${String(platformNo).padStart(2, '0')}`;
}

function getEffectiveJobPlatformLabel(job: {
  platform?: { platformNo?: number | null; name?: string | null } | null;
  previousPlatform?: { platformNo?: number | null; name?: string | null } | null;
  sale?: { servicePlatformNoSnapshot?: number | null; servicePlatformNameSnapshot?: string | null } | null;
}): string {
  if (job.platform?.platformNo) {
    return formatPlatformLabel(job.platform.platformNo, job.platform.name);
  }
  if (job.previousPlatform?.platformNo) {
    return formatPlatformLabel(job.previousPlatform.platformNo, job.previousPlatform.name);
  }
  if (job.sale?.servicePlatformNoSnapshot) {
    return formatPlatformLabel(job.sale.servicePlatformNoSnapshot, job.sale.servicePlatformNameSnapshot);
  }
  return '-';
}

function getEffectiveSalePlatformLabel(sale: {
  servicePlatformNoSnapshot?: number | null;
  servicePlatformNameSnapshot?: string | null;
  serviceJob?: {
    platform?: { platformNo?: number | null; name?: string | null } | null;
    previousPlatform?: { platformNo?: number | null; name?: string | null } | null;
  } | null;
}): string {
  if (sale.servicePlatformNoSnapshot) {
    return formatPlatformLabel(sale.servicePlatformNoSnapshot, sale.servicePlatformNameSnapshot);
  }
  if (sale.serviceJob?.platform?.platformNo) {
    return formatPlatformLabel(sale.serviceJob.platform.platformNo, sale.serviceJob.platform.name);
  }
  if (sale.serviceJob?.previousPlatform?.platformNo) {
    return formatPlatformLabel(sale.serviceJob.previousPlatform.platformNo, sale.serviceJob.previousPlatform.name);
  }
  return '-';
}

async function loadServiceJobsForReport(params: {
  shopId: string;
  fromDate: Date;
  toDate: Date;
  customerId?: string;
  serviceTypeId?: string;
  employeeId?: string;
  status?: ServiceJobStatus;
}) {
  return prisma.serviceJob.findMany({
    where: {
      shopId: params.shopId,
      openedAt: { gte: params.fromDate, lte: params.toDate },
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.serviceTypeId ? { serviceTypeId: params.serviceTypeId } : {}),
      ...(params.employeeId ? { assignedToId: params.employeeId } : {}),
      ...(params.status ? { status: params.status } : {})
    },
    include: {
      customer: true,
      serviceType: true,
      assignedTo: true,
      platform: true,
      previousPlatform: true,
      sale: true,
      items: { include: { part: true } }
    },
    orderBy: { openedAt: 'desc' }
  });
}

async function loadServiceSalesForReport(params: {
  shopId: string;
  fromDate: Date;
  toDate: Date;
  customerId?: string;
}) {
  return prisma.sale.findMany({
    where: {
      shopId: params.shopId,
      serviceJobId: { not: null },
      saleDate: { gte: params.fromDate, lte: params.toDate },
      ...(params.customerId ? { customerId: params.customerId } : {})
    },
    include: {
      customer: true,
      serviceJob: {
        include: {
          platform: true,
          previousPlatform: true,
          assignedTo: true,
          serviceType: true
        }
      },
      items: { include: { part: true } }
    },
    orderBy: { saleDate: 'desc' }
  });
}

function assertReportRole(req: Request, reportKey: ReportRoleKey): void {
  const roles = req.user?.roles ?? [];
  if (canAccessReportByRole(roles, reportKey)) {
    return;
  }

  throw new HttpError(403, `Role access denied for ${reportKey} report`);
}

export const reportsRouter = Router();
reportsRouter.use(authRequired, requirePermission(PERMISSIONS.REPORT_VIEW));

function registerKeywordServiceLabourReport(path: string, reportKey: ReportRoleKey, keywords: string[]) {
  reportsRouter.get(
    path,
    validateQuery(serviceAnalyticsQuery),
    asyncHandler(async (req, res) => {
      assertReportRole(req, reportKey);
      const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
        shopId: string;
        from?: string;
        to?: string;
        customerId?: string;
        serviceTypeId?: string;
        employeeId?: string;
        status?: ServiceJobStatus;
      };
      assertShopAccess(req, shopId);

      const { fromDate, toDate } = resolveRange(from, to);
      const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
      const rows = jobs
        .flatMap((job) =>
          job.items
            .filter(
              (item) =>
                item.itemType === 'LABOR' &&
                (keywordMatches(item.description, keywords) || keywordMatches(job.serviceType?.name, keywords))
            )
            .map((item) => ({
              date: job.sale?.saleDate ?? job.openedAt,
              jobNo: job.jobNo,
              invoiceNo: job.sale?.invoiceNo ?? '-',
              customer: getCustomerLabel(job.customer),
              platform: getEffectiveJobPlatformLabel(job),
              technician: getUserLabel(job.assignedTo),
              description: item.description,
              qty: toNumber(item.quantity),
              amount: toNumber(item.lineTotal)
            }))
        )
        .sort((a, b) => dayjs(b.date).valueOf() - dayjs(a.date).valueOf());

      res.json({
        from: fromDate,
        to: toDate,
        jobs: new Set(rows.map((row) => row.jobNo)).size,
        totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
        totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
        rows
      });
    })
  );
}

reportsRouter.get(
  '/service-cash-profit-expense',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-cash-profit-expense');
    const { shopId, from, to, customerId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const [sales, expenses] = await Promise.all([
      loadServiceSalesForReport({ shopId, fromDate, toDate, customerId }),
      prisma.expense.findMany({
        where: { shopId, expenseDate: { gte: fromDate, lte: toDate } },
        orderBy: { expenseDate: 'asc' }
      })
    ]);

    const daily = new Map<string, { date: string; invoices: number; sales: number; paid: number; expenses: number; cashInHand: number; dailyProfit: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = daily.get(key) ?? {
        date: bucket.format('DD MMM YYYY'),
        invoices: 0,
        sales: 0,
        paid: 0,
        expenses: 0,
        cashInHand: 0,
        dailyProfit: 0,
        sortKey: bucket.valueOf()
      };
      entry.invoices += 1;
      entry.sales += toNumber(sale.netTotal);
      entry.paid += toNumber(sale.paidTotal);
      daily.set(key, entry);
    });
    expenses.forEach((expense) => {
      const bucket = dayjs(expense.expenseDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = daily.get(key) ?? {
        date: bucket.format('DD MMM YYYY'),
        invoices: 0,
        sales: 0,
        paid: 0,
        expenses: 0,
        cashInHand: 0,
        dailyProfit: 0,
        sortKey: bucket.valueOf()
      };
      entry.expenses += toNumber(expense.amount);
      daily.set(key, entry);
    });

    const rows = Array.from(daily.values())
      .map((row) => ({
        date: row.date,
        invoices: row.invoices,
        sales: row.sales,
        paid: row.paid,
        expenses: row.expenses,
        cashInHand: row.paid - row.expenses,
        dailyProfit: row.sales - row.expenses,
        sortKey: row.sortKey
      }))
      .sort((a, b) => a.sortKey - b.sortKey);

    res.json({
      from: fromDate,
      to: toDate,
      totalSales: rows.reduce((sum, row) => sum + row.sales, 0),
      totalPaid: rows.reduce((sum, row) => sum + row.paid, 0),
      totalExpense: rows.reduce((sum, row) => sum + row.expenses, 0),
      cashInHand: rows.reduce((sum, row) => sum + row.cashInHand, 0),
      dailyProfit: rows.reduce((sum, row) => sum + row.dailyProfit, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/commission-report',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'commission-report');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { technician: string; jobs: number; labourAmount: number; partsAmount: number; billedAmount: number; dueAmount: number; commissionBase: number }>();
    jobs.forEach((job) => {
      const technician = getUserLabel(job.assignedTo) || 'Unassigned';
      const entry = grouped.get(technician) ?? {
        technician,
        jobs: 0,
        labourAmount: 0,
        partsAmount: 0,
        billedAmount: 0,
        dueAmount: 0,
        commissionBase: 0
      };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.billedAmount += toNumber(job.sale?.netTotal);
      entry.dueAmount += toNumber(job.sale?.dueTotal);
      entry.commissionBase += toNumber(job.laborTotal);
      grouped.set(technician, entry);
    });

    const rows = Array.from(grouped.values()).sort((a, b) => b.commissionBase - a.commissionBase);
    res.json({
      from: fromDate,
      to: toDate,
      technicians: rows.length,
      jobs: rows.reduce((sum, row) => sum + row.jobs, 0),
      labourAmount: rows.reduce((sum, row) => sum + row.labourAmount, 0),
      billedAmount: rows.reduce((sum, row) => sum + row.billedAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/credit-outstanding-dues',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'credit-outstanding-dues');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = (await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId })).filter((sale) => toNumber(sale.dueTotal) > 0);

    const rows = sales.map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      technician: getUserLabel(sale.serviceJob?.assignedTo),
      netTotal: toNumber(sale.netTotal),
      paidTotal: toNumber(sale.paidTotal),
      dueTotal: toNumber(sale.dueTotal)
    }));

    res.json({
      from: fromDate,
      to: toDate,
      invoices: rows.length,
      totalNet: rows.reduce((sum, row) => sum + row.netTotal, 0),
      totalPaid: rows.reduce((sum, row) => sum + row.paidTotal, 0),
      totalDue: rows.reduce((sum, row) => sum + row.dueTotal, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/daily-labour-amount',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'daily-labour-amount');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { date: string; jobs: number; labourAmount: number; sortKey: number }>();
    jobs.forEach((job) => {
      const bucket = dayjs(job.openedAt).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), jobs: 0, labourAmount: 0, sortKey: bucket.valueOf() };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      grouped.set(key, entry);
    });
    const rows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: rows.reduce((sum, row) => sum + row.jobs, 0),
      labourAmount: rows.reduce((sum, row) => sum + row.labourAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/labour-over-500',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'labour-over-500');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter(
      (job) => toNumber(job.laborTotal) >= 500
    );
    const rows = jobs.map((job) => ({
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      date: job.sale?.saleDate ?? job.openedAt,
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      labourAmount: toNumber(job.laborTotal),
      partsAmount: toNumber(job.partsTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      jobs: rows.length,
      labourAmount: rows.reduce((sum, row) => sum + row.labourAmount, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.totalAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/daily-invoices-sales',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'daily-invoices-sales');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId });
    const grouped = new Map<string, { date: string; invoices: number; sales: number; paid: number; due: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), invoices: 0, sales: 0, paid: 0, due: 0, sortKey: bucket.valueOf() };
      entry.invoices += 1;
      entry.sales += toNumber(sale.netTotal);
      entry.paid += toNumber(sale.paidTotal);
      entry.due += toNumber(sale.dueTotal);
      grouped.set(key, entry);
    });
    const rows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    res.json({
      from: fromDate,
      to: toDate,
      invoices: sales.length,
      totalSales: rows.reduce((sum, row) => sum + row.sales, 0),
      totalPaid: rows.reduce((sum, row) => sum + row.paid, 0),
      totalDue: rows.reduce((sum, row) => sum + row.due, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/discount-report',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'discount-report');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = (await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId })).filter(
      (sale) => toNumber(sale.discountTotal) > 0
    );
    const rows = sales.map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      subTotal: toNumber(sale.subTotal),
      discountTotal: toNumber(sale.discountTotal),
      netTotal: toNumber(sale.netTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      invoices: rows.length,
      discountTotal: rows.reduce((sum, row) => sum + row.discountTotal, 0),
      totalNet: rows.reduce((sum, row) => sum + row.netTotal, 0),
      rows
    });
  })
);

registerKeywordServiceLabourReport('/bike-wash-report', 'bike-wash-report', ['bike wash', 'wash']);
registerKeywordServiceLabourReport('/electrician-labour', 'electrician-labour', ['electrician', 'electric']);
registerKeywordServiceLabourReport('/machining-amount', 'machining-amount', ['machining', 'machine']);
registerKeywordServiceLabourReport('/seat-poshish', 'seat-poshish', ['seat poshish', 'seat']);
registerKeywordServiceLabourReport('/wheel-balancing-report', 'wheel-balancing-report', ['wheel balancing']);
registerKeywordServiceLabourReport('/wheel-balancing-new', 'wheel-balancing-new', ['wheel balancing new', 'balancing new']);
registerKeywordServiceLabourReport('/computer-fee', 'computer-fee', ['computer fee']);

reportsRouter.get(
  '/liftwise-report-details',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-report-details');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const rows = jobs.map((job) => ({
      platform: getEffectiveJobPlatformLabel(job),
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      customer: getCustomerLabel(job.customer),
      technician: getUserLabel(job.assignedTo),
      openedAt: job.openedAt,
      endedAt: getJobEndDate(job),
      timeMinutes: getElapsedMinutes(job),
      labourAmount: toNumber(job.laborTotal),
      partsAmount: toNumber(job.partsTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      jobs: rows.length,
      totalAmount: rows.reduce((sum, row) => sum + row.totalAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/liftwise-totals',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-totals');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const grouped = new Map<string, { platform: string; jobs: number; labourAmount: number; partsAmount: number; totalAmount: number; avgMinutes: number }>();
    jobs.forEach((job) => {
      const platform = getEffectiveJobPlatformLabel(job);
      const entry = grouped.get(platform) ?? { platform, jobs: 0, labourAmount: 0, partsAmount: 0, totalAmount: 0, avgMinutes: 0 };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.totalAmount += toNumber(job.grandTotal);
      entry.avgMinutes += getElapsedMinutes(job);
      grouped.set(platform, entry);
    });
    const rows = Array.from(grouped.values())
      .map((row) => ({ ...row, avgMinutes: row.jobs ? Number((row.avgMinutes / row.jobs).toFixed(2)) : 0 }))
      .sort((a, b) => a.platform.localeCompare(b.platform));
    res.json({
      from: fromDate,
      to: toDate,
      platforms: rows.length,
      jobs: rows.reduce((sum, row) => sum + row.jobs, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.totalAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/liftwise-percentage',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-percentage');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const totalJobs = jobs.length;
    const totalRevenue = jobs.reduce((sum, job) => sum + toNumber(job.grandTotal), 0);
    const grouped = new Map<string, { platform: string; jobs: number; revenue: number }>();
    jobs.forEach((job) => {
      const platform = getEffectiveJobPlatformLabel(job);
      const entry = grouped.get(platform) ?? { platform, jobs: 0, revenue: 0 };
      entry.jobs += 1;
      entry.revenue += toNumber(job.grandTotal);
      grouped.set(platform, entry);
    });
    const rows = Array.from(grouped.values())
      .map((row) => ({
        ...row,
        jobsPct: totalJobs > 0 ? Number(((row.jobs / totalJobs) * 100).toFixed(2)) : 0,
        revenuePct: totalRevenue > 0 ? Number(((row.revenue / totalRevenue) * 100).toFixed(2)) : 0
      }))
      .sort((a, b) => a.platform.localeCompare(b.platform));
    res.json({ from: fromDate, to: toDate, jobs: totalJobs, totalRevenue, rows });
  })
);

reportsRouter.get(
  '/liftwise-targets',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-targets');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const [jobs, activePlatforms] = await Promise.all([
      loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status }),
      prisma.servicePlatform.findMany({ where: { shopId, isActive: true }, orderBy: { platformNo: 'asc' } })
    ]);
    const jobsByPlatform = new Map<string, number>();
    jobs.forEach((job) => {
      const key = getEffectiveJobPlatformLabel(job);
      if (key === '-') {
        return;
      }
      jobsByPlatform.set(key, (jobsByPlatform.get(key) ?? 0) + 1);
    });
    const targetJobs = activePlatforms.length > 0 ? jobs.length / activePlatforms.length : 0;
    const rows = activePlatforms.map((platform) => {
      const platformCode = `P-${String(platform.platformNo).padStart(2, '0')}`;
      const actualJobs = jobsByPlatform.get(platformCode) ?? 0;
      return {
        platform: platformCode,
        actualJobs,
        targetJobs: Number(targetJobs.toFixed(2)),
        achievementPct: targetJobs > 0 ? Number(((actualJobs / targetJobs) * 100).toFixed(2)) : 0
      };
    });
    res.json({ from: fromDate, to: toDate, totalJobs: jobs.length, activePlatforms: activePlatforms.length, rows });
  })
);

reportsRouter.get(
  '/customers-data-bank',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'customers-data-bank');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      include: { customer: true, sale: true },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { customer: string; phone: string; visits: number; firstVisit: Date; lastVisit: Date; totalSpend: number }>();
    jobs.forEach((job) => {
      const key = job.customerId;
      const entry = grouped.get(key) ?? {
        customer: getCustomerLabel(job.customer),
        phone: job.customer.phone ?? '-',
        visits: 0,
        firstVisit: job.openedAt,
        lastVisit: job.openedAt,
        totalSpend: 0
      };
      entry.visits += 1;
      entry.firstVisit = dayjs(job.openedAt).isBefore(dayjs(entry.firstVisit)) ? job.openedAt : entry.firstVisit;
      entry.lastVisit = dayjs(job.openedAt).isAfter(dayjs(entry.lastVisit)) ? job.openedAt : entry.lastVisit;
      entry.totalSpend += toNumber(job.sale?.netTotal);
      grouped.set(key, entry);
    });
    const rows = Array.from(grouped.values()).sort((a, b) => b.visits - a.visits);
    res.json({
      from: fromDate,
      to: toDate,
      customers: rows.length,
      visits: rows.reduce((sum, row) => sum + row.visits, 0),
      totalSpend: rows.reduce((sum, row) => sum + row.totalSpend, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/service-parts-sale-report',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale-report');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId });
    const rows = sales
      .flatMap((sale) =>
        sale.items
          .filter((item) => !!item.partId)
          .map((item) => ({
            invoiceNo: sale.invoiceNo,
            date: sale.saleDate,
            jobNo: sale.serviceJob?.jobNo ?? '-',
            customer: getCustomerLabel(sale.customer),
            platform: getEffectiveSalePlatformLabel(sale),
            part: getPartLabel(item.part),
            qty: item.quantity,
            unitPrice: toNumber(item.unitPrice),
            amount: toNumber(item.lineTotal)
          }))
      )
      .sort((a, b) => dayjs(b.date).valueOf() - dayjs(a.date).valueOf());
    res.json({
      from: fromDate,
      to: toDate,
      invoices: new Set(rows.map((row) => row.invoiceNo)).size,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/service-parts-sale-liftwise',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale-liftwise');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId });
    const grouped = new Map<string, { platform: string; invoices: number; qty: number; amount: number }>();
    sales.forEach((sale) => {
      const platformLabel = getEffectiveSalePlatformLabel(sale);
      const platform = platformLabel === '-' ? 'Unassigned' : platformLabel;
      const partItems = sale.items.filter((item) => !!item.partId);
      const entry = grouped.get(platform) ?? { platform, invoices: 0, qty: 0, amount: 0 };
      entry.invoices += 1;
      entry.qty += partItems.reduce((sum, item) => sum + item.quantity, 0);
      entry.amount += partItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0);
      grouped.set(platform, entry);
    });
    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({ from: fromDate, to: toDate, totalQty: rows.reduce((sum, row) => sum + row.qty, 0), totalAmount: rows.reduce((sum, row) => sum + row.amount, 0), rows });
  })
);

reportsRouter.get(
  '/service-parts-sale',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId });
    const grouped = new Map<string, { part: string; invoices: number; qty: number; amount: number }>();
    sales.forEach((sale) => {
      const seenParts = new Set<string>();
      sale.items.filter((item) => !!item.partId).forEach((item) => {
        const part = getPartLabel(item.part);
        const entry = grouped.get(part) ?? { part, invoices: 0, qty: 0, amount: 0 };
        entry.qty += item.quantity;
        entry.amount += toNumber(item.lineTotal);
        if (!seenParts.has(part)) {
          entry.invoices += 1;
          seenParts.add(part);
        }
        grouped.set(part, entry);
      });
    });
    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({ from: fromDate, to: toDate, totalQty: rows.reduce((sum, row) => sum + row.qty, 0), totalAmount: rows.reduce((sum, row) => sum + row.amount, 0), rows });
  })
);

reportsRouter.get(
  '/returns-report',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'returns-report');
    const { shopId, from, to, customerId } = req.query as { shopId: string; from?: string; to?: string; customerId?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = (await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId })).filter(
      (sale) => sale.status === SaleStatus.CANCELLED || String(sale.notes ?? '').includes('[RETURNED')
    );
    const rows = sales.map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      amount: toNumber(sale.netTotal),
      notes: sale.notes ?? 'Returned'
    }));
    res.json({ from: fromDate, to: toDate, invoices: rows.length, totalAmount: rows.reduce((sum, row) => sum + row.amount, 0), rows });
  })
);

reportsRouter.get(
  '/time-consumed',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'time-consumed');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const rows = jobs.map((job) => ({
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      openedAt: job.openedAt,
      endedAt: getJobEndDate(job),
      timeMinutes: getElapsedMinutes(job),
      labourAmount: toNumber(job.laborTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      jobs: rows.length,
      totalMinutes: rows.reduce((sum, row) => sum + row.timeMinutes, 0),
      avgMinutes: rows.length ? Number((rows.reduce((sum, row) => sum + row.timeMinutes, 0) / rows.length).toFixed(2)) : 0,
      rows
    });
  })
);

reportsRouter.get(
  '/multiple-visits',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'multiple-visits');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      include: { customer: true },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { customer: string; vehicleRegistrationNo: string; visits: number; firstVisit: Date; lastVisit: Date }>();
    jobs.forEach((job) => {
      const key = `${job.customerId}:${job.vehicleChassisNo ?? job.vehicleEngineNo ?? job.vehicleRegistrationNo ?? 'NO-VEHICLE'}`;
      const entry = grouped.get(key) ?? {
        customer: getCustomerLabel(job.customer),
        vehicleRegistrationNo: job.vehicleRegistrationNo ?? '-',
        visits: 0,
        firstVisit: job.openedAt,
        lastVisit: job.openedAt
      };
      entry.visits += 1;
      entry.firstVisit = dayjs(job.openedAt).isBefore(dayjs(entry.firstVisit)) ? job.openedAt : entry.firstVisit;
      entry.lastVisit = dayjs(job.openedAt).isAfter(dayjs(entry.lastVisit)) ? job.openedAt : entry.lastVisit;
      grouped.set(key, entry);
    });
    const rows = Array.from(grouped.values()).filter((row) => row.visits > 1).sort((a, b) => b.visits - a.visits);
    res.json({ from: fromDate, to: toDate, customers: rows.length, visits: rows.reduce((sum, row) => sum + row.visits, 0), rows });
  })
);

reportsRouter.get(
  '/average-bikes',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'average-bikes');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { date: string; bikes: number; sortKey: number }>();
    jobs.forEach((job) => {
      const bucket = dayjs(job.openedAt).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), bikes: 0, sortKey: bucket.valueOf() };
      entry.bikes += 1;
      grouped.set(key, entry);
    });
    const rows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    res.json({
      from: fromDate,
      to: toDate,
      totalBikes: jobs.length,
      days: rows.length,
      averageBikes: rows.length ? Number((jobs.length / rows.length).toFixed(2)) : 0,
      rows
    });
  })
);

reportsRouter.get(
  '/old-new-customers',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'old-new-customers');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const [rangeJobs, allJobs] = await Promise.all([
      prisma.serviceJob.findMany({ where: { shopId, openedAt: { gte: fromDate, lte: toDate } }, include: { customer: true }, orderBy: { openedAt: 'asc' } }),
      prisma.serviceJob.findMany({ where: { shopId }, select: { customerId: true, openedAt: true } })
    ]);
    const firstVisitMap = new Map<string, Date>();
    allJobs.forEach((job) => {
      const existing = firstVisitMap.get(job.customerId);
      if (!existing || dayjs(job.openedAt).isBefore(dayjs(existing))) {
        firstVisitMap.set(job.customerId, job.openedAt);
      }
    });
    const seen = new Set<string>();
    const rows = rangeJobs
      .filter((job) => {
        if (seen.has(job.customerId)) {
          return false;
        }
        seen.add(job.customerId);
        return true;
      })
      .map((job) => {
        const firstVisit = firstVisitMap.get(job.customerId) ?? job.openedAt;
        const firstVisitDay = dayjs(firstVisit);
        const customerType =
          !firstVisitDay.isBefore(dayjs(fromDate)) && !firstVisitDay.isAfter(dayjs(toDate)) ? 'NEW' : 'OLD';
        return {
          customer: getCustomerLabel(job.customer),
          firstVisit,
          currentVisit: job.openedAt,
          customerType
        };
      });
    res.json({
      from: fromDate,
      to: toDate,
      newCustomers: rows.filter((row) => row.customerType === 'NEW').length,
      oldCustomers: rows.filter((row) => row.customerType === 'OLD').length,
      rows
    });
  })
);

reportsRouter.get(
  '/leftout-customers',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'leftout-customers');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: {
        shopId,
        openedAt: { gte: fromDate, lte: toDate },
        saleId: null,
        status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS, ServiceJobStatus.INSPECTION, ServiceJobStatus.WAITING_BILL, ServiceJobStatus.COMPLETED] }
      },
      include: { customer: true, assignedTo: true, platform: true, previousPlatform: true, sale: true },
      orderBy: { openedAt: 'asc' }
    });
    const rows = jobs.map((job) => ({
      jobNo: job.jobNo,
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      status: job.status,
      openedAt: job.openedAt,
      waitingMinutes: getElapsedMinutes(job),
      totalAmount: toNumber(job.grandTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      jobs: rows.length,
      totalAmount: rows.reduce((sum, row) => sum + row.totalAmount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/incentive-calculation',
  validateQuery(serviceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'incentive-calculation');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      employeeId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { technician: string; jobs: number; labourAmount: number; partsAmount: number; billedAmount: number; averageBill: number; incentiveBase: number }>();
    jobs.forEach((job) => {
      const technician = getUserLabel(job.assignedTo) || 'Unassigned';
      const entry = grouped.get(technician) ?? {
        technician,
        jobs: 0,
        labourAmount: 0,
        partsAmount: 0,
        billedAmount: 0,
        averageBill: 0,
        incentiveBase: 0
      };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.billedAmount += toNumber(job.sale?.netTotal);
      entry.incentiveBase += toNumber(job.sale?.netTotal);
      grouped.set(technician, entry);
    });
    const rows = Array.from(grouped.values())
      .map((row) => ({ ...row, averageBill: row.jobs ? Number((row.billedAmount / row.jobs).toFixed(2)) : 0 }))
      .sort((a, b) => b.incentiveBase - a.incentiveBase);
    res.json({ from: fromDate, to: toDate, technicians: rows.length, billedAmount: rows.reduce((sum, row) => sum + row.billedAmount, 0), rows });
  })
);

reportsRouter.get(
  '/today-in-out',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'today-in-out');
    const { shopId, from, to, partId, categoryId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to, 'today');
    const [stocks, periodTransactions, laterTransactions] = await Promise.all([
      prisma.inventoryStock.findMany({
        where: {
          shopId,
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        include: {
          part: true
        },
        orderBy: [{ part: { code: 'asc' } }]
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          shopId,
          createdAt: { gte: fromDate, lte: toDate },
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        include: { part: true },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          shopId,
          createdAt: { gt: toDate },
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        select: {
          partId: true,
          txnType: true,
          quantity: true
        }
      })
    ]);

    const partMap = new Map<
      string,
      {
        code: string;
        name: string;
        model: string;
        shelf: string;
        currentQty: number;
      }
    >();

    stocks.forEach((stock) => {
      partMap.set(stock.partId, {
        code: stock.part.code,
        name: stock.part.name,
        model: stock.part.applicableModels.length ? stock.part.applicableModels.join(', ') : 'All Models',
        shelf: stock.shelf ?? '',
        currentQty: stock.quantity
      });
    });

    periodTransactions.forEach((transaction) => {
      if (!partMap.has(transaction.partId)) {
        partMap.set(transaction.partId, {
          code: transaction.part?.code ?? '-',
          name: transaction.part?.name ?? '-',
          model: transaction.part?.applicableModels?.length ? transaction.part.applicableModels.join(', ') : 'All Models',
          shelf: '',
          currentQty: 0
        });
      }
    });

    const periodByPart = new Map<string, { inQty: number; outQty: number }>();
    periodTransactions.forEach((transaction) => {
      const current = periodByPart.get(transaction.partId) ?? { inQty: 0, outQty: 0 };
      if (getInventoryDirection(transaction.txnType) === 'IN') {
        current.inQty += transaction.quantity;
      } else {
        current.outQty += transaction.quantity;
      }
      periodByPart.set(transaction.partId, current);
    });

    const laterDeltaByPart = new Map<string, number>();
    laterTransactions.forEach((transaction) => {
      laterDeltaByPart.set(
        transaction.partId,
        (laterDeltaByPart.get(transaction.partId) ?? 0) + getInventorySignedDelta(transaction.txnType, transaction.quantity)
      );
    });

    const mappedRows = Array.from(partMap.entries())
      .map(([currentPartId, info]) => {
        const period = periodByPart.get(currentPartId) ?? { inQty: 0, outQty: 0 };
        const laterDelta = laterDeltaByPart.get(currentPartId) ?? 0;
        const closingQty = info.currentQty - laterDelta;
        const openingQty = closingQty - period.inQty + period.outQty;

        return {
          partCode: info.code,
          partName: info.name,
          model: info.model,
          openingQty,
          inQty: period.inQty,
          outQty: period.outQty,
          closingQty,
          physicalQty: '',
          difference: '',
          shelf: info.shelf
        };
      })
      .filter((row) => (partId ? true : row.inQty > 0 || row.outQty > 0))
      .sort((a, b) => a.partCode.localeCompare(b.partCode));

    const totalInQty = mappedRows.reduce((sum, row) => sum + row.inQty, 0);
    const totalOutQty = mappedRows.reduce((sum, row) => sum + row.outQty, 0);

    res.json({
      from: fromDate,
      to: toDate,
      totalOpeningQty: mappedRows.reduce((sum, row) => sum + row.openingQty, 0),
      totalInQty,
      totalOutQty,
      totalClosingQty: mappedRows.reduce((sum, row) => sum + row.closingQty, 0),
      netQty: totalInQty - totalOutQty,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/incoming-items',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'incoming-items');
    const { shopId, from, to, partId, categoryId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.inventoryTransaction.findMany({
      where: {
        shopId,
        createdAt: { gte: fromDate, lte: toDate },
        txnType: { in: [...INBOUND_TXN_TYPES] },
        ...(partId ? { partId } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      include: { part: true, createdBy: true },
      orderBy: { createdAt: 'desc' }
    });

    res.json({
      from: fromDate,
      to: toDate,
      entryCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.quantity, 0),
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/outgoing-items',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'outgoing-items');
    const { shopId, from, to, partId, categoryId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.inventoryTransaction.findMany({
      where: {
        shopId,
        createdAt: { gte: fromDate, lte: toDate },
        txnType: { in: [...OUTBOUND_TXN_TYPES] },
        ...(partId ? { partId } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      include: { part: true, createdBy: true },
      orderBy: { createdAt: 'desc' }
    });

    res.json({
      from: fromDate,
      to: toDate,
      entryCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.quantity, 0),
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/sale-invoices',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sale-invoices');
    const { shopId, from, to, customerId, partId, categoryId, status, saleType } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      saleType?: 'CASH' | 'CREDIT';
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
        ...(saleType === 'CASH'
          ? { dueTotal: { lte: 0 } }
          : saleType === 'CREDIT'
            ? { dueTotal: { gt: 0 } }
            : {}),
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: {
        customer: true,
        createdBy: true,
        items: { include: { part: true } }
      },
      orderBy: { saleDate: 'desc' }
    });

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: rows.length,
      totalNet: rows.reduce((sum, row) => sum + toNumber(row.netTotal), 0),
      totalPaid: rows.reduce((sum, row) => sum + toNumber(row.paidTotal), 0),
      totalDue: rows.reduce((sum, row) => sum + toNumber(row.dueTotal), 0),
      rows: rows.map((row) => ({
        invoiceNo: row.invoiceNo,
        saleDate: row.saleDate,
        status: row.status,
        subCategory: toNumber(row.dueTotal) > 0 ? 'Credit Sale' : 'Cash Sale',
        customer: getCustomerLabel(row.customer),
        items: row.items.length,
        subTotal: toNumber(row.subTotal),
        discountTotal: toNumber(row.discountTotal),
        taxTotal: toNumber(row.taxTotal),
        netTotal: toNumber(row.netTotal),
        paidTotal: toNumber(row.paidTotal),
        dueTotal: toNumber(row.dueTotal),
        createdBy: getUserLabel(row.createdBy),
        notes: row.notes
      }))
    });
  })
);

reportsRouter.get(
  '/stock-edit-report',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'stock-edit-report');
    const { shopId, from, to, partId, categoryId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.inventoryTransaction.findMany({
      where: {
        shopId,
        createdAt: { gte: fromDate, lte: toDate },
        txnType: { in: [...STOCK_EDIT_TXN_TYPES] },
        ...(partId ? { partId } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      include: { part: true, createdBy: true },
      orderBy: { createdAt: 'desc' }
    });

    res.json({
      from: fromDate,
      to: toDate,
      entryCount: rows.length,
      increaseQty: rows
        .filter((row) => row.txnType === InventoryTxnType.ADJUSTMENT_IN || row.txnType === InventoryTxnType.INITIAL_STOCK)
        .reduce((sum, row) => sum + row.quantity, 0),
      decreaseQty: rows.filter((row) => row.txnType === InventoryTxnType.ADJUSTMENT_OUT).reduce((sum, row) => sum + row.quantity, 0),
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/purchase-invoices',
  validateQuery(supplierPurchasesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'purchase-invoices');
    const { shopId, from, to, supplierId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      supplierId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.purchaseOrder.findMany({
      where: {
        shopId,
        orderDate: { gte: fromDate, lte: toDate },
        ...(supplierId ? { supplierId } : {})
      },
      include: {
        supplier: true,
        createdBy: true,
        submittedBy: true,
        items: { include: { part: true } },
        deliveries: { orderBy: { receivedAt: 'desc' } }
      },
      orderBy: { orderDate: 'desc' }
    });

    const mappedRows = rows.map((row) => {
      const orderedQty = row.items.reduce((sum, item) => sum + item.quantity, 0);
      const receivedQty = row.items.reduce((sum, item) => sum + item.receivedQty, 0);
      const returnedQty = row.items.reduce((sum, item) => sum + Number(item.returnedQty ?? 0), 0);
      const settlement = calculatePurchaseSettlement(row.totalAmount, row.returnedAmount, row.prepaymentAmount);
      return {
        orderNo: row.orderNo,
        orderDate: row.orderDate,
        status: row.status,
        supplier: row.supplier.name,
        ahlOrderNo: row.ahlOrderNo,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        totalAmount: settlement.totalAmount,
        returnedAmount: settlement.returnedAmount,
        netAmount: settlement.netAmount,
        prepaymentAmount: settlement.paidAmount,
        supplierCreditAmount: settlement.supplierCreditAmount,
        orderedQty,
        receivedQty,
        returnedQty,
        pendingQty: orderedQty - receivedQty,
        deliveries: row.deliveries.length,
        lastDo: row.deliveries[0]?.doNo ?? '-',
        createdBy: getUserLabel(row.createdBy),
        submittedBy: getUserLabel(row.submittedBy),
        notes: row.notes
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      orderCount: mappedRows.length,
      totalAmount: mappedRows.reduce((sum, row) => sum + row.totalAmount, 0),
      totalReturnedAmount: mappedRows.reduce((sum, row) => sum + row.returnedAmount, 0),
      totalNetAmount: mappedRows.reduce((sum, row) => sum + row.netAmount, 0),
      totalPrepayment: mappedRows.reduce((sum, row) => sum + row.prepaymentAmount, 0),
      totalSupplierCredit: mappedRows.reduce((sum, row) => sum + row.supplierCreditAmount, 0),
      totalPendingQty: mappedRows.reduce((sum, row) => sum + row.pendingQty, 0),
      totalReturnedQty: mappedRows.reduce((sum, row) => sum + row.returnedQty, 0),
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/store-warranties',
  validateQuery(warrantyQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'store-warranties');
    const { shopId, customerId, partId, status } = req.query as {
      shopId: string;
      customerId?: string;
      partId?: string;
      status?: WarrantyStatus;
    };
    assertShopAccess(req, shopId);

    const rows = await prisma.warranty.findMany({
      where: {
        shopId,
        ...(customerId ? { customerId } : {}),
        ...(partId ? { partId } : {}),
        ...(status ? { status } : {})
      },
      include: {
        customer: { select: { code: true, fullName: true } },
        part: { select: { code: true, name: true } },
        sale: { select: { invoiceNo: true } },
        serviceJob: { select: { jobNo: true } },
        claims: { select: { id: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json({
      totalWarranties: rows.length,
      totalClaims: rows.reduce((sum, row) => sum + row.claims.length, 0),
      active: rows.filter((row) => row.status === WarrantyStatus.ACTIVE).length,
      expired: rows.filter((row) => row.status === WarrantyStatus.EXPIRED).length,
      rows: rows.map((row) => ({
        customer: getCustomerLabel(row.customer),
        part: getPartLabel(row.part),
        invoiceNo: row.sale?.invoiceNo ?? '-',
        jobNo: row.serviceJob?.jobNo ?? '-',
        warrantyProvider: row.warrantyProvider ?? '-',
        vehicleChassisNo: row.vehicleChassisNo ?? '-',
        vehicleEngineNo: row.vehicleEngineNo ?? '-',
        startDate: row.startDate,
        endDate: row.endDate,
        status: row.status,
        claims: row.claims.length,
        notes: row.notes
      }))
    });
  })
);

reportsRouter.get(
  '/sales-profit',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales-profit');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: {
        shop: true,
        customer: true,
        items: { include: { part: true } }
      },
      orderBy: [{ saleDate: 'desc' }, { shop: { code: 'asc' } }]
    });

    const mappedRows = rows.map((row) => {
      const cogs = row.items.reduce((sum, item) => sum + toNumber(item.part?.purchasePrice) * item.quantity, 0);
      const netTotal = toNumber(row.netTotal);
      const grossProfit = netTotal - cogs;
      const marginPct = netTotal > 0 ? (grossProfit / netTotal) * 100 : 0;
      return {
        shop: getShopLabel(row.shop),
        invoiceNo: row.invoiceNo,
        saleDate: row.saleDate,
        customer: getCustomerLabel(row.customer),
        items: row.items.length,
        revenue: netTotal,
        costOfGoodsSold: cogs,
        grossProfit,
        marginPct: Number(marginPct.toFixed(2))
      };
    });

    const totalRevenue = mappedRows.reduce((sum, row) => sum + row.revenue, 0);
    const totalCogs = mappedRows.reduce((sum, row) => sum + row.costOfGoodsSold, 0);
    const totalProfit = mappedRows.reduce((sum, row) => sum + row.grossProfit, 0);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: mappedRows.length,
      totalRevenue,
      totalCogs,
      grossProfit: totalProfit,
      marginPct: totalRevenue > 0 ? Number(((totalProfit / totalRevenue) * 100).toFixed(2)) : 0,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/cash-ledger',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'cash-ledger');
    const { shopId, shopIds, from, to, accountHeadId, source, direction } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.financialTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        transactionDate: { gte: fromDate, lte: toDate },
        ...(accountHeadId ? { accountHeadId } : {}),
        ...(source ? { source } : {}),
        ...(direction ? { direction } : {}),
        ...(accountHeadId
          ? {}
          : {
              accountHead: {
                OR: [{ name: { contains: 'cash', mode: 'insensitive' } }, { code: { contains: 'cash', mode: 'insensitive' } }, { type: { contains: 'cash', mode: 'insensitive' } }]
              }
            })
      },
      include: { shop: true, accountHead: true, createdBy: true },
      orderBy: [{ shop: { code: 'asc' } }, { transactionDate: 'asc' }, { createdAt: 'asc' }]
    });

    const runningBalanceByShop = new Map<string, number>();
    const mappedRows = rows.map((row) => {
      const amount = toNumber(row.amount);
      const debit = row.direction === FinancialDirection.DEBIT ? amount : 0;
      const credit = row.direction === FinancialDirection.CREDIT ? amount : 0;
      const nextRunningBalance = (runningBalanceByShop.get(row.shopId) ?? 0) + debit - credit;
      runningBalanceByShop.set(row.shopId, nextRunningBalance);
      return {
        shop: getShopLabel(row.shop),
        transactionNo: row.transactionNo,
        transactionDate: row.transactionDate,
        accountHead: `${row.accountHead.code} - ${row.accountHead.name}`,
        source: row.source,
        description: row.description,
        debit,
        credit,
        balance: nextRunningBalance,
        createdBy: getUserLabel(row.createdBy)
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit: mappedRows.reduce((sum, row) => sum + row.debit, 0),
      totalCredit: mappedRows.reduce((sum, row) => sum + row.credit, 0),
      closingBalance: Array.from(runningBalanceByShop.values()).reduce((sum, value) => sum + value, 0),
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/sales-ledger',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales-ledger');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const rows = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: { shop: true, customer: true, createdBy: true, items: true },
      orderBy: [{ shop: { code: 'asc' } }, { saleDate: 'asc' }]
    });

    const runningDueByShop = new Map<string, number>();
    const mappedRows = rows.map((row) => {
      const netTotal = toNumber(row.netTotal);
      const paidTotal = toNumber(row.paidTotal);
      const dueTotal = toNumber(row.dueTotal);
      const nextRunningDue = (runningDueByShop.get(row.shopId) ?? 0) + dueTotal;
      runningDueByShop.set(row.shopId, nextRunningDue);
      return {
        shop: getShopLabel(row.shop),
        invoiceNo: row.invoiceNo,
        saleDate: row.saleDate,
        customer: getCustomerLabel(row.customer),
        items: row.items.length,
        netTotal,
        paidTotal,
        dueTotal,
        runningDue: nextRunningDue,
        createdBy: getUserLabel(row.createdBy)
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: mappedRows.length,
      totalNet: mappedRows.reduce((sum, row) => sum + row.netTotal, 0),
      totalPaid: mappedRows.reduce((sum, row) => sum + row.paidTotal, 0),
      totalDue: mappedRows.reduce((sum, row) => sum + row.dueTotal, 0),
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/ledger-summary',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'ledger-summary');
    const { shopId, shopIds, from, to, accountHeadId, source, direction } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const txns = await prisma.financialTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        transactionDate: { gte: fromDate, lte: toDate },
        ...(accountHeadId ? { accountHeadId } : {}),
        ...(source ? { source } : {}),
        ...(direction ? { direction } : {})
      },
      include: { shop: true, accountHead: true }
    });

    const groupedMap = new Map<string, { shop: string; accountHead: string; type: string; debitTotal: number; creditTotal: number; entries: number }>();
    txns.forEach((txn) => {
      const key = `${txn.shopId}:${txn.accountHeadId}`;
      const entry = groupedMap.get(key) ?? {
        shop: getShopLabel(txn.shop),
        accountHead: `${txn.accountHead.code} - ${txn.accountHead.name}`,
        type: txn.accountHead.type,
        debitTotal: 0,
        creditTotal: 0,
        entries: 0
      };
      if (txn.direction === FinancialDirection.DEBIT) {
        entry.debitTotal += toNumber(txn.amount);
      } else {
        entry.creditTotal += toNumber(txn.amount);
      }
      entry.entries += 1;
      groupedMap.set(key, entry);
    });

    const rows = Array.from(groupedMap.values()).map((row) => ({
      ...row,
      netBalance: row.creditTotal - row.debitTotal
    }));

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit: rows.reduce((sum, row) => sum + row.debitTotal, 0),
      totalCredit: rows.reduce((sum, row) => sum + row.creditTotal, 0),
      netBalance: rows.reduce((sum, row) => sum + row.netBalance, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/ledger-summary-last-payment',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'ledger-summary-last-payment');
    const { shopId, shopIds, from, to, accountHeadId, source, direction } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const txns = await prisma.financialTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        transactionDate: { gte: fromDate, lte: toDate },
        ...(accountHeadId ? { accountHeadId } : {}),
        ...(source ? { source } : {}),
        ...(direction ? { direction } : {})
      },
      include: { shop: true, accountHead: true },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }, { shop: { code: 'asc' } }]
    });

    const groupedMap = new Map<
      string,
      {
        shop: string;
        accountHead: string;
        type: string;
        debitTotal: number;
        creditTotal: number;
        entries: number;
        lastPaymentDate: Date | null;
        lastPaymentAmount: number;
      }
    >();

    txns.forEach((txn) => {
      const key = `${txn.shopId}:${txn.accountHeadId}`;
      const entry = groupedMap.get(key) ?? {
        shop: getShopLabel(txn.shop),
        accountHead: `${txn.accountHead.code} - ${txn.accountHead.name}`,
        type: txn.accountHead.type,
        debitTotal: 0,
        creditTotal: 0,
        entries: 0,
        lastPaymentDate: null,
        lastPaymentAmount: 0
      };

      if (txn.direction === FinancialDirection.DEBIT) {
        entry.debitTotal += toNumber(txn.amount);
      } else {
        entry.creditTotal += toNumber(txn.amount);
        if (!entry.lastPaymentDate && isLedgerPaymentSource(txn.source)) {
          entry.lastPaymentDate = txn.transactionDate;
          entry.lastPaymentAmount = toNumber(txn.amount);
        }
      }

      entry.entries += 1;
      groupedMap.set(key, entry);
    });

    const rows = Array.from(groupedMap.values()).map((row) => ({
      ...row,
      netBalance: row.creditTotal - row.debitTotal
    }));

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit: rows.reduce((sum, row) => sum + row.debitTotal, 0),
      totalCredit: rows.reduce((sum, row) => sum + row.creditTotal, 0),
      netBalance: rows.reduce((sum, row) => sum + row.netBalance, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/tyres-customer-wise',
  validateQuery(rangeQuery.extend({ customerId: z.string().uuid().optional() })),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-customer-wise');
    const { shopId, from, to, customerId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        ...(customerId ? { customerId } : {}),
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { customer: true, items: { include: { part: { include: { category: true } } } } }
    });

    const grouped = new Map<string, { customer: string; invoices: number; qty: number; amount: number }>();
    sales.forEach((sale) => {
      const customerLabel = getCustomerLabel(sale.customer);
      const tyreItems = sale.items.filter((item) => item.part && isTyrePart(item.part));
      if (!tyreItems.length) {
        return;
      }
      const entry = grouped.get(customerLabel) ?? { customer: customerLabel, invoices: 0, qty: 0, amount: 0 };
      entry.invoices += 1;
      entry.qty += tyreItems.reduce((sum, item) => sum + item.quantity, 0);
      entry.amount += tyreItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0);
      grouped.set(customerLabel, entry);
    });

    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({
      from: fromDate,
      to: toDate,
      customerCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/tyres-invoice-wise',
  validateQuery(rangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-invoice-wise');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { customer: true, items: { include: { part: { include: { category: true } } } } },
      orderBy: { saleDate: 'desc' }
    });

    const rows = sales
      .map((sale) => {
        const tyreItems = sale.items.filter((item) => item.part && isTyrePart(item.part));
        if (!tyreItems.length) {
          return null;
        }
        return {
          invoiceNo: sale.invoiceNo,
          saleDate: sale.saleDate,
          customer: getCustomerLabel(sale.customer),
          items: tyreItems.length,
          qty: tyreItems.reduce((sum, item) => sum + item.quantity, 0),
          amount: tyreItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0)
        };
      })
      .filter((row): row is NonNullable<typeof row> => !!row);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/tyres-graphics',
  validateQuery(rangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-graphics');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { items: { include: { part: { include: { category: true } } } } }
    });

    const grouped = new Map<string, { part: string; qty: number; amount: number; invoices: number }>();
    sales.forEach((sale) => {
      const seenParts = new Set<string>();
      sale.items.forEach((item) => {
        if (!item.part || !isTyrePart(item.part)) {
          return;
        }
        const label = getPartLabel(item.part);
        const entry = grouped.get(label) ?? { part: label, qty: 0, amount: 0, invoices: 0 };
        entry.qty += item.quantity;
        entry.amount += toNumber(item.lineTotal);
        if (!seenParts.has(label)) {
          entry.invoices += 1;
          seenParts.add(label);
        }
        grouped.set(label, entry);
      });
    });

    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({
      from: fromDate,
      to: toDate,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      distinctTyres: rows.length,
      rows
    });
  })
);

reportsRouter.get(
  '/sale-trend',
  validateQuery(optionalRangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sale-trend');
    const { shopId, shopIds, from, to } = req.query as { shopId?: string; shopIds?: string[]; from?: string; to?: string };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED
      },
      include: { shop: true },
      orderBy: [{ saleDate: 'asc' }, { shop: { code: 'asc' } }]
    });

    const trend = new Map<string, { shop: string; period: string; invoices: number; netTotal: number; paidTotal: number; dueTotal: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = `${sale.shopId}:${bucket.format('YYYY-MM-DD')}`;
      const entry = trend.get(key) ?? {
        shop: getShopLabel(sale.shop),
        period: bucket.format('DD MMM YYYY'),
        invoices: 0,
        netTotal: 0,
        paidTotal: 0,
        dueTotal: 0,
        sortKey: bucket.valueOf()
      };
      entry.invoices += 1;
      entry.netTotal += toNumber(sale.netTotal);
      entry.paidTotal += toNumber(sale.paidTotal);
      entry.dueTotal += toNumber(sale.dueTotal);
      trend.set(key, entry);
    });

    const rows = Array.from(trend.values()).sort((a, b) => a.sortKey - b.sortKey);
    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: sales.length,
      totalNet: sales.reduce((sum, sale) => sum + toNumber(sale.netTotal), 0),
      totalPaid: sales.reduce((sum, sale) => sum + toNumber(sale.paidTotal), 0),
      totalDue: sales.reduce((sum, sale) => sum + toNumber(sale.dueTotal), 0),
      rows
    });
  })
);

reportsRouter.get(
  '/salesman-sale',
  validateQuery(salesmanSaleQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'salesman-sale');
    const { shopId, shopIds, from, to, employeeId } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      employeeId?: string;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        ...(employeeId ? { createdById: employeeId } : {})
      },
      include: { shop: true, createdBy: true }
    });

    const grouped = new Map<string, { shop: string; salesman: string; invoices: number; netTotal: number; paidTotal: number; dueTotal: number }>();
    sales.forEach((sale) => {
      const salesman = getUserLabel(sale.createdBy) || 'Unassigned';
      const key = `${sale.shopId}:${salesman}`;
      const entry = grouped.get(key) ?? { shop: getShopLabel(sale.shop), salesman, invoices: 0, netTotal: 0, paidTotal: 0, dueTotal: 0 };
      entry.invoices += 1;
      entry.netTotal += toNumber(sale.netTotal);
      entry.paidTotal += toNumber(sale.paidTotal);
      entry.dueTotal += toNumber(sale.dueTotal);
      grouped.set(key, entry);
    });

    const rows = Array.from(grouped.values())
      .map((row) => ({ ...row, avgInvoice: row.invoices > 0 ? Number((row.netTotal / row.invoices).toFixed(2)) : 0 }))
      .sort((a, b) => b.netTotal - a.netTotal);

    res.json({
      from: fromDate,
      to: toDate,
      salesmen: rows.length,
      totalNet: rows.reduce((sum, row) => sum + row.netTotal, 0),
      totalPaid: rows.reduce((sum, row) => sum + row.paidTotal, 0),
      totalDue: rows.reduce((sum, row) => sum + row.dueTotal, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/cost-of-goods-sold',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'cost-of-goods-sold');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: {
        shop: true,
        customer: true,
        items: { include: { part: true } }
      }
    });

    const rows = sales
      .flatMap((sale) =>
        sale.items.map((item) => {
          const unitCost = toNumber(item.part?.purchasePrice);
          const unitPrice = toNumber(item.unitPrice);
          const quantitySold = item.quantity;
          const costOfGoodsSold = unitCost * quantitySold;
          const revenue = toNumber(item.lineTotal);
          return {
            shop: getShopLabel(sale.shop),
            invoiceNo: sale.invoiceNo,
            saleDate: sale.saleDate,
            customer: getCustomerLabel(sale.customer),
            part: getPartLabel(item.part) || item.description,
            quantitySold,
            unitCost,
            unitPrice,
            costOfGoodsSold,
            revenue,
            grossProfit: revenue - costOfGoodsSold
          };
        })
      )
      .sort((a, b) => b.costOfGoodsSold - a.costOfGoodsSold);

    const totalRevenue = rows.reduce((sum, row) => sum + row.revenue, 0);
    const totalCogs = rows.reduce((sum, row) => sum + row.costOfGoodsSold, 0);

    res.json({
      from: fromDate,
      to: toDate,
      totalRevenue,
      totalCogs,
      grossProfit: totalRevenue - totalCogs,
      distinctItems: rows.length,
      rows
    });
  })
);

reportsRouter.get(
  '/sales',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const sales = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        status: status ?? SaleStatus.CONFIRMED,
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: {
        shop: true,
        customer: true,
        items: { include: { part: true } }
      },
      orderBy: [{ saleDate: 'desc' }, { shop: { code: 'asc' } }]
    });

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: sales.length,
      totalNet: sales.reduce((sum, sale) => sum + Number(sale.netTotal), 0),
      totalPaid: sales.reduce((sum, sale) => sum + Number(sale.paidTotal), 0),
      totalDue: sales.reduce((sum, sale) => sum + Number(sale.dueTotal), 0),
      rows: sales.map((sale) => ({
        ...sale,
        shop: getShopLabel(sale.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/customer-sales-history/:customerId',
  validateQuery(customerHistoryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'customer-sales-history');
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.customerId } });
    assertShopAccess(req, customer.shopId);

    const { from, to, partId, categoryId } = req.query as {
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
    };
    const fromDate = from ? new Date(from) : undefined;
    const toDate = to ? new Date(to) : undefined;

    const sales = await prisma.sale.findMany({
      where: {
        customerId: customer.id,
        status: SaleStatus.CONFIRMED,
        ...(fromDate || toDate
          ? {
              saleDate: {
                ...(fromDate ? { gte: fromDate } : {}),
                ...(toDate ? { lte: toDate } : {})
              }
            }
          : {}),
        ...(partId || categoryId
          ? {
              items: {
                some: {
                  ...(partId ? { partId } : {}),
                  ...(categoryId ? { part: { categoryId } } : {})
                }
              }
            }
          : {})
      },
      include: { items: { include: { part: true } } },
      orderBy: { saleDate: 'desc' }
    });

    res.json({
      customer,
      totalOrders: sales.length,
      totalSpent: sales.reduce((sum, sale) => sum + Number(sale.netTotal), 0),
      rows: sales,
      sales
    });
  })
);

reportsRouter.get(
  '/inventory-stock',
  validateQuery(inventoryStockQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inventory-stock');
    const { shopId, shopIds, categoryId, partId, lowStockOnly } = req.query as unknown as {
      shopId?: string;
      shopIds?: string[];
      categoryId?: string;
      partId?: string;
      lowStockOnly?: boolean;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const stock = await prisma.inventoryStock.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        ...(partId ? { partId } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      include: { part: true, shop: true },
      orderBy: [{ shop: { code: 'asc' } }, { part: { name: 'asc' } }]
    });

    const lowStock = stock.filter((item) => item.quantity <= item.part.reorderLevel);
    res.json({
      rows: (lowStockOnly ? lowStock : stock).map((item) => ({
        ...item,
        shop: getShopLabel(item.shop)
      })),
      lowStockCount: lowStock.length,
      lowStock
    });
  })
);

reportsRouter.get(
  '/inventory-movement',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inventory-movement');
    const { shopId, shopIds, from, to, partId, categoryId, txnType } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      txnType?: InventoryTxnType;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const movement = await prisma.inventoryTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        createdAt: { gte: fromDate, lte: toDate },
        ...(partId ? { partId } : {}),
        ...(txnType ? { txnType } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      include: { part: true, shop: true },
      orderBy: [{ createdAt: 'desc' }, { shop: { code: 'asc' } }]
    });

    res.json({
      rows: movement.map((entry) => ({
        ...entry,
        shop: getShopLabel(entry.shop)
      })),
      count: movement.length
    });
  })
);

reportsRouter.get(
  '/service-bookings',
  validateQuery(serviceBookingsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-bookings');
    const { shopId, from, to, customerId, serviceTypeId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      status?: BookingStatus;
    };
    assertShopAccess(req, shopId);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const bookings = await prisma.serviceBooking.findMany({
      where: {
        shopId,
        preferredDate: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(serviceTypeId ? { serviceTypeId } : {}),
        ...(status ? { status } : {})
      },
      include: { customer: true, serviceType: true, job: true },
      orderBy: { preferredDate: 'desc' }
    });

    res.json({
      rows: bookings,
      count: bookings.length,
      completedJobs: bookings.filter((b) => !!b.job).length
    });
  })
);

reportsRouter.get(
  '/service-jobs-status',
  validateQuery(serviceJobsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-jobs-status');
    const { shopId, from, to, customerId, serviceTypeId, assignedToId, platformId, status } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      assignedToId?: string;
      platformId?: string;
      status?: ServiceJobStatus;
    };
    assertShopAccess(req, shopId);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('day').toDate();

    const jobs = await prisma.serviceJob.findMany({
      where: {
        shopId,
        openedAt: { gte: fromDate, lte: toDate },
        ...(customerId ? { customerId } : {}),
        ...(serviceTypeId ? { serviceTypeId } : {}),
        ...(assignedToId ? { assignedToId } : {}),
        ...(platformId ? { platformId } : {}),
        ...(status ? { status } : {})
      },
      include: {
        customer: true,
        serviceType: true,
        assignedTo: true,
        platform: true,
        previousPlatform: true
      }
    });

    const grouped = jobs.reduce<Record<string, number>>((acc, job) => {
      acc[job.status] = (acc[job.status] ?? 0) + 1;
      return acc;
    }, {});

    const rows = jobs.map((job) => {
      const unassignedMinutes = job.platformAssignedAt
        ? getPhaseMinutes(job.openedAt, job.platformAssignedAt)
        : getPhaseMinutes(job.openedAt);
      const onLiftMinutes = job.platformAssignedAt
        ? getPhaseMinutes(job.platformAssignedAt, job.inspectionAt ?? job.completedAt ?? job.closedAt)
        : 0;
      const inspectionMinutes = job.inspectionAt
        ? getPhaseMinutes(job.inspectionAt, job.inspectionDoneAt ?? job.completedAt ?? job.closedAt)
        : 0;

      return {
        id: job.id,
        jobNo: job.jobNo,
        status: job.status,
        customer: job.customer?.businessName?.trim() || job.customer?.fullName?.trim() || '-',
        serviceType: job.serviceType?.name ?? '-',
        assignedTo: job.assignedTo?.fullName ?? '-',
        platform: getEffectiveJobPlatformLabel(job),
        vehicleRegistrationNo: job.vehicleRegistrationNo,
        vehicleType: job.vehicleType,
        vehicleMake: job.vehicleMake,
        vehicleModel: job.vehicleModel,
        customerNotes: job.customerNotes ?? '-',
        unassignedMinutes,
        onLiftMinutes,
        inspectionMinutes,
        grandTotal: Number(job.grandTotal ?? 0),
        openedAt: job.openedAt,
        platformAssignedAt: job.platformAssignedAt,
        inspectionAt: job.inspectionAt,
        inspectionDoneAt: job.inspectionDoneAt,
        completedAt: job.completedAt,
        closedAt: job.closedAt
      };
    });

    res.json({ from: fromDate, to: toDate, rows, grouped });
  })
);

reportsRouter.get(
  '/supplier-purchases',
  validateQuery(supplierPurchasesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'supplier-purchases');
    const { shopId, shopIds, from, to, supplierId } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      supplierId?: string;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const suppliers = await prisma.supplier.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        ...(supplierId ? { id: supplierId } : {})
      },
      include: {
        shop: true,
        purchaseOrders: {
          where: { orderDate: { gte: fromDate, lte: toDate } }
        }
      },
      orderBy: [{ shop: { code: 'asc' } }, { name: 'asc' }]
    });

    const rows = suppliers.map((supplier) => ({
      shop: getShopLabel(supplier.shop),
      supplier: `${supplier.code ?? 'SUP'} - ${supplier.name}`,
      totalOrders: supplier.purchaseOrders.length,
      totalAmount: supplier.purchaseOrders.reduce((sum, po) => sum + Number(po.totalAmount), 0)
    }));

    res.json({ rows });
  })
);

reportsRouter.get(
  '/warranty',
  validateQuery(warrantyQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'warranty');
    const { shopId, shopIds, customerId, partId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      customerId?: string;
      partId?: string;
      status?: WarrantyStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const warranties = await prisma.warranty.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        ...(customerId ? { customerId } : {}),
        ...(partId ? { partId } : {}),
        ...(status ? { status } : {})
      },
      include: { claims: true, customer: true, part: true, shop: true },
      orderBy: [{ createdAt: 'desc' }, { shop: { code: 'asc' } }]
    });

    const claimsCount = warranties.reduce((sum, w) => sum + w.claims.length, 0);

    res.json({
      totalWarranties: warranties.length,
      totalClaims: claimsCount,
      active: warranties.filter((x) => x.status === 'ACTIVE').length,
      expired: warranties.filter((x) => x.status === 'EXPIRED').length,
      rows: warranties.map((warranty) => ({
        ...warranty,
        shop: getShopLabel(warranty.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/employee',
  validateQuery(employeeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'employee');
    const { shopId, shopIds, employeeId, department, designation, isActive } = req.query as unknown as {
      shopId?: string;
      shopIds?: string[];
      employeeId?: string;
      department?: string;
      designation?: string;
      isActive?: boolean;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const employees = await prisma.employee.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        ...(employeeId ? { id: employeeId } : {}),
        ...(department ? { department } : {}),
        ...(designation ? { designation } : {}),
        ...(isActive === undefined ? {} : { isActive })
      },
      include: { shop: true },
      orderBy: [{ shop: { code: 'asc' } }, { fullName: 'asc' }]
    });
    res.json({
      rows: employees.map((employee) => ({
        ...employee,
        shop: getShopLabel(employee.shop)
      })),
      count: employees.length
    });
  })
);

reportsRouter.get(
  '/payroll',
  validateQuery(payrollQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'payroll');
    const { shopId, shopIds, employeeId } = req.query as { shopId?: string; shopIds?: string[]; employeeId?: string };
    const month = (req.query.month as string | undefined) ?? dayjs().format('YYYY-MM');
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const payrolls = await prisma.payroll.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        payrollMonth: month,
        ...(employeeId ? { employeeId } : {})
      },
      include: { employee: true, shop: true },
      orderBy: [{ generatedAt: 'desc' }, { shop: { code: 'asc' } }]
    });

    res.json({
      month,
      rows: payrolls.map((payroll) => ({
        ...payroll,
        shop: getShopLabel(payroll.shop)
      })),
      total: payrolls.reduce((sum, item) => sum + Number(item.netSalary), 0)
    });
  })
);

reportsRouter.get(
  '/financial-summary',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'financial-summary');
    const { shopId, shopIds, from, to, accountHeadId, source, direction } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const txns = await prisma.financialTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        transactionDate: { gte: fromDate, lte: toDate },
        ...(accountHeadId ? { accountHeadId } : {}),
        ...(source ? { source } : {}),
        ...(direction ? { direction } : {})
      },
      include: { accountHead: true, shop: true },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }]
    });

    const income = txns
      .filter((x) => x.direction === FinancialDirection.CREDIT)
      .reduce((sum, x) => sum + Number(x.amount), 0);
    const expense = txns
      .filter((x) => x.direction === FinancialDirection.DEBIT)
      .reduce((sum, x) => sum + Number(x.amount), 0);

    res.json({
      from: fromDate,
      to: toDate,
      income,
      expense,
      net: income - expense,
      rows: txns.map((txn) => ({
        ...txn,
        shop: getShopLabel(txn.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/inter-shop-transfers',
  validateQuery(transferQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inter-shop-transfers');
    const { shopId, shopIds, fromShopId, toShopId, partId, status } = req.query as {
      shopId?: string;
      shopIds?: string[];
      fromShopId?: string;
      toShopId?: string;
      partId?: string;
      status?: InterShopRequestStatus;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const rows = await prisma.interShopRequest.findMany({
      where: {
        OR: [{ fromShopId: { in: resolvedShopIds } }, { toShopId: { in: resolvedShopIds } }],
        ...(fromShopId ? { fromShopId } : {}),
        ...(toShopId ? { toShopId } : {}),
        ...(status ? { status } : {}),
        ...(partId ? { items: { some: { partId } } } : {})
      },
      include: {
        fromShop: true,
        toShop: true,
        items: { include: { part: true } }
      },
      orderBy: { requestDate: 'desc' }
    });

    const totals = rows.reduce(
      (acc, request) => {
        acc.requested += request.items.reduce((sum, item) => sum + item.quantityRequested, 0);
        acc.approved += request.items.reduce((sum, item) => sum + item.quantityApproved, 0);
        acc.dispatched += request.items.reduce((sum, item) => sum + item.quantityDispatched, 0);
        acc.received += request.items.reduce((sum, item) => sum + item.quantityReceived, 0);
        acc.returned += request.items.reduce((sum, item) => sum + item.quantityReturned, 0);
        return acc;
      },
      { requested: 0, approved: 0, dispatched: 0, received: 0, returned: 0 }
    );

    const grouped = rows.reduce<Record<string, number>>((acc, request) => {
      acc[request.status] = (acc[request.status] ?? 0) + 1;
      return acc;
    }, {});

    res.json({ rows, totals, grouped });
  })
);

reportsRouter.get(
  '/shop-operations',
  validateQuery(optionalShopQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'shop-operations');
    if (!req.user?.roles.includes('System Admin')) {
      res.status(403).json({ message: 'System Admin access required' });
      return;
    }

    const { shopId, shopIds } = req.query as { shopId?: string; shopIds?: string[] };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const shops = await prisma.shop.findMany({
      where: { id: { in: resolvedShopIds } },
      include: {
        sales: true,
        purchaseOrders: true,
        serviceJobs: true,
        inventoryStocks: true,
        employees: true
      }
    });

    const rows = shops.map((shop) => ({
      shopId: shop.id,
      shopName: shop.name,
      salesCount: shop.sales.length,
      salesNet: shop.sales.reduce((sum, sale) => sum + Number(sale.netTotal), 0),
      purchasesCount: shop.purchaseOrders.length,
      servicesCount: shop.serviceJobs.length,
      stockLines: shop.inventoryStocks.length,
      employeesCount: shop.employees.length
    }));

    res.json({ rows });
  })
);
