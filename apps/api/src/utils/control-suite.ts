import { PERMISSIONS } from './permissions.js';
import {
  defaultReportAccessForRoles,
  normalizeReportAccess,
  REPORT_ACCESS_KEYS,
  REPORT_ACCESS_META,
  type ReportRoleKey
} from '../modules/reports/access.js';

export const CONTROL_MODULE_META = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'shops-admin', label: 'Shops Admin' },
  { key: 'customers', label: 'Customers' },
  { key: 'sales', label: 'Sales' },
  { key: 'showroom', label: '3S Showroom' },
  { key: 'services', label: 'Services' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'transfers', label: 'Transfers' },
  { key: 'purchases', label: 'Purchases' },
  { key: 'warranty', label: 'Warranty' },
  { key: 'finance', label: 'Finance' },
  { key: 'hr', label: 'HR & Payroll' },
  { key: 'communications', label: 'Communications' },
  { key: 'online', label: 'Online' },
  { key: 'reports', label: 'Reports' },
  { key: 'users', label: 'Control Suite' },
  { key: 'settings', label: 'Settings' }
] as const;

export const CONTROL_MODULE_KEYS = CONTROL_MODULE_META.map((item) => item.key);
const CONTROL_MODULE_KEY_SET = new Set<string>(CONTROL_MODULE_KEYS);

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

export const APPROVAL_ACCESS_KEYS = APPROVAL_ACCESS_META.map((item) => item.key);
const APPROVAL_ACCESS_KEY_SET = new Set<string>(APPROVAL_ACCESS_KEYS);

export const AI_ACCESS_META = [
  { key: 'assistant-use', label: 'AI Assistant Access' },
  { key: 'assistant-multi-shop', label: 'AI Multi-Shop Scope' },
  { key: 'assistant-detailed-print', label: 'AI Detailed Print Sections' }
] as const;

export const AI_ACCESS_KEYS = AI_ACCESS_META.map((item) => item.key);
const AI_ACCESS_KEY_SET = new Set<string>(AI_ACCESS_KEYS);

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

export const FINANCE_ACCESS_KEYS = FINANCE_ACCESS_META.map((item) => item.key);
const FINANCE_ACCESS_KEY_SET = new Set<string>(FINANCE_ACCESS_KEYS);

function uniqueNormalized(values: Iterable<string>) {
  return Array.from(new Set(Array.from(values).map((value) => String(value || '').trim()).filter(Boolean)));
}

export function normalizeModuleAccess(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as string[];
  }
  return uniqueNormalized(values).filter((value) => CONTROL_MODULE_KEY_SET.has(value));
}

export function normalizeApprovalAccess(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as string[];
  }
  return uniqueNormalized(values).filter((value) => APPROVAL_ACCESS_KEY_SET.has(value));
}

export function normalizeAiAccess(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as string[];
  }
  return uniqueNormalized(values).filter((value) => AI_ACCESS_KEY_SET.has(value));
}

export function normalizeFinanceAccess(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as string[];
  }
  return uniqueNormalized(values).filter((value) => FINANCE_ACCESS_KEY_SET.has(value));
}

export function defaultModuleAccessForUser(roles: string[], permissions: string[], employeeDesignation?: string | null) {
  const modules = ['dashboard'];
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);
  const isSystemAdmin = roleSet.has('System Admin');
  const normalizedDesignation = String(employeeDesignation ?? '').trim().toLowerCase();
  const isDepartmentManager = [
    'parts manager',
    'service manager',
    'general manager',
    'accounts manager',
    'audit manager',
    'approvals manager',
    'owner(superadmin)'
  ].includes(normalizedDesignation);
  const isAttendanceMarker = normalizedDesignation === 'parts manager' || normalizedDesignation === 'parts salesman';

  if (isSystemAdmin) {
    return [...CONTROL_MODULE_KEYS];
  }

  if (permissionSet.has(PERMISSIONS.CUSTOMERS_MANAGE)) modules.push('customers');
  if (permissionSet.has(PERMISSIONS.SALES_MANAGE)) modules.push('sales');
  if (permissionSet.has(PERMISSIONS.SHOWROOM_MANAGE)) modules.push('showroom');
  if (permissionSet.has(PERMISSIONS.SERVICE_MANAGE) || permissionSet.has(PERMISSIONS.INVENTORY_MANAGE)) modules.push('services');
  if (permissionSet.has(PERMISSIONS.INVENTORY_MANAGE)) modules.push('inventory');
  if (permissionSet.has(PERMISSIONS.TRANSFER_MANAGE)) modules.push('transfers');
  if (permissionSet.has(PERMISSIONS.PURCHASE_MANAGE)) modules.push('purchases');
  if (permissionSet.has(PERMISSIONS.WARRANTY_MANAGE)) modules.push('warranty');
  if (permissionSet.has(PERMISSIONS.ACCOUNTS_MANAGE)) modules.push('finance');
  if (permissionSet.has(PERMISSIONS.HR_MANAGE) || permissionSet.has(PERMISSIONS.PAYROLL_MANAGE) || isDepartmentManager || isAttendanceMarker) {
    modules.push('hr');
  }
  if (roleSet.has('Shop Manager') || isDepartmentManager || permissionSet.has(PERMISSIONS.SETTINGS_MANAGE)) modules.push('communications');
  if (permissionSet.has(PERMISSIONS.ONLINE_MANAGE)) modules.push('online');
  if (permissionSet.has(PERMISSIONS.REPORT_VIEW)) modules.push('reports');
  if (permissionSet.has(PERMISSIONS.SETTINGS_MANAGE)) modules.push('settings');

  return uniqueNormalized(modules).filter((value) => CONTROL_MODULE_KEY_SET.has(value));
}

