import {
  FinancialSource,
  InventoryBulkImportRequestStatus,
  InventoryAdjustmentType,
  InventoryTxnType,
  Prisma,
  ScrapEntryType,
  ScrapMetricUnit,
  StockAdjustmentRequestStatus
} from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import {
  normalizeApplicableModels,
  toCanonicalVehicleModel,
  VEHICLE_MODELS
} from '../../constants/vehicle-models.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';

const MAIN_PRICE_MASTER_SHOP_CODE = 'MAIN';

const categorySchema = z.object({
  shopId: z.string().uuid(),
  name: z.string().min(2),
  description: z.string().optional()
});

const partsQuerySchema = z.object({
  shopId: z.string().uuid(),
  vehicleModel: z.string().optional(),
  query: z.string().trim().max(120).optional(),
  includeArchived: z.coerce.boolean().optional()
});

const partSchema = z.object({
  shopId: z.string().uuid(),
  categoryId: z.string().uuid(),
  code: z.string().min(2),
  name: z.string().min(2),
  shelf: z.string().trim().max(180).optional(),
  description: z.string().optional(),
  purchasePrice: z.coerce.number().nonnegative(),
  salePrice: z.coerce.number().nonnegative(),
  wholesalePrice: z.coerce.number().nonnegative().optional(),
  applicableModels: z.array(z.string().min(1)).optional().default([]),
  warrantyApplicable: z.boolean().default(true),
  warrantyMonths: z.coerce.number().int().nonnegative().default(3),
  reorderLevel: z.coerce.number().int().nonnegative().default(0),
  isOnline: z.boolean().default(false),
  openingStock: z.coerce.number().int().optional().default(0),
  masterSyncFields: z.array(z.enum(['PRICE', 'NAME', 'DATE'])).optional()
});

const partCreateSchema = partSchema.extend({
  openingStockNote: z.string().trim().max(250).optional()
});

const adjustmentSchema = z.object({
  shopId: z.string().uuid(),
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  adjustmentType: z.enum(['IN', 'OUT']),
  notes: z.string().optional()
});

const partHistoryQuerySchema = z.object({
  shopId: z.string().uuid()
});

const partDeleteRequestSchema = z.object({
  reason: z.string().trim().min(5).max(400)
});

const deleteRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED']).optional()
});

const stockAdjustmentRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.nativeEnum(StockAdjustmentRequestStatus).optional()
});

const bulkImportRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.nativeEnum(InventoryBulkImportRequestStatus).optional()
});

const scrapDashboardQuerySchema = z.object({
  shopId: z.string().uuid()
});

const scrapCategorySchema = z.object({
  shopId: z.string().uuid(),
  name: z.string().trim().min(2).max(80),
  metricUnit: z.nativeEnum(ScrapMetricUnit),
  defaultRate: z.coerce.number().nonnegative().optional().default(0)
});

const scrapEntrySchema = z.object({
  shopId: z.string().uuid(),
  scrapCategoryId: z.string().uuid(),
  entryType: z.nativeEnum(ScrapEntryType),
  quantity: z.coerce.number().positive(),
  quotedRate: z.coerce.number().nonnegative().optional(),
  approximate: z.boolean().optional().default(false),
  sourceLabel: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
  modelSnapshot: z.string().trim().max(120).optional(),
  partId: z.string().uuid().optional()
});

const ahlImportHistoryQuerySchema = z.object({
  shopId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10)
});

const deleteRequestReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewNotes: z.string().trim().max(500).optional()
});

const partBulkImportSchema = z.object({
  shopId: z.string().uuid(),
  csvContent: z.string().min(1)
});

const ahlPriceListRowSchema = z.object({
  rowNo: z.coerce.number().int().positive().optional(),
  partCode: z.string().trim().min(2),
  partName: z.string().trim().min(2),
  model: z.string().trim().optional().default(''),
  qtySlab: z.string().trim().optional().default(''),
  dealerPrice: z.coerce.number().nonnegative(),
  mrp: z.coerce.number().nonnegative()
});

const ahlPriceListImportSchema = z.object({
  shopId: z.string().uuid(),
  rows: z.array(ahlPriceListRowSchema).min(1)
});

const PART_BULK_COLUMNS = [
  'part_code',
  'part_name',
  'purchase_price',
  'sale_price',
  'wholesale_price',
  'reorder_level',
  'warranty_applicable',
  'warranty_months',
  'is_online',
  'stock_quantity',
  'applicable_models',
  'description'
] as const;

type PartBulkColumn = (typeof PART_BULK_COLUMNS)[number];

interface PartBulkRow {
  rowNo: number;
  partCode: string;
  partName?: string;
  purchasePrice?: number;
  salePrice?: number;
  wholesalePrice?: number;
  reorderLevel?: number;
  warrantyApplicable?: boolean;
  warrantyMonths?: number;
  isOnline?: boolean;
  stockQuantity?: number;
  applicableModels?: string[];
  description?: string;
}

function normalizeShelfValue(value?: string | null) {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }

  const parts = raw
    .split(/[\n,;|]+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  return Array.from(new Set(parts)).join(' | ');
}

interface PartImportPlan {
  rowNo: number;
  partId: string;
  partCode: string;
  partData: Prisma.PartUpdateInput;
  stockTarget?: number;
}

interface PreparedPartBulkImport {
  parsedRows: PartBulkRow[];
  importPlans: PartImportPlan[];
  unchangedRows: number;
}

interface AhlPriceListRow {
  rowNo?: number;
  partCode: string;
  partName: string;
  model?: string;
  qtySlab?: string;
  dealerPrice: number;
  mrp: number;
}

type MasterSyncField = 'PRICE' | 'NAME' | 'DATE';

const MIN_PART_WARRANTY_MONTHS = 3;
const AHL_IMPORT_CATEGORY_NAME = 'AHL Price List Parts';
const STOCK_ADJUSTMENT_REQUEST_PREFIX = 'SAR';
const BULK_IMPORT_REQUEST_PREFIX = 'BIR';
const MAX_CODE_RETRIES = 12;
const INVENTORY_IN_TXN_TYPES = new Set<InventoryTxnType>([
  InventoryTxnType.PURCHASE_IN,
  InventoryTxnType.PURCHASE_RECEIVE,
  InventoryTxnType.ADJUSTMENT_IN,
  InventoryTxnType.TRANSFER_IN,
  InventoryTxnType.INITIAL_STOCK,
  InventoryTxnType.RETURN_IN
]);

function getInventoryTxnDirection(txnType: InventoryTxnType): 'IN' | 'OUT' {
  return INVENTORY_IN_TXN_TYPES.has(txnType) ? 'IN' : 'OUT';
}

function isStockAdjustmentRequestNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('requestNo');
  }

  if (typeof target === 'string') {
    return target.includes('requestNo');
  }

  return false;
}

function isBulkImportRequestNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('requestNo');
  }

  if (typeof target === 'string') {
    return target.includes('requestNo');
  }

  return false;
}

function formatUserName(user?: { fullName?: string | null; username?: string | null } | null) {
  return user?.fullName?.trim() || user?.username?.trim() || null;
}

function formatCustomerName(customer?: { businessName?: string | null; fullName?: string | null } | null) {
  if (!customer) {
    return null;
  }

  const businessName = customer.businessName?.trim();
  if (businessName) {
    return businessName;
  }

  const fullName = customer.fullName?.trim();
  return fullName || null;
}

function formatMoney(value: Prisma.Decimal | number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

function normalizeMasterSyncFields(fields?: MasterSyncField[]) {
  return Array.from(new Set((fields ?? []).filter(Boolean)));
}

async function assertUniquePartCode(shopId: string, code: string, excludeId?: string) {
  const normalizedCode = code.trim();
  if (!normalizedCode) {
    return normalizedCode;
  }

  const existing = await prisma.part.findFirst({
    where: {
      shopId,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      code: {
        equals: normalizedCode,
        mode: Prisma.QueryMode.insensitive
      }
    },
    select: {
      id: true,
      code: true,
      name: true
    }
  });

  if (existing) {
    throw new HttpError(409, `ERROR: Part Code ${existing.code} is already assigned to ${existing.name} in this shop.`);
  }

  return normalizedCode;
}

async function assertMainStoreEntity(shopId: string, actionDescription = 'This action') {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { code: true }
  });

  if (shop?.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
    throw new HttpError(403, `${actionDescription} is allowed only in MAIN Store.`);
  }
}

async function countPartHistory(partId: string) {
  const [inventoryTransactions, purchaseItems, purchaseDeliveries, saleItems, serviceItems, warranties, onlineItems, transferItems] =
    await Promise.all([
      prisma.inventoryTransaction.count({ where: { partId } }),
      prisma.purchaseOrderItem.count({ where: { partId } }),
      prisma.purchaseDeliveryItem.count({ where: { partId } }),
      prisma.saleItem.count({ where: { partId } }),
      prisma.serviceJobItem.count({ where: { partId } }),
      prisma.warranty.count({ where: { partId } }),
      prisma.onlineOrderItem.count({ where: { partId } }),
      prisma.interShopRequestItem.count({ where: { partId } })
    ]);

  return (
    inventoryTransactions +
    purchaseItems +
    purchaseDeliveries +
    saleItems +
    serviceItems +
    warranties +
    onlineItems +
    transferItems
  );
}

async function assertNoPendingPartDeleteRequest(partId: string) {
  const existing = await prisma.deleteRequest.findFirst({
    where: {
      partId,
      entityType: 'PART',
      status: 'REQUESTED'
    }
  });

  if (existing) {
    throw new HttpError(409, 'A product delete request is already waiting for admin approval.');
  }
}

async function generateStockAdjustmentRequestNo(db: Prisma.TransactionClient | typeof prisma, offset = 0) {
  const latest = await db.stockAdjustmentRequest.findFirst({
    where: { requestNo: { startsWith: `${STOCK_ADJUSTMENT_REQUEST_PREFIX}-` } },
    select: { requestNo: true },
    orderBy: { requestNo: 'desc' }
  });

  return nextCodeFromLatest(STOCK_ADJUSTMENT_REQUEST_PREFIX, latest?.requestNo, offset);
}

async function generateBulkImportRequestNo(db: Prisma.TransactionClient | typeof prisma, offset = 0) {
  const latest = await db.inventoryBulkImportRequest.findFirst({
    where: { requestNo: { startsWith: `${BULK_IMPORT_REQUEST_PREFIX}-` } },
    select: { requestNo: true },
    orderBy: { requestNo: 'desc' }
  });

  return nextCodeFromLatest(BULK_IMPORT_REQUEST_PREFIX, latest?.requestNo, offset);
}

function getSignedScrapQuantity(entryType: ScrapEntryType, quantity: number) {
  switch (entryType) {
    case ScrapEntryType.GENERATED:
    case ScrapEntryType.ADJUSTMENT_IN:
      return quantity;
    case ScrapEntryType.CLOSED:
    case ScrapEntryType.ADJUSTMENT_OUT:
      return quantity * -1;
    default:
      return quantity;
  }
}

