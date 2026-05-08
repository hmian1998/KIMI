import {
  CreditSaleVoidRequestStatus,
  FinancialDirection,
  FinancialPeriodLockStatus,
  FinancialSource,
  Prisma,
  PurchaseCancellationRequestStatus,
  PurchaseOrderStatus,
  PurchasePaymentStatus,
  PurchaseReturnRequestStatus,
  SaleReturnRequestStatus,
  SaleStatus,
  ServiceJobItemFulfillmentStatus,
  ServiceJobStatus,
  TreasuryMovementType,
  VoucherCancellationStatus,
  VoucherCancellationType
} from '@prisma/client';
import dayjs from 'dayjs';
import { Request, Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import {
  buildA4PrintBrandProfile,
  renderA4MetaTable,
  renderA4Panel,
  renderA4ReportDocument
} from '../../utils/a4-print.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import {
  assertFinancialPeriodOpen,
  formatFinancialPeriodLabel,
  isFutureFinancialPeriodMonth,
  listRecentFinancialPeriodMonths,
  normalizeFinancialPeriodMonth
} from '../../utils/financial-period-lock.js';
import {
  SYSTEM_ACCOUNT_HEADS,
  SYSTEM_ACCOUNT_MAPPINGS,
  createBalancedFinancialEntries,
  ensureIndustryChartOfAccounts,
  ensureSystemAccountHead
} from '../../utils/financial.js';
import { assertMainStoreFinanceAccess, getMainStoreShop } from '../../utils/main-store-finance.js';
import { isPageInBookRange, MANUAL_VOUCHER_MODULES, manualVoucherLabel } from '../../utils/manual-vouchers.js';
import { hasApprovalAccess, hasFinanceAccess } from '../../utils/control-suite.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { calculatePurchaseSettlement, computePurchasePaymentStatus } from '../../utils/purchase-settlement.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';
import {
  buildTrackingCode,
  buildTrackingUrl,
  createPrintLog,
  escapeHtml,
  formatMoney
} from '../../utils/thermal-print.js';
import {
  SALE_PAYMENT_METHODS,
  getSalePaymentAccountHeadCode,
  normalizeSalePaymentMethod
} from '../sales/service.js';

const accountHeadSchema = z.object({
  shopId: z.string().uuid(),
  parentAccountHeadId: z.string().uuid().nullable().optional(),
  code: z.string().trim().min(2).transform(normalizeUppercaseText),
  name: z.string().trim().min(2).transform(normalizeUppercaseText),
  type: z.enum(['INCOME', 'EXPENSE', 'ASSET', 'LIABILITY', 'EQUITY']),
  isSystem: z.boolean().optional().default(false)
});

const expenseSchema = z.object({
  shopId: z.string().uuid(),
  accountHeadId: z.string().uuid(),
  paidByAccountHeadId: z.string().uuid().optional(),
  amount: z.coerce.number().positive(),
  description: z.string().trim().min(3).transform(normalizeUppercaseText)
});

const expenseContextQuerySchema = z.object({
  shopId: z.string().uuid()
});

const accountHeadListQuerySchema = z.object({
  shopId: z.string().uuid(),
  lookup: z.coerce.boolean().optional()
});

const financeIntegrityQuerySchema = z.object({
  shopId: z.string().uuid(),
  days: z.coerce.number().int().min(1).max(365).optional().default(90)
});

const creditSalesQuerySchema = z.object({
  shopId: z.string().uuid(),
  includeSettled: z.coerce.boolean().optional().default(false)
});

const customerLedgerListQuerySchema = z.object({
  shopId: z.string().uuid(),
  q: z.string().trim().optional()
});

const customerLedgerDetailQuerySchema = z.object({
  shopId: z.string().uuid()
});

const payableOrdersQuerySchema = z.object({
  shopId: z.string().uuid(),
  includeSettled: z.coerce.boolean().optional().default(false)
});

const vendorPositionQuerySchema = z.object({
  shopId: z.string().uuid(),
  includeSettled: z.coerce.boolean().optional().default(true)
});

const salePaymentSchema = z
  .object({
    shopId: z.string().uuid(),
    saleId: z.string().uuid(),
    paymentMethod: z.enum(SALE_PAYMENT_METHODS).optional().default('CASH'),
    manualBookNo: z.coerce.number().int().min(1).max(999),
    manualPageNo: z.coerce.number().int().min(1).max(999999),
    amount: z.coerce.number().positive(),
    notes: z.string().trim().max(400).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (!isPageInBookRange(value.manualBookNo, value.manualPageNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['manualPageNo'],
        message: 'P# does not belong to the selected B# range.'
      });
    }
  });

const manualVoucherAssignmentSchema = z
  .object({
    shopId: z.string().uuid(),
    manualBookNo: z.coerce.number().int().min(1).max(999),
    manualPageNo: z.coerce.number().int().min(1).max(999999)
  })
  .superRefine((value, ctx) => {
    if (!isPageInBookRange(value.manualBookNo, value.manualPageNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['manualPageNo'],
        message: 'P# does not belong to the selected B# range.'
      });
    }
  });

const customerAdvanceSchema = z
  .object({
    shopId: z.string().uuid(),
    customerId: z.string().uuid(),
    paymentMethod: z.enum(SALE_PAYMENT_METHODS).optional().default('CASH'),
    manualBookNo: z.coerce.number().int().min(1).max(999),
    manualPageNo: z.coerce.number().int().min(1).max(999999),
    amount: z.coerce.number().positive(),
    notes: z.string().trim().max(400).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (!isPageInBookRange(value.manualBookNo, value.manualPageNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['manualPageNo'],
        message: 'P# does not belong to the selected B# range.'
      });
    }
  });

const customerAdvanceContextQuerySchema = z.object({
  shopId: z.string().uuid()
});

const voucherCancellationRequestSchema = z.object({
  shopId: z.string().uuid(),
  voucherType: z.nativeEnum(VoucherCancellationType),
  voucherId: z.string().uuid(),
  reason: z.string().trim().min(5).max(500).transform(normalizeUppercaseText)
});

const voucherCancellationReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review notes are required to reject a voucher cancellation request (minimum 5 characters)'
      });
    }
  });

const PURCHASE_SETTLEMENT_ACCOUNT_CODES = ['MMM', 'MHM', 'CASH_ADMIN', 'CASH'] as const;
const TREASURY_GROUP_CODES = ['CASH', 'CASH_ADMIN', 'MMM', 'MHM'] as const;
const TREASURY_ACCOUNT_CODES = ['CASH', 'CARD', 'ONLINE_TRANSFER', 'CASH_ADMIN', 'MMM', 'MHM'] as const;
const TREASURY_ACCOUNT_GROUP_BY_CODE: Record<(typeof TREASURY_ACCOUNT_CODES)[number], (typeof TREASURY_GROUP_CODES)[number]> = {
  CASH: 'CASH',
  CARD: 'CASH',
  ONLINE_TRANSFER: 'CASH',
  CASH_ADMIN: 'CASH_ADMIN',
  MMM: 'MMM',
  MHM: 'MHM'
};

const purchasePaymentSchema = z.object({
  shopId: z.string().uuid(),
  purchaseOrderId: z.string().uuid(),
  payerAccountHeadId: z.string().uuid().optional(),
  payerAccountCode: z.enum(PURCHASE_SETTLEMENT_ACCOUNT_CODES).optional().default('MMM'),
  amount: z.coerce.number().positive(),
  notes: z.string().trim().max(400).transform(normalizeUppercaseText).optional()
});

const dailyClosingQuerySchema = z.object({
  shopId: z.string().uuid()
});

const dailyClosingRegisterQuerySchema = z.object({
  shopId: z.string().uuid(),
  approvalStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  limit: z.coerce.number().int().min(1).max(90).optional().default(30)
});

const treasuryMovementQuerySchema = z.object({
  shopId: z.string().uuid()
});

const treasuryMovementSchema = z
  .object({
    shopId: z.string().uuid(),
    movementType: z.nativeEnum(TreasuryMovementType),
    toAccountHeadId: z.string().uuid(),
    fromAccountHeadId: z.string().uuid().optional(),
    amount: z.coerce.number().positive(),
    notes: z.string().trim().max(400).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.movementType === TreasuryMovementType.TRANSFER && !value.fromAccountHeadId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fromAccountHeadId'],
        message: 'From account is required for transfers.'
      });
    }

    if (value.fromAccountHeadId && value.fromAccountHeadId === value.toAccountHeadId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['toAccountHeadId'],
        message: 'From account and to account cannot be the same.'
      });
    }
  });

const dailyClosingSchema = z.object({
  shopId: z.string().uuid(),
  openingAmount: z.coerce.number().min(0),
  transferToMMM: z.coerce.number().min(0),
  transferToMHM: z.coerce.number().min(0),
  transferToCashAdmin: z.coerce.number().min(0).optional().default(0),
  dependencyAcknowledged: z.coerce.boolean().optional().default(false),
  notes: z.string().trim().max(600).transform(normalizeUppercaseText).optional()
});

const dailyClosingApprovalSchema = z.object({
  shopId: z.string().uuid()
});

const dailyClosingReviewSchema = z
  .object({
    shopId: z.string().uuid(),
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
  })
  .superRefine((value, ctx) => {
    if (value.decision === 'REJECT' && (!value.reviewNotes || value.reviewNotes.trim().length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNotes'],
        message: 'Review note must be at least 3 characters when sending back a closing.'
      });
    }
  });

const periodLockListQuerySchema = z.object({
  shopId: z.string().uuid(),
  months: z.coerce.number().int().min(3).max(24).optional().default(12)
});

const periodLockMutationSchema = z.object({
  shopId: z.string().uuid(),
  periodMonth: z.string().trim().min(7),
  reason: z.string().trim().min(3).max(500).transform(normalizeUppercaseText)
});

const MAX_VOUCHER_RETRIES = 12;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function periodLockActorLabel(actor?: { fullName?: string | null; username?: string | null } | null): string | null {
  return actor?.fullName?.trim() || actor?.username?.trim() || null;
}

function mapFinancialPeriodLockRow(
  periodMonth: Date,
  lock?: {
    id: string;
    status: FinancialPeriodLockStatus;
    notes?: string | null;
    lockedAt?: Date | null;
    lockedReason?: string | null;
    reopenedAt?: Date | null;
    reopenReason?: string | null;
    lockedBy?: { fullName?: string | null; username?: string | null } | null;
    reopenedBy?: { fullName?: string | null; username?: string | null } | null;
  } | null,
  currentMonth = normalizeFinancialPeriodMonth(new Date())
) {
  const normalizedMonth = normalizeFinancialPeriodMonth(periodMonth);
  return {
    id: lock?.id ?? `${normalizedMonth.toISOString()}:open`,
    periodMonth: normalizedMonth.toISOString(),
    periodKey: dayjs(normalizedMonth).format('YYYY-MM'),
    label: formatFinancialPeriodLabel(normalizedMonth),
    status: lock?.status ?? FinancialPeriodLockStatus.OPEN,
    notes: lock?.notes ?? null,
    isCurrentMonth: normalizedMonth.getTime() === currentMonth.getTime(),
    lockedAt: lock?.lockedAt?.toISOString() ?? null,
    lockedByName: periodLockActorLabel(lock?.lockedBy),
    lockedReason: lock?.lockedReason ?? null,
    reopenedAt: lock?.reopenedAt?.toISOString() ?? null,
    reopenedByName: periodLockActorLabel(lock?.reopenedBy),
    reopenReason: lock?.reopenReason ?? null
  };
}

function getTodayRange() {
  return {
    start: dayjs().startOf('day').toDate(),
    end: dayjs().endOf('day').toDate()
  };
}

type TreasuryGroupCode = (typeof TREASURY_GROUP_CODES)[number];
type FinanceAccountHeadBaseRow = {
  id: string;
  code: string;
  name: string;
  type: string;
  isSystem: boolean;
  parentAccountHeadId: string | null;
};

type StructuredFinanceAccountHeadRow = FinanceAccountHeadBaseRow & {
  parentAccountHead: { id: string; code: string; name: string } | null;
  hierarchy: {
    level: number;
    path: string;
    level1: { id: string; code: string; name: string } | null;
    level2: { id: string; code: string; name: string } | null;
    level3: { id: string; code: string; name: string } | null;
    level4: { id: string; code: string; name: string } | null;
  };
  hasChildren: boolean;
  postingAllowed: boolean;
};

function buildStructuredAccountHeadRows(rows: FinanceAccountHeadBaseRow[]): StructuredFinanceAccountHeadRow[] {
  const headById = new Map(rows.map((row) => [row.id, row]));
  const childCounts = new Map<string, number>();

  for (const row of rows) {
    if (!row.parentAccountHeadId) {
      continue;
    }
    childCounts.set(row.parentAccountHeadId, (childCounts.get(row.parentAccountHeadId) ?? 0) + 1);
  }

  const getLineage = (row: FinanceAccountHeadBaseRow) => {
    const lineage: Array<{ id: string; code: string; name: string }> = [];
    let current: FinanceAccountHeadBaseRow | undefined = row;

    while (current) {
      lineage.unshift({
        id: current.id,
        code: current.code,
        name: current.name
      });
      current = current.parentAccountHeadId ? headById.get(current.parentAccountHeadId) : undefined;
    }

    return lineage;
  };

  return rows
    .map((row) => {
      const parent = row.parentAccountHeadId ? headById.get(row.parentAccountHeadId) ?? null : null;
      const lineage = getLineage(row);
      const hasChildren = (childCounts.get(row.id) ?? 0) > 0;

      return {
        ...row,
        parentAccountHead: parent
          ? {
              id: parent.id,
              code: parent.code,
              name: parent.name
            }
          : null,
        hierarchy: {
          level: lineage.length,
          path: lineage.map((entry) => entry.name).join(' / '),
          level1: lineage[0] ?? null,
          level2: lineage[1] ?? null,
          level3: lineage[2] ?? null,
          level4: lineage[3] ?? null
        },
        hasChildren,
        postingAllowed: !hasChildren
      };
    })
    .sort((first, second) => {
      const firstKey = [
        first.hierarchy.level1?.name ?? '',
        first.hierarchy.level2?.name ?? '',
        first.hierarchy.level3?.name ?? '',
        first.hierarchy.level4?.name ?? '',
        first.code
      ].join('|');
      const secondKey = [
        second.hierarchy.level1?.name ?? '',
        second.hierarchy.level2?.name ?? '',
        second.hierarchy.level3?.name ?? '',
        second.hierarchy.level4?.name ?? '',
        second.code
      ].join('|');
      return firstKey.localeCompare(secondKey);
    });
}

async function loadStructuredAccountHeads(shopId: string) {
  await ensureIndustryChartOfAccounts(prisma, shopId);

  const rows = await prisma.accountHead.findMany({
    where: { shopId },
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      isSystem: true,
      parentAccountHeadId: true
    }
  });

  return buildStructuredAccountHeadRows(rows);
}

function isTreasuryGroupCode(value: string): value is TreasuryGroupCode {
  return (TREASURY_GROUP_CODES as readonly string[]).includes(value);
}

function resolveTreasuryGroupCode(head?: {
  code?: string | null;
  parentAccountHead?: { code?: string | null } | null;
} | null): TreasuryGroupCode | null {
  const lineageCodes = [String(head?.code ?? '').toUpperCase(), String(head?.parentAccountHead?.code ?? '').toUpperCase()].filter(Boolean);

  for (const code of lineageCodes) {
    if (code in TREASURY_ACCOUNT_GROUP_BY_CODE) {
      return TREASURY_ACCOUNT_GROUP_BY_CODE[code as keyof typeof TREASURY_ACCOUNT_GROUP_BY_CODE];
    }
    if (isTreasuryGroupCode(code)) {
      return code;
    }
  }
  return null;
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
      { accountHead: { code: { in: [...TREASURY_GROUP_CODES] } } },
      { accountHead: { code: { in: [...TREASURY_ACCOUNT_CODES] } } },
      { accountHead: { parentAccountHead: { code: { in: [...TREASURY_GROUP_CODES] } } } }
    ]
  };
}

function isSupplierPaymentVoucherTransaction(voucher?: {
  source?: FinancialSource | null;
  direction?: FinancialDirection | null;
  sourceRefId?: string | null;
  accountHead?: { code?: string | null; parentAccountHead?: { code?: string | null } | null } | null;
} | null) {
  if (!voucher || voucher.source !== FinancialSource.PURCHASE || voucher.direction !== FinancialDirection.CREDIT) {
    return false;
  }

  return resolveTreasuryGroupCode(voucher.accountHead) !== null;
}

async function findTreasuryAccountHead(
  tx: Prisma.TransactionClient | typeof prisma,
  shopId: string,
  accountHeadId: string
) {
  const head = await tx.accountHead.findFirst({
    where: {
      id: accountHeadId,
      shopId
    },
    include: {
      parentAccountHead: {
        select: {
          id: true,
          code: true,
          name: true
        }
      }
    }
  });

  if (!head) {
    throw new HttpError(404, 'Selected treasury account was not found in this shop.');
  }

  if (!resolveTreasuryGroupCode(head)) {
    throw new HttpError(400, 'Selected account is not a treasury account.');
  }

  return head;
}

async function buildTreasurySnapshot(shopId: string, asOf: Date) {
  const [heads, txns, closingTotals] = await Promise.all([
    prisma.accountHead.findMany({
      where: {
        shopId,
        OR: [
          { code: { in: [...TREASURY_ACCOUNT_CODES] } },
          { parentAccountHead: { code: { in: [...TREASURY_GROUP_CODES] } } }
        ]
      },
      include: {
        parentAccountHead: {
          select: {
            id: true,
            code: true,
            name: true
          }
        }
      },
      orderBy: [{ parentAccountHeadId: 'asc' }, { code: 'asc' }]
    }),
    prisma.financialTransaction.findMany({
      where: {
        shopId,
        transactionDate: { lte: asOf },
        OR: [
          { accountHead: { code: { in: [...TREASURY_ACCOUNT_CODES] } } },
          { accountHead: { parentAccountHead: { code: { in: [...TREASURY_GROUP_CODES] } } } }
        ]
      },
      include: {
        accountHead: {
          select: {
            id: true,
            code: true,
            name: true,
            parentAccountHead: {
              select: {
                id: true,
                code: true,
                name: true
              }
            }
          }
        }
      }
    }),
    prisma.dailyClosing.aggregate({
      where: {
        shopId,
        closingDate: { lte: asOf },
        approvalStatus: { not: 'REJECTED' }
      },
      _sum: {
        transferToMMM: true,
        transferToMHM: true,
        transferToCashAdmin: true
      }
    })
  ]);

  const accountBalances = new Map<string, number>();
  for (const txn of txns) {
    const signedAmount =
      txn.direction === FinancialDirection.DEBIT ? Number(txn.amount ?? 0) : -Number(txn.amount ?? 0);
    accountBalances.set(txn.accountHeadId, roundMoney((accountBalances.get(txn.accountHeadId) ?? 0) + signedAmount));
  }

  const closingAllocationByCode = {
    CASH_ADMIN: roundMoney(Number(closingTotals._sum.transferToCashAdmin ?? 0)),
    MMM: roundMoney(Number(closingTotals._sum.transferToMMM ?? 0)),
    MHM: roundMoney(Number(closingTotals._sum.transferToMHM ?? 0))
  };

  const groups = {
    cashDrawer: 0,
    cashAdmin: 0,
    mmm: 0,
    mhm: 0
  };

  const accounts = heads.map((head) => {
    const groupCode = resolveTreasuryGroupCode(head);
    const baseAllocation =
      head.code === 'CASH_ADMIN' || head.code === 'MMM' || head.code === 'MHM'
        ? closingAllocationByCode[head.code]
        : 0;
    const balance = roundMoney((accountBalances.get(head.id) ?? 0) + baseAllocation);

    if (groupCode === 'CASH') {
      groups.cashDrawer = roundMoney(groups.cashDrawer + balance);
    }
    if (groupCode === 'CASH_ADMIN') {
      groups.cashAdmin = roundMoney(groups.cashAdmin + balance);
    }
    if (groupCode === 'MMM') {
      groups.mmm = roundMoney(groups.mmm + balance);
    }
    if (groupCode === 'MHM') {
      groups.mhm = roundMoney(groups.mhm + balance);
    }

    return {
      id: head.id,
      code: head.code,
      name: head.name,
      parentAccountHead: head.parentAccountHead,
      groupCode,
      balance
    };
  });

  return {
    groups: {
      cashDrawer: roundMoney(groups.cashDrawer),
      cashAdmin: roundMoney(groups.cashAdmin),
      mmm: roundMoney(groups.mmm),
      mhm: roundMoney(groups.mhm),
      totalMajor: roundMoney(groups.cashAdmin + groups.mmm + groups.mhm),
      totalTracked: roundMoney(groups.cashDrawer + groups.cashAdmin + groups.mmm + groups.mhm)
    },
    accounts
  };
}

function treasuryAccountDisplayLabel(head?: {
  code?: string | null;
  name?: string | null;
  parentAccountHead?: { code?: string | null; name?: string | null } | null;
} | null) {
  if (!head) {
    return 'treasury account';
  }

  if (head.parentAccountHead?.name) {
    return `${head.parentAccountHead.name} / ${head.code} - ${head.name}`;
  }

  return `${head.code} - ${head.name}`;
}

async function getTreasuryAccountAvailableBalance(
  tx: Prisma.TransactionClient,
  head: {
    id: string;
    shopId: string;
    code: string;
    parentAccountHead?: { code?: string | null } | null;
  },
  asOf: Date
) {
  const [debits, credits] = await Promise.all([
    tx.financialTransaction.aggregate({
      where: {
        shopId: head.shopId,
        accountHeadId: head.id,
        transactionDate: { lte: asOf },
        direction: FinancialDirection.DEBIT
      },
      _sum: { amount: true }
    }),
    tx.financialTransaction.aggregate({
      where: {
        shopId: head.shopId,
        accountHeadId: head.id,
        transactionDate: { lte: asOf },
        direction: FinancialDirection.CREDIT
      },
      _sum: { amount: true }
    })
  ]);

  let balance = roundMoney(Number(debits._sum.amount ?? 0) - Number(credits._sum.amount ?? 0));

  if (head.code === 'CASH_ADMIN' || head.code === 'MMM' || head.code === 'MHM') {
    const closingTotals = await tx.dailyClosing.aggregate({
      where: {
        shopId: head.shopId,
        closingDate: { lte: asOf },
        approvalStatus: { not: 'REJECTED' }
      },
      _sum: {
        transferToCashAdmin: true,
        transferToMMM: true,
        transferToMHM: true
      }
    });

    if (head.code === 'CASH_ADMIN') {
      balance = roundMoney(balance + Number(closingTotals._sum.transferToCashAdmin ?? 0));
    } else if (head.code === 'MMM') {
      balance = roundMoney(balance + Number(closingTotals._sum.transferToMMM ?? 0));
    } else if (head.code === 'MHM') {
      balance = roundMoney(balance + Number(closingTotals._sum.transferToMHM ?? 0));
    }
  }

  return balance;
}

