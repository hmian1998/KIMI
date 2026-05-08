import {
  ApprovalRequestStatus,
  ApprovalRequestType,
  AttendanceStatus,
  ComplaintStatus,
  EmployeeCompensationType,
  EmployeeTargetMode,
  EmployeeTargetServiceSelectionMode,
  FinancialDirection,
  FinancialSource,
  LeaveApplicationStatus,
  LeaveApplicationType,
  PayrollStatus,
  Prisma,
  SaleStatus,
  ServiceJobStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Request, Router } from 'express';
import { z } from 'zod';
import {
  getAttendanceCutoffForShop,
  getDepartmentsForShop,
  getDesignationsForShop,
  getShopOperatingHours,
  isAttendanceMarkerDesignation,
  isManagerialDesignation,
  isWeeklyOffDate,
  LEAVE_APPROVER_LANES
} from '../../constants/hr.js';
import {
  assertAttendanceDayCanBeSubmitted,
  buildAttendanceDayGate,
  buildTodayAttendanceDayGate,
  getAttendanceDayControl,
  isTodayAttendanceDate,
  markAttendanceDaySubmitted,
  openAttendanceDayControl
} from '../../utils/attendance-control.js';
import { audit } from '../../utils/audit.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { buildCode, nextCodeFromLatest } from '../../utils/codes.js';
import { createBalancedFinancialEntries } from '../../utils/financial.js';
import { HttpError } from '../../utils/errors.js';
import { getMainStoreShop } from '../../utils/main-store-finance.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeOptionalEmail, normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const decimalNumber = () => z.coerce.number().nonnegative();
const cnicRegex = /^\d{5}-\d{7}-\d$/;
const optionalDateInput = z.preprocess(
  (value) => (value === '' || value === null || value === undefined ? undefined : value),
  z.coerce.date().optional()
);
const notFutureDate = (label: string) =>
  z.coerce.date().refine((value) => !dayjs(value).isAfter(dayjs(), 'day'), `${label} cannot be in the future`);
const optionalDataUrlString = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() : value),
  z.union([z.literal(''), z.string().startsWith('data:').max(2_000_000)]).optional()
);

const employeeListQuerySchema = z.object({
  shopId: z.string().uuid(),
  lookup: z.coerce.boolean().optional()
});

const employeeBaseSchema = z.object({
  shopId: z.string().uuid(),
  employeeNo: z.string().min(2).optional(),
  userId: z.string().uuid().optional().nullable(),
  fullName: z.string().min(2),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  photoDataUrl: optionalDataUrlString,
  cnic: z.string().regex(cnicRegex, 'CNIC must be in 00000-0000000-0 format').optional().or(z.literal('')),
  cnicExpiryDate: optionalDateInput,
  dateOfBirth: notFutureDate('Date of birth').optional(),
  address: z.string().optional(),
  fatherName: z.string().optional(),
  fatherPhone: z.string().optional(),
  motherName: z.string().optional(),
  motherPhone: z.string().optional(),
  siblingContactNumbers: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),
  emergencyContactRelation: z.string().optional(),
  secondaryEmergencyName: z.string().optional(),
  secondaryEmergencyPhone: z.string().optional(),
  secondaryEmergencyRelation: z.string().optional(),
  nationality: z.string().optional(),
  maritalStatus: z.string().optional(),
  bloodGroup: z.string().optional(),
  educationSummary: z.string().optional(),
  previousEmploymentSummary: z.string().optional(),
  referenceName: z.string().optional(),
  referencePhone: z.string().optional(),
  referenceRelation: z.string().optional(),
  medicalNotes: z.string().optional(),
  notes: z.string().optional(),
  department: z.string().min(2),
  designation: z.string().min(2),
  compensationType: z.nativeEnum(EmployeeCompensationType).optional().default(EmployeeCompensationType.SALARY),
  basicSalary: decimalNumber().optional().default(0),
  dailyWage: decimalNumber().optional().default(0),
  targetMode: z.nativeEnum(EmployeeTargetMode).optional().default(EmployeeTargetMode.NONE),
  targetServiceSelectionMode: z
    .nativeEnum(EmployeeTargetServiceSelectionMode)
    .optional()
    .default(EmployeeTargetServiceSelectionMode.COMBINED),
  targetServiceTypeIds: z.array(z.string().uuid()).optional().default([]),
  targetValue: decimalNumber().optional().nullable(),
  attendanceWeightPercent: z.coerce.number().min(0).max(100).optional().default(100),
  targetWeightPercent: z.coerce.number().min(0).max(100).optional().default(0),
  isActive: z.boolean().optional().default(true),
  useInSalesManagerDropdown: z.boolean().optional().default(false),
  joinDate: z.coerce.date().refine((value) => !dayjs(value).isAfter(dayjs(), 'day'), 'Join date cannot be in the future')
});

function withEmployeeValidation<T extends z.ZodTypeAny>(schema: T) {
  return schema.superRefine((value: z.infer<T>, ctx) => {
    if (value.compensationType === EmployeeCompensationType.SALARY && Number(value.basicSalary ?? 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['basicSalary'], message: 'Basic salary is required for salaried employees' });
    }

    if (value.compensationType === EmployeeCompensationType.WAGES && Number(value.dailyWage ?? 0) <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['dailyWage'], message: 'Daily wage is required for wages employees' });
    }

    const totalWeight = Number(value.attendanceWeightPercent ?? 0) + Number(value.targetWeightPercent ?? 0);
    if (value.compensationType === EmployeeCompensationType.SALARY && Math.abs(totalWeight - 100) > 0.01) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attendanceWeightPercent'],
        message: 'Attendance and target weights must add up to 100 for salaried employees'
      });
    }

    if (value.targetMode === EmployeeTargetMode.SERVICE_DAILY_TARGET && (value.targetServiceTypeIds?.length ?? 0) === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetServiceTypeIds'],
        message: 'Select at least one service type for service daily targets'
      });
    }

    if (value.dateOfBirth && dayjs(value.dateOfBirth).isAfter(dayjs(value.joinDate), 'day')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['dateOfBirth'],
        message: 'Date of birth cannot be after join date'
      });
    }
  });
}

const employeeSchema = withEmployeeValidation(employeeBaseSchema);
const employeeUpdateSchema = withEmployeeValidation(employeeBaseSchema.omit({ shopId: true, employeeNo: true }));
const employeeDocumentTypeValues = ['CV', 'CNIC_COPY', 'CERTIFICATE', 'CONTRACT', 'PHOTO_ID', 'OTHER'] as const;
const employeeDocumentSchema = z.object({
  documentType: z.enum(employeeDocumentTypeValues),
  title: z.string().min(2).max(120).optional(),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(1).max(255),
  fileDataUrl: z.string().startsWith('data:').max(8_000_000),
  expiryDate: optionalDateInput,
  notes: z.string().max(2000).optional()
});

const attendanceRowSchema = z
  .object({
    employeeId: z.string().uuid(),
    status: z.nativeEnum(AttendanceStatus),
    shortLeaveHours: z.coerce.number().min(0).max(4).optional(),
    checkIn: notFutureDate('Check-in time').optional(),
    checkOut: notFutureDate('Check-out time').optional(),
    notes: z.string().optional()
  })
  .superRefine((value, ctx) => {
    if (value.status === AttendanceStatus.SHORT_LEAVE) {
      const hours = Number(value.shortLeaveHours ?? 0);
      if (hours <= 0 || hours > 4) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shortLeaveHours'],
          message: 'Short leave must be greater than 0 and not more than 4 hours'
        });
      }
    }

    if (value.status !== AttendanceStatus.SHORT_LEAVE && value.shortLeaveHours !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shortLeaveHours'],
        message: 'Short leave hours are only allowed when status is SHORT_LEAVE'
      });
    }
  });

const attendanceBatchSchema = z.object({
  shopId: z.string().uuid(),
  attendanceDate: notFutureDate('Attendance date'),
  rows: z.array(attendanceRowSchema).min(1),
  submit: z.boolean().optional().default(false)
});

const attendanceOpenSchema = z.object({
  shopId: z.string().uuid(),
  attendanceDate: notFutureDate('Attendance date').optional(),
  reopenReason: z.string().trim().min(5).max(250).optional()
});

const singleAttendanceSchema = z.object({
  shopId: z.string().uuid(),
  employeeId: z.string().uuid(),
  attendanceDate: notFutureDate('Attendance date'),
  status: z.nativeEnum(AttendanceStatus),
  shortLeaveHours: z.coerce.number().min(0).max(4).optional(),
  checkIn: notFutureDate('Check-in time').optional(),
  checkOut: notFutureDate('Check-out time').optional(),
  notes: z.string().optional()
});

const leaveApplicationSchema = z
  .object({
    shopId: z.string().uuid(),
    employeeId: z.string().uuid(),
    leaveDate: z.coerce.date(),
    leaveType: z.nativeEnum(LeaveApplicationType),
    shortLeaveHours: z.coerce.number().min(0).max(4).optional(),
    reason: z.string().trim().min(5)
  })
  .superRefine((value, ctx) => {
    if (value.leaveType === LeaveApplicationType.SHORT_LEAVE) {
      const hours = Number(value.shortLeaveHours ?? 0);
      if (hours <= 0 || hours > 4) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['shortLeaveHours'],
          message: 'Short leave must be greater than 0 and not more than 4 hours'
        });
      }
      return;
    }

    if (value.shortLeaveHours !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['shortLeaveHours'],
        message: 'Short leave hours are only allowed for short leave applications'
      });
    }
  });

const leaveReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewNotes: z.string().optional()
});

