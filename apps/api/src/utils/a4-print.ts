import dayjs from 'dayjs';
import { buildBrandProfile, escapeHtml } from './thermal-print.js';

export interface A4PrintBrandProfile {
  title: string;
  subtitle: string | null;
  footerLines: string[];
  logoDataUrl: string | null;
}

export interface A4PrintSummaryCard {
  label: string;
  value: string;
  tone?: 'default' | 'success' | 'warning' | 'muted';
}

export function buildA4PrintBrandProfile(
  shop:
    | {
        code?: string | null;
        name: string;
        receiptHeaderTitle?: string | null;
        receiptHeaderSubtitle?: string | null;
        receiptFooterLine1?: string | null;
        receiptFooterLine2?: string | null;
        receiptFooterLine3?: string | null;
        printLogoDataUrl?: string | null;
      }
    | null,
  fallbackName: string
): A4PrintBrandProfile {
  const brand = buildBrandProfile(
    shop ?? {
      name: fallbackName
    }
  );

  return {
    title: brand.name,
    subtitle: brand.subtitle?.trim() || fallbackName,
    footerLines: brand.footerLines ?? ['Powered by Business ERP'],
    logoDataUrl: shop?.printLogoDataUrl?.trim() || null
  };
}

export function renderA4SummaryCards(cards: A4PrintSummaryCard[]): string {
  if (!cards.length) {
    return '';
  }

  return `
    <section class="erp-a4-summary-grid">
      ${cards
        .map(
          (card) => `
            <article class="erp-a4-summary-card erp-a4-summary-card--${card.tone ?? 'default'}">
              <span>${escapeHtml(card.label)}</span>
              <strong>${escapeHtml(card.value)}</strong>
            </article>
          `
        )
        .join('')}
    </section>
  `;
}

export function renderA4Panel(title: string, bodyHtml: string): string {
  return `
    <section class="erp-a4-panel">
      <div class="erp-a4-panel__title">${escapeHtml(title)}</div>
      <div class="erp-a4-panel__body">
        ${bodyHtml}
      </div>
    </section>
  `;
}

export function renderA4MetaTable(
  rows: Array<
    Array<{
      label: string;
      value: string;
      numeric?: boolean;
      colSpan?: number;
    }>
  >
): string {
  return `
    <table class="erp-a4-meta-table">
      <tbody>
        ${rows
          .map(
            (row) => `
              <tr>
                ${row
                  .map((cell) => {
                    const colSpan = Math.max(cell.colSpan ?? 1, 1);
                    return `
                      <th>${escapeHtml(cell.label)}</th>
                      <td class="${cell.numeric ? 'num' : ''}" colspan="${colSpan}">${escapeHtml(cell.value)}</td>
                    `;
                  })
                  .join('')}
              </tr>
            `
          )
          .join('')}
      </tbody>
    </table>
  `;
}

