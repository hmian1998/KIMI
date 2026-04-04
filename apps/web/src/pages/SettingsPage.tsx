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
  Row,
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

export function SettingsPage() {
  const { selectedShopId, user } = useAuth();
  const isSystemAdmin = user?.roles.includes('System Admin') === true;

  // ── App config & audit ──────────────────────────────────────────────────
  const [appConfig, setAppConfig] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logLimit, setLogLimit] = useState(200);
  const [auditSearch, setAuditSearch] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);

  // ── Shops ────────────────────────────────────────────────────────────────
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [shopsLoading, setShopsLoading] = useState(false);
  const [editingShop, setEditingShop] = useState<ShopRow | null>(null);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [shopSubmitting, setShopSubmitting] = useState(false);
  const [shopForm] = Form.useForm();

  // ── Active tab ───────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState('shop-settings');

  const loadAppConfig = async () => {
    try {
      const res = await api.get('/settings/app-config');
      setAppConfig(res.data);
    } catch {
      // non-critical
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

  useEffect(() => {
    void loadAppConfig();
    if (isSystemAdmin) void loadShops();
  }, [selectedShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (activeTab === 'audit-logs') void loadLogs();
  }, [activeTab, selectedShopId]); // eslint-disable-line react-hooks/exhaustive-deps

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

  if (!isSystemAdmin) {
    return (
      <>
        <Typography.Title level={3}>Settings</Typography.Title>
        <Alert
          type="warning"
          showIcon
          message="System Admin access required"
          description="Full platform settings, shop configuration, and audit logs are restricted to System Admin."
        />
      </>
    );
  }

  return (
    <>
      <Typography.Title level={3} style={{ marginBottom: 4 }}>
        Super Admin Hub
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        Full platform control — shop identities, printable content, business details, audit trail.
      </Typography.Paragraph>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'shop-settings',
            label: 'Shop Settings',
            children: (
              <Card
                title="All Shops"
                loading={shopsLoading}
                extra={<Button onClick={loadShops}>Refresh</Button>}
              >
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="Click Edit on any shop to change its name, address, print header/footer, bank details, QR caption, or module settings."
                />
                <Table<ShopRow>
                  rowKey="id"
                  size="small"
                  dataSource={shops}
                  pagination={false}
                  scroll={{ x: 1100 }}
                  columns={[
                    { title: 'Code', dataIndex: 'code', width: 90 },
                    { title: 'Name', dataIndex: 'name', width: 160 },
                    { title: 'Address', dataIndex: 'address', width: 200 },
                    { title: 'Phone', dataIndex: 'phone', width: 130 },
                    {
                      title: 'Print Header',
                      width: 200,
                      render: (_, row) => row.receiptHeaderTitle || <Typography.Text type="secondary">{row.name}</Typography.Text>
                    },
                    {
                      title: 'QR Caption',
                      width: 130,
                      render: (_, row) => row.qrCaption || <Typography.Text type="secondary">Scan to Verify</Typography.Text>
                    },
                    {
                      title: 'Modules',
                      width: 180,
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
                      width: 100,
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
              <Card title="Print Configuration Overview" loading={shopsLoading}>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 12 }}
                  message="This shows all shops' current print configuration. Click Edit to update any shop."
                />
                {shops.map((shop) => (
                  <Card
                    key={shop.id}
                    size="small"
                    style={{ marginBottom: 12 }}
                    title={`${shop.code} — ${shop.name}`}
                    extra={<Button size="small" onClick={() => openShopEdit(shop)}>Edit Print Settings</Button>}
                  >
                    <Descriptions bordered size="small" column={2}>
                      <Descriptions.Item label="Header Title">{shop.receiptHeaderTitle || <Typography.Text type="secondary">Uses shop name</Typography.Text>}</Descriptions.Item>
                      <Descriptions.Item label="Header Subtitle">{shop.receiptHeaderSubtitle || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer Line 1">{shop.receiptFooterLine1 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer Line 2">{shop.receiptFooterLine2 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Footer Line 3">{shop.receiptFooterLine3 || '—'}</Descriptions.Item>
                      <Descriptions.Item label="QR Caption">{shop.qrCaption || <Typography.Text type="secondary">Scan to Verify</Typography.Text>}</Descriptions.Item>
                      <Descriptions.Item label="Bank Name">{shop.bankName || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Account Name">{shop.bankAccountName || '—'}</Descriptions.Item>
                      <Descriptions.Item label="Account Number">{shop.bankAccountNumber || '—'}</Descriptions.Item>
                    </Descriptions>
                  </Card>
                ))}
              </Card>
            )
          },
          {
            key: 'system-config',
            label: 'System Config',
            children: (
              <Card title="Application Configuration">
                <Typography.Paragraph type="secondary">
                  Read-only environment configuration. Contact your deployment admin to change these values.
                </Typography.Paragraph>
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap', background: '#fafafa', padding: 16, borderRadius: 6 }}>
                  {JSON.stringify(appConfig, null, 2)}
                </pre>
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
                      style={{ width: 280 }}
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
                    {
                      title: 'Time',
                      dataIndex: 'createdAt',
                      width: 160,
                      render: (v: string) => dayjs(v).format('DD MMM YY HH:mm')
                    },
                    { title: 'Action', dataIndex: 'action', width: 160 },
                    { title: 'Entity', dataIndex: 'entity', width: 130 },
                    { title: 'Entity ID', dataIndex: 'entityId', width: 130, render: (v: string) => v?.slice(0, 8) + '…' },
                    { title: 'User', width: 140, render: (_: unknown, row: any) => row.user?.fullName || row.user?.username || '-' },
                    {
                      title: 'Details',
                      render: (_: unknown, row: any) => (
                        <Typography.Text
                          style={{ fontSize: 12, maxWidth: 320, display: 'block' }}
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
          }
        ]}
      />

      {/* Shop Edit Modal */}
      <Modal
        open={shopModalOpen}
        title={editingShop ? `Edit Shop — ${editingShop.code}` : 'Edit Shop'}
        width={760}
        okText="Save Changes"
        confirmLoading={shopSubmitting}
        onOk={submitShopForm}
        onCancel={closeShopModal}
        destroyOnClose
      >
        <Form form={shopForm} layout="vertical" preserve={false}>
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

          <Card size="small" title="Module & Capacity Settings" style={{ marginBottom: 12 }}>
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
    </>
  );
}
