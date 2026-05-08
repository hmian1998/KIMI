import {
  BookingStatus,
  CustomReportDatePreset,
  CustomReportScheduleFrequency,
  FinancialDirection,
  FinancialSource,
  InterShopRequestStatus,
  InventoryTxnType,
  Prisma,
  SaleStatus,
  ServiceJobStatus,
  WarrantyStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { Request, Router } from 'express';
import { promises as fs } from 'node:fs';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import { hasReportAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { getWhatsAppPhoneIssue, normalizeWhatsAppPhoneNumber } from '../../utils/phone.js';
import { calculatePurchaseSettlement } from '../../utils/purchase-settlement.js';
import { REPORT_ROLE_ACCESS, canAccessReportByRole } from './access.js';
import {
  createCustomReportDeliveryFromSchedule
} from './custom-report-deliveries.js';
import {
  getEditableReportDeliveryChannelConfig,
  getReportDeliveryChannelConfigStatus,
  upsertReportDeliveryChannelConfig
} from './delivery-channel-config.js';
import {
  CUSTOM_REPORT_DELIVERY_CHANNELS,
  CUSTOM_REPORT_EXPORT_FORMATS,
  CUSTOM_REPORT_HIGHLIGHT_RULES,
  CUSTOM_REPORT_SECTION_KEYS,
  isWhatsAppProfitReportKey
} from './custom-report-shared.js';
import { sendWhatsAppTestDocument } from './custom-report-artifacts.js';

const shopQuery = z.object({ shopId: z.string().uuid() });
const optionalUuidArrayField = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.includes(',')) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [value];
}, z.array(z.string().uuid()).optional());

const optionalStringArrayField = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string' && value.includes(',')) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [value];
}, z.array(z.string().min(1)).optional());

const optionalShopQuery = z.object({
  shopId: z.string().uuid().optional(),
  shopIds: optionalUuidArrayField
});

const rangeQuery = z.object({
  shopId: z.string().uuid(),
  from: z.string().optional(),
  to: z.string().optional()
});

const optionalRangeQuery = z.object({
  shopId: z.string().uuid().optional(),
  shopIds: optionalUuidArrayField,
  from: z.string().optional(),
  to: z.string().optional()
});

const pagedReportQueryFields = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(25).max(250).optional()
};

const salesReportQuery = optionalRangeQuery.extend({
  customerId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  status: z.nativeEnum(SaleStatus).optional(),
  saleType: z.enum(['CASH', 'CREDIT']).optional(),
  ...pagedReportQueryFields
});

const partsLabourSalesQuery = rangeQuery.extend({
  itemKeys: optionalStringArrayField,
  itemKind: z.enum(['ALL', 'PART', 'LABOUR']).optional(),
  scopeMode: z.enum(['TOTAL', 'PLATFORM']).optional(),
  platformId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const pagedCustomerSalesQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const pagedServicePartsSaleQuery = pagedCustomerSalesQuery.extend({
  partId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  status: z.nativeEnum(ServiceJobStatus).optional()
});

const customerHistoryQuery = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  partId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const inventoryStockQuery = optionalShopQuery.extend({
  categoryId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  lowStockOnly: z.coerce.boolean().optional(),
  reorderLevelMissingOnly: z.coerce.boolean().optional(),
  ...pagedReportQueryFields
});

const inventoryMovementQuery = optionalRangeQuery.extend({
  categoryId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  txnType: z.nativeEnum(InventoryTxnType).optional(),
  ...pagedReportQueryFields
});

const serviceBookingsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  status: z.nativeEnum(BookingStatus).optional(),
  ...pagedReportQueryFields
});

const serviceJobsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  assignedToId: z.string().uuid().optional(),
  platformId: z.string().uuid().optional(),
  status: z.nativeEnum(ServiceJobStatus).optional(),
  ...pagedReportQueryFields
});

const supplierPurchasesQuery = optionalRangeQuery.extend({
  supplierId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const transferQuery = optionalShopQuery.extend({
  fromShopId: z.string().uuid().optional(),
  toShopId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  status: z.nativeEnum(InterShopRequestStatus).optional(),
  ...pagedReportQueryFields
});

const warrantyQuery = optionalShopQuery.extend({
  customerId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  status: z.nativeEnum(WarrantyStatus).optional(),
  ...pagedReportQueryFields
});

const employeeQuery = optionalShopQuery.extend({
  employeeId: z.string().uuid().optional(),
  department: z.string().optional(),
  designation: z.string().optional(),
  isActive: z.coerce.boolean().optional(),
  ...pagedReportQueryFields
});

const payrollQuery = optionalShopQuery.extend({
  month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  employeeId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const salesmanSaleQuery = optionalRangeQuery.extend({
  employeeId: z.string().uuid().optional(),
  ...pagedReportQueryFields
});

const saleTrendQuery = optionalRangeQuery.extend({
  ...pagedReportQueryFields
});

const financialSummaryQuery = optionalRangeQuery.extend({
  accountHeadId: z.string().uuid().optional(),
  source: z.nativeEnum(FinancialSource).optional(),
  direction: z.nativeEnum(FinancialDirection).optional(),
  ...pagedReportQueryFields
});

const serviceAnalyticsQuery = rangeQuery.extend({
  customerId: z.string().uuid().optional(),
  serviceTypeId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  status: z.nativeEnum(ServiceJobStatus).optional()
});

const pagedServiceAnalyticsQuery = serviceAnalyticsQuery.extend({
  ...pagedReportQueryFields
});

const pagedRangeQuery = rangeQuery.extend({
  ...pagedReportQueryFields
});

type CustomReportExportFormat = (typeof CUSTOM_REPORT_EXPORT_FORMATS)[number];
const CUSTOM_REPORT_SCHEDULE_DATE_PRESETS = [
  CustomReportDatePreset.TODAY,
  CustomReportDatePreset.YESTERDAY,
  CustomReportDatePreset.MTD,
  CustomReportDatePreset.LAST_7_DAYS,
  CustomReportDatePreset.LAST_MONTH
] as const;
const CUSTOM_REPORT_HIGHLIGHT_RULE_KEY_VALUES = CUSTOM_REPORT_HIGHLIGHT_RULES.map((entry) => entry.value) as [
  string,
  ...string[]
];

const customReportFilterDefaultsSchema = z
  .object({
    shopIds: z.array(z.string().uuid()).optional(),
    customerId: z.string().uuid().optional(),
    supplierId: z.string().uuid().optional(),
    categoryId: z.string().uuid().optional(),
    partId: z.string().uuid().optional(),
    serviceTypeId: z.string().uuid().optional(),
    platformId: z.string().uuid().optional(),
    employeeId: z.string().uuid().optional(),
    accountHeadId: z.string().uuid().optional(),
    itemKeys: z.array(z.string().min(1)).optional(),
    itemKind: z.string().min(1).optional(),
    scopeMode: z.string().min(1).optional(),
    status: z.string().min(1).optional(),
    saleType: z.string().min(1).optional(),
    txnType: z.string().min(1).optional(),
    direction: z.string().min(1).optional(),
    source: z.string().min(1).optional(),
    payrollMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
    lowStockOnly: z.enum(['true', 'missing']).optional(),
    fromShopId: z.string().uuid().optional(),
    toShopId: z.string().uuid().optional(),
    department: z.string().min(1).optional(),
    designation: z.string().min(1).optional(),
    isActive: z.enum(['true', 'false']).optional()
  })
  .partial()
  .default({});

const customReportSectionKeysSchema = z.array(z.enum(CUSTOM_REPORT_SECTION_KEYS)).default([]);

const customReportDefinitionSchema = z.object({
  name: z.string().min(3),
  description: z.string().optional(),
  baseReportKey: z.string().min(1),
  columnKeys: z.array(z.string().min(1)).default([]),
  sectionKeys: customReportSectionKeysSchema.optional(),
  highlightRuleKeys: z.array(z.enum(CUSTOM_REPORT_HIGHLIGHT_RULE_KEY_VALUES)).default([]),
  filterDefaults: customReportFilterDefaultsSchema.optional(),
  exportFormats: z.array(z.enum(CUSTOM_REPORT_EXPORT_FORMATS)).min(1).default([...CUSTOM_REPORT_EXPORT_FORMATS]),
  assignedUserIds: z.array(z.string().uuid()).default([]),
  isActive: z.boolean().optional()
});

const customReportDefinitionUpdateSchema = z.object({
  name: z.string().min(3).optional(),
  description: z.string().optional(),
  baseReportKey: z.string().min(1).optional(),
  columnKeys: z.array(z.string().min(1)).optional(),
  sectionKeys: customReportSectionKeysSchema.optional(),
  highlightRuleKeys: z.array(z.enum(CUSTOM_REPORT_HIGHLIGHT_RULE_KEY_VALUES)).optional(),
  filterDefaults: customReportFilterDefaultsSchema.optional(),
  exportFormats: z.array(z.enum(CUSTOM_REPORT_EXPORT_FORMATS)).min(1).optional(),
  assignedUserIds: z.array(z.string().uuid()).optional(),
  isActive: z.boolean().optional()
});

const customReportScheduleSchema = z.object({
  name: z.string().min(3),
  frequency: z.nativeEnum(CustomReportScheduleFrequency),
  datePreset: z.enum(CUSTOM_REPORT_SCHEDULE_DATE_PRESETS).default(CustomReportDatePreset.MTD),
  timeLabel: z.string().regex(/^\d{2}:\d{2}$/),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  timezone: z.string().min(3).default('Asia/Karachi'),
  exportFormats: z.array(z.enum(CUSTOM_REPORT_EXPORT_FORMATS)).min(1).default([...CUSTOM_REPORT_EXPORT_FORMATS]),
  deliveryChannels: z.array(z.enum(CUSTOM_REPORT_DELIVERY_CHANNELS)).default(['IN_APP']),
  recipientUserIds: z.array(z.string().uuid()).default([]),
  recipientContactIds: z.array(z.string().uuid()).default([]),
  isActive: z.boolean().optional()
});

const customReportScheduleUpdateSchema = z.object({
  name: z.string().min(3).optional(),
  frequency: z.nativeEnum(CustomReportScheduleFrequency).optional(),
  datePreset: z.enum(CUSTOM_REPORT_SCHEDULE_DATE_PRESETS).optional(),
  timeLabel: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  timezone: z.string().min(3).optional(),
  exportFormats: z.array(z.enum(CUSTOM_REPORT_EXPORT_FORMATS)).min(1).optional(),
  deliveryChannels: z.array(z.enum(CUSTOM_REPORT_DELIVERY_CHANNELS)).optional(),
  recipientUserIds: z.array(z.string().uuid()).optional(),
  recipientContactIds: z.array(z.string().uuid()).optional(),
  isActive: z.boolean().optional()
});

const customReportAdminPhoneUpdateSchema = z.object({
  phone: z.string().min(6)
});

const customReportAdminContactSchema = z.object({
  fullName: z.string().min(3),
  phone: z.string().min(6),
  notes: z.string().max(300).optional(),
  isActive: z.boolean().optional()
});

const customReportAdminContactUpdateSchema = z.object({
  fullName: z.string().min(3).optional(),
  phone: z.string().min(6).optional(),
  notes: z.string().max(300).optional(),
  isActive: z.boolean().optional()
});

const customReportWhatsAppTestSchema = z.object({
  adminContactId: z.string().uuid()
});

const customReportDeliveryChannelConfigSchema = z.object({
  whatsapp: z.object({
    apiBaseUrl: z.string().trim().url().or(z.literal('')).optional(),
    phoneNumberId: z.string().trim().optional(),
    token: z.string().trim().optional()
  }),
  email: z.object({
    host: z.string().trim().optional(),
    port: z.preprocess(
      (value) => {
        if (value === '' || value === undefined || value === null) {
          return null;
        }
        return value;
      },
      z.coerce.number().int().min(1).max(65535).nullable().optional()
    ),
    secure: z.boolean().optional(),
    user: z.string().trim().optional(),
    pass: z.string().trim().optional(),
    from: z.string().trim().optional()
  })
});

type ReportRoleKey = keyof typeof REPORT_ROLE_ACCESS;
type CustomReportFilterDefaults = z.infer<typeof customReportFilterDefaultsSchema>;
type CustomReportScheduleRecipientPolicyUser = {
  id: string;
  username: string;
  fullName: string;
  phone: string | null;
  isSystemAdmin: boolean;
  normalizedWhatsAppPhone: string | null;
  whatsappPhoneIssue: string | null;
};
type CustomReportScheduleRecipientPolicyContact = {
  id: string;
  fullName: string;
  phone: string;
  normalizedPhone: string;
  notes: string | null;
};

function assertSystemAdminReportControl(req: Request) {
  if (!req.user?.roles.includes('System Admin')) {
    throw new HttpError(403, 'Report generator is available only to System Admin.');
  }
}

function hasSystemAdminRole(roleNames: string[]) {
  return roleNames.some((roleName) => roleName.trim().toLowerCase() === 'system admin');
}

function serializeCustomReportLookupUser(user: {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  userRoles: Array<{ role: { name: string } }>;
}) {
  const roleNames = user.userRoles.map((entry) => entry.role.name);
  const normalizedWhatsAppPhone = normalizeWhatsAppPhoneNumber(user.phone);
  const isSystemAdmin = hasSystemAdminRole(roleNames);
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    roles: roleNames,
    isSystemAdmin,
    normalizedWhatsAppPhone,
    hasValidWhatsAppPhone: Boolean(normalizedWhatsAppPhone),
    whatsappPhoneIssue: getWhatsAppPhoneIssue(user.phone)
  };
}

function serializeCustomReportAdminContact(contact: {
  id: string;
  fullName: string;
  phone: string;
  normalizedPhone: string;
  isActive: boolean;
  notes: string | null;
  managedBy?: { id: string; username: string; fullName: string } | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: contact.id,
    fullName: contact.fullName,
    phone: contact.phone,
    normalizedPhone: contact.normalizedPhone,
    isActive: contact.isActive,
    notes: contact.notes,
    managedBy: contact.managedBy ?? null,
    createdAt: contact.createdAt,
    updatedAt: contact.updatedAt
  };
}

function uniqueNormalizedStrings(values: unknown) {
  if (!Array.isArray(values)) {
    return [] as string[];
  }

  return Array.from(
    new Set(
      values
        .map((value) => String(value ?? '').trim())
        .filter(Boolean)
    )
  );
}

function normalizeCustomReportColumnKeys(values: unknown) {
  return uniqueNormalizedStrings(values);
}

function normalizeCustomReportExportFormats(values: unknown): CustomReportExportFormat[] {
  const normalized = uniqueNormalizedStrings(values).filter((value): value is CustomReportExportFormat =>
    CUSTOM_REPORT_EXPORT_FORMATS.includes(value as CustomReportExportFormat)
  );
  return normalized.length ? normalized : [...CUSTOM_REPORT_EXPORT_FORMATS];
}

function normalizeScheduleExportFormats(values: unknown, deliveryChannels: string[]) {
  const formats = normalizeCustomReportExportFormats(values);
  if (deliveryChannels.includes('WHATSAPP') && !formats.includes('pdf')) {
    return [...formats, 'pdf'] as CustomReportExportFormat[];
  }
  return formats;
}

function normalizeCustomReportDeliveryChannels(values: unknown) {
  const normalized = uniqueNormalizedStrings(values).filter(
    (value): value is (typeof CUSTOM_REPORT_DELIVERY_CHANNELS)[number] =>
      CUSTOM_REPORT_DELIVERY_CHANNELS.includes(value as (typeof CUSTOM_REPORT_DELIVERY_CHANNELS)[number])
  );
  return normalized;
}

function normalizeCustomReportFilterDefaults(value: unknown): CustomReportFilterDefaults {
  const parsed = customReportFilterDefaultsSchema.parse(value ?? {});
  return Object.fromEntries(
    Object.entries(parsed).filter(([, nestedValue]) => {
      if (Array.isArray(nestedValue)) {
        return nestedValue.length > 0;
      }
      return nestedValue !== undefined && nestedValue !== null && nestedValue !== '';
    })
  ) as CustomReportFilterDefaults;
}

function normalizeCustomReportName(value: string) {
  return String(value ?? '').trim();
}

function normalizeCustomReportDescription(value: string | undefined) {
  const normalized = String(value ?? '').trim();
  return normalized.length ? normalized : null;
}

function normalizeCustomReportSectionKeys(values: unknown) {
  const normalized = uniqueNormalizedStrings(values);
  return normalized.filter((value): value is (typeof CUSTOM_REPORT_SECTION_KEYS)[number] =>
    CUSTOM_REPORT_SECTION_KEYS.includes(value as (typeof CUSTOM_REPORT_SECTION_KEYS)[number])
  );
}

function normalizeCustomReportHighlightRuleKeys(values: unknown) {
  const allowed = new Set(CUSTOM_REPORT_HIGHLIGHT_RULES.map((entry) => entry.value));
  return uniqueNormalizedStrings(values).filter((value) => allowed.has(value));
}

function parseCustomReportScheduleTime(value: string) {
  const [hourText, minuteText] = String(value).split(':');
  const hour = Number(hourText);
  const minute = Number(minuteText);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new HttpError(400, 'Enter a valid delivery time in HH:mm format.');
  }
  return { hour, minute };
}

async function assertCustomReportUsersExist(userIds: string[]) {
  const normalizedUserIds = uniqueNormalizedStrings(userIds);
  if (!normalizedUserIds.length) {
    return [] as string[];
  }

  const users = await prisma.user.findMany({
    where: { id: { in: normalizedUserIds } },
    select: { id: true }
  });
  const foundIds = new Set(users.map((entry) => entry.id));
  const missingId = normalizedUserIds.find((userId) => !foundIds.has(userId));
  if (missingId) {
    throw new HttpError(400, 'One or more selected users are no longer valid.');
  }
  return normalizedUserIds;
}

async function assertScheduleRecipientUsersExist(userIds: string[]) {
  const normalizedUserIds = uniqueNormalizedStrings(userIds);
  if (!normalizedUserIds.length) {
    return [] as CustomReportScheduleRecipientPolicyUser[];
  }

  const users = await prisma.user.findMany({
    where: {
      id: { in: normalizedUserIds },
      status: 'ACTIVE'
    },
    select: {
      id: true,
      username: true,
      fullName: true,
      phone: true,
      userRoles: {
        select: {
          role: {
            select: { name: true }
          }
        }
      }
    }
  });
  const serializedUsers = users.map((user) => {
    const roleNames = user.userRoles.map((entry) => entry.role.name);
    const normalizedWhatsAppPhone = normalizeWhatsAppPhoneNumber(user.phone);
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      phone: user.phone,
      isSystemAdmin: hasSystemAdminRole(roleNames),
      normalizedWhatsAppPhone,
      whatsappPhoneIssue: getWhatsAppPhoneIssue(user.phone)
    };
  });
  const foundIds = new Set(serializedUsers.map((entry) => entry.id));
  const missingId = normalizedUserIds.find((userId) => !foundIds.has(userId));
  if (missingId) {
    throw new HttpError(400, 'One or more selected recipients are no longer active users.');
  }

  const userById = new Map(serializedUsers.map((entry) => [entry.id, entry]));
  return normalizedUserIds.map((userId) => userById.get(userId)!);
}

async function assertScheduleRecipientContactsExist(contactIds: string[]) {
  const normalizedContactIds = Array.from(
    new Set(contactIds.map((contactId) => String(contactId ?? '').trim()).filter(Boolean))
  );
  if (!normalizedContactIds.length) {
    return [] as CustomReportScheduleRecipientPolicyContact[];
  }

  const contacts = await prisma.customReportAdminContact.findMany({
    where: {
      id: { in: normalizedContactIds },
      isActive: true
    },
    select: {
      id: true,
      fullName: true,
      phone: true,
      normalizedPhone: true,
      notes: true
    }
  });

  const foundIds = new Set(contacts.map((entry) => entry.id));
  const missingId = normalizedContactIds.find((contactId) => !foundIds.has(contactId));
  if (missingId) {
    throw new HttpError(400, 'One or more selected admin WhatsApp contacts are inactive or missing.');
  }

  const contactById = new Map(contacts.map((entry) => [entry.id, entry]));
  return normalizedContactIds.map((contactId) => contactById.get(contactId)!);
}

async function assertScheduleRecipientsAreAssignedUsers(definitionId: string, userIds: string[]) {
  if (!userIds.length) {
    return [];
  }

  const assignments = await prisma.customReportAssignment.findMany({
    where: { customReportDefinitionId: definitionId },
    select: { userId: true }
  });
  const assignedSet = new Set(assignments.map((entry) => entry.userId));
  const invalidRecipient = userIds.find((userId) => !assignedSet.has(userId));
  if (invalidRecipient) {
    throw new HttpError(400, 'Scheduled delivery recipients must already be assigned to this custom report.');
  }

  return userIds;
}

function assertWhatsAppSchedulePolicy(
  baseReportKey: string,
  deliveryChannels: string[],
  recipientContacts: CustomReportScheduleRecipientPolicyContact[]
) {
  if (!deliveryChannels.includes('WHATSAPP')) {
    return;
  }

  if (!isWhatsAppProfitReportKey(baseReportKey)) {
    throw new HttpError(400, 'WhatsApp delivery is limited to profit-focused reports only.');
  }

  if (!recipientContacts.length) {
    throw new HttpError(400, 'Select at least one validated admin WhatsApp contact for WhatsApp delivery.');
  }
}

function serializeCustomReportSchedule(schedule: {
  id: string;
  name: string;
  frequency: CustomReportScheduleFrequency;
  datePreset: CustomReportDatePreset;
  timeHour: number;
  timeMinute: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  timezone: string;
  exportFormats: string[];
  deliveryChannels: string[];
  isActive: boolean;
  lastRunKey: string | null;
  lastRunAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  recipients?: Array<{ user: { id: string; username: string; fullName: string } }>;
  contactRecipients?: Array<{
    adminContact: { id: string; fullName: string; phone: string; normalizedPhone: string };
  }>;
}) {
  return {
    id: schedule.id,
    name: schedule.name,
    frequency: schedule.frequency,
    datePreset: schedule.datePreset,
    timeLabel: `${String(schedule.timeHour).padStart(2, '0')}:${String(schedule.timeMinute).padStart(2, '0')}`,
    dayOfWeek: schedule.dayOfWeek,
    dayOfMonth: schedule.dayOfMonth,
    timezone: schedule.timezone,
    exportFormats: normalizeCustomReportExportFormats(schedule.exportFormats),
    deliveryChannels: normalizeCustomReportDeliveryChannels(schedule.deliveryChannels),
    isActive: schedule.isActive,
    lastRunKey: schedule.lastRunKey,
    lastRunAt: schedule.lastRunAt,
    createdAt: schedule.createdAt,
    updatedAt: schedule.updatedAt,
    recipientUsers: schedule.recipients?.map((entry) => entry.user) ?? [],
    recipientAdminContacts: schedule.contactRecipients?.map((entry) => entry.adminContact) ?? []
  };
}

function serializeCustomReportDeliveryForUser(deliveryRecipient: {
  viewedAt: Date | null;
  archivedAt: Date | null;
  customReportDelivery: {
    id: string;
    reportName: string;
    description: string | null;
    baseReportKey: string;
    columnKeys: string[];
    sectionKeys: string[];
    highlightRuleKeys: string[];
    filterDefaults: Prisma.JsonValue | null;
    exportFormats: string[];
    resolvedFrom: Date | null;
    resolvedTo: Date | null;
    deliveryLabel: string;
    deliveredAt: Date;
    snapshotMeta: Prisma.JsonValue | null;
    artifacts?: Array<{
      id: string;
      format: string;
      fileName: string;
      mimeType: string;
      fileSizeBytes: number | null;
      createdAt: Date;
    }>;
    dispatches?: Array<{
      channel: string;
      status: string;
      target: string | null;
      message: string | null;
      deliveredAt: Date | null;
      createdAt: Date;
    }>;
    contactDispatches?: Array<{
      channel: string;
      status: string;
      target: string | null;
      message: string | null;
      deliveredAt: Date | null;
      createdAt: Date;
      adminContact: { fullName: string };
    }>;
    customReportSchedule?: {
      id: string;
      name: string;
      frequency: CustomReportScheduleFrequency;
      datePreset: CustomReportDatePreset;
    } | null;
  };
}) {
  return {
    id: deliveryRecipient.customReportDelivery.id,
    reportName: deliveryRecipient.customReportDelivery.reportName,
    description: deliveryRecipient.customReportDelivery.description,
    baseReportKey: deliveryRecipient.customReportDelivery.baseReportKey,
    columnKeys: deliveryRecipient.customReportDelivery.columnKeys,
    sectionKeys: normalizeCustomReportSectionKeys(deliveryRecipient.customReportDelivery.sectionKeys),
    highlightRuleKeys: normalizeCustomReportHighlightRuleKeys(deliveryRecipient.customReportDelivery.highlightRuleKeys),
    filterDefaults: (deliveryRecipient.customReportDelivery.filterDefaults ?? {}) as CustomReportFilterDefaults,
    exportFormats: normalizeCustomReportExportFormats(deliveryRecipient.customReportDelivery.exportFormats),
    resolvedFrom: deliveryRecipient.customReportDelivery.resolvedFrom,
    resolvedTo: deliveryRecipient.customReportDelivery.resolvedTo,
    deliveryLabel: deliveryRecipient.customReportDelivery.deliveryLabel,
    deliveredAt: deliveryRecipient.customReportDelivery.deliveredAt,
    snapshotMeta: deliveryRecipient.customReportDelivery.snapshotMeta ?? null,
    artifacts:
      deliveryRecipient.customReportDelivery.artifacts?.map((artifact) => ({
        id: artifact.id,
        format: artifact.format,
        fileName: artifact.fileName,
        mimeType: artifact.mimeType,
        fileSizeBytes: artifact.fileSizeBytes,
        createdAt: artifact.createdAt
      })) ?? [],
    dispatches:
      [
        ...(deliveryRecipient.customReportDelivery.dispatches?.map((dispatch) => ({
          channel: dispatch.channel,
          status: dispatch.status,
          target: dispatch.target,
          message: dispatch.message,
          deliveredAt: dispatch.deliveredAt,
          createdAt: dispatch.createdAt
        })) ?? []),
        ...(deliveryRecipient.customReportDelivery.contactDispatches?.map((dispatch) => ({
          channel: dispatch.channel,
          status: dispatch.status,
          target: dispatch.target,
          message: dispatch.message
            ? `${dispatch.adminContact.fullName}: ${dispatch.message}`
            : dispatch.adminContact.fullName,
          deliveredAt: dispatch.deliveredAt,
          createdAt: dispatch.createdAt
        })) ?? [])
      ],
    viewedAt: deliveryRecipient.viewedAt,
    archivedAt: deliveryRecipient.archivedAt,
    schedule: deliveryRecipient.customReportDelivery.customReportSchedule
      ? {
          id: deliveryRecipient.customReportDelivery.customReportSchedule.id,
          name: deliveryRecipient.customReportDelivery.customReportSchedule.name,
          frequency: deliveryRecipient.customReportDelivery.customReportSchedule.frequency,
          datePreset: deliveryRecipient.customReportDelivery.customReportSchedule.datePreset
        }
      : null
  };
}

function serializeCustomReportDefinition(definition: {
  id: string;
  name: string;
  description: string | null;
  baseReportKey: string;
  columnKeys: string[];
  sectionKeys: string[];
  highlightRuleKeys: string[];
  filterDefaults: Prisma.JsonValue | null;
  exportFormats: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  createdBy?: { id: string; username: string; fullName: string } | null;
  updatedBy?: { id: string; username: string; fullName: string } | null;
  assignments?: Array<{ id: string; user: { id: string; username: string; fullName: string } }>;
  schedules?: Array<{
    id: string;
    name: string;
    frequency: CustomReportScheduleFrequency;
    datePreset: CustomReportDatePreset;
    timeHour: number;
    timeMinute: number;
    dayOfWeek: number | null;
    dayOfMonth: number | null;
    timezone: string;
    exportFormats: string[];
    deliveryChannels: string[];
    isActive: boolean;
    lastRunKey: string | null;
    lastRunAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    recipients?: Array<{ user: { id: string; username: string; fullName: string } }>;
    contactRecipients?: Array<{
      adminContact: { id: string; fullName: string; phone: string; normalizedPhone: string };
    }>;
  }>;
}) {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    baseReportKey: definition.baseReportKey,
    columnKeys: definition.columnKeys,
    sectionKeys: normalizeCustomReportSectionKeys(definition.sectionKeys),
    highlightRuleKeys: normalizeCustomReportHighlightRuleKeys(definition.highlightRuleKeys),
    filterDefaults: (definition.filterDefaults ?? {}) as CustomReportFilterDefaults,
    exportFormats: normalizeCustomReportExportFormats(definition.exportFormats),
    isActive: definition.isActive,
    createdAt: definition.createdAt,
    updatedAt: definition.updatedAt,
    createdBy: definition.createdBy ?? null,
    updatedBy: definition.updatedBy ?? null,
    assignedUsers: definition.assignments?.map((assignment) => assignment.user) ?? [],
    schedules: definition.schedules?.map((schedule) => serializeCustomReportSchedule(schedule)) ?? []
  };
}

