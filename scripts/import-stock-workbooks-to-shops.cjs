const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const XLSX = require('xlsx');
const { PrismaClient, InventoryTxnType } = require('@prisma/client');

const prisma = new PrismaClient();

const BACKUP_DIR = '/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/tmp/backups';
const IMPORT_DIR = '/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/tmp/imports';
const CATEGORY_NAME = 'PART';
const LABOUR_REGEX = /LABOUR/i;

const IMPORTS = [
  {
    shopCode: 'MAIN',
    file: '/Users/hamzamushtaq/Downloads/STOCK VALUE 9-april-2026.xlsx'
  },
  {
    shopCode: 'GHC',
    file: '/Users/hamzamushtaq/Downloads/Stock Value 09-04-26 GHC.xlsx'
  },
  {
    shopCode: 'GHS',
    file: '/Users/hamzamushtaq/Downloads/Stock Value 09-04-26 GHS.xlsx'
  }
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function timestampLabel() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function normalizeText(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ');
}

function normalizeShelf(value) {
  const raw = normalizeText(value);
  if (!raw) return null;
  const parts = raw
    .split(/[\n,;|]+/)
    .map((segment) => normalizeText(segment))
    .filter(Boolean);
  return parts.length ? Array.from(new Set(parts)).join(' | ') : null;
}

function parseModels(value) {
  const raw = normalizeText(value);
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(/[\/,.;]+/)
        .map((token) => normalizeText(token))
        .filter(Boolean)
    )
  );
}

function parseDecimal(value) {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return '0.00';
  return parsed.toFixed(2);
}

function parseInteger(value) {
  const parsed = Number(value ?? 0);
  if (!Number.isFinite(parsed)) return 0;
  return Math.trunc(parsed);
}

function safeCode(originalCode, index, total) {
  if (total === 1) return originalCode;
  return `${originalCode}-${String(index + 1).padStart(2, '0')}`;
}

function isLabourRow(row) {
  return LABOUR_REGEX.test(String(row.PartName || '')) || LABOUR_REGEX.test(String(row.Description || ''));
}

function readWorkbook(file) {
  const workbook = XLSX.readFile(file);
  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(worksheet, { defval: '' });
}

function prepareRows(rows) {
  const labourRows = [];
  const partRows = [];

  rows.forEach((rawRow, index) => {
    const row = {
      rowNo: index + 2,
      originalCode: normalizeText(rawRow.PartCode),
      name: normalizeText(rawRow.PartName),
      description: normalizeText(rawRow.Description),
      model: normalizeText(rawRow.Model),
      shelf: normalizeShelf(rawRow.Shelf),
      costPrice: parseDecimal(rawRow.CostPrice),
      salePrice: parseDecimal(rawRow.SalePrice),
      stockQtyRaw: parseInteger(rawRow.StockQty),
      applicableModels: parseModels(rawRow.Model)
    };

    if (!row.originalCode || !row.name) return;

    if (isLabourRow(rawRow)) {
      labourRows.push(row);
    } else {
      partRows.push(row);
    }
  });

  const byCode = new Map();
  for (const row of partRows) {
    if (!byCode.has(row.originalCode)) byCode.set(row.originalCode, []);
    byCode.get(row.originalCode).push(row);
  }

  const duplicateGroups = [];
  const preparedParts = [];
  for (const [code, group] of byCode.entries()) {
    if (group.length > 1) {
      duplicateGroups.push({
        originalCode: code,
        rowNumbers: group.map((row) => row.rowNo),
        importedCodes: group.map((_, index) => safeCode(code, index, group.length))
      });
    }

    group.forEach((row, index) => {
      const importedCode = safeCode(code, index, group.length);
      const clampedQty = Math.max(0, row.stockQtyRaw);
      preparedParts.push({
        ...row,
        importedCode,
        uniquePartId: importedCode,
        quantity: clampedQty,
        stockWasClamped: row.stockQtyRaw < 0
      });
    });
  }

  const labourSummary = new Map();
  for (const row of labourRows) {
    const key = row.name.toUpperCase();
    const existing = labourSummary.get(key) || {
      name: row.name,
      basePrice: 0,
      models: new Map(),
      sourceRows: []
    };
    existing.basePrice = Math.max(existing.basePrice, Number(row.salePrice));
    row.applicableModels.forEach((model) => {
      const nextPrice = Math.max(Number(existing.models.get(model) ?? 0), Number(row.salePrice));
      existing.models.set(model, nextPrice);
    });
    existing.sourceRows.push({ rowNo: row.rowNo, code: row.originalCode, model: row.model, price: row.salePrice });
    labourSummary.set(key, existing);
  }

  return {
    preparedParts,
    duplicateGroups,
    labourRows,
    labourTypes: Array.from(labourSummary.values()).map((entry) => ({
      name: entry.name,
      basePrice: entry.basePrice.toFixed(2),
      modelPrices: Array.from(entry.models.entries()).map(([vehicleModel, price]) => ({
        vehicleModel,
        price: Number(price).toFixed(2)
      })),
      sourceRows: entry.sourceRows
    }))
  };
}