async function assertTreasuryAccountHasAvailableBalance(
  tx: Prisma.TransactionClient,
  head: {
    id: string;
    shopId: string;
    code: string;
    name: string;
    parentAccountHead?: { code?: string | null } | null;
  },
  amount: number,
  asOf: Date
) {
  const currentBalance = await getTreasuryAccountAvailableBalance(tx, head, asOf);
  const availableBalance = roundMoney(Math.max(currentBalance, 0));

  if (amount - availableBalance > 0.0001) {
    throw new HttpError(
      400,
      `Amount cannot exceed available balance in ${treasuryAccountDisplayLabel(head)} (${availableBalance.toFixed(2)}).`
    );
  }
}

async function buildTreasuryReconciliation(shopId: string, asOf: Date) {
  const [snapshot, txns, movements, closingTotals] = await Promise.all([
    buildTreasurySnapshot(shopId, asOf),
    prisma.financialTransaction.findMany({
      where: {
        shopId,
        transactionDate: { lte: asOf },
        OR: [
          { accountHead: { code: { in: [...TREASURY_ACCOUNT_CODES] } } },
          { accountHead: { parentAccountHead: { code: { in: [...TREASURY_GROUP_CODES] } } } }
        ]
      },
      include: {
        accountHead: {
          select: {
            id: true,
            code: true,
            name: true,
            parentAccountHead: {
              select: {
                id: true,
                code: true,
                name: true
              }
            }
          }
        }
      }
    }),
    prisma.treasuryMovement.findMany({
      where: {
        shopId,
        movementDate: { lte: asOf }
      },
      include: {
        fromAccountHead: {
          select: {
            id: true,
            code: true,
            name: true,
            parentAccountHead: {
              select: {
                id: true,
                code: true,
                name: true
              }
            }
          }
        },
        toAccountHead: {
          select: {
            id: true,
            code: true,
            name: true,
            parentAccountHead: {
              select: {
                id: true,
                code: true,
                name: true
              }
            }
          }
        }
      }
    }),
    prisma.dailyClosing.aggregate({
      where: {
        shopId,
        closingDate: { lte: asOf },
        approvalStatus: { not: 'REJECTED' }
      },
      _sum: {
        transferToMMM: true,
        transferToMHM: true,
        transferToCashAdmin: true
      }
    })
  ]);

  const allocationByCode = {
    CASH_ADMIN: roundMoney(Number(closingTotals._sum.transferToCashAdmin ?? 0)),
    MMM: roundMoney(Number(closingTotals._sum.transferToMMM ?? 0)),
    MHM: roundMoney(Number(closingTotals._sum.transferToMHM ?? 0))
  };

  const rows = snapshot.accounts.map((account) => ({
    accountId: account.id,
    code: account.code,
    name: account.name,
    groupCode: account.groupCode,
    parentAccountHead: account.parentAccountHead ?? null,
    closingAllocation:
      account.code === 'CASH_ADMIN' || account.code === 'MMM' || account.code === 'MHM'
        ? allocationByCode[account.code]
        : 0,
    operatingIn: 0,
    directReceive: 0,
    transferIn: 0,
    transferOut: 0,
    supplierPayments: 0,
    expenses: 0,
    otherOut: 0,
    balance: roundMoney(Number(account.balance ?? 0))
  }));

  const rowById = new Map(rows.map((row) => [row.accountId, row]));

  for (const movement of movements) {
    const amount = roundMoney(Number(movement.amount ?? 0));

    if (movement.movementType === TreasuryMovementType.RECEIVE) {
      const target = rowById.get(movement.toAccountHeadId);
      if (target) {
        target.directReceive = roundMoney(target.directReceive + amount);
      }
      continue;
    }

    if (movement.fromAccountHeadId) {
      const source = rowById.get(movement.fromAccountHeadId);
      if (source) {
        source.transferOut = roundMoney(source.transferOut + amount);
      }
    }

    const target = rowById.get(movement.toAccountHeadId);
    if (target) {
      target.transferIn = roundMoney(target.transferIn + amount);
    }
  }

  for (const txn of txns) {
    const row = rowById.get(txn.accountHeadId);
    if (!row) {
      continue;
    }

    const amount = roundMoney(Number(txn.amount ?? 0));

    if (txn.source === FinancialSource.TREASURY) {
      continue;
    }

    if (txn.direction === FinancialDirection.DEBIT) {
      row.operatingIn = roundMoney(row.operatingIn + amount);
      continue;
    }

    if (txn.source === FinancialSource.PURCHASE) {
      row.supplierPayments = roundMoney(row.supplierPayments + amount);
    } else if (txn.source === FinancialSource.EXPENSE) {
      row.expenses = roundMoney(row.expenses + amount);
    } else {
      row.otherOut = roundMoney(row.otherOut + amount);
    }
  }

  const summary = rows.reduce(
    (acc, row) => {
      acc.closingAllocation = roundMoney(acc.closingAllocation + row.closingAllocation);
      acc.operatingIn = roundMoney(acc.operatingIn + row.operatingIn);
      acc.directReceive = roundMoney(acc.directReceive + row.directReceive);
      acc.transferIn = roundMoney(acc.transferIn + row.transferIn);
      acc.transferOut = roundMoney(acc.transferOut + row.transferOut);
      acc.supplierPayments = roundMoney(acc.supplierPayments + row.supplierPayments);
      acc.expenses = roundMoney(acc.expenses + row.expenses);
      acc.otherOut = roundMoney(acc.otherOut + row.otherOut);
      acc.balance = roundMoney(acc.balance + row.balance);
      return acc;
    },
    {
      closingAllocation: 0,
      operatingIn: 0,
      directReceive: 0,
      transferIn: 0,
      transferOut: 0,
      supplierPayments: 0,
      expenses: 0,
      otherOut: 0,
      balance: 0
    }
  );

  return {
    asOf,
    summary,
    rows
  };
}

async function createTreasuryMovementRecord(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    movementType: TreasuryMovementType;
    fromAccountHeadId?: string | null;
    toAccountHeadId: string;
    amount: number;
    notes?: string | null;
    createdById?: string;
  }
) {
  const latest = await tx.treasuryMovement.findFirst({
    where: { movementNo: { startsWith: 'TMV-' } },
    select: { movementNo: true },
    orderBy: { movementNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_VOUCHER_RETRIES; attempt += 1) {
    const movementNo = nextCodeFromLatest('TMV', latest?.movementNo, attempt);

    try {
      return await tx.treasuryMovement.create({
        data: {
          shopId: input.shopId,
          movementNo,
          movementType: input.movementType,
          movementDate: new Date(),
          fromAccountHeadId: input.fromAccountHeadId ?? null,
          toAccountHeadId: input.toAccountHeadId,
          amount: input.amount,
          notes: input.notes?.trim() || null,
          createdById: input.createdById
        },
        include: {
          fromAccountHead: {
            include: {
              parentAccountHead: {
                select: { id: true, code: true, name: true }
              }
            }
          },
          toAccountHead: {
            include: {
              parentAccountHead: {
                select: { id: true, code: true, name: true }
              }
            }
          },
          createdBy: {
            select: { id: true, username: true, fullName: true }
          }
        }
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        attempt < MAX_VOUCHER_RETRIES - 1
      ) {
        continue;
      }
      throw error;
    }
  }

  throw new HttpError(500, 'Failed to generate treasury movement number');
}

function reverseDirection(direction: FinancialDirection) {
  return direction === FinancialDirection.DEBIT ? FinancialDirection.CREDIT : FinancialDirection.DEBIT;
}

async function getLatestVoucherCancellationMap(
  db: Prisma.TransactionClient | typeof prisma,
  voucherType: VoucherCancellationType,
  voucherIds: string[]
) {
  if (voucherIds.length === 0) {
    return new Map<string, {
      id: string;
      status: VoucherCancellationStatus;
      requestedAt: Date;
      reviewedAt: Date | null;
      reviewNotes: string | null;
    }>();
  }

  const requests = await db.voucherCancellationRequest.findMany({
    where: {
      voucherType,
      voucherId: { in: voucherIds }
    },
    select: {
      id: true,
      voucherId: true,
      status: true,
      requestedAt: true,
      reviewedAt: true,
      reviewNotes: true
    },
    orderBy: [{ requestedAt: 'desc' }]
  });

  const map = new Map<string, {
    id: string;
    status: VoucherCancellationStatus;
    requestedAt: Date;
    reviewedAt: Date | null;
    reviewNotes: string | null;
  }>();

  for (const request of requests) {
    if (!map.has(request.voucherId)) {
      map.set(request.voucherId, request);
    }
  }

  return map;
}

async function getLatestVoucherCancellationRequest(
  db: Prisma.TransactionClient | typeof prisma,
  voucherType: VoucherCancellationType,
  voucherId: string
) {
  return db.voucherCancellationRequest.findFirst({
    where: {
      voucherType,
      voucherId
    },
    include: {
      requestedBy: {
        select: { id: true, fullName: true, username: true }
      },
      reviewedBy: {
        select: { id: true, fullName: true, username: true }
      }
    },
    orderBy: [{ requestedAt: 'desc' }]
  });
}

async function getManualVoucherModuleState(
  tx: Prisma.TransactionClient | typeof prisma,
  shopId: string,
  moduleKey: string
) {
  const row = await tx.manualVoucherModuleSequence.findUnique({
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
    nextPageNo: row?.nextPageNo ?? null,
    updatedAt: row?.updatedAt ?? null,
    updatedById: row?.updatedById ?? null
  };
}

async function assertManualVoucherExpected(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    moduleKey: string;
    manualBookNo: number;
    manualPageNo: number;
  }
) {
  const state = await getManualVoucherModuleState(tx, input.shopId, input.moduleKey);

  if (!state.initialized || !state.nextBookNo || !state.nextPageNo) {
    throw new HttpError(
      409,
      `${state.label} manual voucher is not initialized. System Admin must set B# and P# first.`
    );
  }

  if (!isPageInBookRange(input.manualBookNo, input.manualPageNo)) {
    throw new HttpError(400, 'P# does not belong to the selected B# range.');
  }

  if (input.manualBookNo !== state.nextBookNo || input.manualPageNo !== state.nextPageNo) {
    throw new HttpError(409, `Use next ${state.label} B# ${state.nextBookNo} and P# ${state.nextPageNo}.`);
  }

  const [salePaymentHit, advanceHit] = await Promise.all([
    tx.salePayment.findFirst({
      where: {
        manualBookNo: input.manualBookNo,
        manualPageNo: input.manualPageNo,
        sale: {
          shopId: input.shopId
        }
      },
      select: { id: true }
    }),
    tx.customerAdvancePayment.findFirst({
      where: {
        shopId: input.shopId,
        manualBookNo: input.manualBookNo,
        manualPageNo: input.manualPageNo
      },
      select: { id: true }
    })
  ]);

  if (salePaymentHit || advanceHit) {
    throw new HttpError(409, `B# ${input.manualBookNo} and P# ${input.manualPageNo} are already used.`);
  }

  return state;
}

async function advanceManualVoucherSequence(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    moduleKey: string;
    manualBookNo: number;
    manualPageNo: number;
    updatedById?: string;
  }
) {
  const nextPageNo = input.manualPageNo + 1;
  const nextBookNo = Math.floor((nextPageNo - 1) / 100) + 1;

  await tx.manualVoucherModuleSequence.upsert({
    where: {
      shopId_moduleKey: {
        shopId: input.shopId,
        moduleKey: input.moduleKey
      }
    },
    update: {
      initialized: true,
      nextBookNo,
      nextPageNo,
      updatedById: input.updatedById ?? null
    },
    create: {
      shopId: input.shopId,
      moduleKey: input.moduleKey,
      initialized: true,
      nextBookNo,
      nextPageNo,
      updatedById: input.updatedById ?? null
    }
  });
}

async function buildDailyClosingPayload(shopId: string, openingOverride?: number | null) {
  const { start, end } = getTodayRange();

  const [
    todaySales,
    todayReceiptTransactions,
    todayExpenses,
    todaySupplierPayments,
    todayClosings,
    previousClosing,
    treasurySnapshot,
    unbilledServiceJobs,
    givenNotBilledPartLines,
    pendingPurchaseReturns,
    pendingSaleReturns
  ] =
    await Promise.all([
      prisma.sale.findMany({
        where: {
          shopId,
          status: SaleStatus.CONFIRMED,
          saleDate: { gte: start, lte: end }
        },
        select: {
          id: true,
          invoiceNo: true,
          serviceJobId: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      }),
      prisma.financialTransaction.findMany({
        where: {
          shopId,
          source: {
            in: [FinancialSource.SALE, FinancialSource.CUSTOMER_ADVANCE]
          },
          transactionDate: { gte: start, lte: end },
          accountHead: {
            code: {
              in: ['CASH', 'CARD', 'ONLINE_TRANSFER']
            }
          }
        },
        select: {
          id: true,
          amount: true,
          direction: true,
          accountHead: {
            select: {
              code: true
            }
          }
        }
      }),
      prisma.expense.findMany({
        where: {
          shopId,
          expenseDate: { gte: start, lte: end }
        },
        select: {
          id: true,
          amount: true
        }
      }),
      prisma.financialTransaction.findMany({
        where: {
          transactionDate: { gte: start, lte: end },
          ...buildSupplierPaymentVoucherWhere(shopId)
        },
        select: {
          id: true,
          amount: true,
          accountHead: {
            select: {
              code: true,
              parentAccountHead: {
                select: { code: true }
              }
            }
          }
        }
      }),
      prisma.dailyClosing.findMany({
        where: {
          shopId,
          closingDate: start
        },
        include: {
          createdBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          },
          approvedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          }
        },
        orderBy: [{ createdAt: 'desc' }]
      }),
      prisma.dailyClosing.findFirst({
        where: {
          shopId,
          closingDate: { lt: start },
          approvalStatus: { not: 'REJECTED' }
        },
        orderBy: [{ closingDate: 'desc' }, { createdAt: 'desc' }]
      }),
      buildTreasurySnapshot(shopId, end),
      prisma.serviceJob.findMany({
        where: {
          shopId,
          saleId: null,
          status: ServiceJobStatus.WAITING_BILL
        },
        select: {
          id: true,
          jobNo: true,
          grandTotal: true,
          customer: {
            select: {
              businessName: true,
              fullName: true
            }
          }
        },
        orderBy: [{ updatedAt: 'desc' }],
        take: 12
      }),
      prisma.serviceJobItem.findMany({
        where: {
          itemType: 'PART',
          fulfillmentStatus: ServiceJobItemFulfillmentStatus.GIVEN,
          serviceJob: {
            shopId,
            saleId: null
          }
        },
        select: {
          id: true,
          description: true,
          quantity: true,
          serviceJob: {
            select: {
              id: true,
              jobNo: true
            }
          }
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 20
      }),
      prisma.purchaseReturnRequest.findMany({
        where: {
          status: PurchaseReturnRequestStatus.REQUESTED,
          purchaseOrder: { shopId }
        },
        select: {
          id: true,
          purchaseOrderId: true,
          orderNo: true,
          ahlOrderNo: true
        },
        orderBy: [{ requestedAt: 'desc' }],
        take: 12
      }),
      prisma.saleReturnRequest.findMany({
        where: {
          status: SaleReturnRequestStatus.REQUESTED,
          sale: { shopId }
        },
        select: {
          id: true,
          sale: {
            select: {
              id: true,
              invoiceNo: true
            }
          }
        },
        orderBy: [{ requestedAt: 'desc' }],
        take: 12
      })
    ]);

  const incomeByMethod = {
    CASH: 0,
    CARD: 0,
    ONLINE_TRANSFER: 0
  };

  for (const transaction of todayReceiptTransactions) {
    const accountCode = transaction.accountHead.code;
    if (!(accountCode in incomeByMethod)) {
      continue;
    }
    const signedAmount =
      transaction.direction === FinancialDirection.CREDIT
        ? -Number(transaction.amount ?? 0)
        : Number(transaction.amount ?? 0);
    incomeByMethod[accountCode as keyof typeof incomeByMethod] += signedAmount;
  }

  const expenseTotal = roundMoney(
    todayExpenses.reduce((sum, expense) => sum + Number(expense.amount ?? 0), 0)
  );

  const previousPettyCashBalance = previousClosing
    ? roundMoney(
        Number(previousClosing.closingAmount ?? 0) -
          Number(previousClosing.transferToMMM ?? 0) -
          Number(previousClosing.transferToMHM ?? 0) -
          Number(previousClosing.transferToCashAdmin ?? 0)
      )
    : 0;
  const systemOpeningAmount = roundMoney(Math.max(previousPettyCashBalance, 0));
  const cashIncome = roundMoney(incomeByMethod.CASH);
  const cardIncome = roundMoney(incomeByMethod.CARD);
  const onlineTransferIncome = roundMoney(incomeByMethod.ONLINE_TRANSFER);
  const incomeTotal = roundMoney(cashIncome + cardIncome + onlineTransferIncome);
  const grossClosingAmount = roundMoney(systemOpeningAmount + incomeTotal - expenseTotal);

  const supplierPaymentsByAccount = {
    MMM: 0,
    MHM: 0,
    CASH: 0,
    CASH_ADMIN: 0
  };

  for (const payment of todaySupplierPayments) {
    const groupCode = resolveTreasuryGroupCode(payment.accountHead) as keyof typeof supplierPaymentsByAccount | null;
    if (!groupCode || !(groupCode in supplierPaymentsByAccount)) {
      continue;
    }
    supplierPaymentsByAccount[groupCode] += Number(payment.amount ?? 0);
  }

  const effectiveClosings = todayClosings.filter((closing) => closing.approvalStatus !== 'REJECTED');
  const todayRecordedTotal = roundMoney(
    effectiveClosings.reduce(
      (sum, closing) =>
        sum +
        Number(closing.transferToMMM ?? 0) +
        Number(closing.transferToMHM ?? 0) +
        Number(closing.transferToCashAdmin ?? 0),
      0
    )
  );
  const availableAmount = roundMoney(grossClosingAmount - todayRecordedTotal);
  const openingAmount = roundMoney(Number(openingOverride ?? availableAmount));
  const closingAmount = openingAmount;
  const pettyCashBalance = roundMoney(openingAmount);
  const latestClosing = todayClosings[0] ?? null;
  const pendingApprovalCount = todayClosings.filter((closing) => closing.approvalStatus === 'PENDING').length;
  const approvedCount = todayClosings.filter((closing) => closing.approvalStatus === 'APPROVED').length;
  const rejectedCount = todayClosings.filter((closing) => closing.approvalStatus === 'REJECTED').length;
  const serviceInvoiceCount = todaySales.filter((sale) => Boolean(sale.serviceJobId)).length;
  const counterSaleInvoiceCount = Math.max(todaySales.length - serviceInvoiceCount, 0);
  const openCreditSales = todaySales.filter((sale) => Number(sale.dueTotal ?? 0) > 0.009);
  const givenNotBilledPartsQty = roundMoney(
    givenNotBilledPartLines.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0)
  );
  const unresolvedReturnCount = pendingPurchaseReturns.length + pendingSaleReturns.length;
  const dependencyItems: Array<{
    key: string;
    severity: 'BLOCKER' | 'WARNING';
    title: string;
    count: number;
    amount?: number;
    qty?: number;
    description: string;
    refs: string[];
    openRoute?: string;
    actionLabel?: string;
  }> = [];

  if (unbilledServiceJobs.length > 0) {
    const firstJob = unbilledServiceJobs[0] ?? null;
    dependencyItems.push({
      key: 'UNBILLED_SERVICE_JOBS',
      severity: 'BLOCKER',
      title: 'Unbilled service jobs',
      count: unbilledServiceJobs.length,
      amount: roundMoney(unbilledServiceJobs.reduce((sum, job) => sum + Number(job.grandTotal ?? 0), 0)),
      description: 'Jobs are already in waiting-bill state and should be billed or intentionally held before day close.',
      refs: unbilledServiceJobs.slice(0, 5).map((job) => job.jobNo),
      openRoute: firstJob ? `/services?jobId=${firstJob.id}` : '/services',
      actionLabel: 'Open Service Billing'
    });
  }

  if (givenNotBilledPartLines.length > 0) {
    const firstLine = givenNotBilledPartLines[0] ?? null;
    dependencyItems.push({
      key: 'GIVEN_NOT_BILLED_PARTS',
      severity: 'BLOCKER',
      title: 'Given but not billed parts',
      count: givenNotBilledPartLines.length,
      qty: givenNotBilledPartsQty,
      description: 'Parts have already been given from Parts Desk but the related jobs are still not billed.',
      refs: Array.from(new Set(givenNotBilledPartLines.map((item) => item.serviceJob.jobNo))).slice(0, 5),
      openRoute: firstLine ? `/services?jobId=${firstLine.serviceJob.id}` : '/services',
      actionLabel: 'Open Parts Billing'
    });
  }

  if (openCreditSales.length > 0) {
    const firstSale = openCreditSales[0] ?? null;
    dependencyItems.push({
      key: 'OPEN_CREDIT_INVOICES',
      severity: 'WARNING',
      title: 'Open credit invoices today',
      count: openCreditSales.length,
      amount: roundMoney(openCreditSales.reduce((sum, sale) => sum + Number(sale.dueTotal ?? 0), 0)),
      description: 'These invoices are confirmed today but still carry due amounts that need receipt follow-up.',
      refs: openCreditSales.slice(0, 5).map((sale) => sale.invoiceNo),
      openRoute: firstSale
        ? `/sales?invoiceNo=${encodeURIComponent(firstSale.invoiceNo)}&highlightSaleId=${encodeURIComponent(firstSale.id)}`
        : '/sales',
      actionLabel: 'Open Sales Receipts'
    });
  }

  if (unresolvedReturnCount > 0) {
    const firstSaleReturn = pendingSaleReturns[0] ?? null;
    const firstPurchaseReturn = pendingPurchaseReturns[0] ?? null;
    dependencyItems.push({
      key: 'UNRESOLVED_RETURNS',
      severity: 'WARNING',
      title: 'Unresolved return requests',
      count: unresolvedReturnCount,
      description: 'Pending sales or purchase return requests should be reviewed so the closing picture stays clean.',
      refs: [
        ...pendingSaleReturns.slice(0, 3).map((request) => request.sale.invoiceNo),
        ...pendingPurchaseReturns
          .slice(0, 3)
          .map((request) => `${request.orderNo}${request.ahlOrderNo ? ` / ${request.ahlOrderNo}` : ''}`)
      ].slice(0, 5),
      openRoute: firstSaleReturn
        ? `/sales?invoiceNo=${encodeURIComponent(firstSaleReturn.sale.invoiceNo)}&highlightSaleId=${encodeURIComponent(firstSaleReturn.sale.id)}`
        : firstPurchaseReturn
          ? `/purchases?highlightPurchaseId=${encodeURIComponent(firstPurchaseReturn.purchaseOrderId)}`
          : '/sales',
      actionLabel: firstSaleReturn ? 'Open Sales Returns' : 'Open Purchase Returns'
    });
  }

  if (pendingApprovalCount > 0) {
    dependencyItems.push({
      key: 'TREASURY_HANDOVER_PENDING',
      severity: 'WARNING',
      title: 'Treasury handover approvals pending',
      count: pendingApprovalCount,
      description: 'Closing entries are saved, but the receipt / handover approval queue still has pending items.',
      refs: todayClosings
        .filter((closing) => closing.approvalStatus === 'PENDING')
        .slice(0, 5)
        .map((closing) => dayjs(closing.updatedAt).format('hh:mm A')),
      openRoute: '/finance#daily-closing-approval-queue',
      actionLabel: 'Review Pending Closings'
    });
  }

  const majorHeadBalances = {
    mmm: roundMoney(treasurySnapshot.groups.mmm),
    mhm: roundMoney(treasurySnapshot.groups.mhm),
    cashAdmin: roundMoney(treasurySnapshot.groups.cashAdmin),
    cashDrawer: roundMoney(treasurySnapshot.groups.cashDrawer),
    totalTracked: roundMoney(treasurySnapshot.groups.totalTracked)
  };

  return {
    closingDate: start,
    previousClosingAmount: previousClosing ? Number(previousClosing.closingAmount ?? 0) : null,
    systemOpeningAmount,
    openingAmount,
    income: {
      cash: cashIncome,
      card: cardIncome,
      onlineTransfer: onlineTransferIncome,
      total: incomeTotal
    },
    expenseTotal,
    closingAmount,
    invoiceCounts: {
      service: serviceInvoiceCount,
      sale: counterSaleInvoiceCount,
      total: todaySales.length
    },
    transfers: {
      toMMM: 0,
      toMHM: 0,
      toCashAdmin: 0,
      allocatedTotal: 0,
      unallocated: pettyCashBalance
    },
    pettyCashBalance,
    tomorrowOpeningAmount: pettyCashBalance,
    majorHeadBalances: {
      mmm: majorHeadBalances.mmm,
      mhm: majorHeadBalances.mhm,
      cashAdmin: majorHeadBalances.cashAdmin,
      cashDrawer: majorHeadBalances.cashDrawer,
      total: roundMoney(majorHeadBalances.mmm + majorHeadBalances.mhm + majorHeadBalances.cashAdmin),
      totalTracked: majorHeadBalances.totalTracked
    },
    treasuryAccounts: treasurySnapshot.accounts,
    supplierPaymentsToday: {
      mmm: roundMoney(supplierPaymentsByAccount.MMM),
      mhm: roundMoney(supplierPaymentsByAccount.MHM),
      cash: roundMoney(supplierPaymentsByAccount.CASH),
      cashAdmin: roundMoney(supplierPaymentsByAccount.CASH_ADMIN),
      total: roundMoney(
        supplierPaymentsByAccount.MMM +
          supplierPaymentsByAccount.MHM +
          supplierPaymentsByAccount.CASH +
          supplierPaymentsByAccount.CASH_ADMIN
      )
    },
    id: null,
    approvalStatus:
      pendingApprovalCount > 0
        ? 'PENDING'
        : approvedCount > 0
          ? 'APPROVED'
          : rejectedCount > 0
            ? 'REJECTED'
            : 'NOT_SAVED',
    createdByName: latestClosing?.createdBy?.fullName ?? latestClosing?.createdBy?.username ?? null,
    approvedByName: latestClosing?.approvedBy?.fullName ?? latestClosing?.approvedBy?.username ?? null,
    approvedAt: latestClosing?.approvedAt ?? null,
    notes: null,
    savedAt: latestClosing?.updatedAt ?? null,
    todayRecordedTotal,
    entryCountToday: todayClosings.length,
    pendingApprovalCount,
    approvedCount,
    rejectedCount,
    dependencyCheck: {
      blockerCount: dependencyItems.filter((item) => item.severity === 'BLOCKER').length,
      warningCount: dependencyItems.filter((item) => item.severity === 'WARNING').length,
      requiresAcknowledgement: dependencyItems.length > 0,
      items: dependencyItems
    }
  };
}

function mapPurchasePayable(order: {
  id: string;
  orderNo: string;
  status: PurchaseOrderStatus;
  orderDate: Date;
  submittedAt: Date | null;
  ahlOrderNo: string | null;
  paymentMethod: string | null;
  paymentStatus: PurchasePaymentStatus;
  totalAmount: Prisma.Decimal | number;
  returnedAmount: Prisma.Decimal | number;
  prepaymentAmount: Prisma.Decimal | number;
  supplier: {
    code: string;
    name: string;
  };
}) {
  const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);

  return {
    id: order.id,
    orderNo: order.orderNo,
    status: order.status,
    orderDate: order.orderDate,
    submittedAt: order.submittedAt,
    ahlOrderNo: order.ahlOrderNo,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    totalAmount: settlement.totalAmount,
    returnedAmount: settlement.returnedAmount,
    netAmount: settlement.netAmount,
    paidAmount: settlement.paidAmount,
    payableAmount: settlement.payableAmount,
    supplierCreditAmount: settlement.supplierCreditAmount,
    supplier: order.supplier
  };
}

