import { DownOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Checkbox,
  Col,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';
import type { FormInstance, MenuProps } from 'antd';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { CNIC_MESSAGE, CNIC_REGEX, formatCnicInput } from '../../utils/cnic';

type ServicePartFulfillmentStatus = 'REQUESTED' | 'GIVEN' | 'RETURN_PENDING';
type JobStatus = 'OPEN' | 'IN_PROGRESS' | 'INSPECTION' | 'WAITING_BILL' | 'COMPLETED' | 'CLOSED';

type IssueCatalogKind = 'SERVICE' | 'PART';

interface Mechanic {
  fullName: string;
  user?: {
    username?: string | null;
  } | null;
}

interface PlatformSummary {
  id: string;
  platformNo: number;
  name: string;
  status: 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE';
  assignedMechanic?: Mechanic | null;
  assignedEmployee?: Mechanic | null;
  activeJob?: {
    jobNo?: string | null;
  } | null;
}

interface PlatformPart {
  id: string;
  code: string;
  name: string;
  stockQuantity?: number;
  reservedQuantity?: number;
}

interface PlatformJobItem {
  id: string;
  partId?: string | null;
  itemType: string;
  description: string;
  quantity: number | string;
  unitPrice: number | string;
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
  part?: PlatformPart | null;
}

interface PlatformJob {
  id: string;
  jobNo: string;
  status: JobStatus;
  customerNotes?: string | null;
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleYear?: number | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehiclePurchaseDate?: string | null;
  odometerKm?: number | null;
  fuelLevel?: string | null;
  laborTotal?: number;
  partsTotal?: number;
  grandTotal: number;
  sale?: { id?: string | null } | null;
  items?: PlatformJobItem[];
  openedAt: string;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
}

interface IssueCatalogOption {
  value: string;
  kind: IssueCatalogKind;
  refId: string;
  label: string;
  name: string;
  unitPrice: number;
}

interface OptionRow {
  value: string;
  label: string;
}

interface TimeBreakdown {
  unassigned: string;
  onLift: string;
  inspection: string;
}

interface Props {
  open: boolean;
  platform: PlatformSummary | null;
  job: PlatformJob | null;
  platformIssueForm: FormInstance<any>;
  platformIssueSearchRef?: { current?: { focus?: () => void } | null };
  platformIssueCatalogOptions: IssueCatalogOption[];
  selectedPlatformIssueOption: IssueCatalogOption | null;
  selectedPlatformIssuePart: PlatformPart | null | undefined;
  selectedPlatformIssueSupportsWarranty: boolean;
  platformIssueWarrantySelected: boolean;
  needsPlatformIssueWarrantyVerificationInputs: boolean;
  warrantyProviderOptions: OptionRow[];
  timeBreakdown: TimeBreakdown;
  inShopDuration: string;
  waitingBillDuration: string;
  serviceItemsCount: number;
  serviceItemsQty: number;
  partsGivenCount: number;
  partsIssuedQty: number;
  partsRequestedCount: number;
  partsRequestedQty: number;
  partsReturnPendingCount: number;
  partsReturnPendingQty: number;
  laborTotal: number;
  partsTotal: number;
  grandTotal: number;
  servicePlatformManagedByParts: boolean;
  canManagePartsDesk: boolean;
  canEditItems: boolean;
  hasOutstandingPartsDeskLines: boolean;
  canGenerateNillBill: boolean;
  platformActionSubmitting: boolean;
  inspectionTransferLoading: boolean;
  inspectionDoneLoading: boolean;
  billingLoading: boolean;
  issuedItems: PlatformJobItem[];
  printMenuItems: MenuProps['items'];
  getAvailableQuantity: (partId?: string | null) => number;
  getFulfillmentStatusTag: (row: PlatformJobItem) => ReactNode;
  isReturnPendingPartLine: (row: PlatformJobItem) => boolean;
  onIssueCatalogChange: (value: string) => void;
  onSubmitCombinedPlatformIssue: (values: any) => void;
  onClose: () => void;
  onPrintMenuClick: (key: string) => void;
  onMoveToInspection: () => void;
  onInspectionDone: () => void;
  onSaveBillAndPrint: () => void;
  onOpenNillBill: () => void;
  onOpenPartsDesk: () => void;
  onEditItem: (row: PlatformJobItem) => void;
  onDeleteItem: (row: PlatformJobItem) => void;
}

function getMechanicDisplayName(target?: {
  assignedEmployee?: Mechanic | null;
  assignedMechanic?: Mechanic | null;
} | null) {
  return target?.assignedEmployee?.fullName || target?.assignedMechanic?.fullName || 'Unassigned';
}

function getServiceVehiclePrimaryIdentity(
  target?:
    | {
        vehicleRegistrationNo?: string | null;
        vehicleChassisNo?: string | null;
        vehicleEngineNo?: string | null;
      }
    | null
) {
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

function getTodayInputValue() {
  return dayjs().format('YYYY-MM-DD');
}

function toFiniteNumber(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatCompactNumber(value: number | string | null | undefined) {
  const numeric = toFiniteNumber(value);
  return Number.isInteger(numeric)
    ? numeric.toLocaleString('en-PK', { maximumFractionDigits: 0 })
    : numeric.toLocaleString('en-PK', { maximumFractionDigits: 2 });
}

function formatMoneyLabel(value: number | string | null | undefined) {
  return toFiniteNumber(value).toLocaleString('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
}

function formatLineQty(lines: number, quantity: number) {
  const lineLabel = formatCompactNumber(lines);
  const qtyLabel = formatCompactNumber(quantity);
  return lines === quantity ? qtyLabel : `${lineLabel} lines / ${qtyLabel} qty`;
}

function hasDisplayValue(value: unknown) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function getPlatformItemNote(row: PlatformJobItem) {
  return String(row.warrantyReason || row.partsDeskNotes || '').trim();
}

function getJobStatusTone(status?: JobStatus) {
  if (status === 'IN_PROGRESS') return 'blue';
  if (status === 'INSPECTION') return 'purple';
  if (status === 'WAITING_BILL') return 'gold';
  if (status === 'COMPLETED' || status === 'CLOSED') return 'green';
  return 'default';
}

export default function ServicePlatformDetailsModal({
  open,
  platform,
  job,
  platformIssueForm,
  platformIssueSearchRef,
  platformIssueCatalogOptions,
  selectedPlatformIssueOption,
  selectedPlatformIssuePart,
  selectedPlatformIssueSupportsWarranty,
  platformIssueWarrantySelected,
  needsPlatformIssueWarrantyVerificationInputs,
  warrantyProviderOptions,
  timeBreakdown,
  inShopDuration,
  waitingBillDuration,
  serviceItemsCount,
  serviceItemsQty,
  partsGivenCount,
  partsIssuedQty,
  partsRequestedCount,
  partsRequestedQty,
  partsReturnPendingCount,
  partsReturnPendingQty,
  laborTotal,
  partsTotal,
  grandTotal,
  servicePlatformManagedByParts,
  canManagePartsDesk,
  canEditItems,
  hasOutstandingPartsDeskLines,
  canGenerateNillBill,
  platformActionSubmitting,
  inspectionTransferLoading,
  inspectionDoneLoading,
  billingLoading,
  issuedItems,
  printMenuItems,
  getAvailableQuantity,
  getFulfillmentStatusTag,
  isReturnPendingPartLine,
  onIssueCatalogChange,
  onSubmitCombinedPlatformIssue,
  onClose,
  onPrintMenuClick,
  onMoveToInspection,
  onInspectionDone,
  onSaveBillAndPrint,
  onOpenNillBill,
  onOpenPartsDesk,
  onEditItem,
  onDeleteItem
}: Props) {
  const canIssueItems = Boolean(job && (job.status === 'IN_PROGRESS' || job.status === 'OPEN'));
  const platformNoLabel = platform ? `P-${String(platform.platformNo).padStart(2, '0')}` : '-';
  const vehicleIdentity = job ? getServiceVehiclePrimaryIdentity(job) : platform?.activeJob?.jobNo || 'No active bike';
  const vehicleModelLine = job
    ? [job.vehicleMake, formatVehicleModelValue(job.vehicleModel), job.vehicleYear].filter(hasDisplayValue).join(' / ') || 'Vehicle model not set'
    : 'No active job details on this platform right now.';
  const chassisEngineLine = job
    ? [job.vehicleChassisNo ? `Chassis ${job.vehicleChassisNo}` : null, job.vehicleEngineNo ? `Engine ${job.vehicleEngineNo}` : null]
        .filter(Boolean)
        .join(' | ') || 'Chassis / engine not set'
    : '';

  const compactSummaryItems = [
    { label: 'Services', value: formatLineQty(serviceItemsCount, serviceItemsQty), tone: serviceItemsQty > 0 ? 'blue' : 'muted' },
    { label: 'Parts Given', value: formatLineQty(partsGivenCount, partsIssuedQty), tone: partsIssuedQty > 0 ? 'green' : 'muted' },
    { label: 'Requested', value: formatLineQty(partsRequestedCount, partsRequestedQty), tone: partsRequestedQty > 0 ? 'gold' : 'muted' },
    { label: 'Return Pending', value: formatLineQty(partsReturnPendingCount, partsReturnPendingQty), tone: partsReturnPendingQty > 0 ? 'red' : 'muted' }
  ];

  const jobMetaItems = job
    ? [
        { label: 'In Shop', value: inShopDuration },
        { label: 'On Lift', value: timeBreakdown.onLift },
        { label: 'Inspection', value: timeBreakdown.inspection },
        { label: 'Waiting Bill', value: waitingBillDuration },
        { label: 'Opened', value: dayjs(job.openedAt).format('DD MMM, hh:mm A') },
        { label: 'Odometer', value: job.odometerKm ? `${formatCompactNumber(job.odometerKm)} km` : null },
        { label: 'Fuel', value: job.fuelLevel },
        { label: 'Purchase', value: job.vehiclePurchaseDate ? dayjs(job.vehiclePurchaseDate).format('DD MMM YYYY') : null }
      ].filter((entry) => hasDisplayValue(entry.value) && entry.value !== 'N/A' && entry.value !== 'Not Started' && entry.value !== 'Not Waiting')
    : [];

  const issueSubmitLabel =
    selectedPlatformIssueOption?.kind === 'PART'
      ? servicePlatformManagedByParts
        ? 'Issue Part'
        : 'Request Part'
      : 'Add Service';

  return (
    <Modal
      open={open}
      title={null}
      width={1360}
      footer={null}
      className="service-platform-workbench-modal"
      style={{ top: 24 }}
      styles={{ body: { height: 'calc(100vh - 72px)', maxHeight: 900, overflow: 'hidden', padding: 0 } }}
      onCancel={onClose}
      destroyOnHidden
    >
      {platform ? (
        <div className="service-platform-workbench">
          <div className="service-platform-workbench__hero">
            <div className="service-platform-workbench__hero-main">
              <span className="service-platform-workbench__eyebrow">
                {platformNoLabel} · {platform.name} · {getMechanicDisplayName(platform)}
              </span>
              <strong>{vehicleIdentity}</strong>
              <span>{vehicleModelLine}</span>
              {chassisEngineLine ? <em>{chassisEngineLine}</em> : null}
            </div>
            <div className="service-platform-workbench__hero-tags">
              <Tag color={getJobStatusTone(job?.status)}>{job?.status ?? platform.status}</Tag>
              {job?.jobNo ? <Tag color="processing">Job {job.jobNo}</Tag> : null}
              {job?.vehicleType ? <Tag>{job.vehicleType}</Tag> : null}
            </div>
          </div>

          {job ? (
            <div className="service-platform-workbench__body">
              <main className="service-platform-workbench__main">
                {hasOutstandingPartsDeskLines ? (
                  <Alert
                    type="warning"
                    showIcon
                    className="service-platform-workbench__alert"
                    message="Parts Desk pending"
                    description="Give requests or return verification must be cleared before billing."
                  />
                ) : job.status === 'WAITING_BILL' ? (
                  <Alert
                    type="info"
                    showIcon
                    className="service-platform-workbench__alert"
                    message={servicePlatformManagedByParts ? 'Billing is ready on this screen' : 'Billing handoff is with Parts Desk'}
                    description={
                      servicePlatformManagedByParts
                        ? 'Save Bill & Print is available here. Send back to platform only if items must be edited.'
                        : 'Open Parts Desk to bill. Send back to platform only if items must be edited.'
                    }
                  />
                ) : null}

                {canIssueItems ? (
                  <section className="service-platform-issue-strip">
                    <Form form={platformIssueForm} layout="vertical" onFinish={onSubmitCombinedPlatformIssue}>
                      <div className="service-platform-issue-strip__topline">
                        <Form.Item name="itemKey" label="Service / Part" rules={[{ required: true }]}>
                          <Select
                            ref={platformIssueSearchRef as never}
                            showSearch
                            autoFocus
                            optionFilterProp="label"
                            options={platformIssueCatalogOptions}
                            onChange={onIssueCatalogChange}
                            placeholder="Search part code, part name, or service..."
                          />
                        </Form.Item>
                        {selectedPlatformIssueOption?.kind === 'SERVICE' ? (
                          <Form.Item name="description" label="Description" rules={[{ required: true, message: 'Enter service description' }]}>
                            <Input placeholder="Tuning, oil change, brake adjustment..." />
                          </Form.Item>
                        ) : null}
                        <Form.Item name="unitPrice" label="Price" rules={[{ required: true }]}>
                          <InputNumber
                            min={0}
                            style={{ width: '100%' }}
                            disabled={Boolean(selectedPlatformIssueOption && platformIssueWarrantySelected)}
                          />
                        </Form.Item>
                        <Form.Item name="quantity" label="Qty" initialValue={1} rules={[{ required: true }]}>
                          <InputNumber min={1} style={{ width: '100%' }} />
                        </Form.Item>
                        <Form.Item label=" ">
                          <Button type="primary" htmlType="submit" loading={platformActionSubmitting} block>
                            {issueSubmitLabel}
                          </Button>
                        </Form.Item>
                      </div>

                      {selectedPlatformIssuePart || selectedPlatformIssueOption ? (
                        <div className="service-platform-issue-strip__context">
                          {selectedPlatformIssuePart ? (
                            <Space wrap size={6}>
                              <Tag color={getAvailableQuantity(selectedPlatformIssuePart.id) > 0 ? 'green' : 'red'}>
                                Available {getAvailableQuantity(selectedPlatformIssuePart.id)}
                              </Tag>
                              <Tag color="blue">Stock {Number(selectedPlatformIssuePart.stockQuantity ?? 0)}</Tag>
                              <Tag color={Number(selectedPlatformIssuePart.reservedQuantity ?? 0) > 0 ? 'gold' : 'default'}>
                                Reserved {Number(selectedPlatformIssuePart.reservedQuantity ?? 0)}
                              </Tag>
                            </Space>
                          ) : null}
                          {selectedPlatformIssueOption?.kind === 'PART' ? (
                            <Typography.Text type="secondary">
                              {servicePlatformManagedByParts
                                ? 'Part issues immediately from platform stock.'
                                : 'Part is requested first; stock leaves when Parts Desk clicks GIVE.'}
                            </Typography.Text>
                          ) : null}
                        </div>
                      ) : null}

                      {selectedPlatformIssueOption ? (
                        <div className="service-platform-issue-strip__warranty">
                          <Form.Item name="warrantySelected" valuePropName="checked" tooltip="Tick only when this issued line should carry warranty.">
                            <Checkbox disabled={!selectedPlatformIssueSupportsWarranty}>Warranty line</Checkbox>
                          </Form.Item>
                          {!selectedPlatformIssueSupportsWarranty && selectedPlatformIssueOption.kind === 'PART' ? (
                            <Typography.Text type="secondary">Warranty disabled in part master.</Typography.Text>
                          ) : null}
                        </div>
                      ) : null}

                      {platformIssueWarrantySelected ? (
                        <div className="service-platform-issue-strip__warranty-fields">
                          <Row gutter={8}>
                            <Col span={8}>
                              <Form.Item
                                name="customerCnic"
                                label="Customer CNIC"
                                rules={[
                                  { required: true, message: 'Customer CNIC is required for warranty' },
                                  { pattern: CNIC_REGEX, message: CNIC_MESSAGE }
                                ]}
                              >
                                <Input
                                  placeholder="00000-0000000-0"
                                  maxLength={15}
                                  onChange={(event) => {
                                    platformIssueForm.setFieldsValue({ customerCnic: formatCnicInput(event.target.value) });
                                  }}
                                />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item name="warrantyProvider" label="Provider" rules={[{ required: true, message: 'Select provider' }]}>
                                <Select options={warrantyProviderOptions} />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item name="warrantyReason" label="Reason">
                                <Input placeholder="Optional warranty note..." />
                              </Form.Item>
                            </Col>
                          </Row>
                        </div>
                      ) : null}

                      {needsPlatformIssueWarrantyVerificationInputs ? (
                        <div className="service-platform-issue-strip__warranty-fields">
                          <Row gutter={8}>
                            <Col span={8}>
                              <Form.Item
                                name="vehicleChassisNo"
                                label="Chassis No"
                                rules={[{ required: true, message: 'Chassis Number is required for warranty' }]}
                              >
                                <Input placeholder="Required for warranty" />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item
                                name="vehicleEngineNo"
                                label="Engine No"
                                rules={[{ required: true, message: 'Engine Number is required for warranty' }]}
                              >
                                <Input placeholder="Required for warranty" />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item
                                name="vehiclePurchaseDate"
                                label="Purchase Date"
                                rules={[{ required: true, message: 'Date of Purchase is required for warranty' }]}
                              >
                                <Input type="date" max={getTodayInputValue()} />
                              </Form.Item>
                            </Col>
                          </Row>
                        </div>
                      ) : null}
                    </Form>
                  </section>
                ) : (
                  <Alert
                    type="info"
                    showIcon
                    className="service-platform-workbench__alert"
                    message="Entry is locked for this job stage"
                    description={
                      job.status === 'WAITING_BILL'
                        ? 'Waiting-bill jobs are read-only here. Send the bike back to the platform if items must be edited.'
                        : 'Parts/services entry is available only while the job is open or in progress.'
                    }
                  />
                )}

                <section className="service-platform-items-panel">
                  <div className="service-platform-items-panel__header">
                    <div>
                      <span>Issued Lines</span>
                      <strong>{issuedItems.length} entries</strong>
                    </div>
                    <div>
                      <span>Total</span>
                      <strong>Rs {formatMoneyLabel(grandTotal)}</strong>
                    </div>
                  </div>
                  <Table
                    size="small"
                    pagination={false}
                    rowKey="id"
                    tableLayout="fixed"
                    scroll={{ x: 920, y: 360 }}
                    dataSource={issuedItems}
                    locale={{ emptyText: 'No issued items yet' }}
                    columns={[
                      {
                        title: 'Type',
                        width: 92,
                        render: (_, row: PlatformJobItem) => (
                          <Space direction="vertical" size={3}>
                            {row.itemType === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>}
                            {row.itemType === 'PART' ? getFulfillmentStatusTag(row) : <Tag color="blue">READY</Tag>}
                          </Space>
                        )
                      },
                      {
                        title: 'Description',
                        width: 360,
                        render: (_, row: PlatformJobItem) => (
                          <Space direction="vertical" size={1} style={{ width: '100%' }}>
                            {row.itemType === 'PART' && row.part?.code ? (
                              <Typography.Text strong copyable className="service-platform-item-code" ellipsis>
                                {row.part.code}
                              </Typography.Text>
                            ) : null}
                            <Typography.Text
                              className="service-platform-item-description"
                              ellipsis={{ tooltip: row.itemType === 'PART' ? row.part?.name || row.description : row.description }}
                            >
                              {row.itemType === 'PART' ? row.part?.name || row.description : row.description}
                            </Typography.Text>
                            {getPlatformItemNote(row) ? (
                              <Typography.Text
                                type="secondary"
                                className="service-platform-item-note"
                                ellipsis={{ tooltip: getPlatformItemNote(row) }}
                              >
                                Note: {getPlatformItemNote(row)}
                              </Typography.Text>
                            ) : null}
                          </Space>
                        )
                      },
                      {
                        title: 'QTY',
                        width: 64,
                        align: 'right',
                        render: (_, row: PlatformJobItem) => <Typography.Text>{formatCompactNumber(row.quantity)}</Typography.Text>
                      },
                      {
                        title: 'Rate',
                        width: 92,
                        align: 'right',
                        render: (_, row: PlatformJobItem) => <Typography.Text>{formatMoneyLabel(row.unitPrice)}</Typography.Text>
                      },
                      {
                        title: 'Claim',
                        width: 88,
                        render: (_, row: PlatformJobItem) =>
                          row.warrantySelected ? <Tag color="green">{row.warrantyProvider || 'Warranty'}</Tag> : <Typography.Text type="secondary">-</Typography.Text>
                      },
                      {
                        title: 'Amount',
                        width: 96,
                        align: 'right',
                        render: (_, row: PlatformJobItem) => <Typography.Text strong>{formatMoneyLabel(row.lineTotal)}</Typography.Text>
                      },
                      ...(canEditItems
                        ? [
                            {
                              title: 'Actions',
                              width: 112,
                              render: (_: unknown, row: PlatformJobItem) => (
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
                    summary={() => (
                      <Table.Summary fixed>
                        <Table.Summary.Row>
                          <Table.Summary.Cell index={0} colSpan={2}>
                            <Typography.Text strong>G Total</Typography.Text>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={2} align="right">
                            <Typography.Text strong>{formatCompactNumber(serviceItemsQty + partsIssuedQty + partsRequestedQty + partsReturnPendingQty)}</Typography.Text>
                          </Table.Summary.Cell>
                          <Table.Summary.Cell index={3} />
                          <Table.Summary.Cell index={4} />
                          <Table.Summary.Cell index={5} align="right">
                            <Typography.Text strong>Rs {formatMoneyLabel(grandTotal)}</Typography.Text>
                          </Table.Summary.Cell>
                          {canEditItems ? <Table.Summary.Cell index={6} /> : null}
                        </Table.Summary.Row>
                      </Table.Summary>
                    )}
                  />
                </section>
              </main>

              <aside className="service-platform-command-rail">
                <div className="service-platform-command-rail__section service-platform-command-rail__actions">
                  <span>Actions</span>
                  {job.status === 'IN_PROGRESS' ? (
                    <Button block type="primary" onClick={onMoveToInspection} loading={inspectionTransferLoading}>
                      Move to Inspection
                    </Button>
                  ) : null}
                  {job.status === 'INSPECTION' ? (
                    <Button block type="primary" onClick={onInspectionDone} loading={inspectionDoneLoading}>
                      Inspection Done
                    </Button>
                  ) : null}
                  {canManagePartsDesk && !job.sale?.id && job.status === 'WAITING_BILL' ? (
                    servicePlatformManagedByParts ? (
                      <>
                        <Button block type="primary" onClick={onSaveBillAndPrint} loading={billingLoading}>
                          Save Bill & Print
                        </Button>
                        {canGenerateNillBill ? <Button block onClick={onOpenNillBill}>Nill Bill</Button> : null}
                      </>
                    ) : (
                      <Button block type="primary" onClick={onOpenPartsDesk}>Open Parts Desk</Button>
                    )
                  ) : null}
                  <Dropdown
                    menu={{ items: printMenuItems, onClick: ({ key }) => onPrintMenuClick(String(key)) }}
                    trigger={['click']}
                    placement="bottomLeft"
                  >
                    <Button block icon={<DownOutlined />}>Print Options</Button>
                  </Dropdown>
                </div>

                <div className="service-platform-command-rail__section service-platform-command-rail__section--total">
                  <span>Total (Rs.)</span>
                  <strong>{formatMoneyLabel(grandTotal)}</strong>
                </div>

                <div className="service-platform-command-rail__section service-platform-command-rail__totals">
                  <div>
                    <span>Service</span>
                    <strong>{formatMoneyLabel(laborTotal)}</strong>
                  </div>
                  <div>
                    <span>Parts</span>
                    <strong>{formatMoneyLabel(partsTotal)}</strong>
                  </div>
                </div>

                <div className="service-platform-command-rail__section service-platform-command-rail__metrics">
                  {compactSummaryItems.map((entry) => (
                    <div key={entry.label}>
                      <span>{entry.label}</span>
                      <strong>{entry.value}</strong>
                    </div>
                  ))}
                </div>

                {jobMetaItems.length ? (
                  <div className="service-platform-command-rail__section service-platform-command-rail__meta">
                    {jobMetaItems.map((entry) => (
                      <div key={entry.label}>
                        <span>{entry.label}</span>
                        <strong>{String(entry.value)}</strong>
                      </div>
                    ))}
                  </div>
                ) : null}

                {job.customerNotes ? (
                  <div className="service-platform-command-rail__section service-platform-command-rail__notes">
                    <span>Customer Notes</span>
                    <p>{job.customerNotes}</p>
                  </div>
                ) : null}
              </aside>
            </div>
          ) : (
            <div className="service-platform-workbench__empty">
              <Typography.Text type="secondary">No active job details on this platform right now.</Typography.Text>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
