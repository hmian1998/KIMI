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
  Tabs,
  Tag,
  Typography,
  Upload,
  message
} from 'antd';
import type { UploadFile } from 'antd/es/upload/interface';
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isManagerialDesignation } from '../constants/hr';
import { formatVehicleModelValue, isDiscontinuedVehicleModel, VEHICLE_MODEL_OPTIONS } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { trackAsyncOperation } from '../utils/performance';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import './InventoryPage.css';

const LazyInventoryPartHistoryDrawer = lazy(() => import('./inventory/InventoryPartHistoryDrawer'));

interface Category {
  id: string;
  name: string;
}

interface Part {
  id: string;
  code: string;
  uniquePartId?: string | null;
  name: string;
  categoryId?: string;
  categoryName?: string;
  category?: {
    id: string;
    name: string;
  };
  shelf?: string | null;
  salePrice: number | string;
  wholesalePrice?: number | string;
  purchasePrice: number | string;
  masterSyncDate?: string | null;
  reorderLevel: number;
  stockQuantity?: number;
  reservedQuantity?: number;
  applicableModels?: string[];
  warrantyApplicable?: boolean;
  warrantyMonths?: number;
  isOnline?: boolean;
  description?: string | null;
  isArchived?: boolean;
  archivedAt?: string | null;
  purchaseSlabs?: Array<{
    minQty: number;
    unitCost: number;
    mrp?: number | null;
  }>;
}

interface Stock {
  id: string;
  quantity: number;
  reserved: number;
  shelf?: string | null;
  updatedAt?: string;
  part: Part;
  partId: string;
}

interface InventoryListingResponse {
  parts: Part[];
  stocks: Stock[];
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

interface PartHistoryCombinedLink {
  shopId: string;
  shopCode: string;
  shopName: string;
  partId: string;
  code: string;
  uniquePartId: string;
  name: string;
  categoryName: string;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  quantity: number;
  reserved: number;
  shelf?: string | null;
  masterSyncDate?: string | null;
  updatedAt: string;
  isCurrent: boolean;
}

interface PartHistoryResponse {
  part: {
    id: string;
    code: string;
    uniquePartId: string;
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
  combinedLinks: PartHistoryCombinedLink[];
  inbound: PartHistoryEntry[];
  outbound: PartHistoryEntry[];
}

interface CombinedAuditRow {
  shopId: string;
  shopCode: string;
  shopName: string;
  partId: string;
  code: string;
  uniquePartId: string;
  name: string;
  categoryName: string;
  purchasePrice: number;
  salePrice: number;
  wholesalePrice: number;
  quantity: number;
  reserved: number;
  shelf?: string | null;
  masterSyncDate?: string | null;
  updatedAt: string;
  isSource: boolean;
}

interface CombinedAuditGroup {
  uniquePartId: string;
  sourcePartId: string;
  sourceCode: string;
  sourceName: string;
  sourceCategoryName: string;
  sourceQuantity: number;
  sourceReserved: number;
  linkedShops: number;
  linkedShopCodes: string[];
  nameMismatch: boolean;
  priceMismatch: boolean;
  rows: CombinedAuditRow[];
}

interface CombinedAuditResponse {
  totalGroups: number;
  groups: CombinedAuditGroup[];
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

interface LowStockPurchaseSlab {
  minQty: number;
  unitCost: number;
  mrp?: number | null;
}

interface LowStockOrderPlanRow {
  stockId: string;
  partId: string;
  code: string;
  name: string;
  categoryName: string;
  currentQty: number;
  reservedQty: number;
  reorderLevel: number;
  defaultOrderQty: number;
  vendorType: 'ATLAS_HONDA' | 'MARKET';
  purchasePrice: number;
  salePrice: number;
  slabs: LowStockPurchaseSlab[];
  selectedUnitCost: number;
  selectedLineTotal: number;
}

interface LowStockOrderPlanResponse {
  shopId: string;
  rows: LowStockOrderPlanRow[];
  suppliers: {
    atlasHonda: Array<{ id: string; code: string; name: string }>;
    market: { id: string; code: string; name: string } | null;
  };
}

interface ReorderForecastRow {
  stockId: string;
  partId: string;
  code: string;
  name: string;
  categoryName: string;
  currentQty: number;
  reservedQty: number;
  reorderLevel: number;
  lookbackDemandQty: number;
  salesDemandQty: number;
  serviceDemandQty: number;
  transferDemandQty: number;
  avgDailyDemand: number;
  projectedDemandQty: number;
  projectedBalance: number;
  daysOfCover: number | null;
  suggestedOrderQty: number;
  lastDemandAt?: string | null;
  state: 'DUE_NOW' | 'PLAN_NOW';
}

interface ReorderForecastResponse {
  shopId: string;
  lookbackDays: number;
  coverageDays: number;
  summary: {
    trackedRows: number;
    actionableRows: number;
    dueNowRows: number;
    planNowRows: number;
    totalSuggestedOrderQty: number;
  };
  rows: ReorderForecastRow[];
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

type InventoryStockFocus = 'all' | 'low-stock' | 'missing-reorder-levels';
type VehicleFamilyKey = 'GENERAL' | 'CD70_FAMILY' | 'CD100_FAMILY' | 'CG125_FAMILY' | 'FAMILY_150' | 'ELECTRIC';

const VEHICLE_FAMILY_DEFINITIONS: Array<{ key: VehicleFamilyKey; label: string; models: string[] }> = [
  { key: 'GENERAL', label: 'General / All Models', models: [] },
  { key: 'CD70_FAMILY', label: 'CD70 Family', models: ['CD70', 'CD70 DREAM', 'PRIDOR'] },
  { key: 'CD100_FAMILY', label: 'CD100 / Legacy Family', models: ['CD100'] },
  { key: 'CG125_FAMILY', label: 'CG125 Family', models: ['CG125', 'CG125S', 'CG DREAM', 'CB125F'] },
  { key: 'FAMILY_150', label: '150 Family', models: ['CG150', 'CB150F'] },
  { key: 'ELECTRIC', label: 'Electric', models: ['ICON E'] }
];

interface MissingReorderLevelRow {
  partId: string;
  code: string;
  name: string;
  categoryName: string;
  vehicleFamilyKeys: VehicleFamilyKey[];
  quantity: number;
  reserved: number;
  shelf?: string | null;
  applicableModels: string[];
  reorderLevel: number;
}

function getVehicleFamilyKeys(models?: string[]): VehicleFamilyKey[] {
  if (!models || models.length === 0) {
    return ['GENERAL'];
  }

  const normalized = new Set(models.map((model) => formatVehicleModelValue(model).trim().toUpperCase()).filter(Boolean));
  const matchedFamilies = VEHICLE_FAMILY_DEFINITIONS.filter(
    (family) => family.key !== 'GENERAL' && family.models.some((model) => normalized.has(model.toUpperCase()))
  ).map((family) => family.key);

  return matchedFamilies.length ? matchedFamilies : ['GENERAL'];
}

function getVehicleFamilyLabel(familyKey: VehicleFamilyKey): string {
  return VEHICLE_FAMILY_DEFINITIONS.find((family) => family.key === familyKey)?.label ?? familyKey;
}

function encodeReorderTemplate(template: { categoryName?: string; familyKey?: VehicleFamilyKey }): string {
  return JSON.stringify(template);
}

interface PartPackageItemPart {
  id: string;
  code: string;
  name: string;
  salePrice: number | string;
  purchasePrice: number | string;
  applicableModels: string[];
  inventoryStocks?: Array<{ quantity: number }>;
}

interface PartPackageItem {
  id: string;
  packageId: string;
  partId: string;
  quantity: number;
  unitPrice: number | string;
  part: PartPackageItemPart;
}

interface PartPackageStockEntry {
  id: string;
  boxedQty: number;
}

interface PartPackage {
  id: string;
  shopId: string;
  code: string;
  name: string;
  description?: string | null;
  packageCost: number | string;
  applicableModels: string[];
  isActive: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  items: PartPackageItem[];
  stockEntries?: PartPackageStockEntry[];
}

interface PartPackageChangeRequest {
  id: string;
  shopId: string;
  packageId?: string | null;
  requestNo: string;
  packageCode: string;
  packageName: string;
  actionType: 'UPDATE' | 'ARCHIVE' | 'DELETE';
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  resultAction?: 'UPDATED' | 'ARCHIVED' | 'DELETED' | null;
  reason?: string | null;
  payload?: unknown;
  reviewNotes?: string | null;
  requestedAt: string;
  reviewedAt?: string | null;
  appliedAt?: string | null;
  package?: Pick<PartPackage, 'id' | 'code' | 'name' | 'isActive' | 'isArchived'> | null;
  requestedBy?: { id?: string; fullName?: string | null; username?: string | null } | null;
  reviewedBy?: { id?: string; fullName?: string | null; username?: string | null } | null;
}

const is99999PackageCode = (code?: string | null) => (code ?? '').trim().toUpperCase().startsWith('99999');

// Component cost total uses the package-defined unit price.
// That package cost only becomes the live inventory part cost when unboxing happens.
const getPackageCostSubtotal = (items: PartPackageItem[]) =>
  items.reduce((sum, item) => sum + Number(item.unitPrice ?? 0) * Number(item.quantity ?? 0), 0);

// Package is ready for stock operations when it is active and has component items defined.
const isPackageReadyForStock = (pkg: Pick<PartPackage, 'isActive' | 'items'>) =>
  pkg.isActive && (pkg.items?.length ?? 0) > 0;

const getPackageBehaviorRank = (input: { looseQty: number; boxedQty: number; itemCount: number }) => {
  const hasAnyStock = input.looseQty > 0 || input.boxedQty > 0;
  if (hasAnyStock) {
    return 0;
  }
  if (input.itemCount > 0) {
    return 1;
  }
  return 2;
};

interface UnboxResult {
  packageCode: string;
  packageName: string;
  unboxedPackages: number;
  remainingBoxed: number;
  addedToInventory: Array<{ partId: string; partCode: string; partName: string; addedQty: number; unitCost: number }>;
  eventId: string;
  unboxedAt: string;
  operator: string | null;
  notes: string | null;
}

interface UnboxHistoryEvent {
  eventId: string;
  unboxedQty: number;
  createdAt: string;
  operator: string | null;
  notes: string | null;
  items: Array<{ partId: string; partCode: string; partName: string; addedQty: number }>;
}

const renderVehicleModelBadges = (models?: string[]) => {
  if (!models || models.length === 0) {
    return <span className="inventory-part-option__model-badge">ALL MODELS</span>;
  }

  return models.map((model) => (
    <span
      key={model}
      className={`inventory-part-option__model-badge${isDiscontinuedVehicleModel(model) ? ' inventory-part-option__model-badge--discontinued' : ''}`}
    >
      {formatVehicleModelValue(model)}
    </span>
  ));
};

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

function isReorderManagedLowStockStock(stock: Stock) {
  return (
    !stock.part.isArchived &&
    !String(stock.part.code ?? '').startsWith('99999') &&
    Number(stock.part.reorderLevel ?? 0) > 0 &&
    Number(stock.quantity ?? 0) <= Number(stock.part.reorderLevel ?? 0)
  );
}

function isMissingReorderLevelStock(stock: Stock) {
  return (
    !stock.part.isArchived &&
    !String(stock.part.code ?? '').startsWith('99999') &&
    Number(stock.part.reorderLevel ?? 0) <= 0 &&
    Number(stock.quantity ?? 0) <= 0
  );
}

export function InventoryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, user, shops } = useAuth();
  const [categoryForm] = Form.useForm();
  const [partForm] = Form.useForm();
  const [updatePartForm] = Form.useForm();
  const [adjustForm] = Form.useForm();
  const [scrapCategoryForm] = Form.useForm();
  const [scrapEntryForm] = Form.useForm();
  const [packageForm] = Form.useForm();
  const [packageItemForm] = Form.useForm();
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
  const [inventoryStockFocus, setInventoryStockFocus] = useState<InventoryStockFocus>('all');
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
  const [combinedTargetShopIds, setCombinedTargetShopIds] = useState<string[]>([]);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncElapsedMs, setSyncElapsedMs] = useState(0);
  const syncTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [syncResult, setSyncResult] = useState<{
    totalSourceParts: number;
    sourceBackfilled: number;
    categoriesCreated: number;
    partsCreated: number;
    partsUpdated: number;
    stocksInitialized: number;
    targetShops: string[];
  } | null>(null);
  const [combinedAuditQuery, setCombinedAuditQuery] = useState('');
  const [combinedAuditLoading, setCombinedAuditLoading] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const nextSearch = params.get('q') ?? '';
    const nextFocusParam = params.get('stockView');
    const nextFocus: InventoryStockFocus =
      nextFocusParam === 'low-stock'
        ? 'low-stock'
        : nextFocusParam === 'missing-reorder-levels'
          ? 'missing-reorder-levels'
          : 'all';

