import { randomUUID } from 'node:crypto';
import { FinancialDirection, FinancialSource, Prisma, PrismaClient } from '@prisma/client';
import { nextCodeFromLatest } from './codes.js';
import { HttpError } from './errors.js';

interface FinancialEntryInput {
  shopId: string;
  accountHeadCode: string;
  source: FinancialSource;
  sourceRefId?: string;
  description: string;
  direction: FinancialDirection;
  amount: number;
  transactionDate?: Date;
  postingGroupId?: string;
  createdById?: string;
}

interface FinancialEntryForAccountHeadInput {
  shopId: string;
  accountHeadId: string;
  source: FinancialSource;
  sourceRefId?: string;
  description: string;
  direction: FinancialDirection;
  amount: number;
  transactionDate?: Date;
  postingGroupId?: string;
  createdById?: string;
}

type FinancialPostingLineInput =
  | ({
      shopId: string;
      accountHeadCode: string;
      accountHeadId?: never;
      source: FinancialSource;
      sourceRefId?: string;
      description: string;
      direction: FinancialDirection;
      amount: number;
      transactionDate?: Date;
      createdById?: string;
    })
  | ({
      shopId: string;
      accountHeadCode?: never;
      accountHeadId: string;
      source: FinancialSource;
      sourceRefId?: string;
      description: string;
      direction: FinancialDirection;
      amount: number;
      transactionDate?: Date;
      createdById?: string;
    });

function hasResolvedAccountHeadId(
  line: FinancialPostingLineInput
): line is Extract<FinancialPostingLineInput, { accountHeadId: string }> {
  return typeof (line as { accountHeadId?: unknown }).accountHeadId === 'string';
}

type DB = PrismaClient | Prisma.TransactionClient;
type AccountHeadType = 'INCOME' | 'EXPENSE' | 'ASSET' | 'LIABILITY' | 'EQUITY';

interface IndustryAccountHeadTemplateRow {
  code: string;
  name: string;
  type: AccountHeadType;
  parentCode?: string;
  isSystem: boolean;
}

type MoneyLike = Prisma.Decimal | number | string | { toString(): string } | null | undefined;

interface SaleRevenuePostingItem {
  partId?: string | null;
  lineTotal: MoneyLike;
  discount?: MoneyLike;
}

interface CategoryPostingItem {
  amount: MoneyLike;
  categoryName?: string | null;
  partCode?: string | null;
  partName?: string | null;
}

interface PostingSplitEntry {
  accountHeadCode: string;
  amount: number;
}

export interface SystemAccountMappingRow {
  key: string;
  lane: string;
  workflow: string;
  postingSide: string;
  accountHeadCodes: string[];
  description: string;
}

const MAX_CODE_RETRIES = 12;

