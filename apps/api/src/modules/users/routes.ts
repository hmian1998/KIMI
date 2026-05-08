import { Router } from 'express';
import bcrypt from 'bcryptjs';
import dayjs from 'dayjs';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  AI_ACCESS_META,
  allowedAiAccessForUser,
  APPROVAL_ACCESS_META,
  CONTROL_MODULE_META,
  defaultApprovalAccessForUser,
  defaultFinanceAccessForUser,
  defaultModuleAccessForUser,
  defaultReportAccessForUser,
  FINANCE_ACCESS_META,
  normalizeAiAccess,
  normalizeApprovalAccess,
  normalizeFinanceAccess,
  normalizeModuleAccess,
  normalizeReportAccess,
  REPORT_ACCESS_META,
  resolveEffectiveAiAccess,
  resolveEffectiveApprovalAccess,
  resolveEffectiveFinanceAccess,
  resolveEffectiveModuleAccess,
  resolveEffectiveReportAccess
} from '../../utils/control-suite.js';
import { audit } from '../../utils/audit.js';
import { buildAttendanceDayGate } from '../../utils/attendance-control.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS, ROLE_DEFAULTS } from '../../utils/permissions.js';
import { normalizeOptionalEmail, normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const permissionSchema = z.object({
  key: z.string().min(2),
  name: z.string().min(2),
  description: z.string().optional()
});

const roleSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  permissionIds: z.array(z.string()).default([])
});

const userSchema = z.object({
  username: z.string().min(3),
  email: z.string().email().optional(),
  fullName: z.string().min(2),
  phone: z.string().optional(),
  password: z.string().min(8),
  roleIds: z.array(z.string()).default([]),
  shopIds: z.array(z.string()).default([]),
  roleProfileId: z.string().uuid().nullable().optional(),
  aiAccessCustom: z.array(z.string()).default([]),
  moduleAccessCustom: z.array(z.string()).default([]),
  approvalAccessCustom: z.array(z.string()).default([]),
  reportAccessCustom: z.array(z.string()).default([]),
  financeAccessCustom: z.array(z.string()).default([])
});

const assignSchema = z.object({
  username: z.string().min(3).optional(),
  roleIds: z.array(z.string()).optional(),
  shopIds: z.array(z.string()).optional(),
  roleProfileId: z.string().uuid().nullable().optional(),
  aiAccessCustom: z.array(z.string()).optional(),
  moduleAccessCustom: z.array(z.string()).optional(),
  approvalAccessCustom: z.array(z.string()).optional(),
  reportAccessCustom: z.array(z.string()).optional(),
  financeAccessCustom: z.array(z.string()).optional()
});

const statusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE'])
});

const roleProfileSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  aiAccess: z.array(z.string()).default([]),
  moduleAccess: z.array(z.string()).default([]),
  approvalAccess: z.array(z.string()).default([]),
  reportAccess: z.array(z.string()).default([]),
  financeAccess: z.array(z.string()).default([])
});

const roleProfileUpdateSchema = z.object({
  name: z.string().min(2).optional(),
  description: z.string().optional(),
  aiAccess: z.array(z.string()).optional(),
  moduleAccess: z.array(z.string()).optional(),
  approvalAccess: z.array(z.string()).optional(),
  reportAccess: z.array(z.string()).optional(),
  financeAccess: z.array(z.string()).optional()
});

const userInclude = {
  userRoles: {
    include: {
      role: {
        include: {
          rolePermissions: {
            include: { permission: true }
          }
        }
      }
    }
  },
  userShops: { include: { shop: true } },
  roleProfile: true
} as const;

const roleProfileInclude = {
  createdBy: { select: { id: true, username: true, fullName: true } },
  updatedBy: { select: { id: true, username: true, fullName: true } }
} as const;

const USER_HISTORY_COUNT_SELECT = {
  attendanceBy: true,
  auditLogs: true,
  resolvedComplaints: true,
  requestedCreditSaleVoidRequests: true,
  reviewedCreditSaleVoidRequests: true,
  requestedVoucherEditRequests: true,
  reviewedVoucherEditRequests: true,
  createdCustomerAdvancePayments: true,
  approvedDailyClosings: true,
  createdDailyClosings: true,
  requestedDeleteRequests: true,
  reviewedDeleteRequests: true,
  requestedPartPackageChangeRequests: true,
  reviewedPartPackageChangeRequests: true,
  createdApprovalRequests: true,
  reviewedApprovalRequests: true,
  createdExpenses: true,
  financialTransactions: true,
  approvedInterShopRequests: true,
  createdInterShopRequests: true,
  dispatchedInterShopRequests: true,
  receivedInterShopRequests: true,
  requestedInventoryBulkImportRequests: true,
  reviewedInventoryBulkImportRequests: true,
  inventoryTransactions: true,
  requestedLeaveApplications: true,
  reviewedLeaveApplications: true,
  updatedManualVoucherModuleSequences: true,
  generatedPayrolls: true,
  paidPayrolls: true,
  printedLogs: true,
  requestedPurchaseCancellationRequests: true,
  reviewedPurchaseCancellationRequests: true,
  receivedPurchaseDeliveries: true,
  createdPurchaseOrders: true,
  submittedPurchaseOrders: true,
  requestedPurchaseReturnRequests: true,
  reviewedPurchaseReturnRequests: true,
  createdRoleProfiles: true,
  updatedRoleProfiles: true,
  createdSales: true,
  createdSalePayments: true,
  requestedSaleReturnRequests: true,
  reviewedSaleReturnRequests: true,
  createdScrapLedgerEntries: true,
  createdBookings: true,
  approvedServiceCampaigns: true,
  createdServiceCampaigns: true,
  createdServiceDailySheets: true,
  updatedServiceDailySheets: true,
  assignedServiceJobs: true,
  createdServiceJobs: true,
  assignedPlatforms: true,
  requestedStockAdjustmentRequests: true,
  reviewedStockAdjustmentRequests: true,
  createdTreasuryMovements: true,
  requestedVoucherCancellationRequests: true,
  reviewedVoucherCancellationRequests: true,
  createdClaims: true,
  reviewedClaims: true,
  aiConversationSessions: true
} as const;

