import { Prisma, PurchasePaymentStatus } from '@prisma/client';

export function toPurchaseAmount(value: Prisma.Decimal | number | null | undefined) {
  return Number(value ?? 0);
}

export function calculatePurchaseSettlement(
  totalAmountInput: Prisma.Decimal | number | null | undefined,
  returnedAmountInput: Prisma.Decimal | number | null | undefined,
  paidAmountInput: Prisma.Decimal | number | null | undefined
) {
  const totalAmount = Math.max(toPurchaseAmount(totalAmountInput), 0);
  const returnedAmount = Math.min(Math.max(toPurchaseAmount(returnedAmountInput), 0), totalAmount);
  const netAmount = Math.max(totalAmount - returnedAmount, 0);
  const paidAmount = Math.max(toPurchaseAmount(paidAmountInput), 0);
  const payableAmount = Math.max(netAmount - paidAmount, 0);
  const supplierCreditAmount = Math.max(paidAmount - netAmount, 0);

  return {
    totalAmount,
    returnedAmount,
    netAmount,
    paidAmount,
    payableAmount,
    supplierCreditAmount
  };
}

export function computePurchasePaymentStatus(
  netAmountInput: Prisma.Decimal | number | null | undefined,
  paidAmountInput: Prisma.Decimal | number | null | undefined
): PurchasePaymentStatus {
  const netAmount = Math.max(toPurchaseAmount(netAmountInput), 0);
  const paidAmount = Math.max(toPurchaseAmount(paidAmountInput), 0);

  if (paidAmount <= 0) {
    return PurchasePaymentStatus.UNPAID;
  }
  // Use 1-cent tolerance to avoid float-equality misclassification
  if (netAmount - paidAmount > 0.01) {
    return PurchasePaymentStatus.PARTIAL;
  }
  if (paidAmount - netAmount > 0.01) {
    return PurchasePaymentStatus.OVERPAID;
  }
  return PurchasePaymentStatus.PAID;
}