function sanitizeCustomReportFilterDefaultsForUser(
  filterDefaults: CustomReportFilterDefaults,
  req: Request
): CustomReportFilterDefaults {
  if (req.user?.roles.includes('System Admin')) {
    return filterDefaults;
  }

  const allowedShopIds = new Set(req.user?.shopIds ?? []);
  if (!Array.isArray(filterDefaults.shopIds) || filterDefaults.shopIds.length === 0) {
    return filterDefaults;
  }

  const scopedShopIds = filterDefaults.shopIds.filter((shopId) => allowedShopIds.has(shopId));
  if (!scopedShopIds.length) {
    const nextFilters = { ...filterDefaults };
    delete nextFilters.shopIds;
    return nextFilters;
  }

  return {
    ...filterDefaults,
    shopIds: scopedShopIds
  };
}

const INBOUND_TXN_TYPES: InventoryTxnType[] = [
  InventoryTxnType.PURCHASE_IN,
  InventoryTxnType.PURCHASE_RECEIVE,
  InventoryTxnType.ADJUSTMENT_IN,
  InventoryTxnType.TRANSFER_IN,
  InventoryTxnType.INITIAL_STOCK,
  InventoryTxnType.RETURN_IN
] as const;

const OUTBOUND_TXN_TYPES: InventoryTxnType[] = [
  InventoryTxnType.SALE_OUT,
  InventoryTxnType.SERVICE_OUT,
  InventoryTxnType.ADJUSTMENT_OUT,
  InventoryTxnType.TRANSFER_OUT,
  InventoryTxnType.RETURN_OUT
] as const;

const STOCK_EDIT_TXN_TYPES: InventoryTxnType[] = [InventoryTxnType.ADJUSTMENT_IN, InventoryTxnType.ADJUSTMENT_OUT, InventoryTxnType.INITIAL_STOCK] as const;

function toNumber(value: unknown): number {
  return Number(value ?? 0);
}

function resolveRange(from?: string, to?: string, mode: 'month' | 'today' = 'month') {
  if (mode === 'today') {
    return {
      fromDate: from ? new Date(from) : dayjs().startOf('day').toDate(),
      toDate: to ? new Date(to) : dayjs().endOf('day').toDate()
    };
  }

  return {
    fromDate: from ? new Date(from) : dayjs().startOf('month').toDate(),
    toDate: to ? new Date(to) : dayjs().endOf('month').toDate()
  };
}

const DEFAULT_PAGED_REPORT_SIZE = 100;
const MAX_PAGED_REPORT_SIZE = 250;

function resolvePagedReportWindow(page?: number, pageSize?: number, totalRows = 0) {
  const normalizedPageSize = Math.max(25, Math.min(Number(pageSize ?? DEFAULT_PAGED_REPORT_SIZE), MAX_PAGED_REPORT_SIZE));
  const totalPages = Math.max(1, Math.ceil(totalRows / normalizedPageSize));
  const normalizedPage = Math.max(1, Math.min(Number(page ?? 1), totalPages));
  const offset = (normalizedPage - 1) * normalizedPageSize;
  return {
    page: normalizedPage,
    pageSize: normalizedPageSize,
    totalRows,
    totalPages,
    offset
  };
}

function getInventoryDirection(txnType: InventoryTxnType): 'IN' | 'OUT' {
  return INBOUND_TXN_TYPES.includes(txnType) ? 'IN' : 'OUT';
}

function getInventorySignedDelta(txnType: InventoryTxnType, quantity: number): number {
  return getInventoryDirection(txnType) === 'IN' ? quantity : -quantity;
}

function containsTyreText(value: string | null | undefined): boolean {
  const normalized = (value ?? '').toLowerCase();
  return normalized.includes('tyre') || normalized.includes('tire');
}

function isTyrePart(part: { name?: string | null; code?: string | null; category?: { name?: string | null } | null }): boolean {
  return containsTyreText(part.name) || containsTyreText(part.code) || containsTyreText(part.category?.name);
}

function getCustomerLabel(customer: { code?: string | null; fullName?: string | null } | null | undefined): string {
  if (!customer) {
    return 'Walk-in';
  }
  if (customer.code && customer.fullName) {
    return `${customer.code} - ${customer.fullName}`;
  }
  return customer.fullName ?? customer.code ?? 'Walk-in';
}

function getUserLabel(user: { fullName?: string | null; username?: string | null } | null | undefined): string {
  if (!user) {
    return '-';
  }
  return user.fullName ?? user.username ?? '-';
}

function getPartLabel(part: { code?: string | null; name?: string | null } | null | undefined): string {
  if (!part) {
    return '-';
  }
  if (part.code && part.name) {
    return `${part.code} - ${part.name}`;
  }
  return part.name ?? part.code ?? '-';
}

function keywordMatches(value: string | null | undefined, keywords: string[]): boolean {
  const normalized = (value ?? '').toLowerCase();
  return keywords.some((keyword) => normalized.includes(keyword.toLowerCase()));
}

function getJobEndDate(job: {
  closedAt?: Date | null;
  completedAt?: Date | null;
  inspectionDoneAt?: Date | null;
  inspectionAt?: Date | null;
  updatedAt?: Date | null;
  openedAt: Date;
}): Date {
  return job.closedAt ?? job.completedAt ?? job.inspectionDoneAt ?? job.inspectionAt ?? job.updatedAt ?? job.openedAt;
}

function getElapsedMinutes(job: {
  openedAt: Date;
  closedAt?: Date | null;
  completedAt?: Date | null;
  inspectionDoneAt?: Date | null;
  inspectionAt?: Date | null;
  updatedAt?: Date | null;
}): number {
  return Math.max(dayjs(getJobEndDate(job)).diff(dayjs(job.openedAt), 'minute'), 0);
}

async function resolveReportShopIds(req: Request, shopId?: string, shopIds?: string[]): Promise<string[]> {
  const requestedShopIds = Array.from(new Set((shopIds ?? []).filter(Boolean)));

  if (requestedShopIds.length > 0) {
    if (!req.user?.roles.includes('System Admin')) {
      if (requestedShopIds.length > 1) {
        throw new HttpError(403, 'Multi-shop reports are available only to System Admin');
      }
      requestedShopIds.forEach((id) => assertShopAccess(req, id));
    }
    return requestedShopIds;
  }

  if (shopId) {
    assertShopAccess(req, shopId);
    return [shopId];
  }

  if (!req.user?.roles.includes('System Admin')) {
    throw new HttpError(400, 'Shop is required');
  }

  const shops = await prisma.shop.findMany({ select: { id: true } });
  return shops.map((shop) => shop.id);
}

function getShopLabel(shop: { code?: string | null; name?: string | null } | null | undefined): string {
  if (!shop) {
    return '-';
  }
  if (shop.code && shop.name) {
    return `${shop.code} - ${shop.name}`;
  }
  return shop.name ?? shop.code ?? '-';
}

function isLedgerPaymentSource(source: FinancialSource): boolean {
  return source !== FinancialSource.TREASURY && source !== FinancialSource.OTHER;
}

function getPhaseMinutes(start?: Date | null, end?: Date | null): number {
  if (!start) {
    return 0;
  }
  return Math.max(dayjs(end ?? new Date()).diff(dayjs(start), 'minute'), 0);
}

function formatPlatformLabel(platformNo?: number | null, platformName?: string | null): string {
  if (!platformNo) {
    return '-';
  }
  return platformName ? `P-${String(platformNo).padStart(2, '0')} - ${platformName}` : `P-${String(platformNo).padStart(2, '0')}`;
}

function getEffectiveJobPlatformLabel(job: {
  platform?: { platformNo?: number | null; name?: string | null } | null;
  previousPlatform?: { platformNo?: number | null; name?: string | null } | null;
  sale?: { servicePlatformNoSnapshot?: number | null; servicePlatformNameSnapshot?: string | null } | null;
}): string {
  if (job.platform?.platformNo) {
    return formatPlatformLabel(job.platform.platformNo, job.platform.name);
  }
  if (job.previousPlatform?.platformNo) {
    return formatPlatformLabel(job.previousPlatform.platformNo, job.previousPlatform.name);
  }
  if (job.sale?.servicePlatformNoSnapshot) {
    return formatPlatformLabel(job.sale.servicePlatformNoSnapshot, job.sale.servicePlatformNameSnapshot);
  }
  return '-';
}

function getEffectiveSalePlatformLabel(sale: {
  servicePlatformNoSnapshot?: number | null;
  servicePlatformNameSnapshot?: string | null;
  serviceJob?: {
    platform?: { platformNo?: number | null; name?: string | null } | null;
    previousPlatform?: { platformNo?: number | null; name?: string | null } | null;
  } | null;
}): string {
  if (sale.servicePlatformNoSnapshot) {
    return formatPlatformLabel(sale.servicePlatformNoSnapshot, sale.servicePlatformNameSnapshot);
  }
  if (sale.serviceJob?.platform?.platformNo) {
    return formatPlatformLabel(sale.serviceJob.platform.platformNo, sale.serviceJob.platform.name);
  }
  if (sale.serviceJob?.previousPlatform?.platformNo) {
    return formatPlatformLabel(sale.serviceJob.previousPlatform.platformNo, sale.serviceJob.previousPlatform.name);
  }
  return '-';
}

async function loadServiceJobsForReport(params: {
  shopId: string;
  fromDate: Date;
  toDate: Date;
  customerId?: string;
  serviceTypeId?: string;
  employeeId?: string;
  status?: ServiceJobStatus;
}) {
  return prisma.serviceJob.findMany({
    where: {
      shopId: params.shopId,
      openedAt: { gte: params.fromDate, lte: params.toDate },
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(params.serviceTypeId ? { serviceTypeId: params.serviceTypeId } : {}),
      ...(params.employeeId ? { assignedToId: params.employeeId } : {}),
      ...(params.status ? { status: params.status } : {})
    },
    include: {
      customer: true,
      serviceType: true,
      assignedTo: true,
      platform: true,
      previousPlatform: true,
      sale: true,
      items: { include: { part: true } }
    },
    orderBy: { openedAt: 'desc' }
  });
}

async function loadServiceSalesForReport(params: {
  shopId: string;
  fromDate: Date;
  toDate: Date;
  customerId?: string;
  serviceTypeId?: string;
  employeeId?: string;
  status?: ServiceJobStatus;
}) {
  const serviceJobFilter: Prisma.ServiceJobWhereInput = {
    ...(params.serviceTypeId ? { serviceTypeId: params.serviceTypeId } : {}),
    ...(params.employeeId ? { assignedToId: params.employeeId } : {}),
    ...(params.status ? { status: params.status } : {})
  };
  return prisma.sale.findMany({
    where: {
      shopId: params.shopId,
      serviceJobId: { not: null },
      saleDate: { gte: params.fromDate, lte: params.toDate },
      ...(params.customerId ? { customerId: params.customerId } : {}),
      ...(Object.keys(serviceJobFilter).length ? { serviceJob: { is: serviceJobFilter } } : {})
    },
    include: {
      customer: true,
      serviceJob: {
        include: {
          platform: true,
          previousPlatform: true,
          assignedTo: true,
          serviceType: true
        }
      },
      items: { include: { part: true } }
    },
    orderBy: { saleDate: 'desc' }
  });
}

function assertReportRole(req: Request, reportKey: ReportRoleKey): void {
  const roles = req.user?.roles ?? [];
  if (canAccessReportByRole(roles, reportKey) && hasReportAccess(req.user?.reportAccess, reportKey)) {
    return;
  }

  throw new HttpError(403, `Report access denied for ${reportKey} report`);
}

function canAccessCustomReportDefinition(req: Request, baseReportKey: string): baseReportKey is ReportRoleKey {
  if (!(baseReportKey in REPORT_ROLE_ACCESS)) {
    return false;
  }

  const reportKey = baseReportKey as ReportRoleKey;
  return canAccessReportByRole(req.user?.roles ?? [], reportKey) && hasReportAccess(req.user?.reportAccess, reportKey);
}

export const reportsRouter = Router();
reportsRouter.use(authRequired, requirePermission(PERMISSIONS.REPORT_VIEW));

reportsRouter.get(
  '/custom-definitions',
  asyncHandler(async (req, res) => {
    const userId = req.user!.id;
    const definitions = await prisma.customReportDefinition.findMany({
      where: {
        isActive: true,
        assignments: {
          some: {
            userId
          }
        }
      },
      include: {
        assignments: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        }
      },
      orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }]
    });

    const visibleDefinitions = definitions
      .filter((definition) => canAccessCustomReportDefinition(req, definition.baseReportKey))
      .map((definition) => {
        const serialized = serializeCustomReportDefinition(definition);
        return {
          ...serialized,
          filterDefaults: sanitizeCustomReportFilterDefaultsForUser(serialized.filterDefaults, req),
          assignedUsers: undefined
        };
      });

    res.json(visibleDefinitions);
  })
);

reportsRouter.get(
  '/custom-definitions/admin',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const definitions = await prisma.customReportDefinition.findMany({
      include: {
        createdBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        updatedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        schedules: {
          include: {
            recipients: {
              include: {
                user: {
                  select: {
                    id: true,
                    username: true,
                    fullName: true
                  }
                }
              }
            },
            contactRecipients: {
              include: {
                adminContact: {
                  select: { id: true, fullName: true, phone: true, normalizedPhone: true }
                }
              }
            }
          },
          orderBy: [{ createdAt: 'desc' }]
        },
        assignments: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          }
        }
      },
      orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }]
    });

    res.json(definitions.map((definition) => serializeCustomReportDefinition(definition)));
  })
);

reportsRouter.get(
  '/custom-definitions/lookups',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const [shopsData, categoriesData, partsData, serviceTypesData, platformsData, customersData, suppliersData, employeesData, accountHeadsData, usersData, adminContactsData] =
      await Promise.all([
        prisma.shop.findMany({
          where: { isActive: true },
          select: { id: true, code: true, name: true },
          orderBy: [{ code: 'asc' }]
        }),
        prisma.partCategory.findMany({
          select: {
            id: true,
            name: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { name: 'asc' }]
        }),
        prisma.part.findMany({
          where: { isArchived: false },
          select: {
            id: true,
            code: true,
            name: true,
            shopId: true,
            categoryId: true,
            shop: { select: { code: true, name: true } },
            category: { select: { name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { code: 'asc' }]
        }),
        prisma.serviceType.findMany({
          where: { isActive: true },
          select: {
            id: true,
            name: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { name: 'asc' }]
        }),
        prisma.servicePlatform.findMany({
          select: {
            id: true,
            name: true,
            platformNo: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { platformNo: 'asc' }]
        }),
        prisma.customer.findMany({
          where: { isArchived: false },
          select: {
            id: true,
            code: true,
            fullName: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { code: 'asc' }]
        }),
        prisma.supplier.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { code: 'asc' }]
        }),
        prisma.employee.findMany({
          where: { isActive: true },
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            shopId: true,
            department: true,
            designation: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { employeeNo: 'asc' }]
        }),
        prisma.accountHead.findMany({
          select: {
            id: true,
            code: true,
            name: true,
            type: true,
            shopId: true,
            shop: { select: { code: true, name: true } }
          },
          orderBy: [{ shop: { code: 'asc' } }, { code: 'asc' }]
        }),
        prisma.user.findMany({
          where: { status: 'ACTIVE' },
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
            phone: true,
            userRoles: {
              select: {
                role: {
                  select: { name: true }
                }
              }
            }
          },
          orderBy: [{ fullName: 'asc' }]
        }),
        prisma.customReportAdminContact.findMany({
          include: {
            managedBy: {
              select: {
                id: true,
                username: true,
                fullName: true
              }
            }
          },
          orderBy: [{ fullName: 'asc' }]
        })
      ]);

    res.json({
      shops: shopsData,
      categories: categoriesData,
      parts: partsData,
      serviceTypes: serviceTypesData,
      platforms: platformsData,
      customers: customersData,
      suppliers: suppliersData,
      employees: employeesData,
      accountHeads: accountHeadsData,
      users: usersData.map((user) => serializeCustomReportLookupUser(user)),
      adminContacts: adminContactsData.map((contact) => serializeCustomReportAdminContact(contact))
    });
  })
);

reportsRouter.post(
  '/custom-delivery-admin-contacts',
  validateBody(customReportAdminContactSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const normalizedPhone = normalizeWhatsAppPhoneNumber(req.body.phone);
    if (!normalizedPhone) {
      throw new HttpError(400, getWhatsAppPhoneIssue(req.body.phone) ?? 'Enter a valid WhatsApp-ready phone number.');
    }

    const created = await prisma.$transaction(async (tx) => {
      const contact = await tx.customReportAdminContact.create({
        data: {
          fullName: String(req.body.fullName).trim(),
          phone: String(req.body.phone).trim(),
          normalizedPhone,
          notes: req.body.notes ? String(req.body.notes).trim() : null,
          isActive: req.body.isActive ?? true,
          managedById: req.user?.id ?? null
        },
        include: {
          managedBy: {
            select: { id: true, username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_ADMIN_CONTACT_CREATED',
        entity: 'CustomReportAdminContact',
        entityId: contact.id,
        details: {
          summary: 'Created admin WhatsApp report contact.',
          fullName: contact.fullName,
          normalizedPhone: contact.normalizedPhone
        }
      });

      return contact;
    });

    res.status(201).json(serializeCustomReportAdminContact(created));
  })
);

reportsRouter.patch(
  '/custom-delivery-admin-contacts/:id',
  validateBody(customReportAdminContactUpdateSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const existing = await prisma.customReportAdminContact.findUnique({
      where: { id: req.params.id }
    });
    if (!existing) {
      throw new HttpError(404, 'Admin WhatsApp contact not found.');
    }

    const nextPhoneRaw = req.body.phone !== undefined ? String(req.body.phone).trim() : existing.phone;
    const normalizedPhone = normalizeWhatsAppPhoneNumber(nextPhoneRaw);
    if (!normalizedPhone) {
      throw new HttpError(400, getWhatsAppPhoneIssue(nextPhoneRaw) ?? 'Enter a valid WhatsApp-ready phone number.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const contact = await tx.customReportAdminContact.update({
        where: { id: existing.id },
        data: {
          fullName: req.body.fullName !== undefined ? String(req.body.fullName).trim() : existing.fullName,
          phone: nextPhoneRaw,
          normalizedPhone,
          notes: req.body.notes !== undefined ? (req.body.notes ? String(req.body.notes).trim() : null) : existing.notes,
          isActive: req.body.isActive ?? existing.isActive,
          managedById: req.user?.id ?? existing.managedById
        },
        include: {
          managedBy: {
            select: { id: true, username: true, fullName: true }
          }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_ADMIN_CONTACT_UPDATED',
        entity: 'CustomReportAdminContact',
        entityId: contact.id,
        details: {
          summary: 'Updated admin WhatsApp report contact.',
          fullName: contact.fullName,
          normalizedPhone: contact.normalizedPhone,
          isActive: contact.isActive
        }
      });

      return contact;
    });

    res.json(serializeCustomReportAdminContact(updated));
  })
);

reportsRouter.delete(
  '/custom-delivery-admin-contacts/:id',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const existing = await prisma.customReportAdminContact.findUnique({
      where: { id: req.params.id },
      select: { id: true, fullName: true }
    });
    if (!existing) {
      throw new HttpError(404, 'Admin WhatsApp contact not found.');
    }

    await prisma.$transaction(async (tx) => {
      await tx.customReportScheduleContactRecipient.deleteMany({
        where: { adminContactId: existing.id }
      });
      await tx.customReportAdminContact.delete({
        where: { id: existing.id }
      });
      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_ADMIN_CONTACT_DELETED',
        entity: 'CustomReportAdminContact',
        entityId: existing.id,
        details: {
          summary: 'Deleted admin WhatsApp report contact.',
          fullName: existing.fullName
        }
      });
    });

    res.json({ ok: true });
  })
);

