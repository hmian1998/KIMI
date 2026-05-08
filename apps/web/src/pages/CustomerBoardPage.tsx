import {
  ClockCircleOutlined,
  CompressOutlined,
  ExpandOutlined,
  LockOutlined,
  ReloadOutlined
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { formatVehicleModelValue } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { sortByText } from '../utils/sort';

interface BoardCustomer {
  fullName: string;
}

interface BoardMechanic {
  fullName: string;
}

interface BoardJob {
  id: string;
  jobNo: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'INSPECTION' | 'WAITING_BILL' | 'COMPLETED' | 'CLOSED';
  openedAt: string;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  customer: BoardCustomer;
}

interface BoardPlatform {
  id: string;
  platformNo: number;
  name: string;
  status: 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE';
  assignedMechanic?: BoardMechanic | null;
  assignedEmployee?: BoardMechanic | null;
  activeJob?: BoardJob | null;
}

interface BoardUnlockResponse {
  ok: boolean;
  boardCode: string;
  unlockHours: number;
}

interface PhysicalPlatformRow {
  capacity: number;
  platforms: BoardPlatform[];
  centered?: boolean;
}

interface ServiceBoardSettings {
  shopId: string;
  shopCode: string;
  maxPlatforms: number;
  overtimeLimitMinutes: number;
}

interface BoardFeedback {
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

const BOARD_UNLOCK_UNTIL_KEY = 'bmp_customer_board_unlock_until';
const BOARD_UNLOCK_USER_KEY = 'bmp_customer_board_unlock_user';
const BOARD_UNLOCK_SHOP_KEY = 'bmp_customer_board_unlock_shop';
const CUSTOMER_BOARD_REFRESH_INTERVAL_MS = 30 * 1000;
const CUSTOMER_BOARD_CLOCK_TICK_INTERVAL_MS = 30 * 1000;

function formatDurationFromMinutes(totalMinutes: number): string {
  const safe = Math.max(Math.floor(totalMinutes), 0);
  const days = Math.floor(safe / (60 * 24));
  const hours = Math.floor((safe % (60 * 24)) / 60);
  const minutes = safe % 60;
  if (days > 0) {
    return `${days}d ${hours}h ${minutes}m`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function minutesSince(iso?: string | null): number {
  if (!iso) {
    return 0;
  }
  const start = dayjs(iso);
  if (!start.isValid()) {
    return 0;
  }
  return Math.max(dayjs().diff(start, 'minute'), 0);
}

function getErrorMessage(error: unknown, fallback: string): string {
  const data = (error as any)?.response?.data;
  if (typeof data?.message === 'string' && data.message.trim().length > 0) {
    return data.message.trim();
  }
  if (typeof (error as any)?.message === 'string' && (error as any).message.trim().length > 0) {
    return (error as any).message.trim();
  }
  return fallback;
}

function chunkList<T>(items: T[], size: number): T[][] {
  if (size <= 0) {
    return [items];
  }
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export function CustomerBoardPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, shops, selectedShopId, setSelectedShopId } = useAuth();
  const [boardUnlockForm] = Form.useForm();

  const [platforms, setPlatforms] = useState<BoardPlatform[]>([]);
  const [jobs, setJobs] = useState<BoardJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [boardFeedback, setBoardFeedback] = useState<BoardFeedback | null>(null);
  const [targetMinutes, setTargetMinutes] = useState(120);
  const [savedTargetMinutes, setSavedTargetMinutes] = useState(120);
  const [targetSaving, setTargetSaving] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement));
  const [clockNow, setClockNow] = useState(dayjs());
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    typeof document === 'undefined' ? true : !document.hidden
  );
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [boardUnlocked, setBoardUnlocked] = useState(() => {
    const unlockUntil = Number(sessionStorage.getItem(BOARD_UNLOCK_UNTIL_KEY) ?? 0);
    return Number.isFinite(unlockUntil) && unlockUntil > Date.now();
  });
  const [boardUnlockSubmitting, setBoardUnlockSubmitting] = useState(false);
  const targetSyncSkipRef = useRef(false);

  const applyBoardSettings = useCallback((settings?: ServiceBoardSettings | null) => {
    const syncedTarget = Number(settings?.overtimeLimitMinutes || 120);
    targetSyncSkipRef.current = true;
    setTargetMinutes(syncedTarget);
    setSavedTargetMinutes(syncedTarget);
  }, []);

  const serviceShops = useMemo(() => shops.filter((shop) => shop.supportsServices), [shops]);
  const serviceShopOptions = useMemo(
    () =>
      sortByText(serviceShops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [serviceShops]
  );

  const requestedShopId = searchParams.get('shopId') ?? '';
  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedShopId) ?? null,
    [selectedShopId, shops]
  );

  const activeShopId = useMemo(() => {
    if (requestedShopId && serviceShops.some((shop) => shop.id === requestedShopId)) {
      return requestedShopId;
    }
    if (selectedShop?.supportsServices) {
      return selectedShop.id;
    }
    return serviceShops[0]?.id ?? '';
  }, [requestedShopId, selectedShop, serviceShops]);

  const activeShop = useMemo(() => shops.find((shop) => shop.id === activeShopId) ?? null, [activeShopId, shops]);

  const lockBoard = useCallback((showMessage = false) => {
    sessionStorage.removeItem(BOARD_UNLOCK_UNTIL_KEY);
    sessionStorage.removeItem(BOARD_UNLOCK_USER_KEY);
    sessionStorage.removeItem(BOARD_UNLOCK_SHOP_KEY);
    setBoardUnlocked(false);
    setPlatforms([]);
    setJobs([]);
    setSyncError(null);
    setBoardFeedback(null);
    setLastSyncAt(null);
    if (showMessage) {
      setBoardFeedback({ type: 'success', message: 'Customer board locked' });
      message.success('Customer board locked');
    }
  }, []);

  const unlockBoard = async (values: { boardCode: string; password: string }) => {
    if (!user) {
      setBoardFeedback({ type: 'error', message: 'Session not ready. Please reload and try again.' });
      message.error('Session not ready. Please reload and try again.');
      return;
    }

    if (!activeShopId || !activeShop) {
      setBoardFeedback({ type: 'error', message: 'Select a service shop before unlocking the board' });
      message.error('Select a service shop before unlocking the board');
      return;
    }

    setBoardUnlockSubmitting(true);
    try {
      const normalizedBoardCode = values.boardCode.trim().toUpperCase();
      const response = await api.post<BoardUnlockResponse>('/services/customer-board/unlock', {
        shopId: activeShopId,
        boardCode: normalizedBoardCode,
        password: values.password
      });

      const unlockHours = Number(response.data.unlockHours || 12);
      const unlockUntil = Date.now() + unlockHours * 60 * 60 * 1000;
      sessionStorage.setItem(BOARD_UNLOCK_UNTIL_KEY, String(unlockUntil));
      sessionStorage.setItem(BOARD_UNLOCK_USER_KEY, user.id);
      sessionStorage.setItem(BOARD_UNLOCK_SHOP_KEY, activeShopId);
      setBoardUnlocked(true);
      boardUnlockForm.setFieldsValue({ password: '', boardCode: response.data.boardCode });
      setBoardFeedback({ type: 'success', message: `${response.data.boardCode} board unlocked` });
      message.success(`${response.data.boardCode} board unlocked`);
    } catch (error: unknown) {
      const detail = getErrorMessage(error, 'Board login failed');
      setBoardFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setBoardUnlockSubmitting(false);
    }
  };

  const loadBoardData = useCallback(
    async (silent = false) => {
      if (!boardUnlocked || !activeShopId) {
        setPlatforms([]);
        setJobs([]);
        setLoading(false);
        return;
      }

      setSyncError(null);
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const [platformsResponse, jobsResponse, settingsResponse] = await Promise.all([
          api.get<BoardPlatform[]>('/services/platforms', { params: { shopId: activeShopId, showAll: true } }),
          api.get<BoardJob[]>('/services/jobs', { params: { shopId: activeShopId } }),
          api.get<ServiceBoardSettings>('/services/settings', { params: { shopId: activeShopId } })
        ]);
        setPlatforms(platformsResponse.data);
        setJobs(jobsResponse.data);
        applyBoardSettings(settingsResponse.data);
        setLastSyncAt(new Date().toISOString());
      } catch (error: unknown) {
        const messageText = getErrorMessage(error, 'Failed to load customer board');
        setSyncError(messageText);
        if (!silent) {
          message.error(messageText);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeShopId, applyBoardSettings, boardUnlocked]
  );

  useEffect(() => {
    if (!requestedShopId && activeShopId) {
      setSearchParams({ shopId: activeShopId }, { replace: true });
    }
  }, [activeShopId, requestedShopId, setSearchParams]);

  useEffect(() => {
    if (!activeShopId) {
      return;
    }
    if (selectedShopId !== activeShopId) {
      setSelectedShopId(activeShopId);
    }
  }, [activeShopId, selectedShopId, setSelectedShopId]);

  useEffect(() => {
    if (activeShop?.code) {
      boardUnlockForm.setFieldsValue({ boardCode: activeShop.code.toUpperCase() });
    }
  }, [activeShop?.code, boardUnlockForm]);

  useEffect(() => {
    if (!user) {
      return;
    }
    const unlockedByUserId = sessionStorage.getItem(BOARD_UNLOCK_USER_KEY);
    const unlockedShopId = sessionStorage.getItem(BOARD_UNLOCK_SHOP_KEY);
    const unlockUntil = Number(sessionStorage.getItem(BOARD_UNLOCK_UNTIL_KEY) ?? 0);
    if (
      !unlockedByUserId ||
      unlockedByUserId !== user.id ||
      !unlockedShopId ||
      unlockedShopId !== activeShopId ||
      unlockUntil <= Date.now()
    ) {
      lockBoard(false);
    }
  }, [activeShopId, lockBoard, user]);

  useEffect(() => {
    const syncVisibility = () => {
      setIsDocumentVisible(typeof document === 'undefined' ? true : !document.hidden);
    };

    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);

    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (!boardUnlocked) {
      return;
    }
    const timer = setInterval(() => {
      const unlockUntil = Number(sessionStorage.getItem(BOARD_UNLOCK_UNTIL_KEY) ?? 0);
      if (!Number.isFinite(unlockUntil) || unlockUntil <= Date.now()) {
        lockBoard(false);
        message.info('Customer board session expired. Login required.');
      }
    }, 30000);
    return () => clearInterval(timer);
  }, [boardUnlocked, lockBoard]);

  useEffect(() => {
    if (!boardUnlocked || !isDocumentVisible) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    void loadBoardData();
    const refreshTimer = setInterval(() => {
      void loadBoardData(true);
    }, CUSTOMER_BOARD_REFRESH_INTERVAL_MS);
    return () => clearInterval(refreshTimer);
  }, [boardUnlocked, isDocumentVisible, loadBoardData]);

  useEffect(() => {
    if (!boardUnlocked || !activeShopId) {
      return;
    }

    if (targetSyncSkipRef.current) {
      targetSyncSkipRef.current = false;
      return;
    }

    if (targetMinutes === savedTargetMinutes) {
      return;
    }

    const timer = window.setTimeout(async () => {
      setTargetSaving(true);
      try {
        const response = await api.post<{ overtimeLimitMinutes: number }>('/services/settings/overtime-limit', {
          shopId: activeShopId,
          overtimeLimitMinutes: targetMinutes
        });
        const syncedTarget = Number(response.data?.overtimeLimitMinutes || targetMinutes);
        targetSyncSkipRef.current = true;
        setTargetMinutes(syncedTarget);
        setSavedTargetMinutes(syncedTarget);
        setBoardFeedback({ type: 'success', message: `Target time synced to ${syncedTarget} minutes.` });
      } catch (error: unknown) {
        const detail = getErrorMessage(error, 'Failed to update target time');
        setBoardFeedback({ type: 'error', message: detail });
        message.error(detail);
        targetSyncSkipRef.current = true;
        setTargetMinutes(savedTargetMinutes);
      } finally {
        setTargetSaving(false);
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [activeShopId, boardUnlocked, savedTargetMinutes, targetMinutes]);

  useEffect(() => {
    if (!isDocumentVisible) {
      return;
    }
    const clockTimer = setInterval(() => {
      setClockNow(dayjs());
    }, CUSTOMER_BOARD_CLOCK_TICK_INTERVAL_MS);
    return () => clearInterval(clockTimer);
  }, [isDocumentVisible]);

  useEffect(() => {
    const onFullscreenChanged = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChanged);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChanged);
  }, []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      setBoardFeedback({ type: 'error', message: 'Fullscreen not supported in this browser mode' });
      message.error('Fullscreen not supported in this browser mode');
    }
  };

  const platformsSorted = useMemo(
    () => [...platforms].sort((first, second) => first.platformNo - second.platformNo),
    [platforms]
  );

  const activeShopCode = (activeShop?.code ?? '').trim().toUpperCase();

  const physicalPlatformRows = useMemo<PhysicalPlatformRow[]>(() => {
    if (platformsSorted.length === 0) {
      return [];
    }

    if (activeShopCode === 'GHS') {
      const [firstRow = [], ...extraRows] = chunkList(platformsSorted, 14);
      return [{ capacity: 14, platforms: firstRow }, ...extraRows.map((row) => ({ capacity: 14, platforms: row }))];
    }

    if (activeShopCode === 'GHC') {
      const rows: PhysicalPlatformRow[] = [];
      const capacities = [11, 11, 3];
      let cursor = 0;

      for (const capacity of capacities) {
        rows.push({
          capacity,
          platforms: platformsSorted.slice(cursor, cursor + capacity),
          centered: capacity === 3
        });
        cursor += capacity;
      }

      const remaining = platformsSorted.slice(cursor);
      if (remaining.length > 0) {
        for (const row of chunkList(remaining, 11)) {
          rows.push({ capacity: 11, platforms: row });
        }
      }

      return rows;
    }

    return [];
  }, [activeShopCode, platformsSorted]);

  const usesPhysicalPlatformLayout = physicalPlatformRows.length > 0 && (activeShopCode === 'GHS' || activeShopCode === 'GHC');

  const unassignedQueue = useMemo(
    () =>
      jobs
        .filter((job) => job.status === 'OPEN')
        .sort((first, second) => dayjs(first.openedAt).valueOf() - dayjs(second.openedAt).valueOf()),
    [jobs]
  );

  const inspectionQueue = useMemo(
    () =>
      jobs
        .filter((job) => job.status === 'INSPECTION' || job.status === 'WAITING_BILL')
        .sort((first, second) => {
          const firstStageTs = first.inspectionDoneAt ?? first.inspectionAt ?? first.openedAt;
          const secondStageTs = second.inspectionDoneAt ?? second.inspectionAt ?? second.openedAt;
          return dayjs(firstStageTs).valueOf() - dayjs(secondStageTs).valueOf();
        }),
    [jobs]
  );

  const platformStats = useMemo(
    () => ({
      total: platformsSorted.length,
      available: platformsSorted.filter((platform) => platform.status === 'AVAILABLE').length,
      inUse: platformsSorted.filter((platform) => platform.status === 'IN_USE').length,
      maintenance: platformsSorted.filter((platform) => platform.status === 'MAINTENANCE').length
    }),
    [platformsSorted]
  );

  const boardStyle: React.CSSProperties = {
    minHeight: '100vh',
    background:
      'radial-gradient(circle at 20% 20%, #f2f8ff 0%, #edf7f2 40%, #fffaf0 100%)',
    padding: 16
  };

  const compactLayout = viewportWidth < 1280;
  const platformTileWidth = compactLayout ? 180 : 210;
  const resolveQueueColumns = (count: number) => {
    if (count <= 2) {
      return 1;
    }
    if (usesPhysicalPlatformLayout && !compactLayout) {
      return count >= 9 ? 3 : 2;
    }
    return count >= 9 ? 2 : 1;
  };
  const inspectionQueueDense = inspectionQueue.length >= 6;
  const unassignedQueueDense = unassignedQueue.length >= 6;
  const inspectionQueueColumns = resolveQueueColumns(inspectionQueue.length);
  const unassignedQueueColumns = resolveQueueColumns(unassignedQueue.length);
  const getQueuePanelBodyStyle = (dense: boolean): React.CSSProperties => ({
    padding: dense ? 10 : 12,
    overflow: 'hidden',
    userSelect: 'none',
    WebkitUserSelect: 'none'
  });
  const getQueueItemBodyStyle = (dense: boolean): React.CSSProperties => ({
    padding: dense ? '8px 9px' : '10px 12px'
  });
  const preventDrag: React.DragEventHandler<HTMLElement> = (event) => {
    event.preventDefault();
  };

  const renderPlatformTile = (platform: BoardPlatform, keyPrefix = '', autoFitWidth = false) => {
    const elapsed = platform.activeJob ? minutesSince(platform.activeJob.openedAt) : 0;
    const remaining = Math.max(targetMinutes - elapsed, 0);
    const overTime = platform.activeJob && elapsed > targetMinutes;
    const denseTile = autoFitWidth;
    const platformCode = `P-${String(platform.platformNo).padStart(2, '0')}`;

    const tone =
      platform.status === 'MAINTENANCE'
        ? { bg: '#fff7e6', border: '#fa8c16', tag: 'orange', label: 'MAINTENANCE' }
        : overTime
          ? { bg: '#fff1f0', border: '#ff4d4f', tag: 'red', label: 'OVER TIME' }
          : platform.status === 'IN_USE'
            ? { bg: '#e6f4ff', border: '#1677ff', tag: 'blue', label: 'IN USE' }
            : { bg: '#f6ffed', border: '#52c41a', tag: 'green', label: 'AVAILABLE' };

    const customerName = platform.activeJob?.customer.fullName?.trim() || 'Customer';
    const regNumber = platform.activeJob?.vehicleRegistrationNo?.trim() || 'No Reg No';

    return (
      <Card
        key={`${keyPrefix}${platform.id}`}
        size="small"
        styles={{ body: { padding: denseTile ? 8 : 12 } }}
        style={{
          background: tone.bg,
          border: `1px solid ${tone.border}`,
          borderRadius: 12,
          minHeight: denseTile ? 122 : 186,
          minWidth: denseTile ? 0 : platformTileWidth,
          width: denseTile ? '100%' : platformTileWidth,
          boxShadow: '0 6px 18px rgba(0,0,0,0.06)'
        }}
      >
        <Space direction="vertical" size={denseTile ? 4 : 6} style={{ width: '100%' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography.Text strong style={{ fontSize: denseTile ? 16 : 18, lineHeight: 1 }}>
              {platformCode}
            </Typography.Text>
            <Tag color={tone.tag} style={{ marginInlineEnd: 0, fontSize: denseTile ? 10 : 12 }}>
              {tone.label}
            </Tag>
          </div>

          {denseTile ? (
            platform.activeJob ? (
              <>
                <Typography.Text
                  strong
                  style={{
                    fontSize: 12,
                    display: 'block',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                  }}
                >
                  {customerName}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>
                  {regNumber}
                </Typography.Text>
                <Typography.Text style={{ display: 'block', fontSize: 11 }}>
                  Spent: <Typography.Text strong>{formatDurationFromMinutes(elapsed)}</Typography.Text>
                </Typography.Text>
                <Typography.Text
                  style={{ display: 'block', fontSize: 11 }}
                  type={overTime ? 'danger' : undefined}
                >
                  {overTime
                    ? `Over ${formatDurationFromMinutes(elapsed - targetMinutes)}`
                    : `Left ${formatDurationFromMinutes(remaining)}`}
                </Typography.Text>
              </>
            ) : (
              <Typography.Text strong style={{ color: '#389e0d', fontSize: 12 }}>
                FREE
              </Typography.Text>
            )
          ) : platform.activeJob ? (
            <div
              style={{
                background: 'rgba(255,255,255,0.72)',
                border: '1px solid rgba(0,0,0,0.05)',
                borderRadius: 10,
                padding: '8px 9px'
              }}
            >
              <Typography.Text
                strong
                style={{
                  display: 'block',
                  marginBottom: 2,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis'
                }}
              >
                {customerName}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: autoFitWidth ? 11 : 13 }}>
                {regNumber}
              </Typography.Text>
              <Typography.Text style={{ display: 'block', marginTop: 4, fontSize: autoFitWidth ? 11 : 13 }}>
                Time Spent: <Typography.Text strong>{formatDurationFromMinutes(elapsed)}</Typography.Text>
              </Typography.Text>
              <Typography.Text style={{ display: 'block', fontSize: autoFitWidth ? 11 : 13 }} type={overTime ? 'danger' : undefined}>
                {overTime
                  ? `Over by ${formatDurationFromMinutes(elapsed - targetMinutes)}`
                  : `Time Left: ${formatDurationFromMinutes(remaining)}`}
              </Typography.Text>
            </div>
          ) : (
            <>
              <Typography.Text strong style={{ color: '#1f1f1f' }}>
                {platform.name}
              </Typography.Text>
              <Typography.Text
                type="secondary"
                style={{
                  display: 'block',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  fontSize: 12
                }}
              >
                Mechanic: {platform.assignedEmployee?.fullName ?? platform.assignedMechanic?.fullName ?? 'Unassigned'}
              </Typography.Text>
              <div
                style={{
                  background: 'rgba(255,255,255,0.62)',
                  borderRadius: 10,
                  padding: '7px 9px'
                }}
              >
                <Typography.Text strong style={{ color: '#389e0d' }}>
                  Ready
                </Typography.Text>
                <Typography.Text type="secondary" style={{ display: 'block', fontSize: 13 }}>
                  Waiting for next vehicle
                </Typography.Text>
              </div>
            </>
          )}
        </Space>
      </Card>
    );
  };

  const inspectionQueueCard = (
    <Card
      title="Inspection Area Queue"
      style={{ borderRadius: 14 }}
      styles={{ body: getQueuePanelBodyStyle(inspectionQueueDense) }}
      onDragStart={preventDrag}
    >
      {inspectionQueue.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No jobs in inspection/waiting bill" />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${inspectionQueueColumns}, minmax(0, 1fr))`,
            gap: inspectionQueueDense ? 6 : 8
          }}
        >
          {inspectionQueue.map((job) => {
            const stageStart = job.inspectionDoneAt ?? job.inspectionAt ?? job.openedAt;
            const stageMinutes = minutesSince(stageStart);
            const waitingBill = job.status === 'WAITING_BILL';
            return (
              <Card
                key={job.id}
                size="small"
                styles={{ body: getQueueItemBodyStyle(inspectionQueueDense) }}
                style={{ border: '1px solid #91caff', background: '#e6f4ff' }}
                onDragStart={preventDrag}
              >
                <Space direction="vertical" size={2} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <Typography.Text strong style={{ fontSize: inspectionQueueDense ? 12 : 14 }}>
                      {job.jobNo}
                    </Typography.Text>
                    <Tag
                      color={waitingBill ? 'gold' : 'blue'}
                      style={{ marginInlineEnd: 0, fontSize: inspectionQueueDense ? 10 : 12 }}
                    >
                      {waitingBill ? 'WAITING BILL' : 'INSPECTION'}
                    </Tag>
                  </div>
                  <Typography.Text style={{ fontSize: inspectionQueueDense ? 12 : 14 }}>
                    {job.vehicleRegistrationNo || 'No Reg No'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: inspectionQueueDense ? 12 : 14 }}>
                    {[job.vehicleMake ?? '', formatVehicleModelValue(job.vehicleModel)].filter(Boolean).join(' ').trim() || 'Vehicle'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: inspectionQueueDense ? 12 : 14 }}>
                    Customer: {job.customer.fullName}
                  </Typography.Text>
                  <Typography.Text style={{ fontSize: inspectionQueueDense ? 12 : 14 }}>
                    {waitingBill ? 'Waiting Time' : 'Inspection Time'}:{' '}
                    <Typography.Text strong>{formatDurationFromMinutes(stageMinutes)}</Typography.Text>
                  </Typography.Text>
                </Space>
              </Card>
            );
          })}
        </div>
      )}
    </Card>
  );

  const unassignedQueueCard = (
    <Card
      title="Unassigned Job Queue"
      style={{ borderRadius: 14 }}
      styles={{ body: getQueuePanelBodyStyle(unassignedQueueDense) }}
      onDragStart={preventDrag}
    >
      {unassignedQueue.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No open unassigned jobs" />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${unassignedQueueColumns}, minmax(0, 1fr))`,
            gap: unassignedQueueDense ? 6 : 8
          }}
        >
          {unassignedQueue.map((job) => {
            const queueMinutes = minutesSince(job.openedAt);
            return (
              <Card
                key={job.id}
                size="small"
                styles={{ body: getQueueItemBodyStyle(unassignedQueueDense) }}
                style={{ border: '1px solid #ffd591', background: '#fff7e6' }}
                onDragStart={preventDrag}
              >
                <Space direction="vertical" size={2} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <Typography.Text strong style={{ fontSize: unassignedQueueDense ? 12 : 14 }}>
                      {job.jobNo}
                    </Typography.Text>
                    <Tag color="orange" style={{ marginInlineEnd: 0, fontSize: unassignedQueueDense ? 10 : 12 }}>
                      UNASSIGNED
                    </Tag>
                  </div>
                  <Typography.Text style={{ fontSize: unassignedQueueDense ? 12 : 14 }}>
                    {job.vehicleRegistrationNo || 'No Reg No'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: unassignedQueueDense ? 12 : 14 }}>
                    {[job.vehicleMake ?? '', formatVehicleModelValue(job.vehicleModel)].filter(Boolean).join(' ').trim() || 'Vehicle'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: unassignedQueueDense ? 12 : 14 }}>
                    Customer: {job.customer.fullName}
                  </Typography.Text>
                  <Typography.Text style={{ fontSize: unassignedQueueDense ? 12 : 14 }}>
                    Queue Time: <Typography.Text strong>{formatDurationFromMinutes(queueMinutes)}</Typography.Text>
                  </Typography.Text>
                </Space>
              </Card>
            );
          })}
        </div>
      )}
    </Card>
  );

  const showInspectionOnLeft = activeShopCode === 'GHS';

  return (
    <div style={boardStyle}>
      <Card
        styles={{
          body: {
            padding: 16,
            background:
              'linear-gradient(135deg, rgba(6, 68, 94, 0.95) 0%, rgba(15, 123, 108, 0.94) 50%, rgba(23, 136, 121, 0.9) 100%)',
            borderRadius: 16,
            color: '#ffffff'
          }
        }}
        style={{ borderRadius: 16, border: 'none', marginBottom: 12 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <Typography.Title style={{ color: '#fff', margin: 0 }} level={2}>
              Live Service Board
            </Typography.Title>
            <Typography.Text style={{ color: 'rgba(255,255,255,0.9)' }}>
              {activeShop ? `${activeShop.code} - ${activeShop.name}` : 'Select service shop'}
            </Typography.Text>
          </div>
          <Space wrap>
            <Tag color="blue" style={{ padding: '4px 10px', marginInlineEnd: 0 }}>
              <ClockCircleOutlined /> {clockNow.format('ddd, DD MMM YYYY HH:mm')}
            </Tag>
            {lastSyncAt ? (
              <Tag color="cyan" style={{ padding: '4px 10px', marginInlineEnd: 0 }}>
                Synced: {dayjs(lastSyncAt).format('HH:mm:ss')}
              </Tag>
            ) : null}
            <Select
              value={activeShopId || undefined}
              style={{ width: 250 }}
              placeholder="Select service shop"
              options={serviceShopOptions}
              onChange={(shopId) => {
                setSearchParams({ shopId });
                setSelectedShopId(shopId);
              }}
            />
            {boardUnlocked ? (
              <>
                <span style={{ color: 'rgba(255,255,255,0.92)' }}>Target Time (min)</span>
                <InputNumber
                  min={30}
                  max={480}
                  step={15}
                  value={targetMinutes}
                  onChange={(value) => setTargetMinutes(Number(value) || 120)}
                />
                <Tag color={targetSaving ? 'processing' : 'cyan'} style={{ marginInlineEnd: 0 }}>
                  {targetSaving ? 'Syncing...' : `Synced ${targetMinutes} min`}
                </Tag>
                <Button icon={<ReloadOutlined />} onClick={() => void loadBoardData(true)} loading={refreshing}>
                  Refresh
                </Button>
                <Button icon={<LockOutlined />} danger onClick={() => lockBoard(true)}>
                  Lock Board
                </Button>
              </>
            ) : null}
            <Button icon={isFullscreen ? <CompressOutlined /> : <ExpandOutlined />} onClick={toggleFullscreen}>
              {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
            </Button>
            <Button onClick={() => navigate('/services')}>Back to Service Desk</Button>
          </Space>
        </div>
      </Card>

      {boardUnlocked && syncError ? (
        <Alert showIcon type="error" message={syncError} style={{ marginBottom: 12 }} />
      ) : null}

      {boardFeedback ? (
        <Alert
          showIcon
          type={boardFeedback.type}
          message={boardFeedback.message}
          closable
          onClose={() => setBoardFeedback(null)}
          style={{ marginBottom: 12 }}
        />
      ) : null}

      {!activeShopId ? (
        <Alert
          showIcon
          type="warning"
          message="No service-enabled shop assigned to this login."
          style={{ marginBottom: 12 }}
        />
      ) : null}

      {!boardUnlocked ? (
        <Card style={{ maxWidth: 520, marginInline: 'auto', borderRadius: 16 }}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Title level={4} style={{ marginBottom: 0 }}>
              Customer Board Login Control
            </Typography.Title>
            <Typography.Text type="secondary">
              Enter Board ID and password to show the live board on the customer LED screen.
            </Typography.Text>
            <Form form={boardUnlockForm} layout="vertical" onFinish={unlockBoard}>
              <Form.Item
                name="boardCode"
                label="Board ID (Shop Code)"
                rules={[{ required: true, message: 'Board ID is required' }]}
              >
                <Input placeholder="GHS / GHC" autoComplete="off" />
              </Form.Item>
              <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Password is required' }]}>
                <Input.Password autoComplete="current-password" />
              </Form.Item>
              <Button type="primary" icon={<LockOutlined />} htmlType="submit" block loading={boardUnlockSubmitting}>
                Unlock Customer Board
              </Button>
            </Form>
            <Typography.Text type="secondary">
              Session auto-locks after 12 hours or on user change.
            </Typography.Text>
          </Space>
        </Card>
      ) : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginBottom: 12 }}>
            <Card size="small">
              <Typography.Text type="secondary">Platforms</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0 }}>
                {platformStats.total}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">Available</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0, color: '#389e0d' }}>
                {platformStats.available}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">In Use</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0, color: '#1677ff' }}>
                {platformStats.inUse}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">Maintenance</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0, color: '#d46b08' }}>
                {platformStats.maintenance}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">Unassigned Queue</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0, color: '#ad6800' }}>
                {unassignedQueue.length}
              </Typography.Title>
            </Card>
            <Card size="small">
              <Typography.Text type="secondary">Inspection Queue</Typography.Text>
              <Typography.Title level={3} style={{ margin: 0, color: '#0958d9' }}>
                {inspectionQueue.length}
              </Typography.Title>
            </Card>
          </div>

          <Spin spinning={loading}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: usesPhysicalPlatformLayout || compactLayout ? '1fr' : 'minmax(0, 2.6fr) minmax(360px, 1fr)',
                gap: 12
              }}
            >
              <Card
                title="Live Platform Tiles"
                style={{ borderRadius: 14, minHeight: usesPhysicalPlatformLayout ? 0 : 580 }}
                styles={{
                  body: usesPhysicalPlatformLayout
                    ? {
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        overflowX: 'hidden',
                        overflowY: 'auto'
                      }
                    : {
                        display: 'grid',
                        gridTemplateColumns: `repeat(auto-fill, minmax(${platformTileWidth}px, ${platformTileWidth}px))`,
                        justifyContent: 'start',
                        gap: 12
                      }
                }}
              >
                {platformsSorted.length === 0 ? (
                  <Empty description="No platforms configured for this shop" />
                ) : usesPhysicalPlatformLayout ? (
                  <Space direction="vertical" size={10} style={{ width: '100%' }}>
                    {physicalPlatformRows.map((row, rowIndex) => {
                      return (
                        <div
                          key={`layout-row-${rowIndex}`}
                          style={{
                            display: 'grid',
                            gridTemplateColumns: `repeat(${row.capacity}, minmax(0, 1fr))`,
                            justifyContent: row.centered ? 'center' : 'start',
                            gap: 12
                          }}
                        >
                          {row.platforms.map((platform) =>
                            renderPlatformTile(platform, `layout-row-${rowIndex}-`, true)
                          )}
                        </div>
                      );
                    })}
                  </Space>
                ) : (
                  platformsSorted.map((platform) => renderPlatformTile(platform))
                )}
              </Card>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: usesPhysicalPlatformLayout && !compactLayout ? '1fr 1fr' : '1fr',
                  gridTemplateRows: usesPhysicalPlatformLayout
                    ? 'auto'
                    : compactLayout
                      ? 'auto auto'
                      : '1fr 1fr',
                  gap: 12,
                  minHeight: usesPhysicalPlatformLayout ? 0 : 580
                }}
              >
                {showInspectionOnLeft ? inspectionQueueCard : unassignedQueueCard}
                {showInspectionOnLeft ? unassignedQueueCard : inspectionQueueCard}
              </div>
            </div>
          </Spin>
        </>
      )}
    </div>
  );
}
