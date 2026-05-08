import { prisma } from '../src/lib/prisma.js';
import { restorePlatformBackupSnapshot } from '../src/utils/platform-backup.js';

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    throw new Error('Usage: npm run backup:restore -- "<snapshot-file>"');
  }

  if (process.env.BMP_RESTORE_CONFIRM !== 'RESTORE') {
    throw new Error('Restore is blocked. Re-run with BMP_RESTORE_CONFIRM=RESTORE to confirm the destructive restore.');
  }

  const result = await restorePlatformBackupSnapshot(prisma, { filePath });
  console.log(`Backup restored from ${result.filePath}`);
  console.log(`Rows restored: ${result.rowCount} across ${result.tableCount} tables`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
