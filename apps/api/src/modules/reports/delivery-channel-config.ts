import { IntegrationProvider, Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';

const REPORT_DELIVERY_CHANNEL_STORE = 'REPORT_DELIVERY_CHANNELS';

const deliveryChannelSettingsSchema = z
  .object({
    whatsapp: z
      .object({
        apiBaseUrl: z.string().trim().min(1).optional().nullable(),
        phoneNumberId: z.string().trim().min(1).optional().nullable(),
        token: z.string().trim().min(1).optional().nullable()
      })
      .optional(),
    email: z
      .object({
        host: z.string().trim().min(1).optional().nullable(),
        port: z.number().int().min(1).max(65535).optional().nullable(),
        secure: z.boolean().optional().nullable(),
        user: z.string().trim().min(1).optional().nullable(),
        pass: z.string().trim().min(1).optional().nullable(),
        from: z.string().trim().min(1).optional().nullable()
      })
      .optional()
  })
  .passthrough();

type DeliveryChannelStoredSettings = z.infer<typeof deliveryChannelSettingsSchema>;

export interface DeliveryChannelConfigPayload {
  whatsapp: {
    apiBaseUrl?: string | null;
    phoneNumberId?: string | null;
    token?: string | null;
  };
  email: {
    host?: string | null;
    port?: number | null;
    secure?: boolean | null;
    user?: string | null;
    pass?: string | null;
    from?: string | null;
  };
}

export interface ResolvedDeliveryChannelConfig {
  whatsapp: {
    apiBaseUrl: string;
    phoneNumberId: string | null;
    token: string | null;
  };
  email: {
    host: string | null;
    port: number | null;
    secure: boolean;
    user: string | null;
    pass: string | null;
    from: string | null;
  };
}

export interface EditableDeliveryChannelConfig {
  whatsapp: {
    apiBaseUrl: string;
    phoneNumberId: string;
    tokenPresent: boolean;
  };
  email: {
    host: string;
    port: number | null;
    secure: boolean;
    user: string;
    passPresent: boolean;
    from: string;
  };
}

function normalizeOptionalString(value: unknown) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized.length ? normalized : null;
}

function parseStoredSettings(value: Prisma.JsonValue | null | undefined): DeliveryChannelStoredSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const parsed = deliveryChannelSettingsSchema.safeParse(value);
  if (!parsed.success) {
    return {};
  }

  return parsed.data;
}

export async function loadReportDeliveryChannelConfigRecord(db = prisma) {
  return db.integrationConfig.findFirst({
    where: {
      provider: IntegrationProvider.CUSTOM,
      shopId: null,
      storeName: REPORT_DELIVERY_CHANNEL_STORE
    },
    orderBy: { createdAt: 'asc' }
  });
}

export async function getResolvedReportDeliveryChannelConfig(db = prisma): Promise<ResolvedDeliveryChannelConfig> {
  const record = await loadReportDeliveryChannelConfigRecord(db);
  const settings = parseStoredSettings(record?.settings);

  const whatsAppApiBaseUrl = normalizeOptionalString(settings.whatsapp?.apiBaseUrl) ?? env.WHATSAPP_API_BASE_URL;
  const whatsAppPhoneNumberId =
    normalizeOptionalString(settings.whatsapp?.phoneNumberId) ??
    normalizeOptionalString(record?.apiKey) ??
    normalizeOptionalString(env.WHATSAPP_PHONE_NUMBER_ID);
  const whatsAppToken =
    normalizeOptionalString(settings.whatsapp?.token) ??
    normalizeOptionalString(record?.accessToken) ??
    normalizeOptionalString(env.WHATSAPP_CLOUD_API_TOKEN);

  const smtpHost =
    normalizeOptionalString(settings.email?.host) ??
    normalizeOptionalString(record?.baseUrl) ??
    normalizeOptionalString(env.SMTP_HOST);
  const smtpPort = settings.email?.port ?? (typeof env.SMTP_PORT === 'number' ? env.SMTP_PORT : null);
  const smtpSecure = settings.email?.secure ?? env.SMTP_SECURE ?? false;
  const smtpUser = normalizeOptionalString(settings.email?.user) ?? normalizeOptionalString(record?.apiSecret) ?? normalizeOptionalString(env.SMTP_USER);
  const smtpPass =
    normalizeOptionalString(settings.email?.pass) ??
    normalizeOptionalString(record?.webhookSecret) ??
    normalizeOptionalString(env.SMTP_PASS);
  const smtpFrom =
    normalizeOptionalString(settings.email?.from) ??
    normalizeOptionalString(env.SMTP_FROM);

  return {
    whatsapp: {
      apiBaseUrl: whatsAppApiBaseUrl,
      phoneNumberId: whatsAppPhoneNumberId,
      token: whatsAppToken
    },
    email: {
      host: smtpHost,
      port: smtpPort,
      secure: Boolean(smtpSecure),
      user: smtpUser,
      pass: smtpPass,
      from: smtpFrom
    }
  };
}

