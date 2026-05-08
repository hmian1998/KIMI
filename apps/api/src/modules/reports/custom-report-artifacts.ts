import {
  CustomReportArtifactFormat,
  CustomReportDeliveryChannel,
  CustomReportDispatchStatus,
  Prisma
} from '@prisma/client';
import dayjs from 'dayjs';
import PDFDocument from 'pdfkit';
import { createWriteStream, promises as fs } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import * as XLSX from 'xlsx';
import { env } from '../../config/env.js';
import { buildLiveAuthUserById, signToken } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { getWhatsAppPhoneIssue, normalizeWhatsAppPhoneNumber } from '../../utils/phone.js';
import { getResolvedReportDeliveryChannelConfig, type ResolvedDeliveryChannelConfig } from './delivery-channel-config.js';
import {
  CUSTOM_REPORT_DELIVERY_CHANNELS,
  computeCustomReportColumnValue,
  getCustomComputedColumnDefinition,
  getCustomComputedColumnLabel,
  getCustomReportHighlightTone,
  isWhatsAppProfitReportKey,
  isCustomComputedColumnKey,
  materializeComputedReportColumns
} from './custom-report-shared.js';

const INTERNAL_API_BASE_URL = `http://127.0.0.1:${env.PORT}/api`;
const currentFileDir = dirname(fileURLToPath(import.meta.url));
const CUSTOM_REPORT_ARTIFACT_DIR = env.CUSTOM_REPORT_ARTIFACT_DIR
  ? resolve(env.CUSTOM_REPORT_ARTIFACT_DIR)
  : resolve(currentFileDir, '../../../output/custom-report-deliveries');

const ALL_SHOPS_REPORT_KEYS = new Set([
  'shop-operations',
  'sales',
  'sales-profit',
  'sales-ledger',
  'cost-of-goods-sold',
  'cash-ledger',
  'ledger-summary',
  'ledger-summary-last-payment',
  'sale-trend',
  'salesman-sale',
  'inventory-stock',
  'inventory-movement',
  'supplier-purchases',
  'financial-summary',
  'inter-shop-transfers',
  'warranty',
  'employee',
  'payroll'
]);

const PAGED_REPORT_KEYS = new Set([
  'sales',
  'sale-invoices',
  'purchase-invoices',
  'store-warranties',
  'sales-profit',
  'inventory-stock',
  'inventory-movement',
  'cash-ledger',
  'sales-ledger',
  'ledger-summary',
  'ledger-summary-last-payment',
  'cost-of-goods-sold',
  'supplier-purchases',
  'financial-summary',
  'service-bookings',
  'service-jobs-status',
  'sale-trend',
  'salesman-sale',
  'customer-sales-history',
  'today-in-out',
  'incoming-items',
  'outgoing-items',
  'stock-edit-report',
  'service-parts-sale-report',
  'service-parts-sale-liftwise',
  'service-parts-sale',
  'employee',
  'warranty',
  'payroll',
  'inter-shop-transfers'
]);

type DeliveryModel = Awaited<ReturnType<typeof loadCustomReportDelivery>>;
type DeliveryRecipientModel = NonNullable<DeliveryModel>['recipients'][number];
type DeliveryContactModel = NonNullable<NonNullable<DeliveryModel>['customReportSchedule']>['contactRecipients'][number]['adminContact'];
type ReportRow = Record<string, unknown>;

