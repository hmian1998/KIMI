import { Card, Col, Input, Modal, Row, Space, Typography } from 'antd';

interface QueueAssignJobSummary {
  jobNo: string;
  primaryIdentity: string;
  secondaryIdentity: string;
}

interface QueueAssignPlatformOption {
  id: string;
  platformCode: string;
  name: string;
  mechanicLabel: string;
}

interface Props {
  open: boolean;
  title: string;
  confirmLoading: boolean;
  job: QueueAssignJobSummary | null;
  searchValue: string;
  selectedPlatformId: string;
  platforms: QueueAssignPlatformOption[];
  onSearchChange: (value: string) => void;
  onSelectPlatform: (platformId: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export default function ServiceQueueAssignModal({
  open,
  title,
  confirmLoading,
  job,
  searchValue,
  selectedPlatformId,
  platforms,
  onSearchChange,
  onSelectPlatform,
  onSubmit,
  onCancel
}: Props) {
  return (
    <Modal
      open={open}
      title={title}
      okText="Assign and Start Service"
      confirmLoading={confirmLoading}
      onOk={onSubmit}
      onCancel={onCancel}
      width={820}
      destroyOnHidden
    >
      {job ? (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Card size="small" style={{ background: '#fff7e6', border: '1px solid #ffd591' }}>
            <Space direction="vertical" size={2}>
              <Typography.Text strong>{job.jobNo}</Typography.Text>
              <Typography.Text type="secondary">Reg: {job.primaryIdentity}</Typography.Text>
              <Typography.Text type="secondary">Chassis / Engine: {job.secondaryIdentity}</Typography.Text>
            </Space>
          </Card>

          <Input.Search
            allowClear
            placeholder="Search platform no, name or mechanic..."
            value={searchValue}
            onChange={(event) => onSearchChange(event.target.value)}
          />

          <Row gutter={[10, 10]}>
            {platforms.length === 0 ? (
              <Col span={24}>
                <Typography.Text type="secondary">No matching available platforms found.</Typography.Text>
              </Col>
            ) : (
              platforms.map((platform) => (
                <Col xs={24} sm={12} md={8} key={platform.id}>
                  <Card
                    size="small"
                    hoverable
                    onClick={() => onSelectPlatform(platform.id)}
                    style={{
                      background: selectedPlatformId === platform.id ? '#e6f4ff' : '#f6ffed',
                      border: `2px solid ${selectedPlatformId === platform.id ? '#1677ff' : '#52c41a'}`
                    }}
                  >
                    <Space direction="vertical" size={2}>
                      <Typography.Text strong>{platform.platformCode}</Typography.Text>
                      <Typography.Text>{platform.name}</Typography.Text>
                      <Typography.Text type="secondary">Assigned Mechanic: {platform.mechanicLabel}</Typography.Text>
                    </Space>
                  </Card>
                </Col>
              ))
            )}
          </Row>
        </Space>
      ) : null}
    </Modal>
  );
}
