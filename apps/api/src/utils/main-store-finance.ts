import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { prisma } from '../lib/prisma.js';
import { HttpError } from './errors.js';
import { PERMISSIONS } from './permissions.js';

export async function assertMainStoreFinanceAccess(req: Request): Promise<void> {
  if (!req.user?.roles.includes('System Admin') && !req.user?.permissions.includes(PERMISSIONS.ACCOUNTS_MANAGE)) {
    throw new HttpError(403, 'No access to this shop');
  }

  if (req.user?.roles.includes('System Admin')) {
    return;
  }

  const hasMainStoreAccess = await prisma.shop.findFirst({
    where: {
      id: { in: req.user.shopIds },
      code: 'MAIN',
      isActive: true
    },
    select: { id: true }
  });

  if (hasMainStoreAccess) {
    return;
  }

  throw new HttpError(403, 'This finance operation is managed only from Main Store accounts.');
}

export async function getMainStoreShop(
  db: Prisma.TransactionClient | typeof prisma
): Promise<{ id: string; code: string; name: string }> {
  const shop = await db.shop.findFirst({
    where: {
      code: 'MAIN',
      isActive: true
    },
    select: {
      id: true,
      code: true,
      name: true
    }
  });

  if (!shop) {
    throw new HttpError(500, 'Main Store shop is not configured.');
  }

  return shop;
}
