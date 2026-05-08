// @ts-nocheck
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scryptSync,
} from "crypto";
import { spawn } from "child_process";
import { prisma } from "./prisma.js";

const SYSTEM_BACKUP_KEY = "primary";
const BACKUP_CHECK_INTERVAL_MS = 60 * 1000;
const DEFAULT_BACKUP_TIME = "23:00";
const DEFAULT_RETENTION_COUNT = 3;
const LOCAL_UPLOAD_ROOT = path.resolve(process.cwd(), "storage", "uploads");
const LOCAL_BACKUP_ROOT = path.resolve(process.cwd(), "storage", "backups");
const BACKUP_STAGING_ROOT = path.join(LOCAL_BACKUP_ROOT, "_staging");
const RESTORE_SAFETY_ROOT = path.join(LOCAL_BACKUP_ROOT, "_restore-safety");
const LOCAL_ASSETS_ROOT = path.resolve(process.cwd(), "assets");
const LOCAL_ENV_FILE = path.resolve(process.cwd(), ".env");
const BACKUP_CONFIG_KEY_PATH = path.join(LOCAL_BACKUP_ROOT, ".backup-config.key");
const ENCRYPTED_BACKUP_MAGIC = Buffer.from("GHBK1");
const POSTGRES_TOOL_ENV_MAP: Record<string, string> = {
  pg_dump: "PG_DUMP_PATH",
  pg_restore: "PG_RESTORE_PATH",
  psql: "PSQL_PATH",
};

let backupWorkerTimer: NodeJS.Timeout | null = null;
let activeBackupPromise: Promise<any> | null = null;
let activeRestorePromise: Promise<any> | null = null;
const resolvedPostgresExecutables = new Map<string, string>();

function fileExists(targetPath: string) {
  return fs
    .access(targetPath)
    .then(() => true)
    .catch(() => false);
}

function fileExistsSync(targetPath: string) {
  try {
    return fsSync.statSync(targetPath).isFile();
  } catch {
    return false;
  }
}

function directoryExistsSync(targetPath: string) {
  try {
    return fsSync.statSync(targetPath).isDirectory();
  } catch {
    return false;
  }
}

function normalizeTimeOfDay(value: unknown) {
  const raw = String(value ?? "").trim();
  const matched = raw.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!matched) return DEFAULT_BACKUP_TIME;
  return `${matched[1]}:${matched[2]}`;
}

function clampRetentionCount(value: unknown) {
  const parsed = Math.floor(Number(value ?? DEFAULT_RETENTION_COUNT));
  if (!Number.isFinite(parsed)) return DEFAULT_RETENTION_COUNT;
  return Math.max(1, Math.min(3, parsed));
}

function clampWeekday(value: unknown) {
  const parsed = Math.floor(Number(value ?? 0));
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.min(6, parsed));
}

function parseTimeParts(value: string) {
  const normalized = normalizeTimeOfDay(value);
  const [hours, minutes] = normalized.split(":").map((part) => Number(part));
  return { hours, minutes, normalized };
}

function normalizeOptionalPath(value: unknown) {
  const raw = String(value ?? "").trim();
  return raw ? path.resolve(raw) : null;
}

function resolveConfigStoragePath(config: any) {
  return normalizeOptionalPath(config?.storagePath) ?? LOCAL_BACKUP_ROOT;
}

function resolveMirrorStoragePath(config: any) {
  return normalizeOptionalPath(config?.mirrorPath);
}

function buildNextRunAt(from: Date, config: any) {
  if (!config?.enabled) return null;
  const { hours, minutes } = parseTimeParts(config.timeOfDay);
  const candidate = new Date(from);
  candidate.setSeconds(0, 0);
  candidate.setHours(hours, minutes, 0, 0);
  const frequency = String(config.frequency ?? "DAILY").toUpperCase();
  if (frequency === "WEEKLY") {
    const targetDay = clampWeekday(config.dayOfWeek);
    const dayDiff = targetDay - candidate.getDay();
    if (dayDiff < 0 || (dayDiff === 0 && candidate <= from)) {
      candidate.setDate(candidate.getDate() + dayDiff + 7);
    } else {
      candidate.setDate(candidate.getDate() + dayDiff);
    }
    return candidate;
  }
  if (candidate <= from) candidate.setDate(candidate.getDate() + 1);
  return candidate;
}

function computePostRunNextRun(config: any, triggerSource: string, now: Date) {
  if (!config?.enabled) return null;
  if (String(triggerSource).toUpperCase() === "MANUAL" && config.nextRunAt) {
    const currentScheduled = new Date(config.nextRunAt);
    if (currentScheduled > now) return currentScheduled;
  }
  return buildNextRunAt(now, config);
}

function serializeBackupConfig(config: any) {
  return {
    id: config.id,
    key: config.key,
    enabled: Boolean(config.enabled),
    frequency: String(config.frequency ?? "DAILY"),
    dayOfWeek: config.dayOfWeek == null ? null : Number(config.dayOfWeek),
    timeOfDay: normalizeTimeOfDay(config.timeOfDay),
    includeUploads: Boolean(config.includeUploads),
    retentionCount: clampRetentionCount(config.retentionCount),
    storagePath: resolveConfigStoragePath(config),
    mirrorEnabled: Boolean(config.mirrorEnabled),
    mirrorPath: resolveMirrorStoragePath(config),
    encryptionEnabled: Boolean(config.encryptionEnabled),
    hasEncryptionPassword: Boolean(String(config.encryptionSecretEnc ?? "").trim()),
    nextRunAt: config.nextRunAt,
    lastRunAt: config.lastRunAt,
    lastSuccessAt: config.lastSuccessAt,
    lastState: String(config.lastState ?? "IDLE"),
    lastError: config.lastError ? String(config.lastError) : null,
    usesLocalUploads: !process.env.S3_BUCKET,
  };
}

