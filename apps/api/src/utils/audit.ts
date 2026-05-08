import { Prisma, PrismaClient } from '@prisma/client';

interface AuditInput {
  shopId?: string;
  userId?: string;
  action: string;
  entity: string;
  entityId?: string;
  details?: Prisma.InputJsonValue;
  ipAddress?: string;
  userAgent?: string;
}

type DB = PrismaClient | Prisma.TransactionClient;

export async function audit(db: DB, input: AuditInput): Promise<void> {
  await db.auditLog.create({
    data: {
      shopId: input.shopId,
      userId: input.userId,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      details: input.details,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent
    }
  });
}