export function renderA4ReportDocument(options: {
  documentTitle: string;
  documentRef?: string | null;
  pageSize?: 'A4 portrait' | 'A4 landscape';
  heroEyebrow?: string;
  heroBadge?: string;
  statusHtml?: string;
  watermarkHtml?: string;
  brand: A4PrintBrandProfile;
  summaryCards?: A4PrintSummaryCard[];
  bodyHtml: string;
}): string {
  const printedAt = dayjs().format('DD MMM YYYY, hh:mm A');

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(options.documentTitle)}${options.documentRef ? ` ${escapeHtml(options.documentRef)}` : ''}</title>
    <style>
      @page { size: ${options.pageSize ?? 'A4 portrait'}; margin: 10mm; }
      body {
        font-family: "Segoe UI", Arial, sans-serif;
        margin: 0;
        color: #0f172a;
        background: #ffffff;
      }
      .erp-a4-sheet {
        position: relative;
        isolation: isolate;
        display: grid;
        gap: 12px;
      }
      .erp-a4-sheet > * {
        position: relative;
        z-index: 1;
      }
      .erp-a4-watermark {
        position: absolute;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        z-index: 0;
      }
      .erp-a4-watermark span {
        transform: rotate(-24deg);
        font-size: 82px;
        font-weight: 800;
        letter-spacing: 6px;
        opacity: 0.08;
        color: #cf1322;
        border: 5px solid rgba(207, 19, 34, 0.18);
        padding: 12px 20px;
        border-radius: 18px;
      }
      .erp-a4-status {
        margin: 0;
        padding: 10px 12px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 600;
      }
      .erp-a4-status--warning {
        background: #fff7e6;
        border: 1px solid #ffd591;
        color: #ad6800;
      }
      .erp-a4-status--muted {
        background: #fafafa;
        border: 1px solid #d9d9d9;
        color: #595959;
      }
      .erp-a4-hero {
        border: 1px solid #dbe5e1;
        border-radius: 18px;
        background: linear-gradient(180deg, #f7fffd 0%, #ffffff 82%);
        padding: 16px 18px;
      }
      .erp-a4-hero__topline {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 10px;
      }
      .erp-a4-hero__eyebrow {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.14em;
        text-transform: uppercase;
        color: #0f766e;
      }
      .erp-a4-hero__badge {
        padding: 6px 11px;
        border-radius: 999px;
        border: 1px solid #a7f3d0;
        background: #ecfdf5;
        color: #065f46;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .erp-a4-hero__main {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 16px;
        align-items: end;
      }
      .erp-a4-hero__brand {
        display: flex;
        gap: 14px;
        align-items: center;
      }
      .erp-a4-hero__logo {
        max-height: 58px;
        max-width: 190px;
        object-fit: contain;
        display: block;
      }
      .erp-a4-hero__brand-copy {
        display: grid;
        gap: 4px;
      }
      .erp-a4-hero__shop {
        color: #0f766e;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.14em;
        text-transform: uppercase;
      }
      .erp-a4-hero h1 {
        margin: 0;
        font-size: 26px;
        line-height: 1.12;
        color: #0f172a;
      }
      .erp-a4-hero p {
        margin: 0;
        color: #64748b;
        font-size: 12px;
        line-height: 1.5;
      }
      .erp-a4-hero__print-meta {
        text-align: right;
        display: grid;
        gap: 4px;
      }
      .erp-a4-hero__print-label {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.12em;
        text-transform: uppercase;
        color: #64748b;
      }
      .erp-a4-hero__print-value {
        font-size: 13px;
        font-weight: 700;
        color: #0f172a;
      }
      .erp-a4-summary-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
        gap: 10px;
      }
      .erp-a4-summary-card {
        border: 1px solid #dbe5e1;
        border-radius: 14px;
        padding: 12px;
        background: #ffffff;
        display: grid;
        gap: 6px;
      }
      .erp-a4-summary-card span {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #64748b;
      }
      .erp-a4-summary-card strong {
        font-size: 20px;
        line-height: 1.15;
        color: #0f172a;
      }
      .erp-a4-summary-card--success {
        background: #f0fdf4;
        border-color: #bbf7d0;
      }
      .erp-a4-summary-card--warning {
        background: #fff7ed;
        border-color: #fed7aa;
      }
      .erp-a4-summary-card--muted {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .erp-a4-panel {
        border: 1px solid #dbe5e1;
        border-radius: 16px;
        overflow: hidden;
        background: #ffffff;
      }
      .erp-a4-panel__title {
        padding: 11px 14px;
        border-bottom: 1px solid #e2e8f0;
        background: #f8fffd;
        color: #0f172a;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }
      .erp-a4-panel__body {
        padding: 12px 14px;
      }
      .erp-a4-meta-table,
      .erp-a4-data-table {
        width: 100%;
        border-collapse: collapse;
      }
      .erp-a4-meta-table th,
      .erp-a4-meta-table td,
      .erp-a4-data-table th,
      .erp-a4-data-table td {
        border: 1px solid #dbe5e1;
        padding: 8px 9px;
        font-size: 12px;
        vertical-align: top;
      }
      .erp-a4-meta-table th,
      .erp-a4-data-table th {
        background: #f8fffd;
        color: #0f172a;
        font-weight: 700;
      }
      .erp-a4-meta-table th {
        width: 17%;
        text-align: left;
      }
      .erp-a4-data-table tfoot td {
        background: #f8fafc;
        font-weight: 700;
      }
      .num {
        text-align: right;
      }
      .erp-a4-note {
        margin-top: 10px;
        color: #64748b;
        font-size: 12px;
        line-height: 1.5;
      }
      .erp-a4-footer {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        align-items: end;
        border-top: 1px solid #dbe5e1;
        padding-top: 10px;
      }
      .erp-a4-footer__copy {
        display: grid;
        gap: 3px;
        color: #64748b;
        font-size: 11px;
      }
      .erp-a4-footer__stamp {
        text-align: right;
        color: #64748b;
        font-size: 11px;
        line-height: 1.5;
      }
      @media print {
        body {
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
      }
    </style>
  </head>
  <body>
    <div class="erp-a4-sheet">
      ${options.watermarkHtml || ''}
      ${options.statusHtml || ''}
      <header class="erp-a4-hero">
        <div class="erp-a4-hero__topline">
          <div class="erp-a4-hero__eyebrow">${escapeHtml(options.heroEyebrow ?? 'Business ERP Document')}</div>
          <div class="erp-a4-hero__badge">${escapeHtml(options.heroBadge ?? 'Printable Report')}</div>
        </div>
        <div class="erp-a4-hero__main">
          <div class="erp-a4-hero__brand">
            ${options.brand.logoDataUrl ? `<img class="erp-a4-hero__logo" src="${options.brand.logoDataUrl}" alt="Logo" />` : ''}
            <div class="erp-a4-hero__brand-copy">
              <div class="erp-a4-hero__shop">${escapeHtml(options.brand.title)}</div>
              <h1>${escapeHtml(options.documentTitle)}</h1>
              <p>${escapeHtml(options.brand.subtitle || options.documentTitle)}</p>
            </div>
          </div>
          <div class="erp-a4-hero__print-meta">
            <div class="erp-a4-hero__print-label">Printed</div>
            <div class="erp-a4-hero__print-value">${escapeHtml(printedAt)}</div>
            ${
              options.documentRef
                ? `<div class="erp-a4-hero__print-label">Reference</div><div class="erp-a4-hero__print-value">${escapeHtml(
                    options.documentRef
                  )}</div>`
                : ''
            }
          </div>
        </div>
      </header>
      ${renderA4SummaryCards(options.summaryCards ?? [])}
      ${options.bodyHtml}
      <footer class="erp-a4-footer">
        <div class="erp-a4-footer__copy">
          ${(options.brand.footerLines.length ? options.brand.footerLines : ['Powered by Business ERP'])
            .map((line) => `<span>${escapeHtml(line)}</span>`)
            .join('')}
        </div>
        <div class="erp-a4-footer__stamp">Generated by Business ERP</div>
      </footer>
    </div>
    <script>
      window.addEventListener('load', function () {
        setTimeout(function () { window.print(); }, 160);
      });
    </script>
  </body>
</html>`;
}