function serializeBackupArchive(archive: any) {
  return {
    id: archive.id,
    fileName: archive.fileName,
    fileSizeBytes: Number(archive.fileSizeBytes ?? 0),
    checksumSha256: archive.checksumSha256 ?? null,
    includesUploads: Boolean(archive.includesUploads),
    encrypted: Boolean(archive.encrypted),
    triggerSource: String(archive.triggerSource ?? "MANUAL"),
    createdById: archive.createdById ?? null,
    state: String(archive.state ?? "SUCCESS"),
    startedAt: archive.startedAt,
    completedAt: archive.completedAt,
    createdAt: archive.createdAt,
    mirrorStored: Boolean(String(archive.mirrorFilePath ?? "").trim()),
  };
}

function inferArchiveTimestamp(fileName: string, fallbackDate: Date) {
  const matched = String(fileName ?? "").match(/backup-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/i);
  if (!matched) return fallbackDate;
  const [, year, month, day, hour, minute, second] = matched;
  const parsed = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    0,
  );
  return Number.isNaN(parsed.getTime()) ? fallbackDate : parsed;
}

async function reconcileBackupConfigRuntimeState(config: any) {
  if (!config) return config;
  const currentState = String(config.lastState ?? "IDLE").toUpperCase();
  if (currentState !== "RUNNING" || activeBackupPromise || activeRestorePromise) {
    return config;
  }
  const fallbackState = config.enabled
    ? (config.lastSuccessAt ? "SUCCESS" : "IDLE")
    : "DISABLED";
  const updated = await prisma.systemBackupConfig.update({
    where: { id: config.id },
    data: {
      lastState: fallbackState,
      lastError: null,
      nextRunAt: config.enabled ? buildNextRunAt(new Date(), config) : null,
    },
  });
  return updated;
}

async function reconcileBackupConfigFromArchives(config: any) {
  if (!config) return config;
  const latestArchive = await prisma.systemBackupArchive.findFirst({
    where: { state: "SUCCESS" },
    orderBy: [{ createdAt: "desc" }],
  });
  if (!latestArchive) return config;
  const nextLastRunAt =
    latestArchive.startedAt && (!config.lastRunAt || latestArchive.startedAt > config.lastRunAt)
      ? latestArchive.startedAt
      : config.lastRunAt;
  const nextLastSuccessAt =
    latestArchive.completedAt && (!config.lastSuccessAt || latestArchive.completedAt > config.lastSuccessAt)
      ? latestArchive.completedAt
      : config.lastSuccessAt;
  const nextState = config.enabled
    ? (nextLastSuccessAt ? "SUCCESS" : "IDLE")
    : "DISABLED";
  if (
    nextLastRunAt?.getTime?.() === config.lastRunAt?.getTime?.() &&
    nextLastSuccessAt?.getTime?.() === config.lastSuccessAt?.getTime?.() &&
    String(config.lastState ?? "").toUpperCase() === nextState
  ) {
    return config;
  }
  return prisma.systemBackupConfig.update({
    where: { id: config.id },
    data: {
      lastRunAt: nextLastRunAt,
      lastSuccessAt: nextLastSuccessAt,
      lastState: nextState,
      lastError: null,
    },
  });
}

async function reconcileBackupArchivesFromDisk(config: any) {
  const storagePath = resolveConfigStoragePath(config);
  await fs.mkdir(storagePath, { recursive: true });
  const entries = await fs.readdir(storagePath, { withFileTypes: true }).catch(() => []);
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .filter((name) => /\.(zip|ghbak)$/i.test(name));
  const rows = await prisma.systemBackupArchive.findMany({
    orderBy: [{ createdAt: "desc" }],
  });
  const rowByFilePath = new Map(rows.map((row) => [path.resolve(String(row.filePath ?? "")), row]));
  const rowByFileName = new Map(rows.map((row) => [String(row.fileName ?? ""), row]));

  for (const row of rows) {
    const rowFilePath = path.resolve(String(row.filePath ?? ""));
    if (await fileExists(rowFilePath)) continue;
    await prisma.systemBackupArchive.delete({ where: { id: row.id } }).catch(() => null);
  }

  for (const fileName of files) {
    const filePath = path.join(storagePath, fileName);
    const resolvedFilePath = path.resolve(filePath);
    const existing = rowByFilePath.get(resolvedFilePath) ?? rowByFileName.get(fileName) ?? null;
    const stat = await fs.stat(filePath);
    const inferredCreatedAt = inferArchiveTimestamp(fileName, stat.birthtime ?? stat.mtime ?? new Date());
    const mirrorCandidate = config?.mirrorEnabled && config?.mirrorPath
      ? path.join(String(config.mirrorPath), fileName)
      : null;
    const mirrorFilePath = existing?.mirrorFilePath && await fileExists(String(existing.mirrorFilePath))
      ? String(existing.mirrorFilePath)
      : (mirrorCandidate && await fileExists(mirrorCandidate) ? mirrorCandidate : null);
    const nextData = {
      configId: existing?.configId ?? config?.id ?? null,
      fileName,
      filePath: resolvedFilePath,
      mirrorFilePath,
      fileSizeBytes: Number(stat.size),
      checksumSha256: existing?.checksumSha256 ?? await buildSha256(filePath),
      includesUploads: existing?.includesUploads ?? true,
      encrypted: fileName.toLowerCase().endsWith(".ghbak"),
      triggerSource: existing?.triggerSource ?? "RECOVERED",
      createdById: existing?.createdById ?? null,
      state: "SUCCESS" as const,
      startedAt: existing?.startedAt ?? inferredCreatedAt,
      completedAt: existing?.completedAt ?? inferredCreatedAt,
      createdAt: existing?.createdAt ?? inferredCreatedAt,
    };
    if (existing) {
      await prisma.systemBackupArchive.update({
        where: { id: existing.id },
        data: nextData,
      });
      continue;
    }
    await prisma.systemBackupArchive.create({
      data: nextData,
    });
  }
}

