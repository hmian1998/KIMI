import { Alert, Col, Form, Input, InputNumber, Modal, Row, Select, message } from 'antd';
import type { FormInstance } from 'antd';
import { CUSTOMER_PHONE_MESSAGE, CUSTOMER_PHONE_REGEX, formatCustomerPhoneInput } from '../../utils/customer';
import { CNIC_MESSAGE, CNIC_REGEX, formatCnicInput } from '../../utils/cnic';
import { toUppercaseValue } from '../../utils/text';

interface SelectOption {
  value?: string;
  label: string;
  disabled?: boolean;
  options?: Array<{ value: string; label: string; disabled?: boolean }>;
}

interface Props {
  open: boolean;
  form: FormInstance;
  confirmLoading: boolean;
  error: string | null;
  lookupLoading: boolean;
  lookupOptions: SelectOption[];
  serviceTypeOptions: SelectOption[];
  vehicleModelOptions: SelectOption[];
  requiresCnic: boolean;
  onSubmit: (values: any) => void | Promise<void>;
  onCancel: () => void;
  onLookupSearch: (keyword: string) => void | Promise<void>;
  onLookupChange: (value?: string) => void;
  onVehicleIdentityChange: () => void;
}

export default function ServiceQuickJobCardModal({
  open,
  form,
  confirmLoading,
  error,
  lookupLoading,
  lookupOptions,
  serviceTypeOptions,
  vehicleModelOptions,
  requiresCnic,
  onSubmit,
  onCancel,
  onLookupSearch,
  onLookupChange,
  onVehicleIdentityChange
}: Props) {
  return (
    <Modal
      open={open}
      title="Create Job Card (Quick)"
      width={920}
      okText="Create Job Card"
      confirmLoading={confirmLoading}
      onOk={() => form.submit()}
      onCancel={onCancel}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={onSubmit}
        onFinishFailed={({ errorFields }) => {
          const firstError = errorFields[0]?.errors?.[0];
          message.error(firstError || 'Please fill the required fields');
        }}
        onValuesChange={(changedValues) => {
          if ('vehicleChassisNo' in changedValues || 'vehicleEngineNo' in changedValues) {
            onVehicleIdentityChange();
          }
        }}
      >
        {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}

        <Form.Item name="customerId" hidden>
          <Input />
        </Form.Item>

        <Row gutter={12}>
          <Col span={16}>
            <Form.Item
              name="lookupJobId"
              label="Find Existing Customer / Vehicle (Reg, Chassis, Engine, Name)"
              tooltip="Optional: search previous jobs to auto-fill customer and vehicle details."
            >
              <Select
                showSearch
                allowClear
                filterOption={false}
                optionFilterProp="label"
                loading={lookupLoading}
                onSearch={onLookupSearch}
                onChange={(value) => onLookupChange(value ? String(value) : undefined)}
                options={lookupOptions}
              />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item name="serviceTypeId" label="Service Type">
              <Select showSearch allowClear optionFilterProp="label" options={serviceTypeOptions} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="vehicleRegistrationNo"
              label="Reg No."
              rules={[{ required: true, message: 'Reg No. is required' }]}
            >
              <Input
                placeholder="LEA-1234"
                onChange={(event) => {
                  form.setFieldsValue({
                    vehicleRegistrationNo: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="vehicleModel"
              label="Vehicle Model"
              rules={[{ required: true, message: 'Vehicle Model is required' }]}
            >
              <Select showSearch optionFilterProp="label" options={vehicleModelOptions} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="customerName"
              label="Cust Name"
              rules={[{ required: true, message: 'Customer Name is required' }]}
            >
              <Input
                placeholder="Customer full name"
                onChange={(event) => {
                  form.setFieldsValue({
                    customerName: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="customerPhone"
              label="Contact Number"
              rules={[
                { required: true, message: 'Contact Number is required' },
                { pattern: CUSTOMER_PHONE_REGEX, message: CUSTOMER_PHONE_MESSAGE }
              ]}
            >
              <Input
                maxLength={12}
                placeholder="0301-2345678"
                onChange={(event) => {
                  form.setFieldsValue({
                    customerPhone: formatCustomerPhoneInput(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="customerCnic"
              label="Customer CNIC"
              rules={
                requiresCnic
                  ? [
                      { required: true, message: 'CNIC is required for Free Service' },
                      { pattern: CNIC_REGEX, message: CNIC_MESSAGE }
                    ]
                  : [{ pattern: CNIC_REGEX, message: CNIC_MESSAGE }]
              }
            >
              <Input
                maxLength={15}
                placeholder="00000-0000000-0"
                onChange={(event) => {
                  form.setFieldsValue({
                    customerCnic: formatCnicInput(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={8}>
            <Form.Item
              name="vehicleChassisNo"
              label="Chassis Number"
              rules={[{ required: true, message: 'Chassis Number is required' }]}
            >
              <Input
                onChange={(event) => {
                  form.setFieldsValue({
                    vehicleChassisNo: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item
              name="vehicleEngineNo"
              label="Engine Number"
              rules={[{ required: true, message: 'Engine Number is required' }]}
            >
              <Input
                onChange={(event) => {
                  form.setFieldsValue({
                    vehicleEngineNo: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col span={8}>
            <Form.Item
              name="odometerKm"
              label="Odometer KM"
              rules={[{ required: true, message: 'Odometer KM is required' }]}
            >
              <InputNumber min={0} style={{ width: '100%' }} />
            </Form.Item>
          </Col>
        </Row>

        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="vehicleMake" label="Vehicle Make">
              <Input
                placeholder="Honda"
                onChange={(event) => {
                  form.setFieldsValue({
                    vehicleMake: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="customerNotes"
              label="Customer Notes"
              rules={[{ required: true, message: 'Customer Notes are required' }]}
            >
              <Input
                placeholder="Complaint / required work..."
                onChange={(event) => {
                  form.setFieldsValue({
                    customerNotes: toUppercaseValue(event.target.value)
                  });
                }}
              />
            </Form.Item>
          </Col>
        </Row>
      </Form>
    </Modal>
  );
}
