import { SaleStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';

async function main() {
  const draftItems = await prisma.saleItem.findMany({
    where: {
      partId: { not: null },
      sale: {
        status: SaleStatus.DRAFT
      }
    },
    include: {
      sale: {
        select: {
          shopId: true
        }
      }
    }
  });

  const reservedByStockKey = new Map<string, { shopId: string; partId: string; quantity: number }>();

  for (const item of draftItems) {
    if (!item.partId) {
      continue;
    }
    const key = `${item.sale.shopId}:${item.partId}`;
    const existing = reservedByStockKey.get(key);
    if (existing) {
      existing.quantity += Number(item.quantity);
      reservedByStockKey.set(key, existing);
      continue;
    }

    reservedByStockKey.set(key, {
      shopId: item.sale.shopId,
      partId: item.partId,
      quantity: Number(item.quantity)
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.inventoryStock.updateMany({
      data: { reserved: 0 }
    });

    for (const entry of reservedByStockKey.values()) {
      await tx.inventoryStock.updateMany({
        where: {
          shopId: entry.shopId,
          partId: entry.partId
        },
        data: {
          reserved: entry.quantity
        }
      });
    }
  });

  console.log(
    JSON.stringify(
      {
        syncedStockRows: reservedByStockKey.size,
        draftLineCount: draftItems.length
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
