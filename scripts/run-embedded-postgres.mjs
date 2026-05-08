import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const port = Number(process.env.EMBEDDED_PG_PORT || 55432);
const user = process.env.EMBEDDED_PG_USER || 'postgres';
const password = process.env.EMBEDDED_PG_PASSWORD || 'postgres';
const dbName = process.env.EMBEDDED_PG_DB || 'bmp_db';
const databaseDir = path.resolve(process.cwd(), '.embedded-postgres');

const pg = new EmbeddedPostgres({
  databaseDir,
  user,
  password,
  port,
  persistent: true,
  timeout: 10000,
  onError: (message) => {
    if (message) {
      console.error(message);
    }
  }
});

let started = false;

async function start() {
  // Initializing an already-populated data dir fails; only do it on first run.
  const isInitialized = fs.existsSync(path.join(databaseDir, 'PG_VERSION'));
  if (!isInitialized) {
    await pg.initialise();
  }

  // Remove stale lock file if PID no longer exists
  const pidFile = path.join(databaseDir, 'postmaster.pid');
  if (fs.existsSync(pidFile)) {
    const pidContent = fs.readFileSync(pidFile, 'utf8').trim().split('\n')[0];
    const pid = parseInt(pidContent, 10);
    let pidAlive = false;
    if (!isNaN(pid)) {
      try {
        process.kill(pid, 0);
        pidAlive = true;
      } catch {
        pidAlive = false;
      }
    }
    if (!pidAlive) {
      fs.rmSync(pidFile);
      console.log('Removed stale postmaster.pid lock file');
    }
  }

  await pg.start();
  started = true;

  try {
    await pg.createDatabase(dbName);
  } catch {
    // db may already exist
  }

  console.log(`Embedded Postgres running on port ${port}, database ${dbName}`);
}

async function shutdown() {
  if (started) {
    await pg.stop();
    console.log('Embedded Postgres stopped');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start().catch((error) => {
  console.error(error);
  process.exit(1);
});

setInterval(() => {}, 1 << 30);
