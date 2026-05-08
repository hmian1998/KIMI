import { Router } from 'express';
import { ApprovalRequestStatus, Prisma, ShowroomRecordType, ShowroomVoucherStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';

export const showroomRouter = Router();

showroomRouter.use(authRequired, requirePermission(PERMISSIONS.SHOWROOM_MANAGE));

type ShowroomModuleKey =
  | 'dashboard'
  | 'models'
  | 'customers'
  | 'inventory'
  | 'purchases'
  | 'delivery'
  | 'bookings'
  | 'pos-sales'
  | 'payments'
  | 'receivables'
  | 'expenses'
  | 'daily-books'
  | 'quotations'
  | 'corporate'
  | 'installments'
  | 'dvrs'
  | 'second-hand'
  | 'print-designer'
  | 'reports'
  | 'settings';

type ShowroomModule = {
  key: ShowroomModuleKey;
  label: string;
  shortLabel: string;
  recordType: ShowroomRecordType;
  description: string;
  oldFeature: string;
  financeSensitive?: boolean;
};

const SHOWROOM_MODULES: ShowroomModule[] = [
  {
    key: 'dashboard',
    label: '3S Dashboard',
    shortLabel: 'Dashboard',
    recordType: ShowroomRecordType.REPORT_SNAPSHOT,
    description: 'Live showroom control view, stock pressure, sales, recovery, and today signals.',
    oldFeature: 'Dashboard'
  },
  {
    key: 'models',
    label: 'Model Master',
    shortLabel: 'Models',
    recordType: ShowroomRecordType.MODEL_MASTER,
    description: 'Motorcycle model, variant, color, tax, MRP, booking cost, and package master lane.',
    oldFeature: 'Settings / Model Master'
  },
  {
    key: 'customers',
    label: 'Customers',
    shortLabel: 'Customers',
    recordType: ShowroomRecordType.CUSTOMER,
    description: 'Customer CNIC, contact, relation, references, corporate and credit identity records.',
    oldFeature: 'Customers'
  },
  {
    key: 'inventory',
    label: 'Motorcycle Inventory',
    shortLabel: 'Inventory',
    recordType: ShowroomRecordType.INVENTORY_UNIT,
    description: 'Engine/chassis unit stock, reserved units, sold units, transfers, and available vehicles.',
    oldFeature: 'Inventory / Units'
  },
  {
    key: 'purchases',
    label: 'Purchases',
    shortLabel: 'Purchases',
    recordType: ShowroomRecordType.PURCHASE_ORDER,
    description: '3S motorcycle purchase orders with payment reference, STC funding, and receipt discipline.',
    oldFeature: 'Purchases',
    financeSensitive: true
  },
  {
    key: 'delivery',
    label: 'Delivery Orders',
    shortLabel: 'Delivery',
    recordType: ShowroomRecordType.DELIVERY_ORDER,
    description: 'Delivery order receiving, engine/chassis receiving units, confirmation, and locking.',
    oldFeature: 'Delivery Orders'
  },
  {
    key: 'bookings',
    label: 'Bookings',
    shortLabel: 'Bookings',
    recordType: ShowroomRecordType.BOOKING,
    description: 'Full, partial, and credit bookings with expected delivery and conversion to sale.',
    oldFeature: 'Bookings',
    financeSensitive: true
  },
  {
    key: 'pos-sales',
    label: 'POS Sales',
    shortLabel: 'POS Sales',
    recordType: ShowroomRecordType.POS_SALE,
    description: 'Direct motorcycle sale invoice, discounts, paid/remaining amount, and registration documents.',
    oldFeature: 'POS Sales',
    financeSensitive: true
  },
  {
    key: 'payments',
    label: 'Payments',
    shortLabel: 'Payments',
    recordType: ShowroomRecordType.PAYMENT,
    description: 'Cash, bank transfer, card, cheque, pay order, DD, and other receipts.',
    oldFeature: 'Payments & Receivables',
    financeSensitive: true
  },
  {
    key: 'receivables',
    label: 'Receivables',
    shortLabel: 'Receivables',
    recordType: ShowroomRecordType.RECEIVABLE,
    description: 'Due recovery, overdue cases, reminder assignment, and customer ledger follow-up.',
    oldFeature: 'Receivables',
    financeSensitive: true
  },
  {
    key: 'expenses',
    label: 'Expenses',
    shortLabel: 'Expenses',
    recordType: ShowroomRecordType.EXPENSE,
    description: 'Showroom sale, installment, second hand, corporate, DVRS, workshop, and general expense lane.',
    oldFeature: 'Expenses',
    financeSensitive: true
  },
  {
    key: 'daily-books',
    label: 'Daily Book',
    shortLabel: 'Daily',
    recordType: ShowroomRecordType.DAILY_BOOK,
    description: 'Daily opening cash, transfers, daily vouchers, and close-of-day control.',
    oldFeature: 'Daily Report / Daily Vouchers',
    financeSensitive: true
  },
  {
    key: 'quotations',
    label: 'Quotations',
    shortLabel: 'Quotations',
    recordType: ShowroomRecordType.QUOTATION,
    description: 'Customer and corporate quotations with item order, taxes, validity, terms, and print packs.',
    oldFeature: 'Quotations'
  },
  {
    key: 'corporate',
    label: 'Corporate Sales',
    shortLabel: 'Corporate',
    recordType: ShowroomRecordType.CORPORATE_SALE,
    description: 'Corporate accounts, PO requests, delivery orders, invoices, credit, and receipts.',
    oldFeature: 'Corporate Sales',
    financeSensitive: true
  },
  {
    key: 'installments',
    label: 'Installments',
    shortLabel: 'Installments',
    recordType: ShowroomRecordType.INSTALLMENT_CASE,
    description: 'Installment application, verification, approval, allocation, delivery, schedule, ledger, and recovery.',
    oldFeature: 'Installments',
    financeSensitive: true
  },
  {
    key: 'dvrs',
    label: 'DVRS',
    shortLabel: 'DVRS',
    recordType: ShowroomRecordType.DVRS_CASE,
    description: 'DVRS new/transfer cases, charges, movements, number assignment, and vendor payables.',
    oldFeature: 'DVRS',
    financeSensitive: true
  },
  {
    key: 'second-hand',
    label: 'Second Hand',
    shortLabel: '2nd Hand',
    recordType: ShowroomRecordType.SECOND_HAND_PURCHASE,
    description: 'Second hand purchase, expense loading, resale, and profit tracking.',
    oldFeature: 'Second Hand Purchase / Sale',
    financeSensitive: true
  },
  {
    key: 'print-designer',
    label: 'Print Designer',
    shortLabel: 'Prints',
    recordType: ShowroomRecordType.PRINT_TEMPLATE,
    description: 'Invoice, Form F, registration letter, booking receipt, payment receipt, DVRS, STC, and delivery templates.',
    oldFeature: 'Print Designer'
  },
  {
    key: 'reports',
    label: 'Reports',
    shortLabel: 'Reports',
    recordType: ShowroomRecordType.REPORT_SNAPSHOT,
    description: 'Sales, receivables, daily, P&L, installments, corporate, purchase inventory, DVRS, and STC reports.',
    oldFeature: 'Reports'
  },
  {
    key: 'settings',
    label: 'Showroom Settings',
    shortLabel: 'Settings',
    recordType: ShowroomRecordType.SETTING_CHANGE,
    description: 'User controls, unlock audit, backup status, model package control, and showroom-only configuration.',
    oldFeature: 'Settings and Controls'
  }
];

const recordTypeValues = Object.values(ShowroomRecordType);
const voucherStatusValues = Object.values(ShowroomVoucherStatus);

function queryString(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function isShowroomRecordType(value: string): value is ShowroomRecordType {
  return recordTypeValues.includes(value as ShowroomRecordType);
}

function normalizeMoney(value: unknown, label: string) {
  const numeric = Number(value ?? 0);
  if (!Number.isFinite(numeric)) {
    throw new HttpError(400, `${label} must be a valid amount.`);
  }
  if (numeric < 0) {
    throw new HttpError(400, `${label} cannot be negative.`);
  }
  return Math.round(numeric * 100) / 100;
}

function normalizeDate(value: unknown, fallback = new Date()) {
  if (!value) return fallback;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, 'Invalid date value.');
  }
  return parsed;
}