async function backupShop(shop) {
  return {
    shop,
    exportedAt: new Date().toISOString(),
    parts: await prisma.part.findMany({ where: { shopId: shop.id } }),
    partCategories: await prisma.partCategory.findMany({ where: { shopId: shop.id } }),
    inventoryStocks: await prisma.inventoryStock.findMany({ where: { shopId: shop.id } }),
    inventoryTransactions: await prisma.inventoryTransaction.findMany({ where: { shopId: shop.id } }),
    inventoryCostBatches: await prisma.inventoryCostBatch.findMany({ where: { shopId: shop.id } }),
    inventoryCostAllocations: await prisma.inventoryCostAllocation.findMany({ where: { shopId: shop.id } }),
    stockAdjustmentRequests: await prisma.stockAdjustmentRequest.findMany({ where: { shopId: shop.id } }),
    inventoryBulkImportRequests: await prisma.inventoryBulkImportRequest.findMany({ where: { shopId: shop.id } }),
    deleteRequestsWithPart: await prisma.deleteRequest.findMany({
      where: { shopId: shop.id, partId: { not: null } }
    }),
    serviceTypes: await prisma.serviceType.findMany({ where: { shopId: shop.id } }),
    serviceTypeModelPrices: await prisma.serviceTypeModelPrice.findMany({
      where: { serviceType: { shopId: shop.id } }
    })
  };
}