export async function getEditableReportDeliveryChannelConfig(db = prisma): Promise<EditableDeliveryChannelConfig> {
  const resolved = await getResolvedReportDeliveryChannelConfig(db);
  return {
    whatsapp: {
      apiBaseUrl: resolved.whatsapp.apiBaseUrl,
      phoneNumberId: resolved.whatsapp.phoneNumberId ?? '',
      tokenPresent: Boolean(resolved.whatsapp.token)
    },
    email: {
      host: resolved.email.host ?? '',
      port: resolved.email.port ?? null,
      secure: Boolean(resolved.email.secure),
      user: resolved.email.user ?? '',
      passPresent: Boolean(resolved.email.pass),
      from: resolved.email.from ?? ''
    }
  };
}

export async function getReportDeliveryChannelConfigStatus(db = prisma) {
  const resolved = await getResolvedReportDeliveryChannelConfig(db);
  const whatsAppConfigured = Boolean(resolved.whatsapp.phoneNumberId && resolved.whatsapp.token);
  const emailConfigured = Boolean(resolved.email.host && resolved.email.port && resolved.email.from);

  return {
    inApp: {
      configured: true,
      note: 'In-app delivery is always available for assigned users.'
    },
    whatsapp: {
      configured: whatsAppConfigured,
      phoneNumberIdPresent: Boolean(resolved.whatsapp.phoneNumberId),
      tokenPresent: Boolean(resolved.whatsapp.token),
      apiBaseUrl: resolved.whatsapp.apiBaseUrl,
      note: whatsAppConfigured
        ? 'WhatsApp Cloud API is ready for profit-report delivery to validated admin numbers.'
        : 'Add WhatsApp Cloud API Phone Number ID and permanent token to activate dispatch.'
    },
    email: {
      configured: emailConfigured,
      hostPresent: Boolean(resolved.email.host),
      portPresent: Boolean(resolved.email.port),
      fromPresent: Boolean(resolved.email.from),
      note: emailConfigured
        ? 'SMTP is configured and ready whenever you decide to turn on email delivery.'
        : 'Email is optional for later. Add SMTP values only if you decide to enable it.'
    }
  };
}

export async function upsertReportDeliveryChannelConfig(payload: DeliveryChannelConfigPayload, db = prisma) {
  const existing = await loadReportDeliveryChannelConfigRecord(db);
  const existingSettings = parseStoredSettings(existing?.settings);

  const nextWhatsAppSettings = {
    apiBaseUrl: normalizeOptionalString(payload.whatsapp.apiBaseUrl) ?? normalizeOptionalString(existingSettings.whatsapp?.apiBaseUrl) ?? env.WHATSAPP_API_BASE_URL,
    phoneNumberId:
      normalizeOptionalString(payload.whatsapp.phoneNumberId) ??
      normalizeOptionalString(existingSettings.whatsapp?.phoneNumberId) ??
      normalizeOptionalString(existing?.apiKey) ??
      null,
    token:
      normalizeOptionalString(payload.whatsapp.token) ??
      normalizeOptionalString(existingSettings.whatsapp?.token) ??
      normalizeOptionalString(existing?.accessToken) ??
      null
  };

  const nextEmailSettings = {
    host:
      normalizeOptionalString(payload.email.host) ??
      normalizeOptionalString(existingSettings.email?.host) ??
      normalizeOptionalString(existing?.baseUrl) ??
      null,
    port:
      typeof payload.email.port === 'number'
        ? payload.email.port
        : existingSettings.email?.port ?? (typeof env.SMTP_PORT === 'number' ? env.SMTP_PORT : null),
    secure:
      typeof payload.email.secure === 'boolean' ? payload.email.secure : existingSettings.email?.secure ?? env.SMTP_SECURE ?? false,
    user:
      normalizeOptionalString(payload.email.user) ??
      normalizeOptionalString(existingSettings.email?.user) ??
      normalizeOptionalString(existing?.apiSecret) ??
      null,
    pass:
      normalizeOptionalString(payload.email.pass) ??
      normalizeOptionalString(existingSettings.email?.pass) ??
      normalizeOptionalString(existing?.webhookSecret) ??
      null,
    from:
      normalizeOptionalString(payload.email.from) ??
      normalizeOptionalString(existingSettings.email?.from) ??
      normalizeOptionalString(env.SMTP_FROM) ??
      null
  };

  const nextSettings = {
    whatsapp: nextWhatsAppSettings,
    email: nextEmailSettings
  };

  if (existing) {
    return db.integrationConfig.update({
      where: { id: existing.id },
      data: {
        apiKey: nextWhatsAppSettings.phoneNumberId,
        accessToken: nextWhatsAppSettings.token,
        baseUrl: nextEmailSettings.host,
        apiSecret: nextEmailSettings.user,
        webhookSecret: nextEmailSettings.pass,
        settings: nextSettings as Prisma.InputJsonValue,
        isActive: true
      }
    });
  }

  return db.integrationConfig.create({
    data: {
      provider: IntegrationProvider.CUSTOM,
      storeName: REPORT_DELIVERY_CHANNEL_STORE,
      shopId: null,
      apiKey: nextWhatsAppSettings.phoneNumberId,
      accessToken: nextWhatsAppSettings.token,
      baseUrl: nextEmailSettings.host,
      apiSecret: nextEmailSettings.user,
      webhookSecret: nextEmailSettings.pass,
      settings: nextSettings as Prisma.InputJsonValue,
      isActive: true
    }
  });
}