async function ensureConfigMasterKey() {
  await fs.mkdir(LOCAL_BACKUP_ROOT, { recursive: true });
  if (await fileExists(BACKUP_CONFIG_KEY_PATH)) {
    return fs.readFile(BACKUP_CONFIG_KEY_PATH);
  }
  const key = randomBytes(32);
  await fs.writeFile(BACKUP_CONFIG_KEY_PATH, key);
  return key;
}

async function encryptConfigSecret(secret: string) {
  const masterKey = await ensureConfigMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(secret, "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    data: encrypted.toString("base64"),
  });
}

async function decryptConfigSecret(payload: string | null | undefined) {
  const encoded = String(payload ?? "").trim();
  if (!encoded) return "";
  const parsed = JSON.parse(encoded);
  const masterKey = await ensureConfigMasterKey();
  const decipher = createDecipheriv(
    "aes-256-gcm",
    masterKey,
    Buffer.from(String(parsed.iv ?? ""), "base64"),
  );
  decipher.setAuthTag(Buffer.from(String(parsed.tag ?? ""), "base64"));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(String(parsed.data ?? ""), "base64")),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

function buildBackupEncryptionPackage(inputBuffer: Buffer, password: string, originalName: string) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(password, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(inputBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  const meta = Buffer.from(
    JSON.stringify({
      v: 1,
      originalName,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
    }),
    "utf8",
  );
  const metaLength = Buffer.alloc(4);
  metaLength.writeUInt32BE(meta.length, 0);
  return Buffer.concat([ENCRYPTED_BACKUP_MAGIC, metaLength, meta, encrypted]);
}

function parseBackupEncryptionPackage(buffer: Buffer) {
  const magic = buffer.subarray(0, ENCRYPTED_BACKUP_MAGIC.length);
  if (!magic.equals(ENCRYPTED_BACKUP_MAGIC)) {
    throw new Error("Backup package format is invalid");
  }
  const metaLength = buffer.readUInt32BE(ENCRYPTED_BACKUP_MAGIC.length);
  const metaStart = ENCRYPTED_BACKUP_MAGIC.length + 4;
  const metaEnd = metaStart + metaLength;
  const meta = JSON.parse(buffer.subarray(metaStart, metaEnd).toString("utf8"));
  const encryptedData = buffer.subarray(metaEnd);
  return { meta, encryptedData };
}

function decryptBackupEncryptionPackage(buffer: Buffer, password: string) {
  const { meta, encryptedData } = parseBackupEncryptionPackage(buffer);
  const key = scryptSync(password, Buffer.from(String(meta.salt ?? ""), "base64"), 32);
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(String(meta.iv ?? ""), "base64"),
  );
  decipher.setAuthTag(Buffer.from(String(meta.tag ?? ""), "base64"));
  const decrypted = Buffer.concat([decipher.update(encryptedData), decipher.final()]);
  return {
    buffer: decrypted,
    originalName: String(meta.originalName ?? "backup.zip"),
  };
}

export async function ensureSystemBackupConfig() {
  await fs.mkdir(LOCAL_BACKUP_ROOT, { recursive: true });
  await fs.mkdir(BACKUP_STAGING_ROOT, { recursive: true });
  await fs.mkdir(RESTORE_SAFETY_ROOT, { recursive: true });
  const record = await prisma.systemBackupConfig.upsert({
    where: { key: SYSTEM_BACKUP_KEY },
    update: {},
    create: {
      key: SYSTEM_BACKUP_KEY,
      enabled: false,
      frequency: "DAILY",
      dayOfWeek: 0,
      timeOfDay: DEFAULT_BACKUP_TIME,
      includeUploads: true,
      retentionCount: DEFAULT_RETENTION_COUNT,
      storagePath: LOCAL_BACKUP_ROOT,
      mirrorEnabled: false,
      mirrorPath: null,
      encryptionEnabled: false,
      encryptionSecretEnc: null,
      nextRunAt: null,
      lastState: "DISABLED",
    },
  });
  return record;
}

export async function listSystemBackupArchives() {
  const config = await ensureSystemBackupConfig();
  await reconcileBackupArchivesFromDisk(config);
  const rows = await prisma.systemBackupArchive.findMany({
    orderBy: [{ createdAt: "desc" }],
    take: 3,
  });
  return rows.map(serializeBackupArchive);
}

export async function getSystemBackupOverview() {
  const baseConfig = await ensureSystemBackupConfig();
  const healedRuntimeConfig = await reconcileBackupConfigRuntimeState(baseConfig);
  await reconcileBackupArchivesFromDisk(healedRuntimeConfig);
  const config = await reconcileBackupConfigFromArchives(healedRuntimeConfig);
  return {
    config: serializeBackupConfig(config),
    archives: await listSystemBackupArchives(),
    running: Boolean(activeBackupPromise),
    restoring: Boolean(activeRestorePromise),
  };
}

