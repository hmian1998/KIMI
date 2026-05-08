import { Alert, Button, Col, Input, InputNumber, Modal, Row, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';

type InvoiceStatusFilter = 'ALL' | 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
type ReturnRequestStatusValue = 'REQUESTED' | 'APPROVED' | 'REJECTED';

interface InvoiceReturnRequest {
  id: string;
  requestNo: string;
  status: ReturnRequestStatusValue;
  requestedAt: string;
}

interface InvoiceSearchItem {
  id: string;
  description: string;
  quantity: number;
  quantityReturned?: number;
  unitPrice: number | string;
  part?: { code?: string | null; name?: string | null } | null;
}

interface InvoiceSearchRow {
  id: string;
  invoiceNo: string;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  saleDate: string;
  netTotal: number | string;
  dueTotal: number | string;
  customer?: { fullName?: string | null; businessName?: string | null } | null;
  serviceJob?: {
    id: string;
    jobNo?: string | null;
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  } | null;
  returnRequests?: InvoiceReturnRequest[];
  items?: InvoiceSearchItem[];
}

interface ServiceModalFeedback {
  type: 'success' | 'error' | 'warning';
  message: string;
}

interface Props {
  open: boolean;
  rows: InvoiceSearchRow[];
  loading: boolean;
  query: string;
  invoiceNo: string;
  status: InvoiceStatusFilter;
  feedback: ServiceModalFeedback | null;
  canRequestInvoiceReturn: boolean;
  returnTarget: InvoiceSearchRow | null;
  returnReason: string;
  returnQtyByItemId: Record<string, number>;
  returnSubmitting: boolean;
  returnFeedback: ServiceModalFeedback | null;
  onClose: () => void;
  onQueryChange: (value: string) => void;
  onInvoiceNoChange: (value: string) => void;
  onStatusChange: (value: InvoiceStatusFilter) => void;
  onSearch: () => void;
  onClear: () => void;
  onOpenInvoiceView: (saleId: string) => void;
  onPrintInvoice: (saleId: string) => void;
  onOpenReturnRequest: (row: InvoiceSearchRow) => void;
  onCancelReturnRequest: () => void;
  onReturnReasonChange: (value: string) => void;
  onReturnQtyChange: (itemId: string, quantity: number) => void;
  onSubmitReturn: () => void;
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

function getServiceVehicleSecondaryIdentity(target?: {
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
} | null) {
  const primary = getServiceVehiclePrimaryIdentity(target);
  const values = [target?.vehicleChassisNo?.trim(), target?.vehicleEngineNo?.trim()].filter(
    (value) => Boolean(value) && value !== primary
  );
  return values.length > 0 ? values.join(' | ') : null;
}

function getServiceInvoicePrimaryIdentity(invoice?: Pick<InvoiceSearchRow, 'serviceJob'> | null) {
  return getServiceVehiclePrimaryIdentity(invoice?.serviceJob);
}

function getServiceInvoiceSecondaryIdentity(invoice?: Pick<InvoiceSearchRow, 'serviceJob'> | null) {
  return getServiceVehicleSecondaryIdentity(invoice?.serviceJob);
}

function getLatestInvoiceReturnRequest(row?: { returnRequests?: InvoiceReturnRequest[] | null } | null) {
  return row?.returnRequests?.[0] ?? null;
}

function getRemainingInvoiceReturnQty(item: Pick<InvoiceSearchItem, 'quantity' | 'quantityReturned'>) {
  return Math.max(0, Number(item.quantity) - Number(item.quantityReturned ?? 0));
}

function returnRequestTagColor(status: ReturnRequestStatusValue): string {
  if (status === 'APPROVED') return 'green';
  if (status === 'REJECTED') return 'red';
  return 'orange';
}

export default function ServiceInvoiceFinderModal({
  open,
  rows,
  loading,
  query,
  invoiceNo,
  status,
  feedback,
  canRequestInvoiceReturn,
  returnTarget,
  returnReason,
  returnQtyByItemId,
  returnSubmitting,
  returnFeedback,
  onClose,
  onQueryChange,
  onInvoiceNoChange,
  onStatusChange,
  onSearch,
  onClear,
  onOpenInvoiceView,
  onPrintInvoice,
  onOpenReturnRequest,
  onCancelReturnRequest,
  onReturnReasonChange,
  onReturnQtyChange,
  onSubmitReturn
}: Props) {
  return (
    <>
      <Modal
        open={open}
        title="Invoice Finder (Old Bills)"
        width={1320}
        onCancel={onClose}
        footer={null}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row gutter={8}>
            <Col span={10}>
              <Input
                allowClear
                placeholder="Search by reg, chassis, engine..."
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                onPressEnter={onSearch}
              />
            </Col>
            <Col span={6}>
              <Input
                allowClear
                placeholder="Invoice number"
                value={invoiceNo}
                onChange={(event) => onInvoiceNoChange(event.target.value)}
                onPressEnter={onSearch}
              />
            </Col>
            <Col span={4}>
              <Select
                value={status}
                style={{ width: '100%' }}
                onChange={onStatusChange}
                options={[
                  { value: 'ALL', label: 'All' },
                  { value: 'CONFIRMED', label: 'Confirmed' },
                  { value: 'CANCELLED', label: 'Cancelled' },
                  { value: 'DRAFT', label: 'Draft' }
                ]}
              />
            </Col>
            <Col span={4}>
              <Space>
                <Button type="primary" onClick={onSearch} loading={loading}>
                  Search
                </Button>
                <Button onClick={onClear}>Clear</Button>
              </Space>
            </Col>
          </Row>

          {feedback ? <Alert type={feedback.type} showIcon message={feedback.message} /> : null}

          <Table
            rowKey="id"
            loading={loading}
            dataSource={rows}
            virtual
            tableLayout="fixed"
            scroll={{ x: 1480, y: 420 }}
            pagination={{ pageSize: 8 }}
            columns={[
              {
                title: 'Invoice',
                width: 150,
                render: (_, row: InvoiceSearchRow) => <span style={{ whiteSpace: 'nowrap' }}>{row.invoiceNo}</span>
              },
              {
                title: 'Status',
                width: 150,
                render: (_, row: InvoiceSearchRow) => (
                  <Tag color={row.status === 'CANCELLED' ? 'red' : row.status === 'DRAFT' ? 'orange' : 'green'}>
                    {row.status}
                  </Tag>
                )
              },
              {
                title: 'Reg Number',
                width: 240,
                render: (_, row: InvoiceSearchRow) => {
                  const primary = getServiceInvoicePrimaryIdentity(row);
                  const secondary = getServiceInvoiceSecondaryIdentity(row);
                  return (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{primary}</Typography.Text>
                      {secondary ? <Typography.Text type="secondary">{secondary}</Typography.Text> : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Chassis Number',
                width: 180,
                render: (_, row: InvoiceSearchRow) => (
                  <span style={{ whiteSpace: 'nowrap' }}>{row.serviceJob?.vehicleChassisNo ?? '-'}</span>
                )
              },
              {
                title: 'Date',
                width: 170,
                render: (_, row: InvoiceSearchRow) => dayjs(row.saleDate).format('YYYY-MM-DD HH:mm')
              },
              {
                title: 'Net',
                width: 120,
                render: (_, row: InvoiceSearchRow) => Number(row.netTotal ?? 0).toFixed(2)
              },
              {
                title: 'Due',
                width: 120,
                render: (_, row: InvoiceSearchRow) => Number(row.dueTotal ?? 0).toFixed(2)
              },
              {
                title: 'Return',
                width: 180,
                render: (_, row: InvoiceSearchRow) => {
                  const latestRequest = getLatestInvoiceReturnRequest(row);
                  return latestRequest ? (
                    <Tag color={returnRequestTagColor(latestRequest.status)}>
                      {latestRequest.requestNo} · {latestRequest.status}
                    </Tag>
                  ) : (
                    <Typography.Text type="secondary">-</Typography.Text>
                  );
                }
              },
              {
                title: 'Actions',
                width: 300,
                render: (_, row: InvoiceSearchRow) => (
                  <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                    <Button size="small" style={{ minWidth: 72 }} onClick={() => onOpenInvoiceView(row.id)}>
                      View
                    </Button>
                    <Button size="small" style={{ minWidth: 72 }} onClick={() => onPrintInvoice(row.id)}>
                      Print
                    </Button>
                    {canRequestInvoiceReturn ? (
                      <Button
                        size="small"
                        danger
                        style={{ minWidth: 130 }}
                        disabled={
                          row.status === 'CANCELLED' ||
                          row.status === 'DRAFT' ||
                          getLatestInvoiceReturnRequest(row)?.status === 'REQUESTED'
                        }
                        onClick={() => onOpenReturnRequest(row)}
                      >
                        {getLatestInvoiceReturnRequest(row)?.status === 'REQUESTED' ? 'Return Pending' : 'Request Return'}
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Space>
      </Modal>

      <Modal
        open={Boolean(returnTarget)}
        title={returnTarget ? `Request Return Approval - ${returnTarget.invoiceNo}` : 'Request Return Approval'}
        okText="Submit Return Request"
        okButtonProps={{ danger: true }}
        confirmLoading={returnSubmitting}
        onOk={onSubmitReturn}
        onCancel={onCancelReturnRequest}
        destroyOnHidden
      >
        {returnTarget ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            {returnFeedback ? <Alert type={returnFeedback.type} showIcon message={returnFeedback.message} /> : null}
            <Typography.Text type="secondary">
              This creates an admin approval request first. Select one or more bill items and exact return qty. Inventory, accounts, and billing linkage reverse only after approval.
            </Typography.Text>
            <Table
              rowKey="id"
              size="small"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={returnTarget.items ?? []}
              columns={[
                {
                  title: 'Item',
                  render: (_, row: InvoiceSearchItem) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.part?.code ? `${row.part.code} - ${row.description}` : row.description}</Typography.Text>
                      <Typography.Text type="secondary">
                        Sold: {row.quantity} | Already Returned: {Number(row.quantityReturned ?? 0)} | Remaining: {getRemainingInvoiceReturnQty(row)}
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
                  title: 'Return Qty',
                  width: 140,
                  render: (_, row: InvoiceSearchItem) => {
                    const remaining = getRemainingInvoiceReturnQty(row);
                    return (
                      <InputNumber
                        min={0}
                        max={remaining}
                        disabled={remaining <= 0}
                        value={returnQtyByItemId[row.id] ?? 0}
                        style={{ width: '100%' }}
                        onChange={(value) => onReturnQtyChange(row.id, Math.max(0, Math.min(Number(value ?? 0), remaining)))}
                      />
                    );
                  }
                }
              ]}
            />
            <Input.TextArea
              rows={3}
              value={returnReason}
              placeholder="Return reason (minimum 5 characters)"
              onChange={(event) => onReturnReasonChange(event.target.value)}
            />
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
