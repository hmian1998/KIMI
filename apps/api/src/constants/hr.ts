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

export const ATTENDANCE_CUTOFFS_BY_SHOP_CODE: Record<string, { hour: number; minute: number }> = {
  MAIN: { hour: 10, minute: 0 },
  MH: { hour: 10, minute: 0 },
  GHC: { hour: 10, minute: 0 },
  GHS: { hour: 9, minute: 30 }
};

export const SHOP_OPERATING_HOURS_BY_SHOP_CODE: Record<string, { openHour: number; openMinute: number; closeHour: number; closeMinute: number }> = {
  MAIN: { openHour: 9, openMinute: 0, closeHour: 21, closeMinute: 0 },
  MH: { openHour: 9, openMinute: 0, closeHour: 21, closeMinute: 0 },
  GHC: { openHour: 9, openMinute: 0, closeHour: 21, closeMinute: 0 },
  GHS: { openHour: 8, openMinute: 0, closeHour: 20, closeMinute: 0 }
};

export const WEEKLY_OFF_DAY_INDEX = 5;
export const LEAVE_APPROVER_LANES = {
  SERVICE_MANAGER: 'SERVICE_MANAGER',
  PARTS_MANAGER: 'PARTS_MANAGER',
  ADMIN: 'ADMIN'
} as const;

export const SERVICE_PLATFORM_DESIGNATIONS = ['Head Mechanic', 'Senior Mechanic', 'Mechanic'] as const;
export const ATTENDANCE_MARKER_DESIGNATIONS = ['Parts Manager', 'Parts Salesman'] as const;
export const CRO_DESIGNATIONS = ['CRO', 'Customer Relations Officer'] as const;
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
export const WARRANTY_MANAGER_DESIGNATIONS = ['Warranty Manager'] as const;

export function normalizeShopCode(code?: string | null) {
  return String(code ?? '').trim().toUpperCase();
}

type ShopTimingOverrides = {
  attendanceCutoffHour?: number | null;
  attendanceCutoffMinute?: number | null;
  operatingOpenHour?: number | null;
  operatingOpenMinute?: number | null;
  operatingCloseHour?: number | null;
  operatingCloseMinute?: number | null;
  lateAttendanceWindowMinutes?: number | null;
};

export function getAttendanceCutoffForShop(code?: string | null, overrides?: ShopTimingOverrides) {
  if (
    typeof overrides?.attendanceCutoffHour === 'number' &&
    typeof overrides?.attendanceCutoffMinute === 'number'
  ) {
    return {
      hour: overrides.attendanceCutoffHour,
      minute: overrides.attendanceCutoffMinute
    };
  }

  return ATTENDANCE_CUTOFFS_BY_SHOP_CODE[normalizeShopCode(code)] ?? { hour: 10, minute: 0 };
}

export function getShopOperatingHours(code?: string | null, overrides?: ShopTimingOverrides) {
  if (
    typeof overrides?.operatingOpenHour === 'number' &&
    typeof overrides?.operatingOpenMinute === 'number' &&
    typeof overrides?.operatingCloseHour === 'number' &&
    typeof overrides?.operatingCloseMinute === 'number'
  ) {
    return {
      openHour: overrides.operatingOpenHour,
      openMinute: overrides.operatingOpenMinute,
      closeHour: overrides.operatingCloseHour,
      closeMinute: overrides.operatingCloseMinute
    };
  }

  return SHOP_OPERATING_HOURS_BY_SHOP_CODE[normalizeShopCode(code)] ?? { openHour: 9, openMinute: 0, closeHour: 21, closeMinute: 0 };
}

export function getLateAttendanceWindowMinutes(code?: string | null, overrides?: ShopTimingOverrides) {
  if (typeof overrides?.lateAttendanceWindowMinutes === 'number' && overrides.lateAttendanceWindowMinutes > 0) {
    return overrides.lateAttendanceWindowMinutes;
  }
  const normalizedCode = normalizeShopCode(code);
  if (normalizedCode === 'GHS' || normalizedCode === 'GHC' || normalizedCode === 'MH' || normalizedCode === 'MAIN') {
    return 30;
  }
  return 30;
}

export function isWeeklyOffDate(value: Date | string | number) {
  const date = new Date(value);
  return date.getDay() === WEEKLY_OFF_DAY_INDEX;
}

export function getDepartmentsForShop(input: {
  code?: string | null;
  supportsServices?: boolean;
  supportsSales?: boolean;
}) {
  const code = normalizeShopCode(input.code);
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

export function getDesignationsForShop(input: {
  code?: string | null;
  supportsServices?: boolean;
  supportsSales?: boolean;
}) {
  const code = normalizeShopCode(input.code);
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

export function isAttendanceMarkerDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return ATTENDANCE_MARKER_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isManagerialDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return MANAGERIAL_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isServiceMechanicDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return SERVICE_PLATFORM_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isCroDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return CRO_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}

export function isWarrantyManagerDesignation(value?: string | null) {
  const normalized = String(value ?? '').trim().toLowerCase();
  return WARRANTY_MANAGER_DESIGNATIONS.some((designation) => designation.toLowerCase() === normalized);
}
