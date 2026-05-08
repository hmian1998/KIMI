import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const BACKUP_FORMAT_VERSION = 1;
const BACKUP_STRATEGY = 'json-snapshot-gzip';
const BACKUP_PREFIX = 'bmp-platform-backup';
const FULL_ERP_BACKUP_COVERAGE = {
  scope: 'FULL_ERP' as const,
  includes: [
    'All ERP shops including 3S showroom shop',
    'Users, roles, permissions, and access profiles',
    'Customers, suppliers, inventory, sales, purchases, services, warranty, transfers, HR, payroll, finance, approvals, reports, settings, and audit logs'
  ],
  excludes: [
    'External services outside this ERP database',
    'Operating-system files outside the configured ERP backup directory'
  ]
};

type DB = PrismaClient | Prisma.TransactionClient;

const backupActorSchema = z.object({
  userId: z.string().uuid().nullable(),
  username: z.string(),
  fullName: z.string().nullable()
});

const backupDatabaseSchema = z.object({
  host: z.string(),
  port: z.number().int().positive(),
  database: z.string(),
  schema: z.string()
});

const backupTableSchema = z.object({
  name: z.string(),
  columns: z.array(z.string()),
  rowCount: z.number().int().min(0),
  rows: z.array(z.record(z.string(), z.any()))
});

const backupCoverageSchema = z.object({
  scope: z.literal('FULL_ERP'),
  includes: z.array(z.string()),
  excludes: z.array(z.string())
});

const backupSafetySchema = z.object({
  compressed: z.boolean(),
  checksumAlgorithm: z.literal('sha256'),
  checksumVerified: z.boolean(),
  browserRestoreDisabled: z.boolean(),
  restoreMode: z.literal('cli-only')
});

const backupMirrorCopySchema = z.object({
  filePath: z.string(),
  metaPath: z.string(),
  copiedAt: z.string(),
  checksumSha256: z.string().length(64)
});

const backupSnapshotMetaSchema = z.object({
  id: z.string().uuid(),
  fileName: z.string(),
  filePath: z.string(),
  metaFileName: z.string(),
  metaPath: z.string(),
  createdAt: z.string(),
  note: z.string().nullable(),
  createdBy: backupActorSchema.nullable(),
  tableCount: z.number().int().min(0),
  rowCount: z.number().int().min(0),
  snapshotBytes: z.number().int().min(0),
  compressedBytes: z.number().int().min(0),
  checksumSha256: z.string().length(64).nullable().optional(),
  verifiedAt: z.string().nullable().optional(),
  mirrorCopies: z.array(backupMirrorCopySchema).optional(),
  mirrorError: z.string().nullable().optional(),
  coverage: backupCoverageSchema.optional(),
  safety: backupSafetySchema.optional(),
  database: backupDatabaseSchema,
  formatVersion: z.literal(BACKUP_FORMAT_VERSION),
  strategy: z.literal(BACKUP_STRATEGY)
});

const backupPayloadSchema = z.object({
  formatVersion: z.literal(BACKUP_FORMAT_VERSION),
  strategy: z.literal(BACKUP_STRATEGY),
  createdAt: z.string(),
  note: z.string().nullable(),
  createdBy: backupActorSchema.nullable(),
  database: backupDatabaseSchema,
  tables: z.array(backupTableSchema)
});

export type PlatformBackupSnapshotMeta = z.infer<typeof backupSnapshotMetaSchema>;
export type PlatformBackupPayload = z.infer<typeof backupPayloadSchema>;

interface PlatformBackupActor {
  userId?: string | null;
  username: string;
  fullName?: string | null;
}

interface CreatePlatformBackupOptions {
  actor?: PlatformBackupActor | null;
  note?: string | null;
}

interface RestorePlatformBackupOptions {
  filePath: string;
}

interface NativeToolStatus {
  available: boolean;
  path: string | null;
}

