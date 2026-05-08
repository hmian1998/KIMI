import { Alert, Input, Modal, Space } from 'antd';

interface FinanceVoucherCancellationRequestModalProps {
  open: boolean;
  voucherNo: string;
  loading: boolean;
  reason: string;
  onReasonChange: (nextValue: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export default function FinanceVoucherCancellationRequestModal({
  open,
  voucherNo,
  loading,
  reason,
  onReasonChange,
  onClose,
  onSubmit
}: FinanceVoucherCancellationRequestModalProps) {
  return (
    <Modal
      open={open}
      title={voucherNo ? `Request Voucher Cancellation - ${voucherNo}` : 'Request Voucher Cancellation'}
      okText="Submit Request"
      confirmLoading={loading}
      onCancel={onClose}
      onOk={onSubmit}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert
          type="warning"
          showIcon
          message="Voucher cancellation is approval-based"
          description="The original voucher stays in history and System Admin must approve the cancellation before balances are reversed."
        />
        <Input.TextArea
          rows={4}
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          placeholder="Reason for voucher cancellation"
        />
      </Space>
    </Modal>
  );
}
