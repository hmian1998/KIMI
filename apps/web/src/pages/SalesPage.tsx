import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Dropdown,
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
  message
} from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { formatVehicleModelValue, isDiscontinuedVehicleModel } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { CUSTOMER_PHONE_MESSAGE, CUSTOMER_PHONE_REGEX, formatCustomerPhoneInput, normalizeCustomerPhone } from '../utils/customer';
import { trackAsyncOperation } from '../utils/performance';
import { openPrintDocument } from '../utils/print';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import './SalesPage.css';

const LazySalesInvoiceViewModal = lazy(() => import('./sales/SalesInvoiceViewModal'));

interface Customer {
  id: string;
  code: string;
  businessName: string;
  fullName: string;
  phone: string;
  address?: string;
  region?: string;
  salesManagerName?: string;
}

interface EmployeeOption {
  id: string;
  fullName: string;
  designation?: string | null;
  department?: string | null;
  isActive?: boolean;
  useInSalesManagerDropdown?: boolean;
}

interface Part {
  id: string;
  code: string;
  name: string;
  salePrice: number;
  wholesalePrice?: number;
  stockQuantity?: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  shelf?: string | null;
  applicableModels?: string[];
}

interface WholesaleReserveRow {
  partId: string;
  reserveQty: number;
  onOrderQty: number;
}

interface SaleItemDraft {
  partId?: string;               // absent for Quick Labour lines
  itemType: 'PART' | 'LABOUR';  // frontend-only, not sent to API
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

type SaleStatusValue = 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
type SaleStatusFilter = SaleStatusValue | 'ALL';
type SalePricingModeValue = 'RETAIL' | 'WHOLESALE';
type SalePaymentType = 'CASH' | 'CREDIT' | 'PARTIAL';
type DraftStage = 'DEMAND' | 'ARRANGING' | 'READY';
type FbrPosStatusValue = 'NOT_CONFIGURED' | 'NOT_REQUIRED' | 'PENDING' | 'SYNCED' | 'FAILED';
type DraftStageFilter = DraftStage | 'ALL';
type SalesWorkspace = 'DRAFTS' | 'COUNTER' | 'REGISTER' | 'RETURNS';
type ReturnRequestStatusValue = 'REQUESTED' | 'APPROVED' | 'REJECTED';
type CreditSaleVoidRequestStatusValue = 'REQUESTED' | 'APPROVED' | 'REJECTED';

type CreditVoucherEditRequestStatusValue = 'REQUESTED' | 'APPROVED' | 'REJECTED';

interface SalesMasterCacheEntry {
  customers: Customer[];
  parts: Part[];
  employees: EmployeeOption[];
  loadedAt: number;
}

const SALES_MASTER_CACHE_TTL_MS = 2 * 60 * 1000;

interface CreditVoucherEditRequest {
  id: string;
  status: CreditVoucherEditRequestStatusValue;
  currentBookNo: number;
  currentPageNo: number;
  newBookNo: number;
  newPageNo: number;
  reason: string;
  detailNotes?: string | null;
  reviewNotes?: string | null;
  requestedAt: string;
  reviewedAt?: string | null;
  requestedBy?: { id: string; fullName?: string; username?: string } | null;
  reviewedBy?: { id: string; fullName?: string; username?: string } | null;
}

interface CreditSaleVoidRequest {
  id: string;
  status: CreditSaleVoidRequestStatusValue;
  reason: string;
  reviewNotes?: string | null;
  requestedAt: string;
  reviewedAt?: string | null;
  requestedBy?: {
    id: string;
    fullName?: string;
    username?: string;
  } | null;
  reviewedBy?: {
    id: string;
    fullName?: string;
    username?: string;
  } | null;
}

interface SaleReturnRequest {
  id: string;
  requestNo: string;
  status: ReturnRequestStatusValue;
  reason: string;
  requestedAt: string;
  reviewedAt?: string | null;
  approvedAt?: string | null;
  reviewNotes?: string | null;
  requestedBy?: {
    id: string;
    fullName?: string;
    username?: string;
  } | null;
  reviewedBy?: {
    id: string;
    fullName?: string;
    username?: string;
  } | null;
  sale?: {
    id: string;
    invoiceNo: string;
    customer?: { fullName?: string | null; businessName?: string | null } | null;
    serviceJob?: { jobNo?: string | null; vehicleRegistrationNo?: string | null } | null;
  } | null;
  items?: Array<{
    id: string;
    quantityRequested: number;
    saleItem?: {
      id: string;
      description: string;
      quantity: number;
      quantityReturned?: number;
      unitPrice: number;
      part?: { code?: string | null; name?: string | null } | null;
    } | null;
  }>;
}

interface SaleInvoiceItem {
  id: string;
  description: string;
  quantity: number;
  quantityReturned?: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  part?: { code?: string | null; name?: string | null } | null;
}

interface Sale {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
  status: SaleStatusValue;
  pricingMode?: SalePricingModeValue;
  draftStage?: DraftStage | null;
  netTotal: number;
  paidTotal: number;
  dueTotal: number;
  saleDate: string;
  customerId?: string | null;
  notes?: string | null;
  fbrPosStatus?: FbrPosStatusValue;
  fbrPosInvoiceNo?: string | null;
  fbrPosError?: string | null;
  customer?: { fullName?: string | null; businessName?: string | null };
  serviceJob?: { jobNo: string | null; vehicleRegistrationNo?: string | null } | null;
  returnRequests?: SaleReturnRequest[];
  creditSaleVoidRequests?: CreditSaleVoidRequest[];
  voucherEditRequests?: CreditVoucherEditRequest[];
  items?: SaleInvoiceItem[];
}

interface DraftSaleLine {
  id: string;
  partId?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  lineTotal: number;
  warrantyMonths?: number;
  part?: Part | null;
}

interface SaleDraft extends Sale {
  customer?: Customer;
  items: DraftSaleLine[];
  createdAt: string;
  updatedAt: string;
  subTotal: number;
  discountTotal: number;
}

interface InvoiceViewSale {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
  status: SaleStatusValue;
  saleDate: string;
  netTotal: number;
  paidTotal: number;
  dueTotal: number;
  subTotal: number;
  discountTotal: number;
  taxTotal: number;
  paymentMethod?: string | null;
  notes?: string | null;
  pricingMode?: SalePricingModeValue;
  fbrPosStatus?: FbrPosStatusValue;
  fbrPosInvoiceNo?: string | null;
  fbrPosError?: string | null;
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
  creditSaleVoidRequests?: CreditSaleVoidRequest[];
  voucherEditRequests?: CreditVoucherEditRequest[];
  returnRequests?: SaleReturnRequest[];
  items?: SaleInvoiceItem[];
}

interface DuplicatePartPrompt {
  context: 'quick' | 'draft';
  part: Part;
  quantityToAdd: number;
  currentQuantity: number;
  draftId?: string;
  lineId?: string;
  currentUnitPrice?: number;
  newDiscount?: number;
  currentDiscount?: number;
}

interface DraftFilters {
  q: string;
  stage: DraftStageFilter;
}

interface SaleFilters {
  q: string;
  invoiceNo: string;
  status: SaleStatusFilter;
}

interface DraftLineEditTarget {
  draftId: string;
  line: DraftSaleLine;
}

interface SalesFeedback {
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface CreditSaleVoidModalState {
  saleId: string;
  invoiceNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
}

interface CreditVoucherEditModalState {
  saleId: string;
  invoiceNo: string;
  currentBookNo: number;
  currentPageNo: number;
  paidTotal: number;
  dueTotal: number;
}

const DEFAULT_FILTERS: SaleFilters = {
  q: '',
  invoiceNo: '',
  status: 'ALL'
};

const DEFAULT_DRAFT_FILTERS: DraftFilters = {
  q: '',
  stage: 'ALL'
};

function statusTagColor(status: SaleStatusValue): string {
  if (status === 'CANCELLED') {
    return 'red';
  }
  if (status === 'DRAFT') {
    return 'orange';
  }
  return 'green';
}

function draftStageColor(stage: DraftStage | null | undefined): string {
  if (stage === 'ARRANGING') {
    return 'blue';
  }
  if (stage === 'READY') {
    return 'green';
  }
  return 'gold';
}

function draftStageLabel(stage: DraftStage | null | undefined): string {
  if (stage === 'ARRANGING') {
    return 'Arranging Parts';
  }
  if (stage === 'READY') {
    return 'Ready for Bill';
  }
  return 'Demand';
}

function money(value: number | string | null | undefined): string {
  return Number(value ?? 0).toFixed(2);
}

function fbrPosTagColor(status?: FbrPosStatusValue | null) {
  switch (status) {
    case 'SYNCED':
      return 'green';
    case 'FAILED':
      return 'red';
    case 'PENDING':
      return 'gold';
    case 'NOT_REQUIRED':
      return 'blue';
    default:
      return 'default';
  }
}

function fbrPosTagLabel(status?: FbrPosStatusValue | null) {
  switch (status) {
    case 'SYNCED':
      return 'FBR Synced';
    case 'FAILED':
      return 'FBR Failed';
    case 'PENDING':
      return 'FBR Pending';
    case 'NOT_REQUIRED':
      return 'Parts Only Rule';
    default:
      return 'No FBR';
  }
}

function returnRequestTagColor(status: ReturnRequestStatusValue): string {
  if (status === 'APPROVED') {
    return 'green';
  }
  if (status === 'REJECTED') {
    return 'red';
  }
  return 'orange';
}

function getLatestReturnRequest(sale?: { returnRequests?: SaleReturnRequest[] | null } | null) {
  return sale?.returnRequests?.[0] ?? null;
}

function getLatestCreditSaleVoidRequest(
  sale?: { creditSaleVoidRequests?: CreditSaleVoidRequest[] | null } | null
) {
  return sale?.creditSaleVoidRequests?.[0] ?? null;
}

function creditSaleVoidTagColor(status?: CreditSaleVoidRequestStatusValue | null) {
  switch (status) {
    case 'REQUESTED':
      return 'gold';
    case 'APPROVED':
      return 'red';
    case 'REJECTED':
      return 'default';
    default:
      return 'blue';
  }
}

function creditSaleVoidTagLabel(status?: CreditSaleVoidRequestStatusValue | null) {
  switch (status) {
    case 'REQUESTED':
      return 'Void Requested';
    case 'APPROVED':
      return 'Voided';
    case 'REJECTED':
      return 'Void Rejected';
    default:
      return 'Manual Credit';
  }
}

function getRemainingReturnQty(item: Pick<SaleInvoiceItem, 'quantity' | 'quantityReturned'>) {
  return Math.max(0, Number(item.quantity) - Number(item.quantityReturned ?? 0));
}

function customerOptionLabel(customer: Customer): string {
  const businessName = customer.businessName?.trim() || customer.fullName;
  const region = customer.region?.trim();
  return `${customer.code} - ${businessName} | ${customer.fullName} | ${customer.phone}${region ? ` | ${region}` : ''}`;
}

function getCustomerDisplayName(
  customer?:
    | Pick<Customer, 'businessName' | 'fullName'>
    | { businessName?: string | null; fullName?: string | null }
    | null
): string {
  return customer?.businessName?.trim() || customer?.fullName || 'This customer';
}

function renderBusinessNameCell(
  customer?: Pick<Customer, 'businessName' | 'fullName'> | { businessName?: string | null; fullName?: string | null } | null,
  fallback = 'Walk-in'
): ReactNode {
  const businessName = customer?.businessName?.trim();
  const contactName = customer?.fullName?.trim();
  const primary = businessName || contactName || fallback;
  const secondary = businessName && contactName && contactName !== businessName ? contactName : null;

  return (
    <Space direction="vertical" size={0}>
      <Typography.Text strong>{primary}</Typography.Text>
      {secondary ? <Typography.Text type="secondary">{secondary}</Typography.Text> : null}
    </Space>
  );
}

function getEffectiveWholesalePrice(part?: Pick<Part, 'wholesalePrice' | 'salePrice'> | null): number {
  const wholesalePrice = Number(part?.wholesalePrice ?? 0);
  if (wholesalePrice > 0) {
    return wholesalePrice;
  }
  return Number(part?.salePrice ?? 0);
}

function getDraftAvailableQuantityForPart(
  part?: Pick<Part, 'stockQuantity' | 'reservedQuantity' | 'availableQuantity'> | null,
  currentDraftQty = 0
): number {
  if (!part) {
    return 0;
  }

  const explicitAvailable = Number(part.availableQuantity ?? NaN);
  if (Number.isFinite(explicitAvailable)) {
    return Math.max(0, explicitAvailable + Number(currentDraftQty ?? 0));
  }

  return Math.max(
    0,
    Number(part.stockQuantity ?? 0) - Number(part.reservedQuantity ?? 0) + Number(currentDraftQty ?? 0)
  );
}

function getImmediateAvailableQuantityForPart(
  part?: Pick<Part, 'stockQuantity' | 'reservedQuantity' | 'availableQuantity'> | null
): number {
  if (!part) {
    return 0;
  }

  const explicitAvailable = Number(part.availableQuantity ?? NaN);
  if (Number.isFinite(explicitAvailable)) {
    return Math.max(0, explicitAvailable);
  }

  return Math.max(0, Number(part.stockQuantity ?? 0) - Number(part.reservedQuantity ?? 0));
}

function buildPartSearchText(part: Part, supportsWholesalePricing: boolean) {
  return [
    part.code,
    part.name,
    ...(part.applicableModels ?? []),
    `retail ${money(part.salePrice)}`,
    supportsWholesalePricing ? `wholesale ${money(getEffectiveWholesalePrice(part))}` : '',
    `available ${getImmediateAvailableQuantityForPart(part)}`,
    `on hand ${Number(part.stockQuantity ?? 0)}`,
    `reserved ${Number(part.reservedQuantity ?? 0)}`,
    part.shelf ? `shelf ${part.shelf}` : ''
  ]
    .join(' ')
    .trim()
    .toLowerCase();
}

function getWholesaleReserveMeta(
  reserveByPartId: Record<string, WholesaleReserveRow>,
  partId?: string | null
): WholesaleReserveRow | null {
  if (!partId) {
    return null;
  }
  return reserveByPartId[partId] ?? null;
}

function matchesOptionSearch(
  option: { searchText?: string; data?: { searchText?: string } } | undefined,
  input: string
) {
  const query = input.trim().toLowerCase();
  const haystack = String(option?.searchText ?? option?.data?.searchText ?? '');
  return haystack.includes(query);
}

export function SalesPage() {
  const location = useLocation();
  const { selectedShopId, user, shops } = useAuth();
  const [quickSaleForm] = Form.useForm();
  const [quickItemForm] = Form.useForm();
  const [quickLabourForm] = Form.useForm();
  const [draftCreateForm] = Form.useForm();
  const [draftHeaderForm] = Form.useForm();
  const [draftItemForm] = Form.useForm();
  const [draftConfirmForm] = Form.useForm();
  const [draftLineEditForm] = Form.useForm();
  const [inlineCustomerForm] = Form.useForm();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [wholesaleReserveByPartId, setWholesaleReserveByPartId] = useState<Record<string, WholesaleReserveRow>>({});
  const [quickItems, setQuickItems] = useState<SaleItemDraft[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesFilters, setSalesFilters] = useState<SaleFilters>(DEFAULT_FILTERS);
  const [invoiceViewOpen, setInvoiceViewOpen] = useState(false);
  const [invoiceViewLoading, setInvoiceViewLoading] = useState(false);
  const [invoiceViewFeedback, setInvoiceViewFeedback] = useState<SalesFeedback | null>(null);
  const [invoiceViewTarget, setInvoiceViewTarget] = useState<InvoiceViewSale | null>(null);
  const [creditSaleVoidModalState, setCreditSaleVoidModalState] = useState<CreditSaleVoidModalState | null>(null);
  const [creditSaleVoidReason, setCreditSaleVoidReason] = useState('');
  const [creditSaleVoidSubmitting, setCreditSaleVoidSubmitting] = useState(false);
  const [voucherEditModalState, setVoucherEditModalState] = useState<CreditVoucherEditModalState | null>(null);
  const [voucherEditNewBookNo, setVoucherEditNewBookNo] = useState<number | null>(null);
  const [voucherEditNewPageNo, setVoucherEditNewPageNo] = useState<number | null>(null);
  const [voucherEditReason, setVoucherEditReason] = useState('');
  const [voucherEditDetailNotes, setVoucherEditDetailNotes] = useState('');
  const [voucherEditSubmitting, setVoucherEditSubmitting] = useState(false);
  const [duplicatePartPrompt, setDuplicatePartPrompt] = useState<DuplicatePartPrompt | null>(null);
  const [returnTarget, setReturnTarget] = useState<Sale | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnQtyByItemId, setReturnQtyByItemId] = useState<Record<string, number>>({});
  const [returnRequests, setReturnRequests] = useState<SaleReturnRequest[]>([]);
  const [returnRequestsLoading, setReturnRequestsLoading] = useState(false);
  const [returnReviewTarget, setReturnReviewTarget] = useState<SaleReturnRequest | null>(null);
  const [returnReviewNotes, setReturnReviewNotes] = useState('');
  const [returnReviewSubmitting, setReturnReviewSubmitting] = useState(false);
  const [drafts, setDrafts] = useState<SaleDraft[]>([]);
  const [draftFilters, setDraftFilters] = useState<DraftFilters>(DEFAULT_DRAFT_FILTERS);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [draftQueueView, setDraftQueueView] = useState<DraftStage>('DEMAND');
  const [draftActionLoading, setDraftActionLoading] = useState(false);
  const [draftCancelTarget, setDraftCancelTarget] = useState<SaleDraft | null>(null);
  const [draftCancelFeedback, setDraftCancelFeedback] = useState<SalesFeedback | null>(null);
  const [draftConfirmOpen, setDraftConfirmOpen] = useState(false);
  const [draftConfirmSubmitting, setDraftConfirmSubmitting] = useState(false);
  const [draftConfirmError, setDraftConfirmError] = useState<string | null>(null);
  const [draftLineEditTarget, setDraftLineEditTarget] = useState<DraftLineEditTarget | null>(null);
  const [draftCreateOpen, setDraftCreateOpen] = useState(false);
  const [draftCreateSubmitting, setDraftCreateSubmitting] = useState(false);
  const [inlineCustomerOpen, setInlineCustomerOpen] = useState(false);
  const [inlineCustomerSubmitting, setInlineCustomerSubmitting] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<SalesFeedback | null>(null);
  const [salesWorkspace, setSalesWorkspace] = useState<SalesWorkspace>('COUNTER');
  const [priceOverrideWarning, setPriceOverrideWarning] = useState<string | null>(null);
  const [priceOverridePendingPayload, setPriceOverridePendingPayload] = useState<object | null>(null);
  const [wholesaleDemandWarning, setWholesaleDemandWarning] = useState<string | null>(null);
  const [wholesaleDemandPendingPayload, setWholesaleDemandPendingPayload] = useState<object | null>(null);
  const duplicatePartResolverRef = useRef<((value: boolean) => void) | null>(null);

  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canRequestCreditSaleVoid = Boolean(
    isSystemAdmin || user?.permissions.includes('sales.manage') || user?.permissions.includes('accounts.manage')
  );
  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const supportsWholesalePricing = selectedShop?.supportsWholesalePricing === true;
  const isMainStore = selectedShop?.code === 'MAIN';
  const allowsCreditSales = selectedShop?.code !== 'MH';
  const salePaymentTypeOptions = useMemo(
    () =>
      allowsCreditSales
        ? [
            { value: 'CASH', label: 'Cash Sale' },
            { value: 'PARTIAL', label: 'Partial Payment' },
            { value: 'CREDIT', label: 'Credit Sale' }
          ]
        : [{ value: 'CASH', label: 'POS Sale (Full Payment)' }],
    [allowsCreditSales]
  );
  const salesManagerOptions = useMemo(() => {
    const activeEmployees = employees.filter((employee) => employee.isActive !== false);
    const source = activeEmployees.filter((employee) => employee.useInSalesManagerDropdown === true);

    return source.map((employee) => ({
      value: employee.fullName,
      label: `${employee.fullName}${employee.designation ? ` (${employee.designation})` : ''}`
    }));
  }, [employees]);
  const defaultSalesManagerName = useMemo(() => {
    if (user?.fullName && salesManagerOptions.some((option) => option.value === user.fullName)) {
      return user.fullName;
    }
    return salesManagerOptions[0]?.value ?? user?.fullName ?? '';
  }, [salesManagerOptions, user?.fullName]);
  const selectedDraft = useMemo(() => drafts.find((draft) => draft.id === selectedDraftId) ?? null, [drafts, selectedDraftId]);
  useEffect(() => {
    const allowedWorkspaces: SalesWorkspace[] = isMainStore
      ? isSystemAdmin
        ? ['DRAFTS', 'REGISTER', 'RETURNS']
        : ['DRAFTS', 'REGISTER']
      : isSystemAdmin
        ? ['COUNTER', 'REGISTER', 'RETURNS']
        : ['COUNTER', 'REGISTER'];

    setSalesWorkspace((current) => (allowedWorkspaces.includes(current) ? current : allowedWorkspaces[0]));
  }, [isMainStore, isSystemAdmin, selectedShopId]);
  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    const params = new URLSearchParams(location.search);
    const nextQ = params.get('q') ?? '';
    const nextInvoiceNo = params.get('invoiceNo') ?? '';
    if (nextQ === salesFilters.q && nextInvoiceNo === salesFilters.invoiceNo) {
      return;
    }

