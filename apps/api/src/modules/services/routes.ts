import {
  AttendanceStatus,
  BookingStatus,
  CampaignDiscountType,
  FinancialDirection,
  FinancialSource,
  InventoryTxnType,
  InterShopRequestStatus,
  PrintPaperSize,
  Prisma,
  PrismaClient,
  SaleReturnRequestStatus,
  SaleStatus,
  ServiceJobItemFulfillmentStatus,
  ServiceJobStatus,
  ServicePlatformStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Request, Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { isCroDesignation, isServiceMechanicDesignation } from '../../constants/hr.js';
import { matchesVehicleModel, toCanonicalVehicleModel, VEHICLE_MODELS } from '../../constants/vehicle-models.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { CNIC_REGEX, isValidCnic, normalizeCnic } from '../../utils/cnic.js';
import { assertAttendanceOperationsReady, buildTodayAttendanceDayGate } from '../../utils/attendance-control.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { syncSaleToFbrPos } from '../../utils/fbr-pos.js';
import { assertFinancialPeriodOpen } from '../../utils/financial-period-lock.js';
import { allocateFifoCostBatches, materializeReferenceAllocationsAsIncomingBatches } from '../../utils/inventory-costing.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { sendSMS } from '../../utils/sms.js';
import {
  buildBrandProfile,
  buildTrackingCode,
  buildTrackingUrl,
  createPrintLog,
  formatMoney,
  renderThermalReceiptPage
} from '../../utils/thermal-print.js';
import {
  createDefaultServiceDailySheetPayload,
  renderServiceDailySheetPrintPage,
  type ServiceDailySheetPayload
} from './daily-sheet.js';
import { createSaleFlow, SALE_PAYMENT_METHODS } from '../sales/service.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';

const is99999PackageCode = (code?: string | null) => (code ?? '').trim().toUpperCase().startsWith('99999');

const optionalVehicleModelSchema = z
  .string()
  .trim()
  .max(80)
  .optional()
  .transform((value, ctx) => {
    if (!value) {
      return undefined;
    }
    const canonical = toCanonicalVehicleModel(value);
    if (!canonical) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Invalid vehicle model "${value}". Allowed: ${VEHICLE_MODELS.join(', ')}`
      });
      return z.NEVER;
    }
    return canonical;
  });

const requiredVehicleModelSchema = z.string().trim().min(1).max(120).transform((value, ctx) => {
  const canonical = toCanonicalVehicleModel(value);
  if (!canonical) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `Invalid vehicle model "${value}". Allowed: ${VEHICLE_MODELS.join(', ')}`
    });
    return z.NEVER;
  }
  return canonical;
});

const serviceTypeSchema = z.object({
  shopId: z.string().uuid(),
  name: z.string().min(2),
  description: z.string().optional(),
  basePrice: z.coerce.number().nonnegative(),
  isActive: z.boolean().optional().default(true)
});

const serviceLookupQuerySchema = z.object({
  shopId: z.string().uuid(),
  lookup: z.coerce.boolean().optional()
});

const servicePlatformListQuerySchema = z.object({
  shopId: z.string().uuid(),
  showAll: z.coerce.boolean().optional(),
  lookup: z.coerce.boolean().optional()
});

const notFutureDate = (label: string) =>
  z.coerce.date().refine((value) => !dayjs(value).isAfter(dayjs(), 'day'), `${label} cannot be in the future`);

const bookingSchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid(),
  serviceTypeId: z.string().uuid(),
  vehicleType: z.string().max(50).optional(),
  vehicleMake: z.string().max(80).optional(),
  vehicleModel: optionalVehicleModelSchema,
  vehicleYear: z.coerce.number().int().min(1900).max(2100).optional(),
  vehicleRegistrationNo: z.string().max(30).optional(),
  vehicleChassisNo: z.string().max(50).optional(),
  vehicleEngineNo: z.string().max(50).optional(),
  vehiclePurchaseDate: notFutureDate('Date of purchase').optional(),
  odometerKm: z.coerce.number().int().min(0).optional(),
  fuelLevel: z.string().max(30).optional(),
  preferredDate: z.coerce.date(),
  notes: z.string().optional(),
  source: z.string().optional().default('MANUAL')
});

const jobSchema = z.object({
  shopId: z.string().uuid(),
  bookingId: z.string().uuid().optional(),
  customerId: z.string().uuid(),
  serviceTypeId: z.string().uuid().optional(),
  vehicleType: z.string().max(50).optional(),
  vehicleMake: z.string().max(80).optional(),
  vehicleModel: optionalVehicleModelSchema,
  vehicleYear: z.coerce.number().int().min(1900).max(2100).optional(),
  vehicleRegistrationNo: z.string().max(30).optional(),
  vehicleChassisNo: z.string().max(50).optional(),
  vehicleEngineNo: z.string().max(50).optional(),
  vehiclePurchaseDate: notFutureDate('Date of purchase').optional(),
  odometerKm: z.coerce.number().int().min(0).optional(),
  fuelLevel: z.string().max(30).optional(),
  customerNotes: z.string().optional(),
  internalNotes: z.string().optional()
});

const bookingToJobSchema = z.object({
  customerNotes: z.string().optional(),
  internalNotes: z.string().optional()
});

const laborSchema = z.object({
  description: z.string().min(2),
  quantity: z.coerce.number().positive(),
  unitPrice: z.coerce.number().nonnegative(),
  warrantySelected: z.boolean().optional().default(false),
  warrantyProvider: z.string().max(30).optional(),
  warrantyReason: z.string().max(250).optional(),
  customerCnic: z.string().trim().regex(CNIC_REGEX, 'Customer CNIC must be in 00000-0000000-0 format').optional(),
  vehicleChassisNo: z.string().max(50).optional(),
  vehicleEngineNo: z.string().max(50).optional(),
  vehiclePurchaseDate: notFutureDate('Date of purchase').optional()
});

const partUsageSchema = z.object({
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  unitPrice: z.coerce.number().nonnegative().optional(),
  allowMerge: z.boolean().optional().default(false),
  warrantySelected: z.boolean().optional().default(false),
  warrantyProvider: z.string().max(30).optional(),
  warrantyReason: z.string().max(250).optional(),
  customerCnic: z.string().trim().regex(CNIC_REGEX, 'Customer CNIC must be in 00000-0000000-0 format').optional(),
  vehicleChassisNo: z.string().max(50).optional(),
  vehicleEngineNo: z.string().max(50).optional(),
  vehiclePurchaseDate: notFutureDate('Date of purchase').optional()
});

const serviceJobItemUpdateSchema = z
  .object({
    description: z.string().min(2).optional(),
    quantity: z.coerce.number().positive().optional(),
    unitPrice: z.coerce.number().nonnegative().optional(),
    reason: z.string().min(5).max(500).optional(),
    partsApprovalConfirmed: z.boolean().optional()
  })
  .refine(
    (payload) =>
      payload.description !== undefined || payload.quantity !== undefined || payload.unitPrice !== undefined,
    {
      message: 'At least one field is required'
    }
  );

const statusSchema = z.object({
  status: z.nativeEnum(ServiceJobStatus)
});

const ALLOWED_GENERIC_STATUS_TRANSITIONS: Partial<Record<ServiceJobStatus, ServiceJobStatus[]>> = {
  [ServiceJobStatus.OPEN]: [ServiceJobStatus.IN_PROGRESS],
  [ServiceJobStatus.IN_PROGRESS]: [ServiceJobStatus.INSPECTION],
  [ServiceJobStatus.INSPECTION]: [ServiceJobStatus.WAITING_BILL],
  [ServiceJobStatus.WAITING_BILL]: [ServiceJobStatus.COMPLETED],
  [ServiceJobStatus.COMPLETED]: [ServiceJobStatus.CLOSED]
};

const nillInvoiceSchema = z.object({
  confirmNoWorkDone: z
    .boolean()
    .refine((value) => value === true, { message: 'Confirm nothing was done before generating Nill bill' }),
  reason: z.string().trim().max(500).optional()
});

const serviceGenerateInvoiceSchema = z.object({
  paymentMethod: z.enum(SALE_PAYMENT_METHODS).optional(),
  campaignId: z.string().uuid().optional()
});

const initPlatformsSchema = z.object({
  shopId: z.string().uuid(),
  totalPlatforms: z.coerce.number().int().min(1).max(200).optional()
});

const assignPlatformSchema = z.object({
  employeeId: z.string().uuid().nullable(),
  notes: z.string().optional()
});

const platformStatusSchema = z.object({
  status: z.nativeEnum(ServicePlatformStatus),
  notes: z.string().optional()
});

const assignJobPlatformSchema = z.object({
  platformId: z.string().uuid()
});

const customerBoardUnlockSchema = z.object({
  shopId: z.string().uuid(),
  boardCode: z.string().min(2).max(20),
  password: z.string().min(1).max(120)
});

const serviceDailySheetAssignmentSchema = z
  .object({
    employeeId: z.string().uuid().nullable().optional().default(null),
    name: z.string().max(120).optional().default(''),
    employeeNo: z.string().max(40).optional().default(''),
    designation: z.string().max(80).optional().default('')
  })
  .nullable();

const serviceDailySheetPayloadSchema = z.object({
  bankDetails: z.object({
    bankName: z.string().max(120).optional().default(''),
    accountName: z.string().max(120).optional().default(''),
    accountNumber: z.string().max(120).optional().default('')
  }),
  managementAssignments: z.object({
    managerWarranty: serviceDailySheetAssignmentSchema.optional().default(null),
    finalHeadMee: serviceDailySheetAssignmentSchema.optional().default(null),
    finalHelper: serviceDailySheetAssignmentSchema.optional().default(null),
    partsManager: serviceDailySheetAssignmentSchema.optional().default(null),
    systemOperator: serviceDailySheetAssignmentSchema.optional().default(null),
    partsHelper: serviceDailySheetAssignmentSchema.optional().default(null),
    cro: serviceDailySheetAssignmentSchema.optional().default(null)
  }),
  supportingRoles: z.object({
    denterPrimary: serviceDailySheetAssignmentSchema.optional().default(null),
    denterSecondary: serviceDailySheetAssignmentSchema.optional().default(null),
    electrician: serviceDailySheetAssignmentSchema.optional().default(null),
    seatCoverCompound: serviceDailySheetAssignmentSchema.optional().default(null),
    rimBalance: serviceDailySheetAssignmentSchema.optional().default(null),
    engineMee: serviceDailySheetAssignmentSchema.optional().default(null),
    engineAssistantOne: serviceDailySheetAssignmentSchema.optional().default(null),
    engineAssistantTwo: serviceDailySheetAssignmentSchema.optional().default(null)
  }),
  mechanicSlots: z.array(
    z.object({
      slotNo: z.coerce.number().int().min(1).max(50),
      primary: serviceDailySheetAssignmentSchema.optional().default(null),
      helper: serviceDailySheetAssignmentSchema.optional().default(null),
      closed: z.boolean().optional().default(false)
    })
  ),
  expenses: z.array(
    z.object({
      sr: z.coerce.number().int().min(1).max(40),
      label: z.string().max(120).optional().default(''),
      amount: z.coerce.number().nonnegative().nullable().optional().default(null)
    })
  ),
  cardEntries: z.array(
    z.object({
      sr: z.coerce.number().int().min(1).max(40),
      leftCardNo: z.string().max(120).optional().default(''),
      leftAmount: z.coerce.number().nonnegative().nullable().optional().default(null),
      rightCardNo: z.string().max(120).optional().default(''),
      rightAmount: z.coerce.number().nonnegative().nullable().optional().default(null)
    })
  ),
  financialSummary: z.object({
    totalCredit: z.coerce.number().nonnegative().nullable().optional().default(null),
    todayPendingCards: z.coerce.number().nonnegative().nullable().optional().default(null),
    totalPendingCards: z.coerce.number().nonnegative().nullable().optional().default(null),
    stockTransferAmount: z.coerce.number().nonnegative().nullable().optional().default(null)
  }),
  operationsBreakdown: z.object({
    jobCardsParts: z.coerce.number().nonnegative().nullable().optional().default(null),
    counterSaleParts: z.coerce.number().nonnegative().nullable().optional().default(null),
    scrapRound: z.coerce.number().nonnegative().nullable().optional().default(null),
    cashReceiveFromReceivables: z.coerce.number().nonnegative().nullable().optional().default(null),
    normalJobsLabour: z.coerce.number().nonnegative().nullable().optional().default(null),
    quickJobsLabour: z.coerce.number().nonnegative().nullable().optional().default(null),
    ctReceive: z.coerce.number().nonnegative().nullable().optional().default(null)
  }),
  cashFlowBreakdown: z.object({
    expense: z.coerce.number().nonnegative().nullable().optional().default(null),
    advanceToEmployee: z.coerce.number().nonnegative().nullable().optional().default(null),
    discount: z.coerce.number().nonnegative().nullable().optional().default(null),
    claim: z.coerce.number().nonnegative().nullable().optional().default(null),
    onlineReceive: z.coerce.number().nonnegative().nullable().optional().default(null),
    localPurchases: z.coerce.number().nonnegative().nullable().optional().default(null),
    saleReturnCounter: z.coerce.number().nonnegative().nullable().optional().default(null),
    saleReturnJobCard: z.coerce.number().nonnegative().nullable().optional().default(null),
    creditSales: z.coerce.number().nonnegative().nullable().optional().default(null),
    cashPayToNamedAccount: z.coerce.number().nonnegative().nullable().optional().default(null),
    bankDeposit: z.coerce.number().nonnegative().nullable().optional().default(null),
    ctPay: z.coerce.number().nonnegative().nullable().optional().default(null)
  }),
  advances: z.array(
    z.object({
      sr: z.coerce.number().int().min(1).max(30),
      nameCode: z.string().max(120).optional().default(''),
      amount: z.coerce.number().nonnegative().nullable().optional().default(null)
    })
  ),
  attendanceSummary: z.object({
    presentCount: z.coerce.number().nonnegative().nullable().optional().default(null),
    normalCardsCount: z.coerce.number().nonnegative().nullable().optional().default(null),
    quickCardsCount: z.coerce.number().nonnegative().nullable().optional().default(null),
    claimCardsCount: z.coerce.number().nonnegative().nullable().optional().default(null),
    freeServiceCount: z.coerce.number().nonnegative().nullable().optional().default(null)
  }),
  ctSummary: z.object({
    receive: z.coerce.number().nonnegative().nullable().optional().default(null),
    pay: z.coerce.number().nonnegative().nullable().optional().default(null),
    balance: z.coerce.number().nullable().optional().default(null),
    depositAmount: z.coerce.number().nonnegative().nullable().optional().default(null),
    finalBalance: z.coerce.number().nullable().optional().default(null)
  }),
  supportingSlips: z.array(
    z.object({
      label: z.string().max(120),
      checked: z.boolean().optional().default(false)
    })
  ),
  notes: z.string().max(3000).optional().default('')
});

const serviceDailySheetUpsertSchema = z.object({
  shopId: z.string().uuid(),
  sheetDate: notFutureDate('Sheet date'),
  paperSize: z.nativeEnum(PrintPaperSize).optional().default(PrintPaperSize.A4),
  payload: serviceDailySheetPayloadSchema
});

const serviceDailySheetQuerySchema = z.object({
  shopId: z.string().uuid(),
  sheetDate: notFutureDate('Sheet date').optional(),
  paperSize: z.nativeEnum(PrintPaperSize).optional()
});

const serviceDailySheetRegisterQuerySchema = z.object({
  shopId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(24).optional().default(10)
});

const serviceDailySheetPrintQuerySchema = z.object({
  paperSize: z.nativeEnum(PrintPaperSize).optional()
});

type DB = PrismaClient | Prisma.TransactionClient;
const MAX_CODE_RETRIES = 12;
const ACTIVE_SERVICE_QUEUE_STATUSES = [
  ServiceJobStatus.OPEN,
  ServiceJobStatus.IN_PROGRESS,
  ServiceJobStatus.INSPECTION,
  ServiceJobStatus.WAITING_BILL
] as const;

function isUniqueCodeError(error: unknown, field: string): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes(field);
  }

  if (typeof target === 'string') {
    return target.includes(field);
  }

  return false;
}

interface ServiceShopConfig {
  id: string;
  name: string;
  code: string;
  supportsServices: boolean;
  servicePlatformManagedByParts: boolean;
  maxPlatforms: number;
  overtimeLimitMinutes: number;
}

function isSystemAdminUser(req: Request): boolean {
  return req.user?.roles.includes('System Admin') === true;
}

const overtimeSettingsSchema = z.object({
  shopId: z.string().uuid(),
  overtimeLimitMinutes: z.coerce.number().int().min(30).max(1440)
});

async function getServiceShopOrThrow(shopId: string): Promise<ServiceShopConfig> {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      name: true,
      code: true,
      supportsServices: true,
      servicePlatformManagedByParts: true,
      maxPlatforms: true,
      overtimeLimitMinutes: true
    }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  if (!shop.supportsServices) {
    throw new HttpError(400, `Services are disabled for ${shop.name}`);
  }

  return shop;
}

function assertServiceDailySheetManager(req: Request): void {
  if (req.user?.roles.includes('System Admin') || req.user?.roles.includes('Shop Manager')) {
    return;
  }

  throw new HttpError(403, 'Daily service sheet can only be recorded by shop manager or system admin.');
}

function normalizeServiceDailySheetPayload(payload: unknown): ServiceDailySheetPayload {
  const fallback = createDefaultServiceDailySheetPayload();
  const parsed = serviceDailySheetPayloadSchema.safeParse(payload);
  return parsed.success ? (parsed.data as ServiceDailySheetPayload) : fallback;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function getSheetDayRange(sheetDate: Date) {
  const start = dayjs(sheetDate).startOf('day').toDate();
  const end = dayjs(sheetDate).endOf('day').toDate();
  return { start, end };
}

function buildServiceDailySheetBankDefaults(shop?: {
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
}) {
  return {
    bankName: shop?.bankName?.trim() || '',
    accountName: shop?.bankAccountName?.trim() || '',
    accountNumber: shop?.bankAccountNumber?.trim() || ''
  };
}

function buildServiceDailySheetTemplatePayload(
  previousPayload?: ServiceDailySheetPayload | null,
  shopBankDefaults?: {
    bankName?: string | null;
    bankAccountName?: string | null;
    bankAccountNumber?: string | null;
  }
): ServiceDailySheetPayload {
  const base = createDefaultServiceDailySheetPayload();
  const fallbackBankDetails = buildServiceDailySheetBankDefaults(shopBankDefaults);
  if (!previousPayload) {
    return {
      ...base,
      bankDetails: fallbackBankDetails
    };
  }

  return {
    ...base,
    bankDetails: {
      bankName: previousPayload.bankDetails.bankName?.trim() || fallbackBankDetails.bankName,
      accountName: previousPayload.bankDetails.accountName?.trim() || fallbackBankDetails.accountName,
      accountNumber: previousPayload.bankDetails.accountNumber?.trim() || fallbackBankDetails.accountNumber
    },
    managementAssignments: { ...previousPayload.managementAssignments },
    supportingRoles: { ...previousPayload.supportingRoles },
    mechanicSlots: previousPayload.mechanicSlots.map((slot) => ({
      ...slot,
      primary: slot.primary ? { ...slot.primary } : null,
      helper: slot.helper ? { ...slot.helper } : null
    })),
    expenses: base.expenses.map((row, index) => ({
      ...row,
      label: previousPayload.expenses[index]?.label?.trim() ? previousPayload.expenses[index].label : row.label
    })),
    supportingSlips: previousPayload.supportingSlips.map((row) => ({ ...row }))
  };
}

function applyAutoFillToServiceDailySheetPayload(
  payload: ServiceDailySheetPayload,
  autoFillPayload: ServiceDailySheetPayload
): ServiceDailySheetPayload {
  return {
    ...payload,
    expenses: autoFillPayload.expenses,
    financialSummary: {
      ...payload.financialSummary,
      totalCredit: autoFillPayload.financialSummary.totalCredit,
      todayPendingCards: autoFillPayload.financialSummary.todayPendingCards,
      totalPendingCards: autoFillPayload.financialSummary.totalPendingCards,
      stockTransferAmount: autoFillPayload.financialSummary.stockTransferAmount
    },
    operationsBreakdown: {
      ...payload.operationsBreakdown,
      jobCardsParts: autoFillPayload.operationsBreakdown.jobCardsParts,
      counterSaleParts: autoFillPayload.operationsBreakdown.counterSaleParts,
      scrapRound: autoFillPayload.operationsBreakdown.scrapRound,
      cashReceiveFromReceivables: autoFillPayload.operationsBreakdown.cashReceiveFromReceivables,
      normalJobsLabour: autoFillPayload.operationsBreakdown.normalJobsLabour,
      quickJobsLabour: autoFillPayload.operationsBreakdown.quickJobsLabour
    },
    cashFlowBreakdown: {
      ...payload.cashFlowBreakdown,
      expense: autoFillPayload.cashFlowBreakdown.expense,
      discount: autoFillPayload.cashFlowBreakdown.discount,
      onlineReceive: autoFillPayload.cashFlowBreakdown.onlineReceive,
      saleReturnCounter: autoFillPayload.cashFlowBreakdown.saleReturnCounter,
      saleReturnJobCard: autoFillPayload.cashFlowBreakdown.saleReturnJobCard,
      creditSales: autoFillPayload.cashFlowBreakdown.creditSales
    },
    attendanceSummary: {
      ...payload.attendanceSummary,
      presentCount: autoFillPayload.attendanceSummary.presentCount,
      normalCardsCount: autoFillPayload.attendanceSummary.normalCardsCount,
      quickCardsCount: autoFillPayload.attendanceSummary.quickCardsCount,
      claimCardsCount: autoFillPayload.attendanceSummary.claimCardsCount,
      freeServiceCount: autoFillPayload.attendanceSummary.freeServiceCount
    }
  };
}

function computeReturnRequestAmount(
  items: Array<{ quantityRequested: number; saleItem: { quantity: number; lineTotal: Prisma.Decimal } }>
): number {
  return roundMoney(
    items.reduce((sum, item) => {
      const saleQty = Math.max(Number(item.saleItem.quantity ?? 0), 1);
      const unitAmount = Number(item.saleItem.lineTotal ?? 0) / saleQty;
      return sum + unitAmount * Number(item.quantityRequested ?? 0);
    }, 0)
  );
}

async function buildServiceDailySheetAutoFillPayload(shopId: string, sheetDate: Date): Promise<ServiceDailySheetPayload> {
  const payload = createDefaultServiceDailySheetPayload();
  const { start, end } = getSheetDayRange(sheetDate);

  const [
    presentCount,
    todayJobs,
    todaySales,
    totalCreditAggregate,
    receivablePayments,
    todayExpenses,
    todayExpenseRows,
    receiptTransactions,
    allCardTransactions,
    todayScrap,
    todayReturns,
    todayClaims,
    todayTransferRequests
  ] = await Promise.all([
    prisma.attendance.count({
      where: {
        shopId,
        attendanceDate: { gte: start, lte: end },
        status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.HALF_DAY] }
      }
    }),
    prisma.serviceJob.findMany({
      where: {
        shopId,
        openedAt: { gte: start, lte: end }
      },
      select: {
        id: true,
        bookingId: true
      }
    }),
    prisma.sale.findMany({
      where: {
        shopId,
        status: SaleStatus.CONFIRMED,
        saleDate: { gte: start, lte: end }
      },
      select: {
        id: true,
        serviceJobId: true,
        netTotal: true,
        dueTotal: true,
        discountTotal: true,
        serviceJob: {
          select: {
            bookingId: true,
            laborTotal: true,
            partsTotal: true
          }
        }
      }
    }),
    prisma.sale.aggregate({
      where: {
        shopId,
        status: SaleStatus.CONFIRMED,
        dueTotal: { gt: 0 }
      },
      _sum: {
        dueTotal: true
      }
    }),
    prisma.salePayment.findMany({
      where: {
        paymentDate: { gte: start, lte: end },
        sale: {
          shopId,
          status: SaleStatus.CONFIRMED,
          saleDate: { lt: start }
        }
      },
      select: {
        amount: true
      }
    }),
    prisma.expense.aggregate({
      where: {
        shopId,
        expenseDate: { gte: start, lte: end }
      },
      _sum: {
        amount: true
      }
    }),
    prisma.expense.findMany({
      where: {
        shopId,
        expenseDate: { gte: start, lte: end }
      },
      select: {
        amount: true,
        accountHead: {
          select: {
            name: true
          }
        }
      }
    }),
    prisma.financialTransaction.findMany({
      where: {
        shopId,
        source: {
          in: [FinancialSource.SALE, FinancialSource.CUSTOMER_ADVANCE]
        },
        transactionDate: { gte: start, lte: end },
        accountHead: {
          code: {
            in: ['CASH', 'CARD', 'ONLINE_TRANSFER']
          }
        }
      },
      select: {
        amount: true,
        direction: true,
        accountHead: {
          select: {
            code: true
          }
        }
      }
    }),
    prisma.financialTransaction.findMany({
      where: {
        shopId,
        transactionDate: { lte: end },
        accountHead: {
          code: 'CARD'
        }
      },
      select: {
        amount: true,
        direction: true
      }
    }),
    prisma.scrapLedgerEntry.aggregate({
      where: {
        shopId,
        createdAt: { gte: start, lte: end }
      },
      _sum: {
        totalAmount: true
      }
    }),
    prisma.saleReturnRequest.findMany({
      where: {
        shopId,
        status: SaleReturnRequestStatus.APPROVED,
        approvedAt: { gte: start, lte: end }
      },
      select: {
        sale: {
          select: {
            serviceJobId: true
          }
        },
        items: {
          select: {
            quantityRequested: true,
            saleItem: {
              select: {
                quantity: true,
                lineTotal: true
              }
            }
          }
        }
      }
    }),
    prisma.warrantyClaim.count({
      where: {
        claimDate: { gte: start, lte: end },
        warranty: {
          shopId
        }
      }
    }),
    prisma.interShopRequest.findMany({
      where: {
        toShopId: shopId,
        dispatchedAt: { gte: start, lte: end },
        status: {
          in: [
            InterShopRequestStatus.DISPATCHED,
            InterShopRequestStatus.RETURN_PENDING,
            InterShopRequestStatus.RECEIVED
          ]
        }
      },
      select: {
        items: {
          select: {
            quantityDispatched: true,
            part: {
              select: {
                salePrice: true
              }
            }
          }
        }
      }
    })
  ]);

  const normalCardsCount = todayJobs.filter((job) => Boolean(job.bookingId)).length;
  const quickCardsCount = Math.max(todayJobs.length - normalCardsCount, 0);
  const freeServiceCount = todaySales.filter(
    (sale) => Boolean(sale.serviceJobId) && Number(sale.netTotal ?? 0) <= 0.009
  ).length;

  let jobCardsParts = 0;
  let counterSaleParts = 0;
  let normalJobsLabour = 0;
  let quickJobsLabour = 0;
  let discountTotal = 0;
  let creditSales = 0;

  for (const sale of todaySales) {
    discountTotal += Number(sale.discountTotal ?? 0);
    creditSales += Number(sale.dueTotal ?? 0);

    if (!sale.serviceJobId) {
      counterSaleParts += Number(sale.netTotal ?? 0);
      continue;
    }

    const partsAmount = Number(sale.serviceJob?.partsTotal ?? 0);
    const labourAmount = Number(sale.serviceJob?.laborTotal ?? 0);
    jobCardsParts += partsAmount;
    if (sale.serviceJob?.bookingId) {
      normalJobsLabour += labourAmount;
    } else {
      quickJobsLabour += labourAmount;
    }
  }

  const cashReceiveFromReceivables = receivablePayments.reduce(
    (sum, payment) => sum + Number(payment.amount ?? 0),
    0
  );
  const todayPendingCards = receiptTransactions
    .filter((transaction) => transaction.accountHead.code === 'CARD')
    .reduce(
      (sum, transaction) =>
        sum +
        (transaction.direction === FinancialDirection.CREDIT
          ? -Number(transaction.amount ?? 0)
          : Number(transaction.amount ?? 0)),
      0
    );
  const totalPendingCards = allCardTransactions.reduce(
    (sum, transaction) =>
      sum +
      (transaction.direction === FinancialDirection.CREDIT
        ? -Number(transaction.amount ?? 0)
        : Number(transaction.amount ?? 0)),
    0
  );
  const onlineReceive = receiptTransactions
    .filter((transaction) => transaction.accountHead.code === 'ONLINE_TRANSFER')
    .reduce((sum, transaction) => sum + Number(transaction.amount ?? 0), 0);
  const returnTotals = todayReturns.reduce(
    (acc, request) => {
      const amount = computeReturnRequestAmount(request.items);
      if (request.sale.serviceJobId) {
        acc.jobCard += amount;
      } else {
        acc.counter += amount;
      }
      return acc;
    },
    { counter: 0, jobCard: 0 }
  );
  const stockTransferAmount = todayTransferRequests.reduce(
    (sum, request) =>
      sum +
      request.items.reduce(
        (itemSum, item) => itemSum + Number(item.quantityDispatched ?? 0) * Number(item.part.salePrice ?? 0),
        0
      ),
    0
  );
  const groupedExpenses = Array.from(
    todayExpenseRows.reduce((map, row) => {
      const label = row.accountHead.name?.trim() || 'Expense';
      map.set(label, (map.get(label) ?? 0) + Number(row.amount ?? 0));
      return map;
    }, new Map<string, number>())
  )
    .map(([label, amount]) => ({ label, amount: roundMoney(amount) }))
    .sort((left, right) => right.amount - left.amount || left.label.localeCompare(right.label));

  // Rebuild expense rows from actual system data only — no hardcoded labels
  const realExpenseRows = groupedExpenses.map((exp, i) => ({
    sr: i + 1,
    label: exp.label,
    amount: exp.amount
  }));
  const blankCount = Math.max(0, 15 - realExpenseRows.length);
  payload.expenses = [
    ...realExpenseRows,
    ...Array.from({ length: blankCount }, (_, i) => ({
      sr: realExpenseRows.length + i + 1,
      label: '',
      amount: null as number | null
    }))
  ];
  payload.financialSummary.totalCredit = roundMoney(Number(totalCreditAggregate._sum.dueTotal ?? 0));
  payload.financialSummary.todayPendingCards = roundMoney(todayPendingCards);
  payload.financialSummary.totalPendingCards = roundMoney(totalPendingCards);
  payload.financialSummary.stockTransferAmount = roundMoney(stockTransferAmount);

  payload.operationsBreakdown.jobCardsParts = roundMoney(jobCardsParts);
  payload.operationsBreakdown.counterSaleParts = roundMoney(counterSaleParts);
  payload.operationsBreakdown.scrapRound = roundMoney(Number(todayScrap._sum.totalAmount ?? 0));
  payload.operationsBreakdown.cashReceiveFromReceivables = roundMoney(cashReceiveFromReceivables);
  payload.operationsBreakdown.normalJobsLabour = roundMoney(normalJobsLabour);
  payload.operationsBreakdown.quickJobsLabour = roundMoney(quickJobsLabour);

  payload.cashFlowBreakdown.expense = roundMoney(Number(todayExpenses._sum.amount ?? 0));
  payload.cashFlowBreakdown.discount = roundMoney(discountTotal);
  payload.cashFlowBreakdown.onlineReceive = roundMoney(onlineReceive);
  payload.cashFlowBreakdown.saleReturnCounter = roundMoney(returnTotals.counter);
  payload.cashFlowBreakdown.saleReturnJobCard = roundMoney(returnTotals.jobCard);
  payload.cashFlowBreakdown.creditSales = roundMoney(creditSales);

  payload.attendanceSummary.presentCount = presentCount;
  payload.attendanceSummary.normalCardsCount = normalCardsCount;
  payload.attendanceSummary.quickCardsCount = quickCardsCount;
  payload.attendanceSummary.claimCardsCount = todayClaims;
  payload.attendanceSummary.freeServiceCount = freeServiceCount;

  return payload;
}

async function buildServiceDailySheetStartingPayload(shopId: string, sheetDate: Date) {
  const [shopDefaults, previousSheet, autoFillPayload] = await Promise.all([
    prisma.shop.findUnique({
      where: { id: shopId },
      select: {
        bankName: true,
        bankAccountName: true,
        bankAccountNumber: true
      }
    }),
    prisma.serviceDailySheet.findFirst({
      where: {
        shopId,
        sheetDate: { lt: sheetDate }
      },
      orderBy: [{ sheetDate: 'desc' }, { updatedAt: 'desc' }],
      select: {
        payload: true
      }
    }),
    buildServiceDailySheetAutoFillPayload(shopId, sheetDate)
  ]);

  const templatePayload = previousSheet ? normalizeServiceDailySheetPayload(previousSheet.payload) : null;
  const startingPayload = applyAutoFillToServiceDailySheetPayload(
    buildServiceDailySheetTemplatePayload(templatePayload, shopDefaults),
    autoFillPayload
  );

  return {
    payload: startingPayload,
    autoFillPayload
  };
}

async function nextServiceDailySheetNo(tx: DB): Promise<string> {
  const latest = await tx.serviceDailySheet.findFirst({
    select: { sheetNo: true },
    orderBy: { sheetNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
    const sheetNo = nextCodeFromLatest('SDS', latest?.sheetNo, attempt);
    const exists = await tx.serviceDailySheet.findUnique({
      where: { sheetNo },
      select: { id: true }
    });

    if (!exists) {
      return sheetNo;
    }
  }

  throw new HttpError(500, 'Failed to generate daily sheet number');
}

function renderPrintPage(title: string, body: string) {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      @page { size: A4; margin: 12mm; }
      body { font-family: Arial, sans-serif; margin: 0; color: #111; }
      .sheet { max-width: 760px; margin: 0 auto; }
      .head { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 12px; }
      .title { font-size: 21px; font-weight: 700; margin: 0; }
      .muted { color: #666; font-size: 12px; }
      .grid { width: 100%; border-collapse: collapse; margin: 12px 0; }
      .grid td, .grid th { border: 1px solid #ddd; padding: 7px; font-size: 13px; text-align: left; vertical-align: top; }
      .grid th { background: #fafafa; }
      .num { text-align: right; }
      .totals { margin-top: 12px; width: 300px; margin-left: auto; border-collapse: collapse; }
      .totals td { border: 1px solid #ddd; padding: 7px; font-size: 13px; }
      .totals .label { background: #fafafa; }
      .totals .grand { font-weight: 700; font-size: 15px; }
      .print-note { margin-top: 16px; font-size: 11px; color: #666; }
      @media print { .print-note { display: none; } }
    </style>
  </head>
  <body>
    <div class="sheet">${body}</div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 160);
      });
    </script>
  </body>
</html>`;
}

function isServiceStaffOnly(req: Request): boolean {
  return (
    req.user?.roles.includes('Service Staff') === true &&
    req.user?.permissions.includes('service.manage') !== true &&
    !isCroDesignation(req.user?.employeeProfile?.designation) &&
    !req.user.roles.includes('System Admin') &&
    !req.user.roles.includes('Shop Manager')
  );
}

function isCroDeskUser(req: Request): boolean {
  return (
    req.user?.roles.includes('Service Staff') === true &&
    isCroDesignation(req.user?.employeeProfile?.designation) &&
    !req.user.roles.includes('System Admin') &&
    !req.user.roles.includes('Shop Manager')
  );
}

function isFreeServiceTypeName(value?: string | null) {
  return String(value ?? '').trim().toUpperCase().includes('FREE SERVICE');
}

function assertJobItemMutationAllowed(job: {
  status: ServiceJobStatus;
  saleId: string | null;
}) {
  if (job.saleId) {
    throw new HttpError(400, 'Issued items cannot be modified after billing');
  }

  if (job.status === ServiceJobStatus.WAITING_BILL) {
    throw new HttpError(
      400,
      'Waiting-bill jobs are locked for parts/services editing. Send the bike back to the previous platform to edit it again.'
    );
  }

  const mutableStatuses = new Set<ServiceJobStatus>([
    ServiceJobStatus.OPEN,
    ServiceJobStatus.IN_PROGRESS,
    ServiceJobStatus.INSPECTION
  ]);

  if (!mutableStatuses.has(job.status)) {
    throw new HttpError(400, `Issued items cannot be modified when job is ${job.status}`);
  }
}

function assertPartsDeskFulfillmentAllowed(job: {
  status: ServiceJobStatus;
  saleId: string | null;
}) {
  if (job.saleId) {
    throw new HttpError(400, 'Parts Desk actions are not allowed after billing');
  }

  const allowedStatuses = new Set<ServiceJobStatus>([
    ServiceJobStatus.OPEN,
    ServiceJobStatus.IN_PROGRESS,
    ServiceJobStatus.INSPECTION,
    ServiceJobStatus.WAITING_BILL
  ]);

  if (!allowedStatuses.has(job.status)) {
    throw new HttpError(400, `Parts Desk actions are not allowed when job is ${job.status}`);
  }
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeVehicleIdentity(value: unknown): string | undefined {
  const normalized = normalizeOptionalText(value);
  return normalized ? normalized.toUpperCase() : undefined;
}

async function assertCustomerHasValidCnic(
  tx: Prisma.TransactionClient,
  customerId: string,
  message = 'Customer CNIC is required in 00000-0000000-0 format'
) {
  const customer = await tx.customer.findUnique({
    where: { id: customerId },
    select: { cnic: true }
  });

  if (!customer || !isValidCnic(customer.cnic)) {
    throw new HttpError(400, message);
  }
}

async function assertServiceCardCustomerCnic(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    customerId: string;
    serviceTypeId?: string | null;
    warrantySelected?: boolean;
  }
) {
  if (!input.customerId) {
    return;
  }

  let requiresCnic = Boolean(input.warrantySelected);
  if (!requiresCnic && input.serviceTypeId) {
    const serviceType = await tx.serviceType.findUnique({
      where: { id: input.serviceTypeId },
      select: { name: true }
    });
    requiresCnic = isFreeServiceTypeName(serviceType?.name);
  }

  if (!requiresCnic) {
    return;
  }

  await assertCustomerHasValidCnic(
    tx,
    input.customerId,
    'Warranty and Free Service require customer CNIC in 00000-0000000-0 format'
  );
}

function formatVehicleQueueMatchLabel(
  params: {
    vehicleRegistrationNo?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
  },
  source: {
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  }
) {
  const normalizedRegistrationNo = normalizeVehicleIdentity(params.vehicleRegistrationNo);
  const normalizedChassisNo = normalizeVehicleIdentity(params.vehicleChassisNo);
  const normalizedEngineNo = normalizeVehicleIdentity(params.vehicleEngineNo);

  const matchedRegistrationNo = normalizeVehicleIdentity(source.vehicleRegistrationNo);
  const matchedChassisNo = normalizeVehicleIdentity(source.vehicleChassisNo);
  const matchedEngineNo = normalizeVehicleIdentity(source.vehicleEngineNo);

  if (normalizedRegistrationNo && matchedRegistrationNo === normalizedRegistrationNo) {
    return `Reg No ${normalizedRegistrationNo}`;
  }
  if (normalizedChassisNo && matchedChassisNo === normalizedChassisNo) {
    return `Chassis No ${normalizedChassisNo}`;
  }
  if (normalizedEngineNo && matchedEngineNo === normalizedEngineNo) {
    return `Engine No ${normalizedEngineNo}`;
  }

  return 'Vehicle';
}

function getChargeableServicePartUnitPrice(baseUnitPrice: number, warrantySelected: boolean): number {
  return warrantySelected ? 0 : baseUnitPrice;
}

const DEFAULT_SERVICE_WARRANTY_MONTHS = 3;

async function resolveIssuedLineWarrantyContext(
  tx: Prisma.TransactionClient,
  job: {
    id: string;
    shopId: string;
    customerId: string;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
    vehiclePurchaseDate?: Date | null;
  },
  payload: {
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: Date;
  }
) {
  const selectedWarranty = Boolean(payload.warrantySelected);
  const selectedWarrantyReason = normalizeOptionalText(payload.warrantyReason) ?? null;

  if (selectedWarranty) {
    const submittedCustomerCnic = normalizeCnic(payload.customerCnic);
    if (payload.customerCnic && !submittedCustomerCnic) {
      throw new HttpError(400, 'Customer CNIC is required in 00000-0000000-0 format');
    }
    if (submittedCustomerCnic && !isValidCnic(submittedCustomerCnic)) {
      throw new HttpError(400, 'Customer CNIC is required in 00000-0000000-0 format');
    }
    if (submittedCustomerCnic) {
      await tx.customer.update({
        where: { id: job.customerId },
        data: { cnic: submittedCustomerCnic }
      });
    }
  }

  if (selectedWarranty) {
    await assertServiceCardCustomerCnic(tx, {
      shopId: job.shopId,
      customerId: job.customerId,
      warrantySelected: true
    });
  }

  let selectedWarrantyProvider: string | null = null;
  if (selectedWarranty) {
    const normalizedProvider = normalizeOptionalText(payload.warrantyProvider)?.toUpperCase();
    const shop = await tx.shop.findUnique({
      where: { id: job.shopId },
      select: { code: true }
    });
    const shopCode = shop?.code?.toUpperCase();
    const allowedProviders = new Set(['AHL', shopCode].filter((value): value is string => Boolean(value)));
    if (!normalizedProvider) {
      throw new HttpError(400, 'Select warranty provider (AHL or shop service provider)');
    }
    if (!allowedProviders.has(normalizedProvider)) {
      throw new HttpError(400, 'Invalid warranty provider selected');
    }
    selectedWarrantyProvider = normalizedProvider;
  }

  const submittedVehicleChassisNo = normalizeVehicleIdentity(payload.vehicleChassisNo);
  const submittedVehicleEngineNo = normalizeVehicleIdentity(payload.vehicleEngineNo);
  const nextVehicleChassisNo = submittedVehicleChassisNo ?? normalizeVehicleIdentity(job.vehicleChassisNo) ?? null;
  const nextVehicleEngineNo = submittedVehicleEngineNo ?? normalizeVehicleIdentity(job.vehicleEngineNo) ?? null;
  const nextVehiclePurchaseDate = payload.vehiclePurchaseDate ?? job.vehiclePurchaseDate ?? null;

  if (selectedWarranty && (!nextVehicleChassisNo || !nextVehicleEngineNo || !nextVehiclePurchaseDate)) {
    throw new HttpError(
      400,
      'Warranty selected for this line. Please provide Chassis Number, Engine Number, Date of Purchase.'
    );
  }

  if (payload.vehicleChassisNo || payload.vehicleEngineNo || payload.vehiclePurchaseDate) {
    await assertVehicleIdentityConsistency(tx, {
      vehicleChassisNo: nextVehicleChassisNo,
      vehicleEngineNo: nextVehicleEngineNo,
      excludeJobId: job.id
    });

    await tx.serviceJob.update({
      where: { id: job.id },
      data: {
        vehicleChassisNo: submittedVehicleChassisNo ?? undefined,
        vehicleEngineNo: submittedVehicleEngineNo ?? undefined,
        vehiclePurchaseDate: payload.vehiclePurchaseDate ?? undefined
      }
    });
  }

  return {
    selectedWarranty,
    selectedWarrantyProvider,
    selectedWarrantyReason
  };
}

function assertPartModelCompatibility(part: { code: string; name: string; applicableModels: string[] }, job: {
  jobNo: string;
  vehicleModel?: string | null;
}) {
  if (!part.applicableModels || part.applicableModels.length === 0) {
    return;
  }

  const canonicalVehicleModel = toCanonicalVehicleModel(job.vehicleModel);
  if (!canonicalVehicleModel) {
    throw new HttpError(
      400,
      `Vehicle model is required before issuing model-specific part ${part.code} - ${part.name} on job ${job.jobNo}`
    );
  }

  if (!matchesVehicleModel(part.applicableModels, canonicalVehicleModel)) {
    throw new HttpError(
      400,
      `Part ${part.code} - ${part.name} is not applicable for model ${canonicalVehicleModel}. Allowed model(s): ${part.applicableModels.join(', ')}`
    );
  }
}

function hasPartsSectionApprovalPermission(req: Request): boolean {
  if (!req.user) {
    return false;
  }

  if (
    req.user.roles.includes('System Admin') ||
    req.user.roles.includes('Shop Manager') ||
    req.user.roles.includes('Inventory Staff')
  ) {
    return true;
  }

  return req.user.permissions.includes(PERMISSIONS.INVENTORY_MANAGE);
}

function hasServicePlatformWorkflowPermission(req: Request, shop: ServiceShopConfig): boolean {
  if (!req.user) {
    return false;
  }

  if (isCroDeskUser(req)) {
    return false;
  }

  if (
    req.user.roles.includes('System Admin') ||
    req.user.roles.includes('Shop Manager') ||
    req.user.permissions.includes(PERMISSIONS.SERVICE_MANAGE)
  ) {
    return true;
  }

  return shop.servicePlatformManagedByParts && hasPartsSectionApprovalPermission(req);
}

function assertServicePlatformWorkflowAccess(req: Request, shop: ServiceShopConfig) {
  if (!hasServicePlatformWorkflowPermission(req, shop)) {
    throw new HttpError(
      403,
      shop.servicePlatformManagedByParts
        ? 'This service platform action is allowed only for service managers or Parts section users in this shop'
        : 'This service platform action is allowed only for service workflow users'
    );
  }
}

async function assertAttendanceReadyForServicePlatform(shop: ServiceShopConfig) {
  const gate = await buildTodayAttendanceDayGate(prisma, {
    id: shop.id,
    code: shop.code,
    name: shop.name
  });
  assertAttendanceOperationsReady(gate, 'Service Platform');
}

function assertServiceJobCardCreateAccess(req: Request, shop: ServiceShopConfig) {
  if (isCroDeskUser(req)) {
    return;
  }

  assertServicePlatformWorkflowAccess(req, shop);
}

function assertPartsDeskAccess(req: Request) {
  if (!hasPartsSectionApprovalPermission(req)) {
    throw new HttpError(403, 'This action is allowed only for Parts section users');
  }
}

async function assertAttendanceReadyForPartsDesk(shop: ServiceShopConfig) {
  const gate = await buildTodayAttendanceDayGate(prisma, {
    id: shop.id,
    code: shop.code,
    name: shop.name
  });
  assertAttendanceOperationsReady(gate, 'Parts Desk');
}

function assertCanFinalizeServiceBilling(req: Request, shop?: ServiceShopConfig) {
  if (!req.user) {
    throw new HttpError(401, 'Authentication required');
  }

  if (isCroDeskUser(req)) {
    throw new HttpError(403, 'CRO desk cannot generate invoices');
  }

  if (
    req.user.roles.includes('System Admin') ||
    req.user.roles.includes('Shop Manager') ||
    req.user.roles.includes('Inventory Staff')
  ) {
    return;
  }

  if (req.user.permissions.includes(PERMISSIONS.INVENTORY_MANAGE) || req.user.permissions.includes(PERMISSIONS.SALES_MANAGE)) {
    return;
  }

  if (shop && shop.servicePlatformManagedByParts && req.user.permissions.includes(PERMISSIONS.SERVICE_MANAGE)) {
    return;
  }

  throw new HttpError(403, 'Billing is restricted to Parts section or management users');
}

async function assertAttendanceReadyForServiceBilling(shop: ServiceShopConfig) {
  const gate = await buildTodayAttendanceDayGate(prisma, {
    id: shop.id,
    code: shop.code,
    name: shop.name
  });
  assertAttendanceOperationsReady(gate, 'Service Billing');
}

async function assertVehicleIdentityConsistency(
  tx: Prisma.TransactionClient,
  params: {
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
    excludeJobId?: string;
    excludeBookingId?: string;
  }
) {
  const vehicleChassisNo = normalizeVehicleIdentity(params.vehicleChassisNo);
  const vehicleEngineNo = normalizeVehicleIdentity(params.vehicleEngineNo);

  if (!vehicleChassisNo && !vehicleEngineNo) {
    return;
  }

  const jobFilters: Prisma.ServiceJobWhereInput[] = [];
  const bookingFilters: Prisma.ServiceBookingWhereInput[] = [];

  if (vehicleChassisNo) {
    jobFilters.push({ vehicleChassisNo: { equals: vehicleChassisNo, mode: 'insensitive' } });
    bookingFilters.push({ vehicleChassisNo: { equals: vehicleChassisNo, mode: 'insensitive' } });
  }
  if (vehicleEngineNo) {
    jobFilters.push({ vehicleEngineNo: { equals: vehicleEngineNo, mode: 'insensitive' } });
    bookingFilters.push({ vehicleEngineNo: { equals: vehicleEngineNo, mode: 'insensitive' } });
  }

  const [matchingJobs, matchingBookings] = await Promise.all([
    tx.serviceJob.findMany({
      where: {
        OR: jobFilters,
        ...(params.excludeJobId ? { id: { not: params.excludeJobId } } : {})
      },
      select: {
        jobNo: true,
        vehicleChassisNo: true,
        vehicleEngineNo: true,
        customer: { select: { fullName: true } }
      },
      take: 100
    }),
    tx.serviceBooking.findMany({
      where: {
        OR: bookingFilters,
        ...(params.excludeBookingId ? { id: { not: params.excludeBookingId } } : {})
      },
      select: {
        bookingNo: true,
        vehicleChassisNo: true,
        vehicleEngineNo: true,
        customer: { select: { fullName: true } }
      },
      take: 100
    })
  ]);

  const sources = [
    ...matchingJobs.map((job) => ({
      refType: 'Job',
      refNo: job.jobNo,
      customerName: job.customer.fullName,
      vehicleChassisNo: normalizeVehicleIdentity(job.vehicleChassisNo),
      vehicleEngineNo: normalizeVehicleIdentity(job.vehicleEngineNo)
    })),
    ...matchingBookings.map((booking) => ({
      refType: 'Booking',
      refNo: booking.bookingNo,
      customerName: booking.customer.fullName,
      vehicleChassisNo: normalizeVehicleIdentity(booking.vehicleChassisNo),
      vehicleEngineNo: normalizeVehicleIdentity(booking.vehicleEngineNo)
    }))
  ];

  for (const source of sources) {
    if (
      vehicleChassisNo &&
      source.vehicleChassisNo === vehicleChassisNo &&
      vehicleEngineNo &&
      source.vehicleEngineNo &&
      source.vehicleEngineNo !== vehicleEngineNo
    ) {
      throw new HttpError(
        400,
        `Chassis Number ${vehicleChassisNo} is already linked with Engine Number ${source.vehicleEngineNo} (${source.refType} ${source.refNo}, Customer: ${source.customerName})`
      );
    }

    if (
      vehicleEngineNo &&
      source.vehicleEngineNo === vehicleEngineNo &&
      vehicleChassisNo &&
      source.vehicleChassisNo &&
      source.vehicleChassisNo !== vehicleChassisNo
    ) {
      throw new HttpError(
        400,
        `Engine Number ${vehicleEngineNo} is already linked with Chassis Number ${source.vehicleChassisNo} (${source.refType} ${source.refNo}, Customer: ${source.customerName})`
      );
    }
  }
}

async function assertVehicleNotAlreadyQueued(
  tx: Prisma.TransactionClient,
  params: {
    vehicleRegistrationNo?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    excludeJobId?: string;
  }
) {
  const normalizedVehicleRegistrationNo = normalizeVehicleIdentity(params.vehicleRegistrationNo);
  const normalizedVehicleChassisNo = normalizeVehicleIdentity(params.vehicleChassisNo);
  const normalizedVehicleEngineNo = normalizeVehicleIdentity(params.vehicleEngineNo);

  if (!normalizedVehicleRegistrationNo && !normalizedVehicleChassisNo && !normalizedVehicleEngineNo) {
    return;
  }

  const jobFilters: Prisma.ServiceJobWhereInput[] = [];

  if (normalizedVehicleRegistrationNo) {
    jobFilters.push({ vehicleRegistrationNo: { equals: normalizedVehicleRegistrationNo, mode: 'insensitive' } });
  }
  if (normalizedVehicleChassisNo) {
    jobFilters.push({ vehicleChassisNo: { equals: normalizedVehicleChassisNo, mode: 'insensitive' } });
  }
  if (normalizedVehicleEngineNo) {
    jobFilters.push({ vehicleEngineNo: { equals: normalizedVehicleEngineNo, mode: 'insensitive' } });
  }

  const existingJob = await tx.serviceJob.findFirst({
    where: {
      status: { in: [...ACTIVE_SERVICE_QUEUE_STATUSES] },
      OR: jobFilters,
      ...(params.excludeJobId ? { id: { not: params.excludeJobId } } : {})
    },
    select: {
      jobNo: true,
      status: true,
      vehicleRegistrationNo: true,
      vehicleChassisNo: true,
      vehicleEngineNo: true,
      customer: { select: { fullName: true } },
      shop: { select: { code: true, name: true } }
    },
    orderBy: { openedAt: 'desc' }
  });

  if (!existingJob) {
    return;
  }

  const matchedVehicleLabel = formatVehicleQueueMatchLabel(params, existingJob);
  const shopLabel = [existingJob.shop.code, existingJob.shop.name].filter(Boolean).join(' - ');

  throw new HttpError(
    400,
    `${matchedVehicleLabel} is already in queue on ${existingJob.jobNo} for ${existingJob.customer.fullName} at ${shopLabel} (status: ${existingJob.status}). Complete or bill the existing job first.`
  );
}

async function assertCustomerNotAlreadyInServiceProcess(
  tx: Prisma.TransactionClient,
  params: {
    shopId: string;
    customerId: string;
    excludeBookingId?: string;
  }
) {
  const [existingJob, existingBooking] = await Promise.all([
    tx.serviceJob.findFirst({
      where: {
        shopId: params.shopId,
        customerId: params.customerId,
        status: { in: [...ACTIVE_SERVICE_QUEUE_STATUSES] }
      },
      select: {
        jobNo: true,
        status: true,
        customer: {
          select: {
            businessName: true,
            fullName: true
          }
        },
        vehicleRegistrationNo: true,
        vehicleChassisNo: true,
        vehicleEngineNo: true
      },
      orderBy: { openedAt: 'desc' }
    }),
    tx.serviceBooking.findFirst({
      where: {
        shopId: params.shopId,
        customerId: params.customerId,
        status: { in: [BookingStatus.NEW, BookingStatus.CONFIRMED] },
        job: { is: null },
        ...(params.excludeBookingId ? { id: { not: params.excludeBookingId } } : {})
      },
      select: {
        bookingNo: true,
        preferredDate: true,
        customer: {
          select: {
            businessName: true,
            fullName: true
          }
        },
        serviceType: {
          select: {
            name: true
          }
        },
        vehicleRegistrationNo: true,
        vehicleChassisNo: true,
        vehicleEngineNo: true
      },
      orderBy: { preferredDate: 'desc' }
    })
  ]);

  if (existingJob) {
    const customerLabel = existingJob.customer.businessName?.trim() || existingJob.customer.fullName;
    const vehicleRef =
      existingJob.vehicleRegistrationNo?.trim() ||
      existingJob.vehicleChassisNo?.trim() ||
      existingJob.vehicleEngineNo?.trim() ||
      'the current vehicle';

    throw new HttpError(
      400,
      `${customerLabel} already has active job card ${existingJob.jobNo} in process for ${vehicleRef} (status: ${existingJob.status}). Complete that process first before creating another job card.`
    );
  }

  if (!existingBooking) {
    return;
  }

  const customerLabel = existingBooking.customer.businessName?.trim() || existingBooking.customer.fullName;
  const vehicleRef =
    existingBooking.vehicleRegistrationNo?.trim() ||
    existingBooking.vehicleChassisNo?.trim() ||
    existingBooking.vehicleEngineNo?.trim() ||
    'the current vehicle';
  const preferredAtLabel = dayjs(existingBooking.preferredDate).format('YYYY-MM-DD HH:mm');
  const serviceTypeLabel = existingBooking.serviceType?.name?.trim();

  throw new HttpError(
    400,
    `${customerLabel} already has booking ${existingBooking.bookingNo} in process${
      serviceTypeLabel ? ` for ${serviceTypeLabel}` : ''
    } on ${preferredAtLabel} for ${vehicleRef}. Complete, convert, or cancel that booking first.`
  );
}

async function ensureMechanic(tx: Prisma.TransactionClient, userId: string, shopId: string) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: {
      userRoles: { include: { role: true } },
      userShops: true
    }
  });

  if (!user) {
    throw new HttpError(404, 'Assigned mechanic user not found');
  }

  if (!user.userRoles.some((userRole) => userRole.role.name === 'Service Staff')) {
    throw new HttpError(400, 'Selected user is not a mechanic/service staff');
  }

  if (!user.userShops.some((userShop) => userShop.shopId === shopId)) {
    throw new HttpError(400, 'Selected mechanic is not assigned to this shop');
  }

  return user;
}