const payrollSchema = z.object({
  shopId: z.string().uuid(),
  payrollMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .refine((value) => !dayjs(`${value}-01`).isAfter(dayjs(), 'month'), 'Payroll month cannot be in the future'),
  allowances: z.coerce.number().nonnegative().optional().default(0),
  deductions: z.coerce.number().nonnegative().optional().default(0)
});

const payrollPaySchema = z.object({
  paidByAccountHeadId: z.string().uuid()
});

type AttendanceInputRow = {
  employeeId: string;
  status: AttendanceStatus;
  shortLeaveHours?: number;
  checkIn?: Date;
  checkOut?: Date;
  notes?: string;
};

type LeaveApprovalLane = (typeof LEAVE_APPROVER_LANES)[keyof typeof LEAVE_APPROVER_LANES];

function normalizeEmployeePayload(
  payload: z.infer<typeof employeeBaseSchema> | z.infer<typeof employeeUpdateSchema>
) {
  const compensationType = payload.compensationType ?? EmployeeCompensationType.SALARY;
  const targetMode =
    compensationType === EmployeeCompensationType.WAGES
      ? EmployeeTargetMode.NONE
      : payload.targetMode ?? EmployeeTargetMode.NONE;
  const targetServiceTypeIds =
    targetMode === EmployeeTargetMode.SERVICE_DAILY_TARGET
      ? Array.from(new Set((payload.targetServiceTypeIds ?? []).filter(Boolean)))
      : [];
  const targetServiceSelectionMode =
    targetServiceTypeIds.length > 1
      ? payload.targetServiceSelectionMode ?? EmployeeTargetServiceSelectionMode.COMBINED
      : EmployeeTargetServiceSelectionMode.COMBINED;

  return {
    ...payload,
    fullName: normalizeUppercaseText(payload.fullName),
    phone: typeof payload.phone === 'string' && payload.phone.trim().length > 0 ? payload.phone.trim() : null,
    email: normalizeOptionalEmail(payload.email),
    photoDataUrl:
      typeof payload.photoDataUrl === 'string' && payload.photoDataUrl.trim().length > 0 ? payload.photoDataUrl.trim() : null,
    cnic: typeof payload.cnic === 'string' && payload.cnic.trim().length > 0 ? payload.cnic.trim() : null,
    cnicExpiryDate: payload.cnicExpiryDate ?? null,
    dateOfBirth: payload.dateOfBirth ?? null,
    address: normalizeOptionalUppercaseText(payload.address),
    fatherName: normalizeOptionalUppercaseText(payload.fatherName),
    fatherPhone: typeof payload.fatherPhone === 'string' && payload.fatherPhone.trim().length > 0 ? payload.fatherPhone.trim() : null,
    motherName: normalizeOptionalUppercaseText(payload.motherName),
    motherPhone: typeof payload.motherPhone === 'string' && payload.motherPhone.trim().length > 0 ? payload.motherPhone.trim() : null,
    siblingContactNumbers: normalizeOptionalUppercaseText(payload.siblingContactNumbers),
    emergencyContactName: normalizeOptionalUppercaseText(payload.emergencyContactName),
    emergencyContactPhone:
      typeof payload.emergencyContactPhone === 'string' && payload.emergencyContactPhone.trim().length > 0
        ? payload.emergencyContactPhone.trim()
        : null,
    emergencyContactRelation: normalizeOptionalUppercaseText(payload.emergencyContactRelation),
    secondaryEmergencyName: normalizeOptionalUppercaseText(payload.secondaryEmergencyName),
    secondaryEmergencyPhone:
      typeof payload.secondaryEmergencyPhone === 'string' && payload.secondaryEmergencyPhone.trim().length > 0
        ? payload.secondaryEmergencyPhone.trim()
        : null,
    secondaryEmergencyRelation: normalizeOptionalUppercaseText(payload.secondaryEmergencyRelation),
    nationality: normalizeOptionalUppercaseText(payload.nationality),
    maritalStatus: normalizeOptionalUppercaseText(payload.maritalStatus),
    bloodGroup: normalizeOptionalUppercaseText(payload.bloodGroup),
    educationSummary: normalizeOptionalUppercaseText(payload.educationSummary),
    previousEmploymentSummary: normalizeOptionalUppercaseText(payload.previousEmploymentSummary),
    referenceName: normalizeOptionalUppercaseText(payload.referenceName),
    referencePhone: typeof payload.referencePhone === 'string' && payload.referencePhone.trim().length > 0 ? payload.referencePhone.trim() : null,
    referenceRelation: normalizeOptionalUppercaseText(payload.referenceRelation),
    medicalNotes: normalizeOptionalUppercaseText(payload.medicalNotes),
    notes: normalizeOptionalUppercaseText(payload.notes),
    department: normalizeUppercaseText(payload.department),
    designation: normalizeUppercaseText(payload.designation),
    compensationType,
    targetMode,
    targetServiceSelectionMode,
    targetServiceTypeIds,
    targetValue: targetMode === EmployeeTargetMode.NONE ? null : payload.targetValue ?? null,
    attendanceWeightPercent: targetMode === EmployeeTargetMode.NONE ? 100 : Number(payload.attendanceWeightPercent ?? 100),
    targetWeightPercent: targetMode === EmployeeTargetMode.NONE ? 0 : Number(payload.targetWeightPercent ?? 0)
  };
}

async function assertEmployeeTargetServiceTypes(shopId: string, serviceTypeIds: string[]) {
  if (serviceTypeIds.length === 0) {
    return;
  }

  const matchingTypes = await prisma.serviceType.findMany({
    where: {
      id: { in: serviceTypeIds },
      shopId
    },
    select: { id: true }
  });

  if (matchingTypes.length !== serviceTypeIds.length) {
    throw new HttpError(400, 'Selected target service types must belong to the same employee shop.');
  }
}

async function assertEmployeeLinkedUserAvailability(shopId: string, userId?: string | null, employeeId?: string) {
  if (!userId) {
    return;
  }

  const linkedUser = await prisma.user.findFirst({
    where: {
      id: userId,
      userShops: { some: { shopId } }
    },
    select: { id: true }
  });

  if (!linkedUser) {
    throw new HttpError(404, 'Selected user is not assigned to this shop');
  }

  const existingEmployee = await prisma.employee.findFirst({
    where: {
      userId,
      ...(employeeId ? { id: { not: employeeId } } : {})
    },
    select: {
      employeeNo: true,
      fullName: true
    }
  });

  if (existingEmployee) {
    throw new HttpError(
      409,
      `Selected user is already linked to employee ${existingEmployee.employeeNo} - ${existingEmployee.fullName}`
    );
  }
}

function buildEmployeeUserRelation(userId?: string | null) {
  if (!userId) {
    return { disconnect: true } as const;
  }

  return { connect: { id: userId } } as const;
}

function normalizeValue(value?: string | null) {
  return String(value ?? '').trim().toLowerCase();
}

function getLeaveApprovalLane(employee: { department?: string | null; designation?: string | null }): LeaveApprovalLane {
  const department = normalizeValue(employee.department);

  if (isManagerialDesignation(employee.designation)) {
    return LEAVE_APPROVER_LANES.ADMIN;
  }

  if (department === 'service') {
    return LEAVE_APPROVER_LANES.SERVICE_MANAGER;
  }

  if (department === 'parts' || department === 'sales') {
    return LEAVE_APPROVER_LANES.PARTS_MANAGER;
  }

  return LEAVE_APPROVER_LANES.ADMIN;
}

function getLeaveApprovalLaneLabel(lane: LeaveApprovalLane) {
  switch (lane) {
    case LEAVE_APPROVER_LANES.SERVICE_MANAGER:
      return 'SERVICE MANAGER';
    case LEAVE_APPROVER_LANES.PARTS_MANAGER:
      return 'PARTS MANAGER';
    default:
      return 'ADMIN';
  }
}

function canSubmitLeaveApplication(req: Request, employee: { designation?: string | null; department?: string | null }) {
  if (
    req.user?.roles.includes('System Admin') ||
    req.user?.roles.includes('Shop Manager') ||
    req.user?.permissions.includes(PERMISSIONS.HR_MANAGE)
  ) {
    return true;
  }

  const requesterDesignation = normalizeValue(req.user?.employeeProfile?.designation);
  const lane = getLeaveApprovalLane(employee);

  if (lane === LEAVE_APPROVER_LANES.SERVICE_MANAGER) {
    return requesterDesignation === 'cro' || requesterDesignation === 'service manager';
  }

  if (lane === LEAVE_APPROVER_LANES.PARTS_MANAGER) {
    return isAttendanceMarkerDesignation(req.user?.employeeProfile?.designation);
  }

  return isManagerialDesignation(req.user?.employeeProfile?.designation);
}

function canReviewLeaveApplication(req: Request, leaveApplication: { approverLane: string; requestedById?: string | null; employee?: { userId?: string | null } | null }) {
  if (req.user?.roles.includes('System Admin') || req.user?.permissions.includes(PERMISSIONS.HR_MANAGE)) {
    return true;
  }

  if (req.user?.id && (req.user.id === leaveApplication.requestedById || req.user.id === leaveApplication.employee?.userId)) {
    return false;
  }

  const requesterDesignation = normalizeValue(req.user?.employeeProfile?.designation);

  if (leaveApplication.approverLane === LEAVE_APPROVER_LANES.SERVICE_MANAGER) {
    return requesterDesignation === 'service manager';
  }

  if (leaveApplication.approverLane === LEAVE_APPROVER_LANES.PARTS_MANAGER) {
    return requesterDesignation === 'parts manager';
  }

  return isManagerialDesignation(req.user?.employeeProfile?.designation);
}

function assertAttendanceWeeklyOffPolicy(attendanceDate: Date, rows: AttendanceInputRow[]) {
  void attendanceDate;
  void rows;
}

