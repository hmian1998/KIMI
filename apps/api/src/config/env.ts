import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const currentFileDir = dirname(fileURLToPath(import.meta.url));
const envCandidates = [
  resolve(currentFileDir, '../../.env'),
  resolve(process.cwd(), 'apps/api/.env'),
  resolve(process.cwd(), '.env')
];

for (const candidate of envCandidates) {
  dotenv.config({ path: candidate, override: false });
}

const booleanFromEnv = z.union([z.string(), z.boolean()]).transform((value) => {
  if (typeof value === 'boolean') {
    return value;
  }
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
});

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().default(4000),
  APP_MODE: z.enum(['local', 'cloud']).default('local'),
  CLIENT_URL: z.string().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  JWT_EXPIRES_IN: z.string().default('12h'),
  SMS_PROVIDER: z.string().default('mock'),
  ONLINE_STORE_URL: z.string().default('http://localhost:5173/store'),
  DEFAULT_CURRENCY: z.string().default('PKR'),
  CUSTOMER_BOARD_PASSWORD: z.string().default('Pass@12345'),
  CUSTOMER_BOARD_UNLOCK_HOURS: z.coerce.number().int().min(1).max(72).default(12),
  PLATFORM_BACKUP_DIR: z.string().optional(),
  PLATFORM_BACKUP_AUTO_ENABLED: booleanFromEnv.default('true'),
  PLATFORM_BACKUP_DAILY_TIME: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('23:30'),
  PLATFORM_BACKUP_RETENTION_DAYS: z.coerce.number().int().min(7).default(90),
  PLATFORM_BACKUP_MIN_SNAPSHOTS: z.coerce.number().int().min(7).default(30),
  PLATFORM_BACKUP_MIRROR_DIR: z.string().optional(),
  CUSTOM_REPORT_ARTIFACT_DIR: z.string().optional(),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_SECURE: z
    .union([z.string(), z.boolean()])
    .transform((value) => (typeof value === 'boolean' ? value : value === 'true'))
    .optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().optional(),
  REPORT_DELIVERY_PUBLIC_URL: z.string().optional(),
  FBR_POS_LAUNCH_MODE: z.enum(['deferred', 'required']).default('deferred'),
  WHATSAPP_API_BASE_URL: z.string().default('https://graph.facebook.com/v19.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_CLOUD_API_TOKEN: z.string().optional()
});

export const env = schema.parse(process.env);
