import { Router } from 'express';
import { z } from 'zod';
import { CampaignDiscountType, CampaignStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';

// ─── helpers ────────────────────────────────────────────────────────────────

function isSystemAdmin(req: { user?: { roles?: string[] } }) {
  return req.user?.roles?.includes('System Admin') === true;
}
function isManager(req: { user?: { roles?: string[] } }) {
  return (
    req.user?.roles?.includes('Shop Manager') === true || isSystemAdmin(req)
  );
}

// Parts-only campaigns are the ONLY type allowed for non-service shops (MH, MAIN)
const PARTS_ONLY_ALLOWED_TYPES: CampaignDiscountType[] = [CampaignDiscountType.PARTS_PERCENT];

async function assertShopAllowsCampaignType(shopId: string, discountType: CampaignDiscountType) {
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { supportsServices: true, code: true } });
  if (!shop) throw new HttpError(404, 'Shop not found');
  if (!shop.supportsServices && !PARTS_ONLY_ALLOWED_TYPES.includes(discountType)) {
    throw new HttpError(
      400,
      `Shop ${shop.code} does not offer services. Only PARTS_PERCENT campaigns are allowed here.`
    );
  }
}

// ─── schemas ────────────────────────────────────────────────────────────────

const campaignListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.nativeEnum(CampaignStatus).optional(),
  includeAll: z.coerce.boolean().optional()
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
  maxCapAmount: z.coerce.number().min(0).optional(),
  serviceTypeId: z.string().uuid().optional(),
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
  maxCapAmount: z.coerce.number().min(0).nullable().optional(),
  serviceTypeId: z.string().uuid().nullable().optional(),
  startsAt: z.coerce.date().nullable().optional(),
  endsAt: z.coerce.date().nullable().optional()
});

const approvalSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  approvalNotes: z.string().trim().max(500).optional()
});

const copySchema = z.object({
  targetShopId: z.string().uuid()
});

// ─── router ─────────────────────────────────────────────────────────────────

export const campaignsRouter = Router();
campaignsRouter.use(authRequired);

// GET /service-campaigns — list (Manager sees their shop's; Admin sees all statuses)
campaignsRouter.get(
  '/',
  validateQuery(campaignListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, status, includeAll } = req.query as {
      shopId: string;
      status?: CampaignStatus;
      includeAll?: boolean;
    };
    assertShopAccess(req, shopId);

    // Non-admins only see ACTIVE unless they ask for all (managers see their submissions)
    const statusFilter =
      status ?? (includeAll ? undefined : isManager(req) ? undefined : CampaignStatus.ACTIVE);

    const campaigns = await prisma.serviceCampaign.findMany({
      where: {
        shopId,
        ...(statusFilter ? { status: statusFilter } : {})
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } },
        _count: { select: { sales: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(campaigns);
  })
);

// POST /service-campaigns — Manager submits for approval
campaignsRouter.post(
  '/',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(campaignCreateSchema),
  asyncHandler(async (req, res) => {
    if (!isManager(req)) {
      throw new HttpError(403, 'Only Shop Managers or System Admin can create campaigns.');
    }

    assertShopAccess(req, req.body.shopId);
    await assertShopAllowsCampaignType(req.body.shopId, req.body.discountType);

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
        maxCapAmount: req.body.maxCapAmount ?? null,
        serviceTypeId: req.body.serviceTypeId ?? null,
        status: isSystemAdmin(req) ? CampaignStatus.ACTIVE : CampaignStatus.PENDING_APPROVAL,
        approvedById: isSystemAdmin(req) ? req.user?.id : null,
        approvedAt: isSystemAdmin(req) ? new Date() : null,
        startsAt: req.body.startsAt ?? null,
        endsAt: req.body.endsAt ?? null,
        createdById: req.user?.id
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });

    res.status(201).json(campaign);
  })
);

// PUT /service-campaigns/:id — Manager edits (only PENDING/REJECTED campaigns)
campaignsRouter.put(
  '/:id',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(campaignUpdateSchema),
  asyncHandler(async (req, res) => {
    if (!isManager(req)) {
      throw new HttpError(403, 'Only Shop Managers or System Admin can edit campaigns.');
    }

    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    // Active campaigns can only be edited by System Admin
    if (existing.status === CampaignStatus.ACTIVE && !isSystemAdmin(req)) {
      throw new HttpError(403, 'Active campaigns can only be edited by System Admin.');
    }

    const nextType = req.body.discountType ?? existing.discountType;
    await assertShopAllowsCampaignType(existing.shopId, nextType);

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

    // Editing a REJECTED campaign resets it to PENDING
    const resetStatus =
      existing.status === CampaignStatus.REJECTED && !isSystemAdmin(req)
        ? { status: CampaignStatus.PENDING_APPROVAL, approvalNotes: null, approvedById: null, approvedAt: null }
        : {};

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: {
        ...(req.body.name !== undefined ? { name: req.body.name } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description ?? null } : {}),
        ...(req.body.discountType !== undefined ? { discountType: req.body.discountType } : {}),
        ...(req.body.discountValue !== undefined ? { discountValue: req.body.discountValue } : {}),
        ...(req.body.maxCapAmount !== undefined ? { maxCapAmount: req.body.maxCapAmount } : {}),
        ...(req.body.serviceTypeId !== undefined ? { serviceTypeId: req.body.serviceTypeId } : {}),
        ...(req.body.startsAt !== undefined ? { startsAt: req.body.startsAt } : {}),
        ...(req.body.endsAt !== undefined ? { endsAt: req.body.endsAt } : {}),
        ...resetStatus
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });

    res.json(updated);
  })
);