async function ensureMechanicEmployee(tx: Prisma.TransactionClient, employeeId: string, shopId: string) {
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    include: {
      user: {
        include: {
          userRoles: { include: { role: true } },
          userShops: true
        }
      }
    }
  });

  if (!employee || employee.shopId !== shopId) {
    throw new HttpError(404, 'Assigned mechanic staff record not found for this shop');
  }

  if (!employee.isActive) {
    throw new HttpError(400, 'Selected mechanic is inactive');
  }

  if (!isServiceMechanicDesignation(employee.designation)) {
    throw new HttpError(400, 'Selected employee is not a mechanic');
  }

  if (employee.user) {
    const hasServiceRole = employee.user.userRoles.some((userRole) => userRole.role.name === 'Service Staff');
    const hasShopAccess = employee.user.userShops.some((userShop) => userShop.shopId === shopId);
    if (!hasServiceRole || !hasShopAccess) {
      throw new HttpError(400, 'Linked mechanic user is missing Service Staff access for this shop');
    }
  }

  return employee;
}

async function recalcJobTotals(db: DB, jobId: string) {
  const items = await db.serviceJobItem.findMany({ where: { serviceJobId: jobId } });
  const laborTotal = items
    .filter((item) => item.itemType === 'LABOR')
    .reduce((sum, item) => sum + Number(item.lineTotal), 0);
  const partsTotal = items
    .filter((item) => item.itemType === 'PART' && item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN)
    .reduce((sum, item) => sum + Number(item.lineTotal), 0);

  return db.serviceJob.update({
    where: { id: jobId },
    data: {
      laborTotal,
      partsTotal,
      grandTotal: laborTotal + partsTotal
    }
  });
}

