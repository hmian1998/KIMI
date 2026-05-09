import { Alert, Button, Card, Col, Form, Input, InputNumber, Row, Select, Space, Table, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { sortByText } from '../utils/sort';

interface Shop {
  id: string;
  code: string;
  name: string;
}

interface CatalogItem {
  id: string;
  code: string;
  name: string;
  salePrice: number;
  availableQty: number;
  description?: string;
}

interface CartItem {
  partId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

interface StorefrontFeedback {
  type: 'success' | 'error';
  message: string;
}

export function StorefrontPage() {
  const [orderForm] = Form.useForm();
  const [historyForm] = Form.useForm();
  const [shops, setShops] = useState<Shop[]>([]);
  const [shopId, setShopId] = useState<string>('');
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [history, setHistory] = useState<any[]>([]);
  const [pageFeedback, setPageFeedback] = useState<StorefrontFeedback | null>(null);
  const shopOptions = useMemo(
    () =>
      sortByText(shops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [shops]
  );
  const [orderFeedback, setOrderFeedback] = useState<StorefrontFeedback | null>(null);
  const [historyFeedback, setHistoryFeedback] = useState<StorefrontFeedback | null>(null);

  useEffect(() => {
    api
      .get<Shop[]>('/online/shops')
      .then((res) => {
        setShops(res.data);
        if (res.data.length > 0) {
          setShopId(res.data[0].id);
        }
        setPageFeedback(null);
      })
      .catch((error) => {
        const detail = getApiErrorMessage(error, 'Failed to load shops');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      });
  }, []);

  useEffect(() => {
    if (!shopId) {
      return;
    }

    api
      .get<CatalogItem[]>('/online/catalog', { params: { shopId } })
      .then((res) => {
        setCatalog(res.data);
        setPageFeedback(null);
      })
      .catch((error) => {
        const detail = getApiErrorMessage(error, 'Failed to load catalog');
        setPageFeedback({ type: 'error', message: detail });
        message.error(detail);
      });
  }, [shopId]);

  const total = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    [cart]
  );

  return (
    <div style={{ padding: 24, background: 'linear-gradient(180deg, #f9fbff 0%, #fff8f1 100%)', minHeight: '100vh' }}>
      <Typography.Title>Online Storefront</Typography.Title>
      <Typography.Paragraph>
        Customers can place orders directly. Staff can confirm orders from the Online Selling module.
      </Typography.Paragraph>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}

      <Card style={{ marginBottom: 16 }}>
        <Space>
          <Typography.Text>Select Shop:</Typography.Text>
          <Select
            style={{ width: 280 }}
            value={shopId || undefined}
            onChange={setShopId}
            options={shopOptions}
          />
        </Space>
      </Card>

      <Row gutter={16}>
        <Col span={14}>
          <Card title="Product Catalog">
            <Table
              rowKey="id"
              dataSource={catalog}
              columns={[
                { title: 'Code', dataIndex: 'code' },
                { title: 'Product', dataIndex: 'name' },
                { title: 'Price', dataIndex: 'salePrice' },
                { title: 'Stock', dataIndex: 'availableQty' },
                {
                  title: 'Add to Cart',
                  render: (_, row) => (
                    <Button
                      disabled={row.availableQty <= 0}
                      onClick={() => {
                        setCart((prev) => {
                          const existing = prev.find((item) => item.partId === row.id);
                          if (existing) {
                            return prev.map((item) =>
                              item.partId === row.id
                                ? { ...item, quantity: Math.min(item.quantity + 1, row.availableQty) }
                                : item
                            );
                          }
                          return [...prev, { partId: row.id, name: row.name, quantity: 1, unitPrice: row.salePrice }];
                        });
                      }}
                    >
                      Add
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Col>

        <Col span={10}>
          <Card title="Cart & Checkout">
            {orderFeedback ? <Alert style={{ marginBottom: 12 }} type={orderFeedback.type} showIcon message={orderFeedback.message} /> : null}
            <Table
              rowKey="partId"
              pagination={false}
              dataSource={cart}
              columns={[
                { title: 'Item', dataIndex: 'name' },
                {
                  title: 'Qty',
                  render: (_, row) => (
                    <InputNumber
                      min={1}
                      value={row.quantity}
                      onChange={(quantity) => {
                        setCart((prev) =>
                          prev.map((item) =>
                            item.partId === row.partId
                              ? {
                                  ...item,
                                  quantity: quantity || 1
                                }
                              : item
                          )
                        );
                      }}
                    />
                  )
                },
                { title: 'Price', dataIndex: 'unitPrice' },
                {
                  title: 'Action',
                  render: (_, row) => (
                    <Button danger onClick={() => setCart((prev) => prev.filter((item) => item.partId !== row.partId))}>
                      Remove
                    </Button>
                  )
                }
              ]}
            />

            <Typography.Title level={5} style={{ marginTop: 12 }}>
              Total: {total.toFixed(2)}
            </Typography.Title>

            <Form
              form={orderForm}
              layout="vertical"
              onFinish={async (values) => {
                if (!shopId || cart.length === 0) {
                  message.error('Select shop and add cart items');
                  return;
                }

                try {
                  setOrderFeedback(null);
                  await api.post('/online/orders', {
                    shopId,
                    customerName: values.customerName,
                    customerPhone: values.customerPhone,
                    customerEmail: values.customerEmail,
                    shippingAddress: values.shippingAddress,
                    notes: values.notes,
                    items: cart.map((item) => ({
                      partId: item.partId,
                      quantity: item.quantity
                    }))
                  });

                  message.success('Order placed successfully');
                  setOrderFeedback({ type: 'success', message: 'Order placed successfully.' });
                  setCart([]);
                  orderForm.resetFields();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to place order');
                  setOrderFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              <Form.Item name="customerName" label="Customer Name" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="customerPhone" label="Phone" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="customerEmail" label="Email">
                <Input />
              </Form.Item>
              <Form.Item name="shippingAddress" label="Shipping Address">
                <Input.TextArea rows={3} />
              </Form.Item>
              <Form.Item name="notes" label="Order Notes">
                <Input.TextArea rows={2} />
              </Form.Item>
              <Button htmlType="submit" type="primary" block>
                Place Order
              </Button>
            </Form>
          </Card>

          <Card title="Order History" style={{ marginTop: 16 }}>
            {historyFeedback ? <Alert style={{ marginBottom: 12 }} type={historyFeedback.type} showIcon message={historyFeedback.message} /> : null}
            <Form
              form={historyForm}
              layout="inline"
              onFinish={async (values) => {
                try {
                  setHistoryFeedback(null);
                  const res = await api.get('/online/orders/history', {
                    params: { phone: values.phone }
                  });
                  setHistory(res.data);
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to load order history');
                  setHistoryFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              <Form.Item name="phone" rules={[{ required: true }]}>
                <Input placeholder="Customer phone" />
              </Form.Item>
              <Button htmlType="submit">Search</Button>
            </Form>

            <Table
              style={{ marginTop: 12 }}
              rowKey="id"
              dataSource={history}
              pagination={false}
              columns={[
                { title: 'Order No', dataIndex: 'orderNo' },
                { title: 'Date', dataIndex: 'orderDate' },
                { title: 'Status', dataIndex: 'status' },
                { title: 'Total', dataIndex: 'totalAmount' }
              ]}
            />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
