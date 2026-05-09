import { Alert, Button, Card, Col, Descriptions, Modal, Row, Space, Statistic, Table, Tag, Typography } from 'antd';

interface VendorPositionRow {
  id: string;
  orderNo: string;
  submittedAt?: string | null;
  ahlOrderNo?: string | null;
  paymentStatus: string;
  payableAmount: number | string;
  supplierCreditAmount: number | string;
  orderedQty: number | string;
  receivedQty: number | string;
  returnedQty: number | string;
  netReceivedQty: number | string;
  pendingQty: number | string;
  lastDoNo?: string | null;
  lastReceivedAt?: string | null;
  receiveStatus: 'NOT_RECEIVED' | 'PARTIAL' | 'RECEIVED' | 'RETURNED';
}

interface VendorPositionSupplierRow {
  key: string;
  supplierCode: string;
  supplierName: string;
  isAhl: boolean;
  orderCount: number;
  ahlOrders: number;
  payableOrders: number;
  pendingReceiptOrders: number;
  overdueReceiptOrders: number;
  highAgingReceiptOrders: number;
  netAmount: number;
  paidAmount: number;
  payableAmount: number;
  supplierCreditAmount: number;
  orderedQty: number;
  receivedQty: number;
  returnedQty: number;
  netReceivedQty: number;
  pendingQty: number;
  latestReceiptDoNo?: string | null;
  latestReceiptAt?: string | null;
  orders: VendorPositionRow[];
}

interface PurchasePaymentVoucherRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  amount: number | string;
  accountHead?: {
    id?: string;
    code?: string;
    name?: string;
    parentAccountHead?: { id?: string; code?: string; name?: string } | null;
  } | null;
  purchaseOrder?: {
    id: string;
    orderNo: string;
    ahlOrderNo?: string | null;
  } | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
}