async function resolveServiceSalePlatformSnapshot(
  tx: Prisma.TransactionClient,
  job: { platformId?: string | null; previousPlatformId?: string | null }
) {
  const platformId = job.platformId ?? job.previousPlatformId ?? null;
  if (!platformId) {
    return {
      servicePlatformId: undefined,
      servicePlatformNoSnapshot: undefined,
      servicePlatformNameSnapshot: undefined
    };
  }

  const platform = await tx.servicePlatform.findUnique({
    where: { id: platformId },
    select: {
      id: true,
      platformNo: true,
      name: true
    }
  });

  return {
    servicePlatformId: platform?.id,
    servicePlatformNoSnapshot: platform?.platformNo,
    servicePlatformNameSnapshot: platform?.name
  };
}

async function refreshPlatformStatus(tx: Prisma.TransactionClient, platformId: string) {
  const activeJobsCount = await tx.serviceJob.count({
    where: {
      platformId,
      status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS] }
    }
  });

  if (activeJobsCount === 0) {
    await tx.servicePlatform.update({
      where: { id: platformId },
      data: { status: ServicePlatformStatus.AVAILABLE }
    });
  } else {
    await tx.servicePlatform.update({
      where: { id: platformId },
      data: { status: ServicePlatformStatus.IN_USE }
    });
  }
}