export const AUTOMOTIVE_CHART_OF_ACCOUNTS_TEMPLATE: readonly IndustryAccountHeadTemplateRow[] = [
  { code: 'AST', name: 'Assets', type: 'ASSET', isSystem: true },
  { code: 'AST_CUR', name: 'Current Assets', type: 'ASSET', parentCode: 'AST', isSystem: true },
  { code: 'AST_TRE', name: 'Treasury & Collections', type: 'ASSET', parentCode: 'AST_CUR', isSystem: true },
  { code: 'AST_REC', name: 'Trade Receivables', type: 'ASSET', parentCode: 'AST_CUR', isSystem: true },
  { code: 'AST_INV', name: 'Inventory Assets', type: 'ASSET', parentCode: 'AST_CUR', isSystem: true },
  { code: 'CASH', name: 'Cash Drawer & Hand Cash', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'CARD', name: 'Card Collections', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'ONLINE_TRANSFER', name: 'Online Transfer Collections', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'CASH_ADMIN', name: 'Cash Admin / Bank Deposit', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'MMM', name: 'MMM Bank / Closing Responsibility', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'MHM', name: 'MHM Bank / Closing Responsibility', type: 'ASSET', parentCode: 'AST_TRE', isSystem: true },
  { code: 'RECEIVABLE', name: 'Customer Trade Receivable', type: 'ASSET', parentCode: 'AST_REC', isSystem: true },
  { code: 'PARTS_STOCK', name: 'Spare Parts Inventory', type: 'ASSET', parentCode: 'AST_INV', isSystem: true },
  { code: 'TYRES_STOCK', name: 'Tyres Inventory', type: 'ASSET', parentCode: 'AST_INV', isSystem: true },
  { code: 'TUBES_STOCK', name: 'Tubes Inventory', type: 'ASSET', parentCode: 'AST_INV', isSystem: true },
  { code: 'OIL_STOCK', name: 'Lubricants & Oil Inventory', type: 'ASSET', parentCode: 'AST_INV', isSystem: true },

  { code: 'LIA', name: 'Liabilities', type: 'LIABILITY', isSystem: true },
  { code: 'LIA_CUR', name: 'Current Liabilities', type: 'LIABILITY', parentCode: 'LIA', isSystem: true },
  { code: 'LIA_PAY', name: 'Trade Payables', type: 'LIABILITY', parentCode: 'LIA_CUR', isSystem: true },
  { code: 'LIA_CADV', name: 'Customer Advances & Deposits', type: 'LIABILITY', parentCode: 'LIA_CUR', isSystem: true },
  { code: 'LIA_STAFF', name: 'Staff Payables', type: 'LIABILITY', parentCode: 'LIA_CUR', isSystem: true },
  { code: 'PAYABLE', name: 'Supplier Trade Payable', type: 'LIABILITY', parentCode: 'LIA_PAY', isSystem: true },
  { code: 'CUSTOMER_ADVANCE', name: 'Customer Advance Liability', type: 'LIABILITY', parentCode: 'LIA_CADV', isSystem: true },
  { code: 'PAYROLL_PAYABLE', name: 'Payroll Payable', type: 'LIABILITY', parentCode: 'LIA_STAFF', isSystem: true },

  { code: 'EQT', name: 'Equity', type: 'EQUITY', isSystem: true },
  { code: 'EQT_OWN', name: 'Owner Equity & Adjustments', type: 'EQUITY', parentCode: 'EQT', isSystem: true },
  { code: 'EQT_ADJ', name: 'Treasury & Period Adjustments', type: 'EQUITY', parentCode: 'EQT_OWN', isSystem: true },
  { code: 'TREASURY_ADJUSTMENT', name: 'Treasury Adjustment / External Receipt', type: 'EQUITY', parentCode: 'EQT_ADJ', isSystem: true },

  { code: 'INC', name: 'Income', type: 'INCOME', isSystem: true },
  { code: 'INC_OPS', name: 'Operating Revenue', type: 'INCOME', parentCode: 'INC', isSystem: true },
  { code: 'INC_SALES', name: 'Parts & Workshop Billing', type: 'INCOME', parentCode: 'INC_OPS', isSystem: true },
  { code: 'INC_OTHER', name: 'Other Operating Income', type: 'INCOME', parentCode: 'INC_OPS', isSystem: true },
  { code: 'SALES', name: 'Parts Sales Revenue', type: 'INCOME', parentCode: 'INC_SALES', isSystem: true },
  { code: 'WORKSHOP_LABOUR', name: 'Workshop Labour Revenue', type: 'INCOME', parentCode: 'INC_SALES', isSystem: true },
  { code: 'WARRANTY_RECOVERY', name: 'Warranty Recovery Income', type: 'INCOME', parentCode: 'INC_OTHER', isSystem: true },
  { code: 'OTHER_INCOME', name: 'Other Miscellaneous Income', type: 'INCOME', parentCode: 'INC_OTHER', isSystem: true },

  { code: 'EXP', name: 'Expenses', type: 'EXPENSE', isSystem: true },
  { code: 'EXP_DIRECT', name: 'Direct Costs', type: 'EXPENSE', parentCode: 'EXP', isSystem: true },
  { code: 'EXP_PUR', name: 'Parts Procurement', type: 'EXPENSE', parentCode: 'EXP_DIRECT', isSystem: true },
  { code: 'EXP_CONS', name: 'Workshop Consumables', type: 'EXPENSE', parentCode: 'EXP_DIRECT', isSystem: true },
  { code: 'EXP_OPEX', name: 'Operating Expenses', type: 'EXPENSE', parentCode: 'EXP', isSystem: true },
  { code: 'EXP_ADMIN', name: 'Admin & Running Costs', type: 'EXPENSE', parentCode: 'EXP_OPEX', isSystem: true },
  { code: 'EXP_PAY', name: 'Payroll & Staff Cost', type: 'EXPENSE', parentCode: 'EXP_OPEX', isSystem: true },
  { code: 'PURCHASE', name: 'Parts Procurement Expense', type: 'EXPENSE', parentCode: 'EXP_PUR', isSystem: true },
  { code: 'EXPENSE', name: 'Operating Expense', type: 'EXPENSE', parentCode: 'EXP_ADMIN', isSystem: true },
  { code: 'WORKSHOP_CONSUMABLES', name: 'Workshop Consumables Expense', type: 'EXPENSE', parentCode: 'EXP_CONS', isSystem: true },
  { code: 'FREIGHT_LOADING', name: 'Freight & Loading Expense', type: 'EXPENSE', parentCode: 'EXP_ADMIN', isSystem: true },
  { code: 'RENT_UTILITIES', name: 'Rent, Electricity & Utilities', type: 'EXPENSE', parentCode: 'EXP_ADMIN', isSystem: true },
  { code: 'MARKETING_PROMOTION', name: 'Marketing & Promotion Expense', type: 'EXPENSE', parentCode: 'EXP_ADMIN', isSystem: true },
  { code: 'PAYROLL', name: 'Payroll Expense', type: 'EXPENSE', parentCode: 'EXP_PAY', isSystem: true }
] as const;

