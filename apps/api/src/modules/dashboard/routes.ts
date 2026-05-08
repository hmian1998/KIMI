import {
  ApprovalRequestStatus,
  ApprovalRequestType,
  CreditSaleVoidRequestStatus,
  DeleteRequestEntityType,
  DeleteRequestStatus,
  DailyClosingApprovalStatus,
  DashboardExceptionWorkflowStatus,
  DashboardReminderKind,
  DashboardReminderWorkflowStatus,
  InventoryBulkImportRequestStatus,
  InterShopRequestStatus,
  LeaveApplicationStatus,
  PartPackageChangeRequestStatus,
  PurchaseCancellationRequestStatus,
  PurchaseOrderStatus,
  PurchaseReturnRequestStatus,
  SaleReturnRequestStatus,
  SaleStatus,
  ServiceJobStatus,
  StockAdjustmentRequestStatus,
  VoucherCancellationStatus,
  WarrantyClaimStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { isManagerialDesignation, isWarrantyManagerDesignation } from '../../constants/hr.js';
import { hasApprovalAccess, resolveEffectiveModuleAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { buildAttendanceDayGate, getAttendanceDayControl } from '../../utils/attendance-control.js';
import { loadCustomerRetentionDesk, pickPrimaryRetentionReason } from '../../utils/customer-retention.js';

function currentMonthRange() {
  return {
    start: dayjs().startOf('month').toDate(),
    end: dayjs().endOf('day').toDate()
  };
}

function monthLabel() {
  return dayjs().format('MMMM YYYY');
}

const dashboardRangeQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional()
});

const optionalUuidArrayField = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.includes(',')) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [value];
}, z.array(z.string().uuid()).optional());

const dashboardAdminQuerySchema = dashboardRangeQuerySchema.extend({
  shopIds: optionalUuidArrayField
});

const dashboardExceptionQuerySchema = dashboardRangeQuerySchema.extend({
  shopIds: optionalUuidArrayField,
  limit: z.coerce.number().int().min(1).max(100).optional().default(18)
});

const DASHBOARD_EXCEPTION_KIND_VALUES = [
  'ATTENDANCE_PENDING',
  'SERVICE_BILLING_OVERDUE',
  'LOW_STOCK_RISK',
  'PURCHASE_RECEIVE_DELAY',
  'TRANSFER_DELAY',
  'EMPLOYEE_DOCUMENT_RISK',
  'AHL_EXPOSURE'
] as const;

const exceptionOwnerCandidatesQuerySchema = z.object({
  exceptionKey: z.string().trim().min(1).max(200),
  kind: z.enum(DASHBOARD_EXCEPTION_KIND_VALUES),
  shopId: z.string().uuid()
});

const exceptionAssignSchema = z.object({
  exceptionKey: z.string().trim().min(1).max(200),
  kind: z.enum(DASHBOARD_EXCEPTION_KIND_VALUES),
  shopId: z.string().uuid(),
  assignedToUserId: z.string().uuid(),
  note: z.string().trim().max(250).optional()
});

const exceptionSnoozeSchema = z.object({
  exceptionKey: z.string().trim().min(1).max(200),
  kind: z.enum(DASHBOARD_EXCEPTION_KIND_VALUES),
  shopId: z.string().uuid(),
  snoozedUntil: z.string().datetime(),
  reason: z.string().trim().max(250).optional()
});

const exceptionResolveSchema = z.object({
  exceptionKey: z.string().trim().min(1).max(200),
  kind: z.enum(DASHBOARD_EXCEPTION_KIND_VALUES),
  shopId: z.string().uuid(),
  note: z.string().trim().min(3).max(500)
});

const exceptionReopenSchema = z.object({
  exceptionKey: z.string().trim().min(1).max(200),
  kind: z.enum(DASHBOARD_EXCEPTION_KIND_VALUES),
  shopId: z.string().uuid()
});

function resolveDashboardRange(from?: string, to?: string) {
  return {
    start: from ? dayjs(from).startOf('day').toDate() : dayjs().startOf('month').toDate(),
    end: to ? dayjs(to).endOf('day').toDate() : dayjs().endOf('day').toDate()
  };
}

function formatDashboardRangeLabel(start: Date, end: Date) {
  return `${dayjs(start).format('DD MMM YYYY')} to ${dayjs(end).format('DD MMM YYYY')}`;
}

function resolveDashboardScopedShopIds(user: DashboardRouteUser | undefined, requestedShopIds: string[]) {
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const uniqueRequestedIds = Array.from(new Set(requestedShopIds.filter(Boolean)));

  if (isSystemAdmin) {
    return uniqueRequestedIds;
  }

  const allowedShopIds = new Set(user?.shopIds ?? []);
  if (uniqueRequestedIds.length > 0) {
    return uniqueRequestedIds.filter((shopId) => allowedShopIds.has(shopId));
  }

  return Array.from(allowedShopIds);
}

function toMoney(value: number | string | { toString(): string } | null | undefined) {
  if (value === null || value === undefined) {
    return 0;
  }
  return Number(typeof value === 'object' ? value.toString() : value);
}

function calculatePurchaseDeliveryValue(
  deliveries: Array<{
    items: Array<{
      receivedQty: number;
      purchaseOrderItem: {
        unitCost: number | string | { toString(): string };
      };
    }>;
  }>
) {
  return deliveries.reduce(
    (total, delivery) =>
      total +
      delivery.items.reduce(
        (deliveryTotal, item) => deliveryTotal + item.receivedQty * toMoney(item.purchaseOrderItem.unitCost),
        0
      ),
    0
  );
}

function calculateRangeTargetValue(
  monthlyTarget: number | string | { toString(): string } | null | undefined,
  start: Date,
  end: Date
) {
  const normalizedMonthlyTarget = toMoney(monthlyTarget);
  if (normalizedMonthlyTarget <= 0) {
    return 0;
  }

  const startDay = dayjs(start).startOf('day');
  const endDay = dayjs(end).endOf('day');
  let cursor = startDay.startOf('month');
  let total = 0;

  while (cursor.isBefore(endDay) || cursor.isSame(endDay, 'month')) {
    const monthStart = cursor.startOf('month');
    const monthEnd = cursor.endOf('month');
    const overlapStart = startDay.isAfter(monthStart) ? startDay : monthStart;
    const overlapEnd = endDay.isBefore(monthEnd) ? endDay : monthEnd;

    if (!overlapEnd.isBefore(overlapStart)) {
      const overlapDays = overlapEnd.startOf('day').diff(overlapStart.startOf('day'), 'day') + 1;
      const monthDays = monthEnd.date();
      total += (normalizedMonthlyTarget * overlapDays) / monthDays;
    }

    cursor = cursor.add(1, 'month');
  }

  return Math.round(total * 100) / 100;
}

const approvalsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional().default(120)
});

const remindersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(24)
});

const reminderSnoozeSchema = z.object({
  reminderKey: z.string().trim().min(1).max(200),
  snoozedUntil: z.string().datetime(),
  reason: z.string().trim().max(250).optional()
});

const reminderDismissSchema = z.object({
  reminderKey: z.string().trim().min(1).max(200),
  note: z.string().trim().max(250).optional()
});

const reminderReopenSchema = z.object({
  reminderKey: z.string().trim().min(1).max(200)
});

const duplicateCleanupSchema = z
  .object({
    groupKey: z.string().trim().min(1).max(200),
    keepRequestId: z.string().uuid(),
    closeRequestIds: z.array(z.string().uuid()).min(1).max(25),
    reviewNotes: z.string().trim().min(5).max(500)
  })
  .superRefine((value, ctx) => {
    if (value.closeRequestIds.includes(value.keepRequestId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['closeRequestIds'],
        message: 'Keep request cannot also be closed.'
      });
    }
  });

type ApprovalPriority = 'HIGH' | 'MEDIUM' | 'LOW';
type ApprovalEscalationLevel = 'ON_TRACK' | 'DUE_SOON' | 'ESCALATED' | 'CRITICAL';
type ExceptionPriority = 'HIGH' | 'MEDIUM' | 'LOW';
type ApprovalReviewNotePolicy = 'OPTIONAL' | 'REJECT_REQUIRED' | 'ALWAYS_REQUIRED';
type ApprovalKind =
  | 'DAILY_CLOSING'
  | 'STOCK_ADJUSTMENT'
  | 'BULK_INVENTORY_IMPORT'
  | 'PACKAGE_CHANGE'
  | 'LEAVE_APPLICATION'
  | 'HR_APPROVAL_REQUEST'
  | 'SHOWROOM_PURCHASE'
  | 'PURCHASE_CANCELLATION'
  | 'PURCHASE_RETURN'
  | 'VOUCHER_CANCELLATION'
  | 'CREDIT_SALE_VOID'
  | 'TRANSFER_REQUEST'
  | 'SALE_RETURN'
  | 'CUSTOMER_DELETE'
  | 'PRODUCT_DELETE'
  | 'WARRANTY_CLAIM'
  | 'AHL_REVIEW'
  | 'SERVICE_PART_RETURN';

type ApprovalCleanupRequestKind =
  | 'VOUCHER_CANCELLATION'
  | 'CREDIT_SALE_VOID'
  | 'SALE_RETURN'
  | 'CUSTOMER_DELETE'
  | 'PRODUCT_DELETE';

type ApprovalDuplicateGroupKind =
  | 'VOUCHER_CANCELLATION_DUPLICATE'
  | 'CREDIT_SALE_VOID_DUPLICATE'
  | 'SALE_RETURN_DUPLICATE'
  | 'CUSTOMER_DELETE_DUPLICATE'
  | 'PRODUCT_DELETE_DUPLICATE'
  | 'SALE_APPROVAL_CONFLICT';

type DashboardExceptionKind = (typeof DASHBOARD_EXCEPTION_KIND_VALUES)[number];

type DashboardExceptionBucket =
  | 'OPERATIONS_BLOCKER'
  | 'REVENUE_AT_RISK'
  | 'SUPPLY_RISK'
  | 'VENDOR_EXPOSURE';

interface ApprovalSummaryItem {
  kind: ApprovalKind;
  count: number;
}

interface DashboardApprovalItem {
  id: string;
  kind: ApprovalKind;
  priority: ApprovalPriority;
  priorityRank: number;
  escalationLevel: ApprovalEscalationLevel;
  escalationRank: number;
  escalationLabel: string | null;
  escalationActionLabel: string | null;
  shopId: string;
  shopCode: string;
  shopName: string;
  requestedAt: Date;
  requestedByName: string | null;
  title: string;
  subtitle: string;
  amount?: number | null;
  openRoute: string;
  notePolicy: ApprovalReviewNotePolicy;
  noteMinLength: number;
  reviewScope: 'DIRECT' | 'LANE' | 'SHOP';
  ownedByCurrentUser: boolean;
  reviewScopeLabel?: string | null;
  context?: {
    transferItems?: Array<{
      partId: string;
      partCode: string;
      quantityRequested: number;
    }>;
    ahlSubmissionId?: string;
    quantityClaimed?: number;
    jobId?: string;
    itemId?: string;
  };
}

type DashboardApprovalItemBase = Omit<
  DashboardApprovalItem,
  'escalationLevel' | 'escalationRank' | 'escalationLabel' | 'escalationActionLabel'
>;

function reviewLaneMeta(
  approverLane: string,
  normalizedReviewerDesignation: string,
  isSystemAdmin: boolean
) {
  if (approverLane === 'SERVICE_MANAGER') {
    return {
      reviewScope: 'LANE' as const,
      ownedByCurrentUser: normalizedReviewerDesignation === 'service manager',
      reviewScopeLabel: 'SERVICE MANAGER'
    };
  }

  if (approverLane === 'PARTS_MANAGER') {
    return {
      reviewScope: 'LANE' as const,
      ownedByCurrentUser: normalizedReviewerDesignation === 'parts manager',
      reviewScopeLabel: 'PARTS MANAGER'
    };
  }

  return {
    reviewScope: 'LANE' as const,
    ownedByCurrentUser: isSystemAdmin || isManagerialDesignation(normalizedReviewerDesignation),
    reviewScopeLabel: 'ADMIN'
  };
}

interface ApprovalDuplicateGroupItem {
  requestId: string;
  requestKind: ApprovalCleanupRequestKind;
  shopId: string;
  shopCode: string;
  shopName: string;
  requestedAt: Date;
  requestedByName: string | null;
  title: string;
  subtitle: string;
  amount?: number | null;
}

interface ApprovalDuplicateGroup {
  groupKey: string;
  kind: ApprovalDuplicateGroupKind;
  title: string;
  subtitle: string;
  suggestedKeepRequestId: string;
  items: ApprovalDuplicateGroupItem[];
}

interface DashboardExceptionItem {
  id: string;
  kind: DashboardExceptionKind;
  priority: ExceptionPriority;
  priorityRank: number;
  bucket: DashboardExceptionBucket;
  shopId: string;
  shopCode: string;
  shopName: string;
  title: string;
  subtitle: string;
  ageLabel?: string | null;
  metricLabel?: string | null;
  actionLabel: string;
  ownerLabel: string;
  openRoute: string;
  workflowStatus: 'OPEN' | 'SNOOZED' | 'RESOLVED';
  assignedTo?: {
    id: string;
    username: string;
    fullName: string;
  } | null;
  snoozedUntil?: Date | null;
  resolvedAt?: Date | null;
  workflowNote?: string | null;
}

interface DashboardReminderItem {
  id: string;
  kind: DashboardReminderKind;
  priority: ExceptionPriority;
  priorityRank: number;
  title: string;
  subtitle: string;
  shopId?: string | null;
  shopCode?: string | null;
  shopName?: string | null;
  ageLabel?: string | null;
  metricLabel?: string | null;
  actionLabel: string;
  openRoute: string;
  workflowStatus: DashboardReminderWorkflowStatus;
  snoozedUntil?: Date | null;
  dismissalNote?: string | null;
}

type DashboardRouteUser = {
  id: string;
  roles: string[];
  permissions: string[];
  shopIds: string[];
  approvalAccess: string[];
  employeeProfile?: {
    id: string;
    designation?: string | null;
  } | null;
};

function hasPermission(user: Pick<DashboardRouteUser, 'roles' | 'permissions'> | undefined, permission: string) {
  return Boolean(user?.roles.includes('System Admin') || user?.permissions.includes(permission));
}

type InventoryReminderStockRow = {
  quantity: number | string | null;
  reserved?: number | string | null;
  part: {
    code?: string | null;
    reorderLevel?: number | string | null;
    isArchived?: boolean | null;
  };
};

function isArchivedOrPackageStockRow(row: InventoryReminderStockRow) {
  return Boolean(row.part.isArchived) || String(row.part.code || '').startsWith('99999');
}

function isManagedLowStockRow(row: InventoryReminderStockRow) {
  if (isArchivedOrPackageStockRow(row)) {
    return false;
  }

  const reorderLevel = Number(row.part.reorderLevel ?? 0);
  const quantity = Number(row.quantity ?? 0);
  return reorderLevel > 0 && quantity <= reorderLevel;
}

function isMissingReorderLevelStockRow(row: InventoryReminderStockRow) {
  if (isArchivedOrPackageStockRow(row)) {
    return false;
  }

  const reorderLevel = Number(row.part.reorderLevel ?? 0);
  const quantity = Number(row.quantity ?? 0);
  return reorderLevel <= 0 && quantity <= 0;
}

function canManageExceptionWorkflow(
  user: Pick<DashboardRouteUser, 'roles' | 'permissions' | 'employeeProfile'> | undefined
) {
  if (!user) {
    return false;
  }

  const manageablePermissions = new Set<string>([
    PERMISSIONS.HR_MANAGE,
    PERMISSIONS.SERVICE_MANAGE,
    PERMISSIONS.INVENTORY_MANAGE,
    PERMISSIONS.PURCHASE_MANAGE,
    PERMISSIONS.TRANSFER_MANAGE,
    PERMISSIONS.ACCOUNTS_MANAGE,
    PERMISSIONS.WARRANTY_MANAGE
  ]);

  return (
    user.roles.includes('System Admin') ||
    isManagerialDesignation(user.employeeProfile?.designation) ||
    user.permissions.some((permission) => manageablePermissions.has(permission))
  );
}

function assertExceptionWorkflowAccess(user: DashboardRouteUser | undefined, shopId: string) {
  if (!canManageExceptionWorkflow(user)) {
    throw new HttpError(403, 'You are not allowed to manage exceptions.');
  }

  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  if (!isSystemAdmin && !user?.shopIds?.includes(shopId)) {
    throw new HttpError(403, 'This exception belongs to a shop you cannot manage.');
  }
}

function exceptionModuleCandidates(kind: DashboardExceptionKind) {
  switch (kind) {
    case 'ATTENDANCE_PENDING':
    case 'EMPLOYEE_DOCUMENT_RISK':
      return ['hr'] as const;
    case 'SERVICE_BILLING_OVERDUE':
      return ['services'] as const;
    case 'LOW_STOCK_RISK':
      return ['inventory', 'purchases'] as const;
    case 'PURCHASE_RECEIVE_DELAY':
    case 'AHL_EXPOSURE':
      return ['purchases', 'finance'] as const;
    case 'TRANSFER_DELAY':
      return ['transfers', 'inventory'] as const;
    default:
      return ['dashboard'] as const;
  }
}

function serializeExceptionAssignee(
  user:
    | {
        id: string;
        username: string;
        fullName: string;
      }
    | null
    | undefined
) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName
  };
}

async function getShopsWithActiveWarrantyManagers(shopIds: string[]) {
  if (!shopIds.length) {
    return new Set<string>();
  }

  const employees = await prisma.employee.findMany({
    where: {
      shopId: { in: shopIds },
      isActive: true,
      userId: { not: null },
      designation: { equals: 'WARRANTY MANAGER', mode: 'insensitive' },
      user: { status: 'ACTIVE' }
    },
    select: { shopId: true }
  });

  return new Set(employees.map((row) => row.shopId));
}

function priorityMeta(kind: ApprovalKind) {
  switch (kind) {
    case 'DAILY_CLOSING':
    case 'SALE_RETURN':
    case 'STOCK_ADJUSTMENT':
    case 'BULK_INVENTORY_IMPORT':
    case 'PACKAGE_CHANGE':
    case 'LEAVE_APPLICATION':
    case 'PURCHASE_CANCELLATION':
    case 'PURCHASE_RETURN':
      return { priority: 'HIGH' as const, priorityRank: 1 };
    case 'CUSTOMER_DELETE':
    case 'PRODUCT_DELETE':
      return { priority: 'HIGH' as const, priorityRank: 2 };
    case 'CREDIT_SALE_VOID':
      return { priority: 'HIGH' as const, priorityRank: 2 };
    case 'TRANSFER_REQUEST':
    case 'SHOWROOM_PURCHASE':
    case 'HR_APPROVAL_REQUEST':
    case 'WARRANTY_CLAIM':
    case 'AHL_REVIEW':
    case 'SERVICE_PART_RETURN':
      return { priority: 'MEDIUM' as const, priorityRank: 3 };
    case 'VOUCHER_CANCELLATION':
      return { priority: 'HIGH' as const, priorityRank: 2 };
    default:
      return { priority: 'LOW' as const, priorityRank: 9 };
  }
}

function approvalSummary(items: DashboardApprovalItem[]) {
  const priorities = items.reduce(
    (acc, item) => {
      acc[item.priority.toLowerCase() as 'high' | 'medium' | 'low'] += 1;
      return acc;
    },
    { high: 0, medium: 0, low: 0 }
  );

  const byKind = items.reduce<Record<ApprovalKind, number>>(
    (acc, item) => {
      acc[item.kind] += 1;
      return acc;
    },
    {
      DAILY_CLOSING: 0,
      STOCK_ADJUSTMENT: 0,
      BULK_INVENTORY_IMPORT: 0,
      PACKAGE_CHANGE: 0,
      LEAVE_APPLICATION: 0,
      HR_APPROVAL_REQUEST: 0,
      SHOWROOM_PURCHASE: 0,
      PURCHASE_CANCELLATION: 0,
      PURCHASE_RETURN: 0,
      VOUCHER_CANCELLATION: 0,
      CREDIT_SALE_VOID: 0,
      TRANSFER_REQUEST: 0,
      SALE_RETURN: 0,
      CUSTOMER_DELETE: 0,
      PRODUCT_DELETE: 0,
      WARRANTY_CLAIM: 0,
      AHL_REVIEW: 0,
      SERVICE_PART_RETURN: 0
    }
  );

  const kinds = Object.entries(byKind)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => ({ kind: kind as ApprovalKind, count })) as ApprovalSummaryItem[];

  const escalations = items.reduce(
    (acc, item) => {
      if (item.escalationLevel === 'DUE_SOON') {
        acc.dueSoon += 1;
      } else if (item.escalationLevel === 'ESCALATED') {
        acc.escalated += 1;
      } else if (item.escalationLevel === 'CRITICAL') {
        acc.critical += 1;
      }
      return acc;
    },
    { dueSoon: 0, escalated: 0, critical: 0 }
  );

  return {
    total: items.length,
    priorities,
    kinds,
    escalations
  };
}

function approvalEscalationMeta(priority: ApprovalPriority, requestedAt: Date | string) {
  const requested = dayjs(requestedAt);
  const minutesOpen = Math.max(0, dayjs().diff(requested, 'minute'));
  const thresholds =
    priority === 'HIGH'
      ? { dueSoon: 60, escalated: 4 * 60, critical: 12 * 60 }
      : priority === 'MEDIUM'
        ? { dueSoon: 4 * 60, escalated: 12 * 60, critical: 24 * 60 }
        : { dueSoon: 12 * 60, escalated: 24 * 60, critical: 48 * 60 };

  if (minutesOpen >= thresholds.critical) {
    return {
      level: 'CRITICAL' as const,
      rank: 0,
      label: 'Critical',
      minutesOpen
    };
  }
  if (minutesOpen >= thresholds.escalated) {
    return {
      level: 'ESCALATED' as const,
      rank: 1,
      label: 'Escalated',
      minutesOpen
    };
  }
  if (minutesOpen >= thresholds.dueSoon) {
    return {
      level: 'DUE_SOON' as const,
      rank: 2,
      label: 'Follow up soon',
      minutesOpen
    };
  }
  return {
    level: 'ON_TRACK' as const,
    rank: 3,
    label: null,
    minutesOpen
  };
}

function applyApprovalEscalation(items: DashboardApprovalItemBase[]): DashboardApprovalItem[] {
  return items.map((item) => {
    const escalation = approvalEscalationMeta(item.priority, item.requestedAt);
    const escalationActionLabel =
      escalation.level === 'CRITICAL'
        ? item.reviewScope === 'DIRECT'
          ? 'Reassign now'
          : 'Escalate now'
        : escalation.level === 'ESCALATED'
          ? item.reviewScope === 'DIRECT'
            ? 'Reassign / follow up'
            : 'Follow up now'
          : escalation.level === 'DUE_SOON'
            ? 'Follow up soon'
            : null;

    return {
      ...item,
      escalationLevel: escalation.level,
      escalationRank: escalation.rank,
      escalationLabel: escalation.label,
      escalationActionLabel
    };
  });
}

function approvalDuplicateSummary(groups: ApprovalDuplicateGroup[]) {
  const byKind = groups.reduce<Record<ApprovalDuplicateGroupKind, number>>(
    (acc, group) => {
      acc[group.kind] += 1;
      return acc;
    },
    {
      VOUCHER_CANCELLATION_DUPLICATE: 0,
      CREDIT_SALE_VOID_DUPLICATE: 0,
      SALE_RETURN_DUPLICATE: 0,
      CUSTOMER_DELETE_DUPLICATE: 0,
      PRODUCT_DELETE_DUPLICATE: 0,
      SALE_APPROVAL_CONFLICT: 0
    }
  );

  return {
    total: groups.length,
    kinds: Object.entries(byKind)
      .filter(([, count]) => count > 0)
      .map(([kind, count]) => ({ kind: kind as ApprovalDuplicateGroupKind, count }))
  };
}

