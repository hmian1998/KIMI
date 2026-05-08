export interface PurchaseSlabInput {
  minQty: number;
  unitCost: number;
  mrp?: number | null;
}

export function normalizePurchaseSlabs<T extends PurchaseSlabInput>(slabs: T[]): T[] {
  const byMinQty = new Map<number, T>();
  for (const slab of slabs) {
    const minQty = Math.max(1, Math.trunc(Number(slab.minQty) || 0));
    byMinQty.set(minQty, {
      ...slab,
      minQty,
      unitCost: Number(slab.unitCost ?? 0),
      mrp: slab.mrp == null ? null : Number(slab.mrp)
    });
  }
  return Array.from(byMinQty.values()).sort((left, right) => left.minQty - right.minQty);
}

export function resolvePurchaseSlab<T extends PurchaseSlabInput>(slabs: T[], quantity: number): T | null {
  const normalized = normalizePurchaseSlabs(slabs);
  if (normalized.length === 0) {
    return null;
  }

  const targetQty = Math.max(1, Math.trunc(Number(quantity) || 0));
  let selected = normalized[0];
  for (const slab of normalized) {
    if (slab.minQty <= targetQty) {
      selected = slab;
    } else {
      break;
    }
  }
  return selected;
}
