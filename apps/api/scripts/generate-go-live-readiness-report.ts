import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Prisma } from '@prisma/client';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';

type Severity = 'BLOCKER' | 'WARNING' | 'PASS';
type ShopStatus = 'BLOCKER' | 'WARNING' | 'READY';

interface Finding {
  severity: Severity;
  area: string;
  summary: string;
  details?: string[];
}

interface ShopReadinessRow {
  shopCode: string;
  shopName: string;
  flags: string[];
  customers: number;
  suppliers: number;
  partCategories: number;
  activeParts: number;
  stockRows: number;
  activeServiceTypes: number;
  activePlatforms: number;
  activeEmployees: number;
  accountHeads: number;
  lastClosingDate: string | null;
  status: ShopStatus;
  notes: string[];
}

interface SnapshotMeta {
  fileName?: string;
  filePath?: string;
  createdAt?: string;
}

interface CountRow {
  shopId: string;
  _count: {
    _all: number;
  };
}

interface StockAggRow {
  shopId: string;
  _count: {
    _all: number;
  };
  _sum: {
    quantity: number | null;
    reserved: number | null;
  };
}

interface DailyClosingAggRow {
  shopId: string;
  _count: {
    _all: number;
  };
  _max: {
    closingDate: Date | null;
  };
}

interface OverReservedRow {
  id: string;
  shopCode: string;
  partCode: string;
  partName: string;
  quantity: number;
  reserved: number;
}

interface BrokenPostingGroupRow {
  postingGroupId: string;
  lineCount: number;
  directionCount: number;
  debitTotal: string;
  creditTotal: string;
}

interface UngroupedLogicalGroupRow {
  source: string;
  sourceRefId: string;
  lineCount: number;
  directionCount: number;
  debitTotal: string;
  creditTotal: string;
}

interface NonPositiveTransactionRow {
  transactionNo: string;
  source: string;
  amount: string;
  shopCode: string;
}

interface ReadinessAuditJson {
  generatedAt: string;
  decision: 'NO_GO' | 'CONDITIONAL_GO' | 'READY';
  database: {
    host: string;
    port: number;
    database: string;
    schema: string;
  };
  summary: {
    activeShops: number;
    activeUsers: number;
    activeSystemAdmins: number;
    blockers: number;
    warnings: number;
    passes: number;
  };
  findings: Finding[];
  shops: ShopReadinessRow[];
  backup: {
    latestSnapshotPath: string | null;
    latestSnapshotCreatedAt: string | null;
  };
}

const currentFileDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentFileDir, '../../..');
const outputDir = resolve(repoRoot, 'output/go-live');
const backupDir = resolve(currentFileDir, '../tmp/platform-backups');
const formatter = new Intl.DateTimeFormat('en-PK', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Karachi'
});

function addFinding(findings: Finding[], severity: Severity, area: string, summary: string, details?: string[]) {
  findings.push({
    severity,
    area,
    summary,
    details: details?.filter(Boolean)
  });
}

function toCountMap(rows: CountRow[]) {
  return new Map(rows.map((row) => [row.shopId, row._count._all]));
}

function toStockAggMap(rows: StockAggRow[]) {
  return new Map(
    rows.map((row) => [
      row.shopId,
      {
        count: row._count._all,
        quantity: row._sum.quantity ?? 0,
        reserved: row._sum.reserved ?? 0
      }
    ])
  );
}

function toDailyClosingMap(rows: DailyClosingAggRow[]) {
  return new Map(
    rows.map((row) => [
      row.shopId,
      {
        count: row._count._all,
        lastClosingDate: row._max.closingDate
      }
    ])
  );
}

function formatDate(value: Date | string | null | undefined) {
  if (!value) {
    return null;
  }
  return formatter.format(new Date(value));
}

function daysBetween(input: Date | string) {
  const target = new Date(input).getTime();
  const now = Date.now();
  return Math.max(0, Math.floor((now - target) / (1000 * 60 * 60 * 24)));
}

function pluralize(value: number, singular: string, plural = `${singular}s`) {
  return `${value} ${value === 1 ? singular : plural}`;
}

function sample<T>(rows: T[], limit = 10) {
  return rows.slice(0, limit);
}

