import type { PrintPaperSize } from '@prisma/client';
import dayjs from 'dayjs';
import QRCode from 'qrcode';
import { escapeHtml, formatMoney } from '../../utils/thermal-print.js';

export interface ServiceDailySheetEmployeeRef {
  employeeId: string | null;
  name: string;
  employeeNo: string;
  designation: string;
}

export interface ServiceDailySheetAssignmentValue {
  employeeId: string | null;
  name: string;
  employeeNo: string;
  designation: string;
}

export interface ServiceDailySheetMechanicSlot {
  slotNo: number;
  primary: ServiceDailySheetAssignmentValue | null;
  helper: ServiceDailySheetAssignmentValue | null;
  closed: boolean;
}

export interface ServiceDailySheetExpenseRow {
  sr: number;
  label: string;
  amount: number | null;
}

export interface ServiceDailySheetCardRow {
  sr: number;
  leftCardNo: string;
  leftAmount: number | null;
  rightCardNo: string;
  rightAmount: number | null;
}

export interface ServiceDailySheetAdvanceRow {
  sr: number;
  nameCode: string;
  amount: number | null;
}

export interface ServiceDailySheetSupportingSlipRow {
  label: string;
  checked: boolean;
}

export interface ServiceDailySheetPayload {
  bankDetails: {
    bankName: string;
    accountName: string;
    accountNumber: string;
  };
  managementAssignments: {
    managerWarranty: ServiceDailySheetAssignmentValue | null;
    finalHeadMee: ServiceDailySheetAssignmentValue | null;
    finalHelper: ServiceDailySheetAssignmentValue | null;
    partsManager: ServiceDailySheetAssignmentValue | null;
    systemOperator: ServiceDailySheetAssignmentValue | null;
    partsHelper: ServiceDailySheetAssignmentValue | null;
    cro: ServiceDailySheetAssignmentValue | null;
  };
  supportingRoles: {
    denterPrimary: ServiceDailySheetAssignmentValue | null;
    denterSecondary: ServiceDailySheetAssignmentValue | null;
    electrician: ServiceDailySheetAssignmentValue | null;
    seatCoverCompound: ServiceDailySheetAssignmentValue | null;
    rimBalance: ServiceDailySheetAssignmentValue | null;
    engineMee: ServiceDailySheetAssignmentValue | null;
    engineAssistantOne: ServiceDailySheetAssignmentValue | null;
    engineAssistantTwo: ServiceDailySheetAssignmentValue | null;
  };
  mechanicSlots: ServiceDailySheetMechanicSlot[];
  expenses: ServiceDailySheetExpenseRow[];
  cardEntries: ServiceDailySheetCardRow[];
  financialSummary: {
    totalCredit: number | null;
    todayPendingCards: number | null;
    totalPendingCards: number | null;
    stockTransferAmount: number | null;
  };
  operationsBreakdown: {
    jobCardsParts: number | null;
    counterSaleParts: number | null;
    scrapRound: number | null;
    cashReceiveFromReceivables: number | null;
    normalJobsLabour: number | null;
    quickJobsLabour: number | null;
    ctReceive: number | null;
  };
  cashFlowBreakdown: {
    expense: number | null;
    advanceToEmployee: number | null;
    discount: number | null;
    claim: number | null;
    onlineReceive: number | null;
    localPurchases: number | null;
    saleReturnCounter: number | null;
    saleReturnJobCard: number | null;
    creditSales: number | null;
    cashPayToNamedAccount: number | null;
    bankDeposit: number | null;
    ctPay: number | null;
  };
  advances: ServiceDailySheetAdvanceRow[];
  attendanceSummary: {
    presentCount: number | null;
    normalCardsCount: number | null;
    quickCardsCount: number | null;
    claimCardsCount: number | null;
    freeServiceCount: number | null;
  };
  ctSummary: {
    receive: number | null;
    pay: number | null;
    balance: number | null;
    depositAmount: number | null;
    finalBalance: number | null;
  };
  supportingSlips: ServiceDailySheetSupportingSlipRow[];
  notes: string;
}

