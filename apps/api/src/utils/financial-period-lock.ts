import { FinancialPeriodLockStatus, Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { prisma } from '../lib/prisma.js';
import { HttpError } from './errors.js';

type PeriodLockClient = Prisma.TransactionClient | typeof prisma;

export function normalizeFinancialPeriodMonth(input: Date | string): Date {
  if (typeof input === 'string') {
    const match = input.trim().match(/^(\d{4})-(\d{2})$/);
    if (match) {
      const [, year, month] = match;
      return new Date(Date.UTC(Number(year), Number(month) - 1, 1, 0, 0, 0, 0));
    }
  }

  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, 'Invalid financial period month. Use YYYY-MM.');
  }

  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0));
}

export function formatFinancialPeriodLabel(input: Date | string): string {
  return dayjs(normalizeFinancialPeriodMonth(input)).format('MMM YYYY').toUpperCase();
}

export function listRecentFinancialPeriodMonths(referenceDate = new Date(), count = 12): Date[] {
  const start = dayjs(normalizeFinancialPeriodMonth(referenceDate));
  return Array.from({ length: count }, (_, index) =>
    normalizeFinancialPeriodMonth(start.subtract(index, 'month').toDate())
  );
}

export function isFutureFinancialPeriodMonth(periodMonth: Date | string, referenceDate = new Date()): boolean {
  return normalizeFinancialPeriodMonth(periodMonth).getTime() > normalizeFinancialPeriodMonth(referenceDate).getTime();
}

export async function getFinancialPeriodLock(
  client: PeriodLockClient,
  shopId: string,
  periodMonth: Date | string
) {
  return client.financialPeriodLock.findUnique({
    where: {
      shopId_periodMonth: {
        shopId,
        periodMonth: normalizeFinancialPeriodMonth(periodMonth)
      }
    }
  });
}

export async function assertFinancialPeriodOpen(
  client: PeriodLockClient,
  input: {
    shopId: string;
    actionDate: Date | string;
    actionLabel: string;
  }
): Promise<void> {
  const periodMonth = normalizeFinancialPeriodMonth(input.actionDate);
  const lock = await getFinancialPeriodLock(client, input.shopId, periodMonth);
  if (lock?.status !== FinancialPeriodLockStatus.LOCKED) {
    return;
  }

  const shop = await client.shop.findUnique({
    where: { id: input.shopId },
    select: { code: true, name: true }
  });
  const shopLabel = shop ? `${shop.code} - ${shop.name}` : 'selected shop';

  throw new HttpError(
    409,
    `Financial period ${formatFinancialPeriodLabel(periodMonth)} is locked for ${shopLabel}. Reopen the month in Finance -> Period Lock before posting ${input.actionLabel}.`
  );
}