export async function saveSystemBackupConfig(input: any) {
  const current = await ensureSystemBackupConfig();
  const enabled = Boolean(input?.enabled);
  const frequency = String(input?.frequency ?? current.frequency ?? "DAILY").toUpperCase() === "WEEKLY" ? "WEEKLY" : "DAILY";
  const timeOfDay = normalizeTimeOfDay(input?.timeOfDay ?? current.timeOfDay);
  const includeUploads = Boolean(input?.includeUploads ?? current.includeUploads);
  const retentionCount = clampRetentionCount(input?.retentionCount ?? current.retentionCount);
  const dayOfWeek = frequency === "WEEKLY" ? clampWeekday(input?.dayOfWeek ?? current.dayOfWeek) : null;
  const storagePath = resolveConfigStoragePath(current);
  const mirrorEnabled = Boolean(input?.mirrorEnabled);
  const mirrorPath = mirrorEnabled ? normalizeOptionalPath(input?.mirrorPath) : null;
  const encryptionEnabled = Boolean(input?.encryptionEnabled);
  const newEncryptionPassword = String(input?.encryptionPassword ?? "").trim();
  if (encryptionEnabled && !newEncryptionPassword && !String(current.encryptionSecretEnc ?? "").trim()) {
    throw new Error("Backup password is required when encryption is enabled");
  }
  const encryptionSecretEnc = encryptionEnabled
    ? (newEncryptionPassword ? await encryptConfigSecret(newEncryptionPassword) : current.encryptionSecretEnc)
    : null;
  const nextRunAt = enabled ? buildNextRunAt(new Date(), { enabled, frequency, dayOfWeek, timeOfDay }) : null;
  const lastState = enabled ? (String(current.lastState ?? "IDLE").toUpperCase() === "DISABLED" ? "IDLE" : current.lastState) : "DISABLED";
  if (mirrorEnabled && !mirrorPath) {
    throw new Error("Mirror path is required when mirror copy is enabled");
  }
  const updated = await prisma.systemBackupConfig.update({
    where: { id: current.id },
    data: {
      enabled,
      frequency,
      dayOfWeek,
      timeOfDay,
      includeUploads,
      retentionCount,
      storagePath,
      mirrorEnabled,
      mirrorPath,
      encryptionEnabled,
      encryptionSecretEnc,
      nextRunAt,
      lastState,
      lastError: enabled ? current.lastError : null,
    },
  });
  return serializeBackupConfig(updated);
}

function formatBackupStamp(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

function escapePowerShellLiteral(value: string) {
  return String(value ?? "").replace(/'/g, "''");
}

function safeBackupUploadFileName(input: string) {
  const baseName = path.basename(String(input ?? "").replace(/\0/g, ""));
  const ext = path.extname(baseName).toLowerCase();
  const cleanedBase = path
    .basename(baseName, ext)
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 120);
  return `${cleanedBase || "backup"}${ext || ".zip"}`;
}

function isAllowedBackupPackageName(fileName: string) {
  return /\.(zip|ghbak)$/i.test(String(fileName ?? ""));
}

function parseDatabaseConnection() {
  const raw = String(process.env.DATABASE_URL ?? "").trim();
  if (!raw) throw new Error("DATABASE_URL is missing");
  const parsed = new URL(raw);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const schema = decodeURIComponent(parsed.searchParams.get("schema") || "public");
  return {
    host: parsed.hostname,
    port: parsed.port || "5432",
    user: decodeURIComponent(parsed.username || ""),
    password: decodeURIComponent(parsed.password || ""),
    database,
    schema,
  };
}

function runProcess(command: string, args: string[], options: any = {}) {
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...options,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk ?? "");
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk ?? "");
    });
    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      if (code === 0) return resolve({ stdout, stderr });
      reject(new Error(stderr.trim() || stdout.trim() || `${command} exited with code ${code}`));
    });
  });
}

async function resolvePostgresExecutable(toolName: string) {
  if (resolvedPostgresExecutables.has(toolName)) {
    return resolvedPostgresExecutables.get(toolName)!;
  }
  const fileName = process.platform === "win32" ? `${toolName}.exe` : toolName;
  const envName = POSTGRES_TOOL_ENV_MAP[toolName] ?? "";
  const configured = String(process.env[envName] ?? "").trim();
  const configuredCandidates = [
    configured,
    configured && directoryExistsSync(configured) ? path.join(configured, fileName) : "",
    process.env.POSTGRES_BIN_DIR ? path.join(String(process.env.POSTGRES_BIN_DIR), fileName) : "",
  ].filter(Boolean);
  for (const candidate of configuredCandidates) {
    if (fileExistsSync(candidate)) {
      resolvedPostgresExecutables.set(toolName, candidate);
      return candidate;
    }
  }

  try {
    const lookup = process.platform === "win32"
      ? await runProcess("where.exe", [fileName])
      : await runProcess("which", [toolName]);
    const firstHit = lookup.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (firstHit && fileExistsSync(firstHit)) {
      resolvedPostgresExecutables.set(toolName, firstHit);
      return firstHit;
    }
  } catch {
    // continue
  }

  const projectRoot = path.resolve(process.cwd(), "../../..");
  const directCandidates = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/snap/bin",
    "/Applications/Postgres.app/Contents/Versions/latest/bin",
    "/opt/homebrew/opt/postgresql/bin",
    "/usr/local/opt/postgresql/bin",
    ...[18, 17, 16, 15, 14, 13, 12].flatMap((version) => [
      `/opt/homebrew/opt/postgresql@${version}/bin`,
      `/usr/local/opt/postgresql@${version}/bin`,
    ]),
    path.join(projectRoot, ".embedded-postgres-runtime", "bin"),
    path.join(projectRoot, ".embedded-postgres", "bin"),
    path.join(projectRoot, "postgres", "bin"),
    path.join(process.cwd(), "postgres", "bin"),
  ].map((root) => path.join(root, fileName));

  for (const candidate of directCandidates) {
    if (fileExistsSync(candidate)) {
      resolvedPostgresExecutables.set(toolName, candidate);
      return candidate;
    }
  }

  const versionedRoots = [
    "/Applications/Postgres.app/Contents/Versions",
    "/Library/PostgreSQL",
    "/usr/lib/postgresql",
    "C:\\Program Files\\PostgreSQL",
    "C:\\Program Files (x86)\\PostgreSQL",
  ];
  for (const root of versionedRoots) {
    if (!directoryExistsSync(root)) continue;
    const versions = await fs.readdir(root).catch(() => []);
    const sorted = versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of sorted) {
      const candidate = path.join(root, version, "bin", fileName);
      if (fileExistsSync(candidate)) {
        resolvedPostgresExecutables.set(toolName, candidate);
        return candidate;
      }
    }
  }

  const envHint = envName ? ` or set ${envName}` : "";
  const installHint = process.platform === "darwin"
    ? "Install PostgreSQL client tools with Homebrew, for example: brew install postgresql@16, then restart the server"
    : "Install PostgreSQL client tools on the server";
  throw new Error(`${toolName} was not found. ${installHint}${envHint}.`);
}

