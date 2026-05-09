import { Alert, Button, Card, Checkbox, Col, Form, Input, InputNumber, Modal, Row, Space, Table, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { toUppercaseValue } from '../utils/text';
import './ShopsPage.css';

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
  printLogoDataUrl?: string | null;
  printSignatureDataUrl?: string | null;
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
  supportsShowroom: boolean;
  supportsInterShopTransfers: boolean;
  servicePlatformManagedByParts: boolean;
  maxPlatforms: number;
  operatingOpenHour: number;
  operatingOpenMinute: number;
  operatingCloseHour: number;
  operatingCloseMinute: number;
  attendanceCutoffHour: number;
  attendanceCutoffMinute: number;
  lateAttendanceWindowMinutes: number;
  overtimeLimitMinutes: number;
  monthlySalesTarget: number;
  monthlyPurchaseTarget: number;
  monthlyWorkshopTarget: number;
  isActive: boolean;
}

interface ShopFeedback {
  type: 'success' | 'error';
  message: string;
}

const DEFAULT_FORM_VALUES = {
  code: '',
  name: '',
  address: '',
  phone: '',
  email: '',
  taxInvoiceNtn: '',
  taxInvoiceStrn: '',
  taxInvoiceDefaultRate: 18,
  receiptHeaderTitle: '',
  receiptHeaderSubtitle: '',
  printLogoDataUrl: '',
  printSignatureDataUrl: '',
  receiptFooterLine1: '',
  receiptFooterLine2: '',
  receiptFooterLine3: '',
  bankName: '',
  bankAccountName: '',
  bankAccountNumber: '',
  qrCaption: '',
  overtimeLimitMinutes: 120,
  supportsWholesalePricing: false,
  supportsPurchasing: true,
  supportsSales: true,
  supportsServices: true,
  supportsShowroom: false,
  supportsInterShopTransfers: true,
  servicePlatformManagedByParts: false,
  maxPlatforms: 24,
  operatingOpenHour: 9,
  operatingOpenMinute: 0,
  operatingCloseHour: 21,
  operatingCloseMinute: 0,
  attendanceCutoffHour: 10,
  attendanceCutoffMinute: 0,
  lateAttendanceWindowMinutes: 30,
  monthlySalesTarget: 0,
  monthlyPurchaseTarget: 0,
  monthlyWorkshopTarget: 0,
  isActive: true
};

function formatTimeLabel(hour?: number | null, minute?: number | null): string {
  if (typeof hour !== 'number' || typeof minute !== 'number') {
    return '-';
  }
  const date = new Date(Date.UTC(2000, 0, 1, hour, minute, 0));
  return new Intl.DateTimeFormat('en-PK', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'UTC'
  }).format(date);
}

