import { Button, Descriptions, Modal, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';

interface PartsDeskQueueRow {
  itemId: string;
  jobId: string;
  jobNo: string;
  jobStatus: string;
  customerName: string;
  customerNotes?: string | null;
  platformLabel: string;
  vehicleLabel: string;
  quantity: number;
  givenAt?: string | null;
}

interface PartsDeskGivenSummaryRow {
  partCode: string;
  partName: string;
  totalQty: number;
  bikeCount: number;
  lineCount: number;
  rows: PartsDeskQueueRow[];
}

interface Props {
  open: boolean;
  summary: PartsDeskGivenSummaryRow | null;
  onClose: () => void;
  onOpenJob: (jobId: string) => void;
  formatElapsedFrom: (value?: string | null) => string;
}

function getJobStatusColor(status: string) {
  if (status === 'WAITING_BILL') {
    return 'gold';
  }
  if (status === 'INSPECTION') {
    return 'cyan';
  }
  return 'blue';
}

export default function ServicePartsDeskGivenSummaryModal({
  open,
  summary,
  onClose,
  onOpenJob,
  formatElapsedFrom
}: Props) {
  return (
    <Modal
      open={open}
      title={summary ? `Given But Not Billed - ${summary.partCode}` : 'Given But Not Billed'}
      width={980}
      footer={null}
      onCancel={onClose}
      destroyOnHidden
    >
      {summary ? (
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="Part Code">{summary.partCode}</Descriptions.Item>
            <Descriptions.Item label="Part Name">{summary.partName}</Descriptions.Item>
            <Descriptions.Item label="Qty on Unbilled Bikes">{summary.totalQty}</Descriptions.Item>
            <Descriptions.Item label="Bike Count">{summary.bikeCount}</Descriptions.Item>
            <Descriptions.Item label="Lines">{summary.lineCount}</Descriptions.Item>
            <Descriptions.Item label="Latest Given">
              {summary.rows[0]?.givenAt ? dayjs(summary.rows[0].givenAt).format('YYYY-MM-DD HH:mm') : 'N/A'}
            </Descriptions.Item>
          </Descriptions>

          <Table<PartsDeskQueueRow>
            rowKey="itemId"
            size="small"
            pagination={{ pageSize: 8 }}
            dataSource={summary.rows}
            columns={[
              {
                title: 'Job',
                width: 140,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.jobNo}</Typography.Text>
                    <Tag color={getJobStatusColor(row.jobStatus)}>{row.jobStatus}</Tag>
                  </Space>
                )
              },
              {
                title: 'Bike / Customer',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.vehicleLabel}</Typography.Text>
                    <Typography.Text type="secondary">{row.customerName}</Typography.Text>
                    {row.customerNotes ? <Typography.Text type="secondary">Notes: {row.customerNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              {
                title: 'Where Went',
                width: 180,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text>{row.platformLabel}</Typography.Text>
                    <Typography.Text type="secondary">
                      {row.givenAt ? `${formatElapsedFrom(row.givenAt)} ago` : 'Given'}
                    </Typography.Text>
                  </Space>
                )
              },
              { title: 'Qty', dataIndex: 'quantity', width: 90, align: 'right' },
              {
                title: 'Actions',
                width: 120,
                render: (_, row) => (
                  <Button size="small" onClick={() => onOpenJob(row.jobId)}>
                    Open Job
                  </Button>
                )
              }
            ]}
          />
        </Space>
      ) : null}
    </Modal>
  );
}
