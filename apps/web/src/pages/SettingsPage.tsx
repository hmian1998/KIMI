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
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { VEHICLE_MODEL_OPTIONS } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import './SettingsPage.css';

interface ShopRow {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxInvoiceNtn?: string | null;
  taxInvoiceStrn?: string | null;
  taxInvoiceDefaultRate?: number | string | null;
  receiptHeaderTitle?: string | null;
  receiptHeaderSubtitle?: string | null;
  receiptFooterLine1?: string | null;
  receiptFooterLine2?: string | null;
  receiptFooterLine3?: string | null;
  qrCaption?: string | null;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
  supportsWholesalePricing: boolean;
  supportsPurchasing: boolean;
  supportsSales: boolean;
  supportsServices: boolean;
  maxPlatforms: number;
  overtimeLimitMinutes?: number;
  isActive: boolean;
}

interface ServiceTypeRow {
  id: string;
  shopId: string;
  name: string;
  description?: string | null;
  basePrice: number | string;
  isActive: boolean;
}

interface ModelPriceRow {
  id: string;
  serviceTypeId: string;
  vehicleModel: string;
  price: number | string;
}

interface VehicleModelRow {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
}

interface AiModelRow {
  id: string;
  name: string;
  provider: 'OPENAI' | 'ANTHROPIC' | 'OLLAMA';
  model: string;
  baseUrl?: string | null;
  systemPrompt?: string | null;
  isActive: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AuditRow {
  id: string;
  createdAt: string;
  action: string;
  entity: string;
  entityId?: string | null;
  module: string;
  details?: unknown;
  user?: {
    id: string;
    username: string;
    fullName: string | null;
  } | null;
  shop?: {
    id: string;
    code: string;
    name: string;
  } | null;
}

interface AuditLogResponse {
  rows: AuditRow[];
  summary: {
    totalRows: number;
    uniqueUsers: number;
    uniqueShops: number;
    modules: Array<{ name: string; count: number }>;
    actions: Array<{ name: string; count: number }>;
    entities: Array<{ name: string; count: number }>;
  };
  filters: {
    modules: string[];
    actions: string[];
    entities: string[];
  };
}

interface BackupSnapshotRow {
  id: string;
  fileName: string;
  filePath: string;
  metaFileName: string;
  metaPath: string;
  createdAt: string;
  note?: string | null;
  createdBy?: {
    userId?: string | null;
    username: string;
    fullName?: string | null;
  } | null;
  tableCount: number;
  rowCount: number;
  snapshotBytes: number;
  compressedBytes: number;
  checksumSha256?: string | null;
  verifiedAt?: string | null;
  mirrorCopies?: Array<{
    filePath: string;
    metaPath: string;
    copiedAt: string;
    checksumSha256: string;
  }>;
  mirrorError?: string | null;
  coverage?: {
    scope: 'FULL_ERP';
    includes: string[];
    excludes: string[];
  };
  safety?: {
    compressed: boolean;
    checksumAlgorithm: 'sha256';
    checksumVerified: boolean;
    browserRestoreDisabled: boolean;
    restoreMode: 'cli-only';
  };
  database: {
    host: string;
    port: number;
    database: string;
    schema: string;
  };
  formatVersion: 1;
  strategy: 'json-snapshot-gzip';
}

interface BackupStatusResponse {
  strategy: 'json-snapshot-gzip';
  restoreMode: 'cli-only';
  coverage: {
    scope: 'FULL_ERP';
    includes: string[];
    excludes: string[];
  };
  safety: {
    compressed: true;
    checksumAlgorithm: 'sha256';
    browserRestoreDisabled: true;
    restoreMode: 'cli-only';
  };
  policy: {
    autoBackupEnabled: boolean;
    dailyTime: string;
    retentionDays: number;
    minSnapshots: number;
    mirrorDirectory?: string | null;
    mirrorEnabled: boolean;
  };
  backupDirectory: string;
  database: {
    host: string;
    port: number;
    database: string;
    schema: string;
  };
  nativeTools: {
    pgDump: { available: boolean; path?: string | null };
    pgRestore: { available: boolean; path?: string | null };
    psql: { available: boolean; path?: string | null };
  };
  latestSnapshot: BackupSnapshotRow | null;
  snapshots: BackupSnapshotRow[];
  totalSnapshots: number;
  createCommand: string;
  restoreCommandTemplate: string;
}

function formatBytes(value?: number | null) {
  if (!value || value <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(size >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

export function SettingsPage() {
  const { selectedShopId, shops: authShops, user } = useAuth();
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canEditPricing = isSystemAdmin || (user?.permissions.includes('service.manage') === true);

  // ── Audit ─────────────────────────────────────────────────────────────────
  const [logs, setLogs] = useState<any[]>([]);
  const [logLimit, setLogLimit] = useState(200);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditModuleFilter, setAuditModuleFilter] = useState<string | undefined>(undefined);
  const [auditActionFilter, setAuditActionFilter] = useState<string | undefined>(undefined);
  const [auditEntityFilter, setAuditEntityFilter] = useState<string | undefined>(undefined);
  const [auditSummary, setAuditSummary] = useState<AuditLogResponse['summary'] | null>(null);
  const [auditFilterOptions, setAuditFilterOptions] = useState<AuditLogResponse['filters']>({
    modules: [],
    actions: [],
    entities: []
  });
  const [logsLoading, setLogsLoading] = useState(false);

  // ── Shops ─────────────────────────────────────────────────────────────────
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [editingShop, setEditingShop] = useState<ShopRow | null>(null);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [shopSubmitting, setShopSubmitting] = useState(false);
  const [shopForm] = Form.useForm();

  // ── Service types & model prices ──────────────────────────────────────────
  const [serviceTypes, setServiceTypes] = useState<ServiceTypeRow[]>([]);
  const [serviceTypesLoading, setServiceTypesLoading] = useState(false);
  const [pricingShopId, setPricingShopId] = useState<string>('');
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [modelPricesLoading, setModelPricesLoading] = useState(false);
  const [vehicleModels, setVehicleModels] = useState<VehicleModelRow[]>([]);
  const [priceEdits, setPriceEdits] = useState<Record<string, string>>({});
  const [savingPrices, setSavingPrices] = useState(false);
  const [copyPricesOpen, setCopyPricesOpen] = useState(false);
  const [copySourceShopId, setCopySourceShopId] = useState<string | undefined>(undefined);
  const [copyTargetShopId, setCopyTargetShopId] = useState<string | undefined>(undefined);
  const [copyingPrices, setCopyingPrices] = useState(false);

  // ── Vehicle model management ───────────────────────────────────────────────
  const [vehicleModelsLoading, setVehicleModelsLoading] = useState(false);
  const [addModelOpen, setAddModelOpen] = useState(false);
  const [addModelSubmitting, setAddModelSubmitting] = useState(false);
  const [editModelTarget, setEditModelTarget] = useState<VehicleModelRow | null>(null);
  const [modelForm] = Form.useForm();
  const [aiModels, setAiModels] = useState<AiModelRow[]>([]);
  const [aiModelsLoading, setAiModelsLoading] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiSubmitting, setAiSubmitting] = useState(false);
  const [editingAiModel, setEditingAiModel] = useState<AiModelRow | null>(null);
  const [aiForm] = Form.useForm();
  const [backupStatus, setBackupStatus] = useState<BackupStatusResponse | null>(null);
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupCreating, setBackupCreating] = useState(false);
  const [backupNote, setBackupNote] = useState('');

  // ── Active tab ────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState(isSystemAdmin ? 'shop-settings' : 'pricing');

  const loadShops = async () => {
    setShopsLoading(true);
    try {
      const res = await api.get<ShopRow[]>('/shops');
      setShops(res.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load shops'));
    } finally {
      setShopsLoading(false);
    }
  };

  const loadLogs = async (searchOverride?: string) => {
    setLogsLoading(true);
    try {
      const res = await api.get<AuditLogResponse>('/settings/audit-logs', {
        params: {
          shopId: selectedShopId,
          limit: logLimit,
          module: auditModuleFilter,
          action: auditActionFilter,
          entity: auditEntityFilter,
          search: (searchOverride ?? auditSearch).trim() || undefined
        }
      });
      setLogs(res.data.rows);
      setAuditSummary(res.data.summary);
      setAuditFilterOptions(res.data.filters);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load audit logs'));
    } finally {
      setLogsLoading(false);
    }
  };

  const loadVehicleModels = async () => {
    setVehicleModelsLoading(true);
    try {
      const res = await api.get<VehicleModelRow[]>('/vehicle-models');
      setVehicleModels(res.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load vehicle models'));
    } finally {
      setVehicleModelsLoading(false);
    }
  };

  const loadAiModels = async () => {
    setAiModelsLoading(true);
    try {
      const res = await api.get<AiModelRow[]>('/settings/ai-models');
      setAiModels(res.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load AI models'));
    } finally {
      setAiModelsLoading(false);
    }
  };

  const loadBackupStatus = async () => {
    setBackupLoading(true);
    try {
      const res = await api.get<BackupStatusResponse>('/settings/backup-status');
      setBackupStatus(res.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load backup status'));
    } finally {
      setBackupLoading(false);
    }
  };

  const createBackupSnapshot = async () => {
    setBackupCreating(true);
    try {
      await api.post<BackupSnapshotRow>('/settings/backup-snapshots', {
        note: backupNote.trim() || undefined
      });
      message.success('Backup snapshot created.');
      setBackupNote('');
      await loadBackupStatus();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to create backup snapshot'));
    } finally {
      setBackupCreating(false);
    }
  };

  const loadServiceTypes = async (shopId: string) => {
    setServiceTypesLoading(true);
    setSelectedTypeId(null);
    setPriceEdits({});
    try {
      const res = await api.get<ServiceTypeRow[]>('/services/types', { params: { shopId } });
      setServiceTypes(res.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load service types'));
    } finally {
      setServiceTypesLoading(false);
    }
  };

  const loadModelPrices = async (serviceTypeId: string) => {
    setModelPricesLoading(true);
    try {
      const res = await api.get<ModelPriceRow[]>(`/services/types/${serviceTypeId}/model-prices`);
      const edits: Record<string, string> = {};
      for (const vm of vehicleModels) {
        const existing = res.data.find((p) => p.vehicleModel === vm.name);
        edits[vm.name] = existing ? String(Number(existing.price)) : '';
      }
      setPriceEdits(edits);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load model prices'));
    } finally {
      setModelPricesLoading(false);
    }
  };

  useEffect(() => {
    if (isSystemAdmin) void loadShops();
    if (canEditPricing) void loadVehicleModels();
    if (isSystemAdmin) void loadAiModels();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'audit-logs') void loadLogs();
    if (activeTab === 'backup-restore' && isSystemAdmin) void loadBackupStatus();
  }, [activeTab, selectedShopId, logLimit, auditModuleFilter, auditActionFilter, auditEntityFilter, isSystemAdmin]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'pricing' && pricingShopId) void loadServiceTypes(pricingShopId);
  }, [activeTab, pricingShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selectedTypeId && vehicleModels.length > 0) void loadModelPrices(selectedTypeId);
  }, [selectedTypeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const openShopEdit = (shop: ShopRow) => {
    setEditingShop(shop);
    shopForm.setFieldsValue({
      name: shop.name,
      address: shop.address ?? '',
      phone: shop.phone ?? '',
      email: shop.email ?? '',
      taxInvoiceNtn: shop.taxInvoiceNtn ?? '',
      taxInvoiceStrn: shop.taxInvoiceStrn ?? '',
      taxInvoiceDefaultRate: shop.taxInvoiceDefaultRate ?? 18,
      receiptHeaderTitle: shop.receiptHeaderTitle ?? '',
      receiptHeaderSubtitle: shop.receiptHeaderSubtitle ?? '',
      receiptFooterLine1: shop.receiptFooterLine1 ?? '',
      receiptFooterLine2: shop.receiptFooterLine2 ?? '',
      receiptFooterLine3: shop.receiptFooterLine3 ?? '',
      qrCaption: shop.qrCaption ?? '',
      bankName: shop.bankName ?? '',
      bankAccountName: shop.bankAccountName ?? '',
      bankAccountNumber: shop.bankAccountNumber ?? '',
      overtimeLimitMinutes: shop.overtimeLimitMinutes ?? 120,
      supportsWholesalePricing: shop.supportsWholesalePricing,
      supportsSales: shop.supportsSales,
      supportsServices: shop.supportsServices,
      maxPlatforms: shop.maxPlatforms,
      isActive: shop.isActive
    });
    setShopModalOpen(true);
  };

  const closeShopModal = () => {
    if (shopSubmitting) return;
    setShopModalOpen(false);
    setEditingShop(null);
    shopForm.resetFields();
  };

  const submitShopForm = async () => {
    let values: Record<string, unknown>;
    try {
      values = await shopForm.validateFields();
    } catch {
      return;
    }
    if (!editingShop) return;
    setShopSubmitting(true);
    try {
      await api.put(`/shops/${editingShop.id}`, { ...values, code: editingShop.code });
      message.success(`${editingShop.code} updated`);
      await loadShops();
      closeShopModal();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to update shop'));
    } finally {
      setShopSubmitting(false);
    }
  };

  const saveModelPrices = async () => {
    if (!selectedTypeId) return;
    setSavingPrices(true);
    try {
      const prices = Object.entries(priceEdits)
        .filter(([, v]) => v !== '' && !isNaN(Number(v)) && Number(v) >= 0)
        .map(([vehicleModel, price]) => ({ vehicleModel, price: Number(price) }));
      await api.put(`/services/types/${selectedTypeId}/model-prices`, { prices });
      message.success('Model prices saved');
      await Promise.all([loadModelPrices(selectedTypeId), loadServiceTypes(pricingShopId)]);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save model prices'));
    } finally {
      setSavingPrices(false);
    }
  };

  const submitCopyPrices = async () => {
    if (!copySourceShopId || !copyTargetShopId) return;
    if (copySourceShopId === copyTargetShopId) {
      message.warning('Source and target shops must be different.');
      return;
    }
    setCopyingPrices(true);
    try {
      const res = await api.post<{ ok: boolean; copied: number; created: number }>('/services/copy-model-prices', {
        fromShopId: copySourceShopId,
        toShopId: copyTargetShopId
      });
      const { copied, created } = res.data;
      if (copied === 0) {
        message.warning('No model prices found in the source shop — set prices first, then copy.');
      } else {
        const parts: string[] = [];
        if (created > 0) parts.push(`${created} service type(s) created`);
        if (copied - created > 0) parts.push(`${copied - created} updated`);
        message.success(`Prices copied — ${parts.join(', ')}`);
      }
      setCopyPricesOpen(false);
      setCopySourceShopId(undefined);
      setCopyTargetShopId(undefined);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to copy prices'));
    } finally {
      setCopyingPrices(false);
    }
  };

  const submitAddModel = async () => {
    let values: { name: string; sortOrder?: number };
    try {
      values = await modelForm.validateFields();
    } catch {
      return;
    }
    setAddModelSubmitting(true);
    try {
      if (editModelTarget) {
        await api.put(`/vehicle-models/${editModelTarget.id}`, values);
        message.success('Model updated');
      } else {
        await api.post('/vehicle-models', { ...values, sortOrder: vehicleModels.length });
        message.success('Model added');
      }
      setAddModelOpen(false);
      setEditModelTarget(null);
      modelForm.resetFields();
      await loadVehicleModels();
    } catch (error) {
      message.error(getApiErrorMessage(error, editModelTarget ? 'Failed to update model' : 'Failed to add model'));
    } finally {
      setAddModelSubmitting(false);
    }
  };

  const deleteModel = async (model: VehicleModelRow) => {
    try {
      await api.delete(`/vehicle-models/${model.id}`);
      message.success('Model deleted');
      await loadVehicleModels();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to delete model'));
    }
  };

  const openAiModal = (row?: AiModelRow) => {
    setEditingAiModel(row ?? null);
    aiForm.setFieldsValue({
      name: row?.name ?? '',
      provider: row?.provider ?? 'OPENAI',
      model: row?.model ?? '',
      apiKey: '',
      baseUrl: row?.baseUrl ?? '',
      systemPrompt: row?.systemPrompt ?? '',
      isActive: row?.isActive ?? true,
      isDefault: row?.isDefault ?? false
    });
    setAiModalOpen(true);
  };

  const closeAiModal = () => {
    if (aiSubmitting) return;
    setAiModalOpen(false);
    setEditingAiModel(null);
    aiForm.resetFields();
  };

  const submitAiModel = async () => {
    let values: Record<string, unknown>;
    try {
      values = await aiForm.validateFields();
    } catch {
      return;
    }
    setAiSubmitting(true);
    try {
      if (editingAiModel) {
        await api.put(`/settings/ai-models/${editingAiModel.id}`, values);
        message.success('AI model updated');
      } else {
        await api.post('/settings/ai-models', values);
        message.success('AI model added');
      }
      await loadAiModels();
      closeAiModal();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save AI model'));
    } finally {
      setAiSubmitting(false);
    }
  };

  const deleteAiModel = async (row: AiModelRow) => {
    try {
      await api.delete(`/settings/ai-models/${row.id}`);
      message.success('AI model deleted');
      await loadAiModels();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to delete AI model'));
    }
  };

  if (!isSystemAdmin && !canEditPricing) {
    return (
      <>
        <Typography.Title level={3}>Settings</Typography.Title>
        <Alert
          type="warning"
          showIcon
          message="Access restricted"
          description="You do not have permission to access any settings."
        />
      </>
    );
  }

  const serviceShops = authShops.filter((s) => s.supportsServices);
  const serviceShopOptions = useMemo(
    () =>
      sortByText(serviceShops, (shop) => `${shop.code} — ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} — ${shop.name}`
      })),
    [serviceShops]
  );

  return (
    <>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        {isSystemAdmin ? 'Super Admin Hub' : 'Service Pricing'}
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        {isSystemAdmin
          ? 'Full platform control — shop identities, printable content, service pricing, audit trail.'
          : 'Configure model-wise service pricing for your shops.'}
      </Typography.Paragraph>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          ...(isSystemAdmin ? [{
            key: 'shop-settings',
            label: 'Shop Settings',
            children: (
              <Card title="All Shops" loading={shopsLoading} extra={<Button onClick={loadShops}>Refresh</Button>}>
                <Table<ShopRow>
                  rowKey="id"
                  size="small"
                  dataSource={shops}
                  pagination={false}
                  columns={[
                    { title: 'Code', dataIndex: 'code', width: 80 },
                    { title: 'Name', dataIndex: 'name', width: 150 },
                    { title: 'Address', dataIndex: 'address', width: 200 },
                    { title: 'Phone', dataIndex: 'phone', width: 130 },
                    {
                      title: 'Print Header',
                      width: 180,
                      render: (_, row) => row.receiptHeaderTitle || <Typography.Text type="secondary">{row.name}</Typography.Text>
                    },
                    {
                      title: 'Modules',
                      width: 160,
                      render: (_, row) => (
                        <Space wrap size={4}>
                          {row.supportsSales ? <Tag color="blue">Sales</Tag> : null}
                          {row.supportsPurchasing ? <Tag color="orange">Purchase</Tag> : null}
                          {row.supportsServices ? <Tag color="green">Service</Tag> : null}
                          {row.supportsWholesalePricing ? <Tag color="purple">WS</Tag> : null}
                          {!row.isActive ? <Tag color="red">Inactive</Tag> : null}
                        </Space>
                      )
                    },
                    {
                      title: 'Action',
                      width: 80,
                      render: (_, row) => (
                        <Button size="small" onClick={() => openShopEdit(row)}>Edit</Button>
                      )
                    }
                  ]}
                />
              </Card>
            )
          },
          {
            key: 'ai-models',
            label: 'AI Models',
            children: (
              <Card
                title="AI Model Profiles"
                loading={aiModelsLoading}
                extra={(
                  <Space>
                    <Button onClick={() => void loadAiModels()}>Refresh</Button>
                    <Button type="primary" onClick={() => openAiModal()}>
                      Add AI Model
                    </Button>
                  </Space>
                )}
              >
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="These profiles power the in-platform report assistant."
                  description="Save one or more provider/model profiles here, mark one as default, then use them inside Reports."
                />
                <Table<AiModelRow>
                  rowKey="id"
                  size="small"
                  dataSource={aiModels}
                  pagination={false}
                  columns={[
                    { title: 'Name', dataIndex: 'name' },
                    { title: 'Provider', dataIndex: 'provider', width: 120, render: (value: string) => <Tag color="blue">{value}</Tag> },
                    { title: 'Model', dataIndex: 'model', width: 220 },
                    {
                      title: 'API Key',
                      width: 90,
                      render: (_, row) => row.hasApiKey ? <Tag color="green">Saved</Tag> : <Tag color={row.provider === 'OLLAMA' ? 'default' : 'red'}>{row.provider === 'OLLAMA' ? 'Optional' : 'Missing'}</Tag>
                    },
                    {
                      title: 'Status',
                      width: 140,
                      render: (_, row) => (
                        <Space size={4}>
                          {row.isActive ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>}
                          {row.isDefault ? <Tag color="gold">Default</Tag> : null}
                        </Space>
                      )
                    },
                    {
                      title: 'Action',
                      width: 160,
                      render: (_, row) => (
                        <Space size={4}>
                          <Button size="small" onClick={() => openAiModal(row)}>Edit</Button>
                          <Popconfirm
                            title="Delete this AI model?"
                            description="This removes the saved profile from the platform."
                            onConfirm={() => void deleteAiModel(row)}
                            okText="Delete"
                            okButtonProps={{ danger: true }}
                          >
                            <Button size="small" danger>Delete</Button>
                          </Popconfirm>
                        </Space>
                      )
                    }
                  ]}
                />
              </Card>
            )
          },
          {
            key: 'print-settings',
            label: 'Print & Receipt Config',
            children: (
              <Card title="Print Configuration" loading={shopsLoading}>
                {shops.map((shop) => (
                  <Card
                    key={shop.id}
                    size="small"
                    style={{ marginBottom: 12 }}
                    title={`${shop.code} — ${shop.name}`}
                    extra={<Button size="small" onClick={() => openShopEdit(shop)}>Edit</Button>}
                  >
                    <Descriptions bordered size="small" column={2}>
                      <Descriptions.Item label="Header Title">{shop.receiptHeaderTitle || <Typography.Text type="secondary">Uses shop name</Typography.Text>}</Descriptions.Item>
                      <Descriptions.Item label="Tax NTN">{shop.taxInvoiceNtn || '-'}</Descriptions.Item>
                      <Descriptions.Item label="Tax STRN">{shop.taxInvoiceStrn || '-'}</Descriptions.Item>
                      <Descriptions.Item label="Tax Rate">{shop.taxInvoiceDefaultRate ?? 18}%</Descriptions.Item>
                      <Descriptions.Item label="Subtitle">{shop.receiptHeaderSubtitle || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer 1">{shop.receiptFooterLine1 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer 2">{shop.receiptFooterLine2 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer 3">{shop.receiptFooterLine3 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="QR Caption">{shop.qrCaption || <Typography.Text type="secondary">Scan to Verify</Typography.Text>}</Descriptions.Item>
                      <Descriptions.Item label="Bank">{shop.bankName || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Account">{[shop.bankAccountName, shop.bankAccountNumber].filter(Boolean).join(' / ') || '—'}</Descriptions.Item>
                    </Descriptions>
                  </Card>
                ))}
              </Card>
            )
          }
        ] : []),
          {
            key: 'pricing',
            label: 'Service Type Pricing',
            children: (
              <Row gutter={16}>
                <Col xs={24} lg={10}>
                  <Card
                    title="Service Types"
                    size="small"
                    extra={
                      <Space>
                        <Select
                          placeholder="Select shop"
                          style={{ width: 200 }}
                          value={pricingShopId || undefined}
                          onChange={(v) => setPricingShopId(v)}
                          options={serviceShopOptions}
                        />
                        {isSystemAdmin && serviceShops.length > 1 && (
                          <Button size="small" onClick={() => { setCopySourceShopId(pricingShopId || undefined); setCopyTargetShopId(undefined); setCopyPricesOpen(true); }}>
                            Copy Prices Between Shops
                          </Button>
                        )}
                      </Space>
                    }
                  >
                    {!pricingShopId ? (
                      <Typography.Text type="secondary">Select a service shop above to view its service types.</Typography.Text>
                    ) : (
                      <Table<ServiceTypeRow>
                        rowKey="id"
                        size="small"
                        loading={serviceTypesLoading}
                        dataSource={serviceTypes}
                        pagination={false}
                        rowClassName={(row) => row.id === selectedTypeId ? 'ant-table-row-selected' : ''}
                        onRow={(row) => ({ onClick: () => setSelectedTypeId(row.id), style: { cursor: 'pointer' } })}
                        columns={[
                          { title: 'Service Name', dataIndex: 'name' },
                          {
                            title: 'Base Price',
                            width: 110,
                            render: (_, row) => `PKR ${Number(row.basePrice).toFixed(2)}`
                          },
                          {
                            title: '',
                            width: 60,
                            render: (_, row) => row.id === selectedTypeId ? <Tag color="blue">Editing</Tag> : null
                          }
                        ]}
                      />
                    )}
                  </Card>
                </Col>
                <Col xs={24} lg={14}>
                  <Card
                    title={selectedTypeId ? `Model Prices — ${serviceTypes.find((t) => t.id === selectedTypeId)?.name ?? ''}` : 'Model Prices'}
                    size="small"
                    extra={
                      selectedTypeId ? (
                        <Button type="primary" size="small" loading={savingPrices} onClick={() => void saveModelPrices()}>
                          Save Prices
                        </Button>
                      ) : null
                    }
                  >
                    {!selectedTypeId ? (
                      <Typography.Text type="secondary">Click a service type on the left to set its per-model prices.</Typography.Text>
                    ) : modelPricesLoading ? (
                      <Typography.Text type="secondary">Loading…</Typography.Text>
                    ) : vehicleModels.length === 0 ? (
                      <Alert type="warning" message="No vehicle models defined. Add models in the Vehicle Models tab." />
                    ) : (
                      <>
                        <Table
                          rowKey="name"
                          size="small"
                          pagination={false}
                          dataSource={vehicleModels.filter((m) => m.isActive)}
                          columns={[
                            { title: 'Vehicle Model', dataIndex: 'name', width: 200 },
                            {
                              title: 'Price Override (PKR) — blank uses base price',
                              render: (_, vm: VehicleModelRow) => (
                                <Input
                                  type="number"
                                  min={0}
                                  step={50}
                                  placeholder={`Default: ${Number(serviceTypes.find((t) => t.id === selectedTypeId)?.basePrice ?? 0).toFixed(2)}`}
                                  value={priceEdits[vm.name] ?? ''}
                                  onChange={(e) => setPriceEdits((prev) => ({ ...prev, [vm.name]: e.target.value }))}
                                  style={{ width: 160 }}
                                  prefix="PKR"
                                />
                              )
                            }
                          ]}
                        />
                      </>
                    )}
                  </Card>
                </Col>
              </Row>
            )
          },
          ...(isSystemAdmin ? [{
            key: 'vehicle-models',
            label: 'Vehicle Models',
            children: (
              <Card
                title="Vehicle Models"
                loading={vehicleModelsLoading}
                extra={
                  <Space>
                    <Button onClick={loadVehicleModels}>Refresh</Button>
                    <Button
                      type="primary"
                      onClick={() => {
                        setEditModelTarget(null);
                        modelForm.resetFields();
                        setAddModelOpen(true);
                      }}
                    >
                      Add Model
                    </Button>
                  </Space>
                }
              >
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Platform-wide — models added here are available in all shops for service jobs, bookings, and model-wise pricing."
                />
                <Table<VehicleModelRow>
                  rowKey="id"
                  size="small"
                  dataSource={vehicleModels}
                  pagination={false}
                  columns={[
                    { title: 'Model Name', dataIndex: 'name' },
                    { title: 'Sort', dataIndex: 'sortOrder', width: 70 },
                    {
                      title: 'Status',
                      width: 90,
                      render: (_, row) => row.isActive ? <Tag color="green">Active</Tag> : <Tag>Inactive</Tag>
                    },
                    {
                      title: 'Action',
                      width: 140,
                      render: (_, row) => (
                        <Space size={4}>
                          <Button
                            size="small"
                            onClick={() => {
                              setEditModelTarget(row);
                              modelForm.setFieldsValue({ name: row.name, sortOrder: row.sortOrder, isActive: row.isActive });
                              setAddModelOpen(true);
                            }}
                          >
                            Edit
                          </Button>
                          <Popconfirm
                            title="Delete this vehicle model?"
                            description="This cannot be undone. Model prices linked to it will also be removed."
                            onConfirm={() => void deleteModel(row)}
                            okText="Delete"
                            okButtonProps={{ danger: true }}
                          >
                            <Button size="small" danger>Delete</Button>
                          </Popconfirm>
                        </Space>
                      )
                    }
                  ]}
                />
              </Card>
            )
          },
          {
            key: 'backup-restore',
            label: 'Backup Center',
            children: (
              <Card
                className="settings-backup-center"
                title="ERP Backup Center"
                loading={backupLoading}
                extra={(
                  <Space>
                    <Input
                      placeholder="Snapshot note, e.g. Before live day close"
                      value={backupNote}
                      onChange={(event) => setBackupNote(event.target.value)}
                      maxLength={240}
                      style={{ width: 320 }}
                    />
                    <Button onClick={() => void loadBackupStatus()}>Refresh</Button>
                    <Button type="primary" loading={backupCreating} onClick={() => void createBackupSnapshot()}>
                      Create Full ERP Backup
                    </Button>
                  </Space>
                )}
              >
                <div className="settings-backup-hero">
                  <div>
                    <Typography.Text className="settings-backup-eyebrow">Full ERP Safety Lane</Typography.Text>
                    <Typography.Title level={4} style={{ margin: '6px 0 6px' }}>
                      One backup for every shop, including 3S
                    </Typography.Title>
                    <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                      This snapshot captures the ERP database across shops, accounts, users, reports, approvals, audit trail,
                      and 3S showroom records. Restore remains CLI-only so live data cannot be overwritten from a browser click.
                    </Typography.Paragraph>
                  </div>
                  <Space wrap className="settings-backup-hero__badges">
                    <Tag color="green">Full ERP</Tag>
                    <Tag color="blue">3S Included</Tag>
                    <Tag color="purple">SHA-256 Verified</Tag>
                    <Tag color={backupStatus?.policy?.autoBackupEnabled ? 'cyan' : 'default'}>
                      {backupStatus?.policy?.autoBackupEnabled ? 'Daily Auto' : 'Manual Only'}
                    </Tag>
                    <Tag color={backupStatus?.policy?.mirrorEnabled ? 'green' : 'default'}>
                      {backupStatus?.policy?.mirrorEnabled ? 'Second Copy Ready' : 'Second Copy Not Set'}
                    </Tag>
                    <Tag color="gold">Restore CLI Guarded</Tag>
                  </Space>
                </div>

                <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
                  <Col xs={24} md={6}>
                    <Card size="small" className="settings-backup-metric">
                      <Typography.Text type="secondary">Latest Backup</Typography.Text>
                      <strong>
                        {backupStatus?.latestSnapshot
                          ? dayjs(backupStatus.latestSnapshot.createdAt).format('DD MMM, HH:mm')
                          : 'Not created'}
                      </strong>
                      <small>{backupStatus?.latestSnapshot?.note || 'Manual snapshot ready'}</small>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small" className="settings-backup-metric">
                      <Typography.Text type="secondary">Snapshots</Typography.Text>
                      <strong>{backupStatus?.totalSnapshots ?? 0}</strong>
                      <small>Retained in backup directory</small>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small" className="settings-backup-metric">
                      <Typography.Text type="secondary">Latest Coverage</Typography.Text>
                      <strong>{backupStatus?.latestSnapshot?.tableCount ?? 0}</strong>
                      <small>{(backupStatus?.latestSnapshot?.rowCount ?? 0).toLocaleString()} rows</small>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small" className="settings-backup-metric">
                      <Typography.Text type="secondary">Integrity</Typography.Text>
                      <strong>{backupStatus?.latestSnapshot?.checksumSha256 ? 'Verified' : 'Pending'}</strong>
                      <small>{backupStatus?.safety?.checksumAlgorithm?.toUpperCase() ?? 'SHA-256'} checksum</small>
                    </Card>
                  </Col>
                </Row>

                <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
                  <Col xs={24} lg={15}>
                    <Alert
                      type="info"
                      showIcon
                      message="Snapshot backups are active for the whole ERP."
                      description="The current server uses compressed JSON snapshots, so backup discipline works even when native PostgreSQL dump tools are not installed. Each new backup is written, read back, decompressed, parsed, and SHA-256 checksummed. Automatic daily backup and retention cleanup run from the API service; second-copy mirroring activates when a mirror directory is configured."
                    />
                  </Col>
                  <Col xs={24} lg={9}>
                    <Card size="small" className="settings-backup-tools-card">
                      <Space direction="vertical" size={8}>
                        <Typography.Text strong>Native Toolchain</Typography.Text>
                        {backupStatus?.nativeTools ? (
                          <Space wrap size={4}>
                            <Tag color={backupStatus.nativeTools.pgDump.available ? 'green' : 'default'}>pg_dump</Tag>
                            <Tag color={backupStatus.nativeTools.pgRestore.available ? 'green' : 'default'}>pg_restore</Tag>
                            <Tag color={backupStatus.nativeTools.psql.available ? 'green' : 'default'}>psql</Tag>
                          </Space>
                        ) : (
                          '-'
                        )}
                        <Typography.Text type="secondary">Optional native tools. ERP snapshot backup works without them.</Typography.Text>
                      </Space>
                    </Card>
                  </Col>
                </Row>

                <Descriptions bordered size="small" column={2} style={{ marginBottom: 16 }}>
                  <Descriptions.Item label="Coverage" span={2}>
                    <Space wrap>
                      {(backupStatus?.coverage?.includes ?? ['All ERP shops including 3S showroom shop']).map((item) => (
                        <Tag key={item} color={item.includes('3S') ? 'blue' : 'green'}>{item}</Tag>
                      ))}
                    </Space>
                  </Descriptions.Item>
                  <Descriptions.Item label="Backup Directory" span={2}>
                    {backupStatus?.backupDirectory ? (
                      <Typography.Text copyable={{ text: backupStatus.backupDirectory }}>
                        {backupStatus.backupDirectory}
                      </Typography.Text>
                    ) : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Automatic Schedule">
                    {backupStatus?.policy?.autoBackupEnabled
                      ? `Daily at ${backupStatus.policy.dailyTime} server time`
                      : 'Manual only'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Retention">
                    {backupStatus?.policy
                      ? `${backupStatus.policy.retentionDays} days, minimum ${backupStatus.policy.minSnapshots} snapshots`
                      : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Mirror Directory" span={2}>
                    {backupStatus?.policy?.mirrorDirectory ? (
                      <Typography.Text copyable={{ text: backupStatus.policy.mirrorDirectory }}>
                        {backupStatus.policy.mirrorDirectory}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="secondary">Not configured yet. Set PLATFORM_BACKUP_MIRROR_DIR to copy backups to another disk or synced folder.</Typography.Text>
                    )}
                  </Descriptions.Item>
                  <Descriptions.Item label="Database">
                    {backupStatus ? `${backupStatus.database.database} @ ${backupStatus.database.host}:${backupStatus.database.port}` : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Schema">{backupStatus?.database.schema ?? '-'}</Descriptions.Item>
                  <Descriptions.Item label="Create Command" span={2}>
                    {backupStatus?.createCommand ? <Typography.Text code copyable>{backupStatus.createCommand}</Typography.Text> : '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Restore Command" span={2}>
                    {backupStatus?.restoreCommandTemplate ? <Typography.Text code copyable>{backupStatus.restoreCommandTemplate}</Typography.Text> : '-'}
                  </Descriptions.Item>
                </Descriptions>

                <Alert
                  type="warning"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message="Restore stays CLI-only on purpose."
                  description="Restore is destructive, so the browser has no restore button. A responsible admin must run the printed restore command after taking a fresh safety backup and confirming the restore target."
                />

                <Table<BackupSnapshotRow>
                  rowKey="id"
                  size="small"
                  loading={backupLoading}
                  dataSource={backupStatus?.snapshots ?? []}
                  pagination={{ pageSize: 10 }}
                  locale={{ emptyText: 'No backup snapshots created yet.' }}
                  columns={[
                    {
                      title: 'Created',
                      width: 170,
                      render: (_, row) => dayjs(row.createdAt).format('DD MMM YY HH:mm')
                    },
                    {
                      title: 'Note',
                      render: (_, row) => row.note || <Typography.Text type="secondary">—</Typography.Text>
                    },
                    {
                      title: 'Created By',
                      width: 170,
                      render: (_, row) => row.createdBy?.fullName || row.createdBy?.username || '-'
                    },
                    {
                      title: 'Rows',
                      width: 90,
                      render: (_, row) => row.rowCount.toLocaleString()
                    },
                    {
                      title: 'Tables',
                      width: 90,
                      render: (_, row) => row.tableCount
                    },
                    {
                      title: 'Size',
                      width: 110,
                      render: (_, row) => formatBytes(row.compressedBytes)
                    },
                    {
                      title: 'Integrity',
                      width: 150,
                      render: (_, row) => row.checksumSha256 ? (
                        <Typography.Text copyable={{ text: row.checksumSha256 }}>
                          SHA {row.checksumSha256.slice(0, 8)}
                        </Typography.Text>
                      ) : (
                        <Tag>Legacy</Tag>
                      )
                    },
                    {
                      title: 'Second Copy',
                      width: 170,
                      render: (_, row) => {
                        if (row.mirrorError) {
                          return <Tag color="red">Mirror failed</Tag>;
                        }
                        const mirrorCopy = row.mirrorCopies?.[0];
                        if (!mirrorCopy) {
                          return <Typography.Text type="secondary">Not set</Typography.Text>;
                        }
                        return (
                          <Typography.Text copyable={{ text: mirrorCopy.filePath }}>
                            Mirror {dayjs(mirrorCopy.copiedAt).format('DD MMM HH:mm')}
                          </Typography.Text>
                        );
                      }
                    },
                    {
                      title: 'Snapshot File',
                      width: 340,
                      render: (_, row) => (
                        <Typography.Text
                          style={{ maxWidth: 320, display: 'block' }}
                          ellipsis={{ tooltip: row.filePath }}
                          copyable={{ text: row.filePath }}
                        >
                          {row.filePath}
                        </Typography.Text>
                      )
                    }
                  ]}
                />
              </Card>
            )
          },
          {
            key: 'audit-logs',
            label: 'Audit Logs',
            children: (
              <Card
                title="Audit Logs"
                extra={
                  <Space>
                    <InputNumber min={1} max={500} value={logLimit} onChange={(v) => setLogLimit(v || 200)} addonBefore="Limit" style={{ width: 160 }} />
                    <Select
                      allowClear
                      placeholder="Module"
                      value={auditModuleFilter}
                      onChange={(value) => setAuditModuleFilter(value)}
                      options={auditFilterOptions.modules.map((value) => ({ value, label: value }))}
                      style={{ width: 150 }}
                    />
                    <Select
                      allowClear
                      placeholder="Action"
                      value={auditActionFilter}
                      onChange={(value) => setAuditActionFilter(value)}
                      options={auditFilterOptions.actions.map((value) => ({ value, label: value }))}
                      style={{ width: 170 }}
                    />
                    <Select
                      allowClear
                      placeholder="Entity"
                      value={auditEntityFilter}
                      onChange={(value) => setAuditEntityFilter(value)}
                      options={auditFilterOptions.entities.map((value) => ({ value, label: value }))}
                      style={{ width: 180 }}
                    />
                    <Button onClick={() => void loadLogs()} loading={logsLoading}>Reload</Button>
                    <Input.Search
                      allowClear
                      placeholder="Search action, entity, shop, user..."
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      onSearch={(value) => void loadLogs(value)}
                      style={{ width: 260 }}
                    />
                  </Space>
                }
              >
                <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
                  <Col xs={24} md={6}>
                    <Card size="small">
                      <Typography.Text type="secondary">Visible Events</Typography.Text>
                      <div style={{ fontSize: 26, fontWeight: 700 }}>{auditSummary?.totalRows ?? 0}</div>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small">
                      <Typography.Text type="secondary">Actors</Typography.Text>
                      <div style={{ fontSize: 26, fontWeight: 700 }}>{auditSummary?.uniqueUsers ?? 0}</div>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small">
                      <Typography.Text type="secondary">Shops</Typography.Text>
                      <div style={{ fontSize: 26, fontWeight: 700 }}>{auditSummary?.uniqueShops ?? 0}</div>
                    </Card>
                  </Col>
                  <Col xs={24} md={6}>
                    <Card size="small">
                      <Typography.Text type="secondary">Top Module</Typography.Text>
                      <div style={{ fontSize: 18, fontWeight: 700 }}>
                        {auditSummary?.modules[0] ? `${auditSummary.modules[0].name} (${auditSummary.modules[0].count})` : '-'}
                      </div>
                    </Card>
                  </Col>
                </Row>
                <Table
                  rowKey="id"
                  size="small"
                  loading={logsLoading}
                  dataSource={logs}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: 'Time', dataIndex: 'createdAt', width: 150, render: (v: string) => dayjs(v).format('DD MMM YY HH:mm') },
                    {
                      title: 'Module',
                      dataIndex: 'module',
                      width: 130,
                      render: (value: string) => <Tag color="blue">{value}</Tag>
                    },
                    { title: 'Action', dataIndex: 'action', width: 180 },
                    {
                      title: 'Entity',
                      width: 180,
                      render: (_: unknown, row: AuditRow) => (
                        <div>
                          <div>{row.entity}</div>
                          {row.entityId ? (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {row.entityId}
                            </Typography.Text>
                          ) : null}
                        </div>
                      )
                    },
                    {
                      title: 'Shop',
                      width: 140,
                      render: (_: unknown, row: AuditRow) => row.shop?.code || row.shop?.name || '-'
                    },
                    {
                      title: 'User',
                      width: 160,
                      render: (_: unknown, row: AuditRow) => row.user?.fullName || row.user?.username || '-'
                    },
                    {
                      title: 'Details',
                      render: (_: unknown, row: AuditRow) => (
                        <Typography.Text
                          style={{ fontSize: 12, maxWidth: 340, display: 'block' }}
                          ellipsis={{ tooltip: JSON.stringify(row.details || {}) }}
                        >
                          {JSON.stringify(row.details || {})}
                        </Typography.Text>
                      )
                    }
                  ]}
                />
              </Card>
            )
          }] : [])
        ]}
      />

      {/* Shop Edit Modal */}
      <Modal
        open={shopModalOpen}
        title={editingShop ? `Edit Shop — ${editingShop.code}` : 'Edit Shop'}
        width={1380}
        className="settings-shop-modal"
        okText="Save Changes"
        confirmLoading={shopSubmitting}
        onOk={() => void submitShopForm()}
        onCancel={closeShopModal}
      >
        <Form form={shopForm} layout="vertical" className="settings-shop-form">
          <div className="settings-shop-layout">
            <Card size="small" title="Identity & Contact" className="settings-shop-panel">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item name="name" label="Shop Name" rules={[{ required: true, min: 2 }]} getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="phone" label="Phone">
                    <Input />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item name="address" label="Address" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="email" label="Email" style={{ marginBottom: 0 }}>
                    <Input />
                  </Form.Item>
                </Col>
              </Row>
            </Card>

            <Card size="small" title="Receipt / Invoice Print Settings" className="settings-shop-panel">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="receiptHeaderTitle"
                    label="Header Title"
                    tooltip="Shown at top of every invoice/receipt. Defaults to shop name."
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                  >
                    <Input placeholder="Defaults to shop name" maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="receiptHeaderSubtitle" label="Header Subtitle" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input placeholder="Optional tagline under title" maxLength={160} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="taxInvoiceNtn" label="Seller NTN" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input placeholder="NTN for sales tax invoice" maxLength={80} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="taxInvoiceStrn" label="Seller STRN" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input placeholder="Sales tax registration number" maxLength={80} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="taxInvoiceDefaultRate" label="Tax Invoice Rate">
                    <InputNumber min={0} max={100} precision={2} addonAfter="%" style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item name="receiptFooterLine1" label="Footer Line 1" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item name="receiptFooterLine2" label="Footer Line 2" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={4}>
                  <Form.Item name="receiptFooterLine3" label="Footer Line 3" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item
                    name="qrCaption"
                    label="QR Code Caption"
                    tooltip="Text below the QR code on all printed invoices. Default: 'Scan to Verify'"
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                    style={{ marginBottom: 0 }}
                  >
                    <Input placeholder="Scan to Verify" maxLength={60} />
                  </Form.Item>
                </Col>
              </Row>
            </Card>

            <Card size="small" title="Bank / Daily Sheet Defaults" className="settings-shop-panel">
              <Row gutter={12}>
                <Col xs={24} md={8}>
                  <Form.Item name="bankName" label="Bank Name" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="bankAccountName" label="Account Name" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={8}>
                  <Form.Item name="bankAccountNumber" label="Account Number" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                    <Input maxLength={120} />
                  </Form.Item>
                </Col>
              </Row>
            </Card>

            <Card size="small" title="Module & Capacity Settings" className="settings-shop-panel">
              <Space wrap size={[24, 12]} style={{ marginBottom: 16 }}>
                <Form.Item name="supportsWholesalePricing" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Wholesale Pricing</Checkbox>
                </Form.Item>
                <Form.Item name="supportsSales" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Sales Module</Checkbox>
                </Form.Item>
                <Form.Item name="supportsServices" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Services Module</Checkbox>
                </Form.Item>
                <Form.Item name="isActive" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Shop Active</Checkbox>
                </Form.Item>
              </Space>
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item name="maxPlatforms" label="Max Service Platforms">
                    <InputNumber min={0} max={200} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="overtimeLimitMinutes" label="Service Overtime Alert (minutes)" style={{ marginBottom: 0 }}>
                    <InputNumber min={30} max={1440} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
            </Card>
          </div>
        </Form>
      </Modal>

      {/* Add / Edit Vehicle Model Modal */}
      <Modal
        open={addModelOpen}
        title={editModelTarget ? `Edit Model — ${editModelTarget.name}` : 'Add Vehicle Model'}
        okText={editModelTarget ? 'Save Changes' : 'Add Model'}
        confirmLoading={addModelSubmitting}
        onOk={() => void submitAddModel()}
        onCancel={() => {
          setAddModelOpen(false);
          setEditModelTarget(null);
          modelForm.resetFields();
        }}
        width={400}
        destroyOnHidden
      >
        <Form form={modelForm} layout="vertical">
          <Form.Item
            name="name"
            label="Model Name"
            rules={[{ required: true, min: 1, max: 120 }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Select canonical vehicle model"
              options={VEHICLE_MODEL_OPTIONS}
            />
          </Form.Item>
          <Form.Item name="sortOrder" label="Sort Order" tooltip="Lower numbers appear first in lists">
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          {editModelTarget ? (
            <Form.Item name="isActive" valuePropName="checked">
              <Checkbox>Active</Checkbox>
            </Form.Item>
          ) : null}
        </Form>
      </Modal>

      {/* Copy Model Prices Modal */}
      <Modal
        open={copyPricesOpen}
        title="Copy Model Prices Between Shops"
        okText="Copy Prices"
        confirmLoading={copyingPrices}
        okButtonProps={{ disabled: !copySourceShopId || !copyTargetShopId || copySourceShopId === copyTargetShopId }}
        onOk={() => void submitCopyPrices()}
        onCancel={() => { setCopyPricesOpen(false); setCopySourceShopId(undefined); setCopyTargetShopId(undefined); }}
        width={460}
      >
        <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
          Copies all model-wise price overrides from the source shop to the target shop.
          Service types are matched by name — types with no name match are skipped.
        </Typography.Paragraph>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div style={{ marginBottom: 4, fontWeight: 500 }}>Copy FROM (source)</div>
            <Select
              placeholder="Select source shop"
              style={{ width: '100%' }}
              value={copySourceShopId}
              onChange={(v) => setCopySourceShopId(v)}
              options={serviceShopOptions}
            />
          </div>
          <div>
            <div style={{ marginBottom: 4, fontWeight: 500 }}>Copy TO (target)</div>
            <Select
              placeholder="Select target shop"
              style={{ width: '100%' }}
              value={copyTargetShopId}
              onChange={(v) => setCopyTargetShopId(v)}
              options={serviceShopOptions.filter((shop) => shop.value !== copySourceShopId)}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={aiModalOpen}
        title={editingAiModel ? `Edit AI Model — ${editingAiModel.name}` : 'Add AI Model'}
        okText={editingAiModel ? 'Save Changes' : 'Create AI Model'}
        confirmLoading={aiSubmitting}
        onOk={() => void submitAiModel()}
        onCancel={closeAiModal}
        width={1120}
        className="settings-ai-modal"
        destroyOnHidden
      >
        <Form form={aiForm} layout="vertical" className="settings-ai-form">
          <div className="settings-ai-layout">
            <Card size="small" title="Profile & Provider" className="settings-ai-panel">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item name="name" label="Profile Name" rules={[{ required: true, min: 2, max: 120 }]}>
                    <Input placeholder="e.g. OPENAI GPT-4.1 REPORTS" />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="provider" label="Provider" rules={[{ required: true }]}>
                    <Select
                      options={[
                        { value: 'OPENAI', label: 'OpenAI' },
                        { value: 'ANTHROPIC', label: 'Anthropic' },
                        { value: 'OLLAMA', label: 'Ollama' }
                      ]}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item name="model" label="Model" rules={[{ required: true, min: 1, max: 200 }]} style={{ marginBottom: 0 }}>
                    <Input placeholder="e.g. gpt-4.1-mini / claude-3-5-sonnet / llama3.1" />
                  </Form.Item>
                </Col>
              </Row>
            </Card>
            <Card size="small" title="Connection & Behavior" className="settings-ai-panel">
              <Form.Item
                name="apiKey"
                label={editingAiModel ? 'API Key (leave blank to keep)' : 'API Key'}
                tooltip="Required for OpenAI and Anthropic. Optional for Ollama."
              >
                <Input.Password placeholder={editingAiModel ? 'Leave blank to keep current key' : 'Paste API key if needed'} />
              </Form.Item>
              <Form.Item name="baseUrl" label="Base URL" tooltip="Optional override. Example: http://127.0.0.1:11434 for Ollama.">
                <Input placeholder="Optional custom base URL" />
              </Form.Item>
              <Form.Item name="systemPrompt" label="Extra System Prompt" style={{ marginBottom: 16 }}>
                <Input.TextArea rows={7} placeholder="Optional extra instructions for this model profile" />
              </Form.Item>
              <Space wrap size={[24, 12]}>
                <Form.Item name="isActive" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Active</Checkbox>
                </Form.Item>
                <Form.Item name="isDefault" valuePropName="checked" style={{ marginBottom: 0 }}>
                  <Checkbox>Make default</Checkbox>
                </Form.Item>
              </Space>
            </Card>
          </div>
        </Form>
      </Modal>
    </>
  );
}
