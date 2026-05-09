import { Alert, Button, Card, Checkbox, Col, Form, Input, InputNumber, Modal, Row, Table, Typography, message } from 'antd';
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

export function ShopsPage() {
  const { user } = useAuth();
  const [form] = Form.useForm();
  const [shops, setShops] = useState<ShopRow[]>([]);
  const [shopSearch, setShopSearch] = useState('');
  const [pageFeedback, setPageFeedback] = useState<ShopFeedback | null>(null);
  const [shopFeedback, setShopFeedback] = useState<ShopFeedback | null>(null);
  const [createShopOpen, setCreateShopOpen] = useState(false);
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
    load();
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
      <Typography.Title level={3}>Multi Shop Management</Typography.Title>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Button type="primary" style={{ marginBottom: 16 }} onClick={() => setCreateShopOpen(true)}>
        Create Shop
      </Button>
      <Modal
        open={createShopOpen}
        title="Create Shop"
        footer={null}
        destroyOnClose={false}
        onCancel={() => setCreateShopOpen(false)}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{
            supportsWholesalePricing: false,
            supportsPurchasing: true,
            supportsSales: true,
            supportsServices: true,
            maxPlatforms: 24
          }}
          onFinish={async (values) => {
            try {
              setShopFeedback(null);
              await api.post('/shops', values);
              message.success('Shop created');
              setShopFeedback({ type: 'success', message: 'Shop created successfully.' });
              form.resetFields();
              setCreateShopOpen(false);
              load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to create shop');
              setShopFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {shopFeedback ? <Alert style={{ marginBottom: 12 }} type={shopFeedback.type} showIcon message={shopFeedback.message} /> : null}
          <Form.Item name="code" label="Shop Code" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="name" label="Shop Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="address" label="Address">
            <Input />
          </Form.Item>
          <Form.Item name="phone" label="Phone">
            <Input />
          </Form.Item>
          <Form.Item name="email" label="Email">
            <Input />
          </Form.Item>
          <Form.Item name="supportsWholesalePricing" valuePropName="checked">
            <Checkbox>Wholesale pricing enabled</Checkbox>
          </Form.Item>
          <Form.Item name="supportsPurchasing" valuePropName="checked">
            <Checkbox>Purchasing enabled</Checkbox>
          </Form.Item>
          <Form.Item name="supportsSales" valuePropName="checked">
            <Checkbox>Sales enabled</Checkbox>
          </Form.Item>
          <Form.Item name="supportsServices" valuePropName="checked">
            <Checkbox>Services enabled</Checkbox>
          </Form.Item>
          <Form.Item name="maxPlatforms" label="Max Platforms">
            <InputNumber min={0} max={200} style={{ width: '100%' }} />
          </Form.Item>
          <Button htmlType="submit" type="primary" block>
            Save Shop
          </Button>
        </Form>
      </Modal>
      <Row gutter={16}>
        <Col span={24}>
          <Card
            title="Shop List"
            extra={
              <Input.Search
                allowClear
                placeholder="Search shop, address, phone, capability..."
                value={shopSearch}
                onChange={(event) => setShopSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredShops}
              columns={[
                { title: 'Code', dataIndex: 'code' },
                { title: 'Name', dataIndex: 'name' },
                { title: 'Address', dataIndex: 'address' },
                { title: 'Phone', dataIndex: 'phone' },
                { title: 'Email', dataIndex: 'email' },
                {
                  title: 'Capabilities',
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
                { title: 'Status', render: (_, row) => (row.isActive ? 'ACTIVE' : 'INACTIVE') }
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
