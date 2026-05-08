const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const XLSX = require('xlsx');
const { PrismaClient, InventoryTxnType } = require('@prisma/client');

const prisma = new PrismaClient();

const IMPORT_FILE = '/Users/hamzamushtaq/Downloads/STOCK VALUE 9-april-2026.xlsx';
const BACKUP_DIR = '/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/tmp/backups';
const IMPORT_DIR = '/Users/hamzamushtaq/Documents/TESTING/Codex/business-management-platform/tmp/imports';
const MAIN_CODE = 'MAIN';
const IMPORT_NOTE = 'Full destructive reset from STOCK VALUE 9-april-2026.xlsx';
const CATEGORY_NAME = 'PART';

function timestampLabel() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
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

function safeImportedCode(originalCode, index, total) {
  if (total === 1) return originalCode;
  return `${originalCode}-${String(index + 1).padStart(2, '0')}`;
}

function toJsonFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

async function collectBackup() {
  return {
    exportedAt: new Date().toISOString(),
    importFile: IMPORT_FILE,
    parts: await prisma.part.findMany(),
    partCategories: await prisma.partCategory.findMany(),
    inventoryStocks: await prisma.inventoryStock.findMany(),
    inventoryTransactions: await prisma.inventoryTransaction.findMany(),
    inventoryCostBatches: await prisma.inventoryCostBatch.findMany(),
    inventoryCostAllocations: await prisma.inventoryCostAllocation.findMany(),
    stockAdjustmentRequests: await prisma.stockAdjustmentRequest.findMany(),
    inventoryBulkImportRequests: await prisma.inventoryBulkImportRequest.findMany(),
    deleteRequestsWithPart: await prisma.deleteRequest.findMany({
      where: { partId: { not: null } }
    }),
    interShopRequests: await prisma.interShopRequest.findMany(),
    interShopRequestItems: await prisma.interShopRequestItem.findMany(),
    purchaseOrders: await prisma.purchaseOrder.findMany(),
    purchaseOrderItems: await prisma.purchaseOrderItem.findMany(),
    purchaseDeliveries: await prisma.purchaseDelivery.findMany(),
    purchaseDeliveryItems: await prisma.purchaseDeliveryItem.findMany(),
    purchaseCancellationRequests: await prisma.purchaseCancellationRequest.findMany(),
    purchaseReturnRequests: await prisma.purchaseReturnRequest.findMany(),
    purchaseReturnRequestItems: await prisma.purchaseReturnRequestItem.findMany(),
    onlineOrderItems: await prisma.onlineOrderItem.findMany(),
    financialTransactionsPurchase: await prisma.financialTransaction.findMany({
      where: { source: 'PURCHASE' }
    }),
    saleItemsWithPart: await prisma.saleItem.findMany({
      where: { partId: { not: null } }
    }),
    serviceJobItemsWithPart: await prisma.serviceJobItem.findMany({
      where: { partId: { not: null } }
    }),
    warrantiesWithPart: await prisma.warranty.findMany({
      where: { partId: { not: null } }
    })
  };
}

