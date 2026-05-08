import bcrypt from 'bcryptjs';
import { PrismaClient, ServiceJobStatus } from '@prisma/client';
import dayjs from 'dayjs';
import {
  MAIN_STORE_MOTORCYCLE_PARTS,
  deriveWholesalePrice
} from '../src/constants/main-store-motorcycle-parts.js';
import { ensureIndustryChartOfAccounts } from '../src/utils/financial.js';
import { PERMISSIONS, ROLE_DEFAULTS } from '../src/utils/permissions.js';

const prisma = new PrismaClient();

async function resetDatabase() {
  await prisma.rolePermission.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.userShop.deleteMany();
  await prisma.onlineOrderItem.deleteMany();
  await prisma.onlineOrder.deleteMany();
  await prisma.warrantyClaim.deleteMany();
  await prisma.warranty.deleteMany();
  await prisma.saleItem.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.serviceJobItem.deleteMany();
  await prisma.serviceJob.deleteMany();
  await prisma.serviceBooking.deleteMany();
  await prisma.serviceType.deleteMany();
  await prisma.servicePlatform.deleteMany();
  await prisma.purchaseDeliveryItem.deleteMany();
  await prisma.purchaseDelivery.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.interShopRequestItem.deleteMany();
  await prisma.interShopRequest.deleteMany();
  await prisma.inventoryTransaction.deleteMany();
  await prisma.inventoryStock.deleteMany();
  await prisma.part.deleteMany();
  await prisma.partCategory.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.payroll.deleteMany();
  await prisma.attendance.deleteMany();
  await prisma.employee.deleteMany();
  await prisma.expense.deleteMany();
  await prisma.financialTransaction.deleteMany();
  await prisma.accountHead.deleteMany();
  await prisma.sMSLog.deleteMany();
  await prisma.callLog.deleteMany();
  await prisma.integrationConfig.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.user.deleteMany();
  await prisma.role.deleteMany();
  await prisma.permission.deleteMany();
  await prisma.shop.deleteMany();
}