const USER_HISTORY_LABELS: Record<keyof typeof USER_HISTORY_COUNT_SELECT, string> = {
  attendanceBy: 'Attendance entries',
  auditLogs: 'Audit logs',
  resolvedComplaints: 'Resolved complaints',
  requestedCreditSaleVoidRequests: 'Credit sale void requests raised',
  reviewedCreditSaleVoidRequests: 'Credit sale void reviews',
  requestedVoucherEditRequests: 'Voucher edit requests raised',
  reviewedVoucherEditRequests: 'Voucher edit reviews',
  createdCustomerAdvancePayments: 'Customer advance payments',
  approvedDailyClosings: 'Daily closings approved',
  createdDailyClosings: 'Daily closings created',
  requestedDeleteRequests: 'Delete requests raised',
  reviewedDeleteRequests: 'Delete requests reviewed',
  requestedPartPackageChangeRequests: 'Package change requests raised',
  reviewedPartPackageChangeRequests: 'Package change requests reviewed',
  createdApprovalRequests: 'Approval requests created',
  reviewedApprovalRequests: 'Approval requests reviewed',
  createdExpenses: 'Expenses created',
  financialTransactions: 'Financial transactions',
  approvedInterShopRequests: 'Transfer approvals',
  createdInterShopRequests: 'Transfer requests created',
  dispatchedInterShopRequests: 'Transfer dispatches',
  receivedInterShopRequests: 'Transfer receipts',
  requestedInventoryBulkImportRequests: 'Bulk import requests raised',
  reviewedInventoryBulkImportRequests: 'Bulk import reviews',
  inventoryTransactions: 'Inventory transactions',
  requestedLeaveApplications: 'Leave applications raised',
  reviewedLeaveApplications: 'Leave applications reviewed',
  updatedManualVoucherModuleSequences: 'Voucher sequence updates',
  generatedPayrolls: 'Payrolls generated',
  paidPayrolls: 'Payrolls paid',
  printedLogs: 'Print logs',
  requestedPurchaseCancellationRequests: 'Purchase cancellation requests raised',
  reviewedPurchaseCancellationRequests: 'Purchase cancellation reviews',
  receivedPurchaseDeliveries: 'Purchase deliveries received',
  createdPurchaseOrders: 'Purchase orders created',
  submittedPurchaseOrders: 'Purchase orders submitted',
  requestedPurchaseReturnRequests: 'Purchase return requests raised',
  reviewedPurchaseReturnRequests: 'Purchase return reviews',
  createdRoleProfiles: 'Control profiles created',
  updatedRoleProfiles: 'Control profiles updated',
  createdSales: 'Sales created',
  createdSalePayments: 'Sale payments created',
  requestedSaleReturnRequests: 'Sale return requests raised',
  reviewedSaleReturnRequests: 'Sale return reviews',
  createdScrapLedgerEntries: 'Scrap ledger entries',
  createdBookings: 'Service bookings created',
  approvedServiceCampaigns: 'Service campaigns approved',
  createdServiceCampaigns: 'Service campaigns created',
  createdServiceDailySheets: 'Daily sheets created',
  updatedServiceDailySheets: 'Daily sheets updated',
  assignedServiceJobs: 'Service jobs assigned',
  createdServiceJobs: 'Service jobs created',
  assignedPlatforms: 'Platforms assigned',
  requestedStockAdjustmentRequests: 'Stock adjustment requests raised',
  reviewedStockAdjustmentRequests: 'Stock adjustment reviews',
  createdTreasuryMovements: 'Treasury movements created',
  requestedVoucherCancellationRequests: 'Voucher cancellation requests raised',
  reviewedVoucherCancellationRequests: 'Voucher cancellation reviews',
  createdClaims: 'Warranty claims created',
  reviewedClaims: 'Warranty claims reviewed',
  aiConversationSessions: 'AI conversation sessions'
};

export const usersRouter = Router();
usersRouter.use(
  authRequired,
  requirePermission(PERMISSIONS.USERS_MANAGE),
  requireRole(['System Admin'], 'User rights management is restricted to System Admin')
);

