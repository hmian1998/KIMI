import { Alert, Button, Card, Checkbox, Col, Form, Input, InputNumber, Modal, Row, Space, Table, Typography, message } from 'antd';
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
  receiptHeaderTitle: '',
  receiptHeaderSubtitle: '',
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
  maxPlatforms: 24,
  isActive: true
};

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
        row.receiptHeaderTitle,
        row.receiptHeaderSubtitle,
        row.bankName,
        row.bankAccountName,
        row.bankAccountNumber,
        row.supportsWholesalePricing ? 'wholesale' : '',
        row.supportsPurchasing ? 'purchase' : '',
        row.supportsSales ? 'sales' : '',
        row.supportsServices ? 'service' : '',
        row.maxPlatforms,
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
            receiptHeaderTitle: shop.receiptHeaderTitle ?? '',
            receiptHeaderSubtitle: shop.receiptHeaderSubtitle ?? '',
            receiptFooterLine1: shop.receiptFooterLine1 ?? '',
            receiptFooterLine2: shop.receiptFooterLine2 ?? '',
            receiptFooterLine3: shop.receiptFooterLine3 ?? '',
            bankName: shop.bankName ?? '',
            bankAccountName: shop.bankAccountName ?? '',
            bankAccountNumber: shop.bankAccountNumber ?? '',
            qrCaption: shop.qrCaption ?? '',
            overtimeLimitMinutes: (shop as any).overtimeLimitMinutes ?? 120,
            supportsWholesalePricing: shop.supportsWholesalePricing,
            supportsPurchasing: shop.supportsPurchasing,
            supportsSales: shop.supportsSales,
            supportsServices: shop.supportsServices,
            maxPlatforms: shop.maxPlatforms,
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
        destroyOnClose={false}
        width={760}
        onCancel={closeShopModal}
      >
        <Form
          form={form}
          layout="vertical"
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

          <Card size="small" title="Basic Shop Details" style={{ marginBottom: 16 }}>
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="code" label="Shop Code" rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="name" label="Shop Name" rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="address" label="Address">
                  <Input />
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

          <Card size="small" title="Capabilities" style={{ marginBottom: 16 }}>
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
            </Row>
          </Card>

          <Card size="small" title="Invoice & Receipt Header / Footer" style={{ marginBottom: 16 }}>
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="receiptHeaderTitle" label="Header Title">
                  <Input placeholder="Defaults to shop name if left blank" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="receiptHeaderSubtitle" label="Header Subtitle">
                  <Input placeholder="Optional second line under title" />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine1" label="Footer Line 1">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine2" label="Footer Line 2">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="receiptFooterLine3" label="Footer Line 3">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="qrCaption" label="QR Code Caption on Prints" tooltip="Text shown below QR code on all receipts/invoices. Default: 'Scan to Verify'">
                  <Input placeholder="Scan to Verify" maxLength={60} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="overtimeLimitMinutes" label="Service Overtime Limit (minutes)">
                  <InputNumber min={30} max={1440} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Daily Sheet / Bank Defaults" style={{ marginBottom: 16 }}>
            <Row gutter={12}>
              <Col xs={24} md={8}>
                <Form.Item name="bankName" label="Bank Name">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="bankAccountName" label="Account Name">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="bankAccountNumber" label="Account Number">
                  <Input />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Button htmlType="submit" type="primary" block>
            {editingShop ? 'Update Shop Setup' : 'Save Shop'}
          </Button>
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
                      row.supportsServices ? `Service (${row.maxPlatforms})` : 'No Service'
                    ].filter(Boolean);
                    return labels.join(', ');
                  }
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