async function findPlatformOccupyingJob(
  tx: Prisma.TransactionClient,
  platformId: string,
  excludeJobId?: string
) {
  return tx.serviceJob.findFirst({
    where: {
      platformId,
      status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS] },
      ...(excludeJobId ? { id: { not: excludeJobId } } : {})
    },
    select: {
      id: true,
      jobNo: true,
      customer: { select: { fullName: true } }
    }
  });
}

interface CreateJobInput {
  shopId: string;
  bookingId?: string;
  customerId: string;
  serviceTypeId?: string;
  assignedToId?: string;
  platformId?: string;
  vehicleType?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  vehicleYear?: number;
  vehicleRegistrationNo?: string;
  vehicleChassisNo?: string;
  vehicleEngineNo?: string;
  vehiclePurchaseDate?: Date;
  odometerKm?: number;
  fuelLevel?: string;
  customerNotes?: string;
  internalNotes?: string;
}

async function createServiceJobInTx(
  tx: Prisma.TransactionClient,
  payload: CreateJobInput,
  userId?: string,
  forceMechanicId?: string
) {
  const normalizedVehicleRegistrationNo = normalizeVehicleIdentity(payload.vehicleRegistrationNo);
  const normalizedVehicleChassisNo = normalizeVehicleIdentity(payload.vehicleChassisNo);
  const normalizedVehicleEngineNo = normalizeVehicleIdentity(payload.vehicleEngineNo);
  const normalizedVehicleType = normalizeOptionalText(payload.vehicleType)?.toUpperCase();
  const normalizedVehicleMake = normalizeOptionalText(payload.vehicleMake)?.toUpperCase();
  const normalizedFuelLevel = normalizeOptionalText(payload.fuelLevel)?.toUpperCase();
  const normalizedCustomerNotes = normalizeOptionalText(payload.customerNotes)?.toUpperCase();
  const normalizedInternalNotes = normalizeOptionalText(payload.internalNotes)?.toUpperCase();

  await assertVehicleIdentityConsistency(tx, {
    vehicleChassisNo: normalizedVehicleChassisNo,
    vehicleEngineNo: normalizedVehicleEngineNo,
    excludeBookingId: payload.bookingId
  });

  await assertVehicleNotAlreadyQueued(tx, {
    vehicleRegistrationNo: normalizedVehicleRegistrationNo,
    vehicleChassisNo: normalizedVehicleChassisNo,
    vehicleEngineNo: normalizedVehicleEngineNo
  });

  if (payload.bookingId) {
    const booking = await tx.serviceBooking.findUnique({ where: { id: payload.bookingId } });
    if (!booking) {
      throw new HttpError(404, 'Booking not found');
    }

    const existingJob = await tx.serviceJob.findFirst({ where: { bookingId: booking.id } });
    if (existingJob) {
      throw new HttpError(400, 'Booking already linked to a job');
    }
  }

  await assertCustomerNotAlreadyInServiceProcess(tx, {
    shopId: payload.shopId,
    customerId: payload.customerId,
    excludeBookingId: payload.bookingId
  });

  await assertServiceCardCustomerCnic(tx, {
    shopId: payload.shopId,
    customerId: payload.customerId,
    serviceTypeId: payload.serviceTypeId
  });

  let assignedToId = payload.assignedToId;
  if (forceMechanicId) {
    assignedToId = forceMechanicId;
  }

  let platform = null as Awaited<ReturnType<typeof tx.servicePlatform.findUnique>>;
  if (payload.platformId) {
    platform = await tx.servicePlatform.findUnique({ where: { id: payload.platformId } });
    if (!platform || platform.shopId !== payload.shopId) {
      throw new HttpError(404, 'Service platform not found for shop');
    }

    if (!platform.isActive) {
      throw new HttpError(400, 'Selected platform is inactive');
    }

    if (platform.status === ServicePlatformStatus.MAINTENANCE) {
      throw new HttpError(400, 'Selected platform is under maintenance');
    }

    const occupyingJob = await findPlatformOccupyingJob(tx, platform.id);
    if (occupyingJob) {
      throw new HttpError(
        400,
        `Selected platform is already occupied by ${occupyingJob.jobNo} (${occupyingJob.customer.fullName})`
      );
    }

    if (!platform.assignedEmployeeId) {
      throw new HttpError(400, 'Selected platform is not assigned to any mechanic');
    }

    if (!assignedToId) {
      assignedToId = platform.assignedMechanicId;
    }

    if (platform.assignedMechanicId && assignedToId !== platform.assignedMechanicId) {
      throw new HttpError(400, 'Job mechanic must match platform assigned mechanic');
    }
  }

  if (assignedToId) {
    await ensureMechanic(tx, assignedToId, payload.shopId);
  }

  // Daily-reset job number: YYYYMMDD{seq3}-{section}
  // Each section holds up to 30 jobs. Resets to 001-1 every day.
  const todayStr = dayjs().format('YYYYMMDD');
  const todayStart = dayjs().startOf('day').toDate();
  const todayEnd = dayjs().endOf('day').toDate();
  const todayJobCount = await tx.serviceJob.count({
    where: { createdAt: { gte: todayStart, lte: todayEnd } }
  });

  let created:
    | (Prisma.ServiceJobGetPayload<{
        include: {
          customer: true;
          serviceType: true;
          assignedTo: true;
          booking: true;
          platform: { include: { assignedMechanic: true, assignedEmployee: true } };
        };
      }>)
    | null = null;

  for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
    const n = todayJobCount + attempt;
    const posInSection = (n % 30) + 1;
    const section = Math.floor(n / 30) + 1;
    const jobNo = `${todayStr}${String(posInSection).padStart(3, '0')}-${section}`;

    try {
      created = await tx.serviceJob.create({
        data: {
          shopId: payload.shopId,
          bookingId: payload.bookingId,
          customerId: payload.customerId,
          serviceTypeId: payload.serviceTypeId,
          assignedToId,
          assignedEmployeeId: platform?.assignedEmployeeId ?? null,
          platformId: payload.platformId,
          vehicleType: normalizedVehicleType,
          vehicleMake: normalizedVehicleMake,
          vehicleModel: payload.vehicleModel,
          vehicleYear: payload.vehicleYear,
          vehicleRegistrationNo: normalizedVehicleRegistrationNo,
          vehicleChassisNo: normalizedVehicleChassisNo,
          vehicleEngineNo: normalizedVehicleEngineNo,
          vehiclePurchaseDate: payload.vehiclePurchaseDate,
          odometerKm: payload.odometerKm,
          fuelLevel: normalizedFuelLevel,
          customerNotes: normalizedCustomerNotes,
          internalNotes: normalizedInternalNotes,
          jobNo,
          status: payload.platformId ? ServiceJobStatus.IN_PROGRESS : ServiceJobStatus.OPEN,
          platformAssignedAt: payload.platformId ? new Date() : null,
          laborTotal: 0,
          partsTotal: 0,
          grandTotal: 0,
          createdById: userId
        },
        include: {
          customer: true,
          serviceType: true,
          assignedTo: true,
          assignedEmployee: true,
          booking: true,
          platform: { include: { assignedMechanic: true, assignedEmployee: true } }
        }
      });
      break;
    } catch (error) {
      if (isUniqueCodeError(error, 'jobNo') && attempt < MAX_CODE_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  if (!created) {
    throw new HttpError(500, 'Failed to generate job card number. Please retry.');
  }

  if (payload.platformId) {
    await tx.servicePlatform.update({
      where: { id: payload.platformId },
      data: { status: ServicePlatformStatus.IN_USE }
    });
  }

  await audit(tx, {
    shopId: created.shopId,
    userId,
    action: 'CREATE',
    entity: 'ServiceJob',
    entityId: created.id,
    details: {
      jobNo: created.jobNo,
      platformId: payload.platformId,
      assignedToId
    }
  });

  return created;
}

export const servicesRouter = Router();
servicesRouter.use(authRequired);

servicesRouter.get(
  '/types',
  validateQuery(serviceLookupQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, lookup } = req.query as z.infer<typeof serviceLookupQuerySchema>;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const types = await prisma.serviceType.findMany({
      where: { shopId },
      ...(lookup
        ? {
            select: {
              id: true,
              name: true,
              basePrice: true
            }
          }
        : {}),
      orderBy: { name: 'asc' }
    });
    res.json(types);
  })
);

servicesRouter.post(
  '/types',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(serviceTypeSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk access is limited to queues and live platform board');
    }

    assertShopAccess(req, req.body.shopId);
    await getServiceShopOrThrow(req.body.shopId);
    const type = await prisma.serviceType.create({
      data: {
        ...req.body,
        name: normalizeUppercaseText(req.body.name),
        description: normalizeOptionalText(req.body.description)?.toUpperCase()
      }
    });
    res.status(201).json(type);
  })
);

// ── Model Prices per Service Type ────────────────────────────────────────────

const modelPriceSchema = z.object({
  vehicleModel: requiredVehicleModelSchema,
  price: z.coerce.number().nonnegative()
});

const modelPricesBulkSchema = z.object({
  prices: z.array(modelPriceSchema)
});

// GET /services/types/:id/model-prices
servicesRouter.get(
  '/types/:id/model-prices',
  asyncHandler(async (req, res) => {
    const type = await prisma.serviceType.findUnique({ where: { id: req.params.id }, select: { shopId: true } });
    if (!type) throw new HttpError(404, 'Service type not found');
    assertShopAccess(req, type.shopId);
    const prices = await prisma.serviceTypeModelPrice.findMany({
      where: { serviceTypeId: req.params.id },
      orderBy: { vehicleModel: 'asc' }
    });
    res.json(prices);
  })
);

// PUT /services/types/:id/model-prices — bulk upsert (replace all)
servicesRouter.put(
  '/types/:id/model-prices',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(modelPricesBulkSchema),
  asyncHandler(async (req, res) => {
    const type = await prisma.serviceType.findUnique({ where: { id: req.params.id }, select: { shopId: true } });
    if (!type) throw new HttpError(404, 'Service type not found');
    assertShopAccess(req, type.shopId);

    const { prices } = req.body as { prices: { vehicleModel: string; price: number }[] };

    await prisma.$transaction(async (tx) => {
      await tx.serviceTypeModelPrice.deleteMany({ where: { serviceTypeId: req.params.id } });
      if (prices.length > 0) {
        await tx.serviceTypeModelPrice.createMany({
          data: prices.map((p) => ({
            serviceTypeId: req.params.id,
            vehicleModel: p.vehicleModel,
            price: p.price
          }))
        });
      }
    });

    // Set base price to the minimum model price so it reflects the lowest tier
    if (prices.length > 0) {
      const minPrice = Math.min(...prices.map((p) => p.price));
      await prisma.serviceType.update({
        where: { id: req.params.id },
        data: { basePrice: minPrice }
      });
    }

    const updated = await prisma.serviceTypeModelPrice.findMany({
      where: { serviceTypeId: req.params.id },
      orderBy: { vehicleModel: 'asc' }
    });
    res.json(updated);
  })
);

// POST /services/copy-model-prices — copy all model prices from one shop's service types to another (System Admin only)
servicesRouter.post(
  '/copy-model-prices',
  requireRole(['System Admin'], 'Only System Admin can copy model prices between shops'),
  validateBody(z.object({ fromShopId: z.string().uuid(), toShopId: z.string().uuid() })),
  asyncHandler(async (req, res) => {
    const { fromShopId, toShopId } = req.body as { fromShopId: string; toShopId: string };
    if (fromShopId === toShopId) throw new HttpError(400, 'Source and target shops must be different');

    // Load all service types with model prices from the source shop
    const sourceTypes = await prisma.serviceType.findMany({
      where: { shopId: fromShopId },
      include: { modelPrices: true }
    });

    // Load target shop service types (keyed by name for matching)
    const targetTypes = await prisma.serviceType.findMany({ where: { shopId: toShopId } });
    const targetByName = new Map(targetTypes.map((t) => [t.name.toLowerCase(), t.id]));

    let copied = 0;
    let created = 0;

    for (const src of sourceTypes) {
      if (src.modelPrices.length === 0) continue;

      let targetId = targetByName.get(src.name.toLowerCase());

      if (!targetId) {
        // Service type doesn't exist in target shop — create it to avoid skipping
        const newType = await prisma.serviceType.create({
          data: {
            shopId: toShopId,
            name: src.name,
            description: src.description ?? undefined,
            basePrice: Number(src.basePrice),
            isActive: src.isActive
          }
        });
        targetId = newType.id;
        created++;
      }

      const resolvedTargetId = targetId;
      await prisma.$transaction(async (tx) => {
        await tx.serviceTypeModelPrice.deleteMany({ where: { serviceTypeId: resolvedTargetId } });
        await tx.serviceTypeModelPrice.createMany({
          data: src.modelPrices.map((p) => ({
            serviceTypeId: resolvedTargetId,
            vehicleModel: p.vehicleModel,
            price: Number(p.price)
          }))
        });
      });
      copied++;
    }

    res.json({ ok: true, copied, created });
  })
);

servicesRouter.get(
  '/mechanics',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    if (isServiceStaffOnly(req)) {
      const self = await prisma.employee.findFirst({
        where: { shopId, userId: req.user?.id, isActive: true },
        select: {
          id: true,
          userId: true,
          employeeNo: true,
          fullName: true,
          designation: true,
          user: {
            select: {
              username: true
            }
          }
        }
      });
      res.json(self ? [self] : []);
      return;
    }

    const mechanics = await prisma.employee.findMany({
      where: {
        shopId,
        isActive: true,
        OR: [{ designation: 'Head Mechanic' }, { designation: 'Mechanic' }]
      },
      select: {
        id: true,
        userId: true,
        employeeNo: true,
        fullName: true,
        designation: true,
        user: {
          select: {
            username: true
          }
        }
      },
      orderBy: { fullName: 'asc' }
    });

    res.json(mechanics);
  })
);

// GET /services/daily-sheets/live — lightweight live-figures-only endpoint for polling
servicesRouter.get(
  '/daily-sheets/live',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  requireRole(['System Admin', 'Shop Manager'], 'Daily service sheet is restricted to shop manager or system admin'),
  validateQuery(serviceDailySheetQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const sheetDate = dayjs((req.query.sheetDate as string | undefined) ?? undefined)
      .startOf('day')
      .toDate();
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);
    const autoFillPayload = await buildServiceDailySheetAutoFillPayload(shopId, sheetDate);
    res.json({ autoFillPayload });
  })
);

servicesRouter.get(
  '/daily-sheets',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  requireRole(['System Admin', 'Shop Manager'], 'Daily service sheet is restricted to shop manager or system admin'),
  validateQuery(serviceDailySheetQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const sheetDate = dayjs((req.query.sheetDate as string | undefined) ?? undefined)
      .startOf('day')
      .toDate();

    assertShopAccess(req, shopId);
    const shop = await getServiceShopOrThrow(shopId);
    const { payload: startingPayload, autoFillPayload } = await buildServiceDailySheetStartingPayload(shopId, sheetDate);

    const existing = await prisma.serviceDailySheet.findUnique({
      where: {
        shopId_sheetDate: {
          shopId,
          sheetDate
        }
      },
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        updatedBy: { select: { id: true, fullName: true, username: true } }
      }
    });

    if (!existing) {
      res.json({
        id: null,
        sheetNo: null,
        shopId,
        shopName: shop.name,
        sheetDate: sheetDate.toISOString(),
        paperSize: (req.query.paperSize as PrintPaperSize | undefined) ?? PrintPaperSize.A4,
        payload: startingPayload,
        autoFillPayload,
        isExisting: false,
        createdAt: null,
        updatedAt: null,
        createdBy: null,
        updatedBy: null
      });
      return;
    }

    res.json({
      id: existing.id,
      sheetNo: existing.sheetNo,
      shopId: existing.shopId,
      shopName: shop.name,
      sheetDate: existing.sheetDate.toISOString(),
      paperSize: existing.paperSize,
      payload: normalizeServiceDailySheetPayload(existing.payload),
      autoFillPayload,
      isExisting: true,
      createdAt: existing.createdAt,
      updatedAt: existing.updatedAt,
      createdBy: existing.createdBy,
      updatedBy: existing.updatedBy
    });
  })
);

servicesRouter.get(
  '/daily-sheets/register',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  requireRole(['System Admin', 'Shop Manager'], 'Daily service sheet is restricted to shop manager or system admin'),
  validateQuery(serviceDailySheetRegisterQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const limit = Number(req.query.limit ?? 10);

    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const rows = await prisma.serviceDailySheet.findMany({
      where: { shopId },
      take: limit,
      orderBy: [{ sheetDate: 'desc' }, { updatedAt: 'desc' }],
      include: {
        createdBy: { select: { id: true, fullName: true, username: true } },
        updatedBy: { select: { id: true, fullName: true, username: true } }
      }
    });

    res.json(
      rows.map((row) => ({
        id: row.id,
        sheetNo: row.sheetNo,
        sheetDate: row.sheetDate.toISOString(),
        paperSize: row.paperSize,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy
      }))
    );
  })
);

