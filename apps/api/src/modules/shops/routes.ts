import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';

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

const shopSchema = z.object({
  code: z.string().trim().min(2),
  name: z.string().trim().min(2),
  address: optionalTrimmedString(240),
  phone: optionalTrimmedString(80),
  email: optionalEmailString,
  receiptHeaderTitle: optionalTrimmedString(120),
  receiptHeaderSubtitle: optionalTrimmedString(160),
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
  maxPlatforms: z.coerce.number().int().min(0).max(200).optional().default(24),
  overtimeLimitMinutes: z.coerce.number().int().min(30).max(1440).optional().default(120),
  isActive: z.boolean().optional().default(true)
});

const MAIN_PURCHASE_SHOP_CODE = 'MAIN';

function normalizeCode(value: string): string {
  return value.trim().toUpperCase();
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
    maxPlatforms: number;
    supportsPurchasing: boolean;
    overtimeLimitMinutes?: number;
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

  return {
    ...input,
    ...(input.code !== undefined ? { code } : {}),
    supportsPurchasing: resolveSupportsPurchasing(code, input.supportsPurchasing, existing?.supportsPurchasing),
    supportsServices,
    maxPlatforms,
    overtimeLimitMinutes: input.overtimeLimitMinutes ?? existing?.overtimeLimitMinutes ?? 120
  };
}

function normalizeCreateShopData(input: z.infer<typeof shopSchema>): z.infer<typeof shopSchema> {
  const normalized = normalizeShopData(input);
  return {
    ...input,
    code: normalizeCode(input.code),
    supportsPurchasing: normalized.supportsPurchasing,
    supportsServices: normalized.supportsServices,
    maxPlatforms: normalized.maxPlatforms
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
    const shop = await prisma.shop.create({
      data: normalizeCreateShopData(req.body) as Prisma.ShopCreateInput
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
      select: { code: true, supportsPurchasing: true, supportsServices: true, maxPlatforms: true, overtimeLimitMinutes: true }
    });
    if (!existing) {
      throw new HttpError(404, 'Shop not found');
    }

    const shop = await prisma.shop.update({
      where: { id: req.params.id },
      data: normalizeShopData(req.body, existing) as Prisma.ShopUpdateInput
    });
    res.json(shop);
  })
);
