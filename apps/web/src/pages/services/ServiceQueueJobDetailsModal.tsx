import { DownOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Dropdown, Modal, Space, Table, Tag, Typography } from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';

type ServicePartFulfillmentStatus = 'REQUESTED' | 'GIVEN' | 'RETURN_PENDING';

interface JobItem {
  id: string;
  partId?: string | null;
  itemType: string;
  part?: {
    id: string;
    code: string;
    name: string;
  } | null;
  description: string;
  unitPrice: number | string;
  quantity: number | string;
  lineTotal: number | string;
  warrantySelected?: boolean;
  warrantyMonths?: number | null;
  warrantyProvider?: string | null;
  warrantyReason?: string | null;
  fulfillmentStatus?: ServicePartFulfillmentStatus;
  requestedAt?: string | null;
  requestedById?: string | null;
  givenAt?: string | null;
  givenById?: string | null;
  returnPendingAt?: string | null;
  returnedVerifiedAt?: string | null;
  returnedVerifiedById?: string | null;
  partsDeskNotes?: string | null;
}

interface QueueJob {
  id: string;
  jobNo: string;
  status: string;
  openedAt: string;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
  sale?: { id?: string | null } | null;
  customerNotes?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehiclePurchaseDate?: string | null;
  previousPlatform?: {
    platformNo: number;
    name: string;
  } | null;
}

interface TimeBreakdown {
  unassigned: string;
  onLift: string;
  inspection: string;
}

interface Props {
  open: boolean;
  job: QueueJob | null;
  issuedItems: JobItem[];
  inShopDuration: string;
  previousPlatformLabel: string;
  waitingBillDuration: string;
  timeBreakdown: TimeBreakdown;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  partsIssuedQty: number;
  partsRequestedQty: number;
  partsReturnPendingQty: number;
  laborQty: number;
  canManagePartsDesk: boolean;
  canEditItems: boolean;
  servicePlatformManagedByParts: boolean;
  isSystemAdmin: boolean;
  hasOutstandingPartsDeskLines: boolean;
  canGenerateNillBill: boolean;
  moveToInspectionLoading: boolean;
  inspectionDoneLoading: boolean;
  saveBillLoading: boolean;
  printMenuItems: MenuProps['items'];
  onClose: () => void;
  onPrintMenuClick: (key: string) => void;
  onMoveToInspection: () => void;
  onReturnToPreviousPlatform: () => void;
  onInspectionDone: () => void;
  onSaveBillAndPrint: () => void;
  onOpenNillBill: () => void;
  onOpenPartsDesk: () => void;
  renderFulfillmentStatus: (row: JobItem) => ReactNode;
  isReturnPendingPartLine: (row: JobItem) => boolean;
  onEditItem: (row: JobItem) => void;
  onDeleteItem: (row: JobItem) => void;
}