function recordPrefix(type: ShowroomRecordType) {
  const prefixMap: Record<ShowroomRecordType, string> = {
    MODEL_MASTER: '3S-MOD',
    CUSTOMER: '3S-CUS',
    INVENTORY_UNIT: '3S-UNT',
    PURCHASE_ORDER: '3S-PO',
    DELIVERY_ORDER: '3S-DO',
    BOOKING: '3S-BKG',
    POS_SALE: '3S-SAL',
    PAYMENT: '3S-PAY',
    RECEIVABLE: '3S-REC',
    EXPENSE: '3S-EXP',
    DAILY_BOOK: '3S-DAY',
    DAILY_VOUCHER: '3S-VCH',
    QUOTATION: '3S-QTN',
    CORPORATE_SALE: '3S-COR',
    CORPORATE_INVOICE: '3S-CINV',
    INSTALLMENT_CASE: '3S-INS',
    DVRS_CASE: '3S-DVRS',
    SECOND_HAND_PURCHASE: '3S-SHP',
    SECOND_HAND_SALE: '3S-SHS',
    PRINT_TEMPLATE: '3S-PRT',
    REPORT_SNAPSHOT: '3S-RPT',
    SETTING_CHANGE: '3S-SET'
  };
  return prefixMap[type];
}

function buildRecordNo(type: ShowroomRecordType) {
  return `${recordPrefix(type)}-${Date.now().toString(36).toUpperCase()}`;
}