async function assertShopAssignmentPolicy(roleIds: string[], shopIds: string[]) {
  if (roleIds.length === 0) {
    throw new HttpError(400, 'Please assign at least one role to the user.');
  }

  const roles = await prisma.role.findMany({
    where: { id: { in: roleIds } },
    select: { name: true }
  });
  const roleNames = new Set(roles.map((role) => String(role.name).trim().toLowerCase()));
  const isSystemAdmin = roleNames.has('system admin');

  if (!isSystemAdmin && shopIds.length === 0) {
    throw new HttpError(400, 'Please assign at least one shop to non-admin users.');
  }
}

function normalizeIdList(values: string[]) {
  return Array.from(
    new Set(
      values
        .map((value) => String(value ?? '').trim())
        .filter(Boolean)
    )
  );
}

async function resolveAssignmentIds(roleIds: string[], shopIds: string[]) {
  const normalizedRoleIds = normalizeIdList(roleIds);
  const normalizedShopIds = normalizeIdList(shopIds);

  if (normalizedRoleIds.length) {
    const roles = await prisma.role.findMany({
      where: { id: { in: normalizedRoleIds } },
      select: { id: true }
    });
    const foundRoleIds = new Set(roles.map((role) => role.id));
    const missingRoleId = normalizedRoleIds.find((roleId) => !foundRoleIds.has(roleId));
    if (missingRoleId) {
      throw new HttpError(400, 'One or more selected roles are no longer valid. Please reselect roles and try again.');
    }
  }

  if (normalizedShopIds.length) {
    const shops = await prisma.shop.findMany({
      where: { id: { in: normalizedShopIds } },
      select: { id: true }
    });
    const foundShopIds = new Set(shops.map((shop) => shop.id));
    const missingShopId = normalizedShopIds.find((shopId) => !foundShopIds.has(shopId));
    if (missingShopId) {
      throw new HttpError(400, 'One or more selected shops are no longer valid. Please reselect shops and try again.');
    }
  }

  return {
    roleIds: normalizedRoleIds,
    shopIds: normalizedShopIds
  };
}

async function getRoleAccessContext(roleIds: string[]) {
  const roles = roleIds.length
    ? await prisma.role.findMany({
        where: { id: { in: roleIds } },
        include: {
          rolePermissions: {
            include: { permission: true }
          }
        }
      })
    : [];

  const roleNames = roles.map((role) => role.name);
  const permissionKeys = Array.from(
    new Set(roles.flatMap((role) => role.rolePermissions.map((item) => item.permission.key)))
  );

  return {
    roleNames,
    permissionKeys,
    allowedAiAccess: allowedAiAccessForUser(roleNames, permissionKeys),
    allowedModules: defaultModuleAccessForUser(roleNames, permissionKeys),
    allowedApprovals: defaultApprovalAccessForUser(roleNames, permissionKeys),
    allowedReports: defaultReportAccessForUser(roleNames, permissionKeys),
    allowedFinance: defaultFinanceAccessForUser(roleNames, permissionKeys)
  };
}

async function ensureBuiltInRolesExist() {
  const permissionKeys = Array.from(new Set(Object.values(ROLE_DEFAULTS).flat()));
  const permissions = await prisma.permission.findMany({
    where: { key: { in: permissionKeys } },
    select: { id: true, key: true }
  });
  const permissionIdByKey = new Map(permissions.map((permission) => [permission.key, permission.id]));

  for (const [roleName, keys] of Object.entries(ROLE_DEFAULTS)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      create: {
        name: roleName,
        isSystem: true
      },
      update: {
        isSystem: true
      }
    });

    const expectedPermissionIds = keys
      .map((key) => permissionIdByKey.get(key))
      .filter((value): value is string => Boolean(value));

    const existingPermissions = await prisma.rolePermission.findMany({
      where: { roleId: role.id },
      select: { permissionId: true }
    });
    const existingPermissionIdSet = new Set(existingPermissions.map((item) => item.permissionId));

    const missingPermissionIds = expectedPermissionIds.filter((permissionId) => !existingPermissionIdSet.has(permissionId));
    if (missingPermissionIds.length > 0) {
      await prisma.rolePermission.createMany({
        data: missingPermissionIds.map((permissionId) => ({
          roleId: role.id,
          permissionId
        })),
        skipDuplicates: true
      });
    }
  }
}

function validateCustomAccessSelection(
  requestedAiAccess: string[],
  requestedModules: string[],
  requestedApprovals: string[],
  requestedReports: string[],
  requestedFinance: string[],
  allowedAiAccess: string[],
  allowedModules: string[],
  allowedApprovals: string[],
  allowedReports: string[],
  allowedFinance: string[]
) {
  const normalizedAiAccess = normalizeAiAccess(requestedAiAccess);
  const normalizedModules = normalizeModuleAccess(requestedModules);
  const normalizedApprovals = normalizeApprovalAccess(requestedApprovals);
  const normalizedReports = normalizeReportAccess(requestedReports);
  const normalizedFinance = normalizeFinanceAccess(requestedFinance);
  const allowedAiSet = new Set(allowedAiAccess);
  const allowedModuleSet = new Set(allowedModules);
  const allowedApprovalSet = new Set(allowedApprovals);
  const allowedReportSet = new Set(allowedReports);
  const allowedFinanceSet = new Set(allowedFinance);

  const invalidAiAccess = normalizedAiAccess.find((value) => !allowedAiSet.has(value));
  if (invalidAiAccess) {
    throw new HttpError(400, `AI access "${invalidAiAccess}" is not allowed for the selected roles.`);
  }

  const invalidModule = normalizedModules.find((value) => !allowedModuleSet.has(value));
  if (invalidModule) {
    throw new HttpError(400, `Module access "${invalidModule}" is not allowed for the selected roles.`);
  }

  const invalidApproval = normalizedApprovals.find((value) => !allowedApprovalSet.has(value));
  if (invalidApproval) {
    throw new HttpError(400, `Approval access "${invalidApproval}" is not allowed for the selected roles.`);
  }

  const invalidReport = normalizedReports.find((value) => !allowedReportSet.has(value));
  if (invalidReport) {
    throw new HttpError(400, `Report access "${invalidReport}" is not allowed for the selected roles.`);
  }

  const invalidFinance = normalizedFinance.find((value) => !allowedFinanceSet.has(value));
  if (invalidFinance) {
    throw new HttpError(400, `Finance access "${invalidFinance}" is not allowed for the selected roles.`);
  }

  return {
    aiAccessCustom: normalizedAiAccess,
    moduleAccessCustom: normalizedModules,
    approvalAccessCustom: normalizedApprovals,
    reportAccessCustom: normalizedReports,
    financeAccessCustom: normalizedFinance
  };
}