async function createCoreAuth(shops: { id: string; code: string }[]) {
  const shopByCode = new Map(shops.map((shop) => [shop.code, shop.id]));
  const mainStoreShopId = shopByCode.get('MAIN') ?? shops[0]?.id ?? '';
  const mhShopId = shopByCode.get('MH') ?? shops[1]?.id ?? '';
  const ghsShopId = shopByCode.get('GHS') ?? shops[2]?.id ?? '';
  const ghcShopId = shopByCode.get('GHC') ?? shops[3]?.id ?? '';
  const showroom3sShopId = shopByCode.get('3S') ?? '';

  for (const permission of Object.values(PERMISSIONS)) {
    await prisma.permission.upsert({
      where: { key: permission },
      create: {
        key: permission,
        name: permission
      },
      update: {}
    });
  }

  const allPermissions = await prisma.permission.findMany();
  const permissionMap = new Map(allPermissions.map((p) => [p.key, p]));

  for (const [roleName, keys] of Object.entries(ROLE_DEFAULTS)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      create: {
        name: roleName,
        isSystem: true
      },
      update: {}
    });

    for (const key of keys) {
      const permission = permissionMap.get(key);
      if (!permission) {
        continue;
      }
      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permission.id
          }
        },
        create: {
          roleId: role.id,
          permissionId: permission.id
        },
        update: {}
      });
    }
  }

  const usersSeed = [
    {
      username: 'admin',
      fullName: 'System Administrator',
      email: 'admin@bmp.local',
      roles: ['System Admin'],
      shops: shops.map((s) => s.id)
    },
    {
      username: 'manager1',
      fullName: 'Main Store Manager',
      email: 'manager1@bmp.local',
      roles: ['Shop Manager'],
      shops: [mainStoreShopId].filter(Boolean)
    },
    {
      username: 'manager2',
      fullName: 'MH Shop Manager',
      email: 'manager2@bmp.local',
      roles: ['Shop Manager'],
      shops: [mhShopId].filter(Boolean)
    },
    {
      username: 'manager3',
      fullName: 'GHS Service Manager',
      email: 'manager3@bmp.local',
      roles: ['Shop Manager'],
      shops: [ghsShopId].filter(Boolean)
    },
    {
      username: 'manager4',
      fullName: 'GHC Service Manager',
      email: 'manager4@bmp.local',
      roles: ['Shop Manager'],
      shops: [ghcShopId].filter(Boolean)
    },
    {
      username: 'sales1',
      fullName: 'Main Store Sales Officer',
      email: 'sales1@bmp.local',
      roles: ['Sales User'],
      shops: [mainStoreShopId].filter(Boolean)
    },
    {
      username: 'sales2',
      fullName: 'MH Shop Sales Officer',
      email: 'sales2@bmp.local',
      roles: ['Sales User'],
      shops: [mhShopId].filter(Boolean)
    },
    {
      username: 'service1',
      fullName: 'GHS Service Desk',
      email: 'service1@bmp.local',
      roles: ['Service Staff'],
      shops: [ghsShopId].filter(Boolean)
    },
    {
      username: 'service2',
      fullName: 'GHC Service Desk',
      email: 'service2@bmp.local',
      roles: ['Service Staff'],
      shops: [ghcShopId].filter(Boolean)
    },
    {
      username: 'inventory1',
      fullName: 'Main Store Inventory Controller',
      email: 'inventory1@bmp.local',
      roles: ['Inventory Staff'],
      shops: [mainStoreShopId].filter(Boolean)
    },
    {
      username: 'inventory2',
      fullName: 'MH Shop Inventory Controller',
      email: 'inventory2@bmp.local',
      roles: ['Inventory Staff'],
      shops: [mhShopId].filter(Boolean)
    },
    {
      username: 'inventory3',
      fullName: 'GHS Inventory Controller',
      email: 'inventory3@bmp.local',
      roles: ['Inventory Staff'],
      shops: [ghsShopId].filter(Boolean)
    },
    {
      username: 'inventory4',
      fullName: 'GHC Inventory Controller',
      email: 'inventory4@bmp.local',
      roles: ['Inventory Staff'],
      shops: [ghcShopId].filter(Boolean)
    },
    {
      username: 'hr1',
      fullName: 'HR Manager',
      email: 'hr1@bmp.local',
      roles: ['HR Manager'],
      shops: [mainStoreShopId].filter(Boolean)
    },
    {
      username: 'accounts1',
      fullName: 'Main Store Accounts Officer',
      email: 'accounts1@bmp.local',
      roles: ['Accounts User'],
      shops: [mainStoreShopId].filter(Boolean)
    },
    {
      username: 'accounts2',
      fullName: 'GHS Accounts Officer',
      email: 'accounts2@bmp.local',
      roles: ['Accounts User'],
      shops: [ghsShopId].filter(Boolean)
    },
    {
      username: 'accounts3',
      fullName: 'GHC Accounts Officer',
      email: 'accounts3@bmp.local',
      roles: ['Accounts User'],
      shops: [ghcShopId].filter(Boolean)
    },
    {
      username: 'shaban',
      fullName: 'Shaban',
      email: 'shaban@ghaffarhonda.local',
      password: 'Shaban@123',
      roles: ['Showroom Operations', 'Showroom STC Officer'],
      shops: [showroom3sShopId].filter(Boolean)
    },
    {
      username: 'mudassir',
      fullName: 'Mudassir',
      email: 'mudassir@ghaffarhonda.local',
      password: 'Mudassir@123',
      roles: ['Showroom Installments'],
      shops: [showroom3sShopId].filter(Boolean)
    },
    {
      username: 'zohaib',
      fullName: 'Zohaib',
      email: 'zohaib@ghaffarhonda.local',
      password: 'Zohaib@123',
      roles: ['Showroom Corporate'],
      shops: [showroom3sShopId].filter(Boolean)
    }
  ];

  for (const item of usersSeed) {
    const passwordHash = await bcrypt.hash(item.password ?? 'Pass@12345', 10);
    const user = await prisma.user.create({
      data: {
        username: item.username,
        fullName: item.fullName,
        email: item.email,
        passwordHash
      }
    });

    for (const roleName of item.roles) {
      const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
    }

    for (const shopId of item.shops) {
      await prisma.userShop.create({ data: { userId: user.id, shopId } });
    }
  }
}

async function createAccountingHeads(shopId: string) {
  await ensureIndustryChartOfAccounts(prisma, shopId);
}