async function resolveShowroomShop(req: any, requestedShopId?: string) {
  const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
  const accessibleShopIds = new Set<string>((req.user?.shopIds ?? []).map((id: unknown) => String(id)));

  if (requestedShopId && !isSystemAdmin && !accessibleShopIds.has(requestedShopId)) {
    throw new HttpError(403, 'No access to this showroom shop');
  }

  const showroomShops = await prisma.shop.findMany({
    where: {
      isActive: true,
      supportsShowroom: true,
      ...(requestedShopId ? { id: requestedShopId } : {}),
      ...(isSystemAdmin ? {} : { id: { in: Array.from(accessibleShopIds) } })
    },
    orderBy: { createdAt: 'asc' }
  });

  const selectedShop = showroomShops[0];
  if (!selectedShop) {
    throw new HttpError(
      requestedShopId ? 400 : 404,
      requestedShopId ? 'Selected shop is not a 3S showroom shop.' : 'No active 3S showroom shop is assigned to this user.'
    );
  }

  return { selectedShop, showroomShops };
}

const reviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']).optional(),
  status: z.enum(['APPROVED', 'REJECTED']).optional(),
  reviewNotes: z.string().trim().max(500).optional()
});

const recordSchema = z.object({
  shopId: z.string().trim().optional(),
  recordType: z.nativeEnum(ShowroomRecordType),
  recordNo: z.string().trim().max(40).optional(),
  title: z.string().trim().min(2).max(160),
  partyName: z.string().trim().max(160).optional(),
  status: z.string().trim().min(2).max(40).optional(),
  amountTotal: z.coerce.number().optional(),
  recordDate: z.string().trim().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().trim().max(1000).optional()
});

const recordPatchSchema = recordSchema.partial().extend({
  recordType: z.nativeEnum(ShowroomRecordType).optional()
});