reportsRouter.get(
  '/custom-delivery-config-status',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    res.json(await getReportDeliveryChannelConfigStatus());
  })
);

reportsRouter.get(
  '/custom-delivery-config',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    res.json(await getEditableReportDeliveryChannelConfig());
  })
);

reportsRouter.put(
  '/custom-delivery-config',
  validateBody(customReportDeliveryChannelConfigSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const payload = req.body as z.infer<typeof customReportDeliveryChannelConfigSchema>;
    await prisma.$transaction(async (tx) => {
      await upsertReportDeliveryChannelConfig(
        {
          whatsapp: {
            apiBaseUrl: payload.whatsapp.apiBaseUrl || null,
            phoneNumberId: payload.whatsapp.phoneNumberId || null,
            token: payload.whatsapp.token || null
          },
          email: {
            host: payload.email.host || null,
            port: payload.email.port ?? null,
            secure: payload.email.secure ?? false,
            user: payload.email.user || null,
            pass: payload.email.pass || null,
            from: payload.email.from || null
          }
        },
        tx
      );

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_DELIVERY_CONFIG_UPDATED',
        entity: 'IntegrationConfig',
        entityId: 'REPORT_DELIVERY_CHANNELS',
        details: {
          summary: 'Updated report delivery channel setup.',
          whatsapp: {
            apiBaseUrl: payload.whatsapp.apiBaseUrl || null,
            phoneNumberIdPresent: Boolean(payload.whatsapp.phoneNumberId),
            tokenUpdated: Boolean(payload.whatsapp.token)
          },
          email: {
            hostPresent: Boolean(payload.email.host),
            port: payload.email.port ?? null,
            secure: payload.email.secure ?? false,
            userPresent: Boolean(payload.email.user),
            passwordUpdated: Boolean(payload.email.pass),
            fromPresent: Boolean(payload.email.from)
          }
        }
      });
    });

    res.json({
      ok: true,
      status: await getReportDeliveryChannelConfigStatus(),
      config: await getEditableReportDeliveryChannelConfig()
    });
  })
);

reportsRouter.patch(
  '/custom-delivery-admin-users/:id/phone',
  validateBody(customReportAdminPhoneUpdateSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const existingUser = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        username: true,
        fullName: true,
        email: true,
        phone: true,
        userRoles: {
          select: {
            role: {
              select: { name: true }
            }
          }
        }
      }
    });

    if (!existingUser) {
      throw new HttpError(404, 'Admin user not found.');
    }

    if (!hasSystemAdminRole(existingUser.userRoles.map((entry) => entry.role.name))) {
      throw new HttpError(400, 'Only System Admin users can be prepared for WhatsApp delivery.');
    }

    const normalizedPhoneInput = String(req.body.phone ?? '').trim();
    const updatedUser = await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: existingUser.id },
        data: {
          phone: normalizedPhoneInput
        },
        select: {
          id: true,
          username: true,
          fullName: true,
          email: true,
          phone: true,
          userRoles: {
            select: {
              role: {
                select: { name: true }
              }
            }
          }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_ADMIN_PHONE_UPDATED',
        entity: 'User',
        entityId: user.id,
        details: {
          summary: 'Updated admin WhatsApp delivery phone number.',
          username: user.username,
          phone: user.phone
        }
      });

      return user;
    });

    res.json(serializeCustomReportLookupUser(updatedUser));
  })
);

reportsRouter.post(
  '/custom-delivery-whatsapp-test',
  validateBody(customReportWhatsAppTestSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);

    const contact = await prisma.customReportAdminContact.findUnique({
      where: { id: req.body.adminContactId },
      select: {
        id: true,
        fullName: true,
        phone: true,
        normalizedPhone: true,
        isActive: true
      }
    });

    if (!contact || !contact.isActive) {
      throw new HttpError(404, 'Admin WhatsApp contact not found.');
    }

    const configStatus = await getReportDeliveryChannelConfigStatus();
    if (!configStatus.whatsapp.configured) {
      throw new HttpError(400, 'WhatsApp Cloud API is not configured yet.');
    }

    const result = await sendWhatsAppTestDocument({
      fullName: contact.fullName,
      phone: contact.normalizedPhone
    });

    res.json({
      ok: true,
      target: result.target,
      message: result.message,
      deliveredAt: result.deliveredAt
    });
  })
);

reportsRouter.post(
  '/custom-definitions',
  validateBody(customReportDefinitionSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    if (!(req.body.baseReportKey in REPORT_ROLE_ACCESS)) {
      throw new HttpError(400, 'Select a valid base report first.');
    }

    const baseReportKey = req.body.baseReportKey as ReportRoleKey;
    const name = normalizeCustomReportName(req.body.name);
    const description = normalizeCustomReportDescription(req.body.description);
    const columnKeys = normalizeCustomReportColumnKeys(req.body.columnKeys);
    const sectionKeys = normalizeCustomReportSectionKeys(req.body.sectionKeys);
    const highlightRuleKeys = normalizeCustomReportHighlightRuleKeys(req.body.highlightRuleKeys);
    const filterDefaults = normalizeCustomReportFilterDefaults(req.body.filterDefaults);
    const exportFormats = normalizeCustomReportExportFormats(req.body.exportFormats);
    const assignedUserIds = await assertCustomReportUsersExist(req.body.assignedUserIds);

    const existing = await prisma.customReportDefinition.findFirst({
      where: {
        name: { equals: name, mode: 'insensitive' },
        baseReportKey
      },
      select: { id: true }
    });
    if (existing) {
      throw new HttpError(409, 'A custom report with this name already exists for the selected base report.');
    }

    const definition = await prisma.$transaction(async (tx) => {
      const created = await tx.customReportDefinition.create({
        data: {
          name,
          description,
          baseReportKey,
          columnKeys,
          sectionKeys,
          highlightRuleKeys,
          filterDefaults,
          exportFormats,
          isActive: req.body.isActive ?? true,
          createdById: req.user!.id,
          updatedById: req.user!.id,
          assignments: assignedUserIds.length
            ? {
                createMany: {
                  data: assignedUserIds.map((userId) => ({ userId }))
                }
              }
            : undefined
        },
        include: {
          createdBy: {
            select: { id: true, username: true, fullName: true }
          },
          updatedBy: {
            select: { id: true, username: true, fullName: true }
          },
          schedules: {
            include: {
              recipients: {
                include: {
                  user: {
                    select: { id: true, username: true, fullName: true }
                  }
                }
              },
              contactRecipients: {
                include: {
                  adminContact: {
                    select: { id: true, fullName: true, phone: true, normalizedPhone: true }
                  }
                }
              }
            }
          },
          assignments: {
            include: {
              user: {
                select: { id: true, username: true, fullName: true }
              }
            }
          }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_CREATED',
        entity: 'CustomReportDefinition',
        entityId: created.id,
        details: {
          summary: 'Created custom report definition.',
          name,
          baseReportKey,
          sectionKeys,
          highlightRuleKeys,
          exportFormats,
          assignedUserIds
        }
      });

      return created;
    });

    res.status(201).json(serializeCustomReportDefinition(definition));
  })
);

reportsRouter.patch(
  '/custom-definitions/:id',
  validateBody(customReportDefinitionUpdateSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const definitionId = req.params.id;
    const existing = await prisma.customReportDefinition.findUnique({
      where: { id: definitionId },
      include: {
        assignments: { select: { userId: true } }
      }
    });
    if (!existing) {
      throw new HttpError(404, 'Custom report not found.');
    }

    const nextBaseReportKey = (req.body.baseReportKey ?? existing.baseReportKey) as string;
    if (!(nextBaseReportKey in REPORT_ROLE_ACCESS)) {
      throw new HttpError(400, 'Select a valid base report first.');
    }

    const name = req.body.name !== undefined ? normalizeCustomReportName(req.body.name) : existing.name;
    const description = req.body.description !== undefined ? normalizeCustomReportDescription(req.body.description) : existing.description;
    const columnKeys = req.body.columnKeys !== undefined ? normalizeCustomReportColumnKeys(req.body.columnKeys) : existing.columnKeys;
    const sectionKeys = req.body.sectionKeys !== undefined ? normalizeCustomReportSectionKeys(req.body.sectionKeys) : existing.sectionKeys;
    const highlightRuleKeys =
      req.body.highlightRuleKeys !== undefined
        ? normalizeCustomReportHighlightRuleKeys(req.body.highlightRuleKeys)
        : existing.highlightRuleKeys;
    const filterDefaults = req.body.filterDefaults !== undefined
      ? normalizeCustomReportFilterDefaults(req.body.filterDefaults)
      : normalizeCustomReportFilterDefaults(existing.filterDefaults);
    const exportFormats = req.body.exportFormats !== undefined
      ? normalizeCustomReportExportFormats(req.body.exportFormats)
      : normalizeCustomReportExportFormats(existing.exportFormats);
    const assignedUserIds = req.body.assignedUserIds !== undefined
      ? await assertCustomReportUsersExist(req.body.assignedUserIds)
      : existing.assignments.map((assignment) => assignment.userId);

    const duplicate = await prisma.customReportDefinition.findFirst({
      where: {
        id: { not: definitionId },
        name: { equals: name, mode: 'insensitive' },
        baseReportKey: nextBaseReportKey
      },
      select: { id: true }
    });
    if (duplicate) {
      throw new HttpError(409, 'A custom report with this name already exists for the selected base report.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.customReportAssignment.deleteMany({
        where: { customReportDefinitionId: definitionId }
      });

      const nextDefinition = await tx.customReportDefinition.update({
        where: { id: definitionId },
        data: {
          name,
          description,
          baseReportKey: nextBaseReportKey,
          columnKeys,
          sectionKeys,
          highlightRuleKeys,
          filterDefaults,
          exportFormats,
          isActive: req.body.isActive ?? existing.isActive,
          updatedById: req.user!.id,
          assignments: assignedUserIds.length
            ? {
                createMany: {
                  data: assignedUserIds.map((userId) => ({ userId }))
                }
              }
            : undefined
        },
        include: {
          createdBy: {
            select: { id: true, username: true, fullName: true }
          },
          updatedBy: {
            select: { id: true, username: true, fullName: true }
          },
          schedules: {
            include: {
              recipients: {
                include: {
                  user: {
                    select: { id: true, username: true, fullName: true }
                  }
                }
              },
              contactRecipients: {
                include: {
                  adminContact: {
                    select: { id: true, fullName: true, phone: true, normalizedPhone: true }
                  }
                }
              }
            }
          },
          assignments: {
            include: {
              user: {
                select: { id: true, username: true, fullName: true }
              }
            }
          }
        }
      });

      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_UPDATED',
        entity: 'CustomReportDefinition',
        entityId: definitionId,
        details: {
          summary: 'Updated custom report definition.',
          name,
          baseReportKey: nextBaseReportKey,
          sectionKeys,
          highlightRuleKeys,
          exportFormats,
          assignedUserIds
        }
      });

      return nextDefinition;
    });

    res.json(serializeCustomReportDefinition(updated));
  })
);

reportsRouter.delete(
  '/custom-definitions/:id',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const definition = await prisma.customReportDefinition.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        name: true,
        baseReportKey: true
      }
    });
    if (!definition) {
      throw new HttpError(404, 'Custom report not found.');
    }

    await prisma.$transaction(async (tx) => {
      await audit(tx, {
        userId: req.user?.id,
        action: 'CUSTOM_REPORT_DELETED',
        entity: 'CustomReportDefinition',
        entityId: definition.id,
        details: {
          summary: 'Deleted custom report definition.',
          name: definition.name,
          baseReportKey: definition.baseReportKey
        }
      });

      await tx.customReportDefinition.delete({
        where: { id: definition.id }
      });
    });

    res.json({ ok: true });
  })
);

reportsRouter.post(
  '/custom-definitions/:id/schedules',
  validateBody(customReportScheduleSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const definition = await prisma.customReportDefinition.findUnique({
      where: { id: req.params.id },
      include: {
        assignments: { select: { userId: true } }
      }
    });
    if (!definition) {
      throw new HttpError(404, 'Custom report not found.');
    }

    const recipientUsers = await assertScheduleRecipientUsersExist(req.body.recipientUserIds);
    const recipientUserIds = recipientUsers.map((entry) => entry.id);
    const recipientContacts = await assertScheduleRecipientContactsExist(req.body.recipientContactIds);
    const recipientContactIds = recipientContacts.map((entry) => entry.id);
    await assertScheduleRecipientsAreAssignedUsers(definition.id, recipientUserIds);
    const deliveryChannels = normalizeCustomReportDeliveryChannels(req.body.deliveryChannels);
    const exportFormats = normalizeScheduleExportFormats(req.body.exportFormats, deliveryChannels);
    assertWhatsAppSchedulePolicy(definition.baseReportKey, deliveryChannels, recipientContacts);
    if (deliveryChannels.includes('IN_APP') && !recipientUserIds.length) {
      throw new HttpError(400, 'Select at least one assigned user for in-app delivery.');
    }
    const { hour, minute } = parseCustomReportScheduleTime(req.body.timeLabel);
    if (req.body.frequency === 'WEEKLY' && req.body.dayOfWeek === undefined) {
      throw new HttpError(400, 'Select a weekday for weekly delivery.');
    }
    if (req.body.frequency === 'MONTHLY' && req.body.dayOfMonth === undefined) {
      throw new HttpError(400, 'Select a day of month for monthly delivery.');
    }

    const created = await prisma.customReportSchedule.create({
      data: {
        customReportDefinitionId: definition.id,
        name: String(req.body.name).trim(),
        frequency: req.body.frequency,
        datePreset: req.body.datePreset,
        timeHour: hour,
        timeMinute: minute,
        dayOfWeek: req.body.frequency === 'WEEKLY' ? req.body.dayOfWeek ?? null : null,
        dayOfMonth: req.body.frequency === 'MONTHLY' ? req.body.dayOfMonth ?? null : null,
        timezone: req.body.timezone,
        exportFormats,
        deliveryChannels,
        isActive: req.body.isActive ?? true,
        recipients: recipientUserIds.length
          ? {
              createMany: {
                data: recipientUserIds.map((userId) => ({ userId }))
              }
            }
          : undefined,
        contactRecipients: recipientContactIds.length
          ? {
              createMany: {
                data: recipientContactIds.map((adminContactId) => ({ adminContactId }))
              }
            }
          : undefined
      },
      include: {
        recipients: {
          include: {
            user: {
              select: { id: true, username: true, fullName: true }
            }
          }
        },
        contactRecipients: {
          include: {
            adminContact: {
              select: { id: true, fullName: true, phone: true, normalizedPhone: true }
            }
          }
        }
      }
    });

    res.status(201).json(serializeCustomReportSchedule(created));
  })
);

reportsRouter.patch(
  '/custom-schedules/:id',
  validateBody(customReportScheduleUpdateSchema),
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const schedule = await prisma.customReportSchedule.findUnique({
      where: { id: req.params.id },
      include: {
        recipients: { select: { userId: true } },
        contactRecipients: { select: { adminContactId: true } },
        customReportDefinition: {
          select: { baseReportKey: true }
        }
      }
    });
    if (!schedule) {
      throw new HttpError(404, 'Delivery schedule not found.');
    }

    const frequency = req.body.frequency ?? schedule.frequency;
    const recipientUsers =
      req.body.recipientUserIds !== undefined
        ? await assertScheduleRecipientUsersExist(req.body.recipientUserIds)
        : await assertScheduleRecipientUsersExist(schedule.recipients.map((entry) => entry.userId));
    const recipientUserIds = recipientUsers.map((entry) => entry.id);
    const recipientContacts =
      req.body.recipientContactIds !== undefined
        ? await assertScheduleRecipientContactsExist(req.body.recipientContactIds)
        : await assertScheduleRecipientContactsExist(schedule.contactRecipients.map((entry) => entry.adminContactId));
    const recipientContactIds = recipientContacts.map((entry) => entry.id);
    await assertScheduleRecipientsAreAssignedUsers(schedule.customReportDefinitionId, recipientUserIds);
    const deliveryChannels =
      req.body.deliveryChannels !== undefined
        ? normalizeCustomReportDeliveryChannels(req.body.deliveryChannels)
        : normalizeCustomReportDeliveryChannels(schedule.deliveryChannels);
    const exportFormats =
      req.body.exportFormats !== undefined
        ? normalizeScheduleExportFormats(req.body.exportFormats, deliveryChannels)
        : normalizeScheduleExportFormats(schedule.exportFormats, deliveryChannels);
    assertWhatsAppSchedulePolicy(schedule.customReportDefinition.baseReportKey, deliveryChannels, recipientContacts);
    if (deliveryChannels.includes('IN_APP') && !recipientUserIds.length) {
      throw new HttpError(400, 'Select at least one assigned user for in-app delivery.');
    }

    const timeLabel =
      req.body.timeLabel ??
      `${String(schedule.timeHour).padStart(2, '0')}:${String(schedule.timeMinute).padStart(2, '0')}`;
    const { hour, minute } = parseCustomReportScheduleTime(timeLabel);
    const dayOfWeek = frequency === 'WEEKLY' ? req.body.dayOfWeek ?? schedule.dayOfWeek : null;
    const dayOfMonth = frequency === 'MONTHLY' ? req.body.dayOfMonth ?? schedule.dayOfMonth : null;

    if (frequency === 'WEEKLY' && dayOfWeek === null) {
      throw new HttpError(400, 'Select a weekday for weekly delivery.');
    }
    if (frequency === 'MONTHLY' && dayOfMonth === null) {
      throw new HttpError(400, 'Select a day of month for monthly delivery.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      await tx.customReportScheduleRecipient.deleteMany({
        where: { customReportScheduleId: schedule.id }
      });
      await tx.customReportScheduleContactRecipient.deleteMany({
        where: { customReportScheduleId: schedule.id }
      });

      return tx.customReportSchedule.update({
        where: { id: schedule.id },
        data: {
          name: req.body.name !== undefined ? String(req.body.name).trim() : schedule.name,
          frequency,
          datePreset: req.body.datePreset ?? schedule.datePreset,
          timeHour: hour,
          timeMinute: minute,
          dayOfWeek,
          dayOfMonth,
          timezone: req.body.timezone ?? schedule.timezone,
          exportFormats,
          deliveryChannels,
          isActive: req.body.isActive ?? schedule.isActive,
          recipients: recipientUserIds.length
            ? {
                createMany: {
                  data: recipientUserIds.map((userId) => ({ userId }))
                }
              }
            : undefined,
          contactRecipients: recipientContactIds.length
            ? {
                createMany: {
                  data: recipientContactIds.map((adminContactId) => ({ adminContactId }))
                }
              }
            : undefined
        },
        include: {
          recipients: {
            include: {
              user: {
                select: { id: true, username: true, fullName: true }
              }
            }
          },
          contactRecipients: {
            include: {
              adminContact: {
                select: { id: true, fullName: true, phone: true, normalizedPhone: true }
              }
            }
          }
        }
      });
    });

    res.json(serializeCustomReportSchedule(updated));
  })
);

reportsRouter.delete(
  '/custom-schedules/:id',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    await prisma.customReportSchedule.delete({
      where: { id: req.params.id }
    });
    res.json({ ok: true });
  })
);

reportsRouter.post(
  '/custom-schedules/:id/deliver-now',
  asyncHandler(async (req, res) => {
    assertSystemAdminReportControl(req);
    const delivery = await createCustomReportDeliveryFromSchedule(req.params.id, { manual: true });
    if (!delivery) {
      throw new HttpError(400, 'This delivery schedule is not active or has no valid recipients.');
    }
    res.status(201).json({ ok: true, deliveryId: delivery.id });
  })
);

reportsRouter.get(
  '/custom-deliveries',
  asyncHandler(async (req, res) => {
    const recipientRows = await prisma.customReportDeliveryRecipient.findMany({
      where: {
        userId: req.user!.id,
        archivedAt: null
      },
      include: {
        customReportDelivery: {
          include: {
            customReportSchedule: {
              select: {
                id: true,
                name: true,
                frequency: true,
                datePreset: true
              }
            },
            artifacts: {
              select: {
                id: true,
                format: true,
                fileName: true,
                mimeType: true,
                fileSizeBytes: true,
                createdAt: true
              },
              orderBy: [{ createdAt: 'asc' }]
            },
            dispatches: {
              where: {
                userId: req.user!.id
              },
              select: {
                channel: true,
                status: true,
                target: true,
                message: true,
                deliveredAt: true,
                createdAt: true
              },
              orderBy: [{ createdAt: 'asc' }]
            },
            contactDispatches: {
              select: {
                channel: true,
                status: true,
                target: true,
                message: true,
                deliveredAt: true,
                createdAt: true,
                adminContact: {
                  select: {
                    fullName: true
                  }
                }
              },
              orderBy: [{ createdAt: 'asc' }]
            }
          }
        }
      },
      orderBy: [{ customReportDelivery: { deliveredAt: 'desc' } }]
    });

    const visible = recipientRows
      .filter((entry) => canAccessCustomReportDefinition(req, entry.customReportDelivery.baseReportKey))
      .map((entry) => serializeCustomReportDeliveryForUser(entry))
      .map((entry) => ({
        ...entry,
        filterDefaults: sanitizeCustomReportFilterDefaultsForUser(entry.filterDefaults, req)
      }));

    res.json(visible);
  })
);

reportsRouter.get(
  '/custom-deliveries/:deliveryId/artifacts/:artifactId/download',
  asyncHandler(async (req, res) => {
    const recipientRow = await prisma.customReportDeliveryRecipient.findFirst({
      where: {
        customReportDeliveryId: req.params.deliveryId,
        userId: req.user!.id
      },
      include: {
        customReportDelivery: {
          include: {
            artifacts: true
          }
        }
      }
    });

    if (!recipientRow || !canAccessCustomReportDefinition(req, recipientRow.customReportDelivery.baseReportKey)) {
      throw new HttpError(404, 'Scheduled report delivery not found.');
    }

    const artifact = recipientRow.customReportDelivery.artifacts.find((entry) => entry.id === req.params.artifactId);
    if (!artifact) {
      throw new HttpError(404, 'Scheduled report artifact not found.');
    }

    try {
      await fs.access(artifact.storagePath);
    } catch {
      throw new HttpError(410, 'This stored report file is no longer available on disk.');
    }

    res.setHeader('Content-Type', artifact.mimeType);
    res.download(artifact.storagePath, artifact.fileName);
  })
);

reportsRouter.post(
  '/custom-deliveries/:id/viewed',
  asyncHandler(async (req, res) => {
    await prisma.customReportDeliveryRecipient.updateMany({
      where: {
        customReportDeliveryId: req.params.id,
        userId: req.user!.id
      },
      data: {
        viewedAt: new Date()
      }
    });
    res.json({ ok: true });
  })
);

reportsRouter.post(
  '/custom-deliveries/:id/archive',
  asyncHandler(async (req, res) => {
    await prisma.customReportDeliveryRecipient.updateMany({
      where: {
        customReportDeliveryId: req.params.id,
        userId: req.user!.id
      },
      data: {
        archivedAt: new Date()
      }
    });
    res.json({ ok: true });
  })
);

reportsRouter.post(
  '/custom-deliveries/:id/restore',
  asyncHandler(async (req, res) => {
    await prisma.customReportDeliveryRecipient.updateMany({
      where: {
        customReportDeliveryId: req.params.id,
        userId: req.user!.id
      },
      data: {
        archivedAt: null
      }
    });
    res.json({ ok: true });
  })
);

function registerKeywordServiceLabourReport(path: string, reportKey: ReportRoleKey, keywords: string[]) {
  reportsRouter.get(
    path,
    validateQuery(pagedServiceAnalyticsQuery),
    asyncHandler(async (req, res) => {
      assertReportRole(req, reportKey);
      const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
        req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
      assertShopAccess(req, shopId);

      const { fromDate, toDate } = resolveRange(from, to);
      const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
      const allRows = jobs
        .flatMap((job) =>
          job.items
            .filter(
              (item) =>
                item.itemType === 'LABOR' &&
                (keywordMatches(item.description, keywords) || keywordMatches(job.serviceType?.name, keywords))
            )
            .map((item) => ({
              date: job.sale?.saleDate ?? job.openedAt,
              jobNo: job.jobNo,
              invoiceNo: job.sale?.invoiceNo ?? '-',
              customer: getCustomerLabel(job.customer),
              platform: getEffectiveJobPlatformLabel(job),
              technician: getUserLabel(job.assignedTo),
              description: item.description,
              qty: toNumber(item.quantity),
              amount: toNumber(item.lineTotal)
            }))
        )
        .sort((a, b) => dayjs(b.date).valueOf() - dayjs(a.date).valueOf());
      const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
      const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);

      res.json({
        from: fromDate,
        to: toDate,
        jobs: new Set(allRows.map((row) => row.jobNo)).size,
        totalQty: allRows.reduce((sum, row) => sum + row.qty, 0),
        totalAmount: allRows.reduce((sum, row) => sum + row.amount, 0),
        page: pagination.page,
        pageSize: pagination.pageSize,
        totalPages: pagination.totalPages,
        totalRows: pagination.totalRows,
        rows
      });
    })
  );
}