export interface PlatformBackupStatus {
  strategy: typeof BACKUP_STRATEGY;
  restoreMode: 'cli-only';
  coverage: z.infer<typeof backupCoverageSchema>;
  safety: {
    compressed: true;
    checksumAlgorithm: 'sha256';
    browserRestoreDisabled: true;
    restoreMode: 'cli-only';
  };
  policy: {
    autoBackupEnabled: boolean;
    dailyTime: string;
    retentionDays: number;
    minSnapshots: number;
    mirrorDirectory: string | null;
    mirrorEnabled: boolean;
  };
  backupDirectory: string;
  database: z.infer<typeof backupDatabaseSchema>;
  nativeTools: {
    pgDump: NativeToolStatus;
    pgRestore: NativeToolStatus;
    psql: NativeToolStatus;
  };
  latestSnapshot: PlatformBackupSnapshotMeta | null;
  snapshots: PlatformBackupSnapshotMeta[];
  totalSnapshots: number;
  createCommand: string;
  restoreCommandTemplate: string;
}

export interface PlatformBackupRetentionResult {
  retentionDays: number;
  minSnapshots: number;
  deletedSnapshots: number;
  deletedFiles: string[];
  retainedSnapshots: number;
}

function quoteIdentifier(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function commandPath(binary: string): string | null {
  const result = spawnSync('/bin/sh', ['-lc', `command -v ${binary}`], {
    encoding: 'utf8'
  });
  if (result.status !== 0) {
    return null;
  }
  const output = result.stdout.trim();
  return output.length > 0 ? output : null;
}

function sha256Hex(buffer: Buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function resolveConfiguredBackupDirectory() {
  const override = process.env.PLATFORM_BACKUP_DIR?.trim() || env.PLATFORM_BACKUP_DIR?.trim();
  return override && override.length > 0 ? override : resolve(process.cwd(), 'tmp/platform-backups');
}

function resolveConfiguredMirrorDirectory(primaryDirectory?: string) {
  const override = process.env.PLATFORM_BACKUP_MIRROR_DIR?.trim() || env.PLATFORM_BACKUP_MIRROR_DIR?.trim();
  if (!override) {
    return null;
  }

  const mirrorDirectory = resolve(override);
  if (primaryDirectory && mirrorDirectory === resolve(primaryDirectory)) {
    return null;
  }

  return mirrorDirectory;
}

function getPlatformBackupPolicy(backupDirectory?: string) {
  const mirrorDirectory = resolveConfiguredMirrorDirectory(backupDirectory);
  return {
    autoBackupEnabled: env.PLATFORM_BACKUP_AUTO_ENABLED,
    dailyTime: env.PLATFORM_BACKUP_DAILY_TIME,
    retentionDays: env.PLATFORM_BACKUP_RETENTION_DAYS,
    minSnapshots: env.PLATFORM_BACKUP_MIN_SNAPSHOTS,
    mirrorDirectory,
    mirrorEnabled: Boolean(mirrorDirectory)
  };
}

function buildDatabaseInfo() {
  const parsed = new URL(env.DATABASE_URL);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    database: parsed.pathname.replace(/^\//, ''),
    schema: parsed.searchParams.get('schema') || 'public'
  };
}

async function ensureBackupDirectory() {
  const backupDirectory = resolveConfiguredBackupDirectory();
  await mkdir(backupDirectory, { recursive: true });
  return backupDirectory;
}

async function listApplicationTables(db: DB, schema: string) {
  const rows = await db.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = ${schema}
      AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
    ORDER BY table_name ASC
  `;

  return rows.map((row) => row.table_name);
}

async function listTableColumns(db: DB, schema: string, tableName: string) {
  const rows = await db.$queryRaw<Array<{ column_name: string }>>`
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = ${schema}
      AND table_name = ${tableName}
    ORDER BY ordinal_position ASC
  `;

  return rows.map((row) => row.column_name);
}

async function queryTableRows(db: DB, schema: string, tableName: string) {
  return db.$queryRawUnsafe<Record<string, unknown>[]>(
    `SELECT * FROM ${quoteIdentifier(schema)}.${quoteIdentifier(tableName)} ORDER BY 1`
  );
}

function serializeBackupPayload(payload: PlatformBackupPayload) {
  return JSON.stringify(payload, (_key, value) => {
    if (typeof value === 'bigint') {
      return value.toString();
    }
    return value;
  });
}

async function readSnapshotMetaFiles(backupDirectory: string) {
  try {
    const entries = await readdir(backupDirectory, { withFileTypes: true });
    const metaFiles = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.meta.json'))
      .map((entry) => resolve(backupDirectory, entry.name));

    const snapshots: PlatformBackupSnapshotMeta[] = [];
    for (const metaPath of metaFiles) {
      try {
        const raw = await readFile(metaPath, 'utf8');
        const parsed = backupSnapshotMetaSchema.parse(JSON.parse(raw));
        snapshots.push(parsed);
      } catch {
        // Ignore malformed snapshot sidecars instead of failing the whole status view.
      }
    }

    return snapshots.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  } catch {
    return [];
  }
}

export async function listPlatformBackupSnapshots() {
  const backupDirectory = await ensureBackupDirectory();
  return readSnapshotMetaFiles(backupDirectory);
}

async function copySnapshotToMirror(snapshotMeta: PlatformBackupSnapshotMeta, checksumSha256: string) {
  const mirrorDirectory = resolveConfiguredMirrorDirectory(resolveConfiguredBackupDirectory());
  if (!mirrorDirectory) {
    return [];
  }

  await mkdir(mirrorDirectory, { recursive: true });
  const mirrorFilePath = resolve(mirrorDirectory, snapshotMeta.fileName);
  const mirrorMetaPath = resolve(mirrorDirectory, snapshotMeta.metaFileName);
  await copyFile(snapshotMeta.filePath, mirrorFilePath);

  const mirrorChecksum = sha256Hex(await readFile(mirrorFilePath));
  if (mirrorChecksum !== checksumSha256) {
    throw new Error('Mirror backup verification failed because the copied checksum does not match the primary backup.');
  }

  return [
    {
      filePath: mirrorFilePath,
      metaPath: mirrorMetaPath,
      copiedAt: new Date().toISOString(),
      checksumSha256: mirrorChecksum
    }
  ];
}

function resolveSnapshotFilePath(inputPath: string) {
  const backupDirectory = resolveConfiguredBackupDirectory();
  const absoluteInput = inputPath.startsWith('/') ? inputPath : resolve(backupDirectory, inputPath);

  if (absoluteInput.endsWith('.meta.json')) {
    return absoluteInput.slice(0, -'.meta.json'.length) + '.json.gz';
  }
  if (extname(absoluteInput) === '.gz') {
    return absoluteInput;
  }
  if (absoluteInput.endsWith('.json')) {
    return `${absoluteInput}.gz`;
  }
  return absoluteInput.endsWith('.json.gz') ? absoluteInput : `${absoluteInput}.json.gz`;
}

export function getNativeDatabaseToolStatus() {
  return {
    pgDump: {
      available: Boolean(commandPath('pg_dump')),
      path: commandPath('pg_dump')
    },
    pgRestore: {
      available: Boolean(commandPath('pg_restore')),
      path: commandPath('pg_restore')
    },
    psql: {
      available: Boolean(commandPath('psql')),
      path: commandPath('psql')
    }
  };
}

export async function getPlatformBackupStatus() : Promise<PlatformBackupStatus> {
  const backupDirectory = await ensureBackupDirectory();
  const database = buildDatabaseInfo();
  const snapshots = await readSnapshotMetaFiles(backupDirectory);
  const apiDirectory = resolve(process.cwd());
  const policy = getPlatformBackupPolicy(backupDirectory);

  return {
    strategy: BACKUP_STRATEGY,
    restoreMode: 'cli-only',
    coverage: FULL_ERP_BACKUP_COVERAGE,
    safety: {
      compressed: true,
      checksumAlgorithm: 'sha256',
      browserRestoreDisabled: true,
      restoreMode: 'cli-only'
    },
    policy,
    backupDirectory,
    database,
    nativeTools: getNativeDatabaseToolStatus(),
    latestSnapshot: snapshots[0] ?? null,
    snapshots: snapshots.slice(0, 20),
    totalSnapshots: snapshots.length,
    createCommand: `cd ${apiDirectory} && npm run backup:create`,
    restoreCommandTemplate: `cd ${apiDirectory} && BMP_RESTORE_CONFIRM=RESTORE npm run backup:restore -- "<snapshot-file>"`,
  };
}

export async function createPlatformBackupSnapshot(db: DB, options: CreatePlatformBackupOptions = {}) {
  const backupDirectory = await ensureBackupDirectory();
  const database = buildDatabaseInfo();
  const tables = await listApplicationTables(db, database.schema);
  const tableSnapshots: PlatformBackupPayload['tables'] = [];

  for (const tableName of tables) {
    const [columns, rows] = await Promise.all([
      listTableColumns(db, database.schema, tableName),
      queryTableRows(db, database.schema, tableName)
    ]);

    tableSnapshots.push({
      name: tableName,
      columns,
      rowCount: rows.length,
      rows
    });
  }

  const payload: PlatformBackupPayload = {
    formatVersion: BACKUP_FORMAT_VERSION,
    strategy: BACKUP_STRATEGY,
    createdAt: new Date().toISOString(),
    note: options.note?.trim() || null,
    createdBy: options.actor
      ? {
          userId: options.actor.userId ?? null,
          username: options.actor.username,
          fullName: options.actor.fullName ?? null
        }
      : null,
    database,
    tables: tableSnapshots
  };

  const fileId = randomUUID();
  const stamp = payload.createdAt.replace(/[:.]/g, '-');
  const fileStem = `${BACKUP_PREFIX}-${stamp}-${fileId}`;
  const filePath = resolve(backupDirectory, `${fileStem}.json.gz`);
  const metaPath = resolve(backupDirectory, `${fileStem}.meta.json`);

  const snapshotText = serializeBackupPayload(payload);
  const snapshotBuffer = Buffer.from(snapshotText, 'utf8');
  const compressedBuffer = await gzipAsync(snapshotBuffer);

  await writeFile(filePath, compressedBuffer);
  const persistedBuffer = await readFile(filePath);
  const checksumSha256 = sha256Hex(persistedBuffer);
  const verifiedPayload = backupPayloadSchema.parse(JSON.parse((await gunzipAsync(persistedBuffer)).toString('utf8')));
  const verifiedRowCount = verifiedPayload.tables.reduce((sum, table) => sum + table.rowCount, 0);
  if (verifiedPayload.tables.length !== payload.tables.length || verifiedRowCount !== payload.tables.reduce((sum, table) => sum + table.rowCount, 0)) {
    throw new Error('Backup verification failed after writing snapshot.');
  }

  const snapshotMeta: PlatformBackupSnapshotMeta = {
    id: fileId,
    fileName: basename(filePath),
    filePath,
    metaFileName: basename(metaPath),
    metaPath,
    createdAt: payload.createdAt,
    note: payload.note,
    createdBy: payload.createdBy,
    tableCount: payload.tables.length,
    rowCount: payload.tables.reduce((sum, table) => sum + table.rowCount, 0),
    snapshotBytes: snapshotBuffer.byteLength,
    compressedBytes: persistedBuffer.byteLength,
    checksumSha256,
    verifiedAt: new Date().toISOString(),
    mirrorCopies: [],
    mirrorError: null,
    coverage: FULL_ERP_BACKUP_COVERAGE,
    safety: {
      compressed: true,
      checksumAlgorithm: 'sha256',
      checksumVerified: true,
      browserRestoreDisabled: true,
      restoreMode: 'cli-only'
    },
    database,
    formatVersion: payload.formatVersion,
    strategy: payload.strategy
  };

  try {
    snapshotMeta.mirrorCopies = await copySnapshotToMirror(snapshotMeta, checksumSha256);
  } catch (error) {
    snapshotMeta.mirrorError = error instanceof Error ? error.message : String(error);
  }

  await writeFile(metaPath, `${JSON.stringify(snapshotMeta, null, 2)}\n`, 'utf8');
  for (const mirrorCopy of snapshotMeta.mirrorCopies ?? []) {
    await writeFile(mirrorCopy.metaPath, `${JSON.stringify(snapshotMeta, null, 2)}\n`, 'utf8');
  }

  await cleanupPlatformBackupSnapshots().catch((error) => {
    console.error('[platform-backup] retention cleanup failed', error);
  });

  return snapshotMeta;
}

export async function cleanupPlatformBackupSnapshots(options?: {
  retentionDays?: number;
  minSnapshots?: number;
}): Promise<PlatformBackupRetentionResult> {
  const backupDirectory = await ensureBackupDirectory();
  const retentionDays = options?.retentionDays ?? env.PLATFORM_BACKUP_RETENTION_DAYS;
  const minSnapshots = options?.minSnapshots ?? env.PLATFORM_BACKUP_MIN_SNAPSHOTS;
  const snapshots = await readSnapshotMetaFiles(backupDirectory);
  const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const deleteTargets = snapshots.filter((snapshot, index) => {
    const createdAtMs = new Date(snapshot.createdAt).getTime();
    return index >= minSnapshots && Number.isFinite(createdAtMs) && createdAtMs < cutoffMs;
  });
  const deletedFiles: string[] = [];

  for (const snapshot of deleteTargets) {
    const files = [
      snapshot.filePath,
      snapshot.metaPath,
      ...(snapshot.mirrorCopies ?? []).flatMap((copy) => [copy.filePath, copy.metaPath])
    ];

    for (const filePath of files) {
      await rm(filePath, { force: true });
      deletedFiles.push(filePath);
    }
  }

  return {
    retentionDays,
    minSnapshots,
    deletedSnapshots: deleteTargets.length,
    deletedFiles,
    retainedSnapshots: Math.max(0, snapshots.length - deleteTargets.length)
  };
}

export async function loadPlatformBackupSnapshot(inputPath: string) {
  const resolvedPath = resolveSnapshotFilePath(inputPath);
  const raw = await readFile(resolvedPath);
  const inflated = await gunzipAsync(raw);
  const payload = backupPayloadSchema.parse(JSON.parse(inflated.toString('utf8')));
  return {
    filePath: resolvedPath,
    payload
  };
}

export async function restorePlatformBackupSnapshot(prisma: PrismaClient, options: RestorePlatformBackupOptions) {
  const { filePath, payload } = await loadPlatformBackupSnapshot(options.filePath);
  const database = buildDatabaseInfo();
  const liveTables = await listApplicationTables(prisma, database.schema);
  const missingTables = payload.tables
    .map((table) => table.name)
    .filter((tableName) => !liveTables.includes(tableName));

  if (missingTables.length > 0) {
    throw new Error(`Backup cannot be restored because these tables are missing in the current schema: ${missingTables.join(', ')}`);
  }

  const truncateTargets = liveTables
    .map((tableName) => `${quoteIdentifier(database.schema)}.${quoteIdentifier(tableName)}`)
    .join(', ');

  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      await tx.$executeRawUnsafe(`TRUNCATE TABLE ${truncateTargets} CASCADE`);

      for (const table of payload.tables) {
        if (table.rows.length === 0) {
          continue;
        }

        await tx.$executeRawUnsafe(
          `INSERT INTO ${quoteIdentifier(database.schema)}.${quoteIdentifier(table.name)}
           SELECT *
           FROM json_populate_recordset(NULL::${quoteIdentifier(database.schema)}.${quoteIdentifier(table.name)}, $1::json)`,
          JSON.stringify(table.rows)
        );
      }
    },
    {
      maxWait: 60_000,
      timeout: 600_000
    }
  );

  await prisma.auditLog.create({
    data: {
      action: 'PLATFORM_BACKUP_RESTORED',
      entity: 'PlatformBackupSnapshot',
      entityId: payload.createdAt,
      details: {
        fileName: basename(filePath),
        restoredAt: new Date().toISOString(),
        backupCreatedAt: payload.createdAt,
        backupNote: payload.note,
        rowCount: payload.tables.reduce((sum, table) => sum + table.rowCount, 0),
        tableCount: payload.tables.length
      }
    }
  });

  return {
    filePath,
    createdAt: payload.createdAt,
    rowCount: payload.tables.reduce((sum, table) => sum + table.rowCount, 0),
    tableCount: payload.tables.length
  };
}

export async function statSnapshotFile(filePath: string) {
  const snapshotStat = await stat(filePath);
  return {
    sizeBytes: snapshotStat.size
  };
}
