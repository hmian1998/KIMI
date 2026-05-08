import { SmsStatus } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';

const smsSchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  phone: z.string().min(6),
  message: z.string().trim().min(2).transform(normalizeUppercaseText),
  triggerEvent: z.string().trim().min(2).transform(normalizeUppercaseText)
});

const callLogSchema = z.object({
  shopId: z.string().uuid(),
  phone: z.string().min(6),
  notes: z.string().trim().transform(normalizeUppercaseText).optional()
});

export const communicationsRouter = Router();
communicationsRouter.use(authRequired);

communicationsRouter.get(
  '/sms-logs',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string | undefined;
    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const logs = await prisma.sMSLog.findMany({
      where: shopId ? { shopId } : undefined,
      include: { customer: true },
      orderBy: { createdAt: 'desc' }
    });

    res.json(logs);
  })
);

communicationsRouter.post(
  '/sms-logs',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(smsSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);

    const log = await prisma.sMSLog.create({
      data: {
        ...req.body,
        status: SmsStatus.SENT,
        sentAt: new Date()
      }
    });

    res.status(201).json(log);
  })
);

communicationsRouter.get(
  '/call-logs',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const logs = await prisma.callLog.findMany({ where: { shopId }, orderBy: { callTime: 'desc' } });
    res.json(logs);
  })
);

communicationsRouter.post(
  '/call-logs',
  requirePermission(PERMISSIONS.SETTINGS_MANAGE),
  validateBody(callLogSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const log = await prisma.callLog.create({ data: req.body });
    res.status(201).json(log);
  })
);
