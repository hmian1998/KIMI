import { Alert, Button, Card, Col, DatePicker, Empty, Row, Select, Typography, message } from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { ReportRoleKey } from '../../../api/src/modules/reports/access.ts';
import { canAccessReportByRole } from '../../../api/src/modules/reports/access.ts';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { openPrintHtmlDocument } from '../utils/print';
import { sortByText, sortOptionsByLabel } from '../utils/sort';
import {
  CUSTOM_REPORT_EXPORT_OPTIONS,
  type CustomReportDelivery,
  type CustomReportDefinition,
  getCustomReportBaseLabel
} from '../utils/custom-report-generator';
import {
  getCustomComputedColumnDefinition,
  getCustomComputedColumnLabel as getSharedCustomComputedColumnLabel,
  getCustomReportHighlightTone,
  isCustomComputedColumnKey as isSharedComputedColumnKey,
  materializeComputedReportColumns as materializeSharedComputedReportColumns
} from '../../../api/src/modules/reports/custom-report-shared.ts';
import type { ReportsAiRoleTemplate } from './reports/reportsAiConfig';
import './ReportsPage.css';

const LazyReportsClassicContent = lazy(() => import('./reports/ReportsClassicContent'));
const LazyReportsVisualContent = lazy(() => import('./reports/ReportsVisualContent'));
const LazyReportsDetailedDataCard = lazy(() => import('./reports/ReportsDetailedDataCard'));
const LazyCustomReportSectionsCard = lazy(() => import('./reports/CustomReportSectionsCard'));
const LazyReportsCustomStripSection = lazy(() => import('./reports/ReportsCustomStripSection'));
const LazyReportsAiWorkspaceSection = lazy(() => import('./reports/ReportsAiWorkspaceSection'));
const LazyReportsWorkspaceSetupSection = lazy(() => import('./reports/ReportsWorkspaceSetupSection'));

const reportOptions: Array<{ value: ReportRoleKey; label: string }> = sortOptionsByLabel([
  { value: 'sales', label: 'Sales Report' },
  { value: 'customer-sales-history', label: 'Customer Sales History' },
  { value: 'today-in-out', label: "Today's In / Out (Per Shop)" },
  { value: 'incoming-items', label: 'Incoming Items' },
  { value: 'outgoing-items', label: 'Outgoing Items' },
  { value: 'sale-invoices', label: 'Sale Invoices' },
  { value: 'parts-labour-sales', label: 'Part / Labour Sales Analysis' },
  { value: 'stock-edit-report', label: 'Stock Edit Report' },
  { value: 'purchase-invoices', label: 'Purchase Invoices' },
  { value: 'store-warranties', label: 'Store Warranties' },
  { value: 'sales-profit', label: 'Sales Profit' },
  { value: 'cash-ledger', label: 'Cash Ledger' },
  { value: 'sales-ledger', label: 'Sales Ledger' },
  { value: 'ledger-summary', label: 'Ledger Summary' },
  { value: 'ledger-summary-last-payment', label: 'Ledger Summary with Last Payment' },
  { value: 'tyres-customer-wise', label: 'Tyres Report (Customer-wise)' },
  { value: 'tyres-invoice-wise', label: 'Tyres Report (Invoice-wise)' },
  { value: 'tyres-graphics', label: 'Tyres Report (Graphics)' },
  { value: 'sale-trend', label: 'Sale Trend' },
  { value: 'salesman-sale', label: 'Salesman Sale' },
  { value: 'cost-of-goods-sold', label: 'Cost of Goods Sold' },
  { value: 'bike-wash-report', label: 'Bike Wash' },
  { value: 'service-cash-profit-expense', label: 'Cash In Hand / Daily Profit Report / Expense' },
  { value: 'commission-report', label: 'Commission Report' },
  { value: 'credit-outstanding-dues', label: 'Credit / Outstanding Dues Report' },
  { value: 'daily-labour-amount', label: 'Daily Labour Amount Total' },
  { value: 'labour-over-500', label: 'Labours >= 500' },
  { value: 'daily-invoices-sales', label: 'Daily Number of Invoices / Daily Sales Report' },
  { value: 'discount-report', label: 'Discount' },
  { value: 'electrician-labour', label: 'Electrician Labour' },
  { value: 'liftwise-percentage', label: 'Lift-wise Percentage %' },
  { value: 'liftwise-report-details', label: 'Lift-wise Report Details' },
  { value: 'liftwise-totals', label: 'Lift-wise Totals Report' },
  { value: 'machining-amount', label: 'Machining Amount' },
  { value: 'customers-data-bank', label: 'Number of Customers / Customers Data Bank' },
  { value: 'service-parts-sale-report', label: 'Parts Sale Report' },
  { value: 'service-parts-sale-liftwise', label: 'Parts Sale (Lift-wise)' },
  { value: 'seat-poshish', label: 'Seat Poshish' },
  { value: 'wheel-balancing-report', label: 'Wheel Balancing Report' },
  { value: 'returns-report', label: 'Returns Report' },
  { value: 'time-consumed', label: 'Time Consumed' },
  { value: 'liftwise-targets', label: 'Lift-wise Targets' },
  { value: 'multiple-visits', label: 'Multiple Visits' },
  { value: 'wheel-balancing-new', label: 'Wheel Balancing New' },
  { value: 'service-parts-sale', label: 'Parts Sale' },
  { value: 'incentive-calculation', label: 'Incentive Calculation' },
  { value: 'average-bikes', label: 'Average Bikes' },
  { value: 'computer-fee', label: 'Computer Fee' },
  { value: 'old-new-customers', label: 'Old / New Customers' },
  { value: 'leftout-customers', label: 'Leftout Customers' },
  { value: 'inventory-stock', label: 'Inventory Stock Report' },
  { value: 'inventory-movement', label: 'Inventory Movement Report' },
  { value: 'service-bookings', label: 'Service Booking Report' },
  { value: 'service-jobs-status', label: 'Service Job Status Report' },
  { value: 'supplier-purchases', label: 'Supplier Purchase Report' },
  { value: 'inter-shop-transfers', label: 'Inter Shop Transfer Report' },
  { value: 'warranty', label: 'Warranty Report' },
  { value: 'employee', label: 'Employee Report' },
  { value: 'payroll', label: 'Payroll Report' },
  { value: 'financial-summary', label: 'Financial Summary Report' },
  { value: 'shop-operations', label: 'Shop Wise Operational Report' }
]);

type ReportKey = ReportRoleKey;
const ALL_SHOPS_REPORT_KEYS = new Set<ReportKey>([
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

const PAGED_REPORT_KEYS = new Set<ReportKey>([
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
  'bike-wash-report',
  'service-cash-profit-expense',
  'commission-report',
  'daily-labour-amount',
  'labour-over-500',
  'electrician-labour',
  'liftwise-percentage',
  'liftwise-totals',
  'machining-amount',
  'service-parts-sale-liftwise',
  'seat-poshish',
  'wheel-balancing-report',
  'time-consumed',
  'liftwise-targets',
  'multiple-visits',
  'wheel-balancing-new',
  'service-parts-sale',
  'incentive-calculation',
  'average-bikes',
  'computer-fee',
  'old-new-customers',
  'leftout-customers',
  'service-bookings',
  'service-jobs-status',
  'sale-trend',
  'salesman-sale',
  'credit-outstanding-dues',
  'discount-report',
  'customer-sales-history',
  'today-in-out',
  'incoming-items',
  'outgoing-items',
  'stock-edit-report',
  'daily-invoices-sales',
  'liftwise-report-details',
  'customers-data-bank',
  'parts-labour-sales',
  'service-parts-sale-report',
  'returns-report',
  'employee',
  'warranty',
  'payroll',
  'inter-shop-transfers'
]);
const DEFAULT_PAGED_REPORT_SIZE = 100;
const REPORTS_AI_WORKSPACE_STORAGE_KEY = 'bmp-reports-ai-workspace-visible';
const REPORTS_CUSTOM_STRIP_STORAGE_KEY = 'bmp-reports-custom-strip-visible';

interface ReportsAiConfigState {
  reportPresets: readonly string[];
  operationsPresets: readonly string[];
  roleTemplates: ReportsAiRoleTemplate[];
}

const DEFAULT_REPORTS_AI_ROLE_TEMPLATE: ReportsAiRoleTemplate = {
  key: 'owner',
  label: 'Owner / GM',
  reportInstruction:
    'Write for the owner or general manager. Prioritize profit, risk, cash movement, unusual figures, accountability, and the most important decisions to take next.',
  operationsInstruction:
    'Write for the owner or general manager. Prioritize overall business health, shop-to-shop pressure, cash and stock exposure, serious operational bottlenecks, and immediate executive actions.'
};

const MULTI_SCOPE_UNSAFE_FILTERS: Partial<Record<ReportKey, FilterKey[]>> = {
  sales: ['customerId', 'categoryId', 'partId'],
  'sales-profit': ['customerId', 'categoryId', 'partId'],
  'sales-ledger': ['customerId', 'categoryId', 'partId'],
  'cost-of-goods-sold': ['customerId', 'categoryId', 'partId'],
  'inventory-movement': ['categoryId', 'partId'],
  'supplier-purchases': ['supplierId'],
  warranty: ['customerId', 'partId'],
  employee: ['employeeId'],
  payroll: ['employeeId'],
  'cash-ledger': ['accountHeadId'],
  'ledger-summary': ['accountHeadId'],
  'ledger-summary-last-payment': ['accountHeadId'],
  'salesman-sale': ['employeeId']
};

const DEFAULT_KEY_PRIORITY = [
  'requestNo',
  'orderNo',
  'invoiceNo',
  'jobNo',
  'subCategory',
  'bookingNo',
  'status',
  'customer',
  'supplier',
  'employee',
  'serviceType',
  'assignedTo',
  'platform',
  'fromShop',
  'toShop',
  'part',
  'accountHead',
  'customerName',
  'vehicleRegistrationNo',
  'vehicleType',
  'vehicleMake',
  'vehicleModel',
  'saleDate',
  'orderDate',
  'preferredDate',
  'transactionDate',
  'payrollMonth',
  'amount',
  'totalAmount',
  'subTotal',
  'discountTotal',
  'taxTotal',
  'netTotal',
  'paidTotal',
  'dueTotal',
  'quantity',
  'lineTotal',
  'txnType',
  'source',
  'notes'
] as const;

const REPORT_KEY_PRIORITY: Record<string, readonly string[]> = {
  sales: ['shop', 'invoiceNo', 'saleDate', 'status', 'customer', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'customer-sales-history': ['invoiceNo', 'saleDate', 'status', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal'],
  'today-in-out': ['partCode', 'partName', 'model', 'openingQty', 'inQty', 'outQty', 'closingQty', 'physicalQty', 'difference', 'shelf'],
  'incoming-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'outgoing-items': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'sale-invoices': ['invoiceNo', 'saleDate', 'status', 'subCategory', 'customer', 'items', 'subTotal', 'discountTotal', 'taxTotal', 'netTotal', 'paidTotal', 'dueTotal', 'createdBy'],
  'parts-labour-sales': ['itemType', 'item', 'platform', 'shop', 'invoices', 'quantity', 'averageUnitPrice', 'totalAmount'],
  'stock-edit-report': ['transactionDate', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'createdBy', 'notes'],
  'purchase-invoices': ['orderNo', 'orderDate', 'status', 'supplier', 'ahlOrderNo', 'totalAmount', 'prepaymentAmount', 'paymentStatus', 'orderedQty', 'receivedQty', 'pendingQty', 'deliveries', 'lastDo'],
  'store-warranties': ['customer', 'part', 'invoiceNo', 'jobNo', 'warrantyProvider', 'startDate', 'endDate', 'status', 'claims'],
  'sales-profit': ['shop', 'invoiceNo', 'saleDate', 'customer', 'items', 'revenue', 'costOfGoodsSold', 'grossProfit', 'marginPct'],
  'cash-ledger': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'description', 'debit', 'credit', 'balance', 'createdBy'],
  'sales-ledger': ['shop', 'invoiceNo', 'saleDate', 'customer', 'items', 'netTotal', 'paidTotal', 'dueTotal', 'runningDue', 'createdBy'],
  'ledger-summary': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance'],
  'ledger-summary-last-payment': ['shop', 'accountHead', 'type', 'entries', 'debitTotal', 'creditTotal', 'netBalance', 'lastPaymentDate', 'lastPaymentAmount'],
  'tyres-customer-wise': ['customer', 'invoices', 'qty', 'amount'],
  'tyres-invoice-wise': ['invoiceNo', 'saleDate', 'customer', 'items', 'qty', 'amount'],
  'tyres-graphics': ['part', 'qty', 'amount', 'invoices'],
  'sale-trend': ['shop', 'period', 'invoices', 'netTotal', 'paidTotal', 'dueTotal'],
  'salesman-sale': ['shop', 'salesman', 'invoices', 'netTotal', 'paidTotal', 'dueTotal', 'avgInvoice'],
  'cost-of-goods-sold': ['shop', 'invoiceNo', 'saleDate', 'customer', 'part', 'quantitySold', 'unitCost', 'unitPrice', 'costOfGoodsSold', 'revenue', 'grossProfit'],
  'bike-wash-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-cash-profit-expense': ['date', 'invoices', 'sales', 'paid', 'expenses', 'cashInHand', 'dailyProfit'],
  'commission-report': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'dueAmount', 'commissionBase'],
  'credit-outstanding-dues': ['invoiceNo', 'date', 'jobNo', 'customer', 'technician', 'netTotal', 'paidTotal', 'dueTotal'],
  'daily-labour-amount': ['date', 'jobs', 'labourAmount'],
  'labour-over-500': ['invoiceNo', 'jobNo', 'date', 'customer', 'platform', 'technician', 'labourAmount', 'partsAmount', 'totalAmount'],
  'daily-invoices-sales': ['date', 'invoices', 'sales', 'paid', 'due'],
  'discount-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'subTotal', 'discountTotal', 'netTotal'],
  'electrician-labour': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'liftwise-percentage': ['platform', 'jobs', 'revenue', 'jobsPct', 'revenuePct'],
  'liftwise-report-details': ['platform', 'jobNo', 'invoiceNo', 'customer', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'partsAmount', 'totalAmount'],
  'liftwise-totals': ['platform', 'jobs', 'labourAmount', 'partsAmount', 'totalAmount', 'avgMinutes'],
  'machining-amount': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'customers-data-bank': ['customer', 'phone', 'visits', 'firstVisit', 'lastVisit', 'totalSpend'],
  'service-parts-sale-report': [
    'invoiceNo',
    'date',
    'jobNo',
    'customer',
    'serviceType',
    'technician',
    'platform',
    'vehicleRegistrationNo',
    'vehicleChassisNo',
    'vehicleEngineNo',
    'vehicleType',
    'vehicleMake',
    'vehicleModel',
    'partCode',
    'partName',
    'part',
    'qty',
    'unitPrice',
    'amount'
  ],
  'service-parts-sale-liftwise': ['platform', 'invoices', 'qty', 'amount'],
  'seat-poshish': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'wheel-balancing-report': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'returns-report': ['invoiceNo', 'date', 'jobNo', 'customer', 'amount', 'notes'],
  'time-consumed': ['invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'openedAt', 'endedAt', 'timeMinutes', 'labourAmount', 'totalAmount'],
  'liftwise-targets': ['platform', 'actualJobs', 'targetJobs', 'achievementPct'],
  'multiple-visits': ['customer', 'vehicleRegistrationNo', 'visits', 'firstVisit', 'lastVisit'],
  'wheel-balancing-new': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'service-parts-sale': ['partCode', 'partName', 'part', 'invoices', 'qty', 'avgUnitPrice', 'amount'],
  'incentive-calculation': ['technician', 'jobs', 'labourAmount', 'partsAmount', 'billedAmount', 'averageBill', 'incentiveBase'],
  'average-bikes': ['date', 'bikes'],
  'computer-fee': ['date', 'invoiceNo', 'jobNo', 'customer', 'platform', 'technician', 'description', 'qty', 'amount'],
  'old-new-customers': ['customer', 'firstVisit', 'currentVisit', 'customerType'],
  'leftout-customers': ['jobNo', 'customer', 'platform', 'technician', 'status', 'openedAt', 'waitingMinutes', 'totalAmount'],
  'inventory-stock': ['shop', 'part', 'quantity', 'reserved', 'reorderLevel', 'shortByQty', 'lowStockState', 'updatedAt'],
  'inventory-movement': ['shop', 'createdAt', 'txnType', 'part', 'quantity', 'referenceType', 'referenceId', 'notes'],
  'service-bookings': ['bookingNo', 'preferredDate', 'status', 'customer', 'serviceType', 'vehicleRegistrationNo', 'vehicleType', 'source'],
  'service-jobs-status': [
    'jobNo',
    'status',
    'customer',
    'serviceType',
    'assignedTo',
    'platform',
    'customerNotes',
    'vehicleRegistrationNo',
    'vehicleType',
    'vehicleMake',
    'vehicleModel',
    'unassignedMinutes',
    'onLiftMinutes',
    'inspectionMinutes',
    'grandTotal',
    'openedAt'
  ],
  'supplier-purchases': ['shop', 'supplier', 'totalOrders', 'totalAmount'],
  'inter-shop-transfers': ['requestNo', 'requestDate', 'status', 'fromShop', 'toShop', 'items', 'notes'],
  warranty: ['shop', 'status', 'customer', 'part', 'startDate', 'endDate', 'claims', 'notes'],
  employee: ['shop', 'employeeNo', 'fullName', 'department', 'designation', 'basicSalary', 'isActive', 'joinDate'],
  payroll: ['shop', 'payrollNo', 'payrollMonth', 'employee', 'grossSalary', 'allowances', 'deductions', 'netSalary', 'generatedAt'],
  'financial-summary': ['shop', 'transactionNo', 'transactionDate', 'accountHead', 'source', 'direction', 'amount', 'description'],
  'shop-operations': ['shopName', 'salesCount', 'salesNet', 'purchasesCount', 'servicesCount', 'stockLines', 'employeesCount']
};

const SERVICE_REG_PRIMARY_REPORT_KEYS = new Set<ReportKey>([
  'store-warranties',
  'bike-wash-report',
  'service-cash-profit-expense',
  'commission-report',
  'credit-outstanding-dues',
  'daily-labour-amount',
  'labour-over-500',
  'daily-invoices-sales',
  'discount-report',
  'electrician-labour',
  'liftwise-percentage',
  'liftwise-report-details',
  'liftwise-totals',
  'machining-amount',
  'service-parts-sale-report',
  'service-parts-sale-liftwise',
  'seat-poshish',
  'wheel-balancing-report',
  'returns-report',
  'time-consumed',
  'liftwise-targets',
  'multiple-visits',
  'wheel-balancing-new',
  'service-parts-sale',
  'incentive-calculation',
  'average-bikes',
  'computer-fee',
  'leftout-customers',
  'service-bookings',
  'service-jobs-status'
]);

type ReportRow = Record<string, unknown>;
type ReportMeta = Record<string, unknown>;
type ServiceSuiteTabKey = 'reports' | 'sms' | 'expenses' | 'claim' | 'parts-stock';

interface ChartDatum {
  label: string;
  value: number;
  secondaryValue?: number;
  meta?: string;
}

interface MixDatum {
  label: string;
  value: number;
  helper?: string;
}

interface ReportVisualMetric {
  label: string;
  value: string;
  helper?: string;
  tone?: 'emerald' | 'ink' | 'blue' | 'gold';
}

interface ReportVisualTable {
  title: string;
  columns: string[];
  rows: string[][];
  note?: string;
}

interface ReportVisualPresentation {
  eyebrow: string;
  title: string;
  subtitle: string;
  metrics: ReportVisualMetric[];
  barChart?: {
    primaryLabel: string;
    secondaryLabel?: string;
    data: ChartDatum[];
  };
  donutChart?: {
    title: string;
    totalLabel: string;
    data: MixDatum[];
  };
  tables: ReportVisualTable[];
}

interface SelectOptionRow {
  id: string;
  code?: string;
  name?: string;
  fullName?: string;
  platformNo?: number;
  categoryId?: string;
  department?: string;
  designation?: string;
}

interface AiModelOption {
  id: string;
  name: string;
  provider: 'OPENAI' | 'ANTHROPIC' | 'OLLAMA';
  model: string;
  baseUrl?: string | null;
  isDefault: boolean;
}

interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: string;
}

type ReportsAssistantKind = 'report' | 'operations';

interface ReportsAssistantSessionSummary {
  id: string;
  name: string;
  kind: ReportsAssistantKind;
  isPinned: boolean;
  modelConfigId: string | null;
  model: AiModelOption | null;
  scope: {
    shopIds: string[];
    from: string | null;
    to: string | null;
  };
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessageRole: 'user' | 'assistant' | null;
  lastMessagePreview: string | null;
}

interface ReportsAssistantSessionDetail extends ReportsAssistantSessionSummary {
  messages: Array<AiChatMessage & { id: string; createdAt: string }>;
}

interface StoredReportsAssistantConversation {
  messages: AiChatMessage[];
  prompt: string;
  templateKey: string;
  updatedAt: string;
}

interface ReportsAssistantDaySummary {
  dayKey: string;
  title: string;
  subtitle: string;
  groupLabel: 'TODAY' | 'YESTERDAY' | 'OLDER';
  reportSessionId?: string;
  operationsSessionId?: string;
  isPinned: boolean;
  isArchived: boolean;
  reportMessages: number;
  operationsMessages: number;
  reportReplies: number;
  operationsReplies: number;
  lastUpdatedAt?: string;
  latestAssistantReplyAt?: string;
  preview: string;
}

interface AiPrintableCard {
  label: string;
  value: string;
}

type AiPrintableSectionBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; items: string[] };

interface AiPrintableSection {
  title: string;
  blocks: AiPrintableSectionBlock[];
}

interface ManagementPackDefinition {
  key: string;
  label: string;
  summary: string;
  helper: string;
  defaultReportKey: ReportKey;
  reportKeys: ReportKey[];
  reportAiTemplateKey: string;
  operationsAiTemplateKey: string;
}

function buildReportsAssistantDayKey(date = dayjs()) {
  return date.format('YYYY-MM-DD');
}

function formatReportsAssistantDayLabel(dayKey: string) {
  return dayjs(dayKey).format('ddd, DD MMM YYYY');
}

function getReportsAssistantStorageKey(userId: string, kind: ReportsAssistantKind, dayKey: string) {
  return `bmp-reports-assistant:${userId}:${kind}:${dayKey}`;
}

function getReportsAssistantViewedKey(userId: string) {
  return `bmp-reports-assistant-viewed:${userId}`;
}

function sanitizeStoredAssistantMessages(value: unknown): AiChatMessage[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') {
      return [];
    }
    const row = entry as { role?: unknown; content?: unknown; createdAt?: unknown };
    if ((row.role !== 'user' && row.role !== 'assistant') || typeof row.content !== 'string' || !row.content.trim()) {
      return [];
    }
    return [{
      role: row.role,
      content: row.content,
      createdAt: typeof row.createdAt === 'string' && row.createdAt.trim() ? row.createdAt : undefined
    }];
  });
}

function readStoredReportsAssistantConversation(
  userId: string | null | undefined,
  kind: ReportsAssistantKind,
  dayKey: string
): StoredReportsAssistantConversation | null {
  if (!userId || typeof window === 'undefined') {
    return null;
  }
  try {
    const rawValue = window.localStorage.getItem(getReportsAssistantStorageKey(userId, kind, dayKey));
    if (!rawValue) {
      return null;
    }
    const parsed = JSON.parse(rawValue) as {
      messages?: unknown;
      prompt?: unknown;
      templateKey?: unknown;
      updatedAt?: unknown;
    };
    return {
      messages: sanitizeStoredAssistantMessages(parsed.messages),
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt : '',
      templateKey: typeof parsed.templateKey === 'string' && parsed.templateKey.trim() ? parsed.templateKey : 'owner',
      updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt.trim() ? parsed.updatedAt : new Date().toISOString()
    };
  } catch {
    return null;
  }
}

function removeStoredReportsAssistantConversation(userId: string, kind: ReportsAssistantKind, dayKey: string) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.removeItem(getReportsAssistantStorageKey(userId, kind, dayKey));
  } catch {
    // Ignore storage failures and keep assistants usable.
  }
}

function readStoredReportsAssistantViewed(userId?: string | null): Record<string, string> {
  if (!userId || typeof window === 'undefined') {
    return {};
  }
  try {
    const rawValue = window.localStorage.getItem(getReportsAssistantViewedKey(userId));
    if (!rawValue) {
      return {};
    }
    const parsed = JSON.parse(rawValue) as Record<string, string>;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[0] === 'string' && typeof entry[1] === 'string')
    );
  } catch {
    return {};
  }
}

function writeStoredReportsAssistantViewed(userId: string, value: Record<string, string>) {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(getReportsAssistantViewedKey(userId), JSON.stringify(value));
  } catch {
    // Ignore storage errors and keep the assistant usable.
  }
}

function listStoredReportsAssistantDayKeys(userId: string | null | undefined, kind: ReportsAssistantKind): string[] {
  if (!userId || typeof window === 'undefined') {
    return [];
  }
  const prefix = `bmp-reports-assistant:${userId}:${kind}:`;
  const dayKeys = new Set<string>();
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(prefix)) {
      continue;
    }
    const dayKey = key.slice(prefix.length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      dayKeys.add(dayKey);
    }
  }
  return [...dayKeys].sort((left, right) => dayjs(right).valueOf() - dayjs(left).valueOf());
}

function formatReportsAssistantDayTitle(dayKey: string) {
  return dayjs(dayKey).format('ddd, DD MMM').toUpperCase();
}

function getReportsAssistantDayGroupLabel(dayKey: string): 'TODAY' | 'YESTERDAY' | 'OLDER' {
  const date = dayjs(dayKey);
  if (date.isSame(dayjs(), 'day')) {
    return 'TODAY';
  }
  if (date.isSame(dayjs().subtract(1, 'day'), 'day')) {
    return 'YESTERDAY';
  }
  return 'OLDER';
}

function getLastAssistantPreview(messages: AiChatMessage[]) {
  const latestAssistantMessage = [...messages].reverse().find((entry) => entry.role === 'assistant');
  if (latestAssistantMessage?.content.trim()) {
    return latestAssistantMessage.content.trim();
  }
  const latestUserMessage = [...messages].reverse().find((entry) => entry.role === 'user');
  if (latestUserMessage?.content.trim()) {
    return latestUserMessage.content.trim();
  }
  return '';
}

function getReportsAssistantSessionDayKey(session: Pick<ReportsAssistantSessionSummary, 'createdAt'>) {
  return buildReportsAssistantDayKey(dayjs(session.createdAt));
}

function sortReportsAssistantSessions(
  sessions: ReportsAssistantSessionSummary[],
  mode: 'active' | 'archived'
) {
  return [...sessions].sort((left, right) => {
    if (mode === 'archived') {
      const rightArchivedAt = dayjs(right.archivedAt ?? right.updatedAt).valueOf();
      const leftArchivedAt = dayjs(left.archivedAt ?? left.updatedAt).valueOf();
      return rightArchivedAt - leftArchivedAt || dayjs(right.updatedAt).valueOf() - dayjs(left.updatedAt).valueOf();
    }

    return (
      Number(right.isPinned) - Number(left.isPinned) ||
      dayjs(right.updatedAt).valueOf() - dayjs(left.updatedAt).valueOf()
    );
  });
}

function buildReportsAssistantDaySummaries(
  sessions: ReportsAssistantSessionSummary[],
  options: {
    listMode: 'active' | 'archived';
    activeDayKey: string;
    aiMessages: AiChatMessage[];
    operationsMessages: AiChatMessage[];
    includeSyntheticDay: boolean;
  }
) {
  const { listMode, activeDayKey, aiMessages, operationsMessages, includeSyntheticDay } = options;
  const dayMap = new Map<string, ReportsAssistantDaySummary>();

  sessions.forEach((session) => {
    const dayKey = getReportsAssistantSessionDayKey(session);
    const current = dayMap.get(dayKey) ?? {
      dayKey,
      title: formatReportsAssistantDayTitle(dayKey),
      subtitle: formatReportsAssistantDayLabel(dayKey),
      groupLabel: getReportsAssistantDayGroupLabel(dayKey),
      isPinned: false,
      isArchived: Boolean(session.archivedAt),
      reportMessages: 0,
      operationsMessages: 0,
      reportReplies: 0,
      operationsReplies: 0,
      preview: ''
    };

    if (session.kind === 'report') {
      current.reportSessionId = session.id;
      current.reportMessages = session.messageCount;
      current.reportReplies = Math.max(
        current.reportReplies,
        session.lastMessageRole === 'assistant' ? Math.ceil(session.messageCount / 2) : Math.floor(session.messageCount / 2)
      );
    } else {
      current.operationsSessionId = session.id;
      current.operationsMessages = session.messageCount;
      current.operationsReplies = Math.max(
        current.operationsReplies,
        session.lastMessageRole === 'assistant' ? Math.ceil(session.messageCount / 2) : Math.floor(session.messageCount / 2)
      );
    }

    current.isPinned = current.isPinned || session.isPinned;
    current.isArchived = current.isArchived && Boolean(session.archivedAt);
    current.lastUpdatedAt =
      !current.lastUpdatedAt || dayjs(session.updatedAt).isAfter(dayjs(current.lastUpdatedAt)) ? session.updatedAt : current.lastUpdatedAt;
    if (
      session.lastMessageRole === 'assistant' &&
      (!current.latestAssistantReplyAt || dayjs(session.updatedAt).isAfter(dayjs(current.latestAssistantReplyAt)))
    ) {
      current.latestAssistantReplyAt = session.updatedAt;
    }
    if (!current.preview && session.lastMessagePreview) {
      current.preview = session.lastMessagePreview;
    }
    dayMap.set(dayKey, current);
  });

  if (includeSyntheticDay && listMode === 'active' && !dayMap.has(activeDayKey)) {
    const latestReportAssistantMessage = [...aiMessages].reverse().find((entry) => entry.role === 'assistant');
    const latestOperationsAssistantMessage = [...operationsMessages].reverse().find((entry) => entry.role === 'assistant');
    const latestAssistantReplyAt = [latestReportAssistantMessage?.createdAt, latestOperationsAssistantMessage?.createdAt]
      .filter((value): value is string => Boolean(value))
      .sort((left, right) => dayjs(right).valueOf() - dayjs(left).valueOf())[0];

    dayMap.set(activeDayKey, {
      dayKey: activeDayKey,
      title: formatReportsAssistantDayTitle(activeDayKey),
      subtitle: formatReportsAssistantDayLabel(activeDayKey),
      groupLabel: getReportsAssistantDayGroupLabel(activeDayKey),
      isPinned: false,
      isArchived: false,
      reportMessages: aiMessages.length,
      operationsMessages: operationsMessages.length,
      reportReplies: aiMessages.filter((entry) => entry.role === 'assistant').length,
      operationsReplies: operationsMessages.filter((entry) => entry.role === 'assistant').length,
      lastUpdatedAt: [aiMessages.at(-1)?.createdAt, operationsMessages.at(-1)?.createdAt].filter(Boolean)[0],
      latestAssistantReplyAt,
      preview: getLastAssistantPreview(aiMessages) || getLastAssistantPreview(operationsMessages)
    });
  }

  return [...dayMap.values()].sort((left, right) => dayjs(right.dayKey).valueOf() - dayjs(left.dayKey).valueOf());
}

const MANAGEMENT_PACKS: ManagementPackDefinition[] = [
  {
    key: 'all',
    label: 'All Reports',
    summary: 'Full reporting workspace without pack limits.',
    helper: 'Use this when you want the complete report selector instead of a guided pack.',
    defaultReportKey: 'sales',
    reportKeys: reportOptions.map((option) => option.value),
    reportAiTemplateKey: 'owner',
    operationsAiTemplateKey: 'owner'
  },
  {
    key: 'owner',
    label: 'Owner Pack',
    summary: 'Business health, profit, supplier exposure, stock pressure, and cross-shop signals.',
    helper: 'Best for ownership review and high-level weekly or monthly decision-making.',
    defaultReportKey: 'shop-operations',
    reportKeys: [
      'shop-operations',
      'sales',
      'sales-profit',
      'financial-summary',
      'supplier-purchases',
      'inventory-stock',
      'inter-shop-transfers',
      'warranty',
      'employee',
      'payroll'
    ],
    reportAiTemplateKey: 'owner',
    operationsAiTemplateKey: 'owner'
  },
  {
    key: 'gm',
    label: 'GM Pack',
    summary: 'Execution view across shops, operations, exceptions, stock pressure, and service flow.',
    helper: 'Best for general managers supervising daily execution and cross-team follow-up.',
    defaultReportKey: 'shop-operations',
    reportKeys: [
      'shop-operations',
      'sales',
      'inventory-stock',
      'service-jobs-status',
      'service-bookings',
      'supplier-purchases',
      'warranty',
      'inter-shop-transfers',
      'financial-summary'
    ],
    reportAiTemplateKey: 'general-manager',
    operationsAiTemplateKey: 'general-manager'
  },
  {
    key: 'accounts',
    label: 'Accounts Pack',
    summary: 'Cash, ledgers, receivables, supplier exposure, and payroll-facing finance control.',
    helper: 'Best for reconciliation, cash follow-up, and supplier/customer balance review.',
    defaultReportKey: 'financial-summary',
    reportKeys: [
      'financial-summary',
      'cash-ledger',
      'sales-ledger',
      'ledger-summary',
      'ledger-summary-last-payment',
      'supplier-purchases',
      'purchase-invoices',
      'sales',
      'payroll'
    ],
    reportAiTemplateKey: 'accounts',
    operationsAiTemplateKey: 'accounts'
  },
  {
    key: 'hr',
    label: 'HR Pack',
    summary: 'Employee records, payroll readiness, attendance-linked people control, and staff compliance.',
    helper: 'Best for HR review, payroll follow-up, and employee record hygiene.',
    defaultReportKey: 'employee',
    reportKeys: ['employee', 'payroll', 'shop-operations'],
    reportAiTemplateKey: 'hr-manager',
    operationsAiTemplateKey: 'hr-manager'
  },
  {
    key: 'service',
    label: 'Service Pack',
    summary: 'Bookings, job status, productivity, customer delays, warranty, and floor performance.',
    helper: 'Best for service managers following queue pressure and labour execution.',
    defaultReportKey: 'service-jobs-status',
    reportKeys: [
      'service-jobs-status',
      'service-bookings',
      'credit-outstanding-dues',
      'commission-report',
      'daily-invoices-sales',
      'time-consumed',
      'liftwise-totals',
      'leftout-customers',
      'warranty'
    ],
    reportAiTemplateKey: 'service-manager',
    operationsAiTemplateKey: 'service-manager'
  },
  {
    key: 'parts',
    label: 'Parts Pack',
    summary: 'Stock control, movement, purchases, reorder pressure, and parts sale analysis.',
    helper: 'Best for parts managers tracking replenishment and stock discipline.',
    defaultReportKey: 'inventory-stock',
    reportKeys: [
      'inventory-stock',
      'inventory-movement',
      'supplier-purchases',
      'purchase-invoices',
      'parts-labour-sales',
      'service-parts-sale-report',
      'service-parts-sale',
      'today-in-out',
      'incoming-items',
      'outgoing-items'
    ],
    reportAiTemplateKey: 'parts-manager',
    operationsAiTemplateKey: 'parts-manager'
  }
];

type FilterKey =
  | 'from'
  | 'to'
  | 'customerId'
  | 'supplierId'
  | 'categoryId'
  | 'partId'
  | 'serviceTypeId'
  | 'platformId'
  | 'itemKeys'
  | 'itemKind'
  | 'scopeMode'
  | 'employeeId'
  | 'accountHeadId'
  | 'status'
  | 'saleType'
  | 'txnType'
  | 'direction'
  | 'source'
  | 'payrollMonth'
  | 'lowStockOnly'
  | 'fromShopId'
  | 'toShopId'
  | 'department'
  | 'designation'
  | 'isActive';

interface ReportFilters {
  from: Dayjs | null;
  to: Dayjs | null;
  customerId?: string;
  supplierId?: string;
  categoryId?: string;
  partId?: string;
  itemKeys?: string[];
  itemKind?: string;
  scopeMode?: string;
  serviceTypeId?: string;
  platformId?: string;
  employeeId?: string;
  accountHeadId?: string;
  status?: string;
  saleType?: string;
  txnType?: string;
  direction?: string;
  source?: string;
  payrollMonth?: string;
  lowStockOnly?: string;
  fromShopId?: string;
  toShopId?: string;
  department?: string;
  designation?: string;
  isActive?: string;
}