async function createDatabaseDump(targetPath: string) {
  const executable = await resolvePostgresExecutable("pg_dump");
  const db = parseDatabaseConnection();
  await runProcess(
    executable,
    ["-h", db.host, "-p", db.port, "-U", db.user, "-d", db.database, "--schema", db.schema, "-F", "c", "-f", targetPath],
    {
      env: {
        ...process.env,
        PGPASSWORD: db.password,
      },
    },
  );
}

async function restoreDatabaseDump(sourcePath: string) {
  const db = parseDatabaseConnection();
  const psql = await resolvePostgresExecutable("psql");
  const pgRestore = await resolvePostgresExecutable("pg_restore");
  const maintenanceDb = db.database.toLowerCase() === "postgres" ? "template1" : "postgres";
  await prisma.$disconnect().catch(() => null);
  const terminateSql = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db.database.replace(/'/g, "''")}' AND pid <> pg_backend_pid();`;
  await runProcess(
    psql,
    ["-h", db.host, "-p", db.port, "-U", db.user, "-d", maintenanceDb, "-c", terminateSql],
    { env: { ...process.env, PGPASSWORD: db.password } },
  );
  await runProcess(
    pgRestore,
    ["-h", db.host, "-p", db.port, "-U", db.user, "-d", db.database, "--clean", "--if-exists", "--no-owner", "--no-privileges", sourcePath],
    { env: { ...process.env, PGPASSWORD: db.password } },
  );
}

async function copyDirectoryIfExists(sourcePath: string, destinationPath: string) {
  if (!(await fileExists(sourcePath))) return false;
  await fs.mkdir(path.dirname(destinationPath), { recursive: true });
  await fs.cp(sourcePath, destinationPath, { recursive: true });
  return true;
}

async function replaceDirectoryIfExists(sourcePath: string, destinationPath: string) {
  if (!(await fileExists(sourcePath))) return false;
  await removePath(destinationPath);
  await fs.mkdir(path.dirname(destinationPath), { recursive: true });
  await fs.cp(sourcePath, destinationPath, { recursive: true });
  return true;
}

async function copyFileIfExists(sourcePath: string, destinationPath: string) {
  if (!(await fileExists(sourcePath))) return false;
  await fs.mkdir(path.dirname(destinationPath), { recursive: true });
  await fs.copyFile(sourcePath, destinationPath);
  return true;
}

async function zipDirectory(sourcePath: string, destinationZipPath: string) {
  if (process.platform !== "win32") {
    await removePath(destinationZipPath);
    await runProcess("zip", ["-qr", destinationZipPath, "."], { cwd: sourcePath });
    return;
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$src = '${escapePowerShellLiteral(sourcePath)}'`,
    `$dest = '${escapePowerShellLiteral(destinationZipPath)}'`,
    "if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Force }",
    "Compress-Archive -Path (Join-Path $src '*') -DestinationPath $dest -Force",
  ].join("; ");
  await runProcess("powershell.exe", ["-NoProfile", "-Command", script]);
}