async function buildScrapDashboard(shopId: string) {
  const [categories, entries] = await Promise.all([
    prisma.scrapCategory.findMany({
      where: { shopId },
      orderBy: [{ name: 'asc' }]
    }),
    prisma.scrapLedgerEntry.findMany({
      where: { shopId },
      include: {
        scrapCategory: {
          select: {
            id: true,
            name: true,
            metricUnit: true
          }
        },
        createdBy: {
          select: {
            fullName: true,
            username: true
          }
        },
        sale: {
          select: {
            invoiceNo: true
          }
        },
        serviceJob: {
          select: {
            jobNo: true,
            vehicleRegistrationNo: true
          }
        },
        part: {
          select: {
            code: true,
            name: true
          }
        }
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 200
    })
  ]);

  const categorySummary = new Map<
    string,
    {
      scrapCategoryId: string;
      name: string;
      metricUnit: ScrapMetricUnit;
      autoTrackSource: string | null;
      currentQuantity: number;
      generatedQuantity: number;
      closedQuantity: number;
      adjustmentInQuantity: number;
      adjustmentOutQuantity: number;
      approximateQuantity: number;
      totalClosedAmount: number;
      lastEntryAt: string | null;
    }
  >();

  const modelBreakdownMap = new Map<string, { scrapCategoryId: string; scrapCategoryName: string; model: string; quantity: number }>();

  for (const category of categories) {
    categorySummary.set(category.id, {
      scrapCategoryId: category.id,
      name: category.name,
      metricUnit: category.metricUnit,
      autoTrackSource: category.autoTrackSource ?? null,
      currentQuantity: 0,
      generatedQuantity: 0,
      closedQuantity: 0,
      adjustmentInQuantity: 0,
      adjustmentOutQuantity: 0,
      approximateQuantity: 0,
      totalClosedAmount: 0,
      lastEntryAt: null
    });
  }

  for (const entry of entries) {
    const summary =
      categorySummary.get(entry.scrapCategoryId) ??
      {
        scrapCategoryId: entry.scrapCategoryId,
        name: entry.scrapCategory?.name ?? 'Unknown',
        metricUnit: entry.scrapCategory?.metricUnit ?? ScrapMetricUnit.QTY,
        autoTrackSource: null,
        currentQuantity: 0,
        generatedQuantity: 0,
        closedQuantity: 0,
        adjustmentInQuantity: 0,
        adjustmentOutQuantity: 0,
        approximateQuantity: 0,
        totalClosedAmount: 0,
        lastEntryAt: null
      };

    const qty = Number(entry.quantity ?? 0);
    summary.currentQuantity += getSignedScrapQuantity(entry.entryType, qty);
    if (entry.entryType === ScrapEntryType.GENERATED) {
      summary.generatedQuantity += qty;
      if (entry.approximate) {
        summary.approximateQuantity += qty;
      }
    }
    if (entry.entryType === ScrapEntryType.CLOSED) {
      summary.closedQuantity += qty;
      summary.totalClosedAmount += Number(entry.totalAmount ?? 0);
    }
    if (entry.entryType === ScrapEntryType.ADJUSTMENT_IN) {
      summary.adjustmentInQuantity += qty;
    }
    if (entry.entryType === ScrapEntryType.ADJUSTMENT_OUT) {
      summary.adjustmentOutQuantity += qty;
    }
    if (!summary.lastEntryAt || new Date(entry.createdAt) > new Date(summary.lastEntryAt)) {
      summary.lastEntryAt = entry.createdAt.toISOString();
    }
    categorySummary.set(entry.scrapCategoryId, summary);

    if (entry.entryType === ScrapEntryType.GENERATED && entry.modelSnapshot?.trim()) {
      const mapKey = `${entry.scrapCategoryId}::${entry.modelSnapshot.trim().toUpperCase()}`;
      const existing = modelBreakdownMap.get(mapKey);
      if (existing) {
        existing.quantity += qty;
      } else {
        modelBreakdownMap.set(mapKey, {
          scrapCategoryId: entry.scrapCategoryId,
          scrapCategoryName: entry.scrapCategory?.name ?? 'Unknown',
          model: entry.modelSnapshot.trim(),
          quantity: qty
        });
      }
    }
  }

  return {
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      metricUnit: category.metricUnit,
      defaultRate: Number(category.defaultRate ?? 0),
      autoTrackSource: category.autoTrackSource ?? null,
      isActive: category.isActive
    })),
    summary: Array.from(categorySummary.values()).sort((first, second) => first.name.localeCompare(second.name)),
    modelBreakdown: Array.from(modelBreakdownMap.values()).sort((first, second) => {
      const byCategory = first.scrapCategoryName.localeCompare(second.scrapCategoryName);
      if (byCategory !== 0) {
        return byCategory;
      }
      return first.model.localeCompare(second.model);
    }),
    ledger: entries.map((entry) => ({
      id: entry.id,
      createdAt: entry.createdAt,
      entryType: entry.entryType,
      quantity: Number(entry.quantity ?? 0),
      quotedRate: entry.quotedRate == null ? null : Number(entry.quotedRate),
      totalAmount: entry.totalAmount == null ? null : Number(entry.totalAmount),
      approximate: entry.approximate,
      sourceLabel: entry.sourceLabel ?? null,
      notes: entry.notes ?? null,
      modelSnapshot: entry.modelSnapshot ?? null,
      partCodeSnapshot: entry.partCodeSnapshot ?? entry.part?.code ?? null,
      partNameSnapshot: entry.partNameSnapshot ?? entry.part?.name ?? null,
      categoryName: entry.scrapCategory?.name ?? '-',
      metricUnit: entry.scrapCategory?.metricUnit ?? ScrapMetricUnit.QTY,
      saleRef: entry.sale?.invoiceNo ?? null,
      jobRef: entry.serviceJob?.jobNo ?? null,
      regNumber: entry.serviceJob?.vehicleRegistrationNo ?? null,
      createdByName: formatUserName(entry.createdBy)
    }))
  };
}

async function propagateMainStoreMasterFields(
  tx: Prisma.TransactionClient,
  params: {
    sourceShopId: string;
    sourcePart: {
      code: string;
      name: string;
      purchasePrice: number;
      salePrice: number;
      masterSyncDate: Date | null;
    };
    fields: MasterSyncField[];
  }
) {
  const sourceShop = await tx.shop.findUnique({
    where: { id: params.sourceShopId },
    select: { code: true }
  });

  if (sourceShop?.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
    return 0;
  }

  const syncFields = normalizeMasterSyncFields(params.fields);
  if (syncFields.length === 0) {
    return 0;
  }

  const syncData: Prisma.PartUpdateManyMutationInput = {};
  if (syncFields.includes('PRICE')) {
    syncData.purchasePrice = params.sourcePart.purchasePrice;
    syncData.salePrice = params.sourcePart.salePrice;
  }
  if (syncFields.includes('NAME')) {
    syncData.name = params.sourcePart.name;
  }
  if (syncFields.includes('DATE')) {
    syncData.masterSyncDate = params.sourcePart.masterSyncDate ?? new Date();
  }

  const synced = await tx.part.updateMany({
    where: {
      shopId: { not: params.sourceShopId },
      code: params.sourcePart.code
    },
    data: syncData
  });

  return synced.count;
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replaceAll(' ', '_');
}

