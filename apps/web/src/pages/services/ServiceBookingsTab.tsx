import { Alert, Button, Card, Col, Form, Input, InputNumber, Row, Select, Table, Tag, Typography } from 'antd';
import type { FormInstance } from 'antd';
import dayjs from 'dayjs';
import { VEHICLE_MODEL_OPTIONS } from '../../constants/vehicleModels';

interface SelectOptionLite {
  value: string;
  label: string;
}

interface BookingCustomer {
  fullName: string;
  businessName?: string;
}

interface BookingRow {
  id: string;
  bookingNo: string;
  customer: BookingCustomer;
  serviceType: { name: string };
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  preferredDate: string;
  status: string;
  job?: { id: string; jobNo: string } | null;
}

interface ServiceBookingsTabProps {
  bookingCreateError: string | null;
  bookingForm: FormInstance;
  jobCardForm: FormInstance;
  customerOptions: SelectOptionLite[];
  serviceTypeOptions: SelectOptionLite[];
  bookingWithoutJobOptions: SelectOptionLite[];
  filteredBookings: BookingRow[];
  bookingsSearch: string;
  onBookingsSearchChange: (value: string) => void;
  loading: boolean;
  getCurrentDateTimeLocalValue: () => string;
  getTodayInputValue: () => string;
  onCreateBooking: (values: Record<string, unknown>) => void | Promise<void>;
  onCreateJobCard: (values: Record<string, unknown>) => void | Promise<void>;
  onJobCardValuesChange: (changedValues: Record<string, unknown>) => void;
  getServiceVehiclePrimaryIdentity: (row: BookingRow) => string;
  formatServiceVehicleLabel: (row: BookingRow) => string;
  onGenerateJobCardFromBooking: (row: BookingRow) => void | Promise<void>;
}

const VEHICLE_TYPE_OPTIONS = [
  { value: 'Motorcycle', label: 'Motorcycle' },
  { value: 'Scooter', label: 'Scooter' },
  { value: 'Car', label: 'Car' }
];

const FUEL_LEVEL_OPTIONS = [
  { value: 'Empty', label: 'Empty' },
  { value: 'Quarter', label: 'Quarter' },
  { value: 'Half', label: 'Half' },
  { value: 'Three Quarters', label: 'Three Quarters' },
  { value: 'Full', label: 'Full' }
];