async function assertRoleProfileExists(roleProfileId?: string | null) {
  if (!roleProfileId) {
    return null;
  }

  const roleProfile = await prisma.roleProfile.findUnique({ where: { id: roleProfileId } });
  if (!roleProfile) {
    throw new HttpError(404, 'Control profile not found.');
  }
  return roleProfile;
}

function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

async function assertUsernameAvailable(username: string, excludeUserId?: string) {
  const existingUser = await prisma.user.findFirst({
    where: {
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      username: {
        equals: username,
        mode: 'insensitive'
      }
    },
    select: { id: true }
  });

  if (existingUser) {
    throw new HttpError(409, 'This username already exists.');
  }
}

function serializeUserAccess(user: any) {
  const roles: string[] = user.userRoles.map((userRole: any) => String(userRole.role.name));
  const permissions: string[] = Array.from(
    new Set(user.userRoles.flatMap((userRole) => userRole.role.rolePermissions.map((entry) => entry.permission.key)))
  );

  return {
    ...user,
    roles,
    permissions,
    roleProfileName: user.roleProfile?.name ?? null,
    effectiveAiAccess: resolveEffectiveAiAccess({
      roles,
      permissions,
      roleProfileAccess: user.roleProfile?.aiAccess,
      customAccess: user.aiAccessCustom
    }),
    effectiveModuleAccess: resolveEffectiveModuleAccess({
      roles,
      permissions,
      roleProfileAccess: user.roleProfile?.moduleAccess,
      customAccess: user.moduleAccessCustom
    }),
    effectiveApprovalAccess: resolveEffectiveApprovalAccess({
      roles,
      permissions,
      roleProfileAccess: user.roleProfile?.approvalAccess,
      customAccess: user.approvalAccessCustom
    }),
    effectiveReportAccess: resolveEffectiveReportAccess({
      roles,
      permissions,
      roleProfileAccess: user.roleProfile?.reportAccess,
      customAccess: user.reportAccessCustom
    }),
    effectiveFinanceAccess: resolveEffectiveFinanceAccess({
      roles,
      permissions,
      roleProfileAccess: user.roleProfile?.financeAccess,
      customAccess: user.financeAccessCustom
    })
  };
}

async function getLifecycleUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      userRoles: { include: { role: true } },
      userShops: { include: { shop: true } },
      employeeProfile: {
        select: {
          id: true,
          employeeNo: true,
          fullName: true,
          shopId: true,
          isActive: true,
          designation: true
        }
      },
      _count: {
        select: USER_HISTORY_COUNT_SELECT
      }
    }
  });

  if (!user) {
    throw new HttpError(404, 'User not found');
  }

  return user;
}

async function getActiveSystemAdminCount(excludeUserId?: string) {
  return prisma.user.count({
    where: {
      ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
      status: 'ACTIVE',
      userRoles: {
        some: {
          role: {
            name: {
              equals: 'System Admin',
              mode: 'insensitive'
            }
          }
        }
      }
    }
  });
}

function formatApprovalRequestTypeLabel(value: string) {
  return String(value)
    .split('_')
    .join(' ')
    .trim();
}

function summarizeLifecycleAuditEntry(entry: { action: string; details: unknown }) {
  const details =
    entry.details && typeof entry.details === 'object' && !Array.isArray(entry.details)
      ? (entry.details as Record<string, unknown>)
      : null;

  switch (entry.action) {
    case 'USER_CREATED':
      return 'Created user account.';
    case 'USER_ASSIGNMENTS_UPDATED':
      return 'Updated user roles, shops, and control settings.';
    case 'USER_ARCHIVED':
      return 'Archived user account.';
    case 'USER_REACTIVATED':
      return 'Reactivated user account.';
    case 'USER_DELETED':
      return 'Deleted archived user account.';
    default:
      return typeof details?.summary === 'string' && details.summary.trim().length > 0
        ? details.summary.trim()
        : String(entry.action)
            .split('_')
            .join(' ')
            .trim();
  }
}