async function main() {
  await resetDatabase();

  const mainStore = await prisma.shop.create({
    data: {
      code: 'MAIN',
      name: 'Main Store',
      address: '100 Main St',
      phone: '+10000000001',
      email: 'main@bmp.local',
      supportsWholesalePricing: true,
      supportsPurchasing: true,
      supportsSales: true,
      supportsServices: false,
      maxPlatforms: 0
    }
  });

  const mhShop = await prisma.shop.create({
    data: {
      code: 'MH',
      name: 'MH Shop',
      address: '20 Market St',
      phone: '+10000000002',
      email: 'mh@bmp.local',
      supportsWholesalePricing: true,
      supportsPurchasing: false,
      supportsSales: true,
      supportsServices: false,
      maxPlatforms: 0
    }
  });

  const ghsShop = await prisma.shop.create({
    data: {
      code: 'GHS',
      name: 'GHS Service Shop',
      address: '14 Service Lane',
      phone: '+10000000003',
      email: 'ghs@bmp.local',
      supportsWholesalePricing: false,
      supportsPurchasing: false,
      supportsSales: true,
      supportsServices: true,
      maxPlatforms: 14
    }
  });

  const ghcShop = await prisma.shop.create({
    data: {
      code: 'GHC',
      name: 'GHC Service Shop',
      address: '25 Workshop Ave',
      phone: '+10000000004',
      email: 'ghc@bmp.local',
      supportsWholesalePricing: false,
      supportsPurchasing: false,
      supportsSales: true,
      supportsServices: true,
      maxPlatforms: 25
    }
  });

  const showroom3sShop = await prisma.shop.create({
    data: {
      code: '3S',
      name: 'Ghaffar Honda Center 3S Showroom',
      address: '3S Showroom',
      phone: '+10000000005',
      email: 'showroom@bmp.local',
      supportsWholesalePricing: false,
      supportsPurchasing: false,
      supportsSales: false,
      supportsServices: false,
      supportsShowroom: true,
      maxPlatforms: 0
    }
  });

  const allShops = [mainStore, mhShop, ghsShop, ghcShop, showroom3sShop];

  await createCoreAuth(allShops.map((shop) => ({ id: shop.id, code: shop.code })));

  for (const shop of allShops) {
    await createAccountingHeads(shop.id);
  }

  const [salesUser, serviceUser, serviceUserCity, managerUser] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { username: 'sales1' } }),
    prisma.user.findUniqueOrThrow({ where: { username: 'service1' } }),
    prisma.user.findUniqueOrThrow({ where: { username: 'service2' } }),
    prisma.user.findUniqueOrThrow({ where: { username: 'manager1' } })
  ]);

  const platformsToCreate = [
    ...Array.from({ length: 14 }).map((_, idx) => ({
      shopId: ghsShop.id,
      platformNo: idx + 1,
      name: `Platform ${String(idx + 1).padStart(2, '0')}`
    })),
    ...Array.from({ length: 25 }).map((_, idx) => ({
      shopId: ghcShop.id,
      platformNo: idx + 1,
      name: `Platform ${String(idx + 1).padStart(2, '0')}`
    }))
  ];

  await prisma.servicePlatform.createMany({
    data: platformsToCreate
  });

  const activeShop1Platform = await prisma.servicePlatform.findFirstOrThrow({
    where: { shopId: ghsShop.id, platformNo: 1 }
  });

  const customer1 = await prisma.customer.create({
    data: {
      shopId: mainStore.id,
      code: 'CUS-001',
      businessName: 'John Carter Traders',
      fullName: 'John Carter',
      phone: '0301-5550101',
      email: 'john@example.com',
      address: '101 Pine Ave',
      region: 'Main Market',
      salesManagerName: 'Main Store Sales Officer'
    }
  });

  const customer2 = await prisma.customer.create({
    data: {
      shopId: ghsShop.id,
      code: 'CUS-002',
      businessName: 'Emma Stone Autos',
      fullName: 'Emma Stone',
      phone: '0301-5550102',
      email: 'emma@example.com',
      address: '102 Pine Ave',
      region: 'Service Zone',
      salesManagerName: 'GHS Service Manager'
    }
  });

  await prisma.customer.create({
    data: {
      shopId: mhShop.id,
      code: 'CUS-003',
      businessName: 'Liam Ford Wholesale',
      fullName: 'Liam Ford',
      phone: '0301-5550103',
      email: 'liam@example.com',
      address: '1 Sunset Blvd',
      region: 'Wholesale Corridor',
      salesManagerName: 'MH Shop Sales Officer'
    }
  });

  await prisma.customer.create({
    data: {
      shopId: ghcShop.id,
      code: 'CUS-004',
      businessName: 'Noah Khan Center',
      fullName: 'Noah Khan',
      phone: '0301-5550104',
      email: 'noah@example.com',
      address: '25 Workshop Ave',
      region: 'City Center',
      salesManagerName: 'GHC Service Manager'
    }
  });

  const supplier1 = await prisma.supplier.create({
    data: {
      shopId: mainStore.id,
      code: 'SUP-001',
      name: 'Prime Auto Parts LLC',
      phone: '+13035550101',
      email: 'supply@primeauto.com'
    }
  });

  await prisma.supplier.create({
    data: {
      shopId: mhShop.id,
      code: 'SUP-002',
      name: 'West Supply Depot',
      phone: '+13035550102',
      email: 'orders@westsupply.com'
    }
  });

  const catSparePartsMain = await prisma.partCategory.create({
    data: { shopId: mainStore.id, name: 'SpareParts', description: 'Motorcycle spare parts and consumables' }
  });

  const catSparePartsMh = await prisma.partCategory.create({
    data: { shopId: mhShop.id, name: 'SpareParts', description: 'Motorcycle spare parts and consumables' }
  });

  const catServiceGhs = await prisma.partCategory.create({
    data: { shopId: ghsShop.id, name: 'Service', description: 'Service related stock and consumables' }
  });

  const catServiceGhc = await prisma.partCategory.create({
    data: { shopId: ghcShop.id, name: 'Service', description: 'Service related stock and consumables' }
  });

  const oilFilter = await prisma.part.create({
    data: {
      shopId: mainStore.id,
      categoryId: catSparePartsMain.id,
      code: 'FLT-001',
      name: 'Oil Filter Premium',
      purchasePrice: 10,
      salePrice: 18,
      wholesalePrice: 16,
      applicableModels: [],
      warrantyApplicable: true,
      warrantyMonths: 6,
      reorderLevel: 15,
      isOnline: true
    }
  });

  const airFilter = await prisma.part.create({
    data: {
      shopId: mainStore.id,
      categoryId: catSparePartsMain.id,
      code: 'FLT-002',
      name: 'Air Filter Standard',
      purchasePrice: 9,
      salePrice: 16,
      wholesalePrice: 14,
      applicableModels: ['CD70', 'CD70 DREAM', 'PRIDOR'],
      warrantyApplicable: false,
      warrantyMonths: 0,
      reorderLevel: 20,
      isOnline: true
    }
  });

  const engineOil = await prisma.part.create({
    data: {
      shopId: mainStore.id,
      categoryId: catSparePartsMain.id,
      code: 'OIL-001',
      name: 'Synthetic Engine Oil 5W30',
      purchasePrice: 25,
      salePrice: 40,
      wholesalePrice: 36,
      applicableModels: [],
      warrantyApplicable: false,
      warrantyMonths: 0,
      reorderLevel: 10,
      isOnline: true
    }
  });

  const tyre = await prisma.part.create({
    data: {
      shopId: mhShop.id,
      categoryId: catSparePartsMh.id,
      code: 'TYR-001',
      name: 'All Season Tyre 16"',
      purchasePrice: 60,
      salePrice: 95,
      wholesalePrice: 88,
      applicableModels: ['CG150', 'CB150F'],
      warrantyApplicable: true,
      warrantyMonths: 12,
      reorderLevel: 8,
      isOnline: true
    }
  });

  const oilFilterWest = await prisma.part.create({
    data: {
      shopId: mhShop.id,
      categoryId: catSparePartsMh.id,
      code: 'FLT-001',
      name: 'Oil Filter Premium',
      purchasePrice: 11,
      salePrice: 19,
      wholesalePrice: 17,
      applicableModels: ['CG125', 'CG125S', 'CB125F'],
      warrantyApplicable: true,
      warrantyMonths: 6,
      reorderLevel: 10,
      isOnline: true
    }
  });

  const serviceFilterGhs = await prisma.part.create({
    data: {
      shopId: ghsShop.id,
      categoryId: catServiceGhs.id,
      code: 'SVC-FLT-001',
      name: 'Service Air Filter',
      purchasePrice: 8,
      salePrice: 18,
      wholesalePrice: 18,
      applicableModels: ['CG125', 'CB125F'],
      warrantyApplicable: true,
      warrantyMonths: 3,
      reorderLevel: 20,
      isOnline: false
    }
  });

  await prisma.part.create({
    data: {
      shopId: ghcShop.id,
      categoryId: catServiceGhc.id,
      code: 'SVC-FLT-001',
      name: 'Service Air Filter',
      purchasePrice: 8,
      salePrice: 19,
      wholesalePrice: 19,
      applicableModels: [],
      warrantyApplicable: true,
      warrantyMonths: 3,
      reorderLevel: 25,
      isOnline: false
    }
  });

  // Global policy: all parts are warranty applicable.
  await prisma.part.updateMany({
    where: { warrantyApplicable: false },
    data: { warrantyApplicable: true }
  });

  await prisma.part.updateMany({
    where: { warrantyMonths: { lt: 3 } },
    data: { warrantyMonths: 3 }
  });

  const mainStoreCategoryIds = new Map<string, string>([['SpareParts', catSparePartsMain.id]]);
  const extraMainStoreStocks: Array<{ shopId: string; partId: string; quantity: number }> = [];

  for (const seedPart of MAIN_STORE_MOTORCYCLE_PARTS) {
    const wholesalePrice = seedPart.wholesalePrice ?? deriveWholesalePrice(seedPart.salePrice, seedPart.purchasePrice);
    const createdPart = await prisma.part.create({
      data: {
        shopId: mainStore.id,
        categoryId: mainStoreCategoryIds.get('SpareParts')!,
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
      }
    });

    extraMainStoreStocks.push({
      shopId: mainStore.id,
      partId: createdPart.id,
      quantity: seedPart.openingQty
    });
  }

  const initialStocks = [
    { shopId: mainStore.id, partId: oilFilter.id, quantity: 60 },
    { shopId: mainStore.id, partId: airFilter.id, quantity: 80 },
    { shopId: mainStore.id, partId: engineOil.id, quantity: 40 },
    { shopId: mhShop.id, partId: tyre.id, quantity: 25 },
    { shopId: mhShop.id, partId: oilFilterWest.id, quantity: 35 },
    { shopId: ghsShop.id, partId: serviceFilterGhs.id, quantity: 45 },
    ...extraMainStoreStocks
  ];

  for (const stock of initialStocks) {
    await prisma.inventoryStock.create({
      data: {
        ...stock,
        reserved: 0
      }
    });

    await prisma.inventoryTransaction.create({
      data: {
        shopId: stock.shopId,
        partId: stock.partId,
        txnType: 'INITIAL_STOCK',
        quantity: stock.quantity,
        referenceType: 'SEED',
        notes: 'Seed opening stock',
        createdById: salesUser.id
      }
    });
  }

  const purchaseOrder = await prisma.purchaseOrder.create({
    data: {
      shopId: mainStore.id,
      supplierId: supplier1.id,
      orderNo: 'PO-000001',
      status: 'RECEIVED',
      orderDate: dayjs().subtract(7, 'day').toDate(),
      receivedDate: dayjs().subtract(6, 'day').toDate(),
      totalAmount: 950,
      notes: 'Restock for service week',
      createdById: salesUser.id,
      items: {
        create: [
          {
            partId: oilFilter.id,
            quantity: 20,
            unitCost: 10,
            lineTotal: 200,
            receivedQty: 20
          },
          {
            partId: engineOil.id,
            quantity: 30,
            unitCost: 25,
            lineTotal: 750,
            receivedQty: 30
          }
        ]
      }
    },
    include: { items: true }
  });

  for (const item of purchaseOrder.items) {
    await prisma.inventoryStock.update({
      where: {
        shopId_partId: {
          shopId: mainStore.id,
          partId: item.partId
        }
      },
      data: { quantity: { increment: item.receivedQty } }
    });

    await prisma.inventoryTransaction.create({
      data: {
        shopId: mainStore.id,
        partId: item.partId,
        txnType: 'PURCHASE_IN',
        quantity: item.receivedQty,
        referenceType: 'PurchaseOrder',
        referenceId: purchaseOrder.id,
        createdById: salesUser.id
      }
    });
  }

  const sale = await prisma.sale.create({
    data: {
      shopId: mainStore.id,
      invoiceNo: 'INV-000001',
      customerId: customer1.id,
      saleDate: dayjs().subtract(2, 'day').toDate(),
      status: 'CONFIRMED',
      subTotal: 98,
      discountTotal: 8,
      taxTotal: 0,
      netTotal: 90,
      paidTotal: 90,
      dueTotal: 0,
      notes: 'Counter sale',
      createdById: salesUser.id,
      items: {
        create: [
          {
            partId: oilFilter.id,
            description: oilFilter.name,
            quantity: 1,
            unitPrice: 18,
            discount: 0,
            lineTotal: 18,
            warrantyMonths: 6
          },
          {
            partId: engineOil.id,
            description: engineOil.name,
            quantity: 2,
            unitPrice: 40,
            discount: 4,
            lineTotal: 76,
            warrantyMonths: 0
          }
        ]
      }
    },
    include: { items: true }
  });

  for (const item of sale.items) {
    if (!item.partId) {
      continue;
    }

    await prisma.inventoryStock.update({
      where: {
        shopId_partId: {
          shopId: mainStore.id,
          partId: item.partId
        }
      },
      data: { quantity: { decrement: item.quantity } }
    });

    await prisma.inventoryTransaction.create({
      data: {
        shopId: mainStore.id,
        partId: item.partId,
        txnType: 'SALE_OUT',
        quantity: item.quantity,
        referenceType: 'Sale',
        referenceId: sale.id,
        createdById: salesUser.id
      }
    });
  }

  const saleWarranty = await prisma.warranty.create({
    data: {
      shopId: mainStore.id,
      customerId: customer1.id,
      saleId: sale.id,
      saleItemId: sale.items[0].id,
      partId: oilFilter.id,
      startDate: sale.saleDate,
      endDate: dayjs(sale.saleDate).add(6, 'month').toDate(),
      notes: 'Auto warranty from sale invoice INV-000001'
    }
  });

  await prisma.financialTransaction.createMany({
    data: [
      {
        shopId: mainStore.id,
        transactionNo: 'TRX-000001',
        transactionDate: sale.saleDate,
        accountHeadId: (await prisma.accountHead.findFirstOrThrow({ where: { shopId: mainStore.id, code: 'SALES' } })).id,
        source: 'SALE',
        sourceRefId: sale.id,
        description: 'Sales invoice INV-000001',
        direction: 'CREDIT',
        amount: 90,
        createdById: salesUser.id
      },
      {
        shopId: mainStore.id,
        transactionNo: 'TRX-000002',
        transactionDate: purchaseOrder.receivedDate ?? new Date(),
        accountHeadId: (await prisma.accountHead.findFirstOrThrow({ where: { shopId: mainStore.id, code: 'PURCHASE' } })).id,
        source: 'PURCHASE',
        sourceRefId: purchaseOrder.id,
        description: 'Purchase receipt PO-000001',
        direction: 'DEBIT',
        amount: 950,
        createdById: salesUser.id
      }
    ]
  });

  const serviceType = await prisma.serviceType.create({
    data: {
      shopId: ghsShop.id,
      name: 'Periodic Maintenance',
      description: 'Routine service package',
      basePrice: 35
    }
  });

  const booking = await prisma.serviceBooking.create({
    data: {
      shopId: ghsShop.id,
      bookingNo: 'BK-000001',
      customerId: customer2.id,
      serviceTypeId: serviceType.id,
      vehicleType: 'Motorcycle',
      vehicleMake: 'Honda',
      vehicleModel: 'CB125F',
      vehicleYear: 2022,
      vehicleRegistrationNo: 'LEA-1234',
      vehicleChassisNo: 'CHS-EMMA-0001',
      odometerKm: 15840,
      fuelLevel: 'Half',
      preferredDate: dayjs().add(1, 'day').toDate(),
      status: 'CONFIRMED',
      notes: 'Customer requested early morning slot',
      source: 'ONLINE',
      createdById: serviceUser.id
    }
  });

  const serviceJob = await prisma.serviceJob.create({
    data: {
      shopId: ghsShop.id,
      jobNo: 'JOB-000001',
      bookingId: booking.id,
      customerId: customer2.id,
      serviceTypeId: serviceType.id,
      vehicleType: booking.vehicleType,
      vehicleMake: booking.vehicleMake,
      vehicleModel: booking.vehicleModel,
      vehicleYear: booking.vehicleYear,
      vehicleRegistrationNo: booking.vehicleRegistrationNo,
      vehicleChassisNo: booking.vehicleChassisNo,
      odometerKm: booking.odometerKm,
      fuelLevel: booking.fuelLevel,
      assignedToId: serviceUser.id,
      platformId: activeShop1Platform.id,
      status: ServiceJobStatus.IN_PROGRESS,
      customerNotes: 'Please check brake noise',
      internalNotes: 'Inspect front pads',
      laborTotal: 25,
      partsTotal: 18,
      grandTotal: 43,
      createdById: serviceUser.id,
      items: {
        create: [
          {
            itemType: 'LABOR',
            description: 'Service labor',
            quantity: 1,
            unitPrice: 25,
            lineTotal: 25
          },
          {
            itemType: 'PART',
            partId: serviceFilterGhs.id,
            description: serviceFilterGhs.name,
            quantity: 1,
            unitPrice: serviceFilterGhs.salePrice,
            lineTotal: serviceFilterGhs.salePrice
          }
        ]
      }
    }
  });

  await prisma.servicePlatform.update({
    where: { id: activeShop1Platform.id },
    data: { status: 'IN_USE' }
  });

  await prisma.inventoryStock.update({
    where: {
      shopId_partId: {
        shopId: ghsShop.id,
        partId: serviceFilterGhs.id
      }
    },
    data: { quantity: { decrement: 1 } }
  });

  await prisma.inventoryTransaction.create({
    data: {
      shopId: ghsShop.id,
      partId: serviceFilterGhs.id,
      txnType: 'SERVICE_OUT',
      quantity: 1,
      referenceType: 'ServiceJob',
      referenceId: serviceJob.id,
      createdById: serviceUser.id
    }
  });

  const claim = await prisma.warrantyClaim.create({
    data: {
      warrantyId: saleWarranty.id,
      claimNo: 'WCL-000001',
      issueDescription: 'Filter performance dropped earlier than expected',
      status: 'SUBMITTED',
      createdById: serviceUser.id
    }
  });

  await prisma.warrantyClaim.update({
    where: { id: claim.id },
    data: {
      status: 'APPROVED',
      reviewNotes: 'Approved after inspection',
      reviewedById: serviceUser.id,
      reviewedAt: new Date()
    }
  });

  const employeeA = await prisma.employee.create({
    data: {
      shopId: mainStore.id,
      employeeNo: 'EMP-000001',
      fullName: 'Sarah Khan',
      phone: '+14045550101',
      email: 'sarah@bmp.local',
      department: 'Service',
      designation: 'Technician',
      basicSalary: 3200,
      joinDate: dayjs().subtract(18, 'month').toDate()
    }
  });

  const employeeB = await prisma.employee.create({
    data: {
      shopId: mainStore.id,
      employeeNo: 'EMP-000002',
      fullName: 'Daniel Reed',
      phone: '+14045550102',
      email: 'daniel@bmp.local',
      department: 'Sales',
      designation: 'Sales Executive',
      basicSalary: 2800,
      joinDate: dayjs().subtract(12, 'month').toDate()
    }
  });

  const monthStart = dayjs().startOf('month');
  for (let i = 0; i < 20; i += 1) {
    await prisma.attendance.create({
      data: {
        shopId: mainStore.id,
        employeeId: employeeA.id,
        attendanceDate: monthStart.add(i, 'day').toDate(),
        status: i % 7 === 0 ? 'LEAVE' : 'PRESENT',
        createdById: salesUser.id
      }
    });

    await prisma.attendance.create({
      data: {
        shopId: mainStore.id,
        employeeId: employeeB.id,
        attendanceDate: monthStart.add(i, 'day').toDate(),
        status: i % 5 === 0 ? 'HALF_DAY' : 'PRESENT',
        createdById: salesUser.id
      }
    });
  }

  const payrollMonth = dayjs().format('YYYY-MM');
  await prisma.payroll.createMany({
    data: [
      {
        shopId: mainStore.id,
        employeeId: employeeA.id,
        payrollMonth,
        basicSalary: employeeA.basicSalary,
        allowances: 200,
        deductions: 100,
        netSalary: 3100,
        status: 'GENERATED',
        generatedById: salesUser.id
      },
      {
        shopId: mainStore.id,
        employeeId: employeeB.id,
        payrollMonth,
        basicSalary: employeeB.basicSalary,
        allowances: 150,
        deductions: 75,
        netSalary: 2875,
        status: 'GENERATED',
        generatedById: salesUser.id
      }
    ]
  });

  const transfer = await prisma.interShopRequest.create({
    data: {
      requestNo: 'TRF-000001',
      fromShopId: mainStore.id,
      toShopId: mhShop.id,
      status: 'RECEIVED',
      requestDate: dayjs().subtract(3, 'day').toDate(),
      approvedAt: dayjs().subtract(2, 'day').toDate(),
      dispatchedAt: dayjs().subtract(2, 'day').toDate(),
      receivedAt: dayjs().subtract(1, 'day').toDate(),
      notes: 'Internal demand generated by Main Store',
      createdById: salesUser.id,
      approvedById: managerUser.id,
      dispatchedById: managerUser.id,
      receivedById: salesUser.id,
      items: {
        create: [
          {
            partId: oilFilter.id,
            quantityRequested: 6,
            quantityApproved: 6,
            quantityDispatched: 6,
            quantityReceived: 6,
            notes: 'Urgent service counter requirement'
          }
        ]
      }
    }
  });

  await prisma.inventoryStock.update({
    where: {
      shopId_partId: {
        shopId: mhShop.id,
        partId: oilFilterWest.id
      }
    },
    data: {
      quantity: {
        decrement: 6
      }
    }
  });

  await prisma.inventoryStock.update({
    where: {
      shopId_partId: {
        shopId: mainStore.id,
        partId: oilFilter.id
      }
    },
    data: {
      quantity: {
        increment: 6
      }
    }
  });

  await prisma.inventoryTransaction.createMany({
    data: [
      {
        shopId: mhShop.id,
        partId: oilFilterWest.id,
        txnType: 'TRANSFER_OUT',
        quantity: 6,
        referenceType: 'INTER_SHOP_TRANSFER',
        referenceId: transfer.id,
        notes: 'Dispatched internally to Main Store',
        createdById: managerUser.id
      },
      {
        shopId: mainStore.id,
        partId: oilFilter.id,
        txnType: 'TRANSFER_IN',
        quantity: 6,
        referenceType: 'INTER_SHOP_TRANSFER',
        referenceId: transfer.id,
        notes: 'Received from MH Shop',
        createdById: salesUser.id
      }
    ]
  });

  await prisma.onlineOrder.create({
    data: {
      shopId: mainStore.id,
      orderNo: 'WEB-000001',
      customerId: customer1.id,
      customerName: customer1.fullName,
      customerPhone: customer1.phone,
      customerEmail: customer1.email,
      shippingAddress: customer1.address,
      status: 'NEW',
      totalAmount: 56,
      items: {
        create: [
          {
            partId: oilFilter.id,
            quantity: 1,
            unitPrice: 18,
            lineTotal: 18
          },
          {
            partId: airFilter.id,
            quantity: 2,
            unitPrice: 19,
            lineTotal: 38
          }
        ]
      }
    }
  });

  await prisma.integrationConfig.create({
    data: {
      shopId: mainStore.id,
      provider: 'SHOPIFY',
      storeName: 'BMP Demo Store',
      baseUrl: 'https://example-shop.myshopify.com',
      accessToken: 'demo_token',
      isActive: true
    }
  });

  await prisma.sMSLog.createMany({
    data: [
      {
        shopId: mainStore.id,
        customerId: customer1.id,
        phone: customer1.phone,
        message: 'Welcome to BMP service platform',
        triggerEvent: 'WELCOME',
        status: 'SENT',
        sentAt: new Date()
      },
      {
        shopId: mainStore.id,
        customerId: customer2.id,
        phone: customer2.phone,
        message: 'Your service booking BK-000001 is confirmed',
        triggerEvent: 'SERVICE_BOOKING_CONFIRMED',
        status: 'SENT',
        sentAt: new Date()
      }
    ]
  });

  await prisma.auditLog.create({
    data: {
      shopId: mainStore.id,
      userId: salesUser.id,
      action: 'SEED',
      entity: 'Database',
      details: { message: 'Seed completed with demo business data' }
    }
  });

  console.log('Seed completed successfully');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
