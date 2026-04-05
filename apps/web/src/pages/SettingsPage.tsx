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
import { useAuth } from '../context/AuthContext';

interface ShopRow {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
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

export function SettingsPage() {
  const { selectedShopId, shops: authShops, user } = useAuth();
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canEditPricing = isSystemAdmin || (user?.permissions.includes('service.manage') === true);

  // ── Audit ─────────────────────────────────────────────────────────────────
  const [logs, setLogs] = useState<any[]>([]);
  const [logLimit, setLogLimit] = useState(200);
  const [auditSearch, setAuditSearch] = useState('');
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

  const loadLogs = async () => {
    setLogsLoading(true);
    try {
      const res = await api.get('/settings/audit-logs', {
        params: { shopId: selectedShopId, limit: logLimit }
      });
      setLogs(res.data);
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

  const loadServiceTypes = async (shopId: string) => {
    setServiceTypesLoading(true);
    setSelectedTypeId(null);
    setModelPrices([]);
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
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'audit-logs') void loadLogs();
  }, [activeTab, selectedShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'pricing' && pricingShopId) void loadServiceTypes(pricingShopId);
  }, [pricingShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (selectedTypeId && vehicleModels.length > 0) void loadModelPrices(selectedTypeId);
  }, [selectedTypeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredLogs = useMemo(() => {
    const term = auditSearch.trim().toLowerCase();
    if (!term) return logs;
    return logs.filter((row) =>
      [row.createdAt, row.action, row.entity, row.entityId, row.user?.fullName, row.user?.username, JSON.stringify(row.details || {})]
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  }, [auditSearch, logs]);

  const openShopEdit = (shop: ShopRow) => {
    setEditingShop(shop);
    shopForm.setFieldsValue({
      name: shop.name,
      address: shop.address ?? '',
      phone: shop.phone ?? '',
      email: shop.email ?? '',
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
      closeShopModal();
      await loadShops();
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
      const res = await api.post<{ ok: boolean; copied: number; skipped: number }>('/services/copy-model-prices', {
        fromShopId: copySourceShopId,
        toShopId: copyTargetShopId
      });
      const { copied, skipped } = res.data;
      if (copied === 0 && skipped === 0) {
        message.warning('No model prices found in the source shop — set prices first, then copy.');
      } else if (copied === 0) {
        message.warning(`No service types matched by name (${skipped} skipped). Ensure both shops have the same service type names.`);
      } else {
        message.success(`Copied prices for ${copied} service type(s)${skipped > 0 ? `, ${skipped} skipped (no name match)` : ''}`);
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
                          options={serviceShops.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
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
            key: 'audit-logs',
            label: 'Audit Logs',
            children: (
              <Card
                title="Audit Logs"
                extra={
                  <Space>
                    <InputNumber min={1} max={500} value={logLimit} onChange={(v) => setLogLimit(v || 200)} addonBefore="Limit" style={{ width: 160 }} />
                    <Button onClick={loadLogs} loading={logsLoading}>Reload</Button>
                    <Input.Search
                      allowClear
                      placeholder="Search action, entity, user..."
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      style={{ width: 260 }}
                    />
                  </Space>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={logsLoading}
                  dataSource={filteredLogs}
                  pagination={{ pageSize: 20 }}
                  columns={[
                    { title: 'Time', dataIndex: 'createdAt', width: 150, render: (v: string) => dayjs(v).format('DD MMM YY HH:mm') },
                    { title: 'Action', dataIndex: 'action', width: 160 },
                    { title: 'Entity', dataIndex: 'entity', width: 120 },
                    { title: 'User', width: 130, render: (_: unknown, row: any) => row.user?.fullName || row.user?.username || '-' },
                    {
                      title: 'Details',
                      render: (_: unknown, row: any) => (
                        <Typography.Text style={{ fontSize: 12, maxWidth: 300, display: 'block' }} ellipsis={{ tooltip: JSON.stringify(row.details || {}) }}>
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
        width={760}
        okText="Save Changes"
        confirmLoading={shopSubmitting}
        onOk={() => void submitShopForm()}
        onCancel={closeShopModal}
      >
        <Form form={shopForm} layout="vertical">
          <Card size="small" title="Identity & Contact" style={{ marginBottom: 12 }}>
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="name" label="Shop Name" rules={[{ required: true, min: 2 }]}>
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="phone" label="Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="address" label="Address">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="email" label="Email">
                  <Input />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Receipt / Invoice Print Settings" style={{ marginBottom: 12 }}>
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="receiptHeaderTitle" label="Header Title" tooltip="Shown at top of every invoice/receipt. Defaults to shop name.">
                  <Input placeholder="Defaults to shop name" maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="receiptHeaderSubtitle" label="Header Subtitle">
                  <Input placeholder="Optional tagline under title" maxLength={160} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine1" label="Footer Line 1">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine2" label="Footer Line 2">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine3" label="Footer Line 3">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="qrCaption" label="QR Code Caption" tooltip="Text below the QR code on all printed invoices. Default: 'Scan to Verify'">
                  <Input placeholder="Scan to Verify" maxLength={60} />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Bank / Daily Sheet Defaults" style={{ marginBottom: 12 }}>
            <Row gutter={12}>
              <Col xs={24} md={8}>
                <Form.Item name="bankName" label="Bank Name">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="bankAccountName" label="Account Name">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="bankAccountNumber" label="Account Number">
                  <Input maxLength={120} />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Module & Capacity Settings">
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
                <Form.Item name="overtimeLimitMinutes" label="Service Overtime Alert (minutes)">
                  <InputNumber min={30} max={1440} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </Row>
          </Card>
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
        destroyOnClose
      >
        <Form form={modelForm} layout="vertical">
          <Form.Item name="name" label="Model Name" rules={[{ required: true, min: 1, max: 120 }]}>
            <Input placeholder="e.g. CD70, CB125F" />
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
              options={serviceShops.map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
            />
          </div>
          <div>
            <div style={{ marginBottom: 4, fontWeight: 500 }}>Copy TO (target)</div>
            <Select
              placeholder="Select target shop"
              style={{ width: '100%' }}
              value={copyTargetShopId}
              onChange={(v) => setCopyTargetShopId(v)}
              options={serviceShops
                .filter((s) => s.id !== copySourceShopId)
                .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
            />
          </div>
        </div>
      </Modal>
    </>
  );
}