function getQueueStatusColor(status?: string | null): string {
  if (status === 'WAITING_BILL') return 'gold';
  if (status === 'INSPECTION') return 'cyan';
  return 'blue';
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

function formatVehicleModelValue(value?: string | null) {
  return String(value ?? '').trim();
}

function formatServiceVehicleDetails(target?: {
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
} | null) {
  const values = [
    target?.vehicleType?.trim() || 'N/A',
    target?.vehicleMake?.trim(),
    formatVehicleModelValue(target?.vehicleModel) || undefined
  ].filter(Boolean);
  return values.join(' ').trim();
}

export default function ServiceQueueJobDetailsModal({
  open,
  job,
  issuedItems,
  inShopDuration,
  previousPlatformLabel,
  waitingBillDuration,
  timeBreakdown,
  laborTotal,
  partsTotal,
  grandTotal,
  partsIssuedQty,
  partsRequestedQty,
  partsReturnPendingQty,
  laborQty,
  canManagePartsDesk,
  canEditItems,
  servicePlatformManagedByParts,
  isSystemAdmin,
  hasOutstandingPartsDeskLines,
  canGenerateNillBill,
  moveToInspectionLoading,
  inspectionDoneLoading,
  saveBillLoading,
  printMenuItems,
  onClose,
  onPrintMenuClick,
  onMoveToInspection,
  onReturnToPreviousPlatform,
  onInspectionDone,
  onSaveBillAndPrint,
  onOpenNillBill,
  onOpenPartsDesk,
  renderFulfillmentStatus,
  isReturnPendingPartLine,
  onEditItem,
  onDeleteItem
}: Props) {
  return (
    <Modal open={open} title={job ? `Job Card ${job.jobNo}` : 'Job Details'} width={860} footer={null} onCancel={onClose} destroyOnHidden>
      {job ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="Status">
              <Tag color={getQueueStatusColor(job.status)}>{job.status}</Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Reg Number">{getServiceVehiclePrimaryIdentity(job)}</Descriptions.Item>
            <Descriptions.Item label="Customer Notes" span={2}>
              {job.customerNotes || 'No customer notes'}
            </Descriptions.Item>
            <Descriptions.Item label="Opened At">{dayjs(job.openedAt).format('YYYY-MM-DD HH:mm:ss')}</Descriptions.Item>
            <Descriptions.Item label="In Shop">{inShopDuration}</Descriptions.Item>
            <Descriptions.Item label="Vehicle Reg">{job.vehicleRegistrationNo || 'N/A'}</Descriptions.Item>
            <Descriptions.Item label="Vehicle">{formatServiceVehicleDetails(job)}</Descriptions.Item>
            <Descriptions.Item label="Chassis No">{job.vehicleChassisNo || 'N/A'}</Descriptions.Item>
            <Descriptions.Item label="Engine No">{job.vehicleEngineNo || 'N/A'}</Descriptions.Item>
            <Descriptions.Item label="Date of Purchase">
              {job.vehiclePurchaseDate ? dayjs(job.vehiclePurchaseDate).format('YYYY-MM-DD') : 'N/A'}
            </Descriptions.Item>
            <Descriptions.Item label="Unassigned Time">{timeBreakdown.unassigned}</Descriptions.Item>
            <Descriptions.Item label="On Lift Time">{timeBreakdown.onLift}</Descriptions.Item>
            <Descriptions.Item label="Inspection Time">{timeBreakdown.inspection}</Descriptions.Item>
            <Descriptions.Item label="Previous Platform">{previousPlatformLabel}</Descriptions.Item>
            <Descriptions.Item label="Waiting Bill Time">{waitingBillDuration}</Descriptions.Item>
            <Descriptions.Item label="Bill Total">{grandTotal.toFixed(2)}</Descriptions.Item>
            <Descriptions.Item label="Parts Given (Qty)">{partsIssuedQty}</Descriptions.Item>
            <Descriptions.Item label="Parts Requested (Qty)">{partsRequestedQty}</Descriptions.Item>
            <Descriptions.Item label="Parts Return Pending (Qty)">{partsReturnPendingQty}</Descriptions.Item>
            <Descriptions.Item label="Services (Qty)">{laborQty}</Descriptions.Item>
          </Descriptions>

          {hasOutstandingPartsDeskLines ? (
            <Alert
              type="warning"
              showIcon
              message="Parts Desk still has pending work on this bike"
              description="Requested parts must be given, and return-pending parts must be verified by Parts Desk before billing."
            />
          ) : job.status === 'WAITING_BILL' ? (
            <Alert
              type="info"
              showIcon
              message={servicePlatformManagedByParts ? 'Billing stays on the platform screen' : 'Billing handoff is with Parts Desk'}
              description={
                servicePlatformManagedByParts
                  ? 'Parts-managed mode is active. Save Bill & Print and Nill Bill can be completed directly here by Parts or management users.'
                  : 'Save Bill & Print and Nill Bill are handled from the Parts Desk billing queue. Parts/services editing is locked in waiting-bill stage until System Admin sends the bike back to the previous platform.'
              }
            />
          ) : null}

          <Card size="small" style={{ background: '#fafafa', border: '1px solid #d9d9d9' }}>
            <Space size={24} wrap>
              <Typography.Text>
                Service Total: <Typography.Text strong>{laborTotal.toFixed(2)}</Typography.Text>
              </Typography.Text>
              <Typography.Text>
                Parts Total: <Typography.Text strong>{partsTotal.toFixed(2)}</Typography.Text>
              </Typography.Text>
              <Typography.Text>
                Bill Total: <Typography.Text strong>{grandTotal.toFixed(2)}</Typography.Text>
              </Typography.Text>
            </Space>
          </Card>

          <Space wrap>
            {job.status === 'IN_PROGRESS' ? (
              <Button type="primary" onClick={onMoveToInspection} loading={moveToInspectionLoading}>
                Move to Inspection
              </Button>
            ) : null}
            {isSystemAdmin && (job.status === 'INSPECTION' || job.status === 'WAITING_BILL') && !job.sale ? (
              <Button onClick={onReturnToPreviousPlatform}>Back to Previous Platform</Button>
            ) : null}
            {job.status === 'INSPECTION' ? (
              <Button onClick={onInspectionDone} loading={inspectionDoneLoading}>
                Inspection Done
              </Button>
            ) : null}
            {canManagePartsDesk && !job.sale?.id && job.status === 'WAITING_BILL' ? (
              servicePlatformManagedByParts ? (
                <>
                  <Button type="primary" onClick={onSaveBillAndPrint} loading={saveBillLoading}>
                    Save Bill & Print
                  </Button>
                  {canGenerateNillBill ? <Button onClick={onOpenNillBill}>Nill Bill</Button> : null}
                </>
              ) : (
                <Button type="primary" onClick={onOpenPartsDesk}>Open Parts Desk</Button>
              )
            ) : null}
            <Dropdown menu={{ items: printMenuItems, onClick: ({ key }) => onPrintMenuClick(String(key)) }} trigger={['click']} placement="bottomLeft">
              <Button icon={<DownOutlined />}>Print Options</Button>
            </Dropdown>
          </Space>

          <Table
            size="small"
            pagination={false}
            rowKey="id"
            tableLayout="fixed"
            scroll={{ y: 360 }}
            dataSource={issuedItems}
            locale={{ emptyText: 'No issued items yet' }}
            columns={[
              {
                title: 'Type',
                width: 90,
                render: (_, row: JobItem) => (row.itemType === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>)
              },
              { title: 'Code', width: 115, render: (_, row: JobItem) => (row.itemType === 'PART' ? row.part?.code || '-' : '-') },
              {
                title: 'Item',
                render: (_, row: JobItem) => (
                  <Space direction="vertical" size={0} style={{ width: '100%' }}>
                    <Typography.Text ellipsis={{ tooltip: row.itemType === 'PART' ? row.part?.name || row.description : row.description }}>
                      {row.itemType === 'PART' ? row.part?.name || row.description : row.description}
                    </Typography.Text>
                    {row.partsDeskNotes ? (
                      <Typography.Text type="secondary" ellipsis={{ tooltip: row.partsDeskNotes }}>
                        Note: {row.partsDeskNotes}
                      </Typography.Text>
                    ) : null}
                  </Space>
                )
              },
              {
                title: 'Desk Status',
                width: 140,
                render: (_, row: JobItem) => renderFulfillmentStatus(row)
              },
              { title: 'Unit Price', width: 105, align: 'right', render: (_, row: JobItem) => Number(row.unitPrice).toFixed(2) },
              { title: 'Qty', width: 80, align: 'right', render: (_, row: JobItem) => Number(row.quantity).toFixed(2) },
              {
                title: 'Warranty',
                width: 150,
                render: (_, row: JobItem) =>
                  row.warrantySelected && Number(row.warrantyMonths ?? 0) > 0
                    ? `Yes (${row.warrantyProvider ?? '-'}${row.warrantyReason ? ` | ${row.warrantyReason}` : ''})`
                    : 'No'
              },
              { title: 'Line Total', width: 105, align: 'right', render: (_, row: JobItem) => Number(row.lineTotal).toFixed(2) },
              ...(canEditItems
                ? [
                    {
                      title: 'Actions',
                      width: 120,
                      render: (_: unknown, row: JobItem) => (
                        <Space size={6}>
                          <Button size="small" disabled={isReturnPendingPartLine(row)} onClick={() => onEditItem(row)}>
                            Edit
                          </Button>
                          <Button size="small" danger disabled={isReturnPendingPartLine(row)} onClick={() => onDeleteItem(row)}>
                            Delete
                          </Button>
                        </Space>
                      )
                    }
                  ]
                : [])
            ]}
          />
        </Space>
      ) : null}
    </Modal>
  );
}