function escapeCsvValue(value: string | number | boolean): string {
  const text = String(value);
  if (text.includes('"') || text.includes(',') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function parseCsvRows(csvContent: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const normalized = csvContent.replaceAll('\r\n', '\n').replaceAll('\r', '\n');

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];

    if (inQuotes) {
      if (char === '"') {
        if (normalized[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      continue;
    }

    if (char === ',') {
      row.push(cell);
      cell = '';
      continue;
    }

    if (char === '\n') {
      row.push(cell);
      if (row.some((value) => value.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
      continue;
    }

    cell += char;
  }

  if (inQuotes) {
    throw new HttpError(400, 'Malformed CSV format (unclosed quote).');
  }

  row.push(cell);
  if (row.some((value) => value.trim().length > 0)) {
    rows.push(row);
  }

  if (rows.length > 0 && rows[0][0]) {
    rows[0][0] = rows[0][0].replace(/^\uFEFF/, '');
  }

  return rows;
}

function parseOptionalDecimal(value: string, rowNo: number, column: string): number | undefined {
  const normalized = value.trim();
  if (!normalized) {
    return undefined;
  }
  const numeric = Number(normalized);
  if (!Number.isFinite(numeric) || numeric < 0) {
    throw new HttpError(400, `Row ${rowNo}: ${column} must be a non-negative number.`);
  }
  return numeric;
}

function parseOptionalInt(value: string, rowNo: number, column: string): number | undefined {
  const normalized = value.trim();
  if (!normalized) {
    return undefined;
  }
  const numeric = Number(normalized);
  if (!Number.isInteger(numeric) || numeric < 0) {
    throw new HttpError(400, `Row ${rowNo}: ${column} must be a non-negative integer.`);
  }
  return numeric;
}

function parseOptionalBoolean(value: string, rowNo: number, column: string): boolean | undefined {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }
  if (['true', '1', 'yes', 'y'].includes(normalized)) {
    return true;
  }
  if (['false', '0', 'no', 'n'].includes(normalized)) {
    return false;
  }
  throw new HttpError(400, `Row ${rowNo}: ${column} must be true/false (or yes/no, 1/0).`);
}

function parseApplicableModelsCell(
  value: string,
  rowNo: number,
  column: string
): string[] | undefined {
  const normalized = value.trim();
  if (!normalized) {
    return undefined;
  }

  const tokens = normalized
    .split(/[|;,]/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const { values, invalid } = normalizeApplicableModels(tokens);
  if (invalid.length > 0) {
    throw new HttpError(
      400,
      `Row ${rowNo}: ${column} has invalid model(s): ${invalid.join(', ')}. Allowed: ${VEHICLE_MODELS.join(', ')}`
    );
  }

  return values;
}

function sameModelSet(first: string[], second: string[]): boolean {
  if (first.length !== second.length) {
    return false;
  }
  const firstSorted = [...first].sort();
  const secondSorted = [...second].sort();
  return firstSorted.every((value, index) => value === secondSorted[index]);
}

function parsePartBulkRows(csvContent: string): PartBulkRow[] {
  const records = parseCsvRows(csvContent);
  if (records.length === 0) {
    throw new HttpError(400, 'CSV is empty.');
  }

  const headerRow = records[0].map(normalizeHeader);
  if (headerRow.length === 0) {
    throw new HttpError(400, 'CSV header is missing.');
  }

  const unsupportedColumns = headerRow.filter((column) => !PART_BULK_COLUMNS.includes(column as PartBulkColumn));
  if (unsupportedColumns.length > 0) {
    throw new HttpError(400, `Unsupported column(s): ${unsupportedColumns.join(', ')}`);
  }

  const headerIndex = new Map<PartBulkColumn, number>();
  headerRow.forEach((column, index) => {
    const typedColumn = column as PartBulkColumn;
    if (headerIndex.has(typedColumn)) {
      throw new HttpError(400, `Duplicate header column: ${typedColumn}`);
    }
    headerIndex.set(typedColumn, index);
  });

  if (!headerIndex.has('part_code')) {
    throw new HttpError(400, 'CSV must include required header: part_code');
  }

  const dataRows = records.slice(1).filter((row) => row.some((cell) => cell.trim().length > 0));
  if (dataRows.length === 0) {
    throw new HttpError(400, 'CSV has no data rows.');
  }

  const getValue = (row: string[], column: PartBulkColumn) => {
    const index = headerIndex.get(column);
    if (index === undefined) {
      return '';
    }
    return (row[index] ?? '').trim();
  };

  return dataRows.map((row, index) => {
    const rowNo = index + 2;
    if (row.length > headerRow.length) {
      throw new HttpError(
        400,
        `Row ${rowNo}: column count exceeds header. Quote values that contain commas.`
      );
    }

    const partCode = getValue(row, 'part_code');
    if (!partCode) {
      throw new HttpError(400, `Row ${rowNo}: part_code is required.`);
    }

    const partName = getValue(row, 'part_name') || undefined;
    const description = getValue(row, 'description') || undefined;

    return {
      rowNo,
      partCode,
      partName,
      purchasePrice: parseOptionalDecimal(getValue(row, 'purchase_price'), rowNo, 'purchase_price'),
      salePrice: parseOptionalDecimal(getValue(row, 'sale_price'), rowNo, 'sale_price'),
      wholesalePrice: parseOptionalDecimal(getValue(row, 'wholesale_price'), rowNo, 'wholesale_price'),
      reorderLevel: parseOptionalInt(getValue(row, 'reorder_level'), rowNo, 'reorder_level'),
      warrantyApplicable: parseOptionalBoolean(
        getValue(row, 'warranty_applicable'),
        rowNo,
        'warranty_applicable'
      ),
      warrantyMonths: parseOptionalInt(getValue(row, 'warranty_months'), rowNo, 'warranty_months'),
      isOnline: parseOptionalBoolean(getValue(row, 'is_online'), rowNo, 'is_online'),
      stockQuantity: parseOptionalInt(getValue(row, 'stock_quantity'), rowNo, 'stock_quantity'),
      applicableModels: parseApplicableModelsCell(
        getValue(row, 'applicable_models'),
        rowNo,
        'applicable_models'
      ),
      description
    };
  });
}

async function preparePartBulkImport(
  db: Prisma.TransactionClient | typeof prisma,
  shopId: string,
  csvContent: string
): Promise<PreparedPartBulkImport> {
  const parsedRows = parsePartBulkRows(csvContent);

  const existingParts = await db.part.findMany({
    where: { shopId },
    include: {
      inventoryStocks: {
        where: { shopId },
        select: { quantity: true }
      }
    }
  });

  const byCode = new Map(existingParts.map((part) => [part.code.trim().toUpperCase(), part]));
  const seenCodes = new Set<string>();
  const importPlans: PartImportPlan[] = [];
  let unchangedRows = 0;

  for (const row of parsedRows) {
    const normalizedCode = row.partCode.trim().toUpperCase();
    if (seenCodes.has(normalizedCode)) {
      throw new HttpError(400, `Duplicate part_code in upload at row ${row.rowNo}: ${row.partCode}`);
    }
    seenCodes.add(normalizedCode);

    const existing = byCode.get(normalizedCode);
    if (!existing) {
      throw new HttpError(400, `Row ${row.rowNo}: part_code not found in selected shop (${row.partCode}).`);
    }

    const partData: Prisma.PartUpdateInput = {};
    if (row.partName !== undefined && row.partName !== existing.name) {
      partData.name = row.partName;
    }
    if (
      row.purchasePrice !== undefined &&
      Math.abs(Number(existing.purchasePrice) - row.purchasePrice) > 0.0001
    ) {
      partData.purchasePrice = row.purchasePrice;
    }
    if (row.salePrice !== undefined && Math.abs(Number(existing.salePrice) - row.salePrice) > 0.0001) {
      partData.salePrice = row.salePrice;
    }
    if (
      row.wholesalePrice !== undefined &&
      Math.abs(
        Number((existing as typeof existing & { wholesalePrice?: Prisma.Decimal }).wholesalePrice ?? existing.salePrice) -
          (row.wholesalePrice > 0 ? row.wholesalePrice : row.salePrice ?? Number(existing.salePrice))
      ) > 0.0001
    ) {
      partData.wholesalePrice = row.wholesalePrice > 0 ? row.wholesalePrice : row.salePrice ?? Number(existing.salePrice);
    }
    if (row.reorderLevel !== undefined && row.reorderLevel !== existing.reorderLevel) {
      partData.reorderLevel = row.reorderLevel;
    }
    if (row.applicableModels !== undefined && !sameModelSet(row.applicableModels, existing.applicableModels)) {
      partData.applicableModels = row.applicableModels;
    }
    if (!existing.warrantyApplicable) {
      partData.warrantyApplicable = true;
    }
    const requestedWarrantyMonths = row.warrantyMonths ?? existing.warrantyMonths;
    if (requestedWarrantyMonths < MIN_PART_WARRANTY_MONTHS) {
      partData.warrantyMonths = MIN_PART_WARRANTY_MONTHS;
    } else if (row.warrantyMonths !== undefined && row.warrantyMonths !== existing.warrantyMonths) {
      partData.warrantyMonths = row.warrantyMonths;
    }
    if (row.isOnline !== undefined && row.isOnline !== existing.isOnline) {
      partData.isOnline = row.isOnline;
    }
    if (row.description !== undefined && row.description !== (existing.description ?? '')) {
      partData.description = row.description;
    }

    const currentStockQty = existing.inventoryStocks[0]?.quantity;
    if (typeof currentStockQty !== 'number') {
      throw new HttpError(400, `Row ${row.rowNo}: stock record is missing for part ${row.partCode}.`);
    }
    const stockTarget = row.stockQuantity;
    const stockChanged = stockTarget !== undefined && stockTarget !== currentStockQty;
    const partChanged = Object.keys(partData).length > 0;

    if (!partChanged && !stockChanged) {
      unchangedRows += 1;
      continue;
    }

    importPlans.push({
      rowNo: row.rowNo,
      partId: existing.id,
      partCode: existing.code,
      partData,
      stockTarget
    });
  }

  return {
    parsedRows,
    importPlans,
    unchangedRows
  };
}

async function applyPreparedPartBulkImport(
  tx: Prisma.TransactionClient,
  params: {
    shopId: string;
    importPlans: PartImportPlan[];
    userId?: string;
  }
) {
  let updatedParts = 0;
  let updatedStocks = 0;

  for (const plan of params.importPlans) {
    if (Object.keys(plan.partData).length > 0) {
      const updatedPart = await tx.part.update({
        where: { id: plan.partId },
        data: plan.partData
      });

      if (plan.partData.purchasePrice !== undefined || plan.partData.salePrice !== undefined) {
        const masterSyncDate = new Date();
        await tx.part.update({
          where: { id: updatedPart.id },
          data: {
            masterSyncDate
          }
        });

        await propagateMainStoreMasterFields(tx, {
          sourceShopId: params.shopId,
          sourcePart: {
            code: updatedPart.code,
            name: updatedPart.name,
            purchasePrice: Number(updatedPart.purchasePrice),
            salePrice: Number(updatedPart.salePrice),
            masterSyncDate
          },
          fields: ['PRICE', 'DATE']
        });
      }

      updatedParts += 1;
    }

    if (plan.stockTarget === undefined) {
      continue;
    }

    const stock = await tx.inventoryStock.findUnique({
      where: { shopId_partId: { shopId: params.shopId, partId: plan.partId } }
    });

    if (!stock) {
      throw new HttpError(400, `Row ${plan.rowNo}: stock record missing for part ${plan.partCode}.`);
    }

    if (stock.quantity === plan.stockTarget) {
      continue;
    }

    const quantityDelta = plan.stockTarget - stock.quantity;
    await tx.inventoryStock.update({
      where: { shopId_partId: { shopId: params.shopId, partId: plan.partId } },
      data: { quantity: plan.stockTarget }
    });

    await tx.inventoryTransaction.create({
      data: {
        shopId: params.shopId,
        partId: plan.partId,
        txnType: quantityDelta > 0 ? InventoryTxnType.ADJUSTMENT_IN : InventoryTxnType.ADJUSTMENT_OUT,
        quantity: Math.abs(quantityDelta),
        referenceType: 'BULK_IMPORT',
        notes: `Bulk import stock sync for ${plan.partCode}: ${stock.quantity} -> ${plan.stockTarget}`,
        createdById: params.userId
      }
    });
    updatedStocks += 1;
  }

  return { updatedParts, updatedStocks };
}

function buildPartCsv(
  parts: Array<{
    code: string;
    name: string;
    purchasePrice: Prisma.Decimal;
    salePrice: Prisma.Decimal;
    wholesalePrice: Prisma.Decimal;
    reorderLevel: number;
    applicableModels: string[];
    warrantyApplicable: boolean;
    warrantyMonths: number;
    isOnline: boolean;
    description: string | null;
    inventoryStocks: Array<{ quantity: number }>;
  }>
): string {
  const lines = [PART_BULK_COLUMNS.join(',')];

  for (const part of parts) {
    const stock = part.inventoryStocks[0];
    lines.push(
      [
        part.code,
        part.name,
        Number(part.purchasePrice).toFixed(2),
        Number(part.salePrice).toFixed(2),
        Number(part.wholesalePrice).toFixed(2),
        part.reorderLevel,
        part.warrantyApplicable,
        part.warrantyMonths,
        part.isOnline,
        stock?.quantity ?? 0,
        part.applicableModels.length > 0 ? part.applicableModels.join('|') : 'ALL',
        part.description ?? ''
      ]
        .map((value) => escapeCsvValue(value))
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\n')}\n`;
}

function mapAhlModelToApplicableModels(rawModel: string | undefined) {
  const cleaned = String(rawModel ?? '').trim();
  if (!cleaned) {
    return [];
  }

  const upper = cleaned.toUpperCase();
  const guessedModels = new Set<string>();

  if (upper.includes('COMMON') || upper === 'CD' || upper.includes('CD & CG') || upper.includes('CD/CG')) {
    return [];
  }

  if (upper.includes('PRIDOR')) {
    guessedModels.add('Pridor');
  }
  if (upper.includes('CB150') || upper.includes('CB-150')) {
    guessedModels.add('CB150F');
  }
  if (upper.includes('CB125')) {
    guessedModels.add('CB125F');
  }
  if (upper.includes('CG150')) {
    guessedModels.add('CG150');
  }
  if (
    upper.includes('CG125-S') ||
    upper.includes('CG125 S') ||
    upper.includes('CHROME') ||
    upper.includes('GOLD')
  ) {
    guessedModels.add('CG125S (Chrome)/ CG125S (Gold)');
  }
  if (upper.includes('CG125') || upper.includes('CG-125') || upper.includes('CG DREAM')) {
    guessedModels.add('CG125');
  }
  if (upper.includes('CD DREAM') || upper.includes('CD70 DREAM') || upper.includes('CD-DREAM')) {
    guessedModels.add('CD70 Dream');
  }
  if (upper.includes('CD70') || upper.includes('CD-70') || upper.includes('CD100')) {
    guessedModels.add('CD70');
  }

  if (guessedModels.size === 0) {
    return [];
  }

  return normalizeApplicableModels(Array.from(guessedModels)).values;
}

function buildAhlImportDescription(row: AhlPriceListRow) {
  const details = ['AHL price list import'];
  if (row.model?.trim()) {
    details.push(`Model: ${row.model.trim()}`);
  }
  if (row.qtySlab?.trim()) {
    details.push(`Qty Slab: ${row.qtySlab.trim()}`);
  }
  return details.join(' | ');
}

export const inventoryRouter = Router();
inventoryRouter.use(authRequired);

inventoryRouter.get(
  '/categories',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const categories = await prisma.partCategory.findMany({
      where: { shopId },
      orderBy: { name: 'asc' }
    });
    res.json(categories);
  })
);

inventoryRouter.post(
  '/categories',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  requireRole(['System Admin'], 'Part category creation requires System Admin approval'),
  validateBody(categorySchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const category = await prisma.partCategory.create({ data: req.body });
    res.status(201).json(category);
  })
);

inventoryRouter.get(
  '/scrap/dashboard',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(scrapDashboardQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof scrapDashboardQuerySchema>;
    assertShopAccess(req, shopId);
    res.json(await buildScrapDashboard(shopId));
  })
);

inventoryRouter.post(
  '/scrap/categories',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(scrapCategorySchema),
  asyncHandler(async (req, res) => {
    const { shopId, name, metricUnit, defaultRate } = req.body as z.infer<typeof scrapCategorySchema>;
    assertShopAccess(req, shopId);

    const category = await prisma.scrapCategory.create({
      data: {
        shopId,
        name: name.trim(),
        metricUnit,
        defaultRate: defaultRate ?? 0
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'ScrapCategory',
      entityId: category.id,
      details: {
        name: category.name,
        metricUnit: category.metricUnit,
        defaultRate: Number(category.defaultRate ?? 0)
      }
    });

    res.status(201).json({
      id: category.id,
      name: category.name,
      metricUnit: category.metricUnit,
      defaultRate: Number(category.defaultRate ?? 0),
      autoTrackSource: category.autoTrackSource ?? null,
      isActive: category.isActive
    });
  })
);

inventoryRouter.post(
  '/scrap/entries',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(scrapEntrySchema),
  asyncHandler(async (req, res) => {
    const {
      shopId,
      scrapCategoryId,
      entryType,
      quantity,
      quotedRate,
      approximate,
      sourceLabel,
      notes,
      modelSnapshot,
      partId
    } = req.body as z.infer<typeof scrapEntrySchema>;

    assertShopAccess(req, shopId);

    const category = await prisma.scrapCategory.findUnique({
      where: { id: scrapCategoryId },
      select: {
        id: true,
        shopId: true,
        name: true,
        defaultRate: true,
        metricUnit: true
      }
    });

    if (!category || category.shopId !== shopId) {
      throw new HttpError(404, 'Scrap category not found in selected shop.');
    }

    let partSnapshot:
      | {
          id: string;
          shopId: string;
          code: string;
          name: string;
        }
      | null = null;

    if (partId) {
      partSnapshot = await prisma.part.findUnique({
        where: { id: partId },
        select: { id: true, shopId: true, code: true, name: true }
      });

      if (!partSnapshot || partSnapshot.shopId !== shopId) {
        throw new HttpError(404, 'Selected part was not found in this shop.');
      }
    }

    const numericQuantity = Number(quantity);
    const appliedRate = quotedRate == null ? Number(category.defaultRate ?? 0) : Number(quotedRate);
    const shouldStoreAmount = appliedRate > 0;
    const totalAmount = shouldStoreAmount ? Number((numericQuantity * appliedRate).toFixed(2)) : null;

    const entry = await prisma.scrapLedgerEntry.create({
      data: {
        shopId,
        scrapCategoryId: category.id,
        entryType,
        quantity: numericQuantity,
        quotedRate: shouldStoreAmount ? appliedRate : null,
        totalAmount,
        approximate,
        sourceLabel: sourceLabel?.trim() || null,
        notes: notes?.trim() || null,
        modelSnapshot: modelSnapshot?.trim() || null,
        partId: partSnapshot?.id ?? null,
        partCodeSnapshot: partSnapshot?.code ?? null,
        partNameSnapshot: partSnapshot?.name ?? null,
        createdById: req.user?.id
      },
      include: {
        scrapCategory: {
          select: {
            name: true,
            metricUnit: true
          }
        },
        createdBy: {
          select: {
            fullName: true,
            username: true
          }
        }
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'ScrapLedgerEntry',
      entityId: entry.id,
      details: {
        category: category.name,
        entryType,
        quantity: numericQuantity,
        metricUnit: category.metricUnit,
        quotedRate: shouldStoreAmount ? appliedRate : null,
        totalAmount,
        approximate,
        sourceLabel: sourceLabel?.trim() || null,
        partCode: partSnapshot?.code ?? null
      }
    });

    res.status(201).json({
      id: entry.id,
      createdAt: entry.createdAt,
      entryType: entry.entryType,
      quantity: Number(entry.quantity),
      quotedRate: entry.quotedRate == null ? null : Number(entry.quotedRate),
      totalAmount: entry.totalAmount == null ? null : Number(entry.totalAmount),
      approximate: entry.approximate,
      sourceLabel: entry.sourceLabel,
      notes: entry.notes,
      modelSnapshot: entry.modelSnapshot,
      partCodeSnapshot: entry.partCodeSnapshot,
      partNameSnapshot: entry.partNameSnapshot,
      categoryName: entry.scrapCategory.name,
      metricUnit: entry.scrapCategory.metricUnit,
      createdByName: formatUserName(entry.createdBy)
    });
  })
);

inventoryRouter.get(
  '/parts',
  validateQuery(partsQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const vehicleModelRaw = typeof req.query.vehicleModel === 'string' ? req.query.vehicleModel : undefined;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim() : undefined;
    const includeArchived =
      typeof req.query.includeArchived === 'boolean'
        ? req.query.includeArchived
        : req.query.includeArchived === 'true';
    assertShopAccess(req, shopId);
    const canonicalVehicleModel = toCanonicalVehicleModel(vehicleModelRaw);
    const searchVehicleModel = searchTerm ? toCanonicalVehicleModel(searchTerm) : undefined;

    if (vehicleModelRaw && !canonicalVehicleModel) {
      throw new HttpError(
        400,
        `Invalid vehicle model: ${vehicleModelRaw}. Allowed: ${VEHICLE_MODELS.join(', ')}`
      );
    }

    const where: Prisma.PartWhereInput = { shopId, ...(includeArchived ? {} : { isArchived: false }) };
    const andFilters: Prisma.PartWhereInput[] = [];

    if (searchTerm) {
      andFilters.push({
        OR: [
          { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
          { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
          { description: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
          { category: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          {
            inventoryStocks: {
              some: {
                shopId,
                shelf: { contains: searchTerm, mode: Prisma.QueryMode.insensitive }
              }
            }
          },
          ...(searchVehicleModel ? [{ applicableModels: { has: searchVehicleModel } }] : [])
        ]
      });
    }

    if (canonicalVehicleModel) {
      andFilters.push({
        OR: [{ applicableModels: { isEmpty: true } }, { applicableModels: { has: canonicalVehicleModel } }]
      });
    }

    if (andFilters.length > 0) {
      where.AND = andFilters;
    }

    const parts = await prisma.part.findMany({
      where,
      include: {
        category: true,
        inventoryStocks: {
          where: { shopId },
          select: { quantity: true, reserved: true, shelf: true }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    res.json(
      parts.map((part) => ({
        ...part,
        stockQuantity: part.inventoryStocks[0]?.quantity ?? 0,
        reservedQuantity: part.inventoryStocks[0]?.reserved ?? 0,
        shelf: part.inventoryStocks[0]?.shelf ?? null,
        availableQuantity: Math.max(
          0,
          Number(part.inventoryStocks[0]?.quantity ?? 0) - Number(part.inventoryStocks[0]?.reserved ?? 0)
        )
      }))
    );
  })
);

inventoryRouter.get(
  '/parts/template',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const csvContent = `\uFEFF${PART_BULK_COLUMNS.join(',')}\n`;
    const filename = `parts-bulk-template-${shopId}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  })
);

inventoryRouter.get(
  '/parts/export',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const parts = await prisma.part.findMany({
      where: { shopId, isArchived: false },
      include: {
        inventoryStocks: {
          where: { shopId },
          select: { quantity: true }
        }
      },
      orderBy: [{ code: 'asc' }]
    });

    const csvContent = buildPartCsv(parts);
    const filename = `parts-export-${shopId}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(csvContent);
  })
);

inventoryRouter.post(
  '/parts',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(partCreateSchema),
  asyncHandler(async (req, res) => {
    const { openingStock, openingStockNote, masterSyncFields, shelf, ...data } = req.body;
    const normalizedMasterSyncFields = normalizeMasterSyncFields(masterSyncFields);
    const { values: normalizedApplicableModels, invalid: invalidApplicableModels } =
      normalizeApplicableModels(data.applicableModels);
    if (invalidApplicableModels.length > 0) {
      throw new HttpError(
        400,
        `Invalid applicable model(s): ${invalidApplicableModels.join(', ')}. Allowed: ${VEHICLE_MODELS.join(', ')}`
      );
    }

    const normalizedData = {
      ...data,
      code: data.code.trim(),
      wholesalePrice: data.wholesalePrice && Number(data.wholesalePrice) > 0 ? data.wholesalePrice : data.salePrice,
      masterSyncDate: normalizedMasterSyncFields.includes('DATE') ? new Date() : undefined,
      applicableModels: normalizedApplicableModels,
      warrantyApplicable: true,
      warrantyMonths: Math.max(Number(data.warrantyMonths ?? MIN_PART_WARRANTY_MONTHS), MIN_PART_WARRANTY_MONTHS)
    };
    assertShopAccess(req, normalizedData.shopId);
    await assertUniquePartCode(normalizedData.shopId, normalizedData.code);

    if ((openingStock ?? 0) > 0 && !req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'Opening stock can only be set by System Admin.');
    }

    const normalizedOpeningStockNote = openingStockNote?.trim() || null;
    if ((openingStock ?? 0) > 0 && (!normalizedOpeningStockNote || normalizedOpeningStockNote.length < 5)) {
      throw new HttpError(400, 'Opening stock note is required when opening stock is greater than zero.');
    }

    const part = await prisma.$transaction(async (tx) => {
      const created = await tx.part.create({ data: normalizedData });

      await tx.inventoryStock.create({
        data: {
          shopId: normalizedData.shopId,
          partId: created.id,
          quantity: openingStock ?? 0,
          reserved: 0,
          shelf: normalizeShelfValue(shelf)
        }
      });

      if ((openingStock ?? 0) > 0) {
        await tx.inventoryTransaction.create({
          data: {
            shopId: normalizedData.shopId,
            partId: created.id,
            txnType: InventoryTxnType.INITIAL_STOCK,
            quantity: openingStock ?? 0,
            referenceType: 'PART_OPENING',
            notes: normalizedOpeningStockNote,
            createdById: req.user?.id
          }
        });
      }

      await propagateMainStoreMasterFields(tx, {
        sourceShopId: normalizedData.shopId,
        sourcePart: {
          code: created.code,
          name: created.name,
          purchasePrice: Number(created.purchasePrice),
          salePrice: Number(created.salePrice),
          masterSyncDate: created.masterSyncDate
        },
        fields: normalizedMasterSyncFields
      });

      return created;
    });

    await audit(prisma, {
      shopId: normalizedData.shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'Part',
      entityId: part.id,
      details: {
        partCode: part.code,
        openingStock: Number(openingStock ?? 0),
        ...(normalizedOpeningStockNote ? { openingStockNote: normalizedOpeningStockNote } : {})
      }
    });

    res.status(201).json(part);
  })
);

inventoryRouter.post(
  '/parts/import',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(partBulkImportSchema),
  asyncHandler(async (req, res) => {
    const { shopId, csvContent } = req.body;
    assertShopAccess(req, shopId);

    const prepared = await preparePartBulkImport(prisma, shopId, csvContent);

    const createdRequest = await prisma.$transaction(async (tx) => {
      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const requestNo = await generateBulkImportRequestNo(tx, attempt);

        try {
          return await tx.inventoryBulkImportRequest.create({
            data: {
              requestNo,
              shopId,
              csvContent,
              processedRows: prepared.parsedRows.length,
              requestedPartUpdates: prepared.importPlans.filter((plan) => Object.keys(plan.partData).length > 0).length,
              requestedStockUpdates: prepared.importPlans.filter((plan) => plan.stockTarget !== undefined).length,
              unchangedRows: prepared.unchangedRows,
              requestedById: req.user?.id
            },
            include: {
              requestedBy: { select: { fullName: true, username: true } }
            }
          });
        } catch (error) {
          if (isBulkImportRequestNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      throw new Error('Failed to generate bulk import request number');
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'InventoryBulkImportRequest',
      entityId: createdRequest.id,
      details: {
        requestNo: createdRequest.requestNo,
        source: 'parts_csv',
        processedRows: prepared.parsedRows.length,
        requestedPartUpdates: prepared.importPlans.filter((plan) => Object.keys(plan.partData).length > 0).length,
        requestedStockUpdates: prepared.importPlans.filter((plan) => plan.stockTarget !== undefined).length,
        unchangedRows: prepared.unchangedRows
      }
    });

    res.status(201).json(createdRequest);
  })
);

inventoryRouter.get(
  '/bulk-import-requests',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(bulkImportRequestListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, status } = req.query as z.infer<typeof bulkImportRequestListQuerySchema>;
    assertShopAccess(req, shopId);

    const requests = await prisma.inventoryBulkImportRequest.findMany({
      where: {
        shopId,
        ...(status ? { status } : {})
      },
      include: {
        requestedBy: { select: { fullName: true, username: true } },
        reviewedBy: { select: { fullName: true, username: true } }
      },
      orderBy: [{ requestedAt: 'desc' }],
      take: 60
    });

    res.json(requests);
  })
);

inventoryRouter.patch(
  '/bulk-import-requests/:id/review',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(deleteRequestReviewSchema),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'System Admin approval is required.');
    }

    const request = await prisma.inventoryBulkImportRequest.findUnique({
      where: { id: req.params.id }
    });

    if (!request) {
      throw new HttpError(404, 'Bulk import request not found');
    }

    assertShopAccess(req, request.shopId);

    if (request.status !== InventoryBulkImportRequestStatus.REQUESTED) {
      throw new HttpError(409, 'This bulk import request has already been reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        return tx.inventoryBulkImportRequest.update({
          where: { id: request.id },
          data: {
            status: InventoryBulkImportRequestStatus.REJECTED,
            reviewNotes: req.body.reviewNotes?.trim() || null,
            reviewedById: req.user?.id,
            reviewedAt: new Date()
          },
          include: {
            requestedBy: { select: { fullName: true, username: true } },
            reviewedBy: { select: { fullName: true, username: true } }
          }
        });
      }

      const prepared = await preparePartBulkImport(tx, request.shopId, request.csvContent);
      const applied = await applyPreparedPartBulkImport(tx, {
        shopId: request.shopId,
        importPlans: prepared.importPlans,
        userId: req.user?.id
      });

      return tx.inventoryBulkImportRequest.update({
        where: { id: request.id },
        data: {
          processedRows: prepared.parsedRows.length,
          requestedPartUpdates: applied.updatedParts,
          requestedStockUpdates: applied.updatedStocks,
          unchangedRows: prepared.unchangedRows,
          status: InventoryBulkImportRequestStatus.APPROVED,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          appliedAt: new Date()
        },
        include: {
          requestedBy: { select: { fullName: true, username: true } },
          reviewedBy: { select: { fullName: true, username: true } }
        }
      });
    });

    await audit(prisma, {
      shopId: request.shopId,
      userId: req.user?.id,
      action: req.body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
      entity: 'InventoryBulkImportRequest',
      entityId: request.id,
      details: {
        requestNo: request.requestNo,
        source: 'parts_csv',
        decision: req.body.decision
      }
    });

    res.json(reviewed);
  })
);

inventoryRouter.post(
  '/parts/import-ahl-price-list',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(ahlPriceListImportSchema),
  asyncHandler(async (req, res) => {
    const { shopId, rows } = req.body;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId, 'AHL workbook import');

    const category = await prisma.partCategory.upsert({
      where: {
        shopId_name: {
          shopId,
          name: AHL_IMPORT_CATEGORY_NAME
        }
      },
      create: {
        shopId,
        name: AHL_IMPORT_CATEGORY_NAME,
        description: 'Imported from AHL price list workbook'
      },
      update: {
        description: 'Imported from AHL price list workbook'
      },
      select: { id: true, name: true }
    });

    const dedupedByCode = new Map<string, AhlPriceListRow>();
    const duplicateNotes: string[] = [];

    for (const row of rows as AhlPriceListRow[]) {
      const normalizedCode = row.partCode.trim().toUpperCase();
      const normalizedRow = {
        ...row,
        partCode: normalizedCode,
        partName: row.partName.trim()
      };
      const existing = dedupedByCode.get(normalizedCode);
      if (existing) {
        duplicateNotes.push(
          `Duplicate code ${normalizedCode} at rows ${existing.rowNo ?? '-'} and ${row.rowNo ?? '-'}; kept the latest row.`
        );
      }
      dedupedByCode.set(normalizedCode, normalizedRow);
    }

    const existingParts = await prisma.part.findMany({
      where: {
        shopId,
        code: { in: Array.from(dedupedByCode.keys()) }
      },
      include: {
        inventoryStocks: {
          where: { shopId },
          select: { id: true }
        }
      }
    });
    const existingByCode = new Map(existingParts.map((part) => [part.code.trim().toUpperCase(), part]));
    const now = new Date();
    let createdCount = 0;
    let updatedCount = 0;
    let syncedOtherShops = 0;

    await prisma.$transaction(async (tx) => {
      for (const row of dedupedByCode.values()) {
        const existing = existingByCode.get(row.partCode);
        const applicableModels = mapAhlModelToApplicableModels(row.model);
        const description = buildAhlImportDescription(row);

        if (existing) {
          const updated = await tx.part.update({
            where: { id: existing.id },
            data: {
              name: row.partName,
              purchasePrice: row.dealerPrice,
              salePrice: row.mrp,
              wholesalePrice:
                Number((existing as typeof existing & { wholesalePrice?: Prisma.Decimal }).wholesalePrice ?? 0) > 0
                  ? Number((existing as typeof existing & { wholesalePrice?: Prisma.Decimal }).wholesalePrice ?? 0)
                  : row.mrp,
              applicableModels: applicableModels.length > 0 ? applicableModels : existing.applicableModels,
              description: existing.description?.trim() ? existing.description : description,
              masterSyncDate: now
            },
            select: { code: true, id: true, name: true, purchasePrice: true, salePrice: true, masterSyncDate: true }
          });

          syncedOtherShops += await propagateMainStoreMasterFields(tx, {
            sourceShopId: shopId,
            sourcePart: {
              code: updated.code,
              name: updated.name,
              purchasePrice: Number(updated.purchasePrice),
              salePrice: Number(updated.salePrice),
              masterSyncDate: updated.masterSyncDate
            },
            fields: ['PRICE', 'DATE']
          });

          updatedCount += 1;
          continue;
        }

        const created = await tx.part.create({
          data: {
            shopId,
            categoryId: category.id,
            code: row.partCode,
            name: row.partName,
            description,
            purchasePrice: row.dealerPrice,
            salePrice: row.mrp,
            wholesalePrice: row.mrp,
            applicableModels,
            warrantyApplicable: true,
            warrantyMonths: MIN_PART_WARRANTY_MONTHS,
            reorderLevel: 0,
            isOnline: false,
            masterSyncDate: now
          },
          select: {
            id: true,
            code: true,
            name: true,
            purchasePrice: true,
            salePrice: true,
            masterSyncDate: true
          }
        });

        await tx.inventoryStock.create({
          data: {
            shopId,
            partId: created.id,
            quantity: 0,
            reserved: 0
          }
        });

        syncedOtherShops += await propagateMainStoreMasterFields(tx, {
          sourceShopId: shopId,
          sourcePart: {
            code: created.code,
            name: created.name,
            purchasePrice: Number(created.purchasePrice),
            salePrice: Number(created.salePrice),
            masterSyncDate: created.masterSyncDate
          },
          fields: ['PRICE', 'DATE']
        });

        createdCount += 1;
      }
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'BULK_IMPORT',
      entity: 'PartAhlImport',
      entityId: category.id,
      details: {
        source: 'ahl_price_list',
        importedRows: rows.length,
        uniqueCodes: dedupedByCode.size,
        createdCount,
        updatedCount,
        syncedOtherShops,
        duplicateNotes
      }
    });

    res.json({
      message: 'AHL workbook import completed',
      categoryName: category.name,
      importedRows: rows.length,
      uniqueCodes: dedupedByCode.size,
      createdCount,
      updatedCount,
      syncedOtherShops,
      duplicateNotes
    });
  })
);

inventoryRouter.get(
  '/parts/import-ahl-price-list/history',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(ahlImportHistoryQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, limit } = req.query as z.infer<typeof ahlImportHistoryQuerySchema>;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId, 'AHL workbook import history');

    const logs = await prisma.auditLog.findMany({
      where: {
        shopId,
        entity: 'PartAhlImport'
      },
      include: {
        user: {
          select: {
            fullName: true,
            username: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: limit
    });

    res.json(
      logs.map((log) => ({
        id: log.id,
        createdAt: log.createdAt,
        action: log.action,
        importedBy: log.user?.fullName || log.user?.username || 'Unknown User',
        details: log.details
      }))
    );
  })
);

inventoryRouter.put(
  '/parts/:id',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(partSchema.partial()),
  asyncHandler(async (req, res) => {
    const existing = await prisma.part.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);
    if (existing.isArchived && !req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'Archived products can only be updated by System Admin after unarchive.');
    }

    const { masterSyncFields, shelf, ...bodyData } = req.body;
    const normalizedMasterSyncFields = normalizeMasterSyncFields(masterSyncFields);

    const applicableModelsInput =
      bodyData.applicableModels !== undefined ? bodyData.applicableModels : existing.applicableModels;
    const { values: normalizedApplicableModels, invalid: invalidApplicableModels } =
      normalizeApplicableModels(applicableModelsInput);
    if (invalidApplicableModels.length > 0) {
      throw new HttpError(
        400,
        `Invalid applicable model(s): ${invalidApplicableModels.join(', ')}. Allowed: ${VEHICLE_MODELS.join(', ')}`
      );
    }

    const normalizedData: Prisma.PartUpdateInput = {
      ...bodyData,
      ...(typeof bodyData.code === 'string' ? { code: bodyData.code.trim() } : {}),
      ...((bodyData.wholesalePrice === undefined || Number(bodyData.wholesalePrice) <= 0)
        ? { wholesalePrice: bodyData.salePrice ?? Number(existing.salePrice) }
        : {}),
      ...(normalizedMasterSyncFields.includes('DATE') ? { masterSyncDate: new Date() } : {}),
      applicableModels: normalizedApplicableModels,
      warrantyApplicable: true
    };

    if (bodyData.warrantyMonths !== undefined) {
      normalizedData.warrantyMonths = Math.max(Number(bodyData.warrantyMonths), MIN_PART_WARRANTY_MONTHS);
    } else if (existing.warrantyMonths < MIN_PART_WARRANTY_MONTHS) {
      normalizedData.warrantyMonths = MIN_PART_WARRANTY_MONTHS;
    }

    if (typeof bodyData.code === 'string') {
      await assertUniquePartCode(existing.shopId, bodyData.code, existing.id);
    }

    const part = await prisma.$transaction(async (tx) => {
      const updated = await tx.part.update({ where: { id: req.params.id }, data: normalizedData });

      if (shelf !== undefined) {
        await tx.inventoryStock.update({
          where: {
            shopId_partId: {
              shopId: existing.shopId,
              partId: existing.id
            }
          },
          data: {
            shelf: normalizeShelfValue(shelf)
          }
        });
      }

      await propagateMainStoreMasterFields(tx, {
        sourceShopId: existing.shopId,
        sourcePart: {
          code: updated.code,
          name: updated.name,
          purchasePrice: Number(updated.purchasePrice),
          salePrice: Number(updated.salePrice),
          masterSyncDate: updated.masterSyncDate
        },
        fields: normalizedMasterSyncFields
      });

      return updated;
    });
    res.json(part);
  })
);

