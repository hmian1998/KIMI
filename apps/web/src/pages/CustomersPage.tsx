import { Alert, Button, Card, Checkbox, Col, Descriptions, Form, Input, Modal, Popconfirm, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { formatVehicleModelValue } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { openPrintDocument } from '../utils/print';
import { CUSTOMER_PHONE_MESSAGE, CUSTOMER_PHONE_REGEX, formatCustomerPhoneInput } from '../utils/customer';
import { CNIC_MESSAGE, CNIC_REGEX, formatCnicInput } from '../utils/cnic';
import { toUppercaseValue } from '../utils/text';
import './CustomersPage.css';

interface Customer {
  id: string;
  code: string;
  businessName: string;
  fullName: string;
  phone: string;
  cnic?: string;
  ntn?: string | null;
  strn?: string | null;
  email?: string;
  address?: string;
  region?: string;
  salesManagerName?: string;
  isArchived?: boolean;
  archivedAt?: string | null;
}

interface CustomerDeleteRequest {
  id: string;
  reason: string;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  actionTaken?: 'ARCHIVED' | 'DELETED' | null;
  createdAt: string;
  reviewedAt?: string | null;
  customer?: Customer | null;
  requestedBy?: { fullName?: string | null; username?: string | null } | null;
  reviewedBy?: { fullName?: string | null; username?: string | null } | null;
}

interface CustomerHistorySaleItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  part?: { code?: string | null; name?: string | null } | null;
}

interface CustomerHistorySale {
  id: string;
  invoiceNo: string;
  saleDate: string;
  status: string;
  netTotal: number;
  paidTotal: number;
  dueTotal: number;
  serviceJob?: { id: string; jobNo: string; vehicleRegistrationNo?: string | null } | null;
  items: CustomerHistorySaleItem[];
}

interface CustomerHistoryServiceJob {
  id: string;
  jobNo: string;
  status: string;
  openedAt: string;
  grandTotal: number;
  vehicleRegistrationNo?: string | null;
  vehicleModel?: string | null;
  platform?: { name?: string | null } | null;
  serviceType?: { name?: string | null } | null;
  sale?: {
    id: string;
    invoiceNo: string;
    netTotal: number;
    paidTotal: number;
    dueTotal: number;
  } | null;
}

interface CustomerHistoryWarranty {
  id: string;
  status: string;
  createdAt: string;
  claims?: Array<{ id: string }>;
}

interface CustomerHistoryOnlineOrder {
  id: string;
  orderNo?: string | null;
  orderDate: string;
  status: string;
  totalAmount?: number | null;
}

interface CustomerHistoryResponse {
  customer: Customer;
  sales: CustomerHistorySale[];
  serviceJobs: CustomerHistoryServiceJob[];
  warranties: CustomerHistoryWarranty[];
  onlineOrders: CustomerHistoryOnlineOrder[];
}

interface CustomerRetentionReason {
  key: 'OPEN_COMPLAINT' | 'WARRANTY_EXPIRING' | 'INACTIVE';
  label: string;
  detail: string;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
}

interface CustomerRetentionRow {
  customerId: string;
  customerCode: string;
  businessName: string;
  fullName: string;
  phone: string;
  region?: string | null;
  salesManagerName?: string | null;
  lastActivityAt?: string | null;
  daysSinceActivity: number | null;
  nextWarrantyExpiryAt?: string | null;
  upcomingWarrantyCount: number;
  openComplaintCount: number;
  oldestComplaintAt?: string | null;
  historyCounts: {
    sales: number;
    serviceJobs: number;
    warranties: number;
    onlineOrders: number;
  };
  highestPriority: 'HIGH' | 'MEDIUM' | 'LOW';
  reasons: CustomerRetentionReason[];
  suggestedAction: string;
}

interface CustomerRetentionResponse {
  thresholds: {
    inactiveDays: number;
    warrantyDays: number;
    complaintHours: number;
  };
  summary: {
    totalCustomers: number;
    atRiskCustomers: number;
    inactiveCustomers: number;
    warrantyDueCustomers: number;
    complaintFollowUps: number;
    highPriorityCustomers: number;
  };
  rows: CustomerRetentionRow[];
}

function isCustomerRetentionFilter(
  value: string | null | undefined
): value is CustomerRetentionReason['key'] {
  return value === 'OPEN_COMPLAINT' || value === 'WARRANTY_EXPIRING' || value === 'INACTIVE';
}

interface InvoiceViewSale {
  id: string;
  invoiceNo: string;
  status: string;
  saleDate: string;
  netTotal: number | string;
  paidTotal: number | string;
  dueTotal: number | string;
  subTotal: number | string;
  discountTotal: number | string;
  taxTotal: number | string;
  paymentMethod?: string | null;
  pricingMode?: string | null;
  notes?: string | null;
  customer?: {
    fullName?: string | null;
    businessName?: string | null;
    phone?: string | null;
  } | null;
  shop?: {
    code?: string | null;
    name?: string | null;
  } | null;
  serviceJob?: {
    jobNo?: string | null;
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  } | null;
  items?: Array<{
    id: string;
    description: string;
    quantity: number;
    unitPrice: number | string;
    discount?: number | string;
    lineTotal: number | string;
    part?: { code?: string | null; name?: string | null } | null;
  }>;
}

interface CustomerFeedback {
  type: 'success' | 'error';
  message: string;
}

interface EmployeeOption {
  id: string;
  fullName: string;
  designation?: string | null;
  department?: string | null;
  isActive?: boolean;
  useInSalesManagerDropdown?: boolean;
}

