import { Alert, Button, Descriptions, Modal, Space, Table, Typography } from 'antd';
import dayjs from 'dayjs';

interface InvoiceViewSale {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | string | null;
  manualPageNo?: number | string | null;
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
  shop?: {
    code?: string | null;
    name?: string | null;
  } | null;
  customer?: {
    fullName?: string | null;
    businessName?: string | null;
    phone?: string | null;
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

interface Props {
  open: boolean;
  loading: boolean;
  error: string | null;
  invoice: InvoiceViewSale | null;
  onClose: () => void;
  onPrint: (invoiceId: string) => void;
}

function money(value: number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

function customerDisplayName(customer?: { businessName?: string | null; fullName?: string | null } | null) {
  return customer?.businessName?.trim() || customer?.fullName?.trim() || 'Walk-in Customer';
}

export default function FinanceInvoiceViewModal({ open, loading, error, invoice, onClose, onPrint }: Props) {
  return (
    <Modal
      open={open}
      width={1080}
      title={invoice ? `Invoice View - ${invoice.invoiceNo}` : 'Invoice View'}
      destroyOnHidden
      footer={[
        <Button key="print" disabled={!invoice} onClick={() => (invoice ? onPrint(invoice.id) : undefined)}>
          Print
        </Button>,
        <Button key="close" onClick={onClose}>
          Close
        </Button>
      ]}
      onCancel={onClose}
    >
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        {error ? <Alert type="error" showIcon message={error} /> : null}
        {loading ? (
          <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
            Loading invoice...
          </Typography.Paragraph>
        ) : invoice ? (
          <>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Invoice">{invoice.invoiceNo}</Descriptions.Item>
              <Descriptions.Item label="Status">{invoice.status}</Descriptions.Item>
              <Descriptions.Item label="Business Name">{customerDisplayName(invoice.customer)}</Descriptions.Item>
              <Descriptions.Item label="Contact Name">{invoice.customer?.fullName?.trim() || '-'}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {invoice.shop?.code ? `${invoice.shop.code} - ${invoice.shop.name ?? ''}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Date">{dayjs(invoice.saleDate).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
              <Descriptions.Item label="Price Tier">{invoice.pricingMode ?? 'RETAIL'}</Descriptions.Item>
              <Descriptions.Item label="Payment Method">{invoice.paymentMethod ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Credit Voucher Ref">
                {invoice.manualBookNo && invoice.manualPageNo ? `B# ${invoice.manualBookNo} / P# ${invoice.manualPageNo}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Job Card">{invoice.serviceJob?.jobNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Vehicle Reg">{invoice.serviceJob?.vehicleRegistrationNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Chassis No">{invoice.serviceJob?.vehicleChassisNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Phone">{invoice.customer?.phone?.trim() || '-'}</Descriptions.Item>
            </Descriptions>

            <Table
              rowKey="id"
              size="small"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={invoice.items ?? []}
              columns={[
                {
                  title: 'Item',
                  render: (_, row) => (row.part?.code ? `${row.part.code} - ${row.part.name ?? row.description}` : row.description)
                },
                { title: 'Qty', dataIndex: 'quantity' },
                { title: 'Unit Price', render: (_, row) => money(row.unitPrice) },
                { title: 'Discount', render: (_, row) => money(row.discount) },
                { title: 'Line Total', render: (_, row) => money(row.lineTotal) }
              ]}
            />

            <Descriptions bordered size="small" column={3}>
              <Descriptions.Item label="Sub Total">{money(invoice.subTotal)}</Descriptions.Item>
              <Descriptions.Item label="Discount">{money(invoice.discountTotal)}</Descriptions.Item>
              <Descriptions.Item label="Tax">{money(invoice.taxTotal)}</Descriptions.Item>
              <Descriptions.Item label="Net Total">{money(invoice.netTotal)}</Descriptions.Item>
              <Descriptions.Item label="Paid">{money(invoice.paidTotal)}</Descriptions.Item>
              <Descriptions.Item label="Due">{money(invoice.dueTotal)}</Descriptions.Item>
            </Descriptions>

            {invoice.notes?.trim() ? (
              <div>
                <Typography.Text type="secondary">Notes</Typography.Text>
                <div>{invoice.notes}</div>
              </div>
            ) : null}
          </>
        ) : (
          <Alert type="warning" showIcon message="Invoice details are not available right now." />
        )}
      </Space>
    </Modal>
  );
}