export function defaultApprovalAccessForUser(roles: string[], permissions: string[]) {
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);
  const keys: string[] = [];

  if (roleSet.has('System Admin')) {
    keys.push(...APPROVAL_ACCESS_KEYS);
    return uniqueNormalized(keys).filter((value) => APPROVAL_ACCESS_KEY_SET.has(value));
  }

  if (permissionSet.has(PERMISSIONS.ACCOUNTS_MANAGE)) {
    keys.push(
      'daily-closing',
      'voucher-cancellation',
      'voucher-cancellation-customer-payment',
      'voucher-cancellation-customer-advance',
      'voucher-cancellation-supplier-payment',
      'credit-sale-void'
    );
  }
  if (permissionSet.has(PERMISSIONS.INVENTORY_MANAGE)) {
    keys.push('stock-adjustment', 'bulk-inventory-import', 'product-delete');
  }
  if (permissionSet.has(PERMISSIONS.PURCHASE_MANAGE)) {
    keys.push('purchase-cancellation', 'purchase-return');
  }
  if (permissionSet.has(PERMISSIONS.SHOWROOM_MANAGE)) {
    keys.push('showroom-purchase');
  }
  if (permissionSet.has(PERMISSIONS.TRANSFER_MANAGE)) {
    keys.push('transfer-request');
  }
  if (permissionSet.has(PERMISSIONS.SALES_MANAGE)) {
    keys.push('sale-return', 'credit-sale-void');
  }
  if (permissionSet.has(PERMISSIONS.CUSTOMERS_MANAGE)) {
    keys.push('customer-delete');
  }
  if (permissionSet.has(PERMISSIONS.WARRANTY_MANAGE)) {
    keys.push('warranty-review');
  }

  return uniqueNormalized(keys).filter((value) => APPROVAL_ACCESS_KEY_SET.has(value));
}

export function defaultAiAccessForUser(roles: string[], permissions: string[]) {
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);

  if (roleSet.has('System Admin')) {
    return [...AI_ACCESS_KEYS];
  }

  if (permissionSet.has(PERMISSIONS.REPORT_VIEW)) {
    return ['assistant-use'];
  }

  return [] as string[];
}

export function allowedAiAccessForUser(roles: string[], permissions: string[]) {
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);

  if (roleSet.has('System Admin')) {
    return [...AI_ACCESS_KEYS];
  }

  if (permissionSet.has(PERMISSIONS.REPORT_VIEW)) {
    return ['assistant-use', 'assistant-multi-shop', 'assistant-detailed-print'];
  }

  return [] as string[];
}

export function defaultFinanceAccessForUser(roles: string[], permissions: string[]) {
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);

  if (roleSet.has('System Admin')) {
    return [...FINANCE_ACCESS_KEYS];
  }

  if (!permissionSet.has(PERMISSIONS.ACCOUNTS_MANAGE)) {
    return [] as string[];
  }

  return [
    'finance-desk-expense',
    'finance-desk-customer-payment',
    'finance-desk-customer-advance',
    'finance-desk-supplier-payment',
    'finance-desk-treasury',
    'finance-closing-workspace',
    'finance-closing-create',
    'finance-ledgers-view',
    'finance-voucher-cancellation-request',
    'finance-period-lock-manage'
  ];
}

export function defaultReportAccessForUser(roles: string[], permissions: string[]) {
  const roleSet = new Set(roles);
  const permissionSet = new Set(permissions);

  if (roleSet.has('System Admin')) {
    return [...REPORT_ACCESS_KEYS];
  }

  if (!permissionSet.has(PERMISSIONS.REPORT_VIEW)) {
    return [] as ReportRoleKey[];
  }

  return defaultReportAccessForRoles(roles);
}