function isAhlPurchaseOrder(order: {
  ahlOrderNo?: string | null;
  supplier: {
    code?: string | null;
    name?: string | null;
  };
}) {
  const ahlOrderNo = String(order.ahlOrderNo ?? '').trim();
  if (ahlOrderNo) {
    return true;
  }

  const supplierCode = String(order.supplier.code ?? '').trim().toLowerCase();
  const supplierName = String(order.supplier.name ?? '').trim().toLowerCase();
  return (
    supplierName.includes('atlas honda') ||
    supplierCode === '105234' ||
    supplierCode === '105948'
  );
}

function mapVendorPositionRow(order: {
  id: string;
  orderNo: string;
  status: PurchaseOrderStatus;
  orderDate: Date;
  submittedAt: Date | null;
  ahlOrderNo: string | null;
  paymentMethod: string | null;
  paymentStatus: PurchasePaymentStatus;
  totalAmount: Prisma.Decimal | number;
  returnedAmount: Prisma.Decimal | number;
  prepaymentAmount: Prisma.Decimal | number;
  supplier: {
    code: string;
    name: string;
  };
  items: Array<{
    quantity: number;
    receivedQty: number;
    returnedQty: number;
  }>;
  deliveries: Array<{
    doNo: string;
    receivedAt: Date;
  }>;
}) {
  const settlement = calculatePurchaseSettlement(order.totalAmount, order.returnedAmount, order.prepaymentAmount);
  const orderedQty = order.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
  const receivedQty = order.items.reduce((sum, item) => sum + Number(item.receivedQty ?? 0), 0);
  const returnedQty = order.items.reduce((sum, item) => sum + Number(item.returnedQty ?? 0), 0);
  const pendingQty = Math.max(orderedQty - receivedQty, 0);
  const netReceivedQty = Math.max(receivedQty - returnedQty, 0);
  const sortedDeliveries = [...order.deliveries].sort((left, right) => right.receivedAt.getTime() - left.receivedAt.getTime());
  const latestDelivery = sortedDeliveries[0] ?? null;

  let receiveStatus: 'NOT_RECEIVED' | 'PARTIAL' | 'RECEIVED' | 'RETURNED' = 'NOT_RECEIVED';
  if (netReceivedQty <= 0 && returnedQty > 0) {
    receiveStatus = 'RETURNED';
  } else if (receivedQty <= 0) {
    receiveStatus = 'NOT_RECEIVED';
  } else if (pendingQty > 0) {
    receiveStatus = 'PARTIAL';
  } else {
    receiveStatus = 'RECEIVED';
  }

  return {
    id: order.id,
    orderNo: order.orderNo,
    status: order.status,
    orderDate: order.orderDate,
    submittedAt: order.submittedAt,
    ahlOrderNo: order.ahlOrderNo,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    totalAmount: settlement.totalAmount,
    returnedAmount: settlement.returnedAmount,
    netAmount: settlement.netAmount,
    paidAmount: settlement.paidAmount,
    payableAmount: settlement.payableAmount,
    supplierCreditAmount: settlement.supplierCreditAmount,
    orderedQty,
    receivedQty,
    returnedQty,
    netReceivedQty,
    pendingQty,
    deliveryCount: order.deliveries.length,
    lastDoNo: latestDelivery?.doNo ?? null,
    lastReceivedAt: latestDelivery?.receivedAt ?? null,
    receiveStatus,
    isAhl: isAhlPurchaseOrder(order),
    supplier: order.supplier
  };
}

function mapDailyClosingRow(closing: {
  id: string;
  closingDate: Date;
  openingAmount: Prisma.Decimal | number;
  incomeTotal: Prisma.Decimal | number;
  expenseTotal: Prisma.Decimal | number;
  closingAmount: Prisma.Decimal | number;
  transferToMMM: Prisma.Decimal | number;
  transferToMHM: Prisma.Decimal | number;
  transferToCashAdmin: Prisma.Decimal | number;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  notes: string | null;
  reviewNotes?: string | null;
  updatedAt: Date;
  createdBy?: { username?: string | null; fullName?: string | null } | null;
  approvedBy?: { username?: string | null; fullName?: string | null } | null;
  approvedAt?: Date | null;
}) {
  const closingAmount = Number(closing.closingAmount ?? 0);
  const transferToMMM = Number(closing.transferToMMM ?? 0);
  const transferToMHM = Number(closing.transferToMHM ?? 0);
  const transferToCashAdmin = Number(closing.transferToCashAdmin ?? 0);
  const allocatedTotal = roundMoney(transferToMMM + transferToMHM + transferToCashAdmin);
  const pettyCashBalance = roundMoney(closingAmount - allocatedTotal);

  return {
    id: closing.id,
    closingDate: closing.closingDate,
    openingAmount: Number(closing.openingAmount ?? 0),
    incomeTotal: Number(closing.incomeTotal ?? 0),
    expenseTotal: Number(closing.expenseTotal ?? 0),
    closingAmount,
    transferToMMM,
    transferToMHM,
    transferToCashAdmin,
    allocatedTotal,
    pettyCashBalance,
    approvalStatus: closing.approvalStatus,
    notes: closing.notes,
    reviewNotes: closing.reviewNotes ?? null,
    savedAt: closing.updatedAt,
    createdByName: closing.createdBy?.fullName ?? closing.createdBy?.username ?? null,
    approvedByName: closing.approvedBy?.fullName ?? closing.approvedBy?.username ?? null,
    approvedAt: closing.approvedAt ?? null
  };
}

function describeLedgerBalance(balance: number) {
  if (balance > 0.009) {
    return 'DR';
  }
  if (balance < -0.009) {
    return 'CR';
  }
  return '-';
}

async function getCustomerLedgerRows(shopId: string, q?: string) {
  const searchTerm = q?.trim();
  const searchFilters: Prisma.CustomerWhereInput[] = searchTerm
    ? [
        { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
        { businessName: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
        { fullName: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
        { phone: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
        { region: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } }
      ]
    : [];
  const customers = await prisma.customer.findMany({
    where: {
      shopId,
      AND: [
        {
          OR: [
            {
              sales: {
                some: {
                  status: SaleStatus.CONFIRMED
                }
              }
            },
            {
              customerAdvancePayments: {
                some: {}
              }
            }
          ]
        },
        ...(searchFilters.length > 0
          ? [
              {
                OR: searchFilters
              }
            ]
          : [])
      ]
    },
    select: {
      id: true,
      code: true,
      businessName: true,
      fullName: true,
      phone: true,
      region: true,
      isArchived: true,
      sales: {
        where: { status: SaleStatus.CONFIRMED },
        select: {
          id: true,
          saleDate: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true,
          payments: {
            select: {
              id: true,
              paymentDate: true,
              paymentMethod: true,
              amount: true
            }
          }
        },
        orderBy: { saleDate: 'desc' }
      },
      customerAdvancePayments: {
        select: {
          id: true,
          paymentDate: true,
          amount: true
        },
        orderBy: { paymentDate: 'desc' }
      }
    },
    orderBy: [{ businessName: 'asc' }, { fullName: 'asc' }]
  });

  const paymentIds = customers.flatMap((customer) => customer.sales.flatMap((sale) => sale.payments.map((payment) => payment.id)));
  const advanceIds = customers.flatMap((customer) => customer.customerAdvancePayments.map((advance) => advance.id));
  const [paymentCancellationMap, advanceCancellationMap] = await Promise.all([
    getLatestVoucherCancellationMap(prisma, VoucherCancellationType.CUSTOMER_PAYMENT, paymentIds),
    getLatestVoucherCancellationMap(prisma, VoucherCancellationType.CUSTOMER_ADVANCE, advanceIds)
  ]);

  return customers
    .map((customer) => {
    let paymentCount = 0;
    let billedTotal = 0;
    let paymentTotal = 0;
    let advanceTotal = 0;
    let dueTotal = 0;
    let lastPaymentDate: Date | null = null;

    for (const sale of customer.sales) {
      billedTotal += Number(sale.netTotal ?? 0);
      dueTotal += Number(sale.dueTotal ?? 0);
      const activePayments = sale.payments.filter(
        (payment) => paymentCancellationMap.get(payment.id)?.status !== VoucherCancellationStatus.APPROVED
      );
      paymentCount += activePayments.length;

      for (const payment of activePayments) {
        paymentTotal += Number(payment.amount ?? 0);
        if (!lastPaymentDate || payment.paymentDate > lastPaymentDate) {
          lastPaymentDate = payment.paymentDate;
        }
      }
    }

    for (const advance of customer.customerAdvancePayments) {
      if (advanceCancellationMap.get(advance.id)?.status === VoucherCancellationStatus.APPROVED) {
        continue;
      }
      advanceTotal += Number(advance.amount ?? 0);
      paymentCount += 1;
      if (!lastPaymentDate || advance.paymentDate > lastPaymentDate) {
        lastPaymentDate = advance.paymentDate;
      }
    }

    const lastInvoiceDate = customer.sales[0]?.saleDate ?? null;
    const lastActivityDate =
      lastPaymentDate && (!lastInvoiceDate || lastPaymentDate > lastInvoiceDate) ? lastPaymentDate : lastInvoiceDate;
    const creditTotal = roundMoney(paymentTotal + advanceTotal);
    const closingBalance = roundMoney(billedTotal - creditTotal);

    return {
      customerId: customer.id,
      code: customer.code,
      businessName: customer.businessName,
      fullName: customer.fullName,
      phone: customer.phone,
      region: customer.region,
      isArchived: customer.isArchived,
      invoiceCount: customer.sales.length,
      paymentCount,
      billedTotal: roundMoney(billedTotal),
      paidTotal: creditTotal,
      dueTotal: roundMoney(dueTotal),
      openingBalance: 0,
      debitTotal: roundMoney(billedTotal),
      creditTotal,
      closingBalance,
      balanceSide: describeLedgerBalance(closingBalance),
      lastInvoiceDate,
      lastPaymentDate,
      lastActivityDate
    };
  })
    .filter((row) => row.invoiceCount > 0 || row.paymentCount > 0 || Math.abs(Number(row.closingBalance ?? 0)) > 0.009);
}

async function getCustomerLedgerDetail(shopId: string, customerId: string) {
  const customer = await prisma.customer.findFirst({
    where: {
      id: customerId,
      shopId
    },
    select: {
      id: true,
      code: true,
      businessName: true,
      fullName: true,
      phone: true,
      address: true,
      region: true,
      salesManagerName: true,
      isArchived: true,
      sales: {
        where: { status: SaleStatus.CONFIRMED },
        include: {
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
          payments: {
            include: {
              createdBy: {
                select: { id: true, username: true, fullName: true }
              }
            },
            orderBy: { paymentDate: 'desc' }
          },
          createdBy: {
            select: { id: true, username: true, fullName: true }
          }
        },
        orderBy: { saleDate: 'desc' }
      },
      customerAdvancePayments: {
        include: {
          createdBy: {
            select: { id: true, username: true, fullName: true }
          },
          receivedIntoAccountHead: {
            select: { id: true, code: true, name: true }
          }
        },
        orderBy: { paymentDate: 'desc' }
      }
    }
  });

  if (!customer) {
    throw new HttpError(404, 'Customer ledger not found for selected shop');
  }

  const paymentIds = customer.sales.flatMap((sale) => sale.payments.map((payment) => payment.id));
  const advanceIds = customer.customerAdvancePayments.map((advance) => advance.id);
  const [paymentCancellationMap, advanceCancellationMap] = await Promise.all([
    getLatestVoucherCancellationMap(prisma, VoucherCancellationType.CUSTOMER_PAYMENT, paymentIds),
    getLatestVoucherCancellationMap(prisma, VoucherCancellationType.CUSTOMER_ADVANCE, advanceIds)
  ]);

  const payments = customer.sales.flatMap((sale) =>
    sale.payments
      .filter((payment) => paymentCancellationMap.get(payment.id)?.status !== VoucherCancellationStatus.APPROVED)
      .map((payment) => ({
        id: payment.id,
        saleId: sale.id,
        voucherNo: payment.voucherNo,
        manualBookNo: payment.manualBookNo,
        manualPageNo: payment.manualPageNo,
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        amount: Number(payment.amount ?? 0),
        notes: payment.notes,
        invoiceNo: sale.invoiceNo,
        createdBy: payment.createdBy
      }))
  );
  const advances = customer.customerAdvancePayments
    .filter((advance) => advanceCancellationMap.get(advance.id)?.status !== VoucherCancellationStatus.APPROVED)
    .map((advance) => ({
      id: advance.id,
      receiptNo: advance.receiptNo,
      paymentDate: advance.paymentDate,
      paymentMethod: advance.paymentMethod,
      manualBookNo: advance.manualBookNo,
      manualPageNo: advance.manualPageNo,
      amount: Number(advance.amount ?? 0),
      notes: advance.notes,
      receivedIntoAccountHead: advance.receivedIntoAccountHead,
      createdBy: advance.createdBy
    }));

  const billedTotal = customer.sales.reduce((sum, sale) => sum + Number(sale.netTotal ?? 0), 0);
  const paidTotal = payments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0);
  const advanceTotal = advances.reduce((sum, advance) => sum + Number(advance.amount ?? 0), 0);
  const dueTotal = customer.sales.reduce((sum, sale) => sum + Number(sale.dueTotal ?? 0), 0);

  const ledgerEntries = [
    ...customer.sales.map((sale) => ({
      key: `sale-${sale.id}`,
      entryDate: sale.saleDate,
      refNo: sale.invoiceNo,
      particulars: `Invoice ${sale.invoiceNo}`,
      debit: roundMoney(Number(sale.netTotal ?? 0)),
      credit: 0,
      entryType: 'INVOICE',
      notes: sale.notes || null
    })),
    ...payments.map((payment) => ({
      key: `payment-${payment.id}`,
      entryDate: payment.paymentDate,
      refNo: payment.voucherNo,
      particulars: `Payment ${payment.voucherNo} against ${payment.invoiceNo}`,
      debit: 0,
      credit: roundMoney(Number(payment.amount ?? 0)),
      entryType: 'PAYMENT',
      notes: payment.notes || null
    })),
    ...advances.map((advance) => ({
      key: `advance-${advance.id}`,
      entryDate: advance.paymentDate,
      refNo: advance.receiptNo,
      particulars: `Advance receipt ${advance.receiptNo}`,
      debit: 0,
      credit: roundMoney(Number(advance.amount ?? 0)),
      entryType: 'ADVANCE',
      notes: advance.notes || null
    }))
  ].sort((first, second) => {
    const dateDiff = first.entryDate.getTime() - second.entryDate.getTime();
    if (dateDiff !== 0) {
      return dateDiff;
    }
    return first.entryType.localeCompare(second.entryType);
  });

  let runningBalance = 0;
  const runningEntries = ledgerEntries.map((entry) => {
    const openingBalance = roundMoney(runningBalance);
    runningBalance = roundMoney(runningBalance + entry.debit - entry.credit);
    const closingBalance = roundMoney(runningBalance);

    return {
      ...entry,
      openingBalance,
      closingBalance,
      balanceSide: describeLedgerBalance(closingBalance)
    };
  });

  return {
    customer: {
      id: customer.id,
      code: customer.code,
      businessName: customer.businessName,
      fullName: customer.fullName,
      phone: customer.phone,
      address: customer.address,
      region: customer.region,
      salesManagerName: customer.salesManagerName,
      isArchived: customer.isArchived
    },
    summary: {
      invoiceCount: customer.sales.length,
      paymentCount: payments.length + advances.length,
      billedTotal: roundMoney(billedTotal),
      paidTotal: roundMoney(paidTotal + advanceTotal),
      dueTotal: roundMoney(dueTotal),
      openingBalance: 0,
      debitTotal: roundMoney(billedTotal),
      creditTotal: roundMoney(paidTotal + advanceTotal),
      closingBalance: roundMoney(billedTotal - paidTotal - advanceTotal),
      balanceSide: describeLedgerBalance(roundMoney(billedTotal - paidTotal - advanceTotal)),
      lastInvoiceDate: customer.sales[0]?.saleDate ?? null,
      lastPaymentDate: [...payments, ...advances].reduce<Date | null>((latest, payment) => {
        if (!latest || payment.paymentDate > latest) {
          return payment.paymentDate;
        }
        return latest;
      }, null)
    },
    entries: runningEntries,
    invoices: customer.sales.map((sale) => ({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      saleDate: sale.saleDate,
      pricingMode: sale.pricingMode,
      paymentMethod: sale.paymentMethod,
      netTotal: Number(sale.netTotal ?? 0),
      paidTotal: Number(sale.paidTotal ?? 0),
      dueTotal: Number(sale.dueTotal ?? 0),
      notes: sale.notes,
      createdBy: sale.createdBy,
      items: sale.items.map((item) => ({
        id: item.id,
        description: item.description,
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice ?? 0),
        lineTotal: Number(item.lineTotal ?? 0),
        discount: Number(item.discount ?? 0),
        part: item.part
      }))
    })),
    payments: payments
      .sort((first, second) => second.paymentDate.getTime() - first.paymentDate.getTime())
      .map((payment) => ({
        ...payment
      })),
    advances: advances
      .sort((first, second) => second.paymentDate.getTime() - first.paymentDate.getTime())
      .map((advance) => ({
        ...advance
      }))
  };
}

export const financeRouter = Router();
financeRouter.use(authRequired);

function assertFinanceCapability(
  req: Request,
  key: string,
  message = 'This finance action is not allowed for the current control profile.'
) {
  if (req.user?.roles.includes('System Admin')) {
    return;
  }

  if (hasFinanceAccess(req.user?.financeAccess, key)) {
    return;
  }

  throw new HttpError(403, message);
}

function assertFinanceCapabilityAny(
  req: Request,
  keys: string[],
  message = 'This finance action is not allowed for the current control profile.'
) {
  if (req.user?.roles.includes('System Admin')) {
    return;
  }

  if (keys.some((key) => hasFinanceAccess(req.user?.financeAccess, key))) {
    return;
  }

  throw new HttpError(403, message);
}

function voucherCancellationApprovalKeyForType(voucherType: VoucherCancellationType) {
  switch (voucherType) {
    case VoucherCancellationType.CUSTOMER_PAYMENT:
      return 'voucher-cancellation-customer-payment';
    case VoucherCancellationType.CUSTOMER_ADVANCE:
      return 'voucher-cancellation-customer-advance';
    case VoucherCancellationType.SUPPLIER_PAYMENT:
      return 'voucher-cancellation-supplier-payment';
    default:
      return 'voucher-cancellation';
  }
}

function assertVoucherCancellationReviewAccess(req: Request, voucherType: VoucherCancellationType) {
  if (req.user?.roles.includes('System Admin')) {
    return;
  }

  if (hasApprovalAccess(req.user?.approvalAccess, 'voucher-cancellation')) {
    return;
  }

  const specificKey = voucherCancellationApprovalKeyForType(voucherType);
  if (hasApprovalAccess(req.user?.approvalAccess, specificKey)) {
    return;
  }

  throw new HttpError(
    403,
    `Voucher cancellation approval is restricted to approvers with ${specificKey.replaceAll('-', ' ')} queue access.`
  );
}

function renderFinanceA4StatusNotice(status?: { kind: 'warning' | 'muted'; text: string } | null): string {
  if (!status) {
    return '';
  }

  return `<div class="erp-a4-status erp-a4-status--${status.kind}">${escapeHtml(status.text)}</div>`;
}

function renderFinanceA4Watermark(text?: string | null): string {
  if (!text) {
    return '';
  }

  return `<div class="erp-a4-watermark"><span>${escapeHtml(text)}</span></div>`;
}

financeRouter.get(
  '/account-heads',
  validateQuery(accountHeadListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, lookup } = req.query as z.infer<typeof accountHeadListQuerySchema>;
    assertShopAccess(req, shopId);

    const heads = await loadStructuredAccountHeads(shopId);

    res.json(
      lookup
        ? heads.map((head) => ({
            id: head.id,
            code: head.code,
            name: head.name,
            type: head.type,
            parentAccountHeadId: head.parentAccountHeadId,
            hierarchy: head.hierarchy,
            postingAllowed: head.postingAllowed
          }))
        : heads
    );
  })
);