function countWorkingDaysForPayroll(startDate: Date, endDate: Date) {
  let cursor = dayjs(startDate).startOf('day');
  const end = dayjs(endDate).startOf('day');
  let days = 0;

  while (!cursor.isAfter(end, 'day')) {
    if (!isWeeklyOffDate(cursor.toDate())) {
      days += 1;
    }
    cursor = cursor.add(1, 'day');
  }

  return days;
}

function formatPayrollAttendanceDates(dates: Date[]) {
  const labels = Array.from(
    new Set(
      dates
        .map((value) => dayjs(value).startOf('day').format('DD MMM YYYY'))
        .filter(Boolean)
    )
  ).sort((left, right) => dayjs(left, 'DD MMM YYYY').valueOf() - dayjs(right, 'DD MMM YYYY').valueOf());

  if (labels.length <= 3) {
    return labels.join(', ');
  }

  return `${labels.slice(0, 3).join(', ')} and ${labels.length - 3} more day${labels.length - 3 === 1 ? '' : 's'}`;
}

async function assertPayrollAttendanceFinality(
  db: typeof prisma | Prisma.TransactionClient,
  input: { shopId: string; shopCode: string; payrollMonth: string }
) {
  const monthStart = dayjs(`${input.payrollMonth}-01`).startOf('month');
  const monthEnd = monthStart.isSame(dayjs(), 'month') ? dayjs().endOf('day') : monthStart.endOf('month');
  const attendanceControls = await db.attendanceDayControl.findMany({
    where: {
      shopId: input.shopId,
      attendanceDate: {
        gte: monthStart.toDate(),
        lte: monthEnd.toDate()
      }
    },
    select: {
      attendanceDate: true,
      submittedAt: true
    },
    orderBy: { attendanceDate: 'asc' }
  });

  const openControlDates = attendanceControls.filter((control) => !control.submittedAt).map((control) => control.attendanceDate);
  if (openControlDates.length > 0) {
    throw new HttpError(
      409,
      `Attendance is still draft or reopened for ${input.shopCode} on ${formatPayrollAttendanceDates(
        openControlDates
      )}. Submit those attendance days before generating payroll ${input.payrollMonth}.`
    );
  }

  if (monthStart.isSame(dayjs(), 'month')) {
    const today = dayjs().startOf('day');
    if (!isWeeklyOffDate(today.toDate())) {
      const todayControl = attendanceControls.find((control) => dayjs(control.attendanceDate).isSame(today, 'day'));
      if (!todayControl?.submittedAt) {
        throw new HttpError(
          409,
          `Today's attendance for ${input.shopCode} must be submitted before generating payroll ${input.payrollMonth}.`
        );
      }
    }
  }
}

function hasAttendanceDeskAccess(req: Request) {
  if (req.user?.roles.includes('System Admin') || req.user?.roles.includes('Shop Manager')) {
    return true;
  }

  if (
    Boolean(
      req.user?.permissions.includes(PERMISSIONS.HR_MANAGE) ||
        req.user?.permissions.includes(PERMISSIONS.INVENTORY_MANAGE)
    )
  ) {
    return true;
  }

  return isAttendanceMarkerDesignation(req.user?.employeeProfile?.designation);
}

function hasAttendanceManagerOverride(req: Request) {
  if (req.user?.roles.includes('System Admin') || req.user?.roles.includes('Shop Manager')) {
    return true;
  }

  return isManagerialDesignation(req.user?.employeeProfile?.designation);
}

function canOverrideAttendanceSession(req: Request) {
  return hasAttendanceManagerOverride(req);
}

async function getShopContext(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      code: true,
      name: true,
      attendanceCutoffHour: true,
      attendanceCutoffMinute: true,
      operatingOpenHour: true,
      operatingOpenMinute: true,
      operatingCloseHour: true,
      operatingCloseMinute: true,
      lateAttendanceWindowMinutes: true,
      supportsSales: true,
      supportsServices: true,
      supportsPurchasing: true
    }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  return shop;
}

function buildAttendanceLockState(
  shop: {
    code: string;
    attendanceCutoffHour?: number | null;
    attendanceCutoffMinute?: number | null;
  },
  attendanceDate: Date
) {
  const normalizedDate = dayjs(attendanceDate).startOf('day');
  const today = dayjs().startOf('day');
  const cutoff = getAttendanceCutoffForShop(shop.code, shop);
  const cutoffAt = normalizedDate.hour(cutoff.hour).minute(cutoff.minute).second(0).millisecond(0);
  const isToday = normalizedDate.isSame(today, 'day');

  return {
    cutoffAt,
    cutoffLabel: cutoffAt.format('hh:mm A'),
    locked: isToday && dayjs().isAfter(cutoffAt)
  };
}

function assertAttendanceOpenAllowed(
  req: Request,
  shop: {
    code: string;
    attendanceCutoffHour?: number | null;
    attendanceCutoffMinute?: number | null;
  },
  attendanceDate: Date
) {
  if (!hasAttendanceDeskAccess(req)) {
    throw new HttpError(403, 'Attendance can be opened by Parts Desk, shop manager, HR, or system admin.');
  }

  const lockState = buildAttendanceLockState(
    {
      code: shop.code,
      attendanceCutoffHour: shop.attendanceCutoffHour,
      attendanceCutoffMinute: shop.attendanceCutoffMinute
    },
    attendanceDate
  );
  if (!lockState.locked || hasAttendanceManagerOverride(req) || !isTodayAttendanceDate(attendanceDate)) {
    return lockState;
  }

  throw new HttpError(
    409,
    `Attendance opening time is closed after ${lockState.cutoffLabel} for ${shop.code}. Only manager/system admin can resolve late attendance.`
  );
}

function assertAttendanceMutationAllowed(
  req: Request,
  shop: {
    code: string;
    attendanceCutoffHour?: number | null;
    attendanceCutoffMinute?: number | null;
  },
  attendanceDate: Date,
  rows: AttendanceInputRow[]
) {
  if (!hasAttendanceDeskAccess(req)) {
    throw new HttpError(403, 'Attendance can be managed by Parts Desk, shop manager, HR, or system admin.');
  }

  assertAttendanceWeeklyOffPolicy(attendanceDate, rows);

  const lockState = buildAttendanceLockState(
    {
      code: shop.code,
      attendanceCutoffHour: shop.attendanceCutoffHour,
      attendanceCutoffMinute: shop.attendanceCutoffMinute
    },
    attendanceDate
  );
  if (!lockState.locked) {
    return lockState;
  }

  if (hasAttendanceManagerOverride(req) || !isTodayAttendanceDate(attendanceDate)) {
    return lockState;
  }

  throw new HttpError(
    409,
    `Attendance is locked after ${lockState.cutoffLabel} for ${shop.code}. After cutoff, only manager/system admin can resolve and submit attendance.`
  );
}

async function assertCentralPayrollAccess(req: Request) {
  if (req.user?.roles.includes('System Admin')) {
    return;
  }

  const mainShop = await getMainStoreShop(prisma);
  if (!req.user?.shopIds.includes(mainShop.id)) {
    throw new HttpError(403, 'Payroll for all shops is managed from Main Store.');
  }
}

async function assertPayrollScopeAccess(req: Request, shopId: string) {
  if (req.user?.roles.includes('System Admin') || req.user?.shopIds.includes(shopId)) {
    return;
  }

  if (!req.user?.permissions.includes(PERMISSIONS.PAYROLL_MANAGE)) {
    throw new HttpError(403, 'No access to this shop payroll.');
  }

  await assertCentralPayrollAccess(req);
}

async function getAttendanceEmployees(shopId: string, employeeIds: string[]) {
  const employees = await prisma.employee.findMany({
    where: {
      id: { in: employeeIds },
      shopId
    },
    select: {
      id: true,
      fullName: true,
      designation: true
    }
  });

  if (employees.length !== employeeIds.length) {
    throw new HttpError(400, 'One or more employees do not belong to this shop');
  }

  return employees;
}

async function assertAttendanceBatchCoversActiveEmployees(shopId: string, rows: AttendanceInputRow[]) {
  const uniqueEmployeeIds = new Set(rows.map((row) => row.employeeId));
  if (uniqueEmployeeIds.size !== rows.length) {
    throw new HttpError(400, 'Attendance contains duplicate employee rows. Keep one row per employee.');
  }

  const activeEmployees = await prisma.employee.findMany({
    where: {
      shopId,
      isActive: true
    },
    select: {
      id: true,
      fullName: true
    },
    orderBy: { fullName: 'asc' }
  });

  const missingEmployees = activeEmployees.filter((employee) => !uniqueEmployeeIds.has(employee.id));
  if (missingEmployees.length > 0) {
    throw new HttpError(
      400,
      `Attendance is incomplete. Mark all active employees first: ${missingEmployees
        .slice(0, 6)
        .map((employee) => employee.fullName)
        .join(', ')}${missingEmployees.length > 6 ? '...' : ''}`
    );
  }
}

async function saveAttendanceRows(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    attendanceDate: Date;
    rows: AttendanceInputRow[];
    createdById?: string;
  }
) {
  const saved = [];

  for (const row of input.rows) {
    const attendance = await tx.attendance.upsert({
      where: {
        employeeId_attendanceDate: {
          employeeId: row.employeeId,
          attendanceDate: input.attendanceDate
        }
      },
      create: {
        shopId: input.shopId,
        employeeId: row.employeeId,
        attendanceDate: input.attendanceDate,
        status: row.status,
        shortLeaveHours: row.status === AttendanceStatus.SHORT_LEAVE ? row.shortLeaveHours ?? null : null,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        notes: normalizeOptionalUppercaseText(row.notes),
        createdById: input.createdById
      },
      update: {
        status: row.status,
        shortLeaveHours: row.status === AttendanceStatus.SHORT_LEAVE ? row.shortLeaveHours ?? null : null,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        notes: normalizeOptionalUppercaseText(row.notes),
        createdById: input.createdById
      }
    });

    saved.push(attendance);
  }

  return saved;
}