interface Props {
  open: boolean;
  supplier: VendorPositionSupplierRow | null;
  payments: PurchasePaymentVoucherRow[];
  paymentSummary: {
    voucherCount: number;
    cancelRequestedCount: number;
    cancelledCount: number;
    paidAmount: number;
    latestPaymentAt: string | null;
  };
  paymentsLoading: boolean;
  onClose: () => void;
  onOpenPaymentLedger: () => void;
  onOpenPaymentTrace: (paymentId: string) => void;
  onPrintVoucher: (paymentId: string) => void;
  onOpenPurchase: (purchaseId: string) => void;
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

function treasuryAccountLabel(head?: {
  code?: string;
  name?: string;
  parentAccountHead?: { code?: string; name?: string } | null;
} | null) {
  if (!head?.code && !head?.name) {
    return '-';
  }
  if (head?.parentAccountHead?.name) {
    return `${head.parentAccountHead.name} / ${head.code ?? '-'} - ${head.name ?? '-'}`;
  }
  return `${head?.code ?? '-'} - ${head?.name ?? '-'}`;
}

function voucherCancellationStatusColor(status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null) {
  switch (status) {
    case 'REQUESTED':
      return 'orange';
    case 'APPROVED':
      return 'red';
    case 'REJECTED':
      return 'default';
    default:
      return 'green';
  }
}

function voucherCancellationStatusLabel(status?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null) {
  switch (status) {
    case 'REQUESTED':
      return 'CANCEL REQUESTED';
    case 'APPROVED':
      return 'CANCELLED';
    case 'REJECTED':
      return 'CANCEL REJECTED';
    default:
      return 'POSTED';
  }
}

function purchaseReceiveStatusColor(status?: VendorPositionRow['receiveStatus']) {
  switch (status) {
    case 'NOT_RECEIVED':
      return 'red';
    case 'PARTIAL':
      return 'orange';
    case 'RECEIVED':
      return 'green';
    case 'RETURNED':
      return 'purple';
    default:
      return 'default';
  }
}

function purchaseReceiveStatusLabel(status?: VendorPositionRow['receiveStatus']) {
  switch (status) {
    case 'NOT_RECEIVED':
      return 'Not Received';
    case 'PARTIAL':
      return 'Partial';
    case 'RECEIVED':
      return 'Received';
    case 'RETURNED':
      return 'Returned';
    default:
      return status ?? '-';
  }
}

export default function FinanceVendorPositionModal({
  open,
  supplier,
  payments,
  paymentSummary,
  paymentsLoading,
  onClose,
  onOpenPaymentLedger,
  onOpenPaymentTrace,
  onPrintVoucher,
  onOpenPurchase
}: Props) {
  return (
    <Modal
      open={open}
      width={1180}
      destroyOnHidden
      title={supplier ? `Vendor / AHL Position - ${supplier.supplierCode} - ${supplier.supplierName}` : 'Vendor / AHL Position'}
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>
      ]}
      onCancel={onClose}
    >
      {supplier ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Space wrap size={8}>
            {supplier.isAhl ? <Tag color="blue">AHL Exposure</Tag> : null}
            {supplier.highAgingReceiptOrders > 0 ? <Tag color="red">High Aging Receipts</Tag> : null}
            {supplier.overdueReceiptOrders > 0 && supplier.highAgingReceiptOrders === 0 ? (
              <Tag color="orange">Overdue Receipts</Tag>
            ) : null}
            {supplier.payableAmount > 0 ? <Tag color="gold">Payable Open</Tag> : null}
            {supplier.supplierCreditAmount > 0 ? <Tag color="cyan">Supplier Credit</Tag> : null}
          </Space>

          {(supplier.overdueReceiptOrders > 0 || supplier.payableAmount > 0) && (
            <Alert
              type={supplier.highAgingReceiptOrders > 0 ? 'error' : 'warning'}
              showIcon
              message={
                supplier.highAgingReceiptOrders > 0
                  ? 'This supplier has high-aging pending receipts that need follow-up.'
                  : 'This supplier still has open payable or receipt exposure.'
              }
            />
          )}

          <Row gutter={[12, 12]}>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Orders" value={supplier.orderCount} />
              </Card>
            </Col>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Net Purchase" value={supplier.netAmount} precision={2} />
              </Card>
            </Col>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Paid" value={supplier.paidAmount} precision={2} />
              </Card>
            </Col>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Payable" value={supplier.payableAmount} precision={2} />
              </Card>
            </Col>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Supplier Credit" value={supplier.supplierCreditAmount} precision={2} />
              </Card>
            </Col>
            <Col xs={24} md={8} xl={4}>
              <Card size="small">
                <Statistic title="Pending Qty" value={supplier.pendingQty} precision={2} />
              </Card>
            </Col>
          </Row>

          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="AHL Orders">{supplier.ahlOrders}</Descriptions.Item>
            <Descriptions.Item label="Open Payable Orders">{supplier.payableOrders}</Descriptions.Item>
            <Descriptions.Item label="Pending Receipt Orders">{supplier.pendingReceiptOrders}</Descriptions.Item>
            <Descriptions.Item label="Overdue Receipt Orders">{supplier.overdueReceiptOrders}</Descriptions.Item>
            <Descriptions.Item label="High Aging Receipt Orders">{supplier.highAgingReceiptOrders}</Descriptions.Item>
            <Descriptions.Item label="Latest Receipt">
              {supplier.latestReceiptDoNo ? `${supplier.latestReceiptDoNo} · ${shortDate(supplier.latestReceiptAt)}` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Ordered Qty">{Number(supplier.orderedQty ?? 0).toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="Received Qty">{Number(supplier.receivedQty ?? 0).toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="Returned Qty">{Number(supplier.returnedQty ?? 0).toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="Net Received Qty">{Number(supplier.netReceivedQty ?? 0).toFixed(2)}</Descriptions.Item>
          </Descriptions>

          <Card
            size="small"
            title={`Payment History (${paymentSummary.voucherCount})`}
            extra={
              <Button size="small" onClick={onOpenPaymentLedger}>
                Open Payment Ledger
              </Button>
            }
          >
            <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Statistic title="Payment Vouchers" value={paymentSummary.voucherCount} />
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Statistic title="Active Paid" value={paymentSummary.paidAmount} precision={2} />
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Statistic title="Cancel Pending" value={paymentSummary.cancelRequestedCount} />
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Statistic title="Latest Payment" value={paymentSummary.latestPaymentAt ? shortDate(paymentSummary.latestPaymentAt) : '-'} />
                </Card>
              </Col>
            </Row>
            {paymentSummary.cancelledCount > 0 ? (
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message={`${paymentSummary.cancelledCount} supplier payment voucher${
                  paymentSummary.cancelledCount === 1 ? ' is' : 's are'
                } already cancelled and excluded from the active paid total.`}
              />
            ) : null}
            {payments.length > 0 || paymentsLoading ? (
              <Table
                rowKey="id"
                dataSource={payments}
                loading={paymentsLoading}
                virtual
                scroll={{ x: 'max-content', y: 260 }}
                pagination={{ pageSize: 5 }}
                columns={[
                  { title: 'Voucher No', dataIndex: 'transactionNo' },
                  {
                    title: 'Order',
                    render: (_, row: PurchasePaymentVoucherRow) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text>{row.purchaseOrder?.orderNo ?? '-'}</Typography.Text>
                        <Typography.Text type="secondary">{row.purchaseOrder?.ahlOrderNo ?? '-'}</Typography.Text>
                      </Space>
                    )
                  },
                  { title: 'Date', render: (_, row: PurchasePaymentVoucherRow) => shortDate(row.transactionDate) },
                  { title: 'Paid By', render: (_, row: PurchasePaymentVoucherRow) => treasuryAccountLabel(row.accountHead) },
                  { title: 'Amount', render: (_, row: PurchasePaymentVoucherRow) => money(row.amount) },
                  {
                    title: 'Status',
                    render: (_, row: PurchasePaymentVoucherRow) => (
                      <Tag color={voucherCancellationStatusColor(row.cancellationStatus)}>
                        {voucherCancellationStatusLabel(row.cancellationStatus)}
                      </Tag>
                    )
                  },
                    {
                      title: 'Actions',
                      render: (_, row: PurchasePaymentVoucherRow) => (
                        <Space wrap size={8}>
                          <Button size="small" onClick={() => onOpenPaymentTrace(row.id)}>
                            View Trace
                          </Button>
                        <Button size="small" onClick={() => onPrintVoucher(row.id)}>
                          Print Voucher
                        </Button>
                        {row.purchaseOrder?.id ? (
                          <Button size="small" onClick={() => onOpenPurchase(row.purchaseOrder!.id)}>
                            Open Purchase
                          </Button>
                        ) : null}
                      </Space>
                    )
                  }
                ]}
              />
            ) : (
              <Alert
                type="info"
                showIcon
                message="No supplier payment vouchers are linked to this supplier in the current finance scope."
              />
            )}
          </Card>

          <Card size="small" title={`Linked Orders (${supplier.orders.length})`}>
            <Table
              rowKey="id"
              dataSource={supplier.orders}
              virtual
              scroll={{ x: 'max-content', y: 280 }}
              pagination={{ pageSize: 6 }}
              columns={[
                {
                  title: 'Order',
                  render: (_, row: VendorPositionRow) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.orderNo}</Typography.Text>
                      <Typography.Text type="secondary">{shortDate(row.submittedAt)}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Receive Status',
                  render: (_, row: VendorPositionRow) => (
                    <Tag color={purchaseReceiveStatusColor(row.receiveStatus)}>
                      {purchaseReceiveStatusLabel(row.receiveStatus)}
                    </Tag>
                  )
                },
                { title: 'Payment Status', dataIndex: 'paymentStatus' },
                { title: 'Pending Qty', render: (_, row: VendorPositionRow) => Number(row.pendingQty ?? 0).toFixed(2) },
                { title: 'Payable', render: (_, row: VendorPositionRow) => money(row.payableAmount) },
                { title: 'Supplier Credit', render: (_, row: VendorPositionRow) => money(row.supplierCreditAmount) },
                {
                  title: 'Latest Receipt',
                  render: (_, row: VendorPositionRow) => (row.lastDoNo ? `${row.lastDoNo} · ${shortDate(row.lastReceivedAt)}` : '-')
                },
                {
                  title: 'Actions',
                  render: (_, row: VendorPositionRow) => (
                    <Button size="small" onClick={() => onOpenPurchase(row.id)}>
                      Open Purchase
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
