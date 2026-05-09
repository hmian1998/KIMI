export const SERVICE_SHOP_DEPARTMENTS = ['Parts', 'Service', 'Management'] as const;
export const SALES_SHOP_DEPARTMENTS = ['Parts', 'Sales', 'Management'] as const;
export const MAIN_SHOP_DEPARTMENTS = ['Accounts', 'Audit', 'Management', 'Parts'] as const;
export const ADMIN_DEPARTMENTS = ['Administration', 'Accounts', 'Management', 'Approvals'] as const;

export const SERVICE_SHOP_DESIGNATIONS = [
  'CRO',
  'Customer Relations Officer',
  'Parts Manager',
  'Parts Salesman',
  'Service Manager',
  'Warranty Manager',
  'Head Mechanic',
  'Senior Mechanic',
  'Mechanic',
  'Helper',
  'Warranty Officer',
  'Electrician'
] as const;
export const SALES_SHOP_DESIGNATIONS = ['Parts Manager', 'Salesman', 'Helper'] as const;
export const MAIN_SHOP_DESIGNATIONS = [
  'Accounts Manager',
  'Audit Manager',
  'General Manager',
  'Parts Salesman',
  'Parts Manager'
] as const;
export const ADMIN_DESIGNATIONS = ['General Manager', 'Accounts Manager', 'Approvals Manager', 'Owner(SuperAdmin)'] as const;
export const MANAGERIAL_DESIGNATIONS = [
  'Parts Manager',
  'Service Manager',
  'Warranty Manager',
  'General Manager',
  'Accounts Manager',
  'Audit Manager',
  'Approvals Manager',
  'Owner(SuperAdmin)'
] as const;
export const ATTENDANCE_MARKER_DESIGNATIONS = ['Parts Manager', 'Parts Salesman'] as const;
export const CRO_DESIGNATIONS = ['CRO', 'Customer Relations Officer'] as const;
export const WARRANTY_MANAGER_DESIGNATIONS = ['Warranty Manager'] as const;

export const EMPLOYEE_TARGET_MODE_OPTIONS = [
  { value: 'NONE', label: 'Without Target' },
  { value: 'LABOUR_PERCENT', label: 'Labour %' },
  { value: 'SERVICE_DAILY_TARGET', label: 'Any Service Daily Target' },
  { value: 'TOTAL_SALES_PER_MONTH', label: 'Total Sales Per Month' },
  { value: 'CUSTOMER_SATISFACTION_PERCENT', label: 'Customer Satisfaction %' }
] as const;

export const EMPLOYEE_TARGET_SERVICE_SELECTION_OPTIONS = [
  { value: 'COMBINED', label: 'Combined' },
  { value: 'INDIVIDUAL', label: 'Individual' }
] as const;

export const EMPLOYEE_COMPENSATION_TYPE_OPTIONS = [
  { value: 'SALARY', label: 'Salary' },
  { value: 'WAGES', label: 'Wages' }
] as const;

export function getDepartmentsForShop(input: { code?: string | null; supportsServices?: boolean; supportsSales?: boolean }) {
  const code = String(input.code ?? '').trim().toUpperCase();
  if (code === 'MAIN') {
    return [...MAIN_SHOP_DEPARTMENTS];
  }
  if (code === 'ADMIN') {
    return [...ADMIN_DEPARTMENTS];
  }
  if (input.supportsServices) {
    return [...SERVICE_SHOP_DEPARTMENTS];
  }
  if (input.supportsSales) {
    return [...SALES_SHOP_DEPARTMENTS];
  }
  return [...MAIN_SHOP_DEPARTMENTS];
}

export function getDesignationsForShop(input: { code?: string | null; supportsServices?: boolean; supportsSales?: boolean }) {
  const code = String(input.code ?? '').trim().toUpperCase();
  if (code === 'MAIN') {
    return [...MAIN_SHOP_DESIGNATIONS];
  }
  if (code === 'ADMIN') {
    return [...ADMIN_DESIGNATIONS];
  }
  if (input.supportsServices) {
    return [...SERVICE_SHOP_DESIGNATIONS];
  }
  if (input.supportsSales) {
    return [...SALES_SHOP_DESIGNATIONS];
  }
  return [...MAIN_SHOP_DESIGNATIONS];
}

export function isManagerialDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return MANAGERIAL_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isAttendanceMarkerDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return ATTENDANCE_MARKER_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isCroDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return CRO_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isWarrantyManagerDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return WARRANTY_MANAGER_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}