servicesRouter.post(
  '/daily-sheets',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  requireRole(['System Admin', 'Shop Manager'], 'Daily service sheet is restricted to shop manager or system admin'),
  validateBody(serviceDailySheetUpsertSchema),
  asyncHandler(async (req, res) => {
    assertServiceDailySheetManager(req);
    assertShopAccess(req, req.body.shopId);
    const shop = await getServiceShopOrThrow(req.body.shopId);
    const sheetDate = dayjs(req.body.sheetDate).startOf('day').toDate();
    const autoFillPayload = await buildServiceDailySheetAutoFillPayload(req.body.shopId, sheetDate);

    const saved = await prisma.$transaction(async (tx) => {
      const existing = await tx.serviceDailySheet.findUnique({
        where: {
          shopId_sheetDate: {
            shopId: req.body.shopId,
            sheetDate
          }
        }
      });

      const payload = normalizeServiceDailySheetPayload(req.body.payload);

      if (existing) {
        const updated = await tx.serviceDailySheet.update({
          where: { id: existing.id },
          data: {
            paperSize: req.body.paperSize,
            payload: payload as unknown as Prisma.InputJsonValue,
            updatedById: req.user?.id ?? null
          },
          include: {
            createdBy: { select: { id: true, fullName: true, username: true } },
            updatedBy: { select: { id: true, fullName: true, username: true } }
          }
        });

        await audit(tx, {
          shopId: updated.shopId,
          userId: req.user?.id,
          action: 'UPDATE',
          entity: 'ServiceDailySheet',
          entityId: updated.id,
          details: {
            sheetNo: updated.sheetNo,
            sheetDate: updated.sheetDate.toISOString(),
            paperSize: updated.paperSize
          }
        });

        return { record: updated, created: false };
      }

      const sheetNo = await nextServiceDailySheetNo(tx);
      const created = await tx.serviceDailySheet.create({
        data: {
          shopId: req.body.shopId,
          sheetNo,
          sheetDate,
          paperSize: req.body.paperSize,
          payload: payload as unknown as Prisma.InputJsonValue,
          createdById: req.user?.id ?? null,
          updatedById: req.user?.id ?? null
        },
        include: {
          createdBy: { select: { id: true, fullName: true, username: true } },
          updatedBy: { select: { id: true, fullName: true, username: true } }
        }
      });

      await audit(tx, {
        shopId: created.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'ServiceDailySheet',
        entityId: created.id,
        details: {
          sheetNo: created.sheetNo,
          sheetDate: created.sheetDate.toISOString(),
          paperSize: created.paperSize
        }
      });

      return { record: created, created: true };
    });

    res.status(saved.created ? 201 : 200).json({
      id: saved.record.id,
      sheetNo: saved.record.sheetNo,
      shopId: saved.record.shopId,
      shopName: shop.name,
      sheetDate: saved.record.sheetDate.toISOString(),
      paperSize: saved.record.paperSize,
      payload: normalizeServiceDailySheetPayload(saved.record.payload),
      autoFillPayload,
      isExisting: true,
      createdAt: saved.record.createdAt,
      updatedAt: saved.record.updatedAt,
      createdBy: saved.record.createdBy,
      updatedBy: saved.record.updatedBy
    });
  })
);

servicesRouter.get(
  '/daily-sheets/:id/print',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  requireRole(['System Admin', 'Shop Manager'], 'Daily service sheet is restricted to shop manager or system admin'),
  validateQuery(serviceDailySheetPrintQuerySchema),
  asyncHandler(async (req, res) => {
    const sheet = await prisma.serviceDailySheet.findUnique({
      where: { id: req.params.id },
      include: {
        shop: {
          select: {
            id: true,
            code: true,
            name: true,
            address: true,
            phone: true,
            email: true
          }
        }
      }
    });

    if (!sheet) {
      throw new HttpError(404, 'Daily service sheet not found');
    }

    assertShopAccess(req, sheet.shopId);
    await getServiceShopOrThrow(sheet.shopId);

    const paperSize = (req.query.paperSize as PrintPaperSize | undefined) ?? sheet.paperSize;
    const trackingCode = buildTrackingCode(sheet.shop.code, 'SERVICE_DAILY_SHEET', sheet.sheetNo);
    const qrValue = buildTrackingUrl(req, trackingCode);

    await createPrintLog(prisma, {
      shopId: sheet.shopId,
      sourceType: 'SERVICE_DAILY_SHEET',
      sourceId: sheet.id,
      documentRef: sheet.sheetNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id ?? null,
      payloadSnapshot: {
        sheetNo: sheet.sheetNo,
        sheetDate: sheet.sheetDate.toISOString(),
        paperSize
      }
    });

    const html = await renderServiceDailySheetPrintPage({
      shop: sheet.shop,
      sheetNo: sheet.sheetNo,
      sheetDate: sheet.sheetDate,
      paperSize,
      payload: normalizeServiceDailySheetPayload(sheet.payload),
      trackingCode,
      qrValue
    });

    res.type('html').send(html);
  })
);

servicesRouter.get(
  '/platforms',
  validateQuery(servicePlatformListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, showAll, lookup } = req.query as z.infer<typeof servicePlatformListQuerySchema>;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const staffOnly = isServiceStaffOnly(req);
    const isCroDesk = isCroDeskUser(req);
    const isManager =
      req.user?.roles.includes('System Admin') === true ||
      req.user?.roles.includes('Shop Manager') === true ||
      req.user?.permissions.includes('service.manage') === true;

    const platformWhere: Prisma.ServicePlatformWhereInput = {
      shopId,
      isActive: true,
      // Service staff (mechanic-linked) only see their assigned platform
      // CRO desk, managers and admins always see all platforms
      // Others (e.g. inventory staff browsing) see only assigned-employee platforms unless showAll
      ...(staffOnly
        ? { assignedMechanicId: req.user?.id }
        : isManager || isCroDesk
          ? {}
          : showAll
            ? {}
            : { assignedEmployeeId: { not: null } })
    };

    if (lookup) {
      const platformOptions = await prisma.servicePlatform.findMany({
        where: platformWhere,
        select: {
          id: true,
          name: true,
          platformNo: true
        },
        orderBy: { platformNo: 'asc' }
      });
      res.json(platformOptions);
      return;
    }

    const platforms = await prisma.servicePlatform.findMany({
      where: platformWhere,
      include: {
        assignedMechanic: true,
        assignedEmployee: true,
        jobs: {
          where: {
            status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS] }
          },
          include: {
            customer: true,
            assignedTo: true,
            assignedEmployee: true
          },
          orderBy: { openedAt: 'desc' }
        }
      },
      orderBy: { platformNo: 'asc' }
    });

    const payload = platforms.map((platform) => ({
      ...platform,
      activeJob: platform.jobs[0] ?? null,
      isFree: platform.status === ServicePlatformStatus.AVAILABLE && platform.jobs.length === 0
    }));

    res.json(payload);
  })
);

servicesRouter.post(
  '/settings/overtime-limit',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(overtimeSettingsSchema),
  asyncHandler(async (req, res) => {
    const { shopId, overtimeLimitMinutes } = req.body;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const updatedShop = await prisma.shop.update({
      where: { id: shopId },
      data: { overtimeLimitMinutes },
      select: {
        id: true,
        code: true,
        name: true,
        overtimeLimitMinutes: true
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'UPDATE',
      entity: 'ServiceBoardSetting',
      entityId: shopId,
      details: {
        setting: 'overtimeLimitMinutes',
        overtimeLimitMinutes
      }
    });

    res.json(updatedShop);
  })
);

servicesRouter.get(
  '/settings',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    const shop = await getServiceShopOrThrow(shopId);
    const attendanceGate = await buildTodayAttendanceDayGate(prisma, {
      id: shop.id,
      code: shop.code,
      name: shop.name
    }, req.user?.id);

    res.json({
      shopId: shop.id,
      shopCode: shop.code,
      maxPlatforms: shop.maxPlatforms,
      overtimeLimitMinutes: shop.overtimeLimitMinutes,
      attendanceGate
    });
  })
);

servicesRouter.post(
  '/customer-board/unlock',
  validateBody(customerBoardUnlockSchema),
  asyncHandler(async (req, res) => {
    const { shopId, boardCode, password } = req.body;
    assertShopAccess(req, shopId);
    const serviceShop = await getServiceShopOrThrow(shopId);

    const expectedBoardCode = serviceShop.code.trim().toUpperCase();
    const submittedBoardCode = boardCode.trim().toUpperCase();

    if (submittedBoardCode !== expectedBoardCode) {
      throw new HttpError(400, `Board ID must be ${expectedBoardCode} for this shop`);
    }

    if (password !== env.CUSTOMER_BOARD_PASSWORD) {
      throw new HttpError(401, 'Invalid board password');
    }

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'UNLOCK',
      entity: 'CustomerBoard',
      details: {
        boardCode: expectedBoardCode
      }
    });

    res.json({
      ok: true,
      boardCode: expectedBoardCode,
      unlockHours: env.CUSTOMER_BOARD_UNLOCK_HOURS
    });
  })
);

servicesRouter.post(
  '/platforms/initialize',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(initPlatformsSchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.body;
    assertShopAccess(req, shopId);
    const shopConfig = await getServiceShopOrThrow(shopId);

    const totalPlatforms = req.body.totalPlatforms ?? shopConfig.maxPlatforms;
    if (shopConfig.maxPlatforms < 1) {
      throw new HttpError(400, `No platforms configured for ${shopConfig.name}`);
    }

    if (totalPlatforms > shopConfig.maxPlatforms) {
      throw new HttpError(
        400,
        `${shopConfig.name} supports maximum ${shopConfig.maxPlatforms} platforms`
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      const existing = await tx.servicePlatform.findMany({ where: { shopId }, select: { platformNo: true } });
      const existingNos = new Set(existing.map((platform) => platform.platformNo));

      const rowsToCreate: Array<{ shopId: string; platformNo: number; name: string }> = [];
      for (let platformNo = 1; platformNo <= totalPlatforms; platformNo += 1) {
        if (!existingNos.has(platformNo)) {
          rowsToCreate.push({
            shopId,
            platformNo,
            name: `Platform ${String(platformNo).padStart(2, '0')}`
          });
        }
      }

      if (rowsToCreate.length > 0) {
        await tx.servicePlatform.createMany({ data: rowsToCreate });
      }

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'INITIALIZE',
        entity: 'ServicePlatform',
        details: { totalPlatforms }
      });

      return tx.servicePlatform.findMany({
        where: { shopId },
        include: { assignedMechanic: true, assignedEmployee: true },
        orderBy: { platformNo: 'asc' }
      });
    });

    res.status(201).json(created);
  })
);

servicesRouter.patch(
  '/platforms/:id/assign',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(assignPlatformSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk cannot change fixed mechanic assignments');
    }

    const platform = await prisma.servicePlatform.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        assignedEmployee: {
          select: {
            id: true,
            fullName: true,
            isActive: true
          }
        }
      }
    });
    assertShopAccess(req, platform.shopId);
    await getServiceShopOrThrow(platform.shopId);

    const updated = await prisma.$transaction(async (tx) => {
      let linkedMechanicUserId: string | null = null;

      if (
        platform.assignedEmployeeId &&
        req.body.employeeId &&
        platform.assignedEmployeeId !== req.body.employeeId &&
        platform.assignedEmployee?.isActive !== false
      ) {
        throw new HttpError(
          409,
          `This platform is already fixed to ${platform.assignedEmployee?.fullName ?? 'a mechanic'}. Mark that employee inactive or archived in HR before replacing the mechanic.`
        );
      }

      if (req.body.employeeId) {
        const employee = await ensureMechanicEmployee(tx, req.body.employeeId, platform.shopId);
        linkedMechanicUserId = employee.userId ?? null;
      }

      const row = await tx.servicePlatform.update({
        where: { id: platform.id },
        data: {
          assignedEmployeeId: req.body.employeeId ?? null,
          assignedMechanicId: linkedMechanicUserId,
          notes: req.body.notes ?? platform.notes
        },
        include: { assignedMechanic: true, assignedEmployee: true }
      });

      await audit(tx, {
        shopId: platform.shopId,
        userId: req.user?.id,
        action: 'ASSIGN',
        entity: 'ServicePlatform',
        entityId: platform.id,
        details: { employeeId: req.body.employeeId, linkedMechanicUserId }
      });

      return row;
    });

    res.json(updated);
  })
);

servicesRouter.patch(
  '/platforms/:id/status',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(platformStatusSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk cannot change platform status settings');
    }

    const platform = await prisma.servicePlatform.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, platform.shopId);
    await getServiceShopOrThrow(platform.shopId);

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.servicePlatform.update({
        where: { id: platform.id },
        data: {
          status: req.body.status,
          notes: req.body.notes ?? platform.notes
        },
        include: { assignedMechanic: true, assignedEmployee: true }
      });

      await audit(tx, {
        shopId: platform.shopId,
        userId: req.user?.id,
        action: 'STATUS_CHANGE',
        entity: 'ServicePlatform',
        entityId: platform.id,
        details: { status: req.body.status }
      });

      return row;
    });

    res.json(updated);
  })
);

servicesRouter.get(
  '/bookings',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const staffOnly = isServiceStaffOnly(req);

    const bookings = await prisma.serviceBooking.findMany({
      where: {
        shopId,
        ...(staffOnly
          ? {
              OR: [
                { createdById: req.user?.id },
                {
                  job: {
                    assignedToId: req.user?.id
                  }
                }
              ]
            }
          : {})
      },
      include: {
        customer: true,
        serviceType: true,
        job: {
          include: {
            assignedTo: true,
          assignedEmployee: true,
            platform: true
          }
        }
      },
      orderBy: { preferredDate: 'desc' }
    });

    res.json(bookings);
  })
);

servicesRouter.post(
  '/bookings',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(bookingSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk access is limited to queues and live platform board');
    }

    assertShopAccess(req, req.body.shopId);
    await getServiceShopOrThrow(req.body.shopId);

    const booking = await prisma.$transaction(async (tx) => {
      const normalizedVehicleChassisNo = normalizeVehicleIdentity(req.body.vehicleChassisNo);
      const normalizedVehicleEngineNo = normalizeVehicleIdentity(req.body.vehicleEngineNo);
      const normalizedVehicleRegistrationNo = normalizeVehicleIdentity(req.body.vehicleRegistrationNo);

      await assertVehicleIdentityConsistency(tx, {
        vehicleChassisNo: normalizedVehicleChassisNo,
        vehicleEngineNo: normalizedVehicleEngineNo
      });

      await assertCustomerNotAlreadyInServiceProcess(tx, {
        shopId: req.body.shopId,
        customerId: req.body.customerId
      });

      await assertServiceCardCustomerCnic(tx, {
        shopId: req.body.shopId,
        customerId: req.body.customerId,
        serviceTypeId: req.body.serviceTypeId
      });

      const latestBooking = await tx.serviceBooking.findFirst({
        where: { bookingNo: { startsWith: 'BK-' } },
        select: { bookingNo: true },
        orderBy: { bookingNo: 'desc' }
      });

      let created:
        | (Prisma.ServiceBookingGetPayload<{
            include: {
              customer: true;
              serviceType: true;
            };
          }>)
        | null = null;

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const bookingNo = nextCodeFromLatest('BK', latestBooking?.bookingNo, attempt);

        try {
          created = await tx.serviceBooking.create({
            data: {
              shopId: req.body.shopId,
              customerId: req.body.customerId,
              serviceTypeId: req.body.serviceTypeId,
              vehicleType: normalizeOptionalText(req.body.vehicleType)?.toUpperCase(),
              vehicleMake: normalizeOptionalText(req.body.vehicleMake)?.toUpperCase(),
              vehicleModel: req.body.vehicleModel,
              vehicleYear: req.body.vehicleYear,
              vehicleRegistrationNo: normalizedVehicleRegistrationNo,
              vehicleChassisNo: normalizedVehicleChassisNo,
              vehicleEngineNo: normalizedVehicleEngineNo,
              vehiclePurchaseDate: req.body.vehiclePurchaseDate,
              odometerKm: req.body.odometerKm,
              fuelLevel: normalizeOptionalText(req.body.fuelLevel)?.toUpperCase(),
              preferredDate: req.body.preferredDate,
              notes: normalizeOptionalText(req.body.notes)?.toUpperCase(),
              source: normalizeOptionalText(req.body.source)?.toUpperCase() ?? 'MANUAL',
              bookingNo,
              createdById: req.user?.id,
              status: 'CONFIRMED'
            },
            include: {
              customer: true,
              serviceType: true
            }
          });
          break;
        } catch (error) {
          if (isUniqueCodeError(error, 'bookingNo') && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!created) {
        throw new HttpError(500, 'Failed to generate booking number. Please retry.');
      }

      await sendSMS(tx, {
        shopId: req.body.shopId,
        customerId: created.customerId,
        phone: created.customer.phone,
        message: `Booking ${created.bookingNo} confirmed for ${dayjs(created.preferredDate).format('YYYY-MM-DD HH:mm')}`,
        triggerEvent: 'SERVICE_BOOKING_CONFIRMED',
        referenceType: 'ServiceBooking',
        referenceId: created.id
      });

      await audit(tx, {
        shopId: req.body.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'ServiceBooking',
        entityId: created.id,
        details: { bookingNo: created.bookingNo }
      });

      return created;
    });

    res.status(201).json(booking);
  })
);

servicesRouter.post(
  '/bookings/:id/generate-job-card',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(bookingToJobSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk access is limited to queues and live platform board');
    }

    const booking = await prisma.serviceBooking.findUnique({ where: { id: req.params.id }, include: { job: true } });
    if (!booking) {
      throw new HttpError(404, 'Booking not found');
    }

    assertShopAccess(req, booking.shopId);
    await getServiceShopOrThrow(booking.shopId);

    if (booking.job) {
      const existing = await prisma.serviceJob.findUnique({
        where: { id: booking.job.id },
        include: {
          customer: true,
          serviceType: true,
          assignedTo: true,
          assignedEmployee: true,
          booking: true,
          platform: { include: { assignedMechanic: true, assignedEmployee: true } }
        }
      });
      res.json(existing);
      return;
    }

    const forceMechanicId = isServiceStaffOnly(req) ? req.user?.id : undefined;

    const job = await prisma.$transaction((tx) =>
      createServiceJobInTx(
        tx,
        {
          shopId: booking.shopId,
          bookingId: booking.id,
          customerId: booking.customerId,
          serviceTypeId: booking.serviceTypeId,
          vehicleType: booking.vehicleType ?? undefined,
          vehicleMake: booking.vehicleMake ?? undefined,
          vehicleModel: booking.vehicleModel ?? undefined,
          vehicleYear: booking.vehicleYear ?? undefined,
          vehicleRegistrationNo: booking.vehicleRegistrationNo ?? undefined,
          vehicleChassisNo: booking.vehicleChassisNo ?? undefined,
          vehicleEngineNo: booking.vehicleEngineNo ?? undefined,
          vehiclePurchaseDate: booking.vehiclePurchaseDate ?? undefined,
          odometerKm: booking.odometerKm ?? undefined,
          fuelLevel: booking.fuelLevel ?? undefined,
          customerNotes: req.body.customerNotes,
          internalNotes: req.body.internalNotes
        },
        req.user?.id,
        forceMechanicId
      )
    );

    res.status(201).json(job);
  })
);