    const nextFilters = {
      ...salesFilters,
      q: nextQ,
      invoiceNo: nextInvoiceNo
    };
    setSalesFilters(nextFilters);
    void loadSalesData(nextFilters);
  }, [location.search, selectedShopId]);
  const showSalesPageFeedback = useCallback((type: SalesFeedback['type'], messageText: string) => {
    setPageFeedback({ type, message: messageText });
  }, []);
  const showSalesPageSuccess = useCallback((messageText: string) => {
    showSalesPageFeedback('success', messageText);
  }, [showSalesPageFeedback]);
  const showSalesPageWarning = useCallback((messageText: string) => {
    showSalesPageFeedback('warning', messageText);
  }, [showSalesPageFeedback]);
  const showSalesPageError = useCallback((messageText: string) => {
    showSalesPageFeedback('error', messageText);
  }, [showSalesPageFeedback]);
  const findActiveDraftForCustomer = useCallback(
    (customerId?: string | null) =>
      drafts.find((draft) => draft.customerId === customerId && draft.status === 'DRAFT') ?? null,
    [drafts]
  );

  const quickSelectedPricingMode = (Form.useWatch('pricingMode', quickSaleForm) ?? 'RETAIL') as SalePricingModeValue;
  const quickSelectedPaymentType = (Form.useWatch('paymentType', quickSaleForm) ?? 'CASH') as SalePaymentType;
  const quickInvoiceDiscountTotal = Number(Form.useWatch('discountTotal', quickSaleForm) ?? 0);
  const quickInvoiceTaxTotal = Number(Form.useWatch('taxTotal', quickSaleForm) ?? 0);
  const quickPaidTotalValue = Form.useWatch('paidTotal', quickSaleForm);
  const quickPartId = Form.useWatch('partId', quickItemForm);
  const highlightedSaleId = useMemo(() => new URLSearchParams(location.search).get('highlightSaleId') ?? '', [location.search]);
  const autoOpenedSaleIdRef = useRef('');
  const salesMasterCacheRef = useRef<Map<string, SalesMasterCacheEntry>>(new Map());

  const draftHeaderPricingMode = (Form.useWatch('pricingMode', draftHeaderForm) ?? selectedDraft?.pricingMode ?? 'RETAIL') as SalePricingModeValue;
  const draftConfirmPaymentType = (Form.useWatch('paymentType', draftConfirmForm) ?? 'CASH') as SalePaymentType;
  const draftConfirmDiscountTotal = Number(Form.useWatch('discountTotal', draftConfirmForm) ?? 0);
  const draftConfirmTaxTotal = Number(Form.useWatch('taxTotal', draftConfirmForm) ?? 0);
  const draftConfirmPaidTotal = Form.useWatch('paidTotal', draftConfirmForm);
  const draftPartId = Form.useWatch('partId', draftItemForm);

  const getPartSalePrice = useCallback(
    (partId?: string, pricingMode: SalePricingModeValue = 'RETAIL') => {
      const part = parts.find((row) => row.id === partId);
      if (!part) {
        return 0;
      }
      if (supportsWholesalePricing && pricingMode === 'WHOLESALE') {
        return getEffectiveWholesalePrice(part);
      }
      return Number(part.salePrice ?? 0);
    },
    [parts, supportsWholesalePricing]
  );

  const getDraftPartAvailability = useCallback(
    (partId?: string, currentDraftQty = 0) => {
      const part = parts.find((row) => row.id === partId);
      return getDraftAvailableQuantityForPart(part, currentDraftQty);
    },
    [parts]
  );

  const selectedQuickPart = useMemo(() => parts.find((row) => row.id === quickPartId) ?? null, [parts, quickPartId]);
  const selectedDraftPart = useMemo(() => parts.find((row) => row.id === draftPartId) ?? null, [parts, draftPartId]);
  const selectedQuickPartReserve = useMemo(
    () => getWholesaleReserveMeta(wholesaleReserveByPartId, selectedQuickPart?.id),
    [selectedQuickPart?.id, wholesaleReserveByPartId]
  );
  const selectedDraftPartReserve = useMemo(
    () => getWholesaleReserveMeta(wholesaleReserveByPartId, selectedDraftPart?.id),
    [selectedDraftPart?.id, wholesaleReserveByPartId]
  );
  const partSelectOptions = useMemo(
    () =>
      sortByText(parts, (part) => part.name).map((part) => ({
        value: part.id,
        label: `${part.code} - ${part.name}`,
        searchText: buildPartSearchText(part, supportsWholesalePricing),
        part,
        reserve: wholesaleReserveByPartId[part.id] ?? null
      })),
    [parts, supportsWholesalePricing, wholesaleReserveByPartId]
  );
  const customerSelectOptions = useMemo(
    () =>
      sortByText(customers, (customer) => customerOptionLabel(customer)).map((customer) => ({
        value: customer.id,
        label: customerOptionLabel(customer)
      })),
    [customers]
  );
  const renderPartSelectOption = useCallback(
    (option: { data?: { part?: Part; label?: string; reserve?: WholesaleReserveRow | null } }) => {
      const part = option.data?.part;
      const reserve = option.data?.reserve ?? null;
      if (!part) {
        return option.data?.label ?? null;
      }

      const models = part.applicableModels ?? [];
      const availableQty = getImmediateAvailableQuantityForPart(part);
      const onHandQty = Number(part.stockQuantity ?? 0);

      return (
        <div className="sales-part-option">
          <div className="sales-part-option__main">
            <div className="sales-part-option__code">{part.code}</div>
            <div className="sales-part-option__name">{part.name}</div>
            <div className="sales-part-option__models">
              {models.length > 0 ? (
                models.map((model) => (
                  <span
                    key={model}
                    className={`sales-part-option__model-badge${isDiscontinuedVehicleModel(model) ? ' sales-part-option__model-badge--discontinued' : ''}`}
                  >
                    {formatVehicleModelValue(model)}
                  </span>
                ))
              ) : (
                <span className="sales-part-option__model-badge">ALL MODELS</span>
              )}
            </div>
          </div>
          <div className="sales-part-option__side">
            <div className={`sales-part-option__stockline${availableQty <= 0 ? ' sales-part-option__stockline--zero' : ''}`}>Avl {availableQty}</div>
            <div className={`sales-part-option__stocksub${onHandQty <= 0 ? ' sales-part-option__stocksub--zero' : ''}`}>On Hand {onHandQty}</div>
            {part.shelf ? <div className="sales-part-option__shelf">Shelf {part.shelf}</div> : null}
          </div>
          <div className="sales-part-option__meta">
            <span className="sales-part-option__pill sales-part-option__pill--stock">
              Reserved {Number(part.reservedQuantity ?? 0)}
            </span>
            <span className="sales-part-option__pill sales-part-option__pill--price">
              Retail {money(part.salePrice)}
            </span>
            {isMainStore && reserve && reserve.reserveQty > 0 ? (
              <span className="sales-part-option__pill sales-part-option__pill--stock">
                Reserve {reserve.reserveQty}
              </span>
            ) : null}
            {isMainStore && reserve && reserve.onOrderQty > 0 ? (
              <span className="sales-part-option__pill">
                On Order {reserve.onOrderQty}
              </span>
            ) : null}
          </div>
        </div>
      );
    },
    [isMainStore, supportsWholesalePricing]
  );

  const quickSubTotal = useMemo(
    () => quickItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    [quickItems]
  );
  const quickSuggestedPaidTotal = useMemo(
    () => Math.max(0, quickSubTotal - quickInvoiceDiscountTotal + quickInvoiceTaxTotal),
    [quickInvoiceDiscountTotal, quickInvoiceTaxTotal, quickSubTotal]
  );
  const lastQuickSuggestedPaidTotalRef = useRef<number | null>(null);

  const selectedDraftLineSubTotal = useMemo(
    () => selectedDraft?.items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0) ?? 0,
    [selectedDraft]
  );
  const selectedDraftPreviewNet = useMemo(
    () => Math.max(0, selectedDraftLineSubTotal - draftConfirmDiscountTotal + draftConfirmTaxTotal),
    [draftConfirmDiscountTotal, draftConfirmTaxTotal, selectedDraftLineSubTotal]
  );
  const getDraftOverbookedLines = useCallback(
    (draft: SaleDraft | null | undefined) =>
      (draft?.items ?? [])
        .map((item) => {
          if (!item.partId) {
            return null;
          }

          const allowedQty = getDraftPartAvailability(item.partId, Number(item.quantity ?? 0));
          const requiredQty = Number(item.quantity ?? 0);
          const shortage = Math.max(0, requiredQty - allowedQty);
          if (shortage <= 0) {
            return null;
          }

          return {
            lineId: item.id,
            code: item.part?.code ?? 'PART',
            description: item.description,
            requiredQty,
            allowedQty,
            shortage
          };
        })
        .filter(
          (entry): entry is { lineId: string; code: string; description: string; requiredQty: number; allowedQty: number; shortage: number } =>
            Boolean(entry)
        ),
    [getDraftPartAvailability]
  );
  const draftOverbookedLines = useMemo(() => getDraftOverbookedLines(selectedDraft), [getDraftOverbookedLines, selectedDraft]);
  const lastDraftSuggestedPaidTotalRef = useRef<number | null>(null);

  const visibleSales = useMemo(
    () => (isMainStore ? sales.filter((row) => row.status !== 'DRAFT') : sales),
    [isMainStore, sales]
  );
  const salesRegisterSummary = useMemo(
    () => ({
      visible: visibleSales.length,
      openCredit: visibleSales.filter((row) => Number(row.dueTotal ?? 0) > 0).length,
      returnPending: visibleSales.filter((row) => getLatestReturnRequest(row)?.status === 'REQUESTED').length,
      voidPending: visibleSales.filter((row) => getLatestCreditSaleVoidRequest(row)?.status === 'REQUESTED').length
    }),
    [visibleSales]
  );
  const groupedDrafts = useMemo(
    () => ({
      DEMAND: drafts.filter((draft) => (draft.draftStage ?? 'DEMAND') === 'DEMAND'),
      ARRANGING: drafts.filter((draft) => draft.draftStage === 'ARRANGING'),
      READY: drafts.filter((draft) => draft.draftStage === 'READY')
    }),
    [drafts]
  );

  const syncDraftResponse = useCallback((updatedDraft: SaleDraft) => {
    setDrafts((prev) => {
      const remaining = prev.filter((draft) => draft.id !== updatedDraft.id);
      if (updatedDraft.status !== 'DRAFT') {
        return remaining;
      }
      return [updatedDraft, ...remaining].sort(
        (first, second) => dayjs(second.updatedAt).valueOf() - dayjs(first.updatedAt).valueOf()
      );
    });
    if (updatedDraft.status === 'DRAFT') {
      setSelectedDraftId(updatedDraft.id);
    } else if (selectedDraftId === updatedDraft.id) {
      setSelectedDraftId(null);
    }
  }, [selectedDraftId]);

  const loadSalesData = async (filters: SaleFilters = salesFilters) => {
    if (!selectedShopId) {
      setWholesaleReserveByPartId({});
      return;
    }

    setSalesLoading(true);
    setPageFeedback(null);
    try {
      await trackAsyncOperation('sales.loadSalesData', async () => {
        const now = Date.now();
        const cachedMasters = salesMasterCacheRef.current.get(selectedShopId);
        const mastersPromise =
          cachedMasters && now - cachedMasters.loadedAt < SALES_MASTER_CACHE_TTL_MS
            ? Promise.resolve(cachedMasters)
            : Promise.all([
                api.get<Customer[]>('/customers', { params: { shopId: selectedShopId, lookup: 'true' } }),
                api.get<Part[]>('/inventory/parts', { params: { shopId: selectedShopId, lookup: 'true' } }),
                api.get<EmployeeOption[]>('/hr/employees', { params: { shopId: selectedShopId, lookup: 'true' } })
              ]).then(([cusRes, partRes, employeeRes]) => {
                const nextEntry: SalesMasterCacheEntry = {
                  customers: cusRes.data,
                  parts: partRes.data,
                  employees: employeeRes.data,
                  loadedAt: Date.now()
                };
                salesMasterCacheRef.current.set(selectedShopId, nextEntry);
                return nextEntry;
              });

        const [masters, saleRes, reserveRes] = await Promise.all([
          mastersPromise,
          api.get('/sales', {
            params: {
              shopId: selectedShopId,
              q: filters.q.trim() || undefined,
              invoiceNo: filters.invoiceNo.trim() || undefined,
              status: filters.status === 'ALL' ? undefined : filters.status,
              limit: 300
            }
          }),
          selectedShop?.code === 'MAIN'
            ? api.get<{ rows: WholesaleReserveRow[] }>('/sales/wholesale-demand-reserve', {
                params: { shopId: selectedShopId }
              })
            : Promise.resolve({ data: { rows: [] as WholesaleReserveRow[] } })
        ]);

        setCustomers(masters.customers);
        setParts(masters.parts);
        setEmployees(masters.employees);
        setWholesaleReserveByPartId(
          Object.fromEntries((reserveRes.data.rows ?? []).map((row) => [row.partId, row]))
        );
        setSales(saleRes.data);
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load sales data');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setSalesLoading(false);
    }
  };

  const loadDrafts = async (filters: DraftFilters = draftFilters) => {
    if (!selectedShopId || !isMainStore) {
      setDrafts([]);
      setSelectedDraftId(null);
      return;
    }

    setDraftsLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.get<SaleDraft[]>('/sales/drafts', {
        params: {
          shopId: selectedShopId,
          q: filters.q.trim() || undefined,
          stage: filters.stage === 'ALL' ? undefined : filters.stage,
          limit: 200
        }
      });
      setDrafts(res.data);
      setSelectedDraftId((current) => {
        if (current && res.data.some((draft) => draft.id === current)) {
          return current;
        }
        return res.data[0]?.id ?? null;
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load draft demands');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftsLoading(false);
    }
  };

  const openInvoiceView = useCallback(async (saleId: string) => {
    setInvoiceViewOpen(true);
    setInvoiceViewLoading(true);
    setInvoiceViewFeedback(null);
    try {
      const response = await api.get<InvoiceViewSale>(`/sales/${saleId}`);
      setInvoiceViewTarget(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load invoice details');
      setInvoiceViewFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setInvoiceViewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedShopId || !highlightedSaleId || salesLoading) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightedSaleId}`;
    if (autoOpenedSaleIdRef.current === autoOpenKey) {
      return;
    }

    const match = sales.find((sale) => sale.id === highlightedSaleId);
    if (!match) {
      return;
    }

    autoOpenedSaleIdRef.current = autoOpenKey;
    void openInvoiceView(match.id);
  }, [highlightedSaleId, openInvoiceView, sales, salesLoading, selectedShopId]);

  const maybePrintInvoice = useCallback(async (sale: Pick<Sale, 'id' | 'invoiceNo' | 'fbrPosStatus' | 'fbrPosError'>) => {
    if (sale.fbrPosStatus === 'FAILED') {
      const detail = sale.fbrPosError?.trim() || 'FBR POS sync failed';
      message.warning(`${sale.invoiceNo} was saved, but FBR POS sync failed. Retry before using the final FBR bill. ${detail}`);
      return;
    }

    if (sale.fbrPosStatus === 'PENDING') {
      message.warning(`${sale.invoiceNo} was saved, but FBR POS sync is still pending. Retry before using the final FBR bill.`);
      return;
    }

    await openPrintDocument(`/sales/${sale.id}/print`);
  }, []);

  const printTaxInvoice = useCallback(async (sale: Pick<Sale, 'id'>) => {
    await openPrintDocument(`/sales/${sale.id}/tax-invoice-print`);
  }, []);

  const retryFbrPosSync = useCallback(
    async (saleId: string) => {
      setPageFeedback(null);
      try {
        const response = await api.post<{
          invoiceNo: string;
          fbrPosStatus: FbrPosStatusValue;
          fbrPosInvoiceNo?: string | null;
          fbrPosError?: string | null;
        }>(`/sales/${saleId}/fbr-pos/retry`);

        await loadSalesData();
        if (invoiceViewTarget?.id === saleId) {
          await openInvoiceView(saleId);
        }

        if (response.data.fbrPosStatus === 'SYNCED') {
          message.success(`FBR POS synced for ${response.data.invoiceNo}`);
          await openPrintDocument(`/sales/${saleId}/print`);
          return;
        }

        message.warning(
          response.data.fbrPosError?.trim() ||
            `FBR POS sync is ${fbrPosTagLabel(response.data.fbrPosStatus)} for ${response.data.invoiceNo}`
        );
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to retry FBR POS sync');
        showSalesPageError(detail);
        message.error(detail);
      }
    },
    [invoiceViewTarget?.id, loadSalesData, openInvoiceView, showSalesPageError]
  );

  const loadReturnRequests = useCallback(async () => {
    if (!selectedShopId || !isSystemAdmin) {
      setReturnRequests([]);
      return;
    }

    setReturnRequestsLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.get<SaleReturnRequest[]>('/sales/return-requests', {
        params: {
          shopId: selectedShopId,
          limit: 200
        }
      });
      setReturnRequests(res.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load return approval requests');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setReturnRequestsLoading(false);
    }
  }, [isSystemAdmin, selectedShopId, showSalesPageError]);

  useEffect(() => {
    setQuickItems([]);
    quickLabourForm.resetFields();
    setSalesFilters(DEFAULT_FILTERS);
    setDraftFilters(DEFAULT_DRAFT_FILTERS);
    setDrafts([]);
    setSelectedDraftId(null);
    setDraftQueueView('DEMAND');
    setDraftConfirmOpen(false);
    setDraftLineEditTarget(null);
    setReturnRequests([]);
    setReturnReviewTarget(null);
    setReturnReviewNotes('');
    setPageFeedback(null);
    quickSaleForm.resetFields();
    quickSaleForm.setFieldsValue({ pricingMode: 'RETAIL', paymentType: 'CASH' });
    quickItemForm.resetFields();
    quickItemForm.setFieldsValue({ quantity: 1, discount: 0 });
    draftCreateForm.resetFields();
    draftCreateForm.setFieldsValue({ pricingMode: 'RETAIL' });
    draftHeaderForm.resetFields();
    draftItemForm.resetFields();
    draftItemForm.setFieldsValue({ quantity: 1 });
    draftConfirmForm.resetFields();
    draftConfirmForm.setFieldsValue({ paymentType: 'CASH' });
    draftLineEditForm.resetFields();
    inlineCustomerForm.resetFields();
    setReturnTarget(null);
    setReturnReason('');
    void loadSalesData(DEFAULT_FILTERS);
    if (selectedShopId && selectedShop?.code === 'MAIN') {
      void loadDrafts(DEFAULT_DRAFT_FILTERS);
    }
  }, [draftCreateForm, draftConfirmForm, draftHeaderForm, draftItemForm, draftLineEditForm, inlineCustomerForm, quickItemForm, quickSaleForm, selectedShopId, selectedShop?.code]);

  useEffect(() => {
    if (!selectedShopId || !isSystemAdmin) {
      setReturnRequests([]);
      return;
    }

    void loadReturnRequests();
  }, [isSystemAdmin, loadReturnRequests, selectedShopId]);

  useEffect(() => {
    const currentPaidTotal = quickPaidTotalValue;
    const previousSuggested = lastQuickSuggestedPaidTotalRef.current;
    const shouldSyncPaidTotal =
      currentPaidTotal === undefined ||
      currentPaidTotal === null ||
      currentPaidTotal === '' ||
      Number(currentPaidTotal) === Number(previousSuggested ?? currentPaidTotal);

    if (shouldSyncPaidTotal) {
      quickSaleForm.setFieldsValue({ paidTotal: quickSuggestedPaidTotal });
    }

    lastQuickSuggestedPaidTotalRef.current = quickSuggestedPaidTotal;
  }, [quickPaidTotalValue, quickSaleForm, quickSuggestedPaidTotal]);

  useEffect(() => {
    if (!allowsCreditSales) {
      quickSaleForm.setFieldsValue({ paymentType: 'CASH', paidTotal: quickSuggestedPaidTotal });
    }
  }, [allowsCreditSales, quickSaleForm, quickSuggestedPaidTotal]);

  useEffect(() => {
    if (quickSelectedPaymentType === 'CREDIT') {
      quickSaleForm.setFieldsValue({ paidTotal: 0 });
      return;
    }

    if (quickSelectedPaymentType === 'CASH') {
      quickSaleForm.setFieldsValue({ paidTotal: quickSuggestedPaidTotal });
    }
  }, [quickSaleForm, quickSelectedPaymentType, quickSuggestedPaidTotal]);

  useEffect(() => {
    const selectedPartId = quickItemForm.getFieldValue('partId');
    if (!selectedPartId) {
      return;
    }

    quickItemForm.setFieldsValue({
      unitPrice: getPartSalePrice(selectedPartId, quickSelectedPricingMode)
    });
  }, [getPartSalePrice, quickItemForm, quickSelectedPricingMode]);

  useEffect(() => {
    if (!selectedDraft) {
      draftHeaderForm.resetFields();
      draftConfirmForm.resetFields();
      draftItemForm.resetFields();
      draftItemForm.setFieldsValue({ quantity: 1 });
      return;
    }

    draftHeaderForm.setFieldsValue({
      pricingMode: selectedDraft.pricingMode ?? 'RETAIL',
      notes: selectedDraft.notes ?? undefined
    });
    draftItemForm.resetFields();
    draftItemForm.setFieldsValue({ quantity: 1 });
    draftConfirmForm.setFieldsValue({
      discountTotal: 0,
      taxTotal: 0,
      paidTotal: selectedDraft.netTotal,
      paymentType: 'CASH',
      notes: selectedDraft.notes ?? undefined
    });
    lastDraftSuggestedPaidTotalRef.current = selectedDraft.netTotal;
  }, [draftConfirmForm, draftHeaderForm, draftItemForm, selectedDraft]);

  useEffect(() => {
    if (selectedDraft?.draftStage) {
      setDraftQueueView(selectedDraft.draftStage);
    }
  }, [selectedDraft]);

  useEffect(() => {
    if (!allowsCreditSales && draftConfirmOpen) {
      draftConfirmForm.setFieldsValue({ paymentType: 'CASH', paidTotal: selectedDraftPreviewNet });
    }
  }, [allowsCreditSales, draftConfirmForm, draftConfirmOpen, selectedDraftPreviewNet]);

  useEffect(() => {
    if (!selectedDraft || !draftConfirmOpen) {
      return;
    }

    const currentPaidTotal = draftConfirmPaidTotal;
    const previousSuggested = lastDraftSuggestedPaidTotalRef.current;
    const shouldSyncPaidTotal =
      currentPaidTotal === undefined ||
      currentPaidTotal === null ||
      currentPaidTotal === '' ||
      Number(currentPaidTotal) === Number(previousSuggested ?? currentPaidTotal);

    if (shouldSyncPaidTotal) {
      draftConfirmForm.setFieldsValue({ paidTotal: selectedDraftPreviewNet });
    }

    lastDraftSuggestedPaidTotalRef.current = selectedDraftPreviewNet;
  }, [draftConfirmForm, draftConfirmOpen, draftConfirmPaidTotal, selectedDraft, selectedDraftPreviewNet]);

  useEffect(() => {
    if (!selectedDraft || !draftConfirmOpen) {
      return;
    }

    if (draftConfirmPaymentType === 'CREDIT') {
      draftConfirmForm.setFieldsValue({ paidTotal: 0 });
      return;
    }

    if (draftConfirmPaymentType === 'CASH') {
      draftConfirmForm.setFieldsValue({ paidTotal: selectedDraftPreviewNet });
    }
  }, [draftConfirmForm, draftConfirmOpen, draftConfirmPaymentType, selectedDraft, selectedDraftPreviewNet]);

  useEffect(() => {
    if (!selectedDraft) {
      return;
    }

    const selectedPartId = draftItemForm.getFieldValue('partId');
    if (!selectedPartId) {
      return;
    }

    draftItemForm.setFieldsValue({
      unitPrice: getPartSalePrice(selectedPartId, draftHeaderPricingMode)
    });
  }, [draftHeaderPricingMode, draftItemForm, getPartSalePrice, selectedDraft]);

  const confirmDuplicatePartEntry = async (
    prompt: Omit<DuplicatePartPrompt, 'context'> & { context: 'quick' | 'draft' }
  ) =>
    new Promise<boolean>((resolve) => {
      if (duplicatePartResolverRef.current) {
        duplicatePartResolverRef.current(false);
      }
      duplicatePartResolverRef.current = resolve;
      setDuplicatePartPrompt(prompt);
    });

  const resolveDuplicatePartPrompt = async (value: boolean) => {
    const resolver = duplicatePartResolverRef.current;
    const prompt = duplicatePartPrompt;
    duplicatePartResolverRef.current = null;
    setDuplicatePartPrompt(null);

    if (!resolver || !prompt) {
      return;
    }

    if (!value) {
      resolver(false);
      return;
    }

    if (prompt.context === 'quick') {
      setQuickItems((prev) =>
        prev.map((entry) =>
          entry.partId === prompt.part.id
            ? {
                ...entry,
                quantity: Number(entry.quantity) + Number(prompt.quantityToAdd),
                discount: Number(entry.discount) + Number(prompt.newDiscount)
              }
            : entry
        )
      );
      message.success('Existing part quantity increased');
      resolver(true);
      return;
    }

    if (!prompt.draftId || !prompt.lineId) {
      resolver(false);
      return;
    }

    try {
      setPageFeedback(null);
      const res = await api.patch<SaleDraft>(`/sales/drafts/${prompt.draftId}/items/${prompt.lineId}`, {
        quantity: Number(prompt.currentQuantity) + Number(prompt.quantityToAdd),
        unitPrice: Number(prompt.currentUnitPrice ?? 0)
      });
      syncDraftResponse(res.data);
      draftItemForm.resetFields();
      draftItemForm.setFieldsValue({ quantity: 1 });
      showSalesPageSuccess('Existing draft line quantity increased.');
      message.success('Existing draft line quantity increased');
      resolver(true);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update existing draft line');
      showSalesPageError(detail);
      message.error(detail);
      resolver(false);
    }
  };

  useEffect(() => {
    return () => {
      if (duplicatePartResolverRef.current) {
        duplicatePartResolverRef.current(false);
        duplicatePartResolverRef.current = null;
      }
    };
  }, []);

  const addQuickItem = async () => {
    const values = await quickItemForm.validateFields();
    const part = parts.find((entry) => entry.id === values.partId);
    if (!part) {
      message.error('Select a valid part');
      return;
    }

    const requestedQuantity = Number(values.quantity);
    const availableForImmediateSale = getImmediateAvailableQuantityForPart(part);

    const existingLine = quickItems.find((entry) => entry.partId === part.id);
    const finalRequestedQuantity = existingLine ? Number(existingLine.quantity) + requestedQuantity : requestedQuantity;
    if (finalRequestedQuantity > availableForImmediateSale) {
      message.error(
        `Only ${availableForImmediateSale} qty is available right now for ${part.code} - ${part.name}.`
      );
      return;
    }

    if (existingLine) {
      const shouldAddMore = await confirmDuplicatePartEntry({
        context: 'quick',
        part,
        quantityToAdd: requestedQuantity,
        newDiscount: Number(values.discount ?? 0),
        currentQuantity: Number(existingLine.quantity)
      });
      if (!shouldAddMore) {
        message.info('Part entry kept unchanged');
      }
      quickItemForm.resetFields();
      quickItemForm.setFieldsValue({ quantity: 1, discount: 0 });
      return;
    }

    setQuickItems((prev) => [
      ...prev,
      {
        partId: part.id,
        itemType: 'PART' as const,
        description: part.name,
        quantity: requestedQuantity,
        unitPrice: Number(values.unitPrice ?? getPartSalePrice(part.id, quickSelectedPricingMode)),
        discount: Number(values.discount ?? 0)
      }
    ]);

    quickItemForm.resetFields();
    quickItemForm.setFieldsValue({ quantity: 1, discount: 0 });
  };

  const addQuickLabourItem = () => {
    const values = quickLabourForm.getFieldsValue() as {
      labourDescription?: string;
      labourQty?: number;
      labourUnitPrice?: number;
      labourDiscount?: number;
    };
    const desc = values.labourDescription?.trim();
    if (!desc) {
      message.error('Enter a description for the labour item');
      return;
    }
    const qty = Number(values.labourQty ?? 1);
    const unitPrice = Number(values.labourUnitPrice ?? 0);
    if (unitPrice <= 0) {
      message.error('Unit price must be greater than 0 for a labour charge');
      return;
    }
    setQuickItems((prev) => [
      ...prev,
      {
        itemType: 'LABOUR' as const,
        description: desc,
        quantity: qty,
        unitPrice,
        discount: Number(values.labourDiscount ?? 0)
      }
    ]);
    quickLabourForm.resetFields();
    quickLabourForm.setFieldsValue({ labourQty: 1, labourDiscount: 0 });
  };

  const createQuickSale = async (values: {
    customerId?: string;
    pricingMode?: SalePricingModeValue;
    paymentType?: SalePaymentType;
    discountTotal?: number;
    taxTotal?: number;
    paidTotal?: number;
  }) => {
    if (!selectedShopId || quickItems.length === 0) {
      message.error('Add at least one sale item (part or labour)');
      return;
    }

    const invoiceDue = Math.max(0, quickSuggestedPaidTotal - Number(values.paidTotal ?? quickSuggestedPaidTotal));
    if (!allowsCreditSales && invoiceDue > 0) {
      message.error('MH works as POS only. Credit or partial sales are not allowed.');
      return;
    }
    if (invoiceDue > 0 && !values.customerId) {
      message.error('Customer is required for credit sale');
      return;
    }

    // Stock check only applies to parts (labour items have no inventory)
    const stockIssues = quickItems
      .filter((item) => item.itemType === 'PART')
      .map((item) => {
        const part = parts.find((entry) => entry.id === item.partId);
        const availableQty = getImmediateAvailableQuantityForPart(part);
        const requiredQty = Number(item.quantity ?? 0);
        if (availableQty >= requiredQty) {
          return null;
        }
        return `${part?.code ?? 'PART'} - ${item.description}: available ${availableQty}, required ${requiredQty}`;
      })
      .filter((entry): entry is string => Boolean(entry));

    if (stockIssues.length > 0) {
      message.error(
        stockIssues.length === 1
          ? `Sale cannot be saved because stock is short. ${stockIssues[0]}`
          : `Sale cannot be saved because stock is short for these items: ${stockIssues.join(' | ')}`
      );
      return;
    }

    setPageFeedback(null);
    const payload = {
      shopId: selectedShopId,
      customerId: values.customerId,
      invoiceType: 'QUICK',
      pricingMode: supportsWholesalePricing ? (values.pricingMode ?? 'RETAIL') : 'RETAIL',
      discountTotal: values.discountTotal || 0,
      taxTotal: values.taxTotal || 0,
      paidTotal: values.paidTotal,
      // Strip frontend-only `itemType` before sending to API
      items: quickItems.map(({ itemType: _type, ...rest }) => rest)
    };
    try {
      const res = await api.post<Sale>('/sales', payload);
      message.success('Sale created');
      setQuickItems([]);
      quickSaleForm.resetFields();
      quickSaleForm.setFieldsValue({ pricingMode: 'RETAIL', paymentType: 'CASH' });
      quickLabourForm.resetFields();
      await loadSalesData();
      showSalesPageSuccess(`Invoice ${res.data.invoiceNo} created successfully.`);
      await maybePrintInvoice(res.data);
    } catch (error: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const status = (error as any)?.response?.status;
      const detail = getApiErrorMessage(error as Error, 'Failed to create sale');
      if (status === 428) {
        setWholesaleDemandWarning(detail);
        setWholesaleDemandPendingPayload(payload);
      } else if (status === 422) {
        // Below current cost but above FIFO cost — admin must acknowledge
        setPriceOverrideWarning(detail);
        setPriceOverridePendingPayload(payload);
      } else {
        showSalesPageError(detail);
        message.error(detail);
      }
    }
  };

  const confirmPriceOverride = async () => {
    if (!priceOverridePendingPayload) return;
    try {
      const res = await api.post<Sale>('/sales', { ...priceOverridePendingPayload, adminPriceOverride: true });
      setPriceOverrideWarning(null);
      setPriceOverridePendingPayload(null);
      message.success('Sale created with admin price override');
      setQuickItems([]);
      quickSaleForm.resetFields();
      quickSaleForm.setFieldsValue({ pricingMode: 'RETAIL', paymentType: 'CASH' });
      quickLabourForm.resetFields();
      await loadSalesData();
      showSalesPageSuccess(`Invoice ${res.data.invoiceNo} created successfully.`);
      await maybePrintInvoice(res.data);
    } catch (error: unknown) {
      const detail = getApiErrorMessage(error as Error, 'Failed to create sale');
      showSalesPageError(detail);
      message.error(detail);
      setPriceOverrideWarning(null);
      setPriceOverridePendingPayload(null);
    }
  };

  const confirmWholesaleDemandOverride = async () => {
    if (!wholesaleDemandPendingPayload) return;
    try {
      const res = await api.post<Sale>('/sales', {
        ...wholesaleDemandPendingPayload,
        wholesaleDemandOverride: true
      });
      setWholesaleDemandWarning(null);
      setWholesaleDemandPendingPayload(null);
      message.success('Sale created with Main Store demand caution acknowledged');
      setQuickItems([]);
      quickSaleForm.resetFields();
      quickSaleForm.setFieldsValue({ pricingMode: 'RETAIL', paymentType: 'CASH' });
      quickLabourForm.resetFields();
      await loadSalesData();
      showSalesPageSuccess(`Invoice ${res.data.invoiceNo} created successfully.`);
      await maybePrintInvoice(res.data);
    } catch (error: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const status = (error as any)?.response?.status;
      const detail = getApiErrorMessage(error as Error, 'Failed to create sale');
      if (status === 422) {
        setWholesaleDemandWarning(null);
        setPriceOverrideWarning(detail);
        setPriceOverridePendingPayload({
          ...wholesaleDemandPendingPayload,
          wholesaleDemandOverride: true
        });
      } else {
        showSalesPageError(detail);
        message.error(detail);
        setWholesaleDemandWarning(null);
        setWholesaleDemandPendingPayload(null);
      }
    }
  };

  const openDraftCreateModal = () => {
    draftCreateForm.resetFields();
    draftCreateForm.setFieldsValue({ pricingMode: 'RETAIL' });
    setDraftCreateOpen(true);
  };

  const createDraftDemand = async (values: { customerId: string; pricingMode?: SalePricingModeValue; notes?: string }) => {
    if (!selectedShopId) {
      return;
    }

    const existingDraft = findActiveDraftForCustomer(values.customerId);
    if (existingDraft) {
      const customer = customers.find((entry) => entry.id === values.customerId) ?? existingDraft.customer;
      const customerLabel = getCustomerDisplayName(customer);
      const stageLabel = draftStageLabel(existingDraft.draftStage);
      draftCreateForm.setFields([{ name: 'customerId', errors: [`${customerLabel} is already in process on ${existingDraft.invoiceNo} (${stageLabel}).`] }]);
      message.error(`${customerLabel} already has draft demand ${existingDraft.invoiceNo} in process. Complete or cancel it first.`);
      return;
    }

    setDraftCreateSubmitting(true);
    setPageFeedback(null);
    try {
      const res = await api.post<SaleDraft>('/sales/drafts', {
        shopId: selectedShopId,
        customerId: values.customerId,
        pricingMode: supportsWholesalePricing ? (values.pricingMode ?? 'RETAIL') : 'RETAIL',
        notes: values.notes?.trim() || undefined
      });
      syncDraftResponse(res.data);
      setDraftCreateOpen(false);
      draftCreateForm.resetFields();
      showSalesPageSuccess(`Draft demand ${res.data.invoiceNo} created successfully.`);
      message.success(`Draft demand ${res.data.invoiceNo} created`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create draft demand');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftCreateSubmitting(false);
    }
  };

  const submitInlineCustomer = async () => {
    if (!selectedShopId) {
      return;
    }

    const values = await inlineCustomerForm.validateFields();
    const phone = normalizeCustomerPhone(values.phone);
    const existingCustomer = customers.find((customer) => normalizeCustomerPhone(customer.phone) === phone);
    if (existingCustomer) {
      message.error(`ERROR: Contact Number ${phone} is already assigned to customer ${existingCustomer.fullName}.`);
      return;
    }

    setInlineCustomerSubmitting(true);
    setPageFeedback(null);
    try {
      const res = await api.post<Customer>('/customers', {
        shopId: selectedShopId,
        businessName: values.businessName.trim(),
        fullName: values.fullName.trim(),
        phone,
        address: values.address.trim(),
        region: values.region.trim(),
        salesManagerName: String(values.salesManagerName ?? '').trim()
      });
      setCustomers((prev) => {
        const nextCustomers = [res.data, ...prev.filter((customer) => customer.id !== res.data.id)];
        if (selectedShopId) {
          const cached = salesMasterCacheRef.current.get(selectedShopId);
          if (cached) {
            salesMasterCacheRef.current.set(selectedShopId, {
              ...cached,
              customers: nextCustomers,
              loadedAt: Date.now()
            });
          }
        }
        return nextCustomers;
      });
      draftCreateForm.setFieldsValue({ customerId: res.data.id });
      setInlineCustomerOpen(false);
      inlineCustomerForm.resetFields();
      showSalesPageSuccess(`Customer ${getCustomerDisplayName(res.data)} added successfully.`);
      message.success(`Customer ${res.data.fullName} added`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to add customer');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setInlineCustomerSubmitting(false);
    }
  };

  const saveDraftHeader = async () => {
    if (!selectedDraft) {
      message.info('Select a draft demand first');
      return;
    }

    const values = await draftHeaderForm.validateFields();
    setDraftActionLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.patch<SaleDraft>(`/sales/drafts/${selectedDraft.id}`, {
        pricingMode: supportsWholesalePricing ? (values.pricingMode ?? 'RETAIL') : 'RETAIL',
        notes: values.notes?.trim() || null
      });
      syncDraftResponse(res.data);
      showSalesPageSuccess(`Draft ${res.data.invoiceNo} updated successfully.`);
      message.success('Draft demand updated');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update draft demand');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const moveDraftToStage = async (stage: DraftStage) => {
    if (!selectedDraft) {
      message.info('Select a draft demand first');
      return;
    }

    setDraftActionLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.post<SaleDraft>(`/sales/drafts/${selectedDraft.id}/stage`, { stage });
      syncDraftResponse(res.data);
      showSalesPageSuccess(`Draft ${res.data.invoiceNo} moved to ${draftStageLabel(stage)}.`);
      message.success(`Draft moved to ${draftStageLabel(stage)}`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to move draft stage');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const addDraftItem = async () => {
    if (!selectedDraft) {
      message.info('Select a draft demand first');
      return;
    }

    const values = await draftItemForm.validateFields();
    const requestedQuantity = Number(values.quantity);
    const part = parts.find((entry) => entry.id === values.partId);
    if (!part) {
      message.error('Select a valid part');
      return;
    }

    const existingLine = selectedDraft.items.find((entry) => entry.partId === part.id);
    const availableForDraft = getDraftPartAvailability(part.id, existingLine ? Number(existingLine.quantity) : 0);
    const finalRequestedQuantity = existingLine ? Number(existingLine.quantity) + requestedQuantity : requestedQuantity;

    if (finalRequestedQuantity > availableForDraft) {
      message.error(`Only ${availableForDraft} qty is available to place in draft for ${part.code} - ${part.name}.`);
      return;
    }

    if (existingLine) {
      const shouldAddMore = await confirmDuplicatePartEntry({
        context: 'draft',
        part,
        quantityToAdd: requestedQuantity,
        currentQuantity: Number(existingLine.quantity),
        draftId: selectedDraft.id,
        lineId: existingLine.id,
        currentUnitPrice: Number(existingLine.unitPrice)
      });
      if (!shouldAddMore) {
        message.info('Draft line kept unchanged');
      }
      return;
    }

    setDraftActionLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.post<SaleDraft>(`/sales/drafts/${selectedDraft.id}/items`, {
        partId: values.partId,
        quantity: requestedQuantity,
        unitPrice: Number(values.unitPrice ?? getPartSalePrice(values.partId, draftHeaderPricingMode))
      });
      syncDraftResponse(res.data);
      draftItemForm.resetFields();
      draftItemForm.setFieldsValue({ quantity: 1 });
      showSalesPageSuccess(`Part added to ${res.data.invoiceNo}.`);
      message.success('Part added to draft demand');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to add part to draft demand');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const openDraftLineEditor = (line: DraftSaleLine) => {
    if (!selectedDraft) {
      return;
    }
    setDraftLineEditTarget({ draftId: selectedDraft.id, line });
    draftLineEditForm.setFieldsValue({
      quantity: line.quantity,
      unitPrice: Number(line.unitPrice)
    });
  };

  const submitDraftLineEdit = async () => {
    if (!draftLineEditTarget) {
      return;
    }

    const values = await draftLineEditForm.validateFields();
    const partId = draftLineEditTarget.line.partId;
    const part = parts.find((entry) => entry.id === partId);
    const requestedQuantity = Number(values.quantity);
    const availableForDraft = getDraftPartAvailability(partId ?? undefined, Number(draftLineEditTarget.line.quantity));

    if (requestedQuantity > availableForDraft) {
      message.error(`Only ${availableForDraft} qty is available to keep in draft for ${part?.code ?? 'this part'}.`);
      return;
    }

    setDraftActionLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.patch<SaleDraft>(
        `/sales/drafts/${draftLineEditTarget.draftId}/items/${draftLineEditTarget.line.id}`,
        {
          quantity: requestedQuantity,
          unitPrice: Number(values.unitPrice)
        }
      );
      syncDraftResponse(res.data);
      setDraftLineEditTarget(null);
      showSalesPageSuccess('Draft line updated successfully.');
      message.success('Draft line updated');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update draft line');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const removeDraftLine = async (line: DraftSaleLine) => {
    if (!selectedDraft) {
      return;
    }
    setDraftActionLoading(true);
    setPageFeedback(null);
    try {
      const res = await api.delete<SaleDraft>(`/sales/drafts/${selectedDraft.id}/items/${line.id}`);
      syncDraftResponse(res.data);
      showSalesPageSuccess('Draft line removed successfully.');
      message.success('Draft line removed');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to remove draft line');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const cancelDraftDemand = (targetDraft?: SaleDraft | null) => {
    const activeDraft = targetDraft ?? selectedDraft;
    if (!activeDraft) {
      return;
    }
    if (activeDraft.items.length > 0) {
      const detail = `Only blank drafts can be cancelled. Remove all ${activeDraft.items.length} draft line${
        activeDraft.items.length === 1 ? '' : 's'
      } from ${activeDraft.invoiceNo} first.`;
      setDraftCancelFeedback({ type: 'error', message: detail });
      showSalesPageError(detail);
      message.error(detail);
      return;
    }
    setDraftCancelFeedback(null);
    setDraftCancelTarget(activeDraft);
  };

  const submitCancelDraftDemand = async () => {
    if (!draftCancelTarget) {
      return;
    }
    if (draftCancelTarget.items.length > 0) {
      const detail = `Only blank drafts can be cancelled. Remove all ${draftCancelTarget.items.length} draft line${
        draftCancelTarget.items.length === 1 ? '' : 's'
      } from ${draftCancelTarget.invoiceNo} first.`;
      setDraftCancelFeedback({ type: 'error', message: detail });
      showSalesPageError(detail);
      message.error(detail);
      return;
    }

    setDraftActionLoading(true);
    setPageFeedback(null);
    setDraftCancelFeedback(null);
    try {
      const res = await api.post<SaleDraft>(`/sales/drafts/${draftCancelTarget.id}/cancel`, {});
      syncDraftResponse(res.data);
      message.success(`Draft ${draftCancelTarget.invoiceNo} cancelled`);
      await Promise.all([loadSalesData(), loadDrafts()]);
      showSalesPageWarning(`Draft ${draftCancelTarget.invoiceNo} cancelled.`);
      setDraftCancelTarget(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to cancel draft demand');
      setDraftCancelFeedback({ type: 'error', message: detail });
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftActionLoading(false);
    }
  };

  const openDraftConfirm = () => {
    if (!selectedDraft) {
      message.info('Select a draft demand first');
      return;
    }
    if (selectedDraft.items.length === 0) {
      message.error('Add at least one item before tallying the bill');
      return;
    }
    if (draftOverbookedLines.length > 0) {
      message.error('Resolve overbooked draft lines before tallying the invoice');
      return;
    }

    draftConfirmForm.setFieldsValue({
      discountTotal: 0,
      taxTotal: 0,
      paidTotal: selectedDraft.netTotal,
      paymentType: 'CASH',
      notes: selectedDraft.notes ?? undefined
    });
    lastDraftSuggestedPaidTotalRef.current = selectedDraft.netTotal;
    setDraftConfirmError(null);
    setDraftConfirmOpen(true);
  };

  const submitDraftConfirm = async () => {
    if (!selectedDraft) {
      return;
    }

    setDraftConfirmError(null);

    let values: {
      discountTotal?: number;
      taxTotal?: number;
      paidTotal?: number;
      notes?: string;
    };
    try {
      values = await draftConfirmForm.validateFields();
    } catch {
      setDraftConfirmError('Please complete the tally form correctly before saving the invoice.');
      return;
    }

    const stockIssues = selectedDraft.items
      .filter((item) => item.partId)
      .map((item) => {
        const availableQty = getDraftPartAvailability(item.partId ?? undefined, Number(item.quantity ?? 0));
        const requiredQty = Number(item.quantity ?? 0);
        if (availableQty >= requiredQty) {
          return null;
        }
        return `${item.part?.code ?? 'PART'} - ${item.description}: available ${availableQty}, required ${requiredQty}`;
      })
      .filter((entry): entry is string => Boolean(entry));

    if (stockIssues.length > 0) {
      const detail =
        stockIssues.length === 1
          ? `Invoice cannot be saved because stock is short. ${stockIssues[0]}`
          : `Invoice cannot be saved because stock is short for these items: ${stockIssues.join(' | ')}`;
      setDraftConfirmError(detail);
      message.error(detail);
      return;
    }

    const dueAmount = Math.max(0, selectedDraftPreviewNet - Number(values.paidTotal ?? selectedDraftPreviewNet));
    if (dueAmount > 0 && !selectedDraft.customerId) {
      const detail = 'Customer is required for credit sale';
      setDraftConfirmError(detail);
      message.error(detail);
      return;
    }

    setDraftConfirmSubmitting(true);
    setPageFeedback(null);
    try {
      const res = await api.post<Sale>(`/sales/drafts/${selectedDraft.id}/confirm`, {
        discountTotal: Number(values.discountTotal ?? 0),
        taxTotal: Number(values.taxTotal ?? 0),
        paidTotal: Number(values.paidTotal ?? selectedDraftPreviewNet),
        notes: values.notes?.trim() || undefined
      });
      message.success(`Invoice ${res.data.invoiceNo} saved`);
      setDraftConfirmError(null);
      setDraftConfirmOpen(false);
      await Promise.all([loadSalesData(), loadDrafts()]);
      showSalesPageSuccess(`Invoice ${res.data.invoiceNo} saved and ready to print.`);
      await maybePrintInvoice(res.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to confirm draft invoice');
      setDraftConfirmError(detail);
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setDraftConfirmSubmitting(false);
    }
  };

  const submitReturnInvoice = async () => {
    if (!returnTarget) {
      return;
    }

    const reason = returnReason.trim();
    if (reason.length < 5) {
      message.error('Return reason is required (minimum 5 characters)');
      return;
    }

    const selectedItems = (returnTarget.items ?? [])
      .map((item) => ({
        saleItemId: item.id,
        quantity: Number(returnQtyByItemId[item.id] ?? 0)
      }))
      .filter((item) => item.quantity > 0);

    if (selectedItems.length === 0) {
      message.error('Select at least one bill item and enter a return qty');
      return;
    }

    setReturnSubmitting(true);
    setPageFeedback(null);
    try {
      await api.post(`/sales/${returnTarget.id}/return`, { reason, items: selectedItems });
      message.success(`Return approval requested for ${returnTarget.invoiceNo}`);
      setReturnTarget(null);
      setReturnReason('');
      setReturnQtyByItemId({});
      await Promise.all([loadSalesData(), loadReturnRequests()]);
      showSalesPageSuccess(`Return approval requested for ${returnTarget.invoiceNo}.`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to request invoice return');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setReturnSubmitting(false);
    }
  };

  const submitReturnRequestReview = async (decision: 'APPROVE' | 'REJECT') => {
    if (!returnReviewTarget) {
      return;
    }

    const reviewNotes = returnReviewNotes.trim();
    if (decision === 'REJECT' && reviewNotes.length < 5) {
      message.error('Review notes are required to reject a return request');
      return;
    }

    setReturnReviewSubmitting(true);
    setPageFeedback(null);
    try {
      await api.post(`/sales/return-requests/${returnReviewTarget.id}/review`, {
        decision,
        reviewNotes: reviewNotes || undefined
      });
      const successMessage =
        decision === 'APPROVE'
          ? `Return approved for ${returnReviewTarget.sale?.invoiceNo ?? returnReviewTarget.requestNo}.`
          : `Return request ${returnReviewTarget.requestNo} rejected.`;
      message.success(
        decision === 'APPROVE'
          ? `Return approved for ${returnReviewTarget.sale?.invoiceNo ?? returnReviewTarget.requestNo}`
          : `Return request ${returnReviewTarget.requestNo} rejected`
      );
      setReturnReviewTarget(null);
      setReturnReviewNotes('');
      await Promise.all([loadSalesData(), loadReturnRequests()]);
      showSalesPageSuccess(successMessage);
    } catch (error) {
      const detail = getApiErrorMessage(
        error,
        decision === 'APPROVE' ? 'Failed to approve return request' : 'Failed to reject return request'
      );
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setReturnReviewSubmitting(false);
    }
  };

  const openCreditSaleVoidModal = (sale: Pick<Sale, 'id' | 'invoiceNo' | 'manualBookNo' | 'manualPageNo'>) => {
    setCreditSaleVoidModalState({
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      manualBookNo: sale.manualBookNo,
      manualPageNo: sale.manualPageNo
    });
    setCreditSaleVoidReason('');
  };

  const submitCreditSaleVoidRequest = async () => {
    if (!creditSaleVoidModalState) {
      return;
    }

    const reason = creditSaleVoidReason.trim();
    if (reason.length < 5) {
      message.error('Credit sale void reason is required (minimum 5 characters)');
      return;
    }

    setCreditSaleVoidSubmitting(true);
    setPageFeedback(null);
    try {
      await api.post(`/sales/${creditSaleVoidModalState.saleId}/credit-void-request`, { reason });
      const successMessage = `Credit sale void approval requested for ${creditSaleVoidModalState.invoiceNo}.`;
      message.success(successMessage);
      setCreditSaleVoidModalState(null);
      setCreditSaleVoidReason('');
      await loadSalesData();
      if (invoiceViewTarget?.id === creditSaleVoidModalState.saleId) {
        await openInvoiceView(creditSaleVoidModalState.saleId);
      }
      showSalesPageSuccess(successMessage);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to request credit sale void');
      showSalesPageError(detail);
      message.error(detail);
    } finally {
      setCreditSaleVoidSubmitting(false);
    }
  };

  const getLatestVoucherEditRequest = (sale: { voucherEditRequests?: CreditVoucherEditRequest[] | null }) =>
    sale?.voucherEditRequests?.[0] ?? null;

  const openVoucherEditModal = (sale: Sale | InvoiceViewSale) => {
    if (!sale.manualBookNo || !sale.manualPageNo) return;
    setVoucherEditModalState({
      saleId: sale.id,
      invoiceNo: sale.invoiceNo,
      currentBookNo: sale.manualBookNo,
      currentPageNo: sale.manualPageNo,
      paidTotal: sale.paidTotal,
      dueTotal: sale.dueTotal
    });
    setVoucherEditNewBookNo(null);
    setVoucherEditNewPageNo(null);
    setVoucherEditReason('');
    setVoucherEditDetailNotes('');
  };

  const submitVoucherEditRequest = async () => {
    if (!voucherEditModalState) return;
    if (!voucherEditNewBookNo || !voucherEditNewPageNo) {
      message.error('Please enter the new book and page number.');
      return;
    }
    const reason = voucherEditReason.trim();
    if (reason.length < 5) {
      message.error('Reason is required (minimum 5 characters).');
      return;
    }
    setVoucherEditSubmitting(true);
    try {
      await api.post(`/sales/${voucherEditModalState.saleId}/voucher-edit-request`, {
        newBookNo: voucherEditNewBookNo,
        newPageNo: voucherEditNewPageNo,
        reason,
        detailNotes: voucherEditDetailNotes.trim() || undefined
      });
      message.success(`Voucher edit request submitted for ${voucherEditModalState.invoiceNo}.`);
      setVoucherEditModalState(null);
      await loadSalesData();
      if (invoiceViewTarget?.id === voucherEditModalState.saleId) {
        await openInvoiceView(voucherEditModalState.saleId);
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to submit voucher edit request'));
    } finally {
      setVoucherEditSubmitting(false);
    }
  };

  const renderCreditSaleVoidButton = (sale: Sale | InvoiceViewSale) => {
    if (!canRequestCreditSaleVoid || !sale.manualBookNo || !sale.manualPageNo) {
      return null;
    }

    const latestRequest = getLatestCreditSaleVoidRequest(sale);
    const latestReturnRequest = 'returnRequests' in sale ? getLatestReturnRequest(sale) : null;
    const disabled =
      sale.status !== 'CONFIRMED' ||
      latestRequest?.status === 'REQUESTED' ||
      latestRequest?.status === 'APPROVED' ||
      latestReturnRequest?.status === 'REQUESTED';

    return (
      <Button
        size="small"
        danger
        disabled={disabled}
        onClick={() =>
          openCreditSaleVoidModal({
            id: sale.id,
            invoiceNo: sale.invoiceNo,
            manualBookNo: sale.manualBookNo,
            manualPageNo: sale.manualPageNo
          })
        }
      >
        Request Credit Void
      </Button>
    );
  };

  const renderVoucherEditButton = (sale: Sale | InvoiceViewSale) => {
    if (!canRequestCreditSaleVoid || !sale.manualBookNo || !sale.manualPageNo) return null;
    const latest = getLatestVoucherEditRequest(sale);
    const disabled = sale.status !== 'CONFIRMED' || latest?.status === 'REQUESTED';
    return (
      <Button
        size="small"
        disabled={disabled}
        onClick={() => openVoucherEditModal(sale)}
      >
        {latest?.status === 'REQUESTED' ? 'Edit Voucher Pending' : 'Edit Voucher B#/P#'}
      </Button>
    );
  };

  const buildDraftMenuItems = (): MenuProps['items'] => [
    {
      key: 'print-demand',
      label: 'Print Draft Demand'
    },
    {
      key: 'cancel',
      label: 'Cancel Draft',
      danger: true
    }
  ];

  const handleDraftMenuClick = async (draft: SaleDraft, key: string) => {
    if (key === 'print-demand') {
      await openPrintDocument(`/sales/drafts/${draft.id}/print`);
      return;
    }

    if (key === 'cancel') {
      cancelDraftDemand(draft);
    }
  };

  const renderQuickSaleCard = () => (
    <Card title="Create Sale Invoice">
      <Form form={quickSaleForm} layout="vertical" onFinish={createQuickSale}>
        {(isMainStore || supportsWholesalePricing) ? (
          <Card
            size="small"
            title="Pricing & Credit Section"
            style={{ marginBottom: 12 }}
            extra={<Typography.Text type="secondary">Retail, wholesale, cash and credit control</Typography.Text>}
          >
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="pricingMode" label="Price Tier" initialValue="RETAIL">
                  <Select
                    options={[
                      { value: 'RETAIL', label: 'Retail Price' },
                      ...(supportsWholesalePricing ? [{ value: 'WHOLESALE', label: 'Wholesale Price' }] : [])
                    ]}
                  />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="paymentType" label="Payment Type" initialValue="CASH">
                  <Select
                    options={salePaymentTypeOptions}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>
        ) : null}
        <Form.Item name="customerId" label="Customer">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={customerSelectOptions}
          />
        </Form.Item>
        <Card size="small" title="Add Part">
          <Form form={quickItemForm} layout="vertical">
            <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
              <Select
                showSearch
                placeholder="Search by code, part name, or shelf"
                optionRender={renderPartSelectOption}
                filterOption={(input, option) => matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)}
                options={partSelectOptions}
                popupClassName="sales-part-select-dropdown"
                popupMatchSelectWidth={640}
                listHeight={420}
                onChange={(partId) => {
                  quickItemForm.setFieldsValue({
                    quantity: Number(quickItemForm.getFieldValue('quantity') ?? 1) || 1,
                    unitPrice: getPartSalePrice(partId, quickSelectedPricingMode),
                    discount: Number(quickItemForm.getFieldValue('discount') ?? 0) || 0
                  });
                }}
              />
            </Form.Item>
            {selectedQuickPart ? (
              <div className="sales-part-selected-card">
                <div className="sales-part-selected-card__title">
                  <Typography.Text strong>{selectedQuickPart.code}</Typography.Text>
                  <Typography.Text>{selectedQuickPart.name}</Typography.Text>
                </div>
                <Space wrap size={8} className="sales-stock-badges">
                  <Tag color={getImmediateAvailableQuantityForPart(selectedQuickPart) > 0 ? 'green' : 'red'}>
                    Available {getImmediateAvailableQuantityForPart(selectedQuickPart)}
                  </Tag>
                  <Tag color="blue">On Hand {Number(selectedQuickPart.stockQuantity ?? 0)}</Tag>
                  <Tag color={Number(selectedQuickPart.reservedQuantity ?? 0) > 0 ? 'gold' : 'default'}>
                    Reserved {Number(selectedQuickPart.reservedQuantity ?? 0)}
                  </Tag>
                  <Tag color="cyan">Retail {money(selectedQuickPart.salePrice)}</Tag>
                  {supportsWholesalePricing ? (
                    <Tag color="purple">Wholesale {money(getEffectiveWholesalePrice(selectedQuickPart))}</Tag>
                  ) : null}
                  {isMainStore && selectedQuickPartReserve && selectedQuickPartReserve.reserveQty > 0 ? (
                    <Tag color="magenta">Monthly Reserve {selectedQuickPartReserve.reserveQty}</Tag>
                  ) : null}
                  {isMainStore && selectedQuickPartReserve && selectedQuickPartReserve.onOrderQty > 0 ? (
                    <Tag color="gold">On Order {selectedQuickPartReserve.onOrderQty}</Tag>
                  ) : null}
                  {selectedQuickPart.shelf ? <Tag color="geekblue">Shelf {selectedQuickPart.shelf}</Tag> : null}
                </Space>
              </div>
            ) : null}
            <Space style={{ display: 'flex' }}>
              <Form.Item name="quantity" label="Qty" rules={[{ required: true }]} initialValue={1} style={{ flex: 1 }}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="unitPrice" label="Unit Price" style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="discount" label="Discount" initialValue={0} style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
            <Button onClick={() => void addQuickItem()}>Add Part</Button>
          </Form>
        </Card>

        <Card size="small" title="Add Quick Labour" style={{ marginTop: 12 }}>
          <Form form={quickLabourForm} layout="vertical">
            <Form.Item
              name="labourDescription"
              label="Description"
              rules={[{ required: true, message: 'Enter a description' }]}
              getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
            >
              <Input placeholder="e.g. Oil change, AC service, labour charge" />
            </Form.Item>
            <Space style={{ display: 'flex' }}>
              <Form.Item name="labourQty" label="Qty" initialValue={1} style={{ flex: 1 }}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="labourUnitPrice" label="Unit Price" rules={[{ required: true, message: 'Enter price' }]} style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="labourDiscount" label="Discount" initialValue={0} style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
            <Button onClick={addQuickLabourItem}>Add Labour</Button>
          </Form>
        </Card>

        <Table
          rowKey={(_, index) => `${index}`}
          style={{ marginTop: 12 }}
          virtual
          pagination={false}
          scroll={{ x: 'max-content', y: 260 }}
          dataSource={quickItems}
          columns={[
            {
              title: 'Type',
              dataIndex: 'itemType',
              width: 80,
              render: (t: string) => (
                <Tag color={t === 'LABOUR' ? 'purple' : 'blue'}>{t === 'LABOUR' ? 'Labour' : 'Part'}</Tag>
              )
            },
            { title: 'Item', dataIndex: 'description' },
            { title: 'Qty', dataIndex: 'quantity' },
            { title: 'Unit', render: (_, row) => money(row.unitPrice) },
            { title: 'Discount', render: (_, row) => money(row.discount) },
            {
              title: 'Action',
              render: (_, __, index) => (
                <Button danger onClick={() => setQuickItems((prev) => prev.filter((_, itemIndex) => itemIndex !== index))}>
                  Remove
                </Button>
              )
            }
          ]}
        />

        <Space style={{ marginTop: 12, width: '100%' }} direction="vertical">
          <Typography.Text>Subtotal: {money(quickSubTotal)}</Typography.Text>
          <Form.Item name="discountTotal" label="Invoice Discount" initialValue={0}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="taxTotal" label="Tax" initialValue={0}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="paidTotal" label="Paid Amount" rules={[{ required: true }]} initialValue={quickSubTotal}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Button type="primary" htmlType="submit" block>
            Create Invoice
          </Button>
        </Space>
      </Form>
    </Card>
  );

  const renderDraftTile = (draft: SaleDraft) => {
    const isSelected = draft.id === selectedDraftId;
    const overbookedLines = getDraftOverbookedLines(draft);
    const isOverbooked = overbookedLines.length > 0;
    return (
      <div
        key={draft.id}
        onClick={() => setSelectedDraftId(draft.id)}
        className={`sales-draft-row${isSelected ? ' sales-draft-row--selected' : ''}${isOverbooked ? ' sales-draft-row--overbooked' : ''}`}
      >
        <div className="sales-draft-row__accent" />
        <div className="sales-draft-row__content">
          <div className="sales-draft-row__info">
            <Typography.Text strong className="sales-draft-row__business">
              {draft.customer?.businessName || draft.customer?.fullName || 'Customer'}
            </Typography.Text>
            <Typography.Text type="secondary" className="sales-draft-row__phone">
              {draft.customer?.phone || 'Contact not available'}
            </Typography.Text>
            {isOverbooked ? (
              <Tag color="red" className="sales-draft-row__status-tag">
                Overbooked {overbookedLines.length} line{overbookedLines.length === 1 ? '' : 's'}
              </Tag>
            ) : null}
          </div>
          <Space size={8} align="center" className="sales-draft-row__actions">
            <Dropdown
              menu={{
                items: buildDraftMenuItems(),
                onClick: ({ key }) => {
                  void handleDraftMenuClick(draft, String(key));
                }
              }}
              trigger={['click']}
            >
              <Button size="small">Actions</Button>
            </Dropdown>
          </Space>
        </div>
      </div>
    );
  };

  const renderDraftQueueTabs = () => {
    const tabItems = ([
      { key: 'DEMAND', label: 'Demand', rows: groupedDrafts.DEMAND },
      { key: 'ARRANGING', label: 'Arranging', rows: groupedDrafts.ARRANGING },
      { key: 'READY', label: 'Ready for Bill', rows: groupedDrafts.READY }
    ] as Array<{ key: DraftStage; label: string; rows: SaleDraft[] }>).map((tab) => ({
      key: tab.key,
      label: (
        <Space size={6}>
          <span>{tab.label}</span>
          <Tag color={draftStageColor(tab.key)} style={{ marginInlineEnd: 0 }}>
            {tab.rows.length}
          </Tag>
        </Space>
      ),
      children:
        tab.rows.length > 0 ? (
          <div style={{ paddingTop: 4 }}>{tab.rows.map((draft) => renderDraftTile(draft))}</div>
        ) : (
          <div
            style={{
              padding: '18px 12px',
              border: '1px dashed #d9d9d9',
              borderRadius: 12,
              background: '#fafafa'
            }}
          >
            <Typography.Text type="secondary">No active drafts</Typography.Text>
          </div>
        )
    }));

    return (
      <Tabs
        className="sales-draft-tabs"
        activeKey={draftQueueView}
        onChange={(key) => setDraftQueueView(key as DraftStage)}
        items={tabItems}
        size="small"
      />
    );
  };

  const renderDraftDesk = () => (
    <Card
      className="sales-draft-desk-card"
      title={
        selectedDraft
          ? `Draft Demand Desk: ${selectedDraft.customer?.businessName || selectedDraft.customer?.fullName || selectedDraft.invoiceNo}`
          : 'Draft Demand Desk'
      }
      extra={
        selectedDraft ? (
          <Space>
            <Tag>{selectedDraft.invoiceNo}</Tag>
            <Tag color={draftStageColor(selectedDraft.draftStage)}>{draftStageLabel(selectedDraft.draftStage)}</Tag>
            <Tag>{selectedDraft.pricingMode ?? 'RETAIL'}</Tag>
          </Space>
        ) : null
      }
    >
      {selectedDraft ? (
        <Space direction="vertical" style={{ width: '100%' }} size={16}>
          <div className="sales-draft-desk-note">
            <Typography.Text type="secondary">
              Workflow: create draft demand, arrange/pick parts, dispatch to billing, tally the invoice, then save and print. Stock and accounts post only on final confirmation.
            </Typography.Text>
          </div>

          <Form form={draftHeaderForm} layout="vertical">
            <Row gutter={12}>
              <Col span={10}>
                <Form.Item label="Customer (Locked after draft creation)">
                  <Input
                    className="sales-draft-locked-input"
                    readOnly
                    value={
                      selectedDraft.customer
                        ? `${selectedDraft.customer.businessName || selectedDraft.customer.fullName} | ${selectedDraft.customer.fullName} | ${selectedDraft.customer.phone}`
                        : 'Customer not linked'
                    }
                  />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="pricingMode" label="Price Tier" initialValue={selectedDraft.pricingMode ?? 'RETAIL'}>
                  <Select
                    options={[
                      { value: 'RETAIL', label: 'Retail Price' },
                      ...(supportsWholesalePricing ? [{ value: 'WHOLESALE', label: 'Wholesale Price' }] : [])
                    ]}
                  />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="notes" label="Counter Notes">
                  <Input placeholder="Optional counter notes" />
                </Form.Item>
              </Col>
            </Row>
          </Form>

          <div className="sales-draft-action-bar">
            <Button type="primary" loading={draftActionLoading} onClick={() => void saveDraftHeader()}>
              Save Header
            </Button>
            <Button loading={draftActionLoading} disabled={(selectedDraft.draftStage ?? 'DEMAND') === 'DEMAND'} onClick={() => void moveDraftToStage('DEMAND')}>
              Back to Demand
            </Button>
            <Button loading={draftActionLoading} disabled={selectedDraft.items.length === 0 || selectedDraft.draftStage === 'ARRANGING'} onClick={() => void moveDraftToStage('ARRANGING')}>
              Send to Arranging
            </Button>
            <Button loading={draftActionLoading} disabled={selectedDraft.items.length === 0 || selectedDraft.draftStage === 'READY'} onClick={() => void moveDraftToStage('READY')}>
              Dispatch to Billing
            </Button>
            <Button onClick={() => void openPrintDocument(`/sales/drafts/${selectedDraft.id}/print`)}>Print Draft Demand</Button>
            <Button danger onClick={() => cancelDraftDemand()}>Cancel Draft</Button>
          </div>

          <Card size="small" title="Add Part to Draft Demand" className="sales-draft-section-card">
            <Form form={draftItemForm} layout="vertical">
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="partId" label="Part" rules={[{ required: true }]}> 
                    <Select
                      showSearch
                      placeholder="Search by code, part name, or shelf"
                      optionRender={renderPartSelectOption}
                      filterOption={(input, option) =>
                        matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                      }
                      options={partSelectOptions}
                      popupClassName="sales-part-select-dropdown"
                      popupMatchSelectWidth={640}
                      listHeight={420}
                      onChange={(partId) => {
                        draftItemForm.setFieldsValue({
                          quantity: Number(draftItemForm.getFieldValue('quantity') ?? 1) || 1,
                          unitPrice: getPartSalePrice(partId, draftHeaderPricingMode)
                        });
                      }}
                    />
                  </Form.Item>
                  {selectedDraftPart ? (
                    <div className="sales-part-selected-card">
                      <div className="sales-part-selected-card__title">
                        <Typography.Text strong>{selectedDraftPart.code}</Typography.Text>
                        <Typography.Text>{selectedDraftPart.name}</Typography.Text>
                      </div>
                      <Space wrap size={8} className="sales-stock-badges">
                        <Tag color={getDraftPartAvailability(selectedDraftPart.id) > 0 ? 'green' : 'red'}>
                          Available {getDraftPartAvailability(selectedDraftPart.id)}
                        </Tag>
                        <Tag color="blue">On Hand {Number(selectedDraftPart.stockQuantity ?? 0)}</Tag>
                        <Tag color={Number(selectedDraftPart.reservedQuantity ?? 0) > 0 ? 'gold' : 'default'}>
                          Reserved {Number(selectedDraftPart.reservedQuantity ?? 0)}
                        </Tag>
                        <Tag color="cyan">Retail {money(selectedDraftPart.salePrice)}</Tag>
                        {supportsWholesalePricing ? (
                          <Tag color="purple">Wholesale {money(getEffectiveWholesalePrice(selectedDraftPart))}</Tag>
                        ) : null}
                        {isMainStore && selectedDraftPartReserve && selectedDraftPartReserve.reserveQty > 0 ? (
                          <Tag color="magenta">Monthly Reserve {selectedDraftPartReserve.reserveQty}</Tag>
                        ) : null}
                        {isMainStore && selectedDraftPartReserve && selectedDraftPartReserve.onOrderQty > 0 ? (
                          <Tag color="gold">On Order {selectedDraftPartReserve.onOrderQty}</Tag>
                        ) : null}
                        {selectedDraftPart.shelf ? <Tag color="geekblue">Shelf {selectedDraftPart.shelf}</Tag> : null}
                      </Space>
                    </div>
                  ) : null}
                </Col>
                <Col span={4}>
                  <Form.Item name="quantity" label="Qty" rules={[{ required: true }]} initialValue={1}>
                    <InputNumber min={1} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={4}>
                  <Form.Item name="unitPrice" label="Unit Price">
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              <Button type="primary" onClick={() => void addDraftItem()} loading={draftActionLoading}>
                Add Part
              </Button>
            </Form>
          </Card>

          <Card size="small" title="Draft Items" className="sales-draft-section-card">
            <Table
              rowKey="id"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={selectedDraft.items}
              rowClassName={(row) =>
                draftOverbookedLines.some((entry) => entry.lineId === row.id) ? 'sales-draft-line--overbooked' : ''
              }
              columns={[
                {
                  title: 'Part',
                  render: (_, row) => {
                    const overbooked = draftOverbookedLines.find((entry) => entry.lineId === row.id);
                    return (
                      <Space direction="vertical" size={2}>
                        <span>{`${row.part?.code ?? '-'} - ${row.description}`}</span>
                        {overbooked ? (
                          <Tag color="red">
                            Overbooked by {overbooked.shortage} | Allowed {overbooked.allowedQty}, Draft {overbooked.requiredQty}
                          </Tag>
                        ) : null}
                      </Space>
                    );
                  }
                },
                { title: 'Qty', dataIndex: 'quantity' },
                { title: 'Unit Price', render: (_, row) => money(row.unitPrice) },
                { title: 'Line Total', render: (_, row) => money(row.lineTotal) },
                {
                  title: 'Actions',
                  render: (_, row) => (
                    <Space>
                      <Button size="small" onClick={() => openDraftLineEditor(row)}>
                        Edit
                      </Button>
                      <Popconfirm
                        title={`Remove ${row.part?.code ?? 'this line'}?`}
                        description="This removes the line from the draft only."
                        okText="Remove"
                        cancelText="Keep"
                        okButtonProps={{ danger: true, loading: draftActionLoading }}
                        onConfirm={() => void removeDraftLine(row)}
                      >
                        <Button size="small" danger loading={draftActionLoading}>
                          Remove
                        </Button>
                      </Popconfirm>
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          <Card size="small" title="Draft Tally Snapshot" className="sales-draft-summary-card">
            {draftOverbookedLines.length > 0 ? (
              <Alert
                type="error"
                showIcon
                className="sales-draft-overbooked-alert"
                message="Overbooked draft lines need attention"
                description={
                  <Space direction="vertical" size={4}>
                    {draftOverbookedLines.map((entry) => (
                      <span key={entry.lineId}>
                        {entry.code} - {entry.description}: draft {entry.requiredQty}, allowed {entry.allowedQty}, shortage {entry.shortage}
                      </span>
                    ))}
                  </Space>
                }
              />
            ) : null}
            <Row gutter={12}>
              <Col span={6}>
                <Typography.Text type="secondary">Line Subtotal</Typography.Text>
                <div>{money(selectedDraftLineSubTotal)}</div>
              </Col>
              <Col span={6}>
                <Typography.Text type="secondary">Current Estimate</Typography.Text>
                <div>{money(selectedDraft.netTotal)}</div>
              </Col>
              <Col span={6}>
                <Typography.Text type="secondary">Items</Typography.Text>
                <div>{selectedDraft.items.length}</div>
              </Col>
            </Row>
          </Card>

          <Button
            className="sales-draft-cta"
            type="primary"
            size="large"
            onClick={openDraftConfirm}
            disabled={selectedDraft.items.length === 0 || draftOverbookedLines.length > 0}
          >
            Tally Bill & Save Invoice
          </Button>
        </Space>
      ) : (
        <Typography.Text type="secondary">Create or select a draft demand to start working a Main Store counter order.</Typography.Text>
      )}
    </Card>
  );

  const renderReturnStatus = (sale: Sale) => {
    const latestRequest = getLatestReturnRequest(sale);
    if (!latestRequest) {
      return <Typography.Text type="secondary">-</Typography.Text>;
    }

    return (
      <Space direction="vertical" size={2}>
        <Tag color={returnRequestTagColor(latestRequest.status)} style={{ marginInlineEnd: 0 }}>
          {latestRequest.requestNo} · {latestRequest.status}
        </Tag>
        {latestRequest.status === 'REQUESTED' ? (
          <Typography.Text type="secondary">{dayjs(latestRequest.requestedAt).format('DD MMM YYYY HH:mm')}</Typography.Text>
        ) : null}
      </Space>
    );
  };

  const renderReturnRequestButton = (sale: Sale | InvoiceViewSale) => {
    const latestRequest = getLatestReturnRequest(sale);
    const latestCreditVoidRequest = getLatestCreditSaleVoidRequest(sale);
    const isPending = latestRequest?.status === 'REQUESTED';
    const creditVoidBlocksReturn =
      latestCreditVoidRequest?.status === 'REQUESTED' || latestCreditVoidRequest?.status === 'APPROVED';
    return (
      <Button
        danger
        disabled={sale.status === 'CANCELLED' || sale.status === 'DRAFT' || isPending || creditVoidBlocksReturn}
        onClick={() => {
          setReturnTarget(sale as Sale);
          setReturnReason('');
          setReturnQtyByItemId(
            Object.fromEntries(
              (sale.items ?? []).map((item) => [item.id, 0])
            )
          );
        }}
      >
        {isPending ? 'Return Pending' : creditVoidBlocksReturn ? 'Return Blocked' : 'Request Return'}
      </Button>
    );
  };

  const renderReturnApprovalDesk = () =>
    isSystemAdmin ? (
      <Card
        title="Return Approval Desk"
        extra={
          <Tag color={returnRequests.some((request) => request.status === 'REQUESTED') ? 'orange' : 'green'}>
            {returnRequests.filter((request) => request.status === 'REQUESTED').length} Pending
          </Tag>
        }
      >
        <Table
          rowKey="id"
          loading={returnRequestsLoading}
          virtual
          dataSource={returnRequests}
          pagination={{ pageSize: 8 }}
          scroll={{ x: 'max-content', y: 420 }}
          columns={[
            { title: 'Request', dataIndex: 'requestNo' },
            {
              title: 'Invoice',
              render: (_, row: SaleReturnRequest) => row.sale?.invoiceNo ?? '-'
            },
            {
              title: 'Type',
              render: (_, row: SaleReturnRequest) =>
                row.sale?.serviceJob?.jobNo ? <Tag color="geekblue">Service</Tag> : <Tag>Sale</Tag>
            },
            {
              title: 'Business Name',
              render: (_, row: SaleReturnRequest) => renderBusinessNameCell(row.sale?.customer, 'Walk-in')
            },
            {
              title: 'Requested By',
              render: (_, row: SaleReturnRequest) => row.requestedBy?.fullName ?? row.requestedBy?.username ?? '-'
            },
            {
              title: 'Requested At',
              render: (_, row: SaleReturnRequest) => dayjs(row.requestedAt).format('YYYY-MM-DD HH:mm')
            },
            {
              title: 'Status',
              render: (_, row: SaleReturnRequest) => (
                <Tag color={returnRequestTagColor(row.status)}>{row.status}</Tag>
              )
            },
            {
              title: 'Reason',
              render: (_, row: SaleReturnRequest) => (
                <Typography.Text ellipsis={{ tooltip: row.reason }} style={{ maxWidth: 220 }}>
                  {row.reason}
                </Typography.Text>
              )
            },
            {
              title: 'Actions',
              render: (_, row: SaleReturnRequest) =>
                row.status === 'REQUESTED' ? (
                  <Button
                    type="primary"
                    onClick={() => {
                      setReturnReviewTarget(row);
                      setReturnReviewNotes(row.reviewNotes ?? '');
                    }}
                  >
                    Review
                  </Button>
                ) : (
                  <Typography.Text type="secondary">
                    {row.reviewedBy?.fullName ?? row.reviewedBy?.username ?? 'Reviewed'}
                  </Typography.Text>
                )
            }
          ]}
        />
      </Card>
    ) : null;

  const renderMainStoreInvoiceRegisterCard = () => (
    <Card title="Invoice Register (Search & Print)">
      <Row gutter={8} style={{ marginBottom: 12 }}>
        <Col span={10}>
          <Input
            allowClear
            value={salesFilters.q}
            onChange={(event) =>
              setSalesFilters((prev) => ({
                ...prev,
                q: event.target.value
              }))
            }
            placeholder="Search by customer, invoice, job no, reg/chassis/engine..."
            onPressEnter={() => void loadSalesData()}
          />
        </Col>
        <Col span={6}>
          <Input
            allowClear
            value={salesFilters.invoiceNo}
            onChange={(event) =>
              setSalesFilters((prev) => ({
                ...prev,
                invoiceNo: event.target.value
              }))
            }
            placeholder="Invoice No"
            onPressEnter={() => void loadSalesData()}
          />
        </Col>
        <Col span={4}>
          <Select
            value={salesFilters.status}
            style={{ width: '100%' }}
            onChange={(value: SaleStatusFilter) =>
              setSalesFilters((prev) => ({
                ...prev,
                status: value
              }))
            }
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'CONFIRMED', label: 'Confirmed' },
              { value: 'CANCELLED', label: 'Cancelled' }
            ]}
          />
        </Col>
        <Col span={4}>
          <Space>
            <Button type="primary" onClick={() => void loadSalesData()}>
              Search
            </Button>
            <Button
              onClick={() => {
                setSalesFilters(DEFAULT_FILTERS);
                void loadSalesData(DEFAULT_FILTERS);
              }}
            >
              Clear
            </Button>
          </Space>
        </Col>
      </Row>

      <div className="sales-register-summary">
        <div className="sales-register-summary__item">
          <span>Visible Invoices</span>
          <strong>{salesRegisterSummary.visible}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Open Credit</span>
          <strong>{salesRegisterSummary.openCredit}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Return Pending</span>
          <strong>{salesRegisterSummary.returnPending}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Void Pending</span>
          <strong>{salesRegisterSummary.voidPending}</strong>
        </div>
      </div>

      <Table
        rowKey="id"
        loading={salesLoading}
        virtual
        className="sales-register-table"
        dataSource={visibleSales}
        scroll={{ x: 'max-content', y: 540 }}
        rowClassName={(row) => (row.id === highlightedSaleId ? 'search-highlight-row' : '')}
        onRow={(row) => ({
          onClick: () => void openInvoiceView(row.id),
          style: { cursor: 'pointer' }
        })}
        columns={[
          { title: 'Invoice', dataIndex: 'invoiceNo' },
          {
            title: 'Status',
            render: (_, row) => <Tag color={statusTagColor(row.status)}>{row.status}</Tag>
          },
          {
            title: 'Price Tier',
            render: (_, row) => row.pricingMode ?? 'RETAIL'
          },
          {
            title: 'FBR POS',
            render: (_, row) => <Tag color={fbrPosTagColor(row.fbrPosStatus)}>{fbrPosTagLabel(row.fbrPosStatus)}</Tag>
          },
          {
            title: 'Credit Void',
            render: (_, row) => {
              if (!row.manualBookNo || !row.manualPageNo) {
                return <Typography.Text type="secondary">-</Typography.Text>;
              }
              const latestRequest = getLatestCreditSaleVoidRequest(row);
              return <Tag color={creditSaleVoidTagColor(latestRequest?.status)}>{creditSaleVoidTagLabel(latestRequest?.status)}</Tag>;
            }
          },
          { title: 'Business Name', render: (_, row) => renderBusinessNameCell(row.customer, 'Walk-in') },
          {
            title: 'Date',
            render: (_, row) => dayjs(row.saleDate).format('YYYY-MM-DD HH:mm')
          },
          {
            title: 'Net',
            render: (_, row) => money(row.netTotal)
          },
          {
            title: 'Due',
            render: (_, row) => money(row.dueTotal)
          },
          {
            title: 'Return',
            render: (_, row) => renderReturnStatus(row)
          }
        ]}
      />
    </Card>
  );

  const renderBranchInvoiceRegisterCard = () => (
    <Card title="Invoice Register (Search & Print)">
      <Row gutter={8} style={{ marginBottom: 12 }}>
        <Col span={10}>
          <Input
            allowClear
            value={salesFilters.q}
            onChange={(event) =>
              setSalesFilters((prev) => ({
                ...prev,
                q: event.target.value
              }))
            }
            placeholder="Search by business, customer, job no, reg/chassis/engine..."
            onPressEnter={() => void loadSalesData()}
          />
        </Col>
        <Col span={6}>
          <Input
            allowClear
            value={salesFilters.invoiceNo}
            onChange={(event) =>
              setSalesFilters((prev) => ({
                ...prev,
                invoiceNo: event.target.value
              }))
            }
            placeholder="Invoice No"
            onPressEnter={() => void loadSalesData()}
          />
        </Col>
        <Col span={4}>
          <Select
            value={salesFilters.status}
            style={{ width: '100%' }}
            onChange={(value: SaleStatusFilter) =>
              setSalesFilters((prev) => ({
                ...prev,
                status: value
              }))
            }
            options={[
              { value: 'ALL', label: 'All' },
              { value: 'CONFIRMED', label: 'Confirmed' },
              { value: 'CANCELLED', label: 'Cancelled' },
              { value: 'DRAFT', label: 'Draft' }
            ]}
          />
        </Col>
        <Col span={4}>
          <Space>
            <Button type="primary" onClick={() => void loadSalesData()}>
              Search
            </Button>
            <Button
              onClick={() => {
                setSalesFilters(DEFAULT_FILTERS);
                void loadSalesData(DEFAULT_FILTERS);
              }}
            >
              Clear
            </Button>
          </Space>
        </Col>
      </Row>

      <div className="sales-register-summary">
        <div className="sales-register-summary__item">
          <span>Visible Invoices</span>
          <strong>{salesRegisterSummary.visible}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Open Credit</span>
          <strong>{salesRegisterSummary.openCredit}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Return Pending</span>
          <strong>{salesRegisterSummary.returnPending}</strong>
        </div>
        <div className="sales-register-summary__item">
          <span>Void Pending</span>
          <strong>{salesRegisterSummary.voidPending}</strong>
        </div>
      </div>

      <Table
        rowKey="id"
        loading={salesLoading}
        virtual
        className="sales-register-table"
        dataSource={sales}
        scroll={{ x: 'max-content', y: 540 }}
        onRow={(row) => ({
          onClick: () => void openInvoiceView(row.id),
          style: { cursor: 'pointer' }
        })}
        columns={[
          { title: 'Invoice', dataIndex: 'invoiceNo' },
          {
            title: 'Status',
            render: (_, row) => <Tag color={statusTagColor(row.status)}>{row.status}</Tag>
          },
          {
            title: 'Price Tier',
            render: (_, row) => row.pricingMode ?? 'RETAIL'
          },
          {
            title: 'FBR POS',
            render: (_, row) => <Tag color={fbrPosTagColor(row.fbrPosStatus)}>{fbrPosTagLabel(row.fbrPosStatus)}</Tag>
          },
          {
            title: 'Credit Void',
            render: (_, row) => {
              if (!row.manualBookNo || !row.manualPageNo) {
                return <Typography.Text type="secondary">-</Typography.Text>;
              }
              const latestRequest = getLatestCreditSaleVoidRequest(row);
              return <Tag color={creditSaleVoidTagColor(latestRequest?.status)}>{creditSaleVoidTagLabel(latestRequest?.status)}</Tag>;
            }
          },
          { title: 'Business Name', render: (_, row) => renderBusinessNameCell(row.customer, 'Walk-in') },
          {
            title: 'Job Card',
            render: (_, row) => row.serviceJob?.jobNo || '-'
          },
          {
            title: 'Date',
            render: (_, row) => dayjs(row.saleDate).format('YYYY-MM-DD HH:mm')
          },
          {
            title: 'Net',
            render: (_, row) => money(row.netTotal)
          },
          {
            title: 'Due',
            render: (_, row) => money(row.dueTotal)
          },
          {
            title: 'Return',
            render: (_, row) => renderReturnStatus(row)
          }
        ]}
      />
    </Card>
  );

  return (
    <>
      <div style={{ display: 'none' }} aria-hidden="true">
        {isMainStore ? (
          <>
            <Form form={quickSaleForm} layout="vertical">
              <Form.Item name="pricingMode" hidden>
                <Input />
              </Form.Item>
              <Form.Item name="paymentType" hidden>
                <Input />
              </Form.Item>
              <Form.Item name="discountTotal" hidden>
                <InputNumber />
              </Form.Item>
              <Form.Item name="taxTotal" hidden>
                <InputNumber />
              </Form.Item>
              <Form.Item name="paidTotal" hidden>
                <InputNumber />
              </Form.Item>
            </Form>
            <Form form={quickItemForm} layout="vertical">
              <Form.Item name="partId" hidden>
                <Input />
              </Form.Item>
            </Form>
            <Form form={quickLabourForm} layout="vertical" />
          </>
        ) : null}

        {!isMainStore || !selectedDraft ? (
          <>
            <Form form={draftHeaderForm} layout="vertical">
              <Form.Item name="pricingMode" hidden>
                <Input />
              </Form.Item>
            </Form>
            <Form form={draftItemForm} layout="vertical">
              <Form.Item name="partId" hidden>
                <Input />
              </Form.Item>
            </Form>
          </>
        ) : null}

        {!draftCreateOpen ? <Form form={draftCreateForm} layout="vertical" /> : null}
        {!inlineCustomerOpen ? <Form form={inlineCustomerForm} layout="vertical" /> : null}
        {!draftLineEditTarget ? <Form form={draftLineEditForm} layout="vertical" /> : null}

        {!draftConfirmOpen ? (
          <Form form={draftConfirmForm} layout="vertical">
            <Form.Item name="paymentType" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="discountTotal" hidden>
              <InputNumber />
            </Form.Item>
            <Form.Item name="taxTotal" hidden>
              <InputNumber />
            </Form.Item>
            <Form.Item name="paidTotal" hidden>
              <InputNumber />
            </Form.Item>
          </Form>
        ) : null}
      </div>

      <Modal
        open={draftCreateOpen}
        title="New Demand Draft"
        className="sales-draft-create-modal"
        okText="Create Demand Draft"
        onOk={() => draftCreateForm.submit()}
        confirmLoading={draftCreateSubmitting}
        width={760}
        onCancel={() => {
          if (!draftCreateSubmitting) {
            setDraftCreateOpen(false);
          }
        }}
        destroyOnHidden
      >
        <Form
          form={draftCreateForm}
          layout="vertical"
          onFinish={(values) => void createDraftDemand(values)}
          onFinishFailed={({ errorFields }) => {
            message.error(errorFields[0]?.errors?.[0] ?? 'Select a customer to continue');
          }}
        >
          <Typography.Paragraph type="secondary" className="sales-draft-create-note">
            Start the demand by selecting the customer first. If the customer is not available, add them here without leaving the Sales desk.
          </Typography.Paragraph>
          <Row gutter={12} className="sales-draft-create-row">
            <Col xs={24} md={16}>
              <Form.Item
                name="customerId"
                label="Select Customer"
                rules={[{ required: true, message: 'Customer selection is required for a demand draft' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Search business name, customer, phone, region..."
                  options={customerSelectOptions}
                />
              </Form.Item>
            </Col>
            <Col xs={24} md={8}>
              <div className="sales-draft-create-action">
                <Button
                  block
                  onClick={() => {
                    inlineCustomerForm.resetFields();
                    inlineCustomerForm.setFieldsValue({
                      region: selectedShop?.code ?? '',
                      salesManagerName: defaultSalesManagerName
                    });
                    setInlineCustomerOpen(true);
                  }}
                >
                  + Add Customer
                </Button>
              </div>
            </Col>
          </Row>
          <Row gutter={12} className="sales-draft-create-row">
            {supportsWholesalePricing ? (
              <Col xs={24} md={8}>
                <Form.Item name="pricingMode" label="Price Tier" initialValue="RETAIL">
                  <Select
                    options={[
                      { value: 'RETAIL', label: 'Retail Price' },
                      { value: 'WHOLESALE', label: 'Wholesale Price' }
                    ]}
                  />
                </Form.Item>
              </Col>
            ) : null}
            <Col xs={24} md={supportsWholesalePricing ? 16 : 24}>
              <Form.Item name="notes" label="Draft Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                <Input placeholder="Optional notes for demand/arranging desk" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        open={inlineCustomerOpen}
        title="Add New Customer"
        width={1040}
        className="sales-inline-customer-modal"
        okText="Save Customer"
        onOk={() => void submitInlineCustomer()}
        confirmLoading={inlineCustomerSubmitting}
        onCancel={() => {
          if (!inlineCustomerSubmitting) {
            setInlineCustomerOpen(false);
          }
        }}
        destroyOnHidden
      >
        <Form
          form={inlineCustomerForm}
          layout="vertical"
          onFinish={() => void submitInlineCustomer()}
          onFinishFailed={({ errorFields }) => {
            message.error(errorFields[0]?.errors?.[0] ?? 'Please fill the customer form correctly');
          }}
        >
          <Typography.Paragraph type="secondary" className="sales-inline-customer-note">
            Contact Number must be unique in this entity and must follow `0000-0000000`.
          </Typography.Paragraph>
          <div className="sales-inline-customer-layout">
            <Card size="small" title="Business & Contact" className="sales-inline-customer-panel sales-inline-customer-panel--accent">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="businessName"
                    label="Business Name"
                    rules={[{ required: true, message: 'Business Name is required' }]}
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                  >
                    <Input placeholder="Business / shop name" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="fullName"
                    label="Customer Name"
                    rules={[{ required: true, message: 'Customer Name is required' }]}
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                  >
                    <Input placeholder="Customer contact person" />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="phone"
                    label="Contact Number"
                    rules={[
                      { required: true, message: 'Contact Number is required' },
                      { pattern: CUSTOMER_PHONE_REGEX, message: CUSTOMER_PHONE_MESSAGE }
                    ]}
                  >
                    <Input
                      maxLength={12}
                      placeholder="0301-2345678"
                      onChange={(event) => {
                        inlineCustomerForm.setFieldsValue({
                          phone: formatCustomerPhoneInput(event.target.value)
                        });
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="region"
                    label="Region"
                    rules={[{ required: true, message: 'Region is required' }]}
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                  >
                    <Input placeholder="Region / market area" />
                  </Form.Item>
                </Col>
              </Row>
            </Card>
            <Card size="small" title="Territory & Assignment" className="sales-inline-customer-panel">
              <Form.Item
                name="salesManagerName"
                label="Sales Manager"
                rules={[{ required: true, message: 'Sales Manager is required' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select sales manager"
                  options={salesManagerOptions}
                />
              </Form.Item>
              <Form.Item
                name="address"
                label="Business Address"
                rules={[{ required: true, message: 'Business Address is required' }]}
                getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
              >
                <Input.TextArea rows={5} placeholder="Business address" />
              </Form.Item>
            </Card>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(duplicatePartPrompt)}
        title="Part Already Added"
        closable={false}
        maskClosable={false}
        keyboard={false}
        onCancel={() => void resolveDuplicatePartPrompt(false)}
        footer={[
          <Button key="leave" onClick={() => void resolveDuplicatePartPrompt(false)}>
            Leave It
          </Button>,
          <Button key="add" type="primary" onClick={() => void resolveDuplicatePartPrompt(true)}>
            Add More
          </Button>
        ]}
      >
        {duplicatePartPrompt ? (
          <Space direction="vertical" size={2}>
            <Typography.Text strong>{`${duplicatePartPrompt.part.code} - ${duplicatePartPrompt.part.name}`}</Typography.Text>
            <Typography.Text type="secondary">
              Current Qty: {duplicatePartPrompt.currentQuantity.toFixed(2)} | New Qty: {duplicatePartPrompt.quantityToAdd.toFixed(2)} | Final Qty:{' '}
              {(duplicatePartPrompt.currentQuantity + duplicatePartPrompt.quantityToAdd).toFixed(2)}
            </Typography.Text>
            <Typography.Text>Want to add more or leave it?</Typography.Text>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(wholesaleDemandWarning)}
        title="Main Store Wholesale Caution"
        closable={false}
        maskClosable={false}
        keyboard={false}
        footer={[
          <Button
            key="cancel"
            onClick={() => {
              setWholesaleDemandWarning(null);
              setWholesaleDemandPendingPayload(null);
            }}
          >
            Cancel
          </Button>,
          <Button key="confirm" type="primary" onClick={() => void confirmWholesaleDemandOverride()}>
            Proceed Anyway
          </Button>
        ]}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="Wholesale Qty Is Touching Platform Demand Reserve"
            description={wholesaleDemandWarning ?? ''}
          />
          <Typography.Text>
            This does not block the sale. It is a Main Store caution so you can check whether the item is already in purchase and whether branch demand coverage stays safe.
          </Typography.Text>
        </Space>
      </Modal>

      {/* Admin price override confirmation — shown when selling below current cost but above FIFO cost */}
      <Modal
        open={Boolean(priceOverrideWarning)}
        title="Admin Acknowledgment Required"
        closable={false}
        maskClosable={false}
        keyboard={false}
        footer={[
          <Button
            key="cancel"
            onClick={() => {
              setPriceOverrideWarning(null);
              setPriceOverridePendingPayload(null);
            }}
          >
            Cancel
          </Button>,
          <Button key="confirm" type="primary" danger onClick={() => void confirmPriceOverride()}>
            Acknowledge & Proceed
          </Button>
        ]}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="Selling Below Current Purchase Cost"
            description={priceOverrideWarning ?? ''}
          />
          <Typography.Text>
            The item(s) above are priced below the current purchase cost, but still above the original (FIFO) batch cost.
            This means an older batch at a lower price is available.
          </Typography.Text>
          <Typography.Text type="secondary">
            As an admin, you can acknowledge this and proceed. The sale will be recorded with your authorisation.
          </Typography.Text>
        </Space>
      </Modal>

      {invoiceViewOpen ? (
        <Suspense
          fallback={
            <Modal
              open
              title={invoiceViewTarget ? `Invoice — ${invoiceViewTarget.invoiceNo}` : 'Invoice Details'}
              footer={null}
              onCancel={() => {
                setInvoiceViewOpen(false);
                setInvoiceViewTarget(null);
                setInvoiceViewFeedback(null);
              }}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading invoice details...</Typography.Text>
            </Modal>
          }
        >
          <LazySalesInvoiceViewModal
            open={invoiceViewOpen}
            loading={invoiceViewLoading}
            feedback={invoiceViewFeedback}
            invoice={invoiceViewTarget}
            footer={[
              <Button
                key="close"
                onClick={() => {
                  setInvoiceViewOpen(false);
                  setInvoiceViewTarget(null);
                  setInvoiceViewFeedback(null);
                }}
              >
                Close
              </Button>,
              <Button
                key="print"
                type="primary"
                disabled={!invoiceViewTarget}
                onClick={() => {
                  if (invoiceViewTarget) {
                    void maybePrintInvoice(invoiceViewTarget);
                  }
                }}
              >
                Print Invoice
              </Button>,
              invoiceViewTarget?.shop?.code === 'MAIN' ? (
                <Button
                  key="tax-invoice"
                  disabled={!invoiceViewTarget}
                  onClick={() => {
                    if (invoiceViewTarget) {
                      void printTaxInvoice(invoiceViewTarget);
                    }
                  }}
                >
                  Tax Invoice
                </Button>
              ) : null,
              invoiceViewTarget &&
              invoiceViewTarget.fbrPosStatus !== 'SYNCED' &&
              invoiceViewTarget.fbrPosStatus !== 'NOT_REQUIRED' ? (
                <Button key="retry-fbr" onClick={() => void retryFbrPosSync(invoiceViewTarget.id)}>
                  Retry FBR POS
                </Button>
              ) : null,
              invoiceViewTarget ? (
                <span key="void-action">{renderCreditSaleVoidButton(invoiceViewTarget)}</span>
              ) : null,
              invoiceViewTarget ? (
                <span key="edit-voucher-action">{renderVoucherEditButton(invoiceViewTarget)}</span>
              ) : null,
              invoiceViewTarget ? (
                <span key="return-action">{renderReturnRequestButton(invoiceViewTarget)}</span>
              ) : null
            ]}
            onClose={() => {
              setInvoiceViewOpen(false);
              setInvoiceViewTarget(null);
              setInvoiceViewFeedback(null);
            }}
            money={money}
          />
        </Suspense>
      ) : null}

      <Modal
        open={Boolean(voucherEditModalState)}
        title={voucherEditModalState ? `Edit Credit Voucher — ${voucherEditModalState.invoiceNo}` : 'Edit Credit Voucher B#/P#'}
        okText="Submit Edit Request"
        confirmLoading={voucherEditSubmitting}
        onOk={() => void submitVoucherEditRequest()}
        onCancel={() => {
          if (voucherEditSubmitting) return;
          setVoucherEditModalState(null);
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {voucherEditModalState ? (
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Invoice">{voucherEditModalState.invoiceNo}</Descriptions.Item>
              <Descriptions.Item label="Current Voucher">
                B# {voucherEditModalState.currentBookNo} / P# {voucherEditModalState.currentPageNo}
              </Descriptions.Item>
              <Descriptions.Item label="Paid">
                {Number(voucherEditModalState.paidTotal).toFixed(2)}
              </Descriptions.Item>
              <Descriptions.Item label="Balance Due">
                {Number(voucherEditModalState.dueTotal).toFixed(2)}
              </Descriptions.Item>
            </Descriptions>
          ) : null}
          <Typography.Text type="secondary">
            Request a book/page number change for this credit voucher. Admin approval required. Provide full details — whether the original voucher is cancelled, switched to another bill, or transferred to a different payment.
          </Typography.Text>
          <Space size={8}>
            <Space direction="vertical" size={2}>
              <Typography.Text strong>New Book #</Typography.Text>
              <InputNumber
                min={1}
                value={voucherEditNewBookNo}
                onChange={(v) => setVoucherEditNewBookNo(v)}
                placeholder="Book No"
                style={{ width: 110 }}
              />
            </Space>
            <Space direction="vertical" size={2}>
              <Typography.Text strong>New Page #</Typography.Text>
              <InputNumber
                min={1}
                value={voucherEditNewPageNo}
                onChange={(v) => setVoucherEditNewPageNo(v)}
                placeholder="Page No"
                style={{ width: 110 }}
              />
            </Space>
          </Space>
          <Input.TextArea
            rows={3}
            value={voucherEditReason}
            onChange={(e) => setVoucherEditReason(toUppercaseValue(e.target.value))}
            placeholder="Reason for voucher number change (min 5 characters)"
          />
          <Input.TextArea
            rows={3}
            value={voucherEditDetailNotes}
            onChange={(e) => setVoucherEditDetailNotes(toUppercaseValue(e.target.value))}
            placeholder="Detail notes — e.g. original voucher cancelled, switched with invoice INV-XXXX, transferred to payment dated DD/MM/YYYY, etc. (optional)"
          />
        </Space>
      </Modal>

      <Modal
        open={Boolean(creditSaleVoidModalState)}
        title={
          creditSaleVoidModalState
            ? `Request Credit Sale Void - ${creditSaleVoidModalState.invoiceNo}`
            : 'Request Credit Sale Void'
        }
        okText="Submit Request"
        confirmLoading={creditSaleVoidSubmitting}
        onOk={() => void submitCreditSaleVoidRequest()}
        onCancel={() => {
          if (creditSaleVoidSubmitting) {
            return;
          }
          setCreditSaleVoidModalState(null);
          setCreditSaleVoidReason('');
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {creditSaleVoidModalState ? (
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Invoice">{creditSaleVoidModalState.invoiceNo}</Descriptions.Item>
              <Descriptions.Item label="Manual Credit Voucher">
                {creditSaleVoidModalState.manualBookNo && creditSaleVoidModalState.manualPageNo
                  ? `B# ${creditSaleVoidModalState.manualBookNo} / P# ${creditSaleVoidModalState.manualPageNo}`
                  : '-'}
              </Descriptions.Item>
            </Descriptions>
          ) : null}
          <Typography.Text type="secondary">
            This requests an admin-controlled cancellation of the manual credit sale invoice. Customer payment vouchers must be cancelled first if any exist.
          </Typography.Text>
          <Input.TextArea
            rows={4}
            value={creditSaleVoidReason}
            onChange={(event) => setCreditSaleVoidReason(toUppercaseValue(event.target.value))}
            placeholder="State clearly why this credit sale invoice should be voided."
          />
        </Space>
      </Modal>

      <Modal
        open={Boolean(draftCancelTarget)}
        title={draftCancelTarget ? `Cancel draft ${draftCancelTarget.invoiceNo}?` : 'Cancel Draft'}
        okText="Cancel Draft"
        okButtonProps={{ danger: true }}
        confirmLoading={draftActionLoading}
        onOk={() => void submitCancelDraftDemand()}
        onCancel={() => {
          if (draftActionLoading) {
            return;
          }
          setDraftCancelTarget(null);
          setDraftCancelFeedback(null);
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          {draftCancelFeedback ? <Alert type={draftCancelFeedback.type} showIcon message={draftCancelFeedback.message} /> : null}
          {draftCancelTarget ? (
            <Typography.Text type="secondary">
              This will remove the blank draft from the active draft queue. No stock or accounts will be posted.
            </Typography.Text>
          ) : null}
        </Space>
      </Modal>

      <Modal
        open={Boolean(returnTarget)}
        title={returnTarget ? `Request Return Approval - ${returnTarget.invoiceNo}` : 'Request Return Approval'}
        okText="Submit Return Request"
        okButtonProps={{ danger: true }}
        confirmLoading={returnSubmitting}
        onOk={submitReturnInvoice}
        onCancel={() => {
          if (returnSubmitting) {
            return;
          }
          setReturnTarget(null);
          setReturnReason('');
          setReturnQtyByItemId({});
        }}
        destroyOnHidden
      >
        {returnTarget ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              This does not reverse stock or accounts immediately. Select one or more bill items and exact return qty. Admin approval is required before the stock and accounts are reversed.
            </Typography.Text>
            <Table
              rowKey="id"
              pagination={false}
              size="small"
              virtual
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={returnTarget.items ?? []}
              columns={[
                {
                  title: 'Item',
                  render: (_, row: SaleInvoiceItem) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.part?.code ? `${row.part.code} - ${row.description}` : row.description}</Typography.Text>
                      <Typography.Text type="secondary">
                        Sold: {row.quantity} | Already Returned: {Number(row.quantityReturned ?? 0)} | Remaining: {getRemainingReturnQty(row)}
                      </Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Unit Price',
                  width: 120,
                  render: (_, row: SaleInvoiceItem) => Number(row.unitPrice).toFixed(2)
                },
                {
                  title: 'Return Qty',
                  width: 140,
                  render: (_, row: SaleInvoiceItem) => {
                    const remaining = getRemainingReturnQty(row);
                    return (
                      <InputNumber
                        min={0}
                        max={remaining}
                        disabled={remaining <= 0}
                        value={returnQtyByItemId[row.id] ?? 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setReturnQtyByItemId((prev) => ({
                            ...prev,
                            [row.id]: Math.max(0, Math.min(Number(value ?? 0), remaining))
                          }))
                        }
                      />
                    );
                  }
                }
              ]}
            />
            <Input.TextArea
              rows={3}
              value={returnReason}
              onChange={(event) => setReturnReason(toUppercaseValue(event.target.value))}
              placeholder="Reason for return/correction (minimum 5 characters)"
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(returnReviewTarget)}
        title={returnReviewTarget ? `Review Return Request - ${returnReviewTarget.requestNo}` : 'Review Return Request'}
        onCancel={() => {
          if (returnReviewSubmitting) {
            return;
          }
          setReturnReviewTarget(null);
          setReturnReviewNotes('');
        }}
        footer={[
          <Button
            key="cancel"
            onClick={() => {
              if (returnReviewSubmitting) {
                return;
              }
              setReturnReviewTarget(null);
              setReturnReviewNotes('');
            }}
          >
            Close
          </Button>,
          <Button
            key="reject"
            danger
            loading={returnReviewSubmitting}
            onClick={() => void submitReturnRequestReview('REJECT')}
          >
            Reject Request
          </Button>,
          <Button
            key="approve"
            type="primary"
            loading={returnReviewSubmitting}
            onClick={() => void submitReturnRequestReview('APPROVE')}
          >
            Approve Return
          </Button>
        ]}
        destroyOnHidden
      >
        {returnReviewTarget ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message={`${returnReviewTarget.requestNo} is waiting for admin review`}
              description="Approving this request will post the actual return and reverse the inventory and accounting impact."
            />
            <Row gutter={12}>
              <Col span={12}>
                <Typography.Text type="secondary">Invoice</Typography.Text>
                <div>{returnReviewTarget.sale?.invoiceNo ?? '-'}</div>
              </Col>
              <Col span={12}>
                <Typography.Text type="secondary">Business Name</Typography.Text>
                <div>{getCustomerDisplayName(returnReviewTarget.sale?.customer as Pick<Customer, 'businessName' | 'fullName'> | null) || 'Walk-in'}</div>
              </Col>
              <Col span={12}>
                <Typography.Text type="secondary">Service Job</Typography.Text>
                <div>{returnReviewTarget.sale?.serviceJob?.jobNo ?? '-'}</div>
              </Col>
              <Col span={12}>
                <Typography.Text type="secondary">Requested By</Typography.Text>
                <div>{returnReviewTarget.requestedBy?.fullName ?? returnReviewTarget.requestedBy?.username ?? '-'}</div>
              </Col>
            </Row>
            <div>
              <Typography.Text type="secondary">Return Reason</Typography.Text>
              <div>{returnReviewTarget.reason}</div>
            </div>
            <Input.TextArea
              rows={3}
              value={returnReviewNotes}
              onChange={(event) => setReturnReviewNotes(toUppercaseValue(event.target.value))}
              placeholder="Review notes. Required when rejecting. Optional when approving."
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(draftLineEditTarget)}
        title={draftLineEditTarget ? `Edit Draft Line - ${draftLineEditTarget.line.description}` : 'Edit Draft Line'}
        okText="Save Changes"
        onOk={() => void submitDraftLineEdit()}
        confirmLoading={draftActionLoading}
        onCancel={() => {
          if (!draftActionLoading) {
            setDraftLineEditTarget(null);
          }
        }}
        destroyOnHidden
      >
        <Form form={draftLineEditForm} layout="vertical">
          <Form.Item label="Part">
            <Input value={draftLineEditTarget ? `${draftLineEditTarget.line.part?.code ?? '-'} - ${draftLineEditTarget.line.description}` : ''} readOnly />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={16}>
              <Form.Item name="unitPrice" label="Unit Price" rules={[{ required: true }]}>
                <InputNumber min={0.01} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        open={draftConfirmOpen}
        title={selectedDraft ? `Tally & Save Invoice - ${selectedDraft.invoiceNo}` : 'Tally & Save Invoice'}
        okText="Save Invoice & Print"
        onOk={() => void submitDraftConfirm()}
        confirmLoading={draftConfirmSubmitting}
        onCancel={() => {
          if (!draftConfirmSubmitting) {
            setDraftConfirmError(null);
            setDraftConfirmOpen(false);
          }
        }}
        width={820}
        destroyOnHidden
      >
        {selectedDraft ? (
          <Space direction="vertical" style={{ width: '100%' }} size={16}>
            {draftConfirmError ? <Alert type="error" showIcon message={draftConfirmError} /> : null}
            <Typography.Text type="secondary">
              Review the arranged parts once, confirm discounts/tax/payment, then save the bill. Inventory and accounts will post at this step only.
            </Typography.Text>

            <Table
              size="small"
              rowKey="id"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={selectedDraft.items}
              columns={[
                { title: 'Part', render: (_, row) => `${row.part?.code ?? '-'} - ${row.description}` },
                { title: 'Qty', dataIndex: 'quantity' },
                { title: 'Unit Price', render: (_, row) => money(row.unitPrice) },
                { title: 'Line Total', render: (_, row) => money(row.lineTotal) }
              ]}
            />

            <Form form={draftConfirmForm} layout="vertical">
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item label="Customer (Locked)">
                    <Input
                      readOnly
                      value={
                        selectedDraft.customer
                          ? `${selectedDraft.customer.businessName || selectedDraft.customer.fullName} | ${selectedDraft.customer.fullName} | ${selectedDraft.customer.phone}`
                          : 'Customer not linked'
                      }
                    />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="paymentType" label="Payment Type" initialValue="CASH">
                    <Select
                      options={salePaymentTypeOptions}
                    />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="paidTotal" label="Paid Amount" rules={[{ required: true }]}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="discountTotal" label="Invoice Discount" initialValue={0}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="taxTotal" label="Tax" initialValue={0}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={8}>
                  <Form.Item name="notes" label="Invoice Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input placeholder="Optional invoice notes" />
                  </Form.Item>
                </Col>
              </Row>
            </Form>

            <Card size="small" title="Bill Preview">
              <Row gutter={12}>
                <Col span={6}>
                  <Typography.Text type="secondary">Line Subtotal</Typography.Text>
                  <div>{money(selectedDraftLineSubTotal)}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Invoice Discount</Typography.Text>
                  <div>{money(draftConfirmDiscountTotal)}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Tax</Typography.Text>
                  <div>{money(draftConfirmTaxTotal)}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Net Total</Typography.Text>
                  <div>{money(selectedDraftPreviewNet)}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Paid</Typography.Text>
                  <div>{money(draftConfirmPaidTotal)}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Due</Typography.Text>
                  <div>{money(Math.max(0, selectedDraftPreviewNet - Number(draftConfirmPaidTotal ?? selectedDraftPreviewNet)))}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Price Tier</Typography.Text>
                  <div>{selectedDraft.pricingMode ?? 'RETAIL'}</div>
                </Col>
              </Row>
            </Card>
          </Space>
        ) : null}
      </Modal>

      <Typography.Title level={3} style={{ marginBottom: 0 }}>
        Sales Management
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
        {isMainStore
          ? 'Main Store keeps the draft demand workflow, billing handoff, invoice register, and return review in separate desks so each lane stays easier to read.'
          : 'Counter sales, invoice lookup, and return review stay in separate desks so the branch sales screen stays clearer and faster to work in.'}
      </Typography.Paragraph>
      {pageFeedback ? (
        <Alert
          style={{ marginBottom: 16 }}
          type={pageFeedback.type}
          showIcon
          closable
          message={pageFeedback.message}
          onClose={() => setPageFeedback(null)}
        />
      ) : null}

      {isMainStore ? (
        <Tabs
          activeKey={salesWorkspace}
          onChange={(key) => setSalesWorkspace(key as SalesWorkspace)}
          items={[
            {
              key: 'DRAFTS',
              label: 'Draft Desk',
              children: (
                <Row gutter={16}>
                  <Col span={10}>
                    <Card
                      className="sales-draft-queue-card"
                      title="Main Store Draft Demand Queue"
                      extra={
                        <Button type="primary" loading={draftActionLoading} onClick={openDraftCreateModal}>
                          New Draft Demand
                        </Button>
                      }
                    >
                      <Space direction="vertical" size={12} style={{ width: '100%' }}>
                        <Typography.Text type="secondary">
                          Multiple counter orders can stay live here together. Demand first, arrange parts, dispatch to billing, then tally and save.
                        </Typography.Text>
                        <Row gutter={8}>
                          <Col span={18}>
                            <Input
                              allowClear
                              value={draftFilters.q}
                              onChange={(event) =>
                                setDraftFilters((prev) => ({
                                  ...prev,
                                  q: event.target.value
                                }))
                              }
                              placeholder="Search business name, contact number, part..."
                              onPressEnter={() => void loadDrafts()}
                            />
                          </Col>
                          <Col span={6}>
                            <Button block onClick={() => void loadDrafts()} loading={draftsLoading}>
                              Load
                            </Button>
                          </Col>
                        </Row>

                        {renderDraftQueueTabs()}
                      </Space>
                    </Card>
                  </Col>
                  <Col span={14}>{renderDraftDesk()}</Col>
                </Row>
              )
            },
            {
              key: 'REGISTER',
              label: 'Invoice Register',
              children: renderMainStoreInvoiceRegisterCard()
            },
            ...(isSystemAdmin
              ? [
                  {
                    key: 'RETURNS',
                    label: 'Return Approval',
                    children: renderReturnApprovalDesk()
                  }
                ]
              : [])
          ]}
        />
      ) : (
        <Tabs
          activeKey={salesWorkspace}
          onChange={(key) => setSalesWorkspace(key as SalesWorkspace)}
          items={[
            {
              key: 'COUNTER',
              label: 'Counter Sale',
              children: renderQuickSaleCard()
            },
            {
              key: 'REGISTER',
              label: 'Invoice Register',
              children: renderBranchInvoiceRegisterCard()
            },
            ...(isSystemAdmin
              ? [
                  {
                    key: 'RETURNS',
                    label: 'Return Approval',
                    children: renderReturnApprovalDesk()
                  }
                ]
              : [])
          ]}
        />
      )}
    </>
  );
}
