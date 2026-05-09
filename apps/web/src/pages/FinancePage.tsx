import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { Suspense, lazy, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { Shop } from '../types';
import { trackAsyncOperation } from '../utils/performance';
import { openPrintDocument } from '../utils/print';
import { compareAlphabetically, sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import './FinancePage.css';

const LazyFinanceSetupModal = lazy(() => import('./finance/FinanceSetupModal'));
const LazyFinanceInvoiceViewModal = lazy(() => import('./finance/FinanceInvoiceViewModal'));
const LazyFinanceCustomerLedgerModal = lazy(() => import('./finance/FinanceCustomerLedgerModal'));
const LazyFinanceVendorPositionModal = lazy(() => import('./finance/FinanceVendorPositionModal'));
const LazyFinanceSupplierPaymentTraceModal = lazy(() => import('./finance/FinanceSupplierPaymentTraceModal'));
const LazyFinanceDailyClosingReviewModal = lazy(() => import('./finance/FinanceDailyClosingReviewModal'));
const LazyFinanceVoucherCancellationRequestModal = lazy(() => import('./finance/FinanceVoucherCancellationRequestModal'));

interface AccountHeadRow {
  id: string;
  parentAccountHeadId?: string | null;
  code: string;
  name: string;
  type: string;
  isSystem?: boolean;
  parentAccountHead?: {
    id: string;
    code: string;
    name: string;
  } | null;
  hierarchy?: {
    level: number;
    path: string;
    level1?: { id: string; code: string; name: string } | null;
    level2?: { id: string; code: string; name: string } | null;
    level3?: { id: string; code: string; name: string } | null;
    level4?: { id: string; code: string; name: string } | null;
  };
  hasChildren?: boolean;
  postingAllowed?: boolean;
}

interface FinanceTransactionRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  source: string;
  sourceRefId?: string | null;
  direction: string;
  amount: number | string;
  description: string;
  accountHead?: { code?: string; name?: string };
  createdBy?: { id?: string; username?: string; fullName?: string } | null;
}

interface CreditSaleRow {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
  pricingMode?: 'RETAIL' | 'WHOLESALE';
  saleDate: string;
  netTotal: number | string;
  paidTotal: number | string;
  dueTotal: number | string;
  customer?: { id?: string | null; businessName?: string | null; fullName?: string | null };
}

interface SalePaymentVoucherRow {
  id: string;
  voucherNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
  paymentDate: string;
  paymentMethod?: string | null;
  amount: number | string;
  notes?: string | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
  cancellationRequestId?: string | null;
  sale: {
    id: string;
    invoiceNo: string;
    dueTotal: number | string;
    paidTotal: number | string;
    customer?: { id?: string | null; businessName?: string | null; fullName?: string | null };
  };
}

interface PurchasePayableRow {
  id: string;
  orderNo: string;
  status: string;
  orderDate: string;
  submittedAt?: string | null;
  ahlOrderNo?: string | null;
  paymentMethod?: string | null;
  paymentStatus: string;
  totalAmount: number | string;
  returnedAmount: number | string;
  netAmount: number | string;
  paidAmount: number | string;
  payableAmount: number | string;
  supplierCreditAmount: number | string;
  supplier: {
    code: string;
    name: string;
  };
}

interface VendorPositionRow {
  id: string;
  orderNo: string;
  status: string;
  orderDate: string;
  submittedAt?: string | null;
  ahlOrderNo?: string | null;
  paymentMethod?: string | null;
  paymentStatus: string;
  totalAmount: number | string;
  returnedAmount: number | string;
  netAmount: number | string;
  paidAmount: number | string;
  payableAmount: number | string;
  supplierCreditAmount: number | string;
  orderedQty: number | string;
  receivedQty: number | string;
  returnedQty: number | string;
  netReceivedQty: number | string;
  pendingQty: number | string;
  deliveryCount: number;
  lastDoNo?: string | null;
  lastReceivedAt?: string | null;
  receiveStatus: 'NOT_RECEIVED' | 'PARTIAL' | 'RECEIVED' | 'RETURNED';
  isAhl: boolean;
  supplier: {
    code: string;
    name: string;
  };
}

interface VendorPositionSummary {
  orderCount: number;
  ahlOrders: number;
  payableOrders: number;
  creditOrders: number;
  pendingReceiptOrders: number;
  totalAmount: number;
  returnedAmount: number;
  netAmount: number;
  paidAmount: number;
  payableAmount: number;
  supplierCreditAmount: number;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  netReceivedQty: number;
  pendingQty: number;
}

interface VendorPositionSupplierRow {
  key: string;
  supplierCode: string;
  supplierName: string;
  isAhl: boolean;
  orderCount: number;
  ahlOrders: number;
  payableOrders: number;
  creditOrders: number;
  pendingReceiptOrders: number;
  overdueReceiptOrders: number;
  highAgingReceiptOrders: number;
  totalAmount: number;
  returnedAmount: number;
  netAmount: number;
  paidAmount: number;
  payableAmount: number;
  supplierCreditAmount: number;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  netReceivedQty: number;
  pendingQty: number;
  latestReceiptDoNo?: string | null;
  latestReceiptAt?: string | null;
  orders: VendorPositionRow[];
}

interface VendorPositionResponse {
  summary: VendorPositionSummary;
  rows: VendorPositionRow[];
}

interface PurchasePaymentVoucherRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  amount: number | string;
  description: string;
  accountHead?: {
    id?: string;
    code?: string;
    name?: string;
    parentAccountHead?: { id?: string; code?: string; name?: string } | null;
  } | null;
  purchaseOrder?: {
    id: string;
    orderNo: string;
    ahlOrderNo?: string | null;
    supplier?: { name?: string | null } | null;
  } | null;
  createdBy?: { id?: string; username?: string; fullName?: string } | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
  cancellationRequestId?: string | null;
}

interface ManualVoucherState {
  moduleKey: string;
  label: string;
  initialized: boolean;
  nextBookNo?: number | null;
  nextPageNo?: number | null;
  updatedAt?: string | null;
}

interface SystemAccountMappingRow {
  key: string;
  label: string;
  source: string;
  trigger: string;
  debitCode: string;
  debitLabel: string;
  creditCode: string;
  creditLabel: string;
  notes?: string | null;
}

interface FinanceIntegrityProblemGroupRow {
  postingGroupId: string;
  transactionDate?: string | null;
  source?: string | null;
  sourceRefId?: string | null;
  debitTotal: number;
  creditTotal: number;
  lineCount: number;
  issueFlags: string[];
  rows: Array<{
    id: string;
    transactionNo: string;
    direction: string;
    amount: number;
    description: string;
    accountHead: { code: string; name: string };
    createdBy?: { username?: string | null; fullName?: string | null } | null;
  }>;
}

interface FinanceIntegrityUngroupedRow {
  id: string;
  transactionNo: string;
  transactionDate?: string | null;
  source?: string | null;
  sourceRefId?: string | null;
  direction: string;
  amount: number;
  description: string;
  accountHead: { code: string; name: string };
  createdBy?: { username?: string | null; fullName?: string | null } | null;
}

interface FinanceIntegrityResponse {
  summary: {
    days: number;
    rangeStart: string;
    transactionCount: number;
    groupedTransactionCount: number;
    ungroupedTransactionCount: number;
    postingGroupCount: number;
    balancedGroupCount: number;
    problemGroupCount: number;
    singleLineGroupCount: number;
    oneSidedGroupCount: number;
    unbalancedGroupCount: number;
    mixedReferenceGroupCount: number;
  };
  ungroupedRows: FinanceIntegrityUngroupedRow[];
  problemGroups: FinanceIntegrityProblemGroupRow[];
}

interface CustomerAdvancePaymentRow {
  id: string;
  receiptNo: string;
  manualBookNo: number;
  manualPageNo: number;
  paymentDate: string;
  paymentMethod?: string | null;
  amount: number | string;
  notes?: string | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
  cancellationRequestId?: string | null;
  customer: {
    id: string;
    code: string;
    businessName?: string | null;
    fullName?: string | null;
  };
  receivedIntoAccountHead: {
    id: string;
    code: string;
    name: string;
  };
}

interface CustomerAdvanceContextSummary {
  shop: {
    id: string;
    code: string;
    name: string;
  };
  fundingShop: {
    id: string;
    code: string;
    name: string;
  };
  customers: Array<{
    id: string;
    code: string;
    businessName?: string | null;
    fullName?: string | null;
    phone?: string | null;
  }>;
  fundingAccounts: AccountHeadRow[];
  receiptVoucherState: ManualVoucherState;
}

interface FinanceSummary {
  incomeTotal: number;
  expenseTotal: number;
  net: number;
  receivableTotal: number;
  payableTotal: number;
  receivableAccountCount: number;
  payableOrderCount: number;
}

interface DailyClosingSummary {
  id?: string | null;
  closingDate: string;
  previousClosingAmount: number | null;
  systemOpeningAmount: number;
  openingAmount: number;
  income: {
    cash: number;
    card: number;
    onlineTransfer: number;
    total: number;
  };
  expenseTotal: number;
  closingAmount: number;
  invoiceCounts: {
    service: number;
    sale: number;
    total: number;
  };
  transfers: {
    toMMM: number;
    toMHM: number;
    toCashAdmin: number;
    allocatedTotal: number;
    unallocated: number;
  };
  pettyCashBalance: number;
  tomorrowOpeningAmount: number;
  majorHeadBalances: {
    mmm: number;
    mhm: number;
    cashAdmin: number;
    cashDrawer?: number;
    total: number;
    totalTracked?: number;
  };
  treasuryAccounts?: TreasuryBalanceAccountRow[];
  supplierPaymentsToday: {
    mmm: number;
    mhm: number;
    cash: number;
    cashAdmin?: number;
    total: number;
  };
  approvalStatus?: 'NOT_SAVED' | 'PENDING' | 'APPROVED' | 'REJECTED';
  createdByName?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
  notes?: string | null;
  savedAt?: string | null;
  todayRecordedTotal?: number;
  entryCountToday?: number;
  pendingApprovalCount?: number;
  approvedCount?: number;
  rejectedCount?: number;
  savedEntry?: DailyClosingRegisterRow;
  dependencyCheck?: {
    blockerCount: number;
    warningCount: number;
    requiresAcknowledgement: boolean;
    items: Array<{
      key: string;
      severity: 'BLOCKER' | 'WARNING';
      title: string;
      count: number;
      amount?: number;
      qty?: number;
      description: string;
      refs: string[];
      openRoute?: string;
      actionLabel?: string;
    }>;
  };
}

interface DailyClosingRegisterRow {
  id: string;
  closingDate: string;
  openingAmount: number | string;
  incomeTotal: number | string;
  expenseTotal: number | string;
  closingAmount: number | string;
  transferToMMM: number | string;
  transferToMHM: number | string;
  transferToCashAdmin: number | string;
  allocatedTotal: number | string;
  pettyCashBalance: number | string;
  approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  notes?: string | null;
  reviewNotes?: string | null;
  savedAt?: string | null;
  createdByName?: string | null;
  approvedByName?: string | null;
  approvedAt?: string | null;
}

interface TreasuryBalanceAccountRow {
  id: string;
  code: string;
  name: string;
  groupCode?: 'CASH' | 'CASH_ADMIN' | 'MMM' | 'MHM' | null;
  balance: number | string;
  parentAccountHead?: {
    id: string;
    code: string;
    name: string;
  } | null;
}

interface TreasuryBalanceSummary {
  asOf: string;
  groups: {
    cashDrawer: number;
    cashAdmin: number;
    mmm: number;
    mhm: number;
    totalMajor: number;
    totalTracked: number;
  };
  accounts: TreasuryBalanceAccountRow[];
}

interface TreasuryMovementRow {
  id: string;
  movementNo: string;
  movementType: 'RECEIVE' | 'TRANSFER';
  movementDate: string;
  amount: number | string;
  notes?: string | null;
  fromAccountHead?: TreasuryBalanceAccountRow | null;
  toAccountHead?: TreasuryBalanceAccountRow | null;
  createdBy?: { id: string; username: string; fullName: string } | null;
}

interface TreasuryReconciliationRow {
  accountId: string;
  code: string;
  name: string;
  groupCode?: 'CASH' | 'CASH_ADMIN' | 'MMM' | 'MHM' | null;
  parentAccountHead?: {
    id: string;
    code: string;
    name: string;
  } | null;
  closingAllocation: number | string;
  operatingIn: number | string;
  directReceive: number | string;
  transferIn: number | string;
  transferOut: number | string;
  supplierPayments: number | string;
  expenses: number | string;
  otherOut: number | string;
  balance: number | string;
}

interface TreasuryReconciliationSummary {
  asOf: string;
  summary: {
    closingAllocation: number;
    operatingIn: number;
    directReceive: number;
    transferIn: number;
    transferOut: number;
    supplierPayments: number;
    expenses: number;
    otherOut: number;
    balance: number;
  };
  rows: TreasuryReconciliationRow[];
}

interface ExpenseContextSummary {
  shop: {
    id: string;
    code: string;
    name: string;
  };
  fundingShop?: {
    id: string;
    code: string;
    name: string;
  };
  heads: AccountHeadRow[];
  treasuryAccounts: TreasuryBalanceAccountRow[];
}

interface ManagedFinanceContextSummary {
  shop: {
    id: string;
    code: string;
    name: string;
  };
  heads: AccountHeadRow[];
  treasuryAccounts: TreasuryBalanceAccountRow[];
  payables: PurchasePayableRow[];
}

interface FinancialPeriodLockRow {
  id: string;
  periodMonth: string;
  periodKey: string;
  label: string;
  status: 'OPEN' | 'LOCKED';
  notes?: string | null;
  isCurrentMonth: boolean;
  lockedAt?: string | null;
  lockedByName?: string | null;
  lockedReason?: string | null;
  reopenedAt?: string | null;
  reopenedByName?: string | null;
  reopenReason?: string | null;
}

interface FinancialPeriodLockSummary {
  currentMonth: string;
  currentLabel: string;
  currentStatus: 'OPEN' | 'LOCKED';
  rows: FinancialPeriodLockRow[];
}

interface FinanceFeedback {
  type: 'error' | 'info' | 'warning' | 'success';
  message: string;
}

interface DailyClosingReviewState {
  row: DailyClosingRegisterRow;
  decision: 'APPROVE' | 'REJECT';
}

type VoucherCancellationTypeValue = 'CUSTOMER_PAYMENT' | 'CUSTOMER_ADVANCE' | 'SUPPLIER_PAYMENT';

interface VoucherCancellationState {
  voucherId: string;
  voucherNo: string;
  voucherType: VoucherCancellationTypeValue;
  shopId: string;
}

interface CustomerLedgerRow {
  customerId: string;
  code: string;
  businessName: string;
  fullName: string;
  phone: string;
  region?: string | null;
  isArchived?: boolean;
  invoiceCount: number;
  paymentCount: number;
  billedTotal: number | string;
  paidTotal: number | string;
  dueTotal: number | string;
  openingBalance?: number | string;
  debitTotal?: number | string;
  creditTotal?: number | string;
  closingBalance?: number | string;
  balanceSide?: string;
  lastInvoiceDate?: string | null;
  lastPaymentDate?: string | null;
  lastActivityDate?: string | null;
}

interface CustomerLedgerDetail {
  customer: {
    id: string;
    code: string;
    businessName: string;
    fullName: string;
    phone: string;
    address?: string | null;
    region?: string | null;
    salesManagerName?: string | null;
    isArchived?: boolean;
  };
  summary: {
    invoiceCount: number;
    paymentCount: number;
    billedTotal: number | string;
    paidTotal: number | string;
    dueTotal: number | string;
    openingBalance?: number | string;
    debitTotal?: number | string;
    creditTotal?: number | string;
    closingBalance?: number | string;
    balanceSide?: string;
    lastInvoiceDate?: string | null;
    lastPaymentDate?: string | null;
  };
  entries: Array<{
    key: string;
    entryDate: string;
    refNo: string;
    particulars: string;
    debit: number | string;
    credit: number | string;
    openingBalance: number | string;
    closingBalance: number | string;
    balanceSide: string;
    notes?: string | null;
  }>;
  invoices: Array<{
    id: string;
    invoiceNo: string;
    saleDate: string;
    pricingMode?: 'RETAIL' | 'WHOLESALE';
    paymentMethod?: string | null;
    netTotal: number | string;
    paidTotal: number | string;
    dueTotal: number | string;
    notes?: string | null;
    items: Array<{
      id: string;
      description: string;
      quantity: number;
      unitPrice: number | string;
      lineTotal: number | string;
      discount: number | string;
      part?: { code?: string | null; name?: string | null } | null;
    }>;
  }>;
  payments: Array<{
    id: string;
    saleId: string;
    voucherNo: string;
    manualBookNo?: number | null;
    manualPageNo?: number | null;
    paymentDate: string;
    paymentMethod?: string | null;
    amount: number | string;
    notes?: string | null;
    invoiceNo: string;
  }>;
  advances: Array<{
    id: string;
    receiptNo: string;
    manualBookNo: number;
    manualPageNo: number;
    paymentDate: string;
    paymentMethod?: string | null;
    amount: number | string;
    notes?: string | null;
    receivedIntoAccountHead?: { id?: string; code?: string | null; name?: string | null } | null;
  }>;
}

interface InvoiceViewSale {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | string | null;
  manualPageNo?: number | string | null;
  status: string;
  saleDate: string;
  netTotal: number | string;
  paidTotal: number | string;
  dueTotal: number | string;
  subTotal: number | string;
  discountTotal: number | string;
  taxTotal: number | string;
  paymentMethod?: string | null;
  pricingMode?: string | null;
  notes?: string | null;
  shop?: {
    code?: string | null;
    name?: string | null;
  } | null;
  customer?: {
    fullName?: string | null;
    businessName?: string | null;
    phone?: string | null;
  } | null;
  serviceJob?: {
    jobNo?: string | null;
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  } | null;
  items?: Array<{
    id: string;
    description: string;
    quantity: number;
    unitPrice: number | string;
    discount?: number | string;
    lineTotal: number | string;
    part?: { code?: string | null; name?: string | null } | null;
  }>;
}

