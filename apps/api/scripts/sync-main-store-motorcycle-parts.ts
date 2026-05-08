import { config as loadEnv } from 'dotenv';
import { InventoryTxnType, PrismaClient } from '@prisma/client';
import {
  MAIN_STORE_MOTORCYCLE_PARTS,
  deriveWholesalePrice
} from '../src/constants/main-store-motorcycle-parts.js';

loadEnv({ path: new URL('../.env', import.meta.url).pathname });

const prisma = new PrismaClient();

async function main() {
  const shops = await prisma.shop.findMany({
    where: { code: { in: ['MAIN', 'MH', 'GHS', 'GHC'] } },
    select: { id: true, name: true, code: true }
  });
  const shopByCode = new Map(shops.map((shop) => [shop.code, shop]));
  const mainStore = shopByCode.get('MAIN');

  if (!mainStore) {
    throw new Error('MAIN - Main Store not found');
  }

  const actingUser = await prisma.user.findFirst({
    where: { username: { in: ['inventory1', 'admin'] } },
    select: { id: true, username: true }
  });

  if (!actingUser) {
    throw new Error('No acting user found for catalog sync');
  }

  const ensureCategory = async (shopId: string, name: 'SpareParts' | 'Service', description: string) => {
    const category = await prisma.partCategory.upsert({
      where: {
        shopId_name: {
          shopId,
          name
        }
      },
      create: {
        shopId,
        name,
        description
      },
      update: {
        description
      },
      select: { id: true }
    });
    return category.id;
  };

  const sparePartsDescription = 'Motorcycle spare parts and consumables';
  const serviceDescription = 'Service related stock and consumables';

  const mainSparePartsCategoryId = await ensureCategory(mainStore.id, 'SpareParts', sparePartsDescription);

  const mhShop = shopByCode.get('MH');
  if (mhShop) {
    const mhSparePartsCategoryId = await ensureCategory(mhShop.id, 'SpareParts', sparePartsDescription);
    await prisma.part.updateMany({
      where: {
        shopId: mhShop.id,
        categoryId: { not: mhSparePartsCategoryId }
      },
      data: { categoryId: mhSparePartsCategoryId }
    });
  }

  for (const serviceShopCode of ['GHS', 'GHC'] as const) {
    const serviceShop = shopByCode.get(serviceShopCode);
    if (!serviceShop) {
      continue;
    }
    const serviceCategoryId = await ensureCategory(serviceShop.id, 'Service', serviceDescription);
    await prisma.part.updateMany({
      where: {
        shopId: serviceShop.id,
        categoryId: { not: serviceCategoryId }
      },
      data: { categoryId: serviceCategoryId }
    });
  }

  await prisma.part.updateMany({
    where: {
      shopId: mainStore.id,
      categoryId: { not: mainSparePartsCategoryId }
    },
    data: { categoryId: mainSparePartsCategoryId }
  });

  const createdParts: string[] = [];
  const updatedParts: string[] = [];
  const createdStocks: string[] = [];

  for (const seedPart of MAIN_STORE_MOTORCYCLE_PARTS) {
    const wholesalePrice = seedPart.wholesalePrice ?? deriveWholesalePrice(seedPart.salePrice, seedPart.purchasePrice);
    const existingPart = await prisma.part.findUnique({
      where: {
        shopId_code: {
          shopId: mainStore.id,
          code: seedPart.code
        }
      },
      select: { id: true }
    });

    const part = await prisma.part.upsert({
      where: {
        shopId_code: {
          shopId: mainStore.id,
          code: seedPart.code
        }
      },
      create: {
        shopId: mainStore.id,
        categoryId: mainSparePartsCategoryId,
        code: seedPart.code,
        name: seedPart.name,
        description: seedPart.description,
        purchasePrice: seedPart.purchasePrice,
        salePrice: seedPart.salePrice,
        wholesalePrice,
        applicableModels: seedPart.applicableModels,
        warrantyApplicable: true,
        warrantyMonths: seedPart.warrantyMonths,
        reorderLevel: seedPart.reorderLevel,
        isOnline: seedPart.isOnline
      },
      update: {
        categoryId: mainSparePartsCategoryId,
        name: seedPart.name,
        description: seedPart.description,
        purchasePrice: seedPart.purchasePrice,
        salePrice: seedPart.salePrice,
        wholesalePrice,
        applicableModels: seedPart.applicableModels,
        warrantyApplicable: true,
        warrantyMonths: seedPart.warrantyMonths,
        reorderLevel: seedPart.reorderLevel,
        isOnline: seedPart.isOnline
      },
      select: { id: true, code: true, name: true }
    });

    if (existingPart) {
      updatedParts.push(part.code);
    } else {
      createdParts.push(part.code);
    }

    const existingStock = await prisma.inventoryStock.findUnique({
      where: {
        shopId_partId: {
          shopId: mainStore.id,
          partId: part.id
        }
      },
      select: { id: true }
    });

    if (!existingStock) {
      await prisma.inventoryStock.create({
        data: {
          shopId: mainStore.id,
          partId: part.id,
          quantity: seedPart.openingQty,
          reserved: 0
        }
      });

      await prisma.inventoryTransaction.create({
        data: {
          shopId: mainStore.id,
          partId: part.id,
          txnType: InventoryTxnType.INITIAL_STOCK,
          quantity: seedPart.openingQty,
          referenceType: 'CATALOG_SYNC',
          referenceId: part.id,
          notes: `Initial stock created by motorcycle catalog sync for ${part.code}`,
          createdById: actingUser.id
        }
      });

      createdStocks.push(part.code);
    }
  }

  for (const shop of shops) {
    const allowedCategoryName = shop.code === 'GHS' || shop.code === 'GHC' ? 'Service' : 'SpareParts';
    await prisma.partCategory.deleteMany({
      where: {
        shopId: shop.id,
        name: { not: allowedCategoryName },
        parts: { none: {} }
      }
    });
  }

  console.log(
    JSON.stringify(
      {
        shop: `${mainStore.code} - ${mainStore.name}`,
        createdParts,
        updatedParts,
        createdStocks
      },
      null,
      2
    )
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