function exceptionPriorityMeta(priority: ExceptionPriority) {
  return {
    priority,
    priorityRank: priority === 'HIGH' ? 1 : priority === 'MEDIUM' ? 2 : 3
  };
}

function exceptionKindMeta(kind: DashboardExceptionKind) {
  switch (kind) {
    case 'ATTENDANCE_PENDING':
      return {
        bucket: 'OPERATIONS_BLOCKER' as const,
        focusLabel: 'Open and submit attendance',
        actionLabel: 'Finish attendance and unlock the day',
        ownerLabel: 'HR / Shop Manager'
      };
    case 'SERVICE_BILLING_OVERDUE':
      return {
        bucket: 'REVENUE_AT_RISK' as const,
        focusLabel: 'Bill waiting service jobs',
        actionLabel: 'Bill the waiting jobs and close the cash loop',
        ownerLabel: 'Service Desk / Parts Billing'
      };
    case 'LOW_STOCK_RISK':
      return {
        bucket: 'SUPPLY_RISK' as const,
        focusLabel: 'Reorder critical stock',
        actionLabel: 'Raise purchase or transfer for the critical parts',
        ownerLabel: 'Inventory / Purchase'
      };
    case 'PURCHASE_RECEIVE_DELAY':
      return {
        bucket: 'SUPPLY_RISK' as const,
        focusLabel: 'Follow pending purchase receipts',
        actionLabel: 'Push the supplier and update the receive position',
        ownerLabel: 'Purchase / Vendor Follow-up'
      };
    case 'TRANSFER_DELAY':
      return {
        bucket: 'SUPPLY_RISK' as const,
        focusLabel: 'Clear delayed transfer movement',
        actionLabel: 'Dispatch or receive the delayed transfer now',
        ownerLabel: 'Stores / Dispatch'
      };
    case 'AHL_EXPOSURE':
      return {
        bucket: 'VENDOR_EXPOSURE' as const,
        focusLabel: 'Reconcile AHL open position',
        actionLabel: 'Match pending parts with payable exposure',
        ownerLabel: 'Purchase / Accounts'
      };
    case 'EMPLOYEE_DOCUMENT_RISK':
      return {
        bucket: 'OPERATIONS_BLOCKER' as const,
        focusLabel: 'Fix employee document compliance',
        actionLabel: 'Update required employee documents and expiry records',
        ownerLabel: 'HR / Admin'
      };
    default:
      return {
        bucket: 'OPERATIONS_BLOCKER' as const,
        focusLabel: 'Resolve exception',
        actionLabel: 'Open and resolve',
        ownerLabel: 'Management'
      };
  }
}