async function computeEmployeeTargetMetric(
  tx: Prisma.TransactionClient,
  input: {
    employee: {
      id: string;
      shopId: string;
      userId?: string | null;
      targetMode: EmployeeTargetMode;
      targetServiceSelectionMode?: EmployeeTargetServiceSelectionMode | null;
      targetServiceTypeIds?: string[];
      targetValue?: Prisma.Decimal | number | null;
    };
    monthStart: Date;
    monthEnd: Date;
  }
) {
  const targetValue = Number(input.employee.targetValue ?? 0);

  if (input.employee.targetMode === EmployeeTargetMode.NONE) {
    return { metricValue: targetValue > 0 ? targetValue : 100, progressPercent: 100 };
  }

  if (input.employee.targetMode === EmployeeTargetMode.CUSTOMER_SATISFACTION_PERCENT) {
    const [totalComplaints, resolvedComplaints] = await Promise.all([
      tx.complaint.count({
        where: {
          shopId: input.employee.shopId,
          createdAt: { gte: input.monthStart, lte: input.monthEnd }
        }
      }),
      tx.complaint.count({
        where: {
          shopId: input.employee.shopId,
          createdAt: { gte: input.monthStart, lte: input.monthEnd },
          status: { in: [ComplaintStatus.RESOLVED, ComplaintStatus.CLOSED] }
        }
      })
    ]);

    const metricValue = totalComplaints === 0 ? 100 : Number(((resolvedComplaints / totalComplaints) * 100).toFixed(2));
    const progressPercent = targetValue > 0 ? Math.min(100, Number(((metricValue / targetValue) * 100).toFixed(2))) : metricValue;
    return { metricValue, progressPercent };
  }

  if (!input.employee.userId) {
    return { metricValue: 0, progressPercent: 0 };
  }

  if (input.employee.targetMode === EmployeeTargetMode.TOTAL_SALES_PER_MONTH) {
    const sales = await tx.sale.aggregate({
      where: {
        shopId: input.employee.shopId,
        createdById: input.employee.userId,
        status: SaleStatus.CONFIRMED,
        saleDate: { gte: input.monthStart, lte: input.monthEnd }
      },
      _sum: { netTotal: true }
    });
    const metricValue = Number(sales._sum.netTotal ?? 0);
    const progressPercent = targetValue > 0 ? Math.min(100, Number(((metricValue / targetValue) * 100).toFixed(2))) : 0;
    return { metricValue, progressPercent };
  }

  if (input.employee.targetMode === EmployeeTargetMode.LABOUR_PERCENT) {
    const jobs = await tx.serviceJob.aggregate({
      where: {
        shopId: input.employee.shopId,
        assignedEmployeeId: input.employee.id,
        openedAt: { gte: input.monthStart, lte: input.monthEnd },
        status: { in: [ServiceJobStatus.IN_PROGRESS, ServiceJobStatus.INSPECTION, ServiceJobStatus.WAITING_BILL, ServiceJobStatus.COMPLETED, ServiceJobStatus.CLOSED] }
      },
      _sum: { laborTotal: true }
    });
    const metricValue = Number(jobs._sum.laborTotal ?? 0);
    const progressPercent = targetValue > 0 ? Math.min(100, Number(((metricValue / targetValue) * 100).toFixed(2))) : 0;
    return { metricValue, progressPercent };
  }

  if (input.employee.targetMode === EmployeeTargetMode.SERVICE_DAILY_TARGET) {
    const targetServiceTypeIds = input.employee.targetServiceTypeIds ?? [];
    const selectionMode =
      input.employee.targetServiceSelectionMode ?? EmployeeTargetServiceSelectionMode.COMBINED;
    const where: Prisma.ServiceJobWhereInput = {
      shopId: input.employee.shopId,
      assignedEmployeeId: input.employee.id,
      openedAt: { gte: input.monthStart, lte: input.monthEnd },
      ...(targetServiceTypeIds.length > 0 ? { serviceTypeId: { in: targetServiceTypeIds } } : {})
    };

    let metricValue = 0;
    if (targetServiceTypeIds.length > 1 && selectionMode === EmployeeTargetServiceSelectionMode.INDIVIDUAL) {
      const grouped = await tx.serviceJob.groupBy({
        by: ['serviceTypeId'],
        where,
        _count: { _all: true }
      });
      const countsByServiceType = new Map(grouped.map((row) => [row.serviceTypeId ?? '', row._count._all]));
      metricValue = Math.min(...targetServiceTypeIds.map((serviceTypeId) => countsByServiceType.get(serviceTypeId) ?? 0));
    } else {
      metricValue = await tx.serviceJob.count({ where });
    }

    const progressPercent = targetValue > 0 ? Math.min(100, Number(((metricValue / targetValue) * 100).toFixed(2))) : 0;
    return { metricValue, progressPercent };
  }

  return { metricValue: 0, progressPercent: 0 };
}

function buildAttendanceUnits(records: Array<{ status: AttendanceStatus; attendanceDate?: Date }>, input?: { includeWeeklyOff?: boolean }) {
  return records.reduce((sum, record) => {
    if (!input?.includeWeeklyOff && record.attendanceDate && isWeeklyOffDate(record.attendanceDate)) {
      return sum;
    }
    if (record.status === AttendanceStatus.PRESENT || record.status === AttendanceStatus.SHORT_LEAVE) {
      return sum + 1;
    }
    if (record.status === AttendanceStatus.HALF_DAY) {
      return sum + 0.5;
    }
    return sum;
  }, 0);
}

export const hrRouter = Router();
hrRouter.use(authRequired);

hrRouter.get(
  '/meta',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);
    const shop = await getShopContext(shopId);
    const cutoff = getAttendanceCutoffForShop(shop.code);
    const operatingHours = getShopOperatingHours(shop.code);

    res.json({
      departments: getDepartmentsForShop(shop),
      designations: getDesignationsForShop(shop),
      attendanceCutoff: {
        hour: cutoff.hour,
        minute: cutoff.minute,
        label: dayjs().hour(cutoff.hour).minute(cutoff.minute).format('hh:mm A')
      },
      operatingHours: {
        openLabel: dayjs().hour(operatingHours.openHour).minute(operatingHours.openMinute).format('hh:mm A'),
        closeLabel: dayjs().hour(operatingHours.closeHour).minute(operatingHours.closeMinute).format('hh:mm A')
      },
      weeklyOffDay: 'FRIDAY',
      compensationTypes: Object.values(EmployeeCompensationType),
      targetModes: Object.values(EmployeeTargetMode),
      targetServiceSelectionModes: Object.values(EmployeeTargetServiceSelectionMode)
    });
  })
);

hrRouter.get(
  '/linkable-users',
  requirePermission(PERMISSIONS.HR_MANAGE),
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);

    const users = await prisma.user.findMany({
      where: {
        userShops: {
          some: { shopId }
        }
      },
      select: {
        id: true,
        username: true,
        fullName: true,
        employeeProfile: {
          select: {
            id: true,
            shopId: true,
            fullName: true
          }
        }
      },
      orderBy: { fullName: 'asc' }
    });

    res.json(users);
  })
);

hrRouter.get(
  '/employees',
  validateQuery(employeeListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, lookup } = req.query as z.infer<typeof employeeListQuerySchema>;
    assertShopAccess(req, shopId);

    const employees = lookup
      ? await prisma.employee.findMany({
          where: { shopId },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            department: true,
            designation: true,
            isActive: true,
            useInSalesManagerDropdown: true
          },
          orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }]
        })
      : await prisma.employee.findMany({
          where: { shopId },
          include: {
            documents: {
              select: {
                id: true,
                employeeId: true,
                documentType: true,
                title: true,
                fileName: true,
                mimeType: true,
                expiryDate: true,
                notes: true,
                createdAt: true,
                updatedAt: true
              },
              orderBy: [{ createdAt: 'desc' }]
            },
            user: {
              select: {
                id: true,
                username: true,
                fullName: true,
                status: true
              }
            }
          },
          orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }]
        });
    res.json(employees);
  })
);

