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
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { formatVehicleModelValue, isDiscontinuedVehicleModel } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { trackAsyncOperation } from '../utils/performance';
import { openPrintDocument, openPrintHtmlDocument } from '../utils/print';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import './PurchasesPage.css';

interface Supplier {
  id: string;
  code: string;
  name: string;
}

interface Part {
  id: string;
  code: string;
  name: string;
  purchasePrice?: number | string;
  stockQuantity?: number;
  applicableModels?: string[];
  shelf?: string | null;
}

interface PurchaseOrderItem {
  id: string;
  partId: string;
  quantity: number;
  unitCost: number | string;
  lineTotal: number | string;
  receivedQty: number;
  returnedQty: number;
  part: Part;
}

interface PurchaseDeliveryItem {
  id: string;
  receivedQty: number;
  part: Part;
}

interface PurchaseDeliveryDetailItem extends PurchaseDeliveryItem {
  purchaseOrderItem: {
    id: string;
    quantity: number;
    unitCost: number | string;
    receivedQty: number;
  };
}

interface PurchaseDelivery {
  id: string;
  doNo: string;
  totalReceivedQty: number;
  receivedAt: string;
  notes?: string | null;
  receivedBy?: {
    id: string;
    fullName: string;
    username: string;
  } | null;
  items: PurchaseDeliveryItem[];
  createdAt?: string;
}

interface PurchaseDeliveryDetail extends Omit<PurchaseDelivery, 'items'> {
  items: PurchaseDeliveryDetailItem[];
}

interface PurchaseOrder {
  id: string;
  orderNo: string;
  status: string;
  orderDate: string;
  createdAt?: string;
  ahlOrderNo?: string | null;
  paymentMethod?: string | null;
  prepaymentAmount?: number | string;
  returnedAmount?: number | string;
  paymentStatus?: string;
  totalAmount: number | string;
  supplier: Supplier;
  items: PurchaseOrderItem[];
  deliveries: PurchaseDelivery[];
  deliveryCount?: number;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  pendingQty: number;
  returnableQty: number;
  lastDoNo?: string | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
  cancellationRequestId?: string | null;
  cancellationReason?: string | null;
  cancellationReviewNotes?: string | null;
  cancellationRequestedAt?: string | null;
  cancellationReviewedAt?: string | null;
  returnStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
  returnRequestId?: string | null;
  returnReason?: string | null;
  returnReviewNotes?: string | null;
  returnRequestedAt?: string | null;
  returnReviewedAt?: string | null;
  latestReturnAmount?: number | null;
}

interface PurchasePartOverlapRow {
  id: string;
  orderNo: string;
  status: string;
  supplier: Supplier;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  pendingQty: number;
  updatedAt: string;
}

interface PurchasePartOverlapResponse {
  part: Pick<Part, 'id' | 'code' | 'name'>;
  rows: PurchasePartOverlapRow[];
}

interface RegisterRow {
  id: string;
  invoice: string;
  date: string;
  status: string;
  ahlOrderNo: string;
  supplier: string;
  amount: number;
  returnedAmount: number;
  netAmount: number;
  prepayment: number;
  supplierCreditAmount: number;
  paymentStatus: string;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  pendingQty: number;
  returnableQty: number;
  deliveries: number;
  lastDoNo?: string | null;
}

interface VoucherRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  description: string;
  amount: number | string;
  purchaseOrder?: {
    id: string;
    orderNo: string;
    ahlOrderNo?: string | null;
    supplier?: Supplier | null;
  } | null;
}

interface DraftLine {
  partId: string;
  quantity: number;
  unitCost: number;
}

interface ReceiveLine {
  itemId: string;
  partId: string;
  partLabel: string;
  orderedQty: number;
  receivedQty: number;
  pendingQty: number;
  unitCost: number;
  receiveNowQty: number;
}

interface CostChange {
  partId: string;
  partCode: string;
  partName: string;
  previousCost: number;
  receivedAtCost: number;
}

interface CostChangeDialog {
  orderId: string;
  items: CostChange[];
}

interface PurchaseMasterCacheEntry {
  suppliers: Supplier[];
  parts: Part[];
  loadedAt: number;
}

const PURCHASE_MASTER_CACHE_TTL_MS = 2 * 60 * 1000;

interface ReturnLine {
  itemId: string;
  partId: string;
  partLabel: string;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  returnableQty: number;
  unitCost: number;
  returnNowQty: number;
}

interface DraftLineEditContext {
  itemId: string;
  partId: string;
  partLabel: string;
  quantity: number;
  unitCost: number;
}

interface PurchaseFeedback {
  type: 'error' | 'info' | 'warning' | 'success';
  message: string;
}

const PURCHASE_PAYMENT_METHOD_OPTIONS = [
  { label: 'Cash', value: 'CASH' },
  { label: 'Bank Transfer', value: 'BANK_TRANSFER' },
  { label: 'Cheque', value: 'CHEQUE' },
  { label: 'Card', value: 'CARD' },
  { label: 'Online', value: 'ONLINE' },
  { label: 'Credit', value: 'CREDIT' }
] as const;

const PURCHASE_PAYER_ACCOUNT_OPTIONS = [
  { label: 'MMM', value: 'MMM' },
  { label: 'MHM', value: 'MHM' },
  { label: 'Cash Admin', value: 'CASH_ADMIN' },
  { label: 'Cash Drawer', value: 'CASH' }
] as const;

function buildRegisterRowFromOrder(order: PurchaseOrder): RegisterRow {
  const totalAmount = Number(order.totalAmount ?? 0);
  const returnedAmount = Number(order.returnedAmount ?? 0);
  const netAmount = Math.max(totalAmount - returnedAmount, 0);
  const paidAmount = Number(order.prepaymentAmount ?? 0);
  return {
    id: order.id,
    invoice: order.orderNo,
    date: dayjs(order.orderDate).format('YYYY-MM-DD'),
    status: order.status,
    ahlOrderNo: order.ahlOrderNo ?? '',
    supplier: `${order.supplier.code} - ${order.supplier.name}`,
    amount: totalAmount,
    returnedAmount,
    netAmount,
    prepayment: paidAmount,
    supplierCreditAmount: Math.max(paidAmount - netAmount, 0),
    paymentStatus: order.paymentStatus ?? 'UNPAID',
    orderedQty: Number(order.orderedQty ?? 0),
    receivedQty: Number(order.receivedQty ?? 0),
    returnedQty: Number(order.returnedQty ?? 0),
    pendingQty: Number(order.pendingQty ?? 0),
    returnableQty: Number(order.returnableQty ?? 0),
    deliveries: Number(order.deliveryCount ?? order.deliveries?.length ?? 0),
    lastDoNo: order.lastDoNo ?? order.deliveries?.[0]?.doNo ?? null
  };
}

function isAhlRegisterRow(row: RegisterRow) {
  const ahlOrderNo = String(row.ahlOrderNo ?? '').trim();
  if (ahlOrderNo) {
    return true;
  }

  const supplier = String(row.supplier ?? '').toLowerCase();
  return supplier.includes('atlas honda') || supplier.includes('105234') || supplier.includes('105948');
}

function sortPurchaseDeliveryRows(deliveries: PurchaseDeliveryDetail[]): PurchaseDeliveryDetail[] {
  return [...deliveries].sort((first, second) => {
    const receivedDiff = dayjs(first.receivedAt).valueOf() - dayjs(second.receivedAt).valueOf();
    if (receivedDiff !== 0) {
      return receivedDiff;
    }

    const createdDiff =
      dayjs(first.createdAt ?? first.receivedAt).valueOf() - dayjs(second.createdAt ?? second.receivedAt).valueOf();
    if (createdDiff !== 0) {
      return createdDiff;
    }

    return first.id.localeCompare(second.id);
  });
}

function getPendingAfterDelivery(
  deliveries: PurchaseDeliveryDetail[],
  targetDeliveryId: string,
  item: PurchaseDeliveryDetailItem
): number {
  let cumulativeReceived = 0;

  for (const delivery of sortPurchaseDeliveryRows(deliveries)) {
    for (const deliveryItem of delivery.items) {
      if (deliveryItem.purchaseOrderItem.id === item.purchaseOrderItem.id) {
        cumulativeReceived += Number(deliveryItem.receivedQty);
      }
    }

    if (delivery.id === targetDeliveryId) {
      break;
    }
  }

  return Math.max(0, Number(item.purchaseOrderItem.quantity) - cumulativeReceived);
}

function statusColor(status: string) {
  if (status === 'DRAFT') {
    return 'default';
  }
  if (status === 'SUBMITTED' || status === 'ORDERED') {
    return 'processing';
  }
  if (status === 'PARTIALLY_RECEIVED') {
    return 'gold';
  }
  if (status === 'RECEIVED') {
    return 'green';
  }
  if (status === 'CANCELLED') {
    return 'red';
  }
  return 'default';
}

const MAIN_PURCHASE_SHOP_CODE = 'MAIN';

function formatAhlOrderNo(value?: string | null) {
  return value?.trim() || '-';
}

function buildRegisterDateQuery(fromDate?: string, toDate?: string) {
  const params: Record<string, string> = {};
  if (fromDate) {
    params.from = dayjs(fromDate).startOf('day').toISOString();
  }
  if (toDate) {
    params.to = dayjs(toDate).endOf('day').toISOString();
  }
  return params;
}

function formatPurchaseCreatedAt(value?: string | null, fallback?: string | null) {
  const source = value ?? fallback;
  if (!source) {
    return '-';
  }

  const parsed = dayjs(source);
  if (!parsed.isValid()) {
    return source;
  }

  return parsed.format('YYYY-MM-DD HH:mm');
}

