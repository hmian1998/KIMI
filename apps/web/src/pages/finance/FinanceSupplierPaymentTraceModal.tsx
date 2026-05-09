import { Alert, Button, Card, Col, Descriptions, Modal, Row, Space, Statistic, Table, Tag, Typography } from 'antd';

interface PurchasePaymentVoucherRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  amount: number | string;
  description: string;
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
    supplier?: { name?: string | null } | null;
  } | null;
  createdBy?: { id?: string; username?: string; fullName?: string } | null;
  cancellationStatus?: 'REQUESTED' | 'APPROVED' | 'REJECTED' | null;
}

interface FinanceTransactionRow {
  id: string;
  transactionNo: string;
  transactionDate: string;
  direction: string;
  amount: number | string;
  description?: string | null;
  accountHead?: { id?: string; code?: string; name?: string } | null;
  createdBy?: { id?: string; username?: string; fullName?: string } | null;
}

interface Props {
  open: boolean;
  payment: PurchasePaymentVoucherRow | null;
  transactions: FinanceTransactionRow[];
  summary: {
    transactionCount: number;
    debitTotal: number;
    creditTotal: number;
  };
  onClose: () => void;
  onOpenTransactionsTable: () => void;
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

export default function FinanceSupplierPaymentTraceModal({
  open,
  payment,
  transactions,
  summary,
  onClose,
  onOpenTransactionsTable
}: Props) {
  return (
    <Modal
      open={open}
      width={1080}
      destroyOnHidden
      title={payment ? `Supplier Payment Trace - ${payment.transactionNo}` : 'Supplier Payment Trace'}
      footer={[
        payment ? (
          <Button key="open-transactions" onClick={onOpenTransactionsTable}>
            Open Transactions Table
          </Button>
        ) : null,
        <Button key="close" onClick={onClose}>
          Close
        </Button>
      ]}
      onCancel={onClose}
    >
      {payment ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="Voucher No">{payment.transactionNo}</Descriptions.Item>
            <Descriptions.Item label="Date">{shortDate(payment.transactionDate)}</Descriptions.Item>
            <Descriptions.Item label="Supplier">{payment.purchaseOrder?.supplier?.name ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="Order">{payment.purchaseOrder?.orderNo ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="AHL Order">{payment.purchaseOrder?.ahlOrderNo ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="Paid By">{treasuryAccountLabel(payment.accountHead)}</Descriptions.Item>
            <Descriptions.Item label="Amount">{money(payment.amount)}</Descriptions.Item>
            <Descriptions.Item label="Created By">
              {payment.createdBy?.fullName || payment.createdBy?.username || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Cancellation">
              <Tag color={voucherCancellationStatusColor(payment.cancellationStatus)}>
                {voucherCancellationStatusLabel(payment.cancellationStatus)}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Description" span={2}>
              {payment.description || '-'}
            </Descriptions.Item>
          </Descriptions>

          <Row gutter={[12, 12]}>
            <Col xs={24} md={8}>
              <Card size="small">
                <Statistic title="Linked Entries" value={summary.transactionCount} />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small">
                <Statistic title="Debit Total" value={summary.debitTotal} precision={2} />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small">
                <Statistic title="Credit Total" value={summary.creditTotal} precision={2} />
              </Card>
            </Col>
          </Row>

          {transactions.length > 0 ? (
            <Table
              rowKey="id"
              dataSource={transactions}
              virtual
              scroll={{ x: 'max-content', y: 320 }}
              pagination={{ pageSize: 8 }}
              columns={[
                {
                  title: 'Txn No',
                  render: (_, row: FinanceTransactionRow) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong={row.transactionNo === payment.transactionNo}>{row.transactionNo}</Typography.Text>
                      {row.transactionNo === payment.transactionNo ? (
                        <Typography.Text type="secondary">Selected payment voucher</Typography.Text>
                      ) : null}
                    </Space>
                  )
                },
                { title: 'Date', render: (_, row: FinanceTransactionRow) => shortDate(row.transactionDate) },
                { title: 'Head', render: (_, row: FinanceTransactionRow) => row.accountHead?.name || '-' },
                { title: 'Direction', dataIndex: 'direction' },
                { title: 'Amount', render: (_, row: FinanceTransactionRow) => money(row.amount) },
                {
                  title: 'Created By',
                  render: (_, row: FinanceTransactionRow) => row.createdBy?.fullName || row.createdBy?.username || '-'
                },
                { title: 'Description', dataIndex: 'description' }
              ]}
            />
          ) : (
            <Alert
              type="info"
              showIcon
              message="No linked finance transactions were found for this order inside the current shop scope."
            />
          )}
        </Space>
      ) : null}
    </Modal>
  );
}