const INDUSTRY_TEMPLATE_BY_CODE = new Map(
  AUTOMOTIVE_CHART_OF_ACCOUNTS_TEMPLATE.map((row) => [row.code, row])
);
const RESERVED_SYSTEM_POSTING_CODES = [
  'SALES',
  'WORKSHOP_LABOUR',
  'PURCHASE',
  'EXPENSE',
  'PAYROLL',
  'PAYROLL_PAYABLE',
  'RECEIVABLE',
  'PAYABLE',
  'CUSTOMER_ADVANCE',
  'CASH',
  'CARD',
  'ONLINE_TRANSFER',
  'MMM',
  'MHM',
  'CASH_ADMIN',
  'TREASURY_ADJUSTMENT'
] as const;

export const SYSTEM_ACCOUNT_HEADS: Record<string, { name: string; type: string }> = Object.fromEntries(
  RESERVED_SYSTEM_POSTING_CODES.map((code) => {
    const template = INDUSTRY_TEMPLATE_BY_CODE.get(code);
    if (!template) {
      throw new Error(`Missing chart template definition for system account code ${code}`);
    }
    return [code, { name: template.name, type: template.type }];
  })
);

export const SYSTEM_ACCOUNT_MAPPINGS: readonly SystemAccountMappingRow[] = [
  {
    key: 'sale-parts-revenue',
    lane: 'Sales',
    workflow: 'Confirmed sale parts billing',
    postingSide: 'Income credit',
    accountHeadCodes: ['SALES'],
    description: 'Parts billed through retail or service invoices credit Parts Sales Revenue.'
  },
  {
    key: 'sale-workshop-labour',
    lane: 'Workshop',
    workflow: 'Confirmed workshop labour billing',
    postingSide: 'Income credit',
    accountHeadCodes: ['WORKSHOP_LABOUR'],
    description: 'Workshop labour billed on service invoices credits Workshop Labour Revenue.'
  },
  {
    key: 'sale-receivable',
    lane: 'Sales',
    workflow: 'Confirmed credit billing',
    postingSide: 'Asset debit',
    accountHeadCodes: ['RECEIVABLE'],
    description: 'Customer due balances post to Customer Trade Receivable.'
  },
  {
    key: 'customer-payment',
    lane: 'Collections',
    workflow: 'Customer payment voucher',
    postingSide: 'Asset debit / receivable credit',
    accountHeadCodes: ['CASH', 'CARD', 'ONLINE_TRANSFER', 'RECEIVABLE'],
    description: 'Customer recovery posts into the selected collection head and clears receivable.'
  },
  {
    key: 'customer-advance',
    lane: 'Collections',
    workflow: 'Customer advance receipt',
    postingSide: 'Asset debit / liability credit',
    accountHeadCodes: ['CASH', 'CARD', 'ONLINE_TRANSFER', 'CUSTOMER_ADVANCE'],
    description: 'Advance cash stays in treasury while the shop ledger carries Customer Advance Liability.'
  },
  {
    key: 'purchase-payable',
    lane: 'Purchasing',
    workflow: 'Submitted purchase order',
    postingSide: 'Liability credit',
    accountHeadCodes: ['PAYABLE'],
    description: 'Supplier obligations are tracked in Supplier Trade Payable.'
  },
  {
    key: 'supplier-payment',
    lane: 'Purchasing',
    workflow: 'Supplier payment voucher',
    postingSide: 'Payable debit / treasury credit',
    accountHeadCodes: ['PAYABLE', 'MMM', 'MHM', 'CASH_ADMIN', 'CASH'],
    description: 'Supplier payments reduce payable and credit the selected treasury source.'
  },
  {
    key: 'purchase-receive-stock',
    lane: 'Inventory',
    workflow: 'Purchase delivery receive',
    postingSide: 'Asset debit',
    accountHeadCodes: ['PARTS_STOCK', 'TYRES_STOCK', 'TUBES_STOCK', 'OIL_STOCK'],
    description: 'Received stock capitalizes into the matching inventory asset family by category fingerprint.'
  },
  {
    key: 'purchase-expense-split',
    lane: 'Purchasing',
    workflow: 'Procurement cost split',
    postingSide: 'Expense debit',
    accountHeadCodes: ['PURCHASE', 'WORKSHOP_CONSUMABLES'],
    description: 'Procurement and consumable cost flows are split into parts procurement vs workshop consumables.'
  },
  {
    key: 'expense-desk',
    lane: 'Finance Desk',
    workflow: 'Expense voucher',
    postingSide: 'Expense debit / treasury credit',
    accountHeadCodes: ['EXPENSE', 'WORKSHOP_CONSUMABLES', 'FREIGHT_LOADING', 'RENT_UTILITIES', 'MARKETING_PROMOTION', 'CASH_ADMIN', 'CASH'],
    description: 'Expense vouchers debit the chosen expense head and credit the selected main treasury source.'
  },
  {
    key: 'treasury-adjustment',
    lane: 'Treasury',
    workflow: 'Treasury receive and balancing entries',
    postingSide: 'Asset debit / equity credit',
    accountHeadCodes: ['TREASURY_ADJUSTMENT', 'CASH', 'CARD', 'ONLINE_TRANSFER', 'CASH_ADMIN', 'MMM', 'MHM'],
    description: 'External treasury receives balance through Treasury Adjustment; transfers stay inside treasury heads.'
  },
  {
    key: 'stock-adjustment',
    lane: 'Inventory',
    workflow: 'Approved stock adjustment',
    postingSide: 'Asset and equity adjustment',
    accountHeadCodes: ['PARTS_STOCK', 'TYRES_STOCK', 'TUBES_STOCK', 'OIL_STOCK', 'TREASURY_ADJUSTMENT'],
    description: 'Approved stock corrections move inventory asset value against Treasury Adjustment.'
  },
  {
    key: 'payroll',
    lane: 'Payroll',
    workflow: 'Payroll generation and payout',
    postingSide: 'Expense debit / liability credit',
    accountHeadCodes: ['PAYROLL', 'PAYROLL_PAYABLE'],
    description: 'Payroll generation accumulates Payroll Expense and Payroll Payable for settlement.'
  },
  {
    key: 'warranty-recovery',
    lane: 'Warranty',
    workflow: 'Warranty recovery posting',
    postingSide: 'Income credit',
    accountHeadCodes: ['WARRANTY_RECOVERY'],
    description: 'Warranty recovery from principal or claim process posts to Warranty Recovery Income.'
  }
] as const;

function isTransactionNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('transactionNo');
  }

  if (typeof target === 'string') {
    return target.includes('transactionNo');
  }

  return false;
}

function toMoneyNumber(value: MoneyLike) {
  if (value === null || value === undefined) {
    return 0;
  }

  if (typeof value === 'object') {
    return Number(value.toString());
  }

  return Number(value);
}

function roundMoneyAmount(value: number) {
  return Number(value.toFixed(2));
}

function normalizePostingAmount(value: number, label: string) {
  if (!Number.isFinite(value)) {
    throw new HttpError(400, `${label} must be a valid number.`);
  }

  const rounded = roundMoneyAmount(value);
  if (rounded <= 0) {
    throw new HttpError(400, `${label} must be greater than zero.`);
  }

  return rounded;
}

export function createFinancialPostingGroupId() {
  return `JRN-${randomUUID()}`;
}

function buildWeightedPostingSplit(
  groups: Array<{ accountHeadCode: string; baseAmount: number }>,
  netAdjustmentAmount: number
): PostingSplitEntry[] {
  const activeGroups = groups
    .map((group) => ({
      accountHeadCode: group.accountHeadCode,
      baseAmount: roundMoneyAmount(group.baseAmount)
    }))
    .filter((group) => Math.abs(group.baseAmount) > 0.004);

  if (!activeGroups.length) {
    return [];
  }

  const totalBase = activeGroups.reduce((sum, group) => sum + group.baseAmount, 0);
  if (Math.abs(totalBase) <= 0.004) {
    return [];
  }

  const expectedTotal = roundMoneyAmount(totalBase + netAdjustmentAmount);
  const rawGroups = activeGroups.map((group) => ({
    accountHeadCode: group.accountHeadCode,
    rawAmount: group.baseAmount + (netAdjustmentAmount * group.baseAmount) / totalBase
  }));
  const roundedGroups = rawGroups.map((group) => ({
    accountHeadCode: group.accountHeadCode,
    amount: roundMoneyAmount(group.rawAmount)
  }));
  const roundedTotal = roundMoneyAmount(roundedGroups.reduce((sum, group) => sum + group.amount, 0));
  const drift = roundMoneyAmount(expectedTotal - roundedTotal);

  if (Math.abs(drift) > 0.004) {
    const targetIndex = rawGroups.reduce((bestIndex, group, index, collection) => {
      if (bestIndex === -1) {
        return index;
      }
      return Math.abs(group.rawAmount) > Math.abs(collection[bestIndex].rawAmount) ? index : bestIndex;
    }, -1);

    if (targetIndex >= 0) {
      roundedGroups[targetIndex] = {
        ...roundedGroups[targetIndex],
        amount: roundMoneyAmount(roundedGroups[targetIndex].amount + drift)
      };
    }
  }

  return roundedGroups.filter((group) => Math.abs(group.amount) > 0.004);
}

