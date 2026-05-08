import { Alert, Button, Card, Col, Descriptions, Modal, Row, Space, Statistic, Table, Typography } from 'antd';

interface CustomerLedgerDetail {
  customer: {
    id: string;
    code: string;
    businessName: string;
    fullName: string;
    phone: string;
    address?: string | null;
    region?: string | null;
    salesManagerName?: string | null;
    isArchived?: boolean;
  };
  summary: {
    invoiceCount: number;
    paymentCount: number;
    billedTotal: number | string;
    paidTotal: number | string;
    dueTotal: number | string;
    openingBalance?: number | string;
    debitTotal?: number | string;
    creditTotal?: number | string;
    closingBalance?: number | string;
    balanceSide?: string;
    lastInvoiceDate?: string | null;
    lastPaymentDate?: string | null;
  };
  entries: Array<{
    key: string;
    entryDate: string;
    refNo: string;
    particulars: string;
    debit: number | string;
    credit: number | string;
    openingBalance: number | string;
    closingBalance: number | string;
    balanceSide: string;
    notes?: string | null;
  }>;
  invoices: Array<{
    id: string;
    invoiceNo: string;
    saleDate: string;
    pricingMode?: 'RETAIL' | 'WHOLESALE';
    paymentMethod?: string | null;
    netTotal: number | string;
    paidTotal: number | string;
    dueTotal: number | string;
    notes?: string | null;
    items: Array<{
      id: string;
      description: string;
      quantity: number;
      unitPrice: number | string;
      lineTotal: number | string;
      discount: number | string;
      part?: { code?: string | null; name?: string | null } | null;
    }>;
  }>;
  payments: Array<{
    id: string;
    saleId: string;
    voucherNo: string;
    manualBookNo?: number | null;
    manualPageNo?: number | null;
    paymentDate: string;
    paymentMethod?: string | null;
    amount: number | string;
    notes?: string | null;
    invoiceNo: string;
  }>;
  advances: Array<{
    id: string;
    receiptNo: string;
    manualBookNo: number;
    manualPageNo: number;
    paymentDate: string;
    paymentMethod?: string | null;
    amount: number | string;
    notes?: string | null;
    receivedIntoAccountHead?: { id?: string; code?: string | null; name?: string | null } | null;
  }>;
}

interface Props {
  open: boolean;
  loading: boolean;
  error: string | null;
  detail: CustomerLedgerDetail | null;
  selectedShopId?: string;
  onClose: () => void;
  onOpenPrintDocument: (path: string) => void;
  onOpenInvoiceView: (saleId: string) => void;
}

