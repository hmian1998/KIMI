import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Typography,
  message
} from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { toUppercaseValue } from '../utils/text';

interface OnlineFeedback {
  type: 'success' | 'error';
  message: string;
}

export function OnlinePage() {
  const { selectedShopId } = useAuth();
  const [configForm] = Form.useForm();
  const [configs, setConfigs] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [fbrHealth, setFbrHealth] = useState<any | null>(null);
  const [configSearch, setConfigSearch] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [pageFeedback, setPageFeedback] = useState<OnlineFeedback | null>(null);
  const [configFeedback, setConfigFeedback] = useState<OnlineFeedback | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<OnlineFeedback | null>(null);
  const [orderFeedback, setOrderFeedback] = useState<OnlineFeedback | null>(null);
  const [integrationSetupOpen, setIntegrationSetupOpen] = useState(false);
  const integrationProvider = Form.useWatch('provider', configForm);

  const load = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const [configRes, orderRes, fbrHealthRes] = await Promise.all([
        api.get('/integrations/configs', { params: { shopId: selectedShopId } }),
        api.get('/online/orders', { params: { shopId: selectedShopId } }),
        api.get('/integrations/fbr-health', { params: { shopId: selectedShopId } })
      ]);
      setConfigs(configRes.data);
      setOrders(orderRes.data);
      setFbrHealth(fbrHealthRes.data);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load online data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    load();
  }, [selectedShopId]);

  const filteredConfigs = useMemo(() => {
    const searchTerm = configSearch.trim().toLowerCase();
    if (!searchTerm) {
      return configs;
    }

    return configs.filter((config) =>
      [config.provider, config.storeName, config.baseUrl, config.lastSyncAt, config.isActive ? 'active' : 'inactive']
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [configSearch, configs]);

  const filteredOrders = useMemo(() => {
    const searchTerm = orderSearch.trim().toLowerCase();
    if (!searchTerm) {
      return orders;
    }

    return orders.filter((order) =>
      [
        order.orderNo,
        order.customerName,
        order.customerPhone,
        order.status,
        order.totalAmount,
        ...(Array.isArray(order.items)
          ? order.items.flatMap((item: any) => [item.part?.code, item.part?.name, item.quantity, item.unitPrice, item.lineTotal])
          : [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [orderSearch, orders]);

  const syncConfig = useMemo(
    () => configs.find((config) => config.provider !== 'FBR_POS') ?? null,
    [configs]
  );

  const refreshFbrHealth = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const response = await api.get('/integrations/fbr-health', { params: { shopId: selectedShopId } });
      setFbrHealth(response.data);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to refresh FBR fiscalization health'));
    }
  };

  const fbrConnectionTone: 'success' | 'error' | 'warning' = !fbrHealth?.configured
    ? 'warning'
    : fbrHealth?.connection?.ok
      ? 'success'
      : 'error';
  const fbrConnectionTitle = !fbrHealth?.configured
    ? 'FBR fiscalization is not configured for this shop'
    : fbrHealth?.connection?.ok
      ? 'FBR fiscalization service is reachable'
      : 'FBR fiscalization service needs attention';

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            Online Selling & External Store Integration
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            Keep sync actions and order handling visible here, and move store setup into a separate controlled entry point.
          </Typography.Paragraph>
        </div>
        <Button type="primary" onClick={() => setIntegrationSetupOpen(true)}>
          Open Integration Setup
        </Button>
      </div>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Row gutter={16}>
        <Col span={8}>
          <Card title="Sync Actions">
            {syncFeedback ? <Alert style={{ marginBottom: 12 }} type={syncFeedback.type} showIcon message={syncFeedback.message} /> : null}
            <Space direction="vertical" style={{ width: '100%' }}>
              {!syncConfig ? (
                <Alert
                  type="info"
                  showIcon
                  message="No online store sync config is active"
                  description="FBR POS setup also lives here, but product and order sync still need a store provider like Shopify or WooCommerce."
                />
              ) : null}
              <Button
                block
                onClick={async () => {
                  const config = syncConfig;
                  if (!config) {
                    message.error('Open Integration Setup and save a config first');
                    return;
                  }

                  try {
                    setSyncFeedback(null);
                    await api.post('/integrations/sync/products', {
                      configId: config.id,
                      shopId: selectedShopId
                    });
                    message.success('Product sync complete');
                    setSyncFeedback({ type: 'success', message: 'Product sync completed successfully.' });
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Product sync failed');
                    setSyncFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                Sync Products
              </Button>
              <Button
                block
                onClick={async () => {
                  const config = syncConfig;
                  if (!config) {
                    message.error('Open Integration Setup and save a config first');
                    return;
                  }

                  try {
                    setSyncFeedback(null);
                    await api.post('/integrations/sync/orders', {
                      configId: config.id,
                      shopId: selectedShopId,
                      orders: []
                    });
                    message.success('Order sync complete');
                    setSyncFeedback({ type: 'success', message: 'Order sync completed successfully.' });
                    load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Order sync failed');
                    setSyncFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                Sync Orders
              </Button>
            </Space>
          </Card>

          <Card
            title="FBR Fiscalization Health"
            style={{ marginTop: 16 }}
            extra={
              <Button size="small" onClick={refreshFbrHealth}>
                Refresh
              </Button>
            }
          >
            <Alert
              type={fbrConnectionTone}
              showIcon
              message={fbrConnectionTitle}
              description={
                fbrHealth?.connection?.detail?.trim()
                  ? fbrHealth.connection.detail
                  : fbrHealth?.connection?.endpoint?.trim()
                    ? `Health endpoint: ${fbrHealth.connection.endpoint}`
                    : 'Save an FBR fiscalization config first to start monitoring this shop.'
              }
            />

            <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
              <div>
                <Typography.Text type="secondary">Outlet / Service</Typography.Text>
                <div style={{ fontWeight: 600 }}>{fbrHealth?.config?.storeName || 'Not configured'}</div>
              </div>
              <div>
                <Typography.Text type="secondary">Last ERP Sync</Typography.Text>
                <div style={{ fontWeight: 600 }}>{fbrHealth?.config?.lastSyncAt || '-'}</div>
              </div>
            </div>

            <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
              <Col span={12}>
                <Card size="small">
                  <Typography.Text type="secondary">Synced (7d)</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700 }}>{fbrHealth?.summary?.synced ?? 0}</div>
                </Card>
              </Col>
              <Col span={12}>
                <Card size="small">
                  <Typography.Text type="secondary">Failed (7d)</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700 }}>{fbrHealth?.summary?.failed ?? 0}</div>
                </Card>
              </Col>
              <Col span={12}>
                <Card size="small">
                  <Typography.Text type="secondary">Pending (7d)</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700 }}>{fbrHealth?.summary?.pending ?? 0}</div>
                </Card>
              </Col>
              <Col span={12}>
                <Card size="small">
                  <Typography.Text type="secondary">Not Required (7d)</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700 }}>{fbrHealth?.summary?.notRequired ?? 0}</div>
                </Card>
              </Col>
            </Row>

            {fbrHealth?.latestFailure ? (
              <Alert
                style={{ marginTop: 12 }}
                type="error"
                showIcon
                message={`Latest failed invoice: ${fbrHealth.latestFailure.invoiceNo}`}
                description={fbrHealth.latestFailure.fbrPosError || 'FBR fiscalization failed for the latest invoice.'}
              />
            ) : null}

            {!fbrHealth?.latestFailure && fbrHealth?.latestPending ? (
              <Alert
                style={{ marginTop: 12 }}
                type="warning"
                showIcon
                message={`Latest pending invoice: ${fbrHealth.latestPending.invoiceNo}`}
                description="This invoice is still waiting for fiscalization completion."
              />
            ) : null}
          </Card>
        </Col>

        <Col span={16}>
          <Card
            title="Integration Configs"
            extra={
              <Input.Search
                allowClear
                placeholder="Search provider, store, URL, status..."
                value={configSearch}
                onChange={(event) => setConfigSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredConfigs}
              columns={[
                { title: 'Provider', dataIndex: 'provider' },
                { title: 'Store', dataIndex: 'storeName' },
                { title: 'Last Sync', dataIndex: 'lastSyncAt' },
                { title: 'Status', render: (_, row) => (row.isActive ? 'ACTIVE' : 'INACTIVE') },
                {
                  title: 'Action',
                  render: (_, row) => (
                    <Button
                      size="small"
                      onClick={async () => {
                        try {
                          const response = await api.post(`/integrations/configs/${row.id}/test`);
                          if (response.data?.ok) {
                            message.success(`Connection test passed for ${row.storeName}`);
                            return;
                          }
                          message.warning(
                            response.data?.detail?.trim()
                              ? `Connection test did not pass for ${row.storeName}. ${response.data.detail}`
                              : `Connection test did not pass for ${row.storeName}.`
                          );
                        } catch (error) {
                          message.error(getApiErrorMessage(error, 'Failed to test integration connection'));
                        }
                      }}
                    >
                      Test
                    </Button>
                  )
                }
              ]}
            />
          </Card>

          <Card
            title="Online Orders"
            style={{ marginTop: 16 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search order no, customer, phone, item, status..."
                value={orderSearch}
                onChange={(event) => setOrderSearch(event.target.value)}
                style={{ width: 360 }}
              />
            }
          >
            {orderFeedback ? <Alert style={{ marginBottom: 12 }} type={orderFeedback.type} showIcon message={orderFeedback.message} /> : null}
            <Table
              rowKey="id"
              dataSource={filteredOrders}
              expandable={{
                expandedRowRender: (order) => (
                  <Table
                    size="small"
                    rowKey="id"
                    pagination={false}
                    dataSource={order.items}
                    columns={[
                      { title: 'Part', render: (_: any, item: any) => item.part?.name || '-' },
                      { title: 'Qty', dataIndex: 'quantity' },
                      { title: 'Unit Price', dataIndex: 'unitPrice' },
                      { title: 'Total', dataIndex: 'lineTotal' }
                    ]}
                  />
                )
              }}
              columns={[
                { title: 'Order No', dataIndex: 'orderNo' },
                { title: 'Customer', dataIndex: 'customerName' },
                { title: 'Phone', dataIndex: 'customerPhone' },
                { title: 'Status', dataIndex: 'status' },
                { title: 'Total', dataIndex: 'totalAmount' },
                {
                  title: 'Actions',
                  render: (_, row) => (
                    <Space>
                      <Button
                        onClick={async () => {
                          try {
                            setOrderFeedback(null);
                            await api.post(`/online/orders/${row.id}/confirm`);
                            message.success('Order confirmed and converted to sale');
                            setOrderFeedback({ type: 'success', message: `Order ${row.orderNo} confirmed successfully.` });
                            load();
                          } catch (error) {
                            const detail = getApiErrorMessage(error, 'Order confirmation failed');
                            setOrderFeedback({ type: 'error', message: detail });
                            message.error(detail);
                          }
                        }}
                      >
                        Confirm
                      </Button>
                      <Select
                        size="small"
                        style={{ width: 130 }}
                        value={row.status}
                        onChange={async (status) => {
                          try {
                            setOrderFeedback(null);
                            await api.patch(`/online/orders/${row.id}/status`, { status });
                            message.success('Order status updated');
                            setOrderFeedback({ type: 'success', message: `Order ${row.orderNo} status updated to ${status}.` });
                            load();
                          } catch (error) {
                            const detail = getApiErrorMessage(error, 'Failed to update order status');
                            setOrderFeedback({ type: 'error', message: detail });
                            message.error(detail);
                          }
                        }}
                        options={[
                          { value: 'NEW', label: 'NEW' },
                          { value: 'CONFIRMED', label: 'CONFIRMED' },
                          { value: 'PACKED', label: 'PACKED' },
                          { value: 'SHIPPED', label: 'SHIPPED' },
                          { value: 'DELIVERED', label: 'DELIVERED' },
                          { value: 'CANCELLED', label: 'CANCELLED' }
                        ]}
                      />
                    </Space>
                  )
                }
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        open={integrationSetupOpen}
        title="Integration Config"
        footer={null}
        onCancel={() => setIntegrationSetupOpen(false)}
        destroyOnHidden
      >
        <Form
          form={configForm}
          layout="vertical"
          onFinish={async (values) => {
            try {
              setConfigFeedback(null);
              await api.post('/integrations/configs', {
                ...values,
                shopId: selectedShopId
              });
              message.success('Integration config saved');
              setConfigFeedback({ type: 'success', message: 'Integration config saved successfully.' });
              configForm.resetFields();
              setIntegrationSetupOpen(false);
              load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to save config');
              setConfigFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {configFeedback ? <Alert style={{ marginBottom: 12 }} type={configFeedback.type} showIcon message={configFeedback.message} /> : null}
          {integrationProvider === 'FBR_POS' ? (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              showIcon
              message="FBR Fiscalization Service setup"
              description="Use the installed fiscalization bridge / API here. The ERP will send confirmed spare-parts invoice data, receive the FBR invoice number and QR payload, and print them on the bill."
            />
          ) : null}
          <Form.Item name="provider" label="Provider" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={[
                { value: 'SHOPIFY', label: 'SHOPIFY' },
                { value: 'WOOCOMMERCE', label: 'WOOCOMMERCE' },
                { value: 'FBR_POS', label: 'FBR FISCALIZATION SERVICE (POS)' },
                { value: 'CUSTOM', label: 'CUSTOM' }
              ]}
            />
          </Form.Item>
          <Form.Item name="storeName" label={integrationProvider === 'FBR_POS' ? 'Outlet / Service Name' : 'Store Name'} rules={[{ required: true }]}>
            <Input onChange={(event) => configForm.setFieldsValue({ storeName: toUppercaseValue(event.target.value) })} />
          </Form.Item>
          <Form.Item name="baseUrl" label={integrationProvider === 'FBR_POS' ? 'Service / API URL' : 'Base URL'}>
            <Input />
          </Form.Item>
          <Form.Item name="apiKey" label="API Key">
            <Input.Password />
          </Form.Item>
          <Form.Item name="apiSecret" label="API Secret">
            <Input.Password />
          </Form.Item>
          <Form.Item name="accessToken" label="Access Token / Bearer Token">
            <Input.Password />
          </Form.Item>
          {integrationProvider === 'FBR_POS' ? (
            <>
              <Form.Item name="webhookSecret" label="Bridge Secret (Optional)">
                <Input.Password />
              </Form.Item>
              <Form.Item name={['settings', 'sellerRegistrationNo']} label="Seller Registration No">
                <Input />
              </Form.Item>
              <Form.Item name={['settings', 'softwareRegistrationNo']} label="Software Registration No">
                <Input />
              </Form.Item>
              <Form.Item name={['settings', 'outletId']} label="Outlet / POS ID">
                <Input />
              </Form.Item>
              <Form.Item name={['settings', 'invoicePath']} label="Invoice Submit Path" tooltip="Default: /invoice">
                <Input placeholder="/invoice" />
              </Form.Item>
              <Form.Item name={['settings', 'testPath']} label="Health Check Path" tooltip="Default: /health">
                <Input placeholder="/health" />
              </Form.Item>
              <Form.Item
                name={['settings', 'printPartsOnlyNote']}
                valuePropName="checked"
                extra="Disabled by default. Turn this on only if you want the printed invoice to mention that FBR covers spare parts only."
              >
                <Checkbox>Print optional parts-only FBR note on mixed invoices</Checkbox>
              </Form.Item>
            </>
          ) : null}
          <Button htmlType="submit" type="primary" block>
            Save Config
          </Button>
        </Form>
      </Modal>
    </>
  );
}