async function loadLatestBackupSnapshot() {
  try {
    const entries = await readdir(backupDir, { withFileTypes: true });
    const metaFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.meta.json'));
    const parsed: Array<SnapshotMeta & { resolvedPath: string }> = [];

    for (const entry of metaFiles) {
      const resolvedPath = resolve(backupDir, entry.name);
      try {
        const raw = await readFile(resolvedPath, 'utf8');
        const json = JSON.parse(raw) as SnapshotMeta;
        parsed.push({ ...json, resolvedPath });
      } catch {
        // Ignore malformed sidecars rather than failing the audit.
      }
    }

    parsed.sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')));
    return parsed[0] ?? null;
  } catch {
    return null;
  }
}

function formatDetailList(items: string[]) {
  return items.length > 0 ? items.map((item) => `  - ${item}`) : ['  - none'];
}

async function main() {
  const findings: Finding[] = [];
  const databaseUrl = new URL(env.DATABASE_URL);
  const databaseInfo = {
    host: databaseUrl.hostname,
    port: Number(databaseUrl.port || 5432),
    database: databaseUrl.pathname.replace(/^\//, ''),
    schema: databaseUrl.searchParams.get('schema') || 'public'
  };

  const [
    activeShops,
    activeUsers,
    customerCounts,
    supplierCounts,
    categoryCounts,
    partCounts,
    stockAggRows,
    serviceTypeCounts,
    platformCounts,
    employeeCounts,
    accountHeadCounts,
    dailyClosingAggRows,
    activeAdminContacts,
    activeFbrConfigs,
    ungroupedFinancialTransactions,
    latestBackupSnapshot,
    ungroupedLogicalGroups,
    nonPositiveTransactionCountRows,
    nonPositiveTransactionSamples,
    negativeStockRows,
    overReservedCountRows,
    overReservedSamples,
    brokenPostingGroupRows
  ] = await Promise.all([
    prisma.shop.findMany({
      where: { isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        supportsSales: true,
        supportsPurchasing: true,
        supportsServices: true
      },
      orderBy: { code: 'asc' }
    }),
    prisma.user.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        username: true,
        fullName: true,
        roleProfileId: true,
        userRoles: {
          select: {
            role: {
              select: {
                name: true
              }
            }
          }
        },
        userShops: {
          select: {
            shopId: true
          }
        }
      },
      orderBy: { username: 'asc' }
    }),
    prisma.customer.groupBy({
      by: ['shopId'],
      where: { isArchived: false },
      _count: { _all: true }
    }),
    prisma.supplier.groupBy({
      by: ['shopId'],
      _count: { _all: true }
    }),
    prisma.partCategory.groupBy({
      by: ['shopId'],
      _count: { _all: true }
    }),
    prisma.part.groupBy({
      by: ['shopId'],
      where: { isArchived: false },
      _count: { _all: true }
    }),
    prisma.inventoryStock.groupBy({
      by: ['shopId'],
      _count: { _all: true },
      _sum: { quantity: true, reserved: true }
    }),
    prisma.serviceType.groupBy({
      by: ['shopId'],
      where: { isActive: true },
      _count: { _all: true }
    }),
    prisma.servicePlatform.groupBy({
      by: ['shopId'],
      where: { isActive: true },
      _count: { _all: true }
    }),
    prisma.employee.groupBy({
      by: ['shopId'],
      where: { isActive: true },
      _count: { _all: true }
    }),
    prisma.accountHead.groupBy({
      by: ['shopId'],
      _count: { _all: true }
    }),
    prisma.dailyClosing.groupBy({
      by: ['shopId'],
      _count: { _all: true },
      _max: { closingDate: true }
    }),
    prisma.customReportAdminContact.count({
      where: { isActive: true }
    }),
    prisma.integrationConfig.count({
      where: {
        provider: 'FBR_POS',
        isActive: true
      }
    }),
    prisma.financialTransaction.count({
      where: {
        postingGroupId: null
      }
    }),
    loadLatestBackupSnapshot(),
    prisma.$queryRaw<UngroupedLogicalGroupRow[]>(Prisma.sql`
      SELECT
        "source"::text AS "source",
        COALESCE("sourceRefId", 'NO_REF') AS "sourceRefId",
        COUNT(*)::int AS "lineCount",
        COUNT(DISTINCT "direction")::int AS "directionCount",
        COALESCE(SUM(CASE WHEN "direction" = 'DEBIT' THEN "amount" ELSE 0 END), 0)::text AS "debitTotal",
        COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE 0 END), 0)::text AS "creditTotal"
      FROM "FinancialTransaction"
      WHERE "postingGroupId" IS NULL
      GROUP BY "source", COALESCE("sourceRefId", 'NO_REF')
      ORDER BY "source" ASC, COALESCE("sourceRefId", 'NO_REF') ASC
    `),
    prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "total"
      FROM "FinancialTransaction"
      WHERE "amount" <= 0
    `),
    prisma.$queryRaw<NonPositiveTransactionRow[]>(Prisma.sql`
      SELECT
        ft."transactionNo" AS "transactionNo",
        ft."source"::text AS "source",
        ft."amount"::text AS "amount",
        s."code" AS "shopCode"
      FROM "FinancialTransaction" ft
      INNER JOIN "Shop" s ON s."id" = ft."shopId"
      WHERE ft."amount" <= 0
      ORDER BY ft."transactionDate" DESC, ft."transactionNo" DESC
      LIMIT 20
    `),
    prisma.inventoryStock.findMany({
      where: {
        OR: [{ quantity: { lt: 0 } }, { reserved: { lt: 0 } }]
      },
      take: 20,
      orderBy: [{ shopId: 'asc' }, { quantity: 'asc' }],
      select: {
        quantity: true,
        reserved: true,
        shop: {
          select: {
            code: true
          }
        },
        part: {
          select: {
            code: true,
            name: true
          }
        }
      }
    }),
    prisma.$queryRaw<Array<{ total: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "total"
      FROM "InventoryStock"
      WHERE "reserved" > "quantity"
    `),
    prisma.$queryRaw<OverReservedRow[]>(Prisma.sql`
      SELECT
        st."id" AS "id",
        sh."code" AS "shopCode",
        p."code" AS "partCode",
        p."name" AS "partName",
        st."quantity" AS "quantity",
        st."reserved" AS "reserved"
      FROM "InventoryStock" st
      INNER JOIN "Shop" sh ON sh."id" = st."shopId"
      INNER JOIN "Part" p ON p."id" = st."partId"
      WHERE st."reserved" > st."quantity"
      ORDER BY sh."code" ASC, p."code" ASC
      LIMIT 20
    `),
    prisma.$queryRaw<BrokenPostingGroupRow[]>(Prisma.sql`
      SELECT
        "postingGroupId" AS "postingGroupId",
        COUNT(*)::int AS "lineCount",
        COUNT(DISTINCT "direction")::int AS "directionCount",
        COALESCE(SUM(CASE WHEN "direction" = 'DEBIT' THEN "amount" ELSE 0 END), 0)::text AS "debitTotal",
        COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE 0 END), 0)::text AS "creditTotal"
      FROM "FinancialTransaction"
      WHERE "postingGroupId" IS NOT NULL
      GROUP BY "postingGroupId"
      HAVING COUNT(*) < 2
        OR COUNT(DISTINCT "direction") < 2
        OR ABS(
          COALESCE(SUM(CASE WHEN "direction" = 'DEBIT' THEN "amount" ELSE 0 END), 0)
          - COALESCE(SUM(CASE WHEN "direction" = 'CREDIT' THEN "amount" ELSE 0 END), 0)
        ) > 0.005
      ORDER BY "postingGroupId" ASC
    `)
  ]);

  const customerCountMap = toCountMap(customerCounts);
  const supplierCountMap = toCountMap(supplierCounts);
  const categoryCountMap = toCountMap(categoryCounts);
  const partCountMap = toCountMap(partCounts);
  const stockAggMap = toStockAggMap(stockAggRows);
  const serviceTypeCountMap = toCountMap(serviceTypeCounts);
  const platformCountMap = toCountMap(platformCounts);
  const employeeCountMap = toCountMap(employeeCounts);
  const accountHeadCountMap = toCountMap(accountHeadCounts);
  const dailyClosingMap = toDailyClosingMap(dailyClosingAggRows);

  const systemAdmins = activeUsers.filter((user) =>
    user.userRoles.some((entry) => entry.role.name === 'System Admin')
  );
  const activeUsersWithoutRoles = activeUsers.filter((user) => user.userRoles.length === 0);
  const activeNonAdminUsersWithoutShops = activeUsers.filter((user) => {
    const isSystemAdmin = user.userRoles.some((entry) => entry.role.name === 'System Admin');
    return !isSystemAdmin && user.userShops.length === 0;
  });
  const shopsWithNoAccounts = activeShops.filter((shop) => (accountHeadCountMap.get(shop.id) ?? 0) === 0);
  const shopsWithNoCategories = activeShops.filter((shop) => {
    const requiresInventory = shop.supportsSales || shop.supportsPurchasing || shop.supportsServices;
    return requiresInventory && (categoryCountMap.get(shop.id) ?? 0) === 0;
  });
  const shopsWithNoParts = activeShops.filter((shop) => {
    const requiresInventory = shop.supportsSales || shop.supportsPurchasing || shop.supportsServices;
    return requiresInventory && (partCountMap.get(shop.id) ?? 0) === 0;
  });
  const serviceShopsWithNoTypes = activeShops.filter(
    (shop) => shop.supportsServices && (serviceTypeCountMap.get(shop.id) ?? 0) === 0
  );
  const serviceShopsWithNoPlatforms = activeShops.filter(
    (shop) => shop.supportsServices && (platformCountMap.get(shop.id) ?? 0) === 0
  );
  const salesShopsWithNoCustomers = activeShops.filter(
    (shop) => shop.supportsSales && (customerCountMap.get(shop.id) ?? 0) === 0
  );
  const purchaseShopsWithNoSuppliers = activeShops.filter(
    (shop) => shop.supportsPurchasing && (supplierCountMap.get(shop.id) ?? 0) === 0
  );
  const serviceShopsWithNoEmployees = activeShops.filter(
    (shop) => shop.supportsServices && (employeeCountMap.get(shop.id) ?? 0) === 0
  );
  const shopsWithNoStockRows = activeShops.filter((shop) => {
    const requiresInventory = shop.supportsSales || shop.supportsPurchasing || shop.supportsServices;
    return requiresInventory && (stockAggMap.get(shop.id)?.count ?? 0) === 0;
  });
  const unsafeUngroupedLogicalGroups = ungroupedLogicalGroups.filter((row) => {
    const debitTotal = Number(row.debitTotal ?? 0);
    const creditTotal = Number(row.creditTotal ?? 0);
    const nonZeroMagnitude = Math.abs(debitTotal) + Math.abs(creditTotal);
    const balanced = row.lineCount >= 2 && row.directionCount === 2 && Math.abs(debitTotal - creditTotal) <= 0.004;
    const zeroOnly = nonZeroMagnitude <= 0.004;
    return !balanced && !zeroOnly;
  });
  const safeBackfillableUngroupedGroups = ungroupedLogicalGroups.filter((row) => {
    const debitTotal = Number(row.debitTotal ?? 0);
    const creditTotal = Number(row.creditTotal ?? 0);
    return row.lineCount >= 2 && row.directionCount === 2 && Math.abs(debitTotal - creditTotal) <= 0.004;
  });
  const safeBackfillableUngroupedRows = safeBackfillableUngroupedGroups.reduce(
    (sum, row) => sum + row.lineCount,
    0
  );

  if (activeShops.length === 0) {
    addFinding(findings, 'BLOCKER', 'Runtime', 'No active shops exist in the live database.');
  } else {
    addFinding(findings, 'PASS', 'Runtime', `${pluralize(activeShops.length, 'active shop')} found.`);
  }

  if (activeUsers.length === 0) {
    addFinding(findings, 'BLOCKER', 'Users', 'No active users exist in the live database.');
  } else {
    addFinding(findings, 'PASS', 'Users', `${pluralize(activeUsers.length, 'active user')} found.`);
  }

  if (systemAdmins.length === 0) {
    addFinding(findings, 'BLOCKER', 'Users', 'No active System Admin user exists.');
  } else {
    addFinding(
      findings,
      'PASS',
      'Users',
      `${pluralize(systemAdmins.length, 'active System Admin user')} found.`,
      systemAdmins.map((user) => `${user.fullName} (${user.username})`)
    );
  }

  if (activeUsersWithoutRoles.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Users',
      `${pluralize(activeUsersWithoutRoles.length, 'active user')} have no assigned role.`,
      sample(activeUsersWithoutRoles, 10).map((user) => `${user.fullName} (${user.username})`)
    );
  } else {
    addFinding(findings, 'PASS', 'Users', 'Every active user has at least one assigned role.');
  }

  if (activeNonAdminUsersWithoutShops.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Users',
      `${pluralize(activeNonAdminUsersWithoutShops.length, 'active non-admin user')} have no assigned shop.`,
      sample(activeNonAdminUsersWithoutShops, 10).map((user) => `${user.fullName} (${user.username})`)
    );
  } else {
    addFinding(findings, 'PASS', 'Users', 'Every active non-admin user is assigned to at least one shop.');
  }

  if (!latestBackupSnapshot) {
    addFinding(findings, 'BLOCKER', 'Backup', 'No backup snapshot metadata was found in the live backup directory.');
  } else {
    const backupAgeDays = latestBackupSnapshot.createdAt ? daysBetween(latestBackupSnapshot.createdAt) : null;
    if (backupAgeDays !== null && backupAgeDays > 7) {
      addFinding(
        findings,
        'WARNING',
        'Backup',
        `Latest backup snapshot is ${pluralize(backupAgeDays, 'day')} old.`,
        [
          `${latestBackupSnapshot.filePath ?? latestBackupSnapshot.resolvedPath}`,
          `Created at: ${formatDate(latestBackupSnapshot.createdAt) ?? 'Unknown'}`
        ]
      );
    } else {
      addFinding(
        findings,
        'PASS',
        'Backup',
        'A recent backup snapshot is present.',
        [
          `${latestBackupSnapshot.filePath ?? latestBackupSnapshot.resolvedPath}`,
          `Created at: ${formatDate(latestBackupSnapshot.createdAt) ?? 'Unknown'}`
        ]
      );
    }
  }

  if (shopsWithNoAccounts.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Finance',
      `${pluralize(shopsWithNoAccounts.length, 'active shop')} have no account heads.`,
      shopsWithNoAccounts.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Finance', 'Every active shop has at least one account head.');
  }

  const nonPositiveTransactionCount = nonPositiveTransactionCountRows[0]?.total ?? 0;
  if (nonPositiveTransactionCount > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Finance',
      `${pluralize(nonPositiveTransactionCount, 'financial transaction')} have a non-positive amount.`,
      sample(nonPositiveTransactionSamples, 10).map(
        (row) => `${row.shopCode} :: ${row.transactionNo} :: ${row.source} :: ${row.amount}`
      )
    );
  } else {
    addFinding(findings, 'PASS', 'Finance', 'No financial transactions with zero or negative amount were found.');
  }

  if (brokenPostingGroupRows.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Finance',
      `${pluralize(brokenPostingGroupRows.length, 'posting group')} are not balanced correctly.`,
      sample(brokenPostingGroupRows, 10).map(
        (row) =>
          `${row.postingGroupId} :: lines=${row.lineCount}, directions=${row.directionCount}, debit=${row.debitTotal}, credit=${row.creditTotal}`
      )
    );
  } else {
    addFinding(findings, 'PASS', 'Finance', 'Every grouped financial posting is balanced.');
  }

  if (unsafeUngroupedLogicalGroups.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Finance',
      `${pluralize(unsafeUngroupedLogicalGroups.length, 'legacy logical finance group')} are ungrouped and not safely backfillable.`,
      sample(unsafeUngroupedLogicalGroups, 10).map(
        (row) =>
          `${row.source} :: ${row.sourceRefId} :: lines=${row.lineCount}, directions=${row.directionCount}, debit=${row.debitTotal}, credit=${row.creditTotal}`
      )
    );
  } else if (ungroupedFinancialTransactions > 0) {
    addFinding(
      findings,
      'WARNING',
      'Finance',
      `${pluralize(ungroupedFinancialTransactions, 'financial transaction')} remain ungrouped, and ${pluralize(
        safeBackfillableUngroupedRows,
        'row'
      )} are safely backfillable.`,
      ['These are historical rows. Backfill them before final finance signoff if you want a clean ledger trail.']
    );
  } else {
    addFinding(findings, 'PASS', 'Finance', 'Every financial transaction carries a posting group id.');
  }

  if (shopsWithNoCategories.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Master Data',
      `${pluralize(shopsWithNoCategories.length, 'inventory-enabled shop')} have no part categories.`,
      shopsWithNoCategories.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Master Data', 'Every inventory-enabled shop has part categories.');
  }

  if (shopsWithNoParts.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Master Data',
      `${pluralize(shopsWithNoParts.length, 'inventory-enabled shop')} have no active parts.`,
      shopsWithNoParts.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Master Data', 'Every inventory-enabled shop has active parts.');
  }

  if (serviceShopsWithNoTypes.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Service Setup',
      `${pluralize(serviceShopsWithNoTypes.length, 'service-enabled shop')} have no active service types.`,
      serviceShopsWithNoTypes.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Service Setup', 'Every service-enabled shop has active service types.');
  }

  if (serviceShopsWithNoPlatforms.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Service Setup',
      `${pluralize(serviceShopsWithNoPlatforms.length, 'service-enabled shop')} have no active service platforms.`,
      serviceShopsWithNoPlatforms.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Service Setup', 'Every service-enabled shop has active service platforms.');
  }

  if (salesShopsWithNoCustomers.length > 0) {
    addFinding(
      findings,
      'WARNING',
      'Master Data',
      `${pluralize(salesShopsWithNoCustomers.length, 'sales-enabled shop')} have no active customers yet.`,
      salesShopsWithNoCustomers.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Master Data', 'Every sales-enabled shop has active customers.');
  }

  if (purchaseShopsWithNoSuppliers.length > 0) {
    addFinding(
      findings,
      'WARNING',
      'Master Data',
      `${pluralize(purchaseShopsWithNoSuppliers.length, 'purchase-enabled shop')} have no suppliers yet.`,
      purchaseShopsWithNoSuppliers.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Master Data', 'Every purchase-enabled shop has suppliers.');
  }

  if (serviceShopsWithNoEmployees.length > 0) {
    addFinding(
      findings,
      'WARNING',
      'HR',
      `${pluralize(serviceShopsWithNoEmployees.length, 'service-enabled shop')} have no active employee records.`,
      serviceShopsWithNoEmployees.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'HR', 'Every service-enabled shop has active employee records.');
  }

  if (shopsWithNoStockRows.length > 0) {
    addFinding(
      findings,
      'WARNING',
      'Inventory',
      `${pluralize(shopsWithNoStockRows.length, 'inventory-enabled shop')} have no inventory stock rows yet.`,
      shopsWithNoStockRows.map((shop) => `${shop.code} - ${shop.name}`)
    );
  } else {
    addFinding(findings, 'PASS', 'Inventory', 'Every inventory-enabled shop has stock rows.');
  }

  if (negativeStockRows.length > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Inventory',
      `${pluralize(negativeStockRows.length, 'inventory stock row')} have negative quantity or reserved values.`,
      negativeStockRows.map(
        (row) => `${row.shop.code} :: ${row.part.code} - ${row.part.name} :: qty=${row.quantity}, reserved=${row.reserved}`
      )
    );
  } else {
    addFinding(findings, 'PASS', 'Inventory', 'No inventory rows with negative quantity or reserved values were found.');
  }

  const overReservedCount = overReservedCountRows[0]?.total ?? 0;
  if (overReservedCount > 0) {
    addFinding(
      findings,
      'BLOCKER',
      'Inventory',
      `${pluralize(overReservedCount, 'inventory stock row')} have reserved quantity greater than physical quantity.`,
      overReservedSamples.map(
        (row) => `${row.shopCode} :: ${row.partCode} - ${row.partName} :: qty=${row.quantity}, reserved=${row.reserved}`
      )
    );
  } else {
    addFinding(findings, 'PASS', 'Inventory', 'No over-reserved inventory rows were found.');
  }

  if (activeFbrConfigs === 0) {
    if (env.FBR_POS_LAUNCH_MODE === 'required') {
      addFinding(
        findings,
        'BLOCKER',
        'Integrations',
        'FBR POS is marked as required for this launch profile, but no active FBR POS integration config was found.',
        ['Configure the fiscalization bridge before tax-live rollout or switch launch mode back to deferred for non-fiscal testing.']
      );
    } else {
      addFinding(
        findings,
        'PASS',
        'Integrations',
        'FBR POS is intentionally deferred for this launch profile.',
        ['Connect FBR POS before tax-live rollout on the domain and before fiscal invoice issuance becomes mandatory.']
      );
    }
  } else {
    addFinding(findings, 'PASS', 'Integrations', `${pluralize(activeFbrConfigs, 'active FBR POS config')} found.`);
  }

  if (activeAdminContacts === 0) {
    addFinding(
      findings,
      'WARNING',
      'Integrations',
      'No active admin WhatsApp contacts were found for profit-report delivery.'
    );
  } else {
    addFinding(
      findings,
      'PASS',
      'Integrations',
      `${pluralize(activeAdminContacts, 'active admin WhatsApp contact')} found.`
    );
  }

  const shopReadinessRows: ShopReadinessRow[] = activeShops.map((shop) => {
    const customers = customerCountMap.get(shop.id) ?? 0;
    const suppliers = supplierCountMap.get(shop.id) ?? 0;
    const partCategories = categoryCountMap.get(shop.id) ?? 0;
    const activeParts = partCountMap.get(shop.id) ?? 0;
    const stockAgg = stockAggMap.get(shop.id) ?? { count: 0, quantity: 0, reserved: 0 };
    const activeServiceTypes = serviceTypeCountMap.get(shop.id) ?? 0;
    const activePlatforms = platformCountMap.get(shop.id) ?? 0;
    const activeEmployees = employeeCountMap.get(shop.id) ?? 0;
    const accountHeads = accountHeadCountMap.get(shop.id) ?? 0;
    const closingAgg = dailyClosingMap.get(shop.id);
    const notes: string[] = [];
    let status: ShopStatus = 'READY';

    const elevate = (next: ShopStatus) => {
      if (next === 'BLOCKER') {
        status = 'BLOCKER';
        return;
      }
      if (next === 'WARNING' && status === 'READY') {
        status = 'WARNING';
      }
    };

    if (accountHeads === 0) {
      notes.push('No account heads');
      elevate('BLOCKER');
    }

    if ((shop.supportsSales || shop.supportsPurchasing || shop.supportsServices) && partCategories === 0) {
      notes.push('No part categories');
      elevate('BLOCKER');
    }

    if ((shop.supportsSales || shop.supportsPurchasing || shop.supportsServices) && activeParts === 0) {
      notes.push('No active parts');
      elevate('BLOCKER');
    }

    if (shop.supportsServices && activeServiceTypes === 0) {
      notes.push('No active service types');
      elevate('BLOCKER');
    }

    if (shop.supportsServices && activePlatforms === 0) {
      notes.push('No active service platforms');
      elevate('BLOCKER');
    }

    if (shop.supportsSales && customers === 0) {
      notes.push('No customers loaded');
      elevate('WARNING');
    }

    if (shop.supportsPurchasing && suppliers === 0) {
      notes.push('No suppliers loaded');
      elevate('WARNING');
    }

    if (shop.supportsServices && activeEmployees === 0) {
      notes.push('No active employees');
      elevate('WARNING');
    }

    if ((shop.supportsSales || shop.supportsPurchasing || shop.supportsServices) && stockAgg.count === 0) {
      notes.push('No stock rows');
      elevate('WARNING');
    }

    if (!closingAgg?.lastClosingDate) {
      notes.push('No daily closing yet');
      elevate('WARNING');
    }

    return {
      shopCode: shop.code,
      shopName: shop.name,
      flags: [
        ...(shop.supportsSales ? ['Sales'] : []),
        ...(shop.supportsPurchasing ? ['Purchasing'] : []),
        ...(shop.supportsServices ? ['Services'] : [])
      ],
      customers,
      suppliers,
      partCategories,
      activeParts,
      stockRows: stockAgg.count,
      activeServiceTypes,
      activePlatforms,
      activeEmployees,
      accountHeads,
      lastClosingDate: formatDate(closingAgg?.lastClosingDate) ?? null,
      status,
      notes
    };
  });

  const blockerCount = findings.filter((finding) => finding.severity === 'BLOCKER').length;
  const warningCount = findings.filter((finding) => finding.severity === 'WARNING').length;
  const passCount = findings.filter((finding) => finding.severity === 'PASS').length;
  const decision: ReadinessAuditJson['decision'] = blockerCount > 0 ? 'NO_GO' : warningCount > 0 ? 'CONDITIONAL_GO' : 'READY';
  const generatedAt = new Date();
  const timestamp = generatedAt.toISOString().replace(/[:]/g, '-');
  const baseFileName = `launch-readiness-${timestamp}`;
  const markdownPath = resolve(outputDir, `${baseFileName}.md`);
  const latestMarkdownPath = resolve(outputDir, 'latest-launch-readiness.md');
  const jsonPath = resolve(outputDir, `${baseFileName}.json`);
  const latestJsonPath = resolve(outputDir, 'latest-launch-readiness.json');

  const jsonPayload: ReadinessAuditJson = {
    generatedAt: generatedAt.toISOString(),
    decision,
    database: databaseInfo,
    summary: {
      activeShops: activeShops.length,
      activeUsers: activeUsers.length,
      activeSystemAdmins: systemAdmins.length,
      blockers: blockerCount,
      warnings: warningCount,
      passes: passCount
    },
    findings,
    shops: shopReadinessRows,
    backup: {
      latestSnapshotPath: latestBackupSnapshot?.filePath ?? latestBackupSnapshot?.resolvedPath ?? null,
      latestSnapshotCreatedAt: latestBackupSnapshot?.createdAt ?? null
    }
  };

  const markdownLines = [
    '# Launch Readiness Audit Report',
    '',
    `- Generated: ${formatDate(generatedAt) ?? generatedAt.toISOString()}`,
    `- Decision: ${decision}`,
    `- Database: ${databaseInfo.host}:${databaseInfo.port}/${databaseInfo.database} (${databaseInfo.schema})`,
    '',
    '## Summary',
    `- Active shops: ${activeShops.length}`,
    `- Active users: ${activeUsers.length}`,
    `- Active System Admin users: ${systemAdmins.length}`,
    `- Blockers: ${blockerCount}`,
    `- Warnings: ${warningCount}`,
    `- Pass checks: ${passCount}`,
    '',
    '## Findings',
    ''
  ];

  for (const severity of ['BLOCKER', 'WARNING', 'PASS'] as const) {
    const scoped = findings.filter((finding) => finding.severity === severity);
    markdownLines.push(`### ${severity}`);
    if (scoped.length === 0) {
      markdownLines.push('- none', '');
      continue;
    }

    for (const finding of scoped) {
      markdownLines.push(`- [${finding.area}] ${finding.summary}`);
      if (finding.details && finding.details.length > 0) {
        markdownLines.push(...formatDetailList(finding.details));
      }
    }
    markdownLines.push('');
  }

  markdownLines.push(
    '## Shop Readiness Matrix',
    '',
    '| Shop | Flags | Customers | Suppliers | Categories | Parts | Stock Rows | Service Types | Platforms | Employees | Account Heads | Last Closing | Status | Notes |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|'
  );

  for (const row of shopReadinessRows) {
    markdownLines.push(
      `| ${row.shopCode} | ${row.flags.join(', ') || '-'} | ${row.customers} | ${row.suppliers} | ${row.partCategories} | ${row.activeParts} | ${row.stockRows} | ${row.activeServiceTypes} | ${row.activePlatforms} | ${row.activeEmployees} | ${row.accountHeads} | ${row.lastClosingDate ?? '-'} | ${row.status} | ${row.notes.join('; ') || '-'} |`
    );
  }

  markdownLines.push(
    '',
    '## Next Action Rule',
    '',
    '- `NO_GO`: clear every blocker before live on-site start.',
    '- `CONDITIONAL_GO`: blockers are clear, but warnings still need business signoff.',
    '- `READY`: no blockers or warnings were found in this audit.',
    ''
  );

  await mkdir(outputDir, { recursive: true });
  await writeFile(markdownPath, `${markdownLines.join('\n')}\n`, 'utf8');
  await writeFile(latestMarkdownPath, `${markdownLines.join('\n')}\n`, 'utf8');
  await writeFile(jsonPath, JSON.stringify(jsonPayload, null, 2), 'utf8');
  await writeFile(latestJsonPath, JSON.stringify(jsonPayload, null, 2), 'utf8');

  console.log(`Launch readiness decision: ${decision}`);
  console.log(`Blockers: ${blockerCount}`);
  console.log(`Warnings: ${warningCount}`);
  console.log(`Pass checks: ${passCount}`);
  console.log(`Markdown report: ${markdownPath}`);
  console.log(`JSON report: ${jsonPath}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
