import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeOptionalEmail, normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const supplierSchema = z.object({
  shopId: z.string().uuid(),
  code: z.string().min(2),
  name: z.string().min(2),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  address: z.string().optional()
});

const MAIN_SUPPLIER_SHOP_CODE = 'MAIN';
const supplierListQuerySchema = z.object({
  shopId: z.string().uuid().optional(),
  lookup: z.coerce.boolean().optional()
});

function normalizeSupplierPayload(payload: z.infer<typeof supplierSchema> | Partial<z.infer<typeof supplierSchema>>) {
  return {
    ...payload,
    ...(payload.code !== undefined ? { code: normalizeUppercaseText(payload.code) } : {}),
    ...(payload.name !== undefined ? { name: normalizeUppercaseText(payload.name) } : {}),
    ...(payload.phone !== undefined
      ? { phone: typeof payload.phone === 'string' && payload.phone.trim().length > 0 ? payload.phone.trim() : null }
      : {}),
    ...(payload.email !== undefined ? { email: normalizeOptionalEmail(payload.email) } : {}),
    ...(payload.address !== undefined ? { address: normalizeOptionalUppercaseText(payload.address) } : {})
  };
}

async function assertMainSupplierShop(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { code: true, name: true }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  if (shop.code !== MAIN_SUPPLIER_SHOP_CODE) {
    throw new HttpError(
      403,
      `Supplier master is allowed only in Main Store (${MAIN_SUPPLIER_SHOP_CODE}). Current shop: ${shop.code} - ${shop.name}`
    );
  }
}

export const suppliersRouter = Router();
suppliersRouter.use(authRequired);

suppliersRouter.get(
  '/',
  validateQuery(supplierListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string | undefined;
    const lookupOnly =
      typeof req.query.lookup === 'boolean' ? req.query.lookup : req.query.lookup === 'true';
    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const suppliers = await prisma.supplier.findMany({
      where: shopId ? { shopId } : undefined,
      ...(lookupOnly
        ? {
            select: {
              id: true,
              code: true,
              name: true
            }
          }
        : {}),
      orderBy: { createdAt: 'desc' }
    });

    res.json(suppliers);
  })
);

suppliersRouter.post(
  '/',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  requireRole(['System Admin'], 'Supplier creation requires System Admin approval'),
  validateBody(supplierSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    await assertMainSupplierShop(req.body.shopId);
    const payload = normalizeSupplierPayload(req.body);
    const supplier = await prisma.supplier.create({
      data: {
        shopId: req.body.shopId,
        code: payload.code!,
        name: payload.name!,
        phone: payload.phone ?? null,
        email: payload.email ?? null,
        address: payload.address ?? null
      }
    });
    res.status(201).json(supplier);
  })
);

suppliersRouter.put(
  '/:id',
  requirePermission(PERMISSIONS.PURCHASE_MANAGE),
  validateBody(supplierSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await prisma.supplier.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);
    await assertMainSupplierShop(existing.shopId);
    if (req.body.shopId && req.body.shopId !== existing.shopId) {
      throw new HttpError(400, 'Supplier shop cannot be changed');
    }
    const payload = normalizeSupplierPayload(req.body);
    const supplier = await prisma.supplier.update({
      where: { id: req.params.id },
      data: { ...payload, shopId: undefined }
    });
    res.json(supplier);
  })
);

suppliersRouter.get(
  '/:id/purchases',
  asyncHandler(async (req, res) => {
    const supplier = await prisma.supplier.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, supplier.shopId);

    const purchases = await prisma.purchaseOrder.findMany({
      where: { supplierId: supplier.id },
      include: { items: { include: { part: true } } },
      orderBy: { orderDate: 'desc' }
    });

    res.json({ supplier, purchases });
  })
);
