import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  message
} from 'antd';
import {
  ApartmentOutlined,
  BarChartOutlined,
  CarOutlined,
  DollarOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ShopOutlined,
  TeamOutlined,
  WalletOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { AuthUser } from '../types';
import './ShowroomPage.css';

type ShowroomScreenKey =
  | 'pos'
  | 'bookings'
  | 'customers'
  | 'inventory'
  | 'purchases'
  | 'quotations'
  | 'corporate'
  | 'installments'
  | 'stc'
  | 'dvrs'
  | 'payments'
  | 'expenses'
  | 'daily'
  | 'reports'
  | 'designer'
  | 'settings';

type ShowroomRecordType =
  | 'MODEL_MASTER'
  | 'CUSTOMER'
  | 'INVENTORY_UNIT'
  | 'PURCHASE_ORDER'
  | 'DELIVERY_ORDER'
  | 'BOOKING'
  | 'POS_SALE'
  | 'PAYMENT'
  | 'RECEIVABLE'
  | 'EXPENSE'
  | 'DAILY_BOOK'
  | 'DAILY_VOUCHER'
  | 'QUOTATION'
  | 'CORPORATE_SALE'
  | 'CORPORATE_INVOICE'
  | 'INSTALLMENT_CASE'
  | 'DVRS_CASE'
  | 'SECOND_HAND_PURCHASE'
  | 'SECOND_HAND_SALE'
  | 'PRINT_TEMPLATE'
  | 'REPORT_SNAPSHOT'
  | 'SETTING_CHANGE';

type ShowroomModuleKey =
  | 'dashboard'
  | 'models'
  | 'customers'
  | 'inventory'
  | 'purchases'
  | 'delivery'
  | 'bookings'
  | 'pos-sales'
  | 'payments'
  | 'receivables'
  | 'expenses'
  | 'daily-books'
  | 'quotations'
  | 'corporate'
  | 'installments'
  | 'dvrs'
  | 'second-hand'
  | 'print-designer'
  | 'reports'
  | 'settings';

interface ShowroomModule {
  key: ShowroomModuleKey;
  label: string;
  shortLabel: string;
  recordType: ShowroomRecordType;
  description: string;
  oldFeature: string;
  financeSensitive?: boolean;
}

interface ShowroomRecord {
  id: string;
  shopId: string;
  recordType: ShowroomRecordType;
  recordNo: string;
  title: string;
  partyName?: string | null;
  status: string;
  amountTotal: string | number;
  recordDate: string;
  updatedAt: string;
  notes?: string | null;
  payload?: Record<string, unknown> | null;
}

interface ShowroomVoucherLine {
  id?: string;
  accountCode: string;
  accountName: string;
  debit: string | number;
  credit: string | number;
  memo?: string | null;
}

interface ShowroomVoucher {
  id: string;
  voucherNo: string;
  voucherDate: string;
  narration: string;
  status: 'DRAFT' | 'POSTED' | 'VOID';
  totalDebit: string | number;
  totalCredit: string | number;
  lines: ShowroomVoucherLine[];
}

interface ShowroomSummaryResponse {
  shop: {
    id: string;
    code: string;
    name: string;
  };
  availableShowroomShops: Array<{ id: string; code: string; name: string }>;
  modules: ShowroomModule[];
  recordCounts: Partial<Record<ShowroomRecordType, { count: number; amountTotal: number }>>;
  latestRecords: ShowroomRecord[];
  voucherSummary: Record<string, { count: number; amountTotal: number }>;
  summary: {
    pendingApprovals: number;
    motorcycleStock: number;
    openPurchases: number;
    pendingReceipts: number;
    postedVouchers: number;
  };
  boundaries: string[];
}

interface ShowroomRecordsResponse {
  rows: ShowroomRecord[];
  total: number;
}

interface ShowroomVouchersResponse {
  rows: ShowroomVoucher[];
  total: number;
}

const screenMeta: Record<ShowroomScreenKey, { moduleKey: ShowroomModuleKey; label: string; icon: ReactNode }> = {
  pos: { moduleKey: 'pos-sales', label: 'POS Sales', icon: <DollarOutlined /> },
  bookings: { moduleKey: 'bookings', label: 'Bookings', icon: <FileDoneOutlined /> },
  customers: { moduleKey: 'customers', label: 'Customers', icon: <TeamOutlined /> },
  inventory: { moduleKey: 'inventory', label: 'Inventory', icon: <CarOutlined /> },
  purchases: { moduleKey: 'purchases', label: 'Purchases', icon: <ShopOutlined /> },
  quotations: { moduleKey: 'quotations', label: 'Quotations', icon: <FileTextOutlined /> },
  corporate: { moduleKey: 'corporate', label: 'Corporate Sales', icon: <ApartmentOutlined /> },
  installments: { moduleKey: 'installments', label: 'Installments', icon: <SafetyCertificateOutlined /> },
  stc: { moduleKey: 'second-hand', label: 'STC', icon: <DollarOutlined /> },
  dvrs: { moduleKey: 'dvrs', label: 'DVRS', icon: <FileTextOutlined /> },
  payments: { moduleKey: 'payments', label: 'Payments', icon: <WalletOutlined /> },
  expenses: { moduleKey: 'expenses', label: 'Expenses', icon: <FileTextOutlined /> },
  daily: { moduleKey: 'daily-books', label: 'Daily Report', icon: <FileTextOutlined /> },
  reports: { moduleKey: 'reports', label: 'Reports', icon: <BarChartOutlined /> },
  designer: { moduleKey: 'print-designer', label: 'Print Designer', icon: <FileTextOutlined /> },
  settings: { moduleKey: 'settings', label: 'Settings', icon: <SettingOutlined /> }
};

const screenKeys = Object.keys(screenMeta) as ShowroomScreenKey[];
const money = new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 });