interface ReportSnapshot {
  reportName: string;
  deliveryLabel: string;
  baseReportKey: string;
  description: string | null;
  columnKeys: string[];
  highlightRuleKeys: string[];
  exportFormats: string[];
  effectiveFilters: Record<string, unknown>;
  resolvedFrom: string | null;
  resolvedTo: string | null;
  generatedAt: string;
  headers: string[];
  footerValues: Record<string, string>;
  rows: ReportRow[];
  meta: Record<string, unknown>;
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatDateLabel(value: unknown): string {
  const parsed = dayjs(value as string);
  if (!parsed.isValid()) {
    return String(value ?? '-');
  }
  return parsed.format('DD MMM YYYY, hh:mm A');
}

function formatStatus(value: string): string {
  if (!value) {
    return value;
  }
  if (/^[A-Z0-9_ ]+$/.test(value)) {
    return value
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }
  return value;
}

function shouldHideColumnKey(key: string) {
  if (key === 'id' || key === 'shopId' || key === 'sortKey') {
    return true;
  }
  if (key.endsWith('Id') && key !== 'referenceId') {
    return true;
  }
  return false;
}

function flattenValue(value: unknown, key?: string): string | number {
  if (value === null || value === undefined) {
    return '-';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : Number(value.toFixed(2));
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'string') {
    if (/\d{4}-\d{2}-\d{2}/.test(value) && dayjs(value).isValid()) {
      return formatDateLabel(value);
    }
    if (key === 'status' || key?.endsWith('Status')) {
      return formatStatus(value);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return `${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  if (isRecord(value)) {
    if ('code' in value && 'name' in value) {
      return `${String(value.code ?? '-')}${value.name ? ` - ${String(value.name)}` : ''}`;
    }
    if ('platformNo' in value && 'name' in value) {
      return `P-${String(value.platformNo).padStart(2, '0')} - ${String(value.name ?? '')}`;
    }
    if ('fullName' in value) {
      return String(value.fullName ?? '-');
    }
    if ('name' in value) {
      return String(value.name ?? '-');
    }
    if ('code' in value) {
      return String(value.code ?? '-');
    }
    return Object.entries(value)
      .slice(0, 2)
      .map(([nestedKey, nestedValue]) => `${humanizeKey(nestedKey)}: ${flattenValue(nestedValue, nestedKey)}`)
      .join(' | ');
  }
  return String(value);
}

function formatClassicNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const normalized = Math.abs(value % 1) < 0.001 ? Math.round(value) : Number(value.toFixed(2));
  return normalized.toLocaleString('en-PK');
}

function toNumberValue(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/,/g, '').trim();
    if (!cleaned) {
      return 0;
    }
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function isSummableRowValue(value: unknown): boolean {
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return false;
    }
    return /^-?\d+(\.\d+)?$/.test(trimmed.replace(/,/g, ''));
  }
  return false;
}

function isNumericColumnKey(key: string) {
  if (isCustomComputedColumnKey(key)) {
    const definition = getCustomComputedColumnDefinition(key);
    return definition?.kind !== 'text';
  }
  return /qty|quantity|amount|total|rate|price|cost|sale|profit|balance|margin|invoices|entries|salary|allowances|deductions|gross|net|minutes|jobs|visits|bikes|claims|reserved|short|difference|requested|approved|dispatched|received|returned|age/i.test(
    key
  );
}

function getComputedColumnFooterValue(key: string, rows: ReportRow[]): string | null {
  const definition = getCustomComputedColumnDefinition(key);
  if (!definition || definition.aggregate === 'none' || definition.kind === 'text') {
    return null;
  }
  const values = rows.map((row) => toNumberValue(row[key])).filter((value) => Number.isFinite(value));
  if (!values.length) {
    return null;
  }
  if (definition.aggregate === 'average') {
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    return definition.kind === 'percent'
      ? `${Number(average.toFixed(1)).toLocaleString('en-PK')}%`
      : formatClassicNumber(average);
  }
  return formatClassicNumber(values.reduce((sum, value) => sum + value, 0));
}

function getAutomaticFooterValues(columnKeys: string[], rows: ReportRow[]) {
  const footer: Record<string, string> = {};
  for (const key of columnKeys) {
    if (isCustomComputedColumnKey(key)) {
      const computedFooter = getComputedColumnFooterValue(key, rows);
      if (computedFooter !== null) {
        footer[key] = computedFooter;
      }
      continue;
    }
    if (!isNumericColumnKey(key)) {
      continue;
    }
    const values = rows.map((row) => row[key]).filter((value) => value !== null && value !== undefined && value !== '');
    if (!values.length || values.some((value) => !isSummableRowValue(value))) {
      continue;
    }
    footer[key] = formatClassicNumber(values.reduce((sum, value) => sum + toNumberValue(value), 0));
  }
  return footer;
}

function getColumnLabel(baseReportKey: string, key: string) {
  if (isCustomComputedColumnKey(key)) {
    return getCustomComputedColumnLabel(baseReportKey, key);
  }
  const labels: Record<string, string> = {
    invoiceNo: 'Invoice #',
    orderNo: 'Order #',
    transactionDate: 'Date',
    saleDate: 'Date',
    orderDate: 'Date',
    period: 'Date',
    quantity: 'Qty',
    qty: 'Qty',
    partCode: 'Part Code',
    partName: 'Part Name',
    serviceType: 'Service',
    technician: 'Technician',
    vehicleRegistrationNo: 'Reg Number',
    vehicleChassisNo: 'Chassis Number',
    vehicleEngineNo: 'Engine Number',
    unitPrice: 'Price',
    avgUnitPrice: 'Avg Price',
    totalAmount: 'Amount',
    amount: 'Amount',
    debitTotal: 'Debit',
    creditTotal: 'Credit',
    lastPaymentAmount: 'Last Payment',
    customerNotes: 'Customer Notes',
    openingQty: 'Opening Qty',
    inQty: 'In Qty',
    outQty: 'Out Qty',
    closingQty: 'Closing Qty',
    physicalQty: 'Physical Qty',
    difference: 'Difference',
    lowStockState: 'Stock State'
  };
  return labels[key] ?? humanizeKey(key);
}

function getVisibleColumnKeys(rows: ReportRow[]) {
  if (!rows.length) {
    return [];
  }
  return Array.from(new Set(rows.slice(0, 20).flatMap((row) => Object.keys(row))))
    .filter((key) => !shouldHideColumnKey(key))
    .slice(0, 14);
}

function escapeCsvCell(value: unknown) {
  const normalized = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

async function writePdfArtifact(filePath: string, headers: string[], columnKeys: string[], rows: string[][], footerRow: string[] | null, reportName: string, metaLine: string) {
  await fs.mkdir(dirname(filePath), { recursive: true });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 28
    });
    const stream = doc.pipe(createWriteStream(filePath));
    stream.on('finish', () => resolvePromise());
    stream.on('error', rejectPromise);
    doc.on('error', rejectPromise);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const columnWidth = Math.max(70, pageWidth / Math.max(headers.length, 1));

    const drawRow = (values: string[], options?: { header?: boolean; footer?: boolean; tone?: 'danger' | 'warning' | 'positive' | 'info' | null }) => {
      const startX = doc.page.margins.left;
      const rowHeight = 18;
      const maxY = doc.page.height - doc.page.margins.bottom - rowHeight;
      if (doc.y > maxY) {
        doc.addPage();
      }

      const backgroundTone = options?.header
        ? '#eef5fb'
        : options?.footer
        ? '#f6fbf9'
        : undefined;
      if (backgroundTone) {
        doc.save();
        doc.rect(startX, doc.y - 2, pageWidth, rowHeight).fill(backgroundTone);
        doc.restore();
      }

      values.forEach((value, index) => {
        const x = startX + index * columnWidth;
        doc.font(options?.header || options?.footer ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        doc.text(String(value ?? ''), x + 4, doc.y, {
          width: columnWidth - 8,
          align: isNumericColumnKey(columnKeys[index] ?? '') ? 'right' : 'left',
          ellipsis: true
        });
      });
      doc.moveDown(1.1);
    };

    doc.font('Helvetica-Bold').fontSize(16).text(reportName);
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(9).fillColor('#556b7a').text(metaLine);
    doc.fillColor('#111827');
    doc.moveDown(0.8);

    drawRow(headers, { header: true });
    rows.forEach((row) => drawRow(row));
    if (footerRow) {
      drawRow(footerRow, { footer: true });
    }

    doc.end();
  });
}

async function fileStatsOrNull(filePath: string) {
  try {
    return await fs.stat(filePath);
  } catch {
    return null;
  }
}

async function loadCustomReportDelivery(deliveryId: string) {
  return prisma.customReportDelivery.findUnique({
    where: { id: deliveryId },
    include: {
      customReportDefinition: {
        select: {
          id: true,
          createdById: true,
          updatedById: true
        }
      },
      customReportSchedule: {
        include: {
          contactRecipients: {
            include: {
              adminContact: true
            }
          }
        }
      },
      recipients: {
        include: {
          user: {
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
          }
        }
      },
      artifacts: true,
      contactDispatches: {
        include: {
          adminContact: {
            select: {
              id: true,
              fullName: true
            }
          }
        }
      }
    }
  });
}

function normalizeDeliveryChannels(values: string[] | null | undefined) {
  const unique = Array.from(new Set((values ?? []).map((value) => String(value ?? '').trim()).filter(Boolean)));
  const normalized = unique.filter((value): value is (typeof CUSTOM_REPORT_DELIVERY_CHANNELS)[number] =>
    CUSTOM_REPORT_DELIVERY_CHANNELS.includes(value as (typeof CUSTOM_REPORT_DELIVERY_CHANNELS)[number])
  );
  return normalized;
}

function buildEffectiveFilters(delivery: DeliveryModel, actorShopIds: string[]) {
  const filters =
    delivery.filterDefaults && typeof delivery.filterDefaults === 'object'
      ? { ...(delivery.filterDefaults as Record<string, unknown>) }
      : {};

  if (delivery.resolvedFrom) {
    filters.from = dayjs(delivery.resolvedFrom).startOf('day').toISOString();
  }
  if (delivery.resolvedTo) {
    filters.to = dayjs(delivery.resolvedTo).endOf('day').toISOString();
  }

  const savedShopIds = Array.isArray(filters.shopIds)
    ? filters.shopIds.map((value) => String(value ?? '').trim()).filter(Boolean)
    : [];
  if (!savedShopIds.length && actorShopIds.length > 0) {
    if (ALL_SHOPS_REPORT_KEYS.has(delivery.baseReportKey)) {
      filters.shopIds = actorShopIds;
    } else {
      filters.shopId = actorShopIds[0];
    }
  }

  if (delivery.baseReportKey === 'service-jobs-status' && filters.employeeId && !filters.assignedToId) {
    filters.assignedToId = filters.employeeId;
  }
  if (filters.payrollMonth && !filters.month) {
    filters.month = filters.payrollMonth;
  }
  if (filters.lowStockOnly === 'true') {
    filters.lowStockOnly = true;
  } else if (filters.lowStockOnly === 'missing') {
    delete filters.lowStockOnly;
    filters.reorderLevelMissingOnly = true;
  }
  if (filters.isActive === 'true') {
    filters.isActive = true;
  } else if (filters.isActive === 'false') {
    filters.isActive = false;
  }

  return filters;
}

function appendQueryValue(searchParams: URLSearchParams, key: string, value: unknown) {
  if (value === undefined || value === null || value === '') {
    return;
  }
  if (Array.isArray(value)) {
    if (key === 'shopIds') {
      const joined = value.map((entry) => String(entry ?? '').trim()).filter(Boolean).join(',');
      if (joined) {
        searchParams.set(key, joined);
      }
      return;
    }
    value.forEach((entry) => appendQueryValue(searchParams, key, entry));
    return;
  }
  if (typeof value === 'boolean') {
    searchParams.set(key, value ? 'true' : 'false');
    return;
  }
  searchParams.set(key, String(value));
}

async function fetchInternalReportSnapshot(delivery: DeliveryModel, actorUserId: string) {
  const actor = await buildLiveAuthUserById(actorUserId);
  const effectiveFilters = buildEffectiveFilters(delivery, actor.shopIds);
  const token = signToken(actor);
  const exportPageSize = 250;
  const paged = PAGED_REPORT_KEYS.has(delivery.baseReportKey);

  if (delivery.baseReportKey === 'customer-sales-history' && !effectiveFilters.customerId) {
    throw new Error('Customer Sales History deliveries require a saved customer filter.');
  }

  const basePath =
    delivery.baseReportKey === 'customer-sales-history'
      ? `/reports/customer-sales-history/${encodeURIComponent(String(effectiveFilters.customerId))}`
      : `/reports/${delivery.baseReportKey}`;

  const searchParams = new URLSearchParams();
  Object.entries(effectiveFilters).forEach(([key, value]) => appendQueryValue(searchParams, key, value));
  if (delivery.baseReportKey === 'customer-sales-history') {
    searchParams.delete('customerId');
  }

  const rows: ReportRow[] = [];
  let meta: Record<string, unknown> = {};
  let totalPages = 1;
  let page = 1;

  while (page <= totalPages) {
    if (paged) {
      searchParams.set('page', String(page));
      searchParams.set('pageSize', String(exportPageSize));
    }

    const response = await fetch(`${INTERNAL_API_BASE_URL}${basePath}?${searchParams.toString()}`, {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });

    if (!response.ok) {
      throw new Error(`Report snapshot fetch failed for ${delivery.baseReportKey}: ${response.status}`);
    }

    const payload = (await response.json()) as Record<string, unknown>;
    const pageRows = Array.isArray(payload.rows) ? (payload.rows as ReportRow[]) : [];
    rows.push(...pageRows);
    meta = { ...payload };
    delete meta.rows;
    totalPages = paged ? Math.max(1, Number(meta.totalPages ?? 1)) : 1;
    page += 1;
  }

  return {
    rows,
    meta,
    effectiveFilters
  };
}

function buildSnapshotFileName(delivery: DeliveryModel, extension: string) {
  return `${slugify(delivery.reportName) || 'custom-report'}-${slugify(delivery.deliveryLabel) || delivery.id}.${extension}`;
}

async function upsertArtifact(
  deliveryId: string,
  format: CustomReportArtifactFormat,
  fileName: string,
  mimeType: string,
  storagePath: string
) {
  const stats = await fileStatsOrNull(storagePath);
  return prisma.customReportDeliveryArtifact.upsert({
    where: {
      customReportDeliveryId_format: {
        customReportDeliveryId: deliveryId,
        format
      }
    },
    update: {
      fileName,
      mimeType,
      storagePath,
      fileSizeBytes: stats ? Number(stats.size) : null
    },
    create: {
      customReportDeliveryId: deliveryId,
      format,
      fileName,
      mimeType,
      storagePath,
      fileSizeBytes: stats ? Number(stats.size) : null
    }
  });
}

async function renderDeliveryArtifacts(delivery: DeliveryModel, snapshot: ReportSnapshot) {
  const deliveryDir = join(CUSTOM_REPORT_ARTIFACT_DIR, delivery.id);
  await fs.mkdir(deliveryDir, { recursive: true });

  const exportRows = snapshot.rows.map((row) =>
    snapshot.columnKeys.map((key) => {
      const flattened = flattenValue(row[key], key);
      return typeof flattened === 'string' || typeof flattened === 'number' || typeof flattened === 'boolean'
        ? flattened
        : String(flattened ?? '');
    })
  );
  const footerRow =
    Object.keys(snapshot.footerValues).length > 0
      ? snapshot.columnKeys.map((key, index) => (index === 0 ? 'G Total' : snapshot.footerValues[key] ?? ''))
      : null;

  const jsonFileName = buildSnapshotFileName(delivery, 'snapshot.json');
  const jsonPath = join(deliveryDir, jsonFileName);
  await fs.writeFile(jsonPath, JSON.stringify(snapshot, null, 2), 'utf8');
  await upsertArtifact(delivery.id, CustomReportArtifactFormat.SNAPSHOT_JSON, jsonFileName, 'application/json', jsonPath);

  const normalizedFormats = new Set(delivery.exportFormats.map((value) => String(value).toLowerCase()));

  if (normalizedFormats.has('csv')) {
    const csvFileName = buildSnapshotFileName(delivery, 'csv');
    const csvPath = join(deliveryDir, csvFileName);
    const csvRows = [snapshot.headers, ...exportRows, ...(footerRow ? [footerRow] : [])];
    const csv = csvRows.map((row) => row.map((value) => escapeCsvCell(value)).join(',')).join('\n');
    await fs.writeFile(csvPath, csv, 'utf8');
    await upsertArtifact(delivery.id, CustomReportArtifactFormat.CSV, csvFileName, 'text/csv', csvPath);
  }

  if (normalizedFormats.has('xlsx')) {
    const xlsxFileName = buildSnapshotFileName(delivery, 'xlsx');
    const xlsxPath = join(deliveryDir, xlsxFileName);
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([snapshot.headers, ...exportRows, ...(footerRow ? [footerRow] : [])]);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Report');
    XLSX.writeFile(workbook, xlsxPath);
    await upsertArtifact(
      delivery.id,
      CustomReportArtifactFormat.XLSX,
      xlsxFileName,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      xlsxPath
    );
  }

  if (normalizedFormats.has('pdf')) {
    const pdfFileName = buildSnapshotFileName(delivery, 'pdf');
    const pdfPath = join(deliveryDir, pdfFileName);
    await writePdfArtifact(
      pdfPath,
      snapshot.headers,
      snapshot.columnKeys,
      exportRows.map((row) => row.map((value) => String(value ?? ''))),
      footerRow ? footerRow.map((value) => String(value ?? '')) : null,
      snapshot.reportName,
      `${snapshot.deliveryLabel} · ${snapshot.rows.length} rows`
    );
    await upsertArtifact(delivery.id, CustomReportArtifactFormat.PDF, pdfFileName, 'application/pdf', pdfPath);
  }
}

async function sendEmailDelivery(
  recipient: DeliveryRecipientModel,
  delivery: DeliveryModel,
  deliveryConfig: ResolvedDeliveryChannelConfig
) {
  if (!deliveryConfig.email.host || !deliveryConfig.email.port || !deliveryConfig.email.from) {
    return {
      status: CustomReportDispatchStatus.PENDING_CONFIG,
      message: 'SMTP settings are not configured yet.',
      deliveredAt: null as Date | null,
      target: recipient.user.email ?? null
    };
  }

  if (!recipient.user.email) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'Recipient has no email address saved.',
      deliveredAt: null as Date | null,
      target: null
    };
  }

  const artifacts = await prisma.customReportDeliveryArtifact.findMany({
    where: {
      customReportDeliveryId: delivery.id,
      format: { in: [CustomReportArtifactFormat.CSV, CustomReportArtifactFormat.PDF, CustomReportArtifactFormat.XLSX] }
    }
  });

  const transporter = nodemailer.createTransport({
    host: deliveryConfig.email.host,
    port: deliveryConfig.email.port,
    secure: Boolean(deliveryConfig.email.secure),
    auth: deliveryConfig.email.user || deliveryConfig.email.pass
      ? { user: deliveryConfig.email.user ?? undefined, pass: deliveryConfig.email.pass ?? undefined }
      : undefined
  });

  await transporter.sendMail({
    from: deliveryConfig.email.from,
    to: recipient.user.email,
    subject: `${delivery.reportName} · ${delivery.deliveryLabel}`,
    text: [
      `Hello ${recipient.user.fullName},`,
      '',
      `Your scheduled report "${delivery.reportName}" is ready.`,
      delivery.description ? `Notes: ${delivery.description}` : '',
      `Window: ${delivery.deliveryLabel}`,
      env.REPORT_DELIVERY_PUBLIC_URL ? `Open in app: ${env.REPORT_DELIVERY_PUBLIC_URL.replace(/\/$/, '')}/reports` : '',
      '',
      'Attachments include the allowed export formats for this delivery.'
    ]
      .filter(Boolean)
      .join('\n'),
    attachments: artifacts.map((artifact) => ({
      filename: artifact.fileName,
      path: artifact.storagePath,
      contentType: artifact.mimeType
    }))
  });

  return {
    status: CustomReportDispatchStatus.DELIVERED,
    message: `Delivered ${artifacts.length} attachment${artifacts.length === 1 ? '' : 's'} by email.`,
    deliveredAt: new Date(),
    target: recipient.user.email
  };
}

async function uploadWhatsAppDocumentArtifact(params: {
  fileName: string;
  mimeType: string;
  storagePath: string;
  deliveryConfig: ResolvedDeliveryChannelConfig;
}) {
  const fileBuffer = await fs.readFile(params.storagePath);
  const formData = new FormData();
  formData.set('messaging_product', 'whatsapp');
  formData.set('type', params.mimeType);
  formData.set('file', new Blob([fileBuffer], { type: params.mimeType }), params.fileName);

  const response = await fetch(`${params.deliveryConfig.whatsapp.apiBaseUrl}/${params.deliveryConfig.whatsapp.phoneNumberId}/media`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.deliveryConfig.whatsapp.token}`
    },
    body: formData
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `WhatsApp media upload failed with status ${response.status}`);
  }