export function buildSalesRevenuePostingSplitFromBaseAmounts(input: {
  partsBaseAmount: MoneyLike;
  labourBaseAmount: MoneyLike;
  netAdjustmentAmount?: MoneyLike;
}) {
  return buildWeightedPostingSplit(
    [
      { accountHeadCode: 'SALES', baseAmount: toMoneyNumber(input.partsBaseAmount) },
      { accountHeadCode: 'WORKSHOP_LABOUR', baseAmount: toMoneyNumber(input.labourBaseAmount) }
    ],
    toMoneyNumber(input.netAdjustmentAmount)
  );
}

export function buildSaleRevenuePostingSplit(input: {
  items: SaleRevenuePostingItem[];
  discountTotal?: MoneyLike;
  taxTotal?: MoneyLike;
}) {
  const lineDiscountTotal = input.items.reduce((sum, item) => sum + toMoneyNumber(item.discount), 0);
  const invoiceLevelDiscount = Math.max(0, toMoneyNumber(input.discountTotal) - lineDiscountTotal);
  const partsBaseAmount = input.items.reduce(
    (sum, item) => sum + (item.partId ? toMoneyNumber(item.lineTotal) : 0),
    0
  );
  const labourBaseAmount = input.items.reduce(
    (sum, item) => sum + (!item.partId ? toMoneyNumber(item.lineTotal) : 0),
    0
  );

  return buildSalesRevenuePostingSplitFromBaseAmounts({
    partsBaseAmount,
    labourBaseAmount,
    netAdjustmentAmount: toMoneyNumber(input.taxTotal) - invoiceLevelDiscount
  });
}

function buildPostingSplitByResolver(
  items: CategoryPostingItem[],
  resolveAccountHeadCode: (item: CategoryPostingItem) => string
) {
  const groupedAmounts = new Map<string, number>();

  items.forEach((item) => {
    const amount = roundMoneyAmount(toMoneyNumber(item.amount));
    if (Math.abs(amount) <= 0.004) {
      return;
    }

    const accountHeadCode = resolveAccountHeadCode(item);
    groupedAmounts.set(accountHeadCode, roundMoneyAmount((groupedAmounts.get(accountHeadCode) ?? 0) + amount));
  });

  return Array.from(groupedAmounts.entries())
    .map(([accountHeadCode, amount]) => ({ accountHeadCode, amount }))
    .filter((entry) => Math.abs(entry.amount) > 0.004);
}

