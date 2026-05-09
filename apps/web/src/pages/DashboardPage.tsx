import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Progress,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isManagerialDesignation, isWarrantyManagerDesignation } from '../constants/hr';
import { useAuth } from '../context/AuthContext';
import { KPICards, RevenueTrendChart, SalesMixChart, WeeklyBarChart, ShopPerformanceBars } from '../components/DashboardCharts';
import './DashboardPage.css';

type DashboardFocusMode = 'ALL' | 'PERFORMANCE' | 'OPERATIONS';

const DASHBOARD_PREFERENCES_KEY = 'bmp.dashboard.owner-preferences.v1';

const readDashboardPreferences = (): {
  from: Dayjs | null;
  to: Dayjs | null;
  focusMode: DashboardFocusMode;
  search: string;
  detailShopId: string | null;
  scrollY: number;
} => {
  if (typeof window === 'undefined') {
    return {
      from: dayjs().startOf('month'),
      to: dayjs(),
      focusMode: 'ALL',
      search: '',
      detailShopId: null,
      scrollY: 0
    };
  }

  try {
    const raw = window.localStorage.getItem(DASHBOARD_PREFERENCES_KEY);
    if (!raw) {
      return {
        from: dayjs().startOf('month'),
        to: dayjs(),
        focusMode: 'ALL',
        search: '',
        detailShopId: null,
        scrollY: 0
      };
    }

    const parsed = JSON.parse(raw) as Partial<{
      from: string;
      to: string;
      focusMode: DashboardFocusMode;
      search: string;
      detailShopId: string | null;
      scrollY: number;
    }>;
    const storedFrom = parsed.from ? dayjs(parsed.from) : null;
    const storedTo = parsed.to ? dayjs(parsed.to) : null;
    const storedMode = parsed.focusMode === 'PERFORMANCE' || parsed.focusMode === 'OPERATIONS' ? parsed.focusMode : 'ALL';

    return {
      from: storedFrom && storedFrom.isValid() ? storedFrom : dayjs().startOf('month'),
      to: storedTo && storedTo.isValid() ? storedTo : dayjs(),
      focusMode: storedMode,
      search: typeof parsed.search === 'string' ? parsed.search : '',
      detailShopId: typeof parsed.detailShopId === 'string' && parsed.detailShopId ? parsed.detailShopId : null,
      scrollY: typeof parsed.scrollY === 'number' && Number.isFinite(parsed.scrollY) ? parsed.scrollY : 0
    };
  } catch {
    return {
      from: dayjs().startOf('month'),
      to: dayjs(),
      focusMode: 'ALL',
      search: '',
      detailShopId: null,
      scrollY: 0
    };
  }
};

interface AdminShopSummary {
  shopId: string;
  shopCode: string;
  shopName: string;
  supportsSales: boolean;
  supportsPurchasing: boolean;
  supportsServices: boolean;
  salesCount: number;
  salesValue: number;
  purchaseCount: number;
  purchaseValue: number;
  serviceLabourValue?: number;
  servicePartsValue?: number;
  billedJobs?: number;
  openServiceJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
}

interface AdminSummary {
  month: string;
  shops: number;
  users: number;
  salesCount: number;
  salesNet: number;
  purchaseCount: number;
  purchaseNet: number;
  serviceJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  perShop: AdminShopSummary[];
}

interface ShopSummary {
  shopId: string;
  shopCode: string;
  shopName: string;
  supportsSales?: boolean;
  supportsPurchasing?: boolean;
  supportsServices?: boolean;
  month: string;
  salesCount: number;
  salesValue: number;
  purchaseCount: number;
  purchaseValue: number;
  serviceLabourValue?: number;
  servicePartsValue?: number;
  billedJobs?: number;
  openServiceJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  payrollCount: number;
  payrollValue: number;
  purchaseDraftCount: number;
  purchaseSubmittedCount: number;
  purchasePartialReceivedCount: number;
  salesTargetValue?: number;
  purchaseTargetValue?: number;
  workshopTargetValue?: number;
  recentSales?: Array<{
    id: string;
    invoiceNo: string;
    saleDate: string;
    customerName: string;
    paymentMethod: string;
    netTotal: number;
    paidTotal: number;
    dueTotal: number;
  }>;
  recentPurchases?: Array<{
    id: string;
    orderNo: string;
    orderDate: string;
    supplierName: string;
    status: string;
    paymentStatus: string;
    totalAmount: number;
    pendingQty: number;
  }>;
  recentDeliveries?: Array<{
    id: string;
    purchaseOrderId: string;
    doNo: string;
    receivedAt: string;
    orderNo: string;
    supplierName: string;
    receivedQty: number;
    value: number;
  }>;
  recentServiceJobs?: Array<{
    id: string;
    jobNo: string;
    openedAt: string;
    status: string;
    customerName: string;
    vehicleLabel: string;
    laborTotal: number;
    partsTotal: number;
  }>;
  lowStockFocus?: Array<{
    partId: string;
    code: string;
    name: string;
    quantity: number;
    reserved: number;
    available: number;
    reorderLevel: number;
    shortBy: number;
  }>;
}

interface OwnerDashboardHeadline {
  salesValue: number;
  salesCount: number;
  purchaseValue: number;
  purchaseCount: number;
  deliveryValue: number;
  deliveryCount: number;
  cashSalesValue: number;
  creditSalesValue: number;
  collectedValue: number;
  receivableValue: number;
  serviceLabourValue: number;
  servicePartsValue: number;
  billedJobs: number;
  openServiceJobs: number;
  waitingBillJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  pendingReceiptOrders: number;
  overdueReceiptOrders: number;
}

interface OwnerDashboardTrendPoint {
  monthKey: string;
  monthLabel: string;
  salesValue: number;
  salesCount: number;
  purchaseValue: number;
  purchaseCount: number;
  deliveryValue: number;
  billedJobs: number;
}

interface OwnerDashboardLaneSummary {
  workshop: {
    shops: number;
    labourValue: number;
    partsValue: number;
    billedJobs: number;
    openJobs: number;
    waitingBillJobs: number;
    inspectionJobs: number;
  };
  retail: {
    shops: number;
    salesValue: number;
    invoices: number;
    cashSalesValue: number;
    creditSalesValue: number;
    collectedValue: number;
    receivableValue: number;
  };
  purchasing: {
    shops: number;
    purchaseValue: number;
    orders: number;
    deliveryValue: number;
    deliveries: number;
    pendingReceiptOrders: number;
    partialReceiptOrders: number;
  };
}

interface OwnerDashboardShopRow {
  shopId: string;
  shopCode: string;
  shopName: string;
  supportsSales: boolean;
  supportsPurchasing: boolean;
  supportsServices: boolean;
  salesValue: number;
  salesCount: number;
  cashSalesValue: number;
  creditSalesValue: number;
  collectedValue: number;
  receivableValue: number;
  purchaseValue: number;
  purchaseCount: number;
  draftPurchaseCount: number;
  submittedPurchaseCount: number;
  partialReceiptCount: number;
  receivedPurchaseCount: number;
  deliveryValue: number;
  deliveryCount: number;
  deliveredQty: number;
  serviceLabourValue: number;
  servicePartsValue: number;
  billedJobs: number;
  openServiceJobs: number;
  waitingBillJobs: number;
  inspectionJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  pendingReceiptOrders: number;
  overdueReceiptOrders: number;
  salesChangePct: number;
  salesTargetValue: number;
  purchaseTargetValue: number;
  workshopTargetValue: number;
}

interface OwnerDashboardResponse {
  generatedAt: string;
  rangeLabel: string;
  headline: OwnerDashboardHeadline;
  monthlyTrend: OwnerDashboardTrendPoint[];
  lanes: OwnerDashboardLaneSummary;
  shopRows: OwnerDashboardShopRow[];
}

interface DashboardFeedback {
  type: 'success' | 'error';
  message: string;
}

type DashboardApprovalKind =
  | 'DAILY_CLOSING'
  | 'STOCK_ADJUSTMENT'
  | 'BULK_INVENTORY_IMPORT'
  | 'PACKAGE_CHANGE'
  | 'LEAVE_APPLICATION'
  | 'HR_APPROVAL_REQUEST'
  | 'SHOWROOM_PURCHASE'
  | 'PURCHASE_CANCELLATION'
  | 'PURCHASE_RETURN'
  | 'VOUCHER_CANCELLATION'
  | 'CREDIT_SALE_VOID'
  | 'TRANSFER_REQUEST'
  | 'SALE_RETURN'
  | 'CUSTOMER_DELETE'
  | 'PRODUCT_DELETE'
  | 'WARRANTY_CLAIM'
  | 'AHL_REVIEW'
  | 'SERVICE_PART_RETURN';

type DashboardApprovalPriority = 'HIGH' | 'MEDIUM' | 'LOW';
type DashboardApprovalNotePolicy = 'OPTIONAL' | 'REJECT_REQUIRED' | 'ALWAYS_REQUIRED';
type DashboardApprovalSummary = {
  total: number;
  priorities: {
    high: number;
    medium: number;
    low: number;
  };
  escalations: {
    dueSoon: number;
    escalated: number;
    critical: number;
  };
  kinds: Array<{
    kind: DashboardApprovalKind;
    count: number;
  }>;
};
type DashboardDuplicateGroupKind =
  | 'VOUCHER_CANCELLATION_DUPLICATE'
  | 'CREDIT_SALE_VOID_DUPLICATE'
  | 'SALE_RETURN_DUPLICATE'
  | 'CUSTOMER_DELETE_DUPLICATE'
  | 'PRODUCT_DELETE_DUPLICATE'
  | 'SALE_APPROVAL_CONFLICT';
type DashboardDuplicateRequestKind =
  | 'VOUCHER_CANCELLATION'
  | 'CREDIT_SALE_VOID'
  | 'SALE_RETURN'
  | 'CUSTOMER_DELETE'
  | 'PRODUCT_DELETE';

type DashboardExceptionKind =
  | 'ATTENDANCE_PENDING'
  | 'SERVICE_BILLING_OVERDUE'
  | 'LOW_STOCK_RISK'
  | 'PURCHASE_RECEIVE_DELAY'
  | 'TRANSFER_DELAY'
  | 'EMPLOYEE_DOCUMENT_RISK'
  | 'AHL_EXPOSURE';

type DashboardExceptionBucket =
  | 'OPERATIONS_BLOCKER'
  | 'REVENUE_AT_RISK'
  | 'SUPPLY_RISK'
  | 'VENDOR_EXPOSURE';

type DashboardExceptionPriority = 'HIGH' | 'MEDIUM' | 'LOW';
type DashboardExceptionWorkflowStatus = 'OPEN' | 'SNOOZED' | 'RESOLVED';
type DashboardApprovalEscalationLevel = 'ON_TRACK' | 'DUE_SOON' | 'ESCALATED' | 'CRITICAL';

interface DashboardExceptionOwnerCandidate {
  id: string;
  username: string;
  fullName: string;
  employeeNo?: string | null;
  designation?: string | null;
}

interface DashboardApprovalItem {
  id: string;
  kind: DashboardApprovalKind;
  priority: DashboardApprovalPriority;
  priorityRank: number;
  escalationLevel: DashboardApprovalEscalationLevel;
  escalationRank: number;
  escalationLabel?: string | null;
  escalationActionLabel?: string | null;
  shopId: string;
  shopCode: string;
  shopName: string;
  requestedAt: string;
  requestedByName?: string | null;
  title: string;
  subtitle: string;
  amount?: number | null;
  openRoute: string;
  notePolicy: DashboardApprovalNotePolicy;
  noteMinLength: number;
  reviewScope: 'DIRECT' | 'LANE' | 'SHOP';
  ownedByCurrentUser: boolean;
  reviewScopeLabel?: string | null;
  context?: {
    transferItems?: Array<{
      partId: string;
      partCode: string;
      quantityRequested: number;
    }>;
    ahlSubmissionId?: string;
    quantityClaimed?: number;
    jobId?: string;
    itemId?: string;
  };
}

interface DashboardApprovalsResponse {
  generatedAt: string;
  summary: Omit<DashboardApprovalSummary, 'escalations'> & {
    escalations?: DashboardApprovalSummary['escalations'];
  };
  items: DashboardApprovalItem[];
}

interface DashboardApprovalReviewState {
  item: DashboardApprovalItem;
  decision: 'APPROVE' | 'REJECT';
}

interface DashboardApprovalReassignState {
  approval: {
    id: string;
    requestNo: string;
    requestType: string;
    shop: {
      id: string;
      code: string;
      name: string;
    };
    currentAssignee?: {
      id: string;
      employeeNo: string;
      fullName: string;
      designation: string;
      username?: string | null;
    } | null;
  };
  candidates: Array<{
    id: string;
    employeeNo: string;
    fullName: string;
    designation: string;
    department: string;
    username?: string | null;
    isManagerial?: boolean;
  }>;
}

interface DashboardDuplicateGroupItem {
  requestId: string;
  requestKind: DashboardDuplicateRequestKind;
  shopId: string;
  shopCode: string;
  shopName: string;
  requestedAt: string;
  requestedByName?: string | null;
  title: string;
  subtitle: string;
  amount?: number | null;
}

interface DashboardDuplicateGroup {
  groupKey: string;
  kind: DashboardDuplicateGroupKind;
  title: string;
  subtitle: string;
  suggestedKeepRequestId: string;
  items: DashboardDuplicateGroupItem[];
}

interface DashboardApprovalDuplicatesResponse {
  generatedAt: string;
  summary: {
    total: number;
    kinds: Array<{
      kind: DashboardDuplicateGroupKind;
      count: number;
    }>;
  };
  groups: DashboardDuplicateGroup[];
}

interface DashboardExceptionItem {
  id: string;
  kind: DashboardExceptionKind;
  priority: DashboardExceptionPriority;
  priorityRank: number;
  bucket: DashboardExceptionBucket;
  shopId: string;
  shopCode: string;
  shopName: string;
  title: string;
  subtitle: string;
  ageLabel?: string | null;
  metricLabel?: string | null;
  actionLabel: string;
  ownerLabel: string;
  openRoute: string;
  workflowStatus: DashboardExceptionWorkflowStatus;
  assignedTo?: {
    id: string;
    username: string;
    fullName: string;
  } | null;
  snoozedUntil?: string | null;
  resolvedAt?: string | null;
  workflowNote?: string | null;
}

interface DashboardExceptionsResponse {
  generatedAt: string;
  summary: {
    total: number;
    priorities: {
      high: number;
      medium: number;
      low: number;
    };
    kinds: Array<{
      kind: DashboardExceptionKind;
      count: number;
    }>;
    buckets: Record<DashboardExceptionBucket, number>;
    states: Record<DashboardExceptionWorkflowStatus, number>;
    focus: Array<{
      kind: DashboardExceptionKind;
      label: string;
      count: number;
      priority: DashboardExceptionPriority;
      priorityRank: number;
      bucket: DashboardExceptionBucket;
      actionLabel: string;
      ownerLabel: string;
      openRoute: string;
    }>;
  };
  items: DashboardExceptionItem[];
  snoozedItems: DashboardExceptionItem[];
  resolvedItems: DashboardExceptionItem[];
}

interface DashboardDuplicateCleanupState {
  group: DashboardDuplicateGroup;
  keepRequestId: string;
}

function normalizeApprovalSummary(
  summary?: Partial<DashboardApprovalsResponse['summary']> | null
): DashboardApprovalSummary {
  return {
    total: summary?.total ?? 0,
    priorities: {
      high: summary?.priorities?.high ?? 0,
      medium: summary?.priorities?.medium ?? 0,
      low: summary?.priorities?.low ?? 0
    },
    escalations: {
      dueSoon: summary?.escalations?.dueSoon ?? 0,
      escalated: summary?.escalations?.escalated ?? 0,
      critical: summary?.escalations?.critical ?? 0
    },
    kinds: summary?.kinds ?? []
  };
}

interface DashboardAhlReviewState {
  item: DashboardApprovalItem;
  approvedQuantity: number;
  rejectedQuantity: number;
  reviewNotes: string;
}

interface DashboardExceptionOwnerState {
  item: DashboardExceptionItem;
  candidates: DashboardExceptionOwnerCandidate[];
}

interface DashboardExceptionSnoozeState {
  item: DashboardExceptionItem;
}

interface DashboardExceptionResolveState {
  item: DashboardExceptionItem;
}

function metricCardStyle(gradient: string) {
  return {
    borderRadius: 14,
    border: 'none',
    background: gradient,
    boxShadow: '0 6px 20px rgba(0,0,0,0.08)'
  };
}

