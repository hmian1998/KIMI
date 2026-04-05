import { Prisma, PrismaClient } from '@prisma/client';
import type { Request } from 'express';
import QRCode from 'qrcode';

type DB = PrismaClient | Prisma.TransactionClient;

export interface ThermalBrandProfile {
  name: string;
  subtitle?: string | null;
  footerLines?: string[];
}

export interface ThermalColumn {
  label: string;
  align?: 'left' | 'right' | 'center';
  bold?: boolean;
}

export interface ThermalSection {
  title?: string;
  columns: ThermalColumn[];
  rows: Array<Array<string | number | null | undefined>>;
}

export interface ThermalSummaryLine {
  label: string;
  value: string | number;
  emphasize?: boolean;
  /** Renders as a full-width dashed separator row; label/value are ignored */
  separator?: boolean;
}

export interface ThermalStatusBanner {
  kind: 'warning' | 'muted';
  text: string;
}

/** A meta line can be a plain string or an object with optional bold flag */
export type ThermalMetaLine = string | { text: string; bold?: boolean };

export interface ThermalReceiptInput {
  title: string;
  brand: ThermalBrandProfile;
  metaLines: ThermalMetaLine[];
  sections?: ThermalSection[];
  summaryLines?: ThermalSummaryLine[];
  notes?: string[];
  qrValue?: string;
  qrCaption?: string;
  trackingCode?: string;
  statusBanner?: ThermalStatusBanner | null;
}

export interface PrintLogInput {
  shopId?: string | null;
  sourceType: string;
  sourceId?: string | null;
  documentRef: string;
  trackingCode: string;
  qrValue?: string | null;
  printedById?: string | null;
  payloadSnapshot?: Prisma.InputJsonValue;
}

const DEFAULT_FOOTER_LINES = ['Powered by Business ERP'];

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatMoney(value: number | string | Prisma.Decimal | null | undefined): string {
  const amount = Number(value ?? 0);
  return amount.toFixed(2);
}

export function buildBrandProfile(shop: {
  code?: string | null;
  name: string;
  receiptHeaderTitle?: string | null;
  receiptHeaderSubtitle?: string | null;
  receiptFooterLine1?: string | null;
  receiptFooterLine2?: string | null;
  receiptFooterLine3?: string | null;
}): ThermalBrandProfile {
  const footerLines = [shop.receiptFooterLine1, shop.receiptFooterLine2, shop.receiptFooterLine3]
    .map((line) => String(line || '').trim())
    .filter(Boolean);
  return {
    name: shop.receiptHeaderTitle?.trim() || shop.name,
    subtitle: shop.receiptHeaderSubtitle?.trim() || null,
    footerLines: footerLines.length ? footerLines : DEFAULT_FOOTER_LINES
  };
}

export function buildTrackingCode(shopCode: string | null | undefined, sourceType: string, documentRef: string): string {
  const scope = String(shopCode || 'SYS')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-');
  const type = String(sourceType || 'DOC')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-');
  const ref = String(documentRef || '-')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-');
  return `${scope}-${type}-${ref}`.replace(/-+/g, '-');
}

export function resolveRequestBaseUrl(req: Request): string {
  const forwardedProto = req.get('x-forwarded-proto');
  const protocol = forwardedProto?.split(',')[0]?.trim() || req.protocol || 'http';
  const forwardedHost = req.get('x-forwarded-host');
  const host = forwardedHost?.split(',')[0]?.trim() || req.get('host') || '';
  return host ? `${protocol}://${host}` : '';
}

export function buildTrackingUrl(req: Request, trackingCode: string): string {
  const baseUrl = resolveRequestBaseUrl(req);
  return baseUrl ? `${baseUrl}/api/prints/track/${encodeURIComponent(trackingCode)}` : '';
}