reportsRouter.get(
  '/service-cash-profit-expense',
  validateQuery(pagedCustomerSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-cash-profit-expense');
    const { shopId, from, to, customerId, page, pageSize } = req.query as z.infer<typeof pagedCustomerSalesQuery>;
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const [sales, expenses] = await Promise.all([
      loadServiceSalesForReport({ shopId, fromDate, toDate, customerId }),
      prisma.expense.findMany({
        where: { shopId, expenseDate: { gte: fromDate, lte: toDate } },
        orderBy: { expenseDate: 'asc' }
      })
    ]);

    const daily = new Map<string, { date: string; invoices: number; sales: number; paid: number; expenses: number; cashInHand: number; dailyProfit: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = daily.get(key) ?? {
        date: bucket.format('DD MMM YYYY'),
        invoices: 0,
        sales: 0,
        paid: 0,
        expenses: 0,
        cashInHand: 0,
        dailyProfit: 0,
        sortKey: bucket.valueOf()
      };
      entry.invoices += 1;
      entry.sales += toNumber(sale.netTotal);
      entry.paid += toNumber(sale.paidTotal);
      daily.set(key, entry);
    });
    expenses.forEach((expense) => {
      const bucket = dayjs(expense.expenseDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = daily.get(key) ?? {
        date: bucket.format('DD MMM YYYY'),
        invoices: 0,
        sales: 0,
        paid: 0,
        expenses: 0,
        cashInHand: 0,
        dailyProfit: 0,
        sortKey: bucket.valueOf()
      };
      entry.expenses += toNumber(expense.amount);
      daily.set(key, entry);
    });

    const allRows = Array.from(daily.values())
      .map((row) => ({
        date: row.date,
        invoices: row.invoices,
        sales: row.sales,
        paid: row.paid,
        expenses: row.expenses,
        cashInHand: row.paid - row.expenses,
        dailyProfit: row.sales - row.expenses,
        sortKey: row.sortKey
      }))
      .sort((a, b) => a.sortKey - b.sortKey);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);

    res.json({
      from: fromDate,
      to: toDate,
      invoices: sales.length,
      totalSales: allRows.reduce((sum, row) => sum + row.sales, 0),
      totalPaid: allRows.reduce((sum, row) => sum + row.paid, 0),
      totalExpense: allRows.reduce((sum, row) => sum + row.expenses, 0),
      cashInHand: allRows.reduce((sum, row) => sum + row.cashInHand, 0),
      dailyProfit: allRows.reduce((sum, row) => sum + row.dailyProfit, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/commission-report',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'commission-report');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { technician: string; jobs: number; labourAmount: number; partsAmount: number; billedAmount: number; dueAmount: number; commissionBase: number }>();
    jobs.forEach((job) => {
      const technician = getUserLabel(job.assignedTo) || 'Unassigned';
      const entry = grouped.get(technician) ?? {
        technician,
        jobs: 0,
        labourAmount: 0,
        partsAmount: 0,
        billedAmount: 0,
        dueAmount: 0,
        commissionBase: 0
      };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.billedAmount += toNumber(job.sale?.netTotal);
      entry.dueAmount += toNumber(job.sale?.dueTotal);
      entry.commissionBase += toNumber(job.laborTotal);
      grouped.set(technician, entry);
    });

    const allRows = Array.from(grouped.values()).sort((a, b) => b.commissionBase - a.commissionBase);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      technicians: allRows.length,
      jobs: allRows.reduce((sum, row) => sum + row.jobs, 0),
      labourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      partsAmount: allRows.reduce((sum, row) => sum + row.partsAmount, 0),
      billedAmount: allRows.reduce((sum, row) => sum + row.billedAmount, 0),
      dueAmount: allRows.reduce((sum, row) => sum + row.dueAmount, 0),
      commissionBase: allRows.reduce((sum, row) => sum + row.commissionBase, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/credit-outstanding-dues',
  validateQuery(pagedCustomerSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'credit-outstanding-dues');
    const { shopId, from, to, customerId, page, pageSize } = req.query as z.infer<typeof pagedCustomerSalesQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId,
      serviceJobId: { not: null },
      saleDate: { gte: fromDate, lte: toDate },
      dueTotal: { gt: 0 },
      ...(customerId ? { customerId } : {})
    };
    const [totalRows, totals, rowsSeed] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.aggregate({
        where,
        _sum: {
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        select: {
          invoiceNo: true,
          saleDate: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true,
          customer: true,
          serviceJob: {
            select: {
              jobNo: true,
              assignedTo: true
            }
          }
        },
        orderBy: [{ saleDate: 'desc' }]
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);
    const rows = rowsSeed.slice(pagination.skip, pagination.skip + pagination.take).map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      technician: getUserLabel(sale.serviceJob?.assignedTo),
      netTotal: toNumber(sale.netTotal),
      paidTotal: toNumber(sale.paidTotal),
      dueTotal: toNumber(sale.dueTotal)
    }));

    res.json({
      from: fromDate,
      to: toDate,
      invoices: totalRows,
      totalNet: toNumber(totals._sum.netTotal),
      totalPaid: toNumber(totals._sum.paidTotal),
      totalDue: toNumber(totals._sum.dueTotal),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/daily-labour-amount',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'daily-labour-amount');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { date: string; jobs: number; labourAmount: number; sortKey: number }>();
    jobs.forEach((job) => {
      const bucket = dayjs(job.openedAt).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), jobs: 0, labourAmount: 0, sortKey: bucket.valueOf() };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      grouped.set(key, entry);
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: allRows.reduce((sum, row) => sum + row.jobs, 0),
      labourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/labour-over-500',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'labour-over-500');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter(
      (job) => toNumber(job.laborTotal) >= 500
    );
    const allRows = jobs.map((job) => ({
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      date: job.sale?.saleDate ?? job.openedAt,
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      labourAmount: toNumber(job.laborTotal),
      partsAmount: toNumber(job.partsTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: allRows.length,
      labourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      partsAmount: allRows.reduce((sum, row) => sum + row.partsAmount, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.totalAmount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/daily-invoices-sales',
  validateQuery(pagedCustomerSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'daily-invoices-sales');
    const { shopId, from, to, customerId, page, pageSize } = req.query as z.infer<typeof pagedCustomerSalesQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId });
    const grouped = new Map<string, { date: string; invoices: number; sales: number; paid: number; due: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), invoices: 0, sales: 0, paid: 0, due: 0, sortKey: bucket.valueOf() };
      entry.invoices += 1;
      entry.sales += toNumber(sale.netTotal);
      entry.paid += toNumber(sale.paidTotal);
      entry.due += toNumber(sale.dueTotal);
      grouped.set(key, entry);
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      invoices: sales.length,
      totalSales: allRows.reduce((sum, row) => sum + row.sales, 0),
      totalPaid: allRows.reduce((sum, row) => sum + row.paid, 0),
      totalDue: allRows.reduce((sum, row) => sum + row.due, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/discount-report',
  validateQuery(pagedCustomerSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'discount-report');
    const { shopId, from, to, customerId, page, pageSize } = req.query as z.infer<typeof pagedCustomerSalesQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId,
      serviceJobId: { not: null },
      saleDate: { gte: fromDate, lte: toDate },
      discountTotal: { gt: 0 },
      ...(customerId ? { customerId } : {})
    };
    const [totalRows, totals, rowsSeed] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.aggregate({
        where,
        _sum: {
          subTotal: true,
          discountTotal: true,
          netTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        select: {
          invoiceNo: true,
          saleDate: true,
          subTotal: true,
          discountTotal: true,
          netTotal: true,
          customer: true,
          serviceJob: {
            select: {
              jobNo: true
            }
          }
        },
        orderBy: [{ saleDate: 'desc' }]
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);
    const rows = rowsSeed.slice(pagination.skip, pagination.skip + pagination.take).map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      subTotal: toNumber(sale.subTotal),
      discountTotal: toNumber(sale.discountTotal),
      netTotal: toNumber(sale.netTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      invoices: totalRows,
      totalSubTotal: toNumber(totals._sum.subTotal),
      discountTotal: toNumber(totals._sum.discountTotal),
      totalNet: toNumber(totals._sum.netTotal),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

registerKeywordServiceLabourReport('/bike-wash-report', 'bike-wash-report', ['bike wash', 'wash']);
registerKeywordServiceLabourReport('/electrician-labour', 'electrician-labour', ['electrician', 'electric']);
registerKeywordServiceLabourReport('/machining-amount', 'machining-amount', ['machining', 'machine']);
registerKeywordServiceLabourReport('/seat-poshish', 'seat-poshish', ['seat poshish', 'seat']);
registerKeywordServiceLabourReport('/wheel-balancing-report', 'wheel-balancing-report', ['wheel balancing']);
registerKeywordServiceLabourReport('/wheel-balancing-new', 'wheel-balancing-new', ['wheel balancing new', 'balancing new']);
registerKeywordServiceLabourReport('/computer-fee', 'computer-fee', ['computer fee']);

reportsRouter.get(
  '/liftwise-report-details',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-report-details');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const allRows = jobs.map((job) => ({
      platform: getEffectiveJobPlatformLabel(job),
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      customer: getCustomerLabel(job.customer),
      technician: getUserLabel(job.assignedTo),
      openedAt: job.openedAt,
      endedAt: getJobEndDate(job),
      timeMinutes: getElapsedMinutes(job),
      labourAmount: toNumber(job.laborTotal),
      partsAmount: toNumber(job.partsTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: allRows.length,
      totalAmount: allRows.reduce((sum, row) => sum + row.totalAmount, 0),
      totalLabourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      totalPartsAmount: allRows.reduce((sum, row) => sum + row.partsAmount, 0),
      totalTimeMinutes: allRows.reduce((sum, row) => sum + row.timeMinutes, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/liftwise-totals',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-totals');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const grouped = new Map<string, { platform: string; jobs: number; labourAmount: number; partsAmount: number; totalAmount: number; avgMinutes: number }>();
    jobs.forEach((job) => {
      const platform = getEffectiveJobPlatformLabel(job);
      const entry = grouped.get(platform) ?? { platform, jobs: 0, labourAmount: 0, partsAmount: 0, totalAmount: 0, avgMinutes: 0 };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.totalAmount += toNumber(job.grandTotal);
      entry.avgMinutes += getElapsedMinutes(job);
      grouped.set(platform, entry);
    });
    const allRows = Array.from(grouped.values())
      .map((row) => ({ ...row, avgMinutes: row.jobs ? Number((row.avgMinutes / row.jobs).toFixed(2)) : 0 }))
      .sort((a, b) => a.platform.localeCompare(b.platform));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      platforms: allRows.length,
      jobs: allRows.reduce((sum, row) => sum + row.jobs, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.totalAmount, 0),
      totalLabourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      totalPartsAmount: allRows.reduce((sum, row) => sum + row.partsAmount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/liftwise-percentage',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-percentage');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = (await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status })).filter((job) =>
      getEffectiveJobPlatformLabel(job) !== '-'
    );
    const totalJobs = jobs.length;
    const totalRevenue = jobs.reduce((sum, job) => sum + toNumber(job.grandTotal), 0);
    const grouped = new Map<string, { platform: string; jobs: number; revenue: number }>();
    jobs.forEach((job) => {
      const platform = getEffectiveJobPlatformLabel(job);
      const entry = grouped.get(platform) ?? { platform, jobs: 0, revenue: 0 };
      entry.jobs += 1;
      entry.revenue += toNumber(job.grandTotal);
      grouped.set(platform, entry);
    });
    const allRows = Array.from(grouped.values())
      .map((row) => ({
        ...row,
        jobsPct: totalJobs > 0 ? Number(((row.jobs / totalJobs) * 100).toFixed(2)) : 0,
        revenuePct: totalRevenue > 0 ? Number(((row.revenue / totalRevenue) * 100).toFixed(2)) : 0
      }))
      .sort((a, b) => a.platform.localeCompare(b.platform));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: totalJobs,
      totalRevenue,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/liftwise-targets',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'liftwise-targets');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const [jobs, activePlatforms] = await Promise.all([
      loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status }),
      prisma.servicePlatform.findMany({ where: { shopId, isActive: true }, orderBy: { platformNo: 'asc' } })
    ]);
    const jobsByPlatform = new Map<string, number>();
    jobs.forEach((job) => {
      const key = getEffectiveJobPlatformLabel(job);
      if (key === '-') {
        return;
      }
      jobsByPlatform.set(key, (jobsByPlatform.get(key) ?? 0) + 1);
    });
    const targetJobs = activePlatforms.length > 0 ? jobs.length / activePlatforms.length : 0;
    const allRows = activePlatforms.map((platform) => {
      const platformCode = `P-${String(platform.platformNo).padStart(2, '0')}`;
      const actualJobs = jobsByPlatform.get(platformCode) ?? 0;
      return {
        platform: platformCode,
        actualJobs,
        targetJobs: Number(targetJobs.toFixed(2)),
        achievementPct: targetJobs > 0 ? Number(((actualJobs / targetJobs) * 100).toFixed(2)) : 0
      };
    });
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      totalJobs: jobs.length,
      activePlatforms: activePlatforms.length,
      totalActualJobs: allRows.reduce((sum, row) => sum + row.actualJobs, 0),
      totalTargetJobs: Number(allRows.reduce((sum, row) => sum + row.targetJobs, 0).toFixed(2)),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/customers-data-bank',
  validateQuery(pagedRangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'customers-data-bank');
    const { shopId, from, to, page, pageSize } = req.query as z.infer<typeof pagedRangeQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      include: { customer: true, sale: true },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { customer: string; phone: string; visits: number; firstVisit: Date; lastVisit: Date; totalSpend: number }>();
    jobs.forEach((job) => {
      const key = job.customerId;
      const entry = grouped.get(key) ?? {
        customer: getCustomerLabel(job.customer),
        phone: job.customer.phone ?? '-',
        visits: 0,
        firstVisit: job.openedAt,
        lastVisit: job.openedAt,
        totalSpend: 0
      };
      entry.visits += 1;
      entry.firstVisit = dayjs(job.openedAt).isBefore(dayjs(entry.firstVisit)) ? job.openedAt : entry.firstVisit;
      entry.lastVisit = dayjs(job.openedAt).isAfter(dayjs(entry.lastVisit)) ? job.openedAt : entry.lastVisit;
      entry.totalSpend += toNumber(job.sale?.netTotal);
      grouped.set(key, entry);
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => b.visits - a.visits);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      customers: allRows.length,
      visits: allRows.reduce((sum, row) => sum + row.visits, 0),
      totalSpend: allRows.reduce((sum, row) => sum + row.totalSpend, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/service-parts-sale-report',
  validateQuery(pagedServicePartsSaleQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale-report');
    const { shopId, from, to, customerId, partId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServicePartsSaleQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const serviceJobFilter: Prisma.ServiceJobWhereInput = {
      ...(serviceTypeId ? { serviceTypeId } : {}),
      ...(employeeId ? { assignedToId: employeeId } : {}),
      ...(status ? { status } : {})
    };
    const saleWhere: Prisma.SaleWhereInput = {
      shopId,
      serviceJobId: { not: null },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(Object.keys(serviceJobFilter).length ? { serviceJob: { is: serviceJobFilter } } : {})
    };
    const itemWhere: Prisma.SaleItemWhereInput = {
      partId: partId ?? { not: null },
      sale: saleWhere
    };
    const [totalRows, totals, invoiceCount, rowsSeed] = await Promise.all([
      prisma.saleItem.count({ where: itemWhere }),
      prisma.saleItem.aggregate({
        where: itemWhere,
        _sum: {
          quantity: true,
          lineTotal: true
        }
      }),
      prisma.sale.count({
        where: {
          ...saleWhere,
          items: {
            some: {
              partId: { not: null }
            }
          }
        }
      }),
      prisma.saleItem.findMany({
        where: itemWhere,
        select: {
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          part: true,
          sale: {
            select: {
              invoiceNo: true,
              saleDate: true,
              customer: true,
              servicePlatformNoSnapshot: true,
              servicePlatformNameSnapshot: true,
              serviceJob: {
                select: {
                  jobNo: true,
                  vehicleRegistrationNo: true,
                  vehicleChassisNo: true,
                  vehicleEngineNo: true,
                  vehicleType: true,
                  vehicleMake: true,
                  vehicleModel: true,
                  serviceType: {
                    select: {
                      name: true
                    }
                  },
                  assignedTo: {
                    select: {
                      fullName: true,
                      username: true
                    }
                  },
                  assignedEmployee: {
                    select: {
                      fullName: true,
                      employeeNo: true
                    }
                  },
                  platform: true,
                  previousPlatform: true
                }
              }
            }
          }
        },
        orderBy: [{ sale: { saleDate: 'desc' } }]
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);
    const rows = rowsSeed.slice(pagination.skip, pagination.skip + pagination.take).map((item) => ({
      invoiceNo: item.sale.invoiceNo,
      date: item.sale.saleDate,
      jobNo: item.sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(item.sale.customer),
      serviceType: item.sale.serviceJob?.serviceType?.name ?? '-',
      technician: item.sale.serviceJob?.assignedEmployee?.fullName ?? getUserLabel(item.sale.serviceJob?.assignedTo),
      technicianNo: item.sale.serviceJob?.assignedEmployee?.employeeNo ?? '-',
      platform: getEffectiveSalePlatformLabel(item.sale),
      vehicleRegistrationNo: item.sale.serviceJob?.vehicleRegistrationNo ?? '-',
      vehicleChassisNo: item.sale.serviceJob?.vehicleChassisNo ?? '-',
      vehicleEngineNo: item.sale.serviceJob?.vehicleEngineNo ?? '-',
      vehicleType: item.sale.serviceJob?.vehicleType ?? '-',
      vehicleMake: item.sale.serviceJob?.vehicleMake ?? '-',
      vehicleModel: item.sale.serviceJob?.vehicleModel ?? '-',
      partCode: item.part?.code ?? '-',
      partName: item.part?.name ?? '-',
      part: getPartLabel(item.part),
      qty: item.quantity,
      unitPrice: toNumber(item.unitPrice),
      amount: toNumber(item.lineTotal)
    }));
    res.json({
      from: fromDate,
      to: toDate,
      invoices: invoiceCount,
      totalQty: toNumber(totals._sum.quantity),
      totalAmount: toNumber(totals._sum.lineTotal),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/service-parts-sale-liftwise',
  validateQuery(pagedServicePartsSaleQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale-liftwise');
    const { shopId, from, to, customerId, partId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServicePartsSaleQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { platform: string; invoices: number; qty: number; amount: number }>();
    sales.forEach((sale) => {
      const platformLabel = getEffectiveSalePlatformLabel(sale);
      const platform = platformLabel === '-' ? 'Unassigned' : platformLabel;
      const partItems = sale.items.filter((item) => !!item.partId && (!partId || item.partId === partId));
      if (!partItems.length) {
        return;
      }
      const entry = grouped.get(platform) ?? { platform, invoices: 0, qty: 0, amount: 0 };
      entry.invoices += 1;
      entry.qty += partItems.reduce((sum, item) => sum + item.quantity, 0);
      entry.amount += partItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0);
      grouped.set(platform, entry);
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      totalInvoices: allRows.reduce((sum, row) => sum + row.invoices, 0),
      totalQty: allRows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.amount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/service-parts-sale',
  validateQuery(pagedServicePartsSaleQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-parts-sale');
    const { shopId, from, to, customerId, partId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServicePartsSaleQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await loadServiceSalesForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { part: string; partCode: string; partName: string; invoices: number; qty: number; amount: number; avgUnitPrice: number }>();
    sales.forEach((sale) => {
      const seenParts = new Set<string>();
      sale.items.filter((item) => !!item.partId && (!partId || item.partId === partId)).forEach((item) => {
        const part = getPartLabel(item.part);
        const entry = grouped.get(part) ?? {
          part,
          partCode: item.part?.code ?? '-',
          partName: item.part?.name ?? '-',
          invoices: 0,
          qty: 0,
          amount: 0,
          avgUnitPrice: 0
        };
        entry.qty += item.quantity;
        entry.amount += toNumber(item.lineTotal);
        entry.avgUnitPrice = entry.qty > 0 ? entry.amount / entry.qty : 0;
        if (!seenParts.has(part)) {
          entry.invoices += 1;
          seenParts.add(part);
        }
        grouped.set(part, entry);
      });
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      totalInvoices: allRows.reduce((sum, row) => sum + row.invoices, 0),
      totalQty: allRows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.amount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/returns-report',
  validateQuery(pagedCustomerSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'returns-report');
    const { shopId, from, to, customerId, page, pageSize } = req.query as z.infer<typeof pagedCustomerSalesQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId,
      serviceJobId: { not: null },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      OR: [{ status: SaleStatus.CANCELLED }, { notes: { contains: '[RETURNED' } }]
    };
    const [totalRows, totals, rowsSeed] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.aggregate({
        where,
        _sum: {
          netTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        select: {
          invoiceNo: true,
          saleDate: true,
          netTotal: true,
          notes: true,
          customer: true,
          serviceJob: {
            select: {
              jobNo: true
            }
          }
        },
        orderBy: [{ saleDate: 'desc' }]
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);
    const rows = rowsSeed.slice(pagination.skip, pagination.skip + pagination.take).map((sale) => ({
      invoiceNo: sale.invoiceNo,
      date: sale.saleDate,
      jobNo: sale.serviceJob?.jobNo ?? '-',
      customer: getCustomerLabel(sale.customer),
      amount: toNumber(sale.netTotal),
      notes: sale.notes ?? 'Returned'
    }));
    res.json({
      from: fromDate,
      to: toDate,
      invoices: totalRows,
      totalAmount: toNumber(totals._sum.netTotal),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/time-consumed',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'time-consumed');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const allRows = jobs.map((job) => ({
      jobNo: job.jobNo,
      invoiceNo: job.sale?.invoiceNo ?? '-',
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      openedAt: job.openedAt,
      endedAt: getJobEndDate(job),
      timeMinutes: getElapsedMinutes(job),
      labourAmount: toNumber(job.laborTotal),
      totalAmount: toNumber(job.grandTotal)
    }));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: allRows.length,
      totalMinutes: allRows.reduce((sum, row) => sum + row.timeMinutes, 0),
      avgMinutes: allRows.length ? Number((allRows.reduce((sum, row) => sum + row.timeMinutes, 0) / allRows.length).toFixed(2)) : 0,
      totalLabourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.totalAmount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/multiple-visits',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'multiple-visits');
    const { shopId, from, to, page, pageSize } = req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      include: { customer: true },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { customer: string; vehicleRegistrationNo: string; visits: number; firstVisit: Date; lastVisit: Date }>();
    jobs.forEach((job) => {
      const key = `${job.customerId}:${job.vehicleChassisNo ?? job.vehicleEngineNo ?? job.vehicleRegistrationNo ?? 'NO-VEHICLE'}`;
      const entry = grouped.get(key) ?? {
        customer: getCustomerLabel(job.customer),
        vehicleRegistrationNo: job.vehicleRegistrationNo ?? '-',
        visits: 0,
        firstVisit: job.openedAt,
        lastVisit: job.openedAt
      };
      entry.visits += 1;
      entry.firstVisit = dayjs(job.openedAt).isBefore(dayjs(entry.firstVisit)) ? job.openedAt : entry.firstVisit;
      entry.lastVisit = dayjs(job.openedAt).isAfter(dayjs(entry.lastVisit)) ? job.openedAt : entry.lastVisit;
      grouped.set(key, entry);
    });
    const allRows = Array.from(grouped.values())
      .filter((row) => row.visits > 1)
      .sort((a, b) => b.visits - a.visits);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      customers: allRows.length,
      visits: allRows.reduce((sum, row) => sum + row.visits, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/average-bikes',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'average-bikes');
    const { shopId, from, to, page, pageSize } = req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: { shopId, openedAt: { gte: fromDate, lte: toDate } },
      orderBy: { openedAt: 'asc' }
    });
    const grouped = new Map<string, { date: string; bikes: number; sortKey: number }>();
    jobs.forEach((job) => {
      const bucket = dayjs(job.openedAt).startOf('day');
      const key = bucket.format('YYYY-MM-DD');
      const entry = grouped.get(key) ?? { date: bucket.format('DD MMM YYYY'), bikes: 0, sortKey: bucket.valueOf() };
      entry.bikes += 1;
      grouped.set(key, entry);
    });
    const allRows = Array.from(grouped.values()).sort((a, b) => a.sortKey - b.sortKey);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      totalBikes: jobs.length,
      days: allRows.length,
      averageBikes: allRows.length ? Number((jobs.length / allRows.length).toFixed(2)) : 0,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/old-new-customers',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'old-new-customers');
    const { shopId, from, to, page, pageSize } = req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const [rangeJobs, allJobs] = await Promise.all([
      prisma.serviceJob.findMany({ where: { shopId, openedAt: { gte: fromDate, lte: toDate } }, include: { customer: true }, orderBy: { openedAt: 'asc' } }),
      prisma.serviceJob.findMany({ where: { shopId }, select: { customerId: true, openedAt: true } })
    ]);
    const firstVisitMap = new Map<string, Date>();
    allJobs.forEach((job) => {
      const existing = firstVisitMap.get(job.customerId);
      if (!existing || dayjs(job.openedAt).isBefore(dayjs(existing))) {
        firstVisitMap.set(job.customerId, job.openedAt);
      }
    });
    const seen = new Set<string>();
    const allRows = rangeJobs
      .filter((job) => {
        if (seen.has(job.customerId)) {
          return false;
        }
        seen.add(job.customerId);
        return true;
      })
      .map((job) => {
        const firstVisit = firstVisitMap.get(job.customerId) ?? job.openedAt;
        const firstVisitDay = dayjs(firstVisit);
        const customerType =
          !firstVisitDay.isBefore(dayjs(fromDate)) && !firstVisitDay.isAfter(dayjs(toDate)) ? 'NEW' : 'OLD';
        return {
          customer: getCustomerLabel(job.customer),
          firstVisit,
          currentVisit: job.openedAt,
          customerType
        };
      })
      .sort((a, b) => dayjs(b.currentVisit).valueOf() - dayjs(a.currentVisit).valueOf());
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      newCustomers: allRows.filter((row) => row.customerType === 'NEW').length,
      oldCustomers: allRows.filter((row) => row.customerType === 'OLD').length,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/leftout-customers',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'leftout-customers');
    const { shopId, from, to, page, pageSize } = req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await prisma.serviceJob.findMany({
      where: {
        shopId,
        openedAt: { gte: fromDate, lte: toDate },
        saleId: null,
        status: { in: [ServiceJobStatus.OPEN, ServiceJobStatus.IN_PROGRESS, ServiceJobStatus.INSPECTION, ServiceJobStatus.WAITING_BILL, ServiceJobStatus.COMPLETED] }
      },
      include: { customer: true, assignedTo: true, platform: true, previousPlatform: true, sale: true },
      orderBy: { openedAt: 'asc' }
    });
    const allRows = jobs.map((job) => ({
      jobNo: job.jobNo,
      customer: getCustomerLabel(job.customer),
      platform: getEffectiveJobPlatformLabel(job),
      technician: getUserLabel(job.assignedTo),
      status: job.status,
      openedAt: job.openedAt,
      waitingMinutes: getElapsedMinutes(job),
      totalAmount: toNumber(job.grandTotal)
    }));
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      jobs: allRows.length,
      totalWaitingMinutes: allRows.reduce((sum, row) => sum + row.waitingMinutes, 0),
      totalAmount: allRows.reduce((sum, row) => sum + row.totalAmount, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/incentive-calculation',
  validateQuery(pagedServiceAnalyticsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'incentive-calculation');
    const { shopId, from, to, customerId, serviceTypeId, employeeId, status, page, pageSize } =
      req.query as z.infer<typeof pagedServiceAnalyticsQuery>;
    assertShopAccess(req, shopId);
    const { fromDate, toDate } = resolveRange(from, to);
    const jobs = await loadServiceJobsForReport({ shopId, fromDate, toDate, customerId, serviceTypeId, employeeId, status });
    const grouped = new Map<string, { technician: string; jobs: number; labourAmount: number; partsAmount: number; billedAmount: number; averageBill: number; incentiveBase: number }>();
    jobs.forEach((job) => {
      const technician = getUserLabel(job.assignedTo) || 'Unassigned';
      const entry = grouped.get(technician) ?? {
        technician,
        jobs: 0,
        labourAmount: 0,
        partsAmount: 0,
        billedAmount: 0,
        averageBill: 0,
        incentiveBase: 0
      };
      entry.jobs += 1;
      entry.labourAmount += toNumber(job.laborTotal);
      entry.partsAmount += toNumber(job.partsTotal);
      entry.billedAmount += toNumber(job.sale?.netTotal);
      entry.incentiveBase += toNumber(job.sale?.netTotal);
      grouped.set(technician, entry);
    });
    const allRows = Array.from(grouped.values())
      .map((row) => ({ ...row, averageBill: row.jobs ? Number((row.billedAmount / row.jobs).toFixed(2)) : 0 }))
      .sort((a, b) => b.incentiveBase - a.incentiveBase);
    const pagination = resolvePagedReportWindow(page, pageSize, allRows.length);
    const rows = allRows.slice(pagination.skip, pagination.skip + pagination.take);
    res.json({
      from: fromDate,
      to: toDate,
      technicians: allRows.length,
      jobs: allRows.reduce((sum, row) => sum + row.jobs, 0),
      labourAmount: allRows.reduce((sum, row) => sum + row.labourAmount, 0),
      partsAmount: allRows.reduce((sum, row) => sum + row.partsAmount, 0),
      billedAmount: allRows.reduce((sum, row) => sum + row.billedAmount, 0),
      incentiveBase: allRows.reduce((sum, row) => sum + row.incentiveBase, 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows
    });
  })
);

reportsRouter.get(
  '/today-in-out',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'today-in-out');
    const { shopId, from, to, partId, categoryId, page, pageSize } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to, 'today');
    const [stocks, periodTransactions, laterTransactions] = await Promise.all([
      prisma.inventoryStock.findMany({
        where: {
          shopId,
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        include: {
          part: true
        },
        orderBy: [{ part: { code: 'asc' } }]
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          shopId,
          createdAt: { gte: fromDate, lte: toDate },
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        include: { part: true },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.inventoryTransaction.findMany({
        where: {
          shopId,
          createdAt: { gt: toDate },
          ...(partId ? { partId } : {}),
          ...(categoryId ? { part: { categoryId } } : {})
        },
        select: {
          partId: true,
          txnType: true,
          quantity: true
        }
      })
    ]);

    const partMap = new Map<
      string,
      {
        code: string;
        name: string;
        model: string;
        shelf: string;
        currentQty: number;
      }
    >();

    stocks.forEach((stock) => {
      partMap.set(stock.partId, {
        code: stock.part.code,
        name: stock.part.name,
        model: stock.part.applicableModels.length ? stock.part.applicableModels.join(', ') : 'All Models',
        shelf: stock.shelf ?? '',
        currentQty: stock.quantity
      });
    });

    periodTransactions.forEach((transaction) => {
      if (!partMap.has(transaction.partId)) {
        partMap.set(transaction.partId, {
          code: transaction.part?.code ?? '-',
          name: transaction.part?.name ?? '-',
          model: transaction.part?.applicableModels?.length ? transaction.part.applicableModels.join(', ') : 'All Models',
          shelf: '',
          currentQty: 0
        });
      }
    });

    const periodByPart = new Map<string, { inQty: number; outQty: number }>();
    periodTransactions.forEach((transaction) => {
      const current = periodByPart.get(transaction.partId) ?? { inQty: 0, outQty: 0 };
      if (getInventoryDirection(transaction.txnType) === 'IN') {
        current.inQty += transaction.quantity;
      } else {
        current.outQty += transaction.quantity;
      }
      periodByPart.set(transaction.partId, current);
    });

    const laterDeltaByPart = new Map<string, number>();
    laterTransactions.forEach((transaction) => {
      laterDeltaByPart.set(
        transaction.partId,
        (laterDeltaByPart.get(transaction.partId) ?? 0) + getInventorySignedDelta(transaction.txnType, transaction.quantity)
      );
    });

    const mappedRows = Array.from(partMap.entries())
      .map(([currentPartId, info]) => {
        const period = periodByPart.get(currentPartId) ?? { inQty: 0, outQty: 0 };
        const laterDelta = laterDeltaByPart.get(currentPartId) ?? 0;
        const closingQty = info.currentQty - laterDelta;
        const openingQty = closingQty - period.inQty + period.outQty;

        return {
          partCode: info.code,
          partName: info.name,
          model: info.model,
          openingQty,
          inQty: period.inQty,
          outQty: period.outQty,
          closingQty,
          physicalQty: '',
          difference: '',
          shelf: info.shelf
        };
      })
      .filter((row) => (partId ? true : row.inQty > 0 || row.outQty > 0))
      .sort((a, b) => a.partCode.localeCompare(b.partCode));

    const totalInQty = mappedRows.reduce((sum, row) => sum + row.inQty, 0);
    const totalOutQty = mappedRows.reduce((sum, row) => sum + row.outQty, 0);
    const pagination = resolvePagedReportWindow(page, pageSize, mappedRows.length);

    res.json({
      from: fromDate,
      to: toDate,
      totalOpeningQty: mappedRows.reduce((sum, row) => sum + row.openingQty, 0),
      totalInQty,
      totalOutQty,
      totalClosingQty: mappedRows.reduce((sum, row) => sum + row.closingQty, 0),
      netQty: totalInQty - totalOutQty,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows.slice(pagination.offset, pagination.offset + pagination.pageSize)
    });
  })
);

reportsRouter.get(
  '/incoming-items',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'incoming-items');
    const { shopId, from, to, partId, categoryId, page, pageSize } = req.query as unknown as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.InventoryTransactionWhereInput = {
      shopId,
      createdAt: { gte: fromDate, lte: toDate },
      txnType: { in: [...INBOUND_TXN_TYPES] },
      ...(partId ? { partId } : {}),
      ...(categoryId ? { part: { categoryId } } : {})
    };
    const [entryCount, totals, rows] = await Promise.all([
      prisma.inventoryTransaction.count({ where }),
      prisma.inventoryTransaction.aggregate({
        where,
        _sum: { quantity: true }
      }),
      prisma.inventoryTransaction.findMany({
        where,
        include: { part: true, createdBy: true },
        orderBy: { createdAt: 'desc' },
        skip: resolvePagedReportWindow(page, pageSize, 0).offset,
        take: resolvePagedReportWindow(page, pageSize, 0).pageSize
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, entryCount);

    res.json({
      from: fromDate,
      to: toDate,
      entryCount,
      totalQty: Number(totals._sum.quantity ?? 0),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/outgoing-items',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'outgoing-items');
    const { shopId, from, to, partId, categoryId, page, pageSize } = req.query as unknown as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.InventoryTransactionWhereInput = {
      shopId,
      createdAt: { gte: fromDate, lte: toDate },
      txnType: { in: [...OUTBOUND_TXN_TYPES] },
      ...(partId ? { partId } : {}),
      ...(categoryId ? { part: { categoryId } } : {})
    };
    const [entryCount, totals, rows] = await Promise.all([
      prisma.inventoryTransaction.count({ where }),
      prisma.inventoryTransaction.aggregate({
        where,
        _sum: { quantity: true }
      }),
      prisma.inventoryTransaction.findMany({
        where,
        include: { part: true, createdBy: true },
        orderBy: { createdAt: 'desc' },
        skip: resolvePagedReportWindow(page, pageSize, 0).offset,
        take: resolvePagedReportWindow(page, pageSize, 0).pageSize
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, entryCount);

    res.json({
      from: fromDate,
      to: toDate,
      entryCount,
      totalQty: Number(totals._sum.quantity ?? 0),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/sale-invoices',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sale-invoices');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status, saleType, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      saleType?: 'CASH' | 'CREDIT';
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
      ...(saleType === 'CASH'
        ? { dueTotal: { lte: 0 } }
        : saleType === 'CREDIT'
          ? { dueTotal: { gt: 0 } }
          : {}),
      ...(partId || categoryId
        ? {
            items: {
              some: {
                ...(partId ? { partId } : {}),
                ...(categoryId ? { part: { categoryId } } : {})
              }
            }
          }
        : {})
    } as const;

    const invoiceCount = await prisma.sale.count({ where });
    const pagination = resolvePagedReportWindow(page, pageSize, invoiceCount);
    const [totals, rows] = await Promise.all([
      prisma.sale.aggregate({
        where,
        _sum: {
          subTotal: true,
          discountTotal: true,
          taxTotal: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        include: {
          customer: true,
          createdBy: true,
          items: { include: { part: true } }
        },
        orderBy: { saleDate: 'desc' },
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount,
      totalSubTotal: toNumber(totals._sum.subTotal),
      totalDiscountTotal: toNumber(totals._sum.discountTotal),
      totalTaxTotal: toNumber(totals._sum.taxTotal),
      totalNet: toNumber(totals._sum.netTotal),
      totalPaid: toNumber(totals._sum.paidTotal),
      totalDue: toNumber(totals._sum.dueTotal),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        invoiceNo: row.invoiceNo,
        saleDate: row.saleDate,
        status: row.status,
        subCategory: toNumber(row.dueTotal) > 0 ? 'Credit Sale' : 'Cash Sale',
        customer: getCustomerLabel(row.customer),
        items: row.items.length,
        subTotal: toNumber(row.subTotal),
        discountTotal: toNumber(row.discountTotal),
        taxTotal: toNumber(row.taxTotal),
        netTotal: toNumber(row.netTotal),
        paidTotal: toNumber(row.paidTotal),
        dueTotal: toNumber(row.dueTotal),
        createdBy: getUserLabel(row.createdBy),
        notes: row.notes
      }))
    });
  })
);

reportsRouter.get(
  '/parts-labour-sales/options',
  validateQuery(shopQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'parts-labour-sales');
    const { shopId } = req.query as z.infer<typeof shopQuery>;
    assertShopAccess(req, shopId);

    const [parts, labourRows] = await Promise.all([
      prisma.part.findMany({
        where: { shopId, isArchived: false },
        select: { id: true, code: true, name: true },
        orderBy: [{ name: 'asc' }]
      }),
      prisma.saleItem.findMany({
        where: {
          partId: null,
          sale: {
            shopId,
            status: SaleStatus.CONFIRMED
          }
        },
        select: { description: true },
        distinct: ['description'],
        orderBy: [{ description: 'asc' }]
      })
    ]);

    res.json([
      ...parts.map((part) => ({
        value: `PART:${part.id}`,
        label: `${part.code} - ${part.name}`,
        itemType: 'PART'
      })),
      ...labourRows
        .map((row) => row.description?.trim())
        .filter((value): value is string => Boolean(value))
        .map((description) => ({
          value: `LABOUR:${description}`,
          label: description,
          itemType: 'LABOUR'
        }))
    ]);
  })
);

reportsRouter.get(
  '/parts-labour-sales',
  validateQuery(partsLabourSalesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'parts-labour-sales');
    const { shopId, from, to, itemKeys, itemKind, scopeMode, platformId, page, pageSize } =
      req.query as z.infer<typeof partsLabourSalesQuery>;
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const partIds = (itemKeys ?? [])
      .filter((value) => value.startsWith('PART:'))
      .map((value) => value.slice(5))
      .filter(Boolean);
    const labourDescriptions = (itemKeys ?? [])
      .filter((value) => value.startsWith('LABOUR:'))
      .map((value) => value.slice(7))
      .filter(Boolean);

    const rows = await prisma.saleItem.findMany({
      where: {
        sale: {
          shopId,
          status: SaleStatus.CONFIRMED,
          saleDate: { gte: fromDate, lte: toDate },
          ...(platformId ? { serviceJob: { is: { platformId } } } : {})
        },
        ...(itemKind === 'PART'
          ? { partId: { not: null } }
          : itemKind === 'LABOUR'
            ? { partId: null }
            : {}),
        ...(partIds.length > 0 || labourDescriptions.length > 0
          ? {
              OR: [
                ...(partIds.length > 0 ? [{ partId: { in: partIds } }] : []),
                ...(labourDescriptions.length > 0 ? [{ description: { in: labourDescriptions } }] : [])
              ]
            }
          : {})
      },
      include: {
        part: { select: { id: true, code: true, name: true } },
        sale: {
          select: {
            id: true,
            invoiceNo: true,
            saleDate: true,
            shop: { select: { code: true, name: true } },
            servicePlatformNoSnapshot: true,
            servicePlatformNameSnapshot: true,
            serviceJob: {
              select: {
                platform: { select: { platformNo: true, name: true } },
                previousPlatform: { select: { platformNo: true, name: true } }
              }
            }
          }
        }
      },
      orderBy: [{ sale: { saleDate: 'desc' } }]
    });

    const grouped = new Map<
      string,
      {
        shop: string;
        itemType: 'PART' | 'LABOUR';
        item: string;
        platform: string;
        invoices: Set<string>;
        quantity: number;
        totalAmount: number;
        averageUnitPriceSeed: number;
      }
    >();

    for (const row of rows) {
      const itemType = row.partId ? 'PART' : 'LABOUR';
      const itemLabel = row.part ? getPartLabel(row.part) : row.description;
      const platformLabel = row.partId
        ? row.sale.serviceJob
          ? getEffectiveSalePlatformLabel({
              servicePlatformNoSnapshot: row.sale.servicePlatformNoSnapshot,
              servicePlatformNameSnapshot: row.sale.servicePlatformNameSnapshot,
              serviceJob: row.sale.serviceJob
            })
          : 'Counter Sale'
        : getEffectiveSalePlatformLabel({
            servicePlatformNoSnapshot: row.sale.servicePlatformNoSnapshot,
            servicePlatformNameSnapshot: row.sale.servicePlatformNameSnapshot,
            serviceJob: row.sale.serviceJob
          });
      const shopLabel = getShopLabel(row.sale.shop);
      const groupKey =
        scopeMode === 'PLATFORM'
          ? `${itemType}:${itemLabel}:${platformLabel}:${shopLabel}`
          : `${itemType}:${itemLabel}`;

      const current = grouped.get(groupKey) ?? {
        shop: shopLabel,
        itemType,
        item: itemLabel,
        platform: scopeMode === 'PLATFORM' ? platformLabel : 'Total',
        invoices: new Set<string>(),
        quantity: 0,
        totalAmount: 0,
        averageUnitPriceSeed: 0
      };
      current.invoices.add(row.sale.invoiceNo);
      current.quantity += Number(row.quantity ?? 0);
      current.totalAmount += Number(row.lineTotal ?? 0);
      current.averageUnitPriceSeed += Number(row.unitPrice ?? 0) * Number(row.quantity ?? 0);
      grouped.set(groupKey, current);
    }

    const reportRows = Array.from(grouped.values())
      .map((entry) => ({
        shop: entry.shop,
        itemType: entry.itemType,
        item: entry.item,
        platform: entry.platform,
        invoices: entry.invoices.size,
        quantity: entry.quantity,
        totalAmount: entry.totalAmount,
        averageUnitPrice: entry.quantity > 0 ? entry.averageUnitPriceSeed / entry.quantity : 0
      }))
      .sort((left, right) => left.item.localeCompare(right.item));
    const pagination = resolvePagedReportWindow(page, pageSize, reportRows.length);
    const pagedRows = reportRows.slice(pagination.skip, pagination.skip + pagination.take);

    res.json({
      from: fromDate,
      to: toDate,
      scopeMode: scopeMode ?? 'TOTAL',
      itemKind: itemKind ?? 'ALL',
      rowCount: reportRows.length,
      invoiceCount: new Set(rows.map((row) => row.sale.invoiceNo)).size,
      totalQty: reportRows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0),
      totalAmount: reportRows.reduce((sum, row) => sum + Number(row.totalAmount ?? 0), 0),
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      totalRows: pagination.totalRows,
      rows: pagedRows
    });
  })
);

reportsRouter.get(
  '/stock-edit-report',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'stock-edit-report');
    const { shopId, from, to, partId, categoryId, page, pageSize } = req.query as unknown as {
      shopId: string;
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.InventoryTransactionWhereInput = {
      shopId,
      createdAt: { gte: fromDate, lte: toDate },
      txnType: { in: [...STOCK_EDIT_TXN_TYPES] },
      ...(partId ? { partId } : {}),
      ...(categoryId ? { part: { categoryId } } : {})
    };
    const [entryCount, groupedTotals, rows] = await Promise.all([
      prisma.inventoryTransaction.count({ where }),
      prisma.inventoryTransaction.groupBy({
        by: ['txnType'],
        where,
        _sum: { quantity: true }
      }),
      prisma.inventoryTransaction.findMany({
        where,
        include: { part: true, createdBy: true },
        orderBy: { createdAt: 'desc' },
        skip: resolvePagedReportWindow(page, pageSize, 0).offset,
        take: resolvePagedReportWindow(page, pageSize, 0).pageSize
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, entryCount);
    const increaseQty = groupedTotals
      .filter((row) => row.txnType === InventoryTxnType.ADJUSTMENT_IN || row.txnType === InventoryTxnType.INITIAL_STOCK)
      .reduce((sum, row) => sum + Number(row._sum.quantity ?? 0), 0);
    const decreaseQty = groupedTotals
      .filter((row) => row.txnType === InventoryTxnType.ADJUSTMENT_OUT)
      .reduce((sum, row) => sum + Number(row._sum.quantity ?? 0), 0);

    res.json({
      from: fromDate,
      to: toDate,
      entryCount,
      increaseQty,
      decreaseQty,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        transactionDate: row.createdAt,
        txnType: row.txnType,
        part: row.part,
        quantity: row.quantity,
        referenceType: row.referenceType,
        referenceId: row.referenceId,
        notes: row.notes,
        createdBy: getUserLabel(row.createdBy)
      }))
    });
  })
);

reportsRouter.get(
  '/purchase-invoices',
  validateQuery(supplierPurchasesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'purchase-invoices');
    const { shopId, shopIds, from, to, supplierId, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      supplierId?: string;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where = {
      shopId: { in: resolvedShopIds },
      orderDate: { gte: fromDate, lte: toDate },
      ...(supplierId ? { supplierId } : {})
    } as const;

    const orderCount = await prisma.purchaseOrder.count({ where });
    const pagination = resolvePagedReportWindow(page, pageSize, orderCount);
    const [amountTotals, quantityTotals, rows] = await Promise.all([
      prisma.purchaseOrder.aggregate({
        where,
        _sum: {
          totalAmount: true,
          returnedAmount: true,
          prepaymentAmount: true
        }
      }),
      prisma.purchaseOrderItem.aggregate({
        where: {
          purchaseOrder: where
        },
        _sum: {
          quantity: true,
          receivedQty: true,
          returnedQty: true
        }
      }),
      prisma.purchaseOrder.findMany({
        where,
        include: {
          supplier: true,
          createdBy: true,
          submittedBy: true,
          items: {
            select: {
              quantity: true,
              receivedQty: true,
              returnedQty: true
            }
          },
          deliveries: {
            orderBy: { receivedAt: 'desc' },
            take: 1,
            select: {
              doNo: true
            }
          },
          _count: {
            select: {
              deliveries: true
            }
          }
        },
        orderBy: { orderDate: 'desc' },
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    const mappedRows = rows.map((row) => {
      const orderedQty = row.items.reduce((sum, item) => sum + item.quantity, 0);
      const receivedQty = row.items.reduce((sum, item) => sum + item.receivedQty, 0);
      const returnedQty = row.items.reduce((sum, item) => sum + Number(item.returnedQty ?? 0), 0);
      const settlement = calculatePurchaseSettlement(row.totalAmount, row.returnedAmount, row.prepaymentAmount);
      return {
        orderNo: row.orderNo,
        orderDate: row.orderDate,
        status: row.status,
        supplier: row.supplier.name,
        ahlOrderNo: row.ahlOrderNo,
        paymentMethod: row.paymentMethod,
        paymentStatus: row.paymentStatus,
        totalAmount: settlement.totalAmount,
        returnedAmount: settlement.returnedAmount,
        netAmount: settlement.netAmount,
        prepaymentAmount: settlement.paidAmount,
        supplierCreditAmount: settlement.supplierCreditAmount,
        orderedQty,
        receivedQty,
        returnedQty,
        pendingQty: orderedQty - receivedQty,
        deliveries: row._count.deliveries,
        lastDo: row.deliveries[0]?.doNo ?? '-',
        createdBy: getUserLabel(row.createdBy),
        submittedBy: getUserLabel(row.submittedBy),
        notes: row.notes
      };
    });

    const summarizedSettlement = calculatePurchaseSettlement(
      amountTotals._sum.totalAmount,
      amountTotals._sum.returnedAmount,
      amountTotals._sum.prepaymentAmount
    );
    const orderedQtyTotal = Number(quantityTotals._sum.quantity ?? 0);
    const receivedQtyTotal = Number(quantityTotals._sum.receivedQty ?? 0);
    const returnedQtyTotal = Number(quantityTotals._sum.returnedQty ?? 0);

    res.json({
      from: fromDate,
      to: toDate,
      orderCount,
      totalAmount: summarizedSettlement.totalAmount,
      totalReturnedAmount: summarizedSettlement.returnedAmount,
      totalNetAmount: summarizedSettlement.netAmount,
      totalPrepayment: summarizedSettlement.paidAmount,
      totalSupplierCredit: summarizedSettlement.supplierCreditAmount,
      totalPendingQty: orderedQtyTotal - receivedQtyTotal,
      totalReturnedQty: returnedQtyTotal,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/store-warranties',
  validateQuery(warrantyQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'store-warranties');
    const { shopId, customerId, partId, status, page, pageSize } = req.query as {
      shopId: string;
      customerId?: string;
      partId?: string;
      status?: WarrantyStatus;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const where: Prisma.WarrantyWhereInput = {
      shopId,
      ...(customerId ? { customerId } : {}),
      ...(partId ? { partId } : {}),
      ...(status ? { status } : {})
    };
    const [totalRows, warrantySummaryRows] = await Promise.all([
      prisma.warranty.count({ where }),
      prisma.warranty.findMany({
        where,
        select: {
          status: true,
          _count: { select: { claims: true } }
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const rows = await prisma.warranty.findMany({
      where,
      include: {
        _count: { select: { claims: true } },
        customer: { select: { code: true, fullName: true } },
        part: { select: { code: true, name: true } },
        sale: { select: { invoiceNo: true } },
        serviceJob: { select: { jobNo: true } }
      },
      orderBy: { createdAt: 'desc' },
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const totalClaims = warrantySummaryRows.reduce((sum, row) => sum + Number(row._count.claims ?? 0), 0);
    const activeCount = warrantySummaryRows.filter((row) => row.status === WarrantyStatus.ACTIVE).length;
    const expiredCount = warrantySummaryRows.filter((row) => row.status === WarrantyStatus.EXPIRED).length;

    res.json({
      totalWarranties: totalRows,
      totalClaims,
      active: activeCount,
      expired: expiredCount,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        customer: getCustomerLabel(row.customer),
        part: getPartLabel(row.part),
        invoiceNo: row.sale?.invoiceNo ?? '-',
        jobNo: row.serviceJob?.jobNo ?? '-',
        warrantyProvider: row.warrantyProvider ?? '-',
        vehicleChassisNo: row.vehicleChassisNo ?? '-',
        vehicleEngineNo: row.vehicleEngineNo ?? '-',
        startDate: row.startDate,
        endDate: row.endDate,
        status: row.status,
        claims: row._count.claims,
        notes: row.notes
      }))
    });
  })
);

reportsRouter.get(
  '/sales-profit',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales-profit');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
      ...(partId || categoryId
        ? {
            items: {
              some: {
                ...(partId ? { partId } : {}),
                ...(categoryId ? { part: { categoryId } } : {})
              }
            }
          }
        : {})
    };

    const invoiceCount = await prisma.sale.count({ where });
    const pagination = resolvePagedReportWindow(page, pageSize, invoiceCount);
    const [revenueAggregate, summaryItems, rows] = await Promise.all([
      prisma.sale.aggregate({
        where,
        _sum: { netTotal: true }
      }),
      prisma.saleItem.findMany({
        where: { sale: where },
        select: {
          quantity: true,
          part: {
            select: {
              purchasePrice: true
            }
          }
        }
      }),
      prisma.sale.findMany({
        where,
        include: {
          shop: true,
          customer: true,
          _count: { select: { items: true } },
          items: {
            select: {
              quantity: true,
              part: {
                select: {
                  purchasePrice: true
                }
              }
            }
          }
        },
        orderBy: [{ saleDate: 'desc' }, { shop: { code: 'asc' } }],
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    const totalRevenue = toNumber(revenueAggregate._sum.netTotal);
    const totalCogs = summaryItems.reduce((sum, item) => sum + toNumber(item.part?.purchasePrice) * Number(item.quantity ?? 0), 0);
    const totalProfit = totalRevenue - totalCogs;

    const mappedRows = rows.map((row) => {
      const cogs = row.items.reduce((sum, item) => sum + toNumber(item.part?.purchasePrice) * Number(item.quantity ?? 0), 0);
      const netTotal = toNumber(row.netTotal);
      const grossProfit = netTotal - cogs;
      const marginPct = netTotal > 0 ? (grossProfit / netTotal) * 100 : 0;
      return {
        shop: getShopLabel(row.shop),
        invoiceNo: row.invoiceNo,
        saleDate: row.saleDate,
        customer: getCustomerLabel(row.customer),
        items: row._count.items,
        revenue: netTotal,
        costOfGoodsSold: cogs,
        grossProfit,
        marginPct: Number(marginPct.toFixed(2))
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount,
      totalRevenue,
      totalCogs,
      grossProfit: totalProfit,
      marginPct: totalRevenue > 0 ? Number(((totalProfit / totalRevenue) * 100).toFixed(2)) : 0,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/cash-ledger',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'cash-ledger');
    const { shopId, shopIds, from, to, accountHeadId, source, direction, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.FinancialTransactionWhereInput = {
      shopId: { in: resolvedShopIds },
      transactionDate: { gte: fromDate, lte: toDate },
      ...(accountHeadId ? { accountHeadId } : {}),
      ...(source ? { source } : {}),
      ...(direction ? { direction } : {}),
      ...(accountHeadId
        ? {}
        : {
            accountHead: {
              OR: [
                { name: { contains: 'cash', mode: 'insensitive' } },
                { code: { contains: 'cash', mode: 'insensitive' } },
                { type: { contains: 'cash', mode: 'insensitive' } }
              ]
            }
          })
    };

    const [txnCount, totalsByDirection] = await Promise.all([
      prisma.financialTransaction.count({ where }),
      prisma.financialTransaction.groupBy({
        by: ['direction'],
        where,
        _sum: { amount: true }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, txnCount);
    const cashPattern = '%cash%';
    const sqlConditions: Prisma.Sql[] = [
      Prisma.sql`txn."shopId" IN (${Prisma.join(resolvedShopIds)})`,
      Prisma.sql`txn."transactionDate" >= ${fromDate}`,
      Prisma.sql`txn."transactionDate" <= ${toDate}`
    ];

    if (accountHeadId) {
      sqlConditions.push(Prisma.sql`txn."accountHeadId" = ${accountHeadId}`);
    } else {
      sqlConditions.push(
        Prisma.sql`(
          head."name" ILIKE ${cashPattern}
          OR head."code" ILIKE ${cashPattern}
          OR CAST(head."type" AS TEXT) ILIKE ${cashPattern}
        )`
      );
    }

    if (source) {
      sqlConditions.push(Prisma.sql`txn."source" = CAST(${source} AS "FinancialSource")`);
    }

    if (direction) {
      sqlConditions.push(Prisma.sql`txn."direction" = CAST(${direction} AS "FinancialDirection")`);
    }

    const rows = await prisma.$queryRaw<
      Array<{
        transactionNo: string;
        transactionDate: Date;
        source: FinancialSource;
        description: string;
        direction: FinancialDirection;
        amount: Prisma.Decimal | number | string;
        runningBalance: Prisma.Decimal | number | string;
        shopCode: string | null;
        shopName: string | null;
        accountHeadCode: string | null;
        accountHeadName: string | null;
        createdByUsername: string | null;
        createdByFullName: string | null;
      }>
    >(Prisma.sql`
      WITH filtered AS (
        SELECT
          txn."transactionNo" AS "transactionNo",
          txn."transactionDate" AS "transactionDate",
          txn."source" AS "source",
          txn."description" AS "description",
          txn."direction" AS "direction",
          txn."amount" AS "amount",
          shop."code" AS "shopCode",
          shop."name" AS "shopName",
          head."code" AS "accountHeadCode",
          head."name" AS "accountHeadName",
          usr."username" AS "createdByUsername",
          usr."fullName" AS "createdByFullName",
          SUM(
            CASE
              WHEN txn."direction" = CAST(${FinancialDirection.DEBIT} AS "FinancialDirection") THEN txn."amount"
              ELSE -txn."amount"
            END
          ) OVER (
            PARTITION BY txn."shopId"
            ORDER BY txn."transactionDate" ASC, txn."createdAt" ASC, txn."id" ASC
          ) AS "runningBalance",
          ROW_NUMBER() OVER (
            ORDER BY shop."code" ASC, txn."transactionDate" ASC, txn."createdAt" ASC, txn."id" ASC
          ) AS "rowNum"
        FROM "FinancialTransaction" txn
        INNER JOIN "Shop" shop ON shop."id" = txn."shopId"
        INNER JOIN "AccountHead" head ON head."id" = txn."accountHeadId"
        LEFT JOIN "User" usr ON usr."id" = txn."createdById"
        WHERE ${Prisma.join(sqlConditions, ' AND ')}
      )
      SELECT
        "transactionNo",
        "transactionDate",
        "source",
        "description",
        "direction",
        "amount",
        "runningBalance",
        "shopCode",
        "shopName",
        "accountHeadCode",
        "accountHeadName",
        "createdByUsername",
        "createdByFullName"
      FROM filtered
      WHERE "rowNum" > ${pagination.offset}
        AND "rowNum" <= ${pagination.offset + pagination.pageSize}
      ORDER BY "rowNum" ASC
    `);

    const totalDebit = Number(
      totalsByDirection.find((entry) => entry.direction === FinancialDirection.DEBIT)?._sum.amount ?? 0
    );
    const totalCredit = Number(
      totalsByDirection.find((entry) => entry.direction === FinancialDirection.CREDIT)?._sum.amount ?? 0
    );

    const mappedRows = rows.map((row) => {
      const amount = toNumber(row.amount);
      return {
        shop: getShopLabel({ code: row.shopCode, name: row.shopName }),
        transactionNo: row.transactionNo,
        transactionDate: row.transactionDate,
        accountHead: `${row.accountHeadCode ?? '-'} - ${row.accountHeadName ?? '-'}`,
        source: row.source,
        description: row.description,
        debit: row.direction === FinancialDirection.DEBIT ? amount : 0,
        credit: row.direction === FinancialDirection.CREDIT ? amount : 0,
        balance: toNumber(row.runningBalance),
        createdBy: getUserLabel({ fullName: row.createdByFullName, username: row.createdByUsername })
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit,
      totalCredit,
      closingBalance: totalDebit - totalCredit,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/sales-ledger',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales-ledger');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(status ? { status } : { status: SaleStatus.CONFIRMED }),
      ...(partId || categoryId
        ? {
            items: {
              some: {
                ...(partId ? { partId } : {}),
                ...(categoryId ? { part: { categoryId } } : {})
              }
            }
          }
        : {})
    };

    const [invoiceCount, totals] = await Promise.all([
      prisma.sale.count({ where }),
      prisma.sale.aggregate({
        where,
        _sum: {
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, invoiceCount);
    const sqlConditions: Prisma.Sql[] = [
      Prisma.sql`sale."shopId" IN (${Prisma.join(resolvedShopIds)})`,
      Prisma.sql`sale."saleDate" >= ${fromDate}`,
      Prisma.sql`sale."saleDate" <= ${toDate}`,
      status
        ? Prisma.sql`sale."status" = CAST(${status} AS "SaleStatus")`
        : Prisma.sql`sale."status" = CAST(${SaleStatus.CONFIRMED} AS "SaleStatus")`
    ];

    if (customerId) {
      sqlConditions.push(Prisma.sql`sale."customerId" = ${customerId}`);
    }

    if (partId || categoryId) {
      const itemFilterSegments: Prisma.Sql[] = [Prisma.sql`item."saleId" = sale."id"`];
      if (partId) {
        itemFilterSegments.push(Prisma.sql`item."partId" = ${partId}`);
      }
      if (categoryId) {
        itemFilterSegments.push(Prisma.sql`part."categoryId" = ${categoryId}`);
      }
      sqlConditions.push(Prisma.sql`
        EXISTS (
          SELECT 1
          FROM "SaleItem" item
          LEFT JOIN "Part" part ON part."id" = item."partId"
          WHERE ${Prisma.join(itemFilterSegments, ' AND ')}
        )
      `);
    }

    const rows = await prisma.$queryRaw<
      Array<{
        invoiceNo: string;
        saleDate: Date;
        netTotal: Prisma.Decimal | number | string;
        paidTotal: Prisma.Decimal | number | string;
        dueTotal: Prisma.Decimal | number | string;
        runningDue: Prisma.Decimal | number | string;
        shopCode: string | null;
        shopName: string | null;
        customerCode: string | null;
        customerFullName: string | null;
        itemCount: number | bigint;
        createdByUsername: string | null;
        createdByFullName: string | null;
      }>
    >(Prisma.sql`
      WITH filtered AS (
        SELECT
          sale."invoiceNo" AS "invoiceNo",
          sale."saleDate" AS "saleDate",
          sale."netTotal" AS "netTotal",
          sale."paidTotal" AS "paidTotal",
          sale."dueTotal" AS "dueTotal",
          shop."code" AS "shopCode",
          shop."name" AS "shopName",
          customer."code" AS "customerCode",
          customer."fullName" AS "customerFullName",
          COALESCE(item_counts."itemCount", 0) AS "itemCount",
          usr."username" AS "createdByUsername",
          usr."fullName" AS "createdByFullName",
          SUM(sale."dueTotal") OVER (
            PARTITION BY sale."shopId"
            ORDER BY sale."saleDate" ASC, sale."createdAt" ASC, sale."id" ASC
          ) AS "runningDue",
          ROW_NUMBER() OVER (
            ORDER BY shop."code" ASC, sale."saleDate" ASC, sale."createdAt" ASC, sale."id" ASC
          ) AS "rowNum"
        FROM "Sale" sale
        INNER JOIN "Shop" shop ON shop."id" = sale."shopId"
        LEFT JOIN "Customer" customer ON customer."id" = sale."customerId"
        LEFT JOIN "User" usr ON usr."id" = sale."createdById"
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::int AS "itemCount"
          FROM "SaleItem" item_count
          WHERE item_count."saleId" = sale."id"
        ) item_counts ON TRUE
        WHERE ${Prisma.join(sqlConditions, ' AND ')}
      )
      SELECT
        "invoiceNo",
        "saleDate",
        "netTotal",
        "paidTotal",
        "dueTotal",
        "runningDue",
        "shopCode",
        "shopName",
        "customerCode",
        "customerFullName",
        "itemCount",
        "createdByUsername",
        "createdByFullName"
      FROM filtered
      WHERE "rowNum" > ${pagination.offset}
        AND "rowNum" <= ${pagination.offset + pagination.pageSize}
      ORDER BY "rowNum" ASC
    `);

    const mappedRows = rows.map((row) => ({
      shop: getShopLabel({ code: row.shopCode, name: row.shopName }),
      invoiceNo: row.invoiceNo,
      saleDate: row.saleDate,
      customer: getCustomerLabel({ code: row.customerCode, fullName: row.customerFullName }),
      items: Number(row.itemCount ?? 0),
      netTotal: toNumber(row.netTotal),
      paidTotal: toNumber(row.paidTotal),
      dueTotal: toNumber(row.dueTotal),
      runningDue: toNumber(row.runningDue),
      createdBy: getUserLabel({ fullName: row.createdByFullName, username: row.createdByUsername })
    }));

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount,
      totalNet: toNumber(totals._sum.netTotal),
      totalPaid: toNumber(totals._sum.paidTotal),
      totalDue: toNumber(totals._sum.dueTotal),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/ledger-summary',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'ledger-summary');
    const { shopId, shopIds, from, to, accountHeadId, source, direction, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.FinancialTransactionWhereInput = {
      shopId: { in: resolvedShopIds },
      transactionDate: { gte: fromDate, lte: toDate },
      ...(accountHeadId ? { accountHeadId } : {}),
      ...(source ? { source } : {}),
      ...(direction ? { direction } : {})
    };

    const [groupCountRows, directionTotals] = await Promise.all([
      prisma.financialTransaction.groupBy({
        by: ['shopId', 'accountHeadId'],
        where,
        _count: { _all: true }
      }),
      prisma.financialTransaction.groupBy({
        by: ['direction'],
        where,
        _sum: { amount: true }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, groupCountRows.length);

    const shopFilter = Prisma.sql`txn."shopId" IN (${Prisma.join(resolvedShopIds)})`;
    const sourceFilter = source ? Prisma.sql`AND txn.source = CAST(${source} AS "FinancialSource")` : Prisma.empty;
    const directionFilter = direction
      ? Prisma.sql`AND txn.direction = CAST(${direction} AS "FinancialDirection")`
      : Prisma.empty;
    const accountHeadFilter = accountHeadId ? Prisma.sql`AND txn."accountHeadId" = ${accountHeadId}` : Prisma.empty;

    const rows = await prisma.$queryRaw<
      Array<{
        shopCode: string | null;
        shopName: string | null;
        accountHeadCode: string | null;
        accountHeadName: string | null;
        accountHeadType: string | null;
        entries: bigint | number;
        debitTotal: Prisma.Decimal | number | null;
        creditTotal: Prisma.Decimal | number | null;
        rowNum: bigint | number;
      }>
    >(Prisma.sql`
      WITH grouped AS (
        SELECT
          shop.code AS "shopCode",
          shop.name AS "shopName",
          account.code AS "accountHeadCode",
          account.name AS "accountHeadName",
          account.type::text AS "accountHeadType",
          COUNT(*)::bigint AS entries,
          COALESCE(
            SUM(CASE WHEN txn.direction = CAST(${FinancialDirection.DEBIT} AS "FinancialDirection") THEN txn.amount ELSE 0 END),
            0
          ) AS "debitTotal",
          COALESCE(
            SUM(CASE WHEN txn.direction = CAST(${FinancialDirection.CREDIT} AS "FinancialDirection") THEN txn.amount ELSE 0 END),
            0
          ) AS "creditTotal"
        FROM "FinancialTransaction" txn
        INNER JOIN "Shop" shop ON shop.id = txn."shopId"
        INNER JOIN "AccountHead" account ON account.id = txn."accountHeadId"
        WHERE ${shopFilter}
          AND txn."transactionDate" >= ${fromDate}
          AND txn."transactionDate" <= ${toDate}
          ${accountHeadFilter}
          ${sourceFilter}
          ${directionFilter}
        GROUP BY shop.code, shop.name, account.code, account.name, account.type
      ),
      numbered AS (
        SELECT
          grouped.*,
          ROW_NUMBER() OVER (ORDER BY "shopCode" ASC, "accountHeadName" ASC, "accountHeadCode" ASC) AS "rowNum"
        FROM grouped
      )
      SELECT *
      FROM numbered
      WHERE "rowNum" > ${pagination.offset}
        AND "rowNum" <= ${pagination.offset + pagination.pageSize}
      ORDER BY "rowNum" ASC
    `);

    const totalDebit = directionTotals.find((row) => row.direction === FinancialDirection.DEBIT)?._sum.amount;
    const totalCredit = directionTotals.find((row) => row.direction === FinancialDirection.CREDIT)?._sum.amount;
    const mappedRows = rows.map((row) => {
      const debitTotal = toNumber(row.debitTotal);
      const creditTotal = toNumber(row.creditTotal);
      return {
        shop: getShopLabel({ code: row.shopCode, name: row.shopName }),
        accountHead: `${row.accountHeadCode ?? '-'} - ${row.accountHeadName ?? '-'}`,
        type: row.accountHeadType ?? '-',
        entries: Number(row.entries ?? 0),
        debitTotal,
        creditTotal,
        netBalance: creditTotal - debitTotal
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit: toNumber(totalDebit),
      totalCredit: toNumber(totalCredit),
      netBalance: toNumber(totalCredit) - toNumber(totalDebit),
      rows: mappedRows,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/ledger-summary-last-payment',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'ledger-summary-last-payment');
    const { shopId, shopIds, from, to, accountHeadId, source, direction, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.FinancialTransactionWhereInput = {
      shopId: { in: resolvedShopIds },
      transactionDate: { gte: fromDate, lte: toDate },
      ...(accountHeadId ? { accountHeadId } : {}),
      ...(source ? { source } : {}),
      ...(direction ? { direction } : {})
    };
    const [groupCountRows, directionTotals] = await Promise.all([
      prisma.financialTransaction.groupBy({
        by: ['shopId', 'accountHeadId'],
        where,
        _count: { _all: true }
      }),
      prisma.financialTransaction.groupBy({
        by: ['direction'],
        where,
        _sum: { amount: true }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, groupCountRows.length);

    const shopFilter = Prisma.sql`txn."shopId" IN (${Prisma.join(resolvedShopIds)})`;
    const sourceFilter = source ? Prisma.sql`AND txn.source = CAST(${source} AS "FinancialSource")` : Prisma.empty;
    const directionFilter = direction
      ? Prisma.sql`AND txn.direction = CAST(${direction} AS "FinancialDirection")`
      : Prisma.empty;
    const accountHeadFilter = accountHeadId ? Prisma.sql`AND txn."accountHeadId" = ${accountHeadId}` : Prisma.empty;
    const paymentSources = Prisma.join(
      Object.values(FinancialSource)
        .filter((entry) => isLedgerPaymentSource(entry))
        .map((entry) => Prisma.sql`CAST(${entry} AS "FinancialSource")`)
    );

    const rows = await prisma.$queryRaw<
      Array<{
        shopCode: string | null;
        shopName: string | null;
        accountHeadCode: string | null;
        accountHeadName: string | null;
        accountHeadType: string | null;
        entries: bigint | number;
        debitTotal: Prisma.Decimal | number | null;
        creditTotal: Prisma.Decimal | number | null;
        lastPaymentDate: Date | null;
        lastPaymentAmount: Prisma.Decimal | number | null;
        rowNum: bigint | number;
      }>
    >(Prisma.sql`
      WITH grouped AS (
        SELECT
          shop.code AS "shopCode",
          shop.name AS "shopName",
          account.code AS "accountHeadCode",
          account.name AS "accountHeadName",
          account.type::text AS "accountHeadType",
          COUNT(*)::bigint AS entries,
          COALESCE(
            SUM(CASE WHEN txn.direction = CAST(${FinancialDirection.DEBIT} AS "FinancialDirection") THEN txn.amount ELSE 0 END),
            0
          ) AS "debitTotal",
          COALESCE(
            SUM(CASE WHEN txn.direction = CAST(${FinancialDirection.CREDIT} AS "FinancialDirection") THEN txn.amount ELSE 0 END),
            0
          ) AS "creditTotal",
          MAX(
            CASE
              WHEN txn.direction = CAST(${FinancialDirection.CREDIT} AS "FinancialDirection")
                AND txn.source IN (${paymentSources})
              THEN txn."transactionDate"
              ELSE NULL
            END
          ) AS "lastPaymentDate",
          (
            ARRAY_AGG(
              CASE
                WHEN txn.direction = CAST(${FinancialDirection.CREDIT} AS "FinancialDirection")
                  AND txn.source IN (${paymentSources})
                THEN txn.amount
                ELSE NULL
              END
              ORDER BY txn."transactionDate" DESC, txn."createdAt" DESC, txn.id DESC
            )
          )[1] AS "lastPaymentAmount"
        FROM "FinancialTransaction" txn
        INNER JOIN "Shop" shop ON shop.id = txn."shopId"
        INNER JOIN "AccountHead" account ON account.id = txn."accountHeadId"
        WHERE ${shopFilter}
          AND txn."transactionDate" >= ${fromDate}
          AND txn."transactionDate" <= ${toDate}
          ${accountHeadFilter}
          ${sourceFilter}
          ${directionFilter}
        GROUP BY shop.code, shop.name, account.code, account.name, account.type
      ),
      numbered AS (
        SELECT
          grouped.*,
          ROW_NUMBER() OVER (
            ORDER BY "shopCode" ASC, "lastPaymentDate" DESC NULLS LAST, "accountHeadName" ASC, "accountHeadCode" ASC
          ) AS "rowNum"
        FROM grouped
      )
      SELECT *
      FROM numbered
      WHERE "rowNum" > ${pagination.offset}
        AND "rowNum" <= ${pagination.offset + pagination.pageSize}
      ORDER BY "rowNum" ASC
    `);

    const totalDebit = directionTotals.find((row) => row.direction === FinancialDirection.DEBIT)?._sum.amount;
    const totalCredit = directionTotals.find((row) => row.direction === FinancialDirection.CREDIT)?._sum.amount;
    const mappedRows = rows.map((row) => {
      const debitTotal = toNumber(row.debitTotal);
      const creditTotal = toNumber(row.creditTotal);
      return {
        shop: getShopLabel({ code: row.shopCode, name: row.shopName }),
        accountHead: `${row.accountHeadCode ?? '-'} - ${row.accountHeadName ?? '-'}`,
        type: row.accountHeadType ?? '-',
        entries: Number(row.entries ?? 0),
        debitTotal,
        creditTotal,
        netBalance: creditTotal - debitTotal,
        lastPaymentDate: row.lastPaymentDate,
        lastPaymentAmount: toNumber(row.lastPaymentAmount)
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      totalDebit: toNumber(totalDebit),
      totalCredit: toNumber(totalCredit),
      netBalance: toNumber(totalCredit) - toNumber(totalDebit),
      rows: mappedRows,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/tyres-customer-wise',
  validateQuery(rangeQuery.extend({ customerId: z.string().uuid().optional() })),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-customer-wise');
    const { shopId, from, to, customerId } = req.query as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
    };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        ...(customerId ? { customerId } : {}),
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { customer: true, items: { include: { part: { include: { category: true } } } } }
    });

    const grouped = new Map<string, { customer: string; invoices: number; qty: number; amount: number }>();
    sales.forEach((sale) => {
      const customerLabel = getCustomerLabel(sale.customer);
      const tyreItems = sale.items.filter((item) => item.part && isTyrePart(item.part));
      if (!tyreItems.length) {
        return;
      }
      const entry = grouped.get(customerLabel) ?? { customer: customerLabel, invoices: 0, qty: 0, amount: 0 };
      entry.invoices += 1;
      entry.qty += tyreItems.reduce((sum, item) => sum + item.quantity, 0);
      entry.amount += tyreItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0);
      grouped.set(customerLabel, entry);
    });

    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({
      from: fromDate,
      to: toDate,
      customerCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/tyres-invoice-wise',
  validateQuery(rangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-invoice-wise');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { customer: true, items: { include: { part: { include: { category: true } } } } },
      orderBy: { saleDate: 'desc' }
    });

    const rows = sales
      .map((sale) => {
        const tyreItems = sale.items.filter((item) => item.part && isTyrePart(item.part));
        if (!tyreItems.length) {
          return null;
        }
        return {
          invoiceNo: sale.invoiceNo,
          saleDate: sale.saleDate,
          customer: getCustomerLabel(sale.customer),
          items: tyreItems.length,
          qty: tyreItems.reduce((sum, item) => sum + item.quantity, 0),
          amount: tyreItems.reduce((sum, item) => sum + toNumber(item.lineTotal), 0)
        };
      })
      .filter((row): row is NonNullable<typeof row> => !!row);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: rows.length,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      rows
    });
  })
);

reportsRouter.get(
  '/tyres-graphics',
  validateQuery(rangeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'tyres-graphics');
    const { shopId, from, to } = req.query as { shopId: string; from?: string; to?: string };
    assertShopAccess(req, shopId);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId,
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED,
        items: { some: { part: { OR: [{ name: { contains: 'tyre', mode: 'insensitive' } }, { name: { contains: 'tire', mode: 'insensitive' } }, { code: { contains: 'tyre', mode: 'insensitive' } }, { code: { contains: 'tire', mode: 'insensitive' } }, { category: { name: { contains: 'tyre', mode: 'insensitive' } } }, { category: { name: { contains: 'tire', mode: 'insensitive' } } }] } } }
      },
      include: { items: { include: { part: { include: { category: true } } } } }
    });

    const grouped = new Map<string, { part: string; qty: number; amount: number; invoices: number }>();
    sales.forEach((sale) => {
      const seenParts = new Set<string>();
      sale.items.forEach((item) => {
        if (!item.part || !isTyrePart(item.part)) {
          return;
        }
        const label = getPartLabel(item.part);
        const entry = grouped.get(label) ?? { part: label, qty: 0, amount: 0, invoices: 0 };
        entry.qty += item.quantity;
        entry.amount += toNumber(item.lineTotal);
        if (!seenParts.has(label)) {
          entry.invoices += 1;
          seenParts.add(label);
        }
        grouped.set(label, entry);
      });
    });

    const rows = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    res.json({
      from: fromDate,
      to: toDate,
      totalQty: rows.reduce((sum, row) => sum + row.qty, 0),
      totalAmount: rows.reduce((sum, row) => sum + row.amount, 0),
      distinctTyres: rows.length,
      rows
    });
  })
);

reportsRouter.get(
  '/sale-trend',
  validateQuery(saleTrendQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sale-trend');
    const { shopId, shopIds, from, to, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const sales = await prisma.sale.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        saleDate: { gte: fromDate, lte: toDate },
        status: SaleStatus.CONFIRMED
      },
      select: {
        shopId: true,
        saleDate: true,
        netTotal: true,
        paidTotal: true,
        dueTotal: true,
        shop: {
          select: {
            code: true,
            name: true
          }
        }
      },
      orderBy: [{ saleDate: 'asc' }, { shopId: 'asc' }]
    });

    const trend = new Map<string, { shop: string; period: string; invoices: number; netTotal: number; paidTotal: number; dueTotal: number; sortKey: number }>();
    sales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('day');
      const key = `${sale.shopId}:${bucket.format('YYYY-MM-DD')}`;
      const entry = trend.get(key) ?? {
        shop: getShopLabel(sale.shop),
        period: bucket.format('DD MMM YYYY'),
        invoices: 0,
        netTotal: 0,
        paidTotal: 0,
        dueTotal: 0,
        sortKey: bucket.valueOf()
      };
      entry.invoices += 1;
      entry.netTotal += toNumber(sale.netTotal);
      entry.paidTotal += toNumber(sale.paidTotal);
      entry.dueTotal += toNumber(sale.dueTotal);
      trend.set(key, entry);
    });

    const groupedRows = Array.from(trend.values()).sort((a, b) => a.sortKey - b.sortKey);
    const pagination = resolvePagedReportWindow(page, pageSize, groupedRows.length);
    const rows = groupedRows.slice(pagination.offset, pagination.offset + pagination.pageSize);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount: sales.length,
      totalNet: sales.reduce((sum, sale) => sum + toNumber(sale.netTotal), 0),
      totalPaid: sales.reduce((sum, sale) => sum + toNumber(sale.paidTotal), 0),
      totalDue: sales.reduce((sum, sale) => sum + toNumber(sale.dueTotal), 0),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows
    });
  })
);

reportsRouter.get(
  '/salesman-sale',
  validateQuery(salesmanSaleQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'salesman-sale');
    const { shopId, shopIds, from, to, employeeId, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      employeeId?: string;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const where: Prisma.SaleWhereInput = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      status: SaleStatus.CONFIRMED,
      ...(employeeId ? { createdById: employeeId } : {})
    };

    const sales = await prisma.sale.findMany({
      where,
      select: {
        shopId: true,
        netTotal: true,
        paidTotal: true,
        dueTotal: true,
        shop: {
          select: {
            code: true,
            name: true
          }
        },
        createdBy: {
          select: {
            fullName: true,
            username: true
          }
        }
      }
    });

    const grouped = new Map<string, { shop: string; salesman: string; invoices: number; netTotal: number; paidTotal: number; dueTotal: number }>();
    sales.forEach((sale) => {
      const salesman = getUserLabel(sale.createdBy) || 'Unassigned';
      const key = `${sale.shopId}:${salesman}`;
      const entry = grouped.get(key) ?? {
        shop: getShopLabel(sale.shop),
        salesman,
        invoices: 0,
        netTotal: 0,
        paidTotal: 0,
        dueTotal: 0
      };
      entry.invoices += 1;
      entry.netTotal += toNumber(sale.netTotal);
      entry.paidTotal += toNumber(sale.paidTotal);
      entry.dueTotal += toNumber(sale.dueTotal);
      grouped.set(key, entry);
    });

    const sortedRows = Array.from(grouped.values()).sort((a, b) => b.netTotal - a.netTotal);

    const pagination = resolvePagedReportWindow(page, pageSize, sortedRows.length);
    const pagedRows = sortedRows.slice(pagination.offset, pagination.offset + pagination.pageSize);
    const rows = pagedRows.map((row) => ({
      ...row,
      avgInvoice: row.invoices > 0 ? Number((row.netTotal / row.invoices).toFixed(2)) : 0
    }));

    res.json({
      from: fromDate,
      to: toDate,
      salesmen: sortedRows.length,
      invoiceCount: sales.length,
      totalNet: sales.reduce((sum, sale) => sum + toNumber(sale.netTotal), 0),
      totalPaid: sales.reduce((sum, sale) => sum + toNumber(sale.paidTotal), 0),
      totalDue: sales.reduce((sum, sale) => sum + toNumber(sale.dueTotal), 0),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows
    });
  })
);

reportsRouter.get(
  '/cost-of-goods-sold',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'cost-of-goods-sold');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const { fromDate, toDate } = resolveRange(from, to);
    const saleWhere: Prisma.SaleWhereInput = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(status ? { status } : { status: SaleStatus.CONFIRMED })
    };

    const itemWhere: Prisma.SaleItemWhereInput = {
      sale: saleWhere,
      ...(partId ? { partId } : {}),
      ...(categoryId ? { part: { categoryId } } : {})
    };

    const totalRows = await prisma.saleItem.count({ where: itemWhere });
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);
    const [summaryRows, rows] = await Promise.all([
      prisma.saleItem.findMany({
        where: itemWhere,
        select: {
          quantity: true,
          unitPrice: true,
          lineTotal: true,
          part: {
            select: {
              purchasePrice: true
            }
          }
        }
      }),
      prisma.saleItem.findMany({
        where: itemWhere,
        include: {
          part: true,
          sale: {
            include: {
              shop: true,
              customer: true
            }
          }
        },
        orderBy: [{ sale: { saleDate: 'desc' } }, { id: 'asc' }],
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    const mappedRows = rows
      .map((item) => {
        const unitCost = toNumber(item.part?.purchasePrice);
        const unitPrice = toNumber(item.unitPrice);
        const quantitySold = Number(item.quantity ?? 0);
        const costOfGoodsSold = unitCost * quantitySold;
        const revenue = toNumber(item.lineTotal);
        return {
          shop: getShopLabel(item.sale.shop),
          invoiceNo: item.sale.invoiceNo,
          saleDate: item.sale.saleDate,
          customer: getCustomerLabel(item.sale.customer),
          part: getPartLabel(item.part) || item.description,
          quantitySold,
          unitCost,
          unitPrice,
          costOfGoodsSold,
          revenue,
          grossProfit: revenue - costOfGoodsSold
        };
      })
      .sort((a, b) => b.costOfGoodsSold - a.costOfGoodsSold);

    const totalRevenue = summaryRows.reduce((sum, row) => sum + toNumber(row.lineTotal), 0);
    const totalCogs = summaryRows.reduce(
      (sum, row) => sum + toNumber(row.part?.purchasePrice) * Number(row.quantity ?? 0),
      0
    );

    res.json({
      from: fromDate,
      to: toDate,
      totalRevenue,
      totalCogs,
      grossProfit: totalRevenue - totalCogs,
      distinctItems: totalRows,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: mappedRows
    });
  })
);

reportsRouter.get(
  '/sales',
  validateQuery(salesReportQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'sales');
    const { shopId, shopIds, from, to, customerId, partId, categoryId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      customerId?: string;
      partId?: string;
      categoryId?: string;
      status?: SaleStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const where = {
      shopId: { in: resolvedShopIds },
      saleDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      status: status ?? SaleStatus.CONFIRMED,
      ...(partId || categoryId
        ? {
            items: {
              some: {
                ...(partId ? { partId } : {}),
                ...(categoryId ? { part: { categoryId } } : {})
              }
            }
          }
        : {})
    } as const;

    const invoiceCount = await prisma.sale.count({ where });
    const pagination = resolvePagedReportWindow(page, pageSize, invoiceCount);
    const [totals, sales] = await Promise.all([
      prisma.sale.aggregate({
        where,
        _sum: {
          subTotal: true,
          discountTotal: true,
          taxTotal: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        include: {
          shop: true,
          customer: true,
          items: { include: { part: true } }
        },
        orderBy: [{ saleDate: 'desc' }, { shop: { code: 'asc' } }],
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    res.json({
      from: fromDate,
      to: toDate,
      invoiceCount,
      totalSubTotal: toNumber(totals._sum.subTotal),
      totalDiscountTotal: toNumber(totals._sum.discountTotal),
      totalTaxTotal: toNumber(totals._sum.taxTotal),
      totalNet: toNumber(totals._sum.netTotal),
      totalPaid: toNumber(totals._sum.paidTotal),
      totalDue: toNumber(totals._sum.dueTotal),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: sales.map((sale) => ({
        ...sale,
        shop: getShopLabel(sale.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/customer-sales-history/:customerId',
  validateQuery(customerHistoryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'customer-sales-history');
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.customerId } });
    assertShopAccess(req, customer.shopId);

    const { from, to, partId, categoryId, page, pageSize } = req.query as {
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      page?: number;
      pageSize?: number;
    };
    const fromDate = from ? new Date(from) : undefined;
    const toDate = to ? new Date(to) : undefined;

    const where: Prisma.SaleWhereInput = {
      customerId: customer.id,
      status: SaleStatus.CONFIRMED,
      ...(fromDate || toDate
        ? {
            saleDate: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {})
            }
          }
        : {}),
      ...(partId || categoryId
        ? {
            items: {
              some: {
                ...(partId ? { partId } : {}),
                ...(categoryId ? { part: { categoryId } } : {})
              }
            }
          }
        : {})
    };

    const totalOrders = await prisma.sale.count({ where });
    const pagination = resolvePagedReportWindow(page, pageSize, totalOrders);

    const [totals, trendSales, groupedItems, pagedRows] = await Promise.all([
      prisma.sale.aggregate({
        where,
        _sum: {
          subTotal: true,
          discountTotal: true,
          taxTotal: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        }
      }),
      prisma.sale.findMany({
        where,
        select: {
          saleDate: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true
        },
        orderBy: { saleDate: 'desc' }
      }),
      prisma.saleItem.groupBy({
        by: ['partId', 'description'],
        where: {
          sale: where
        },
        _sum: {
          quantity: true,
          lineTotal: true
        },
        _count: {
          _all: true
        }
      }),
      prisma.sale.findMany({
        where,
        select: {
          id: true,
          invoiceNo: true,
          saleDate: true,
          status: true,
          subTotal: true,
          discountTotal: true,
          taxTotal: true,
          netTotal: true,
          paidTotal: true,
          dueTotal: true,
          items: {
            select: {
              id: true,
              description: true,
              quantity: true,
              unitPrice: true,
              lineTotal: true,
              part: {
                select: {
                  id: true,
                  code: true,
                  name: true
                }
              }
            }
          }
        },
        orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
        skip: pagination.offset,
        take: pagination.pageSize
      })
    ]);

    const trendBuckets = new Map<string, { label: string; sortKey: number; revenue: number; invoices: number; paid: number; due: number }>();
    trendSales.forEach((sale) => {
      const bucket = dayjs(sale.saleDate).startOf('week');
      const key = bucket.format('YYYY-MM-DD');
      const entry = trendBuckets.get(key) ?? {
        label: bucket.format('DD MMM'),
        sortKey: bucket.valueOf(),
        revenue: 0,
        invoices: 0,
        paid: 0,
        due: 0
      };
      entry.revenue += toNumber(sale.netTotal);
      entry.invoices += 1;
      entry.paid += toNumber(sale.paidTotal);
      entry.due += toNumber(sale.dueTotal);
      trendBuckets.set(key, entry);
    });

    const partIds = Array.from(new Set(groupedItems.map((row) => row.partId).filter((value): value is string => Boolean(value))));
    const parts = partIds.length
      ? await prisma.part.findMany({
          where: { id: { in: partIds } },
          select: { id: true, code: true, name: true }
        })
      : [];
    const partMap = new Map(parts.map((part) => [part.id, part]));

    const topItems = groupedItems
      .map((row) => {
        const part = row.partId ? partMap.get(row.partId) : null;
        return {
          label: part ? getPartLabel(part) || row.description || 'Service Item' : row.description || 'Service Item',
          qty: toNumber(row._sum.quantity),
          revenue: toNumber(row._sum.lineTotal),
          invoices: Number(row._count._all ?? 0)
        };
      })
      .sort((left, right) => right.revenue - left.revenue)
      .slice(0, 8);

    res.json({
      customer,
      totalOrders,
      totalSubTotal: toNumber(totals._sum.subTotal),
      totalDiscountTotal: toNumber(totals._sum.discountTotal),
      totalTaxTotal: toNumber(totals._sum.taxTotal),
      totalSpent: toNumber(totals._sum.netTotal),
      totalPaid: toNumber(totals._sum.paidTotal),
      totalDue: toNumber(totals._sum.dueTotal),
      trendBreakdown: Array.from(trendBuckets.values())
        .sort((left, right) => left.sortKey - right.sortKey)
        .slice(-12),
      topItems,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: pagedRows
    });
  })
);

reportsRouter.get(
  '/inventory-stock',
  validateQuery(inventoryStockQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inventory-stock');
    const { shopId, shopIds, categoryId, partId, lowStockOnly, reorderLevelMissingOnly, page, pageSize } = req.query as unknown as {
      shopId?: string;
      shopIds?: string[];
      categoryId?: string;
      partId?: string;
      lowStockOnly?: boolean;
      reorderLevelMissingOnly?: boolean;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const stock = await prisma.inventoryStock.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        ...(partId ? { partId } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      select: {
        id: true,
        shopId: true,
        partId: true,
        quantity: true,
        reserved: true,
        updatedAt: true,
        part: {
          select: {
            id: true,
            code: true,
            name: true,
            categoryId: true,
            purchasePrice: true,
            salePrice: true,
            reorderLevel: true,
            isArchived: true
          }
        },
        shop: {
          select: {
            code: true,
            name: true
          }
        }
      },
      orderBy: [{ shop: { code: 'asc' } }, { part: { name: 'asc' } }]
    });

    const reorderManagedLowStock = stock.filter(
      (item) =>
        !item.part.isArchived &&
        !String(item.part.code ?? '').startsWith('99999') &&
        Number(item.part.reorderLevel ?? 0) > 0 &&
        Number(item.quantity ?? 0) <= Number(item.part.reorderLevel ?? 0)
    );
    const reorderLevelMissing = stock.filter(
      (item) =>
        !item.part.isArchived &&
        !String(item.part.code ?? '').startsWith('99999') &&
        Number(item.part.reorderLevel ?? 0) <= 0 &&
        Number(item.quantity ?? 0) <= 0
    );
    const filteredRows = reorderLevelMissingOnly ? reorderLevelMissing : lowStockOnly ? reorderManagedLowStock : stock;
    const totalQty = filteredRows.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
    const totalReserved = filteredRows.reduce((sum, item) => sum + Number(item.reserved ?? 0), 0);
    const totalShortByQty = filteredRows.reduce((sum, item) => {
      const reorderLevel = Number(item.part.reorderLevel ?? 0);
      const quantity = Number(item.quantity ?? 0);
      return sum + Math.max(reorderLevel - quantity, 0);
    }, 0);
    const outOfStockCount = filteredRows.filter((item) => Number(item.quantity ?? 0) <= 0).length;
    const topStockRows = filteredRows
      .map((item) => {
        const reorderLevel = Number(item.part.reorderLevel ?? 0);
        const quantity = Number(item.quantity ?? 0);
        const reserved = Number(item.reserved ?? 0);
        const stockValue = quantity * Number(item.part.purchasePrice ?? item.part.salePrice ?? 0);
        return {
          label: `${item.part.code} - ${item.part.name}`,
          qty: quantity,
          reserved,
          reorderLevel,
          stockValue
        };
      })
      .sort((left, right) => right.qty - left.qty);
    const pagination = resolvePagedReportWindow(page, pageSize, filteredRows.length);
    const visibleRows = filteredRows.slice(pagination.offset, pagination.offset + pagination.pageSize);

    res.json({
      rows: visibleRows.map((item) => {
        const reorderLevel = Number(item.part.reorderLevel ?? 0);
        const quantity = Number(item.quantity ?? 0);
        return {
          ...item,
          shop: getShopLabel(item.shop),
          reorderLevel,
          shortByQty: Math.max(reorderLevel - quantity, 0),
          lowStockState:
            reorderLevel <= 0 && quantity <= 0 && !String(item.part.code ?? '').startsWith('99999')
              ? 'REORDER_NOT_SET'
              : reorderLevel > 0 && quantity <= reorderLevel
                ? quantity <= 0
                  ? 'AT_ZERO'
                  : 'BELOW_REORDER'
                : 'HEALTHY'
        };
      }),
      lowStockCount: reorderManagedLowStock.length,
      reorderLevelMissingCount: reorderLevelMissing.length,
      totalQty,
      totalReserved,
      totalShortByQty,
      outOfStockCount,
      topStockRows: topStockRows.slice(0, 10),
      topLowStockRows: topStockRows
        .filter((item) => item.reorderLevel > 0 && item.qty <= item.reorderLevel)
        .sort((left, right) => left.qty - right.qty)
        .slice(0, 10),
      topMissingReorderRows: topStockRows
        .filter((item) => item.reorderLevel <= 0 && item.qty <= 0)
        .sort((left, right) => left.label.localeCompare(right.label))
        .slice(0, 10),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/inventory-movement',
  validateQuery(inventoryMovementQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inventory-movement');
    const { shopId, shopIds, from, to, partId, categoryId, txnType, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      partId?: string;
      categoryId?: string;
      txnType?: InventoryTxnType;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const movement = await prisma.inventoryTransaction.findMany({
      where: {
        shopId: { in: resolvedShopIds },
        createdAt: { gte: fromDate, lte: toDate },
        ...(partId ? { partId } : {}),
        ...(txnType ? { txnType } : {}),
        ...(categoryId ? { part: { categoryId } } : {})
      },
      select: {
        id: true,
        shopId: true,
        partId: true,
        txnType: true,
        quantity: true,
        referenceType: true,
        referenceId: true,
        notes: true,
        createdAt: true,
        part: {
          select: {
            id: true,
            code: true,
            name: true
          }
        },
        shop: {
          select: {
            code: true,
            name: true
          }
        }
      },
      orderBy: [{ createdAt: 'desc' }, { shop: { code: 'asc' } }]
    });

    const movementByType = new Map<string, { qty: number; count: number }>();
    const partMap = new Map<string, number>();
    let inboundQty = 0;
    let outboundQty = 0;

    for (const entry of movement) {
      const qty = Math.abs(Number(entry.quantity ?? 0));
      const typeLabel = String(entry.txnType ?? 'OTHER');
      const existing = movementByType.get(typeLabel) ?? { qty: 0, count: 0 };
      existing.qty += qty;
      existing.count += 1;
      movementByType.set(typeLabel, existing);

      if (getInventoryDirection(entry.txnType) === 'IN') {
        inboundQty += qty;
      } else {
        outboundQty += qty;
      }

      const partLabel = entry.part ? `${entry.part.code} - ${entry.part.name}` : String(entry.partId ?? 'Unknown Part');
      partMap.set(partLabel, (partMap.get(partLabel) ?? 0) + qty);
    }

    const pagination = resolvePagedReportWindow(page, pageSize, movement.length);
    const visibleRows = movement.slice(pagination.offset, pagination.offset + pagination.pageSize);

    res.json({
      rows: visibleRows.map((entry) => ({
        ...entry,
        shop: getShopLabel(entry.shop)
      })),
      count: movement.length,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      inboundQty,
      outboundQty,
      uniquePartCount: partMap.size,
      movementByType: Array.from(movementByType.entries())
        .sort((left, right) => right[1].qty - left[1].qty)
        .map(([label, value]) => ({ label, qty: value.qty, count: value.count })),
      topMovedParts: Array.from(partMap.entries())
        .sort((left, right) => right[1] - left[1])
        .slice(0, 10)
        .map(([label, qty]) => ({ label, qty }))
    });
  })
);

reportsRouter.get(
  '/service-bookings',
  validateQuery(serviceBookingsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-bookings');
    const { shopId, from, to, customerId, serviceTypeId, status, page, pageSize } = req.query as unknown as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      status?: BookingStatus;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();
    const where: Prisma.ServiceBookingWhereInput = {
      shopId,
      preferredDate: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(serviceTypeId ? { serviceTypeId } : {}),
      ...(status ? { status } : {})
    };
    const [bookingCount, completedJobs] = await Promise.all([
      prisma.serviceBooking.count({ where }),
      prisma.serviceBooking.count({
        where: {
          ...where,
          job: { isNot: null }
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, bookingCount);
    const bookings = await prisma.serviceBooking.findMany({
      where,
      include: { customer: true, serviceType: true, job: true },
      orderBy: { preferredDate: 'desc' },
      skip: pagination.offset,
      take: pagination.pageSize
    });

    res.json({
      rows: bookings,
      count: bookingCount,
      completedJobs,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/service-jobs-status',
  validateQuery(serviceJobsQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'service-jobs-status');
    const { shopId, from, to, customerId, serviceTypeId, assignedToId, platformId, status, page, pageSize } = req.query as unknown as {
      shopId: string;
      from?: string;
      to?: string;
      customerId?: string;
      serviceTypeId?: string;
      assignedToId?: string;
      platformId?: string;
      status?: ServiceJobStatus;
      page?: number;
      pageSize?: number;
    };
    assertShopAccess(req, shopId);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('day').toDate();
    const where: Prisma.ServiceJobWhereInput = {
      shopId,
      openedAt: { gte: fromDate, lte: toDate },
      ...(customerId ? { customerId } : {}),
      ...(serviceTypeId ? { serviceTypeId } : {}),
      ...(assignedToId ? { assignedToId } : {}),
      ...(platformId ? { platformId } : {}),
      ...(status ? { status } : {})
    };
    const [jobCount, groupedRows, summaryJobs] = await Promise.all([
      prisma.serviceJob.count({ where }),
      prisma.serviceJob.groupBy({
        by: ['status'],
        where,
        _count: { _all: true }
      }),
      prisma.serviceJob.findMany({
        where,
        select: {
          grandTotal: true,
          openedAt: true,
          platformAssignedAt: true,
          inspectionAt: true,
          inspectionDoneAt: true,
          completedAt: true,
          closedAt: true
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, jobCount);
    const jobs = await prisma.serviceJob.findMany({
      where,
      include: {
        customer: true,
        serviceType: true,
        assignedTo: true,
        platform: true,
        previousPlatform: true
      },
      orderBy: [{ openedAt: 'desc' }, { createdAt: 'desc' }],
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const grouped = groupedRows.reduce<Record<string, number>>((acc, row) => {
      acc[row.status] = Number(row._count._all ?? 0);
      return acc;
    }, {});

    const totals = summaryJobs.reduce(
      (acc, job) => {
        acc.grandTotal += Number(job.grandTotal ?? 0);
        acc.unassignedMinutes += job.platformAssignedAt ? getPhaseMinutes(job.openedAt, job.platformAssignedAt) : getPhaseMinutes(job.openedAt);
        acc.onLiftMinutes += job.platformAssignedAt
          ? getPhaseMinutes(job.platformAssignedAt, job.inspectionAt ?? job.completedAt ?? job.closedAt)
          : 0;
        acc.inspectionMinutes += job.inspectionAt
          ? getPhaseMinutes(job.inspectionAt, job.inspectionDoneAt ?? job.completedAt ?? job.closedAt)
          : 0;
        return acc;
      },
      { grandTotal: 0, unassignedMinutes: 0, onLiftMinutes: 0, inspectionMinutes: 0 }
    );

    const rows = jobs.map((job) => {
      const unassignedMinutes = job.platformAssignedAt
        ? getPhaseMinutes(job.openedAt, job.platformAssignedAt)
        : getPhaseMinutes(job.openedAt);
      const onLiftMinutes = job.platformAssignedAt
        ? getPhaseMinutes(job.platformAssignedAt, job.inspectionAt ?? job.completedAt ?? job.closedAt)
        : 0;
      const inspectionMinutes = job.inspectionAt
        ? getPhaseMinutes(job.inspectionAt, job.inspectionDoneAt ?? job.completedAt ?? job.closedAt)
        : 0;

      return {
        id: job.id,
        jobNo: job.jobNo,
        status: job.status,
        customer: job.customer?.businessName?.trim() || job.customer?.fullName?.trim() || '-',
        serviceType: job.serviceType?.name ?? '-',
        assignedTo: job.assignedTo?.fullName ?? '-',
        platform: getEffectiveJobPlatformLabel(job),
        vehicleRegistrationNo: job.vehicleRegistrationNo,
        vehicleType: job.vehicleType,
        vehicleMake: job.vehicleMake,
        vehicleModel: job.vehicleModel,
        customerNotes: job.customerNotes ?? '-',
        unassignedMinutes,
        onLiftMinutes,
        inspectionMinutes,
        grandTotal: Number(job.grandTotal ?? 0),
        openedAt: job.openedAt,
        platformAssignedAt: job.platformAssignedAt,
        inspectionAt: job.inspectionAt,
        inspectionDoneAt: job.inspectionDoneAt,
        completedAt: job.completedAt,
        closedAt: job.closedAt
      };
    });

    res.json({
      from: fromDate,
      to: toDate,
      rows,
      grouped,
      totalGrandTotal: totals.grandTotal,
      totalUnassignedMinutes: totals.unassignedMinutes,
      totalOnLiftMinutes: totals.onLiftMinutes,
      totalInspectionMinutes: totals.inspectionMinutes,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/supplier-purchases',
  validateQuery(supplierPurchasesQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'supplier-purchases');
    const { shopId, shopIds, from, to, supplierId, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      supplierId?: string;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();
    const supplierWhere: Prisma.SupplierWhereInput = {
      shopId: { in: resolvedShopIds },
      ...(supplierId ? { id: supplierId } : {})
    };
    const [totalRows, totals] = await Promise.all([
      prisma.supplier.count({ where: supplierWhere }),
      prisma.purchaseOrder.aggregate({
        where: {
          supplier: supplierWhere,
          orderDate: { gte: fromDate, lte: toDate }
        },
        _count: { id: true },
        _sum: { totalAmount: true }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const shopFilter = Prisma.sql`supplier."shopId" IN (${Prisma.join(resolvedShopIds)})`;
    const supplierFilter = supplierId ? Prisma.sql`AND supplier.id = ${supplierId}` : Prisma.empty;

    const rows = await prisma.$queryRaw<
      Array<{
        shopCode: string | null;
        shopName: string | null;
        supplierCode: string | null;
        supplierName: string | null;
        totalOrders: bigint | number;
        totalAmount: Prisma.Decimal | number | null;
        rowNum: bigint | number;
      }>
    >(Prisma.sql`
      WITH grouped AS (
        SELECT
          shop.code AS "shopCode",
          shop.name AS "shopName",
          supplier.code AS "supplierCode",
          supplier.name AS "supplierName",
          COUNT(po.id)::bigint AS "totalOrders",
          COALESCE(SUM(po."totalAmount"), 0) AS "totalAmount"
        FROM "Supplier" supplier
        INNER JOIN "Shop" shop ON shop.id = supplier."shopId"
        LEFT JOIN "PurchaseOrder" po
          ON po."supplierId" = supplier.id
         AND po."orderDate" >= ${fromDate}
         AND po."orderDate" <= ${toDate}
        WHERE ${shopFilter}
          ${supplierFilter}
        GROUP BY shop.code, shop.name, supplier.code, supplier.name
      ),
      numbered AS (
        SELECT
          grouped.*,
          ROW_NUMBER() OVER (ORDER BY "shopCode" ASC, "supplierName" ASC, "supplierCode" ASC) AS "rowNum"
        FROM grouped
      )
      SELECT *
      FROM numbered
      WHERE "rowNum" > ${pagination.offset}
        AND "rowNum" <= ${pagination.offset + pagination.pageSize}
      ORDER BY "rowNum" ASC
    `);

    res.json({
      from: fromDate,
      to: toDate,
      totalOrders: Number(totals._count.id ?? 0),
      totalAmount: toNumber(totals._sum.totalAmount),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: rows.map((row) => ({
        shop: getShopLabel({ code: row.shopCode, name: row.shopName }),
        supplier: `${row.supplierCode ?? 'SUP'} - ${row.supplierName ?? '-'}`,
        totalOrders: Number(row.totalOrders ?? 0),
        totalAmount: toNumber(row.totalAmount)
      }))
    });
  })
);

reportsRouter.get(
  '/warranty',
  validateQuery(warrantyQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'warranty');
    const { shopId, shopIds, customerId, partId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      customerId?: string;
      partId?: string;
      status?: WarrantyStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const where: Prisma.WarrantyWhereInput = {
      shopId: { in: resolvedShopIds },
      ...(customerId ? { customerId } : {}),
      ...(partId ? { partId } : {}),
      ...(status ? { status } : {})
    };
    const [totalRows, warrantySummaryRows] = await Promise.all([
      prisma.warranty.count({ where }),
      prisma.warranty.findMany({
        where,
        select: {
          status: true,
          part: {
            select: {
              code: true,
              name: true
            }
          },
          _count: { select: { claims: true } }
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const warranties = await prisma.warranty.findMany({
      where,
      include: {
        _count: { select: { claims: true } },
        customer: true,
        part: true,
        shop: true
      },
      orderBy: [{ createdAt: 'desc' }, { shop: { code: 'asc' } }],
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const claimsCount = warrantySummaryRows.reduce((sum, row) => sum + Number(row._count.claims ?? 0), 0);
    const activeCount = warrantySummaryRows.filter((row) => row.status === WarrantyStatus.ACTIVE).length;
    const expiredCount = warrantySummaryRows.filter((row) => row.status === WarrantyStatus.EXPIRED).length;
    const partBreakdown = Array.from(
      warrantySummaryRows.reduce((map, warranty) => {
        const label = getPartLabel(warranty.part);
        map.set(label, (map.get(label) ?? 0) + 1);
        return map;
      }, new Map<string, number>())
    )
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10)
      .map(([label, value]) => ({ label, value }));

    res.json({
      totalWarranties: totalRows,
      totalClaims: claimsCount,
      active: activeCount,
      expired: expiredCount,
      partBreakdown,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: warranties.map((warranty) => ({
        id: warranty.id,
        shopId: warranty.shopId,
        customerId: warranty.customerId,
        partId: warranty.partId,
        shop: getShopLabel(warranty.shop),
        customer: getCustomerLabel(warranty.customer),
        part: getPartLabel(warranty.part),
        warrantyProvider: warranty.warrantyProvider ?? '-',
        vehicleChassisNo: warranty.vehicleChassisNo ?? '-',
        vehicleEngineNo: warranty.vehicleEngineNo ?? '-',
        startDate: warranty.startDate,
        endDate: warranty.endDate,
        status: warranty.status,
        claims: warranty._count.claims,
        notes: warranty.notes
      }))
    });
  })
);

reportsRouter.get(
  '/employee',
  validateQuery(employeeQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'employee');
    const { shopId, shopIds, employeeId, department, designation, isActive, page, pageSize } = req.query as unknown as {
      shopId?: string;
      shopIds?: string[];
      employeeId?: string;
      department?: string;
      designation?: string;
      isActive?: boolean;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const employeeWhere: Prisma.EmployeeWhereInput = {
      shopId: { in: resolvedShopIds },
      ...(employeeId ? { id: employeeId } : {}),
      ...(department ? { department } : {}),
      ...(designation ? { designation } : {}),
      ...(isActive === undefined ? {} : { isActive })
    };

    const [totalRows, activeCount, salaryAggregate, rawDepartmentBreakdown, rawDesignationBreakdown] = await Promise.all([
      prisma.employee.count({ where: employeeWhere }),
      prisma.employee.count({ where: { ...employeeWhere, isActive: true } }),
      prisma.employee.aggregate({
        where: employeeWhere,
        _avg: { basicSalary: true },
        _sum: { basicSalary: true }
      }),
      prisma.employee.groupBy({
        by: ['department'],
        where: employeeWhere,
        _count: { _all: true }
      }),
      prisma.employee.groupBy({
        by: ['designation'],
        where: employeeWhere,
        _count: { _all: true }
      })
    ]);

    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const employees = await prisma.employee.findMany({
      where: employeeWhere,
      include: { shop: true },
      orderBy: [{ shop: { code: 'asc' } }, { fullName: 'asc' }],
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const collapseLabelCounts = <T extends { _count: { _all: number } }>(
      rows: T[],
      getLabel: (row: T) => string | null | undefined
    ) =>
      Array.from(
        rows.reduce((map, row) => {
          const label = (getLabel(row) ?? '').trim() || 'Unassigned';
          map.set(label, (map.get(label) ?? 0) + Number(row._count._all ?? 0));
          return map;
        }, new Map<string, number>())
      )
        .sort((a, b) => b[1] - a[1])
        .map(([label, value]) => ({ label, value }));

    res.json({
      count: totalRows,
      activeCount,
      inactiveCount: Math.max(0, totalRows - activeCount),
      averageBasicSalary: Number(salaryAggregate._avg.basicSalary ?? 0),
      totalBasicSalary: Number(salaryAggregate._sum.basicSalary ?? 0),
      departmentBreakdown: collapseLabelCounts(rawDepartmentBreakdown, (row) => row.department),
      designationBreakdown: collapseLabelCounts(rawDesignationBreakdown, (row) => row.designation),
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: employees.map((employee) => ({
        ...employee,
        shop: getShopLabel(employee.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/payroll',
  validateQuery(payrollQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'payroll');
    const { shopId, shopIds, employeeId, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      employeeId?: string;
      page?: number;
      pageSize?: number;
    };
    const month = (req.query.month as string | undefined) ?? dayjs().format('YYYY-MM');
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const where: Prisma.PayrollWhereInput = {
      shopId: { in: resolvedShopIds },
      payrollMonth: month,
      ...(employeeId ? { employeeId } : {})
    };
    const [totalRows, payrollSummaryRows] = await Promise.all([
      prisma.payroll.count({ where }),
      prisma.payroll.findMany({
        where,
        select: {
          basicSalary: true,
          allowances: true,
          deductions: true,
          netSalary: true,
          employee: {
            select: {
              fullName: true,
              department: true
            }
          }
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const payrolls = await prisma.payroll.findMany({
      where,
      include: { employee: true, shop: true },
      orderBy: [{ generatedAt: 'desc' }, { shop: { code: 'asc' } }],
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const allowanceTotal = payrollSummaryRows.reduce((sum, payroll) => sum + Number(payroll.allowances ?? 0), 0);
    const deductionTotal = payrollSummaryRows.reduce((sum, payroll) => sum + Number(payroll.deductions ?? 0), 0);
    const totalNet = payrollSummaryRows.reduce((sum, payroll) => sum + Number(payroll.netSalary ?? 0), 0);
    const totalGross = payrollSummaryRows.reduce(
      (sum, payroll) => sum + Number(payroll.basicSalary ?? 0) + Number(payroll.allowances ?? 0),
      0
    );
    const departmentBreakdown = Array.from(
      payrollSummaryRows.reduce((map, payroll) => {
        const label = (payroll.employee?.department ?? '').trim() || 'Unassigned';
        map.set(label, (map.get(label) ?? 0) + Number(payroll.netSalary ?? 0));
        return map;
      }, new Map<string, number>())
    )
      .sort((left, right) => right[1] - left[1])
      .map(([label, value]) => ({ label, value }));
    const topEarners = payrollSummaryRows
      .map((payroll) => ({
        label: payroll.employee?.fullName ?? 'Unknown employee',
        value: Number(payroll.netSalary ?? 0),
        secondaryValue: Number(payroll.basicSalary ?? 0) + Number(payroll.allowances ?? 0)
      }))
      .sort((left, right) => right.value - left.value)
      .slice(0, 6);

    res.json({
      month,
      total: totalNet,
      totalGross,
      allowanceTotal,
      deductionTotal,
      departmentBreakdown,
      topEarners,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: payrolls.map((payroll) => ({
        ...payroll,
        employee: payroll.employee.fullName,
        department: payroll.employee.department ?? 'Unassigned',
        designation: payroll.employee.designation ?? 'Unassigned',
        grossSalary: Number(payroll.basicSalary ?? 0) + Number(payroll.allowances ?? 0),
        shop: getShopLabel(payroll.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/financial-summary',
  validateQuery(financialSummaryQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'financial-summary');
    const { shopId, shopIds, from, to, accountHeadId, source, direction, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      from?: string;
      to?: string;
      accountHeadId?: string;
      source?: FinancialSource;
      direction?: FinancialDirection;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);

    const fromDate = from ? new Date(from) : dayjs().startOf('month').toDate();
    const toDate = to ? new Date(to) : dayjs().endOf('month').toDate();

    const where: Prisma.FinancialTransactionWhereInput = {
      shopId: { in: resolvedShopIds },
      transactionDate: { gte: fromDate, lte: toDate },
      ...(accountHeadId ? { accountHeadId } : {}),
      ...(source ? { source } : {}),
      ...(direction ? { direction } : {})
    };
    const [txnCount, directionTotals] = await Promise.all([
      prisma.financialTransaction.count({ where }),
      prisma.financialTransaction.groupBy({
        by: ['direction'],
        where,
        _sum: { amount: true }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, txnCount);
    const txns = await prisma.financialTransaction.findMany({
      where,
      include: { accountHead: true, shop: true },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      skip: pagination.offset,
      take: pagination.pageSize
    });
    const income = toNumber(
      directionTotals.find((row) => row.direction === FinancialDirection.CREDIT)?._sum.amount
    );
    const expense = toNumber(
      directionTotals.find((row) => row.direction === FinancialDirection.DEBIT)?._sum.amount
    );

    res.json({
      from: fromDate,
      to: toDate,
      income,
      expense,
      totalAmount: income + expense,
      net: income - expense,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages,
      rows: txns.map((txn) => ({
        ...txn,
        shop: getShopLabel(txn.shop)
      }))
    });
  })
);

reportsRouter.get(
  '/inter-shop-transfers',
  validateQuery(transferQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'inter-shop-transfers');
    const { shopId, shopIds, fromShopId, toShopId, partId, status, page, pageSize } = req.query as {
      shopId?: string;
      shopIds?: string[];
      fromShopId?: string;
      toShopId?: string;
      partId?: string;
      status?: InterShopRequestStatus;
      page?: number;
      pageSize?: number;
    };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const where: Prisma.InterShopRequestWhereInput = {
      OR: [{ fromShopId: { in: resolvedShopIds } }, { toShopId: { in: resolvedShopIds } }],
      ...(fromShopId ? { fromShopId } : {}),
      ...(toShopId ? { toShopId } : {}),
      ...(status ? { status } : {}),
      ...(partId ? { items: { some: { partId } } } : {})
    };
    const [totalRows, groupedRows, summaryRequests] = await Promise.all([
      prisma.interShopRequest.count({ where }),
      prisma.interShopRequest.groupBy({
        by: ['status'],
        where,
        _count: { _all: true }
      }),
      prisma.interShopRequest.findMany({
        where,
        select: {
          toShop: true,
          items: {
            select: {
              quantityRequested: true,
              quantityApproved: true,
              quantityDispatched: true,
              quantityReceived: true,
              quantityReturned: true
            }
          }
        }
      })
    ]);
    const pagination = resolvePagedReportWindow(page, pageSize, totalRows);

    const rows = await prisma.interShopRequest.findMany({
      where,
      include: {
        fromShop: true,
        toShop: true,
        items: { include: { part: true } }
      },
      orderBy: { requestDate: 'desc' },
      skip: pagination.offset,
      take: pagination.pageSize
    });

    const totals = summaryRequests.reduce(
      (acc, request) => {
        acc.requested += request.items.reduce((sum, item) => sum + item.quantityRequested, 0);
        acc.approved += request.items.reduce((sum, item) => sum + item.quantityApproved, 0);
        acc.dispatched += request.items.reduce((sum, item) => sum + item.quantityDispatched, 0);
        acc.received += request.items.reduce((sum, item) => sum + item.quantityReceived, 0);
        acc.returned += request.items.reduce((sum, item) => sum + item.quantityReturned, 0);
        return acc;
      },
      { requested: 0, approved: 0, dispatched: 0, received: 0, returned: 0 }
    );

    const grouped = groupedRows.reduce<Record<string, number>>((acc, request) => {
      acc[request.status] = Number(request._count._all ?? 0);
      return acc;
    }, {});
    const receivingBreakdown = Array.from(
      summaryRequests.reduce((map, request) => {
        const label = getShopLabel(request.toShop);
        const requestedQty = request.items.reduce((sum, item) => sum + item.quantityRequested, 0);
        map.set(label, (map.get(label) ?? 0) + requestedQty);
        return map;
      }, new Map<string, number>())
    )
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10)
      .map(([label, value]) => ({ label, value }));

    res.json({
      rows,
      totals,
      grouped,
      receivingBreakdown,
      totalRows: pagination.totalRows,
      page: pagination.page,
      pageSize: pagination.pageSize,
      totalPages: pagination.totalPages
    });
  })
);

reportsRouter.get(
  '/shop-operations',
  validateQuery(optionalShopQuery),
  asyncHandler(async (req, res) => {
    assertReportRole(req, 'shop-operations');
    if (!req.user?.roles.includes('System Admin')) {
      res.status(403).json({ message: 'System Admin access required' });
      return;
    }

    const { shopId, shopIds } = req.query as { shopId?: string; shopIds?: string[] };
    const resolvedShopIds = await resolveReportShopIds(req, shopId, shopIds);
    const [shops, salesGroups, purchaseGroups, serviceGroups, stockGroups, employeeGroups] = await Promise.all([
      prisma.shop.findMany({
        where: { id: { in: resolvedShopIds } },
        select: { id: true, name: true }
      }),
      prisma.sale.groupBy({
        by: ['shopId'],
        where: { shopId: { in: resolvedShopIds } },
        _count: { _all: true },
        _sum: { netTotal: true }
      }),
      prisma.purchaseOrder.groupBy({
        by: ['shopId'],
        where: { shopId: { in: resolvedShopIds } },
        _count: { _all: true }
      }),
      prisma.serviceJob.groupBy({
        by: ['shopId'],
        where: { shopId: { in: resolvedShopIds } },
        _count: { _all: true }
      }),
      prisma.inventoryStock.groupBy({
        by: ['shopId'],
        where: { shopId: { in: resolvedShopIds } },
        _count: { _all: true }
      }),
      prisma.employee.groupBy({
        by: ['shopId'],
        where: { shopId: { in: resolvedShopIds } },
        _count: { _all: true }
      })
    ]);

    const salesMap = new Map(salesGroups.map((row) => [row.shopId, { count: row._count._all, net: Number(row._sum.netTotal ?? 0) }]));
    const purchasesMap = new Map(purchaseGroups.map((row) => [row.shopId, Number(row._count._all ?? 0)]));
    const servicesMap = new Map(serviceGroups.map((row) => [row.shopId, Number(row._count._all ?? 0)]));
    const stockMap = new Map(stockGroups.map((row) => [row.shopId, Number(row._count._all ?? 0)]));
    const employeesMap = new Map(employeeGroups.map((row) => [row.shopId, Number(row._count._all ?? 0)]));

    const rows = shops.map((shop) => {
      const salesSummary = salesMap.get(shop.id);
      return {
        shopId: shop.id,
        shopName: shop.name,
        salesCount: salesSummary?.count ?? 0,
        salesNet: salesSummary?.net ?? 0,
        purchasesCount: purchasesMap.get(shop.id) ?? 0,
        servicesCount: servicesMap.get(shop.id) ?? 0,
        stockLines: stockMap.get(shop.id) ?? 0,
        employeesCount: employeesMap.get(shop.id) ?? 0
      };
    });

    res.json({ rows });
  })
);
