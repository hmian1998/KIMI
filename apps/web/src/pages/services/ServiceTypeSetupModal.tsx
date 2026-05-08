import { Alert, Button, Card, Form, Input, InputNumber, Modal } from 'antd';
import type { FormInstance } from 'antd/es/form';

interface ServiceTypeSetupValues {
  name: string;
  basePrice: number;
  description?: string;
}

interface ServiceTypeSetupModalProps {
  open: boolean;
  form: FormInstance<ServiceTypeSetupValues>;
  onSubmit: (values: ServiceTypeSetupValues) => Promise<void> | void;
  onCancel: () => void;
}

export default function ServiceTypeSetupModal({ open, form, onSubmit, onCancel }: ServiceTypeSetupModalProps) {
  return (
    <Modal
      open={open}
      title="Service Type Setup"
      footer={null}
      onCancel={onCancel}
      width={920}
      className="services-type-modal"
      destroyOnHidden
    >
      <Form form={form} layout="vertical" className="services-type-form" onFinish={onSubmit}>
        <div className="services-type-layout">
          <Card size="small" title="Type Basics" className="services-type-panel">
            <Form.Item name="name" label="Type Name" rules={[{ required: true }]}>
              <Input />
            </Form.Item>
            <Form.Item name="basePrice" label="Base Price" rules={[{ required: true }]} style={{ marginBottom: 0 }}>
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Card>
          <Card size="small" title="Description & Usage" className="services-type-panel">
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message="Service type master"
              description="Use a clear name and base price. This is the setup your teams will keep selecting during booking and workshop billing."
            />
            <Form.Item name="description" label="Description" style={{ marginBottom: 0 }}>
              <Input.TextArea rows={5} />
            </Form.Item>
          </Card>
        </div>
        <div className="services-type-submit">
          <Button htmlType="submit" type="primary">
            Save Type
          </Button>
        </div>
      </Form>
    </Modal>
  );
}