function getScreenFromSearch(search: string): ShowroomScreenKey {
  const requested = new URLSearchParams(search).get('screen') as ShowroomScreenKey | null;
  return requested && screenKeys.includes(requested) ? requested : 'pos';
}

function formatMoney(value: unknown) {
  const numeric = Number(value ?? 0);
  return `Rs ${money.format(Number.isFinite(numeric) ? numeric : 0)}`;
}

function statusColor(status: string) {
  const normalized = status.toUpperCase();
  if (normalized.includes('POST') || normalized.includes('APPROVED') || normalized.includes('COMPLETE')) return 'green';
  if (normalized.includes('PENDING') || normalized.includes('OPEN')) return 'gold';
  if (normalized.includes('REJECT') || normalized.includes('VOID') || normalized.includes('CANCEL')) return 'red';
  return 'blue';
}

function canSeeShowroomScreen(screen: ShowroomScreenKey, user: AuthUser | null) {
  if (!user) return false;
  const roleText = user.roles.join(' ').toLowerCase();
  const username = user.username.trim().toLowerCase();
  const isAdmin = user.roles.includes('System Admin') || roleText.includes('admin');
  if (isAdmin) return true;
  if (screen === 'designer') return false;

  const allowed = new Set<ShowroomScreenKey>();
  const add = (keys: ShowroomScreenKey[]) => keys.forEach((key) => allowed.add(key));
  const hasShowroomPermission = user.permissions.includes('showroom.manage');
  const isInstallments = roleText.includes('installment');
  const isCorporate = roleText.includes('corporate');
  const isAccounts = roleText.includes('account');
  const isStore = roleText.includes('inventory') || roleText.includes('store');
  const isOperations = roleText.includes('operation') || roleText.includes('purchase') || roleText.includes('sales manager');
  const isGeneralShowroomUser = hasShowroomPermission && !isInstallments && !isCorporate && !isAccounts && !isStore;

  if (isInstallments) add(['customers', 'installments', 'payments', 'expenses', 'daily', 'reports']);
  if (isCorporate) add(['quotations', 'corporate', 'expenses', 'daily', 'reports']);
  if (isAccounts) add(['quotations', 'payments', 'expenses', 'daily', 'reports']);
  if (isStore) add(['inventory', 'purchases', 'daily', 'reports']);
  if (isOperations || isGeneralShowroomUser) {
    add(['pos', 'bookings', 'customers', 'inventory', 'purchases', 'quotations', 'dvrs', 'payments', 'expenses', 'daily', 'reports']);
  }
  if (roleText.includes('stc')) add(['stc']);
  if (username === 'shaban') add(['settings']);

  return allowed.has(screen);
}

