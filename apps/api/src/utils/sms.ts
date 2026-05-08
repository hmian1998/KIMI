import { Prisma, PrismaClient, SmsStatus } from '@prisma/client';

interface SMSInput {
  shopId?: string;
  customerId?: string;
  phone: string;
  message: string;
  triggerEvent: string;
  referenceType?: string;
  referenceId?: string;
}

type DB = PrismaClient | Prisma.TransactionClient;

export async function sendSMS(db: DB, input: SMSInput): Promise<void> {
  await db.sMSLog.create({
    data: {
      shopId: input.shopId,
      customerId: input.customerId,
      phone: input.phone,
      message: input.message,
      triggerEvent: input.triggerEvent,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      status: SmsStatus.SENT,
      sentAt: new Date()
    }
  });
}
