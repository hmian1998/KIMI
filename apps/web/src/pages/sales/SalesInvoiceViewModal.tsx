import { Alert, Descriptions, Modal, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';

interface SalesFeedback {
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface SaleInvoiceItem {
  id: string;
  description: string;
  quantity: number;
  quantityReturned?: number;
  unitPrice: number;
  lineTotal: number;
  part?: { code?: string | null; name?: string | null } | null;
}

interface CreditVoucherEditRequest {
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  newBookNo: number;
  newPageNo: number;
  reviewNotes?: string | null;
}

interface CreditSaleVoidRequest {
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  reason: string;
  reviewNotes?: string | null;
}

interface InvoiceViewSale {
  id: string;
  invoiceNo: string;
  manualBookNo?: number | null;
  manualPageNo?: number | null;
  status: string;
  saleDate: string;
  netTotal: number;
  paidTotal: number;
  dueTotal: number;
  subTotal: number;
  discountTotal: number;
  taxTotal: number;
  paymentMethod?: string | null;
  notes?: string | null;
  pricingMode?: string | null;
  fbrPosStatus?: string;
  fbrPosInvoiceNo?: string | null;
  fbrPosError?: string | null;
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
  } | null;
  creditSaleVoidRequests?: CreditSaleVoidRequest[];
  voucherEditRequests?: CreditVoucherEditRequest[];
  items?: SaleInvoiceItem[];
}

interface Props {
  open: boolean;
  loading: boolean;
  feedback: SalesFeedback | null;
  invoice: InvoiceViewSale | null;
  footer: ReactNode[];
  onClose: () => void;
  money: (value: number | string | null | undefined) => string;
}

export default function SalesInvoiceViewModal({
  open,
  loading,
  feedback,
  invoice,
  footer,
  onClose,
  money
}: Props) {
  const getCustomerDisplayName = (customer?: InvoiceViewSale['customer'] | null) =>
    customer?.businessName?.trim() || customer?.fullName?.trim() || 'Walk-in';

  const getLatestCreditSaleVoidRequest = (sale?: InvoiceViewSale | null) => sale?.creditSaleVoidRequests?.[0] ?? null;
  const getLatestVoucherEditRequest = (sale?: InvoiceViewSale | null) => sale?.voucherEditRequests?.[0] ?? null;

  const fbrPosTagColor = (status?: string | null) => {
    switch (status) {
      case 'SYNCED':
        return 'green';
      case 'FAILED':
        return 'red';
      case 'PENDING':
        return 'gold';
      case 'NOT_REQUIRED':
        return 'blue';
      default:
        return 'default';
    }
  };

  const fbrPosTagLabel = (status?: string | null) => {
    switch (status) {
      case 'SYNCED':
        return 'FBR Synced';
      case 'FAILED':
        return 'FBR Failed';
      case 'PENDING':
        return 'FBR Pending';
      case 'NOT_REQUIRED':
        return 'Parts Only Rule';
      default:
        return 'No FBR';
    }
  };

  const creditSaleVoidTagColor = (status?: string | null) => {
    switch (status) {
      case 'REQUESTED':
        return 'gold';
      case 'APPROVED':
        return 'red';
      case 'REJECTED':
        return 'default';
      default:
        return 'blue';
    }
  };

  const creditSaleVoidTagLabel = (status?: string | null) => {
    switch (status) {
      case 'REQUESTED':
        return 'Void Requested';
      case 'APPROVED':
        return 'Voided';
      case 'REJECTED':
        return 'Void Rejected';
      default:
        return 'Manual Credit';
    }
  };

  return (
    <Modal
      open={open}
      title={invoice ? `Invoice — ${invoice.invoiceNo}` : 'Invoice Details'}
      width={980}
      footer={footer}
      onCancel={onClose}
      destroyOnHidden
    >
      <Space direction="vertical" size={14} style={{ width: '100%' }}>
        {feedback ? <Alert type={feedback.type} showIcon message={feedback.message} /> : null}
        {loading ? (
          <Typography.Text type="secondary">Loading invoice details...</Typography.Text>
        ) : invoice ? (
          <>
            {(() => {
              const latestCreditVoidRequest = getLatestCreditSaleVoidRequest(invoice);
              if (!invoice.manualBookNo || !invoice.manualPageNo) {
                return null;
              }

              return (
                <Alert
                  type={
                    latestCreditVoidRequest?.status === 'APPROVED'
                      ? 'error'
                      : latestCreditVoidRequest?.status === 'REQUESTED'
                        ? 'warning'
                        : latestCreditVoidRequest?.status === 'REJECTED'
                          ? 'info'
                          : 'success'
                  }
                  showIcon
                  message={creditSaleVoidTagLabel(latestCreditVoidRequest?.status)}
                  description={
                    latestCreditVoidRequest
                      ? `${latestCreditVoidRequest.reason}${
                          latestCreditVoidRequest.reviewNotes ? ` | Review: ${latestCreditVoidRequest.reviewNotes}` : ''
                        }`
                      : `Manual credit sale voucher B# ${invoice.manualBookNo} / P# ${invoice.manualPageNo}`
                  }
                />
              );
            })()}
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Invoice">{invoice.invoiceNo}</Descriptions.Item>
              <Descriptions.Item label="Status">{invoice.status}</Descriptions.Item>
              <Descriptions.Item label="Business Name">{getCustomerDisplayName(invoice.customer)}</Descriptions.Item>
              <Descriptions.Item label="Contact Name">{invoice.customer?.fullName?.trim() || '-'}</Descriptions.Item>
              <Descriptions.Item label="Shop">
                {invoice.shop?.code ? `${invoice.shop.code} - ${invoice.shop.name ?? ''}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Date">{dayjs(invoice.saleDate).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
              <Descriptions.Item label="Price Tier">{invoice.pricingMode ?? 'RETAIL'}</Descriptions.Item>
              <Descriptions.Item label="Payment Method">{invoice.paymentMethod ?? '-'}</Descriptions.Item>
              <Descriptions.Item label="FBR POS Status">
                <Space direction="vertical" size={4}>
                  <Tag color={fbrPosTagColor(invoice.fbrPosStatus)}>{fbrPosTagLabel(invoice.fbrPosStatus)}</Tag>
                  {invoice.fbrPosInvoiceNo ? <span>{invoice.fbrPosInvoiceNo}</span> : null}
                  {invoice.fbrPosError?.trim() ? <Typography.Text type="danger">{invoice.fbrPosError}</Typography.Text> : null}
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="Credit Voucher Ref">
                {invoice.manualBookNo && invoice.manualPageNo ? (
                  <Space direction="vertical" size={2}>
                    <span>
                      <strong>B# {invoice.manualBookNo} / P# {invoice.manualPageNo}</strong>
                    </span>
                    <span>
                      Paid: {Number(invoice.paidTotal).toFixed(2)} | Due: {Number(invoice.dueTotal).toFixed(2)}
                    </span>
                    {(() => {
                      const editRequest = getLatestVoucherEditRequest(invoice);
                      if (!editRequest) {
                        return null;
                      }
                      const color = editRequest.status === 'APPROVED' ? 'green' : editRequest.status === 'REQUESTED' ? 'orange' : 'default';
                      return (
                        <Tag color={color}>
                          {editRequest.status === 'APPROVED'
                            ? `Voucher changed → B# ${editRequest.newBookNo} / P# ${editRequest.newPageNo}`
                            : editRequest.status === 'REQUESTED'
                              ? `Edit pending: B# ${editRequest.newBookNo} / P# ${editRequest.newPageNo}`
                              : `Edit rejected: ${editRequest.reviewNotes || ''}`}
                        </Tag>
                      );
                    })()}
                  </Space>
                ) : (
                  '-'
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Credit Void Status">
                {invoice.manualBookNo && invoice.manualPageNo ? (
                  <Tag color={creditSaleVoidTagColor(getLatestCreditSaleVoidRequest(invoice)?.status)}>
                    {creditSaleVoidTagLabel(getLatestCreditSaleVoidRequest(invoice)?.status)}
                  </Tag>
                ) : (
                  '-'
                )}
              </Descriptions.Item>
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
                  render: (_, row: SaleInvoiceItem) => (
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
                  render: (_, row: SaleInvoiceItem) => money(row.unitPrice)
                },
                {
                  title: 'Line Total',
                  width: 120,
                  render: (_, row: SaleInvoiceItem) => money(row.lineTotal)
                }
              ]}
            />

            <Descriptions bordered size="small" column={2}>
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