function buildInventoryFingerprint(item: Pick<CategoryPostingItem, 'categoryName' | 'partCode' | 'partName'>) {
  return `${item.categoryName ?? ''} ${item.partCode ?? ''} ${item.partName ?? ''}`.trim().toUpperCase();
}

export function resolveInventoryAssetAccountHeadCode(item: Pick<CategoryPostingItem, 'categoryName' | 'partCode' | 'partName'>) {
  const fingerprint = buildInventoryFingerprint(item);

  if (fingerprint.includes('TYRE') || fingerprint.includes('TIRE')) {
    return 'TYRES_STOCK';
  }

  if (fingerprint.includes('TUBE')) {
    return 'TUBES_STOCK';
  }

  if (
    fingerprint.includes('OIL') ||
    fingerprint.includes('LUBE') ||
    fingerprint.includes('LUBRICANT') ||
    fingerprint.includes('GREASE') ||
    fingerprint.includes('COOLANT')
  ) {
    return 'OIL_STOCK';
  }

  return 'PARTS_STOCK';
}

export function resolvePurchaseExpenseAccountHeadCode(item: Pick<CategoryPostingItem, 'categoryName' | 'partCode' | 'partName'>) {
  const fingerprint = buildInventoryFingerprint(item);

  if (
    fingerprint.includes('OIL') ||
    fingerprint.includes('LUBE') ||
    fingerprint.includes('LUBRICANT') ||
    fingerprint.includes('GREASE') ||
    fingerprint.includes('COOLANT') ||
    fingerprint.includes('CONSUMABLE') ||
    fingerprint.includes('CHEMICAL')
  ) {
    return 'WORKSHOP_CONSUMABLES';
  }

  return 'PURCHASE';
}

export function buildPurchaseExpensePostingSplit(items: CategoryPostingItem[]) {
  return buildPostingSplitByResolver(items, resolvePurchaseExpenseAccountHeadCode);
}

export function buildInventoryAssetPostingSplit(items: CategoryPostingItem[]) {
  return buildPostingSplitByResolver(items, resolveInventoryAssetAccountHeadCode);
}

async function ensureIndustryAccountHead(
  db: DB,
  shopId: string,
  code: string,
  cache: Map<string, Awaited<ReturnType<DB['accountHead']['upsert']>>>
) {
  if (cache.has(code)) {
    return cache.get(code)!;
  }

  const template = INDUSTRY_TEMPLATE_BY_CODE.get(code);
  if (!template) {
    throw new Error(`Unknown chart-of-accounts template code: ${code}`);
  }

  const parent = template.parentCode
    ? await ensureIndustryAccountHead(db, shopId, template.parentCode, cache)
    : null;

  const accountHead = await db.accountHead.upsert({
    where: {
      shopId_code: {
        shopId,
        code: template.code
      }
    },
    update: {
      name: template.name,
      type: template.type,
      isSystem: template.isSystem,
      parentAccountHeadId: parent?.id ?? null
    },
    create: {
      shopId,
      code: template.code,
      name: template.name,
      type: template.type,
      isSystem: template.isSystem,
      parentAccountHeadId: parent?.id ?? null
    }
  });

  cache.set(code, accountHead);
  return accountHead;
}

function suggestIndustryParentCodeForCustomHead(head: {
  code: string;
  name: string;
  type: string;
}): string | null {
  const fingerprint = `${head.code} ${head.name}`.toUpperCase();

  switch (head.type) {
    case 'EXPENSE':
      if (fingerprint.includes('SALARY') || fingerprint.includes('PAYROLL') || fingerprint.includes('WAGE')) {
        return 'EXP_PAY';
      }
      return 'EXP_ADMIN';
    case 'INCOME':
      if (fingerprint.includes('WARRANTY')) {
        return 'INC_OTHER';
      }
      return 'INC_OTHER';
    case 'ASSET':
      if (fingerprint.includes('RECEIVABLE')) {
        return 'AST_REC';
      }
      if (
        fingerprint.includes('PART') ||
        fingerprint.includes('TYRE') ||
        fingerprint.includes('TUBE') ||
        fingerprint.includes('OIL') ||
        fingerprint.includes('LUBE') ||
        fingerprint.includes('STOCK')
      ) {
        return 'AST_INV';
      }
      return 'AST_TRE';
    case 'LIABILITY':
      if (fingerprint.includes('ADVANCE') || fingerprint.includes('DEPOSIT')) {
        return 'LIA_CADV';
      }
      if (fingerprint.includes('PAYROLL') || fingerprint.includes('SALARY') || fingerprint.includes('WAGE')) {
        return 'LIA_STAFF';
      }
      return 'LIA_PAY';
    case 'EQUITY':
      return 'EQT_ADJ';
    default:
      return null;
  }
}