function formatExceptionAgeLabel(value?: Date | string | null) {
  if (!value) {
    return null;
  }

  const timestamp = dayjs(value);
  if (!timestamp.isValid()) {
    return null;
  }

  const minutes = Math.max(0, dayjs().diff(timestamp, 'minute'));
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  const mins = minutes % 60;

  if (days > 0) {
    return `Open ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `Open ${hours}h ${mins}m`;
  }
  return `Open ${mins}m`;
}

const EMPLOYEE_DOCUMENT_EXPIRY_SOON_DAYS = 30;

type DashboardEmployeeDocumentLike = {
  id: string;
  documentType: string;
  title: string;
  fileName: string;
  expiryDate: Date | null;
  createdAt: Date;
};

function buildEmployeeDocumentRequirementsForException(employee: {
  department: string;
  designation: string;
  compensationType: string;
}) {
  const designation = String(employee.designation || '').trim().toLowerCase();
  const department = String(employee.department || '').trim().toLowerCase();
  const requirements = [
    { documentType: 'CNIC_COPY', label: 'CNIC Copy' },
    { documentType: 'PHOTO_ID', label: 'Photo ID' }
  ];

  if (employee.compensationType === 'SALARY' || department.includes('office') || isManagerialDesignation(designation)) {
    requirements.push({ documentType: 'CONTRACT', label: 'Contract / Letter' });
  }

  if (
    department.includes('service') ||
    department.includes('warranty') ||
    designation.includes('technician') ||
    designation.includes('mechanic')
  ) {
    requirements.push({ documentType: 'CERTIFICATE', label: 'Certificate' });
  }

  if (
    isManagerialDesignation(designation) ||
    department.includes('hr') ||
    department.includes('accounts') ||
    department.includes('audit')
  ) {
    requirements.push({ documentType: 'CV', label: 'CV / Resume' });
  }

  return requirements.filter(
    (requirement, index, allRequirements) =>
      allRequirements.findIndex((entry) => entry.documentType === requirement.documentType) === index
  );
}

function getEmployeeDocumentExpiryStatus(expiryDate?: Date | string | null) {
  if (!expiryDate) {
    return null;
  }

  const expiry = dayjs(expiryDate);
  if (!expiry.isValid()) {
    return null;
  }
  if (expiry.endOf('day').isBefore(dayjs())) {
    return 'expired' as const;
  }
  if (expiry.diff(dayjs().startOf('day'), 'day') <= EMPLOYEE_DOCUMENT_EXPIRY_SOON_DAYS) {
    return 'expiring_soon' as const;
  }
  return 'ok' as const;
}

function buildEmployeeDocumentRiskSummary(employee: {
  cnicExpiryDate?: Date | null;
  department: string;
  designation: string;
  compensationType: string;
  documents: DashboardEmployeeDocumentLike[];
}) {
  const requirements = buildEmployeeDocumentRequirementsForException(employee);
  const items = requirements.map((requirement) => {
    const matchingDocument = employee.documents
      .filter((documentRecord) => documentRecord.documentType === requirement.documentType)
      .sort((left, right) => {
        const leftExpiry = left.expiryDate ? dayjs(left.expiryDate).valueOf() : 0;
        const rightExpiry = right.expiryDate ? dayjs(right.expiryDate).valueOf() : 0;
        return rightExpiry - leftExpiry || dayjs(right.createdAt).valueOf() - dayjs(left.createdAt).valueOf();
      })[0];

    const expiryDate =
      requirement.documentType === 'CNIC_COPY'
        ? employee.cnicExpiryDate ?? matchingDocument?.expiryDate ?? null
        : matchingDocument?.expiryDate ?? null;
    const expiryStatus = getEmployeeDocumentExpiryStatus(expiryDate);

    return {
      ...requirement,
      matchedDocument: matchingDocument,
      expiryDate,
      status: matchingDocument
        ? expiryStatus === 'expired'
          ? 'expired'
          : expiryStatus === 'expiring_soon'
            ? 'expiring_soon'
            : 'ok'
        : 'missing'
    };
  });

  const missingCount = items.filter((item) => item.status === 'missing').length;
  const expiredCount = items.filter((item) => item.status === 'expired').length;
  const expiringSoonCount = items.filter((item) => item.status === 'expiring_soon').length;
  const readyCount = items.filter((item) => item.status === 'ok').length;

  return {
    items,
    missingCount,
    expiredCount,
    expiringSoonCount,
    readyCount,
    status:
      expiredCount > 0
        ? 'expired'
        : missingCount > 0
          ? 'missing'
          : expiringSoonCount > 0
            ? 'expiring_soon'
            : 'ok'
  };
}

function exceptionSummary(items: DashboardExceptionItem[]) {
  const priorities = items.reduce(
    (acc, item) => {
      acc[item.priority.toLowerCase() as 'high' | 'medium' | 'low'] += 1;
      return acc;
    },
    { high: 0, medium: 0, low: 0 }
  );

  const byKind = items.reduce<Record<DashboardExceptionKind, number>>(
    (acc, item) => {
      acc[item.kind] += 1;
      return acc;
    },
    {
      ATTENDANCE_PENDING: 0,
      SERVICE_BILLING_OVERDUE: 0,
      LOW_STOCK_RISK: 0,
      PURCHASE_RECEIVE_DELAY: 0,
      TRANSFER_DELAY: 0,
      EMPLOYEE_DOCUMENT_RISK: 0,
      AHL_EXPOSURE: 0
    }
  );

  const buckets = items.reduce<Record<DashboardExceptionBucket, number>>(
    (acc, item) => {
      acc[item.bucket] += 1;
      return acc;
    },
    {
      OPERATIONS_BLOCKER: 0,
      REVENUE_AT_RISK: 0,
      SUPPLY_RISK: 0,
      VENDOR_EXPOSURE: 0
    }
  );

  const focusMap = items.reduce<
    Map<
      DashboardExceptionKind,
      {
        kind: DashboardExceptionKind;
        label: string;
        count: number;
        priority: ExceptionPriority;
        priorityRank: number;
        bucket: DashboardExceptionBucket;
        actionLabel: string;
        ownerLabel: string;
        openRoute: string;
      }
    >
  >((map, item) => {
    const existing = map.get(item.kind);
    if (existing) {
      existing.count += 1;
      if (item.priorityRank < existing.priorityRank) {
        existing.priority = item.priority;
        existing.priorityRank = item.priorityRank;
      }
      return map;
    }

    const meta = exceptionKindMeta(item.kind);
    map.set(item.kind, {
      kind: item.kind,
      label: meta.focusLabel,
      count: 1,
      priority: item.priority,
      priorityRank: item.priorityRank,
      bucket: item.bucket,
      actionLabel: item.actionLabel,
      ownerLabel: item.ownerLabel,
      openRoute: item.openRoute
    });
    return map;
  }, new Map());

  return {
    total: items.length,
    priorities,
    buckets,
    kinds: Object.entries(byKind)
      .filter(([, count]) => count > 0)
      .map(([kind, count]) => ({ kind: kind as DashboardExceptionKind, count })),
    focus: Array.from(focusMap.values())
      .sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.count !== second.count) {
          return second.count - first.count;
        }
        return first.label.localeCompare(second.label);
      })
      .slice(0, 3)
  };
}

async function getExceptionOwnerCandidates(shopId: string, kind: DashboardExceptionKind) {
  const candidateUsers = await prisma.user.findMany({
    where: {
      status: 'ACTIVE',
      OR: [
        { userShops: { some: { shopId } } },
        { userRoles: { some: { role: { name: 'System Admin' } } } }
      ]
    },
    include: {
      userRoles: {
        include: {
          role: {
            include: {
              rolePermissions: {
                include: {
                  permission: true
                }
              }
            }
          }
        }
      },
      userShops: { include: { shop: true } },
      roleProfile: true,
      employeeProfile: {
        select: {
          id: true,
          employeeNo: true,
          designation: true,
          shopId: true,
          fullName: true
        }
      }
    },
    orderBy: [{ fullName: 'asc' }]
  });

  const allowedModules = new Set(exceptionModuleCandidates(kind));

  return candidateUsers
    .map((user) => {
      const roles = user.userRoles.map((userRole) => userRole.role.name);
      const permissions = Array.from(
        new Set(
          user.userRoles.flatMap((userRole) =>
            userRole.role.rolePermissions.map((entry) => entry.permission.key)
          )
        )
      );
      const effectiveModuleAccess = resolveEffectiveModuleAccess({
        roles,
        permissions,
        roleProfileAccess: user.roleProfile?.moduleAccess,
        customAccess: user.moduleAccessCustom,
        employeeDesignation: user.employeeProfile?.designation
      });

      return {
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        employeeNo: user.employeeProfile?.employeeNo ?? null,
        designation: user.employeeProfile?.designation ?? null,
        isSystemAdmin: roles.includes('System Admin'),
        effectiveModuleAccess
      };
    })
    .filter((user) => user.isSystemAdmin || user.effectiveModuleAccess.some((moduleKey) => allowedModules.has(moduleKey as never)))
    .map((user) => ({
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      employeeNo: user.employeeNo,
      designation: user.designation
    }));
}

function applyExceptionWorkflowState(
  items: Array<
    Omit<DashboardExceptionItem, 'workflowStatus' | 'assignedTo' | 'snoozedUntil' | 'resolvedAt' | 'workflowNote'>
  >,
  workflows: Array<{
    exceptionKey: string;
    status: DashboardExceptionWorkflowStatus;
    assignedTo?: { id: string; username: string; fullName: string } | null;
    assignedNote?: string | null;
    snoozedUntil?: Date | null;
    snoozeReason?: string | null;
    resolvedAt?: Date | null;
    resolutionNote?: string | null;
  }>
) {
  const now = dayjs();
  const workflowByKey = new Map(workflows.map((workflow) => [workflow.exceptionKey, workflow]));

  const enriched = items.map((item) => {
    const workflow = workflowByKey.get(item.id);
    const isActiveSnooze =
      workflow?.status === DashboardExceptionWorkflowStatus.SNOOZED &&
      Boolean(workflow.snoozedUntil) &&
      dayjs(workflow.snoozedUntil).isAfter(now);

    const workflowStatus: DashboardExceptionItem['workflowStatus'] =
      workflow?.status === DashboardExceptionWorkflowStatus.RESOLVED
        ? 'RESOLVED'
        : isActiveSnooze
          ? 'SNOOZED'
          : 'OPEN';

    return {
      ...item,
      workflowStatus,
      assignedTo: serializeExceptionAssignee(workflow?.assignedTo),
      snoozedUntil: workflowStatus === 'SNOOZED' ? workflow?.snoozedUntil ?? null : null,
      resolvedAt: workflowStatus === 'RESOLVED' ? workflow?.resolvedAt ?? null : null,
      workflowNote:
        workflowStatus === 'RESOLVED'
          ? workflow?.resolutionNote ?? null
          : workflowStatus === 'SNOOZED'
            ? workflow?.snoozeReason ?? null
            : workflow?.assignedNote ?? null
    };
  });

  return {
    openItems: enriched.filter((item) => item.workflowStatus === 'OPEN'),
    snoozedItems: enriched.filter((item) => item.workflowStatus === 'SNOOZED'),
    resolvedItems: enriched.filter((item) => item.workflowStatus === 'RESOLVED')
  };
}

function applyReminderWorkflowState(
  items: Array<Omit<DashboardReminderItem, 'workflowStatus' | 'snoozedUntil' | 'dismissalNote'>>,
  workflows: Array<{
    notificationKey: string;
    status: DashboardReminderWorkflowStatus;
    snoozedUntil?: Date | null;
    snoozeReason?: string | null;
    dismissalNote?: string | null;
  }>
) {
  const now = dayjs();
  const workflowByKey = new Map(workflows.map((workflow) => [workflow.notificationKey, workflow]));

  const enriched = items.map((item) => {
    const workflow = workflowByKey.get(item.id);
    const isActiveSnooze =
      workflow?.status === DashboardReminderWorkflowStatus.SNOOZED &&
      Boolean(workflow.snoozedUntil) &&
      dayjs(workflow.snoozedUntil).isAfter(now);

    const workflowStatus: DashboardReminderWorkflowStatus =
      workflow?.status === DashboardReminderWorkflowStatus.DISMISSED
        ? DashboardReminderWorkflowStatus.DISMISSED
        : isActiveSnooze
          ? DashboardReminderWorkflowStatus.SNOOZED
          : DashboardReminderWorkflowStatus.OPEN;

    return {
      ...item,
      workflowStatus,
      snoozedUntil: workflowStatus === DashboardReminderWorkflowStatus.SNOOZED ? workflow?.snoozedUntil ?? null : null,
      dismissalNote: workflowStatus === DashboardReminderWorkflowStatus.DISMISSED ? workflow?.dismissalNote ?? null : null
    };
  });

  return {
    openItems: enriched.filter((item) => item.workflowStatus === DashboardReminderWorkflowStatus.OPEN),
    snoozedItems: enriched.filter((item) => item.workflowStatus === DashboardReminderWorkflowStatus.SNOOZED),
    dismissedItems: enriched.filter((item) => item.workflowStatus === DashboardReminderWorkflowStatus.DISMISSED)
  };
}

function reminderSummary(items: DashboardReminderItem[]) {
  const priorities = items.reduce(
    (acc, item) => {
      acc[item.priority.toLowerCase() as 'high' | 'medium' | 'low'] += 1;
      return acc;
    },
    { high: 0, medium: 0, low: 0 }
  );

  const kinds = items.reduce<Record<DashboardReminderKind, number>>(
    (acc, item) => {
      acc[item.kind] += 1;
      return acc;
    },
    {
      ATTENDANCE_SUBMISSION: 0,
      EMPLOYEE_DOCUMENTS: 0,
      CUSTOMER_RETENTION: 0,
      OVERDUE_APPROVALS: 0,
      LOW_STOCK_URGENCY: 0,
      REORDER_LEVEL_SETUP: 0,
      PURCHASE_RECEIPT_DELAY: 0
    }
  );

  return {
    total: items.length,
    priorities,
    kinds: Object.entries(kinds)
      .filter(([, count]) => count > 0)
      .map(([kind, count]) => ({ kind: kind as DashboardReminderKind, count }))
  };
}

async function loadDashboardApprovals(user: DashboardRouteUser | undefined, limit: number) {
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const accessibleShopIds = user?.shopIds ?? [];
  const isWarrantyManagerReviewer = isWarrantyManagerDesignation(user?.employeeProfile?.designation);

  const canReviewDailyClosing = hasApprovalAccess(user?.approvalAccess, 'daily-closing');
  const canReviewStockAdjustments = hasApprovalAccess(user?.approvalAccess, 'stock-adjustment');
  const canReviewBulkInventoryImports = hasApprovalAccess(user?.approvalAccess, 'bulk-inventory-import');
  const canReviewPackageChanges = isSystemAdmin || isManagerialDesignation(user?.employeeProfile?.designation);
  const canReviewLeaveApplications =
    isSystemAdmin ||
    hasPermission(user, PERMISSIONS.HR_MANAGE) ||
    isManagerialDesignation(user?.employeeProfile?.designation);
  const canReviewAssignedHrRequests = isSystemAdmin || Boolean(user?.employeeProfile?.id);
  const canReviewPurchaseCancellations = hasApprovalAccess(user?.approvalAccess, 'purchase-cancellation');
  const canReviewPurchaseReturns = hasApprovalAccess(user?.approvalAccess, 'purchase-return');
  const canReviewShowroomPurchases = hasApprovalAccess(user?.approvalAccess, 'showroom-purchase');
  const canReviewVoucherCancellations = hasApprovalAccess(user?.approvalAccess, 'voucher-cancellation');
  const canReviewCreditSaleVoids = hasApprovalAccess(user?.approvalAccess, 'credit-sale-void');
  const canReviewTransfers = hasApprovalAccess(user?.approvalAccess, 'transfer-request');
  const canReviewSaleReturns = hasApprovalAccess(user?.approvalAccess, 'sale-return');
  const canReviewCustomerDeletes = hasApprovalAccess(user?.approvalAccess, 'customer-delete');
  const canReviewProductDeletes = hasApprovalAccess(user?.approvalAccess, 'product-delete');
  const canReviewWarrantyClaims =
    hasPermission(user, PERMISSIONS.WARRANTY_MANAGE) &&
    (isSystemAdmin || isWarrantyManagerReviewer);
  const canReviewAhl = canReviewWarrantyClaims;
  const canViewApprovalsInbox =
    canReviewDailyClosing ||
    canReviewStockAdjustments ||
    canReviewBulkInventoryImports ||
    canReviewPackageChanges ||
    canReviewLeaveApplications ||
    canReviewAssignedHrRequests ||
    canReviewPurchaseCancellations ||
    canReviewPurchaseReturns ||
    canReviewShowroomPurchases ||
    canReviewVoucherCancellations ||
    canReviewCreditSaleVoids ||
    canReviewTransfers ||
    canReviewSaleReturns ||
    canReviewCustomerDeletes ||
    canReviewProductDeletes ||
    canReviewWarrantyClaims ||
    canReviewAhl;

  if (!canViewApprovalsInbox) {
    return { canViewApprovalsInbox, items: [] as DashboardApprovalItem[] };
  }

  const warrantyManagerShopIds =
    canReviewWarrantyClaims || canReviewAhl
      ? await getShopsWithActiveWarrantyManagers(accessibleShopIds)
      : new Set<string>();
  const warrantyReviewShopIds = canReviewWarrantyClaims
    ? isSystemAdmin
      ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
      : accessibleShopIds
    : [];
  const ahlReviewShopIds = canReviewAhl
    ? isSystemAdmin
      ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
      : accessibleShopIds
    : [];

  const [
    closings,
    stockAdjustmentRequests,
    bulkImportRequests,
    packageChangeRequests,
    leaveApplications,
    genericApprovalRequests,
    purchaseCancellationRequests,
    purchaseReturnRequests,
    voucherCancellationRequests,
    creditSaleVoidRequests,
    transfers,
    saleReturns,
    customerDeletes,
    productDeletes,
    warrantyClaims,
    ahlClaims
  ] = await Promise.all([
    canReviewDailyClosing
      ? prisma.dailyClosing.findMany({
          where: {
            approvalStatus: DailyClosingApprovalStatus.PENDING,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            createdBy: { select: { username: true, fullName: true } }
          },
          orderBy: [{ createdAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewStockAdjustments
      ? prisma.stockAdjustmentRequest.findMany({
          where: { status: StockAdjustmentRequestStatus.REQUESTED },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            part: { select: { id: true, code: true, name: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewBulkInventoryImports
      ? prisma.inventoryBulkImportRequest.findMany({
          where: { status: InventoryBulkImportRequestStatus.REQUESTED },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewPackageChanges
      ? prisma.partPackageChangeRequest.findMany({
          where: {
            status: PartPackageChangeRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            package: { select: { id: true, code: true, name: true, isActive: true, isArchived: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewLeaveApplications
      ? prisma.leaveApplication.findMany({
          where: {
            status: LeaveApplicationStatus.PENDING,
            ...(isSystemAdmin ? {} : { employee: { shopId: { in: accessibleShopIds } } })
          },
          include: {
            employee: {
              select: {
                id: true,
                shopId: true,
                userId: true,
                employeeNo: true,
                fullName: true,
                designation: true,
                shop: { select: { id: true, code: true, name: true } }
              }
            },
            requestedBy: { select: { id: true, username: true, fullName: true } }
          },
          orderBy: [{ leaveDate: 'asc' }, { createdAt: 'asc' }],
          take: limit * 2
        })
      : Promise.resolve([]),
    canReviewAssignedHrRequests || canReviewShowroomPurchases
      ? prisma.approvalRequest.findMany({
          where: {
            status: ApprovalRequestStatus.PENDING,
            ...(isSystemAdmin
              ? {}
              : {
                  shopId: { in: accessibleShopIds },
                  OR: [
                    ...(user?.employeeProfile?.id ? [{ assignedToEmpId: user.employeeProfile.id }] : []),
                    ...(canReviewShowroomPurchases ? [{ requestType: ApprovalRequestType.SHOWROOM_PURCHASE }] : [])
                  ]
                })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedByUser: { select: { id: true, username: true, fullName: true } },
            requestedByEmp: { select: { id: true, employeeNo: true, fullName: true } }
          },
          orderBy: [{ createdAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewPurchaseCancellations
      ? prisma.purchaseCancellationRequest.findMany({
          where: { status: PurchaseCancellationRequestStatus.REQUESTED },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewPurchaseReturns
      ? prisma.purchaseReturnRequest.findMany({
          where: { status: PurchaseReturnRequestStatus.REQUESTED },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            items: { include: { part: { select: { id: true, code: true, name: true } } } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewVoucherCancellations
      ? prisma.voucherCancellationRequest.findMany({
          where: {
            status: VoucherCancellationStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewCreditSaleVoids
      ? prisma.creditSaleVoidRequest.findMany({
          where: {
            status: CreditSaleVoidRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewTransfers
      ? prisma.interShopRequest.findMany({
          where: {
            status: InterShopRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { toShopId: { in: accessibleShopIds } })
          },
          include: {
            fromShop: { select: { id: true, code: true, name: true } },
            toShop: { select: { id: true, code: true, name: true } },
            createdBy: { select: { username: true, fullName: true } },
            items: { include: { part: { select: { id: true, code: true, name: true } } } }
          },
          orderBy: [{ requestDate: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewSaleReturns
      ? prisma.saleReturnRequest.findMany({
          where: {
            status: SaleReturnRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            sale: {
              select: {
                invoiceNo: true,
                customer: { select: { businessName: true, fullName: true } }
              }
            },
            items: { select: { quantityRequested: true } }
          },
          orderBy: [{ requestedAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewCustomerDeletes
      ? prisma.deleteRequest.findMany({
          where: {
            entityType: DeleteRequestEntityType.CUSTOMER,
            status: DeleteRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            customer: { select: { id: true, code: true, businessName: true, fullName: true } }
          },
          orderBy: [{ createdAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewProductDeletes
      ? prisma.deleteRequest.findMany({
          where: {
            entityType: DeleteRequestEntityType.PART,
            status: DeleteRequestStatus.REQUESTED,
            ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
          },
          include: {
            shop: { select: { id: true, code: true, name: true } },
            requestedBy: { select: { username: true, fullName: true } },
            part: { select: { id: true, code: true, name: true } }
          },
          orderBy: [{ createdAt: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewWarrantyClaims
      ? prisma.warrantyClaim.findMany({
          where: {
            status: WarrantyClaimStatus.SUBMITTED,
            warranty: { shopId: { in: warrantyReviewShopIds } }
          },
          include: {
            createdBy: { select: { username: true, fullName: true } },
            warranty: {
              select: {
                shop: { select: { id: true, code: true, name: true } },
                customer: { select: { businessName: true, fullName: true } },
                part: { select: { code: true, name: true } }
              }
            }
          },
          orderBy: [{ claimDate: 'asc' }],
          take: limit
        })
      : Promise.resolve([]),
    canReviewAhl
      ? prisma.warrantyClaim.findMany({
          where: {
            status: { in: [WarrantyClaimStatus.AHL_SUBMITTED, WarrantyClaimStatus.AHL_PARTIAL] },
            warranty: { shopId: { in: ahlReviewShopIds } }
          },
          include: {
            ahlSubmission: { select: { id: true, ahlNo: true } },
            createdBy: { select: { username: true, fullName: true } },
            warranty: {
              select: {
                shop: { select: { id: true, code: true, name: true } },
                customer: { select: { businessName: true, fullName: true } },
                part: { select: { code: true, name: true } }
              }
            }
          },
          orderBy: [{ claimDate: 'asc' }],
          take: limit
        })
      : Promise.resolve([])
  ]);

  const normalizedReviewerDesignation = String(user?.employeeProfile?.designation ?? '').trim().toLowerCase();
  const userEmployeeId = user?.employeeProfile?.id ?? null;
  const shopReviewMeta = {
    reviewScope: 'SHOP' as const,
    ownedByCurrentUser: false,
    reviewScopeLabel: null
  };
  const warrantyReviewMeta = {
    reviewScope: 'SHOP' as const,
    ownedByCurrentUser: !isSystemAdmin && isWarrantyManagerReviewer,
    reviewScopeLabel: !isSystemAdmin && isWarrantyManagerReviewer ? 'WARRANTY MANAGER' : null
  };
  const reviewableLeaveApplications = leaveApplications.filter((application) => {
    if (isSystemAdmin || hasPermission(user, PERMISSIONS.HR_MANAGE)) {
      return true;
    }

    if (user?.id && (user.id === application.requestedBy?.id || user.id === application.employee.userId)) {
      return false;
    }

    if (application.approverLane === 'SERVICE_MANAGER') {
      return normalizedReviewerDesignation === 'service manager';
    }

    if (application.approverLane === 'PARTS_MANAGER') {
      return normalizedReviewerDesignation === 'parts manager';
    }

    return isManagerialDesignation(user?.employeeProfile?.designation);
  });

  const items: DashboardApprovalItem[] = applyApprovalEscalation([
    ...closings.map((closing) => {
      const meta = priorityMeta('DAILY_CLOSING');
      const pettyCashBalance =
        Number(closing.closingAmount ?? 0) -
        Number(closing.transferToMMM ?? 0) -
        Number(closing.transferToMHM ?? 0) -
        Number(closing.transferToCashAdmin ?? 0);
      return {
        id: closing.id,
        kind: 'DAILY_CLOSING' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: closing.shop.id,
        shopCode: closing.shop.code,
        shopName: closing.shop.name,
        requestedAt: closing.createdAt,
        requestedByName: closing.createdBy?.fullName ?? closing.createdBy?.username ?? null,
        title: `Daily Closing | ${closing.shop.code} | ${dayjs(closing.closingDate).format('DD MMM YYYY')}`,
        subtitle: `Closing ${Number(closing.closingAmount ?? 0).toFixed(2)} | MMM ${Number(closing.transferToMMM ?? 0).toFixed(2)} | MHM ${Number(closing.transferToMHM ?? 0).toFixed(2)} | Cash Admin ${Number(closing.transferToCashAdmin ?? 0).toFixed(2)} | Petty Cash ${pettyCashBalance.toFixed(2)}`,
        amount: Number(closing.closingAmount ?? 0),
        openRoute: '/finance',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...stockAdjustmentRequests.map((request) => {
      const meta = priorityMeta('STOCK_ADJUSTMENT');
      return {
        id: request.id,
        kind: 'STOCK_ADJUSTMENT' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Stock Adjustment | ${request.requestNo}`,
        subtitle: `${request.part.code} - ${request.part.name} | ${request.adjustmentType} ${request.quantity}${request.notes ? ` | ${request.notes}` : ''}`,
        amount: Number(request.quantity ?? 0),
        openRoute: '/inventory',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...bulkImportRequests.map((request) => {
      const meta = priorityMeta('BULK_INVENTORY_IMPORT');
      return {
        id: request.id,
        kind: 'BULK_INVENTORY_IMPORT' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Bulk Inventory Import | ${request.requestNo}`,
        subtitle: `Rows ${request.processedRows} | Parts ${request.requestedPartUpdates} | Stock ${request.requestedStockUpdates} | Unchanged ${request.unchangedRows}`,
        amount: Number(request.requestedStockUpdates ?? 0),
        openRoute: '/inventory',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...packageChangeRequests.map((request) => {
      const meta = priorityMeta('PACKAGE_CHANGE');
      return {
        id: request.id,
        kind: 'PACKAGE_CHANGE' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Package ${request.actionType} | ${request.packageCode}`,
        subtitle: `${request.packageName}${request.reason ? ` | ${request.reason}` : ''}`,
        amount: null,
        openRoute: '/inventory',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...reviewableLeaveApplications.map((application) => {
      const meta = priorityMeta('LEAVE_APPLICATION');
      const shortLeaveSuffix =
        application.leaveType === 'SHORT_LEAVE' ? ` | ${Number(application.shortLeaveHours ?? 0)} hrs` : '';
      return {
        id: application.id,
        kind: 'LEAVE_APPLICATION' as const,
        ...meta,
        ...reviewLaneMeta(application.approverLane, normalizedReviewerDesignation, isSystemAdmin),
        shopId: application.employee.shop.id,
        shopCode: application.employee.shop.code,
        shopName: application.employee.shop.name,
        requestedAt: application.createdAt,
        requestedByName: application.requestedBy?.fullName ?? application.requestedBy?.username ?? null,
        title: `Leave ${application.leaveType} | ${application.employee.employeeNo}`,
        subtitle: `${application.employee.fullName} | ${dayjs(application.leaveDate).format('DD MMM YYYY')} | ${application.reason}${shortLeaveSuffix}`,
        amount: null,
        openRoute: '/hr',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...genericApprovalRequests.map((request) => {
      const isShowroomPurchase = request.requestType === ApprovalRequestType.SHOWROOM_PURCHASE;
      const approvalKind: ApprovalKind = isShowroomPurchase ? 'SHOWROOM_PURCHASE' : 'HR_APPROVAL_REQUEST';
      const meta = priorityMeta(approvalKind);
      const payloadPreview =
        request.payload && typeof request.payload === 'object'
          ? Object.entries(request.payload as Record<string, unknown>)
              .slice(0, 3)
              .map(([key, value]) => `${key}: ${value}`)
              .join(', ')
          : null;
      return {
        id: request.id,
        kind: approvalKind,
        ...meta,
        reviewScope: isShowroomPurchase ? ('SHOP' as const) : ('DIRECT' as const),
        ownedByCurrentUser: !isShowroomPurchase && Boolean(userEmployeeId && request.assignedToEmpId === userEmployeeId),
        reviewScopeLabel: isShowroomPurchase ? '3S SHOP' : request.assignedToEmpId ? 'DIRECT ASSIGNMENT' : null,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.createdAt,
        requestedByName:
          request.requestedByEmp?.fullName ??
          request.requestedByUser?.fullName ??
          request.requestedByUser?.username ??
          null,
        title: isShowroomPurchase ? `3S Purchase Approval | ${request.requestNo}` : `Approval ${request.requestType} | ${request.requestNo}`,
        subtitle: [request.reason, payloadPreview].filter(Boolean).join(' | ') || 'Approval request pending review',
        amount: null,
        openRoute: isShowroomPurchase
          ? '/showroom'
          : request.requestType === ApprovalRequestType.COST_PRICE_UPDATE
            ? '/purchases'
            : '/hr',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...purchaseCancellationRequests.map((request) => {
      const meta = priorityMeta('PURCHASE_CANCELLATION');
      return {
        id: request.id,
        kind: 'PURCHASE_CANCELLATION' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Purchase Cancel | ${request.orderNo}`,
        subtitle: `${request.summary || 'Purchase order cancellation'} | Reason: ${request.reason}`,
        amount: Number(request.totalAmount ?? 0),
        openRoute: '/purchases',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 5
      };
    }),
    ...purchaseReturnRequests.map((request) => {
      const meta = priorityMeta('PURCHASE_RETURN');
      const requestedQty = request.items.reduce((sum, item) => sum + Number(item.requestedQty ?? 0), 0);
      return {
        id: request.id,
        kind: 'PURCHASE_RETURN' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Purchase Return | ${request.orderNo}`,
        subtitle: `${request.summary || 'Supplier return request'} | Qty ${requestedQty} | Reason: ${request.reason}`,
        amount: Number(request.requestAmount ?? 0),
        openRoute: '/purchases',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 5
      };
    }),
    ...voucherCancellationRequests.map((request) => {
      const meta = priorityMeta('VOUCHER_CANCELLATION');
      return {
        id: request.id,
        kind: 'VOUCHER_CANCELLATION' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Voucher Cancel | ${request.voucherNo}`,
        subtitle: `${request.summary || request.reason} | Reason: ${request.reason}`,
        amount: Number(request.amount ?? 0),
        openRoute: '/finance',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 5
      };
    }),
    ...creditSaleVoidRequests.map((request) => {
      const meta = priorityMeta('CREDIT_SALE_VOID');
      return {
        id: request.id,
        kind: 'CREDIT_SALE_VOID' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Credit Sale Void | ${request.invoiceNo}`,
        subtitle: `${request.summary || 'Manual credit sale invoice'} | B# ${request.manualBookNo ?? '-'} / P# ${request.manualPageNo ?? '-'} | Reason: ${request.reason}`,
        amount: Number(request.netTotal ?? 0),
        openRoute: '/sales',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 5
      };
    }),
    ...transfers.map((request) => {
      const meta = priorityMeta('TRANSFER_REQUEST');
      return {
        id: request.id,
        kind: 'TRANSFER_REQUEST' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.toShop.id,
        shopCode: request.toShop.code,
        shopName: request.toShop.name,
        requestedAt: request.requestDate,
        requestedByName: request.createdBy?.fullName ?? request.createdBy?.username ?? null,
        title: `Transfer ${request.requestNo}`,
        subtitle: `${request.fromShop.code} -> ${request.toShop.code} | ${request.items.length} items waiting for supplier review`,
        amount: request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0),
        openRoute: '/transfers',
        notePolicy: 'OPTIONAL' as const,
        noteMinLength: 0,
        context: {
          transferItems: request.items.map((item) => ({
            partId: item.partId,
            partCode: item.part.code,
            quantityRequested: item.quantityRequested
          }))
        }
      };
    }),
    ...saleReturns.map((request) => {
      const meta = priorityMeta('SALE_RETURN');
      const customerName =
        request.sale.customer?.businessName?.trim() || request.sale.customer?.fullName?.trim() || 'Walk-in Customer';
      const totalQty = request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0);
      return {
        id: request.id,
        kind: 'SALE_RETURN' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.requestedAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Return ${request.requestNo} | ${request.sale.invoiceNo}`,
        subtitle: `${customerName} | ${totalQty} qty across ${request.items.length} line(s)`,
        amount: totalQty,
        openRoute: '/sales',
        notePolicy: 'REJECT_REQUIRED' as const,
        noteMinLength: 5
      };
    }),
    ...customerDeletes.map((request) => {
      const meta = priorityMeta('CUSTOMER_DELETE');
      const customerName = request.customer?.businessName?.trim() || request.customer?.fullName?.trim() || 'Customer record';
      return {
        id: request.id,
        kind: 'CUSTOMER_DELETE' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.createdAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Customer Delete | ${customerName}`,
        subtitle: request.reason,
        openRoute: '/customers',
        notePolicy: 'OPTIONAL' as const,
        noteMinLength: 0
      };
    }),
    ...productDeletes.map((request) => {
      const meta = priorityMeta('PRODUCT_DELETE');
      return {
        id: request.id,
        kind: 'PRODUCT_DELETE' as const,
        ...meta,
        ...shopReviewMeta,
        shopId: request.shop.id,
        shopCode: request.shop.code,
        shopName: request.shop.name,
        requestedAt: request.createdAt,
        requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
        title: `Product Delete | ${request.part?.code ?? 'Product'}`,
        subtitle: request.part?.name ? `${request.part.name} | ${request.reason}` : request.reason,
        openRoute: '/inventory',
        notePolicy: 'OPTIONAL' as const,
        noteMinLength: 0
      };
    }),
    ...warrantyClaims.map((claim) => {
      const meta = priorityMeta('WARRANTY_CLAIM');
      const customerName =
        claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
      const partLabel = claim.warranty.part?.code
        ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
        : 'Warranty item';
      return {
        id: claim.id,
        kind: 'WARRANTY_CLAIM' as const,
        ...meta,
        ...warrantyReviewMeta,
        shopId: claim.warranty.shop.id,
        shopCode: claim.warranty.shop.code,
        shopName: claim.warranty.shop.name,
        requestedAt: claim.claimDate,
        requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
        title: `Warranty Claim ${claim.claimNo}`,
        subtitle: `${customerName} | ${partLabel} | Qty ${claim.quantityClaimed}`,
        amount: Number(claim.quantityClaimed ?? 0),
        openRoute: '/warranty',
        notePolicy: 'ALWAYS_REQUIRED' as const,
        noteMinLength: 3
      };
    }),
    ...ahlClaims.map((claim) => {
      const meta = priorityMeta('AHL_REVIEW');
      const customerName =
        claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
      const partLabel = claim.warranty.part?.code
        ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
        : 'Warranty item';
      return {
        id: claim.id,
        kind: 'AHL_REVIEW' as const,
        ...meta,
        ...warrantyReviewMeta,
        shopId: claim.warranty.shop.id,
        shopCode: claim.warranty.shop.code,
        shopName: claim.warranty.shop.name,
        requestedAt: claim.claimDate,
        requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
        title: `AHL Review ${claim.claimNo} | ${claim.ahlSubmission?.ahlNo ?? '-'}`,
        subtitle: `${customerName} | ${partLabel} | Claimed ${claim.quantityClaimed}`,
        amount: Number(claim.quantityClaimed ?? 0),
        openRoute: '/warranty',
        notePolicy: 'ALWAYS_REQUIRED' as const,
        noteMinLength: 3,
        context: {
          ahlSubmissionId: claim.ahlSubmissionId ?? undefined,
          quantityClaimed: Number(claim.quantityClaimed ?? 0)
        }
      };
    })
  ])
    .sort((first, second) => {
      if (first.priorityRank !== second.priorityRank) {
        return first.priorityRank - second.priorityRank;
      }
      if (first.escalationRank !== second.escalationRank) {
        return first.escalationRank - second.escalationRank;
      }
      return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
    })
    .slice(0, limit);

  return { canViewApprovalsInbox, items };
}

async function loadDashboardReminderFeed(user: DashboardRouteUser | undefined, limit: number) {
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const accessibleShopIds = user?.shopIds ?? [];
  const canReviewEmployeeDocuments = hasPermission(user, PERMISSIONS.HR_MANAGE);
  const canReviewCustomers = hasPermission(user, PERMISSIONS.CUSTOMERS_MANAGE);
  const canReviewStock = hasPermission(user, PERMISSIONS.INVENTORY_MANAGE) || hasPermission(user, PERMISSIONS.PURCHASE_MANAGE);
  const canReviewPurchases = hasPermission(user, PERMISSIONS.PURCHASE_MANAGE) || hasPermission(user, PERMISSIONS.ACCOUNTS_MANAGE);
  const canReviewAttendance =
    isSystemAdmin || hasPermission(user, PERMISSIONS.HR_MANAGE) || isManagerialDesignation(user?.employeeProfile?.designation);
  const canReviewComplaintDesk =
    isSystemAdmin || user?.roles.includes('Shop Manager') === true || isManagerialDesignation(user?.employeeProfile?.designation);

  const reminderSourceShopIds = accessibleShopIds;
  if (!reminderSourceShopIds.length) {
    return {
      generatedAt: new Date(),
      summary: {
        total: 0,
        priorities: { high: 0, medium: 0, low: 0 },
        states: {
          OPEN: 0,
          SNOOZED: 0,
          DISMISSED: 0
        },
        kinds: []
      },
      items: [] as DashboardReminderItem[],
      snoozedItems: [] as DashboardReminderItem[],
      dismissedItems: [] as DashboardReminderItem[]
    };
  }

  await prisma.dashboardReminderWorkflow.updateMany({
    where: {
      userId: user?.id ?? '__none__',
      status: DashboardReminderWorkflowStatus.SNOOZED,
      snoozedUntil: { lte: new Date() }
    },
    data: {
      status: DashboardReminderWorkflowStatus.OPEN,
      snoozedUntil: null,
      snoozedAt: null,
      snoozeReason: null
    }
  });

  const today = dayjs().startOf('day').toDate();
  const shops = await prisma.shop.findMany({
    where: { id: { in: reminderSourceShopIds } },
    select: { id: true, code: true, name: true },
    orderBy: [{ code: 'asc' }]
  });

  const [approvalFeed, lowStockRows, purchaseOrders, employeeDocumentRiskEmployees, customerRetentionByShop] = await Promise.all([
    loadDashboardApprovals(user, 240),
    canReviewStock
      ? prisma.inventoryStock.findMany({
          where: {
            shopId: { in: reminderSourceShopIds }
          },
          select: {
            updatedAt: true,
            quantity: true,
            reserved: true,
            shopId: true,
            shop: { select: { id: true, code: true, name: true } },
            part: {
              select: {
                id: true,
                code: true,
                reorderLevel: true,
                isArchived: true
              }
            }
          },
          orderBy: [{ updatedAt: 'asc' }],
          take: Math.max(limit * 10, 80)
        })
      : Promise.resolve([]),
    canReviewPurchases
      ? prisma.purchaseOrder.findMany({
          where: {
            shopId: { in: reminderSourceShopIds },
            status: { in: [PurchaseOrderStatus.SUBMITTED, PurchaseOrderStatus.PARTIALLY_RECEIVED] },
            submittedAt: { not: null }
          },
          select: {
            id: true,
            orderNo: true,
            submittedAt: true,
            shop: { select: { id: true, code: true, name: true } },
            supplier: { select: { code: true, name: true } },
            items: { select: { quantity: true, receivedQty: true } }
          },
          orderBy: [{ submittedAt: 'asc' }],
          take: Math.max(limit * 8, 60)
        })
      : Promise.resolve([]),
    canReviewEmployeeDocuments
      ? prisma.employee.findMany({
          where: {
            shopId: { in: reminderSourceShopIds },
            isActive: true
          },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            department: true,
            designation: true,
            compensationType: true,
            cnicExpiryDate: true,
            shop: { select: { id: true, code: true, name: true } },
            documents: {
              select: {
                documentType: true,
                title: true,
                fileName: true,
                expiryDate: true,
                createdAt: true
              }
            }
          },
          orderBy: [{ fullName: 'asc' }]
        })
      : Promise.resolve([]),
    canReviewCustomers
      ? Promise.all(
          shops.map(async (shop) => ({
            shopId: shop.id,
            shopCode: shop.code,
            shopName: shop.name,
            retention: await loadCustomerRetentionDesk(prisma, {
              shopId: shop.id,
              limit: 40
            })
          }))
        )
      : Promise.resolve([])
  ]);

  const reminderItems: Array<Omit<DashboardReminderItem, 'workflowStatus' | 'snoozedUntil' | 'dismissalNote'>> = [];

  if (canReviewAttendance) {
    for (const shop of shops) {
      const control = await getAttendanceDayControl(prisma, shop.id, today);
      const gate = buildAttendanceDayGate({ shop, attendanceDate: today, control });
      if (gate.readyForOperations) {
        continue;
      }
      reminderItems.push({
        id: `reminder:attendance:${shop.id}:${dayjs(today).format('YYYY-MM-DD')}`,
        kind: DashboardReminderKind.ATTENDANCE_SUBMISSION,
        ...exceptionPriorityMeta('HIGH'),
        title: `Attendance still needs submission | ${shop.code}`,
        subtitle: gate.blockingMessage,
        shopId: shop.id,
        shopCode: shop.code,
        shopName: shop.name,
        ageLabel: gate.openedAt ? formatExceptionAgeLabel(gate.openedAt) : null,
        metricLabel: gate.submissionDeadlineLabel ? `Submit by ${gate.submissionDeadlineLabel}` : null,
        actionLabel: 'Open attendance and submit the day before operations drift further',
        openRoute: `/hr?shopId=${encodeURIComponent(shop.id)}&attendanceDate=${dayjs(today).format('YYYY-MM-DD')}`
      });
    }
  }

  if (canReviewEmployeeDocuments) {
    const byShop = new Map<
      string,
      {
        shopCode: string;
        shopName: string;
        missing: number;
        expired: number;
        expiringSoon: number;
      }
    >();

    employeeDocumentRiskEmployees.forEach((employee) => {
      const summary = buildEmployeeDocumentRiskSummary(employee);
      if (summary.status === 'ok') {
        return;
      }
      const current = byShop.get(employee.shop.id) ?? {
        shopCode: employee.shop.code,
        shopName: employee.shop.name,
        missing: 0,
        expired: 0,
        expiringSoon: 0
      };
      current.missing += summary.missingCount;
      current.expired += summary.expiredCount;
      current.expiringSoon += summary.expiringSoonCount;
      byShop.set(employee.shop.id, current);
    });

    byShop.forEach((entry, shopId) => {
      const priority: ExceptionPriority = entry.expired > 0 ? 'HIGH' : entry.missing > 0 ? 'MEDIUM' : 'LOW';
      const detail = [
        entry.expired > 0 ? `${entry.expired} expired` : null,
        entry.missing > 0 ? `${entry.missing} missing` : null,
        entry.expiringSoon > 0 ? `${entry.expiringSoon} expiring soon` : null
      ]
        .filter(Boolean)
        .join(' | ');
      reminderItems.push({
        id: `reminder:employee-docs:${shopId}`,
        kind: DashboardReminderKind.EMPLOYEE_DOCUMENTS,
        ...exceptionPriorityMeta(priority),
        title: `Employee documents need follow-up | ${entry.shopCode}`,
        subtitle: detail,
        shopId,
        shopCode: entry.shopCode,
        shopName: entry.shopName,
        metricLabel: detail,
        actionLabel: 'Open HR already filtered to the risky employee document rows and clear the compliance gaps',
        openRoute: `/hr?shopId=${encodeURIComponent(shopId)}&docStatus=needs_attention`
      });
    });
  }

  if (canReviewCustomers) {
    customerRetentionByShop.forEach((entry) => {
      if (entry.retention.summary.atRiskCustomers <= 0) {
        return;
      }

      const primaryReason = pickPrimaryRetentionReason(entry.retention.summary);
      const priority: ExceptionPriority =
        entry.retention.summary.complaintFollowUps > 0
          ? 'HIGH'
          : entry.retention.summary.warrantyDueCustomers > 0
            ? 'MEDIUM'
            : 'LOW';
      const detail = [
        entry.retention.summary.complaintFollowUps > 0 ? `${entry.retention.summary.complaintFollowUps} complaints` : null,
        entry.retention.summary.warrantyDueCustomers > 0 ? `${entry.retention.summary.warrantyDueCustomers} warranties due` : null,
        entry.retention.summary.inactiveCustomers > 0 ? `${entry.retention.summary.inactiveCustomers} inactive` : null
      ]
        .filter(Boolean)
        .join(' | ');
      const opensComplaintDesk = primaryReason === 'OPEN_COMPLAINT' && canReviewComplaintDesk;

      reminderItems.push({
        id: `reminder:customer-retention:${entry.shopId}`,
        kind: DashboardReminderKind.CUSTOMER_RETENTION,
        ...exceptionPriorityMeta(priority),
        title: `Customer follow-up needs attention | ${entry.shopCode}`,
        subtitle: detail,
        shopId: entry.shopId,
        shopCode: entry.shopCode,
        shopName: entry.shopName,
        metricLabel: `${entry.retention.summary.atRiskCustomers} customer${entry.retention.summary.atRiskCustomers === 1 ? '' : 's'} at risk`,
        actionLabel:
          opensComplaintDesk
            ? 'Open the complaint desk already filtered to overdue follow-up so the oldest unresolved complaints can be reviewed first'
            : primaryReason === 'OPEN_COMPLAINT'
              ? 'Open Customers already filtered to complaint follow-up and clear the oldest unresolved conversations first'
            : primaryReason === 'WARRANTY_EXPIRING'
              ? 'Open Customers already filtered to warranty follow-up and reach out before coverage ends'
              : 'Open Customers already filtered to inactive customers and start the re-engagement follow-up',
        openRoute: opensComplaintDesk
          ? `/communications?shopId=${encodeURIComponent(entry.shopId)}&complaintView=FOLLOW_UP`
          : `/customers?shopId=${encodeURIComponent(entry.shopId)}${
              primaryReason ? `&retentionReason=${encodeURIComponent(primaryReason)}` : ''
            }`
      });
    });
  }

  if (canReviewStock) {
    const byShop = new Map<
      string,
      {
        shopCode: string;
        shopName: string;
        zeroOrNegative: number;
        belowReorder: number;
      }
    >();

    lowStockRows
      .filter(
        (row) =>
          !String(row.part.code || '').startsWith('99999') &&
          Number(row.part.reorderLevel ?? 0) > 0 &&
          Number(row.quantity ?? 0) <= Number(row.part.reorderLevel ?? 0)
      )
      .forEach((row) => {
        const current = byShop.get(row.shopId) ?? {
          shopCode: row.shop.code,
          shopName: row.shop.name,
          zeroOrNegative: 0,
          belowReorder: 0
        };
        const currentQty = Number(row.quantity ?? 0);
        if (currentQty <= 0) {
          current.zeroOrNegative += 1;
        } else {
          current.belowReorder += 1;
        }
        byShop.set(row.shopId, current);
      });

    byShop.forEach((entry, shopId) => {
      const priority: ExceptionPriority = entry.zeroOrNegative > 0 ? 'HIGH' : 'MEDIUM';
      const detail = [
        entry.zeroOrNegative > 0 ? `${entry.zeroOrNegative} at zero` : null,
        entry.belowReorder > 0 ? `${entry.belowReorder} below reorder` : null
      ]
        .filter(Boolean)
        .join(' | ');
      reminderItems.push({
        id: `reminder:low-stock:${shopId}`,
        kind: DashboardReminderKind.LOW_STOCK_URGENCY,
        ...exceptionPriorityMeta(priority),
        title: `Low stock needs purchasing attention | ${entry.shopCode}`,
        subtitle: detail,
        shopId,
        shopCode: entry.shopCode,
        shopName: entry.shopName,
        metricLabel: detail,
        actionLabel: 'Open inventory already filtered to low stock and review the exact parts before creating the next purchase action',
        openRoute: `/inventory?stockView=low-stock&shopId=${encodeURIComponent(shopId)}`
      });
    });

    const missingReorderByShop = new Map<
      string,
      {
        shopCode: string;
        shopName: string;
        atZero: number;
      }
    >();

    lowStockRows.filter(isMissingReorderLevelStockRow).forEach((row) => {
      const current = missingReorderByShop.get(row.shopId) ?? {
        shopCode: row.shop.code,
        shopName: row.shop.name,
        atZero: 0
      };
      current.atZero += 1;
      missingReorderByShop.set(row.shopId, current);
    });

    missingReorderByShop.forEach((entry, shopId) => {
      reminderItems.push({
        id: `reminder:reorder-level:${shopId}`,
        kind: DashboardReminderKind.REORDER_LEVEL_SETUP,
        ...exceptionPriorityMeta('MEDIUM'),
        title: `Reorder levels need setup | ${entry.shopCode}`,
        subtitle: `${entry.atZero} zero-stock line${entry.atZero === 1 ? '' : 's'} still unmanaged`,
        shopId,
        shopCode: entry.shopCode,
        shopName: entry.shopName,
        metricLabel: `${entry.atZero} at zero with reorder level not set`,
        actionLabel: 'Open inventory already filtered to missing reorder levels and set thresholds before purchasing gaps get hidden',
        openRoute: `/inventory?stockView=missing-reorder-levels&openReorderSetup=1&shopId=${encodeURIComponent(shopId)}`
      });
    });
  }

  if (canReviewPurchases) {
    const byShop = new Map<
      string,
      {
        shopCode: string;
        shopName: string;
        overdueOrders: number;
        highAgingOrders: number;
        pendingQty: number;
        focusSupplierCode: string | null;
        focusSupplierName: string | null;
        focusSupplierPriority: number;
      }
    >();

    purchaseOrders.forEach((order) => {
      const pendingQty = order.items.reduce(
        (sum, item) => sum + Math.max(Number(item.quantity ?? 0) - Number(item.receivedQty ?? 0), 0),
        0
      );
      if (pendingQty <= 0 || !order.submittedAt) {
        return;
      }
      const ageDays = Math.max(0, dayjs().diff(dayjs(order.submittedAt), 'day'));
      if (ageDays < 2) {
        return;
      }
      const current = byShop.get(order.shop.id) ?? {
        shopCode: order.shop.code,
        shopName: order.shop.name,
        overdueOrders: 0,
        highAgingOrders: 0,
        pendingQty: 0,
        focusSupplierCode: null,
        focusSupplierName: null,
        focusSupplierPriority: Number.NEGATIVE_INFINITY
      };
      current.overdueOrders += 1;
      current.pendingQty += pendingQty;
      if (ageDays >= 7) {
        current.highAgingOrders += 1;
      }
      const supplierPriority = (ageDays >= 7 ? 100000 : 0) + ageDays * 100 + pendingQty;
      if (supplierPriority > current.focusSupplierPriority) {
        current.focusSupplierPriority = supplierPriority;
        current.focusSupplierCode = order.supplier?.code ?? null;
        current.focusSupplierName = order.supplier?.name ?? null;
      }
      byShop.set(order.shop.id, current);
    });

    byShop.forEach((entry, shopId) => {
      const priority: ExceptionPriority = entry.highAgingOrders > 0 ? 'HIGH' : 'MEDIUM';
      const focusSupplierKey =
        entry.focusSupplierCode && entry.focusSupplierName
          ? `${entry.focusSupplierCode}::${entry.focusSupplierName}`
          : null;
      const financeSearch = entry.focusSupplierCode ?? entry.focusSupplierName ?? '';
      reminderItems.push({
        id: `reminder:purchase-receive:${shopId}`,
        kind: DashboardReminderKind.PURCHASE_RECEIPT_DELAY,
        ...exceptionPriorityMeta(priority),
        title: `Vendor receipts are delayed | ${entry.shopCode}`,
        subtitle: `${entry.overdueOrders} order${entry.overdueOrders === 1 ? '' : 's'} pending receive`,
        shopId,
        shopCode: entry.shopCode,
        shopName: entry.shopName,
        metricLabel: `Pending qty ${entry.pendingQty}`,
        actionLabel:
          focusSupplierKey
            ? 'Open Finance on the exact supplier follow-up view so overdue receipts and payables can be reviewed immediately'
            : 'Open Finance already filtered to open vendor exposure so overdue receipts and payables can be reviewed together',
        openRoute: `/finance?workspace=ledgers&vendorLedgerView=SUPPLIER&vendorPositionMode=OPEN&shopId=${encodeURIComponent(
          shopId
        )}${financeSearch ? `&financeSearch=${encodeURIComponent(financeSearch)}` : ''}${
          focusSupplierKey ? `&vendorSupplierKey=${encodeURIComponent(focusSupplierKey)}` : ''
        }`
      });
    });
  }

  if (approvalFeed.canViewApprovalsInbox) {
    const overdueItems = approvalFeed.items.filter((item) => dayjs().diff(item.requestedAt, 'hour') >= 12);
    if (overdueItems.length > 0) {
      const highCount = overdueItems.filter((item) => item.priority === 'HIGH').length;
      const directCount = overdueItems.filter((item) => item.reviewScope === 'DIRECT').length;
      const criticalCount = overdueItems.filter((item) => item.escalationLevel === 'CRITICAL').length;
      const escalatedCount = overdueItems.filter((item) => item.escalationLevel === 'ESCALATED').length;
      const dueSoonCount = overdueItems.filter((item) => item.escalationLevel === 'DUE_SOON').length;
      const oldestRequestedAt = overdueItems
        .map((item) => dayjs(item.requestedAt).valueOf())
        .reduce((oldest, current) => Math.min(oldest, current), Number.POSITIVE_INFINITY);
      const escalationFilter = criticalCount > 0 ? 'CRITICAL_ONLY' : 'NEEDS_FOLLOW_UP';
      const detail = [
        criticalCount > 0 ? `${criticalCount} critical` : null,
        escalatedCount > 0 ? `${escalatedCount} escalated` : null,
        dueSoonCount > 0 ? `${dueSoonCount} follow-up soon` : null
      ]
        .filter(Boolean)
        .join(' | ');
      reminderItems.push({
        id: `reminder:overdue-approvals:${user?.id ?? 'user'}`,
        kind: DashboardReminderKind.OVERDUE_APPROVALS,
        ...exceptionPriorityMeta(criticalCount > 0 || highCount > 0 ? 'HIGH' : 'MEDIUM'),
        title: criticalCount > 0 ? 'Critical approvals need attention' : 'Approvals need follow-up',
        subtitle: `${overdueItems.length} delayed approval${overdueItems.length === 1 ? '' : 's'} waiting review`,
        shopId: null,
        shopCode: null,
        shopName: null,
        ageLabel: Number.isFinite(oldestRequestedAt) ? formatExceptionAgeLabel(new Date(oldestRequestedAt)) : null,
        metricLabel: [detail || null, highCount > 0 ? `${highCount} high priority` : null, directCount > 0 ? `${directCount} direct` : null]
          .filter(Boolean)
          .join(' | '),
        actionLabel: 'Open the approvals inbox already filtered to the delayed review queue',
        openRoute: `/dashboard?approvals=1&approvalEscalation=${encodeURIComponent(escalationFilter)}`
      });
    }
  }

  const workflows = user?.id
    ? await prisma.dashboardReminderWorkflow.findMany({
        where: {
          userId: user.id,
          notificationKey: { in: reminderItems.map((item) => item.id) }
        },
        orderBy: [{ updatedAt: 'desc' }]
      })
    : [];

  const workflowState = applyReminderWorkflowState(reminderItems, workflows);

  return {
    generatedAt: new Date(),
    summary: {
      ...reminderSummary(workflowState.openItems),
      states: {
        OPEN: workflowState.openItems.length,
        SNOOZED: workflowState.snoozedItems.length,
        DISMISSED: workflowState.dismissedItems.length
      }
    },
    items: workflowState.openItems,
    snoozedItems: workflowState.snoozedItems,
    dismissedItems: workflowState.dismissedItems
  };
}

async function loadDashboardReminderByKey(user: DashboardRouteUser | undefined, reminderKey: string) {
  const feed = await loadDashboardReminderFeed(user, 120);
  return [...feed.items, ...feed.snoozedItems, ...feed.dismissedItems].find((item) => item.id === reminderKey) ?? null;
}

async function loadApprovalDuplicateGroups() {
  const [
    voucherCancellationRequests,
    creditSaleVoidRequests,
    saleReturnRequests,
    customerDeleteRequests,
    productDeleteRequests
  ] = await Promise.all([
    prisma.voucherCancellationRequest.findMany({
      where: { status: VoucherCancellationStatus.REQUESTED },
      include: {
        shop: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { username: true, fullName: true } }
      },
      orderBy: [{ requestedAt: 'asc' }]
    }),
    prisma.creditSaleVoidRequest.findMany({
      where: { status: CreditSaleVoidRequestStatus.REQUESTED },
      include: {
        shop: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { username: true, fullName: true } }
      },
      orderBy: [{ requestedAt: 'asc' }]
    }),
    prisma.saleReturnRequest.findMany({
      where: { status: SaleReturnRequestStatus.REQUESTED },
      include: {
        shop: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { username: true, fullName: true } },
        sale: {
          select: {
            invoiceNo: true,
            customer: { select: { businessName: true, fullName: true } }
          }
        },
        items: {
          select: {
            quantityRequested: true
          }
        }
      },
      orderBy: [{ requestedAt: 'asc' }]
    }),
    prisma.deleteRequest.findMany({
      where: {
        entityType: DeleteRequestEntityType.CUSTOMER,
        status: DeleteRequestStatus.REQUESTED
      },
      include: {
        shop: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { username: true, fullName: true } },
        customer: { select: { id: true, code: true, businessName: true, fullName: true } }
      },
      orderBy: [{ createdAt: 'asc' }]
    }),
    prisma.deleteRequest.findMany({
      where: {
        entityType: DeleteRequestEntityType.PART,
        status: DeleteRequestStatus.REQUESTED
      },
      include: {
        shop: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { username: true, fullName: true } },
        part: { select: { id: true, code: true, name: true } }
      },
      orderBy: [{ createdAt: 'asc' }]
    })
  ]);

  const customerPaymentVoucherIds = voucherCancellationRequests
    .filter((request) => request.voucherType === 'CUSTOMER_PAYMENT')
    .map((request) => request.voucherId);

  const salePayments = customerPaymentVoucherIds.length
    ? await prisma.salePayment.findMany({
        where: {
          id: {
            in: customerPaymentVoucherIds
          }
        },
        select: {
          id: true,
          voucherNo: true,
          saleId: true,
          sale: {
            select: {
              invoiceNo: true
            }
          }
        }
      })
    : [];

  const salePaymentById = new Map(salePayments.map((payment) => [payment.id, payment]));
  const groups: ApprovalDuplicateGroup[] = [];

  const pendingVoucherItems = voucherCancellationRequests.map<ApprovalDuplicateGroupItem>((request) => ({
    requestId: request.id,
    requestKind: 'VOUCHER_CANCELLATION',
    shopId: request.shop.id,
    shopCode: request.shop.code,
    shopName: request.shop.name,
    requestedAt: request.requestedAt,
    requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
    title: `Voucher Cancel | ${request.voucherNo}`,
    subtitle: `${request.summary || request.reason} | Reason: ${request.reason}`,
    amount: Number(request.amount ?? 0)
  }));
  const pendingCreditVoidItems = creditSaleVoidRequests.map<ApprovalDuplicateGroupItem>((request) => ({
    requestId: request.id,
    requestKind: 'CREDIT_SALE_VOID',
    shopId: request.shop.id,
    shopCode: request.shop.code,
    shopName: request.shop.name,
    requestedAt: request.requestedAt,
    requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
    title: `Credit Sale Void | ${request.invoiceNo}`,
    subtitle: `${request.summary || 'Manual credit sale invoice'} | B# ${request.manualBookNo ?? '-'} / P# ${request.manualPageNo ?? '-'} | Reason: ${request.reason}`,
    amount: Number(request.netTotal ?? 0)
  }));
  const pendingSaleReturnItems = saleReturnRequests.map<ApprovalDuplicateGroupItem>((request) => {
    const customerName =
      request.sale.customer?.businessName?.trim() || request.sale.customer?.fullName?.trim() || 'Walk-in Customer';
    const totalQty = request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0);
    return {
      requestId: request.id,
      requestKind: 'SALE_RETURN',
      shopId: request.shop.id,
      shopCode: request.shop.code,
      shopName: request.shop.name,
      requestedAt: request.requestedAt,
      requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
      title: `Return ${request.requestNo} | ${request.sale.invoiceNo}`,
      subtitle: `${customerName} | ${totalQty} qty across ${request.items.length} line(s)`,
      amount: totalQty
    };
  });
  const pendingCustomerDeleteItems = customerDeleteRequests.map<ApprovalDuplicateGroupItem>((request) => {
    const customerName = request.customer?.businessName?.trim() || request.customer?.fullName?.trim() || 'Customer record';
    return {
      requestId: request.id,
      requestKind: 'CUSTOMER_DELETE',
      shopId: request.shop.id,
      shopCode: request.shop.code,
      shopName: request.shop.name,
      requestedAt: request.createdAt,
      requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
      title: `Customer Delete | ${customerName}`,
      subtitle: request.reason
    };
  });
  const pendingProductDeleteItems = productDeleteRequests.map<ApprovalDuplicateGroupItem>((request) => ({
    requestId: request.id,
    requestKind: 'PRODUCT_DELETE',
    shopId: request.shop.id,
    shopCode: request.shop.code,
    shopName: request.shop.name,
    requestedAt: request.createdAt,
    requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
    title: `Product Delete | ${request.part?.code ?? 'Product'}`,
    subtitle: request.part?.name ? `${request.part.name} | ${request.reason}` : request.reason
  }));

  const pendingCreditVoidBySaleId = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of creditSaleVoidRequests.entries()) {
    const current = pendingCreditVoidBySaleId.get(request.saleId) ?? [];
    current.push(pendingCreditVoidItems[index]);
    pendingCreditVoidBySaleId.set(request.saleId, current);
  }

  const pendingSaleReturnBySaleId = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of saleReturnRequests.entries()) {
    const current = pendingSaleReturnBySaleId.get(request.saleId) ?? [];
    current.push(pendingSaleReturnItems[index]);
    pendingSaleReturnBySaleId.set(request.saleId, current);
  }

  const pendingCustomerVoucherCancellationBySaleId = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of voucherCancellationRequests.entries()) {
    if (request.voucherType !== 'CUSTOMER_PAYMENT') {
      continue;
    }
    const payment = salePaymentById.get(request.voucherId);
    if (!payment) {
      continue;
    }
    const current = pendingCustomerVoucherCancellationBySaleId.get(payment.saleId) ?? [];
    current.push({
      ...pendingVoucherItems[index],
      subtitle: `${pendingVoucherItems[index].subtitle} | Invoice ${payment.sale.invoiceNo}`
    });
    pendingCustomerVoucherCancellationBySaleId.set(payment.saleId, current);
  }

  const conflictSaleIds = new Set<string>();
  const allConflictSaleIds = new Set([
    ...pendingCreditVoidBySaleId.keys(),
    ...pendingSaleReturnBySaleId.keys(),
    ...pendingCustomerVoucherCancellationBySaleId.keys()
  ]);
  for (const saleId of allConflictSaleIds) {
    const kinds = new Set<ApprovalCleanupRequestKind>();
    if ((pendingCreditVoidBySaleId.get(saleId) ?? []).length > 0) {
      kinds.add('CREDIT_SALE_VOID');
    }
    if ((pendingSaleReturnBySaleId.get(saleId) ?? []).length > 0) {
      kinds.add('SALE_RETURN');
    }
    if ((pendingCustomerVoucherCancellationBySaleId.get(saleId) ?? []).length > 0) {
      kinds.add('VOUCHER_CANCELLATION');
    }
    if (kinds.size > 1 && (kinds.has('CREDIT_SALE_VOID') || kinds.has('SALE_RETURN'))) {
      conflictSaleIds.add(saleId);
    }
  }

  for (const saleId of conflictSaleIds) {
    const items = [
      ...(pendingCreditVoidBySaleId.get(saleId) ?? []),
      ...(pendingSaleReturnBySaleId.get(saleId) ?? []),
      ...(pendingCustomerVoucherCancellationBySaleId.get(saleId) ?? [])
    ].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    if (items.length < 2) {
      continue;
    }
    groups.push({
      groupKey: `sale-conflict:${saleId}`,
      kind: 'SALE_APPROVAL_CONFLICT',
      title: items[0]?.title.includes('|') ? `Sale Approval Conflict | ${items[0].title.split('|').slice(-1)[0]?.trim()}` : 'Sale Approval Conflict',
      subtitle: 'This sale has overlapping pending void / return / voucher-cancel approvals. Keep one path and reject the rest.',
      suggestedKeepRequestId: items[0].requestId,
      items
    });
  }

  const voucherGroups = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of voucherCancellationRequests.entries()) {
    let shouldSkip = false;
    if (request.voucherType === 'CUSTOMER_PAYMENT') {
      const payment = salePaymentById.get(request.voucherId);
      shouldSkip = Boolean(payment && conflictSaleIds.has(payment.saleId));
    }
    if (shouldSkip) {
      continue;
    }
    const key = `${request.voucherType}:${request.voucherId}`;
    const current = voucherGroups.get(key) ?? [];
    current.push(pendingVoucherItems[index]);
    voucherGroups.set(key, current);
  }
  for (const [key, items] of voucherGroups.entries()) {
    if (items.length < 2) {
      continue;
    }
    const sorted = [...items].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    groups.push({
      groupKey: `voucher-cancel:${key}`,
      kind: 'VOUCHER_CANCELLATION_DUPLICATE',
      title: sorted[0]?.title ?? 'Voucher Cancellation Duplicate',
      subtitle: 'More than one pending voucher-cancel approval exists for the same voucher.',
      suggestedKeepRequestId: sorted[0].requestId,
      items: sorted
    });
  }

  for (const [saleId, items] of pendingCreditVoidBySaleId.entries()) {
    if (conflictSaleIds.has(saleId) || items.length < 2) {
      continue;
    }
    const sorted = [...items].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    groups.push({
      groupKey: `credit-void:${saleId}`,
      kind: 'CREDIT_SALE_VOID_DUPLICATE',
      title: sorted[0]?.title ?? 'Credit Sale Void Duplicate',
      subtitle: 'More than one pending credit-sale-void approval exists for the same invoice.',
      suggestedKeepRequestId: sorted[0].requestId,
      items: sorted
    });
  }

  for (const [saleId, items] of pendingSaleReturnBySaleId.entries()) {
    if (conflictSaleIds.has(saleId) || items.length < 2) {
      continue;
    }
    const sorted = [...items].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    groups.push({
      groupKey: `sale-return:${saleId}`,
      kind: 'SALE_RETURN_DUPLICATE',
      title: sorted[0]?.title ?? 'Sale Return Duplicate',
      subtitle: 'More than one pending return approval exists for the same invoice.',
      suggestedKeepRequestId: sorted[0].requestId,
      items: sorted
    });
  }

  const customerDeleteGroups = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of customerDeleteRequests.entries()) {
    if (!request.customerId) {
      continue;
    }
    const current = customerDeleteGroups.get(request.customerId) ?? [];
    current.push(pendingCustomerDeleteItems[index]);
    customerDeleteGroups.set(request.customerId, current);
  }
  for (const [customerId, items] of customerDeleteGroups.entries()) {
    if (items.length < 2) {
      continue;
    }
    const sorted = [...items].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    groups.push({
      groupKey: `customer-delete:${customerId}`,
      kind: 'CUSTOMER_DELETE_DUPLICATE',
      title: sorted[0]?.title ?? 'Customer Delete Duplicate',
      subtitle: 'More than one pending customer-delete approval exists for the same customer.',
      suggestedKeepRequestId: sorted[0].requestId,
      items: sorted
    });
  }

  const productDeleteGroups = new Map<string, ApprovalDuplicateGroupItem[]>();
  for (const [index, request] of productDeleteRequests.entries()) {
    if (!request.partId) {
      continue;
    }
    const current = productDeleteGroups.get(request.partId) ?? [];
    current.push(pendingProductDeleteItems[index]);
    productDeleteGroups.set(request.partId, current);
  }
  for (const [partId, items] of productDeleteGroups.entries()) {
    if (items.length < 2) {
      continue;
    }
    const sorted = [...items].sort((first, second) => first.requestedAt.getTime() - second.requestedAt.getTime());
    groups.push({
      groupKey: `product-delete:${partId}`,
      kind: 'PRODUCT_DELETE_DUPLICATE',
      title: sorted[0]?.title ?? 'Product Delete Duplicate',
      subtitle: 'More than one pending product-delete approval exists for the same product.',
      suggestedKeepRequestId: sorted[0].requestId,
      items: sorted
    });
  }

  return groups.sort((first, second) => {
    const firstRequestedAt = Math.min(...first.items.map((item) => item.requestedAt.getTime()));
    const secondRequestedAt = Math.min(...second.items.map((item) => item.requestedAt.getTime()));
    return firstRequestedAt - secondRequestedAt;
  });
}