export async function renderThermalReceiptPage(input: ThermalReceiptInput): Promise<string> {
  const qrDataUrl = input.qrValue
    ? await QRCode.toDataURL(input.qrValue, {
        width: 180,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: {
          dark: '#111111',
          light: '#ffffff'
        }
      })
    : '';

  const brandLines = [
    `<div class="brand">${escapeHtml(input.brand.name)}</div>`,
    input.brand.subtitle ? `<div class="addr">${escapeHtml(input.brand.subtitle)}</div>` : ''
  ]
    .filter(Boolean)
    .join('');

  const metaHtml = input.metaLines
    .map((line) => {
      if (typeof line === 'string') return escapeHtml(line);
      return line.bold ? `<strong>${escapeHtml(line.text)}</strong>` : escapeHtml(line.text);
    })
    .join('<br/>');
  const footerLines = (input.brand.footerLines?.length ? input.brand.footerLines : DEFAULT_FOOTER_LINES)
    .map((line) => escapeHtml(String(line || '').trim()))
    .filter(Boolean)
    .join('<br/>');

  const sectionsHtml = (input.sections ?? [])
    .map((section) => {
      const header = section.title ? `<div class="section-title">${escapeHtml(section.title)}</div>` : '';
      const columns = section.columns
        .map((column) => `<th class="${column.align === 'right' ? 'right' : column.align === 'center' ? 'center' : ''}">${escapeHtml(column.label)}</th>`)
        .join('');
      const rows = section.rows
        .map(
          (row) =>
            `<tr>${row
              .map((value, index) => {
                const column = section.columns[index];
                const alignClass =
                  column?.align === 'right' ? 'right' : column?.align === 'center' ? 'center' : '';
                const className = [alignClass, column?.bold ? 'emph' : ''].filter(Boolean).join(' ');
                return `<td class="${className}">${escapeHtml(String(value ?? '-'))}</td>`;
              })
              .join('')}</tr>`
        )
        .join('');
      return `${header}<table><thead><tr>${columns}</tr></thead><tbody>${rows || `<tr><td colspan="${section.columns.length}">No details</td></tr>`}</tbody></table>`;
    })
    .join('<div class="line"></div>');

  const summaryHtml = (input.summaryLines ?? [])
    .map((line) => {
      if (line.separator) {
        return `<tr><td colspan="2" style="padding:3px 0;border-top:1px dashed #999;font-size:7px;"></td></tr>`;
      }
      const value = typeof line.value === 'number' ? formatMoney(line.value) : escapeHtml(String(line.value));
      return `<tr><td>${escapeHtml(line.label)}</td><td class="right${line.emphasize ? ' emph' : ''}">${value}</td></tr>`;
    })
    .join('');

  const noteHtml = (input.notes ?? [])
    .map((line) => `<div class="note-line">${escapeHtml(line)}</div>`)
    .join('');

  const bannerHtml = input.statusBanner
    ? `<div class="status-banner status-banner--${input.statusBanner.kind}">${escapeHtml(input.statusBanner.text)}</div>`
    : '';

  const qrHtml = qrDataUrl
    ? `<div class="verify"><img src="${qrDataUrl}" alt="Tracking QR" /><div><strong>${escapeHtml(
        input.qrCaption || 'Scan to Verify'
      )}</strong><br/>${escapeHtml(input.trackingCode || '')}</div></div>`
    : '';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.title)}</title>
    <style>
      @page { size: 58mm auto; margin: 0; }
      html, body { margin: 0; padding: 0; background: #fff; }
      body {
        font-family: "Courier New", Courier, monospace;
        width: 58mm;
        margin: 0 auto;
        padding: 2mm;
        box-sizing: border-box;
        color: #111;
      }
      h1 {
        margin: 0 0 4px;
        text-align: center;
        font-size: 11px;
        font-weight: 700;
      }
      .brand {
        text-align: center;
        font-size: 12px;
        font-weight: 700;
      }
      .addr, .phone, .meta, .foot, .note-line {
        text-align: center;
        font-size: 8px;
        line-height: 1.35;
      }
      .meta {
        text-align: left;
        word-break: break-word;
      }
      .line {
        border-top: 1px dashed #333;
        margin: 6px 0;
      }
      .section-title {
        text-align: center;
        font-size: 9px;
        font-weight: 700;
        margin: 2px 0 4px;
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 8px;
      }
      th, td {
        padding: 1px 0;
        text-align: left;
        vertical-align: top;
      }
      th {
        font-weight: 700;
        border-bottom: 1px dashed #999;
      }
      .right { text-align: right; }
      .center { text-align: center; }
      .emph { font-weight: 700; }
      .verify {
        margin-top: 6px;
        text-align: center;
        font-size: 8px;
      }
      .verify img {
        width: 72px;
        height: 72px;
        display: block;
        margin: 0 auto 2px;
      }
      .status-banner {
        margin: 0 0 6px;
        padding: 4px 6px;
        border-radius: 4px;
        font-size: 8px;
        line-height: 1.35;
      }
      .status-banner--warning {
        border: 1px solid #d48806;
        background: #fff7e6;
        color: #8c4a00;
      }
      .status-banner--muted {
        border: 1px solid #bfbfbf;
        background: #fafafa;
        color: #444;
      }
      .foot {
        margin-top: 8px;
        word-break: break-word;
      }
    </style>
  </head>
  <body>
    ${bannerHtml}
    ${brandLines}
    <h1>${escapeHtml(input.title)}</h1>
    <div class="meta">${metaHtml}</div>
    ${sectionsHtml ? `<div class="line"></div>${sectionsHtml}` : ''}
    ${summaryHtml ? `<div class="line"></div><table>${summaryHtml}</table>` : ''}
    ${qrHtml}
    ${noteHtml ? `<div class="line"></div>${noteHtml}` : ''}
    ${footerLines ? `<div class="line"></div><div class="foot">${footerLines}</div>` : ''}
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 180);
      });
    </script>
  </body>
</html>`;
}

export async function createPrintLog(db: DB, input: PrintLogInput) {
  return db.printLog.create({
    data: {
      shopId: input.shopId ?? null,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      documentRef: input.documentRef,
      trackingCode: input.trackingCode,
      qrValue: input.qrValue ?? null,
      printedById: input.printedById ?? null,
      payloadSnapshot: input.payloadSnapshot
    }
  });
}