financeRouter.get(
  '/system-account-mappings',
  requireRole(['System Admin'], 'Finance setup mappings are restricted to System Admin'),
  asyncHandler(async (_req, res) => {
    res.json(SYSTEM_ACCOUNT_MAPPINGS);
  })
);

financeRouter.get(
  '/integrity-monitor',
  requireRole(['System Admin'], 'Finance integrity monitor is restricted to System Admin'),
  validateQuery(financeIntegrityQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, days } = req.query as z.infer<typeof financeIntegrityQuerySchema>;
    assertShopAccess(req, shopId);

    const rangeStart = dayjs().subtract(days - 1, 'day').startOf('day').toDate();
    const rows = await prisma.financialTransaction.findMany({
      where: {
        shopId,
        transactionDate: { gte: rangeStart }
      },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        transactionNo: true,
        transactionDate: true,
        postingGroupId: true,
        source: true,
        sourceRefId: true,
        direction: true,
        amount: true,
        description: true,
        accountHead: {
          select: {
            code: true,
            name: true
          }
        },
        createdBy: {
          select: {
            username: true,
            fullName: true
          }
        }
      },
      take: 4000
    });

    const grouped = new Map<
      string,
      Array<{
        id: string;
        transactionNo: string;
        transactionDate: Date;
        source: FinancialSource;
        sourceRefId: string | null;
        direction: FinancialDirection;
        amount: Prisma.Decimal;
        description: string;
        accountHead: { code: string; name: string };
        createdBy: { username: string | null; fullName: string | null } | null;
      }>
    >();
    const ungroupedRows: typeof rows = [];

    for (const row of rows) {
      if (!row.postingGroupId) {
        ungroupedRows.push(row);
        continue;
      }
      const bucket = grouped.get(row.postingGroupId) ?? [];
      bucket.push(row);
      grouped.set(row.postingGroupId, bucket);
    }

    const problemGroups = Array.from(grouped.entries())
      .map(([postingGroupId, entries]) => {
        const debitTotal = entries
          .filter((entry) => entry.direction === FinancialDirection.DEBIT)
          .reduce((sum, entry) => sum + Number(entry.amount ?? 0), 0);
        const creditTotal = entries
          .filter((entry) => entry.direction === FinancialDirection.CREDIT)
          .reduce((sum, entry) => sum + Number(entry.amount ?? 0), 0);
        const sourceSet = new Set(entries.map((entry) => entry.source));
        const referenceSet = new Set(entries.map((entry) => entry.sourceRefId ?? 'NONE'));
        const issueFlags: string[] = [];

        if (entries.length < 2) {
          issueFlags.push('SINGLE_LINE');
        }
        if (debitTotal <= 0 || creditTotal <= 0) {
          issueFlags.push('ONE_SIDED');
        }
        if (Math.abs(debitTotal - creditTotal) > 0.005) {
          issueFlags.push('UNBALANCED');
        }
        if (sourceSet.size > 1 || referenceSet.size > 1) {
          issueFlags.push('MIXED_REFERENCE');
        }

        return {
          postingGroupId,
          transactionDate: entries[0]?.transactionDate ?? null,
          source: entries[0]?.source ?? null,
          sourceRefId: entries[0]?.sourceRefId ?? null,
          debitTotal,
          creditTotal,
          lineCount: entries.length,
          issueFlags,
          rows: entries.map((entry) => ({
            id: entry.id,
            transactionNo: entry.transactionNo,
            direction: entry.direction,
            amount: Number(entry.amount ?? 0),
            description: entry.description,
            accountHead: entry.accountHead,
            createdBy: entry.createdBy
          }))
        };
      })
      .filter((group) => group.issueFlags.length > 0)
      .sort((left, right) => {
        const leftTime = left.transactionDate ? new Date(left.transactionDate).getTime() : 0;
        const rightTime = right.transactionDate ? new Date(right.transactionDate).getTime() : 0;
        return rightTime - leftTime;
      });

    const balancedGroupCount = grouped.size - problemGroups.length;

    res.json({
      summary: {
        days,
        rangeStart,
        transactionCount: rows.length,
        groupedTransactionCount: rows.length - ungroupedRows.length,
        ungroupedTransactionCount: ungroupedRows.length,
        postingGroupCount: grouped.size,
        balancedGroupCount,
        problemGroupCount: problemGroups.length,
        singleLineGroupCount: problemGroups.filter((group) => group.issueFlags.includes('SINGLE_LINE')).length,
        oneSidedGroupCount: problemGroups.filter((group) => group.issueFlags.includes('ONE_SIDED')).length,
        unbalancedGroupCount: problemGroups.filter((group) => group.issueFlags.includes('UNBALANCED')).length,
        mixedReferenceGroupCount: problemGroups.filter((group) => group.issueFlags.includes('MIXED_REFERENCE')).length
      },
      ungroupedRows: ungroupedRows.slice(0, 20).map((row) => ({
        id: row.id,
        transactionNo: row.transactionNo,
        transactionDate: row.transactionDate,
        source: row.source,
        sourceRefId: row.sourceRefId,
        direction: row.direction,
        amount: Number(row.amount ?? 0),
        description: row.description,
        accountHead: row.accountHead,
        createdBy: row.createdBy
      })),
      problemGroups: problemGroups.slice(0, 20)
    });
  })
);

financeRouter.get(
  '/expense-context',
  validateQuery(expenseContextQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof expenseContextQuerySchema>;
    await assertMainStoreFinanceAccess(req);

    const mainShop = await getMainStoreShop(prisma);
    const headsPromise = loadStructuredAccountHeads(shopId);
    const treasurySnapshotPromise = ensureIndustryChartOfAccounts(prisma, mainShop.id).then(() =>
      buildTreasurySnapshot(mainShop.id, new Date())
    );

    const [shop, heads, treasurySnapshot] = await Promise.all([
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { id: true, code: true, name: true }
      }),
      headsPromise,
      treasurySnapshotPromise
    ]);

    res.json({
      shop,
      fundingShop: mainShop,
      heads,
      treasuryAccounts: treasurySnapshot.accounts.filter(
        (account) => account.groupCode === 'CASH' || account.groupCode === 'CASH_ADMIN'
      )
    });
  })
);

financeRouter.get(
  '/managed-shop-context',
  validateQuery(expenseContextQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof expenseContextQuerySchema>;
    await assertMainStoreFinanceAccess(req);
    const headsPromise = loadStructuredAccountHeads(shopId);
    const treasurySnapshotPromise = ensureIndustryChartOfAccounts(prisma, shopId).then(() =>
      buildTreasurySnapshot(shopId, new Date())
    );

    const [shop, heads, treasurySnapshot, orders] = await Promise.all([
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { id: true, code: true, name: true }
      }),
      headsPromise,
      treasurySnapshotPromise,
      prisma.purchaseOrder.findMany({
        where: {
          shopId,
          status: {
            in: [
              PurchaseOrderStatus.SUBMITTED,
              PurchaseOrderStatus.ORDERED,
              PurchaseOrderStatus.PARTIALLY_RECEIVED,
              PurchaseOrderStatus.RECEIVED
            ]
          }
        },
        include: {
          supplier: true
        },
        orderBy: [{ submittedAt: 'desc' }, { orderDate: 'desc' }]
      })
    ]);

    const payables = orders
      .map(mapPurchasePayable)
      .filter((row) => row.payableAmount > 0 || row.supplierCreditAmount > 0);

    res.json({
      shop,
      heads,
      treasuryAccounts: treasurySnapshot.accounts,
      payables
    });
  })
);

financeRouter.get(
  '/manual-voucher-modules/:moduleKey',
  validateQuery(expenseContextQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof expenseContextQuerySchema>;
    const moduleKey = String(req.params.moduleKey || '').trim().toLowerCase();
    assertShopAccess(req, shopId);

    if (!Object.values(MANUAL_VOUCHER_MODULES).some((moduleRow) => moduleRow.key === moduleKey)) {
      throw new HttpError(400, 'Invalid manual voucher module key.');
    }

    const state = await getManualVoucherModuleState(prisma, shopId, moduleKey);
    res.json(state);
  })
);

financeRouter.put(
  '/manual-voucher-modules/:moduleKey',
  requireRole(['System Admin'], 'Manual voucher book assignment is restricted to System Admin'),
  validateBody(manualVoucherAssignmentSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-setup-manual-voucher-books', 'Manual voucher book assignment is not allowed for this control profile.');
    const moduleKey = String(req.params.moduleKey || '').trim().toLowerCase();
    assertShopAccess(req, req.body.shopId);

    if (!Object.values(MANUAL_VOUCHER_MODULES).some((moduleRow) => moduleRow.key === moduleKey)) {
      throw new HttpError(400, 'Invalid manual voucher module key.');
    }

    const updated = await prisma.manualVoucherModuleSequence.upsert({
      where: {
        shopId_moduleKey: {
          shopId: req.body.shopId,
          moduleKey
        }
      },
      update: {
        initialized: true,
        nextBookNo: req.body.manualBookNo,
        nextPageNo: req.body.manualPageNo,
        updatedById: req.user?.id
      },
      create: {
        shopId: req.body.shopId,
        moduleKey,
        initialized: true,
        nextBookNo: req.body.manualBookNo,
        nextPageNo: req.body.manualPageNo,
        updatedById: req.user?.id
      }
    });

    await audit(prisma, {
      shopId: req.body.shopId,
      userId: req.user?.id,
      action: 'UPSERT',
      entity: 'ManualVoucherModuleSequence',
      entityId: updated.id,
      details: {
        moduleKey,
        manualBookNo: req.body.manualBookNo,
        manualPageNo: req.body.manualPageNo
      }
    });

    res.json(await getManualVoucherModuleState(prisma, req.body.shopId, moduleKey));
  })
);

financeRouter.get(
  '/customer-advance-context',
  validateQuery(customerAdvanceContextQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof customerAdvanceContextQuerySchema>;
    await assertMainStoreFinanceAccess(req);

    const mainShop = await getMainStoreShop(prisma);

    await Promise.all([
      ensureSystemAccountHead(prisma, shopId, 'CUSTOMER_ADVANCE'),
      ensureSystemAccountHead(prisma, mainShop.id, 'CASH'),
      ensureSystemAccountHead(prisma, mainShop.id, 'CARD'),
      ensureSystemAccountHead(prisma, mainShop.id, 'ONLINE_TRANSFER')
    ]);

    const [shop, customers, fundingAccounts, receiptVoucherState] = await Promise.all([
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { id: true, code: true, name: true }
      }),
      prisma.customer.findMany({
        where: {
          shopId,
          isArchived: false
        },
        select: {
          id: true,
          code: true,
          businessName: true,
          fullName: true,
          phone: true
        },
        orderBy: [{ businessName: 'asc' }, { fullName: 'asc' }]
      }),
      prisma.accountHead.findMany({
        where: {
          shopId: mainShop.id,
          code: {
            in: ['CASH', 'CARD', 'ONLINE_TRANSFER']
          }
        },
        orderBy: { code: 'asc' }
      }),
      getManualVoucherModuleState(prisma, shopId, MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key)
    ]);

    res.json({
      shop,
      fundingShop: mainShop,
      customers,
      fundingAccounts,
      receiptVoucherState
    });
  })
);

financeRouter.post(
  '/account-heads',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  requireRole(['System Admin'], 'Account head creation requires System Admin approval'),
  validateBody(accountHeadSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-setup-account-heads', 'Account head creation is not allowed for this control profile.');
    await assertMainStoreFinanceAccess(req);

    const normalizedCode = req.body.code.trim().toUpperCase();
    const normalizedName = req.body.name.trim();
    let parentAccountHeadId: string | null = req.body.parentAccountHeadId ?? null;

    await ensureIndustryChartOfAccounts(prisma, req.body.shopId);

    const existingHeads = buildStructuredAccountHeadRows(
      await prisma.accountHead.findMany({
        where: { shopId: req.body.shopId },
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          isSystem: true,
          parentAccountHeadId: true
        }
      })
    );

    if (parentAccountHeadId) {
      const parent = existingHeads.find((head) => head.id === parentAccountHeadId) ?? null;

      if (!parent) {
        throw new HttpError(404, 'Selected parent account head was not found in this shop.');
      }

      if (parent.hierarchy.level >= 4) {
        throw new HttpError(400, 'Chart of Accounts supports up to 4 levels only.');
      }

      if (parent.type !== req.body.type) {
        throw new HttpError(400, 'Child account head type must match the selected parent head type.');
      }
    }

    if (normalizedCode in SYSTEM_ACCOUNT_HEADS && parentAccountHeadId) {
      throw new HttpError(400, 'System account head codes cannot be reused as subaccounts.');
    }

    const head = await prisma.accountHead.create({
      data: {
        shopId: req.body.shopId,
        parentAccountHeadId,
        code: normalizedCode,
        name: normalizedName,
        type: req.body.type,
        isSystem: false
      }
    });
    res.status(201).json(head);
  })
);

financeRouter.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-ledgers-view', 'Ledger visibility is not allowed for this control profile.');
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const txns = await prisma.financialTransaction.findMany({
      where: { shopId },
      include: {
        accountHead: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      },
      orderBy: { transactionDate: 'desc' }
    });

    res.json(txns);
  })
);

financeRouter.get(
  '/customer-ledgers',
  validateQuery(customerLedgerListQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-ledgers-view', 'Customer ledger visibility is not allowed for this control profile.');
    const { shopId, q } = req.query as z.infer<typeof customerLedgerListQuerySchema>;
    assertShopAccess(req, shopId);

    const rows = await getCustomerLedgerRows(shopId, q);
    res.json(rows);
  })
);

financeRouter.get(
  '/customer-ledgers/:customerId',
  validateQuery(customerLedgerDetailQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-ledgers-view', 'Customer ledger visibility is not allowed for this control profile.');
    const { shopId } = req.query as z.infer<typeof customerLedgerDetailQuerySchema>;
    assertShopAccess(req, shopId);

    const detail = await getCustomerLedgerDetail(shopId, req.params.customerId);
    res.json(detail);
  })
);

financeRouter.get(
  '/customer-ledgers-summary/print',
  validateQuery(customerLedgerListQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-ledgers-view', 'Customer ledger printing is not allowed for this control profile.');
    const { shopId, q } = req.query as z.infer<typeof customerLedgerListQuerySchema>;
    assertShopAccess(req, shopId);

    const [rows, shop] = await Promise.all([
      getCustomerLedgerRows(shopId, q),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: {
          code: true,
          name: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
      })
    ]);

    const creditRows = rows.filter((row) => Number(row.closingBalance ?? row.dueTotal ?? 0) > 0.009);
    const totals = creditRows.reduce(
      (acc, row) => {
        acc.debit += Number(row.debitTotal ?? 0);
        acc.credit += Number(row.creditTotal ?? 0);
        acc.closing += Number(row.closingBalance ?? 0);
        return acc;
      },
      { debit: 0, credit: 0, closing: 0 }
    );

    const rowHtml =
      creditRows.length > 0
        ? creditRows
            .map(
              (row) => `
        <tr>
          <td>${escapeHtml(row.code)}</td>
          <td>${escapeHtml(row.businessName || row.fullName)}</td>
          <td>${escapeHtml(row.lastActivityDate ? dayjs(row.lastActivityDate).format('DD MMM YYYY') : '-')}</td>
          <td style="text-align:right;">${Number(row.openingBalance ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.debitTotal ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.creditTotal ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.closingBalance ?? 0).toFixed(2)}</td>
          <td>${escapeHtml(row.balanceSide ?? '-')}</td>
        </tr>`
            )
            .join('')
        : '<tr><td colspan="8">No credit-ledger customers found for the current filter.</td></tr>';

    const body = [
      renderA4Panel(
        'Scope & Filter',
        renderA4MetaTable([
          [
            { label: 'Shop', value: `${shop.code} - ${shop.name}` },
            { label: 'Filter', value: q?.trim() || 'All credit customers' }
          ],
          [
            { label: 'Customers', value: String(creditRows.length) },
            { label: 'Balance Side', value: describeLedgerBalance(totals.closing) }
          ]
        ])
      ),
      renderA4Panel(
        'Credit Ledger Customers',
        `
          <table class="erp-a4-data-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Customer</th>
                <th>Last Date</th>
                <th class="num">Opening</th>
                <th class="num">Debit</th>
                <th class="num">Credit</th>
                <th class="num">Closing</th>
                <th>Side</th>
              </tr>
            </thead>
            <tbody>
              ${rowHtml}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="4">Total</td>
                <td class="num">${totals.debit.toFixed(2)}</td>
                <td class="num">${totals.credit.toFixed(2)}</td>
                <td class="num">${totals.closing.toFixed(2)}</td>
                <td>${escapeHtml(describeLedgerBalance(totals.closing))}</td>
              </tr>
            </tfoot>
          </table>
          <div class="erp-a4-note">Opening is 0 for this all-time summary. Debit represents invoiced amount, credit represents received amount plus advance receipts.</div>
        `
      )
    ].join('');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderA4ReportDocument({
        documentTitle: 'Customer Ledger Summary',
        documentRef: shop.code,
        heroEyebrow: 'Finance Report',
        heroBadge: 'Credit Ledger',
        brand: buildA4PrintBrandProfile(shop, shop.name),
        summaryCards: [
          { label: 'Customers', value: String(creditRows.length) },
          { label: 'Debit', value: totals.debit.toFixed(2) },
          { label: 'Credit', value: totals.credit.toFixed(2) },
          {
            label: 'Closing Receivable',
            value: totals.closing.toFixed(2),
            tone: totals.closing > 0 ? 'warning' : 'success'
          }
        ],
        bodyHtml: body
      })
    );
  })
);

