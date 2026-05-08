import { FinancialDirection, FinancialSource } from '@prisma/client';
import {
  buildSaleRevenueEntries,
  getSalePaymentAccountHeadCode,
  getSaleReceiptDescription
} from '../src/modules/sales/service.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import {
  createBalancedFinancialEntries,
  createFinancialPostingGroupId,
  ensureSystemAccountHead
} from '../src/utils/financial.js';
import { getMainStoreShop } from '../src/utils/main-store-finance.js';
import { createPlatformBackupSnapshot } from '../src/utils/platform-backup.js';

interface LegacyTxnRow {
  id: string;
  shopId: string;
  source: FinancialSource;
  sourceRefId: string | null;
  direction: FinancialDirection;
  amount: string;
}

interface LegacyGroup {
  source: FinancialSource;
  sourceRefId: string | null;
  rows: LegacyTxnRow[];
}

interface RepairStats {
  backupPath: string;
  deletedZeroRows: number;
  postingGroupsBackfilled: number;
  postingRowsBackfilled: number;
  rebuiltSourceGroups: number;
  rebuiltSourceRowsDeleted: number;
  unresolvedGroups: Array<{
    source: FinancialSource;
    sourceRefId: string | null;
    reason: string;
    rowCount: number;
  }>;
}

function groupKey(row: LegacyTxnRow) {
  return `${row.source}::${row.sourceRefId ?? 'NO_REF'}`;
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function sumByDirection(rows: LegacyTxnRow[], direction: FinancialDirection) {
  return roundMoney(
    rows
      .filter((row) => row.direction === direction)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)
  );
}

function isZeroOnlyGroup(group: LegacyGroup) {
  return group.rows.every((row) => Math.abs(Number(row.amount ?? 0)) <= 0.004);
}

function isBalancedGroup(group: LegacyGroup) {
  if (group.rows.length < 2) {
    return false;
  }

  const hasDebit = group.rows.some((row) => row.direction === FinancialDirection.DEBIT);
  const hasCredit = group.rows.some((row) => row.direction === FinancialDirection.CREDIT);
  if (!hasDebit || !hasCredit) {
    return false;
  }

  const debitTotal = sumByDirection(group.rows, FinancialDirection.DEBIT);
  const creditTotal = sumByDirection(group.rows, FinancialDirection.CREDIT);
  return Math.abs(debitTotal - creditTotal) <= 0.004;
}

async function rebuildSaleGroup(sourceRefId: string) {
  return prisma.$transaction(async (tx) => {
    const deleteResult = await tx.financialTransaction.deleteMany({
      where: {
        source: FinancialSource.SALE,
        sourceRefId,
        postingGroupId: null
      }
    });

    const sale = await tx.sale.findUnique({
      where: { id: sourceRefId },
      include: {
        items: {
          select: {
            partId: true,
            lineTotal: true,
            discount: true
          }
        }
      }
    });

    if (sale) {
      const lines = [];

      if (Number(sale.netTotal ?? 0) > 0) {
        lines.push(
          ...buildSaleRevenueEntries({
            shopId: sale.shopId,
            saleId: sale.id,
            invoiceNo: sale.invoiceNo,
            items: sale.items,
            discountTotal: sale.discountTotal,
            taxTotal: sale.taxTotal,
            direction: FinancialDirection.CREDIT,
            descriptionPrefix: 'invoice'
          })
        );
      }

      if (Number(sale.paidTotal ?? 0) > 0) {
        lines.push({
          shopId: sale.shopId,
          accountHeadCode: getSalePaymentAccountHeadCode(sale.paymentMethod),
          source: FinancialSource.SALE,
          sourceRefId: sale.id,
          description: getSaleReceiptDescription(sale.invoiceNo, sale.paymentMethod),
          direction: FinancialDirection.DEBIT,
          amount: Number(sale.paidTotal ?? 0)
        });
      }

      if (Number(sale.dueTotal ?? 0) > 0) {
        lines.push({
          shopId: sale.shopId,
          accountHeadCode: 'RECEIVABLE',
          source: FinancialSource.SALE,
          sourceRefId: sale.id,
          description: `Receivable for ${sale.invoiceNo}`,
          direction: FinancialDirection.DEBIT,
          amount: Number(sale.dueTotal ?? 0)
        });
      }

      if (lines.length >= 2) {
        await createBalancedFinancialEntries(tx, lines, {
          label: `Legacy sale repair ${sale.invoiceNo}`
        });
      }

      return {
        deletedRows: deleteResult.count,
        rebuilt: true
      };
    }

    const payment = await tx.salePayment.findUnique({
      where: { id: sourceRefId },
      include: {
        sale: {
          select: {
            shopId: true,
            invoiceNo: true
          }
        }
      }
    });

    if (!payment) {
      throw new Error('Sale or sale payment source record was not found.');
    }

    if (Number(payment.amount ?? 0) > 0) {
      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: payment.sale.shopId,
            accountHeadCode: getSalePaymentAccountHeadCode(payment.paymentMethod),
            source: FinancialSource.SALE,
            sourceRefId: payment.id,
            description: `Customer payment voucher ${payment.voucherNo} for ${payment.sale.invoiceNo}`,
            direction: FinancialDirection.DEBIT,
            amount: Number(payment.amount ?? 0)
          },
          {
            shopId: payment.sale.shopId,
            accountHeadCode: 'RECEIVABLE',
            source: FinancialSource.SALE,
            sourceRefId: payment.id,
            description: `Receivable settled by ${payment.voucherNo} for ${payment.sale.invoiceNo}`,
            direction: FinancialDirection.CREDIT,
            amount: Number(payment.amount ?? 0)
          }
        ],
        { label: `Legacy customer payment repair ${payment.voucherNo}` }
      );
    }

    return {
      deletedRows: deleteResult.count,
      rebuilt: true
    };
  });
}

