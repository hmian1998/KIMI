import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Input,
  Row,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';
import dayjs from 'dayjs';

interface Job {
  id: string;
  jobNo: string;
  openedAt: string;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
  customerNotes?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  platform?: { platformNo: number; name: string } | null;
}

interface PartsDeskQueueRow {
  itemId: string;
  jobId: string;
  jobNo: string;
  platformLabel: string;
  vehicleLabel: string;
  vehiclePrimaryLabel?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  serviceTypeName?: string | null;
  customerNotes?: string | null;
  partCode: string;
  partName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  requestedAt?: string | null;
  returnPendingAt?: string | null;
  partsDeskNotes?: string | null;
}

interface PartsDeskGivenSummaryRow {
  key: string;
  partCode: string;
  partName: string;
  totalQty: number;
  totalLineValue: number;
  bikeCount: number;
  lineCount: number;
  rows: PartsDeskQueueRow[];
}

const partsDeskMoneyFormatter = new Intl.NumberFormat('en-PK', {
  maximumFractionDigits: 2
});

function formatPartsDeskMoney(value: unknown) {
  return `Rs ${partsDeskMoneyFormatter.format(Number(value ?? 0))}`;
}

function PartsDeskPartDetailCell({ row, noteLabel }: { row: PartsDeskQueueRow; noteLabel?: string }) {
  return (
    <div className="service-partsdesk-detail-cell service-partsdesk-detail-cell--part">
      <Typography.Text strong className="service-partsdesk-main-text">
        {row.partName || '-'}
      </Typography.Text>
      <Space size={6} wrap className="service-partsdesk-chip-row">
        <Tag>Code: {row.partCode || '-'}</Tag>
        <Tag color="blue">Price: {formatPartsDeskMoney(row.unitPrice)}</Tag>
        <Tag color="geekblue">Qty: {row.quantity}</Tag>
        <Tag color="green">Total: {formatPartsDeskMoney(row.lineTotal)}</Tag>
      </Space>
      {noteLabel && row.partsDeskNotes ? (
        <Typography.Text type="secondary" className="service-partsdesk-note">
          {noteLabel}: {row.partsDeskNotes}
        </Typography.Text>
      ) : null}
    </div>
  );
}

function PartsDeskJobVehicleCell({ row }: { row: PartsDeskQueueRow }) {
  const vehicleModel = [row.vehicleMake, row.vehicleModel].filter(Boolean).join(' ');
  return (
    <div className="service-partsdesk-detail-cell">
      <Space size={6} wrap className="service-partsdesk-chip-row">
        <Tag color="processing">Job: {row.jobNo}</Tag>
        <Tag>{row.platformLabel}</Tag>
        {row.serviceTypeName ? <Tag color="cyan">Service: {row.serviceTypeName}</Tag> : null}
      </Space>
      <Typography.Text strong className="service-partsdesk-main-text">
        {row.vehiclePrimaryLabel || row.vehicleLabel || 'No reg no'}
      </Typography.Text>
      <Space size={6} wrap className="service-partsdesk-chip-row">
        {vehicleModel ? <Tag>{vehicleModel}</Tag> : null}
        {row.vehicleChassisNo ? <Tag>Chassis: {row.vehicleChassisNo}</Tag> : null}
        {row.vehicleEngineNo ? <Tag>Engine: {row.vehicleEngineNo}</Tag> : null}
      </Space>
      {row.customerNotes ? (
        <Typography.Text type="secondary" className="service-partsdesk-note">
          Notes: {row.customerNotes}
        </Typography.Text>
      ) : null}
    </div>
  );
}