financeRouter.get(
  '/customer-ledgers/:customerId/print',
  validateQuery(customerLedgerDetailQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-ledgers-view', 'Customer ledger printing is not allowed for this control profile.');
    const { shopId } = req.query as z.infer<typeof customerLedgerDetailQuerySchema>;
    assertShopAccess(req, shopId);

    const [detail, shop] = await Promise.all([
      getCustomerLedgerDetail(shopId, req.params.customerId),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: {
          code: true,
          name: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
      })
    ]);

    const rowsHtml =
      detail.entries.length > 0
        ? detail.entries
            .map(
              (entry) => `
        <tr>
          <td>${escapeHtml(dayjs(entry.entryDate).format('DD MMM YYYY'))}</td>
          <td>${escapeHtml(entry.refNo)}</td>
          <td>${escapeHtml(entry.particulars)}</td>
          <td style="text-align:right;">${Number(entry.openingBalance ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.debit ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.credit ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.closingBalance ?? 0).toFixed(2)}</td>
          <td>${escapeHtml(entry.balanceSide)}</td>
        </tr>`
            )
            .join('')
        : '<tr><td colspan="8">No ledger transactions found.</td></tr>';

    const body = [
      renderA4Panel(
        'Customer Profile',
        renderA4MetaTable([
          [
            { label: 'Customer Code', value: detail.customer.code },
            { label: 'Business Name', value: detail.customer.businessName || detail.customer.fullName }
          ],
          [
            { label: 'Contact', value: detail.customer.fullName || '-' },
            { label: 'Phone', value: detail.customer.phone || '-' }
          ],
          [
            { label: 'Region', value: detail.customer.region || '-' },
            { label: 'Sales Manager', value: detail.customer.salesManagerName || '-' }
          ]
        ])
      ),
      renderA4Panel(
        'Ledger Entries',
        `
          <table class="erp-a4-data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Ref</th>
                <th>Particulars</th>
                <th class="num">Opening</th>
                <th class="num">Debit</th>
                <th class="num">Credit</th>
                <th class="num">Closing</th>
                <th>Side</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
          <div class="erp-a4-note">Debit represents billed amount. Credit represents received amount plus advance receipts. Closing shows the running receivable balance.</div>
        `
      )
    ].join('');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderA4ReportDocument({
        documentTitle: 'Customer Ledger',
        documentRef: detail.customer.code,
        heroEyebrow: 'Finance Report',
        heroBadge: 'Customer Ledger',
        brand: buildA4PrintBrandProfile(shop, shop.name),
        summaryCards: [
          { label: 'Opening', value: Number(detail.summary.openingBalance ?? 0).toFixed(2) },
          { label: 'Debit', value: Number(detail.summary.debitTotal ?? 0).toFixed(2) },
          { label: 'Credit', value: Number(detail.summary.creditTotal ?? 0).toFixed(2) },
          {
            label: 'Closing',
            value: `${Number(detail.summary.closingBalance ?? 0).toFixed(2)} ${detail.summary.balanceSide}`,
            tone: Number(detail.summary.closingBalance ?? 0) > 0 ? 'warning' : 'success'
          }
        ],
        bodyHtml: body
      })
    );
  })
);

financeRouter.get(
  '/credit-sales',
  validateQuery(creditSalesQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-customer-payment', 'finance-ledgers-view'],
      'Credit invoice visibility is not allowed for this control profile.'
    );
    const { shopId, includeSettled } = req.query as z.infer<typeof creditSalesQuerySchema>;
    assertShopAccess(req, shopId);

    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        status: 'CONFIRMED',
        ...(includeSettled ? {} : { dueTotal: { gt: 0 } })
      },
      include: {
        customer: true,
        payments: {
          orderBy: { paymentDate: 'desc' }
        }
      },
      orderBy: [{ dueTotal: 'desc' }, { saleDate: 'desc' }]
    });

    res.json(sales);
  })
);

financeRouter.get(
  '/payables',
  validateQuery(payableOrdersQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-supplier-payment', 'finance-ledgers-view'],
      'Supplier payable visibility is not allowed for this control profile.'
    );
    const { shopId, includeSettled } = req.query as z.infer<typeof payableOrdersQuerySchema>;
    assertShopAccess(req, shopId);

    const orders = await prisma.purchaseOrder.findMany({
      where: {
        shopId,
        status: {
          in: [
            PurchaseOrderStatus.SUBMITTED,
            PurchaseOrderStatus.ORDERED,
            PurchaseOrderStatus.PARTIALLY_RECEIVED,
            PurchaseOrderStatus.RECEIVED
          ]
        }
      },
      include: {
        supplier: true
      },
      orderBy: [{ submittedAt: 'desc' }, { orderDate: 'desc' }]
    });

    const rows = orders
      .map(mapPurchasePayable)
      .filter((row) => (includeSettled ? true : row.payableAmount > 0 || row.supplierCreditAmount > 0));

    res.json(rows);
  })
);

financeRouter.get(
  '/vendor-positions',
  validateQuery(vendorPositionQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-supplier-payment', 'finance-ledgers-view'],
      'Vendor position visibility is not allowed for this control profile.'
    );
    const { shopId, includeSettled } = req.query as z.infer<typeof vendorPositionQuerySchema>;
    assertShopAccess(req, shopId);

    const orders = await prisma.purchaseOrder.findMany({
      where: {
        shopId,
        status: {
          in: [
            PurchaseOrderStatus.SUBMITTED,
            PurchaseOrderStatus.ORDERED,
            PurchaseOrderStatus.PARTIALLY_RECEIVED,
            PurchaseOrderStatus.RECEIVED
          ]
        }
      },
      include: {
        supplier: true,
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
          orderBy: { receivedAt: 'desc' }
        }
      },
      orderBy: [{ submittedAt: 'desc' }, { orderDate: 'desc' }]
    });

    const rows = orders
      .map(mapVendorPositionRow)
      .filter((row) =>
        includeSettled
          ? true
          : row.payableAmount > 0 || row.supplierCreditAmount > 0 || row.pendingQty > 0 || row.returnedAmount > 0
      );

    const summary = rows.reduce(
      (aggregate, row) => {
        aggregate.orderCount += 1;
        aggregate.totalAmount = roundMoney(aggregate.totalAmount + Number(row.totalAmount ?? 0));
        aggregate.returnedAmount = roundMoney(aggregate.returnedAmount + Number(row.returnedAmount ?? 0));
        aggregate.netAmount = roundMoney(aggregate.netAmount + Number(row.netAmount ?? 0));
        aggregate.paidAmount = roundMoney(aggregate.paidAmount + Number(row.paidAmount ?? 0));
        aggregate.payableAmount = roundMoney(aggregate.payableAmount + Number(row.payableAmount ?? 0));
        aggregate.supplierCreditAmount = roundMoney(
          aggregate.supplierCreditAmount + Number(row.supplierCreditAmount ?? 0)
        );
        aggregate.orderedQty = roundMoney(aggregate.orderedQty + Number(row.orderedQty ?? 0));
        aggregate.receivedQty = roundMoney(aggregate.receivedQty + Number(row.receivedQty ?? 0));
        aggregate.returnedQty = roundMoney(aggregate.returnedQty + Number(row.returnedQty ?? 0));
        aggregate.netReceivedQty = roundMoney(aggregate.netReceivedQty + Number(row.netReceivedQty ?? 0));
        aggregate.pendingQty = roundMoney(aggregate.pendingQty + Number(row.pendingQty ?? 0));
        if (row.pendingQty > 0) {
          aggregate.pendingReceiptOrders += 1;
        }
        if (row.payableAmount > 0) {
          aggregate.payableOrders += 1;
        }
        if (row.supplierCreditAmount > 0) {
          aggregate.creditOrders += 1;
        }
        if (row.isAhl) {
          aggregate.ahlOrders += 1;
        }
        return aggregate;
      },
      {
        orderCount: 0,
        ahlOrders: 0,
        payableOrders: 0,
        creditOrders: 0,
        pendingReceiptOrders: 0,
        totalAmount: 0,
        returnedAmount: 0,
        netAmount: 0,
        paidAmount: 0,
        payableAmount: 0,
        supplierCreditAmount: 0,
        orderedQty: 0,
        receivedQty: 0,
        returnedQty: 0,
        netReceivedQty: 0,
        pendingQty: 0
      }
    );

    res.json({
      summary,
      rows
    });
  })
);

financeRouter.get(
  '/sale-payments',
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-customer-payment', 'finance-ledgers-view'],
      'Customer payment voucher visibility is not allowed for this control profile.'
    );
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const payments = await prisma.salePayment.findMany({
      where: { sale: { shopId } },
      include: {
        sale: {
          include: {
            customer: true,
            shop: true
          }
        },
        createdBy: {
          select: { id: true, username: true, fullName: true }
        }
      },
      orderBy: { paymentDate: 'desc' }
    });
    const requestMap = await getLatestVoucherCancellationMap(
      prisma,
      VoucherCancellationType.CUSTOMER_PAYMENT,
      payments.map((payment) => payment.id)
    );

    res.json(
      payments.map((payment) => ({
        ...payment,
        cancellationStatus: requestMap.get(payment.id)?.status ?? null,
        cancellationRequestId: requestMap.get(payment.id)?.id ?? null
      }))
    );
  })
);

financeRouter.get(
  '/purchase-payments',
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-supplier-payment', 'finance-ledgers-view'],
      'Supplier payment voucher visibility is not allowed for this control profile.'
    );
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const payments = await prisma.financialTransaction.findMany({
      where: buildSupplierPaymentVoucherWhere(shopId),
      include: {
        accountHead: {
          include: {
            parentAccountHead: {
              select: { id: true, code: true, name: true }
            }
          }
        },
        createdBy: {
          select: { id: true, username: true, fullName: true }
        }
      },
      orderBy: { transactionDate: 'desc' }
    });

    const orderIds = Array.from(
      new Set(payments.map((payment) => payment.sourceRefId).filter((value): value is string => Boolean(value)))
    );
    const orders = await prisma.purchaseOrder.findMany({
      where: { id: { in: orderIds } },
      include: { supplier: true }
    });
    const orderById = new Map(orders.map((order) => [order.id, order]));
    const requestMap = await getLatestVoucherCancellationMap(
      prisma,
      VoucherCancellationType.SUPPLIER_PAYMENT,
      payments.map((payment) => payment.id)
    );

    res.json(
      payments.map((payment) => ({
        ...payment,
        purchaseOrder: payment.sourceRefId ? orderById.get(payment.sourceRefId) ?? null : null,
        cancellationStatus: requestMap.get(payment.id)?.status ?? null,
        cancellationRequestId: requestMap.get(payment.id)?.id ?? null
      }))
    );
  })
);

financeRouter.get(
  '/treasury-balances',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury visibility is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const snapshot = await buildTreasurySnapshot(shopId, new Date());
    res.json({
      asOf: new Date(),
      groups: snapshot.groups,
      accounts: snapshot.accounts
    });
  })
);

financeRouter.get(
  '/treasury-balances/print',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury printing is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const [snapshot, shop] = await Promise.all([
      buildTreasurySnapshot(shopId, new Date()),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: {
          code: true,
          name: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
      })
    ]);

    const accountRows = snapshot.accounts
      .map(
        (account) => `
        <tr>
          <td>${escapeHtml(account.parentAccountHead?.code ? `${account.parentAccountHead.code} / ${account.code}` : account.code)}</td>
          <td>${escapeHtml(account.name)}</td>
          <td>${escapeHtml(account.groupCode === 'CASH' ? 'Cash Drawer' : account.groupCode ?? '-')}</td>
          <td style="text-align:right;">${Number(account.balance ?? 0).toFixed(2)}</td>
        </tr>`
      )
      .join('');

    const body = [
      renderA4Panel(
        'Treasury Overview',
        renderA4MetaTable([
          [
            { label: 'As Of', value: dayjs().format('DD MMM YYYY, hh:mm:ss A') },
            { label: 'Printed By', value: req.user?.username ?? 'System' }
          ],
          [
            { label: 'Cash Drawer', value: snapshot.groups.cashDrawer.toFixed(2), numeric: true },
            { label: 'Cash Admin', value: snapshot.groups.cashAdmin.toFixed(2), numeric: true }
          ],
          [
            { label: 'MMM Group', value: snapshot.groups.mmm.toFixed(2), numeric: true },
            { label: 'MHM Group', value: snapshot.groups.mhm.toFixed(2), numeric: true }
          ]
        ])
      ),
      renderA4Panel(
        'Tracked Treasury Accounts',
        `
          <table class="erp-a4-data-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Name</th>
                <th>Group</th>
                <th class="num">Available Balance</th>
              </tr>
            </thead>
            <tbody>
              ${accountRows}
            </tbody>
          </table>
          <div class="erp-a4-note">Use this balance sheet for treasury handover and reconciliation support.</div>
        `
      ),
      renderA4Panel(
        'Signoff',
        renderA4MetaTable([[{ label: 'Prepared By', value: ' ' }, { label: 'Verified By', value: ' ' }]])
      )
    ].join('');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderA4ReportDocument({
        documentTitle: 'Treasury Balance Sheet',
        documentRef: shop.code,
        heroEyebrow: 'Finance Report',
        heroBadge: 'Balance Sheet',
        brand: buildA4PrintBrandProfile(shop, shop.name),
        summaryCards: [
          { label: 'Tracked Treasury', value: snapshot.groups.totalTracked.toFixed(2) },
          { label: 'Cash Drawer', value: snapshot.groups.cashDrawer.toFixed(2) },
          { label: 'Cash Admin', value: snapshot.groups.cashAdmin.toFixed(2) },
          { label: 'Major Head Total', value: snapshot.groups.totalMajor.toFixed(2), tone: 'muted' }
        ],
        bodyHtml: body
      })
    );
  })
);

financeRouter.get(
  '/treasury-reconciliation',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury reconciliation visibility is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const reconciliation = await buildTreasuryReconciliation(shopId, new Date());
    res.json(reconciliation);
  })
);

financeRouter.get(
  '/treasury-reconciliation/print',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury reconciliation printing is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const [reconciliation, shop] = await Promise.all([
      buildTreasuryReconciliation(shopId, new Date()),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: {
          code: true,
          name: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true,
        }
      })
    ]);

    const rowsHtml =
      reconciliation.rows.length > 0
        ? reconciliation.rows
            .map(
              (row) => `
        <tr>
          <td>${escapeHtml(row.parentAccountHead?.code ? `${row.parentAccountHead.code} / ${row.code}` : row.code)}</td>
          <td>${escapeHtml(row.name)}</td>
          <td style="text-align:right;">${row.closingAllocation.toFixed(2)}</td>
          <td style="text-align:right;">${row.operatingIn.toFixed(2)}</td>
          <td style="text-align:right;">${row.directReceive.toFixed(2)}</td>
          <td style="text-align:right;">${row.transferIn.toFixed(2)}</td>
          <td style="text-align:right;">${row.transferOut.toFixed(2)}</td>
          <td style="text-align:right;">${row.supplierPayments.toFixed(2)}</td>
          <td style="text-align:right;">${row.expenses.toFixed(2)}</td>
          <td style="text-align:right;">${row.otherOut.toFixed(2)}</td>
          <td style="text-align:right;">${row.balance.toFixed(2)}</td>
        </tr>`
            )
            .join('')
        : '<tr><td colspan="11">No treasury reconciliation rows found.</td></tr>';

    const summary = reconciliation.summary;
    const body = [
      renderA4Panel(
        'Reconciliation Overview',
        renderA4MetaTable([
          [
            { label: 'As Of', value: dayjs(reconciliation.asOf).format('DD MMM YYYY, hh:mm:ss A') },
            { label: 'Printed By', value: req.user?.username ?? 'System' }
          ],
          [
            { label: 'Rows', value: String(reconciliation.rows.length) },
            { label: 'Net Balance', value: summary.balance.toFixed(2), numeric: true }
          ]
        ])
      ),
      renderA4Panel(
        'Treasury Reconciliation Lines',
        `
          <table class="erp-a4-data-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Name</th>
                <th class="num">Closing Alloc.</th>
                <th class="num">Operating In</th>
                <th class="num">Direct Receive</th>
                <th class="num">Transfer In</th>
                <th class="num">Transfer Out</th>
                <th class="num">Supplier Pay</th>
                <th class="num">Expense</th>
                <th class="num">Other Out</th>
                <th class="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2">Total</td>
                <td class="num">${summary.closingAllocation.toFixed(2)}</td>
                <td class="num">${summary.operatingIn.toFixed(2)}</td>
                <td class="num">${summary.directReceive.toFixed(2)}</td>
                <td class="num">${summary.transferIn.toFixed(2)}</td>
                <td class="num">${summary.transferOut.toFixed(2)}</td>
                <td class="num">${summary.supplierPayments.toFixed(2)}</td>
                <td class="num">${summary.expenses.toFixed(2)}</td>
                <td class="num">${summary.otherOut.toFixed(2)}</td>
                <td class="num">${summary.balance.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>
          <div class="erp-a4-note">Closing allocation shows day-end handover assigned into Cash Admin, MMM, or MHM. Operating in captures tracked receipts posted directly to treasury accounts, such as cash collections into the drawer.</div>
        `
      )
    ].join('');

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(
      renderA4ReportDocument({
        documentTitle: 'Treasury Reconciliation Report',
        documentRef: shop.code,
        pageSize: 'A4 landscape',
        heroEyebrow: 'Finance Report',
        heroBadge: 'Reconciliation',
        brand: buildA4PrintBrandProfile(shop, shop.name),
        summaryCards: [
          { label: 'Closing Allocation', value: summary.closingAllocation.toFixed(2), tone: 'muted' },
          { label: 'Operating In', value: summary.operatingIn.toFixed(2) },
          { label: 'Supplier Pay', value: summary.supplierPayments.toFixed(2), tone: 'warning' },
          { label: 'Expenses', value: summary.expenses.toFixed(2), tone: 'warning' },
          { label: 'Net Balance', value: summary.balance.toFixed(2), tone: 'success' }
        ],
        bodyHtml: body
      })
    );
  })
);

financeRouter.get(
  '/treasury-movements',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury movement visibility is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const movements = await prisma.treasuryMovement.findMany({
      where: { shopId },
      include: {
        fromAccountHead: {
          include: {
            parentAccountHead: {
              select: { id: true, code: true, name: true }
            }
          }
        },
        toAccountHead: {
          include: {
            parentAccountHead: {
              select: { id: true, code: true, name: true }
            }
          }
        },
        createdBy: {
          select: { id: true, username: true, fullName: true }
        }
      },
      orderBy: { movementDate: 'desc' }
    });

    res.json(movements);
  })
);

