export const MANUAL_VOUCHER_MODULES = {
  CUSTOMER_CREDIT_SALE: {
    key: 'customer_credit_sale',
    label: 'Customer Credit Sale Voucher'
  },
  CUSTOMER_RECEIPT: {
    key: 'customer_receipt',
    label: 'Customer Payment Voucher'
  }
} as const;

export function manualVoucherLabel(moduleKey: string): string {
  if (moduleKey === MANUAL_VOUCHER_MODULES.CUSTOMER_CREDIT_SALE.key) {
    return MANUAL_VOUCHER_MODULES.CUSTOMER_CREDIT_SALE.label;
  }
  if (moduleKey === MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.key) {
    return MANUAL_VOUCHER_MODULES.CUSTOMER_RECEIPT.label;
  }
  return moduleKey;
}

export function isPageInBookRange(bookNo: number, pageNo: number): boolean {
  return Math.floor((pageNo - 1) / 100) + 1 === bookNo;
}