export default function ServicePartsDeskTab(props: any) {
  const {
    attendanceGateBlocksOperations,
    attendanceGate,
    attendanceGateMessage,
    onResolveAttendanceGate,
    servicePlatformManagedByParts,
    partsDeskRequestedRows: rawPartsDeskRequestedRows,
    partsDeskReturnRows: rawPartsDeskReturnRows,
    partsDeskGivenRows: rawPartsDeskGivenRows,
    partsDeskGivenSummaryRows: rawPartsDeskGivenSummaryRows,
    partsDeskBillingJobs: rawPartsDeskBillingJobs,
    partsDeskBillingOverdueCount,
    setPdQuickSaleItems,
    pdQuickSaleForm,
    pdQuickSalePartForm,
    pdQuickSaleLabourForm,
    setPdQuickSelectedPartId,
    setPdQuickSaleOpen,
    openQueueJobDetails,
    partsDeskActionItemId,
    giveRequestedPartFromDesk,
    confirmReturnedPartFromDesk,
    partsDeskGivenSearch,
    setPartsDeskGivenSearch,
    setPartsDeskGivenSummaryTarget,
    getServiceVehiclePrimaryIdentity,
    getServiceVehicleSecondaryIdentity,
    formatElapsedFrom,
    overtimeLimitMinutes,
    hasOutstandingPartsDeskLines,
    billingJobId,
    saveAndPrintBillForJob,
    canGenerateNillBill,
    openNillInvoiceModal,
    showServicePageError
  } = props;

  const partsDeskRequestedRows = rawPartsDeskRequestedRows as PartsDeskQueueRow[];
  const partsDeskReturnRows = rawPartsDeskReturnRows as PartsDeskQueueRow[];
  const partsDeskGivenRows = rawPartsDeskGivenRows as PartsDeskQueueRow[];
  const partsDeskGivenSummaryRows = rawPartsDeskGivenSummaryRows as PartsDeskGivenSummaryRow[];
  const partsDeskBillingJobs = rawPartsDeskBillingJobs as Job[];

  return (
    attendanceGateBlocksOperations ? (
      <Card title="Parts Desk Locked Until Attendance Submission">
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message={attendanceGate?.blockingTitle || 'Parts Desk is locked right now'}
            description={attendanceGateMessage}
            action={
              onResolveAttendanceGate ? (
                <Button type="primary" onClick={onResolveAttendanceGate}>
                  Open Attendance Desk
                </Button>
              ) : undefined
            }
          />
          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label="Shop">{attendanceGate?.shopCode}</Descriptions.Item>
            <Descriptions.Item label="Attendance Deadline">
              {attendanceGate?.submissionDeadlineLabel ?? attendanceGate?.cutoffLabel}
              {attendanceGate?.openedAfterCutoff ? (
                <Tag color="red" style={{ marginInlineStart: 8 }}>
                  LATE WINDOW
                </Tag>
              ) : null}
            </Descriptions.Item>
            <Descriptions.Item label="Working Hours">
              {attendanceGate?.openingTimeLabel} - {attendanceGate?.closingTimeLabel}
            </Descriptions.Item>
            <Descriptions.Item label="Attendance Owner">
              {attendanceGate?.openedByName || 'Not opened yet'}
            </Descriptions.Item>
          </Descriptions>
          <Typography.Text type="secondary">
            Quick Sale, Given But Not Billed, part issue, return verification, and billing stay paused here until attendance is submitted in HR.
          </Typography.Text>
        </Space>
      </Card>
    ) : (
    <Row gutter={16}>
      <Col span={7}>
        <Card title="Parts Desk Summary" style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={1}>
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Pending Give Lines">{partsDeskRequestedRows.length}</Descriptions.Item>
              ) : null}
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Pending Return Lines">{partsDeskReturnRows.length}</Descriptions.Item>
              ) : null}
              <Descriptions.Item label="Given Not Billed Lines">{partsDeskGivenRows.length}</Descriptions.Item>
              <Descriptions.Item label="Given Not Billed Qty">
                {partsDeskGivenRows.reduce((sum, row) => sum + row.quantity, 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Stock Value on Bikes">
                <Typography.Text strong style={{ color: '#d46b08' }}>
                  {partsDeskGivenRows.reduce((sum, row) => sum + row.lineTotal, 0).toFixed(2)}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Given Part Variants">{partsDeskGivenSummaryRows.length}</Descriptions.Item>
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Ready for Billing">{partsDeskBillingJobs.length}</Descriptions.Item>
              ) : null}
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Billing Overdue">{partsDeskBillingOverdueCount}</Descriptions.Item>
              ) : null}
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Requested Qty">
                  {partsDeskRequestedRows.reduce((sum, row) => sum + row.quantity, 0)}
                </Descriptions.Item>
              ) : null}
              {!servicePlatformManagedByParts ? (
                <Descriptions.Item label="Return Qty">
                  {partsDeskReturnRows.reduce((sum, row) => sum + row.quantity, 0)}
                </Descriptions.Item>
              ) : null}
            </Descriptions>
            <Button
              type="primary"
              block
              onClick={() => {
                setPdQuickSaleItems([]);
                pdQuickSaleForm.resetFields();
                pdQuickSalePartForm.resetFields();
                pdQuickSaleLabourForm.resetFields();
                setPdQuickSelectedPartId(null);
                setPdQuickSaleOpen(true);
              }}
            >
              + Quick Sale
            </Button>
            <Alert
              type="info"
              showIcon
              message="Parts Desk control"
              description={
                servicePlatformManagedByParts
                  ? 'This shop is in Parts-managed platform mode. Quick Sale and Given But Not Billed remain here, while issue, restore, and billing happen directly on the platform screen.'
                  : 'Service staff request parts here. Parts Desk gives the item, verifies returned items, and controls final billing/collection.'
              }
            />
          </Space>
        </Card>
      </Col>
      <Col span={17}>
        {!servicePlatformManagedByParts ? (
        <Card
          title="Pending Give Requests"
          extra={<Tag color={partsDeskRequestedRows.length > 0 ? 'gold' : 'green'}>{partsDeskRequestedRows.length} waiting</Tag>}
          style={{ marginBottom: 16 }}
        >
          <Table<PartsDeskQueueRow>
            rowKey="itemId"
            size="small"
            tableLayout="fixed"
            scroll={{ y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No part requests are waiting right now.' }}
            dataSource={partsDeskRequestedRows}
            columns={[
              {
                title: 'Part Details',
                width: 300,
                render: (_, row) => <PartsDeskPartDetailCell row={row} />
              },
              {
                title: 'Job / Reg / Vehicle',
                width: 300,
                render: (_, row) => <PartsDeskJobVehicleCell row={row} />
              },
              {
                title: 'Requested',
                width: 110,
                render: (_, row) => (row.requestedAt ? `${formatElapsedFrom(row.requestedAt)} ago` : 'Just now')
              },
              {
                title: 'Actions',
                width: 130,
                render: (_, row) => (
                  <Space>
                    <Button size="small" onClick={() => openQueueJobDetails(row.jobId)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      loading={partsDeskActionItemId === row.itemId}
                      onClick={() => void giveRequestedPartFromDesk(row)}
                    >
                      GIVE
                    </Button>
                  </Space>
                )
              }
            ]}
          />
        </Card>
        ) : null}

        {!servicePlatformManagedByParts ? (
        <Card
          title="Return Verification Queue"
          extra={<Tag color={partsDeskReturnRows.length > 0 ? 'volcano' : 'green'}>{partsDeskReturnRows.length} waiting</Tag>}
        >
          <Table<PartsDeskQueueRow>
            rowKey="itemId"
            size="small"
            tableLayout="fixed"
            scroll={{ y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No part returns need verification right now.' }}
            dataSource={partsDeskReturnRows}
            columns={[
              {
                title: 'Part Details',
                width: 300,
                render: (_, row) => <PartsDeskPartDetailCell row={row} noteLabel="Return note" />
              },
              {
                title: 'Job / Reg / Vehicle',
                width: 300,
                render: (_, row) => <PartsDeskJobVehicleCell row={row} />
              },
              {
                title: 'Waiting',
                width: 110,
                render: (_, row) => (row.returnPendingAt ? `${formatElapsedFrom(row.returnPendingAt)} ago` : 'Waiting')
              },
              {
                title: 'Actions',
                width: 150,
                render: (_, row) => (
                  <Space>
                    <Button size="small" onClick={() => openQueueJobDetails(row.jobId)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      danger
                      loading={partsDeskActionItemId === row.itemId}
                      onClick={() => void confirmReturnedPartFromDesk(row)}
                    >
                      Confirm Return
                    </Button>
                  </Space>
                )
              }
            ]}
          />
        </Card>
        ) : null}

        <Card
          title="Given But Not Billed Parts"
          extra={
            <Space size={8}>
              <Tag color={partsDeskGivenSummaryRows.length > 0 ? 'blue' : 'green'}>
                {partsDeskGivenSummaryRows.length} parts
              </Tag>
              <Tag color={partsDeskGivenRows.length > 0 ? 'gold' : 'green'}>
                {partsDeskGivenRows.reduce((sum, row) => sum + row.quantity, 0)} qty
              </Tag>
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          {/* Total stock value sitting on bikes */}
          {partsDeskGivenRows.length > 0 ? (() => {
            const totalValue = partsDeskGivenRows.reduce((sum, row) => sum + row.lineTotal, 0);
            const totalQty = partsDeskGivenRows.reduce((sum, row) => sum + row.quantity, 0);
            const uniqueBikes = new Set(partsDeskGivenRows.map((r) => r.jobId)).size;
            return (
              <div style={{
                display: 'flex', gap: 12, flexWrap: 'wrap',
                background: 'linear-gradient(135deg, #fff7e6 0%, #fff3d6 100%)',
                border: '1px solid #ffd591', borderRadius: 8,
                padding: '10px 14px', marginBottom: 12
              }}>
                <div style={{ flex: 1, minWidth: 120 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>TOTAL VALUE ON BIKES</Typography.Text>
                  <Typography.Text strong style={{ fontSize: 18, color: '#d46b08' }}>
                    {totalValue.toFixed(2)}
                  </Typography.Text>
                </div>
                <div style={{ flex: 1, minWidth: 80 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>TOTAL QTY</Typography.Text>
                  <Typography.Text strong style={{ fontSize: 16 }}>{totalQty}</Typography.Text>
                </div>
                <div style={{ flex: 1, minWidth: 80 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>BIKES</Typography.Text>
                  <Typography.Text strong style={{ fontSize: 16 }}>{uniqueBikes}</Typography.Text>
                </div>
                <div style={{ flex: 1, minWidth: 80 }}>
                  <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block' }}>PART VARIANTS</Typography.Text>
                  <Typography.Text strong style={{ fontSize: 16 }}>{partsDeskGivenSummaryRows.length}</Typography.Text>
                </div>
              </div>
            );
          })() : null}

          {/* Search box */}
          <Input
            allowClear
            placeholder="Search by part code or name…"
            prefix={<span style={{ color: '#aaa' }}>🔍</span>}
            value={partsDeskGivenSearch}
            onChange={(e) => setPartsDeskGivenSearch(e.target.value)}
            style={{ marginBottom: 10 }}
          />

          <Table<PartsDeskGivenSummaryRow>
            rowKey="key"
            size="small"
            tableLayout="fixed"
            scroll={{ y: 320 }}
            pagination={{ pageSize: 7 }}
            locale={{ emptyText: partsDeskGivenSearch ? 'No parts match your search.' : 'No given parts are sitting on unbilled bikes right now.' }}
            dataSource={
              partsDeskGivenSearch.trim()
                ? partsDeskGivenSummaryRows.filter((row) => {
                    const q = partsDeskGivenSearch.toLowerCase();
                    return row.partCode.toLowerCase().includes(q) || row.partName.toLowerCase().includes(q);
                  })
                : partsDeskGivenSummaryRows
            }
            columns={[
              {
                title: 'Part',
                width: 260,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.partCode}</Typography.Text>
                    <Typography.Text type="secondary">{row.partName}</Typography.Text>
                  </Space>
                )
              },
              { title: 'Qty on Bikes', dataIndex: 'totalQty', width: 110, align: 'right' },
              {
                title: 'Value',
                dataIndex: 'totalLineValue',
                width: 110,
                align: 'right',
                render: (val: number) => (
                  <Typography.Text strong style={{ color: '#d46b08' }}>
                    {Number(val).toFixed(2)}
                  </Typography.Text>
                ),
                sorter: (a, b) => a.totalLineValue - b.totalLineValue
              },
              { title: 'Bikes', dataIndex: 'bikeCount', width: 80, align: 'right' },
              { title: 'Lines', dataIndex: 'lineCount', width: 70, align: 'right' },
              {
                title: 'Where Used',
                render: (_, row) => (
                  <Typography.Text type="secondary">
                    {row.rows
                      .slice(0, 3)
                      .map((detail) => detail.jobNo)
                      .join(', ')}
                    {row.rows.length > 3 ? ` +${row.rows.length - 3} more` : ''}
                  </Typography.Text>
                )
              },
              {
                title: 'Actions',
                width: 100,
                render: (_, row) => (
                  <Button size="small" onClick={() => setPartsDeskGivenSummaryTarget(row)}>
                    View Detail
                  </Button>
                )
              }
            ]}
            summary={(pageData) => {
              if (pageData.length === 0) return null;
              const pageValue = pageData.reduce((s, r) => s + r.totalLineValue, 0);
              const pageQty = pageData.reduce((s, r) => s + r.totalQty, 0);
              return (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0}>
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>Page Total</Typography.Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <Typography.Text strong>{pageQty}</Typography.Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right">
                    <Typography.Text strong style={{ color: '#d46b08' }}>{pageValue.toFixed(2)}</Typography.Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3} /><Table.Summary.Cell index={4} /><Table.Summary.Cell index={5} /><Table.Summary.Cell index={6} />
                </Table.Summary.Row>
              );
            }}
          />
        </Card>

        {!servicePlatformManagedByParts ? (
        <Card
          title="Ready for Billing"
          extra={
            <Space size={8}>
              {partsDeskBillingOverdueCount > 0 ? <Tag color="red">{partsDeskBillingOverdueCount} overdue</Tag> : null}
              <Tag color={partsDeskBillingJobs.length > 0 ? 'blue' : 'green'}>{partsDeskBillingJobs.length} waiting</Tag>
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          <Table<Job>
            rowKey="id"
            size="small"
            tableLayout="fixed"
            scroll={{ y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No bikes are waiting for Parts Desk billing right now.' }}
            dataSource={partsDeskBillingJobs}
            columns={[
              {
                title: 'Job',
                width: 120,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.jobNo}</Typography.Text>
                    <Typography.Text type="secondary">{row.platform ? `${row.platform.platformNo} - ${row.platform.name}` : 'No platform'}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Reg / Vehicle',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{getServiceVehiclePrimaryIdentity(row)}</Typography.Text>
                    {getServiceVehicleSecondaryIdentity(row) ? (
                      <Typography.Text type="secondary">{getServiceVehicleSecondaryIdentity(row)}</Typography.Text>
                    ) : null}
                    {row.customerNotes ? <Typography.Text type="secondary">Notes: {row.customerNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              {
                title: 'Vehicle',
                width: 150,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.vehicleRegistrationNo || 'No reg no'}</Typography.Text>
                    <Typography.Text type="secondary">{row.vehicleChassisNo || 'No chassis no'}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Waiting',
                width: 120,
                render: (_, row) => {
                  const overdue =
                    dayjs().diff(dayjs(row.inspectionDoneAt ?? row.inspectionAt ?? row.openedAt), 'minute') >
                    overtimeLimitMinutes;
                  return (
                    <Space direction="vertical" size={0}>
                      <Typography.Text type={overdue ? 'danger' : undefined}>
                        {formatElapsedFrom(row.inspectionDoneAt ?? row.inspectionAt ?? row.openedAt)}
                      </Typography.Text>
                      {overdue ? <Tag color="red">Billing Overdue</Tag> : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Desk Status',
                width: 140,
                render: (_, row) =>
                  hasOutstandingPartsDeskLines(row) ? (
                    <Tag color="gold">Parts Desk Pending</Tag>
                  ) : (
                    <Tag color="green">Ready to Bill</Tag>
                  )
              },
              {
                title: 'Actions',
                width: 230,
                render: (_, row) => (
                  <Space wrap>
                    <Button size="small" onClick={() => openQueueJobDetails(row.id)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      onClick={async () => {
                        try {
                          await saveAndPrintBillForJob(row);
                        } catch (error: unknown) {
                          showServicePageError(error, 'Failed to save/print bill');
                        }
                      }}
                      disabled={hasOutstandingPartsDeskLines(row)}
                      loading={billingJobId === row.id}
                    >
                      Save Bill & Print
                    </Button>
                    {canGenerateNillBill(row) ? (
                      <Button size="small" onClick={() => openNillInvoiceModal(row)}>
                        Nill Bill
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Card>
        ) : null}
      </Col>
    </Row>
    )
  );
}