async function rebuildExpenseGroup(sourceRefId: string) {
  return prisma.$transaction(async (tx) => {
    const deleteResult = await tx.financialTransaction.deleteMany({
      where: {
        source: FinancialSource.EXPENSE,
        sourceRefId,
        postingGroupId: null
      }
    });

    const expense = await tx.expense.findUnique({
      where: { id: sourceRefId }
    });

    if (!expense) {
      throw new Error('Expense source record was not found.');
    }

    if (Number(expense.amount ?? 0) > 0) {
      const mainShop = await getMainStoreShop(tx);
      const paidByAccount =
        expense.paidByAccountHeadId != null
          ? await tx.accountHead.findUniqueOrThrow({ where: { id: expense.paidByAccountHeadId } })
          : await ensureSystemAccountHead(tx, mainShop.id, 'CASH_ADMIN');

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: expense.shopId,
            accountHeadId: expense.accountHeadId,
            source: FinancialSource.EXPENSE,
            sourceRefId: expense.id,
            description: expense.description,
            direction: FinancialDirection.DEBIT,
            amount: Number(expense.amount ?? 0)
          },
          {
            shopId: paidByAccount.shopId,
            accountHeadId: paidByAccount.id,
            source: FinancialSource.EXPENSE,
            sourceRefId: expense.id,
            description: `Expense for shop ${expense.shopId} paid from ${paidByAccount.code} | ${expense.description}`,
            direction: FinancialDirection.CREDIT,
            amount: Number(expense.amount ?? 0)
          }
        ],
        { label: `Legacy expense repair ${expense.id}` }
      );
    }

    return {
      deletedRows: deleteResult.count,
      rebuilt: true
    };
  });
}

