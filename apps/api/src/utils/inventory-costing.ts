import { Prisma, PrismaClient } from '@prisma/client';
import { HttpError } from './errors.js';

type DB = PrismaClient | Prisma.TransactionClient;

type DecimalLike = Prisma.Decimal | number | string | null | undefined;

interface CreateIncomingBatchInput {
  shopId: string;
  partId: string;
  quantity: number;
  unitCost: DecimalLike;
  purchasedAt?: Date;
  purchaseDeliveryId?: string | null;
  createdFromAllocationId?: string | null;
}

interface EnsureCoverageInput {
  shopId: string;
  partId: string;
  expectedStockQty: number;
  fallbackUnitCost: DecimalLike;
}

interface AllocateCostInput {
  shopId: string;
  partId: string;
  quantity: number;
  fallbackUnitCost: DecimalLike;
  referenceType: string;
  referenceId?: string | null;
  referenceLineId?: string | null;
  notes?: string | null;
  expectedStockQty?: number | null;
}

interface MaterializeFromReferenceInput {
  sourceShopId: string;
  sourcePartId: string;
  targetShopId: string;
  targetPartId: string;
  quantity: number;
  referenceType: string;
  referenceId?: string | null;
  referenceLineId?: string | null;
  fallbackUnitCost?: DecimalLike;
}

function toSafeNumber(value: DecimalLike): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toCostDecimal(value: DecimalLike): Prisma.Decimal {
  const normalized = Math.max(0, toSafeNumber(value));
  return new Prisma.Decimal(normalized.toFixed(2));
}

export async function createIncomingCostBatch(db: DB, input: CreateIncomingBatchInput) {
  const quantity = Math.max(0, Math.trunc(toSafeNumber(input.quantity)));
  if (quantity <= 0) {
    return null;
  }

  return db.inventoryCostBatch.create({
    data: {
      shopId: input.shopId,
      partId: input.partId,
      unitCost: toCostDecimal(input.unitCost),
      originalQty: quantity,
      remainingQty: quantity,
      purchasedAt: input.purchasedAt ?? new Date(),
      purchaseDeliveryId: input.purchaseDeliveryId ?? null,
      createdFromAllocationId: input.createdFromAllocationId ?? null
    }
  });
}

export async function ensureCostBatchCoverage(db: DB, input: EnsureCoverageInput) {
  const expectedStockQty = Math.max(0, Math.trunc(toSafeNumber(input.expectedStockQty)));
  if (expectedStockQty <= 0) {
    return;
  }

  const aggregate = await db.inventoryCostBatch.aggregate({
    where: {
      shopId: input.shopId,
      partId: input.partId,
      remainingQty: { gt: 0 }
    },
    _sum: {
      remainingQty: true
    }
  });

  const coveredQty = Number(aggregate._sum.remainingQty ?? 0);
  const missingQty = expectedStockQty - coveredQty;
  if (missingQty <= 0) {
    return;
  }

  await createIncomingCostBatch(db, {
    shopId: input.shopId,
    partId: input.partId,
    quantity: missingQty,
    unitCost: input.fallbackUnitCost
  });
}

export async function allocateFifoCostBatches(db: DB, input: AllocateCostInput) {
  const quantity = Math.max(0, Math.trunc(toSafeNumber(input.quantity)));
  if (quantity <= 0) {
    return [] as Array<{ id: string; quantity: number; unitCost: number }>;
  }

  if ((input.expectedStockQty ?? null) != null) {
    await ensureCostBatchCoverage(db, {
      shopId: input.shopId,
      partId: input.partId,
      expectedStockQty: Number(input.expectedStockQty ?? 0),
      fallbackUnitCost: input.fallbackUnitCost
    });
  }

  const batches = await db.inventoryCostBatch.findMany({
    where: {
      shopId: input.shopId,
      partId: input.partId,
      remainingQty: { gt: 0 }
    },
    orderBy: [{ purchasedAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
  });

  let remainingQty = quantity;
  const allocations: Array<{ id: string; quantity: number; unitCost: number }> = [];

  for (const batch of batches) {
    if (remainingQty <= 0) {
      break;
    }

    const availableQty = Number(batch.remainingQty ?? 0);
    if (availableQty <= 0) {
      continue;
    }

    const consumedQty = Math.min(remainingQty, availableQty);

    await db.inventoryCostBatch.update({
      where: { id: batch.id },
      data: {
        remainingQty: { decrement: consumedQty }
      }
    });

    const allocation = await db.inventoryCostAllocation.create({
      data: {
        shopId: input.shopId,
        partId: input.partId,
        costBatchId: batch.id,
        quantity: consumedQty,
        unitCost: batch.unitCost,
        referenceType: input.referenceType,
        referenceId: input.referenceId ?? null,
        referenceLineId: input.referenceLineId ?? null,
        notes: input.notes ?? null
      }
    });

    allocations.push({
      id: allocation.id,
      quantity: consumedQty,
      unitCost: toSafeNumber(batch.unitCost)
    });
    remainingQty -= consumedQty;
  }

  if (remainingQty > 0) {
    throw new HttpError(400, 'Inventory cost layers are incomplete for this part. Refresh stock and retry.');
  }

  return allocations;
}

export async function materializeReferenceAllocationsAsIncomingBatches(db: DB, input: MaterializeFromReferenceInput) {
  const quantity = Math.max(0, Math.trunc(toSafeNumber(input.quantity)));
  if (quantity <= 0) {
    return [] as Array<{ allocationId: string; quantity: number; unitCost: number }>;
  }

  const rawAllocations = await db.inventoryCostAllocation.findMany({
    where: {
      shopId: input.sourceShopId,
      partId: input.sourcePartId,
      referenceType: input.referenceType,
      ...(input.referenceId != null ? { referenceId: input.referenceId } : {}),
      ...(input.referenceLineId != null ? { referenceLineId: input.referenceLineId } : {})
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
  });

  let remainingQty = quantity;
  const created: Array<{ allocationId: string; quantity: number; unitCost: number }> = [];

  for (const allocation of rawAllocations) {
    if (remainingQty <= 0) {
      break;
    }

    const availableQty = Number(allocation.quantity ?? 0) - Number(allocation.appliedQty ?? 0);
    if (availableQty <= 0) {
      continue;
    }

    const appliedQty = Math.min(remainingQty, availableQty);

    await db.inventoryCostAllocation.update({
      where: { id: allocation.id },
      data: {
        appliedQty: { increment: appliedQty }
      }
    });

    await createIncomingCostBatch(db, {
      shopId: input.targetShopId,
      partId: input.targetPartId,
      quantity: appliedQty,
      unitCost: allocation.unitCost,
      createdFromAllocationId: allocation.id
    });

    created.push({
      allocationId: allocation.id,
      quantity: appliedQty,
      unitCost: toSafeNumber(allocation.unitCost)
    });
    remainingQty -= appliedQty;
  }

  if (remainingQty > 0) {
    if (input.fallbackUnitCost != null) {
      await createIncomingCostBatch(db, {
        shopId: input.targetShopId,
        partId: input.targetPartId,
        quantity: remainingQty,
        unitCost: input.fallbackUnitCost
      });

      created.push({
        allocationId: 'fallback',
        quantity: remainingQty,
        unitCost: toSafeNumber(input.fallbackUnitCost)
      });
      remainingQty = 0;
    }
  }

  if (remainingQty > 0) {
    throw new HttpError(409, 'Unable to restore inventory cost layers for this quantity. Reload and try again.');
  }

  return created;
}