export const dashboardRouter = Router();
dashboardRouter.use(authRequired);

dashboardRouter.get(
  '/owner',
  validateQuery(dashboardAdminQuerySchema),
  asyncHandler(async (req, res) => {
    const { from, to, shopIds } = req.query as z.infer<typeof dashboardAdminQuerySchema>;
    const { start, end } = resolveDashboardRange(from, to);
    const scopedRequestedIds = resolveDashboardScopedShopIds(req.user, shopIds ?? []);

    const shops = await prisma.shop.findMany({
      where: scopedRequestedIds.length
        ? { id: { in: scopedRequestedIds } }
        : req.user?.roles.includes('System Admin')
          ? undefined
          : { id: { in: req.user?.shopIds ?? [] } },
      select: {
        id: true,
        code: true,
        name: true,
        supportsSales: true,
        supportsPurchasing: true,
        supportsServices: true,
        monthlySalesTarget: true,
        monthlyPurchaseTarget: true,
        monthlyWorkshopTarget: true
      },
      orderBy: { code: 'asc' }
    });

    const resolvedShopIds = shops.map((shop) => shop.id);
    if (!resolvedShopIds.length) {
      res.json({
        generatedAt: new Date().toISOString(),
        rangeLabel: formatDashboardRangeLabel(start, end),
        headline: {
          salesValue: 0,
          salesCount: 0,
          purchaseValue: 0,
          purchaseCount: 0,
          deliveryValue: 0,
          deliveryCount: 0,
          cashSalesValue: 0,
          creditSalesValue: 0,
          collectedValue: 0,
          receivableValue: 0,
          serviceLabourValue: 0,
          servicePartsValue: 0,
          billedJobs: 0,
          openServiceJobs: 0,
          waitingBillJobs: 0,
          lowStockItems: 0,
          pendingTransfers: 0,
          pendingReceiptOrders: 0,
          overdueReceiptOrders: 0
        },
        monthlyTrend: [],
        lanes: {
          workshop: {
            shops: 0,
            labourValue: 0,
            partsValue: 0,
            billedJobs: 0,
            openJobs: 0,
            waitingBillJobs: 0,
            inspectionJobs: 0
          },
          retail: {
            shops: 0,
            salesValue: 0,
            invoices: 0,
            cashSalesValue: 0,
            creditSalesValue: 0,
            collectedValue: 0,
            receivableValue: 0
          },
          purchasing: {
            shops: 0,
            purchaseValue: 0,
            orders: 0,
            deliveryValue: 0,
            deliveries: 0,
            pendingReceiptOrders: 0,
            partialReceiptOrders: 0
          }
        },
        shopRows: []
      });
      return;
    }

    const shopRows = shops.map((shop) => ({
      shopId: shop.id,
      shopCode: shop.code,
      shopName: shop.name,
      supportsSales: shop.supportsSales,
      supportsPurchasing: shop.supportsPurchasing,
      supportsServices: shop.supportsServices,
      salesValue: 0,
      salesCount: 0,
      cashSalesValue: 0,
      creditSalesValue: 0,
      collectedValue: 0,
      receivableValue: 0,
      purchaseValue: 0,
      purchaseCount: 0,
      draftPurchaseCount: 0,
      submittedPurchaseCount: 0,
      partialReceiptCount: 0,
      receivedPurchaseCount: 0,
      deliveryValue: 0,
      deliveryCount: 0,
      deliveredQty: 0,
      serviceLabourValue: 0,
      servicePartsValue: 0,
      billedJobs: 0,
      openServiceJobs: 0,
      waitingBillJobs: 0,
      inspectionJobs: 0,
      lowStockItems: 0,
      pendingTransfers: 0,
      pendingReceiptOrders: 0,
      overdueReceiptOrders: 0,
      salesChangePct: 0,
      salesTargetValue: calculateRangeTargetValue(shop.monthlySalesTarget, start, end),
      purchaseTargetValue: calculateRangeTargetValue(shop.monthlyPurchaseTarget, start, end),
      workshopTargetValue: calculateRangeTargetValue(shop.monthlyWorkshopTarget, start, end)
    }));
    const shopMap = new Map(shopRows.map((row) => [row.shopId, row]));

    const rangeDays = Math.max(1, dayjs(end).startOf('day').diff(dayjs(start).startOf('day'), 'day') + 1);
    const previousPeriodStart = dayjs(start).subtract(rangeDays, 'day').startOf('day').toDate();
    const previousPeriodEnd = dayjs(start).subtract(1, 'day').endOf('day').toDate();
    const sixMonthStart = dayjs().startOf('month').subtract(5, 'month').toDate();

    const [
      currentSales,
      previousSales,
      currentPurchases,
      openPurchaseOrders,
      currentServiceSales,
      openServiceStatusCounts,
      lowStockRows,
      pendingTransfers,
      currentDeliveries,
      monthlyTrend
    ] = await Promise.all([
      prisma.sale.findMany({
        where: {
          shopId: { in: resolvedShopIds },
          saleDate: { gte: start, lte: end },
          status: SaleStatus.CONFIRMED
        },
        select: {
          shopId: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true,
          paymentMethod: true
        }
      }),
      prisma.sale.groupBy({
        by: ['shopId'],
        where: {
          shopId: { in: resolvedShopIds },
          saleDate: { gte: previousPeriodStart, lte: previousPeriodEnd },
          status: SaleStatus.CONFIRMED
        },
        _sum: { netTotal: true }
      }),
      prisma.purchaseOrder.findMany({
        where: {
          shopId: { in: resolvedShopIds },
          orderDate: { gte: start, lte: end }
        },
        select: {
          shopId: true,
          totalAmount: true,
          status: true
        }
      }),
      prisma.purchaseOrder.findMany({
        where: {
          shopId: { in: resolvedShopIds },
          status: { in: [PurchaseOrderStatus.SUBMITTED, PurchaseOrderStatus.PARTIALLY_RECEIVED] }
        },
        select: {
          shopId: true,
          status: true,
          submittedAt: true
        }
      }),
      prisma.serviceJob.findMany({
        where: {
          shopId: { in: resolvedShopIds },
          sale: {
            is: {
              saleDate: { gte: start, lte: end },
              status: SaleStatus.CONFIRMED
            }
          }
        },
        select: {
          shopId: true,
          laborTotal: true,
          partsTotal: true
        }
      }),
      prisma.serviceJob.groupBy({
        by: ['shopId', 'status'],
        where: {
          shopId: { in: resolvedShopIds },
          status: {
            in: [
              ServiceJobStatus.OPEN,
              ServiceJobStatus.IN_PROGRESS,
              ServiceJobStatus.INSPECTION,
              ServiceJobStatus.WAITING_BILL
            ]
          }
        },
        _count: true
      }),
      prisma.inventoryStock.findMany({
        where: { shopId: { in: resolvedShopIds } },
        select: {
          shopId: true,
          quantity: true,
          reserved: true,
          part: {
            select: {
              code: true,
              reorderLevel: true,
              isArchived: true
            }
          }
        }
      }),
      prisma.interShopRequest.findMany({
        where: {
          OR: [{ fromShopId: { in: resolvedShopIds } }, { toShopId: { in: resolvedShopIds } }],
          status: { in: [InterShopRequestStatus.REQUESTED, InterShopRequestStatus.APPROVED, InterShopRequestStatus.DISPATCHED] }
        },
        select: {
          fromShopId: true,
          toShopId: true
        }
      }),
      prisma.purchaseDelivery.findMany({
        where: {
          purchaseOrder: { shopId: { in: resolvedShopIds } },
          receivedAt: { gte: start, lte: end }
        },
        select: {
          purchaseOrder: {
            select: {
              shopId: true
            }
          },
          totalReceivedQty: true,
          items: {
            select: {
              receivedQty: true,
              purchaseOrderItem: {
                select: {
                  unitCost: true
                }
              }
            }
          }
        }
      }),
      Promise.all(
        Array.from({ length: 6 }).map(async (_, index) => {
          const bucketStart = dayjs(sixMonthStart).add(index, 'month').startOf('month');
          const bucketEnd = bucketStart.endOf('month');
          const [sales, purchases, deliveries, billedJobs] = await Promise.all([
            prisma.sale.aggregate({
              where: {
                shopId: { in: resolvedShopIds },
                saleDate: { gte: bucketStart.toDate(), lte: bucketEnd.toDate() },
                status: SaleStatus.CONFIRMED
              },
              _sum: { netTotal: true },
              _count: true
            }),
            prisma.purchaseOrder.aggregate({
              where: {
                shopId: { in: resolvedShopIds },
                orderDate: { gte: bucketStart.toDate(), lte: bucketEnd.toDate() }
              },
              _sum: { totalAmount: true },
              _count: true
            }),
            prisma.purchaseDelivery.findMany({
              where: {
                purchaseOrder: { shopId: { in: resolvedShopIds } },
                receivedAt: { gte: bucketStart.toDate(), lte: bucketEnd.toDate() }
              },
              select: {
                items: {
                  select: {
                    receivedQty: true,
                    purchaseOrderItem: {
                      select: {
                        unitCost: true
                      }
                    }
                  }
                }
              }
            }),
            prisma.serviceJob.count({
              where: {
                shopId: { in: resolvedShopIds },
                sale: {
                  is: {
                    saleDate: { gte: bucketStart.toDate(), lte: bucketEnd.toDate() },
                    status: SaleStatus.CONFIRMED
                  }
                }
              }
            })
          ]);

          return {
            monthKey: bucketStart.format('YYYY-MM'),
            monthLabel: bucketStart.format('MMM YY'),
            salesValue: toMoney(sales._sum.netTotal),
            salesCount: sales._count,
            purchaseValue: toMoney(purchases._sum.totalAmount),
            purchaseCount: purchases._count,
            deliveryValue: calculatePurchaseDeliveryValue(deliveries),
            billedJobs
          };
        })
      )
    ]);

    currentSales.forEach((sale) => {
      const row = shopMap.get(sale.shopId);
      if (!row) {
        return;
      }

      const saleValue = toMoney(sale.netTotal);
      const paidValue = toMoney(sale.paidTotal);
      const dueValue = toMoney(sale.dueTotal);
      const paymentMethod = String(sale.paymentMethod ?? '').trim().toUpperCase();
      const isCreditSale = paymentMethod.includes('CREDIT') || dueValue > 0;

      row.salesValue += saleValue;
      row.salesCount += 1;
      row.collectedValue += paidValue;
      row.receivableValue += dueValue;
      if (isCreditSale) {
        row.creditSalesValue += saleValue;
      } else {
        row.cashSalesValue += saleValue;
      }
    });

    const previousSalesMap = new Map(previousSales.map((row) => [row.shopId, toMoney(row._sum.netTotal)]));
    shopRows.forEach((row) => {
      const previousValue = previousSalesMap.get(row.shopId) ?? 0;
      row.salesChangePct = previousValue === 0 ? (row.salesValue > 0 ? 100 : 0) : ((row.salesValue - previousValue) / previousValue) * 100;
    });

    currentPurchases.forEach((purchase) => {
      const row = shopMap.get(purchase.shopId);
      if (!row) {
        return;
      }

      row.purchaseValue += toMoney(purchase.totalAmount);
      row.purchaseCount += 1;
      if (purchase.status === PurchaseOrderStatus.DRAFT) {
        row.draftPurchaseCount += 1;
      } else if (purchase.status === PurchaseOrderStatus.SUBMITTED) {
        row.submittedPurchaseCount += 1;
      } else if (purchase.status === PurchaseOrderStatus.PARTIALLY_RECEIVED) {
        row.partialReceiptCount += 1;
      } else if (purchase.status === PurchaseOrderStatus.RECEIVED) {
        row.receivedPurchaseCount += 1;
      }
    });

    const overdueReceiptCutoff = dayjs().subtract(5, 'day');
    openPurchaseOrders.forEach((purchase) => {
      const row = shopMap.get(purchase.shopId);
      if (!row) {
        return;
      }

      row.pendingReceiptOrders += 1;
      if (purchase.submittedAt && dayjs(purchase.submittedAt).isBefore(overdueReceiptCutoff)) {
        row.overdueReceiptOrders += 1;
      }
    });

    currentServiceSales.forEach((job) => {
      const row = shopMap.get(job.shopId);
      if (!row) {
        return;
      }

      row.serviceLabourValue += toMoney(job.laborTotal);
      row.servicePartsValue += toMoney(job.partsTotal);
      row.billedJobs += 1;
    });

    openServiceStatusCounts.forEach((statusRow) => {
      const row = shopMap.get(statusRow.shopId);
      if (!row) {
        return;
      }

      row.openServiceJobs += statusRow._count;
      if (statusRow.status === ServiceJobStatus.WAITING_BILL) {
        row.waitingBillJobs += statusRow._count;
      }
      if (statusRow.status === ServiceJobStatus.INSPECTION) {
        row.inspectionJobs += statusRow._count;
      }
    });

    lowStockRows.forEach((stockRow) => {
      if (!isManagedLowStockRow(stockRow)) {
        return;
      }
      const row = shopMap.get(stockRow.shopId);
      if (row) {
        row.lowStockItems += 1;
      }
    });

    pendingTransfers.forEach((transfer) => {
      const fromRow = shopMap.get(transfer.fromShopId);
      if (fromRow) {
        fromRow.pendingTransfers += 1;
      }
      const toRow = shopMap.get(transfer.toShopId);
      if (toRow && transfer.toShopId !== transfer.fromShopId) {
        toRow.pendingTransfers += 1;
      }
    });

    currentDeliveries.forEach((delivery) => {
      const row = shopMap.get(delivery.purchaseOrder.shopId);
      if (!row) {
        return;
      }

      row.deliveryCount += 1;
      row.deliveredQty += delivery.totalReceivedQty;
      row.deliveryValue += calculatePurchaseDeliveryValue([delivery]);
    });

    const headline = shopRows.reduce(
      (acc, row) => {
        acc.salesValue += row.salesValue;
        acc.salesCount += row.salesCount;
        acc.purchaseValue += row.purchaseValue;
        acc.purchaseCount += row.purchaseCount;
        acc.deliveryValue += row.deliveryValue;
        acc.deliveryCount += row.deliveryCount;
        acc.cashSalesValue += row.cashSalesValue;
        acc.creditSalesValue += row.creditSalesValue;
        acc.collectedValue += row.collectedValue;
        acc.receivableValue += row.receivableValue;
        acc.serviceLabourValue += row.serviceLabourValue;
        acc.servicePartsValue += row.servicePartsValue;
        acc.billedJobs += row.billedJobs;
        acc.openServiceJobs += row.openServiceJobs;
        acc.waitingBillJobs += row.waitingBillJobs;
        acc.lowStockItems += row.lowStockItems;
        acc.pendingTransfers += row.pendingTransfers;
        acc.pendingReceiptOrders += row.pendingReceiptOrders;
        acc.overdueReceiptOrders += row.overdueReceiptOrders;
        return acc;
      },
      {
        salesValue: 0,
        salesCount: 0,
        purchaseValue: 0,
        purchaseCount: 0,
        deliveryValue: 0,
        deliveryCount: 0,
        cashSalesValue: 0,
        creditSalesValue: 0,
        collectedValue: 0,
        receivableValue: 0,
        serviceLabourValue: 0,
        servicePartsValue: 0,
        billedJobs: 0,
        openServiceJobs: 0,
        waitingBillJobs: 0,
        lowStockItems: 0,
        pendingTransfers: 0,
        pendingReceiptOrders: 0,
        overdueReceiptOrders: 0
      }
    );

    const workshopRows = shopRows.filter((row) => row.supportsServices);
    const retailRows = shopRows.filter((row) => row.supportsSales);
    const purchasingRows = shopRows.filter((row) => row.supportsPurchasing);

    res.json({
      generatedAt: new Date().toISOString(),
      rangeLabel: formatDashboardRangeLabel(start, end),
      headline,
      monthlyTrend,
      lanes: {
        workshop: {
          shops: workshopRows.length,
          labourValue: workshopRows.reduce((sum, row) => sum + row.serviceLabourValue, 0),
          partsValue: workshopRows.reduce((sum, row) => sum + row.servicePartsValue, 0),
          billedJobs: workshopRows.reduce((sum, row) => sum + row.billedJobs, 0),
          openJobs: workshopRows.reduce((sum, row) => sum + row.openServiceJobs, 0),
          waitingBillJobs: workshopRows.reduce((sum, row) => sum + row.waitingBillJobs, 0),
          inspectionJobs: workshopRows.reduce((sum, row) => sum + row.inspectionJobs, 0)
        },
        retail: {
          shops: retailRows.length,
          salesValue: retailRows.reduce((sum, row) => sum + row.salesValue, 0),
          invoices: retailRows.reduce((sum, row) => sum + row.salesCount, 0),
          cashSalesValue: retailRows.reduce((sum, row) => sum + row.cashSalesValue, 0),
          creditSalesValue: retailRows.reduce((sum, row) => sum + row.creditSalesValue, 0),
          collectedValue: retailRows.reduce((sum, row) => sum + row.collectedValue, 0),
          receivableValue: retailRows.reduce((sum, row) => sum + row.receivableValue, 0)
        },
        purchasing: {
          shops: purchasingRows.length,
          purchaseValue: purchasingRows.reduce((sum, row) => sum + row.purchaseValue, 0),
          orders: purchasingRows.reduce((sum, row) => sum + row.purchaseCount, 0),
          deliveryValue: purchasingRows.reduce((sum, row) => sum + row.deliveryValue, 0),
          deliveries: purchasingRows.reduce((sum, row) => sum + row.deliveryCount, 0),
          pendingReceiptOrders: purchasingRows.reduce((sum, row) => sum + row.pendingReceiptOrders, 0),
          partialReceiptOrders: purchasingRows.reduce((sum, row) => sum + row.partialReceiptCount, 0)
        }
      },
      shopRows: shopRows.sort((first, second) => second.salesValue - first.salesValue)
    });
  })
);