async function getPendingAssignedApprovals(user: Awaited<ReturnType<typeof getLifecycleUser>>) {
  if (!user.employeeProfile?.id) {
    return [];
  }

  const approvals = await prisma.approvalRequest.findMany({
    where: {
      assignedToEmpId: user.employeeProfile.id,
      status: 'PENDING'
    },
    include: {
      shop: {
        select: {
          id: true,
          code: true,
          name: true
        }
      },
      requestedByUser: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      requestedByEmp: {
        select: {
          id: true,
          employeeNo: true,
          fullName: true
        }
      }
    },
    orderBy: [{ createdAt: 'desc' }],
    take: 12
  });

  return approvals.map((approval) => ({
    id: approval.id,
    requestNo: approval.requestNo,
    requestType: approval.requestType,
    requestTypeLabel: formatApprovalRequestTypeLabel(approval.requestType),
    createdAt: approval.createdAt,
    shop: approval.shop,
    requestedByName:
      approval.requestedByEmp?.fullName ??
      approval.requestedByUser?.fullName ??
      approval.requestedByUser?.username ??
      null
  }));
}

async function getActiveAttendanceOwnership(user: Awaited<ReturnType<typeof getLifecycleUser>>) {
  const today = dayjs().startOf('day').toDate();
  const controls = await prisma.attendanceDayControl.findMany({
    where: {
      attendanceDate: today,
      openedById: user.id
    },
    include: {
      shop: {
        select: {
          id: true,
          code: true,
          name: true
        }
      },
      openedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      submittedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      lastSavedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      reopenedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      }
    },
    orderBy: [{ attendanceDate: 'desc' }]
  });

  return controls
    .map((control) => {
      const gate = buildAttendanceDayGate({
        shop: control.shop,
        attendanceDate: control.attendanceDate,
        control,
        currentUserId: user.id
      });

      if (!gate.isToday || gate.submissionWindowExpired) {
        return null;
      }

      return {
        shopId: control.shop.id,
        shopCode: control.shop.code,
        shopName: control.shop.name,
        submitted: gate.submitted,
        submissionDeadlineLabel: gate.submissionDeadlineLabel,
        openedAt: gate.openedAt,
        openedAfterCutoff: gate.openedAfterCutoff
      };
    })
    .filter(
      (
        entry
      ): entry is {
        shopId: string;
        shopCode: string;
        shopName: string;
        submitted: boolean;
        submissionDeadlineLabel: string;
        openedAt: string | null;
        openedAfterCutoff: boolean;
      } => Boolean(entry)
    );
}

async function getUserLifecycleAuditTimeline(userId: string) {
  const logs = await prisma.auditLog.findMany({
    where: {
      entity: 'User',
      entityId: userId
    },
    include: {
      user: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      shop: {
        select: {
          id: true,
          code: true,
          name: true
        }
      }
    },
    orderBy: { createdAt: 'desc' },
    take: 12
  });

  return logs.map((log) => ({
    id: log.id,
    action: log.action,
    createdAt: log.createdAt,
    actorName: log.user?.fullName ?? log.user?.username ?? null,
    shopCode: log.shop?.code ?? null,
    summary: summarizeLifecycleAuditEntry(log)
  }));
}

async function buildUserLifecycleSummary(userId: string, currentUserId?: string) {
  const user = await getLifecycleUser(userId);
  const roles = user.userRoles.map((entry) => String(entry.role.name));
  const isSystemAdmin = roles.some((role) => role.trim().toLowerCase() === 'system admin');
  const historyCounts = Object.entries(user._count)
    .map(([key, count]) => ({
      key,
      label: USER_HISTORY_LABELS[key as keyof typeof USER_HISTORY_COUNT_SELECT],
      count: Number(count ?? 0)
    }))
    .filter((entry) => entry.count > 0)
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));

  const [pendingAssignedApprovals, activeAttendanceOwnership, auditTimeline] = await Promise.all([
    getPendingAssignedApprovals(user),
    getActiveAttendanceOwnership(user),
    getUserLifecycleAuditTimeline(user.id)
  ]);

  const archiveBlockingReasons: string[] = [];
  const deleteBlockingReasons: string[] = [];
  if (currentUserId && currentUserId === user.id) {
    archiveBlockingReasons.push('You cannot archive your own account while signed in.');
    deleteBlockingReasons.push('You cannot delete your own account while signed in.');
  }
  if (pendingAssignedApprovals.length > 0) {
    archiveBlockingReasons.push('Pending directly assigned approvals must be reviewed or reassigned first.');
    deleteBlockingReasons.push('Pending directly assigned approvals must be reviewed or reassigned first.');
  }
  if (activeAttendanceOwnership.length > 0) {
    archiveBlockingReasons.push('This user still owns today attendance for one or more shops and must hand off or finish it first.');
    deleteBlockingReasons.push('This user still owns today attendance for one or more shops and must hand off or finish it first.');
  }
  if (user.employeeProfile) {
    deleteBlockingReasons.push('Linked employee profile exists.');
  }
  if (historyCounts.length > 0) {
    deleteBlockingReasons.push('Operational history exists for this user.');
  }
  if (user.status === 'ACTIVE') {
    deleteBlockingReasons.push('User must be archived before deletion.');
  }
  if (isSystemAdmin) {
    const otherActiveSystemAdmins = await getActiveSystemAdminCount(user.id);
    if (otherActiveSystemAdmins === 0) {
      archiveBlockingReasons.push('At least one active System Admin must remain.');
      deleteBlockingReasons.push('At least one active System Admin must remain.');
    }
  }

  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    status: user.status,
    roles,
    shops: user.userShops.map((entry) => ({
      id: entry.shop.id,
      code: entry.shop.code,
      name: entry.shop.name
    })),
    employeeProfile: user.employeeProfile,
    historyCounts,
    pendingAssignedApprovals,
    activeAttendanceOwnership,
    auditTimeline,
    archiveBlockingReasons,
    canArchive: user.status === 'ACTIVE' && archiveBlockingReasons.length === 0,
    canDelete: deleteBlockingReasons.length === 0,
    blockingReasons: deleteBlockingReasons
  };
}

