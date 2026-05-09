import { Button, Descriptions, Form, Input, Modal, Space } from 'antd';

interface ServiceCampaignReviewModalProps {
  open: boolean;
  campaignName: string;
  discountTypeLabel: string;
  discountValueLabel: string;
  maxCapAmount?: number | null;
  description?: string | null;
  notes: string;
  submitting: boolean;
  onNotesChange: (nextValue: string) => void;
  onClose: () => void;
  onReject: () => void;
  onApprove: () => void;
}

export default function ServiceCampaignReviewModal({
  open,
  campaignName,
  discountTypeLabel,
  discountValueLabel,
  maxCapAmount,
  description,
  notes,
  submitting,
  onNotesChange,
  onClose,
  onReject,
  onApprove
}: ServiceCampaignReviewModalProps) {
  return (
    <Modal
      open={open}
      title={`Review Campaign — ${campaignName}`}
      onCancel={onClose}
      footer={
        <Space>
          <Button onClick={onClose}>Cancel</Button>
          <Button danger loading={submitting} onClick={onReject}>
            Reject
          </Button>
          <Button type="primary" loading={submitting} onClick={onApprove}>
            Approve &amp; Activate
          </Button>
        </Space>
      }
      width={480}
      destroyOnHidden
    >
      <Space direction="vertical" style={{ width: '100%' }}>
        <Descriptions size="small" column={1} bordered>
          <Descriptions.Item label="Type">{discountTypeLabel}</Descriptions.Item>
          <Descriptions.Item label="Value">{discountValueLabel}</Descriptions.Item>
          {maxCapAmount != null && Number(maxCapAmount) > 0 ? (
            <Descriptions.Item label="Max Cap">PKR {Number(maxCapAmount).toFixed(2)}</Descriptions.Item>
          ) : null}
          {description ? <Descriptions.Item label="Description">{description}</Descriptions.Item> : null}
        </Descriptions>
        <Form.Item label="Approval Notes (optional)" style={{ marginBottom: 0 }}>
          <Input.TextArea rows={3} placeholder="Optional note for the campaign creator..." value={notes} onChange={(e) => onNotesChange(e.target.value)} />
        </Form.Item>
      </Space>
    </Modal>
  );
}
