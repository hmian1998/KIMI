import {
  FinancialDirection,
  FinancialSource,
  InventoryBulkImportRequestStatus,
  InventoryAdjustmentType,
  InventoryTxnType,
  PartPackageChangeActionType,
  PartPackageChangeRequestStatus,
  PartPackageChangeResultAction,
  PartVendorType,
  Prisma,
  ScrapEntryType,
  ScrapMetricUnit,
  StockAdjustmentRequestStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  normalizeApplicableModels,
  toCanonicalVehicleModel,
  VEHICLE_MODELS
} from '../../constants/vehicle-models.js';
import { isManagerialDesignation } from '../../constants/hr.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission, requireRole } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { hasApprovalAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import { assertFinancialPeriodOpen } from '../../utils/financial-period-lock.js';
import { randomUUID } from 'crypto';
import { allocateFifoCostBatches, createIncomingCostBatch } from '../../utils/inventory-costing.js';
import { buildInventoryAssetPostingSplit, createBalancedFinancialEntries } from '../../utils/financial.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizePurchaseSlabs } from '../../utils/purchase-slabs.js';
import { normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const MAIN_PRICE_MASTER_SHOP_CODE = 'MAIN';

const categorySchema = z.object({
  shopId: z.string().uuid(),
  name: z.string().min(2),
  description: z.string().optional()
});

const categoryListQuerySchema = z.object({
  shopId: z.string().uuid(),
  lookup: z.coerce.boolean().optional()
});

const partsQuerySchema = z.object({
  shopId: z.string().uuid(),
  vehicleModel: z.string().optional(),
  query: z.string().trim().max(120).optional(),
  includeArchived: z.coerce.boolean().optional(),
  lookup: z.coerce.boolean().optional()
});

const bulkReorderLevelUpdateSchema = z.object({
  shopId: z.string().uuid(),
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        reorderLevel: z.coerce.number().int().nonnegative()
      })
    )
    .min(1)
    .max(300)
});

const reorderForecastQuerySchema = z.object({
  shopId: z.string().uuid(),
  lookbackDays: z.coerce.number().int().min(7).max(180).optional().default(30),
  coverageDays: z.coerce.number().int().min(7).max(120).optional().default(30),
  limit: z.coerce.number().int().min(1).max(200).optional().default(80)
});

const purchaseSlabSchema = z.object({
  minQty: z.coerce.number().int().min(1),
  unitCost: z.coerce.number().nonnegative(),
  mrp: z.coerce.number().nonnegative().nullable().optional()
});

