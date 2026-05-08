import dayjs from 'dayjs';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import {
  cleanupPlatformBackupSnapshots,
  createPlatformBackupSnapshot,
  listPlatformBackupSnapshots,
  type PlatformBackupSnapshotMeta
} from './platform-backup.js';

const PLATFORM_BACKUP_SCHEDULER_POLL_MS = 60_000;
const AUTO_BACKUP_NOTE_PREFIX = 'Automatic full ERP daily backup';

let backupWorkerStarted = false;
let backupWorkerTimer: NodeJS.Timeout | null = null;
let backupWorkerRunning = false;

function scheduledMinutes() {
  const [hour, minute] = env.PLATFORM_BACKUP_DAILY_TIME.split(':').map(Number);
  return hour * 60 + minute;
}

function currentMinutes(reference = dayjs()) {
  return reference.hour() * 60 + reference.minute();
}

function buildAutoBackupNote(dateKey: string) {
  return `${AUTO_BACKUP_NOTE_PREFIX} - ${dateKey}`;
}

function isAutoBackupAlreadyCreated(snapshots: PlatformBackupSnapshotMeta[], dateKey: string) {
  const expectedNote = buildAutoBackupNote(dateKey);
  return snapshots.some((snapshot) => snapshot.note === expectedNote);
}

export async function runDuePlatformBackup(reference = dayjs()) {
  await cleanupPlatformBackupSnapshots();

  if (!env.PLATFORM_BACKUP_AUTO_ENABLED) {
    return null;
  }

  if (currentMinutes(reference) < scheduledMinutes()) {
    return null;
  }

  const dateKey = reference.format('YYYY-MM-DD');
  const snapshots = await listPlatformBackupSnapshots();
  if (isAutoBackupAlreadyCreated(snapshots, dateKey)) {
    return null;
  }

  const snapshot = await createPlatformBackupSnapshot(prisma, {
    actor: {
      username: 'BACKUP_SCHEDULER',
      fullName: 'Automatic backup scheduler'
    },
    note: buildAutoBackupNote(dateKey)
  });

  await prisma.auditLog.create({
    data: {
      action: 'PLATFORM_BACKUP_AUTO_CREATED',
      entity: 'PlatformBackupSnapshot',
      entityId: snapshot.id,
      details: {
        fileName: snapshot.fileName,
        note: snapshot.note,
        rowCount: snapshot.rowCount,
        tableCount: snapshot.tableCount,
        checksumSha256: snapshot.checksumSha256,
        verifiedAt: snapshot.verifiedAt,
        mirrorCopies: snapshot.mirrorCopies?.length ?? 0,
        mirrorError: snapshot.mirrorError,
        snapshotPath: snapshot.filePath
      }
    }
  });

  return snapshot;
}

export function startPlatformBackupScheduleWorker() {
  if (backupWorkerStarted || process.env.NODE_ENV === 'test') {
    return;
  }

  backupWorkerStarted = true;

  const tick = async () => {
    if (backupWorkerRunning) {
      return;
    }
    backupWorkerRunning = true;
    try {
      await runDuePlatformBackup();
    } catch (error) {
      console.error('[platform-backup-schedule] failed', error);
    } finally {
      backupWorkerRunning = false;
    }
  };

  void tick();
  backupWorkerTimer = setInterval(() => {
    void tick();
  }, PLATFORM_BACKUP_SCHEDULER_POLL_MS);
}

export function stopPlatformBackupScheduleWorker() {
  if (backupWorkerTimer) {
    clearInterval(backupWorkerTimer);
    backupWorkerTimer = null;
  }
  backupWorkerStarted = false;
}