inventoryRouter.get(
  '/part-delete-requests',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(deleteRequestListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId, 'Product delete requests');

    const requests = await prisma.deleteRequest.findMany({
      where: {
        shopId,
        entityType: 'PART',
        ...(req.query.status ? { status: req.query.status as 'REQUESTED' | 'APPROVED' | 'REJECTED' } : {})
      },
      include: {
        part: true,
        requestedBy: { select: { id: true, fullName: true, username: true } },
        reviewedBy: { select: { id: true, fullName: true, username: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(requests);
  })
);

inventoryRouter.post(
  '/parts/:id/delete-request',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(partDeleteRequestSchema),
  asyncHandler(async (req, res) => {
    const part = await prisma.part.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, part.shopId);
    await assertMainStoreEntity(part.shopId, 'Product delete requests');

    if (part.isArchived) {
      throw new HttpError(409, 'This product is already archived.');
    }

    await assertNoPendingPartDeleteRequest(part.id);

    const created = await prisma.deleteRequest.create({
      data: {
        shopId: part.shopId,
        entityType: 'PART',
        partId: part.id,
        reason: req.body.reason,
        requestedById: req.user?.id
      },
      include: {
        part: true,
        requestedBy: { select: { fullName: true, username: true } }
      }
    });

    res.status(201).json(created);
  })
);

inventoryRouter.patch(
  '/part-delete-requests/:id/review',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(deleteRequestReviewSchema),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'System Admin approval is required.');
    }

    const request = await prisma.deleteRequest.findUnique({
      where: { id: req.params.id },
      include: { part: true }
    });

    if (!request || request.entityType !== 'PART') {
      throw new HttpError(404, 'Product delete request not found');
    }

    assertShopAccess(req, request.shopId);
    await assertMainStoreEntity(request.shopId, 'Product delete request review');

    if (request.status !== 'REQUESTED') {
      throw new HttpError(409, 'This product delete request has already been reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        return tx.deleteRequest.update({
          where: { id: request.id },
          data: {
            status: 'REJECTED',
            reviewNotes: req.body.reviewNotes?.trim() || null,
            reviewedById: req.user?.id,
            reviewedAt: new Date()
          },
          include: {
            part: true,
            requestedBy: { select: { fullName: true, username: true } },
            reviewedBy: { select: { fullName: true, username: true } }
          }
        });
      }

      let actionTaken: 'ARCHIVED' | 'DELETED' = 'DELETED';
      if (request.part) {
        const historyCount = await countPartHistory(request.part.id);
        const stock = await tx.inventoryStock.findUnique({
          where: {
            shopId_partId: {
              shopId: request.shopId,
              partId: request.part.id
            }
          },
          select: { quantity: true, reserved: true }
        });
        const hasLiveStock = Number(stock?.quantity ?? 0) > 0 || Number(stock?.reserved ?? 0) > 0;

        if (historyCount > 0 || hasLiveStock) {
          await tx.part.update({
            where: { id: request.part.id },
            data: {
              isArchived: true,
              archivedAt: new Date()
            }
          });
          actionTaken = 'ARCHIVED';
        } else {
          await tx.part.delete({ where: { id: request.part.id } });
        }
      }

      return tx.deleteRequest.update({
        where: { id: request.id },
        data: {
          status: 'APPROVED',
          reviewNotes: req.body.reviewNotes?.trim() || null,
          actionTaken,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          appliedAt: new Date()
        },
        include: {
          part: true,
          requestedBy: { select: { fullName: true, username: true } },
          reviewedBy: { select: { fullName: true, username: true } }
        }
      });
    });

    res.json(reviewed);
  })
);