  const payload = (await response.json()) as { id?: string };
  if (!payload.id) {
    throw new Error('WhatsApp media upload did not return a media id.');
  }
  return payload.id;
}

async function sendWhatsAppDocumentMessage(params: {
  to: string;
  mediaId: string;
  fileName: string;
  deliveryConfig: ResolvedDeliveryChannelConfig;
}) {
  const response = await fetch(`${params.deliveryConfig.whatsapp.apiBaseUrl}/${params.deliveryConfig.whatsapp.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.deliveryConfig.whatsapp.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: params.to,
      type: 'document',
      document: {
        id: params.mediaId,
        filename: params.fileName
      }
    })
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `WhatsApp document send failed with status ${response.status}`);
  }
}

async function sendWhatsAppDelivery(
  recipient: DeliveryRecipientModel,
  delivery: DeliveryModel,
  deliveryConfig: ResolvedDeliveryChannelConfig
) {
  if (!isWhatsAppProfitReportKey(delivery.baseReportKey)) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'WhatsApp dispatch is restricted to profit-report deliveries only.',
      deliveredAt: null as Date | null,
      target: recipient.user.phone ?? null
    };
  }

  const isSystemAdmin = recipient.user.userRoles.some(
    (entry) => entry.role.name.trim().toLowerCase() === 'system admin'
  );
  if (!isSystemAdmin) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'WhatsApp dispatch is restricted to System Admin recipients only.',
      deliveredAt: null as Date | null,
      target: recipient.user.phone ?? null
    };
  }

  const normalizedPhone = normalizeWhatsAppPhoneNumber(recipient.user.phone);
  if (!deliveryConfig.whatsapp.phoneNumberId || !deliveryConfig.whatsapp.token) {
    return {
      status: CustomReportDispatchStatus.PENDING_CONFIG,
      message: 'WhatsApp Cloud API settings are not configured yet.',
      deliveredAt: null as Date | null,
      target: normalizedPhone ?? recipient.user.phone ?? null
    };
  }

  if (!normalizedPhone) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: getWhatsAppPhoneIssue(recipient.user.phone) ?? 'Recipient has no WhatsApp-ready phone number saved.',
      deliveredAt: null as Date | null,
      target: recipient.user.phone ?? null
    };
  }

  const pdfArtifact = await prisma.customReportDeliveryArtifact.findFirst({
    where: {
      customReportDeliveryId: delivery.id,
      format: CustomReportArtifactFormat.PDF
    },
    orderBy: { createdAt: 'desc' }
  });

  if (!pdfArtifact) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'No PDF artifact is available for WhatsApp delivery yet.',
      deliveredAt: null as Date | null,
      target: normalizedPhone
    };
  }

  const mediaId = await uploadWhatsAppDocumentArtifact({
    fileName: pdfArtifact.fileName,
    mimeType: pdfArtifact.mimeType,
    storagePath: pdfArtifact.storagePath,
    deliveryConfig
  });
  await sendWhatsAppDocumentMessage({
    to: normalizedPhone,
    mediaId,
    fileName: pdfArtifact.fileName,
    deliveryConfig
  });

  return {
    status: CustomReportDispatchStatus.DELIVERED,
    message: 'WhatsApp PDF document sent.',
    deliveredAt: new Date(),
    target: normalizedPhone
  };
}

async function sendWhatsAppDeliveryToContact(
  adminContact: DeliveryContactModel,
  delivery: DeliveryModel,
  deliveryConfig: ResolvedDeliveryChannelConfig
) {
  if (!isWhatsAppProfitReportKey(delivery.baseReportKey)) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'WhatsApp dispatch is restricted to profit-report deliveries only.',
      deliveredAt: null as Date | null,
      target: adminContact.phone
    };
  }

  if (!deliveryConfig.whatsapp.phoneNumberId || !deliveryConfig.whatsapp.token) {
    return {
      status: CustomReportDispatchStatus.PENDING_CONFIG,
      message: 'WhatsApp Cloud API settings are not configured yet.',
      deliveredAt: null as Date | null,
      target: adminContact.normalizedPhone
    };
  }

  const pdfArtifact = await prisma.customReportDeliveryArtifact.findFirst({
    where: {
      customReportDeliveryId: delivery.id,
      format: CustomReportArtifactFormat.PDF
    },
    orderBy: { createdAt: 'desc' }
  });

  if (!pdfArtifact) {
    return {
      status: CustomReportDispatchStatus.SKIPPED,
      message: 'No PDF artifact is available for WhatsApp delivery yet.',
      deliveredAt: null as Date | null,
      target: adminContact.normalizedPhone
    };
  }

  const mediaId = await uploadWhatsAppDocumentArtifact({
    fileName: pdfArtifact.fileName,
    mimeType: pdfArtifact.mimeType,
    storagePath: pdfArtifact.storagePath,
    deliveryConfig
  });
  await sendWhatsAppDocumentMessage({
    to: adminContact.normalizedPhone,
    mediaId,
    fileName: pdfArtifact.fileName,
    deliveryConfig
  });

  return {
    status: CustomReportDispatchStatus.DELIVERED,
    message: 'WhatsApp PDF document sent.',
    deliveredAt: new Date(),
    target: adminContact.normalizedPhone
  };
}

async function upsertDispatch(
  deliveryId: string,
  userId: string,
  channel: CustomReportDeliveryChannel,
  input: {
    status: CustomReportDispatchStatus;
    message: string | null;
    deliveredAt: Date | null;
    target: string | null;
  }
) {
  return prisma.customReportDeliveryDispatch.upsert({
    where: {
      customReportDeliveryId_userId_channel: {
        customReportDeliveryId: deliveryId,
        userId,
        channel
      }
    },
    update: input,
    create: {
      customReportDeliveryId: deliveryId,
      userId,
      channel,
      ...input
    }
  });
}

async function upsertContactDispatch(
  deliveryId: string,
  adminContactId: string,
  channel: CustomReportDeliveryChannel,
  input: {
    status: CustomReportDispatchStatus;
    message: string | null;
    deliveredAt: Date | null;
    target: string | null;
  }
) {
  return prisma.customReportDeliveryContactDispatch.upsert({
    where: {
      customReportDeliveryId_adminContactId_channel: {
        customReportDeliveryId: deliveryId,
        adminContactId,
        channel
      }
    },
    update: input,
    create: {
      customReportDeliveryId: deliveryId,
      adminContactId,
      channel,
      ...input
    }
  });
}

async function dispatchDeliveryChannels(delivery: DeliveryModel) {
  const deliveryChannels = normalizeDeliveryChannels(delivery.customReportSchedule?.deliveryChannels);
  const deliveryConfig = await getResolvedReportDeliveryChannelConfig();

  for (const recipient of delivery.recipients) {
    if (!deliveryChannels.includes('IN_APP')) {
      await prisma.customReportDeliveryDispatch.deleteMany({
        where: {
          customReportDeliveryId: delivery.id,
          userId: recipient.userId,
          channel: CustomReportDeliveryChannel.IN_APP
        }
      });
    } else {
      await upsertDispatch(delivery.id, recipient.userId, CustomReportDeliveryChannel.IN_APP, {
        status: CustomReportDispatchStatus.DELIVERED,
        message: 'Delivered to in-app scheduled report inbox.',
        deliveredAt: new Date(),
        target: recipient.user.username
      });
    }

    if (!deliveryChannels.includes('EMAIL')) {
      await prisma.customReportDeliveryDispatch.deleteMany({
        where: {
          customReportDeliveryId: delivery.id,
          userId: recipient.userId,
          channel: CustomReportDeliveryChannel.EMAIL
        }
      });
    } else {
      try {
        const emailStatus = await sendEmailDelivery(recipient, delivery, deliveryConfig);
        await upsertDispatch(delivery.id, recipient.userId, CustomReportDeliveryChannel.EMAIL, emailStatus);
      } catch (error) {
        await upsertDispatch(delivery.id, recipient.userId, CustomReportDeliveryChannel.EMAIL, {
          status: CustomReportDispatchStatus.FAILED,
          message: error instanceof Error ? error.message : 'Email dispatch failed.',
          deliveredAt: null,
          target: recipient.user.email ?? null
        });
      }
    }

    await prisma.customReportDeliveryDispatch.deleteMany({
      where: {
        customReportDeliveryId: delivery.id,
        userId: recipient.userId,
        channel: CustomReportDeliveryChannel.WHATSAPP
      }
    });
  }

  const adminContacts = delivery.customReportSchedule?.contactRecipients.map((entry) => entry.adminContact) ?? [];
  for (const adminContact of adminContacts) {
    if (!deliveryChannels.includes('WHATSAPP')) {
      await prisma.customReportDeliveryContactDispatch.deleteMany({
        where: {
          customReportDeliveryId: delivery.id,
          adminContactId: adminContact.id,
          channel: CustomReportDeliveryChannel.WHATSAPP
        }
      });
      continue;
    }

    try {
      const whatsAppStatus = await sendWhatsAppDeliveryToContact(adminContact, delivery, deliveryConfig);
      await upsertContactDispatch(delivery.id, adminContact.id, CustomReportDeliveryChannel.WHATSAPP, whatsAppStatus);
    } catch (error) {
      await upsertContactDispatch(delivery.id, adminContact.id, CustomReportDeliveryChannel.WHATSAPP, {
        status: CustomReportDispatchStatus.FAILED,
        message: error instanceof Error ? error.message : 'WhatsApp dispatch failed.',
        deliveredAt: null,
        target: adminContact.normalizedPhone ?? adminContact.phone ?? null
      });
    }
  }
}

export async function hydrateCustomReportDelivery(deliveryId: string) {
  const delivery = await loadCustomReportDelivery(deliveryId);
  if (!delivery) {
    return null;
  }

  const actorUserId =
    delivery.customReportDefinition.updatedById ??
    delivery.customReportDefinition.createdById ??
    (await prisma.user.findFirst({
      where: {
        userRoles: {
          some: {
            role: {
              name: 'System Admin'
            }
          }
        }
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' }
    }))?.id;

  if (!actorUserId) {
    const snapshotMeta = {
      status: 'error',
      message: 'No System Admin account is available to resolve this custom report delivery.'
    };
    await prisma.customReportDelivery.update({
      where: { id: deliveryId },
      data: {
        snapshotMeta
      }
    });
    await dispatchDeliveryChannels(delivery);
    return null;
  }

  try {
    const fetched = await fetchInternalReportSnapshot(delivery, actorUserId);
    const columnKeys = delivery.columnKeys.length ? delivery.columnKeys : getVisibleColumnKeys(fetched.rows);
    const materializedRows = materializeComputedReportColumns(fetched.rows, columnKeys, dayjs());
    const snapshot: ReportSnapshot = {
      reportName: delivery.reportName,
      deliveryLabel: delivery.deliveryLabel,
      baseReportKey: delivery.baseReportKey,
      description: delivery.description,
      columnKeys,
      highlightRuleKeys: delivery.highlightRuleKeys,
      exportFormats: delivery.exportFormats,
      effectiveFilters: fetched.effectiveFilters,
      resolvedFrom: delivery.resolvedFrom ? delivery.resolvedFrom.toISOString() : null,
      resolvedTo: delivery.resolvedTo ? delivery.resolvedTo.toISOString() : null,
      generatedAt: new Date().toISOString(),
      headers: columnKeys.map((key) => getColumnLabel(delivery.baseReportKey, key)),
      footerValues: getAutomaticFooterValues(columnKeys, materializedRows),
      rows: materializedRows,
      meta: fetched.meta
    };

    await prisma.customReportDelivery.update({
      where: { id: delivery.id },
      data: {
        snapshotMeta: {
          status: 'ready',
          rowCount: materializedRows.length,
          generatedAt: snapshot.generatedAt,
          effectiveFilters: fetched.effectiveFilters
        } as Prisma.JsonObject
      }
    });

    await renderDeliveryArtifacts(delivery, snapshot);
  } catch (error) {
    await prisma.customReportDelivery.update({
      where: { id: delivery.id },
      data: {
        snapshotMeta: {
          status: 'error',
          message: error instanceof Error ? error.message : 'Failed to build delivery snapshot.'
        } as Prisma.JsonObject
      }
    });
  }

  const refreshed = await loadCustomReportDelivery(deliveryId);
  if (refreshed) {
    await dispatchDeliveryChannels(refreshed);
  }

  return loadCustomReportDelivery(deliveryId);
}

export async function sendWhatsAppTestDocument(input: { fullName: string; phone: string }) {
  const deliveryConfig = await getResolvedReportDeliveryChannelConfig();
  if (!deliveryConfig.whatsapp.phoneNumberId || !deliveryConfig.whatsapp.token) {
    throw new Error('WhatsApp Cloud API settings are not configured yet.');
  }

  const testDir = join(CUSTOM_REPORT_ARTIFACT_DIR, '_channel-tests');
  await fs.mkdir(testDir, { recursive: true });
  const timestamp = dayjs().format('YYYYMMDD-HHmmss');
  const fileName = `whatsapp-profit-report-test-${timestamp}.pdf`;
  const filePath = join(testDir, fileName);

  const doc = new PDFDocument({ size: 'A4', margin: 42 });
  const stream = createWriteStream(filePath);
  doc.pipe(stream);
  doc.fontSize(18).text('Business ERP WhatsApp Delivery Test');
  doc.moveDown();
  doc.fontSize(12).text(`Recipient: ${input.fullName}`);
  doc.text(`Phone: ${input.phone}`);
  doc.text(`Generated: ${dayjs().format('DD MMM YYYY, hh:mm A')}`);
  doc.moveDown();
  doc.text('This PDF confirms that profit-report WhatsApp delivery is configured to send document files only.');
  doc.end();

  await new Promise<void>((resolvePromise, rejectPromise) => {
    stream.on('finish', () => resolvePromise());
    stream.on('error', rejectPromise);
  });

  const mediaId = await uploadWhatsAppDocumentArtifact({
    fileName,
    mimeType: 'application/pdf',
    storagePath: filePath,
    deliveryConfig
  });
  await sendWhatsAppDocumentMessage({
    to: input.phone,
    mediaId,
    fileName,
    deliveryConfig
  });

  return {
    target: input.phone,
    message: 'WhatsApp PDF test document sent.',
    deliveredAt: new Date().toISOString()
  };
}

export function getCustomReportHighlightPreview(
  row: ReportRow,
  key: string,
  value: unknown,
  highlightRuleKeys: string[]
) {
  return getCustomReportHighlightTone(row, key, value, highlightRuleKeys, dayjs());
}
