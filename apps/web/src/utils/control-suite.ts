import { sortOptionsByLabel } from './sort';

export const CONTROL_MODULE_META = [
  { key: 'dashboard', label: 'Dashboard', path: '/dashboard' },
  { key: 'shops-admin', label: 'Shops Admin', path: '/shops-admin' },
  { key: 'customers', label: 'Customers', path: '/customers' },
  { key: 'sales', label: 'Sales', path: '/sales' },
  { key: 'showroom', label: '3S Showroom', path: '/showroom' },
  { key: 'services', label: 'Services', path: '/services' },
  { key: 'inventory', label: 'Inventory', path: '/inventory' },
  { key: 'transfers', label: 'Transfers', path: '/transfers' },
  { key: 'purchases', label: 'Purchases', path: '/purchases' },
  { key: 'warranty', label: 'Warranty', path: '/warranty' },
  { key: 'finance', label: 'Finance', path: '/finance' },
  { key: 'hr', label: 'HR & Payroll', path: '/hr' },
  { key: 'communications', label: 'Communications', path: '/communications' },
  { key: 'online', label: 'Online', path: '/online' },
  { key: 'reports', label: 'Reports', path: '/reports' },
  { key: 'users', label: 'Control Suite', path: '/users' },
  { key: 'settings', label: 'Settings', path: '/settings' }
] as const;

export const APPROVAL_ACCESS_META = [
  { key: 'daily-closing', label: 'Daily Closing Approval' },
  { key: 'stock-adjustment', label: 'Stock Adjustment Approval' },
  { key: 'bulk-inventory-import', label: 'Bulk Inventory Import Approval' },
  { key: 'purchase-cancellation', label: 'Purchase Cancellation Approval' },
  { key: 'purchase-return', label: 'Purchase Return Approval' },
  { key: 'showroom-purchase', label: '3S Showroom Purchase Approval' },
  { key: 'voucher-cancellation', label: 'Voucher Cancellation Approval' },
  { key: 'voucher-cancellation-customer-payment', label: 'Customer Payment Voucher Cancellation Approval' },
  { key: 'voucher-cancellation-customer-advance', label: 'Customer Advance Voucher Cancellation Approval' },
  { key: 'voucher-cancellation-supplier-payment', label: 'Supplier Payment Voucher Cancellation Approval' },
  { key: 'credit-sale-void', label: 'Credit Sale Void Approval' },
  { key: 'transfer-request', label: 'Transfer Request Approval' },
  { key: 'sale-return', label: 'Sale Return Approval' },
  { key: 'customer-delete', label: 'Customer Delete Approval' },
  { key: 'product-delete', label: 'Product Delete Approval' },
  { key: 'warranty-review', label: 'Warranty Review Queue' }
] as const;

export const AI_ACCESS_META = [
  { key: 'assistant-use', label: 'AI Assistant Access' },
  { key: 'assistant-multi-shop', label: 'AI Multi-Shop Scope' },
  { key: 'assistant-detailed-print', label: 'AI Detailed Print Sections' }
] as const;

