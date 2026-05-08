import { Form, Modal, Select, Space, Tag, Typography } from 'antd';

interface ServiceCampaignCopyModalProps {
  open: boolean;
  campaignName: string;
  targetShopId: string;
  targetShopOptions: Array<{ value: string; label: string }>;
  submitting: boolean;
  onTargetShopChange: (nextValue: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export default function ServiceCampaignCopyModal({
  open,
  campaignName,
  targetShopId,
  targetShopOptions,
  submitting,
  onTargetShopChange,
  onClose,
  onSubmit
}: ServiceCampaignCopyModalProps) {
  return (
    <Modal
      open={open}
      title={`Copy Campaign — ${campaignName}`}
      okText="Copy to Shop (Pending Approval)"
      confirmLoading={submitting}
      onOk={onSubmit}
      onCancel={onClose}
      width={440}
      destroyOnHidden
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Typography.Text type="secondary">
          The copied campaign will be created as <Tag color="gold">PENDING APPROVAL</Tag> in the target shop and must be approved by a System Admin before it becomes active.
        </Typography.Text>
        <Form.Item label="Target Shop" required style={{ marginBottom: 0 }}>
          <Select
            style={{ width: '100%' }}
            placeholder="Select target shop"
            value={targetShopId || undefined}
            onChange={onTargetShopChange}
            options={targetShopOptions}
          />
        </Form.Item>
      </Space>
    </Modal>
  );
}