financeRouter.get(
  '/treasury-movements/:id/print',
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-treasury', 'finance-closing-workspace', 'finance-ledgers-view'],
      'Treasury voucher printing is not allowed for this control profile.'
    );
    const movement = await prisma.treasuryMovement.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        shop: {
          select: {
            code: true,
            name: true,
            receiptHeaderTitle: true,
            receiptHeaderSubtitle: true,
            receiptFooterLine1: true,
            receiptFooterLine2: true,
            receiptFooterLine3: true
          }
        },
        fromAccountHead: {
          include: {
            parentAccountHead: {
              select: { id: true, code: true, name: true }
            }
          }
        },
        toAccountHead: {
          include: {
            parentAccountHead: {
              select: { id: true, code: true, name: true }
            }
          }
        },
        createdBy: {
          select: { username: true, fullName: true }
        }
      }
    });

    assertShopAccess(req, movement.shopId);

    const movementTitle =
      movement.movementType === TreasuryMovementType.TRANSFER
        ? 'Treasury Transfer / Bank Deposit Voucher'
        : 'Treasury Receive Voucher';

    const trackingCode = buildTrackingCode(movement.shop.code, 'TREASURY-MOVEMENT', movement.movementNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: movement.shopId,
      sourceType: 'TREASURY_MOVEMENT',
      sourceId: movement.id,
      documentRef: movement.movementNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        movementNo: movement.movementNo,
        amount: Number(movement.amount ?? 0),
        movementType: movement.movementType,
        fromAccount: movement.fromAccountHead?.code ?? null,
        toAccount: movement.toAccountHead.code
      }
    });

    const html = renderA4ReportDocument({
      documentTitle: movementTitle,
      documentRef: movement.movementNo,
      heroEyebrow: 'Treasury Voucher',
      heroBadge: movement.movementType.replaceAll('_', ' '),
      brand: buildA4PrintBrandProfile(movement.shop, movement.shop.name),
      summaryCards: [
        { label: 'Voucher Amount', value: formatMoney(movement.amount), tone: 'success' },
        { label: 'Movement Type', value: movement.movementType.replaceAll('_', ' ') },
        { label: 'Prepared By', value: movement.createdBy?.fullName ?? movement.createdBy?.username ?? '-' }
      ],
      bodyHtml: [
        renderA4Panel(
          'Voucher Overview',
          renderA4MetaTable([
            [
              { label: 'Voucher No', value: movement.movementNo },
              { label: 'Date', value: dayjs(movement.movementDate).format('DD-MMM-YYYY hh:mm A') }
            ],
            [
              { label: 'Movement', value: movement.movementType.replaceAll('_', ' ') },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              {
                label: 'From Account',
                value: movement.fromAccountHead
                  ? `${movement.fromAccountHead.parentAccountHead?.code ? `${movement.fromAccountHead.parentAccountHead.code} / ` : ''}${movement.fromAccountHead.code} - ${movement.fromAccountHead.name}`
                  : '-'
              },
              {
                label: 'To Account',
                value: `${movement.toAccountHead.parentAccountHead?.code ? `${movement.toAccountHead.parentAccountHead.code} / ` : ''}${movement.toAccountHead.code} - ${movement.toAccountHead.name}`
              }
            ]
          ])
        ),
        renderA4Panel(
          'Posting Notes',
          renderA4MetaTable([
            [
              { label: 'Notes', value: movement.notes?.trim() || '-' },
              { label: 'Voucher Purpose', value: movementTitle }
            ]
          ])
        )
      ].join('')
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);

financeRouter.post(
  '/treasury-movements',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(treasuryMovementSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-desk-treasury', 'Treasury movement desk is not allowed for this control profile.');
    await assertMainStoreFinanceAccess(req);

    if (req.body.movementType === TreasuryMovementType.RECEIVE && req.user?.roles.includes('System Admin') !== true) {
      throw new HttpError(403, 'Only System Admin can record Receive Into Treasury entries.');
    }

    const amount = roundMoney(Number(req.body.amount ?? 0));
    const postedAt = new Date();
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: postedAt,
      actionLabel: 'treasury movements'
    });

    const movement = await prisma.$transaction(async (tx) => {
      const toAccountHead = await findTreasuryAccountHead(tx, req.body.shopId, req.body.toAccountHeadId);
      const fromAccountHead = req.body.fromAccountHeadId
        ? await findTreasuryAccountHead(tx, req.body.shopId, req.body.fromAccountHeadId)
        : null;

      const createdMovement = await createTreasuryMovementRecord(tx, {
        shopId: req.body.shopId,
        movementType: req.body.movementType,
        fromAccountHeadId: fromAccountHead?.id ?? null,
        toAccountHeadId: toAccountHead.id,
        amount,
        notes: req.body.notes,
        createdById: req.user?.id
      });

      if (req.body.movementType === TreasuryMovementType.RECEIVE) {
        await createBalancedFinancialEntries(
          tx,
          [
            {
              shopId: req.body.shopId,
              accountHeadId: toAccountHead.id,
              source: FinancialSource.TREASURY,
              sourceRefId: createdMovement.id,
              description: `Treasury receive ${createdMovement.movementNo} into ${toAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
              direction: FinancialDirection.DEBIT,
              amount,
              createdById: req.user?.id
            },
            {
              shopId: req.body.shopId,
              accountHeadCode: 'TREASURY_ADJUSTMENT',
              source: FinancialSource.TREASURY,
              sourceRefId: createdMovement.id,
              description: `Treasury receive balancing entry ${createdMovement.movementNo}`,
              direction: FinancialDirection.CREDIT,
              amount,
              createdById: req.user?.id
            }
          ],
          { label: `Treasury receive ${createdMovement.movementNo}` }
        );
      } else {
        if (!fromAccountHead) {
          throw new HttpError(400, 'From account is required for treasury transfers.');
        }

        await assertTreasuryAccountHasAvailableBalance(tx, fromAccountHead, amount, postedAt);

        await createBalancedFinancialEntries(
          tx,
          [
            {
              shopId: req.body.shopId,
              accountHeadId: fromAccountHead.id,
              source: FinancialSource.TREASURY,
              sourceRefId: createdMovement.id,
              description: `Treasury transfer ${createdMovement.movementNo} from ${fromAccountHead.code} to ${toAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
              direction: FinancialDirection.CREDIT,
              amount,
              createdById: req.user?.id
            },
            {
              shopId: req.body.shopId,
              accountHeadId: toAccountHead.id,
              source: FinancialSource.TREASURY,
              sourceRefId: createdMovement.id,
              description: `Treasury transfer ${createdMovement.movementNo} into ${toAccountHead.code} from ${fromAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
              direction: FinancialDirection.DEBIT,
              amount,
              createdById: req.user?.id
            }
          ],
          { label: `Treasury transfer ${createdMovement.movementNo}` }
        );
      }

      await audit(tx, {
        shopId: req.body.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'TreasuryMovement',
        entityId: createdMovement.id,
        details: {
          movementNo: createdMovement.movementNo,
          movementType: createdMovement.movementType,
          fromAccount: fromAccountHead?.code ?? null,
          toAccount: toAccountHead.code,
          amount
        }
      });

      return createdMovement;
    });

    res.status(201).json(movement);
  })
);

financeRouter.post(
  '/sale-payments',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(salePaymentSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-desk-customer-payment', 'Customer payment posting is not allowed for this control profile.');
    assertShopAccess(req, req.body.shopId);

    const sale = await prisma.sale.findUnique({
      where: { id: req.body.saleId },
      include: { customer: true }
    });

    if (!sale || sale.shopId !== req.body.shopId) {
      throw new HttpError(404, 'Credit sale not found for selected shop');
    }

    if (sale.status !== 'CONFIRMED') {
      throw new HttpError(409, 'Only confirmed sales can receive customer payments');
    }

    const amount = Number(req.body.amount);
    const paymentMethod = normalizeSalePaymentMethod(req.body.paymentMethod) ?? 'CASH';
    const currentDue = Number(sale.dueTotal);
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: new Date(),
      actionLabel: 'customer payment vouchers'
    });

    if (currentDue <= 0) {
      throw new HttpError(409, `Invoice ${sale.invoiceNo} has no outstanding due`);
    }

    if (amount - currentDue > 0.0001) {
      throw new HttpError(400, `Payment amount cannot exceed outstanding due (${currentDue.toFixed(2)})`);
    }

    const payment = await prisma.$transaction(async (tx) => {
      let createdPayment = null;
      const paymentDate = new Date();
      await assertManualVoucherExpected(tx, {
        shopId: sale.shopId,
        moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key,
        manualBookNo: req.body.manualBookNo,
        manualPageNo: req.body.manualPageNo
      });

      for (let attempt = 0; attempt < MAX_VOUCHER_RETRIES; attempt += 1) {
        const voucherNo = nextCodeFromLatest(
          'CPV',
          (await tx.salePayment.findFirst({
            where: { voucherNo: { startsWith: 'CPV-' } },
            select: { voucherNo: true },
            orderBy: { voucherNo: 'desc' }
          }))?.voucherNo,
          attempt
        );

        try {
          createdPayment = await tx.salePayment.create({
            data: {
              saleId: sale.id,
              voucherNo,
              manualBookNo: req.body.manualBookNo,
              manualPageNo: req.body.manualPageNo,
              paymentDate,
              paymentMethod,
              amount,
              notes: req.body.notes,
              createdById: req.user?.id
            },
            include: {
              sale: {
                include: {
                  customer: true,
                  shop: true
                }
              },
              createdBy: {
                select: { id: true, username: true, fullName: true }
              }
            }
          });
          break;
        } catch (error: any) {
          if (error?.code === 'P2002' && attempt < MAX_VOUCHER_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!createdPayment) {
        throw new HttpError(500, 'Failed to generate payment voucher number');
      }

      await tx.sale.update({
        where: { id: sale.id },
        data: {
          paidTotal: { increment: amount },
          dueTotal: { decrement: amount }
        }
      });

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: sale.shopId,
            accountHeadCode: getSalePaymentAccountHeadCode(paymentMethod),
            source: FinancialSource.SALE,
            sourceRefId: createdPayment.id,
            description: `Customer payment voucher ${createdPayment.voucherNo} for ${sale.invoiceNo}`,
            direction: FinancialDirection.DEBIT,
            amount,
            createdById: req.user?.id
          },
          {
            shopId: sale.shopId,
            accountHeadCode: 'RECEIVABLE',
            source: FinancialSource.SALE,
            sourceRefId: createdPayment.id,
            description: `Receivable settled by ${createdPayment.voucherNo} for ${sale.invoiceNo}`,
            direction: FinancialDirection.CREDIT,
            amount,
            createdById: req.user?.id
          }
        ],
        { label: `Customer payment voucher ${createdPayment.voucherNo}` }
      );

      await audit(tx, {
        shopId: sale.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'SalePayment',
        entityId: createdPayment.id,
        details: {
          saleId: sale.id,
          invoiceNo: sale.invoiceNo,
          voucherNo: createdPayment.voucherNo,
          manualBookNo: req.body.manualBookNo,
          manualPageNo: req.body.manualPageNo,
          paymentMethod,
          amount
        }
      });

      await advanceManualVoucherSequence(tx, {
        shopId: sale.shopId,
        moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key,
        manualBookNo: req.body.manualBookNo,
        manualPageNo: req.body.manualPageNo,
        updatedById: req.user?.id
      });

      return createdPayment;
    });

    res.status(201).json(payment);
  })
);

financeRouter.get(
  '/customer-advances',
  validateQuery(customerLedgerListQuerySchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapabilityAny(
      req,
      ['finance-desk-customer-advance', 'finance-ledgers-view'],
      'Customer advance visibility is not allowed for this control profile.'
    );
    const { shopId } = req.query as z.infer<typeof customerLedgerListQuerySchema>;
    assertShopAccess(req, shopId);

    const advances = await prisma.customerAdvancePayment.findMany({
      where: { shopId },
      include: {
        customer: {
          select: {
            id: true,
            code: true,
            businessName: true,
            fullName: true
          }
        },
        receivedIntoAccountHead: {
          select: {
            id: true,
            code: true,
            name: true
          }
        },
        createdBy: {
          select: { id: true, username: true, fullName: true }
        }
      },
      orderBy: { paymentDate: 'desc' }
    });
    const requestMap = await getLatestVoucherCancellationMap(
      prisma,
      VoucherCancellationType.CUSTOMER_ADVANCE,
      advances.map((advance) => advance.id)
    );

    res.json(
      advances.map((advance) => ({
        ...advance,
        cancellationStatus: requestMap.get(advance.id)?.status ?? null,
        cancellationRequestId: requestMap.get(advance.id)?.id ?? null
      }))
    );
  })
);

financeRouter.post(
  '/customer-advances',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(customerAdvanceSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-desk-customer-advance', 'Customer advance posting is not allowed for this control profile.');
    await assertMainStoreFinanceAccess(req);

    const paymentMethod = normalizeSalePaymentMethod(req.body.paymentMethod) ?? 'CASH';
    const mainShop = await getMainStoreShop(prisma);
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: new Date(),
      actionLabel: 'customer advance receipts'
    });
    if (mainShop.id !== req.body.shopId) {
      await assertFinancialPeriodOpen(prisma, {
        shopId: mainShop.id,
        actionDate: new Date(),
        actionLabel: 'customer advance funding entries'
      });
    }

    const advance = await prisma.$transaction(async (tx) => {
      const mainShop = await getMainStoreShop(tx);
      const customer = await tx.customer.findFirst({
        where: {
          id: req.body.customerId,
          shopId: req.body.shopId
        }
      });

      if (!customer) {
        throw new HttpError(404, 'Customer was not found in the selected shop.');
      }

      const advanceLiabilityHead = await ensureSystemAccountHead(tx, req.body.shopId, 'CUSTOMER_ADVANCE');
      const receivedIntoHead = await ensureSystemAccountHead(tx, mainShop.id, getSalePaymentAccountHeadCode(paymentMethod));

      if (!advanceLiabilityHead || !receivedIntoHead) {
        throw new HttpError(500, 'Required customer advance account heads could not be prepared.');
      }

      await assertManualVoucherExpected(tx, {
        shopId: req.body.shopId,
        moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key,
        manualBookNo: req.body.manualBookNo,
        manualPageNo: req.body.manualPageNo
      });

      let createdAdvance = null;
      for (let attempt = 0; attempt < MAX_VOUCHER_RETRIES; attempt += 1) {
        const receiptNo = nextCodeFromLatest(
          'ADV',
          (await tx.customerAdvancePayment.findFirst({
            where: { receiptNo: { startsWith: 'ADV-' } },
            select: { receiptNo: true },
            orderBy: { receiptNo: 'desc' }
          }))?.receiptNo,
          attempt
        );

        try {
          createdAdvance = await tx.customerAdvancePayment.create({
            data: {
              shopId: req.body.shopId,
              customerId: customer.id,
              receiptNo,
              manualBookNo: req.body.manualBookNo,
              manualPageNo: req.body.manualPageNo,
              paymentDate: new Date(),
              paymentMethod,
              receivedIntoAccountHeadId: receivedIntoHead.id,
              amount: req.body.amount,
              notes: req.body.notes?.trim() || null,
              createdById: req.user?.id
            },
            include: {
              customer: {
                select: {
                  id: true,
                  code: true,
                  businessName: true,
                  fullName: true
                }
              },
              receivedIntoAccountHead: {
                select: {
                  id: true,
                  code: true,
                  name: true
                }
              },
              createdBy: {
                select: { id: true, username: true, fullName: true }
              }
            }
          });
          break;
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002' &&
            attempt < MAX_VOUCHER_RETRIES - 1
          ) {
            continue;
          }
          throw error;
        }
      }

      if (!createdAdvance) {
        throw new HttpError(500, 'Failed to generate advance receipt number');
      }

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: mainShop.id,
            accountHeadId: receivedIntoHead.id,
            source: FinancialSource.CUSTOMER_ADVANCE,
            sourceRefId: createdAdvance.id,
            description: `Customer advance ${createdAdvance.receiptNo} received for ${customer.businessName || customer.fullName}`,
            direction: FinancialDirection.DEBIT,
            amount: Number(req.body.amount ?? 0),
            createdById: req.user?.id
          },
          {
            shopId: req.body.shopId,
            accountHeadId: advanceLiabilityHead.id,
            source: FinancialSource.CUSTOMER_ADVANCE,
            sourceRefId: createdAdvance.id,
            description: `Customer advance liability ${createdAdvance.receiptNo} for ${customer.businessName || customer.fullName}`,
            direction: FinancialDirection.CREDIT,
            amount: Number(req.body.amount ?? 0),
            createdById: req.user?.id
          }
        ],
        { label: `Customer advance receipt ${createdAdvance.receiptNo}` }
      );

      await advanceManualVoucherSequence(tx, {
        shopId: req.body.shopId,
        moduleKey: MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key,
        manualBookNo: req.body.manualBookNo,
        manualPageNo: req.body.manualPageNo,
        updatedById: req.user?.id
      });

      await audit(tx, {
        shopId: req.body.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'CustomerAdvancePayment',
        entityId: createdAdvance.id,
        details: {
          receiptNo: createdAdvance.receiptNo,
          customerId: customer.id,
          manualBookNo: req.body.manualBookNo,
          manualPageNo: req.body.manualPageNo,
          paymentMethod,
          amount: Number(req.body.amount ?? 0),
          fundingShopId: mainShop.id
        }
      });

      return createdAdvance;
    });

    res.status(201).json(advance);
  })
);

financeRouter.post(
  '/purchase-payments',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(purchasePaymentSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-desk-supplier-payment', 'Supplier payment posting is not allowed for this control profile.');
    await assertMainStoreFinanceAccess(req);

    const order = await prisma.purchaseOrder.findUnique({
      where: { id: req.body.purchaseOrderId },
      include: { supplier: true }
    });

    if (!order || order.shopId !== req.body.shopId) {
      throw new HttpError(404, 'Purchase order not found for selected shop');
    }

    if (
      order.status === PurchaseOrderStatus.DRAFT ||
      order.status === PurchaseOrderStatus.CANCELLED
    ) {
      throw new HttpError(409, `Supplier payments are not allowed when order is ${order.status}`);
    }

    const pendingCancellation = await prisma.purchaseCancellationRequest.findFirst({
      where: {
        purchaseOrderId: order.id,
        status: PurchaseCancellationRequestStatus.REQUESTED
      },
      select: { id: true }
    });
    if (pendingCancellation) {
      throw new HttpError(409, `${order.orderNo} already has a pending cancellation approval.`);
    }

    const pendingReturn = await prisma.purchaseReturnRequest.findFirst({
      where: {
        purchaseOrderId: order.id,
        status: PurchaseReturnRequestStatus.REQUESTED
      },
      select: { id: true }
    });
    if (pendingReturn) {
      throw new HttpError(409, `${order.orderNo} already has a pending supplier return approval.`);
    }

    const amount = Number(req.body.amount);
    const paymentDate = new Date();
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: paymentDate,
      actionLabel: 'supplier payment vouchers'
    });

    const payment = await prisma.$transaction(async (tx) => {
      const currentOrder = await tx.purchaseOrder.findUnique({
        where: { id: req.body.purchaseOrderId },
        include: { supplier: true }
      });

      if (!currentOrder || currentOrder.shopId !== req.body.shopId) {
        throw new HttpError(404, 'Purchase order not found for selected shop');
      }

      if (
        currentOrder.status === PurchaseOrderStatus.DRAFT ||
        currentOrder.status === PurchaseOrderStatus.CANCELLED
      ) {
        throw new HttpError(409, `Supplier payments are not allowed when order is ${currentOrder.status}`);
      }

      const currentPendingCancellation = await tx.purchaseCancellationRequest.findFirst({
        where: {
          purchaseOrderId: currentOrder.id,
          status: PurchaseCancellationRequestStatus.REQUESTED
        },
        select: { id: true }
      });
      if (currentPendingCancellation) {
        throw new HttpError(409, `${currentOrder.orderNo} already has a pending cancellation approval.`);
      }

      const currentPendingReturn = await tx.purchaseReturnRequest.findFirst({
        where: {
          purchaseOrderId: currentOrder.id,
          status: PurchaseReturnRequestStatus.REQUESTED
        },
        select: { id: true }
      });
      if (currentPendingReturn) {
        throw new HttpError(409, `${currentOrder.orderNo} already has a pending supplier return approval.`);
      }

      const settlementBefore = calculatePurchaseSettlement(
        currentOrder.totalAmount,
        currentOrder.returnedAmount,
        currentOrder.prepaymentAmount
      );

      const payerAccountHead = req.body.payerAccountHeadId
        ? await findTreasuryAccountHead(tx, currentOrder.shopId, req.body.payerAccountHeadId)
        : await ensureSystemAccountHead(tx, currentOrder.shopId, req.body.payerAccountCode ?? 'MMM');

      if (!payerAccountHead) {
        throw new HttpError(404, 'Selected payer account could not be resolved.');
      }

      const payerGroupCode = resolveTreasuryGroupCode(payerAccountHead);
      await assertTreasuryAccountHasAvailableBalance(tx, payerAccountHead, amount, paymentDate);

      const paymentPosting = await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: currentOrder.shopId,
            accountHeadId: payerAccountHead.id,
            source: FinancialSource.PURCHASE,
            sourceRefId: currentOrder.id,
            description: `Supplier payment voucher ${currentOrder.orderNo} | AHL ${currentOrder.ahlOrderNo ?? '-'} | Supplier ${currentOrder.supplier.name} | Paid By ${payerAccountHead.code} | Amount ${amount.toFixed(2)}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
            direction: FinancialDirection.CREDIT,
            amount,
            createdById: req.user?.id
          },
          {
            shopId: currentOrder.shopId,
            accountHeadCode: 'PAYABLE',
            source: FinancialSource.PURCHASE,
            sourceRefId: currentOrder.id,
            description: `Accounts payable settled for ${currentOrder.orderNo}`,
            direction: FinancialDirection.DEBIT,
            amount,
            createdById: req.user?.id
          }
        ],
        { label: `Supplier payment voucher ${currentOrder.orderNo}` }
      );
      const voucher = paymentPosting.entries.find(
        (entry) => entry && entry.direction === FinancialDirection.CREDIT && entry.accountHeadId === payerAccountHead.id
      );

      if (!voucher) {
        throw new HttpError(500, 'Failed to create supplier payment voucher');
      }

      await tx.purchaseOrder.update({
        where: { id: currentOrder.id },
        data: {
          prepaymentAmount: { increment: amount }
        }
      });

      const updatedOrder = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: currentOrder.id },
        include: { supplier: true }
      });
      const settlementAfter = calculatePurchaseSettlement(
        updatedOrder.totalAmount,
        updatedOrder.returnedAmount,
        updatedOrder.prepaymentAmount
      );
      const nextPaidAmount = settlementAfter.paidAmount;
      const nextPaymentStatus = computePurchasePaymentStatus(settlementAfter.netAmount, nextPaidAmount);

      if (updatedOrder.paymentStatus !== nextPaymentStatus) {
        await tx.purchaseOrder.update({
          where: { id: currentOrder.id },
          data: { paymentStatus: nextPaymentStatus }
        });
        updatedOrder.paymentStatus = nextPaymentStatus;
      }

      await audit(tx, {
        shopId: currentOrder.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'PurchasePayment',
        entityId: voucher.id,
        details: {
          orderId: currentOrder.id,
          orderNo: currentOrder.orderNo,
          ahlOrderNo: currentOrder.ahlOrderNo ?? null,
          supplierCode: currentOrder.supplier.code,
          supplierName: currentOrder.supplier.name,
          voucherNo: voucher.transactionNo,
          payerAccountCode: payerAccountHead.code,
          payerGroupCode,
          amount,
          orderTotal: settlementBefore.totalAmount,
          returnedAmount: settlementBefore.returnedAmount,
          netPurchaseAmount: settlementBefore.netAmount,
          paymentMethod: currentOrder.paymentMethod ?? null,
          notes: req.body.notes ?? null,
          paidBefore: settlementBefore.paidAmount,
          paidAfter: nextPaidAmount,
          paymentStatusBefore: currentOrder.paymentStatus,
          paymentStatusAfter: nextPaymentStatus,
          payableBefore: settlementBefore.payableAmount,
          payableAfter: Math.max(settlementBefore.netAmount - nextPaidAmount, 0),
          supplierCreditBefore: settlementBefore.supplierCreditAmount,
          supplierCreditAfter: Math.max(nextPaidAmount - settlementBefore.netAmount, 0)
        }
      });

      return {
        ...voucher,
        purchaseOrder: updatedOrder
      };
    });

    res.status(201).json(payment);
  })
);

