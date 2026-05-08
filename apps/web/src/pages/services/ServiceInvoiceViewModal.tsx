import { Alert, Button, Descriptions, Modal, Space, Table, Typography } from 'antd';
import dayjs from 'dayjs';

interface InvoiceSearchItem {
  id: string;
  description: string;
  quantity: number;
  quantityReturned?: number;
  unitPrice: number | string;
  part?: { code?: string | null; name?: string | null } | null;
}

interface InvoiceViewDetail {
  id: string;
  invoiceNo: string;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  saleDate: string;
  netTotal: number | string;
  dueTotal: number | string;
  subTotal: number | string;
  discountTotal: number | string;
  taxTotal: number | string;
  paidTotal: number | string;
  paymentMethod?: string | null;
  pricingMode?: string | null;
  notes?: string | null;
  customer?: {
    fullName?: string | null;
    businessName?: string | null;
    phone?: string | null;
  } | null;
  serviceJob?: {
    id: string;
    jobNo?: string | null;
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  } | null;
  shop?: {
    code?: string | null;
    name?: string | null;
  } | null;
  items?: InvoiceSearchItem[];
}

interface ServiceModalFeedback {
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface Props {
  open: boolean;
  loading: boolean;
  feedback: ServiceModalFeedback | null;
  invoice: InvoiceViewDetail | null;
  onClose: () => void;
  onPrint: (invoiceId: string) => void;
}

function getServiceVehiclePrimaryIdentity(target?: {
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
} | null) {
  return (
    target?.vehicleRegistrationNo?.trim() ||
    target?.vehicleChassisNo?.trim() ||
    target?.vehicleEngineNo?.trim() ||
    'No reg no'
  );
}

export default function ServiceInvoiceViewModal({ open, loading, feedback, invoice, onClose, onPrint }: Props) {
  return (
    <Modal
      open={open}
      title={
        invoice
          ? `Invoice View - ${invoice.invoiceNo}${invoice.serviceJob?.vehicleRegistrationNo ? ` | ${invoice.serviceJob.vehicleRegistrationNo}` : ''}`
          : 'Invoice View'
      }
      width={980}
      destroyOnHidden
      footer={[
        <Button key="close" onClick={onClose}>
          Close
        </Button>,
        <Button key="print" type="primary" disabled={!invoice} onClick={() => (invoice ? onPrint(invoice.id) : undefined)}>
          Print Invoice
        </Button>
      ]}
      onCancel={onClose}
    >
      <Space direction="vertical" style={{ width: '100%' }} size={14}>
        {feedback ? <Alert type={feedback.type} showIcon message={feedback.message} /> : null}
        {loading ? (
          <Typography.Text type="secondary">Loading invoice details...</Typography.Text>
        ) : invoice ? (
          <>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Invoice">{invoice.invoiceNo}</Descriptions.Item>
              <Descriptions.Item label="Status">{invoice.status}</Descriptions.Item>
              <Descriptions.Item label="Reg Number">{getServiceVehiclePrimaryIdentity(invoice.serviceJob)}</Descriptions.Item>
              <Descriptions.Item label="Contact Name">{invoice.customer?.fullName?.trim() || '-'}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {invoice.shop?.code ? `${invoice.shop.code} - ${invoice.shop.name ?? ''}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Date">{dayjs(invoice.saleDate).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
              <Descriptions.Item label="Price Tier">{invoice.pricingMode ?? 'RETAIL'}</Descriptions.Item>
              <Descriptions.Item label="Payment Method">{invoice.paymentMethod ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Job Card">{invoice.serviceJob?.jobNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Chassis No">{invoice.serviceJob?.vehicleChassisNo ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="Vehicle Reg">{invoice.serviceJob?.vehicleRegistrationNo ?? '-'}</Descriptions.Item>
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
                  render: (_, row: InvoiceSearchItem) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.part?.code ? `${row.part.code} - ${row.description}` : row.description}</Typography.Text>
                      <Typography.Text type="secondary">
                        Qty {row.quantity} | Returned {Number(row.quantityReturned ?? 0)}
                      </Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Unit Price',
                  width: 120,
                  render: (_, row: InvoiceSearchItem) => Number(row.unitPrice).toFixed(2)
                },
                {
                  title: 'Line Total',
                  width: 120,
                  render: (_, row: InvoiceSearchItem) => (Number(row.quantity) * Number(row.unitPrice)).toFixed(2)
                }
              ]}
            />

            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Sub Total">{Number(invoice.subTotal ?? 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Discount">{Number(invoice.discountTotal ?? 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Tax">{Number(invoice.taxTotal ?? 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Net Total">{Number(invoice.netTotal ?? 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Paid">{Number(invoice.paidTotal ?? 0).toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Due">{Number(invoice.dueTotal ?? 0).toFixed(2)}</Descriptions.Item>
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
