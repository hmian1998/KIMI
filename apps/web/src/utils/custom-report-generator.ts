import { REPORT_ACCESS_META } from './control-suite';
import {
  CUSTOM_REPORT_DELIVERY_CHANNELS,
  CUSTOM_REPORT_HIGHLIGHT_RULES,
  CUSTOM_REPORT_WHATSAPP_PROFIT_REPORT_KEYS,
  getCustomComputedColumnLabel as getSharedCustomComputedColumnLabel,
  getCustomComputedColumns as getSharedCustomComputedColumns,
  isWhatsAppProfitReportKey as isSharedWhatsAppProfitReportKey,
  isCustomComputedColumnKey as isSharedCustomComputedColumnKey
} from '../../../api/src/modules/reports/custom-report-shared.ts';

export type BuiltInReportKey = (typeof REPORT_ACCESS_META)[number]['key'];
export type CustomReportSectionKey =
  | 'overview'
  | 'filters'
  | 'trend'
  | 'distribution'
  | 'insightTables'
  | 'grandTotals';
export type CustomReportFilterKey =
  | 'customerId'
  | 'supplierId'
  | 'categoryId'
  | 'partId'
  | 'serviceTypeId'
  | 'platformId'
  | 'itemKeys'
  | 'itemKind'
  | 'scopeMode'
  | 'employeeId'
  | 'accountHeadId'
  | 'status'
  | 'saleType'
  | 'txnType'
  | 'direction'
  | 'source'
  | 'payrollMonth'
  | 'lowStockOnly'
  | 'fromShopId'
  | 'toShopId'
  | 'department'
  | 'designation'
  | 'isActive';

export interface CustomReportFilterDefaults {
  shopIds?: string[];
  customerId?: string;
  supplierId?: string;
  categoryId?: string;
  partId?: string;
  serviceTypeId?: string;
  platformId?: string;
  itemKeys?: string[];
  itemKind?: string;
  scopeMode?: string;
  employeeId?: string;
  accountHeadId?: string;
  status?: string;
  saleType?: string;
  txnType?: string;
  direction?: string;
  source?: string;
  payrollMonth?: string;
  lowStockOnly?: string;
  fromShopId?: string;
  toShopId?: string;
  department?: string;
  designation?: string;
  isActive?: string;
}

export interface CustomReportDefinition {
  id: string;
  name: string;
  description?: string | null;
  baseReportKey: BuiltInReportKey;
  columnKeys: string[];
  sectionKeys: CustomReportSectionKey[];
  highlightRuleKeys: string[];
  filterDefaults: CustomReportFilterDefaults;
  exportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy?: { id: string; username: string; fullName: string } | null;
  updatedBy?: { id: string; username: string; fullName: string } | null;
  assignedUsers?: Array<{ id: string; username: string; fullName: string }>;
  schedules?: CustomReportSchedule[];
}

export interface CustomReportSchedule {
  id: string;
  name: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  datePreset: 'TODAY' | 'YESTERDAY' | 'MTD' | 'LAST_7_DAYS' | 'LAST_MONTH';
  timeLabel: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  timezone: string;
  exportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  deliveryChannels: Array<'IN_APP' | 'EMAIL' | 'WHATSAPP'>;
  isActive: boolean;
  lastRunKey?: string | null;
  lastRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
  recipientUsers: Array<{ id: string; username: string; fullName: string }>;
  recipientAdminContacts: Array<{ id: string; fullName: string; phone: string; normalizedPhone: string }>;
}

export interface CustomReportDelivery {
  id: string;
  reportName: string;
  description?: string | null;
  baseReportKey: BuiltInReportKey;
  columnKeys: string[];
  sectionKeys: CustomReportSectionKey[];
  highlightRuleKeys: string[];
  filterDefaults: CustomReportFilterDefaults;
  exportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  resolvedFrom?: string | null;
  resolvedTo?: string | null;
  deliveryLabel: string;
  deliveredAt: string;
  snapshotMeta?: Record<string, unknown> | null;
  artifacts?: Array<{
    id: string;
    format: string;
    fileName: string;
    mimeType: string;
    fileSizeBytes?: number | null;
    createdAt: string;
  }>;
  dispatches?: Array<{
    channel: 'IN_APP' | 'EMAIL' | 'WHATSAPP';
    status: 'DELIVERED' | 'FAILED' | 'SKIPPED' | 'PENDING_CONFIG';
    target?: string | null;
    message?: string | null;
    deliveredAt?: string | null;
    createdAt: string;
  }>;
  viewedAt?: string | null;
  archivedAt?: string | null;
  schedule?: {
    id: string;
    name: string;
    frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
    datePreset: 'TODAY' | 'YESTERDAY' | 'MTD' | 'LAST_7_DAYS' | 'LAST_MONTH';
  } | null;
}

