import type { AuthUser, Shop } from '../types';
import { isAttendanceMarkerDesignation, isCroDesignation, isManagerialDesignation } from '../constants/hr';
import { MODULE_KEY_BY_PATH } from './control-suite';

export type ModulePath =
  | '/dashboard'
  | '/shops-admin'
  | '/customers'
  | '/sales'
  | '/showroom'
  | '/services'
  | '/inventory'
  | '/transfers'
  | '/purchases'
  | '/warranty'
  | '/finance'
  | '/hr'
  | '/communications'
  | '/online'
  | '/reports'
  | '/users'
  | '/settings';

type AccessRule = {
  roles?: string[];
  permissionsAny?: string[];
  requiresSales?: boolean;
  requiresServices?: boolean;
  requiresPurchasing?: boolean;
  requiresShowroom?: boolean;
  hideOnDedicatedShowroom?: boolean;
};

const MODULE_RULES: Record<ModulePath, AccessRule> = {
  '/dashboard': {},
  '/shops-admin': { roles: ['System Admin'] },
  '/customers': { permissionsAny: ['customers.manage'] },
  '/sales': { permissionsAny: ['sales.manage'], requiresSales: true },
  '/showroom': { permissionsAny: ['showroom.manage'], requiresShowroom: true },
  '/services': { permissionsAny: ['service.manage', 'inventory.manage'], requiresServices: true },
  '/inventory': { permissionsAny: ['inventory.manage'], hideOnDedicatedShowroom: true },
  '/transfers': { permissionsAny: ['transfer.manage'], hideOnDedicatedShowroom: true },
  '/purchases': { permissionsAny: ['purchase.manage'], requiresPurchasing: true },
  '/warranty': { permissionsAny: ['warranty.manage'], hideOnDedicatedShowroom: true },
  '/finance': { permissionsAny: ['accounts.manage'] },
  '/hr': {},
  '/communications': {},
  '/online': { permissionsAny: ['online.manage'] },
  '/reports': { permissionsAny: ['reports.view'] },
  '/users': { roles: ['System Admin'] },
  '/settings': { permissionsAny: ['settings.manage'] }
};

function hasRequiredRole(user: AuthUser, roles?: string[]) {
  if (!roles || roles.length === 0) {
    return true;
  }

  return roles.some((role) => user.roles.includes(role));
}

function hasRequiredPermission(user: AuthUser, permissionsAny?: string[]) {
  if (!permissionsAny || permissionsAny.length === 0) {
    return true;
  }

  return permissionsAny.some((permission) => user.permissions.includes(permission));
}

export function canAccessModule(path: ModulePath, user: AuthUser | null, selectedShop?: Shop | null) {
  if (!user) {
    return false;
  }

  const isSystemAdmin = user.roles.includes('System Admin');
  const designation = user.employeeProfile?.designation;
  if (isCroDesignation(designation)) {
    return path === '/dashboard' || path === '/services';
  }

  const rule = MODULE_RULES[path];
  if (!rule) {
    return false;
  }

  const moduleKey = MODULE_KEY_BY_PATH[path];
  if (!isSystemAdmin && moduleKey && Array.isArray(user.moduleAccess) && user.moduleAccess.length > 0 && !user.moduleAccess.includes(moduleKey)) {
    return false;
  }

  if (!hasRequiredRole(user, rule.roles)) {
    return false;
  }

  if (!hasRequiredPermission(user, rule.permissionsAny)) {
    return false;
  }

  if (path === '/communications') {
    const hasComplaintDeskAccess =
      user.roles.includes('System Admin') ||
      user.roles.includes('Shop Manager') ||
      isManagerialDesignation(designation);
    const canSendComms = user.permissions.includes('settings.manage');

    if (!hasComplaintDeskAccess && !canSendComms) {
      return false;
    }
  }

  if (path === '/hr') {
    const canOpenHrDesk =
      user.roles.includes('System Admin') ||
      user.roles.includes('Shop Manager') ||
      user.permissions.includes('hr.manage') ||
      user.permissions.includes('payroll.manage') ||
      isAttendanceMarkerDesignation(designation) ||
      isManagerialDesignation(designation);

    if (!canOpenHrDesk) {
      return false;
    }
  }

  if (rule.requiresSales && selectedShop && !selectedShop.supportsSales) {
    return false;
  }

  if (rule.requiresServices && selectedShop && !selectedShop.supportsServices) {
    return false;
  }

  if (rule.requiresPurchasing && selectedShop && !selectedShop.supportsPurchasing) {
    return false;
  }

  if (rule.requiresShowroom && selectedShop && !selectedShop.supportsShowroom && !isSystemAdmin) {
    return false;
  }

  const isDedicatedShowroomShop =
    Boolean(selectedShop?.supportsShowroom) &&
    !selectedShop?.supportsSales &&
    !selectedShop?.supportsPurchasing &&
    !selectedShop?.supportsServices;
  if (rule.hideOnDedicatedShowroom && isDedicatedShowroomShop) {
    return false;
  }

  return true;
}