hrRouter.post(
  '/employees',
  requirePermission(PERMISSIONS.HR_MANAGE),
  validateBody(employeeSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const payload = normalizeEmployeePayload(req.body);

    const employeeNo =
      req.body.employeeNo ?? buildCode('EMP', await prisma.employee.count({ where: { shopId: req.body.shopId } }));

    await assertEmployeeTargetServiceTypes(req.body.shopId, payload.targetServiceTypeIds);
    await assertEmployeeLinkedUserAvailability(req.body.shopId, payload.userId);

    const employee = await prisma.employee.create({
      data: {
        shop: {
          connect: { id: req.body.shopId }
        },
        employeeNo,
        ...(payload.userId ? { user: buildEmployeeUserRelation(payload.userId) } : {}),
        fullName: payload.fullName,
        phone: payload.phone,
        email: payload.email,
        photoDataUrl: payload.photoDataUrl,
        cnic: payload.cnic,
        cnicExpiryDate: payload.cnicExpiryDate,
        dateOfBirth: payload.dateOfBirth,
        address: payload.address,
        fatherName: payload.fatherName,
        fatherPhone: payload.fatherPhone,
        motherName: payload.motherName,
        motherPhone: payload.motherPhone,
        siblingContactNumbers: payload.siblingContactNumbers,
        emergencyContactName: payload.emergencyContactName,
        emergencyContactPhone: payload.emergencyContactPhone,
        emergencyContactRelation: payload.emergencyContactRelation,
        secondaryEmergencyName: payload.secondaryEmergencyName,
        secondaryEmergencyPhone: payload.secondaryEmergencyPhone,
        secondaryEmergencyRelation: payload.secondaryEmergencyRelation,
        nationality: payload.nationality,
        maritalStatus: payload.maritalStatus,
        bloodGroup: payload.bloodGroup,
        educationSummary: payload.educationSummary,
        previousEmploymentSummary: payload.previousEmploymentSummary,
        referenceName: payload.referenceName,
        referencePhone: payload.referencePhone,
        referenceRelation: payload.referenceRelation,
        medicalNotes: payload.medicalNotes,
        notes: payload.notes,
        department: payload.department,
        designation: payload.designation,
        compensationType: payload.compensationType,
        basicSalary: payload.basicSalary ?? 0,
        dailyWage: payload.dailyWage ?? 0,
        targetMode: payload.targetMode,
        targetServiceSelectionMode: payload.targetServiceSelectionMode,
        targetServiceTypeIds: payload.targetServiceTypeIds,
        targetValue: payload.targetValue ?? null,
        attendanceWeightPercent: payload.attendanceWeightPercent,
        targetWeightPercent: payload.targetWeightPercent,
        isActive: payload.isActive,
        useInSalesManagerDropdown: payload.useInSalesManagerDropdown,
        joinDate: payload.joinDate
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            status: true
          }
        }
      }
    });

    res.status(201).json(employee);
  })
);

hrRouter.put(
  '/employees/:id',
  requirePermission(PERMISSIONS.HR_MANAGE),
  validateBody(employeeUpdateSchema),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, employee.shopId);
    const payload = normalizeEmployeePayload(req.body);

    await assertEmployeeTargetServiceTypes(employee.shopId, payload.targetServiceTypeIds);
    await assertEmployeeLinkedUserAvailability(employee.shopId, payload.userId, employee.id);

    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: {
        user: buildEmployeeUserRelation(payload.userId),
        fullName: payload.fullName,
        phone: payload.phone,
        email: payload.email,
        photoDataUrl: payload.photoDataUrl,
        cnic: payload.cnic,
        cnicExpiryDate: payload.cnicExpiryDate,
        dateOfBirth: payload.dateOfBirth,
        address: payload.address,
        fatherName: payload.fatherName,
        fatherPhone: payload.fatherPhone,
        motherName: payload.motherName,
        motherPhone: payload.motherPhone,
        siblingContactNumbers: payload.siblingContactNumbers,
        emergencyContactName: payload.emergencyContactName,
        emergencyContactPhone: payload.emergencyContactPhone,
        emergencyContactRelation: payload.emergencyContactRelation,
        secondaryEmergencyName: payload.secondaryEmergencyName,
        secondaryEmergencyPhone: payload.secondaryEmergencyPhone,
        secondaryEmergencyRelation: payload.secondaryEmergencyRelation,
        nationality: payload.nationality,
        maritalStatus: payload.maritalStatus,
        bloodGroup: payload.bloodGroup,
        educationSummary: payload.educationSummary,
        previousEmploymentSummary: payload.previousEmploymentSummary,
        referenceName: payload.referenceName,
        referencePhone: payload.referencePhone,
        referenceRelation: payload.referenceRelation,
        medicalNotes: payload.medicalNotes,
        notes: payload.notes,
        department: payload.department,
        designation: payload.designation,
        compensationType: payload.compensationType,
        basicSalary: payload.basicSalary ?? 0,
        dailyWage: payload.dailyWage ?? 0,
        targetMode: payload.targetMode,
        targetServiceSelectionMode: payload.targetServiceSelectionMode,
        targetServiceTypeIds: payload.targetServiceTypeIds,
        targetValue: payload.targetValue ?? null,
        attendanceWeightPercent: payload.attendanceWeightPercent,
        targetWeightPercent: payload.targetWeightPercent,
        isActive: payload.isActive,
        useInSalesManagerDropdown: payload.useInSalesManagerDropdown,
        joinDate: payload.joinDate
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            status: true
          }
        }
      }
    });

    res.json(updated);
  })
);

hrRouter.get(
  '/employees/:id/documents',
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUniqueOrThrow({
      where: { id: req.params.id },
      select: { id: true, shopId: true }
    });
    assertShopAccess(req, employee.shopId);

    const documents = await prisma.employeeDocument.findMany({
      where: { employeeId: employee.id },
      orderBy: [{ createdAt: 'desc' }, { title: 'asc' }]
    });

    res.json(documents);
  })
);

hrRouter.post(
  '/employees/:id/documents',
  requirePermission(PERMISSIONS.HR_MANAGE),
  validateBody(employeeDocumentSchema),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUniqueOrThrow({
      where: { id: req.params.id },
      select: { id: true, shopId: true }
    });
    assertShopAccess(req, employee.shopId);

    const document = await prisma.employeeDocument.create({
      data: {
        employeeId: employee.id,
        documentType: req.body.documentType,
        title: normalizeUppercaseText(req.body.title?.trim() || req.body.fileName),
        fileName: String(req.body.fileName).trim(),
        mimeType: String(req.body.mimeType).trim(),
        fileDataUrl: String(req.body.fileDataUrl).trim(),
        expiryDate: req.body.expiryDate ?? null,
        notes: normalizeOptionalUppercaseText(req.body.notes)
      }
    });

    res.status(201).json(document);
  })
);

hrRouter.delete(
  '/employees/:id/documents/:documentId',
  requirePermission(PERMISSIONS.HR_MANAGE),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUniqueOrThrow({
      where: { id: req.params.id },
      select: { id: true, shopId: true }
    });
    assertShopAccess(req, employee.shopId);

    const document = await prisma.employeeDocument.findFirst({
      where: {
        id: req.params.documentId,
        employeeId: employee.id
      },
      select: { id: true }
    });

    if (!document) {
      throw new HttpError(404, 'Employee document not found');
    }

    await prisma.employeeDocument.delete({ where: { id: document.id } });
    res.json({ ok: true });
  })
);

hrRouter.get(
  '/attendance',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    const from = String(req.query.from || dayjs().startOf('month').toISOString());
    const to = String(req.query.to || dayjs().endOf('month').toISOString());
    assertShopAccess(req, shopId);

    const attendanceDate = dayjs().startOf('day').toDate();
    const [shop, records] = await Promise.all([
      getShopContext(shopId),
      prisma.attendance.findMany({
        where: {
          shopId,
          attendanceDate: {
            gte: new Date(from),
            lte: new Date(to)
          }
        },
        include: {
          employee: {
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  fullName: true
                }
              }
            }
          }
        },
        orderBy: [{ attendanceDate: 'desc' }, { employee: { fullName: 'asc' } }]
      })
    ]);

    const todayLock = buildAttendanceLockState(shop, attendanceDate);
    const control = await getAttendanceDayControl(prisma, shop.id, attendanceDate);
    const gate = buildAttendanceDayGate({
      shop,
      attendanceDate,
      control,
      currentUserId: req.user?.id,
      currentUserCanOverride: canOverrideAttendanceSession(req)
    });

    res.json({
      records,
      lock: {
        ...gate,
        locked: todayLock.locked
      }
    });
  })
);

hrRouter.post(
  '/attendance/open',
  validateBody(attendanceOpenSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const shop = await getShopContext(req.body.shopId);
    const attendanceDate = dayjs(req.body.attendanceDate ?? new Date()).startOf('day').toDate();
    const lockState = assertAttendanceOpenAllowed(req, shop, attendanceDate);
    const reopenReason = normalizeOptionalUppercaseText(req.body.reopenReason);
    const canOverrideExisting = canOverrideAttendanceSession(req);

    const control = await prisma.$transaction(async (tx) => {
      const existing = await getAttendanceDayControl(tx, shop.id, attendanceDate);
      const existingGate = existing
        ? buildAttendanceDayGate({
            shop,
            attendanceDate,
            control: existing,
            currentUserId: req.user?.id,
            currentUserCanOverride: canOverrideExisting
          })
        : null;
      const reopened = Boolean(existingGate?.submissionWindowExpired && canOverrideExisting);

      const nextControl = await openAttendanceDayControl({
        db: tx,
        shop,
        attendanceDate,
        userId: String(req.user?.id),
        canOverrideExisting,
        reopenReason
      });

      if (reopened) {
        await audit(tx, {
          shopId: shop.id,
          userId: req.user?.id,
          action: 'REOPEN',
          entity: 'AttendanceDayControl',
          entityId: nextControl.id,
          details: {
            shopCode: shop.code,
            attendanceDate: dayjs(attendanceDate).format('YYYY-MM-DD'),
            reason: reopenReason,
            previousOpenedByName: existingGate?.openedByName ?? null,
            previousSubmittedByName: existingGate?.submittedByName ?? null,
            previousSubmissionDeadlineLabel: existingGate?.submissionDeadlineLabel ?? null
          }
        });
      }

      return nextControl;
    });

    const gate = buildAttendanceDayGate({
      shop,
      attendanceDate,
      control,
      currentUserId: req.user?.id,
      currentUserCanOverride: canOverrideExisting
    });

    res.status(201).json({
      control,
      lock: {
        ...gate,
        locked: lockState.locked
      }
    });
  })
);

