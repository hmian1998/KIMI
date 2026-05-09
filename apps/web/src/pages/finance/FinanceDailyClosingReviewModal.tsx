import { Descriptions, Input, Modal, Space } from 'antd';

interface FinanceDailyClosingReviewModalProps {
  open: boolean;
  decision: 'APPROVE' | 'REJECT';
  loading: boolean;
  closingDateLabel: string;
  savedByName: string;
  closingAmountLabel: string;
  transferSummaryLabel: string;
  pettyCashLabel: string;
  notes: string;
  onNotesChange: (nextValue: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export default function FinanceDailyClosingReviewModal({
  open,
  decision,
  loading,
  closingDateLabel,
  savedByName,
  closingAmountLabel,
  transferSummaryLabel,
  pettyCashLabel,
  notes,
  onNotesChange,
  onClose,
  onSubmit
}: FinanceDailyClosingReviewModalProps) {
  return (
    <Modal
      open={open}
      title={decision === 'APPROVE' ? 'Approve Daily Closing Receipt' : 'Send Daily Closing Back'}
      confirmLoading={loading}
      okText={decision === 'APPROVE' ? 'Approve Receipt' : 'Send Back'}
      onCancel={onClose}
      onOk={onSubmit}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Descriptions bordered size="small" column={1}>
          <Descriptions.Item label="Date">{closingDateLabel}</Descriptions.Item>
          <Descriptions.Item label="Saved By">{savedByName || '-'}</Descriptions.Item>
          <Descriptions.Item label="Closing Amount">{closingAmountLabel}</Descriptions.Item>
          <Descriptions.Item label="MMM / MHM / Cash Admin">{transferSummaryLabel}</Descriptions.Item>
          <Descriptions.Item label="Petty Cash">{pettyCashLabel}</Descriptions.Item>
        </Descriptions>
        <Input.TextArea
          rows={4}
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          placeholder={decision === 'APPROVE' ? 'Optional note for receipt / handover confirmation' : 'Reason for revision is required'}
        />
      </Space>
    </Modal>
  );
}
