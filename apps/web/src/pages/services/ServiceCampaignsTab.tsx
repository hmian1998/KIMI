import { Alert, Button, Card, Checkbox, Modal, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';

interface ServiceTypeRef {
  name: string;
}

type CampaignStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'INACTIVE';

interface ServiceCampaignRow {
  id: string;
  name: string;
  description?: string | null;
  discountType: string;
  discountValue?: number | string | null;
  maxCapAmount?: number | string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  status: CampaignStatus;
  approvalNotes?: string | null;
  sourceCampaignId?: string | null;
  serviceType?: ServiceTypeRef | null;
}

interface ServiceCampaignsTabProps {
  campaignsLoading: boolean;
  campaigns: ServiceCampaignRow[];
  campaignIncludeAll: boolean;
  onCampaignIncludeAllChange: (checked: boolean) => void;
  onNewCampaign: () => void;
  isSystemAdmin: boolean;
  campaignDiscountLabel: (campaign: ServiceCampaignRow) => string;
  getCampaignTimingState: (campaign: ServiceCampaignRow) => 'ACTIVE_NOW' | 'UPCOMING' | 'EXPIRED' | 'INACTIVE';
  onEditCampaign: (campaign: ServiceCampaignRow) => void;
  onReviewCampaign: (campaign: ServiceCampaignRow) => void;
  onDeactivateCampaign: (campaign: ServiceCampaignRow) => void;
  onReactivateCampaign: (campaign: ServiceCampaignRow) => void;
  onCopyCampaign: (campaign: ServiceCampaignRow) => void;
  onDeleteCampaign: (campaign: ServiceCampaignRow) => void;
}

export default function ServiceCampaignsTab({
  campaignsLoading,
  campaigns,
  campaignIncludeAll,
  onCampaignIncludeAllChange,
  onNewCampaign,
  isSystemAdmin,
  campaignDiscountLabel,
  getCampaignTimingState,
  onEditCampaign,
  onReviewCampaign,
  onDeactivateCampaign,
  onReactivateCampaign,
  onCopyCampaign,
  onDeleteCampaign
}: ServiceCampaignsTabProps) {
  return (
    <Card
      title="Service Campaigns & Discounts"
      extra={
        <Space>
          <Checkbox checked={campaignIncludeAll} onChange={(event) => onCampaignIncludeAllChange(event.target.checked)}>
            Show all statuses
          </Checkbox>
          <Button type="primary" onClick={onNewCampaign}>
            New Campaign
          </Button>
        </Space>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="Campaign workflow"
        description="Manager creates → System Admin approves. Billing only uses ACTIVE NOW campaigns. Upcoming and expired campaigns remain visible here for review, and System Admin can deactivate, reactivate, or copy them."
      />
      <Table<ServiceCampaignRow>
        rowKey="id"
        size="small"
        loading={campaignsLoading}
        dataSource={campaigns}
        pagination={{ pageSize: 20 }}
        locale={{ emptyText: 'No campaigns yet. Click New Campaign to create one.' }}
        columns={[
          {
            title: 'Name',
            dataIndex: 'name',
            render: (name: string, row: ServiceCampaignRow) => (
              <Space direction="vertical" size={0}>
                <Typography.Text strong>{name}</Typography.Text>
                {row.description ? (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.description}</Typography.Text>
                ) : null}
                {row.sourceCampaignId ? <Tag color="cyan" style={{ fontSize: 11 }}>Copied</Tag> : null}
              </Space>
            )
          },
          {
            title: 'Discount',
            width: 200,
            render: (_: unknown, row: ServiceCampaignRow) => (
              <Space direction="vertical" size={0}>
                <Tag color="volcano">{campaignDiscountLabel(row)}</Tag>
                {row.maxCapAmount != null && Number(row.maxCapAmount) > 0 ? (
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    Max cap: {Number(row.maxCapAmount).toFixed(2)}
                  </Typography.Text>
                ) : null}
              </Space>
            )
          },
          {
            title: 'Applies To',
            width: 150,
            render: (_: unknown, row: ServiceCampaignRow) =>
              row.serviceType ? <Tag color="geekblue">{row.serviceType.name}</Tag> : <Typography.Text type="secondary">All jobs</Typography.Text>
          },
          {
            title: 'Valid Period',
            width: 180,
            render: (_: unknown, row: ServiceCampaignRow) => {
              if (!row.startsAt && !row.endsAt) return <Typography.Text type="secondary">Always</Typography.Text>;
              const start = row.startsAt ? dayjs(row.startsAt).format('DD MMM YY') : '—';
              const end = row.endsAt ? dayjs(row.endsAt).format('DD MMM YY') : '—';
              return <Typography.Text>{start} → {end}</Typography.Text>;
            }
          },
          {
            title: 'Billing State',
            width: 150,
            render: (_: unknown, row: ServiceCampaignRow) => {
              const timingState = getCampaignTimingState(row);
              const colorMap: Record<typeof timingState, string> = {
                ACTIVE_NOW: 'green',
                UPCOMING: 'blue',
                EXPIRED: 'volcano',
                INACTIVE: 'default'
              };
              const labelMap: Record<typeof timingState, string> = {
                ACTIVE_NOW: 'ACTIVE NOW',
                UPCOMING: 'UPCOMING',
                EXPIRED: 'EXPIRED',
                INACTIVE: row.status === 'ACTIVE' ? 'INACTIVE' : row.status.replace('_', ' ')
              };
              return <Tag color={colorMap[timingState]}>{labelMap[timingState]}</Tag>;
            }
          },
          {
            title: 'Status',
            width: 150,
            render: (_: unknown, row: ServiceCampaignRow) => {
              const colorMap: Record<CampaignStatus, string> = {
                ACTIVE: 'green',
                PENDING_APPROVAL: 'gold',
                REJECTED: 'red',
                INACTIVE: 'default'
              };
              return (
                <Space direction="vertical" size={0}>
                  <Tag color={colorMap[row.status]}>{row.status.replace('_', ' ')}</Tag>
                  {row.approvalNotes ? (
                    <Typography.Text type="secondary" style={{ fontSize: 11 }}>{row.approvalNotes}</Typography.Text>
                  ) : null}
                </Space>
              );
            }
          },
          {
            title: 'Actions',
            width: 280,
            render: (_: unknown, row: ServiceCampaignRow) => (
              <Space size={4} wrap>
                <Button size="small" onClick={() => onEditCampaign(row)}>Edit</Button>
                {isSystemAdmin && row.status === 'PENDING_APPROVAL' ? (
                  <Button size="small" type="primary" onClick={() => onReviewCampaign(row)}>Review</Button>
                ) : null}
                {isSystemAdmin && row.status === 'ACTIVE' ? (
                  <Button size="small" onClick={() => onDeactivateCampaign(row)}>Deactivate</Button>
                ) : null}
                {isSystemAdmin && row.status === 'INACTIVE' ? (
                  <Button size="small" onClick={() => onReactivateCampaign(row)}>Reactivate</Button>
                ) : null}
                {isSystemAdmin ? <Button size="small" onClick={() => onCopyCampaign(row)}>Copy</Button> : null}
                {isSystemAdmin ? (
                  <Button
                    size="small"
                    danger
                    onClick={() =>
                      Modal.confirm({
                        title: `Delete "${row.name}"?`,
                        content: 'Only possible if the campaign has never been used in any invoice.',
                        okText: 'Delete',
                        okButtonProps: { danger: true },
                        onOk: () => onDeleteCampaign(row)
                      })
                    }
                  >
                    Delete
                  </Button>
                ) : null}
              </Space>
            )
          }
        ]}
      />
    </Card>
  );
}
