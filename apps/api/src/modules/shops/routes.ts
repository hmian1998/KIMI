import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeOptionalEmail, normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (value) => {
      if (typeof value !== 'string') {
        return value;
      }
      const normalized = value.trim();
      return normalized.length ? normalized : undefined;
    },
    z.string().max(max).optional()
  );

const optionalEmailString = z.preprocess(
  (value) => {
    if (typeof value !== 'string') {
      return value;
    }
    const normalized = value.trim();
    return normalized.length ? normalized : undefined;
  },
  z.string().email().optional()
);

const optionalDataUrlString = z.preprocess(
  (value) => {
    if (typeof value !== 'string') {
      return value;
    }
    const normalized = value.trim();
    return normalized.length ? normalized : undefined;
  },
  z.string().max(2_000_000).optional()
);

const shopSchema = z.object({
  code: z.string().trim().min(2),
  name: z.string().trim().min(2),
  address: optionalTrimmedString(240),
  phone: optionalTrimmedString(80),
  email: optionalEmailString,
  receiptHeaderTitle: optionalTrimmedString(120),
  receiptHeaderSubtitle: optionalTrimmedString(160),
  printLogoDataUrl: optionalDataUrlString,
  receiptFooterLine1: optionalTrimmedString(120),
  receiptFooterLine2: optionalTrimmedString(120),
  receiptFooterLine3: optionalTrimmedString(120),
  qrCaption: optionalTrimmedString(60),
  bankName: optionalTrimmedString(120),
  bankAccountName: optionalTrimmedString(120),
  bankAccountNumber: optionalTrimmedString(120),
  supportsWholesalePricing: z.boolean().optional().default(false),
  supportsPurchasing: z.boolean().optional().default(true),
  supportsSales: z.boolean().optional().default(true),
  supportsServices: z.boolean().optional().default(true),
  supportsShowroom: z.boolean().optional().default(false),
  supportsInterShopTransfers: z.boolean().optional().default(true),
  servicePlatformManagedByParts: z.boolean().optional().default(false),
  maxPlatforms: z.coerce.number().int().min(0).max(200).optional().default(24),
  operatingOpenHour: z.coerce.number().int().min(0).max(23).optional().default(9),
  operatingOpenMinute: z.coerce.number().int().min(0).max(59).optional().default(0),
  operatingCloseHour: z.coerce.number().int().min(0).max(23).optional().default(21),
  operatingCloseMinute: z.coerce.number().int().min(0).max(59).optional().default(0),
  attendanceCutoffHour: z.coerce.number().int().min(0).max(23).optional().default(10),
  attendanceCutoffMinute: z.coerce.number().int().min(0).max(59).optional().default(0),
  lateAttendanceWindowMinutes: z.coerce.number().int().min(5).max(240).optional().default(30),
  overtimeLimitMinutes: z.coerce.number().int().min(30).max(1440).optional().default(120),
  monthlySalesTarget: z.coerce.number().min(0).optional().default(0),
  monthlyPurchaseTarget: z.coerce.number().min(0).optional().default(0),
  monthlyWorkshopTarget: z.coerce.number().min(0).optional().default(0),
  isActive: z.boolean().optional().default(true)
});

const MAIN_PURCHASE_SHOP_CODE = 'MAIN';

function normalizeCode(value: string): string {
  return normalizeUppercaseText(value);
}

function resolveSupportsPurchasing(
  shopCode: string,
  requestedSupportsPurchasing?: boolean,
  existingSupportsPurchasing?: boolean
): boolean {
  if (shopCode !== MAIN_PURCHASE_SHOP_CODE) {
    return false;
  }
  if (requestedSupportsPurchasing !== undefined) {
    return requestedSupportsPurchasing;
  }
  if (existingSupportsPurchasing !== undefined) {
    return existingSupportsPurchasing;
  }
  return true;
}

export const shopsRouter = Router();

shopsRouter.use(authRequired);