export const REPORT_ACCESS_META = [
  { key: 'sales', label: 'Sales Report' },
  { key: 'customer-sales-history', label: 'Customer Sales History' },
  { key: 'today-in-out', label: "Today's In / Out (Per Shop)" },
  { key: 'incoming-items', label: 'Incoming Items' },
  { key: 'outgoing-items', label: 'Outgoing Items' },
  { key: 'sale-invoices', label: 'Sale Invoices' },
  { key: 'parts-labour-sales', label: 'Part / Labour Sales Analysis' },
  { key: 'stock-edit-report', label: 'Stock Edit Report' },
  { key: 'purchase-invoices', label: 'Purchase Invoices' },
  { key: 'store-warranties', label: 'Store Warranties' },
  { key: 'sales-profit', label: 'Sales Profit' },
  { key: 'cash-ledger', label: 'Cash Ledger' },
  { key: 'sales-ledger', label: 'Sales Ledger' },
  { key: 'ledger-summary', label: 'Ledger Summary' },
  { key: 'ledger-summary-last-payment', label: 'Ledger Summary with Last Payment' },
  { key: 'tyres-customer-wise', label: 'Tyres Report (Customer-wise)' },
  { key: 'tyres-invoice-wise', label: 'Tyres Report (Invoice-wise)' },
  { key: 'tyres-graphics', label: 'Tyres Report (Graphics)' },
  { key: 'sale-trend', label: 'Sale Trend' },
  { key: 'salesman-sale', label: 'Salesman Sale' },
  { key: 'cost-of-goods-sold', label: 'Cost of Goods Sold' },
  { key: 'bike-wash-report', label: 'Bike Wash' },
  { key: 'service-cash-profit-expense', label: 'Cash In Hand / Daily Profit Report / Expense' },
  { key: 'commission-report', label: 'Commission Report' },
  { key: 'credit-outstanding-dues', label: 'Credit / Outstanding Dues Report' },
  { key: 'daily-labour-amount', label: 'Daily Labour Amount Total' },
  { key: 'labour-over-500', label: 'Labours >= 500' },
  { key: 'daily-invoices-sales', label: 'Daily Number of Invoices / Daily Sales Report' },
  { key: 'discount-report', label: 'Discount' },
  { key: 'electrician-labour', label: 'Electrician Labour' },
  { key: 'liftwise-percentage', label: 'Lift-wise Percentage %' },
  { key: 'liftwise-report-details', label: 'Lift-wise Report Details' },
  { key: 'liftwise-totals', label: 'Lift-wise Totals Report' },
  { key: 'machining-amount', label: 'Machining Amount' },
  { key: 'customers-data-bank', label: 'Number of Customers / Customers Data Bank' },
  { key: 'service-parts-sale-report', label: 'Parts Sale Report' },
  { key: 'service-parts-sale-liftwise', label: 'Parts Sale (Lift-wise)' },
  { key: 'seat-poshish', label: 'Seat Poshish' },
  { key: 'wheel-balancing-report', label: 'Wheel Balancing Report' },
  { key: 'returns-report', label: 'Returns Report' },
  { key: 'time-consumed', label: 'Time Consumed' },
  { key: 'liftwise-targets', label: 'Lift-wise Targets' },
  { key: 'multiple-visits', label: 'Multiple Visits' },
  { key: 'wheel-balancing-new', label: 'Wheel Balancing New' },
  { key: 'service-parts-sale', label: 'Parts Sale' },
  { key: 'incentive-calculation', label: 'Incentive Calculation' },
  { key: 'average-bikes', label: 'Average Bikes' },
  { key: 'computer-fee', label: 'Computer Fee' },
  { key: 'old-new-customers', label: 'Old / New Customers' },
  { key: 'leftout-customers', label: 'Leftout Customers' },
  { key: 'inventory-stock', label: 'Inventory Stock Report' },
  { key: 'inventory-movement', label: 'Inventory Movement Report' },
  { key: 'service-bookings', label: 'Service Booking Report' },
  { key: 'service-jobs-status', label: 'Service Job Status Report' },
  { key: 'supplier-purchases', label: 'Supplier Purchase Report' },
  { key: 'inter-shop-transfers', label: 'Inter Shop Transfer Report' },
  { key: 'warranty', label: 'Warranty Report' },
  { key: 'employee', label: 'Employee Report' },
  { key: 'payroll', label: 'Payroll Report' },
  { key: 'financial-summary', label: 'Financial Summary Report' },
  { key: 'shop-operations', label: 'Shop Wise Operational Report' }
] as const;

export const FINANCE_ACCESS_META = [
  { key: 'finance-desk-expense', label: 'Expense Desk' },
  { key: 'finance-desk-customer-payment', label: 'Customer Payment Desk' },
  { key: 'finance-desk-customer-advance', label: 'Customer Advance Desk' },
  { key: 'finance-desk-supplier-payment', label: 'Supplier Payment Desk' },
  { key: 'finance-desk-treasury', label: 'Treasury Movement Desk' },
  { key: 'finance-closing-workspace', label: 'Closing Workspace' },
  { key: 'finance-closing-create', label: 'Create Daily Closing' },
  { key: 'finance-ledgers-view', label: 'Ledgers & Voucher Registers' },
  { key: 'finance-voucher-cancellation-request', label: 'Raise Voucher Cancellation Request' },
  { key: 'finance-period-lock-manage', label: 'Manage Period Lock' },
  { key: 'finance-setup-account-heads', label: 'Finance Setup: Account Heads' },
  { key: 'finance-setup-manual-voucher-books', label: 'Finance Setup: Manual Voucher Books' }
] as const;

export const CONTROL_MODULE_OPTIONS = sortOptionsByLabel(
  CONTROL_MODULE_META.map((item) => ({ value: item.key, label: item.label }))
);
export const APPROVAL_ACCESS_OPTIONS = sortOptionsByLabel(
  APPROVAL_ACCESS_META.map((item) => ({ value: item.key, label: item.label }))
);
export const AI_ACCESS_OPTIONS = sortOptionsByLabel(
  AI_ACCESS_META.map((item) => ({ value: item.key, label: item.label }))
);
export const REPORT_ACCESS_OPTIONS = sortOptionsByLabel(
  REPORT_ACCESS_META.map((item) => ({ value: item.key, label: item.label }))
);
export const FINANCE_ACCESS_OPTIONS = sortOptionsByLabel(
  FINANCE_ACCESS_META.map((item) => ({ value: item.key, label: item.label }))
);