function money(value: number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

function shortDate(value: string | null | undefined) {
  if (!value) {
    return '-';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return parsed.toLocaleDateString();
}

function customerDisplayName(customer?: { businessName?: string | null; fullName?: string | null } | null) {
  return customer?.businessName?.trim() || customer?.fullName?.trim() || 'Walk-in Customer';
}

function paymentChannelLabel(value?: string | null) {
  switch ((value || '').toUpperCase()) {
    case 'CARD':
      return 'Card';
    case 'ONLINE_TRANSFER':
      return 'Online Transfer';
    case 'CASH':
      return 'Cash';
    default:
      return value || '-';
  }
}

function treasuryAccountLabel(head?: {
  code?: string | null;
  name?: string | null;
  parentAccountHead?: { code?: string | null; name?: string | null } | null;
} | null) {
  if (!head) {
    return '-';
  }

  if (head.parentAccountHead?.name) {
    return `${head.parentAccountHead.name} / ${head.code} - ${head.name}`;
  }

  return `${head.code} - ${head.name}`;
}

function accountHeadHierarchyPath(head?: AccountHeadRow | null) {
  if (!head) {
    return '-';
  }

  if (head.hierarchy?.path) {
    return head.hierarchy.path;
  }

  if (head.parentAccountHead?.name) {
    return `${head.parentAccountHead.name} / ${head.name}`;
  }

  return head.name;
}

function accountHeadHierarchyLevel(head?: AccountHeadRow | null) {
  if (!head) {
    return 1;
  }
  return head.hierarchy?.level ?? (head.parentAccountHead ? 2 : 1);
}

function balanceOptionLabel(label: string, balance?: number | string | null) {
  return `${label} | Available ${money(balance)}`;
}

function roundAmount(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function spendableBalance(balance?: number | string | null) {
  return roundAmount(Math.max(Number(balance ?? 0), 0));
}

function insufficientBalanceMessage(label: string, balance?: number | string | null) {
  return `Amount cannot exceed available balance in ${label} (${money(spendableBalance(balance))}).`;
}

function nextManualVoucherRef(bookNo?: number | null, pageNo?: number | null) {
  const currentBookNo = Number(bookNo ?? 0);
  const currentPageNo = Number(pageNo ?? 0);
  if (!currentBookNo || !currentPageNo) {
    return { nextBookNo: undefined, nextPageNo: undefined };
  }

  const nextPageNo = currentPageNo + 1;
  const nextBookNo = Math.floor((nextPageNo - 1) / 100) + 1;
  return { nextBookNo, nextPageNo };
}

function manualVoucherModuleLabel(moduleKey?: string | null) {
  switch ((moduleKey || '').toLowerCase()) {
    case 'customer_credit_sale':
      return 'Customer Credit Sale Voucher';
    case 'customer_receipt':
      return 'Customer Payment Voucher';
    default:
      return 'Manual Voucher';
  }
}

function voucherCancellationStatusColor(status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null) {
  switch (status) {
    case 'REQUESTED':
      return 'gold';
    case 'APPROVED':
      return 'red';
    case 'REJECTED':
      return 'default';
    default:
      return 'green';
  }
}

function voucherCancellationStatusLabel(status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null) {
  switch (status) {
    case 'REQUESTED':
      return 'Cancel Requested';
    case 'APPROVED':
      return 'Cancelled';
    case 'REJECTED':
      return 'Cancel Rejected';
    default:
      return 'Active';
  }
}

function purchaseReceiveStatusColor(status?: VendorPositionRow['receiveStatus']) {
  switch (status) {
    case 'RECEIVED':
      return 'green';
    case 'PARTIAL':
      return 'gold';
    case 'RETURNED':
      return 'red';
    case 'NOT_RECEIVED':
    default:
      return 'default';
  }
}

function purchaseReceiveStatusLabel(status?: VendorPositionRow['receiveStatus']) {
  switch (status) {
    case 'RECEIVED':
      return 'Received';
    case 'PARTIAL':
      return 'Partially Received';
    case 'RETURNED':
      return 'Returned Out';
    case 'NOT_RECEIVED':
    default:
      return 'Not Received';
  }
}

function vendorPositionSupplierKey(supplier: { code: string; name: string }) {
  return `${supplier.code}::${supplier.name}`;
}

const TODAY_INPUT_VALUE = dayjs().format('YYYY-MM-DD');

type FinanceWorkspaceKey = 'period-lock' | 'desk' | 'closing' | 'ledgers';

function isFinanceWorkspaceKey(value: string | null): value is FinanceWorkspaceKey {
  return value === 'period-lock' || value === 'desk' || value === 'closing' || value === 'ledgers';
}

function isVendorLedgerViewValue(value: string | null): value is 'ORDER' | 'SUPPLIER' {
  return value === 'ORDER' || value === 'SUPPLIER';
}

function isVendorPositionModeValue(value: string | null): value is 'AHL' | 'ALL' | 'OPEN' {
  return value === 'AHL' || value === 'ALL' || value === 'OPEN';
}

export function FinancePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, user, shops } = useAuth();
  const [headForm] = Form.useForm();
  const [expenseForm] = Form.useForm();
  const [salePaymentForm] = Form.useForm();
  const [customerAdvanceForm] = Form.useForm();
  const [purchasePaymentForm] = Form.useForm();
  const [treasuryMovementForm] = Form.useForm();
  const [closingForm] = Form.useForm();
  const [manualVoucherForm] = Form.useForm();
  const [heads, setHeads] = useState<AccountHeadRow[]>([]);
  const [transactions, setTransactions] = useState<FinanceTransactionRow[]>([]);
  const [creditSales, setCreditSales] = useState<CreditSaleRow[]>([]);
  const [salePayments, setSalePayments] = useState<SalePaymentVoucherRow[]>([]);
  const [customerAdvances, setCustomerAdvances] = useState<CustomerAdvancePaymentRow[]>([]);
  const [payables, setPayables] = useState<PurchasePayableRow[]>([]);
  const [vendorPosition, setVendorPosition] = useState<VendorPositionResponse | null>(null);
  const [vendorPositionMode, setVendorPositionMode] = useState<'AHL' | 'ALL' | 'OPEN'>('ALL');
  const [vendorLedgerView, setVendorLedgerView] = useState<'ORDER' | 'SUPPLIER'>('SUPPLIER');
  const [activeFinanceWorkspace, setActiveFinanceWorkspace] = useState<FinanceWorkspaceKey>('desk');
  const [selectedVendorSupplierKey, setSelectedVendorSupplierKey] = useState<string | null>(null);
  const [selectedSupplierPaymentTraceId, setSelectedSupplierPaymentTraceId] = useState<string | null>(null);
  const [purchasePayments, setPurchasePayments] = useState<PurchasePaymentVoucherRow[]>([]);
  const [purchasePaymentsLoading, setPurchasePaymentsLoading] = useState(false);
  const [purchasePaymentsLoadedShopId, setPurchasePaymentsLoadedShopId] = useState<string | null>(null);
  const [treasuryBalances, setTreasuryBalances] = useState<TreasuryBalanceSummary | null>(null);
  const [treasuryMovements, setTreasuryMovements] = useState<TreasuryMovementRow[]>([]);
  const [treasuryReconciliation, setTreasuryReconciliation] = useState<TreasuryReconciliationSummary | null>(null);
  const [dailyClosing, setDailyClosing] = useState<DailyClosingSummary | null>(null);
  const [dailyClosingRegister, setDailyClosingRegister] = useState<DailyClosingRegisterRow[]>([]);
  const [customerLedgers, setCustomerLedgers] = useState<CustomerLedgerRow[]>([]);
  const [customerLedgerOpen, setCustomerLedgerOpen] = useState(false);
  const [customerLedgerLoading, setCustomerLedgerLoading] = useState(false);
  const [customerLedgerDetail, setCustomerLedgerDetail] = useState<CustomerLedgerDetail | null>(null);
  const [customerLedgerError, setCustomerLedgerError] = useState<string | null>(null);
  const [financeSetupOpen, setFinanceSetupOpen] = useState(false);
  const [invoiceViewOpen, setInvoiceViewOpen] = useState(false);
  const [invoiceViewLoading, setInvoiceViewLoading] = useState(false);
  const [invoiceViewTarget, setInvoiceViewTarget] = useState<InvoiceViewSale | null>(null);
  const [invoiceViewError, setInvoiceViewError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [financeSearch, setFinanceSearch] = useState('');
  const deferredFinanceSearch = useDeferredValue(financeSearch);
  const [postingSalePayment, setPostingSalePayment] = useState(false);
  const [postingPurchasePayment, setPostingPurchasePayment] = useState(false);
  const [postingTreasuryMovement, setPostingTreasuryMovement] = useState(false);
  const [voucherCancellationState, setVoucherCancellationState] = useState<VoucherCancellationState | null>(null);
  const [voucherCancellationReason, setVoucherCancellationReason] = useState('');
  const [submittingVoucherCancellation, setSubmittingVoucherCancellation] = useState(false);
  const [savingDailyClosing, setSavingDailyClosing] = useState(false);
  const [approvingDailyClosingId, setApprovingDailyClosingId] = useState<string | null>(null);
  const [dailyClosingReviewState, setDailyClosingReviewState] = useState<DailyClosingReviewState | null>(null);
  const [dailyClosingReviewNotes, setDailyClosingReviewNotes] = useState('');
  const [pageFeedback, setPageFeedback] = useState<FinanceFeedback | null>(null);
  const [accountHeadFeedback, setAccountHeadFeedback] = useState<FinanceFeedback | null>(null);
  const [manualVoucherFeedback, setManualVoucherFeedback] = useState<FinanceFeedback | null>(null);
  const [expenseFeedback, setExpenseFeedback] = useState<FinanceFeedback | null>(null);
  const [salePaymentFeedback, setSalePaymentFeedback] = useState<FinanceFeedback | null>(null);
  const [customerAdvanceFeedback, setCustomerAdvanceFeedback] = useState<FinanceFeedback | null>(null);
  const [purchasePaymentFeedback, setPurchasePaymentFeedback] = useState<FinanceFeedback | null>(null);
  const [treasuryFeedback, setTreasuryFeedback] = useState<FinanceFeedback | null>(null);
  const [dailyClosingFeedback, setDailyClosingFeedback] = useState<FinanceFeedback | null>(null);
  const [closingDependenciesAcknowledged, setClosingDependenciesAcknowledged] = useState(false);
  const [expenseContext, setExpenseContext] = useState<ExpenseContextSummary | null>(null);
  const [expenseContextLoading, setExpenseContextLoading] = useState(false);
  const [customerAdvanceContext, setCustomerAdvanceContext] = useState<CustomerAdvanceContextSummary | null>(null);
  const [customerAdvanceContextLoading, setCustomerAdvanceContextLoading] = useState(false);
  const [managedFinanceShopId, setManagedFinanceShopId] = useState('');
  const [managedFinanceContext, setManagedFinanceContext] = useState<ManagedFinanceContextSummary | null>(null);
  const [managedFinanceContextLoading, setManagedFinanceContextLoading] = useState(false);
  const [periodLockSummary, setPeriodLockSummary] = useState<FinancialPeriodLockSummary | null>(null);
  const [selectedFinancialPeriodMonth, setSelectedFinancialPeriodMonth] = useState(dayjs().format('YYYY-MM'));
  const [financialPeriodReason, setFinancialPeriodReason] = useState('');
  const [lockingFinancialPeriod, setLockingFinancialPeriod] = useState(false);
  const [reopeningFinancialPeriod, setReopeningFinancialPeriod] = useState(false);
  const [financeManageShops, setFinanceManageShops] = useState<Shop[]>([]);
  const [financeManageShopsLoading, setFinanceManageShopsLoading] = useState(false);
  const [systemAccountMappings, setSystemAccountMappings] = useState<SystemAccountMappingRow[]>([]);
  const [systemAccountMappingsLoading, setSystemAccountMappingsLoading] = useState(false);
  const [integrityMonitor, setIntegrityMonitor] = useState<FinanceIntegrityResponse | null>(null);
  const [integrityMonitorLoading, setIntegrityMonitorLoading] = useState(false);
  const [integrityMonitorDays, setIntegrityMonitorDays] = useState(90);
  const [integrityMonitorReloadKey, setIntegrityMonitorReloadKey] = useState(0);
  const [receiptVoucherState, setReceiptVoucherState] = useState<ManualVoucherState | null>(null);
  const [, setReceiptVoucherStateLoading] = useState(false);
  const [postingCustomerAdvance, setPostingCustomerAdvance] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const nextWorkspace = params.get('workspace');
    const nextVendorLedgerView = params.get('vendorLedgerView');
    const nextVendorPositionMode = params.get('vendorPositionMode');
    const nextFinanceSearch = params.get('financeSearch') ?? '';
    const nextVendorSupplierKey = params.get('vendorSupplierKey');

    setActiveFinanceWorkspace((current) =>
      current === (isFinanceWorkspaceKey(nextWorkspace) ? nextWorkspace : 'desk')
        ? current
        : isFinanceWorkspaceKey(nextWorkspace)
          ? nextWorkspace
          : 'desk'
    );
    setVendorLedgerView((current) =>
      current === (isVendorLedgerViewValue(nextVendorLedgerView) ? nextVendorLedgerView : 'SUPPLIER')
        ? current
        : isVendorLedgerViewValue(nextVendorLedgerView)
          ? nextVendorLedgerView
          : 'SUPPLIER'
    );
    setVendorPositionMode((current) =>
      current === (isVendorPositionModeValue(nextVendorPositionMode) ? nextVendorPositionMode : 'ALL')
        ? current
        : isVendorPositionModeValue(nextVendorPositionMode)
          ? nextVendorPositionMode
          : 'ALL'
    );
    setFinanceSearch((current) => (current === nextFinanceSearch ? current : nextFinanceSearch));
    setSelectedVendorSupplierKey((current) => (current === (nextVendorSupplierKey || null) ? current : nextVendorSupplierKey || null));
  }, [location.search]);

  const load = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const isDeskWorkspaceActive = activeFinanceWorkspace === 'desk';
      const isClosingWorkspaceActive = activeFinanceWorkspace === 'closing';
      const isLedgersWorkspaceActive = activeFinanceWorkspace === 'ledgers';
      const isPeriodLockWorkspaceActive = activeFinanceWorkspace === 'period-lock';
      const shouldLoadHeadStructure = financeSetupOpen && canOpenFinanceSetup;
      const shouldLoadLedgers = isLedgersWorkspaceActive && canUseLedgersWorkspace;
      const shouldLoadClosing = isClosingWorkspaceActive && canUseClosingWorkspace;
      const shouldLoadVendorAndPayables =
        shouldLoadLedgers || (isDeskWorkspaceActive && canUseSupplierPaymentDesk);
      const shouldLoadTreasury =
        shouldLoadLedgers || shouldLoadClosing || (isDeskWorkspaceActive && canUseTreasuryDesk);
      const shouldLoadCreditCollections =
        shouldLoadLedgers || (isDeskWorkspaceActive && canUseCustomerPaymentDesk);
      const shouldLoadPeriodLocks =
        (isPeriodLockWorkspaceActive || isClosingWorkspaceActive) &&
        (canManageFinancialPeriods || canUseClosingWorkspace);
      await trackAsyncOperation('finance.load', async () => {
        const [
          headRes,
          txnRes,
          summaryRes,
          closingRes,
          creditSalesRes,
          salePaymentsRes,
          payableRes,
          vendorPositionRes,
          treasuryBalancesRes,
          treasuryMovementsRes,
          treasuryReconciliationRes,
          dailyClosingRegisterRes,
          customerLedgersRes,
          periodLocksRes
        ] = await Promise.all([
          shouldLoadHeadStructure
            ? api.get<AccountHeadRow[]>('/finance/account-heads', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: heads }),
          shouldLoadLedgers
            ? api.get<FinanceTransactionRow[]>('/finance/transactions', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: transactions }),
          api.get<FinanceSummary>('/finance/summary', { params: { shopId: selectedShopId } }),
          shouldLoadClosing
            ? api.get<DailyClosingSummary>('/finance/daily-closing', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: dailyClosing }),
          shouldLoadCreditCollections
            ? api.get<CreditSaleRow[]>('/finance/credit-sales', { params: { shopId: selectedShopId, includeSettled: true } })
            : Promise.resolve({ data: creditSales }),
          shouldLoadCreditCollections
            ? api.get<SalePaymentVoucherRow[]>('/finance/sale-payments', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: salePayments }),
          shouldLoadVendorAndPayables
            ? api.get<PurchasePayableRow[]>('/finance/payables', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: payables }),
          shouldLoadVendorAndPayables
            ? api.get<VendorPositionResponse>('/finance/vendor-positions', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: vendorPosition }),
          shouldLoadTreasury
            ? api.get<TreasuryBalanceSummary>('/finance/treasury-balances', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: treasuryBalances }),
          shouldLoadTreasury
            ? api.get<TreasuryMovementRow[]>('/finance/treasury-movements', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: treasuryMovements }),
          shouldLoadTreasury
            ? api.get<TreasuryReconciliationSummary>('/finance/treasury-reconciliation', {
                params: { shopId: selectedShopId }
              })
            : Promise.resolve({ data: treasuryReconciliation }),
          shouldLoadClosing
            ? api.get<DailyClosingRegisterRow[]>('/finance/daily-closings', { params: { shopId: selectedShopId, limit: 20 } })
            : Promise.resolve({ data: dailyClosingRegister }),
          shouldLoadLedgers
            ? api.get<CustomerLedgerRow[]>('/finance/customer-ledgers', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: customerLedgers }),
          shouldLoadPeriodLocks
            ? api.get<FinancialPeriodLockSummary>('/finance/period-locks', { params: { shopId: selectedShopId } })
            : Promise.resolve({ data: periodLockSummary })
        ]);
        setHeads(headRes.data);
        setTransactions(txnRes.data);
        setSummary(summaryRes.data);
        setDailyClosing(closingRes.data ?? null);
        setCreditSales(creditSalesRes.data);
        setSalePayments(salePaymentsRes.data);
        setPayables(payableRes.data);
        if (vendorPositionRes.data) {
          setVendorPosition(vendorPositionRes.data);
        }
        setTreasuryBalances(treasuryBalancesRes.data);
        setTreasuryMovements(treasuryMovementsRes.data);
        setTreasuryReconciliation(treasuryReconciliationRes.data);
        setDailyClosingRegister(dailyClosingRegisterRes.data);
        setCustomerLedgers(customerLedgersRes.data);
        const normalizedPeriodLockSummary: FinancialPeriodLockSummary = {
          currentMonth: periodLocksRes.data?.currentMonth ?? dayjs().format('YYYY-MM'),
          currentLabel: periodLocksRes.data?.currentLabel ?? dayjs().format('MMM YYYY').toUpperCase(),
          currentStatus: periodLocksRes.data?.currentStatus ?? 'OPEN',
          rows: Array.isArray(periodLocksRes.data?.rows) ? periodLocksRes.data.rows : []
        };
        setPeriodLockSummary(normalizedPeriodLockSummary);
        setSelectedFinancialPeriodMonth((current) =>
          normalizedPeriodLockSummary.rows.some((row) => row.periodKey === current)
            ? current
            : normalizedPeriodLockSummary.currentMonth
        );
        closingForm.setFieldsValue({
          openingAmount: Number(closingRes.data?.openingAmount ?? 0),
          transferToMMM: Number(closingRes.data?.transfers?.toMMM ?? 0),
          transferToMHM: Number(closingRes.data?.transfers?.toMHM ?? 0),
          transferToCashAdmin: Number(closingRes.data?.transfers?.toCashAdmin ?? 0),
          notes: closingRes.data?.notes ?? undefined
        });
        setPageFeedback(null);
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load finance data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    expenseForm.setFieldsValue({ expenseDate: TODAY_INPUT_VALUE });
  }, [expenseForm, selectedShopId]);

  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedShopId) ?? null,
    [selectedShopId, shops]
  );
  const financeAccessSet = useMemo(() => new Set(user?.financeAccess ?? []), [user?.financeAccess]);
  useEffect(() => {
    setClosingDependenciesAcknowledged(false);
  }, [
    selectedShopId,
    dailyClosing?.dependencyCheck?.blockerCount,
    dailyClosing?.dependencyCheck?.warningCount,
    (dailyClosing?.dependencyCheck?.items ?? []).map((item) => `${item.key}:${item.count}`).join('|')
  ]);
  const isSystemAdmin = Boolean(user?.roles.includes('System Admin'));
  const isMainStoreView = selectedShop?.code === 'MAIN';
  const canUseExpenseDesk = isSystemAdmin || financeAccessSet.has('finance-desk-expense');
  const canUseCustomerPaymentDesk = isSystemAdmin || financeAccessSet.has('finance-desk-customer-payment');
  const canUseCustomerAdvanceDesk = isSystemAdmin || financeAccessSet.has('finance-desk-customer-advance');
  const canUseSupplierPaymentDesk = isSystemAdmin || financeAccessSet.has('finance-desk-supplier-payment');
  const canUseTreasuryDesk = isSystemAdmin || financeAccessSet.has('finance-desk-treasury');
  const canManageFinancialPeriods = Boolean(isSystemAdmin || financeAccessSet.has('finance-period-lock-manage'));
  const canReopenFinancialPeriods = isSystemAdmin;
  const canUseClosingWorkspace =
    isSystemAdmin || financeAccessSet.has('finance-closing-workspace') || Boolean(user?.approvalAccess?.includes('daily-closing'));
  const canCreateDailyClosing = isSystemAdmin || financeAccessSet.has('finance-closing-create');
  const canRequestVoucherCancellation = Boolean(
    isSystemAdmin || financeAccessSet.has('finance-voucher-cancellation-request')
  );
  const canUseLedgersWorkspace =
    isSystemAdmin || financeAccessSet.has('finance-ledgers-view') || canRequestVoucherCancellation;
  const canUseAccountHeadSetup = isSystemAdmin || financeAccessSet.has('finance-setup-account-heads');
  const canUseManualVoucherSetup = isSystemAdmin || financeAccessSet.has('finance-setup-manual-voucher-books');
  const canOpenFinanceSetup = isSystemAdmin || canUseAccountHeadSetup || canUseManualVoucherSetup;

  useEffect(() => {
    if (!selectedShopId) {
      setPurchasePayments([]);
      setPurchasePaymentsLoadedShopId(null);
      setPurchasePaymentsLoading(false);
      return;
    }

    if (purchasePaymentsLoadedShopId && purchasePaymentsLoadedShopId !== selectedShopId) {
      setPurchasePayments([]);
      setPurchasePaymentsLoadedShopId(null);
    }
  }, [purchasePaymentsLoadedShopId, selectedShopId]);

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    const shouldLoadPurchasePayments =
      (activeFinanceWorkspace === 'ledgers' && canUseLedgersWorkspace) ||
      (Boolean(selectedVendorSupplierKey) && canUseSupplierPaymentDesk);

    if (!shouldLoadPurchasePayments || purchasePaymentsLoadedShopId === selectedShopId || purchasePaymentsLoading) {
      return;
    }

    let cancelled = false;
    setPurchasePaymentsLoading(true);
    api
      .get<PurchasePaymentVoucherRow[]>('/finance/purchase-payments', { params: { shopId: selectedShopId } })
      .then((response) => {
        if (!cancelled) {
          setPurchasePayments(response.data);
          setPurchasePaymentsLoadedShopId(selectedShopId);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load supplier payment vouchers');
          setPageFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPurchasePaymentsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeFinanceWorkspace,
    canUseLedgersWorkspace,
    canUseSupplierPaymentDesk,
    purchasePaymentsLoadedShopId,
    purchasePaymentsLoading,
    selectedShopId,
    selectedVendorSupplierKey
  ]);

  const currentFinancialPeriodRow = useMemo(
    () => periodLockSummary?.rows.find((row) => row.periodKey === periodLockSummary.currentMonth) ?? null,
    [periodLockSummary]
  );
  const selectedFinancialPeriodRow = useMemo(
    () => periodLockSummary?.rows.find((row) => row.periodKey === selectedFinancialPeriodMonth) ?? null,
    [periodLockSummary, selectedFinancialPeriodMonth]
  );
  const canManageCentralFinanceControls = Boolean(
    isSystemAdmin ||
      (isMainStoreView &&
        (canUseCustomerAdvanceDesk ||
          canUseSupplierPaymentDesk ||
          canUseTreasuryDesk ||
          canUseAccountHeadSetup ||
          canUseManualVoucherSetup))
  );
  const canManageExpensesFromCurrentView = Boolean(canUseExpenseDesk && (isSystemAdmin || isMainStoreView));
  const canManageCrossShopExpenses = canManageExpensesFromCurrentView;
  const showMainStoreFinanceHint = Boolean(
    !isSystemAdmin &&
      !isMainStoreView &&
      (canUseExpenseDesk ||
        canUseCustomerAdvanceDesk ||
        canUseSupplierPaymentDesk ||
        canUseTreasuryDesk ||
        canUseAccountHeadSetup ||
        canUseManualVoucherSetup)
  );
  const treasuryMovementTypeOptions = useMemo(
    () =>
      isSystemAdmin
        ? [
            { value: 'RECEIVE', label: 'Receive Into Treasury' },
            { value: 'TRANSFER', label: 'Transfer Between Treasury Accounts' }
          ]
        : [{ value: 'TRANSFER', label: 'Transfer Between Treasury Accounts' }],
    [isSystemAdmin]
  );
  const customerAdvanceListShopId =
    canUseCustomerAdvanceDesk || canUseLedgersWorkspace || canRequestVoucherCancellation
      ? canManageCentralFinanceControls
        ? managedFinanceShopId || selectedShopId
        : selectedShopId
      : '';

  useEffect(() => {
    void load();
  }, [
    activeFinanceWorkspace,
    canManageFinancialPeriods,
    canOpenFinanceSetup,
    canUseClosingWorkspace,
    canUseCustomerPaymentDesk,
    canUseLedgersWorkspace,
    canUseSupplierPaymentDesk,
    canUseTreasuryDesk,
    financeSetupOpen,
    selectedShopId
  ]);
  const financeScopeShops = useMemo(
    () => (canManageCrossShopExpenses ? financeManageShops : shops),
    [canManageCrossShopExpenses, financeManageShops, shops]
  );
  const expenseShopOptions = useMemo(
    () =>
      financeScopeShops.map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [financeScopeShops]
  );
  const financialPeriodMonthOptions = useMemo(
    () =>
      (periodLockSummary?.rows ?? []).map((row) => ({
        value: row.periodKey,
        label: `${row.label}${row.isCurrentMonth ? ' (CURRENT)' : ''}`
      })),
    [periodLockSummary]
  );
  const expenseTargetShopId = Form.useWatch('expenseShopId', expenseForm) ?? selectedShopId;

  useEffect(() => {
    if (!canManageCrossShopExpenses) {
      setFinanceManageShops([]);
      setFinanceManageShopsLoading(false);
      return;
    }

    let cancelled = false;
    setFinanceManageShopsLoading(true);
    api
      .get<Shop[]>('/shops')
      .then((response) => {
        if (!cancelled) {
          setFinanceManageShops(response.data.filter((shop) => shop.id && shop.name && shop.code));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load shop list for central finance management');
          setPageFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setFinanceManageShopsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCrossShopExpenses]);

  useEffect(() => {
    if (!selectedShopId) {
      setExpenseContext(null);
      return;
    }

    expenseForm.setFieldsValue({
      expenseShopId: canManageCrossShopExpenses ? expenseTargetShopId || selectedShopId : selectedShopId
    });
  }, [canManageCrossShopExpenses, expenseForm, expenseTargetShopId, selectedShopId]);

  useEffect(() => {
    if (!canManageCentralFinanceControls || !selectedShopId) {
      setManagedFinanceShopId('');
      setManagedFinanceContext(null);
      return;
    }

    setManagedFinanceShopId((current) => current || selectedShopId);
  }, [canManageCentralFinanceControls, selectedShopId]);

  useEffect(() => {
    if (!selectedShopId || !canManageExpensesFromCurrentView) {
      setExpenseContext(null);
      return;
    }

    const targetShopId = canManageCrossShopExpenses ? expenseTargetShopId || selectedShopId : selectedShopId;
    let cancelled = false;
    setExpenseContextLoading(true);
    api
      .get<ExpenseContextSummary>('/finance/expense-context', { params: { shopId: targetShopId } })
      .then((response) => {
        if (!cancelled) {
          setExpenseContext(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load expense shop context');
          setExpenseFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setExpenseContextLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCrossShopExpenses, canManageExpensesFromCurrentView, expenseTargetShopId, selectedShopId]);

  useEffect(() => {
    if (!canManageCentralFinanceControls || !managedFinanceShopId) {
      setManagedFinanceContext(null);
      setManagedFinanceContextLoading(false);
      setCustomerAdvanceContext(null);
      setCustomerAdvanceContextLoading(false);
      return;
    }

    let cancelled = false;
    setManagedFinanceContextLoading(true);
    api
      .get<ManagedFinanceContextSummary>('/finance/managed-shop-context', { params: { shopId: managedFinanceShopId } })
      .then((response) => {
        if (!cancelled) {
          setManagedFinanceContext(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load Main Store finance shop context');
          setAccountHeadFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setManagedFinanceContextLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCentralFinanceControls, managedFinanceShopId]);

  useEffect(() => {
    if (!canManageCentralFinanceControls || !managedFinanceShopId) {
      setCustomerAdvanceContext(null);
      setCustomerAdvanceContextLoading(false);
      return;
    }

    let cancelled = false;
    setCustomerAdvanceContextLoading(true);
    api
      .get<CustomerAdvanceContextSummary>('/finance/customer-advance-context', {
        params: { shopId: managedFinanceShopId }
      })
      .then((response) => {
        if (!cancelled) {
          setCustomerAdvanceContext(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load customer advance context');
          setCustomerAdvanceFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCustomerAdvanceContextLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCentralFinanceControls, managedFinanceShopId]);

  useEffect(() => {
    if (!customerAdvanceListShopId) {
      setCustomerAdvances([]);
      return;
    }

    let cancelled = false;
    api
      .get<CustomerAdvancePaymentRow[]>('/finance/customer-advances', { params: { shopId: customerAdvanceListShopId } })
      .then((response) => {
        if (!cancelled) {
          setCustomerAdvances(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load customer advance vouchers');
          setCustomerAdvanceFeedback({ type: 'error', message: detail });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [customerAdvanceListShopId]);

  useEffect(() => {
    if (!managedFinanceContext) {
      return;
    }

    const selectedPayerId = purchasePaymentForm.getFieldValue('payerAccountHeadId');
    if (
      selectedPayerId &&
      !managedFinanceContext.treasuryAccounts.some((account) => account.id === selectedPayerId)
    ) {
      purchasePaymentForm.setFieldsValue({ payerAccountHeadId: undefined });
    }

    const selectedFromId = treasuryMovementForm.getFieldValue('fromAccountHeadId');
    if (
      selectedFromId &&
      !managedFinanceContext.treasuryAccounts.some((account) => account.id === selectedFromId)
    ) {
      treasuryMovementForm.setFieldsValue({ fromAccountHeadId: undefined });
    }

    const selectedToId = treasuryMovementForm.getFieldValue('toAccountHeadId');
    if (
      selectedToId &&
      !managedFinanceContext.treasuryAccounts.some((account) => account.id === selectedToId)
    ) {
      treasuryMovementForm.setFieldsValue({ toAccountHeadId: undefined });
    }

    const selectedPayableId = purchasePaymentForm.getFieldValue('purchaseOrderId');
    if (selectedPayableId && !managedFinanceContext.payables.some((row) => row.id === selectedPayableId)) {
      purchasePaymentForm.setFieldsValue({ purchaseOrderId: undefined });
    }
  }, [managedFinanceContext, purchasePaymentForm, treasuryMovementForm]);

  useEffect(() => {
    salePaymentForm.setFieldsValue({ paymentMethod: 'CASH' });
    customerAdvanceForm.setFieldsValue({ paymentMethod: 'CASH' });
    treasuryMovementForm.setFieldsValue({ movementType: 'TRANSFER' });
  }, [customerAdvanceForm, salePaymentForm, treasuryMovementForm, selectedShopId]);

  useEffect(() => {
    if (!isSystemAdmin && treasuryMovementForm.getFieldValue('movementType') === 'RECEIVE') {
      treasuryMovementForm.setFieldsValue({ movementType: 'TRANSFER' });
    }
  }, [isSystemAdmin, treasuryMovementForm]);

  useEffect(() => {
    if (!selectedShopId) {
      setReceiptVoucherState(null);
      return;
    }

    if (!canUseCustomerPaymentDesk) {
      setReceiptVoucherState(null);
      return;
    }

    setReceiptVoucherStateLoading(true);
    api
      .get<ManualVoucherState>('/finance/manual-voucher-modules/customer_receipt', {
        params: { shopId: selectedShopId }
      })
      .then((response) => {
        setReceiptVoucherState(response.data);
      })
      .catch((error) => {
        const detail = getApiErrorMessage(error, 'Failed to load customer receipt voucher state');
        setSalePaymentFeedback({ type: 'error', message: detail });
      })
      .finally(() => {
        setReceiptVoucherStateLoading(false);
      });
  }, [canUseCustomerPaymentDesk, selectedShopId]);

  useEffect(() => {
    if (!financeSetupOpen || !canOpenFinanceSetup || !isSystemAdmin) {
      return;
    }

    let cancelled = false;
    setSystemAccountMappingsLoading(true);
    api
      .get<SystemAccountMappingRow[]>('/finance/system-account-mappings')
      .then((response) => {
        if (!cancelled) {
          setSystemAccountMappings(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load chart-to-system posting links');
          setAccountHeadFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSystemAccountMappingsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canOpenFinanceSetup, financeSetupOpen, isSystemAdmin]);

  useEffect(() => {
    if (!financeSetupOpen || !isSystemAdmin || !selectedShopId) {
      setIntegrityMonitor(null);
      setIntegrityMonitorLoading(false);
      return;
    }

    let cancelled = false;
    setIntegrityMonitorLoading(true);
    api
      .get<FinanceIntegrityResponse>('/finance/integrity-monitor', {
        params: { shopId: selectedShopId, days: integrityMonitorDays }
      })
      .then((response) => {
        if (!cancelled) {
          setIntegrityMonitor(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load finance integrity monitor');
          setAccountHeadFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIntegrityMonitorLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [financeSetupOpen, integrityMonitorDays, integrityMonitorReloadKey, isSystemAdmin, selectedShopId]);

  useEffect(() => {
    setPageFeedback(null);
    setAccountHeadFeedback(null);
    setManualVoucherFeedback(null);
    setExpenseFeedback(null);
    setSalePaymentFeedback(null);
    setCustomerAdvanceFeedback(null);
    setPurchasePaymentFeedback(null);
    setTreasuryFeedback(null);
    setDailyClosingFeedback(null);
    setExpenseContext(null);
    setCustomerAdvanceContext(null);
    setDailyClosing(null);
    setDailyClosingRegister([]);
    setCustomerAdvances([]);
    setTreasuryBalances(null);
    setTreasuryMovements([]);
    setTreasuryReconciliation(null);
    setPeriodLockSummary(null);
    setSelectedFinancialPeriodMonth(dayjs().format('YYYY-MM'));
    setFinancialPeriodReason('');
    setReceiptVoucherState(null);
    setSelectedVendorSupplierKey(null);
    closingForm.resetFields();
    customerAdvanceForm.resetFields();
    manualVoucherForm.resetFields();
    treasuryMovementForm.resetFields();
    setCustomerLedgerOpen(false);
    setCustomerLedgerDetail(null);
    setCustomerLedgerError(null);
  }, [closingForm, customerAdvanceForm, manualVoucherForm, selectedShopId, treasuryMovementForm]);

  const submitFinancialPeriodAction = async (mode: 'lock' | 'reopen') => {
    if (!selectedShopId || !selectedFinancialPeriodRow) {
      return;
    }

    const reason = financialPeriodReason.trim();
    if (reason.length < 3) {
      const detail = 'Add a short reason before changing the month lock.';
      setPageFeedback({ type: 'warning', message: detail });
      message.warning(detail);
      return;
    }

    const endpoint = mode === 'lock' ? '/finance/period-locks/lock' : '/finance/period-locks/reopen';
    const setter = mode === 'lock' ? setLockingFinancialPeriod : setReopeningFinancialPeriod;
    const successMessage =
      mode === 'lock'
        ? `${selectedFinancialPeriodRow.label} is now locked for ${selectedShop?.name ?? 'the selected shop'}.`
        : `${selectedFinancialPeriodRow.label} has been reopened for ${selectedShop?.name ?? 'the selected shop'}.`;

    setter(true);
    try {
      await api.post(endpoint, {
        shopId: selectedShopId,
        periodMonth: selectedFinancialPeriodRow.periodKey,
        reason
      });
      setFinancialPeriodReason('');
      setPageFeedback({ type: 'success', message: successMessage });
      message.success(mode === 'lock' ? 'Month locked' : 'Month reopened');
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(
        error,
        mode === 'lock' ? 'Failed to lock financial period' : 'Failed to reopen financial period'
      );
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setter(false);
    }
  };

  const filteredTransactions = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return transactions;
    }

    return transactions.filter((txn) =>
      [
        txn.transactionNo,
        txn.transactionDate,
        txn.accountHead?.code,
        txn.accountHead?.name,
        txn.source,
        txn.direction,
        txn.amount,
        txn.description
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [deferredFinanceSearch, transactions]);

  const filteredCreditSales = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return creditSales;
    }

    return creditSales.filter((sale) =>
      [sale.invoiceNo, sale.customer?.businessName, sale.customer?.fullName, sale.pricingMode, sale.netTotal, sale.paidTotal, sale.dueTotal]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [creditSales, deferredFinanceSearch]);

  const filteredSalePayments = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return salePayments;
    }

    return salePayments.filter((payment) =>
      [
        payment.voucherNo,
        payment.manualBookNo,
        payment.manualPageNo,
        payment.sale.invoiceNo,
        payment.sale.customer?.businessName,
        payment.sale.customer?.fullName,
        payment.paymentMethod,
        payment.amount,
        payment.notes
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [deferredFinanceSearch, salePayments]);

  const filteredCustomerAdvances = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return customerAdvances;
    }

    return customerAdvances.filter((advance) =>
      [
        advance.receiptNo,
        advance.manualBookNo,
        advance.manualPageNo,
        advance.customer.code,
        advance.customer.businessName,
        advance.customer.fullName,
        advance.paymentMethod,
        advance.amount,
        advance.notes
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [customerAdvances, deferredFinanceSearch]);

  const filteredVendorPositions = useMemo(() => {
    const baseRows = vendorPosition?.rows ?? [];
    const modeRows = baseRows.filter((row) => {
      if (vendorPositionMode === 'AHL') {
        return row.isAhl;
      }
      if (vendorPositionMode === 'OPEN') {
        return (
          Number(row.payableAmount ?? 0) > 0 ||
          Number(row.supplierCreditAmount ?? 0) > 0 ||
          Number(row.pendingQty ?? 0) > 0 ||
          Number(row.returnedAmount ?? 0) > 0
        );
      }
      return true;
    });

    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    const searchedRows = !searchTerm
      ? modeRows
      : modeRows.filter((row) =>
          [
            row.orderNo,
            row.ahlOrderNo,
            row.supplier.code,
            row.supplier.name,
            row.status,
            row.paymentStatus,
            row.receiveStatus,
            row.paymentMethod,
            row.lastDoNo,
            row.totalAmount,
            row.netAmount,
            row.paidAmount,
            row.payableAmount,
            row.supplierCreditAmount,
            row.pendingQty
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(searchTerm)
        );

    return [...searchedRows].sort((left, right) => {
      const leftPriority =
        (Number(left.pendingQty ?? 0) > 0 ? 3 : 0) +
        (Number(left.payableAmount ?? 0) > 0 ? 2 : 0) +
        (Number(left.supplierCreditAmount ?? 0) > 0 ? 1 : 0);
      const rightPriority =
        (Number(right.pendingQty ?? 0) > 0 ? 3 : 0) +
        (Number(right.payableAmount ?? 0) > 0 ? 2 : 0) +
        (Number(right.supplierCreditAmount ?? 0) > 0 ? 1 : 0);

      if (leftPriority !== rightPriority) {
        return rightPriority - leftPriority;
      }

      const leftDate = new Date(left.submittedAt ?? left.orderDate).getTime();
      const rightDate = new Date(right.submittedAt ?? right.orderDate).getTime();
      return rightDate - leftDate;
    });
  }, [deferredFinanceSearch, vendorPosition, vendorPositionMode]);

  const filteredVendorPositionSummary = useMemo(() => {
    return filteredVendorPositions.reduce<VendorPositionSummary>(
      (summary, row) => {
        summary.orderCount += 1;
        if (row.isAhl) {
          summary.ahlOrders += 1;
        }
        if (Number(row.payableAmount ?? 0) > 0) {
          summary.payableOrders += 1;
        }
        if (Number(row.supplierCreditAmount ?? 0) > 0) {
          summary.creditOrders += 1;
        }
        if (Number(row.pendingQty ?? 0) > 0) {
          summary.pendingReceiptOrders += 1;
        }
        summary.totalAmount += Number(row.totalAmount ?? 0);
        summary.returnedAmount += Number(row.returnedAmount ?? 0);
        summary.netAmount += Number(row.netAmount ?? 0);
        summary.paidAmount += Number(row.paidAmount ?? 0);
        summary.payableAmount += Number(row.payableAmount ?? 0);
        summary.supplierCreditAmount += Number(row.supplierCreditAmount ?? 0);
        summary.orderedQty += Number(row.orderedQty ?? 0);
        summary.receivedQty += Number(row.receivedQty ?? 0);
        summary.returnedQty += Number(row.returnedQty ?? 0);
        summary.netReceivedQty += Number(row.netReceivedQty ?? 0);
        summary.pendingQty += Number(row.pendingQty ?? 0);
        return summary;
      },
      {
        orderCount: 0,
        ahlOrders: 0,
        payableOrders: 0,
        creditOrders: 0,
        pendingReceiptOrders: 0,
        totalAmount: 0,
        returnedAmount: 0,
        netAmount: 0,
        paidAmount: 0,
        payableAmount: 0,
        supplierCreditAmount: 0,
        orderedQty: 0,
        receivedQty: 0,
        returnedQty: 0,
        netReceivedQty: 0,
        pendingQty: 0
      }
    );
  }, [filteredVendorPositions]);

  const filteredVendorSuppliers = useMemo(() => {
    const grouped = new Map<string, VendorPositionSupplierRow>();

    filteredVendorPositions.forEach((row) => {
      const key = vendorPositionSupplierKey(row.supplier);
      const current =
        grouped.get(key) ??
        ({
          key,
          supplierCode: row.supplier.code,
          supplierName: row.supplier.name,
          isAhl: false,
          orderCount: 0,
          ahlOrders: 0,
          payableOrders: 0,
          creditOrders: 0,
          pendingReceiptOrders: 0,
          overdueReceiptOrders: 0,
          highAgingReceiptOrders: 0,
          totalAmount: 0,
          returnedAmount: 0,
          netAmount: 0,
          paidAmount: 0,
          payableAmount: 0,
          supplierCreditAmount: 0,
          orderedQty: 0,
          receivedQty: 0,
          returnedQty: 0,
          netReceivedQty: 0,
          pendingQty: 0,
          latestReceiptDoNo: null,
          latestReceiptAt: null,
          orders: []
        } satisfies VendorPositionSupplierRow);

      current.orderCount += 1;
      current.isAhl = current.isAhl || row.isAhl;
      current.ahlOrders += row.isAhl ? 1 : 0;
      current.payableOrders += Number(row.payableAmount ?? 0) > 0 ? 1 : 0;
      current.creditOrders += Number(row.supplierCreditAmount ?? 0) > 0 ? 1 : 0;
      current.pendingReceiptOrders += Number(row.pendingQty ?? 0) > 0 ? 1 : 0;
      current.totalAmount += Number(row.totalAmount ?? 0);
      current.returnedAmount += Number(row.returnedAmount ?? 0);
      current.netAmount += Number(row.netAmount ?? 0);
      current.paidAmount += Number(row.paidAmount ?? 0);
      current.payableAmount += Number(row.payableAmount ?? 0);
      current.supplierCreditAmount += Number(row.supplierCreditAmount ?? 0);
      current.orderedQty += Number(row.orderedQty ?? 0);
      current.receivedQty += Number(row.receivedQty ?? 0);
      current.returnedQty += Number(row.returnedQty ?? 0);
      current.netReceivedQty += Number(row.netReceivedQty ?? 0);
      current.pendingQty += Number(row.pendingQty ?? 0);
      current.orders.push(row);

      if (Number(row.pendingQty ?? 0) > 0) {
        const ageDays = Math.max(0, dayjs().diff(dayjs(row.submittedAt ?? row.orderDate), 'day'));
        if (ageDays >= 2) {
          current.overdueReceiptOrders += 1;
        }
        if (ageDays >= 7) {
          current.highAgingReceiptOrders += 1;
        }
      }

      const latestKnownReceiptAt = current.latestReceiptAt ? dayjs(current.latestReceiptAt).valueOf() : 0;
      const candidateReceiptAt = row.lastReceivedAt ? dayjs(row.lastReceivedAt).valueOf() : 0;
      if (candidateReceiptAt > latestKnownReceiptAt) {
        current.latestReceiptAt = row.lastReceivedAt ?? null;
        current.latestReceiptDoNo = row.lastDoNo ?? null;
      }

      grouped.set(key, current);
    });

    return [...grouped.values()].sort((left, right) => {
      const leftPriority =
        (left.highAgingReceiptOrders > 0 ? 4 : 0) +
        (left.overdueReceiptOrders > 0 ? 3 : 0) +
        (left.payableAmount > 0 ? 2 : 0) +
        (left.pendingQty > 0 ? 1 : 0);
      const rightPriority =
        (right.highAgingReceiptOrders > 0 ? 4 : 0) +
        (right.overdueReceiptOrders > 0 ? 3 : 0) +
        (right.payableAmount > 0 ? 2 : 0) +
        (right.pendingQty > 0 ? 1 : 0);

      if (leftPriority !== rightPriority) {
        return rightPriority - leftPriority;
      }

      if (left.payableAmount !== right.payableAmount) {
        return right.payableAmount - left.payableAmount;
      }

      if (left.pendingQty !== right.pendingQty) {
        return right.pendingQty - left.pendingQty;
      }

      return compareAlphabetically(left.supplierName, right.supplierName);
    });
  }, [filteredVendorPositions]);

  const selectedVendorSupplier = useMemo(
    () => filteredVendorSuppliers.find((row) => row.key === selectedVendorSupplierKey) ?? null,
    [filteredVendorSuppliers, selectedVendorSupplierKey]
  );

  const selectedVendorSupplierPayments = useMemo(() => {
    if (!selectedVendorSupplier) {
      return [] as PurchasePaymentVoucherRow[];
    }
    const relatedOrderIds = new Set(selectedVendorSupplier.orders.map((order) => order.id));
    return purchasePayments.filter((payment) => {
      const orderId = payment.purchaseOrder?.id;
      return Boolean(orderId && relatedOrderIds.has(orderId));
    });
  }, [purchasePayments, selectedVendorSupplier]);

  const selectedVendorSupplierPaymentSummary = useMemo(() => {
    const activePayments = selectedVendorSupplierPayments.filter((payment) => payment.cancellationStatus !== 'APPROVED');
    const cancelRequestedCount = selectedVendorSupplierPayments.filter((payment) => payment.cancellationStatus === 'REQUESTED').length;
    const cancelledCount = selectedVendorSupplierPayments.filter((payment) => payment.cancellationStatus === 'APPROVED').length;
    return {
      voucherCount: selectedVendorSupplierPayments.length,
      activeVoucherCount: activePayments.length,
      cancelRequestedCount,
      cancelledCount,
      paidAmount: activePayments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0),
      latestPaymentAt: selectedVendorSupplierPayments[0]?.transactionDate ?? null
    };
  }, [selectedVendorSupplierPayments]);

  const selectedSupplierPaymentTrace = useMemo(
    () => selectedVendorSupplierPayments.find((payment) => payment.id === selectedSupplierPaymentTraceId) ?? null,
    [selectedSupplierPaymentTraceId, selectedVendorSupplierPayments]
  );

  const selectedSupplierPaymentTraceTransactions = useMemo(() => {
    if (!selectedSupplierPaymentTrace?.purchaseOrder?.id) {
      return [] as FinanceTransactionRow[];
    }

    return transactions
      .filter(
        (txn) =>
          txn.source === 'PURCHASE' &&
          txn.sourceRefId === selectedSupplierPaymentTrace.purchaseOrder?.id
      )
      .sort((left, right) => {
        const dateDiff = new Date(left.transactionDate).getTime() - new Date(right.transactionDate).getTime();
        if (dateDiff !== 0) {
          return dateDiff;
        }

        return String(left.transactionNo ?? '').localeCompare(String(right.transactionNo ?? ''));
      });
  }, [selectedSupplierPaymentTrace, transactions]);

  const selectedSupplierPaymentTraceSummary = useMemo(
    () =>
      selectedSupplierPaymentTraceTransactions.reduce(
        (acc, txn) => {
          const amount = Number(txn.amount ?? 0);
          if (txn.direction === 'DEBIT') {
            acc.debitTotal += amount;
          } else if (txn.direction === 'CREDIT') {
            acc.creditTotal += amount;
          }
          acc.transactionCount += 1;
          return acc;
        },
        {
          transactionCount: 0,
          debitTotal: 0,
          creditTotal: 0
        }
      ),
    [selectedSupplierPaymentTraceTransactions]
  );

  useEffect(() => {
    if (!selectedVendorSupplierKey) {
      return;
    }

    if (!filteredVendorSuppliers.some((row) => row.key === selectedVendorSupplierKey)) {
      setSelectedVendorSupplierKey(null);
    }
  }, [filteredVendorSuppliers, selectedVendorSupplierKey]);

  useEffect(() => {
    if (!selectedSupplierPaymentTraceId) {
      return;
    }

    if (!selectedVendorSupplierPayments.some((payment) => payment.id === selectedSupplierPaymentTraceId)) {
      setSelectedSupplierPaymentTraceId(null);
    }
  }, [selectedSupplierPaymentTraceId, selectedVendorSupplierPayments]);

  const vendorLedgerCardCount = vendorLedgerView === 'SUPPLIER' ? filteredVendorSuppliers.length : filteredVendorPositionSummary.orderCount;

  const openVendorSupplierDetail = (supplierRow: VendorPositionSupplierRow) => {
    setSelectedVendorSupplierKey(supplierRow.key);
  };

  const openPurchasePosition = (purchaseId: string) => {
    if (typeof window === 'undefined') {
      return;
    }

    window.open(`/purchases?highlightPurchaseId=${encodeURIComponent(purchaseId)}`, '_blank', 'noopener,noreferrer');
  };

  const openSupplierPaymentLedger = (supplierRow: VendorPositionSupplierRow) => {
    setSelectedVendorSupplierKey(null);
    setSelectedSupplierPaymentTraceId(null);
    setActiveFinanceWorkspace('ledgers');
    setVendorLedgerView('SUPPLIER');
    setVendorPositionMode('OPEN');
    setFinanceSearch(supplierRow.supplierName);

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        document.getElementById('finance-supplier-payment-vouchers')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      }, 80);
    }
  };

  const openSupplierPaymentTransactions = (payment: PurchasePaymentVoucherRow) => {
    setSelectedSupplierPaymentTraceId(null);
    setSelectedVendorSupplierKey(null);
    setActiveFinanceWorkspace('ledgers');
    setFinanceSearch(payment.purchaseOrder?.orderNo || payment.transactionNo);

    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        document.getElementById('finance-transactions-ledger')?.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      }, 80);
    }
  };

  const filteredPurchasePayments = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return purchasePayments;
    }

    return purchasePayments.filter((payment) =>
      [
        payment.transactionNo,
        payment.purchaseOrder?.orderNo,
        payment.purchaseOrder?.ahlOrderNo,
        payment.purchaseOrder?.supplier?.name,
        payment.accountHead?.code,
        payment.accountHead?.name,
        payment.amount,
        payment.description
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [deferredFinanceSearch, purchasePayments]);

  const filteredCustomerLedgers = useMemo(() => {
    const searchTerm = deferredFinanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return customerLedgers;
    }

    return customerLedgers.filter((ledger) =>
      [
        ledger.code,
        ledger.businessName,
        ledger.fullName,
        ledger.phone,
        ledger.region,
        ledger.invoiceCount,
        ledger.billedTotal,
        ledger.paidTotal,
        ledger.dueTotal
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [customerLedgers, deferredFinanceSearch]);

  const receivableAccounts = useMemo(() => {
    const grouped = new Map<
      string,
      {
        key: string;
        customerName: string;
        invoiceCount: number;
        netTotal: number;
        paidTotal: number;
        dueTotal: number;
      }
    >();

    for (const sale of filteredCreditSales) {
      const customerKey = sale.customer?.id || customerDisplayName(sale.customer) || sale.invoiceNo;
      const customerName = customerDisplayName(sale.customer);
      const current = grouped.get(customerKey) ?? {
        key: customerKey,
        customerName,
        invoiceCount: 0,
        netTotal: 0,
        paidTotal: 0,
        dueTotal: 0
      };
      current.invoiceCount += 1;
      current.netTotal += Number(sale.netTotal ?? 0);
      current.paidTotal += Number(sale.paidTotal ?? 0);
      current.dueTotal += Number(sale.dueTotal ?? 0);
      grouped.set(customerKey, current);
    }

    return Array.from(grouped.values()).sort((first, second) => second.dueTotal - first.dueTotal);
  }, [filteredCreditSales]);

  const customerOptions = useMemo(
    () =>
      receivableAccounts
        .filter((row) => Number(row.dueTotal ?? 0) > 0)
        .map((row) => ({ value: row.key, label: `${row.customerName} | Due ${money(row.dueTotal)}` })),
    [receivableAccounts]
  );

  const selectedCustomerKey = Form.useWatch('customerKey', salePaymentForm);
  const selectedCreditSaleId = Form.useWatch('saleId', salePaymentForm);
  const selectedAdvanceCustomerId = Form.useWatch('customerId', customerAdvanceForm);
  const selectedVoucherControlShopId = Form.useWatch('shopId', manualVoucherForm);
  const selectedVoucherControlModuleKey = Form.useWatch('moduleKey', manualVoucherForm);
  const creditInvoiceOptions = useMemo(() => {
    const source = selectedCustomerKey
      ? creditSales.filter(
          (sale) =>
            (sale.customer?.id || customerDisplayName(sale.customer) || sale.invoiceNo) === selectedCustomerKey &&
            Number(sale.dueTotal ?? 0) > 0
        )
      : creditSales.filter((sale) => Number(sale.dueTotal ?? 0) > 0);
    return source.map((sale) => ({
      value: sale.id,
      label: `${sale.invoiceNo} - ${customerDisplayName(sale.customer)} | Due ${money(sale.dueTotal)}`
    }));
  }, [creditSales, selectedCustomerKey]);

  useEffect(() => {
    const saleId = salePaymentForm.getFieldValue('saleId');
    if (saleId && !creditInvoiceOptions.some((option) => option.value === saleId)) {
      salePaymentForm.setFieldsValue({ saleId: undefined });
    }
  }, [creditInvoiceOptions, salePaymentForm]);

  const selectedCreditSale = useMemo(
    () => creditSales.find((sale) => sale.id === selectedCreditSaleId) ?? null,
    [creditSales, selectedCreditSaleId]
  );
  const selectedAdvanceCustomer = useMemo(
    () => customerAdvanceContext?.customers.find((customer) => customer.id === selectedAdvanceCustomerId) ?? null,
    [customerAdvanceContext, selectedAdvanceCustomerId]
  );

  const selectedPayableOrderId = Form.useWatch('purchaseOrderId', purchasePaymentForm);
  const selectedPayable = useMemo(
    () => (managedFinanceContext?.payables ?? payables).find((row) => row.id === selectedPayableOrderId) ?? null,
    [managedFinanceContext, payables, selectedPayableOrderId]
  );
  const selectedTreasuryMovementType = Form.useWatch('movementType', treasuryMovementForm);
  const selectedExpensePaidByAccountId = Form.useWatch('paidByAccountHeadId', expenseForm);
  const selectedPurchasePayerAccountId = Form.useWatch('payerAccountHeadId', purchasePaymentForm);
  const selectedTreasuryFromAccountId = Form.useWatch('fromAccountHeadId', treasuryMovementForm);
  const selectedTreasuryToAccountId = Form.useWatch('toAccountHeadId', treasuryMovementForm);
  const watchedOpeningAmount = Number(Form.useWatch('openingAmount', closingForm) ?? dailyClosing?.openingAmount ?? 0);
  const watchedTransferToMMM = Number(Form.useWatch('transferToMMM', closingForm) ?? dailyClosing?.transfers.toMMM ?? 0);
  const watchedTransferToMHM = Number(Form.useWatch('transferToMHM', closingForm) ?? dailyClosing?.transfers.toMHM ?? 0);
  const watchedTransferToCashAdmin = Number(
    Form.useWatch('transferToCashAdmin', closingForm) ?? dailyClosing?.transfers.toCashAdmin ?? 0
  );
  const watchedClosingNotes = String(Form.useWatch('notes', closingForm) ?? dailyClosing?.notes ?? '').trim();
  const closingPreview = roundAmount(watchedOpeningAmount);
  const transferAllocatedPreview = roundAmount(
    watchedTransferToMMM + watchedTransferToMHM + watchedTransferToCashAdmin
  );
  const transferUnallocatedPreview = roundAmount(closingPreview - transferAllocatedPreview);
  const canAdjustOpeningAmount = user?.roles.includes('System Admin') === true;
  const canApproveDailyClosing = user?.roles.includes('System Admin') === true;
  const isDailyClosingLockedForUser = false;
  const hasUnsavedDailyClosingChanges = Boolean(
    dailyClosing &&
      (Math.abs(watchedOpeningAmount - Number(dailyClosing.openingAmount ?? 0)) > 0.009 ||
        Math.abs(watchedTransferToMMM - Number(dailyClosing.transfers.toMMM ?? 0)) > 0.009 ||
        Math.abs(watchedTransferToMHM - Number(dailyClosing.transfers.toMHM ?? 0)) > 0.009 ||
        Math.abs(watchedTransferToCashAdmin - Number(dailyClosing.transfers.toCashAdmin ?? 0)) > 0.009 ||
        watchedClosingNotes !== String(dailyClosing.notes ?? '').trim())
  );
  const pendingDailyClosings = useMemo(
    () => dailyClosingRegister.filter((row) => row.approvalStatus === 'PENDING'),
    [dailyClosingRegister]
  );
  const closingDependencyItems = dailyClosing?.dependencyCheck?.items ?? [];
  const openClosingDependency = (item: NonNullable<DailyClosingSummary['dependencyCheck']>['items'][number]) => {
    if (item.key === 'TREASURY_HANDOVER_PENDING') {
      const queueCard = document.getElementById('daily-closing-approval-queue');
      if (queueCard) {
        queueCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    if (item.openRoute) {
      navigate(item.openRoute);
    }
  };
  const closingDependenciesRequireAcknowledgement = Boolean(
    dailyClosing?.dependencyCheck?.requiresAcknowledgement && closingDependencyItems.length > 0
  );
  const canSubmitDailyClosing = Boolean(
    canCreateDailyClosing &&
      closingPreview >= 0 &&
      transferUnallocatedPreview >= 0 &&
      !isDailyClosingLockedForUser &&
      (!closingDependenciesRequireAcknowledgement || closingDependenciesAcknowledged)
  );
  const latestDailyClosingEntry = useMemo(() => {
    if (dailyClosingRegister.length < 1) {
      return null;
    }

    return [...dailyClosingRegister].sort((first, second) => {
      const firstTime = new Date(first.savedAt ?? first.closingDate).getTime();
      const secondTime = new Date(second.savedAt ?? second.closingDate).getTime();
      return secondTime - firstTime;
    })[0] ?? null;
  }, [dailyClosingRegister]);
  const shouldPrintSavedDailyClosingEntry = Boolean(latestDailyClosingEntry && !hasUnsavedDailyClosingChanges);
  const managedAccountParentOptions = useMemo(
    () =>
      (managedFinanceContext?.heads ?? [])
        .filter((head) => accountHeadHierarchyLevel(head) < 4)
        .sort((first, second) => accountHeadHierarchyPath(first).localeCompare(accountHeadHierarchyPath(second)))
        .map((head) => ({
          value: head.id,
          label: `L${accountHeadHierarchyLevel(head)} · ${accountHeadHierarchyPath(head)}`
        })),
    [managedFinanceContext]
  );
  const treasuryAccountRows = useMemo(
    () =>
      treasuryBalances?.accounts?.map((account) => ({
        ...account,
        balance: Number(account.balance ?? 0)
      })) ?? [],
    [treasuryBalances]
  );
  const expenseHeadOptions = useMemo(
    () =>
      (expenseContext?.heads ?? [])
        .filter((head) => head.type === 'EXPENSE')
        .sort((first, second) => accountHeadHierarchyPath(first).localeCompare(accountHeadHierarchyPath(second)))
        .map((head) => ({
          value: head.id,
          label: `L${accountHeadHierarchyLevel(head)} · ${accountHeadHierarchyPath(head)}`
        })),
    [expenseContext]
  );
  const expenseTreasuryAccounts = useMemo(
    () =>
      (expenseContext?.treasuryAccounts ?? []).map((account) => ({
        ...account,
        balance: Number(account.balance ?? 0)
      })),
    [expenseContext]
  );
  const expenseTreasuryAccountOptions = useMemo(() => {
    const groups = [
      { label: 'Cash Drawer', matcher: (head: TreasuryBalanceAccountRow) => head.code === 'CASH' },
      {
        label: 'Cash Admin',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'CASH_ADMIN' || head.parentAccountHead?.code === 'CASH_ADMIN'
      },
      {
        label: 'MMM Bank / Responsibility',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'MMM' || head.parentAccountHead?.code === 'MMM'
      },
      {
        label: 'MHM Bank / Responsibility',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'MHM' || head.parentAccountHead?.code === 'MHM'
      }
    ];

    return groups
      .map((group) => {
        const options = expenseTreasuryAccounts
          .filter(group.matcher)
          .map((head) => ({
            value: head.id,
            label: balanceOptionLabel(treasuryAccountLabel(head), head.balance)
          }));

        return options.length > 0 ? { label: group.label, options } : null;
      })
      .filter(Boolean) as Array<{ label: string; options: Array<{ value: string; label: string }> }>;
  }, [expenseTreasuryAccounts]);
  const managedTreasuryAccounts = useMemo(
    () =>
      (managedFinanceContext?.treasuryAccounts ?? []).map((account) => ({
        ...account,
        balance: Number(account.balance ?? 0)
      })),
    [managedFinanceContext]
  );
  const managedTreasuryAccountOptions = useMemo(() => {
    const groups = [
      { label: 'Cash Drawer', matcher: (head: TreasuryBalanceAccountRow) => head.code === 'CASH' },
      {
        label: 'Cash Admin',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'CASH_ADMIN' || head.parentAccountHead?.code === 'CASH_ADMIN'
      },
      {
        label: 'MMM Bank / Responsibility',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'MMM' || head.parentAccountHead?.code === 'MMM'
      },
      {
        label: 'MHM Bank / Responsibility',
        matcher: (head: TreasuryBalanceAccountRow) => head.code === 'MHM' || head.parentAccountHead?.code === 'MHM'
      }
    ];

    return groups
      .map((group) => {
        const options = managedTreasuryAccounts
          .filter(group.matcher)
          .map((head) => ({
            value: head.id,
            label: balanceOptionLabel(treasuryAccountLabel(head), head.balance)
          }));

        return options.length > 0 ? { label: group.label, options } : null;
      })
      .filter(Boolean) as Array<{ label: string; options: Array<{ value: string; label: string }> }>;
  }, [managedTreasuryAccounts]);
  const accountHeadStructureRows = useMemo(() => {
    return [...heads].sort((first, second) => {
      return accountHeadHierarchyPath(first).localeCompare(accountHeadHierarchyPath(second));
    });
  }, [heads]);
  const expenseTreasuryBalanceById = useMemo(
    () =>
      new Map(
        expenseTreasuryAccounts.map((account) => [
          account.id,
          {
            label: treasuryAccountLabel(account),
            balance: Number(account.balance ?? 0)
          }
        ])
      ),
    [expenseTreasuryAccounts]
  );
  const managedTreasuryBalanceById = useMemo(
    () =>
      new Map(
        managedTreasuryAccounts.map((account) => [
          account.id,
          {
            label: treasuryAccountLabel(account),
            balance: Number(account.balance ?? 0)
          }
        ])
      ),
    [managedTreasuryAccounts]
  );
  const customerAdvanceCustomerOptions = useMemo(
    () =>
      sortByText(
        customerAdvanceContext?.customers ?? [],
        (customer) => `${customer.code} - ${customer.businessName?.trim() || customer.fullName}${customer.phone ? ` | ${customer.phone}` : ''}`
      ).map((customer) => ({
        value: customer.id,
        label: `${customer.code} - ${customer.businessName?.trim() || customer.fullName}${customer.phone ? ` | ${customer.phone}` : ''}`
      })),
    [customerAdvanceContext]
  );
  const manualVoucherShopOptions = useMemo(
    () =>
      expenseShopOptions.length > 0
        ? expenseShopOptions
        : sortByText(shops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({ value: shop.id, label: `${shop.code} - ${shop.name}` })),
    [expenseShopOptions, shops]
  );

  useEffect(() => {
    const cashAdminHead = (expenseContext?.treasuryAccounts ?? []).find((head) => head.code === 'CASH_ADMIN');
    const mmmHead = (managedFinanceContext?.heads ?? heads).find((head) => head.code === 'MMM');

    if (cashAdminHead && !expenseForm.getFieldValue('paidByAccountHeadId')) {
      expenseForm.setFieldsValue({ paidByAccountHeadId: cashAdminHead.id });
    }

    if (mmmHead && !purchasePaymentForm.getFieldValue('payerAccountHeadId')) {
      purchasePaymentForm.setFieldsValue({ payerAccountHeadId: mmmHead.id });
    }
  }, [expenseContext, expenseForm, heads, managedFinanceContext, purchasePaymentForm]);

  useEffect(() => {
    if (!receiptVoucherState?.initialized) {
      return;
    }

    salePaymentForm.setFieldsValue({
      manualBookNo: receiptVoucherState.nextBookNo ?? undefined,
      manualPageNo: receiptVoucherState.nextPageNo ?? undefined
    });
  }, [receiptVoucherState, salePaymentForm]);

  useEffect(() => {
    if (!customerAdvanceContext?.receiptVoucherState?.initialized) {
      return;
    }

    customerAdvanceForm.setFieldsValue({
      manualBookNo: customerAdvanceContext.receiptVoucherState.nextBookNo ?? undefined,
      manualPageNo: customerAdvanceContext.receiptVoucherState.nextPageNo ?? undefined
    });
  }, [customerAdvanceContext, customerAdvanceForm]);

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    manualVoucherForm.setFieldsValue({
      shopId: selectedVoucherControlShopId || selectedShopId
    });
  }, [manualVoucherForm, selectedShopId, selectedVoucherControlShopId]);

  const openCustomerLedger = async (row: CustomerLedgerRow) => {
    if (!selectedShopId) {
      return;
    }

    setCustomerLedgerOpen(true);
    setCustomerLedgerLoading(true);
    setCustomerLedgerError(null);

    try {
      const response = await api.get<CustomerLedgerDetail>(`/finance/customer-ledgers/${row.customerId}`, {
        params: { shopId: selectedShopId }
      });
      setCustomerLedgerDetail(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load customer ledger');
      setCustomerLedgerError(detail);
      setCustomerLedgerDetail(null);
      message.error(detail);
    } finally {
      setCustomerLedgerLoading(false);
    }
  };

  const openInvoiceView = async (saleId: string) => {
    setInvoiceViewOpen(true);
    setInvoiceViewLoading(true);
    setInvoiceViewError(null);

    try {
      const response = await api.get<InvoiceViewSale>(`/sales/${saleId}`);
      setInvoiceViewTarget(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load invoice details');
      setInvoiceViewError(detail);
      setInvoiceViewTarget(null);
      message.error(detail);
    } finally {
      setInvoiceViewLoading(false);
    }
  };

  const openVoucherCancellationModal = (state: VoucherCancellationState) => {
    setVoucherCancellationState(state);
    setVoucherCancellationReason('');
  };

  const financeOverviewCards = (
    <Row gutter={[12, 12]} className="finance-overview-grid">
      <Col xs={24} sm={12} xl={6}>
        <Card>
          <Statistic title="Total Income" value={summary?.incomeTotal ?? 0} precision={2} />
        </Card>
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <Card>
          <Statistic title="Total Expense" value={summary?.expenseTotal ?? 0} precision={2} />
        </Card>
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <Card>
          <Statistic title="Receivables" value={summary?.receivableTotal ?? 0} precision={2} />
        </Card>
      </Col>
      <Col xs={24} sm={12} xl={6}>
        <Card>
          <Statistic title="Payables" value={summary?.payableTotal ?? 0} precision={2} />
        </Card>
      </Col>
    </Row>
  );

  const financeDeskContent = (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        <Space direction="vertical" size={16} className="finance-section-stack">
          {showMainStoreFinanceHint ? (
            <Alert
              type="info"
              showIcon
              message="Central finance desks open from MAIN store"
              description="This profile can use selected central finance tools, but those controls are intentionally operated from MAIN so treasury and cross-shop posting stay disciplined."
            />
          ) : null}
          {canManageExpensesFromCurrentView ? (
          <Card title="Record Expense">
              <Form
                form={expenseForm}
                layout="vertical"
                onFinish={async (values) => {
                  const amount = Number(values.amount ?? 0);
                  if (amount <= 0) {
                    const detail = 'Amount must be greater than 0.';
                    setExpenseFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    return;
                  }

                  const selectedFundingAccount = expenseTreasuryBalanceById.get(values.paidByAccountHeadId);
                  if (selectedFundingAccount && amount - spendableBalance(selectedFundingAccount.balance) > 0.0001) {
                    const detail = insufficientBalanceMessage(selectedFundingAccount.label, selectedFundingAccount.balance);
                    setExpenseFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    return;
                  }

                  setExpenseFeedback(null);
                  try {
                    const targetShopId = values.expenseShopId ?? selectedShopId;
                    const targetShopLabel = expenseContext?.shop
                      ? `${expenseContext.shop.code} - ${expenseContext.shop.name}`
                      : expenseShopOptions.find((shop) => shop.value === targetShopId)?.label ?? 'selected shop';
                    await api.post('/finance/expenses', {
                      ...values,
                      amount,
                      shopId: targetShopId
                    });
                    message.success('Expense recorded');
                    expenseForm.resetFields();
                    expenseForm.setFieldsValue({
                      expenseShopId: canManageCrossShopExpenses ? targetShopId : undefined,
                      expenseDate: TODAY_INPUT_VALUE,
                      paidByAccountHeadId: (expenseContext?.treasuryAccounts ?? []).find((head) => head.code === 'CASH_ADMIN')?.id
                    });
                    setExpenseFeedback({ type: 'success', message: `Expense saved for ${targetShopLabel}.` });
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to record expense');
                    setExpenseFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                {expenseFeedback ? (
                  <Alert
                    style={{ marginBottom: 12 }}
                    type={expenseFeedback.type}
                    showIcon
                    message={expenseFeedback.message}
                  />
                ) : null}
                {canManageCrossShopExpenses ? (
                  <Form.Item name="expenseShopId" label="Expense For Shop" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      loading={expenseContextLoading || financeManageShopsLoading}
                      options={expenseShopOptions}
                      placeholder="Select shop"
                    />
                  </Form.Item>
                ) : null}
                <Form.Item name="accountHeadId" label="Expense Head" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    loading={expenseContextLoading}
                    options={expenseHeadOptions}
                  />
                </Form.Item>
                <Form.Item name="paidByAccountHeadId" label="Paid From Main Store Cash / Admin Cash" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    loading={expenseContextLoading}
                    options={expenseTreasuryAccountOptions}
                  />
                </Form.Item>
                {selectedExpensePaidByAccountId ? (
                  <Typography.Text type="secondary">
                    Available balance: {money(expenseTreasuryBalanceById.get(selectedExpensePaidByAccountId)?.balance ?? 0)}
                  </Typography.Text>
                ) : null}
                <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
                  <InputNumber min={0.01} style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item name="expenseDate" label="Date" initialValue={TODAY_INPUT_VALUE}>
                  <Input type="date" disabled />
                </Form.Item>
                <Form.Item
                  name="description"
                  label="Description"
                  rules={[{ required: true }]}
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                >
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Button htmlType="submit" block>
                  Save Expense
                </Button>
              </Form>
          </Card>
          ) : null}

          {canUseCustomerPaymentDesk ? (
          <Card title="Receive Customer Payment">
            <Form
              form={salePaymentForm}
              layout="vertical"
              onFinish={async (values) => {
                if (!selectedShopId) {
                  return;
                }

                setPostingSalePayment(true);
                setSalePaymentFeedback(null);
                try {
                  await api.post('/finance/sale-payments', {
                    saleId: values.saleId,
                    paymentMethod: values.paymentMethod,
                    manualBookNo: values.manualBookNo,
                    manualPageNo: values.manualPageNo,
                    amount: values.amount,
                    notes: values.notes,
                    shopId: selectedShopId
                  });
                  message.success('Customer payment voucher posted');
                  const nextManualRef = nextManualVoucherRef(values.manualBookNo, values.manualPageNo);
                  setReceiptVoucherState((current) =>
                    current
                      ? {
                          ...current,
                          initialized: true,
                          nextBookNo: nextManualRef.nextBookNo ?? null,
                          nextPageNo: nextManualRef.nextPageNo ?? null
                        }
                      : current
                  );
                  salePaymentForm.resetFields();
                  salePaymentForm.setFieldsValue({
                    paymentMethod: 'CASH',
                    manualBookNo: nextManualRef.nextBookNo,
                    manualPageNo: nextManualRef.nextPageNo
                  });
                  setSalePaymentFeedback({ type: 'success', message: 'Customer payment voucher posted successfully.' });
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to post customer payment voucher');
                  setSalePaymentFeedback({ type: 'error', message: detail });
                  message.error(detail);
                } finally {
                  setPostingSalePayment(false);
                }
              }}
            >
              {salePaymentFeedback ? (
                <Alert
                  style={{ marginBottom: 12 }}
                  type={salePaymentFeedback.type}
                  showIcon
                  message={salePaymentFeedback.message}
                />
              ) : null}
              <Alert
                style={{ marginBottom: 12 }}
                type={receiptVoucherState?.initialized ? 'info' : 'warning'}
                showIcon
                message={
                  receiptVoucherState?.initialized
                    ? `Next Receipt Ref: B# ${receiptVoucherState.nextBookNo ?? '-'} / P# ${receiptVoucherState.nextPageNo ?? '-'}`
                    : 'Customer receipt book is not initialized'
                }
                description={
                  receiptVoucherState?.initialized
                    ? 'Customer payment vouchers must follow the next manual book/page sequence.'
                    : 'System Admin must assign the next B# and P# before payment vouchers can be posted.'
                }
              />
              <Form.Item name="customerKey" label="Customer Account">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  placeholder="Search customer receivable account"
                  options={customerOptions}
                />
              </Form.Item>
              <Form.Item name="saleId" label="Credit Invoice" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Search invoice or customer"
                  options={creditInvoiceOptions}
                />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="paymentMethod" label="Payment Channel" initialValue="CASH" rules={[{ required: true }]}>
                    <Select
                      options={[
                        { value: 'CASH', label: 'Cash' },
                        { value: 'CARD', label: 'Card' },
                        { value: 'ONLINE_TRANSFER', label: 'Online Transfer' }
                      ]}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
                    <InputNumber min={0.01} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="manualBookNo" label="Manual Book No (B#)" rules={[{ required: true }]}>
                    <InputNumber min={1} max={999} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="manualPageNo" label="Manual Page No (P#)" rules={[{ required: true }]}>
                    <InputNumber min={1} max={999999} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="notes" label="Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                <Input.TextArea rows={3} placeholder="Voucher notes / recovery note" />
              </Form.Item>
              {selectedCreditSale ? (
                <Typography.Text type="secondary">
                  Outstanding Due: {money(selectedCreditSale.dueTotal)} | Paid: {money(selectedCreditSale.paidTotal)}
                </Typography.Text>
              ) : null}
              <Button
                htmlType="submit"
                block
                type="primary"
                loading={postingSalePayment}
                disabled={!receiptVoucherState?.initialized}
                style={{ marginTop: 12 }}
              >
                Save Customer Payment Voucher
              </Button>
            </Form>
          </Card>
          ) : null}
        </Space>
      </Col>

      <Col xs={24} xl={12}>
        <Space direction="vertical" size={16} className="finance-section-stack">
          {canManageCentralFinanceControls && canUseCustomerAdvanceDesk ? (
          <Card title="Receive Customer Advance">
              <Form
                form={customerAdvanceForm}
                layout="vertical"
                onFinish={async (values) => {
                  if (!managedFinanceShopId) {
                    return;
                  }

                  setPostingCustomerAdvance(true);
                  setCustomerAdvanceFeedback(null);
                  try {
                    await api.post('/finance/customer-advances', {
                      shopId: managedFinanceShopId,
                      customerId: values.customerId,
                      paymentMethod: values.paymentMethod,
                      manualBookNo: values.manualBookNo,
                      manualPageNo: values.manualPageNo,
                      amount: values.amount,
                      notes: values.notes
                    });
                    const nextManualRef = nextManualVoucherRef(values.manualBookNo, values.manualPageNo);
                    setCustomerAdvanceContext((current) =>
                      current
                        ? {
                            ...current,
                            receiptVoucherState: {
                              ...current.receiptVoucherState,
                              initialized: true,
                              nextBookNo: nextManualRef.nextBookNo ?? null,
                              nextPageNo: nextManualRef.nextPageNo ?? null
                            }
                          }
                        : current
                    );
                    customerAdvanceForm.resetFields();
                    customerAdvanceForm.setFieldsValue({
                      paymentMethod: 'CASH',
                      manualBookNo: nextManualRef.nextBookNo,
                      manualPageNo: nextManualRef.nextPageNo
                    });
                    setCustomerAdvanceFeedback({
                      type: 'success',
                      message: `Advance receipt saved for ${customerAdvanceContext?.shop.code ?? 'selected shop'}.`
                    });
                    message.success('Customer advance receipt posted');
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to save customer advance receipt');
                    setCustomerAdvanceFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setPostingCustomerAdvance(false);
                  }
                }}
              >
                {customerAdvanceFeedback ? (
                  <Alert
                    style={{ marginBottom: 12 }}
                    type={customerAdvanceFeedback.type}
                    showIcon
                    message={customerAdvanceFeedback.message}
                  />
                ) : null}
                <Alert
                  style={{ marginBottom: 12 }}
                  type={customerAdvanceContext?.receiptVoucherState?.initialized ? 'info' : 'warning'}
                  showIcon
                  message={
                    customerAdvanceContext?.receiptVoucherState?.initialized
                      ? `Next Receipt Ref: B# ${customerAdvanceContext.receiptVoucherState.nextBookNo ?? '-'} / P# ${customerAdvanceContext.receiptVoucherState.nextPageNo ?? '-'}`
                      : 'Customer payment voucher book is not initialized'
                  }
                  description={
                    customerAdvanceContext?.receiptVoucherState?.initialized
                      ? `${customerAdvanceContext?.fundingShop.code ?? 'MAIN'} receipt is used automatically while the advance is posted to the selected shop ledger.`
                      : 'System Admin must assign the next B# and P# before advance receipts can be posted.'
                  }
                />
                <Form.Item label="Advance For Shop">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={managedFinanceShopId || undefined}
                    loading={customerAdvanceContextLoading || financeManageShopsLoading}
                    options={expenseShopOptions}
                    placeholder="Select shop"
                    onChange={setManagedFinanceShopId}
                  />
                </Form.Item>
                <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    loading={customerAdvanceContextLoading}
                    options={customerAdvanceCustomerOptions}
                    placeholder="Search customer"
                  />
                </Form.Item>
                <Row gutter={12}>
                  <Col span={12}>
                    <Form.Item name="paymentMethod" label="Receipt Channel" initialValue="CASH" rules={[{ required: true }]}>
                      <Select
                        options={[
                          { value: 'CASH', label: 'Cash' },
                          { value: 'CARD', label: 'Card' },
                          { value: 'ONLINE_TRANSFER', label: 'Online Transfer' }
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col span={12}>
                    <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
                      <InputNumber min={0.01} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col span={12}>
                    <Form.Item name="manualBookNo" label="Manual Book No (B#)" rules={[{ required: true }]}>
                      <InputNumber min={1} max={999} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col span={12}>
                    <Form.Item name="manualPageNo" label="Manual Page No (P#)" rules={[{ required: true }]}>
                      <InputNumber min={1} max={999999} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
                <Form.Item name="notes" label="Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                  <Input.TextArea rows={3} placeholder="Advance receipt note" />
                </Form.Item>
                {selectedAdvanceCustomer ? (
                  <Typography.Text type="secondary">
                    Advance will post to {selectedAdvanceCustomer.businessName?.trim() || selectedAdvanceCustomer.fullName} and cash will stay in {customerAdvanceContext?.fundingShop.code ?? 'MAIN'}.
                  </Typography.Text>
                ) : null}
                <Button
                  htmlType="submit"
                  block
                  type="primary"
                  loading={postingCustomerAdvance}
                  disabled={!customerAdvanceContext?.receiptVoucherState?.initialized}
                  style={{ marginTop: 12 }}
                >
                  Save Advance Receipt
                </Button>
              </Form>
          </Card>
          ) : null}

          {canManageCentralFinanceControls && canUseSupplierPaymentDesk ? (
          <Card title="Post Supplier Payment">
              <Form
                form={purchasePaymentForm}
                layout="vertical"
                onFinish={async (values) => {
                  if (!managedFinanceShopId) {
                    return;
                  }

                  const amount = Number(values.amount ?? 0);
                  if (amount <= 0) {
                    const detail = 'Amount must be greater than 0.';
                    setPurchasePaymentFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    return;
                  }

                  const selectedFundingAccount = managedTreasuryBalanceById.get(values.payerAccountHeadId);
                  if (selectedFundingAccount && amount - spendableBalance(selectedFundingAccount.balance) > 0.0001) {
                    const detail = insufficientBalanceMessage(selectedFundingAccount.label, selectedFundingAccount.balance);
                    setPurchasePaymentFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    return;
                  }

                  setPostingPurchasePayment(true);
                  setPurchasePaymentFeedback(null);
                  try {
                    const targetShopLabel = managedFinanceContext?.shop
                      ? `${managedFinanceContext.shop.code} - ${managedFinanceContext.shop.name}`
                      : expenseShopOptions.find((shop) => shop.value === managedFinanceShopId)?.label ?? 'selected shop';
                    await api.post('/finance/purchase-payments', {
                      purchaseOrderId: values.purchaseOrderId,
                      payerAccountHeadId: values.payerAccountHeadId,
                      amount,
                      notes: values.notes,
                      shopId: managedFinanceShopId
                    });
                    message.success('Supplier payment voucher posted');
                    purchasePaymentForm.resetFields();
                    purchasePaymentForm.setFieldsValue({
                      payerAccountHeadId: (managedFinanceContext?.heads ?? []).find((head) => head.code === 'MMM')?.id
                    });
                    setPurchasePaymentFeedback({
                      type: 'success',
                      message: `Supplier payment voucher posted successfully for ${targetShopLabel}.`
                    });
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to post supplier payment voucher');
                    setPurchasePaymentFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setPostingPurchasePayment(false);
                  }
                }}
              >
                {purchasePaymentFeedback ? (
                  <Alert
                    style={{ marginBottom: 12 }}
                    type={purchasePaymentFeedback.type}
                    showIcon
                    message={purchasePaymentFeedback.message}
                  />
                ) : null}
                <Form.Item label="Shop">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={managedFinanceShopId || undefined}
                    loading={managedFinanceContextLoading || financeManageShopsLoading}
                    options={expenseShopOptions}
                    placeholder="Select shop"
                    onChange={setManagedFinanceShopId}
                  />
                </Form.Item>
                <Form.Item name="purchaseOrderId" label="Supplier Payable" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="Search order no, AHL, or supplier"
                    loading={managedFinanceContextLoading || financeManageShopsLoading}
                    options={sortByText(
                      managedFinanceContext?.payables ?? [],
                      (row) => `${row.orderNo} | ${row.ahlOrderNo ?? 'No AHL'} | ${row.supplier.name}`
                    ).map((row) => ({
                      value: row.id,
                      label: `${row.orderNo} | ${row.ahlOrderNo ?? 'No AHL'} | ${row.supplier.name} | Net ${money(row.netAmount)} | Payable ${money(row.payableAmount)} | Credit ${money(row.supplierCreditAmount)}`
                    }))}
                  />
                </Form.Item>
                <Row gutter={12}>
                  <Col span={12}>
                    <Form.Item
                      name="payerAccountHeadId"
                      label="Paid By Account"
                      rules={[{ required: true }]}
                    >
                      <Select
                        showSearch
                        optionFilterProp="label"
                        loading={managedFinanceContextLoading}
                        options={managedTreasuryAccountOptions}
                      />
                    </Form.Item>
                    {selectedPurchasePayerAccountId ? (
                      <Typography.Text type="secondary">
                        Available balance: {money(managedTreasuryBalanceById.get(selectedPurchasePayerAccountId)?.balance ?? 0)}
                      </Typography.Text>
                    ) : null}
                  </Col>
                  <Col span={12}>
                    <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
                      <InputNumber min={0.01} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
                <Form.Item name="notes" label="Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                  <Input.TextArea rows={3} placeholder="Supplier payment note" />
                </Form.Item>
                {selectedPayable ? (
                  <Typography.Text type="secondary">
                    Total: {money(selectedPayable.totalAmount)} | Returned: {money(selectedPayable.returnedAmount)} | Net: {money(selectedPayable.netAmount)} | Paid: {money(selectedPayable.paidAmount)} | Payable: {money(selectedPayable.payableAmount)} | Supplier Credit: {money(selectedPayable.supplierCreditAmount)}
                  </Typography.Text>
                ) : null}
                <Button htmlType="submit" block type="primary" loading={postingPurchasePayment} style={{ marginTop: 12 }}>
                  Save Supplier Payment Voucher
                </Button>
              </Form>
          </Card>
          ) : null}

          {canManageCentralFinanceControls && canUseTreasuryDesk ? (
          <Card title="Treasury Receive / Transfer">
              <Form
                form={treasuryMovementForm}
                layout="vertical"
                onFinish={async (values) => {
                  if (!managedFinanceShopId) {
                    return;
                  }

                  const amount = Number(values.amount ?? 0);
                  if (amount <= 0) {
                    const detail = 'Amount must be greater than 0.';
                    setTreasuryFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    return;
                  }

                  if (values.movementType === 'RECEIVE' && !isSystemAdmin) {
                    const detail = 'Only System Admin can record Receive Into Treasury entries.';
                    setTreasuryFeedback({ type: 'error', message: detail });
                    message.error(detail);
                    treasuryMovementForm.setFieldsValue({ movementType: 'TRANSFER' });
                    return;
                  }

                  if (values.movementType === 'TRANSFER') {
                    const sourceAccount = managedTreasuryBalanceById.get(values.fromAccountHeadId);
                    if (sourceAccount && amount - spendableBalance(sourceAccount.balance) > 0.0001) {
                      const detail = insufficientBalanceMessage(sourceAccount.label, sourceAccount.balance);
                      setTreasuryFeedback({ type: 'error', message: detail });
                      message.error(detail);
                      return;
                    }
                  }

                  setPostingTreasuryMovement(true);
                  setTreasuryFeedback(null);
                  try {
                    const targetShopLabel = managedFinanceContext?.shop
                      ? `${managedFinanceContext.shop.code} - ${managedFinanceContext.shop.name}`
                      : expenseShopOptions.find((shop) => shop.value === managedFinanceShopId)?.label ?? 'selected shop';
                    await api.post('/finance/treasury-movements', {
                      ...values,
                      amount,
                      shopId: managedFinanceShopId
                    });
                    message.success('Treasury movement saved');
                    treasuryMovementForm.resetFields();
                    treasuryMovementForm.setFieldsValue({ movementType: 'TRANSFER' });
                    setTreasuryFeedback({ type: 'success', message: `Treasury movement posted successfully for ${targetShopLabel}.` });
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to post treasury movement');
                    setTreasuryFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setPostingTreasuryMovement(false);
                  }
                }}
              >
                {treasuryFeedback ? (
                  <Alert
                    style={{ marginBottom: 12 }}
                    type={treasuryFeedback.type}
                    showIcon
                    message={treasuryFeedback.message}
                  />
                ) : null}
                <Form.Item label="Shop">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={managedFinanceShopId || undefined}
                    loading={managedFinanceContextLoading}
                    options={expenseShopOptions}
                    placeholder="Select shop"
                    onChange={setManagedFinanceShopId}
                  />
                </Form.Item>
                <Form.Item name="movementType" label="Movement Type" initialValue="TRANSFER" rules={[{ required: true }]}>
                  <Select options={treasuryMovementTypeOptions} />
                </Form.Item>
                {selectedTreasuryMovementType === 'TRANSFER' ? (
                  <>
                    <Form.Item name="fromAccountHeadId" label="From Account" rules={[{ required: true }]}>
                      <Select showSearch optionFilterProp="label" loading={managedFinanceContextLoading} options={managedTreasuryAccountOptions} />
                    </Form.Item>
                    {selectedTreasuryFromAccountId ? (
                      <Typography.Text type="secondary">
                        Available balance: {money(managedTreasuryBalanceById.get(selectedTreasuryFromAccountId)?.balance ?? 0)}
                      </Typography.Text>
                    ) : null}
                  </>
                ) : null}
                <Form.Item name="toAccountHeadId" label="To Account" rules={[{ required: true }]}>
                  <Select showSearch optionFilterProp="label" loading={managedFinanceContextLoading} options={managedTreasuryAccountOptions} />
                </Form.Item>
                {selectedTreasuryToAccountId ? (
                  <Typography.Text type="secondary">
                    Current balance: {money(managedTreasuryBalanceById.get(selectedTreasuryToAccountId)?.balance ?? 0)}
                  </Typography.Text>
                ) : null}
                <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
                  <InputNumber min={0.01} precision={2} style={{ width: '100%' }} />
                </Form.Item>
                <Form.Item name="notes" label="Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                  <Input.TextArea rows={3} placeholder="Cash received, bank deposit, inter-account transfer, reconciliation note" />
                </Form.Item>
                <Button htmlType="submit" block type="primary" loading={postingTreasuryMovement}>
                  Save Treasury Movement
                </Button>
              </Form>
          </Card>
          ) : null}
          {!canManageExpensesFromCurrentView &&
          !canUseCustomerPaymentDesk &&
          !(canManageCentralFinanceControls && canUseCustomerAdvanceDesk) &&
          !(canManageCentralFinanceControls && canUseSupplierPaymentDesk) &&
          !(canManageCentralFinanceControls && canUseTreasuryDesk) ? (
            <Alert
              type="info"
              showIcon
              message="No finance desk tools are enabled for this profile"
              description="Use Control Suite to tick the exact finance desks this user should operate, such as Expense Desk, Customer Payment, Supplier Payment, Treasury, or Closing."
            />
          ) : null}
        </Space>
      </Col>
    </Row>
  );

  const financeClosingContent = (
    <Space direction="vertical" size={16} className="finance-section-stack">
      <Card
        title="Daily Service / Sale Closing"
        extra={
          <Space>
            <Typography.Text type="secondary">
              {dailyClosing?.closingDate ? shortDate(dailyClosing.closingDate) : shortDate(new Date().toISOString())}
            </Typography.Text>
            <Button
              onClick={() => {
                if (!selectedShopId) {
                  return;
                }
                if (shouldPrintSavedDailyClosingEntry && latestDailyClosingEntry) {
                  void openPrintDocument(`/finance/daily-closings/${latestDailyClosingEntry.id}/print`);
                  return;
                }
                void openPrintDocument(`/finance/daily-closing/print?shopId=${selectedShopId}`);
              }}
            >
              {shouldPrintSavedDailyClosingEntry ? 'Print Latest Closing Entry' : 'Print Current Closing Preview'}
            </Button>
          </Space>
        }
      >
        {dailyClosingFeedback ? (
          <Alert
            style={{ marginBottom: 12 }}
            type={dailyClosingFeedback.type}
            showIcon
            message={dailyClosingFeedback.message}
          />
        ) : null}
        {(dailyClosing?.pendingApprovalCount ?? 0) > 0 ? (
          <Alert
            style={{ marginBottom: 12 }}
            type="info"
            showIcon
            message={`${dailyClosing?.pendingApprovalCount} closing entr${dailyClosing?.pendingApprovalCount === 1 ? 'y is' : 'ies are'} waiting in the approval queue.`}
            description="Approval is only the receipt / handover confirmation. You can still save new closing entries after this."
          />
        ) : (dailyClosing?.approvedCount ?? 0) > 0 ? (
          <Alert
            style={{ marginBottom: 12 }}
            type="success"
            showIcon
            message={`${dailyClosing?.approvedCount} closing entr${dailyClosing?.approvedCount === 1 ? 'y is' : 'ies are'} approved today.`}
          />
        ) : (dailyClosing?.rejectedCount ?? 0) > 0 ? (
          <Alert
            style={{ marginBottom: 12 }}
            type="warning"
            showIcon
            message={`${dailyClosing?.rejectedCount} closing entr${dailyClosing?.rejectedCount === 1 ? 'y was' : 'ies were'} sent back for revision today.`}
          />
        ) : null}
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          Opening Amount here means the current unadjusted balance available for the next closing entry. Save records one closing entry, and approval later only confirms receipt / handover.
        </Typography.Paragraph>
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Available for New Closing" value={Number(dailyClosing?.openingAmount ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Cash Income" value={Number(dailyClosing?.income.cash ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Card Income" value={Number(dailyClosing?.income.card ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Online Transfer" value={Number(dailyClosing?.income.onlineTransfer ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Total Income" value={Number(dailyClosing?.income.total ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Today Expenses" value={Number(dailyClosing?.expenseTotal ?? 0)} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Closing Amount" value={closingPreview} precision={2} />
            </Card>
          </Col>
          <Col xs={24} sm={12} xl={6}>
            <Card size="small">
              <Statistic title="Petty Cash / Tomorrow Opening" value={transferUnallocatedPreview} precision={2} />
            </Card>
          </Col>
        </Row>

        <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
          <Col xs={24} md={8}>
            <Card size="small">
              <Statistic title="Service Bills Today" value={dailyClosing?.invoiceCounts.service ?? 0} />
            </Card>
          </Col>
          <Col xs={24} md={8}>
            <Card size="small">
              <Statistic title="Sales Bills Today" value={dailyClosing?.invoiceCounts.sale ?? 0} />
            </Card>
          </Col>
          <Col xs={24} md={8}>
            <Card size="small">
              <Statistic title="Invoices Today" value={dailyClosing?.invoiceCounts.total ?? 0} />
            </Card>
          </Col>
        </Row>

        <Card title="Closing Dependency Checker" size="small" style={{ marginTop: 16 }}>
          {closingDependencyItems.length === 0 ? (
            <Alert
              type="success"
              showIcon
              message="No major closing dependencies are open right now."
              description="Billing, return, and handover signals look clean for this shop at the moment."
            />
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Alert
                type={dailyClosing?.dependencyCheck?.blockerCount ? 'warning' : 'info'}
                showIcon
                message={
                  dailyClosing?.dependencyCheck?.blockerCount
                    ? `${dailyClosing.dependencyCheck.blockerCount} blocker${dailyClosing.dependencyCheck.blockerCount === 1 ? '' : 's'} and ${dailyClosing.dependencyCheck.warningCount} warning${dailyClosing.dependencyCheck.warningCount === 1 ? '' : 's'} need review before close.`
                    : `${dailyClosing?.dependencyCheck?.warningCount ?? 0} warning${dailyClosing?.dependencyCheck?.warningCount === 1 ? '' : 's'} should be reviewed before close.`
                }
                description="We won’t silently stop closing here, but we do require an explicit acknowledgement when unresolved dependencies are still open."
              />
              <Row gutter={[12, 12]}>
                {closingDependencyItems.map((item) => (
                  <Col xs={24} md={12} xl={8} key={item.key}>
                    <Card size="small">
                      <Space direction="vertical" size={6} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color={item.severity === 'BLOCKER' ? 'red' : 'gold'}>{item.severity}</Tag>
                          <Typography.Text strong>{item.title}</Typography.Text>
                        </Space>
                        <Typography.Text type="secondary">{item.description}</Typography.Text>
                        <Space wrap size={12}>
                          <Typography.Text>Count {item.count}</Typography.Text>
                          {typeof item.amount === 'number' ? <Typography.Text>Amount {money(item.amount)}</Typography.Text> : null}
                          {typeof item.qty === 'number' ? <Typography.Text>Qty {Number(item.qty).toFixed(2)}</Typography.Text> : null}
                        </Space>
                        {item.refs.length > 0 ? (
                          <Typography.Text type="secondary">Refs: {item.refs.join(', ')}</Typography.Text>
                        ) : null}
                        {item.actionLabel && item.openRoute ? (
                          <div>
                            <Button size="small" onClick={() => openClosingDependency(item)}>
                              {item.actionLabel}
                            </Button>
                          </div>
                        ) : null}
                      </Space>
                    </Card>
                  </Col>
                ))}
              </Row>
              <Checkbox
                checked={closingDependenciesAcknowledged}
                onChange={(event) => setClosingDependenciesAcknowledged(event.target.checked)}
              >
                I have reviewed today&apos;s closing dependencies and still want to record this closing entry.
              </Checkbox>
            </Space>
          )}
        </Card>

        {canCreateDailyClosing ? (
        <Form
          form={closingForm}
          layout="vertical"
          style={{ marginTop: 16 }}
          onFinish={async (values) => {
            if (!selectedShopId) {
              return;
            }

            setSavingDailyClosing(true);
            setDailyClosingFeedback(null);
            try {
              const response = await api.post<DailyClosingSummary>('/finance/daily-closing', {
                shopId: selectedShopId,
                openingAmount: values.openingAmount,
                transferToMMM: values.transferToMMM,
                transferToMHM: values.transferToMHM,
                transferToCashAdmin: values.transferToCashAdmin,
                dependencyAcknowledged: closingDependenciesAcknowledged,
                notes: values.notes
              });
              setDailyClosing(response.data);
              closingForm.setFieldsValue({
                openingAmount: Number(response.data.openingAmount ?? 0),
                transferToMMM: Number(response.data.transfers?.toMMM ?? 0),
                transferToMHM: Number(response.data.transfers?.toMHM ?? 0),
                transferToCashAdmin: Number(response.data.transfers?.toCashAdmin ?? 0),
                notes: response.data.notes ?? undefined
              });
              setDailyClosingFeedback({
                type: 'success',
                message: `Daily closing entry recorded. Approval stays separate in the queue. MMM ${money(values.transferToMMM)}, MHM ${money(values.transferToMHM)}, Cash Admin ${money(values.transferToCashAdmin)}. Remaining available now ${money(response.data.openingAmount)}.`
              });
              message.success('Daily closing saved');
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to save daily closing');
              setDailyClosingFeedback({ type: 'error', message: detail });
              message.error(detail);
            } finally {
              setSavingDailyClosing(false);
            }
          }}
        >
          <Row gutter={12}>
            <Col xs={24} sm={12} lg={6}>
              <Form.Item name="openingAmount" label="Opening Amount" rules={[{ required: true }]}>
                <InputNumber
                  min={0}
                  precision={2}
                  style={{ width: '100%' }}
                  disabled={!canAdjustOpeningAmount || isDailyClosingLockedForUser}
                />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Form.Item name="transferToMMM" label="Transfer to MMM (Primary)" rules={[{ required: true }]}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} disabled={isDailyClosingLockedForUser} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Form.Item name="transferToMHM" label="Transfer to MHM" rules={[{ required: true }]}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} disabled={isDailyClosingLockedForUser} />
              </Form.Item>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Form.Item name="transferToCashAdmin" label="Transfer to Cash Admin" rules={[{ required: true }]}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} disabled={isDailyClosingLockedForUser} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="Closing Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
            <Input.TextArea rows={2} placeholder="Day-end note for MMM / MHM responsibility" disabled={isDailyClosingLockedForUser} />
          </Form.Item>

          <Typography.Paragraph type="secondary" style={{ marginTop: -4, marginBottom: 12 }}>
            Opening amount is the current unadjusted balance left after previous closing entries for today.
            {canAdjustOpeningAmount
              ? ' System Admin can override this value when reconciling old/test data.'
              : ' Only System Admin can adjust this value.'}
            {' Saving one closing entry records it immediately and clears the section for the next entry.'}
          </Typography.Paragraph>

          {closingPreview < 0 ? (
            <Alert
              style={{ marginBottom: 12 }}
              type="error"
              showIcon
              message="Closing amount is negative. Adjust opening amount or review today's expenses and collections."
            />
          ) : null}
          {transferUnallocatedPreview < 0 ? (
            <Alert
              style={{ marginBottom: 12 }}
              type="error"
              showIcon
              message={`MMM + MHM + Cash Admin allocation cannot exceed closing amount. Short by ${money(Math.abs(transferUnallocatedPreview))}.`}
            />
          ) : null}
          {transferUnallocatedPreview > 0.009 ? (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              showIcon
              message={`Petty cash balance to carry forward: ${money(transferUnallocatedPreview)}`}
            />
          ) : null}

          <Descriptions bordered size="small" column={2} style={{ marginBottom: 12 }}>
            <Descriptions.Item label="Previous Closing">
              {dailyClosing?.previousClosingAmount == null ? '-' : money(dailyClosing.previousClosingAmount)}
            </Descriptions.Item>
            <Descriptions.Item label="System Opening (Petty Cash)">
              {money(dailyClosing?.systemOpeningAmount ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Entries Saved Today">
              {dailyClosing?.entryCountToday ?? 0}
            </Descriptions.Item>
            <Descriptions.Item label="Already Recorded Today">
              {money(dailyClosing?.todayRecordedTotal ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Pending Approval Entries">
              {dailyClosing?.pendingApprovalCount ?? 0}
            </Descriptions.Item>
            <Descriptions.Item label="Approved Entries Today">
              {dailyClosing?.approvedCount ?? 0}
            </Descriptions.Item>
            <Descriptions.Item label="Last Entry Saved At">
              {dailyClosing?.savedAt ? dayjs(dailyClosing.savedAt).format('DD MMM YYYY, hh:mm:ss A') : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Last Saved By">
              {dailyClosing?.createdByName || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Allocated to MMM">{money(watchedTransferToMMM)}</Descriptions.Item>
            <Descriptions.Item label="Allocated to MHM">{money(watchedTransferToMHM)}</Descriptions.Item>
            <Descriptions.Item label="Allocated to Cash Admin">{money(watchedTransferToCashAdmin)}</Descriptions.Item>
            <Descriptions.Item label="Allocated Total">{money(transferAllocatedPreview)}</Descriptions.Item>
            <Descriptions.Item label="Petty Cash Balance">{money(transferUnallocatedPreview)}</Descriptions.Item>
            <Descriptions.Item label="MMM Responsibility Balance">
              {money(dailyClosing?.majorHeadBalances.mmm ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="MHM Responsibility Balance">
              {money(dailyClosing?.majorHeadBalances.mhm ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Cash Admin Balance">
              {money(dailyClosing?.majorHeadBalances.cashAdmin ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Cash Drawer Balance">
              {money(dailyClosing?.majorHeadBalances.cashDrawer ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Major Head Total">
              {money(dailyClosing?.majorHeadBalances.total ?? 0)}
            </Descriptions.Item>
            <Descriptions.Item label="Total Tracked Treasury">
              {money(dailyClosing?.majorHeadBalances.totalTracked ?? 0)}
            </Descriptions.Item>
          </Descriptions>

          <Row gutter={12} style={{ marginBottom: 12 }}>
            <Col xs={24} sm={12} xl={6}>
              <Card size="small">
                <Statistic title="Supplier Payments by MMM Today" value={Number(dailyClosing?.supplierPaymentsToday.mmm ?? 0)} precision={2} />
              </Card>
            </Col>
            <Col xs={24} sm={12} xl={6}>
              <Card size="small">
                <Statistic title="Supplier Payments by MHM Today" value={Number(dailyClosing?.supplierPaymentsToday.mhm ?? 0)} precision={2} />
              </Card>
            </Col>
            <Col xs={24} sm={12} xl={6}>
              <Card size="small">
                <Statistic title="Supplier Payments by Cash Admin" value={Number(dailyClosing?.supplierPaymentsToday.cashAdmin ?? 0)} precision={2} />
              </Card>
            </Col>
            <Col xs={24} sm={12} xl={6}>
              <Card size="small">
                <Statistic title="Supplier Payments by Cash Today" value={Number(dailyClosing?.supplierPaymentsToday.cash ?? 0)} precision={2} />
              </Card>
            </Col>
          </Row>

          <Space>
            <Button
              htmlType="submit"
              type="primary"
              loading={savingDailyClosing}
              disabled={!canSubmitDailyClosing}
            >
              Save Daily Closing
            </Button>
          </Space>
        </Form>
        ) : (
          <Alert
            style={{ marginTop: 16 }}
            type="info"
            showIcon
            message="This profile can review closing activity but cannot create daily closing entries."
            description="If you want this person to record daily closings, enable `Closing Create` in Control Suite."
          />
        )}
      </Card>

      {canApproveDailyClosing ? (
        <Card
          id="daily-closing-approval-queue"
          title="Daily Closing Approval Queue"
          extra={
            <Typography.Text type="secondary">
              Approval confirms receipt / handover. Pending closings can still be revised before approval.
            </Typography.Text>
          }
        >
          {pendingDailyClosings.length === 0 ? (
            <Alert type="success" showIcon message="No daily closings are waiting for approval in this shop." />
          ) : (
            <Table
              rowKey="id"
              size="small"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 300 }}
              dataSource={pendingDailyClosings}
              columns={[
                {
                  title: 'Date',
                  render: (_, row: DailyClosingRegisterRow) => shortDate(row.closingDate)
                },
                {
                  title: 'Saved By',
                  render: (_, row: DailyClosingRegisterRow) => row.createdByName || '-'
                },
                {
                  title: 'Closing',
                  render: (_, row: DailyClosingRegisterRow) => money(row.closingAmount)
                },
                {
                  title: 'MMM / MHM / Cash Admin',
                  render: (_, row: DailyClosingRegisterRow) =>
                    `${money(row.transferToMMM)} / ${money(row.transferToMHM)} / ${money(row.transferToCashAdmin)}`
                },
                {
                  title: 'Petty Cash',
                  render: (_, row: DailyClosingRegisterRow) => money(row.pettyCashBalance)
                },
                {
                  title: 'Saved At',
                  render: (_, row: DailyClosingRegisterRow) =>
                    row.savedAt ? dayjs(row.savedAt).format('DD MMM YYYY, hh:mm:ss A') : '-'
                },
                {
                  title: 'Actions',
                  render: (_, row: DailyClosingRegisterRow) => (
                    <Space wrap>
                      <Button
                        size="small"
                        onClick={() => void openPrintDocument(`/finance/daily-closings/${row.id}/print`)}
                      >
                        Print
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        loading={approvingDailyClosingId === row.id}
                        onClick={() => {
                          setDailyClosingReviewNotes('');
                          setDailyClosingReviewState({ row, decision: 'APPROVE' });
                        }}
                      >
                        Approve Receipt
                      </Button>
                      <Button
                        size="small"
                        danger
                        loading={approvingDailyClosingId === row.id}
                        onClick={() => {
                          setDailyClosingReviewNotes(row.reviewNotes ?? '');
                          setDailyClosingReviewState({ row, decision: 'REJECT' });
                        }}
                      >
                        Send Back
                      </Button>
                    </Space>
                  )
                }
              ]}
            />
          )}
        </Card>
      ) : null}

      {canManageCentralFinanceControls || canUseLedgersWorkspace || canUseClosingWorkspace ? (
        <>
          <Card
            title="Treasury Balances"
            extra={
              <Space>
                <Button size="small" onClick={() => void openPrintDocument(`/finance/treasury-balances/print?shopId=${selectedShopId}`)}>
                  Print Balance Sheet
                </Button>
                <Button size="small" onClick={() => void openPrintDocument(`/finance/treasury-reconciliation/print?shopId=${selectedShopId}`)}>
                  Print Reconciliation
                </Button>
              </Space>
            }
          >
            <Row gutter={[12, 12]}>
              <Col xs={24} sm={12} xl={6}>
                <Card size="small">
                  <Statistic title="Cash Drawer" value={Number(treasuryBalances?.groups.cashDrawer ?? 0)} precision={2} />
                </Card>
              </Col>
              <Col xs={24} sm={12} xl={6}>
                <Card size="small">
                  <Statistic title="Cash Admin In Hand" value={Number(treasuryBalances?.groups.cashAdmin ?? 0)} precision={2} />
                </Card>
              </Col>
              <Col xs={24} sm={12} xl={6}>
                <Card size="small">
                  <Statistic title="MMM Bank / Group" value={Number(treasuryBalances?.groups.mmm ?? 0)} precision={2} />
                </Card>
              </Col>
              <Col xs={24} sm={12} xl={6}>
                <Card size="small">
                  <Statistic title="MHM Bank / Group" value={Number(treasuryBalances?.groups.mhm ?? 0)} precision={2} />
                </Card>
              </Col>
            </Row>
            <Descriptions bordered size="small" column={2} style={{ marginTop: 12, marginBottom: 12 }}>
              <Descriptions.Item label="Major Head Total">
                {money(treasuryBalances?.groups.totalMajor ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Total Tracked Treasury">
                {money(treasuryBalances?.groups.totalTracked ?? 0)}
              </Descriptions.Item>
            </Descriptions>
            <Table
              rowKey="id"
              dataSource={treasuryAccountRows}
              virtual
              scroll={{ x: 'max-content', y: 260 }}
              pagination={{ pageSize: 8 }}
              columns={[
                { title: 'Account', render: (_, row: TreasuryBalanceAccountRow) => treasuryAccountLabel(row) },
                {
                  title: 'Group',
                  render: (_, row: TreasuryBalanceAccountRow) =>
                    row.groupCode === 'CASH'
                      ? 'Cash Drawer'
                      : row.groupCode === 'CASH_ADMIN'
                        ? 'Cash Admin'
                        : row.groupCode || '-'
                },
                { title: 'Balance', render: (_, row: TreasuryBalanceAccountRow) => money(row.balance) }
              ]}
            />
          </Card>

          <Card title="Treasury Reconciliation">
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              This report shows how tracked balances are built: day-end closing allocation, operating receipts,
              direct treasury receives, internal transfers, supplier payments, expenses, and other outflows.
            </Typography.Paragraph>
            <Descriptions bordered size="small" column={2} style={{ marginBottom: 12 }}>
              <Descriptions.Item label="As Of">
                {treasuryReconciliation?.asOf ? dayjs(treasuryReconciliation.asOf).format('DD MMM YYYY, hh:mm:ss A') : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Current Total Balance">
                {money(treasuryReconciliation?.summary.balance ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Closing Allocation In">
                {money(treasuryReconciliation?.summary.closingAllocation ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Operating In">
                {money(treasuryReconciliation?.summary.operatingIn ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Direct Receive">
                {money(treasuryReconciliation?.summary.directReceive ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Transfer In">
                {money(treasuryReconciliation?.summary.transferIn ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Transfer Out">
                {money(treasuryReconciliation?.summary.transferOut ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Supplier Payments">
                {money(treasuryReconciliation?.summary.supplierPayments ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Expenses">
                {money(treasuryReconciliation?.summary.expenses ?? 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Other Out">
                {money(treasuryReconciliation?.summary.otherOut ?? 0)}
              </Descriptions.Item>
            </Descriptions>
            <Table
              rowKey="accountId"
              dataSource={treasuryReconciliation?.rows ?? []}
              virtual
              scroll={{ x: 'max-content', y: 280 }}
              pagination={{ pageSize: 8 }}
              columns={[
                {
                  title: 'Account',
                  render: (_, row: TreasuryReconciliationRow) => treasuryAccountLabel(row)
                },
                {
                  title: 'Group',
                  render: (_, row: TreasuryReconciliationRow) =>
                    row.groupCode === 'CASH'
                      ? 'Cash Drawer'
                      : row.groupCode === 'CASH_ADMIN'
                        ? 'Cash Admin'
                        : row.groupCode || '-'
                },
                { title: 'Closing Alloc.', render: (_, row) => money(row.closingAllocation) },
                { title: 'Operating In', render: (_, row) => money(row.operatingIn) },
                { title: 'Direct Receive', render: (_, row) => money(row.directReceive) },
                { title: 'Transfer In', render: (_, row) => money(row.transferIn) },
                { title: 'Transfer Out', render: (_, row) => money(row.transferOut) },
                { title: 'Supplier Pay', render: (_, row) => money(row.supplierPayments) },
                { title: 'Expense', render: (_, row) => money(row.expenses) },
                { title: 'Other Out', render: (_, row) => money(row.otherOut) },
                { title: 'Balance', render: (_, row) => money(row.balance) }
              ]}
            />
          </Card>

          <Card title="Treasury Movement Register">
            <Table
              rowKey="id"
              dataSource={treasuryMovements}
              virtual
              scroll={{ x: 'max-content', y: 300 }}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: 'Movement No', dataIndex: 'movementNo' },
                { title: 'Type', dataIndex: 'movementType' },
                { title: 'Date', render: (_, row: TreasuryMovementRow) => shortDate(row.movementDate) },
                { title: 'From', render: (_, row: TreasuryMovementRow) => treasuryAccountLabel(row.fromAccountHead) },
                { title: 'To', render: (_, row: TreasuryMovementRow) => treasuryAccountLabel(row.toAccountHead) },
                { title: 'Amount', render: (_, row: TreasuryMovementRow) => money(row.amount) },
                { title: 'Notes', dataIndex: 'notes' },
                {
                  title: 'Print',
                  render: (_, row: TreasuryMovementRow) => (
                    <Button size="small" onClick={() => void openPrintDocument(`/finance/treasury-movements/${row.id}/print`)}>
                      Print Voucher
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </>
      ) : null}
    </Space>
  );

  const financeLedgerContent = (
    <Space direction="vertical" size={16} className="finance-section-stack">
      <Card
        title="Financial Transactions"
        id="finance-transactions-ledger"
        extra={
          <Input.Search
            allowClear
            placeholder="Search txn no, customer, supplier, invoice, order, amount..."
            value={financeSearch}
            onChange={(event) => setFinanceSearch(event.target.value)}
            style={{ width: 360 }}
          />
        }
      >
        <Table
          rowKey="id"
          dataSource={filteredTransactions}
          virtual
          scroll={{ x: 'max-content', y: 320 }}
          columns={[
            { title: 'Txn No', dataIndex: 'transactionNo' },
            { title: 'Date', render: (_, row) => shortDate(row.transactionDate) },
            { title: 'Head', render: (_, row) => row.accountHead?.name || '-' },
            { title: 'Source', dataIndex: 'source' },
            { title: 'Direction', dataIndex: 'direction' },
            { title: 'Amount', render: (_, row) => money(row.amount) },
            { title: 'Description', dataIndex: 'description' }
          ]}
        />
      </Card>

      <Card
        title={`Customer Ledgers (${customerLedgers.length})`}
        extra={
          <Button size="small" onClick={() => void openPrintDocument(`/finance/customer-ledgers-summary/print?shopId=${selectedShopId}`)}>
            Print Credit Ledger Summary
          </Button>
        }
      >
        <Table
          rowKey="customerId"
          dataSource={filteredCustomerLedgers}
          virtual
          scroll={{ x: 'max-content', y: 320 }}
          pagination={{ pageSize: 8 }}
          columns={[
            {
              title: 'Business Name',
              render: (_, row: CustomerLedgerRow) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text strong>{row.businessName || row.fullName}</Typography.Text>
                  <Typography.Text type="secondary">
                    {row.code} | {row.phone}
                  </Typography.Text>
                </Space>
              )
            },
            {
              title: 'Contact',
              render: (_, row: CustomerLedgerRow) => (
                <Space direction="vertical" size={0}>
                  <Typography.Text>{row.fullName}</Typography.Text>
                  <Typography.Text type="secondary">{row.region || '-'}</Typography.Text>
                </Space>
              )
            },
            { title: 'Last Date', render: (_, row: CustomerLedgerRow) => shortDate(row.lastActivityDate) },
            { title: 'Opening', render: (_, row) => money(row.openingBalance) },
            { title: 'Debit', render: (_, row) => money(row.debitTotal) },
            { title: 'Credit', render: (_, row) => money(row.creditTotal) },
            {
              title: 'Closing',
              render: (_, row) => `${money(row.closingBalance ?? row.dueTotal)} ${row.balanceSide ?? ''}`.trim()
            },
            {
              title: 'Due',
              render: (_, row) => money(row.dueTotal)
            },
            {
              title: 'Action',
              render: (_, row: CustomerLedgerRow) => (
                <Button size="small" onClick={() => void openCustomerLedger(row)}>
                  View Ledger
                </Button>
              )
            }
          ]}
        />
      </Card>

      <Card title="Credit Sale Ledger">
        <Table
          rowKey="id"
          dataSource={filteredCreditSales}
          virtual
          scroll={{ x: 'max-content', y: 320 }}
          pagination={{ pageSize: 6 }}
          columns={[
            { title: 'Invoice', dataIndex: 'invoiceNo' },
            {
              title: 'Credit Voucher Ref',
              render: (_, row) =>
                row.manualBookNo && row.manualPageNo ? `B# ${row.manualBookNo} / P# ${row.manualPageNo}` : '-'
            },
            { title: 'Business Name', render: (_, row) => customerDisplayName(row.customer) },
            { title: 'Date', render: (_, row) => shortDate(row.saleDate) },
            { title: 'Price Tier', render: (_, row) => row.pricingMode ?? 'RETAIL' },
            { title: 'Net', render: (_, row) => money(row.netTotal) },
            { title: 'Paid', render: (_, row) => money(row.paidTotal) },
            { title: 'Due', render: (_, row) => money(row.dueTotal) },
            {
              title: 'Actions',
              width: 240,
              render: (_, row) => (
                <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                  <Button size="small" onClick={() => void openInvoiceView(row.id)}>
                    View
                  </Button>
                  <Button size="small" onClick={() => void openPrintDocument(`/sales/${row.id}/print`)}>
                    Print Bill
                  </Button>
                </Space>
              )
            }
          ]}
        />
      </Card>

      <Card
        title={`Vendor / AHL Position Ledger (${vendorLedgerCardCount} ${vendorLedgerView === 'SUPPLIER' ? 'suppliers' : 'orders'})`}
        extra={
          <Space wrap>
            <Select
              size="small"
              value={vendorLedgerView}
              style={{ width: 180 }}
              onChange={setVendorLedgerView}
              options={[
                { value: 'SUPPLIER', label: 'Supplier Summary' },
                { value: 'ORDER', label: 'Order View' }
              ]}
            />
            <Select
              size="small"
              value={vendorPositionMode}
              style={{ width: 180 }}
              onChange={setVendorPositionMode}
              options={[
                { value: 'AHL', label: 'AHL Only' },
                { value: 'ALL', label: 'All Vendors' },
                { value: 'OPEN', label: 'Open Exposure Only' }
              ]}
            />
          </Space>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic
                title={vendorLedgerView === 'SUPPLIER' ? 'Suppliers' : 'Net Purchase'}
                value={vendorLedgerView === 'SUPPLIER' ? filteredVendorSuppliers.length : filteredVendorPositionSummary.netAmount}
                precision={vendorLedgerView === 'SUPPLIER' ? 0 : 2}
              />
            </Card>
          </Col>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic title="Paid" value={filteredVendorPositionSummary.paidAmount} precision={2} />
            </Card>
          </Col>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic title="Payable" value={filteredVendorPositionSummary.payableAmount} precision={2} />
            </Card>
          </Col>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic title="Supplier Credit" value={filteredVendorPositionSummary.supplierCreditAmount} precision={2} />
            </Card>
          </Col>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic title="Parts Receivable Qty" value={filteredVendorPositionSummary.pendingQty} precision={2} />
            </Card>
          </Col>
          <Col xs={24} md={8} xl={4}>
            <Card size="small">
              <Statistic
                title="Overdue Receipt Orders"
                value={filteredVendorSuppliers.reduce((sum, row) => sum + row.overdueReceiptOrders, 0)}
              />
            </Card>
          </Col>
        </Row>
        {vendorLedgerView === 'SUPPLIER' ? (
          <Table
            rowKey="key"
            dataSource={filteredVendorSuppliers}
            virtual
            scroll={{ x: 'max-content', y: 360 }}
            pagination={{ pageSize: 8 }}
            columns={[
              {
                title: 'Vendor',
                render: (_, row: VendorPositionSupplierRow) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{`${row.supplierCode} - ${row.supplierName}`}</Typography.Text>
                    <Space size={6} wrap>
                      {row.isAhl ? <Tag color="blue">AHL Exposure</Tag> : null}
                      {row.highAgingReceiptOrders > 0 ? <Tag color="red">High Aging</Tag> : null}
                      {row.overdueReceiptOrders > 0 && row.highAgingReceiptOrders === 0 ? <Tag color="orange">Overdue Receipts</Tag> : null}
                    </Space>
                  </Space>
                )
              },
              {
                title: 'Order Load',
                render: (_, row: VendorPositionSupplierRow) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text>{row.orderCount} orders</Typography.Text>
                    <Typography.Text type="secondary">
                      Payable {row.payableOrders} | Pending receive {row.pendingReceiptOrders}
                    </Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Receipt Risk',
                render: (_, row: VendorPositionSupplierRow) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text>{Number(row.pendingQty ?? 0).toFixed(2)} qty pending</Typography.Text>
                    <Typography.Text type="secondary">
                      Overdue {row.overdueReceiptOrders} | 7d+ {row.highAgingReceiptOrders}
                    </Typography.Text>
                  </Space>
                )
              },
              { title: 'Net Purchase', render: (_, row: VendorPositionSupplierRow) => money(row.netAmount) },
              { title: 'Paid', render: (_, row: VendorPositionSupplierRow) => money(row.paidAmount) },
              { title: 'Payable', render: (_, row: VendorPositionSupplierRow) => money(row.payableAmount) },
              { title: 'Supplier Credit', render: (_, row: VendorPositionSupplierRow) => money(row.supplierCreditAmount) },
              {
                title: 'Latest Receipt',
                render: (_, row: VendorPositionSupplierRow) =>
                  row.latestReceiptDoNo ? (
                    <Space direction="vertical" size={0}>
                      <Typography.Text>{row.latestReceiptDoNo}</Typography.Text>
                      <Typography.Text type="secondary">{shortDate(row.latestReceiptAt)}</Typography.Text>
                    </Space>
                  ) : (
                    '-'
                  )
              },
              {
                title: 'Actions',
                render: (_, row: VendorPositionSupplierRow) => (
                  <Button size="small" onClick={() => openVendorSupplierDetail(row)}>
                    View Summary
                  </Button>
                )
              }
            ]}
          />
        ) : (
          <Table
            rowKey="id"
            dataSource={filteredVendorPositions}
            virtual
            scroll={{ x: 'max-content', y: 360 }}
            pagination={{ pageSize: 8 }}
            columns={[
              {
                title: 'Order',
                render: (_, row: VendorPositionRow) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.orderNo}</Typography.Text>
                    <Typography.Text type="secondary">{shortDate(row.submittedAt ?? row.orderDate)}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Vendor',
                render: (_, row: VendorPositionRow) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text>{`${row.supplier.code} - ${row.supplier.name}`}</Typography.Text>
                    <Space size={6} wrap>
                      {row.isAhl ? <Tag color="blue">AHL</Tag> : null}
                      {row.ahlOrderNo ? <Tag>{row.ahlOrderNo}</Tag> : null}
                    </Space>
                  </Space>
                )
              },
              { title: 'PO Status', dataIndex: 'status' },
              {
                title: 'Receive Status',
                render: (_, row: VendorPositionRow) => (
                  <Tag color={purchaseReceiveStatusColor(row.receiveStatus)}>
                    {purchaseReceiveStatusLabel(row.receiveStatus)}
                  </Tag>
                )
              },
              { title: 'Payment Status', dataIndex: 'paymentStatus' },
              { title: 'Ordered Qty', render: (_, row: VendorPositionRow) => Number(row.orderedQty ?? 0).toFixed(2) },
              { title: 'Received Qty', render: (_, row: VendorPositionRow) => Number(row.receivedQty ?? 0).toFixed(2) },
              { title: 'Pending Qty', render: (_, row: VendorPositionRow) => Number(row.pendingQty ?? 0).toFixed(2) },
              { title: 'Net Purchase', render: (_, row: VendorPositionRow) => money(row.netAmount) },
              { title: 'Paid', render: (_, row: VendorPositionRow) => money(row.paidAmount) },
              { title: 'Payable', render: (_, row: VendorPositionRow) => money(row.payableAmount) },
              { title: 'Supplier Credit', render: (_, row: VendorPositionRow) => money(row.supplierCreditAmount) },
              {
                title: 'Latest Receipt',
                render: (_, row: VendorPositionRow) =>
                  row.lastDoNo ? (
                    <Space direction="vertical" size={0}>
                      <Typography.Text>{row.lastDoNo}</Typography.Text>
                      <Typography.Text type="secondary">{shortDate(row.lastReceivedAt)}</Typography.Text>
                    </Space>
                  ) : (
                    '-'
                  )
              },
              {
                title: 'Actions',
                render: (_, row: VendorPositionRow) => (
                  <Button
                    size="small"
                    onClick={() =>
                      openVendorSupplierDetail({
                        ...(filteredVendorSuppliers.find(
                          (entry) => entry.key === vendorPositionSupplierKey(row.supplier)
                        ) ?? {
                          key: vendorPositionSupplierKey(row.supplier),
                          supplierCode: row.supplier.code,
                          supplierName: row.supplier.name,
                          isAhl: row.isAhl,
                          orderCount: 1,
                          ahlOrders: row.isAhl ? 1 : 0,
                          payableOrders: Number(row.payableAmount ?? 0) > 0 ? 1 : 0,
                          creditOrders: Number(row.supplierCreditAmount ?? 0) > 0 ? 1 : 0,
                          pendingReceiptOrders: Number(row.pendingQty ?? 0) > 0 ? 1 : 0,
                          overdueReceiptOrders: 0,
                          highAgingReceiptOrders: 0,
                          totalAmount: Number(row.totalAmount ?? 0),
                          returnedAmount: Number(row.returnedAmount ?? 0),
                          netAmount: Number(row.netAmount ?? 0),
                          paidAmount: Number(row.paidAmount ?? 0),
                          payableAmount: Number(row.payableAmount ?? 0),
                          supplierCreditAmount: Number(row.supplierCreditAmount ?? 0),
                          orderedQty: Number(row.orderedQty ?? 0),
                          receivedQty: Number(row.receivedQty ?? 0),
                          returnedQty: Number(row.returnedQty ?? 0),
                          netReceivedQty: Number(row.netReceivedQty ?? 0),
                          pendingQty: Number(row.pendingQty ?? 0),
                          latestReceiptDoNo: row.lastDoNo ?? null,
                          latestReceiptAt: row.lastReceivedAt ?? null,
                          orders: [row]
                        })
                      })
                    }
                  >
                    Supplier Summary
                  </Button>
                )
              }
            ]}
          />
        )}
      </Card>

      <Card title="Customer Payment Vouchers">
        <Table
          rowKey="id"
          dataSource={filteredSalePayments}
          virtual
          scroll={{ x: 'max-content', y: 320 }}
          pagination={{ pageSize: 6 }}
          columns={[
            { title: 'Voucher No', dataIndex: 'voucherNo' },
            {
              title: 'Manual Ref',
              render: (_, row) =>
                row.manualBookNo && row.manualPageNo ? `B# ${row.manualBookNo} / P# ${row.manualPageNo}` : '-'
            },
            { title: 'Invoice', render: (_, row) => row.sale.invoiceNo },
            { title: 'Business Name', render: (_, row) => customerDisplayName(row.sale.customer) },
            { title: 'Date', render: (_, row) => shortDate(row.paymentDate) },
            { title: 'Payment Channel', render: (_, row) => paymentChannelLabel(row.paymentMethod) },
            { title: 'Amount', render: (_, row) => money(row.amount) },
            {
              title: 'Status',
              render: (_, row) => (
                <Tag color={voucherCancellationStatusColor(row.cancellationStatus)}>
                  {voucherCancellationStatusLabel(row.cancellationStatus)}
                </Tag>
              )
            },
            { title: 'Notes', dataIndex: 'notes' },
            {
              title: 'Actions',
              render: (_, row) => (
                <Space wrap size={8}>
                  <Button size="small" onClick={() => void openInvoiceView(row.sale.id)}>
                    View Invoice
                  </Button>
                  <Button size="small" onClick={() => void openPrintDocument(`/finance/sale-payments/${row.id}/print`)}>
                    Print Voucher
                  </Button>
                  {canRequestVoucherCancellation ? (
                    <Button
                      size="small"
                      danger
                      disabled={row.cancellationStatus === 'REQUESTED' || row.cancellationStatus === 'APPROVED'}
                      onClick={() =>
                        openVoucherCancellationModal({
                          voucherId: row.id,
                          voucherNo: row.voucherNo,
                          voucherType: 'CUSTOMER_PAYMENT',
                          shopId: selectedShopId || ''
                        })
                      }
                    >
                      Request Cancel
                    </Button>
                  ) : null}
                </Space>
              )
            }
          ]}
        />
      </Card>

      {canUseLedgersWorkspace || canUseCustomerAdvanceDesk || canRequestVoucherCancellation ? (
        <Card
          title={`Customer Advance Vouchers${
            managedFinanceContext?.shop ? ` - ${managedFinanceContext.shop.code} - ${managedFinanceContext.shop.name}` : ''
          }`}
        >
          <Table
            rowKey="id"
            dataSource={filteredCustomerAdvances}
            virtual
            scroll={{ x: 'max-content', y: 320 }}
            pagination={{ pageSize: 6 }}
            columns={[
              { title: 'Receipt No', dataIndex: 'receiptNo' },
              {
                title: 'Manual Ref',
                render: (_, row) => `B# ${row.manualBookNo} / P# ${row.manualPageNo}`
              },
              {
                title: 'Customer',
                render: (_, row) => `${row.customer.code} - ${row.customer.businessName?.trim() || row.customer.fullName}`
              },
              { title: 'Date', render: (_, row) => shortDate(row.paymentDate) },
              { title: 'Receipt Channel', render: (_, row) => paymentChannelLabel(row.paymentMethod) },
              {
                title: 'Received Into',
                render: (_, row) => `${row.receivedIntoAccountHead.code} - ${row.receivedIntoAccountHead.name}`
              },
              { title: 'Amount', render: (_, row) => money(row.amount) },
              {
                title: 'Status',
                render: (_, row) => (
                  <Tag color={voucherCancellationStatusColor(row.cancellationStatus)}>
                    {voucherCancellationStatusLabel(row.cancellationStatus)}
                  </Tag>
                )
              },
              { title: 'Notes', dataIndex: 'notes' },
              {
                title: 'Actions',
                render: (_, row) => (
                  <Space wrap size={8}>
                    <Button size="small" onClick={() => void openPrintDocument(`/finance/customer-advances/${row.id}/print`)}>
                      Print Receipt
                    </Button>
                    {canRequestVoucherCancellation ? (
                      <Button
                        size="small"
                        danger
                        disabled={row.cancellationStatus === 'REQUESTED' || row.cancellationStatus === 'APPROVED'}
                        onClick={() =>
                          openVoucherCancellationModal({
                            voucherId: row.id,
                            voucherNo: row.receiptNo,
                            voucherType: 'CUSTOMER_ADVANCE',
                            shopId: customerAdvanceListShopId || ''
                          })
                        }
                      >
                        Request Cancel
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Card>
      ) : null}

      {canUseLedgersWorkspace || canUseSupplierPaymentDesk || canRequestVoucherCancellation ? (
        <Card id="finance-supplier-payment-vouchers" title="Supplier Payment Vouchers">
          <Table
            rowKey="id"
            dataSource={filteredPurchasePayments}
            virtual
            scroll={{ x: 'max-content', y: 320 }}
            pagination={{ pageSize: 6 }}
            columns={[
              { title: 'Voucher No', dataIndex: 'transactionNo' },
              { title: 'Order No', render: (_, row) => row.purchaseOrder?.orderNo ?? '-' },
              { title: 'AHL Order No', render: (_, row) => row.purchaseOrder?.ahlOrderNo ?? '-' },
              { title: 'Supplier', render: (_, row) => row.purchaseOrder?.supplier?.name ?? '-' },
              { title: 'Date', render: (_, row) => shortDate(row.transactionDate) },
              { title: 'Paid By', render: (_, row) => treasuryAccountLabel(row.accountHead) },
              { title: 'Amount', render: (_, row) => money(row.amount) },
              {
                title: 'Status',
                render: (_, row) => (
                  <Tag color={voucherCancellationStatusColor(row.cancellationStatus)}>
                    {voucherCancellationStatusLabel(row.cancellationStatus)}
                  </Tag>
                )
              },
              {
                title: 'Actions',
                render: (_, row) => (
                  <Space wrap size={8}>
                    <Button size="small" onClick={() => void openPrintDocument(`/purchases/payment-vouchers/${row.id}/print`)}>
                      Print Voucher
                    </Button>
                    {canRequestVoucherCancellation ? (
                      <Button
                        size="small"
                        danger
                        disabled={row.cancellationStatus === 'REQUESTED' || row.cancellationStatus === 'APPROVED'}
                        onClick={() =>
                          openVoucherCancellationModal({
                            voucherId: row.id,
                            voucherNo: row.transactionNo,
                            voucherType: 'SUPPLIER_PAYMENT',
                            shopId: selectedShopId || ''
                          })
                        }
                      >
                        Request Cancel
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Card>
      ) : null}
    </Space>
  );

  const financeWorkspaceItems = [
    {
      key: 'period-lock',
      label: (
        <Space size={6}>
          <span>Period Lock</span>
          {currentFinancialPeriodRow?.status === 'LOCKED' ? <Tag color="red">Current month locked</Tag> : null}
        </Space>
      ),
      children: (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type={currentFinancialPeriodRow?.status === 'LOCKED' ? 'warning' : 'info'}
            showIcon
            message={
              currentFinancialPeriodRow?.status === 'LOCKED'
                ? `${periodLockSummary?.currentLabel ?? 'Current month'} is locked for ${selectedShop?.name ?? 'this shop'}`
                : `Month close is open for ${selectedShop?.name ?? 'this shop'}`
            }
            description={
              currentFinancialPeriodRow?.status === 'LOCKED'
                ? 'Finance posting stays frozen for this shop and month until System Admin reopens it. Viewing and print access remain available.'
                : 'Use month close when you need to freeze finance posting for a shop after review.'
            }
          />
          <Row gutter={[16, 16]}>
            <Col xs={24} md={8}>
              <Card>
                <Statistic title="Current Month" value={periodLockSummary?.currentLabel ?? '-'} />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card>
                <Statistic
                  title="Current Status"
                  value={currentFinancialPeriodRow?.status === 'LOCKED' ? 'Locked' : 'Open'}
                  valueStyle={{ color: currentFinancialPeriodRow?.status === 'LOCKED' ? '#cf1322' : '#3f8600' }}
                />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card>
                <Statistic title="Tracked Months" value={periodLockSummary?.rows.length ?? 0} />
              </Card>
            </Col>
          </Row>
          <Card title="Month Close Control">
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Row gutter={[16, 16]}>
                <Col xs={24} md={8}>
                  <Typography.Text strong>Period Month</Typography.Text>
                  <Select
                    style={{ width: '100%', marginTop: 8 }}
                    options={financialPeriodMonthOptions}
                    value={selectedFinancialPeriodMonth}
                    onChange={setSelectedFinancialPeriodMonth}
                    disabled={!canManageFinancialPeriods}
                  />
                </Col>
                <Col xs={24} md={16}>
                  <Typography.Text strong>Reason</Typography.Text>
                  <Input.TextArea
                    rows={3}
                    style={{ marginTop: 8 }}
                    value={financialPeriodReason}
                    onChange={(event) => setFinancialPeriodReason(toUppercaseValue(event.target.value))}
                    placeholder={
                      selectedFinancialPeriodRow?.status === 'LOCKED'
                        ? 'Why should this month be reopened?'
                        : 'Why should this month be locked?'
                    }
                    disabled={!canManageFinancialPeriods}
                  />
                </Col>
              </Row>
              <Space wrap>
                <Button
                  type="primary"
                  danger
                  loading={lockingFinancialPeriod}
                  disabled={
                    !canManageFinancialPeriods ||
                    !selectedFinancialPeriodRow ||
                    selectedFinancialPeriodRow.status === 'LOCKED' ||
                    financialPeriodReason.trim().length < 3
                  }
                  onClick={() => void submitFinancialPeriodAction('lock')}
                >
                  Lock Month
                </Button>
                <Button
                  loading={reopeningFinancialPeriod}
                  disabled={
                    !canReopenFinancialPeriods ||
                    !selectedFinancialPeriodRow ||
                    selectedFinancialPeriodRow.status !== 'LOCKED' ||
                    financialPeriodReason.trim().length < 3
                  }
                  onClick={() => void submitFinancialPeriodAction('reopen')}
                >
                  Reopen Month
                </Button>
              </Space>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                `Lock Month` freezes finance posting for the selected month and shop. `Reopen Month` is reserved for
                System Admin, so month changes stay controlled and traceable.
              </Typography.Paragraph>
            </Space>
          </Card>
          <Card title="Recent Period Status">
            <Table
              rowKey="periodKey"
              size="small"
              pagination={false}
              dataSource={periodLockSummary?.rows ?? []}
              scroll={{ x: 'max-content' }}
              columns={[
                {
                  title: 'Month',
                  render: (_, row: FinancialPeriodLockRow) => (
                    <Space size={8}>
                      <Typography.Text strong>{row.label}</Typography.Text>
                      {row.isCurrentMonth ? <Tag color="blue">Current</Tag> : null}
                    </Space>
                  )
                },
                {
                  title: 'Status',
                  render: (_, row: FinancialPeriodLockRow) => (
                    <Tag color={row.status === 'LOCKED' ? 'red' : 'green'}>{row.status}</Tag>
                  )
                },
                {
                  title: 'Locked Detail',
                  render: (_, row: FinancialPeriodLockRow) =>
                    row.lockedAt ? (
                      <Space direction="vertical" size={0}>
                        <Typography.Text>{row.lockedByName || 'System'}</Typography.Text>
                        <Typography.Text type="secondary">
                          {dayjs(row.lockedAt).format('DD MMM YYYY, hh:mm A')}
                        </Typography.Text>
                      </Space>
                    ) : (
                      <Typography.Text type="secondary">-</Typography.Text>
                    )
                },
                {
                  title: 'Reason',
                  render: (_, row: FinancialPeriodLockRow) =>
                    row.status === 'LOCKED'
                      ? row.lockedReason || row.notes || '-'
                      : row.reopenReason || row.lockedReason || row.notes || '-'
                }
              ]}
            />
          </Card>
        </Space>
      )
    },
    {
      key: 'desk',
      label: 'Desk',
      children: financeDeskContent
    },
    {
      key: 'closing',
      label: (
        <Space size={6}>
          <span>Closing & Treasury</span>
          {pendingDailyClosings.length > 0 ? <Tag color="gold">{pendingDailyClosings.length} pending</Tag> : null}
        </Space>
      ),
      children: financeClosingContent
    },
    {
      key: 'ledgers',
      label: 'Ledgers & Vouchers',
      children: financeLedgerContent
    }
  ].filter((item) => {
    if (item.key === 'period-lock') {
      return canManageFinancialPeriods;
    }
    if (item.key === 'desk') {
      return true;
    }
    if (item.key === 'closing') {
      return canUseClosingWorkspace;
    }
    if (item.key === 'ledgers') {
      return canUseLedgersWorkspace;
    }
    return true;
  });

  useEffect(() => {
    if (financeWorkspaceItems.length < 1) {
      return;
    }

    if (!financeWorkspaceItems.some((item) => item.key === activeFinanceWorkspace)) {
      setActiveFinanceWorkspace(financeWorkspaceItems[0].key as FinanceWorkspaceKey);
    }
  }, [activeFinanceWorkspace, financeWorkspaceItems]);

  const handleCreateAccountHead = async (values: Record<string, unknown>) => {
    setAccountHeadFeedback(null);
    try {
      const targetShopId = managedFinanceShopId || selectedShopId;
      const targetShopLabel =
        managedFinanceContext?.shop
          ? `${managedFinanceContext.shop.code} - ${managedFinanceContext.shop.name}`
          : expenseShopOptions.find((shop) => shop.value === targetShopId)?.label ?? 'selected shop';
      await api.post('/finance/account-heads', {
        ...values,
        shopId: targetShopId
      });
      message.success('Account head created');
      headForm.resetFields();
      setAccountHeadFeedback({ type: 'success', message: `Account head created successfully for ${targetShopLabel}.` });
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create account head');
      setAccountHeadFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const handleSaveManualVoucherSequence = async (values: Record<string, unknown>) => {
    try {
      setManualVoucherFeedback(null);
      const moduleKey = String(values.moduleKey ?? '');
      const shopId = String(values.shopId ?? '');
      const moduleLabel = manualVoucherModuleLabel(moduleKey);
      const response = await api.put<ManualVoucherState>(`/finance/manual-voucher-modules/${moduleKey}`, {
        shopId,
        manualBookNo: values.manualBookNo,
        manualPageNo: values.manualPageNo
      });
      message.success(`${moduleLabel} updated`);
      if (moduleKey === 'customer_receipt' && shopId === selectedShopId) {
        setReceiptVoucherState(response.data);
        salePaymentForm.setFieldsValue({
          manualBookNo: response.data.nextBookNo ?? undefined,
          manualPageNo: response.data.nextPageNo ?? undefined
        });
      }
      if (moduleKey === 'customer_receipt' && shopId === managedFinanceShopId) {
        setCustomerAdvanceContext((current) =>
          current
            ? {
                ...current,
                receiptVoucherState: response.data
              }
            : current
        );
        customerAdvanceForm.setFieldsValue({
          manualBookNo: response.data.nextBookNo ?? undefined,
          manualPageNo: response.data.nextPageNo ?? undefined
        });
      }
      setManualVoucherFeedback({
        type: 'success',
        message: `${moduleLabel} is now set to B# ${response.data.nextBookNo ?? '-'} / P# ${response.data.nextPageNo ?? '-'}`
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update manual voucher book');
      setManualVoucherFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  return (
    <>
      <div className="finance-page-header">
        <div className="finance-page-header__copy">
          <Typography.Title level={3}>Accounts & Finance</Typography.Title>
          <Typography.Text type="secondary">
            Keep cash, vouchers, closings, and ledgers under one disciplined workspace.
          </Typography.Text>
        </div>
        {canOpenFinanceSetup ? (
          <div className="finance-page-header__actions">
            <Button type="primary" onClick={() => setFinanceSetupOpen(true)}>
              Open Finance Setup
            </Button>
          </div>
        ) : null}
      </div>
      {pageFeedback || currentFinancialPeriodRow?.status === 'LOCKED' ? (
        <div className="finance-page-alerts">
          {pageFeedback ? (
            <Alert type={pageFeedback.type} showIcon message={pageFeedback.message} />
          ) : null}
          {currentFinancialPeriodRow?.status === 'LOCKED' ? (
            <Alert
              type="warning"
              showIcon
              message={`${periodLockSummary?.currentLabel ?? 'Current month'} is locked for ${selectedShop?.name ?? 'this shop'}`}
              description="Posting is frozen until the month is reopened."
            />
          ) : null}
        </div>
      ) : null}
      {financeSetupOpen ? (
        <Suspense
          fallback={
            <Modal open title="Finance Setup" width={1460} className="finance-setup-modal" footer={null} onCancel={() => setFinanceSetupOpen(false)}>
              <div className="finance-setup-layout">
                <Card className="finance-setup-panel finance-setup-review-panel">
                  <Typography.Text type="secondary">Loading finance setup tools...</Typography.Text>
                </Card>
              </div>
            </Modal>
          }
        >
          <LazyFinanceSetupModal
            open={financeSetupOpen}
            onCancel={() => setFinanceSetupOpen(false)}
            canUseAccountHeadSetup={canUseAccountHeadSetup}
            canUseManualVoucherSetup={canUseManualVoucherSetup}
            canAdjustOpeningAmount={canAdjustOpeningAmount}
            isSystemAdmin={isSystemAdmin}
            managedFinanceShopId={managedFinanceShopId}
            onManagedFinanceShopIdChange={setManagedFinanceShopId}
            managedFinanceContextLoading={managedFinanceContextLoading}
            financeManageShopsLoading={financeManageShopsLoading}
            expenseShopOptions={expenseShopOptions}
            headForm={headForm}
            accountHeadFeedback={accountHeadFeedback}
            managedAccountParentOptions={managedAccountParentOptions}
            onCreateAccountHead={handleCreateAccountHead}
            manualVoucherForm={manualVoucherForm}
            manualVoucherFeedback={manualVoucherFeedback}
            onSaveManualVoucherSequence={handleSaveManualVoucherSequence}
            manualVoucherShopOptions={manualVoucherShopOptions}
            selectedVoucherControlModuleKey={selectedVoucherControlModuleKey}
            selectedVoucherControlShopId={selectedVoucherControlShopId}
            selectedShopId={selectedShopId}
            receiptVoucherState={receiptVoucherState}
            accountHeadStructureRows={accountHeadStructureRows}
            systemAccountMappingsLoading={systemAccountMappingsLoading}
            systemAccountMappings={systemAccountMappings}
            canShowIntegrityMonitor={isSystemAdmin}
            integrityMonitorDays={integrityMonitorDays}
            onIntegrityMonitorDaysChange={setIntegrityMonitorDays}
            onRefreshIntegrityMonitor={() => setIntegrityMonitorReloadKey((current) => current + 1)}
            integrityMonitorLoading={integrityMonitorLoading}
            integrityMonitor={integrityMonitor}
            selectedShopName={selectedShop?.name}
          />
        </Suspense>
      ) : null}
      {financeOverviewCards}

      <Card className="finance-workspace-card" style={{ marginTop: 16 }}>
        <Typography.Paragraph type="secondary" className="finance-workspace-copy">
          Use one lane at a time: desk work, closing, or ledgers.
        </Typography.Paragraph>
        {financeWorkspaceItems.length > 0 ? (
          <Tabs
            className="finance-workspace-tabs"
            activeKey={activeFinanceWorkspace}
            items={financeWorkspaceItems}
            onChange={(nextKey) => setActiveFinanceWorkspace(nextKey as FinanceWorkspaceKey)}
          />
        ) : (
          <Alert
            type="info"
            showIcon
            message="No finance workspace is enabled for this profile"
            description="Use Control Suite to enable the exact finance lanes this profile should open."
          />
        )}
      </Card>

      {dailyClosingReviewState ? (
        <Suspense
          fallback={
            <Modal open title="Review Daily Closing" footer={null} onCancel={() => setDailyClosingReviewState(null)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading daily closing review...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceDailyClosingReviewModal
            open={Boolean(dailyClosingReviewState)}
            decision={dailyClosingReviewState.decision}
            loading={Boolean(approvingDailyClosingId === dailyClosingReviewState.row.id)}
            closingDateLabel={shortDate(dailyClosingReviewState.row.closingDate)}
            savedByName={dailyClosingReviewState.row.createdByName || '-'}
            closingAmountLabel={money(dailyClosingReviewState.row.closingAmount)}
            transferSummaryLabel={`${money(dailyClosingReviewState.row.transferToMMM)} / ${money(
              dailyClosingReviewState.row.transferToMHM
            )} / ${money(dailyClosingReviewState.row.transferToCashAdmin)}`}
            pettyCashLabel={money(dailyClosingReviewState.row.pettyCashBalance)}
            notes={dailyClosingReviewNotes}
            onNotesChange={setDailyClosingReviewNotes}
            onClose={() => {
              setDailyClosingReviewState(null);
              setDailyClosingReviewNotes('');
            }}
            onSubmit={() => {
              void (async () => {
                if (!selectedShopId || !dailyClosingReviewState) {
                  return;
                }

                const trimmedNotes = dailyClosingReviewNotes.trim();
                if (dailyClosingReviewState.decision === 'REJECT' && trimmedNotes.length < 3) {
                  const detail = 'Add a short note before sending this daily closing back for revision.';
                  setDailyClosingFeedback({ type: 'warning', message: detail });
                  message.warning(detail);
                  return;
                }

                setApprovingDailyClosingId(dailyClosingReviewState.row.id);
                try {
                  await api.post(`/finance/daily-closing/${dailyClosingReviewState.row.id}/review`, {
                    shopId: selectedShopId,
                    decision: dailyClosingReviewState.decision,
                    reviewNotes: trimmedNotes || undefined
                  });
                  const detail =
                    dailyClosingReviewState.decision === 'APPROVE'
                      ? `Daily closing approved for ${shortDate(dailyClosingReviewState.row.closingDate)}. Receipt / handover is now confirmed.`
                      : `Daily closing for ${shortDate(dailyClosingReviewState.row.closingDate)} was sent back for revision.`;
                  setDailyClosingFeedback({ type: 'success', message: detail });
                  message.success(dailyClosingReviewState.decision === 'APPROVE' ? 'Daily closing approved' : 'Daily closing sent back');
                  setDailyClosingReviewState(null);
                  setDailyClosingReviewNotes('');
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(
                    error,
                    dailyClosingReviewState.decision === 'APPROVE'
                      ? 'Failed to approve daily closing'
                      : 'Failed to send daily closing back'
                  );
                  setDailyClosingFeedback({ type: 'error', message: detail });
                  message.error(detail);
                } finally {
                  setApprovingDailyClosingId(null);
                }
              })();
            }}
          />
        </Suspense>
      ) : null}

      {voucherCancellationState ? (
        <Suspense
          fallback={
            <Modal open title="Request Voucher Cancellation" footer={null} onCancel={() => setVoucherCancellationState(null)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading voucher request...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceVoucherCancellationRequestModal
            open={Boolean(voucherCancellationState)}
            voucherNo={voucherCancellationState?.voucherNo ?? ''}
            loading={submittingVoucherCancellation}
            reason={voucherCancellationReason}
            onReasonChange={setVoucherCancellationReason}
            onClose={() => {
              setVoucherCancellationState(null);
              setVoucherCancellationReason('');
            }}
            onSubmit={() => {
              void (async () => {
                if (!voucherCancellationState) {
                  return;
                }

                const reason = voucherCancellationReason.trim();
                if (reason.length < 5) {
                  const detail = 'Add a short reason before requesting voucher cancellation.';
                  setPageFeedback({ type: 'error', message: detail });
                  message.error(detail);
                  return;
                }

                setSubmittingVoucherCancellation(true);
                try {
                  await api.post('/finance/voucher-cancellation-requests', {
                    shopId: voucherCancellationState.shopId,
                    voucherType: voucherCancellationState.voucherType,
                    voucherId: voucherCancellationState.voucherId,
                    reason
                  });
                  const detail = `Voucher cancellation request submitted for ${voucherCancellationState.voucherNo}. It now needs System Admin approval.`;
                  setPageFeedback({ type: 'success', message: detail });
                  message.success('Voucher cancellation request submitted');
                  setVoucherCancellationState(null);
                  setVoucherCancellationReason('');
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to request voucher cancellation');
                  setPageFeedback({ type: 'error', message: detail });
                  message.error(detail);
                } finally {
                  setSubmittingVoucherCancellation(false);
                }
              })();
            }}
          />
        </Suspense>
      ) : null}

      {invoiceViewOpen ? (
        <Suspense
          fallback={
            <Modal open title="Invoice View" footer={null} onCancel={() => setInvoiceViewOpen(false)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading invoice...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceInvoiceViewModal
            open={invoiceViewOpen}
            loading={invoiceViewLoading}
            error={invoiceViewError}
            invoice={invoiceViewTarget}
            onClose={() => {
              setInvoiceViewOpen(false);
              setInvoiceViewTarget(null);
              setInvoiceViewError(null);
            }}
            onPrint={(invoiceId) => {
              void openPrintDocument(`/sales/${invoiceId}/print`);
            }}
          />
        </Suspense>
      ) : null}

      {selectedVendorSupplier ? (
        <Suspense
          fallback={
            <Modal open title="Vendor / AHL Position" footer={null} onCancel={() => setSelectedVendorSupplierKey(null)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading vendor position...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceVendorPositionModal
            open={Boolean(selectedVendorSupplier)}
            supplier={selectedVendorSupplier}
            payments={selectedVendorSupplierPayments}
            paymentSummary={selectedVendorSupplierPaymentSummary}
            paymentsLoading={purchasePaymentsLoading}
            onClose={() => setSelectedVendorSupplierKey(null)}
            onOpenPaymentLedger={() => openSupplierPaymentLedger(selectedVendorSupplier)}
            onOpenPaymentTrace={(paymentId) => setSelectedSupplierPaymentTraceId(paymentId)}
            onPrintVoucher={(paymentId) => {
              void openPrintDocument(`/purchases/payment-vouchers/${paymentId}/print`);
            }}
            onOpenPurchase={openPurchasePosition}
          />
        </Suspense>
      ) : null}

      {selectedSupplierPaymentTrace ? (
        <Suspense
          fallback={
            <Modal open title="Supplier Payment Trace" footer={null} onCancel={() => setSelectedSupplierPaymentTraceId(null)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading payment trace...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceSupplierPaymentTraceModal
            open={Boolean(selectedSupplierPaymentTrace)}
            payment={selectedSupplierPaymentTrace}
            transactions={selectedSupplierPaymentTraceTransactions}
            summary={selectedSupplierPaymentTraceSummary}
            onClose={() => setSelectedSupplierPaymentTraceId(null)}
            onOpenTransactionsTable={() => openSupplierPaymentTransactions(selectedSupplierPaymentTrace)}
          />
        </Suspense>
      ) : null}

      {customerLedgerOpen ? (
        <Suspense
          fallback={
            <Modal open title="Customer Ledger" footer={null} onCancel={() => setCustomerLedgerOpen(false)}>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                Loading customer ledger...
              </Typography.Paragraph>
            </Modal>
          }
        >
          <LazyFinanceCustomerLedgerModal
            open={customerLedgerOpen}
            loading={customerLedgerLoading}
            error={customerLedgerError}
            detail={customerLedgerDetail}
            selectedShopId={selectedShopId}
            onClose={() => {
              setCustomerLedgerOpen(false);
              setCustomerLedgerDetail(null);
              setCustomerLedgerError(null);
            }}
            onOpenPrintDocument={(path) => {
              void openPrintDocument(path);
            }}
            onOpenInvoiceView={(saleId) => {
              void openInvoiceView(saleId);
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}
