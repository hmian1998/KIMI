import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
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
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import { ClockCircleOutlined, InboxOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { openPrintDocument } from '../utils/print';
import './TransfersPage.css';

interface TransferItemDraft {
  partId: string;
  quantityRequested: number;
  notes?: string;
}

interface InventoryPart {
  id: string;
  code: string;
  name: string;
  purchasePrice?: number | string;
  stockQuantity?: number | string;
  reservedQuantity?: number | string;
  availableQuantity?: number | string;
  applicableModels?: string[];
  inventoryStocks?: Array<{
    quantity: number | string;
    reserved?: number | string;
  }>;
}

interface TransferPart {
  id: string;
  code: string;
  name: string;
}

interface TransferRequestItem {
  id: string;
  partId: string;
  part: TransferPart;
  quantityRequested: number;
  quantityApproved: number;
  quantityDispatched: number;
  quantityReceived: number;
  quantityReturnPending: number;
  quantityReturned: number;
  notes?: string | null;
}

interface TransferRequest {
  id: string;
  requestNo: string;
  fromShopId: string;
  toShopId: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'DISPATCHED' | 'RETURN_PENDING' | 'RECEIVED' | 'CANCELLED';
  requestDate: string;
  notes?: string | null;
  fromShop: {
    id: string;
    code: string;
    name: string;
  };
  toShop: {
    id: string;
    code: string;
    name: string;
  };
  items: TransferRequestItem[];
}

interface TransferShopOption {
  id: string;
  code: string;
  name: string;
}

interface DuplicateDemandPrompt {
  part: InventoryPart;
  currentQuantity: number;
  quantityToAdd: number;
  notes?: string;
}

interface TransferModalFeedback {
  type: 'error' | 'success' | 'info' | 'warning';
  message: string;
}

function matchesOptionSearch(
  option: { searchText?: string; data?: { searchText?: string } } | undefined,
  input: string
) {
  const query = input.trim().toLowerCase();
  const haystack = String(option?.searchText ?? option?.data?.searchText ?? '');
  return haystack.includes(query);
}

export function TransfersPage() {
  const { selectedShopId, shops, setSelectedShopId } = useAuth();
  const [form] = Form.useForm();
  const [itemForm] = Form.useForm();
  const [requests, setRequests] = useState<TransferRequest[]>([]);
  const [localShopParts, setLocalShopParts] = useState<InventoryPart[]>([]);
  const [demandableParts, setDemandableParts] = useState<InventoryPart[]>([]);
  const [allShops, setAllShops] = useState<TransferShopOption[]>([]);
  const [items, setItems] = useState<TransferItemDraft[]>([]);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);
  const [receiveModalOpen, setReceiveModalOpen] = useState(false);
  const [verifyReturnModalOpen, setVerifyReturnModalOpen] = useState(false);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [dispatchSubmitting, setDispatchSubmitting] = useState(false);
  const [receiveSubmitting, setReceiveSubmitting] = useState(false);
  const [verifyReturnSubmitting, setVerifyReturnSubmitting] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<TransferRequest | null>(null);
  const [dispatchTarget, setDispatchTarget] = useState<TransferRequest | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<TransferRequest | null>(null);
  const [verifyReturnTarget, setVerifyReturnTarget] = useState<TransferRequest | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [dispatchNotes, setDispatchNotes] = useState('');
  const [receiveNotes, setReceiveNotes] = useState('');
  const [verifyReturnNotes, setVerifyReturnNotes] = useState('');
  const [reviewQtyByPart, setReviewQtyByPart] = useState<Record<string, number>>({});
  const [dispatchQtyByPart, setDispatchQtyByPart] = useState<Record<string, number>>({});
  const [receiveQtyByPart, setReceiveQtyByPart] = useState<Record<string, number>>({});
  const [returnQtyByPart, setReturnQtyByPart] = useState<Record<string, number>>({});
  const [verifyReturnQtyByPart, setVerifyReturnQtyByPart] = useState<Record<string, number>>({});
  const [confirmReceiveChecked, setConfirmReceiveChecked] = useState(false);
  const [confirmVerifyReturnChecked, setConfirmVerifyReturnChecked] = useState(false);
  const [receiveModalFeedback, setReceiveModalFeedback] = useState<TransferModalFeedback | null>(null);
  const [verifyReturnModalFeedback, setVerifyReturnModalFeedback] = useState<TransferModalFeedback | null>(null);
  const [pageFeedback, setPageFeedback] = useState<TransferModalFeedback | null>(null);
  const [requestFormFeedback, setRequestFormFeedback] = useState<TransferModalFeedback | null>(null);
  const [reviewModalFeedback, setReviewModalFeedback] = useState<TransferModalFeedback | null>(null);
  const [dispatchModalFeedback, setDispatchModalFeedback] = useState<TransferModalFeedback | null>(null);
  const [transferSearch, setTransferSearch] = useState('');
  const [debouncedTransferSearch, setDebouncedTransferSearch] = useState('');
  const [clockTick, setClockTick] = useState(() => Date.now());
  const [duplicateDemandPrompt, setDuplicateDemandPrompt] = useState<DuplicateDemandPrompt | null>(null);
  const [requestCreateOpen, setRequestCreateOpen] = useState(false);
  const [isPushMode, setIsPushMode] = useState(false);
  const [pushSelectedKeys, setPushSelectedKeys] = useState<string[]>([]);
  const [pushQtyByPartId, setPushQtyByPartId] = useState<Record<string, number>>({});
  const selectedSupplyingShopId = Form.useWatch('toShopId', form) as string | undefined;
  const selectedDestinationShopId = Form.useWatch('fromShopId', form) as string | undefined;
  const requestPartId = Form.useWatch('partId', itemForm) as string | undefined;
  const initialDemandCountRef = useRef<number | null>(null);
  const duplicateDemandResolverRef = useRef<((value: boolean) => void) | null>(null);
  const getPendingQty = useCallback(
    (item: TransferRequestItem) =>
      Math.max(
        0,
        Number(item.quantityDispatched) -
          Number(item.quantityReceived) -
          Number(item.quantityReturned) -
          Number(item.quantityReturnPending)
      ),
    []
  );
  const getPendingReturnVerificationQty = useCallback(
    (item: TransferRequestItem) => Math.max(0, Number(item.quantityReturnPending)),
    []
  );
  const getReceivableItems = useCallback(
    (request: TransferRequest) => request.items.filter((item) => getPendingQty(item) > 0),
    [getPendingQty]
  );
  const getReturnVerifiableItems = useCallback(
    (request: TransferRequest) => request.items.filter((item) => getPendingReturnVerificationQty(item) > 0),
    [getPendingReturnVerificationQty]
  );
  const transferModalBusy =
    reviewModalOpen ||
    dispatchModalOpen ||
    receiveModalOpen ||
    verifyReturnModalOpen ||
    reviewSubmitting ||
    dispatchSubmitting ||
    receiveSubmitting ||
    verifyReturnSubmitting;

  const requestingShopOptions = useMemo(
    () => allShops.map((shop) => ({ value: shop.id, label: `${shop.code} - ${shop.name}` })),
    [allShops]
  );

  const shopLabelById = useMemo(
    () =>
      allShops.reduce((acc, shop) => {
        acc[shop.id] = `${shop.code} - ${shop.name}`;
        return acc;
      }, {} as Record<string, string>),
    [allShops]
  );

  const selectedShopStockByCode = useMemo(() => {
    return localShopParts.reduce((acc, part) => {
      const explicitAvailable = Number(part.availableQuantity ?? NaN);
      const availableQty = Number.isFinite(explicitAvailable)
        ? explicitAvailable
        : Math.max(
            0,
            (part.inventoryStocks ?? []).reduce((sum, stock) => sum + Number(stock.quantity), 0) -
              (part.inventoryStocks ?? []).reduce((sum, stock) => sum + Number(stock.reserved ?? 0), 0)
          );
      acc[part.code] = availableQty;
      return acc;
    }, {} as Record<string, number>);
  }, [localShopParts]);

  const demandablePartById = useMemo(
    () =>
      demandableParts.reduce((acc, part) => {
        acc[part.id] = part;
        return acc;
      }, {} as Record<string, InventoryPart>),
    [demandableParts]
  );
  const demandablePartOptions = useMemo(
    () =>
      demandableParts.map((part) => ({
        value: part.id,
        label: `${part.code} - ${part.name}`,
        searchText: [
          part.code,
          part.name,
          `supply ${Number(part.availableQuantity ?? 0)}`,
          `local ${selectedShopStockByCode[part.code] ?? 0}`
        ]
          .join(' ')
          .toLowerCase(),
        part
      })),
    [demandableParts, selectedShopStockByCode]
  );
  const selectedDemandPart = useMemo(
    () => demandableParts.find((part) => part.id === requestPartId) ?? null,
    [demandableParts, requestPartId]
  );

  const userCanSwitchToTargetShop = useCallback(
    (shopId?: string) => Boolean(shopId && shops.some((shop) => shop.id === shopId)),
    [shops]
  );

  const loadAllShops = useCallback(async () => {
    try {
      const response = await api.get<TransferShopOption[]>('/shops');
      setAllShops(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load shop directory');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  }, []);

  const loadLocalShopParts = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const partsRes = await api.get('/inventory/parts', { params: { shopId: selectedShopId } });
      setLocalShopParts(partsRes.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load parts for transfer desk');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  }, [selectedShopId]);

  const loadDemandableParts = useCallback(
    async (supplyingShopId?: string) => {
      if (!selectedShopId || !supplyingShopId || supplyingShopId === selectedShopId) {
        setDemandableParts([]);
        return;
      }

      try {
        const response = await api.get('/transfers/parts-catalog', {
          params: {
            requestingShopId: selectedShopId,
            supplyingShopId
          }
        });
        setDemandableParts(response.data);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load supplying shop parts');
        setRequestFormFeedback({ type: 'error', message: detail });
        message.error(detail);
      }
    },
    [selectedShopId]
  );

  const loadRequests = useCallback(
    async (searchTermOverride?: string) => {
      if (!selectedShopId) {
        return;
      }

      try {
        const query = (searchTermOverride ?? debouncedTransferSearch).trim() || undefined;
        const reqRes = await api.get('/transfers/requests', {
          params: { shopId: selectedShopId, query }
        });
        setRequests(reqRes.data);
        setPageFeedback(null);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load transfer requests');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      }
    },
    [debouncedTransferSearch, selectedShopId]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTransferSearch(transferSearch);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [transferSearch]);

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    form.setFieldsValue({ fromShopId: selectedShopId });
    setItems([]);
    setPageFeedback(null);
    setRequestFormFeedback(null);
    setReviewModalFeedback(null);
    setDispatchModalFeedback(null);
    setReceiveModalFeedback(null);
    setVerifyReturnModalFeedback(null);
    void Promise.all([loadAllShops(), loadLocalShopParts()]);
  }, [form, loadAllShops, loadLocalShopParts, selectedShopId]);

  useEffect(() => {
    if (!selectedShopId || allShops.length === 0) {
      return;
    }

    const currentSupplyingShopId = form.getFieldValue('toShopId');
    const isValidSupplyingShop =
      typeof currentSupplyingShopId === 'string' &&
      currentSupplyingShopId !== selectedShopId &&
      allShops.some((shop) => shop.id === currentSupplyingShopId);

    if (isValidSupplyingShop) {
      return;
    }

    const mainStore = allShops.find((shop) => shop.code === 'MAIN' && shop.id !== selectedShopId);
    const fallbackShop = mainStore ?? allShops.find((shop) => shop.id !== selectedShopId);
    if (fallbackShop) {
      form.setFieldsValue({ toShopId: fallbackShop.id });
    }
  }, [allShops, form, selectedShopId]);

  useEffect(() => {
    if (isPushMode) {
      // Push mode: current shop supplies, destination shop receives
      setPushSelectedKeys([]);
      setPushQtyByPartId({});
      if (!selectedShopId || !selectedDestinationShopId || selectedDestinationShopId === selectedShopId) {
        setDemandableParts([]);
        return;
      }
      void api
        .get('/transfers/parts-catalog', {
          params: { requestingShopId: selectedDestinationShopId, supplyingShopId: selectedShopId }
        })
        .then((r) => {
          const parts: InventoryPart[] = r.data;
          setDemandableParts(parts);
          // Pre-fill qty with each part's full available quantity
          const defaultQty: Record<string, number> = {};
          for (const p of parts) {
            defaultQty[p.id] = Math.max(1, Number(p.availableQuantity ?? 1));
          }
          setPushQtyByPartId(defaultQty);
        })
        .catch(() => setDemandableParts([]));
    } else {
      if (!selectedSupplyingShopId) {
        setDemandableParts([]);
        return;
      }
      void loadDemandableParts(selectedSupplyingShopId);
    }
  }, [isPushMode, selectedSupplyingShopId, selectedDestinationShopId, selectedShopId, loadDemandableParts]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    void loadRequests();
  }, [loadRequests, selectedShopId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockTick(Date.now());
    }, 30000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!selectedShopId) {
      return;
    }

    if (transferModalBusy) {
      return;
    }

    const timer = window.setInterval(() => {
      void loadRequests();
    }, 30000);

    return () => window.clearInterval(timer);
  }, [loadRequests, selectedShopId, transferModalBusy]);

  const syncTransferResponse = useCallback((updated: TransferRequest) => {
    setRequests((prev) => {
      const exists = prev.some((row) => row.id === updated.id);
      const next = exists ? prev.map((row) => (row.id === updated.id ? updated : row)) : [updated, ...prev];
      return next.sort((first, second) => dayjs(second.requestDate).valueOf() - dayjs(first.requestDate).valueOf());
    });
  }, []);

  const loadSingleRequest = useCallback(
    async (requestId: string) => {
      const response = await api.get<TransferRequest>(`/transfers/requests/${requestId}`);
      syncTransferResponse(response.data);
      return response.data;
    },
    [syncTransferResponse]
  );

  const formatRequestDateTime = useCallback((value: string) => dayjs(value).format('DD MMM YYYY, hh:mm A'), []);

  const formatElapsed = useCallback(
    (value: string) => {
      const minutes = Math.max(0, dayjs(clockTick).diff(dayjs(value), 'minute'));
      const days = Math.floor(minutes / 1440);
      const hours = Math.floor((minutes % 1440) / 60);
      const remainingMinutes = minutes % 60;

      if (days > 0) {
        return `${days}d ${hours}h`;
      }
      if (hours > 0) {
        return `${hours}h ${remainingMinutes}m`;
      }
      return `${remainingMinutes}m`;
    },
    [clockTick]
  );

  const getDemandAgeMeta = useCallback(
    (value: string) => {
      const minutes = Math.max(0, dayjs(clockTick).diff(dayjs(value), 'minute'));

      if (minutes >= 60) {
        return { color: 'red', label: 'Overdue', minutes };
      }
      if (minutes >= 15) {
        return { color: 'orange', label: 'Attention', minutes };
      }
      return { color: 'blue', label: 'Fresh', minutes };
    },
    [clockTick]
  );

  const incomingDemandRequests = useMemo(
    () =>
      requests
        .filter((row) => row.toShopId === selectedShopId && row.status === 'REQUESTED')
        .sort((first, second) => dayjs(first.requestDate).valueOf() - dayjs(second.requestDate).valueOf()),
    [requests, selectedShopId]
  );

  const outgoingOpenRequests = useMemo(
    () =>
      requests
        .filter((row) =>
          row.fromShopId === selectedShopId && ['REQUESTED', 'APPROVED', 'DISPATCHED', 'RETURN_PENDING'].includes(row.status)
        )
        .sort((first, second) => dayjs(second.requestDate).valueOf() - dayjs(first.requestDate).valueOf()),
    [requests, selectedShopId]
  );

  const activeRequests = useMemo(
    () => requests.filter((row) => !['RECEIVED', 'REJECTED', 'CANCELLED'].includes(row.status)),
    [requests]
  );

  const completedRequests = useMemo(
    () => requests.filter((row) => ['RECEIVED', 'REJECTED', 'CANCELLED'].includes(row.status)),
    [requests]
  );
  const transferDeskSummary = useMemo(
    () => ({
      active: activeRequests.length,
      incomingReview: incomingDemandRequests.length,
      readyToReceive: activeRequests.filter((row) => row.fromShopId === selectedShopId && row.status === 'DISPATCHED').length,
      returnVerify: activeRequests.filter((row) => row.toShopId === selectedShopId && row.status === 'RETURN_PENDING').length
    }),
    [activeRequests, incomingDemandRequests, selectedShopId]
  );

  const pendingDemandSummary = useMemo(() => {
    const totalLines = incomingDemandRequests.reduce((sum, row) => sum + row.items.length, 0);
    const totalQty = incomingDemandRequests.reduce(
      (sum, row) => sum + row.items.reduce((itemSum, item) => itemSum + Number(item.quantityRequested), 0),
      0
    );
    const oldest = incomingDemandRequests[0];

    return {
      count: incomingDemandRequests.length,
      totalLines,
      totalQty,
      oldestAge: oldest ? formatElapsed(oldest.requestDate) : '0m'
    };
  }, [formatElapsed, incomingDemandRequests]);

  useEffect(() => {
    if (initialDemandCountRef.current === null) {
      initialDemandCountRef.current = incomingDemandRequests.length;
      return;
    }

    if (incomingDemandRequests.length > initialDemandCountRef.current) {
      const newestDemand = incomingDemandRequests[0];
      message.warning(
        `${incomingDemandRequests.length} transfer demand${incomingDemandRequests.length === 1 ? '' : 's'} waiting at ${
          shops.find((shop) => shop.id === selectedShopId)?.name ?? 'this shop'
        }${newestDemand ? `, latest ${newestDemand.requestNo}` : ''}`
      );
    }

    initialDemandCountRef.current = incomingDemandRequests.length;
  }, [incomingDemandRequests, selectedShopId, shops]);

  const confirmDuplicateDemandEntry = useCallback(
    (prompt: DuplicateDemandPrompt) =>
      new Promise<boolean>((resolve) => {
        if (duplicateDemandResolverRef.current) {
          duplicateDemandResolverRef.current(false);
        }
        duplicateDemandResolverRef.current = resolve;
        setDuplicateDemandPrompt(prompt);
      }),
    []
  );

  const resolveDuplicateDemandPrompt = useCallback(
    (value: boolean) => {
      const resolver = duplicateDemandResolverRef.current;
      const prompt = duplicateDemandPrompt;
      duplicateDemandResolverRef.current = null;
      setDuplicateDemandPrompt(null);

      if (!resolver || !prompt) {
        return;
      }

      if (!value) {
        resolver(false);
        return;
      }

      setItems((prev) =>
        prev.map((item) =>
          item.partId === prompt.part.id
            ? {
                ...item,
                quantityRequested: Number(item.quantityRequested) + Number(prompt.quantityToAdd),
                notes: prompt.notes?.trim() || item.notes
              }
            : item
        )
      );
      itemForm.resetFields();
      message.success('Existing demand item quantity increased');
      resolver(true);
    },
    [duplicateDemandPrompt, itemForm]
  );

  useEffect(() => {
    return () => {
      if (duplicateDemandResolverRef.current) {
        duplicateDemandResolverRef.current(false);
        duplicateDemandResolverRef.current = null;
      }
    };
  }, []);

  const addItem = async () => {
    let values: TransferItemDraft;
    try {
      values = await itemForm.validateFields();
    } catch {
      return;
    }

    const part = demandablePartById[values.partId];
    if (!part) {
      const detail = 'Select a valid supplying shop part';
      setRequestFormFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const quantityRequested = Number(values.quantityRequested);
    const existing = items.find((item) => item.partId === values.partId);
    if (existing) {
      const shouldAddMore = await confirmDuplicateDemandEntry({
        part,
        currentQuantity: Number(existing.quantityRequested),
        quantityToAdd: quantityRequested,
        notes: values.notes
      });
      if (!shouldAddMore) {
        message.info('Existing demand item kept unchanged');
      }
      itemForm.resetFields();
      return;
    }

    setItems((prev) => {
      return [
        ...prev,
        {
          partId: values.partId,
          quantityRequested,
          notes: values.notes
        }
      ];
    });

    itemForm.resetFields();
    setRequestFormFeedback(null);
  };

  const createRequest = async (values: any) => {
    let submitItems = items;

    if (isPushMode) {
      submitItems = pushSelectedKeys
        .map((partId) => ({ partId, quantityRequested: Math.max(1, pushQtyByPartId[partId] ?? 1) }))
        .filter((item) => item.quantityRequested > 0);
    }

    if (submitItems.length === 0) {
      const detail = isPushMode ? 'Select at least one part to push' : 'Add at least one demand item';
      setRequestFormFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    try {
      setRequestFormFeedback(null);
      const payload = isPushMode
        ? { fromShopId: values.fromShopId, toShopId: selectedShopId, notes: values.notes, items: submitItems }
        : { fromShopId: selectedShopId, toShopId: values.toShopId, notes: values.notes, items: submitItems };

      const response = await api.post<TransferRequest>('/transfers/requests', payload);
      message.success(isPushMode ? 'Supply push request created' : 'Inter-shop demand request created');
      syncTransferResponse(response.data);
      form.resetFields();
      form.setFieldsValue(isPushMode ? {} : { fromShopId: selectedShopId });
      setItems([]);
      setPushSelectedKeys([]);
      setPushQtyByPartId({});
      setRequestFormFeedback({ type: 'success', message: isPushMode ? 'Supply push created — approve and dispatch from this shop.' : 'Inter-shop demand request created successfully.' });
      setRequestCreateOpen(false);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create transfer request');
      setRequestFormFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const canReviewRequest = (row: TransferRequest) => selectedShopId === row.toShopId && row.status === 'REQUESTED';
  const canDispatchRequest = (row: TransferRequest) => selectedShopId === row.toShopId && row.status === 'APPROVED';
  const canReceiveRequest = (row: TransferRequest) => selectedShopId === row.fromShopId && row.status === 'DISPATCHED';
  const canVerifyReturnRequest = (row: TransferRequest) =>
    selectedShopId === row.toShopId &&
    row.status === 'RETURN_PENDING' &&
    row.items.some((item) => Number(item.quantityReturnPending) > 0);
  const canCancelRequest = (row: TransferRequest) =>
    selectedShopId === row.fromShopId && row.status === 'REQUESTED';

  const buildTransferActionMenuItems = (row: TransferRequest): MenuProps['items'] => [
    {
      key: 'print',
      label: 'Print Request'
    },
    {
      key: 'approve',
      label: 'Approve',
      disabled: !canReviewRequest(row)
    },
    {
      key: 'reject',
      label: 'Reject',
      danger: true,
      disabled: !canReviewRequest(row)
    },
    {
      key: 'dispatch',
      label: 'Dispatch',
      disabled: !canDispatchRequest(row)
    },
    {
      key: 'receive',
      label: 'Receive',
      disabled: !canReceiveRequest(row)
    },
    {
      key: 'verify-return',
      label: 'Verify Return',
      disabled: !canVerifyReturnRequest(row)
    },
    {
      key: 'cancel',
      label: 'Cancel',
      danger: true,
      disabled: !canCancelRequest(row)
    }
  ];

  const handleTransferActionMenuClick = (row: TransferRequest): MenuProps['onClick'] => ({ key }) => {
    switch (key) {
      case 'print':
        openPrintDocument(`/transfers/requests/${row.id}/print`);
        break;
      case 'approve':
        openApproveModal(row);
        break;
      case 'reject':
        void rejectRequest(row);
        break;
      case 'dispatch':
        openDispatchModal(row);
        break;
      case 'receive':
        openReceiveModal(row);
        break;
      case 'verify-return':
        openVerifyReturnModal(row);
        break;
      case 'cancel':
        void cancelRequest(row);
        break;
      default:
        break;
    }
  };

  const getNextStep = (row: TransferRequest): { text: string; targetShopId?: string } => {
    const pendingDispatch = row.items.reduce(
      (sum, item) => sum + Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched)),
      0
    );
    const pendingReceive = row.items.reduce(
      (sum, item) =>
        sum +
        Math.max(
          0,
          Number(item.quantityDispatched) -
            Number(item.quantityReceived) -
            Number(item.quantityReturned) -
            Number(item.quantityReturnPending)
        ),
      0
    );

    if (row.status === 'REQUESTED') {
      return {
        text: `Approve/Reject at ${row.toShop.code}`,
        targetShopId: row.toShopId
      };
    }

    if ((row.status === 'APPROVED' || row.status === 'DISPATCHED') && pendingDispatch > 0) {
      return {
        text: `Dispatch pending (${pendingDispatch}) at ${row.toShop.code}`,
        targetShopId: row.toShopId
      };
    }

    if ((row.status === 'APPROVED' || row.status === 'DISPATCHED') && pendingReceive > 0) {
      return {
        text: `Receive pending (${pendingReceive}) at ${row.fromShop.code}`,
        targetShopId: row.fromShopId
      };
    }

    if (row.status === 'RETURN_PENDING') {
      const pendingReturnVerification = row.items.reduce(
        (sum, item) => sum + Number(item.quantityReturnPending),
        0
      );
      return {
        text: `Verify returned qty (${pendingReturnVerification}) at ${row.toShop.code}`,
        targetShopId: row.toShopId
      };
    }

    if (row.status === 'RECEIVED') {
      return { text: 'Completed' };
    }

    if (row.status === 'REJECTED') {
      return { text: 'Rejected by Supplying Shop' };
    }

    if (row.status === 'CANCELLED') {
      return { text: 'Cancelled by requester' };
    }

    return { text: 'No pending action' };
  };

  const openApproveModal = (row: TransferRequest) => {
    if (!canReviewRequest(row)) {
      message.warning('Switch to the supplying shop to approve/reject this transfer request');
      return;
    }

    const defaults = row.items.reduce((acc, item) => {
      const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
      acc[item.partId] = Math.min(item.quantityRequested, availableQty);
      return acc;
    }, {} as Record<string, number>);

    setReviewModalFeedback(null);
    setReviewTarget(row);
    setReviewQtyByPart(defaults);
    setReviewNotes(row.notes ?? '');
    setReviewModalOpen(true);
  };

  const submitApproveRequest = async () => {
    if (!reviewTarget) {
      return;
    }
    try {
      setReviewModalFeedback(null);
      const approvalItems = reviewTarget.items.map((item) => {
        const requested = Number(item.quantityRequested);
        const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
        const quantityApproved = Number(reviewQtyByPart[item.partId] ?? 0);

        if (quantityApproved < 0 || quantityApproved > requested) {
          throw new Error(`Approved quantity for ${item.part.code} must be between 0 and ${requested}`);
        }

        if (quantityApproved > availableQty) {
          throw new Error(`Approved quantity for ${item.part.code} cannot exceed available stock ${availableQty}`);
        }

        return {
          partId: item.partId,
          quantityApproved
        };
      });

      const totalApproved = approvalItems.reduce((sum, item) => sum + Number(item.quantityApproved), 0);
      if (totalApproved <= 0) {
        throw new Error('Approve at least one quantity, or reject the request instead.');
      }

      setReviewSubmitting(true);
      const response = await api.patch<TransferRequest>(`/transfers/requests/${reviewTarget.id}/review`, {
        decision: 'APPROVE',
        notes: reviewNotes || undefined,
        items: approvalItems
      });
      message.success('Transfer request approved');
      setReviewModalFeedback({ type: 'success', message: 'Transfer request approved successfully.' });
      syncTransferResponse(response.data);
      await loadLocalShopParts();
      setReviewModalOpen(false);
      setReviewTarget(null);
      setReviewQtyByPart({});
      setReviewNotes('');
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to approve request');
      setReviewModalFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setReviewSubmitting(false);
    }
  };

  const rejectRequest = async (row: TransferRequest) => {
    if (!canReviewRequest(row)) {
      message.warning('Switch to the supplying shop to approve/reject this transfer request');
      return;
    }

    try {
      const response = await api.patch<TransferRequest>(`/transfers/requests/${row.id}/review`, {
        decision: 'REJECT',
        notes: `Rejected by ${shops.find((shop) => shop.id === selectedShopId)?.name ?? 'supplying shop'}`
      });
      message.success('Transfer request rejected');
      setPageFeedback({ type: 'success', message: `Transfer request ${row.requestNo} rejected.` });
      syncTransferResponse(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to reject request');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const openDispatchModal = (row: TransferRequest) => {
    if (!canDispatchRequest(row)) {
      message.warning('Switch to the supplying shop to dispatch this transfer request');
      return;
    }

    const defaults = row.items.reduce((acc, item) => {
      const remainingApproved = Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched));
      const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
      acc[item.partId] = Math.min(remainingApproved, availableQty);
      return acc;
    }, {} as Record<string, number>);

    setDispatchModalFeedback(null);
    setDispatchTarget(row);
    setDispatchQtyByPart(defaults);
    setDispatchNotes(row.notes ?? '');
    setDispatchModalOpen(true);
  };

  const submitDispatchRequest = async () => {
    if (!dispatchTarget) {
      return;
    }
    try {
      setDispatchModalFeedback(null);
      const dispatchItems = dispatchTarget.items
        .map((item) => {
          const remainingApproved = Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched));
          const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
          const quantityDispatched = Number(dispatchQtyByPart[item.partId] ?? 0);

          if (quantityDispatched < 0 || quantityDispatched > remainingApproved) {
            throw new Error(`Dispatch quantity for ${item.part.code} must be between 0 and ${remainingApproved}`);
          }

          if (quantityDispatched > availableQty) {
            throw new Error(`Dispatch quantity for ${item.part.code} cannot exceed available stock ${availableQty}`);
          }

          return {
            partId: item.partId,
            quantityDispatched
          };
        })
        .filter((item) => item.quantityDispatched > 0);

      if (dispatchItems.length === 0) {
        message.info('Enter at least one dispatch quantity greater than 0');
        return;
      }

      setDispatchSubmitting(true);
      const response = await api.post<TransferRequest>(`/transfers/requests/${dispatchTarget.id}/dispatch`, {
        items: dispatchItems,
        notes: dispatchNotes || undefined
      });
      message.success('Transfer items dispatched');
      setDispatchModalFeedback({ type: 'success', message: 'Transfer dispatched successfully.' });
      syncTransferResponse(response.data);
      setDispatchModalOpen(false);
      setDispatchTarget(null);
      setDispatchQtyByPart({});
      setDispatchNotes('');
      await loadLocalShopParts();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to dispatch transfer');
      setDispatchModalFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDispatchSubmitting(false);
    }
  };

  const openReceiveModal = (row: TransferRequest) => {
    if (!canReceiveRequest(row)) {
      message.warning('Switch to the requesting shop to receive this transfer request');
      return;
    }

    const receivableItems = getReceivableItems(row);
    const hasPendingReceive = receivableItems.length > 0;
    if (!hasPendingReceive) {
      message.info('No pending quantity to receive');
      return;
    }

    const defaultReceiveByPart = receivableItems.reduce((acc, item) => {
      acc[item.partId] = 0;
      return acc;
    }, {} as Record<string, number>);

    const defaultReturnByPart = receivableItems.reduce((acc, item) => {
      acc[item.partId] = 0;
      return acc;
    }, {} as Record<string, number>);

    setReceiveTarget(row);
    setReceiveQtyByPart(defaultReceiveByPart);
    setReturnQtyByPart(defaultReturnByPart);
    setReceiveNotes(row.notes ?? '');
    setConfirmReceiveChecked(false);
    setReceiveModalFeedback(null);
    setReceiveModalOpen(true);
  };

  const submitReceiveRequest = async () => {
    if (!receiveTarget) {
      return;
    }
    try {
      setReceiveModalFeedback(null);
      setReceiveSubmitting(true);

      const latestTarget = await loadSingleRequest(receiveTarget.id);
      setReceiveTarget(latestTarget);

      if (latestTarget.status !== 'DISPATCHED') {
        if (latestTarget.status === 'RETURN_PENDING') {
          throw new Error(
            `This transfer is already waiting for supplier return verification at ${latestTarget.toShop.code}. Open the same transfer there and use Verify Return.`
          );
        }
        if (latestTarget.status === 'RECEIVED') {
          throw new Error('This transfer is already completed.');
        }
        throw new Error(`This transfer is no longer receivable. Current status: ${latestTarget.status}.`);
      }

      const receiveItems = getReceivableItems(latestTarget)
        .map((item) => {
          const pendingQty = getPendingQty(item);
          const quantityReceived = Number(receiveQtyByPart[item.partId] ?? 0);
          const quantityReturned = Number(returnQtyByPart[item.partId] ?? 0);

          if (quantityReceived < 0 || quantityReturned < 0) {
            throw new Error(`Invalid receive/return quantity for ${item.part.code}`);
          }
          if (quantityReceived + quantityReturned > pendingQty) {
            throw new Error(
              `Receive + return exceeds pending qty (${pendingQty}) for ${item.part.code}`
            );
          }

          return {
            partId: item.partId,
            quantityReceived,
            quantityReturned
          };
        })
        .filter((item): item is { partId: string; quantityReceived: number; quantityReturned: number } => {
          if (!item) {
            return false;
          }
          return item.quantityReceived > 0 || item.quantityReturned > 0;
        });

      if (receiveItems.length === 0) {
        const infoMessage = 'Enter confirmed received qty or short / return qty before confirmation';
        setReceiveModalFeedback({ type: 'info', message: infoMessage });
        message.info(infoMessage);
        return;
      }

      const response = await api.post<TransferRequest>(`/transfers/requests/${receiveTarget.id}/receive`, {
        items: receiveItems,
        notes: receiveNotes || undefined
      });
      const hasReturnedQty = receiveItems.some((item) => Number(item.quantityReturned) > 0);
      message.success(
        hasReturnedQty
          ? 'Receive confirmation saved. Returned qty is now waiting for supplier verification on the same transfer.'
          : 'Receive confirmation saved and inventory updated'
      );
      syncTransferResponse(response.data);
      await loadRequests();
      setReceiveModalOpen(false);
      setReceiveTarget(null);
      setReceiveQtyByPart({});
      setReturnQtyByPart({});
      setReceiveNotes('');
      setConfirmReceiveChecked(false);
      setReceiveModalFeedback(null);
      await loadLocalShopParts();
    } catch (error: any) {
      const detail = getApiErrorMessage(error, 'Failed to receive transfer');
      setReceiveModalFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setReceiveSubmitting(false);
    }
  };

  const openVerifyReturnModal = (row: TransferRequest) => {
    if (!canVerifyReturnRequest(row)) {
      message.warning('Switch to the supplying shop to verify returned quantity for this transfer');
      return;
    }

      const pendingReturnItems = getReturnVerifiableItems(row);
      if (pendingReturnItems.length === 0) {
        message.info('No returned quantity is waiting for supplier verification');
        return;
    }

    const defaults = pendingReturnItems.reduce((acc, item) => {
      acc[item.partId] = 0;
      return acc;
    }, {} as Record<string, number>);

    setVerifyReturnTarget(row);
    setVerifyReturnQtyByPart(defaults);
    setVerifyReturnNotes(row.notes ?? '');
    setConfirmVerifyReturnChecked(false);
    setVerifyReturnModalFeedback(null);
    setVerifyReturnModalOpen(true);
  };

  const submitVerifyReturnRequest = async () => {
    if (!verifyReturnTarget) {
      return;
    }
    try {
      setVerifyReturnModalFeedback(null);
      setVerifyReturnSubmitting(true);

      const latestTarget = await loadSingleRequest(verifyReturnTarget.id);
      setVerifyReturnTarget(latestTarget);

      if (latestTarget.status !== 'RETURN_PENDING') {
        if (latestTarget.status === 'RECEIVED') {
          throw new Error('This transfer is already completed.');
        }
        if (latestTarget.status === 'DISPATCHED') {
          throw new Error(
            `This transfer no longer has pending supplier return verification. Current status: ${latestTarget.status}.`
          );
        }
        throw new Error(`This transfer is no longer waiting for supplier verification. Current status: ${latestTarget.status}.`);
      }

      const verifyItems = getReturnVerifiableItems(latestTarget)
        .map((item) => {
          const pendingReturnQty = getPendingReturnVerificationQty(item);
          const quantityReturned = Number(verifyReturnQtyByPart[item.partId] ?? 0);

          if (quantityReturned < 0) {
            throw new Error(`Invalid supplier verification quantity for ${item.part.code}`);
          }
          if (quantityReturned > pendingReturnQty) {
            throw new Error(
              `Supplier verification for ${item.part.code} cannot exceed pending returned qty (${pendingReturnQty})`
            );
          }

          return {
            partId: item.partId,
            quantityReturned
          };
        })
        .filter((item): item is { partId: string; quantityReturned: number } => {
          if (!item) {
            return false;
          }
          return item.quantityReturned > 0;
        });

      if (verifyItems.length === 0) {
        const infoMessage = 'Enter supplier verified return qty before confirmation';
        setVerifyReturnModalFeedback({ type: 'info', message: infoMessage });
        message.info(infoMessage);
        return;
      }

      const response = await api.post<TransferRequest>(`/transfers/requests/${verifyReturnTarget.id}/verify-return`, {
        items: verifyItems,
        notes: verifyReturnNotes || undefined
      });
      message.success('Returned quantity verified by supplying shop');
      syncTransferResponse(response.data);
      await loadRequests();
      setVerifyReturnModalOpen(false);
      setVerifyReturnTarget(null);
      setVerifyReturnQtyByPart({});
      setVerifyReturnNotes('');
      setConfirmVerifyReturnChecked(false);
      setVerifyReturnModalFeedback(null);
      await loadLocalShopParts();
    } catch (error: any) {
      const detail = getApiErrorMessage(error, 'Failed to verify returned quantity');
      setVerifyReturnModalFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setVerifyReturnSubmitting(false);
    }
  };

  const cancelRequest = async (row: TransferRequest) => {
    if (!canCancelRequest(row)) {
      message.warning('Only requesting shop can cancel this transfer');
      return;
    }

    try {
      const response = await api.patch<TransferRequest>(`/transfers/requests/${row.id}/cancel`, {
        notes: 'Cancelled from transfer dashboard'
      });
      message.success('Transfer request cancelled');
      setPageFeedback({ type: 'success', message: `Transfer request ${row.requestNo} cancelled.` });
      syncTransferResponse(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to cancel request');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const expandedTransferRowRender = (row: TransferRequest) => (
    <Table
      rowKey="id"
      size="small"
      pagination={false}
      dataSource={row.items}
      columns={[
        { title: 'Part Code', render: (_: unknown, item: TransferRequestItem) => item.part.code },
        { title: 'Part Name', render: (_: unknown, item: TransferRequestItem) => item.part.name },
        { title: 'Requested', dataIndex: 'quantityRequested' },
        { title: 'Approved', dataIndex: 'quantityApproved' },
        { title: 'Dispatched', dataIndex: 'quantityDispatched' },
        { title: 'Received', dataIndex: 'quantityReceived' },
        { title: 'Return Pending', dataIndex: 'quantityReturnPending' },
        { title: 'Returned', dataIndex: 'quantityReturned' },
        {
          title: 'Still Open',
          render: (_: unknown, item: TransferRequestItem) => getPendingQty(item)
        },
        {
          title: 'Available @ Supplying Shop',
          render: (_: unknown, item: TransferRequestItem) =>
            row.toShopId === selectedShopId ? selectedShopStockByCode[item.part.code] ?? 0 : 'Switch to Supplying Shop'
        }
      ]}
    />
  );

  const renderDemandablePartOption = useCallback(
    (option: { data?: { part?: InventoryPart; label?: string } }) => {
      const part = option.data?.part;
      if (!part) {
        return option.data?.label ?? null;
      }

      return (
        <div className="transfer-part-option">
          <div className="transfer-part-option__header">
            <Typography.Text strong className="transfer-part-option__code">
              {part.code}
            </Typography.Text>
            <Typography.Text className="transfer-part-option__name">{part.name}</Typography.Text>
          </div>
          <div className="transfer-part-option__meta">
            <span className="transfer-part-option__pill transfer-part-option__pill--supply">
              Supply Available {Number(part.availableQuantity ?? 0)}
            </span>
            <span className="transfer-part-option__pill">Your Shop Available {selectedShopStockByCode[part.code] ?? 0}</span>
          </div>
        </div>
      );
    },
    [selectedShopStockByCode]
  );

  const transferRequestColumns = [
    { title: 'Request No', dataIndex: 'requestNo', width: 140 },
    {
      title: 'Requesting Shop',
      width: 220,
      render: (_: unknown, row: TransferRequest) => `${row.fromShop.code} - ${row.fromShop.name}`
    },
    {
      title: 'Supplying Shop',
      width: 220,
      render: (_: unknown, row: TransferRequest) => `${row.toShop.code} - ${row.toShop.name}`
    },
    {
      title: 'Status',
      width: 140,
      render: (_: unknown, row: TransferRequest) => {
        const colorMap: Record<string, string> = {
          REQUESTED: 'gold',
          APPROVED: 'blue',
          REJECTED: 'red',
          DISPATCHED: 'purple',
          RETURN_PENDING: 'orange',
          RECEIVED: 'green',
          CANCELLED: 'default'
        };
        return <Tag color={colorMap[row.status] || 'default'}>{row.status}</Tag>;
      }
    },
    {
      title: 'Requested At',
      width: 170,
      render: (_: unknown, row: TransferRequest) => (
        <Space direction="vertical" size={0}>
          <Typography.Text>{formatRequestDateTime(row.requestDate)}</Typography.Text>
          <Typography.Text type="secondary">{formatElapsed(row.requestDate)} ago</Typography.Text>
        </Space>
      )
    },
    {
      title: 'Attention Timer',
      width: 150,
      className: 'transfer-requests-table__attention-timer',
      render: (_: unknown, row: TransferRequest) => {
        if (row.status === 'REQUESTED') {
          const ageMeta = getDemandAgeMeta(row.requestDate);
          return (
            <Tag color={ageMeta.color} icon={<ClockCircleOutlined />}>
              {formatElapsed(row.requestDate)}
            </Tag>
          );
        }

        if (row.status === 'RETURN_PENDING') {
          return <Tag color="orange">Supplier Verify</Tag>;
        }

        return <Typography.Text type="secondary">Handled</Typography.Text>;
      }
    },
    {
      title: 'Next Step',
      width: 220,
      className: 'transfer-requests-table__next-step',
      render: (_: unknown, row: TransferRequest) => {
        const next = getNextStep(row);
        return (
          <Space direction="vertical" size={2}>
            <Typography.Text>{next.text}</Typography.Text>
            {next.targetShopId && next.targetShopId !== selectedShopId ? (
              userCanSwitchToTargetShop(next.targetShopId) ? (
                <Button size="small" type="link" onClick={() => setSelectedShopId(next.targetShopId!)}>
                  Switch to {shopLabelById[next.targetShopId] ?? 'shop'}
                </Button>
              ) : (
                <Typography.Text type="secondary">
                  Login at {shopLabelById[next.targetShopId] ?? 'target shop'}
                </Typography.Text>
              )
            ) : null}
          </Space>
        );
      }
    },
    {
      title: 'Actions',
      width: 120,
      render: (_: unknown, row: TransferRequest) => (
        <Dropdown menu={{ items: buildTransferActionMenuItems(row), onClick: handleTransferActionMenuClick(row) }}>
          <Button size="small">Actions</Button>
        </Dropdown>
      )
    }
  ];

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            Interlinked Shop Requests & Internal Demands
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            Approve and dispatch from the supplying shop. Receive from the requesting shop. If any returned qty is entered, the supplying shop verifies it on the same transfer before completion.
          </Typography.Paragraph>
        </div>
        <Button type="primary" onClick={() => setRequestCreateOpen(true)}>
          New Internal Demand
        </Button>
      </div>
      {pageFeedback ? (
        <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} />
      ) : null}

      <Row gutter={16}>
        <Col span={24}>
          <Card
            title="Inter-Shop Transfer Requests"
            extra={
              <Space wrap>
                <Input.Search
                  allowClear
                  placeholder="Search request, shop, part, notes..."
                  value={transferSearch}
                  onChange={(event) => setTransferSearch(event.target.value)}
                  style={{ width: 320 }}
                />
                <Button onClick={() => void loadRequests(transferSearch)}>Refresh</Button>
              </Space>
            }
          >
            {incomingDemandRequests.length > 0 ? (
              <div className="transfer-attention-board">
                <div className="transfer-attention-board__header">
                  <div>
                    <Typography.Title level={5} style={{ margin: 0 }}>
                      Incoming Demands Needing Review
                    </Typography.Title>
                    <Typography.Text type="secondary">
                      Review these requests from your supplying shop desk before they age out of the daily workflow.
                    </Typography.Text>
                  </div>
                  <Tag color="red" className="transfer-attention-board__count">
                    {pendingDemandSummary.count} Waiting
                  </Tag>
                </div>

                <div className="transfer-attention-board__stats">
                  <div className="transfer-attention-stat">
                    <span className="transfer-attention-stat__label">Unattended Demands</span>
                    <strong>{pendingDemandSummary.count}</strong>
                  </div>
                  <div className="transfer-attention-stat">
                    <span className="transfer-attention-stat__label">Requested Lines</span>
                    <strong>{pendingDemandSummary.totalLines}</strong>
                  </div>
                  <div className="transfer-attention-stat">
                    <span className="transfer-attention-stat__label">Requested Qty</span>
                    <strong>{pendingDemandSummary.totalQty}</strong>
                  </div>
                  <div className="transfer-attention-stat">
                    <span className="transfer-attention-stat__label">Oldest Waiting</span>
                    <strong>{pendingDemandSummary.oldestAge}</strong>
                  </div>
                </div>

                <div className="transfer-attention-board__list">
                  {incomingDemandRequests.slice(0, 4).map((row) => {
                    const ageMeta = getDemandAgeMeta(row.requestDate);
                    const requestedQty = row.items.reduce((sum, item) => sum + Number(item.quantityRequested), 0);
                    return (
                      <div key={row.id} className="transfer-attention-item">
                        <div className="transfer-attention-item__main">
                          <div className="transfer-attention-item__request">
                            <InboxOutlined />
                            <span>{row.requestNo}</span>
                          </div>
                          <Typography.Text strong>
                            {row.fromShop.code} requested {requestedQty} qty across {row.items.length} item{row.items.length === 1 ? '' : 's'}
                          </Typography.Text>
                          <Typography.Text type="secondary">
                            Requested on {formatRequestDateTime(row.requestDate)}
                          </Typography.Text>
                        </div>
                        <div className="transfer-attention-item__meta">
                          <Tag color={ageMeta.color} icon={<ClockCircleOutlined />}>
                            {ageMeta.label}: {formatElapsed(row.requestDate)}
                          </Tag>
                          <Button size="small" onClick={() => openApproveModal(row)}>
                            Review Now
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : outgoingOpenRequests.length > 0 ? (
              <Alert
                style={{ marginBottom: 16 }}
                type="info"
                showIcon
                message={`${outgoingOpenRequests.length} open transfer demand${outgoingOpenRequests.length === 1 ? '' : 's'} in progress`}
                description={`You have ${outgoingOpenRequests.filter((row) => row.status === 'REQUESTED').length} waiting for supplier review and ${
                  outgoingOpenRequests.filter((row) => row.status === 'DISPATCHED').length
                } ready to receive.`}
              />
            ) : null}
            <div className="transfer-summary-strip">
              <div className="transfer-summary-strip__item">
                <span>Active Requests</span>
                <strong>{transferDeskSummary.active}</strong>
              </div>
              <div className="transfer-summary-strip__item">
                <span>Incoming Review</span>
                <strong>{transferDeskSummary.incomingReview}</strong>
              </div>
              <div className="transfer-summary-strip__item">
                <span>Ready to Receive</span>
                <strong>{transferDeskSummary.readyToReceive}</strong>
              </div>
              <div className="transfer-summary-strip__item">
                <span>Return Verify</span>
                <strong>{transferDeskSummary.returnVerify}</strong>
              </div>
            </div>
            <Table
              className="transfer-requests-table"
              rowKey="id"
              dataSource={activeRequests}
              virtual
              scroll={{ x: 'max-content', y: 520 }}
              rowClassName={(row) =>
                row.toShopId === selectedShopId && row.status === 'REQUESTED' ? 'transfer-row--attention' : ''
              }
              expandable={{ expandedRowRender: expandedTransferRowRender }}
              columns={transferRequestColumns}
            />
          </Card>

          <Card title="Completed Transfer Requests" style={{ marginTop: 16 }}>
            <Table
              className="transfer-requests-table"
              rowKey="id"
              dataSource={completedRequests}
              virtual
              scroll={{ x: 'max-content', y: 420 }}
              expandable={{ expandedRowRender: expandedTransferRowRender }}
              columns={transferRequestColumns}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        open={requestCreateOpen}
        title={isPushMode ? 'Push Parts to Another Shop' : 'Create Internal Demand Request'}
        footer={null}
        width={860}
        onCancel={() => { setRequestCreateOpen(false); setIsPushMode(false); setPushSelectedKeys([]); setPushQtyByPartId({}); }}
        destroyOnClose={false}
      >
        <Form form={form} layout="vertical" onFinish={createRequest}>
          {requestFormFeedback ? (
            <Alert style={{ marginBottom: 12 }} type={requestFormFeedback.type} showIcon message={requestFormFeedback.message} />
          ) : null}

          <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
            <Button
              type={!isPushMode ? 'primary' : 'default'}
              onClick={() => { setIsPushMode(false); setItems([]); setPushSelectedKeys([]); setPushQtyByPartId({}); itemForm.resetFields(); form.setFieldsValue({ fromShopId: selectedShopId, toShopId: undefined }); }}
            >
              Demand from Supplier
            </Button>
            <Button
              type={isPushMode ? 'primary' : 'default'}
              onClick={() => { setIsPushMode(true); setItems([]); setPushSelectedKeys([]); setPushQtyByPartId({}); itemForm.resetFields(); form.setFieldsValue({ fromShopId: undefined, toShopId: selectedShopId }); }}
            >
              Push from This Shop
            </Button>
          </div>

          {isPushMode ? (
            <>
              <Form.Item label="Supplying Shop (This Shop)" style={{ marginBottom: 8 }}>
                <Select disabled value={selectedShopId} options={requestingShopOptions} />
              </Form.Item>
              <Form.Item name="fromShopId" label="Destination Shop (Receives Parts)" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select shop to push parts to..."
                  options={requestingShopOptions.filter((shop) => shop.value !== selectedShopId)}
                />
              </Form.Item>
            </>
          ) : (
            <>
              <Form.Item name="fromShopId" label="Requesting Shop" rules={[{ required: true }]}>
                <Select showSearch optionFilterProp="label" options={requestingShopOptions} disabled />
              </Form.Item>
              <Form.Item name="toShopId" label="Supplying Shop" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={requestingShopOptions.filter((shop) => shop.value !== form.getFieldValue('fromShopId'))}
                />
              </Form.Item>
            </>
          )}

          <Form.Item name="notes" label="Request Notes">
            <Input.TextArea rows={3} />
          </Form.Item>

          {isPushMode ? (
            <Card
              size="small"
              title={`Parts to Push (${pushSelectedKeys.length} selected)`}
              extra={
                demandableParts.length > 0 ? (
                  <Space>
                    <Button
                      size="small"
                      onClick={() => {
                        setPushSelectedKeys(demandableParts.map((p) => p.id));
                      }}
                    >
                      Select All
                    </Button>
                    <Button
                      size="small"
                      onClick={() => setPushSelectedKeys([])}
                      disabled={pushSelectedKeys.length === 0}
                    >
                      Deselect All
                    </Button>
                  </Space>
                ) : null
              }
            >
              {!selectedDestinationShopId || selectedDestinationShopId === selectedShopId ? (
                <Typography.Text type="secondary">Select a destination shop above to load available parts.</Typography.Text>
              ) : demandableParts.length === 0 ? (
                <Typography.Text type="secondary">No parts available to push to this shop.</Typography.Text>
              ) : (
                <Table
                  size="small"
                  rowKey={(row) => row.id}
                  pagination={{ pageSize: 8, showSizeChanger: false, size: 'small' }}
                  dataSource={demandableParts}
                  rowSelection={{
                    type: 'checkbox',
                    selectedRowKeys: pushSelectedKeys,
                    onChange: (keys) => setPushSelectedKeys(keys as string[])
                  }}
                  columns={[
                    {
                      title: 'Code',
                      dataIndex: 'code',
                      width: 110
                    },
                    {
                      title: 'Part Name',
                      dataIndex: 'name'
                    },
                    {
                      title: 'Avail @ This Shop',
                      width: 130,
                      align: 'right' as const,
                      render: (_: unknown, row: InventoryPart) => Number(row.availableQuantity ?? 0)
                    },
                    {
                      title: 'Push Qty',
                      width: 110,
                      render: (_: unknown, row: InventoryPart) => (
                        <InputNumber
                          min={1}
                          max={Number(row.availableQuantity ?? 9999) || 9999}
                          size="small"
                          style={{ width: '100%' }}
                          value={pushQtyByPartId[row.id] ?? Math.max(1, Number(row.availableQuantity ?? 1))}
                          onChange={(v) =>
                            setPushQtyByPartId((prev) => ({ ...prev, [row.id]: Number(v ?? 1) }))
                          }
                        />
                      )
                    }
                  ]}
                />
              )}
            </Card>
          ) : (
            <>
              <Card size="small" title="Demand Items">
                <Form form={itemForm} layout="vertical">
                  <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      placeholder="Search Main Store / supplying shop part..."
                      optionRender={renderDemandablePartOption}
                      filterOption={(input, option) =>
                        matchesOptionSearch(option as { searchText?: string; data?: { searchText?: string } } | undefined, input)
                      }
                      options={demandablePartOptions}
                      popupClassName="transfer-part-select-dropdown"
                      popupMatchSelectWidth={620}
                    />
                  </Form.Item>
                  {selectedDemandPart ? (
                    <div className="transfer-part-selected-card">
                      <div className="transfer-part-selected-card__title">
                        <Typography.Text strong>{selectedDemandPart.code}</Typography.Text>
                        <Typography.Text>{selectedDemandPart.name}</Typography.Text>
                      </div>
                      <Space wrap size={8}>
                        <Tag color="green">Supply Available {Number(selectedDemandPart.availableQuantity ?? 0)}</Tag>
                        <Tag color="blue">Your Shop Available {selectedShopStockByCode[selectedDemandPart.code] ?? 0}</Tag>
                      </Space>
                    </div>
                  ) : null}
                  <Form.Item name="quantityRequested" label="Demand Qty" rules={[{ required: true }]}>
                    <InputNumber min={1} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="notes" label="Item Notes">
                    <Input />
                  </Form.Item>
                  <Button onClick={addItem} block>
                    Add Demand Item
                  </Button>
                </Form>
              </Card>

              <Table
                style={{ marginTop: 12 }}
                size="small"
                rowKey={(row) => row.partId}
                pagination={false}
                dataSource={items}
                columns={[
                  {
                    title: 'Part',
                    render: (_, row) => {
                      const part = demandablePartById[row.partId];
                      return part ? `${part.code} - ${part.name}` : row.partId;
                    }
                  },
                  {
                    title: 'Current @ Your Shop',
                    render: (_, row) => {
                      const part = demandablePartById[row.partId];
                      if (!part) return '-';
                      return selectedShopStockByCode[part.code] ?? 0;
                    }
                  },
                  {
                    title: 'Available @ Supply',
                    render: (_, row) => {
                      const part = demandablePartById[row.partId];
                      if (!part) return '-';
                      return Number(part.availableQuantity ?? 0);
                    }
                  },
                  { title: 'Qty', dataIndex: 'quantityRequested' },
                  {
                    title: 'Action',
                    render: (_, row) => (
                      <Button danger onClick={() => setItems((prev) => prev.filter((item) => item.partId !== row.partId))}>
                        Remove
                      </Button>
                    )
                  }
                ]}
              />
            </>
          )}

          <Button style={{ marginTop: 12 }} htmlType="submit" type="primary" block>
            {isPushMode ? `Push ${pushSelectedKeys.length} Part${pushSelectedKeys.length === 1 ? '' : 's'} to Shop` : 'Create Request'}
          </Button>
        </Form>
      </Modal>

      <Modal
        open={reviewModalOpen}
        title={reviewTarget ? `Approve Transfer ${reviewTarget.requestNo}` : 'Approve Transfer'}
        okText="Approve"
        confirmLoading={reviewSubmitting}
        onOk={submitApproveRequest}
        onCancel={() => {
          setReviewModalOpen(false);
          setReviewTarget(null);
          setReviewQtyByPart({});
          setReviewNotes('');
          setReviewModalFeedback(null);
        }}
      >
        {reviewTarget ? (
          <>
            {reviewModalFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={reviewModalFeedback.type} showIcon message={reviewModalFeedback.message} />
            ) : null}
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              Available qty is from current supplying shop inventory. You can approve any quantity up to requested qty.
            </Typography.Paragraph>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={reviewTarget.items}
              columns={[
                { title: 'Part', render: (_: unknown, item: TransferRequestItem) => `${item.part.code} - ${item.part.name}` },
                { title: 'Requested', dataIndex: 'quantityRequested', width: 90 },
                {
                  title: 'Available',
                  width: 90,
                  render: (_: unknown, item: TransferRequestItem) => selectedShopStockByCode[item.part.code] ?? 0
                },
                {
                  title: 'Approve Qty',
                  width: 120,
                  render: (_: unknown, item: TransferRequestItem) => {
                    const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
                    const maxAllowed = Math.min(Number(item.quantityRequested), availableQty);
                    return (
                      <InputNumber
                        min={0}
                        max={maxAllowed}
                        value={reviewQtyByPart[item.partId] ?? 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setReviewQtyByPart((prev) => ({
                            ...prev,
                            [item.partId]: Number(value ?? 0)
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
              value={reviewNotes}
              placeholder="Approval notes"
              onChange={(event) => setReviewNotes(event.target.value)}
              style={{ marginTop: 12 }}
            />
          </>
        ) : null}
      </Modal>

      <Modal
        open={dispatchModalOpen}
        title={dispatchTarget ? `Dispatch Transfer ${dispatchTarget.requestNo}` : 'Dispatch Transfer'}
        okText="Dispatch"
        confirmLoading={dispatchSubmitting}
        onOk={submitDispatchRequest}
        onCancel={() => {
          setDispatchModalOpen(false);
          setDispatchTarget(null);
          setDispatchQtyByPart({});
          setDispatchNotes('');
          setDispatchModalFeedback(null);
        }}
      >
        {dispatchTarget ? (
          <>
            {dispatchModalFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={dispatchModalFeedback.type} showIcon message={dispatchModalFeedback.message} />
            ) : null}
            <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
              Dispatch any quantity up to approved pending qty and current stock availability.
            </Typography.Paragraph>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={dispatchTarget.items}
              columns={[
                { title: 'Part', render: (_: unknown, item: TransferRequestItem) => `${item.part.code} - ${item.part.name}` },
                {
                  title: 'Approved Pending',
                  width: 120,
                  render: (_: unknown, item: TransferRequestItem) =>
                    Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched))
                },
                {
                  title: 'Available',
                  width: 90,
                  render: (_: unknown, item: TransferRequestItem) => selectedShopStockByCode[item.part.code] ?? 0
                },
                {
                  title: 'Dispatch Qty',
                  width: 120,
                  render: (_: unknown, item: TransferRequestItem) => {
                    const pendingApproved = Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched));
                    const availableQty = selectedShopStockByCode[item.part.code] ?? 0;
                    const maxAllowed = Math.min(pendingApproved, availableQty);

                    return (
                      <InputNumber
                        min={0}
                        max={maxAllowed}
                        value={dispatchQtyByPart[item.partId] ?? 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setDispatchQtyByPart((prev) => ({
                            ...prev,
                            [item.partId]: Number(value ?? 0)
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
              value={dispatchNotes}
              placeholder="Dispatch notes"
              onChange={(event) => setDispatchNotes(event.target.value)}
              style={{ marginTop: 12 }}
            />
          </>
        ) : null}
      </Modal>

      <Modal
        open={receiveModalOpen}
        title={receiveTarget ? `Receive Confirmation ${receiveTarget.requestNo}` : 'Receive Confirmation'}
        width={920}
        className="transfer-receive-modal"
        okText="Confirm Receive"
        okButtonProps={{ disabled: !confirmReceiveChecked }}
        confirmLoading={receiveSubmitting}
        onOk={submitReceiveRequest}
        onCancel={() => {
          setReceiveModalOpen(false);
          setReceiveTarget(null);
          setReceiveQtyByPart({});
          setReturnQtyByPart({});
          setReceiveNotes('');
          setConfirmReceiveChecked(false);
          setReceiveModalFeedback(null);
        }}
      >
        {receiveTarget ? (
          <>
            {receiveModalFeedback ? (
              <Alert
                style={{ marginBottom: 12 }}
                type={receiveModalFeedback.type}
                showIcon
                message={receiveModalFeedback.message}
              />
            ) : null}
            <div className="transfer-receive-modal__summary">
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Requesting Shop</span>
                <strong>{receiveTarget.fromShop.code} - {receiveTarget.fromShop.name}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Supplying Shop</span>
                <strong>{receiveTarget.toShop.code} - {receiveTarget.toShop.name}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Pending Lines</span>
                <strong>{getReceivableItems(receiveTarget).length}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Waiting Since</span>
                <strong>{formatElapsed(receiveTarget.requestDate)}</strong>
              </div>
            </div>
            <Typography.Paragraph type="secondary" className="transfer-receive-modal__hint">
              All values start at 0. Confirm only the quantity physically received into stock for this step, and enter any short or returned quantity separately.
            </Typography.Paragraph>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={getReceivableItems(receiveTarget)}
              scroll={{ x: 780 }}
              columns={[
                {
                  title: 'Part',
                  width: 280,
                  render: (_: unknown, item: TransferRequestItem) => (
                    <div className="transfer-receive-modal__part">
                      <Typography.Text strong>{item.part.code}</Typography.Text>
                      <Typography.Text type="secondary">{item.part.name}</Typography.Text>
                    </div>
                  )
                },
                { title: 'Dispatched', dataIndex: 'quantityDispatched', width: 90 },
                { title: 'Received', dataIndex: 'quantityReceived', width: 80 },
                { title: 'Returned', dataIndex: 'quantityReturned', width: 80 },
                {
                  title: 'Pending',
                  width: 80,
                  render: (_: unknown, item: TransferRequestItem) => getPendingQty(item)
                },
                {
                  title: 'Confirm Received Qty',
                  width: 110,
                  render: (_: unknown, item: TransferRequestItem) => {
                    const pendingQty = getPendingQty(item);
                    const currentReturn = Number(returnQtyByPart[item.partId] ?? 0);
                    const maxReceive = Math.max(0, pendingQty - currentReturn);

                    return (
                      <InputNumber
                        min={0}
                        max={maxReceive}
                        value={receiveQtyByPart[item.partId] ?? 0}
                        disabled={maxReceive <= 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setReceiveQtyByPart((prev) => ({
                            ...prev,
                            [item.partId]: Math.max(0, Math.min(Number(value ?? 0), maxReceive))
                          }))
                        }
                      />
                    );
                  }
                },
                {
                  title: 'Short / Return Qty',
                  width: 118,
                  render: (_: unknown, item: TransferRequestItem) => {
                    const pendingQty = getPendingQty(item);
                    const currentReceive = Number(receiveQtyByPart[item.partId] ?? 0);
                    const maxReturn = Math.max(0, pendingQty - currentReceive);

                    return (
                      <InputNumber
                        min={0}
                        max={maxReturn}
                        value={returnQtyByPart[item.partId] ?? 0}
                        disabled={maxReturn <= 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setReturnQtyByPart((prev) => ({
                            ...prev,
                            [item.partId]: Math.max(0, Math.min(Number(value ?? 0), maxReturn))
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
              value={receiveNotes}
              placeholder="Receiving notes, shortage notes, or return notes"
              onChange={(event) => setReceiveNotes(event.target.value)}
              className="transfer-receive-modal__notes"
            />
            <Checkbox
              checked={confirmReceiveChecked}
              onChange={(event) => setConfirmReceiveChecked(event.target.checked)}
              className="transfer-receive-modal__confirm"
            >
              I have verified the confirmed received quantity and any short / return quantity for all items.
            </Checkbox>
          </>
        ) : null}
      </Modal>

      <Modal
        open={verifyReturnModalOpen}
        title={verifyReturnTarget ? `Supplier Return Verification ${verifyReturnTarget.requestNo}` : 'Supplier Return Verification'}
        width={900}
        className="transfer-receive-modal"
        okText="Verify Return"
        okButtonProps={{ disabled: !confirmVerifyReturnChecked }}
        confirmLoading={verifyReturnSubmitting}
        onOk={submitVerifyReturnRequest}
        onCancel={() => {
          setVerifyReturnModalOpen(false);
          setVerifyReturnTarget(null);
          setVerifyReturnQtyByPart({});
          setVerifyReturnNotes('');
          setConfirmVerifyReturnChecked(false);
          setVerifyReturnModalFeedback(null);
        }}
      >
        {verifyReturnTarget ? (
          <>
            {verifyReturnModalFeedback ? (
              <Alert
                style={{ marginBottom: 12 }}
                type={verifyReturnModalFeedback.type}
                showIcon
                message={verifyReturnModalFeedback.message}
              />
            ) : null}
            <div className="transfer-receive-modal__summary">
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Supplier Shop</span>
                <strong>{verifyReturnTarget.toShop.code} - {verifyReturnTarget.toShop.name}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Requesting Shop</span>
                <strong>{verifyReturnTarget.fromShop.code} - {verifyReturnTarget.fromShop.name}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Pending Return Lines</span>
                <strong>{getReturnVerifiableItems(verifyReturnTarget).length}</strong>
              </div>
              <div className="transfer-receive-modal__summary-item">
                <span className="transfer-receive-modal__summary-label">Verification Status</span>
                <strong>Waiting on Supplier</strong>
              </div>
            </div>
            <Typography.Paragraph type="secondary" className="transfer-receive-modal__hint">
              Verify the actual returned quantity received back by the supplying shop on this same transfer ID. Values start at 0 to avoid accidental confirmation.
            </Typography.Paragraph>
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={getReturnVerifiableItems(verifyReturnTarget)}
              scroll={{ x: 760 }}
              columns={[
                {
                  title: 'Part',
                  width: 280,
                  render: (_: unknown, item: TransferRequestItem) => (
                    <div className="transfer-receive-modal__part">
                      <Typography.Text strong>{item.part.code}</Typography.Text>
                      <Typography.Text type="secondary">{item.part.name}</Typography.Text>
                    </div>
                  )
                },
                { title: 'Dispatched', dataIndex: 'quantityDispatched', width: 90 },
                { title: 'Received', dataIndex: 'quantityReceived', width: 80 },
                { title: 'Return Pending', dataIndex: 'quantityReturnPending', width: 110 },
                { title: 'Returned', dataIndex: 'quantityReturned', width: 80 },
                {
                  title: 'Supplier Confirm Return Qty',
                  width: 150,
                  render: (_: unknown, item: TransferRequestItem) => {
                    const maxReturnVerify = getPendingReturnVerificationQty(item);
                    return (
                      <InputNumber
                        min={0}
                        max={maxReturnVerify}
                        value={verifyReturnQtyByPart[item.partId] ?? 0}
                        disabled={maxReturnVerify <= 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setVerifyReturnQtyByPart((prev) => ({
                            ...prev,
                            [item.partId]: Math.max(0, Math.min(Number(value ?? 0), maxReturnVerify))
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
              value={verifyReturnNotes}
              placeholder="Supplier verification notes"
              onChange={(event) => setVerifyReturnNotes(event.target.value)}
              className="transfer-receive-modal__notes"
            />
            <Checkbox
              checked={confirmVerifyReturnChecked}
              onChange={(event) => setConfirmVerifyReturnChecked(event.target.checked)}
              className="transfer-receive-modal__confirm"
            >
              I have physically checked and verified the returned quantity against this same transfer ID.
            </Checkbox>
          </>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(duplicateDemandPrompt)}
        title="Demand Item Already Added"
        closable={false}
        maskClosable={false}
        keyboard={false}
        onCancel={() => resolveDuplicateDemandPrompt(false)}
        footer={[
          <Button key="leave" onClick={() => resolveDuplicateDemandPrompt(false)}>
            Leave It
          </Button>,
          <Button key="add" type="primary" onClick={() => resolveDuplicateDemandPrompt(true)}>
            Add More
          </Button>
        ]}
      >
        {duplicateDemandPrompt ? (
          <Space direction="vertical" size={2}>
            <Typography.Text strong>{`${duplicateDemandPrompt.part.code} - ${duplicateDemandPrompt.part.name}`}</Typography.Text>
            <Typography.Text type="secondary">
              Current Qty: {duplicateDemandPrompt.currentQuantity.toFixed(2)} | New Qty:{' '}
              {duplicateDemandPrompt.quantityToAdd.toFixed(2)} | Final Qty:{' '}
              {(duplicateDemandPrompt.currentQuantity + duplicateDemandPrompt.quantityToAdd).toFixed(2)}
            </Typography.Text>
            <Typography.Text>This part is already in the demand list. Want to add more or leave it?</Typography.Text>
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