function money(value: number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

function formatDateTime(value?: string | null) {
  if (!value) {
    return '-';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString('en-PK', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function CustomersPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedShopId, user, shops } = useAuth();
  const [form] = Form.useForm();
  const [editForm] = Form.useForm();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [deleteRequests, setDeleteRequests] = useState<CustomerDeleteRequest[]>([]);
  const [history, setHistory] = useState<CustomerHistoryResponse | null>(null);
  const [openHistory, setOpenHistory] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deleteRequestsLoading, setDeleteRequestsLoading] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [deleteRequestTarget, setDeleteRequestTarget] = useState<Customer | null>(null);
  const [deleteRequestReason, setDeleteRequestReason] = useState('');
  const [deleteRequestSubmitting, setDeleteRequestSubmitting] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<CustomerFeedback | null>(null);
  const [customerFormFeedback, setCustomerFormFeedback] = useState<CustomerFeedback | null>(null);
  const [editFeedback, setEditFeedback] = useState<CustomerFeedback | null>(null);
  const [deleteRequestFeedback, setDeleteRequestFeedback] = useState<CustomerFeedback | null>(null);
  const [historyFeedback, setHistoryFeedback] = useState<CustomerFeedback | null>(null);
  const [invoiceViewOpen, setInvoiceViewOpen] = useState(false);
  const [invoiceViewLoading, setInvoiceViewLoading] = useState(false);
  const [invoiceViewTarget, setInvoiceViewTarget] = useState<InvoiceViewSale | null>(null);
  const [invoiceViewFeedback, setInvoiceViewFeedback] = useState<CustomerFeedback | null>(null);
  const [retention, setRetention] = useState<CustomerRetentionResponse | null>(null);
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionFilter, setRetentionFilter] = useState<'ALL' | CustomerRetentionReason['key']>('ALL');
  const [retentionFeedback, setRetentionFeedback] = useState<CustomerFeedback | null>(null);
  const highlightedCustomerId = useMemo(() => new URLSearchParams(location.search).get('highlightCustomerId') ?? '', [location.search]);
  const autoOpenedCustomerIdRef = useRef('');

  useEffect(() => {
    const nextSearch = new URLSearchParams(location.search).get('q') ?? '';
    setCustomerSearch((current) => (current === nextSearch ? current : nextSearch));
  }, [location.search]);

  useEffect(() => {
    const nextRetentionFilter = new URLSearchParams(location.search).get('retentionReason');
    const nextValue = isCustomerRetentionFilter(nextRetentionFilter) ? nextRetentionFilter : 'ALL';
    setRetentionFilter((current) => (current === nextValue ? current : nextValue));
  }, [location.search]);

  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [selectedShopId, shops]);
  const isMainStore = selectedShop?.code === 'MAIN';
  const salesManagerOptions = useMemo(() => {
    const activeEmployees = employees.filter((employee) => employee.isActive !== false);
    const source = activeEmployees.filter((employee) => employee.useInSalesManagerDropdown === true);

    return source.map((employee) => ({
      value: employee.fullName,
      label: `${employee.fullName}${employee.designation ? ` (${employee.designation})` : ''}`
    }));
  }, [employees]);

  const loadCustomers = useCallback(async () => {
    if (!selectedShopId) {
      return;
    }
    setLoading(true);
    try {
      const res = await api.get<Customer[]>('/customers', {
        params: {
          shopId: selectedShopId,
          query: customerSearch.trim() || undefined,
          includeArchived: showArchived || undefined
        }
      });
      setCustomers(res.data);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load customers');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setLoading(false);
    }
  }, [customerSearch, selectedShopId, showArchived]);

  const loadDeleteRequests = useCallback(async () => {
    if (!selectedShopId || !isMainStore || !isSystemAdmin) {
      setDeleteRequests([]);
      return;
    }

    setDeleteRequestsLoading(true);
    try {
      const res = await api.get<CustomerDeleteRequest[]>('/customers/delete-requests', {
        params: { shopId: selectedShopId }
      });
      setDeleteRequests(res.data);
      setDeleteRequestFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load customer delete requests');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDeleteRequestsLoading(false);
    }
  }, [isMainStore, isSystemAdmin, selectedShopId]);

  const loadRetention = useCallback(async () => {
    if (!selectedShopId) {
      setRetention(null);
      return;
    }

    setRetentionLoading(true);
    try {
      const res = await api.get<CustomerRetentionResponse>('/customers/retention', {
        params: { shopId: selectedShopId }
      });
      setRetention(res.data);
      setRetentionFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load customer retention desk');
      setRetentionFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setRetentionLoading(false);
    }
  }, [selectedShopId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCustomers();
    }, 250);

    return () => window.clearTimeout(timer);
  }, [loadCustomers]);

  useEffect(() => {
    void loadDeleteRequests();
  }, [loadDeleteRequests]);

  useEffect(() => {
    void loadRetention();
  }, [loadRetention]);

  useEffect(() => {
    if (!selectedShopId) {
      setEmployees([]);
      return;
    }

    void (async () => {
      try {
        const response = await api.get<EmployeeOption[]>('/hr/employees', { params: { shopId: selectedShopId } });
        setEmployees(response.data);
      } catch (error) {
        const detail = getApiErrorMessage(error, 'Failed to load employees for Sales Manager selection');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      }
    })();
  }, [selectedShopId]);

  const loadCustomerHistory = useCallback(async (customerId: string) => {
    setHistoryLoading(true);
    try {
      const res = await api.get<CustomerHistoryResponse>(`/customers/${customerId}/history`);
      setHistory(res.data);
      setHistoryFeedback(null);
      setOpenHistory(true);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load customer history');
      setHistoryFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  const openInvoiceView = async (saleId: string) => {
    setInvoiceViewOpen(true);
    setInvoiceViewLoading(true);
    setInvoiceViewFeedback(null);

    try {
      const response = await api.get<InvoiceViewSale>(`/sales/${saleId}`);
      setInvoiceViewTarget(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load invoice details');
      setInvoiceViewFeedback({ type: 'error', message: detail });
      setInvoiceViewTarget(null);
      message.error(detail);
    } finally {
      setInvoiceViewLoading(false);
    }
  };

  const onCreate = async (values: Customer) => {
    try {
      setCustomerFormFeedback(null);
      await api.post('/customers', {
        ...values,
        shopId: selectedShopId
      });
      message.success('Customer created');
      setCustomerFormFeedback({ type: 'success', message: 'Customer created successfully.' });
      form.resetFields();
      void loadCustomers();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create customer');
      setCustomerFormFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const openEditCustomer = (customer: Customer) => {
    setEditTarget(customer);
    editForm.setFieldsValue({
      businessName: customer.businessName,
      fullName: customer.fullName,
      phone: customer.phone,
      cnic: customer.cnic,
      ntn: customer.ntn ?? '',
      strn: customer.strn ?? '',
      address: customer.address,
      region: customer.region,
      salesManagerName: customer.salesManagerName,
      email: customer.email
    });
  };

  useEffect(() => {
    if (!selectedShopId || !highlightedCustomerId || loading) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightedCustomerId}`;
    if (autoOpenedCustomerIdRef.current === autoOpenKey) {
      return;
    }

    const match = customers.find((customer) => customer.id === highlightedCustomerId);
    if (!match) {
      return;
    }

    autoOpenedCustomerIdRef.current = autoOpenKey;
    void loadCustomerHistory(match.id);
  }, [customers, highlightedCustomerId, loadCustomerHistory, loading, selectedShopId]);

  const submitEditCustomer = async () => {
    if (!editTarget) {
      return;
    }

    let values: Partial<Customer>;
    try {
      values = await editForm.validateFields();
    } catch {
      return;
    }

    setEditSubmitting(true);
    try {
      setEditFeedback(null);
      await api.put(`/customers/${editTarget.id}`, values);
      message.success('Customer updated');
      setEditFeedback({ type: 'success', message: 'Customer updated successfully.' });
      setEditTarget(null);
      editForm.resetFields();
      await loadCustomers();
      if (history?.customer?.id === editTarget.id) {
        await loadCustomerHistory(editTarget.id);
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update customer');
      setEditFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setEditSubmitting(false);
    }
  };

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
      await api.post(`/customers/${deleteRequestTarget.id}/delete-request`, { reason });
      message.success('Customer delete request sent for admin approval');
      setDeleteRequestFeedback({ type: 'success', message: 'Customer delete request sent for admin approval.' });
      setDeleteRequestTarget(null);
      setDeleteRequestReason('');
      await loadDeleteRequests();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to create customer delete request');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDeleteRequestSubmitting(false);
    }
  };

  const reviewDeleteRequest = async (requestId: string, decision: 'APPROVE' | 'REJECT') => {
    try {
      setDeleteRequestFeedback(null);
      await api.patch(`/customers/delete-requests/${requestId}/review`, { decision });
      message.success(`Customer delete request ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
      setDeleteRequestFeedback({
        type: 'success',
        message: `Customer delete request ${decision === 'APPROVE' ? 'approved' : 'rejected'} successfully.`
      });
      await Promise.all([loadCustomers(), loadDeleteRequests()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review customer delete request');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const unarchiveCustomer = async (customerId: string) => {
    try {
      setDeleteRequestFeedback(null);
      await api.patch(`/customers/${customerId}/unarchive`);
      message.success('Customer unarchived');
      setDeleteRequestFeedback({ type: 'success', message: 'Customer unarchived successfully.' });
      await Promise.all([loadCustomers(), loadDeleteRequests()]);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to unarchive customer');
      setDeleteRequestFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const filteredRetentionRows = useMemo(() => {
    const source = retention?.rows ?? [];
    const searchTerm = customerSearch.trim().toLowerCase();

    return source.filter((row) => {
      if (retentionFilter !== 'ALL' && !row.reasons.some((reason) => reason.key === retentionFilter)) {
        return false;
      }

      if (!searchTerm) {
        return true;
      }

      return [
        row.customerCode,
        row.businessName,
        row.fullName,
        row.phone,
        row.region,
        row.salesManagerName,
        ...row.reasons.map((reason) => `${reason.label} ${reason.detail}`)
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(searchTerm));
    });
  }, [customerSearch, retention, retentionFilter]);

  const retentionThresholds = retention?.thresholds ?? {
    inactiveDays: 90,
    warrantyDays: 30,
    complaintHours: 48
  };

  return (
    <div className="customers-page">
      <Typography.Title level={3}>Customer Management</Typography.Title>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Row gutter={16}>
        <Col span={8}>
          <Card title="Create Customer" className="customers-panel-card customers-panel-card--accent">
            <Form layout="vertical" form={form} onFinish={onCreate}>
              {customerFormFeedback ? <Alert style={{ marginBottom: 12 }} type={customerFormFeedback.type} showIcon message={customerFormFeedback.message} /> : null}
              <Typography.Paragraph type="secondary" className="customers-page__note">
                Customer Code is auto-generated. Contact Number must be unique in `0000-0000000` format.
              </Typography.Paragraph>
              <Form.Item name="businessName" label="Business Name" rules={[{ required: true }]}>
                <Input
                  placeholder="Business / shop name"
                  onChange={(event) => form.setFieldsValue({ businessName: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
              <Form.Item name="fullName" label="Customer Name" rules={[{ required: true }]}>
                <Input
                  placeholder="Customer contact person"
                  onChange={(event) => form.setFieldsValue({ fullName: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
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
                    form.setFieldsValue({ phone: formatCustomerPhoneInput(event.target.value) });
                  }}
                />
              </Form.Item>
              <Form.Item name="address" label="Business Address" rules={[{ required: true }]}>
                <Input.TextArea
                  rows={3}
                  placeholder="Business address"
                  onChange={(event) => form.setFieldsValue({ address: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="region" label="Region" rules={[{ required: true }]}>
                    <Input
                      placeholder="Region / market area"
                      onChange={(event) => form.setFieldsValue({ region: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="salesManagerName" label="Sales Manager" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Select sales manager"
                      options={salesManagerOptions}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="cnic" label="CNIC" rules={[{ pattern: CNIC_REGEX, message: CNIC_MESSAGE }]}>
                <Input
                  maxLength={15}
                  placeholder="00000-0000000-0"
                  onChange={(event) => form.setFieldsValue({ cnic: formatCnicInput(event.target.value) })}
                />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="ntn" label="NTN">
                    <Input
                      placeholder="Customer NTN"
                      onChange={(event) => form.setFieldsValue({ ntn: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="strn" label="STRN">
                    <Input
                      placeholder="Customer STRN"
                      onChange={(event) => form.setFieldsValue({ strn: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="email" label="Email">
                <Input placeholder="Optional email" />
              </Form.Item>
              <Button type="primary" htmlType="submit" block>
                Save Customer
              </Button>
            </Form>
          </Card>
        </Col>
        <Col span={16}>
          <Card
            title="Customers"
            className="customers-panel-card"
            extra={
              <Space wrap>
                {isSystemAdmin ? (
                  <Checkbox checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)}>
                    Show Archived
                  </Checkbox>
                ) : null}
                <Input.Search
                  className="customers-page__search"
                  allowClear
                  placeholder="Search code, business, phone, CNIC, NTN, STRN..."
                  value={customerSearch}
                  onChange={(event) => setCustomerSearch(event.target.value)}
                  style={{ width: 320 }}
                />
              </Space>
            }
          >
            <Table
              rowKey="id"
              loading={loading}
              dataSource={customers}
              virtual
              scroll={{ x: 'max-content', y: 520 }}
              pagination={{ pageSize: 8 }}
              rowClassName={(record) => (record.id === highlightedCustomerId ? 'search-highlight-row' : '')}
              columns={[
                { title: 'Code', dataIndex: 'code' },
                { title: 'Business Name', dataIndex: 'businessName' },
                { title: 'Customer Name', dataIndex: 'fullName' },
                { title: 'Contact #', dataIndex: 'phone' },
                { title: 'CNIC', dataIndex: 'cnic' },
                { title: 'NTN', dataIndex: 'ntn' },
                { title: 'STRN', dataIndex: 'strn' },
                { title: 'Region', dataIndex: 'region' },
                { title: 'Sales Manager', dataIndex: 'salesManagerName' },
                {
                  title: 'State',
                  render: (_, record: Customer) =>
                    record.isArchived ? <Tag color="volcano">ARCHIVED</Tag> : <Tag color="green">ACTIVE</Tag>
                },
                {
                  title: 'Actions',
                  render: (_, record: Customer) => (
                    <Space wrap className="customers-table-actions">
                      {!record.isArchived ? <Button onClick={() => openEditCustomer(record)}>Edit</Button> : null}
                      <Button onClick={() => void loadCustomerHistory(record.id)} loading={historyLoading && history?.customer?.id === record.id}>
                        View Detail
                      </Button>
                    </Space>
                  )
                }
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title="Retention Desk"
        className="customers-panel-card customers-retention-card"
        extra={
          <Space wrap>
            <Select
              value={retentionFilter}
              onChange={(value) => setRetentionFilter(value)}
              style={{ width: 220 }}
              options={[
                { value: 'ALL', label: 'All Follow-up Reasons' },
                { value: 'OPEN_COMPLAINT', label: 'Open Complaints' },
                { value: 'WARRANTY_EXPIRING', label: 'Warranty Due Soon' },
                { value: 'INACTIVE', label: 'Inactive Customers' }
              ]}
            />
            <Button onClick={() => void loadRetention()} loading={retentionLoading}>
              Refresh
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {retentionFeedback ? <Alert type={retentionFeedback.type} showIcon message={retentionFeedback.message} /> : null}
          <Typography.Paragraph type="secondary" className="customers-page__note customers-retention-card__note">
            This desk highlights customers who need follow-up because they went inactive, their warranty is about to end, or a complaint is still open.
            Inactivity uses `{retentionThresholds.inactiveDays}` days, warranty follow-up uses `{retentionThresholds.warrantyDays}` days, and complaints become urgent after `{retentionThresholds.complaintHours}` hours.
          </Typography.Paragraph>

          <Row gutter={[12, 12]} className="customers-history-grid">
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">Needs Follow-up</Typography.Text>
                <div>{retention?.summary.atRiskCustomers ?? 0}</div>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">High Priority</Typography.Text>
                <div>{retention?.summary.highPriorityCustomers ?? 0}</div>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">Inactive</Typography.Text>
                <div>{retention?.summary.inactiveCustomers ?? 0}</div>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">Warranty Due</Typography.Text>
                <div>{retention?.summary.warrantyDueCustomers ?? 0}</div>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">Open Complaints</Typography.Text>
                <div>{retention?.summary.complaintFollowUps ?? 0}</div>
              </Card>
            </Col>
            <Col xs={12} md={4}>
              <Card size="small" className="customers-history-stat">
                <Typography.Text type="secondary">Visible Customers</Typography.Text>
                <div>{filteredRetentionRows.length}</div>
              </Card>
            </Col>
          </Row>

          <Table
            rowKey="customerId"
            loading={retentionLoading}
            dataSource={filteredRetentionRows}
            locale={{ emptyText: 'No customer retention follow-up is pending right now.' }}
            scroll={{ x: 'max-content' }}
            pagination={{ pageSize: 6 }}
            columns={[
              {
                title: 'Customer',
                render: (_, row: CustomerRetentionRow) => (
                  <div>
                    <Typography.Text strong>{row.businessName}</Typography.Text>
                    <div className="customers-retention-card__subline">
                      {row.customerCode} · {row.fullName}
                    </div>
                  </div>
                )
              },
              {
                title: 'Contact',
                render: (_, row: CustomerRetentionRow) => (
                  <div>
                    <div>{row.phone}</div>
                    <div className="customers-retention-card__subline">{row.region || '-'}</div>
                  </div>
                )
              },
              {
                title: 'Owner',
                render: (_, row: CustomerRetentionRow) => row.salesManagerName || '-'
              },
              {
                title: 'Reasons',
                render: (_, row: CustomerRetentionRow) => (
                  <Space wrap>
                    {row.reasons.map((reason) => (
                      <Tag
                        key={reason.key}
                        color={
                          reason.priority === 'HIGH'
                            ? 'red'
                            : reason.priority === 'MEDIUM'
                              ? 'gold'
                              : 'blue'
                        }
                      >
                        {reason.label}
                      </Tag>
                    ))}
                  </Space>
                )
              },
              {
                title: 'Last Activity',
                render: (_, row: CustomerRetentionRow) =>
                  row.lastActivityAt ? (
                    <div>
                      <div>{formatDateTime(row.lastActivityAt)}</div>
                      <div className="customers-retention-card__subline">
                        {row.daysSinceActivity ?? 0} day{row.daysSinceActivity === 1 ? '' : 's'} ago
                      </div>
                    </div>
                  ) : (
                    <Typography.Text type="secondary">No activity yet</Typography.Text>
                  )
              },
              {
                title: 'Warranty',
                render: (_, row: CustomerRetentionRow) =>
                  row.upcomingWarrantyCount > 0 ? (
                    <div>
                      <div>{row.upcomingWarrantyCount} due soon</div>
                      <div className="customers-retention-card__subline">
                        Next: {formatDateTime(row.nextWarrantyExpiryAt)}
                      </div>
                    </div>
                  ) : (
                    '-'
                  )
              },
              {
                title: 'Complaints',
                render: (_, row: CustomerRetentionRow) =>
                  row.openComplaintCount > 0 ? (
                    <div>
                      <div>{row.openComplaintCount} open</div>
                      <div className="customers-retention-card__subline">
                        Oldest: {formatDateTime(row.oldestComplaintAt)}
                      </div>
                    </div>
                  ) : (
                    '-'
                  )
              },
              {
                title: 'Suggested Action',
                width: 280,
                render: (_, row: CustomerRetentionRow) => (
                  <div>
                    <div>{row.suggestedAction}</div>
                    <div className="customers-retention-card__subline">
                      Sales {row.historyCounts.sales} · Service {row.historyCounts.serviceJobs} · Warranty {row.historyCounts.warranties}
                    </div>
                  </div>
                )
              },
              {
                title: 'Actions',
                render: (_, row: CustomerRetentionRow) => (
                  <Space wrap className="customers-table-actions">
                    <Button size="small" onClick={() => void loadCustomerHistory(row.customerId)}>
                      View Detail
                    </Button>
                    {row.openComplaintCount > 0 ? (
                      <Button
                        size="small"
                        onClick={() =>
                          navigate(
                            `/communications?complaintView=FOLLOW_UP&complaintSearch=${encodeURIComponent(row.phone)}`
                          )
                        }
                      >
                        Complaint Desk
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Space>
      </Card>

      {isMainStore && isSystemAdmin ? (
        <Card title="Customer Delete Requests" className="customers-panel-card">
          {deleteRequestFeedback ? <Alert style={{ marginBottom: 12 }} type={deleteRequestFeedback.type} showIcon message={deleteRequestFeedback.message} /> : null}
          <Table
            rowKey="id"
            loading={deleteRequestsLoading}
            dataSource={deleteRequests}
            virtual
            scroll={{ x: 'max-content', y: 360 }}
            pagination={{ pageSize: 6 }}
            columns={[
              { title: 'Business Name', render: (_, row: CustomerDeleteRequest) => row.customer?.businessName || '-' },
              { title: 'Contact #', render: (_, row: CustomerDeleteRequest) => row.customer?.phone || '-' },
              { title: 'Reason', dataIndex: 'reason' },
              { title: 'Requested', render: (_, row: CustomerDeleteRequest) => formatDateTime(row.createdAt) },
              { title: 'By', render: (_, row: CustomerDeleteRequest) => row.requestedBy?.fullName || row.requestedBy?.username || '-' },
              { title: 'Status', render: (_, row: CustomerDeleteRequest) => <Tag>{row.status}</Tag> },
              { title: 'Action Taken', render: (_, row: CustomerDeleteRequest) => row.actionTaken || '-' },
              {
                title: 'Review',
                render: (_, row: CustomerDeleteRequest) =>
                  row.status === 'REQUESTED' ? (
                    <Space>
                      <Popconfirm title="Approve this customer delete request?" onConfirm={() => void reviewDeleteRequest(row.id, 'APPROVE')}>
                        <Button type="primary">Approve</Button>
                      </Popconfirm>
                      <Popconfirm title="Reject this customer delete request?" onConfirm={() => void reviewDeleteRequest(row.id, 'REJECT')}>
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

      <Modal
        open={Boolean(editTarget)}
        title={editTarget ? `Edit Customer - ${editTarget.businessName || editTarget.fullName}` : 'Edit Customer'}
        width={1080}
        className="customers-edit-modal"
        okText="Save Changes"
        onOk={() => void submitEditCustomer()}
        confirmLoading={editSubmitting}
        onCancel={() => {
          if (!editSubmitting) {
            setEditTarget(null);
          }
        }}
        destroyOnHidden
      >
        <Form form={editForm} layout="vertical" className="customers-edit-form">
          {editFeedback ? <Alert style={{ marginBottom: 12 }} type={editFeedback.type} showIcon message={editFeedback.message} /> : null}
          <div className="customers-edit-layout">
            <Card size="small" title="Business & Contact" className="customers-edit-panel">
              <Form.Item name="businessName" label="Business Name" rules={[{ required: true }]}>
                <Input
                  placeholder="Business / shop name"
                  onChange={(event) => editForm.setFieldsValue({ businessName: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
              <Form.Item name="fullName" label="Customer Name" rules={[{ required: true }]}>
                <Input
                  placeholder="Customer contact person"
                  onChange={(event) => editForm.setFieldsValue({ fullName: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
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
                    editForm.setFieldsValue({ phone: formatCustomerPhoneInput(event.target.value) });
                  }}
                />
              </Form.Item>
              <Form.Item name="address" label="Business Address" rules={[{ required: true }]} style={{ marginBottom: 0 }}>
                <Input.TextArea
                  rows={4}
                  placeholder="Business address"
                  onChange={(event) => editForm.setFieldsValue({ address: toUppercaseValue(event.target.value) })}
                />
              </Form.Item>
            </Card>
            <Card size="small" title="Territory & Assignment" className="customers-edit-panel">
              <Row gutter={12}>
                <Col xs={24} md={12}>
                  <Form.Item name="region" label="Region" rules={[{ required: true }]}>
                    <Input
                      placeholder="Region / market area"
                      onChange={(event) => editForm.setFieldsValue({ region: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="salesManagerName" label="Sales Manager" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Select sales manager"
                      options={
                        editTarget?.salesManagerName &&
                        !salesManagerOptions.some((option) => option.value === editTarget.salesManagerName)
                          ? [
                              ...salesManagerOptions,
                              { value: editTarget.salesManagerName, label: editTarget.salesManagerName }
                            ]
                          : salesManagerOptions
                      }
                    />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item name="cnic" label="CNIC" rules={[{ pattern: CNIC_REGEX, message: CNIC_MESSAGE }]}>
                    <Input
                      maxLength={15}
                      placeholder="00000-0000000-0"
                      onChange={(event) => editForm.setFieldsValue({ cnic: formatCnicInput(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="ntn" label="NTN">
                    <Input
                      placeholder="Customer NTN"
                      onChange={(event) => editForm.setFieldsValue({ ntn: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} md={12}>
                  <Form.Item name="strn" label="STRN">
                    <Input
                      placeholder="Customer STRN"
                      onChange={(event) => editForm.setFieldsValue({ strn: toUppercaseValue(event.target.value) })}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item name="email" label="Email" style={{ marginBottom: 0 }}>
                    <Input placeholder="Optional email" />
                  </Form.Item>
                </Col>
              </Row>
            </Card>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(deleteRequestTarget)}
        title={
          deleteRequestTarget
            ? `Request Customer Delete / Archive - ${deleteRequestTarget.businessName || deleteRequestTarget.fullName}`
            : 'Request Customer Delete / Archive'
        }
        okText="Send Request"
        width={760}
        className="customers-request-modal"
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
            This goes to System Admin for approval. If this customer has history, approval will archive the customer instead of deleting it.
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
        open={openHistory}
        onCancel={() => setOpenHistory(false)}
        footer={null}
        width={1100}
        className="customers-history-modal"
        title={
          history?.customer?.businessName || history?.customer?.fullName
            ? `Customer Detail & History: ${history.customer.businessName || history.customer.fullName}`
            : 'Customer Detail & History'
        }
      >
        {history ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            {historyFeedback ? <Alert type={historyFeedback.type} showIcon message={historyFeedback.message} /> : null}
            <Card size="small">
              <div className="customers-detail-toolbar">
                <Space wrap className="customers-detail-toolbar__actions">
                  {history.customer.isArchived ? <Tag color="volcano">ARCHIVED</Tag> : <Tag color="green">ACTIVE</Tag>}
                  {!history.customer.isArchived ? (
                    <Button
                      onClick={() => {
                        setOpenHistory(false);
                        openEditCustomer(history.customer);
                      }}
                    >
                      Edit Customer
                    </Button>
                  ) : null}
                  {history.customer.isArchived ? (
                    isSystemAdmin ? (
                      <Button onClick={() => void unarchiveCustomer(history.customer.id)}>Unarchive</Button>
                    ) : (
                      <Typography.Text type="secondary">Only System Admin can unarchive archived customers.</Typography.Text>
                    )
                  ) : isMainStore ? (
                    <Button danger onClick={() => setDeleteRequestTarget(history.customer)}>
                      Request Delete / Archive
                    </Button>
                  ) : (
                    <Typography.Text type="secondary">Delete requests are available only in MAIN Store.</Typography.Text>
                  )}
                </Space>
                <Typography.Text type="secondary" className="customers-detail-toolbar__note">
                  If this customer has history, admin approval will archive it instead of deleting it.
                </Typography.Text>
              </div>
            </Card>
            <Card size="small">
              <Row gutter={12}>
                <Col span={6}>
                  <Typography.Text type="secondary">Business Name</Typography.Text>
                  <div>{history.customer.businessName || '-'}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Customer Name</Typography.Text>
                  <div>{history.customer.fullName || '-'}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">Contact #</Typography.Text>
                  <div>{history.customer.phone || '-'}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">CNIC</Typography.Text>
                  <div>{history.customer.cnic || '-'}</div>
                </Col>
              </Row>
              <Row gutter={12} style={{ marginTop: 12 }}>
                <Col span={6}>
                  <Typography.Text type="secondary">Sales Manager</Typography.Text>
                  <div>{history.customer.salesManagerName || '-'}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">NTN</Typography.Text>
                  <div>{history.customer.ntn || '-'}</div>
                </Col>
                <Col span={6}>
                  <Typography.Text type="secondary">STRN</Typography.Text>
                  <div>{history.customer.strn || '-'}</div>
                </Col>
              </Row>
            </Card>

            <Row gutter={12} className="customers-history-grid">
              <Col xs={12} md={6}>
                <Card size="small" className="customers-history-stat">
                  <Typography.Text type="secondary">Sales Bills</Typography.Text>
                  <div>{history.sales.length}</div>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="customers-history-stat">
                  <Typography.Text type="secondary">Service Jobs</Typography.Text>
                  <div>{history.serviceJobs.length}</div>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="customers-history-stat">
                  <Typography.Text type="secondary">Warranties</Typography.Text>
                  <div>{history.warranties.length}</div>
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" className="customers-history-stat">
                  <Typography.Text type="secondary">Online Orders</Typography.Text>
                  <div>{history.onlineOrders.length}</div>
                </Card>
              </Col>
            </Row>

            <Card title="Sales Bills">
              <Table
                rowKey="id"
                pagination={{ pageSize: 5 }}
                dataSource={history.sales}
                expandable={{
                  expandedRowRender: (row: CustomerHistorySale) => (
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      dataSource={row.items}
                      columns={[
                        {
                          title: 'Part',
                          render: (_, item: CustomerHistorySaleItem) =>
                            item.part?.code ? `${item.part.code} - ${item.description}` : item.description
                        },
                        { title: 'Qty', dataIndex: 'quantity' },
                        { title: 'Unit Price', render: (_, item: CustomerHistorySaleItem) => money(item.unitPrice) },
                        { title: 'Line Total', render: (_, item: CustomerHistorySaleItem) => money(item.lineTotal) }
                      ]}
                    />
                  )
                }}
                columns={[
                  { title: 'Invoice', dataIndex: 'invoiceNo' },
                  { title: 'Date', render: (_, row: CustomerHistorySale) => formatDateTime(row.saleDate) },
                  {
                    title: 'Service Ref',
                    render: (_, row: CustomerHistorySale) =>
                      row.serviceJob?.jobNo ? `${row.serviceJob.jobNo}${row.serviceJob.vehicleRegistrationNo ? ` (${row.serviceJob.vehicleRegistrationNo})` : ''}` : '-'
                  },
                  { title: 'Status', render: (_, row: CustomerHistorySale) => <Tag>{row.status}</Tag> },
                  { title: 'Items', render: (_, row: CustomerHistorySale) => row.items.length },
                  { title: 'Net', render: (_, row: CustomerHistorySale) => money(row.netTotal) },
                  { title: 'Paid', render: (_, row: CustomerHistorySale) => money(row.paidTotal) },
                  { title: 'Due', render: (_, row: CustomerHistorySale) => money(row.dueTotal) },
                  {
                    title: 'Actions',
                    width: 240,
                    render: (_, row: CustomerHistorySale) => (
                      <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                        <Button size="small" onClick={() => void openInvoiceView(row.id)}>
                          View
                        </Button>
                        <Button size="small" onClick={() => void openPrintDocument(`/sales/${row.id}/print`)}>
                          Print Bill
                        </Button>
                      </Space>
                    )
                  }
                ]}
              />
            </Card>

            <Card title="Service History">
              <Table
                rowKey="id"
                pagination={{ pageSize: 5 }}
                dataSource={history.serviceJobs}
                columns={[
                  { title: 'Job No', dataIndex: 'jobNo' },
                  { title: 'Opened', render: (_, row: CustomerHistoryServiceJob) => formatDateTime(row.openedAt) },
                  { title: 'Status', render: (_, row: CustomerHistoryServiceJob) => <Tag>{row.status}</Tag> },
                  {
                    title: 'Platform',
                    render: (_, row: CustomerHistoryServiceJob) => row.platform?.name || '-'
                  },
                  {
                    title: 'Service Type',
                    render: (_, row: CustomerHistoryServiceJob) => row.serviceType?.name || '-'
                  },
                  {
                    title: 'Vehicle',
                    render: (_, row: CustomerHistoryServiceJob) =>
                      [row.vehicleRegistrationNo, formatVehicleModelValue(row.vehicleModel)].filter(Boolean).join(' | ') || '-'
                  },
                  { title: 'Grand Total', render: (_, row: CustomerHistoryServiceJob) => money(row.grandTotal) },
                  {
                    title: 'Bill',
                    render: (_, row: CustomerHistoryServiceJob) =>
                      row.sale ? (
                        <Space direction="vertical" size={8}>
                          <Typography.Text>{row.sale.invoiceNo}</Typography.Text>
                          <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                            <Button size="small" onClick={() => void openInvoiceView(row.sale!.id)}>
                              View
                            </Button>
                            <Button size="small" onClick={() => void openPrintDocument(`/sales/${row.sale?.id}/print`)}>
                              Print Bill
                            </Button>
                          </Space>
                        </Space>
                      ) : (
                        '-'
                      )
                  }
                ]}
              />
            </Card>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={invoiceViewOpen}
        width={1080}
        title={invoiceViewTarget ? `Invoice View - ${invoiceViewTarget.invoiceNo}` : 'Invoice View'}
        destroyOnHidden
        footer={[
          <Button
            key="print"
            disabled={!invoiceViewTarget}
            onClick={() => {
              if (invoiceViewTarget) {
                void openPrintDocument(`/sales/${invoiceViewTarget.id}/print`);
              }
            }}
          >
            Print
          </Button>,
          <Button
            key="close"
            onClick={() => {
              setInvoiceViewOpen(false);
              setInvoiceViewTarget(null);
              setInvoiceViewFeedback(null);
            }}
          >
            Close
          </Button>
        ]}
        onCancel={() => {
          setInvoiceViewOpen(false);
          setInvoiceViewTarget(null);
          setInvoiceViewFeedback(null);
        }}
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          {invoiceViewFeedback ? <Alert type={invoiceViewFeedback.type} showIcon message={invoiceViewFeedback.message} /> : null}
          {invoiceViewLoading ? (
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              Loading invoice...
            </Typography.Paragraph>
          ) : invoiceViewTarget ? (
            <>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Invoice">{invoiceViewTarget.invoiceNo}</Descriptions.Item>
                <Descriptions.Item label="Status">{invoiceViewTarget.status}</Descriptions.Item>
                <Descriptions.Item label="Business Name">
                  {invoiceViewTarget.customer?.businessName?.trim() || invoiceViewTarget.customer?.fullName?.trim() || 'Walk-in Customer'}
                </Descriptions.Item>
                <Descriptions.Item label="Contact Name">{invoiceViewTarget.customer?.fullName?.trim() || '-'}</Descriptions.Item>
                <Descriptions.Item label="Shop">
                  {invoiceViewTarget.shop?.code ? `${invoiceViewTarget.shop.code} - ${invoiceViewTarget.shop.name ?? ''}` : '-'}
                </Descriptions.Item>
                <Descriptions.Item label="Date">{formatDateTime(invoiceViewTarget.saleDate)}</Descriptions.Item>
                <Descriptions.Item label="Price Tier">{invoiceViewTarget.pricingMode ?? 'RETAIL'}</Descriptions.Item>
                <Descriptions.Item label="Payment Method">{invoiceViewTarget.paymentMethod ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Job Card">{invoiceViewTarget.serviceJob?.jobNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Vehicle Reg">{invoiceViewTarget.serviceJob?.vehicleRegistrationNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Chassis No">{invoiceViewTarget.serviceJob?.vehicleChassisNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Phone">{invoiceViewTarget.customer?.phone?.trim() || '-'}</Descriptions.Item>
              </Descriptions>

              <Table
                rowKey="id"
                size="small"
                pagination={false}
                dataSource={invoiceViewTarget.items ?? []}
                scroll={{ x: 'max-content' }}
                columns={[
                  {
                    title: 'Item',
                    render: (_, row) =>
                      row.part?.code ? `${row.part.code} - ${row.part.name ?? row.description}` : row.description
                  },
                  { title: 'Qty', dataIndex: 'quantity' },
                  { title: 'Unit Price', render: (_, row) => money(row.unitPrice) },
                  { title: 'Discount', render: (_, row) => money(row.discount) },
                  { title: 'Line Total', render: (_, row) => money(row.lineTotal) }
                ]}
              />

              <Descriptions bordered size="small" column={3}>
                <Descriptions.Item label="Sub Total">{money(invoiceViewTarget.subTotal)}</Descriptions.Item>
                <Descriptions.Item label="Discount">{money(invoiceViewTarget.discountTotal)}</Descriptions.Item>
                <Descriptions.Item label="Tax">{money(invoiceViewTarget.taxTotal)}</Descriptions.Item>
                <Descriptions.Item label="Net Total">{money(invoiceViewTarget.netTotal)}</Descriptions.Item>
                <Descriptions.Item label="Paid">{money(invoiceViewTarget.paidTotal)}</Descriptions.Item>
                <Descriptions.Item label="Due">{money(invoiceViewTarget.dueTotal)}</Descriptions.Item>
              </Descriptions>

              {invoiceViewTarget.notes?.trim() ? (
                <div>
                  <Typography.Text type="secondary">Notes</Typography.Text>
                  <div>{invoiceViewTarget.notes}</div>
                </div>
              ) : null}
            </>
          ) : (
            <Alert type="warning" showIcon message="Invoice details are not available right now." />
          )}
        </Space>
      </Modal>
    </div>
  );
}
