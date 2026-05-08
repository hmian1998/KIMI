import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { beforeAll } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const apiDir = path.resolve(__dirname, '..');

function resolveTestDatabaseUrl(rawUrl?: string): string {
  const fallback = 'postgresql://postgres:postgres@localhost:55432/bmp_db?schema=integration_test';
  if (!rawUrl) {
    return fallback;
  }

  try {
    const parsed = new URL(rawUrl);
    const currentSchema = parsed.searchParams.get('schema');
    if (!currentSchema || currentSchema.toLowerCase() === 'public') {
      parsed.searchParams.set('schema', 'integration_test');
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

beforeAll(async () => {
  dotenv.config({ path: path.join(apiDir, '.env') });
  process.env.TEST_SCHEMA = process.env.TEST_SCHEMA || `integration_test_${Date.now()}`;
  process.env.DATABASE_URL = resolveTestDatabaseUrl(process.env.INTEGRATION_DATABASE_URL || process.env.DATABASE_URL);
  try {
    const parsed = new URL(process.env.DATABASE_URL);
    parsed.searchParams.set('schema', process.env.TEST_SCHEMA);
    process.env.DATABASE_URL = parsed.toString();
  } catch {
    process.env.DATABASE_URL = `${process.env.DATABASE_URL}&schema=${process.env.TEST_SCHEMA}`;
  }
});