const partSchema = z.object({
  shopId: z.string().uuid(),
  categoryId: z.string().uuid(),
  code: z.string().min(2),
  uniquePartId: z.string().trim().min(2).max(80).optional(),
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
  purchaseSlabs: z.array(purchaseSlabSchema).optional(),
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

const combinedPartAuditQuerySchema = z.object({
  shopId: z.string().uuid(),
  query: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional().default(60)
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
  modelSnapshot: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((value, ctx) => {
      if (!value) {
        return undefined;
      }
      const canonical = toCanonicalVehicleModel(value);
      if (!canonical) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid vehicle model "${value}". Allowed: ${VEHICLE_MODELS.join(', ')}`
        });
        return z.NEVER;
      }
      return canonical;
    }),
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
  const raw = normalizeOptionalUppercaseText(value);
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

function isLabourServiceEntry(value?: string | null) {
  return String(value ?? '').toUpperCase().includes('LABOUR');
}

function assertNotLabourPartEntry(name?: string | null, description?: string | null) {
  if (isLabourServiceEntry(name) || isLabourServiceEntry(description)) {
    throw new HttpError(400, 'Entries containing LABOUR must be created as services, not parts.');
  }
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
const AHL_ATLAS_SUPPLIER_CODES = ['105234', '105948'] as const;
const MARKET_SUPPLIER_CODE = 'MARKET';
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

function normalizeUniquePartId(rawValue: string | null | undefined, fallbackCode: string) {
  const candidate = (rawValue?.trim() || fallbackCode.trim()).replace(/\s+/g, '');
  return candidate.toUpperCase();
}

async function assertUniquePartCode(shopId: string, code: string, excludeId?: string) {
  const normalizedCode = normalizeUppercaseText(code);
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

async function assertUniqueCombinedPartId(shopId: string, uniquePartId: string, excludeId?: string) {
  const normalizedUniquePartId = normalizeUniquePartId(uniquePartId, uniquePartId);
  if (!normalizedUniquePartId) {
    return normalizedUniquePartId;
  }

  const existing = await prisma.part.findFirst({
    where: {
      shopId,
      ...(excludeId ? { NOT: { id: excludeId } } : {}),
      uniquePartId: {
        equals: normalizedUniquePartId,
        mode: Prisma.QueryMode.insensitive
      }
    },
    select: {
      id: true,
      code: true,
      name: true,
      uniquePartId: true
    }
  });

  if (existing) {
    throw new HttpError(
      409,
      `ERROR: Combined Part ID ${existing.uniquePartId ?? normalizedUniquePartId} is already assigned to ${existing.code} - ${existing.name} in this shop.`
    );
  }

  return normalizedUniquePartId;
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

const PACKAGE_CHANGE_REQUEST_PREFIX = 'PKG';

async function generatePackageChangeRequestNo(db: Prisma.TransactionClient | typeof prisma, offset = 0) {
  const latest = await db.partPackageChangeRequest.findFirst({
    where: { requestNo: { startsWith: `${PACKAGE_CHANGE_REQUEST_PREFIX}-` } },
    select: { requestNo: true },
    orderBy: { requestNo: 'desc' }
  });

  return nextCodeFromLatest(PACKAGE_CHANGE_REQUEST_PREFIX, latest?.requestNo, offset);
}

function isPackageApprover(req: Request) {
  if (req.user?.roles.includes('System Admin')) {
    return true;
  }

  return isManagerialDesignation(req.user?.employeeProfile?.designation);
}

function canAccessPackageRequestDesk(req: Request) {
  return Boolean(req.user?.roles.includes('System Admin') || req.user?.permissions.includes(PERMISSIONS.INVENTORY_MANAGE) || isPackageApprover(req));
}

async function assertNoPendingPackageChangeRequest(packageId: string) {
  const existing = await prisma.partPackageChangeRequest.findFirst({
    where: {
      packageId,
      status: PartPackageChangeRequestStatus.REQUESTED
    }
  });

  if (existing) {
    throw new HttpError(409, 'A package change request is already waiting for approval.');
  }
}

function normalizePackageChangePayload(
  payload: z.infer<typeof packageChangePayloadSchema>,
  packageCode: string
) {
  const normalizedItems = payload.items.map((item) => ({
    partId: item.partId,
    quantity: item.quantity,
    unitPrice: item.unitPrice
  }));

  const duplicatePartIds = normalizedItems
    .map((item) => item.partId)
    .filter((partId, index, list) => list.indexOf(partId) !== index);
  if (duplicatePartIds.length > 0) {
    throw new HttpError(400, 'A package cannot contain the same part more than once.');
  }

  return {
    name: normalizeUppercaseText(payload.name),
    description: normalizeOptionalUppercaseText(payload.description ?? null),
    packageCost: Number(getPackageCostSubtotal(normalizedItems).toFixed(2)),
    applicableModels: normalizeApplicableModels(payload.applicableModels ?? []).values,
    isActive: payload.isActive,
    items: normalizedItems,
    code: packageCode
  };
}

async function assertPackageDefinitionMasterShop(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { id: true, code: true, name: true, supportsServices: true }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found.');
  }

  if (shop.supportsServices) {
    throw new HttpError(400, 'Service shops do not manage package definitions.');
  }

  if (shop.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
    throw new HttpError(400, 'Package definitions are managed only in MAIN Store and synced to other non-service shops.');
  }

  return shop;
}

async function ensurePackageSyncTargetPart(
  tx: Prisma.TransactionClient,
  params: {
    targetShopId: string;
    sourcePartId: string;
  }
) {
  const sourcePart = await tx.part.findUnique({
    where: { id: params.sourcePartId },
    select: {
      id: true,
      code: true,
      uniquePartId: true,
      name: true,
      description: true,
      purchasePrice: true,
      salePrice: true,
      wholesalePrice: true,
      warrantyApplicable: true,
      warrantyMonths: true,
      reorderLevel: true,
      isOnline: true,
      applicableModels: true,
      isArchived: true,
      vendorType: true,
      category: {
        select: {
          name: true,
          description: true
        }
      }
    }
  });

  if (!sourcePart) {
    throw new HttpError(404, 'Package component part no longer exists.');
  }

  const normalizedUniquePartId = normalizeUniquePartId(sourcePart.uniquePartId, sourcePart.code);
  const targetPart = normalizedUniquePartId
    ? await tx.part.findFirst({
        where: {
          shopId: params.targetShopId,
          OR: [
            {
              uniquePartId: {
                equals: normalizedUniquePartId,
                mode: Prisma.QueryMode.insensitive
              }
            },
            {
              code: {
                equals: sourcePart.code,
                mode: Prisma.QueryMode.insensitive
              }
            }
          ]
        },
        select: { id: true }
      })
    : await tx.part.findFirst({
        where: {
          shopId: params.targetShopId,
          code: {
            equals: sourcePart.code,
            mode: Prisma.QueryMode.insensitive
          }
        },
        select: { id: true }
      });

  if (!targetPart) {
    const targetCategory = await tx.partCategory.upsert({
      where: {
        shopId_name: {
          shopId: params.targetShopId,
          name: sourcePart.category.name
        }
      },
      update: {
        description: sourcePart.category.description ?? undefined
      },
      create: {
        shopId: params.targetShopId,
        name: sourcePart.category.name,
        description: sourcePart.category.description ?? undefined
      },
      select: { id: true }
    });

    return tx.part.create({
      data: {
        shopId: params.targetShopId,
        categoryId: targetCategory.id,
        code: sourcePart.code,
        uniquePartId: normalizedUniquePartId,
        name: sourcePart.name,
        description: sourcePart.description,
        purchasePrice: sourcePart.purchasePrice,
        salePrice: sourcePart.salePrice,
        wholesalePrice: sourcePart.wholesalePrice,
        warrantyApplicable: sourcePart.warrantyApplicable,
        warrantyMonths: sourcePart.warrantyMonths,
        reorderLevel: sourcePart.reorderLevel,
        isOnline: sourcePart.isOnline,
        applicableModels: sourcePart.applicableModels,
        isArchived: sourcePart.isArchived,
        vendorType: sourcePart.vendorType,
        masterSyncDate: new Date()
      },
      select: { id: true }
    });
  }

  return targetPart;
}

async function syncPackageDefinitionFromMain(
  tx: Prisma.TransactionClient,
  packageId: string
) {
  const sourcePackage = await tx.partPackage.findUnique({
    where: { id: packageId },
    include: {
      shop: { select: { code: true } },
      items: {
        orderBy: { createdAt: 'asc' },
        select: {
          partId: true,
          quantity: true,
          unitPrice: true
        }
      }
    }
  });

  if (!sourcePackage || sourcePackage.shop.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
    return;
  }

  const targetShops = await tx.shop.findMany({
    where: {
      id: { not: sourcePackage.shopId },
      isActive: true,
      supportsServices: false
    },
    select: { id: true }
  });

  for (const targetShop of targetShops) {
    const targetItems = await Promise.all(
      sourcePackage.items.map(async (item) => {
        const targetPart = await ensurePackageSyncTargetPart(tx, {
          targetShopId: targetShop.id,
          sourcePartId: item.partId
        });
        return {
          partId: targetPart.id,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice ?? 0)
        };
      })
    );

    const packageCost = Number(getPackageCostSubtotal(targetItems).toFixed(2));
    const targetExisting = await tx.partPackage.findUnique({
      where: {
        shopId_code: {
          shopId: targetShop.id,
          code: sourcePackage.code
        }
      }
    });

    if (targetExisting) {
      await tx.partPackage.update({
        where: { id: targetExisting.id },
        data: {
          name: sourcePackage.name,
          description: sourcePackage.description,
          packageCost,
          applicableModels: sourcePackage.applicableModels,
          isActive: sourcePackage.isActive,
          isArchived: sourcePackage.isArchived,
          archivedAt: sourcePackage.isArchived ? sourcePackage.archivedAt ?? new Date() : null
        }
      });
      await tx.partPackageItem.deleteMany({ where: { packageId: targetExisting.id } });
      if (targetItems.length > 0) {
        await tx.partPackageItem.createMany({
          data: targetItems.map((item) => ({
            packageId: targetExisting.id,
            partId: item.partId,
            quantity: item.quantity,
            unitPrice: item.unitPrice
          }))
        });
      }
    } else {
      const created = await tx.partPackage.create({
        data: {
          shopId: targetShop.id,
          code: sourcePackage.code,
          name: sourcePackage.name,
          description: sourcePackage.description,
          packageCost,
          applicableModels: sourcePackage.applicableModels,
          isActive: sourcePackage.isActive,
          isArchived: sourcePackage.isArchived,
          archivedAt: sourcePackage.isArchived ? sourcePackage.archivedAt ?? new Date() : null
        }
      });
      if (targetItems.length > 0) {
        await tx.partPackageItem.createMany({
          data: targetItems.map((item) => ({
            packageId: created.id,
            partId: item.partId,
            quantity: item.quantity,
            unitPrice: item.unitPrice
          }))
        });
      }
    }
  }
}

async function deleteSyncedPackageDefinitionsFromMain(
  tx: Prisma.TransactionClient,
  params: {
    sourceShopId: string;
    packageCode: string;
  }
) {
  const targetShops = await tx.shop.findMany({
    where: {
      id: { not: params.sourceShopId },
      isActive: true,
      supportsServices: false
    },
    select: { id: true }
  });

  for (const targetShop of targetShops) {
    const targetPackage = await tx.partPackage.findUnique({
      where: {
        shopId_code: {
          shopId: targetShop.id,
          code: params.packageCode
        }
      },
      include: { stockEntries: { select: { boxedQty: true } } }
    });

    if (!targetPackage) {
      continue;
    }

    const boxedQty = targetPackage.stockEntries.reduce((sum, row) => sum + Number(row.boxedQty ?? 0), 0);
    if (boxedQty > 0) {
      await tx.partPackage.update({
        where: { id: targetPackage.id },
        data: {
          isArchived: true,
          archivedAt: new Date(),
          isActive: false
        }
      });
    } else {
      await tx.partPackage.delete({ where: { id: targetPackage.id } });
    }
  }
}

async function recalculatePackageCost(
  tx: Prisma.TransactionClient,
  packageId: string
) {
  const items = await tx.partPackageItem.findMany({
    where: { packageId },
    select: { quantity: true, unitPrice: true }
  });

  const packageCost = Number(getPackageCostSubtotal(items).toFixed(2));

  return tx.partPackage.update({
    where: { id: packageId },
    data: { packageCost }
  });
}

function packageRequiresApproval(pkg: {
  isActive: boolean;
  isArchived?: boolean;
  stockEntries?: Array<{ boxedQty: number }>;
}) {
  return Boolean(pkg.isArchived || pkg.isActive || (pkg.stockEntries?.length ?? 0) > 0);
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
      uniquePartId?: string | null;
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

  const normalizedUniquePartId = normalizeUniquePartId(params.sourcePart.uniquePartId, params.sourcePart.code);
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
  syncData.uniquePartId = normalizedUniquePartId;

  const synced = await tx.part.updateMany({
    where: {
      shopId: { not: params.sourceShopId },
      OR: [
        {
          uniquePartId: {
            equals: normalizedUniquePartId,
            mode: Prisma.QueryMode.insensitive
          }
        },
        {
          AND: [
            { uniquePartId: null },
            {
              code: {
                equals: params.sourcePart.code,
                mode: Prisma.QueryMode.insensitive
              }
            }
          ]
        }
      ]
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

    assertNotLabourPartEntry(row.partName ?? existing.name, row.description ?? existing.description);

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
            uniquePartId: updatedPart.uniquePartId,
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
    guessedModels.add('PRIDOR');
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
    guessedModels.add('CG125S');
  }
  if (upper.includes('CG125') || upper.includes('CG-125')) {
    guessedModels.add('CG125');
  }

  if (upper.includes('CGDREAM') || upper.includes('CG DREAM') || upper.includes('CG-DREAM')) {
    guessedModels.add('CG DREAM');
  }
  if (upper.includes('CD DREAM') || upper.includes('CD70 DREAM') || upper.includes('CD-DREAM')) {
    guessedModels.add('CD70 DREAM');
  }
  if (upper.includes('CD70') || upper.includes('CD-70')) {
    guessedModels.add('CD70');
  }

  if (upper.includes('CD100') || upper.includes('CD-100')) {
    guessedModels.add('CD100');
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

function parseAhlQtySlab(value: string | undefined): number {
  const normalized = String(value ?? '').trim();
  if (!normalized) {
    return 1;
  }

  const numericMatch = normalized.match(/\d+/);
  if (!numericMatch) {
    return 1;
  }

  return Math.max(1, Number.parseInt(numericMatch[0] ?? '1', 10));
}

export const inventoryRouter = Router();
inventoryRouter.use(authRequired);

inventoryRouter.get(
  '/categories',
  validateQuery(categoryListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, lookup } = req.query as z.infer<typeof categoryListQuerySchema>;
    assertShopAccess(req, shopId);

    const categories = await prisma.partCategory.findMany({
      where: { shopId },
      ...(lookup
        ? {
            select: {
              id: true,
              name: true
            }
          }
        : {}),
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
    await assertMainStoreEntity(req.body.shopId, 'Product category management');
    const category = await prisma.partCategory.create({
      data: {
        shopId: req.body.shopId,
        name: normalizeUppercaseText(req.body.name),
        description: normalizeOptionalUppercaseText(req.body.description)
      }
    });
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
        name: normalizeUppercaseText(name),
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
    const lookupOnly =
      typeof req.query.lookup === 'boolean' ? req.query.lookup : req.query.lookup === 'true';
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

    const parts = lookupOnly
      ? await prisma.part.findMany({
          where,
          select: {
            id: true,
            code: true,
            name: true,
            categoryId: true,
            purchasePrice: true,
            salePrice: true,
            wholesalePrice: true,
            applicableModels: true,
            warrantyApplicable: true,
            warrantyMonths: true,
            inventoryStocks: {
              where: { shopId },
              select: { quantity: true, reserved: true, shelf: true }
            }
          },
          orderBy: { createdAt: 'desc' }
        })
      : await prisma.part.findMany({
          where,
          include: {
            category: true,
            purchaseSlabs: {
              orderBy: { minQty: 'asc' }
            },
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
  '/listing',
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
        purchaseSlabs: {
          orderBy: { minQty: 'asc' }
        },
        inventoryStocks: {
          where: { shopId },
          select: {
            id: true,
            quantity: true,
            reserved: true,
            shelf: true,
            updatedAt: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    const mappedParts = parts.map((part) => ({
      id: part.id,
      code: part.code,
      uniquePartId: part.uniquePartId,
      name: part.name,
      categoryId: part.categoryId,
      categoryName: part.category?.name ?? undefined,
      category: part.category
        ? {
            id: part.category.id,
            name: part.category.name
          }
        : undefined,
      salePrice: part.salePrice,
      wholesalePrice: part.wholesalePrice,
      purchasePrice: part.purchasePrice,
      masterSyncDate: part.masterSyncDate,
      reorderLevel: part.reorderLevel,
      applicableModels: part.applicableModels,
      warrantyApplicable: part.warrantyApplicable,
      warrantyMonths: part.warrantyMonths,
      isOnline: part.isOnline,
      description: part.description,
      isArchived: part.isArchived,
      archivedAt: part.archivedAt,
      purchaseSlabs: part.purchaseSlabs,
      stockQuantity: part.inventoryStocks[0]?.quantity ?? 0,
      reservedQuantity: part.inventoryStocks[0]?.reserved ?? 0,
      shelf: part.inventoryStocks[0]?.shelf ?? null,
      availableQuantity: Math.max(
        0,
        Number(part.inventoryStocks[0]?.quantity ?? 0) - Number(part.inventoryStocks[0]?.reserved ?? 0)
      )
    }));

    const partById = new Map(mappedParts.map((part) => [part.id, part]));
    const stocks = parts
      .flatMap((part) =>
        part.inventoryStocks.map((stock) => ({
          id: stock.id,
          shopId,
          partId: part.id,
          quantity: stock.quantity,
          reserved: stock.reserved,
          shelf: stock.shelf,
          updatedAt: stock.updatedAt,
          part: partById.get(part.id)
        }))
      )
      .filter((stock) => Boolean(stock.part));
    stocks.sort((left, right) => String(left.part?.name ?? '').localeCompare(String(right.part?.name ?? '')));

    res.json({
      parts: mappedParts,
      stocks
    });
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
    const { openingStock, openingStockNote, masterSyncFields, shelf, uniquePartId, purchaseSlabs, ...data } = req.body;
    const normalizedMasterSyncFields = normalizeMasterSyncFields(masterSyncFields);
    const normalizedPurchaseSlabs = normalizePurchaseSlabs(purchaseSlabs ?? []);
    const { values: normalizedApplicableModels, invalid: invalidApplicableModels } =
      normalizeApplicableModels(data.applicableModels);
    if (invalidApplicableModels.length > 0) {
      throw new HttpError(
        400,
        `Invalid applicable model(s): ${invalidApplicableModels.join(', ')}. Allowed: ${VEHICLE_MODELS.join(', ')}`
      );
    }

    assertShopAccess(req, data.shopId);
    await assertMainStoreEntity(data.shopId, 'Product master management');
    const shop = await prisma.shop.findUniqueOrThrow({
      where: { id: data.shopId },
      select: { code: true }
    });
    const normalizedCode = await assertUniquePartCode(data.shopId, data.code);
    const normalizedUniquePartId = normalizeUniquePartId(uniquePartId, normalizedCode);
    if (uniquePartId && shop.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
      throw new HttpError(403, 'Combined Part ID can only be managed from MAIN Store.');
    }
    await assertUniqueCombinedPartId(data.shopId, normalizedUniquePartId);

    const normalizedData = {
      ...data,
      code: normalizedCode,
      uniquePartId: normalizedUniquePartId,
      name: normalizeUppercaseText(data.name),
      description: normalizeOptionalUppercaseText(data.description),
      purchasePrice: Number(normalizedPurchaseSlabs[0]?.unitCost ?? data.purchasePrice),
      salePrice: Number(normalizedPurchaseSlabs[0]?.mrp ?? data.salePrice),
      wholesalePrice:
        data.wholesalePrice && Number(data.wholesalePrice) > 0
          ? data.wholesalePrice
          : Number(normalizedPurchaseSlabs[0]?.mrp ?? data.salePrice),
      masterSyncDate: normalizedMasterSyncFields.includes('DATE') ? new Date() : undefined,
      applicableModels: normalizedApplicableModels,
      warrantyApplicable: true,
      warrantyMonths: Math.max(Number(data.warrantyMonths ?? MIN_PART_WARRANTY_MONTHS), MIN_PART_WARRANTY_MONTHS)
    };
    assertNotLabourPartEntry(normalizedData.name, normalizedData.description);
    if ((openingStock ?? 0) > 0 && !req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'Opening stock can only be set by System Admin.');
    }

    const normalizedOpeningStockNote = normalizeOptionalUppercaseText(openingStockNote);
    if ((openingStock ?? 0) > 0 && (!normalizedOpeningStockNote || normalizedOpeningStockNote.length < 5)) {
      throw new HttpError(400, 'Opening stock note is required when opening stock is greater than zero.');
    }

    const part = await prisma.$transaction(async (tx) => {
      const created = await tx.part.create({ data: normalizedData });

      if (normalizedPurchaseSlabs.length > 0) {
        await tx.partPurchaseSlab.createMany({
          data: normalizedPurchaseSlabs.map((slab) => ({
            partId: created.id,
            minQty: slab.minQty,
            unitCost: slab.unitCost,
            mrp: slab.mrp
          }))
        });
      }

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

        await createIncomingCostBatch(tx, {
          shopId: normalizedData.shopId,
          partId: created.id,
          quantity: openingStock ?? 0,
          unitCost: created.purchasePrice
        });
      }

      await propagateMainStoreMasterFields(tx, {
        sourceShopId: normalizedData.shopId,
        sourcePart: {
          code: created.code,
          uniquePartId: created.uniquePartId,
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
        uniquePartId: part.uniquePartId,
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
    await assertMainStoreEntity(shopId, 'Product master bulk import');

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
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'bulk-inventory-import')
    ) {
      throw new HttpError(403, 'Bulk import approval is restricted to approvers with bulk-inventory-import queue access.');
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

      await assertFinancialPeriodOpen(tx, {
        shopId: request.shopId,
        actionDate: new Date(),
        actionLabel: 'bulk inventory imports'
      });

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

    const groupedByCode = new Map<string, AhlPriceListRow[]>();
    const duplicateNotes: string[] = [];

    for (const row of rows as AhlPriceListRow[]) {
      const normalizedCode = row.partCode.trim().toUpperCase();
      const normalizedRow = {
        ...row,
        partCode: normalizedCode,
        partName: row.partName.trim()
      };
      const existingRows = groupedByCode.get(normalizedCode) ?? [];
      existingRows.push(normalizedRow);
      groupedByCode.set(normalizedCode, existingRows);
    }

    const existingParts = await prisma.part.findMany({
      where: {
        shopId,
        code: { in: Array.from(groupedByCode.keys()) }
      },
      include: {
        inventoryStocks: {
          where: { shopId },
          select: { id: true }
        },
        purchaseSlabs: true
      }
    });
    const existingByCode = new Map(existingParts.map((part) => [part.code.trim().toUpperCase(), part]));
    const now = new Date();
    let createdCount = 0;
    let updatedCount = 0;
    let syncedOtherShops = 0;

    await prisma.$transaction(async (tx) => {
      await tx.supplier.upsert({
        where: { shopId_code: { shopId, code: AHL_ATLAS_SUPPLIER_CODES[0] } },
        create: { shopId, code: AHL_ATLAS_SUPPLIER_CODES[0], name: 'Atlas Honda' },
        update: { name: 'Atlas Honda' }
      });
      await tx.supplier.upsert({
        where: { shopId_code: { shopId, code: AHL_ATLAS_SUPPLIER_CODES[1] } },
        create: { shopId, code: AHL_ATLAS_SUPPLIER_CODES[1], name: 'Atlas Honda' },
        update: { name: 'Atlas Honda' }
      });
      await tx.supplier.upsert({
        where: { shopId_code: { shopId, code: MARKET_SUPPLIER_CODE } },
        create: { shopId, code: MARKET_SUPPLIER_CODE, name: 'Market' },
        update: { name: 'Market' }
      });

      await tx.part.updateMany({
        where: {
          shopId,
          code: { notIn: Array.from(groupedByCode.keys()) }
        },
        data: {
          vendorType: PartVendorType.MARKET
        }
      });

      for (const [partCode, groupedRows] of groupedByCode.entries()) {
        const existing = existingByCode.get(partCode);
        const rowsByMinQty = new Map<number, AhlPriceListRow>();
        for (const row of groupedRows) {
          const minQty = parseAhlQtySlab(row.qtySlab);
          const previous = rowsByMinQty.get(minQty);
          if (previous) {
            duplicateNotes.push(
              `Duplicate slab ${partCode} @ min qty ${minQty} at rows ${previous.rowNo ?? '-'} and ${row.rowNo ?? '-'}; kept the latest row.`
            );
          }
          rowsByMinQty.set(minQty, row);
        }

        const slabRows = normalizePurchaseSlabs(
          Array.from(rowsByMinQty.entries()).map(([minQty, row]) => ({
            minQty,
            unitCost: row.dealerPrice,
            mrp: row.mrp,
            row
          }))
        );
        const primaryRow = slabRows[0]?.row ?? groupedRows[0];
        if (isLabourServiceEntry(primaryRow.partName)) {
          duplicateNotes.push(`Skipped ${partCode} because LABOUR entries belong in Services, not Parts.`);
          continue;
        }
        const applicableModels = mapAhlModelToApplicableModels(primaryRow.model);
        const description = buildAhlImportDescription(primaryRow);
        const basePurchasePrice = Number(slabRows[0]?.unitCost ?? primaryRow.dealerPrice);
        const salePrice = Number(primaryRow.mrp ?? slabRows[0]?.mrp ?? 0);

        if (existing) {
          const updated = await tx.part.update({
            where: { id: existing.id },
            data: {
              uniquePartId: existing.uniquePartId ?? normalizeUniquePartId(undefined, partCode),
              name: primaryRow.partName,
              vendorType: PartVendorType.ATLAS_HONDA,
              purchasePrice: basePurchasePrice,
              salePrice,
              wholesalePrice:
                Number((existing as typeof existing & { wholesalePrice?: Prisma.Decimal }).wholesalePrice ?? 0) > 0
                  ? Number((existing as typeof existing & { wholesalePrice?: Prisma.Decimal }).wholesalePrice ?? 0)
                  : salePrice,
              applicableModels: applicableModels.length > 0 ? applicableModels : existing.applicableModels,
              description: existing.description?.trim() ? existing.description : description,
              masterSyncDate: now
            },
            select: { code: true, id: true, uniquePartId: true, name: true, purchasePrice: true, salePrice: true, masterSyncDate: true }
          });

          await tx.partPurchaseSlab.deleteMany({ where: { partId: existing.id } });
          if (slabRows.length > 0) {
            await tx.partPurchaseSlab.createMany({
              data: slabRows.map((slab) => ({
                partId: existing.id,
                minQty: slab.minQty,
                unitCost: slab.unitCost,
                mrp: slab.mrp
              }))
            });
          }

          syncedOtherShops += await propagateMainStoreMasterFields(tx, {
            sourceShopId: shopId,
            sourcePart: {
              code: updated.code,
              uniquePartId: updated.uniquePartId,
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
            code: partCode,
            uniquePartId: normalizeUniquePartId(undefined, partCode),
            name: primaryRow.partName,
            description,
            vendorType: PartVendorType.ATLAS_HONDA,
            purchasePrice: basePurchasePrice,
            salePrice,
            wholesalePrice: salePrice,
            applicableModels,
            warrantyApplicable: true,
            warrantyMonths: MIN_PART_WARRANTY_MONTHS,
            reorderLevel: 0,
            isOnline: false,
            masterSyncDate: now,
            purchaseSlabs: {
              create: slabRows.map((slab) => ({
                minQty: slab.minQty,
                unitCost: slab.unitCost,
                mrp: slab.mrp
              }))
            }
          },
          select: {
            id: true,
            code: true,
            uniquePartId: true,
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
            uniquePartId: created.uniquePartId,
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
        uniqueCodes: groupedByCode.size,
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
      uniqueCodes: groupedByCode.size,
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
    await assertMainStoreEntity(existing.shopId, 'Product master management');
    if (existing.isArchived && !req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'Archived products can only be updated by System Admin after unarchive.');
    }

    const { masterSyncFields, shelf, uniquePartId, purchaseSlabs, ...bodyData } = req.body;
    const normalizedMasterSyncFields = normalizeMasterSyncFields(masterSyncFields);
    const normalizedPurchaseSlabs = purchaseSlabs === undefined ? undefined : normalizePurchaseSlabs(purchaseSlabs);
    const existingShop = await prisma.shop.findUniqueOrThrow({
      where: { id: existing.shopId },
      select: { code: true }
    });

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
      ...(typeof bodyData.code === 'string' ? { code: normalizeUppercaseText(bodyData.code) } : {}),
      ...(typeof bodyData.name === 'string' ? { name: normalizeUppercaseText(bodyData.name) } : {}),
      ...(bodyData.description !== undefined ? { description: normalizeOptionalUppercaseText(bodyData.description) } : {}),
      ...(normalizedPurchaseSlabs?.[0]
        ? {
            purchasePrice: normalizedPurchaseSlabs[0].unitCost,
            ...(bodyData.salePrice === undefined && normalizedPurchaseSlabs[0].mrp != null
              ? { salePrice: normalizedPurchaseSlabs[0].mrp }
              : {})
          }
        : {}),
      ...((bodyData.wholesalePrice === undefined || Number(bodyData.wholesalePrice) <= 0)
        ? { wholesalePrice: bodyData.salePrice ?? normalizedPurchaseSlabs?.[0]?.mrp ?? Number(existing.salePrice) }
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

    const nextCode =
      typeof bodyData.code === 'string' ? await assertUniquePartCode(existing.shopId, bodyData.code, existing.id) : existing.code;
    if (typeof bodyData.code === 'string') {
      normalizedData.code = nextCode;
    }

    if (uniquePartId && existingShop.code !== MAIN_PRICE_MASTER_SHOP_CODE) {
      throw new HttpError(403, 'Combined Part ID can only be managed from MAIN Store.');
    }

    const normalizedUniquePartId = normalizeUniquePartId(uniquePartId ?? existing.uniquePartId, nextCode);
    await assertUniqueCombinedPartId(existing.shopId, normalizedUniquePartId, existing.id);
    normalizedData.uniquePartId = normalizedUniquePartId;
    assertNotLabourPartEntry(
      typeof normalizedData.name === 'string' ? normalizedData.name : existing.name,
      typeof normalizedData.description === 'string' ? normalizedData.description : existing.description
    );

    const part = await prisma.$transaction(async (tx) => {
      const updated = await tx.part.update({ where: { id: req.params.id }, data: normalizedData });

      if (normalizedPurchaseSlabs !== undefined) {
        await tx.partPurchaseSlab.deleteMany({ where: { partId: existing.id } });
        if (normalizedPurchaseSlabs.length > 0) {
          await tx.partPurchaseSlab.createMany({
            data: normalizedPurchaseSlabs.map((slab) => ({
              partId: existing.id,
              minQty: slab.minQty,
              unitCost: slab.unitCost,
              mrp: slab.mrp
            }))
          });
        }
      }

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
          uniquePartId: updated.uniquePartId,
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

inventoryRouter.patch(
  '/parts/reorder-levels/bulk',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(bulkReorderLevelUpdateSchema),
  asyncHandler(async (req, res) => {
    const { shopId, items } = req.body as z.infer<typeof bulkReorderLevelUpdateSchema>;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId, 'Product reorder level management');

    const normalizedItems = Array.from(
      new Map(items.map((item) => [item.partId, { partId: item.partId, reorderLevel: Number(item.reorderLevel) }])).values()
    );
    const partIds = normalizedItems.map((item) => item.partId);
    const parts = await prisma.part.findMany({
      where: {
        id: { in: partIds },
        shopId
      },
      select: {
        id: true,
        code: true,
        reorderLevel: true
      }
    });

    if (parts.length !== partIds.length) {
      throw new HttpError(404, 'One or more selected products were not found in this shop.');
    }

    const partsById = new Map(parts.map((part) => [part.id, part]));

    const updated = await prisma.$transaction(async (tx) => {
      const changed: Array<{ partId: string; code: string; from: number; to: number }> = [];

      for (const item of normalizedItems) {
        const part = partsById.get(item.partId);
        if (!part) {
          continue;
        }
        const nextReorderLevel = Number(item.reorderLevel);
        const currentReorderLevel = Number(part.reorderLevel ?? 0);
        if (currentReorderLevel === nextReorderLevel) {
          continue;
        }

        await tx.part.update({
          where: { id: part.id },
          data: { reorderLevel: nextReorderLevel }
        });

        changed.push({
          partId: part.id,
          code: part.code,
          from: currentReorderLevel,
          to: nextReorderLevel
        });
      }

      return changed;
    });

    await audit(prisma, {
      shopId,
      userId: req.user?.id,
      action: 'BULK_UPDATE_REORDER_LEVEL',
      entity: 'Part',
      entityId: shopId,
      details: {
        updatedCount: updated.length,
        updated
      }
    });

    res.json({
      updatedCount: updated.length,
      updated
    });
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
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'product-delete')
    ) {
      throw new HttpError(403, 'Product delete approval is restricted to approvers with product-delete queue access.');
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
      select: {
        id: true,
        shopId: true,
        partId: true,
        quantity: true,
        reserved: true,
        shelf: true,
        updatedAt: true,
        part: {
          select: {
            id: true,
            code: true,
            name: true,
            description: true,
            salePrice: true,
            wholesalePrice: true,
            reorderLevel: true,
            applicableModels: true,
            warrantyApplicable: true,
            isArchived: true,
            category: {
              select: {
                id: true,
                name: true
              }
            }
          }
        }
      },
      orderBy: { part: { name: 'asc' } }
    });

    res.json(stocks);
  })
);

inventoryRouter.get(
  '/parts/combined-audit',
  requireRole(['System Admin'], 'Only System Admin can review the Combined Catalog audit.'),
  validateQuery(combinedPartAuditQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, query, limit } = req.query as z.infer<typeof combinedPartAuditQuerySchema>;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId, 'Combined catalog audit');

    const normalizedQuery = query?.trim().toLowerCase() ?? '';

    const sourceParts = await prisma.part.findMany({
      where: {
        shopId,
        isArchived: false,
        ...(normalizedQuery
          ? {
              OR: [
                { code: { contains: normalizedQuery, mode: Prisma.QueryMode.insensitive } },
                { name: { contains: normalizedQuery, mode: Prisma.QueryMode.insensitive } },
                { uniquePartId: { contains: normalizedQuery, mode: Prisma.QueryMode.insensitive } }
              ]
            }
          : {})
      },
      include: {
        category: {
          select: { name: true }
        },
        inventoryStocks: {
          where: { shopId }
        }
      },
      orderBy: { updatedAt: 'desc' },
      take: limit
    });

    const normalizedIds = Array.from(
      new Set(sourceParts.map((part) => normalizeUniquePartId(part.uniquePartId, part.code)))
    );
    const sourceCodes = Array.from(new Set(sourceParts.map((part) => part.code)));

    const linkedParts = normalizedIds.length
      ? await prisma.part.findMany({
          where: {
            OR: [
              { uniquePartId: { in: normalizedIds } },
              {
                AND: [{ uniquePartId: null }, { code: { in: sourceCodes } }]
              }
            ]
          },
          include: {
            shop: {
              select: {
                id: true,
                code: true,
                name: true
              }
            },
            category: {
              select: {
                name: true
              }
            },
            inventoryStocks: true
          },
          orderBy: [{ shop: { code: 'asc' } }, { code: 'asc' }]
        })
      : [];

    const linkedRowsByCombinedId = new Map<
      string,
      Array<{
        shopId: string;
        shopCode: string;
        shopName: string;
        partId: string;
        code: string;
        uniquePartId: string;
        name: string;
        categoryName: string;
        purchasePrice: number;
        salePrice: number;
        wholesalePrice: number;
        quantity: number;
        reserved: number;
        shelf: string | null;
        masterSyncDate: Date | null;
        updatedAt: Date;
        isSource: boolean;
      }>
    >();

    for (const linkedPart of linkedParts) {
      const combinedId = normalizeUniquePartId(linkedPart.uniquePartId, linkedPart.code);
      const linkedStock =
        linkedPart.inventoryStocks.find((entry) => entry.shopId === linkedPart.shopId) ?? linkedPart.inventoryStocks[0] ?? null;
      if (!linkedRowsByCombinedId.has(combinedId)) {
        linkedRowsByCombinedId.set(combinedId, []);
      }
      linkedRowsByCombinedId.get(combinedId)!.push({
        shopId: linkedPart.shop.id,
        shopCode: linkedPart.shop.code,
        shopName: linkedPart.shop.name,
        partId: linkedPart.id,
        code: linkedPart.code,
        uniquePartId: combinedId,
        name: linkedPart.name,
        categoryName: linkedPart.category.name,
        purchasePrice: Number(linkedPart.purchasePrice),
        salePrice: Number(linkedPart.salePrice),
        wholesalePrice: Number(linkedPart.wholesalePrice),
        quantity: Number(linkedStock?.quantity ?? 0),
        reserved: Number(linkedStock?.reserved ?? 0),
        shelf: linkedStock?.shelf ?? null,
        masterSyncDate: linkedPart.masterSyncDate,
        updatedAt: linkedStock?.updatedAt ?? linkedPart.updatedAt,
        isSource: linkedPart.shopId === shopId
      });
    }

    const groups = sourceParts.map((sourcePart) => {
      const combinedId = normalizeUniquePartId(sourcePart.uniquePartId, sourcePart.code);
      const sourceStock = sourcePart.inventoryStocks[0] ?? null;
      const rows = (linkedRowsByCombinedId.get(combinedId) ?? [])
        .sort((left, right) => {
          if (left.isSource !== right.isSource) {
            return left.isSource ? -1 : 1;
          }
          return left.shopCode.localeCompare(right.shopCode);
        });

      const nameMismatch = rows.some((row) => row.name !== sourcePart.name);
      const priceMismatch = rows.some(
        (row) =>
          row.purchasePrice !== Number(sourcePart.purchasePrice) ||
          row.salePrice !== Number(sourcePart.salePrice) ||
          row.wholesalePrice !== Number(sourcePart.wholesalePrice)
      );

      return {
        uniquePartId: combinedId,
        sourcePartId: sourcePart.id,
        sourceCode: sourcePart.code,
        sourceName: sourcePart.name,
        sourceCategoryName: sourcePart.category.name,
        sourceQuantity: Number(sourceStock?.quantity ?? 0),
        sourceReserved: Number(sourceStock?.reserved ?? 0),
        linkedShops: rows.length,
        linkedShopCodes: rows.map((row) => row.shopCode),
        nameMismatch,
        priceMismatch,
        rows
      };
    });

    res.json({
      totalGroups: groups.length,
      groups
    });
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
    const normalizedUniquePartId = normalizeUniquePartId(part.uniquePartId, part.code);
    const combinedAccessShopIds = req.user?.roles.includes('System Admin') ? null : (req.user?.shopIds ?? []);

    const combinedParts = await prisma.part.findMany({
      where: {
        ...(combinedAccessShopIds ? { shopId: { in: combinedAccessShopIds } } : {}),
        OR: [
          { uniquePartId: normalizedUniquePartId },
          {
            uniquePartId: null,
            code: part.code
          }
        ]
      },
      include: {
        shop: {
          select: {
            id: true,
            code: true,
            name: true
          }
        },
        category: {
          select: {
            name: true
          }
        },
        inventoryStocks: true
      }
    });

    const combinedLinks = combinedParts
      .map((linkedPart) => {
        const linkedStock =
          linkedPart.inventoryStocks.find((entry) => entry.shopId === linkedPart.shopId) ?? linkedPart.inventoryStocks[0] ?? null;

        return {
          shopId: linkedPart.shop.id,
          shopCode: linkedPart.shop.code,
          shopName: linkedPart.shop.name,
          partId: linkedPart.id,
          code: linkedPart.code,
          uniquePartId: normalizeUniquePartId(linkedPart.uniquePartId, linkedPart.code),
          name: linkedPart.name,
          categoryName: linkedPart.category.name,
          purchasePrice: Number(linkedPart.purchasePrice),
          salePrice: Number(linkedPart.salePrice),
          wholesalePrice: Number(linkedPart.wholesalePrice),
          quantity: Number(linkedStock?.quantity ?? 0),
          reserved: Number(linkedStock?.reserved ?? 0),
          shelf: linkedStock?.shelf ?? null,
          masterSyncDate: linkedPart.masterSyncDate,
          updatedAt: linkedStock?.updatedAt ?? linkedPart.updatedAt,
          isCurrent: linkedPart.id === part.id
        };
      })
      .sort((left, right) => {
        if (left.isCurrent !== right.isCurrent) {
          return left.isCurrent ? -1 : 1;
        }
        return left.shopCode.localeCompare(right.shopCode);
      });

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
    const stockAdjustmentRequestIds = Array.from(
      new Set(
        txns
          .filter((txn) => txn.referenceType === 'STOCK_ADJUSTMENT_REQUEST' && txn.referenceId)
          .map((txn) => txn.referenceId as string)
      )
    );

    const [purchaseFinancials, saleFinancials, adjustmentFinancials] = await Promise.all([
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
        : [],
      stockAdjustmentRequestIds.length
        ? prisma.financialTransaction.findMany({
            where: {
              shopId,
              source: FinancialSource.OTHER,
              sourceRefId: { in: stockAdjustmentRequestIds }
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

    const adjustmentFinancialByRequestId = new Map<string, (typeof adjustmentFinancials)[number][]>();
    for (const entry of adjustmentFinancials) {
      const key = entry.sourceRefId ?? '';
      if (!key) {
        continue;
      }
      if (!adjustmentFinancialByRequestId.has(key)) {
        adjustmentFinancialByRequestId.set(key, []);
      }
      adjustmentFinancialByRequestId.get(key)!.push(entry);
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
          detail: txn.notes ?? null,
          financialRefs: (adjustmentFinancialByRequestId.get(txn.referenceId ?? '') ?? []).map((entry) => ({
            transactionNo: entry.transactionNo,
            accountHeadCode: entry.accountHead.code,
            accountHeadName: entry.accountHead.name,
            direction: entry.direction,
            amount: Number(entry.amount)
          }))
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
        uniquePartId: normalizedUniquePartId,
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
      combinedLinks,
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
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'stock-adjustment')
    ) {
      throw new HttpError(403, 'Stock adjustment approval is restricted to approvers with stock-adjustment queue access.');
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

      await assertFinancialPeriodOpen(tx, {
        shopId: request.shopId,
        actionDate: new Date(),
        actionLabel: 'stock adjustments'
      });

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

      const partForCost = await tx.part.findUnique({
        where: { id: request.partId },
        select: {
          purchasePrice: true,
          category: {
            select: {
              name: true
            }
          }
        }
      });

      if (request.adjustmentType === InventoryAdjustmentType.OUT && stock.quantity < request.quantity) {
        throw new HttpError(409, `Available stock is now ${stock.quantity}. Adjust request or reject it.`);
      }

      const quantityDelta = request.adjustmentType === InventoryAdjustmentType.IN ? request.quantity : -request.quantity;
      const stockAdjustmentValue = Math.round(request.quantity * Number(partForCost?.purchasePrice ?? 0) * 100) / 100;
      const inventoryPostingLines = buildInventoryAssetPostingSplit([
        {
          categoryName: partForCost?.category?.name ?? null,
          amount: stockAdjustmentValue
        }
      ]);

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

      if (request.adjustmentType === InventoryAdjustmentType.IN) {
        await createIncomingCostBatch(tx, {
          shopId: request.shopId,
          partId: request.partId,
          quantity: request.quantity,
          unitCost: partForCost?.purchasePrice ?? 0
        });
      } else {
        await allocateFifoCostBatches(tx, {
          shopId: request.shopId,
          partId: request.partId,
          quantity: request.quantity,
          fallbackUnitCost: partForCost?.purchasePrice ?? 0,
          referenceType: 'STOCK_ADJUSTMENT_REQUEST',
          referenceId: request.id,
          notes: request.notes,
          expectedStockQty: Number(stock.quantity)
        });
      }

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

      if (stockAdjustmentValue > 0) {
        for (const entry of inventoryPostingLines) {
          await createBalancedFinancialEntries(
            tx,
            [
              {
                shopId: request.shopId,
                accountHeadCode:
                  request.adjustmentType === InventoryAdjustmentType.IN ? entry.accountHeadCode : 'TREASURY_ADJUSTMENT',
                source: FinancialSource.OTHER,
                sourceRefId: request.id,
                description:
                  request.adjustmentType === InventoryAdjustmentType.IN
                    ? `Stock adjustment in ${request.requestNo} for ${request.part.name}`
                    : `Stock adjustment out ${request.requestNo} for ${request.part.name}`,
                direction: FinancialDirection.DEBIT,
                amount: entry.amount,
                createdById: req.user?.id
              },
              {
                shopId: request.shopId,
                accountHeadCode:
                  request.adjustmentType === InventoryAdjustmentType.IN ? 'TREASURY_ADJUSTMENT' : entry.accountHeadCode,
                source: FinancialSource.OTHER,
                sourceRefId: request.id,
                description:
                  request.adjustmentType === InventoryAdjustmentType.IN
                    ? `Stock adjustment reserve ${request.requestNo} for ${request.part.name}`
                    : `Inventory relief ${request.requestNo} for ${request.part.name}`,
                direction: FinancialDirection.CREDIT,
                amount: entry.amount,
                createdById: req.user?.id
              }
            ],
            { label: `Stock adjustment ${request.requestNo}` }
          );
        }
      }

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

    res.json(
      lowStock.filter(
        (item) =>
          Number(item.part.reorderLevel ?? 0) > 0 &&
          Number(item.quantity ?? 0) <= Number(item.part.reorderLevel ?? 0) &&
          !item.part.isArchived &&
          !String(item.part.code ?? '').startsWith('99999')
      )
    );
  })
);

inventoryRouter.get(
  '/reorder-forecast',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateQuery(reorderForecastQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, lookbackDays, coverageDays, limit } = req.query as z.infer<typeof reorderForecastQuerySchema>;
    assertShopAccess(req, shopId);

    const demandSince = dayjs().subtract(lookbackDays, 'day').startOf('day').toDate();
    const demandTypes = [InventoryTxnType.SALE_OUT, InventoryTxnType.SERVICE_OUT, InventoryTxnType.TRANSFER_OUT] as const;

    const [stockRows, groupedDemand] = await Promise.all([
      prisma.inventoryStock.findMany({
        where: {
          shopId,
          part: {
            isArchived: false,
            reorderLevel: { gt: 0 }
          }
        },
        include: {
          part: {
            include: {
              category: { select: { name: true } }
            }
          }
        },
        orderBy: [{ part: { name: 'asc' } }]
      }),
      prisma.inventoryTransaction.groupBy({
        by: ['partId', 'txnType'],
        where: {
          shopId,
          txnType: { in: [...demandTypes] },
          createdAt: { gte: demandSince }
        },
        _sum: { quantity: true },
        _max: { createdAt: true }
      })
    ]);

    const demandByPartId = new Map<
      string,
      {
        totalQty: number;
        salesQty: number;
        serviceQty: number;
        transferQty: number;
        lastDemandAt: Date | null;
      }
    >();

    groupedDemand.forEach((row) => {
      const current = demandByPartId.get(row.partId) ?? {
        totalQty: 0,
        salesQty: 0,
        serviceQty: 0,
        transferQty: 0,
        lastDemandAt: null
      };
      const quantity = Number(row._sum.quantity ?? 0);
      const lastDemandAt = row._max.createdAt ?? null;

      current.totalQty += quantity;
      if (row.txnType === InventoryTxnType.SALE_OUT) {
        current.salesQty += quantity;
      } else if (row.txnType === InventoryTxnType.SERVICE_OUT) {
        current.serviceQty += quantity;
      } else if (row.txnType === InventoryTxnType.TRANSFER_OUT) {
        current.transferQty += quantity;
      }
      if (lastDemandAt && (!current.lastDemandAt || lastDemandAt > current.lastDemandAt)) {
        current.lastDemandAt = lastDemandAt;
      }
      demandByPartId.set(row.partId, current);
    });

    const actionableRows = stockRows
      .map((row) => {
        const demand = demandByPartId.get(row.partId) ?? {
          totalQty: 0,
          salesQty: 0,
          serviceQty: 0,
          transferQty: 0,
          lastDemandAt: null
        };
        const currentQty = Number(row.quantity ?? 0);
        const reservedQty = Number(row.reserved ?? 0);
        const reorderLevel = Number(row.part.reorderLevel ?? 0);
        const avgDailyDemand = demand.totalQty > 0 ? Number((demand.totalQty / lookbackDays).toFixed(2)) : 0;
        const projectedDemandQty = avgDailyDemand > 0 ? Math.ceil(avgDailyDemand * coverageDays) : 0;
        const projectedBalance = currentQty - projectedDemandQty;
        const daysOfCover = avgDailyDemand > 0 ? Number((currentQty / avgDailyDemand).toFixed(1)) : null;
        const suggestedOrderQty = Math.max(projectedDemandQty + reorderLevel - currentQty, 0);
        const state =
          currentQty <= reorderLevel
            ? 'DUE_NOW'
            : projectedBalance <= reorderLevel && suggestedOrderQty > 0
              ? 'PLAN_NOW'
              : 'HEALTHY';

        return {
          stockId: row.id,
          partId: row.partId,
          code: row.part.code,
          name: row.part.name,
          categoryName: row.part.category?.name ?? 'Uncategorized',
          currentQty,
          reservedQty,
          reorderLevel,
          lookbackDemandQty: demand.totalQty,
          salesDemandQty: demand.salesQty,
          serviceDemandQty: demand.serviceQty,
          transferDemandQty: demand.transferQty,
          avgDailyDemand,
          projectedDemandQty,
          projectedBalance,
          daysOfCover,
          suggestedOrderQty,
          lastDemandAt: demand.lastDemandAt,
          state
        };
      })
      .filter(
        (row) =>
          !String(row.code ?? '').startsWith('99999') &&
          (row.state === 'DUE_NOW' || row.state === 'PLAN_NOW') &&
          row.suggestedOrderQty > 0
      )
      .sort((left, right) => {
        const priority = left.state === right.state ? 0 : left.state === 'DUE_NOW' ? -1 : 1;
        if (priority !== 0) {
          return priority;
        }
        const coverLeft = left.daysOfCover == null ? Number.POSITIVE_INFINITY : left.daysOfCover;
        const coverRight = right.daysOfCover == null ? Number.POSITIVE_INFINITY : right.daysOfCover;
        if (coverLeft !== coverRight) {
          return coverLeft - coverRight;
        }
        return right.suggestedOrderQty - left.suggestedOrderQty;
      })
      .slice(0, limit);

    res.json({
      shopId,
      lookbackDays,
      coverageDays,
      summary: {
        trackedRows: stockRows.length,
        actionableRows: actionableRows.length,
        dueNowRows: actionableRows.filter((row) => row.state === 'DUE_NOW').length,
        planNowRows: actionableRows.filter((row) => row.state === 'PLAN_NOW').length,
        totalSuggestedOrderQty: actionableRows.reduce((sum, row) => sum + row.suggestedOrderQty, 0)
      },
      rows: actionableRows
    });
  })
);

// ── Combined Catalog Publish ─────────────────────────────────────────────────

const combinedCatalogPublishSchema = z.object({
  shopId: z.string().uuid(),
  targetShopIds: z.array(z.string().uuid()).min(1).max(20)
});

async function handleCombinedCatalogPublish(
  req: Request,
  res: Response
) {
  const { shopId, targetShopIds } = req.body as z.infer<typeof combinedCatalogPublishSchema>;
  assertShopAccess(req, shopId);
  await assertMainStoreEntity(shopId, 'Combined catalog publish');

  const sourceShop = await prisma.shop.findUniqueOrThrow({
    where: { id: shopId },
    select: { id: true, code: true }
  });

  const targetShops = await prisma.shop.findMany({
    where: { id: { in: targetShopIds } },
    select: { id: true, code: true, name: true }
  });
  if (targetShops.length !== targetShopIds.length) {
    throw new HttpError(400, 'One or more target shops were not found.');
  }
  if (targetShopIds.includes(shopId)) {
    throw new HttpError(400, 'Main Store cannot also be a target shop.');
  }

  const rawSourceParts = await prisma.part.findMany({
    where: { shopId, isArchived: false },
    include: { category: { select: { name: true } } },
    orderBy: { code: 'asc' }
  });

  const sourceParts = rawSourceParts.map((part) => ({
    ...part,
    normalizedUniquePartId: normalizeUniquePartId(part.uniquePartId, part.code)
  }));

  const duplicateCombinedIds: string[] = [];
  const seenSourceCombinedIds = new Map<string, string>();
  for (const part of sourceParts) {
    const existingCode = seenSourceCombinedIds.get(part.normalizedUniquePartId);
    if (existingCode) {
      duplicateCombinedIds.push(`${part.normalizedUniquePartId} (${existingCode}, ${part.code})`);
      continue;
    }
    seenSourceCombinedIds.set(part.normalizedUniquePartId, part.code);
  }

  if (duplicateCombinedIds.length > 0) {
    throw new HttpError(
      409,
      `Combined catalog cannot publish while duplicate Combined Part IDs exist in MAIN: ${duplicateCombinedIds.slice(0, 5).join(', ')}${
        duplicateCombinedIds.length > 5 ? '…' : ''
      }`
    );
  }

  const summary = {
    totalSourceParts: sourceParts.length,
    sourceBackfilled: 0,
    categoriesCreated: 0,
    partsCreated: 0,
    partsUpdated: 0,
    stocksInitialized: 0,
    targetShops: targetShops.map((shop) => shop.code)
  };

  const BATCH_SIZE = 100;
  const sourceBackfill = sourceParts.filter((part) => part.uniquePartId !== part.normalizedUniquePartId);
  summary.sourceBackfilled = sourceBackfill.length;

  for (let index = 0; index < sourceBackfill.length; index += BATCH_SIZE) {
    const chunk = sourceBackfill.slice(index, index + BATCH_SIZE);
    await prisma.$transaction(
      chunk.map((part) =>
        prisma.part.update({
          where: { id: part.id },
          data: { uniquePartId: part.normalizedUniquePartId }
        })
      )
    );
  }

  for (const targetShop of targetShops) {
    const targetShopId = targetShop.id;
    const uniqueCategoryNames = [...new Set(sourceParts.map((part) => part.category.name))];
    const existingCategories = await prisma.partCategory.findMany({
      where: { shopId: targetShopId },
      select: { id: true, name: true }
    });
    const existingCategoryNames = new Set(existingCategories.map((category) => category.name.toLowerCase()));
    const missingCategoryNames = uniqueCategoryNames.filter((name) => !existingCategoryNames.has(name.toLowerCase()));
    if (missingCategoryNames.length > 0) {
      const createdCategories = await prisma.partCategory.createMany({
        data: missingCategoryNames.map((name) => ({ shopId: targetShopId, name })),
        skipDuplicates: true
      });
      summary.categoriesCreated += createdCategories.count;
    }

    const allCategories = await prisma.partCategory.findMany({
      where: { shopId: targetShopId },
      select: { id: true, name: true }
    });
    const categoryIdByName = new Map(allCategories.map((category) => [category.name.toLowerCase(), category.id]));

    const existingParts = await prisma.part.findMany({
      where: { shopId: targetShopId },
      select: { id: true, code: true, uniquePartId: true }
    });
    const existingPartByCombinedId = new Map(
      existingParts.map((part) => [normalizeUniquePartId(part.uniquePartId, part.code), part])
    );

    const toCreate = sourceParts.filter((part) => !existingPartByCombinedId.has(part.normalizedUniquePartId));
    const toUpdate = sourceParts
      .map((part) => ({
        source: part,
        target: existingPartByCombinedId.get(part.normalizedUniquePartId)
      }))
      .filter(
        (entry): entry is { source: (typeof sourceParts)[number]; target: { id: string; code: string; uniquePartId: string | null } } =>
          Boolean(entry.target)
      );

    for (let index = 0; index < toCreate.length; index += BATCH_SIZE) {
      const chunk = toCreate.slice(index, index + BATCH_SIZE);
      const createdParts = await prisma.part.createMany({
        data: chunk.map((sourcePart) => ({
          shopId: targetShopId,
          categoryId: categoryIdByName.get(sourcePart.category.name.toLowerCase())!,
          code: sourcePart.code,
          uniquePartId: sourcePart.normalizedUniquePartId,
          name: sourcePart.name,
          description: sourcePart.description,
          purchasePrice: sourcePart.purchasePrice,
          salePrice: sourcePart.salePrice,
          wholesalePrice: sourcePart.wholesalePrice,
          masterSyncDate: sourcePart.masterSyncDate,
          applicableModels: sourcePart.applicableModels,
          warrantyApplicable: sourcePart.warrantyApplicable,
          warrantyMonths: Math.max(sourcePart.warrantyMonths, MIN_PART_WARRANTY_MONTHS),
          reorderLevel: sourcePart.reorderLevel,
          isOnline: false
        })),
        skipDuplicates: true
      });
      summary.partsCreated += createdParts.count;

      const createdTargetParts = await prisma.part.findMany({
        where: {
          shopId: targetShopId,
          uniquePartId: {
            in: chunk.map((sourcePart) => sourcePart.normalizedUniquePartId)
          }
        },
        select: { id: true }
      });
      if (createdTargetParts.length > 0) {
        const initializedStocks = await prisma.inventoryStock.createMany({
          data: createdTargetParts.map((part) => ({
            shopId: targetShopId,
            partId: part.id,
            quantity: 0,
            reserved: 0
          })),
          skipDuplicates: true
        });
        summary.stocksInitialized += initializedStocks.count;
      }
    }

    for (let index = 0; index < toUpdate.length; index += BATCH_SIZE) {
      const chunk = toUpdate.slice(index, index + BATCH_SIZE);
      await prisma.$transaction(
        chunk.map(({ source, target }) =>
          prisma.part.update({
            where: { id: target.id },
            data: {
              uniquePartId: source.normalizedUniquePartId,
              name: source.name,
              categoryId: categoryIdByName.get(source.category.name.toLowerCase())!,
              description: source.description,
              purchasePrice: source.purchasePrice,
              salePrice: source.salePrice,
              wholesalePrice: source.wholesalePrice,
              masterSyncDate: source.masterSyncDate,
              applicableModels: source.applicableModels,
              warrantyApplicable: source.warrantyApplicable,
              warrantyMonths: Math.max(source.warrantyMonths, MIN_PART_WARRANTY_MONTHS),
              reorderLevel: source.reorderLevel
            }
          })
        )
      );
      summary.partsUpdated += chunk.length;
    }

    if (toUpdate.length > 0) {
      const initializedStocks = await prisma.inventoryStock.createMany({
        data: toUpdate.map(({ target }) => ({
          shopId: targetShopId,
          partId: target.id,
          quantity: 0,
          reserved: 0
        })),
        skipDuplicates: true
      });
      summary.stocksInitialized += initializedStocks.count;
    }
  }

  await audit(prisma, {
    shopId,
    userId: req.user?.id,
    action: 'CREATE',
    entity: 'Part',
    entityId: shopId,
    details: {
      operation: 'COMBINED_CATALOG_PUBLISH',
      sourceShop: sourceShop.code,
      ...summary
    }
  });

  res.json(summary);
}

inventoryRouter.post(
  '/parts/combined-publish',
  requireRole(['System Admin'], 'Only System Admin can publish the combined catalog across shops.'),
  validateBody(combinedCatalogPublishSchema),
  asyncHandler(handleCombinedCatalogPublish)
);

inventoryRouter.post(
  '/parts/sync-catalog',
  requireRole(['System Admin'], 'Only System Admin can sync the parts catalog across shops.'),
  validateBody(combinedCatalogPublishSchema),
  asyncHandler(handleCombinedCatalogPublish)
);

// ─── Part Packages ───────────────────────────────────────────────────────────

const packageListQuerySchema = z.object({
  shopId: z.string().uuid()
});

const packageChangeRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.nativeEnum(PartPackageChangeRequestStatus).optional()
});

const packageCreateSchema = z.object({
  shopId: z.string().uuid(),
  code: z.string().trim().min(1).max(40).toUpperCase(),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  applicableModels: z.array(z.string().min(1)).optional().default([]),
  isActive: z.boolean().optional().default(true)
});

const packageUpdateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  applicableModels: z.array(z.string().min(1)).optional(),
  isActive: z.boolean().optional()
});

const packageItemAddSchema = z.object({
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  unitPrice: z.coerce.number().nonnegative()
});

const packageItemUpdateSchema = z
  .object({
    quantity: z.coerce.number().int().min(1).optional(),
    unitPrice: z.coerce.number().nonnegative().optional()
  })
  .refine((value) => value.quantity !== undefined || value.unitPrice !== undefined, {
    message: 'Quantity or unit price is required.'
  });

const packageChangeItemSchema = z.object({
  partId: z.string().uuid(),
  quantity: z.coerce.number().int().min(1),
  unitPrice: z.coerce.number().nonnegative()
});

const packageChangePayloadSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  applicableModels: z.array(z.string().min(1)).optional().default([]),
  isActive: z.boolean(),
  items: z.array(packageChangeItemSchema).min(1)
});

const packageChangeRequestCreateSchema = z.object({
  actionType: z.nativeEnum(PartPackageChangeActionType),
  reason: z.string().trim().max(400).optional(),
  payload: z.unknown().optional()
});

const packageChangeRequestReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewNotes: z.string().trim().max(500).optional()
});

const is99999PackageCode = (code?: string | null) => (code ?? '').trim().toUpperCase().startsWith('99999');

// Sum of package-defined component costs × quantity.
// The package item cost is the source of truth and only updates Part Master when unboxing happens.
const getPackageCostSubtotal = (
  items: Array<{
    quantity: number;
    unitPrice?: Prisma.Decimal | number | string | null;
  }>
) =>
  items.reduce((sum, item) => {
    const cost = Number(item.unitPrice ?? 0);
    return sum + cost * Number(item.quantity ?? 0);
  }, 0);

const assertPackageReadyForStock = (
  pkg: {
    code: string;
    items: Array<unknown>;
  },
  action: string
) => {
  if (pkg.items.length === 0) {
    throw new HttpError(400, `Package "${pkg.code}" has no component parts defined. Add items before you ${action}.`);
  }
};

// GET /inventory/package-change-requests?shopId=
inventoryRouter.get(
  '/package-change-requests',
  validateQuery(packageChangeRequestListQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    if (!canAccessPackageRequestDesk(req)) {
      throw new HttpError(403, 'Inventory or manager access is required.');
    }
    const { shopId, status } = req.query as { shopId: string; status?: PartPackageChangeRequestStatus };
    await assertShopAccess(req, shopId);

    const requests = await prisma.partPackageChangeRequest.findMany({
      where: {
        shopId,
        ...(status ? { status } : {})
      },
      include: {
        package: {
          select: {
            id: true,
            code: true,
            name: true,
            isActive: true,
            isArchived: true
          }
        },
        requestedBy: { select: { id: true, fullName: true, username: true } },
        reviewedBy: { select: { id: true, fullName: true, username: true } }
      },
      orderBy: { requestedAt: 'desc' }
    });

    res.json(requests);
  })
);

// GET /inventory/packages?shopId=
inventoryRouter.get(
  '/packages',
  validateQuery(packageListQuerySchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { shopId } = req.query as { shopId: string };
    await assertShopAccess(req, shopId);

    const packages = await prisma.partPackage.findMany({
      where: { shopId },
      orderBy: { code: 'asc' },
      include: {
        items: {
          orderBy: { createdAt: 'asc' },
          include: {
            part: {
              select: {
                id: true,
                code: true,
                name: true,
                salePrice: true,
                purchasePrice: true,
                applicableModels: true,
                inventoryStocks: {
                  where: { shopId },
                  select: { quantity: true }
                }
              }
            }
          }
        },
        stockEntries: {
          where: { shopId },
          select: { id: true, boxedQty: true }
        }
      }
    });

    res.json(packages);
  })
);

// POST /inventory/packages
inventoryRouter.post(
  '/packages',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(packageCreateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { shopId, code, name, description, applicableModels, isActive } = req.body as {
      shopId: string;
      code: string;
      name: string;
      description?: string;
      applicableModels: string[];
      isActive: boolean;
    };
    await assertShopAccess(req, shopId);
    await assertPackageDefinitionMasterShop(shopId);

    const existing = await prisma.partPackage.findUnique({ where: { shopId_code: { shopId, code } } });
    if (existing) {
      throw new HttpError(409, `Package code "${code}" already exists in this shop.`);
    }

    if (!is99999PackageCode(code)) {
      throw new HttpError(400, 'Package code must start with 99999.');
    }

    if (isActive) {
      throw new HttpError(400, 'Create the package first, add its component parts, then activate it.');
    }

    const pkg = await prisma.$transaction(async (tx) => {
      const created = await tx.partPackage.create({
        data: {
          shopId,
          code,
          name,
          description,
          packageCost: 0,
          applicableModels: normalizeApplicableModels(applicableModels).values,
          isActive
        },
        include: { items: true }
      });

      await syncPackageDefinitionFromMain(tx, created.id);
      return created;
    });

    res.status(201).json(pkg);
  })
);

// POST /inventory/packages/:id/change-request
inventoryRouter.post(
  '/packages/:id/change-request',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(packageChangeRequestCreateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const pkg = await prisma.partPackage.findUnique({
      where: { id },
      include: {
        stockEntries: {
          select: { boxedQty: true }
        }
      }
    });
    if (!pkg) {
      throw new HttpError(404, 'Package not found.');
    }
    await assertShopAccess(req, pkg.shopId);
    await assertPackageDefinitionMasterShop(pkg.shopId);
    await assertNoPendingPackageChangeRequest(pkg.id);

    const { actionType, reason } = req.body as {
      actionType: PartPackageChangeActionType;
      reason?: string;
      payload?: unknown;
    };

    let payload: Prisma.InputJsonValue | undefined;
    if (actionType === PartPackageChangeActionType.UPDATE) {
      const parsedPayload = packageChangePayloadSchema.parse((req.body as { payload?: unknown }).payload ?? {});
      const normalized = normalizePackageChangePayload(parsedPayload, pkg.code);

      const partIds = normalized.items.map((item) => item.partId);
      const parts = await prisma.part.findMany({
        where: {
          shopId: pkg.shopId,
          id: { in: partIds }
        },
        select: { id: true, code: true }
      });

      if (parts.length !== partIds.length) {
        throw new HttpError(400, 'One or more package parts no longer exist in this shop.');
      }

      const invalidPackagePart = parts.find((part) => is99999PackageCode(part.code));
      if (invalidPackagePart) {
        throw new HttpError(400, 'A 99999 package part cannot be added inside another package.');
      }

      payload = normalized as Prisma.InputJsonValue;
    } else if (actionType === PartPackageChangeActionType.ARCHIVE) {
      if (pkg.isArchived) {
        throw new HttpError(409, 'This package is already archived.');
      }
    } else if (actionType === PartPackageChangeActionType.DELETE) {
      // no extra validation here; review step decides archive vs delete if stock exists
    }

    const created = await prisma.$transaction(async (tx) => {
      const requestNo = await generatePackageChangeRequestNo(tx);
      return tx.partPackageChangeRequest.create({
        data: {
          shopId: pkg.shopId,
          packageId: pkg.id,
          requestNo,
          packageCode: pkg.code,
          packageName: pkg.name,
          actionType,
          reason: reason?.trim() || null,
          payload,
          requestedById: req.user?.id
        },
        include: {
          package: {
            select: {
              id: true,
              code: true,
              name: true,
              isActive: true,
              isArchived: true
            }
          },
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });
    });

    res.status(201).json(created);
  })
);

// PUT /inventory/packages/:id
inventoryRouter.put(
  '/packages/:id',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(packageUpdateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const pkg = await prisma.partPackage.findUnique({
      where: { id },
      include: {
        stockEntries: { select: { boxedQty: true } },
        items: {
          include: {
            part: {
              select: {
                salePrice: true
              }
            }
          }
        }
      }
    });
    if (!pkg) {
      throw new HttpError(404, 'Package not found.');
    }
    await assertShopAccess(req, pkg.shopId);
    await assertPackageDefinitionMasterShop(pkg.shopId);
    await assertNoPendingPackageChangeRequest(pkg.id);
    if (packageRequiresApproval(pkg)) {
      throw new HttpError(409, 'This package is now controlled by approval workflow. Submit a package change request instead.');
    }

    const { name, description, applicableModels, isActive } = req.body as {
      name?: string;
      description?: string | null;
      applicableModels?: string[];
      isActive?: boolean;
    };

    const updated = await prisma.$transaction(async (tx) => {
      await tx.partPackage.update({
        where: { id },
        data: {
          ...(name !== undefined && { name }),
          ...(description !== undefined && { description }),
          ...(applicableModels !== undefined && { applicableModels: normalizeApplicableModels(applicableModels).values }),
          ...(isActive !== undefined && { isActive })
        }
      });
      await recalculatePackageCost(tx, id);
      await syncPackageDefinitionFromMain(tx, id);
      return tx.partPackage.findUniqueOrThrow({
        where: { id },
        include: {
          items: {
            include: {
              part: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  salePrice: true,
                  purchasePrice: true,
                  applicableModels: true
                }
              }
            }
          }
        }
      });
    });

    res.json(updated);
  })
);

// DELETE /inventory/packages/:id
inventoryRouter.delete(
  '/packages/:id',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const pkg = await prisma.partPackage.findUnique({ where: { id }, include: { stockEntries: { select: { boxedQty: true } } } });
    if (!pkg) {
      throw new HttpError(404, 'Package not found.');
    }
    await assertShopAccess(req, pkg.shopId);
    await assertPackageDefinitionMasterShop(pkg.shopId);
    await assertNoPendingPackageChangeRequest(pkg.id);
    if (packageRequiresApproval(pkg)) {
      throw new HttpError(409, 'This package is now controlled by approval workflow. Submit an archive or delete request instead.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.partPackage.delete({ where: { id } });
      await deleteSyncedPackageDefinitionsFromMain(tx, {
        sourceShopId: pkg.shopId,
        packageCode: pkg.code
      });
    });
    res.json({ success: true });
  })
);

// PATCH /inventory/package-change-requests/:id/review
inventoryRouter.patch(
  '/package-change-requests/:id/review',
  validateBody(packageChangeRequestReviewSchema),
  asyncHandler(async (req: Request, res: Response) => {
    if (!isPackageApprover(req)) {
      throw new HttpError(403, 'Admin or manager approval is required.');
    }

    const request = await prisma.partPackageChangeRequest.findUnique({
      where: { id: req.params.id },
      include: {
        package: {
          include: {
            stockEntries: { select: { boxedQty: true } }
          }
        }
      }
    });
    if (!request) {
      throw new HttpError(404, 'Package change request not found.');
    }
    await assertShopAccess(req, request.shopId);
    await assertPackageDefinitionMasterShop(request.shopId);

    if (request.status !== PartPackageChangeRequestStatus.REQUESTED) {
      throw new HttpError(409, 'This package change request has already been reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        return tx.partPackageChangeRequest.update({
          where: { id: request.id },
          data: {
            status: PartPackageChangeRequestStatus.REJECTED,
            reviewNotes: req.body.reviewNotes?.trim() || null,
            reviewedById: req.user?.id,
            reviewedAt: new Date()
          },
          include: {
            package: { select: { id: true, code: true, name: true, isActive: true, isArchived: true } },
            requestedBy: { select: { id: true, fullName: true, username: true } },
            reviewedBy: { select: { id: true, fullName: true, username: true } }
          }
        });
      }

      let resultAction: PartPackageChangeResultAction | null = null;

      if (request.actionType === PartPackageChangeActionType.UPDATE) {
        const payload = packageChangePayloadSchema.parse(request.payload ?? {});
        const normalized = normalizePackageChangePayload(payload, request.packageCode);

        if (!request.package) {
          throw new HttpError(404, 'Package no longer exists.');
        }

        const partIds = normalized.items.map((item) => item.partId);
        const parts = await tx.part.findMany({
          where: { shopId: request.shopId, id: { in: partIds } },
          select: { id: true, code: true }
        });
        if (parts.length !== partIds.length) {
          throw new HttpError(400, 'One or more package parts no longer exist in this shop.');
        }
        const invalidPackagePart = parts.find((part) => is99999PackageCode(part.code));
        if (invalidPackagePart) {
          throw new HttpError(400, 'A 99999 package part cannot be added inside another package.');
        }

        await tx.partPackage.update({
          where: { id: request.package.id },
          data: {
            name: normalized.name,
            description: normalized.description,
            packageCost: normalized.packageCost,
            applicableModels: normalized.applicableModels,
            isActive: normalized.isActive
          }
        });
        await tx.partPackageItem.deleteMany({ where: { packageId: request.package.id } });
        await tx.partPackageItem.createMany({
          data: normalized.items.map((item) => ({
            packageId: request.package!.id,
            partId: item.partId,
            quantity: item.quantity,
            unitPrice: item.unitPrice
          }))
        });
        await syncPackageDefinitionFromMain(tx, request.package.id);
        resultAction = PartPackageChangeResultAction.UPDATED;
      } else if (request.actionType === PartPackageChangeActionType.ARCHIVE) {
        if (!request.package) {
          throw new HttpError(404, 'Package no longer exists.');
        }

        await tx.partPackage.update({
          where: { id: request.package.id },
          data: {
            isArchived: true,
            archivedAt: new Date(),
            isActive: false
          }
        });
        await syncPackageDefinitionFromMain(tx, request.package.id);
        resultAction = PartPackageChangeResultAction.ARCHIVED;
      } else if (request.actionType === PartPackageChangeActionType.DELETE) {
        if (!request.package) {
          resultAction = PartPackageChangeResultAction.DELETED;
        } else {
          const boxedQty = request.package.stockEntries.reduce((sum, row) => sum + Number(row.boxedQty ?? 0), 0);
          if (boxedQty > 0) {
            await tx.partPackage.update({
              where: { id: request.package.id },
              data: {
                isArchived: true,
                archivedAt: new Date(),
                isActive: false
              }
            });
            await syncPackageDefinitionFromMain(tx, request.package.id);
            resultAction = PartPackageChangeResultAction.ARCHIVED;
          } else {
            await tx.partPackage.delete({ where: { id: request.package.id } });
            await deleteSyncedPackageDefinitionsFromMain(tx, {
              sourceShopId: request.shopId,
              packageCode: request.package.code
            });
            resultAction = PartPackageChangeResultAction.DELETED;
          }
        }
      }

      return tx.partPackageChangeRequest.update({
        where: { id: request.id },
        data: {
          status: PartPackageChangeRequestStatus.APPROVED,
          resultAction,
          reviewNotes: req.body.reviewNotes?.trim() || null,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          appliedAt: new Date()
        },
        include: {
          package: { select: { id: true, code: true, name: true, isActive: true, isArchived: true } },
          requestedBy: { select: { id: true, fullName: true, username: true } },
          reviewedBy: { select: { id: true, fullName: true, username: true } }
        }
      });
    });

    res.json(reviewed);
  })
);

// POST /inventory/packages/:id/items
inventoryRouter.post(
  '/packages/:id/items',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(packageItemAddSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { partId, quantity, unitPrice } = req.body as { partId: string; quantity: number; unitPrice: number };

    const pkg = await prisma.partPackage.findUnique({ where: { id } });
    if (!pkg) {
      throw new HttpError(404, 'Package not found.');
    }
    await assertShopAccess(req, pkg.shopId);
    await assertPackageDefinitionMasterShop(pkg.shopId);
    await assertNoPendingPackageChangeRequest(pkg.id);
    const packageState = await prisma.partPackage.findUnique({
      where: { id },
      include: { stockEntries: { select: { boxedQty: true } } }
    });
    if (packageState && packageRequiresApproval(packageState)) {
      throw new HttpError(409, 'This package is now controlled by approval workflow. Submit a package change request instead.');
    }

    const part = await prisma.part.findFirst({ where: { id: partId, shopId: pkg.shopId } });
    if (!part) {
      throw new HttpError(404, 'Part not found in this shop.');
    }

    if (is99999PackageCode(part.code)) {
      throw new HttpError(400, 'A 99999 package part cannot be added as a component inside another package.');
    }

    const existing = await prisma.partPackageItem.findUnique({ where: { packageId_partId: { packageId: id, partId } } });
    if (existing) {
      throw new HttpError(409, `Part "${part.code}" is already in this package. Update the existing quantity instead.`);
    }

    const item = await prisma.$transaction(async (tx) => {
      const created = await tx.partPackageItem.create({
        data: { packageId: id, partId, quantity, unitPrice },
        include: {
          part: {
            select: {
              id: true,
              code: true,
              name: true,
              salePrice: true,
              purchasePrice: true,
              applicableModels: true
            }
          }
        }
      });
      await recalculatePackageCost(tx, id);
      await syncPackageDefinitionFromMain(tx, id);
      return created;
    });

    res.status(201).json(item);
  })
);

// PATCH /inventory/packages/:id/items/:itemId
inventoryRouter.patch(
  '/packages/:id/items/:itemId',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(packageItemUpdateSchema),
  asyncHandler(async (req: Request, res: Response) => {
    const { id, itemId } = req.params;
    const { quantity, unitPrice } = req.body as { quantity?: number; unitPrice?: number };

    const item = await prisma.partPackageItem.findFirst({ where: { id: itemId, packageId: id } });
    if (!item) {
      throw new HttpError(404, 'Package item not found.');
    }

    const pkg = await prisma.partPackage.findUnique({ where: { id }, select: { shopId: true } });
    if (pkg) {
      await assertShopAccess(req, pkg.shopId);
      await assertPackageDefinitionMasterShop(pkg.shopId);
      await assertNoPendingPackageChangeRequest(id);
    }
    const packageState = await prisma.partPackage.findUnique({
      where: { id },
      include: { stockEntries: { select: { boxedQty: true } } }
    });
    if (packageState && packageRequiresApproval(packageState)) {
      throw new HttpError(409, 'This package is now controlled by approval workflow. Submit a package change request instead.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.partPackageItem.update({
        where: { id: itemId },
        data: {
          ...(quantity !== undefined && { quantity }),
          ...(unitPrice !== undefined && { unitPrice })
        },
        include: {
          part: {
            select: {
              id: true,
              code: true,
              name: true,
              salePrice: true,
              purchasePrice: true,
              applicableModels: true
            }
          }
        }
      });
      await recalculatePackageCost(tx, id);
      await syncPackageDefinitionFromMain(tx, id);
      return next;
    });

    res.json(updated);
  })
);

// DELETE /inventory/packages/:id/items/:itemId
inventoryRouter.delete(
  '/packages/:id/items/:itemId',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req: Request, res: Response) => {
    const { id, itemId } = req.params;

    const item = await prisma.partPackageItem.findFirst({ where: { id: itemId, packageId: id } });
    if (!item) {
      throw new HttpError(404, 'Package item not found.');
    }

    const pkg = await prisma.partPackage.findUnique({ where: { id }, select: { shopId: true } });
    if (pkg) {
      await assertShopAccess(req, pkg.shopId);
      await assertPackageDefinitionMasterShop(pkg.shopId);
      await assertNoPendingPackageChangeRequest(id);
    }
    const packageState = await prisma.partPackage.findUnique({
      where: { id },
      include: { stockEntries: { select: { boxedQty: true } } }
    });
    if (packageState && packageRequiresApproval(packageState)) {
      throw new HttpError(409, 'This package is now controlled by approval workflow. Submit a package change request instead.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.partPackageItem.delete({ where: { id: itemId } });
      await recalculatePackageCost(tx, id);
      await syncPackageDefinitionFromMain(tx, id);
    });
    res.json({ success: true });
  })
);

// POST /inventory/packages/:id/sync-prices — intentionally disabled because package component cost
// is defined inside the package and only becomes Part Master cost when unboxing happens.
inventoryRouter.post(
  '/packages/:id/sync-prices',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const pkg = await prisma.partPackage.findUnique({ where: { id }, select: { shopId: true } });
    if (!pkg) throw new HttpError(404, 'Package not found.');
    await assertShopAccess(req, pkg.shopId);
    throw new HttpError(
      400,
      'Package component cost is controlled inside the package definition. Part Master cost updates only when the package is unboxed.'
    );
  })
);

// POST /inventory/packages/:id/receive  — add boxed stock
inventoryRouter.post(
  '/packages/:id/receive',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(z.object({ quantity: z.coerce.number().int().min(1), notes: z.string().trim().max(300).optional() })),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { quantity, notes } = req.body as { quantity: number; notes?: string };

    const pkg = await prisma.partPackage.findUnique({
      where: { id },
      include: {
        items: {
          include: {
            part: { select: { id: true } }
          }
        }
      }
    });
    if (!pkg) throw new HttpError(404, 'Package not found.');
    await assertShopAccess(req, pkg.shopId);
    assertPackageReadyForStock(pkg, 'receive boxed stock');

    const stockEntry = await prisma.partPackageStock.upsert({
      where: { shopId_packageId: { shopId: pkg.shopId, packageId: id } },
      update: { boxedQty: { increment: quantity } },
      create: { shopId: pkg.shopId, packageId: id, boxedQty: quantity }
    });

    res.json({ boxedQty: stockEntry.boxedQty, notes });
  })
);

// POST /inventory/packages/:id/unbox  — convert boxed packages into loose inventory parts
inventoryRouter.post(
  '/packages/:id/unbox',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  validateBody(z.object({ quantity: z.coerce.number().int().min(1), notes: z.string().trim().max(300).optional() })),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    const { quantity, notes } = req.body as { quantity: number; notes?: string };

    const pkg = await prisma.partPackage.findUnique({
      where: { id },
      include: {
        items: {
          include: { part: { select: { id: true, code: true, name: true, purchasePrice: true } } }
        },
        stockEntries: { where: { shopId: { not: undefined } } }
      }
    });
    if (!pkg) throw new HttpError(404, 'Package not found.');
    await assertShopAccess(req, pkg.shopId);
    assertPackageReadyForStock(pkg, 'unbox this package');

    const stockEntry = await prisma.partPackageStock.findUnique({
      where: { shopId_packageId: { shopId: pkg.shopId, packageId: id } }
    });
    const currentBoxed = stockEntry?.boxedQty ?? 0;
    if (currentBoxed < quantity) {
      throw new HttpError(400, `Not enough boxed stock. Available: ${currentBoxed}, requested: ${quantity}.`);
    }

    const unboxedResults: Array<{ partId: string; partCode: string; partName: string; addedQty: number; unitCost: number }> = [];
    const unboxEventId = randomUUID();
    const unboxedAt = new Date();

    await prisma.$transaction(async (tx) => {
      // Decrease boxed count
      await tx.partPackageStock.update({
        where: { shopId_packageId: { shopId: pkg.shopId, packageId: id } },
        data: { boxedQty: { decrement: quantity } }
      });

      for (const item of pkg.items) {
        const addedQty = item.quantity * quantity;
        const unitCost = Number(item.unitPrice ?? 0);

        // Upsert loose inventory stock
        const existingStock = await tx.inventoryStock.findUnique({
          where: { shopId_partId: { shopId: pkg.shopId, partId: item.partId } }
        });

        if (existingStock) {
          await tx.inventoryStock.update({
            where: { shopId_partId: { shopId: pkg.shopId, partId: item.partId } },
            data: { quantity: { increment: addedQty } }
          });
        } else {
          await tx.inventoryStock.create({
            data: { shopId: pkg.shopId, partId: item.partId, quantity: addedQty }
          });
        }

        // Package-defined component cost becomes the live Part Master cost only when unboxed.
        await tx.part.update({
          where: { id: item.partId },
          data: { purchasePrice: unitCost }
        });

        // Create inventory transaction — referenceId groups all items in this unbox event
        await tx.inventoryTransaction.create({
          data: {
            shopId: pkg.shopId,
            partId: item.partId,
            txnType: InventoryTxnType.ADJUSTMENT_IN,
            quantity: addedQty,
            referenceType: 'PACKAGE_UNBOX',
            referenceId: unboxEventId,
            notes: `Unboxed ${quantity} × ${pkg.code} (${pkg.name})${notes ? ` — ${notes}` : ''}`,
            createdById: req.user?.id
          }
        });

        // Create cost batch at purchase price so FIFO costing is tracked correctly
        await createIncomingCostBatch(tx, {
          shopId: pkg.shopId,
          partId: item.partId,
          quantity: addedQty,
          unitCost
        });

        unboxedResults.push({
          partId: item.partId,
          partCode: item.part.code,
          partName: item.part.name,
          addedQty,
          unitCost
        });
      }
    });

    res.json({
      packageCode: pkg.code,
      packageName: pkg.name,
      unboxedPackages: quantity,
      remainingBoxed: currentBoxed - quantity,
      addedToInventory: unboxedResults,
      eventId: unboxEventId,
      unboxedAt: unboxedAt.toISOString(),
      operator: req.user ? (req.user.fullName ?? req.user.username ?? null) : null,
      notes: notes ?? null
    });
  })
);

// GET /inventory/packages/:id/unbox-history — list all unbox events for this package
inventoryRouter.get(
  '/packages/:id/unbox-history',
  requirePermission(PERMISSIONS.INVENTORY_MANAGE),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;

    const pkg = await prisma.partPackage.findUnique({ where: { id }, select: { id: true, shopId: true, code: true, name: true } });
    if (!pkg) throw new HttpError(404, 'Package not found.');
    await assertShopAccess(req, pkg.shopId);

    // All unbox transactions for this package, identified by notes containing package code
    const txns = await prisma.inventoryTransaction.findMany({
      where: {
        shopId: pkg.shopId,
        referenceType: 'PACKAGE_UNBOX',
        notes: { contains: `× ${pkg.code}` }
      },
      include: {
        part: { select: { id: true, code: true, name: true } },
        createdBy: { select: { id: true, fullName: true, username: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Group by referenceId (= one unbox event). Fall back to txn.id for legacy records without referenceId.
    const eventMap = new Map<
      string,
      {
        eventId: string;
        unboxedQty: number;
        createdAt: string;
        operator: string | null;
        notes: string | null;
        items: Array<{ partId: string; partCode: string; partName: string; addedQty: number }>;
      }
    >();

    for (const txn of txns) {
      const eventId = txn.referenceId ?? txn.id;
      if (!eventMap.has(eventId)) {
        const match = txn.notes?.match(/^Unboxed (\d+) ×/);
        const unboxedQty = match ? Number(match[1]) : 1;
        const operatorName = txn.createdBy ? (txn.createdBy.fullName ?? txn.createdBy.username ?? null) : null;
        const notesText = txn.notes?.replace(/^Unboxed \d+ × [^\s]+ \([^)]+\)/, '').replace(/^ — /, '').trim() || null;
        eventMap.set(eventId, {
          eventId,
          unboxedQty,
          createdAt: txn.createdAt.toISOString(),
          operator: operatorName,
          notes: notesText,
          items: []
        });
      }
      const event = eventMap.get(eventId)!;
      event.items.push({
        partId: txn.partId,
        partCode: txn.part?.code ?? '',
        partName: txn.part?.name ?? '',
        addedQty: txn.quantity
      });
    }

    res.json(Array.from(eventMap.values()));
  })
);
