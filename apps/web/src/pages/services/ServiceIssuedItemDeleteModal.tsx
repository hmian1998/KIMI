import { Button, Input, Modal, Space, Typography } from 'antd';

type ServicePartFulfillmentStatus = 'REQUESTED' | 'GIVEN' | 'RETURN_PENDING';

interface DeleteIssuedItemPrompt {
  jobNo: string;
  itemType: 'PART' | 'LABOR';
  fulfillmentStatus?: ServicePartFulfillmentStatus;
  description: string;
  partCode?: string;
}

interface ServiceIssuedItemDeleteModalProps {
  open: boolean;
  prompt: DeleteIssuedItemPrompt | null;
  submitting: boolean;
  reason: string;
  onReasonChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ServiceIssuedItemDeleteModal({
  open,
  prompt,
  submitting,
  reason,
  onReasonChange,
  onCancel,
  onConfirm
}: ServiceIssuedItemDeleteModalProps) {
  return (
    <Modal
      open={open}
      title={
        prompt
          ? `${
              prompt.itemType === 'PART' && prompt.fulfillmentStatus === 'GIVEN'
                ? 'Send Part Return to Parts Desk'
                : `Delete ${prompt.itemType === 'PART' ? 'Part' : 'Service'}`
            } - ${prompt.jobNo}`
          : 'Delete Issued Entry'
      }
      zIndex={2410}
      okText={prompt?.itemType === 'PART' && prompt.fulfillmentStatus === 'GIVEN' ? 'Send to Parts Desk' : 'Delete'}
      okType="danger"
      confirmLoading={submitting}
      onOk={onConfirm}
      onCancel={onCancel}
      cancelButtonProps={{ disabled: submitting }}
      destroyOnHidden
    >
      {prompt ? (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text>
            {prompt.itemType === 'PART'
              ? prompt.fulfillmentStatus === 'GIVEN'
                ? 'This will send the part back to Parts Desk for return verification. Stock will be restored only after Parts Desk confirms the return.'
                : 'This will remove the requested part line before it is given to the platform.'
              : 'This will remove the service/labor line from the job bill.'}
          </Typography.Text>
          <Typography.Text strong>
            {prompt.itemType === 'PART' && prompt.partCode ? `${prompt.partCode} - ${prompt.description}` : prompt.description}
          </Typography.Text>
          {prompt.itemType === 'PART' && prompt.fulfillmentStatus === 'GIVEN' ? (
            <Input.TextArea
              rows={3}
              value={reason}
              placeholder="Reason for sending this part back to Parts Desk (minimum 5 characters)"
              onChange={(event) => onReasonChange(event.target.value)}
            />
          ) : null}
        </Space>
      ) : null}
    </Modal>
  );
}