function matchesPurchaseQueueSearch(order: PurchaseOrder, rawSearch: string) {
  const search = rawSearch.trim().toLowerCase();
  if (!search) {
    return true;
  }

  return [
    order.orderNo,
    order.ahlOrderNo,
    order.status,
    order.paymentStatus,
    order.supplier.code,
    order.supplier.name,
    order.paymentMethod,
    order.cancellationStatus,
    order.cancellationReason,
    order.cancellationReviewNotes,
    order.returnStatus,
    order.returnReason,
    order.returnReviewNotes,
    order.totalAmount,
    order.returnedAmount,
    order.returnableQty,
    order.pendingQty,
    order.receivedQty,
    formatPurchaseCreatedAt(order.createdAt, order.orderDate),
    order.items.map((item) => `${item.part.code} ${item.part.name}`).join(' '),
    order.deliveries.map((delivery) => delivery.doNo).join(' ')
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .includes(search);
}

export function PurchasesPage() {
  const location = useLocation();
  const { selectedShopId, shops, user } = useAuth();
  const [supplierForm] = Form.useForm();
  const [draftHeaderForm] = Form.useForm();
  const [draftLineForm] = Form.useForm();
  const [draftOrderLineForm] = Form.useForm();
  const [draftLineEditForm] = Form.useForm();
  const [submitOrderForm] = Form.useForm();
  const watchedSubmitPaidAmount = Number(Form.useWatch('paidAmount', submitOrderForm) ?? 0);
  const [receiveForm] = Form.useForm();
  const [returnRequestForm] = Form.useForm();
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [registerRows, setRegisterRows] = useState<RegisterRow[]>([]);
  const [voucherRows, setVoucherRows] = useState<VoucherRow[]>([]);
  const [supplierSetupOpen, setSupplierSetupOpen] = useState(false);
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [returnRequestModalOpen, setReturnRequestModalOpen] = useState(false);
  const [draftEditorOpen, setDraftEditorOpen] = useState(false);
  const [draftLineEditOpen, setDraftLineEditOpen] = useState(false);
  const [selectedSubmitOrder, setSelectedSubmitOrder] = useState<PurchaseOrder | null>(null);
  const [selectedReceiveOrder, setSelectedReceiveOrder] = useState<PurchaseOrder | null>(null);
  const [selectedReturnOrder, setSelectedReturnOrder] = useState<PurchaseOrder | null>(null);
  const [selectedDraftOrder, setSelectedDraftOrder] = useState<PurchaseOrder | null>(null);
  const [selectedPurchaseDetail, setSelectedPurchaseDetail] = useState<PurchaseOrder | null>(null);
  const [editingDraftLine, setEditingDraftLine] = useState<DraftLineEditContext | null>(null);
  const [receiveLines, setReceiveLines] = useState<ReceiveLine[]>([]);
  const [returnLines, setReturnLines] = useState<ReturnLine[]>([]);
  const [deliveryDetailsOpen, setDeliveryDetailsOpen] = useState(false);
  const [deliveryDetailsLoading, setDeliveryDetailsLoading] = useState(false);
  const [selectedDeliveryDetail, setSelectedDeliveryDetail] = useState<PurchaseDeliveryDetail | null>(null);
  const [selectedDeliveryOrder, setSelectedDeliveryOrder] = useState<PurchaseOrder | null>(null);
  const [deliveryContextRows, setDeliveryContextRows] = useState<PurchaseDeliveryDetail[]>([]);
  const [cancelRequestModalOpen, setCancelRequestModalOpen] = useState(false);
  const [cancelRequestTarget, setCancelRequestTarget] = useState<PurchaseOrder | null>(null);
  const [cancelRequestReason, setCancelRequestReason] = useState('');
  const [returnRequestReason, setReturnRequestReason] = useState('');
  const [costChangeDialog, setCostChangeDialog] = useState<CostChangeDialog | null>(null);
  const [costUpdateReason, setCostUpdateReason] = useState('');
  const [submittingCostUpdate, setSubmittingCostUpdate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [submittingReceive, setSubmittingReceive] = useState(false);
  const [submittingCancelRequest, setSubmittingCancelRequest] = useState(false);
  const [submittingReturnRequest, setSubmittingReturnRequest] = useState(false);
  const [submittingDraftLine, setSubmittingDraftLine] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<PurchaseFeedback | null>(null);
  const [supplierFeedback, setSupplierFeedback] = useState<PurchaseFeedback | null>(null);
  const [draftFeedback, setDraftFeedback] = useState<PurchaseFeedback | null>(null);
  const [submitFeedback, setSubmitFeedback] = useState<PurchaseFeedback | null>(null);
  const [receiveFeedback, setReceiveFeedback] = useState<PurchaseFeedback | null>(null);
  const [cancelRequestFeedback, setCancelRequestFeedback] = useState<PurchaseFeedback | null>(null);
  const [returnRequestFeedback, setReturnRequestFeedback] = useState<PurchaseFeedback | null>(null);
  const [draftEditorFeedback, setDraftEditorFeedback] = useState<PurchaseFeedback | null>(null);
  const [registerFromDate, setRegisterFromDate] = useState<string>(dayjs().startOf('month').format('YYYY-MM-DD'));
  const [registerToDate, setRegisterToDate] = useState<string>(dayjs().format('YYYY-MM-DD'));
  const [purchaseSearch, setPurchaseSearch] = useState('');
  const [processingQueueSearch, setProcessingQueueSearch] = useState('');
  const [completedQueueSearch, setCompletedQueueSearch] = useState('');
  const deferredProcessingQueueSearch = useDeferredValue(processingQueueSearch);
  const deferredCompletedQueueSearch = useDeferredValue(completedQueueSearch);
  const [debouncedPurchaseSearch, setDebouncedPurchaseSearch] = useState('');
  const partSelectRef = useRef<any>(null);
  const highlightedPurchaseId = useMemo(() => new URLSearchParams(location.search).get('highlightPurchaseId') ?? '', [location.search]);
  const [expandedPurchaseRowKeys, setExpandedPurchaseRowKeys] = useState<string[]>([]);
  const autoExpandedPurchaseIdRef = useRef('');
  const purchaseMasterCacheRef = useRef<Map<string, PurchaseMasterCacheEntry>>(new Map());

  useEffect(() => {
    const nextSearch = new URLSearchParams(location.search).get('q') ?? '';
    setPurchaseSearch((current) => (current === nextSearch ? current : nextSearch));
  }, [location.search]);

  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const purchasingEnabledForShop = selectedShop?.code === MAIN_PURCHASE_SHOP_CODE;
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const supplierSelectOptions = useMemo(
    () =>
      sortByText(suppliers, (supplier) => supplier.name).map((supplier) => ({
        label: `${supplier.code} - ${supplier.name}`,
        value: supplier.id
      })),
    [suppliers]
  );

  const renderPurchasePartOption = useCallback(
    (option: any) => {
      const part = (option.data as { part?: Part })?.part;
      if (!part) {
        return option.label;
      }

      const models = part.applicableModels ?? [];
      const stockQty = Number(part.stockQuantity ?? 0);

      return (
        <div className="purchases-part-option">
          <div className="purchases-part-option__main">
            <div className="purchases-part-option__code">{part.code}</div>
            <div className="purchases-part-option__name">{part.name}</div>
            <div className="purchases-part-option__models">
              {models.length > 0 ? (
                models.map((model) => (
                  <span
                    key={model}
                    className={`purchases-part-option__model-badge${isDiscontinuedVehicleModel(model) ? ' purchases-part-option__model-badge--discontinued' : ''}`}
                  >
                    {formatVehicleModelValue(model)}
                  </span>
                ))
              ) : (
                <span className="purchases-part-option__model-badge">ALL MODELS</span>
              )}
            </div>
            <div className="purchases-part-option__meta">
              <span className="purchases-part-option__pill purchases-part-option__pill--cost">
                Cost {Number(part.purchasePrice ?? 0).toFixed(2)}
              </span>
            </div>
          </div>
          <div className="purchases-part-option__side">
            <div className={`purchases-part-option__stock${stockQty <= 0 ? ' purchases-part-option__stock--zero' : ''}`}>
              Stock {stockQty}
            </div>
            {part.shelf?.trim() ? <div className="purchases-part-option__shelf">Shelf {part.shelf}</div> : null}
          </div>
        </div>
      );
    },
    []
  );

  const partSelectOptions = useMemo(
    () =>
      sortByText(parts, (part) => part.name).map((part) => ({
        label: `${part.code} - ${part.name}`,
        value: part.id,
        searchText: [part.code, part.name, ...(part.applicableModels ?? []), `stock ${Number(part.stockQuantity ?? 0)}`].join(' ').toLowerCase(),
        part
      })),
    [parts]
  );
  const purchaseOrderLookup = useMemo(() => new Map(orders.map((order) => [order.id, order])), [orders]);

  const draftTotal = useMemo(
    () => draftLines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0),
    [draftLines]
  );
  const registerTotals = useMemo(
    () => ({
      amount: registerRows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
      orderedQty: registerRows.reduce((sum, row) => sum + Number(row.orderedQty ?? 0), 0),
      receivedQty: registerRows.reduce((sum, row) => sum + Number(row.receivedQty ?? 0), 0),
      pendingQty: registerRows.reduce((sum, row) => sum + Number(row.pendingQty ?? 0), 0)
    }),
    [registerRows]
  );
  const ahlPositionSummary = useMemo(() => {
    const ahlRows = registerRows.filter(isAhlRegisterRow);
    return {
      orderCount: ahlRows.length,
      purchaseValue: ahlRows.reduce((sum, row) => sum + Number(row.netAmount ?? 0), 0),
      paidAmount: ahlRows.reduce((sum, row) => sum + Number(row.prepayment ?? 0), 0),
      payableAmount: ahlRows.reduce((sum, row) => sum + Math.max(Number(row.netAmount ?? 0) - Number(row.prepayment ?? 0), 0), 0),
      supplierCredit: ahlRows.reduce((sum, row) => sum + Number(row.supplierCreditAmount ?? 0), 0),
      partsReceivableQty: ahlRows.reduce((sum, row) => sum + Number(row.pendingQty ?? 0), 0)
    };
  }, [registerRows]);
  const submitOrderSummary = useMemo(() => {
    if (!selectedSubmitOrder) {
      return null;
    }

    const totalAmount = Number(selectedSubmitOrder.totalAmount ?? 0);
    const paidNow = Math.max(0, watchedSubmitPaidAmount);
    return {
      totalAmount,
      paidNow,
      payableAmount: Math.max(totalAmount - paidNow, 0),
      partsReceivableQty: Number(selectedSubmitOrder.pendingQty ?? 0)
    };
  }, [selectedSubmitOrder, watchedSubmitPaidAmount]);
  const processingOrders = useMemo(
    () =>
      orders
        .filter((order) => order.status !== 'RECEIVED' && order.status !== 'CANCELLED')
        .filter((order) => matchesPurchaseQueueSearch(order, deferredProcessingQueueSearch)),
    [deferredProcessingQueueSearch, orders]
  );
  const completedOrders = useMemo(
    () =>
      orders
        .filter((order) => order.status === 'RECEIVED' || order.status === 'CANCELLED')
        .filter((order) => matchesPurchaseQueueSearch(order, deferredCompletedQueueSearch)),
    [deferredCompletedQueueSearch, orders]
  );

  useEffect(() => {
    if (!selectedShopId || !highlightedPurchaseId || loading) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightedPurchaseId}`;
    if (autoExpandedPurchaseIdRef.current === autoOpenKey) {
      return;
    }

    const match = orders.find((order) => order.id === highlightedPurchaseId);
    if (!match) {
      return;
    }

    autoExpandedPurchaseIdRef.current = autoOpenKey;
    setExpandedPurchaseRowKeys([match.id]);
    setSelectedPurchaseDetail(match);
  }, [highlightedPurchaseId, loading, orders, selectedShopId]);

  useEffect(() => {
    if (!selectedPurchaseDetail) {
      return;
    }

    const refreshedOrder = orders.find((order) => order.id === selectedPurchaseDetail.id);
    if (!refreshedOrder) {
      setSelectedPurchaseDetail(null);
      return;
    }

    if (refreshedOrder !== selectedPurchaseDetail) {
      setSelectedPurchaseDetail(refreshedOrder);
    }
  }, [orders, selectedPurchaseDetail]);

  const load = useCallback(async (searchTermOverride?: string) => {
    if (!selectedShopId) {
      return;
    }

    setLoading(true);
    try {
      const searchTerm = (searchTermOverride ?? debouncedPurchaseSearch).trim() || undefined;
      const dateQuery = buildRegisterDateQuery(registerFromDate, registerToDate);
      await trackAsyncOperation('purchases.load', async () => {
        const now = Date.now();
        const cachedMasters = purchaseMasterCacheRef.current.get(selectedShopId);
        const mastersPromise =
          cachedMasters && now - cachedMasters.loadedAt < PURCHASE_MASTER_CACHE_TTL_MS
            ? Promise.resolve(cachedMasters)
            : Promise.all([
                api.get<Supplier[]>('/suppliers', { params: { shopId: selectedShopId } }),
                api.get<Part[]>('/inventory/parts', { params: { shopId: selectedShopId } })
              ]).then(([supRes, partRes]) => {
                const nextEntry: PurchaseMasterCacheEntry = {
                  suppliers: supRes.data,
                  parts: partRes.data,
                  loadedAt: Date.now()
                };
                purchaseMasterCacheRef.current.set(selectedShopId, nextEntry);
                return nextEntry;
              });

        const [masters, orderRes, registerRes, voucherRes] = await Promise.all([
          mastersPromise,
          api.get<PurchaseOrder[]>('/purchases/orders', {
            params: { shopId: selectedShopId, query: searchTerm }
          }),
          api.get<{ rows: RegisterRow[] }>('/purchases/orders/register', {
            params: { shopId: selectedShopId, ...dateQuery, query: searchTerm }
          }),
          api.get<VoucherRow[]>('/purchases/payment-vouchers', {
            params: { shopId: selectedShopId, query: searchTerm }
          })
        ]);

        setSuppliers(masters.suppliers);
        setParts(masters.parts);
        setOrders(orderRes.data);
        setRegisterRows(registerRes.data.rows);
        setVoucherRows(voucherRes.data);
        setPageFeedback(null);
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load purchase module');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setLoading(false);
    }
  }, [debouncedPurchaseSearch, registerFromDate, registerToDate, selectedShopId]);

  useEffect(() => {
    draftHeaderForm.resetFields();
    draftLineForm.resetFields();
    draftOrderLineForm.resetFields();
    draftLineEditForm.resetFields();
    submitOrderForm.resetFields();
    receiveForm.resetFields();
    returnRequestForm.resetFields();
    setDraftLines([]);
    setSubmitModalOpen(false);
    setReceiveModalOpen(false);
    setReturnRequestModalOpen(false);
    setCancelRequestModalOpen(false);
    setDraftEditorOpen(false);
    setDraftLineEditOpen(false);
    setSelectedSubmitOrder(null);
    setSelectedReceiveOrder(null);
    setSelectedReturnOrder(null);
    setSelectedDraftOrder(null);
    setSelectedPurchaseDetail(null);
    setEditingDraftLine(null);
    setReceiveLines([]);
    setReturnLines([]);
    setCancelRequestTarget(null);
    setCancelRequestReason('');
    setReturnRequestReason('');
    setSupplierFeedback(null);
    setDraftFeedback(null);
    setSubmitFeedback(null);
    setReceiveFeedback(null);
    setCancelRequestFeedback(null);
    setReturnRequestFeedback(null);
    setDraftEditorFeedback(null);
  }, [
    draftHeaderForm,
    draftLineForm,
    draftOrderLineForm,
    draftLineEditForm,
    receiveForm,
    returnRequestForm,
    selectedShopId,
    submitOrderForm
  ]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPurchaseSearch(purchaseSearch);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [purchaseSearch]);

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    void load();
  }, [load, selectedShopId]);

  const applyUpdatedOrderToState = useCallback((updatedOrder: PurchaseOrder) => {
    setOrders((prev) => prev.map((order) => (order.id === updatedOrder.id ? updatedOrder : order)));
    setRegisterRows((prev) => prev.map((row) => (row.id === updatedOrder.id ? buildRegisterRowFromOrder(updatedOrder) : row)));
    setSelectedDraftOrder((current) => (current?.id === updatedOrder.id ? updatedOrder : current));
    setSelectedSubmitOrder((current) => (current?.id === updatedOrder.id ? updatedOrder : current));
    setSelectedReceiveOrder((current) => (current?.id === updatedOrder.id ? updatedOrder : current));
    setSelectedReturnOrder((current) => (current?.id === updatedOrder.id ? updatedOrder : current));
    setSelectedPurchaseDetail((current) => (current?.id === updatedOrder.id ? updatedOrder : current));
  }, []);

  const openPurchaseDetail = useCallback((order: PurchaseOrder) => {
    setSelectedPurchaseDetail(order);
  }, []);

  const openCancelRequestModal = useCallback((order: PurchaseOrder) => {
    setCancelRequestTarget(order);
    setCancelRequestReason(order.cancellationStatus === 'REJECTED' ? order.cancellationReason ?? '' : '');
    setCancelRequestFeedback(null);
    setCancelRequestModalOpen(true);
  }, []);

  const openReturnRequestModal = useCallback((order: PurchaseOrder) => {
    const lines = order.items
      .map((item) => {
        const returnableQty = Math.max(Number(item.receivedQty ?? 0) - Number(item.returnedQty ?? 0), 0);
        return {
          itemId: item.id,
          partId: item.partId,
          partLabel: `${item.part.code} - ${item.part.name}`,
          orderedQty: Number(item.quantity ?? 0),
          receivedQty: Number(item.receivedQty ?? 0),
          returnedQty: Number(item.returnedQty ?? 0),
          returnableQty,
          unitCost: Number(item.unitCost ?? 0),
          returnNowQty: 0
        };
      })
      .filter((line) => line.returnableQty > 0);

    setSelectedReturnOrder(order);
    setReturnLines(lines);
    setReturnRequestReason(order.returnStatus === 'REJECTED' ? order.returnReason ?? '' : '');
    setReturnRequestFeedback(null);
    returnRequestForm.resetFields();
    setReturnRequestModalOpen(true);
  }, [returnRequestForm]);

  const closeCancelRequestModal = useCallback(() => {
    if (submittingCancelRequest) {
      return;
    }
    setCancelRequestModalOpen(false);
    setCancelRequestTarget(null);
    setCancelRequestReason('');
    setCancelRequestFeedback(null);
  }, [submittingCancelRequest]);

  const closeReturnRequestModal = useCallback(() => {
    if (submittingReturnRequest) {
      return;
    }
    setReturnRequestModalOpen(false);
    setSelectedReturnOrder(null);
    setReturnLines([]);
    setReturnRequestReason('');
    setReturnRequestFeedback(null);
    returnRequestForm.resetFields();
  }, [returnRequestForm, submittingReturnRequest]);

  const submitPurchaseCancellationRequest = useCallback(async () => {
    if (!cancelRequestTarget) {
      return;
    }

    const reason = cancelRequestReason.trim();
    if (reason.length < 5) {
      const detail = 'Add at least 5 characters before requesting purchase cancellation.';
      setCancelRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setSubmittingCancelRequest(true);
    setCancelRequestFeedback(null);
    try {
      await api.post(`/purchases/orders/${cancelRequestTarget.id}/cancel-request`, { reason });
      message.success(`Purchase cancellation approval requested for ${cancelRequestTarget.orderNo}`);
      setPageFeedback({
        type: 'success',
        message: `Purchase cancellation approval requested for ${cancelRequestTarget.orderNo}.`
      });
      closeCancelRequestModal();
      await load(purchaseSearch);
    } catch (error) {
      const detail = getApiErrorMessage(error, `Failed to request cancellation for ${cancelRequestTarget.orderNo}`);
      setCancelRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingCancelRequest(false);
    }
  }, [cancelRequestReason, cancelRequestTarget, closeCancelRequestModal, load, purchaseSearch]);

  const submitPurchaseReturnRequest = useCallback(async () => {
    if (!selectedReturnOrder) {
      return;
    }

    const reason = returnRequestReason.trim();
    if (reason.length < 5) {
      const detail = 'Add at least 5 characters before requesting supplier return approval.';
      setReturnRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const items = returnLines
      .filter((line) => Number(line.returnNowQty) > 0)
      .map((line) => ({
        itemId: line.itemId,
        quantity: Number(line.returnNowQty)
      }));

    if (!items.length) {
      const detail = 'Enter at least one return quantity before sending the supplier return request.';
      setReturnRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const invalidLine = returnLines.find((line) => Number(line.returnNowQty) > Number(line.returnableQty));
    if (invalidLine) {
      const detail = `${invalidLine.partLabel} exceeds the available returnable quantity.`;
      setReturnRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setSubmittingReturnRequest(true);
    setReturnRequestFeedback(null);
    try {
      await api.post(`/purchases/orders/${selectedReturnOrder.id}/return-request`, {
        reason,
        items
      });
      message.success(`Supplier return approval requested for ${selectedReturnOrder.orderNo}`);
      setPageFeedback({
        type: 'success',
        message: `Supplier return approval requested for ${selectedReturnOrder.orderNo}.`
      });
      closeReturnRequestModal();
      await load(purchaseSearch);
    } catch (error) {
      const detail = getApiErrorMessage(error, `Failed to request supplier return for ${selectedReturnOrder.orderNo}`);
      setReturnRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingReturnRequest(false);
    }
  }, [closeReturnRequestModal, load, purchaseSearch, returnLines, returnRequestReason, selectedReturnOrder]);

  const confirmPurchasePartOverlap = useCallback(
    async (partId: string, quantity: number, excludeOrderId?: string) => {
      if (!selectedShopId) {
        return true;
      }

      try {
        const response = await api.get<PurchasePartOverlapResponse>('/purchases/orders/part-overlaps', {
          params: {
            shopId: selectedShopId,
            partId,
            excludeOrderId
          }
        });

        if (!response.data.rows.length) {
          return true;
        }

        return await new Promise<boolean>((resolve) => {
          const modal = Modal.confirm({
            title: 'Item Already Added In Other Orders',
            width: 760,
            okText: 'Add It Anyway',
            cancelText: 'Leave It',
            content: (
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Typography.Text strong>{`${response.data.part.code} - ${response.data.part.name}`}</Typography.Text>
                <Typography.Text type="secondary">
                  Qty to add: {quantity}. This product already exists in other open purchase orders. Review the order numbers below before adding another line.
                </Typography.Text>
                <Table<PurchasePartOverlapRow>
                  size="small"
                  rowKey="id"
                  pagination={false}
                  dataSource={response.data.rows}
                  columns={[
                    { title: 'Order No', dataIndex: 'orderNo', width: 140 },
                    { title: 'Status', dataIndex: 'status', width: 140 },
                    {
                      title: 'Supplier',
                      width: 200,
                      render: (_, row) => `${row.supplier.code} - ${row.supplier.name}`
                    },
                    {
                      title: 'Ordered',
                      width: 90,
                      render: (_, row) => Number(row.orderedQty ?? 0).toFixed(0)
                    },
                    {
                      title: 'Pending',
                      width: 90,
                      render: (_, row) => Number(row.pendingQty ?? 0).toFixed(0)
                    }
                  ]}
                />
              </Space>
            ),
            onOk: () => {
              resolve(true);
              modal.destroy();
            },
            onCancel: () => {
              resolve(false);
              modal.destroy();
            }
          });
        });
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to check existing purchase orders');
        message.error(detail);
        return false;
      }
    },
    [selectedShopId]
  );

  const addDraftLine = async () => {
    try {
      const values = await draftLineForm.validateFields();
      const quantity = Number(values.quantity);
      const unitCost = Number(values.unitCost);

      const duplicateIndex = draftLines.findIndex((line) => line.partId === values.partId);
      if (duplicateIndex >= 0) {
        message.warning('Product already added. Adjust quantity in existing line.');
        return;
      }

      const canContinue = await confirmPurchasePartOverlap(values.partId, quantity);
      if (!canContinue) {
        return;
      }

      setDraftLines((prev) => [
        ...prev,
        {
          partId: values.partId,
          quantity,
          unitCost
        }
      ]);
      draftLineForm.resetFields();
      setTimeout(() => {
        partSelectRef.current?.focus?.();
      }, 60);
    } catch {
      // validation handled by form
    }
  };

  const submitDraftOrder = async () => {
    if (!selectedShopId) {
      return;
    }
    if (!purchasingEnabledForShop) {
      message.error('Purchasing is disabled for this shop');
      return;
    }

    const headerValues = await draftHeaderForm.validateFields();
    if (draftLines.length === 0) {
      message.error('Add at least one product line');
      return;
    }

    setSubmittingDraft(true);
    setDraftFeedback(null);
    try {
      const createdOrder = await api.post<{ id: string; orderNo: string }>('/purchases/orders', {
        shopId: selectedShopId,
        supplierId: headerValues.supplierId,
        notes: headerValues.notes,
        items: draftLines
      });
      message.success('Draft purchase order created');
      draftHeaderForm.resetFields();
      draftLineForm.resetFields();
      setDraftLines([]);
      setDraftFeedback({ type: 'success', message: 'Draft purchase order created successfully.' });
      await load(purchaseSearch);
      void openPrintDocument(`/purchases/orders/${createdOrder.data.id}/print`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create draft order');
      setDraftFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingDraft(false);
    }
  };

  const openSubmitOrderModal = (order: PurchaseOrder) => {
    setSubmitFeedback(null);
    setSelectedSubmitOrder(order);
    submitOrderForm.setFieldsValue({
      ahlOrderNo: order.ahlOrderNo ?? '',
      paymentMethod: order.paymentMethod ?? undefined,
      paidAmount: Number(order.prepaymentAmount ?? 0),
      payerAccountCode: 'MMM'
    });
    setSubmitModalOpen(true);
  };

  const submitOrderForApproval = async () => {
    if (!selectedSubmitOrder) {
      return;
    }
    if (!purchasingEnabledForShop) {
      message.error('Purchasing is disabled for this shop');
      return;
    }

    const values = await submitOrderForm.validateFields();
    setSubmittingOrder(true);
    setSubmitFeedback(null);
    try {
      await api.post(`/purchases/orders/${selectedSubmitOrder.id}/submit`, values);
      message.success('Purchase order submitted');
      setSubmitFeedback({ type: 'success', message: 'Order submitted successfully.' });
      const submittedOrderId = selectedSubmitOrder.id;
      setSubmitModalOpen(false);
      setSelectedSubmitOrder(null);
      submitOrderForm.resetFields();
      await load(purchaseSearch);
      void openPrintDocument(`/purchases/orders/${submittedOrderId}/payment-request/print`);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to submit order');
      setSubmitFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingOrder(false);
    }
  };

  const openReceiveModal = (order: PurchaseOrder) => {
    if (!purchasingEnabledForShop) {
      message.error('Purchasing is disabled for this shop');
      return;
    }
    const lines = order.items
      .map((item) => {
        const pendingQty = Math.max(item.quantity - item.receivedQty, 0);
        return {
          itemId: item.id,
          partId: item.partId,
          partLabel: `${item.part.code} - ${item.part.name}`,
          orderedQty: item.quantity,
          receivedQty: item.receivedQty,
          pendingQty,
          unitCost: Number(item.unitCost),
          receiveNowQty: 0
        } satisfies ReceiveLine;
      })
      .filter((line) => line.pendingQty > 0);

    setReceiveFeedback(null);
    setSelectedReceiveOrder(order);
    setReceiveLines(lines);
    receiveForm.setFieldsValue({
      doNo: '',
      notes: ''
    });
    setReceiveModalOpen(true);
  };

  const openDraftEditor = (order: PurchaseOrder) => {
    setDraftEditorFeedback(null);
    setSelectedDraftOrder(order);
    draftOrderLineForm.resetFields();
    draftOrderLineForm.setFieldsValue({ quantity: 1 });
    setDraftEditorOpen(true);
  };

  const closeDraftEditor = () => {
    if (submittingDraftLine) {
      return;
    }
    setDraftEditorOpen(false);
    setDraftEditorFeedback(null);
    setSelectedDraftOrder(null);
    draftOrderLineForm.resetFields();
    setDraftLineEditOpen(false);
    setEditingDraftLine(null);
    draftLineEditForm.resetFields();
  };

  const addLineToDraftOrder = async () => {
    if (!selectedDraftOrder) {
      return;
    }

    let values: { partId: string; quantity: number; unitCost: number };
    try {
      values = await draftOrderLineForm.validateFields();
    } catch {
      return;
    }

    const existingLine = selectedDraftOrder.items?.find((item) => item.partId === values.partId);
    if (existingLine) {
      message.warning('This part is already in this order. Edit the existing line instead.');
      return;
    }

    const canContinue = await confirmPurchasePartOverlap(values.partId, Number(values.quantity), selectedDraftOrder.id);
    if (!canContinue) {
      return;
    }

    setSubmittingDraftLine(true);
    setDraftEditorFeedback(null);
    try {
      const response = await api.post<PurchaseOrder>(`/purchases/orders/${selectedDraftOrder.id}/items`, {
        partId: values.partId,
        quantity: Number(values.quantity),
        unitCost: Number(values.unitCost)
      });
      applyUpdatedOrderToState(response.data);
      draftOrderLineForm.resetFields();
      draftOrderLineForm.setFieldsValue({ quantity: 1 });
      message.success('Product line added to draft');
      setDraftEditorFeedback({ type: 'success', message: 'Product line added to draft.' });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to add product line');
      setDraftEditorFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingDraftLine(false);
    }
  };

  const openDraftLineEditor = (item: PurchaseOrderItem) => {
    setEditingDraftLine({
      itemId: item.id,
      partId: item.partId,
      partLabel: `${item.part.code} - ${item.part.name}`,
      quantity: Number(item.quantity),
      unitCost: Number(item.unitCost)
    });
    draftLineEditForm.setFieldsValue({
      partId: item.partId,
      quantity: Number(item.quantity),
      unitCost: Number(item.unitCost)
    });
    setDraftLineEditOpen(true);
  };

  const submitDraftLineEdit = async () => {
    if (!selectedDraftOrder || !editingDraftLine) {
      return;
    }

    let values: { quantity: number; unitCost: number };
    try {
      values = await draftLineEditForm.validateFields();
    } catch {
      return;
    }
    setSubmittingDraftLine(true);
    setDraftEditorFeedback(null);
    try {
      const response = await api.patch<PurchaseOrder>(
        `/purchases/orders/${selectedDraftOrder.id}/items/${editingDraftLine.itemId}`,
        {
          quantity: Number(values.quantity),
          unitCost: Number(values.unitCost)
        }
      );
      applyUpdatedOrderToState(response.data);
      setDraftLineEditOpen(false);
      setEditingDraftLine(null);
      draftLineEditForm.resetFields();
      message.success('Draft line updated');
      setDraftEditorFeedback({ type: 'success', message: 'Draft line updated.' });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update draft line');
      setDraftEditorFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingDraftLine(false);
    }
  };

  const removeDraftLine = async (item: PurchaseOrderItem) => {
    if (!selectedDraftOrder) {
      return;
    }

    setSubmittingDraftLine(true);
    setDraftEditorFeedback(null);
    try {
      const response = await api.delete<PurchaseOrder>(
        `/purchases/orders/${selectedDraftOrder.id}/items/${item.id}`
      );
      applyUpdatedOrderToState(response.data);
      message.success('Draft line removed');
      setDraftEditorFeedback({ type: 'success', message: 'Draft line removed.' });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to remove draft line');
      setDraftEditorFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingDraftLine(false);
    }
  };

  const confirmRemoveDraftLine = (item: PurchaseOrderItem) => {
    Modal.confirm({
      title: 'Remove this product from draft?',
      content: `${item.part.code} - ${item.part.name}`,
      okText: 'Remove',
      okButtonProps: { danger: true },
      cancelText: 'Cancel',
      onOk: async () => {
        await removeDraftLine(item);
      }
    });
  };

  const submitReceive = async () => {
    if (!selectedReceiveOrder) {
      return;
    }
    if (!purchasingEnabledForShop) {
      message.error('Purchasing is disabled for this shop');
      return;
    }

    const values = await receiveForm.validateFields();
    const receivedItems = receiveLines
      .filter((line) => Number(line.receiveNowQty) > 0)
      .map((line) => ({
        itemId: line.itemId,
        receivedQty: Number(line.receiveNowQty)
      }));

    if (receivedItems.length === 0) {
      message.error('Enter at least one receive quantity');
      return;
    }

    const invalidLine = receiveLines.find((line) => Number(line.receiveNowQty) > line.pendingQty);
    if (invalidLine) {
      message.error(`Receive qty cannot exceed pending for ${invalidLine.partLabel}`);
      return;
    }

    setSubmittingReceive(true);
    setReceiveFeedback(null);
    try {
      const response = await api.post<PurchaseOrder & { costChanges?: CostChange[] }>(`/purchases/orders/${selectedReceiveOrder.id}/receive`, {
        doNo: values.doNo,
        notes: values.notes,
        receivedItems
      });
      const { costChanges, ...updatedOrder } = response.data;
      message.success('Delivery received and stock updated');
      setReceiveFeedback({ type: 'success', message: 'Delivery received and stock updated successfully.' });
      setOrders((prev) =>
        prev.map((order) => (order.id === updatedOrder.id ? updatedOrder : order))
      );
      setRegisterRows((prev) =>
        prev.map((row) => (row.id === updatedOrder.id ? buildRegisterRowFromOrder(updatedOrder) : row))
      );
      // Auto-print the delivery receipt for the latest delivery
      const latestDelivery = updatedOrder.deliveries?.[0];
      if (latestDelivery?.id) {
        void openPrintDocument(`/purchases/orders/${updatedOrder.id}/deliveries/${latestDelivery.id}/print`);
      }
      setReceiveModalOpen(false);
      setSelectedReceiveOrder(null);
      setReceiveLines([]);
      receiveForm.resetFields();
      if (Array.isArray(costChanges) && costChanges.length > 0) {
        setCostUpdateReason('');
        setCostChangeDialog({ orderId: updatedOrder.id, items: costChanges });
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to receive delivery');
      setReceiveFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingReceive(false);
    }
  };

  const submitCostUpdate = async () => {
    if (!costChangeDialog) {
      return;
    }
    const reason = costUpdateReason.trim();
    if (reason.length < 10) {
      message.error('Reason must be at least 10 characters');
      return;
    }
    setSubmittingCostUpdate(true);
    try {
      await api.patch(`/purchases/orders/${costChangeDialog.orderId}/cost-update`, {
        items: costChangeDialog.items.map((item) => ({
          partId: item.partId,
          newCost: item.receivedAtCost,
          reason
        }))
      });
      message.success('Cost prices updated');
      setCostChangeDialog(null);
      setCostUpdateReason('');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to update cost prices'));
    } finally {
      setSubmittingCostUpdate(false);
    }
  };

  const downloadRegisterCsv = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const response = await api.get('/purchases/orders/register/export', {
        params: {
          shopId: selectedShopId,
          ...buildRegisterDateQuery(registerFromDate, registerToDate),
          query: purchaseSearch.trim() || undefined
        },
        responseType: 'blob'
      });
      const blob = new Blob([response.data], { type: 'text/csv;charset=utf-8' });
      const downloadUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = `purchase-register-${selectedShopId}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to export register'));
    }
  };

  const printRegister = async () => {
    if (!selectedShopId) {
      return;
    }

    const query = new URLSearchParams({
      shopId: selectedShopId
    });
    const rangeQuery = buildRegisterDateQuery(registerFromDate, registerToDate);
    if (rangeQuery.from) {
      query.set('from', rangeQuery.from);
    }
    if (rangeQuery.to) {
      query.set('to', rangeQuery.to);
    }
    if (purchaseSearch.trim()) {
      query.set('query', purchaseSearch.trim());
    }
    await openPrintDocument(`/purchases/orders/register/print?${query.toString()}`);
  };

  const printPurchaseOrder = async (orderId: string) => {
    await openPrintDocument(`/purchases/orders/${orderId}/print`);
  };

  const printPurchasePaymentRequest = async (orderId: string) => {
    await openPrintDocument(`/purchases/orders/${orderId}/payment-request/print`);
  };

  const printPurchaseVoucher = async (voucherId: string) => {
    await openPrintDocument(`/purchases/payment-vouchers/${voucherId}/print`);
  };

  const printPurchaseDelivery = async (orderId: string, deliveryId: string) => {
    await openPrintDocument(`/purchases/orders/${orderId}/deliveries/${deliveryId}/print`);
  };

  const openDeliveryDetails = async (order: PurchaseOrder, deliveryId: string) => {
    setDeliveryDetailsLoading(true);
    try {
      const response = await api.get<PurchaseDeliveryDetail[]>(`/purchases/orders/${order.id}/deliveries`);
      const targetDelivery = response.data.find((delivery) => delivery.id === deliveryId);
      if (!targetDelivery) {
        message.error('Delivery details not found');
        return;
      }

      setSelectedDeliveryOrder(order);
      setDeliveryContextRows(response.data);
      setSelectedDeliveryDetail(targetDelivery);
      setDeliveryDetailsOpen(true);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load delivery details'));
    } finally {
      setDeliveryDetailsLoading(false);
    }
  };

  const canPrintPaymentRequest = (order: Pick<PurchaseOrder, 'status' | 'ahlOrderNo' | 'paymentMethod'>) =>
    order.status !== 'DRAFT' && Boolean(order.ahlOrderNo) && Boolean(order.paymentMethod);

  const canRequestOrderCancellation = (order: PurchaseOrder) =>
    purchasingEnabledForShop &&
    (order.status === 'SUBMITTED' || order.status === 'ORDERED') &&
    Number(order.receivedQty ?? 0) <= 0 &&
    Number(order.deliveryCount ?? order.deliveries.length ?? 0) <= 0 &&
    order.cancellationStatus !== 'REQUESTED';

  const canRequestSupplierReturn = (order: PurchaseOrder) =>
    purchasingEnabledForShop &&
    (order.status === 'SUBMITTED' ||
      order.status === 'ORDERED' ||
      order.status === 'PARTIALLY_RECEIVED' ||
      order.status === 'RECEIVED') &&
    order.cancellationStatus !== 'REQUESTED' &&
    Number(order.returnableQty ?? 0) > 0 &&
    order.returnStatus !== 'REQUESTED';

  const renderCancellationTag = (order: PurchaseOrder) => {
    if (order.status === 'CANCELLED' || order.cancellationStatus === 'APPROVED') {
      return <Tag color="red">Cancelled</Tag>;
    }
    if (order.cancellationStatus === 'REQUESTED') {
      return <Tag color="orange">Cancel Pending</Tag>;
    }
    if (order.cancellationStatus === 'REJECTED') {
      return <Tag>Cancel Rejected</Tag>;
    }
    return <Typography.Text type="secondary">-</Typography.Text>;
  };

  const renderReturnTag = (order: PurchaseOrder) => {
    if (order.returnStatus === 'REQUESTED') {
      return <Tag color="orange">Return Pending</Tag>;
    }
    if (Number(order.returnedAmount ?? 0) > 0) {
      return <Tag color="blue">Returned</Tag>;
    }
    if (order.returnStatus === 'REJECTED') {
      return <Tag>Return Rejected</Tag>;
    }
    return <Typography.Text type="secondary">-</Typography.Text>;
  };

  const buildOrderPrintMenuItems = (order: PurchaseOrder): MenuProps['items'] => {
    const items: NonNullable<MenuProps['items']> = [
      {
        key: 'order',
        label: 'Print Order'
      }
    ];

    if (canPrintPaymentRequest(order)) {
      items.push({
        key: 'payment-request',
        label: 'Print Payment Request'
      });
    }

    if (order.deliveries.length > 0) {
      items.push({
        key: 'deliveries',
        label: 'Print DO',
        children: order.deliveries.map((delivery) => ({
          key: `delivery:${delivery.id}`,
          label: `Print DO ${delivery.doNo}`
        }))
      });
    }

    return items;
  };

  const selectedDeliveryTotalAmount = useMemo(
    () =>
      selectedDeliveryDetail?.items.reduce(
        (sum, item) => sum + Number(item.purchaseOrderItem.unitCost) * Number(item.receivedQty),
        0
      ) ?? 0,
    [selectedDeliveryDetail]
  );

  const selectedDeliveryPendingAfterTotal = useMemo(
    () =>
      selectedDeliveryDetail?.items.reduce(
        (sum, item) => sum + getPendingAfterDelivery(deliveryContextRows, selectedDeliveryDetail.id, item),
        0
      ) ?? 0,
    [deliveryContextRows, selectedDeliveryDetail]
  );
  const selectedPurchaseDetailFinanceRow = useMemo(
    () => (selectedPurchaseDetail ? buildRegisterRowFromOrder(selectedPurchaseDetail) : null),
    [selectedPurchaseDetail]
  );

  const renderOrderExpandedRow = useCallback(
    (order: PurchaseOrder) => {
      const financeRow = buildRegisterRowFromOrder(order);

      return (
      <Row gutter={12}>
        <Col span={24}>
          <Card size="small" className="purchases-subsection-card" title="Order Tracking">
            <Row gutter={12}>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Order No</Typography.Text>
                <div style={{ fontWeight: 600 }}>{order.orderNo}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">AHL Order No</Typography.Text>
                <div style={{ fontWeight: 700 }}>{formatAhlOrderNo(order.ahlOrderNo)}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Payment Method</Typography.Text>
                <div style={{ fontWeight: 600 }}>{order.paymentMethod ?? '-'}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Status</Typography.Text>
                <div>
                  <Tag color={statusColor(order.status)}>{order.status}</Tag>
                </div>
              </Col>
            </Row>
            <Row gutter={12} style={{ marginTop: 12 }}>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Paid So Far</Typography.Text>
                <div style={{ fontWeight: 700 }}>{Number(financeRow.prepayment).toFixed(2)}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Outstanding Payable</Typography.Text>
                <div style={{ fontWeight: 700 }}>{Number(financeRow.netAmount - financeRow.prepayment).toFixed(2)}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Parts Receivable</Typography.Text>
                <div style={{ fontWeight: 700 }}>{Number(order.pendingQty ?? 0).toFixed(0)}</div>
              </Col>
              <Col xs={12} md={6}>
                <Typography.Text type="secondary">Supplier Credit</Typography.Text>
                <div style={{ fontWeight: 700 }}>{Number(financeRow.supplierCreditAmount).toFixed(2)}</div>
              </Col>
            </Row>
            {order.cancellationStatus ? (
              <Alert
                style={{ marginTop: 12 }}
                type={order.cancellationStatus === 'REJECTED' ? 'warning' : order.cancellationStatus === 'REQUESTED' ? 'info' : 'error'}
                showIcon
                message={
                  order.cancellationStatus === 'REQUESTED'
                    ? `Cancellation approval is pending for ${order.orderNo}.`
                    : order.cancellationStatus === 'REJECTED'
                      ? `Cancellation request was rejected for ${order.orderNo}.`
                      : `${order.orderNo} was cancelled through admin approval.`
                }
                description={[
                  order.cancellationReason ? `Reason: ${order.cancellationReason}` : null,
                  order.cancellationReviewNotes ? `Review: ${order.cancellationReviewNotes}` : null
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ) : null}
            {order.returnStatus ? (
              <Alert
                style={{ marginTop: 12 }}
                type={order.returnStatus === 'REJECTED' ? 'warning' : order.returnStatus === 'REQUESTED' ? 'info' : 'success'}
                showIcon
                message={
                  order.returnStatus === 'REQUESTED'
                    ? `Supplier return approval is pending for ${order.orderNo}.`
                    : order.returnStatus === 'REJECTED'
                      ? `Supplier return request was rejected for ${order.orderNo}.`
                      : `Latest supplier return was approved for ${order.orderNo}.`
                }
                description={[
                  order.latestReturnAmount ? `Amount: ${Number(order.latestReturnAmount).toFixed(2)}` : null,
                  order.returnReason ? `Reason: ${order.returnReason}` : null,
                  order.returnReviewNotes ? `Review: ${order.returnReviewNotes}` : null
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ) : null}
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="Order Lines">
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={order.items}
              columns={[
                { title: 'Part', render: (_, item: PurchaseOrderItem) => `${item.part.code} - ${item.part.name}` },
                { title: 'Qty', dataIndex: 'quantity' },
                { title: 'Unit Cost', render: (_, item: PurchaseOrderItem) => Number(item.unitCost).toFixed(2) },
                { title: 'Ordered', dataIndex: 'quantity' },
                { title: 'Received', dataIndex: 'receivedQty' },
                { title: 'Returned', dataIndex: 'returnedQty' },
                {
                  title: 'Returnable',
                  render: (_, item: PurchaseOrderItem) => Math.max(item.receivedQty - item.returnedQty, 0)
                },
                {
                  title: 'Pending',
                  render: (_, item: PurchaseOrderItem) => Math.max(item.quantity - item.receivedQty, 0)
                }
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card size="small" title="Recent DO History">
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={order.deliveries}
              locale={{ emptyText: 'No DO receive history yet' }}
              columns={[
                { title: 'DO', dataIndex: 'doNo' },
                {
                  title: 'Received Qty',
                  dataIndex: 'totalReceivedQty'
                },
                {
                  title: 'Operator',
                  render: (_, delivery: PurchaseDelivery) => delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-'
                },
                {
                  title: 'Time',
                  render: (_, delivery: PurchaseDelivery) => dayjs(delivery.receivedAt).format('YYYY-MM-DD HH:mm')
                },
                {
                  title: 'Action',
                  render: (_, delivery: PurchaseDelivery) => (
                    <Button
                      size="small"
                      onClick={() => void openDeliveryDetails(order, delivery.id)}
                      loading={
                        deliveryDetailsLoading &&
                        selectedDeliveryOrder?.id === order.id &&
                        selectedDeliveryDetail?.id === delivery.id
                      }
                    >
                      Details
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Col>
      </Row>
    );
    },
    [deliveryDetailsLoading, openDeliveryDetails, selectedDeliveryDetail?.id, selectedDeliveryOrder?.id]
  );

  const handleOrderPrintMenuClick = (order: PurchaseOrder, key: string) => {
    if (key === 'order') {
      void printPurchaseOrder(order.id);
      return;
    }

    if (key === 'payment-request') {
      void printPurchasePaymentRequest(order.id);
      return;
    }

    if (key.startsWith('delivery:')) {
      const deliveryId = key.slice('delivery:'.length);
      if (deliveryId) {
        void printPurchaseDelivery(order.id, deliveryId);
      }
    }
  };

  const printCurrentReceiveSheet = () => {
    if (!selectedReceiveOrder) {
      return;
    }

    const printableLines = receiveLines.filter((line) => Number(line.receiveNowQty) > 0);
    if (printableLines.length === 0) {
      message.error('Enter at least one receive quantity before printing current receiving');
      return;
    }

    const doNo = String(receiveForm.getFieldValue('doNo') ?? '').trim() || 'DRAFT-DO';
    const notes = String(receiveForm.getFieldValue('notes') ?? '').trim() || '-';
    const currentReceiveTotal = printableLines.reduce(
      (sum, line) => sum + Number(line.unitCost) * Number(line.receiveNowQty),
      0
    );
    const bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
        <div>
          <h1 style="margin:0;font-size:20px;">Current Purchase Receiving ${doNo}</h1>
          <div style="color:#666;font-size:12px;">${selectedShop?.code ?? ''} - ${selectedShop?.name ?? ''}</div>
        </div>
        <div style="color:#666;font-size:12px;">Printed ${dayjs().format('YYYY-MM-DD HH:mm')}</div>
      </div>
      <table class="print-meta">
        <tr><th>Order No</th><td>${selectedReceiveOrder.orderNo}</td><th>Status</th><td>${selectedReceiveOrder.status}</td></tr>
        <tr><th>Supplier</th><td>${selectedReceiveOrder.supplier.code} - ${selectedReceiveOrder.supplier.name}</td><th>DO Number</th><td>${doNo}</td></tr>
        <tr><th>Notes</th><td colspan="3">${notes}</td></tr>
      </table>
      <table>
        <thead>
          <tr>
            <th>Part</th>
            <th>Ordered</th>
            <th>Already Received</th>
            <th>Pending</th>
            <th>Unit Cost</th>
            <th>Receive Now</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          ${printableLines
            .map(
              (line) => `
                <tr>
                  <td>${line.partLabel}</td>
                  <td>${Number(line.orderedQty).toFixed(2)}</td>
                  <td>${Number(line.receivedQty).toFixed(2)}</td>
                  <td>${Number(line.pendingQty).toFixed(2)}</td>
                  <td>${Number(line.unitCost).toFixed(2)}</td>
                  <td>${Number(line.receiveNowQty).toFixed(2)}</td>
                  <td>${(Number(line.unitCost) * Number(line.receiveNowQty)).toFixed(2)}</td>
                </tr>
              `
            )
            .join('')}
        </tbody>
        <tfoot>
          <tr>
            <td colspan="6" style="text-align:right;font-weight:700;">Current Receive Total</td>
            <td style="font-weight:700;">${currentReceiveTotal.toFixed(2)}</td>
          </tr>
        </tfoot>
      </table>
    `;

    openPrintHtmlDocument({
      title: `Current Purchase Receiving ${doNo}`,
      bodyHtml,
      extraStyles: `
        .print-meta { width: 100%; border-collapse: collapse; margin-top: 10px; }
        .print-meta th, .print-meta td { border: 1px solid #d9d9d9; padding: 6px 8px; font-size: 12px; }
        .print-meta th { background: #f5f5f5; text-align: left; width: 20%; }
      `
    });
  };

  const draftLineColumns: ColumnsType<DraftLine> = [
    {
      title: 'Product',
      render: (_, row) => {
        const part = parts.find((item) => item.id === row.partId);
        return part ? `${part.code} - ${part.name}` : row.partId;
      }
    },
    { title: 'Qty', dataIndex: 'quantity' },
    { title: 'Unit Cost', render: (_, row) => row.unitCost.toFixed(2) },
    { title: 'Line Total', render: (_, row) => (row.quantity * row.unitCost).toFixed(2) },
    {
      title: 'Action',
      render: (_, __, index) => (
        <Button danger size="small" onClick={() => setDraftLines((prev) => prev.filter((_, rowIndex) => rowIndex !== index))}>
          Remove
        </Button>
      )
    }
  ];

  return (
    <div className="purchases-page">
      <Typography.Title level={3}>Purchase Module</Typography.Title>
      <Typography.Text type="secondary" className="purchases-page__subtitle">
        Workflow: Draft Order, submit purchase, post supplier payment from Finance, then receive delivery and track DO history.
      </Typography.Text>
      {pageFeedback ? (
        <Alert
          className="purchases-page__alert"
          type={pageFeedback.type}
          showIcon
          message={pageFeedback.message}
          style={{ marginTop: 12, marginBottom: 4 }}
        />
      ) : null}
      {!purchasingEnabledForShop ? (
        <Alert
          className="purchases-page__alert"
          type="warning"
          showIcon
          message="Purchasing is restricted to Main Store"
          description="Switch to MAIN - Main Store to create/submit orders and receive deliveries."
          style={{ marginTop: 12, marginBottom: 4 }}
        />
      ) : null}
      <Modal
        open={supplierSetupOpen}
        title="Create Supplier"
        footer={null}
        onCancel={() => setSupplierSetupOpen(false)}
        width={920}
        className="purchases-supplier-modal"
      >
        {isSystemAdmin ? (
          <Form
            form={supplierForm}
            layout="vertical"
            className="purchases-supplier-form"
            onFinish={async (values) => {
              if (!purchasingEnabledForShop) {
                message.error('Supplier master can be created only in MAIN - Main Store');
                return;
              }
              setSupplierFeedback(null);
              try {
                const response = await api.post<Supplier>('/suppliers', {
                  ...values,
                  shopId: selectedShopId
                });
                if (selectedShopId) {
                  const nextSuppliers = [
                    response.data,
                    ...suppliers.filter((supplier) => supplier.id !== response.data.id)
                  ];
                  purchaseMasterCacheRef.current.set(selectedShopId, {
                    suppliers: nextSuppliers,
                    parts,
                    loadedAt: Date.now()
                  });
                  setSuppliers(nextSuppliers);
                }
                message.success('Supplier created');
                supplierForm.resetFields();
                setSupplierFeedback({ type: 'success', message: 'Supplier created successfully.' });
                setSupplierSetupOpen(false);
                await load(purchaseSearch);
              } catch (error) {
                const detail = getApiErrorMessage(error, 'Failed to create supplier');
                setSupplierFeedback({ type: 'error', message: detail });
                message.error(detail);
              }
            }}
          >
            {supplierFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={supplierFeedback.type} showIcon message={supplierFeedback.message} />
            ) : null}
            <div className="purchases-supplier-layout">
              <Card size="small" title="Supplier Identity" className="purchases-supplier-panel">
                <Form.Item label="Code" name="code" rules={[{ required: true }]}>
                  <Input onChange={(event) => supplierForm.setFieldsValue({ code: toUppercaseValue(event.target.value) })} />
                </Form.Item>
                <Form.Item label="Supplier Name" name="name" rules={[{ required: true }]}>
                  <Input onChange={(event) => supplierForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Card>
              <Card size="small" title="Contact Details" className="purchases-supplier-panel">
                <Form.Item label="Phone" name="phone">
                  <Input />
                </Form.Item>
                <Form.Item label="Email" name="email" style={{ marginBottom: 0 }}>
                  <Input />
                </Form.Item>
              </Card>
            </div>
            <div className="purchases-supplier-submit">
              <Button htmlType="submit" type="primary" disabled={!purchasingEnabledForShop}>
                Save Supplier
              </Button>
            </div>
          </Form>
        ) : (
          <Alert
            type="warning"
            showIcon
            message="System Admin approval required"
            description="Ask System Admin to approve and record new suppliers."
          />
        )}
      </Modal>

      <Row gutter={16} style={{ marginTop: 12 }}>
        {isSystemAdmin ? (
          <Col xs={24} lg={8}>
            <Card title="Supplier Setup" className="purchases-panel-card">
              <Typography.Text type="secondary">
                Keep supplier creation out of the working queue. Open setup only when you need to add or adjust supplier master data.
              </Typography.Text>
              <Button type="primary" block style={{ marginTop: 16 }} onClick={() => setSupplierSetupOpen(true)}>
                Open Supplier Setup
              </Button>
            </Card>
          </Col>
        ) : null}

        <Col xs={24} lg={isSystemAdmin ? 16 : 24}>
          <Card title="Create Draft Order" className="purchases-panel-card purchases-panel-card--accent">
            {draftFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={draftFeedback.type} showIcon message={draftFeedback.message} />
            ) : null}
            <Form form={draftHeaderForm} layout="vertical">
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="supplierId" label="Supplier" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      options={supplierSelectOptions}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="notes" label="Notes">
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
            </Form>

            <Card size="small" title="Product Lines (Enter on Qty/Cost adds new line)" className="purchases-subsection-card">
              <Form form={draftLineForm} layout="vertical">
                <Row gutter={8}>
                  <Col xs={24} md={12}>
                    <Form.Item name="partId" label="Product" rules={[{ required: true }]}>
                      <Select
                        ref={partSelectRef}
                        showSearch
                        filterOption={(input, option) => {
                          const text =
                            (option as { searchText?: string; data?: { searchText?: string } })?.searchText ??
                            (option as { data?: { searchText?: string } })?.data?.searchText ??
                            String(option?.label ?? '');
                          return text.toLowerCase().includes(input.toLowerCase());
                        }}
                        options={partSelectOptions}
                        optionRender={renderPurchasePartOption}
                        popupClassName="purchases-part-select-dropdown"
                        popupMatchSelectWidth={700}
                        onChange={(partId) => {
                          const selectedPart = parts.find((part) => part.id === partId);
                          draftLineForm.setFieldsValue({
                            unitCost: Number(selectedPart?.purchasePrice ?? 0)
                          });
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={5}>
                    <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                      <InputNumber
                        min={1}
                        style={{ width: '100%' }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void addDraftLine();
                          }
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={5}>
                    <Form.Item name="unitCost" label="Unit Cost" rules={[{ required: true }]}>
                      <InputNumber
                        min={0}
                        style={{ width: '100%' }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void addDraftLine();
                          }
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={2} style={{ display: 'flex', alignItems: 'end' }}>
                    <Button block onClick={() => void addDraftLine()}>
                      Add
                    </Button>
                  </Col>
                </Row>
              </Form>
            </Card>

            <Table
              loading={loading}
              style={{ marginTop: 12 }}
              rowKey={(row) => row.partId}
              dataSource={draftLines}
              pagination={false}
              columns={draftLineColumns}
            />

            <Row style={{ marginTop: 12 }} justify="space-between" align="middle">
              <Typography.Text strong>Draft Total: {draftTotal.toFixed(2)}</Typography.Text>
              <Button type="primary" onClick={() => void submitDraftOrder()} loading={submittingDraft}>
                Save Draft Order
              </Button>
            </Row>
          </Card>
        </Col>
      </Row>

      <Card
        title="Purchase Register"
        className="purchases-panel-card"
        style={{ marginTop: 16 }}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="Search order, supplier, AHL, part, DO..."
              value={purchaseSearch}
              onChange={(event) => setPurchaseSearch(event.target.value)}
              style={{ width: 320 }}
            />
            <Button onClick={() => void load(purchaseSearch)}>Refresh</Button>
            <Button onClick={downloadRegisterCsv}>Export CSV</Button>
            <Button type="primary" onClick={() => void printRegister()}>
              Print Register
            </Button>
          </Space>
        }
      >
        <Row gutter={8} style={{ marginBottom: 10 }}>
          <Col xs={24} md={8}>
            <Input
              type="date"
              value={registerFromDate}
              max={dayjs().format('YYYY-MM-DD')}
              onChange={(event) => setRegisterFromDate(event.target.value)}
              placeholder="From date"
            />
          </Col>
          <Col xs={24} md={8}>
            <Input
              type="date"
              value={registerToDate}
              max={dayjs().format('YYYY-MM-DD')}
              onChange={(event) => setRegisterToDate(event.target.value)}
              placeholder="To date"
            />
          </Col>
          <Col xs={24} md={8}>
            <Button block type="default" onClick={() => void load(purchaseSearch)}>
              Apply Date Filter
            </Button>
          </Col>
        </Row>

        <Row gutter={12} style={{ marginBottom: 10 }}>
          <Col xs={24} md={6}>
            <Card size="small" className="purchases-metric-card">
              <Typography.Text type="secondary">Register Amount</Typography.Text>
              <Typography.Title level={5} style={{ marginBottom: 0 }}>
                {registerTotals.amount.toFixed(2)}
              </Typography.Title>
            </Card>
          </Col>
          <Col xs={24} md={6}>
            <Card size="small" className="purchases-metric-card">
              <Typography.Text type="secondary">Ordered Qty</Typography.Text>
              <Typography.Title level={5} style={{ marginBottom: 0 }}>
                {registerTotals.orderedQty}
              </Typography.Title>
            </Card>
          </Col>
          <Col xs={24} md={6}>
            <Card size="small" className="purchases-metric-card">
              <Typography.Text type="secondary">Received Qty</Typography.Text>
              <Typography.Title level={5} style={{ marginBottom: 0 }}>
                {registerTotals.receivedQty}
              </Typography.Title>
            </Card>
          </Col>
          <Col xs={24} md={6}>
            <Card size="small" className="purchases-metric-card">
              <Typography.Text type="secondary">Parts Receivable</Typography.Text>
              <Typography.Title level={5} style={{ marginBottom: 0 }}>
                {registerTotals.pendingQty}
              </Typography.Title>
            </Card>
          </Col>
        </Row>

        <Card
          size="small"
          className="purchases-panel-card"
          title="AHL Position"
          extra={
            <Typography.Text type="secondary">
              Current shop/date filter snapshot for Atlas Honda orders
            </Typography.Text>
          }
          style={{ marginBottom: 16 }}
        >
          <Row gutter={[12, 12]}>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">AHL Orders</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.orderCount}
                </Typography.Title>
              </Card>
            </Col>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">Net Purchase</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.purchaseValue.toFixed(2)}
                </Typography.Title>
              </Card>
            </Col>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">Paid to AHL</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.paidAmount.toFixed(2)}
                </Typography.Title>
              </Card>
            </Col>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">Payable to AHL</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.payableAmount.toFixed(2)}
                </Typography.Title>
              </Card>
            </Col>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">AHL Credit / Receivable</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.supplierCredit.toFixed(2)}
                </Typography.Title>
              </Card>
            </Col>
            <Col xs={24} sm={12} md={8} lg={4}>
              <Card size="small" className="purchases-metric-card">
                <Typography.Text type="secondary">Parts Receivable</Typography.Text>
                <Typography.Title level={5} style={{ marginBottom: 0 }}>
                  {ahlPositionSummary.partsReceivableQty.toFixed(0)}
                </Typography.Title>
              </Card>
            </Col>
          </Row>
        </Card>

        <Table
          rowKey="id"
          loading={loading}
          dataSource={registerRows}
          virtual
          scroll={{ x: 'max-content', y: 420 }}
          pagination={{ pageSize: 8 }}
          rowClassName={(row) => (row.id === highlightedPurchaseId ? 'search-highlight-row' : '')}
          columns={[
            { title: 'Invoice', dataIndex: 'invoice' },
            { title: 'Date', dataIndex: 'date' },
            { title: 'Status', render: (_, row: RegisterRow) => <Tag color={statusColor(row.status)}>{row.status}</Tag> },
            { title: 'AHL', dataIndex: 'ahlOrderNo' },
            { title: 'Amount', render: (_, row: RegisterRow) => Number(row.amount).toFixed(2) },
            { title: 'Returned Amount', render: (_, row: RegisterRow) => Number(row.returnedAmount).toFixed(2) },
            { title: 'Net Purchase', render: (_, row: RegisterRow) => Number(row.netAmount).toFixed(2) },
            { title: 'Paid So Far', render: (_, row: RegisterRow) => Number(row.prepayment).toFixed(2) },
            { title: 'Supplier Credit', render: (_, row: RegisterRow) => Number(row.supplierCreditAmount).toFixed(2) },
            { title: 'Payment Status', dataIndex: 'paymentStatus' },
            { title: 'Ordered Qty', dataIndex: 'orderedQty' },
            { title: 'Received Qty', dataIndex: 'receivedQty' },
            { title: 'Returned Qty', dataIndex: 'returnedQty' },
            { title: 'Returnable Qty', dataIndex: 'returnableQty' },
            { title: 'Parts Receivable', dataIndex: 'pendingQty' },
            { title: 'Deliveries', dataIndex: 'deliveries' },
            { title: 'Last DO', render: (_, row: RegisterRow) => row.lastDoNo ?? '-' },
            { title: 'Supplier', dataIndex: 'supplier' },
            {
              title: 'Actions',
              render: (_, row: RegisterRow) => {
                const order = purchaseOrderLookup.get(row.id);
                return order ? (
                  <Button size="small" onClick={() => openPurchaseDetail(order)}>
                    View
                  </Button>
                ) : (
                  <Typography.Text type="secondary">-</Typography.Text>
                );
              }
            }
          ]}
        />
      </Card>

      <Card
        title="Order Processing Queue"
        className="purchases-panel-card"
        style={{ marginTop: 16 }}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="Search order, AHL, supplier, part, DO..."
              value={processingQueueSearch}
              onChange={(event) => setProcessingQueueSearch(event.target.value)}
              style={{ width: 320 }}
            />
            <Typography.Text type="secondary">Queue-only search</Typography.Text>
          </Space>
        }
      >
        <Table
          rowKey="id"
          loading={loading}
          dataSource={processingOrders}
          pagination={{ pageSize: 8 }}
          rowClassName={(row) => (row.id === highlightedPurchaseId ? 'search-highlight-row' : '')}
          columns={[
            { title: 'Order', dataIndex: 'orderNo' },
            {
              title: 'Created Date',
              render: (_, row: PurchaseOrder) => formatPurchaseCreatedAt(row.createdAt, row.orderDate)
            },
            { title: 'AHL Order No', render: (_, row: PurchaseOrder) => formatAhlOrderNo(row.ahlOrderNo) },
            { title: 'Supplier', render: (_, row: PurchaseOrder) => `${row.supplier.code} - ${row.supplier.name}` },
            { title: 'Status', render: (_, row: PurchaseOrder) => <Tag color={statusColor(row.status)}>{row.status}</Tag> },
            { title: 'Cancel', render: (_, row: PurchaseOrder) => renderCancellationTag(row) },
            { title: 'Return', render: (_, row: PurchaseOrder) => renderReturnTag(row) },
            { title: 'Total', render: (_, row: PurchaseOrder) => Number(row.totalAmount).toFixed(2) },
            { title: 'Parts Receivable', dataIndex: 'pendingQty' },
            {
              title: 'Actions',
              render: (_, row: PurchaseOrder) => (
                <Space wrap>
                  <Button size="small" onClick={() => openPurchaseDetail(row)}>
                    View
                  </Button>
                  <Dropdown
                    menu={{
                      items: buildOrderPrintMenuItems(row),
                      onClick: ({ key }) => handleOrderPrintMenuClick(row, String(key))
                    }}
                    trigger={['click']}
                  >
                    <Button size="small">Print</Button>
                  </Dropdown>
                  {row.status === 'DRAFT' ? (
                    <Button
                      size="small"
                      disabled={!purchasingEnabledForShop}
                      onClick={() => openDraftEditor(row)}
                    >
                      Edit Draft
                    </Button>
                  ) : null}
                  {row.status === 'DRAFT' ? (
                    <Button
                      size="small"
                      type="primary"
                      disabled={!purchasingEnabledForShop}
                      onClick={() => openSubmitOrderModal(row)}
                    >
                      Submit Order
                    </Button>
                  ) : null}
                  {(row.status === 'SUBMITTED' || row.status === 'ORDERED' || row.status === 'PARTIALLY_RECEIVED') &&
                  row.pendingQty > 0 ? (
                    <Button
                      size="small"
                      disabled={
                        !purchasingEnabledForShop ||
                        row.cancellationStatus === 'REQUESTED' ||
                        row.returnStatus === 'REQUESTED'
                      }
                      onClick={() => openReceiveModal(row)}
                    >
                      Receive Delivery
                    </Button>
                  ) : null}
                  {canRequestOrderCancellation(row) ? (
                    <Button size="small" danger onClick={() => openCancelRequestModal(row)}>
                      {row.cancellationStatus === 'REJECTED' ? 'Request Cancel Again' : 'Request Cancel'}
                    </Button>
                  ) : row.cancellationStatus === 'REQUESTED' ? (
                    <Button size="small" danger disabled>
                      Cancel Pending
                    </Button>
                  ) : null}
                  {canRequestSupplierReturn(row) ? (
                    <Button size="small" onClick={() => openReturnRequestModal(row)}>
                      {row.returnStatus === 'REJECTED' ? 'Request Return Again' : 'Request Return'}
                    </Button>
                  ) : row.returnStatus === 'REQUESTED' ? (
                    <Button size="small" disabled>
                      Return Pending
                    </Button>
                  ) : null}
                </Space>
              )
            }
          ]}
          expandable={{
            expandedRowRender: renderOrderExpandedRow,
            expandedRowKeys: expandedPurchaseRowKeys,
            onExpandedRowsChange: (keys) => setExpandedPurchaseRowKeys(keys.map((key) => String(key)))
          }}
        />
      </Card>

      <Card
        title="Order Completed"
        className="purchases-panel-card"
        style={{ marginTop: 16 }}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="Search completed order, AHL, supplier, part, DO..."
              value={completedQueueSearch}
              onChange={(event) => setCompletedQueueSearch(event.target.value)}
              style={{ width: 320 }}
            />
            <Typography.Text type="secondary">Received and cancelled purchase orders</Typography.Text>
          </Space>
        }
      >
        <Table
          rowKey="id"
          loading={loading}
          dataSource={completedOrders}
          pagination={{ pageSize: 8 }}
          locale={{ emptyText: 'No received or cancelled purchase orders yet' }}
          rowClassName={(row) => (row.id === highlightedPurchaseId ? 'search-highlight-row' : '')}
          columns={[
            { title: 'Order', dataIndex: 'orderNo' },
            {
              title: 'Created Date',
              render: (_, row: PurchaseOrder) => formatPurchaseCreatedAt(row.createdAt, row.orderDate)
            },
            { title: 'AHL Order No', render: (_, row: PurchaseOrder) => formatAhlOrderNo(row.ahlOrderNo) },
            { title: 'Supplier', render: (_, row: PurchaseOrder) => `${row.supplier.code} - ${row.supplier.name}` },
            { title: 'Status', render: (_, row: PurchaseOrder) => <Tag color={statusColor(row.status)}>{row.status}</Tag> },
            { title: 'Cancel', render: (_, row: PurchaseOrder) => renderCancellationTag(row) },
            { title: 'Return', render: (_, row: PurchaseOrder) => renderReturnTag(row) },
            { title: 'Total', render: (_, row: PurchaseOrder) => Number(row.totalAmount).toFixed(2) },
            { title: 'Received Qty', dataIndex: 'receivedQty' },
            {
              title: 'Last DO',
              render: (_, row: PurchaseOrder) => row.deliveries[row.deliveries.length - 1]?.doNo ?? '-'
            },
            {
              title: 'Actions',
              render: (_, row: PurchaseOrder) => (
                <Space wrap>
                  <Button size="small" onClick={() => openPurchaseDetail(row)}>
                    View
                  </Button>
                  <Dropdown
                    menu={{
                      items: buildOrderPrintMenuItems(row),
                      onClick: ({ key }) => handleOrderPrintMenuClick(row, String(key))
                    }}
                    trigger={['click']}
                  >
                    <Button size="small">Print</Button>
                  </Dropdown>
                  {canRequestSupplierReturn(row) ? (
                    <Button size="small" onClick={() => openReturnRequestModal(row)}>
                      {row.returnStatus === 'REJECTED' ? 'Request Return Again' : 'Request Return'}
                    </Button>
                  ) : row.returnStatus === 'REQUESTED' ? (
                    <Button size="small" disabled>
                      Return Pending
                    </Button>
                  ) : null}
                </Space>
              )
            }
          ]}
          expandable={{
            expandedRowRender: renderOrderExpandedRow,
            expandedRowKeys: expandedPurchaseRowKeys,
            onExpandedRowsChange: (keys) => setExpandedPurchaseRowKeys(keys.map((key) => String(key)))
          }}
        />
      </Card>

      <Card
        title="Control Suite: Supplier Payment Voucher Postings"
        className="purchases-panel-card"
        style={{ marginTop: 16 }}
        extra={<Typography.Text type="secondary">Filtered by the same purchase search.</Typography.Text>}
      >
        <Table
          rowKey="id"
          loading={loading}
          dataSource={voucherRows}
          virtual
          scroll={{ x: 'max-content', y: 360 }}
          columns={[
            { title: 'Voucher No', dataIndex: 'transactionNo' },
            {
              title: 'Date',
              render: (_, row: VoucherRow) => dayjs(row.transactionDate).format('YYYY-MM-DD HH:mm')
            },
            {
              title: 'Purchase Order',
              render: (_, row: VoucherRow) => row.purchaseOrder?.orderNo ?? '-'
            },
            {
              title: 'AHL',
              render: (_, row: VoucherRow) => row.purchaseOrder?.ahlOrderNo ?? '-'
            },
            {
              title: 'Supplier',
              render: (_, row: VoucherRow) =>
                row.purchaseOrder?.supplier ? `${row.purchaseOrder.supplier.code} - ${row.purchaseOrder.supplier.name}` : '-'
            },
            { title: 'Amount', render: (_, row: VoucherRow) => Number(row.amount).toFixed(2) },
            { title: 'Description', dataIndex: 'description' },
            {
              title: 'Print',
              render: (_, row: VoucherRow) => (
                <Button size="small" onClick={() => void printPurchaseVoucher(row.id)}>
                  Print Voucher
                </Button>
              )
            }
          ]}
        />
      </Card>

      <Modal
        open={Boolean(selectedPurchaseDetail)}
        width={1180}
        title={selectedPurchaseDetail ? `Purchase Detail - ${selectedPurchaseDetail.orderNo}` : 'Purchase Detail'}
        onCancel={() => setSelectedPurchaseDetail(null)}
        footer={[
          selectedPurchaseDetail ? (
            <Button key="print-order" onClick={() => void printPurchaseOrder(selectedPurchaseDetail.id)}>
              Print Order
            </Button>
          ) : null,
          selectedPurchaseDetail && canPrintPaymentRequest(selectedPurchaseDetail) ? (
            <Button key="print-payment-request" onClick={() => void printPurchasePaymentRequest(selectedPurchaseDetail.id)}>
              Print Payment Request
            </Button>
          ) : null,
          <Button key="close" onClick={() => setSelectedPurchaseDetail(null)}>
            Close
          </Button>
        ]}
      >
        {selectedPurchaseDetail && selectedPurchaseDetailFinanceRow ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Space wrap>
              {selectedPurchaseDetail.status === 'DRAFT' ? (
                <Button
                  onClick={() => {
                    const order = selectedPurchaseDetail;
                    setSelectedPurchaseDetail(null);
                    openDraftEditor(order);
                  }}
                >
                  Edit Draft
                </Button>
              ) : null}
              {selectedPurchaseDetail.status === 'DRAFT' ? (
                <Button
                  type="primary"
                  disabled={!purchasingEnabledForShop}
                  onClick={() => {
                    const order = selectedPurchaseDetail;
                    setSelectedPurchaseDetail(null);
                    openSubmitOrderModal(order);
                  }}
                >
                  Submit Order
                </Button>
              ) : null}
              {(selectedPurchaseDetail.status === 'SUBMITTED' ||
                selectedPurchaseDetail.status === 'ORDERED' ||
                selectedPurchaseDetail.status === 'PARTIALLY_RECEIVED') &&
              selectedPurchaseDetail.pendingQty > 0 ? (
                <Button
                  disabled={
                    !purchasingEnabledForShop ||
                    selectedPurchaseDetail.cancellationStatus === 'REQUESTED' ||
                    selectedPurchaseDetail.returnStatus === 'REQUESTED'
                  }
                  onClick={() => {
                    const order = selectedPurchaseDetail;
                    setSelectedPurchaseDetail(null);
                    openReceiveModal(order);
                  }}
                >
                  Receive Delivery
                </Button>
              ) : null}
              {canRequestOrderCancellation(selectedPurchaseDetail) ? (
                <Button
                  danger
                  onClick={() => {
                    const order = selectedPurchaseDetail;
                    setSelectedPurchaseDetail(null);
                    openCancelRequestModal(order);
                  }}
                >
                  {selectedPurchaseDetail.cancellationStatus === 'REJECTED' ? 'Request Cancel Again' : 'Request Cancel'}
                </Button>
              ) : null}
              {canRequestSupplierReturn(selectedPurchaseDetail) ? (
                <Button
                  onClick={() => {
                    const order = selectedPurchaseDetail;
                    setSelectedPurchaseDetail(null);
                    openReturnRequestModal(order);
                  }}
                >
                  {selectedPurchaseDetail.returnStatus === 'REJECTED' ? 'Request Return Again' : 'Request Return'}
                </Button>
              ) : null}
            </Space>

            <Row gutter={[12, 12]}>
              <Col xs={24} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Order Total</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {Number(selectedPurchaseDetail.totalAmount ?? 0).toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Paid So Far</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {Number(selectedPurchaseDetailFinanceRow.prepayment ?? 0).toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Outstanding Payable</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {Math.max(
                      Number(selectedPurchaseDetailFinanceRow.netAmount ?? 0) -
                        Number(selectedPurchaseDetailFinanceRow.prepayment ?? 0),
                      0
                    ).toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Parts Receivable</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {Number(selectedPurchaseDetail.pendingQty ?? 0).toFixed(0)}
                  </Typography.Title>
                </Card>
              </Col>
            </Row>

            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Order No">{selectedPurchaseDetail.orderNo}</Descriptions.Item>
              <Descriptions.Item label="Created Date">
                {formatPurchaseCreatedAt(selectedPurchaseDetail.createdAt, selectedPurchaseDetail.orderDate)}
              </Descriptions.Item>
              <Descriptions.Item label="AHL Order No">
                {formatAhlOrderNo(selectedPurchaseDetail.ahlOrderNo)}
              </Descriptions.Item>
              <Descriptions.Item label="Status">
                <Tag color={statusColor(selectedPurchaseDetail.status)}>{selectedPurchaseDetail.status}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Supplier">
                {selectedPurchaseDetail.supplier.code} - {selectedPurchaseDetail.supplier.name}
              </Descriptions.Item>
              <Descriptions.Item label="Payment Method">{selectedPurchaseDetail.paymentMethod ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Payment Status">
                {selectedPurchaseDetail.paymentStatus ?? 'UNPAID'}
              </Descriptions.Item>
              <Descriptions.Item label="Supplier Credit">
                {Number(selectedPurchaseDetailFinanceRow.supplierCreditAmount ?? 0).toFixed(2)}
              </Descriptions.Item>
              <Descriptions.Item label="Ordered / Received / Pending">
                {`${Number(selectedPurchaseDetail.orderedQty ?? 0).toFixed(0)} / ${Number(selectedPurchaseDetail.receivedQty ?? 0).toFixed(0)} / ${Number(selectedPurchaseDetail.pendingQty ?? 0).toFixed(0)}`}
              </Descriptions.Item>
              <Descriptions.Item label="Returned / Returnable">
                {`${Number(selectedPurchaseDetail.returnedQty ?? 0).toFixed(0)} / ${Number(selectedPurchaseDetail.returnableQty ?? 0).toFixed(0)}`}
              </Descriptions.Item>
            </Descriptions>

            {selectedPurchaseDetail.cancellationStatus ? (
              <Alert
                type={
                  selectedPurchaseDetail.cancellationStatus === 'REJECTED'
                    ? 'warning'
                    : selectedPurchaseDetail.cancellationStatus === 'REQUESTED'
                      ? 'info'
                      : 'error'
                }
                showIcon
                message={
                  selectedPurchaseDetail.cancellationStatus === 'REQUESTED'
                    ? `Cancellation approval is pending for ${selectedPurchaseDetail.orderNo}.`
                    : selectedPurchaseDetail.cancellationStatus === 'REJECTED'
                      ? `Cancellation request was rejected for ${selectedPurchaseDetail.orderNo}.`
                      : `${selectedPurchaseDetail.orderNo} was cancelled through admin approval.`
                }
                description={[
                  selectedPurchaseDetail.cancellationReason ? `Reason: ${selectedPurchaseDetail.cancellationReason}` : null,
                  selectedPurchaseDetail.cancellationReviewNotes
                    ? `Review: ${selectedPurchaseDetail.cancellationReviewNotes}`
                    : null
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ) : null}

            {selectedPurchaseDetail.returnStatus ? (
              <Alert
                type={
                  selectedPurchaseDetail.returnStatus === 'REJECTED'
                    ? 'warning'
                    : selectedPurchaseDetail.returnStatus === 'REQUESTED'
                      ? 'info'
                      : 'success'
                }
                showIcon
                message={
                  selectedPurchaseDetail.returnStatus === 'REQUESTED'
                    ? `Supplier return approval is pending for ${selectedPurchaseDetail.orderNo}.`
                    : selectedPurchaseDetail.returnStatus === 'REJECTED'
                      ? `Supplier return request was rejected for ${selectedPurchaseDetail.orderNo}.`
                      : `Latest supplier return was approved for ${selectedPurchaseDetail.orderNo}.`
                }
                description={[
                  selectedPurchaseDetail.latestReturnAmount
                    ? `Amount: ${Number(selectedPurchaseDetail.latestReturnAmount).toFixed(2)}`
                    : null,
                  selectedPurchaseDetail.returnReason ? `Reason: ${selectedPurchaseDetail.returnReason}` : null,
                  selectedPurchaseDetail.returnReviewNotes ? `Review: ${selectedPurchaseDetail.returnReviewNotes}` : null
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
            ) : null}

            <Row gutter={[16, 16]}>
              <Col xs={24} xl={12}>
                <Card size="small" title="Order Lines">
                  <Table
                    size="small"
                    rowKey="id"
                    pagination={false}
                    dataSource={selectedPurchaseDetail.items}
                    columns={[
                      {
                        title: 'Part',
                        render: (_, item: PurchaseOrderItem) => `${item.part.code} - ${item.part.name}`
                      },
                      { title: 'Qty', dataIndex: 'quantity', width: 70 },
                      {
                        title: 'Unit Cost',
                        width: 100,
                        render: (_, item: PurchaseOrderItem) => Number(item.unitCost).toFixed(2)
                      },
                      {
                        title: 'Line Total',
                        width: 110,
                        render: (_, item: PurchaseOrderItem) => Number(item.lineTotal).toFixed(2)
                      },
                      { title: 'Received', dataIndex: 'receivedQty', width: 90 },
                      {
                        title: 'Pending',
                        width: 90,
                        render: (_, item: PurchaseOrderItem) => Math.max(item.quantity - item.receivedQty, 0)
                      }
                    ]}
                  />
                </Card>
              </Col>
              <Col xs={24} xl={12}>
                <Card size="small" title="Delivery History">
                  <Table
                    size="small"
                    rowKey="id"
                    pagination={false}
                    dataSource={selectedPurchaseDetail.deliveries}
                    locale={{ emptyText: 'No DO receive history yet' }}
                    columns={[
                      { title: 'DO', dataIndex: 'doNo', width: 120 },
                      { title: 'Qty', dataIndex: 'totalReceivedQty', width: 80 },
                      {
                        title: 'Operator',
                        render: (_, delivery: PurchaseDelivery) =>
                          delivery.receivedBy?.fullName ?? delivery.receivedBy?.username ?? '-'
                      },
                      {
                        title: 'Time',
                        render: (_, delivery: PurchaseDelivery) => dayjs(delivery.receivedAt).format('YYYY-MM-DD HH:mm')
                      },
                      {
                        title: 'Actions',
                        width: 170,
                        render: (_, delivery: PurchaseDelivery) => (
                          <Space wrap>
                            <Button size="small" onClick={() => void openDeliveryDetails(selectedPurchaseDetail, delivery.id)}>
                              Details
                            </Button>
                            <Button size="small" onClick={() => void printPurchaseDelivery(selectedPurchaseDetail.id, delivery.id)}>
                              Print
                            </Button>
                          </Space>
                        )
                      }
                    ]}
                  />
                </Card>
              </Col>
            </Row>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={draftEditorOpen}
        width={1080}
        title={selectedDraftOrder ? `Edit Draft Order: ${selectedDraftOrder.orderNo}` : 'Edit Draft Order'}
        footer={[
          <Button key="close" onClick={closeDraftEditor} disabled={submittingDraftLine}>
            Close
          </Button>
        ]}
        onCancel={closeDraftEditor}
      >
        {selectedDraftOrder ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {draftEditorFeedback ? (
              <Alert type={draftEditorFeedback.type} showIcon message={draftEditorFeedback.message} />
            ) : null}
            <Row gutter={12}>
              <Col xs={24} md={8}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Supplier</Typography.Text>
                  <div style={{ fontWeight: 600 }}>
                    {selectedDraftOrder.supplier.code} - {selectedDraftOrder.supplier.name}
                  </div>
                </Card>
              </Col>
              <Col xs={12} md={4}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Status</Typography.Text>
                  <div>
                    <Tag color={statusColor(selectedDraftOrder.status)}>{selectedDraftOrder.status}</Tag>
                  </div>
                </Card>
              </Col>
              <Col xs={12} md={4}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Lines</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDraftOrder.items.length}</div>
                </Card>
              </Col>
              <Col xs={12} md={4}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Ordered Qty</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDraftOrder.orderedQty}</div>
                </Card>
              </Col>
              <Col xs={12} md={4}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Draft Total</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{Number(selectedDraftOrder.totalAmount ?? 0).toFixed(2)}</div>
                </Card>
              </Col>
            </Row>

            <Card
              size="small"
              title="Add Product to Draft"
              className="purchases-subsection-card"
              extra={<Typography.Text type="secondary">Editable until order is submitted</Typography.Text>}
            >
              <Form form={draftOrderLineForm} layout="vertical">
                <Row gutter={8}>
                  <Col xs={24} md={13}>
                    <Form.Item name="partId" label="Product" rules={[{ required: true }]}>
                      <Select
                        showSearch
                        filterOption={(input, option) => {
                          const text =
                            (option as { searchText?: string; data?: { searchText?: string } })?.searchText ??
                            (option as { data?: { searchText?: string } })?.data?.searchText ??
                            String(option?.label ?? '');
                          return text.toLowerCase().includes(input.toLowerCase());
                        }}
                        placeholder="Search part and add to draft"
                        options={partSelectOptions}
                        optionRender={renderPurchasePartOption}
                        popupClassName="purchases-part-select-dropdown"
                        popupMatchSelectWidth={700}
                        onChange={(partId) => {
                          const selectedPart = parts.find((part) => part.id === partId);
                          draftOrderLineForm.setFieldsValue({
                            unitCost: Number(selectedPart?.purchasePrice ?? 0),
                            quantity: Number(draftOrderLineForm.getFieldValue('quantity') ?? 1) || 1
                          });
                        }}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={4}>
                    <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                      <InputNumber min={1} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={12} md={4}>
                    <Form.Item name="unitCost" label="Unit Cost" rules={[{ required: true }]}>
                      <InputNumber min={0.01} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={3} style={{ display: 'flex', alignItems: 'end' }}>
                    <Button
                      type="primary"
                      block
                      loading={submittingDraftLine}
                      onClick={() => void addLineToDraftOrder()}
                    >
                      Add
                    </Button>
                  </Col>
                </Row>
              </Form>
            </Card>

            <Card size="small" title="Draft Order Lines" className="purchases-subsection-card">
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={selectedDraftOrder.items}
                locale={{ emptyText: 'No product lines in this draft yet' }}
                summary={(pageData) => (
                  <Table.Summary>
                    <Table.Summary.Row>
                      <Table.Summary.Cell index={0} colSpan={3}>
                        <Typography.Text strong>Draft Total</Typography.Text>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={3}>
                        <Typography.Text strong>
                          {pageData
                            .reduce((sum, item) => sum + Number(item.lineTotal ?? 0), 0)
                            .toFixed(2)}
                        </Typography.Text>
                      </Table.Summary.Cell>
                      <Table.Summary.Cell index={4} />
                    </Table.Summary.Row>
                  </Table.Summary>
                )}
                columns={[
                  {
                    title: 'Product',
                    render: (_, item: PurchaseOrderItem) => `${item.part.code} - ${item.part.name}`
                  },
                  { title: 'Qty', dataIndex: 'quantity' },
                  {
                    title: 'Unit Cost',
                    render: (_, item: PurchaseOrderItem) => Number(item.unitCost).toFixed(2)
                  },
                  {
                    title: 'Line Total',
                    render: (_, item: PurchaseOrderItem) => Number(item.lineTotal).toFixed(2)
                  },
                  {
                    title: 'Actions',
                    render: (_, item: PurchaseOrderItem) => (
                      <Space wrap>
                        <Button size="small" onClick={() => openDraftLineEditor(item)} disabled={submittingDraftLine}>
                          Edit
                        </Button>
                        <Button
                          size="small"
                          danger
                          onClick={() => confirmRemoveDraftLine(item)}
                          disabled={submittingDraftLine}
                        >
                          Remove
                        </Button>
                      </Space>
                    )
                  }
                ]}
              />
            </Card>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={draftLineEditOpen}
        title={
          editingDraftLine && selectedDraftOrder
            ? `Edit Draft Line: ${selectedDraftOrder.orderNo}`
            : 'Edit Draft Line'
        }
        okText="Save Line"
        cancelText="Cancel"
        confirmLoading={submittingDraftLine}
        onCancel={() => {
          setDraftLineEditOpen(false);
          setEditingDraftLine(null);
          setDraftEditorFeedback(null);
          draftLineEditForm.resetFields();
        }}
        onOk={() => void submitDraftLineEdit()}
      >
        {draftEditorFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={draftEditorFeedback.type} showIcon message={draftEditorFeedback.message} />
        ) : null}
        <Form form={draftLineEditForm} layout="vertical">
          <Form.Item label="Product">
            <Input
              value={
                editingDraftLine
                  ? editingDraftLine.partLabel
                  : ''
              }
              disabled
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="unitCost" label="Unit Cost" rules={[{ required: true }]}>
                <InputNumber min={0.01} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        open={submitModalOpen}
        title={selectedSubmitOrder ? `Submit Order ${selectedSubmitOrder.orderNo}` : 'Submit Order'}
        okText="Submit Order"
        onCancel={() => {
          setSubmitModalOpen(false);
          setSelectedSubmitOrder(null);
          setSubmitFeedback(null);
          submitOrderForm.resetFields();
        }}
        confirmLoading={submittingOrder}
        onOk={() => void submitOrderForApproval()}
      >
        {submitFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={submitFeedback.type} showIcon message={submitFeedback.message} />
        ) : null}
        <Typography.Paragraph type="secondary">
          Submit the AHL order with the payment channel, any amount already paid now, and the treasury source used for that payment. The remaining payable can still be settled later from Finance.
        </Typography.Paragraph>
        <Form form={submitOrderForm} layout="vertical">
          <Form.Item name="ahlOrderNo" label="AHL Order Number" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="paymentMethod" label="Payment Method" rules={[{ required: true }]}>
            <Select options={PURCHASE_PAYMENT_METHOD_OPTIONS as any} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="paidAmount" label="Amount Paid Now">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="payerAccountCode"
                label="Payment Gateway / Treasury"
                rules={
                  watchedSubmitPaidAmount > 0
                    ? [{ required: true, message: 'Select where this payment was made from.' }]
                    : []
                }
              >
                <Select
                  allowClear
                  disabled={watchedSubmitPaidAmount <= 0}
                  options={PURCHASE_PAYER_ACCOUNT_OPTIONS as any}
                  placeholder={watchedSubmitPaidAmount > 0 ? 'Select treasury source' : 'Enter paid amount first'}
                />
              </Form.Item>
            </Col>
          </Row>
          {submitOrderSummary ? (
            <Row gutter={12}>
              <Col xs={12} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Purchase Total</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {submitOrderSummary.totalAmount.toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Paid Now</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {submitOrderSummary.paidNow.toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Outstanding Payable</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {submitOrderSummary.payableAmount.toFixed(2)}
                  </Typography.Title>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="purchases-metric-card">
                  <Typography.Text type="secondary">Parts Receivable</Typography.Text>
                  <Typography.Title level={5} style={{ marginBottom: 0 }}>
                    {submitOrderSummary.partsReceivableQty}
                  </Typography.Title>
                </Card>
              </Col>
            </Row>
          ) : null}
        </Form>
      </Modal>

      <Modal
        open={cancelRequestModalOpen}
        title={cancelRequestTarget ? `Request Cancel: ${cancelRequestTarget.orderNo}` : 'Request Cancel'}
        okText="Send Cancel Request"
        okButtonProps={{ danger: true }}
        confirmLoading={submittingCancelRequest}
        onCancel={closeCancelRequestModal}
        onOk={() => void submitPurchaseCancellationRequest()}
      >
        {cancelRequestFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={cancelRequestFeedback.type} showIcon message={cancelRequestFeedback.message} />
        ) : null}
        {cancelRequestTarget ? (
          <Typography.Paragraph type="secondary">
            This request goes to `System Admin` approval. It is allowed only before any delivery is received and before any active supplier payment remains on the order.
          </Typography.Paragraph>
        ) : null}
        <Input.TextArea
          rows={4}
          maxLength={500}
          showCount
          value={cancelRequestReason}
          onChange={(event) => setCancelRequestReason(event.target.value)}
          placeholder="State clearly why this purchase order should be cancelled."
        />
      </Modal>

      <Modal
        open={returnRequestModalOpen}
        width={980}
        title={selectedReturnOrder ? `Request Supplier Return: ${selectedReturnOrder.orderNo}` : 'Request Supplier Return'}
        okText="Send Return Request"
        confirmLoading={submittingReturnRequest}
        onCancel={closeReturnRequestModal}
        onOk={() => void submitPurchaseReturnRequest()}
      >
        {returnRequestFeedback ? (
          <Alert style={{ marginBottom: 12 }} type={returnRequestFeedback.type} showIcon message={returnRequestFeedback.message} />
        ) : null}
        {selectedReturnOrder ? (
          <Typography.Paragraph type="secondary">
            This request goes to `System Admin` approval. Approved quantities reduce stock, reduce purchase value, and reduce payable. Any excess after payment stays as supplier credit.
          </Typography.Paragraph>
        ) : null}
        <Form form={returnRequestForm} layout="vertical">
          <Form.Item label="Reason">
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              value={returnRequestReason}
              onChange={(event) => setReturnRequestReason(event.target.value)}
              placeholder="State clearly why these purchase lines are going back to the supplier."
            />
          </Form.Item>
        </Form>
        <Table
          size="small"
          rowKey="itemId"
          pagination={false}
          dataSource={returnLines}
          locale={{ emptyText: 'No returnable received lines on this order.' }}
          columns={[
            { title: 'Part', dataIndex: 'partLabel' },
            { title: 'Ordered', dataIndex: 'orderedQty' },
            { title: 'Received', dataIndex: 'receivedQty' },
            { title: 'Returned', dataIndex: 'returnedQty' },
            { title: 'Returnable', dataIndex: 'returnableQty' },
            {
              title: 'Unit Cost',
              render: (_, row: ReturnLine) => Number(row.unitCost).toFixed(2)
            },
            {
              title: 'Return Now',
              render: (_, row: ReturnLine) => (
                <InputNumber
                  min={0}
                  max={row.returnableQty}
                  value={row.returnNowQty}
                  style={{ width: '100%' }}
                  onChange={(value) => {
                    const nextValue = Math.max(0, Number(value ?? 0));
                    setReturnLines((prev) =>
                      prev.map((line) =>
                        line.itemId === row.itemId
                          ? { ...line, returnNowQty: Math.max(0, Math.min(nextValue, line.returnableQty)) }
                          : line
                      )
                    );
                  }}
                />
              )
            },
            {
              title: 'Amount',
              render: (_, row: ReturnLine) => (Number(row.unitCost) * Number(row.returnNowQty)).toFixed(2)
            }
          ]}
          summary={(pageData) => (
            <Table.Summary>
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={7}>
                  <Typography.Text strong>Requested Return Amount</Typography.Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={7}>
                  <Typography.Text strong>
                    {pageData.reduce((sum, row) => sum + Number(row.unitCost) * Number(row.returnNowQty), 0).toFixed(2)}
                  </Typography.Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Modal>

      <Modal
        open={receiveModalOpen}
        width={980}
        title={selectedReceiveOrder ? `Receive Delivery: ${selectedReceiveOrder.orderNo}` : 'Receive Delivery'}
        onCancel={() => {
          setReceiveModalOpen(false);
          setSelectedReceiveOrder(null);
          setReceiveLines([]);
          setReceiveFeedback(null);
          receiveForm.resetFields();
        }}
        footer={[
          <Button key="print-current" onClick={printCurrentReceiveSheet} disabled={!selectedReceiveOrder}>
            Print Current Receive
          </Button>,
          <Button
            key="cancel"
            onClick={() => {
              setReceiveModalOpen(false);
              setSelectedReceiveOrder(null);
              setReceiveLines([]);
              setReceiveFeedback(null);
              receiveForm.resetFields();
            }}
          >
            Cancel
          </Button>,
          <Button key="confirm" type="primary" loading={submittingReceive} onClick={() => receiveForm.submit()}>
            Receive Delivery
          </Button>
        ]}
      >
        <Form
          id="purchase-receive-form"
          form={receiveForm}
          layout="vertical"
          onFinish={() => void submitReceive()}
        >
          {receiveFeedback ? (
            <Alert style={{ marginBottom: 12 }} type={receiveFeedback.type} showIcon message={receiveFeedback.message} />
          ) : null}
          {selectedReceiveOrder ? (
            <Card size="small" className="purchases-subsection-card" style={{ marginBottom: 12 }}>
              <Row gutter={12}>
                <Col xs={12} md={6}>
                  <Typography.Text type="secondary">Order No</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedReceiveOrder.orderNo}</div>
                </Col>
                <Col xs={12} md={6}>
                  <Typography.Text type="secondary">AHL Order No</Typography.Text>
                  <div style={{ fontWeight: 700 }}>{formatAhlOrderNo(selectedReceiveOrder.ahlOrderNo)}</div>
                </Col>
                <Col xs={12} md={6}>
                  <Typography.Text type="secondary">Supplier</Typography.Text>
                  <div style={{ fontWeight: 600 }}>
                    {selectedReceiveOrder.supplier.code} - {selectedReceiveOrder.supplier.name}
                  </div>
                </Col>
                <Col xs={12} md={6}>
                  <Typography.Text type="secondary">Parts Receivable</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedReceiveOrder.pendingQty}</div>
                </Col>
              </Row>
            </Card>
          ) : null}
          <Row gutter={8}>
            <Col span={12}>
              <Form.Item name="doNo" label="DO Number" rules={[{ required: true, message: 'DO Number is required' }]}>
                <Input placeholder="Unique per order" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="notes"
                label="Receive Note"
                rules={[
                  { required: true, message: 'Receive note is required' },
                  { min: 8, message: 'Enter a short receive note' }
                ]}
              >
                <Input.TextArea
                  rows={2}
                  maxLength={500}
                  showCount
                  placeholder="Cartons checked, partial receive reason, invoice/DO condition, or any supplier handover note"
                />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        <Table
          size="small"
          rowKey="itemId"
          pagination={false}
          dataSource={receiveLines}
          summary={(pageData) => (
            <Table.Summary>
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={5}>
                  <Typography.Text strong>Current Receive Total</Typography.Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={5}>
                  <Typography.Text strong>
                    {pageData
                      .reduce((sum, line) => sum + Number(line.unitCost) * Number(line.receiveNowQty), 0)
                      .toFixed(2)}
                  </Typography.Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            </Table.Summary>
          )}
          columns={[
            { title: 'Part', dataIndex: 'partLabel' },
            { title: 'Ordered', dataIndex: 'orderedQty' },
            { title: 'Received', dataIndex: 'receivedQty' },
            { title: 'Pending', dataIndex: 'pendingQty' },
            {
              title: 'Unit Cost',
              render: (_, row: ReceiveLine) => Number(row.unitCost).toFixed(2)
            },
            {
              title: 'Receive Now',
              render: (_, row: ReceiveLine) => (
                <InputNumber
                  min={0}
                  max={row.pendingQty}
                  value={row.receiveNowQty}
                  style={{ width: 120 }}
                  onChange={(value) => {
                    const nextValue = Number(value ?? 0);
                    setReceiveLines((prev) =>
                      prev.map((line) =>
                        line.itemId === row.itemId
                          ? { ...line, receiveNowQty: Math.max(0, Math.min(nextValue, line.pendingQty)) }
                          : line
                      )
                    );
                  }}
                />
              )
            },
            {
              title: 'Amount',
              render: (_, row: ReceiveLine) => (Number(row.unitCost) * Number(row.receiveNowQty)).toFixed(2)
            }
          ]}
        />

        <Card title="Recent DO History" size="small" style={{ marginTop: 12 }}>
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={selectedReceiveOrder?.deliveries ?? []}
            locale={{ emptyText: 'No previous deliveries on this order' }}
            columns={[
              { title: 'DO', dataIndex: 'doNo' },
              { title: 'Qty', dataIndex: 'totalReceivedQty' },
              {
                title: 'Operator',
                render: (_, row: PurchaseDelivery) => row.receivedBy?.fullName ?? row.receivedBy?.username ?? '-'
              },
              {
                title: 'Time',
                render: (_, row: PurchaseDelivery) => dayjs(row.receivedAt).format('YYYY-MM-DD HH:mm')
              },
              {
                title: 'Action',
                render: (_, row: PurchaseDelivery) => (
                  <Button
                    size="small"
                    onClick={() => selectedReceiveOrder && void openDeliveryDetails(selectedReceiveOrder, row.id)}
                    loading={deliveryDetailsLoading && selectedDeliveryOrder?.id === selectedReceiveOrder?.id && selectedDeliveryDetail?.id === row.id}
                  >
                    Details
                  </Button>
                )
              }
            ]}
          />
        </Card>
      </Modal>

      <Modal
        open={deliveryDetailsOpen}
        width={980}
        title={
          selectedDeliveryDetail && selectedDeliveryOrder
            ? `DO Details: ${selectedDeliveryDetail.doNo} (${selectedDeliveryOrder.orderNo})`
            : 'DO Details'
        }
        onCancel={() => {
          setDeliveryDetailsOpen(false);
          setSelectedDeliveryDetail(null);
          setSelectedDeliveryOrder(null);
          setDeliveryContextRows([]);
        }}
        footer={[
          <Button
            key="print-do"
            disabled={!selectedDeliveryDetail || !selectedDeliveryOrder}
            onClick={() =>
              selectedDeliveryDetail && selectedDeliveryOrder
                ? void printPurchaseDelivery(selectedDeliveryOrder.id, selectedDeliveryDetail.id)
                : undefined
            }
          >
            Print DO
          </Button>,
          <Button
            key="close"
            onClick={() => {
              setDeliveryDetailsOpen(false);
              setSelectedDeliveryDetail(null);
              setSelectedDeliveryOrder(null);
              setDeliveryContextRows([]);
            }}
          >
            Close
          </Button>
        ]}
      >
        {selectedDeliveryDetail && selectedDeliveryOrder ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Row gutter={12}>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">DO No</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDeliveryDetail.doNo}</div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Received At</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{dayjs(selectedDeliveryDetail.receivedAt).format('YYYY-MM-DD HH:mm')}</div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Current Receive Amount</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDeliveryTotalAmount.toFixed(2)}</div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Pending After This Receive</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDeliveryPendingAfterTotal.toFixed(2)}</div>
                </Card>
              </Col>
            </Row>

            <Card size="small">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Typography.Text type="secondary">Order</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDeliveryOrder.orderNo}</div>
                </Col>
                <Col xs={24} md={12}>
                  <Typography.Text type="secondary">AHL Order No</Typography.Text>
                  <div style={{ fontWeight: 700 }}>{formatAhlOrderNo(selectedDeliveryOrder.ahlOrderNo)}</div>
                </Col>
                <Col xs={24} md={12} style={{ marginTop: 8 }}>
                  <Typography.Text type="secondary">Supplier</Typography.Text>
                  <div style={{ fontWeight: 600 }}>
                    {selectedDeliveryOrder.supplier.code} - {selectedDeliveryOrder.supplier.name}
                  </div>
                </Col>
                <Col xs={24} md={12} style={{ marginTop: 8 }}>
                  <Typography.Text type="secondary">Received By</Typography.Text>
                  <div style={{ fontWeight: 600 }}>
                    {selectedDeliveryDetail.receivedBy?.fullName ?? selectedDeliveryDetail.receivedBy?.username ?? '-'}
                  </div>
                </Col>
                <Col xs={24} md={12} style={{ marginTop: 8 }}>
                  <Typography.Text type="secondary">Notes</Typography.Text>
                  <div style={{ fontWeight: 600 }}>{selectedDeliveryDetail.notes ?? '-'}</div>
                </Col>
              </Row>
            </Card>

            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={selectedDeliveryDetail.items}
              summary={() => (
                <Table.Summary>
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={5}>
                      <Typography.Text strong>Current Receive Total</Typography.Text>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={5}>
                      <Typography.Text strong>{selectedDeliveryPendingAfterTotal.toFixed(2)}</Typography.Text>
                    </Table.Summary.Cell>
                    <Table.Summary.Cell index={6}>
                      <Typography.Text strong>{selectedDeliveryTotalAmount.toFixed(2)}</Typography.Text>
                    </Table.Summary.Cell>
                  </Table.Summary.Row>
                </Table.Summary>
              )}
              columns={[
                {
                  title: 'Part',
                  render: (_, item: PurchaseDeliveryDetailItem) => `${item.part.code} - ${item.part.name}`
                },
                {
                  title: 'Ordered Qty',
                  render: (_, item: PurchaseDeliveryDetailItem) => Number(item.purchaseOrderItem.quantity).toFixed(2)
                },
                {
                  title: 'Unit Cost',
                  render: (_, item: PurchaseDeliveryDetailItem) => Number(item.purchaseOrderItem.unitCost).toFixed(2)
                },
                {
                  title: 'Received Now',
                  render: (_, item: PurchaseDeliveryDetailItem) => Number(item.receivedQty).toFixed(2)
                },
                {
                  title: 'Current Amount',
                  render: (_, item: PurchaseDeliveryDetailItem) =>
                    (Number(item.purchaseOrderItem.unitCost) * Number(item.receivedQty)).toFixed(2)
                },
                {
                  title: 'Pending After This Receive',
                  render: (_, item: PurchaseDeliveryDetailItem) =>
                    getPendingAfterDelivery(deliveryContextRows, selectedDeliveryDetail.id, item).toFixed(2)
                },
                {
                  title: 'Order Running Received',
                  render: (_, item: PurchaseDeliveryDetailItem) => Number(item.purchaseOrderItem.receivedQty).toFixed(2)
                }
              ]}
            />
          </Space>
        ) : (
          <Typography.Text type="secondary">Select a DO to view its full breakdown.</Typography.Text>
        )}
      </Modal>

      <Modal
        open={costChangeDialog !== null}
        title="Cost Price Changed"
        confirmLoading={submittingCostUpdate}
        okText="Yes, Update Cost Price"
        cancelText="No, Keep Previous"
        onOk={() => void submitCostUpdate()}
        onCancel={() => {
          setCostChangeDialog(null);
          setCostUpdateReason('');
          message.info('Cost prices kept as-is');
        }}
      >
        <Typography.Paragraph>
          The following parts were ordered at a cost different from their current purchase price. Would you like to update the cost price?
        </Typography.Paragraph>
        {costChangeDialog?.items.map((item) => (
          <div key={item.partId} style={{ marginBottom: 8 }}>
            <Typography.Text strong>{item.partCode} — {item.partName}</Typography.Text>
            <div>
              <Typography.Text type="secondary">Previous Cost: </Typography.Text>
              <Typography.Text>{Number(item.previousCost).toFixed(2)}</Typography.Text>
              <Typography.Text type="secondary" style={{ marginLeft: 12 }}>Ordered at: </Typography.Text>
              <Typography.Text>{Number(item.receivedAtCost).toFixed(2)}</Typography.Text>
            </div>
          </div>
        ))}
        <Form layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item
            label="Reason for cost update"
            required
            help="Minimum 10 characters"
          >
            <Input.TextArea
              rows={3}
              maxLength={500}
              showCount
              value={costUpdateReason}
              onChange={(event) => setCostUpdateReason(event.target.value)}
              placeholder="Explain why the cost price should be updated."
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