inventoryRouter.patch(
  '/parts/:id/unarchive',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'System Admin approval is required to unarchive a product.');
    }

    const part = await prisma.part.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, part.shopId);
    await assertMainStoreEntity(part.shopId, 'Product unarchive');

    const updated = await prisma.part.update({
      where: { id: part.id },
      data: {
        isArchived: false,
        archivedAt: null
      }
    });

    res.json(updated);
  })
);

inventoryRouter.get(
  '/stocks',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const includeArchived =
      typeof req.query.includeArchived === 'boolean'
        ? req.query.includeArchived
        : req.query.includeArchived === 'true';
    assertShopAccess(req, shopId);

    const stocks = await prisma.inventoryStock.findMany({
      where: { shopId, ...(includeArchived ? {} : { part: { isArchived: false } }) },
      include: { part: true },
      orderBy: { part: { name: 'asc' } }
    });

    res.json(stocks);
  })
);

inventoryRouter.get(
  '/parts/:id/history',
  validateQuery(partHistoryQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    const partId = req.params.id;
    assertShopAccess(req, shopId);

    const part = await prisma.part.findFirst({
      where: {
        id: partId,
        shopId
      },
      include: {
        category: true,
        inventoryStocks: {
          where: { shopId }
        }
      }
    });

    if (!part) {
      throw new HttpError(404, 'Part not found in selected shop');
    }

    const stock = part.inventoryStocks[0] ?? null;

    const txns = await prisma.inventoryTransaction.findMany({
      where: {
        shopId,
        partId
      },
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
            username: true
          }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 500
    });

    const purchaseDeliveryIds = Array.from(
      new Set(
        txns
          .filter((txn) => txn.referenceType === 'PURCHASE_DELIVERY' && txn.referenceId)
          .map((txn) => String(txn.referenceId))
      )
    );
    const purchaseReturnIds = Array.from(
      new Set(
        txns
          .filter((txn) => txn.referenceType === 'PURCHASE_RETURN' && txn.referenceId)
          .map((txn) => String(txn.referenceId))
      )
    );
    const saleIds = Array.from(
      new Set(
        txns
          .filter((txn) => ['SALE', 'SALE_RETURN'].includes(txn.referenceType) && txn.referenceId)
          .map((txn) => String(txn.referenceId))
      )
    );
    const serviceJobIds = Array.from(
      new Set(
        txns
          .filter((txn) => txn.referenceType === 'SERVICE_JOB' && txn.referenceId)
          .map((txn) => String(txn.referenceId))
      )
    );
    const transferIds = Array.from(
      new Set(
        txns
          .filter((txn) => txn.referenceType === 'INTER_SHOP_TRANSFER' && txn.referenceId)
          .map((txn) => String(txn.referenceId))
      )
    );

    const [purchaseDeliveries, purchaseReturns, sales, serviceJobs, transfers] = await Promise.all([
      purchaseDeliveryIds.length
        ? prisma.purchaseDelivery.findMany({
            where: { id: { in: purchaseDeliveryIds } },
            include: {
              receivedBy: {
                select: {
                  id: true,
                  fullName: true,
                  username: true
                }
              },
              purchaseOrder: {
                include: {
                  supplier: true
                }
              },
              items: {
                where: { partId },
                include: {
                  purchaseOrderItem: true
                }
              }
            }
          })
        : [],
      purchaseReturnIds.length
        ? prisma.purchaseReturnRequest.findMany({
            where: { id: { in: purchaseReturnIds } },
            include: {
              requestedBy: {
                select: {
                  id: true,
                  fullName: true,
                  username: true
                }
              },
              reviewedBy: {
                select: {
                  id: true,
                  fullName: true,
                  username: true
                }
              },
              purchaseOrder: {
                include: {
                  supplier: true
                }
              },
              items: {
                where: { partId }
              }
            }
          })
        : [],
      saleIds.length
        ? prisma.sale.findMany({
            where: { id: { in: saleIds } },
            include: {
              customer: true,
              createdBy: {
                select: {
                  id: true,
                  fullName: true,
                  username: true
                }
              },
              serviceJob: {
                select: {
                  id: true,
                  jobNo: true
                }
              },
              items: {
                where: { partId }
              }
            }
          })
        : [],
      serviceJobIds.length
        ? prisma.serviceJob.findMany({
            where: { id: { in: serviceJobIds } },
            include: {
              customer: true,
              assignedTo: {
                select: {
                  id: true,
                  fullName: true,
                  username: true
                }
              },
              platform: {
                select: {
                  id: true,
                  name: true,
                  platformNo: true
                }
              },
              sale: {
                select: {
                  id: true,
                  invoiceNo: true
                }
              },
              items: {
                where: { partId }
              }
            }
          })
        : [],
      transferIds.length
        ? prisma.interShopRequest.findMany({
            where: { id: { in: transferIds } },
            include: {
              fromShop: true,
              toShop: true,
              items: {
                include: {
                  part: {
                    select: {
                      id: true,
                      code: true,
                      purchasePrice: true
                    }
                  }
                }
              }
            }
          })
        : []
    ]);

    const purchaseOrderIds = Array.from(
      new Set([
        ...purchaseDeliveries.map((delivery) => delivery.purchaseOrderId),
        ...purchaseReturns.map((request) => request.purchaseOrderId)
      ])
    );
    const saleIdsWithServiceLinks = Array.from(
      new Set([
        ...saleIds,
        ...serviceJobs.map((job) => job.saleId).filter((value): value is string => Boolean(value))
      ])
    );

    const [purchaseFinancials, saleFinancials] = await Promise.all([
      purchaseOrderIds.length
        ? prisma.financialTransaction.findMany({
            where: {
              shopId,
              source: FinancialSource.PURCHASE,
              sourceRefId: { in: purchaseOrderIds }
            },
            include: {
              accountHead: true
            },
            orderBy: { transactionDate: 'asc' }
          })
        : [],
      saleIdsWithServiceLinks.length
        ? prisma.financialTransaction.findMany({
            where: {
              shopId,
              source: FinancialSource.SALE,
              sourceRefId: { in: saleIdsWithServiceLinks }
            },
            include: {
              accountHead: true
            },
            orderBy: { transactionDate: 'asc' }
          })
        : []
    ]);

    const purchaseDeliveryById = new Map(
      purchaseDeliveries.map((delivery) => [delivery.id, delivery] as const)
    );
    const purchaseReturnById = new Map(
      purchaseReturns.map((request) => [request.id, request] as const)
    );
    const saleById = new Map(sales.map((sale) => [sale.id, sale] as const));
    const serviceJobById = new Map(serviceJobs.map((job) => [job.id, job] as const));
    const transferById = new Map(transfers.map((transfer) => [transfer.id, transfer] as const));
    const purchaseFinancialByOrderId = new Map<string, (typeof purchaseFinancials)[number][]>();
    for (const entry of purchaseFinancials) {
      const key = entry.sourceRefId ?? '';
      if (!key) {
        continue;
      }
      if (!purchaseFinancialByOrderId.has(key)) {
        purchaseFinancialByOrderId.set(key, []);
      }
      purchaseFinancialByOrderId.get(key)!.push(entry);
    }

    const saleFinancialBySaleId = new Map<string, (typeof saleFinancials)[number][]>();
    for (const entry of saleFinancials) {
      const key = entry.sourceRefId ?? '';
      if (!key) {
        continue;
      }
      if (!saleFinancialBySaleId.has(key)) {
        saleFinancialBySaleId.set(key, []);
      }
      saleFinancialBySaleId.get(key)!.push(entry);
    }

    const entries = txns.map((txn) => {
      const direction = getInventoryTxnDirection(txn.txnType);
      const baseEntry = {
        id: txn.id,
        transactionId: txn.id,
        createdAt: txn.createdAt,
        txnType: txn.txnType,
        direction,
        quantity: Number(txn.quantity),
        referenceType: txn.referenceType,
        referenceId: txn.referenceId,
        createdByName: formatUserName(txn.createdBy),
        notes: txn.notes ?? null,
        sourceLabel: 'Inventory Movement',
        documentNo: null as string | null,
        counterparty: null as string | null,
        detail: null as string | null,
        priceLabel: null as string | null,
        unitPrice: null as number | null,
        lineAmount: null as number | null,
        financialRefs: [] as Array<{
          transactionNo: string;
          accountHeadCode: string;
          accountHeadName: string;
          direction: string;
          amount: number;
        }>
      };

      if (txn.referenceType === 'PURCHASE_DELIVERY' && txn.referenceId) {
        const delivery = purchaseDeliveryById.get(txn.referenceId);
        const order = delivery?.purchaseOrder;
        const deliveryItem = delivery?.items[0];
        return {
          ...baseEntry,
          sourceLabel: 'Purchase Receive',
          documentNo: delivery?.doNo ?? order?.orderNo ?? null,
          counterparty: order?.supplier?.name ?? null,
          priceLabel: deliveryItem?.purchaseOrderItem ? 'Unit Cost' : null,
          unitPrice: deliveryItem?.purchaseOrderItem ? Number(deliveryItem.purchaseOrderItem.unitCost) : null,
          lineAmount: deliveryItem?.purchaseOrderItem
            ? Number(deliveryItem.purchaseOrderItem.unitCost) * Number(txn.quantity)
            : null,
          detail: [
            order?.orderNo ? `PO ${order.orderNo}` : null,
            order?.ahlOrderNo ? `AHL ${order.ahlOrderNo}` : null,
            delivery?.doNo ? `DO ${delivery.doNo}` : null,
            formatUserName(delivery?.receivedBy) ? `Received by ${formatUserName(delivery?.receivedBy)}` : null
          ]
            .filter(Boolean)
            .join(' | ') || null,
          financialRefs: (purchaseFinancialByOrderId.get(order?.id ?? '') ?? []).map((entry) => ({
            transactionNo: entry.transactionNo,
            accountHeadCode: entry.accountHead.code,
            accountHeadName: entry.accountHead.name,
            direction: entry.direction,
            amount: Number(entry.amount)
          }))
        };
      }

      if (txn.referenceType === 'PURCHASE_RETURN' && txn.referenceId) {
        const purchaseReturn = purchaseReturnById.get(txn.referenceId);
        const returnItem = purchaseReturn?.items?.[0];
        const order = purchaseReturn?.purchaseOrder;
        return {
          ...baseEntry,
          sourceLabel: 'Supplier Return',
          documentNo: purchaseReturn?.orderNo ?? order?.orderNo ?? null,
          counterparty: order?.supplier?.name ?? null,
          priceLabel: returnItem ? 'Unit Cost' : null,
          unitPrice: returnItem ? Number(returnItem.unitCost) : null,
          lineAmount: returnItem ? Number(returnItem.lineAmount) : null,
          detail: [
            purchaseReturn?.ahlOrderNo ? `AHL ${purchaseReturn.ahlOrderNo}` : null,
            purchaseReturn?.reason ? `Reason: ${purchaseReturn.reason}` : null,
            formatUserName(purchaseReturn?.reviewedBy) ? `Approved by ${formatUserName(purchaseReturn?.reviewedBy)}` : null,
            formatUserName(purchaseReturn?.requestedBy) ? `Requested by ${formatUserName(purchaseReturn?.requestedBy)}` : null
          ]
            .filter(Boolean)
            .join(' | ') || null,
          financialRefs: (purchaseFinancialByOrderId.get(order?.id ?? '') ?? []).map((entry) => ({
            transactionNo: entry.transactionNo,
            accountHeadCode: entry.accountHead.code,
            accountHeadName: entry.accountHead.name,
            direction: entry.direction,
            amount: Number(entry.amount)
          }))
        };
      }

      if ((txn.referenceType === 'SALE' || txn.referenceType === 'SALE_RETURN') && txn.referenceId) {
        const sale = saleById.get(txn.referenceId);
        const saleItem = sale?.items?.[0];
        const customerName = formatCustomerName(sale?.customer);
        return {
          ...baseEntry,
          sourceLabel:
            txn.referenceType === 'SALE_RETURN' || txn.txnType === InventoryTxnType.RETURN_IN
              ? 'Sale Return'
              : 'Sale Invoice',
          documentNo: sale?.invoiceNo ?? null,
          counterparty: customerName ?? 'Walk-in Customer',
          priceLabel: saleItem ? 'Unit Price' : null,
          unitPrice: saleItem ? Number(saleItem.unitPrice) : null,
          lineAmount: saleItem ? Number(saleItem.lineTotal) : null,
          detail: [
            sale?.serviceJob?.jobNo ? `Job ${sale.serviceJob.jobNo}` : null,
            formatUserName(sale?.createdBy) ? `Created by ${formatUserName(sale?.createdBy)}` : null
          ]
            .filter(Boolean)
            .join(' | ') || null,
          financialRefs: (saleFinancialBySaleId.get(sale?.id ?? '') ?? []).map((entry) => ({
            transactionNo: entry.transactionNo,
            accountHeadCode: entry.accountHead.code,
            accountHeadName: entry.accountHead.name,
            direction: entry.direction,
            amount: Number(entry.amount)
          }))
        };
      }

      if (txn.referenceType === 'SERVICE_JOB' && txn.referenceId) {
        const job = serviceJobById.get(txn.referenceId);
        const serviceItem = job?.items?.[0];
        const customerName = formatCustomerName(job?.customer);
        return {
          ...baseEntry,
          sourceLabel: txn.txnType === InventoryTxnType.RETURN_IN ? 'Service Return' : 'Service Issue',
          documentNo: job?.jobNo ?? null,
          counterparty: customerName,
          priceLabel: serviceItem ? 'Unit Price' : null,
          unitPrice: serviceItem ? Number(serviceItem.unitPrice) : null,
          lineAmount: serviceItem ? Number(serviceItem.lineTotal) : null,
          detail: [
            job?.vehicleRegistrationNo ? `Reg ${job.vehicleRegistrationNo}` : null,
            job?.vehicleModel ? `Model ${job.vehicleModel}` : null,
            job?.platform ? `Platform ${job.platform.name || `P-${job.platform.platformNo}`}` : null,
            job?.sale?.invoiceNo ? `Invoice ${job.sale.invoiceNo}` : null,
            formatUserName(job?.assignedTo) ? `Mechanic ${formatUserName(job?.assignedTo)}` : null
          ]
            .filter(Boolean)
            .join(' | ') || null,
          financialRefs: (job?.saleId ? saleFinancialBySaleId.get(job.saleId) ?? [] : []).map((entry) => ({
            transactionNo: entry.transactionNo,
            accountHeadCode: entry.accountHead.code,
            accountHeadName: entry.accountHead.name,
            direction: entry.direction,
            amount: Number(entry.amount)
          }))
        };
      }

      if (txn.referenceType === 'INTER_SHOP_TRANSFER' && txn.referenceId) {
        const transfer = transferById.get(txn.referenceId);
        const transferItem =
          transfer?.items.find((item) => item.partId === part.id || item.part.code === part.code) ?? null;
        const counterparty =
          txn.txnType === InventoryTxnType.TRANSFER_OUT
            ? transfer?.fromShop?.name ?? null
            : transfer?.toShop?.name ?? null;
        return {
          ...baseEntry,
          sourceLabel:
            txn.txnType === InventoryTxnType.TRANSFER_OUT
              ? 'Inter-Shop Dispatch'
              : txn.txnType === InventoryTxnType.TRANSFER_IN
                ? 'Inter-Shop Receive'
                : 'Inter-Shop Return',
          documentNo: transfer?.requestNo ?? null,
          counterparty,
          priceLabel: transferItem ? 'Unit Cost' : null,
          unitPrice: transferItem ? Number(transferItem.part.purchasePrice) : null,
          lineAmount: transferItem ? Number(transferItem.part.purchasePrice) * Number(txn.quantity) : null,
          detail: [
            transfer?.fromShop && transfer?.toShop
              ? `${transfer.fromShop.code} -> ${transfer.toShop.code}`
              : null,
            transfer?.status ? `Status ${transfer.status}` : null
          ]
            .filter(Boolean)
            .join(' | ') || null
        };
      }

      if (txn.txnType === InventoryTxnType.ADJUSTMENT_IN || txn.txnType === InventoryTxnType.ADJUSTMENT_OUT) {
        return {
          ...baseEntry,
          sourceLabel: txn.txnType === InventoryTxnType.ADJUSTMENT_IN ? 'Stock Adjustment In' : 'Stock Adjustment Out',
          documentNo: `INVTXN-${txn.id.slice(0, 8).toUpperCase()}`,
          counterparty: baseEntry.createdByName,
          detail: txn.notes ?? null
        };
      }

      if (txn.txnType === InventoryTxnType.INITIAL_STOCK) {
        return {
          ...baseEntry,
          sourceLabel: 'Opening Stock',
          documentNo: `INVTXN-${txn.id.slice(0, 8).toUpperCase()}`,
          counterparty: baseEntry.createdByName,
          detail: txn.notes ?? 'Initial stock loaded'
        };
      }

      return baseEntry;
    });

    const sortHistoryEntries = (items: typeof entries) =>
      [...items].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());

    const inbound = sortHistoryEntries(entries.filter((entry) => entry.direction === 'IN'));
    const outbound = sortHistoryEntries(entries.filter((entry) => entry.direction === 'OUT'));

    res.json({
      part: {
        id: part.id,
        code: part.code,
        name: part.name,
        description: part.description,
        categoryName: part.category.name,
        purchasePrice: Number(part.purchasePrice),
        salePrice: Number(part.salePrice),
        wholesalePrice: Number(part.wholesalePrice),
        reorderLevel: part.reorderLevel,
        applicableModels: part.applicableModels
      },
      stock: {
        quantity: Number(stock?.quantity ?? 0),
        reserved: Number(stock?.reserved ?? 0),
        shelf: stock?.shelf ?? null,
        updatedAt: stock?.updatedAt ?? part.updatedAt
      },
      summary: {
        totalInQuantity: inbound.reduce((sum, entry) => sum + entry.quantity, 0),
        totalOutQuantity: outbound.reduce((sum, entry) => sum + entry.quantity, 0),
        lastInAt: inbound[0]?.createdAt ?? null,
        lastOutAt: outbound[0]?.createdAt ?? null
      },
      inbound,
      outbound
    });
  })
);

