import dayjs from 'dayjs';

export const CUSTOM_REPORT_SECTION_KEYS = [
  'overview',
  'filters',
  'trend',
  'distribution',
  'insightTables',
  'grandTotals'
] as const;

export type CustomReportSectionKey = (typeof CUSTOM_REPORT_SECTION_KEYS)[number];

export const CUSTOM_REPORT_EXPORT_FORMATS = ['csv', 'pdf', 'xlsx'] as const;
export type CustomReportExportFormat = (typeof CUSTOM_REPORT_EXPORT_FORMATS)[number];

export const CUSTOM_REPORT_DELIVERY_CHANNELS = ['IN_APP', 'EMAIL', 'WHATSAPP'] as const;
export type CustomReportDeliveryChannelKey = (typeof CUSTOM_REPORT_DELIVERY_CHANNELS)[number];

export const CUSTOM_REPORT_WHATSAPP_PROFIT_REPORT_KEYS = [
  'sales-profit',
  'cost-of-goods-sold',
  'service-cash-profit-expense',
  'financial-summary'
] as const;

export function isWhatsAppProfitReportKey(reportKey: string) {
  return CUSTOM_REPORT_WHATSAPP_PROFIT_REPORT_KEYS.includes(
    reportKey as (typeof CUSTOM_REPORT_WHATSAPP_PROFIT_REPORT_KEYS)[number]
  );
}

export const CUSTOM_REPORT_DATE_PRESETS = ['TODAY', 'YESTERDAY', 'MTD', 'LAST_7_DAYS', 'LAST_MONTH'] as const;
export type CustomReportDatePresetKey = (typeof CUSTOM_REPORT_DATE_PRESETS)[number];

export const CUSTOM_REPORT_HIGHLIGHT_RULES = [
  {
    value: 'negativeAmounts',
    label: 'Negative Amount Alerts',
    description: 'Flag negative amounts, balances, and profit figures.'
  },
  {
    value: 'dueExposure',
    label: 'Due / Receivable Exposure',
    description: 'Flag due, outstanding, and balance-heavy cells.'
  },
  {
    value: 'agingRisk',
    label: 'Aging Risk',
    description: 'Flag older invoices, balances, and warranty rows.'
  },
  {
    value: 'stockPressure',
    label: 'Stock Pressure',
    description: 'Flag low-stock, reorder, and shortage indicators.'
  },
  {
    value: 'varianceAlerts',
    label: 'Variance Alerts',
    description: 'Flag high physical-vs-system variance and critical deviation bands.'
  },
  {
    value: 'statusAttention',
    label: 'Status Attention',
    description: 'Flag overdue, pending, expired, and waiting statuses.'
  }
] as const;

export type CustomReportHighlightRuleKey = (typeof CUSTOM_REPORT_HIGHLIGHT_RULES)[number]['value'];
export type CustomComputedColumnKind = 'number' | 'percent' | 'text';
export type CustomComputedColumnAggregate = 'sum' | 'average' | 'none';

export interface CustomComputedColumnOption {
  value: string;
  label: string;
  description: string;
  kind: CustomComputedColumnKind;
  aggregate: CustomComputedColumnAggregate;
}

type ReportRowLike = Record<string, unknown>;