export function ShopsPage() {
  const { user } = useAuth();
  const [form] = Form.useForm();
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [shopSearch, setShopSearch] = useState('');
  const [pageFeedback, setPageFeedback] = useState<ShopFeedback | null>(null);
  const [shopFeedback, setShopFeedback] = useState<ShopFeedback | null>(null);
  const [shopModalOpen, setShopModalOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<ShopRow | null>(null);
  const isSystemAdmin = user?.roles.includes('System Admin') === true;

  const load = async () => {
    try {
      const res = await api.get<ShopRow[]>('/shops');
      setShops(res.data);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load shops');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const filteredShops = useMemo(() => {
    const searchTerm = shopSearch.trim().toLowerCase();
    if (!searchTerm) {
      return shops;
    }

    return shops.filter((row) =>
      [
        row.code,
        row.name,
        row.address,
        row.phone,
        row.email,
        row.taxInvoiceNtn,
        row.taxInvoiceStrn,
        row.receiptHeaderTitle,
        row.receiptHeaderSubtitle,
        row.bankName,
        row.bankAccountName,
        row.bankAccountNumber,
        row.supportsWholesalePricing ? 'wholesale' : '',
        row.supportsPurchasing ? 'purchase' : '',
        row.supportsSales ? 'sales' : '',
        row.supportsServices ? 'service' : '',
        row.supportsShowroom ? '3s showroom' : '',
        row.maxPlatforms,
        formatTimeLabel(row.operatingOpenHour, row.operatingOpenMinute),
        formatTimeLabel(row.operatingCloseHour, row.operatingCloseMinute),
        formatTimeLabel(row.attendanceCutoffHour, row.attendanceCutoffMinute),
        `${row.lateAttendanceWindowMinutes} minute late window`,
        row.monthlySalesTarget,
        row.monthlyPurchaseTarget,
        row.monthlyWorkshopTarget,
        row.isActive ? 'active' : 'inactive'
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [shopSearch, shops]);

  const openShopModal = (shop?: ShopRow) => {
    setEditingShop(shop ?? null);
    setShopFeedback(null);
    form.setFieldsValue(
      shop
        ? {
            code: shop.code,
            name: shop.name,
            address: shop.address ?? '',
            phone: shop.phone ?? '',
            email: shop.email ?? '',
            taxInvoiceNtn: shop.taxInvoiceNtn ?? '',
            taxInvoiceStrn: shop.taxInvoiceStrn ?? '',
            taxInvoiceDefaultRate: shop.taxInvoiceDefaultRate ?? 18,
            receiptHeaderTitle: shop.receiptHeaderTitle ?? '',
            receiptHeaderSubtitle: shop.receiptHeaderSubtitle ?? '',
            printLogoDataUrl: shop.printLogoDataUrl ?? '',
            printSignatureDataUrl: shop.printSignatureDataUrl ?? '',
            receiptFooterLine1: shop.receiptFooterLine1 ?? '',
            receiptFooterLine2: shop.receiptFooterLine2 ?? '',
            receiptFooterLine3: shop.receiptFooterLine3 ?? '',
            bankName: shop.bankName ?? '',
            bankAccountName: shop.bankAccountName ?? '',
            bankAccountNumber: shop.bankAccountNumber ?? '',
            qrCaption: shop.qrCaption ?? '',
            overtimeLimitMinutes: shop.overtimeLimitMinutes ?? 120,
            supportsWholesalePricing: shop.supportsWholesalePricing,
            supportsPurchasing: shop.supportsPurchasing,
            supportsSales: shop.supportsSales,
            supportsServices: shop.supportsServices,
            supportsShowroom: shop.supportsShowroom,
            servicePlatformManagedByParts: shop.servicePlatformManagedByParts,
            maxPlatforms: shop.maxPlatforms,
            operatingOpenHour: shop.operatingOpenHour ?? 9,
            operatingOpenMinute: shop.operatingOpenMinute ?? 0,
            operatingCloseHour: shop.operatingCloseHour ?? 21,
            operatingCloseMinute: shop.operatingCloseMinute ?? 0,
            attendanceCutoffHour: shop.attendanceCutoffHour ?? 10,
            attendanceCutoffMinute: shop.attendanceCutoffMinute ?? 0,
            lateAttendanceWindowMinutes: shop.lateAttendanceWindowMinutes ?? 30,
            monthlySalesTarget: shop.monthlySalesTarget ?? 0,
            monthlyPurchaseTarget: shop.monthlyPurchaseTarget ?? 0,
            monthlyWorkshopTarget: shop.monthlyWorkshopTarget ?? 0,
            isActive: shop.isActive
          }
        : DEFAULT_FORM_VALUES
    );
    setShopModalOpen(true);
  };

  const closeShopModal = () => {
    setShopModalOpen(false);
    setEditingShop(null);
    setShopFeedback(null);
    form.resetFields();
  };

  if (!isSystemAdmin) {
    return (
      <>
        <Typography.Title level={3}>Multi Shop Management</Typography.Title>
        <Alert
          type="warning"
          showIcon
          message="System Admin approval required"
          description="Ask System Admin to approve and record new shops or shop changes."
        />
      </>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            Multi Shop Management
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0, maxWidth: 880 }}>
            Shop setup now also carries receipt header, footer, and bank defaults so each branch can print invoices and daily sheets with its own identity.
          </Typography.Paragraph>
        </div>
        <Button type="primary" onClick={() => openShopModal()}>
          Create Shop
        </Button>
      </div>

      {pageFeedback ? <Alert style={{ marginTop: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}

      <Modal
        open={shopModalOpen}
        title={editingShop ? `Edit Shop Setup - ${editingShop.code}` : 'Create Shop'}
        footer={null}
        destroyOnHidden={false}
        width={1380}
        className="shop-setup-modal"
        onCancel={closeShopModal}
      >
        <Form
          form={form}
          layout="vertical"
          className="shop-setup-form"
          initialValues={DEFAULT_FORM_VALUES}
          onFinish={async (values) => {
            try {
              setShopFeedback(null);
              if (editingShop) {
                await api.put(`/shops/${editingShop.id}`, values);
                message.success('Shop updated');
                setShopFeedback({ type: 'success', message: 'Shop updated successfully.' });
              } else {
                await api.post('/shops', values);
                message.success('Shop created');
                setShopFeedback({ type: 'success', message: 'Shop created successfully.' });
              }
              closeShopModal();
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, editingShop ? 'Failed to update shop' : 'Failed to create shop');
              setShopFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {shopFeedback ? <Alert style={{ marginBottom: 12 }} type={shopFeedback.type} showIcon message={shopFeedback.message} /> : null}
          <div className="shop-setup-layout">
            <div className="shop-setup-column">
              <Card size="small" title="Basic Shop Details" className="shop-setup-panel">
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Form.Item name="code" label="Shop Code" rules={[{ required: true }]}>
                      <Input onChange={(event) => form.setFieldsValue({ code: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="name" label="Shop Name" rules={[{ required: true }]}>
                      <Input onChange={(event) => form.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24}>
                    <Form.Item name="address" label="Address">
                      <Input onChange={(event) => form.setFieldsValue({ address: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="phone" label="Phone">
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

              <Card size="small" title="Capabilities" className="shop-setup-panel">
                <Space wrap size={[24, 12]}>
                  <Form.Item name="supportsWholesalePricing" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Wholesale pricing enabled</Checkbox>
                  </Form.Item>
                  <Form.Item name="supportsPurchasing" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Purchasing enabled</Checkbox>
                  </Form.Item>
                  <Form.Item name="supportsSales" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Sales enabled</Checkbox>
                  </Form.Item>
                  <Form.Item name="supportsServices" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Services enabled</Checkbox>
                  </Form.Item>
                  <Form.Item name="supportsShowroom" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>3S showroom enabled</Checkbox>
                  </Form.Item>
                  <Form.Item name="supportsInterShopTransfers" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Inter-shop transfers enabled</Checkbox>
                  </Form.Item>
                  <Form.Item noStyle shouldUpdate={(prev, next) => prev.supportsServices !== next.supportsServices}>
                    {({ getFieldValue }) => (
                      <Form.Item name="servicePlatformManagedByParts" valuePropName="checked" style={{ marginBottom: 0 }}>
                        <Checkbox disabled={!getFieldValue('supportsServices')}>Parts manage service platform screen</Checkbox>
                      </Form.Item>
                    )}
                  </Form.Item>
                  <Form.Item name="isActive" valuePropName="checked" style={{ marginBottom: 0 }}>
                    <Checkbox>Active</Checkbox>
                  </Form.Item>
                </Space>
                <Row gutter={12} style={{ marginTop: 16 }}>
                  <Col xs={24} md={12}>
                    <Form.Item name="maxPlatforms" label="Max Platforms">
                      <InputNumber min={0} max={200} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="overtimeLimitMinutes" label="Service Overtime Limit (minutes)">
                      <InputNumber min={30} max={1440} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            </div>

            <div className="shop-setup-column">
              <Card size="small" title="Operating Rules" className="shop-setup-panel">
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message="Attendance and shop timings now live here"
                  description="These values drive attendance opening, cutoff labels, late submission windows, and shop-hour messaging across HR and daily operations."
                />
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Typography.Text strong>Shop Opening Time</Typography.Text>
                    <Row gutter={12} style={{ marginTop: 8 }}>
                      <Col span={12}>
                        <Form.Item name="operatingOpenHour" label="Opening Hour" rules={[{ required: true }]}>
                          <InputNumber min={0} max={23} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="operatingOpenMinute" label="Opening Minute" rules={[{ required: true }]}>
                          <InputNumber min={0} max={59} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Col>
                  <Col xs={24} md={12}>
                    <Typography.Text strong>Shop Closing Time</Typography.Text>
                    <Row gutter={12} style={{ marginTop: 8 }}>
                      <Col span={12}>
                        <Form.Item name="operatingCloseHour" label="Closing Hour" rules={[{ required: true }]}>
                          <InputNumber min={0} max={23} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="operatingCloseMinute" label="Closing Minute" rules={[{ required: true }]}>
                          <InputNumber min={0} max={59} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Col>
                  <Col xs={24} md={12}>
                    <Typography.Text strong>Attendance Cutoff</Typography.Text>
                    <Row gutter={12} style={{ marginTop: 8 }}>
                      <Col span={12}>
                        <Form.Item name="attendanceCutoffHour" label="Cutoff Hour" rules={[{ required: true }]}>
                          <InputNumber min={0} max={23} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="attendanceCutoffMinute" label="Cutoff Minute" rules={[{ required: true }]}>
                          <InputNumber min={0} max={59} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item
                      name="lateAttendanceWindowMinutes"
                      label="Late Attendance Window (minutes)"
                      rules={[{ required: true }]}
                    >
                      <InputNumber min={5} max={240} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>

              <Card size="small" title="Owner Targets" className="shop-setup-panel">
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message="Monthly dashboard targets"
                  description="These targets feed the owner dashboard so each shop card can show actual, target, and shortfall for sales, workshop billing, and purchases."
                />
                <Row gutter={12}>
                  <Col xs={24} md={8}>
                    <Form.Item name="monthlySalesTarget" label="Monthly Sales Target">
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="monthlyWorkshopTarget" label="Monthly Workshop Target">
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="monthlyPurchaseTarget" label="Monthly Purchase Target">
                      <InputNumber min={0} style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            </div>

            <div className="shop-setup-column">
              <Card size="small" title="Invoice & Receipt Identity" className="shop-setup-panel">
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Form.Item name="receiptHeaderTitle" label="Header Title">
                      <Input
                        placeholder="Defaults to shop name if left blank"
                        onChange={(event) => form.setFieldsValue({ receiptHeaderTitle: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="receiptHeaderSubtitle" label="Header Subtitle">
                      <Input
                        placeholder="Optional second line under title"
                        onChange={(event) => form.setFieldsValue({ receiptHeaderSubtitle: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="taxInvoiceNtn" label="Seller NTN">
                      <Input
                        placeholder="NTN for sales tax invoice"
                        onChange={(event) => form.setFieldsValue({ taxInvoiceNtn: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="taxInvoiceStrn" label="Seller STRN">
                      <Input
                        placeholder="Sales tax registration number"
                        onChange={(event) => form.setFieldsValue({ taxInvoiceStrn: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="taxInvoiceDefaultRate" label="Tax Invoice Rate">
                      <InputNumber min={0} max={100} precision={2} addonAfter="%" style={{ width: '100%' }} />
                    </Form.Item>
                  </Col>
                  <Form.Item name="printLogoDataUrl" hidden>
                    <Input />
                  </Form.Item>
                  <Form.Item name="printSignatureDataUrl" hidden>
                    <Input />
                  </Form.Item>
                  <Col xs={24}>
                    <Form.Item shouldUpdate noStyle>
                      {() => {
                        const currentLogoDataUrl = form.getFieldValue('printLogoDataUrl') as string | undefined;
                        return (
                          <Form.Item label="Print Logo">
                            <Space direction="vertical" size={10} style={{ width: '100%' }}>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (!file) {
                                    return;
                                  }
                                  if (file.size > 1024 * 1024) {
                                    message.error('Keep the logo under 1 MB.');
                                    event.target.value = '';
                                    return;
                                  }
                                  const reader = new FileReader();
                                  reader.onload = () => {
                                    const result = typeof reader.result === 'string' ? reader.result : '';
                                    form.setFieldsValue({ printLogoDataUrl: result });
                                  };
                                  reader.onerror = () => {
                                    message.error('Failed to read logo file.');
                                  };
                                  reader.readAsDataURL(file);
                                  event.target.value = '';
                                }}
                              />
                              <Space wrap>
                                <Button
                                  size="small"
                                  onClick={() => form.setFieldsValue({ printLogoDataUrl: '' })}
                                  disabled={!currentLogoDataUrl}
                                >
                                  Clear Logo
                                </Button>
                                <Typography.Text type="secondary">
                                  Used in tax invoices and branded printable AI reports.
                                </Typography.Text>
                              </Space>
                              {currentLogoDataUrl ? (
                                <div
                                  style={{
                                    border: '1px solid #d9d9d9',
                                    borderRadius: 8,
                                    padding: 12,
                                    background: '#fff'
                                  }}
                                >
                                  <img
                                    src={currentLogoDataUrl}
                                    alt="Shop logo preview"
                                    style={{ maxHeight: 72, maxWidth: '100%', objectFit: 'contain' }}
                                  />
                                </div>
                              ) : null}
                            </Space>
                          </Form.Item>
                        );
                      }}
                    </Form.Item>
                  </Col>
                  <Col xs={24}>
                    <Form.Item shouldUpdate noStyle>
                      {() => {
                        const currentSignatureDataUrl = form.getFieldValue('printSignatureDataUrl') as string | undefined;
                        return (
                          <Form.Item label="Print Signature">
                            <Space direction="vertical" size={10} style={{ width: '100%' }}>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (!file) {
                                    return;
                                  }
                                  if (file.size > 1024 * 1024) {
                                    message.error('Keep the signature under 1 MB.');
                                    event.target.value = '';
                                    return;
                                  }
                                  const reader = new FileReader();
                                  reader.onload = () => {
                                    const result = typeof reader.result === 'string' ? reader.result : '';
                                    form.setFieldsValue({ printSignatureDataUrl: result });
                                  };
                                  reader.onerror = () => {
                                    message.error('Failed to read signature file.');
                                  };
                                  reader.readAsDataURL(file);
                                  event.target.value = '';
                                }}
                              />
                              <Space wrap>
                                <Button
                                  size="small"
                                  onClick={() => form.setFieldsValue({ printSignatureDataUrl: '' })}
                                  disabled={!currentSignatureDataUrl}
                                >
                                  Clear Signature
                                </Button>
                                <Typography.Text type="secondary">
                                  Used in Main Store tax invoices.
                                </Typography.Text>
                              </Space>
                              {currentSignatureDataUrl ? (
                                <div
                                  style={{
                                    border: '1px solid #d9d9d9',
                                    borderRadius: 8,
                                    padding: 12,
                                    background: '#fff'
                                  }}
                                >
                                  <img
                                    src={currentSignatureDataUrl}
                                    alt="Signature preview"
                                    style={{ maxHeight: 72, maxWidth: '100%', objectFit: 'contain' }}
                                  />
                                </div>
                              ) : null}
                            </Space>
                          </Form.Item>
                        );
                      }}
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item name="receiptFooterLine1" label="Footer Line 1">
                      <Input onChange={(event) => form.setFieldsValue({ receiptFooterLine1: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item name="receiptFooterLine2" label="Footer Line 2">
                      <Input onChange={(event) => form.setFieldsValue({ receiptFooterLine2: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={4}>
                    <Form.Item name="receiptFooterLine3" label="Footer Line 3">
                      <Input onChange={(event) => form.setFieldsValue({ receiptFooterLine3: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={12}>
                    <Form.Item name="qrCaption" label="QR Code Caption on Prints" tooltip="Text shown below QR code on all receipts/invoices. Default: 'Scan to Verify'">
                      <Input
                        placeholder="Scan to Verify"
                        maxLength={60}
                        onChange={(event) => form.setFieldsValue({ qrCaption: toUppercaseValue(event.target.value) })}
                      />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>

              <Card size="small" title="Daily Sheet / Bank Defaults" className="shop-setup-panel">
                <Row gutter={12}>
                  <Col xs={24} md={8}>
                    <Form.Item name="bankName" label="Bank Name">
                      <Input onChange={(event) => form.setFieldsValue({ bankName: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="bankAccountName" label="Account Name">
                      <Input onChange={(event) => form.setFieldsValue({ bankAccountName: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="bankAccountNumber" label="Account Number">
                      <Input onChange={(event) => form.setFieldsValue({ bankAccountNumber: toUppercaseValue(event.target.value) })} />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
            </div>
          </div>

          <div className="shop-setup-submit">
            <Button htmlType="submit" type="primary">
              {editingShop ? 'Update Shop Setup' : 'Save Shop'}
            </Button>
          </div>
        </Form>
      </Modal>

      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col span={24}>
          <Card
            title="Shop List"
            extra={
              <Input.Search
                allowClear
                placeholder="Search shop, header, bank, capability..."
                value={shopSearch}
                onChange={(event) => setShopSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredShops}
              scroll={{ x: 1180 }}
              columns={[
                { title: 'Code', dataIndex: 'code', width: 96 },
                { title: 'Name', dataIndex: 'name', width: 180 },
                { title: 'Address', dataIndex: 'address', width: 220 },
                { title: 'Phone', dataIndex: 'phone', width: 140 },
                {
                  title: 'Capabilities',
                  width: 220,
                  render: (_, row) => {
                    const labels = [
                      row.supportsWholesalePricing ? 'Wholesale' : null,
                      row.supportsPurchasing ? 'Purchase' : null,
                      row.supportsSales ? 'Sales' : null,
                      row.supportsServices ? `Service (${row.maxPlatforms})` : 'No Service',
                      row.supportsShowroom ? '3S Showroom' : null,
                      row.supportsInterShopTransfers ? 'Transfers' : 'No Transfers',
                      row.servicePlatformManagedByParts ? 'Parts Platform Flow' : null
                    ].filter(Boolean);
                    return labels.join(', ');
                  }
                },
                {
                  title: 'Operating Rules',
                  width: 280,
                  render: (_, row) =>
                    `${formatTimeLabel(row.operatingOpenHour, row.operatingOpenMinute)} - ${formatTimeLabel(
                      row.operatingCloseHour,
                      row.operatingCloseMinute
                    )} | Cutoff ${formatTimeLabel(row.attendanceCutoffHour, row.attendanceCutoffMinute)} | Late ${
                      row.lateAttendanceWindowMinutes
                    }m`
                },
                {
                  title: 'Monthly Targets',
                  width: 260,
                  render: (_, row) =>
                    [
                      `Sales ${Number(row.monthlySalesTarget ?? 0).toLocaleString()}`,
                      `Workshop ${Number(row.monthlyWorkshopTarget ?? 0).toLocaleString()}`,
                      `Purchase ${Number(row.monthlyPurchaseTarget ?? 0).toLocaleString()}`
                    ].join(' | ')
                },
                {
                  title: 'Receipt Header',
                  width: 220,
                  render: (_, row) => row.receiptHeaderTitle || row.name
                },
                {
                  title: 'Bank Defaults',
                  width: 220,
                  render: (_, row) =>
                    [row.bankName, row.bankAccountName, row.bankAccountNumber].filter(Boolean).join(' | ') || '-'
                },
                { title: 'Status', width: 100, render: (_, row) => (row.isActive ? 'ACTIVE' : 'INACTIVE') },
                {
                  title: 'Action',
                  width: 140,
                  render: (_, row) => (
                    <Button size="small" onClick={() => openShopModal(row)}>
                      Edit Setup
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