const REPORT_FILTERS: Record<string, FilterKey[]> = {
  sales: ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'customer-sales-history': ['customerId', 'from', 'to', 'categoryId', 'partId'],
  'today-in-out': ['from', 'to', 'categoryId', 'partId'],
  'incoming-items': ['from', 'to', 'categoryId', 'partId'],
  'outgoing-items': ['from', 'to', 'categoryId', 'partId'],
  'sale-invoices': ['from', 'to', 'customerId', 'status', 'saleType', 'categoryId', 'partId'],
  'parts-labour-sales': ['from', 'to', 'itemKind', 'scopeMode', 'platformId', 'itemKeys'],
  'stock-edit-report': ['from', 'to', 'categoryId', 'partId'],
  'purchase-invoices': ['from', 'to', 'supplierId'],
  'store-warranties': ['customerId', 'partId', 'status'],
  'sales-profit': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'cash-ledger': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'sales-ledger': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'ledger-summary': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'ledger-summary-last-payment': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'tyres-customer-wise': ['from', 'to', 'customerId'],
  'tyres-invoice-wise': ['from', 'to'],
  'tyres-graphics': ['from', 'to'],
  'sale-trend': ['from', 'to'],
  'salesman-sale': ['from', 'to', 'employeeId'],
  'cost-of-goods-sold': ['from', 'to', 'customerId', 'status', 'categoryId', 'partId'],
  'bike-wash-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-cash-profit-expense': ['from', 'to', 'customerId'],
  'commission-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'credit-outstanding-dues': ['from', 'to', 'customerId'],
  'daily-labour-amount': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'labour-over-500': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'daily-invoices-sales': ['from', 'to', 'customerId'],
  'discount-report': ['from', 'to', 'customerId'],
  'electrician-labour': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-percentage': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-report-details': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-totals': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'machining-amount': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'customers-data-bank': ['from', 'to'],
  'service-parts-sale-report': ['from', 'to', 'customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'service-parts-sale-liftwise': ['from', 'to', 'customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'seat-poshish': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'wheel-balancing-report': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'returns-report': ['from', 'to', 'customerId'],
  'time-consumed': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'liftwise-targets': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'multiple-visits': ['from', 'to'],
  'wheel-balancing-new': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'service-parts-sale': ['from', 'to', 'customerId', 'partId', 'serviceTypeId', 'employeeId', 'status'],
  'incentive-calculation': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'average-bikes': ['from', 'to'],
  'computer-fee': ['from', 'to', 'customerId', 'serviceTypeId', 'employeeId', 'status'],
  'old-new-customers': ['from', 'to'],
  'leftout-customers': ['from', 'to'],
  'inventory-stock': ['categoryId', 'partId', 'lowStockOnly'],
  'inventory-movement': ['from', 'to', 'txnType', 'categoryId', 'partId'],
  'service-bookings': ['from', 'to', 'serviceTypeId', 'status'],
  'service-jobs-status': ['from', 'to', 'customerId', 'serviceTypeId', 'platformId', 'employeeId', 'status'],
  'supplier-purchases': ['from', 'to', 'supplierId'],
  'inter-shop-transfers': ['fromShopId', 'toShopId', 'status', 'partId'],
  warranty: ['customerId', 'partId', 'status'],
  employee: ['employeeId', 'department', 'designation', 'isActive'],
  payroll: ['payrollMonth', 'employeeId'],
  'financial-summary': ['from', 'to', 'accountHeadId', 'source', 'direction'],
  'shop-operations': []
};

const STATUS_OPTIONS: Record<string, Array<{ value: string; label: string }>> = {
  sales: [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sale-invoices': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-profit': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'sales-ledger': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'cost-of-goods-sold': [
    { value: 'DRAFT', label: 'Draft' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-bookings': [
    { value: 'NEW', label: 'New' },
    { value: 'CONFIRMED', label: 'Confirmed' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ],
  'service-jobs-status': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale-report': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale-liftwise': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  'service-parts-sale': [
    { value: 'OPEN', label: 'Open' },
    { value: 'IN_PROGRESS', label: 'In Progress' },
    { value: 'INSPECTION', label: 'Inspection' },
    { value: 'WAITING_BILL', label: 'Waiting Bill' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CLOSED', label: 'Closed' }
  ],
  warranty: [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  'store-warranties': [
    { value: 'ACTIVE', label: 'Active' },
    { value: 'EXPIRED', label: 'Expired' },
    { value: 'VOID', label: 'Void' }
  ],
  'inter-shop-transfers': [
    { value: 'REQUESTED', label: 'Requested' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'REJECTED', label: 'Rejected' },
    { value: 'DISPATCHED', label: 'Dispatched' },
    { value: 'RECEIVED', label: 'Received' },
    { value: 'CANCELLED', label: 'Cancelled' }
  ]
};

const SALE_TYPE_OPTIONS = [
  { value: 'CASH', label: 'Cash Sale' },
  { value: 'CREDIT', label: 'Credit Sale' }
] as const;

const ITEM_KIND_OPTIONS = [
  { value: 'ALL', label: 'Part + Labour' },
  { value: 'PART', label: 'Part Only' },
  { value: 'LABOUR', label: 'Labour Only' }
] as const;

const REPORT_SCOPE_MODE_OPTIONS = [
  { value: 'TOTAL', label: 'Total View' },
  { value: 'PLATFORM', label: 'Platform View' }
] as const;

const TXN_TYPE_OPTIONS = [
  { value: 'PURCHASE_IN', label: 'Purchase In' },
  { value: 'SALE_OUT', label: 'Sale Out' },
  { value: 'SERVICE_OUT', label: 'Service Out' },
  { value: 'ADJUSTMENT_IN', label: 'Adjustment In' },
  { value: 'ADJUSTMENT_OUT', label: 'Adjustment Out' },
  { value: 'TRANSFER_IN', label: 'Transfer In' },
  { value: 'TRANSFER_OUT', label: 'Transfer Out' },
  { value: 'INITIAL_STOCK', label: 'Initial Stock' },
  { value: 'RETURN_IN', label: 'Return In' },
  { value: 'RETURN_OUT', label: 'Return Out' }
];

const DIRECTION_OPTIONS = [
  { value: 'DEBIT', label: 'Debit' },
  { value: 'CREDIT', label: 'Credit' }
];

const SOURCE_OPTIONS = [
  { value: 'SALE', label: 'Sale' },
  { value: 'PURCHASE', label: 'Purchase' },
  { value: 'EXPENSE', label: 'Expense' },
  { value: 'PAYROLL', label: 'Payroll' },
  { value: 'WARRANTY', label: 'Warranty' },
  { value: 'OTHER', label: 'Other' }
];

const LOW_STOCK_OPTIONS = [
  { value: 'true', label: 'Low stock only' },
  { value: 'missing', label: 'Missing reorder levels' },
  { value: 'false', label: 'All stock lines' }
];

const IS_ACTIVE_OPTIONS = [
  { value: 'true', label: 'Active only' },
  { value: 'false', label: 'Inactive only' }
];

/**
 * Reports available to any shop that performs sales (supportsSales OR supportsServices).
 * These are NO LONGER restricted to the MAIN store only.
 */
const SALES_REPORT_KEYS = new Set<ReportKey>([
  'today-in-out',
  'incoming-items',
  'outgoing-items',
  'sale-invoices',
  'parts-labour-sales',
  'stock-edit-report',
  'store-warranties',
  'sales-profit',
  'cash-ledger',
  'sales-ledger',
  'ledger-summary',
  'ledger-summary-last-payment',
  'sale-trend',
  'salesman-sale',
  'cost-of-goods-sold'
]);

/** Reports requiring purchasing capability. */
const PURCHASING_REPORT_KEYS = new Set<ReportKey>(['purchase-invoices']);

/** Reports truly limited to the MAIN store (specialty product line). */
const MAIN_ONLY_REPORT_KEYS = new Set<ReportKey>([
  'tyres-customer-wise',
  'tyres-invoice-wise',
  'tyres-graphics'
]);

const SERVICE_SECTION_REPORT_KEYS = new Set<ReportKey>([
  'bike-wash-report',
  'service-cash-profit-expense',
  'commission-report',
  'credit-outstanding-dues',
  'daily-labour-amount',
  'labour-over-500',
  'daily-invoices-sales',
  'discount-report',
  'electrician-labour',
  'liftwise-percentage',
  'liftwise-report-details',
  'liftwise-totals',
  'machining-amount',
  'customers-data-bank',
  'service-parts-sale-report',
  'service-parts-sale-liftwise',
  'seat-poshish',
  'wheel-balancing-report',
  'returns-report',
  'time-consumed',
  'liftwise-targets',
  'multiple-visits',
  'wheel-balancing-new',
  'service-parts-sale',
  'incentive-calculation',
  'average-bikes',
  'computer-fee',
  'old-new-customers',
  'leftout-customers'
]);

const REPORT_GROUPS: Array<{ label: string; keys: ReportKey[] }> = [
  {
    label: 'Sales & Inventory Reports',
    keys: [
      'today-in-out',
      'incoming-items',
      'outgoing-items',
      'sale-invoices',
      'parts-labour-sales',
      'stock-edit-report',
      'purchase-invoices',
      'store-warranties',
      'parts-labour-sales',
      'sales-profit',
      'cost-of-goods-sold',
      'cash-ledger',
      'sales-ledger',
      'ledger-summary',
      'ledger-summary-last-payment',
      'sale-trend',
      'salesman-sale',
      'tyres-customer-wise',
      'tyres-invoice-wise',
      'tyres-graphics'
    ]
  },
  {
    label: 'Sales & Stock Reports',
    keys: ['sales', 'customer-sales-history', 'inventory-stock', 'inventory-movement', 'supplier-purchases', 'inter-shop-transfers']
  },
  {
    label: 'Service Operations Reports',
    keys: ['service-bookings', 'service-jobs-status', 'warranty']
  },
  {
    label: 'Service Section Reports',
    keys: [...SERVICE_SECTION_REPORT_KEYS]
  },
  {
    label: 'HR & Finance Reports',
    keys: ['employee', 'payroll', 'financial-summary']
  },
  {
    label: 'Executive Reports',
    keys: ['shop-operations']
  }
];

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

function shouldHideColumnKey(key: string): boolean {
  if (key === 'id' || key === 'shopId' || key === 'sortKey') {
    return true;
  }
  if (key.endsWith('Id') && key !== 'referenceId') {
    return true;
  }
  return false;
}

function sortColumnKeys(keys: string[], reportKey: string): string[] {
  let preferred = REPORT_KEY_PRIORITY[reportKey] ?? DEFAULT_KEY_PRIORITY;
  if (SERVICE_REG_PRIMARY_REPORT_KEYS.has(reportKey as ReportKey)) {
    preferred = ['vehicleRegistrationNo', ...preferred.filter((key) => key !== 'customer')];
  }
  const preferredSet = new Set(preferred);
  const front = preferred.filter((key) => keys.includes(key));
  const rest = keys
    .filter((key) => !preferredSet.has(key))
    .sort((a, b) => humanizeKey(a).localeCompare(humanizeKey(b)));
  return [...front, ...rest];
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

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const AI_REPORT_SECTION_KEYWORDS = [
  'summary',
  'overview',
  'finding',
  'findings',
  'issue',
  'issues',
  'anomaly',
  'anomalies',
  'action',
  'actions',
  'priority',
  'priorities',
  'risk',
  'risks',
  'watch',
  'recommendation',
  'recommendations',
  'limit',
  'limits',
  'next step',
  'next steps',
  'context',
  'snapshot'
] as const;

function formatAiInlineHtml(value: string): string {
  return escapeHtml(value)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function isLikelyAiSectionLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  return AI_REPORT_SECTION_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function normalizeAiSectionTitle(value: string): string {
  const normalized = value.trim().replace(/\s+/g, ' ').replace(/:$/, '');
  if (!normalized) {
    return 'AI Analysis';
  }
  return normalized
    .split(' ')
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(' ');
}

function extractAiSectionHeading(line: string): { title: string; remainder?: string } | null {
  const markdownHeading = line.match(/^#{1,6}\s+(.+)$/);
  if (markdownHeading) {
    return { title: normalizeAiSectionTitle(markdownHeading[1]) };
  }

  const boldHeading = line.match(/^\*\*(.+?)\*\*:?\s*$/);
  if (boldHeading) {
    return { title: normalizeAiSectionTitle(boldHeading[1]) };
  }

  const inlineSection = line.match(/^([A-Za-z][A-Za-z0-9 /&(),%-]{2,60}):\s+(.+)$/);
  if (inlineSection && isLikelyAiSectionLabel(inlineSection[1])) {
    return {
      title: normalizeAiSectionTitle(inlineSection[1]),
      remainder: inlineSection[2].trim()
    };
  }

  const trailingColon = line.match(/^([A-Za-z][A-Za-z0-9 /&(),%-]{2,60}):$/);
  if (trailingColon && isLikelyAiSectionLabel(trailingColon[1])) {
    return { title: normalizeAiSectionTitle(trailingColon[1]) };
  }

  return null;
}

function parseAiPrintableSections(content: string): AiPrintableSection[] {
  const lines = content.replaceAll('\r', '').split('\n');
  const sections: AiPrintableSection[] = [];
  let currentTitle = 'AI Analysis';
  let currentBlocks: AiPrintableSectionBlock[] = [];
  let paragraphLines: string[] = [];
  let listItems: string[] = [];

  const flushParagraph = () => {
    const text = paragraphLines.join(' ').trim();
    if (text) {
      currentBlocks.push({ kind: 'paragraph', text });
    }
    paragraphLines = [];
  };

  const flushList = () => {
    if (listItems.length) {
      currentBlocks.push({ kind: 'list', items: [...listItems] });
    }
    listItems = [];
  };

  const flushSection = () => {
    flushParagraph();
    flushList();
    if (currentBlocks.length) {
      sections.push({ title: currentTitle, blocks: currentBlocks });
    }
    currentBlocks = [];
  };

  lines.forEach((rawLine) => {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      flushList();
      return;
    }

    const heading = extractAiSectionHeading(line);
    if (heading) {
      flushSection();
      currentTitle = heading.title;
      if (heading.remainder) {
        paragraphLines.push(heading.remainder);
      }
      return;
    }

    const bulletMatch = line.match(/^(?:[-*•]|\d+\.)\s+(.+)$/);
    if (bulletMatch) {
      flushParagraph();
      listItems.push(bulletMatch[1].trim());
      return;
    }

    paragraphLines.push(line);
  });

  flushSection();

  if (!sections.length) {
    const fallback = content.trim();
    return fallback ? [{ title: 'AI Analysis', blocks: [{ kind: 'paragraph', text: fallback }] }] : [];
  }

  return sections;
}

function shouldPrintAiSection(section: AiPrintableSection, includeDetailedSections = false): boolean {
  const title = section.title.toLowerCase();
  if (!includeDetailedSections) {
    return !/(limit|context|scope|data management|method|methodology|prompt|snapshot|discussion trail|supporting detail)/.test(title);
  }

  if (!title.includes('limit')) {
    return true;
  }
  const sectionText = section.blocks
    .map((block) => (block.kind === 'paragraph' ? block.text : block.items.join(' ')))
    .join(' ')
    .toLowerCase();
  return /(access|permission|control|visible|scope|authorized|role-based|role based)/.test(sectionText);
}

function isIsoDateString(value: string): boolean {
  return /\d{4}-\d{2}-\d{2}/.test(value) && dayjs(value).isValid();
}

function getVisibleColumnKeys(rows: ReportRow[], reportKey: string): string[] {
  if (!rows.length) {
    return [];
  }

  const discoveredKeys = Array.from(new Set(rows.slice(0, 20).flatMap((row) => Object.keys(row))));
  const visibleKeys = discoveredKeys.filter((key) => !shouldHideColumnKey(key));
  return sortColumnKeys(visibleKeys.length ? visibleKeys : discoveredKeys, reportKey).slice(0, 12);
}

function shouldOmitPrintableKey(key: string): boolean {
  if (key === 'id' || key === 'shopId' || key === 'sortKey' || key === 'createdAt' || key === 'updatedAt') {
    return true;
  }
  return key.endsWith('Id');
}

function renderPrintableValue(value: unknown, key?: string): string {
  if (value === null || value === undefined) {
    return '-';
  }

  if (typeof value === 'string') {
    if (isIsoDateString(value)) {
      return formatDateLabel(value);
    }
    if (key === 'status' || key?.endsWith('Status')) {
      return formatStatus(value);
    }
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(flattenValue(value, key));
  }

  if (Array.isArray(value)) {
    if (!value.length) {
      return '-';
    }
    return value
      .map((entry, index) => `${index + 1}. ${renderPrintableValue(entry, key)}`)
      .join('\n');
  }

  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([nestedKey]) => !shouldOmitPrintableKey(nestedKey));
    if (!entries.length) {
      return flattenValue(value, key).toString();
    }
    return entries
      .map(([nestedKey, nestedValue]) => `${humanizeKey(nestedKey)}: ${renderPrintableValue(nestedValue, nestedKey)}`)
      .join('\n');
  }

  return String(value);
}

function getPrintableRecordEntries(record: ReportRow): Array<{ key: string; label: string; value: string }> {
  return Object.entries(record)
    .filter(([key]) => !shouldOmitPrintableKey(key))
    .map(([key, value]) => ({
      key,
      label: humanizeKey(key),
      value: renderPrintableValue(value, key)
    }));
}

function buildReportSearchText(record: ReportRow): string {
  return getPrintableRecordEntries(record)
    .map((entry) => `${entry.label} ${entry.value}`.toLowerCase())
    .join(' ');
}

function getPrimaryReportTotal(reportKey: ReportKey, meta: ReportMeta): { key: string; label: string; value: string } | null {
  switch (reportKey) {
    case 'sales': {
      if (typeof meta.totalNet === 'number') {
        return { key: 'totalNet', label: 'Grand Total', value: String(flattenValue(meta.totalNet, 'totalNet')) };
      }
      return null;
    }
    case 'customer-sales-history': {
      if (typeof meta.totalSpent === 'number') {
        return { key: 'totalSpent', label: 'Grand Total', value: String(flattenValue(meta.totalSpent, 'totalSpent')) };
      }
      return null;
    }
    case 'payroll': {
      if (typeof meta.total === 'number') {
        return { key: 'total', label: 'Grand Total', value: String(flattenValue(meta.total, 'total')) };
      }
      return null;
    }
    case 'financial-summary': {
      if (typeof meta.net === 'number') {
        return { key: 'net', label: 'Net Total', value: String(flattenValue(meta.net, 'net')) };
      }
      return null;
    }
    case 'sales-profit': {
      if (typeof meta.grossProfit === 'number') {
        return { key: 'grossProfit', label: 'Gross Profit', value: String(flattenValue(meta.grossProfit, 'grossProfit')) };
      }
      return null;
    }
    case 'cash-ledger': {
      if (typeof meta.closingBalance === 'number') {
        return { key: 'closingBalance', label: 'Closing Balance', value: String(flattenValue(meta.closingBalance, 'closingBalance')) };
      }
      return null;
    }
    case 'ledger-summary':
    case 'ledger-summary-last-payment': {
      if (typeof meta.netBalance === 'number') {
        return { key: 'netBalance', label: 'Net Balance', value: String(flattenValue(meta.netBalance, 'netBalance')) };
      }
      return null;
    }
    case 'sale-trend':
    case 'sales-ledger':
    case 'sale-invoices': {
      if (typeof meta.totalNet === 'number') {
        return { key: 'totalNet', label: 'Grand Total', value: String(flattenValue(meta.totalNet, 'totalNet')) };
      }
      return null;
    }
    case 'parts-labour-sales': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      return null;
    }
    case 'daily-invoices-sales': {
      if (typeof meta.totalSales === 'number') {
        return { key: 'totalSales', label: 'Grand Total', value: String(flattenValue(meta.totalSales, 'totalSales')) };
      }
      return null;
    }
    case 'service-cash-profit-expense': {
      if (typeof meta.dailyProfit === 'number') {
        return { key: 'dailyProfit', label: 'Daily Profit', value: String(flattenValue(meta.dailyProfit, 'dailyProfit')) };
      }
      return null;
    }
    case 'bike-wash-report':
    case 'electrician-labour':
    case 'machining-amount':
    case 'seat-poshish':
    case 'wheel-balancing-report':
    case 'wheel-balancing-new':
    case 'computer-fee':
    case 'labour-over-500':
    case 'liftwise-totals':
    case 'service-parts-sale-liftwise':
    case 'time-consumed':
    case 'leftout-customers': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      return null;
    }
    case 'commission-report':
    case 'incentive-calculation': {
      if (typeof meta.billedAmount === 'number') {
        return { key: 'billedAmount', label: 'Grand Total', value: String(flattenValue(meta.billedAmount, 'billedAmount')) };
      }
      return null;
    }
    case 'daily-labour-amount': {
      if (typeof meta.labourAmount === 'number') {
        return { key: 'labourAmount', label: 'Grand Total', value: String(flattenValue(meta.labourAmount, 'labourAmount')) };
      }
      return null;
    }
    case 'liftwise-report-details':
    case 'customers-data-bank': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      if (typeof meta.totalSpend === 'number') {
        return { key: 'totalSpend', label: 'Grand Total', value: String(flattenValue(meta.totalSpend, 'totalSpend')) };
      }
      return null;
    }
    case 'liftwise-percentage':
    case 'service-parts-sale': {
      if (typeof meta.totalRevenue === 'number') {
        return { key: 'totalRevenue', label: 'Grand Total', value: String(flattenValue(meta.totalRevenue, 'totalRevenue')) };
      }
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      return null;
    }
    case 'liftwise-targets': {
      if (typeof meta.totalActualJobs === 'number') {
        return { key: 'totalActualJobs', label: 'Grand Total', value: String(flattenValue(meta.totalActualJobs, 'totalActualJobs')) };
      }
      return null;
    }
    case 'multiple-visits': {
      if (typeof meta.visits === 'number') {
        return { key: 'visits', label: 'Grand Total', value: String(flattenValue(meta.visits, 'visits')) };
      }
      return null;
    }
    case 'average-bikes': {
      if (typeof meta.totalBikes === 'number') {
        return { key: 'totalBikes', label: 'Grand Total', value: String(flattenValue(meta.totalBikes, 'totalBikes')) };
      }
      return null;
    }
    case 'old-new-customers': {
      const totalCustomers = toNumberValue(meta.newCustomers) + toNumberValue(meta.oldCustomers);
      if (totalCustomers > 0) {
        return { key: 'customers', label: 'Grand Total', value: String(flattenValue(totalCustomers, 'customers')) };
      }
      return null;
    }
    case 'credit-outstanding-dues':
    case 'discount-report':
    case 'service-parts-sale-report':
    case 'returns-report': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      if (typeof meta.totalDue === 'number') {
        return { key: 'totalDue', label: 'Grand Total', value: String(flattenValue(meta.totalDue, 'totalDue')) };
      }
      if (typeof meta.totalNet === 'number') {
        return { key: 'totalNet', label: 'Grand Total', value: String(flattenValue(meta.totalNet, 'totalNet')) };
      }
      return null;
    }
    case 'tyres-customer-wise':
    case 'tyres-invoice-wise':
    case 'tyres-graphics': {
      if (typeof meta.totalAmount === 'number') {
        return { key: 'totalAmount', label: 'Grand Total', value: String(flattenValue(meta.totalAmount, 'totalAmount')) };
      }
      return null;
    }
    case 'cost-of-goods-sold': {
      if (typeof meta.totalCogs === 'number') {
        return { key: 'totalCogs', label: 'Total COGS', value: String(flattenValue(meta.totalCogs, 'totalCogs')) };
      }
      return null;
    }
    default:
      return null;
  }
}

function toNumberValue(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function toDateValue(value: unknown): dayjs.Dayjs | null {
  if (typeof value !== 'string') {
    return null;
  }
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed : null;
}

function formatAmount(value: number): string {
  return `PKR ${Math.round(value).toLocaleString('en-PK')}`;
}

function formatClassicNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '-';
  }
  const normalized = Math.abs(value % 1) < 0.001 ? Math.round(value) : Number(value.toFixed(2));
  return normalized.toLocaleString('en-PK');
}

function isComputedColumnKey(key: string) {
  return isSharedComputedColumnKey(key);
}

function getComputedColumnLabel(key: string) {
  return getSharedCustomComputedColumnLabel('', key) ?? getCustomComputedColumnDefinition(key)?.label ?? key.replace(/^calc:/, '');
}

function materializeComputedColumns(rows: ReportRow[], columnKeys: string[]): ReportRow[] {
  return materializeSharedComputedReportColumns(rows, columnKeys, dayjs());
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

function isNumericColumnKey(key: string): boolean {
  if (isComputedColumnKey(key)) {
    return getCustomComputedColumnDefinition(key)?.kind !== 'text';
  }
  return /qty|quantity|amount|total|rate|price|cost|sale|profit|balance|margin|invoices|entries|salary|allowances|deductions|gross|net|minutes|jobs|visits|bikes|claims|reserved|short|difference|requested|approved|dispatched|received|returned/i.test(
    key
  );
}

function getClassicColumnLabel(key: string): string {
  if (isComputedColumnKey(key)) {
    return getComputedColumnLabel(key);
  }
  const labels: Record<string, string> = {
    invoiceNo: 'Invoice #',
    subCategory: 'Sub Category',
    orderNo: 'Order #',
    transactionDate: 'Date',
    saleDate: 'Date',
    orderDate: 'Date',
    period: 'Date',
    part: 'Part Name',
    customer: 'Customer',
    vehicleRegistrationNo: 'Reg Number',
    vehicleChassisNo: 'Chassis Number',
    vehicleEngineNo: 'Engine Number',
    supplier: 'Supplier',
    salesman: 'Salesman',
    serviceType: 'Service',
    technician: 'Technician',
    txnType: 'Type',
    quantity: 'Qty',
    quantitySold: 'Qty',
    qty: 'Qty',
    partCode: 'Part Code',
    partName: 'Part Name',
    model: 'Model',
    openingQty: 'Opening Qty',
    inQty: 'In Qty',
    outQty: 'Out Qty',
    closingQty: 'Closing Qty',
    physicalQty: 'Physical Qty',
    difference: 'Difference',
    reorderLevel: 'Reorder Level',
    shortByQty: 'Short By',
    lowStockState: 'Stock State',
    shelf: 'Shelf',
    unitPrice: 'Price',
    avgUnitPrice: 'Avg Price',
    unitCost: 'Cost Rate',
    revenue: 'Sale',
    totalAmount: 'Amount',
    amount: 'Amount',
    costOfGoodsSold: 'Cost',
    grossProfit: 'Profit',
    avgInvoice: 'Avg Inv.',
    runningDue: 'Running Due',
    debitTotal: 'Debit',
    creditTotal: 'Credit',
    lastPaymentAmount: 'Last Payment',
    customerNotes: 'Customer Notes',
    unassignedMinutes: 'Unassigned Mins',
    onLiftMinutes: 'On Lift Mins',
    inspectionMinutes: 'Inspection Mins'
  };
  return labels[key] ?? humanizeKey(key);
}

function getClassicCellValue(value: unknown, key: string): string {
  if (isComputedColumnKey(key)) {
    const definition = getCustomComputedColumnDefinition(key);
    if (definition?.kind === 'text') {
      return String(value ?? '-');
    }
    const numericValue = toNumberValue(value);
    if (definition?.kind === 'percent' || /Pct$/i.test(key) || key.includes('Pct')) {
      return `${Number(numericValue.toFixed(1)).toLocaleString('en-PK')}%`;
    }
    return formatClassicNumber(numericValue);
  }
  if (typeof value === 'number') {
    return formatClassicNumber(value);
  }
  return String(flattenValue(value, key));
}

function sumNumericRowKey(rows: ReportRow[], key: string): number {
  return rows.reduce((sum, row) => sum + toNumberValue(row[key]), 0);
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
    return /^-?\d+(\.\d+)?$/.test(trimmed);
  }
  return false;
}

function getAutomaticClassicFooterValues(columnKeys: string[], rows: ReportRow[]): Record<string, string> {
  const footer: Record<string, string> = {};

  for (const key of columnKeys) {
    if (isComputedColumnKey(key)) {
      const computedFooterValue = getComputedColumnFooterValue(key, rows);
      if (computedFooterValue !== null) {
        footer[key] = computedFooterValue;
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

    footer[key] = formatClassicNumber(sumNumericRowKey(rows, key));
  }

  return footer;
}

function mergeFooterValuesForVisibleColumns(
  baseFooterValues: Record<string, string>,
  columnKeys: string[],
  rows: ReportRow[],
  useOverallTotals: boolean
): Record<string, string> {
  if (!columnKeys.length) {
    return baseFooterValues;
  }

  const nextFooterValues = { ...baseFooterValues };
  if (useOverallTotals) {
    return nextFooterValues;
  }

  const automaticFooterValues = getAutomaticClassicFooterValues(columnKeys, rows);
  for (const key of columnKeys) {
    if (nextFooterValues[key] !== undefined) {
      continue;
    }
    if (automaticFooterValues[key] !== undefined) {
      nextFooterValues[key] = automaticFooterValues[key];
    }
  }

  return nextFooterValues;
}

function getClassicFooterValues(
  reportKey: ReportKey,
  rows: ReportRow[],
  meta: ReportMeta,
  useOverallTotals = false,
  columnKeys: string[] = []
): Record<string, string> {
  const sumFromMeta = (key: string) => formatClassicNumber(toNumberValue(meta[key]));
  const withVisibleColumns = (footerValues: Record<string, string>) =>
    mergeFooterValuesForVisibleColumns(footerValues, columnKeys, rows, useOverallTotals);

  switch (reportKey) {
    case 'sale-invoices':
    case 'sales':
    case 'customer-sales-history':
    case 'sales-ledger':
    case 'sale-trend':
      if (useOverallTotals) {
        return withVisibleColumns({
          subTotal: sumFromMeta('totalSubTotal'),
          discountTotal: sumFromMeta('totalDiscountTotal'),
          taxTotal: sumFromMeta('totalTaxTotal'),
          netTotal: sumFromMeta('totalNet'),
          paidTotal: sumFromMeta('totalPaid'),
          dueTotal: sumFromMeta('totalDue')
        });
      }
      return withVisibleColumns({
        subTotal: formatClassicNumber(sumNumericRowKey(rows, 'subTotal')),
        discountTotal: formatClassicNumber(sumNumericRowKey(rows, 'discountTotal')),
        taxTotal: formatClassicNumber(sumNumericRowKey(rows, 'taxTotal')),
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal')),
        paidTotal: formatClassicNumber(sumNumericRowKey(rows, 'paidTotal')),
        dueTotal: formatClassicNumber(sumNumericRowKey(rows, 'dueTotal'))
      });
    case 'purchase-invoices':
      if (useOverallTotals) {
        return withVisibleColumns({
          totalAmount: sumFromMeta('totalAmount'),
          prepaymentAmount: sumFromMeta('totalPrepayment'),
          pendingQty: sumFromMeta('totalPendingQty'),
          returnedQty: sumFromMeta('totalReturnedQty')
        });
      }
      return withVisibleColumns({
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount')),
        prepaymentAmount: formatClassicNumber(sumNumericRowKey(rows, 'prepaymentAmount')),
        orderedQty: formatClassicNumber(sumNumericRowKey(rows, 'orderedQty')),
        receivedQty: formatClassicNumber(sumNumericRowKey(rows, 'receivedQty')),
        pendingQty: formatClassicNumber(sumNumericRowKey(rows, 'pendingQty'))
      });
    case 'sales-profit':
      if (useOverallTotals) {
        return withVisibleColumns({
          revenue: sumFromMeta('totalRevenue'),
          costOfGoodsSold: sumFromMeta('totalCogs'),
          grossProfit: sumFromMeta('grossProfit')
        });
      }
      return withVisibleColumns({
        revenue: formatClassicNumber(sumNumericRowKey(rows, 'revenue')),
        costOfGoodsSold: formatClassicNumber(sumNumericRowKey(rows, 'costOfGoodsSold')),
        grossProfit: formatClassicNumber(sumNumericRowKey(rows, 'grossProfit'))
      });
    case 'cash-ledger': {
      if (useOverallTotals) {
        return withVisibleColumns({
          debit: sumFromMeta('totalDebit'),
          credit: sumFromMeta('totalCredit'),
          balance: sumFromMeta('closingBalance')
        });
      }
      const lastBalance = rows.length ? toNumberValue(rows[rows.length - 1]?.balance) : 0;
      return withVisibleColumns({
        debit: formatClassicNumber(sumNumericRowKey(rows, 'debit')),
        credit: formatClassicNumber(sumNumericRowKey(rows, 'credit')),
        balance: formatClassicNumber(lastBalance)
      });
    }
    case 'ledger-summary':
    case 'ledger-summary-last-payment':
      if (useOverallTotals) {
        return withVisibleColumns({
          debitTotal: sumFromMeta('totalDebit'),
          creditTotal: sumFromMeta('totalCredit'),
          netBalance: sumFromMeta('netBalance')
        });
      }
      return withVisibleColumns({
        debitTotal: formatClassicNumber(sumNumericRowKey(rows, 'debitTotal')),
        creditTotal: formatClassicNumber(sumNumericRowKey(rows, 'creditTotal')),
        netBalance: formatClassicNumber(sumNumericRowKey(rows, 'netBalance'))
      });
    case 'supplier-purchases':
      if (useOverallTotals) {
        return withVisibleColumns({
          totalOrders: sumFromMeta('totalOrders'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        totalOrders: formatClassicNumber(sumNumericRowKey(rows, 'totalOrders')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'store-warranties':
    case 'warranty':
      if (useOverallTotals) {
        return withVisibleColumns({
          claims: sumFromMeta('totalClaims')
        });
      }
      return withVisibleColumns({
        claims: formatClassicNumber(sumNumericRowKey(rows, 'claims'))
      });
    case 'payroll':
      if (useOverallTotals) {
        return withVisibleColumns({
          grossSalary: sumFromMeta('totalGross'),
          allowances: sumFromMeta('allowanceTotal'),
          deductions: sumFromMeta('deductionTotal'),
          netSalary: sumFromMeta('total')
        });
      }
      return withVisibleColumns({
        grossSalary: formatClassicNumber(sumNumericRowKey(rows, 'grossSalary')),
        allowances: formatClassicNumber(sumNumericRowKey(rows, 'allowances')),
        deductions: formatClassicNumber(sumNumericRowKey(rows, 'deductions')),
        netSalary: formatClassicNumber(sumNumericRowKey(rows, 'netSalary'))
      });
    case 'tyres-customer-wise':
    case 'tyres-invoice-wise':
      return withVisibleColumns({
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'tyres-graphics':
      return withVisibleColumns({
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount')),
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices'))
      });
    case 'salesman-sale':
      if (useOverallTotals) {
        return withVisibleColumns({
          invoices: sumFromMeta('invoiceCount'),
          netTotal: sumFromMeta('totalNet'),
          paidTotal: sumFromMeta('totalPaid'),
          dueTotal: sumFromMeta('totalDue')
        });
      }
      return withVisibleColumns({
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal')),
        paidTotal: formatClassicNumber(sumNumericRowKey(rows, 'paidTotal')),
        dueTotal: formatClassicNumber(sumNumericRowKey(rows, 'dueTotal'))
      });
    case 'cost-of-goods-sold':
      if (useOverallTotals) {
        return withVisibleColumns({
          quantitySold: sumFromMeta('distinctItems'),
          revenue: sumFromMeta('totalRevenue'),
          costOfGoodsSold: sumFromMeta('totalCogs'),
          grossProfit: sumFromMeta('grossProfit')
        });
      }
      return withVisibleColumns({
        quantitySold: formatClassicNumber(sumNumericRowKey(rows, 'quantitySold')),
        revenue: formatClassicNumber(sumNumericRowKey(rows, 'revenue')),
        costOfGoodsSold: formatClassicNumber(sumNumericRowKey(rows, 'costOfGoodsSold')),
        grossProfit: formatClassicNumber(sumNumericRowKey(rows, 'grossProfit'))
      });
    case 'incoming-items':
    case 'outgoing-items':
    case 'stock-edit-report':
      return withVisibleColumns({
        quantity: formatClassicNumber(sumNumericRowKey(rows, 'quantity'))
      });
    case 'today-in-out':
      if (useOverallTotals) {
        return withVisibleColumns({
          openingQty: sumFromMeta('totalOpeningQty'),
          inQty: sumFromMeta('totalInQty'),
          outQty: sumFromMeta('totalOutQty'),
          closingQty: sumFromMeta('totalClosingQty')
        });
      }
      return withVisibleColumns({
        openingQty: formatClassicNumber(sumNumericRowKey(rows, 'openingQty')),
        inQty: formatClassicNumber(sumNumericRowKey(rows, 'inQty')),
        outQty: formatClassicNumber(sumNumericRowKey(rows, 'outQty')),
        closingQty: formatClassicNumber(sumNumericRowKey(rows, 'closingQty'))
      });
    case 'inventory-stock':
      if (useOverallTotals) {
        return withVisibleColumns({
          quantity: sumFromMeta('totalQty'),
          reserved: sumFromMeta('totalReserved'),
          shortByQty: sumFromMeta('totalShortByQty')
        });
      }
      return withVisibleColumns({
        quantity: formatClassicNumber(sumNumericRowKey(rows, 'quantity')),
        reserved: formatClassicNumber(sumNumericRowKey(rows, 'reserved')),
        shortByQty: formatClassicNumber(sumNumericRowKey(rows, 'shortByQty'))
      });
    case 'inventory-movement':
      if (useOverallTotals) {
        return withVisibleColumns({
          quantity: formatClassicNumber(toNumberValue(meta.inboundQty) + toNumberValue(meta.outboundQty))
        });
      }
      return withVisibleColumns({
        quantity: formatClassicNumber(sumNumericRowKey(rows, 'quantity'))
      });
    case 'service-jobs-status':
      if (useOverallTotals) {
        return withVisibleColumns({
          unassignedMinutes: sumFromMeta('totalUnassignedMinutes'),
          onLiftMinutes: sumFromMeta('totalOnLiftMinutes'),
          inspectionMinutes: sumFromMeta('totalInspectionMinutes'),
          grandTotal: sumFromMeta('totalGrandTotal')
        });
      }
      return withVisibleColumns({
        unassignedMinutes: formatClassicNumber(sumNumericRowKey(rows, 'unassignedMinutes')),
        onLiftMinutes: formatClassicNumber(sumNumericRowKey(rows, 'onLiftMinutes')),
        inspectionMinutes: formatClassicNumber(sumNumericRowKey(rows, 'inspectionMinutes')),
        grandTotal: formatClassicNumber(sumNumericRowKey(rows, 'grandTotal'))
      });
    case 'employee':
      if (useOverallTotals) {
        return withVisibleColumns({
          basicSalary: sumFromMeta('totalBasicSalary')
        });
      }
      return withVisibleColumns({
        basicSalary: formatClassicNumber(sumNumericRowKey(rows, 'basicSalary'))
      });
    case 'financial-summary':
      if (useOverallTotals) {
        return withVisibleColumns({
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'inter-shop-transfers':
      if (useOverallTotals && isRecord(meta.totals)) {
        return withVisibleColumns({
          quantityRequested: formatClassicNumber(toNumberValue(meta.totals.requested)),
          quantityApproved: formatClassicNumber(toNumberValue(meta.totals.approved)),
          quantityDispatched: formatClassicNumber(toNumberValue(meta.totals.dispatched)),
          quantityReceived: formatClassicNumber(toNumberValue(meta.totals.received)),
          quantityReturned: formatClassicNumber(toNumberValue(meta.totals.returned))
        });
      }
      return withVisibleColumns({
        quantityRequested: formatClassicNumber(sumNumericRowKey(rows, 'quantityRequested')),
        quantityApproved: formatClassicNumber(sumNumericRowKey(rows, 'quantityApproved')),
        quantityDispatched: formatClassicNumber(sumNumericRowKey(rows, 'quantityDispatched')),
        quantityReceived: formatClassicNumber(sumNumericRowKey(rows, 'quantityReceived')),
        quantityReturned: formatClassicNumber(sumNumericRowKey(rows, 'quantityReturned'))
      });
    case 'bike-wash-report':
    case 'electrician-labour':
    case 'machining-amount':
    case 'seat-poshish':
    case 'wheel-balancing-report':
    case 'wheel-balancing-new':
    case 'computer-fee':
      if (useOverallTotals) {
        return withVisibleColumns({
          qty: sumFromMeta('totalQty'),
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'commission-report':
      if (useOverallTotals) {
        return withVisibleColumns({
          jobs: sumFromMeta('jobs'),
          labourAmount: sumFromMeta('labourAmount'),
          partsAmount: sumFromMeta('partsAmount'),
          billedAmount: sumFromMeta('billedAmount'),
          dueAmount: sumFromMeta('dueAmount'),
          commissionBase: sumFromMeta('commissionBase')
        });
      }
      return withVisibleColumns({
        jobs: formatClassicNumber(sumNumericRowKey(rows, 'jobs')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        partsAmount: formatClassicNumber(sumNumericRowKey(rows, 'partsAmount')),
        billedAmount: formatClassicNumber(sumNumericRowKey(rows, 'billedAmount')),
        dueAmount: formatClassicNumber(sumNumericRowKey(rows, 'dueAmount')),
        commissionBase: formatClassicNumber(sumNumericRowKey(rows, 'commissionBase'))
      });
    case 'daily-labour-amount':
      if (useOverallTotals) {
        return withVisibleColumns({
          jobs: sumFromMeta('jobs'),
          labourAmount: sumFromMeta('labourAmount')
        });
      }
      return withVisibleColumns({
        jobs: formatClassicNumber(sumNumericRowKey(rows, 'jobs')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount'))
      });
    case 'labour-over-500':
      if (useOverallTotals) {
        return withVisibleColumns({
          labourAmount: sumFromMeta('labourAmount'),
          partsAmount: sumFromMeta('partsAmount'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        partsAmount: formatClassicNumber(sumNumericRowKey(rows, 'partsAmount')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'daily-invoices-sales':
      if (useOverallTotals) {
        return withVisibleColumns({
          invoices: sumFromMeta('invoices'),
          sales: sumFromMeta('totalSales'),
          paid: sumFromMeta('totalPaid'),
          due: sumFromMeta('totalDue')
        });
      }
      return withVisibleColumns({
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        sales: formatClassicNumber(sumNumericRowKey(rows, 'sales')),
        paid: formatClassicNumber(sumNumericRowKey(rows, 'paid')),
        due: formatClassicNumber(sumNumericRowKey(rows, 'due'))
      });
    case 'service-cash-profit-expense':
      if (useOverallTotals) {
        return withVisibleColumns({
          invoices: sumFromMeta('invoices'),
          sales: sumFromMeta('totalSales'),
          paid: sumFromMeta('totalPaid'),
          expenses: sumFromMeta('totalExpense'),
          cashInHand: sumFromMeta('cashInHand'),
          dailyProfit: sumFromMeta('dailyProfit')
        });
      }
      return withVisibleColumns({
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        sales: formatClassicNumber(sumNumericRowKey(rows, 'sales')),
        paid: formatClassicNumber(sumNumericRowKey(rows, 'paid')),
        expenses: formatClassicNumber(sumNumericRowKey(rows, 'expenses')),
        cashInHand: formatClassicNumber(sumNumericRowKey(rows, 'cashInHand')),
        dailyProfit: formatClassicNumber(sumNumericRowKey(rows, 'dailyProfit'))
      });
    case 'liftwise-report-details':
      if (useOverallTotals) {
        return withVisibleColumns({
          timeMinutes: sumFromMeta('totalTimeMinutes'),
          labourAmount: sumFromMeta('totalLabourAmount'),
          partsAmount: sumFromMeta('totalPartsAmount'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        timeMinutes: formatClassicNumber(sumNumericRowKey(rows, 'timeMinutes')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        partsAmount: formatClassicNumber(sumNumericRowKey(rows, 'partsAmount')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'liftwise-percentage':
      if (useOverallTotals) {
        return withVisibleColumns({
          jobs: sumFromMeta('jobs'),
          revenue: sumFromMeta('totalRevenue'),
          jobsPct: formatClassicNumber(toNumberValue(meta.jobs) > 0 ? 100 : 0),
          revenuePct: formatClassicNumber(toNumberValue(meta.totalRevenue) > 0 ? 100 : 0)
        });
      }
      return withVisibleColumns({
        jobs: formatClassicNumber(sumNumericRowKey(rows, 'jobs')),
        revenue: formatClassicNumber(sumNumericRowKey(rows, 'revenue')),
        jobsPct: formatClassicNumber(sumNumericRowKey(rows, 'jobsPct')),
        revenuePct: formatClassicNumber(sumNumericRowKey(rows, 'revenuePct'))
      });
    case 'liftwise-totals':
      if (useOverallTotals) {
        return withVisibleColumns({
          jobs: sumFromMeta('jobs'),
          labourAmount: sumFromMeta('totalLabourAmount'),
          partsAmount: sumFromMeta('totalPartsAmount'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        jobs: formatClassicNumber(sumNumericRowKey(rows, 'jobs')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        partsAmount: formatClassicNumber(sumNumericRowKey(rows, 'partsAmount')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'customers-data-bank':
      if (useOverallTotals) {
        return withVisibleColumns({
          visits: sumFromMeta('visits'),
          totalSpend: sumFromMeta('totalSpend')
        });
      }
      return withVisibleColumns({
        visits: formatClassicNumber(sumNumericRowKey(rows, 'visits')),
        totalSpend: formatClassicNumber(sumNumericRowKey(rows, 'totalSpend'))
      });
    case 'parts-labour-sales':
      if (useOverallTotals) {
        return withVisibleColumns({
          quantity: sumFromMeta('totalQty'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        quantity: formatClassicNumber(sumNumericRowKey(rows, 'quantity')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'credit-outstanding-dues':
      if (useOverallTotals) {
        return withVisibleColumns({
          netTotal: sumFromMeta('totalNet'),
          paidTotal: sumFromMeta('totalPaid'),
          dueTotal: sumFromMeta('totalDue')
        });
      }
      return withVisibleColumns({
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal')),
        paidTotal: formatClassicNumber(sumNumericRowKey(rows, 'paidTotal')),
        dueTotal: formatClassicNumber(sumNumericRowKey(rows, 'dueTotal'))
      });
    case 'discount-report':
      if (useOverallTotals) {
        return withVisibleColumns({
          subTotal: sumFromMeta('totalSubTotal'),
          discountTotal: sumFromMeta('discountTotal'),
          netTotal: sumFromMeta('totalNet')
        });
      }
      return withVisibleColumns({
        subTotal: formatClassicNumber(sumNumericRowKey(rows, 'subTotal')),
        discountTotal: formatClassicNumber(sumNumericRowKey(rows, 'discountTotal')),
        netTotal: formatClassicNumber(sumNumericRowKey(rows, 'netTotal'))
      });
    case 'service-parts-sale-report':
      if (useOverallTotals) {
        return withVisibleColumns({
          qty: sumFromMeta('totalQty'),
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'service-parts-sale-liftwise':
      if (useOverallTotals) {
        return withVisibleColumns({
          invoices: sumFromMeta('totalInvoices'),
          qty: sumFromMeta('totalQty'),
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'service-parts-sale':
      if (useOverallTotals) {
        return withVisibleColumns({
          invoices: sumFromMeta('totalInvoices'),
          qty: sumFromMeta('totalQty'),
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        invoices: formatClassicNumber(sumNumericRowKey(rows, 'invoices')),
        qty: formatClassicNumber(sumNumericRowKey(rows, 'qty')),
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'returns-report':
      if (useOverallTotals) {
        return withVisibleColumns({
          amount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        amount: formatClassicNumber(sumNumericRowKey(rows, 'amount'))
      });
    case 'time-consumed':
      if (useOverallTotals) {
        return withVisibleColumns({
          timeMinutes: sumFromMeta('totalMinutes'),
          labourAmount: sumFromMeta('totalLabourAmount'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        timeMinutes: formatClassicNumber(sumNumericRowKey(rows, 'timeMinutes')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'liftwise-targets': {
      const achievementTotal =
        toNumberValue(meta.totalTargetJobs) > 0
          ? Number(((toNumberValue(meta.totalActualJobs) / toNumberValue(meta.totalTargetJobs)) * 100).toFixed(2))
          : 0;
      if (useOverallTotals) {
        return withVisibleColumns({
          actualJobs: sumFromMeta('totalActualJobs'),
          targetJobs: sumFromMeta('totalTargetJobs'),
          achievementPct: formatClassicNumber(achievementTotal)
        });
      }
      return withVisibleColumns({
        actualJobs: formatClassicNumber(sumNumericRowKey(rows, 'actualJobs')),
        targetJobs: formatClassicNumber(sumNumericRowKey(rows, 'targetJobs')),
        achievementPct: formatClassicNumber(sumNumericRowKey(rows, 'achievementPct'))
      });
    }
    case 'multiple-visits':
      if (useOverallTotals) {
        return withVisibleColumns({
          visits: sumFromMeta('visits')
        });
      }
      return withVisibleColumns({
        visits: formatClassicNumber(sumNumericRowKey(rows, 'visits'))
      });
    case 'leftout-customers':
      if (useOverallTotals) {
        return withVisibleColumns({
          waitingMinutes: sumFromMeta('totalWaitingMinutes'),
          totalAmount: sumFromMeta('totalAmount')
        });
      }
      return withVisibleColumns({
        waitingMinutes: formatClassicNumber(sumNumericRowKey(rows, 'waitingMinutes')),
        totalAmount: formatClassicNumber(sumNumericRowKey(rows, 'totalAmount'))
      });
    case 'incentive-calculation':
      if (useOverallTotals) {
        return withVisibleColumns({
          jobs: sumFromMeta('jobs'),
          labourAmount: sumFromMeta('labourAmount'),
          partsAmount: sumFromMeta('partsAmount'),
          billedAmount: sumFromMeta('billedAmount'),
          incentiveBase: sumFromMeta('incentiveBase')
        });
      }
      return withVisibleColumns({
        jobs: formatClassicNumber(sumNumericRowKey(rows, 'jobs')),
        labourAmount: formatClassicNumber(sumNumericRowKey(rows, 'labourAmount')),
        partsAmount: formatClassicNumber(sumNumericRowKey(rows, 'partsAmount')),
        billedAmount: formatClassicNumber(sumNumericRowKey(rows, 'billedAmount')),
        incentiveBase: formatClassicNumber(sumNumericRowKey(rows, 'incentiveBase'))
      });
    case 'average-bikes':
      if (useOverallTotals) {
        return withVisibleColumns({
          bikes: sumFromMeta('totalBikes')
        });
      }
      return withVisibleColumns({
        bikes: formatClassicNumber(sumNumericRowKey(rows, 'bikes'))
      });
    default:
      return withVisibleColumns(useOverallTotals ? {} : getAutomaticClassicFooterValues(columnKeys, rows));
  }
}

function formatPercent(value: number): string {
  return `${Number(value.toFixed(1))}%`;
}

function getCustomerLabel(row: ReportRow): string {
  if (isRecord(row.customer)) {
    return String(row.customer.fullName ?? row.customer.name ?? row.customer.code ?? 'Walk-in');
  }
  if (typeof row.customerName === 'string' && row.customerName) {
    return row.customerName;
  }
  if (typeof row.customer === 'string' && row.customer) {
    return row.customer;
  }
  return 'Walk-in';
}

function getPartLabel(part: Record<string, unknown> | null, item: Record<string, unknown>): string {
  if (part) {
    const code = part.code ? String(part.code) : '';
    const name = part.name ? String(part.name) : '';
    if (code && name) {
      return `${code} - ${name}`;
    }
    if (name) {
      return name;
    }
    if (code) {
      return code;
    }
  }
  if (item.description && String(item.description).trim()) {
    return String(item.description);
  }
  return 'Item';
}

function formatWholeNumber(value: number): string {
  return Math.round(value).toLocaleString('en-PK');
}

function getMetricTone(index: number): ReportVisualMetric['tone'] {
  const tones: Array<NonNullable<ReportVisualMetric['tone']>> = ['emerald', 'ink', 'blue', 'gold'];
  return tones[index % tones.length];
}

function capRows(rows: string[][], limit = 6): string[][] {
  return rows.slice(0, limit);
}

function getReportRowKey(row: ReportRow, index: number): string {
  const preferredKey = row.id ?? row.code ?? row.invoiceNo ?? row.orderNo ?? row.jobNo ?? row.requestNo;
  return typeof preferredKey === 'string' && preferredKey ? preferredKey : `row-${index}`;
}

function getReportRowLabel(row: ReportRow, index: number): string {
  const preferredLabel = row.invoiceNo ?? row.jobNo ?? row.requestNo ?? row.orderNo ?? row.code;
  return typeof preferredLabel === 'string' && preferredLabel ? preferredLabel : `Row ${index + 1}`;
}

type ReportExportFormat = 'csv' | 'pdf' | 'xlsx';
type CustomReportDeliveryArtifact = NonNullable<CustomReportDelivery['artifacts']>[number];
type CustomReportDeliveryDispatch = NonNullable<CustomReportDelivery['dispatches']>[number];

function parseCustomDeliveryArtifactFormat(value: string): ReportExportFormat | null {
  const normalized = value.trim().toLowerCase();
  return normalized === 'csv' || normalized === 'pdf' || normalized === 'xlsx' ? normalized : null;
}

function getCustomDeliveryDispatchColor(status: CustomReportDeliveryDispatch['status']) {
  switch (status) {
    case 'DELIVERED':
      return 'green';
    case 'FAILED':
      return 'red';
    case 'SKIPPED':
      return 'gold';
    case 'PENDING_CONFIG':
      return 'blue';
    default:
      return 'default';
  }
}

function formatCustomDeliveryDispatchLabel(channel: CustomReportDeliveryDispatch['channel']) {
  switch (channel) {
    case 'IN_APP':
      return 'In-App';
    case 'EMAIL':
      return 'Email';
    case 'WHATSAPP':
      return 'WhatsApp';
    default:
      return channel;
  }
}

function formatFileSizeLabel(bytes?: number | null) {
  if (!bytes || bytes <= 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function slugifyReportName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function downloadBlobFile(blob: Blob, filename: string) {
  const downloadUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = downloadUrl;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}

function escapeCsvCell(value: unknown): string {
  const normalized = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

type ReportMasterCacheKey =
  | 'customers'
  | 'suppliers'
  | 'categories'
  | 'parts'
  | 'serviceTypes'
  | 'platforms'
  | 'employees'
  | 'accountHeads';

interface ReportMasterCacheValue {
  rows: SelectOptionRow[];
  loadedAt: number;
}

type ReportMasterCacheEntry = Partial<Record<ReportMasterCacheKey, ReportMasterCacheValue>>;

const REPORT_MASTER_CACHE_TTL_MS = 2 * 60 * 1000;

export default function ReportsPageContent() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, setSelectedShopId, shops, user, analyticsShopIds, setAnalyticsShopIds } = useAuth();
  const reportAccessSet = useMemo(() => new Set(user?.reportAccess ?? []), [user?.reportAccess]);
  const canUseAiDetailedPrint = Boolean(user?.roles.includes('System Admin') || user?.aiAccess?.includes('assistant-detailed-print'));
  const [reportKey, setReportKey] = useState<ReportKey>('sales');
  const [customReportDefinitions, setCustomReportDefinitions] = useState<CustomReportDefinition[]>([]);
  const [customReportDeliveries, setCustomReportDeliveries] = useState<CustomReportDelivery[]>([]);
  const [customReportsLoaded, setCustomReportsLoaded] = useState(false);
  const [customReportsLoading, setCustomReportsLoading] = useState(false);
  const [activeCustomReportId, setActiveCustomReportId] = useState<string | null>(null);
  const [activeCustomReportDeliveryId, setActiveCustomReportDeliveryId] = useState<string | null>(null);
  const [managementPackKey, setManagementPackKey] = useState<string>('all');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [meta, setMeta] = useState<ReportMeta>({});
  const [reportGeneratedAt, setReportGeneratedAt] = useState<Dayjs | null>(null);
  const [reportSearch, setReportSearch] = useState('');
  const deferredReportSearch = useDeferredValue(reportSearch);
  const [reportPage, setReportPage] = useState(1);
  const [reportPageSize, setReportPageSize] = useState(DEFAULT_PAGED_REPORT_SIZE);
  const [selectedReportRowKey, setSelectedReportRowKey] = useState<string | null>(null);
  const [reportLoadError, setReportLoadError] = useState<string | null>(null);
  const [serviceSuiteTab, setServiceSuiteTab] = useState<ServiceSuiteTabKey>('reports');

  const [customers, setCustomers] = useState<SelectOptionRow[]>([]);
  const [suppliers, setSuppliers] = useState<SelectOptionRow[]>([]);
  const [categories, setCategories] = useState<SelectOptionRow[]>([]);
  const [parts, setParts] = useState<SelectOptionRow[]>([]);
  const [serviceTypes, setServiceTypes] = useState<SelectOptionRow[]>([]);
  const [partsLabourItemOptions, setPartsLabourItemOptions] = useState<Array<{ value: string; label: string; itemType: string }>>([]);
  const [platforms, setPlatforms] = useState<SelectOptionRow[]>([]);
  const [employees, setEmployees] = useState<SelectOptionRow[]>([]);
  const [accountHeads, setAccountHeads] = useState<SelectOptionRow[]>([]);
  const deferredCustomers = useDeferredValue(customers);
  const deferredSuppliers = useDeferredValue(suppliers);
  const deferredCategories = useDeferredValue(categories);
  const deferredParts = useDeferredValue(parts);
  const deferredServiceTypes = useDeferredValue(serviceTypes);
  const deferredPlatforms = useDeferredValue(platforms);
  const deferredEmployees = useDeferredValue(employees);
  const deferredAccountHeads = useDeferredValue(accountHeads);
  const [aiModels, setAiModels] = useState<AiModelOption[]>([]);
  const [aiModelId, setAiModelId] = useState<string>();
  const [assistantDayKey, setAssistantDayKey] = useState<string>(() => buildReportsAssistantDayKey());
  const [assistantListMode, setAssistantListMode] = useState<'active' | 'archived'>('active');
  const [assistantSessions, setAssistantSessions] = useState<ReportsAssistantSessionSummary[]>([]);
  const [assistantSessionsLoading, setAssistantSessionsLoading] = useState(false);
  const [assistantSearch, setAssistantSearch] = useState('');
  const [assistantSearchLoading, setAssistantSearchLoading] = useState(false);
  const [assistantSearchResults, setAssistantSearchResults] = useState<ReportsAssistantSessionSummary[]>([]);
  const [assistantViewedAtMap, setAssistantViewedAtMap] = useState<Record<string, string>>({});
  const [assistantPinnedOnly, setAssistantPinnedOnly] = useState(false);
  const [reportsAiConfig, setReportsAiConfig] = useState<ReportsAiConfigState>({
    reportPresets: [],
    operationsPresets: [],
    roleTemplates: [DEFAULT_REPORTS_AI_ROLE_TEMPLATE]
  });
  const [reportsAiWorkspaceVisible, setReportsAiWorkspaceVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    try {
      return window.localStorage.getItem(REPORTS_AI_WORKSPACE_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [reportsCustomStripVisible, setReportsCustomStripVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') {
      return false;
    }
    try {
      return window.localStorage.getItem(REPORTS_CUSTOM_STRIP_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [reportAiSessionId, setReportAiSessionId] = useState<string | null>(null);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [reportAiExpanded, setReportAiExpanded] = useState(false);
  const [reportAiTemplateKey, setReportAiTemplateKey] = useState<string>('owner');
  const [operationsAiSessionId, setOperationsAiSessionId] = useState<string | null>(null);
  const [operationsMessages, setOperationsMessages] = useState<AiChatMessage[]>([]);
  const [operationsPrompt, setOperationsPrompt] = useState('');
  const [operationsLoading, setOperationsLoading] = useState(false);
  const [operationsAiExpanded, setOperationsAiExpanded] = useState(false);
  const [operationsAiTemplateKey, setOperationsAiTemplateKey] = useState<string>('owner');
  const [operationsShopIds, setOperationsShopIds] = useState<string[]>([]);
  const [operationsFrom, setOperationsFrom] = useState<Dayjs | null>(dayjs().startOf('month'));
  const [operationsTo, setOperationsTo] = useState<Dayjs | null>(dayjs());
  const processedLinkedReportSearchRef = useRef<string>('');
  const reportMasterCacheRef = useRef<Record<string, ReportMasterCacheEntry>>({});
  const reportsAssistantMigrationDoneRef = useRef<string>('');
  const loadedReportsAssistantDayKeyRef = useRef<string | null>(null);
  const [pendingLinkedReportRequest, setPendingLinkedReportRequest] = useState<{
    reportKey: ReportKey;
    shopId?: string;
    lowStockOnly?: string;
  } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(REPORTS_AI_WORKSPACE_STORAGE_KEY, reportsAiWorkspaceVisible ? 'true' : 'false');
    } catch {
      // Ignore storage errors and keep the workspace usable.
    }
  }, [reportsAiWorkspaceVisible]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      window.localStorage.setItem(REPORTS_CUSTOM_STRIP_STORAGE_KEY, reportsCustomStripVisible ? 'true' : 'false');
    } catch {
      // Ignore storage errors and keep the workspace usable.
    }
  }, [reportsCustomStripVisible]);

  useEffect(() => {
    setCustomReportsLoaded(false);
    setCustomReportsLoading(false);
    setCustomReportDefinitions([]);
    setCustomReportDeliveries([]);
    setActiveCustomReportId(null);
    setActiveCustomReportDeliveryId(null);
  }, [user?.id]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible) {
      return;
    }
    if (reportsAiConfig.reportPresets.length > 0 && reportsAiConfig.operationsPresets.length > 0 && reportsAiConfig.roleTemplates.length > 1) {
      return;
    }
    let cancelled = false;
    void import('./reports/reportsAiConfig')
      .then((module) => {
        if (cancelled) {
          return;
        }
        setReportsAiConfig({
          reportPresets: module.REPORT_AI_PRESETS,
          operationsPresets: module.OPERATIONS_AI_PRESETS,
          roleTemplates: module.AI_ROLE_TEMPLATES
        });
      });
    return () => {
      cancelled = true;
    };
  }, [reportsAiWorkspaceVisible, reportsAiConfig.operationsPresets.length, reportsAiConfig.reportPresets.length, reportsAiConfig.roleTemplates.length]);
  const [pendingCustomReportLoad, setPendingCustomReportLoad] = useState<{
    reportKey: ReportKey;
    shopIds?: string[];
  } | null>(null);
  const [pendingManagementPackLoad, setPendingManagementPackLoad] = useState<{
    reportKey: ReportKey;
  } | null>(null);

  const [filters, setFilters] = useState<ReportFilters>({
    from: dayjs().startOf('month'),
    to: dayjs(),
    payrollMonth: dayjs().format('YYYY-MM')
  });

  const userRoles = useMemo(() => user?.roles ?? [], [user?.roles]);
  const isSystemAdmin = userRoles.includes('System Admin');
  const normalizedReportScopeShopIds = useMemo(() => {
    const validShopIds = new Set(shops.map((shop) => shop.id));
    if (isSystemAdmin) {
      const nextIds = analyticsShopIds.filter((shopId) => validShopIds.has(shopId));
      return nextIds.length ? nextIds : shops.map((shop) => shop.id);
    }
    return selectedShopId && validShopIds.has(selectedShopId) ? [selectedShopId] : [];
  }, [analyticsShopIds, isSystemAdmin, selectedShopId, shops]);
  const selectedSingleReportShopId = normalizedReportScopeShopIds.length === 1 ? normalizedReportScopeShopIds[0] : '';
  const isMultiShopsReportScope = isSystemAdmin && normalizedReportScopeShopIds.length !== 1;
  const isAllShopsReportScope = isSystemAdmin && normalizedReportScopeShopIds.length === shops.length;
  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedSingleReportShopId) ?? null,
    [selectedSingleReportShopId, shops]
  );
  const buildReportAssistantScope = useCallback(
    () => ({
      shopIds: normalizedReportScopeShopIds,
      from: filters.from?.startOf('day').toISOString(),
      to: filters.to?.endOf('day').toISOString()
    }),
    [filters.from, filters.to, normalizedReportScopeShopIds]
  );
  const buildOperationsAssistantScope = useCallback(
    () => ({
      shopIds: (operationsShopIds.length ? operationsShopIds : normalizedReportScopeShopIds),
      from: operationsFrom?.startOf('day').toISOString(),
      to: operationsTo?.endOf('day').toISOString()
    }),
    [normalizedReportScopeShopIds, operationsFrom, operationsShopIds, operationsTo]
  );
  const assistantDayLabel = useMemo(() => formatReportsAssistantDayLabel(assistantDayKey).toUpperCase(), [assistantDayKey]);
  const refreshAssistantSessions = useCallback(
    async (nextMode?: 'active' | 'archived') => {
      if (!user?.id) {
        setAssistantSessions([]);
        return [];
      }
      setAssistantSessionsLoading(true);
      try {
        const response = await api.get<ReportsAssistantSessionSummary[]>('/ai/report-sessions', {
          params: {
            archived: (nextMode ?? assistantListMode) === 'archived' ? 'true' : 'false'
          }
        });
        setAssistantSessions(sortReportsAssistantSessions(response.data, nextMode ?? assistantListMode));
        return response.data;
      } catch {
        setAssistantSessions([]);
        return [];
      } finally {
        setAssistantSessionsLoading(false);
      }
    },
    [assistantListMode, user?.id]
  );

  const migrateStoredAssistantChats = useCallback(
    async (knownSessions: ReportsAssistantSessionSummary[]) => {
      if (!user?.id || reportsAssistantMigrationDoneRef.current === user.id) {
        return;
      }

      const knownKeys = new Set(knownSessions.map((session) => `${session.kind}:${getReportsAssistantSessionDayKey(session)}`));
      const migrations: Array<Promise<unknown>> = [];
      let shouldRetryLater = false;

      (['report', 'operations'] as ReportsAssistantKind[]).forEach((kind) => {
        const storedDayKeys = listStoredReportsAssistantDayKeys(user.id, kind);
        if (!storedDayKeys.length) {
          return;
        }
        const scope = kind === 'report' ? buildReportAssistantScope() : buildOperationsAssistantScope();
        if (!scope.shopIds.length) {
          shouldRetryLater = true;
          return;
        }
        storedDayKeys.forEach((dayKey) => {
          if (knownKeys.has(`${kind}:${dayKey}`)) {
            return;
          }
          const storedConversation = readStoredReportsAssistantConversation(user.id, kind, dayKey);
          if (!storedConversation || storedConversation.messages.length === 0) {
            return;
          }

          const createdAt = dayjs(dayKey).hour(12).minute(0).second(0).millisecond(0).toISOString();
          const updatedAt = storedConversation.updatedAt || createdAt;
          migrations.push(
            api.post('/ai/report-sessions', {
              name: formatReportsAssistantDayLabel(dayKey),
              assistant: kind,
              modelConfigId: aiModelId,
              scope,
              createdAt,
              updatedAt,
              messages: storedConversation.messages.map((entry) => ({
                role: entry.role,
                content: entry.content,
                createdAt: entry.createdAt || updatedAt
              }))
            }).then(() => {
              removeStoredReportsAssistantConversation(user.id, kind, dayKey);
            })
          );
        });
      });

      if (shouldRetryLater) {
        return;
      }
      reportsAssistantMigrationDoneRef.current = user.id;
      if (!migrations.length) {
        return;
      }
      await Promise.allSettled(migrations);
      await refreshAssistantSessions();
    },
    [aiModelId, buildOperationsAssistantScope, buildReportAssistantScope, refreshAssistantSessions, user?.id]
  );

  const searchableAssistantSessions = useMemo(
    () =>
      sortReportsAssistantSessions([...assistantSessions, ...assistantSearchResults], 'active').filter(
        (session, index, allSessions) => allSessions.findIndex((entry) => entry.id === session.id) === index
      ),
    [assistantSearchResults, assistantSessions]
  );
  const assistantDaySummaries = useMemo<ReportsAssistantDaySummary[]>(
    () =>
      buildReportsAssistantDaySummaries(searchableAssistantSessions, {
        listMode: assistantListMode,
        activeDayKey: assistantDayKey,
        aiMessages,
        operationsMessages,
        includeSyntheticDay: true
      }),
    [aiMessages, assistantDayKey, assistantListMode, operationsMessages, searchableAssistantSessions]
  );
  const displayedAssistantSessions = useMemo(
    () => (assistantSearch.trim() ? searchableAssistantSessions : assistantSessions),
    [assistantSearch, assistantSessions, searchableAssistantSessions]
  );
  const displayedAssistantDaySummaries = useMemo<ReportsAssistantDaySummary[]>(
    () =>
      buildReportsAssistantDaySummaries(displayedAssistantSessions, {
        listMode: assistantListMode,
        activeDayKey: assistantDayKey,
        aiMessages,
        operationsMessages,
        includeSyntheticDay: !assistantSearch.trim()
      }),
    [aiMessages, assistantDayKey, assistantListMode, assistantSearch, displayedAssistantSessions, operationsMessages]
  );
  const visibleAssistantDaySummaries = useMemo(
    () => (assistantPinnedOnly ? displayedAssistantDaySummaries.filter((summary) => summary.isPinned) : displayedAssistantDaySummaries),
    [assistantPinnedOnly, displayedAssistantDaySummaries]
  );
  const selectedAssistantDaySummary = useMemo(
    () => assistantDaySummaries.find((summary) => summary.dayKey === assistantDayKey) ?? null,
    [assistantDayKey, assistantDaySummaries]
  );
  const groupedAssistantDaySummaries = useMemo(
    () =>
      ['TODAY', 'YESTERDAY', 'OLDER']
        .map((groupLabel) => ({
          key: groupLabel,
          label: groupLabel,
          items: visibleAssistantDaySummaries.filter((summary) => summary.groupLabel === groupLabel)
        }))
        .map((group) => ({
          ...group,
          unreadCount: group.items.filter((summary) => {
            if (summary.isArchived || !summary.latestAssistantReplyAt) {
              return false;
            }
            const viewedAt = assistantViewedAtMap[summary.dayKey];
            return !viewedAt || dayjs(summary.latestAssistantReplyAt).isAfter(dayjs(viewedAt));
          }).length
        }))
        .filter((group) => group.items.length > 0),
    [assistantViewedAtMap, visibleAssistantDaySummaries]
  );

  useEffect(() => {
    const now = dayjs();
    const msUntilNextDay = now.endOf('day').add(1, 'second').diff(now);
    const timeoutId = window.setTimeout(() => {
      setAssistantListMode('active');
      setAssistantDayKey(buildReportsAssistantDayKey());
    }, Math.max(msUntilNextDay, 1000));

    return () => window.clearTimeout(timeoutId);
  }, [assistantDayKey]);

  useEffect(() => {
    setAssistantListMode('active');
    setAssistantDayKey(buildReportsAssistantDayKey());
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      loadedReportsAssistantDayKeyRef.current = null;
      setAssistantSessions([]);
      setAssistantSearchResults([]);
      setAssistantViewedAtMap({});
      setReportAiSessionId(null);
      setOperationsAiSessionId(null);
      setAiMessages([]);
      setAiPrompt('');
      setReportAiTemplateKey('owner');
      setOperationsMessages([]);
      setOperationsPrompt('');
      setOperationsAiTemplateKey('owner');
      return;
    }
    if (!reportsAiWorkspaceVisible) {
      return;
    }
    void refreshAssistantSessions();
  }, [refreshAssistantSessions, reportsAiWorkspaceVisible, user?.id]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible || !user?.id || reportsAssistantMigrationDoneRef.current === user.id) {
      return;
    }
    void migrateStoredAssistantChats(assistantSessions);
  }, [assistantSessions, migrateStoredAssistantChats, reportsAiWorkspaceVisible, user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setAssistantViewedAtMap({});
      return;
    }
    if (!reportsAiWorkspaceVisible) {
      return;
    }
    setAssistantViewedAtMap(readStoredReportsAssistantViewed(user.id));
  }, [reportsAiWorkspaceVisible, user?.id]);

  useEffect(() => {
    if (!user?.id || !reportsAiWorkspaceVisible) {
      return;
    }
    writeStoredReportsAssistantViewed(user.id, assistantViewedAtMap);
  }, [assistantViewedAtMap, reportsAiWorkspaceVisible, user?.id]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible) {
      setAssistantSearchResults([]);
      setAssistantSearchLoading(false);
      return;
    }
    const normalizedQuery = assistantSearch.trim();
    if (!user?.id || !normalizedQuery) {
      setAssistantSearchResults([]);
      setAssistantSearchLoading(false);
      return;
    }

    let cancelled = false;
    setAssistantSearchLoading(true);

    const timeoutId = window.setTimeout(() => {
      void api
        .get<ReportsAssistantSessionSummary[]>('/ai/report-sessions', {
          params: {
            q: normalizedQuery,
            includeArchived: true
          }
        })
        .then((response) => {
          if (cancelled) {
            return;
          }
          setAssistantSearchResults(sortReportsAssistantSessions(response.data, 'active'));
        })
        .catch(() => {
          if (cancelled) {
            return;
          }
          setAssistantSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) {
            setAssistantSearchLoading(false);
          }
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [assistantSearch, reportsAiWorkspaceVisible, user?.id]);

  useEffect(() => {
    if (assistantListMode !== 'archived') {
      return;
    }
    if (!groupedAssistantDaySummaries.some((group) => group.items.some((item) => item.dayKey === assistantDayKey))) {
      const firstArchived = groupedAssistantDaySummaries.flatMap((group) => group.items)[0];
      if (firstArchived) {
        setAssistantDayKey(firstArchived.dayKey);
      }
    }
  }, [assistantDayKey, assistantListMode, groupedAssistantDaySummaries]);

  useEffect(() => {
    if (!assistantPinnedOnly) {
      return;
    }
    const visibleDayKeys = new Set(groupedAssistantDaySummaries.flatMap((group) => group.items.map((item) => item.dayKey)));
    if (visibleDayKeys.size === 0 || visibleDayKeys.has(assistantDayKey)) {
      return;
    }
    const firstVisibleDay = groupedAssistantDaySummaries.flatMap((group) => group.items)[0];
    if (firstVisibleDay) {
      setAssistantListMode(firstVisibleDay.isArchived ? 'archived' : 'active');
      setAssistantDayKey(firstVisibleDay.dayKey);
    }
  }, [assistantDayKey, assistantPinnedOnly, groupedAssistantDaySummaries]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible) {
      return;
    }
    let cancelled = false;

    async function loadDaySessions() {
      const nextDayKey = selectedAssistantDaySummary?.dayKey ?? null;
      const dayChanged = loadedReportsAssistantDayKeyRef.current !== nextDayKey;
      if (dayChanged) {
        setAiPrompt((current) => (current.trim() ? current : ''));
        setOperationsPrompt((current) => (current.trim() ? current : ''));
      }

      if (!selectedAssistantDaySummary) {
        setReportAiSessionId(null);
        setOperationsAiSessionId(null);
        setAiMessages([]);
        setOperationsMessages([]);
        loadedReportsAssistantDayKeyRef.current = nextDayKey;
        return;
      }

      const [reportSession, operationsSession] = await Promise.all([
        selectedAssistantDaySummary.reportSessionId
          ? api.get<ReportsAssistantSessionDetail>(`/ai/report-sessions/${encodeURIComponent(selectedAssistantDaySummary.reportSessionId)}`).then((response) => response.data).catch(() => null)
          : Promise.resolve(null),
        selectedAssistantDaySummary.operationsSessionId
          ? api.get<ReportsAssistantSessionDetail>(`/ai/report-sessions/${encodeURIComponent(selectedAssistantDaySummary.operationsSessionId)}`).then((response) => response.data).catch(() => null)
          : Promise.resolve(null)
      ]);

      if (cancelled) {
        return;
      }

      setReportAiSessionId(reportSession?.id ?? selectedAssistantDaySummary.reportSessionId ?? null);
      setOperationsAiSessionId(operationsSession?.id ?? selectedAssistantDaySummary.operationsSessionId ?? null);
      setAiMessages(reportSession?.messages ?? []);
      setOperationsMessages(operationsSession?.messages ?? []);
      loadedReportsAssistantDayKeyRef.current = nextDayKey;
    }

    void loadDaySessions();
    return () => {
      cancelled = true;
    };
  }, [
    reportsAiWorkspaceVisible,
    selectedAssistantDaySummary?.dayKey,
    selectedAssistantDaySummary?.operationsSessionId,
    selectedAssistantDaySummary?.reportSessionId
  ]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible || !user?.id || !selectedAssistantDaySummary) {
      return;
    }
    setAssistantViewedAtMap((current) => ({
      ...current,
      [selectedAssistantDaySummary.dayKey]: new Date().toISOString()
    }));
  }, [reportsAiWorkspaceVisible, selectedAssistantDaySummary?.dayKey, selectedAssistantDaySummary?.lastUpdatedAt, user?.id]);

  useEffect(() => {
    if (!isSystemAdmin) {
      const scopedKey = normalizedReportScopeShopIds.join('|');
      const currentKey = operationsShopIds.join('|');
      if (scopedKey !== currentKey) {
        setOperationsShopIds(normalizedReportScopeShopIds);
      }
      return;
    }
    const validShopIds = new Set(shops.map((shop) => shop.id));
    const filtered = operationsShopIds.filter((shopId) => validShopIds.has(shopId));
    const filteredKey = filtered.join('|');
    const currentKey = operationsShopIds.join('|');
    const scopedKey = normalizedReportScopeShopIds.join('|');
    if (filteredKey === currentKey && currentKey.length > 0) {
      return;
    }
    if (!currentKey && !scopedKey) {
      return;
    }
    setOperationsShopIds(normalizedReportScopeShopIds.length ? normalizedReportScopeShopIds : filtered);
  }, [isSystemAdmin, normalizedReportScopeShopIds, operationsShopIds, shops]);
  const isMainStoreSelected = selectedShop?.code === 'MAIN';
  const isServiceShopSelected = selectedShop?.supportsServices === true;
  /** True for any shop that performs sales — parts shops OR service shops */
  const shopHasSales = selectedShop?.supportsSales === true || selectedShop?.supportsServices === true;
  const shopHasPurchasing = selectedShop?.supportsPurchasing === true;
  const showSuperAdminServiceSuite = isSystemAdmin && isServiceShopSelected;

  const resetReportState = useCallback((nextReportKey: ReportKey) => {
    setReportKey(nextReportKey);
    setRows([]);
    setMeta({});
    setReportGeneratedAt(null);
    setReportSearch('');
    setSelectedReportRowKey(null);
    setReportLoadError(null);
  }, []);

  const serviceSuiteReportKeys = useMemo<Record<Exclude<ServiceSuiteTabKey, 'sms'>, ReportKey[]>>(
    () => ({
      reports: [
        'service-bookings',
        'service-jobs-status',
        'bike-wash-report',
        'credit-outstanding-dues',
        'daily-invoices-sales',
        'liftwise-report-details',
        'liftwise-totals',
        'liftwise-percentage',
        'time-consumed',
        'multiple-visits',
        'average-bikes',
        'old-new-customers',
        'leftout-customers'
      ],
      expenses: [
        'service-cash-profit-expense',
        'daily-labour-amount',
        'labour-over-500',
        'discount-report',
        'commission-report',
        'machining-amount',
        'electrician-labour',
        'seat-poshish',
        'computer-fee',
        'incentive-calculation',
        'cash-ledger',
        'sales-ledger',
        'ledger-summary',
        'ledger-summary-last-payment',
        'sale-trend',
        'salesman-sale'
      ],
      claim: ['warranty'],
      'parts-stock': [
        'today-in-out',
        'incoming-items',
        'outgoing-items',
        'sale-invoices',
        'parts-labour-sales',
        'stock-edit-report',
        'sales-profit',
        'cost-of-goods-sold',
        'service-parts-sale-report',
        'service-parts-sale-liftwise',
        'service-parts-sale',
        'returns-report',
        'inventory-stock',
        'inventory-movement'
      ]
    }),
    []
  );

  const visibleReportOptions = useMemo(
    () =>
      reportOptions.filter((option) => {
        if (!canAccessReportByRole(userRoles, option.value) || !reportAccessSet.has(option.value)) {
          return false;
        }
        if (isMultiShopsReportScope) {
          return ALL_SHOPS_REPORT_KEYS.has(option.value);
        }
        // Sales/inventory reports: visible to any shop that does sales (parts or service)
        if (SALES_REPORT_KEYS.has(option.value) && !shopHasSales) {
          return false;
        }
        // Purchase reports: only for shops with purchasing enabled
        if (PURCHASING_REPORT_KEYS.has(option.value) && !shopHasPurchasing) {
          return false;
        }
        // Tyres/specialty reports: still MAIN store only
        if (MAIN_ONLY_REPORT_KEYS.has(option.value) && !isMainStoreSelected) {
          return false;
        }
        // Service suite reports: only for service shops
        if (SERVICE_SECTION_REPORT_KEYS.has(option.value) && !isServiceShopSelected) {
          return false;
        }
        return true;
      }),
    [isMainStoreSelected, isMultiShopsReportScope, isServiceShopSelected, shopHasPurchasing, shopHasSales, reportAccessSet, userRoles]
  );
  const visibleCustomReportDefinitions = useMemo(
    () => customReportDefinitions,
    [customReportDefinitions]
  );
  const activeCustomReportDefinition = useMemo(
    () =>
      visibleCustomReportDefinitions.find(
        (definition) => definition.id === activeCustomReportId && definition.baseReportKey === reportKey
      ) ?? null,
    [activeCustomReportId, reportKey, visibleCustomReportDefinitions]
  );
  const activeCustomReportDelivery = useMemo(
    () =>
      customReportDeliveries.find(
        (delivery) => delivery.id === activeCustomReportDeliveryId && delivery.baseReportKey === reportKey
      ) ?? null,
    [activeCustomReportDeliveryId, customReportDeliveries, reportKey]
  );

  useEffect(() => {
    if (activeCustomReportId && !activeCustomReportDefinition) {
      setActiveCustomReportId(null);
    }
  }, [activeCustomReportDefinition, activeCustomReportId]);
  useEffect(() => {
    if (activeCustomReportDeliveryId && !activeCustomReportDelivery) {
      setActiveCustomReportDeliveryId(null);
    }
  }, [activeCustomReportDelivery, activeCustomReportDeliveryId]);

  const visibleManagementPacks = useMemo(
    () =>
      MANAGEMENT_PACKS.filter((pack) => {
        if (pack.key === 'all') {
          return true;
        }
        return visibleReportOptions.some((option) => pack.reportKeys.includes(option.value));
      }),
    [visibleReportOptions]
  );

  const activeManagementPack = useMemo(
    () => visibleManagementPacks.find((pack) => pack.key === managementPackKey) ?? visibleManagementPacks[0] ?? MANAGEMENT_PACKS[0],
    [managementPackKey, visibleManagementPacks]
  );

  const suiteScopedVisibleReportOptions = useMemo(() => {
    if (!showSuperAdminServiceSuite || serviceSuiteTab === 'sms') {
      return visibleReportOptions;
    }
    const allowedKeys = new Set(serviceSuiteReportKeys[serviceSuiteTab]);
    return visibleReportOptions.filter((option) => allowedKeys.has(option.value));
  }, [serviceSuiteReportKeys, serviceSuiteTab, showSuperAdminServiceSuite, visibleReportOptions]);

  const selectorVisibleReportOptions = useMemo(() => {
    if (activeManagementPack?.key && activeManagementPack.key !== 'all') {
      return visibleReportOptions.filter((option) => activeManagementPack.reportKeys.includes(option.value));
    }
    return suiteScopedVisibleReportOptions;
  }, [activeManagementPack, suiteScopedVisibleReportOptions, visibleReportOptions]);

  const groupedVisibleReportOptions = useMemo(() => {
    const visibleMap = new Map(selectorVisibleReportOptions.map((option) => [option.value, option]));
    return REPORT_GROUPS.map((group) => ({
      label: group.label,
      options: group.keys
        .map((key) => visibleMap.get(key))
        .filter((option): option is (typeof reportOptions)[number] => Boolean(option))
    })).filter((group) => group.options.length > 0);
  }, [selectorVisibleReportOptions]);

  const activeFilterKeys = useMemo<FilterKey[]>(() => {
    const keys = REPORT_FILTERS[reportKey] ?? [];
    const withoutServiceCustomerFilter = SERVICE_REG_PRIMARY_REPORT_KEYS.has(reportKey)
      ? keys.filter((key) => key !== 'customerId')
      : keys;
    const unsafeMultiScopeFilters = isMultiShopsReportScope ? new Set(MULTI_SCOPE_UNSAFE_FILTERS[reportKey] ?? []) : null;
    return unsafeMultiScopeFilters
      ? withoutServiceCustomerFilter.filter((key) => !unsafeMultiScopeFilters.has(key))
      : withoutServiceCustomerFilter;
  }, [isMultiShopsReportScope, reportKey]);
  const useClassicReportLayout = true;
  const requiredMasterLoads = useMemo(
    () => ({
      customers: activeFilterKeys.includes('customerId'),
      suppliers: activeFilterKeys.includes('supplierId'),
      categories: activeFilterKeys.includes('categoryId'),
      parts: activeFilterKeys.includes('partId') || activeFilterKeys.includes('categoryId'),
      serviceTypes: activeFilterKeys.includes('serviceTypeId'),
      platforms: activeFilterKeys.includes('platformId'),
      employees: activeFilterKeys.includes('employeeId'),
      accountHeads: activeFilterKeys.includes('accountHeadId')
    }),
    [activeFilterKeys]
  );

  useEffect(() => {
    if (visibleManagementPacks.length === 0) {
      return;
    }
    if (!visibleManagementPacks.some((pack) => pack.key === managementPackKey)) {
      setManagementPackKey(visibleManagementPacks[0].key);
    }
  }, [managementPackKey, visibleManagementPacks]);

  useEffect(() => {
    if (visibleReportOptions.length === 0) {
      return;
    }
    if (!selectorVisibleReportOptions.some((option) => option.value === reportKey) && selectorVisibleReportOptions[0]) {
      resetReportState(selectorVisibleReportOptions[0].value);
    }
  }, [reportKey, resetReportState, selectorVisibleReportOptions, visibleReportOptions.length]);

  useEffect(() => {
    if (activeManagementPack?.key && activeManagementPack.key !== 'all') {
      return;
    }
    if (!showSuperAdminServiceSuite) {
      if (serviceSuiteTab !== 'reports') {
        setServiceSuiteTab('reports');
      }
      return;
    }
    if (serviceSuiteTab === 'sms') {
      return;
    }
    const allowedKeys = new Set(serviceSuiteReportKeys[serviceSuiteTab]);
    if (!allowedKeys.has(reportKey) && suiteScopedVisibleReportOptions[0]) {
      resetReportState(suiteScopedVisibleReportOptions[0].value);
    }
  }, [activeManagementPack, reportKey, resetReportState, serviceSuiteReportKeys, serviceSuiteTab, showSuperAdminServiceSuite, suiteScopedVisibleReportOptions]);

  useEffect(() => {
    if (reportKey !== 'today-in-out') {
      return;
    }

    setFilters((prev) => ({
      ...prev,
      from: dayjs().startOf('day'),
      to: dayjs().endOf('day')
    }));
  }, [reportKey]);

  const departmentOptions = useMemo(() => {
    const unique = Array.from(new Set(deferredEmployees.map((employee) => employee.department).filter(Boolean)));
    return unique.map((department) => ({ value: String(department), label: String(department) }));
  }, [deferredEmployees]);

  const designationOptions = useMemo(() => {
    const unique = Array.from(new Set(deferredEmployees.map((employee) => employee.designation).filter(Boolean)));
    return unique.map((designation) => ({ value: String(designation), label: String(designation) }));
  }, [deferredEmployees]);

  const filteredPartOptions = useMemo(() => {
    if (!filters.categoryId) {
      return deferredParts;
    }
    return deferredParts.filter((part) => part.categoryId === filters.categoryId);
  }, [deferredParts, filters.categoryId]);
  const shopFilterOptions = useMemo(
    () =>
      sortByText(shops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [shops]
  );
  const customerFilterOptions = useMemo(
    () =>
      sortByText(deferredCustomers, (customer) => `${customer.code ?? 'CUS'} - ${customer.fullName ?? customer.name ?? 'Customer'}`).map((customer) => ({
        value: customer.id,
        label: `${customer.code ?? 'CUS'} - ${customer.fullName ?? customer.name ?? 'Customer'}`
      })),
    [deferredCustomers]
  );
  const supplierFilterOptions = useMemo(
    () =>
      sortByText(deferredSuppliers, (supplier) => `${supplier.code ?? 'SUP'} - ${supplier.name ?? 'Supplier'}`).map((supplier) => ({
        value: supplier.id,
        label: `${supplier.code ?? 'SUP'} - ${supplier.name ?? 'Supplier'}`
      })),
    [deferredSuppliers]
  );
  const categoryFilterOptions = useMemo(
    () =>
      sortByText(deferredCategories, (category) => category.name ?? 'Category').map((category) => ({
        value: category.id,
        label: category.name ?? 'Category'
      })),
    [deferredCategories]
  );
  const partFilterSelectOptions = useMemo(
    () =>
      sortByText(filteredPartOptions, (part) => part.name ?? 'Product').map((part) => ({
        value: part.id,
        label: `${part.code ?? 'PRD'} - ${part.name ?? 'Product'}`
      })),
    [filteredPartOptions]
  );
  const serviceTypeFilterOptions = useMemo(
    () =>
      sortByText(deferredServiceTypes, (type) => type.name ?? 'Service Type').map((type) => ({
        value: type.id,
        label: type.name ?? 'Service Type'
      })),
    [deferredServiceTypes]
  );
  const platformFilterOptions = useMemo(
    () =>
      sortByText(
        deferredPlatforms,
        (platform) =>
          platform.platformNo
            ? `P-${String(platform.platformNo).padStart(2, '0')} - ${platform.name ?? 'Platform'}`
            : platform.name ?? 'Platform'
      ).map((platform) => ({
        value: platform.id,
        label: platform.platformNo
          ? `P-${String(platform.platformNo).padStart(2, '0')} - ${platform.name ?? 'Platform'}`
          : platform.name ?? 'Platform'
      })),
    [deferredPlatforms]
  );
  const employeeFilterOptions = useMemo(
    () =>
      sortByText(deferredEmployees, (employee) => `${employee.fullName ?? 'Employee'}${employee.designation ? ` (${employee.designation})` : ''}`).map((employee) => ({
        value: employee.id,
        label: `${employee.fullName ?? 'Employee'}${employee.designation ? ` (${employee.designation})` : ''}`
      })),
    [deferredEmployees]
  );
  const accountHeadFilterOptions = useMemo(
    () =>
      sortByText(deferredAccountHeads, (head) => `${head.code ?? 'ACC'} - ${head.name ?? 'Account Head'}`).map((head) => ({
        value: head.id,
        label: `${head.code ?? 'ACC'} - ${head.name ?? 'Account Head'}`
      })),
    [deferredAccountHeads]
  );
  const clearCustomReportSelection = useCallback(() => {
    setActiveCustomReportId(null);
    setActiveCustomReportDeliveryId(null);
  }, []);

  const applyCustomReportDefinition = useCallback(
    (definition: CustomReportDefinition) => {
      const nextReportKey = definition.baseReportKey as ReportKey;
      const validShopIds = new Set(shops.map((shop) => shop.id));
      const requestedShopIds = (definition.filterDefaults.shopIds ?? []).filter((shopId) => validShopIds.has(shopId));
      const nextScopedShopIds =
        requestedShopIds.length > 0
          ? ALL_SHOPS_REPORT_KEYS.has(nextReportKey)
            ? requestedShopIds
            : [requestedShopIds[0]]
          : [];

      clearCustomReportSelection();
      setManagementPackKey('all');
      resetReportState(nextReportKey);
      setActiveCustomReportId(definition.id);

      if (requestedShopIds.length > 0) {
        if (isSystemAdmin) {
          setAnalyticsShopIds(nextScopedShopIds);
          if (nextScopedShopIds.length === 1) {
            setSelectedShopId(nextScopedShopIds[0]);
          }
        } else if (requestedShopIds[0]) {
          setSelectedShopId(requestedShopIds[0]);
        }
      }

      const clearedFilters: ReportFilters = {
        ...filters,
        customerId: undefined,
        supplierId: undefined,
        categoryId: undefined,
        partId: undefined,
        itemKeys: undefined,
        itemKind: undefined,
        scopeMode: undefined,
        serviceTypeId: undefined,
        platformId: undefined,
        employeeId: undefined,
        accountHeadId: undefined,
        status: undefined,
        saleType: undefined,
        txnType: undefined,
        direction: undefined,
        source: undefined,
        lowStockOnly: undefined,
        fromShopId: undefined,
        toShopId: undefined,
        department: undefined,
        designation: undefined,
        isActive: undefined,
        payrollMonth: definition.filterDefaults.payrollMonth ?? filters.payrollMonth
      };

      setFilters((prev) => ({
        ...prev,
        ...clearedFilters,
        customerId: definition.filterDefaults.customerId,
        supplierId: definition.filterDefaults.supplierId,
        categoryId: definition.filterDefaults.categoryId,
        partId: definition.filterDefaults.partId,
        itemKeys: definition.filterDefaults.itemKeys,
        itemKind: definition.filterDefaults.itemKind,
        scopeMode: definition.filterDefaults.scopeMode,
        serviceTypeId: definition.filterDefaults.serviceTypeId,
        platformId: definition.filterDefaults.platformId,
        employeeId: definition.filterDefaults.employeeId,
        accountHeadId: definition.filterDefaults.accountHeadId,
        status: definition.filterDefaults.status,
        saleType: definition.filterDefaults.saleType,
        txnType: definition.filterDefaults.txnType,
        direction: definition.filterDefaults.direction,
        source: definition.filterDefaults.source,
        lowStockOnly: definition.filterDefaults.lowStockOnly,
        fromShopId: definition.filterDefaults.fromShopId,
        toShopId: definition.filterDefaults.toShopId,
        department: definition.filterDefaults.department,
        designation: definition.filterDefaults.designation,
        isActive: definition.filterDefaults.isActive
      }));

      setPendingCustomReportLoad({
        reportKey: nextReportKey,
        shopIds: nextScopedShopIds
      });
    },
    [clearCustomReportSelection, filters, isSystemAdmin, resetReportState, setAnalyticsShopIds, setSelectedShopId, shops]
  );

  const applyCustomReportDelivery = useCallback(
    async (delivery: CustomReportDelivery) => {
      const nextReportKey = delivery.baseReportKey as ReportKey;
      const validShopIds = new Set(shops.map((shop) => shop.id));
      const requestedShopIds = (delivery.filterDefaults.shopIds ?? []).filter((shopId) => validShopIds.has(shopId));
      const nextScopedShopIds =
        requestedShopIds.length > 0
          ? ALL_SHOPS_REPORT_KEYS.has(nextReportKey)
            ? requestedShopIds
            : [requestedShopIds[0]]
          : [];

      clearCustomReportSelection();
      setManagementPackKey('all');
      resetReportState(nextReportKey);
      setActiveCustomReportDeliveryId(delivery.id);

      if (requestedShopIds.length > 0) {
        if (isSystemAdmin) {
          setAnalyticsShopIds(nextScopedShopIds);
          if (nextScopedShopIds.length === 1) {
            setSelectedShopId(nextScopedShopIds[0]);
          }
        } else if (requestedShopIds[0]) {
          setSelectedShopId(requestedShopIds[0]);
        }
      }

      const clearedFilters: ReportFilters = {
        ...filters,
        customerId: undefined,
        supplierId: undefined,
        categoryId: undefined,
        partId: undefined,
        itemKeys: undefined,
        itemKind: undefined,
        scopeMode: undefined,
        serviceTypeId: undefined,
        platformId: undefined,
        employeeId: undefined,
        accountHeadId: undefined,
        status: undefined,
        saleType: undefined,
        txnType: undefined,
        direction: undefined,
        source: undefined,
        lowStockOnly: undefined,
        fromShopId: undefined,
        toShopId: undefined,
        department: undefined,
        designation: undefined,
        isActive: undefined,
        payrollMonth: filters.payrollMonth
      };

      setFilters((prev) => ({
        ...prev,
        ...clearedFilters,
        customerId: delivery.filterDefaults.customerId,
        supplierId: delivery.filterDefaults.supplierId,
        categoryId: delivery.filterDefaults.categoryId,
        partId: delivery.filterDefaults.partId,
        itemKeys: delivery.filterDefaults.itemKeys,
        itemKind: delivery.filterDefaults.itemKind,
        scopeMode: delivery.filterDefaults.scopeMode,
        serviceTypeId: delivery.filterDefaults.serviceTypeId,
        platformId: delivery.filterDefaults.platformId,
        employeeId: delivery.filterDefaults.employeeId,
        accountHeadId: delivery.filterDefaults.accountHeadId,
        status: delivery.filterDefaults.status,
        saleType: delivery.filterDefaults.saleType,
        txnType: delivery.filterDefaults.txnType,
        direction: delivery.filterDefaults.direction,
        source: delivery.filterDefaults.source,
        lowStockOnly: delivery.filterDefaults.lowStockOnly,
        fromShopId: delivery.filterDefaults.fromShopId,
        toShopId: delivery.filterDefaults.toShopId,
        department: delivery.filterDefaults.department,
        designation: delivery.filterDefaults.designation,
        isActive: delivery.filterDefaults.isActive,
        from: delivery.resolvedFrom ? dayjs(delivery.resolvedFrom) : prev.from,
        to: delivery.resolvedTo ? dayjs(delivery.resolvedTo) : prev.to,
        payrollMonth: delivery.filterDefaults.payrollMonth ?? prev.payrollMonth
      }));

      setPendingCustomReportLoad({
        reportKey: nextReportKey,
        shopIds: nextScopedShopIds
      });

      try {
        await api.post(`/reports/custom-deliveries/${delivery.id}/viewed`);
        setCustomReportDeliveries((current) =>
          current.map((entry) => (entry.id === delivery.id ? { ...entry, viewedAt: new Date().toISOString() } : entry))
        );
      } catch {
        // Delivery view state is helpful but not blocking for opening the report.
      }
    },
    [clearCustomReportSelection, filters, isSystemAdmin, resetReportState, setAnalyticsShopIds, setSelectedShopId, shops]
  );

  const applyManagementPack = useCallback(
    (nextPackKey: string, options?: { runDefaultReport?: boolean }) => {
      const nextPack = visibleManagementPacks.find((pack) => pack.key === nextPackKey);
      if (!nextPack) {
        return;
      }

      clearCustomReportSelection();
      setManagementPackKey(nextPack.key);
      setReportAiTemplateKey(nextPack.reportAiTemplateKey);
      setOperationsAiTemplateKey(nextPack.operationsAiTemplateKey);
      setReportSearch('');
      setFilters((prev) => ({
        ...prev,
        from: nextPack.defaultReportKey === 'today-in-out' ? dayjs().startOf('day') : dayjs().startOf('month'),
        to: nextPack.defaultReportKey === 'today-in-out' ? dayjs().endOf('day') : dayjs(),
        payrollMonth: dayjs().format('YYYY-MM')
      }));

      const packVisibleReports =
        nextPack.key === 'all'
          ? visibleReportOptions
          : visibleReportOptions.filter((option) => nextPack.reportKeys.includes(option.value));
      const nextReport = packVisibleReports.find((option) => option.value === nextPack.defaultReportKey) ?? packVisibleReports[0];
      if (!nextReport) {
        return;
      }

      resetReportState(nextReport.value);
      if (options?.runDefaultReport) {
        setPendingManagementPackLoad({ reportKey: nextReport.value });
      }
    },
    [clearCustomReportSelection, resetReportState, visibleManagementPacks, visibleReportOptions]
  );

  const openManagementPackReport = useCallback(
    (nextReportKey: ReportKey, options?: { run?: boolean }) => {
      clearCustomReportSelection();
      resetReportState(nextReportKey);
      if (options?.run) {
        setPendingManagementPackLoad({ reportKey: nextReportKey });
      }
    },
    [clearCustomReportSelection, resetReportState]
  );

  useEffect(() => {
    if (!location.search || location.search === processedLinkedReportSearchRef.current) {
      return;
    }

    const params = new URLSearchParams(location.search);
    const requestedPackKey = params.get('pack');
    if (requestedPackKey && visibleManagementPacks.some((pack) => pack.key === requestedPackKey)) {
      const requestedPack = visibleManagementPacks.find((pack) => pack.key === requestedPackKey)!;
      setManagementPackKey(requestedPack.key);
      setReportAiTemplateKey(requestedPack.reportAiTemplateKey);
      setOperationsAiTemplateKey(requestedPack.operationsAiTemplateKey);
    }
    const requestedReport = params.get('report');
    if (!requestedReport || !reportOptions.some((option) => option.value === requestedReport)) {
      processedLinkedReportSearchRef.current = location.search;
      return;
    }

    const nextReportKey = requestedReport as ReportKey;
    const nextReportFilterKeys = REPORT_FILTERS[nextReportKey] ?? [];
    if (!canAccessReportByRole(userRoles, nextReportKey) || !reportAccessSet.has(nextReportKey)) {
      processedLinkedReportSearchRef.current = location.search;
      return;
    }

    const requestedShopId = params.get('shopId') || undefined;
    const requestedShopIds = (params.get('shopIds') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const requestedLowStockOnly = params.get('reorderLevelMissingOnly') === 'true' ? 'missing' : params.get('lowStockOnly') || undefined;
    const requestedFrom = toDateValue(params.get('from'));
    const requestedTo = toDateValue(params.get('to'));
    const validShopIds = new Set(shops.map((shop) => shop.id));
    const requestedScopedShopIds = requestedShopIds.filter((shopId) => validShopIds.has(shopId));

    if ((requestedShopId || requestedScopedShopIds.length > 0) && shops.length === 0) {
      return;
    }

    if (requestedShopId && shops.some((shop) => shop.id === requestedShopId)) {
      setSelectedShopId(requestedShopId);
      if (isSystemAdmin) {
        setAnalyticsShopIds([requestedShopId]);
      }
    } else if (isSystemAdmin && requestedScopedShopIds.length > 0) {
      setAnalyticsShopIds(requestedScopedShopIds);
      if (requestedScopedShopIds.length === 1) {
        setSelectedShopId(requestedScopedShopIds[0]);
      }
    }

    resetReportState(nextReportKey);
    setFilters((prev) => ({
      ...prev,
      categoryId: nextReportKey === 'inventory-stock' ? undefined : prev.categoryId,
      partId: nextReportKey === 'inventory-stock' ? undefined : prev.partId,
      from: nextReportFilterKeys.includes('from') ? requestedFrom ?? prev.from : prev.from,
      to: nextReportFilterKeys.includes('to') ? requestedTo ?? prev.to : prev.to,
      status: nextReportFilterKeys.includes('status') ? params.get('status') || undefined : prev.status,
      saleType: nextReportFilterKeys.includes('saleType') ? params.get('saleType') || undefined : prev.saleType,
      itemKind: nextReportFilterKeys.includes('itemKind') ? params.get('itemKind') || undefined : prev.itemKind,
      scopeMode: nextReportFilterKeys.includes('scopeMode') ? params.get('scopeMode') || undefined : prev.scopeMode,
      source: nextReportFilterKeys.includes('source') ? params.get('source') || undefined : prev.source,
      direction: nextReportFilterKeys.includes('direction') ? params.get('direction') || undefined : prev.direction,
      txnType: nextReportFilterKeys.includes('txnType') ? params.get('txnType') || undefined : prev.txnType,
      fromShopId: nextReportFilterKeys.includes('fromShopId') ? params.get('fromShopId') || undefined : prev.fromShopId,
      toShopId: nextReportFilterKeys.includes('toShopId') ? params.get('toShopId') || undefined : prev.toShopId,
      lowStockOnly: nextReportFilterKeys.includes('lowStockOnly') || nextReportKey === 'inventory-stock'
        ? requestedLowStockOnly ?? prev.lowStockOnly
        : prev.lowStockOnly
    }));
    setPendingLinkedReportRequest({
      reportKey: nextReportKey,
      shopId: requestedShopId,
      lowStockOnly: requestedLowStockOnly ?? undefined
    });
    processedLinkedReportSearchRef.current = location.search;
  }, [
    isSystemAdmin,
    location.search,
    resetReportState,
    setManagementPackKey,
    setAnalyticsShopIds,
    setSelectedShopId,
    shops,
    userRoles,
    reportAccessSet,
    visibleManagementPacks
  ]);

  useEffect(() => {
    if (!selectedSingleReportShopId) {
      setCustomers([]);
      setSuppliers([]);
      setCategories([]);
      setParts([]);
      setServiceTypes([]);
      setPartsLabourItemOptions([]);
      setPlatforms([]);
      setEmployees([]);
      setAccountHeads([]);
      return;
    }

    let cancelled = false;
    const cacheEntry = reportMasterCacheRef.current[selectedSingleReportShopId] ?? {};
    const isCacheFresh = (key: ReportMasterCacheKey) =>
      Boolean(cacheEntry[key] && Date.now() - Number(cacheEntry[key]?.loadedAt ?? 0) < REPORT_MASTER_CACHE_TTL_MS);
    const cachedRows = (key: ReportMasterCacheKey) => (isCacheFresh(key) ? cacheEntry[key]?.rows ?? [] : []);

    setCustomers(requiredMasterLoads.customers ? cachedRows('customers') : []);
    setSuppliers(requiredMasterLoads.suppliers ? cachedRows('suppliers') : []);
    setCategories(requiredMasterLoads.categories ? cachedRows('categories') : []);
    setParts(requiredMasterLoads.parts ? cachedRows('parts') : []);
    setServiceTypes(requiredMasterLoads.serviceTypes ? cachedRows('serviceTypes') : []);
    setPlatforms(requiredMasterLoads.platforms ? cachedRows('platforms') : []);
    setEmployees(requiredMasterLoads.employees ? cachedRows('employees') : []);
    setAccountHeads(requiredMasterLoads.accountHeads ? cachedRows('accountHeads') : []);

    const requests: Array<[ReportMasterCacheKey, Promise<{ data: SelectOptionRow[] }>]> = [];
    if (requiredMasterLoads.customers && !isCacheFresh('customers')) {
      requests.push(['customers', api.get('/customers', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }
    if (requiredMasterLoads.suppliers && !isCacheFresh('suppliers')) {
      requests.push(['suppliers', api.get('/suppliers', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }
    if (requiredMasterLoads.categories && !isCacheFresh('categories')) {
      requests.push([
        'categories',
        api.get('/inventory/categories', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })
      ]);
    }
    if (requiredMasterLoads.parts && !isCacheFresh('parts')) {
      requests.push(['parts', api.get('/inventory/parts', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }
    if (requiredMasterLoads.serviceTypes && !isCacheFresh('serviceTypes')) {
      requests.push(['serviceTypes', api.get('/services/types', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }
    if (requiredMasterLoads.platforms && !isCacheFresh('platforms')) {
      requests.push([
        'platforms',
        api.get('/services/platforms', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })
      ]);
    }
    if (requiredMasterLoads.employees && !isCacheFresh('employees')) {
      requests.push(['employees', api.get('/hr/employees', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }
    if (requiredMasterLoads.accountHeads && !isCacheFresh('accountHeads')) {
      requests.push(['accountHeads', api.get('/finance/account-heads', { params: { shopId: selectedSingleReportShopId, lookup: 'true' } })]);
    }

    if (requests.length === 0) {
      return;
    }

    Promise.allSettled(requests.map(([, request]) => request))
      .then((settled) => {
        if (cancelled) {
          return;
        }
        const nextCacheEntry: ReportMasterCacheEntry = { ...cacheEntry };
        settled.forEach((result, index) => {
          const [key] = requests[index];
          if (result.status !== 'fulfilled') {
            return;
          }
          nextCacheEntry[key] = { rows: result.value.data, loadedAt: Date.now() };
          switch (key) {
            case 'customers':
              setCustomers(result.value.data);
              break;
            case 'suppliers':
              setSuppliers(result.value.data);
              break;
            case 'categories':
              setCategories(result.value.data);
              break;
            case 'parts':
              setParts(result.value.data);
              break;
            case 'serviceTypes':
              setServiceTypes(result.value.data);
              break;
            case 'platforms':
              setPlatforms(result.value.data);
              break;
            case 'employees':
              setEmployees(result.value.data);
              break;
            case 'accountHeads':
              setAccountHeads(result.value.data);
              break;
          }
        });
        reportMasterCacheRef.current[selectedSingleReportShopId] = nextCacheEntry;
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setCustomers([]);
        setSuppliers([]);
        setCategories([]);
        setParts([]);
        setServiceTypes([]);
        setPartsLabourItemOptions([]);
        setPlatforms([]);
        setEmployees([]);
        setAccountHeads([]);
      });

    return () => {
      cancelled = true;
    };
  }, [requiredMasterLoads, selectedSingleReportShopId]);

  useEffect(() => {
    if (reportKey !== 'parts-labour-sales' || !selectedSingleReportShopId) {
      setPartsLabourItemOptions([]);
      return;
    }

    api
      .get<Array<{ value: string; label: string; itemType: string }>>('/reports/parts-labour-sales/options', {
        params: { shopId: selectedSingleReportShopId }
      })
      .then((response) => {
        setPartsLabourItemOptions(sortByText(response.data, (row) => row.label));
      })
      .catch(() => {
        setPartsLabourItemOptions([]);
      });
  }, [reportKey, selectedSingleReportShopId]);

  useEffect(() => {
    if (!reportsAiWorkspaceVisible) {
      return;
    }
    api
      .get<AiModelOption[]>('/ai/models')
      .then((response) => {
        setAiModels(response.data);
        setAiModelId((current) => current ?? response.data.find((row) => row.isDefault)?.id ?? response.data[0]?.id);
      })
      .catch(() => {
        setAiModels([]);
      });
  }, [reportsAiWorkspaceVisible]);

  const shouldLoadCustomReports = reportsCustomStripVisible || Boolean(activeCustomReportId || activeCustomReportDeliveryId);

  useEffect(() => {
    if (!shouldLoadCustomReports || customReportsLoaded || customReportsLoading) {
      return;
    }
    let cancelled = false;
    setCustomReportsLoading(true);
    void Promise.all([
      api.get<CustomReportDefinition[]>('/reports/custom-definitions').then((response) => response.data).catch(() => []),
      api.get<CustomReportDelivery[]>('/reports/custom-deliveries').then((response) => response.data).catch(() => [])
    ])
      .then(([definitions, deliveries]) => {
        if (cancelled) {
          return;
        }
        setCustomReportDefinitions(definitions);
        setCustomReportDeliveries(deliveries);
        setCustomReportsLoaded(true);
      })
      .finally(() => {
        if (!cancelled) {
          setCustomReportsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [customReportsLoaded, customReportsLoading, shouldLoadCustomReports]);

  const buildReportParams = (overrides?: { page?: number; pageSize?: number }) => {
    const params: Record<string, unknown> = {};
    const isPagedReport = PAGED_REPORT_KEYS.has(reportKey);

    if (selectedSingleReportShopId) {
      params.shopId = selectedSingleReportShopId;
    } else if (isMultiShopsReportScope) {
      params.shopIds = normalizedReportScopeShopIds.join(',');
    }

    if (activeFilterKeys.includes('from') && filters.from) {
      params.from = filters.from.startOf('day').toISOString();
    }
    if (activeFilterKeys.includes('to') && filters.to) {
      params.to = filters.to.endOf('day').toISOString();
    }

    if (activeFilterKeys.includes('customerId') && filters.customerId) {
      params.customerId = filters.customerId;
    }
    if (activeFilterKeys.includes('supplierId') && filters.supplierId) {
      params.supplierId = filters.supplierId;
    }
    if (activeFilterKeys.includes('categoryId') && filters.categoryId) {
      params.categoryId = filters.categoryId;
    }
    if (activeFilterKeys.includes('partId') && filters.partId) {
      params.partId = filters.partId;
    }
    if (activeFilterKeys.includes('itemKeys') && filters.itemKeys?.length) {
      params.itemKeys = filters.itemKeys;
    }
    if (activeFilterKeys.includes('itemKind') && filters.itemKind) {
      params.itemKind = filters.itemKind;
    }
    if (activeFilterKeys.includes('scopeMode') && filters.scopeMode) {
      params.scopeMode = filters.scopeMode;
    }
    if (activeFilterKeys.includes('serviceTypeId') && filters.serviceTypeId) {
      params.serviceTypeId = filters.serviceTypeId;
    }
    if (activeFilterKeys.includes('platformId') && filters.platformId) {
      params.platformId = filters.platformId;
    }
    if (activeFilterKeys.includes('employeeId') && filters.employeeId) {
      if (reportKey === 'service-jobs-status') {
        params.assignedToId = filters.employeeId;
      } else {
        params.employeeId = filters.employeeId;
      }
    }
    if (activeFilterKeys.includes('accountHeadId') && filters.accountHeadId) {
      params.accountHeadId = filters.accountHeadId;
    }
    if (activeFilterKeys.includes('status') && filters.status) {
      params.status = filters.status;
    }
    if (activeFilterKeys.includes('saleType') && filters.saleType) {
      params.saleType = filters.saleType;
    }
    if (activeFilterKeys.includes('txnType') && filters.txnType) {
      params.txnType = filters.txnType;
    }
    if (activeFilterKeys.includes('direction') && filters.direction) {
      params.direction = filters.direction;
    }
    if (activeFilterKeys.includes('source') && filters.source) {
      params.source = filters.source;
    }
    if (activeFilterKeys.includes('payrollMonth') && filters.payrollMonth) {
      params.month = filters.payrollMonth;
    }
    if (activeFilterKeys.includes('lowStockOnly') && filters.lowStockOnly) {
      if (filters.lowStockOnly === 'true') {
        params.lowStockOnly = true;
      }
      if (filters.lowStockOnly === 'missing') {
        params.reorderLevelMissingOnly = true;
      }
    }
    if (activeFilterKeys.includes('fromShopId') && filters.fromShopId) {
      params.fromShopId = filters.fromShopId;
    }
    if (activeFilterKeys.includes('toShopId') && filters.toShopId) {
      params.toShopId = filters.toShopId;
    }
    if (activeFilterKeys.includes('department') && filters.department) {
      params.department = filters.department;
    }
    if (activeFilterKeys.includes('designation') && filters.designation) {
      params.designation = filters.designation;
    }
    if (activeFilterKeys.includes('isActive') && filters.isActive) {
      params.isActive = filters.isActive === 'true';
    }

    if (isPagedReport) {
      params.page = overrides?.page ?? reportPage;
      params.pageSize = overrides?.pageSize ?? reportPageSize;
    }

    return params;
  };

  const fetchReportPayload = useCallback(
    async (params: Record<string, unknown>, targetReportKey: ReportKey = reportKey): Promise<{ rows: ReportRow[]; meta: ReportMeta }> => {
      if (targetReportKey === 'shop-operations') {
        const response = await api.get('/reports/shop-operations', { params });
        return {
          rows: response.data.rows || [],
          meta: { count: response.data.rows?.length || 0 }
        };
      }

      if (targetReportKey === 'customer-sales-history') {
        const customerId =
          typeof params.customerId === 'string' && params.customerId ? params.customerId : filters.customerId;
        if (!customerId) {
          throw new Error('Select customer before running Customer Sales History.');
        }

        const response = await api.get(`/reports/customer-sales-history/${customerId}`, { params });
        const nextMeta = { ...response.data };
        delete nextMeta.rows;
        delete nextMeta.sales;
        return {
          rows: response.data.rows || [],
          meta: nextMeta as ReportMeta
        };
      }

      const response = await api.get(`/reports/${targetReportKey}`, { params });
      const nextMeta = { ...response.data };
      delete nextMeta.rows;
      return {
        rows: response.data.rows || [],
        meta: nextMeta as ReportMeta
      };
    },
    [filters.customerId, reportKey]
  );

  const loadReport = useCallback(async (overrides?: { page?: number; pageSize?: number }) => {
    if (!selectedSingleReportShopId && !isMultiShopsReportScope && reportKey !== 'shop-operations') {
      return;
    }

    if (!canAccessReportByRole(userRoles, reportKey) || !reportAccessSet.has(reportKey)) {
      const detail = 'No role access for this report';
      setReportLoadError(detail);
      message.error(detail);
      return;
    }

    try {
      setReportLoadError(null);
      const params = buildReportParams(overrides);
      const snapshot = await fetchReportPayload(params, reportKey);
      setRows(snapshot.rows);
      setMeta(snapshot.meta);
      if (PAGED_REPORT_KEYS.has(reportKey)) {
        const nextPage = Number(snapshot.meta.page ?? overrides?.page ?? reportPage);
        const nextPageSize = Number(snapshot.meta.pageSize ?? overrides?.pageSize ?? reportPageSize);
        setReportPage((current) => (current === nextPage ? current : nextPage));
        setReportPageSize((current) => (current === nextPageSize ? current : nextPageSize));
      }
      setReportGeneratedAt(dayjs());
      setSelectedReportRowKey(null);
    } catch (error: unknown) {
      const detail = getApiErrorMessage(error, 'Failed to load report');
      setReportLoadError(detail);
      message.error(detail);
    }
  }, [
    buildReportParams,
    fetchReportPayload,
    isMultiShopsReportScope,
    reportPage,
    reportPageSize,
    reportKey,
    selectedSingleReportShopId,
    userRoles
  ]);

  useEffect(() => {
    if (!pendingLinkedReportRequest) {
      return;
    }

    const reportReady = reportKey === pendingLinkedReportRequest.reportKey;
    const shopReady = !pendingLinkedReportRequest.shopId || normalizedReportScopeShopIds.includes(pendingLinkedReportRequest.shopId);
    const lowStockReady =
      pendingLinkedReportRequest.lowStockOnly === undefined || filters.lowStockOnly === pendingLinkedReportRequest.lowStockOnly;

    if (!reportReady || !shopReady || !lowStockReady) {
      return;
    }

    void loadReport({ page: 1 });
    setPendingLinkedReportRequest(null);
  }, [filters.lowStockOnly, loadReport, normalizedReportScopeShopIds, pendingLinkedReportRequest, reportKey]);

  useEffect(() => {
    if (!pendingCustomReportLoad) {
      return;
    }

    const reportReady = reportKey === pendingCustomReportLoad.reportKey;
    const shopReady =
      !pendingCustomReportLoad.shopIds?.length ||
      pendingCustomReportLoad.shopIds.every((shopId) => normalizedReportScopeShopIds.includes(shopId));

    if (!reportReady || !shopReady) {
      return;
    }

    void loadReport({ page: 1 });
    setPendingCustomReportLoad(null);
  }, [loadReport, normalizedReportScopeShopIds, pendingCustomReportLoad, reportKey]);

  useEffect(() => {
    if (!pendingManagementPackLoad) {
      return;
    }

    if (reportKey !== pendingManagementPackLoad.reportKey) {
      return;
    }

    void loadReport({ page: 1 });
    setPendingManagementPackLoad(null);
  }, [loadReport, pendingManagementPackLoad, reportKey]);

  useEffect(() => {
    setReportPage(1);
    setReportPageSize(DEFAULT_PAGED_REPORT_SIZE);
  }, [reportKey]);

  const selectedReportLabel = useMemo(
    () =>
      activeCustomReportDelivery?.reportName ??
      activeCustomReportDefinition?.name ??
      reportOptions.find((option) => option.value === reportKey)?.label ??
      'Report',
    [activeCustomReportDefinition?.name, activeCustomReportDelivery?.reportName, reportKey]
  );
  const isPagedReport = PAGED_REPORT_KEYS.has(reportKey);
  const totalDetailedRows = Math.max(rows.length, Number(meta.totalRows ?? rows.length));
  const activeCustomSectionKeys = useMemo(
    () =>
      activeCustomReportDelivery?.sectionKeys?.length
        ? activeCustomReportDelivery.sectionKeys
        : activeCustomReportDefinition?.sectionKeys?.length
        ? activeCustomReportDefinition.sectionKeys
        : [],
    [activeCustomReportDefinition?.sectionKeys, activeCustomReportDelivery?.sectionKeys]
  );
  const activeHighlightRuleKeys = useMemo(
    () =>
      activeCustomReportDelivery?.highlightRuleKeys?.length
        ? activeCustomReportDelivery.highlightRuleKeys
        : activeCustomReportDefinition?.highlightRuleKeys?.length
        ? activeCustomReportDefinition.highlightRuleKeys
        : [],
    [activeCustomReportDefinition?.highlightRuleKeys, activeCustomReportDelivery?.highlightRuleKeys]
  );

  const activeManagementPackReportOptions = useMemo(() => {
    if (activeManagementPack?.key === 'all') {
      return [];
    }
    return visibleReportOptions.filter((option) => activeManagementPack.reportKeys.includes(option.value));
  }, [activeManagementPack, visibleReportOptions]);

  const columnKeys = useMemo(() => {
    if (!rows.length) {
      return [];
    }

    const runtimeKeys = getVisibleColumnKeys(rows, reportKey);
    const savedColumnKeys = activeCustomReportDelivery?.columnKeys?.length
      ? activeCustomReportDelivery.columnKeys
      : activeCustomReportDefinition?.columnKeys ?? [];
    if (!savedColumnKeys.length) {
      return runtimeKeys;
    }

    const runtimeKeySet = new Set(runtimeKeys);
    const savedKeys = savedColumnKeys.filter((key) => runtimeKeySet.has(key) || key.startsWith('calc:'));
    return savedKeys.length ? savedKeys : runtimeKeys;
  }, [activeCustomReportDefinition?.columnKeys, activeCustomReportDelivery?.columnKeys, reportKey, rows]);
  const displayRows = useMemo(() => materializeComputedColumns(rows, columnKeys), [columnKeys, rows]);

  const reportRowSearchIndex = useMemo(
    () =>
      displayRows.map((row) => ({
        row,
        searchText: buildReportSearchText(row)
      })),
    [displayRows]
  );

  const filteredRows = useMemo(() => {
    const searchTerm = deferredReportSearch.trim().toLowerCase();
    if (!searchTerm) {
      return displayRows;
    }

    return reportRowSearchIndex
      .filter((entry) => entry.searchText.includes(searchTerm))
      .map((entry) => entry.row);
  }, [deferredReportSearch, displayRows, reportRowSearchIndex]);
  const getClassicCellClassName = useCallback(
    (row: ReportRow, key: string) => {
      if (!activeHighlightRuleKeys.length) {
        return '';
      }
      const tone = getCustomReportHighlightTone(row, key, row[key], activeHighlightRuleKeys, dayjs());
      return tone ? `reports-cell--${tone}` : '';
    },
    [activeHighlightRuleKeys]
  );

  const selectedReportRowIndex = useMemo(
    () => filteredRows.findIndex((row, index) => getReportRowKey(row, index) === selectedReportRowKey),
    [filteredRows, selectedReportRowKey]
  );

  const selectedReportRow = selectedReportRowIndex >= 0 ? filteredRows[selectedReportRowIndex] : null;

  useEffect(() => {
    if (selectedReportRowKey && selectedReportRowIndex === -1) {
      setSelectedReportRowKey(null);
    }
  }, [selectedReportRowIndex, selectedReportRowKey]);

  const summaryItems = useMemo(() => {
    const items: Array<{ key: string; label: string; value: string | number; numeric: boolean }> = [];

    Object.entries(meta).forEach(([key, value]) => {
      if (value === null || value === undefined) {
        return;
      }

      if (
        key === 'from' ||
        key === 'to' ||
        key === 'month' ||
        key === 'page' ||
        key === 'pageSize' ||
        key === 'totalPages' ||
        key === 'totalRows' ||
        key === 'topStockRows' ||
        key === 'topLowStockRows' ||
        key === 'topMissingReorderRows' ||
        key === 'movementByType' ||
        key === 'topMovedParts'
      ) {
        return;
      }

      if (typeof value === 'number') {
        items.push({ key, label: humanizeKey(key), value, numeric: true });
        return;
      }

      if (typeof value === 'string' || typeof value === 'boolean') {
        items.push({ key, label: humanizeKey(key), value: flattenValue(value), numeric: false });
        return;
      }

      if (Array.isArray(value)) {
        items.push({
          key,
          label: `${humanizeKey(key)} Count`,
          value: value.length,
          numeric: true
        });
        return;
      }

      if (isRecord(value)) {
        if (key === 'customer') {
          items.push({ key, label: 'Customer', value: flattenValue(value), numeric: false });
          return;
        }

        Object.entries(value).forEach(([nestedKey, nestedValue]) => {
          if (nestedValue === null || nestedValue === undefined) {
            return;
          }

          if (typeof nestedValue === 'number') {
            const label =
              key === 'grouped'
                ? `${formatStatus(nestedKey)} Jobs`
                : `${humanizeKey(key)} ${humanizeKey(nestedKey)}`;
            items.push({
              key: `${key}.${nestedKey}`,
              label,
              value: nestedValue,
              numeric: true
            });
            return;
          }

          if (typeof nestedValue === 'string' || typeof nestedValue === 'boolean') {
            items.push({
              key: `${key}.${nestedKey}`,
              label: `${humanizeKey(key)} ${humanizeKey(nestedKey)}`,
              value: flattenValue(nestedValue),
              numeric: false
            });
          }
        });
      }
    });

    return items;
  }, [meta]);

  const primaryTotal = useMemo(() => getPrimaryReportTotal(reportKey, meta), [meta, reportKey]);

  const classicSummaryItems = useMemo(() => {
    const entries: Array<{ key: string; label: string; value: string | number; numeric: boolean }> = [];
    const seen = new Set<string>();

    if (primaryTotal) {
      entries.push({ key: primaryTotal.key, label: primaryTotal.label, value: primaryTotal.value, numeric: false });
      seen.add(primaryTotal.key);
    }

    summaryItems.forEach((item) => {
      if (seen.has(item.key) || entries.length >= 6) {
        return;
      }
      entries.push(item);
      seen.add(item.key);
    });

    if (!entries.length) {
      entries.push({ key: 'rows', label: 'Rows', value: totalDetailedRows, numeric: true });
    }

    return entries;
  }, [primaryTotal, summaryItems, totalDetailedRows]);

  const periodLabel = useMemo(() => {
    if (meta.from && meta.to) {
      return `${formatDateLabel(meta.from)} to ${formatDateLabel(meta.to)}`;
    }
    if (meta.month) {
      return `Month: ${String(meta.month)}`;
    }
    if (activeFilterKeys.includes('from') || activeFilterKeys.includes('to')) {
      if (filters.from || filters.to) {
        return `${filters.from ? filters.from.format('DD MMM YYYY') : '...'} to ${filters.to ? filters.to.format('DD MMM YYYY') : '...'}`;
      }
    }
    return '';
  }, [activeFilterKeys, filters.from, filters.to, meta]);

  const renderFilterControl = (key: FilterKey) => {
    switch (key) {
      case 'from':
        return (
          <DatePicker
            style={{ width: '100%' }}
            format="DD/MM/YYYY"
            value={filters.from}
            disabledDate={(current) => Boolean(current && current.isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, from: value }))}
          />
        );
      case 'to':
        return (
          <DatePicker
            style={{ width: '100%' }}
            format="DD/MM/YYYY"
            value={filters.to}
            disabledDate={(current) => Boolean(current && current.isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, to: value }))}
          />
        );
      case 'customerId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All parties"
            value={filters.customerId}
            onChange={(value) => setFilters((prev) => ({ ...prev, customerId: value, supplierId: undefined }))}
            options={customerFilterOptions}
          />
        );
      case 'supplierId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All parties"
            value={filters.supplierId}
            onChange={(value) => setFilters((prev) => ({ ...prev, supplierId: value, customerId: undefined }))}
            options={supplierFilterOptions}
          />
        );
      case 'categoryId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All categories"
            value={filters.categoryId}
            onChange={(value) =>
              setFilters((prev) => ({
                ...prev,
                categoryId: value,
                partId: prev.partId && filteredPartOptions.some((part) => part.id === prev.partId) ? prev.partId : undefined
              }))
            }
            options={categoryFilterOptions}
          />
        );
      case 'partId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All products"
            value={filters.partId}
            onChange={(value) => setFilters((prev) => ({ ...prev, partId: value }))}
            options={partFilterSelectOptions}
          />
        );
      case 'itemKeys':
        return (
          <Select
            mode="multiple"
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Select parts and/or labour"
            value={filters.itemKeys}
            onChange={(value) => setFilters((prev) => ({ ...prev, itemKeys: value }))}
            options={partsLabourItemOptions}
          />
        );
      case 'itemKind':
        return (
          <Select
            allowClear
            placeholder="Part + Labour"
            value={filters.itemKind}
            onChange={(value) => setFilters((prev) => ({ ...prev, itemKind: value }))}
            options={ITEM_KIND_OPTIONS as unknown as Array<{ value: string; label: string }>}
          />
        );
      case 'scopeMode':
        return (
          <Select
            allowClear
            placeholder="Total View"
            value={filters.scopeMode}
            onChange={(value) => setFilters((prev) => ({ ...prev, scopeMode: value }))}
            options={REPORT_SCOPE_MODE_OPTIONS as unknown as Array<{ value: string; label: string }>}
          />
        );
      case 'serviceTypeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All service types"
            value={filters.serviceTypeId}
            onChange={(value) => setFilters((prev) => ({ ...prev, serviceTypeId: value }))}
            options={serviceTypeFilterOptions}
          />
        );
      case 'platformId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All platforms"
            value={filters.platformId}
            onChange={(value) => setFilters((prev) => ({ ...prev, platformId: value }))}
            options={platformFilterOptions}
          />
        );
      case 'employeeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All employees"
            value={filters.employeeId}
            onChange={(value) => setFilters((prev) => ({ ...prev, employeeId: value }))}
            options={employeeFilterOptions}
          />
        );
      case 'accountHeadId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All account heads"
            value={filters.accountHeadId}
            onChange={(value) => setFilters((prev) => ({ ...prev, accountHeadId: value }))}
            options={accountHeadFilterOptions}
          />
        );
      case 'status':
        return (
          <Select
            allowClear
            placeholder="All statuses"
            value={filters.status}
            onChange={(value) => setFilters((prev) => ({ ...prev, status: value }))}
            options={STATUS_OPTIONS[reportKey] ?? []}
          />
        );
      case 'saleType':
        return (
          <Select
            allowClear
            placeholder="All sale types"
            value={filters.saleType}
            onChange={(value) => setFilters((prev) => ({ ...prev, saleType: value }))}
            options={SALE_TYPE_OPTIONS as unknown as Array<{ value: string; label: string }>}
          />
        );
      case 'txnType':
        return (
          <Select
            allowClear
            placeholder="All movement types"
            value={filters.txnType}
            onChange={(value) => setFilters((prev) => ({ ...prev, txnType: value }))}
            options={TXN_TYPE_OPTIONS}
          />
        );
      case 'direction':
        return (
          <Select
            allowClear
            placeholder="All directions"
            value={filters.direction}
            onChange={(value) => setFilters((prev) => ({ ...prev, direction: value }))}
            options={DIRECTION_OPTIONS}
          />
        );
      case 'source':
        return (
          <Select
            allowClear
            placeholder="All sources"
            value={filters.source}
            onChange={(value) => setFilters((prev) => ({ ...prev, source: value }))}
            options={SOURCE_OPTIONS}
          />
        );
      case 'payrollMonth':
        return (
          <DatePicker
            picker="month"
            style={{ width: '100%' }}
            format="MM/YYYY"
            value={filters.payrollMonth ? dayjs(`${filters.payrollMonth}-01`) : null}
            disabledDate={(current) => Boolean(current && current.endOf('month').isAfter(dayjs().endOf('day')))}
            onChange={(value) => setFilters((prev) => ({ ...prev, payrollMonth: value ? value.format('YYYY-MM') : undefined }))}
          />
        );
      case 'lowStockOnly':
        return (
          <Select
            allowClear
            placeholder="All stock lines"
            value={filters.lowStockOnly}
            onChange={(value) => setFilters((prev) => ({ ...prev, lowStockOnly: value }))}
            options={LOW_STOCK_OPTIONS}
          />
        );
      case 'fromShopId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All requesting shops"
            value={filters.fromShopId}
            onChange={(value) => setFilters((prev) => ({ ...prev, fromShopId: value }))}
            options={shopFilterOptions}
          />
        );
      case 'toShopId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="All supplying shops"
            value={filters.toShopId}
            onChange={(value) => setFilters((prev) => ({ ...prev, toShopId: value }))}
            options={shopFilterOptions}
          />
        );
      case 'department':
        return (
          <Select
            allowClear
            placeholder="All departments"
            value={filters.department}
            onChange={(value) => setFilters((prev) => ({ ...prev, department: value }))}
            options={departmentOptions}
          />
        );
      case 'designation':
        return (
          <Select
            allowClear
            placeholder="All designations"
            value={filters.designation}
            onChange={(value) => setFilters((prev) => ({ ...prev, designation: value }))}
            options={designationOptions}
          />
        );
      case 'isActive':
        return (
          <Select
            allowClear
            placeholder="All staff"
            value={filters.isActive}
            onChange={(value) => setFilters((prev) => ({ ...prev, isActive: value }))}
            options={IS_ACTIVE_OPTIONS}
          />
        );
      default:
        return null;
    }
  };

  const getFilterLabel = (key: FilterKey): string => {
    switch (key) {
      case 'from':
        return 'From Date';
      case 'to':
        return 'To Date';
      case 'customerId':
        return 'Party';
      case 'supplierId':
        return 'Party';
      case 'categoryId':
        return 'Product Category';
      case 'partId':
        return 'Product';
      case 'itemKeys':
        return 'Items';
      case 'itemKind':
        return 'Report Type';
      case 'scopeMode':
        return 'View Mode';
      case 'serviceTypeId':
        return 'Service Type';
      case 'platformId':
        return 'Platform';
      case 'employeeId':
        return 'Employee';
      case 'accountHeadId':
        return 'Account Head';
      case 'status':
        return 'Status';
      case 'txnType':
        return 'Movement Type';
      case 'direction':
        return 'Direction';
      case 'source':
        return 'Source';
      case 'payrollMonth':
        return 'Payroll Month';
      case 'lowStockOnly':
        return 'Stock View';
      case 'fromShopId':
        return 'Requesting Shop';
      case 'toShopId':
        return 'Supplying Shop';
      case 'department':
        return 'Department';
      case 'designation':
        return 'Designation';
      case 'isActive':
        return 'Employee State';
      default:
        return humanizeKey(key);
    }
  };

  const resolveOptionLabel = (
    options: ReadonlyArray<{ value: string; label: string }>,
    value: string | undefined,
    fallback = 'All'
  ): string => {
    if (!value) {
      return fallback;
    }
    return options.find((option) => option.value === value)?.label ?? value;
  };

  const resolveShopLabel = (shopId: string | undefined): string => {
    if (!shopId) {
      return 'All shops';
    }
    const foundShop = shops.find((shop) => shop.id === shopId);
    if (!foundShop) {
      return shopId;
    }
    return `${foundShop.code} - ${foundShop.name}`;
  };

  const resolveFilterValueLabel = (key: FilterKey): string => {
    switch (key) {
      case 'from':
        return filters.from ? filters.from.format('DD/MM/YYYY') : 'Any';
      case 'to':
        return filters.to ? filters.to.format('DD/MM/YYYY') : 'Any';
      case 'customerId': {
        if (!filters.customerId) {
          return 'All customers';
        }
        const customer = customers.find((row) => row.id === filters.customerId);
        return customer ? `${customer.code ?? 'CUS'} - ${customer.fullName ?? customer.name ?? 'Customer'}` : filters.customerId;
      }
      case 'supplierId': {
        if (!filters.supplierId) {
          return 'All suppliers';
        }
        const supplier = suppliers.find((row) => row.id === filters.supplierId);
        return supplier ? `${supplier.code ?? 'SUP'} - ${supplier.name ?? 'Supplier'}` : filters.supplierId;
      }
      case 'categoryId': {
        if (!filters.categoryId) {
          return 'All categories';
        }
        const category = categories.find((row) => row.id === filters.categoryId);
        return category?.name ?? filters.categoryId;
      }
      case 'partId': {
        if (!filters.partId) {
          return 'All products';
        }
        const part = parts.find((row) => row.id === filters.partId);
        return part ? `${part.code ?? 'PRD'} - ${part.name ?? 'Product'}` : filters.partId;
      }
      case 'itemKeys':
        return filters.itemKeys?.length ? `${filters.itemKeys.length} selected` : 'All parts and labour';
      case 'itemKind':
        return resolveOptionLabel(ITEM_KIND_OPTIONS, filters.itemKind, 'Part + Labour');
      case 'scopeMode':
        return resolveOptionLabel(REPORT_SCOPE_MODE_OPTIONS, filters.scopeMode, 'Total View');
      case 'serviceTypeId': {
        if (!filters.serviceTypeId) {
          return 'All service types';
        }
        const serviceType = serviceTypes.find((row) => row.id === filters.serviceTypeId);
        return serviceType?.name ?? filters.serviceTypeId;
      }
      case 'platformId': {
        if (!filters.platformId) {
          return 'All platforms';
        }
        const platform = platforms.find((row) => row.id === filters.platformId);
        return platform
          ? platform.platformNo
            ? `P-${String(platform.platformNo).padStart(2, '0')} - ${platform.name ?? 'Platform'}`
            : platform.name ?? filters.platformId
          : filters.platformId;
      }
      case 'employeeId': {
        if (!filters.employeeId) {
          return 'All employees';
        }
        const employee = employees.find((row) => row.id === filters.employeeId);
        return employee?.fullName ?? filters.employeeId;
      }
      case 'accountHeadId': {
        if (!filters.accountHeadId) {
          return 'All account heads';
        }
        const head = accountHeads.find((row) => row.id === filters.accountHeadId);
        return head ? `${head.code ?? 'ACC'} - ${head.name ?? 'Account Head'}` : filters.accountHeadId;
      }
      case 'status':
        return resolveOptionLabel(STATUS_OPTIONS[reportKey] ?? [], filters.status, 'All statuses');
      case 'saleType':
        return resolveOptionLabel(SALE_TYPE_OPTIONS, filters.saleType, 'All sale types');
      case 'txnType':
        return resolveOptionLabel(TXN_TYPE_OPTIONS, filters.txnType, 'All movement types');
      case 'direction':
        return resolveOptionLabel(DIRECTION_OPTIONS, filters.direction, 'All directions');
      case 'source':
        return resolveOptionLabel(SOURCE_OPTIONS, filters.source, 'All sources');
      case 'payrollMonth':
        return filters.payrollMonth ? dayjs(`${filters.payrollMonth}-01`).format('MMMM YYYY') : 'All months';
      case 'lowStockOnly':
        return resolveOptionLabel(LOW_STOCK_OPTIONS, filters.lowStockOnly, 'All stock lines');
      case 'fromShopId':
        return resolveShopLabel(filters.fromShopId);
      case 'toShopId':
        return resolveShopLabel(filters.toShopId);
      case 'department':
        return filters.department || 'All departments';
      case 'designation':
        return filters.designation || 'All designations';
      case 'isActive':
        return resolveOptionLabel(IS_ACTIVE_OPTIONS, filters.isActive, 'All staff');
      default:
        return '-';
    }
  };

  const selectedShopLabel =
    isAllShopsReportScope
      ? 'All shops'
      : isMultiShopsReportScope
        ? `${normalizedReportScopeShopIds.length} shops selected`
        : resolveShopLabel(selectedSingleReportShopId);
  const hiddenMultiScopeFilters = useMemo(
    () => (isMultiShopsReportScope ? MULTI_SCOPE_UNSAFE_FILTERS[reportKey] ?? [] : []),
    [isMultiShopsReportScope, reportKey]
  );
  const generatedAtLabel = (reportGeneratedAt ?? dayjs()).format('DD MMM YYYY, hh:mm:ss A');

  const visualPresentation = useMemo<ReportVisualPresentation | null>(() => {
    if (useClassicReportLayout) {
      return null;
    }
    if (!rows.length && !summaryItems.length) {
      return null;
    }

    const baseSubtitleParts = [selectedShopLabel];
    if (periodLabel) {
      baseSubtitleParts.push(periodLabel);
    }
    const baseSubtitle = baseSubtitleParts.join(' • ');

    const fallbackMetrics: ReportVisualMetric[] = summaryItems.slice(0, 4).map((item, index) => ({
      label: item.label,
      value: item.numeric ? formatWholeNumber(Number(item.value)) : String(item.value),
      tone: getMetricTone(index)
    }));

    const fallbackTable: ReportVisualTable = {
      title: 'Operational Snapshot',
      columns: columnKeys.slice(0, 5).map((key) => getClassicColumnLabel(key)),
      rows: capRows(
        rows.map((row) => columnKeys.slice(0, 5).map((key) => String(flattenValue(row[key], key)))),
        6
      ),
      note: rows.length > 6 ? `Showing 6 of ${rows.length} rows here. Full detail remains below.` : undefined
    };

    const buildFallback = (): ReportVisualPresentation => ({
      eyebrow: 'Business ERP Intelligence',
      title: selectedReportLabel,
      subtitle: baseSubtitle,
      metrics: fallbackMetrics.length
        ? fallbackMetrics
        : [{ label: 'Rows', value: formatWholeNumber(rows.length), tone: 'emerald' }],
      tables: fallbackTable.columns.length && fallbackTable.rows.length ? [fallbackTable] : []
    });

    if (reportKey === 'sales' || reportKey === 'customer-sales-history') {
      const totalRevenue = toNumberValue(meta.totalNet ?? meta.totalSpent) || rows.reduce((sum, row) => sum + toNumberValue(row.netTotal), 0);
      const totalPaid = toNumberValue(meta.totalPaid) || rows.reduce((sum, row) => sum + toNumberValue(row.paidTotal), 0);
      const totalDue = toNumberValue(meta.totalDue) || rows.reduce((sum, row) => sum + toNumberValue(row.dueTotal), 0);
      const invoiceCount = toNumberValue(meta.invoiceCount ?? meta.totalOrders) || rows.length;
      const averageTicket = invoiceCount ? totalRevenue / invoiceCount : 0;
      const collectionRate = totalRevenue > 0 ? (totalPaid / totalRevenue) * 100 : 0;

      const periodMap = new Map<string, { sortKey: number; revenue: number; invoices: number; paid: number; due: number }>();
      const customerMap = new Map<string, { revenue: number; invoices: number }>();
      const productMap = new Map<string, { qty: number; revenue: number; invoices: number }>();

      rows.forEach((row) => {
        const saleDate = toDateValue(row.saleDate) ?? toDateValue(row.createdAt);
        const bucket = saleDate ?? dayjs();
        const bucketLabel = bucket.startOf('week').format('DD MMM');
        const existingPeriod = periodMap.get(bucketLabel) ?? {
          sortKey: bucket.startOf('week').valueOf(),
          revenue: 0,
          invoices: 0,
          paid: 0,
          due: 0
        };
        existingPeriod.revenue += toNumberValue(row.netTotal);
        existingPeriod.invoices += 1;
        existingPeriod.paid += toNumberValue(row.paidTotal);
        existingPeriod.due += toNumberValue(row.dueTotal);
        periodMap.set(bucketLabel, existingPeriod);

        const customerLabel = getCustomerLabel(row);
        const customerEntry = customerMap.get(customerLabel) ?? { revenue: 0, invoices: 0 };
        customerEntry.revenue += toNumberValue(row.netTotal);
        customerEntry.invoices += 1;
        customerMap.set(customerLabel, customerEntry);

        const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
        items.forEach((item) => {
          const part = isRecord(item.part) ? item.part : null;
          const itemLabel = getPartLabel(part, item);
          const productEntry = productMap.get(itemLabel) ?? { qty: 0, revenue: 0, invoices: 0 };
          productEntry.qty += toNumberValue(item.quantity);
          productEntry.revenue += toNumberValue(item.lineTotal);
          productEntry.invoices += 1;
          productMap.set(itemLabel, productEntry);
        });
      });

      const trendData = Array.from(periodMap.entries())
        .sort((a, b) => a[1].sortKey - b[1].sortKey)
        .slice(-6)
        .map(([label, value]) => ({
          label,
          value: value.revenue,
          secondaryValue: value.invoices,
          meta: `${value.invoices} inv`
        }));
      const metaTrendData =
        reportKey === 'customer-sales-history' && Array.isArray(meta.trendBreakdown)
          ? meta.trendBreakdown
              .filter(isRecord)
              .map((entry) => ({
                label: String(flattenValue(entry.label, 'label')),
                value: toNumberValue(entry.revenue),
                secondaryValue: toNumberValue(entry.invoices),
                meta: `${formatWholeNumber(toNumberValue(entry.invoices))} inv`
              }))
          : [];

      const mixSource = reportKey === 'customer-sales-history' ? productMap : customerMap;
      const mixTitle = reportKey === 'customer-sales-history' ? 'Product Revenue Mix' : 'Customer Revenue Mix';
      const mixData = Array.from(mixSource.entries())
        .sort((a, b) => b[1].revenue - a[1].revenue)
        .slice(0, 5)
        .map(([label, value]) => ({
          label,
          value: value.revenue,
          helper: reportKey === 'customer-sales-history' ? formatAmount(value.revenue) : `${value.invoices} invoices`
        }));
      const metaTopItems =
        reportKey === 'customer-sales-history' && Array.isArray(meta.topItems)
          ? meta.topItems
              .filter(isRecord)
              .map((entry) => ({
                label: String(flattenValue(entry.label, 'label')),
                qty: toNumberValue(entry.qty),
                revenue: toNumberValue(entry.revenue),
                invoices: toNumberValue(entry.invoices)
              }))
          : [];

      const trendTable: ReportVisualTable = {
        title: 'Sales Breakdown',
        columns: ['Period', 'Revenue', 'Invoices', 'Collected %', 'Due'],
        rows: capRows(
          metaTrendData.length
            ? metaTrendData.map((entry) => [
                entry.label,
                formatAmount(entry.value),
                formatWholeNumber(entry.secondaryValue),
                formatPercent(entry.value > 0 ? (toNumberValue(
                  (meta.trendBreakdown as ReportRow[]).find((row) => flattenValue(row.label, 'label') === entry.label)?.paid
                ) / entry.value) * 100 : 0),
                formatAmount(
                  toNumberValue((meta.trendBreakdown as ReportRow[]).find((row) => flattenValue(row.label, 'label') === entry.label)?.due)
                )
              ])
            : Array.from(periodMap.entries())
                .sort((a, b) => a[1].sortKey - b[1].sortKey)
                .map(([label, value]) => [
                  label,
                  formatAmount(value.revenue),
                  formatWholeNumber(value.invoices),
                  formatPercent(value.revenue > 0 ? (value.paid / value.revenue) * 100 : 0),
                  formatAmount(value.due)
                ]),
          6
        )
      };

      const itemTable: ReportVisualTable = {
        title: reportKey === 'customer-sales-history' ? 'Top Purchased Items' : 'Top Performing Items',
        columns: ['Item', 'Qty', 'Revenue', 'Invoices'],
        rows: capRows(
          metaTopItems.length
            ? metaTopItems.map((entry) => [
                entry.label,
                formatWholeNumber(entry.qty),
                formatAmount(entry.revenue),
                formatWholeNumber(entry.invoices)
              ])
            : Array.from(productMap.entries())
                .sort((a, b) => b[1].revenue - a[1].revenue)
                .map(([label, value]) => [
                  label,
                  formatWholeNumber(value.qty),
                  formatAmount(value.revenue),
                  formatWholeNumber(value.invoices)
                ]),
          6
        ),
        note: metaTopItems.length === 0 && productMap.size === 0 ? 'No line-item data found for the current filters.' : undefined
      };

      const customerName =
        reportKey === 'customer-sales-history' && isRecord(meta.customer)
          ? String(meta.customer.fullName ?? meta.customer.name ?? 'Customer')
          : null;

      return {
        eyebrow: reportKey === 'customer-sales-history' ? 'Customer Revenue Story' : 'Business ERP Intelligence',
        title: customerName ? `${customerName} Sales History` : 'Sales Performance Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Total Revenue', value: formatAmount(totalRevenue), helper: `${formatWholeNumber(invoiceCount)} invoices`, tone: 'emerald' },
          { label: 'Average Invoice', value: formatAmount(averageTicket), helper: 'Average billed amount', tone: 'ink' },
          { label: 'Collections', value: formatPercent(collectionRate), helper: `${formatAmount(totalPaid)} received`, tone: 'blue' },
          { label: 'Outstanding', value: formatAmount(totalDue), helper: totalDue > 0 ? 'Pending collection' : 'Fully settled', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Revenue',
          secondaryLabel: 'Invoices',
          data: metaTrendData.length ? metaTrendData : trendData
        },
        donutChart: (metaTopItems.length
          ? metaTopItems.map((entry) => ({
              label: entry.label,
              value: entry.revenue,
              helper: formatAmount(entry.revenue)
            }))
          : mixData
        ).length
          ? {
              title: mixTitle,
              totalLabel: 'PKR',
              data: metaTopItems.length
                ? metaTopItems.map((entry) => ({
                    label: entry.label,
                    value: entry.revenue,
                    helper: formatAmount(entry.revenue)
                  }))
                : mixData
            }
          : undefined,
        tables: [trendTable, itemTable].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'inventory-stock') {
      const totalQty = toNumberValue(meta.totalQty) || rows.reduce((sum, row) => sum + toNumberValue(row.quantity), 0);
      const totalReserved = toNumberValue(meta.totalReserved) || rows.reduce((sum, row) => sum + toNumberValue(row.reserved), 0);
      const lowStockCount =
        toNumberValue(meta.lowStockCount) ||
        rows.filter((row) => {
          const part = isRecord(row.part) ? row.part : null;
          return part ? toNumberValue(part.reorderLevel) > 0 && toNumberValue(row.quantity) <= toNumberValue(part.reorderLevel) : false;
        }).length;
      const reorderLevelMissingCount =
        toNumberValue(meta.reorderLevelMissingCount) ||
        rows.filter((row) => {
          const state = String(flattenValue(row.lowStockState, 'lowStockState')).toUpperCase();
          return state === 'REORDER_NOT_SET';
        }).length;
      const outOfStockCount = toNumberValue(meta.outOfStockCount) || rows.filter((row) => toNumberValue(row.quantity) <= 0).length;

      const topStockRows = Array.isArray(meta.topStockRows)
        ? meta.topStockRows
            .filter(isRecord)
            .map((row) => ({
              label: String(row.label ?? 'Part'),
              qty: toNumberValue(row.qty),
              reserved: toNumberValue(row.reserved),
              reorderLevel: toNumberValue(row.reorderLevel),
              stockValue: toNumberValue(row.stockValue)
            }))
        : rows
            .map((row) => {
              const part = isRecord(row.part) ? row.part : null;
              const label = part ? getPartLabel(part, {}) : String(flattenValue(row.part, 'part'));
              const qty = toNumberValue(row.quantity);
              const reserved = toNumberValue(row.reserved);
              const reorderLevel = part ? toNumberValue(part.reorderLevel) : 0;
              const stockValue = qty * (part ? toNumberValue(part.purchasePrice ?? part.salePrice) : 0);
              return { label, qty, reserved, reorderLevel, stockValue };
            })
            .sort((a, b) => b.qty - a.qty);
      const lowStockWatchRows = Array.isArray(meta.topLowStockRows)
        ? meta.topLowStockRows
            .filter(isRecord)
            .map((row) => ({
              label: String(row.label ?? 'Part'),
              qty: toNumberValue(row.qty),
              reserved: toNumberValue(row.reserved),
              reorderLevel: toNumberValue(row.reorderLevel)
            }))
        : topStockRows
            .filter((item) => item.reorderLevel > 0 && item.qty <= item.reorderLevel)
            .sort((a, b) => a.qty - b.qty);
      const missingReorderRows = Array.isArray(meta.topMissingReorderRows)
        ? meta.topMissingReorderRows
            .filter(isRecord)
            .map((row) => ({
              label: String(row.label ?? 'Part'),
              qty: toNumberValue(row.qty),
              reserved: toNumberValue(row.reserved),
              reorderLevel: toNumberValue(row.reorderLevel)
            }))
        : topStockRows
            .filter((item) => item.reorderLevel <= 0 && item.qty <= 0)
            .sort((a, b) => a.label.localeCompare(b.label));
      const healthyStockCount = Math.max(totalDetailedRows - lowStockCount - reorderLevelMissingCount, 0);

      return {
        eyebrow: 'Stock Control Studio',
        title: 'Inventory Stock Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'On Hand Qty', value: formatWholeNumber(totalQty), helper: `${formatWholeNumber(totalDetailedRows)} stock lines`, tone: 'emerald' },
          { label: 'Reserved Qty', value: formatWholeNumber(totalReserved), helper: 'Allocated against active demand', tone: 'ink' },
          { label: 'Low Stock', value: formatWholeNumber(lowStockCount), helper: 'Reached reorder threshold', tone: 'gold' },
          { label: 'Reorder Missing', value: formatWholeNumber(reorderLevelMissingCount), helper: 'Zero stock without threshold', tone: 'blue' },
          { label: 'Out of Stock', value: formatWholeNumber(outOfStockCount), helper: 'Immediate replenishment needed', tone: 'blue' }
        ],
        barChart: {
          primaryLabel: 'Qty',
          secondaryLabel: 'Reserved',
          data: topStockRows.slice(0, 6).map((item) => ({
            label: item.label.length > 12 ? `${item.label.slice(0, 12)}…` : item.label,
            value: item.qty,
            secondaryValue: item.reserved
          }))
        },
        donutChart: {
          title: 'Stock Health Mix',
          totalLabel: 'lines',
          data: [
            { label: 'Healthy', value: healthyStockCount },
            { label: 'Low Stock', value: lowStockCount },
            { label: 'Reorder Missing', value: reorderLevelMissingCount },
            { label: 'Out of Stock', value: outOfStockCount }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Low Stock Watchlist',
            columns: ['Part', 'On Hand', 'Reserved', 'Reorder Level'],
            rows: capRows(
              lowStockWatchRows.map((item) => [
                  item.label,
                  formatWholeNumber(item.qty),
                  formatWholeNumber(item.reserved),
                  formatWholeNumber(item.reorderLevel)
                ]),
              6
            )
          },
          {
            title: 'Missing Reorder Levels',
            columns: ['Part', 'On Hand', 'Reserved', 'Reorder Level'],
            rows: capRows(
              missingReorderRows.map((item) => [
                  item.label,
                  formatWholeNumber(item.qty),
                  formatWholeNumber(item.reserved),
                  formatWholeNumber(item.reorderLevel)
                ]),
              6
            )
          },
          {
            title: 'Highest Stock Value',
            columns: ['Part', 'Qty', 'Approx. Value'],
            rows: capRows(
              [...topStockRows]
                .sort((a, b) => b.stockValue - a.stockValue)
                .map((item) => [item.label, formatWholeNumber(item.qty), formatAmount(item.stockValue)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'inventory-movement') {
      const movementEntries = toNumberValue(meta.totalRows) || toNumberValue(meta.count) || rows.length;
      const inboundQty = toNumberValue(meta.inboundQty);
      const outboundQty = toNumberValue(meta.outboundQty);
      const movementByType = Array.isArray(meta.movementByType)
        ? meta.movementByType
            .filter(isRecord)
            .map((row) => ({
              label: formatStatus(String(row.label ?? 'Other')),
              qty: toNumberValue(row.qty),
              count: toNumberValue(row.count)
            }))
        : (() => {
            const grouped = new Map<string, { qty: number; count: number }>();
            rows.forEach((row) => {
              const txnType = typeof row.txnType === 'string' ? formatStatus(row.txnType) : 'Other';
              const qty = Math.abs(toNumberValue(row.quantity));
              const existing = grouped.get(txnType) ?? { qty: 0, count: 0 };
              existing.qty += qty;
              existing.count += 1;
              grouped.set(txnType, existing);
            });
            return Array.from(grouped.entries()).map(([label, value]) => ({ label, qty: value.qty, count: value.count }));
          })();
      const topMovedParts = Array.isArray(meta.topMovedParts)
        ? meta.topMovedParts
            .filter(isRecord)
            .map((row) => ({
              label: String(row.label ?? 'Part'),
              qty: toNumberValue(row.qty)
            }))
        : (() => {
            const partMap = new Map<string, number>();
            rows.forEach((row) => {
              const partLabel = String(flattenValue(row.part, 'part'));
              partMap.set(partLabel, (partMap.get(partLabel) ?? 0) + Math.abs(toNumberValue(row.quantity)));
            });
            return Array.from(partMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, qty]) => ({ label, qty }));
          })();
      const uniquePartCount = toNumberValue(meta.uniquePartCount) || topMovedParts.length;

      return {
        eyebrow: 'Inventory Flow Monitor',
        title: 'Inventory Movement Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Movement Entries', value: formatWholeNumber(movementEntries), helper: 'Logged stock transactions', tone: 'emerald' },
          { label: 'Inbound Qty', value: formatWholeNumber(inboundQty), helper: 'Receipts and positive adjustments', tone: 'blue' },
          { label: 'Outbound Qty', value: formatWholeNumber(outboundQty), helper: 'Sales, service, transfers and issues', tone: 'gold' },
          { label: 'Unique Parts', value: formatWholeNumber(uniquePartCount), helper: 'Distinct moving items', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Quantity',
          secondaryLabel: 'Entries',
          data: movementByType
            .sort((a, b) => b.qty - a.qty)
            .slice(0, 6)
            .map((item) => ({ label: item.label, value: item.qty, secondaryValue: item.count }))
        },
        donutChart: {
          title: 'Movement Direction Mix',
          totalLabel: 'qty',
          data: [
            { label: 'Inbound', value: inboundQty, helper: formatWholeNumber(inboundQty) },
            { label: 'Outbound', value: outboundQty, helper: formatWholeNumber(outboundQty) }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Most Moved Parts',
            columns: ['Part', 'Moved Qty'],
            rows: capRows(
              topMovedParts.map((item) => [item.label, formatWholeNumber(item.qty)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'service-bookings') {
      const statusMap = new Map<string, number>();
      const serviceMap = new Map<string, number>();
      const bookingTrend = new Map<string, { sortKey: number; count: number }>();

      rows.forEach((row) => {
        const status = typeof row.status === 'string' ? formatStatus(row.status) : 'Unknown';
        statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
        const serviceType = String(flattenValue(row.serviceType, 'serviceType'));
        serviceMap.set(serviceType, (serviceMap.get(serviceType) ?? 0) + 1);
        const bookingDate = toDateValue(row.preferredDate) ?? toDateValue(row.createdAt) ?? dayjs();
        const label = bookingDate.format('DD MMM');
        const bucket = bookingTrend.get(label) ?? { sortKey: bookingDate.valueOf(), count: 0 };
        bucket.count += 1;
        bookingTrend.set(label, bucket);
      });

      return {
        eyebrow: 'Service Demand Monitor',
        title: 'Service Booking Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Bookings', value: formatWholeNumber(rows.length), helper: 'Total scheduled requests', tone: 'emerald' },
          { label: 'Confirmed', value: formatWholeNumber(statusMap.get('Confirmed') ?? 0), helper: 'Ready to convert into job cards', tone: 'blue' },
          { label: 'New', value: formatWholeNumber(statusMap.get('New') ?? 0), helper: 'Awaiting confirmation', tone: 'ink' },
          { label: 'Jobs Opened', value: formatWholeNumber(toNumberValue(meta.completedJobs)), helper: 'Bookings already linked to jobs', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Bookings',
          data: Array.from(bookingTrend.entries())
            .sort((a, b) => a[1].sortKey - b[1].sortKey)
            .slice(-6)
            .map(([label, value]) => ({ label, value: value.count }))
        },
        donutChart: {
          title: 'Status Mix',
          totalLabel: 'jobs',
          data: Array.from(statusMap.entries()).map(([label, value]) => ({ label, value }))
        },
        tables: [
          {
            title: 'Demand by Service Type',
            columns: ['Service Type', 'Bookings'],
            rows: capRows(
              Array.from(serviceMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'service-jobs-status') {
      const statusMap = new Map<string, number>();
      const serviceMap = new Map<string, number>();
      const mechanicMap = new Map<string, number>();
      const platformMap = new Map<string, number>();
      let billTotal = 0;
      let unassignedMinutesTotal = 0;
      let onLiftMinutesTotal = 0;
      let inspectionMinutesTotal = 0;

      rows.forEach((row) => {
        const status = typeof row.status === 'string' ? formatStatus(row.status) : 'Unknown';
        statusMap.set(status, (statusMap.get(status) ?? 0) + 1);
        const serviceType = String(flattenValue(row.serviceType, 'serviceType'));
        serviceMap.set(serviceType, (serviceMap.get(serviceType) ?? 0) + 1);
        const mechanic = String(flattenValue(row.assignedTo, 'assignedTo'));
        mechanicMap.set(mechanic, (mechanicMap.get(mechanic) ?? 0) + 1);
        const platform = String(flattenValue(row.platform, 'platform'));
        platformMap.set(platform, (platformMap.get(platform) ?? 0) + 1);
        billTotal += toNumberValue(row.grandTotal);
        unassignedMinutesTotal += toNumberValue(row.unassignedMinutes);
        onLiftMinutesTotal += toNumberValue(row.onLiftMinutes);
        inspectionMinutesTotal += toNumberValue(row.inspectionMinutes);
      });

      const averageJobs = rows.length || 1;

      return {
        eyebrow: 'Workshop Operations Monitor',
        title: 'Service Job Status Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Open Jobs', value: formatWholeNumber(rows.length), helper: 'Jobs currently in system', tone: 'emerald' },
          { label: 'In Progress', value: formatWholeNumber(statusMap.get('In Progress') ?? 0), helper: 'Vehicles active on platforms', tone: 'blue' },
          {
            label: 'Inspection / Billing',
            value: formatWholeNumber((statusMap.get('Inspection') ?? 0) + (statusMap.get('Waiting Bill') ?? 0)),
            helper: 'Jobs past platform stage',
            tone: 'gold'
          },
          { label: 'Bill Value', value: formatAmount(billTotal), helper: 'Current total value in open jobs', tone: 'ink' },
          {
            label: 'Avg Unassigned',
            value: `${formatWholeNumber(Math.round(unassignedMinutesTotal / averageJobs))} min`,
            helper: 'Time before lift assignment',
            tone: 'blue'
          },
          {
            label: 'Avg On Lift',
            value: `${formatWholeNumber(Math.round(onLiftMinutesTotal / averageJobs))} min`,
            helper: 'Time spent on platform',
            tone: 'emerald'
          },
          {
            label: 'Avg Inspection',
            value: `${formatWholeNumber(Math.round(inspectionMinutesTotal / averageJobs))} min`,
            helper: 'Inspection duration',
            tone: 'gold'
          }
        ],
        barChart: {
          primaryLabel: 'Jobs',
          data: Array.from(statusMap.entries()).map(([label, value]) => ({ label, value }))
        },
        donutChart: {
          title: 'Service Mix',
          totalLabel: 'jobs',
          data: Array.from(serviceMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([label, value]) => ({ label, value, helper: `${value} jobs` }))
        },
        tables: [
          {
            title: 'Team Load',
            columns: ['Technician', 'Jobs Assigned'],
            rows: capRows(
              Array.from(mechanicMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          },
          {
            title: 'Platform Load',
            columns: ['Platform', 'Jobs'],
            rows: capRows(
              Array.from(platformMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatWholeNumber(value)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'supplier-purchases') {
      const supplierRows = rows.map((row) => ({
        supplier: String(flattenValue(row.supplier, 'supplier')),
        totalOrders: toNumberValue(row.totalOrders),
        totalAmount: toNumberValue(row.totalAmount)
      }));
      const totalSpend = supplierRows.reduce((sum, row) => sum + row.totalAmount, 0);
      const totalOrders = supplierRows.reduce((sum, row) => sum + row.totalOrders, 0);

      return {
        eyebrow: 'Procurement Intelligence',
        title: 'Supplier Purchase Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Supplier Spend', value: formatAmount(totalSpend), helper: `${formatWholeNumber(totalOrders)} orders`, tone: 'emerald' },
          { label: 'Suppliers Active', value: formatWholeNumber(supplierRows.length), helper: 'Suppliers in current range', tone: 'ink' },
          { label: 'Average Order', value: formatAmount(totalOrders ? totalSpend / totalOrders : 0), helper: 'Average PO size', tone: 'blue' },
          { label: 'Top Supplier Share', value: formatPercent(totalSpend ? (Math.max(...supplierRows.map((row) => row.totalAmount), 0) / totalSpend) * 100 : 0), helper: 'Largest spend concentration', tone: 'gold' }
        ],
        barChart: {
          primaryLabel: 'Spend',
          secondaryLabel: 'Orders',
          data: supplierRows
            .sort((a, b) => b.totalAmount - a.totalAmount)
            .slice(0, 6)
            .map((row) => ({ label: row.supplier, value: row.totalAmount, secondaryValue: row.totalOrders }))
        },
        donutChart: {
          title: 'Supplier Spend Mix',
          totalLabel: 'PKR',
          data: supplierRows
            .sort((a, b) => b.totalAmount - a.totalAmount)
            .slice(0, 5)
            .map((row) => ({ label: row.supplier, value: row.totalAmount, helper: formatAmount(row.totalAmount) }))
        },
        tables: [
          {
            title: 'Supplier Leaderboard',
            columns: ['Supplier', 'Orders', 'Spend'],
            rows: capRows(
              supplierRows
                .sort((a, b) => b.totalAmount - a.totalAmount)
                .map((row) => [row.supplier, formatWholeNumber(row.totalOrders), formatAmount(row.totalAmount)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'warranty') {
      const totalWarranties = toNumberValue(meta.totalRows) || toNumberValue(meta.totalWarranties) || rows.length;
      const totalClaims = toNumberValue(meta.totalClaims);
      const activeCount = toNumberValue(meta.active);
      const expiredCount = toNumberValue(meta.expired);
      const metaPartBreakdown = Array.isArray(meta.partBreakdown)
        ? meta.partBreakdown
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value)
            }))
            .filter((entry) => entry.value > 0)
        : [];
      const partMap = new Map<string, number>();

      rows.forEach((row) => {
        const partLabel = String(flattenValue(row.part, 'part'));
        partMap.set(partLabel, (partMap.get(partLabel) ?? 0) + 1);
      });

      const partBreakdown =
        metaPartBreakdown.length > 0
          ? metaPartBreakdown
          : Array.from(partMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, value]) => ({ label, value }));

      return {
        eyebrow: 'Warranty Coverage Monitor',
        title: 'Warranty Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Active Warranties', value: formatWholeNumber(activeCount), helper: `${formatWholeNumber(totalWarranties)} total records`, tone: 'emerald' },
          { label: 'Claims Logged', value: formatWholeNumber(totalClaims), helper: totalWarranties ? formatPercent((totalClaims / totalWarranties) * 100) : '0%', tone: 'blue' },
          { label: 'Expired', value: formatWholeNumber(expiredCount), helper: 'Coverage already closed', tone: 'gold' },
          { label: 'Open Coverage', value: formatWholeNumber(totalWarranties - expiredCount), helper: 'Still within warranty window', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Coverage',
          data: [
            { label: 'Active', value: activeCount },
            { label: 'Expired', value: expiredCount },
            { label: 'Claims', value: totalClaims }
          ]
        },
        donutChart: {
          title: 'Coverage by Part',
          totalLabel: 'records',
          data: partBreakdown.slice(0, 5)
        },
        tables: [
          {
            title: 'Top Warranty Parts',
            columns: ['Part', 'Warranty Lines'],
            rows: capRows(
              partBreakdown.map((entry) => [entry.label, formatWholeNumber(entry.value)]),
              6
            )
          }
        ].filter((table) => table.rows.length)
      };
    }

    if (reportKey === 'employee') {
      const totalEmployees = toNumberValue(meta.totalRows) || toNumberValue(meta.count) || rows.length;
      const activeCount = toNumberValue(meta.activeCount) || rows.filter((row) => !!row.isActive).length;
      const inactiveCount = toNumberValue(meta.inactiveCount) || Math.max(0, totalEmployees - activeCount);
      const averageBasicSalary =
        toNumberValue(meta.averageBasicSalary) ||
        (rows.length ? rows.reduce((sum, row) => sum + toNumberValue(row.basicSalary), 0) / rows.length : 0);

      const metaDepartmentBreakdown = Array.isArray(meta.departmentBreakdown)
        ? meta.departmentBreakdown
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value)
            }))
            .filter((entry) => entry.value > 0)
        : [];
      const metaDesignationBreakdown = Array.isArray(meta.designationBreakdown)
        ? meta.designationBreakdown
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value)
            }))
            .filter((entry) => entry.value > 0)
        : [];

      const departmentMap = new Map<string, number>();
      const designationMap = new Map<string, number>();

      rows.forEach((row) => {
        departmentMap.set(
          String(flattenValue(row.department, 'department')),
          (departmentMap.get(String(flattenValue(row.department, 'department'))) ?? 0) + 1
        );
        designationMap.set(
          String(flattenValue(row.designation, 'designation')),
          (designationMap.get(String(flattenValue(row.designation, 'designation'))) ?? 0) + 1
        );
      });

      const departmentBreakdown =
        metaDepartmentBreakdown.length > 0
          ? metaDepartmentBreakdown
          : Array.from(departmentMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, value]) => ({ label, value }));
      const designationBreakdown =
        metaDesignationBreakdown.length > 0
          ? metaDesignationBreakdown
          : Array.from(designationMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, value]) => ({ label, value }));

      return {
        eyebrow: 'People & Capacity',
        title: 'Employee Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Total Employees', value: formatWholeNumber(totalEmployees), helper: `${formatWholeNumber(activeCount)} active`, tone: 'emerald' },
          { label: 'Inactive', value: formatWholeNumber(inactiveCount), helper: 'Offboarded or paused staff', tone: 'gold' },
          { label: 'Departments', value: formatWholeNumber(departmentBreakdown.length), helper: 'Operational spread', tone: 'ink' },
          { label: 'Avg Basic Salary', value: formatAmount(averageBasicSalary), helper: 'Base monthly salary average', tone: 'blue' }
        ],
        barChart: {
          primaryLabel: 'Employees',
          data: departmentBreakdown.slice(0, 6)
        },
        donutChart: {
          title: 'Designation Mix',
          totalLabel: 'staff',
          data: designationBreakdown.slice(0, 5)
        },
        tables: [
          {
            title: 'Department Strength',
            columns: ['Department', 'Employees'],
            rows: capRows(
              departmentBreakdown.map((entry) => [entry.label, formatWholeNumber(entry.value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'payroll') {
      const totalNet = toNumberValue(meta.total) || rows.reduce((sum, row) => sum + toNumberValue(row.netSalary), 0);
      const allowanceTotal = toNumberValue(meta.allowanceTotal) || rows.reduce((sum, row) => sum + toNumberValue(row.allowances), 0);
      const deductionTotal = toNumberValue(meta.deductionTotal) || rows.reduce((sum, row) => sum + toNumberValue(row.deductions), 0);
      const totalPayrollRows = toNumberValue(meta.totalRows) || rows.length;
      const metaDepartmentBreakdown = Array.isArray(meta.departmentBreakdown)
        ? meta.departmentBreakdown
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value)
            }))
            .filter((entry) => entry.value > 0)
        : [];
      const metaTopEarners = Array.isArray(meta.topEarners)
        ? meta.topEarners
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value),
              secondaryValue: toNumberValue(entry.secondaryValue)
            }))
            .filter((entry) => entry.value > 0)
        : [];
      const departmentMap = new Map<string, number>();

      rows.forEach((row) => {
        const employee = isRecord(row.employee) ? row.employee : null;
        const department = employee ? String(employee.department ?? 'Unassigned') : 'Unassigned';
        departmentMap.set(department, (departmentMap.get(department) ?? 0) + toNumberValue(row.netSalary));
      });

      const departmentBreakdown =
        metaDepartmentBreakdown.length > 0
          ? metaDepartmentBreakdown
          : Array.from(departmentMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, value]) => ({ label, value }));
      const topEarners =
        metaTopEarners.length > 0
          ? metaTopEarners
          : rows
              .map((row) => ({
                label: String(flattenValue(row.employee, 'employee')),
                value: toNumberValue(row.netSalary),
                secondaryValue: toNumberValue(row.grossSalary)
              }))
              .sort((a, b) => b.value - a.value)
              .slice(0, 6);

      return {
        eyebrow: 'Payroll Control Panel',
        title: 'Payroll Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Net Payroll', value: formatAmount(totalNet), helper: `${formatWholeNumber(totalPayrollRows)} payroll slips`, tone: 'emerald' },
          { label: 'Allowances', value: formatAmount(allowanceTotal), helper: 'Additions paid this month', tone: 'blue' },
          { label: 'Deductions', value: formatAmount(deductionTotal), helper: 'Recoveries and penalties', tone: 'gold' },
          { label: 'Average Net Pay', value: formatAmount(totalPayrollRows ? totalNet / totalPayrollRows : 0), helper: 'Mean payout per employee', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Net Salary',
          secondaryLabel: 'Gross Salary',
          data: topEarners
        },
        donutChart: {
          title: 'Department Payroll Mix',
          totalLabel: 'PKR',
          data: departmentBreakdown.slice(0, 5).map((entry) => ({
            label: entry.label,
            value: entry.value,
            helper: formatAmount(entry.value)
          }))
        },
        tables: [
          {
            title: 'Top Payroll Cost Centers',
            columns: ['Department', 'Net Payroll'],
            rows: capRows(
              departmentBreakdown.map((entry) => [entry.label, formatAmount(entry.value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'financial-summary') {
      const income = toNumberValue(meta.income);
      const expense = toNumberValue(meta.expense);
      const net = toNumberValue(meta.net);
      const sourceMap = new Map<string, number>();

      rows.forEach((row) => {
        const source = typeof row.source === 'string' ? formatStatus(row.source) : 'Other';
        sourceMap.set(source, (sourceMap.get(source) ?? 0) + toNumberValue(row.amount));
      });

      return {
        eyebrow: 'Finance Command Center',
        title: 'Financial Summary Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Income', value: formatAmount(income), helper: 'Credit transactions', tone: 'emerald' },
          { label: 'Expense', value: formatAmount(expense), helper: 'Debit transactions', tone: 'gold' },
          { label: 'Net Position', value: formatAmount(net), helper: net >= 0 ? 'Positive operating balance' : 'Negative operating balance', tone: 'blue' },
          { label: 'Transactions', value: formatWholeNumber(rows.length), helper: 'Ledger lines in current range', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Amount',
          data: Array.from(sourceMap.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 6)
            .map(([label, value]) => ({ label, value }))
        },
        donutChart: {
          title: 'Income vs Expense',
          totalLabel: 'PKR',
          data: [
            { label: 'Income', value: income, helper: formatAmount(income) },
            { label: 'Expense', value: expense, helper: formatAmount(expense) }
          ].filter((item) => item.value > 0)
        },
        tables: [
          {
            title: 'Source Breakdown',
            columns: ['Source', 'Amount'],
            rows: capRows(
              Array.from(sourceMap.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([label, value]) => [label, formatAmount(value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'inter-shop-transfers') {
      const totals = isRecord(meta.totals) ? meta.totals : {};
      const grouped = isRecord(meta.grouped) ? meta.grouped : {};
      const totalTransferRequests = toNumberValue(meta.totalRows) || rows.length;
      const metaReceivingBreakdown = Array.isArray(meta.receivingBreakdown)
        ? meta.receivingBreakdown
            .filter(isRecord)
            .map((entry) => ({
              label: String(flattenValue(entry.label, 'label')),
              value: toNumberValue(entry.value)
            }))
            .filter((entry) => entry.value > 0)
        : [];
      const receivingMap = new Map<string, number>();

      rows.forEach((row) => {
        const toShop = String(flattenValue(row.toShop, 'toShop'));
        const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
        const totalRequested = items.reduce((sum, item) => sum + toNumberValue(item.quantityRequested), 0);
        receivingMap.set(toShop, (receivingMap.get(toShop) ?? 0) + totalRequested);
      });

      const receivingBreakdown =
        metaReceivingBreakdown.length > 0
          ? metaReceivingBreakdown
          : Array.from(receivingMap.entries())
              .sort((a, b) => b[1] - a[1])
              .map(([label, value]) => ({ label, value }));

      return {
        eyebrow: 'Inter-Branch Fulfillment',
        title: 'Inter Shop Transfer Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Requested Qty', value: formatWholeNumber(toNumberValue(totals.requested)), helper: 'Total requested across lines', tone: 'emerald' },
          { label: 'Approved Qty', value: formatWholeNumber(toNumberValue(totals.approved)), helper: 'Ready for dispatch', tone: 'blue' },
          { label: 'Received Qty', value: formatWholeNumber(toNumberValue(totals.received)), helper: 'Successfully completed transfers', tone: 'gold' },
          { label: 'Transfer Requests', value: formatWholeNumber(totalTransferRequests), helper: 'Requests matching filters', tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Requests',
          data: Object.entries(grouped).map(([label, value]) => ({ label: formatStatus(label), value: toNumberValue(value) }))
        },
        donutChart: {
          title: 'Demand by Receiving Shop',
          totalLabel: 'qty',
          data: receivingBreakdown.slice(0, 5)
        },
        tables: [
          {
            title: 'Transfer Load by Shop',
            columns: ['Receiving Shop', 'Requested Qty'],
            rows: capRows(
              receivingBreakdown.map((entry) => [entry.label, formatWholeNumber(entry.value)]),
              6
            )
          }
        ]
      };
    }

    if (reportKey === 'shop-operations') {
      const totalSales = rows.reduce((sum, row) => sum + toNumberValue(row.salesNet), 0);
      const totalPurchases = rows.reduce((sum, row) => sum + toNumberValue(row.purchasesCount), 0);
      const totalServices = rows.reduce((sum, row) => sum + toNumberValue(row.servicesCount), 0);
      const totalEmployees = rows.reduce((sum, row) => sum + toNumberValue(row.employeesCount), 0);

      return {
        eyebrow: 'Executive Network View',
        title: 'Shop Operations Report',
        subtitle: baseSubtitle,
        metrics: [
          { label: 'Active Shops', value: formatWholeNumber(rows.length), helper: 'Visible under current scope', tone: 'emerald' },
          { label: 'Sales Net', value: formatAmount(totalSales), helper: 'Combined sales value', tone: 'blue' },
          { label: 'Purchase Orders', value: formatWholeNumber(totalPurchases), helper: 'Orders raised across shops', tone: 'gold' },
          { label: 'Employees', value: formatWholeNumber(totalEmployees), helper: `${formatWholeNumber(totalServices)} service jobs in data`, tone: 'ink' }
        ],
        barChart: {
          primaryLabel: 'Sales Net',
          secondaryLabel: 'Services',
          data: rows
            .map((row) => ({
              label: String(flattenValue(row.shopName, 'shopName')),
              value: toNumberValue(row.salesNet),
              secondaryValue: toNumberValue(row.servicesCount)
            }))
            .sort((a, b) => b.value - a.value)
            .slice(0, 6)
        },
        donutChart: {
          title: 'Sales Share by Shop',
          totalLabel: 'PKR',
          data: rows
            .map((row) => ({
              label: String(flattenValue(row.shopName, 'shopName')),
              value: toNumberValue(row.salesNet),
              helper: formatAmount(toNumberValue(row.salesNet))
            }))
            .filter((item) => item.value > 0)
            .sort((a, b) => b.value - a.value)
            .slice(0, 5)
        },
        tables: [
          {
            title: 'Shop Performance',
            columns: ['Shop', 'Sales Net', 'Purchases', 'Services', 'Employees'],
            rows: capRows(
              rows.map((row) => [
                String(flattenValue(row.shopName, 'shopName')),
                formatAmount(toNumberValue(row.salesNet)),
                formatWholeNumber(toNumberValue(row.purchasesCount)),
                formatWholeNumber(toNumberValue(row.servicesCount)),
                formatWholeNumber(toNumberValue(row.employeesCount))
              ]),
              6
            )
          }
        ]
      };
    }

    return buildFallback();
  }, [
    columnKeys,
    meta,
    periodLabel,
    reportGeneratedAt,
    reportKey,
    rows,
    selectedReportLabel,
    selectedShopLabel,
    summaryItems
  ]);

  const getPrintableFilters = () =>
    [
      ...activeFilterKeys
        .map((key) => ({
          label: getFilterLabel(key),
          value: resolveFilterValueLabel(key)
        }))
        .filter((filter) => filter.value !== 'Any' && !filter.value.startsWith('All ')),
      ...(reportSearch.trim() ? [{ label: 'Search', value: reportSearch.trim() }] : [])
    ];

  const printCurrentReport = () => {
    if (!filteredRows.length && !summaryItems.length) {
      message.warning('Run report first to print report data.');
      return;
    }

    const activeFilters = getPrintableFilters();

    const filterRowsHtml = activeFilters.length
      ? activeFilters
          .map(
            (filter) =>
              `<tr><th style="width: 35%;">${escapeHtml(filter.label)}</th><td>${escapeHtml(filter.value)}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="2">No filters applied</td></tr>';

    const primaryTotal = getPrimaryReportTotal(reportKey, meta);

    if (useClassicReportLayout) {
      if (reportKey === 'today-in-out') {
        const reportDateRange = `${filters.from ? filters.from.format('DD MMM YYYY') : '-'} to ${filters.to ? filters.to.format('DD MMM YYYY') : '-'}`;
        const stockSheetRows = filteredRows;
        const firstPageRowCount = 12;
        const subsequentPageRowCount = 14;
        const summaryCards = [
          { label: 'Opening Qty', value: classicFooterValues.openingQty ?? '0' },
          { label: 'In Qty', value: classicFooterValues.inQty ?? '0' },
          { label: 'Out Qty', value: classicFooterValues.outQty ?? '0' },
          { label: 'Closing Qty', value: classicFooterValues.closingQty ?? '0' }
        ];

        const buildStockSheetRows = (pageRows: ReportRow[]) =>
          pageRows.length
            ? pageRows
                .map((row) => {
                  const partCode = escapeHtml(getClassicCellValue(row.partCode, 'partCode'));
                  const partName = escapeHtml(getClassicCellValue(row.partName, 'partName'));
                  const model = escapeHtml(getClassicCellValue(row.model, 'model'));
                  const openingQty = escapeHtml(getClassicCellValue(row.openingQty, 'openingQty'));
                  const inQty = escapeHtml(getClassicCellValue(row.inQty, 'inQty'));
                  const outQty = escapeHtml(getClassicCellValue(row.outQty, 'outQty'));
                  const closingQty = escapeHtml(getClassicCellValue(row.closingQty, 'closingQty'));
                  const shelf = escapeHtml(getClassicCellValue(row.shelf, 'shelf'));

                  return `
                    <tr>
                      <td class="code-cell">${partCode}</td>
                      <td class="name-cell">${partName}</td>
                      <td class="model-cell">${model}</td>
                      <td class="num">${openingQty}</td>
                      <td class="num">${inQty}</td>
                      <td class="num">${outQty}</td>
                      <td class="num">${closingQty}</td>
                      <td class="write-cell"><span class="write-space"></span></td>
                      <td class="write-cell"><span class="write-space"></span></td>
                      <td class="shelf-cell">${shelf || '-'}</td>
                    </tr>
                  `;
                })
                .join('')
            : `
                <tr>
                  <td colspan="10" class="empty">No rows returned for this report.</td>
                </tr>
              `;

        const pageChunks: ReportRow[][] = [];
        if (stockSheetRows.length === 0) {
          pageChunks.push([]);
        } else {
          pageChunks.push(stockSheetRows.slice(0, firstPageRowCount));
          let index = firstPageRowCount;
          while (index < stockSheetRows.length) {
            pageChunks.push(stockSheetRows.slice(index, index + subsequentPageRowCount));
            index += subsequentPageRowCount;
          }
        }
        const totalPages = pageChunks.length;

        const summaryStripHtml = summaryCards
          .map(
            (item) => `
              <div class="stock-sheet-summary-card">
                <span>${escapeHtml(item.label)}</span>
                <strong>${escapeHtml(item.value)}</strong>
              </div>
            `
          )
          .join('');

        const stockSheetFooter = `
          <div class="stock-sheet-footer">
            <div class="sign-box">
              <span>Counted By</span>
              <strong></strong>
            </div>
            <div class="sign-box">
              <span>Verified By</span>
              <strong></strong>
            </div>
            <div class="sign-box">
              <span>Count Time</span>
              <strong></strong>
            </div>
          </div>
          <div class="stock-sheet-approval-footer">
            <div class="sign-box approval-box">
              <span>Store Incharge Signature / Stamp</span>
              <strong></strong>
            </div>
            <div class="sign-box approval-box">
              <span>Accounts Signature / Stamp</span>
              <strong></strong>
            </div>
            <div class="sign-box approval-box">
              <span>Auditor Signature / Stamp</span>
              <strong></strong>
            </div>
          </div>
        `;

        const pageHtml = pageChunks
          .map((pageRows, pageIndex) => {
            const isFirstPage = pageIndex === 0;
            const isLastPage = pageIndex === totalPages - 1;
            return `
              <section class="stock-sheet-page">
                <div class="stock-sheet-header">
                  <div>
                    <h1>${escapeHtml(selectedReportLabel)}</h1>
                    <p>Shop: ${escapeHtml(selectedShopLabel)}</p>
                    <p>Period: ${escapeHtml(reportDateRange)}</p>
                  </div>
                  <div class="stock-sheet-meta">
                    <span>Generated: ${escapeHtml(generatedAtLabel)}</span>
                    <span>Rows: ${escapeHtml(String(stockSheetRows.length))}</span>
                    <span>Page ${escapeHtml(String(pageIndex + 1))} of ${escapeHtml(String(totalPages))}</span>
                  </div>
                </div>
                <div class="stock-sheet-context-row">
                  <div class="topline-field">
                    <span>Prepared By Shop</span>
                    <strong>${escapeHtml(selectedShopLabel)}</strong>
                  </div>
                  <div class="topline-field">
                    <span>Date</span>
                    <strong>${escapeHtml(filters.to ? filters.to.format('DD MMM YYYY') : dayjs().format('DD MMM YYYY'))}</strong>
                  </div>
                  <div class="topline-field">
                    <span>Shift</span>
                    <strong></strong>
                  </div>
                </div>
                <div class="stock-sheet-topline">
                  <div class="topline-field">
                    <span>Section / Counter Name</span>
                    <strong></strong>
                  </div>
                  <div class="topline-field">
                    <span>Count Date</span>
                    <strong>${escapeHtml(filters.to ? filters.to.format('DD MMM YYYY') : dayjs().format('DD MMM YYYY'))}</strong>
                  </div>
                </div>
                ${
                  isFirstPage
                    ? `
                      <div class="stock-sheet-summary-strip">${summaryStripHtml}</div>
                      ${
                        activeFilters.length
                          ? `<div class="stock-sheet-filter-line">${activeFilters.map((filter) => `<span><strong>${escapeHtml(filter.label)}:</strong> ${escapeHtml(filter.value)}</span>`).join('')}</div>`
                          : ''
                      }
                    `
                    : ''
                }
                <table class="stock-sheet-table">
                  <thead>
                    <tr>
                      <th class="code-cell">Part Code</th>
                      <th class="name-cell">Part Name</th>
                      <th class="model-cell">Model</th>
                      <th class="qty-cell">Opening Qty</th>
                      <th class="qty-cell">In Qty</th>
                      <th class="qty-cell">Out Qty</th>
                      <th class="qty-cell">Closing Qty</th>
                      <th class="physical-cell">Physical Qty</th>
                      <th class="difference-cell">Difference</th>
                      <th class="shelf-cell">Shelf</th>
                    </tr>
                  </thead>
                  <tbody>${buildStockSheetRows(pageRows)}</tbody>
                  ${
                    isLastPage
                      ? `
                        <tfoot>
                          <tr>
                            <td class="footer-label" colspan="3">G Total</td>
                            <td class="num">${escapeHtml(classicFooterValues.openingQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.inQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.outQty ?? '0')}</td>
                            <td class="num">${escapeHtml(classicFooterValues.closingQty ?? '0')}</td>
                            <td></td>
                            <td></td>
                            <td></td>
                          </tr>
                        </tfoot>
                      `
                      : ''
                  }
                </table>
                ${isLastPage ? stockSheetFooter : ''}
              </section>
            `;
          })
          .join('');

        const bodyHtml = `
          <section class="stock-sheet-print">
            ${pageHtml}
          </section>
        `;

        openPrintHtmlDocument({
          title: `${selectedReportLabel} - ${selectedShopLabel}`,
          bodyHtml,
          extraStyles: `
            body { font-family: Arial, Helvetica, sans-serif; padding: 8px; color: #111; }
            .stock-sheet-page { page-break-after: always; }
            .stock-sheet-page:last-child { page-break-after: auto; }
            .stock-sheet-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 8px; }
            .stock-sheet-header h1 { margin: 0 0 4px; font-size: 20px; font-weight: 700; }
            .stock-sheet-header p { margin: 2px 0; font-size: 11px; }
            .stock-sheet-meta { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; font-size: 11px; }
            .stock-sheet-context-row { display: grid; grid-template-columns: 1.4fr 0.8fr 0.8fr; gap: 16px; margin-bottom: 8px; }
            .stock-sheet-topline { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; margin-bottom: 8px; }
            .topline-field { display: flex; flex-direction: column; gap: 6px; }
            .topline-field span { font-size: 10px; font-weight: 700; text-transform: uppercase; }
            .topline-field strong { border-bottom: 1px solid #000; min-height: 18px; font-size: 11px; font-weight: 600; }
            .stock-sheet-summary-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
            .stock-sheet-summary-card { border: 1px solid #000; padding: 6px 8px; }
            .stock-sheet-summary-card span { display: block; font-size: 10px; text-transform: uppercase; color: #444; }
            .stock-sheet-summary-card strong { display: block; margin-top: 3px; font-size: 14px; }
            .stock-sheet-filter-line { display: flex; flex-wrap: wrap; gap: 8px 14px; font-size: 10px; margin-bottom: 8px; }
            .stock-sheet-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
            .stock-sheet-table th, .stock-sheet-table td {
              border: 1px solid #000;
              padding: 5px 6px;
              font-size: 10px;
              vertical-align: middle;
              white-space: normal;
              word-break: normal;
              overflow-wrap: break-word;
            }
            .stock-sheet-table th { background: #fff; font-weight: 700; text-align: center; }
            .stock-sheet-table tbody tr { height: 44px; }
            .stock-sheet-table .num { text-align: right; }
            .stock-sheet-table .empty { text-align: center; padding: 18px 8px; }
            .stock-sheet-table .footer-label { font-weight: 700; text-align: left; }
            .stock-sheet-table tfoot td { font-weight: 700; border-top: 2px solid #000; }
            .stock-sheet-table .code-cell { width: 11%; }
            .stock-sheet-table .name-cell { width: 19%; }
            .stock-sheet-table .model-cell { width: 15%; }
            .stock-sheet-table .qty-cell { width: 7%; }
            .stock-sheet-table .physical-cell { width: 12%; }
            .stock-sheet-table .difference-cell { width: 11%; }
            .stock-sheet-table .shelf-cell { width: 9%; }
            .stock-sheet-table .write-cell { background: #fff; }
            .write-space { display: block; min-height: 30px; }
            .stock-sheet-footer { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 14px; }
            .stock-sheet-approval-footer { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 18px; }
            .sign-box { display: flex; flex-direction: column; gap: 22px; }
            .sign-box span { font-size: 10px; font-weight: 600; text-transform: uppercase; }
            .sign-box strong { border-bottom: 1px solid #000; min-height: 16px; }
            .approval-box { gap: 28px; }
            .approval-box strong { min-height: 24px; }
            @page { size: A4 landscape; margin: 8mm; }
          `
        });
        return;
      }

      const footerValues = getClassicFooterValues(reportKey, filteredRows, meta, PAGED_REPORT_KEYS.has(reportKey), columnKeys);
      const reportDateRange = `${filters.from ? filters.from.format('M/D/YYYY') : '-'}   To: ${filters.to ? filters.to.format('M/D/YYYY') : '-'}`;
      const visibleRows = filteredRows;
      const tableHeaders = columnKeys.map((key) => `<th class="${isNumericColumnKey(key) ? 'num' : ''}">${escapeHtml(getClassicColumnLabel(key))}</th>`).join('');
      const tableBody = visibleRows.length
        ? visibleRows
            .map((row) => {
              const cells = columnKeys
                .map((key) => `<td class="${isNumericColumnKey(key) ? 'num' : ''}">${escapeHtml(getClassicCellValue(row[key], key))}</td>`)
                .join('');
              return `<tr>${cells}</tr>`;
            })
            .join('')
        : `<tr><td colspan="${Math.max(columnKeys.length, 1)}" class="empty">No rows returned for this report.</td></tr>`;

      const footerHtml =
        columnKeys.length && Object.keys(footerValues).length
          ? `<tfoot><tr>${columnKeys
              .map((key, index) => {
                if (index === 0) {
                  return `<td class="footer-label">G Total</td>`;
                }
                return `<td class="${isNumericColumnKey(key) ? 'num' : ''} footer-value">${escapeHtml(footerValues[key] ?? '')}</td>`;
              })
              .join('')}</tr></tfoot>`
          : '';

      const summaryStripHtml = classicSummaryItems
        .map(
          (item) => `
            <div class="classic-summary-card">
              <span>${escapeHtml(item.label)}</span>
              <strong>${escapeHtml(item.numeric ? formatClassicNumber(Number(item.value)) : String(item.value))}</strong>
            </div>
          `
        )
        .join('');

      const bodyHtml = `
        <section class="classic-report-print">
          <div class="classic-report-header">
            <h1>${escapeHtml(selectedReportLabel)} <span>From: ${escapeHtml(reportDateRange)}</span></h1>
            <div class="classic-report-subline">
              <span>Shop: ${escapeHtml(selectedShopLabel)}</span>
              <span>Generated: ${escapeHtml(generatedAtLabel)}</span>
              <span>Rows: ${escapeHtml(String(filteredRows.length))}</span>
            </div>
          </div>
          <div class="classic-summary-strip">${summaryStripHtml}</div>
          ${
            activeFilters.length
              ? `<div class="classic-filter-line">${activeFilters.map((filter) => `<span><strong>${escapeHtml(filter.label)}:</strong> ${escapeHtml(filter.value)}</span>`).join('')}</div>`
              : ''
          }
          <table class="classic-report-table">
            <thead><tr>${tableHeaders || '<th>Data</th>'}</tr></thead>
            <tbody>${tableBody}</tbody>
            ${footerHtml}
          </table>
        </section>
      `;

      openPrintHtmlDocument({
        title: `${selectedReportLabel} - ${selectedShopLabel}`,
        bodyHtml,
        extraStyles: `
          body { font-family: Arial, Helvetica, sans-serif; padding: 10px; color: #111; }
          .classic-report-header { margin-bottom: 8px; }
          .classic-report-header h1 { margin: 0; text-align: center; font-size: 20px; font-weight: 700; }
          .classic-report-header h1 span { font-size: 15px; font-weight: 500; }
          .classic-report-subline { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; margin-top: 4px; border-bottom: 1px solid #111; padding-bottom: 4px; }
          .classic-summary-strip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin: 8px 0; }
          .classic-summary-card { border: 1px solid #bfbfbf; padding: 6px 8px; }
          .classic-summary-card span { display: block; font-size: 10px; text-transform: uppercase; color: #555; }
          .classic-summary-card strong { display: block; font-size: 14px; margin-top: 2px; }
          .classic-filter-line { display: flex; flex-wrap: wrap; gap: 10px 16px; font-size: 11px; margin-bottom: 8px; }
          .classic-report-table th, .classic-report-table td { border: 1px solid #000; padding: 4px 6px; font-size: 11px; }
          .classic-report-table th { background: #fff; font-weight: 700; }
          .classic-report-table .num { text-align: right; }
          .classic-report-table .empty { text-align: center; }
          .classic-report-table tfoot td { font-weight: 700; border-top: 2px solid #000; }
          .classic-report-table .footer-label { text-align: left; }
          @page { size: A4 landscape; margin: 8mm; }
        `
      });
      return;
    }

    const summaryRowsHtml = summaryItems.length
      ? summaryItems
          .map(
            (item) => `<tr><th style="width: 35%;">${escapeHtml(item.label)}</th><td>${escapeHtml(String(item.value))}</td></tr>`
          )
          .join('') +
        (primaryTotal ? `<tr><th style="width: 35%;">${escapeHtml(primaryTotal.label)}</th><td>${escapeHtml(primaryTotal.value)}</td></tr>` : '')
      : '<tr><td colspan="2">No summary metrics</td></tr>';

    const dataHeaderHtml = columnKeys
      .map((key) => `<th>${escapeHtml(getClassicColumnLabel(key))}</th>`)
      .join('');

    const dataRowsHtml = filteredRows.length
      ? filteredRows
          .map((row) => {
            const cells = columnKeys
              .map((key) => `<td>${escapeHtml(String(flattenValue(row[key], key)))}</td>`)
              .join('');
            return `<tr>${cells}</tr>`;
          })
          .join('')
      : `<tr><td colspan="${Math.max(columnKeys.length, 1)}">No rows returned for this report.</td></tr>`;

    const printablePeriod = periodLabel || 'N/A';

    const bodyHtml = `
      <section>
        <h2 style="margin: 0 0 6px 0;">${escapeHtml(selectedReportLabel)}</h2>
        <p style="margin: 0 0 2px 0;"><strong>Shop:</strong> ${escapeHtml(selectedShopLabel)}</p>
        <p style="margin: 0 0 2px 0;"><strong>Period:</strong> ${escapeHtml(printablePeriod)}</p>
        <p style="margin: 0;"><strong>Generated:</strong> ${escapeHtml(generatedAtLabel)}</p>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Applied Filters</h3>
        <table>
          <tbody>${filterRowsHtml}</tbody>
        </table>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Report Summary</h3>
        <table>
          <tbody>${summaryRowsHtml}</tbody>
        </table>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Report Data (${filteredRows.length} rows)</h3>
        <table>
          <thead>
            <tr>${dataHeaderHtml || '<th>Data</th>'}</tr>
          </thead>
          <tbody>${dataRowsHtml}</tbody>
        </table>
      </section>
    `;

    openPrintHtmlDocument({
      title: `${selectedReportLabel} - ${selectedShopLabel}`,
      bodyHtml
    });
  };

  const printSingleEntry = useCallback((row: ReportRow, rowIndex: number) => {
    const rowCode = getReportRowLabel(row, rowIndex);

    const activeFilters = getPrintableFilters();

    const filterRowsHtml = activeFilters.length
      ? activeFilters
          .map(
            (filter) =>
              `<tr><th style="width: 35%;">${escapeHtml(filter.label)}</th><td>${escapeHtml(filter.value)}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="2">No filters applied</td></tr>';

    const isSalesEntry = reportKey === 'sales' || reportKey === 'customer-sales-history';

    let entrySectionHtml = '';

    if (isSalesEntry) {
      const customer = isRecord(row.customer) ? row.customer : null;
      const items = Array.isArray(row.items) ? row.items.filter(isRecord) : [];
      const summaryRows = [
        ['Invoice No', String(flattenValue(row.invoiceNo, 'invoiceNo'))],
        ['Sale Date', String(flattenValue(row.saleDate, 'saleDate'))],
        ['Status', String(flattenValue(row.status, 'status'))],
        ['Customer', customer ? String(flattenValue(customer, 'customer')) : String(flattenValue(row.customer, 'customer'))],
        ['Sub Total', String(flattenValue(row.subTotal, 'subTotal'))],
        ['Discount', String(flattenValue(row.discountTotal, 'discountTotal'))],
        ['Tax', String(flattenValue(row.taxTotal, 'taxTotal'))],
        ['Net Total', String(flattenValue(row.netTotal, 'netTotal'))],
        ['Paid', String(flattenValue(row.paidTotal, 'paidTotal'))],
        ['Due', String(flattenValue(row.dueTotal, 'dueTotal'))]
      ];

      if (row.notes && String(row.notes) !== '-') {
        summaryRows.push(['Notes', String(flattenValue(row.notes, 'notes'))]);
      }

      const customerRows = customer
        ? [
            ['Customer Name', String(flattenValue(customer.fullName ?? customer.name, 'fullName'))],
            ['Phone', String(flattenValue(customer.phone, 'phone'))],
            ['Email', String(flattenValue(customer.email, 'email'))],
            ['Address', String(flattenValue(customer.address, 'address'))]
          ].filter(([, value]) => value !== '-')
        : [];

      const summaryHtml = summaryRows
        .map(
          ([label, value]) => `<tr><th style="width: 35%;">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
        )
        .join('');

      const customerHtml = customerRows.length
        ? `
          <section>
            <h3 style="margin: 0 0 6px 0;">Customer</h3>
            <table>
              <tbody>
                ${customerRows
                  .map(
                    ([label, value]) => `<tr><th style="width: 35%;">${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </section>
        `
        : '';

      const itemsHtml = items.length
        ? `
          <section>
            <h3 style="margin: 0 0 6px 0;">Items</h3>
            <table>
              <thead>
                <tr>
                  <th style="width: 14%;">Code</th>
                  <th>Item</th>
                  <th style="width: 10%;">Qty</th>
                  <th style="width: 14%;">Unit Price</th>
                  <th style="width: 14%;">Discount</th>
                  <th style="width: 14%;">Line Total</th>
                  <th style="width: 12%;">Warranty</th>
                </tr>
              </thead>
              <tbody>
                ${items
                  .map((item) => {
                    const part = isRecord(item.part) ? item.part : null;
                    const description =
                      item.description && String(item.description) !== '-'
                        ? String(flattenValue(item.description, 'description'))
                        : part
                          ? String(flattenValue(part.name, 'name'))
                          : '-';
                    const warranty =
                      item.warrantyMonths && Number(item.warrantyMonths) > 0 ? `${Number(item.warrantyMonths)} Month` : '-';
                    return `
                      <tr>
                        <td>${escapeHtml(part ? String(flattenValue(part.code, 'code')) : '-')}</td>
                        <td>${escapeHtml(description)}</td>
                        <td>${escapeHtml(String(flattenValue(item.quantity, 'quantity')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.unitPrice, 'unitPrice')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.discount, 'discount')))}</td>
                        <td>${escapeHtml(String(flattenValue(item.lineTotal, 'lineTotal')))}</td>
                        <td>${escapeHtml(warranty)}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </section>
        `
        : '';

      entrySectionHtml = `
        <section>
          <h3 style="margin: 0 0 6px 0;">Invoice Summary</h3>
          <table>
            <tbody>${summaryHtml}</tbody>
          </table>
        </section>
        ${customerHtml}
        ${itemsHtml}
      `;
    } else {
      const printableEntries = getPrintableRecordEntries(row);
      const rowDetailsHtml = printableEntries.length
        ? printableEntries
            .map(
              (entry) =>
                `<tr><th style="width: 35%;">${escapeHtml(entry.label)}</th><td style="white-space: pre-wrap;">${escapeHtml(
                  entry.value
                )}</td></tr>`
            )
            .join('')
        : `<tr><th style="width: 35%;">Data</th><td>${escapeHtml(JSON.stringify(row))}</td></tr>`;

      entrySectionHtml = `
        <section>
          <h3 style="margin: 0 0 6px 0;">Entry Data</h3>
          <table>
            <tbody>${rowDetailsHtml}</tbody>
          </table>
        </section>
      `;
    }

    const bodyHtml = `
      <section>
        <h2 style="margin: 0 0 6px 0;">${escapeHtml(selectedReportLabel)} - Single Entry</h2>
        <p style="margin: 0 0 2px 0;"><strong>Entry:</strong> ${escapeHtml(rowCode)}</p>
        <p style="margin: 0 0 2px 0;"><strong>Shop:</strong> ${escapeHtml(selectedShopLabel)}</p>
        <p style="margin: 0;"><strong>Generated:</strong> ${escapeHtml(generatedAtLabel)}</p>
      </section>
      <section>
        <h3 style="margin: 0 0 6px 0;">Applied Filters</h3>
        <table>
          <tbody>${filterRowsHtml}</tbody>
        </table>
      </section>
      ${entrySectionHtml}
    `;

    openPrintHtmlDocument({
      title: `${selectedReportLabel} - ${rowCode}`,
      bodyHtml
    });
  }, [
    activeFilterKeys,
    filters.accountHeadId,
    filters.categoryId,
    filters.customerId,
    filters.department,
    filters.designation,
    filters.direction,
    filters.employeeId,
    filters.from,
    filters.fromShopId,
    filters.isActive,
    filters.lowStockOnly,
    filters.partId,
    filters.payrollMonth,
    filters.serviceTypeId,
    filters.source,
    filters.status,
    filters.supplierId,
    filters.to,
    filters.toShopId,
    filters.txnType,
    generatedAtLabel,
    reportKey,
    reportSearch,
    selectedReportLabel,
    selectedShopLabel,
    serviceTypes,
    customers,
    suppliers,
    categories,
    parts,
    employees,
    accountHeads
  ]);

  const classicFooterValues = useMemo(
    () => getClassicFooterValues(reportKey, filteredRows, meta, PAGED_REPORT_KEYS.has(reportKey), columnKeys),
    [columnKeys, filteredRows, meta, reportKey]
  );
  const classicPreviewRows = useMemo(() => filteredRows.slice(0, 18), [filteredRows]);
  const activeFilters = getPrintableFilters();
  const effectiveReportExportFormats = useMemo<ReportExportFormat[]>(
    () =>
      (activeCustomReportDelivery?.exportFormats?.length
        ? activeCustomReportDelivery.exportFormats
        : activeCustomReportDefinition?.exportFormats?.length
        ? activeCustomReportDefinition.exportFormats
        : ['csv', 'pdf', 'xlsx']) as ReportExportFormat[],
    [activeCustomReportDefinition?.exportFormats, activeCustomReportDelivery?.exportFormats]
  );
  const activeCustomReportArtifacts = useMemo(
    () => (activeCustomReportDelivery?.artifacts ?? []) as CustomReportDeliveryArtifact[],
    [activeCustomReportDelivery?.artifacts]
  );
  const activeCustomReportArtifactsByFormat = useMemo<Partial<Record<ReportExportFormat, CustomReportDeliveryArtifact>>>(
    () =>
      activeCustomReportArtifacts.reduce<Partial<Record<ReportExportFormat, CustomReportDeliveryArtifact>>>((acc, artifact) => {
        const exportFormat = parseCustomDeliveryArtifactFormat(artifact.format);
        if (exportFormat && !acc[exportFormat]) {
          acc[exportFormat] = artifact;
        }
        return acc;
      }, {}),
    [activeCustomReportArtifacts]
  );
  const activeCustomReportDispatches = useMemo(
    () => (activeCustomReportDelivery?.dispatches ?? []) as CustomReportDeliveryDispatch[],
    [activeCustomReportDelivery?.dispatches]
  );
  const activeCustomReportSnapshotMeta = useMemo(
    () => (isRecord(activeCustomReportDelivery?.snapshotMeta) ? activeCustomReportDelivery.snapshotMeta : null),
    [activeCustomReportDelivery?.snapshotMeta]
  );
  const downloadStoredCustomReportArtifact = useCallback(
    async (artifact: CustomReportDeliveryArtifact) => {
      if (!activeCustomReportDelivery) {
        message.warning('Open a scheduled report delivery first.');
        return;
      }
      try {
        const response = await api.get<Blob>(
          `/reports/custom-deliveries/${activeCustomReportDelivery.id}/artifacts/${artifact.id}/download`,
          { responseType: 'blob' }
        );
        downloadBlobFile(new Blob([response.data], { type: artifact.mimeType }), artifact.fileName);
        message.success(`${artifact.fileName} is ready.`);
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Failed to download stored report file'));
      }
    },
    [activeCustomReportDelivery]
  );
  const buildReportExportFilename = useCallback(
    (format: Exclude<ReportExportFormat, 'pdf'>) => {
      const reportSlug = slugifyReportName(selectedReportLabel) || 'report';
      const shopSlug = slugifyReportName(selectedShopLabel) || 'scope';
      return `${reportSlug}-${shopSlug}-${dayjs().format('YYYYMMDD-HHmm')}.${format}`;
    },
    [selectedReportLabel, selectedShopLabel]
  );
  const resolveExportSnapshot = useCallback(async () => {
    if (!rows.length && !summaryItems.length) {
      throw new Error('Run report first before exporting.');
    }

    if (!isPagedReport) {
      return {
        exportRows: filteredRows,
        exportMeta: meta
      };
    }

    const exportPageSize = 250;
    let page = 1;
    let totalPages = Math.max(1, Number(meta.totalPages ?? 1));
    let exportMeta = meta;
    const exportRows: ReportRow[] = [];

    while (page <= totalPages) {
      const snapshot = await fetchReportPayload(buildReportParams({ page, pageSize: exportPageSize }), reportKey);
      exportRows.push(...snapshot.rows);
      exportMeta = snapshot.meta;
      totalPages = Math.max(totalPages, Number(snapshot.meta.totalPages ?? totalPages));
      page += 1;
    }

    const materializedExportRows = materializeComputedColumns(exportRows, columnKeys);

    const normalizedSearch = reportSearch.trim().toLowerCase();
    if (!normalizedSearch) {
      return { exportRows: materializedExportRows, exportMeta };
    }

    return {
      exportRows: materializedExportRows.filter((row) => buildReportSearchText(row).includes(normalizedSearch)),
      exportMeta
    };
  }, [buildReportParams, columnKeys, fetchReportPayload, filteredRows, isPagedReport, meta, reportKey, reportSearch, rows.length, summaryItems.length]);
  const prepareReportExport = useCallback(async () => {
    const { exportRows, exportMeta } = await resolveExportSnapshot();
    if (!exportRows.length) {
      throw new Error('No rows are available for export with the current filters.');
    }

    const exportColumnKeys = columnKeys.length ? columnKeys : getVisibleColumnKeys(exportRows, reportKey);
    const footerValues = getClassicFooterValues(reportKey, exportRows, exportMeta, false, exportColumnKeys);
    const exportHeaders = exportColumnKeys.map((key) => getClassicColumnLabel(key));
    const exportBodyRows = exportRows.map((row) =>
      exportColumnKeys.map((key) => {
        const flattened = flattenValue(row[key], key);
        return typeof flattened === 'string' || typeof flattened === 'number' || typeof flattened === 'boolean'
          ? flattened
          : String(flattened ?? '');
      })
    );

    return {
      exportRows,
      exportMeta,
      exportColumnKeys,
      exportHeaders,
      exportBodyRows,
      footerValues
    };
  }, [columnKeys, isPagedReport, reportKey, resolveExportSnapshot]);
  const exportReportAsCsv = useCallback(async () => {
    try {
      const prepared = await prepareReportExport();
      const footerRow =
        Object.keys(prepared.footerValues).length > 0
          ? prepared.exportColumnKeys.map((key, index) => (index === 0 ? 'G Total' : prepared.footerValues[key] ?? ''))
          : null;
      const csvRows = [prepared.exportHeaders, ...prepared.exportBodyRows, ...(footerRow ? [footerRow] : [])];
      const csv = csvRows.map((row) => row.map((value) => escapeCsvCell(value)).join(',')).join('\n');
      downloadBlobFile(new Blob([csv], { type: 'text/csv;charset=utf-8' }), buildReportExportFilename('csv'));
      message.success('CSV export is ready.');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to export CSV'));
    }
  }, [buildReportExportFilename, prepareReportExport]);
  const exportReportAsXlsx = useCallback(async () => {
    try {
      const prepared = await prepareReportExport();
      const footerRow =
        Object.keys(prepared.footerValues).length > 0
          ? prepared.exportColumnKeys.map((key, index) => (index === 0 ? 'G Total' : prepared.footerValues[key] ?? ''))
          : null;
      const { utils, writeFile } = await import('xlsx');
      const workbook = utils.book_new();
      const sheet = utils.aoa_to_sheet([
        prepared.exportHeaders,
        ...prepared.exportBodyRows,
        ...(footerRow ? [footerRow] : [])
      ]);
      utils.book_append_sheet(workbook, sheet, 'Report');
      writeFile(workbook, buildReportExportFilename('xlsx'));
      message.success('XLSX export is ready.');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to export XLSX'));
    }
  }, [buildReportExportFilename, prepareReportExport]);
  const exportReportAsPdf = useCallback(async () => {
    try {
      const prepared = await prepareReportExport();
      const footerRowHtml =
        Object.keys(prepared.footerValues).length > 0
          ? `
            <tfoot>
              <tr>
                ${prepared.exportColumnKeys
                  .map(
                    (key, index) => `
                      <td class="${isNumericColumnKey(key) ? 'num' : ''}">
                        ${escapeHtml(index === 0 ? 'G Total' : prepared.footerValues[key] ?? '')}
                      </td>
                    `
                  )
                  .join('')}
              </tr>
            </tfoot>
          `
          : '';
      const bodyHtml = `
        <section class="report-export-print">
          <header class="report-export-print__header">
            <div>
              <div class="report-export-print__eyebrow">Custom / Built-In Report Export</div>
              <h1>${escapeHtml(selectedReportLabel)}</h1>
              <p>${escapeHtml(selectedShopLabel)}</p>
            </div>
            <div class="report-export-print__meta">
              <span>Generated ${escapeHtml(dayjs().format('DD MMM YYYY, hh:mm A'))}</span>
              ${
                activeCustomReportDefinition
                  ? `<span>Base: ${escapeHtml(getCustomReportBaseLabel(activeCustomReportDefinition.baseReportKey))}</span>`
                  : ''
              }
              <span>Rows ${escapeHtml(String(prepared.exportRows.length))}</span>
            </div>
          </header>
          ${
            activeFilters.length
              ? `
                <section class="report-export-print__filters">
                  ${activeFilters
                    .map(
                      (filter) => `
                        <span><strong>${escapeHtml(filter.label)}:</strong> ${escapeHtml(filter.value)}</span>
                      `
                    )
                    .join('')}
                </section>
              `
              : ''
          }
          <table class="report-export-print__table">
            <thead>
              <tr>
                ${prepared.exportHeaders
                  .map(
                    (label, index) => `
                      <th class="${isNumericColumnKey(prepared.exportColumnKeys[index] ?? '') ? 'num' : ''}">${escapeHtml(label)}</th>
                    `
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${prepared.exportBodyRows
                .map(
                  (row) => `
                    <tr>
                      ${row
                        .map(
                          (value, index) => `
                            <td class="${isNumericColumnKey(prepared.exportColumnKeys[index] ?? '') ? 'num' : ''}">${escapeHtml(
                              String(value ?? '')
                            )}</td>
                          `
                        )
                        .join('')}
                    </tr>
                  `
                )
                .join('')}
            </tbody>
            ${footerRowHtml}
          </table>
        </section>
      `;

      openPrintHtmlDocument({
        title: `${selectedReportLabel} - ${selectedShopLabel}`,
        bodyHtml,
        autoPrint: false,
        extraStyles: `
          body { font-family: Arial, Helvetica, sans-serif; padding: 12px; color: #102a43; }
          .report-export-print { display: grid; gap: 14px; }
          .report-export-print__header {
            display: flex;
            justify-content: space-between;
            gap: 18px;
            padding: 16px 18px;
            border-radius: 18px;
            background: linear-gradient(135deg, #f7fffc 0%, #eef8ff 100%);
            border: 1px solid #d8efe9;
          }
          .report-export-print__eyebrow {
            color: #5b7380;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.12em;
            text-transform: uppercase;
          }
          .report-export-print__header h1 {
            margin: 6px 0 4px;
            font-size: 22px;
            line-height: 1.15;
          }
          .report-export-print__header p {
            margin: 0;
            color: #5f6f7a;
          }
          .report-export-print__meta {
            display: grid;
            gap: 6px;
            justify-items: end;
            color: #5f6f7a;
            font-size: 12px;
          }
          .report-export-print__filters {
            display: flex;
            flex-wrap: wrap;
            gap: 8px 12px;
            padding: 10px 12px;
            border-radius: 14px;
            background: #f8fbfc;
            border: 1px solid #d9ebe6;
            font-size: 12px;
          }
          .report-export-print__table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
          }
          .report-export-print__table th,
          .report-export-print__table td {
            border: 1px solid #d9e4e8;
            padding: 8px 9px;
            font-size: 11px;
            vertical-align: top;
            white-space: normal;
            word-break: break-word;
          }
          .report-export-print__table th {
            background: #f3f7fb;
            font-weight: 700;
            text-align: left;
          }
          .report-export-print__table .num {
            text-align: right;
          }
          .report-export-print__table tfoot td {
            font-weight: 700;
            background: #f8fbfc;
          }
          @page { size: A4 landscape; margin: 10mm; }
        `
      });
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to open PDF export'));
    }
  }, [activeCustomReportDefinition, activeFilters, prepareReportExport, selectedReportLabel, selectedShopLabel]);
  const aiContextRows = useMemo(() => {
    return filteredRows.slice(0, 40).map((row) => {
      const flattened: Record<string, string | number | boolean | null> = {};
      for (const key of columnKeys) {
        const value = flattenValue(row[key], key);
        flattened[getClassicColumnLabel(key)] =
          typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
            ? value
            : String(value);
      }
      return flattened;
    });
  }, [columnKeys, filteredRows]);
  const aiSelectedRow = useMemo(() => {
    if (!selectedReportRow) return undefined;
    const flattened: Record<string, string | number | boolean | null> = {};
    for (const key of columnKeys) {
      const value = flattenValue(selectedReportRow[key], key);
      flattened[getClassicColumnLabel(key)] =
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? value
          : String(value);
    }
    return flattened;
  }, [columnKeys, selectedReportRow]);
  const selectedReportRowLabel = selectedReportRow ? getReportRowLabel(selectedReportRow, selectedReportRowIndex) : null;
  const operationsScopeLabels = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? []
        : operationsShopIds
            .map((shopId) => shops.find((shop) => shop.id === shopId))
            .filter((shop): shop is NonNullable<typeof shop> => Boolean(shop))
            .map((shop) => `${shop.code} - ${shop.name}`),
    [operationsShopIds, reportsAiWorkspaceVisible, shops]
  );
  const lastReportAiReply = useMemo(
    () => (reportsAiWorkspaceVisible ? [...aiMessages].reverse().find((entry) => entry.role === 'assistant')?.content ?? '' : ''),
    [aiMessages, reportsAiWorkspaceVisible]
  );
  const lastOperationsAiReply = useMemo(
    () => (reportsAiWorkspaceVisible ? [...operationsMessages].reverse().find((entry) => entry.role === 'assistant')?.content ?? '' : ''),
    [operationsMessages, reportsAiWorkspaceVisible]
  );
  const selectedReportAiTemplate = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? DEFAULT_REPORTS_AI_ROLE_TEMPLATE
        : reportsAiConfig.roleTemplates.find((entry) => entry.key === reportAiTemplateKey) ??
          reportsAiConfig.roleTemplates[0] ??
          DEFAULT_REPORTS_AI_ROLE_TEMPLATE,
    [reportAiTemplateKey, reportsAiConfig.roleTemplates, reportsAiWorkspaceVisible]
  );
  const selectedOperationsAiTemplate = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? DEFAULT_REPORTS_AI_ROLE_TEMPLATE
        : reportsAiConfig.roleTemplates.find((entry) => entry.key === operationsAiTemplateKey) ??
          reportsAiConfig.roleTemplates[0] ??
          DEFAULT_REPORTS_AI_ROLE_TEMPLATE,
    [operationsAiTemplateKey, reportsAiConfig.roleTemplates, reportsAiWorkspaceVisible]
  );
  const selectedAiModel = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? null
        : aiModels.find((entry) => entry.id === aiModelId) ?? aiModels.find((entry) => entry.isDefault) ?? aiModels[0] ?? null,
    [aiModelId, aiModels, reportsAiWorkspaceVisible]
  );
  const operationsPrimaryShop = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? null
        : operationsShopIds.length === 1
          ? shops.find((shop) => shop.id === operationsShopIds[0]) ?? null
          : null,
    [operationsShopIds, reportsAiWorkspaceVisible, shops]
  );
  const reportAiBranding = useMemo(() => {
    if (!reportsAiWorkspaceVisible) {
      return {
        eyebrow: 'Report Assistant',
        badge: 'ERP',
        brandTitle: 'BUSINESS ERP ANALYTICS',
        brandSubtitle: selectedShopLabel,
        logoDataUrl: null
      };
    }
    const brandTitle = selectedShop?.receiptHeaderTitle?.trim() || selectedShop?.name || 'BUSINESS ERP';
    const brandSubtitle =
      selectedShop?.receiptHeaderSubtitle?.trim() || (selectedShop ? `${selectedShop.code} - ${selectedShop.name}` : selectedShopLabel);
    return {
      eyebrow: selectedReportLabel,
      badge: selectedShop?.code || 'ERP',
      brandTitle: selectedShop ? brandTitle : 'BUSINESS ERP ANALYTICS',
      brandSubtitle: selectedShop ? brandSubtitle : selectedShopLabel,
      logoDataUrl: selectedShop?.printLogoDataUrl?.trim() || null
    };
  }, [reportsAiWorkspaceVisible, selectedReportLabel, selectedShop, selectedShopLabel]);
  const operationsAiBranding = useMemo(() => {
    if (!reportsAiWorkspaceVisible) {
      return {
        eyebrow: 'Operations Assistant',
        badge: '0 SHOPS',
        brandTitle: 'MULTI SHOP OPERATIONS',
        brandSubtitle: 'No shops selected',
        logoDataUrl: null
      };
    }
    if (operationsPrimaryShop) {
      return {
        eyebrow: 'Operations Assistant',
        badge: operationsPrimaryShop.code,
        brandTitle: operationsPrimaryShop.receiptHeaderTitle?.trim() || operationsPrimaryShop.name,
        brandSubtitle:
          operationsPrimaryShop.receiptHeaderSubtitle?.trim() ||
          `${operationsPrimaryShop.code} - ${operationsPrimaryShop.name}`,
        logoDataUrl: operationsPrimaryShop.printLogoDataUrl?.trim() || null
      };
    }
    return {
      eyebrow: 'Operations Assistant',
      badge: `${operationsShopIds.length || 0} SHOPS`,
      brandTitle: 'MULTI SHOP OPERATIONS',
      brandSubtitle: operationsScopeLabels.join(' • ') || 'No shops selected',
      logoDataUrl: null
    };
  }, [operationsPrimaryShop, operationsScopeLabels, operationsShopIds.length, reportsAiWorkspaceVisible]);
  const reportAiPrintCards = useMemo(() => {
    if (!reportsAiWorkspaceVisible) {
      return [];
    }
    const cards: AiPrintableCard[] = [
      {
        label: 'Assistant',
        value: selectedAiModel ? `${selectedAiModel.name} · ${selectedAiModel.provider}` : 'Configured AI model'
      },
      { label: 'Template', value: selectedReportAiTemplate.label },
      { label: 'Current Report', value: selectedReportLabel },
      { label: 'Scope', value: selectedShopLabel },
      { label: 'Visible Rows', value: String(filteredRows.length) }
    ];
    if (primaryTotal) {
      cards.push({ label: primaryTotal.label, value: primaryTotal.value });
    } else {
      cards.push({ label: 'Generated', value: generatedAtLabel });
    }
    return cards;
  }, [filteredRows.length, generatedAtLabel, primaryTotal, reportsAiWorkspaceVisible, selectedAiModel, selectedReportAiTemplate.label, selectedReportLabel, selectedShopLabel]);
  const reportAiPrintHighlights = useMemo(
    () => (reportsAiWorkspaceVisible ? summaryItems.slice(0, 6).map((item) => ({ label: item.label, value: String(item.value) })) : []),
    [reportsAiWorkspaceVisible, summaryItems]
  );
  const reportAiPrintContextItems = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? []
        : ([
            { label: 'Report Generated', value: generatedAtLabel },
            periodLabel ? { label: 'Period', value: periodLabel } : null,
            selectedReportRowLabel ? { label: 'Selected Entry', value: selectedReportRowLabel } : null,
            { label: 'Questions Asked', value: String(aiMessages.filter((entry) => entry.role === 'user').length) }
          ].filter(Boolean) as AiPrintableCard[]),
    [aiMessages, generatedAtLabel, periodLabel, reportsAiWorkspaceVisible, selectedReportRowLabel]
  );
  const operationsAiPrintCards = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? []
        : [
            {
              label: 'Assistant',
              value: selectedAiModel ? `${selectedAiModel.name} · ${selectedAiModel.provider}` : 'Configured AI model'
            },
            { label: 'Template', value: selectedOperationsAiTemplate.label },
            { label: 'Shops in Scope', value: String(operationsShopIds.length) },
            { label: 'From', value: operationsFrom ? operationsFrom.format('DD MMM YYYY') : 'All Dates' },
            { label: 'To', value: operationsTo ? operationsTo.format('DD MMM YYYY') : 'Today' },
            { label: 'Questions Asked', value: String(operationsMessages.filter((entry) => entry.role === 'user').length) }
          ],
    [operationsFrom, operationsMessages, operationsShopIds.length, operationsTo, reportsAiWorkspaceVisible, selectedAiModel, selectedOperationsAiTemplate.label]
  );
  const operationsAiPrintContextItems = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? []
        : ([
            {
              label: 'Scope Detail',
              value: operationsScopeLabels.join(', ') || 'No shops selected'
            },
            {
              label: 'Assistant Replies',
              value: String(operationsMessages.filter((entry) => entry.role === 'assistant').length)
            }
          ] satisfies AiPrintableCard[]),
    [operationsMessages, operationsScopeLabels, reportsAiWorkspaceVisible]
  );
  const operationsAiPrintFilters = useMemo(
    () =>
      !reportsAiWorkspaceVisible
        ? []
        : ([
            ...operationsScopeLabels.map((label, index) => ({ label: `Shop ${index + 1}`, value: label })),
            operationsFrom ? { label: 'From', value: operationsFrom.format('DD MMM YYYY') } : null,
            operationsTo ? { label: 'To', value: operationsTo.format('DD MMM YYYY') } : null
          ].filter(Boolean) as Array<{ label: string; value: string }>),
    [operationsFrom, operationsScopeLabels, operationsTo, reportsAiWorkspaceVisible]
  );

  const printAiConversation = useCallback(
    ({
      title,
      subtitle,
      messagesToPrint,
      autoPrint = true,
      cards = [],
      highlightMetrics = [],
      contextItems = [],
      filterItems = [],
      branding
    }: {
      title: string;
      subtitle: string;
      messagesToPrint: AiChatMessage[];
      autoPrint?: boolean;
      cards?: AiPrintableCard[];
      highlightMetrics?: AiPrintableCard[];
      contextItems?: AiPrintableCard[];
      filterItems?: Array<{ label: string; value: string }>;
      branding?: { eyebrow: string; badge: string; brandTitle: string; brandSubtitle: string; logoDataUrl?: string | null };
    }) => {
      const latestAssistantMessage = [...messagesToPrint].reverse().find((entry) => entry.role === 'assistant');
      const latestUserMessage = [...messagesToPrint].reverse().find((entry) => entry.role === 'user');
      if (!latestAssistantMessage) {
        message.warning('Ask the AI assistant for a reply first.');
        return;
      }

      const printableSections = parseAiPrintableSections(latestAssistantMessage.content).filter((section) =>
        shouldPrintAiSection(section, canUseAiDetailedPrint)
      );
      const trailMessages = messagesToPrint.slice(0, Math.max(0, messagesToPrint.length - 2)).slice(-4);
      const cardsHtml = cards.length
        ? `<section class="ai-print-card-grid">
            ${cards
              .map(
                (card) => `
                  <article class="ai-print-metric-card">
                    <span>${escapeHtml(card.label)}</span>
                    <strong>${formatAiInlineHtml(card.value)}</strong>
                  </article>
                `
              )
              .join('')}
          </section>`
        : '';
      const metricsHtml = highlightMetrics.length
        ? `
          <section class="ai-print-panel">
            <div class="ai-print-section-title">Data Highlights</div>
            <div class="ai-print-card-grid ai-print-card-grid-compact">
              ${highlightMetrics
                .map(
                  (item) => `
                    <article class="ai-print-metric-card ai-print-metric-card-compact">
                      <span>${escapeHtml(item.label)}</span>
                      <strong>${formatAiInlineHtml(item.value)}</strong>
                    </article>
                  `
                )
                .join('')}
            </div>
          </section>
        `
        : '';
      const filtersHtml = filterItems.length
        ? `
          <section class="ai-print-panel">
            <div class="ai-print-section-title">Filters & Scope</div>
            <div class="ai-print-chip-row">
              ${filterItems
                .map(
                  (item) => `
                    <span class="ai-print-chip">
                      <strong>${escapeHtml(item.label)}:</strong> ${formatAiInlineHtml(item.value)}
                    </span>
                  `
                )
                .join('')}
            </div>
          </section>
        `
        : '';
      const contextHtml = contextItems.length && canUseAiDetailedPrint
        ? `
          <section class="ai-print-panel">
            <div class="ai-print-section-title">Report Context</div>
            <div class="ai-print-context-grid">
              ${contextItems
                .map(
                  (item) => `
                    <div class="ai-print-context-row">
                      <span>${escapeHtml(item.label)}</span>
                      <strong>${formatAiInlineHtml(item.value)}</strong>
                    </div>
                  `
                )
                .join('')}
            </div>
          </section>
        `
        : '';
      const sectionsHtml = printableSections.length
        ? printableSections
            .map(
              (section) => `
                <section class="ai-print-panel ai-print-analysis-panel">
                  <div class="ai-print-section-title">${escapeHtml(section.title)}</div>
                  <div class="ai-print-analysis-body">
                    ${section.blocks
                      .map((block) =>
                        block.kind === 'paragraph'
                          ? `<p>${formatAiInlineHtml(block.text)}</p>`
                          : `
                            <ul>
                              ${block.items.map((item) => `<li>${formatAiInlineHtml(item)}</li>`).join('')}
                            </ul>
                          `
                      )
                      .join('')}
                  </div>
                </section>
              `
            )
            .join('')
        : `
          <section class="ai-print-panel ai-print-analysis-panel">
            <div class="ai-print-section-title">AI Analysis</div>
            <div class="ai-print-analysis-body">
              <p>No assistant content was available to print.</p>
            </div>
          </section>
        `;
      const trailHtml = trailMessages.length && canUseAiDetailedPrint
        ? `
          <section class="ai-print-panel">
            <div class="ai-print-section-title">Recent Discussion Trail</div>
            <div class="ai-print-trail">
              ${trailMessages
                .map(
                  (entry) => `
                    <div class="ai-print-trail-item">
                      <span>${entry.role === 'user' ? 'Prompt' : 'Assistant'}</span>
                      <p>${formatAiInlineHtml(entry.content)}</p>
                    </div>
                  `
                )
                .join('')}
            </div>
          </section>
        `
        : '';
      const heroBranding = branding ?? {
        eyebrow: 'Business ERP · AI Printable Report',
        badge: 'ERP',
        brandTitle: title,
        brandSubtitle: subtitle,
        logoDataUrl: null
      };
      const bodyHtml = `
        <section class="ai-print-hero">
          <div class="ai-print-hero-topline">
            <div class="ai-print-eyebrow">${escapeHtml(heroBranding.eyebrow)}</div>
            <div class="ai-print-badge">${escapeHtml(heroBranding.badge)}</div>
          </div>
          ${
            heroBranding.logoDataUrl
              ? `<div class="ai-print-hero-logo-wrap"><img class="ai-print-hero-logo" src="${heroBranding.logoDataUrl}" alt="Shop logo" /></div>`
              : ''
          }
          <h2>${escapeHtml(heroBranding.brandTitle)}</h2>
          <p>${escapeHtml(heroBranding.brandSubtitle)}</p>
          <div class="ai-print-hero-subtitle">${escapeHtml(title)} · ${escapeHtml(subtitle)}</div>
        </section>
        ${cardsHtml}
        <section class="ai-print-panel ai-print-prompt-panel">
          <div class="ai-print-section-title">Prompt Asked</div>
          <div class="ai-print-prompt-copy">${formatAiInlineHtml(latestUserMessage?.content || 'No prompt recorded.')}</div>
        </section>
        ${metricsHtml}
        ${filtersHtml}
        ${contextHtml}
        ${sectionsHtml}
        ${trailHtml}
        <section class="ai-print-footer-note">
          Printed on ${escapeHtml(dayjs().format('DD MMM YYYY, hh:mm A'))}
        </section>
      `;

      openPrintHtmlDocument({
        title,
        bodyHtml,
        autoPrint,
        extraStyles: `
          body { font-size: 13px; background: #f6fbfa; }
          .print-page { gap: 12px; }
          .ai-print-hero {
            padding: 18px 20px;
            border-radius: 20px;
            color: #fff;
            background:
              radial-gradient(circle at top right, rgba(255, 255, 255, 0.18), transparent 28%),
              linear-gradient(135deg, #0d6f62 0%, #138d78 58%, #1f3d7a 100%);
            box-shadow: 0 18px 38px rgba(12, 74, 68, 0.14);
          }
          .ai-print-eyebrow {
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.14em;
            text-transform: uppercase;
            color: rgba(255, 255, 255, 0.72);
          }
          .ai-print-hero-topline {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 8px;
          }
          .ai-print-badge {
            padding: 6px 10px;
            border-radius: 999px;
            background: rgba(255, 255, 255, 0.14);
            border: 1px solid rgba(255, 255, 255, 0.22);
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.08em;
            color: #ffffff;
          }
          .ai-print-hero-logo-wrap {
            margin-bottom: 10px;
          }
          .ai-print-hero-logo {
            max-height: 58px;
            max-width: 210px;
            object-fit: contain;
            display: block;
          }
          .ai-print-hero h2 {
            margin: 0;
            font-size: 26px;
            line-height: 1.08;
            color: #fff;
          }
          .ai-print-hero p {
            margin: 8px 0 0;
            font-size: 13px;
            color: rgba(255, 255, 255, 0.9);
          }
          .ai-print-hero-subtitle {
            margin-top: 10px;
            font-size: 11px;
            letter-spacing: 0.06em;
            text-transform: uppercase;
            color: rgba(255, 255, 255, 0.68);
          }
          .ai-print-card-grid {
            display: grid;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            gap: 10px;
          }
          .ai-print-card-grid-compact {
            grid-template-columns: repeat(3, minmax(0, 1fr));
          }
          .ai-print-metric-card {
            padding: 12px 14px;
            border: 1px solid #d8e6e2;
            border-radius: 16px;
            background: #ffffff;
            box-shadow: 0 10px 24px rgba(15, 60, 54, 0.06);
          }
          .ai-print-metric-card-compact {
            border-radius: 14px;
            box-shadow: none;
          }
          .ai-print-metric-card span {
            display: block;
            color: #5d6b66;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
          }
          .ai-print-metric-card strong {
            display: block;
            margin-top: 6px;
            color: #102a43;
            font-size: 18px;
            line-height: 1.2;
          }
          .ai-print-panel {
            padding: 14px 16px;
            border: 1px solid #dfe8e5;
            border-radius: 16px;
            background: #fff;
            box-shadow: 0 10px 24px rgba(15, 60, 54, 0.05);
          }
          .ai-print-section-title {
            margin-bottom: 10px;
            color: #0d675b;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.12em;
            text-transform: uppercase;
          }
          .ai-print-prompt-copy {
            padding: 12px 14px;
            border-left: 4px solid #159b84;
            border-radius: 12px;
            background: #f5fbfa;
            line-height: 1.65;
            white-space: pre-wrap;
          }
          .ai-print-chip-row {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
          }
          .ai-print-chip {
            display: inline-flex;
            gap: 4px;
            align-items: center;
            padding: 7px 10px;
            border-radius: 999px;
            background: #f3f7fb;
            border: 1px solid #dbe4f0;
            font-size: 11px;
            line-height: 1.4;
          }
          .ai-print-context-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 8px 14px;
          }
          .ai-print-context-row {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            padding: 8px 0;
            border-bottom: 1px solid #edf2f1;
          }
          .ai-print-context-row span {
            color: #5d6b66;
            font-size: 11px;
            text-transform: uppercase;
            letter-spacing: 0.06em;
          }
          .ai-print-context-row strong {
            color: #102a43;
            font-size: 12px;
            text-align: right;
          }
          .ai-print-analysis-panel {
            page-break-inside: avoid;
          }
          .ai-print-analysis-body p {
            margin: 0 0 10px;
            line-height: 1.7;
          }
          .ai-print-analysis-body p:last-child {
            margin-bottom: 0;
          }
          .ai-print-analysis-body ul {
            margin: 0;
            padding-left: 18px;
          }
          .ai-print-analysis-body li {
            margin: 0 0 7px;
            line-height: 1.6;
          }
          .ai-print-analysis-body li:last-child {
            margin-bottom: 0;
          }
          .ai-print-trail {
            display: flex;
            flex-direction: column;
            gap: 10px;
          }
          .ai-print-trail-item {
            padding: 10px 12px;
            border-radius: 12px;
            border: 1px solid #e3eaf2;
            background: #fbfcfe;
          }
          .ai-print-trail-item span {
            display: block;
            margin-bottom: 4px;
            color: #5d6b66;
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.08em;
            text-transform: uppercase;
          }
          .ai-print-trail-item p {
            margin: 0;
            line-height: 1.55;
          }
          .ai-print-footer-note {
            text-align: right;
            color: #6b7c86;
            font-size: 11px;
          }
          code {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 11px;
            padding: 1px 4px;
            border-radius: 6px;
            background: #f3f4f6;
          }
          @page { size: A4; margin: 10mm; }
        `
      });
    },
    [canUseAiDetailedPrint, openPrintHtmlDocument]
  );

  const ensureAssistantSession = useCallback(async (kind: ReportsAssistantKind) => {
    const existingSessionId =
      kind === 'report'
        ? reportAiSessionId ?? selectedAssistantDaySummary?.reportSessionId ?? null
        : operationsAiSessionId ?? selectedAssistantDaySummary?.operationsSessionId ?? null;

    if (existingSessionId) {
      return existingSessionId;
    }

    const scope = kind === 'report' ? buildReportAssistantScope() : buildOperationsAssistantScope();
    if (!scope.shopIds.length) {
      message.warning(
        kind === 'report'
          ? 'Select at least one shop scope before starting the report assistant.'
          : 'Select at least one shop before starting the operations assistant.'
      );
      return null;
    }

    const response = await api.post<ReportsAssistantSessionDetail>('/ai/report-sessions', {
      name: formatReportsAssistantDayLabel(assistantDayKey),
      assistant: kind,
      modelConfigId: aiModelId,
      scope
    });

    if (kind === 'report') {
      setReportAiSessionId(response.data.id);
      setAiMessages(response.data.messages);
    } else {
      setOperationsAiSessionId(response.data.id);
      setOperationsMessages(response.data.messages);
    }

    await refreshAssistantSessions();
    return response.data.id;
  }, [
    aiModelId,
    assistantDayKey,
    buildOperationsAssistantScope,
    buildReportAssistantScope,
    operationsAiSessionId,
    reportAiSessionId,
    refreshAssistantSessions,
    selectedAssistantDaySummary
  ]);

  const toggleAssistantDayPinned = useCallback(async (summary: ReportsAssistantDaySummary) => {
    const sessionIds = [summary.reportSessionId, summary.operationsSessionId].filter(Boolean) as string[];
    if (!sessionIds.length) {
      return;
    }
    try {
      await Promise.all(
        sessionIds.map((sessionId) =>
          api.patch(`/ai/report-sessions/${encodeURIComponent(sessionId)}`, {
            isPinned: !summary.isPinned
          })
        )
      );
      await refreshAssistantSessions();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Unable to update pinned state'));
    }
  }, [refreshAssistantSessions]);

  const archiveAssistantDay = useCallback(async (summary: ReportsAssistantDaySummary) => {
    const sessionIds = [summary.reportSessionId, summary.operationsSessionId].filter(Boolean) as string[];
    if (!sessionIds.length) {
      return;
    }
    try {
      await Promise.all(sessionIds.map((sessionId) => api.post(`/ai/report-sessions/${encodeURIComponent(sessionId)}/archive`)));
      if (summary.dayKey === assistantDayKey) {
        setReportAiSessionId(null);
        setOperationsAiSessionId(null);
        setAiMessages([]);
        setOperationsMessages([]);
        setAiPrompt('');
        setOperationsPrompt('');
        setAssistantDayKey(buildReportsAssistantDayKey());
      }
      await refreshAssistantSessions('active');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Unable to archive this day chat'));
    }
  }, [assistantDayKey, refreshAssistantSessions]);

  const restoreAssistantDay = useCallback(async (summary: ReportsAssistantDaySummary) => {
    const sessionIds = [summary.reportSessionId, summary.operationsSessionId].filter(Boolean) as string[];
    if (!sessionIds.length) {
      return;
    }
    try {
      await Promise.all(sessionIds.map((sessionId) => api.post(`/ai/report-sessions/${encodeURIComponent(sessionId)}/restore`)));
      setAssistantListMode('active');
      setAssistantDayKey(summary.dayKey);
      await refreshAssistantSessions('active');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Unable to restore this day chat'));
    }
  }, [refreshAssistantSessions]);

  const deleteAssistantDay = useCallback(async (summary: ReportsAssistantDaySummary) => {
    const sessionIds = [summary.reportSessionId, summary.operationsSessionId].filter(Boolean) as string[];
    if (!sessionIds.length || !window.confirm(`Delete the saved ${summary.title} chat history? This cannot be undone.`)) {
      return;
    }
    try {
      await Promise.all(sessionIds.map((sessionId) => api.delete(`/ai/report-sessions/${encodeURIComponent(sessionId)}`)));
      if (summary.dayKey === assistantDayKey) {
        setReportAiSessionId(null);
        setOperationsAiSessionId(null);
        setAiMessages([]);
        setOperationsMessages([]);
        setAiPrompt('');
        setOperationsPrompt('');
      }
      await refreshAssistantSessions(assistantListMode);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Unable to delete this day chat'));
    }
  }, [assistantDayKey, assistantListMode, refreshAssistantSessions]);

  const clearAssistantSession = useCallback(async (kind: ReportsAssistantKind) => {
    const sessionId = kind === 'report' ? reportAiSessionId : operationsAiSessionId;
    if (!sessionId) {
      if (kind === 'report') {
        setAiMessages([]);
        setAiPrompt('');
      } else {
        setOperationsMessages([]);
        setOperationsPrompt('');
      }
      return;
    }
    if (!window.confirm(`Clear the saved ${kind === 'report' ? 'report' : 'operations'} assistant chat for this day?`)) {
      return;
    }
    try {
      await api.delete(`/ai/report-sessions/${encodeURIComponent(sessionId)}`);
      if (kind === 'report') {
        setReportAiSessionId(null);
        setAiMessages([]);
        setAiPrompt('');
      } else {
        setOperationsAiSessionId(null);
        setOperationsMessages([]);
        setOperationsPrompt('');
      }
      await refreshAssistantSessions(assistantListMode);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Unable to clear this assistant chat'));
    }
  }, [assistantListMode, operationsAiSessionId, refreshAssistantSessions, reportAiSessionId]);

  const askReportAi = useCallback(async (promptOverride?: string) => {
    const prompt = (promptOverride ?? aiPrompt).trim();
    if (!prompt) {
      message.warning('Write a question for the assistant first.');
      return;
    }
    if (!aiModels.length) {
      message.warning('Configure an AI model in Settings first.');
      return;
    }
    if (assistantListMode === 'archived') {
      message.warning('Restore this day chat before sending new questions.');
      return;
    }
    const sessionId = await ensureAssistantSession('report');
    if (!sessionId) {
      return;
    }

    const nextMessages: AiChatMessage[] = [...aiMessages, { role: 'user', content: prompt, createdAt: new Date().toISOString() }];
    setAiMessages(nextMessages);
    if (!promptOverride) {
      setAiPrompt('');
    }
    setAiLoading(true);
    try {
      const response = await api.post<{ reply: string; session: ReportsAssistantSessionDetail }>(
        `/ai/report-sessions/${encodeURIComponent(sessionId)}/messages`,
        {
        modelConfigId: aiModelId,
        prompt,
        promptSuffix: `Role Template: ${selectedReportAiTemplate.label}\n${selectedReportAiTemplate.reportInstruction}`,
        scope: buildReportAssistantScope(),
        context: {
          reportKey,
          reportLabel: selectedReportLabel,
          shopLabel: selectedShopLabel,
          generatedAt: generatedAtLabel,
          filters: activeFilters,
          meta: Object.fromEntries(
            Object.entries(meta).flatMap(([key, value]) =>
              value === null || ['string', 'number', 'boolean'].includes(typeof value)
                ? [[key, value as string | number | boolean | null]]
                : []
            )
          ),
          rowCount: filteredRows.length,
          rows: aiContextRows,
          selectedRow: aiSelectedRow
        }
      });
      setReportAiSessionId(response.data.session.id);
      setAiMessages(response.data.session.messages);
      await refreshAssistantSessions();
    } catch (error) {
      setAiMessages((current) => current.slice(0, Math.max(0, current.length - 1)));
      message.error(getApiErrorMessage(error, 'Assistant request failed'));
    } finally {
      setAiLoading(false);
    }
  }, [
    activeFilters,
    aiContextRows,
    aiMessages,
    aiModelId,
    aiModels.length,
    aiPrompt,
    aiSelectedRow,
    assistantListMode,
    buildReportAssistantScope,
    ensureAssistantSession,
    filteredRows.length,
    generatedAtLabel,
    meta,
    reportKey,
    refreshAssistantSessions,
    selectedReportAiTemplate,
    selectedReportLabel,
    selectedShopLabel
  ]);

  const askOperationsAi = useCallback(async (promptOverride?: string) => {
    const prompt = (promptOverride ?? operationsPrompt).trim();
    if (!prompt) {
      message.warning('Write a question for the operations assistant first.');
      return;
    }
    if (!aiModels.length) {
      message.warning('Configure an AI model in Settings first.');
      return;
    }
    if (assistantListMode === 'archived') {
      message.warning('Restore this day chat before sending new questions.');
      return;
    }
    if (!(operationsShopIds.length || normalizedReportScopeShopIds.length)) {
      message.warning('Select at least one shop for operations scope.');
      return;
    }
    const sessionId = await ensureAssistantSession('operations');
    if (!sessionId) {
      return;
    }

    const nextMessages: AiChatMessage[] = [...operationsMessages, { role: 'user', content: prompt, createdAt: new Date().toISOString() }];
    setOperationsMessages(nextMessages);
    if (!promptOverride) {
      setOperationsPrompt('');
    }
    setOperationsLoading(true);
    try {
      const response = await api.post<{ reply: string; session: ReportsAssistantSessionDetail }>(
        `/ai/report-sessions/${encodeURIComponent(sessionId)}/messages`,
        {
        modelConfigId: aiModelId,
        prompt,
        promptSuffix: `Role Template: ${selectedOperationsAiTemplate.label}\n${selectedOperationsAiTemplate.operationsInstruction}`,
        scope: {
          shopIds: operationsShopIds.length ? operationsShopIds : normalizedReportScopeShopIds,
          from: operationsFrom?.startOf('day').toISOString(),
          to: operationsTo?.endOf('day').toISOString()
        }
      });
      setOperationsAiSessionId(response.data.session.id);
      setOperationsMessages(response.data.session.messages);
      await refreshAssistantSessions();
    } catch (error) {
      setOperationsMessages((current) => current.slice(0, Math.max(0, current.length - 1)));
      message.error(getApiErrorMessage(error, 'Operations assistant request failed'));
    } finally {
      setOperationsLoading(false);
    }
  }, [
    aiModelId,
    aiModels.length,
    assistantListMode,
    ensureAssistantSession,
    normalizedReportScopeShopIds,
    operationsFrom,
    operationsMessages,
    operationsPrompt,
    operationsShopIds,
    operationsTo,
    refreshAssistantSessions,
    selectedOperationsAiTemplate
  ]);

  const reportPrintMenuItems = useMemo<MenuProps['items']>(
    () => [
      {
        key: 'report',
        label: 'Print Report',
        disabled: !filteredRows.length && !summaryItems.length
      },
      {
        key: 'selected-entry',
        label: selectedReportRowLabel ? `Print Selected Entry (${selectedReportRowLabel})` : 'Print Selected Entry',
        disabled: !selectedReportRow
      }
    ],
    [filteredRows.length, selectedReportRow, selectedReportRowLabel, summaryItems.length]
  );

  const handleReportPrintMenuClick: MenuProps['onClick'] = useCallback(
    (info: Parameters<NonNullable<MenuProps['onClick']>>[0]) => {
      const key = String(info.key);
      if (key === 'report') {
        printCurrentReport();
        return;
      }

      if (key === 'selected-entry' && selectedReportRow && selectedReportRowIndex >= 0) {
        printSingleEntry(selectedReportRow, selectedReportRowIndex);
      }
    },
    [printCurrentReport, printSingleEntry, selectedReportRow, selectedReportRowIndex]
  );
  const reportExportMenuItems = useMemo<MenuProps['items']>(
    () =>
      CUSTOM_REPORT_EXPORT_OPTIONS
        .filter((option) => effectiveReportExportFormats.includes(option.value))
        .map((option) => ({
          key: option.value,
          label: activeCustomReportArtifactsByFormat[option.value] ? `${option.label} (Stored)` : option.label,
          disabled: !rows.length && !activeCustomReportArtifactsByFormat[option.value]
        })),
    [activeCustomReportArtifactsByFormat, effectiveReportExportFormats, rows.length]
  );
  const handleReportExportMenuClick: MenuProps['onClick'] = useCallback(
    (info: Parameters<NonNullable<MenuProps['onClick']>>[0]) => {
      const exportKey = String(info.key) as ReportExportFormat;
      const storedArtifact = activeCustomReportArtifactsByFormat[exportKey];
      if (storedArtifact) {
        void downloadStoredCustomReportArtifact(storedArtifact);
        return;
      }
      if (exportKey === 'csv') {
        void exportReportAsCsv();
        return;
      }
      if (exportKey === 'xlsx') {
        void exportReportAsXlsx();
        return;
      }
      if (exportKey === 'pdf') {
        void exportReportAsPdf();
      }
    },
    [activeCustomReportArtifactsByFormat, downloadStoredCustomReportArtifact, exportReportAsCsv, exportReportAsPdf, exportReportAsXlsx]
  );

  const reportAiPanelOpen = reportAiExpanded || aiMessages.length > 0;
  const operationsAiPanelOpen = operationsAiExpanded || operationsMessages.length > 0;
  const reportWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const selectedAssistantDayMeta = useMemo(() => {
    const summary = selectedAssistantDaySummary;
    if (!summary) {
      return {
        title: formatReportsAssistantDayTitle(assistantDayKey),
        subtitle: formatReportsAssistantDayLabel(assistantDayKey),
        statusLabel: 'ACTIVE',
        helper: 'Fresh day. A new chat starts automatically when you use either assistant.',
        totalReplies: '0',
        assistantsUsed: 'Not used yet',
        lastUpdatedLabel: 'Fresh',
        totalMessages: '0',
        isPinned: false,
        isArchived: false
      };
    }

    const assistantsUsed =
      summary.reportReplies > 0 && summary.operationsReplies > 0
        ? 'Report + Operations'
        : summary.reportReplies > 0
        ? 'Report only'
        : summary.operationsReplies > 0
        ? 'Operations only'
        : 'Not used yet';

    return {
      title: summary.title,
      subtitle: summary.subtitle,
      statusLabel: summary.isArchived ? 'ARCHIVED' : 'ACTIVE',
      helper: summary.preview || 'Open this day to continue or review saved assistant replies.',
      totalReplies: String(summary.reportReplies + summary.operationsReplies),
      assistantsUsed,
      lastUpdatedLabel: summary.lastUpdatedAt ? dayjs(summary.lastUpdatedAt).format('DD MMM, hh:mm A') : 'Fresh',
      totalMessages: String(summary.reportMessages + summary.operationsMessages),
      isPinned: summary.isPinned,
      isArchived: summary.isArchived
    };
  }, [assistantDayKey, selectedAssistantDaySummary]);
  const handleJumpToReportContext = useCallback(() => {
    reportWorkspaceRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);
  const hasScopeNotes = (isSystemAdmin && isMultiShopsReportScope) || hiddenMultiScopeFilters.length > 0;
  const managementPackPills = useMemo(
    () =>
      visibleManagementPacks
        .filter((pack) => pack.key !== 'all')
        .map((pack) => ({
          key: pack.key,
          label: pack.label,
          reportCount: visibleReportOptions.filter((option) => pack.reportKeys.includes(option.value)).length,
          isActive: activeManagementPack?.key === pack.key
        })),
    [activeManagementPack?.key, visibleManagementPacks, visibleReportOptions]
  );
  const managementPackQuickReports = useMemo(
    () =>
      activeManagementPackReportOptions.slice(0, 4).map((option) => ({
        value: option.value,
        label: option.label,
        isActive: reportKey === option.value
      })),
    [activeManagementPackReportOptions, reportKey]
  );
  const serviceSuiteActions = useMemo(
    () => [
      {
        key: 'reports' as const,
        label: 'Reports',
        isActive: serviceSuiteTab === 'reports',
        onClick: () => setServiceSuiteTab('reports')
      },
      {
        key: 'sms' as const,
        label: 'SMS',
        isActive: serviceSuiteTab === 'sms',
        onClick: () => {
          setServiceSuiteTab('sms');
          navigate('/communications');
        }
      },
      {
        key: 'expenses' as const,
        label: 'Expenses',
        isActive: serviceSuiteTab === 'expenses',
        onClick: () => {
          const allowedKeys = new Set(serviceSuiteReportKeys.expenses);
          const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
          setServiceSuiteTab('expenses');
          if (firstAllowed) {
            resetReportState(firstAllowed.value);
          }
        }
      },
      {
        key: 'claim' as const,
        label: 'Claim',
        isActive: serviceSuiteTab === 'claim',
        onClick: () => {
          const allowedKeys = new Set(serviceSuiteReportKeys.claim);
          const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
          setServiceSuiteTab('claim');
          if (firstAllowed) {
            resetReportState(firstAllowed.value);
          }
        }
      },
      {
        key: 'parts-stock' as const,
        label: 'Parts Stock',
        isActive: serviceSuiteTab === 'parts-stock',
        onClick: () => {
          const allowedKeys = new Set(serviceSuiteReportKeys['parts-stock']);
          const firstAllowed = visibleReportOptions.find((option) => allowedKeys.has(option.value));
          setServiceSuiteTab('parts-stock');
          if (firstAllowed) {
            resetReportState(firstAllowed.value);
          }
        }
      }
    ],
    [navigate, resetReportState, serviceSuiteTab, visibleReportOptions]
  );
  const scopeTagLabel = isSystemAdmin && isMultiShopsReportScope
    ? isAllShopsReportScope
      ? 'All Shops'
      : `${normalizedReportScopeShopIds.length} shops`
    : undefined;
  const scopeNote = isSystemAdmin && isMultiShopsReportScope
    ? 'Cross-shop mode is active. Shop-specific filters stay hidden so totals stay clean.'
    : `Some detailed filters stay hidden so ${selectedReportLabel} remains accurate in this scope.`;
  const configCaption =
    activeManagementPack?.key !== 'all'
      ? `${activeManagementPack.label} is narrowing the selector to its recommended reports.`
      : showSuperAdminServiceSuite
      ? 'The service menu above is narrowing the selector to the chosen bucket.'
      : isMainStoreSelected
      ? 'Reports stay grouped, with Main Store reports in their own section.'
      : 'Reports are grouped by operational area.';
  const reportFilterControls = useMemo(
    () =>
      activeFilterKeys.map((key) => ({
        key,
        label: getFilterLabel(key),
        control: renderFilterControl(key)
      })),
    [activeFilterKeys, renderFilterControl]
  );
  const noReportAccessDescription =
    selectorVisibleReportOptions.length === 0
      ? showSuperAdminServiceSuite && serviceSuiteTab === 'sms'
        ? 'SMS is managed from Communications. Use the SMS menu above to open it.'
        : 'No report access is assigned to your role. Contact System Admin.'
      : undefined;
  const reportsCustomStripNode =
    reportsCustomStripVisible || activeCustomReportDelivery || activeCustomReportDefinition || !customReportsLoaded ? (
      reportsCustomStripVisible || Boolean(activeCustomReportDelivery || activeCustomReportDefinition) ? (
        <Suspense fallback={null}>
          {!customReportsLoaded || customReportsLoading ? (
            <Card size="small" className="reports-custom-teaser-card">
              <Typography.Text type="secondary">Loading saved reports...</Typography.Text>
            </Card>
          ) : customReportDeliveries.length || visibleCustomReportDefinitions.length ? (
            <LazyReportsCustomStripSection
              customReportDeliveries={customReportDeliveries}
              visibleCustomReportDefinitions={visibleCustomReportDefinitions}
              activeCustomReportDelivery={activeCustomReportDelivery}
              activeCustomReportDefinition={activeCustomReportDefinition}
              activeCustomReportSnapshotMeta={activeCustomReportSnapshotMeta}
              activeHighlightRuleKeys={activeHighlightRuleKeys}
              activeCustomReportArtifacts={activeCustomReportArtifacts}
              activeCustomReportDispatches={activeCustomReportDispatches}
              effectiveReportExportFormats={effectiveReportExportFormats}
              clearCustomReportSelection={clearCustomReportSelection}
              applyCustomReportDelivery={applyCustomReportDelivery}
              applyCustomReportDefinition={applyCustomReportDefinition}
              downloadStoredCustomReportArtifact={downloadStoredCustomReportArtifact}
              formatFileSizeLabel={formatFileSizeLabel}
              formatCustomDeliveryDispatchLabel={formatCustomDeliveryDispatchLabel}
              getCustomDeliveryDispatchColor={getCustomDeliveryDispatchColor}
              humanizeKey={humanizeKey}
            />
          ) : (
            <Card
              size="small"
              className="reports-custom-teaser-card"
              extra={
                <Button size="small" onClick={() => setReportsCustomStripVisible(false)}>
                  Hide
                </Button>
              }
            >
              <Typography.Text type="secondary">
                No saved custom reports or scheduled deliveries yet.
              </Typography.Text>
            </Card>
          )}
        </Suspense>
      ) : (
        <Card
          size="small"
          className="reports-custom-teaser-card"
          extra={
            <Button
              size="small"
              type="primary"
              loading={customReportsLoading}
              onClick={() => setReportsCustomStripVisible(true)}
            >
              Open Saved Reports
            </Button>
          }
        >
          <Typography.Text type="secondary">
            Open saved custom reports and scheduled deliveries only when you need them.
          </Typography.Text>
        </Card>
      )
    ) : null;

  return (
    <>
      <div className="reports-page-header">
        <div>
          <Typography.Title level={3} style={{ marginBottom: 4 }}>
            Reporting & Analytics
          </Typography.Title>
          <Typography.Text type="secondary">
            Choose a lane, set the filters you actually need, and run.
          </Typography.Text>
        </div>
      </div>

      <div ref={reportWorkspaceRef}>
        <Suspense
          fallback={
            <Card>
              <Typography.Text type="secondary">Loading report setup...</Typography.Text>
            </Card>
          }
        >
          <LazyReportsWorkspaceSetupSection
            showManagementPacks={visibleManagementPacks.length > 1}
            managementPackPills={managementPackPills}
            activeManagementPackKey={activeManagementPack?.key ?? null}
            activeManagementPackLabel={activeManagementPack?.label}
            activeManagementPackHelper={activeManagementPack?.helper}
            activeManagementPackDefaultLabel={
              activeManagementPack
                ? reportOptions.find((option) => option.value === activeManagementPack.defaultReportKey)?.label ??
                  activeManagementPack.defaultReportKey
                : undefined
            }
            activeManagementPackQuickReports={managementPackQuickReports}
            onShowAllReports={() => applyManagementPack('all')}
            onSelectManagementPack={(key) => applyManagementPack(key)}
            onRunManagementPackDefault={() => {
              if (activeManagementPack) {
                applyManagementPack(activeManagementPack.key, { runDefaultReport: true });
              }
            }}
            onOpenManagementPackReport={(value) => openManagementPackReport(value as ReportKey, { run: true })}
            showSuperAdminServiceSuite={showSuperAdminServiceSuite}
            serviceSuiteActions={serviceSuiteActions}
            customStripNode={reportsCustomStripNode}
            hasScopeNotes={hasScopeNotes}
            scopeTagLabel={scopeTagLabel}
            showHiddenFiltersTag={hiddenMultiScopeFilters.length > 0}
            scopeNote={scopeNote}
            configCaption={configCaption}
            reportSelectorRow={
              <Row gutter={[12, 12]} align="middle" className="reports-config-row">
                <Col xs={24} lg={18}>
                  <Select
                    value={reportKey}
                    style={{ width: '100%' }}
                    options={groupedVisibleReportOptions}
                    disabled={selectorVisibleReportOptions.length === 0}
                    showSearch
                    optionFilterProp="label"
                    placeholder="Select report"
                    onChange={(value) => {
                      clearCustomReportSelection();
                      resetReportState(value as ReportKey);
                    }}
                  />
                </Col>
                <Col xs={24} lg={6} style={{ textAlign: 'right' }}>
                  <Button
                    type="primary"
                    onClick={() => {
                      setReportPage(1);
                      setSelectedReportRowKey(null);
                      void loadReport({ page: 1 });
                    }}
                  >
                    Run Report
                  </Button>
                </Col>
              </Row>
            }
            filterControls={reportFilterControls}
            noReportAccessDescription={noReportAccessDescription}
          />
        </Suspense>
      </div>

      {reportLoadError ? (
        <Alert
          type="error"
          showIcon
          message={reportLoadError}
          style={{ marginTop: 12 }}
        />
      ) : null}

      {reportsAiWorkspaceVisible ? (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
            <Button size="small" onClick={() => setReportsAiWorkspaceVisible(false)}>
              Hide AI Workspace
            </Button>
          </div>
          <Suspense
            fallback={
              <div className="reports-ai-shell">
                <Card className="reports-ai-sidebar-card" title="Daily Chats">
                  <Typography.Text type="secondary">Loading saved AI workspace...</Typography.Text>
                </Card>
                <div className="reports-ai-main">
                  <Card title="AI Assistants">
                    <Typography.Text type="secondary">Loading report and operations assistants...</Typography.Text>
                  </Card>
                </div>
              </div>
            }
          >
            <LazyReportsAiWorkspaceSection
              assistantListMode={assistantListMode}
              onAssistantListModeChange={setAssistantListMode}
              onOpenToday={() => {
                setAssistantListMode('active');
                setAssistantDayKey(buildReportsAssistantDayKey());
              }}
              assistantDayKey={assistantDayKey}
              onAssistantDayKeyChange={setAssistantDayKey}
              assistantSearch={assistantSearch}
              onAssistantSearchChange={setAssistantSearch}
              assistantPinnedOnly={assistantPinnedOnly}
              onAssistantPinnedOnlyToggle={() => setAssistantPinnedOnly((current) => !current)}
              assistantSessionsLoading={assistantSessionsLoading}
              assistantSearchLoading={assistantSearchLoading}
              groupedAssistantDaySummaries={groupedAssistantDaySummaries}
              assistantViewedAtMap={assistantViewedAtMap}
              selectedAssistantDayMeta={selectedAssistantDayMeta}
              selectedAssistantDaySummary={selectedAssistantDaySummary}
              onToggleAssistantDayPinned={toggleAssistantDayPinned}
              onRestoreAssistantDay={restoreAssistantDay}
              onArchiveAssistantDay={archiveAssistantDay}
              onDeleteAssistantDay={deleteAssistantDay}
              onJumpToReportContext={handleJumpToReportContext}
              reportAiPanelOpen={reportAiPanelOpen}
              onToggleReportAiPanel={() => setReportAiExpanded((current) => !current)}
              aiModels={aiModels}
              aiModelId={aiModelId ?? ''}
              onAiModelIdChange={setAiModelId}
              onClearReportAssistant={() => clearAssistantSession('report')}
              onPrintReportAssistant={(autoPrint) =>
                printAiConversation({
                  title: `AI Report Assistant - ${selectedReportLabel}`,
                  subtitle: `Scope: ${selectedShopLabel}`,
                  messagesToPrint: aiMessages,
                  autoPrint,
                  cards: reportAiPrintCards,
                  highlightMetrics: reportAiPrintHighlights,
                  contextItems: reportAiPrintContextItems,
                  filterItems: activeFilters,
                  branding: reportAiBranding
                })
              }
              canPrintReportAssistant={Boolean(lastReportAiReply)}
              aiLoading={aiLoading}
              aiMessages={aiMessages}
              assistantDayLabel={assistantDayLabel}
              reportAiTemplateKey={reportAiTemplateKey}
              onReportAiTemplateKeyChange={setReportAiTemplateKey}
              roleTemplateOptions={reportsAiConfig.roleTemplates.map((template) => ({
                value: template.key,
                label: template.label
              }))}
              selectedReportAiTemplate={{
                label: selectedReportAiTemplate.label,
                description: selectedReportAiTemplate.reportInstruction
              }}
              reportAiPresets={reportsAiConfig.reportPresets}
              onAskReportAi={askReportAi}
              aiPrompt={aiPrompt}
              onAiPromptChange={setAiPrompt}
              selectedReportLabel={selectedReportLabel}
              selectedShopLabel={selectedShopLabel}
              operationsAiPanelOpen={operationsAiPanelOpen}
              onToggleOperationsAiPanel={() => setOperationsAiExpanded((current) => !current)}
              onClearOperationsAssistant={() => clearAssistantSession('operations')}
              onPrintOperationsAssistant={(autoPrint) =>
                printAiConversation({
                  title: 'AI Operations Assistant',
                  subtitle: `Scope: ${operationsScopeLabels.join(', ') || 'No shops selected'}`,
                  messagesToPrint: operationsMessages,
                  autoPrint,
                  cards: operationsAiPrintCards,
                  contextItems: operationsAiPrintContextItems,
                  filterItems: operationsAiPrintFilters,
                  branding: operationsAiBranding
                })
              }
              canPrintOperationsAssistant={Boolean(lastOperationsAiReply)}
              operationsLoading={operationsLoading}
              operationsMessages={operationsMessages}
              operationsAiTemplateKey={operationsAiTemplateKey}
              onOperationsAiTemplateKeyChange={setOperationsAiTemplateKey}
              selectedOperationsAiTemplate={{
                label: selectedOperationsAiTemplate.label,
                description: selectedOperationsAiTemplate.operationsInstruction
              }}
              operationsAiPresets={reportsAiConfig.operationsPresets}
              isSystemAdmin={isSystemAdmin}
              operationsShopIds={operationsShopIds}
              onOperationsShopIdsChange={setOperationsShopIds}
              shopFilterOptions={shopFilterOptions}
              operationsFrom={operationsFrom}
              onOperationsFromChange={setOperationsFrom}
              operationsTo={operationsTo}
              onOperationsToChange={setOperationsTo}
              onAskOperationsAi={askOperationsAi}
              operationsPrompt={operationsPrompt}
              onOperationsPromptChange={setOperationsPrompt}
              operationsScopeLabel={operationsScopeLabels.join(', ') || 'No shops selected'}
            />
          </Suspense>
        </>
      ) : (
        <Card
          title="AI Assistants"
          extra={
            <Button type="primary" onClick={() => setReportsAiWorkspaceVisible(true)}>
              Open AI Workspace
            </Button>
          }
          style={{ marginTop: 12 }}
        >
          <Typography.Text type="secondary">
            Keep the assistant workspace tucked away until you need report or operations help. Opening it restores your saved daily chats.
          </Typography.Text>
        </Card>
      )}

      {activeCustomSectionKeys.length ? (
        <Suspense
          fallback={
            <Card title={`${selectedReportLabel} Summary`} style={{ marginTop: 12 }}>
              <Typography.Text type="secondary">Loading custom report sections…</Typography.Text>
            </Card>
          }
        >
          <LazyCustomReportSectionsCard
            title={selectedReportLabel}
            sectionKeys={activeCustomSectionKeys}
            summaryItems={classicSummaryItems}
            activeFilters={activeFilters}
            classicFooterValues={classicFooterValues}
            visualPresentation={visualPresentation}
            getClassicColumnLabel={getClassicColumnLabel}
          />
        </Suspense>
      ) : (
        <Card style={{ marginTop: 12 }} bodyStyle={{ padding: 0 }}>
          {useClassicReportLayout ? (
            rows.length ? (
              <Suspense
                fallback={
                  <div className="reports-empty-shell">
                    <Typography.Text type="secondary">Loading report preview…</Typography.Text>
                  </div>
                }
              >
                <LazyReportsClassicContent
                  rowsLength={rows.length}
                  filteredRowsLength={filteredRows.length}
                  selectedReportLabel={selectedReportLabel}
                  fromLabel={filters.from ? filters.from.format('M/D/YYYY') : '-'}
                  toLabel={filters.to ? filters.to.format('M/D/YYYY') : '-'}
                  selectedShopLabel={selectedShopLabel}
                  generatedAtLabel={generatedAtLabel}
                  classicSummaryItems={classicSummaryItems}
                  activeFilters={activeFilters}
                  columnKeys={columnKeys}
                  classicPreviewRows={classicPreviewRows}
                  classicFooterValues={classicFooterValues}
                  getClassicColumnLabel={getClassicColumnLabel}
                  isNumericColumnKey={isNumericColumnKey}
                  getClassicCellValue={getClassicCellValue}
                  getClassicCellClassName={getClassicCellClassName}
                />
              </Suspense>
            ) : (
              <div className="reports-empty-shell">
                <Empty description="Run a report to view the report preview." />
              </div>
            )
          ) : visualPresentation ? (
            <Suspense
              fallback={
                <div className="reports-empty-shell">
                  <Typography.Text type="secondary">Loading report summary…</Typography.Text>
                </div>
              }
            >
              <LazyReportsVisualContent
                visualPresentation={visualPresentation}
                selectedReportLabel={selectedReportLabel}
                generatedAtLabel={generatedAtLabel}
                rowsLength={rows.length}
              />
            </Suspense>
          ) : (
            <div className="reports-empty-shell">
              <Empty description="Run a report to view the visual summary." />
            </div>
          )}
        </Card>
      )}

      {rows.length ? (
        <Suspense
          fallback={
            <Card title="Detailed Report Data" style={{ marginTop: 12 }}>
              <Typography.Text type="secondary">Loading detailed report data…</Typography.Text>
            </Card>
          }
        >
          <LazyReportsDetailedDataCard
            rowsLength={rows.length}
            totalRows={totalDetailedRows}
            filteredRows={filteredRows}
            columnKeys={columnKeys}
            reportSearch={reportSearch}
            onReportSearchChange={setReportSearch}
            selectedReportRowLabel={selectedReportRowLabel}
            selectedReportRowKey={selectedReportRowKey}
            onSelectReportRow={setSelectedReportRowKey}
            reportPrintMenuItems={reportPrintMenuItems}
            onReportPrintMenuClick={handleReportPrintMenuClick}
            reportExportMenuItems={reportExportMenuItems}
            onReportExportMenuClick={handleReportExportMenuClick}
            getClassicColumnLabel={getClassicColumnLabel}
            isNumericColumnKey={isNumericColumnKey}
            getClassicCellValue={getClassicCellValue}
            getClassicCellClassName={getClassicCellClassName}
            getReportRowKey={getReportRowKey}
            classicFooterValues={classicFooterValues}
            paginated={isPagedReport}
            currentPage={reportPage}
            currentPageSize={reportPageSize}
            onPageChange={(page, pageSize) => {
              const nextPageSize = pageSize || reportPageSize;
              setReportPage(page);
              setReportPageSize(nextPageSize);
              setSelectedReportRowKey(null);
              void loadReport({ page, pageSize: nextPageSize });
            }}
          />
        </Suspense>
      ) : (
        <Card title="Detailed Report Data" style={{ marginTop: 12 }}>
          <Empty description="Run a report to view detailed rows." />
        </Card>
      )}
    </>
  );
}