financeRouter.post(
  '/voucher-cancellation-requests',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(voucherCancellationRequestSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(
      req,
      'finance-voucher-cancellation-request',
      'Voucher cancellation requests are not allowed for this control profile.'
    );
    const { voucherType, voucherId, reason } = req.body as z.infer<typeof voucherCancellationRequestSchema>;

    if (voucherType === VoucherCancellationType.CUSTOMER_PAYMENT) {
      assertShopAccess(req, req.body.shopId);
    } else {
      await assertMainStoreFinanceAccess(req);
    }

    const request = await prisma.$transaction(async (tx) => {
      const existingPending = await tx.voucherCancellationRequest.findFirst({
        where: {
          voucherType,
          voucherId,
          status: VoucherCancellationStatus.REQUESTED
        }
      });

      if (existingPending) {
        throw new HttpError(409, 'A cancellation request is already pending for this voucher.');
      }

      const existingApproved = await tx.voucherCancellationRequest.findFirst({
        where: {
          voucherType,
          voucherId,
          status: VoucherCancellationStatus.APPROVED
        }
      });

      if (existingApproved) {
        throw new HttpError(409, 'This voucher has already been cancelled.');
      }

      let shopId = req.body.shopId;
      let voucherNo = '';
      let voucherDate: Date | null = null;
      let amount = 0;
      let summary = '';

      if (voucherType === VoucherCancellationType.CUSTOMER_PAYMENT) {
        const payment = await tx.salePayment.findUnique({
          where: { id: voucherId },
          include: {
            sale: {
              include: {
                customer: true,
                shop: true
              }
            }
          }
        });

        if (!payment || payment.sale.shopId !== req.body.shopId) {
          throw new HttpError(404, 'Customer payment voucher was not found for the selected shop.');
        }

        const pendingCreditVoid = await tx.creditSaleVoidRequest.findFirst({
          where: {
            saleId: payment.saleId,
            status: CreditSaleVoidRequestStatus.REQUESTED
          },
          select: {
            id: true
          }
        });

        if (pendingCreditVoid) {
          throw new HttpError(
            409,
            `Credit sale void approval is already pending for ${payment.sale.invoiceNo}. Do not create a separate voucher cancellation request.`
          );
        }

        shopId = payment.sale.shopId;
        voucherNo = payment.voucherNo;
        voucherDate = payment.paymentDate;
        amount = Number(payment.amount ?? 0);
        summary = `Invoice ${payment.sale.invoiceNo} | ${payment.sale.customer?.businessName?.trim() || payment.sale.customer?.fullName || 'Walk-in Customer'}`;
      } else if (voucherType === VoucherCancellationType.CUSTOMER_ADVANCE) {
        const advance = await tx.customerAdvancePayment.findUnique({
          where: { id: voucherId },
          include: {
            customer: {
              select: {
                businessName: true,
                fullName: true
              }
            }
          }
        });

        if (!advance || advance.shopId !== req.body.shopId) {
          throw new HttpError(404, 'Customer advance voucher was not found for the selected shop.');
        }

        shopId = advance.shopId;
        voucherNo = advance.receiptNo;
        voucherDate = advance.paymentDate;
        amount = Number(advance.amount ?? 0);
        summary = `Advance Receipt | ${advance.customer.businessName?.trim() || advance.customer.fullName}`;
      } else {
        const voucher = await tx.financialTransaction.findUnique({
          where: { id: voucherId },
          include: {
            accountHead: {
              include: {
                parentAccountHead: {
                  select: { code: true }
                }
              }
            }
          }
        });

        if (
          !voucher ||
          voucher.shopId !== req.body.shopId ||
          !isSupplierPaymentVoucherTransaction(voucher)
        ) {
          throw new HttpError(404, 'Supplier payment voucher was not found for the selected shop.');
        }

        const isTreasuryVoucher =
          resolveTreasuryGroupCode(voucher.accountHead) !== null;

        if (!isTreasuryVoucher) {
          throw new HttpError(400, 'Only supplier payment treasury vouchers can be cancelled from Finance.');
        }

        voucherNo = voucher.transactionNo;
        voucherDate = voucher.transactionDate;
        amount = Number(voucher.amount ?? 0);
        summary = voucher.description;
      }

      const created = await tx.voucherCancellationRequest.create({
        data: {
          shopId,
          voucherType,
          voucherId,
          voucherNo,
          voucherDate,
          amount,
          summary,
          reason,
          requestedById: req.user?.id
        },
        include: {
          requestedBy: {
            select: { username: true, fullName: true }
          },
          reviewedBy: {
            select: { username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'VoucherCancellationRequest',
        entityId: created.id,
        details: {
          voucherType,
          voucherId,
          voucherNo,
          amount,
          reason
        }
      });

      return created;
    });

    res.status(201).json(request);
  })
);

financeRouter.post(
  '/voucher-cancellation-requests/:id/review',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(voucherCancellationReviewSchema),
  asyncHandler(async (req, res) => {
    const existingRequest = await prisma.voucherCancellationRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!existingRequest) {
      throw new HttpError(404, 'Voucher cancellation request was not found.');
    }

    assertVoucherCancellationReviewAccess(req, existingRequest.voucherType);

    if (existingRequest.status !== VoucherCancellationStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending voucher cancellation requests can be reviewed.');
    }

    if (existingRequest.requestedById && existingRequest.requestedById === req.user?.id) {
      throw new HttpError(409, 'You cannot review or approve your own voucher cancellation request.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'APPROVE') {
        if (existingRequest.voucherType === VoucherCancellationType.CUSTOMER_PAYMENT) {
          const payment = await tx.salePayment.findUnique({
            where: { id: existingRequest.voucherId },
            include: {
              sale: {
                include: {
                  customer: true
                }
              }
            }
          });

          if (!payment) {
            throw new HttpError(404, 'Customer payment voucher no longer exists.');
          }

          const amount = Number(payment.amount ?? 0);
          const paymentMethod = normalizeSalePaymentMethod(payment.paymentMethod) ?? 'CASH';

          await tx.sale.update({
            where: { id: payment.saleId },
            data: {
              paidTotal: { decrement: amount },
              dueTotal: { increment: amount }
            }
          });

          await createBalancedFinancialEntries(
            tx,
            [
              {
                shopId: payment.sale.shopId,
                accountHeadCode: getSalePaymentAccountHeadCode(paymentMethod),
                source: FinancialSource.SALE,
                sourceRefId: payment.id,
                description: `Cancellation reversal for ${payment.voucherNo} on ${payment.sale.invoiceNo}`,
                direction: FinancialDirection.CREDIT,
                amount,
                createdById: req.user?.id
              },
              {
                shopId: payment.sale.shopId,
                accountHeadCode: 'RECEIVABLE',
                source: FinancialSource.SALE,
                sourceRefId: payment.id,
                description: `Receivable restored by cancellation ${payment.voucherNo} for ${payment.sale.invoiceNo}`,
                direction: FinancialDirection.DEBIT,
                amount,
                createdById: req.user?.id
              }
            ],
            { label: `Customer payment cancellation ${payment.voucherNo}` }
          );
        } else if (existingRequest.voucherType === VoucherCancellationType.CUSTOMER_ADVANCE) {
          const advance = await tx.customerAdvancePayment.findUnique({
            where: { id: existingRequest.voucherId },
            include: {
              customer: {
                select: {
                  businessName: true,
                  fullName: true
                }
              }
            }
          });

          if (!advance) {
            throw new HttpError(404, 'Customer advance voucher no longer exists.');
          }

          const mainShop = await getMainStoreShop(tx);
          const advanceLiabilityHead = await ensureSystemAccountHead(tx, advance.shopId, 'CUSTOMER_ADVANCE');
          if (!advanceLiabilityHead) {
            throw new HttpError(500, 'Customer advance liability head could not be prepared.');
          }

          const amount = Number(advance.amount ?? 0);

          await createBalancedFinancialEntries(
            tx,
            [
              {
                shopId: mainShop.id,
                accountHeadId: advance.receivedIntoAccountHeadId,
                source: FinancialSource.CUSTOMER_ADVANCE,
                sourceRefId: advance.id,
                description: `Cancellation reversal for advance ${advance.receiptNo} from ${advance.customer.businessName?.trim() || advance.customer.fullName}`,
                direction: FinancialDirection.CREDIT,
                amount,
                createdById: req.user?.id
              },
              {
                shopId: advance.shopId,
                accountHeadId: advanceLiabilityHead.id,
                source: FinancialSource.CUSTOMER_ADVANCE,
                sourceRefId: advance.id,
                description: `Customer advance liability reversed by cancellation ${advance.receiptNo}`,
                direction: FinancialDirection.DEBIT,
                amount,
                createdById: req.user?.id
              }
            ],
            { label: `Customer advance cancellation ${advance.receiptNo}` }
          );
        } else {
          const voucher = await tx.financialTransaction.findUnique({
            where: { id: existingRequest.voucherId },
            include: {
              accountHead: {
                include: {
                  parentAccountHead: {
                    select: { code: true }
                  }
                }
              }
            }
          });

          if (
            !voucher ||
            !isSupplierPaymentVoucherTransaction(voucher) ||
            !voucher.sourceRefId
          ) {
            throw new HttpError(404, 'Supplier payment voucher no longer exists.');
          }

          const order = await tx.purchaseOrder.findUnique({
            where: { id: voucher.sourceRefId },
            include: { supplier: true }
          });

          if (!order) {
            throw new HttpError(404, 'Purchase order linked to this voucher no longer exists.');
          }

          const amount = Number(voucher.amount ?? 0);
          const nextPaidAmount = Math.max(0, Number(order.prepaymentAmount ?? 0) - amount);
          const settlementAfterCancellation = calculatePurchaseSettlement(
            order.totalAmount,
            order.returnedAmount,
            nextPaidAmount
          );
          const nextPaymentStatus = computePurchasePaymentStatus(
            settlementAfterCancellation.netAmount,
            settlementAfterCancellation.paidAmount
          );

          await createBalancedFinancialEntries(
            tx,
            [
              {
                shopId: order.shopId,
                accountHeadId: voucher.accountHeadId,
                source: FinancialSource.PURCHASE,
                sourceRefId: order.id,
                description: `Cancellation reversal for supplier payment ${voucher.transactionNo} on ${order.orderNo}`,
                direction: reverseDirection(voucher.direction),
                amount,
                createdById: req.user?.id
              },
              {
                shopId: order.shopId,
                accountHeadCode: 'PAYABLE',
                source: FinancialSource.PURCHASE,
                sourceRefId: order.id,
                description: `Accounts payable restored by cancellation ${voucher.transactionNo} for ${order.orderNo}`,
                direction: FinancialDirection.CREDIT,
                amount,
                createdById: req.user?.id
              }
            ],
            { label: `Supplier payment cancellation ${voucher.transactionNo}` }
          );

          await tx.purchaseOrder.update({
            where: { id: order.id },
            data: {
              prepaymentAmount: settlementAfterCancellation.paidAmount,
              paymentStatus: nextPaymentStatus
            }
          });
        }
      }

      const updated = await tx.voucherCancellationRequest.update({
        where: { id: existingRequest.id },
        data: {
          status: req.body.decision === 'APPROVE' ? VoucherCancellationStatus.APPROVED : VoucherCancellationStatus.REJECTED,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedAt: new Date(),
          reviewedById: req.user?.id
        },
        include: {
          requestedBy: {
            select: { username: true, fullName: true }
          },
          reviewedBy: {
            select: { username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        shopId: existingRequest.shopId,
        userId: req.user?.id,
        action: req.body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
        entity: 'VoucherCancellationRequest',
        entityId: existingRequest.id,
        details: {
          voucherType: existingRequest.voucherType,
          voucherId: existingRequest.voucherId,
          voucherNo: existingRequest.voucherNo,
          decision: req.body.decision,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      return updated;
    });

    res.json(reviewed);
  })
);

financeRouter.get(
  '/period-locks',
  validateQuery(periodLockListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, months } = req.query as z.infer<typeof periodLockListQuerySchema>;
    assertShopAccess(req, shopId);

    const currentMonth = normalizeFinancialPeriodMonth(new Date());
    const monthList = listRecentFinancialPeriodMonths(currentMonth, months);
    const oldestMonth = monthList[monthList.length - 1];

    const locks = await prisma.financialPeriodLock.findMany({
      where: {
        shopId,
        periodMonth: {
          gte: oldestMonth,
          lte: currentMonth
        }
      },
      include: {
        lockedBy: {
          select: { username: true, fullName: true }
        },
        reopenedBy: {
          select: { username: true, fullName: true }
        }
      },
      orderBy: { periodMonth: 'desc' }
    });

    const lockMap = new Map(locks.map((lock) => [normalizeFinancialPeriodMonth(lock.periodMonth).toISOString(), lock]));
    const rows = monthList.map((periodMonth) =>
      mapFinancialPeriodLockRow(periodMonth, lockMap.get(periodMonth.toISOString()) ?? null, currentMonth)
    );

    res.json({
      currentMonth: dayjs(currentMonth).format('YYYY-MM'),
      currentLabel: formatFinancialPeriodLabel(currentMonth),
      currentStatus:
        lockMap.get(currentMonth.toISOString())?.status ?? FinancialPeriodLockStatus.OPEN,
      rows
    });
  })
);

financeRouter.post(
  '/period-locks/lock',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(periodLockMutationSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-period-lock-manage', 'Period lock management is not allowed for this control profile.');
    const { shopId } = req.body as z.infer<typeof periodLockMutationSchema>;
    assertShopAccess(req, shopId);

    const periodMonth = normalizeFinancialPeriodMonth(req.body.periodMonth);
    if (isFutureFinancialPeriodMonth(periodMonth)) {
      throw new HttpError(400, 'Future financial periods cannot be locked yet.');
    }

    const locked = await prisma.$transaction(async (tx) => {
      const row = await tx.financialPeriodLock.upsert({
        where: {
          shopId_periodMonth: {
            shopId,
            periodMonth
          }
        },
        create: {
          shopId,
          periodMonth,
          status: FinancialPeriodLockStatus.LOCKED,
          notes: req.body.reason,
          lockedAt: new Date(),
          lockedById: req.user?.id,
          lockedReason: req.body.reason
        },
        update: {
          status: FinancialPeriodLockStatus.LOCKED,
          notes: req.body.reason,
          lockedAt: new Date(),
          lockedById: req.user?.id,
          lockedReason: req.body.reason,
          reopenedAt: null,
          reopenedById: null,
          reopenReason: null
        },
        include: {
          lockedBy: {
            select: { username: true, fullName: true }
          },
          reopenedBy: {
            select: { username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'LOCK',
        entity: 'FinancialPeriodLock',
        entityId: row.id,
        details: {
          periodMonth: periodMonth.toISOString(),
          periodLabel: formatFinancialPeriodLabel(periodMonth),
          reason: req.body.reason
        }
      });

      return row;
    });

    res.json(mapFinancialPeriodLockRow(periodMonth, locked));
  })
);

financeRouter.post(
  '/period-locks/reopen',
  requireRole(['System Admin'], 'Only System Admin can reopen a locked financial period.'),
  validateBody(periodLockMutationSchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.body as z.infer<typeof periodLockMutationSchema>;
    assertShopAccess(req, shopId);

    const periodMonth = normalizeFinancialPeriodMonth(req.body.periodMonth);
    const reopened = await prisma.$transaction(async (tx) => {
      const existing = await tx.financialPeriodLock.findUnique({
        where: {
          shopId_periodMonth: {
            shopId,
            periodMonth
          }
        }
      });

      if (!existing || existing.status !== FinancialPeriodLockStatus.LOCKED) {
        throw new HttpError(409, `${formatFinancialPeriodLabel(periodMonth)} is not locked right now.`);
      }

      const row = await tx.financialPeriodLock.update({
        where: {
          shopId_periodMonth: {
            shopId,
            periodMonth
          }
        },
        data: {
          status: FinancialPeriodLockStatus.OPEN,
          notes: req.body.reason,
          reopenedAt: new Date(),
          reopenedById: req.user?.id,
          reopenReason: req.body.reason
        },
        include: {
          lockedBy: {
            select: { username: true, fullName: true }
          },
          reopenedBy: {
            select: { username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'REOPEN',
        entity: 'FinancialPeriodLock',
        entityId: row.id,
        details: {
          periodMonth: periodMonth.toISOString(),
          periodLabel: formatFinancialPeriodLabel(periodMonth),
          reason: req.body.reason
        }
      });

      return row;
    });

    res.json(mapFinancialPeriodLockRow(periodMonth, reopened));
  })
);

financeRouter.get(
  '/daily-closings',
  validateQuery(dailyClosingRegisterQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, approvalStatus, limit } = req.query as z.infer<typeof dailyClosingRegisterQuerySchema>;
    assertShopAccess(req, shopId);

    const closings = await prisma.dailyClosing.findMany({
      where: {
        shopId,
        ...(approvalStatus ? { approvalStatus } : {})
      },
      include: {
        createdBy: {
          select: {
            username: true,
            fullName: true
          }
        },
        approvedBy: {
          select: {
            username: true,
            fullName: true
          }
        }
      },
      orderBy: [{ approvalStatus: 'asc' }, { closingDate: 'desc' }],
      take: limit
    });

    res.json(closings.map(mapDailyClosingRow));
  })
);

financeRouter.get(
  '/daily-closing',
  validateQuery(dailyClosingQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof dailyClosingQuerySchema>;
    assertShopAccess(req, shopId);

    const payload = await buildDailyClosingPayload(shopId);
    res.json(payload);
  })
);

financeRouter.post(
  '/daily-closing',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(dailyClosingSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-closing-create', 'Daily closing creation is not allowed for this control profile.');
    assertShopAccess(req, req.body.shopId);

    const requestedOpeningAmount = roundMoney(Number(req.body.openingAmount ?? 0));
    const canAdjustOpeningAmount = req.user?.roles.includes('System Admin') === true;

    const payload = await buildDailyClosingPayload(
      req.body.shopId,
      canAdjustOpeningAmount ? requestedOpeningAmount : undefined
    );
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: payload.closingDate,
      actionLabel: 'daily closing entries'
    });
    const transferToMMM = roundMoney(Number(req.body.transferToMMM ?? 0));
    const transferToMHM = roundMoney(Number(req.body.transferToMHM ?? 0));
    const transferToCashAdmin = roundMoney(Number(req.body.transferToCashAdmin ?? 0));
    const allocatedTotal = roundMoney(transferToMMM + transferToMHM + transferToCashAdmin);

    if (!canAdjustOpeningAmount && Math.abs(requestedOpeningAmount - payload.openingAmount) > 0.009) {
      throw new HttpError(
        403,
        `Opening amount is locked to the current calculated balance (${payload.openingAmount.toFixed(2)}). Only System Admin can adjust it.`
      );
    }

    if (payload.closingAmount < 0) {
      throw new HttpError(400, 'Daily closing is negative. Adjust opening amount or review today’s expenses and collections.');
    }

    if (allocatedTotal - payload.closingAmount > 0.009) {
      throw new HttpError(
        400,
        `MMM + MHM + Cash Admin allocation cannot exceed closing amount (${payload.closingAmount.toFixed(2)}). Keep the balance in petty cash.`
      );
    }

    if (payload.dependencyCheck?.requiresAcknowledgement && !req.body.dependencyAcknowledged) {
      throw new HttpError(400, 'Review and acknowledge the current daily closing dependencies before saving this closing entry.');
    }

    const saved = await prisma.$transaction(async (tx) => {
      const closing = await tx.dailyClosing.create({
        data: {
          shopId: req.body.shopId,
          closingDate: payload.closingDate,
          openingAmount: payload.openingAmount,
          cashIncome: payload.income.cash,
          cardIncome: payload.income.card,
          onlineTransferIncome: payload.income.onlineTransfer,
          incomeTotal: payload.income.total,
          expenseTotal: payload.expenseTotal,
          closingAmount: payload.closingAmount,
          transferToMMM,
          transferToMHM,
          transferToCashAdmin,
          approvalStatus: 'PENDING',
          notes: req.body.notes?.trim() || null,
          createdById: req.user?.id
        }
      });

      await audit(tx, {
        shopId: req.body.shopId,
        userId: req.user?.id,
        action: 'UPSERT',
        entity: 'DailyClosing',
        entityId: closing.id,
        details: {
          closingDate: payload.closingDate.toISOString(),
          openingAmount: payload.openingAmount,
          incomeTotal: payload.income.total,
          expenseTotal: payload.expenseTotal,
          closingAmount: payload.closingAmount,
          transferToMMM,
          transferToMHM,
          transferToCashAdmin
        }
      });

      return closing;
    });

    const refreshedPayload = await buildDailyClosingPayload(req.body.shopId);

    res.status(201).json({
      ...refreshedPayload,
      savedEntry: mapDailyClosingRow({
        ...saved,
        createdBy: {
          username: req.user?.username ?? null,
          fullName: null
        },
        approvedBy: null
      })
    });
  })
);

financeRouter.post(
  '/daily-closing/:id/review',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(dailyClosingReviewSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'daily-closing')
    ) {
      throw new HttpError(403, 'Daily closing review is restricted to approvers with daily-closing queue access.');
    }

    assertShopAccess(req, req.body.shopId);

    const closing = await prisma.dailyClosing.findUnique({
      where: { id: req.params.id }
    });

    if (!closing || closing.shopId !== req.body.shopId) {
      throw new HttpError(404, 'Daily closing entry was not found for this shop.');
    }

    if (closing.approvalStatus !== 'PENDING') {
      throw new HttpError(409, 'Only pending daily closings can be reviewed.');
    }

    if (closing.createdById && closing.createdById === req.user?.id) {
      throw new HttpError(409, 'You cannot review or approve your own daily closing.');
    }

    const nextStatus = req.body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

    const reviewed = await prisma.$transaction(async (tx) => {
      const updated = await tx.dailyClosing.update({
        where: { id: closing.id },
        data: {
          approvalStatus: nextStatus,
          approvedAt: nextStatus === 'APPROVED' ? new Date() : null,
          approvedById: nextStatus === 'APPROVED' ? req.user?.id : null,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      await audit(tx, {
        shopId: closing.shopId,
        userId: req.user?.id,
        action: nextStatus === 'APPROVED' ? 'APPROVE' : 'REJECT',
        entity: 'DailyClosing',
        entityId: closing.id,
        details: {
          closingDate: closing.closingDate.toISOString(),
          approvalStatus: nextStatus,
          reviewNotes: req.body.reviewNotes?.trim() || null
        }
      });

      return updated;
    });

    res.json(
      mapDailyClosingRow({
        ...reviewed,
        createdBy: null,
        approvedBy:
          nextStatus === 'APPROVED'
            ? {
                username: req.user?.username ?? null,
                fullName: null
              }
            : null
      })
    );
  })
);

financeRouter.post(
  '/daily-closing/:id/approve',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(dailyClosingApprovalSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'daily-closing')
    ) {
      throw new HttpError(403, 'Daily closing approval is restricted to approvers with daily-closing queue access.');
    }

    assertShopAccess(req, req.body.shopId);

    const closing = await prisma.dailyClosing.findUnique({
      where: { id: req.params.id }
    });

    if (!closing || closing.shopId !== req.body.shopId) {
      throw new HttpError(404, 'Daily closing entry was not found for this shop.');
    }

    if (closing.approvalStatus !== 'PENDING') {
      throw new HttpError(409, 'Only pending daily closings can be approved.');
    }

    if (closing.createdById && closing.createdById === req.user?.id) {
      throw new HttpError(409, 'You cannot approve your own daily closing.');
    }

    const approved = await prisma.$transaction(async (tx) => {
      const updated = await tx.dailyClosing.update({
        where: { id: closing.id },
        data: {
          approvalStatus: 'APPROVED',
          approvedAt: new Date(),
          approvedById: req.user?.id,
          reviewNotes: null
        }
      });

      await audit(tx, {
        shopId: closing.shopId,
        userId: req.user?.id,
        action: 'APPROVE',
        entity: 'DailyClosing',
        entityId: closing.id,
        details: {
          closingDate: closing.closingDate.toISOString(),
          approvalStatus: 'APPROVED'
        }
      });

      return updated;
    });

    res.json(
      mapDailyClosingRow({
        ...approved,
        createdBy: null,
        approvedBy: {
          username: req.user?.username ?? null,
          fullName: null
        }
      })
    );
  })
);

