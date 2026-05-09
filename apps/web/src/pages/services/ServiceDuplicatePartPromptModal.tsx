import { Button, Modal, Space, Typography } from 'antd';

interface DuplicatePartPrompt {
  partLabel: string;
  existingQty?: number;
  newQty: number;
}

interface ServiceDuplicatePartPromptModalProps {
  open: boolean;
  prompt: DuplicatePartPrompt | null;
  onResolve: (decision: boolean) => void;
}

export default function ServiceDuplicatePartPromptModal({
  open,
  prompt,
  onResolve
}: ServiceDuplicatePartPromptModalProps) {
  return (
    <Modal
      open={open}
      title="Part Already Added"
      closable={false}
      maskClosable={false}
      keyboard={false}
      onCancel={() => onResolve(false)}
      zIndex={2400}
      footer={[
        <Button key="no" onClick={() => onResolve(false)}>
          No
        </Button>,
        <Button key="yes" type="primary" onClick={() => onResolve(true)}>
          Yes
        </Button>
      ]}
    >
      {prompt ? (
        <Space direction="vertical" size={4}>
          <Typography.Text strong>{prompt.partLabel}</Typography.Text>
          <Typography.Text type="secondary">
            {typeof prompt.existingQty === 'number'
              ? `Current Qty: ${prompt.existingQty.toFixed(2)} | New Qty: ${prompt.newQty.toFixed(2)}`
              : `New Qty: ${prompt.newQty.toFixed(2)}`}
          </Typography.Text>
          <Typography.Text>Add More?</Typography.Text>
        </Space>
      ) : null}
    </Modal>
  );
}
