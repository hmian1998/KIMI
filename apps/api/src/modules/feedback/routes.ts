import { Prisma, SystemFeedbackSeverity, SystemFeedbackStatus, SystemFeedbackType } from '@prisma/client';
import { Request, Router } from 'express';
import { z } from 'zod';
import { isManagerialDesignation } from '../../constants/hr.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';

const createSystemFeedbackSchema = z.object({
  shopId: z.string().uuid().optional().nullable(),
  type: z.nativeEnum(SystemFeedbackType).default(SystemFeedbackType.GLITCH),
  severity: z.nativeEnum(SystemFeedbackSeverity).default(SystemFeedbackSeverity.MEDIUM),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().min(5).max(2000),
  pagePath: z.string().trim().max(500).optional().nullable(),
  pageUrl: z.string().trim().max(1000).optional().nullable(),
  userAgent: z.string().trim().max(500).optional().nullable()
});

const listSystemFeedbackSchema = z.object({
  shopId: z.string().uuid().optional(),
  status: z.nativeEnum(SystemFeedbackStatus).optional(),
  search: z.string().trim().max(120).optional()
});

const reviewSystemFeedbackSchema = z.object({
  status: z.nativeEnum(SystemFeedbackStatus),
  severity: z.nativeEnum(SystemFeedbackSeverity).optional(),
  resolutionNotes: z.string().trim().max(1000).optional().nullable()
});

function canReviewSystemFeedback(req: Request) {
  return Boolean(
    req.user?.roles.includes('System Admin') ||
      req.user?.roles.includes('Shop Manager') ||
      req.user?.permissions.includes('settings.manage') ||
      isManagerialDesignation(req.user?.employeeProfile?.designation)
  );
}

function canReviewAcrossAllShops(req: Request) {
  return Boolean(req.user?.roles.includes('System Admin') || req.user?.permissions.includes('settings.manage'));
}

function assertSystemFeedbackReviewAccess(req: Request) {
  if (!canReviewSystemFeedback(req)) {
    throw new HttpError(403, 'Trial feedback review is available to admin, shop manager, and department managers only.');
  }
}

function normalizeOptionalText(value: string | null | undefined) {
  const normalized = String(value ?? '').trim();
  return normalized || null;
}

const systemFeedbackInclude = {
  shop: {
    select: {
      id: true,
      code: true,
      name: true
    }
  },
  submittedBy: {
    select: {
      id: true,
      fullName: true,
      username: true
    }
  },
  reviewedBy: {
    select: {
      id: true,
      fullName: true,
      username: true
    }
  }
} satisfies Prisma.SystemFeedbackInclude;

export const feedbackRouter = Router();

feedbackRouter.use(authRequired);

feedbackRouter.post(
  '/',
  validateBody(createSystemFeedbackSchema),
  asyncHandler(async (req, res) => {
    const shopId = normalizeOptionalText(req.body.shopId);
    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const feedback = await prisma.systemFeedback.create({
      data: {
        shopId,
        submittedById: req.user!.id,
        type: req.body.type,
        severity: req.body.severity,
        title: req.body.title.trim(),
        description: req.body.description.trim(),
        pagePath: normalizeOptionalText(req.body.pagePath),
        pageUrl: normalizeOptionalText(req.body.pageUrl),
        userAgent: normalizeOptionalText(req.body.userAgent)
      },
      include: systemFeedbackInclude
    });

    res.status(201).json(feedback);
  })
);

feedbackRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listSystemFeedbackSchema.parse(req.query);
    const where: Prisma.SystemFeedbackWhereInput = {};

    if (parsed.status) {
      where.status = parsed.status;
    }

    if (parsed.search) {
      const search = parsed.search.trim();
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } },
        { pagePath: { contains: search, mode: 'insensitive' } },
        { submittedBy: { fullName: { contains: search, mode: 'insensitive' } } },
        { submittedBy: { username: { contains: search, mode: 'insensitive' } } },
        { shop: { code: { contains: search, mode: 'insensitive' } } },
        { shop: { name: { contains: search, mode: 'insensitive' } } }
      ];
    }

    if (canReviewSystemFeedback(req)) {
      if (parsed.shopId) {
        assertShopAccess(req, parsed.shopId);
        where.shopId = parsed.shopId;
      } else if (!canReviewAcrossAllShops(req)) {
        where.shopId = { in: req.user?.shopIds ?? [] };
      }
    } else {
      where.submittedById = req.user!.id;
      if (parsed.shopId) {
        assertShopAccess(req, parsed.shopId);
        where.shopId = parsed.shopId;
      }
    }

    const feedback = await prisma.systemFeedback.findMany({
      where,
      include: systemFeedbackInclude,
      orderBy: [{ status: 'asc' }, { severity: 'desc' }, { createdAt: 'desc' }],
      take: 300
    });

    res.json(feedback);
  })
);

feedbackRouter.patch(
  '/:id',
  validateBody(reviewSystemFeedbackSchema),
  asyncHandler(async (req, res) => {
    assertSystemFeedbackReviewAccess(req);

    const feedback = await prisma.systemFeedback.findUniqueOrThrow({
      where: { id: req.params.id }
    });
    if (feedback.shopId) {
      assertShopAccess(req, feedback.shopId);
    }

    const updated = await prisma.systemFeedback.update({
      where: { id: feedback.id },
      data: {
        status: req.body.status,
        severity: req.body.severity ?? feedback.severity,
        resolutionNotes: normalizeOptionalText(req.body.resolutionNotes),
        reviewedAt: req.body.status === SystemFeedbackStatus.OPEN ? null : new Date(),
        reviewedById: req.body.status === SystemFeedbackStatus.OPEN ? null : req.user!.id
      },
      include: systemFeedbackInclude
    });

    res.json(updated);
  })
);