usersRouter.get(
  '/control-suite/meta',
  asyncHandler(async (_req, res) => {
    res.json({
      aiAccess: AI_ACCESS_META,
      modules: CONTROL_MODULE_META,
      approvals: APPROVAL_ACCESS_META,
      reports: REPORT_ACCESS_META,
      finance: FINANCE_ACCESS_META
    });
  })
);

usersRouter.get(
  '/permissions',
  asyncHandler(async (_req, res) => {
    const permissions = await prisma.permission.findMany({ orderBy: { key: 'asc' } });
    res.json(permissions);
  })
);

usersRouter.post(
  '/permissions',
  validateBody(permissionSchema),
  asyncHandler(async (req, res) => {
    const permission = await prisma.permission.upsert({
      where: { key: req.body.key },
      create: {
        key: req.body.key,
        name: normalizeUppercaseText(req.body.name),
        description: normalizeOptionalUppercaseText(req.body.description)
      },
      update: {
        name: normalizeUppercaseText(req.body.name),
        description: normalizeOptionalUppercaseText(req.body.description)
      }
    });

    res.status(201).json(permission);
  })
);

usersRouter.get(
  '/roles',
  asyncHandler(async (_req, res) => {
    await ensureBuiltInRolesExist();
    const roles = await prisma.role.findMany({
      include: {
        rolePermissions: {
          include: { permission: true }
        }
      },
      orderBy: { name: 'asc' }
    });
    res.json(roles);
  })
);

usersRouter.post(
  '/roles',
  validateBody(roleSchema),
  asyncHandler(async (req, res) => {
    const role = await prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          name: req.body.name,
          description: normalizeOptionalUppercaseText(req.body.description)
        }
      });

      if (req.body.permissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: req.body.permissionIds.map((permissionId) => ({
            roleId: created.id,
            permissionId
          }))
        });
      }

      return tx.role.findUniqueOrThrow({
        where: { id: created.id },
        include: {
          rolePermissions: {
            include: { permission: true }
          }
        }
      });
    });

    res.status(201).json(role);
  })
);

usersRouter.put(
  '/roles/:id/permissions',
  validateBody(z.object({ permissionIds: z.array(z.string()) })),
  asyncHandler(async (req, res) => {
    const roleId = req.params.id;
    const role = await prisma.role.findUnique({ where: { id: roleId } });
    if (!role) {
      throw new HttpError(404, 'Role not found');
    }

    await prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId } });
      if (req.body.permissionIds.length) {
        await tx.rolePermission.createMany({
          data: req.body.permissionIds.map((permissionId) => ({ roleId, permissionId }))
        });
      }
    });

    const updated = await prisma.role.findUniqueOrThrow({
      where: { id: roleId },
      include: {
        rolePermissions: {
          include: { permission: true }
        }
      }
    });

    res.json(updated);
  })
);

usersRouter.get(
  '/role-profiles',
  asyncHandler(async (_req, res) => {
    const roleProfiles = await prisma.roleProfile.findMany({
      include: roleProfileInclude,
      orderBy: { name: 'asc' }
    });
    res.json(roleProfiles);
  })
);

usersRouter.post(
  '/role-profiles',
  validateBody(roleProfileSchema),
  asyncHandler(async (req, res) => {
    const normalizedName = normalizeUppercaseText(req.body.name);
    const existing = await prisma.roleProfile.findFirst({
      where: {
        name: {
          equals: normalizedName,
          mode: 'insensitive'
        }
      },
      select: { id: true }
    });
    if (existing) {
      throw new HttpError(409, 'A control profile with this name already exists.');
    }

    const roleProfile = await prisma.roleProfile.create({
      data: {
        name: normalizedName,
        description: normalizeOptionalUppercaseText(req.body.description),
        aiAccess: normalizeAiAccess(req.body.aiAccess),
        moduleAccess: normalizeModuleAccess(req.body.moduleAccess),
        approvalAccess: normalizeApprovalAccess(req.body.approvalAccess),
        reportAccess: normalizeReportAccess(req.body.reportAccess),
        financeAccess: normalizeFinanceAccess(req.body.financeAccess),
        createdById: req.user!.id,
        updatedById: req.user!.id
      },
      include: roleProfileInclude
    });

    res.status(201).json(roleProfile);
  })
);

