import {
  Alert,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Input,
  InputNumber,
  Row,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography
} from 'antd';
import dayjs from 'dayjs';
import type { MouseEvent } from 'react';

const { Text, Title } = Typography;

type Job = any;
type Platform = any;

function platformCode(platform: Platform) {
  return `P-${String(platform.platformNo ?? 0).padStart(2, '0')}`;
}

function platformStatusColor(status?: string) {
  if (status === 'AVAILABLE') return 'green';
  if (status === 'IN_USE') return 'blue';
  if (status === 'MAINTENANCE') return 'orange';
  return 'default';
}

function jobStatusColor(status?: string) {
  if (status === 'OPEN') return 'gold';
  if (status === 'IN_PROGRESS') return 'blue';
  if (status === 'INSPECTION') return 'purple';
  if (status === 'WAITING_BILL') return 'volcano';
  if (status === 'COMPLETED' || status === 'CLOSED') return 'green';
  return 'default';
}

function moneyLabel(value?: number | string | null) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount.toLocaleString('en-PK', { maximumFractionDigits: 0 }) : '0';
}

function customerLabel(job?: Job | null) {
  if (!job?.customer) return 'Walk-in customer';
  return job.customer.businessName || job.customer.fullName || 'Walk-in customer';
}

function vehicleModelLabel(job?: Job | null) {
  const model = [job?.vehicleMake, job?.vehicleModel].filter(Boolean).join(' ');
  return model || job?.serviceType?.name || 'Service vehicle';
}

function syncedLabel(value?: string | null) {
  if (!value) return 'Not synced yet';
  const parsed = dayjs(value);
  return parsed.isValid() ? `Synced ${parsed.format('DD MMM, hh:mm A')}` : 'Synced';
}