hrRouter.post(
  '/attendance/batch',
  validateBody(attendanceBatchSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const shop = await getShopContext(req.body.shopId);
    const attendanceDate = dayjs(req.body.attendanceDate).startOf('day').toDate();
    const rows: AttendanceInputRow[] = req.body.rows.map((row) => ({
      employeeId: row.employeeId,
      status: row.status,
      shortLeaveHours: row.shortLeaveHours,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      notes: row.notes
    }));
    const isFinalSubmit = Boolean(req.body.submit);
    const lockState = assertAttendanceMutationAllowed(req, shop, attendanceDate, rows);
    const control = await assertAttendanceDayCanBeSubmitted({
      db: prisma,
      shop,
      attendanceDate,
      userId: req.user?.id,
      canOverrideOwnership: canOverrideAttendanceSession(req)
    });

    const employeeIds: string[] = Array.from(new Set(rows.map((row) => row.employeeId)));
    await getAttendanceEmployees(req.body.shopId, employeeIds);
    if (isFinalSubmit && isTodayAttendanceDate(attendanceDate)) {
      await assertAttendanceBatchCoversActiveEmployees(req.body.shopId, rows);
    }

    const result = await prisma.$transaction(async (tx) => {
      const savedRows = await saveAttendanceRows(tx, {
        shopId: req.body.shopId,
        attendanceDate,
        rows,
        createdById: req.user?.id
      });
      if (control) {
        if (isFinalSubmit) {
          await markAttendanceDaySubmitted({
            db: tx,
            controlId: control.id,
            userId: req.user?.id
          });
        } else {
          await tx.attendanceDayControl.update({
            where: { id: control.id },
            data: {
              lastSavedById: req.user?.id ?? null,
              lastSavedAt: new Date()
            }
          });
        }
      }
      return savedRows;
    });

    const nextGate =
      control && isTodayAttendanceDate(attendanceDate)
        ? await buildTodayAttendanceDayGate(prisma, shop, req.user?.id)
        : buildAttendanceDayGate({
            shop,
            attendanceDate,
            control: await getAttendanceDayControl(prisma, shop.id, attendanceDate),
            currentUserId: req.user?.id,
            currentUserCanOverride: canOverrideAttendanceSession(req)
          });

    res.status(201).json({
      rows: result,
      lock: {
        ...nextGate,
        locked: lockState.locked,
        cutoffLabel: nextGate.cutoffLabel,
        shopCode: nextGate.shopCode
      }
    });
  })
);

hrRouter.post(
  '/attendance',
  validateBody(singleAttendanceSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const shop = await getShopContext(req.body.shopId);
    const attendanceDate = dayjs(req.body.attendanceDate).startOf('day').toDate();
    const rows: AttendanceInputRow[] = [
      {
        employeeId: req.body.employeeId,
        status: req.body.status,
        shortLeaveHours: req.body.shortLeaveHours,
        checkIn: req.body.checkIn,
        checkOut: req.body.checkOut,
        notes: req.body.notes
      }
    ];

    const lockState = assertAttendanceMutationAllowed(req, shop, attendanceDate, rows);
    const control = await assertAttendanceDayCanBeSubmitted({
      db: prisma,
      shop,
      attendanceDate,
      userId: req.user?.id,
      canOverrideOwnership: canOverrideAttendanceSession(req)
    });
    await getAttendanceEmployees(req.body.shopId, [req.body.employeeId]);

    const saved = await prisma.$transaction(async (tx) => {
      const savedRows = await saveAttendanceRows(tx, {
        shopId: req.body.shopId,
        attendanceDate,
        rows,
        createdById: req.user?.id
      });

      if (control) {
        await tx.attendanceDayControl.update({
          where: { id: control.id },
          data: {
            lastSavedById: req.user?.id ?? null,
            lastSavedAt: new Date()
          }
        });
      }

      return savedRows;
    });

    res.status(201).json({
      row: saved[0],
      lock: {
        locked: lockState.locked,
        cutoffLabel: lockState.cutoffLabel,
        shopCode: shop.code
      }
    });
  })
);

hrRouter.get(
  '/leave-applications',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);

    const applications = await prisma.leaveApplication.findMany({
      where: { shopId },
      include: {
        employee: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        },
        requestedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        reviewedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      },
      orderBy: [{ leaveDate: 'desc' }, { createdAt: 'desc' }]
    });

    res.json(applications);
  })
);

hrRouter.post(
  '/leave-applications',
  validateBody(leaveApplicationSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const employee = await prisma.employee.findFirst({
      where: {
        id: req.body.employeeId,
        shopId: req.body.shopId
      },
      select: {
        id: true,
        userId: true,
        fullName: true,
        department: true,
        designation: true
      }
    });

    if (!employee) {
      throw new HttpError(404, 'Employee not found for this shop');
    }

    if (!canSubmitLeaveApplication(req, employee)) {
      throw new HttpError(403, 'You are not allowed to submit leave applications for this employee.');
    }

    const leaveDate = dayjs(req.body.leaveDate).startOf('day').toDate();
    const existing = await prisma.leaveApplication.findFirst({
      where: {
        employeeId: employee.id,
        leaveDate,
        status: { in: [LeaveApplicationStatus.PENDING, LeaveApplicationStatus.APPROVED] }
      },
      select: { id: true, status: true }
    });

    if (existing) {
      throw new HttpError(409, 'A leave application already exists for this employee on that date.');
    }

    const approverLane = getLeaveApprovalLane(employee);

    const created = await prisma.leaveApplication.create({
      data: {
        shopId: req.body.shopId,
        employeeId: employee.id,
        leaveDate,
        leaveType: req.body.leaveType,
        shortLeaveHours: req.body.leaveType === LeaveApplicationType.SHORT_LEAVE ? req.body.shortLeaveHours ?? null : null,
        reason: normalizeUppercaseText(req.body.reason),
        approverLane,
        requestedById: req.user?.id
      },
      include: {
        employee: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        },
        requestedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        reviewedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      }
    });

    res.status(201).json({
      ...created,
      approverLaneLabel: getLeaveApprovalLaneLabel(approverLane)
    });
  })
);

hrRouter.patch(
  '/leave-applications/:id/review',
  validateBody(leaveReviewSchema),
  asyncHandler(async (req, res) => {
    const leaveApplication = await prisma.leaveApplication.findUnique({
      where: { id: req.params.id },
      include: {
        employee: {
          select: {
            id: true,
            userId: true,
            shopId: true,
            fullName: true
          }
        }
      }
    });

    if (!leaveApplication) {
      throw new HttpError(404, 'Leave application not found');
    }

    assertShopAccess(req, leaveApplication.shopId);

    if (leaveApplication.status !== LeaveApplicationStatus.PENDING) {
      throw new HttpError(409, 'This leave application has already been reviewed.');
    }

    if (!canReviewLeaveApplication(req, leaveApplication)) {
      throw new HttpError(403, 'You are not allowed to review this leave application.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      const status = req.body.decision === 'APPROVE' ? LeaveApplicationStatus.APPROVED : LeaveApplicationStatus.REJECTED;
      const updated = await tx.leaveApplication.update({
        where: { id: leaveApplication.id },
        data: {
          status,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          reviewNotes: normalizeOptionalUppercaseText(req.body.reviewNotes)
        },
        include: {
          employee: {
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  fullName: true
                }
              }
            }
          },
          requestedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          },
          reviewedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          }
        }
      });

      if (status === LeaveApplicationStatus.APPROVED) {
        await saveAttendanceRows(tx, {
          shopId: leaveApplication.shopId,
          attendanceDate: leaveApplication.leaveDate,
          rows: [
            {
              employeeId: leaveApplication.employeeId,
              status:
                updated.leaveType === LeaveApplicationType.LEAVE
                  ? AttendanceStatus.LEAVE
                  : updated.leaveType === LeaveApplicationType.HALF_DAY
                    ? AttendanceStatus.HALF_DAY
                    : AttendanceStatus.SHORT_LEAVE,
              shortLeaveHours:
                updated.leaveType === LeaveApplicationType.SHORT_LEAVE ? Number(updated.shortLeaveHours ?? 0) || undefined : undefined,
              notes: `APPROVED LEAVE APPLICATION`
            }
          ],
          createdById: req.user?.id
        });
      }

      return updated;
    });

    res.json({
      ...reviewed,
      approverLaneLabel: getLeaveApprovalLaneLabel(reviewed.approverLane as LeaveApprovalLane)
    });
  })
);

hrRouter.get(
  '/payroll',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    await assertPayrollScopeAccess(req, shopId);

    const payrolls = await prisma.payroll.findMany({
      where: { shopId },
      include: {
        employee: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        },
        generatedBy: true
      },
      orderBy: [{ payrollMonth: 'desc' }, { employee: { fullName: 'asc' } }]
    });

    res.json(payrolls);
  })
);