function buildImportRows(rows) {
  const grouped = new Map();

  rows.forEach((row, index) => {
    const originalCode = normalizeText(row.PartCode);
    const name = normalizeText(row.PartName);
    if (!originalCode || !name) {
      return;
    }

    if (!grouped.has(originalCode)) grouped.set(originalCode, []);
    grouped.get(originalCode).push({
      rowNo: index + 2,
      originalCode,
      name,
      model: normalizeText(row.Model),
      type: normalizeText(row.Type || CATEGORY_NAME) || CATEGORY_NAME,
      costPrice: parseDecimal(row.CostPrice),
      salePrice: parseDecimal(row.SalePrice),
      stockQty: parseInteger(row.StockQty),
      shelf: normalizeShelf(row.Shelf),
      applicableModels: parseModels(row.Model)
    });
  });

  const timestamp = new Date();
  const prepared = [];
  const duplicateGroups = [];

  for (const [code, group] of grouped.entries()) {
    if (group.length > 1) {
      duplicateGroups.push({
        originalCode: code,
        importedCodes: group.map((entry, index) => safeImportedCode(code, index, group.length)),
        rowNumbers: group.map((entry) => entry.rowNo)
      });
    }

    group.forEach((entry, index) => {
      const importedCode = safeImportedCode(code, index, group.length);
      const quantity = entry.stockQty;
      const partId = randomUUID();
      const stockId = randomUUID();
      const transactionId = quantity !== 0 ? randomUUID() : null;
      const costBatchId = quantity > 0 ? randomUUID() : null;
      const duplicateSuffixNote = group.length > 1 ? ` | Duplicate source code group ${index + 1}/${group.length}` : '';
      prepared.push({
        originalCode: code,
        importedCode,
        rowNo: entry.rowNo,
        quantity,
        partId,
        stockId,
        transactionId,
        costBatchId,
        part: {
          id: partId,
          code: importedCode,
          uniquePartId: importedCode,
          name: entry.name,
          description: `Imported from ${path.basename(IMPORT_FILE)} | Source code ${code}${duplicateSuffixNote}`,
          purchasePrice: entry.costPrice,
          salePrice: entry.salePrice,
          wholesalePrice: entry.salePrice,
          masterSyncDate: timestamp,
          applicableModels: entry.applicableModels,
          warrantyApplicable: true,
          warrantyMonths: 3,
          reorderLevel: 0,
          isOnline: false,
          isArchived: false
        },
        stock: {
          id: stockId,
          quantity,
          reserved: 0,
          shelf: entry.shelf
        },
        transaction:
          quantity === 0
            ? null
            : {
                id: transactionId,
                txnType: quantity > 0 ? InventoryTxnType.INITIAL_STOCK : InventoryTxnType.ADJUSTMENT_OUT,
                quantity: Math.abs(quantity),
                referenceType: quantity > 0 ? 'PART_OPENING' : 'RESET_IMPORT_NEGATIVE',
                referenceId: null,
                notes:
                  quantity > 0
                    ? `${IMPORT_NOTE} | Opening stock import`
                    : `${IMPORT_NOTE} | Imported negative opening balance`
              },
        costBatch:
          quantity > 0
            ? {
                id: costBatchId,
                unitCost: entry.costPrice,
                originalQty: quantity,
                remainingQty: quantity,
                purchasedAt: timestamp,
                purchaseDeliveryId: null,
                createdFromAllocationId: null
              }
            : null
      });
    });
  }

  return { prepared, duplicateGroups };
}