export default function ServiceJobOperationsTab(props: any) {
  const {
    attendanceGateBlocksOperations,
    attendanceGateMessage,
    onResolveAttendanceGate,
    loading,
    canManagePlatformWorkflow,
    servicePlatformManagedByParts,
    dragDropSubmitting,
    platformQueueSearch,
    setPlatformQueueSearch,
    unassignedJobsForPlatform,
    openQuickJobCardDesk,
    openQueueAssignModal,
    beginDragUnassignedJob,
    clearDragState,
    openQueueJobDetails,
    getServiceVehiclePrimaryIdentity,
    getServiceVehicleSecondaryIdentity,
    getJobTimeBreakdown,
    inspectionDropActive,
    onInspectionDragOver,
    setInspectionDropActive,
    onInspectionDrop,
    inspectionQueueSearch,
    setInspectionQueueSearch,
    inspectionQueue,
    inspectionAnimationJobId,
    formatElapsedFrom,
    renderPartsDeskBillingHandoffButton,
    isSystemAdmin,
    returnJobToPreviousPlatform,
    markInspectionDone,
    inspectionDoneJobId,
    platformsSorted,
    availablePlatforms,
    inUsePlatforms,
    maintenancePlatforms,
    maxPlatformsForShop,
    overtimeLimitMinutes,
    setOvertimeLimitMinutes,
    overtimeSaving,
    overtimeLastSyncedAt,
    isPlatformOverTime,
    canDropOnPlatform,
    dragOverPlatformId,
    setDragOverPlatformId,
    jobsById,
    assignedAnimationJobId,
    onPlatformDragOver,
    beginDragPlatformJob,
    onPlatformDrop,
    setSelectedPlatformForDetails,
    setPlatformDetailsOpen,
    openPlatformJobModal,
    openPlatformMechanicModal,
    canAssignPlatformMechanics,
    mechanicCount,
    startableJobs,
    transferJobToInspection,
    inspectionTransferJobId,
    getMechanicDisplayName,
    load
  } = props;

  const platforms: Platform[] = platformsSorted ?? [];
  const unassignedJobs: Job[] = unassignedJobsForPlatform ?? startableJobs ?? [];
  const inspectionJobs: Job[] = inspectionQueue ?? [];
  const locked = Boolean(attendanceGateBlocksOperations);

  const openPlatformDetails = (platform: Platform) => {
    setSelectedPlatformForDetails(platform);
    setPlatformDetailsOpen(true);
  };

  const openPlatformBikeDetailsByDoubleClick = (
    event: MouseEvent<HTMLElement>,
    platform: Platform,
    job?: Job | null
  ) => {
    if (!job) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest('button,a,input,textarea,select,.ant-select,.ant-dropdown-trigger')) {
      return;
    }

    event.stopPropagation();
    openPlatformDetails(platform);
  };

  const getPlatformJob = (platform: Platform): Job | null => {
    const activeJobId = platform?.activeJob?.id;
    if (!activeJobId) return null;
    return jobsById?.get?.(activeJobId) ?? platform.activeJob ?? null;
  };

  const renderJobIdentity = (job: Job) => (
    <Space className="service-job-identity" direction="vertical" size={2} style={{ width: '100%' }}>
      <Space wrap size={6}>
        <Text strong>{job.jobNo}</Text>
        <Tag color={jobStatusColor(job.status)}>{String(job.status ?? '').replace(/_/g, ' ')}</Tag>
      </Space>
      <Text>{getServiceVehiclePrimaryIdentity(job)}</Text>
      <Text type="secondary">{getServiceVehicleSecondaryIdentity(job) || vehicleModelLabel(job)}</Text>
      <Text type="secondary">{customerLabel(job)}</Text>
    </Space>
  );

  return (
    <Space direction="vertical" size={10} style={{ width: '100%' }}>
      <Card className="service-platform-command-card" bordered={false} size="small">
        <div className="service-platform-command-header">
          <div>
            <Text className="service-platform-eyebrow">Live Service Floor</Text>
            <Title level={3} style={{ margin: '4px 0 4px' }}>Platform Screens</Title>
            <Text type="secondary" className="service-platform-command-note">
              Assign lifts, move bikes into inspection, issue parts, and hand billing to Parts Desk from one screen.
            </Text>
          </div>
          <Space wrap>
            <Button type="primary" onClick={openQuickJobCardDesk} disabled={locked}>
              New Job Card
            </Button>
            <Button onClick={() => load?.()} loading={loading}>
              Refresh Floor
            </Button>
          </Space>
        </div>

        {locked ? (
          <div className="service-attendance-lock-strip service-attendance-lock-strip--inside" role="status">
            <div>
              <strong>Attendance required before service work</strong>
              <span>{attendanceGateMessage}</span>
            </div>
            {onResolveAttendanceGate ? (
              <Button type="primary" onClick={onResolveAttendanceGate}>
                Open Attendance & Submit
              </Button>
            ) : null}
          </div>
        ) : null}

        {servicePlatformManagedByParts ? (
          <Alert
            type="info"
            showIcon
            style={{ marginTop: 10 }}
            message="Parts-managed platform mode is active"
            description="Parts can issue directly inside platform details and complete billing from the platform screen. Separate GIVE/RETURN verification is skipped for this shop mode."
          />
        ) : null}

        <Row className="service-platform-stats-row" gutter={[8, 6]} style={{ marginTop: 10 }}>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="Configured" value={maxPlatformsForShop ?? platforms.length} suffix="lifts" />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="Available" value={availablePlatforms?.length ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="In Use" value={inUsePlatforms?.length ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="Maintenance" value={maintenancePlatforms?.length ?? 0} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="Waiting Assign" value={unassignedJobs.length} />
          </Col>
          <Col xs={12} sm={8} md={4}>
            <Statistic title="Inspection/Bill" value={inspectionJobs.length} />
          </Col>
        </Row>

        <Divider style={{ margin: '8px 0' }} />
        <Space className="service-platform-overtime-row" wrap align="center" size={8}>
          <Text strong>Over-time limit</Text>
          <InputNumber
            min={15}
            max={720}
            value={Number(overtimeLimitMinutes ?? 120)}
            onChange={(value) => setOvertimeLimitMinutes?.(Math.max(15, Number(value ?? 120) || 120))}
            addonAfter="min"
            disabled={locked}
            style={{ width: 126 }}
          />
          <Tag color={overtimeSaving ? 'processing' : 'default'}>
            {overtimeSaving ? 'Saving...' : syncedLabel(overtimeLastSyncedAt)}
          </Tag>
          {dragDropSubmitting ? <Tag color="processing">Updating floor...</Tag> : null}
        </Space>
      </Card>

      {!canManagePlatformWorkflow ? (
        <Alert
          type="warning"
          showIcon
          message="Platform workflow is not available for this role"
          description="Use Parts Desk or ask System Admin to add service platform permissions."
        />
      ) : null}

      <Row gutter={[10, 10]} align="stretch">
        <Col xs={24} xl={4}>
          <Card
            title="Waiting Job Cards"
            extra={<Tag color="gold">{unassignedJobs.length}</Tag>}
            className="service-platform-side-card"
          >
            <Input.Search
              allowClear
              placeholder="Search job, reg, chassis..."
              value={platformQueueSearch}
              onChange={(event) => setPlatformQueueSearch?.(event.target.value)}
              style={{ marginBottom: 8 }}
            />
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              {unassignedJobs.length ? (
                unassignedJobs.map((job) => (
                  <Card
                    key={job.id}
                    size="small"
                    className={`service-waiting-job-card ${assignedAnimationJobId === job.id ? 'service-motion-assigned' : ''}`}
                    draggable={!locked}
                    onDragStart={() => beginDragUnassignedJob?.(job)}
                    onDragEnd={() => clearDragState?.()}
                  >
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      {renderJobIdentity(job)}
                      <Space wrap>
                        <Button size="small" onClick={() => openQueueJobDetails?.(job.id)}>
                          Details
                        </Button>
                        <Button size="small" type="primary" onClick={() => openQueueAssignModal?.(job)} disabled={locked}>
                          Assign Lift
                        </Button>
                      </Space>
                    </Space>
                  </Card>
                ))
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No waiting job cards" />
              )}
            </Space>
          </Card>
        </Col>

        <Col xs={24} xl={16}>
          <Card
            title="Platform Floor"
            extra={<Text type="secondary">Double-click active bike for details · drag cards to lifts</Text>}
            className="service-platform-floor-card"
          >
            <Row gutter={[8, 8]}>
              {platforms.length ? (
                platforms.map((platform) => {
                  const job = getPlatformJob(platform);
                  const overTime = isPlatformOverTime?.(platform);
                  const canDrop = !locked && canDropOnPlatform?.(platform);
                  const dropActive = dragOverPlatformId === platform.id && canDrop;
                  const timeBreakdown = getJobTimeBreakdown?.(job);

                  return (
                    <Col xs={24} sm={12} lg={8} xl={6} xxl={6} key={platform.id}>
                      <Card
                        size="small"
                        className={`service-platform-tile ${job ? 'service-platform-tile--openable' : ''} ${dropActive ? 'service-platform-tile--drop' : ''} ${overTime ? 'service-platform-tile--overtime' : ''} ${job?.id === assignedAnimationJobId ? 'service-motion-assigned' : ''}`}
                        onDoubleClick={(event) => openPlatformBikeDetailsByDoubleClick(event, platform, job)}
                        onDragOver={(event) => onPlatformDragOver?.(event, platform)}
                        onDragLeave={() => setDragOverPlatformId?.(null)}
                        onDrop={(event) => onPlatformDrop?.(event, platform)}
                        title={
                          <Space size={6} wrap>
                            <Text strong>{platformCode(platform)}</Text>
                            <Text>{platform.name}</Text>
                          </Space>
                        }
                        extra={<Tag color={platformStatusColor(platform.status)}>{platform.status}</Tag>}
                      >
                        <Space direction="vertical" size={8} style={{ width: '100%' }}>
                          <Text type="secondary" className="service-platform-mechanic-line">
                            Mechanic: {getMechanicDisplayName?.(platform)}
                          </Text>
                          {job ? (
                            <div
                              className="service-platform-active-job"
                              draggable={!locked && job.status === 'IN_PROGRESS'}
                              title="Double-click to open bike details and enter parts/services"
                              onDoubleClick={(event) => openPlatformBikeDetailsByDoubleClick(event, platform, job)}
                              onDragStart={() => beginDragPlatformJob?.(platform)}
                              onDragEnd={() => clearDragState?.()}
                            >
                              {renderJobIdentity(job)}
                              <Divider style={{ margin: '6px 0' }} />
                              <Space wrap size={6}>
                                <Tag color={overTime ? 'red' : 'blue'}>Shop {formatElapsedFrom?.(job.openedAt)}</Tag>
                                <Tag color="cyan">Lift {timeBreakdown?.onLift ?? 'N/A'}</Tag>
                                {job.grandTotal != null ? <Tag color="green">Rs {moneyLabel(job.grandTotal)}</Tag> : null}
                              </Space>
                            </div>
                          ) : (
                            <div className="service-platform-empty-drop">
                              {canDrop ? 'Drop waiting job here' : platform.status === 'MAINTENANCE' ? 'Lift under maintenance' : 'No active job'}
                            </div>
                          )}
                          <Space wrap>
                            <Button size="small" onClick={() => openPlatformDetails(platform)}>
                              Details
                            </Button>
                            {canAssignPlatformMechanics ? (
                              <Tooltip title={mechanicCount ? undefined : 'No mechanics found. Add mechanics in HR first.'}>
                                <Button
                                  size="small"
                                  onClick={() => openPlatformMechanicModal?.(platform)}
                                  disabled={!mechanicCount}
                                >
                                  Assign Mechanic
                                </Button>
                              </Tooltip>
                            ) : null}
                            {!job && platform.status === 'AVAILABLE' ? (
                              <Tooltip title={startableJobs?.length ? undefined : 'No waiting job card available'}>
                                <Button
                                  size="small"
                                  type="primary"
                                  onClick={() => openPlatformJobModal?.(platform)}
                                  disabled={locked || !startableJobs?.length}
                                >
                                  Assign Job
                                </Button>
                              </Tooltip>
                            ) : null}
                            {job?.status === 'IN_PROGRESS' && !job.sale ? (
                              <Button
                                size="small"
                                onClick={() => transferJobToInspection?.(job)}
                                loading={inspectionTransferJobId === job.id}
                                disabled={locked}
                              >
                                Inspect
                              </Button>
                            ) : null}
                          </Space>
                        </Space>
                      </Card>
                    </Col>
                  );
                })
              ) : (
                <Col span={24}>
                  <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No platforms configured for this shop" />
                </Col>
              )}
            </Row>
          </Card>
        </Col>

        <Col xs={24} xl={4}>
          <Card
            title="Inspection & Billing Lane"
            extra={<Tag color={inspectionDropActive ? 'green' : 'purple'}>{inspectionJobs.length}</Tag>}
            className={`service-platform-side-card service-inspection-drop ${inspectionDropActive ? 'service-inspection-drop--active' : ''}`}
            onDragOver={(event) => onInspectionDragOver?.(event)}
            onDragLeave={() => setInspectionDropActive?.(false)}
            onDrop={(event) => onInspectionDrop?.(event)}
          >
            <Input.Search
              allowClear
              placeholder="Search inspection jobs..."
              value={inspectionQueueSearch}
              onChange={(event) => setInspectionQueueSearch?.(event.target.value)}
              style={{ marginBottom: 8 }}
            />
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              {inspectionJobs.length ? (
                inspectionJobs.map((job) => (
                  <Card
                    key={job.id}
                    size="small"
                    className={`service-inspection-job-card ${inspectionAnimationJobId === job.id ? 'service-motion-inspection' : ''}`}
                  >
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      {renderJobIdentity(job)}
                      <Space wrap size={6}>
                        <Tag color="purple">Inspection {getJobTimeBreakdown?.(job)?.inspection ?? 'N/A'}</Tag>
                        {job.status === 'WAITING_BILL' ? <Tag color="volcano">Bill wait {formatElapsedFrom?.(job.inspectionDoneAt ?? job.inspectionAt)}</Tag> : null}
                      </Space>
                      <Space wrap>
                        <Button size="small" onClick={() => openQueueJobDetails?.(job.id)}>
                          Details
                        </Button>
                        {job.status === 'INSPECTION' && !job.sale ? (
                          <Button
                            size="small"
                            onClick={() => markInspectionDone?.(job)}
                            loading={inspectionDoneJobId === job.id}
                            disabled={locked}
                          >
                            Inspection Done
                          </Button>
                        ) : null}
                        {renderPartsDeskBillingHandoffButton?.(job)}
                        {isSystemAdmin && (job.status === 'INSPECTION' || job.status === 'WAITING_BILL') && !job.sale ? (
                          <Button size="small" onClick={() => returnJobToPreviousPlatform?.(job)} disabled={locked}>
                            Back to Lift
                          </Button>
                        ) : null}
                      </Space>
                    </Space>
                  </Card>
                ))
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Drop in-progress bikes here for inspection" />
              )}
            </Space>
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