hrRouter.post(
  '/payroll/generate',
  requirePermission(PERMISSIONS.PAYROLL_MANAGE),
  validateBody(payrollSchema),
  asyncHandler(async (req, res) => {
    const { shopId, payrollMonth, allowances, deductions } = req.body;
    await assertCentralPayrollAccess(req);
    const shop = await getShopContext(shopId);
    await assertPayrollAttendanceFinality(prisma, {
      shopId,
      shopCode: shop.code,
      payrollMonth
    });

    const [year, month] = payrollMonth.split('-').map(Number);
    const monthStart = dayjs(`${year}-${month}-01`).startOf('month');
    const monthEnd = monthStart.isSame(dayjs(), 'month') ? dayjs().endOf('day') : monthStart.endOf('month');

    const employees = await prisma.employee.findMany({
      where: { shopId, isActive: true },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      }
    });

    const result = await prisma.$transaction(async (tx) => {
      const generated = [];

      for (const employee of employees) {
        const existingPayroll = await tx.payroll.findUnique({
          where: {
            employeeId_payrollMonth: {
              employeeId: employee.id,
              payrollMonth
            }
          },
          select: {
            id: true,
            status: true
          }
        });

        if (existingPayroll?.status === PayrollStatus.PAID) {
          throw new HttpError(409, `Payroll ${payrollMonth} for ${employee.fullName} is already paid and cannot be regenerated.`);
        }

        const attendance = await tx.attendance.findMany({
          where: {
            employeeId: employee.id,
            attendanceDate: {
              gte: monthStart.toDate(),
              lte: monthEnd.toDate()
            }
          }
        });

        const employeeJoinDay = dayjs(employee.joinDate).startOf('day');
        const effectiveStart = employeeJoinDay.isAfter(monthStart, 'day') ? employeeJoinDay : monthStart;
        const workingDays = effectiveStart.isAfter(monthEnd, 'day') ? 0 : countWorkingDaysForPayroll(effectiveStart.toDate(), monthEnd.toDate());
        const attendanceUnits = Number(
          buildAttendanceUnits(
            attendance.map((record) => ({
              status: record.status,
              attendanceDate: record.attendanceDate
            }))
          ).toFixed(2)
        );
        const attendanceFactor = workingDays > 0 ? Math.min(1, attendanceUnits / workingDays) : 1;

        const { metricValue, progressPercent } = await computeEmployeeTargetMetric(tx, {
          employee,
          monthStart: monthStart.toDate(),
          monthEnd: monthEnd.toDate()
        });

        let attendanceComponent = 0;
        let targetComponent = 0;
        let gross = 0;

        if (employee.compensationType === EmployeeCompensationType.WAGES) {
          attendanceComponent = Number(employee.dailyWage ?? 0) * attendanceUnits;
          gross = attendanceComponent + allowances;
        } else {
          const attendanceWeight = Number(employee.attendanceWeightPercent ?? 0) / 100;
          const targetWeight = Number(employee.targetWeightPercent ?? 0) / 100;
          attendanceComponent = Number((Number(employee.basicSalary) * attendanceWeight * attendanceFactor).toFixed(2));
          targetComponent = Number((Number(employee.basicSalary) * targetWeight * (progressPercent / 100)).toFixed(2));
          gross = attendanceComponent + targetComponent + allowances;
        }

        const net = Math.max(0, Number((gross - deductions).toFixed(2)));

        const payroll = await tx.payroll.upsert({
          where: {
            employeeId_payrollMonth: {
              employeeId: employee.id,
              payrollMonth
            }
          },
          create: {
            shopId,
            employeeId: employee.id,
            payrollMonth,
            basicSalary: employee.compensationType === EmployeeCompensationType.WAGES ? employee.dailyWage : employee.basicSalary,
            attendanceUnits,
            attendanceComponent,
            targetComponent,
            targetMetricValue: metricValue,
            targetProgressPercent: progressPercent,
            allowances,
            deductions,
            netSalary: net,
            status: PayrollStatus.GENERATED,
            generatedById: req.user?.id
          },
          update: {
            basicSalary: employee.compensationType === EmployeeCompensationType.WAGES ? employee.dailyWage : employee.basicSalary,
            attendanceUnits,
            attendanceComponent,
            targetComponent,
            targetMetricValue: metricValue,
            targetProgressPercent: progressPercent,
            allowances,
            deductions,
            netSalary: net,
            generatedById: req.user?.id,
            status: PayrollStatus.GENERATED
          }
        });

        await tx.financialTransaction.deleteMany({
          where: {
            source: FinancialSource.PAYROLL,
            sourceRefId: payroll.id
          }
        });

        await createBalancedFinancialEntries(
          tx,
          [
            {
              shopId,
              accountHeadCode: 'PAYROLL',
              source: FinancialSource.PAYROLL,
              sourceRefId: payroll.id,
              description: `Payroll ${payrollMonth} for ${employee.fullName}`,
              direction: FinancialDirection.DEBIT,
              amount: net,
              createdById: req.user?.id
            },
            {
              shopId,
              accountHeadCode: 'PAYROLL_PAYABLE',
              source: FinancialSource.PAYROLL,
              sourceRefId: payroll.id,
              description: `Payroll payable ${payrollMonth} for ${employee.fullName}`,
              direction: FinancialDirection.CREDIT,
              amount: net,
              createdById: req.user?.id
            }
          ],
          { label: `Payroll generation ${payrollMonth} ${employee.fullName}` }
        );

        generated.push(payroll);
      }

      return generated;
    });

    res.status(201).json(result);
  })
);

hrRouter.patch(
  '/payroll/:id/pay',
  requirePermission(PERMISSIONS.PAYROLL_MANAGE),
  validateBody(payrollPaySchema),
  asyncHandler(async (req, res) => {
    await assertCentralPayrollAccess(req);

    const payroll = await prisma.payroll.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        employee: true
      }
    });

    if (payroll.status === PayrollStatus.PAID) {
      throw new HttpError(409, 'Payroll is already marked as paid.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const mainShop = await getMainStoreShop(tx);
      const paidByAccount = await tx.accountHead.findFirst({
        where: {
          id: req.body.paidByAccountHeadId,
          shopId: mainShop.id
        },
        include: {
          parentAccountHead: {
            select: {
              code: true
            }
          }
        }
      });

      if (!paidByAccount) {
        throw new HttpError(404, 'Main Store payroll funding account was not found.');
      }

      const payerCode = paidByAccount.parentAccountHead?.code ?? paidByAccount.code;
      if (payerCode !== 'CASH' && payerCode !== 'CASH_ADMIN') {
        throw new HttpError(400, 'Payroll can be paid only from Main Store Cash or Cash Admin.');
      }

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId: payroll.shopId,
            accountHeadCode: 'PAYROLL_PAYABLE',
            source: FinancialSource.PAYROLL,
            sourceRefId: payroll.id,
            description: `Payroll payable cleared for ${payroll.employee.fullName} (${payroll.payrollMonth})`,
            direction: FinancialDirection.DEBIT,
            amount: Number(payroll.netSalary ?? 0),
            createdById: req.user?.id
          },
          {
            shopId: mainShop.id,
            accountHeadId: paidByAccount.id,
            source: FinancialSource.PAYROLL,
            sourceRefId: payroll.id,
            description: `Payroll paid for ${payroll.employee.fullName} (${payroll.payrollMonth})`,
            direction: FinancialDirection.CREDIT,
            amount: Number(payroll.netSalary ?? 0),
            createdById: req.user?.id
          }
        ],
        { label: `Payroll payment ${payroll.payrollMonth} ${payroll.employee.fullName}` }
      );

      return tx.payroll.update({
        where: { id: payroll.id },
        data: {
          status: PayrollStatus.PAID,
          paidAt: new Date(),
          paidById: req.user?.id,
          paidByAccountHeadId: paidByAccount.id
        }
      });
    });

    res.json(updated);
  })
);

// ─── Hierarchy management ────────────────────────────────────────────────────

/**
 * Given an employeeId, walk up to the nearest direct manager within the same shop.
 * Returns the managerId or null if there is no manager assigned.
 */
async function findApprovingManager(employeeId: string, shopId: string): Promise<string | null> {
  const emp = await prisma.employee.findFirst({
    where: { id: employeeId },
    select: { managerId: true }
  });
  return emp?.managerId ?? null;
}

/**
 * Build a flat list of employees for the given shop and return it together with
 * the managerId so clients can construct a tree themselves.
 */
hrRouter.get(
  '/hierarchy',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);

    const employees = await prisma.employee.findMany({
      where: { shopId },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        department: true,
        designation: true,
        isActive: true,
        managerId: true,
        userId: true
      },
      orderBy: [{ isActive: 'desc' }, { fullName: 'asc' }]
    });

    res.json(employees);
  })
);

const setManagerSchema = z.object({
  managerId: z.string().uuid()
});

hrRouter.put(
  '/employees/:id/manager',
  requirePermission(PERMISSIONS.HR_MANAGE),
  validateBody(setManagerSchema),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUnique({
      where: { id: req.params.id },
      select: { id: true, shopId: true }
    });

    if (!employee) {
      throw new HttpError(404, 'Employee not found');
    }

    assertShopAccess(req, employee.shopId);

    if (req.body.managerId === req.params.id) {
      throw new HttpError(400, 'An employee cannot be their own manager');
    }

    const manager = await prisma.employee.findFirst({
      where: { id: req.body.managerId, shopId: employee.shopId },
      select: { id: true }
    });

    if (!manager) {
      throw new HttpError(404, 'Manager not found in this shop');
    }

    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: { managerId: req.body.managerId },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        department: true,
        designation: true,
        isActive: true,
        managerId: true
      }
    });

    res.json(updated);
  })
);

hrRouter.delete(
  '/employees/:id/manager',
  requirePermission(PERMISSIONS.HR_MANAGE),
  asyncHandler(async (req, res) => {
    const employee = await prisma.employee.findUnique({
      where: { id: req.params.id },
      select: { id: true, shopId: true }
    });

    if (!employee) {
      throw new HttpError(404, 'Employee not found');
    }

    assertShopAccess(req, employee.shopId);

    const updated = await prisma.employee.update({
      where: { id: employee.id },
      data: { managerId: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        department: true,
        designation: true,
        isActive: true,
        managerId: true
      }
    });

    res.json(updated);
  })
);

// ─── Approval requests ───────────────────────────────────────────────────────

const approvalRequestInclude = {
  requestedByUser: {
    select: { id: true, username: true, fullName: true }
  },
  reviewedByUser: {
    select: { id: true, username: true, fullName: true }
  },
  requestedByEmp: {
    select: { id: true, employeeNo: true, fullName: true, designation: true }
  },
  reviewedByEmp: {
    select: { id: true, employeeNo: true, fullName: true, designation: true }
  }
} as const;