usersRouter.patch(
  '/role-profiles/:id',
  validateBody(roleProfileUpdateSchema),
  asyncHandler(async (req, res) => {
    const roleProfileId = req.params.id;
    const existing = await prisma.roleProfile.findUnique({ where: { id: roleProfileId } });
    if (!existing) {
      throw new HttpError(404, 'Control profile not found');
    }

    const nextName = typeof req.body.name === 'string' ? normalizeUppercaseText(req.body.name) : existing.name;
    const duplicate = await prisma.roleProfile.findFirst({
      where: {
        id: { not: roleProfileId },
        name: {
          equals: nextName,
          mode: 'insensitive'
        }
      },
      select: { id: true }
    });
    if (duplicate) {
      throw new HttpError(409, 'A control profile with this name already exists.');
    }

    const updated = await prisma.roleProfile.update({
      where: { id: roleProfileId },
      data: {
        name: nextName,
        description:
          req.body.description !== undefined
            ? normalizeOptionalUppercaseText(req.body.description)
            : existing.description,
        aiAccess: req.body.aiAccess === undefined ? existing.aiAccess : normalizeAiAccess(req.body.aiAccess),
        moduleAccess: req.body.moduleAccess === undefined ? existing.moduleAccess : normalizeModuleAccess(req.body.moduleAccess),
        approvalAccess: req.body.approvalAccess === undefined ? existing.approvalAccess : normalizeApprovalAccess(req.body.approvalAccess),
        reportAccess: req.body.reportAccess === undefined ? existing.reportAccess : normalizeReportAccess(req.body.reportAccess),
        financeAccess: req.body.financeAccess === undefined ? existing.financeAccess : normalizeFinanceAccess(req.body.financeAccess),
        updatedById: req.user!.id
      },
      include: roleProfileInclude
    });

    res.json(updated);
  })
);

usersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      include: userInclude,
      orderBy: { createdAt: 'desc' }
    });
    res.json(users.map((user) => serializeUserAccess(user)));
  })
);

usersRouter.post(
  '/',
  validateBody(userSchema),
  asyncHandler(async (req, res) => {
    const assignmentIds = await resolveAssignmentIds(req.body.roleIds, req.body.shopIds);
    await assertShopAssignmentPolicy(assignmentIds.roleIds, assignmentIds.shopIds);
    await assertRoleProfileExists(req.body.roleProfileId ?? null);
    const normalizedUsername = normalizeUsername(req.body.username);
    await assertUsernameAvailable(normalizedUsername);

    const roleContext = await getRoleAccessContext(assignmentIds.roleIds);
    const controlSelection = validateCustomAccessSelection(
      req.body.aiAccessCustom,
      req.body.moduleAccessCustom,
      req.body.approvalAccessCustom,
      req.body.reportAccessCustom,
      req.body.financeAccessCustom,
      roleContext.allowedAiAccess,
      roleContext.allowedModules,
      roleContext.allowedApprovals,
      roleContext.allowedReports,
      roleContext.allowedFinance
    );
    const passwordHash = await bcrypt.hash(req.body.password, 10);

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          username: normalizedUsername,
          email: normalizeOptionalEmail(req.body.email),
          fullName: normalizeUppercaseText(req.body.fullName),
          phone: typeof req.body.phone === 'string' && req.body.phone.trim().length > 0 ? req.body.phone.trim() : null,
          passwordHash,
          aiAccessCustom: controlSelection.aiAccessCustom,
          moduleAccessCustom: controlSelection.moduleAccessCustom,
          approvalAccessCustom: controlSelection.approvalAccessCustom,
          reportAccessCustom: controlSelection.reportAccessCustom,
          financeAccessCustom: controlSelection.financeAccessCustom,
          ...(req.body.roleProfileId
            ? {
                roleProfile: {
                  connect: { id: req.body.roleProfileId }
                }
              }
            : {})
        }
      });

      if (assignmentIds.roleIds.length > 0) {
        await tx.userRole.createMany({
          data: assignmentIds.roleIds.map((roleId) => ({ userId: created.id, roleId }))
        });
      }

      if (assignmentIds.shopIds.length > 0) {
        await tx.userShop.createMany({
          data: assignmentIds.shopIds.map((shopId) => ({ userId: created.id, shopId }))
        });
      }

      await audit(tx, {
        userId: req.user?.id,
        action: 'USER_CREATED',
        entity: 'User',
        entityId: created.id,
        details: {
          summary: 'Created user account.',
          username: created.username,
          fullName: created.fullName,
          roleIds: assignmentIds.roleIds,
          shopIds: assignmentIds.shopIds,
          roleProfileId: req.body.roleProfileId ?? null,
          reportAccessCustom: controlSelection.reportAccessCustom,
          financeAccessCustom: controlSelection.financeAccessCustom
        }
      });

      return tx.user.findUniqueOrThrow({
        where: { id: created.id },
        include: userInclude
      });
    });

    res.status(201).json(serializeUserAccess(user));
  })
);