servicesRouter.get(
  '/customer-lookup',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const query = ((req.query.query as string | undefined) ?? '').trim();
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    if (query.length < 2) {
      res.json([]);
      return;
    }

    const jobs = await prisma.serviceJob.findMany({
      where: {
        shopId,
        OR: [
          { vehicleRegistrationNo: { contains: query, mode: 'insensitive' } },
          { vehicleChassisNo: { contains: query, mode: 'insensitive' } },
          { vehicleEngineNo: { contains: query, mode: 'insensitive' } },
          { customer: { fullName: { contains: query, mode: 'insensitive' } } }
        ]
      },
      include: {
        customer: true,
        serviceType: true
      },
      orderBy: { openedAt: 'desc' },
      take: 50
    });

    const seen = new Set<string>();
    const suggestions: Array<Record<string, unknown>> = [];

    for (const job of jobs) {
      const dedupeKey = [
        job.customerId,
        (job.vehicleRegistrationNo ?? '').trim().toUpperCase(),
        (job.vehicleChassisNo ?? '').trim().toUpperCase(),
        (job.vehicleEngineNo ?? '').trim().toUpperCase()
      ].join('|');

      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);

      suggestions.push({
        jobId: job.id,
        jobNo: job.jobNo,
        customerId: job.customerId,
        customerName: job.customer.fullName,
        customerPhone: job.customer.phone,
        vehicleRegistrationNo: job.vehicleRegistrationNo,
        vehicleChassisNo: job.vehicleChassisNo,
        vehicleEngineNo: job.vehicleEngineNo,
        vehicleModel: job.vehicleModel,
        vehicleMake: job.vehicleMake,
        odometerKm: job.odometerKm,
        serviceTypeId: job.serviceTypeId,
        serviceTypeName: job.serviceType?.name ?? null
      });
    }

    res.json(suggestions);
  })
);

servicesRouter.get(
  '/jobs',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    await getServiceShopOrThrow(shopId);

    const staffOnly = isServiceStaffOnly(req);

    const jobs = await prisma.serviceJob.findMany({
      where: {
        shopId,
        ...(staffOnly
          ? {
              OR: [
                { assignedToId: req.user?.id },
                { platform: { assignedMechanicId: req.user?.id } },
                {
                  status: ServiceJobStatus.OPEN,
                  assignedToId: null,
                  platformId: null
                }
              ]
            }
          : {})
      },
      include: {
        customer: true,
        serviceType: true,
        assignedTo: true,
          assignedEmployee: true,
        booking: true,
        platform: { include: { assignedMechanic: true, assignedEmployee: true } },
        previousPlatform: { include: { assignedMechanic: true, assignedEmployee: true } },
        items: { include: { part: true } },
        sale: true
      },
      orderBy: { openedAt: 'desc' }
    });

    res.json(jobs);
  })
);

servicesRouter.post(
  '/jobs',
  validateBody(jobSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const shop = await getServiceShopOrThrow(req.body.shopId);
    assertServiceJobCardCreateAccess(req, shop);

    const forceMechanicId = isServiceStaffOnly(req) ? req.user?.id : undefined;

    const job = await prisma.$transaction((tx) =>
      createServiceJobInTx(
        tx,
        {
          shopId: req.body.shopId,
          bookingId: req.body.bookingId,
          customerId: req.body.customerId,
          serviceTypeId: req.body.serviceTypeId,
          vehicleType: req.body.vehicleType,
          vehicleMake: req.body.vehicleMake,
          vehicleModel: req.body.vehicleModel,
          vehicleYear: req.body.vehicleYear,
          vehicleRegistrationNo: req.body.vehicleRegistrationNo,
          vehicleChassisNo: req.body.vehicleChassisNo,
          vehicleEngineNo: req.body.vehicleEngineNo,
          vehiclePurchaseDate: req.body.vehiclePurchaseDate,
          odometerKm: req.body.odometerKm,
          fuelLevel: req.body.fuelLevel,
          customerNotes: req.body.customerNotes,
          internalNotes: req.body.internalNotes
        },
        req.user?.id,
        forceMechanicId
      )
    );

    res.status(201).json(job);
  })
);

servicesRouter.patch(
  '/jobs/:id/assign-platform',
  validateBody(assignJobPlatformSchema),
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true
      }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }

    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    const forceMechanicId = isServiceStaffOnly(req) ? req.user?.id : undefined;

    const updated = await prisma.$transaction(async (tx) => {
      if (
        job.status === ServiceJobStatus.INSPECTION ||
        job.status === ServiceJobStatus.WAITING_BILL ||
        job.status === ServiceJobStatus.COMPLETED ||
        job.status === ServiceJobStatus.CLOSED
      ) {
        throw new HttpError(400, 'Inspection/waiting-bill/completed/closed jobs cannot be moved to a platform');
      }

      const platform = await tx.servicePlatform.findUnique({
        where: { id: req.body.platformId }
      });
      if (!platform || platform.shopId !== job.shopId) {
        throw new HttpError(404, 'Service platform not found for job shop');
      }

      if (!platform.isActive) {
        throw new HttpError(400, 'Selected platform is inactive');
      }

      if (platform.status === ServicePlatformStatus.MAINTENANCE) {
        throw new HttpError(400, 'Selected platform is under maintenance');
      }

      const occupyingJob = await findPlatformOccupyingJob(tx, platform.id, job.id);
      if (occupyingJob) {
        throw new HttpError(
          400,
          `Selected platform is already occupied by ${occupyingJob.jobNo} (${occupyingJob.customer.fullName})`
        );
      }

      if (!platform.assignedEmployeeId) {
        throw new HttpError(400, 'Selected platform is not assigned to a mechanic');
      }

      if (forceMechanicId && platform.assignedMechanicId !== forceMechanicId) {
        throw new HttpError(403, 'You can start only jobs on your assigned platforms');
      }

      if (platform.assignedMechanicId) {
        await ensureMechanic(tx, platform.assignedMechanicId, job.shopId);
      }

      const row = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          platformId: platform.id,
          previousPlatformId: platform.id,
          assignedToId: platform.assignedMechanicId,
          assignedEmployeeId: platform.assignedEmployeeId,
          status: ServiceJobStatus.IN_PROGRESS,
          platformAssignedAt: new Date()
        },
        include: {
          customer: true,
          serviceType: true,
          assignedTo: true,
          assignedEmployee: true,
          booking: true,
          platform: { include: { assignedMechanic: true, assignedEmployee: true } },
          previousPlatform: { include: { assignedMechanic: true, assignedEmployee: true } }
        }
      });

      await tx.servicePlatform.update({
        where: { id: platform.id },
        data: { status: ServicePlatformStatus.IN_USE }
      });

      if (job.platformId && job.platformId !== platform.id) {
        await refreshPlatformStatus(tx, job.platformId);
      }

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'ASSIGN_PLATFORM',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          fromPlatformId: job.platformId,
          toPlatformId: platform.id,
          assignedToId: platform.assignedMechanicId,
          assignedEmployeeId: platform.assignedEmployeeId
        }
      });

      return row;
    });

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} started on platform ${updated.platform?.platformNo ?? ''}`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/transfer-inspection',
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: { customer: { select: { id: true, phone: true } } }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    if (job.saleId) {
      throw new HttpError(400, 'This job is already billed');
    }

    if (job.status === ServiceJobStatus.INSPECTION) {
      const existing = await prisma.serviceJob.findUniqueOrThrow({ where: { id: job.id } });
      res.json(existing);
      return;
    }

    if (job.status !== ServiceJobStatus.IN_PROGRESS) {
      throw new HttpError(400, 'Only in-progress jobs can be transferred to inspection');
    }

    if (!job.platformId) {
      throw new HttpError(400, 'Only platform-assigned jobs can be transferred to inspection');
    }

    const previousPlatformId = job.platformId;

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          status: ServiceJobStatus.INSPECTION,
          inspectionAt: new Date(),
          platformId: null,
          previousPlatformId: previousPlatformId
        }
      });

      await refreshPlatformStatus(tx, previousPlatformId);

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'TRANSFER_TO_INSPECTION',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          fromPlatformId: previousPlatformId
        }
      });

      return row;
    });

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} moved to inspection`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/return-previous-platform',
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true,
        previousPlatform: true
      }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }
    assertShopAccess(req, job.shopId);
    await getServiceShopOrThrow(job.shopId);

    if (!isSystemAdminUser(req)) {
      throw new HttpError(403, 'Only System Admin can send a bike back from inspection');
    }

    if (job.saleId) {
      throw new HttpError(400, 'This job is already billed');
    }

    if (job.status !== ServiceJobStatus.INSPECTION && job.status !== ServiceJobStatus.WAITING_BILL) {
      throw new HttpError(400, 'Only inspection or waiting-bill jobs can return to the previous platform');
    }

    if (!job.previousPlatformId) {
      throw new HttpError(400, 'No previous working platform is recorded for this bike');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const previousPlatform = await tx.servicePlatform.findUnique({
        where: { id: job.previousPlatformId! }
      });

      if (!previousPlatform || previousPlatform.shopId !== job.shopId) {
        throw new HttpError(404, 'Previous platform is not available for this shop');
      }

      if (!previousPlatform.isActive) {
        throw new HttpError(400, 'Previous platform is inactive');
      }

      if (previousPlatform.status === ServicePlatformStatus.MAINTENANCE) {
        throw new HttpError(400, 'Previous platform is under maintenance');
      }

      if (!previousPlatform.assignedEmployeeId) {
        throw new HttpError(400, 'Previous platform is no longer assigned to a mechanic');
      }

      const occupyingJob = await tx.serviceJob.findFirst({
        where: {
          platformId: previousPlatform.id,
          status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS] },
          id: { not: job.id }
        },
        select: {
          jobNo: true,
          customer: { select: { fullName: true } }
        }
      });

      if (occupyingJob) {
        throw new HttpError(
          400,
          `Previous platform is already occupied by ${occupyingJob.jobNo} (${occupyingJob.customer.fullName})`
        );
      }

      if (previousPlatform.assignedMechanicId) {
        await ensureMechanic(tx, previousPlatform.assignedMechanicId, job.shopId);
      }

      const row = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          status: ServiceJobStatus.IN_PROGRESS,
          platformId: previousPlatform.id,
          assignedToId: previousPlatform.assignedMechanicId,
          assignedEmployeeId: previousPlatform.assignedEmployeeId,
          platformAssignedAt: new Date(),
          inspectionAt: null,
          inspectionDoneAt: null
        },
        include: {
          customer: true,
          serviceType: true,
          assignedTo: true,
          assignedEmployee: true,
          booking: true,
          platform: { include: { assignedMechanic: true, assignedEmployee: true } },
          previousPlatform: { include: { assignedMechanic: true, assignedEmployee: true } },
          items: { include: { part: true } },
          sale: true
        }
      });

      await tx.servicePlatform.update({
        where: { id: previousPlatform.id },
        data: { status: ServicePlatformStatus.IN_USE }
      });

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'RETURN_TO_PREVIOUS_PLATFORM',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          previousStatus: job.status,
          platformId: previousPlatform.id
        }
      });

      return row;
    });

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} returned from inspection to platform ${updated.platform?.platformNo ?? ''}`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/complete-inspection',
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: { customer: { select: { id: true, phone: true } } }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    if (job.saleId) {
      throw new HttpError(400, 'This job is already billed');
    }

    if (job.status === ServiceJobStatus.WAITING_BILL) {
      const existing = await prisma.serviceJob.findUniqueOrThrow({ where: { id: job.id } });
      res.json(existing);
      return;
    }

    if (job.status !== ServiceJobStatus.INSPECTION) {
      throw new HttpError(400, 'Only inspection jobs can be moved to waiting bill');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          status: ServiceJobStatus.WAITING_BILL,
          inspectionDoneAt: new Date()
        }
      });

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'COMPLETE_INSPECTION',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo
        }
      });

      return row;
    });

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} inspection completed and waiting for billing`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/labor',
  validateBody(laborSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk cannot add labor or service entries');
    }

    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    assertJobItemMutationAllowed(job);

    const updated = await prisma.$transaction(async (tx) => {
      const normalizedDescription = req.body.description.trim().toLowerCase();
      const existingLaborItems = await tx.serviceJobItem.findMany({
        where: {
          serviceJobId: job.id,
          itemType: 'LABOR'
        }
      });

      const existing = existingLaborItems.find((item) => item.description.trim().toLowerCase() === normalizedDescription);
      const { selectedWarranty, selectedWarrantyProvider, selectedWarrantyReason } = await resolveIssuedLineWarrantyContext(
        tx,
        job,
        req.body
      );

      if (existing) {
        const nextQty = Number(existing.quantity) + req.body.quantity;
        const mergedWarrantySelected = Boolean(existing.warrantySelected) || selectedWarranty;
        const baseUnitPrice = mergedWarrantySelected ? Number(existing.unitPrice) || req.body.unitPrice : req.body.unitPrice;
        const chargeableUnitPrice = getChargeableServicePartUnitPrice(baseUnitPrice, mergedWarrantySelected);
        const mergedWarrantyMonths = mergedWarrantySelected
          ? Math.max(Number(existing.warrantyMonths ?? 0), DEFAULT_SERVICE_WARRANTY_MONTHS)
          : 0;
        const mergedWarrantyProvider = mergedWarrantySelected
          ? selectedWarrantyProvider ?? existing.warrantyProvider ?? null
          : null;
        const mergedWarrantyReason = mergedWarrantySelected
          ? selectedWarrantyReason ?? existing.warrantyReason ?? null
          : null;

        await tx.serviceJobItem.update({
          where: { id: existing.id },
          data: {
            quantity: nextQty,
            unitPrice: chargeableUnitPrice,
            lineTotal: nextQty * chargeableUnitPrice,
            warrantySelected: mergedWarrantySelected,
            warrantyMonths: mergedWarrantyMonths,
            warrantyProvider: mergedWarrantyProvider,
            warrantyReason: mergedWarrantyReason
          }
        });
      } else {
        const chargeableUnitPrice = getChargeableServicePartUnitPrice(req.body.unitPrice, selectedWarranty);
        await tx.serviceJobItem.create({
          data: {
            serviceJobId: job.id,
            itemType: 'LABOR',
            description: normalizeUppercaseText(req.body.description),
            quantity: req.body.quantity,
            unitPrice: chargeableUnitPrice,
            lineTotal: req.body.quantity * chargeableUnitPrice,
            warrantySelected: selectedWarranty,
            warrantyMonths: selectedWarranty ? DEFAULT_SERVICE_WARRANTY_MONTHS : 0,
            warrantyProvider: selectedWarranty ? selectedWarrantyProvider : null,
            warrantyReason: selectedWarranty ? selectedWarrantyReason : null
          }
        });
      }

      return recalcJobTotals(tx, job.id);
    });
    res.status(201).json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/parts',
  validateBody(partUsageSchema),
  asyncHandler(async (req, res) => {
    if (isCroDeskUser(req)) {
      throw new HttpError(403, 'CRO desk cannot request or add parts');
    }

    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    assertJobItemMutationAllowed(job);

    const updated = await prisma.$transaction(async (tx) => {
      const directPartsFlow = shop.servicePlatformManagedByParts && hasPartsSectionApprovalPermission(req);
      const part = await tx.part.findUnique({ where: { id: req.body.partId } });
      if (!part) {
        throw new HttpError(404, 'Part not found');
      }
      if (is99999PackageCode(part.code)) {
        throw new HttpError(400, '99999 package parts cannot be issued on service bikes.');
      }

      assertPartModelCompatibility(part, {
        jobNo: job.jobNo,
        vehicleModel: job.vehicleModel
      });

      const defaultWarrantyMonths = Math.max(Number(part.warrantyMonths ?? 0), 3);
      const customUnitPrice =
        typeof req.body.unitPrice === 'number' && Number.isFinite(req.body.unitPrice)
          ? req.body.unitPrice
          : undefined;
      const { selectedWarranty, selectedWarrantyProvider, selectedWarrantyReason } = await resolveIssuedLineWarrantyContext(
        tx,
        job,
        req.body
      );

      const stock = await tx.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId: job.shopId,
            partId: req.body.partId
          }
        }
      });

      const availableQuantity = Math.max(0, Number(stock?.quantity ?? 0) - Number(stock?.reserved ?? 0));
      if (!stock || availableQuantity < req.body.quantity) {
        throw new HttpError(400, `Only ${availableQuantity} qty is available right now for this part`);
      }

      const existingRequestedPartEntry = await tx.serviceJobItem.findFirst({
        where: {
          serviceJobId: job.id,
          partId: part.id,
          itemType: 'PART',
          fulfillmentStatus: ServiceJobItemFulfillmentStatus.REQUESTED
        }
      });
      const existingGivenPartEntry = directPartsFlow
        ? await tx.serviceJobItem.findFirst({
            where: {
              serviceJobId: job.id,
              partId: part.id,
              itemType: 'PART',
              fulfillmentStatus: ServiceJobItemFulfillmentStatus.GIVEN
            }
          })
        : null;

      const existingPartEntry = directPartsFlow ? existingGivenPartEntry ?? existingRequestedPartEntry : existingRequestedPartEntry;

      if (existingPartEntry) {
        if (!req.body.allowMerge) {
          throw new HttpError(409, 'Part Already Added, Add More?');
        }

        const requestedQtyToConvert =
          directPartsFlow && existingPartEntry.fulfillmentStatus === ServiceJobItemFulfillmentStatus.REQUESTED
            ? Number(existingPartEntry.quantity)
            : 0;
        const nextQty = Number(existingPartEntry.quantity) + req.body.quantity;
        const mergedWarrantySelected = Boolean(existingPartEntry.warrantySelected) || selectedWarranty;
        const baseUnitPrice =
          customUnitPrice !== undefined ? customUnitPrice : Number(existingPartEntry.unitPrice);
        const chargeableUnitPrice = getChargeableServicePartUnitPrice(baseUnitPrice, mergedWarrantySelected);
        const mergedWarrantyMonths = mergedWarrantySelected
          ? Math.max(Number(existingPartEntry.warrantyMonths ?? 0), defaultWarrantyMonths)
          : 0;
        const mergedWarrantyProvider = mergedWarrantySelected
          ? selectedWarrantyProvider ?? existingPartEntry.warrantyProvider ?? null
          : null;
        const mergedWarrantyReason = mergedWarrantySelected
          ? selectedWarrantyReason ?? existingPartEntry.warrantyReason ?? null
          : null;
        await tx.serviceJobItem.update({
          where: { id: existingPartEntry.id },
          data: {
            quantity: nextQty,
            unitPrice: chargeableUnitPrice,
            lineTotal: nextQty * chargeableUnitPrice,
            requestedAt:
              directPartsFlow && existingPartEntry.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN
                ? existingPartEntry.requestedAt
                : existingPartEntry.requestedAt ?? new Date(),
            requestedById:
              directPartsFlow && existingPartEntry.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN
                ? existingPartEntry.requestedById
                : existingPartEntry.requestedById ?? req.user?.id,
            fulfillmentStatus: directPartsFlow
              ? ServiceJobItemFulfillmentStatus.GIVEN
              : ServiceJobItemFulfillmentStatus.REQUESTED,
            givenAt: directPartsFlow ? existingPartEntry.givenAt ?? new Date() : existingPartEntry.givenAt,
            givenById: directPartsFlow ? existingPartEntry.givenById ?? req.user?.id : existingPartEntry.givenById,
            warrantySelected: mergedWarrantySelected,
            warrantyMonths: mergedWarrantyMonths,
            warrantyProvider: mergedWarrantyProvider,
            warrantyReason: mergedWarrantyReason
          }
        });

        if (directPartsFlow) {
          const quantityToIssue = req.body.quantity + requestedQtyToConvert;
          await tx.inventoryStock.update({
            where: {
              shopId_partId: {
                shopId: job.shopId,
                partId: part.id
              }
            },
            data: {
              quantity: { decrement: quantityToIssue }
            }
          });

          await tx.inventoryTransaction.create({
            data: {
              shopId: job.shopId,
              partId: part.id,
              txnType: InventoryTxnType.SERVICE_OUT,
              quantity: quantityToIssue,
              referenceType: 'SERVICE_JOB',
              referenceId: job.id,
              notes: `Part issued directly on platform for ${job.jobNo}`,
              createdById: req.user?.id
            }
          });

          await allocateFifoCostBatches(tx, {
            shopId: job.shopId,
            partId: part.id,
            quantity: quantityToIssue,
            fallbackUnitCost: part.purchasePrice ?? 0,
            referenceType: 'SERVICE_JOB',
            referenceId: job.id,
            referenceLineId: existingPartEntry.id,
            notes: `Part issued directly on platform for ${job.jobNo}`,
            expectedStockQty: Number(stock.quantity)
          });
        }
      } else {
        const lineWarrantySelected = selectedWarranty;
        const baseUnitPrice = customUnitPrice !== undefined ? customUnitPrice : Number(part.salePrice);
        const chargeableUnitPrice = getChargeableServicePartUnitPrice(baseUnitPrice, lineWarrantySelected);
        const createdItem = await tx.serviceJobItem.create({
          data: {
            serviceJobId: job.id,
            partId: part.id,
            itemType: 'PART',
            description: part.name,
            quantity: req.body.quantity,
            unitPrice: chargeableUnitPrice,
            lineTotal: req.body.quantity * chargeableUnitPrice,
            fulfillmentStatus: directPartsFlow
              ? ServiceJobItemFulfillmentStatus.GIVEN
              : ServiceJobItemFulfillmentStatus.REQUESTED,
            requestedAt: directPartsFlow ? null : new Date(),
            requestedById: directPartsFlow ? null : req.user?.id,
            givenAt: directPartsFlow ? new Date() : null,
            givenById: directPartsFlow ? req.user?.id : null,
            warrantySelected: lineWarrantySelected,
            warrantyMonths: lineWarrantySelected ? defaultWarrantyMonths : 0,
            warrantyProvider: lineWarrantySelected ? selectedWarrantyProvider : null,
            warrantyReason: lineWarrantySelected ? selectedWarrantyReason : null
          }
        });

        if (directPartsFlow) {
          await tx.inventoryStock.update({
            where: {
              shopId_partId: {
                shopId: job.shopId,
                partId: part.id
              }
            },
            data: {
              quantity: { decrement: req.body.quantity }
            }
          });

          await tx.inventoryTransaction.create({
            data: {
              shopId: job.shopId,
              partId: part.id,
              txnType: InventoryTxnType.SERVICE_OUT,
              quantity: req.body.quantity,
              referenceType: 'SERVICE_JOB',
              referenceId: job.id,
              notes: `Part issued directly on platform for ${job.jobNo}`,
              createdById: req.user?.id
            }
          });

          await allocateFifoCostBatches(tx, {
            shopId: job.shopId,
            partId: part.id,
            quantity: req.body.quantity,
            fallbackUnitCost: part.purchasePrice ?? 0,
            referenceType: 'SERVICE_JOB',
            referenceId: job.id,
            referenceLineId: createdItem.id,
            notes: `Part issued directly on platform for ${job.jobNo}`,
            expectedStockQty: Number(stock.quantity)
          });
        }
      }

      return recalcJobTotals(tx, job.id);
    });

    res.status(201).json(updated);
  })
);