function roundTo(value: number, digits = 1) {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const precision = 10 ** digits;
  return Math.round(value * precision) / precision;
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

function toDateValue(value: unknown) {
  if (value instanceof Date) {
    return dayjs(value);
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const parsed = dayjs(value);
    return parsed.isValid() ? parsed : null;
  }
  return null;
}

const REPORT_COMPUTED_COLUMNS: Partial<Record<string, CustomComputedColumnOption[]>> = {
  sales: [
    { value: 'calc:paidPct', label: 'Collected %', description: 'Paid total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:duePct', label: 'Due %', description: 'Due total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since invoice date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' },
    { value: 'calc:dueBand', label: 'Due Band', description: 'Healthy, watch, or critical due exposure.', kind: 'text', aggregate: 'none' }
  ],
  'customer-sales-history': [
    { value: 'calc:paidPct', label: 'Collected %', description: 'Paid total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:duePct', label: 'Due %', description: 'Due total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since invoice date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' },
    { value: 'calc:dueBand', label: 'Due Band', description: 'Healthy, watch, or critical due exposure.', kind: 'text', aggregate: 'none' }
  ],
  'sale-invoices': [
    { value: 'calc:paidPct', label: 'Collected %', description: 'Paid total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:duePct', label: 'Due %', description: 'Due total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since invoice date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' },
    { value: 'calc:dueBand', label: 'Due Band', description: 'Healthy, watch, or critical due exposure.', kind: 'text', aggregate: 'none' }
  ],
  'purchase-invoices': [
    { value: 'calc:receivedPct', label: 'Received %', description: 'Received quantity divided by ordered quantity.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:pendingPct', label: 'Pending %', description: 'Pending quantity divided by ordered quantity.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since order date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' }
  ],
  'sales-profit': [
    { value: 'calc:marginPct', label: 'Margin %', description: 'Gross profit divided by revenue.', kind: 'percent', aggregate: 'average' }
  ],
  'cash-ledger': [
    { value: 'calc:netMovement', label: 'Net Movement', description: 'Debit minus credit for the row.', kind: 'number', aggregate: 'sum' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since transaction date.', kind: 'number', aggregate: 'average' }
  ],
  'sales-ledger': [
    { value: 'calc:paidPct', label: 'Collected %', description: 'Paid total divided by net total.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since invoice date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' },
    { value: 'calc:dueBand', label: 'Due Band', description: 'Healthy, watch, or critical due exposure.', kind: 'text', aggregate: 'none' }
  ],
  'supplier-purchases': [
    { value: 'calc:avgOrderValue', label: 'Avg Order Value', description: 'Total amount divided by total orders.', kind: 'number', aggregate: 'average' }
  ],
  'today-in-out': [
    { value: 'calc:variancePct', label: 'Variance %', description: 'Difference divided by physical quantity.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:varianceBand', label: 'Variance Band', description: 'Healthy, watch, or critical variance state.', kind: 'text', aggregate: 'none' }
  ],
  'inventory-stock': [
    { value: 'calc:availableQty', label: 'Available Qty', description: 'On-hand quantity minus reserved quantity.', kind: 'number', aggregate: 'sum' },
    { value: 'calc:stockBand', label: 'Stock Band', description: 'Healthy, watch, or reorder-now band.', kind: 'text', aggregate: 'none' }
  ],
  'inter-shop-transfers': [
    { value: 'calc:dispatchPct', label: 'Dispatch %', description: 'Dispatched quantity divided by approved quantity.', kind: 'percent', aggregate: 'average' },
    { value: 'calc:receivePct', label: 'Receive %', description: 'Received quantity divided by dispatched quantity.', kind: 'percent', aggregate: 'average' }
  ],
  payroll: [
    { value: 'calc:netPctOfGross', label: 'Net % of Gross', description: 'Net salary divided by gross salary.', kind: 'percent', aggregate: 'average' }
  ],
  'financial-summary': [
    { value: 'calc:signedAmount', label: 'Signed Amount', description: 'Amount with credit/debit direction applied.', kind: 'number', aggregate: 'sum' }
  ],
  employee: [
    { value: 'calc:annualizedBasic', label: 'Annual Basic', description: 'Basic salary multiplied by 12.', kind: 'number', aggregate: 'sum' }
  ],
  warranty: [
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since warranty start date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' }
  ],
  'ledger-summary-last-payment': [
    { value: 'calc:ageDays', label: 'Age Days', description: 'Days since last payment date.', kind: 'number', aggregate: 'average' },
    { value: 'calc:agingBucket', label: 'Aging Bucket', description: 'Current, 8-30, 31-60, 61-90, or 90+ days.', kind: 'text', aggregate: 'none' }
  ]
};

const COMPUTED_COLUMN_LOOKUP = new Map<string, CustomComputedColumnOption>(
  Object.values(REPORT_COMPUTED_COLUMNS)
    .flat()
    .filter((entry): entry is CustomComputedColumnOption => Boolean(entry))
    .map((entry) => [entry.value, entry] as [string, CustomComputedColumnOption])
);

export function getCustomComputedColumns(reportKey: string) {
  return REPORT_COMPUTED_COLUMNS[reportKey] ?? [];
}

export function isCustomComputedColumnKey(value: string) {
  return value.startsWith('calc:');
}

export function getCustomComputedColumnDefinition(value: string) {
  return COMPUTED_COLUMN_LOOKUP.get(value) ?? null;
}

export function getCustomComputedColumnLabel(reportKey: string, value: string) {
  return getCustomComputedColumns(reportKey).find((entry) => entry.value === value)?.label ?? value.replace(/^calc:/, '');
}

function resolveReferenceDate(row: ReportRowLike) {
  return (
    toDateValue(row.saleDate) ??
    toDateValue(row.orderDate) ??
    toDateValue(row.transactionDate) ??
    toDateValue(row.createdAt) ??
    toDateValue(row.updatedAt) ??
    toDateValue(row.generatedAt) ??
    toDateValue(row.openedAt) ??
    toDateValue(row.startDate) ??
    toDateValue(row.lastPaymentDate)
  );
}

function buildAgingBucket(ageDays: number) {
  if (ageDays <= 7) return 'Current';
  if (ageDays <= 30) return '8-30 days';
  if (ageDays <= 60) return '31-60 days';
  if (ageDays <= 90) return '61-90 days';
  return '90+ days';
}

function buildDueBand(dueAmount: number, paidPct: number) {
  if (dueAmount <= 0) {
    return 'Healthy';
  }
  if (dueAmount >= 100_000 || paidPct < 50) {
    return 'Critical';
  }
  if (dueAmount >= 25_000 || paidPct < 80) {
    return 'Watch';
  }
  return 'Healthy';
}

function buildVarianceBand(variancePct: number) {
  const absValue = Math.abs(variancePct);
  if (absValue >= 15) {
    return 'Critical';
  }
  if (absValue >= 5) {
    return 'Watch';
  }
  return 'Healthy';
}

function buildStockBand(row: ReportRowLike) {
  const lowStockState = String(row.lowStockState ?? '').toLowerCase();
  if (lowStockState.includes('reorder') || lowStockState.includes('low') || lowStockState.includes('missing')) {
    return lowStockState.includes('missing') ? 'Critical' : 'Watch';
  }
  const quantity = toNumberValue(row.quantity);
  const reserved = toNumberValue(row.reserved);
  const reorderLevel = toNumberValue(row.reorderLevel);
  const availableQty = quantity - reserved;
  if (reorderLevel > 0 && availableQty <= 0) {
    return 'Critical';
  }
  if (reorderLevel > 0 && availableQty <= reorderLevel) {
    return 'Watch';
  }
  return 'Healthy';
}

export function computeCustomReportColumnValue(
  row: ReportRowLike,
  key: string,
  referenceDate: dayjs.Dayjs = dayjs()
): number | string | null {
  switch (key) {
    case 'calc:paidPct': {
      const net = toNumberValue(row.netTotal);
      return net > 0 ? roundTo((toNumberValue(row.paidTotal) / net) * 100, 1) : 0;
    }
    case 'calc:duePct': {
      const net = toNumberValue(row.netTotal);
      return net > 0 ? roundTo((toNumberValue(row.dueTotal) / net) * 100, 1) : 0;
    }
    case 'calc:receivedPct': {
      const ordered = toNumberValue(row.orderedQty);
      return ordered > 0 ? roundTo((toNumberValue(row.receivedQty) / ordered) * 100, 1) : 0;
    }
    case 'calc:pendingPct': {
      const ordered = toNumberValue(row.orderedQty);
      return ordered > 0 ? roundTo((toNumberValue(row.pendingQty) / ordered) * 100, 1) : 0;
    }
    case 'calc:marginPct': {
      const revenue = toNumberValue(row.revenue);
      return revenue > 0 ? roundTo((toNumberValue(row.grossProfit) / revenue) * 100, 1) : 0;
    }
    case 'calc:netMovement':
      return toNumberValue(row.debit) - toNumberValue(row.credit);
    case 'calc:avgOrderValue': {
      const orders = toNumberValue(row.totalOrders);
      return orders > 0 ? roundTo(toNumberValue(row.totalAmount) / orders, 2) : 0;
    }
    case 'calc:variancePct': {
      const physical = toNumberValue(row.physicalQty);
      return physical !== 0 ? roundTo((toNumberValue(row.difference) / physical) * 100, 1) : 0;
    }
    case 'calc:availableQty':
      return toNumberValue(row.quantity) - toNumberValue(row.reserved);
    case 'calc:dispatchPct': {
      const approved = toNumberValue(row.quantityApproved);
      return approved > 0 ? roundTo((toNumberValue(row.quantityDispatched) / approved) * 100, 1) : 0;
    }
    case 'calc:receivePct': {
      const dispatched = toNumberValue(row.quantityDispatched);
      return dispatched > 0 ? roundTo((toNumberValue(row.quantityReceived) / dispatched) * 100, 1) : 0;
    }
    case 'calc:netPctOfGross': {
      const gross = toNumberValue(row.grossSalary);
      return gross > 0 ? roundTo((toNumberValue(row.netSalary) / gross) * 100, 1) : 0;
    }
    case 'calc:signedAmount': {
      const amount = toNumberValue(row.amount);
      const direction = String(row.direction ?? '').toUpperCase();
      return direction === 'CREDIT' ? amount : amount * -1;
    }
    case 'calc:annualizedBasic':
      return toNumberValue(row.basicSalary) * 12;
    case 'calc:ageDays': {
      const effectiveDate = resolveReferenceDate(row);
      return effectiveDate ? Math.max(0, referenceDate.startOf('day').diff(effectiveDate.startOf('day'), 'day')) : null;
    }
    case 'calc:agingBucket': {
      const ageDays = computeCustomReportColumnValue(row, 'calc:ageDays', referenceDate);
      return typeof ageDays === 'number' ? buildAgingBucket(ageDays) : null;
    }
    case 'calc:dueBand': {
      const dueAmount = toNumberValue(row.dueTotal || row.runningDue || row.netBalance);
      const paidPct = Number(computeCustomReportColumnValue(row, 'calc:paidPct', referenceDate) ?? 0);
      return buildDueBand(dueAmount, paidPct);
    }
    case 'calc:varianceBand': {
      const variancePct = Number(computeCustomReportColumnValue(row, 'calc:variancePct', referenceDate) ?? 0);
      return buildVarianceBand(variancePct);
    }
    case 'calc:stockBand':
      return buildStockBand(row);
    default:
      return null;
  }
}

export function materializeComputedReportColumns<T extends ReportRowLike>(
  rows: T[],
  columnKeys: string[],
  referenceDate: dayjs.Dayjs = dayjs()
) {
  const computedKeys = columnKeys.filter(isCustomComputedColumnKey);
  if (!computedKeys.length) {
    return rows;
  }
  return rows.map((row) => {
    const nextRow: ReportRowLike = { ...row };
    computedKeys.forEach((key) => {
      nextRow[key] = computeCustomReportColumnValue(row, key, referenceDate);
    });
    return nextRow as T;
  });
}

function normalizeStatusValue(value: unknown) {
  return String(value ?? '').trim().toLowerCase();
}

function chooseMoreSevereTone(
  current: 'danger' | 'warning' | 'positive' | 'info' | null,
  next: 'danger' | 'warning' | 'positive' | 'info' | null
) {
  const priority = ['danger', 'warning', 'positive', 'info'] as const;
  if (!next) {
    return current;
  }
  if (!current) {
    return next;
  }
  return priority.indexOf(next) < priority.indexOf(current) ? next : current;
}

export function getCustomReportHighlightTone(
  row: ReportRowLike,
  key: string,
  value: unknown,
  ruleKeys: string[],
  referenceDate: dayjs.Dayjs = dayjs()
): 'danger' | 'warning' | 'positive' | 'info' | null {
  let tone: 'danger' | 'warning' | 'positive' | 'info' | null = null;
  const numericValue = toNumberValue(value);
  const statusValue = normalizeStatusValue(value);

  if (ruleKeys.includes('negativeAmounts')) {
    if (/(amount|balance|profit|margin|movement|signed)/i.test(key) && numericValue < 0) {
      tone = chooseMoreSevereTone(tone, 'danger');
    }
  }

  if (ruleKeys.includes('dueExposure')) {
    if (/(due|balance)/i.test(key) && numericValue > 0) {
      tone = chooseMoreSevereTone(tone, numericValue >= 100_000 ? 'danger' : 'warning');
    }
    if (key === 'calc:dueBand') {
      if (statusValue.includes('critical')) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (statusValue.includes('watch')) {
        tone = chooseMoreSevereTone(tone, 'warning');
      }
    }
  }

  if (ruleKeys.includes('agingRisk')) {
    if (key === 'calc:ageDays') {
      if (numericValue >= 90) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (numericValue >= 30) {
        tone = chooseMoreSevereTone(tone, 'warning');
      }
    }
    if (key === 'calc:agingBucket') {
      if (statusValue.includes('90+')) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (/(31-60|61-90|8-30)/.test(String(value))) {
        tone = chooseMoreSevereTone(tone, 'warning');
      }
    }
  }

  if (ruleKeys.includes('stockPressure')) {
    if (key === 'lowStockState' && /(reorder|low|missing)/i.test(String(value ?? ''))) {
      tone = chooseMoreSevereTone(tone, /missing/i.test(String(value ?? '')) ? 'danger' : 'warning');
    }
    if (key === 'shortByQty' && numericValue > 0) {
      tone = chooseMoreSevereTone(tone, 'danger');
    }
    if (key === 'calc:stockBand') {
      if (statusValue.includes('critical')) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (statusValue.includes('watch')) {
        tone = chooseMoreSevereTone(tone, 'warning');
      } else if (statusValue.includes('healthy')) {
        tone = chooseMoreSevereTone(tone, 'positive');
      }
    }
  }

  if (ruleKeys.includes('varianceAlerts')) {
    if (key === 'calc:variancePct') {
      const absValue = Math.abs(numericValue);
      if (absValue >= 15) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (absValue >= 5) {
        tone = chooseMoreSevereTone(tone, 'warning');
      }
    }
    if (key === 'calc:varianceBand') {
      if (statusValue.includes('critical')) {
        tone = chooseMoreSevereTone(tone, 'danger');
      } else if (statusValue.includes('watch')) {
        tone = chooseMoreSevereTone(tone, 'warning');
      } else if (statusValue.includes('healthy')) {
        tone = chooseMoreSevereTone(tone, 'positive');
      }
    }
  }

  if (ruleKeys.includes('statusAttention')) {
    if ((key === 'status' || key.endsWith('Status')) && /(overdue|expired|pending|waiting|open|queued|unresolved)/i.test(String(value ?? ''))) {
      tone = chooseMoreSevereTone(tone, /(overdue|expired)/i.test(String(value ?? '')) ? 'danger' : 'warning');
    }
  }

  if (!tone && key === 'calc:ageDays' && typeof computeCustomReportColumnValue(row, 'calc:ageDays', referenceDate) === 'number') {
    return tone;
  }

  return tone;
}
