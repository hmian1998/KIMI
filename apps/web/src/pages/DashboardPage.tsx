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
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import './DashboardPage.css';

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
  month: string;
  salesCount: number;
  salesValue: number;
  purchaseCount: number;
  purchaseValue: number;
  openServiceJobs: number;
  lowStockItems: number;
  pendingTransfers: number;
  payrollCount: number;
  payrollValue: number;
  purchaseDraftCount: number;
  purchaseSubmittedCount: number;
  purchasePartialReceivedCount: number;
}

interface DashboardFeedback {
  type: 'success' | 'error';
  message: string;
}

type DashboardApprovalKind =
  | 'DAILY_CLOSING'
  | 'STOCK_ADJUSTMENT'
  | 'BULK_INVENTORY_IMPORT'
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

interface DashboardApprovalItem {
  id: string;
  kind: DashboardApprovalKind;
  priority: DashboardApprovalPriority;
  priorityRank: number;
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
  summary: {
    total: number;
    priorities: {
      high: number;
      medium: number;
      low: number;
    };
    kinds: Array<{
      kind: DashboardApprovalKind;
      count: number;
    }>;
  };
  items: DashboardApprovalItem[];
}

interface DashboardApprovalReviewState {
  item: DashboardApprovalItem;
  decision: 'APPROVE' | 'REJECT';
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

interface DashboardDuplicateCleanupState {
  group: DashboardDuplicateGroup;
  keepRequestId: string;
}

interface DashboardAhlReviewState {
  item: DashboardApprovalItem;
  approvedQuantity: number;
  rejectedQuantity: number;
  reviewNotes: string;
}

function metricCardStyle(gradient: string) {
  return {
    borderRadius: 14,
    border: 'none',
    background: gradient,
    boxShadow: '0 6px 20px rgba(0,0,0,0.08)'
  };
}

function approvalKindLabel(kind: DashboardApprovalKind) {
  switch (kind) {
    case 'DAILY_CLOSING':
      return 'Daily Closing';
    case 'STOCK_ADJUSTMENT':
      return 'Stock Adjustment';
    case 'BULK_INVENTORY_IMPORT':
      return 'Bulk Inventory Import';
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
  const requested = dayjs(item.requestedAt);
  const minutes = Math.max(0, nowValue.diff(requested, 'minute'));
  const thresholdMinutes = item.priority === 'HIGH' ? 60 : item.priority === 'MEDIUM' ? 4 * 60 : 12 * 60;

  return {
    label: formatWaitingLabel(item.requestedAt, nowValue),
    isOverdue: minutes >= thresholdMinutes
  };
}

export function DashboardPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, shops, user, analyticsShopIds } = useAuth();
  const [admin, setAdmin] = useState<AdminSummary | null>(null);
  const [shop, setShop] = useState<ShopSummary | null>(null);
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
  const [ahlReviewState, setAhlReviewState] = useState<DashboardAhlReviewState | null>(null);
  const [dashboardSearch, setDashboardSearch] = useState('');
  const [dashboardFrom, setDashboardFrom] = useState<Dayjs | null>(dayjs().startOf('month'));
  const [dashboardTo, setDashboardTo] = useState<Dayjs | null>(dayjs());
  const [pageFeedback, setPageFeedback] = useState<DashboardFeedback | null>(null);
  const [approvalClock, setApprovalClock] = useState(() => dayjs());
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
  const canViewApprovalsInbox = Boolean(user && Array.isArray(user.approvalAccess) && user.approvalAccess.length > 0);
  const canViewWarrantyQueue = Boolean(user?.approvalAccess?.includes('warranty-review'));

  const loadDashboard = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const rangeParams = {
        from: dashboardFrom?.startOf('day').toISOString(),
        to: dashboardTo?.endOf('day').toISOString()
      };

      if (!isSystemAdmin && selectedShopId) {
        const shopResponse = await api.get<ShopSummary>(`/dashboard/shop/${selectedShopId}`, {
          params: rangeParams
        });
        setShop(shopResponse.data);
      } else if (selectedDashboardShopId) {
        const shopResponse = await api.get<ShopSummary>(`/dashboard/shop/${selectedDashboardShopId}`, {
          params: rangeParams
        });
        setShop(shopResponse.data);
      } else {
        setShop(null);
      }

      if (isSystemAdmin) {
        const adminResponse = await api.get<AdminSummary>('/dashboard/admin', {
          params: {
            ...rangeParams,
            ...(normalizedDashboardShopIds.length !== shops.length
              ? { shopIds: normalizedDashboardShopIds.join(',') }
              : {})
          }
        });
        setAdmin(adminResponse.data);
      } else {
        setAdmin(null);
      }

      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load dashboard');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  }, [dashboardFrom, dashboardTo, isSystemAdmin, normalizedDashboardShopIds, selectedDashboardShopId, selectedShopId, shops.length]);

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
    void loadApprovals();
    void loadDuplicateApprovals();
    void loadWarrantyQueue();
  }, [loadApprovals, loadDashboard, loadDuplicateApprovals, loadWarrantyQueue]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setApprovalClock(dayjs());
    }, 60000);

    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('approvals') === '1' && canViewApprovalsInbox) {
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

  const approvalItems = useMemo(
    () =>
      [...(approvals?.items ?? [])].sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      }),
    [approvals?.items]
  );
  const warrantyQueueItems = useMemo(
    () =>
      [...(warrantyQueue?.items ?? [])].sort((first, second) => {
        if (first.priorityRank !== second.priorityRank) {
          return first.priorityRank - second.priorityRank;
        }
        return dayjs(first.requestedAt).valueOf() - dayjs(second.requestedAt).valueOf();
      }),
    [warrantyQueue?.items]
  );
  const approvalSummary = approvals?.summary ?? {
    total: 0,
    priorities: { high: 0, medium: 0, low: 0 },
    kinds: []
  };
  const warrantyQueueSummary = warrantyQueue?.summary ?? {
    total: 0,
    priorities: { high: 0, medium: 0, low: 0 },
    kinds: []
  };
  const duplicateSummary = duplicateApprovals?.summary ?? {
    total: 0,
    kinds: []
  };

  const closeApprovalsDrawer = useCallback(() => {
    setApprovalsOpen(false);
    const params = new URLSearchParams(location.search);
    if (params.get('approvals') === '1') {
      params.delete('approvals');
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
      const isWarrantyQueueItem = item.kind === 'WARRANTY_CLAIM' || item.kind === 'AHL_REVIEW';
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

      {aggregatedAdminSummary ? (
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

      {shop && (!isSystemAdmin || normalizedDashboardShopIds.length === 1) ? (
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
        </>
      ) : null}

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
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="Pending Approvals" value={approvalSummary.total} />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="High Priority" value={approvalSummary.priorities.high} />
            </Card>
          </Col>
          <Col xs={24} sm={8}>
            <Card size="small">
              <Statistic title="Medium Priority" value={approvalSummary.priorities.medium} />
            </Card>
          </Col>
        </Row>

        {approvalItems.length === 0 ? (
          <Alert type="success" showIcon message="No approvals are waiting right now." />
        ) : (
          <Table
            className="dashboard-approvals-table"
            rowKey={(row) => `${row.kind}-${row.id}`}
            loading={approvalsLoading}
            dataSource={approvalItems}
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
