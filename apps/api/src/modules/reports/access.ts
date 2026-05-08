export const REPORT_ROLE_ACCESS = {
  sales: ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'customer-sales-history': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'today-in-out': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'incoming-items': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'outgoing-items': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'sale-invoices': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'parts-labour-sales': ['System Admin', 'Shop Manager', 'Sales User', 'Service Staff', 'Accounts User'],
  'stock-edit-report': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'purchase-invoices': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'store-warranties': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User', 'Warranty User'],
  'sales-profit': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'cash-ledger': ['System Admin', 'Shop Manager', 'Accounts User'],
  'sales-ledger': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'ledger-summary': ['System Admin', 'Shop Manager', 'Accounts User'],
  'ledger-summary-last-payment': ['System Admin', 'Shop Manager', 'Accounts User'],
  'tyres-customer-wise': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'tyres-invoice-wise': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'tyres-graphics': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'sale-trend': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'salesman-sale': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'cost-of-goods-sold': ['System Admin', 'Shop Manager', 'Sales User', 'Accounts User'],
  'bike-wash-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'service-cash-profit-expense': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'commission-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'credit-outstanding-dues': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'daily-labour-amount': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'labour-over-500': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'daily-invoices-sales': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'discount-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'electrician-labour': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'liftwise-percentage': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'liftwise-report-details': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'liftwise-totals': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'machining-amount': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'customers-data-bank': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'service-parts-sale-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'service-parts-sale-liftwise': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'seat-poshish': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'wheel-balancing-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'returns-report': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'time-consumed': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'liftwise-targets': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'multiple-visits': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'wheel-balancing-new': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'service-parts-sale': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'incentive-calculation': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'average-bikes': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'computer-fee': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'old-new-customers': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'leftout-customers': ['System Admin', 'Shop Manager', 'Service Staff', 'Accounts User'],
  'inventory-stock': ['System Admin', 'Shop Manager', 'Inventory Staff'],
  'inventory-movement': ['System Admin', 'Shop Manager', 'Inventory Staff'],
  'service-bookings': ['System Admin', 'Shop Manager', 'Service Staff'],
  'service-jobs-status': ['System Admin', 'Shop Manager', 'Service Staff'],
  'supplier-purchases': ['System Admin', 'Shop Manager', 'Inventory Staff', 'Accounts User'],
  'inter-shop-transfers': ['System Admin', 'Shop Manager', 'Inventory Staff'],
  warranty: ['System Admin', 'Shop Manager', 'Sales User', 'Service Staff', 'Warranty User'],
  employee: ['System Admin', 'Shop Manager', 'HR Manager'],
  payroll: ['System Admin', 'Shop Manager', 'HR Manager'],
  'financial-summary': ['System Admin', 'Shop Manager', 'Accounts User'],
  'shop-operations': ['System Admin']
} as const;

export type ReportRoleKey = keyof typeof REPORT_ROLE_ACCESS;

export const REPORT_ACCESS_META = Object.entries(REPORT_ROLE_ACCESS).map(([key]) => ({
  key: key as ReportRoleKey,
  label: key
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
})) as Array<{ key: ReportRoleKey; label: string }>;

export const REPORT_ACCESS_KEYS = REPORT_ACCESS_META.map((item) => item.key);
const REPORT_ACCESS_KEY_SET = new Set<string>(REPORT_ACCESS_KEYS);

function uniqueNormalized(values: Iterable<string>) {
  return Array.from(new Set(Array.from(values).map((value) => String(value || '').trim()).filter(Boolean)));
}

export function normalizeReportAccess(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as ReportRoleKey[];
  }

  return uniqueNormalized(values).filter((value): value is ReportRoleKey => REPORT_ACCESS_KEY_SET.has(value));
}

export function canAccessReportByRole(roles: string[], reportKey: ReportRoleKey): boolean {
  if (roles.includes('System Admin')) {
    return true;
  }

  const allowed = REPORT_ROLE_ACCESS[reportKey] ?? [];
  return allowed.some((role) => roles.includes(role));
}

export function defaultReportAccessForRoles(roles: string[]) {
  if (roles.includes('System Admin')) {
    return [...REPORT_ACCESS_KEYS];
  }

  return REPORT_ACCESS_KEYS.filter((reportKey) => canAccessReportByRole(roles, reportKey));
}
