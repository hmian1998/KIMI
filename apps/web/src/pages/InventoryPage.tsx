import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Divider,
  Drawer,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  message
} from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { VEHICLE_MODEL_OPTIONS } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import './InventoryPage.css';

interface Category {
  id: string;
  name: string;
}

interface Part {
  id: string;
  code: string;
  name: string;
  shelf?: string | null;
  salePrice: number | string;
  wholesalePrice?: number | string;
  purchasePrice: number | string;
  masterSyncDate?: string | null;
  reorderLevel: number;
  stockQuantity?: number;
  applicableModels?: string[];
  warrantyApplicable?: boolean;
  warrantyMonths?: number;
  isOnline?: boolean;
  description?: string | null;
  isArchived?: boolean;
  archivedAt?: string | null;
}

interface Stock {
  id: string;
  quantity: number;
  shelf?: string | null;
  part: Part;
  partId: string;
}

interface PartHistoryFinancialRef {
  transactionNo: string;
  accountHeadCode: string;
  accountHeadName: string;
  direction: string;
  amount: number;
}

interface PartHistoryEntry {
  id: string;
  transactionId: string;
  createdAt: string;
  txnType: string;
  direction: 'IN' | 'OUT';
  quantity: number;
  referenceType: string | null;
  referenceId: string | null;
  createdByName: string | null;
  notes: string | null;
  sourceLabel: string;
  documentNo: string | null;
  counterparty: string | null;
  detail: string | null;
  priceLabel: string | null;
  unitPrice: number | null;
  lineAmount: number | null;
  financialRefs: PartHistoryFinancialRef[];
}

interface PartHistoryResponse {
  part: {
    id: string;
    code: string;
    name: string;
    description: string | null;
    categoryName: string;
    purchasePrice: number;
    salePrice: number;
    wholesalePrice: number;
    reorderLevel: number;
    applicableModels: string[];
  };
  stock: {
    quantity: number;
    reserved: number;
    shelf?: string | null;
    updatedAt: string;
  };
  summary: {
    totalInQuantity: number;
    totalOutQuantity: number;
    lastInAt: string | null;
    lastOutAt: string | null;
  };
  inbound: PartHistoryEntry[];
  outbound: PartHistoryEntry[];
}

interface PartDeleteRequest {
  id: string;
  reason: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  actionTaken?: 'ARCHIVED' | 'DELETED' | null;
  createdAt: string;
  reviewedAt?: string | null;
  part?: Part | null;
  requestedBy?: { fullName?: string | null; username?: string | null } | null;
  reviewedBy?: { fullName?: string | null; username?: string | null } | null;
}

interface StockAdjustmentRequest {
  id: string;
  requestNo: string;
  quantity: number;
  adjustmentType: 'IN' | 'OUT';
  notes?: string | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  requestedAt: string;
  reviewedAt?: string | null;
  appliedAt?: string | null;
  part?: Pick<Part, 'id' | 'code' | 'name' | 'salePrice'> | null;
  requestedBy?: { fullName?: string | null; username?: string | null } | null;
  reviewedBy?: { fullName?: string | null; username?: string | null } | null;
}

interface InventoryBulkImportRequest {
  id: string;
  requestNo: string;
  processedRows: number;
  requestedPartUpdates: number;
  requestedStockUpdates: number;
  unchangedRows: number;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  requestedAt: string;
  reviewedAt?: string | null;
  appliedAt?: string | null;
  requestedBy?: { fullName?: string | null; username?: string | null } | null;
  reviewedBy?: { fullName?: string | null; username?: string | null } | null;
}

interface ScrapCategory {
  id: string;
  name: string;
  metricUnit: 'QTY' | 'KG';
  defaultRate: number;
  autoTrackSource?: string | null;
  isActive: boolean;
}

interface ScrapSummaryRow {
  scrapCategoryId: string;
  name: string;
  metricUnit: 'QTY' | 'KG';
  autoTrackSource?: string | null;
  currentQuantity: number;
  generatedQuantity: number;
  closedQuantity: number;
  adjustmentInQuantity: number;
  adjustmentOutQuantity: number;
  approximateQuantity: number;
  totalClosedAmount: number;
  lastEntryAt?: string | null;
}

interface ScrapModelBreakdownRow {
  scrapCategoryId: string;
  scrapCategoryName: string;
  model: string;
  quantity: number;
}

interface ScrapLedgerRow {
  id: string;
  createdAt: string;
  entryType: 'GENERATED' | 'CLOSED' | 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT';
  quantity: number;
  quotedRate?: number | null;
  totalAmount?: number | null;
  approximate: boolean;
  sourceLabel?: string | null;
  notes?: string | null;
  modelSnapshot?: string | null;
  partCodeSnapshot?: string | null;
  partNameSnapshot?: string | null;
  categoryName: string;
  metricUnit: 'QTY' | 'KG';
  saleRef?: string | null;
  jobRef?: string | null;
  regNumber?: string | null;
  createdByName?: string | null;
}

interface ScrapDashboardResponse {
  categories: ScrapCategory[];
  summary: ScrapSummaryRow[];
  modelBreakdown: ScrapModelBreakdownRow[];
  ledger: ScrapLedgerRow[];
}

type MasterSyncField = 'PRICE' | 'DATE' | 'NAME';

interface InventoryFeedback {
  type: 'success' | 'error';
  message: string;
}

interface AhlImportWorkbookResponse {
  categoryName: string;
  importedRows: number;
  uniqueCodes: number;
  createdCount: number;
  updatedCount: number;
  syncedOtherShops: number;
  duplicateNotes: string[];
}

interface AhlImportHistoryRow {
  id: string;
  createdAt: string;
  action: string;
  importedBy: string;
  details?: {
    source?: string;
    importedRows?: number;
    uniqueCodes?: number;
    createdCount?: number;
    updatedCount?: number;
    syncedOtherShops?: number;
    duplicateNotes?: string[];
  } | null;
}

function matchesOptionSearch(
  option: { searchText?: string; data?: { searchText?: string } } | undefined,
  input: string
) {
  const query = input.trim().toLowerCase();
  const haystack = String(option?.searchText ?? option?.data?.searchText ?? '');
  return haystack.includes(query);
}

