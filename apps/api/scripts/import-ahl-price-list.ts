import { spawnSync } from 'node:child_process';
import { config as loadEnv } from 'dotenv';
import { PartVendorType, PrismaClient } from '@prisma/client';
import { normalizeApplicableModels } from '../src/constants/vehicle-models.js';
import { normalizePurchaseSlabs } from '../src/utils/purchase-slabs.js';

loadEnv({ path: new URL('../.env', import.meta.url).pathname });

const prisma = new PrismaClient();
const DEFAULT_WORKBOOK_PATH = '/Users/hamzamushtaq/Downloads/Price List with slab.xlsx';
const IMPORT_CATEGORY_NAME = 'AHL Price List Parts';
const MAIN_STORE_CODE = 'MAIN';
const ATLAS_SUPPLIER_CODES = ['105234', '105948'] as const;
const MARKET_SUPPLIER_CODE = 'MARKET';

type WorkbookRow = {
  rowNo: number;
  code: string;
  name: string;
  model: string;
  qtySlab: string;
  dealerPrice: number;
  mrp: number;
};

function parseWorkbookRows(workbookPath: string): WorkbookRow[] {
  const python = spawnSync(
    'python3',
    [
      '-c',
      `
import json
from openpyxl import load_workbook

path = ${JSON.stringify(workbookPath)}
wb = load_workbook(path, read_only=True, data_only=True)
ws = wb[wb.sheetnames[0]]
rows = []
for row_no, row in enumerate(ws.iter_rows(min_row=2, values_only=True), start=2):
    code = str(row[1] or '').strip()
    name = str(row[2] or '').strip()
    if not code or not name:
        continue
    dealer = row[5]
    mrp = row[6]
    if dealer is None or mrp is None:
        continue
    rows.append({
        'rowNo': row_no,
        'code': code,
        'name': name,
        'model': str(row[3] or '').strip(),
        'qtySlab': str(row[4] or '').strip(),
        'dealerPrice': float(dealer),
        'mrp': float(mrp),
    })
print(json.dumps(rows))
      `
    ],
    { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 }
  );

  if (python.status !== 0) {
    throw new Error(python.stderr || python.stdout || 'Failed to parse workbook with Python.');
  }

  return JSON.parse(python.stdout) as WorkbookRow[];
}

function parseQtySlab(value: string): number {
  const match = String(value ?? '').trim().match(/\d+/);
  return Math.max(1, Number.parseInt(match?.[0] ?? '1', 10));
}

function isLabourServiceEntry(value: string) {
  return value.toUpperCase().includes('LABOUR');
}

function mapWorkbookModelToApplicableModels(rawModel: string): string[] {
  const cleaned = rawModel.trim();
  if (!cleaned) {
    return [];
  }

  const upper = cleaned.toUpperCase();
  const candidates = new Set<string>();

  if (upper.includes('COMMON') || upper === 'CD' || upper.includes('CD & CG') || upper.includes('CD/CG')) {
    return [];
  }

  if (upper.includes('PRIDOR')) {
    candidates.add('PRIDOR');
  }
  if (upper.includes('CB150') || upper.includes('CB-150')) {
    candidates.add('CB150F');
  }
  if (upper.includes('CB125')) {
    candidates.add('CB125F');
  }
  if (upper.includes('CG150')) {
    candidates.add('CG150');
  }
  if (
    upper.includes('CG125-S') ||
    upper.includes('CG125 S') ||
    upper.includes('CHROME') ||
    upper.includes('GOLD')
  ) {
    candidates.add('CG125S');
  }
  if (upper.includes('CG125') || upper.includes('CG-125')) {
    candidates.add('CG125');
  }

  if (upper.includes('CGDREAM') || upper.includes('CG DREAM') || upper.includes('CG-DREAM')) {
    candidates.add('CG DREAM');
  }
  if (upper.includes('CD DREAM') || upper.includes('CD70 DREAM') || upper.includes('CD-DREAM')) {
    candidates.add('CD70 DREAM');
  }
  if (upper.includes('CD70') || upper.includes('CD-70')) {
    candidates.add('CD70');
  }

  if (upper.includes('CD100') || upper.includes('CD-100')) {
    candidates.add('CD100');
  }

  return candidates.size ? normalizeApplicableModels(Array.from(candidates)).values : [];
}

function buildDescription(row: WorkbookRow) {
  const details = ['AHL price list import'];
  if (row.model) {
    details.push(`Model: ${row.model}`);
  }
  return details.join(' | ');
}