inventoryRouter.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const txns = await prisma.inventoryTransaction.findMany({
      where: { shopId },
      include: { part: true },
      orderBy: { createdAt: 'desc' },
      take: 500
    });

    res.json(txns);
  })
);

inventoryRouter.get(
  '/adjustment-requests',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(stockAdjustmentRequestListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, status } = req.query as z.infer<typeof stockAdjustmentRequestListQuerySchema>;
    assertShopAccess(req, shopId);

    const requests = await prisma.stockAdjustmentRequest.findMany({
      where: {
        shopId,
        ...(status ? { status } : {})
      },
      include: {
        part: {
          select: {
            id: true,
            code: true,
            name: true,
            salePrice: true
          }
        },
        requestedBy: { select: { fullName: true, username: true } },
        reviewedBy: { select: { fullName: true, username: true } }
      },
      orderBy: [{ requestedAt: 'desc' }],
      take: 150
    });

    res.json(requests);
  })
);

inventoryRouter.post(
  '/adjustments',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(adjustmentSchema),
  asyncHandler(async (req, res) => {
    const { shopId, partId, quantity, adjustmentType, notes } = req.body;
    assertShopAccess(req, shopId);

    const createdRequest = await prisma.$transaction(async (tx) => {
      const stock = await tx.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId,
            partId
          }
        }
      });

      if (!stock) {
        throw new HttpError(404, 'Stock record not found');
      }

      if (adjustmentType === 'OUT' && stock.quantity < quantity) {
        throw new HttpError(409, 'Insufficient stock for adjustment');
      }

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const requestNo = await generateStockAdjustmentRequestNo(tx, attempt);

        try {
          return await tx.stockAdjustmentRequest.create({
            data: {
              requestNo,
              shopId,
              partId,
              quantity,
              adjustmentType,
              notes: notes?.trim() || null,
              requestedById: req.user?.id
            },
            include: {
              part: {
                select: {
                  id: true,
                  code: true,
                  name: true
                }
              },
              requestedBy: { select: { fullName: true, username: true } }
            }
          });
        } catch (error) {
          if (isStockAdjustmentRequestNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      throw new Error('Failed to generate stock adjustment request number');
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'StockAdjustmentRequest',
      entityId: createdRequest.id,
      details: {
        requestNo: createdRequest.requestNo,
        partCode: createdRequest.part.code,
        adjustmentType,
        quantity
      }
    });

    res.status(201).json(createdRequest);
  })
);