const voucherLineSchema = z.object({
  accountCode: z.string().trim().min(1).max(40),
  accountName: z.string().trim().min(2).max(160),
  debit: z.coerce.number().optional(),
  credit: z.coerce.number().optional(),
  memo: z.string().trim().max(300).optional()
});

const voucherSchema = z.object({
  shopId: z.string().trim().optional(),
  voucherNo: z.string().trim().max(40).optional(),
  voucherDate: z.string().trim().optional(),
  source: z.nativeEnum(ShowroomRecordType).optional(),
  sourceId: z.string().trim().optional(),
  narration: z.string().trim().min(3).max(500),
  status: z.nativeEnum(ShowroomVoucherStatus).optional(),
  lines: z.array(voucherLineSchema).min(2)
});

function validateBalancedVoucher(lines: z.infer<typeof voucherLineSchema>[]) {
  let totalDebit = 0;
  let totalCredit = 0;
  const normalizedLines = lines.map((line, index) => {
    const debit = normalizeMoney(line.debit ?? 0, `Line ${index + 1} debit`);
    const credit = normalizeMoney(line.credit ?? 0, `Line ${index + 1} credit`);
    if (debit > 0 && credit > 0) {
      throw new HttpError(400, `Line ${index + 1} cannot have debit and credit together.`);
    }
    if (debit === 0 && credit === 0) {
      throw new HttpError(400, `Line ${index + 1} must have either debit or credit.`);
    }
    totalDebit += debit;
    totalCredit += credit;
    return { ...line, debit, credit };
  });

  totalDebit = Math.round(totalDebit * 100) / 100;
  totalCredit = Math.round(totalCredit * 100) / 100;

  if (totalDebit <= 0 || totalCredit <= 0) {
    throw new HttpError(400, 'Voucher totals must be greater than zero.');
  }
  if (totalDebit !== totalCredit) {
    throw new HttpError(400, `Voucher is not balanced. Debit ${totalDebit} must equal credit ${totalCredit}.`);
  }

  return { normalizedLines, totalDebit, totalCredit };
}

showroomRouter.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const { selectedShop, showroomShops } = await resolveShowroomShop(req, queryString(req.query.shopId));

    const [pendingApprovals, recordGroups, voucherGroups, latestRecords] = await Promise.all([
      prisma.approvalRequest.count({
        where: {
          shopId: selectedShop.id,
          requestType: 'SHOWROOM_PURCHASE',
          status: 'PENDING'
        }
      }),
      prisma.showroomWorkflowRecord.groupBy({
        by: ['recordType'],
        where: { shopId: selectedShop.id },
        _count: { _all: true },
        _sum: { amountTotal: true }
      }),
      prisma.showroomFinancialVoucher.groupBy({
        by: ['status'],
        where: { shopId: selectedShop.id },
        _count: { _all: true },
        _sum: { totalDebit: true }
      }),
      prisma.showroomWorkflowRecord.findMany({
        where: { shopId: selectedShop.id },
        orderBy: { updatedAt: 'desc' },
        take: 8
      })
    ]);

    const recordCounts = Object.fromEntries(
      recordGroups.map((group) => [
        group.recordType,
        {
          count: group._count._all,
          amountTotal: Number(group._sum.amountTotal ?? 0)
        }
      ])
    );
    const voucherSummary = Object.fromEntries(
      voucherGroups.map((group) => [
        group.status,
        {
          count: group._count._all,
          amountTotal: Number(group._sum.totalDebit ?? 0)
        }
      ])
    );

    res.json({
      shop: selectedShop,
      availableShowroomShops: showroomShops,
      modules: SHOWROOM_MODULES,
      recordCounts,
      latestRecords,
      voucherSummary,
      summary: {
        pendingApprovals,
        motorcycleStock: recordCounts[ShowroomRecordType.INVENTORY_UNIT]?.count ?? 0,
        openPurchases: recordCounts[ShowroomRecordType.PURCHASE_ORDER]?.count ?? 0,
        pendingReceipts: recordCounts[ShowroomRecordType.DELIVERY_ORDER]?.count ?? 0,
        postedVouchers: voucherSummary[ShowroomVoucherStatus.POSTED]?.count ?? 0
      },
      boundaries: [
        '3S is an isolated shop capability, not linked to MAIN, GHC, GHS, or MH operating stock.',
        'Each 3S module writes inside the showroom lane and carries its own record type.',
        'Showroom purchase approvals are routed to the same Admin approvals inbox.',
        '3S finance vouchers must be balanced, non-negative, and tied to open accounting control before posting.'
      ]
    });
  })
);