dashboardRouter.get(
  '/approvals',
  validateQuery(approvalsQuerySchema),
  asyncHandler(async (req, res) => {
    const { limit } = req.query as z.infer<typeof approvalsQuerySchema>;
    const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
    const accessibleShopIds = req.user?.shopIds ?? [];
    const isWarrantyManagerReviewer = isWarrantyManagerDesignation(req.user?.employeeProfile?.designation);

    const canReviewDailyClosing = hasApprovalAccess(req.user?.approvalAccess, 'daily-closing');
    const canReviewStockAdjustments = hasApprovalAccess(req.user?.approvalAccess, 'stock-adjustment');
    const canReviewBulkInventoryImports = hasApprovalAccess(req.user?.approvalAccess, 'bulk-inventory-import');
    const canReviewPackageChanges =
      isSystemAdmin || isManagerialDesignation(req.user?.employeeProfile?.designation);
    const canReviewLeaveApplications =
      isSystemAdmin ||
      hasPermission(req.user, PERMISSIONS.HR_MANAGE) ||
      isManagerialDesignation(req.user?.employeeProfile?.designation);
    const canReviewAssignedHrRequests = isSystemAdmin || Boolean(req.user?.employeeProfile?.id);
    const canReviewPurchaseCancellations = hasApprovalAccess(req.user?.approvalAccess, 'purchase-cancellation');
    const canReviewPurchaseReturns = hasApprovalAccess(req.user?.approvalAccess, 'purchase-return');
    const canReviewShowroomPurchases = hasApprovalAccess(req.user?.approvalAccess, 'showroom-purchase');
    const canReviewVoucherCancellations = hasApprovalAccess(req.user?.approvalAccess, 'voucher-cancellation');
    const canReviewCreditSaleVoids = hasApprovalAccess(req.user?.approvalAccess, 'credit-sale-void');
    const canReviewTransfers = hasApprovalAccess(req.user?.approvalAccess, 'transfer-request');
    const canReviewSaleReturns = hasApprovalAccess(req.user?.approvalAccess, 'sale-return');
    const canReviewCustomerDeletes = hasApprovalAccess(req.user?.approvalAccess, 'customer-delete');
    const canReviewProductDeletes = hasApprovalAccess(req.user?.approvalAccess, 'product-delete');
    const canReviewWarrantyClaims =
      hasPermission(req.user, PERMISSIONS.WARRANTY_MANAGE) &&
      (isSystemAdmin || isWarrantyManagerReviewer);
    const canReviewAhl = canReviewWarrantyClaims;
    const canViewApprovalsInbox =
      canReviewDailyClosing ||
      canReviewStockAdjustments ||
      canReviewBulkInventoryImports ||
      canReviewPackageChanges ||
      canReviewLeaveApplications ||
      canReviewAssignedHrRequests ||
      canReviewPurchaseCancellations ||
      canReviewPurchaseReturns ||
      canReviewShowroomPurchases ||
      canReviewVoucherCancellations ||
      canReviewCreditSaleVoids ||
      canReviewTransfers ||
      canReviewSaleReturns ||
      canReviewCustomerDeletes ||
      canReviewProductDeletes ||
      canReviewWarrantyClaims ||
      canReviewAhl;

    if (!canViewApprovalsInbox) {
      res.status(403).json({ message: 'Approval inbox is available only on approver logins' });
      return;
    }

    const warrantyManagerShopIds =
      canReviewWarrantyClaims || canReviewAhl
        ? await getShopsWithActiveWarrantyManagers(accessibleShopIds)
        : new Set<string>();
    const warrantyReviewShopIds = canReviewWarrantyClaims
      ? isSystemAdmin
        ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
        : accessibleShopIds
      : [];
    const ahlReviewShopIds = canReviewAhl
      ? isSystemAdmin
        ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
        : accessibleShopIds
      : [];

    const [
      closings,
      stockAdjustmentRequests,
      bulkImportRequests,
      packageChangeRequests,
      leaveApplications,
      genericApprovalRequests,
      purchaseCancellationRequests,
      purchaseReturnRequests,
      voucherCancellationRequests,
      creditSaleVoidRequests,
      transfers,
      saleReturns,
      customerDeletes,
      productDeletes,
      warrantyClaims,
      ahlClaims
    ] = await Promise.all([
      canReviewDailyClosing
        ? prisma.dailyClosing.findMany({
            where: {
              approvalStatus: DailyClosingApprovalStatus.PENDING,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              createdBy: { select: { username: true, fullName: true } }
            },
            orderBy: [{ createdAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewStockAdjustments
        ? prisma.stockAdjustmentRequest.findMany({
            where: {
              status: StockAdjustmentRequestStatus.REQUESTED
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              part: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewBulkInventoryImports
        ? prisma.inventoryBulkImportRequest.findMany({
            where: {
              status: InventoryBulkImportRequestStatus.REQUESTED
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewPackageChanges
        ? prisma.partPackageChangeRequest.findMany({
            where: {
              status: PartPackageChangeRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              package: { select: { id: true, code: true, name: true, isActive: true, isArchived: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewLeaveApplications
        ? prisma.leaveApplication.findMany({
            where: {
              status: LeaveApplicationStatus.PENDING,
              ...(isSystemAdmin ? {} : { employee: { shopId: { in: accessibleShopIds } } })
            },
            include: {
              employee: {
                select: {
                  id: true,
                  shopId: true,
                  userId: true,
                  employeeNo: true,
                  fullName: true,
                  designation: true,
                  shop: { select: { id: true, code: true, name: true } }
                }
              },
              requestedBy: { select: { id: true, username: true, fullName: true } }
            },
            orderBy: [{ leaveDate: 'asc' }, { createdAt: 'asc' }],
            take: limit * 2
          })
        : Promise.resolve([]),
      canReviewAssignedHrRequests || canReviewShowroomPurchases
        ? prisma.approvalRequest.findMany({
            where: {
              status: ApprovalRequestStatus.PENDING,
              ...(isSystemAdmin
                ? {}
                : {
                    shopId: { in: accessibleShopIds },
                    OR: [
                      ...(req.user?.employeeProfile?.id ? [{ assignedToEmpId: req.user.employeeProfile.id }] : []),
                      ...(canReviewShowroomPurchases ? [{ requestType: ApprovalRequestType.SHOWROOM_PURCHASE }] : [])
                    ]
                  })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedByUser: { select: { id: true, username: true, fullName: true } },
              requestedByEmp: { select: { id: true, employeeNo: true, fullName: true } }
            },
            orderBy: [{ createdAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewPurchaseCancellations
        ? prisma.purchaseCancellationRequest.findMany({
            where: {
              status: PurchaseCancellationRequestStatus.REQUESTED
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewPurchaseReturns
        ? prisma.purchaseReturnRequest.findMany({
            where: {
              status: PurchaseReturnRequestStatus.REQUESTED
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              items: {
                include: {
                  part: { select: { id: true, code: true, name: true } }
                }
              }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewVoucherCancellations
        ? prisma.voucherCancellationRequest.findMany({
            where: {
              status: VoucherCancellationStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewCreditSaleVoids
        ? prisma.creditSaleVoidRequest.findMany({
            where: {
              status: CreditSaleVoidRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewTransfers
        ? prisma.interShopRequest.findMany({
            where: {
              status: InterShopRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { toShopId: { in: accessibleShopIds } })
            },
            include: {
              fromShop: { select: { id: true, code: true, name: true } },
              toShop: { select: { id: true, code: true, name: true } },
              createdBy: { select: { username: true, fullName: true } },
              items: {
                include: {
                  part: { select: { id: true, code: true, name: true } }
                }
              }
            },
            orderBy: [{ requestDate: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewSaleReturns
        ? prisma.saleReturnRequest.findMany({
            where: {
              status: SaleReturnRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              sale: {
                select: {
                  invoiceNo: true,
                  customer: { select: { businessName: true, fullName: true } }
                }
              },
              items: {
                select: {
                  quantityRequested: true
                }
              }
            },
            orderBy: [{ requestedAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewCustomerDeletes
        ? prisma.deleteRequest.findMany({
            where: {
              entityType: DeleteRequestEntityType.CUSTOMER,
              status: DeleteRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              customer: { select: { id: true, code: true, businessName: true, fullName: true } }
            },
            orderBy: [{ createdAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewProductDeletes
        ? prisma.deleteRequest.findMany({
            where: {
              entityType: DeleteRequestEntityType.PART,
              status: DeleteRequestStatus.REQUESTED,
              ...(isSystemAdmin ? {} : { shopId: { in: accessibleShopIds } })
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              requestedBy: { select: { username: true, fullName: true } },
              part: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ createdAt: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewWarrantyClaims
        ? prisma.warrantyClaim.findMany({
            where: {
              status: WarrantyClaimStatus.SUBMITTED,
              warranty: {
                shopId: { in: warrantyReviewShopIds }
              }
            },
            include: {
              createdBy: { select: { username: true, fullName: true } },
              warranty: {
                select: {
                  shop: { select: { id: true, code: true, name: true } },
                  customer: { select: { businessName: true, fullName: true } },
                  part: { select: { code: true, name: true } }
                }
              }
            },
            orderBy: [{ claimDate: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewAhl
        ? prisma.warrantyClaim.findMany({
            where: {
              status: { in: [WarrantyClaimStatus.AHL_SUBMITTED, WarrantyClaimStatus.AHL_PARTIAL] },
              warranty: {
                shopId: { in: ahlReviewShopIds }
              }
            },
            include: {
              ahlSubmission: { select: { id: true, ahlNo: true } },
              createdBy: { select: { username: true, fullName: true } },
              warranty: {
                select: {
                  shop: { select: { id: true, code: true, name: true } },
                  customer: { select: { businessName: true, fullName: true } },
                  part: { select: { code: true, name: true } }
                }
              }
            },
            orderBy: [{ claimDate: 'asc' }],
            take: limit
          })
        : Promise.resolve([])
    ]);

    const normalizedReviewerDesignation = String(req.user?.employeeProfile?.designation ?? '').trim().toLowerCase();
    const userEmployeeId = req.user?.employeeProfile?.id ?? null;
    const shopReviewMeta = {
      reviewScope: 'SHOP' as const,
      ownedByCurrentUser: false,
      reviewScopeLabel: null
    };
    const warrantyReviewMeta = {
      reviewScope: 'SHOP' as const,
      ownedByCurrentUser: !isSystemAdmin && isWarrantyManagerReviewer,
      reviewScopeLabel: !isSystemAdmin && isWarrantyManagerReviewer ? 'WARRANTY MANAGER' : null
    };
    const reviewableLeaveApplications = leaveApplications.filter((application) => {
      if (isSystemAdmin || hasPermission(req.user, PERMISSIONS.HR_MANAGE)) {
        return true;
      }

      if (
        req.user?.id &&
        (req.user.id === application.requestedBy?.id || req.user.id === application.employee.userId)
      ) {
        return false;
      }

      if (application.approverLane === 'SERVICE_MANAGER') {
        return normalizedReviewerDesignation === 'service manager';
      }

      if (application.approverLane === 'PARTS_MANAGER') {
        return normalizedReviewerDesignation === 'parts manager';
      }

      return isManagerialDesignation(req.user?.employeeProfile?.designation);
    });

    const items: DashboardApprovalItem[] = applyApprovalEscalation([
      ...closings.map((closing) => {
        const meta = priorityMeta('DAILY_CLOSING');
        const pettyCashBalance =
          Number(closing.closingAmount ?? 0) -
          Number(closing.transferToMMM ?? 0) -
          Number(closing.transferToMHM ?? 0) -
          Number(closing.transferToCashAdmin ?? 0);
        return {
          id: closing.id,
          kind: 'DAILY_CLOSING' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: closing.shop.id,
          shopCode: closing.shop.code,
          shopName: closing.shop.name,
          requestedAt: closing.createdAt,
          requestedByName: closing.createdBy?.fullName ?? closing.createdBy?.username ?? null,
          title: `Daily Closing | ${closing.shop.code} | ${dayjs(closing.closingDate).format('DD MMM YYYY')}`,
          subtitle: `Closing ${Number(closing.closingAmount ?? 0).toFixed(2)} | MMM ${Number(closing.transferToMMM ?? 0).toFixed(2)} | MHM ${Number(closing.transferToMHM ?? 0).toFixed(2)} | Cash Admin ${Number(closing.transferToCashAdmin ?? 0).toFixed(2)} | Petty Cash ${pettyCashBalance.toFixed(2)}`,
          amount: Number(closing.closingAmount ?? 0),
          openRoute: '/finance',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...stockAdjustmentRequests.map((request) => {
        const meta = priorityMeta('STOCK_ADJUSTMENT');
        return {
          id: request.id,
          kind: 'STOCK_ADJUSTMENT' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Stock Adjustment | ${request.requestNo}`,
          subtitle: `${request.part.code} - ${request.part.name} | ${request.adjustmentType} ${request.quantity}${request.notes ? ` | ${request.notes}` : ''}`,
          amount: Number(request.quantity ?? 0),
          openRoute: '/inventory',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...bulkImportRequests.map((request) => {
        const meta = priorityMeta('BULK_INVENTORY_IMPORT');
        return {
          id: request.id,
          kind: 'BULK_INVENTORY_IMPORT' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Bulk Inventory Import | ${request.requestNo}`,
          subtitle: `Rows ${request.processedRows} | Parts ${request.requestedPartUpdates} | Stock ${request.requestedStockUpdates} | Unchanged ${request.unchangedRows}`,
          amount: Number(request.requestedStockUpdates ?? 0),
          openRoute: '/inventory',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...packageChangeRequests.map((request) => {
        const meta = priorityMeta('PACKAGE_CHANGE');
        return {
          id: request.id,
          kind: 'PACKAGE_CHANGE' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Package ${request.actionType} | ${request.packageCode}`,
          subtitle: `${request.packageName}${request.reason ? ` | ${request.reason}` : ''}`,
          amount: null,
          openRoute: '/inventory',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...reviewableLeaveApplications.map((application) => {
        const meta = priorityMeta('LEAVE_APPLICATION');
        const shortLeaveSuffix =
          application.leaveType === 'SHORT_LEAVE' ? ` | ${Number(application.shortLeaveHours ?? 0)} hrs` : '';
        return {
          id: application.id,
          kind: 'LEAVE_APPLICATION' as const,
          ...meta,
          ...reviewLaneMeta(application.approverLane, normalizedReviewerDesignation, isSystemAdmin),
          shopId: application.employee.shop.id,
          shopCode: application.employee.shop.code,
          shopName: application.employee.shop.name,
          requestedAt: application.createdAt,
          requestedByName: application.requestedBy?.fullName ?? application.requestedBy?.username ?? null,
          title: `Leave ${application.leaveType} | ${application.employee.employeeNo}`,
          subtitle: `${application.employee.fullName} | ${dayjs(application.leaveDate).format('DD MMM YYYY')} | ${application.reason}${shortLeaveSuffix}`,
          amount: null,
          openRoute: '/hr',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...genericApprovalRequests.map((request) => {
        const isShowroomPurchase = request.requestType === ApprovalRequestType.SHOWROOM_PURCHASE;
        const approvalKind: ApprovalKind = isShowroomPurchase ? 'SHOWROOM_PURCHASE' : 'HR_APPROVAL_REQUEST';
        const meta = priorityMeta(approvalKind);
        const payloadPreview =
          request.payload && typeof request.payload === 'object'
            ? Object.entries(request.payload as Record<string, unknown>)
                .slice(0, 3)
                .map(([key, value]) => `${key}: ${value}`)
                .join(', ')
            : null;
        return {
          id: request.id,
          kind: approvalKind,
          ...meta,
          reviewScope: isShowroomPurchase ? ('SHOP' as const) : ('DIRECT' as const),
          ownedByCurrentUser: !isShowroomPurchase && Boolean(userEmployeeId && request.assignedToEmpId === userEmployeeId),
          reviewScopeLabel: isShowroomPurchase ? '3S SHOP' : request.assignedToEmpId ? 'DIRECT ASSIGNMENT' : null,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.createdAt,
          requestedByName:
            request.requestedByEmp?.fullName ??
            request.requestedByUser?.fullName ??
            request.requestedByUser?.username ??
            null,
          title: isShowroomPurchase ? `3S Purchase Approval | ${request.requestNo}` : `Approval ${request.requestType} | ${request.requestNo}`,
          subtitle: [request.reason, payloadPreview].filter(Boolean).join(' | ') || 'Approval request pending review',
          amount: null,
          openRoute: isShowroomPurchase
            ? '/showroom'
            : request.requestType === ApprovalRequestType.COST_PRICE_UPDATE
              ? '/purchases'
              : '/hr',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...purchaseCancellationRequests.map((request) => {
        const meta = priorityMeta('PURCHASE_CANCELLATION');
        return {
          id: request.id,
          kind: 'PURCHASE_CANCELLATION' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Purchase Cancel | ${request.orderNo}`,
          subtitle: `${request.summary || 'Purchase order cancellation'} | Reason: ${request.reason}`,
          amount: Number(request.totalAmount ?? 0),
          openRoute: '/purchases',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 5
        };
      }),
      ...purchaseReturnRequests.map((request) => {
        const meta = priorityMeta('PURCHASE_RETURN');
        const requestedQty = request.items.reduce((sum, item) => sum + Number(item.requestedQty ?? 0), 0);
        return {
          id: request.id,
          kind: 'PURCHASE_RETURN' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Purchase Return | ${request.orderNo}`,
          subtitle: `${request.summary || 'Supplier return request'} | Qty ${requestedQty} | Reason: ${request.reason}`,
          amount: Number(request.requestAmount ?? 0),
          openRoute: '/purchases',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 5
        };
      }),
      ...voucherCancellationRequests.map((request) => {
        const meta = priorityMeta('VOUCHER_CANCELLATION');
        return {
          id: request.id,
          kind: 'VOUCHER_CANCELLATION' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Voucher Cancel | ${request.voucherNo}`,
          subtitle: `${request.summary || request.reason} | Reason: ${request.reason}`,
          amount: Number(request.amount ?? 0),
          openRoute: '/finance',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 5
        };
      }),
      ...creditSaleVoidRequests.map((request) => {
        const meta = priorityMeta('CREDIT_SALE_VOID');
        return {
          id: request.id,
          kind: 'CREDIT_SALE_VOID' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Credit Sale Void | ${request.invoiceNo}`,
          subtitle: `${request.summary || 'Manual credit sale invoice'} | B# ${request.manualBookNo ?? '-'} / P# ${request.manualPageNo ?? '-'} | Reason: ${request.reason}`,
          amount: Number(request.netTotal ?? 0),
          openRoute: '/sales',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 5
        };
      }),
      ...transfers.map((request) => {
        const meta = priorityMeta('TRANSFER_REQUEST');
        return {
          id: request.id,
          kind: 'TRANSFER_REQUEST' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.toShop.id,
          shopCode: request.toShop.code,
          shopName: request.toShop.name,
          requestedAt: request.requestDate,
          requestedByName: request.createdBy?.fullName ?? request.createdBy?.username ?? null,
          title: `Transfer ${request.requestNo}`,
          subtitle: `${request.fromShop.code} -> ${request.toShop.code} | ${request.items.length} items waiting for supplier review`,
          amount: request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0),
          openRoute: '/transfers',
          notePolicy: 'OPTIONAL' as const,
          noteMinLength: 0,
          context: {
            transferItems: request.items.map((item) => ({
              partId: item.partId,
              partCode: item.part.code,
              quantityRequested: item.quantityRequested
            }))
          }
        };
      }),
      ...saleReturns.map((request) => {
        const meta = priorityMeta('SALE_RETURN');
        const customerName = request.sale.customer?.businessName?.trim() || request.sale.customer?.fullName?.trim() || 'Walk-in Customer';
        const totalQty = request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0);
        return {
          id: request.id,
          kind: 'SALE_RETURN' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.requestedAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Return ${request.requestNo} | ${request.sale.invoiceNo}`,
          subtitle: `${customerName} | ${totalQty} qty across ${request.items.length} line(s)`,
          amount: totalQty,
          openRoute: '/sales',
          notePolicy: 'REJECT_REQUIRED' as const,
          noteMinLength: 5
        };
      }),
      ...customerDeletes.map((request) => {
        const meta = priorityMeta('CUSTOMER_DELETE');
        const customerName = request.customer?.businessName?.trim() || request.customer?.fullName?.trim() || 'Customer record';
        return {
          id: request.id,
          kind: 'CUSTOMER_DELETE' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.createdAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Customer Delete | ${customerName}`,
          subtitle: request.reason,
          openRoute: '/customers',
          notePolicy: 'OPTIONAL' as const,
          noteMinLength: 0
        };
      }),
      ...productDeletes.map((request) => {
        const meta = priorityMeta('PRODUCT_DELETE');
        return {
          id: request.id,
          kind: 'PRODUCT_DELETE' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: request.shop.id,
          shopCode: request.shop.code,
          shopName: request.shop.name,
          requestedAt: request.createdAt,
          requestedByName: request.requestedBy?.fullName ?? request.requestedBy?.username ?? null,
          title: `Product Delete | ${request.part?.code ?? 'Product'}`,
          subtitle: request.part?.name ? `${request.part.name} | ${request.reason}` : request.reason,
          openRoute: '/inventory',
          notePolicy: 'OPTIONAL' as const,
          noteMinLength: 0
        };
      }),
      ...warrantyClaims.map((claim) => {
        const meta = priorityMeta('WARRANTY_CLAIM');
        const customerName =
          claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
        const partLabel = claim.warranty.part?.code
          ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
          : 'Warranty item';
        return {
          id: claim.id,
          kind: 'WARRANTY_CLAIM' as const,
          ...meta,
          ...warrantyReviewMeta,
          shopId: claim.warranty.shop.id,
          shopCode: claim.warranty.shop.code,
          shopName: claim.warranty.shop.name,
          requestedAt: claim.claimDate,
          requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
          title: `Warranty Claim ${claim.claimNo}`,
          subtitle: `${customerName} | ${partLabel} | Qty ${claim.quantityClaimed}`,
          amount: Number(claim.quantityClaimed ?? 0),
          openRoute: '/warranty',
          notePolicy: 'ALWAYS_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...ahlClaims.map((claim) => {
        const meta = priorityMeta('AHL_REVIEW');
        const customerName =
          claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
        const partLabel = claim.warranty.part?.code
          ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
          : 'Warranty item';
        return {
          id: claim.id,
          kind: 'AHL_REVIEW' as const,
          ...meta,
          ...warrantyReviewMeta,
          shopId: claim.warranty.shop.id,
          shopCode: claim.warranty.shop.code,
          shopName: claim.warranty.shop.name,
          requestedAt: claim.claimDate,
          requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
          title: `AHL Review ${claim.claimNo} | ${claim.ahlSubmission?.ahlNo ?? '-'}`,
          subtitle: `${customerName} | ${partLabel} | Claimed ${claim.quantityClaimed}`,
          amount: Number(claim.quantityClaimed ?? 0),
          openRoute: '/warranty',
          notePolicy: 'ALWAYS_REQUIRED' as const,
          noteMinLength: 3,
          context: {
            ahlSubmissionId: claim.ahlSubmissionId ?? undefined,
            quantityClaimed: Number(claim.quantityClaimed ?? 0)
          }
        };
      }),
    ])
      .sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.escalationRank !== second.escalationRank) {
          return first.escalationRank - second.escalationRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      })
      .slice(0, limit);

    res.json({
      generatedAt: new Date(),
      summary: approvalSummary(items),
      items
    });
  })
);

dashboardRouter.get(
  '/reminders',
  validateQuery(remindersQuerySchema),
  asyncHandler(async (req, res) => {
    const { limit } = req.query as z.infer<typeof remindersQuerySchema>;
    const result = await loadDashboardReminderFeed(req.user as DashboardRouteUser | undefined, limit);
    res.json(result);
  })
);

dashboardRouter.patch(
  '/reminders/snooze',
  validateBody(reminderSnoozeSchema),
  asyncHandler(async (req, res) => {
    const { reminderKey, snoozedUntil, reason } = req.body as z.infer<typeof reminderSnoozeSchema>;
    const reminder = await loadDashboardReminderByKey(req.user as DashboardRouteUser | undefined, reminderKey);
    if (!reminder) {
      throw new HttpError(404, 'Reminder was not found or no longer needs attention.');
    }

    const nextSnoozedUntil = dayjs(snoozedUntil);
    if (!nextSnoozedUntil.isValid() || !nextSnoozedUntil.isAfter(dayjs())) {
      throw new HttpError(400, 'Choose a future time for snoozing this reminder.');
    }

    const workflow = await prisma.dashboardReminderWorkflow.upsert({
      where: {
        userId_notificationKey: {
          userId: req.user?.id ?? '__none__',
          notificationKey: reminderKey
        }
      },
      create: {
        userId: req.user?.id ?? '__none__',
        notificationKey: reminderKey,
        shopId: reminder.shopId ?? null,
        kind: reminder.kind,
        status: DashboardReminderWorkflowStatus.SNOOZED,
        snoozedAt: new Date(),
        snoozedUntil: nextSnoozedUntil.toDate(),
        snoozeReason: reason?.trim() || null
      },
      update: {
        status: DashboardReminderWorkflowStatus.SNOOZED,
        snoozedAt: new Date(),
        snoozedUntil: nextSnoozedUntil.toDate(),
        snoozeReason: reason?.trim() || null,
        dismissedAt: null,
        dismissalNote: null
      }
    });

    await audit(prisma, {
      shopId: reminder.shopId ?? undefined,
      userId: req.user?.id,
      action: 'DASHBOARD_REMINDER_SNOOZED',
      entity: 'dashboard_reminder_workflow',
      entityId: workflow.id,
      details: {
        reminderKey,
        kind: reminder.kind,
        snoozedUntil: workflow.snoozedUntil?.toISOString() ?? null,
        reason: workflow.snoozeReason ?? null
      }
    });

    res.json({
      notificationKey: workflow.notificationKey,
      status: workflow.status,
      snoozedUntil: workflow.snoozedUntil
    });
  })
);

dashboardRouter.patch(
  '/reminders/dismiss',
  validateBody(reminderDismissSchema),
  asyncHandler(async (req, res) => {
    const { reminderKey, note } = req.body as z.infer<typeof reminderDismissSchema>;
    const reminder = await loadDashboardReminderByKey(req.user as DashboardRouteUser | undefined, reminderKey);
    if (!reminder) {
      throw new HttpError(404, 'Reminder was not found or no longer needs attention.');
    }

    const workflow = await prisma.dashboardReminderWorkflow.upsert({
      where: {
        userId_notificationKey: {
          userId: req.user?.id ?? '__none__',
          notificationKey: reminderKey
        }
      },
      create: {
        userId: req.user?.id ?? '__none__',
        notificationKey: reminderKey,
        shopId: reminder.shopId ?? null,
        kind: reminder.kind,
        status: DashboardReminderWorkflowStatus.DISMISSED,
        dismissedAt: new Date(),
        dismissalNote: note?.trim() || null
      },
      update: {
        status: DashboardReminderWorkflowStatus.DISMISSED,
        dismissedAt: new Date(),
        dismissalNote: note?.trim() || null,
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null
      }
    });

    await audit(prisma, {
      shopId: reminder.shopId ?? undefined,
      userId: req.user?.id,
      action: 'DASHBOARD_REMINDER_DISMISSED',
      entity: 'dashboard_reminder_workflow',
      entityId: workflow.id,
      details: {
        reminderKey,
        kind: reminder.kind,
        note: workflow.dismissalNote ?? null
      }
    });

    res.json({
      notificationKey: workflow.notificationKey,
      status: workflow.status,
      dismissedAt: workflow.dismissedAt
    });
  })
);

dashboardRouter.patch(
  '/reminders/reopen',
  validateBody(reminderReopenSchema),
  asyncHandler(async (req, res) => {
    const { reminderKey } = req.body as z.infer<typeof reminderReopenSchema>;
    const reminder = await loadDashboardReminderByKey(req.user as DashboardRouteUser | undefined, reminderKey);
    if (!reminder) {
      throw new HttpError(404, 'Reminder was not found or no longer needs attention.');
    }

    const workflow = await prisma.dashboardReminderWorkflow.upsert({
      where: {
        userId_notificationKey: {
          userId: req.user?.id ?? '__none__',
          notificationKey: reminderKey
        }
      },
      create: {
        userId: req.user?.id ?? '__none__',
        notificationKey: reminderKey,
        shopId: reminder.shopId ?? null,
        kind: reminder.kind,
        status: DashboardReminderWorkflowStatus.OPEN
      },
      update: {
        status: DashboardReminderWorkflowStatus.OPEN,
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null,
        dismissedAt: null,
        dismissalNote: null
      }
    });

    await audit(prisma, {
      shopId: reminder.shopId ?? undefined,
      userId: req.user?.id,
      action: 'DASHBOARD_REMINDER_REOPENED',
      entity: 'dashboard_reminder_workflow',
      entityId: workflow.id,
      details: {
        reminderKey,
        kind: reminder.kind
      }
    });

    res.json({
      notificationKey: workflow.notificationKey,
      status: workflow.status
    });
  })
);

dashboardRouter.get(
  '/approval-duplicates',
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      res.status(403).json({ message: 'Approval cleanup is available only to System Admin' });
      return;
    }

    const groups = await loadApprovalDuplicateGroups();

    res.json({
      generatedAt: new Date(),
      summary: approvalDuplicateSummary(groups),
      groups
    });
  })
);

dashboardRouter.post(
  '/approval-duplicates/cleanup',
  validateBody(duplicateCleanupSchema),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      res.status(403).json({ message: 'Approval cleanup is available only to System Admin' });
      return;
    }

    const { groupKey, keepRequestId, closeRequestIds, reviewNotes } = req.body as z.infer<typeof duplicateCleanupSchema>;
    const groups = await loadApprovalDuplicateGroups();
    const group = groups.find((entry) => entry.groupKey === groupKey);

    if (!group) {
      throw new HttpError(404, 'Approval cleanup group was not found or no longer needs cleanup.');
    }

    const groupRequestIds = new Set(group.items.map((item) => item.requestId));
    if (!groupRequestIds.has(keepRequestId)) {
      throw new HttpError(400, 'Keep request was not found in the selected cleanup group.');
    }

    const expectedCloseIds = group.items
      .map((item) => item.requestId)
      .filter((requestId) => requestId !== keepRequestId)
      .sort();
    const normalizedCloseIds = Array.from(new Set(closeRequestIds)).sort();

    if (
      expectedCloseIds.length !== normalizedCloseIds.length ||
      expectedCloseIds.some((requestId, index) => requestId !== normalizedCloseIds[index])
    ) {
      throw new HttpError(400, 'Cleanup must close every duplicate/conflicting request except the single request you keep.');
    }

    const keepItem = group.items.find((item) => item.requestId === keepRequestId);
    const closeItems = group.items.filter((item) => normalizedCloseIds.includes(item.requestId));
    const cleanupNote = `Admin duplicate cleanup: kept ${keepItem?.title ?? keepRequestId}. ${reviewNotes.trim()}`;

    const result = await prisma.$transaction(async (tx) => {
      for (const item of closeItems) {
        if (item.requestKind === 'VOUCHER_CANCELLATION') {
          const request = await tx.voucherCancellationRequest.findUnique({
            where: { id: item.requestId }
          });

          if (!request || request.status !== VoucherCancellationStatus.REQUESTED) {
            throw new HttpError(409, `${item.title} is no longer pending and cannot be cleaned up.`);
          }

          await tx.voucherCancellationRequest.update({
            where: { id: item.requestId },
            data: {
              status: VoucherCancellationStatus.REJECTED,
              reviewNotes: cleanupNote,
              reviewedAt: new Date(),
              reviewedById: req.user?.id
            }
          });

          await audit(tx, {
            shopId: request.shopId,
            userId: req.user?.id,
            action: 'CLEANUP_REJECT',
            entity: 'VoucherCancellationRequest',
            entityId: request.id,
            details: {
              groupKey,
              keptRequestId: keepRequestId,
              reviewNotes: cleanupNote
            }
          });
          continue;
        }

        if (item.requestKind === 'CREDIT_SALE_VOID') {
          const request = await tx.creditSaleVoidRequest.findUnique({
            where: { id: item.requestId }
          });

          if (!request || request.status !== CreditSaleVoidRequestStatus.REQUESTED) {
            throw new HttpError(409, `${item.title} is no longer pending and cannot be cleaned up.`);
          }

          await tx.creditSaleVoidRequest.update({
            where: { id: item.requestId },
            data: {
              status: CreditSaleVoidRequestStatus.REJECTED,
              reviewNotes: cleanupNote,
              reviewedAt: new Date(),
              reviewedById: req.user?.id
            }
          });

          await audit(tx, {
            shopId: request.shopId,
            userId: req.user?.id,
            action: 'CLEANUP_REJECT',
            entity: 'CreditSaleVoidRequest',
            entityId: request.id,
            details: {
              groupKey,
              keptRequestId: keepRequestId,
              reviewNotes: cleanupNote
            }
          });
          continue;
        }

        if (item.requestKind === 'SALE_RETURN') {
          const request = await tx.saleReturnRequest.findUnique({
            where: { id: item.requestId }
          });

          if (!request || request.status !== SaleReturnRequestStatus.REQUESTED) {
            throw new HttpError(409, `${item.title} is no longer pending and cannot be cleaned up.`);
          }

          await tx.saleReturnRequest.update({
            where: { id: item.requestId },
            data: {
              status: SaleReturnRequestStatus.REJECTED,
              reviewNotes: cleanupNote,
              reviewedAt: new Date(),
              reviewedById: req.user?.id
            }
          });

          await audit(tx, {
            shopId: request.shopId,
            userId: req.user?.id,
            action: 'CLEANUP_REJECT',
            entity: 'SaleReturnRequest',
            entityId: request.id,
            details: {
              groupKey,
              keptRequestId: keepRequestId,
              reviewNotes: cleanupNote
            }
          });
          continue;
        }

        const deleteRequest = await tx.deleteRequest.findUnique({
          where: { id: item.requestId }
        });

        if (!deleteRequest || deleteRequest.status !== DeleteRequestStatus.REQUESTED) {
          throw new HttpError(409, `${item.title} is no longer pending and cannot be cleaned up.`);
        }

        await tx.deleteRequest.update({
          where: { id: item.requestId },
          data: {
            status: DeleteRequestStatus.REJECTED,
            reviewNotes: cleanupNote,
            reviewedAt: new Date(),
            reviewedById: req.user?.id
          }
        });

        await audit(tx, {
          shopId: deleteRequest.shopId,
          userId: req.user?.id,
          action: 'CLEANUP_REJECT',
          entity: 'DeleteRequest',
          entityId: deleteRequest.id,
          details: {
            groupKey,
            keptRequestId: keepRequestId,
            reviewNotes: cleanupNote
          }
        });
      }

      await audit(tx, {
        userId: req.user?.id,
        action: 'APPROVAL_DUPLICATE_CLEANUP',
        entity: 'ApprovalCleanupGroup',
        entityId: groupKey,
        details: {
          groupKey,
          keepRequestId,
          closedRequestIds: normalizedCloseIds,
          reviewNotes: cleanupNote
        }
      });

      return {
        groupKey,
        keptRequestId: keepRequestId,
        closedRequestIds: normalizedCloseIds,
        closedCount: normalizedCloseIds.length
      };
    });

    res.json(result);
  })
);

dashboardRouter.get(
  '/warranty-review-queue',
  validateQuery(approvalsQuerySchema),
  asyncHandler(async (req, res) => {
    const { limit } = req.query as z.infer<typeof approvalsQuerySchema>;
    const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
    const accessibleShopIds = req.user?.shopIds ?? [];
    const isWarrantyManagerReviewer = isWarrantyManagerDesignation(req.user?.employeeProfile?.designation);
    const canReviewWarrantyClaims =
      hasPermission(req.user, PERMISSIONS.WARRANTY_MANAGE) &&
      (isSystemAdmin || isWarrantyManagerReviewer);
    const canReviewAhl = canReviewWarrantyClaims;

    if (!canReviewWarrantyClaims && !canReviewAhl) {
      res.status(403).json({ message: 'Warranty review queue is available only on warranty approver logins' });
      return;
    }

    const warrantyManagerShopIds =
      canReviewWarrantyClaims || canReviewAhl
        ? await getShopsWithActiveWarrantyManagers(accessibleShopIds)
        : new Set<string>();
    const warrantyReviewShopIds = canReviewWarrantyClaims
      ? isSystemAdmin
        ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
        : accessibleShopIds
      : [];
    const ahlReviewShopIds = canReviewAhl
      ? isSystemAdmin
        ? accessibleShopIds.filter((shopId) => !warrantyManagerShopIds.has(shopId))
        : accessibleShopIds
      : [];

	    const [warrantyClaims, ahlClaims] = await Promise.all([
      canReviewWarrantyClaims
        ? prisma.warrantyClaim.findMany({
            where: {
              status: WarrantyClaimStatus.SUBMITTED,
              warranty: {
                shopId: { in: warrantyReviewShopIds }
              }
            },
            include: {
              createdBy: { select: { username: true, fullName: true } },
              warranty: {
                select: {
                  shop: { select: { id: true, code: true, name: true } },
                  customer: { select: { businessName: true, fullName: true } },
                  part: { select: { code: true, name: true } }
                }
              }
            },
            orderBy: [{ claimDate: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canReviewAhl
        ? prisma.warrantyClaim.findMany({
            where: {
              status: { in: [WarrantyClaimStatus.AHL_SUBMITTED, WarrantyClaimStatus.AHL_PARTIAL] },
              warranty: {
                shopId: { in: ahlReviewShopIds }
              }
            },
            include: {
              ahlSubmission: { select: { id: true, ahlNo: true } },
              createdBy: { select: { username: true, fullName: true } },
              warranty: {
                select: {
                  shop: { select: { id: true, code: true, name: true } },
                  customer: { select: { businessName: true, fullName: true } },
                  part: { select: { code: true, name: true } }
                }
              }
            },
            orderBy: [{ claimDate: 'asc' }],
            take: limit
          })
	        : Promise.resolve([])
	    ]);
	    const shopReviewMeta = {
	      reviewScope: 'SHOP' as const,
	      ownedByCurrentUser: false,
	      reviewScopeLabel: null
	    };

	    const items: DashboardApprovalItem[] = applyApprovalEscalation([
      ...warrantyClaims.map((claim) => {
        const meta = priorityMeta('WARRANTY_CLAIM');
        const customerName =
          claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
        const partLabel = claim.warranty.part?.code
          ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
          : 'Warranty item';
        return {
          id: claim.id,
          kind: 'WARRANTY_CLAIM' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: claim.warranty.shop.id,
          shopCode: claim.warranty.shop.code,
          shopName: claim.warranty.shop.name,
          requestedAt: claim.claimDate,
          requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
          title: `Warranty Claim ${claim.claimNo}`,
          subtitle: `${customerName} | ${partLabel} | Qty ${claim.quantityClaimed}`,
          amount: Number(claim.quantityClaimed ?? 0),
          openRoute: '/warranty',
          notePolicy: 'ALWAYS_REQUIRED' as const,
          noteMinLength: 3
        };
      }),
      ...ahlClaims.map((claim) => {
        const meta = priorityMeta('AHL_REVIEW');
        const customerName =
          claim.warranty.customer?.businessName?.trim() || claim.warranty.customer?.fullName?.trim() || 'Customer';
        const partLabel = claim.warranty.part?.code
          ? `${claim.warranty.part.code} - ${claim.warranty.part.name ?? 'Part'}`
          : 'Warranty item';
        return {
          id: claim.id,
          kind: 'AHL_REVIEW' as const,
          ...meta,
          ...shopReviewMeta,
          shopId: claim.warranty.shop.id,
          shopCode: claim.warranty.shop.code,
          shopName: claim.warranty.shop.name,
          requestedAt: claim.claimDate,
          requestedByName: claim.createdBy?.fullName ?? claim.createdBy?.username ?? null,
          title: `AHL Review ${claim.claimNo} | ${claim.ahlSubmission?.ahlNo ?? '-'}`,
          subtitle: `${customerName} | ${partLabel} | Claimed ${claim.quantityClaimed}`,
          amount: Number(claim.quantityClaimed ?? 0),
          openRoute: '/warranty',
          notePolicy: 'ALWAYS_REQUIRED' as const,
          noteMinLength: 3,
          context: {
            ahlSubmissionId: claim.ahlSubmissionId ?? undefined,
            quantityClaimed: Number(claim.quantityClaimed ?? 0)
          }
        };
      })
    ])
      .sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.escalationRank !== second.escalationRank) {
          return first.escalationRank - second.escalationRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      })
      .slice(0, limit);

    res.json({
      generatedAt: new Date(),
      summary: approvalSummary(items),
      items
    });
  })
);

dashboardRouter.get(
  '/exceptions',
  validateQuery(dashboardExceptionQuerySchema),
  asyncHandler(async (req, res) => {
    const { from, to, shopIds, limit } = req.query as z.infer<typeof dashboardExceptionQuerySchema>;
    const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
    const canReviewEmployeeDocuments = hasPermission(req.user, PERMISSIONS.HR_MANAGE);
    const accessibleShopIds = req.user?.shopIds ?? [];
    const requestedShopIds = Array.from(new Set((shopIds ?? []).filter(Boolean)));

    if (!isSystemAdmin) {
      const unauthorizedShopIds = requestedShopIds.filter((shopId) => !accessibleShopIds.includes(shopId));
      if (unauthorizedShopIds.length > 0) {
        throw new HttpError(403, 'Exception Center scope includes a shop you cannot access.');
      }
    }

    const scopedShopIds =
      requestedShopIds.length > 0 ? requestedShopIds : isSystemAdmin ? accessibleShopIds : accessibleShopIds;
    if (!scopedShopIds.length) {
      res.json({
        generatedAt: new Date(),
        summary: exceptionSummary([]),
        items: []
      });
      return;
    }

    const { start, end } = resolveDashboardRange(from, to);
    const today = dayjs().startOf('day').toDate();
    await prisma.dashboardExceptionWorkflow.updateMany({
      where: {
        status: DashboardExceptionWorkflowStatus.SNOOZED,
        snoozedUntil: { lte: new Date() }
      },
      data: {
        status: DashboardExceptionWorkflowStatus.OPEN,
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null
      }
    });
    const shops = await prisma.shop.findMany({
      where: { id: { in: scopedShopIds } },
      select: {
        id: true,
        code: true,
        name: true
      },
      orderBy: { code: 'asc' }
    });

    const shopMap = new Map(shops.map((shop) => [shop.id, shop]));
    const [
      waitingBillJobs,
      lowStockRows,
      purchaseOrders,
      transferRequests,
      employeeDocumentRiskEmployees
    ] = await Promise.all([
      prisma.serviceJob.findMany({
        where: {
          shopId: { in: scopedShopIds },
          status: ServiceJobStatus.WAITING_BILL
        },
        include: {
          shop: { select: { id: true, code: true, name: true } },
          customer: { select: { businessName: true, fullName: true } }
        },
        orderBy: [{ updatedAt: 'asc' }],
        take: Math.max(limit * 3, 30)
      }),
      prisma.inventoryStock.findMany({
        where: {
          shopId: { in: scopedShopIds },
          part: {
            reorderLevel: { gt: 0 },
            isArchived: false
          }
        },
        include: {
          shop: { select: { id: true, code: true, name: true } },
          part: {
            select: {
              id: true,
              code: true,
              name: true,
              reorderLevel: true
            }
          }
        },
        orderBy: [{ updatedAt: 'asc' }],
        take: Math.max(limit * 4, 40)
      }),
      prisma.purchaseOrder.findMany({
        where: {
          shopId: { in: scopedShopIds },
          status: { in: [PurchaseOrderStatus.SUBMITTED, PurchaseOrderStatus.PARTIALLY_RECEIVED] },
          submittedAt: { not: null },
          orderDate: { gte: start, lte: end }
        },
        include: {
          shop: { select: { id: true, code: true, name: true } },
          supplier: { select: { code: true, name: true } },
          items: {
            select: {
              quantity: true,
              receivedQty: true
            }
          }
        },
        orderBy: [{ submittedAt: 'asc' }],
        take: Math.max(limit * 4, 40)
      }),
      prisma.interShopRequest.findMany({
        where: {
          OR: [{ fromShopId: { in: scopedShopIds } }, { toShopId: { in: scopedShopIds } }],
          status: { in: [InterShopRequestStatus.REQUESTED, InterShopRequestStatus.APPROVED, InterShopRequestStatus.DISPATCHED] },
          requestDate: { gte: start, lte: end }
        },
        include: {
          fromShop: { select: { id: true, code: true, name: true } },
          toShop: { select: { id: true, code: true, name: true } },
          items: {
            select: {
              quantityRequested: true,
              quantityApproved: true,
              quantityDispatched: true,
              quantityReceived: true
            }
          }
        },
        orderBy: [{ requestDate: 'asc' }],
        take: Math.max(limit * 3, 30)
      }),
      canReviewEmployeeDocuments
        ? prisma.employee.findMany({
            where: {
              shopId: { in: scopedShopIds },
              isActive: true
            },
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              department: true,
              designation: true,
              compensationType: true,
              cnicExpiryDate: true,
              createdAt: true,
              updatedAt: true,
              shop: { select: { id: true, code: true, name: true } },
              documents: {
                select: {
                  id: true,
                  documentType: true,
                  title: true,
                  fileName: true,
                  expiryDate: true,
                  createdAt: true
                }
              }
            },
            orderBy: [{ fullName: 'asc' }]
          })
        : Promise.resolve([])
    ]);

    const attendanceItems: DashboardExceptionItem[] = (
      await Promise.all(
        shops.map(async (shop) => {
          const control = await getAttendanceDayControl(prisma, shop.id, today);
          const gate = buildAttendanceDayGate({
            shop,
            attendanceDate: today,
            control
          });
          if (gate.readyForOperations) {
            return null;
          }
          const meta = exceptionKindMeta('ATTENDANCE_PENDING');
          return {
            id: `attendance:${shop.id}:${dayjs(today).format('YYYY-MM-DD')}`,
            kind: 'ATTENDANCE_PENDING' as const,
            ...exceptionPriorityMeta('HIGH'),
            bucket: meta.bucket,
            shopId: shop.id,
            shopCode: shop.code,
            shopName: shop.name,
            title: `Attendance pending | ${shop.code}`,
            subtitle: gate.blockingMessage,
            ageLabel: gate.openedAt ? formatExceptionAgeLabel(gate.openedAt) : null,
            metricLabel: gate.submissionDeadlineLabel ? `Submit by ${gate.submissionDeadlineLabel}` : null,
            actionLabel: meta.actionLabel,
            ownerLabel: meta.ownerLabel,
            openRoute: `/hr?shopId=${encodeURIComponent(shop.id)}&attendanceDate=${dayjs(today).format('YYYY-MM-DD')}`
          };
        })
      )
    ).filter(Boolean) as DashboardExceptionItem[];

    const serviceBillingItems = waitingBillJobs
      .map((job) => {
        const referenceTime = job.inspectionDoneAt ?? job.inspectionAt ?? job.updatedAt ?? job.openedAt;
        const waitingMinutes = Math.max(0, dayjs().diff(referenceTime, 'minute'));
        if (waitingMinutes < 60) {
          return null;
        }
        const priority = waitingMinutes >= 180 ? 'HIGH' : 'MEDIUM';
        const customerName =
          job.customer?.businessName?.trim() || job.customer?.fullName?.trim() || 'Customer';
        const meta = exceptionKindMeta('SERVICE_BILLING_OVERDUE');
        return {
          id: `service-waiting-bill:${job.id}`,
          kind: 'SERVICE_BILLING_OVERDUE' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: job.shop.id,
          shopCode: job.shop.code,
          shopName: job.shop.name,
          title: `Billing overdue | ${job.jobNo}`,
          subtitle: `${customerName} | ${job.vehicleRegistrationNo || job.vehicleEngineNo || job.vehicleChassisNo || 'Vehicle pending bill'} | ${Number(job.grandTotal ?? 0).toFixed(2)}`,
          ageLabel: formatExceptionAgeLabel(referenceTime),
          metricLabel: `${waitingMinutes} min waiting`,
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/services?jobId=${encodeURIComponent(job.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const lowStockItems = lowStockRows
      .filter((row) => !String(row.part.code || '').startsWith('99999'))
      .map((row) => {
        const availableQty = Number(row.quantity ?? 0) - Number(row.reserved ?? 0);
        if (availableQty > Number(row.part.reorderLevel ?? 0)) {
          return null;
        }
        const priority = availableQty <= 0 ? 'HIGH' : 'MEDIUM';
        const meta = exceptionKindMeta('LOW_STOCK_RISK');
        return {
          id: `low-stock:${row.shopId}:${row.part.id}`,
          kind: 'LOW_STOCK_RISK' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: row.shop.id,
          shopCode: row.shop.code,
          shopName: row.shop.name,
          title: `Low stock | ${row.part.code}`,
          subtitle: `${row.part.name} | Reorder ${Number(row.part.reorderLevel ?? 0)} | Reserved ${Number(row.reserved ?? 0)}`,
          ageLabel: formatExceptionAgeLabel(row.updatedAt),
          metricLabel: `Available ${availableQty}`,
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/inventory?partId=${encodeURIComponent(row.part.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const purchaseDelayItems = purchaseOrders
      .map((order) => {
        const pendingQty = order.items.reduce(
          (sum, item) => sum + Math.max(Number(item.quantity ?? 0) - Number(item.receivedQty ?? 0), 0),
          0
        );
        if (pendingQty <= 0 || !order.submittedAt) {
          return null;
        }
        const submittedAt = dayjs(order.submittedAt);
        const ageDays = Math.max(0, dayjs().diff(submittedAt, 'day'));
        if (ageDays < 2) {
          return null;
        }
        const priority = ageDays >= 7 ? 'HIGH' : 'MEDIUM';
        const meta = exceptionKindMeta('PURCHASE_RECEIVE_DELAY');
        return {
          id: `purchase-delay:${order.id}`,
          kind: 'PURCHASE_RECEIVE_DELAY' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: order.shop.id,
          shopCode: order.shop.code,
          shopName: order.shop.name,
          title: `Pending receive | ${order.orderNo}`,
          subtitle: `${order.supplier.code} - ${order.supplier.name}${order.ahlOrderNo ? ` | AHL ${order.ahlOrderNo}` : ''}`,
          ageLabel: formatExceptionAgeLabel(order.submittedAt),
          metricLabel: `Pending qty ${pendingQty}`,
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/purchases?orderId=${encodeURIComponent(order.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const transferDelayItems = transferRequests
      .map((request) => {
        const referenceTime = request.dispatchedAt ?? request.approvedAt ?? request.requestDate;
        const ageHours = Math.max(0, dayjs().diff(referenceTime, 'hour'));
        if (ageHours < 24) {
          return null;
        }
        const priority =
          request.status === InterShopRequestStatus.DISPATCHED || ageHours >= 72 ? 'HIGH' : 'MEDIUM';
        const requestedQty = request.items.reduce((sum, item) => sum + Number(item.quantityRequested ?? 0), 0);
        const meta = exceptionKindMeta('TRANSFER_DELAY');
        return {
          id: `transfer-delay:${request.id}`,
          kind: 'TRANSFER_DELAY' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: request.toShop.id,
          shopCode: request.toShop.code,
          shopName: request.toShop.name,
          title: `Transfer delay | ${request.requestNo}`,
          subtitle: `${request.fromShop.code} -> ${request.toShop.code} | ${request.status}`,
          ageLabel: formatExceptionAgeLabel(referenceTime),
          metricLabel: `Qty ${requestedQty}`,
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/transfers?requestId=${encodeURIComponent(request.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const employeeDocumentItems = employeeDocumentRiskEmployees
      .map((employee) => {
        const summary = buildEmployeeDocumentRiskSummary(employee);
        if (summary.status === 'ok') {
          return null;
        }
        const priority =
          summary.status === 'expired' ? 'HIGH' : summary.status === 'missing' ? 'MEDIUM' : 'LOW';
        const meta = exceptionKindMeta('EMPLOYEE_DOCUMENT_RISK');
        const problemParts = [
          summary.expiredCount > 0 ? `${summary.expiredCount} expired` : null,
          summary.missingCount > 0 ? `${summary.missingCount} missing` : null,
          summary.expiringSoonCount > 0 ? `${summary.expiringSoonCount} expiring` : null
        ].filter(Boolean);
        const detailLabel = summary.items
          .filter((item) => item.status !== 'ok')
          .map((item) => `${item.label}: ${item.status === 'expiring_soon' ? 'expiring soon' : item.status}`)
          .join(' | ');

        return {
          id: `employee-docs:${employee.id}`,
          kind: 'EMPLOYEE_DOCUMENT_RISK' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: employee.shop.id,
          shopCode: employee.shop.code,
          shopName: employee.shop.name,
          title: `Employee docs | ${employee.employeeNo}`,
          subtitle: `${employee.fullName} | ${employee.designation} | ${detailLabel}`,
          ageLabel: formatExceptionAgeLabel(employee.updatedAt ?? employee.createdAt),
          metricLabel: problemParts.join(' | '),
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/hr?employeeId=${encodeURIComponent(employee.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const ahlExposureItems = purchaseOrders
      .filter((order) => Boolean(order.ahlOrderNo))
      .map((order) => {
        const pendingQty = order.items.reduce(
          (sum, item) => sum + Math.max(Number(item.quantity ?? 0) - Number(item.receivedQty ?? 0), 0),
          0
        );
        const netAmount = Math.max(Number(order.totalAmount ?? 0) - Number(order.returnedAmount ?? 0), 0);
        const payableAmount = Math.max(netAmount - Number(order.prepaymentAmount ?? 0), 0);
        if (pendingQty <= 0 && payableAmount <= 0) {
          return null;
        }
        const priority = pendingQty > 0 && payableAmount > 0 ? 'HIGH' : 'MEDIUM';
        const meta = exceptionKindMeta('AHL_EXPOSURE');
        return {
          id: `ahl-exposure:${order.id}`,
          kind: 'AHL_EXPOSURE' as const,
          ...exceptionPriorityMeta(priority),
          bucket: meta.bucket,
          shopId: order.shop.id,
          shopCode: order.shop.code,
          shopName: order.shop.name,
          title: `AHL position | ${order.ahlOrderNo}`,
          subtitle: `${order.orderNo} | ${order.supplier.code} - ${order.supplier.name}`,
          ageLabel: formatExceptionAgeLabel(order.submittedAt ?? order.orderDate),
          metricLabel: `Pending ${pendingQty} | Payable ${payableAmount.toFixed(2)}`,
          actionLabel: meta.actionLabel,
          ownerLabel: meta.ownerLabel,
          openRoute: `/purchases?orderId=${encodeURIComponent(order.id)}`
        };
      })
      .filter(Boolean) as DashboardExceptionItem[];

    const generatedItems = [
      ...attendanceItems,
      ...serviceBillingItems,
      ...lowStockItems,
      ...purchaseDelayItems,
      ...transferDelayItems,
      ...employeeDocumentItems,
      ...ahlExposureItems
    ] satisfies Array<
      Omit<DashboardExceptionItem, 'workflowStatus' | 'assignedTo' | 'snoozedUntil' | 'resolvedAt' | 'workflowNote'>
    >;

    const allItems = generatedItems
      .sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.bucket !== second.bucket) {
          return first.bucket.localeCompare(second.bucket);
        }
        return first.title.localeCompare(second.title);
      });

    const workflows = allItems.length
      ? await prisma.dashboardExceptionWorkflow.findMany({
          where: {
            exceptionKey: { in: allItems.map((item) => item.id) }
          },
          include: {
            assignedTo: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        })
      : [];

    const workflowState = applyExceptionWorkflowState(allItems, workflows);
    const openItems = workflowState.openItems.slice(0, limit);
    const snoozedItems = workflowState.snoozedItems.slice(0, limit);
    const resolvedItems = workflowState.resolvedItems.slice(0, limit);

    res.json({
      generatedAt: new Date(),
      summary: {
        ...exceptionSummary(workflowState.openItems),
        states: {
          OPEN: workflowState.openItems.length,
          SNOOZED: workflowState.snoozedItems.length,
          RESOLVED: workflowState.resolvedItems.length
        }
      },
      items: openItems,
      snoozedItems,
      resolvedItems
    });
  })
);

dashboardRouter.get(
  '/exceptions/owner-candidates',
  validateQuery(exceptionOwnerCandidatesQuerySchema),
  asyncHandler(async (req, res) => {
    const { exceptionKey, kind, shopId } = req.query as z.infer<typeof exceptionOwnerCandidatesQuerySchema>;
    assertExceptionWorkflowAccess(req.user, shopId);

    const candidates = await getExceptionOwnerCandidates(shopId, kind);
    res.json({
      exceptionKey,
      kind,
      shopId,
      candidates
    });
  })
);

dashboardRouter.patch(
  '/exceptions/assign',
  validateBody(exceptionAssignSchema),
  asyncHandler(async (req, res) => {
    const { exceptionKey, kind, shopId, assignedToUserId, note } = req.body as z.infer<typeof exceptionAssignSchema>;
    assertExceptionWorkflowAccess(req.user, shopId);

    const candidates = await getExceptionOwnerCandidates(shopId, kind);
    const assignee = candidates.find((candidate) => candidate.id === assignedToUserId);
    if (!assignee) {
      throw new HttpError(400, 'Selected owner cannot manage this exception.');
    }

    const workflow = await prisma.dashboardExceptionWorkflow.upsert({
      where: { exceptionKey },
      create: {
        exceptionKey,
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.OPEN,
        assignedToUserId,
        assignedAt: new Date(),
        assignedNote: note?.trim() || null,
        updatedById: req.user?.id
      },
      update: {
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.OPEN,
        assignedToUserId,
        assignedAt: new Date(),
        assignedNote: note?.trim() || null,
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null,
        updatedById: req.user?.id
      },
      include: {
        assignedTo: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'DASHBOARD_EXCEPTION_ASSIGNED',
      entity: 'dashboard_exception_workflow',
      entityId: workflow.id,
      details: {
        exceptionKey,
        kind,
        assignedToUserId,
        note: note?.trim() || null
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? undefined
    });

    res.json({
      ok: true,
      workflow: {
        id: workflow.id,
        exceptionKey: workflow.exceptionKey,
        status: workflow.status,
        assignedTo: serializeExceptionAssignee(workflow.assignedTo),
        assignedNote: workflow.assignedNote
      }
    });
  })
);

dashboardRouter.patch(
  '/exceptions/snooze',
  validateBody(exceptionSnoozeSchema),
  asyncHandler(async (req, res) => {
    const { exceptionKey, kind, shopId, snoozedUntil, reason } = req.body as z.infer<typeof exceptionSnoozeSchema>;
    assertExceptionWorkflowAccess(req.user, shopId);

    const snoozeAt = dayjs(snoozedUntil);
    if (!snoozeAt.isValid() || !snoozeAt.isAfter(dayjs())) {
      throw new HttpError(400, 'Choose a future time for snoozing this exception.');
    }

    const workflow = await prisma.dashboardExceptionWorkflow.upsert({
      where: { exceptionKey },
      create: {
        exceptionKey,
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.SNOOZED,
        snoozedUntil: snoozeAt.toDate(),
        snoozedAt: new Date(),
        snoozeReason: reason?.trim() || null,
        updatedById: req.user?.id
      },
      update: {
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.SNOOZED,
        snoozedUntil: snoozeAt.toDate(),
        snoozedAt: new Date(),
        snoozeReason: reason?.trim() || null,
        updatedById: req.user?.id
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'DASHBOARD_EXCEPTION_SNOOZED',
      entity: 'dashboard_exception_workflow',
      entityId: workflow.id,
      details: {
        exceptionKey,
        kind,
        snoozedUntil: snoozeAt.toISOString(),
        reason: reason?.trim() || null
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? undefined
    });

    res.json({
      ok: true,
      workflow: {
        id: workflow.id,
        exceptionKey: workflow.exceptionKey,
        status: workflow.status,
        snoozedUntil: workflow.snoozedUntil,
        snoozeReason: workflow.snoozeReason
      }
    });
  })
);

dashboardRouter.patch(
  '/exceptions/resolve',
  validateBody(exceptionResolveSchema),
  asyncHandler(async (req, res) => {
    const { exceptionKey, kind, shopId, note } = req.body as z.infer<typeof exceptionResolveSchema>;
    assertExceptionWorkflowAccess(req.user, shopId);

    const workflow = await prisma.dashboardExceptionWorkflow.upsert({
      where: { exceptionKey },
      create: {
        exceptionKey,
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.RESOLVED,
        resolvedAt: new Date(),
        resolvedById: req.user?.id,
        resolutionNote: note.trim(),
        updatedById: req.user?.id
      },
      update: {
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.RESOLVED,
        resolvedAt: new Date(),
        resolvedById: req.user?.id,
        resolutionNote: note.trim(),
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null,
        updatedById: req.user?.id
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'DASHBOARD_EXCEPTION_RESOLVED',
      entity: 'dashboard_exception_workflow',
      entityId: workflow.id,
      details: {
        exceptionKey,
        kind,
        resolutionNote: note.trim()
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? undefined
    });

    res.json({
      ok: true,
      workflow: {
        id: workflow.id,
        exceptionKey: workflow.exceptionKey,
        status: workflow.status,
        resolvedAt: workflow.resolvedAt,
        resolutionNote: workflow.resolutionNote
      }
    });
  })
);

dashboardRouter.patch(
  '/exceptions/reopen',
  validateBody(exceptionReopenSchema),
  asyncHandler(async (req, res) => {
    const { exceptionKey, kind, shopId } = req.body as z.infer<typeof exceptionReopenSchema>;
    assertExceptionWorkflowAccess(req.user, shopId);

    const workflow = await prisma.dashboardExceptionWorkflow.upsert({
      where: { exceptionKey },
      create: {
        exceptionKey,
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.OPEN,
        updatedById: req.user?.id
      },
      update: {
        kind,
        shopId,
        status: DashboardExceptionWorkflowStatus.OPEN,
        snoozedUntil: null,
        snoozedAt: null,
        snoozeReason: null,
        resolvedAt: null,
        resolvedById: null,
        resolutionNote: null,
        updatedById: req.user?.id
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'DASHBOARD_EXCEPTION_REOPENED',
      entity: 'dashboard_exception_workflow',
      entityId: workflow.id,
      details: {
        exceptionKey,
        kind
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent') ?? undefined
    });

    res.json({
      ok: true,
      workflow: {
        id: workflow.id,
        exceptionKey: workflow.exceptionKey,
        status: workflow.status
      }
    });
  })
);

dashboardRouter.get(
  '/admin',
  validateQuery(dashboardAdminQuerySchema),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      res.status(403).json({ message: 'System Admin access required' });
      return;
    }

    const { from, to, shopIds } = req.query as z.infer<typeof dashboardAdminQuerySchema>;
    const { start, end } = resolveDashboardRange(from, to);
    const requestedShopIds = Array.from(new Set((shopIds ?? []).filter(Boolean)));

    const shops = await prisma.shop.findMany({
      where: requestedShopIds.length ? { id: { in: requestedShopIds } } : undefined,
      select: {
        id: true,
        code: true,
        name: true,
        supportsSales: true,
        supportsPurchasing: true,
        supportsServices: true
      },
      orderBy: { code: 'asc' }
    });
    const scopedShopIds = shops.map((shop) => shop.id);

    const [users, monthlySales, monthlyPurchases, openServiceJobs, pendingTransfers, inventoryRows] =
      await Promise.all([
        prisma.user.count({
          where: requestedShopIds.length
            ? {
                userShops: {
                  some: {
                    shopId: { in: scopedShopIds }
                  }
                }
              }
            : undefined
        }),
        prisma.sale.aggregate({
          where: {
            shopId: { in: scopedShopIds },
            saleDate: { gte: start, lte: end },
            status: SaleStatus.CONFIRMED
          },
          _sum: { netTotal: true },
          _count: true
        }),
        prisma.purchaseOrder.aggregate({
          where: {
            shopId: { in: scopedShopIds },
            orderDate: { gte: start, lte: end }
          },
          _sum: { totalAmount: true },
          _count: true
        }),
        prisma.serviceJob.count({
          where: {
            shopId: { in: scopedShopIds },
            status: { in: ['OPEN', 'IN_PROGRESS', 'INSPECTION', 'WAITING_BILL'] }
          }
        }),
        prisma.interShopRequest.count({
          where: {
            OR: [{ fromShopId: { in: scopedShopIds } }, { toShopId: { in: scopedShopIds } }],
            status: { in: ['REQUESTED', 'APPROVED', 'DISPATCHED'] }
          }
        }),
        prisma.inventoryStock.findMany({
          where: { shopId: { in: scopedShopIds } },
          include: { part: true }
        })
      ]);

    const perShop = await Promise.all(
      shops.map(async (shop) => {
        const [sales, purchases, serviceJobs, stockRows, transfers] = await Promise.all([
          prisma.sale.aggregate({
            where: { shopId: shop.id, saleDate: { gte: start, lte: end }, status: SaleStatus.CONFIRMED },
            _sum: { netTotal: true },
            _count: true
          }),
          prisma.purchaseOrder.aggregate({
            where: { shopId: shop.id, orderDate: { gte: start, lte: end } },
            _sum: { totalAmount: true },
            _count: true
          }),
          prisma.serviceJob.count({
            where: {
              shopId: shop.id,
              status: { in: ['OPEN', 'IN_PROGRESS', 'INSPECTION', 'WAITING_BILL'] }
            }
          }),
          prisma.inventoryStock.findMany({
            where: { shopId: shop.id },
            include: { part: true }
          }),
          prisma.interShopRequest.count({
            where: {
              OR: [{ fromShopId: shop.id }, { toShopId: shop.id }],
              status: { in: ['REQUESTED', 'APPROVED', 'DISPATCHED'] }
            }
          })
        ]);

        return {
          shopId: shop.id,
          shopCode: shop.code,
          shopName: shop.name,
          supportsSales: shop.supportsSales,
          supportsPurchasing: shop.supportsPurchasing,
          supportsServices: shop.supportsServices,
          salesCount: sales._count,
          salesValue: Number(sales._sum.netTotal ?? 0),
          purchaseCount: purchases._count,
          purchaseValue: Number(purchases._sum.totalAmount ?? 0),
          openServiceJobs: serviceJobs,
          lowStockItems: stockRows.filter(isManagedLowStockRow).length,
          pendingTransfers: transfers
        };
      })
    );

    const lowStockItems = inventoryRows.filter(isManagedLowStockRow).length;

    res.json({
      month: formatDashboardRangeLabel(start, end),
      shops: shops.length,
      users,
      salesCount: monthlySales._count,
      salesNet: Number(monthlySales._sum.netTotal ?? 0),
      purchaseCount: monthlyPurchases._count,
      purchaseNet: Number(monthlyPurchases._sum.totalAmount ?? 0),
      serviceJobs: openServiceJobs,
      lowStockItems,
      pendingTransfers,
      perShop
    });
  })
);

dashboardRouter.get(
  '/shop/:shopId',
  validateQuery(dashboardRangeQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.params;
    assertShopAccess(req, shopId);

    const { from, to } = req.query as z.infer<typeof dashboardRangeQuerySchema>;
    const { start, end } = resolveDashboardRange(from, to);

    const [
      shop,
      sales,
      purchases,
      serviceSales,
      openJobs,
      stockRows,
      payroll,
      pendingTransfers,
      purchaseStatusCounts,
      recentSales,
      recentPurchaseOrders,
      recentDeliveries,
      recentServiceJobs
    ] =
      await Promise.all([
        prisma.shop.findUniqueOrThrow({
          where: { id: shopId },
          select: {
            id: true,
            code: true,
            name: true,
            supportsSales: true,
            supportsPurchasing: true,
            supportsServices: true,
            monthlySalesTarget: true,
            monthlyPurchaseTarget: true,
            monthlyWorkshopTarget: true
          }
        }),
        prisma.sale.aggregate({
          where: { shopId, saleDate: { gte: start, lte: end }, status: SaleStatus.CONFIRMED },
          _sum: { netTotal: true },
          _count: true
        }),
        prisma.purchaseOrder.aggregate({
          where: { shopId, orderDate: { gte: start, lte: end } },
          _sum: { totalAmount: true },
          _count: true
        }),
        prisma.serviceJob.aggregate({
          where: {
            shopId,
            sale: {
              is: {
                saleDate: { gte: start, lte: end },
                status: SaleStatus.CONFIRMED
              }
            }
          },
          _sum: {
            laborTotal: true,
            partsTotal: true
          },
          _count: true
        }),
        prisma.serviceJob.count({
          where: { shopId, status: { in: ['OPEN', 'IN_PROGRESS', 'INSPECTION', 'WAITING_BILL'] } }
        }),
        prisma.inventoryStock.findMany({ where: { shopId }, include: { part: true } }),
        prisma.payroll.aggregate({
          where: { shopId, generatedAt: { gte: start, lte: end } },
          _sum: { netSalary: true },
          _count: true
        }),
        prisma.interShopRequest.count({
          where: {
            OR: [{ fromShopId: shopId }, { toShopId: shopId }],
            status: { in: ['REQUESTED', 'APPROVED', 'DISPATCHED'] }
          }
        }),
        prisma.purchaseOrder.groupBy({
          by: ['status'],
          where: {
            shopId,
            orderDate: { gte: start, lte: end },
            status: {
              in: [
                PurchaseOrderStatus.DRAFT,
                PurchaseOrderStatus.SUBMITTED,
                PurchaseOrderStatus.PARTIALLY_RECEIVED
              ]
            }
          },
          _count: true
        }),
        prisma.sale.findMany({
          where: { shopId, saleDate: { gte: start, lte: end }, status: SaleStatus.CONFIRMED },
          select: {
            id: true,
            invoiceNo: true,
            saleDate: true,
            netTotal: true,
            paidTotal: true,
            dueTotal: true,
            paymentMethod: true,
            customer: {
              select: {
                businessName: true,
                fullName: true
              }
            }
          },
          orderBy: { saleDate: 'desc' },
          take: 8
        }),
        prisma.purchaseOrder.findMany({
          where: { shopId, orderDate: { gte: start, lte: end } },
          select: {
            id: true,
            orderNo: true,
            orderDate: true,
            totalAmount: true,
            status: true,
            paymentStatus: true,
            supplier: {
              select: {
                name: true
              }
            },
            items: {
              select: {
                quantity: true,
                receivedQty: true,
                returnedQty: true
              }
            }
          },
          orderBy: [{ orderDate: 'desc' }],
          take: 8
        }),
        prisma.purchaseDelivery.findMany({
          where: {
            purchaseOrder: { shopId },
            receivedAt: { gte: start, lte: end }
          },
          select: {
            id: true,
            doNo: true,
            receivedAt: true,
            totalReceivedQty: true,
            purchaseOrder: {
              select: {
                id: true,
                orderNo: true,
                supplier: {
                  select: {
                    name: true
                  }
                }
              }
            },
            items: {
              select: {
                receivedQty: true,
                purchaseOrderItem: {
                  select: {
                    unitCost: true
                  }
                }
              }
            }
          },
          orderBy: { receivedAt: 'desc' },
          take: 8
        }),
        prisma.serviceJob.findMany({
          where: {
            shopId,
            status: {
              in: [
                ServiceJobStatus.OPEN,
                ServiceJobStatus.IN_PROGRESS,
                ServiceJobStatus.INSPECTION,
                ServiceJobStatus.WAITING_BILL
              ]
            }
          },
          select: {
            id: true,
            jobNo: true,
            openedAt: true,
            status: true,
            laborTotal: true,
            partsTotal: true,
            customer: {
              select: {
                fullName: true
              }
            },
            vehicleRegistrationNo: true,
            vehicleModel: true
          },
          orderBy: { openedAt: 'desc' },
          take: 8
        })
      ]);

    const purchaseStatus = purchaseStatusCounts.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = row._count;
      return acc;
    }, {});

    const lowStockFocus = stockRows
      .filter(isManagedLowStockRow)
      .map((row) => {
        const quantity = Number(row.quantity ?? 0);
        const reserved = Number(row.reserved ?? 0);
        const available = quantity - reserved;
        const reorderLevel = Number(row.part.reorderLevel ?? 0);
        return {
          partId: row.part.id,
          code: row.part.code,
          name: row.part.name,
          quantity,
          reserved,
          available,
          reorderLevel,
          shortBy: Math.max(reorderLevel - available, 0)
        };
      })
      .sort((first, second) => second.shortBy - first.shortBy || first.available - second.available)
      .slice(0, 8);

    res.json({
      shopId: shop.id,
      shopCode: shop.code,
      shopName: shop.name,
      supportsSales: shop.supportsSales,
      supportsPurchasing: shop.supportsPurchasing,
      supportsServices: shop.supportsServices,
      month: formatDashboardRangeLabel(start, end),
      salesCount: sales._count,
      salesValue: Number(sales._sum.netTotal ?? 0),
      purchaseCount: purchases._count,
      purchaseValue: Number(purchases._sum.totalAmount ?? 0),
      serviceLabourValue: Number(serviceSales._sum.laborTotal ?? 0),
      servicePartsValue: Number(serviceSales._sum.partsTotal ?? 0),
      billedJobs: serviceSales._count,
      openServiceJobs: openJobs,
      lowStockItems: stockRows.filter(isManagedLowStockRow).length,
      pendingTransfers,
      payrollCount: payroll._count,
      payrollValue: Number(payroll._sum.netSalary ?? 0),
      purchaseDraftCount: purchaseStatus.DRAFT ?? 0,
      purchaseSubmittedCount: purchaseStatus.SUBMITTED ?? 0,
      purchasePartialReceivedCount: purchaseStatus.PARTIALLY_RECEIVED ?? 0,
      salesTargetValue: calculateRangeTargetValue(shop.monthlySalesTarget, start, end),
      purchaseTargetValue: calculateRangeTargetValue(shop.monthlyPurchaseTarget, start, end),
      workshopTargetValue: calculateRangeTargetValue(shop.monthlyWorkshopTarget, start, end),
      recentSales: recentSales.map((sale) => ({
        id: sale.id,
        invoiceNo: sale.invoiceNo,
        saleDate: sale.saleDate,
        customerName: sale.customer?.businessName?.trim() || sale.customer?.fullName || 'Walk-in Customer',
        paymentMethod: sale.paymentMethod ?? 'CASH',
        netTotal: Number(sale.netTotal ?? 0),
        paidTotal: Number(sale.paidTotal ?? 0),
        dueTotal: Number(sale.dueTotal ?? 0)
      })),
      recentPurchases: recentPurchaseOrders.map((order) => ({
        id: order.id,
        orderNo: order.orderNo,
        orderDate: order.orderDate,
        supplierName: order.supplier.name,
        status: order.status,
        paymentStatus: order.paymentStatus,
        totalAmount: Number(order.totalAmount ?? 0),
        pendingQty: order.items.reduce(
          (sum, item) => sum + Math.max(Number(item.quantity ?? 0) - Number(item.receivedQty ?? 0) + Number(item.returnedQty ?? 0), 0),
          0
        )
      })),
      recentDeliveries: recentDeliveries.map((delivery) => ({
        id: delivery.id,
        purchaseOrderId: delivery.purchaseOrder.id,
        doNo: delivery.doNo,
        receivedAt: delivery.receivedAt,
        orderNo: delivery.purchaseOrder.orderNo,
        supplierName: delivery.purchaseOrder.supplier.name,
        receivedQty: delivery.totalReceivedQty,
        value: calculatePurchaseDeliveryValue([delivery])
      })),
      recentServiceJobs: recentServiceJobs.map((job) => ({
        id: job.id,
        jobNo: job.jobNo,
        openedAt: job.openedAt,
        status: job.status,
        customerName: job.customer.fullName,
        vehicleLabel: [job.vehicleRegistrationNo, job.vehicleModel].filter(Boolean).join(' • ') || 'Vehicle',
        laborTotal: Number(job.laborTotal ?? 0),
        partsTotal: Number(job.partsTotal ?? 0)
      })),
      lowStockFocus
    });
  })
);
