import {
  CreditSaleVoidRequestStatus,
  FinancialDirection,
  FinancialSource,
  Prisma,
  PurchaseCancellationRequestStatus,
  PurchaseOrderStatus,
  PurchasePaymentStatus,
  PurchaseReturnRequestStatus,
  SaleStatus,
  TreasuryMovementType,
  VoucherCancellationStatus,
  VoucherCancellationType
} from '@prisma/client';
import dayjs from 'dayjs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { SYSTEM_ACCOUNT_HEADS, createFinancialEntry, ensureSystemAccountHead } from '../../utils/financial.js';
import { assertMainStoreFinanceAccess, getMainStoreShop } from '../../utils/main-store-finance.js';
import { isPageInBookRange, MANUAL_VOUCHER_MODULES, manualVoucherLabel } from '../../utils/manual-vouchers.js';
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
import {
  SALE_PAYMENT_METHODS,
  getSalePaymentAccountHeadCode,
  normalizeSalePaymentMethod
} from '../sales/service.js';

const accountHeadSchema = z.object({
  shopId: z.string().uuid(),
  parentAccountHeadId: z.string().uuid().nullable().optional(),
  code: z.string().min(2),
  name: z.string().min(2),
  type: z.enum(['INCOME', 'EXPENSE', 'ASSET', 'LIABILITY', 'EQUITY']),
  isSystem: z.boolean().optional().default(false)
});

const expenseSchema = z.object({
  shopId: z.string().uuid(),
  accountHeadId: z.string().uuid(),
  paidByAccountHeadId: z.string().uuid().optional(),
  amount: z.coerce.number().positive(),
  description: z.string().min(3)
});