function normalizeShopData(
  input: Partial<z.infer<typeof shopSchema>>,
  existing?: {
    code: string;
    supportsServices: boolean;
    supportsShowroom?: boolean;
    supportsInterShopTransfers?: boolean;
    maxPlatforms: number;
    supportsPurchasing: boolean;
    operatingOpenHour?: number;
    operatingOpenMinute?: number;
    operatingCloseHour?: number;
    operatingCloseMinute?: number;
    attendanceCutoffHour?: number;
    attendanceCutoffMinute?: number;
    lateAttendanceWindowMinutes?: number;
    overtimeLimitMinutes?: number;
    monthlySalesTarget?: Prisma.Decimal | number | null;
    monthlyPurchaseTarget?: Prisma.Decimal | number | null;
    monthlyWorkshopTarget?: Prisma.Decimal | number | null;
  }
) {
  const supportsServices = input.supportsServices ?? existing?.supportsServices ?? true;
  let maxPlatforms = input.maxPlatforms ?? existing?.maxPlatforms ?? (supportsServices ? 24 : 0);
  const code = normalizeCode(input.code ?? existing?.code ?? '');

  if (!supportsServices) {
    maxPlatforms = 0;
  }

  if (supportsServices && maxPlatforms < 1) {
    throw new HttpError(400, 'Service-enabled shops must allow at least 1 platform');
  }

  const operatingOpenHour = input.operatingOpenHour ?? existing?.operatingOpenHour ?? 9;
  const operatingOpenMinute = input.operatingOpenMinute ?? existing?.operatingOpenMinute ?? 0;
  const operatingCloseHour = input.operatingCloseHour ?? existing?.operatingCloseHour ?? 21;
  const operatingCloseMinute = input.operatingCloseMinute ?? existing?.operatingCloseMinute ?? 0;
  const attendanceCutoffHour = input.attendanceCutoffHour ?? existing?.attendanceCutoffHour ?? 10;
  const attendanceCutoffMinute = input.attendanceCutoffMinute ?? existing?.attendanceCutoffMinute ?? 0;
  const lateAttendanceWindowMinutes = input.lateAttendanceWindowMinutes ?? existing?.lateAttendanceWindowMinutes ?? 30;
  const monthlySalesTarget = input.monthlySalesTarget ?? Number(existing?.monthlySalesTarget ?? 0);
  const monthlyPurchaseTarget = input.monthlyPurchaseTarget ?? Number(existing?.monthlyPurchaseTarget ?? 0);
  const monthlyWorkshopTarget = input.monthlyWorkshopTarget ?? Number(existing?.monthlyWorkshopTarget ?? 0);

  const openingTotalMinutes = operatingOpenHour * 60 + operatingOpenMinute;
  const closingTotalMinutes = operatingCloseHour * 60 + operatingCloseMinute;
  const cutoffTotalMinutes = attendanceCutoffHour * 60 + attendanceCutoffMinute;

  if (closingTotalMinutes <= openingTotalMinutes) {
    throw new HttpError(400, 'Closing time must be after opening time.');
  }

  if (cutoffTotalMinutes < openingTotalMinutes || cutoffTotalMinutes > closingTotalMinutes) {
    throw new HttpError(400, 'Attendance cutoff must fall within the shop operating hours.');
  }

  return {
    ...input,
    ...(input.code !== undefined ? { code } : {}),
    ...(input.name !== undefined ? { name: normalizeUppercaseText(input.name) } : {}),
    ...(input.address !== undefined ? { address: normalizeOptionalUppercaseText(input.address) } : {}),
    ...(input.phone !== undefined
      ? { phone: typeof input.phone === 'string' && input.phone.trim().length > 0 ? input.phone.trim() : null }
      : {}),
    ...(input.email !== undefined ? { email: normalizeOptionalEmail(input.email) } : {}),
    ...(input.receiptHeaderTitle !== undefined
      ? { receiptHeaderTitle: normalizeOptionalUppercaseText(input.receiptHeaderTitle) }
      : {}),
    ...(input.receiptHeaderSubtitle !== undefined
      ? { receiptHeaderSubtitle: normalizeOptionalUppercaseText(input.receiptHeaderSubtitle) }
      : {}),
    ...(input.printLogoDataUrl !== undefined
      ? { printLogoDataUrl: typeof input.printLogoDataUrl === 'string' && input.printLogoDataUrl.trim().length > 0 ? input.printLogoDataUrl.trim() : null }
      : {}),
    ...(input.receiptFooterLine1 !== undefined
      ? { receiptFooterLine1: normalizeOptionalUppercaseText(input.receiptFooterLine1) }
      : {}),
    ...(input.receiptFooterLine2 !== undefined
      ? { receiptFooterLine2: normalizeOptionalUppercaseText(input.receiptFooterLine2) }
      : {}),
    ...(input.receiptFooterLine3 !== undefined
      ? { receiptFooterLine3: normalizeOptionalUppercaseText(input.receiptFooterLine3) }
      : {}),
    ...(input.qrCaption !== undefined ? { qrCaption: normalizeOptionalUppercaseText(input.qrCaption) } : {}),
    ...(input.bankName !== undefined ? { bankName: normalizeOptionalUppercaseText(input.bankName) } : {}),
    ...(input.bankAccountName !== undefined
      ? { bankAccountName: normalizeOptionalUppercaseText(input.bankAccountName) }
      : {}),
    ...(input.bankAccountNumber !== undefined
      ? { bankAccountNumber: normalizeOptionalUppercaseText(input.bankAccountNumber) }
      : {}),
    supportsPurchasing: resolveSupportsPurchasing(code, input.supportsPurchasing, existing?.supportsPurchasing),
    supportsShowroom: input.supportsShowroom ?? existing?.supportsShowroom ?? false,
    supportsInterShopTransfers: input.supportsInterShopTransfers ?? existing?.supportsInterShopTransfers ?? true,
    supportsServices,
    ...(input.servicePlatformManagedByParts !== undefined
      ? { servicePlatformManagedByParts: Boolean(input.servicePlatformManagedByParts) && supportsServices }
      : {}),
    ...(!supportsServices ? { servicePlatformManagedByParts: false } : {}),
    maxPlatforms,
    operatingOpenHour,
    operatingOpenMinute,
    operatingCloseHour,
    operatingCloseMinute,
    attendanceCutoffHour,
    attendanceCutoffMinute,
    lateAttendanceWindowMinutes,
    overtimeLimitMinutes: input.overtimeLimitMinutes ?? existing?.overtimeLimitMinutes ?? 120,
    monthlySalesTarget,
    monthlyPurchaseTarget,
    monthlyWorkshopTarget
  };
}