function money(value: number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

function shortDate(value: string | null | undefined) {
  if (!value) {
    return '-';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return String(value);
  }
  return parsed.toLocaleDateString();
}

function paymentChannelLabel(value?: string | null) {
  switch ((value || '').toUpperCase()) {
    case 'CARD':
      return 'Card';
    case 'ONLINE_TRANSFER':
      return 'Online Transfer';
    case 'CASH':
      return 'Cash';
    default:
      return value || '-';
  }
}

export default function FinanceCustomerLedgerModal({
  open,
  loading,
  error,
  detail,
  selectedShopId,
  onClose,
  onOpenPrintDocument,
  onOpenInvoiceView
}: Props) {
  return (
    <Modal
      open={open}
      width={1180}
      footer={[
        detail ? (
          <Button
            key="print"
            onClick={() =>
              onOpenPrintDocument(
                `/finance/customer-ledgers/${detail.customer.id}/print${selectedShopId ? `?shopId=${selectedShopId}` : ''}`
              )
            }
          >
            Print Ledger
          </Button>
        ) : null,
        <Button key="close" onClick={onClose}>
          Close
        </Button>
      ]}
      onCancel={onClose}
      title={detail ? `Customer Ledger - ${detail.customer.businessName || detail.customer.fullName}` : 'Customer Ledger'}
    >
      {loading ? (
        <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
          Loading customer ledger...
        </Typography.Paragraph>
      ) : null}
      {error ? <Alert style={{ marginBottom: 16 }} type="error" showIcon message={error} /> : null}
      {detail ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="Business Name">{detail.customer.businessName || detail.customer.fullName}</Descriptions.Item>
            <Descriptions.Item label="Contact">{detail.customer.fullName}</Descriptions.Item>
            <Descriptions.Item label="Phone">{detail.customer.phone}</Descriptions.Item>
            <Descriptions.Item label="Region">{detail.customer.region || '-'}</Descriptions.Item>
            <Descriptions.Item label="Address">{detail.customer.address || '-'}</Descriptions.Item>
            <Descriptions.Item label="Sales Manager">{detail.customer.salesManagerName || '-'}</Descriptions.Item>
          </Descriptions>

          <Row gutter={12}>
            <Col span={6}>
              <Card size="small">
                <Statistic title="Invoices" value={detail.summary.invoiceCount} />
              </Card>
            </Col>
            <Col span={6}>
              <Card size="small">
                <Statistic title="Payments" value={detail.summary.paymentCount} />
              </Card>
            </Col>
            <Col span={6}>
              <Card size="small">
                <Statistic title="Billed" value={Number(detail.summary.billedTotal ?? 0)} precision={2} />
              </Card>
            </Col>
            <Col span={6}>
              <Card size="small">
                <Statistic title="Due" value={Number(detail.summary.dueTotal ?? 0)} precision={2} />
              </Card>
            </Col>
          </Row>

          <Card title="Running Ledger" size="small">
            <Table
              rowKey="key"
              dataSource={detail.entries}
              virtual
              scroll={{ x: 'max-content', y: 240 }}
              pagination={{ pageSize: 8 }}
              columns={[
                { title: 'Date', render: (_, row) => shortDate(row.entryDate) },
                { title: 'Ref', dataIndex: 'refNo' },
                { title: 'Particulars', dataIndex: 'particulars' },
                { title: 'Opening', render: (_, row) => money(row.openingBalance) },
                { title: 'Debit', render: (_, row) => money(row.debit) },
                { title: 'Credit', render: (_, row) => money(row.credit) },
                { title: 'Closing', render: (_, row) => money(row.closingBalance) },
                { title: 'Side', dataIndex: 'balanceSide' }
              ]}
            />
          </Card>

          <Card title="Bills / Invoices" size="small">
            <Table
              rowKey="id"
              dataSource={detail.invoices}
              virtual
              scroll={{ x: 'max-content', y: 260 }}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: 'Invoice', dataIndex: 'invoiceNo' },
                { title: 'Date', render: (_, row) => shortDate(row.saleDate) },
                { title: 'Price Tier', render: (_, row) => row.pricingMode ?? 'RETAIL' },
                { title: 'Payment Channel', render: (_, row) => row.paymentMethod || '-' },
                { title: 'Net', render: (_, row) => money(row.netTotal) },
                { title: 'Paid', render: (_, row) => money(row.paidTotal) },
                { title: 'Due', render: (_, row) => money(row.dueTotal) },
                { title: 'Items', render: (_, row) => row.items.length },
                {
                  title: 'Actions',
                  width: 240,
                  render: (_, row) => (
                    <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                      <Button size="small" onClick={() => onOpenInvoiceView(row.id)}>
                        View
                      </Button>
                      <Button size="small" onClick={() => onOpenPrintDocument(`/sales/${row.id}/print`)}>
                        Print Bill
                      </Button>
                    </Space>
                  )
                }
              ]}
              expandable={{
                expandedRowRender: (row) => (
                  <Table
                    rowKey="id"
                    size="small"
                    virtual
                    pagination={false}
                    scroll={{ x: 'max-content', y: 260 }}
                    dataSource={row.items}
                    columns={[
                      {
                        title: 'Part / Description',
                        render: (_, item) => (item.part?.code ? `${item.part.code} - ${item.part.name ?? item.description}` : item.description)
                      },
                      { title: 'Qty', dataIndex: 'quantity' },
                      { title: 'Unit Price', render: (_, item) => money(item.unitPrice) },
                      { title: 'Discount', render: (_, item) => money(item.discount) },
                      { title: 'Line Total', render: (_, item) => money(item.lineTotal) }
                    ]}
                  />
                )
              }}
            />
          </Card>

          <Card title="Payment Vouchers" size="small">
            <Table
              rowKey="id"
              dataSource={detail.payments}
              virtual
              scroll={{ x: 'max-content', y: 240 }}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: 'Voucher', dataIndex: 'voucherNo' },
                {
                  title: 'Manual Ref',
                  render: (_, row) => (row.manualBookNo && row.manualPageNo ? `B# ${row.manualBookNo} / P# ${row.manualPageNo}` : '-')
                },
                { title: 'Invoice', dataIndex: 'invoiceNo' },
                { title: 'Date', render: (_, row) => shortDate(row.paymentDate) },
                { title: 'Payment Channel', render: (_, row) => paymentChannelLabel(row.paymentMethod) },
                { title: 'Amount', render: (_, row) => money(row.amount) },
                { title: 'Notes', dataIndex: 'notes' },
                {
                  title: 'Actions',
                  render: (_, row) => (
                    <Space wrap size={8}>
                      <Button size="small" onClick={() => onOpenInvoiceView(row.saleId)}>
                        View Invoice
                      </Button>
                      <Button size="small" onClick={() => onOpenPrintDocument(`/finance/sale-payments/${row.id}/print`)}>
                        Print Voucher
                      </Button>
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          <Card title="Advance Vouchers" size="small">
            <Table
              rowKey="id"
              dataSource={detail.advances}
              virtual
              scroll={{ x: 'max-content', y: 220 }}
              pagination={{ pageSize: 6 }}
              columns={[
                { title: 'Receipt', dataIndex: 'receiptNo' },
                {
                  title: 'Manual Ref',
                  render: (_, row) => `B# ${row.manualBookNo} / P# ${row.manualPageNo}`
                },
                { title: 'Date', render: (_, row) => shortDate(row.paymentDate) },
                { title: 'Receipt Channel', render: (_, row) => paymentChannelLabel(row.paymentMethod) },
                {
                  title: 'Received Into',
                  render: (_, row) =>
                    row.receivedIntoAccountHead?.code
                      ? `${row.receivedIntoAccountHead.code} - ${row.receivedIntoAccountHead.name ?? ''}`.trim()
                      : '-'
                },
                { title: 'Amount', render: (_, row) => money(row.amount) },
                { title: 'Notes', dataIndex: 'notes' },
                {
                  title: 'Print',
                  render: (_, row) => (
                    <Button size="small" onClick={() => onOpenPrintDocument(`/finance/customer-advances/${row.id}/print`)}>
                      Print Receipt
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Space>
      ) : null}
    </Modal>
  );
}