inventoryRouter.patch(
  '/adjustment-requests/:id/review',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(deleteRequestReviewSchema),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'System Admin approval is required.');
    }

    const request = await prisma.stockAdjustmentRequest.findUnique({
      where: { id: req.params.id },
      include: {
        part: {
          select: {
            id: true,
            code: true,
            name: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Stock adjustment request not found');
    }

    assertShopAccess(req, request.shopId);

    if (request.status !== StockAdjustmentRequestStatus.REQUESTED) {
      throw new HttpError(409, 'This stock adjustment request has already been reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        return tx.stockAdjustmentRequest.update({
          where: { id: request.id },
          data: {
            status: StockAdjustmentRequestStatus.REJECTED,
            reviewNotes: req.body.reviewNotes?.trim() || null,
            reviewedById: req.user?.id,
            reviewedAt: new Date()
          },
          include: {
            part: {
              select: {
                id: true,
                code: true,
                name: true
              }
            },
            requestedBy: { select: { fullName: true, username: true } },
            reviewedBy: { select: { fullName: true, username: true } }
          }
        });
      }

      const stock = await tx.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId: request.shopId,
            partId: request.partId
          }
        }
      });

      if (!stock) {
        throw new HttpError(404, 'Stock record not found for this adjustment request.');
      }

      if (request.adjustmentType === InventoryAdjustmentType.OUT && stock.quantity < request.quantity) {
        throw new HttpError(409, `Available stock is now ${stock.quantity}. Adjust request or reject it.`);
      }

      const quantityDelta = request.adjustmentType === InventoryAdjustmentType.IN ? request.quantity : -request.quantity;

      await tx.inventoryTransaction.create({
        data: {
          shopId: request.shopId,
          partId: request.partId,
          txnType:
            request.adjustmentType === InventoryAdjustmentType.IN
              ? InventoryTxnType.ADJUSTMENT_IN
              : InventoryTxnType.ADJUSTMENT_OUT,
          quantity: request.quantity,
          referenceType: 'STOCK_ADJUSTMENT_REQUEST',
          referenceId: request.id,
          notes: request.notes,
          createdById: req.user?.id
        }
      });

      await tx.inventoryStock.update({
        where: {
          shopId_partId: {
            shopId: request.shopId,
            partId: request.partId
          }
        },
        data: {
          quantity: stock.quantity + quantityDelta
        }
      });

      return tx.stockAdjustmentRequest.update({
        where: { id: request.id },
        data: {
          status: StockAdjustmentRequestStatus.APPROVED,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          appliedAt: new Date()
        },
        include: {
          part: {
            select: {
              id: true,
              code: true,
              name: true
            }
          },
          requestedBy: { select: { fullName: true, username: true } },
          reviewedBy: { select: { fullName: true, username: true } }
        }
      });
    });

    await audit(prisma, {
      shopId: request.shopId,
      userId: req.user?.id,
      action: req.body.decision === 'APPROVE' ? 'APPROVE' : 'REJECT',
      entity: 'StockAdjustmentRequest',
      entityId: request.id,
      details: {
        requestNo: request.requestNo,
        partCode: request.part.code,
        decision: req.body.decision
      }
    });

    res.json(reviewed);
  })
);