servicesRouter.patch(
  '/jobs/:jobId/items/:itemId',
  validateBody(serviceJobItemUpdateSchema),
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.jobId } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    assertJobItemMutationAllowed(job);

    const result = await prisma.$transaction(async (tx) => {
      const directPartsFlow = shop.servicePlatformManagedByParts && hasPartsSectionApprovalPermission(req);
      const item = await tx.serviceJobItem.findUnique({
        where: { id: req.params.itemId }
      });

      if (!item || item.serviceJobId !== job.id) {
        throw new HttpError(404, 'Service job item not found');
      }

      const actionReason = normalizeOptionalText(req.body.reason);

      const nextQuantity =
        req.body.quantity !== undefined ? Number(req.body.quantity) : Number(item.quantity);
      let nextUnitPrice =
        req.body.unitPrice !== undefined ? Number(req.body.unitPrice) : Number(item.unitPrice);
      const isWarrantyLine = Boolean(item.warrantySelected) && Number(item.warrantyMonths ?? 0) > 0;

      if (isWarrantyLine) {
        if (req.body.unitPrice !== undefined && Number(req.body.unitPrice) !== 0) {
          throw new HttpError(400, 'Warranty lines are always free. Unit price must remain 0.');
        }
        nextUnitPrice = 0;
      }

      // ── 5% price floor rule (service only — FIFO does NOT apply here) ──────
      if (!isWarrantyLine && req.body.unitPrice !== undefined) {
        const originalUnitPrice = Number(item.unitPrice);
        const minAllowedPrice = originalUnitPrice * 0.95;
        if (nextUnitPrice < minAllowedPrice - 0.005) {
          throw new HttpError(
            400,
            `Unit price cannot be reduced by more than 5%. Minimum allowed: ${minAllowedPrice.toFixed(2)} (original: ${originalUnitPrice.toFixed(2)})`
          );
        }
      }

      if (item.itemType === 'PART') {
        if (item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.RETURN_PENDING) {
          throw new HttpError(400, 'This part line is waiting for Parts section return verification');
        }

        if (req.body.description !== undefined) {
          throw new HttpError(400, 'Part description is controlled by selected part');
        }

        if (!Number.isInteger(nextQuantity)) {
          throw new HttpError(400, 'Part quantity must be a whole number');
        }

        if (item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN) {
          // Only Parts section users (Inventory Staff / Shop Manager / Admin) can edit given parts
          if (!hasPartsSectionApprovalPermission(req)) {
            throw new HttpError(403, 'Only Parts section staff (Inventory Staff or higher) can edit a part that has already been given to a technician');
          }
          if (!actionReason) {
            throw new HttpError(400, 'Reason is required for editing an issued part');
          }
        }
      }

      if (item.itemType === 'LABOR' && req.body.description !== undefined) {
        const trimmed = req.body.description.trim();
        if (!trimmed) {
          throw new HttpError(400, 'Labor description is required');
        }
      }

      if (item.itemType === 'PART' && item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN) {
        if (!item.partId) {
          throw new HttpError(400, 'Cannot adjust stock for part entry without a linked part');
        }

        const previousQty = Number(item.quantity);
        const deltaQty = nextQuantity - previousQty;
        if (deltaQty !== 0) {
          const stock = await tx.inventoryStock.findUnique({
            where: {
              shopId_partId: {
                shopId: job.shopId,
                partId: item.partId
              }
            }
          });

          if (!stock) {
            throw new HttpError(400, 'Part stock record not found for this shop');
          }

          if (deltaQty > 0) {
            const availableQuantity = Math.max(0, Number(stock.quantity) - Number(stock.reserved ?? 0));
            if (availableQuantity < deltaQty) {
              throw new HttpError(400, `Only ${availableQuantity} qty is available right now for this part`);
            }

            await tx.inventoryStock.update({
              where: {
                shopId_partId: {
                  shopId: job.shopId,
                  partId: item.partId
                }
              },
              data: {
                quantity: { decrement: deltaQty }
              }
            });

            await tx.inventoryTransaction.create({
              data: {
                shopId: job.shopId,
                partId: item.partId,
                txnType: InventoryTxnType.SERVICE_OUT,
                quantity: deltaQty,
                referenceType: 'SERVICE_JOB',
                referenceId: job.id,
                notes: `Part qty increased for ${job.jobNo}`,
                createdById: req.user?.id
              }
            });

            const partForCost = await tx.part.findUnique({
              where: { id: item.partId },
              select: { purchasePrice: true }
            });

            await allocateFifoCostBatches(tx, {
              shopId: job.shopId,
              partId: item.partId,
              quantity: deltaQty,
              fallbackUnitCost: partForCost?.purchasePrice ?? 0,
              referenceType: 'SERVICE_JOB',
              referenceId: job.id,
              referenceLineId: item.id,
              notes: `Part qty increased for ${job.jobNo}`,
              expectedStockQty: Number(stock.quantity)
            });
          } else {
            await tx.inventoryStock.update({
              where: {
                shopId_partId: {
                  shopId: job.shopId,
                  partId: item.partId
                }
              },
              data: {
                quantity: { increment: Math.abs(deltaQty) }
              }
            });

            await tx.inventoryTransaction.create({
              data: {
                shopId: job.shopId,
                partId: item.partId,
                txnType: InventoryTxnType.RETURN_IN,
                quantity: Math.abs(deltaQty),
                referenceType: 'SERVICE_JOB',
                referenceId: job.id,
                notes: `Part qty reduced for ${job.jobNo}`,
                createdById: req.user?.id
              }
            });

            const partForCost = await tx.part.findUnique({
              where: { id: item.partId },
              select: { purchasePrice: true }
            });

            await materializeReferenceAllocationsAsIncomingBatches(tx, {
              sourceShopId: job.shopId,
              sourcePartId: item.partId,
              targetShopId: job.shopId,
              targetPartId: item.partId,
              quantity: Math.abs(deltaQty),
              referenceType: 'SERVICE_JOB',
              referenceId: job.id,
              referenceLineId: item.id,
              fallbackUnitCost: partForCost?.purchasePrice ?? 0
            });
          }
        }
      }

      const updatedItem = await tx.serviceJobItem.update({
        where: { id: item.id },
        data: {
          description:
            item.itemType === 'LABOR' && req.body.description !== undefined
              ? req.body.description.trim()
              : item.description,
          quantity: nextQuantity,
          unitPrice: nextUnitPrice,
          lineTotal: nextQuantity * nextUnitPrice
        },
        include: {
          part: true
        }
      });

      const updatedJob = await recalcJobTotals(tx, job.id);

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'UPDATE',
        entity: 'ServiceJobItem',
        entityId: item.id,
        details: {
          jobNo: job.jobNo,
          itemType: item.itemType,
          from: {
            description: item.description,
            quantity: Number(item.quantity),
            unitPrice: Number(item.unitPrice),
            reason: actionReason
          },
          to: {
            description: updatedItem.description,
            quantity: Number(updatedItem.quantity),
            unitPrice: Number(updatedItem.unitPrice),
            reason: actionReason
          }
        }
      });

      return { item: updatedItem, job: updatedJob };
    });

    res.json(result);
  })
);

servicesRouter.delete(
  '/jobs/:jobId/items/:itemId',
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.jobId } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    assertJobItemMutationAllowed(job);
    const deleteReason = normalizeOptionalText((req.body as { reason?: string } | undefined)?.reason);
    const partsApprovalConfirmed =
      (req.body as { partsApprovalConfirmed?: boolean } | undefined)?.partsApprovalConfirmed === true;

    const result = await prisma.$transaction(async (tx) => {
      const directPartsFlow = shop.servicePlatformManagedByParts && hasPartsSectionApprovalPermission(req);
      const item = await tx.serviceJobItem.findUnique({
        where: { id: req.params.itemId }
      });

      if (!item || item.serviceJobId !== job.id) {
        throw new HttpError(404, 'Service job item not found');
      }

      if (item.itemType === 'PART') {
        if (item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.RETURN_PENDING) {
          throw new HttpError(400, 'This part line is already waiting for Parts section return verification');
        }

        if (item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.REQUESTED) {
          await tx.serviceJobItem.delete({
            where: { id: item.id }
          });
        } else {
          if (!deleteReason) {
            throw new HttpError(
              400,
              directPartsFlow
                ? 'Reason is required before restoring a given part back to stock'
                : 'Reason is required for sending part return to Parts section'
            );
          }

          if (directPartsFlow) {
            if (!item.partId) {
              throw new HttpError(400, 'Cannot restore stock for part entry without a linked part');
            }

            const partForCost = await tx.part.findUnique({
              where: { id: item.partId },
              select: { purchasePrice: true }
            });

            await tx.inventoryStock.update({
              where: {
                shopId_partId: {
                  shopId: job.shopId,
                  partId: item.partId
                }
              },
              data: {
                quantity: { increment: Number(item.quantity) }
              }
            });

            await tx.inventoryTransaction.create({
              data: {
                shopId: job.shopId,
                partId: item.partId,
                txnType: InventoryTxnType.RETURN_IN,
                quantity: Number(item.quantity),
                referenceType: 'SERVICE_JOB',
                referenceId: job.id,
                notes: `Part restored directly from platform for ${job.jobNo}`,
                createdById: req.user?.id
              }
            });

            await materializeReferenceAllocationsAsIncomingBatches(tx, {
              sourceShopId: job.shopId,
              sourcePartId: item.partId,
              targetShopId: job.shopId,
              targetPartId: item.partId,
              quantity: Number(item.quantity),
              referenceType: 'SERVICE_JOB',
              referenceId: job.id,
              referenceLineId: item.id,
              fallbackUnitCost: partForCost?.purchasePrice ?? 0
            });

            await tx.serviceJobItem.delete({
              where: { id: item.id }
            });
          } else {
            await tx.serviceJobItem.update({
              where: { id: item.id },
              data: {
                fulfillmentStatus: ServiceJobItemFulfillmentStatus.RETURN_PENDING,
                returnPendingAt: new Date(),
                partsDeskNotes: deleteReason
              }
            });
          }
        }
      } else {
        await tx.serviceJobItem.delete({
          where: { id: item.id }
        });
      }

      const updatedJob = await recalcJobTotals(tx, job.id);

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'DELETE',
        entity: 'ServiceJobItem',
        entityId: item.id,
        details: {
          jobNo: job.jobNo,
          itemType: item.itemType,
          description: item.description,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          reason: deleteReason,
          partsApprovalConfirmed,
          fulfillmentStatus: item.fulfillmentStatus
        }
      });

      return {
        deletedItemId:
          item.itemType === 'LABOR' ||
          item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.REQUESTED ||
          (directPartsFlow && item.itemType === 'PART' && item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN)
            ? item.id
            : null,
        movedToReturnPending:
          !directPartsFlow && item.itemType === 'PART' && item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN,
        job: updatedJob
      };
    });

    res.json(result);
  })
);

servicesRouter.post(
  '/jobs/:jobId/items/:itemId/give',
  asyncHandler(async (req, res) => {
    assertPartsDeskAccess(req);

    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.jobId } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    await assertAttendanceReadyForPartsDesk(shop);
    assertPartsDeskFulfillmentAllowed(job);

    const result = await prisma.$transaction(async (tx) => {
      const item = await tx.serviceJobItem.findUnique({
        where: { id: req.params.itemId },
        include: { part: true }
      });

      if (!item || item.serviceJobId !== job.id) {
        throw new HttpError(404, 'Service job item not found');
      }

      if (item.itemType !== 'PART') {
        throw new HttpError(400, 'Only part requests can be given from Parts Desk');
      }

      if (item.fulfillmentStatus !== ServiceJobItemFulfillmentStatus.REQUESTED) {
        throw new HttpError(400, 'This part line is not waiting to be given');
      }

      if (!item.partId) {
        throw new HttpError(400, 'Part request is missing its linked inventory item');
      }

      const quantityToGive = Number(item.quantity);
      if (!Number.isInteger(quantityToGive)) {
        throw new HttpError(400, 'Part quantity must be a whole number');
      }

      const stock = await tx.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId: job.shopId,
            partId: item.partId
          }
        }
      });

      const availableQuantity = Math.max(0, Number(stock?.quantity ?? 0) - Number(stock?.reserved ?? 0));
      if (!stock || availableQuantity < quantityToGive) {
        throw new HttpError(400, `Only ${availableQuantity} qty is available right now for this part`);
      }

      await tx.inventoryStock.update({
        where: {
          shopId_partId: {
            shopId: job.shopId,
            partId: item.partId
          }
        },
        data: {
          quantity: { decrement: quantityToGive }
        }
      });

      await tx.inventoryTransaction.create({
        data: {
          shopId: job.shopId,
          partId: item.partId,
          txnType: InventoryTxnType.SERVICE_OUT,
          quantity: quantityToGive,
          referenceType: 'SERVICE_JOB',
          referenceId: job.id,
          notes: `Part given from Parts Desk for ${job.jobNo}`,
          createdById: req.user?.id
        }
      });

      await allocateFifoCostBatches(tx, {
        shopId: job.shopId,
        partId: item.partId,
        quantity: quantityToGive,
        fallbackUnitCost: item.part?.purchasePrice ?? 0,
        referenceType: 'SERVICE_JOB',
        referenceId: job.id,
        referenceLineId: item.id,
        notes: `Part given from Parts Desk for ${job.jobNo}`,
        expectedStockQty: Number(stock.quantity)
      });

      await tx.serviceJobItem.update({
        where: { id: item.id },
        data: {
          fulfillmentStatus: ServiceJobItemFulfillmentStatus.GIVEN,
          givenAt: new Date(),
          givenById: req.user?.id
        }
      });

      const updatedJob = await recalcJobTotals(tx, job.id);

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'PARTS_GIVE',
        entity: 'ServiceJobItem',
        entityId: item.id,
        details: {
          jobNo: job.jobNo,
          partCode: item.part?.code,
          quantity: quantityToGive
        }
      });

      return updatedJob;
    });

    res.json(result);
  })
);

servicesRouter.post(
  '/jobs/:jobId/items/:itemId/confirm-return',
  asyncHandler(async (req, res) => {
    assertPartsDeskAccess(req);

    const job = await prisma.serviceJob.findUniqueOrThrow({ where: { id: req.params.jobId } });
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    await assertAttendanceReadyForPartsDesk(shop);
    assertPartsDeskFulfillmentAllowed(job);

    const result = await prisma.$transaction(async (tx) => {
      const item = await tx.serviceJobItem.findUnique({
        where: { id: req.params.itemId }
      });

      if (!item || item.serviceJobId !== job.id) {
        throw new HttpError(404, 'Service job item not found');
      }

      if (item.itemType !== 'PART') {
        throw new HttpError(400, 'Only part returns can be confirmed from Parts Desk');
      }

      if (item.fulfillmentStatus !== ServiceJobItemFulfillmentStatus.RETURN_PENDING) {
        throw new HttpError(400, 'This part line is not waiting for return verification');
      }

      if (!item.partId) {
        throw new HttpError(400, 'Cannot restore stock for part entry without a linked part');
      }

      const partForCost = await tx.part.findUnique({
        where: { id: item.partId },
        select: { purchasePrice: true }
      });

      const quantityToRestore = Number(item.quantity);
      if (!Number.isInteger(quantityToRestore)) {
        throw new HttpError(400, 'Part quantity must be a whole number');
      }

      await tx.inventoryStock.upsert({
        where: {
          shopId_partId: {
            shopId: job.shopId,
            partId: item.partId
          }
        },
        update: {
          quantity: { increment: quantityToRestore }
        },
        create: {
          shopId: job.shopId,
          partId: item.partId,
          quantity: quantityToRestore
        }
      });

      await tx.inventoryTransaction.create({
        data: {
          shopId: job.shopId,
          partId: item.partId,
          txnType: InventoryTxnType.RETURN_IN,
          quantity: quantityToRestore,
          referenceType: 'SERVICE_JOB',
          referenceId: job.id,
          notes: `Part return verified by Parts Desk for ${job.jobNo}`,
          createdById: req.user?.id
        }
      });

      await materializeReferenceAllocationsAsIncomingBatches(tx, {
        sourceShopId: job.shopId,
        sourcePartId: item.partId,
        targetShopId: job.shopId,
        targetPartId: item.partId,
        quantity: quantityToRestore,
        referenceType: 'SERVICE_JOB',
        referenceId: job.id,
        referenceLineId: item.id,
        fallbackUnitCost: partForCost?.purchasePrice ?? 0
      });

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'PARTS_RETURN_CONFIRMED',
        entity: 'ServiceJobItem',
        entityId: item.id,
        details: {
          jobNo: job.jobNo,
          quantity: quantityToRestore,
          notes: item.partsDeskNotes ?? null
        }
      });

      await tx.serviceJobItem.delete({
        where: { id: item.id }
      });

      return recalcJobTotals(tx, job.id);
    });

    res.json(result);
  })
);