export const MANAGEMENT_ASSIGNMENT_FIELDS = [
  { key: 'managerWarranty', label: 'Manager / Warranty' },
  { key: 'finalHeadMee', label: 'Final Head Mee' },
  { key: 'finalHelper', label: 'Final Helper' },
  { key: 'partsManager', label: 'Parts Manager' },
  { key: 'systemOperator', label: 'System Operator' },
  { key: 'partsHelper', label: 'Parts Helper' },
  { key: 'cro', label: 'CRO' }
] as const;

export const SUPPORTING_ROLE_FIELDS = [
  { key: 'denterPrimary', label: 'Denter 1' },
  { key: 'denterSecondary', label: 'Denter 2' },
  { key: 'electrician', label: 'Electrician' },
  { key: 'seatCoverCompound', label: 'Seat Cover / Compound' },
  { key: 'rimBalance', label: 'Rim Balance' },
  { key: 'engineMee', label: 'Engine Mee' },
  { key: 'engineAssistantOne', label: 'Engine Helper 1' },
  { key: 'engineAssistantTwo', label: 'Engine Helper 2' }
] as const;

const EXPENSE_ROWS_COUNT = 15;

const SUPPORTING_SLIP_LABELS = [
  'Expense Slip Bss92',
  'Expense Bills',
  'Deposit Slip Bank',
  'Online Verification',
  'Scrap Book Triplicate',
  'Cash Payment',
  'Labour Slip'
] as const;

function emptyAssignment(): ServiceDailySheetAssignmentValue | null {
  return null;
}