    setInventorySearch((current) => (current === nextSearch ? current : nextSearch));
    setInventoryStockFocus((current) => (current === nextFocus ? current : nextFocus));
  }, [location.search]);
  const [combinedAuditResult, setCombinedAuditResult] = useState<CombinedAuditResponse | null>(null);
  const [lowStockOrderOpen, setLowStockOrderOpen] = useState(false);
  const [lowStockOrderLoading, setLowStockOrderLoading] = useState(false);
  const [lowStockOrderSubmitting, setLowStockOrderSubmitting] = useState(false);
  const [lowStockOrderPlan, setLowStockOrderPlan] = useState<LowStockOrderPlanResponse | null>(null);
  const [lowStockOrderRows, setLowStockOrderRows] = useState<Array<LowStockOrderPlanRow & { orderQty: number; reviewed: boolean }>>([]);
  const [lowStockOrderFeedback, setLowStockOrderFeedback] = useState<InventoryFeedback | null>(null);
  const [atlasOrderingSupplierId, setAtlasOrderingSupplierId] = useState<string | undefined>(undefined);
  const [reorderForecastOpen, setReorderForecastOpen] = useState(false);
  const [reorderForecastLoading, setReorderForecastLoading] = useState(false);
  const [reorderForecastData, setReorderForecastData] = useState<ReorderForecastResponse | null>(null);
  const [reorderForecastFeedback, setReorderForecastFeedback] = useState<InventoryFeedback | null>(null);
  const [reorderForecastLookbackDays, setReorderForecastLookbackDays] = useState<number>(30);
  const [reorderForecastCoverageDays, setReorderForecastCoverageDays] = useState<number>(30);
  const [reorderSetupOpen, setReorderSetupOpen] = useState(false);
  const [reorderSetupSubmitting, setReorderSetupSubmitting] = useState(false);
  const [reorderSetupFeedback, setReorderSetupFeedback] = useState<InventoryFeedback | null>(null);
  const [reorderSetupValues, setReorderSetupValues] = useState<Record<string, number>>({});
  const [reorderPresetTemplate, setReorderPresetTemplate] = useState<string>('ALL');
  const [reorderPresetCategory, setReorderPresetCategory] = useState<string>('ALL');
  const [reorderPresetFamily, setReorderPresetFamily] = useState<VehicleFamilyKey | 'ALL'>('ALL');
  const [reorderPresetModel, setReorderPresetModel] = useState<string>('ALL');
  const [reorderPresetValue, setReorderPresetValue] = useState<number>(1);
  const [categorySetupOpen, setCategorySetupOpen] = useState(false);
  const [partSetupOpen, setPartSetupOpen] = useState(false);
  const [bulkToolsOpen, setBulkToolsOpen] = useState(false);
  const [scrapDeskOpen, setScrapDeskOpen] = useState(false);
  const [scrapLoading, setScrapLoading] = useState(false);
  const [scrapFeedback, setScrapFeedback] = useState<InventoryFeedback | null>(null);
  const [activeInventoryTab, setActiveInventoryTab] = useState<string>('stock');
  const [packages, setPackages] = useState<PartPackage[]>([]);
  const [parts99999, setParts99999] = useState<Part[]>([]);
  const [packageComponentParts, setPackageComponentParts] = useState<Part[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(false);
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<PartPackage | null>(null);
  const [packageDraftItems, setPackageDraftItems] = useState<PartPackageItem[]>([]);
  const [packageSubmitting, setPackageSubmitting] = useState(false);
  const [packageFeedback, setPackageFeedback] = useState<InventoryFeedback | null>(null);
  const [packageItemSubmitting, setPackageItemSubmitting] = useState(false);
  const [packageSearch, setPackageSearch] = useState('');
  const [packageChangeRequests, setPackageChangeRequests] = useState<PartPackageChangeRequest[]>([]);
  const [packageChangeRequestsLoading, setPackageChangeRequestsLoading] = useState(false);
  const [unboxDialog, setUnboxDialog] = useState<{ pkg: PartPackage; row: { id: string; code: string; name: string } } | null>(null);
  const [unboxQty, setUnboxQty] = useState(1);
  const [unboxSubmitting, setUnboxSubmitting] = useState(false);
  const [unboxPrintResult, setUnboxPrintResult] = useState<UnboxResult | null>(null);
  const [packageHistoryPkg, setPackageHistoryPkg] = useState<PartPackage | null>(null);
  const [packageUnboxHistory, setPackageUnboxHistory] = useState<UnboxHistoryEvent[] | null>(null);
  const [packageHistoryLoading, setPackageHistoryLoading] = useState(false);
  const autoOpenedPartIdRef = useRef('');
  const watchedPackageItemPartId = Form.useWatch('partId', packageItemForm) as string | undefined;
  const watchedPackageItemQuantity = Form.useWatch('quantity', packageItemForm) as number | undefined;
  const watchedPackageItemUnitPrice = Form.useWatch('unitPrice', packageItemForm) as number | undefined;
  const createOpeningStock = Form.useWatch('openingStock', partForm) as number | undefined;
  const adjustPartId = Form.useWatch('partId', adjustForm) as string | undefined;
  const updatePartId = Form.useWatch('partId', updatePartForm) as string | undefined;
  const scrapPartId = Form.useWatch('partId', scrapEntryForm) as string | undefined;
  const selectedScrapCategoryId = Form.useWatch('scrapCategoryId', scrapEntryForm) as string | undefined;

  const canManageInventory =
    user?.roles.includes('System Admin') || user?.permissions.includes('inventory.manage');
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canApprovePackageChanges = Boolean(isSystemAdmin || isManagerialDesignation(user?.employeeProfile?.designation));
  const canCreatePurchaseDrafts = Boolean(user?.roles.includes('System Admin') || user?.permissions.includes('purchase.manage'));
  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const supportsWholesalePricing = selectedShop?.supportsWholesalePricing === true;
  const isMainStoreMaster = selectedShop?.code === 'MAIN';
  const isServiceShop = selectedShop?.supportsServices === true;
  const canManageProductMaster = Boolean(canManageInventory && isMainStoreMaster);
  const canManagePartCategories = Boolean(isSystemAdmin && isMainStoreMaster);
  const canUseLowStockOrderDesk = Boolean(isMainStoreMaster && canCreatePurchaseDrafts);
  const canViewPackagesTab = !isServiceShop;
  const canManagePackageDefinitions = Boolean(canManageInventory && isMainStoreMaster && !isServiceShop);
  const canUsePackageStockOps = Boolean(canManageInventory && !isServiceShop);
  const masterSyncFieldOptions = [
    { label: 'Price', value: 'PRICE' },
    { label: 'Date', value: 'DATE' },
    { label: 'Name', value: 'NAME' }
  ];

  const openReorderSetupDesk = useCallback(() => {
    setReorderSetupOpen(true);
    setReorderSetupFeedback(null);
    setReorderPresetTemplate('ALL');
    setReorderPresetCategory('ALL');
    setReorderPresetFamily('ALL');
    setReorderPresetModel('ALL');
    setReorderPresetValue(1);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('openReorderSetup') === '1' && canManageProductMaster) {
      openReorderSetupDesk();
    }
  }, [canManageProductMaster, location.search, openReorderSetupDesk]);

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

  const stockRecordByPartId = useMemo(() => new Map(stocks.map((stock) => [stock.partId, stock])), [stocks]);

  const formatApplicableModels = (models?: string[]) =>
    models && models.length > 0 ? models.map((model) => formatVehicleModelValue(model)).join(', ') : 'All Models';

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

  const loadPackages = useCallback(async () => {
    if (!selectedShopId || !canViewPackagesTab) {
      setPackages([]);
      setParts99999([]);
      setPackageComponentParts([]);
      return;
    }
    setPackagesLoading(true);
    try {
      const [pkgRes, packagePartsRes, componentPartsRes] = await Promise.all([
        api.get<PartPackage[]>('/inventory/packages', { params: { shopId: selectedShopId } }),
        api.get<Part[]>('/inventory/parts', { params: { shopId: selectedShopId, query: '99999' } }),
        api.get<Part[]>('/inventory/parts', { params: { shopId: selectedShopId } })
      ]);
      setPackages(pkgRes.data);
      setParts99999(packagePartsRes.data.filter((part) => is99999PackageCode(part.code)));
      setPackageComponentParts(componentPartsRes.data.filter((part) => !is99999PackageCode(part.code)));
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load packages'));
    } finally {
      setPackagesLoading(false);
    }
  }, [canViewPackagesTab, selectedShopId]);

  const loadPackageChangeRequests = useCallback(async () => {
    if (!selectedShopId || !canManagePackageDefinitions || !(canManageInventory || canApprovePackageChanges)) {
      setPackageChangeRequests([]);
      return;
    }

    setPackageChangeRequestsLoading(true);
    try {
      const response = await api.get<PartPackageChangeRequest[]>('/inventory/package-change-requests', {
        params: { shopId: selectedShopId }
      });
      setPackageChangeRequests(response.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load package change requests'));
    } finally {
      setPackageChangeRequestsLoading(false);
    }
  }, [canApprovePackageChanges, canManageInventory, canManagePackageDefinitions, selectedShopId]);

  const submitPackageChangeRequest = useCallback(
    async (
      pkg: PartPackage,
      actionType: 'UPDATE' | 'ARCHIVE' | 'DELETE',
      payload?: {
        name: string;
        description?: string | null;
        applicableModels: string[];
        isActive: boolean;
        items: Array<{ partId: string; quantity: number; unitPrice: number }>;
      }
    ) => {
      const response = await api.post<PartPackageChangeRequest>(`/inventory/packages/${pkg.id}/change-request`, {
        actionType,
        payload
      });
      await Promise.all([loadPackageChangeRequests(), loadPackages()]);
      return response.data;
    },
    [loadPackageChangeRequests, loadPackages]
  );

  const reviewPackageChangeRequest = useCallback(
    async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
      await api.patch(`/inventory/package-change-requests/${requestId}/review`, { decision });
      await Promise.all([loadPackageChangeRequests(), loadPackages()]);
    },
    [loadPackageChangeRequests, loadPackages]
  );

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

  const loadCombinedAudit = useCallback(
    async (queryOverride?: string) => {
      if (!selectedShopId || !isMainStoreMaster || !isSystemAdmin) {
        setCombinedAuditResult(null);
        return;
      }

      setCombinedAuditLoading(true);
      try {
        const response = await api.get<CombinedAuditResponse>('/inventory/parts/combined-audit', {
          params: {
            shopId: selectedShopId,
            query: (queryOverride ?? combinedAuditQuery).trim() || undefined,
            limit: 80
          }
        });
        setCombinedAuditResult(response.data);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load Combined Part audit');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      } finally {
        setCombinedAuditLoading(false);
      }
    },
    [combinedAuditQuery, isMainStoreMaster, isSystemAdmin, selectedShopId]
  );

  const loadLowStockOrderPlan = useCallback(async () => {
    if (!selectedShopId || !canUseLowStockOrderDesk) {
      return;
    }

    setLowStockOrderLoading(true);
    try {
      const response = await api.get<LowStockOrderPlanResponse>('/purchases/orders/low-stock-plan', {
        params: { shopId: selectedShopId }
      });
      setLowStockOrderPlan(response.data);
      setLowStockOrderRows(
        response.data.rows.map((row) => ({
          ...row,
          orderQty: row.defaultOrderQty,
          reviewed: false
        }))
      );
      setAtlasOrderingSupplierId(response.data.suppliers.atlasHonda[0]?.id);
      setLowStockOrderFeedback(
        response.data.rows.length === 0
          ? {
              type: 'error',
              message:
                'No reorderable low stock rows were found for this shop. Only parts with a REORDER LEVEL greater than 0 and stock at or below that level appear here.'
            }
          : null
      );
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load low stock order plan');
      setLowStockOrderFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setLowStockOrderLoading(false);
    }
  }, [canUseLowStockOrderDesk, selectedShopId]);

  const loadReorderForecast = useCallback(async () => {
    if (!selectedShopId || !canManageInventory) {
      setReorderForecastData(null);
      return;
    }

    setReorderForecastLoading(true);
    try {
      const response = await api.get<ReorderForecastResponse>('/inventory/reorder-forecast', {
        params: {
          shopId: selectedShopId,
          lookbackDays: reorderForecastLookbackDays,
          coverageDays: reorderForecastCoverageDays
        }
      });
      setReorderForecastData(response.data);
      setReorderForecastFeedback(
        response.data.rows.length === 0
          ? {
              type: 'success',
              message: `No reorder-managed parts are forecasted to fall below target within the next ${response.data.coverageDays} days.`
            }
          : null
      );
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load forecasted reorder plan');
      setReorderForecastFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setReorderForecastLoading(false);
    }
  }, [canManageInventory, reorderForecastCoverageDays, reorderForecastLookbackDays, selectedShopId]);

  const openReorderForecastDesk = useCallback(() => {
    setReorderForecastOpen(true);
    setReorderForecastFeedback(null);
    void loadReorderForecast();
  }, [loadReorderForecast]);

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
      part.uniquePartId ?? '',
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
      sortByText(parts, (part) => part.name).map((part) => ({
        label: formatPartSelectLabel(part),
        value: part.id,
        searchText: buildPartSearchText(part),
        part
      })),
    [parts, stockByPartId, supportsWholesalePricing]
  );

  const packageComponentOptions = useMemo(
    () =>
      sortByText(
        packageComponentParts.filter((part) => !part.isArchived && !is99999PackageCode(part.code)),
        (part) => part.name
      ).map((part) => ({
        label: formatPartSelectLabel(part),
        value: part.id,
        searchText: buildPartSearchText(part),
        part
      })),
    [packageComponentParts, formatPartSelectLabel, buildPartSearchText]
  );

  const editingPackageCostSubtotal = useMemo(
    () => (editingPackage ? getPackageCostSubtotal(packageDraftItems) : 0),
    [editingPackage, packageDraftItems]
  );

  const currentPackageCost = useMemo(
    () => (editingPackage ? Number(editingPackageCostSubtotal.toFixed(2)) : 0),
    [editingPackage, editingPackageCostSubtotal]
  );

  const editingPackageTotalMatches = useMemo(() => {
    if (!editingPackage) {
      return true;
    }
    return packageDraftItems.length > 0;
  }, [editingPackage, packageDraftItems.length]);

  const pendingPackageItemPart = useMemo(
    () => packageComponentParts.find((part) => part.id === watchedPackageItemPartId) ?? null,
    [packageComponentParts, watchedPackageItemPartId]
  );

  const pendingPackageItemQuantity = Math.max(1, Number(watchedPackageItemQuantity ?? 1) || 1);
  const pendingPackageItemUnitPrice = Math.max(0, Number(watchedPackageItemUnitPrice ?? 0) || 0);

  const pendingPackageItemLineTotal = useMemo(
    () => (pendingPackageItemPart ? pendingPackageItemUnitPrice * pendingPackageItemQuantity : 0),
    [pendingPackageItemPart, pendingPackageItemQuantity, pendingPackageItemUnitPrice]
  );

  const packageSubtotalWithPendingItem = useMemo(() => {
    if (!editingPackage || !pendingPackageItemPart) {
      return editingPackageCostSubtotal;
    }
    const alreadyIncluded = packageDraftItems.some((item) => item.partId === pendingPackageItemPart.id);
    return editingPackageCostSubtotal + (alreadyIncluded ? 0 : pendingPackageItemLineTotal);
  }, [editingPackage, editingPackageCostSubtotal, packageDraftItems, pendingPackageItemLineTotal, pendingPackageItemPart]);

  const packageRunningTotalByItemId = useMemo(() => {
    const totals = new Map<string, number>();
    let running = 0;
    packageDraftItems.forEach((item) => {
      running += Number(item.unitPrice ?? 0) * Number(item.quantity ?? 0);
      totals.set(item.id, running);
    });
    return totals;
  }, [packageDraftItems]);

  const packagePendingRequestMap = useMemo(() => {
    const map = new Map<string, PartPackageChangeRequest>();
    packageChangeRequests
      .filter((request) => request.status === 'REQUESTED' && request.packageId)
      .forEach((request) => {
        if (request.packageId) {
          map.set(request.packageId, request);
        }
      });
    return map;
  }, [packageChangeRequests]);

  useEffect(() => {
    if (editingPackage) {
      packageForm.setFieldsValue({ packageCost: Number(editingPackageCostSubtotal.toFixed(2)) });
    }
  }, [editingPackage, editingPackageCostSubtotal, packageForm]);

  const packageByCode = useMemo(() => new Map(packages.map((pkg) => [pkg.code, pkg])), [packages]);

  const filteredPackageMasterRows = useMemo(() => {
    const query = packageSearch.trim().toLowerCase();
    return parts99999
      .filter((part) => {
        if (!query) return true;
        return (
          part.code.toLowerCase().includes(query) ||
          part.name.toLowerCase().includes(query) ||
          (part.applicableModels ?? []).some((model) => model.toLowerCase().includes(query))
        );
      })
      .sort((left, right) => {
        const leftLinked = packageByCode.get(left.code);
        const rightLinked = packageByCode.get(right.code);
        const leftLooseQty = Number(stockByPartId.get(left.id)?.quantity ?? left.stockQuantity ?? 0);
        const rightLooseQty = Number(stockByPartId.get(right.id)?.quantity ?? right.stockQuantity ?? 0);
        const leftBoxedQty = Number(leftLinked?.stockEntries?.[0]?.boxedQty ?? 0);
        const rightBoxedQty = Number(rightLinked?.stockEntries?.[0]?.boxedQty ?? 0);
        const leftItems = leftLinked?.items.length ?? 0;
        const rightItems = rightLinked?.items.length ?? 0;
        const leftRank = getPackageBehaviorRank({ looseQty: leftLooseQty, boxedQty: leftBoxedQty, itemCount: leftItems });
        const rightRank = getPackageBehaviorRank({ looseQty: rightLooseQty, boxedQty: rightBoxedQty, itemCount: rightItems });

        if (leftRank !== rightRank) {
          return leftRank - rightRank;
        }
        const leftTotalStock = leftLooseQty + leftBoxedQty;
        const rightTotalStock = rightLooseQty + rightBoxedQty;
        if (leftTotalStock !== rightTotalStock) {
          return rightTotalStock - leftTotalStock;
        }
        if (leftItems !== rightItems) {
          return rightItems - leftItems;
        }
        return left.code.localeCompare(right.code);
      });
  }, [packageByCode, packageSearch, parts99999, stockByPartId]);

  const filteredOtherPackageRows = useMemo(() => {
    const query = packageSearch.trim().toLowerCase();
    return packages
      .filter((pkg) => !parts99999.some((part) => part.code === pkg.code))
      .filter((pkg) => {
        if (!query) return true;
        return (
          pkg.code.toLowerCase().includes(query) ||
          pkg.name.toLowerCase().includes(query) ||
          (pkg.applicableModels ?? []).some((model) => model.toLowerCase().includes(query))
        );
      })
      .sort((left, right) => {
        const leftLoosePart = parts99999.find((part) => part.code === left.code);
        const rightLoosePart = parts99999.find((part) => part.code === right.code);
        const leftLooseQty = leftLoosePart
          ? Number(stockByPartId.get(leftLoosePart.id)?.quantity ?? leftLoosePart.stockQuantity ?? 0)
          : 0;
        const rightLooseQty = rightLoosePart
          ? Number(stockByPartId.get(rightLoosePart.id)?.quantity ?? rightLoosePart.stockQuantity ?? 0)
          : 0;
        const leftBoxedQty = Number(left.stockEntries?.[0]?.boxedQty ?? 0);
        const rightBoxedQty = Number(right.stockEntries?.[0]?.boxedQty ?? 0);
        const leftRank = getPackageBehaviorRank({ looseQty: leftLooseQty, boxedQty: leftBoxedQty, itemCount: left.items.length });
        const rightRank = getPackageBehaviorRank({ looseQty: rightLooseQty, boxedQty: rightBoxedQty, itemCount: right.items.length });

        if (leftRank !== rightRank) {
          return leftRank - rightRank;
        }
        const leftTotalStock = leftLooseQty + leftBoxedQty;
        const rightTotalStock = rightLooseQty + rightBoxedQty;
        if (leftTotalStock !== rightTotalStock) {
          return rightTotalStock - leftTotalStock;
        }
        if (left.items.length !== right.items.length) {
          return right.items.length - left.items.length;
        }
        return left.code.localeCompare(right.code);
      });
  }, [packageSearch, packages, parts99999, stockByPartId]);

  const editingPackageRequiresApproval = useMemo(
    () => (editingPackage ? Boolean(editingPackage.isArchived || editingPackage.isActive || (editingPackage.stockEntries?.length ?? 0) > 0) : false),
    [editingPackage]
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
          <div className="inventory-part-option__main">
            <div className="inventory-part-option__code">{part.code}</div>
            <div className="inventory-part-option__name">{part.name}</div>
            <div className="inventory-part-option__models">{renderVehicleModelBadges(part.applicableModels)}</div>
          </div>
          <div className="inventory-part-option__side">
            <div className={`inventory-part-option__stockline${stockQty <= 0 ? ' inventory-part-option__stockline--zero' : ''}`}>Stock {stockQty}</div>
            {part.shelf?.trim() ? <div className="inventory-part-option__stocksub">{formatShelf(part.shelf)}</div> : null}
          </div>
          <div className="inventory-part-option__meta">
            <span className="inventory-part-option__pill">Combined {part.uniquePartId ?? part.code}</span>
            <span className="inventory-part-option__pill inventory-part-option__pill--price">
              Retail {formatMoney(Number(part.salePrice ?? 0))}
            </span>
          </div>
        </div>
      );
    },
    [stockByPartId]
  );

  const updateInventoryStockFocus = useCallback(
    (nextFocus: InventoryStockFocus) => {
      const params = new URLSearchParams(location.search);
      if (nextFocus === 'all') {
        params.delete('stockView');
        params.delete('openReorderSetup');
      } else {
        params.set('stockView', nextFocus);
        if (nextFocus !== 'missing-reorder-levels') {
          params.delete('openReorderSetup');
        }
      }
      navigate(
        {
          pathname: location.pathname,
          search: params.toString() ? `?${params.toString()}` : ''
        },
        { replace: true }
      );
    },
    [location.pathname, location.search, navigate]
  );

  const searchedStocks = useMemo(() => {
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

  const focusLowStockRows = useMemo(
    () => searchedStocks.filter((stock) => isReorderManagedLowStockStock(stock)),
    [searchedStocks]
  );

  const focusMissingReorderRows = useMemo(
    () => searchedStocks.filter((stock) => isMissingReorderLevelStock(stock)),
    [searchedStocks]
  );

  const filteredStocks = useMemo(() => {
    if (inventoryStockFocus === 'low-stock') {
      return focusLowStockRows;
    }
    if (inventoryStockFocus === 'missing-reorder-levels') {
      return focusMissingReorderRows;
    }
    return searchedStocks;
  }, [focusLowStockRows, focusMissingReorderRows, inventoryStockFocus, searchedStocks]);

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
      lowStockRows: searchedStocks.filter((stock) => isReorderManagedLowStockStock(stock)).length,
      missingReorderRows: searchedStocks.filter((stock) => isMissingReorderLevelStock(stock)).length,
      archivedRows: filteredStocks.filter((stock) => stock.part.isArchived).length,
      totalQty: filteredStocks.reduce((sum, stock) => sum + Number(stock.quantity ?? 0), 0)
    }),
    [filteredStocks, searchedStocks]
  );

  const resolveLowStockSlab = useCallback((slabs: LowStockPurchaseSlab[], quantity: number) => {
    if (slabs.length === 0) {
      return null;
    }
    const targetQty = Math.max(1, Math.trunc(Number(quantity) || 0));
    let selected = [...slabs].sort((left, right) => left.minQty - right.minQty)[0] ?? null;
    for (const slab of slabs) {
      if (slab.minQty <= targetQty) {
        selected = slab;
      }
    }
    return selected;
  }, []);

  const lowStockOrderSummary = useMemo(() => {
    const reviewedRows = lowStockOrderRows.filter((row) => row.reviewed).length;
    const totalAmount = lowStockOrderRows.reduce((sum, row) => {
      const slab = resolveLowStockSlab(row.slabs, row.orderQty);
      const unitCost = Number(slab?.unitCost ?? row.purchasePrice ?? 0);
      return sum + unitCost * row.orderQty;
    }, 0);
    return {
      totalRows: lowStockOrderRows.length,
      reviewedRows,
      pendingRows: Math.max(lowStockOrderRows.length - reviewedRows, 0),
      totalAmount
    };
  }, [lowStockOrderRows, resolveLowStockSlab]);

  const missingReorderLevelRows = useMemo<MissingReorderLevelRow[]>(
    () =>
      stocks
        .filter((stock) => isMissingReorderLevelStock(stock))
        .map((stock) => ({
          partId: stock.partId,
          code: stock.part.code,
          name: stock.part.name,
          categoryName: stock.part.category?.name ?? stock.part.categoryName ?? 'Uncategorized',
          vehicleFamilyKeys: getVehicleFamilyKeys(stock.part.applicableModels ?? []),
          quantity: Number(stock.quantity ?? 0),
          reserved: Number(stock.reserved ?? stock.part.reservedQuantity ?? 0),
          shelf: stock.shelf ?? stock.part.shelf ?? null,
          applicableModels: stock.part.applicableModels ?? [],
          reorderLevel: Number(stock.part.reorderLevel ?? 0)
        }))
        .sort((left, right) => left.code.localeCompare(right.code)),
    [stocks]
  );

  const missingReorderSummary = useMemo(() => {
    const readyRows = missingReorderLevelRows.filter((row) => Number(reorderSetupValues[row.partId] ?? 0) > 0).length;
    return {
      totalRows: missingReorderLevelRows.length,
      readyRows,
      pendingRows: Math.max(missingReorderLevelRows.length - readyRows, 0)
    };
  }, [missingReorderLevelRows, reorderSetupValues]);

  const highlightPartId = useMemo(() => new URLSearchParams(location.search).get('highlightPartId') ?? '', [location.search]);

  const reorderPresetCategoryOptions = useMemo(
    () => [
      { value: 'ALL', label: 'All Categories' },
      ...Array.from(new Set(missingReorderLevelRows.map((row) => row.categoryName)))
        .sort((left, right) => left.localeCompare(right))
        .map((categoryName) => ({
          value: categoryName,
          label: categoryName
        }))
    ],
    [missingReorderLevelRows]
  );

  const reorderPresetFamilyOptions = useMemo(() => {
    const familySet = new Set<VehicleFamilyKey>();
    missingReorderLevelRows.forEach((row) => {
      if (reorderPresetCategory !== 'ALL' && row.categoryName !== reorderPresetCategory) {
        return;
      }
      row.vehicleFamilyKeys.forEach((familyKey) => familySet.add(familyKey));
    });

    return [
      { value: 'ALL', label: 'All Vehicle Families' },
      ...Array.from(familySet)
        .sort((left, right) => getVehicleFamilyLabel(left).localeCompare(getVehicleFamilyLabel(right)))
        .map((familyKey) => ({
          value: familyKey,
          label: getVehicleFamilyLabel(familyKey)
        }))
    ];
  }, [missingReorderLevelRows, reorderPresetCategory]);

  const reorderPresetModelOptions = useMemo(() => {
    const modelSet = new Set<string>();
    missingReorderLevelRows
      .filter(
        (row) =>
          (reorderPresetCategory === 'ALL' || row.categoryName === reorderPresetCategory) &&
          (reorderPresetFamily === 'ALL' || row.vehicleFamilyKeys.includes(reorderPresetFamily))
      )
      .forEach((row) => {
        row.applicableModels.forEach((model) => {
          const trimmed = model.trim();
          if (trimmed) {
            modelSet.add(trimmed);
          }
        });
      });

    return [
      { value: 'ALL', label: 'All Models' },
      ...Array.from(modelSet)
        .sort((left, right) => left.localeCompare(right))
        .map((model) => ({ value: model, label: model }))
    ];
  }, [missingReorderLevelRows, reorderPresetCategory, reorderPresetFamily]);

  const reorderPresetTemplateOptions = useMemo(() => {
    const options = [
      { value: 'ALL', label: 'All Missing Reorder Rows' },
      { value: 'CUSTOM', label: 'Custom Filter', disabled: true }
    ];
    const categoryNames = Array.from(new Set(missingReorderLevelRows.map((row) => row.categoryName))).sort((left, right) =>
      left.localeCompare(right)
    );
    const familyKeys = Array.from(new Set(missingReorderLevelRows.flatMap((row) => row.vehicleFamilyKeys))).sort((left, right) =>
      getVehicleFamilyLabel(left).localeCompare(getVehicleFamilyLabel(right))
    );

    categoryNames.forEach((categoryName) => {
      options.push({
        value: encodeReorderTemplate({ categoryName }),
        label: `Department · ${categoryName}`
      });
    });

    familyKeys.forEach((familyKey) => {
      options.push({
        value: encodeReorderTemplate({ familyKey }),
        label: `Vehicle Family · ${getVehicleFamilyLabel(familyKey)}`
      });
    });

    categoryNames.forEach((categoryName) => {
      familyKeys.forEach((familyKey) => {
        const hasMatches = missingReorderLevelRows.some(
          (row) => row.categoryName === categoryName && row.vehicleFamilyKeys.includes(familyKey)
        );
        if (!hasMatches) {
          return;
        }
        options.push({
          value: encodeReorderTemplate({ categoryName, familyKey }),
          label: `${categoryName} · ${getVehicleFamilyLabel(familyKey)}`
        });
      });
    });

    return options;
  }, [missingReorderLevelRows]);

  const reorderPresetMatches = useMemo(
    () =>
      missingReorderLevelRows.filter(
        (row) =>
          (reorderPresetCategory === 'ALL' || row.categoryName === reorderPresetCategory) &&
          (reorderPresetFamily === 'ALL' || row.vehicleFamilyKeys.includes(reorderPresetFamily)) &&
          (reorderPresetModel === 'ALL' || row.applicableModels.includes(reorderPresetModel))
      ),
    [missingReorderLevelRows, reorderPresetCategory, reorderPresetFamily, reorderPresetModel]
  );

  const renderPurchaseSlabEditor = () => (
    <Form.List name="purchaseSlabs">
      {(fields, { add, remove }) => (
        <Card
          size="small"
          title="Purchase Slabs"
          extra={
            <Button type="link" onClick={() => add({ minQty: fields.length === 0 ? 1 : undefined })}>
              Add Slab
            </Button>
          }
        >
          <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
            MAIN Store uses these slabs to auto-pick the best unit cost when low stock purchase drafts are created.
          </Typography.Paragraph>
          {fields.length === 0 ? (
            <Typography.Text type="secondary">No slabs saved. Base purchase price will be used.</Typography.Text>
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {fields.map((field) => (
                <Card
                  key={field.key}
                  size="small"
                  title={`Slab ${field.name + 1}`}
                  extra={
                    <Button type="link" danger onClick={() => remove(field.name)}>
                      Remove
                    </Button>
                  }
                >
                  <Row gutter={12}>
                    <Col span={8}>
                      <Form.Item
                        {...field}
                        name={[field.name, 'minQty']}
                        label="Minimum Qty"
                        rules={[{ required: true, message: 'Min qty required' }]}
                      >
                        <InputNumber min={1} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item
                        {...field}
                        name={[field.name, 'unitCost']}
                        label="Unit Cost"
                        rules={[{ required: true, message: 'Unit cost required' }]}
                      >
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                    <Col span={8}>
                      <Form.Item {...field} name={[field.name, 'mrp']} label="MRP">
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    </Col>
                  </Row>
                </Card>
              ))}
            </Space>
          )}
        </Card>
      )}
    </Form.List>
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

  useEffect(() => {
    if (!selectedShopId || !highlightPartId) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightPartId}`;
    if (autoOpenedPartIdRef.current === autoOpenKey) {
      return;
    }

    const match = stocks.find((stock) => stock.partId === highlightPartId);
    if (!match) {
      return;
    }

    autoOpenedPartIdRef.current = autoOpenKey;
    void openPartHistory(match);
  }, [highlightPartId, selectedShopId, stocks]);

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
      await trackAsyncOperation('inventory.loadListing', async () => {
        const [catRes, listingRes] = await Promise.all([
          api.get<Category[]>('/inventory/categories', { params: { shopId: selectedShopId } }),
          api.get<InventoryListingResponse>('/inventory/listing', {
            params: {
              shopId: selectedShopId,
              query: deferredInventorySearch.trim() || undefined,
              includeArchived: showArchived || undefined
            }
          })
        ]);
        setCategories(catRes.data);
        setParts(listingRes.data.parts);
        setStocks(listingRes.data.stocks);
        setPageFeedback(null);
      });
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
    setCombinedAuditResult(null);
    setCombinedAuditQuery('');
    setLowStockOrderPlan(null);
    setLowStockOrderRows([]);
    setLowStockOrderFeedback(null);
    setLowStockOrderOpen(false);
    setAtlasOrderingSupplierId(undefined);
    setReorderSetupOpen(false);
    setReorderSetupFeedback(null);
    setReorderSetupValues({});
    setPackageDraftItems([]);
    setPackageChangeRequests([]);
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
    void loadPackages();
  }, [loadPackages]);

  useEffect(() => {
    void loadPackageChangeRequests();
  }, [loadPackageChangeRequests]);

  useEffect(() => {
    if (!canViewPackagesTab && activeInventoryTab === 'packages') {
      setActiveInventoryTab('stock');
    }
  }, [activeInventoryTab, canViewPackagesTab]);

  useEffect(() => {
    void loadAhlImportHistory();
  }, [loadAhlImportHistory]);

  useEffect(() => {
    if (bulkToolsOpen && isMainStoreMaster && isSystemAdmin) {
      void loadCombinedAudit();
    }
  }, [bulkToolsOpen, isMainStoreMaster, isSystemAdmin, loadCombinedAudit]);

  useEffect(() => {
    if (!lowStockOrderOpen) {
      return;
    }
    void loadLowStockOrderPlan();
  }, [lowStockOrderOpen, loadLowStockOrderPlan]);

  useEffect(() => {
    if (!reorderSetupOpen) {
      return;
    }

    setReorderSetupFeedback(null);
    setReorderPresetCategory('ALL');
    setReorderPresetModel('ALL');
    setReorderPresetValue(1);
    setReorderSetupValues(
      Object.fromEntries(missingReorderLevelRows.map((row) => [row.partId, Math.max(1, Number(row.reorderLevel ?? 0) || 1)]))
    );
  }, [missingReorderLevelRows, reorderSetupOpen]);

  const updateLowStockOrderRow = useCallback(
    (partId: string, patch: Partial<{ orderQty: number; reviewed: boolean }>) => {
      setLowStockOrderRows((current) =>
        current.map((row) => {
          if (row.partId !== partId) {
            return row;
          }

          const nextQty = patch.orderQty ?? row.orderQty;
          return {
            ...row,
            ...patch,
            orderQty: Math.max(1, Math.trunc(Number(nextQty) || 0))
          };
        })
      );
    },
    []
  );

  const submitLowStockOrder = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }

    if (lowStockOrderRows.length === 0) {
      const detail =
        'No reorderable low stock rows are available. Set reorder levels first, then reopen the reorder desk.';
      setLowStockOrderFeedback({ type: 'error', message: detail });
      message.warning(detail);
      return;
    }

    if (lowStockOrderRows.some((row) => !row.reviewed)) {
      const detail = 'Review every low stock line before creating the order.';
      setLowStockOrderFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    try {
      setLowStockOrderSubmitting(true);
      const response = await api.post<{ createdOrders: Array<{ orderNo: string; supplier: { code: string; name: string } }> }>(
        '/purchases/orders/from-low-stock',
        {
          shopId: selectedShopId,
          atlasSupplierId: atlasOrderingSupplierId,
          items: lowStockOrderRows.map((row) => ({
            partId: row.partId,
            quantity: row.orderQty,
            reviewed: row.reviewed
          }))
        }
      );
      const orderLabel = response.data.createdOrders.map((order) => `${order.orderNo} (${order.supplier.code})`).join(', ');
      setLowStockOrderFeedback({
        type: 'success',
        message: orderLabel ? `Draft order created: ${orderLabel}` : 'Draft low stock order created successfully.'
      });
      message.success('Low stock order drafts created');
      setLowStockOrderOpen(false);
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create low stock order');
      setLowStockOrderFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setLowStockOrderSubmitting(false);
    }
  }, [atlasOrderingSupplierId, load, lowStockOrderRows, selectedShopId]);

  const saveMissingReorderLevels = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }

    const items = missingReorderLevelRows
      .map((row) => ({
        partId: row.partId,
        reorderLevel: Math.max(0, Math.trunc(Number(reorderSetupValues[row.partId] ?? 0) || 0))
      }))
      .filter((row) => row.reorderLevel > 0);

    if (!items.length) {
      const detail = 'Set at least one reorder level before saving.';
      setReorderSetupFeedback({ type: 'error', message: detail });
      message.warning(detail);
      return;
    }

    try {
      setReorderSetupSubmitting(true);
      const response = await api.patch<{ updatedCount: number }>('/inventory/parts/reorder-levels/bulk', {
        shopId: selectedShopId,
        items
      });
      const updatedCount = Number(response.data.updatedCount ?? items.length);
      setReorderSetupFeedback({
        type: 'success',
        message: `${updatedCount} reorder level${updatedCount === 1 ? '' : 's'} updated successfully.`
      });
      message.success('Reorder levels updated');
      await load();
      setReorderSetupOpen(false);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update reorder levels');
      setReorderSetupFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setReorderSetupSubmitting(false);
    }
  }, [load, missingReorderLevelRows, reorderSetupValues, selectedShopId]);

  const applyMissingReorderPreset = useCallback(() => {
    const normalizedValue = Math.max(0, Math.trunc(Number(reorderPresetValue ?? 0) || 0));
    if (normalizedValue <= 0) {
      const detail = 'Set a reorder level greater than 0 before applying the preset.';
      setReorderSetupFeedback({ type: 'error', message: detail });
      message.warning(detail);
      return;
    }

    if (!reorderPresetMatches.length) {
      const detail = 'No rows match the selected category/model preset.';
      setReorderSetupFeedback({ type: 'error', message: detail });
      message.warning(detail);
      return;
    }

    setReorderSetupValues((current) => {
      const next = { ...current };
      reorderPresetMatches.forEach((row) => {
        next[row.partId] = normalizedValue;
      });
      return next;
    });
    const detail = `Applied reorder level ${normalizedValue} to ${reorderPresetMatches.length} matching row${reorderPresetMatches.length === 1 ? '' : 's'}.`;
    setReorderSetupFeedback({ type: 'success', message: detail });
    message.success(detail);
  }, [reorderPresetMatches, reorderPresetValue]);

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
    if (!selectedShopId || !isMainStoreMaster) {
      message.error('Open Inventory in MAIN Store to publish the combined catalog.');
      return;
    }
    if (combinedTargetShopIds.length === 0) { message.error('Select at least one target shop.'); return; }
    setSyncLoading(true);
    setSyncResult(null);
    setSyncElapsedMs(0);
    const startedAt = Date.now();
    syncTimerRef.current = setInterval(() => setSyncElapsedMs(Date.now() - startedAt), 100);
    try {
      const result = await api.post<typeof syncResult>('/inventory/parts/combined-publish', {
        shopId: selectedShopId,
        targetShopIds: combinedTargetShopIds
      });
      setSyncResult(result.data);
      void loadCombinedAudit();
      message.success(
        `Combined publish complete — ${result.data?.partsCreated ?? 0} created, ${result.data?.partsUpdated ?? 0} linked or updated.`
      );
    } catch (err) {
      message.error(getApiErrorMessage(err));
    } finally {
      if (syncTimerRef.current) { clearInterval(syncTimerRef.current); syncTimerRef.current = null; }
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
            {isMainStoreMaster
              ? 'MAIN Store manages the product master for all shops. Use product setup and combined tools here, then feed branch stock through demand and dispatch.'
              : 'Use this shop for stock visibility, stock adjustments, scrap, and inter-shop demand. Product master stays managed from MAIN Store.'}
          </Typography.Paragraph>
        </div>
        <Space wrap>
          {canManagePartCategories ? (
            <Button type="primary" onClick={() => setCategorySetupOpen(true)}>
              Part Category Setup
            </Button>
          ) : null}
          {canManageProductMaster ? <Button onClick={() => setPartSetupOpen(true)}>Open Part Setup</Button> : null}
          {canManageProductMaster ? <Button onClick={() => setBulkToolsOpen(true)}>Open Bulk Tools</Button> : null}
          {canManageInventory ? <Button onClick={() => setScrapDeskOpen(true)}>Open Scrap Desk</Button> : null}
        </Space>
      </div>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Modal
        open={categorySetupOpen}
        title="Part Category"
        width={860}
        className="inventory-category-modal"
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
            <Typography.Paragraph type="secondary" className="inventory-category-note">
              Keep category names clean and stable so reporting, reorder presets, and stock-ledger grouping stay consistent across all shops.
            </Typography.Paragraph>
            <div className="inventory-category-layout">
              <Card size="small" title="Category Basics" className="inventory-panel-card inventory-panel-card--accent inventory-category-panel">
                <Form.Item name="name" label="Category Name" rules={[{ required: true }]}>
                  <Input onChange={(event) => categoryForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Card>
              <Card size="small" title="Description & Usage" className="inventory-panel-card inventory-category-panel">
                <Form.Item name="description" label="Description">
                  <Input.TextArea
                    rows={5}
                    onChange={(event) => categoryForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
              </Card>
            </div>
            <div className="inventory-category-submit">
              <Button htmlType="submit" type="primary">
                Add Category
              </Button>
            </div>
          </Form>
        ) : (
          <Alert
            type="info"
            showIcon
            message={isMainStoreMaster ? 'System Admin approval required' : 'Product categories stay in MAIN Store'}
            description={
              isMainStoreMaster
                ? 'Ask System Admin to approve and record new part categories.'
                : 'Use MAIN Store for category management so the same catalog structure stays available for all shops.'
            }
          />
        )}
      </Modal>
      <Modal
        open={partSetupOpen}
        title="Part Setup"
        footer={null}
        width={1180}
        onCancel={() => setPartSetupOpen(false)}
        destroyOnHidden={false}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {canManageProductMaster ? (
            <Card title="Update Existing Part" className="inventory-panel-card inventory-panel-card--accent">
              <Form
                form={updatePartForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setUpdatePartFeedback(null);
                    const { partId, uniquePartId, ...payload } = values;
                    const normalizedUniquePartId =
                      typeof uniquePartId === 'string' && uniquePartId.trim()
                        ? uniquePartId.trim()
                        : undefined;
                    await api.put(`/inventory/parts/${partId}`, {
                      ...payload,
                      ...(normalizedUniquePartId ? { uniquePartId: normalizedUniquePartId } : {}),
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
                        uniquePartId: selected.uniquePartId ?? selected.code,
                        name: selected.name,
                        purchasePrice: Number(selected.purchasePrice),
                        salePrice: Number(selected.salePrice),
                        wholesalePrice: Number(selected.wholesalePrice ?? selected.salePrice),
                        reorderLevel: selected.reorderLevel,
                        shelf: selected.shelf ?? '',
                        purchaseSlabs: (selected.purchaseSlabs ?? []).map((slab) => ({
                          minQty: Number(slab.minQty),
                          unitCost: Number(slab.unitCost),
                          mrp: slab.mrp == null ? undefined : Number(slab.mrp)
                        })),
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
                      <Tag color="gold">Combined {selectedUpdatePart.uniquePartId ?? selectedUpdatePart.code}</Tag>
                      <Tag color="blue">Retail {formatMoney(Number(selectedUpdatePart.salePrice ?? 0))}</Tag>
                      {supportsWholesalePricing ? (
                        <Tag color="purple">Wholesale {formatMoney(Number(selectedUpdatePart.wholesalePrice ?? selectedUpdatePart.salePrice ?? 0))}</Tag>
                      ) : null}
                      {selectedUpdatePart.shelf?.trim() ? <Tag color="geekblue">Shelf {formatShelf(selectedUpdatePart.shelf)}</Tag> : null}
                    </Space>
                  </div>
                ) : null}
                <Row gutter={12}>
                  <Col span={isMainStoreMaster && isSystemAdmin ? 5 : 6}>
                    <Form.Item name="code" label="Part Code">
                      <Input disabled />
                    </Form.Item>
                  </Col>
                  {isMainStoreMaster && isSystemAdmin ? (
                    <Col span={5}>
                      <Form.Item
                        name="uniquePartId"
                        label="Combined Part ID"
                        tooltip="MAIN controls the shared identity used to link the same part across shops."
                      >
                        <Input
                          placeholder="Defaults to Part Code"
                          onChange={(event) => updatePartForm.setFieldsValue({ uniquePartId: toUppercaseValue(event.target.value) })}
                        />
                      </Form.Item>
                    </Col>
                  ) : null}
                  <Col span={isMainStoreMaster && isSystemAdmin ? 4 : 6}>
                    <Form.Item name="name" label="Part Name" rules={[{ required: true }]}>
                      <Input onChange={(event) => updatePartForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col span={isMainStoreMaster && isSystemAdmin ? 5 : 6}>
                    <Form.Item name="reorderLevel" label="Reorder Level">
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col span={isMainStoreMaster && isSystemAdmin ? 5 : 6}>
                    <Form.Item name="shelf" label="Shelf">
                      <Input
                        placeholder="Use | for multiple shelves, e.g. A-01 | B-03"
                        onChange={(event) => updatePartForm.setFieldsValue({ shelf: toUppercaseValue(event.target.value) })}
                      />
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
                      <Input onChange={(event) => updatePartForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                </Row>
                {renderPurchaseSlabEditor()}
                <Button type="primary" htmlType="submit">
                  Update Part
                </Button>
              </Form>
            </Card>
          ) : null}

          {canManageProductMaster ? (
            <Card title="Part Master" className="inventory-panel-card">
              <Form
                form={partForm}
                  layout="vertical"
                  onFinish={async (values) => {
                    try {
                      setCreatePartFeedback(null);
                      const { uniquePartId, ...payload } = values;
                      const normalizedUniquePartId =
                        typeof uniquePartId === 'string' && uniquePartId.trim()
                          ? uniquePartId.trim()
                          : undefined;
                      await api.post('/inventory/parts', {
                        ...payload,
                        ...(normalizedUniquePartId ? { uniquePartId: normalizedUniquePartId } : {}),
                        ...(isMainStoreMaster ? { masterSyncFields: [masterSyncField] } : {}),
                        applicableModels: payload.applicableModels ?? [],
                        warrantyApplicable: true,
                        warrantyMonths: Math.max(Number(payload.warrantyMonths ?? 3), 3),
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
                <Col span={isMainStoreMaster && isSystemAdmin ? 6 : 8}>
                  <Form.Item name="categoryId" label="Category" rules={[{ required: true }]}>
                    <Select
                      options={sortByText(categories, (category) => category.name).map((category) => ({
                        label: category.name,
                        value: category.id
                      }))}
                    />
                  </Form.Item>
                </Col>
                <Col span={isMainStoreMaster && isSystemAdmin ? 6 : 8}>
                  <Form.Item name="code" label="Part Code" rules={[{ required: true }]}>
                    <Input onChange={(event) => partForm.setFieldsValue({ code: toUppercaseValue(event.target.value) })} />
                  </Form.Item>
                </Col>
                {isMainStoreMaster && isSystemAdmin ? (
                  <Col span={6}>
                    <Form.Item
                      name="uniquePartId"
                      label="Combined Part ID"
                      tooltip="MAIN controls the shared identity used to push the same part to linked shops."
                    >
                      <Input
                        placeholder="Defaults to Part Code"
                        onChange={(event) => partForm.setFieldsValue({ uniquePartId: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                ) : null}
                <Col span={isMainStoreMaster && isSystemAdmin ? 6 : 8}>
                  <Form.Item name="name" label="Part Name" rules={[{ required: true }]}>
                    <Input onChange={(event) => partForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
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
                    <Input
                      placeholder="Use | for multiple shelves, e.g. A-01 | B-03"
                      onChange={(event) => partForm.setFieldsValue({ shelf: toUppercaseValue(event.target.value) })}
                    />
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
                        onChange={(event) => partForm.setFieldsValue({ openingStockNote: toUppercaseValue(event.target.value) })}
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
                    <Input onChange={(event) => partForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })} />
                  </Form.Item>
                </Col>
              </Row>
              {renderPurchaseSlabEditor()}
                <Button type="primary" htmlType="submit">
                  Save Part
                </Button>
              </Form>
            </Card>
          ) : (
            <Alert
              type="info"
              showIcon
              message="Product master stays in MAIN Store"
              description="Use MAIN for part creation, price changes, bulk tools, and combined publishing. This shop stays on stock operations and inter-shop demand."
            />
          )}
        </Space>
      </Modal>
      <Modal
        open={reorderSetupOpen}
        title="Missing Reorder Levels"
        width={1100}
        onCancel={() => {
          if (!reorderSetupSubmitting) {
            setReorderSetupOpen(false);
          }
        }}
        destroyOnHidden
        okText="Save Reorder Levels"
        confirmLoading={reorderSetupSubmitting}
        okButtonProps={{
          disabled:
            reorderSetupSubmitting ||
            missingReorderLevelRows.length === 0 ||
            missingReorderLevelRows.every((row) => Number(reorderSetupValues[row.partId] ?? 0) <= 0)
        }}
        onOk={() => void saveMissingReorderLevels()}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {reorderSetupFeedback ? <Alert type={reorderSetupFeedback.type} showIcon message={reorderSetupFeedback.message} /> : null}
          <Alert
            type="info"
            showIcon
            message="Zero-stock products without reorder levels are hidden from reorder-managed alerts"
            description="Set a practical reorder level here so these lines start appearing in low stock reporting, reminders, and the reorder desk."
          />
          <div className="inventory-stock-summary">
            <div className="inventory-stock-summary__item">
              <span>Rows</span>
              <strong>{missingReorderSummary.totalRows}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Ready</span>
              <strong>{missingReorderSummary.readyRows}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Pending</span>
              <strong>{missingReorderSummary.pendingRows}</strong>
            </div>
          </div>
          {missingReorderLevelRows.length ? (
            <div className="inventory-reorder-preset-bar">
              <div className="inventory-reorder-preset-bar__copy">
                <Typography.Text strong>Bulk preset</Typography.Text>
                <Typography.Text type="secondary">
                  Apply one reorder level to a department, vehicle family, or one focused template before saving.
                </Typography.Text>
              </div>
              <Select
                value={reorderPresetTemplate}
                options={reorderPresetTemplateOptions}
                onChange={(value) => {
                  setReorderPresetTemplate(value);
                  if (value === 'ALL') {
                    setReorderPresetCategory('ALL');
                    setReorderPresetFamily('ALL');
                    setReorderPresetModel('ALL');
                    return;
                  }

                  try {
                    const parsed = JSON.parse(value) as { categoryName?: string; familyKey?: VehicleFamilyKey };
                    setReorderPresetCategory(parsed.categoryName ?? 'ALL');
                    setReorderPresetFamily(parsed.familyKey ?? 'ALL');
                    setReorderPresetModel('ALL');
                  } catch {
                    setReorderPresetCategory('ALL');
                    setReorderPresetFamily('ALL');
                    setReorderPresetModel('ALL');
                  }
                }}
                style={{ width: 260 }}
              />
              <Select
                value={reorderPresetCategory}
                options={reorderPresetCategoryOptions}
                onChange={(value) => {
                  setReorderPresetTemplate('CUSTOM');
                  setReorderPresetCategory(value);
                  setReorderPresetFamily('ALL');
                  setReorderPresetModel('ALL');
                }}
                style={{ width: 220 }}
              />
              <Select
                value={reorderPresetFamily}
                options={reorderPresetFamilyOptions}
                onChange={(value) => {
                  setReorderPresetTemplate('CUSTOM');
                  setReorderPresetFamily(value);
                  setReorderPresetModel('ALL');
                }}
                style={{ width: 220 }}
              />
              <Select
                value={reorderPresetModel}
                options={reorderPresetModelOptions}
                onChange={(value) => {
                  setReorderPresetTemplate('CUSTOM');
                  setReorderPresetModel(value);
                }}
                style={{ width: 220 }}
              />
              <InputNumber
                min={1}
                value={reorderPresetValue}
                onChange={(value) => setReorderPresetValue(Math.max(1, Math.trunc(Number(value ?? 1) || 1)))}
                style={{ width: 140 }}
              />
              <Button onClick={applyMissingReorderPreset} disabled={!reorderPresetMatches.length}>
                Apply to {reorderPresetMatches.length} Row{reorderPresetMatches.length === 1 ? '' : 's'}
              </Button>
            </div>
          ) : null}
          {!missingReorderLevelRows.length ? (
            <Alert
              type="success"
              showIcon
              message="All zero-stock items already have reorder levels"
              description="There is nothing missing for this shop right now."
            />
          ) : null}
          <Table
            rowKey="partId"
            dataSource={missingReorderLevelRows}
            pagination={{ pageSize: 10 }}
            scroll={{ x: 'max-content', y: 420 }}
            locale={{ emptyText: 'No zero-stock lines are missing reorder levels for this shop.' }}
            columns={[
              { title: 'Code', dataIndex: 'code', width: 150 },
              { title: 'Part', dataIndex: 'name', width: 260 },
              { title: 'Category', dataIndex: 'categoryName', width: 180 },
              {
                title: 'Vehicle Family',
                width: 200,
                render: (_, row) => row.vehicleFamilyKeys.map((familyKey) => getVehicleFamilyLabel(familyKey)).join(', ')
              },
              {
                title: 'Models',
                width: 220,
                render: (_, row) => formatApplicableModels(row.applicableModels)
              },
              {
                title: 'Shelf',
                width: 160,
                render: (_, row) => formatShelf(row.shelf)
              },
              { title: 'On Hand', dataIndex: 'quantity', width: 90 },
              { title: 'Reserved', dataIndex: 'reserved', width: 90 },
              {
                title: 'Reorder Level',
                width: 150,
                render: (_, row) => (
                  <InputNumber
                    min={0}
                    value={reorderSetupValues[row.partId] ?? 0}
                    onChange={(value) =>
                      setReorderSetupValues((current) => ({
                        ...current,
                        [row.partId]: Math.max(0, Math.trunc(Number(value ?? 0) || 0))
                      }))
                    }
                    style={{ width: '100%' }}
                  />
                )
              }
            ]}
          />
        </Space>
      </Modal>
      <Modal
        open={reorderForecastOpen}
        title="Forecasted Reorder Planning"
        width={1220}
        onCancel={() => setReorderForecastOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {reorderForecastFeedback ? <Alert type={reorderForecastFeedback.type} showIcon message={reorderForecastFeedback.message} /> : null}
          <Alert
            type="info"
            showIcon
            message="Forecast uses real outbound movement, not just static low stock"
            description={`Demand is built from sale, service, and transfer-out movement over the last ${reorderForecastLookbackDays} days. Suggested order refills the next ${reorderForecastCoverageDays} days and then leaves the saved reorder level as the safety floor.`}
          />
          <Form layout="vertical">
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item label="Demand Lookback (Days)">
                  <InputNumber
                    min={7}
                    max={180}
                    value={reorderForecastLookbackDays}
                    onChange={(value) =>
                      setReorderForecastLookbackDays(Math.max(7, Math.min(180, Math.trunc(Number(value ?? 30) || 30))))
                    }
                    style={{ width: '100%' }}
                  />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item label="Coverage Target (Days)">
                  <InputNumber
                    min={7}
                    max={120}
                    value={reorderForecastCoverageDays}
                    onChange={(value) =>
                      setReorderForecastCoverageDays(Math.max(7, Math.min(120, Math.trunc(Number(value ?? 30) || 30))))
                    }
                    style={{ width: '100%' }}
                  />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item label="Refresh">
                  <Button loading={reorderForecastLoading} onClick={() => void loadReorderForecast()} style={{ width: '100%' }}>
                    Refresh Forecast
                  </Button>
                </Form.Item>
              </Col>
            </Row>
          </Form>
          <div className="inventory-stock-summary">
            <div className="inventory-stock-summary__item">
              <span>Tracked Parts</span>
              <strong>{reorderForecastData?.summary.trackedRows ?? 0}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Actionable</span>
              <strong>{reorderForecastData?.summary.actionableRows ?? 0}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Due Now</span>
              <strong>{reorderForecastData?.summary.dueNowRows ?? 0}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Plan Now</span>
              <strong>{reorderForecastData?.summary.planNowRows ?? 0}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Suggested Units</span>
              <strong>{reorderForecastData?.summary.totalSuggestedOrderQty ?? 0}</strong>
            </div>
          </div>
          <Table
            rowKey="partId"
            loading={reorderForecastLoading}
            dataSource={reorderForecastData?.rows ?? []}
            pagination={{ pageSize: 10 }}
            scroll={{ x: 'max-content', y: 430 }}
            locale={{ emptyText: 'No forecasted reorder risk rows found for this shop.' }}
            columns={[
              { title: 'Code', dataIndex: 'code', width: 140 },
              { title: 'Part', dataIndex: 'name', width: 250 },
              { title: 'Category', dataIndex: 'categoryName', width: 170 },
              {
                title: 'State',
                width: 110,
                render: (_, row: ReorderForecastRow) => (
                  <Tag color={row.state === 'DUE_NOW' ? 'red' : 'gold'}>{row.state === 'DUE_NOW' ? 'Due Now' : 'Plan Now'}</Tag>
                )
              },
              { title: 'Current', dataIndex: 'currentQty', width: 90 },
              { title: 'Reserved', dataIndex: 'reservedQty', width: 90 },
              { title: 'Reorder', dataIndex: 'reorderLevel', width: 90 },
              {
                title: `Demand (${reorderForecastData?.lookbackDays ?? reorderForecastLookbackDays}d)`,
                dataIndex: 'lookbackDemandQty',
                width: 120
              },
              {
                title: 'Demand Split',
                width: 190,
                render: (_, row: ReorderForecastRow) => `S ${row.salesDemandQty} · SV ${row.serviceDemandQty} · T ${row.transferDemandQty}`
              },
              {
                title: 'Avg / Day',
                width: 110,
                render: (_, row: ReorderForecastRow) => row.avgDailyDemand.toFixed(2)
              },
              {
                title: 'Days Cover',
                width: 110,
                render: (_, row: ReorderForecastRow) => (row.daysOfCover == null ? 'No demand' : row.daysOfCover.toFixed(1))
              },
              {
                title: `Projected ${reorderForecastData?.coverageDays ?? reorderForecastCoverageDays}d Demand`,
                width: 170,
                render: (_, row: ReorderForecastRow) => row.projectedDemandQty
              },
              {
                title: 'Projected Balance',
                width: 140,
                render: (_, row: ReorderForecastRow) => row.projectedBalance
              },
              {
                title: 'Suggested Order',
                width: 140,
                render: (_, row: ReorderForecastRow) => <strong>{row.suggestedOrderQty}</strong>
              },
              {
                title: 'Last Demand',
                width: 170,
                render: (_, row: ReorderForecastRow) => formatDateTime(row.lastDemandAt)
              },
              {
                title: 'Actions',
                width: 140,
                render: (_, row: ReorderForecastRow) => (
                  <Button
                    size="small"
                    disabled={!stockRecordByPartId.has(row.partId)}
                    onClick={() => {
                      const stockRecord = stockRecordByPartId.get(row.partId);
                      if (stockRecord) {
                        void openPartHistory(stockRecord);
                      }
                    }}
                  >
                    View Detail
                  </Button>
                )
              }
            ]}
          />
        </Space>
      </Modal>
      <Modal
        open={lowStockOrderOpen}
        title="Low Stock Reorder Desk"
        width={1180}
        onCancel={() => {
          if (!lowStockOrderSubmitting) {
            setLowStockOrderOpen(false);
          }
        }}
        destroyOnHidden
        okText="Create Draft Orders"
        confirmLoading={lowStockOrderSubmitting}
        okButtonProps={{
          disabled:
            lowStockOrderLoading ||
            lowStockOrderRows.length === 0 ||
            lowStockOrderRows.some((row) => !row.reviewed)
        }}
        onOk={() => void submitLowStockOrder()}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {lowStockOrderFeedback ? <Alert type={lowStockOrderFeedback.type} showIcon message={lowStockOrderFeedback.message} /> : null}
          <Alert
            type="info"
            showIcon
            message="Every low stock line must be reviewed before the order is created"
            description="Default quantity is the reorder level. Edit the quantity line by line, then tick Reviewed so nothing gets missed. Atlas Honda rows will automatically use the best available slab price for the quantity you choose."
          />
          <div className="inventory-stock-summary">
            <div className="inventory-stock-summary__item">
              <span>Rows</span>
              <strong>{lowStockOrderSummary.totalRows}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Reviewed</span>
              <strong>{lowStockOrderSummary.reviewedRows}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Pending Review</span>
              <strong>{lowStockOrderSummary.pendingRows}</strong>
            </div>
            <div className="inventory-stock-summary__item">
              <span>Draft Total</span>
              <strong>{lowStockOrderSummary.totalAmount.toFixed(2)}</strong>
            </div>
          </div>

          {(lowStockOrderPlan?.suppliers.atlasHonda.length ?? 0) > 0 ? (
            <Form layout="vertical">
              <Form.Item label="Atlas Honda Ordering Account">
                <Select
                  value={atlasOrderingSupplierId}
                  onChange={(value) => setAtlasOrderingSupplierId(value)}
                  options={(lowStockOrderPlan?.suppliers.atlasHonda ?? []).map((supplier) => ({
                    value: supplier.id,
                    label: `${supplier.code} - ${supplier.name}`
                  }))}
                />
              </Form.Item>
            </Form>
          ) : null}

          {!lowStockOrderLoading && lowStockOrderRows.length === 0 ? (
            <Alert
              type="warning"
              showIcon
              message="Nothing is ready for draft ordering right now"
              description="This desk only uses rows where REORDER LEVEL is greater than 0 and current stock is at or below that level."
            />
          ) : null}

          <Table
            rowKey="partId"
            loading={lowStockOrderLoading}
            dataSource={lowStockOrderRows}
            pagination={{ pageSize: 10 }}
            scroll={{ x: 'max-content', y: 420 }}
            locale={{ emptyText: 'No reorderable low stock rows found for this shop.' }}
            columns={[
              {
                title: 'Reviewed',
                width: 110,
                render: (_, row) => (
                  <Checkbox checked={row.reviewed} onChange={(event) => updateLowStockOrderRow(row.partId, { reviewed: event.target.checked })}>
                    Done
                  </Checkbox>
                )
              },
              { title: 'Code', dataIndex: 'code', width: 150 },
              { title: 'Part', dataIndex: 'name', width: 260 },
              {
                title: 'Vendor',
                width: 140,
                render: (_, row) => <Tag color={row.vendorType === 'ATLAS_HONDA' ? 'blue' : 'green'}>{row.vendorType === 'ATLAS_HONDA' ? 'Atlas Honda' : 'Market'}</Tag>
              },
              { title: 'Stock', dataIndex: 'currentQty', width: 80 },
              { title: 'Reserved', dataIndex: 'reservedQty', width: 90 },
              { title: 'Reorder', dataIndex: 'reorderLevel', width: 90 },
              {
                title: 'Order Qty',
                width: 120,
                render: (_, row) => (
                  <InputNumber
                    min={Math.max(1, row.reorderLevel)}
                    value={row.orderQty}
                    onChange={(value) => updateLowStockOrderRow(row.partId, { orderQty: Number(value ?? row.orderQty) })}
                    style={{ width: '100%' }}
                  />
                )
              },
              {
                title: 'Applied Slab',
                width: 170,
                render: (_, row) => {
                  const slab = resolveLowStockSlab(row.slabs, row.orderQty);
                  return slab ? `Min ${slab.minQty}` : 'Base Cost';
                }
              },
              {
                title: 'Unit Cost',
                width: 120,
                render: (_, row) => {
                  const slab = resolveLowStockSlab(row.slabs, row.orderQty);
                  return Number(slab?.unitCost ?? row.purchasePrice ?? 0).toFixed(2);
                }
              },
              {
                title: 'Line Total',
                width: 130,
                render: (_, row) => {
                  const slab = resolveLowStockSlab(row.slabs, row.orderQty);
                  const unitCost = Number(slab?.unitCost ?? row.purchasePrice ?? 0);
                  return (unitCost * row.orderQty).toFixed(2);
                }
              }
            ]}
          />
        </Space>
      </Modal>

      <Modal
        open={bulkToolsOpen}
        title="Bulk Inventory Tools"
        footer={null}
        width={980}
        onCancel={() => setBulkToolsOpen(false)}
        destroyOnHidden={false}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {canManageProductMaster ? (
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

          {canManageProductMaster ? (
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

          {isSystemAdmin && isMainStoreMaster ? (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card
                title="Combined Catalog"
                className="inventory-panel-card"
                extra={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    Publish MAIN parts to selected shops once, then let Combined Part ID drive fast cross-shop updates
                  </Typography.Text>
                }
              >
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <Alert
                    type="info"
                    showIcon
                    message="Main Store Combined publisher"
                    description="This is the one-time link step. It creates missing parts in selected shops and assigns the same Combined Part ID everywhere. After that, price or name updates from MAIN can fan out directly to linked shops without rerunning a full mirror."
                  />
                  <Row gutter={16}>
                    <Col xs={24} md={8}>
                      <div style={{ marginBottom: 6, fontWeight: 600 }}>Source</div>
                      <Input
                        readOnly
                        value={selectedShop ? `${selectedShop.code} — ${selectedShop.name}` : 'MAIN Store required'}
                      />
                    </Col>
                    <Col xs={24} md={16}>
                      <div style={{ marginBottom: 6, fontWeight: 600 }}>Target Shops</div>
                      <Select
                        mode="multiple"
                        style={{ width: '100%' }}
                        placeholder="Select one or more target shops"
                        value={combinedTargetShopIds}
                        onChange={(vals) => { setCombinedTargetShopIds(vals); setSyncResult(null); }}
                        options={shops
                          .filter((s) => s.id !== selectedShopId)
                          .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
                        disabled={!selectedShopId || !isMainStoreMaster}
                      />
                    </Col>
                  </Row>

                  {syncResult ? (
                    <Alert
                      type="success"
                      showIcon
                      message={`Combined publish complete — ${syncResult.targetShops.join(', ')}`}
                      description={
                        <Space direction="vertical" size={2}>
                          <span>Source parts: <strong>{syncResult.totalSourceParts}</strong> &nbsp;|&nbsp; MAIN backfilled: <strong>{syncResult.sourceBackfilled}</strong></span>
                          <span>Parts created: <strong>{syncResult.partsCreated}</strong> &nbsp;|&nbsp; Parts linked / updated: <strong>{syncResult.partsUpdated}</strong></span>
                          <span>Stock records initialised: <strong>{syncResult.stocksInitialized}</strong> &nbsp;|&nbsp; Categories created: <strong>{syncResult.categoriesCreated}</strong></span>
                        </Space>
                      }
                    />
                  ) : null}

                  <Space direction="vertical" size={4}>
                    <Popconfirm
                      title="Publish Combined Catalog"
                      description={
                        <Space direction="vertical" size={2}>
                          <span>This will publish MAIN parts into {combinedTargetShopIds.length} target shop(s).</span>
                          <span>Existing linked parts will be updated by Combined Part ID. Quantities are never modified.</span>
                        </Space>
                      }
                      onConfirm={() => void runCatalogSync()}
                      okText="Yes, Publish"
                      cancelText="Cancel"
                      disabled={!selectedShopId || !isMainStoreMaster || combinedTargetShopIds.length === 0 || syncLoading}
                    >
                      <Button
                        type="primary"
                        loading={syncLoading}
                        disabled={!selectedShopId || !isMainStoreMaster || combinedTargetShopIds.length === 0}
                      >
                        {syncLoading ? `Publishing… (${syncElapsedMs} ms)` : `Publish to ${combinedTargetShopIds.length || '?'} Shop(s)`}
                      </Button>
                    </Popconfirm>
                    {syncLoading && (
                      <span style={{ fontSize: 12, color: '#888' }}>
                        Linking combined parts — please keep this window open.
                      </span>
                    )}
                  </Space>
                </Space>
              </Card>

              <Card
                title="Combined Link Audit"
                className="inventory-panel-card"
                extra={<Typography.Text type="secondary">Search MAIN parts and inspect their linked shops</Typography.Text>}
              >
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <Row gutter={12}>
                    <Col xs={24} md={16}>
                      <Input.Search
                        allowClear
                        placeholder="Search by Combined Part ID, part code, or part name"
                        value={combinedAuditQuery}
                        onChange={(event) => setCombinedAuditQuery(event.target.value)}
                        onSearch={(value) => void loadCombinedAudit(value)}
                      />
                    </Col>
                    <Col xs={24} md={8}>
                      <Button block onClick={() => void loadCombinedAudit()} loading={combinedAuditLoading}>
                        Refresh Audit
                      </Button>
                    </Col>
                  </Row>

                  <div className="inventory-stock-summary">
                    <div className="inventory-stock-summary__item">
                      <span>Groups</span>
                      <strong>{combinedAuditResult?.totalGroups ?? 0}</strong>
                    </div>
                    <div className="inventory-stock-summary__item">
                      <span>With Price Drift</span>
                      <strong>{combinedAuditResult?.groups.filter((group) => group.priceMismatch).length ?? 0}</strong>
                    </div>
                    <div className="inventory-stock-summary__item">
                      <span>With Name Drift</span>
                      <strong>{combinedAuditResult?.groups.filter((group) => group.nameMismatch).length ?? 0}</strong>
                    </div>
                    <div className="inventory-stock-summary__item">
                      <span>Linked Rows</span>
                      <strong>{combinedAuditResult?.groups.reduce((sum, group) => sum + group.rows.length, 0) ?? 0}</strong>
                    </div>
                  </div>

                  <Table
                    rowKey="uniquePartId"
                    size="small"
                    loading={combinedAuditLoading}
                    dataSource={combinedAuditResult?.groups ?? []}
                    pagination={{ pageSize: 8 }}
                    expandable={{
                      expandedRowRender: (group: CombinedAuditGroup) => (
                        <Table
                          rowKey="partId"
                          size="small"
                          pagination={false}
                          dataSource={group.rows}
                          columns={[
                            {
                              title: 'Shop',
                              render: (_, row: CombinedAuditRow) => (
                                <Space wrap size={6}>
                                  <Tag color={row.isSource ? 'gold' : 'blue'}>{row.shopCode}</Tag>
                                  <Typography.Text strong>{row.shopName}</Typography.Text>
                                  {row.isSource ? <Tag color="green">Source</Tag> : null}
                                </Space>
                              )
                            },
                            {
                              title: 'Part',
                              render: (_, row: CombinedAuditRow) => (
                                <Space direction="vertical" size={0}>
                                  <Typography.Text strong>{row.code}</Typography.Text>
                                  <Typography.Text>{row.name}</Typography.Text>
                                </Space>
                              )
                            },
                            { title: 'Category', dataIndex: 'categoryName' },
                            {
                              title: 'Stock',
                              render: (_, row: CombinedAuditRow) => (
                                <Space wrap size={6}>
                                  <Tag color={row.quantity > 0 ? 'green' : 'default'}>Qty {row.quantity}</Tag>
                                  <Tag color={row.reserved > 0 ? 'gold' : 'default'}>Reserved {row.reserved}</Tag>
                                </Space>
                              )
                            },
                            {
                              title: 'Prices',
                              render: (_, row: CombinedAuditRow) => (
                                <Space direction="vertical" size={0}>
                                  <Typography.Text>Purchase {row.purchasePrice.toFixed(2)}</Typography.Text>
                                  <Typography.Text>Retail {row.salePrice.toFixed(2)}</Typography.Text>
                                  {supportsWholesalePricing ? (
                                    <Typography.Text type="secondary">Wholesale {row.wholesalePrice.toFixed(2)}</Typography.Text>
                                  ) : null}
                                </Space>
                              )
                            },
                            {
                              title: 'Shelf',
                              render: (_, row: CombinedAuditRow) => formatShelf(row.shelf)
                            },
                            {
                              title: 'Last Sync',
                              render: (_, row: CombinedAuditRow) => formatDateTime(row.masterSyncDate)
                            }
                          ]}
                        />
                      )
                    }}
                    columns={[
                      {
                        title: 'Combined ID',
                        dataIndex: 'uniquePartId',
                        render: (value: string) => <Typography.Text strong>{value}</Typography.Text>
                      },
                      {
                        title: 'MAIN Source',
                        render: (_, row: CombinedAuditGroup) => (
                          <Space direction="vertical" size={0}>
                            <Typography.Text strong>{row.sourceCode}</Typography.Text>
                            <Typography.Text>{row.sourceName}</Typography.Text>
                          </Space>
                        )
                      },
                      {
                        title: 'Category',
                        dataIndex: 'sourceCategoryName'
                      },
                      {
                        title: 'Coverage',
                        render: (_, row: CombinedAuditGroup) => (
                          <Space direction="vertical" size={0}>
                            <Typography.Text>{row.linkedShops} linked shop rows</Typography.Text>
                            <Typography.Text type="secondary">{row.linkedShopCodes.join(', ')}</Typography.Text>
                          </Space>
                        )
                      },
                      {
                        title: 'Mismatch',
                        render: (_, row: CombinedAuditGroup) => (
                          <Space wrap size={6}>
                            <Tag color={row.priceMismatch ? 'volcano' : 'green'}>{row.priceMismatch ? 'Price Drift' : 'Price OK'}</Tag>
                            <Tag color={row.nameMismatch ? 'gold' : 'green'}>{row.nameMismatch ? 'Name Drift' : 'Name OK'}</Tag>
                          </Space>
                        )
                      }
                    ]}
                  />
                </Space>
              </Card>
            </Space>
          ) : null}
        </Space>
      </Modal>
      <Drawer
        open={scrapDeskOpen}
        title="Scrap Desk"
        width={1220}
        onClose={() => setScrapDeskOpen(false)}
        destroyOnHidden={false}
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
                    <Input
                      placeholder="Old Bottles / Battery / Iron / Break Shoe"
                      onChange={(event) => scrapCategoryForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })}
                    />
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
                          options={sortByText(scrapCategories, (category) => category.name).map((category) => ({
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
      <Tabs
        activeKey={activeInventoryTab}
        onChange={setActiveInventoryTab}
        style={{ marginTop: 16 }}
        items={[
          { key: 'stock', label: 'Stock & Parts' },
          ...(canViewPackagesTab ? [{ key: 'packages', label: 'Packages' }] : [])
        ]}
      />

      {activeInventoryTab === 'packages' ? (
        <div style={{ marginTop: 8 }}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="Packages (code 99999) — MAIN defines them once, non-service shops use the same definition."
              description="Service shops do not use packages. MAIN controls package contents and cost automatically from component items, then syncs the same definition to other non-service shops. Unboxing still converts sealed boxes into loose parts inventory using the package-defined component costs."
            />

            {(() => {
              const totalBoxed = packages.reduce((sum, p) => sum + (p.stockEntries?.[0]?.boxedQty ?? 0), 0);
              const totalBoxedValue = packages.reduce((sum, p) => sum + (p.stockEntries?.[0]?.boxedQty ?? 0) * Number(p.packageCost), 0);
              const totalLooseValue = parts99999.reduce((sum, p) => {
                const qty = stockByPartId.get(p.id)?.quantity ?? Number(p.stockQuantity ?? 0);
                return sum + qty * Number(p.salePrice ?? 0);
              }, 0);
              return (
                <div className="inventory-stock-summary">
                  <div className="inventory-stock-summary__item"><span>99999 Parts in Master</span><strong>{parts99999.length}</strong></div>
                  <div className="inventory-stock-summary__item"><span>Definitions Set Up</span><strong>{packages.length}</strong></div>
                  <div className="inventory-stock-summary__item"><span>Boxed (sealed)</span><strong>{totalBoxed} boxes</strong></div>
                  <div className="inventory-stock-summary__item"><span>Boxed Value</span><strong>{totalBoxedValue.toFixed(2)}</strong></div>
                  <div className="inventory-stock-summary__item"><span>Loose Stock Value</span><strong>{totalLooseValue.toFixed(2)}</strong></div>
                </div>
              );
            })()}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
              <Input.Search
                allowClear
                placeholder="Search code or name..."
                value={packageSearch}
                onChange={(event) => setPackageSearch(event.target.value)}
                style={{ width: 320 }}
              />
              {canManagePackageDefinitions ? (
                <Button
                  type="primary"
                  onClick={() => {
                    setEditingPackage(null);
                    setPackageDraftItems([]);
                    setPackageFeedback(null);
                    packageForm.resetFields();
                    packageForm.setFieldsValue({ applicableModels: [], isActive: false, packageCost: 0 });
                    setPackageModalOpen(true);
                  }}
                >
                  New Package Definition
                </Button>
              ) : null}
            </div>

            {/* Combined 99999 parts table */}
            <Table
              rowKey="id"
              loading={packagesLoading}
              size="small"
              scroll={{ x: 'max-content' }}
              locale={{ emptyText: 'No 99999 parts found in this shop.' }}
              dataSource={filteredPackageMasterRows}
              columns={[
                {
                  title: 'Code',
                  width: 200,
                  render: (_: unknown, row: Part) => <Typography.Text strong>{row.code}</Typography.Text>
                },
                {
                  title: 'Name',
                  width: 260,
                  render: (_: unknown, row: Part) => row.name
                },
                {
                  title: 'Models',
                  width: 200,
                  render: (_: unknown, row: Part) => formatApplicableModels(row.applicableModels)
                },
                {
                  title: 'Loose Stock',
                  width: 110,
                  render: (_: unknown, row: Part) => {
                    const qty = stockByPartId.get(row.id)?.quantity ?? Number(row.stockQuantity ?? 0);
                    return <Tag color={qty > 0 ? 'green' : 'default'}>{qty} units</Tag>;
                  }
                },
                {
                  title: 'Sale Price',
                  width: 110,
                  render: (_: unknown, row: Part) => Number(row.salePrice).toFixed(2)
                },
                {
                  title: 'Boxed Stock',
                  width: 110,
                  render: (_: unknown, row: Part) => {
                    const linked = packageByCode.get(row.code);
                    const boxedQty = linked?.stockEntries?.[0]?.boxedQty ?? 0;
                    return <Tag color={boxedQty > 0 ? 'orange' : 'default'}>{boxedQty} boxes</Tag>;
                  }
                },
                {
                  title: 'Contents',
                  width: 140,
                  render: (_: unknown, row: Part) => {
                    const linked = packageByCode.get(row.code);
                    if (linked) {
                      return (
                        <Tag color="blue">{linked.items.length} part type{linked.items.length !== 1 ? 's' : ''} defined</Tag>
                      );
                    }
                    return <Tag color="default">Not set up</Tag>;
                  }
                },
                {
                  title: 'Actions',
                  width: 360,
                  render: (_: unknown, row: Part) => {
                    const linked = packageByCode.get(row.code);
                    const pendingRequest = linked ? packagePendingRequestMap.get(linked.id) : undefined;
                    return (
                      <Space size={4} wrap>
                        {pendingRequest ? <Tag color="gold">{pendingRequest.actionType} PENDING</Tag> : null}
                        {canManagePackageDefinitions ? (
                          <Button
                            size="small"
                            type={linked ? 'default' : 'primary'}
                            disabled={Boolean(pendingRequest)}
                            onClick={() => {
                              if (linked) {
                                setEditingPackage(linked);
                                setPackageDraftItems(
                                  linked.items.map((item) => ({
                                    ...item,
                                    part: {
                                      ...item.part,
                                      inventoryStocks: item.part.inventoryStocks ?? [{ quantity: stockByPartId.get(item.partId)?.quantity ?? 0 }]
                                    }
                                  }))
                                );
                                setPackageFeedback(null);
                                packageForm.setFieldsValue({
                                  name: linked.name,
                                  description: linked.description ?? '',
                                  packageCost: Number(linked.packageCost),
                                  applicableModels: linked.applicableModels,
                                  isActive: linked.isActive
                                });
                              } else {
                                setEditingPackage(null);
                                setPackageDraftItems([]);
                                setPackageFeedback(null);
                                packageForm.resetFields();
                                packageForm.setFieldsValue({
                                  code: row.code,
                                  name: row.name,
                                  packageCost: 0,
                                  applicableModels: row.applicableModels ?? [],
                                  isActive: false
                                });
                              }
                              packageItemForm.resetFields();
                              packageItemForm.setFieldsValue({ quantity: 1, unitPrice: 0 });
                              setPackageModalOpen(true);
                            }}
                          >
                            {linked ? 'Edit Definition' : 'Set Up Definition'}
                          </Button>
                        ) : null}
                        {canUsePackageStockOps && linked ? (
                          <>
                            <Button
                              size="small"
                              style={{ color: '#52c41a', borderColor: '#52c41a' }}
                              disabled={Boolean(pendingRequest) || (linked.stockEntries?.[0]?.boxedQty ?? 0) === 0 || !linked.isActive || !isPackageReadyForStock(linked)}
                              onClick={() => {
                                setUnboxQty(1);
                                setUnboxDialog({ pkg: linked, row });
                              }}
                            >
                              Unbox
                            </Button>
                            <Button
                              size="small"
                              onClick={async () => {
                                setPackageHistoryPkg(linked);
                                setPackageUnboxHistory(null);
                                setPackageHistoryLoading(true);
                                try {
                                  const res = await api.get<UnboxHistoryEvent[]>(`/inventory/packages/${linked.id}/unbox-history`);
                                  setPackageUnboxHistory(res.data);
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to load history'));
                                  setPackageHistoryPkg(null);
                                } finally {
                                  setPackageHistoryLoading(false);
                                }
                              }}
                            >
                              History
                            </Button>
                            {canManagePackageDefinitions ? (
                              <Button
                                size="small"
                                danger
                                disabled={Boolean(pendingRequest)}
                                onClick={async () => {
                                  try {
                                    await submitPackageChangeRequest(linked, 'ARCHIVE');
                                    message.success('Package archive request sent');
                                  } catch (error) {
                                    message.error(getApiErrorMessage(error, 'Failed to request archive'));
                                  }
                                }}
                              >
                                Request Archive
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </Space>
                    );
                  }
                }
              ]}
            />

            {/* Package definitions not linked to any 99999 part */}
            {filteredOtherPackageRows.length > 0 ? (
              <>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>Other Package Definitions</Typography.Title>
                <Table
                  rowKey="id"
                  size="small"
                  scroll={{ x: 'max-content' }}
                  dataSource={filteredOtherPackageRows}
                  columns={[
                    { title: 'Code', dataIndex: 'code', width: 160, render: (v: string) => <Typography.Text strong>{v}</Typography.Text> },
                    { title: 'Name', dataIndex: 'name', width: 220 },
                    { title: 'Models', width: 200, render: (_: unknown, row: PartPackage) => formatApplicableModels(row.applicableModels) },
                    { title: 'Package Cost', width: 110, render: (_: unknown, row: PartPackage) => Number(row.packageCost).toFixed(2) },
                    {
                      title: 'Boxed Stock', width: 110,
                      render: (_: unknown, row: PartPackage) => {
                        const qty = row.stockEntries?.[0]?.boxedQty ?? 0;
                        return <Tag color={qty > 0 ? 'orange' : 'default'}>{qty} boxes</Tag>;
                      }
                    },
                    {
                      title: 'Items', width: 100,
                      render: (_: unknown, row: PartPackage) => <Tag color="blue">{row.items.length}</Tag>
                    },
                    {
                      title: 'Status', width: 90,
                      render: (_: unknown, row: PartPackage) =>
                        row.isArchived ? <Tag color="red">Archived</Tag> : <Tag color={row.isActive ? 'green' : 'default'}>{row.isActive ? 'Active' : 'Inactive'}</Tag>
                    },
                    {
                      title: 'Action', width: 280,
                      render: (_: unknown, row: PartPackage) => {
                        const pendingRequest = packagePendingRequestMap.get(row.id);
                        return canManagePackageDefinitions ? (
                          <Space wrap size={4}>
                            {pendingRequest ? <Tag color="gold">{pendingRequest.actionType} PENDING</Tag> : null}
                            <Button size="small" disabled={Boolean(pendingRequest) || row.isArchived} onClick={() => {
                              setEditingPackage(row);
                              setPackageDraftItems(
                                row.items.map((item) => ({
                                  ...item,
                                  part: {
                                    ...item.part,
                                    inventoryStocks: item.part.inventoryStocks ?? [{ quantity: stockByPartId.get(item.partId)?.quantity ?? 0 }]
                                  }
                                }))
                              );
                              setPackageFeedback(null);
                              packageForm.setFieldsValue({ name: row.name, description: row.description ?? '', packageCost: Number(row.packageCost), applicableModels: row.applicableModels, isActive: row.isActive });
                              packageItemForm.resetFields();
                              packageItemForm.setFieldsValue({ quantity: 1, unitPrice: 0 });
                              setPackageModalOpen(true);
                            }}>Edit Definition</Button>
                            <Button
                              size="small"
                              danger
                              disabled={Boolean(pendingRequest) || row.isArchived}
                              onClick={async () => {
                                try {
                                  await submitPackageChangeRequest(row, 'ARCHIVE');
                                  message.success('Package archive request sent');
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to request archive'));
                                }
                              }}
                            >
                              Request Archive
                            </Button>
                            <Button
                              size="small"
                              danger
                              disabled={Boolean(pendingRequest)}
                              onClick={async () => {
                                try {
                                  await submitPackageChangeRequest(row, 'DELETE');
                                  message.success('Package delete request sent');
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to request delete'));
                                }
                              }}
                            >
                              Request Delete
                            </Button>
                          </Space>
                        ) : null;
                      }
                    }
                  ]}
                />
              </>
            ) : null}

            {canManagePackageDefinitions ? (
              <>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>Package Change Requests</Typography.Title>
                <Table
                  rowKey="id"
                  size="small"
                  loading={packageChangeRequestsLoading}
                  scroll={{ x: 'max-content' }}
                  dataSource={packageChangeRequests}
                  locale={{ emptyText: 'No package change requests yet.' }}
                  columns={[
                    {
                      title: 'Request',
                      width: 140,
                      render: (_: unknown, row: PartPackageChangeRequest) => (
                        <Space direction="vertical" size={1}>
                          <Typography.Text strong>{row.requestNo}</Typography.Text>
                          <Typography.Text type="secondary">{formatDateTime(row.requestedAt)}</Typography.Text>
                        </Space>
                      )
                    },
                    {
                      title: 'Package',
                      width: 220,
                      render: (_: unknown, row: PartPackageChangeRequest) => (
                        <Space direction="vertical" size={1}>
                          <Typography.Text strong>{row.packageCode}</Typography.Text>
                          <Typography.Text>{row.packageName}</Typography.Text>
                        </Space>
                      )
                    },
                    { title: 'Action', dataIndex: 'actionType', width: 100 },
                    {
                      title: 'Status',
                      width: 110,
                      render: (_: unknown, row: PartPackageChangeRequest) => (
                        <Tag color={row.status === 'APPROVED' ? 'green' : row.status === 'REJECTED' ? 'red' : 'gold'}>
                          {row.status}
                        </Tag>
                      )
                    },
                    {
                      title: 'Requested By',
                      width: 160,
                      render: (_: unknown, row: PartPackageChangeRequest) => row.requestedBy?.fullName ?? row.requestedBy?.username ?? '-'
                    },
                    {
                      title: 'Result',
                      width: 110,
                      render: (_: unknown, row: PartPackageChangeRequest) => row.resultAction ? <Tag color="blue">{row.resultAction}</Tag> : '-'
                    },
                    {
                      title: 'Action',
                      width: 180,
                      render: (_: unknown, row: PartPackageChangeRequest) =>
                        row.status === 'REQUESTED' && canApprovePackageChanges ? (
                          <Space size={4}>
                            <Button
                              size="small"
                              type="primary"
                              onClick={async () => {
                                try {
                                  await reviewPackageChangeRequest(row.id, 'APPROVE');
                                  message.success('Package request approved');
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to approve package request'));
                                }
                              }}
                            >
                              Approve
                            </Button>
                            <Button
                              size="small"
                              danger
                              onClick={async () => {
                                try {
                                  await reviewPackageChangeRequest(row.id, 'REJECT');
                                  message.success('Package request rejected');
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to reject package request'));
                                }
                              }}
                            >
                              Reject
                            </Button>
                          </Space>
                        ) : (
                          <Typography.Text type="secondary">{row.reviewedBy?.fullName ?? row.reviewedBy?.username ?? '-'}</Typography.Text>
                        )
                    }
                  ]}
                />
              </>
            ) : null}
          </Space>

          {/* Unbox Modal */}
          <Modal
            open={!!unboxDialog}
            title={unboxDialog ? `Unbox — ${unboxDialog.row.code}` : ''}
            okText="Unbox"
            okButtonProps={{ danger: true }}
            cancelText="Cancel"
            confirmLoading={unboxSubmitting}
            onCancel={() => setUnboxDialog(null)}
            onOk={async () => {
              if (!unboxDialog || unboxQty < 1) return;
              setUnboxSubmitting(true);
              try {
                const response = await api.post<UnboxResult>(`/inventory/packages/${unboxDialog.pkg.id}/unbox`, { quantity: unboxQty });
                const result = response.data;
                setUnboxDialog(null);
                setUnboxPrintResult(result);
                await Promise.all([loadPackages(), load()]);
              } catch (error) {
                message.error(getApiErrorMessage(error, 'Failed to unbox'));
              } finally {
                setUnboxSubmitting(false);
              }
            }}
            destroyOnHidden
          >
            {unboxDialog ? (
              <Space direction="vertical" style={{ width: '100%', marginTop: 8 }}>
                <Alert
                  type="info"
                  showIcon
                  message={`Unboxing will add ${unboxDialog.pkg.items.length} part type(s) per box to loose inventory using the package-defined component costs. Available: ${unboxDialog.pkg.stockEntries?.[0]?.boxedQty ?? 0} box(es).`}
                />
                <Typography.Text>How many boxes to unbox?</Typography.Text>
                <InputNumber
                  min={1}
                  max={unboxDialog.pkg.stockEntries?.[0]?.boxedQty ?? 1}
                  value={unboxQty}
                  onChange={(val) => setUnboxQty(Number(val ?? 1))}
                  style={{ width: '100%' }}
                  autoFocus
                />
              </Space>
            ) : null}
          </Modal>

          {/* Unbox Print Slip Modal */}
          <Modal
            open={!!unboxPrintResult}
            title="Unbox Complete — Print Slip"
            onCancel={() => setUnboxPrintResult(null)}
            footer={[
              <Button key="print" type="primary" onClick={() => window.print()}>
                Print
              </Button>,
              <Button key="close" onClick={() => setUnboxPrintResult(null)}>
                Close
              </Button>
            ]}
            width={640}
            destroyOnHidden
          >
            {unboxPrintResult ? (
              <div className="unbox-print-slip">
                <div className="unbox-print-slip__header">
                  <Typography.Title level={4} style={{ margin: 0 }}>Unbox Receipt</Typography.Title>
                  <Typography.Text type="secondary">{formatDateTime(unboxPrintResult.unboxedAt)}</Typography.Text>
                </div>
                <div className="unbox-print-slip__meta">
                  <div><label>Package</label><span>{unboxPrintResult.packageCode} — {unboxPrintResult.packageName}</span></div>
                  <div><label>Boxes Unboxed</label><span>{unboxPrintResult.unboxedPackages}</span></div>
                  <div><label>Remaining Boxed</label><span>{unboxPrintResult.remainingBoxed}</span></div>
                  <div><label>Operator</label><span>{unboxPrintResult.operator ?? 'System'}</span></div>
                  {unboxPrintResult.notes ? <div><label>Notes</label><span>{unboxPrintResult.notes}</span></div> : null}
                  <div><label>Event ID</label><span style={{ fontFamily: 'monospace', fontSize: 11 }}>{unboxPrintResult.eventId}</span></div>
                </div>
                <Table
                  size="small"
                  rowKey="partId"
                  pagination={false}
                  dataSource={unboxPrintResult.addedToInventory}
                  style={{ marginTop: 12 }}
                  columns={[
                    { title: 'Code', dataIndex: 'partCode', width: 100 },
                    { title: 'Part Name', dataIndex: 'partName' },
                    { title: 'Qty Added', dataIndex: 'addedQty', width: 90, align: 'right' as const },
                    { title: 'Unit Cost', dataIndex: 'unitCost', width: 100, align: 'right' as const, render: (v: number) => Number(v).toFixed(2) },
                    {
                      title: 'Line Total',
                      width: 110,
                      align: 'right' as const,
                      render: (_: unknown, row: UnboxResult['addedToInventory'][0]) => (Number(row.unitCost) * row.addedQty).toFixed(2)
                    }
                  ]}
                  summary={(rows) => {
                    const total = rows.reduce((s, r) => s + Number(r.unitCost) * r.addedQty, 0);
                    return (
                      <Table.Summary.Row>
                        <Table.Summary.Cell index={0} colSpan={4} align="right"><strong>Total Cost</strong></Table.Summary.Cell>
                        <Table.Summary.Cell index={1} align="right"><strong>{total.toFixed(2)}</strong></Table.Summary.Cell>
                      </Table.Summary.Row>
                    );
                  }}
                />
              </div>
            ) : null}
          </Modal>

          {/* Package Unbox History Drawer */}
          <Drawer
            title={packageHistoryPkg ? `Unbox History — ${packageHistoryPkg.code} (${packageHistoryPkg.name})` : 'Unbox History'}
            placement="right"
            width={860}
            open={!!packageHistoryPkg}
            onClose={() => { setPackageHistoryPkg(null); setPackageUnboxHistory(null); }}
            destroyOnHidden
          >
            {packageHistoryLoading ? (
              <Typography.Text>Loading unbox history...</Typography.Text>
            ) : packageUnboxHistory && packageUnboxHistory.length === 0 ? (
              <Empty description="No unbox events recorded for this package yet." />
            ) : packageUnboxHistory ? (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {packageUnboxHistory.map((event) => (
                  <Card
                    key={event.eventId}
                    size="small"
                    title={
                      <Space>
                        <Tag color="blue">{event.unboxedQty} box{event.unboxedQty !== 1 ? 'es' : ''}</Tag>
                        <Typography.Text>{formatDateTime(event.createdAt)}</Typography.Text>
                        <Typography.Text type="secondary">by {event.operator ?? 'System'}</Typography.Text>
                      </Space>
                    }
                    extra={<Typography.Text type="secondary" style={{ fontFamily: 'monospace', fontSize: 11 }}>{event.eventId.slice(0, 8)}…</Typography.Text>}
                  >
                    {event.notes ? <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>Notes: {event.notes}</Typography.Text> : null}
                    <Table
                      size="small"
                      rowKey="partId"
                      pagination={false}
                      dataSource={event.items}
                      columns={[
                        { title: 'Code', dataIndex: 'partCode', width: 100 },
                        { title: 'Part Name', dataIndex: 'partName' },
                        { title: 'Qty Added', dataIndex: 'addedQty', width: 100, align: 'right' as const }
                      ]}
                    />
                  </Card>
                ))}
              </Space>
            ) : null}
          </Drawer>

          {/* Package Create/Edit Modal */}
          <Modal
            open={packageModalOpen}
            title={editingPackage ? `Edit Package — ${editingPackage.code}` : 'New Package Definition'}
            footer={null}
            width={800}
            onCancel={() => {
              if (!packageSubmitting) {
                setPackageModalOpen(false);
                setEditingPackage(null);
                setPackageDraftItems([]);
                packageForm.resetFields();
                packageItemForm.resetFields();
                packageItemForm.setFieldsValue({ quantity: 1, unitPrice: 0 });
                setPackageFeedback(null);
              }
            }}
            destroyOnHidden
          >
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              {packageFeedback ? <Alert type={packageFeedback.type} showIcon message={packageFeedback.message} /> : null}

              <Form
                form={packageForm}
                layout="vertical"
                onFinish={async (values: {
                  code?: string;
                  name: string;
                  description?: string;
                  applicableModels: string[];
                  isActive: boolean;
                }) => {
                  setPackageSubmitting(true);
                  setPackageFeedback(null);
                  try {
                    if (editingPackage) {
                      if (editingPackageRequiresApproval) {
                        await submitPackageChangeRequest(editingPackage, 'UPDATE', {
                          name: values.name,
                          description: values.description || null,
                          applicableModels: values.applicableModels ?? [],
                          isActive: values.isActive,
                          items: packageDraftItems.map((item) => ({
                            partId: item.partId,
                            quantity: Number(item.quantity),
                            unitPrice: Number(item.unitPrice ?? 0)
                          }))
                        });
                        setPackageFeedback({ type: 'success', message: 'Package change request sent for approval.' });
                        message.success('Package change request sent for approval');
                        setPackageModalOpen(false);
                        setEditingPackage(null);
                        setPackageDraftItems([]);
                        packageForm.resetFields();
                        packageItemForm.resetFields();
                        packageItemForm.setFieldsValue({ quantity: 1, unitPrice: 0 });
                      } else {
                        const response = await api.put<PartPackage>(`/inventory/packages/${editingPackage.id}`, {
                          name: values.name,
                          description: values.description || null,
                          applicableModels: values.applicableModels ?? [],
                          isActive: values.isActive
                        });
                        setEditingPackage(response.data);
                        setPackageDraftItems(response.data.items);
                        setPackages((prev) => prev.map((p) => (p.id === response.data.id ? response.data : p)));
                        setPackageFeedback({ type: 'success', message: 'Package updated.' });
                        message.success('Package updated');
                      }
                    } else {
                      const response = await api.post<PartPackage>('/inventory/packages', {
                        shopId: selectedShopId,
                        code: values.code,
                        name: values.name,
                        description: values.description || undefined,
                        applicableModels: values.applicableModels ?? [],
                        isActive: values.isActive ?? false
                      });
                      setPackages((prev) => [...prev, response.data]);
                      setEditingPackage(response.data);
                      setPackageDraftItems([]);
                      setPackageFeedback({ type: 'success', message: 'Package created. You can now add items below.' });
                      message.success('Package created');
                    }
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to save package');
                    setPackageFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setPackageSubmitting(false);
                  }
                }}
              >
                <Row gutter={12}>
                  {!editingPackage ? (
                    <Col span={6}>
                      <Form.Item name="code" label="Code" rules={[{ required: true, message: 'Code is required' }]}>
                        <Input
                          placeholder="99999-PKG-001"
                          onChange={(event) => packageForm.setFieldsValue({ code: event.target.value.toUpperCase() })}
                        />
                      </Form.Item>
                    </Col>
                  ) : null}
                  <Col span={editingPackage ? 12 : 10}>
                    <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required' }]}>
                      <Input placeholder="CD70 Service Package" />
                    </Form.Item>
                  </Col>
                  <Col span={6}>
                    <Form.Item name="packageCost" label="Package Cost (Auto Purchase Price)" rules={[{ required: true }]}>
                      <InputNumber min={0} style={{ width: '100%' }} placeholder="0.00" disabled />
                    </Form.Item>
                  </Col>
                  <Col span={editingPackage ? 6 : 8}>
                    <Form.Item name="isActive" label="Status" valuePropName="checked">
                      <Checkbox>Active</Checkbox>
                    </Form.Item>
                  </Col>
                </Row>
                <Form.Item name="applicableModels" label="Applicable Models">
                  <Select
                    mode="multiple"
                    placeholder="Leave empty for all models"
                    options={VEHICLE_MODEL_OPTIONS}
                    style={{ width: '100%' }}
                  />
                </Form.Item>
                <Form.Item name="description" label="Description">
                  <Input.TextArea rows={2} placeholder="Optional description" />
                </Form.Item>
                <Button type="primary" htmlType="submit" loading={packageSubmitting}>
                  {editingPackage ? (editingPackageRequiresApproval ? 'Send Change Request' : 'Save Changes') : 'Create Package'}
                </Button>
              </Form>

              {!editingPackage ? (
                <Alert
                  style={{ marginTop: 12 }}
                  type="info"
                  showIcon
                  message="Step 1: Save the package header first."
                  description="After that, Step 2 opens right here so you can add component parts and set package-side cost for each part. The package cost above stays fixed and is calculated automatically from those contents."
                />
              ) : null}

              {editingPackage ? (
                <>
                  {editingPackageRequiresApproval ? (
                    <Alert
                      type="warning"
                      showIcon
                      message="This live package now uses approval control."
                      description="Any change to contents, quantity, cost, archive, or delete will be submitted as a request for admin or manager approval."
                    />
                  ) : null}
                  <Card
                    size="small"
                    title="Step 2 — Add Component Part"
                  >
                    <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                      Pick a loose part, set the quantity per box, then set the package-side cost price for that part. The package cost above is derived automatically from these lines and only becomes live inventory cost when this package is unboxed.
                    </Typography.Paragraph>

                    <div className="inventory-package-preview" style={{ marginBottom: 12 }}>
                      <div className="inventory-package-preview__item">
                        <span>Items Defined</span>
                        <strong>{packageDraftItems.length}</strong>
                      </div>
                      <div className="inventory-package-preview__item">
                        <span>Cost Subtotal</span>
                        <strong>{editingPackageCostSubtotal.toFixed(2)}</strong>
                      </div>
                      <div className="inventory-package-preview__item">
                        <span>Derived Package Cost</span>
                        <strong>{currentPackageCost.toFixed(2)}</strong>
                      </div>
                    </div>

                    <Alert
                      type={editingPackageTotalMatches ? 'success' : 'info'}
                      showIcon
                      style={{ marginBottom: 12 }}
                      message={
                        editingPackageTotalMatches
                          ? 'Package cost is locked to the current component total.'
                          : packageDraftItems.length === 0
                            ? 'No component parts defined yet.'
                            : 'Add the parts in this package first.'
                      }
                      description={
                        editingPackageTotalMatches
                          ? 'This package is ready for receive/unbox once it is active.'
                          : packageDraftItems.length === 0
                            ? 'Add the parts in this package first.'
                            : 'Once parts are added, the package cost above updates automatically.'
                      }
                    />

                    <Form
                      form={packageItemForm}
                      layout="vertical"
                      onFinish={async (values: { partId: string; quantity: number; unitPrice: number }) => {
                        setPackageItemSubmitting(true);
                        try {
                          const part = packageComponentParts.find((candidate) => candidate.id === values.partId);
                        if (!part) {
                          throw new Error('Selected part not found');
                        }
                        const nextItem: PartPackageItem = {
                          id: `draft-${values.partId}-${Date.now()}`,
                          packageId: editingPackage.id,
                          partId: values.partId,
                          quantity: Number(values.quantity),
                          unitPrice: Number(values.unitPrice),
                          part: {
                            id: part.id,
                            code: part.code,
                            name: part.name,
                            salePrice: part.salePrice,
                            purchasePrice: part.purchasePrice,
                            applicableModels: part.applicableModels ?? [],
                            inventoryStocks: [{ quantity: stockByPartId.get(part.id)?.quantity ?? Number(part.stockQuantity ?? 0) }]
                          }
                        };
                        if (editingPackageRequiresApproval) {
                          setPackageDraftItems((prev) => [...prev, nextItem]);
                        } else {
                          const response = await api.post<PartPackageItem>(
                            `/inventory/packages/${editingPackage.id}/items`,
                            { partId: values.partId, quantity: Number(values.quantity), unitPrice: Number(values.unitPrice) }
                          );
                          setPackageDraftItems((prev) => {
                            const updatedItems = [...prev, response.data];
                            const nextCost = getPackageCostSubtotal(updatedItems);
                            setEditingPackage((current) => (current ? { ...current, items: updatedItems, packageCost: nextCost } : current));
                            setPackages((current) =>
                              current.map((pkg) => (pkg.id === editingPackage.id ? { ...pkg, items: updatedItems, packageCost: nextCost } : pkg))
                            );
                            return updatedItems;
                          });
                        }
                        packageItemForm.resetFields();
                        packageItemForm.setFieldsValue({ quantity: 1, unitPrice: 0 });
                        message.success(editingPackageRequiresApproval ? 'Part added to package draft' : 'Part added to package');
                      } catch (error) {
                        message.error(getApiErrorMessage(error, 'Failed to add part'));
                      } finally {
                        setPackageItemSubmitting(false);
                      }
                    }}
                    >
                      <Row gutter={12}>
                        <Col span={24}>
                          <Form.Item
                            name="partId"
                            label="Part"
                            rules={[{ required: true, message: 'Select a part' }]}
                          >
                            <Select
                              showSearch
                              placeholder="Search part to add..."
                              filterOption={(input, option) =>
                                matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                              }
                              options={packageComponentOptions.filter((opt) => !packageDraftItems.some((item) => item.partId === opt.value))}
                              optionRender={renderPartSelectOption}
                              popupClassName="inventory-part-select-dropdown"
                              popupMatchSelectWidth={620}
                              onChange={(partId) => {
                                const selectedPart = packageComponentParts.find((part) => part.id === partId);
                                packageItemForm.setFieldsValue({ unitPrice: Number(selectedPart?.purchasePrice ?? 0) });
                              }}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name="quantity" label="Qty Per Box" initialValue={1} rules={[{ required: true }]}>
                            <InputNumber min={1} placeholder="Qty / box" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name="unitPrice" label="Package Cost Price" initialValue={0} rules={[{ required: true }]}>
                            <InputNumber min={0} placeholder="Unit price" style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item label=" ">
                            <Button type="primary" htmlType="submit" loading={packageItemSubmitting} block>
                              Add Part
                            </Button>
                          </Form.Item>
                        </Col>
                      </Row>
                    </Form>

                    {pendingPackageItemPart ? (
                      <Alert
                        type="info"
                        showIcon
                        message={`${pendingPackageItemPart.code} - ${pendingPackageItemPart.name}`}
                        description={`Qty per box ${pendingPackageItemQuantity} | Package cost ${pendingPackageItemUnitPrice.toFixed(2)} | Line total ${pendingPackageItemLineTotal.toFixed(2)} | Next derived package cost ${packageSubtotalWithPendingItem.toFixed(2)}`}
                      />
                    ) : null}
                  </Card>

                  <Card size="small" title="Step 3 — Current Package Contents">
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={packageDraftItems}
                      locale={{ emptyText: 'No items defined yet. Add parts above.' }}
                      columns={[
                        {
                          title: 'Part',
                          width: 320,
                          render: (_: unknown, row: PartPackageItem) => (
                            <Space direction="vertical" size={1}>
                              <Typography.Text strong>{row.part.code}</Typography.Text>
                              <Typography.Text>{row.part.name}</Typography.Text>
                              <Typography.Text type="secondary">{formatApplicableModels(row.part.applicableModels)}</Typography.Text>
                            </Space>
                          )
                        },
                        {
                          title: 'Loose Stock',
                          width: 90,
                          render: (_: unknown, row: PartPackageItem) => {
                            const qty = row.part.inventoryStocks?.[0]?.quantity ?? 0;
                            return <Tag color={qty > 0 ? 'green' : 'default'}>{qty}</Tag>;
                          }
                        },
                        {
                          title: 'Qty / Box',
                          width: 110,
                          render: (_: unknown, row: PartPackageItem) => (
                            <InputNumber
                              min={1}
                              size="small"
                              defaultValue={row.quantity}
                              onBlur={async (event) => {
                                const newQty = parseInt(event.target.value, 10);
                                if (!newQty || newQty === row.quantity) return;
                                if (editingPackageRequiresApproval) {
                                  setPackageDraftItems((prev) =>
                                    prev.map((item) => (item.id === row.id ? { ...item, quantity: newQty } : item))
                                  );
                                  return;
                                }
                                try {
                                  const response = await api.patch<PartPackageItem>(
                                    `/inventory/packages/${editingPackage.id}/items/${row.id}`,
                                    { quantity: newQty }
                                  );
                                  setPackageDraftItems((prev) => {
                                    const updatedItems = prev.map((item) =>
                                      item.id === row.id ? { ...item, quantity: response.data.quantity } : item
                                    );
                                    const nextCost = getPackageCostSubtotal(updatedItems);
                                    setEditingPackage((current) =>
                                      current ? { ...current, items: updatedItems, packageCost: nextCost } : current
                                    );
                                    setPackages((current) =>
                                      current.map((pkg) => (pkg.id === editingPackage.id ? { ...pkg, items: updatedItems, packageCost: nextCost } : pkg))
                                    );
                                    return updatedItems;
                                  });
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to update quantity'));
                                }
                              }}
                            />
                          )
                        },
                        {
                          title: 'Cost Price',
                          width: 120,
                          render: (_: unknown, row: PartPackageItem) => (
                            <InputNumber
                              min={0}
                              size="small"
                              defaultValue={Number(row.unitPrice ?? 0)}
                              onBlur={async (event) => {
                                const newUnitPrice = Number(event.target.value ?? 0);
                                if (!Number.isFinite(newUnitPrice) || Math.abs(newUnitPrice - Number(row.unitPrice ?? 0)) < 0.005) return;
                                if (editingPackageRequiresApproval) {
                                  setPackageDraftItems((prev) =>
                                    prev.map((item) => (item.id === row.id ? { ...item, unitPrice: newUnitPrice } : item))
                                  );
                                  return;
                                }
                                try {
                                  const response = await api.patch<PartPackageItem>(
                                    `/inventory/packages/${editingPackage.id}/items/${row.id}`,
                                    { unitPrice: newUnitPrice }
                                  );
                                  setPackageDraftItems((prev) => {
                                    const updatedItems = prev.map((item) =>
                                      item.id === row.id ? { ...item, unitPrice: Number(response.data.unitPrice) } : item
                                    );
                                    const nextCost = getPackageCostSubtotal(updatedItems);
                                    setEditingPackage((current) =>
                                      current ? { ...current, items: updatedItems, packageCost: nextCost } : current
                                    );
                                    setPackages((current) =>
                                      current.map((pkg) => (pkg.id === editingPackage.id ? { ...pkg, items: updatedItems, packageCost: nextCost } : pkg))
                                    );
                                    return updatedItems;
                                  });
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to update unit price'));
                                }
                              }}
                            />
                          )
                        },
                        {
                          title: 'Cost Total',
                          width: 100,
                          render: (_: unknown, row: PartPackageItem) => {
                            const lineTotal = Number(row.unitPrice ?? 0) * row.quantity;
                            const runningTotal = packageRunningTotalByItemId.get(row.id) ?? lineTotal;
                            const color =
                              Math.abs(runningTotal - currentPackageCost) < 0.005
                                ? '#389e0d'
                                : runningTotal > currentPackageCost
                                  ? '#cf1322'
                                  : '#d48806';
                            return <span style={{ color, fontWeight: 700 }}>{lineTotal.toFixed(2)}</span>;
                          }
                        },
                        {
                          title: '',
                          width: 80,
                          render: (_: unknown, row: PartPackageItem) => (
                            <Popconfirm
                              title="Remove this part from the package?"
                              onConfirm={async () => {
                                if (editingPackageRequiresApproval) {
                                  setPackageDraftItems((prev) => prev.filter((item) => item.id !== row.id));
                                  return;
                                }
                                try {
                                  await api.delete(`/inventory/packages/${editingPackage.id}/items/${row.id}`);
                                  const updatedItems = packageDraftItems.filter((item) => item.id !== row.id);
                                  const nextCost = getPackageCostSubtotal(updatedItems);
                                  setPackageDraftItems(updatedItems);
                                  setEditingPackage((prev) => (prev ? { ...prev, items: updatedItems, packageCost: nextCost } : prev));
                                  setPackages((prev) => prev.map((p) => (p.id === editingPackage.id ? { ...p, items: updatedItems, packageCost: nextCost } : p)));
                                } catch (error) {
                                  message.error(getApiErrorMessage(error, 'Failed to remove item'));
                                }
                              }}
                            >
                              <Button danger size="small">Remove</Button>
                            </Popconfirm>
                          )
                        }
                      ]}
                      footer={() => {
                        const total = editingPackageCostSubtotal;
                        return (
                          <Space wrap>
                            <Typography.Text type="secondary">Component subtotal:</Typography.Text>
                            <Typography.Text strong>{total.toFixed(2)}</Typography.Text>
                            <Typography.Text type="secondary">Derived package cost:</Typography.Text>
                            <Typography.Text strong>{currentPackageCost.toFixed(2)}</Typography.Text>
                            <Tag color={editingPackageTotalMatches ? 'green' : 'default'}>
                              {packageDraftItems.length === 0 ? 'NO ITEMS' : 'LOCKED TO CONTENTS'}
                            </Tag>
                          </Space>
                        );
                      }}
                    />
                  </Card>
                </>
              ) : null}
            </Space>
          </Modal>
        </div>
      ) : null}

      {activeInventoryTab === 'stock' ? (
        <>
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
                {canManageProductMaster ? (
                  <Button onClick={openReorderSetupDesk} disabled={!selectedShopId}>
                    Set Missing Reorder Levels
                  </Button>
                ) : null}
                <Button
                  onClick={() => {
                    if (!selectedShopId) {
                      return;
                    }
                    navigate(`/reports?report=inventory-stock&lowStockOnly=true&shopId=${encodeURIComponent(selectedShopId)}`);
                  }}
                  disabled={!selectedShopId}
                >
                  Open Low Stock Report
                </Button>
                {canManageInventory ? (
                  <Button onClick={openReorderForecastDesk} disabled={!selectedShopId}>
                    Forecast Reorder Plan
                  </Button>
                ) : null}
                {canUseLowStockOrderDesk ? (
                  <Button type="primary" onClick={() => setLowStockOrderOpen(true)}>
                    Create Low Stock Order
                  </Button>
                ) : null}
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
                Combined sync from MAIN is currently set to <strong>{masterSyncField === 'PRICE' ? 'Price' : masterSyncField === 'DATE' ? 'Date' : 'Name'}</strong>.
              </Typography.Text>
            ) : null}
            <Typography.Text type="secondary" className="inventory-stock-helper">
              Click any product row to open its full stock movement history.
            </Typography.Text>
            <Space wrap size={10} className="inventory-stock-focus-row">
              <Button
                type={inventoryStockFocus === 'all' ? 'primary' : 'default'}
                onClick={() => updateInventoryStockFocus('all')}
              >
                All Stock ({searchedStocks.length})
              </Button>
              <Button
                type={inventoryStockFocus === 'low-stock' ? 'primary' : 'default'}
                onClick={() => updateInventoryStockFocus('low-stock')}
              >
                Low Stock ({inventorySummary.lowStockRows})
              </Button>
              <Button
                type={inventoryStockFocus === 'missing-reorder-levels' ? 'primary' : 'default'}
                onClick={() => updateInventoryStockFocus('missing-reorder-levels')}
              >
                Missing Reorder Levels ({inventorySummary.missingReorderRows})
              </Button>
              {inventoryStockFocus === 'missing-reorder-levels' && canManageProductMaster ? (
                <Button onClick={openReorderSetupDesk}>
                  Review Setup
                </Button>
              ) : null}
            </Space>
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
                <span>Missing Reorder Levels</span>
                <strong>{inventorySummary.missingReorderRows}</strong>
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
              rowClassName={(row) => (row.partId === highlightPartId ? 'search-highlight-row' : '')}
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
                    row.part.reorderLevel > 0 && row.quantity <= row.part.reorderLevel ? <Tag color="red">LOW</Tag> : <Tag color="green">OK</Tag>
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
        </>
      ) : null}

      {historyOpen ? (
        <Suspense
          fallback={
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
              destroyOnHidden
            >
              <Typography.Text>Loading product movement history...</Typography.Text>
            </Drawer>
          }
        >
          <LazyInventoryPartHistoryDrawer
            open={historyOpen}
            loading={historyLoading}
            selectedHistory={selectedHistory}
            selectedPartRecord={selectedPartRecord}
            isSystemAdmin={isSystemAdmin}
            isMainStoreMaster={isMainStoreMaster}
            supportsWholesalePricing={supportsWholesalePricing}
            onClose={() => {
              setHistoryOpen(false);
              setSelectedHistory(null);
            }}
            onUnarchive={() => {
              if (selectedPartRecord) {
                void unarchivePart(selectedPartRecord.id);
              }
            }}
            onRequestDelete={() => {
              if (selectedPartRecord) {
                setDeleteRequestTarget(selectedPartRecord);
              }
            }}
            formatShelf={formatShelf}
            formatApplicableModels={formatApplicableModels}
            formatDateTime={formatDateTime}
            renderHistoryColumn={renderHistoryColumn}
          />
        </Suspense>
      ) : null}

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
        destroyOnHidden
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
        destroyOnHidden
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