function normalizeCreateShopData(input: z.infer<typeof shopSchema>): z.infer<typeof shopSchema> {
  const normalized = normalizeShopData(input);
  return {
    ...(normalized as z.infer<typeof shopSchema>),
    code: normalizeCode(input.code),
    name: normalizeUppercaseText(input.name),
    supportsPurchasing: normalized.supportsPurchasing,
    supportsShowroom: normalized.supportsShowroom,
    supportsInterShopTransfers: normalized.supportsInterShopTransfers,
    supportsServices: normalized.supportsServices,
    servicePlatformManagedByParts: Boolean(normalized.servicePlatformManagedByParts) && normalized.supportsServices,
    maxPlatforms: normalized.maxPlatforms,
    operatingOpenHour: normalized.operatingOpenHour,
    operatingOpenMinute: normalized.operatingOpenMinute,
    operatingCloseHour: normalized.operatingCloseHour,
    operatingCloseMinute: normalized.operatingCloseMinute,
    attendanceCutoffHour: normalized.attendanceCutoffHour,
    attendanceCutoffMinute: normalized.attendanceCutoffMinute,
    lateAttendanceWindowMinutes: normalized.lateAttendanceWindowMinutes,
    monthlySalesTarget: normalized.monthlySalesTarget,
    monthlyPurchaseTarget: normalized.monthlyPurchaseTarget,
    monthlyWorkshopTarget: normalized.monthlyWorkshopTarget
  };
}

shopsRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const shops = await prisma.shop.findMany({
      orderBy: { createdAt: 'asc' }
    });
    res.json(shops);
  })
);