export interface CustomReportGeneratorLookups {
  shops: Array<{ id: string; code: string; name: string }>;
  categories: Array<{ id: string; name: string; shopId: string; shop: { code: string; name: string } }>;
  parts: Array<{
    id: string;
    code: string;
    name: string;
    shopId: string;
    categoryId?: string | null;
    shop: { code: string; name: string };
    category?: { name: string } | null;
  }>;
  serviceTypes: Array<{ id: string; name: string; shopId: string; shop: { code: string; name: string } }>;
  platforms: Array<{ id: string; name: string; platformNo?: number | null; shopId: string; shop: { code: string; name: string } }>;
  customers: Array<{ id: string; code?: string | null; fullName: string; shopId: string; shop: { code: string; name: string } }>;
  suppliers: Array<{ id: string; code?: string | null; name: string; shopId: string; shop: { code: string; name: string } }>;
  employees: Array<{
    id: string;
    employeeNo?: string | null;
    fullName: string;
    department?: string | null;
    designation?: string | null;
    shopId: string;
    shop: { code: string; name: string };
  }>;
  accountHeads: Array<{
    id: string;
    code?: string | null;
    name: string;
    type?: string | null;
    shopId: string;
    shop: { code: string; name: string };
  }>;
  users: Array<{
    id: string;
    username: string;
    fullName: string;
    email?: string | null;
    phone?: string | null;
    roles: string[];
    isSystemAdmin: boolean;
    normalizedWhatsAppPhone?: string | null;
    hasValidWhatsAppPhone: boolean;
    whatsappPhoneIssue?: string | null;
  }>;
  adminContacts: Array<{
    id: string;
    fullName: string;
    phone: string;
    normalizedPhone: string;
    isActive: boolean;
    notes?: string | null;
    managedBy?: { id: string; username: string; fullName: string } | null;
    createdAt: string;
    updatedAt: string;
  }>;
}

export interface CustomReportDeliveryConfigStatus {
  inApp: {
    configured: boolean;
    note: string;
  };
  whatsapp: {
    configured: boolean;
    phoneNumberIdPresent: boolean;
    tokenPresent: boolean;
    apiBaseUrl: string;
    note: string;
  };
  email: {
    configured: boolean;
    hostPresent: boolean;
    portPresent: boolean;
    fromPresent: boolean;
    note: string;
  };
}

export interface CustomReportDeliveryChannelConfig {
  whatsapp: {
    apiBaseUrl: string;
    phoneNumberId: string;
    tokenPresent: boolean;
  };
  email: {
    host: string;
    port: number | null;
    secure: boolean;
    user: string;
    passPresent: boolean;
    from: string;
  };
}

export const CUSTOM_REPORT_EXPORT_OPTIONS = [
  { value: 'csv', label: 'CSV' },
  { value: 'pdf', label: 'PDF / A4' },
  { value: 'xlsx', label: 'XLSX' }
] as const;

export const CUSTOM_REPORT_SECTION_OPTIONS: Array<{
  value: CustomReportSectionKey;
  label: string;
  description: string;
}> = [
  { value: 'overview', label: 'Overview Cards', description: 'Headline metrics and quick totals.' },
  { value: 'filters', label: 'Applied Filters', description: 'Saved scope and filter notes.' },
  { value: 'trend', label: 'Trend Chart', description: 'Primary time or volume chart where available.' },
  { value: 'distribution', label: 'Distribution Mix', description: 'Contribution / mix visual where available.' },
  { value: 'insightTables', label: 'Insight Tables', description: 'Top lists and breakdown tables.' },
  { value: 'grandTotals', label: 'Grand Totals Strip', description: 'Final G Totals and headline totals summary.' }
];