financeRouter.get(
  '/daily-closing/print',
  validateQuery(dailyClosingQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof dailyClosingQuerySchema>;
    assertShopAccess(req, shopId);

    const [payload, shop] = await Promise.all([
      buildDailyClosingPayload(shopId),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: {
          name: true,
          code: true,
          receiptHeaderTitle: true,
          receiptHeaderSubtitle: true,
          receiptFooterLine1: true,
          receiptFooterLine2: true,
          receiptFooterLine3: true
        }
      })
    ]);

    const trackingCode = buildTrackingCode(shop.code, 'DAILY-CLOSING-PREVIEW', dayjs(payload.closingDate).format('YYYYMMDD'));
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId,
      sourceType: 'DAILY_CLOSING_PREVIEW',
      sourceId: null,
      documentRef: `${shop.code}-${dayjs(payload.closingDate).format('YYYYMMDD')}`,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        closingDate: dayjs(payload.closingDate).format('YYYY-MM-DD'),
        amount: Number(payload.closingAmount ?? 0),
        approvalStatus: payload.approvalStatus
      }
    });

    const html = renderA4ReportDocument({
      documentTitle: 'Daily Closing Preview',
      documentRef: `${shop.code}-${dayjs(payload.closingDate).format('YYYYMMDD')}`,
      heroEyebrow: 'Finance Closing',
      heroBadge: payload.approvalStatus.replaceAll('_', ' '),
      brand: buildA4PrintBrandProfile(shop, shop.name),
      summaryCards: [
        { label: 'Opening', value: Number(payload.openingAmount ?? 0).toFixed(2) },
        { label: 'Income', value: Number(payload.income.total ?? 0).toFixed(2), tone: 'success' },
        { label: 'Expenses', value: Number(payload.expenseTotal ?? 0).toFixed(2), tone: 'warning' },
        { label: 'Closing', value: Number(payload.closingAmount ?? 0).toFixed(2) },
        { label: 'Petty Cash', value: Number(payload.pettyCashBalance ?? 0).toFixed(2), tone: 'muted' },
        { label: 'Tomorrow Opening', value: Number(payload.tomorrowOpeningAmount ?? 0).toFixed(2) }
      ],
      bodyHtml: [
        renderA4Panel(
          'Closing Overview',
          renderA4MetaTable([
            [
              { label: 'Closing Date', value: dayjs(payload.closingDate).format('DD-MMM-YYYY') },
              { label: 'Saved At', value: payload.savedAt ? dayjs(payload.savedAt).format('DD-MMM-YYYY hh:mm A') : 'Not saved yet' }
            ],
            [
              { label: 'Status', value: payload.approvalStatus.replaceAll('_', ' ') },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              { label: 'Saved By', value: payload.createdByName || '-' },
              { label: 'Approved By', value: payload.approvedByName || '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Income & Allocation Mix',
          renderA4MetaTable([
            [
              { label: 'Cash Income', value: Number(payload.income.cash ?? 0).toFixed(2), numeric: true },
              { label: 'Card Income', value: Number(payload.income.card ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'Online Income', value: Number(payload.income.onlineTransfer ?? 0).toFixed(2), numeric: true },
              { label: 'Expense Total', value: Number(payload.expenseTotal ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'MMM Allocation', value: Number(payload.transfers.toMMM ?? 0).toFixed(2), numeric: true },
              { label: 'MHM Allocation', value: Number(payload.transfers.toMHM ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'Cash Admin Allocation', value: Number(payload.transfers.toCashAdmin ?? 0).toFixed(2), numeric: true },
              { label: 'Invoice Count', value: `Service ${payload.invoiceCounts.service} | Sales ${payload.invoiceCounts.sale} | Total ${payload.invoiceCounts.total}` }
            ]
          ])
        ),
        renderA4Panel(
          'Notes',
          `<div class="erp-a4-note">${escapeHtml(payload.notes?.trim() || 'No notes recorded for this closing preview.')}</div>`
        )
      ].join(''),
      watermarkHtml: renderFinanceA4Watermark(payload.approvalStatus === 'APPROVED' ? 'APPROVED' : null)
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);

financeRouter.get(
  '/daily-closings/:id/print',
  asyncHandler(async (req, res) => {
    const closing = await prisma.dailyClosing.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        shop: {
          select: {
            id: true,
            code: true,
            name: true,
            receiptHeaderTitle: true,
            receiptHeaderSubtitle: true,
            receiptFooterLine1: true,
            receiptFooterLine2: true,
            receiptFooterLine3: true
          }
        },
        createdBy: {
          select: {
            username: true,
            fullName: true
          }
        },
        approvedBy: {
          select: {
            username: true,
            fullName: true
          }
        }
      }
    });

    assertShopAccess(req, closing.shop.id);

    const mapped = mapDailyClosingRow(closing);
    const trackingCode = buildTrackingCode(closing.shop.code, 'DAILY-CLOSING', dayjs(closing.closingDate).format('YYYYMMDD'));
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: closing.shop.id,
      sourceType: 'DAILY_CLOSING',
      sourceId: closing.id,
      documentRef: `${closing.shop.code}-${dayjs(closing.closingDate).format('YYYYMMDD')}`,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        closingDate: dayjs(closing.closingDate).format('YYYY-MM-DD'),
        amount: Number(closing.closingAmount ?? 0),
        approvalStatus: closing.approvalStatus
      }
    });

    const html = renderA4ReportDocument({
      documentTitle: 'Daily Closing Entry',
      documentRef: `${closing.shop.code}-${dayjs(closing.closingDate).format('YYYYMMDD')}`,
      heroEyebrow: 'Finance Closing',
      heroBadge: closing.approvalStatus.replaceAll('_', ' '),
      brand: buildA4PrintBrandProfile(closing.shop, closing.shop.name),
      summaryCards: [
        { label: 'Opening', value: Number(closing.openingAmount ?? 0).toFixed(2) },
        { label: 'Income', value: Number(closing.incomeTotal ?? 0).toFixed(2), tone: 'success' },
        { label: 'Expenses', value: Number(closing.expenseTotal ?? 0).toFixed(2), tone: 'warning' },
        { label: 'Closing', value: Number(closing.closingAmount ?? 0).toFixed(2) },
        { label: 'Petty Cash', value: Number(mapped.pettyCashBalance ?? 0).toFixed(2), tone: 'muted' },
        { label: 'Allocated', value: Number(mapped.allocatedTotal ?? 0).toFixed(2) }
      ],
      bodyHtml: [
        renderA4Panel(
          'Entry Overview',
          renderA4MetaTable([
            [
              { label: 'Closing Date', value: dayjs(closing.closingDate).format('DD-MMM-YYYY') },
              { label: 'Saved At', value: dayjs(closing.updatedAt).format('DD-MMM-YYYY hh:mm A') }
            ],
            [
              { label: 'Status', value: closing.approvalStatus.replaceAll('_', ' ') },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              { label: 'Saved By', value: closing.createdBy?.fullName ?? closing.createdBy?.username ?? '-' },
              { label: 'Approved By', value: closing.approvedBy?.fullName ?? closing.approvedBy?.username ?? '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Cash Mix & Allocation',
          renderA4MetaTable([
            [
              { label: 'Cash Income', value: Number(closing.cashIncome ?? 0).toFixed(2), numeric: true },
              { label: 'Card Income', value: Number(closing.cardIncome ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'Online Income', value: Number(closing.onlineTransferIncome ?? 0).toFixed(2), numeric: true },
              { label: 'Expense Total', value: Number(closing.expenseTotal ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'MMM Allocation', value: Number(closing.transferToMMM ?? 0).toFixed(2), numeric: true },
              { label: 'MHM Allocation', value: Number(closing.transferToMHM ?? 0).toFixed(2), numeric: true }
            ],
            [
              { label: 'Cash Admin Allocation', value: Number(closing.transferToCashAdmin ?? 0).toFixed(2), numeric: true },
              { label: 'Tomorrow Opening', value: Number(mapped.pettyCashBalance ?? 0).toFixed(2), numeric: true }
            ]
          ])
        ),
        renderA4Panel(
          'Closing Notes',
          renderA4MetaTable([
            [
              { label: 'Closing Notes', value: closing.notes?.trim() || '-' },
              { label: 'Review Notes', value: closing.reviewNotes?.trim() || '-' }
            ]
          ])
        )
      ].join(''),
      watermarkHtml: renderFinanceA4Watermark(closing.approvalStatus === 'APPROVED' ? 'APPROVED' : null)
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);

financeRouter.get(
  '/customer-advances/:id/print',
  asyncHandler(async (req, res) => {
    const advance = await prisma.customerAdvancePayment.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        shop: {
          select: {
            code: true,
            name: true,
            receiptHeaderTitle: true,
            receiptHeaderSubtitle: true,
            receiptFooterLine1: true,
            receiptFooterLine2: true,
            receiptFooterLine3: true
          }
        },
        customer: {
          select: {
            code: true,
            businessName: true,
            fullName: true,
            phone: true
          }
        },
        receivedIntoAccountHead: {
          select: {
            code: true,
            name: true
          }
        },
        createdBy: {
          select: { username: true, fullName: true }
        }
      }
    });

    assertShopAccess(req, advance.shopId);
    const latestCancellation = await getLatestVoucherCancellationRequest(
      prisma,
      VoucherCancellationType.CUSTOMER_ADVANCE,
      advance.id
    );
    const statusMarkup =
      latestCancellation?.status === VoucherCancellationStatus.APPROVED
        ? { kind: 'muted' as const, text: `CANCELLED ${advance.receiptNo}` }
        : latestCancellation?.status === VoucherCancellationStatus.REQUESTED
          ? {
              kind: 'warning' as const,
              text: `Cancellation approval is pending for ${advance.receiptNo}. Reason: ${latestCancellation.reason}`
            }
          : latestCancellation?.status === VoucherCancellationStatus.REJECTED
            ? {
                kind: 'muted' as const,
                text: `Cancellation request was rejected for ${advance.receiptNo}${
                  latestCancellation.reviewNotes ? `. Review: ${latestCancellation.reviewNotes}` : ''
                }`
              }
            : null;

    const trackingCode = buildTrackingCode(advance.shop.code, 'CUSTOMER-ADVANCE', advance.receiptNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: advance.shopId,
      sourceType: 'CUSTOMER_ADVANCE',
      sourceId: advance.id,
      documentRef: advance.receiptNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        receiptNo: advance.receiptNo,
        customerName: advance.customer.businessName?.trim() || advance.customer.fullName,
        amount: Number(advance.amount ?? 0)
      }
    });

    const html = renderA4ReportDocument({
      documentTitle: 'Customer Advance Receipt',
      documentRef: advance.receiptNo,
      heroEyebrow: 'Finance Receipt',
      heroBadge: normalizeSalePaymentMethod(advance.paymentMethod) ?? 'CASH',
      brand: buildA4PrintBrandProfile(advance.shop, advance.shop.name),
      statusHtml: renderFinanceA4StatusNotice(statusMarkup),
      watermarkHtml: renderFinanceA4Watermark(latestCancellation?.status === VoucherCancellationStatus.APPROVED ? 'CANCELLED' : null),
      summaryCards: [
        { label: 'Advance Amount', value: formatMoney(advance.amount), tone: 'success' },
        { label: 'Status', value: latestCancellation?.status ?? 'ACTIVE', tone: latestCancellation?.status ? 'warning' : 'muted' },
        { label: 'Customer Code', value: advance.customer.code },
        { label: 'Channel', value: normalizeSalePaymentMethod(advance.paymentMethod) ?? 'Cash' }
      ],
      bodyHtml: [
        renderA4Panel(
          'Receipt Overview',
          renderA4MetaTable([
            [
              { label: 'Receipt No', value: advance.receiptNo },
              { label: 'Payment Date', value: dayjs(advance.paymentDate).format('DD-MMM-YYYY hh:mm A') }
            ],
            [
              { label: 'Customer', value: advance.customer.businessName?.trim() || advance.customer.fullName },
              { label: 'Customer Code', value: advance.customer.code }
            ],
            [
              { label: 'Phone', value: advance.customer.phone || '-' },
              { label: 'Prepared By', value: advance.createdBy?.fullName ?? advance.createdBy?.username ?? '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Collection Detail',
          renderA4MetaTable([
            [
              { label: 'Manual Ref', value: `B# ${advance.manualBookNo} | P# ${advance.manualPageNo}` },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              { label: 'Payment Channel', value: normalizeSalePaymentMethod(advance.paymentMethod) ?? 'Cash' },
              { label: 'Received Into', value: `${advance.receivedIntoAccountHead.code} - ${advance.receivedIntoAccountHead.name}` }
            ],
            [
              { label: 'Notes', value: advance.notes?.trim() || '-' },
              { label: 'Treatment', value: 'Customer advance stays as liability until adjusted against future billing.' }
            ]
          ])
        )
      ].join('')
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);

financeRouter.get(
  '/sale-payments/:id/print',
  asyncHandler(async (req, res) => {
    const payment = await prisma.salePayment.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        sale: {
          include: {
            customer: true,
            shop: {
              select: {
                code: true,
                name: true,
                receiptHeaderTitle: true,
                receiptHeaderSubtitle: true,
                receiptFooterLine1: true,
                receiptFooterLine2: true,
                receiptFooterLine3: true
              }
            }
          }
        },
        createdBy: {
          select: { username: true, fullName: true }
        }
      }
    });

    assertShopAccess(req, payment.sale.shopId);
    const latestCancellation = await getLatestVoucherCancellationRequest(
      prisma,
      VoucherCancellationType.CUSTOMER_PAYMENT,
      payment.id
    );
    const statusMarkup =
      latestCancellation?.status === VoucherCancellationStatus.APPROVED
        ? { kind: 'muted' as const, text: `CANCELLED ${payment.voucherNo}` }
        : latestCancellation?.status === VoucherCancellationStatus.REQUESTED
          ? {
              kind: 'warning' as const,
              text: `Cancellation approval is pending for ${payment.voucherNo}. Reason: ${latestCancellation.reason}`
            }
          : latestCancellation?.status === VoucherCancellationStatus.REJECTED
            ? {
                kind: 'muted' as const,
                text: `Cancellation request was rejected for ${payment.voucherNo}${
                  latestCancellation.reviewNotes ? `. Review: ${latestCancellation.reviewNotes}` : ''
                }`
              }
            : null;

    const trackingCode = buildTrackingCode(payment.sale.shop.code, 'CUSTOMER-PAYMENT', payment.voucherNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: payment.sale.shopId,
      sourceType: 'CUSTOMER_PAYMENT',
      sourceId: payment.id,
      documentRef: payment.voucherNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        voucherNo: payment.voucherNo,
        invoiceNo: payment.sale.invoiceNo,
        businessName: payment.sale.customer?.businessName?.trim() || payment.sale.customer?.fullName || 'Walk-in Customer',
        amount: Number(payment.amount ?? 0)
      }
    });

    const html = renderA4ReportDocument({
      documentTitle: 'Customer Payment Receipt',
      documentRef: payment.voucherNo,
      heroEyebrow: 'Finance Receipt',
      heroBadge: normalizeSalePaymentMethod(payment.paymentMethod) ?? 'CASH',
      brand: buildA4PrintBrandProfile(payment.sale.shop, payment.sale.shop.name),
      statusHtml: renderFinanceA4StatusNotice(statusMarkup),
      watermarkHtml: renderFinanceA4Watermark(latestCancellation?.status === VoucherCancellationStatus.APPROVED ? 'CANCELLED' : null),
      summaryCards: [
        { label: 'Received', value: formatMoney(payment.amount), tone: 'success' },
        { label: 'Invoice Paid', value: formatMoney(payment.sale.paidTotal) },
        { label: 'Invoice Due', value: formatMoney(payment.sale.dueTotal), tone: Number(payment.sale.dueTotal ?? 0) > 0 ? 'warning' : 'muted' },
        { label: 'Status', value: latestCancellation?.status ?? 'ACTIVE', tone: latestCancellation?.status ? 'warning' : 'muted' }
      ],
      bodyHtml: [
        renderA4Panel(
          'Receipt Overview',
          renderA4MetaTable([
            [
              { label: 'Voucher No', value: payment.voucherNo },
              { label: 'Invoice No', value: payment.sale.invoiceNo }
            ],
            [
              { label: 'Payment Date', value: dayjs(payment.paymentDate).format('DD-MMM-YYYY hh:mm A') },
              { label: 'Method', value: normalizeSalePaymentMethod(payment.paymentMethod) ?? 'CASH' }
            ],
            [
              { label: 'Customer', value: payment.sale.customer?.businessName?.trim() || payment.sale.customer?.fullName || 'Walk-in Customer' },
              { label: 'Phone', value: payment.sale.customer?.phone?.trim() || '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Payment Posting',
          renderA4MetaTable([
            [
              { label: 'Manual Ref', value: payment.manualBookNo && payment.manualPageNo ? `B# ${payment.manualBookNo} | P# ${payment.manualPageNo}` : 'B# - | P# -' },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              { label: 'Prepared By', value: payment.createdBy?.fullName ?? payment.createdBy?.username ?? '-' },
              { label: 'Notes', value: payment.notes?.trim() || '-' }
            ]
          ])
        )
      ].join('')
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);

financeRouter.post(
  '/expenses',
  requirePermission(PERMISSIONS.ACCOUNTS_MANAGE),
  validateBody(expenseSchema),
  asyncHandler(async (req, res) => {
    assertFinanceCapability(req, 'finance-desk-expense', 'Expense desk access is not allowed for this control profile.');
    await assertMainStoreFinanceAccess(req);
    const expenseDate = new Date();
    const mainShop = await getMainStoreShop(prisma);
    await assertFinancialPeriodOpen(prisma, {
      shopId: req.body.shopId,
      actionDate: expenseDate,
      actionLabel: 'expense entries'
    });
    if (mainShop.id !== req.body.shopId) {
      await assertFinancialPeriodOpen(prisma, {
        shopId: mainShop.id,
        actionDate: expenseDate,
        actionLabel: 'expense funding entries'
      });
    }

    const expense = await prisma.$transaction(async (tx) => {
      const mainShop = await getMainStoreShop(tx);
      const expenseHead = await tx.accountHead.findFirst({
        where: {
          id: req.body.accountHeadId,
          shopId: req.body.shopId
        }
      });

      if (!expenseHead) {
        throw new HttpError(404, 'Selected expense head was not found in this shop.');
      }

      if (expenseHead.type !== 'EXPENSE') {
        throw new HttpError(400, 'Expenses can only be posted to EXPENSE account heads.');
      }

      const paidByAccountHead = req.body.paidByAccountHeadId
        ? await findTreasuryAccountHead(tx, mainShop.id, req.body.paidByAccountHeadId)
        : await ensureSystemAccountHead(tx, mainShop.id, 'CASH_ADMIN');

      if (!paidByAccountHead) {
        throw new HttpError(404, 'Selected paying account could not be resolved.');
      }

      const payerGroupCode = resolveTreasuryGroupCode(paidByAccountHead);
      if (payerGroupCode !== 'CASH' && payerGroupCode !== 'CASH_ADMIN') {
        throw new HttpError(400, 'Expenses can only be paid from Main Store Cash or Cash Admin.');
      }

      await assertTreasuryAccountHasAvailableBalance(tx, paidByAccountHead, Number(req.body.amount ?? 0), expenseDate);

      const created = await tx.expense.create({
        data: {
          shopId: req.body.shopId,
          accountHeadId: req.body.accountHeadId,
          paidByAccountHeadId: paidByAccountHead.id,
          amount: req.body.amount,
          // Expense posting follows daily-closing logic and is always recorded on today's date.
          expenseDate,
          description: req.body.description,
          createdById: req.user?.id
        }
      });

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: req.body.shopId,
            accountHeadId: expenseHead.id,
            source: FinancialSource.EXPENSE,
            sourceRefId: created.id,
            description: req.body.description,
            direction: FinancialDirection.DEBIT,
            amount: req.body.amount,
            createdById: req.user?.id
          },
          {
            shopId: mainShop.id,
            accountHeadId: paidByAccountHead.id,
            source: FinancialSource.EXPENSE,
            sourceRefId: created.id,
            description: `Expense for shop ${req.body.shopId} paid from ${paidByAccountHead.code} | ${req.body.description}`,
            direction: FinancialDirection.CREDIT,
            amount: req.body.amount,
            createdById: req.user?.id
          }
        ],
        { label: `Expense voucher ${created.id}` }
      );

      await audit(tx, {
        shopId: req.body.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'Expense',
        entityId: created.id,
        details: {
          expenseHead: expenseHead.code,
          paidByAccount: paidByAccountHead.code,
          fundingShopId: mainShop.id,
          amount: Number(req.body.amount ?? 0)
        }
      });

      return created;
    });

    res.status(201).json(expense);
  })
);

financeRouter.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const payableStatuses = [
      PurchaseOrderStatus.SUBMITTED,
      PurchaseOrderStatus.ORDERED,
      PurchaseOrderStatus.PARTIALLY_RECEIVED,
      PurchaseOrderStatus.RECEIVED
    ] as const;
    const payableStatusSql = Prisma.join(
      payableStatuses.map((status) => Prisma.sql`CAST(${status} AS "PurchaseOrderStatus")`)
    );

    const [incomeCredits, incomeDebits, expenseDebits, expenseCredits, receivables, receivableAccountsCount, payableSummary] =
      await Promise.all([
      prisma.financialTransaction.aggregate({
        where: {
          shopId,
          accountHead: { type: 'INCOME' },
          direction: FinancialDirection.CREDIT
        },
        _sum: { amount: true }
      }),
      prisma.financialTransaction.aggregate({
        where: {
          shopId,
          accountHead: { type: 'INCOME' },
          direction: FinancialDirection.DEBIT
        },
        _sum: { amount: true }
      }),
      prisma.financialTransaction.aggregate({
        where: {
          shopId,
          accountHead: { type: 'EXPENSE' },
          direction: FinancialDirection.DEBIT
        },
        _sum: { amount: true }
      }),
      prisma.financialTransaction.aggregate({
        where: {
          shopId,
          accountHead: { type: 'EXPENSE' },
          direction: FinancialDirection.CREDIT
        },
        _sum: { amount: true }
      }),
      prisma.sale.aggregate({
        where: {
          shopId,
          status: 'CONFIRMED'
        },
        _sum: { dueTotal: true }
      }),
      prisma.sale.count({
        where: {
          shopId,
          status: 'CONFIRMED',
          dueTotal: { gt: 0 }
        }
      }),
      prisma.$queryRaw<Array<{ payableTotal: Prisma.Decimal | number | string | null; payableOrderCount: bigint | number | string | null }>>(
        Prisma.sql`
          SELECT
            COALESCE(
              SUM(GREATEST(COALESCE("totalAmount", 0) - COALESCE("prepaymentAmount", 0), 0)),
              0
            ) AS "payableTotal",
            COALESCE(
              SUM(
                CASE
                  WHEN COALESCE("totalAmount", 0) - COALESCE("prepaymentAmount", 0) > 0 THEN 1
                  ELSE 0
                END
              ),
              0
            ) AS "payableOrderCount"
          FROM "PurchaseOrder"
          WHERE "shopId" = ${shopId}
            AND "status" IN (${payableStatusSql})
        `
      )
    ]);

    const incomeTotal =
      Number(incomeCredits._sum.amount ?? 0) - Number(incomeDebits._sum.amount ?? 0);
    const expenseTotal =
      Number(expenseDebits._sum.amount ?? 0) - Number(expenseCredits._sum.amount ?? 0);
    const receivableTotal = Number(receivables._sum.dueTotal ?? 0);
    const payableTotals = payableSummary[0] ?? { payableTotal: 0, payableOrderCount: 0 };
    const payableTotal = Number(payableTotals.payableTotal ?? 0);
    const payableOrderCount = Number(payableTotals.payableOrderCount ?? 0);

    res.json({
      incomeTotal,
      expenseTotal,
      net: incomeTotal - expenseTotal,
      receivableTotal,
      payableTotal,
      receivableAccountCount: receivableAccountsCount,
      payableOrderCount
    });
  })
);