shopsRouter.post(
  '/',
  requirePermission(PERMISSIONS.SHOPS_MANAGE),
  requireRole(['System Admin'], 'Shop creation is restricted to System Admin'),
  validateBody(shopSchema),
  asyncHandler(async (req, res) => {
    const shop = await prisma.$transaction(async (tx) => {
      const createdShop = await tx.shop.create({
        data: normalizeCreateShopData(req.body) as Prisma.ShopCreateInput
      });
      await audit(tx, {
        shopId: createdShop.id,
        userId: req.user?.id,
        action: 'SHOP_CREATED',
        entity: 'Shop',
        entityId: createdShop.id,
        details: {
          code: createdShop.code,
          name: createdShop.name,
          supportsSales: createdShop.supportsSales,
          supportsServices: createdShop.supportsServices,
          supportsShowroom: createdShop.supportsShowroom,
          supportsPurchasing: createdShop.supportsPurchasing,
          monthlySalesTarget: Number(createdShop.monthlySalesTarget ?? 0),
          monthlyPurchaseTarget: Number(createdShop.monthlyPurchaseTarget ?? 0),
          monthlyWorkshopTarget: Number(createdShop.monthlyWorkshopTarget ?? 0),
          attendanceCutoff: `${String(createdShop.attendanceCutoffHour).padStart(2, '0')}:${String(createdShop.attendanceCutoffMinute).padStart(2, '0')}`,
          operatingHours: `${String(createdShop.operatingOpenHour).padStart(2, '0')}:${String(createdShop.operatingOpenMinute).padStart(2, '0')} - ${String(createdShop.operatingCloseHour).padStart(2, '0')}:${String(createdShop.operatingCloseMinute).padStart(2, '0')}`
        }
      });
      return createdShop;
    });
    res.status(201).json(shop);
  })
);

shopsRouter.put(
  '/:id',
  requirePermission(PERMISSIONS.SHOPS_MANAGE),
  requireRole(['System Admin'], 'Shop updates are restricted to System Admin'),
  validateBody(shopSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await prisma.shop.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        code: true,
        name: true,
        supportsPurchasing: true,
        supportsShowroom: true,
        supportsServices: true,
        supportsSales: true,
        maxPlatforms: true,
        operatingOpenHour: true,
        operatingOpenMinute: true,
        operatingCloseHour: true,
        operatingCloseMinute: true,
        attendanceCutoffHour: true,
        attendanceCutoffMinute: true,
        lateAttendanceWindowMinutes: true,
        overtimeLimitMinutes: true,
        monthlySalesTarget: true,
        monthlyPurchaseTarget: true,
        monthlyWorkshopTarget: true
      }
    });
    if (!existing) {
      throw new HttpError(404, 'Shop not found');
    }

    const shop = await prisma.$transaction(async (tx) => {
      const updatedShop = await tx.shop.update({
        where: { id: req.params.id },
        data: normalizeShopData(req.body, existing) as Prisma.ShopUpdateInput
      });
      await audit(tx, {
        shopId: updatedShop.id,
        userId: req.user?.id,
        action: 'SHOP_UPDATED',
        entity: 'Shop',
        entityId: updatedShop.id,
        details: {
          previousName: existing.name,
          nextName: updatedShop.name,
          previousCode: existing.code,
          nextCode: updatedShop.code,
          supportsSales: updatedShop.supportsSales,
          supportsServices: updatedShop.supportsServices,
          supportsShowroom: updatedShop.supportsShowroom,
          supportsPurchasing: updatedShop.supportsPurchasing,
          maxPlatforms: updatedShop.maxPlatforms,
          monthlySalesTarget: Number(updatedShop.monthlySalesTarget ?? 0),
          monthlyPurchaseTarget: Number(updatedShop.monthlyPurchaseTarget ?? 0),
          monthlyWorkshopTarget: Number(updatedShop.monthlyWorkshopTarget ?? 0),
          attendanceCutoff: `${String(updatedShop.attendanceCutoffHour).padStart(2, '0')}:${String(updatedShop.attendanceCutoffMinute).padStart(2, '0')}`,
          operatingHours: `${String(updatedShop.operatingOpenHour).padStart(2, '0')}:${String(updatedShop.operatingOpenMinute).padStart(2, '0')} - ${String(updatedShop.operatingCloseHour).padStart(2, '0')}:${String(updatedShop.operatingCloseMinute).padStart(2, '0')}`,
          lateAttendanceWindowMinutes: updatedShop.lateAttendanceWindowMinutes
        }
      });
      return updatedShop;
    });
    res.json(shop);
  })
);