async function attachOrphanCustomHeads(db: DB, shopId: string, cache: Map<string, Awaited<ReturnType<DB['accountHead']['upsert']>>>) {
  const orphanHeads = await db.accountHead.findMany({
    where: {
      shopId,
      parentAccountHeadId: null,
      code: {
        notIn: [...INDUSTRY_TEMPLATE_BY_CODE.keys()]
      }
    },
    select: {
      id: true,
      code: true,
      name: true,
      type: true
    }
  });

  for (const head of orphanHeads) {
    const parentCode = suggestIndustryParentCodeForCustomHead(head);
    if (!parentCode) {
      continue;
    }

    const parent = await ensureIndustryAccountHead(db, shopId, parentCode, cache);
    await db.accountHead.update({
      where: { id: head.id },
      data: {
        parentAccountHeadId: parent.id
      }
    });
  }
}

export async function ensureIndustryChartOfAccounts(db: DB, shopId: string) {
  const cache = new Map<string, Awaited<ReturnType<DB['accountHead']['upsert']>>>();

  for (const row of AUTOMOTIVE_CHART_OF_ACCOUNTS_TEMPLATE) {
    await ensureIndustryAccountHead(db, shopId, row.code, cache);
  }

  await attachOrphanCustomHeads(db, shopId, cache);
  return Array.from(cache.values());
}

export async function ensureSystemAccountHead(db: DB, shopId: string, code: string) {
  const normalizedCode = String(code || '').trim().toUpperCase();
  if (!normalizedCode) {
    return null;
  }

  if (INDUSTRY_TEMPLATE_BY_CODE.has(normalizedCode)) {
    const cache = new Map<string, Awaited<ReturnType<DB['accountHead']['upsert']>>>();
    return ensureIndustryAccountHead(db, shopId, normalizedCode, cache);
  }

  const existing = await db.accountHead.findFirst({
    where: {
      shopId,
      code: normalizedCode
    }
  });

  if (existing) {
    return existing;
  }

  const definition = SYSTEM_ACCOUNT_HEADS[normalizedCode];
  if (!definition) {
    return null;
  }

  return db.accountHead.upsert({
    where: {
      shopId_code: {
        shopId,
        code: normalizedCode
      }
    },
    update: {},
    create: {
      shopId,
      code: normalizedCode,
      name: definition.name,
      type: definition.type,
      isSystem: true
    }
  });
}