async function rebuildPayrollGroup(sourceRefId: string) {
  return prisma.$transaction(async (tx) => {
    const deleteResult = await tx.financialTransaction.deleteMany({
      where: {
        source: FinancialSource.PAYROLL,
        sourceRefId,
        postingGroupId: null
      }
    });

    const payroll = await tx.payroll.findUnique({
      where: { id: sourceRefId },
      include: {
        employee: {
          select: {
            fullName: true
          }
        }
      }
    });

    if (!payroll) {
      throw new Error('Payroll source record was not found.');
    }

    const netSalary = Number(payroll.netSalary ?? 0);
    if (netSalary > 0) {
      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: payroll.shopId,
            accountHeadCode: 'PAYROLL',
            source: FinancialSource.PAYROLL,
            sourceRefId: payroll.id,
            description: `Payroll ${payroll.payrollMonth} for ${payroll.employee.fullName}`,
            direction: FinancialDirection.DEBIT,
            amount: netSalary
          },
          {
            shopId: payroll.shopId,
            accountHeadCode: 'PAYROLL_PAYABLE',
            source: FinancialSource.PAYROLL,
            sourceRefId: payroll.id,
            description: `Payroll payable ${payroll.payrollMonth} for ${payroll.employee.fullName}`,
            direction: FinancialDirection.CREDIT,
            amount: netSalary
          }
        ],
        { label: `Legacy payroll generation repair ${payroll.payrollMonth} ${payroll.employee.fullName}` }
      );

      if (payroll.status === 'PAID' && payroll.paidByAccountHeadId) {
        const paidByAccount = await tx.accountHead.findUniqueOrThrow({
          where: { id: payroll.paidByAccountHeadId }
        });

        await createBalancedFinancialEntries(
          tx,
          [
            {
              shopId: payroll.shopId,
              accountHeadCode: 'PAYROLL_PAYABLE',
              source: FinancialSource.PAYROLL,
              sourceRefId: payroll.id,
              description: `Payroll payable cleared for ${payroll.employee.fullName} (${payroll.payrollMonth})`,
              direction: FinancialDirection.DEBIT,
              amount: netSalary
            },
            {
              shopId: paidByAccount.shopId,
              accountHeadId: paidByAccount.id,
              source: FinancialSource.PAYROLL,
              sourceRefId: payroll.id,
              description: `Payroll paid for ${payroll.employee.fullName} (${payroll.payrollMonth})`,
              direction: FinancialDirection.CREDIT,
              amount: netSalary
            }
          ],
          { label: `Legacy payroll payment repair ${payroll.payrollMonth} ${payroll.employee.fullName}` }
        );
      }
    }

    return {
      deletedRows: deleteResult.count,
      rebuilt: true
    };
  });
}

async function rebuildWarrantyGroup(sourceRefId: string) {
  return prisma.$transaction(async (tx) => {
    const deleteResult = await tx.financialTransaction.deleteMany({
      where: {
        source: FinancialSource.WARRANTY,
        sourceRefId,
        postingGroupId: null
      }
    });

    const submission = await tx.warrantyAhlSubmission.findUnique({
      where: { id: sourceRefId },
      include: {
        claims: {
          select: {
            ahlRejectedQuantity: true,
            ahlUnitCost: true
          }
        }
      }
    });

    if (!submission) {
      throw new Error('Warranty submission source record was not found.');
    }

    const rejectedAmount = roundMoney(
      submission.claims.reduce((sum, claim) => {
        const rejectedQty = Number(claim.ahlRejectedQuantity ?? 0);
        const unitCost = Number(claim.ahlUnitCost ?? 0);
        return sum + rejectedQty * unitCost;
      }, 0)
    );
    const netReceivable = roundMoney(Number(submission.receivableAmount ?? 0) - rejectedAmount);

    if (netReceivable > 0) {
      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: submission.shopId,
            accountHeadCode: 'RECEIVABLE',
            source: FinancialSource.WARRANTY,
            sourceRefId: submission.id,
            description: `AHL warranty receivable ${submission.ahlNo}`,
            direction: FinancialDirection.DEBIT,
            amount: netReceivable
          },
          {
            shopId: submission.shopId,
            accountHeadCode: 'WARRANTY_RECOVERY',
            source: FinancialSource.WARRANTY,
            sourceRefId: submission.id,
            description: `Warranty recovery booked ${submission.ahlNo}`,
            direction: FinancialDirection.CREDIT,
            amount: netReceivable
          }
        ],
        { label: `Legacy warranty repair ${submission.ahlNo}` }
      );
    }

    return {
      deletedRows: deleteResult.count,
      rebuilt: true
    };
  });
}