inventoryRouter.get(
  '/low-stock',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const lowStock = await prisma.inventoryStock.findMany({
      where: { shopId },
      include: { part: true }
    });

    res.json(lowStock.filter((item) => item.quantity <= item.part.reorderLevel));
  })
);

// ── Parts Catalog Sync ───────────────────────────────────────────────────────

const syncCatalogSchema = z.object({
  sourceShopId: z.string().uuid(),
  targetShopIds: z.array(z.string().uuid()).min(1).max(20)
});

inventoryRouter.post(
  '/parts/sync-catalog',
  requireRole(['System Admin'], 'Only System Admin can sync the parts catalog across shops.'),
  validateBody(syncCatalogSchema),
  asyncHandler(async (req, res) => {
    const { sourceShopId, targetShopIds } = req.body as z.infer<typeof syncCatalogSchema>;

    const sourceShop = await prisma.shop.findUniqueOrThrow({
      where: { id: sourceShopId },
      select: { id: true, code: true }
    });

    const targetShops = await prisma.shop.findMany({
      where: { id: { in: targetShopIds } },
      select: { id: true, code: true }
    });
    if (targetShops.length !== targetShopIds.length) {
      throw new HttpError(400, 'One or more target shops were not found.');
    }
    if (targetShopIds.includes(sourceShopId)) {
      throw new HttpError(400, 'Source shop cannot also be a target shop.');
    }

    const sourceParts = await prisma.part.findMany({
      where: { shopId: sourceShopId, isArchived: false },
      include: { category: { select: { name: true } } },
      orderBy: { code: 'asc' }
    });

    const summary = {
      totalSourceParts: sourceParts.length,
      categoriesCreated: 0,
      partsCreated: 0,
      partsUpdated: 0,
      stocksInitialized: 0,
      targetShops: targetShops.map((s) => s.code)
    };

    for (const targetShopId of targetShopIds) {
      // Build category name → id map for target shop
      const existingCats = await prisma.partCategory.findMany({
        where: { shopId: targetShopId },
        select: { id: true, name: true }
      });
      const catByName = new Map(existingCats.map((c) => [c.name.toLowerCase(), c.id]));

      // Ensure all source categories exist in target shop
      const uniqueCatNames = [...new Set(sourceParts.map((p) => p.category.name))];
      for (const catName of uniqueCatNames) {
        if (!catByName.has(catName.toLowerCase())) {
          const created = await prisma.partCategory.create({
            data: { shopId: targetShopId, name: catName }
          });
          catByName.set(catName.toLowerCase(), created.id);
          summary.categoriesCreated++;
        }
      }

      // Build code → id map for existing parts in target shop
      const existingParts = await prisma.part.findMany({
        where: { shopId: targetShopId },
        select: { id: true, code: true }
      });
      const partByCode = new Map(existingParts.map((p) => [p.code.toLowerCase(), p.id]));

      for (const src of sourceParts) {
        const targetCatId = catByName.get(src.category.name.toLowerCase());
        if (!targetCatId) continue;

        const existingPartId = partByCode.get(src.code.toLowerCase());

        if (existingPartId) {
          // Update metadata but never touch quantities
          await prisma.part.update({
            where: { id: existingPartId },
            data: {
              name: src.name,
              categoryId: targetCatId,
              purchasePrice: src.purchasePrice,
              salePrice: src.salePrice,
              wholesalePrice: src.wholesalePrice,
              applicableModels: src.applicableModels,
              warrantyApplicable: src.warrantyApplicable,
              warrantyMonths: src.warrantyMonths,
              reorderLevel: src.reorderLevel
            }
          });
          // Initialise stock record if missing (e.g. after first sync)
          await prisma.inventoryStock.upsert({
            where: { shopId_partId: { shopId: targetShopId, partId: existingPartId } },
            update: {},
            create: { shopId: targetShopId, partId: existingPartId, quantity: 0, reserved: 0 }
          });
          summary.partsUpdated++;
        } else {
          // Create the part record in the target shop
          const created = await prisma.part.create({
            data: {
              shopId: targetShopId,
              categoryId: targetCatId,
              code: src.code,
              name: src.name,
              description: src.description,
              purchasePrice: src.purchasePrice,
              salePrice: src.salePrice,
              wholesalePrice: src.wholesalePrice,
              applicableModels: src.applicableModels,
              warrantyApplicable: src.warrantyApplicable,
              warrantyMonths: Math.max(src.warrantyMonths, MIN_PART_WARRANTY_MONTHS),
              reorderLevel: src.reorderLevel,
              isOnline: false
            }
          });
          await prisma.inventoryStock.create({
            data: { shopId: targetShopId, partId: created.id, quantity: 0, reserved: 0 }
          });
          summary.partsCreated++;
          summary.stocksInitialized++;
        }
      }
    }

    await audit(prisma, {
      shopId: sourceShopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'Part',
      entityId: sourceShopId,
      details: {
        operation: 'CATALOG_SYNC',
        sourceShop: sourceShop.code,
        ...summary
      }
    });

    res.json(summary);
  })
);
