import { Form, Modal, Select } from 'antd';
import type { FormInstance } from 'antd';

interface SelectOption {
  value: string;
  label: string;
}

interface Props {
  open: boolean;
  title: string;
  form: FormInstance;
  confirmLoading: boolean;
  jobOptions: SelectOption[];
  onSubmit: () => void;
  onCancel: () => void;
}

export default function ServicePlatformJobAssignModal({
  open,
  title,
  form,
  confirmLoading,
  jobOptions,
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
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        <Form.Item
          name="jobId"
          label="Open Job Card"
          rules={[{ required: true, message: 'Select a job card to assign' }]}
        >
          <Select showSearch optionFilterProp="label" options={jobOptions} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