servicesRouter.patch(
  '/jobs/:id/status',
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: { customer: { select: { id: true, phone: true } } }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }
    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertServicePlatformWorkflowAccess(req, shop);
    await assertAttendanceReadyForServicePlatform(shop);

    if (isServiceStaffOnly(req) && job.assignedToId !== req.user?.id) {
      throw new HttpError(403, 'You can update only your assigned jobs');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const nextStatus = req.body.status as ServiceJobStatus;
      const previousPlatformId = job.platformId;
      const allowedTransitions = ALLOWED_GENERIC_STATUS_TRANSITIONS[job.status] ?? [];

      if (nextStatus === job.status) {
        throw new HttpError(400, `Job is already ${job.status}`);
      }

      if (!allowedTransitions.includes(nextStatus)) {
        throw new HttpError(
          400,
          `Status change from ${job.status} to ${nextStatus} is not allowed here. Use the dedicated workflow action instead.`
        );
      }

      if (req.body.status === ServiceJobStatus.IN_PROGRESS && !job.platformId) {
        throw new HttpError(400, 'Assign a platform before moving job to IN_PROGRESS');
      }

      if (nextStatus === ServiceJobStatus.INSPECTION) {
        if (job.status !== ServiceJobStatus.IN_PROGRESS) {
          throw new HttpError(400, 'Only in-progress jobs can be moved to inspection');
        }
        if (!job.platformId) {
          throw new HttpError(400, 'Only platform-assigned jobs can be moved to inspection');
        }
      }

      if (nextStatus === ServiceJobStatus.WAITING_BILL) {
        if (job.status !== ServiceJobStatus.INSPECTION) {
          throw new HttpError(400, 'Only inspection jobs can be moved to waiting bill');
        }
        if (job.saleId) {
          throw new HttpError(400, 'This job is already billed');
        }
      }

      if (nextStatus === ServiceJobStatus.COMPLETED && !job.saleId) {
        throw new HttpError(400, 'Generate bill after inspection done (waiting bill) before completing job');
      }

      const data: Record<string, unknown> = { status: nextStatus };
      if (nextStatus === ServiceJobStatus.INSPECTION) {
        data.inspectionAt = new Date();
        data.platformId = null;
        data.previousPlatformId = previousPlatformId;
      }
      if (nextStatus === ServiceJobStatus.WAITING_BILL) {
        data.inspectionDoneAt = new Date();
      }
      if (req.body.status === ServiceJobStatus.COMPLETED) {
        data.completedAt = new Date();
      }
      if (req.body.status === ServiceJobStatus.CLOSED) {
        data.closedAt = new Date();
      }
      if (req.body.status === ServiceJobStatus.IN_PROGRESS && job.platformId) {
        data.platformAssignedAt = new Date();
        await tx.servicePlatform.update({
          where: { id: job.platformId },
          data: { status: ServicePlatformStatus.IN_USE }
        });
      }

      const row = await tx.serviceJob.update({ where: { id: job.id }, data });

      if (nextStatus === ServiceJobStatus.INSPECTION && previousPlatformId) {
        await refreshPlatformStatus(tx, previousPlatformId);
      }

      if ((req.body.status === ServiceJobStatus.COMPLETED || req.body.status === ServiceJobStatus.CLOSED) && row.platformId) {
        await refreshPlatformStatus(tx, row.platformId);
      }

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'STATUS_CHANGE',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          fromStatus: job.status,
          toStatus: nextStatus
        }
      });

      return row;
    });

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} status changed to ${updated.status}`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.json(updated);
  })
);

servicesRouter.post(
  '/jobs/:id/generate-nill-invoice',
  validateBody(nillInvoiceSchema),
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: {
        items: true,
        customer: true
      }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }

    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertCanFinalizeServiceBilling(req, shop);
    await assertAttendanceReadyForServiceBilling(shop);

    if (job.saleId) {
      const existing = await prisma.sale.findUnique({ where: { id: job.saleId }, include: { items: true } });
      res.json(existing);
      return;
    }

    if (job.status !== ServiceJobStatus.WAITING_BILL) {
      throw new HttpError(400, 'Move job to WAITING_BILL before generating Nill bill');
    }

    const issuedLineCount = job.items.filter((item) => Number(item.quantity) > 0).length;
    if (issuedLineCount > 0) {
      throw new HttpError(400, `Issued part/service lines exist for ${job.jobNo}. Use Save Bill & Print instead.`);
    }

    const reason = req.body.reason?.trim() || undefined;

    const createdSale = await prisma.$transaction(async (tx) => {
      await assertFinancialPeriodOpen(tx, {
        shopId: job.shopId,
        actionDate: new Date(),
        actionLabel: 'service billing'
      });
      await assertFinancialPeriodOpen(tx, {
        shopId: job.shopId,
        actionDate: job.openedAt,
        actionLabel: 'changes to recorded service jobs'
      });

      const platformSnapshot = await resolveServiceSalePlatformSnapshot(tx, job);
      const createdSale = await createSaleFlow(
        tx,
        {
          shopId: job.shopId,
          customerId: job.customerId,
          serviceJobId: job.id,
          servicePlatformId: platformSnapshot.servicePlatformId,
          servicePlatformNoSnapshot: platformSnapshot.servicePlatformNoSnapshot,
          servicePlatformNameSnapshot: platformSnapshot.servicePlatformNameSnapshot,
          invoiceType: 'SERVICE' as const,
          notes: reason ? `Nill billing for ${job.jobNo}. Reason: ${reason}` : `Nill billing for ${job.jobNo}`,
          items: [
            {
              description: `NILL - Inspection completed, no billable work done (${job.jobNo})`,
              quantity: 1,
              unitPrice: 0,
              discount: 0
            }
          ]
        },
        req.user?.id,
        { skipInventoryImpact: true, userRoles: req.user?.roles }
      );

      const updatedJob = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          saleId: createdSale.id,
          status: ServiceJobStatus.COMPLETED,
          completedAt: new Date()
        }
      });

      if (updatedJob.platformId) {
        await refreshPlatformStatus(tx, updatedJob.platformId);
      }

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'GENERATE_NILL_INVOICE',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          saleId: createdSale.id,
          invoiceNo: createdSale.invoiceNo,
          confirmNoWorkDone: true,
          reason: reason ?? null
        }
      });

      return createdSale;
    });

    const sale = {
      ...createdSale,
      ...(await syncSaleToFbrPos(prisma, createdSale.id))
    };

    await sendSMS(prisma, {
      shopId: job.shopId,
      customerId: job.customerId,
      phone: job.customer.phone,
      message: `Service job ${job.jobNo} closed with Nill bill`,
      triggerEvent: 'SERVICE_STATUS_UPDATED',
      referenceType: 'ServiceJob',
      referenceId: job.id
    });

    res.status(201).json(sale);
  })
);

servicesRouter.post(
  '/jobs/:id/generate-invoice',
  validateBody(serviceGenerateInvoiceSchema),
  asyncHandler(async (req, res) => {
    const { paymentMethod, campaignId } = req.body as z.infer<typeof serviceGenerateInvoiceSchema>;
    const job = await prisma.serviceJob.findUnique({
      where: { id: req.params.id },
      include: { items: true }
    });
    if (!job) {
      throw new HttpError(404, 'Service job not found');
    }

    assertShopAccess(req, job.shopId);
    const shop = await getServiceShopOrThrow(job.shopId);
    assertCanFinalizeServiceBilling(req, shop);
    await assertAttendanceReadyForServiceBilling(shop);

    if (job.saleId) {
      const existing = await prisma.sale.findUnique({ where: { id: job.saleId }, include: { items: true } });
      res.json(existing);
      return;
    }

    if (job.status !== ServiceJobStatus.WAITING_BILL) {
      throw new HttpError(400, 'Complete inspection and move to waiting bill before saving bill');
    }

    // Validate campaign if provided
    let resolvedCampaign: {
      id: string;
      name: string;
      discountType: CampaignDiscountType;
      discountValue: number;
      maxCapAmount: number | null;
      serviceTypeId: string | null;
    } | null = null;

    if (campaignId) {
      const campaign = await prisma.serviceCampaign.findUnique({ where: { id: campaignId } });
      if (!campaign || campaign.shopId !== job.shopId) {
        throw new HttpError(404, 'Selected campaign not found in this shop.');
      }
      if (campaign.status !== 'ACTIVE') {
        throw new HttpError(409, `Campaign "${campaign.name}" is not active (status: ${campaign.status}).`);
      }
      const now = new Date();
      if (campaign.startsAt && campaign.startsAt > now) {
        throw new HttpError(409, `Campaign "${campaign.name}" has not started yet.`);
      }
      if (campaign.endsAt && campaign.endsAt < now) {
        throw new HttpError(409, `Campaign "${campaign.name}" has already ended.`);
      }
      resolvedCampaign = {
        id: campaign.id,
        name: campaign.name,
        discountType: campaign.discountType,
        discountValue: Number(campaign.discountValue),
        maxCapAmount: campaign.maxCapAmount !== null ? Number(campaign.maxCapAmount) : null,
        serviceTypeId: campaign.serviceTypeId
      };
    }

    const createdSale = await prisma.$transaction(async (tx) => {
      await assertFinancialPeriodOpen(tx, {
        shopId: job.shopId,
        actionDate: new Date(),
        actionLabel: 'service billing'
      });
      await assertFinancialPeriodOpen(tx, {
        shopId: job.shopId,
        actionDate: job.openedAt,
        actionLabel: 'changes to recorded service jobs'
      });

      await tx.serviceJobItem.updateMany({
        where: {
          serviceJobId: job.id,
          warrantySelected: true,
          warrantyMonths: { gt: 0 }
        },
        data: {
          unitPrice: 0,
          lineTotal: 0
        }
      });

      await recalcJobTotals(tx, job.id);

      const billingJob = await tx.serviceJob.findUnique({
        where: { id: job.id },
        include: { items: true }
      });

      if (!billingJob) {
        throw new HttpError(404, 'Service job not found');
      }

      const platformSnapshot = await resolveServiceSalePlatformSnapshot(tx, job);

      const unresolvedPartItems = billingJob.items.filter(
        (item) =>
          item.itemType === 'PART' &&
          Number(item.quantity) > 0 &&
          item.fulfillmentStatus !== ServiceJobItemFulfillmentStatus.GIVEN
      );

      if (unresolvedPartItems.length > 0) {
        throw new HttpError(400, 'Resolve requested or return-pending parts in Parts Desk before Save Bill & Print');
      }

      const invoiceItems = billingJob.items
        .filter(
          (item) =>
            Number(item.quantity) > 0 &&
            (item.itemType !== 'PART' || item.fulfillmentStatus === ServiceJobItemFulfillmentStatus.GIVEN)
        )
        .map((item) => {
          const isWarrantyLine = Boolean(item.warrantySelected) && Number(item.warrantyMonths ?? 0) > 0;
          const effectiveUnitPrice = isWarrantyLine ? 0 : Number(item.unitPrice);
          const lineSubTotal = Number(item.quantity) * effectiveUnitPrice;

          // Apply campaign discount per line
          let lineDiscount = 0;
          if (resolvedCampaign && effectiveUnitPrice > 0) {
            const pct = resolvedCampaign.discountValue / 100;
            const isLaborItem = item.itemType === 'LABOR';
            const isPartItem = item.itemType === 'PART';

            if (resolvedCampaign.discountType === CampaignDiscountType.FLAT_PERCENT) {
              lineDiscount = Math.round(lineSubTotal * pct * 100) / 100;
            } else if (resolvedCampaign.discountType === CampaignDiscountType.LABOUR_PERCENT && isLaborItem) {
              lineDiscount = Math.round(lineSubTotal * pct * 100) / 100;
            } else if (resolvedCampaign.discountType === CampaignDiscountType.PARTS_PERCENT && isPartItem) {
              lineDiscount = Math.round(lineSubTotal * pct * 100) / 100;
            } else if (resolvedCampaign.discountType === CampaignDiscountType.FREE_SERVICE && isLaborItem) {
              // FREE_SERVICE: 100% off all labour (ignores discountValue)
              lineDiscount = lineSubTotal;
            }
          }

          return {
            partId: item.partId ?? undefined,
            description: item.description,
            quantity: Number(item.quantity),
            unitPrice: effectiveUnitPrice,
            discount: lineDiscount,
            warrantyMonths: item.warrantySelected ? Number(item.warrantyMonths ?? 0) : 0,
            warrantyProvider: item.warrantySelected ? item.warrantyProvider ?? undefined : undefined
          };
        });

      if (invoiceItems.length < 1) {
        throw new HttpError(
          400,
          `${job.jobNo} has no issued part/service lines. Add at least one line before Save Bill & Print.`
        );
      }

      // Apply maxCapAmount: total campaign discount must never exceed the cap
      if (resolvedCampaign?.maxCapAmount != null && resolvedCampaign.maxCapAmount > 0) {
        const cap = resolvedCampaign.maxCapAmount;
        const totalDiscount = invoiceItems.reduce((sum, item) => sum + item.discount, 0);
        if (totalDiscount > cap) {
          // Scale each line discount down proportionally
          const scale = cap / totalDiscount;
          for (const item of invoiceItems) {
            item.discount = Math.floor(item.discount * scale * 100) / 100;
          }
          // After floor-rounding, total may be slightly below cap — that's correct (never over)
          // But verify and absorb any remaining headroom into the largest-discount item (up to cap, never over)
          const scaledTotal = invoiceItems.reduce((sum, item) => sum + item.discount, 0);
          const remaining = Math.round((cap - scaledTotal) * 100) / 100;
          if (remaining > 0) {
            const largest = invoiceItems.reduce((max, item) => (item.discount > max.discount ? item : max), invoiceItems[0]);
            largest.discount = Math.round((largest.discount + remaining) * 100) / 100;
          }
        }
      }

      const invoiceGrandTotal = invoiceItems.reduce(
        (sum, item) => sum + item.quantity * item.unitPrice - item.discount,
        0
      );

      if (invoiceGrandTotal > 0 && !paymentMethod) {
        throw new HttpError(400, 'Select Cash, Card, or Online Transfer before saving the bill');
      }

      const createdSale = await createSaleFlow(
        tx,
        {
          shopId: job.shopId,
          customerId: job.customerId,
          serviceJobId: job.id,
          servicePlatformId: platformSnapshot.servicePlatformId,
          servicePlatformNoSnapshot: platformSnapshot.servicePlatformNoSnapshot,
          servicePlatformNameSnapshot: platformSnapshot.servicePlatformNameSnapshot,
          invoiceType: 'SERVICE' as const,
          paymentMethod,
          campaignId: resolvedCampaign?.id,
          campaignNameSnapshot: resolvedCampaign?.name,
          notes: `Service billing for ${job.jobNo}`,
          items: invoiceItems
        },
        req.user?.id,
        { skipInventoryImpact: true, userRoles: req.user?.roles }
      );

      const updatedJob = await tx.serviceJob.update({
        where: { id: job.id },
        data: {
          saleId: createdSale.id,
          status: ServiceJobStatus.COMPLETED,
          completedAt: new Date()
        }
      });

      if (updatedJob.platformId) {
        await refreshPlatformStatus(tx, updatedJob.platformId);
      }

      await audit(tx, {
        shopId: job.shopId,
        userId: req.user?.id,
        action: 'GENERATE_INVOICE',
        entity: 'ServiceJob',
        entityId: job.id,
        details: {
          jobNo: job.jobNo,
          saleId: createdSale.id,
          invoiceNo: createdSale.invoiceNo
        }
      });

      return createdSale;
    });

    const sale = {
      ...createdSale,
      ...(await syncSaleToFbrPos(prisma, createdSale.id))
    };

    res.status(201).json(sale);
  })
);

servicesRouter.get(
  '/jobs/:id/print',
  asyncHandler(async (req, res) => {
    const job = await prisma.serviceJob.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        customer: true,
        shop: true,
        items: true,
        assignedTo: true,
          assignedEmployee: true,
        platform: true
      }
    });
    assertShopAccess(req, job.shopId);
    await getServiceShopOrThrow(job.shopId);
    const rows = job.items.map((item, index) => [
      String(index + 1),
      item.itemType,
      item.description,
      Number(item.quantity).toFixed(2),
      formatMoney(item.lineTotal)
    ]);
    const trackingCode = buildTrackingCode(job.shop.code, 'SERVICE-JOB', job.jobNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: job.shopId,
      sourceType: 'SERVICE_JOB',
      sourceId: job.id,
      documentRef: job.jobNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        jobNo: job.jobNo,
        regNumber: job.vehicleRegistrationNo ?? null,
        customerName: job.customer.fullName,
        amount: Number(job.grandTotal ?? 0)
      }
    });

    const html = await renderThermalReceiptPage({
      title: 'SERVICE JOB CARD',
      brand: buildBrandProfile(job.shop),
      metaLines: [
        `Job Card: ${job.jobNo}`,
        `Date: ${dayjs().format('DD-MMM-YYYY hh:mm A')}`,
        `Customer: ${job.customer.fullName}`,
        `Platform: ${job.platform ? `${job.platform.platformNo} - ${job.platform.name}` : 'Not Assigned'}`,
        `Mechanic: ${job.assignedEmployee?.fullName ?? job.assignedTo?.fullName ?? 'Unassigned'}`,
        `Vehicle: ${[job.vehicleType, job.vehicleMake, job.vehicleModel].filter(Boolean).join(' ') || 'N/A'}`,
        `Reg #: ${job.vehicleRegistrationNo ?? 'N/A'}`,
        `Chassis #: ${job.vehicleChassisNo ?? 'N/A'}`,
        `Engine #: ${job.vehicleEngineNo ?? 'N/A'}`,
        `Odometer (KM): ${job.odometerKm ?? 'N/A'}`
      ],
      sections: [
        {
          title: 'JOB DETAIL',
          columns: [
            { label: '#' },
            { label: 'TYPE' },
            { label: 'DESCRIPTION' },
            { label: 'QTY', align: 'right' },
            { label: 'AMOUNT', align: 'right' }
          ],
          rows
        }
      ],
      summaryLines: [
        { label: 'Labor Total', value: formatMoney(job.laborTotal) },
        { label: 'Parts Total', value: formatMoney(job.partsTotal) },
        { label: 'Grand Total', value: formatMoney(job.grandTotal), emphasize: true }
      ],
      qrValue,
      qrCaption: job.shop.qrCaption?.trim() || 'Scan to Verify',
      trackingCode
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);