export const REPORT_ACCESS_TEMPLATES = [
  {
    key: 'owner-reports',
    label: 'Owner Reports',
    description: 'Top-line business health across sales, purchases, stock, warranty, HR, and executive operations.',
    reportAccess: [
      'sales',
      'sale-trend',
      'sales-profit',
      'financial-summary',
      'inventory-stock',
      'supplier-purchases',
      'purchase-invoices',
      'warranty',
      'employee',
      'payroll',
      'shop-operations'
    ] as string[]
  },
  {
    key: 'accounts-reports',
    label: 'Accounts Reports',
    description: 'Ledgers, cash, invoices, receivables, payables, and finance summary.',
    reportAccess: [
      'financial-summary',
      'cash-ledger',
      'sales-ledger',
      'ledger-summary',
      'ledger-summary-last-payment',
      'sale-invoices',
      'purchase-invoices',
      'credit-outstanding-dues',
      'supplier-purchases',
      'payroll'
    ] as string[]
  },
  {
    key: 'hr-reports',
    label: 'HR Reports',
    description: 'Staff and payroll visibility only.',
    reportAccess: ['employee', 'payroll'] as string[]
  },
  {
    key: 'service-reports',
    label: 'Service Reports',
    description: 'Workshop flow, billing, lift, labour, and repeat-visit reporting.',
    reportAccess: [
      'parts-labour-sales',
      'service-bookings',
      'service-jobs-status',
      'bike-wash-report',
      'service-cash-profit-expense',
      'commission-report',
      'credit-outstanding-dues',
      'daily-labour-amount',
      'daily-invoices-sales',
      'discount-report',
      'liftwise-percentage',
      'liftwise-report-details',
      'liftwise-totals',
      'service-parts-sale-report',
      'service-parts-sale-liftwise',
      'returns-report',
      'time-consumed',
      'multiple-visits',
      'warranty'
    ] as string[]
  },
  {
    key: 'parts-reports',
    label: 'Parts Reports',
    description: 'Stock, purchase, movement, sales flow, and transfer visibility.',
    reportAccess: [
      'today-in-out',
      'incoming-items',
      'outgoing-items',
      'sale-invoices',
      'stock-edit-report',
      'purchase-invoices',
      'inventory-stock',
      'inventory-movement',
      'supplier-purchases',
      'inter-shop-transfers'
    ] as string[]
  }
] as const;

export const CONTROL_SUITE_PRESETS = {
  DAILY_CLOSING_CASH_DESK: {
    label: 'Daily Closing Cash Desk',
    description: 'Accounts User + Dashboard + Finance + Reports for shared cash / closing users across one or more shops.',
    moduleAccess: ['dashboard', 'finance', 'reports'],
    approvalAccess: [] as string[],
    reportAccess: ['cash-ledger', 'financial-summary'] as string[],
    financeAccess: ['finance-desk-expense', 'finance-closing-workspace', 'finance-closing-create', 'finance-ledgers-view'] as string[]
  },
  WARRANTY_MANAGER: {
    label: 'Warranty Manager',
    description:
      'Warranty review desk with Dashboard, Warranty, and Reports visibility. Pairs with a warranty-capable role and keeps the approvals burden off admin where possible.',
    moduleAccess: ['dashboard', 'warranty', 'reports'],
    approvalAccess: ['warranty-review'] as string[],
    reportAccess: ['store-warranties', 'warranty'] as string[],
    financeAccess: [] as string[]
  },
  FINANCE_APPROVER_ONLY: {
    label: 'Finance Approver Only',
    description:
      'Dashboard + Finance + Reports for a reviewer who should approve finance queues without getting the posting desks.',
    moduleAccess: ['dashboard', 'finance', 'reports'],
    approvalAccess: [
      'daily-closing',
      'voucher-cancellation-customer-payment',
      'voucher-cancellation-customer-advance',
      'voucher-cancellation-supplier-payment'
    ] as string[],
    reportAccess: ['cash-ledger', 'ledger-summary', 'ledger-summary-last-payment', 'financial-summary'] as string[],
    financeAccess: ['finance-closing-workspace', 'finance-ledgers-view'] as string[]
  },
  EXPENSE_DESK_ONLY: {
    label: 'Expense Desk Only',
    description: 'Single-purpose accounts desk for expense posting only, without other voucher desks.',
    moduleAccess: ['dashboard', 'finance', 'reports'],
    approvalAccess: [] as string[],
    reportAccess: ['cash-ledger', 'financial-summary'] as string[],
    financeAccess: ['finance-desk-expense'] as string[]
  },
  REPORT_VIEWER_ONLY: {
    label: 'Report Viewer Only',
    description: 'Dashboard + Reports access for read-only report users. Pair it with a role that already has reports.view.',
    moduleAccess: ['dashboard', 'reports'],
    approvalAccess: [] as string[],
    reportAccess: ['financial-summary', 'shop-operations'] as string[],
    financeAccess: [] as string[]
  }
} as const;

export const MODULE_KEY_BY_PATH = Object.fromEntries(CONTROL_MODULE_META.map((item) => [item.path, item.key])) as Record<string, string>;