async function expandZipArchive(sourceZipPath: string, destinationDir: string) {
  await removePath(destinationDir);
  await fs.mkdir(destinationDir, { recursive: true });
  if (process.platform !== "win32") {
    await runProcess("unzip", ["-q", sourceZipPath, "-d", destinationDir]);
    return;
  }
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$src = '${escapePowerShellLiteral(sourceZipPath)}'`,
    `$dest = '${escapePowerShellLiteral(destinationDir)}'`,
    "if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }",
    "New-Item -ItemType Directory -Path $dest -Force | Out-Null",
    "Expand-Archive -LiteralPath $src -DestinationPath $dest -Force",
  ].join("; ");
  await runProcess("powershell.exe", ["-NoProfile", "-Command", script]);
}

async function buildSha256(filePath: string) {
  const buffer = await fs.readFile(filePath);
  return createHash("sha256").update(buffer).digest("hex");
}

async function removePath(targetPath: string) {
  await fs.rm(targetPath, { recursive: true, force: true }).catch(() => {});
}

async function trimBackupRetention(limit: number) {
  const rows = await prisma.systemBackupArchive.findMany({
    where: { state: "SUCCESS" },
    orderBy: [{ createdAt: "desc" }],
  });
  const stale = rows.slice(limit);
  for (const row of stale) {
    await removePath(String(row.filePath ?? ""));
    if (row.mirrorFilePath) {
      await removePath(String(row.mirrorFilePath));
    }
    await prisma.systemBackupArchive.delete({ where: { id: row.id } }).catch(() => null);
  }
}

export async function getSystemBackupArchiveById(id: string) {
  const config = await ensureSystemBackupConfig();
  await reconcileBackupArchivesFromDisk(config);
  return prisma.systemBackupArchive.findUnique({ where: { id } });
}

async function inspectImportedPlainBackupZip(filePath: string) {
  const inspectedAt = new Date();
  const inspectRoot = path.join(BACKUP_STAGING_ROOT, `inspect-${formatBackupStamp(inspectedAt)}-${randomUUID()}`);
  try {
    try {
      await expandZipArchive(filePath, inspectRoot);
    } catch {
      throw new Error("Backup package could not be opened. Upload only a valid ERP backup .zip package.");
    }
    const manifestPath = path.join(inspectRoot, "manifest.json");
    const dumpPath = path.join(inspectRoot, "database.dump");
    if (!(await fileExists(manifestPath))) {
      throw new Error("Backup manifest is missing. Upload only packages generated by this ERP backup system.");
    }
    if (!(await fileExists(dumpPath))) {
      throw new Error("Database dump is missing from the backup package.");
    }
    const manifest = await fs
      .readFile(manifestPath, "utf-8")
      .then((text) => JSON.parse(text))
      .catch(() => null);
    const application = String(manifest?.application ?? "").trim().toLowerCase();
    if (application && !application.includes("showroom") && !application.includes("erp")) {
      throw new Error("Backup package is not marked for this ERP/showroom system.");
    }
    return {
      includesUploads: await fileExists(path.join(inspectRoot, "uploads")),
    };
  } finally {
    await removePath(inspectRoot);
  }
}

export async function importSystemBackupArchiveFromFile(input: {
  sourcePath: string;
  fileName: string;
  createdById?: string | null;
}) {
  if (activeBackupPromise) {
    throw new Error("A backup is currently running. Please wait for it to finish.");
  }
  if (activeRestorePromise) {
    throw new Error("A restore is currently running. Please wait for it to finish.");
  }

  const config = await ensureSystemBackupConfig();
  const originalName = safeBackupUploadFileName(input.fileName);
  if (!isAllowedBackupPackageName(originalName)) {
    throw new Error("Upload a compatible ERP backup package only (.zip or .ghbak).");
  }
  if (!(await fileExists(input.sourcePath))) {
    throw new Error("Uploaded backup file was not received by the server.");
  }

  const importedAt = new Date();
  const storagePath = resolveConfigStoragePath(config);
  const extension = path.extname(originalName).toLowerCase();
  const baseName = path.basename(originalName, extension);
  const finalFileName = `uploaded-${formatBackupStamp(importedAt)}-${randomUUID().slice(0, 8)}-${baseName}${extension}`;
  const finalFilePath = path.join(storagePath, finalFileName);
  await fs.mkdir(storagePath, { recursive: true });
  await fs.copyFile(input.sourcePath, finalFilePath);

  let includesUploads = true;
  const encrypted = extension === ".ghbak";
  try {
    if (encrypted) {
      const header = await fs.readFile(finalFilePath, { flag: "r" });
      if (!header.subarray(0, ENCRYPTED_BACKUP_MAGIC.length).equals(ENCRYPTED_BACKUP_MAGIC)) {
        throw new Error("Encrypted backup package format is invalid.");
      }
    } else {
      const inspected = await inspectImportedPlainBackupZip(finalFilePath);
      includesUploads = Boolean(inspected.includesUploads);
    }
    const stat = await fs.stat(finalFilePath);
    const archive = await prisma.systemBackupArchive.create({
      data: {
        configId: config.id,
        fileName: finalFileName,
        filePath: path.resolve(finalFilePath),
        mirrorFilePath: null,
        fileSizeBytes: Number(stat.size),
        checksumSha256: await buildSha256(finalFilePath),
        includesUploads,
        encrypted,
        triggerSource: "UPLOADED",
        createdById: input.createdById ?? null,
        state: "SUCCESS",
        startedAt: importedAt,
        completedAt: importedAt,
        createdAt: importedAt,
      },
    });
    await trimBackupRetention(clampRetentionCount(config.retentionCount));
    return serializeBackupArchive(archive);
  } catch (error) {
    await removePath(finalFilePath);
    throw error;
  }
}

async function createSafetyCopy(targetPath: string, label: string) {
  if (!(await fileExists(targetPath))) return null;
  const stamp = formatBackupStamp(new Date());
  const safeName = `${label}-${stamp}${path.extname(targetPath) || ".backup"}`;
  const destination = path.join(RESTORE_SAFETY_ROOT, safeName);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.copyFile(targetPath, destination);
  return destination;
}

async function createWorkingArchiveFile(stagingPath: string, baseName: string) {
  const payloadRoot = path.join(stagingPath, "payload");
  await fs.mkdir(payloadRoot, { recursive: true });
  return {
    payloadRoot,
    tempZipPath: path.join(stagingPath, `${baseName}.zip`),
  };
}

async function materializeBackupPackage(config: any, startedAt: Date, triggerSource: string) {
  const fileStamp = formatBackupStamp(startedAt);
  const baseName = `pos-showroom-backup-${fileStamp}`;
  const stagingPath = path.join(BACKUP_STAGING_ROOT, `backup-${fileStamp}-${randomUUID()}`);
  const storagePath = resolveConfigStoragePath(config);
  const mirrorPath = Boolean(config.mirrorEnabled) ? resolveMirrorStoragePath(config) : null;
  const includeUploads = Boolean(config.includeUploads) && !process.env.S3_BUCKET;
  const { payloadRoot, tempZipPath } = await createWorkingArchiveFile(stagingPath, baseName);
  await fs.mkdir(storagePath, { recursive: true });
  if (mirrorPath) {
    await fs.mkdir(mirrorPath, { recursive: true });
  }
  await fs.mkdir(stagingPath, { recursive: true });
  await createDatabaseDump(path.join(payloadRoot, "database.dump"));
  const uploadsIncluded = includeUploads && (await copyDirectoryIfExists(LOCAL_UPLOAD_ROOT, path.join(payloadRoot, "uploads")));
  await copyDirectoryIfExists(LOCAL_ASSETS_ROOT, path.join(payloadRoot, "assets"));
  await copyFileIfExists(LOCAL_ENV_FILE, path.join(payloadRoot, "backend.env.backup"));
  const manifest = {
    application: "POS Showroom",
    createdAt: startedAt.toISOString(),
    triggerSource,
    databaseName: parseDatabaseConnection().database,
    databaseSchema: parseDatabaseConnection().schema,
    includeUploads: uploadsIncluded,
    storageMode: process.env.S3_BUCKET ? "s3" : "local",
    encrypted: Boolean(config.encryptionEnabled),
    files: ["database.dump", uploadsIncluded ? "uploads/" : null, "assets/", "backend.env.backup"].filter(Boolean),
  };
  await fs.writeFile(path.join(payloadRoot, "manifest.json"), JSON.stringify(manifest, null, 2), "utf-8");
  await zipDirectory(payloadRoot, tempZipPath);

  let finalFileName = `${baseName}.zip`;
  let finalFilePath = path.join(storagePath, finalFileName);
  let encrypted = false;
  if (Boolean(config.encryptionEnabled)) {
    const password = await decryptConfigSecret(config.encryptionSecretEnc);
    const plainBuffer = await fs.readFile(tempZipPath);
    const encryptedBuffer = buildBackupEncryptionPackage(plainBuffer, password, `${baseName}.zip`);
    finalFileName = `${baseName}.ghbak`;
    finalFilePath = path.join(storagePath, finalFileName);
    await fs.writeFile(finalFilePath, encryptedBuffer);
    encrypted = true;
  } else {
    await fs.copyFile(tempZipPath, finalFilePath);
  }

  const mirrorFilePath = mirrorPath ? path.join(mirrorPath, path.basename(finalFilePath)) : null;
  if (mirrorFilePath) {
    await fs.copyFile(finalFilePath, mirrorFilePath);
  }

  const stat = await fs.stat(finalFilePath);
  const checksumSha256 = await buildSha256(finalFilePath);
  return {
    stagingPath,
    finalFileName,
    finalFilePath,
    mirrorFilePath,
    fileSizeBytes: Number(stat.size),
    checksumSha256,
    includesUploads: Boolean(uploadsIncluded),
    encrypted,
  };
}

export async function runSystemBackup(options: { triggerSource?: string; createdById?: string | null } = {}) {
  if (activeRestorePromise) {
    throw new Error("A restore is currently running. Please wait for it to finish.");
  }
  if (activeBackupPromise) {
    throw new Error("A backup is already running. Please wait for it to finish.");
  }

  activeBackupPromise = (async () => {
    const config = await ensureSystemBackupConfig();
    const triggerSource = String(options.triggerSource ?? "MANUAL").toUpperCase();
    const startedAt = new Date();
    await prisma.systemBackupConfig.update({
      where: { id: config.id },
      data: {
        lastRunAt: startedAt,
        lastState: "RUNNING",
        lastError: null,
      },
    });

    let packageResult: any = null;
    try {
      packageResult = await materializeBackupPackage(config, startedAt, triggerSource);
      const completedAt = new Date();
      const archive = await prisma.systemBackupArchive.create({
        data: {
          configId: config.id,
          fileName: packageResult.finalFileName,
          filePath: packageResult.finalFilePath,
          mirrorFilePath: packageResult.mirrorFilePath,
          fileSizeBytes: packageResult.fileSizeBytes,
          checksumSha256: packageResult.checksumSha256,
          includesUploads: packageResult.includesUploads,
          encrypted: packageResult.encrypted,
          triggerSource,
          createdById: options.createdById ?? null,
          state: "SUCCESS",
          startedAt,
          completedAt,
        },
      });
      const latestConfig = await prisma.systemBackupConfig.findUnique({ where: { id: config.id } });
      await prisma.systemBackupConfig.update({
        where: { id: config.id },
        data: {
          lastState: "SUCCESS",
          lastError: null,
          lastSuccessAt: completedAt,
          nextRunAt: computePostRunNextRun(latestConfig ?? config, triggerSource, completedAt),
        },
      });
      await trimBackupRetention(clampRetentionCount((latestConfig ?? config).retentionCount));
      return serializeBackupArchive(archive);
    } catch (error: any) {
      const failedAt = new Date();
      const latestConfig = await prisma.systemBackupConfig.findUnique({ where: { id: config.id } });
      await prisma.systemBackupConfig.update({
        where: { id: config.id },
        data: {
          lastState: "FAILED",
          lastError: String(error?.message ?? error ?? "Backup failed").slice(0, 1000),
          nextRunAt: computePostRunNextRun(latestConfig ?? config, triggerSource, failedAt),
        },
      });
      throw error;
    } finally {
      if (packageResult?.stagingPath) {
        await removePath(packageResult.stagingPath);
      }
      activeBackupPromise = null;
    }
  })();

  return activeBackupPromise;
}

export async function restoreSystemBackupArchive(
  archiveId: string,
  options: { restorePassword?: string | null; reason?: string | null; restoredById?: string | null } = {},
) {
  if (activeBackupPromise) {
    throw new Error("A backup is currently running. Please wait for it to finish.");
  }
  if (activeRestorePromise) {
    throw new Error("A restore is already running. Please wait for it to finish.");
  }

  activeRestorePromise = (async () => {
    const archive = await prisma.systemBackupArchive.findUnique({ where: { id: archiveId } });
    if (!archive) throw new Error("Backup archive not found");
    if (!(await fileExists(String(archive.filePath ?? "")))) {
      throw new Error("Backup file is missing from storage");
    }

    const startedAt = new Date();
    const restoreRoot = path.join(BACKUP_STAGING_ROOT, `restore-${formatBackupStamp(startedAt)}-${randomUUID()}`);
    const extractedRoot = path.join(restoreRoot, "extracted");
    const encryptedPassword = String(options.restorePassword ?? "").trim();
    try {
      await fs.mkdir(restoreRoot, { recursive: true });
      const sourceBuffer = await fs.readFile(String(archive.filePath));
      let workingZipPath = path.join(restoreRoot, "backup.zip");
      if (archive.encrypted) {
        if (!encryptedPassword) {
          throw new Error("Restore password is required for this encrypted backup");
        }
        let decrypted;
        try {
          decrypted = decryptBackupEncryptionPackage(sourceBuffer, encryptedPassword);
        } catch {
          throw new Error("Restore password is invalid");
        }
        workingZipPath = path.join(restoreRoot, decrypted.originalName || "backup.zip");
        await fs.writeFile(workingZipPath, decrypted.buffer);
      } else {
        await fs.writeFile(workingZipPath, sourceBuffer);
      }

      await expandZipArchive(workingZipPath, extractedRoot);
      const manifestPath = path.join(extractedRoot, "manifest.json");
      const dumpPath = path.join(extractedRoot, "database.dump");
      if (!(await fileExists(dumpPath))) {
        throw new Error("Database dump is missing from the backup package");
      }
      const previousEnvBackup = await createSafetyCopy(LOCAL_ENV_FILE, "backend-env-before-restore");
      const previousUploadsBackup = await copyDirectoryIfExists(LOCAL_UPLOAD_ROOT, path.join(RESTORE_SAFETY_ROOT, `uploads-before-restore-${formatBackupStamp(startedAt)}`));
      const previousAssetsBackup = await copyDirectoryIfExists(LOCAL_ASSETS_ROOT, path.join(RESTORE_SAFETY_ROOT, `assets-before-restore-${formatBackupStamp(startedAt)}`));

      await restoreDatabaseDump(dumpPath);
      await prisma.$connect();

      const restoredUploads = await replaceDirectoryIfExists(path.join(extractedRoot, "uploads"), LOCAL_UPLOAD_ROOT);
      const restoredAssets = await replaceDirectoryIfExists(path.join(extractedRoot, "assets"), LOCAL_ASSETS_ROOT);
      const restoredEnv = await copyFileIfExists(path.join(extractedRoot, "backend.env.backup"), LOCAL_ENV_FILE);

      const manifest = await fs
        .readFile(manifestPath, "utf-8")
        .then((text) => JSON.parse(text))
        .catch(() => null);

      const restoredConfig = await ensureSystemBackupConfig();
      await prisma.systemBackupArchive.upsert({
        where: { id: archive.id },
        update: {
          configId: archive.configId ?? restoredConfig.id,
          fileName: archive.fileName,
          filePath: archive.filePath,
          mirrorFilePath: archive.mirrorFilePath,
          fileSizeBytes: archive.fileSizeBytes,
          checksumSha256: archive.checksumSha256,
          includesUploads: archive.includesUploads,
          encrypted: archive.encrypted,
          triggerSource: archive.triggerSource,
          createdById: archive.createdById,
          state: "SUCCESS",
          startedAt: archive.startedAt,
          completedAt: archive.completedAt,
          createdAt: archive.createdAt,
        },
        create: {
          id: archive.id,
          configId: archive.configId ?? restoredConfig.id,
          fileName: archive.fileName,
          filePath: archive.filePath,
          mirrorFilePath: archive.mirrorFilePath,
          fileSizeBytes: archive.fileSizeBytes,
          checksumSha256: archive.checksumSha256,
          includesUploads: archive.includesUploads,
          encrypted: archive.encrypted,
          triggerSource: archive.triggerSource,
          createdById: archive.createdById,
          state: "SUCCESS",
          startedAt: archive.startedAt,
          completedAt: archive.completedAt,
          createdAt: archive.createdAt,
        },
      });
      const healedLastSuccessAt =
        archive.completedAt && (!restoredConfig.lastSuccessAt || archive.completedAt > restoredConfig.lastSuccessAt)
          ? archive.completedAt
          : restoredConfig.lastSuccessAt;
      await prisma.systemBackupConfig.update({
        where: { id: restoredConfig.id },
        data: {
          lastState: healedLastSuccessAt ? "SUCCESS" : (restoredConfig.enabled ? "IDLE" : "DISABLED"),
          lastError: null,
          lastRunAt: archive.startedAt && (!restoredConfig.lastRunAt || archive.startedAt > restoredConfig.lastRunAt)
            ? archive.startedAt
            : restoredConfig.lastRunAt,
          lastSuccessAt: healedLastSuccessAt,
          nextRunAt: restoredConfig.enabled ? buildNextRunAt(new Date(), restoredConfig) : null,
        },
      });
      await reconcileBackupArchivesFromDisk(restoredConfig);

      return {
        restoredArchiveId: archive.id,
        restoredFileName: archive.fileName,
        encrypted: Boolean(archive.encrypted),
        restoredUploads,
        restoredAssets,
        restoredEnv,
        previousEnvBackup,
        previousUploadsBackup: Boolean(previousUploadsBackup),
        previousAssetsBackup: Boolean(previousAssetsBackup),
        reason: String(options.reason ?? "").trim() || null,
        restoredById: options.restoredById ?? null,
        manifest,
        restartRecommended: Boolean(restoredEnv),
      };
    } finally {
      await removePath(restoreRoot);
      activeRestorePromise = null;
    }
  })();

  return activeRestorePromise;
}

async function tickBackupWorker() {
  if (activeBackupPromise || activeRestorePromise) return;
  const config = await ensureSystemBackupConfig();
  if (!config.enabled || !config.nextRunAt) return;
  const now = new Date();
  if (new Date(config.nextRunAt) > now) return;
  try {
    await runSystemBackup({ triggerSource: "SCHEDULED" });
  } catch (error) {
    console.error("Scheduled backup failed:", error);
  }
}

export function startBackupWorker() {
  if (backupWorkerTimer) return;
  void tickBackupWorker();
  backupWorkerTimer = setInterval(() => {
    void tickBackupWorker();
  }, BACKUP_CHECK_INTERVAL_MS);
}