const dashboardCompactCurrencyFormatter = new Intl.NumberFormat('en-PK', {
  notation: 'compact',
  maximumFractionDigits: 1
});
const dashboardFullCurrencyFormatter = new Intl.NumberFormat('en-PK', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function formatDashboardMoneyCompact(value: number) {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return dashboardCompactCurrencyFormatter.format(value);
}

function formatDashboardMoney(value: number) {
  if (!Number.isFinite(value)) {
    return '0.00';
  }
  return dashboardFullCurrencyFormatter.format(value);
}

function formatDashboardSignedPercent(value: number) {
  if (!Number.isFinite(value) || Math.abs(value) < 0.05) {
    return 'Flat';
  }
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

function formatDashboardTargetTrack(actual: number, target: number) {
  if (target <= 0) {
    return 'No target set';
  }

  const shortfall = Math.max(target - actual, 0);
  if (shortfall > 0) {
    return `Short ${formatDashboardMoneyCompact(shortfall)}`;
  }

  const surplus = Math.max(actual - target, 0);
  return surplus > 0 ? `Ahead ${formatDashboardMoneyCompact(surplus)}` : 'On target';
}

function getDashboardTargetProgress(actual: number, target: number) {
  if (target <= 0) {
    return 0;
  }
  return Math.max(0, Math.min((actual / target) * 100, 100));
}

function getDashboardTargetTone(actual: number, target: number) {
  if (target <= 0) {
    return 'neutral';
  }
  return actual >= target ? 'positive' : 'warning';
}

function renderDashboardHoverCard(
  title: string,
  rows: Array<{ label: string; value: string }>,
  note?: string
) {
  return (
    <div className="dashboard-owner-hovercard">
      <div className="dashboard-owner-hovercard__title">{title}</div>
      <div className="dashboard-owner-hovercard__rows">
        {rows.map((row) => (
          <div key={`${title}-${row.label}`} className="dashboard-owner-hovercard__row">
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </div>
        ))}
      </div>
      {note ? <div className="dashboard-owner-hovercard__note">{note}</div> : null}
    </div>
  );
}

function approvalKindLabel(kind: DashboardApprovalKind) {
  switch (kind) {
    case 'DAILY_CLOSING':
      return 'Daily Closing';
    case 'STOCK_ADJUSTMENT':
      return 'Stock Adjustment';
    case 'BULK_INVENTORY_IMPORT':
      return 'Bulk Inventory Import';
    case 'PACKAGE_CHANGE':
      return 'Package Change';
    case 'LEAVE_APPLICATION':
      return 'Leave Application';
    case 'HR_APPROVAL_REQUEST':
      return 'HR Approval';
    case 'SHOWROOM_PURCHASE':
      return '3S Showroom Purchase';
    case 'PURCHASE_CANCELLATION':
      return 'Purchase Cancellation';
    case 'PURCHASE_RETURN':
      return 'Purchase Return';
    case 'TRANSFER_REQUEST':
      return 'Transfer Request';
    case 'VOUCHER_CANCELLATION':
      return 'Voucher Cancellation';
    case 'CREDIT_SALE_VOID':
      return 'Credit Sale Void';
    case 'SALE_RETURN':
      return 'Sale Return';
    case 'CUSTOMER_DELETE':
      return 'Customer Delete';
    case 'PRODUCT_DELETE':
      return 'Product Delete';
    case 'WARRANTY_CLAIM':
      return 'Warranty Claim';
    case 'AHL_REVIEW':
      return 'AHL Review';
    case 'SERVICE_PART_RETURN':
      return 'Service Return Verify';
    default:
      return kind;
  }
}

function approvalPriorityColor(priority: DashboardApprovalPriority) {
  switch (priority) {
    case 'HIGH':
      return 'red';
    case 'MEDIUM':
      return 'gold';
    default:
      return 'blue';
  }
}

function approvalEscalationColor(level: DashboardApprovalEscalationLevel) {
  switch (level) {
    case 'CRITICAL':
      return 'red';
    case 'ESCALATED':
      return 'volcano';
    case 'DUE_SOON':
      return 'gold';
    default:
      return 'default';
  }
}

function duplicateGroupLabel(kind: DashboardDuplicateGroupKind) {
  switch (kind) {
    case 'VOUCHER_CANCELLATION_DUPLICATE':
      return 'Voucher Duplicate';
    case 'CREDIT_SALE_VOID_DUPLICATE':
      return 'Credit Void Duplicate';
    case 'SALE_RETURN_DUPLICATE':
      return 'Return Duplicate';
    case 'CUSTOMER_DELETE_DUPLICATE':
      return 'Customer Delete Duplicate';
    case 'PRODUCT_DELETE_DUPLICATE':
      return 'Product Delete Duplicate';
    case 'SALE_APPROVAL_CONFLICT':
      return 'Sale Approval Conflict';
    default:
      return kind;
  }
}

function duplicateRequestKindLabel(kind: DashboardDuplicateRequestKind) {
  switch (kind) {
    case 'VOUCHER_CANCELLATION':
      return 'Voucher Cancel';
    case 'CREDIT_SALE_VOID':
      return 'Credit Void';
    case 'SALE_RETURN':
      return 'Return';
    case 'CUSTOMER_DELETE':
      return 'Customer Delete';
    case 'PRODUCT_DELETE':
      return 'Product Delete';
    default:
      return kind;
  }
}

function exceptionKindLabel(kind: DashboardExceptionKind) {
  switch (kind) {
    case 'ATTENDANCE_PENDING':
      return 'Attendance Pending';
    case 'SERVICE_BILLING_OVERDUE':
      return 'Billing Overdue';
    case 'LOW_STOCK_RISK':
      return 'Low Stock Risk';
    case 'PURCHASE_RECEIVE_DELAY':
      return 'Pending Receive';
    case 'TRANSFER_DELAY':
      return 'Transfer Delay';
    case 'AHL_EXPOSURE':
      return 'AHL Exposure';
    case 'EMPLOYEE_DOCUMENT_RISK':
      return 'Employee Document Risk';
    default:
      return kind;
  }
}

function exceptionBucketLabel(bucket: DashboardExceptionBucket) {
  switch (bucket) {
    case 'OPERATIONS_BLOCKER':
      return 'Operations Blockers';
    case 'REVENUE_AT_RISK':
      return 'Revenue at Risk';
    case 'SUPPLY_RISK':
      return 'Supply Risk';
    case 'VENDOR_EXPOSURE':
      return 'Vendor Exposure';
    default:
      return bucket;
  }
}

function exceptionWorkflowStatusLabel(status: DashboardExceptionWorkflowStatus) {
  switch (status) {
    case 'SNOOZED':
      return 'Snoozed';
    case 'RESOLVED':
      return 'Resolved';
    default:
      return 'Open';
  }
}

function exceptionWorkflowStatusColor(status: DashboardExceptionWorkflowStatus) {
  switch (status) {
    case 'SNOOZED':
      return 'gold';
    case 'RESOLVED':
      return 'green';
    default:
      return 'blue';
  }
}

function exceptionPriorityColor(priority: DashboardExceptionPriority) {
  switch (priority) {
    case 'HIGH':
      return 'red';
    case 'MEDIUM':
      return 'gold';
    default:
      return 'blue';
  }
}

function approvalMetric(item: DashboardApprovalItem) {
  switch (item.kind) {
    case 'DAILY_CLOSING':
      return {
        label: 'Closing Amount',
        value: `${Number(item.amount ?? 0).toFixed(2)}`
      };
    case 'STOCK_ADJUSTMENT':
      return {
        label: 'Adjustment Qty',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'BULK_INVENTORY_IMPORT':
      return {
        label: 'Stock Rows',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'PACKAGE_CHANGE':
      return {
        label: 'Request',
        value: 'REVIEW'
      };
    case 'LEAVE_APPLICATION':
      return {
        label: 'Request',
        value: 'LEAVE'
      };
    case 'HR_APPROVAL_REQUEST':
      return {
        label: 'Request',
        value: 'REVIEW'
      };
    case 'PURCHASE_CANCELLATION':
      return {
        label: 'Order Amount',
        value: `${Number(item.amount ?? 0).toFixed(2)}`
      };
    case 'PURCHASE_RETURN':
      return {
        label: 'Return Amount',
        value: `${Number(item.amount ?? 0).toFixed(2)}`
      };
    case 'TRANSFER_REQUEST':
      return {
        label: 'Requested Qty',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'VOUCHER_CANCELLATION':
      return {
        label: 'Voucher Amount',
        value: `${Number(item.amount ?? 0).toFixed(2)}`
      };
    case 'CREDIT_SALE_VOID':
      return {
        label: 'Invoice Amount',
        value: `${Number(item.amount ?? 0).toFixed(2)}`
      };
    case 'SALE_RETURN':
      return {
        label: 'Return Qty',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'WARRANTY_CLAIM':
      return {
        label: 'Claim Qty',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'SERVICE_PART_RETURN':
      return {
        label: 'Pending Qty',
        value: `${Number(item.amount ?? 0)}`
      };
    case 'AHL_REVIEW':
      return {
        label: 'Claimed Qty',
        value: `${Number(item.context?.quantityClaimed ?? 0)}`
      };
    default:
      return null;
  }
}

function approvalMetricTheme(kind: DashboardApprovalKind) {
  switch (kind) {
    case 'DAILY_CLOSING':
      return {
        background: 'linear-gradient(135deg, #ecfdf3 0%, #d1fae5 100%)',
        border: '#10b981',
        labelColor: '#047857',
        valueColor: '#065f46'
      };
    case 'STOCK_ADJUSTMENT':
      return {
        background: 'linear-gradient(135deg, #fff7ed 0%, #ffedd5 100%)',
        border: '#f97316',
        labelColor: '#c2410c',
        valueColor: '#9a3412'
      };
    case 'BULK_INVENTORY_IMPORT':
      return {
        background: 'linear-gradient(135deg, #f5f3ff 0%, #ede9fe 100%)',
        border: '#8b5cf6',
        labelColor: '#6d28d9',
        valueColor: '#4c1d95'
      };
    case 'PACKAGE_CHANGE':
      return {
        background: 'linear-gradient(135deg, #fefce8 0%, #fef3c7 100%)',
        border: '#eab308',
        labelColor: '#a16207',
        valueColor: '#854d0e'
      };
    case 'LEAVE_APPLICATION':
      return {
        background: 'linear-gradient(135deg, #ecfeff 0%, #cffafe 100%)',
        border: '#0891b2',
        labelColor: '#0f766e',
        valueColor: '#155e75'
      };
    case 'HR_APPROVAL_REQUEST':
      return {
        background: 'linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)',
        border: '#64748b',
        labelColor: '#475569',
        valueColor: '#334155'
      };
    case 'PURCHASE_CANCELLATION':
      return {
        background: 'linear-gradient(135deg, #fff1f2 0%, #ffe4e6 100%)',
        border: '#e11d48',
        labelColor: '#be123c',
        valueColor: '#881337'
      };
    case 'PURCHASE_RETURN':
      return {
        background: 'linear-gradient(135deg, #fff7ed 0%, #ffedd5 100%)',
        border: '#ea580c',
        labelColor: '#c2410c',
        valueColor: '#9a3412'
      };
    case 'TRANSFER_REQUEST':
      return {
        background: 'linear-gradient(135deg, #eef4ff 0%, #dbeafe 100%)',
        border: '#3b82f6',
        labelColor: '#1d4ed8',
        valueColor: '#1e3a8a'
      };
    case 'VOUCHER_CANCELLATION':
      return {
        background: 'linear-gradient(135deg, #fff1f2 0%, #ffe4e6 100%)',
        border: '#e11d48',
        labelColor: '#be123c',
        valueColor: '#881337'
      };
    case 'SALE_RETURN':
      return {
        background: 'linear-gradient(135deg, #fff7ed 0%, #fed7aa 100%)',
        border: '#f97316',
        labelColor: '#c2410c',
        valueColor: '#9a3412'
      };
    case 'WARRANTY_CLAIM':
      return {
        background: 'linear-gradient(135deg, #f5f3ff 0%, #ede9fe 100%)',
        border: '#8b5cf6',
        labelColor: '#6d28d9',
        valueColor: '#4c1d95'
      };
    case 'AHL_REVIEW':
      return {
        background: 'linear-gradient(135deg, #fdf4ff 0%, #fae8ff 100%)',
        border: '#d946ef',
        labelColor: '#a21caf',
        valueColor: '#86198f'
      };
    case 'SERVICE_PART_RETURN':
      return {
        background: 'linear-gradient(135deg, #ecfeff 0%, #cffafe 100%)',
        border: '#06b6d4',
        labelColor: '#0f766e',
        valueColor: '#155e75'
      };
    default:
      return {
        background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
        border: '#cbd5e1',
        labelColor: '#475569',
        valueColor: '#1e293b'
      };
  }
}

function formatWaitingLabel(requestedAt: string, nowValue: dayjs.Dayjs) {
  const requested = dayjs(requestedAt);
  const minutes = Math.max(0, nowValue.diff(requested, 'minute'));
  const days = Math.floor(minutes / (60 * 24));
  const hours = Math.floor((minutes % (60 * 24)) / 60);
  const mins = minutes % 60;

  if (days > 0) {
    return `Waiting ${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `Waiting ${hours}h ${mins}m`;
  }
  return `Waiting ${mins}m`;
}

function approvalWaitingMeta(item: DashboardApprovalItem, nowValue: dayjs.Dayjs) {
  return {
    label: formatWaitingLabel(item.requestedAt, nowValue),
    isOverdue: item.escalationLevel === 'ESCALATED' || item.escalationLevel === 'CRITICAL'
  };
}

export function DashboardPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, setSelectedShopId, shops, user, analyticsShopIds } = useAuth();
  const initialDashboardPreferences = useMemo(() => readDashboardPreferences(), []);
  const [admin, setAdmin] = useState<AdminSummary | null>(null);
  const [shop, setShop] = useState<ShopSummary | null>(null);
  const [ownerDashboard, setOwnerDashboard] = useState<OwnerDashboardResponse | null>(null);
  const [approvals, setApprovals] = useState<DashboardApprovalsResponse | null>(null);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [approvalsLoading, setApprovalsLoading] = useState(false);
  const [duplicateApprovals, setDuplicateApprovals] = useState<DashboardApprovalDuplicatesResponse | null>(null);
  const [duplicateCleanupOpen, setDuplicateCleanupOpen] = useState(false);
  const [duplicateCleanupLoading, setDuplicateCleanupLoading] = useState(false);
  const [duplicateCleanupSubmitting, setDuplicateCleanupSubmitting] = useState(false);
  const [duplicateCleanupFeedback, setDuplicateCleanupFeedback] = useState<DashboardFeedback | null>(null);
  const [duplicateCleanupState, setDuplicateCleanupState] = useState<DashboardDuplicateCleanupState | null>(null);
  const [duplicateCleanupNotes, setDuplicateCleanupNotes] = useState('');
  const [warrantyQueue, setWarrantyQueue] = useState<DashboardApprovalsResponse | null>(null);
  const [warrantyQueueOpen, setWarrantyQueueOpen] = useState(false);
  const [warrantyQueueLoading, setWarrantyQueueLoading] = useState(false);
  const [approvalsSubmittingId, setApprovalsSubmittingId] = useState<string | null>(null);
  const [approvalsFeedback, setApprovalsFeedback] = useState<DashboardFeedback | null>(null);
  const [warrantyQueueFeedback, setWarrantyQueueFeedback] = useState<DashboardFeedback | null>(null);
  const [approvalReviewState, setApprovalReviewState] = useState<DashboardApprovalReviewState | null>(null);
  const [approvalReviewNotes, setApprovalReviewNotes] = useState('');
  const [approvalReassignState, setApprovalReassignState] = useState<DashboardApprovalReassignState | null>(null);
  const [approvalReassignTargetId, setApprovalReassignTargetId] = useState('');
  const [approvalReassignReason, setApprovalReassignReason] = useState('');
  const [ahlReviewState, setAhlReviewState] = useState<DashboardAhlReviewState | null>(null);
  const [exceptions, setExceptions] = useState<DashboardExceptionsResponse | null>(null);
  const [exceptionsLoading, setExceptionsLoading] = useState(false);
  const [exceptionsFeedback, setExceptionsFeedback] = useState<DashboardFeedback | null>(null);
  const [exceptionStatusFilter, setExceptionStatusFilter] = useState<DashboardExceptionWorkflowStatus>('OPEN');
  const [exceptionOwnerState, setExceptionOwnerState] = useState<DashboardExceptionOwnerState | null>(null);
  const [exceptionOwnerTargetId, setExceptionOwnerTargetId] = useState('');
  const [exceptionOwnerNote, setExceptionOwnerNote] = useState('');
  const [exceptionSnoozeState, setExceptionSnoozeState] = useState<DashboardExceptionSnoozeState | null>(null);
  const [exceptionSnoozeUntil, setExceptionSnoozeUntil] = useState<Dayjs | null>(dayjs().add(4, 'hour'));
  const [exceptionSnoozeReason, setExceptionSnoozeReason] = useState('');
  const [exceptionResolveState, setExceptionResolveState] = useState<DashboardExceptionResolveState | null>(null);
  const [exceptionResolveNote, setExceptionResolveNote] = useState('');
  const [exceptionActionSubmittingId, setExceptionActionSubmittingId] = useState<string | null>(null);
  const [exceptionPriorityFilter, setExceptionPriorityFilter] = useState<'ALL' | DashboardExceptionPriority>('ALL');
  const [exceptionKindFilter, setExceptionKindFilter] = useState<'ALL' | DashboardExceptionKind>('ALL');
  const [exceptionSearch, setExceptionSearch] = useState('');
  const [approvalShopFilter, setApprovalShopFilter] = useState<string>('ALL');
  const [approvalTypeFilter, setApprovalTypeFilter] = useState<string>('ALL');
  const [approvalScopeFilter, setApprovalScopeFilter] = useState<'ALL_REVIEWABLE' | 'ONLY_MINE'>('ALL_REVIEWABLE');
  const [approvalEscalationFilter, setApprovalEscalationFilter] = useState<'ALL' | 'NEEDS_FOLLOW_UP' | 'CRITICAL_ONLY'>('ALL');
  const [dashboardSearch, setDashboardSearch] = useState(initialDashboardPreferences.search);
  const [dashboardFrom, setDashboardFrom] = useState<Dayjs | null>(initialDashboardPreferences.from);
  const [dashboardTo, setDashboardTo] = useState<Dayjs | null>(initialDashboardPreferences.to);
  const [dashboardFocusMode, setDashboardFocusMode] = useState<DashboardFocusMode>(initialDashboardPreferences.focusMode);
  const [pageFeedback, setPageFeedback] = useState<DashboardFeedback | null>(null);
  const [ownerShopDetailOpen, setOwnerShopDetailOpen] = useState(Boolean(initialDashboardPreferences.detailShopId));
  const [ownerShopDetailLoading, setOwnerShopDetailLoading] = useState(false);
  const [ownerShopDetail, setOwnerShopDetail] = useState<ShopSummary | null>(null);
  const [ownerShopDetailShopId, setOwnerShopDetailShopId] = useState<string | null>(initialDashboardPreferences.detailShopId);
  const [approvalClock, setApprovalClock] = useState(() => dayjs());
  const dashboardScrollRestoredRef = useRef(false);
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const normalizedDashboardShopIds = useMemo(() => {
    const validShopIds = new Set(shops.map((item) => item.id));
    if (isSystemAdmin) {
      const nextIds = analyticsShopIds.filter((shopId) => validShopIds.has(shopId));
      return nextIds.length ? nextIds : shops.map((item) => item.id);
    }
    return selectedShopId && validShopIds.has(selectedShopId) ? [selectedShopId] : [];
  }, [analyticsShopIds, isSystemAdmin, selectedShopId, shops]);
  const selectedDashboardShopId = normalizedDashboardShopIds.length === 1 ? normalizedDashboardShopIds[0] : '';
  const dashboardQuickRange = useMemo(() => {
    if (!dashboardFrom || !dashboardTo) {
      return 'CUSTOM';
    }

    const today = dayjs();
    const from = dashboardFrom.startOf('day');
    const to = dashboardTo.endOf('day');
    if (from.isSame(today.startOf('day')) && to.isSame(today.endOf('day'))) {
      return 'TODAY';
    }
    if (from.isSame(today.startOf('month')) && to.isSame(today.endOf('day'))) {
      return 'MTD';
    }
    const lastMonth = today.subtract(1, 'month');
    if (from.isSame(lastMonth.startOf('month')) && to.isSame(lastMonth.endOf('month'))) {
      return 'LAST_MONTH';
    }
    return 'CUSTOM';
  }, [dashboardFrom, dashboardTo]);
  const persistDashboardPreferences = useCallback(
    (scrollYOverride?: number) => {
      if (typeof window === 'undefined' || !dashboardFrom || !dashboardTo) {
        return;
      }

      window.localStorage.setItem(
        DASHBOARD_PREFERENCES_KEY,
        JSON.stringify({
          from: dashboardFrom.startOf('day').toISOString(),
          to: dashboardTo.endOf('day').toISOString(),
          focusMode: dashboardFocusMode,
          search: dashboardSearch,
          detailShopId: ownerShopDetailOpen ? ownerShopDetailShopId : null,
          scrollY: scrollYOverride ?? window.scrollY
        })
      );
    },
    [dashboardFocusMode, dashboardFrom, dashboardSearch, dashboardTo, ownerShopDetailOpen, ownerShopDetailShopId]
  );
  useEffect(() => {
    persistDashboardPreferences();
  }, [persistDashboardPreferences]);
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const handlePageHide = () => {
      persistDashboardPreferences(window.scrollY);
    };

    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      persistDashboardPreferences(window.scrollY);
    };
  }, [persistDashboardPreferences]);
  const canReviewPackageChanges = Boolean(user?.roles.includes('System Admin') || isManagerialDesignation(user?.employeeProfile?.designation));
  const canReviewWarrantyClaims =
    Boolean(user?.roles.includes('System Admin')) ||
    Boolean(user?.permissions.includes('warranty.manage') && isWarrantyManagerDesignation(user?.employeeProfile?.designation));
  const canViewApprovalsInbox = Boolean(
    (user && Array.isArray(user.approvalAccess) && user.approvalAccess.length > 0) ||
      canReviewPackageChanges ||
      canReviewWarrantyClaims
  );
  const canViewWarrantyQueue = false;
  const canManageExceptions =
    isSystemAdmin ||
    Boolean(isManagerialDesignation(user?.employeeProfile?.designation)) ||
    Boolean(
      user?.permissions.some((permission) =>
        ['hr.manage', 'service.manage', 'inventory.manage', 'purchase.manage', 'transfer.manage', 'accounts.manage', 'warranty.manage'].includes(permission)
      )
    );
  const canOpenInventory = Boolean(
    isSystemAdmin ||
      user?.permissions.includes('inventory.manage') ||
      user?.permissions.includes('inventory.view') ||
      user?.moduleAccess?.includes('inventory')
  );
  const canReassignDirectApprovals =
    isSystemAdmin ||
    Boolean(user?.permissions.includes('hr.manage')) ||
    Boolean(isManagerialDesignation(user?.employeeProfile?.designation));

  const loadDashboard = useCallback(async () => {
    if (!selectedShopId && normalizedDashboardShopIds.length === 0) {
      setOwnerDashboard(null);
      return;
    }

    try {
      const rangeParams = {
        from: dashboardFrom?.startOf('day').toISOString(),
        to: dashboardTo?.endOf('day').toISOString()
      };
      const scopedParams = {
        ...rangeParams,
        ...(normalizedDashboardShopIds.length ? { shopIds: normalizedDashboardShopIds.join(',') } : {})
      };

      const selectedShopSummaryId = !isSystemAdmin && selectedShopId ? selectedShopId : selectedDashboardShopId;
      const ownerPromise = api.get<OwnerDashboardResponse>('/dashboard/owner', {
        params: scopedParams
      });
      const shopPromise = selectedShopSummaryId
        ? api.get<ShopSummary>(`/dashboard/shop/${selectedShopSummaryId}`, {
            params: rangeParams
          })
        : Promise.resolve(null);
      const adminPromise = isSystemAdmin
        ? api.get<AdminSummary>('/dashboard/admin', {
            params: normalizedDashboardShopIds.length !== shops.length ? scopedParams : rangeParams
          })
        : Promise.resolve(null);

      const [ownerResponse, shopResponse] = await Promise.all([ownerPromise, shopPromise]);

      setOwnerDashboard(ownerResponse.data);
      setShop(shopResponse?.data ?? null);
      setPageFeedback(null);

      try {
        const adminResponse = await adminPromise;
        setAdmin(adminResponse?.data ?? null);
      } catch (error) {
        setAdmin(null);
        const detail = getApiErrorMessage(error, 'Failed to load admin snapshot');
        setPageFeedback((current) => current ?? { type: 'error', message: detail });
      }
    } catch (error) {
      setOwnerDashboard(null);
      const detail = getApiErrorMessage(error, 'Failed to load dashboard');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  }, [dashboardFrom, dashboardTo, isSystemAdmin, normalizedDashboardShopIds, selectedDashboardShopId, selectedShopId, shops.length]);

  const loadOwnerShopDetail = useCallback(
    async (shopId: string) => {
      setOwnerShopDetailLoading(true);
      setOwnerShopDetail(null);
      try {
        const response = await api.get<ShopSummary>(`/dashboard/shop/${shopId}`, {
          params: {
            from: dashboardFrom?.startOf('day').toISOString(),
            to: dashboardTo?.endOf('day').toISOString()
          }
        });
        setOwnerShopDetail(response.data);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load shop detail');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      } finally {
        setOwnerShopDetailLoading(false);
      }
    },
    [dashboardFrom, dashboardTo]
  );

  const openOwnerShopDetail = useCallback((shopId: string) => {
    setOwnerShopDetailShopId(shopId);
    setOwnerShopDetailOpen(true);
  }, []);

  const closeOwnerShopDetail = useCallback(() => {
    setOwnerShopDetailOpen(false);
    setOwnerShopDetail(null);
    setOwnerShopDetailShopId(null);
  }, []);

  useEffect(() => {
    if (!ownerShopDetailOpen || !ownerShopDetailShopId) {
      return;
    }
    void loadOwnerShopDetail(ownerShopDetailShopId);
  }, [dashboardFrom, dashboardTo, loadOwnerShopDetail, ownerShopDetailOpen, ownerShopDetailShopId]);

  useEffect(() => {
    if (!ownerDashboard?.shopRows?.length || !ownerShopDetailOpen || !ownerShopDetailShopId) {
      return;
    }
    const stillVisible = ownerDashboard.shopRows.some((row) => row.shopId === ownerShopDetailShopId);
    if (!stillVisible) {
      closeOwnerShopDetail();
    }
  }, [closeOwnerShopDetail, ownerDashboard, ownerShopDetailOpen, ownerShopDetailShopId]);

  const openOwnerSaleDetail = useCallback(
    (saleId: string) => {
      if (!ownerShopDetail?.shopId) {
        return;
      }
      navigate(`/sales?shopId=${encodeURIComponent(ownerShopDetail.shopId)}&highlightSaleId=${encodeURIComponent(saleId)}`);
    },
    [navigate, ownerShopDetail?.shopId]
  );

  const openOwnerPurchaseDetail = useCallback(
    (purchaseId: string) => {
      if (!ownerShopDetail?.shopId) {
        return;
      }
      navigate(`/purchases?shopId=${encodeURIComponent(ownerShopDetail.shopId)}&highlightPurchaseId=${encodeURIComponent(purchaseId)}`);
    },
    [navigate, ownerShopDetail?.shopId]
  );

  const openOwnerServiceJobDetail = useCallback(
    (jobId: string) => {
      if (!ownerShopDetail?.shopId) {
        return;
      }
      navigate(`/services?shopId=${encodeURIComponent(ownerShopDetail.shopId)}&jobId=${encodeURIComponent(jobId)}`);
    },
    [navigate, ownerShopDetail?.shopId]
  );

  const openOwnerPartDetail = useCallback(
    (partId: string) => {
      if (!ownerShopDetail?.shopId) {
        return;
      }
      navigate(
        `/inventory?shopId=${encodeURIComponent(ownerShopDetail.shopId)}&stockView=low-stock&highlightPartId=${encodeURIComponent(partId)}`
      );
    },
    [navigate, ownerShopDetail?.shopId]
  );

  const openDashboardReport = useCallback(
    (
      reportKey: string,
      extraParams?: Record<string, string>,
      scope?: {
        shopId?: string;
        shopIds?: string[];
      }
    ) => {
      const params = new URLSearchParams({
        report: reportKey
      });

      if (scope?.shopId) {
        params.set('shopId', scope.shopId);
      } else {
        const scopedIds = scope?.shopIds?.length ? scope.shopIds : normalizedDashboardShopIds;
        if (scopedIds.length === 1) {
          params.set('shopId', scopedIds[0]);
        } else if (isSystemAdmin && scopedIds.length > 1) {
          params.set('shopIds', scopedIds.join(','));
        }
      }

      if (dashboardFrom) {
        params.set('from', dashboardFrom.startOf('day').toISOString());
      }
      if (dashboardTo) {
        params.set('to', dashboardTo.endOf('day').toISOString());
      }

      Object.entries(extraParams ?? {}).forEach(([key, value]) => {
        if (value) {
          params.set(key, value);
        }
      });

      navigate(`/reports?${params.toString()}`);
    },
    [dashboardFrom, dashboardTo, isSystemAdmin, navigate, normalizedDashboardShopIds]
  );

  const openOwnerReport = useCallback(
    (reportKey: string, extraParams?: Record<string, string>) => {
      if (!ownerShopDetail?.shopId) {
        return;
      }
      openDashboardReport(reportKey, extraParams, { shopId: ownerShopDetail.shopId });
    },
    [openDashboardReport, ownerShopDetail?.shopId]
  );

  const loadExceptions = useCallback(async () => {
    if (!selectedShopId) {
      setExceptions(null);
      return;
    }

    setExceptionsLoading(true);
    try {
      const response = await api.get<DashboardExceptionsResponse>('/dashboard/exceptions', {
        params: {
          from: dashboardFrom?.startOf('day').toISOString(),
          to: dashboardTo?.endOf('day').toISOString(),
          shopIds: normalizedDashboardShopIds.join(',')
        }
      });
      setExceptions(response.data);
      setExceptionsFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load exception center');
      setExceptionsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setExceptionsLoading(false);
    }
  }, [dashboardFrom, dashboardTo, normalizedDashboardShopIds, selectedShopId]);

  const loadApprovals = useCallback(async () => {
    if (!selectedShopId || !canViewApprovalsInbox) {
      setApprovals(null);
      setApprovalsOpen(false);
      return;
    }

    setApprovalsLoading(true);
    try {
      const response = await api.get<DashboardApprovalsResponse>('/dashboard/approvals');
      setApprovals(response.data);
      setApprovalsFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load approvals');
      setApprovalsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalsLoading(false);
    }
  }, [canViewApprovalsInbox, selectedShopId]);

  const loadDuplicateApprovals = useCallback(async () => {
    if (!selectedShopId || !isSystemAdmin) {
      setDuplicateApprovals(null);
      setDuplicateCleanupOpen(false);
      return;
    }

    setDuplicateCleanupLoading(true);
    try {
      const response = await api.get<DashboardApprovalDuplicatesResponse>('/dashboard/approval-duplicates');
      setDuplicateApprovals(response.data);
      setDuplicateCleanupFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load approval cleanup groups');
      setDuplicateCleanupFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDuplicateCleanupLoading(false);
    }
  }, [isSystemAdmin, selectedShopId]);

  const loadWarrantyQueue = useCallback(async () => {
    if (!selectedShopId || !canViewWarrantyQueue) {
      setWarrantyQueue(null);
      setWarrantyQueueOpen(false);
      return;
    }

    setWarrantyQueueLoading(true);
    try {
      const response = await api.get<DashboardApprovalsResponse>('/dashboard/warranty-review-queue');
      setWarrantyQueue(response.data);
      setWarrantyQueueFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load warranty review queue');
      setWarrantyQueueFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setWarrantyQueueLoading(false);
    }
  }, [canViewWarrantyQueue, selectedShopId]);

  useEffect(() => {
    void loadDashboard();
    void loadExceptions();
    const deferredLoadId = window.setTimeout(() => {
      void loadApprovals();
      void loadDuplicateApprovals();
      void loadWarrantyQueue();
    }, 350);

    return () => window.clearTimeout(deferredLoadId);
  }, [loadApprovals, loadDashboard, loadDuplicateApprovals, loadExceptions, loadWarrantyQueue]);

  useEffect(() => {
    if (!approvalsOpen && !warrantyQueueOpen) {
      return;
    }

    setApprovalClock(dayjs());
    const intervalId = window.setInterval(() => {
      setApprovalClock(dayjs());
    }, 60000);

    return () => window.clearInterval(intervalId);
  }, [approvalsOpen, warrantyQueueOpen]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('approvals') === '1' && canViewApprovalsInbox) {
      const nextEscalationFilter = params.get('approvalEscalation');
      if (nextEscalationFilter === 'NEEDS_FOLLOW_UP' || nextEscalationFilter === 'CRITICAL_ONLY') {
        setApprovalEscalationFilter(nextEscalationFilter);
      } else {
        setApprovalEscalationFilter('ALL');
      }
      setApprovalsOpen(true);
      void loadApprovals();
    }
  }, [canViewApprovalsInbox, loadApprovals, location.search]);

  const selectedAdminShops = useMemo(() => {
    if (!admin?.perShop?.length) {
      return [];
    }
    if (!isSystemAdmin) {
      return admin.perShop;
    }
    const allowedIds = new Set(normalizedDashboardShopIds);
    return admin.perShop.filter((row) => allowedIds.has(row.shopId));
  }, [admin?.perShop, isSystemAdmin, normalizedDashboardShopIds]);

  const aggregatedAdminSummary = useMemo(() => {
    if (!admin) {
      return null;
    }

    const isFullSystemScope =
      selectedAdminShops.length > 0 && selectedAdminShops.length === admin.perShop.length;

    return {
      month: admin.month,
      shops: selectedAdminShops.length,
      users: isFullSystemScope ? admin.users : null,
      salesCount: selectedAdminShops.reduce((sum, row) => sum + row.salesCount, 0),
      salesNet: selectedAdminShops.reduce((sum, row) => sum + row.salesValue, 0),
      purchaseCount: selectedAdminShops.reduce((sum, row) => sum + row.purchaseCount, 0),
      purchaseNet: selectedAdminShops.reduce((sum, row) => sum + row.purchaseValue, 0),
      serviceJobs: selectedAdminShops.reduce((sum, row) => sum + row.openServiceJobs, 0),
      lowStockItems: selectedAdminShops.reduce((sum, row) => sum + row.lowStockItems, 0),
      pendingTransfers: selectedAdminShops.reduce((sum, row) => sum + row.pendingTransfers, 0)
    };
  }, [admin, selectedAdminShops]);
  useEffect(() => {
    if (typeof window === 'undefined' || dashboardScrollRestoredRef.current) {
      return;
    }
    if (!(ownerDashboard?.headline && ownerDashboard?.lanes && ownerDashboard?.monthlyTrend && ownerDashboard?.shopRows) && !aggregatedAdminSummary && !shop) {
      return;
    }

    dashboardScrollRestoredRef.current = true;
    const savedScroll = initialDashboardPreferences.scrollY;
    if (savedScroll > 0) {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedScroll, behavior: 'auto' });
      });
    }
  }, [aggregatedAdminSummary, initialDashboardPreferences.scrollY, ownerDashboard, shop]);

  const topSalesShop = useMemo(() => {
    if (!selectedAdminShops.length) {
      return null;
    }
    return [...selectedAdminShops].sort((first, second) => second.salesValue - first.salesValue)[0];
  }, [selectedAdminShops]);

  const filteredAdminShops = useMemo(() => {
    const searchTerm = dashboardSearch.trim().toLowerCase();
    if (!searchTerm || !selectedAdminShops.length) {
      return selectedAdminShops;
    }

    return selectedAdminShops.filter((row) =>
      [
        row.shopCode,
        row.shopName,
        row.supportsSales ? 'sales' : '',
        row.supportsPurchasing ? 'purchase' : '',
        row.supportsServices ? 'service' : '',
        row.salesCount,
        row.salesValue,
        row.purchaseCount,
        row.purchaseValue,
        row.openServiceJobs,
        row.lowStockItems,
        row.pendingTransfers
      ]
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [dashboardSearch, selectedAdminShops]);

  const dashboardScopeLabel = useMemo(() => {
    if (!normalizedDashboardShopIds.length) {
      return 'No shops selected';
    }
    if (normalizedDashboardShopIds.length === shops.length) {
      return 'All shops';
    }
    if (normalizedDashboardShopIds.length === 1) {
      const onlyShop = shops.find((item) => item.id === normalizedDashboardShopIds[0]);
      return onlyShop ? `${onlyShop.code} - ${onlyShop.name}` : '1 shop selected';
    }
    return `${normalizedDashboardShopIds.length} shops selected`;
  }, [normalizedDashboardShopIds, shops]);
  const applyDashboardQuickRange = useCallback((range: 'TODAY' | 'MTD' | 'LAST_MONTH') => {
    const today = dayjs();
    if (range === 'TODAY') {
      setDashboardFrom(today.startOf('day'));
      setDashboardTo(today);
      return;
    }
    if (range === 'MTD') {
      setDashboardFrom(today.startOf('month'));
      setDashboardTo(today);
      return;
    }
    const lastMonth = today.subtract(1, 'month');
    setDashboardFrom(lastMonth.startOf('month'));
    setDashboardTo(lastMonth.endOf('month'));
  }, []);

  const ownerDashboardReady = Boolean(
    ownerDashboard?.headline && ownerDashboard?.lanes && ownerDashboard?.monthlyTrend && ownerDashboard?.shopRows
  );

  const ownerTrendMax = useMemo(() => {
    if (!ownerDashboardReady || !ownerDashboard?.monthlyTrend?.length) {
      return 1;
    }
    return (
      Math.max(
        ...ownerDashboard.monthlyTrend.flatMap((row) => [row.salesValue, row.purchaseValue, row.deliveryValue])
      ) || 1
    );
  }, [ownerDashboard?.monthlyTrend, ownerDashboardReady]);

  const ownerSalesMixTotal = useMemo(() => {
    if (!ownerDashboardReady || !ownerDashboard?.headline) {
      return 0;
    }
    return ownerDashboard.headline.cashSalesValue + ownerDashboard.headline.creditSalesValue;
  }, [ownerDashboard, ownerDashboardReady]);
  const ownerShopDetailModeLabel =
    dashboardFocusMode === 'ALL' ? 'All Views' : dashboardFocusMode === 'PERFORMANCE' ? 'Performance' : 'Operations';
  const ownerShopDetailMetrics = useMemo(() => {
    if (!ownerShopDetail) {
      return [];
    }

    const workshopActual = (ownerShopDetail.serviceLabourValue ?? 0) + (ownerShopDetail.servicePartsValue ?? 0);
    if (dashboardFocusMode === 'PERFORMANCE') {
      return [
        {
          key: 'sales',
          label: 'Sales',
          value: formatDashboardMoney(ownerShopDetail.salesValue),
          note: `${ownerShopDetail.salesCount} invoices`
        },
        {
          key: 'workshop',
          label: 'Workshop',
          value: formatDashboardMoney(workshopActual),
          note: `${ownerShopDetail.billedJobs ?? 0} billed • ${ownerShopDetail.openServiceJobs} open`
        },
        {
          key: 'purchases',
          label: 'Purchases',
          value: formatDashboardMoney(ownerShopDetail.purchaseValue),
          note: `${ownerShopDetail.purchaseCount} orders`
        },
        {
          key: 'payroll',
          label: 'Payroll Net',
          value: formatDashboardMoney(ownerShopDetail.payrollValue),
          note: `${ownerShopDetail.payrollCount} payroll records`
        }
      ];
    }

    if (dashboardFocusMode === 'OPERATIONS') {
      return [
        {
          key: 'open-jobs',
          label: 'Open Jobs',
          value: String(ownerShopDetail.openServiceJobs),
          note: `${ownerShopDetail.billedJobs ?? 0} billed • ${ownerShopDetail.recentServiceJobs?.length ?? 0} visible`
        },
        {
          key: 'receipt-queue',
          label: 'Receipt Queue',
          value: String(ownerShopDetail.purchaseSubmittedCount + ownerShopDetail.purchasePartialReceivedCount),
          note: `Draft ${ownerShopDetail.purchaseDraftCount} • Partial ${ownerShopDetail.purchasePartialReceivedCount}`
        },
        {
          key: 'low-stock',
          label: 'Low Stock',
          value: String(ownerShopDetail.lowStockItems),
          note: `${ownerShopDetail.lowStockFocus?.length ?? 0} focused rows`
        },
        {
          key: 'transfers',
          label: 'Transfers',
          value: String(ownerShopDetail.pendingTransfers),
          note: 'Internal movement pending'
        }
      ];
    }

    return [
      {
        key: 'sales',
        label: 'Sales',
        value: formatDashboardMoney(ownerShopDetail.salesValue),
        note: `${ownerShopDetail.salesCount} invoices`
      },
      {
        key: 'purchases',
        label: 'Purchases',
        value: formatDashboardMoney(ownerShopDetail.purchaseValue),
        note: `${ownerShopDetail.purchaseCount} orders`
      },
      {
        key: 'workshop',
        label: 'Workshop',
        value: formatDashboardMoney(workshopActual),
        note: `${ownerShopDetail.billedJobs ?? 0} billed • ${ownerShopDetail.openServiceJobs} open`
      },
      {
        key: 'low-stock',
        label: 'Low Stock',
        value: String(ownerShopDetail.lowStockItems),
        note: `${ownerShopDetail.pendingTransfers} pending transfers`
      }
    ];
  }, [dashboardFocusMode, ownerShopDetail]);
  const ownerShopDetailTargetRows = useMemo(() => {
    if (!ownerShopDetail) {
      return [];
    }
    return [
      { key: 'sales', label: 'Sales', actual: ownerShopDetail.salesValue, target: ownerShopDetail.salesTargetValue ?? 0 },
      {
        key: 'workshop',
        label: 'Workshop',
        actual: (ownerShopDetail.serviceLabourValue ?? 0) + (ownerShopDetail.servicePartsValue ?? 0),
        target: ownerShopDetail.workshopTargetValue ?? 0
      },
      { key: 'purchase', label: 'Purchase', actual: ownerShopDetail.purchaseValue, target: ownerShopDetail.purchaseTargetValue ?? 0 }
    ];
  }, [ownerShopDetail]);
  const showOwnerShopDetailTargets = dashboardFocusMode !== 'OPERATIONS';
  const showOwnerShopDetailSales = dashboardFocusMode !== 'OPERATIONS';
  const showOwnerShopDetailPurchases = dashboardFocusMode !== 'OPERATIONS';
  const showOwnerShopDetailDeliveries = dashboardFocusMode !== 'PERFORMANCE';
  const showOwnerShopDetailWorkshopQueue = true;
  const showOwnerShopDetailLowStock = dashboardFocusMode !== 'PERFORMANCE';

  const approvalItems = useMemo(
    () =>
      [...(approvals?.items ?? [])].sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.escalationRank !== second.escalationRank) {
          return first.escalationRank - second.escalationRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      }),
    [approvals?.items]
  );
  const approvalShopOptions = useMemo(
    () =>
      Array.from(
        approvalItems.reduce((map, item) => {
          if (!map.has(item.shopId)) {
            map.set(item.shopId, {
              value: item.shopId,
              label: `${item.shopCode} - ${item.shopName}`
            });
          }
          return map;
        }, new Map<string, { value: string; label: string }>())
      )
        .map(([, option]) => option)
        .sort((first, second) => first.label.localeCompare(second.label)),
    [approvalItems]
  );
  const approvalTypeOptions = useMemo(
    () =>
      Array.from(new Set(approvalItems.map((item) => item.kind)))
        .sort((first, second) => approvalKindLabel(first).localeCompare(approvalKindLabel(second)))
        .map((kind) => ({
          value: kind,
          label: approvalKindLabel(kind)
        })),
    [approvalItems]
  );
  const onlyMineShopIds = useMemo(() => {
    if (normalizedDashboardShopIds.length > 0) {
      return new Set(normalizedDashboardShopIds);
    }
    return selectedShopId ? new Set([selectedShopId]) : new Set<string>();
  }, [normalizedDashboardShopIds, selectedShopId]);
  const filteredApprovalItems = useMemo(
    () =>
      approvalItems.filter((item) => {
        if (approvalScopeFilter === 'ONLY_MINE') {
          if (item.reviewScope === 'DIRECT' || item.reviewScope === 'LANE') {
            if (!item.ownedByCurrentUser) {
              return false;
            }
          } else if (onlyMineShopIds.size > 0 && !onlyMineShopIds.has(item.shopId)) {
            return false;
          }
        }
        if (approvalShopFilter !== 'ALL' && item.shopId !== approvalShopFilter) {
          return false;
        }
        if (approvalTypeFilter !== 'ALL' && item.kind !== approvalTypeFilter) {
          return false;
        }
        if (approvalEscalationFilter === 'NEEDS_FOLLOW_UP' && item.escalationLevel === 'ON_TRACK') {
          return false;
        }
        if (approvalEscalationFilter === 'CRITICAL_ONLY' && item.escalationLevel !== 'CRITICAL') {
          return false;
        }
        return true;
      }),
    [approvalItems, approvalEscalationFilter, approvalScopeFilter, onlyMineShopIds, approvalShopFilter, approvalTypeFilter]
  );
  const warrantyQueueItems = useMemo(
    () =>
      [...(warrantyQueue?.items ?? [])].sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        if (first.escalationRank !== second.escalationRank) {
          return first.escalationRank - second.escalationRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      }),
    [warrantyQueue?.items]
  );
  const approvalSummary = useMemo(() => normalizeApprovalSummary(approvals?.summary), [approvals?.summary]);
  const filteredApprovalSummary = useMemo(() => {
    const priorities = filteredApprovalItems.reduce(
      (acc, item) => {
        acc[item.priority.toLowerCase() as 'high' | 'medium' | 'low'] += 1;
        return acc;
      },
      { high: 0, medium: 0, low: 0 }
    );
    const kindsMap = filteredApprovalItems.reduce<Record<string, number>>((acc, item) => {
      acc[item.kind] = (acc[item.kind] ?? 0) + 1;
      return acc;
    }, {});
    const escalations = filteredApprovalItems.reduce(
      (acc, item) => {
        if (item.escalationLevel === 'DUE_SOON') {
          acc.dueSoon += 1;
        } else if (item.escalationLevel === 'ESCALATED') {
          acc.escalated += 1;
        } else if (item.escalationLevel === 'CRITICAL') {
          acc.critical += 1;
        }
        return acc;
      },
      { dueSoon: 0, escalated: 0, critical: 0 }
    );

    return {
      total: filteredApprovalItems.length,
      priorities,
      escalations,
      kinds: Object.entries(kindsMap).map(([kind, count]) => ({
        kind: kind as DashboardApprovalKind,
        count
      }))
    };
  }, [filteredApprovalItems]);
  const warrantyQueueSummary = useMemo(
    () => normalizeApprovalSummary(warrantyQueue?.summary),
    [warrantyQueue?.summary]
  );
  const duplicateSummary = duplicateApprovals?.summary ?? {
    total: 0,
    kinds: []
  };
  const exceptionSummary = exceptions?.summary ?? {
    total: 0,
    priorities: { high: 0, medium: 0, low: 0 },
    kinds: [],
    states: { OPEN: 0, SNOOZED: 0, RESOLVED: 0 },
    buckets: {
      OPERATIONS_BLOCKER: 0,
      REVENUE_AT_RISK: 0,
      SUPPLY_RISK: 0,
      VENDOR_EXPOSURE: 0
    },
    focus: []
  };
  const exceptionKindOptions = useMemo(
    () =>
      exceptionSummary.kinds
        .slice()
        .sort((first, second) => exceptionKindLabel(first.kind).localeCompare(exceptionKindLabel(second.kind)))
        .map((entry) => ({
          value: entry.kind,
          label: `${exceptionKindLabel(entry.kind)} (${entry.count})`
        })),
    [exceptionSummary.kinds]
  );
  const filteredExceptionItems = useMemo(() => {
    const searchTerm = exceptionSearch.trim().toLowerCase();
    const sourceItems =
      exceptionStatusFilter === 'SNOOZED'
        ? (exceptions?.snoozedItems ?? [])
        : exceptionStatusFilter === 'RESOLVED'
          ? (exceptions?.resolvedItems ?? [])
          : (exceptions?.items ?? []);
    return sourceItems.filter((item) => {
      if (exceptionPriorityFilter !== 'ALL' && item.priority !== exceptionPriorityFilter) {
        return false;
      }
      if (exceptionKindFilter !== 'ALL' && item.kind !== exceptionKindFilter) {
        return false;
      }
      if (!searchTerm) {
        return true;
      }
      return [
        item.title,
        item.subtitle,
        item.shopCode,
        item.shopName,
        item.metricLabel,
        item.actionLabel,
        item.ownerLabel,
        item.assignedTo?.fullName,
        item.assignedTo?.username,
        item.workflowNote
      ]
        .join(' ')
        .toLowerCase()
        .includes(searchTerm);
    });
  }, [
    exceptionKindFilter,
    exceptionPriorityFilter,
    exceptionSearch,
    exceptionStatusFilter,
    exceptions?.items,
    exceptions?.resolvedItems,
    exceptions?.snoozedItems
  ]);
  const filteredExceptionTotal = filteredExceptionItems.length;

  const closeApprovalsDrawer = useCallback(() => {
    setApprovalsOpen(false);
    const params = new URLSearchParams(location.search);
    if (params.get('approvals') === '1') {
      params.delete('approvals');
      params.delete('approvalEscalation');
      navigate(
        {
          pathname: location.pathname,
          search: params.toString() ? `?${params.toString()}` : ''
        },
        { replace: true }
      );
    }
  }, [location.pathname, location.search, navigate]);

  const closeWarrantyQueueDrawer = useCallback(() => {
    setWarrantyQueueOpen(false);
  }, []);

  const reviewNoteIsRequired = useCallback(
    (item: DashboardApprovalItem, decision: 'APPROVE' | 'REJECT') =>
      item.notePolicy === 'ALWAYS_REQUIRED' ||
      (item.notePolicy === 'REJECT_REQUIRED' && decision === 'REJECT'),
    []
  );

  const submitApprovalReview = useCallback(
    async (item: DashboardApprovalItem, decision: 'APPROVE' | 'REJECT', rawNotes: string) => {
      const isWarrantyQueueItem = false;
      const reviewNotes = rawNotes.trim();
      const noteRequired = reviewNoteIsRequired(item, decision);
      if (noteRequired && reviewNotes.length < item.noteMinLength) {
        const detail = `Add at least ${item.noteMinLength} characters before ${decision === 'APPROVE' ? 'approving' : 'rejecting'} this item.`;
        if (isWarrantyQueueItem) {
          setWarrantyQueueFeedback({ type: 'error', message: detail });
        } else {
          setApprovalsFeedback({ type: 'error', message: detail });
        }
        message.error(detail);
        return;
      }

      setApprovalsSubmittingId(item.id);
      try {
        switch (item.kind) {
          case 'DAILY_CLOSING':
            await api.post(`/finance/daily-closing/${item.id}/review`, {
              shopId: item.shopId,
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'STOCK_ADJUSTMENT':
            await api.patch(`/inventory/adjustment-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'BULK_INVENTORY_IMPORT':
            await api.patch(`/inventory/bulk-import-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'PACKAGE_CHANGE':
            await api.patch(`/inventory/package-change-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'LEAVE_APPLICATION':
            await api.patch(`/hr/leave-applications/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'HR_APPROVAL_REQUEST':
            await api.patch(`/hr/approvals/${item.id}/review`, {
              status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'SHOWROOM_PURCHASE':
            await api.patch(`/showroom/approvals/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'PURCHASE_CANCELLATION':
            await api.post(`/purchases/cancel-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'PURCHASE_RETURN':
            await api.post(`/purchases/return-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'VOUCHER_CANCELLATION':
            await api.post(`/finance/voucher-cancellation-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'CREDIT_SALE_VOID':
            await api.post(`/sales/credit-void-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'TRANSFER_REQUEST':
            await api.patch(`/transfers/requests/${item.id}/review`, {
              decision,
              notes: reviewNotes || undefined
            });
            break;
          case 'SALE_RETURN':
            await api.post(`/sales/return-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'CUSTOMER_DELETE':
            await api.patch(`/customers/delete-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'PRODUCT_DELETE':
            await api.patch(`/inventory/part-delete-requests/${item.id}/review`, {
              decision,
              reviewNotes: reviewNotes || undefined
            });
            break;
          case 'WARRANTY_CLAIM':
            await api.patch(`/warranties/claims/${item.id}/review`, {
              status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
              reviewNotes
            });
            break;
          case 'SERVICE_PART_RETURN':
          case 'AHL_REVIEW':
            throw new Error('Use the specialized review action for this approval item.');
          default:
            throw new Error('Unsupported approval type');
        }

        const detail = `${approvalKindLabel(item.kind)} ${decision === 'APPROVE' ? 'approved' : 'rejected'} successfully.`;
        if (isWarrantyQueueItem) {
          setWarrantyQueueFeedback({ type: 'success', message: detail });
        } else {
          setApprovalsFeedback({ type: 'success', message: detail });
        }
        message.success(detail);
        setApprovalReviewState(null);
        setApprovalReviewNotes('');
        await Promise.all([loadApprovals(), loadDuplicateApprovals(), loadWarrantyQueue(), loadDashboard()]);
      } catch (error) {
        const detail = getApiErrorMessage(error, `Failed to ${decision === 'APPROVE' ? 'approve' : 'reject'} ${approvalKindLabel(item.kind).toLowerCase()}`);
        if (isWarrantyQueueItem) {
          setWarrantyQueueFeedback({ type: 'error', message: detail });
        } else {
          setApprovalsFeedback({ type: 'error', message: detail });
        }
        message.error(detail);
      } finally {
        setApprovalsSubmittingId(null);
      }
    },
    [loadApprovals, loadDashboard, loadDuplicateApprovals, loadWarrantyQueue, reviewNoteIsRequired]
  );

  const submitServiceReturnVerification = useCallback(
    async (item: DashboardApprovalItem) => {
      if (!item.context?.jobId || !item.context?.itemId) {
        const detail = 'This service return item is missing its job/item reference.';
        setApprovalsFeedback({ type: 'error', message: detail });
        message.error(detail);
        return;
      }

      setApprovalsSubmittingId(item.id);
      try {
        await api.post(`/services/jobs/${item.context.jobId}/items/${item.context.itemId}/confirm-return`);
        const detail = `${approvalKindLabel(item.kind)} completed successfully.`;
        setApprovalsFeedback({ type: 'success', message: detail });
        message.success('Service return verified');
        await Promise.all([loadApprovals(), loadDuplicateApprovals(), loadWarrantyQueue(), loadDashboard()]);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to verify service return');
        setApprovalsFeedback({ type: 'error', message: detail });
        message.error(detail);
      } finally {
        setApprovalsSubmittingId(null);
      }
    },
    [loadApprovals, loadDashboard, loadDuplicateApprovals, loadWarrantyQueue]
  );

  const openApprovalReassign = useCallback(async (item: DashboardApprovalItem) => {
    try {
      setApprovalsSubmittingId(item.id);
      const response = await api.get<DashboardApprovalReassignState>(`/hr/approvals/${item.id}/reassign-candidates`);
      setApprovalReassignState(response.data);
      setApprovalReassignTargetId('');
      setApprovalReassignReason('');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load approval reassignment options');
      setApprovalsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalsSubmittingId(null);
    }
  }, []);

  const submitApprovalReassign = useCallback(async () => {
    if (!approvalReassignState?.approval?.id) {
      return;
    }
    if (!approvalReassignTargetId) {
      message.error('Select the new reviewer first.');
      return;
    }
    if (approvalReassignReason.trim().length < 3) {
      message.error('Add a short reassignment reason.');
      return;
    }

    try {
      setApprovalsSubmittingId(approvalReassignState.approval.id);
      await api.patch(`/hr/approvals/${approvalReassignState.approval.id}/reassign`, {
        assignedToEmpId: approvalReassignTargetId,
        reason: approvalReassignReason.trim()
      });
      const detail = `Approval ${approvalReassignState.approval.requestNo} reassigned successfully.`;
      setApprovalsFeedback({ type: 'success', message: detail });
      message.success(detail);
      setApprovalReassignState(null);
      setApprovalReassignTargetId('');
      setApprovalReassignReason('');
      await Promise.all([loadApprovals(), loadDuplicateApprovals(), loadWarrantyQueue(), loadDashboard()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to reassign approval');
      setApprovalsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalsSubmittingId(null);
    }
  }, [
    approvalReassignReason,
    approvalReassignState,
    approvalReassignTargetId,
    loadApprovals,
    loadDashboard,
    loadDuplicateApprovals,
    loadWarrantyQueue
  ]);

  const submitAhlReview = useCallback(async () => {
    if (!ahlReviewState) {
      return;
    }

    const { item, approvedQuantity, rejectedQuantity, reviewNotes } = ahlReviewState;
    const quantityClaimed = Number(item.context?.quantityClaimed ?? 0);
    const submissionId = item.context?.ahlSubmissionId;

    if (!submissionId) {
      const detail = 'This AHL review item is missing its submission reference.';
      setWarrantyQueueFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    if (approvedQuantity + rejectedQuantity !== quantityClaimed) {
      const detail = `Approved qty + rejected qty must exactly match claimed qty ${quantityClaimed}.`;
      setWarrantyQueueFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    if (reviewNotes.trim().length < 3) {
      const detail = 'Add a short AHL review note before saving.';
      setWarrantyQueueFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setApprovalsSubmittingId(item.id);
    try {
      await api.patch(`/warranties/ahl-submissions/${submissionId}/claims/${item.id}/review`, {
        approvedQuantity,
        rejectedQuantity,
        reviewNotes: reviewNotes.trim()
      });
      const detail = 'AHL review saved successfully.';
      setWarrantyQueueFeedback({ type: 'success', message: detail });
      message.success(detail);
      setAhlReviewState(null);
      await Promise.all([loadApprovals(), loadDuplicateApprovals(), loadWarrantyQueue(), loadDashboard()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to save AHL review');
      setWarrantyQueueFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalsSubmittingId(null);
    }
  }, [ahlReviewState, loadApprovals, loadDashboard, loadDuplicateApprovals, loadWarrantyQueue]);

  const submitDuplicateCleanup = useCallback(async () => {
    if (!duplicateCleanupState) {
      return;
    }

    const reviewNotes = duplicateCleanupNotes.trim();
    if (reviewNotes.length < 5) {
      const detail = 'Add at least 5 characters before resolving this duplicate/conflict group.';
      setDuplicateCleanupFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const { group, keepRequestId } = duplicateCleanupState;
    const closeRequestIds = group.items
      .map((item) => item.requestId)
      .filter((requestId) => requestId !== keepRequestId);

    setDuplicateCleanupSubmitting(true);
    try {
      await api.post('/dashboard/approval-duplicates/cleanup', {
        groupKey: group.groupKey,
        keepRequestId,
        closeRequestIds,
        reviewNotes
      });
      const detail = `${duplicateGroupLabel(group.kind)} cleaned up successfully.`;
      setDuplicateCleanupFeedback({ type: 'success', message: detail });
      message.success(detail);
      setDuplicateCleanupState(null);
      setDuplicateCleanupNotes('');
      await Promise.all([loadApprovals(), loadDuplicateApprovals(), loadWarrantyQueue(), loadDashboard()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to resolve duplicate/conflicting approvals');
      setDuplicateCleanupFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDuplicateCleanupSubmitting(false);
    }
  }, [
    duplicateCleanupNotes,
    duplicateCleanupState,
    loadApprovals,
    loadDashboard,
    loadDuplicateApprovals,
    loadWarrantyQueue
  ]);

  const openExceptionOwnerModal = useCallback(
    async (item: DashboardExceptionItem) => {
      try {
        setExceptionActionSubmittingId(item.id);
        const response = await api.get<{
          candidates: DashboardExceptionOwnerCandidate[];
        }>('/dashboard/exceptions/owner-candidates', {
          params: {
            exceptionKey: item.id,
            kind: item.kind,
            shopId: item.shopId
          }
        });
        setExceptionOwnerState({
          item,
          candidates: response.data.candidates
        });
        setExceptionOwnerTargetId(item.assignedTo?.id ?? '');
        setExceptionOwnerNote(item.workflowNote ?? '');
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load exception owner candidates');
        setExceptionsFeedback({ type: 'error', message: detail });
        message.error(detail);
      } finally {
        setExceptionActionSubmittingId(null);
      }
    },
    []
  );

  const submitExceptionOwner = useCallback(async () => {
    if (!exceptionOwnerState) {
      return;
    }
    if (!exceptionOwnerTargetId) {
      message.error('Select the owner first.');
      return;
    }

    try {
      setExceptionActionSubmittingId(exceptionOwnerState.item.id);
      await api.patch('/dashboard/exceptions/assign', {
        exceptionKey: exceptionOwnerState.item.id,
        kind: exceptionOwnerState.item.kind,
        shopId: exceptionOwnerState.item.shopId,
        assignedToUserId: exceptionOwnerTargetId,
        note: exceptionOwnerNote.trim() || undefined
      });
      const detail = `Owner assigned for ${exceptionOwnerState.item.title}.`;
      setExceptionsFeedback({ type: 'success', message: detail });
      message.success(detail);
      setExceptionOwnerState(null);
      setExceptionOwnerTargetId('');
      setExceptionOwnerNote('');
      await loadExceptions();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to assign exception owner');
      setExceptionsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setExceptionActionSubmittingId(null);
    }
  }, [exceptionOwnerNote, exceptionOwnerState, exceptionOwnerTargetId, loadExceptions]);

  const submitExceptionSnooze = useCallback(async () => {
    if (!exceptionSnoozeState || !exceptionSnoozeUntil) {
      return;
    }
    if (!exceptionSnoozeUntil.isAfter(dayjs())) {
      message.error('Choose a future time for snoozing this exception.');
      return;
    }

    try {
      setExceptionActionSubmittingId(exceptionSnoozeState.item.id);
      await api.patch('/dashboard/exceptions/snooze', {
        exceptionKey: exceptionSnoozeState.item.id,
        kind: exceptionSnoozeState.item.kind,
        shopId: exceptionSnoozeState.item.shopId,
        snoozedUntil: exceptionSnoozeUntil.toISOString(),
        reason: exceptionSnoozeReason.trim() || undefined
      });
      const detail = `${exceptionSnoozeState.item.title} snoozed successfully.`;
      setExceptionsFeedback({ type: 'success', message: detail });
      message.success(detail);
      setExceptionSnoozeState(null);
      setExceptionSnoozeReason('');
      setExceptionSnoozeUntil(dayjs().add(4, 'hour'));
      await loadExceptions();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to snooze exception');
      setExceptionsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setExceptionActionSubmittingId(null);
    }
  }, [exceptionSnoozeReason, exceptionSnoozeState, exceptionSnoozeUntil, loadExceptions]);

  const submitExceptionResolve = useCallback(async () => {
    if (!exceptionResolveState) {
      return;
    }
    if (exceptionResolveNote.trim().length < 3) {
      message.error('Add a short resolution note.');
      return;
    }

    try {
      setExceptionActionSubmittingId(exceptionResolveState.item.id);
      await api.patch('/dashboard/exceptions/resolve', {
        exceptionKey: exceptionResolveState.item.id,
        kind: exceptionResolveState.item.kind,
        shopId: exceptionResolveState.item.shopId,
        note: exceptionResolveNote.trim()
      });
      const detail = `${exceptionResolveState.item.title} marked resolved.`;
      setExceptionsFeedback({ type: 'success', message: detail });
      message.success(detail);
      setExceptionResolveState(null);
      setExceptionResolveNote('');
      await loadExceptions();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to resolve exception');
      setExceptionsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setExceptionActionSubmittingId(null);
    }
  }, [exceptionResolveNote, exceptionResolveState, loadExceptions]);

  const reopenException = useCallback(
    async (item: DashboardExceptionItem) => {
      try {
        setExceptionActionSubmittingId(item.id);
        await api.patch('/dashboard/exceptions/reopen', {
          exceptionKey: item.id,
          kind: item.kind,
          shopId: item.shopId
        });
        const detail = `${item.title} reopened.`;
        setExceptionsFeedback({ type: 'success', message: detail });
        message.success(detail);
        await loadExceptions();
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to reopen exception');
        setExceptionsFeedback({ type: 'error', message: detail });
        message.error(detail);
      } finally {
        setExceptionActionSubmittingId(null);
      }
    },
    [loadExceptions]
  );

  const renderExceptionCenter = ({
    includeShopColumn,
    emptyMessage
  }: {
    includeShopColumn: boolean;
    emptyMessage: string;
  }) => {
    const exceptionHeadlineCards = [
      { key: 'open', label: 'Open', value: String(exceptionSummary.total) },
      { key: 'blockers', label: 'Blockers', value: String(exceptionSummary.buckets.OPERATIONS_BLOCKER) },
      { key: 'supply', label: 'Supply Risk', value: String(exceptionSummary.buckets.SUPPLY_RISK) },
      {
        key: 'revenue',
        label: 'Revenue / Vendor',
        value: String(exceptionSummary.buckets.REVENUE_AT_RISK + exceptionSummary.buckets.VENDOR_EXPOSURE)
      }
    ];
    const exceptionTopKinds = exceptionSummary.kinds.slice(0, 4);

    return (
    <Card
      className="dashboard-owner-panel dashboard-exception-shell"
      title="Exception Center"
      style={{ marginTop: 16 }}
      extra={
        <Space wrap>
          <Tag color="default">Snoozed {exceptionSummary.states.SNOOZED}</Tag>
          <Tag color="green">Resolved {exceptionSummary.states.RESOLVED}</Tag>
        </Space>
      }
    >
      {exceptionsFeedback ? <Alert type={exceptionsFeedback.type} showIcon message={exceptionsFeedback.message} style={{ marginBottom: 12 }} /> : null}

      <div className="dashboard-exception-summary-grid">
        {exceptionHeadlineCards.map((item) => (
          <div key={item.key} className="dashboard-exception-summary-card">
            <span>{item.label}</span>
            <strong>{exceptionsLoading ? '...' : item.value}</strong>
          </div>
        ))}
      </div>

      <Alert
        showIcon
        type={exceptionSummary.total > 0 ? 'warning' : 'success'}
        style={{ marginBottom: 12 }}
        message={
          exceptionSummary.total > 0
            ? 'This is the daily management punch-list. Start with the focus cards below, then clear the remaining filtered exceptions.'
            : emptyMessage
        }
      />

      <div className="dashboard-exception-priority-strip">
        <Tag color="red">High {exceptionSummary.priorities.high}</Tag>
        <Tag color="gold">Medium {exceptionSummary.priorities.medium}</Tag>
        <Tag color="blue">Low {exceptionSummary.priorities.low}</Tag>
      </div>

      {canOpenInventory && (selectedDashboardShopId || selectedShopId) ? (
        <Space wrap style={{ marginBottom: 12 }}>
          <Button
            size="small"
            onClick={() => {
              const targetShopId = selectedDashboardShopId || selectedShopId;
              if (!targetShopId) {
                return;
              }
              if (selectedShopId !== targetShopId) {
                setSelectedShopId(targetShopId);
              }
              navigate(
                `/inventory?stockView=missing-reorder-levels&openReorderSetup=1&shopId=${encodeURIComponent(targetShopId)}`
              );
            }}
          >
            Missing Reorder Levels
          </Button>
        </Space>
      ) : null}

      {exceptionSummary.focus.length > 0 ? (
        <>
          <Typography.Text strong style={{ display: 'block', marginBottom: 10 }}>
            What needs action first
          </Typography.Text>
          <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
            {exceptionSummary.focus.map((focus) => (
              <Col xs={24} lg={8} key={focus.kind}>
                <Card
                  className="dashboard-exception-focus-card"
                  size="small"
                  style={{
                    borderRadius: 14,
                    border: `1px solid ${focus.priority === 'HIGH' ? '#fecaca' : focus.priority === 'MEDIUM' ? '#fde68a' : '#bfdbfe'}`,
                    background:
                      focus.priority === 'HIGH'
                        ? 'linear-gradient(135deg, #fff5f5 0%, #fff1f2 100%)'
                        : focus.priority === 'MEDIUM'
                          ? 'linear-gradient(135deg, #fffaf0 0%, #fffbeb 100%)'
                          : 'linear-gradient(135deg, #f8fbff 0%, #eff6ff 100%)'
                  }}
                >
                  <Space direction="vertical" size={4} style={{ width: '100%' }}>
                    <Space wrap>
                      <Tag color={exceptionPriorityColor(focus.priority)}>{focus.priority}</Tag>
                      <Tag>{exceptionBucketLabel(focus.bucket)}</Tag>
                    </Space>
                    <Typography.Text strong>{focus.label}</Typography.Text>
                    <Typography.Text type="secondary">
                      {focus.count} open {focus.count === 1 ? 'item' : 'items'} • {focus.ownerLabel}
                    </Typography.Text>
                    <Typography.Text>{focus.actionLabel}</Typography.Text>
                    <Button size="small" type="primary" onClick={() => navigate(focus.openRoute)}>
                      Open Work Area
                    </Button>
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        </>
      ) : null}

      <div className="dashboard-toolbar-card" style={{ marginTop: 0, marginBottom: 12, padding: 12 }}>
        <div className="dashboard-toolbar-section">
          <Typography.Text type="secondary" className="dashboard-toolbar-label">
            Workflow State
          </Typography.Text>
          <Radio.Group
            optionType="button"
            buttonStyle="solid"
            value={exceptionStatusFilter}
            onChange={(event) => setExceptionStatusFilter(event.target.value)}
            options={[
              { label: `Open (${exceptionSummary.states.OPEN})`, value: 'OPEN' },
              { label: `Snoozed (${exceptionSummary.states.SNOOZED})`, value: 'SNOOZED' },
              { label: `Resolved (${exceptionSummary.states.RESOLVED})`, value: 'RESOLVED' }
            ]}
          />
        </div>
        <div className="dashboard-toolbar-section">
          <Typography.Text type="secondary" className="dashboard-toolbar-label">
            Priority
          </Typography.Text>
          <Select
            value={exceptionPriorityFilter}
            onChange={(value) => setExceptionPriorityFilter(value)}
            options={[
              { value: 'ALL', label: 'All priorities' },
              { value: 'HIGH', label: 'High only' },
              { value: 'MEDIUM', label: 'Medium only' },
              { value: 'LOW', label: 'Low only' }
            ]}
          />
        </div>
        <div className="dashboard-toolbar-section">
          <Typography.Text type="secondary" className="dashboard-toolbar-label">
            Exception Type
          </Typography.Text>
          <Select
            value={exceptionKindFilter}
            onChange={(value) => setExceptionKindFilter(value)}
            options={[{ value: 'ALL', label: 'All exception types' }, ...exceptionKindOptions]}
          />
        </div>
        <div className="dashboard-toolbar-section" style={{ flex: '2 1 240px' }}>
          <Typography.Text type="secondary" className="dashboard-toolbar-label">
            Search
          </Typography.Text>
          <Input.Search
            allowClear
            placeholder="Search shop, item, action, owner..."
            value={exceptionSearch}
            onChange={(event) => setExceptionSearch(event.target.value)}
          />
        </div>
      </div>

      {exceptionTopKinds.length > 0 ? (
        <Typography.Text type="secondary" className="dashboard-exception-kind-summary">
          Top types: {exceptionTopKinds.map((entry) => `${exceptionKindLabel(entry.kind)} (${entry.count})`).join(' • ')}
        </Typography.Text>
      ) : null}

      <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>
        Showing {filteredExceptionTotal} {exceptionWorkflowStatusLabel(exceptionStatusFilter).toLowerCase()} exception{filteredExceptionTotal === 1 ? '' : 's'}.
      </Typography.Text>

      <Table
        className="dashboard-exception-table"
        size="small"
        rowKey="id"
        loading={exceptionsLoading}
        pagination={{ pageSize: 6, hideOnSinglePage: true }}
        dataSource={filteredExceptionItems}
        locale={{ emptyText: 'No exceptions match the current filters.' }}
        columns={[
          {
            title: 'Priority',
            width: 120,
            render: (_, row: DashboardExceptionItem) => (
              <Space direction="vertical" size={4}>
                <Tag color={exceptionPriorityColor(row.priority)}>{row.priority}</Tag>
                <Tag color={exceptionWorkflowStatusColor(row.workflowStatus)}>
                  {exceptionWorkflowStatusLabel(row.workflowStatus)}
                </Tag>
              </Space>
            )
          },
          {
            title: 'What Needs Action',
            render: (_, row: DashboardExceptionItem) => (
              <Space direction="vertical" size={2}>
                <Typography.Text strong>{row.title}</Typography.Text>
                <Typography.Text type="secondary">{row.subtitle}</Typography.Text>
                <Typography.Text>{row.actionLabel}</Typography.Text>
              </Space>
            )
          },
          ...(includeShopColumn
            ? [
                {
                  title: 'Shop',
                  width: 180,
                  render: (_: unknown, row: DashboardExceptionItem) => <Typography.Text>{row.shopCode}</Typography.Text>
                }
              ]
            : []),
          {
            title: 'Owner',
            width: 220,
            render: (_, row: DashboardExceptionItem) => (
              <Space direction="vertical" size={0}>
                <Typography.Text>{row.assignedTo?.fullName || row.ownerLabel}</Typography.Text>
                {row.assignedTo ? (
                  <Typography.Text type="secondary">@{row.assignedTo.username}</Typography.Text>
                ) : (
                  <Typography.Text type="secondary">Suggested owner lane</Typography.Text>
                )}
              </Space>
            )
          },
          {
            title: 'Signal',
            width: 240,
            render: (_, row: DashboardExceptionItem) => (
              <Space direction="vertical" size={0}>
                <Typography.Text>{row.metricLabel || '-'}</Typography.Text>
                <Typography.Text type="secondary">{row.ageLabel || exceptionBucketLabel(row.bucket)}</Typography.Text>
                {row.workflowStatus === 'SNOOZED' && row.snoozedUntil ? (
                  <Typography.Text type="secondary">Until {dayjs(row.snoozedUntil).format('DD MMM, hh:mm A')}</Typography.Text>
                ) : null}
                {row.workflowStatus === 'RESOLVED' && row.resolvedAt ? (
                  <Typography.Text type="secondary">Resolved {dayjs(row.resolvedAt).format('DD MMM, hh:mm A')}</Typography.Text>
                ) : null}
                {row.workflowNote ? <Typography.Text type="secondary">{row.workflowNote}</Typography.Text> : null}
              </Space>
            )
          },
          {
            title: 'Action',
            width: 260,
            render: (_, row: DashboardExceptionItem) => (
              <Space wrap>
                <Button size="small" type="primary" onClick={() => navigate(row.openRoute)}>
                  Open
                </Button>
                {row.workflowStatus === 'OPEN' && canManageExceptions ? (
                  <>
                    <Button
                      size="small"
                      loading={exceptionActionSubmittingId === row.id}
                      onClick={() => void openExceptionOwnerModal(row)}
                    >
                      Assign
                    </Button>
                    <Button
                      size="small"
                      onClick={() => {
                        setExceptionSnoozeState({ item: row });
                        setExceptionSnoozeUntil(dayjs().add(4, 'hour'));
                        setExceptionSnoozeReason('');
                      }}
                    >
                      Snooze
                    </Button>
                    <Button
                      size="small"
                      onClick={() => {
                        setExceptionResolveState({ item: row });
                        setExceptionResolveNote('');
                      }}
                    >
                      Resolve
                    </Button>
                  </>
                ) : null}
                {row.workflowStatus !== 'OPEN' && canManageExceptions ? (
                  <>
                    <Button
                      size="small"
                      loading={exceptionActionSubmittingId === row.id}
                      onClick={() => void reopenException(row)}
                    >
                      Reopen
                    </Button>
                    {row.workflowStatus === 'SNOOZED' ? (
                      <Button
                        size="small"
                        onClick={() => {
                          setExceptionResolveState({ item: row });
                          setExceptionResolveNote('');
                        }}
                      >
                        Resolve
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </Space>
            )
          }
        ]}
      />
    </Card>
    );
  };

  const renderOwnerDashboard = () => {
    if (!ownerDashboardReady || !ownerDashboard) {
      return null;
    }

    const showPerformanceBlocks = dashboardFocusMode !== 'OPERATIONS';
    const showOperationsBlocks = dashboardFocusMode !== 'PERFORMANCE';
    const dashboardModeLabel =
      dashboardFocusMode === 'ALL' ? 'All Views' : dashboardFocusMode === 'PERFORMANCE' ? 'Performance' : 'Operations';
    const dashboardModeSubtitle =
      dashboardFocusMode === 'ALL'
        ? `Executive view for ${ownerDashboard.rangeLabel}. Primary KPIs stay visible here; hover or drill in for the supporting detail.`
        : dashboardFocusMode === 'PERFORMANCE'
          ? `Performance view for ${ownerDashboard.rangeLabel}. Commercial movement, mix, targets, and leaderboard stay front and center.`
          : `Operations view for ${ownerDashboard.rangeLabel}. Receipt pressure, workshop flow, and exception follow-up stay in focus.`;
    const workshopHeadlineTotal = ownerDashboard.headline.serviceLabourValue + ownerDashboard.headline.servicePartsValue;
    const operationalPressureCount =
      ownerDashboard.headline.lowStockItems +
      ownerDashboard.headline.pendingTransfers +
      ownerDashboard.headline.pendingReceiptOrders;
    const cashSalesShare = ownerSalesMixTotal > 0 ? (ownerDashboard.headline.cashSalesValue / ownerSalesMixTotal) * 100 : 0;
    const creditSalesShare = ownerSalesMixTotal > 0 ? (ownerDashboard.headline.creditSalesValue / ownerSalesMixTotal) * 100 : 0;
    const openMonthlyMetricReport = (
      reportKey: string,
      point: OwnerDashboardTrendPoint,
      extraParams?: Record<string, string>
    ) => {
      const monthStart = dayjs(`${point.monthKey}-01`).startOf('month');
      const monthEnd = monthStart.endOf('month');
      openDashboardReport(reportKey, {
        from: monthStart.startOf('day').toISOString(),
        to: monthEnd.endOf('day').toISOString(),
        ...(extraParams ?? {})
      });
    };
    const buildShopHoverRows = (row: OwnerDashboardShopRow) => [
      { label: 'Sales', value: formatDashboardMoney(row.salesValue) },
      { label: 'Purchases', value: formatDashboardMoney(row.purchaseValue) },
      { label: 'Deliveries', value: formatDashboardMoney(row.deliveryValue) },
      { label: 'Cash Sales', value: formatDashboardMoney(row.cashSalesValue) },
      { label: 'Credit Sales', value: formatDashboardMoney(row.creditSalesValue) },
      { label: 'Workshop', value: formatDashboardMoney(row.serviceLabourValue + row.servicePartsValue) },
      { label: 'Low Stock', value: String(row.lowStockItems) },
      { label: 'Pending Receive', value: String(row.pendingReceiptOrders) },
      { label: 'Transfers', value: String(row.pendingTransfers) }
    ];
    const ownerSummaryCards = [
      {
        key: 'sales',
        label: 'Sales',
        value: formatDashboardMoneyCompact(ownerDashboard.headline.salesValue),
        note: `${ownerDashboard.headline.salesCount} invoices`,
        onClick: () => openDashboardReport('sales'),
        hoverRows: [
          { label: 'Sales Value', value: formatDashboardMoney(ownerDashboard.headline.salesValue) },
          { label: 'Invoices', value: String(ownerDashboard.headline.salesCount) },
          { label: 'Cash Sales', value: formatDashboardMoney(ownerDashboard.headline.cashSalesValue) },
          { label: 'Credit Sales', value: formatDashboardMoney(ownerDashboard.headline.creditSalesValue) }
        ]
      },
      {
        key: 'purchases',
        label: 'Purchases',
        value: formatDashboardMoneyCompact(ownerDashboard.headline.purchaseValue),
        note: `${ownerDashboard.headline.purchaseCount} orders`,
        onClick: () => openDashboardReport('purchase-invoices'),
        hoverRows: [
          { label: 'Purchase Value', value: formatDashboardMoney(ownerDashboard.headline.purchaseValue) },
          { label: 'Orders Raised', value: String(ownerDashboard.headline.purchaseCount) },
          { label: 'Pending Receive', value: String(ownerDashboard.headline.pendingReceiptOrders) },
          { label: 'Overdue Receive', value: String(ownerDashboard.headline.overdueReceiptOrders) }
        ]
      },
      {
        key: 'deliveries',
        label: 'Deliveries',
        value: formatDashboardMoneyCompact(ownerDashboard.headline.deliveryValue),
        note: `${ownerDashboard.headline.deliveryCount} receipts`,
        onClick: () => openDashboardReport('purchase-invoices'),
        hoverRows: [
          { label: 'Delivery Value', value: formatDashboardMoney(ownerDashboard.headline.deliveryValue) },
          { label: 'Receipts', value: String(ownerDashboard.headline.deliveryCount) },
          { label: 'Pending Receive', value: String(ownerDashboard.headline.pendingReceiptOrders) }
        ]
      },
      {
        key: 'workshop',
        label: 'Workshop Billing',
        value: formatDashboardMoneyCompact(workshopHeadlineTotal),
        note: `${ownerDashboard.headline.billedJobs} billed jobs`,
        onClick: () => openDashboardReport('parts-labour-sales'),
        hoverRows: [
          { label: 'Labour Billing', value: formatDashboardMoney(ownerDashboard.headline.serviceLabourValue) },
          { label: 'Parts Billing', value: formatDashboardMoney(ownerDashboard.headline.servicePartsValue) },
          { label: 'Billed Jobs', value: String(ownerDashboard.headline.billedJobs) },
          { label: 'Waiting Bill', value: String(ownerDashboard.headline.waitingBillJobs) }
        ]
      },
      {
        key: 'receivable',
        label: 'Receivable',
        value: formatDashboardMoneyCompact(ownerDashboard.headline.receivableValue),
        note: `Collected ${formatDashboardMoneyCompact(ownerDashboard.headline.collectedValue)}`,
        onClick: () => openDashboardReport('sales-ledger'),
        hoverRows: [
          { label: 'Outstanding', value: formatDashboardMoney(ownerDashboard.headline.receivableValue) },
          { label: 'Collected', value: formatDashboardMoney(ownerDashboard.headline.collectedValue) },
          { label: 'Credit Sales', value: formatDashboardMoney(ownerDashboard.headline.creditSalesValue) }
        ]
      },
      {
        key: 'pressure',
        label: 'Operational Pressure',
        value: String(operationalPressureCount),
        note: `${ownerDashboard.headline.lowStockItems} stock • ${ownerDashboard.headline.pendingReceiptOrders} receipts`,
        onClick: () => openDashboardReport('inventory-stock', { lowStockOnly: 'true' }),
        hoverRows: [
          { label: 'Low Stock', value: String(ownerDashboard.headline.lowStockItems) },
          { label: 'Pending Receive', value: String(ownerDashboard.headline.pendingReceiptOrders) },
          { label: 'Pending Transfers', value: String(ownerDashboard.headline.pendingTransfers) },
          { label: 'Overdue Receive', value: String(ownerDashboard.headline.overdueReceiptOrders) }
        ]
      }
    ];
    const visibleOwnerSummaryCards =
      dashboardFocusMode === 'PERFORMANCE'
        ? ownerSummaryCards.filter((card) => ['sales', 'workshop', 'receivable'].includes(card.key))
        : dashboardFocusMode === 'OPERATIONS'
          ? ownerSummaryCards.filter((card) => ['purchases', 'deliveries', 'pressure'].includes(card.key))
          : ownerSummaryCards;

    return (
      <div className="dashboard-owner-shell">
        <Card className="dashboard-owner-hero">
          <div className="dashboard-owner-hero__content">
            <div>
              <Typography.Text className="dashboard-owner-eyebrow">Owner Dashboard</Typography.Text>
              <Typography.Title level={3} style={{ margin: '6px 0 8px' }}>
                {dashboardScopeLabel}
              </Typography.Title>
              <Typography.Text className="dashboard-owner-subtitle">
                {dashboardModeSubtitle}
              </Typography.Text>
            </div>
            <div className="dashboard-owner-hero__meta">
              <div className="dashboard-owner-meta-pill">
                <span>Mode</span>
                <strong>{dashboardModeLabel}</strong>
              </div>
              <div className="dashboard-owner-meta-pill">
                <span>Shops</span>
                <strong>{ownerDashboard.shopRows.length}</strong>
              </div>
              <div className="dashboard-owner-meta-pill">
                <span>Updated</span>
                <strong>{ownerDashboard.generatedAt ? new Date(ownerDashboard.generatedAt).toLocaleTimeString() : '-'}</strong>
              </div>
            </div>
          </div>
        </Card>

        <div
          className={`dashboard-owner-summary-grid ${
            dashboardFocusMode === 'ALL' ? '' : 'dashboard-owner-summary-grid--focused'
          }`.trim()}
        >
          {visibleOwnerSummaryCards.map((card) => (
            <Tooltip
              key={card.key}
              placement="top"
              overlayClassName="dashboard-owner-tooltip"
              title={renderDashboardHoverCard(card.label, card.hoverRows, 'Click to open the related report.')}
            >
              <button type="button" className="dashboard-owner-summary-card" onClick={card.onClick}>
                <span>{card.label}</span>
                <strong>{card.value}</strong>
                <small>{card.note}</small>
              </button>
            </Tooltip>
          ))}
        </div>

        {/* ── Kimi Charts ── */}
        <KPICards ownerDashboard={ownerDashboard} formatMoney={formatDashboardMoney} openReport={openDashboardReport} />
        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <RevenueTrendChart ownerDashboard={ownerDashboard} formatMoney={formatDashboardMoney} openReport={openDashboardReport} />
          <SalesMixChart ownerDashboard={ownerDashboard} formatMoney={formatDashboardMoney} openReport={openDashboardReport} />
        </Row>
        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <WeeklyBarChart />
          <ShopPerformanceBars ownerDashboard={ownerDashboard} formatMoney={formatDashboardMoney} openReport={openDashboardReport} />
        </Row>

        <div className="dashboard-owner-shop-grid">
          {ownerDashboard.shopRows.map((row) => {
            const workshopActual = row.serviceLabourValue + row.servicePartsValue;
            const ownerWatchCount = row.lowStockItems + row.pendingReceiptOrders + row.pendingTransfers;
            const isPerformanceMode = dashboardFocusMode === 'PERFORMANCE';
            const isOperationsMode = dashboardFocusMode === 'OPERATIONS';
            const shopCardModeClass = isPerformanceMode
              ? 'dashboard-owner-shop-card--performance'
              : isOperationsMode
                ? 'dashboard-owner-shop-card--operations'
                : '';
            const targetRows = [
              { key: 'sales', label: 'Sales', actual: row.salesValue, target: row.salesTargetValue },
              { key: 'workshop', label: 'Workshop', actual: workshopActual, target: row.workshopTargetValue },
              { key: 'purchase', label: 'Purchase', actual: row.purchaseValue, target: row.purchaseTargetValue }
            ];
            const primaryMetrics = isPerformanceMode
              ? [
                  {
                    key: 'sales',
                    label: 'Sales',
                    value: formatDashboardMoneyCompact(row.salesValue),
                    note: `${row.salesCount} invoices`,
                    tone: 'sales'
                  },
                  {
                    key: 'workshop',
                    label: 'Workshop',
                    value: formatDashboardMoneyCompact(workshopActual),
                    note: `${row.billedJobs} billed, ${row.waitingBillJobs} waiting`,
                    tone: 'service'
                  },
                  {
                    key: 'receivable',
                    label: 'Receivable',
                    value: formatDashboardMoneyCompact(row.receivableValue),
                    note: `Collected ${formatDashboardMoneyCompact(row.collectedValue)}`,
                    tone: 'cash'
                  }
                ]
              : isOperationsMode
                ? [
                    {
                      key: 'purchases',
                      label: 'Purchases',
                      value: formatDashboardMoneyCompact(row.purchaseValue),
                      note: `${row.purchaseCount} orders`,
                      tone: 'purchases'
                    },
                    {
                      key: 'deliveries',
                      label: 'Deliveries',
                      value: formatDashboardMoneyCompact(row.deliveryValue),
                      note: `${row.deliveryCount} receipts`,
                      tone: 'deliveries'
                    },
                    {
                      key: 'pressure',
                      label: 'Owner Watch',
                      value: String(ownerWatchCount),
                      note: `${row.lowStockItems} stock • ${row.pendingReceiptOrders} receive`,
                      tone: 'risk'
                    }
                  ]
                : [
                    {
                      key: 'sales',
                      label: 'Sales',
                      value: formatDashboardMoneyCompact(row.salesValue),
                      note: `${row.salesCount} invoices`,
                      tone: 'sales'
                    },
                    {
                      key: 'purchases',
                      label: 'Purchases',
                      value: formatDashboardMoneyCompact(row.purchaseValue),
                      note: `${row.purchaseCount} orders`,
                      tone: 'purchases'
                    },
                    {
                      key: 'workshop',
                      label: 'Workshop',
                      value: formatDashboardMoneyCompact(workshopActual),
                      note: `${row.billedJobs} billed, ${row.waitingBillJobs} waiting`,
                      tone: 'service'
                    }
                  ];
            const supportRows = isPerformanceMode
              ? [
                  {
                    key: 'cash-credit',
                    label: 'Cash / Credit',
                    value: `${formatDashboardMoneyCompact(row.cashSalesValue)} / ${formatDashboardMoneyCompact(row.creditSalesValue)}`,
                    note: `${row.salesCount} invoices in range`
                  },
                  {
                    key: 'collected',
                    label: 'Collected',
                    value: formatDashboardMoneyCompact(row.collectedValue),
                    note: 'Recovered in range'
                  },
                  {
                    key: 'receivable',
                    label: 'Outstanding',
                    value: formatDashboardMoneyCompact(row.receivableValue),
                    note: `Momentum ${formatDashboardSignedPercent(row.salesChangePct)}`
                  },
                  {
                    key: 'owner-watch',
                    label: 'Billed / Waiting',
                    value: `${row.billedJobs} / ${row.waitingBillJobs}`,
                    note: `${row.openServiceJobs} open jobs`
                  }
                ]
              : isOperationsMode
                ? [
                    {
                      key: 'pending-receive',
                      label: 'Pending Receive',
                      value: String(row.pendingReceiptOrders),
                      note: `${row.deliveryCount} receipts posted`
                    },
                    {
                      key: 'open-jobs',
                      label: 'Open Jobs',
                      value: String(row.openServiceJobs),
                      note: `${row.waitingBillJobs} waiting bill`
                    },
                    {
                      key: 'low-stock',
                      label: 'Low Stock',
                      value: String(row.lowStockItems),
                      note: 'Managed reorder items'
                    },
                    {
                      key: 'transfers',
                      label: 'Transfers',
                      value: String(row.pendingTransfers),
                      note: 'Internal movement pending'
                    }
                  ]
                : [
              {
                key: 'deliveries',
                label: 'Deliveries',
                value: formatDashboardMoneyCompact(row.deliveryValue),
                note: `${row.deliveryCount} receipts`
              },
              {
                key: 'cash-credit',
                label: 'Cash / Credit',
                value: `${formatDashboardMoneyCompact(row.cashSalesValue)} / ${formatDashboardMoneyCompact(row.creditSalesValue)}`,
                note: `Collected ${formatDashboardMoneyCompact(row.collectedValue)}`
              },
              {
                key: 'receivable',
                label: 'Receivable',
                value: formatDashboardMoneyCompact(row.receivableValue),
                note: `Momentum ${formatDashboardSignedPercent(row.salesChangePct)}`
              },
              {
                key: 'owner-watch',
                label: 'Owner Watch',
                value: String(ownerWatchCount),
                note: `${row.lowStockItems} stock • ${row.pendingReceiptOrders} receive`
              }
            ];
            const showTargets = !isOperationsMode;
            const headlineLabel = isOperationsMode ? 'Operational Pressure' : 'Sales Momentum';
            const headlineValue = isOperationsMode ? String(ownerWatchCount) : formatDashboardSignedPercent(row.salesChangePct);

            return (
              <Tooltip
                key={row.shopId}
                placement="top"
                overlayClassName="dashboard-owner-tooltip"
                title={renderDashboardHoverCard(
                  `${row.shopCode} • ${row.shopName}`,
                  buildShopHoverRows(row),
                  'Click to open full shop detail.'
                )}
              >
                <Card
                  hoverable
                  className={`dashboard-owner-shop-card dashboard-owner-shop-card--interactive ${shopCardModeClass}`.trim()}
                  onClick={() => openOwnerShopDetail(row.shopId)}
                >
                  <div className="dashboard-owner-shop-card__header">
                    <div>
                      <Typography.Text className="dashboard-owner-shop-card__eyebrow">{row.shopCode}</Typography.Text>
                      <Typography.Title level={4} style={{ margin: '4px 0 6px' }}>
                        {row.shopName}
                      </Typography.Title>
                      <Space size={4} wrap>
                        {row.supportsServices ? <Tag color="purple">Workshop</Tag> : null}
                        {row.supportsSales ? <Tag color="green">Retail</Tag> : null}
                        {row.supportsPurchasing ? <Tag color="blue">Purchase</Tag> : null}
                      </Space>
                    </div>
                    <div className="dashboard-owner-shop-card__headline">
                      <div className="dashboard-owner-shop-card__headline-pill">
                        <span>{headlineLabel}</span>
                        <strong>{headlineValue}</strong>
                      </div>
                      <Button
                        size="small"
                        type="primary"
                        onClick={(event) => {
                          event.stopPropagation();
                          openOwnerShopDetail(row.shopId);
                        }}
                      >
                        Open Detail
                      </Button>
                    </div>
                  </div>

                  <div className="dashboard-owner-shop-card__metrics">
                    {primaryMetrics.map((metric) => (
                      <div
                        key={metric.key}
                        className={`dashboard-owner-shop-card__metric dashboard-owner-shop-card__metric--${metric.tone}`}
                      >
                        <span>{metric.label}</span>
                        <strong>{metric.value}</strong>
                        <small>{metric.note}</small>
                      </div>
                    ))}
                  </div>

                  <div
                    className={`dashboard-owner-shop-card__support-strip ${
                      dashboardFocusMode === 'ALL' ? '' : 'dashboard-owner-shop-card__support-strip--focused'
                    }`.trim()}
                  >
                    {supportRows.map((item) => (
                      <div key={item.key} className="dashboard-owner-shop-card__support-item">
                        <span>{item.label}</span>
                        <strong>{item.value}</strong>
                        <small>{item.note}</small>
                      </div>
                    ))}
                  </div>

                  {showTargets ? (
                    <div className="dashboard-owner-shop-card__targets">
                      <div className="dashboard-owner-shop-card__targets-header">
                        <Typography.Text strong>Target vs Actual</Typography.Text>
                        <Typography.Text type="secondary">{ownerDashboard.rangeLabel}</Typography.Text>
                      </div>
                      <div className="dashboard-owner-shop-card__targets-list">
                        {targetRows.map((item) => (
                          <div key={item.key} className="dashboard-owner-shop-card__target-row">
                            <div className="dashboard-owner-shop-card__target-main">
                              <span>{item.label}</span>
                              <strong>{formatDashboardMoneyCompact(item.actual)}</strong>
                            </div>
                            <div className="dashboard-owner-shop-card__target-meta">
                              <small>Target {formatDashboardMoneyCompact(item.target)}</small>
                              <small
                                className={`dashboard-owner-shop-card__target-status dashboard-owner-shop-card__target-status--${getDashboardTargetTone(
                                  item.actual,
                                  item.target
                                )}`}
                              >
                                {formatDashboardTargetTrack(item.actual, item.target)}
                              </small>
                            </div>
                            <div className="dashboard-owner-shop-card__target-bar">
                              <div
                                className={`dashboard-owner-shop-card__target-bar-fill dashboard-owner-shop-card__target-bar-fill--${getDashboardTargetTone(
                                  item.actual,
                                  item.target
                                )}`}
                                style={{ width: `${getDashboardTargetProgress(item.actual, item.target)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </Card>
              </Tooltip>
            );
          })}
        </div>

        {(showPerformanceBlocks || showOperationsBlocks) ? (
          <Row gutter={[16, 16]} style={{ marginTop: 4 }}>
            {showPerformanceBlocks ? (
              <Col xs={24} xl={16}>
                <Card title="Business Movement (Last 6 Months)" className="dashboard-owner-panel">
                  <div className="dashboard-owner-legend">
                    <span><i className="dashboard-owner-legend__dot dashboard-owner-legend__dot--sales" />Sales</span>
                    <span><i className="dashboard-owner-legend__dot dashboard-owner-legend__dot--purchases" />Purchases</span>
                    <span><i className="dashboard-owner-legend__dot dashboard-owner-legend__dot--deliveries" />Deliveries</span>
                  </div>
                  <div className="dashboard-owner-trend">
                    {ownerDashboard.monthlyTrend.map((point) => (
                      <Tooltip
                        key={point.monthKey}
                        placement="top"
                        overlayClassName="dashboard-owner-tooltip"
                        title={renderDashboardHoverCard(`Business Movement • ${point.monthLabel}`, [
                          { label: 'Sales', value: formatDashboardMoney(point.salesValue) },
                          { label: 'Purchases', value: formatDashboardMoney(point.purchaseValue) },
                          { label: 'Deliveries', value: formatDashboardMoney(point.deliveryValue) },
                          { label: 'Invoices', value: String(point.salesCount) },
                          { label: 'Purchase Orders', value: String(point.purchaseCount) },
                          { label: 'Billed Jobs', value: String(point.billedJobs) }
                        ], 'Click a colored bar to open the matching report for this month.')}
                      >
                        <div className="dashboard-owner-trend__month dashboard-owner-trend__month--interactive">
                          <div className="dashboard-owner-trend__bars">
                            <div
                              className="dashboard-owner-trend__bar dashboard-owner-trend__bar--sales dashboard-owner-trend__bar--interactive"
                              style={{ height: `${Math.max((point.salesValue / ownerTrendMax) * 180, point.salesValue > 0 ? 14 : 0)}px` }}
                              onClick={(event) => {
                                event.stopPropagation();
                                openMonthlyMetricReport('sales', point);
                              }}
                            />
                            <div
                              className="dashboard-owner-trend__bar dashboard-owner-trend__bar--purchases dashboard-owner-trend__bar--interactive"
                              style={{ height: `${Math.max((point.purchaseValue / ownerTrendMax) * 180, point.purchaseValue > 0 ? 14 : 0)}px` }}
                              onClick={(event) => {
                                event.stopPropagation();
                                openMonthlyMetricReport('purchase-invoices', point);
                              }}
                            />
                            <div
                              className="dashboard-owner-trend__bar dashboard-owner-trend__bar--deliveries dashboard-owner-trend__bar--interactive"
                              style={{ height: `${Math.max((point.deliveryValue / ownerTrendMax) * 180, point.deliveryValue > 0 ? 14 : 0)}px` }}
                              onClick={(event) => {
                                event.stopPropagation();
                                openMonthlyMetricReport('purchase-invoices', point);
                              }}
                            />
                          </div>
                          <Typography.Text className="dashboard-owner-trend__label">{point.monthLabel}</Typography.Text>
                        </div>
                      </Tooltip>
                    ))}
                  </div>
                  <Typography.Text className="dashboard-owner-chart-note">
                    Hover for values. Click a colored bar to open that month’s report.
                  </Typography.Text>
                </Card>
              </Col>
            ) : null}
            {showPerformanceBlocks ? (
              <Col xs={24} xl={8}>
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Card title="Sales Mix" className="dashboard-owner-panel">
                    <div className="dashboard-owner-mix">
                      <Tooltip
                        placement="top"
                        overlayClassName="dashboard-owner-tooltip"
                        title={renderDashboardHoverCard('Sales Mix', [
                          { label: 'Cash Sales', value: `${formatDashboardMoney(ownerDashboard.headline.cashSalesValue)} • ${cashSalesShare.toFixed(1)}%` },
                          { label: 'Credit Sales', value: `${formatDashboardMoney(ownerDashboard.headline.creditSalesValue)} • ${creditSalesShare.toFixed(1)}%` },
                          { label: 'Collected', value: formatDashboardMoney(ownerDashboard.headline.collectedValue) },
                          { label: 'Receivable', value: formatDashboardMoney(ownerDashboard.headline.receivableValue) }
                        ])}
                      >
                        <div className="dashboard-owner-mix__stack dashboard-owner-mix__stack--interactive">
                          <div
                            className="dashboard-owner-mix__segment dashboard-owner-mix__segment--cash"
                            style={{
                              width: `${cashSalesShare}%`
                            }}
                            onClick={() => openDashboardReport('sale-invoices', { saleType: 'CASH' })}
                          />
                          <div
                            className="dashboard-owner-mix__segment dashboard-owner-mix__segment--credit"
                            style={{
                              width: `${creditSalesShare}%`
                            }}
                            onClick={() => openDashboardReport('sale-invoices', { saleType: 'CREDIT' })}
                          />
                        </div>
                      </Tooltip>
                      <div className="dashboard-owner-mix__rows dashboard-owner-mix__rows--compact">
                        <Tooltip
                          placement="top"
                          overlayClassName="dashboard-owner-tooltip"
                          title={renderDashboardHoverCard('Cash / Credit Mix', [
                            { label: 'Amount', value: formatDashboardMoney(ownerDashboard.headline.cashSalesValue) },
                            { label: 'Mix Share', value: `${cashSalesShare.toFixed(1)}%` },
                            { label: 'Credit Sales', value: formatDashboardMoney(ownerDashboard.headline.creditSalesValue) },
                            { label: 'Credit Share', value: `${creditSalesShare.toFixed(1)}%` }
                          ])}
                        >
                          <div
                            className="dashboard-owner-mix__row dashboard-owner-mix__row--interactive dashboard-owner-mix__row--comparison"
                            onClick={() => openDashboardReport('sale-invoices')}
                          >
                            <div className="dashboard-owner-mix__row-header">
                              <Typography.Text strong>Cash / Credit</Typography.Text>
                              <Typography.Text type="secondary">Sales split</Typography.Text>
                            </div>
                            <div className="dashboard-owner-mix__row-values">
                              <div>
                                <span>Cash</span>
                                <strong>{formatDashboardMoneyCompact(ownerDashboard.headline.cashSalesValue)}</strong>
                              </div>
                              <div>
                                <span>Credit</span>
                                <strong>{formatDashboardMoneyCompact(ownerDashboard.headline.creditSalesValue)}</strong>
                              </div>
                            </div>
                          </div>
                        </Tooltip>
                        <Tooltip
                          placement="top"
                          overlayClassName="dashboard-owner-tooltip"
                          title={renderDashboardHoverCard('Collection / Receivable', [
                            { label: 'Collected', value: formatDashboardMoney(ownerDashboard.headline.collectedValue) },
                            { label: 'Receivable', value: formatDashboardMoney(ownerDashboard.headline.receivableValue) },
                            { label: 'Cash Sales', value: formatDashboardMoney(ownerDashboard.headline.cashSalesValue) },
                            { label: 'Credit Sales', value: formatDashboardMoney(ownerDashboard.headline.creditSalesValue) }
                          ])}
                        >
                          <div
                            className="dashboard-owner-mix__row dashboard-owner-mix__row--interactive dashboard-owner-mix__row--comparison"
                            onClick={() => openDashboardReport('sales-ledger')}
                          >
                            <div className="dashboard-owner-mix__row-header">
                              <Typography.Text strong>Collection Health</Typography.Text>
                              <Typography.Text type="secondary">Collected vs due</Typography.Text>
                            </div>
                            <div className="dashboard-owner-mix__row-values">
                              <div>
                                <span>Collected</span>
                                <strong>{formatDashboardMoneyCompact(ownerDashboard.headline.collectedValue)}</strong>
                              </div>
                              <div>
                                <span>Receivable</span>
                                <strong>{formatDashboardMoneyCompact(ownerDashboard.headline.receivableValue)}</strong>
                              </div>
                            </div>
                          </div>
                        </Tooltip>
                      </div>
                    </div>
                  </Card>
                  {showOperationsBlocks ? (
                    <Card title="Purchase & Delivery Pipeline" className="dashboard-owner-panel">
                      <div className="dashboard-owner-pipeline dashboard-owner-pipeline--compact">
                        <Tooltip
                          placement="top"
                          overlayClassName="dashboard-owner-tooltip"
                          title={renderDashboardHoverCard('Orders vs Deliveries', [
                            { label: 'Purchase Orders', value: String(ownerDashboard.lanes.purchasing.orders) },
                            { label: 'Purchase Value', value: formatDashboardMoney(ownerDashboard.lanes.purchasing.purchaseValue) },
                            { label: 'Deliveries Posted', value: String(ownerDashboard.lanes.purchasing.deliveries) },
                            { label: 'Delivery Value', value: formatDashboardMoney(ownerDashboard.lanes.purchasing.deliveryValue) },
                            { label: 'Partial Receipt', value: String(ownerDashboard.lanes.purchasing.partialReceiptOrders) }
                          ])}
                        >
                          <div
                            className="dashboard-owner-pipeline__item dashboard-owner-pipeline__item--interactive dashboard-owner-pipeline__item--comparison"
                            onClick={() => openDashboardReport('purchase-invoices')}
                          >
                            <div className="dashboard-owner-pipeline__item-header">
                              <span>Orders vs Deliveries</span>
                              <small>Value + count</small>
                            </div>
                            <div className="dashboard-owner-pipeline__item-values">
                              <div>
                                <em>Orders</em>
                                <strong>{ownerDashboard.lanes.purchasing.orders}</strong>
                              </div>
                              <div>
                                <em>Deliveries</em>
                                <strong>{ownerDashboard.lanes.purchasing.deliveries}</strong>
                              </div>
                            </div>
                          </div>
                        </Tooltip>
                        <Tooltip
                          placement="top"
                          overlayClassName="dashboard-owner-tooltip"
                          title={renderDashboardHoverCard('Awaiting vs Overdue Receive', [
                            { label: 'Pending Receive', value: String(ownerDashboard.headline.pendingReceiptOrders) },
                            { label: 'Overdue Orders', value: String(ownerDashboard.headline.overdueReceiptOrders) },
                            { label: 'Partial Receipt', value: String(ownerDashboard.lanes.purchasing.partialReceiptOrders) }
                          ])}
                        >
                          <div
                            className="dashboard-owner-pipeline__item dashboard-owner-pipeline__item--interactive dashboard-owner-pipeline__item--comparison"
                            onClick={() => openDashboardReport('purchase-invoices')}
                          >
                            <div className="dashboard-owner-pipeline__item-header">
                              <span>Awaiting vs Overdue</span>
                              <small>Receipt pressure</small>
                            </div>
                            <div className="dashboard-owner-pipeline__item-values">
                              <div>
                                <em>Awaiting</em>
                                <strong>{ownerDashboard.headline.pendingReceiptOrders}</strong>
                              </div>
                              <div>
                                <em>Overdue</em>
                                <strong>{ownerDashboard.headline.overdueReceiptOrders}</strong>
                              </div>
                            </div>
                          </div>
                        </Tooltip>
                      </div>
                    </Card>
                  ) : null}
                </Space>
              </Col>
            ) : null}
            {!showPerformanceBlocks && showOperationsBlocks ? (
              <Col xs={24}>
                <Card title="Purchase & Delivery Pipeline" className="dashboard-owner-panel">
                  <div className="dashboard-owner-pipeline dashboard-owner-pipeline--compact">
                    <Tooltip
                      placement="top"
                      overlayClassName="dashboard-owner-tooltip"
                      title={renderDashboardHoverCard('Orders vs Deliveries', [
                        { label: 'Purchase Orders', value: String(ownerDashboard.lanes.purchasing.orders) },
                        { label: 'Purchase Value', value: formatDashboardMoney(ownerDashboard.lanes.purchasing.purchaseValue) },
                        { label: 'Deliveries Posted', value: String(ownerDashboard.lanes.purchasing.deliveries) },
                        { label: 'Delivery Value', value: formatDashboardMoney(ownerDashboard.lanes.purchasing.deliveryValue) },
                        { label: 'Partial Receipt', value: String(ownerDashboard.lanes.purchasing.partialReceiptOrders) }
                      ])}
                    >
                      <div
                        className="dashboard-owner-pipeline__item dashboard-owner-pipeline__item--interactive dashboard-owner-pipeline__item--comparison"
                        onClick={() => openDashboardReport('purchase-invoices')}
                      >
                        <div className="dashboard-owner-pipeline__item-header">
                          <span>Orders vs Deliveries</span>
                          <small>Value + count</small>
                        </div>
                        <div className="dashboard-owner-pipeline__item-values">
                          <div>
                            <em>Orders</em>
                            <strong>{ownerDashboard.lanes.purchasing.orders}</strong>
                          </div>
                          <div>
                            <em>Deliveries</em>
                            <strong>{ownerDashboard.lanes.purchasing.deliveries}</strong>
                          </div>
                        </div>
                      </div>
                    </Tooltip>
                    <Tooltip
                      placement="top"
                      overlayClassName="dashboard-owner-tooltip"
                      title={renderDashboardHoverCard('Awaiting vs Overdue Receive', [
                        { label: 'Pending Receive', value: String(ownerDashboard.headline.pendingReceiptOrders) },
                        { label: 'Overdue Orders', value: String(ownerDashboard.headline.overdueReceiptOrders) },
                        { label: 'Partial Receipt', value: String(ownerDashboard.lanes.purchasing.partialReceiptOrders) }
                      ])}
                    >
                      <div
                        className="dashboard-owner-pipeline__item dashboard-owner-pipeline__item--interactive dashboard-owner-pipeline__item--comparison"
                        onClick={() => openDashboardReport('purchase-invoices')}
                      >
                        <div className="dashboard-owner-pipeline__item-header">
                          <span>Awaiting vs Overdue</span>
                          <small>Receipt pressure</small>
                        </div>
                        <div className="dashboard-owner-pipeline__item-values">
                          <div>
                            <em>Awaiting</em>
                            <strong>{ownerDashboard.headline.pendingReceiptOrders}</strong>
                          </div>
                          <div>
                            <em>Overdue</em>
                            <strong>{ownerDashboard.headline.overdueReceiptOrders}</strong>
                          </div>
                        </div>
                      </div>
                    </Tooltip>
                  </div>
                </Card>
              </Col>
            ) : null}
          </Row>
        ) : null}

        {showOperationsBlocks ? (
          <Row gutter={[16, 16]} style={{ marginTop: 4 }}>
            <Col xs={24} lg={8}>
            <Card className="dashboard-owner-lane dashboard-owner-lane--workshop">
              <Typography.Text className="dashboard-owner-lane__eyebrow">Workshop</Typography.Text>
              <Typography.Title level={4} style={{ marginTop: 6, marginBottom: 12 }}>
                Labour + Parts Billing
              </Typography.Title>
              <div className="dashboard-owner-lane__hero">
                <strong>{formatDashboardMoneyCompact(workshopHeadlineTotal)}</strong>
                <small>{ownerDashboard.lanes.workshop.billedJobs} billed • {ownerDashboard.lanes.workshop.openJobs} open jobs</small>
              </div>
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Labour / Parts', [
                  { label: 'Labour Billing', value: formatDashboardMoney(ownerDashboard.lanes.workshop.labourValue) },
                  { label: 'Parts Billing', value: formatDashboardMoney(ownerDashboard.lanes.workshop.partsValue) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('parts-labour-sales')}><span>Labour / Parts</span><strong>{formatDashboardMoneyCompact(ownerDashboard.lanes.workshop.labourValue)} / {formatDashboardMoneyCompact(ownerDashboard.lanes.workshop.partsValue)}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Billed / Open Jobs', [
                  { label: 'Billed Jobs', value: String(ownerDashboard.lanes.workshop.billedJobs) },
                  { label: 'Open Jobs', value: String(ownerDashboard.lanes.workshop.openJobs) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('parts-labour-sales')}><span>Billed / Open</span><strong>{ownerDashboard.lanes.workshop.billedJobs} / {ownerDashboard.lanes.workshop.openJobs}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Waiting / Inspection', [
                  { label: 'Waiting Bill', value: String(ownerDashboard.lanes.workshop.waitingBillJobs) },
                  { label: 'Inspection Queue', value: String(ownerDashboard.lanes.workshop.inspectionJobs) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('service-jobs-status', { status: 'WAITING_BILL' })}><span>Waiting / Inspection</span><strong>{ownerDashboard.lanes.workshop.waitingBillJobs} / {ownerDashboard.lanes.workshop.inspectionJobs}</strong></div></Tooltip>
              </Space>
            </Card>
            </Col>
            <Col xs={24} lg={8}>
            <Card className="dashboard-owner-lane dashboard-owner-lane--retail">
              <Typography.Text className="dashboard-owner-lane__eyebrow">Retail & Showroom</Typography.Text>
              <Typography.Title level={4} style={{ marginTop: 6, marginBottom: 12 }}>
                Cash, Credit, Collection
              </Typography.Title>
              <div className="dashboard-owner-lane__hero">
                <strong>{formatDashboardMoneyCompact(ownerDashboard.lanes.retail.salesValue)}</strong>
                <small>{ownerDashboard.lanes.retail.invoices} invoices in range</small>
              </div>
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Cash / Credit', [
                  { label: 'Cash Sales', value: formatDashboardMoney(ownerDashboard.lanes.retail.cashSalesValue) },
                  { label: 'Credit Sales', value: formatDashboardMoney(ownerDashboard.lanes.retail.creditSalesValue) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('sale-invoices')}><span>Cash / Credit</span><strong>{formatDashboardMoneyCompact(ownerDashboard.lanes.retail.cashSalesValue)} / {formatDashboardMoneyCompact(ownerDashboard.lanes.retail.creditSalesValue)}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Collected / Receivable', [
                  { label: 'Collected', value: formatDashboardMoney(ownerDashboard.lanes.retail.collectedValue) },
                  { label: 'Receivable', value: formatDashboardMoney(ownerDashboard.lanes.retail.receivableValue) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('sales-ledger')}><span>Collected / Receivable</span><strong>{formatDashboardMoneyCompact(ownerDashboard.lanes.retail.collectedValue)} / {formatDashboardMoneyCompact(ownerDashboard.lanes.retail.receivableValue)}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Invoices', [
                  { label: 'Invoices', value: String(ownerDashboard.lanes.retail.invoices) },
                  { label: 'Sales Value', value: formatDashboardMoney(ownerDashboard.lanes.retail.salesValue) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('sale-invoices')}><span>Invoices</span><strong>{ownerDashboard.lanes.retail.invoices}</strong></div></Tooltip>
              </Space>
            </Card>
            </Col>
            <Col xs={24} lg={8}>
            <Card className="dashboard-owner-lane dashboard-owner-lane--buying">
              <Typography.Text className="dashboard-owner-lane__eyebrow">Buying & Deliveries</Typography.Text>
              <Typography.Title level={4} style={{ marginTop: 6, marginBottom: 12 }}>
                Order Flow to Receipt
              </Typography.Title>
              <div className="dashboard-owner-lane__hero">
                <strong>{formatDashboardMoneyCompact(ownerDashboard.lanes.purchasing.purchaseValue)}</strong>
                <small>{ownerDashboard.lanes.purchasing.orders} orders raised</small>
              </div>
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Deliveries / Value', [
                  { label: 'Receipts', value: String(ownerDashboard.lanes.purchasing.deliveries) },
                  { label: 'Delivery Value', value: formatDashboardMoney(ownerDashboard.lanes.purchasing.deliveryValue) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('purchase-invoices')}><span>Deliveries / Value</span><strong>{ownerDashboard.lanes.purchasing.deliveries} / {formatDashboardMoneyCompact(ownerDashboard.lanes.purchasing.deliveryValue)}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Pending / Overdue', [
                  { label: 'Pending Receive', value: String(ownerDashboard.lanes.purchasing.pendingReceiptOrders) },
                  { label: 'Overdue Receive', value: String(ownerDashboard.headline.overdueReceiptOrders) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('purchase-invoices')}><span>Pending / Overdue</span><strong>{ownerDashboard.lanes.purchasing.pendingReceiptOrders} / {ownerDashboard.headline.overdueReceiptOrders}</strong></div></Tooltip>
                <Tooltip placement="top" overlayClassName="dashboard-owner-tooltip" title={renderDashboardHoverCard('Orders / Partial Receipt', [
                  { label: 'Orders Raised', value: String(ownerDashboard.lanes.purchasing.orders) },
                  { label: 'Partial Receipt', value: String(ownerDashboard.lanes.purchasing.partialReceiptOrders) }
                ])}><div className="dashboard-owner-lane__row dashboard-owner-lane__row--interactive" onClick={() => openDashboardReport('purchase-invoices')}><span>Orders / Partial</span><strong>{ownerDashboard.lanes.purchasing.orders} / {ownerDashboard.lanes.purchasing.partialReceiptOrders}</strong></div></Tooltip>
              </Space>
            </Card>
            </Col>
          </Row>
        ) : null}

        {showPerformanceBlocks ? (
          <Card
            title="Shop Leaderboard"
            className="dashboard-owner-panel"
            style={{ marginTop: 16 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search shop, sales, purchase, delivery..."
                value={dashboardSearch}
                onChange={(event) => setDashboardSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="shopId"
              size="small"
              pagination={{ pageSize: 8 }}
              dataSource={ownerDashboard.shopRows.filter((row) =>
                [
                  row.shopCode,
                  row.shopName,
                  row.salesValue,
                  row.purchaseValue,
                  row.deliveryValue,
                  row.cashSalesValue,
                  row.creditSalesValue,
                  row.salesTargetValue,
                  row.purchaseTargetValue,
                  row.workshopTargetValue,
                  row.openServiceJobs,
                  row.pendingReceiptOrders,
                  row.lowStockItems
                ]
                  .join(' ')
                  .toLowerCase()
                  .includes(dashboardSearch.trim().toLowerCase())
              )}
              columns={[
              {
                title: 'Shop',
                render: (_, row: OwnerDashboardShopRow) => (
                  <Tooltip
                    placement="top"
                    overlayClassName="dashboard-owner-tooltip"
                    title={renderDashboardHoverCard(
                      `${row.shopCode} • ${row.shopName}`,
                      buildShopHoverRows(row),
                      'Click the row to open full shop detail.'
                    )}
                  >
                    <Space direction="vertical" size={2} className="dashboard-owner-leaderboard-cell dashboard-owner-leaderboard-cell--interactive">
                      <Typography.Text strong>{row.shopCode}</Typography.Text>
                      <Typography.Text type="secondary">{row.shopName}</Typography.Text>
                      <Space size={4} wrap>
                        {row.supportsServices ? <Tag color="purple">Workshop</Tag> : null}
                        {row.supportsSales ? <Tag color="green">Retail</Tag> : null}
                        {row.supportsPurchasing ? <Tag color="blue">Purchase</Tag> : null}
                      </Space>
                    </Space>
                  </Tooltip>
                )
              },
              {
                title: 'Performance',
                render: (_, row: OwnerDashboardShopRow) => (
                  <Tooltip
                    placement="top"
                    overlayClassName="dashboard-owner-tooltip"
                    title={renderDashboardHoverCard('Performance', [
                      { label: 'Sales Value', value: formatDashboardMoney(row.salesValue) },
                      { label: 'Invoices', value: String(row.salesCount) },
                      { label: 'Workshop Billing', value: formatDashboardMoney(row.serviceLabourValue + row.servicePartsValue) },
                      { label: 'Sales Momentum', value: formatDashboardSignedPercent(row.salesChangePct) }
                    ])}
                  >
                    <Space direction="vertical" size={2} className="dashboard-owner-leaderboard-cell dashboard-owner-leaderboard-cell--interactive">
                      <Typography.Text strong>{formatDashboardMoneyCompact(row.salesValue)}</Typography.Text>
                      <Typography.Text type="secondary">
                        Workshop {formatDashboardMoneyCompact(row.serviceLabourValue + row.servicePartsValue)} • {formatDashboardSignedPercent(row.salesChangePct)}
                      </Typography.Text>
                    </Space>
                  </Tooltip>
                )
              },
              {
                title: 'Commercial',
                render: (_, row: OwnerDashboardShopRow) => (
                  <Tooltip
                    placement="top"
                    overlayClassName="dashboard-owner-tooltip"
                    title={renderDashboardHoverCard('Commercial Flow', [
                      { label: 'Cash Sales', value: formatDashboardMoney(row.cashSalesValue) },
                      { label: 'Credit Sales', value: formatDashboardMoney(row.creditSalesValue) },
                      { label: 'Receivable', value: formatDashboardMoney(row.receivableValue) },
                      { label: 'Purchase Value', value: formatDashboardMoney(row.purchaseValue) },
                      { label: 'Delivery Value', value: formatDashboardMoney(row.deliveryValue) },
                      { label: 'Receipts', value: String(row.deliveryCount) }
                    ])}
                  >
                    <Space direction="vertical" size={2} className="dashboard-owner-leaderboard-cell dashboard-owner-leaderboard-cell--interactive">
                      <Typography.Text>Cash {formatDashboardMoneyCompact(row.cashSalesValue)} • Credit {formatDashboardMoneyCompact(row.creditSalesValue)}</Typography.Text>
                      <Typography.Text type="secondary">PO {formatDashboardMoneyCompact(row.purchaseValue)} • GRN {formatDashboardMoneyCompact(row.deliveryValue)}</Typography.Text>
                    </Space>
                  </Tooltip>
                )
              },
              {
                title: 'Owner Watch',
                render: (_, row: OwnerDashboardShopRow) => (
                  <Tooltip
                    placement="top"
                    overlayClassName="dashboard-owner-tooltip"
                    title={renderDashboardHoverCard('Owner Watch', [
                      { label: 'Low Stock', value: String(row.lowStockItems) },
                      { label: 'Pending Receipt', value: String(row.pendingReceiptOrders) },
                      { label: 'Transfers', value: String(row.pendingTransfers) }
                    ])}
                  >
                    <Space wrap className="dashboard-owner-leaderboard-cell dashboard-owner-leaderboard-cell--interactive">
                      <Tag color={row.lowStockItems > 0 ? 'gold' : 'green'}>Low Stock {row.lowStockItems}</Tag>
                      <Tag color={row.pendingReceiptOrders > 0 ? 'volcano' : 'green'}>Pending Receipt {row.pendingReceiptOrders}</Tag>
                      <Tag color={row.pendingTransfers > 0 ? 'blue' : 'default'}>Transfers {row.pendingTransfers}</Tag>
                    </Space>
                  </Tooltip>
                )
              }
            ]}
            onRow={(row) => ({
              onClick: () => openOwnerShopDetail(row.shopId),
              style: { cursor: 'pointer' }
            })}
          />
          </Card>
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Row gutter={[16, 16]} align="stretch">
        <Col xs={24} xl={15}>
          <Typography.Title level={3} style={{ marginBottom: 4 }}>
            Dashboard
          </Typography.Title>
          <Typography.Text type="secondary">Live operational view by shop with role-based scope.</Typography.Text>
          <div className="dashboard-toolbar-card">
            <div className="dashboard-toolbar-section">
              <Typography.Text type="secondary" className="dashboard-toolbar-label">
                Scope
              </Typography.Text>
              <div className="dashboard-toolbar-value">{dashboardScopeLabel}</div>
            </div>
            <div className="dashboard-toolbar-section">
              <Typography.Text type="secondary" className="dashboard-toolbar-label">
                Quick Range
              </Typography.Text>
              <div className="dashboard-toolbar-choice-row">
                <Button
                  size="small"
                  type={dashboardQuickRange === 'TODAY' ? 'primary' : 'default'}
                  onClick={() => applyDashboardQuickRange('TODAY')}
                >
                  Today
                </Button>
                <Button
                  size="small"
                  type={dashboardQuickRange === 'MTD' ? 'primary' : 'default'}
                  onClick={() => applyDashboardQuickRange('MTD')}
                >
                  MTD
                </Button>
                <Button
                  size="small"
                  type={dashboardQuickRange === 'LAST_MONTH' ? 'primary' : 'default'}
                  onClick={() => applyDashboardQuickRange('LAST_MONTH')}
                >
                  Last Month
                </Button>
                {dashboardQuickRange === 'CUSTOM' ? <Tag color="default">Custom</Tag> : null}
              </div>
            </div>
            <div className="dashboard-toolbar-section">
              <Typography.Text type="secondary" className="dashboard-toolbar-label">
                Mode
              </Typography.Text>
              <Radio.Group
                className="dashboard-toolbar-radio"
                optionType="button"
                buttonStyle="solid"
                value={dashboardFocusMode}
                onChange={(event) => setDashboardFocusMode(event.target.value)}
                options={[
                  { label: 'All', value: 'ALL' },
                  { label: 'Performance', value: 'PERFORMANCE' },
                  { label: 'Operations', value: 'OPERATIONS' }
                ]}
              />
            </div>
            <div className="dashboard-toolbar-section">
              <Typography.Text type="secondary" className="dashboard-toolbar-label">
                From
              </Typography.Text>
              <DatePicker
                value={dashboardFrom}
                format="DD/MM/YYYY"
                className="dashboard-toolbar-picker"
                allowClear={false}
                disabledDate={(current) => Boolean(current && current.isAfter(dayjs().endOf('day')))}
                onChange={(value) => {
                  setDashboardFrom(value);
                  if (value && dashboardTo && value.isAfter(dashboardTo, 'day')) {
                    setDashboardTo(value);
                  }
                }}
              />
            </div>
            <div className="dashboard-toolbar-section">
              <Typography.Text type="secondary" className="dashboard-toolbar-label">
                To
              </Typography.Text>
              <DatePicker
                value={dashboardTo}
                format="DD/MM/YYYY"
                className="dashboard-toolbar-picker"
                allowClear={false}
                disabledDate={(current) =>
                  Boolean(
                    current &&
                      (current.isAfter(dayjs().endOf('day')) || (dashboardFrom ? current.isBefore(dashboardFrom, 'day') : false))
                  )
                }
                onChange={(value) => setDashboardTo(value)}
              />
            </div>
          </div>
          {pageFeedback ? <Alert style={{ marginTop: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
        </Col>
        {canViewApprovalsInbox || canViewWarrantyQueue ? (
          <Col xs={24} xl={9}>
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              {canViewApprovalsInbox ? (
                <Card
                  style={{
                    borderRadius: 16,
                    border: '1px solid #fde68a',
                    background: 'linear-gradient(135deg, #fff7ed 0%, #fffbeb 100%)'
                  }}
                >
                  <Row gutter={[12, 12]} align="middle">
                    <Col span={14}>
                      <Space direction="vertical" size={4}>
                        <Typography.Title level={5} style={{ margin: 0 }}>
                          Approvals Inbox
                        </Typography.Title>
                        <Typography.Text type="secondary">
                          Fast operational approvals across your accessible shops.
                        </Typography.Text>
                        <Space wrap>
                          <Tag color="red">High {approvalSummary.priorities.high}</Tag>
                          <Tag color="gold">Medium {approvalSummary.priorities.medium}</Tag>
                          <Tag color="blue">Low {approvalSummary.priorities.low}</Tag>
                          <Tag color={approvalSummary.escalations.critical > 0 ? 'red' : 'default'}>
                            Critical {approvalSummary.escalations.critical}
                          </Tag>
                          <Tag color={approvalSummary.escalations.escalated > 0 ? 'volcano' : 'default'}>
                            Follow-up {approvalSummary.escalations.dueSoon + approvalSummary.escalations.escalated + approvalSummary.escalations.critical}
                          </Tag>
                          {isSystemAdmin ? (
                            <Tag color={duplicateSummary.total > 0 ? 'volcano' : 'green'}>
                              Cleanup {duplicateSummary.total}
                            </Tag>
                          ) : null}
                        </Space>
                      </Space>
                    </Col>
                    <Col span={10}>
                      <Card size="small" style={{ textAlign: 'center' }}>
                        <Statistic title="Pending" value={approvalSummary.total} />
                        <Button type="primary" style={{ marginTop: 8 }} onClick={() => setApprovalsOpen(true)}>
                          Open Approvals
                        </Button>
                      </Card>
                    </Col>
                  </Row>
                  {approvalsFeedback ? (
                    <Alert style={{ marginTop: 12 }} type={approvalsFeedback.type} showIcon message={approvalsFeedback.message} />
                  ) : null}
                  {isSystemAdmin ? (
                    <Alert
                      style={{ marginTop: 12 }}
                      type={duplicateSummary.total > 0 ? 'warning' : 'success'}
                      showIcon
                      message={
                        duplicateSummary.total > 0
                          ? `${duplicateSummary.total} duplicate/conflicting approval group${duplicateSummary.total === 1 ? ' is' : 's are'} waiting for cleanup.`
                          : 'No duplicate/conflicting approval groups are open right now.'
                      }
                      action={
                        <Button size="small" onClick={() => setDuplicateCleanupOpen(true)}>
                          Open Cleanup
                        </Button>
                      }
                    />
                  ) : null}
                  {approvalSummary.kinds.length > 0 ? (
                    <Space wrap style={{ marginTop: 12 }}>
                      {approvalSummary.kinds.map((entry) => (
                        <Tag key={entry.kind}>{approvalKindLabel(entry.kind)}: {entry.count}</Tag>
                      ))}
                    </Space>
                  ) : (
                    <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
                      No fast approvals are waiting right now.
                    </Typography.Text>
                  )}
                </Card>
              ) : null}

              {canViewWarrantyQueue ? (
                <Card
                  style={{
                    borderRadius: 16,
                    border: '1px solid #e9d5ff',
                    background: 'linear-gradient(135deg, #faf5ff 0%, #fdf4ff 100%)'
                  }}
                >
                  <Row gutter={[12, 12]} align="middle">
                    <Col span={14}>
                      <Space direction="vertical" size={4}>
                        <Typography.Title level={5} style={{ margin: 0 }}>
                          Warranty Review Queue
                        </Typography.Title>
                        <Typography.Text type="secondary">
                          Warranty & AHL claims tracked separately from daily approvals.
                        </Typography.Text>
                        <Space wrap>
                          <Tag color="purple">Claims {warrantyQueueSummary.kinds.find((entry) => entry.kind === 'WARRANTY_CLAIM')?.count ?? 0}</Tag>
                          <Tag color="magenta">AHL Reviews {warrantyQueueSummary.kinds.find((entry) => entry.kind === 'AHL_REVIEW')?.count ?? 0}</Tag>
                        </Space>
                      </Space>
                    </Col>
                    <Col span={10}>
                      <Card size="small" style={{ textAlign: 'center' }}>
                        <Statistic title="Warranty Pending" value={warrantyQueueSummary.total} />
                        <Button type="primary" style={{ marginTop: 8 }} onClick={() => setWarrantyQueueOpen(true)}>
                          Open Warranty Queue
                        </Button>
                      </Card>
                    </Col>
                  </Row>
                  {warrantyQueueFeedback ? (
                    <Alert style={{ marginTop: 12 }} type={warrantyQueueFeedback.type} showIcon message={warrantyQueueFeedback.message} />
                  ) : null}
                  {warrantyQueueSummary.total > 0 ? (
                    <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
                      These items can stay in process for weeks, so they are tracked separately from fast approvals.
                    </Typography.Text>
                  ) : (
                    <Typography.Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
                      No warranty reviews are waiting right now.
                    </Typography.Text>
                  )}
                </Card>
              ) : null}
            </Space>
          </Col>
        ) : null}
      </Row>

      {renderOwnerDashboard()}

      {ownerDashboardReady && dashboardFocusMode !== 'PERFORMANCE'
        ? renderExceptionCenter({
            includeShopColumn: normalizedDashboardShopIds.length !== 1,
            emptyMessage:
              normalizedDashboardShopIds.length === 1
                ? 'No major operational exceptions are open in this shop right now.'
                : 'No major operational exceptions are open in the selected shop scope right now.'
          })
        : null}

      {!ownerDashboardReady && aggregatedAdminSummary ? (
        <>
          <Card
            style={{
              marginTop: 16,
              borderRadius: 16,
              border: '1px solid #d6f5eb',
              background: 'linear-gradient(135deg, #e8fff7 0%, #f5fbff 100%)'
            }}
          >
            <Row gutter={[16, 16]} align="middle">
              <Col xs={24} md={16}>
                <Typography.Title level={4} style={{ margin: 0 }}>
                  {dashboardScopeLabel} Summary ({aggregatedAdminSummary.month})
                </Typography.Title>
                <Typography.Text type="secondary">
                  Combined live data for the shops selected in the header menu.
                </Typography.Text>
              </Col>
              <Col xs={24} md={8}>
                <Card style={metricCardStyle('linear-gradient(135deg, #0f766e 0%, #155e75 100%)')}>
                  <Statistic title={<span style={{ color: '#d1fae5' }}>Active Shops</span>} value={aggregatedAdminSummary.shops} valueStyle={{ color: '#ecfeff' }} />
                </Card>
              </Col>
            </Row>
          </Card>

          <Row gutter={[16, 16]} style={{ marginTop: 10 }}>
            <Col xs={24} sm={12} lg={6}>
              <Card style={metricCardStyle('linear-gradient(135deg, #0f766e 0%, #0e7490 100%)')}>
                <Statistic title={<span style={{ color: '#d1fae5' }}>Sales (Month)</span>} value={aggregatedAdminSummary.salesNet} precision={2} valueStyle={{ color: '#ecfeff' }} />
                <Typography.Text style={{ color: '#a7f3d0' }}>Invoices: {aggregatedAdminSummary.salesCount}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={metricCardStyle('linear-gradient(135deg, #1d4ed8 0%, #0f766e 100%)')}>
                <Statistic title={<span style={{ color: '#dbeafe' }}>Purchases (Month)</span>} value={aggregatedAdminSummary.purchaseNet} precision={2} valueStyle={{ color: '#eff6ff' }} />
                <Typography.Text style={{ color: '#bfdbfe' }}>Orders: {aggregatedAdminSummary.purchaseCount}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={metricCardStyle('linear-gradient(135deg, #9f1239 0%, #7c2d12 100%)')}>
                <Statistic title={<span style={{ color: '#fecdd3' }}>Open Service Jobs</span>} value={aggregatedAdminSummary.serviceJobs} valueStyle={{ color: '#fff1f2' }} />
                <Typography.Text style={{ color: '#fda4af' }}>Pending Transfers: {aggregatedAdminSummary.pendingTransfers}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card style={metricCardStyle('linear-gradient(135deg, #78350f 0%, #b45309 100%)')}>
                <Statistic title={<span style={{ color: '#fde68a' }}>Low Stock Alerts</span>} value={aggregatedAdminSummary.lowStockItems} valueStyle={{ color: '#fffbeb' }} />
                <Typography.Text style={{ color: '#fcd34d' }}>
                  {aggregatedAdminSummary.users === null ? 'Filtered shop scope' : `Users: ${aggregatedAdminSummary.users}`}
                </Typography.Text>
              </Card>
            </Col>
          </Row>

          {!(
            isSystemAdmin &&
            normalizedDashboardShopIds.length === 1 &&
            shop
          ) ? renderExceptionCenter({
            includeShopColumn: true,
            emptyMessage: 'No major operational exceptions are open in the selected shop scope right now.'
          }) : null}

          <Card
            title="Shop-wise Combined Performance"
            style={{ marginTop: 16 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search shop, capability, sales, purchase..."
                value={dashboardSearch}
                onChange={(event) => setDashboardSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="shopId"
              pagination={{ pageSize: 8 }}
              dataSource={filteredAdminShops}
              columns={[
                {
                  title: 'Shop',
                  render: (_, row: AdminShopSummary) => (
                    <>
                      <Typography.Text strong>{row.shopCode}</Typography.Text>
                      <div style={{ color: '#6b7280' }}>{row.shopName}</div>
                    </>
                  )
                },
                {
                  title: 'Capabilities',
                  render: (_, row: AdminShopSummary) => (
                    <>
                      {row.supportsSales ? <Tag color="green">Sales</Tag> : null}
                      {row.supportsPurchasing ? <Tag color="blue">Purchase</Tag> : null}
                      {row.supportsServices ? <Tag color="purple">Service</Tag> : null}
                    </>
                  )
                },
                {
                  title: 'Sales',
                  render: (_, row: AdminShopSummary) => (
                    <Typography.Text>{row.salesValue.toFixed(2)} ({row.salesCount})</Typography.Text>
                  )
                },
                {
                  title: 'Purchases',
                  render: (_, row: AdminShopSummary) => (
                    <Typography.Text>{row.purchaseValue.toFixed(2)} ({row.purchaseCount})</Typography.Text>
                  )
                },
                { title: 'Open Jobs', dataIndex: 'openServiceJobs' },
                { title: 'Low Stock', dataIndex: 'lowStockItems' },
                { title: 'Transfers', dataIndex: 'pendingTransfers' }
              ]}
            />
          </Card>

          {topSalesShop ? (
            <Card style={{ marginTop: 16 }}>
              <Typography.Text strong>Top Sales Shop:</Typography.Text>{' '}
              <Typography.Text>{topSalesShop.shopCode} - {topSalesShop.shopName}</Typography.Text>
              <Progress
                style={{ marginTop: 10 }}
                percent={
                  aggregatedAdminSummary.salesNet > 0
                    ? Math.min(Math.round((topSalesShop.salesValue / aggregatedAdminSummary.salesNet) * 100), 100)
                    : 0
                }
                strokeColor={{ from: '#10b981', to: '#0ea5e9' }}
                format={(percent) => `${percent}% of selected-shop sales`}
              />
            </Card>
          ) : null}
        </>
      ) : null}

      {!ownerDashboardReady && shop && (!isSystemAdmin || normalizedDashboardShopIds.length === 1) ? (
        <>
          <Card
            style={{
              marginTop: 16,
              borderRadius: 16,
              border: '1px solid #e6f4ff',
              background: 'linear-gradient(135deg, #f0f9ff 0%, #f8fafc 100%)'
            }}
          >
            <Typography.Title level={4} style={{ margin: 0 }}>
              {shop.shopCode} - {shop.shopName} ({shop.month})
            </Typography.Title>
            <Typography.Text type="secondary">Operational metrics for selected shop.</Typography.Text>
          </Card>

          <Row gutter={[16, 16]} style={{ marginTop: 10 }}>
            <Col xs={24} sm={12} lg={6}>
              <Card>
                <Statistic title="Sales (Month)" value={shop.salesValue} precision={2} />
                <Typography.Text type="secondary">Invoices: {shop.salesCount}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card>
                <Statistic title="Purchases (Month)" value={shop.purchaseValue} precision={2} />
                <Typography.Text type="secondary">Orders: {shop.purchaseCount}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card>
                <Statistic title="Open Service Jobs" value={shop.openServiceJobs} />
                <Typography.Text type="secondary">Pending Transfers: {shop.pendingTransfers}</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} sm={12} lg={6}>
              <Card>
                <Statistic title="Low Stock Items" value={shop.lowStockItems} />
                <Typography.Text type="secondary">Payroll: {shop.payrollValue.toFixed(2)}</Typography.Text>
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]} style={{ marginTop: 2 }}>
            <Col xs={24} lg={12}>
              <Card title="Purchase Pipeline">
                <Row gutter={12}>
                  <Col span={8}>
                    <Statistic title="Draft" value={shop.purchaseDraftCount} />
                  </Col>
                  <Col span={8}>
                    <Statistic title="Submitted" value={shop.purchaseSubmittedCount} />
                  </Col>
                  <Col span={8}>
                    <Statistic title="Partial Receive" value={shop.purchasePartialReceivedCount} />
                  </Col>
                </Row>
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card title="Payroll Snapshot">
                <Row gutter={12}>
                  <Col span={12}>
                    <Statistic title="Payroll Records" value={shop.payrollCount} />
                  </Col>
                  <Col span={12}>
                    <Statistic title="Payroll Net" value={shop.payrollValue} precision={2} />
                  </Col>
                </Row>
              </Card>
            </Col>
          </Row>

          {renderExceptionCenter({
            includeShopColumn: false,
            emptyMessage: 'No major operational exceptions are open in this shop right now.'
          })}
        </>
      ) : null}

      <Drawer
        open={ownerShopDetailOpen}
        width={1180}
        title={
          ownerShopDetail
            ? `${ownerShopDetail.shopCode} - ${ownerShopDetail.shopName} Detail`
            : 'Shop Detail'
        }
        onClose={closeOwnerShopDetail}
        extra={
          ownerShopDetail ? (
            <Space wrap>
              <Button onClick={() => navigate(`/sales?shopId=${encodeURIComponent(ownerShopDetail.shopId)}`)}>Open Sales</Button>
              <Button onClick={() => navigate(`/purchases?shopId=${encodeURIComponent(ownerShopDetail.shopId)}`)}>Open Purchases</Button>
              <Button onClick={() => navigate(`/inventory?shopId=${encodeURIComponent(ownerShopDetail.shopId)}`)}>Open Inventory</Button>
              {ownerShopDetail.supportsServices ? (
                <Button onClick={() => navigate(`/services?shopId=${encodeURIComponent(ownerShopDetail.shopId)}`)}>Open Services</Button>
              ) : null}
            </Space>
          ) : null
        }
      >
        {ownerShopDetailLoading ? (
          <Alert type="info" showIcon message="Loading detailed shop dashboard..." />
        ) : ownerShopDetail ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card
              className={`dashboard-owner-detail-card ${
                dashboardFocusMode === 'PERFORMANCE'
                  ? 'dashboard-owner-detail-card--performance'
                  : dashboardFocusMode === 'OPERATIONS'
                    ? 'dashboard-owner-detail-card--operations'
                    : ''
              }`.trim()}
            >
              <div className="dashboard-owner-detail-card__header">
                <div>
                  <Typography.Text className="dashboard-owner-shop-card__eyebrow">Owner Drilldown</Typography.Text>
                  <Typography.Title level={4} style={{ margin: '6px 0 8px' }}>
                    {ownerShopDetail.shopCode} - {ownerShopDetail.shopName}
                  </Typography.Title>
                  <Typography.Text type="secondary">{ownerShopDetail.month}</Typography.Text>
                </div>
                <Space size={6} wrap>
                  <Tag color={dashboardFocusMode === 'OPERATIONS' ? 'gold' : dashboardFocusMode === 'PERFORMANCE' ? 'cyan' : 'default'}>
                    {ownerShopDetailModeLabel}
                  </Tag>
                  {ownerShopDetail.supportsServices ? <Tag color="purple">Workshop</Tag> : null}
                  {ownerShopDetail.supportsSales ? <Tag color="green">Retail</Tag> : null}
                  {ownerShopDetail.supportsPurchasing ? <Tag color="blue">Purchase</Tag> : null}
                </Space>
              </div>
              <div className="dashboard-owner-detail-card__metrics">
                {ownerShopDetailMetrics.map((metric) => (
                  <div key={metric.key} className="dashboard-owner-detail-card__metric">
                    <span>{metric.label}</span>
                    <strong>{metric.value}</strong>
                    <small>{metric.note}</small>
                  </div>
                ))}
              </div>
              {showOwnerShopDetailTargets ? (
                <div className="dashboard-owner-detail-card__targets">
                  {ownerShopDetailTargetRows.map((item) => (
                    <div key={item.key} className="dashboard-owner-detail-card__target-row">
                      <div className="dashboard-owner-detail-card__target-main">
                        <span>{item.label}</span>
                        <strong>{formatDashboardMoneyCompact(item.actual)}</strong>
                      </div>
                      <div className="dashboard-owner-detail-card__target-meta">
                        <small>Target {formatDashboardMoneyCompact(item.target)}</small>
                        <small
                          className={`dashboard-owner-detail-card__target-status dashboard-owner-detail-card__target-status--${getDashboardTargetTone(
                            item.actual,
                            item.target
                          )}`}
                        >
                          {formatDashboardTargetTrack(item.actual, item.target)}
                        </small>
                      </div>
                      <div className="dashboard-owner-detail-card__target-bar">
                        <div
                          className={`dashboard-owner-detail-card__target-bar-fill dashboard-owner-detail-card__target-bar-fill--${getDashboardTargetTone(
                            item.actual,
                            item.target
                          )}`}
                          style={{ width: `${getDashboardTargetProgress(item.actual, item.target)}%` }}
                        />
                      </div>
                      <div className="dashboard-owner-detail-card__target-actions">
                        <Button
                          size="small"
                          onClick={() =>
                            openOwnerReport(
                              item.key === 'sales'
                                ? 'sales'
                                : item.key === 'purchase'
                                  ? 'purchase-invoices'
                                  : 'parts-labour-sales'
                            )
                          }
                        >
                          Open Report
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
            </Card>

            {showOwnerShopDetailSales || showOwnerShopDetailPurchases ? (
              <Row gutter={[16, 16]}>
                {showOwnerShopDetailSales ? (
                  <Col xs={24} xl={12}>
                    <Card title="Recent Sales" className="dashboard-owner-panel">
                      <Table
                        className="dashboard-owner-detail-table"
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={ownerShopDetail.recentSales ?? []}
                        columns={[
                          {
                            title: 'Invoice',
                            render: (_, row: NonNullable<ShopSummary['recentSales']>[number]) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text strong>{row.invoiceNo}</Typography.Text>
                                <Typography.Text type="secondary">{row.customerName}</Typography.Text>
                              </Space>
                            )
                          },
                          { title: 'Date', render: (_, row) => dayjs(row.saleDate).format('DD MMM YYYY') },
                          {
                            title: 'Payment',
                            render: (_, row) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text>{row.paymentMethod}</Typography.Text>
                                <Typography.Text type="secondary">Due {formatDashboardMoney(row.dueTotal)}</Typography.Text>
                              </Space>
                            )
                          },
                          { title: 'Net', render: (_, row) => formatDashboardMoney(row.netTotal) },
                          {
                            title: 'Action',
                            render: (_, row) => (
                              <Button size="small" onClick={() => openOwnerSaleDetail(row.id)}>
                                Open
                              </Button>
                            )
                          }
                        ]}
                      />
                    </Card>
                  </Col>
                ) : null}
                {showOwnerShopDetailPurchases ? (
                  <Col xs={24} xl={12}>
                    <Card title="Recent Purchases" className="dashboard-owner-panel">
                      <Table
                        className="dashboard-owner-detail-table"
                        rowKey="id"
                        size="small"
                        pagination={false}
                        dataSource={ownerShopDetail.recentPurchases ?? []}
                        columns={[
                          {
                            title: 'Order',
                            render: (_, row: NonNullable<ShopSummary['recentPurchases']>[number]) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text strong>{row.orderNo}</Typography.Text>
                                <Typography.Text type="secondary">{row.supplierName}</Typography.Text>
                              </Space>
                            )
                          },
                          { title: 'Date', render: (_, row) => dayjs(row.orderDate).format('DD MMM YYYY') },
                          {
                            title: 'Status',
                            render: (_, row) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text>{row.status}</Typography.Text>
                                <Typography.Text type="secondary">{row.paymentStatus}</Typography.Text>
                              </Space>
                            )
                          },
                          {
                            title: 'Value',
                            render: (_, row) => (
                              <Space direction="vertical" size={0}>
                                <Typography.Text>{formatDashboardMoney(row.totalAmount)}</Typography.Text>
                                <Typography.Text type="secondary">Pending qty {row.pendingQty.toFixed(2)}</Typography.Text>
                              </Space>
                            )
                          },
                          {
                            title: 'Action',
                            render: (_, row) => (
                              <Button size="small" onClick={() => openOwnerPurchaseDetail(row.id)}>
                                Open
                              </Button>
                            )
                          }
                        ]}
                      />
                    </Card>
                  </Col>
                ) : null}
              </Row>
            ) : null}

            <Row gutter={[16, 16]}>
              {showOwnerShopDetailDeliveries ? (
                <Col xs={24} xl={12}>
                <Card title="Recent Deliveries" className="dashboard-owner-panel">
                  <Table
                    className="dashboard-owner-detail-table"
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={ownerShopDetail.recentDeliveries ?? []}
                    columns={[
                      {
                        title: 'DO',
                        render: (_, row: NonNullable<ShopSummary['recentDeliveries']>[number]) => (
                          <Space direction="vertical" size={0}>
                            <Typography.Text strong>{row.doNo}</Typography.Text>
                            <Typography.Text type="secondary">{row.orderNo}</Typography.Text>
                          </Space>
                        )
                      },
                      { title: 'Supplier', dataIndex: 'supplierName' },
                      { title: 'Date', render: (_, row) => dayjs(row.receivedAt).format('DD MMM YYYY') },
                      {
                        title: 'Receipt',
                        render: (_, row) => (
                          <Space direction="vertical" size={0}>
                            <Typography.Text>{row.receivedQty}</Typography.Text>
                            <Typography.Text type="secondary">{formatDashboardMoney(row.value)}</Typography.Text>
                          </Space>
                        )
                      },
                      {
                        title: 'Action',
                        render: (_, row) => (
                          <Button size="small" onClick={() => openOwnerPurchaseDetail(row.purchaseOrderId)}>
                            Open Order
                          </Button>
                        )
                      }
                    ]}
                  />
                </Card>
                </Col>
              ) : null}
              {showOwnerShopDetailWorkshopQueue ? (
                <Col xs={24} xl={showOwnerShopDetailDeliveries ? 12 : 24}>
                <Card title="Workshop Queue" className="dashboard-owner-panel">
                  <Table
                    className="dashboard-owner-detail-table"
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={ownerShopDetail.recentServiceJobs ?? []}
                    locale={{ emptyText: 'No active workshop jobs in this range.' }}
                    columns={[
                      {
                        title: 'Job',
                        render: (_, row: NonNullable<ShopSummary['recentServiceJobs']>[number]) => (
                          <Space direction="vertical" size={0}>
                            <Typography.Text strong>{row.jobNo}</Typography.Text>
                            <Typography.Text type="secondary">{row.customerName}</Typography.Text>
                          </Space>
                        )
                      },
                      {
                        title: 'Vehicle',
                        render: (_, row) => row.vehicleLabel
                      },
                      { title: 'Status', dataIndex: 'status' },
                      {
                        title: 'Billable',
                        render: (_, row) => formatDashboardMoney(row.laborTotal + row.partsTotal)
                      },
                      {
                        title: 'Action',
                        render: (_, row) => (
                          <Button size="small" onClick={() => openOwnerServiceJobDetail(row.id)}>
                            Open
                          </Button>
                        )
                      }
                    ]}
                  />
                </Card>
                </Col>
              ) : null}
            </Row>

            {showOwnerShopDetailLowStock ? (
              <Card title="Low Stock Focus" className="dashboard-owner-panel">
                <Table
                  className="dashboard-owner-detail-table"
                  rowKey="partId"
                  size="small"
                  pagination={false}
                  dataSource={ownerShopDetail.lowStockFocus ?? []}
                  locale={{ emptyText: 'No managed low-stock items in this shop right now.' }}
                  columns={[
                    {
                      title: 'Part',
                      render: (_, row: NonNullable<ShopSummary['lowStockFocus']>[number]) => (
                        <Space direction="vertical" size={0}>
                          <Typography.Text strong>{row.code}</Typography.Text>
                          <Typography.Text type="secondary">{row.name}</Typography.Text>
                        </Space>
                      )
                    },
                    { title: 'Qty', render: (_, row) => row.quantity.toFixed(2) },
                    { title: 'Reserved', render: (_, row) => row.reserved.toFixed(2) },
                    { title: 'Available', render: (_, row) => row.available.toFixed(2) },
                    { title: 'Reorder', render: (_, row) => row.reorderLevel.toFixed(2) },
                    {
                      title: 'Short By',
                      render: (_, row) => <Tag color={row.shortBy > 0 ? 'gold' : 'green'}>{row.shortBy.toFixed(2)}</Tag>
                    },
                    {
                      title: 'Action',
                      render: (_, row) => (
                        <Button size="small" onClick={() => openOwnerPartDetail(row.partId)}>
                          Open
                        </Button>
                      )
                    }
                  ]}
                />
              </Card>
            ) : null}
          </Space>
        ) : (
          <Alert type="info" showIcon message="Select a dashboard shop card to open its full detail view." />
        )}
      </Drawer>

      <Drawer
        open={approvalsOpen}
        width={1180}
        title="Approvals Inbox"
        onClose={closeApprovalsDrawer}
        extra={
          <Space>
            {isSystemAdmin ? (
              <Button onClick={() => setDuplicateCleanupOpen(true)}>
                Approval Cleanup {duplicateSummary.total > 0 ? `(${duplicateSummary.total})` : ''}
              </Button>
            ) : null}
            <Badge count={approvalSummary.total} />
            <Typography.Text type="secondary">
              {approvals?.generatedAt ? `Updated ${new Date(approvals.generatedAt).toLocaleString()}` : ''}
            </Typography.Text>
          </Space>
        }
      >
        {approvalsFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={approvalsFeedback.type} showIcon message={approvalsFeedback.message} />
        ) : null}
        {isSystemAdmin ? (
          <Alert
            style={{ marginBottom: 12 }}
            type={duplicateSummary.total > 0 ? 'warning' : 'success'}
            showIcon
            message={
              duplicateSummary.total > 0
                ? `${duplicateSummary.total} duplicate/conflicting approval group${duplicateSummary.total === 1 ? ' is' : 's are'} open. Keep one request per group and reject the rest.`
                : 'Approval cleanup is clear. No duplicate/conflicting groups are open.'
            }
            action={
              <Button size="small" onClick={() => setDuplicateCleanupOpen(true)}>
                Open Cleanup
              </Button>
            }
          />
        ) : null}
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={24} md={6}>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
              Shop
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={approvalShopFilter}
              onChange={setApprovalShopFilter}
              options={[
                { value: 'ALL', label: 'All Shops' },
                ...approvalShopOptions
              ]}
            />
          </Col>
          <Col xs={24} md={6}>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
              Approval Type
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={approvalTypeFilter}
              onChange={setApprovalTypeFilter}
              options={[
                { value: 'ALL', label: 'All Types' },
                ...approvalTypeOptions
              ]}
            />
          </Col>
          <Col xs={24} md={6}>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
              Review Scope
            </Typography.Text>
              <Radio.Group
                optionType="button"
                buttonStyle="solid"
                value={approvalScopeFilter}
                onChange={(event) => setApprovalScopeFilter(event.target.value)}
            >
              <Radio.Button value="ONLY_MINE">Only Mine</Radio.Button>
              <Radio.Button value="ALL_REVIEWABLE">All I Can Review</Radio.Button>
              </Radio.Group>
            </Col>
          <Col xs={24} md={6}>
            <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
              Escalation
            </Typography.Text>
            <Select
              style={{ width: '100%' }}
              value={approvalEscalationFilter}
              onChange={setApprovalEscalationFilter}
              options={[
                { value: 'ALL', label: 'All Waiting States' },
                { value: 'NEEDS_FOLLOW_UP', label: 'Needs Follow-up' },
                { value: 'CRITICAL_ONLY', label: 'Critical Only' }
              ]}
            />
          </Col>
        </Row>
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={24} sm={6}>
            <Card size="small">
              <Statistic title="Pending Approvals" value={filteredApprovalSummary.total} />
            </Card>
          </Col>
          <Col xs={24} sm={6}>
            <Card size="small">
              <Statistic title="High Priority" value={filteredApprovalSummary.priorities.high} />
            </Card>
          </Col>
          <Col xs={24} sm={6}>
            <Card size="small">
              <Statistic title="Medium Priority" value={filteredApprovalSummary.priorities.medium} />
            </Card>
          </Col>
          <Col xs={24} sm={6}>
            <Card size="small">
              <Statistic
                title="Needs Follow-up"
                value={
                  filteredApprovalSummary.escalations.dueSoon +
                  filteredApprovalSummary.escalations.escalated +
                  filteredApprovalSummary.escalations.critical
                }
              />
            </Card>
          </Col>
        </Row>

        {filteredApprovalSummary.kinds.length > 0 ? (
          <Space wrap style={{ marginBottom: 12 }}>
            {filteredApprovalSummary.kinds.map((entry) => (
              <Tag key={entry.kind}>{approvalKindLabel(entry.kind)}: {entry.count}</Tag>
            ))}
          </Space>
        ) : null}

        {filteredApprovalItems.length === 0 ? (
          <Alert type="success" showIcon message="No approvals match the current filters." />
        ) : (
          <Table
            className="dashboard-approvals-table"
            rowKey={(row) => `${row.kind}-${row.id}`}
            loading={approvalsLoading}
            dataSource={filteredApprovalItems}
            pagination={{ pageSize: 8 }}
            scroll={{ x: 'max-content' }}
            rowClassName={(row: DashboardApprovalItem) => `dashboard-approvals-row dashboard-approvals-row--${row.priority.toLowerCase()}`}
            columns={[
              {
                title: 'Priority',
                render: (_, row: DashboardApprovalItem) => (
                  <Tag color={approvalPriorityColor(row.priority)}>{row.priority}</Tag>
                )
              },
              {
                title: 'Type',
                render: (_, row: DashboardApprovalItem) => (
                  <Tag>{approvalKindLabel(row.kind)}</Tag>
                )
              },
	              {
	                title: 'Request',
	                render: (_, row: DashboardApprovalItem) => (
	                  <div className={`dashboard-approval-request-card dashboard-approval-request-card--${row.priority.toLowerCase()}`}>
	                    <Typography.Text strong>{row.title}</Typography.Text>
	                    <Typography.Text type="secondary">{row.subtitle}</Typography.Text>
	                    {row.reviewScope !== 'SHOP' && row.reviewScopeLabel ? (
	                      <div style={{ marginTop: 6 }}>
	                        <Tag color={row.reviewScope === 'DIRECT' ? 'blue' : 'purple'}>{row.reviewScopeLabel}</Tag>
	                      </div>
	                    ) : null}
	                  </div>
	                )
	              },
              {
                title: 'Amount / Qty',
                width: 170,
                render: (_, row: DashboardApprovalItem) => {
                  const metric = approvalMetric(row);
                  if (!metric) {
                    return <Typography.Text type="secondary">-</Typography.Text>;
                  }
                  const theme = approvalMetricTheme(row.kind);

                  return (
                    <div
                      style={{
                        minWidth: 120,
                        borderRadius: 12,
                        padding: '10px 12px',
                        background: theme.background,
                        border: `1px solid ${theme.border}`,
                        boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.35)'
                      }}
                    >
                      <Typography.Text
                        style={{
                          display: 'block',
                          fontSize: 12,
                          lineHeight: 1.2,
                          color: theme.labelColor,
                          fontWeight: 600,
                          textTransform: 'uppercase',
                          letterSpacing: 0.3
                        }}
                      >
                        {metric.label}
                      </Typography.Text>
                      <Typography.Text
                        style={{
                          display: 'block',
                          marginTop: 2,
                          fontSize: 22,
                          lineHeight: 1.1,
                          color: theme.valueColor,
                          fontWeight: 800
                        }}
                      >
                        {metric.value}
                      </Typography.Text>
                    </div>
                  );
                }
              },
              {
                title: 'Waiting',
                width: 170,
                render: (_, row: DashboardApprovalItem) => {
                  const waiting = approvalWaitingMeta(row, approvalClock);
                  return (
                    <Space direction="vertical" size={2}>
                      <span
                        className={`dashboard-approval-waiting-pill${
                          waiting.isOverdue ? ' dashboard-approval-waiting-pill--overdue' : ''
                        }`}
                      >
                        {waiting.label}
                      </span>
                      <Typography.Text type="secondary">
                        {dayjs(row.requestedAt).format('DD MMM YYYY, HH:mm')}
                      </Typography.Text>
                      {row.escalationLabel ? (
                        <Tag color={approvalEscalationColor(row.escalationLevel)}>{row.escalationLabel}</Tag>
                      ) : null}
                      {row.escalationActionLabel ? (
                        <Typography.Text type="secondary">{row.escalationActionLabel}</Typography.Text>
                      ) : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Shop',
                render: (_, row: DashboardApprovalItem) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.shopCode}</Typography.Text>
                    <Typography.Text type="secondary">{row.shopName}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Requested By',
                render: (_, row: DashboardApprovalItem) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text>{row.requestedByName || 'System / Staff'}</Typography.Text>
                    <Typography.Text type="secondary">
                      {row.priority === 'HIGH' ? 'Immediate attention' : row.priority === 'MEDIUM' ? 'Review soon' : 'Standard review'}
                    </Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Actions',
                render: (_, row: DashboardApprovalItem) => (
                  <Space wrap>
                    <Button
                      size="small"
                      onClick={() => {
                        setApprovalsOpen(false);
                        navigate(row.openRoute);
                      }}
                    >
                      Open Module
                    </Button>
                    {row.kind === 'AHL_REVIEW' ? (
                      <Button
                        size="small"
                        type="primary"
                        loading={approvalsSubmittingId === row.id}
                        onClick={() => {
                          setAhlReviewState({
                            item: row,
                            approvedQuantity: Number(row.context?.quantityClaimed ?? 0),
                            rejectedQuantity: 0,
                            reviewNotes: ''
                          });
                        }}
                      >
                        Review AHL
                      </Button>
                    ) : row.kind === 'SERVICE_PART_RETURN' ? (
                      <Button
                        size="small"
                        type="primary"
                        loading={approvalsSubmittingId === row.id}
                        onClick={() => void submitServiceReturnVerification(row)}
                      >
                        Verify Return
                      </Button>
                    ) : (
                      <>
                        {row.kind === 'HR_APPROVAL_REQUEST' && row.reviewScope === 'DIRECT' && canReassignDirectApprovals ? (
                          <Button
                            size="small"
                            loading={approvalsSubmittingId === row.id}
                            onClick={() => void openApprovalReassign(row)}
                          >
                            {row.escalationLevel === 'ESCALATED' || row.escalationLevel === 'CRITICAL'
                              ? 'Escalate / Reassign'
                              : 'Reassign'}
                          </Button>
                        ) : null}
                        <Button
                          size="small"
                          type="primary"
                          loading={approvalsSubmittingId === row.id}
                          onClick={() => {
                            setApprovalReviewNotes('');
                            setApprovalReviewState({ item: row, decision: 'APPROVE' });
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="small"
                          danger
                          loading={approvalsSubmittingId === row.id}
                          onClick={() => {
                            setApprovalReviewNotes('');
                            setApprovalReviewState({ item: row, decision: 'REJECT' });
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  </Space>
                )
              }
            ]}
          />
        )}
      </Drawer>

      <Drawer
        open={duplicateCleanupOpen}
        width={1120}
        title="Approval Cleanup"
        onClose={() => setDuplicateCleanupOpen(false)}
        extra={
          <Space>
            <Badge count={duplicateSummary.total} />
            <Typography.Text type="secondary">
              {duplicateApprovals?.generatedAt
                ? `Updated ${new Date(duplicateApprovals.generatedAt).toLocaleString()}`
                : ''}
            </Typography.Text>
          </Space>
        }
      >
        {duplicateCleanupFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={duplicateCleanupFeedback.type} showIcon message={duplicateCleanupFeedback.message} />
        ) : null}
        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="This cleanup is for bad-data overlap only. Keep the single request that should remain active, and the system will reject the rest with an admin cleanup note."
        />
        {duplicateApprovals?.summary.kinds?.length ? (
          <Space wrap style={{ marginBottom: 12 }}>
            {duplicateApprovals.summary.kinds.map((entry) => (
              <Tag key={entry.kind}>{duplicateGroupLabel(entry.kind)}: {entry.count}</Tag>
            ))}
          </Space>
        ) : null}
        {duplicateApprovals?.groups?.length ? (
          <Table
            rowKey="groupKey"
            loading={duplicateCleanupLoading}
            dataSource={duplicateApprovals.groups}
            pagination={{ pageSize: 6 }}
            scroll={{ x: 'max-content' }}
            columns={[
              {
                title: 'Group',
                render: (_, row: DashboardDuplicateGroup) => (
                  <Space direction="vertical" size={2}>
                    <Space wrap>
                      <Tag color={row.kind === 'SALE_APPROVAL_CONFLICT' ? 'red' : 'orange'}>
                        {duplicateGroupLabel(row.kind)}
                      </Tag>
                      <Typography.Text strong>{row.title}</Typography.Text>
                    </Space>
                    <Typography.Text type="secondary">{row.subtitle}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Requests',
                width: 420,
                render: (_, row: DashboardDuplicateGroup) => (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {row.items.map((item) => (
                      <div
                        key={item.requestId}
                        style={{
                          border: '1px solid #e5e7eb',
                          borderRadius: 12,
                          padding: '10px 12px',
                          background:
                            item.requestId === row.suggestedKeepRequestId
                              ? 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)'
                              : '#fff'
                        }}
                      >
                        <Space wrap style={{ marginBottom: 4 }}>
                          <Tag color={item.requestId === row.suggestedKeepRequestId ? 'green' : 'default'}>
                            {item.requestId === row.suggestedKeepRequestId ? 'Suggested Keep' : 'Close Candidate'}
                          </Tag>
                          <Tag>{duplicateRequestKindLabel(item.requestKind)}</Tag>
                          <Typography.Text strong>{item.title}</Typography.Text>
                        </Space>
                        <Typography.Text type="secondary">{item.subtitle}</Typography.Text>
                        <div style={{ marginTop: 6, color: '#6b7280' }}>
                          {item.shopCode} | {item.requestedByName || 'System / Staff'} | {dayjs(item.requestedAt).format('DD MMM YYYY, HH:mm')}
                        </div>
                      </div>
                    ))}
                  </Space>
                )
              },
              {
                title: 'Action',
                width: 180,
                render: (_, row: DashboardDuplicateGroup) => (
                  <Button
                    type="primary"
                    onClick={() => {
                      setDuplicateCleanupNotes('');
                      setDuplicateCleanupState({
                        group: row,
                        keepRequestId: row.suggestedKeepRequestId
                      });
                    }}
                  >
                    Resolve Group
                  </Button>
                )
              }
            ]}
          />
        ) : (
          <Alert type="success" showIcon message="No duplicate/conflicting approval groups are open right now." />
        )}
      </Drawer>

      <Drawer
        open={warrantyQueueOpen}
        width={1180}
        title="Warranty Review Queue"
        onClose={closeWarrantyQueueDrawer}
        extra={
          <Space>
            <Badge count={warrantyQueueSummary.total} />
            <Typography.Text type="secondary">
              {warrantyQueue?.generatedAt ? `Updated ${new Date(warrantyQueue.generatedAt).toLocaleString()}` : ''}
            </Typography.Text>
          </Space>
        }
      >
        {warrantyQueueFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={warrantyQueueFeedback.type} showIcon message={warrantyQueueFeedback.message} />
        ) : null}
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="Warranty Pending" value={warrantyQueueSummary.total} />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="Claims Submitted" value={warrantyQueueSummary.kinds.find((entry) => entry.kind === 'WARRANTY_CLAIM')?.count ?? 0} />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="AHL Reviews" value={warrantyQueueSummary.kinds.find((entry) => entry.kind === 'AHL_REVIEW')?.count ?? 0} />
            </Card>
          </Col>
        </Row>

        <Alert
          style={{ marginBottom: 12 }}
          type="info"
          showIcon
          message="Warranty & AHL claim reviews."
        />

        {warrantyQueueItems.length === 0 ? (
          <Alert type="success" showIcon message="No warranty reviews are waiting right now." />
        ) : (
          <Table
            className="dashboard-approvals-table"
            rowKey={(row) => `${row.kind}-${row.id}`}
            loading={warrantyQueueLoading}
            dataSource={warrantyQueueItems}
            pagination={{ pageSize: 8 }}
            scroll={{ x: 'max-content' }}
            rowClassName={(row: DashboardApprovalItem) => `dashboard-approvals-row dashboard-approvals-row--${row.priority.toLowerCase()}`}
            columns={[
              {
                title: 'Type',
                render: (_, row: DashboardApprovalItem) => <Tag>{approvalKindLabel(row.kind)}</Tag>
              },
              {
                title: 'Request',
                render: (_, row: DashboardApprovalItem) => (
                  <div className={`dashboard-approval-request-card dashboard-approval-request-card--${row.priority.toLowerCase()}`}>
                    <Typography.Text strong>{row.title}</Typography.Text>
                    <Typography.Text type="secondary">{row.subtitle}</Typography.Text>
                  </div>
                )
              },
              {
                title: 'Amount / Qty',
                width: 170,
                render: (_, row: DashboardApprovalItem) => {
                  const metric = approvalMetric(row);
                  if (!metric) {
                    return <Typography.Text type="secondary">-</Typography.Text>;
                  }
                  const theme = approvalMetricTheme(row.kind);

                  return (
                    <div
                      style={{
                        minWidth: 120,
                        borderRadius: 12,
                        padding: '10px 12px',
                        background: theme.background,
                        border: `1px solid ${theme.border}`
                      }}
                    >
                      <Typography.Text style={{ display: 'block', fontSize: 12, color: theme.labelColor, fontWeight: 600 }}>
                        {metric.label}
                      </Typography.Text>
                      <Typography.Text style={{ display: 'block', marginTop: 2, fontSize: 22, color: theme.valueColor, fontWeight: 800 }}>
                        {metric.value}
                      </Typography.Text>
                    </div>
                  );
                }
              },
              {
                title: 'Waiting',
                width: 170,
                render: (_, row: DashboardApprovalItem) => {
                  const waiting = approvalWaitingMeta(row, approvalClock);
                  return (
                    <Space direction="vertical" size={2}>
                      <span
                        className={`dashboard-approval-waiting-pill${
                          waiting.isOverdue ? ' dashboard-approval-waiting-pill--overdue' : ''
                        }`}
                      >
                        {waiting.label}
                      </span>
                      <Typography.Text type="secondary">
                        {dayjs(row.requestedAt).format('DD MMM YYYY, HH:mm')}
                      </Typography.Text>
                      {row.escalationLabel ? (
                        <Tag color={approvalEscalationColor(row.escalationLevel)}>{row.escalationLabel}</Tag>
                      ) : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Shop',
                render: (_, row: DashboardApprovalItem) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.shopCode}</Typography.Text>
                    <Typography.Text type="secondary">{row.shopName}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Requested By',
                render: (_, row: DashboardApprovalItem) => row.requestedByName || 'System / Staff'
              },
              {
                title: 'Actions',
                render: (_, row: DashboardApprovalItem) => (
                  <Space wrap>
                    <Button
                      size="small"
                      onClick={() => {
                        setWarrantyQueueOpen(false);
                        navigate(row.openRoute);
                      }}
                    >
                      Open Warranty
                    </Button>
                    {row.kind === 'AHL_REVIEW' ? (
                      <Button
                        size="small"
                        type="primary"
                        loading={approvalsSubmittingId === row.id}
                        onClick={() => {
                          setAhlReviewState({
                            item: row,
                            approvedQuantity: Number(row.context?.quantityClaimed ?? 0),
                            rejectedQuantity: 0,
                            reviewNotes: ''
                          });
                        }}
                      >
                        Review AHL
                      </Button>
                    ) : (
                      <>
                        <Button
                          size="small"
                          type="primary"
                          loading={approvalsSubmittingId === row.id}
                          onClick={() => {
                            setApprovalReviewNotes('');
                            setApprovalReviewState({ item: row, decision: 'APPROVE' });
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="small"
                          danger
                          loading={approvalsSubmittingId === row.id}
                          onClick={() => {
                            setApprovalReviewNotes('');
                            setApprovalReviewState({ item: row, decision: 'REJECT' });
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                  </Space>
                )
              }
            ]}
          />
        )}
      </Drawer>

      <Modal
        open={Boolean(duplicateCleanupState)}
        title={duplicateCleanupState ? `Resolve ${duplicateGroupLabel(duplicateCleanupState.group.kind)}` : 'Resolve Approval Cleanup'}
        confirmLoading={duplicateCleanupSubmitting}
        okText="Resolve Cleanup"
        onCancel={() => {
          setDuplicateCleanupState(null);
          setDuplicateCleanupNotes('');
        }}
        onOk={() => void submitDuplicateCleanup()}
      >
        {duplicateCleanupState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="Choose the single request that should stay active. The system will reject every other request in this group."
            />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Group">{duplicateGroupLabel(duplicateCleanupState.group.kind)}</Descriptions.Item>
              <Descriptions.Item label="Title">{duplicateCleanupState.group.title}</Descriptions.Item>
              <Descriptions.Item label="Details">{duplicateCleanupState.group.subtitle}</Descriptions.Item>
            </Descriptions>
            <Radio.Group
              value={duplicateCleanupState.keepRequestId}
              onChange={(event) =>
                setDuplicateCleanupState((current) =>
                  current
                    ? { ...current, keepRequestId: String(event.target.value) }
                    : current
                )
              }
              style={{ width: '100%' }}
            >
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {duplicateCleanupState.group.items.map((item) => (
                  <div
                    key={item.requestId}
                    style={{
                      border: item.requestId === duplicateCleanupState.keepRequestId ? '1px solid #16a34a' : '1px solid #d1d5db',
                      borderRadius: 12,
                      padding: '12px 14px',
                      background:
                        item.requestId === duplicateCleanupState.keepRequestId
                          ? 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)'
                          : '#fff'
                    }}
                  >
                    <Radio value={item.requestId}>
                      <Space direction="vertical" size={2}>
                        <Space wrap>
                          <Tag color={item.requestId === duplicateCleanupState.keepRequestId ? 'green' : 'default'}>
                            {item.requestId === duplicateCleanupState.keepRequestId ? 'Keep This Request' : 'Close This Request'}
                          </Tag>
                          <Tag>{duplicateRequestKindLabel(item.requestKind)}</Tag>
                          <Typography.Text strong>{item.title}</Typography.Text>
                        </Space>
                        <Typography.Text type="secondary">{item.subtitle}</Typography.Text>
                        <Typography.Text type="secondary">
                          {item.shopCode} | {item.requestedByName || 'System / Staff'} | {dayjs(item.requestedAt).format('DD MMM YYYY, HH:mm')}
                        </Typography.Text>
                      </Space>
                    </Radio>
                  </div>
                ))}
              </Space>
            </Radio.Group>
            <Alert
              type="info"
              showIcon
              message={`This will reject ${duplicateCleanupState.group.items.length - 1} request${duplicateCleanupState.group.items.length - 1 === 1 ? '' : 's'} and keep only one active path.`}
            />
            <Input.TextArea
              rows={4}
              value={duplicateCleanupNotes}
              onChange={(event) => setDuplicateCleanupNotes(event.target.value)}
              placeholder="Add a short admin cleanup note"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(approvalReviewState)}
        title={
          approvalReviewState
            ? `${approvalReviewState.decision === 'APPROVE' ? 'Approve' : 'Reject'} ${approvalKindLabel(approvalReviewState.item.kind)}`
            : 'Review Approval'
        }
        confirmLoading={Boolean(approvalReviewState && approvalsSubmittingId === approvalReviewState.item.id)}
        okText={approvalReviewState?.decision === 'APPROVE' ? 'Approve' : 'Reject'}
        okButtonProps={{ danger: approvalReviewState?.decision === 'REJECT' }}
        onCancel={() => {
          setApprovalReviewState(null);
          setApprovalReviewNotes('');
        }}
        onOk={async () => {
          if (!approvalReviewState) {
            return;
          }
          await submitApprovalReview(approvalReviewState.item, approvalReviewState.decision, approvalReviewNotes);
        }}
      >
        {approvalReviewState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Type">{approvalKindLabel(approvalReviewState.item.kind)}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {approvalReviewState.item.shopCode} - {approvalReviewState.item.shopName}
              </Descriptions.Item>
              <Descriptions.Item label="Request">{approvalReviewState.item.title}</Descriptions.Item>
              <Descriptions.Item label="Details">{approvalReviewState.item.subtitle}</Descriptions.Item>
              <Descriptions.Item label="Requested By">{approvalReviewState.item.requestedByName || '-'}</Descriptions.Item>
            </Descriptions>
            <Input.TextArea
              rows={4}
              value={approvalReviewNotes}
              onChange={(event) => setApprovalReviewNotes(event.target.value)}
              placeholder={
                reviewNoteIsRequired(approvalReviewState.item, approvalReviewState.decision)
                  ? `Add at least ${approvalReviewState.item.noteMinLength} characters`
                  : 'Optional review note'
              }
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(approvalReassignState)}
        title={approvalReassignState ? `Reassign ${approvalReassignState.approval.requestNo}` : 'Reassign Approval'}
        confirmLoading={Boolean(approvalReassignState && approvalsSubmittingId === approvalReassignState.approval.id)}
        okText="Reassign"
        onCancel={() => {
          setApprovalReassignState(null);
          setApprovalReassignTargetId('');
          setApprovalReassignReason('');
        }}
        onOk={() => void submitApprovalReassign()}
      >
        {approvalReassignState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="Move this approval to another active reviewer"
              description="Use reassignment when the current owner is absent, overloaded, archived, or should not hold this request anymore."
            />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Request">{approvalReassignState.approval.requestNo}</Descriptions.Item>
              <Descriptions.Item label="Type">{approvalReassignState.approval.requestType}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {approvalReassignState.approval.shop.code} - {approvalReassignState.approval.shop.name}
              </Descriptions.Item>
              <Descriptions.Item label="Current Reviewer">
                {approvalReassignState.approval.currentAssignee
                  ? `${approvalReassignState.approval.currentAssignee.fullName} (${approvalReassignState.approval.currentAssignee.employeeNo})`
                  : 'No reviewer assigned'}
              </Descriptions.Item>
            </Descriptions>
            <Select
              showSearch
              optionFilterProp="label"
              value={approvalReassignTargetId || undefined}
              onChange={(value) => setApprovalReassignTargetId(String(value))}
              placeholder="Select the new reviewer"
              options={approvalReassignState.candidates.map((candidate) => ({
                value: candidate.id,
                label: `${candidate.fullName} (${candidate.employeeNo}) - ${candidate.designation}`
              }))}
            />
            <Input.TextArea
              rows={4}
              value={approvalReassignReason}
              onChange={(event) => setApprovalReassignReason(event.target.value)}
              placeholder="Add a short reassignment reason"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(exceptionOwnerState)}
        title={exceptionOwnerState ? `Assign Owner - ${exceptionOwnerState.item.title}` : 'Assign Exception Owner'}
        confirmLoading={Boolean(exceptionOwnerState && exceptionActionSubmittingId === exceptionOwnerState.item.id)}
        okText="Assign Owner"
        onCancel={() => {
          setExceptionOwnerState(null);
          setExceptionOwnerTargetId('');
          setExceptionOwnerNote('');
        }}
        onOk={() => void submitExceptionOwner()}
      >
        {exceptionOwnerState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="Assign this exception to the person who should clear it"
              description="This keeps the Exception Center practical for daily management without changing the underlying business record."
            />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Exception">{exceptionOwnerState.item.title}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {exceptionOwnerState.item.shopCode} - {exceptionOwnerState.item.shopName}
              </Descriptions.Item>
              <Descriptions.Item label="Suggested Lane">{exceptionOwnerState.item.ownerLabel}</Descriptions.Item>
            </Descriptions>
            <Select
              showSearch
              optionFilterProp="label"
              value={exceptionOwnerTargetId || undefined}
              onChange={(value) => setExceptionOwnerTargetId(String(value))}
              placeholder="Select owner"
              options={exceptionOwnerState.candidates.map((candidate) => ({
                value: candidate.id,
                label: `${candidate.fullName}${candidate.employeeNo ? ` (${candidate.employeeNo})` : ''}${candidate.designation ? ` - ${candidate.designation}` : ''}`
              }))}
            />
            <Input.TextArea
              rows={3}
              value={exceptionOwnerNote}
              onChange={(event) => setExceptionOwnerNote(event.target.value)}
              placeholder="Optional assignment note"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(exceptionSnoozeState)}
        title={exceptionSnoozeState ? `Snooze - ${exceptionSnoozeState.item.title}` : 'Snooze Exception'}
        confirmLoading={Boolean(exceptionSnoozeState && exceptionActionSubmittingId === exceptionSnoozeState.item.id)}
        okText="Snooze"
        onCancel={() => {
          setExceptionSnoozeState(null);
          setExceptionSnoozeUntil(dayjs().add(4, 'hour'));
          setExceptionSnoozeReason('');
        }}
        onOk={() => void submitExceptionSnooze()}
      >
        {exceptionSnoozeState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="Temporarily hide this exception from the open punch-list"
              description="Use snooze when the work is already planned, waiting on someone else, or should come back later."
            />
            <DatePicker
              showTime
              format="DD/MM/YYYY hh:mm A"
              value={exceptionSnoozeUntil}
              onChange={(value) => setExceptionSnoozeUntil(value)}
              style={{ width: '100%' }}
            />
            <Input.TextArea
              rows={3}
              value={exceptionSnoozeReason}
              onChange={(event) => setExceptionSnoozeReason(event.target.value)}
              placeholder="Optional snooze reason"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(exceptionResolveState)}
        title={exceptionResolveState ? `Resolve - ${exceptionResolveState.item.title}` : 'Resolve Exception'}
        confirmLoading={Boolean(exceptionResolveState && exceptionActionSubmittingId === exceptionResolveState.item.id)}
        okText="Mark Resolved"
        onCancel={() => {
          setExceptionResolveState(null);
          setExceptionResolveNote('');
        }}
        onOk={() => void submitExceptionResolve()}
      >
        {exceptionResolveState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="success"
              showIcon
              message="Mark this exception resolved"
              description="Use this when the issue is handled and should leave the open management punch-list."
            />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Exception">{exceptionResolveState.item.title}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {exceptionResolveState.item.shopCode} - {exceptionResolveState.item.shopName}
              </Descriptions.Item>
            </Descriptions>
            <Input.TextArea
              rows={4}
              value={exceptionResolveNote}
              onChange={(event) => setExceptionResolveNote(event.target.value)}
              placeholder="Add a short resolution note"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(ahlReviewState)}
        title={ahlReviewState ? `AHL Review - ${ahlReviewState.item.title}` : 'AHL Review'}
        confirmLoading={Boolean(ahlReviewState && approvalsSubmittingId === ahlReviewState.item.id)}
        okText="Save AHL Review"
        onCancel={() => setAhlReviewState(null)}
        onOk={() => void submitAhlReview()}
      >
        {ahlReviewState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Shop">
                {ahlReviewState.item.shopCode} - {ahlReviewState.item.shopName}
              </Descriptions.Item>
              <Descriptions.Item label="Claim">{ahlReviewState.item.title}</Descriptions.Item>
              <Descriptions.Item label="Details">{ahlReviewState.item.subtitle}</Descriptions.Item>
              <Descriptions.Item label="Claimed Qty">
                {Number(ahlReviewState.item.context?.quantityClaimed ?? 0)}
              </Descriptions.Item>
            </Descriptions>
            <Row gutter={12}>
              <Col span={12}>
                <Typography.Text strong>Approved Qty</Typography.Text>
                <InputNumber
                  min={0}
                  max={Number(ahlReviewState.item.context?.quantityClaimed ?? 0)}
                  value={ahlReviewState.approvedQuantity}
                  onChange={(value) =>
                    setAhlReviewState((current) =>
                      current
                        ? { ...current, approvedQuantity: Number(value ?? 0) }
                        : current
                    )
                  }
                  style={{ width: '100%', marginTop: 6 }}
                />
              </Col>
              <Col span={12}>
                <Typography.Text strong>Rejected Qty</Typography.Text>
                <InputNumber
                  min={0}
                  max={Number(ahlReviewState.item.context?.quantityClaimed ?? 0)}
                  value={ahlReviewState.rejectedQuantity}
                  onChange={(value) =>
                    setAhlReviewState((current) =>
                      current
                        ? { ...current, rejectedQuantity: Number(value ?? 0) }
                        : current
                    )
                  }
                  style={{ width: '100%', marginTop: 6 }}
                />
              </Col>
            </Row>
            <Alert
              type={
                ahlReviewState.approvedQuantity + ahlReviewState.rejectedQuantity ===
                Number(ahlReviewState.item.context?.quantityClaimed ?? 0)
                  ? 'info'
                  : 'warning'
              }
              showIcon
              message={
                ahlReviewState.approvedQuantity + ahlReviewState.rejectedQuantity ===
                Number(ahlReviewState.item.context?.quantityClaimed ?? 0)
                  ? 'Approved and rejected quantities balance correctly.'
                  : `Approved qty + rejected qty must equal claimed qty ${Number(ahlReviewState.item.context?.quantityClaimed ?? 0)}.`
              }
            />
            <Input.TextArea
              rows={4}
              value={ahlReviewState.reviewNotes}
              onChange={(event) =>
                setAhlReviewState((current) =>
                  current
                    ? { ...current, reviewNotes: event.target.value }
                    : current
                )
              }
              placeholder="AHL review note is required"
            />
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