function applyRequestedRestriction(defaults: string[], requested: string[]) {
  if (!requested.length) {
    return defaults;
  }

  const defaultSet = new Set(defaults);
  return requested.filter((value) => defaultSet.has(value));
}

export function resolveEffectiveModuleAccess(input: {
  roles: string[];
  permissions: string[];
  roleProfileAccess?: string[] | null;
  customAccess?: string[] | null;
  employeeDesignation?: string | null;
}) {
  const defaults = defaultModuleAccessForUser(input.roles, input.permissions, input.employeeDesignation ?? undefined);
  const profileAccess = normalizeModuleAccess(input.roleProfileAccess ?? []);
  if (profileAccess.length) {
    return applyRequestedRestriction(defaults, profileAccess);
  }
  const customAccess = normalizeModuleAccess(input.customAccess ?? []);
  return applyRequestedRestriction(defaults, customAccess);
}

export function resolveEffectiveApprovalAccess(input: {
  roles: string[];
  permissions: string[];
  roleProfileAccess?: string[] | null;
  customAccess?: string[] | null;
}) {
  const defaults = defaultApprovalAccessForUser(input.roles, input.permissions);
  const profileAccess = normalizeApprovalAccess(input.roleProfileAccess ?? []);
  if (profileAccess.length) {
    return applyRequestedRestriction(defaults, profileAccess);
  }
  const customAccess = normalizeApprovalAccess(input.customAccess ?? []);
  return applyRequestedRestriction(defaults, customAccess);
}

export function resolveEffectiveAiAccess(input: {
  roles: string[];
  permissions: string[];
  roleProfileAccess?: string[] | null;
  customAccess?: string[] | null;
}) {
  const defaults = defaultAiAccessForUser(input.roles, input.permissions);
  const allowedAccess = new Set(allowedAiAccessForUser(input.roles, input.permissions));
  const withAssistantUse = (values: string[]) =>
    values.length && !values.includes('assistant-use') ? ['assistant-use', ...values] : values;
  const profileAccess = normalizeAiAccess(input.roleProfileAccess ?? []).filter((value) => allowedAccess.has(value));
  if (profileAccess.length) {
    return withAssistantUse(profileAccess).filter((value) => allowedAccess.has(value));
  }
  const customAccess = normalizeAiAccess(input.customAccess ?? []).filter((value) => allowedAccess.has(value));
  if (customAccess.length) {
    return withAssistantUse(customAccess).filter((value) => allowedAccess.has(value));
  }
  return defaults.filter((value) => allowedAccess.has(value));
}

export function resolveEffectiveFinanceAccess(input: {
  roles: string[];
  permissions: string[];
  roleProfileAccess?: string[] | null;
  customAccess?: string[] | null;
}) {
  const defaults = defaultFinanceAccessForUser(input.roles, input.permissions);
  const profileAccess = normalizeFinanceAccess(input.roleProfileAccess ?? []);
  if (profileAccess.length) {
    return applyRequestedRestriction(defaults, profileAccess);
  }
  const customAccess = normalizeFinanceAccess(input.customAccess ?? []);
  return applyRequestedRestriction(defaults, customAccess);
}

export function resolveEffectiveReportAccess(input: {
  roles: string[];
  permissions: string[];
  roleProfileAccess?: string[] | null;
  customAccess?: string[] | null;
}) {
  const defaults = defaultReportAccessForUser(input.roles, input.permissions);
  const profileAccess = normalizeReportAccess(input.roleProfileAccess ?? []);
  if (profileAccess.length) {
    return applyRequestedRestriction(defaults, profileAccess);
  }
  const customAccess = normalizeReportAccess(input.customAccess ?? []);
  return applyRequestedRestriction(defaults, customAccess);
}

export function hasApprovalAccess(approvalAccess: string[] | undefined, key: string) {
  return Array.isArray(approvalAccess) && approvalAccess.includes(key);
}

export function hasAiAccess(aiAccess: string[] | undefined, key: string) {
  return Array.isArray(aiAccess) && aiAccess.includes(key);
}

export function hasFinanceAccess(financeAccess: string[] | undefined, key: string) {
  return Array.isArray(financeAccess) && financeAccess.includes(key);
}

export function hasReportAccess(reportAccess: string[] | undefined, key: ReportRoleKey) {
  return Array.isArray(reportAccess) && reportAccess.includes(key);
}

export { REPORT_ACCESS_META, normalizeReportAccess };