async function main() {
  const workbookPath = process.argv[2] || DEFAULT_WORKBOOK_PATH;
  const parsedRows = parseWorkbookRows(workbookPath);
  if (!parsedRows.length) {
    throw new Error('No usable rows were found in the workbook.');
  }

  const groupedByCode = new Map<string, WorkbookRow[]>();
  const duplicateNotes: string[] = [];
  for (const row of parsedRows) {
    const code = row.code.trim().toUpperCase();
    const list = groupedByCode.get(code) ?? [];
    list.push({ ...row, code });
    groupedByCode.set(code, list);
  }

  const mainStore = await prisma.shop.findUnique({
    where: { code: MAIN_STORE_CODE },
    select: { id: true, code: true, name: true }
  });

  if (!mainStore) {
    throw new Error('MAIN - Main Store not found');
  }

  const importCategory = await prisma.partCategory.upsert({
    where: {
      shopId_name: {
        shopId: mainStore.id,
        name: IMPORT_CATEGORY_NAME
      }
    },
    create: {
      shopId: mainStore.id,
      name: IMPORT_CATEGORY_NAME,
      description: 'Imported from AHL price list workbook'
    },
    update: {
      description: 'Imported from AHL price list workbook'
    },
    select: { id: true, name: true }
  });

  const existingMainParts = await prisma.part.findMany({
    where: {
      shopId: mainStore.id,
      code: { in: Array.from(groupedByCode.keys()) }
    },
    include: {
      inventoryStocks: {
        where: { shopId: mainStore.id },
        select: { id: true }
      },
      purchaseSlabs: true
    }
  });
  const existingMainByCode = new Map(existingMainParts.map((part) => [part.code.trim().toUpperCase(), part]));

  const now = new Date();
  let createdCount = 0;
  let updatedCount = 0;
  let createdStocks = 0;

  await prisma.$transaction(async (tx) => {
    await tx.supplier.upsert({
      where: { shopId_code: { shopId: mainStore.id, code: ATLAS_SUPPLIER_CODES[0] } },
      create: { shopId: mainStore.id, code: ATLAS_SUPPLIER_CODES[0], name: 'Atlas Honda' },
      update: { name: 'Atlas Honda' }
    });
    await tx.supplier.upsert({
      where: { shopId_code: { shopId: mainStore.id, code: ATLAS_SUPPLIER_CODES[1] } },
      create: { shopId: mainStore.id, code: ATLAS_SUPPLIER_CODES[1], name: 'Atlas Honda' },
      update: { name: 'Atlas Honda' }
    });
    await tx.supplier.upsert({
      where: { shopId_code: { shopId: mainStore.id, code: MARKET_SUPPLIER_CODE } },
      create: { shopId: mainStore.id, code: MARKET_SUPPLIER_CODE, name: 'Market' },
      update: { name: 'Market' }
    });

    await tx.part.updateMany({
      where: {
        shopId: mainStore.id,
        code: { notIn: Array.from(groupedByCode.keys()) }
      },
      data: {
        vendorType: PartVendorType.MARKET
      }
    });

    for (const [code, rows] of groupedByCode.entries()) {
      const existing = existingMainByCode.get(code);
      const slabMap = new Map<number, WorkbookRow>();
      for (const row of rows) {
        const minQty = parseQtySlab(row.qtySlab);
        const previous = slabMap.get(minQty);
        if (previous) {
          duplicateNotes.push(
            `Duplicate slab ${code} @ min qty ${minQty} at rows ${previous.rowNo} and ${row.rowNo}; kept the latest row.`
          );
        }
        slabMap.set(minQty, row);
      }

      const slabs = normalizePurchaseSlabs(
        Array.from(slabMap.entries()).map(([minQty, row]) => ({
          minQty,
          unitCost: row.dealerPrice,
          mrp: row.mrp,
          row
        }))
      );
      const primaryRow = slabs[0]?.row ?? rows[0];
      if (isLabourServiceEntry(primaryRow.name)) {
        duplicateNotes.push(`Skipped ${code} because LABOUR entries belong in Services, not Parts.`);
        continue;
      }
      const applicableModels = mapWorkbookModelToApplicableModels(primaryRow.model);
      const description = buildDescription(primaryRow);
      const basePurchasePrice = Number(slabs[0]?.unitCost ?? primaryRow.dealerPrice);
      const salePrice = Number(primaryRow.mrp ?? slabs[0]?.mrp ?? 0);

      if (existing) {
        await tx.part.update({
          where: { id: existing.id },
          data: {
            uniquePartId: existing.uniquePartId ?? code,
            name: primaryRow.name.trim(),
            description: existing.description?.trim() ? existing.description : description,
            vendorType: PartVendorType.ATLAS_HONDA,
            purchasePrice: basePurchasePrice,
            salePrice,
            wholesalePrice: Number(existing.wholesalePrice ?? 0) > 0 ? Number(existing.wholesalePrice) : salePrice,
            applicableModels: applicableModels.length ? applicableModels : existing.applicableModels,
            masterSyncDate: now
          }
        });
        await tx.partPurchaseSlab.deleteMany({ where: { partId: existing.id } });
        if (slabs.length) {
          await tx.partPurchaseSlab.createMany({
            data: slabs.map((slab) => ({
              partId: existing.id,
              minQty: slab.minQty,
              unitCost: slab.unitCost,
              mrp: slab.mrp
            }))
          });
        }
        updatedCount += 1;
        continue;
      }

      const created = await tx.part.create({
        data: {
          shopId: mainStore.id,
          categoryId: importCategory.id,
          code,
          uniquePartId: code,
          name: primaryRow.name.trim(),
          description,
          vendorType: PartVendorType.ATLAS_HONDA,
          purchasePrice: basePurchasePrice,
          salePrice,
          wholesalePrice: salePrice,
          applicableModels,
          warrantyApplicable: true,
          warrantyMonths: 3,
          reorderLevel: 0,
          isOnline: false,
          masterSyncDate: now,
          purchaseSlabs: {
            create: slabs.map((slab) => ({
              minQty: slab.minQty,
              unitCost: slab.unitCost,
              mrp: slab.mrp
            }))
          }
        },
        select: { id: true }
      });

      await tx.inventoryStock.create({
        data: {
          shopId: mainStore.id,
          partId: created.id,
          quantity: 0,
          reserved: 0
        }
      });
      createdCount += 1;
      createdStocks += 1;
    }
  });

  console.log(
    JSON.stringify(
      {
        workbookPath,
        shop: `${mainStore.code} - ${mainStore.name}`,
        category: importCategory.name,
        usableRows: parsedRows.length,
        uniqueCodes: groupedByCode.size,
        createdCount,
        updatedCount,
        createdStocks,
        duplicateNotes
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