showroomRouter.get('/modules', (_req, res) => {
  res.json({ modules: SHOWROOM_MODULES, recordTypes: recordTypeValues, voucherStatuses: voucherStatusValues });
});

showroomRouter.get(
  '/records',
  asyncHandler(async (req, res) => {
    const { selectedShop } = await resolveShowroomShop(req, queryString(req.query.shopId));
    const recordType = queryString(req.query.recordType);
    const search = queryString(req.query.search);
    let resolvedRecordType: ShowroomRecordType | undefined;

    if (recordType && !isShowroomRecordType(recordType)) {
      throw new HttpError(400, 'Invalid showroom record type.');
    }
    if (recordType) {
      resolvedRecordType = recordType as ShowroomRecordType;
    }

    const where: Prisma.ShowroomWorkflowRecordWhereInput = {
      shopId: selectedShop.id,
      ...(resolvedRecordType ? { recordType: resolvedRecordType } : {}),
      ...(search
        ? {
            OR: [
              { recordNo: { contains: search, mode: 'insensitive' } },
              { title: { contains: search, mode: 'insensitive' } },
              { partyName: { contains: search, mode: 'insensitive' } },
              { status: { contains: search, mode: 'insensitive' } }
            ]
          }
        : {})
    };

    const [rows, total] = await Promise.all([
      prisma.showroomWorkflowRecord.findMany({ where, orderBy: [{ recordDate: 'desc' }, { createdAt: 'desc' }], take: 200 }),
      prisma.showroomWorkflowRecord.count({ where })
    ]);

    res.json({ rows, total });
  })
);

showroomRouter.post(
  '/records',
  validateBody(recordSchema),
  asyncHandler(async (req, res) => {
    const { selectedShop } = await resolveShowroomShop(req, req.body.shopId);
    const amountTotal = normalizeMoney(req.body.amountTotal ?? 0, 'Record amount');
    const record = await prisma.showroomWorkflowRecord.create({
      data: {
        shopId: selectedShop.id,
        recordType: req.body.recordType,
        recordNo: req.body.recordNo || buildRecordNo(req.body.recordType),
        title: req.body.title,
        partyName: req.body.partyName,
        status: req.body.status || 'DRAFT',
        amountTotal,
        recordDate: normalizeDate(req.body.recordDate),
        payload: (req.body.payload ?? {}) as Prisma.InputJsonValue,
        notes: req.body.notes,
        createdById: req.user?.id,
        updatedById: req.user?.id
      }
    });

    res.status(201).json(record);
  })
);

showroomRouter.patch(
  '/records/:id',
  validateBody(recordPatchSchema),
  asyncHandler(async (req, res) => {
    const record = await prisma.showroomWorkflowRecord.findUnique({ where: { id: req.params.id } });
    if (!record) throw new HttpError(404, '3S record not found.');
    await resolveShowroomShop(req, record.shopId);

    const updated = await prisma.showroomWorkflowRecord.update({
      where: { id: record.id },
      data: {
        ...(req.body.recordNo !== undefined ? { recordNo: req.body.recordNo } : {}),
        ...(req.body.title !== undefined ? { title: req.body.title } : {}),
        ...(req.body.partyName !== undefined ? { partyName: req.body.partyName } : {}),
        ...(req.body.status !== undefined ? { status: req.body.status } : {}),
        ...(req.body.amountTotal !== undefined ? { amountTotal: normalizeMoney(req.body.amountTotal, 'Record amount') } : {}),
        ...(req.body.recordDate !== undefined ? { recordDate: normalizeDate(req.body.recordDate, record.recordDate) } : {}),
        ...(req.body.payload !== undefined ? { payload: req.body.payload as Prisma.InputJsonValue } : {}),
        ...(req.body.notes !== undefined ? { notes: req.body.notes } : {}),
        updatedById: req.user?.id
      }
    });

    res.json(updated);
  })
);