export default function ServiceBookingsTab({
  bookingCreateError,
  bookingForm,
  jobCardForm,
  customerOptions,
  serviceTypeOptions,
  bookingWithoutJobOptions,
  filteredBookings,
  bookingsSearch,
  onBookingsSearchChange,
  loading,
  getCurrentDateTimeLocalValue,
  getTodayInputValue,
  onCreateBooking,
  onCreateJobCard,
  onJobCardValuesChange,
  getServiceVehiclePrimaryIdentity,
  formatServiceVehicleLabel,
  onGenerateJobCardFromBooking
}: ServiceBookingsTabProps) {
  return (
    <Row gutter={16}>
      <Col span={8}>
        <Card title="Create Service Booking">
          {bookingCreateError ? <Alert type="error" showIcon message={bookingCreateError} style={{ marginBottom: 12 }} /> : null}
          <Form
            form={bookingForm}
            layout="vertical"
            initialValues={{
              preferredDate: getCurrentDateTimeLocalValue(),
              source: 'ONLINE'
            }}
            onFinish={onCreateBooking}
          >
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
                  <Select showSearch optionFilterProp="label" options={customerOptions} />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="serviceTypeId" label="Service Type" rules={[{ required: true }]}>
                  <Select options={serviceTypeOptions} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="vehicleRegistrationNo" label="Vehicle Reg No">
                  <Input placeholder="LEA-1234" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="vehicleType" label="Vehicle Type">
                  <Select allowClear options={VEHICLE_TYPE_OPTIONS} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="vehicleMake" label="Make">
                  <Input placeholder="Honda" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="vehicleModel" label="Model">
                  <Select showSearch optionFilterProp="label" options={VEHICLE_MODEL_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="vehicleYear" label="Year">
                  <InputNumber min={1900} max={2100} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="vehicleChassisNo" label="Chassis No">
                  <Input />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="vehicleEngineNo" label="Engine No">
                  <Input />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="odometerKm" label="Odometer Km">
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="fuelLevel" label="Fuel Level">
                  <Select allowClear options={FUEL_LEVEL_OPTIONS} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="vehiclePurchaseDate" label="Date of Purchase">
                  <Input type="date" max={getTodayInputValue()} />
                </Form.Item>
              </Col>
            </Row>
            <Form.Item name="preferredDate" label="Preferred Date" rules={[{ required: true }]}>
              <Input type="datetime-local" min={getCurrentDateTimeLocalValue()} />
            </Form.Item>
            <Form.Item name="source" label="Source">
              <Select options={[{ value: 'ONLINE' }, { value: 'MANUAL' }]} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block>
              Create Booking
            </Button>
          </Form>
        </Card>
      </Col>

      <Col span={16}>
        <Card title="Create Job Card (Customer Side)" style={{ marginBottom: 16 }}>
          <Form form={jobCardForm} layout="vertical" onFinish={onCreateJobCard} onValuesChange={onJobCardValuesChange}>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="bookingId" label="Booking (Optional)">
                  <Select allowClear options={bookingWithoutJobOptions} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
                  <Select showSearch optionFilterProp="label" options={customerOptions} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="serviceTypeId" label="Service Type">
                  <Select allowClear options={serviceTypeOptions} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="customerNotes" label="Customer Notes">
                  <Input />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="internalNotes" label="Internal Notes">
                  <Input />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="vehicleRegistrationNo" label="Vehicle Reg No">
                  <Input placeholder="LEA-1234" />
                </Form.Item>
              </Col>
              <Col span={12}>
                <Form.Item name="vehicleType" label="Vehicle Type">
                  <Select allowClear options={VEHICLE_TYPE_OPTIONS} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={8}>
                <Form.Item name="vehicleMake" label="Make">
                  <Input placeholder="Honda" />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="vehicleModel" label="Model">
                  <Select showSearch optionFilterProp="label" options={VEHICLE_MODEL_OPTIONS} />
                </Form.Item>
              </Col>
              <Col span={8}>
                <Form.Item name="vehicleYear" label="Year">
                  <InputNumber min={1900} max={2100} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={6}>
                <Form.Item name="vehicleChassisNo" label="Chassis No">
                  <Input />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="vehicleEngineNo" label="Engine No">
                  <Input />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="odometerKm" label="Odometer Km">
                  <InputNumber min={0} style={{ width: '100%' }} />
                </Form.Item>
              </Col>
              <Col span={6}>
                <Form.Item name="fuelLevel" label="Fuel Level">
                  <Select allowClear options={FUEL_LEVEL_OPTIONS} />
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col span={12}>
                <Form.Item name="vehiclePurchaseDate" label="Date of Purchase">
                  <Input type="date" max={getTodayInputValue()} />
                </Form.Item>
              </Col>
            </Row>
            <Button htmlType="submit" type="primary">
              Generate Job Card
            </Button>
          </Form>
        </Card>

        <Card
          title="Service Bookings"
          extra={
            <Input.Search
              allowClear
              placeholder="Search booking, reg, chassis, engine..."
              value={bookingsSearch}
              onChange={(event) => onBookingsSearchChange(event.target.value)}
              style={{ width: 340 }}
            />
          }
        >
          <Table
            loading={loading}
            rowKey="id"
            dataSource={filteredBookings}
            tableLayout="fixed"
            scroll={{ y: 420 }}
            pagination={{ pageSize: 7 }}
            columns={[
              { title: 'Booking', dataIndex: 'bookingNo', width: 130 },
              {
                title: 'Reg Number',
                width: 150,
                render: (_: unknown, row: BookingRow) => getServiceVehiclePrimaryIdentity(row)
              },
              {
                title: 'Service',
                width: 150,
                render: (_: unknown, row: BookingRow) => (
                  <Typography.Text ellipsis={{ tooltip: row.serviceType.name }}>{row.serviceType.name}</Typography.Text>
                )
              },
              {
                title: 'Vehicle',
                render: (_: unknown, row: BookingRow) => {
                  const label = row.vehicleRegistrationNo ? formatServiceVehicleLabel(row) : 'N/A';
                  return <Typography.Text ellipsis={{ tooltip: label }}>{label}</Typography.Text>;
                }
              },
              { title: 'Date', width: 150, render: (_: unknown, row: BookingRow) => dayjs(row.preferredDate).format('YYYY-MM-DD HH:mm') },
              { title: 'Status', dataIndex: 'status', width: 110 },
              {
                title: 'Job Card',
                width: 145,
                render: (_: unknown, row: BookingRow) =>
                  row.job ? (
                    <Tag color="green">{row.job.jobNo}</Tag>
                  ) : (
                    <Button size="small" onClick={() => void onGenerateJobCardFromBooking(row)}>
                      Generate Job Card
                    </Button>
                  )
              }
            ]}
          />
        </Card>
      </Col>
    </Row>
  );
}