usersRouter.put(
  '/:id/assignments',
  validateBody(assignSchema),
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const existingUser = await prisma.user.findUnique({
      where: { id: userId },
      include: userInclude
    });
    if (!existingUser) {
      throw new HttpError(404, 'User not found');
    }

    const nextUsername = req.body.username === undefined ? existingUser.username : normalizeUsername(req.body.username);
    if (nextUsername !== existingUser.username) {
      await assertUsernameAvailable(nextUsername, userId);
    }

    const assignmentIds = await resolveAssignmentIds(
      req.body.roleIds ?? existingUser.userRoles.map((userRole) => userRole.roleId),
      req.body.shopIds ?? existingUser.userShops.map((userShop) => userShop.shopId)
    );
    const nextRoleIds = assignmentIds.roleIds;
    const nextShopIds = assignmentIds.shopIds;
    const nextRoleProfileId = req.body.roleProfileId === undefined ? existingUser.roleProfileId : req.body.roleProfileId;
    await assertShopAssignmentPolicy(nextRoleIds, nextShopIds);
    await assertRoleProfileExists(nextRoleProfileId ?? null);

    const roleContext = await getRoleAccessContext(nextRoleIds);
    const controlSelection = validateCustomAccessSelection(
      req.body.aiAccessCustom ?? existingUser.aiAccessCustom,
      req.body.moduleAccessCustom ?? existingUser.moduleAccessCustom,
      req.body.approvalAccessCustom ?? existingUser.approvalAccessCustom,
      req.body.reportAccessCustom ?? existingUser.reportAccessCustom,
      req.body.financeAccessCustom ?? existingUser.financeAccessCustom,
      roleContext.allowedAiAccess,
      roleContext.allowedModules,
      roleContext.allowedApprovals,
      roleContext.allowedReports,
      roleContext.allowedFinance
    );

    await prisma.$transaction(async (tx) => {
      if (req.body.roleIds) {
        await tx.userRole.deleteMany({ where: { userId } });
        if (req.body.roleIds.length) {
          await tx.userRole.createMany({
            data: req.body.roleIds.map((roleId) => ({ userId, roleId }))
          });
        }
      }

      if (req.body.shopIds) {
        await tx.userShop.deleteMany({ where: { userId } });
        if (req.body.shopIds.length) {
          await tx.userShop.createMany({
            data: req.body.shopIds.map((shopId) => ({ userId, shopId }))
          });
        }
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          username: nextUsername,
          aiAccessCustom: controlSelection.aiAccessCustom,
          moduleAccessCustom: controlSelection.moduleAccessCustom,
          approvalAccessCustom: controlSelection.approvalAccessCustom,
          reportAccessCustom: controlSelection.reportAccessCustom,
          financeAccessCustom: controlSelection.financeAccessCustom,
          roleProfile: nextRoleProfileId
            ? {
                connect: { id: nextRoleProfileId }
              }
            : {
                disconnect: true
              }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'USER_ASSIGNMENTS_UPDATED',
        entity: 'User',
        entityId: userId,
        details: {
          summary: 'Updated user roles, shops, and control settings.',
          username: nextUsername,
          roleIds: nextRoleIds,
          shopIds: nextShopIds,
          roleProfileId: nextRoleProfileId ?? null,
          aiAccessCustom: controlSelection.aiAccessCustom,
          moduleAccessCustom: controlSelection.moduleAccessCustom,
          approvalAccessCustom: controlSelection.approvalAccessCustom,
          reportAccessCustom: controlSelection.reportAccessCustom,
          financeAccessCustom: controlSelection.financeAccessCustom
        }
      });
    });

    const updated = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userInclude
    });

    res.json(serializeUserAccess(updated));
  })
);

usersRouter.get(
  '/:id/lifecycle',
  asyncHandler(async (req, res) => {
    const summary = await buildUserLifecycleSummary(req.params.id, req.user?.id);
    res.json(summary);
  })
);

usersRouter.patch(
  '/:id/status',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const nextStatus = req.body.status;
    const user = await getLifecycleUser(userId);

    if (nextStatus === 'INACTIVE') {
      const lifecycleSummary = await buildUserLifecycleSummary(userId, req.user?.id);
      if (lifecycleSummary.archiveBlockingReasons.length > 0) {
        throw new HttpError(400, lifecycleSummary.archiveBlockingReasons.join(' '));
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
        where: { id: userId },
        data: { status: nextStatus },
        include: userInclude
      });

      await audit(tx, {
        userId: req.user?.id,
        action: nextStatus === 'INACTIVE' ? 'USER_ARCHIVED' : 'USER_REACTIVATED',
        entity: 'User',
        entityId: userId,
        details: {
          summary: nextStatus === 'INACTIVE' ? 'Archived user account.' : 'Reactivated user account.',
          username: user.username,
          fullName: user.fullName,
          targetStatus: nextStatus
        }
      });

      return nextUser;
    });

    res.json({
      message: nextStatus === 'INACTIVE' ? 'User archived successfully.' : 'User reactivated successfully.',
      user: serializeUserAccess(updated)
    });
  })
);

usersRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const userId = req.params.id;
    const summary = await buildUserLifecycleSummary(userId, req.user?.id);

    if (summary.blockingReasons.length > 0) {
      throw new HttpError(
        400,
        `User cannot be deleted. ${summary.blockingReasons.join(' ')}`
      );
    }

    await prisma.$transaction(async (tx) => {
      await audit(tx, {
        userId: req.user?.id,
        action: 'USER_DELETED',
        entity: 'User',
        entityId: userId,
        details: {
          summary: 'Deleted archived user account.',
          username: summary.username,
          fullName: summary.fullName
        }
      });

      await tx.user.delete({
        where: { id: userId }
      });
    });

    res.json({ message: 'User deleted successfully.' });
  })
);