async function nextApprovalRequestNo(): Promise<string> {
  const latest = await prisma.approvalRequest.findFirst({
    where: { requestNo: { startsWith: 'APR-' } },
    select: { requestNo: true },
    orderBy: { requestNo: 'desc' }
  });

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const requestNo = nextCodeFromLatest('APR', latest?.requestNo, attempt);
    const exists = await prisma.approvalRequest.findFirst({ where: { requestNo }, select: { id: true } });
    if (!exists) {
      return requestNo;
    }
  }

  throw new HttpError(500, 'Failed to generate approval request number');
}

hrRouter.get(
  '/approvals',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    const statusFilter = String(req.query.status || '');
    assertShopAccess(req, shopId);

    const isSystemAdmin = req.user?.roles.includes('System Admin');

    // Build the where clause
    const where: Prisma.ApprovalRequestWhereInput = { shopId };

    if (statusFilter && Object.values(ApprovalRequestStatus).includes(statusFilter as ApprovalRequestStatus)) {
      where.status = statusFilter as ApprovalRequestStatus;
    }

    if (!isSystemAdmin) {
      // Non-admins only see requests assigned to their employee record
      const userEmployeeId = req.user?.employeeProfile?.id;
      if (!userEmployeeId) {
        return res.json([]);
      }
      where.assignedToEmpId = userEmployeeId;
    }

    const approvals = await prisma.approvalRequest.findMany({
      where,
      include: approvalRequestInclude,
      orderBy: [{ createdAt: 'desc' }]
    });

    res.json(approvals);
  })
);

hrRouter.get(
  '/approvals/pending-for-me',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);

    const isSystemAdmin = req.user?.roles.includes('System Admin');

    let where: Prisma.ApprovalRequestWhereInput;

    if (isSystemAdmin) {
      where = { shopId, status: ApprovalRequestStatus.PENDING };
    } else {
      const userEmployeeId = req.user?.employeeProfile?.id;
      if (!userEmployeeId) {
        return res.json([]);
      }
      where = {
        shopId,
        status: ApprovalRequestStatus.PENDING,
        assignedToEmpId: userEmployeeId
      };
    }

    const approvals = await prisma.approvalRequest.findMany({
      where,
      include: approvalRequestInclude,
      orderBy: [{ createdAt: 'desc' }]
    });

    res.json(approvals);
  })
);

const approvalReviewSchema = z.object({
  status: z.enum([ApprovalRequestStatus.APPROVED, ApprovalRequestStatus.REJECTED]),
  reviewNotes: z.string().trim().optional()
});

const approvalReassignSchema = z.object({
  assignedToEmpId: z.string().uuid(),
  reason: z.string().trim().min(3).max(300)
});

function canManageApprovalReassignment(req: Request, approval: { shopId: string }) {
  assertShopAccess(req, approval.shopId);
  return Boolean(
    req.user?.roles.includes('System Admin') ||
      req.user?.permissions.includes(PERMISSIONS.HR_MANAGE) ||
      isManagerialDesignation(req.user?.employeeProfile?.designation)
  );
}

async function getApprovalReassignCandidates(approval: { shopId: string; assignedToEmpId?: string | null }) {
  const employees = await prisma.employee.findMany({
    where: {
      shopId: approval.shopId,
      isActive: true,
      userId: { not: null },
      ...(approval.assignedToEmpId ? { id: { not: approval.assignedToEmpId } } : {}),
      user: {
        status: 'ACTIVE',
        userShops: {
          some: {
            shopId: approval.shopId
          }
        }
      }
    },
    select: {
      id: true,
      employeeNo: true,
      fullName: true,
      designation: true,
      department: true,
      user: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      }
    }
  });

  return employees
    .map((employee) => ({
      id: employee.id,
      employeeNo: employee.employeeNo,
      fullName: employee.fullName,
      designation: employee.designation,
      department: employee.department,
      userId: employee.user?.id ?? null,
      username: employee.user?.username ?? null,
      isManagerial: isManagerialDesignation(employee.designation)
    }))
    .sort((left, right) => {
      if (left.isManagerial !== right.isManagerial) {
        return left.isManagerial ? -1 : 1;
      }
      return left.fullName.localeCompare(right.fullName);
    });
}

hrRouter.patch(
  '/approvals/:id/review',
  validateBody(approvalReviewSchema),
  asyncHandler(async (req, res) => {
    const approval = await prisma.approvalRequest.findUnique({
      where: { id: req.params.id },
      include: approvalRequestInclude
    });

    if (!approval) {
      throw new HttpError(404, 'Approval request not found');
    }

    assertShopAccess(req, approval.shopId);

    if (approval.status !== ApprovalRequestStatus.PENDING) {
      throw new HttpError(409, 'This approval request has already been reviewed or is no longer pending.');
    }

    const isSystemAdmin = req.user?.roles.includes('System Admin');
    const userEmployeeId = req.user?.employeeProfile?.id;

    if (!isSystemAdmin && (!userEmployeeId || approval.assignedToEmpId !== userEmployeeId)) {
      throw new HttpError(403, 'You are not assigned to review this approval request.');
    }

    const updated = await prisma.approvalRequest.update({
      where: { id: approval.id },
      data: {
        status: req.body.status,
        reviewedByUserId: req.user?.id ?? null,
        reviewedByEmpId: userEmployeeId ?? null,
        reviewNotes: req.body.reviewNotes ? normalizeOptionalUppercaseText(req.body.reviewNotes) : null,
        reviewedAt: new Date()
      },
      include: approvalRequestInclude
    });

    res.json(updated);
  })
);

hrRouter.get(
  '/approvals/:id/reassign-candidates',
  asyncHandler(async (req, res) => {
    const approval = await prisma.approvalRequest.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        shopId: true,
        requestNo: true,
        requestType: true,
        status: true,
        assignedToEmpId: true,
        shop: {
          select: {
            id: true,
            code: true,
            name: true
          }
        }
      }
    });

    if (!approval) {
      throw new HttpError(404, 'Approval request not found');
    }

    if (!canManageApprovalReassignment(req, approval)) {
      throw new HttpError(403, 'You are not allowed to reassign this approval request.');
    }

    if (approval.status !== ApprovalRequestStatus.PENDING) {
      throw new HttpError(409, 'Only pending approval requests can be reassigned.');
    }

    const [candidates, currentAssignee] = await Promise.all([
      getApprovalReassignCandidates(approval),
      approval.assignedToEmpId
        ? prisma.employee.findUnique({
            where: { id: approval.assignedToEmpId },
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              designation: true,
              user: {
                select: {
                  id: true,
                  username: true,
                  fullName: true
                }
              }
            }
          })
        : Promise.resolve(null)
    ]);

    res.json({
      approval: {
        id: approval.id,
        requestNo: approval.requestNo,
        requestType: approval.requestType,
        shop: approval.shop,
        currentAssignee: currentAssignee
          ? {
              id: currentAssignee.id,
              employeeNo: currentAssignee.employeeNo,
              fullName: currentAssignee.fullName,
              designation: currentAssignee.designation,
              username: currentAssignee.user?.username ?? null
            }
          : null
      },
      candidates
    });
  })
);

hrRouter.patch(
  '/approvals/:id/reassign',
  validateBody(approvalReassignSchema),
  asyncHandler(async (req, res) => {
    const approval = await prisma.approvalRequest.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        shopId: true,
        requestNo: true,
        requestType: true,
        status: true,
        assignedToEmpId: true
      }
    });

    if (!approval) {
      throw new HttpError(404, 'Approval request not found');
    }

    if (!canManageApprovalReassignment(req, approval)) {
      throw new HttpError(403, 'You are not allowed to reassign this approval request.');
    }

    if (approval.status !== ApprovalRequestStatus.PENDING) {
      throw new HttpError(409, 'Only pending approval requests can be reassigned.');
    }

    if (approval.assignedToEmpId === req.body.assignedToEmpId) {
      throw new HttpError(400, 'This approval is already assigned to that employee.');
    }

    const candidate = await prisma.employee.findFirst({
      where: {
        id: req.body.assignedToEmpId,
        shopId: approval.shopId,
        isActive: true,
        userId: { not: null },
        user: {
          status: 'ACTIVE',
          userShops: {
            some: {
              shopId: approval.shopId
            }
          }
        }
      },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        designation: true
      }
    });

    if (!candidate) {
      throw new HttpError(404, 'Selected reassignment employee is not available for this shop.');
    }

    const previousAssignee =
      approval.assignedToEmpId && approval.assignedToEmpId !== candidate.id
        ? await prisma.employee.findUnique({
            where: { id: approval.assignedToEmpId },
            select: {
              id: true,
              employeeNo: true,
              fullName: true
            }
          })
        : null;

    const updated = await prisma.$transaction(async (tx) => {
      const reassigned = await tx.approvalRequest.update({
        where: { id: approval.id },
        data: {
          assignedToEmpId: candidate.id
        },
        include: approvalRequestInclude
      });

      await audit(tx, {
        shopId: approval.shopId,
        userId: req.user?.id,
        action: 'APPROVAL_REQUEST_REASSIGNED',
        entity: 'ApprovalRequest',
        entityId: approval.id,
        details: {
          summary: `Reassigned ${approval.requestNo} to ${candidate.fullName}.`,
          requestNo: approval.requestNo,
          requestType: approval.requestType,
          previousAssignedToEmpId: approval.assignedToEmpId ?? null,
          previousAssignedToName: previousAssignee?.fullName ?? null,
          assignedToEmpId: candidate.id,
          assignedToName: candidate.fullName,
          assignedToEmployeeNo: candidate.employeeNo,
          reason: normalizeUppercaseText(req.body.reason)
        }
      });

      return reassigned;
    });

    res.json(updated);
  })
);
