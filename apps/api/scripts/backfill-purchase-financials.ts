import { FinancialDirection, FinancialSource, PrismaClient, PurchaseOrderStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { createFinancialEntry } from '../src/utils/financial.js';

type PurchaseTxn = Awaited<ReturnType<typeof prisma.financialTransaction.findMany>>[number];

function money(value: number) {
  return value.toFixed(2);
}

function sumTransactions(rows: PurchaseTxn[], accountCode: string, direction: FinancialDirection) {
  return rows
    .filter((row) => row.accountHead.code === accountCode && row.direction === direction)
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
}

async function backfillPurchaseFinancials() {
  const orders = await prisma.purchaseOrder.findMany({
    where: {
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
    orderBy: [{ submittedAt: 'asc' }, { createdAt: 'asc' }]
  });

  let repairedOrders = 0;
  let createdEntries = 0;
  let updatedPurchaseRows = 0;
  const skippedOrders: string[] = [];

  for (const order of orders) {
    const financialRows = await prisma.financialTransaction.findMany({
      where: {
        shopId: order.shopId,
        source: FinancialSource.PURCHASE,
        sourceRefId: order.id
      },
      include: {
        accountHead: true
      },
      orderBy: { transactionDate: 'asc' }
    });

    const purchaseDebitTotal = sumTransactions(financialRows, 'PURCHASE', FinancialDirection.DEBIT);
    const cashCreditTotal = sumTransactions(financialRows, 'CASH', FinancialDirection.CREDIT);
    const payableCreditTotal = sumTransactions(financialRows, 'PAYABLE', FinancialDirection.CREDIT);
    const payableDebitTotal = sumTransactions(financialRows, 'PAYABLE', FinancialDirection.DEBIT);

    const hasModernEntries =
      cashCreditTotal > 0 || payableCreditTotal > 0 || payableDebitTotal > 0;

    const totalAmount = Number(order.totalAmount ?? 0);
    const paidAmount = Number(order.prepaymentAmount ?? 0);
    const payableAmount = Math.max(totalAmount - paidAmount, 0);
    const overpaidAmount = Math.max(paidAmount - totalAmount, 0);

    let touched = false;

    if (!hasModernEntries) {
      const legacyPurchaseRow =
        financialRows.find((row) => row.accountHead.code === 'PURCHASE' && row.direction === FinancialDirection.DEBIT) ??
        null;

      if (legacyPurchaseRow) {
        const expectedDescription = `Purchase recorded ${order.orderNo} | AHL ${order.ahlOrderNo ?? '-'} | Total ${money(totalAmount)}`;
        if (
          Number(legacyPurchaseRow.amount ?? 0) !== totalAmount ||
          legacyPurchaseRow.description !== expectedDescription
        ) {
          await prisma.financialTransaction.update({
            where: { id: legacyPurchaseRow.id },
            data: {
              amount: totalAmount,
              description: expectedDescription
            }
          });
          updatedPurchaseRows += 1;
          touched = true;
        }
      } else if (totalAmount > 0) {
        await createFinancialEntry(prisma, {
          shopId: order.shopId,
          accountHeadCode: 'PURCHASE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Purchase recorded ${order.orderNo} | AHL ${order.ahlOrderNo ?? '-'} | Total ${money(totalAmount)}`,
          direction: FinancialDirection.DEBIT,
          amount: totalAmount
        });
        createdEntries += 1;
        touched = true;
      }

      if (paidAmount > 0) {
        await createFinancialEntry(prisma, {
          shopId: order.shopId,
          accountHeadCode: 'CASH',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Supplier payment voucher ${order.orderNo} | AHL ${order.ahlOrderNo ?? '-'} | Historical payment ${money(paidAmount)} | Supplier ${order.supplier.name}`,
          direction: FinancialDirection.CREDIT,
          amount: paidAmount
        });
        createdEntries += 1;
        touched = true;
      }

      if (payableAmount > 0) {
        await createFinancialEntry(prisma, {
          shopId: order.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Accounts payable created for ${order.orderNo} | AHL ${order.ahlOrderNo ?? '-'} | Outstanding ${money(payableAmount)}`,
          direction: FinancialDirection.CREDIT,
          amount: payableAmount
        });
        createdEntries += 1;
        touched = true;
      }

      if (overpaidAmount > 0) {
        await createFinancialEntry(prisma, {
          shopId: order.shopId,
          accountHeadCode: 'PAYABLE',
          source: FinancialSource.PURCHASE,
          sourceRefId: order.id,
          description: `Supplier overpayment created for ${order.orderNo} | AHL ${order.ahlOrderNo ?? '-'} | Advance ${money(overpaidAmount)}`,
          direction: FinancialDirection.DEBIT,
          amount: overpaidAmount
        });
        createdEntries += 1;
        touched = true;
      }
    } else {
      skippedOrders.push(order.orderNo);
    }

    if (touched) {
      repairedOrders += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        scannedOrders: orders.length,
        repairedOrders,
        updatedPurchaseRows,
        createdEntries,
        skippedOrders
      },
      null,
      2
    )
  );
}

backfillPurchaseFinancials()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