export const CUSTOM_REPORT_SCHEDULE_FREQUENCY_OPTIONS = [
  { value: 'DAILY', label: 'Daily' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' }
] as const;

export const CUSTOM_REPORT_DATE_PRESET_OPTIONS = [
  { value: 'TODAY', label: 'Today' },
  { value: 'YESTERDAY', label: 'Yesterday' },
  { value: 'MTD', label: 'Month to Date' },
  { value: 'LAST_7_DAYS', label: 'Last 7 Days' },
  { value: 'LAST_MONTH', label: 'Last Month' }
] as const;

export const CUSTOM_REPORT_WEEKDAY_OPTIONS = [
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' }
] as const;

export const CUSTOM_REPORT_BASE_OPTIONS = REPORT_ACCESS_META.map((item) => ({
  value: item.key,
  label: item.label
}));

export const CUSTOM_REPORT_DELIVERY_CHANNEL_OPTIONS = CUSTOM_REPORT_DELIVERY_CHANNELS.map((value) => ({
  value,
  label:
    value === 'IN_APP'
      ? 'In-App Delivery'
      : value === 'EMAIL'
      ? 'Email'
      : 'WhatsApp'
}));

export const CUSTOM_REPORT_WHATSAPP_PROFIT_LABELS = CUSTOM_REPORT_WHATSAPP_PROFIT_REPORT_KEYS.map((key) => ({
  value: key,
  label: REPORT_ACCESS_META.find((item) => item.key === key)?.label ?? key
}));

export const CUSTOM_REPORT_HIGHLIGHT_OPTIONS = CUSTOM_REPORT_HIGHLIGHT_RULES.map((entry) => ({
  value: entry.value,
  label: entry.label,
  description: entry.description
}));

export const CUSTOM_REPORT_FILTER_LABELS: Record<CustomReportFilterKey, string> = {
  customerId: 'Customer',
  supplierId: 'Supplier',
  categoryId: 'Category',
  partId: 'Part',
  serviceTypeId: 'Service',
  platformId: 'Platform',
  itemKeys: 'Section / Data Items',
  itemKind: 'Item Kind',
  scopeMode: 'Scope Mode',
  employeeId: 'Employee',
  accountHeadId: 'Account Head',
  status: 'Status',
  saleType: 'Sale Type',
  txnType: 'Transaction Type',
  direction: 'Direction',
  source: 'Source',
  payrollMonth: 'Payroll Month',
  lowStockOnly: 'Stock Focus',
  fromShopId: 'From Shop',
  toShopId: 'To Shop',
  department: 'Department',
  designation: 'Designation',
  isActive: 'Active State'
};

const REPORT_FILTERS: Record<BuiltInReportKey, CustomReportFilterKey[]> = {
  sales: ['customerId', 'status', 'categoryId', 'partId'],
  'customer-sales-history': ['customerId', 'categoryId', 'partId'],
  'today-in-out': ['categoryId', 'partId'],
  'incoming-items': ['categoryId', 'partId'],
  'outgoing-items': ['categoryId', 'partId'],
  'sale-invoices': ['customerId', 'status', 'saleType', 'categoryId', 'partId'],
  'parts-labour-sales': ['itemKind', 'scopeMode', 'platformId', 'itemKeys'],
  'stock-edit-report': ['categoryId', 'partId'],
  'purchase-invoices': ['supplierId'],
  'store-warranties': ['customerId', 'partId', 'status'],
  'sales-profit': ['customerId', 'status', 'categoryId', 'partId'],
  'cash-ledger': ['accountHeadId', 'source', 'direction'],
  'sales-ledger': ['customerId', 'status', 'categoryId', 'partId'],
  'ledger-summary': ['accountHeadId', 'source', 'direction'],
  'ledger-summary-last-payment': ['accountHeadId', 'source', 'direction'],
  'tyres-customer-wise': ['customerId'],
  'tyres-invoice-wise': [],
  'tyres-graphics': [],
  'sale-trend': [],
  'salesman-sale': ['employeeId'],
  'cost-of-goods-sold': ['customerId', 'status', 'categoryId', 'partId'],
  'bike-wash-report': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-cash-profit-expense': ['customerId'],
  'commission-report': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'credit-outstanding-dues': ['customerId'],
  'daily-labour-amount': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'labour-over-500': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'daily-invoices-sales': ['customerId'],
  'discount-report': ['customerId'],
  'electrician-labour': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-percentage': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-report-details': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-totals': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'machining-amount': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'customers-data-bank': [],
  'service-parts-sale-report': ['customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'service-parts-sale-liftwise': ['customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'seat-poshish': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'wheel-balancing-report': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'returns-report': ['customerId'],
  'time-consumed': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-targets': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'multiple-visits': [],
  'wheel-balancing-new': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-parts-sale': ['customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'incentive-calculation': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'average-bikes': [],
  'computer-fee': ['customerId', 'serviceTypeId', 'employeeId', 'status'],
  'old-new-customers': [],
  'leftout-customers': [],
  'inventory-stock': ['categoryId', 'partId', 'lowStockOnly'],
  'inventory-movement': ['txnType', 'categoryId', 'partId'],
  'service-bookings': ['serviceTypeId', 'status'],
  'service-jobs-status': ['customerId', 'serviceTypeId', 'platformId', 'employeeId', 'status'],
  'supplier-purchases': ['supplierId'],
  'inter-shop-transfers': ['fromShopId', 'toShopId', 'status', 'partId'],
  warranty: ['customerId', 'partId', 'status'],
  employee: ['employeeId', 'department', 'designation', 'isActive'],
  payroll: ['payrollMonth', 'employeeId'],
  'financial-summary': ['accountHeadId', 'source', 'direction'],
  'shop-operations': []
};

export function getCustomReportFilterKeys(reportKey: BuiltInReportKey) {
  return REPORT_FILTERS[reportKey] ?? [];
}

const REPORT_SUGGESTED_COLUMNS: Partial<Record<BuiltInReportKey, string[]>> = {
  sales: ['shop', 'invoiceNo', 'saleDate', 'status', 'customer', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'customer-sales-history': ['invoiceNo', 'saleDate', 'status', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'today-in-out': ['partCode', 'partName', 'model', 'openingQty', 'inQty', 'outQty', 'closingQty', 'physicalQty', 'difference', 'shelf'],
  'incoming-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'outgoing-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'sale-invoices': ['invoiceNo', 'saleDate', 'status', 'customer', 'items', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'parts-labour-sales': ['itemType', 'item', 'platform', 'shop', 'invoices', 'quantity', 'averageUnitPrice', 'totalAmount'],
  'stock-edit-report': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'purchase-invoices': ['orderNo', 'orderDate', 'status', 'supplier', 'totalAmount', 'paymentStatus', 'orderedQty', 'receivedQty', 'pendingQty'],
  'store-warranties': ['customer', 'part', 'invoiceNo', 'jobNo', 'warrantyProvider', 'startDate', 'endDate', 'status'],
  'sales-profit': ['shop', 'invoiceNo', 'saleDate', 'customer', 'revenue', 'costOfGoodsSold', 'grossProfit', 'marginPct'],
  'cash-ledger': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'description', 'debit', 'credit', 'balance'],
  'sales-ledger': ['shop', 'invoiceNo', 'saleDate', 'customer', 'netTotal', 'paidTotal', 'dueTotal', 'runningDue'],
  'ledger-summary': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance'],
  'ledger-summary-last-payment': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance', 'lastPaymentDate', 'lastPaymentAmount'],
  'sale-trend': ['shop', 'period', 'invoices', 'netTotal', 'paidTotal', 'dueTotal'],
  'salesman-sale': ['shop', 'salesman', 'invoices', 'netTotal', 'paidTotal', 'dueTotal', 'avgInvoice'],
  'cost-of-goods-sold': ['shop', 'invoiceNo', 'saleDate', 'customer', 'part', 'quantitySold', 'unitCost', 'unitPrice', 'costOfGoodsSold', 'grossProfit'],
  'tyres-customer-wise': ['customer', 'invoices', 'qty', 'amount'],
  'tyres-invoice-wise': ['invoiceNo', 'saleDate', 'customer', 'items', 'qty', 'amount'],
  'tyres-graphics': ['part', 'qty', 'amount', 'invoices'],
  'bike-wash-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-cash-profit-expense': ['date', 'invoices', 'sales', 'paid', 'expenses', 'cashInHand', 'dailyProfit'],
  'commission-report': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'dueAmount', 'commissionBase'],
  'credit-outstanding-dues': ['invoiceNo', 'date', 'jobNo', 'customer', 'technician', 'netTotal', 'paidTotal', 'dueTotal'],
  'daily-labour-amount': ['date', 'jobs', 'labourAmount'],
  'labour-over-500': ['invoiceNo', 'jobNo', 'date', 'customer', 'platform', 'technician', 'labourAmount', 'partsAmount', 'totalAmount'],
  'daily-invoices-sales': ['date', 'invoices', 'sales', 'paid', 'due'],
  'discount-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'subTotal', 'discountTotal', 'netTotal'],
  'electrician-labour': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'liftwise-percentage': ['platform', 'jobs', 'revenue', 'jobsPct', 'revenuePct'],
  'liftwise-report-details': ['platform', 'jobNo', 'invoiceNo', 'customer', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'partsAmount', 'totalAmount'],
  'liftwise-totals': ['platform', 'jobs', 'labourAmount', 'partsAmount', 'totalAmount', 'avgMinutes'],
  'machining-amount': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'customers-data-bank': ['customer', 'phone', 'visits', 'firstVisit', 'lastVisit', 'totalSpend'],
  'service-parts-sale-report': [
    'invoiceNo',
    'date',
    'jobNo',
    'customer',
    'serviceType',
    'technician',
    'platform',
    'vehicleRegistrationNo',
    'vehicleChassisNo',
    'vehicleEngineNo',
    'vehicleType',
    'vehicleMake',
    'vehicleModel',
    'partCode',
    'partName',
    'part',
    'qty',
    'unitPrice',
    'amount'
  ],
  'service-parts-sale-liftwise': ['platform', 'invoices', 'qty', 'amount'],
  'seat-poshish': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'wheel-balancing-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'returns-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'amount', 'notes'],
  'time-consumed': ['invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'totalAmount'],
  'liftwise-targets': ['platform', 'actualJobs', 'targetJobs', 'achievementPct'],
  'multiple-visits': ['customer', 'vehicleRegistrationNo', 'visits', 'firstVisit', 'lastVisit'],
  'wheel-balancing-new': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-parts-sale': ['partCode', 'partName', 'part', 'invoices', 'qty', 'avgUnitPrice', 'amount'],
  'incentive-calculation': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'averageBill', 'incentiveBase'],
  'average-bikes': ['date', 'bikes'],
  'computer-fee': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'old-new-customers': ['customer', 'firstVisit', 'currentVisit', 'customerType'],
  'leftout-customers': ['jobNo', 'customer', 'platform', 'technician', 'status', 'openedAt', 'waitingMinutes', 'totalAmount'],
  'inventory-stock': ['shop', 'part', 'quantity', 'reserved', 'reorderLevel', 'shortByQty', 'lowStockState', 'updatedAt'],
  'inventory-movement': ['shop', 'createdAt', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'notes'],
  'service-bookings': ['bookingNo', 'preferredDate', 'status', 'customer', 'serviceType', 'vehicleRegistrationNo', 'vehicleType', 'source'],
  'service-jobs-status': ['jobNo', 'status', 'customer', 'serviceType', 'assignedTo', 'platform', 'unassignedMinutes', 'onLiftMinutes', 'inspectionMinutes', 'grandTotal', 'openedAt'],
  'supplier-purchases': ['shop', 'supplier', 'totalOrders', 'totalAmount'],
  'inter-shop-transfers': ['requestNo', 'requestDate', 'status', 'fromShop', 'toShop', 'items', 'notes'],
  warranty: ['shop', 'status', 'customer', 'part', 'startDate', 'endDate', 'claims', 'notes'],
  employee: ['shop', 'employeeNo', 'fullName', 'department', 'designation', 'basicSalary', 'isActive', 'joinDate'],
  payroll: ['shop', 'payrollNo', 'payrollMonth', 'employee', 'grossSalary', 'allowances', 'deductions', 'netSalary', 'generatedAt'],
  'financial-summary': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'direction', 'amount', 'description'],
  'shop-operations': ['shopName', 'salesCount', 'salesNet', 'purchasesCount', 'servicesCount', 'stockLines', 'employeesCount']
};

const FALLBACK_REPORT_COLUMNS = ['date', 'invoiceNo', 'jobNo', 'customer', 'description', 'qty', 'amount'];

export function getSuggestedCustomReportColumns(reportKey: BuiltInReportKey) {
  return REPORT_SUGGESTED_COLUMNS[reportKey] ?? FALLBACK_REPORT_COLUMNS;
}

export function getCustomComputedColumns(reportKey: BuiltInReportKey) {
  return getSharedCustomComputedColumns(reportKey);
}

export function isCustomComputedColumnKey(value: string) {
  return isSharedCustomComputedColumnKey(value);
}

export function getCustomComputedColumnLabel(reportKey: BuiltInReportKey, value: string) {
  return getSharedCustomComputedColumnLabel(reportKey, value);
}

export const CUSTOM_REPORT_SIMPLE_OPTIONS = {
  itemKind: [
    { value: 'ALL', label: 'All' },
    { value: 'PART', label: 'Part' },
    { value: 'LABOUR', label: 'Labour' }
  ],
  scopeMode: [
    { value: 'TOTAL', label: 'Total' },
    { value: 'PLATFORM', label: 'Platform' }
  ],
  saleType: [
    { value: 'CASH', label: 'Cash' },
    { value: 'CREDIT', label: 'Credit' }
  ],
  direction: [
    { value: 'DEBIT', label: 'Debit' },
    { value: 'CREDIT', label: 'Credit' }
  ],
  source: [
    { value: 'SALE_PAYMENT', label: 'Sale Payment' },
    { value: 'CUSTOMER_ADVANCE', label: 'Customer Advance' },
    { value: 'SUPPLIER_PAYMENT', label: 'Supplier Payment' },
    { value: 'EXPENSE', label: 'Expense' },
    { value: 'TREASURY', label: 'Treasury' },
    { value: 'PAYROLL', label: 'Payroll' },
    { value: 'PURCHASE', label: 'Purchase' },
    { value: 'RETURN', label: 'Return' },
    { value: 'OTHER', label: 'Other' }
  ],
  lowStockOnly: [
    { value: 'true', label: 'Low Stock Only' },
    { value: 'missing', label: 'Missing Reorder Levels' }
  ],
  isActive: [
    { value: 'true', label: 'Active Only' },
    { value: 'false', label: 'Inactive Only' }
  ],
  txnType: [
    { value: 'PURCHASE_IN', label: 'Purchase In' },
    { value: 'PURCHASE_RECEIVE', label: 'Purchase Receive' },
    { value: 'SALE_OUT', label: 'Sale Out' },
    { value: 'SERVICE_OUT', label: 'Service Out' },
    { value: 'ADJUSTMENT_IN', label: 'Adjustment In' },
    { value: 'ADJUSTMENT_OUT', label: 'Adjustment Out' },
    { value: 'TRANSFER_IN', label: 'Transfer In' },
    { value: 'TRANSFER_OUT', label: 'Transfer Out' },
    { value: 'INITIAL_STOCK', label: 'Initial Stock' },
    { value: 'RETURN_IN', label: 'Return In' },
    { value: 'RETURN_OUT', label: 'Return Out' }
  ]
} as const;

const STATUS_OPTIONS_BY_REPORT: Partial<Record<BuiltInReportKey, Array<{ value: string; label: string }>>> = {
  sales: [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sale-invoices': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-profit': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-ledger': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'cost-of-goods-sold': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-bookings': [
    { value: 'NEW', label: 'New' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-jobs-status': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale-report': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale-liftwise': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'store-warranties': [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  warranty: [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  'inter-shop-transfers': [
    { value: 'REQUESTED', label: 'Requested' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'REJECTED', label: 'Rejected' },
    { value: 'DISPATCHED', label: 'Dispatched' },
    { value: 'RECEIVED', label: 'Received' }
  ]
};

export function getCustomReportStatusOptions(reportKey: BuiltInReportKey) {
  return STATUS_OPTIONS_BY_REPORT[reportKey] ?? [];
}

export function getCustomReportBaseLabel(reportKey: BuiltInReportKey) {
  return CUSTOM_REPORT_BASE_OPTIONS.find((option) => option.value === reportKey)?.label ?? reportKey;
}

export function isWhatsAppProfitReportKey(reportKey: string) {
  return isSharedWhatsAppProfitReportKey(reportKey);
}