async function importForShop(config) {
  const shop = await prisma.shop.findFirst({
    where: { code: config.shopCode },
    select: { id: true, code: true, name: true, supportsServices: true }
  });
  if (!shop) {
    throw new Error(`Shop ${config.shopCode} not found.`);
  }

  const rows = readWorkbook(config.file);
  const prepared = prepareRows(rows);
  const backupPath = path.join(BACKUP_DIR, `shop-import-${shop.code}-${timestampLabel()}.json`);
  const mapPath = path.join(IMPORT_DIR, `shop-import-${shop.code}-${timestampLabel()}.json`);

  const countsBefore = {
    parts: await prisma.part.count({ where: { shopId: shop.id } }),
    partCategories: await prisma.partCategory.count({ where: { shopId: shop.id } }),
    inventoryStocks: await prisma.inventoryStock.count({ where: { shopId: shop.id } }),
    inventoryTransactions: await prisma.inventoryTransaction.count({ where: { shopId: shop.id } }),
    serviceTypes: await prisma.serviceType.count({ where: { shopId: shop.id } })
  };

  fs.writeFileSync(
    backupPath,
    JSON.stringify(
      {
        mode: 'shop-import',
        file: config.file,
        shop,
        countsBefore,
        backup: await backupShop(shop)
      },
      null,
      2
    )
  );

  fs.writeFileSync(
    mapPath,
    JSON.stringify(
      {
        shop,
        file: config.file,
        rows: rows.length,
        duplicateGroupCount: prepared.duplicateGroups.length,
        clampedNegativeStockRows: prepared.preparedParts.filter((row) => row.stockWasClamped).length,
        labourRowsSkippedFromParts: prepared.labourRows.length,
        duplicateGroups: prepared.duplicateGroups,
        labourTypes: prepared.labourTypes,
        importedParts: prepared.preparedParts.map((row) => ({
          rowNo: row.rowNo,
          originalCode: row.originalCode,
          importedCode: row.importedCode,
          quantity: row.quantity,
          stockWasClamped: row.stockWasClamped,
          name: row.name
        }))
      },
      null,
      2
    )
  );

  const categoryId = randomUUID();
  const importedAt = new Date();

  await prisma.$transaction(
    async (tx) => {
      await tx.inventoryCostAllocation.deleteMany({ where: { shopId: shop.id } });
      await tx.inventoryCostBatch.deleteMany({ where: { shopId: shop.id } });
      await tx.inventoryTransaction.deleteMany({ where: { shopId: shop.id } });
      await tx.inventoryStock.deleteMany({ where: { shopId: shop.id } });
      await tx.stockAdjustmentRequest.deleteMany({ where: { shopId: shop.id } });
      await tx.inventoryBulkImportRequest.deleteMany({ where: { shopId: shop.id } });
      await tx.deleteRequest.deleteMany({ where: { shopId: shop.id, partId: { not: null } } });
      await tx.part.deleteMany({ where: { shopId: shop.id } });
      await tx.partCategory.deleteMany({ where: { shopId: shop.id } });

      await tx.partCategory.create({
        data: {
          id: categoryId,
          shopId: shop.id,
          name: CATEGORY_NAME,
          description: `Imported from ${path.basename(config.file)}`
        }
      });

      const partIds = new Map();
      const stockRows = [];
      const txnRows = [];
      const costRows = [];

      for (const row of prepared.preparedParts) {
        const partId = randomUUID();
        partIds.set(row.importedCode, partId);
        await tx.part.create({
          data: {
            id: partId,
            shopId: shop.id,
            categoryId,
            code: row.importedCode,
            uniquePartId: row.uniquePartId,
            name: row.name,
            description: `Imported from ${path.basename(config.file)} | Source code ${row.originalCode}`,
            purchasePrice: row.costPrice,
            salePrice: row.salePrice,
            wholesalePrice: row.salePrice,
            masterSyncDate: importedAt,
            applicableModels: row.applicableModels,
            warrantyApplicable: true,
            warrantyMonths: 3,
            reorderLevel: 0,
            isOnline: false,
            isArchived: false
          }
        });

        stockRows.push({
          id: randomUUID(),
          shopId: shop.id,
          partId,
          quantity: row.quantity,
          reserved: 0,
          shelf: row.shelf
        });

        if (row.quantity > 0) {
          txnRows.push({
            id: randomUUID(),
            shopId: shop.id,
            partId,
            txnType: InventoryTxnType.INITIAL_STOCK,
            quantity: row.quantity,
            referenceType: 'PART_OPENING',
            referenceId: null,
            notes: `Imported from ${path.basename(config.file)} | Negative values clamped to zero`,
            createdById: null
          });

          costRows.push({
            id: randomUUID(),
            shopId: shop.id,
            partId,
            unitCost: row.costPrice,
            originalQty: row.quantity,
            remainingQty: row.quantity,
            purchasedAt: importedAt,
            purchaseDeliveryId: null,
            createdFromAllocationId: null
          });
        }
      }

      if (stockRows.length) await tx.inventoryStock.createMany({ data: stockRows });
      if (txnRows.length) await tx.inventoryTransaction.createMany({ data: txnRows });
      if (costRows.length) await tx.inventoryCostBatch.createMany({ data: costRows });

      if (shop.supportsServices) {
        for (const labourType of prepared.labourTypes) {
          const serviceType = await tx.serviceType.upsert({
            where: { shopId_name: { shopId: shop.id, name: labourType.name } },
            update: {
              basePrice: labourType.basePrice,
              description: `Imported from ${path.basename(config.file)} as labour service entry`,
              isActive: true
            },
            create: {
              shopId: shop.id,
              name: labourType.name,
              description: `Imported from ${path.basename(config.file)} as labour service entry`,
              basePrice: labourType.basePrice,
              isActive: true
            }
          });

          for (const modelPrice of labourType.modelPrices) {
            await tx.serviceTypeModelPrice.upsert({
              where: {
                serviceTypeId_vehicleModel: {
                  serviceTypeId: serviceType.id,
                  vehicleModel: modelPrice.vehicleModel
                }
              },
              update: { price: modelPrice.price },
              create: {
                serviceTypeId: serviceType.id,
                vehicleModel: modelPrice.vehicleModel,
                price: modelPrice.price
              }
            });
          }
        }
      }
    },
    { maxWait: 10_000, timeout: 120_000 }
  );

  const countsAfter = {
    parts: await prisma.part.count({ where: { shopId: shop.id } }),
    partCategories: await prisma.partCategory.count({ where: { shopId: shop.id } }),
    inventoryStocks: await prisma.inventoryStock.count({ where: { shopId: shop.id } }),
    negativeStocks: await prisma.inventoryStock.count({ where: { shopId: shop.id, quantity: { lt: 0 } } }),
    serviceTypes: await prisma.serviceType.count({ where: { shopId: shop.id } })
  };

  return {
    shop,
    file: config.file,
    backupPath,
    mapPath,
    countsBefore,
    countsAfter,
    importedParts: prepared.preparedParts.length,
    duplicateGroupCount: prepared.duplicateGroups.length,
    clampedNegativeStockRows: prepared.preparedParts.filter((row) => row.stockWasClamped).length,
    labourRowsSkippedFromParts: prepared.labourRows.length,
    labourServiceTypesApplied: shop.supportsServices ? prepared.labourTypes.length : 0
  };
}

async function main() {
  ensureDir(BACKUP_DIR);
  ensureDir(IMPORT_DIR);

  const results = [];
  for (const config of IMPORTS) {
    results.push(await importForShop(config));
  }

  console.log(JSON.stringify({ success: true, results }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
