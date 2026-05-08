import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const activeShops = await prisma.shop.findMany({
    where: { isActive: true },
    select: { id: true, code: true, name: true }
  });

  const summary: Array<{ shopCode: string; shopName: string; partsChecked: number; rowsCreated: number }> = [];

  for (const shop of activeShops) {
    const activeParts = await prisma.part.findMany({
      where: {
        shopId: shop.id,
        isArchived: false
      },
      select: { id: true }
    });

    if (activeParts.length === 0) {
      summary.push({
        shopCode: shop.code,
        shopName: shop.name,
        partsChecked: 0,
        rowsCreated: 0
      });
      continue;
    }

    const existingStocks = await prisma.inventoryStock.findMany({
      where: { shopId: shop.id },
      select: { partId: true }
    });

    const stockedPartIds = new Set(existingStocks.map((row) => row.partId));
    const missingPartIds = activeParts.filter((part) => !stockedPartIds.has(part.id)).map((part) => part.id);

    let createdCount = 0;
    if (missingPartIds.length > 0) {
      const created = await prisma.inventoryStock.createMany({
        data: missingPartIds.map((partId) => ({
          shopId: shop.id,
          partId,
          quantity: 0,
          reserved: 0
        })),
        skipDuplicates: true
      });
      createdCount = created.count;
    }

    summary.push({
      shopCode: shop.code,
      shopName: shop.name,
      partsChecked: activeParts.length,
      rowsCreated: createdCount
    });
  }

  const totalCreated = summary.reduce((sum, row) => sum + row.rowsCreated, 0);
  console.log(`Initialized missing inventory stock rows: ${totalCreated}`);
  for (const row of summary) {
    console.log(`${row.shopCode} :: parts=${row.partsChecked} :: created=${row.rowsCreated}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