// PATCH /service-campaigns/:id/review — System Admin approves or rejects
campaignsRouter.patch(
  '/:id/review',
  asyncHandler(async (req, res) => {
    if (!isSystemAdmin(req)) {
      throw new HttpError(403, 'Only System Admin can approve or reject campaigns.');
    }

    const body = approvalSchema.parse(req.body);
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    if (existing.status !== CampaignStatus.PENDING_APPROVAL) {
      throw new HttpError(409, 'Only campaigns in PENDING_APPROVAL status can be reviewed.');
    }

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: {
        status: body.decision === 'APPROVE' ? CampaignStatus.ACTIVE : CampaignStatus.REJECTED,
        approvalNotes: body.approvalNotes ?? null,
        approvedById: req.user?.id,
        approvedAt: new Date()
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });

    res.json(updated);
  })
);

// PATCH /service-campaigns/:id/deactivate — Admin deactivates an active campaign
campaignsRouter.patch(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    if (!isSystemAdmin(req)) {
      throw new HttpError(403, 'Only System Admin can deactivate campaigns.');
    }
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: { status: CampaignStatus.INACTIVE },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });
    res.json(updated);
  })
);

// PATCH /service-campaigns/:id/reactivate — Admin reactivates an inactive campaign
campaignsRouter.patch(
  '/:id/reactivate',
  asyncHandler(async (req, res) => {
    if (!isSystemAdmin(req)) {
      throw new HttpError(403, 'Only System Admin can reactivate campaigns.');
    }
    const existing = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);

    if (existing.status !== CampaignStatus.INACTIVE) {
      throw new HttpError(409, 'Only INACTIVE campaigns can be reactivated.');
    }

    const updated = await prisma.serviceCampaign.update({
      where: { id: req.params.id },
      data: { status: CampaignStatus.ACTIVE },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });
    res.json(updated);
  })
);

// POST /service-campaigns/:id/copy — Copy campaign to another shop (creates PENDING_APPROVAL)
campaignsRouter.post(
  '/:id/copy',
  requirePermission(PERMISSIONS.SERVICE_MANAGE),
  validateBody(copySchema),
  asyncHandler(async (req, res) => {
    if (!isManager(req)) {
      throw new HttpError(403, 'Only Shop Managers or System Admin can copy campaigns.');
    }

    const source = await prisma.serviceCampaign.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, source.shopId);

    const targetShopId: string = req.body.targetShopId;
    assertShopAccess(req, targetShopId);
    await assertShopAllowsCampaignType(targetShopId, source.discountType);

    // Find unique name in target shop
    const baseName = source.name;
    let candidateName = baseName;
    let suffix = 1;
    while (await prisma.serviceCampaign.findFirst({ where: { shopId: targetShopId, name: candidateName } })) {
      candidateName = `${baseName} (Copy ${suffix})`;
      suffix++;
    }

    const copy = await prisma.serviceCampaign.create({
      data: {
        shopId: targetShopId,
        name: candidateName,
        description: source.description,
        discountType: source.discountType,
        discountValue: source.discountValue,
        maxCapAmount: source.maxCapAmount,
        serviceTypeId: null, // service types are shop-specific
        status: isSystemAdmin(req) ? CampaignStatus.ACTIVE : CampaignStatus.PENDING_APPROVAL,
        approvedById: isSystemAdmin(req) ? req.user?.id : null,
        approvedAt: isSystemAdmin(req) ? new Date() : null,
        sourceCampaignId: source.id,
        startsAt: source.startsAt,
        endsAt: source.endsAt,
        createdById: req.user?.id
      },
      include: {
        serviceType: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true } },
        approvedBy: { select: { id: true, fullName: true } }
      }
    });

    res.status(201).json(copy);
  })
);

// DELETE /service-campaigns/:id — only if unused
campaignsRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    if (!isSystemAdmin(req)) {
      throw new HttpError(403, 'Only System Admin can delete campaigns.');
    }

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