export async function createFinancialEntry(db: DB, input: FinancialEntryInput) {
  const amount = normalizePostingAmount(Number(input.amount ?? 0), 'Financial posting amount');
  const accountHead = await ensureSystemAccountHead(db, input.shopId, input.accountHeadCode);

  if (!accountHead) {
    return null;
  }

  const latest = await db.financialTransaction.findFirst({
    where: { transactionNo: { startsWith: 'TRX-' } },
    select: { transactionNo: true },
    orderBy: { transactionNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
    const transactionNo = nextCodeFromLatest('TRX', latest?.transactionNo, attempt);

    try {
      return await db.financialTransaction.create({
        data: {
          shopId: input.shopId,
          transactionNo,
          transactionDate: input.transactionDate ?? new Date(),
          accountHeadId: accountHead.id,
          postingGroupId: input.postingGroupId ?? null,
          source: input.source,
          sourceRefId: input.sourceRefId,
          description: input.description,
          direction: input.direction,
          amount,
          createdById: input.createdById
        }
      });
    } catch (error) {
      if (isTransactionNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new Error('Failed to generate unique transaction number');
}

export async function createFinancialEntryForAccountHead(db: DB, input: FinancialEntryForAccountHeadInput) {
  const amount = normalizePostingAmount(Number(input.amount ?? 0), 'Financial posting amount');
  const latest = await db.financialTransaction.findFirst({
    where: { transactionNo: { startsWith: 'TRX-' } },
    select: { transactionNo: true },
    orderBy: { transactionNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
    const transactionNo = nextCodeFromLatest('TRX', latest?.transactionNo, attempt);

    try {
      return await db.financialTransaction.create({
        data: {
          shopId: input.shopId,
          transactionNo,
          transactionDate: input.transactionDate ?? new Date(),
          accountHeadId: input.accountHeadId,
          postingGroupId: input.postingGroupId ?? null,
          source: input.source,
          sourceRefId: input.sourceRefId,
          description: input.description,
          direction: input.direction,
          amount,
          createdById: input.createdById
        }
      });
    } catch (error) {
      if (isTransactionNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new Error('Failed to generate unique transaction number');
}

export async function assertFinancialPostingGroupBalanced(
  db: DB,
  postingGroupId: string,
  label = 'Financial posting'
) {
  const rows = await db.financialTransaction.findMany({
    where: { postingGroupId },
    select: {
      id: true,
      direction: true,
      amount: true
    }
  });

  if (rows.length < 2) {
    throw new HttpError(500, `${label} must contain at least one debit and one credit line.`);
  }

  const debitTotal = roundMoneyAmount(
    rows
      .filter((row) => row.direction === FinancialDirection.DEBIT)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)
  );
  const creditTotal = roundMoneyAmount(
    rows
      .filter((row) => row.direction === FinancialDirection.CREDIT)
      .reduce((sum, row) => sum + Number(row.amount ?? 0), 0)
  );

  if (Math.abs(debitTotal - creditTotal) > 0.004) {
    throw new HttpError(
      500,
      `${label} is unbalanced. Debit ${debitTotal.toFixed(2)} does not match credit ${creditTotal.toFixed(2)}.`
    );
  }

  return {
    postingGroupId,
    lineCount: rows.length,
    debitTotal,
    creditTotal
  };
}

export async function createBalancedFinancialEntries(
  db: DB,
  lines: FinancialPostingLineInput[],
  options?: {
    postingGroupId?: string;
    label?: string;
  }
) {
  if (lines.length < 2) {
    throw new HttpError(400, 'Balanced financial posting requires at least two lines.');
  }

  const normalizedLines = lines.map((line, index) => ({
    ...line,
    amount: normalizePostingAmount(Number(line.amount ?? 0), `Financial posting line ${index + 1} amount`)
  }));

  const hasDebit = normalizedLines.some((line) => line.direction === FinancialDirection.DEBIT);
  const hasCredit = normalizedLines.some((line) => line.direction === FinancialDirection.CREDIT);
  if (!hasDebit || !hasCredit) {
    throw new HttpError(400, 'Balanced financial posting must include both debit and credit lines.');
  }

  const debitTotal = roundMoneyAmount(
    normalizedLines
      .filter((line) => line.direction === FinancialDirection.DEBIT)
      .reduce((sum, line) => sum + line.amount, 0)
  );
  const creditTotal = roundMoneyAmount(
    normalizedLines
      .filter((line) => line.direction === FinancialDirection.CREDIT)
      .reduce((sum, line) => sum + line.amount, 0)
  );

  if (Math.abs(debitTotal - creditTotal) > 0.004) {
    throw new HttpError(
      400,
      `Balanced financial posting rejected. Debit ${debitTotal.toFixed(2)} must match credit ${creditTotal.toFixed(2)}.`
    );
  }

  const postingGroupId = options?.postingGroupId ?? createFinancialPostingGroupId();
  const created = [];

  for (const line of normalizedLines) {
    if (hasResolvedAccountHeadId(line)) {
      created.push(
        await createFinancialEntryForAccountHead(db, {
          ...line,
          postingGroupId
        })
      );
      continue;
    }

    created.push(
      await createFinancialEntry(db, {
        ...line,
        accountHeadCode: line.accountHeadCode,
        postingGroupId
      })
    );
  }

  await assertFinancialPostingGroupBalanced(db, postingGroupId, options?.label);

  return {
    postingGroupId,
    entries: created
  };
}
