import { Router } from 'express';
import { z } from 'zod';
import { CampaignDiscountType } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';

const campaignListQuerySchema = z.object({
  shopId: z.string().uuid(),
  includeInactive: z.coerce.boolean().optional()
});

const campaignCreateSchema = z.object({
  shopId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  discountType: z.nativeEnum(CampaignDiscountType),
  discountValue: z.coerce
    .number()
    .min(0)
    .max(100)
    .transform((v) => Math.round(v * 100) / 100),
  serviceTypeId: z.string().uuid().optional(),
  isActive: z.boolean().optional(),
  startsAt: z.coerce.date().optional(),
  endsAt: z.coerce.date().optional()
});

const campaignUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(400).optional(),
  discountType: z.nativeEnum(CampaignDiscountType).optional(),
  discountValue: z.coerce
    .number()
    .min(0)
    .max(100)
    .transform((v) => Math.round(v * 100) / 100)
    .optional(),
  serviceTypeId: z.string().uuid().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional()
});

export const campaignsRouter = Router();
campaignsRouter.use(authRequired);

campaignsRouter.get(
  '/',
  validateQuery(campaignListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, includeInactive } = req.query as {
      shopId: string;
      includeInactive?: boolean;
    };
    assertShopAccess(req, shopId);

    const campaigns = await prisma.serviceCampaign.findMany({
      where: {
        shopId,
        ...(includeInactive ? {} : { isActive: true })
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(campaigns);
  })
);

campaignsRouter.post(
  '/',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(campaignCreateSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);

    if (req.body.startsAt && req.body.endsAt && req.body.startsAt >= req.body.endsAt) {
      throw new HttpError(400, 'Campaign end date must be after start date.');
    }

    const existing = await prisma.serviceCampaign.findFirst({
      where: { shopId: req.body.shopId, name: req.body.name }
    });
    if (existing) {
      throw new HttpError(409, `ERROR: A campaign named "${req.body.name}" already exists in this shop.`);
    }

    const campaign = await prisma.serviceCampaign.create({
      data: {
        shopId: req.body.shopId,
        name: req.body.name,
        description: req.body.description ?? null,
        discountType: req.body.discountType,
        discountValue: req.body.discountValue,
        serviceTypeId: req.body.serviceTypeId ?? null,
        isActive: req.body.isActive ?? true,
        startsAt: req.body.startsAt ?? null,
        endsAt: req.body.endsAt ?? null,
        createdById: req.user?.id
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } }
      }
    });

    res.status(201).json(campaign);
  })
);

campaignsRouter.put(
  '/:id',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(campaignUpdateSchema),
  asyncHandler(async (req, res) => {
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    const nextStartsAt = req.body.startsAt !== undefined ? req.body.startsAt : existing.startsAt;
    const nextEndsAt = req.body.endsAt !== undefined ? req.body.endsAt : existing.endsAt;
    if (nextStartsAt && nextEndsAt && nextStartsAt >= nextEndsAt) {
      throw new HttpError(400, 'Campaign end date must be after start date.');
    }

    if (req.body.name && req.body.name !== existing.name) {
      const nameConflict = await prisma.serviceCampaign.findFirst({
        where: { shopId: existing.shopId, name: req.body.name, NOT: { id: existing.id } }
      });
      if (nameConflict) {
        throw new HttpError(409, `ERROR: A campaign named "${req.body.name}" already exists in this shop.`);
      }
    }

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description ?? null } : {}),
        ...(req.body.discountType !== undefined ? { discountType: req.body.discountType } : {}),
        ...(req.body.discountValue !== undefined ? { discountValue: req.body.discountValue } : {}),
        ...(req.body.serviceTypeId !== undefined ? { serviceTypeId: req.body.serviceTypeId } : {}),
        ...(req.body.startsAt !== undefined ? { startsAt: req.body.startsAt } : {}),
        ...(req.body.endsAt !== undefined ? { endsAt: req.body.endsAt } : {})
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } }
      }
    });

    res.json(updated);
  })
);

campaignsRouter.patch(
  '/:id/toggle',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  asyncHandler(async (req, res) => {
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: { isActive: !existing.isActive },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } }
      }
    });

    res.json(updated);
  })
);

campaignsRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  asyncHandler(async (req, res) => {
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    const usageCount = await prisma.sale.count({ where: { campaignId: existing.id } });
    if (usageCount > 0) {
      throw new HttpError(
        409,
        `ERROR: Cannot delete campaign "${existing.name}" — it has been applied to ${usageCount} invoice(s). Deactivate it instead.`
      );
    }

    await prisma.serviceCampaign.delete({ where: { id: req.params.id } });
    res.json({ success: true });
  })
);