export function InventoryPage() {
  const { selectedShopId, user, shops } = useAuth();
  const [categoryForm] = Form.useForm();
  const [partForm] = Form.useForm();
  const [updatePartForm] = Form.useForm();
  const [adjustForm] = Form.useForm();
  const [scrapCategoryForm] = Form.useForm();
  const [scrapEntryForm] = Form.useForm();
  const [categories, setCategories] = useState<Category[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [partDeleteRequests, setPartDeleteRequests] = useState<PartDeleteRequest[]>([]);
  const [adjustmentRequests, setAdjustmentRequests] = useState<StockAdjustmentRequest[]>([]);
  const [bulkImportRequests, setBulkImportRequests] = useState<InventoryBulkImportRequest[]>([]);
  const [scrapCategories, setScrapCategories] = useState<ScrapCategory[]>([]);
  const [scrapSummary, setScrapSummary] = useState<ScrapSummaryRow[]>([]);
  const [scrapModelBreakdown, setScrapModelBreakdown] = useState<ScrapModelBreakdownRow[]>([]);
  const [scrapLedger, setScrapLedger] = useState<ScrapLedgerRow[]>([]);
  const [stocks, setStocks] = useState<Stock[]>([]);
  const [inventorySearch, setInventorySearch] = useState('');
  const deferredInventorySearch = useDeferredValue(inventorySearch);
  const [showArchived, setShowArchived] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedHistory, setSelectedHistory] = useState<PartHistoryResponse | null>(null);
  const [masterSyncField, setMasterSyncField] = useState<MasterSyncField>('PRICE');
  const [bulkFile, setBulkFile] = useState<File | null>(null);
  const [ahlWorkbookFile, setAhlWorkbookFile] = useState<File | null>(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [ahlImporting, setAhlImporting] = useState(false);
  const [ahlHistoryLoading, setAhlHistoryLoading] = useState(false);
  const [ahlImportHistory, setAhlImportHistory] = useState<AhlImportHistoryRow[]>([]);
  const [duplicateNotesModal, setDuplicateNotesModal] = useState<string[] | null>(null);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [partDeleteRequestsLoading, setPartDeleteRequestsLoading] = useState(false);
  const [adjustmentRequestsLoading, setAdjustmentRequestsLoading] = useState(false);
  const [bulkImportRequestsLoading, setBulkImportRequestsLoading] = useState(false);
  const [deleteRequestTarget, setDeleteRequestTarget] = useState<Part | null>(null);
  const [deleteRequestReason, setDeleteRequestReason] = useState('');
  const [deleteRequestSubmitting, setDeleteRequestSubmitting] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<InventoryFeedback | null>(null);
  const [categoryFeedback, setCategoryFeedback] = useState<InventoryFeedback | null>(null);
  const [adjustmentFeedback, setAdjustmentFeedback] = useState<InventoryFeedback | null>(null);
  const [adjustmentRequestFeedback, setAdjustmentRequestFeedback] = useState<InventoryFeedback | null>(null);
  const [bulkFeedback, setBulkFeedback] = useState<InventoryFeedback | null>(null);
  const [bulkImportRequestFeedback, setBulkImportRequestFeedback] = useState<InventoryFeedback | null>(null);
  const [updatePartFeedback, setUpdatePartFeedback] = useState<InventoryFeedback | null>(null);
  const [createPartFeedback, setCreatePartFeedback] = useState<InventoryFeedback | null>(null);
  const [deleteRequestFeedback, setDeleteRequestFeedback] = useState<InventoryFeedback | null>(null);
  const [syncSourceShopId, setSyncSourceShopId] = useState<string>('');
  const [syncTargetShopIds, setSyncTargetShopIds] = useState<string[]>([]);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncResult, setSyncResult] = useState<{
    totalSourceParts: number;
    categoriesCreated: number;
    partsCreated: number;
    partsUpdated: number;
    stocksInitialized: number;
    targetShops: string[];
  } | null>(null);
  const [categorySetupOpen, setCategorySetupOpen] = useState(false);
  const [partSetupOpen, setPartSetupOpen] = useState(false);
  const [bulkToolsOpen, setBulkToolsOpen] = useState(false);
  const [scrapDeskOpen, setScrapDeskOpen] = useState(false);
  const [scrapLoading, setScrapLoading] = useState(false);
  const [scrapFeedback, setScrapFeedback] = useState<InventoryFeedback | null>(null);
  const createOpeningStock = Form.useWatch('openingStock', partForm) as number | undefined;
  const adjustPartId = Form.useWatch('partId', adjustForm) as string | undefined;
  const updatePartId = Form.useWatch('partId', updatePartForm) as string | undefined;
  const scrapPartId = Form.useWatch('partId', scrapEntryForm) as string | undefined;
  const selectedScrapCategoryId = Form.useWatch('scrapCategoryId', scrapEntryForm) as string | undefined;

  const canManageInventory =
    user?.roles.includes('System Admin') || user?.permissions.includes('inventory.manage');
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canManagePartCategories = user?.roles.includes('System Admin') === true;
  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const supportsWholesalePricing = selectedShop?.supportsWholesalePricing === true;
  const isMainStoreMaster = selectedShop?.code === 'MAIN';
  const masterSyncFieldOptions = [
    { label: 'Price', value: 'PRICE' },
    { label: 'Date', value: 'DATE' },
    { label: 'Name', value: 'NAME' }
  ];

  const stockByPartId = useMemo(
    () =>
      new Map(
        stocks.map((stock) => [
          stock.partId,
          {
            quantity: stock.quantity,
            reorderLevel: stock.part.reorderLevel
          }
        ])
      ),
    [stocks]
  );

  const formatApplicableModels = (models?: string[]) =>
    models && models.length > 0 ? models.join(', ') : 'All Models';

  const formatShelf = (value?: string | null) => {
    const raw = value?.trim();
    if (!raw) {
      return '-';
    }

    return raw
      .split(/[\n,;|]+/)
      .map((segment) => segment.trim())
      .filter(Boolean)
      .join(' | ');
  };

  const formatDateTime = (value?: string | Date | null) =>
    value
      ? new Intl.DateTimeFormat('en-PK', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        }).format(new Date(value))
      : 'N/A';

  const loadDeleteRequests = useCallback(async () => {
    if (!selectedShopId || !isMainStoreMaster || !isSystemAdmin) {
      setPartDeleteRequests([]);
      return;
    }

    setPartDeleteRequestsLoading(true);
    try {
      const response = await api.get<PartDeleteRequest[]>('/inventory/part-delete-requests', {
        params: { shopId: selectedShopId }
      });
      setPartDeleteRequests(response.data);
      setDeleteRequestFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load product delete requests');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setPartDeleteRequestsLoading(false);
    }
  }, [isMainStoreMaster, isSystemAdmin, selectedShopId]);

  const loadAdjustmentRequests = useCallback(async () => {
    if (!selectedShopId || !canManageInventory) {
      setAdjustmentRequests([]);
      return;
    }

    setAdjustmentRequestsLoading(true);
    try {
      const response = await api.get<StockAdjustmentRequest[]>('/inventory/adjustment-requests', {
        params: {
          shopId: selectedShopId
        }
      });
      setAdjustmentRequests(response.data);
      setAdjustmentRequestFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load stock adjustment requests');
      setAdjustmentRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setAdjustmentRequestsLoading(false);
    }
  }, [canManageInventory, selectedShopId]);

  const loadBulkImportRequests = useCallback(async () => {
    if (!selectedShopId || !canManageInventory) {
      setBulkImportRequests([]);
      return;
    }

    setBulkImportRequestsLoading(true);
    try {
      const response = await api.get<InventoryBulkImportRequest[]>('/inventory/bulk-import-requests', {
        params: {
          shopId: selectedShopId
        }
      });
      setBulkImportRequests(response.data);
      setBulkImportRequestFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load bulk inventory requests');
      setBulkImportRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setBulkImportRequestsLoading(false);
    }
  }, [canManageInventory, selectedShopId]);

  const loadScrapDashboard = useCallback(async () => {
    if (!selectedShopId || !canManageInventory) {
      setScrapCategories([]);
      setScrapSummary([]);
      setScrapModelBreakdown([]);
      setScrapLedger([]);
      return;
    }

    setScrapLoading(true);
    try {
      const response = await api.get<ScrapDashboardResponse>('/inventory/scrap/dashboard', {
        params: {
          shopId: selectedShopId
        }
      });
      setScrapCategories(response.data.categories);
      setScrapSummary(response.data.summary);
      setScrapModelBreakdown(response.data.modelBreakdown);
      setScrapLedger(response.data.ledger);
      setScrapFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load scrap dashboard');
      setScrapFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setScrapLoading(false);
    }
  }, [canManageInventory, selectedShopId]);

  const loadAhlImportHistory = useCallback(async () => {
    if (!selectedShopId || !isMainStoreMaster || !canManageInventory) {
      setAhlImportHistory([]);
      return;
    }

    setAhlHistoryLoading(true);
    try {
      const response = await api.get<AhlImportHistoryRow[]>('/inventory/parts/import-ahl-price-list/history', {
        params: {
          shopId: selectedShopId,
          limit: 8
        }
      });
      setAhlImportHistory(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load AHL import history');
      setBulkFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setAhlHistoryLoading(false);
    }
  }, [canManageInventory, isMainStoreMaster, selectedShopId]);

  const submitDeleteRequest = async () => {
    if (!deleteRequestTarget) {
      return;
    }

    const reason = deleteRequestReason.trim();
    if (reason.length < 5) {
      const detail = 'Please enter a clear reason for delete request.';
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setDeleteRequestSubmitting(true);
    try {
      setDeleteRequestFeedback(null);
      await api.post(`/inventory/parts/${deleteRequestTarget.id}/delete-request`, { reason });
      message.success('Product delete request sent for admin approval');
      setDeleteRequestFeedback({ type: 'success', message: 'Product delete request sent for admin approval.' });
      setDeleteRequestTarget(null);
      setDeleteRequestReason('');
      await Promise.all([loadDeleteRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create product delete request');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDeleteRequestSubmitting(false);
    }
  };

  const reviewDeleteRequest = async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      setDeleteRequestFeedback(null);
      await api.patch(`/inventory/part-delete-requests/${requestId}/review`, { decision });
      message.success(`Product delete request ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
      setDeleteRequestFeedback({
        type: 'success',
        message: `Product delete request ${decision === 'APPROVE' ? 'approved' : 'rejected'} successfully.`
      });
      await Promise.all([loadDeleteRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review product delete request');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const unarchivePart = async (partId: string) => {
    try {
      setDeleteRequestFeedback(null);
      await api.patch(`/inventory/parts/${partId}/unarchive`);
      message.success('Product unarchived');
      setDeleteRequestFeedback({ type: 'success', message: 'Product unarchived successfully.' });
      await Promise.all([loadDeleteRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to unarchive product');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const formatMoney = (value?: number | null) => (typeof value === 'number' ? value.toFixed(2) : 'N/A');

  const reviewAdjustmentRequest = async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      setAdjustmentRequestFeedback(null);
      await api.patch(`/inventory/adjustment-requests/${requestId}/review`, { decision });
      const text = `Stock adjustment request ${decision === 'APPROVE' ? 'approved' : 'rejected'}`;
      message.success(text);
      setAdjustmentRequestFeedback({
        type: 'success',
        message: `${text.charAt(0).toUpperCase()}${text.slice(1)} successfully.`
      });
      await Promise.all([loadAdjustmentRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review stock adjustment request');
      setAdjustmentRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const reviewBulkImportRequest = async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      setBulkImportRequestFeedback(null);
      await api.patch(`/inventory/bulk-import-requests/${requestId}/review`, { decision });
      const text = `Bulk inventory request ${decision === 'APPROVE' ? 'approved' : 'rejected'}`;
      message.success(text);
      setBulkImportRequestFeedback({
        type: 'success',
        message: `${text.charAt(0).toUpperCase()}${text.slice(1)} successfully.`
      });
      await Promise.all([loadBulkImportRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review bulk inventory request');
      setBulkImportRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const submitScrapCategory = async (values: { name: string; metricUnit: 'QTY' | 'KG'; defaultRate?: number }) => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }

    try {
      setScrapFeedback(null);
      await api.post('/inventory/scrap/categories', {
        ...values,
        shopId: selectedShopId
      });
      message.success('Scrap category added');
      scrapCategoryForm.resetFields();
      await loadScrapDashboard();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to add scrap category');
      setScrapFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const submitScrapEntry = async (values: {
    scrapCategoryId: string;
    entryType: 'GENERATED' | 'CLOSED' | 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT';
    quantity: number;
    quotedRate?: number;
    approximate?: boolean;
    sourceLabel?: string;
    notes?: string;
    modelSnapshot?: string;
    partId?: string;
  }) => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }

    try {
      setScrapFeedback(null);
      await api.post('/inventory/scrap/entries', {
        ...values,
        shopId: selectedShopId
      });
      message.success('Scrap entry saved');
      scrapEntryForm.resetFields();
      scrapEntryForm.setFieldsValue({ approximate: false, entryType: 'GENERATED' });
      await loadScrapDashboard();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to save scrap entry');
      setScrapFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const formatPartSelectLabel = (part: Part) => {
    const stockQty = stockByPartId.get(part.id)?.quantity ?? Number(part.stockQuantity ?? 0);
    return `${part.code} - ${part.name} | Stock ${stockQty} | Retail ${Number(part.salePrice ?? 0).toFixed(2)}${
      supportsWholesalePricing ? ` | Wholesale ${Number(part.wholesalePrice ?? part.salePrice ?? 0).toFixed(2)}` : ''
    }${part.shelf?.trim() ? ` | Shelf ${formatShelf(part.shelf)}` : ''} | ${formatApplicableModels(part.applicableModels)}`;
  };

  const buildPartSearchText = (part: Part) => {
    const stockQty = stockByPartId.get(part.id)?.quantity ?? Number(part.stockQuantity ?? 0);
    return [
      part.code,
      part.name,
      `stock ${stockQty}`,
      `retail ${formatMoney(Number(part.salePrice ?? 0))}`,
      supportsWholesalePricing ? `wholesale ${formatMoney(Number(part.wholesalePrice ?? part.salePrice ?? 0))}` : '',
      formatShelf(part.shelf),
      formatApplicableModels(part.applicableModels),
      part.description ?? ''
    ]
      .join(' ')
      .toLowerCase();
  };

  const partSelectOptions = useMemo(
    () =>
      parts.map((part) => ({
        label: formatPartSelectLabel(part),
        value: part.id,
        searchText: buildPartSearchText(part),
        part
      })),
    [parts, stockByPartId, supportsWholesalePricing]
  );

  const renderPartSelectOption = useCallback(
    (option: { data?: { part?: Part; label?: string } }) => {
      const part = option.data?.part;
      if (!part) {
        return option.data?.label ?? null;
      }

      const stockQty = stockByPartId.get(part.id)?.quantity ?? Number(part.stockQuantity ?? 0);

      return (
        <div className="inventory-part-option">
          <div className="inventory-part-option__header">
            <Typography.Text strong className="inventory-part-option__code">
              {part.code}
            </Typography.Text>
            <Typography.Text className="inventory-part-option__name">{part.name}</Typography.Text>
          </div>
          <div className="inventory-part-option__meta">
            <span className="inventory-part-option__pill inventory-part-option__pill--stock">Stock {stockQty}</span>
            <span className="inventory-part-option__pill inventory-part-option__pill--price">
              Retail {formatMoney(Number(part.salePrice ?? 0))}
            </span>
            {supportsWholesalePricing ? (
              <span className="inventory-part-option__pill inventory-part-option__pill--price">
                Wholesale {formatMoney(Number(part.wholesalePrice ?? part.salePrice ?? 0))}
              </span>
            ) : null}
            {part.shelf?.trim() ? (
              <span className="inventory-part-option__pill inventory-part-option__pill--shelf">
                Shelf {formatShelf(part.shelf)}
              </span>
            ) : null}
            <span className="inventory-part-option__pill">{formatApplicableModels(part.applicableModels)}</span>
          </div>
        </div>
      );
    },
    [stockByPartId, supportsWholesalePricing]
  );

  const filteredStocks = useMemo(() => {
    const query = deferredInventorySearch.trim().toLowerCase();
    if (!query) {
      return stocks;
    }

    return stocks.filter((stock) => {
      const haystack = [
        stock.part.code,
        stock.part.name,
        stock.part.description ?? '',
        formatShelf(stock.shelf),
        formatApplicableModels(stock.part.applicableModels),
        stock.part.warrantyApplicable ? 'warranty' : '',
        stock.quantity.toString()
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [deferredInventorySearch, stocks]);

  const selectedPartRecord = useMemo(
    () => (selectedHistory ? parts.find((part) => part.id === selectedHistory.part.id) ?? null : null),
    [parts, selectedHistory]
  );
  const selectedAdjustmentPart = useMemo(
    () => parts.find((part) => part.id === adjustPartId) ?? null,
    [adjustPartId, parts]
  );
  const selectedUpdatePart = useMemo(
    () => parts.find((part) => part.id === updatePartId) ?? null,
    [parts, updatePartId]
  );
  const selectedScrapPart = useMemo(
    () => parts.find((part) => part.id === scrapPartId) ?? null,
    [parts, scrapPartId]
  );
  const selectedScrapCategory = useMemo(
    () => scrapCategories.find((category) => category.id === selectedScrapCategoryId) ?? null,
    [scrapCategories, selectedScrapCategoryId]
  );
  const inventorySummary = useMemo(
    () => ({
      shownRows: filteredStocks.length,
      lowStockRows: filteredStocks.filter((stock) => stock.quantity <= stock.part.reorderLevel).length,
      archivedRows: filteredStocks.filter((stock) => stock.part.isArchived).length,
      totalQty: filteredStocks.reduce((sum, stock) => sum + Number(stock.quantity ?? 0), 0)
    }),
    [filteredStocks]
  );

  const openPartHistory = async (stock: Stock) => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }

    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const response = await api.get<PartHistoryResponse>(`/inventory/parts/${stock.partId}/history`, {
        params: { shopId: selectedShopId }
      });
      setSelectedHistory(response.data);
      setPageFeedback(null);
    } catch (error) {
      setSelectedHistory(null);
      const detail = getApiErrorMessage(error, 'Failed to load product history');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setHistoryLoading(false);
    }
  };

  const renderHistoryColumn = (
    title: string,
    direction: 'IN' | 'OUT',
    entries: PartHistoryEntry[],
    emptyDescription: string
  ) => (
    <Card
      title={
        <Space size={10}>
          <Tag color={direction === 'IN' ? 'green' : 'volcano'}>{direction}</Tag>
          <span>{title}</span>
          <Typography.Text type="secondary">({entries.length})</Typography.Text>
        </Space>
      }
      className={`inventory-history-column inventory-history-column--${direction.toLowerCase()}`}
    >
      {entries.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription} />
      ) : (
        <div className="inventory-history-entry-list">
          {entries.map((entry) => (
            <div key={entry.id} className={`inventory-history-entry inventory-history-entry--${direction.toLowerCase()}`}>
              <div className="inventory-history-entry-head">
                <div>
                  <Typography.Title level={5}>{entry.sourceLabel}</Typography.Title>
                  <Typography.Text type="secondary">{formatDateTime(entry.createdAt)}</Typography.Text>
                </div>
                <div className="inventory-history-entry-qty">
                  <span>{entry.quantity}</span>
                  <small>Qty</small>
                </div>
              </div>

              <div className="inventory-history-entry-grid">
                <div>
                  <label>Document</label>
                  <div>{entry.documentNo || 'N/A'}</div>
                </div>
                <div>
                  <label>{direction === 'IN' ? 'Came From' : 'Went To'}</label>
                  <div>{entry.counterparty || 'N/A'}</div>
                </div>
                <div>
                  <label>Txn ID</label>
                  <div>{entry.transactionId}</div>
                </div>
                <div>
                  <label>Created By</label>
                  <div>{entry.createdByName || 'System'}</div>
                </div>
                <div>
                  <label>{entry.priceLabel || 'Price at Txn'}</label>
                  <div>{formatMoney(entry.unitPrice)}</div>
                </div>
                <div>
                  <label>Line Amount</label>
                  <div>{formatMoney(entry.lineAmount)}</div>
                </div>
              </div>

              {entry.detail ? (
                <div className="inventory-history-entry-block">
                  <label>Details</label>
                  <div>{entry.detail}</div>
                </div>
              ) : null}

              {entry.financialRefs.length > 0 ? (
                <div className="inventory-history-entry-block">
                  <label>Finance / Accounts</label>
                  <div className="inventory-history-financial-list">
                    {entry.financialRefs.map((financial) => (
                      <div key={`${entry.id}-${financial.transactionNo}-${financial.accountHeadCode}`} className="inventory-history-financial-item">
                        <span>{financial.transactionNo}</span>
                        <span>{financial.accountHeadCode} - {financial.accountHeadName}</span>
                        <span>{financial.direction}</span>
                        <strong>{financial.amount.toFixed(2)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {entry.notes ? (
                <div className="inventory-history-entry-block">
                  <label>Notes</label>
                  <div>{entry.notes}</div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </Card>
  );

  const load = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const [catRes, partRes, stockRes] = await Promise.all([
        api.get<Category[]>('/inventory/categories', { params: { shopId: selectedShopId } }),
        api.get<Part[]>('/inventory/parts', {
          params: {
            shopId: selectedShopId,
            query: deferredInventorySearch.trim() || undefined,
            includeArchived: showArchived || undefined
          }
        }),
        api.get<Stock[]>('/inventory/stocks', {
          params: { shopId: selectedShopId, includeArchived: showArchived || undefined }
        })
      ]);
      setCategories(catRes.data);
      setParts(partRes.data);
      setStocks(stockRes.data);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load inventory');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  }, [deferredInventorySearch, selectedShopId, showArchived]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    updatePartForm.resetFields();
    scrapCategoryForm.resetFields();
    scrapEntryForm.resetFields();
    setBulkFile(null);
    setAhlWorkbookFile(null);
    setPageFeedback(null);
    setCategoryFeedback(null);
    setAdjustmentFeedback(null);
    setAdjustmentRequestFeedback(null);
    setBulkFeedback(null);
    setBulkImportRequestFeedback(null);
    setUpdatePartFeedback(null);
    setCreatePartFeedback(null);
    setDeleteRequestFeedback(null);
    setScrapFeedback(null);
  }, [scrapCategoryForm, scrapEntryForm, selectedShopId, updatePartForm]);

  useEffect(() => {
    void loadDeleteRequests();
  }, [loadDeleteRequests]);

  useEffect(() => {
    void loadAdjustmentRequests();
  }, [loadAdjustmentRequests]);

  useEffect(() => {
    void loadBulkImportRequests();
  }, [loadBulkImportRequests]);

  useEffect(() => {
    void loadAhlImportHistory();
  }, [loadAhlImportHistory]);

  useEffect(() => {
    if (scrapDeskOpen) {
      void loadScrapDashboard();
    }
  }, [loadScrapDashboard, scrapDeskOpen]);

  const triggerCsvDownload = async (path: '/inventory/parts/template' | '/inventory/parts/export') => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }

    setBulkDownloading(true);
    try {
      setBulkFeedback(null);
      const response = await api.get(path, {
        params: { shopId: selectedShopId },
        responseType: 'blob'
      });
      const contentDisposition = response.headers['content-disposition'] as string | undefined;
      const filenameMatch = contentDisposition?.match(/filename="([^"]+)"/i);
      const fallbackName = path.includes('template')
        ? `parts-bulk-template-${selectedShopId}.csv`
        : `parts-export-${selectedShopId}.csv`;
      const filename = filenameMatch?.[1] || fallbackName;

      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8' });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
      setBulkFeedback({ type: 'success', message: `${filename} downloaded successfully.` });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to download CSV');
      setBulkFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setBulkDownloading(false);
    }
  };

  const runBulkImport = async () => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }
    if (!bulkFile) {
      message.error('Select a CSV file');
      return;
    }

    setBulkImporting(true);
    try {
      setBulkFeedback(null);
      const csvContent = await bulkFile.text();
      const response = await api.post<InventoryBulkImportRequest>('/inventory/parts/import', {
        shopId: selectedShopId,
        csvContent
      });

      message.success(`Bulk inventory request ${response.data.requestNo} sent for admin approval`);
      setBulkFeedback({
        type: 'success',
        message: `Bulk inventory request ${response.data.requestNo} sent for admin approval. Parts ${response.data.requestedPartUpdates}, stock ${response.data.requestedStockUpdates}, unchanged ${response.data.unchangedRows}.`
      });
      setBulkFile(null);
      await Promise.all([loadBulkImportRequests(), load()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create bulk inventory request');
      setBulkFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setBulkImporting(false);
    }
  };

  const runAhlWorkbookImport = async () => {
    if (!selectedShopId) {
      message.error('Select a shop first');
      return;
    }
    if (!isMainStoreMaster) {
      const detail = 'AHL workbook import is allowed only in MAIN Store.';
      setBulkFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }
    if (!ahlWorkbookFile) {
      message.error('Select an AHL Excel file');
      return;
    }

    setAhlImporting(true);
    try {
      setBulkFeedback(null);
      const { read, utils } = await import('xlsx');
      const workbookBuffer = await ahlWorkbookFile.arrayBuffer();
      const workbook = read(workbookBuffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rows = utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
      const payloadRows = rows
        .map((row, index) => ({
          rowNo: index + 2,
          partCode: String(row['Part Code'] ?? '').trim(),
          partName: String(row['Part Name'] ?? '').trim(),
          model: String(row['Model'] ?? '').trim(),
          qtySlab: String(row['Qty Slab'] ?? '').trim(),
          dealerPrice: Number(row['Dealer Price'] ?? 0),
          mrp: Number(row['MRP'] ?? 0)
        }))
        .filter((row) => row.partCode && row.partName);

      if (payloadRows.length === 0) {
        throw new Error('The selected workbook has no usable part rows.');
      }

      const response = await api.post<AhlImportWorkbookResponse>('/inventory/parts/import-ahl-price-list', {
        shopId: selectedShopId,
        rows: payloadRows
      });

      const duplicateSuffix =
        response.data.duplicateNotes.length > 0 ? ` ${response.data.duplicateNotes.length} duplicate row(s) were merged safely.` : '';
      const successMessage = `AHL import complete: ${response.data.createdCount} created, ${response.data.updatedCount} updated.${duplicateSuffix}`;
      setBulkFeedback({
        type: 'success',
        message: successMessage
      });
      message.success(successMessage);
      setAhlWorkbookFile(null);
      await Promise.all([load(), loadAhlImportHistory()]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : getApiErrorMessage(error, 'AHL workbook import failed');
      setBulkFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setAhlImporting(false);
    }
  };

  const bulkUploadFileList: UploadFile[] = bulkFile
    ? [
        {
          uid: 'bulk-csv-file',
          name: bulkFile.name,
          status: 'done'
        }
      ]
    : [];

  const ahlWorkbookUploadFileList: UploadFile[] = ahlWorkbookFile
    ? [
        {
          uid: 'ahl-workbook-file',
          name: ahlWorkbookFile.name,
          status: 'done'
        }
      ]
    : [];

  const runCatalogSync = async () => {
    if (!syncSourceShopId) { message.error('Select a source shop.'); return; }
    if (syncTargetShopIds.length === 0) { message.error('Select at least one target shop.'); return; }
    setSyncLoading(true);
    setSyncResult(null);
    try {
      const result = await api.post<typeof syncResult>('/inventory/parts/sync-catalog', {
        sourceShopId: syncSourceShopId,
        targetShopIds: syncTargetShopIds
      });
      setSyncResult(result.data);
      message.success(`Sync complete — ${result.data?.partsCreated ?? 0} created, ${result.data?.partsUpdated ?? 0} updated.`);
    } catch (err) {
      message.error(getApiErrorMessage(err));
    } finally {
      setSyncLoading(false);
    }
  };

  return (
    <div className="inventory-page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            Parts & Inventory
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            Keep stock movement and stock visibility in the main lane. Open product setup and bulk tools only when you need them.
          </Typography.Paragraph>
        </div>
        <Space wrap>
          {canManagePartCategories ? (
            <Button type="primary" onClick={() => setCategorySetupOpen(true)}>
              Part Category Setup
            </Button>
          ) : null}
          <Button onClick={() => setPartSetupOpen(true)}>Open Part Setup</Button>
          <Button onClick={() => setBulkToolsOpen(true)}>Open Bulk Tools</Button>
          {canManageInventory ? <Button onClick={() => setScrapDeskOpen(true)}>Open Scrap Desk</Button> : null}
        </Space>
      </div>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Modal
        open={categorySetupOpen}
        title="Part Category"
        footer={null}
        onCancel={() => setCategorySetupOpen(false)}
      >
        {canManagePartCategories ? (
          <Form
            form={categoryForm}
            layout="vertical"
            onFinish={async (values) => {
              try {
                setCategoryFeedback(null);
                await api.post('/inventory/categories', { ...values, shopId: selectedShopId });
                message.success('Category created');
                setCategoryFeedback({ type: 'success', message: 'Category created successfully.' });
                categoryForm.resetFields();
                setCategorySetupOpen(false);
                load();
              } catch (error) {
                const detail = getApiErrorMessage(error, 'Failed to create category');
                setCategoryFeedback({ type: 'error', message: detail });
                message.error(detail);
              }
            }}
          >
            {categoryFeedback ? <Alert style={{ marginBottom: 12 }} type={categoryFeedback.type} showIcon message={categoryFeedback.message} /> : null}
            <Form.Item name="name" label="Category Name" rules={[{ required: true }]}>
              <Input />
            </Form.Item>
            <Form.Item name="description" label="Description">
              <Input />
            </Form.Item>
            <Button htmlType="submit" type="primary" block>
              Add Category
            </Button>
          </Form>
        ) : (
          <Alert
            type="warning"
            showIcon
            message="System Admin approval required"
            description="Ask System Admin to approve and record new part categories."
          />
        )}
      </Modal>
      <Modal
        open={partSetupOpen}
        title="Part Setup"
        footer={null}
        width={1180}
        onCancel={() => setPartSetupOpen(false)}
        destroyOnClose={false}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {canManageInventory ? (
            <Card title="Update Existing Part" className="inventory-panel-card inventory-panel-card--accent">
              <Form
                form={updatePartForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setUpdatePartFeedback(null);
                    const { partId, ...payload } = values;
                    await api.put(`/inventory/parts/${partId}`, {
                      ...payload,
                      ...(isMainStoreMaster ? { masterSyncFields: [masterSyncField] } : {}),
                      warrantyApplicable: true,
                      warrantyMonths: Math.max(Number(payload.warrantyMonths ?? 3), 3)
                    });
                    updatePartForm.resetFields();
                    message.success('Part Updated');
                    setUpdatePartFeedback({ type: 'success', message: 'Part Updated' });
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to update part');
                    setUpdatePartFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                {updatePartFeedback ? <Alert style={{ marginBottom: 12 }} type={updatePartFeedback.type} showIcon message={updatePartFeedback.message} /> : null}
                <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    placeholder="Search by code, name, shelf, or model"
                    optionRender={renderPartSelectOption}
                    filterOption={(input, option) =>
                      matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                    }
                    options={partSelectOptions}
                    popupClassName="inventory-part-select-dropdown"
                    popupMatchSelectWidth={640}
                    onChange={(partId) => {
                      const selected = parts.find((part) => part.id === partId);
                      if (!selected) {
                        return;
                      }
                      updatePartForm.setFieldsValue({
                        code: selected.code,
                        name: selected.name,
                        purchasePrice: Number(selected.purchasePrice),
                        salePrice: Number(selected.salePrice),
                        wholesalePrice: Number(selected.wholesalePrice ?? selected.salePrice),
                        reorderLevel: selected.reorderLevel,
                        shelf: selected.shelf ?? '',
                        applicableModels: selected.applicableModels ?? [],
                        warrantyApplicable: true,
                        warrantyMonths: Math.max(Number(selected.warrantyMonths ?? 0), 3),
                        isOnline: selected.isOnline ?? false,
                        description: selected.description ?? ''
                      });
                    }}
                  />
                </Form.Item>
                {selectedUpdatePart ? (
                  <div className="inventory-part-selected-card">
                    <div className="inventory-part-selected-card__title">
                      <Typography.Text strong>{selectedUpdatePart.code}</Typography.Text>
                      <Typography.Text>{selectedUpdatePart.name}</Typography.Text>
                    </div>
                    <Space wrap size={8}>
                      <Tag color="green">Stock {stockByPartId.get(selectedUpdatePart.id)?.quantity ?? Number(selectedUpdatePart.stockQuantity ?? 0)}</Tag>
                      <Tag color="blue">Retail {formatMoney(Number(selectedUpdatePart.salePrice ?? 0))}</Tag>
                      {supportsWholesalePricing ? (
                        <Tag color="purple">Wholesale {formatMoney(Number(selectedUpdatePart.wholesalePrice ?? selectedUpdatePart.salePrice ?? 0))}</Tag>
                      ) : null}
                      {selectedUpdatePart.shelf?.trim() ? <Tag color="geekblue">Shelf {formatShelf(selectedUpdatePart.shelf)}</Tag> : null}
                    </Space>
                  </div>
                ) : null}
                <Row gutter={12}>
                  <Col span={6}>
                    <Form.Item name="code" label="Part Code">
                      <Input disabled />
                    </Form.Item>
                  </Col>
                  <Col span={6}>
                    <Form.Item name="name" label="Part Name" rules={[{ required: true }]}>
                      <Input />
                    </Form.Item>
                  </Col>
                  <Col span={6}>
                    <Form.Item name="reorderLevel" label="Reorder Level">
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col span={6}>
                    <Form.Item name="shelf" label="Shelf">
                      <Input placeholder="Use | for multiple shelves, e.g. A-01 | B-03" />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col span={supportsWholesalePricing ? 5 : 6}>
                    <Form.Item name="purchasePrice" label="Purchase Price" rules={[{ required: true }]}>
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col span={supportsWholesalePricing ? 5 : 6}>
                    <Form.Item name="salePrice" label="Sale Price" rules={[{ required: true }]}>
                      <InputNumber
                        min={0}
                        style={{ width: '100%' }}
                        onChange={(value) => {
                          if (!supportsWholesalePricing) {
                            return;
                          }
                          const currentWholesale = Number(updatePartForm.getFieldValue('wholesalePrice') ?? 0);
                          if (currentWholesale <= 0) {
                            updatePartForm.setFieldsValue({ wholesalePrice: Number(value ?? 0) });
                          }
                        }}
                      />
                    </Form.Item>
                  </Col>
                  {supportsWholesalePricing ? (
                    <Col span={5}>
                      <Form.Item name="wholesalePrice" label="Wholesale Price" rules={[{ required: true }]}>
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                  ) : null}
                  <Col span={supportsWholesalePricing ? 4 : 6}>
                    <Form.Item name="warrantyApplicable" label="Warranty">
                      <Select disabled options={[{ label: 'Yes (All Parts)', value: true }]} />
                    </Form.Item>
                  </Col>
                  <Col span={supportsWholesalePricing ? 5 : 6}>
                    <Form.Item name="warrantyMonths" label="Warranty Months">
                      <InputNumber min={3} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col span={8}>
                    <Form.Item name="isOnline" label="Online Catalog">
                      <Select options={[{ label: 'No', value: false }, { label: 'Yes', value: true }]} />
                    </Form.Item>
                  </Col>
                  <Col span={16}>
                    <Form.Item
                      name="applicableModels"
                      label="Applicable Models"
                      tooltip="Leave empty to allow this part for all models."
                    >
                      <Select
                        mode="multiple"
                        allowClear
                        maxTagCount="responsive"
                        optionFilterProp="label"
                        options={VEHICLE_MODEL_OPTIONS}
                        placeholder="All Models"
                      />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={12}>
                  <Col span={16}>
                    <Form.Item name="description" label="Description">
                      <Input />
                    </Form.Item>
                  </Col>
                </Row>
                <Button type="primary" htmlType="submit">
                  Update Part
                </Button>
              </Form>
            </Card>
          ) : null}

          <Card title="Part Master" className="inventory-panel-card">
            <Form
              form={partForm}
              layout="vertical"
              onFinish={async (values) => {
                try {
                  setCreatePartFeedback(null);
                  await api.post('/inventory/parts', {
                    ...values,
                    ...(isMainStoreMaster ? { masterSyncFields: [masterSyncField] } : {}),
                    applicableModels: values.applicableModels ?? [],
                    warrantyApplicable: true,
                    warrantyMonths: Math.max(Number(values.warrantyMonths ?? 3), 3),
                    shopId: selectedShopId
                  });
                  message.success('Part created');
                  setCreatePartFeedback({ type: 'success', message: 'Part created successfully.' });
                  partForm.resetFields();
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to create part');
                  setCreatePartFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              {createPartFeedback ? <Alert style={{ marginBottom: 12 }} type={createPartFeedback.type} showIcon message={createPartFeedback.message} /> : null}
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="categoryId" label="Category" rules={[{ required: true }]}>
                    <Select options={categories.map((cat) => ({ label: cat.name, value: cat.id }))} />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="code" label="Part Code" rules={[{ required: true }]}>
                    <Input />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="name" label="Part Name" rules={[{ required: true }]}>
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={supportsWholesalePricing ? 5 : 6}>
                  <Form.Item name="purchasePrice" label="Purchase Price" rules={[{ required: true }]}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={supportsWholesalePricing ? 5 : 6}>
                  <Form.Item name="salePrice" label="Sale Price" rules={[{ required: true }]}>
                    <InputNumber
                      min={0}
                      style={{ width: '100%' }}
                      onChange={(value) => {
                        if (!supportsWholesalePricing) {
                          return;
                        }
                        const currentWholesale = Number(partForm.getFieldValue('wholesalePrice') ?? 0);
                        if (currentWholesale <= 0) {
                          partForm.setFieldsValue({ wholesalePrice: Number(value ?? 0) });
                        }
                      }}
                    />
                  </Form.Item>
                </Col>
                {supportsWholesalePricing ? (
                  <Col span={5}>
                    <Form.Item name="wholesalePrice" label="Wholesale Price" rules={[{ required: true }]}>
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                ) : null}
                <Col span={supportsWholesalePricing ? 4 : 6}>
                  <Form.Item name="reorderLevel" label="Reorder Level" initialValue={0}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={supportsWholesalePricing ? 5 : 6}>
                  <Form.Item name="shelf" label="Shelf">
                    <Input placeholder="Use | for multiple shelves, e.g. A-01 | B-03" />
                  </Form.Item>
                </Col>
                {isSystemAdmin ? (
                  <Col span={supportsWholesalePricing ? 5 : 6}>
                    <Form.Item name="openingStock" label="Opening Stock" initialValue={0}>
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                ) : null}
              </Row>
              {isSystemAdmin && Number(createOpeningStock ?? 0) > 0 ? (
                <Row gutter={12}>
                  <Col span={24}>
                    <Form.Item
                      name="openingStockNote"
                      label="Opening Stock Note"
                      rules={[{ required: true, min: 5, message: 'Add a short reason for this opening stock.' }]}
                    >
                      <Input.TextArea
                        rows={2}
                        maxLength={250}
                        placeholder="Why is this opening stock being loaded?"
                      />
                    </Form.Item>
                  </Col>
                </Row>
              ) : null}
              <Row gutter={12}>
                <Col span={6}>
                  <Form.Item name="warrantyApplicable" label="Warranty" initialValue={true}>
                    <Select disabled options={[{ label: 'Yes (All Parts)', value: true }]} />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item name="warrantyMonths" label="Warranty Months" initialValue={3}>
                    <InputNumber min={3} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item name="isOnline" label="Online Catalog" initialValue={false}>
                    <Select options={[{ label: 'No', value: false }, { label: 'Yes', value: true }]} />
                  </Form.Item>
                </Col>
                <Col span={6}>
                  <Form.Item
                    name="applicableModels"
                    label="Applicable Models"
                    tooltip="Leave empty to allow this part for all models."
                  >
                    <Select
                      mode="multiple"
                      allowClear
                      maxTagCount="responsive"
                      optionFilterProp="label"
                      options={VEHICLE_MODEL_OPTIONS}
                      placeholder="All Models"
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={24}>
                  <Form.Item name="description" label="Description">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
              <Button type="primary" htmlType="submit">
                Save Part
              </Button>
            </Form>
          </Card>
        </Space>
      </Modal>
      <Modal
        open={bulkToolsOpen}
        title="Bulk Inventory Tools"
        footer={null}
        width={980}
        onCancel={() => setBulkToolsOpen(false)}
        destroyOnClose={false}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {canManageInventory ? (
            <Card title="Bulk Update Request" className="inventory-panel-card inventory-panel-card--accent">
              <Space direction="vertical" style={{ width: '100%' }} size={10}>
                {bulkFeedback ? <Alert type={bulkFeedback.type} showIcon message={bulkFeedback.message} /> : null}
                <Alert
                  type="info"
                  showIcon
                  message="Bulk stock and price changes apply only after System Admin approval."
                />
                <Typography.Text type="secondary">
                  Download the CSV format, edit part names, prices, or stock in that same format, and submit it as an approval request.
                </Typography.Text>
                <Space wrap>
                  <Button onClick={() => triggerCsvDownload('/inventory/parts/template')} loading={bulkDownloading}>
                    Download Template
                  </Button>
                  <Button onClick={() => triggerCsvDownload('/inventory/parts/export')} loading={bulkDownloading}>
                    Download Current Data
                  </Button>
                </Space>
                <Divider style={{ marginBlock: 8 }} />
                <Upload
                  accept=".csv,text/csv"
                  maxCount={1}
                  fileList={bulkUploadFileList}
                  beforeUpload={(file) => {
                    setBulkFile(file);
                    return false;
                  }}
                  onRemove={() => {
                    setBulkFile(null);
                    return true;
                  }}
                >
                  <Button>Select CSV File</Button>
                </Upload>
                <Button type="primary" onClick={runBulkImport} loading={bulkImporting} disabled={!bulkFile}>
                  Send Bulk Update Request
                </Button>
                <Typography.Text type="secondary">
                  Safety rules: part_code is mandatory, duplicate part_code rows are blocked, unknown part_code is rejected, and approval is what applies the request.
                </Typography.Text>
                {isMainStoreMaster ? (
                  <>
                    <Divider style={{ marginBlock: 8 }} />
                    <Typography.Text strong>AHL Excel Import (.xlsx)</Typography.Text>
                    <Typography.Text type="secondary">
                      Upload the official AHL workbook directly. New parts will be added to <strong>AHL Price List Parts</strong> and existing MAIN parts with matching codes will be refreshed safely.
                    </Typography.Text>
                    <Upload
                      accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                      maxCount={1}
                      fileList={ahlWorkbookUploadFileList}
                      beforeUpload={(file) => {
                        setAhlWorkbookFile(file);
                        return false;
                      }}
                      onRemove={() => {
                        setAhlWorkbookFile(null);
                        return true;
                      }}
                    >
                      <Button>Select AHL Workbook</Button>
                    </Upload>
                    <Button type="primary" onClick={runAhlWorkbookImport} loading={ahlImporting} disabled={!ahlWorkbookFile}>
                      Import AHL Price List
                    </Button>
                    <Typography.Text type="secondary">
                      This import uses a lazy Excel parser, so it does not add load to the normal screen until you actually use the workbook tool.
                    </Typography.Text>
                  </>
                ) : null}
              </Space>
            </Card>
          ) : (
            <Alert
              type="info"
              showIcon
              message="Bulk update tools are available only to users with inventory management rights."
            />
          )}

          {canManageInventory ? (
            <Card title="Bulk Update Requests" className="inventory-panel-card">
              {bulkImportRequestFeedback ? <Alert type={bulkImportRequestFeedback.type} showIcon message={bulkImportRequestFeedback.message} /> : null}
              <Table
                rowKey="id"
                loading={bulkImportRequestsLoading}
                dataSource={bulkImportRequests}
                size="small"
                virtual
                pagination={{ pageSize: 5 }}
                scroll={{ x: 'max-content', y: 300 }}
                locale={{ emptyText: 'No bulk update requests yet.' }}
                columns={[
                  {
                    title: 'Request',
                    width: 140,
                    render: (_, row: InventoryBulkImportRequest) => (
                      <Space direction="vertical" size={1}>
                        <Typography.Text strong>{row.requestNo}</Typography.Text>
                        <Typography.Text type="secondary">{formatDateTime(row.requestedAt)}</Typography.Text>
                      </Space>
                    )
                  },
                  {
                    title: 'Summary',
                    width: 240,
                    render: (_, row: InventoryBulkImportRequest) => (
                      <Space direction="vertical" size={1}>
                        <Typography.Text>Rows {row.processedRows}</Typography.Text>
                        <Typography.Text type="secondary">
                          Parts {row.requestedPartUpdates} | Stock {row.requestedStockUpdates} | Unchanged {row.unchangedRows}
                        </Typography.Text>
                      </Space>
                    )
                  },
                  {
                    title: 'Requested By',
                    width: 150,
                    render: (_, row: InventoryBulkImportRequest) => row.requestedBy?.fullName || row.requestedBy?.username || '-'
                  },
                  {
                    title: 'Status',
                    width: 120,
                    render: (_, row: InventoryBulkImportRequest) => {
                      const color = row.status === 'APPROVED' ? 'green' : row.status === 'REJECTED' ? 'red' : 'gold';
                      return <Tag color={color}>{row.status}</Tag>;
                    }
                  },
                  {
                    title: 'Reviewed',
                    width: 155,
                    render: (_, row: InventoryBulkImportRequest) =>
                      row.reviewedAt ? (
                        <Space direction="vertical" size={1}>
                          <Typography.Text>{row.reviewedBy?.fullName || row.reviewedBy?.username || '-'}</Typography.Text>
                          <Typography.Text type="secondary">{formatDateTime(row.reviewedAt)}</Typography.Text>
                        </Space>
                      ) : (
                        <Typography.Text type="secondary">Pending admin</Typography.Text>
                      )
                  },
                  {
                    title: 'Review',
                    width: 170,
                    render: (_, row: InventoryBulkImportRequest) =>
                      row.status === 'REQUESTED' && isSystemAdmin ? (
                        <Space wrap>
                          <Popconfirm title="Approve this bulk inventory request?" onConfirm={() => void reviewBulkImportRequest(row.id, 'APPROVE')}>
                            <Button type="primary" size="small">
                              Approve
                            </Button>
                          </Popconfirm>
                          <Popconfirm title="Reject this bulk inventory request?" onConfirm={() => void reviewBulkImportRequest(row.id, 'REJECT')}>
                            <Button danger size="small">
                              Reject
                            </Button>
                          </Popconfirm>
                        </Space>
                      ) : (
                        <Typography.Text type="secondary">{row.reviewNotes || 'Dashboard / history'}</Typography.Text>
                      )
                  }
                ]}
              />
            </Card>
          ) : null}

          {isMainStoreMaster && isSystemAdmin ? (
            <Card title="AHL Import History" className="inventory-panel-card">
              <Table
                rowKey="id"
                loading={ahlHistoryLoading}
                dataSource={ahlImportHistory}
                size="small"
                pagination={false}
                locale={{ emptyText: 'No AHL imports recorded yet.' }}
                columns={[
                  {
                    title: 'Imported At',
                    width: 160,
                    render: (_, row: AhlImportHistoryRow) => formatDateTime(row.createdAt)
                  },
                  {
                    title: 'By',
                    width: 140,
                    dataIndex: 'importedBy'
                  },
                  {
                    title: 'Summary',
                    render: (_, row: AhlImportHistoryRow) => (
                      <Space direction="vertical" size={2}>
                        <Typography.Text>
                          Rows {row.details?.importedRows ?? 0} | Unique {row.details?.uniqueCodes ?? 0}
                        </Typography.Text>
                        <Typography.Text type="secondary">
                          Created {row.details?.createdCount ?? 0} | Updated {row.details?.updatedCount ?? 0} | Synced{' '}
                          {row.details?.syncedOtherShops ?? 0}
                        </Typography.Text>
                        {row.details?.duplicateNotes?.length ? (
                          <Space size={8} wrap>
                            <Typography.Text type="secondary">
                              Duplicates merged: {row.details.duplicateNotes.length}
                            </Typography.Text>
                            <Button size="small" onClick={() => setDuplicateNotesModal(row.details?.duplicateNotes ?? [])}>
                              View Duplicate Notes
                            </Button>
                          </Space>
                        ) : null}
                      </Space>
                    )
                  }
                ]}
              />
            </Card>
          ) : null}

          {isSystemAdmin ? (
            <Card
              title="Parts Catalog Sync"
              className="inventory-panel-card"
              extra={
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Copy all parts &amp; categories from one shop into selected shops (quantities untouched)
                </Typography.Text>
              }
            >
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <Alert
                  type="info"
                  showIcon
                  message="One-click catalog mirror"
                  description="Copies every non-archived part (with its category) from the source shop into each target shop. Parts that already exist in the target are updated (name, prices, models). Stock quantities are never changed. Missing categories are created automatically."
                />
                <Row gutter={16}>
                  <Col xs={24} md={8}>
                    <div style={{ marginBottom: 6, fontWeight: 600 }}>Source Shop</div>
                    <Select
                      style={{ width: '100%' }}
                      placeholder="Select source shop"
                      value={syncSourceShopId || undefined}
                      onChange={(val) => {
                        setSyncSourceShopId(val);
                        setSyncTargetShopIds([]);
                        setSyncResult(null);
                      }}
                      options={shops.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
                    />
                  </Col>
                  <Col xs={24} md={16}>
                    <div style={{ marginBottom: 6, fontWeight: 600 }}>Target Shops (multi-select)</div>
                    <Select
                      mode="multiple"
                      style={{ width: '100%' }}
                      placeholder="Select one or more target shops"
                      value={syncTargetShopIds}
                      onChange={(vals) => { setSyncTargetShopIds(vals); setSyncResult(null); }}
                      options={shops
                        .filter((s) => s.id !== syncSourceShopId)
                        .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
                      disabled={!syncSourceShopId}
                    />
                  </Col>
                </Row>

                {syncResult ? (
                  <Alert
                    type="success"
                    showIcon
                    message={`Sync complete — ${syncResult.targetShops.join(', ')}`}
                    description={
                      <Space direction="vertical" size={2}>
                        <span>Source parts: <strong>{syncResult.totalSourceParts}</strong></span>
                        <span>Parts created: <strong>{syncResult.partsCreated}</strong> &nbsp;|&nbsp; Parts updated: <strong>{syncResult.partsUpdated}</strong></span>
                        <span>Stock records initialised: <strong>{syncResult.stocksInitialized}</strong> &nbsp;|&nbsp; Categories created: <strong>{syncResult.categoriesCreated}</strong></span>
                      </Space>
                    }
                  />
                ) : null}

                <Popconfirm
                  title="Sync Parts Catalog"
                  description={
                    <Space direction="vertical" size={2}>
                      <span>This will copy all parts from the source shop into {syncTargetShopIds.length} target shop(s).</span>
                      <span>Existing parts will be updated (name, price, models). Quantities are never modified.</span>
                    </Space>
                  }
                  onConfirm={() => void runCatalogSync()}
                  okText="Yes, Sync Now"
                  cancelText="Cancel"
                  disabled={!syncSourceShopId || syncTargetShopIds.length === 0}
                >
                  <Button
                    type="primary"
                    loading={syncLoading}
                    disabled={!syncSourceShopId || syncTargetShopIds.length === 0}
                  >
                    {syncLoading ? 'Syncing…' : `Sync to ${syncTargetShopIds.length || '?'} Shop(s)`}
                  </Button>
                </Popconfirm>
              </Space>
            </Card>
          ) : null}
        </Space>
      </Modal>
      <Drawer
        open={scrapDeskOpen}
        title="Scrap Desk"
        width={1220}
        onClose={() => setScrapDeskOpen(false)}
        destroyOnClose={false}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {scrapFeedback ? <Alert type={scrapFeedback.type} showIcon message={scrapFeedback.message} /> : null}
          <Alert
            type="info"
            showIcon
            message="Service Genuine Oil auto-tracks approximate old bottles."
            description="Every service-area Genuine Oil sale adds approximate bottle count automatically. Other scrap categories can be recorded and closed here by shop."
          />
          <div className="inventory-stock-summary">
            <div className="inventory-stock-summary__item">
              <span>Scrap Categories</span>
              <strong>{scrapSummary.length}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Open Quantity</span>
              <strong>{scrapSummary.reduce((sum, row) => sum + Number(row.currentQuantity ?? 0), 0).toFixed(2)}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Approx Quantity</span>
              <strong>{scrapSummary.reduce((sum, row) => sum + Number(row.approximateQuantity ?? 0), 0).toFixed(2)}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Closed Value</span>
              <strong>{formatMoney(scrapSummary.reduce((sum, row) => sum + Number(row.totalClosedAmount ?? 0), 0))}</strong>
            </div>
          </div>
          <Row gutter={16}>
            <Col span={10}>
              <Card title="Scrap Category Setup" className="inventory-panel-card inventory-panel-card--accent">
                <Form
                  form={scrapCategoryForm}
                  layout="vertical"
                  initialValues={{ metricUnit: 'QTY', defaultRate: 0 }}
                  onFinish={(values) => void submitScrapCategory(values)}
                >
                  <Form.Item name="name" label="Category Name" rules={[{ required: true }]}>
                    <Input placeholder="Old Bottles / Battery / Iron / Break Shoe" />
                  </Form.Item>
                  <Row gutter={12}>
                    <Col span={12}>
                      <Form.Item name="metricUnit" label="Count By" rules={[{ required: true }]}>
                        <Select
                          options={[
                            { label: 'Qty', value: 'QTY' },
                            { label: 'KG', value: 'KG' }
                          ]}
                        />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="defaultRate" label="Default Rate">
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Button type="primary" htmlType="submit" block>
                    Add Scrap Category
                  </Button>
                </Form>
              </Card>
            </Col>
            <Col span={14}>
              <Card title="Scrap Entry" className="inventory-panel-card">
                <Form
                  form={scrapEntryForm}
                  layout="vertical"
                  initialValues={{ entryType: 'GENERATED', approximate: false }}
                  onFinish={(values) => void submitScrapEntry(values)}
                >
                  <Row gutter={12}>
                    <Col span={8}>
                      <Form.Item name="scrapCategoryId" label="Category" rules={[{ required: true }]}>
                        <Select
                          options={scrapCategories.map((category) => ({
                            label: `${category.name}${category.autoTrackSource ? ' (Auto Track)' : ''}`,
                            value: category.id
                          }))}
                          onChange={(value) => {
                            const category = scrapCategories.find((item) => item.id === value);
                            if (category) {
                              scrapEntryForm.setFieldsValue({ quotedRate: category.defaultRate });
                            }
                          }}
                        />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item name="entryType" label="Entry Type" rules={[{ required: true }]}>
                        <Select
                          options={[
                            { label: 'Generated', value: 'GENERATED' },
                            { label: 'Closed', value: 'CLOSED' },
                            { label: 'Adjustment In', value: 'ADJUSTMENT_IN' },
                            { label: 'Adjustment Out', value: 'ADJUSTMENT_OUT' }
                          ]}
                        />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item name="quantity" label={`Quantity${selectedScrapCategory ? ` (${selectedScrapCategory.metricUnit})` : ''}`} rules={[{ required: true }]}>
                        <InputNumber min={0.01} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Row gutter={12}>
                    <Col span={8}>
                      <Form.Item name="quotedRate" label="Quoted Rate">
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item name="modelSnapshot" label="Model / Variant">
                        <Input placeholder="CD70 / CG125 / Battery Type..." />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item name="sourceLabel" label="Source">
                        <Input placeholder="Service Oil / Workshop Scrap / Counter Return" />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Form.Item name="partId" label="Part Reference">
                    <Select
                      allowClear
                      showSearch
                      placeholder="Optional part link"
                      optionRender={renderPartSelectOption}
                      filterOption={(input, option) =>
                        matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                      }
                      options={partSelectOptions}
                      popupClassName="inventory-part-select-dropdown"
                      popupMatchSelectWidth={640}
                    />
                  </Form.Item>
                  {selectedScrapPart ? (
                    <div className="inventory-part-selected-card">
                      <div className="inventory-part-selected-card__title">
                        <Typography.Text strong>{selectedScrapPart.code}</Typography.Text>
                        <Typography.Text>{selectedScrapPart.name}</Typography.Text>
                      </div>
                      <Space wrap size={8}>
                        <Tag color="green">Stock {stockByPartId.get(selectedScrapPart.id)?.quantity ?? Number(selectedScrapPart.stockQuantity ?? 0)}</Tag>
                        {selectedScrapPart.shelf?.trim() ? <Tag color="geekblue">Shelf {formatShelf(selectedScrapPart.shelf)}</Tag> : null}
                      </Space>
                    </div>
                  ) : null}
                  <Form.Item name="approximate" valuePropName="checked">
                    <Checkbox>Approximate count</Checkbox>
                  </Form.Item>
                  <Form.Item name="notes" label="Notes">
                    <Input.TextArea rows={2} />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" block>
                    Save Scrap Entry
                  </Button>
                </Form>
              </Card>
            </Col>
          </Row>
          <Card title="Scrap Summary" className="inventory-panel-card">
            <Table
              rowKey="scrapCategoryId"
              loading={scrapLoading}
              dataSource={scrapSummary}
              size="small"
              virtual
              pagination={{ pageSize: 6 }}
              scroll={{ x: 'max-content', y: 360 }}
              columns={[
                {
                  title: 'Category',
                  width: 190,
                  render: (_, row: ScrapSummaryRow) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text strong>{row.name}</Typography.Text>
                      <Typography.Text type="secondary">{row.metricUnit}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Current',
                  width: 100,
                  render: (_, row: ScrapSummaryRow) => row.currentQuantity.toFixed(2)
                },
                {
                  title: 'Generated',
                  width: 110,
                  render: (_, row: ScrapSummaryRow) => row.generatedQuantity.toFixed(2)
                },
                {
                  title: 'Closed',
                  width: 100,
                  render: (_, row: ScrapSummaryRow) => row.closedQuantity.toFixed(2)
                },
                {
                  title: 'Approx',
                  width: 100,
                  render: (_, row: ScrapSummaryRow) => row.approximateQuantity.toFixed(2)
                },
                {
                  title: 'Closed Value',
                  width: 120,
                  render: (_, row: ScrapSummaryRow) => formatMoney(row.totalClosedAmount)
                },
                {
                  title: 'Last Entry',
                  width: 150,
                  render: (_, row: ScrapSummaryRow) => formatDateTime(row.lastEntryAt)
                }
              ]}
            />
          </Card>
          <Card title="Model Breakdown (Approx / Generated)" className="inventory-panel-card">
            <Table
              rowKey={(row) => `${row.scrapCategoryId}-${row.model}`}
              loading={scrapLoading}
              dataSource={scrapModelBreakdown}
              size="small"
              virtual
              pagination={{ pageSize: 6 }}
              scroll={{ x: 'max-content', y: 360 }}
              locale={{ emptyText: 'No model-linked scrap has been generated yet.' }}
              columns={[
                { title: 'Category', dataIndex: 'scrapCategoryName', width: 180 },
                { title: 'Model', dataIndex: 'model', width: 220 },
                { title: 'Generated Qty', dataIndex: 'quantity', width: 120 }
              ]}
            />
          </Card>
          <Card title="Scrap Ledger" className="inventory-panel-card">
            <Table
              rowKey="id"
              loading={scrapLoading}
              dataSource={scrapLedger}
              size="small"
              virtual
              pagination={{ pageSize: 8 }}
              scroll={{ x: 'max-content', y: 480 }}
              columns={[
                {
                  title: 'When',
                  width: 150,
                  render: (_, row: ScrapLedgerRow) => formatDateTime(row.createdAt)
                },
                {
                  title: 'Category',
                  width: 160,
                  render: (_, row: ScrapLedgerRow) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text strong>{row.categoryName}</Typography.Text>
                      <Typography.Text type="secondary">{row.metricUnit}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Type',
                  width: 120,
                  render: (_, row: ScrapLedgerRow) => <Tag>{row.entryType}</Tag>
                },
                {
                  title: 'Qty',
                  width: 90,
                  render: (_, row: ScrapLedgerRow) => row.quantity.toFixed(2)
                },
                {
                  title: 'Rate / Amount',
                  width: 150,
                  render: (_, row: ScrapLedgerRow) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text>{row.quotedRate == null ? '-' : formatMoney(row.quotedRate)}</Typography.Text>
                      <Typography.Text type="secondary">
                        {row.totalAmount == null ? '-' : formatMoney(row.totalAmount)}
                      </Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Reference',
                  width: 220,
                  render: (_, row: ScrapLedgerRow) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text>{row.sourceLabel || '-'}</Typography.Text>
                      <Typography.Text type="secondary">
                        {[row.partCodeSnapshot, row.saleRef, row.jobRef, row.regNumber].filter(Boolean).join(' | ') || '-'}
                      </Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Notes',
                  width: 220,
                  render: (_, row: ScrapLedgerRow) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text>{row.notes || '-'}</Typography.Text>
                      {row.modelSnapshot ? (
                        <Typography.Text type="secondary">Model: {row.modelSnapshot}</Typography.Text>
                      ) : null}
                    </Space>
                  )
                },
                {
                  title: 'By',
                  width: 120,
                  render: (_, row: ScrapLedgerRow) => row.createdByName || '-'
                }
              ]}
            />
          </Card>
        </Space>
      </Drawer>
      <Row gutter={16}>
        <Col span={8}>
          <Card title="Stock Adjustment" className="inventory-panel-card">
            <Form
              form={adjustForm}
              layout="vertical"
              onFinish={async (values) => {
                try {
                  setAdjustmentFeedback(null);
                  await api.post('/inventory/adjustments', {
                    ...values,
                    shopId: selectedShopId
                  });
                  message.success('Stock adjustment request sent for admin approval');
                  setAdjustmentFeedback({ type: 'success', message: 'Stock adjustment request sent for admin approval.' });
                  adjustForm.resetFields();
                  await Promise.all([loadAdjustmentRequests(), load()]);
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to create stock adjustment request');
                  setAdjustmentFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              {adjustmentFeedback ? <Alert style={{ marginBottom: 12 }} type={adjustmentFeedback.type} showIcon message={adjustmentFeedback.message} /> : null}
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message="Stock changes only after System Admin approval."
                description="Submit the request here. Quantity stays unchanged until the request is approved."
              />
              <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
                <Select
                  showSearch
                  placeholder="Search by code, name, shelf, or model"
                  optionRender={renderPartSelectOption}
                  filterOption={(input, option) =>
                    matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                  }
                  options={partSelectOptions}
                  popupClassName="inventory-part-select-dropdown"
                  popupMatchSelectWidth={640}
                />
              </Form.Item>
              {selectedAdjustmentPart ? (
                <div className="inventory-part-selected-card">
                  <div className="inventory-part-selected-card__title">
                    <Typography.Text strong>{selectedAdjustmentPart.code}</Typography.Text>
                    <Typography.Text>{selectedAdjustmentPart.name}</Typography.Text>
                  </div>
                  <Space wrap size={8}>
                    <Tag color="green">Stock {stockByPartId.get(selectedAdjustmentPart.id)?.quantity ?? Number(selectedAdjustmentPart.stockQuantity ?? 0)}</Tag>
                    <Tag color="blue">Retail {formatMoney(Number(selectedAdjustmentPart.salePrice ?? 0))}</Tag>
                    {supportsWholesalePricing ? (
                      <Tag color="purple">Wholesale {formatMoney(Number(selectedAdjustmentPart.wholesalePrice ?? selectedAdjustmentPart.salePrice ?? 0))}</Tag>
                    ) : null}
                    {selectedAdjustmentPart.shelf?.trim() ? <Tag color="geekblue">Shelf {formatShelf(selectedAdjustmentPart.shelf)}</Tag> : null}
                  </Space>
                </div>
              ) : null}
              <Space style={{ display: 'flex' }}>
                <Form.Item name="adjustmentType" label="Type" rules={[{ required: true }]} style={{ flex: 1 }}>
                  <Select options={[{ label: 'IN', value: 'IN' }, { label: 'OUT', value: 'OUT' }]} />
                </Form.Item>
                <Form.Item name="quantity" label="Quantity" rules={[{ required: true }]} style={{ flex: 1 }}>
                  <InputNumber min={1} style={{ width: '100%' }} />
                </Form.Item>
              </Space>
              <Form.Item name="notes" label="Notes">
                <Input />
              </Form.Item>
              <Button type="primary" htmlType="submit" block>
                Send Adjustment Request
              </Button>
            </Form>
          </Card>

          <Card title="Stock Adjustment Requests" className="inventory-panel-card" style={{ marginTop: 16 }}>
            {adjustmentRequestFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={adjustmentRequestFeedback.type} showIcon message={adjustmentRequestFeedback.message} />
            ) : null}
            <Typography.Text type="secondary" className="inventory-stock-helper">
              Track pending, approved, and rejected stock adjustment requests for this shop here.
            </Typography.Text>
            <Table
              rowKey="id"
              loading={adjustmentRequestsLoading}
              dataSource={adjustmentRequests}
              size="small"
              virtual
              pagination={{ pageSize: 6 }}
              scroll={{ x: 'max-content', y: 360 }}
              locale={{ emptyText: 'No stock adjustment requests yet.' }}
              columns={[
                {
                  title: 'Request',
                  width: 132,
                  render: (_, row: StockAdjustmentRequest) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text strong>{row.requestNo}</Typography.Text>
                      <Typography.Text type="secondary">{formatDateTime(row.requestedAt)}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Part',
                  width: 228,
                  render: (_, row: StockAdjustmentRequest) => (
                    <Space direction="vertical" size={1}>
                      <Typography.Text strong>{row.part?.code ?? '-'}</Typography.Text>
                      <Typography.Text>{row.part?.name ?? '-'}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Type',
                  width: 88,
                  render: (_, row: StockAdjustmentRequest) => (
                    <Tag color={row.adjustmentType === 'IN' ? 'green' : 'volcano'}>{row.adjustmentType}</Tag>
                  )
                },
                {
                  title: 'Qty',
                  width: 76,
                  dataIndex: 'quantity'
                },
                {
                  title: 'Requested By',
                  width: 148,
                  render: (_, row: StockAdjustmentRequest) => row.requestedBy?.fullName || row.requestedBy?.username || '-'
                },
                {
                  title: 'Status',
                  width: 120,
                  render: (_, row: StockAdjustmentRequest) => {
                    const color = row.status === 'APPROVED' ? 'green' : row.status === 'REJECTED' ? 'red' : 'gold';
                    return <Tag color={color}>{row.status}</Tag>;
                  }
                },
                {
                  title: 'Notes',
                  width: 220,
                  render: (_, row: StockAdjustmentRequest) => row.notes || row.reviewNotes || '-'
                },
                {
                  title: 'Reviewed',
                  width: 155,
                  render: (_, row: StockAdjustmentRequest) =>
                    row.reviewedAt ? (
                      <Space direction="vertical" size={1}>
                        <Typography.Text>{row.reviewedBy?.fullName || row.reviewedBy?.username || '-'}</Typography.Text>
                        <Typography.Text type="secondary">{formatDateTime(row.reviewedAt)}</Typography.Text>
                      </Space>
                    ) : (
                      <Typography.Text type="secondary">Pending admin</Typography.Text>
                    )
                },
                {
                  title: 'Review',
                  width: 172,
                  render: (_, row: StockAdjustmentRequest) =>
                    row.status === 'REQUESTED' && isSystemAdmin ? (
                      <Space wrap>
                        <Popconfirm
                          title="Approve this stock adjustment request?"
                          onConfirm={() => void reviewAdjustmentRequest(row.id, 'APPROVE')}
                        >
                          <Button type="primary" size="small">
                            Approve
                          </Button>
                        </Popconfirm>
                        <Popconfirm
                          title="Reject this stock adjustment request?"
                          onConfirm={() => void reviewAdjustmentRequest(row.id, 'REJECT')}
                        >
                          <Button danger size="small">
                            Reject
                          </Button>
                        </Popconfirm>
                      </Space>
                    ) : (
                      <Typography.Text type="secondary">Dashboard / history</Typography.Text>
                    )
                }
              ]}
            />
          </Card>

        </Col>

        <Col span={16}>
          <Card
            title="Stock by Shop"
            className="inventory-panel-card"
            style={{ marginTop: 16 }}
            extra={
              <Space wrap size={10}>
                {isSystemAdmin ? (
                  <Checkbox checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}>
                    Show Archived
                  </Checkbox>
                ) : null}
                {isMainStoreMaster ? (
                  <Select
                    value={masterSyncField}
                    onChange={(value) => setMasterSyncField(value)}
                    options={masterSyncFieldOptions}
                    className="inventory-master-sync-select"
                    placeholder="Master Sync"
                  />
                ) : null}
                <Input.Search
                  allowClear
                  placeholder="Search part code, name, model, shelf, description..."
                  value={inventorySearch}
                  onChange={(event) => setInventorySearch(event.target.value)}
                  style={{ width: 340 }}
                />
              </Space>
            }
          >
            {isMainStoreMaster ? (
              <Typography.Text type="secondary" className="inventory-stock-helper inventory-master-sync-note">
                Master sync is currently set to <strong>{masterSyncField === 'PRICE' ? 'Price' : masterSyncField === 'DATE' ? 'Date' : 'Name'}</strong>.
              </Typography.Text>
            ) : null}
            <Typography.Text type="secondary" className="inventory-stock-helper">
              Click any product row to open its full stock movement history.
            </Typography.Text>
            <div className="inventory-stock-summary">
              <div className="inventory-stock-summary__item">
                <span>Visible Products</span>
                <strong>{inventorySummary.shownRows}</strong>
              </div>
              <div className="inventory-stock-summary__item">
                <span>Low Stock</span>
                <strong>{inventorySummary.lowStockRows}</strong>
              </div>
              <div className="inventory-stock-summary__item">
                <span>Archived</span>
                <strong>{inventorySummary.archivedRows}</strong>
              </div>
              <div className="inventory-stock-summary__item">
                <span>Total Units</span>
                <strong>{inventorySummary.totalQty}</strong>
              </div>
            </div>
            <Table
              className="inventory-stock-table"
              rowKey="id"
              dataSource={filteredStocks}
              virtual
              scroll={{ x: 'max-content', y: 520 }}
              onRow={(row) => ({
                onClick: () => void openPartHistory(row)
              })}
              columns={[
                { title: 'Code', render: (_, row) => row.part.code },
                { title: 'Part', render: (_, row) => row.part.name },
                {
                  title: 'Models',
                  render: (_, row) => formatApplicableModels(row.part.applicableModels)
                },
                {
                  title: 'Shelf',
                  render: (_, row) => formatShelf(row.shelf)
                },
                {
                  title: 'Unit Price',
                  render: (_, row) => Number(row.part.salePrice ?? 0).toFixed(2)
                },
                ...(supportsWholesalePricing
                  ? [
                      {
                        title: 'Wholesale',
                        render: (_: unknown, row: Stock) => Number(row.part.wholesalePrice ?? row.part.salePrice ?? 0).toFixed(2)
                      }
                    ]
                  : []),
                { title: 'Qty', dataIndex: 'quantity' },
                {
                  title: 'Status',
                  render: (_, row) =>
                    row.quantity <= row.part.reorderLevel ? <Tag color="red">LOW</Tag> : <Tag color="green">OK</Tag>
                },
                {
                  title: 'State',
                  render: (_, row) =>
                    row.part.isArchived ? <Tag color="volcano">ARCHIVED</Tag> : <Tag color="green">ACTIVE</Tag>
                },
                {
                  title: 'Detail',
                  render: (_, row) => (
                    <Space onClick={(event) => event.stopPropagation()}>
                      <Button size="small" onClick={() => void openPartHistory(row)}>
                        Open Detail
                      </Button>
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          {isMainStoreMaster && isSystemAdmin ? (
            <Card title="Product Delete Requests" className="inventory-panel-card" style={{ marginTop: 16 }}>
              {deleteRequestFeedback ? <Alert style={{ marginBottom: 12 }} type={deleteRequestFeedback.type} showIcon message={deleteRequestFeedback.message} /> : null}
              <Table
                rowKey="id"
                loading={partDeleteRequestsLoading}
                dataSource={partDeleteRequests}
                virtual
                scroll={{ x: 'max-content', y: 320 }}
                pagination={{ pageSize: 6 }}
                columns={[
                  { title: 'Part Code', render: (_, row: PartDeleteRequest) => row.part?.code || '-' },
                  { title: 'Part Name', render: (_, row: PartDeleteRequest) => row.part?.name || '-' },
                  { title: 'Reason', dataIndex: 'reason' },
                  { title: 'Requested', render: (_, row: PartDeleteRequest) => formatDateTime(row.createdAt) },
                  {
                    title: 'By',
                    render: (_, row: PartDeleteRequest) => row.requestedBy?.fullName || row.requestedBy?.username || '-'
                  },
                  { title: 'Status', render: (_, row: PartDeleteRequest) => <Tag>{row.status}</Tag> },
                  { title: 'Action Taken', render: (_, row: PartDeleteRequest) => row.actionTaken || '-' },
                  {
                    title: 'Review',
                    render: (_, row: PartDeleteRequest) =>
                      row.status === 'REQUESTED' ? (
                        <Space>
                          <Popconfirm title="Approve this product delete request?" onConfirm={() => void reviewDeleteRequest(row.id, 'APPROVE')}>
                            <Button type="primary">Approve</Button>
                          </Popconfirm>
                          <Popconfirm title="Reject this product delete request?" onConfirm={() => void reviewDeleteRequest(row.id, 'REJECT')}>
                            <Button danger>Reject</Button>
                          </Popconfirm>
                        </Space>
                      ) : (
                        <Typography.Text type="secondary">{row.reviewedBy?.fullName || row.reviewedBy?.username || '-'}</Typography.Text>
                      )
                  }
                ]}
              />
            </Card>
          ) : null}
        </Col>
      </Row>

      <Drawer
        title={selectedHistory ? `${selectedHistory.part.code} - ${selectedHistory.part.name}` : 'Product History'}
        placement="right"
        width={1320}
        open={historyOpen}
        onClose={() => {
          setHistoryOpen(false);
          setSelectedHistory(null);
        }}
        className="inventory-history-drawer"
        destroyOnClose
      >
        {historyLoading ? (
          <Typography.Text>Loading product movement history...</Typography.Text>
        ) : selectedHistory ? (
          <div className="inventory-history-layout">
            <Card size="small" className="inventory-history-action-card">
              <div className="inventory-history-action-stack">
                <Space wrap className="inventory-history-action-bar">
                  {selectedPartRecord?.isArchived ? <Tag color="volcano">ARCHIVED</Tag> : <Tag color="green">ACTIVE</Tag>}
                  {selectedPartRecord?.isArchived ? (
                    isSystemAdmin ? (
                      <Button onClick={() => void unarchivePart(selectedPartRecord.id)}>Unarchive</Button>
                    ) : (
                      <Typography.Text type="secondary">Only System Admin can unarchive archived products.</Typography.Text>
                    )
                  ) : isMainStoreMaster && selectedPartRecord ? (
                    <Button danger onClick={() => setDeleteRequestTarget(selectedPartRecord)}>
                      Request Delete / Archive
                    </Button>
                  ) : (
                    <Typography.Text type="secondary">Delete requests are available only in MAIN Store.</Typography.Text>
                  )}
                </Space>
                <Typography.Text type="secondary">
                  If this product has stock or any history, admin approval will archive it instead of deleting it.
                </Typography.Text>
              </div>
            </Card>
            <Card className="inventory-history-summary-card">
              <div className="inventory-history-summary-grid">
                <div>
                  <label>Category</label>
                  <div>{selectedHistory.part.categoryName}</div>
                </div>
                <div>
                  <label>Current Stock</label>
                  <div>{selectedHistory.stock.quantity}</div>
                </div>
                <div>
                  <label>Reserved</label>
                  <div>{selectedHistory.stock.reserved}</div>
                </div>
                <div>
                  <label>Shelf</label>
                  <div>{formatShelf(selectedHistory.stock.shelf)}</div>
                </div>
                <div>
                  <label>Reorder Level</label>
                  <div>{selectedHistory.part.reorderLevel}</div>
                </div>
                <div>
                  <label>Purchase Price</label>
                  <div>{selectedHistory.part.purchasePrice.toFixed(2)}</div>
                </div>
                <div>
                  <label>Retail Price</label>
                  <div>{selectedHistory.part.salePrice.toFixed(2)}</div>
                </div>
                {supportsWholesalePricing ? (
                  <div>
                    <label>Wholesale Price</label>
                    <div>{selectedHistory.part.wholesalePrice.toFixed(2)}</div>
                  </div>
                ) : null}
                <div>
                  <label>Applicable Models</label>
                  <div>{formatApplicableModels(selectedHistory.part.applicableModels)}</div>
                </div>
                <div>
                  <label>Total In</label>
                  <div>{selectedHistory.summary.totalInQuantity}</div>
                </div>
                <div>
                  <label>Total Out</label>
                  <div>{selectedHistory.summary.totalOutQuantity}</div>
                </div>
                <div>
                  <label>Last In</label>
                  <div>{formatDateTime(selectedHistory.summary.lastInAt)}</div>
                </div>
                <div>
                  <label>Last Out</label>
                  <div>{formatDateTime(selectedHistory.summary.lastOutAt)}</div>
                </div>
              </div>
              {selectedHistory.part.description ? (
                <div className="inventory-history-description">
                  <label>Description</label>
                  <div>{selectedHistory.part.description}</div>
                </div>
              ) : null}
            </Card>

            <Row gutter={16} className="inventory-history-columns">
              <Col xs={24} xl={12}>
                {renderHistoryColumn(
                  'Stock In History',
                  'IN',
                  selectedHistory.inbound,
                  'No inbound movement recorded for this product yet.'
                )}
              </Col>
              <Col xs={24} xl={12}>
                {renderHistoryColumn(
                  'Stock Out History',
                  'OUT',
                  selectedHistory.outbound,
                  'No outbound movement recorded for this product yet.'
                )}
              </Col>
            </Row>
          </div>
        ) : (
          <Empty description="Select a product to view its movement history." />
        )}
      </Drawer>

      <Modal
        open={Boolean(deleteRequestTarget)}
        title={deleteRequestTarget ? `Request Product Delete / Archive - ${deleteRequestTarget.code}` : 'Request Product Delete / Archive'}
        okText="Send Request"
        confirmLoading={deleteRequestSubmitting}
        onOk={() => void submitDeleteRequest()}
        onCancel={() => {
          if (!deleteRequestSubmitting) {
            setDeleteRequestTarget(null);
            setDeleteRequestReason('');
          }
        }}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {deleteRequestFeedback ? <Alert type={deleteRequestFeedback.type} showIcon message={deleteRequestFeedback.message} /> : null}
          <Typography.Text type="secondary">
            This goes to System Admin for approval. If this product has stock or history, approval will archive it instead of deleting it.
          </Typography.Text>
          <Input.TextArea
            rows={4}
            value={deleteRequestReason}
            onChange={(event) => setDeleteRequestReason(event.target.value)}
            placeholder="Reason for delete request"
          />
        </Space>
      </Modal>

      <Modal
        open={Boolean(duplicateNotesModal)}
        title="AHL Import Duplicate Notes"
        footer={null}
        onCancel={() => setDuplicateNotesModal(null)}
        destroyOnClose
      >
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          {duplicateNotesModal?.length ? (
            duplicateNotesModal.map((note, index) => (
              <Alert key={`${index}-${note}`} type="info" showIcon message={note} />
            ))
          ) : (
            <Empty description="No duplicate notes available." />
          )}
        </Space>
      </Modal>
    </div>
  );
}
