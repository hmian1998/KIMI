import { Alert, Checkbox, Input, Modal, Space } from 'antd';

interface Props {
  open: boolean;
  jobNo?: string | null;
  reason: string;
  confirmed: boolean;
  confirmLoading: boolean;
  onReasonChange: (value: string) => void;
  onConfirmedChange: (value: boolean) => void;
  onSubmit: () => void;
  onCancel: () => void;
}

export default function ServiceNillInvoiceModal({
  open,
  jobNo,
  reason,
  confirmed,
  confirmLoading,
  onReasonChange,
  onConfirmedChange,
  onSubmit,
  onCancel
}: Props) {
  return (
    <Modal
      open={open}
      title={jobNo ? `Generate Nill Bill - ${jobNo}` : 'Generate Nill Bill'}
      okText="Confirm Nill & Print"
      confirmLoading={confirmLoading}
      onOk={onSubmit}
      onCancel={onCancel}
      cancelButtonProps={{ disabled: confirmLoading }}
      destroyOnHidden
    >
      {jobNo ? (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Alert
            type="warning"
            showIcon
            message="No part/service line found for this job."
            description="Use Nill bill only when inspection is done and truly nothing was done."
          />
          <Input.TextArea
            rows={3}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
            placeholder="Optional reason (e.g., customer left / no work required)"
          />
          <Checkbox checked={confirmed} onChange={(event) => onConfirmedChange(event.target.checked)}>
            I confirm nothing was done on this job.
          </Checkbox>
        </Space>
      ) : null}
    </Modal>
  );
}