showroomRouter.get(
  '/vouchers',
  asyncHandler(async (req, res) => {
    const { selectedShop } = await resolveShowroomShop(req, queryString(req.query.shopId));
    const rows = await prisma.showroomFinancialVoucher.findMany({
      where: { shopId: selectedShop.id },
      include: { lines: true },
      orderBy: [{ voucherDate: 'desc' }, { createdAt: 'desc' }],
      take: 200
    });
    res.json({ rows, total: rows.length });
  })
);

showroomRouter.post(
  '/vouchers',
  validateBody(voucherSchema),
  asyncHandler(async (req, res) => {
    const { selectedShop } = await resolveShowroomShop(req, req.body.shopId);
    const status = req.body.status ?? ShowroomVoucherStatus.DRAFT;
    const { normalizedLines, totalDebit, totalCredit } = validateBalancedVoucher(req.body.lines);

    const voucher = await prisma.showroomFinancialVoucher.create({
      data: {
        shopId: selectedShop.id,
        voucherNo: req.body.voucherNo || `3S-JV-${Date.now().toString(36).toUpperCase()}`,
        voucherDate: normalizeDate(req.body.voucherDate),
        source: req.body.source,
        sourceId: req.body.sourceId,
        narration: req.body.narration,
        status,
        totalDebit,
        totalCredit,
        postedById: status === ShowroomVoucherStatus.POSTED ? req.user?.id : undefined,
        postedAt: status === ShowroomVoucherStatus.POSTED ? new Date() : undefined,
        createdById: req.user?.id,
        lines: {
          create: normalizedLines.map((line) => ({
            accountCode: line.accountCode,
            accountName: line.accountName,
            debit: line.debit,
            credit: line.credit,
            memo: line.memo
          }))
        }
      },
      include: { lines: true }
    });

    res.status(201).json(voucher);
  })
);

showroomRouter.patch(
  '/approvals/:id/review',
  validateBody(reviewSchema),
  asyncHandler(async (req, res) => {
    const nextStatus =
      req.body.status ??
      (req.body.decision === 'APPROVE'
        ? ApprovalRequestStatus.APPROVED
        : req.body.decision === 'REJECT'
          ? ApprovalRequestStatus.REJECTED
          : undefined);

    if (!nextStatus) {
      throw new HttpError(400, 'Approval decision is required.');
    }

    const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
    const approval = await prisma.approvalRequest.findUnique({
      where: { id: req.params.id },
      include: { shop: true }
    });

    if (!approval || approval.requestType !== 'SHOWROOM_PURCHASE') {
      throw new HttpError(404, '3S showroom approval not found.');
    }
    if (approval.status !== ApprovalRequestStatus.PENDING) {
      throw new HttpError(400, 'This 3S showroom approval is no longer pending.');
    }
    if (!approval.shop.supportsShowroom) {
      throw new HttpError(400, 'Approval does not belong to a 3S showroom shop.');
    }
    if (!isSystemAdmin && !req.user?.shopIds.includes(approval.shopId)) {
      throw new HttpError(403, 'No access to this 3S showroom approval.');
    }

    const updated = await prisma.approvalRequest.update({
      where: { id: approval.id },
      data: {
        status: nextStatus,
        reviewNotes: req.body.reviewNotes,
        reviewedByUserId: req.user?.id,
        reviewedAt: new Date()
      }
    });

    res.json(updated);
  })
);