export function ShowroomPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, token, shops, selectedShopId, setSelectedShopId } = useAuth();
  const [summary, setSummary] = useState<ShowroomSummaryResponse | null>(null);
  const [records, setRecords] = useState<ShowroomRecord[]>([]);
  const [vouchers, setVouchers] = useState<ShowroomVoucher[]>([]);
  const [loading, setLoading] = useState(false);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [vouchersLoading, setVouchersLoading] = useState(false);
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [voucherDrawerOpen, setVoucherDrawerOpen] = useState(false);
  const [recordForm] = Form.useForm();
  const [voucherForm] = Form.useForm();

  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [selectedShopId, shops]);
  const accessibleShowroomShops = useMemo(() => shops.filter((shop) => shop.supportsShowroom), [shops]);
  const requestedScreen = useMemo(() => getScreenFromSearch(location.search), [location.search]);
  const visibleScreenKeys = useMemo(() => {
    const filtered = screenKeys.filter((key) => canSeeShowroomScreen(key, user));
    return filtered.length > 0 ? filtered : screenKeys;
  }, [user]);
  const screen = visibleScreenKeys.includes(requestedScreen) ? requestedScreen : (visibleScreenKeys[0] ?? 'pos');
  const activeMeta = screenMeta[screen];
  const activeModule = useMemo(
    () => summary?.modules.find((item) => item.key === activeMeta.moduleKey) ?? null,
    [activeMeta.moduleKey, summary?.modules]
  );
  const activeRecordType = activeModule?.recordType ?? 'POS_SALE';
  const isShowroomShopSelected = Boolean(selectedShop?.supportsShowroom && selectedShopId);
  const liveFrameSrc = useMemo(() => {
    const params = new URLSearchParams({
      screen,
      embedded: '1'
    });
    if (token) params.set('erpToken', token);
    if (selectedShopId) params.set('shopId', selectedShopId);
    return `/showroom-legacy/?${params.toString()}`;
  }, [screen, selectedShopId, token]);

  useEffect(() => {
    if (requestedScreen !== screen) {
      navigate(`/showroom?screen=${screen}`, { replace: true });
    }
  }, [navigate, requestedScreen, screen]);

  const navigateScreen = (nextScreen: ShowroomScreenKey) => {
    navigate(`/showroom?screen=${nextScreen}`);
  };

  const loadSummary = useCallback(async () => {
    if (!selectedShopId || !isShowroomShopSelected) return;
    setLoading(true);
    try {
      const response = await api.get<ShowroomSummaryResponse>('/showroom/summary', { params: { shopId: selectedShopId } });
      setSummary(response.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load 3S showroom summary.'));
    } finally {
      setLoading(false);
    }
  }, [isShowroomShopSelected, selectedShopId]);

  const loadRecords = useCallback(async () => {
    if (!selectedShopId || !isShowroomShopSelected || !activeRecordType) return;
    setRecordsLoading(true);
    try {
      const response = await api.get<ShowroomRecordsResponse>('/showroom/records', {
        params: { shopId: selectedShopId, recordType: activeRecordType }
      });
      setRecords(response.data.rows ?? []);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load 3S records.'));
    } finally {
      setRecordsLoading(false);
    }
  }, [activeRecordType, isShowroomShopSelected, selectedShopId]);

  const loadVouchers = useCallback(async () => {
    if (!selectedShopId || !isShowroomShopSelected) return;
    setVouchersLoading(true);
    try {
      const response = await api.get<ShowroomVouchersResponse>('/showroom/vouchers', { params: { shopId: selectedShopId } });
      setVouchers(response.data.rows ?? []);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to load 3S vouchers.'));
    } finally {
      setVouchersLoading(false);
    }
  }, [isShowroomShopSelected, selectedShopId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    if (screen === 'payments' || screen === 'expenses' || screen === 'daily' || screen === 'reports') {
      void loadVouchers();
    }
  }, [loadVouchers, screen]);

  const openRecordModal = () => {
    recordForm.resetFields();
    recordForm.setFieldsValue({
      status: 'DRAFT',
      amountTotal: 0,
      recordDate: dayjs().format('YYYY-MM-DD')
    });
    setRecordModalOpen(true);
  };

  const createRecord = async () => {
    const values = await recordForm.validateFields();
    try {
      await api.post('/showroom/records', {
        shopId: selectedShopId,
        recordType: activeRecordType,
        ...values,
        payload: {
          sourceScreen: screen,
          captureMode: 'ERP_NATIVE_UI'
        }
      });
      message.success('3S record saved.');
      setRecordModalOpen(false);
      await Promise.all([loadSummary(), loadRecords()]);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save 3S record.'));
    }
  };

  const createVoucher = async () => {
    const values = await voucherForm.validateFields();
    try {
      await api.post('/showroom/vouchers', {
        shopId: selectedShopId,
        status: values.status,
        narration: values.narration,
        source: activeRecordType,
        lines: values.lines
      });
      message.success('Balanced 3S voucher saved.');
      setVoucherDrawerOpen(false);
      voucherForm.resetFields();
      await Promise.all([loadSummary(), loadVouchers()]);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save voucher.'));
    }
  };

  if (shops.length > 0 && accessibleShowroomShops.length === 0) {
    return (
      <main className="showroom-native-page">
        <Card className="showroom-empty-card">
          <Typography.Title level={3}>3S Showroom</Typography.Title>
          <Alert
            type="warning"
            showIcon
            message="No active 3S showroom shop is assigned"
            description="Enable or assign a shop with 3S Showroom capability. This module now runs inside the Business ERP UI, not the old separate shell."
          />
          <Button type="primary" onClick={() => navigate('/shops-admin')}>
            Open Shop Setup
          </Button>
        </Card>
      </main>
    );
  }

  if (shops.length > 0 && !isShowroomShopSelected) {
    return (
      <main className="showroom-native-page">
        <Card className="showroom-empty-card">
          <Typography.Text className="showroom-native-eyebrow">ERP Native 3S</Typography.Text>
          <Typography.Title level={3}>Select the 3S showroom shop</Typography.Title>
          <Typography.Paragraph type="secondary">
            3S is now treated as a shop inside Business ERP. Select the showroom shop here, or use the main header shop selector.
          </Typography.Paragraph>
          <Space wrap>
            {accessibleShowroomShops.map((shop) => (
              <Button key={shop.id} type="primary" onClick={() => setSelectedShopId(shop.id)}>
                {shop.code} - {shop.name}
              </Button>
            ))}
          </Space>
        </Card>
      </main>
    );
  }

  if (isShowroomShopSelected) {
    return (
      <main className="showroom-native-page showroom-native-page--live">
        <section className="showroom-live-frame-card">
          <iframe
            key={liveFrameSrc}
            title={`3S Showroom ${activeMeta.label}`}
            src={liveFrameSrc}
            className="showroom-live-frame"
            allow="clipboard-read; clipboard-write"
          />
        </section>
      </main>
    );
  }

  return (
    <main className="showroom-native-page">
      <section className="showroom-native-hero">
        <div className="showroom-native-hero__copy">
          <Typography.Text className="showroom-native-eyebrow">3S Showroom Shop</Typography.Text>
          <Typography.Title level={2}>{activeMeta.label}</Typography.Title>
          <Typography.Paragraph>
            {activeModule?.description ?? 'Native Business ERP screen for 3S showroom operations, approvals, finance discipline, and reporting.'}
          </Typography.Paragraph>
        </div>
        <div className="showroom-native-hero__actions">
          <Tag color="blue">{selectedShop ? `${selectedShop.code} - ${selectedShop.name}` : '3S Shop'}</Tag>
          <Button onClick={() => void Promise.all([loadSummary(), loadRecords(), loadVouchers()])}>Refresh</Button>
          <Button type="primary" onClick={openRecordModal}>New {activeMeta.label}</Button>
        </div>
      </section>

      <div className="showroom-native-nav" role="tablist" aria-label="3S showroom screens">
        {visibleScreenKeys.map((key) => {
          const meta = screenMeta[key];
          return (
            <button
              type="button"
              key={key}
              className={`showroom-native-nav__item ${screen === key ? 'showroom-native-nav__item--active' : ''}`}
              onClick={() => navigateScreen(key)}
            >
              {meta.icon}
              <span>{meta.label}</span>
            </button>
          );
        })}
      </div>

      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <Card className="showroom-kpi-card">
            <Statistic title="Motorcycle Stock" value={summary?.summary.motorcycleStock ?? 0} loading={loading} />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="showroom-kpi-card">
            <Statistic title="Open Purchases" value={summary?.summary.openPurchases ?? 0} loading={loading} />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="showroom-kpi-card">
            <Statistic title="Pending Receipts" value={summary?.summary.pendingReceipts ?? 0} loading={loading} />
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <Card className="showroom-kpi-card showroom-kpi-card--approval">
            <Statistic title="Admin Approvals" value={summary?.summary.pendingApprovals ?? 0} loading={loading} />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} className="showroom-workbench-row">
        <Col xs={24} xl={16}>
          <Card
            title={
              <Space wrap>
                <span>{activeMeta.label} Register</span>
                <Badge count={records.length} overflowCount={999} />
              </Space>
            }
            extra={activeModule?.financeSensitive ? <Tag color="red">Strict finance checks</Tag> : <Tag color="green">ERP native</Tag>}
          >
            <Table
              rowKey="id"
              size="middle"
              loading={recordsLoading}
              dataSource={records}
              pagination={{ pageSize: 8, showSizeChanger: false }}
              scroll={{ x: 820 }}
              columns={[
                { title: 'No', dataIndex: 'recordNo', width: 150, fixed: 'left' },
                { title: 'Title', dataIndex: 'title', ellipsis: true },
                { title: 'Party', dataIndex: 'partyName', width: 180, render: (value) => value || '-' },
                { title: 'Status', dataIndex: 'status', width: 120, render: (value) => <Tag color={statusColor(String(value))}>{String(value)}</Tag> },
                { title: 'Amount', dataIndex: 'amountTotal', width: 130, align: 'right', render: formatMoney },
                { title: 'Date', dataIndex: 'recordDate', width: 130, render: (value) => dayjs(value).format('DD MMM YYYY') }
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card title="System Links" className="showroom-system-card">
              <Descriptions column={1} size="small">
                <Descriptions.Item label="Old feature map">{activeModule?.oldFeature ?? activeMeta.label}</Descriptions.Item>
                <Descriptions.Item label="Native record type">{activeRecordType}</Descriptions.Item>
                <Descriptions.Item label="Records in this screen">
                  {summary?.recordCounts?.[activeRecordType]?.count ?? 0}
                </Descriptions.Item>
                <Descriptions.Item label="Amount total">
                  {formatMoney(summary?.recordCounts?.[activeRecordType]?.amountTotal ?? 0)}
                </Descriptions.Item>
              </Descriptions>
            </Card>
            <Card
              title="Voucher Discipline"
              extra={<Button size="small" onClick={() => setVoucherDrawerOpen(true)}>New Voucher</Button>}
            >
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Alert
                  type="success"
                  showIcon
                  message="No plus/minus shortcuts"
                  description="3S vouchers must have non-negative balanced debit/credit lines before posting."
                />
                <Table
                  rowKey="id"
                  size="small"
                  loading={vouchersLoading}
                  dataSource={vouchers.slice(0, 5)}
                  pagination={false}
                  columns={[
                    { title: 'Voucher', dataIndex: 'voucherNo', ellipsis: true },
                    { title: 'Status', dataIndex: 'status', width: 90, render: (value) => <Tag color={statusColor(String(value))}>{String(value)}</Tag> },
                    { title: 'Debit', dataIndex: 'totalDebit', width: 100, align: 'right', render: formatMoney }
                  ]}
                />
              </Space>
            </Card>
          </Space>
        </Col>
      </Row>

      <Card title="3S Control Boundaries" className="showroom-boundary-card">
        <Row gutter={[12, 12]}>
          {(summary?.boundaries ?? []).map((boundary) => (
            <Col xs={24} md={12} key={boundary}>
              <Alert type="info" showIcon message={boundary} />
            </Col>
          ))}
        </Row>
      </Card>

      <Modal
        title={`New ${activeMeta.label}`}
        open={recordModalOpen}
        onCancel={() => setRecordModalOpen(false)}
        onOk={() => void createRecord()}
        okText="Save in 3S"
        destroyOnClose
      >
        <Form form={recordForm} layout="vertical">
          <Form.Item name="title" label="Title" rules={[{ required: true, message: 'Enter title' }]}>
            <Input placeholder={`${activeMeta.label} title`} />
          </Form.Item>
          <Form.Item name="partyName" label="Customer / Vendor / Party">
            <Input placeholder="Optional party name" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="status" label="Status" rules={[{ required: true }]}>
                <Select options={['DRAFT', 'OPEN', 'PENDING', 'POSTED', 'COMPLETED'].map((value) => ({ value, label: value }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="amountTotal" label="Amount" rules={[{ required: true }]}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="recordDate" label="Record Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={3} placeholder="Optional clean note" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        title="Balanced 3S Voucher"
        open={voucherDrawerOpen}
        onClose={() => setVoucherDrawerOpen(false)}
        width={720}
        extra={<Button type="primary" onClick={() => void createVoucher()}>Save Voucher</Button>}
      >
        <Alert
          type="warning"
          showIcon
          message="Voucher must balance exactly"
          description="Debit and credit totals must match. Lines cannot carry both debit and credit, and negative amounts are blocked by the backend."
          style={{ marginBottom: 16 }}
        />
        <Form
          form={voucherForm}
          layout="vertical"
          initialValues={{
            status: 'DRAFT',
            lines: [
              { accountCode: '', accountName: '', debit: 0, credit: 0 },
              { accountCode: '', accountName: '', debit: 0, credit: 0 }
            ]
          }}
        >
          <Form.Item name="narration" label="Narration" rules={[{ required: true, message: 'Enter narration' }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="status" label="Status">
            <Select options={[{ value: 'DRAFT' }, { value: 'POSTED' }]} />
          </Form.Item>
          <Form.List name="lines">
            {(fields, { add, remove }) => (
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {fields.map((field, index) => (
                  <Card key={field.key} size="small" title={`Line ${index + 1}`} extra={fields.length > 2 ? <Button size="small" danger onClick={() => remove(field.name)}>Remove</Button> : null}>
                    <Row gutter={10}>
                      <Col xs={24} md={6}>
                        <Form.Item name={[field.name, 'accountCode']} label="Code" rules={[{ required: true }]}>
                          <Input />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name={[field.name, 'accountName']} label="Account" rules={[{ required: true }]}>
                          <Input />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={5}>
                        <Form.Item name={[field.name, 'debit']} label="Debit">
                          <InputNumber min={0} precision={2} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col xs={12} md={5}>
                        <Form.Item name={[field.name, 'credit']} label="Credit">
                          <InputNumber min={0} precision={2} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item name={[field.name, 'memo']} label="Memo">
                      <Input />
                    </Form.Item>
                  </Card>
                ))}
                <Button onClick={() => add({ accountCode: '', accountName: '', debit: 0, credit: 0 })}>Add Voucher Line</Button>
              </Space>
            )}
          </Form.List>
        </Form>
      </Drawer>
    </main>
  );
}