const expenseContextQuerySchema = z.object({
  shopId: z.string().uuid()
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

const salePaymentSchema = z
  .object({
    shopId: z.string().uuid(),
    saleId: z.string().uuid(),
    paymentMethod: z.enum(SALE_PAYMENT_METHODS).optional().default('CASH'),
    manualBookNo: z.coerce.number().int().min(1).max(999),
    manualPageNo: z.coerce.number().int().min(1).max(999999),
    amount: z.coerce.number().positive(),
    notes: z.string().trim().max(400).optional()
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
    notes: z.string().trim().max(400).optional()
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
  reason: z.string().trim().min(5).max(500)
});

const voucherCancellationReviewSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).optional()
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
const TREASURY_MAJOR_ACCOUNT_CODES = ['CASH_ADMIN', 'MMM', 'MHM'] as const;

const purchasePaymentSchema = z.object({
  shopId: z.string().uuid(),
  purchaseOrderId: z.string().uuid(),
  payerAccountHeadId: z.string().uuid().optional(),
  payerAccountCode: z.enum(PURCHASE_SETTLEMENT_ACCOUNT_CODES).optional().default('MMM'),
  amount: z.coerce.number().positive(),
  notes: z.string().trim().max(400).optional()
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
    notes: z.string().trim().max(400).optional()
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
  notes: z.string().trim().max(600).optional()
});

const dailyClosingApprovalSchema = z.object({
  shopId: z.string().uuid()
});

const dailyClosingReviewSchema = z
  .object({
    shopId: z.string().uuid(),
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNotes: z.string().trim().max(500).optional()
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

const MAX_VOUCHER_RETRIES = 12;

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getTodayRange() {
  return {
    start: dayjs().startOf('day').toDate(),
    end: dayjs().endOf('day').toDate()
  };
}

type TreasuryGroupCode = (typeof TREASURY_GROUP_CODES)[number];

function isTreasuryGroupCode(value: string): value is TreasuryGroupCode {
  return (TREASURY_GROUP_CODES as readonly string[]).includes(value);
}

function resolveTreasuryGroupCode(head?: {
  code?: string | null;
  parentAccountHead?: { code?: string | null } | null;
} | null): TreasuryGroupCode | null {
  const code = String(head?.code ?? '').toUpperCase();
  const parentCode = String(head?.parentAccountHead?.code ?? '').toUpperCase();

  if (isTreasuryGroupCode(code)) {
    return code;
  }
  if (isTreasuryGroupCode(parentCode)) {
    return parentCode;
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
      { accountHead: { parentAccountHead: { code: { in: [...TREASURY_MAJOR_ACCOUNT_CODES] } } } }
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
          { code: { in: [...TREASURY_GROUP_CODES] } },
          { parentAccountHead: { code: { in: [...TREASURY_MAJOR_ACCOUNT_CODES] } } }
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
          { accountHead: { code: { in: [...TREASURY_GROUP_CODES] } } },
          { accountHead: { parentAccountHead: { code: { in: [...TREASURY_MAJOR_ACCOUNT_CODES] } } } }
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
  parentAccountHead?: { code?: string | null } | null;
} | null) {
  if (!head) {
    return 'treasury account';
  }

  if (head.parentAccountHead?.code) {
    return `${head.parentAccountHead.code} / ${head.code} - ${head.name}`;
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
          { accountHead: { code: { in: [...TREASURY_GROUP_CODES] } } },
          { accountHead: { parentAccountHead: { code: { in: [...TREASURY_MAJOR_ACCOUNT_CODES] } } } }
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

async function createFinancialEntryForAccountHead(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    accountHeadId: string;
    source: FinancialSource;
    sourceRefId?: string;
    description: string;
    direction: FinancialDirection;
    amount: number;
    createdById?: string;
  }
) {
  const latest = await tx.financialTransaction.findFirst({
    where: { transactionNo: { startsWith: 'TRX-' } },
    select: { transactionNo: true },
    orderBy: { transactionNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_VOUCHER_RETRIES; attempt += 1) {
    const transactionNo = nextCodeFromLatest('TRX', latest?.transactionNo, attempt);

    try {
      return await tx.financialTransaction.create({
        data: {
          shopId: input.shopId,
          transactionNo,
          transactionDate: new Date(),
          accountHeadId: input.accountHeadId,
          source: input.source,
          sourceRefId: input.sourceRefId,
          description: input.description,
          direction: input.direction,
          amount: input.amount,
          createdById: input.createdById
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

  throw new HttpError(500, 'Failed to generate financial transaction number');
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
    treasurySnapshot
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
      buildTreasurySnapshot(shopId, end)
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
    rejectedCount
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
      .watermark span { transform: rotate(-24deg); font-size: 82px; font-weight: 800; letter-spacing: 6px; opacity: 0.08; color: #cf1322; border: 5px solid rgba(207, 19, 34, 0.18); padding: 12px 20px; border-radius: 18px; }
      .sheet > * { position: relative; z-index: 1; }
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

export const financeRouter = Router();
financeRouter.use(authRequired);

financeRouter.get(
  '/account-heads',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    await Promise.all(
      ['CASH', 'CASH_ADMIN', 'MMM', 'MHM', 'TREASURY_ADJUSTMENT'].map((code) =>
        ensureSystemAccountHead(prisma, shopId, code)
      )
    );

    const heads = await prisma.accountHead.findMany({
      where: { shopId },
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
    });
    res.json(heads);
  })
);

financeRouter.get(
  '/expense-context',
  validateQuery(expenseContextQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof expenseContextQuerySchema>;
    await assertMainStoreFinanceAccess(req);

    const mainShop = await getMainStoreShop(prisma);

    await Promise.all(
      ['CASH', 'CASH_ADMIN', 'MMM', 'MHM', 'TREASURY_ADJUSTMENT'].map((code) =>
        ensureSystemAccountHead(prisma, shopId, code)
      )
    );
    await Promise.all(['CASH', 'CASH_ADMIN', 'TREASURY_ADJUSTMENT'].map((code) => ensureSystemAccountHead(prisma, mainShop.id, code)));

    const [shop, heads, treasurySnapshot] = await Promise.all([
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { id: true, code: true, name: true }
      }),
      prisma.accountHead.findMany({
        where: { shopId },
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
      buildTreasurySnapshot(mainShop.id, new Date())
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

    await Promise.all(
      ['CASH', 'CASH_ADMIN', 'MMM', 'MHM', 'TREASURY_ADJUSTMENT'].map((code) =>
        ensureSystemAccountHead(prisma, shopId, code)
      )
    );

    const [shop, heads, treasurySnapshot, orders] = await Promise.all([
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { id: true, code: true, name: true }
      }),
      prisma.accountHead.findMany({
        where: { shopId },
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
      buildTreasurySnapshot(shopId, new Date()),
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
    await assertMainStoreFinanceAccess(req);

    const normalizedCode = req.body.code.trim().toUpperCase();
    const normalizedName = req.body.name.trim();
    let parentAccountHeadId: string | null = req.body.parentAccountHeadId ?? null;

    if (parentAccountHeadId) {
      if (req.user?.roles.includes('System Admin') !== true) {
        throw new HttpError(403, 'Only System Admin can create subaccounts under MMM or MHM.');
      }

      const parent = await prisma.accountHead.findFirst({
        where: {
          id: parentAccountHeadId,
          shopId: req.body.shopId
        }
      });

      if (!parent) {
        throw new HttpError(404, 'Selected parent account head was not found in this shop.');
      }

      if (!['MMM', 'MHM'].includes(parent.code)) {
        throw new HttpError(400, 'Subaccounts can currently be created only under MMM or MHM.');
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
        isSystem: req.body.isSystem
      }
    });
    res.status(201).json(head);
  })
);

financeRouter.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const txns = await prisma.financialTransaction.findMany({
      where: { shopId },
      include: { accountHead: true },
      orderBy: { transactionDate: 'desc' }
    });

    res.json(txns);
  })
);

financeRouter.get(
  '/customer-ledgers',
  validateQuery(customerLedgerListQuerySchema),
  asyncHandler(async (req, res) => {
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
    const { shopId, q } = req.query as z.infer<typeof customerLedgerListQuerySchema>;
    assertShopAccess(req, shopId);

    const [rows, shop] = await Promise.all([
      getCustomerLedgerRows(shopId, q),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { code: true, name: true }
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
          <td>${row.code}</td>
          <td>${row.businessName || row.fullName}</td>
          <td>${row.lastActivityDate ? dayjs(row.lastActivityDate).format('DD MMM YYYY') : '-'}</td>
          <td style="text-align:right;">${Number(row.openingBalance ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.debitTotal ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.creditTotal ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(row.closingBalance ?? 0).toFixed(2)}</td>
          <td>${row.balanceSide ?? '-'}</td>
        </tr>`
            )
            .join('')
        : '<tr><td colspan="8">No credit-ledger customers found for the current filter.</td></tr>';

    const body = `
      <div class="head">
        <h1 class="title">Customer Ledger Summary</h1>
        <div class="muted">${shop.code} - ${shop.name}</div>
      </div>
      <table class="meta">
        <tr><td><strong>Printed At</strong></td><td>${dayjs().format('DD MMM YYYY, hh:mm:ss A')}</td><td><strong>Filter</strong></td><td>${q?.trim() || 'All credit customers'}</td></tr>
      </table>
      <table class="meta">
        <tr>
          <td><strong>Code</strong></td>
          <td><strong>Customer</strong></td>
          <td><strong>Last Date</strong></td>
          <td><strong>Opening</strong></td>
          <td><strong>Debit</strong></td>
          <td><strong>Credit</strong></td>
          <td><strong>Closing</strong></td>
          <td><strong>Side</strong></td>
        </tr>
        ${rowHtml}
        <tr>
          <td colspan="4"><strong>Total</strong></td>
          <td style="text-align:right;"><strong>${totals.debit.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${totals.credit.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${totals.closing.toFixed(2)}</strong></td>
          <td><strong>${describeLedgerBalance(totals.closing)}</strong></td>
        </tr>
      </table>
      <div class="print-note">Opening is 0 for this all-time summary. Debit represents invoiced amount, credit represents received amount plus advance receipts.</div>
    `;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintPage(`Customer Ledger Summary ${shop.code}`, body));
  })
);

financeRouter.get(
  '/customer-ledgers/:customerId/print',
  validateQuery(customerLedgerDetailQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof customerLedgerDetailQuerySchema>;
    assertShopAccess(req, shopId);

    const [detail, shop] = await Promise.all([
      getCustomerLedgerDetail(shopId, req.params.customerId),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { code: true, name: true }
      })
    ]);

    const rowsHtml =
      detail.entries.length > 0
        ? detail.entries
            .map(
              (entry) => `
        <tr>
          <td>${dayjs(entry.entryDate).format('DD MMM YYYY')}</td>
          <td>${entry.refNo}</td>
          <td>${entry.particulars}</td>
          <td style="text-align:right;">${Number(entry.openingBalance ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.debit ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.credit ?? 0).toFixed(2)}</td>
          <td style="text-align:right;">${Number(entry.closingBalance ?? 0).toFixed(2)}</td>
          <td>${entry.balanceSide}</td>
        </tr>`
            )
            .join('')
        : '<tr><td colspan="8">No ledger transactions found.</td></tr>';

    const body = `
      <div class="head">
        <h1 class="title">Customer Ledger</h1>
        <div class="muted">${shop.code} - ${shop.name}</div>
      </div>
      <table class="meta">
        <tr><td><strong>Customer Code</strong></td><td>${detail.customer.code}</td><td><strong>Business Name</strong></td><td>${detail.customer.businessName || detail.customer.fullName}</td></tr>
        <tr><td><strong>Contact</strong></td><td>${detail.customer?.fullName || '-'}</td><td><strong>Phone</strong></td><td>${detail.customer?.phone || '-'}</td></tr>
        <tr><td><strong>Region</strong></td><td>${detail.customer.region || '-'}</td><td><strong>Sales Manager</strong></td><td>${detail.customer.salesManagerName || '-'}</td></tr>
      </table>
      <table class="meta">
        <tr><td><strong>Opening</strong></td><td>${Number(detail.summary.openingBalance ?? 0).toFixed(2)}</td><td><strong>Debit</strong></td><td>${Number(detail.summary.debitTotal ?? 0).toFixed(2)}</td></tr>
        <tr><td><strong>Credit</strong></td><td>${Number(detail.summary.creditTotal ?? 0).toFixed(2)}</td><td><strong>Closing</strong></td><td>${Number(detail.summary.closingBalance ?? 0).toFixed(2)} ${detail.summary.balanceSide}</td></tr>
      </table>
      <table class="meta">
        <tr>
          <td><strong>Date</strong></td>
          <td><strong>Ref</strong></td>
          <td><strong>Particulars</strong></td>
          <td><strong>Opening</strong></td>
          <td><strong>Debit</strong></td>
          <td><strong>Credit</strong></td>
          <td><strong>Closing</strong></td>
          <td><strong>Side</strong></td>
        </tr>
        ${rowsHtml}
      </table>
      <div class="print-note">Debit represents billed amount. Credit represents received amount plus advance receipts. Closing shows the running receivable balance.</div>
    `;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintPage(`Customer Ledger ${detail.customer.code}`, body));
  })
);

financeRouter.get(
  '/credit-sales',
  validateQuery(creditSalesQuerySchema),
  asyncHandler(async (req, res) => {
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
  '/sale-payments',
  asyncHandler(async (req, res) => {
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
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const [snapshot, shop] = await Promise.all([
      buildTreasurySnapshot(shopId, new Date()),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { code: true, name: true }
      })
    ]);

    const accountRows = snapshot.accounts
      .map(
        (account) => `
        <tr>
          <td>${account.parentAccountHead?.code ? `${account.parentAccountHead.code} / ${account.code}` : account.code}</td>
          <td>${account.name}</td>
          <td>${account.groupCode === 'CASH' ? 'Cash Drawer' : account.groupCode ?? '-'}</td>
          <td style="text-align:right;">${Number(account.balance ?? 0).toFixed(2)}</td>
        </tr>`
      )
      .join('');

    const body = `
      <div class="head">
        <h1 class="title">Treasury Balance Sheet</h1>
        <div class="muted">${shop.code} - ${shop.name}</div>
      </div>
      <table class="meta">
        <tr><td><strong>As Of</strong></td><td>${dayjs().format('DD MMM YYYY, hh:mm:ss A')}</td><td><strong>Total Tracked Treasury</strong></td><td>${snapshot.groups.totalTracked.toFixed(2)}</td></tr>
        <tr><td><strong>Cash Drawer</strong></td><td>${snapshot.groups.cashDrawer.toFixed(2)}</td><td><strong>Cash Admin</strong></td><td>${snapshot.groups.cashAdmin.toFixed(2)}</td></tr>
        <tr><td><strong>MMM Group</strong></td><td>${snapshot.groups.mmm.toFixed(2)}</td><td><strong>MHM Group</strong></td><td>${snapshot.groups.mhm.toFixed(2)}</td></tr>
        <tr><td><strong>Major Head Total</strong></td><td>${snapshot.groups.totalMajor.toFixed(2)}</td><td><strong>Printed By</strong></td><td>${req.user?.username ?? 'System'}</td></tr>
      </table>
      <table class="meta">
        <tr>
          <td><strong>Account</strong></td>
          <td><strong>Name</strong></td>
          <td><strong>Group</strong></td>
          <td><strong>Available Balance</strong></td>
        </tr>
        ${accountRows}
      </table>
      <table class="meta" style="margin-top: 20px;">
        <tr><td><strong>Prepared By</strong></td><td style="height: 48px;"></td><td><strong>Verified By</strong></td><td></td></tr>
      </table>
      <div class="print-note">Use this balance sheet for treasury handover and reconciliation support.</div>
    `;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintPage(`Treasury Balance Sheet ${shop.code}`, body));
  })
);

financeRouter.get(
  '/treasury-reconciliation',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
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
    const { shopId } = req.query as z.infer<typeof treasuryMovementQuerySchema>;
    assertShopAccess(req, shopId);

    const [reconciliation, shop] = await Promise.all([
      buildTreasuryReconciliation(shopId, new Date()),
      prisma.shop.findUniqueOrThrow({
        where: { id: shopId },
        select: { code: true, name: true }
      })
    ]);

    const rowsHtml =
      reconciliation.rows.length > 0
        ? reconciliation.rows
            .map(
              (row) => `
        <tr>
          <td>${row.parentAccountHead?.code ? `${row.parentAccountHead.code} / ${row.code}` : row.code}</td>
          <td>${row.name}</td>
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
    const body = `
      <div class="head">
        <h1 class="title">Treasury Reconciliation Report</h1>
        <div class="muted">${shop.code} - ${shop.name}</div>
      </div>
      <table class="meta">
        <tr><td><strong>As Of</strong></td><td>${dayjs(reconciliation.asOf).format('DD MMM YYYY, hh:mm:ss A')}</td><td><strong>Printed By</strong></td><td>${req.user?.username ?? 'System'}</td></tr>
      </table>
      <table class="meta">
        <tr>
          <td><strong>Account</strong></td>
          <td><strong>Name</strong></td>
          <td><strong>Closing Alloc.</strong></td>
          <td><strong>Operating In</strong></td>
          <td><strong>Direct Receive</strong></td>
          <td><strong>Transfer In</strong></td>
          <td><strong>Transfer Out</strong></td>
          <td><strong>Supplier Pay</strong></td>
          <td><strong>Expense</strong></td>
          <td><strong>Other Out</strong></td>
          <td><strong>Balance</strong></td>
        </tr>
        ${rowsHtml}
        <tr>
          <td colspan="2"><strong>Total</strong></td>
          <td style="text-align:right;"><strong>${summary.closingAllocation.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.operatingIn.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.directReceive.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.transferIn.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.transferOut.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.supplierPayments.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.expenses.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.otherOut.toFixed(2)}</strong></td>
          <td style="text-align:right;"><strong>${summary.balance.toFixed(2)}</strong></td>
        </tr>
      </table>
      <div class="print-note">Closing allocation shows day-end handover assigned into Cash Admin, MMM, or MHM. Operating in captures tracked receipts posted directly to treasury accounts, such as cash collections into the drawer.</div>
    `;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderPrintPage(`Treasury Reconciliation ${shop.code}`, body));
  })
);

financeRouter.get(
  '/treasury-movements',
  validateQuery(treasuryMovementQuerySchema),
  asyncHandler(async (req, res) => {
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
    const movement = await prisma.treasuryMovement.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        shop: {
          select: { code: true, name: true }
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

    const html = await renderThermalReceiptPage({
      title: movement.movementType === TreasuryMovementType.TRANSFER ? 'TREASURY TRANSFER' : 'TREASURY RECEIVE',
      brand: buildBrandProfile(movement.shop),
      metaLines: [
        `Voucher: ${movement.movementNo}`,
        `Date: ${dayjs(movement.movementDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Movement: ${movement.movementType}`,
        `Amount: ${formatMoney(movement.amount)}`,
        `From: ${
          movement.fromAccountHead
            ? `${movement.fromAccountHead.parentAccountHead?.code ? `${movement.fromAccountHead.parentAccountHead.code} / ` : ''}${movement.fromAccountHead.code} - ${movement.fromAccountHead.name}`
            : '-'
        }`,
        `To: ${
          movement.toAccountHead.parentAccountHead?.code ? `${movement.toAccountHead.parentAccountHead.code} / ` : ''
        }${movement.toAccountHead.code} - ${movement.toAccountHead.name}`,
        `Prepared By: ${movement.createdBy?.fullName ?? movement.createdBy?.username ?? '-'}`
      ],
      summaryLines: [{ label: 'Voucher Amount', value: Number(movement.amount ?? 0), emphasize: true }],
      notes: [
        movement.notes?.trim() ? `Notes: ${movement.notes.trim()}` : 'Notes: -',
        movementTitle
      ],
      qrValue,
      qrCaption: 'Internal Voucher Tracking',
      trackingCode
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
    await assertMainStoreFinanceAccess(req);

    if (req.body.movementType === TreasuryMovementType.RECEIVE && req.user?.roles.includes('System Admin') !== true) {
      throw new HttpError(403, 'Only System Admin can record Receive Into Treasury entries.');
    }

    const amount = roundMoney(Number(req.body.amount ?? 0));
    const postedAt = new Date();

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
        await createFinancialEntryForAccountHead(tx, {
          shopId: req.body.shopId,
          accountHeadId: toAccountHead.id,
          source: FinancialSource.TREASURY,
          sourceRefId: createdMovement.id,
          description: `Treasury receive ${createdMovement.movementNo} into ${toAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
          direction: FinancialDirection.DEBIT,
          amount,
          createdById: req.user?.id
        });

        await createFinancialEntry(tx, {
          shopId: req.body.shopId,
          accountHeadCode: 'TREASURY_ADJUSTMENT',
          source: FinancialSource.TREASURY,
          sourceRefId: createdMovement.id,
          description: `Treasury receive balancing entry ${createdMovement.movementNo}`,
          direction: FinancialDirection.CREDIT,
          amount,
          createdById: req.user?.id
        });
      } else {
        if (!fromAccountHead) {
          throw new HttpError(400, 'From account is required for treasury transfers.');
        }

        await assertTreasuryAccountHasAvailableBalance(tx, fromAccountHead, amount, postedAt);

        await createFinancialEntryForAccountHead(tx, {
          shopId: req.body.shopId,
          accountHeadId: fromAccountHead.id,
          source: FinancialSource.TREASURY,
          sourceRefId: createdMovement.id,
          description: `Treasury transfer ${createdMovement.movementNo} from ${fromAccountHead.code} to ${toAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
          direction: FinancialDirection.CREDIT,
          amount,
          createdById: req.user?.id
        });

        await createFinancialEntryForAccountHead(tx, {
          shopId: req.body.shopId,
          accountHeadId: toAccountHead.id,
          source: FinancialSource.TREASURY,
          sourceRefId: createdMovement.id,
          description: `Treasury transfer ${createdMovement.movementNo} into ${toAccountHead.code} from ${fromAccountHead.code}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
          direction: FinancialDirection.DEBIT,
          amount,
          createdById: req.user?.id
        });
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

      await createFinancialEntry(tx, {
        shopId: sale.shopId,
        accountHeadCode: getSalePaymentAccountHeadCode(paymentMethod),
        source: FinancialSource.SALE,
        sourceRefId: createdPayment.id,
        description: `Customer payment voucher ${createdPayment.voucherNo} for ${sale.invoiceNo}`,
        direction: FinancialDirection.DEBIT,
        amount,
        createdById: req.user?.id
      });

      await createFinancialEntry(tx, {
        shopId: sale.shopId,
        accountHeadCode: 'RECEIVABLE',
        source: FinancialSource.SALE,
        sourceRefId: createdPayment.id,
        description: `Receivable settled by ${createdPayment.voucherNo} for ${sale.invoiceNo}`,
        direction: FinancialDirection.CREDIT,
        amount,
        createdById: req.user?.id
      });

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
    await assertMainStoreFinanceAccess(req);

    const paymentMethod = normalizeSalePaymentMethod(req.body.paymentMethod) ?? 'CASH';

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

      await createFinancialEntryForAccountHead(tx, {
        shopId: mainShop.id,
        accountHeadId: receivedIntoHead.id,
        source: FinancialSource.CUSTOMER_ADVANCE,
        sourceRefId: createdAdvance.id,
        description: `Customer advance ${createdAdvance.receiptNo} received for ${customer.businessName || customer.fullName}`,
        direction: FinancialDirection.DEBIT,
        amount: Number(req.body.amount ?? 0),
        createdById: req.user?.id
      });

      await createFinancialEntryForAccountHead(tx, {
        shopId: req.body.shopId,
        accountHeadId: advanceLiabilityHead.id,
        source: FinancialSource.CUSTOMER_ADVANCE,
        sourceRefId: createdAdvance.id,
        description: `Customer advance liability ${createdAdvance.receiptNo} for ${customer.businessName || customer.fullName}`,
        direction: FinancialDirection.CREDIT,
        amount: Number(req.body.amount ?? 0),
        createdById: req.user?.id
      });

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

      const voucher = await createFinancialEntryForAccountHead(tx, {
        shopId: currentOrder.shopId,
        accountHeadId: payerAccountHead.id,
        source: FinancialSource.PURCHASE,
        sourceRefId: currentOrder.id,
        description: `Supplier payment voucher ${currentOrder.orderNo} | AHL ${currentOrder.ahlOrderNo ?? '-'} | Supplier ${currentOrder.supplier.name} | Paid By ${payerAccountHead.code} | Amount ${amount.toFixed(2)}${req.body.notes ? ` | ${req.body.notes}` : ''}`,
        direction: FinancialDirection.CREDIT,
        amount,
        createdById: req.user?.id
      });

      if (!voucher) {
        throw new HttpError(500, 'Failed to create supplier payment voucher');
      }

      if (amount > 0) {
        await createFinancialEntry(tx, {
          shopId: currentOrder.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: currentOrder.id,
          description: `Accounts payable settled by ${voucher.transactionNo} for ${currentOrder.orderNo}`,
          direction: FinancialDirection.DEBIT,
          amount,
          createdById: req.user?.id
        });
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
          TREASURY_GROUP_CODES.includes(voucher.accountHead.code as (typeof TREASURY_GROUP_CODES)[number]) ||
          TREASURY_MAJOR_ACCOUNT_CODES.includes(
            voucher.accountHead.parentAccountHead?.code as (typeof TREASURY_MAJOR_ACCOUNT_CODES)[number]
          );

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
  requireRole(['System Admin'], 'Voucher cancellation approval is restricted to System Admin'),
  validateBody(voucherCancellationReviewSchema),
  asyncHandler(async (req, res) => {
    const existingRequest = await prisma.voucherCancellationRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!existingRequest) {
      throw new HttpError(404, 'Voucher cancellation request was not found.');
    }

    if (existingRequest.status !== VoucherCancellationStatus.REQUESTED) {
      throw new HttpError(409, 'Only pending voucher cancellation requests can be reviewed.');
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

          await createFinancialEntry(tx, {
            shopId: payment.sale.shopId,
            accountHeadCode: getSalePaymentAccountHeadCode(paymentMethod),
            source: FinancialSource.SALE,
            sourceRefId: payment.id,
            description: `Cancellation reversal for ${payment.voucherNo} on ${payment.sale.invoiceNo}`,
            direction: FinancialDirection.CREDIT,
            amount,
            createdById: req.user?.id
          });

          await createFinancialEntry(tx, {
            shopId: payment.sale.shopId,
            accountHeadCode: 'RECEIVABLE',
            source: FinancialSource.SALE,
            sourceRefId: payment.id,
            description: `Receivable restored by cancellation ${payment.voucherNo} for ${payment.sale.invoiceNo}`,
            direction: FinancialDirection.DEBIT,
            amount,
            createdById: req.user?.id
          });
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

          await createFinancialEntryForAccountHead(tx, {
            shopId: mainShop.id,
            accountHeadId: advance.receivedIntoAccountHeadId,
            source: FinancialSource.CUSTOMER_ADVANCE,
            sourceRefId: advance.id,
            description: `Cancellation reversal for advance ${advance.receiptNo} from ${advance.customer.businessName?.trim() || advance.customer.fullName}`,
            direction: FinancialDirection.CREDIT,
            amount,
            createdById: req.user?.id
          });

          await createFinancialEntryForAccountHead(tx, {
            shopId: advance.shopId,
            accountHeadId: advanceLiabilityHead.id,
            source: FinancialSource.CUSTOMER_ADVANCE,
            sourceRefId: advance.id,
            description: `Customer advance liability reversed by cancellation ${advance.receiptNo}`,
            direction: FinancialDirection.DEBIT,
            amount,
            createdById: req.user?.id
          });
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

          await createFinancialEntryForAccountHead(tx, {
            shopId: order.shopId,
            accountHeadId: voucher.accountHeadId,
            source: FinancialSource.PURCHASE,
            sourceRefId: order.id,
            description: `Cancellation reversal for supplier payment ${voucher.transactionNo} on ${order.orderNo}`,
            direction: reverseDirection(voucher.direction),
            amount,
            createdById: req.user?.id
          });

          await createFinancialEntry(tx, {
            shopId: order.shopId,
            accountHeadCode: 'PAYABLE',
            source: FinancialSource.PURCHASE,
            sourceRefId: order.id,
            description: `Accounts payable restored by cancellation ${voucher.transactionNo} for ${order.orderNo}`,
            direction: FinancialDirection.CREDIT,
            amount,
            createdById: req.user?.id
          });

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
    assertShopAccess(req, req.body.shopId);

    const requestedOpeningAmount = roundMoney(Number(req.body.openingAmount ?? 0));
    const canAdjustOpeningAmount = req.user?.roles.includes('System Admin') === true;

    const payload = await buildDailyClosingPayload(
      req.body.shopId,
      canAdjustOpeningAmount ? requestedOpeningAmount : undefined
    );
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
  requireRole(['System Admin'], 'Daily closing review is restricted to System Admin'),
  validateBody(dailyClosingReviewSchema),
  asyncHandler(async (req, res) => {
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
  requireRole(['System Admin'], 'Daily closing approval is restricted to System Admin'),
  validateBody(dailyClosingApprovalSchema),
  asyncHandler(async (req, res) => {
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
        select: { name: true, code: true }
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

    const html = await renderThermalReceiptPage({
      title: 'DAILY CLOSING',
      brand: buildBrandProfile(shop),
      metaLines: [
        `Closing Date: ${dayjs(payload.closingDate).format('DD-MMM-YYYY')}`,
        `Saved At: ${payload.savedAt ? dayjs(payload.savedAt).format('DD-MMM-YYYY hh:mm A') : 'Not saved yet'}`,
        `Status: ${payload.approvalStatus}`,
        `Saved By: ${payload.createdByName || '-'}`,
        `Approved By: ${payload.approvedByName || '-'}`
      ],
      summaryLines: [
        { label: 'Opening', value: payload.openingAmount },
        { label: 'Income', value: payload.income.total },
        { label: 'Expenses', value: payload.expenseTotal },
        { label: 'Closing', value: payload.closingAmount, emphasize: true },
        { label: 'Petty Cash', value: payload.pettyCashBalance },
        { label: 'Tomorrow Opening', value: payload.tomorrowOpeningAmount }
      ],
      notes: [
        `Cash ${payload.income.cash.toFixed(2)} | Card ${payload.income.card.toFixed(2)} | Online ${payload.income.onlineTransfer.toFixed(2)}`,
        `MMM ${payload.transfers.toMMM.toFixed(2)} | MHM ${payload.transfers.toMHM.toFixed(2)} | Cash Admin ${payload.transfers.toCashAdmin.toFixed(2)}`,
        `Invoices Today: Service ${payload.invoiceCounts.service} | Sales ${payload.invoiceCounts.sale} | Total ${payload.invoiceCounts.total}`,
        payload.notes?.trim() ? `Notes: ${payload.notes.trim()}` : 'Notes: -'
      ],
      qrValue,
      qrCaption: 'Internal Closing Tracking',
      trackingCode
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
            name: true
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

    const html = await renderThermalReceiptPage({
      title: 'DAILY CLOSING ENTRY',
      brand: buildBrandProfile(closing.shop),
      metaLines: [
        `Closing Date: ${dayjs(closing.closingDate).format('DD-MMM-YYYY')}`,
        `Saved At: ${dayjs(closing.updatedAt).format('DD-MMM-YYYY hh:mm A')}`,
        `Status: ${closing.approvalStatus}`,
        `Saved By: ${closing.createdBy?.fullName ?? closing.createdBy?.username ?? '-'}`,
        `Approved By: ${closing.approvedBy?.fullName ?? closing.approvedBy?.username ?? '-'}`
      ],
      summaryLines: [
        { label: 'Opening', value: Number(closing.openingAmount ?? 0) },
        { label: 'Income', value: Number(closing.incomeTotal ?? 0) },
        { label: 'Expenses', value: Number(closing.expenseTotal ?? 0) },
        { label: 'Closing', value: Number(closing.closingAmount ?? 0), emphasize: true },
        { label: 'Petty Cash', value: Number(mapped.pettyCashBalance ?? 0) },
        { label: 'Allocated', value: Number(mapped.allocatedTotal ?? 0) }
      ],
      notes: [
        `Cash ${Number(closing.cashIncome ?? 0).toFixed(2)} | Card ${Number(closing.cardIncome ?? 0).toFixed(2)} | Online ${Number(closing.onlineTransferIncome ?? 0).toFixed(2)}`,
        `MMM ${Number(closing.transferToMMM ?? 0).toFixed(2)} | MHM ${Number(closing.transferToMHM ?? 0).toFixed(2)} | Cash Admin ${Number(closing.transferToCashAdmin ?? 0).toFixed(2)}`,
        closing.notes?.trim() ? `Closing Notes: ${closing.notes.trim()}` : 'Closing Notes: -',
        closing.reviewNotes?.trim() ? `Review Notes: ${closing.reviewNotes.trim()}` : 'Review Notes: -'
      ],
      qrValue,
      qrCaption: 'Internal Closing Tracking',
      trackingCode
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
            name: true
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

    const html = await renderThermalReceiptPage({
      title: 'CUSTOMER ADVANCE',
      brand: buildBrandProfile(advance.shop),
      metaLines: [
        `Receipt: ${advance.receiptNo}`,
        `Date: ${dayjs(advance.paymentDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Customer: ${advance.customer.businessName?.trim() || advance.customer.fullName}`,
        `Customer Code: ${advance.customer.code}`,
        `Phone: ${advance.customer.phone || '-'}`,
        `B# ${advance.manualBookNo} | P# ${advance.manualPageNo}`,
        `Channel: ${normalizeSalePaymentMethod(advance.paymentMethod) ?? 'Cash'}`,
        `Received Into: ${advance.receivedIntoAccountHead.code} - ${advance.receivedIntoAccountHead.name}`,
        `Prepared By: ${advance.createdBy?.fullName ?? advance.createdBy?.username ?? '-'}`
      ],
      summaryLines: [
        { label: 'Amount', value: formatMoney(advance.amount), emphasize: true },
        { label: 'Status', value: latestCancellation?.status ?? 'ACTIVE' }
      ],
      notes: [
        advance.notes?.trim() || '',
        'Customer advance stays as liability until adjusted against future billing.'
      ].filter(Boolean),
      qrValue,
      qrCaption: 'Scan to Verify',
      trackingCode,
      statusBanner: statusMarkup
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
            shop: true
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

    const html = await renderThermalReceiptPage({
      title: 'PAYMENT RECEIPT',
      brand: buildBrandProfile(payment.sale.shop),
      metaLines: [
        `Voucher: ${payment.voucherNo}`,
        `Invoice: ${payment.sale.invoiceNo}`,
        `Date: ${dayjs(payment.paymentDate).format('DD-MMM-YYYY hh:mm A')}`,
        `Business: ${payment.sale.customer?.businessName?.trim() || payment.sale.customer?.fullName || 'Walk-in Customer'}`,
        `Phone: ${payment.sale.customer?.phone?.trim() || '-'}`,
        payment.manualBookNo && payment.manualPageNo ? `B# ${payment.manualBookNo} | P# ${payment.manualPageNo}` : 'B# - | P# -',
        `Method: ${normalizeSalePaymentMethod(payment.paymentMethod) ?? 'CASH'}`,
        `Prepared By: ${payment.createdBy?.fullName ?? payment.createdBy?.username ?? '-'}`
      ],
      summaryLines: [
        { label: 'Received', value: formatMoney(payment.amount), emphasize: true },
        { label: 'Invoice Paid', value: formatMoney(payment.sale.paidTotal) },
        { label: 'Invoice Due', value: formatMoney(payment.sale.dueTotal) },
        { label: 'Status', value: latestCancellation?.status ?? 'ACTIVE' }
      ],
      notes: [payment.notes?.trim() || ''].filter(Boolean),
      qrValue,
      qrCaption: 'Scan to Verify',
      trackingCode,
      statusBanner: statusMarkup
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
    await assertMainStoreFinanceAccess(req);
    const expenseDate = new Date();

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

      await createFinancialEntryForAccountHead(tx, {
        shopId: req.body.shopId,
        accountHeadId: expenseHead.id,
        source: FinancialSource.EXPENSE,
        sourceRefId: created.id,
        description: req.body.description,
        direction: FinancialDirection.DEBIT,
        amount: req.body.amount,
        createdById: req.user?.id
      });

      await createFinancialEntryForAccountHead(tx, {
        shopId: mainShop.id,
        accountHeadId: paidByAccountHead.id,
        source: FinancialSource.EXPENSE,
        sourceRefId: created.id,
        description: `Expense for shop ${req.body.shopId} paid from ${paidByAccountHead.code} | ${req.body.description}`,
        direction: FinancialDirection.CREDIT,
        amount: req.body.amount,
        createdById: req.user?.id
      });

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

    const [incomeCredits, incomeDebits, expenseDebits, expenseCredits, receivables, receivableAccountsCount, payables] =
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
        select: {
          totalAmount: true,
          prepaymentAmount: true
        }
      })
    ]);

    const incomeTotal =
      Number(incomeCredits._sum.amount ?? 0) - Number(incomeDebits._sum.amount ?? 0);
    const expenseTotal =
      Number(expenseDebits._sum.amount ?? 0) - Number(expenseCredits._sum.amount ?? 0);
    const receivableTotal = Number(receivables._sum.dueTotal ?? 0);
    const payableTotal = payables.reduce((sum, order) => {
      const totalAmount = Number(order.totalAmount ?? 0);
      const paidAmount = Number(order.prepaymentAmount ?? 0);
      return sum + Math.max(totalAmount - paidAmount, 0);
    }, 0);

    res.json({
      incomeTotal,
      expenseTotal,
      net: incomeTotal - expenseTotal,
      receivableTotal,
      payableTotal,
      receivableAccountCount: receivableAccountsCount,
      payableOrderCount: payables.filter((order) => Number(order.totalAmount ?? 0) - Number(order.prepaymentAmount ?? 0) > 0).length
    });
  })
);