async function main() {
  const rows = await prisma.financialTransaction.findMany({
    where: {
      postingGroupId: null
    },
    select: {
      id: true,
      shopId: true,
      source: true,
      sourceRefId: true,
      direction: true,
      amount: true
    },
    orderBy: [{ source: 'asc' }, { sourceRefId: 'asc' }, { transactionNo: 'asc' }]
  });

  const grouped = new Map<string, LegacyGroup>();
  for (const row of rows) {
    const normalized: LegacyTxnRow = {
      ...row,
      amount: String(row.amount ?? 0)
    };
    const key = groupKey(normalized);
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.rows.push(normalized);
    } else {
      grouped.set(key, {
        source: normalized.source,
        sourceRefId: normalized.sourceRefId,
        rows: [normalized]
      });
    }
  }

  const backup = await createPlatformBackupSnapshot(prisma, {
    actor: {
      username: 'CLI',
      fullName: 'Legacy financial posting repair'
    },
    note: 'Pre-repair backup before legacy financial posting cleanup'
  });

  const stats: RepairStats = {
    backupPath: backup.filePath,
    deletedZeroRows: 0,
    postingGroupsBackfilled: 0,
    postingRowsBackfilled: 0,
    rebuiltSourceGroups: 0,
    rebuiltSourceRowsDeleted: 0,
    unresolvedGroups: []
  };

  for (const group of grouped.values()) {
    if (group.sourceRefId == null) {
      stats.unresolvedGroups.push({
        source: group.source,
        sourceRefId: null,
        reason: 'Missing sourceRefId',
        rowCount: group.rows.length
      });
      continue;
    }

    if (isZeroOnlyGroup(group)) {
      const result = await prisma.financialTransaction.deleteMany({
        where: {
          id: {
            in: group.rows.map((row) => row.id)
          }
        }
      });
      stats.deletedZeroRows += result.count;
      continue;
    }

    if (isBalancedGroup(group)) {
      const postingGroupId = createFinancialPostingGroupId();
      const result = await prisma.financialTransaction.updateMany({
        where: {
          id: {
            in: group.rows.map((row) => row.id)
          }
        },
        data: {
          postingGroupId
        }
      });
      stats.postingGroupsBackfilled += 1;
      stats.postingRowsBackfilled += result.count;
      continue;
    }

    try {
      let result: { deletedRows: number; rebuilt: boolean } | null = null;
      switch (group.source) {
        case FinancialSource.SALE:
          result = await rebuildSaleGroup(group.sourceRefId);
          break;
        case FinancialSource.EXPENSE:
          result = await rebuildExpenseGroup(group.sourceRefId);
          break;
        case FinancialSource.PAYROLL:
          result = await rebuildPayrollGroup(group.sourceRefId);
          break;
        case FinancialSource.WARRANTY:
          result = await rebuildWarrantyGroup(group.sourceRefId);
          break;
        default:
          result = null;
      }

      if (!result) {
        stats.unresolvedGroups.push({
          source: group.source,
          sourceRefId: group.sourceRefId,
          reason: 'Unsupported legacy source for auto-repair',
          rowCount: group.rows.length
        });
        continue;
      }

      stats.rebuiltSourceGroups += 1;
      stats.rebuiltSourceRowsDeleted += result.deletedRows;
    } catch (error) {
      stats.unresolvedGroups.push({
        source: group.source,
        sourceRefId: group.sourceRefId,
        reason: error instanceof Error ? error.message : 'Unknown repair failure',
        rowCount: group.rows.length
      });
    }
  }

  console.log(`Environment database: ${env.DATABASE_URL}`);
  console.log(`Backup snapshot: ${stats.backupPath}`);
  console.log(`Deleted zero-amount rows: ${stats.deletedZeroRows}`);
  console.log(`Backfilled posting groups: ${stats.postingGroupsBackfilled}`);
  console.log(`Backfilled posting rows: ${stats.postingRowsBackfilled}`);
  console.log(`Rebuilt legacy source groups: ${stats.rebuiltSourceGroups}`);
  console.log(`Deleted rows during rebuild: ${stats.rebuiltSourceRowsDeleted}`);

  if (stats.unresolvedGroups.length > 0) {
    console.log('Unresolved groups:');
    for (const item of stats.unresolvedGroups) {
      console.log(
        `- ${item.source} :: ${item.sourceRefId ?? 'NO_REF'} :: rows=${item.rowCount} :: ${item.reason}`
      );
    }
  } else {
    console.log('Unresolved groups: none');
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