async function main() {
  ensureDir(BACKUP_DIR);
  ensureDir(IMPORT_DIR);

  if (!fs.existsSync(IMPORT_FILE)) {
    throw new Error(`Import file not found: ${IMPORT_FILE}`);
  }

  const workbook = XLSX.readFile(IMPORT_FILE);
  const worksheet = workbook.Sheets[workbook.SheetNames[0]];
  const rawRows = XLSX.utils.sheet_to_json(worksheet, { defval: '' });
  const { prepared, duplicateGroups } = buildImportRows(rawRows);

  if (prepared.length === 0) {
    throw new Error('No usable rows found in the import workbook.');
  }

  const mainShop = await prisma.shop.findFirst({
    where: { code: MAIN_CODE },
    select: { id: true, code: true, name: true }
  });

  if (!mainShop) {
    throw new Error(`Shop ${MAIN_CODE} not found.`);
  }

  const countsBefore = {
    parts: await prisma.part.count(),
    partCategories: await prisma.partCategory.count(),
    inventoryStocks: await prisma.inventoryStock.count(),
    inventoryTransactions: await prisma.inventoryTransaction.count(),
    interShopRequests: await prisma.interShopRequest.count(),
    interShopRequestItems: await prisma.interShopRequestItem.count(),
    purchaseOrders: await prisma.purchaseOrder.count(),
    purchaseOrderItems: await prisma.purchaseOrderItem.count(),
    purchaseDeliveries: await prisma.purchaseDelivery.count(),
    purchaseDeliveryItems: await prisma.purchaseDeliveryItem.count(),
    stockAdjustmentRequests: await prisma.stockAdjustmentRequest.count(),
    inventoryBulkImportRequests: await prisma.inventoryBulkImportRequest.count(),
    onlineOrderItems: await prisma.onlineOrderItem.count(),
    financialPurchaseTransactions: await prisma.financialTransaction.count({ where: { source: 'PURCHASE' } })
  };

  const backupPath = path.join(BACKUP_DIR, `parts-full-reset-${timestampLabel()}.json`);
  const mappingPath = path.join(IMPORT_DIR, `stock-value-9-april-2026-import-map-${timestampLabel()}.json`);

  const backup = await collectBackup();
  toJsonFile(backupPath, {
    mode: 'full-destructive-reset',
    preserveRule: 'Preserve all rows',
    mainShop,
    countsBefore,
    workbook: {
      file: IMPORT_FILE,
      sheetName: workbook.SheetNames[0],
      rawRows: rawRows.length,
      importedRows: prepared.length,
      duplicateGroupCount: duplicateGroups.length
    },
    backup
  });

  toJsonFile(mappingPath, {
    generatedAt: new Date().toISOString(),
    duplicateGroups,
    importedRows: prepared.map((row) => ({
      rowNo: row.rowNo,
      originalCode: row.originalCode,
      importedCode: row.importedCode,
      quantity: row.quantity,
      name: row.part.name
    }))
  });

  const categoryId = randomUUID();

  await prisma.$transaction(
    async (tx) => {
      await tx.inventoryCostAllocation.deleteMany();
      await tx.inventoryCostBatch.deleteMany();
      await tx.inventoryTransaction.deleteMany();
      await tx.inventoryStock.deleteMany();
      await tx.stockAdjustmentRequest.deleteMany();
      await tx.inventoryBulkImportRequest.deleteMany();
      await tx.deleteRequest.deleteMany({ where: { partId: { not: null } } });
      await tx.onlineOrderItem.deleteMany();
      await tx.purchaseDeliveryItem.deleteMany();
      await tx.purchaseDelivery.deleteMany();
      await tx.purchaseReturnRequestItem.deleteMany();
      await tx.purchaseReturnRequest.deleteMany();
      await tx.purchaseCancellationRequest.deleteMany();
      await tx.purchaseOrderItem.deleteMany();
      await tx.financialTransaction.deleteMany({ where: { source: 'PURCHASE' } });
      await tx.purchaseOrder.deleteMany();
      await tx.interShopRequestItem.deleteMany();
      await tx.interShopRequest.deleteMany();
      await tx.part.deleteMany();
      await tx.partCategory.deleteMany();

      await tx.partCategory.create({
        data: {
          id: categoryId,
          shopId: mainShop.id,
          name: CATEGORY_NAME,
          description: `Imported from ${path.basename(IMPORT_FILE)}`
        }
      });

      await tx.part.createMany({
        data: prepared.map((row) => ({
          id: row.part.id,
          shopId: mainShop.id,
          categoryId,
          code: row.part.code,
          uniquePartId: row.part.uniquePartId,
          name: row.part.name,
          description: row.part.description,
          purchasePrice: row.part.purchasePrice,
          salePrice: row.part.salePrice,
          wholesalePrice: row.part.wholesalePrice,
          masterSyncDate: row.part.masterSyncDate,
          applicableModels: row.part.applicableModels,
          warrantyApplicable: row.part.warrantyApplicable,
          warrantyMonths: row.part.warrantyMonths,
          reorderLevel: row.part.reorderLevel,
          isOnline: row.part.isOnline,
          isArchived: row.part.isArchived
        }))
      });

      await tx.inventoryStock.createMany({
        data: prepared.map((row) => ({
          id: row.stock.id,
          shopId: mainShop.id,
          partId: row.part.id,
          quantity: row.stock.quantity,
          reserved: row.stock.reserved,
          shelf: row.stock.shelf
        }))
      });

      const transactions = prepared
        .filter((row) => row.transaction)
        .map((row) => ({
          id: row.transaction.id,
          shopId: mainShop.id,
          partId: row.part.id,
          txnType: row.transaction.txnType,
          quantity: row.transaction.quantity,
          referenceType: row.transaction.referenceType,
          referenceId: row.transaction.referenceId,
          notes: row.transaction.notes,
          createdById: null
        }));

      if (transactions.length > 0) {
        await tx.inventoryTransaction.createMany({ data: transactions });
      }

      const costBatches = prepared
        .filter((row) => row.costBatch)
        .map((row) => ({
          id: row.costBatch.id,
          shopId: mainShop.id,
          partId: row.part.id,
          unitCost: row.costBatch.unitCost,
          originalQty: row.costBatch.originalQty,
          remainingQty: row.costBatch.remainingQty,
          purchasedAt: row.costBatch.purchasedAt,
          purchaseDeliveryId: row.costBatch.purchaseDeliveryId,
          createdFromAllocationId: row.costBatch.createdFromAllocationId
        }));

      if (costBatches.length > 0) {
        await tx.inventoryCostBatch.createMany({ data: costBatches });
      }
    },
    {
      maxWait: 10_000,
      timeout: 120_000
    }
  );

  const countsAfter = {
    parts: await prisma.part.count(),
    partCategories: await prisma.partCategory.count(),
    inventoryStocks: await prisma.inventoryStock.count(),
    inventoryTransactions: await prisma.inventoryTransaction.count(),
    interShopRequests: await prisma.interShopRequest.count(),
    purchaseOrders: await prisma.purchaseOrder.count(),
    onlineOrderItems: await prisma.onlineOrderItem.count()
  };

  console.log(
    JSON.stringify(
      {
        success: true,
        mainShop,
        backupPath,
        mappingPath,
        countsBefore,
        countsAfter,
        importedRows: prepared.length,
        duplicateGroupCount: duplicateGroups.length,
        duplicateRowsPreserved: duplicateGroups.reduce((sum, group) => sum + group.importedCodes.length, 0)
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
