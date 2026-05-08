import { prisma } from '../src/lib/prisma.js';
import { createPlatformBackupSnapshot } from '../src/utils/platform-backup.js';

async function main() {
  const note = process.argv.slice(2).join(' ').trim() || null;
  const snapshot = await createPlatformBackupSnapshot(prisma, {
    actor: {
      username: 'CLI',
      fullName: 'CLI backup command'
    },
    note
  });

  console.log(`Backup snapshot created: ${snapshot.filePath}`);
  console.log(`Rows: ${snapshot.rowCount} across ${snapshot.tableCount} tables`);
  console.log(`SHA-256: ${snapshot.checksumSha256}`);
  console.log(`Verified at: ${snapshot.verifiedAt}`);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
