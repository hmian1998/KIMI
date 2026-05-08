import { Col, Form, Input, InputNumber, Modal, Row, Select, type FormInstance } from 'antd';

interface ServiceCampaignEditorModalProps {
  open: boolean;
  editingCampaignName?: string | null;
  submitting: boolean;
  form: FormInstance;
  serviceTypeOptions: Array<{ value: string; label: string }>;
  onClose: () => void;
  onSubmit: () => void;
}

export default function ServiceCampaignEditorModal({
  open,
  editingCampaignName,
  submitting,
  form,
  serviceTypeOptions,
  onClose,
  onSubmit
}: ServiceCampaignEditorModalProps) {
  return (
    <Modal
      open={open}
      title={editingCampaignName ? `Edit Campaign — ${editingCampaignName}` : 'New Campaign'}
      okText={editingCampaignName ? 'Save Changes' : 'Create Campaign'}
      confirmLoading={submitting}
      onOk={onSubmit}
      onCancel={onClose}
      width={600}
    >
      <Form form={form} layout="vertical" preserve={false}>
        <Form.Item name="name" label="Campaign Name" rules={[{ required: true, min: 2, max: 120, message: 'Name is required (2–120 chars)' }]}>
          <Input placeholder="e.g. Eid Discount, Summer Service Special" />
        </Form.Item>
        <Form.Item name="description" label="Description (optional)">
          <Input.TextArea rows={2} placeholder="Brief description shown to billing staff" />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="discountType" label="Discount Type" rules={[{ required: true, message: 'Select a discount type' }]}>
              <Select
                placeholder="Select type"
                options={[
                  { value: 'FLAT_PERCENT', label: 'Flat % off entire bill' },
                  { value: 'LABOUR_PERCENT', label: '% off labour only' },
                  { value: 'PARTS_PERCENT', label: '% off parts only' },
                  { value: 'FREE_SERVICE', label: '100% free labour (Free Service)' }
                ]}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="discountValue"
              label="Discount %"
              rules={[{ required: true, type: 'number', min: 0, max: 100, message: 'Enter 0–100' }]}
              tooltip="For Free Service type this is ignored (always 100%)"
            >
              <InputNumber min={0} max={100} step={5} style={{ width: '100%' }} addonAfter="%" />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="serviceTypeId" label="Limit to Service Type (optional)" tooltip="Leave blank to apply to all jobs">
          <Select allowClear placeholder="All service types" options={serviceTypeOptions} />
        </Form.Item>
        <Form.Item
          name="maxCapAmount"
          label="Maximum Discount Cap (optional)"
          tooltip="Total discount will be capped at this amount. Leave blank for no cap."
        >
          <InputNumber min={0} step={100} style={{ width: '100%' }} placeholder="e.g. 500 — leave blank for unlimited" addonBefore="PKR" />
        </Form.Item>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="startsAt" label="Starts At (optional)">
              <Input type="datetime-local" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="endsAt" label="Ends At (optional)">
              <Input type="datetime-local" />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
  );
}