function toAmount(value: number | null | undefined): number {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function moneyOrBlank(value: number | null | undefined): string {
  return toAmount(value) > 0 ? formatMoney(value) : '';
}

function moneyOrZero(value: number | null | undefined): string {
  return formatMoney(toAmount(value));
}

function textOrNull(value: string | null | undefined): string {
  const normalized = String(value || '').trim();
  return normalized ? escapeHtml(normalized) : 'Null';
}

function formatDailySheetShopName(value: string | null | undefined): string {
  const normalized = String(value || '')
    .replace(/\b1S\s*SERVICE\s*SHOP\b/gi, '')
    .replace(/\b1S\s*SERVICE\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return normalized || String(value || '').trim();
}

function hasText(value: string | null | undefined): boolean {
  return String(value || '').trim().length > 0;
}

function hasNonZeroAmount(value: number | null | undefined): boolean {
  return Math.abs(toAmount(value)) > 0.0001;
}

function assignmentDisplay(value: ServiceDailySheetAssignmentValue | null): string | null {
  if (!value?.name?.trim()) {
    return null;
  }

  const code = value.employeeNo?.trim() ? ` (${escapeHtml(value.employeeNo.trim())})` : '';
  return `${escapeHtml(value.name.trim())}${code}`;
}

function assignmentLine(value: ServiceDailySheetAssignmentValue | null): string {
  return assignmentDisplay(value) ?? 'Null';
}

function buildCompactAmountRows(
  rows: Array<[string, number | null | undefined]>,
  fallbackLabel = 'Total'
): string {
  const populatedRows = rows.filter(([, value]) => hasNonZeroAmount(value));
  const printableRows: Array<[string, number | null | undefined]> = populatedRows.length
    ? populatedRows
    : [[fallbackLabel, 0]];
  return printableRows
    .map(
      ([label, value]) => `<tr><th>${escapeHtml(String(label))}</th><td class="right">${moneyOrZero(value)}</td></tr>`
    )
    .join('');
}

function buildExpenseRows(): ServiceDailySheetExpenseRow[] {
  return Array.from({ length: EXPENSE_ROWS_COUNT }, (_, index) => ({
    sr: index + 1,
    label: '',
    amount: null
  }));
}

function buildCardRows(): ServiceDailySheetCardRow[] {
  return Array.from({ length: 10 }, (_, index) => ({
    sr: index + 1,
    leftCardNo: '',
    leftAmount: null,
    rightCardNo: '',
    rightAmount: null
  }));
}

function buildAdvanceRows(): ServiceDailySheetAdvanceRow[] {
  return Array.from({ length: 9 }, (_, index) => ({
    sr: index + 1,
    nameCode: '',
    amount: null
  }));
}

function buildMechanicSlots(): ServiceDailySheetMechanicSlot[] {
  return Array.from({ length: 14 }, (_, index) => ({
    slotNo: index + 1,
    primary: null,
    helper: null,
    closed: false
  }));
}

function buildSupportingSlipRows(): ServiceDailySheetSupportingSlipRow[] {
  return SUPPORTING_SLIP_LABELS.map((label) => ({ label, checked: false }));
}

export function createDefaultServiceDailySheetPayload(): ServiceDailySheetPayload {
  return {
    bankDetails: {
      bankName: '',
      accountName: '',
      accountNumber: ''
    },
    managementAssignments: {
      managerWarranty: emptyAssignment(),
      finalHeadMee: emptyAssignment(),
      finalHelper: emptyAssignment(),
      partsManager: emptyAssignment(),
      systemOperator: emptyAssignment(),
      partsHelper: emptyAssignment(),
      cro: emptyAssignment()
    },
    supportingRoles: {
      denterPrimary: emptyAssignment(),
      denterSecondary: emptyAssignment(),
      electrician: emptyAssignment(),
      seatCoverCompound: emptyAssignment(),
      rimBalance: emptyAssignment(),
      engineMee: emptyAssignment(),
      engineAssistantOne: emptyAssignment(),
      engineAssistantTwo: emptyAssignment()
    },
    mechanicSlots: buildMechanicSlots(),
    expenses: buildExpenseRows(),
    cardEntries: buildCardRows(),
    financialSummary: {
      totalCredit: null,
      todayPendingCards: null,
      totalPendingCards: null,
      stockTransferAmount: null
    },
    operationsBreakdown: {
      jobCardsParts: null,
      counterSaleParts: null,
      scrapRound: null,
      cashReceiveFromReceivables: null,
      normalJobsLabour: null,
      quickJobsLabour: null,
      ctReceive: null
    },
    cashFlowBreakdown: {
      expense: null,
      advanceToEmployee: null,
      discount: null,
      claim: null,
      onlineReceive: null,
      localPurchases: null,
      saleReturnCounter: null,
      saleReturnJobCard: null,
      creditSales: null,
      cashPayToNamedAccount: null,
      bankDeposit: null,
      ctPay: null
    },
    advances: buildAdvanceRows(),
    attendanceSummary: {
      presentCount: null,
      normalCardsCount: null,
      quickCardsCount: null,
      claimCardsCount: null,
      freeServiceCount: null
    },
    ctSummary: {
      receive: null,
      pay: null,
      balance: null,
      depositAmount: null,
      finalBalance: null
    },
    supportingSlips: buildSupportingSlipRows(),
    notes: ''
  };
}

export function createAssignmentFromEmployee(employee?: ServiceDailySheetEmployeeRef | null): ServiceDailySheetAssignmentValue | null {
  if (!employee) {
    return null;
  }

  return {
    employeeId: employee.employeeId ?? null,
    name: employee.name?.trim() ?? '',
    employeeNo: employee.employeeNo?.trim() ?? '',
    designation: employee.designation?.trim() ?? ''
  };
}

export async function renderServiceDailySheetPrintPage(input: {
  shop: {
    name: string;
    code: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
  };
  sheetNo: string;
  sheetDate: Date;
  paperSize: PrintPaperSize;
  payload: ServiceDailySheetPayload;
  trackingCode: string;
  qrValue?: string | null;
}): Promise<string> {
  const printableShopName = formatDailySheetShopName(input.shop.name);
  const qrDataUrl = input.qrValue
    ? await QRCode.toDataURL(input.qrValue, {
        width: input.paperSize === 'A5' ? 112 : 138,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#111111', light: '#ffffff' }
      })
    : '';

  const expenseTotal = input.payload.expenses.reduce((sum, row) => sum + toAmount(row.amount), 0);
  const advanceTotal = input.payload.advances.reduce((sum, row) => sum + toAmount(row.amount), 0);
  const leftCardTotal = input.payload.cardEntries.reduce((sum, row) => sum + toAmount(row.leftAmount), 0);
  const rightCardTotal = input.payload.cardEntries.reduce((sum, row) => sum + toAmount(row.rightAmount), 0);
  const cardGrandTotal = leftCardTotal + rightCardTotal;
  const dateLabel = dayjs(input.sheetDate).format('DD-MMM-YYYY');
  const monthLabel = dayjs(input.sheetDate).format('MMM - YYYY');
  const supportSlipRows = input.payload.supportingSlips
    .filter((row) => row.checked)
    .map((row) => `<div class="slip-row"><span>${escapeHtml(row.label)}</span><span>Yes</span></div>`)
    .join('');
  const mechanicGroups = [input.payload.mechanicSlots.slice(0, 7), input.payload.mechanicSlots.slice(7, 14)]
    .map((group) =>
      group
        .filter((slot) => slot.closed || Boolean(assignmentDisplay(slot.primary)) || Boolean(assignmentDisplay(slot.helper)))
        .map((slot) => {
          const primary = slot.closed ? 'CLOSE' : assignmentLine(slot.primary);
          const helper = slot.closed ? 'Null' : assignmentLine(slot.helper);
          return `<tr><td class="center narrow">${slot.slotNo}</td><td>${primary}</td><td>${helper}</td></tr>`;
        })
        .join('') || '<tr><td class="center narrow">1</td><td>Null</td><td>Null</td></tr>'
    )
    .map(
      (rows) => `<table class="tight plain-table"><thead><tr><th class="center narrow">#</th><th>Mechanic</th><th>Helper</th></tr></thead><tbody>${rows}</tbody></table>`
    )
    .join('');
  const expenseRowsSource = input.payload.expenses.filter((row) => hasText(row.label) || hasNonZeroAmount(row.amount));
  const expenseRows = (expenseRowsSource.length ? expenseRowsSource : [{ sr: 1, label: '', amount: 0 }])
    .map(
      (row) => `<tr><td class="center narrow">${row.sr}</td><td>${textOrNull(row.label)}</td><td class="right">${moneyOrZero(row.amount)}</td></tr>`
    )
    .join('');
  const cardRowsSource = input.payload.cardEntries.filter(
    (row) => hasText(row.leftCardNo) || hasText(row.rightCardNo) || hasNonZeroAmount(row.leftAmount) || hasNonZeroAmount(row.rightAmount)
  );
  const cardRows = (cardRowsSource.length
    ? cardRowsSource
    : [{ sr: 1, leftCardNo: '', leftAmount: 0, rightCardNo: '', rightAmount: 0 }])
    .map(
      (row) =>
        `<tr><td>${textOrNull(row.leftCardNo)}</td><td class="right">${moneyOrZero(row.leftAmount)}</td><td>${textOrNull(
          row.rightCardNo
        )}</td><td class="right">${moneyOrZero(row.rightAmount)}</td></tr>`
    )
    .join('');
  const advanceRowsSource = input.payload.advances.filter((row) => hasText(row.nameCode) || hasNonZeroAmount(row.amount));
  const advanceRows = (advanceRowsSource.length ? advanceRowsSource : [{ sr: 1, nameCode: '', amount: 0 }])
    .map(
      (row) => `<tr><td class="center narrow">${row.sr}</td><td>${textOrNull(row.nameCode)}</td><td class="right">${moneyOrZero(row.amount)}</td></tr>`
    )
    .join('');
  const assignmentRows = MANAGEMENT_ASSIGNMENT_FIELDS.map((field) => {
    const value = assignmentDisplay(input.payload.managementAssignments[field.key]);
    return value ? `<tr><th>${escapeHtml(field.label)}</th><td>${value}</td></tr>` : '';
  })
    .filter(Boolean)
    .join('') || '<tr><th>Assignment</th><td>Null</td></tr>';
  const supportingRoleRows = SUPPORTING_ROLE_FIELDS.map((field) => {
    const value = assignmentDisplay(input.payload.supportingRoles[field.key]);
    return value ? `<tr><th>${escapeHtml(field.label)}</th><td>${value}</td></tr>` : '';
  })
    .filter(Boolean)
    .join('') || '<tr><th>Support Role</th><td>Null</td></tr>';

  const summaryRows = buildCompactAmountRows(
    [
      ['Total Credit', input.payload.financialSummary.totalCredit],
      ['Today Pending Cards', input.payload.financialSummary.todayPendingCards],
      ['Total Pending Cards', input.payload.financialSummary.totalPendingCards],
      ['Stock Transfer Amount', input.payload.financialSummary.stockTransferAmount]
    ],
    'Total'
  );

  const operationRows = buildCompactAmountRows(
    [
      ['Job Cards Parts', input.payload.operationsBreakdown.jobCardsParts],
      ['Counter Sale Parts', input.payload.operationsBreakdown.counterSaleParts],
      ['Scrap (Round)', input.payload.operationsBreakdown.scrapRound],
      ['Cash Receive from Receivables', input.payload.operationsBreakdown.cashReceiveFromReceivables],
      ['Normal Jobs Labour', input.payload.operationsBreakdown.normalJobsLabour],
      ['Quick Jobs Labour', input.payload.operationsBreakdown.quickJobsLabour],
      ['C.T Receive', input.payload.operationsBreakdown.ctReceive]
    ],
    'Total'
  );

  const bankAccountLabel = 'Bank Deposit';
  const cashPayLabel = 'Cash Pay';

  const cashFlowRows = buildCompactAmountRows(
    [
      ['Expense', input.payload.cashFlowBreakdown.expense],
      ['Advance to Employee', input.payload.cashFlowBreakdown.advanceToEmployee],
      ['Discount', input.payload.cashFlowBreakdown.discount],
      ['Claim', input.payload.cashFlowBreakdown.claim],
      ['Online Receive', input.payload.cashFlowBreakdown.onlineReceive],
      ['Local Purchases', input.payload.cashFlowBreakdown.localPurchases],
      ['Sale Return Counter', input.payload.cashFlowBreakdown.saleReturnCounter],
      ['Sale Return Job Card', input.payload.cashFlowBreakdown.saleReturnJobCard],
      ['Credit Sales', input.payload.cashFlowBreakdown.creditSales],
      [cashPayLabel, input.payload.cashFlowBreakdown.cashPayToNamedAccount],
      [bankAccountLabel, input.payload.cashFlowBreakdown.bankDeposit],
      ['C.T Pay', input.payload.cashFlowBreakdown.ctPay]
    ],
    'Total'
  );

  const attendanceRowsSource = [
    ['Present #', input.payload.attendanceSummary.presentCount],
    ['Normal Cards #', input.payload.attendanceSummary.normalCardsCount],
    ['Quick Cards #', input.payload.attendanceSummary.quickCardsCount],
    ['Claim Cards #', input.payload.attendanceSummary.claimCardsCount],
    ['Free Service #', input.payload.attendanceSummary.freeServiceCount]
  ].filter(([, value]) => hasNonZeroAmount(value as number | null));
  const attendanceRows = (attendanceRowsSource.length ? attendanceRowsSource : [['Attendance', null]])
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(String(label))}</th><td class="right">${value === null ? 'Null' : moneyOrZero(value as number | null)}</td></tr>`
    )
    .join('');

  const ctRows = buildCompactAmountRows(
    [
      ['C.T Receive', input.payload.ctSummary.receive],
      ['C.T Pay', input.payload.ctSummary.pay],
      ['Balance', input.payload.ctSummary.balance],
      [bankAccountLabel, input.payload.ctSummary.depositAmount],
      ['Balance', input.payload.ctSummary.finalBalance]
    ],
    'Total'
  );
  const hasNotes = hasText(input.payload.notes);
  const leftBottomBlocks: string[] = [];
  if (supportSlipRows) {
    leftBottomBlocks.push(`<div class="panel"><div class="panel-title">Supporting Slips</div><div class="slips">${supportSlipRows}</div></div>`);
  }
  if (hasNotes) {
    leftBottomBlocks.push(`<div class="notes-box"><h3>Notes</h3><div>${escapeHtml(input.payload.notes)}</div></div>`);
  }
  const leftBottomContent =
    (leftBottomBlocks.length ? `<div class="stack">${leftBottomBlocks.join('')}</div>` : '') ||
    `<div class="notes-box"><h3>Notes</h3><div>Null</div></div>`;

  const pageSize = input.paperSize === 'A5' ? 'A5 portrait' : 'A4 landscape';
  const rootClass = input.paperSize === 'A5' ? 'page a5' : 'page a4';
  const qrBlock = qrDataUrl
    ? `<div class="qr-panel"><img src="${qrDataUrl}" alt="Tracking QR" /><div class="tracking-code">${escapeHtml(input.trackingCode)}</div></div>`
    : `<div class="qr-panel"><div class="tracking-code">${escapeHtml(input.trackingCode)}</div></div>`;

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(`${printableShopName} Daily Service Sheet`)}</title>
    <style>
      @page { size: ${pageSize}; margin: ${input.paperSize === 'A5' ? '7mm' : '6mm'}; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: #fff;
        color: #0d2137;
        font-family: Arial, "Arial Narrow", sans-serif;
        --ink: #0d2137;
        --ink-soft: #2c5282;
        --ink-muted: #5a7a99;
        --line: #b8d4ec;
        --line-strong: #2468a0;
        --surface: #f0f7ff;
        --surface-strong: #d9eeff;
        --surface-warm: #fff8ee;
        --surface-accent: #e6fdf6;
        --title-start: #0c3060;
        --title-end: #1565c0;
        --title-alt-start: #00565e;
        --title-alt-end: #00897b;
        --title-warm-start: #b35a00;
        --title-warm-end: #e07b00;
      }
      .page { width: 100%; display: flex; flex-direction: column; gap: 5px; }
      .page.a5 { font-size: 9px; }
      .page.a4 { font-size: 8.8px; }
      .header-grid { display: grid; grid-template-columns: 0.95fr 1.9fr 1.05fr; gap: 6px; align-items: stretch; }
      .brand-box, .title-box, .date-box, .panel, .month-box { border: 2px solid var(--line-strong); border-radius: 2px; }
      .brand-box {
        padding: 6px 8px;
        display: flex; flex-direction: column; justify-content: center;
        background: linear-gradient(145deg, #0c3060 0%, #1565c0 55%, #1a78c2 100%);
        border-color: #0a254e;
      }
      .brand-name { font-weight: 900; font-size: 18px; letter-spacing: 0.05em; text-transform: uppercase; color: #fff; text-shadow: 0 1px 4px rgba(0,0,0,0.5); }
      .brand-sub { font-size: 9px; margin-top: 3px; text-transform: uppercase; color: rgba(255,255,255,0.78); letter-spacing: 0.07em; }
      .brand-box .sheet-meta { color: rgba(255,255,255,0.62); margin-top: 5px; }
      .title-box {
        padding: 6px; display: flex; flex-direction: column; justify-content: center; text-align: center;
        background: linear-gradient(180deg, #eaf4ff 0%, #d4e9ff 100%);
        border-color: #2468a0;
      }
      .title-box h1 { margin: 0; font-size: 21px; font-weight: 900; letter-spacing: 0.03em; line-height: 1.05; text-transform: uppercase; color: #0c3060; }
      .title-box .sub { margin-top: 4px; font-size: 8.8px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #00697a; }
      .date-box {
        padding: 5px; display: flex; flex-direction: column; justify-content: space-between; text-align: center;
        background: linear-gradient(180deg, #fff8ee 0%, #fff0d6 100%);
        border-color: #b35a00;
      }
      .date-label { font-size: 9px; font-weight: 900; text-transform: uppercase; border-bottom: 2px solid #b35a00; padding-bottom: 3px; margin-bottom: 4px; color: #b35a00; letter-spacing: 0.08em; }
      .date-value { font-size: 14px; font-weight: 900; text-transform: uppercase; color: #0c3060; }
      .sheet-meta { display: flex; justify-content: space-between; gap: 6px; font-size: 8px; margin-top: 3px; color: var(--ink-muted); }
      .top-grid { display: grid; grid-template-columns: 1.48fr 0.9fr 1.16fr; gap: 5px; align-items: start; }
      .mid-grid { display: grid; grid-template-columns: 0.96fr 1.18fr; gap: 5px; align-items: start; }
      .bottom-grid { display: grid; grid-template-columns: 1.08fr 0.92fr; gap: 4px; align-items: start; }
      .panel {
        padding: 0;
        background: #fff;
        border-color: #2468a0;
        overflow: hidden;
      }
      .panel-title {
        background: linear-gradient(90deg, var(--title-start) 0%, var(--title-end) 100%);
        color: #fff;
        font-weight: 900;
        text-align: center;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        padding: 4px 5px;
        font-size: 9px;
        text-shadow: 0 1px 3px rgba(0,0,0,0.35);
      }
      table { width: 100%; border-collapse: collapse; table-layout: fixed; }
      th, td { border: 1px solid var(--line); padding: 2px 3px; vertical-align: top; word-break: break-word; line-height: 1.1; }
      th { font-weight: 800; text-transform: uppercase; background: var(--surface-strong); color: var(--ink); }
      tbody tr:nth-child(even) td { background: #f4f9ff; }
      .plain-table th { background: linear-gradient(90deg, var(--title-alt-start), var(--title-alt-end)); color: #fff; text-shadow: 0 1px 2px rgba(0,0,0,0.25); border-color: #006e64; }
      .plain-table tbody tr:nth-child(even) td { background: #edfaf7; }
      .tight th, .tight td { padding: 1.5px 2.5px; }
      .narrow { width: 34px; }
      .center { text-align: center; }
      .right { text-align: right; }
      .bank-box {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 6px;
        border-bottom: 2.5px solid #b35a00;
        padding: 6px;
        align-items: start;
        min-height: 82px;
        background: linear-gradient(135deg, #fff8ee 0%, #fff0d6 60%, #eaf4ff 100%);
      }
      .bank-lines { display: flex; flex-direction: column; gap: 3px; }
      .bank-lines strong { font-size: 9px; text-transform: uppercase; color: #b35a00; font-weight: 900; letter-spacing: 0.06em; }
      .account-number { font-size: 16px; font-weight: 900; letter-spacing: 0.03em; color: #0c3060; }
      .qr-panel { display: flex; flex-direction: column; align-items: center; gap: 4px; justify-content: center; }
      .qr-panel img { width: ${input.paperSize === 'A5' ? 78 : 86}px; height: ${input.paperSize === 'A5' ? 78 : 86}px; object-fit: contain; border: 1.5px solid var(--line); padding: 2px; background: #fff; }
      .tracking-code { font-size: 8px; text-align: center; word-break: break-word; color: var(--ink-muted); }
      .assignment-split { display: grid; grid-template-columns: 1fr 0.92fr; gap: 4px; padding: 5px; }
      .mechanic-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 0 5px 5px; }
      .stack { display: flex; flex-direction: column; gap: 5px; }
      .bottom-stack { display: flex; flex-direction: column; gap: 4px; }
      .slips { display: flex; flex-direction: column; padding: 5px; gap: 0; }
      .slip-row { display: grid; grid-template-columns: 1fr 36px; border: 1px solid var(--line); border-top: 0; min-height: 16px; }
      .slip-row:first-child { border-top: 1px solid var(--line); }
      .slip-row:nth-child(even) { background: #f4f9ff; }
      .slip-row span { padding: 2px 4px; display: flex; align-items: center; justify-content: space-between; }
      .totals-row td, .totals-row th { font-weight: 900; background: linear-gradient(90deg, #e4f9f3, #d9eeff); color: #0c3060; border-color: #2468a0; }
      .notes-box {
        border: 2px solid #b35a00;
        border-radius: 2px;
        padding: 5px;
        min-height: 28px;
        background: linear-gradient(180deg, #fff8ee 0%, #fff 100%);
      }
      .notes-box h3 { margin: 0 0 3px 0; font-size: 9px; text-transform: uppercase; color: #b35a00; font-weight: 900; letter-spacing: 0.06em; }
      .card-table th, .card-table td { padding: 1.3px 2px; font-size: 8.2px; }
      @media print {
        body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
    </style>
  </head>
  <body>
    <div class="${rootClass}">
      <div class="header-grid">
        <div class="brand-box">
          <div class="brand-name">${escapeHtml(input.shop.code)}</div>
          <div class="brand-sub">Service Daily Sheet</div>
          <div class="sheet-meta"><span>${escapeHtml(input.shop.code)}</span><span>${escapeHtml(input.sheetNo)}</span></div>
        </div>
        <div class="title-box">
          <h1>${escapeHtml(printableShopName)}</h1>
          <div class="sub">Manager Daily Workshop Sheet</div>
          <div class="sheet-meta"><span>${dateLabel}</span><span>${monthLabel}</span></div>
        </div>
        <div class="date-box">
          <div class="date-label">Date</div>
          <div class="date-value">${escapeHtml(dateLabel)}</div>
          <div class="tracking-code">${escapeHtml(input.sheetNo)}</div>
        </div>
      </div>

      <div class="top-grid">
        <div class="panel">
          <div class="panel-title">Lift + Mechanic</div>
          <div class="assignment-split">
            <table class="tight">
              <tbody>${assignmentRows}</tbody>
            </table>
            <table class="tight">
              <tbody>${supportingRoleRows}</tbody>
            </table>
          </div>
          <div class="mechanic-grid">${mechanicGroups}</div>
        </div>

        <div class="panel">
          <div class="panel-title">Expense</div>
          <table class="tight plain-table">
            <thead><tr><th class="center narrow">Sr</th><th>Expense</th><th class="right">Amount</th></tr></thead>
            <tbody>
              ${expenseRows}
              <tr class="totals-row"><th colspan="2">Total</th><td class="right">${formatMoney(expenseTotal)}</td></tr>
            </tbody>
          </table>
        </div>

        <div class="stack">
          <div class="panel">
            <div class="bank-box">
              <div class="bank-lines">
                <strong>${textOrNull(input.payload.bankDetails.bankName || 'Bank')}</strong>
                <div>A/C Name: ${textOrNull(input.payload.bankDetails.accountName)}</div>
                <div class="account-number">${textOrNull(input.payload.bankDetails.accountNumber)}</div>
              </div>
              ${qrBlock}
            </div>
            <table class="tight plain-table card-table">
              <thead><tr><th>Card #</th><th class="right">Amount</th><th>Card #</th><th class="right">Amount</th></tr></thead>
              <tbody>
                ${cardRows}
                <tr class="totals-row"><th>Total</th><td class="right">${formatMoney(leftCardTotal)}</td><th>Total</th><td class="right">${formatMoney(rightCardTotal)}</td></tr>
                <tr class="totals-row"><th colspan="3">G.Total</th><td class="right">${formatMoney(cardGrandTotal)}</td></tr>
              </tbody>
            </table>
          </div>

          <div class="panel">
            <div class="panel-title">Financial Summary</div>
            <table class="tight"><tbody>${summaryRows}</tbody></table>
          </div>
        </div>
      </div>

      <div class="mid-grid">
        <div class="stack">
          <div class="panel">
            <div class="panel-title">Advance</div>
            <table class="tight plain-table">
              <thead><tr><th class="center narrow">Sr</th><th>Name / Code</th><th class="right">Amount</th></tr></thead>
              <tbody>
                ${advanceRows}
                <tr class="totals-row"><th colspan="2">Total</th><td class="right">${formatMoney(advanceTotal)}</td></tr>
              </tbody>
            </table>
          </div>

          <div class="panel">
            <div class="panel-title">Attendance / Job Cards</div>
            <table class="tight"><tbody>${attendanceRows}</tbody></table>
          </div>
        </div>

        <div class="stack">
          <div class="panel">
            <div class="panel-title">Revenue / Operations</div>
            <table class="tight"><tbody>${operationRows}</tbody></table>
          </div>

          <div class="panel">
            <div class="panel-title">Expense / Cash Flow</div>
            <table class="tight"><tbody>${cashFlowRows}</tbody></table>
          </div>
        </div>
      </div>

      <div class="bottom-grid">
        <div class="bottom-stack">${leftBottomContent}</div>

        <div class="panel">
          <div class="panel-title">C.T Summary</div>
          <table class="tight"><tbody>${ctRows}</tbody></table>
        </div>
      </div>
    </div>
    <script>setTimeout(function () { window.print(); }, 180);</script>
  </body>
</html>`;
}
