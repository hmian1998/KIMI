import {
  Alert,
  Card,
  Checkbox,
  Descriptions,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';

type ServiceBillPaymentMethod = 'CASH' | 'CARD' | 'ONLINE_TRANSFER';

interface BillingReviewRow {
  id: string;
  type: 'PART' | 'SERVICE';
  code: string;
  item: string;
  warranty: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

interface Option {
  value: string;
  label: string;
}

interface Props {
  open: boolean;
  title: string;
  confirmLoading: boolean;
  confirmDisabled: boolean;
  jobNo: string;
  jobStatus: string;
  regNumber: string;
  chassisEngine: string;
  vehicleModelLabel: string;
  serviceTotal: number;
  partsTotal: number;
  campaignDiscount: number;
  grandTotal: number;
  issuedLinesCount: number;
  activeCampaignLabel: string | null;
  activeCampaignCapAmount: number | null;
  campaignOptions: Option[];
  selectedCampaignId: string | null;
  paymentMethod: ServiceBillPaymentMethod | null;
  rows: BillingReviewRow[];
  confirmed: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  onCampaignChange: (value: string | null) => void;
  onPaymentMethodChange: (value: ServiceBillPaymentMethod) => void;
  onConfirmedChange: (checked: boolean) => void;
}

export default function ServiceBillingReviewModal({
  open,
  title,
  confirmLoading,
  confirmDisabled,
  jobNo,
  jobStatus,
  regNumber,
  chassisEngine,
  vehicleModelLabel,
  serviceTotal,
  partsTotal,
  campaignDiscount,
  grandTotal,
  issuedLinesCount,
  activeCampaignLabel,
  activeCampaignCapAmount,
  campaignOptions,
  selectedCampaignId,
  paymentMethod,
  rows,
  confirmed,
  onCancel,
  onConfirm,
  onCampaignChange,
  onPaymentMethodChange,
  onConfirmedChange
}: Props) {
  const capExceedsDiscount =
    activeCampaignCapAmount != null &&
    campaignDiscount > 0 &&
    activeCampaignCapAmount > campaignDiscount;
  const isCapped =
    activeCampaignCapAmount != null &&
    campaignDiscount > 0 &&
    campaignDiscount >= activeCampaignCapAmount;

  return (
    <Modal
      open={open}
      title={title}
      width={980}
      okText="Confirm Save & Print"
      confirmLoading={confirmLoading}
      okButtonProps={{ disabled: confirmDisabled }}
      onOk={onConfirm}
      onCancel={onCancel}
      destroyOnHidden
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        <Alert
          type="info"
          showIcon
          message={`Please review ${jobNo} before final billing.`}
          description="Check the parts issued and service work once, then choose how payment was collected. Billing and printing will happen only after this confirmation."
        />
        <Descriptions bordered size="small" column={2}>
          <Descriptions.Item label="Reg Number">{regNumber}</Descriptions.Item>
          <Descriptions.Item label="Status">{jobStatus}</Descriptions.Item>
          <Descriptions.Item label="Chassis / Engine">{chassisEngine}</Descriptions.Item>
          <Descriptions.Item label="Vehicle Model">{vehicleModelLabel}</Descriptions.Item>
          <Descriptions.Item label="Service Total">{serviceTotal.toFixed(2)}</Descriptions.Item>
          <Descriptions.Item label="Parts Total">{partsTotal.toFixed(2)}</Descriptions.Item>
          {campaignDiscount > 0 ? (
            <Descriptions.Item label="Campaign Discount">
              <Typography.Text type="danger">-{campaignDiscount.toFixed(2)}</Typography.Text>
            </Descriptions.Item>
          ) : null}
          <Descriptions.Item label="Grand Total">
            <Typography.Text strong>{grandTotal.toFixed(2)}</Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="Issued Lines">{issuedLinesCount}</Descriptions.Item>
        </Descriptions>
        <Card
          size="small"
          title="Campaign / Discount"
          extra={activeCampaignLabel ? <Tag color="volcano">{activeCampaignLabel}</Tag> : null}
        >
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              Optional: Apply an active campaign to this bill for a discount. Leave blank for no discount.
            </Typography.Text>
            <Select
              allowClear
              style={{ width: '100%' }}
              placeholder="No campaign — full price"
              value={selectedCampaignId ?? undefined}
              options={campaignOptions}
              onChange={(value) => onCampaignChange(value ?? null)}
            />
            {activeCampaignLabel && campaignDiscount > 0 ? (
              <>
                <Alert
                  type="success"
                  showIcon
                  message={`Campaign discount: -${campaignDiscount.toFixed(2)}${isCapped && activeCampaignCapAmount != null ? ` (capped at ${activeCampaignCapAmount.toFixed(2)})` : ''}`}
                  description={`Discounted total: ${grandTotal.toFixed(2)}`}
                />
                {capExceedsDiscount && activeCampaignCapAmount != null ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={`Cap (${activeCampaignCapAmount.toFixed(2)}) exceeds this bill's discount (${campaignDiscount.toFixed(2)}) — cap is not applied on this bill.`}
                  />
                ) : null}
              </>
            ) : null}
          </Space>
        </Card>
        {grandTotal > 0 ? (
          <Card size="small" title="Payment Closing">
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Typography.Text type="secondary">
                Select the payment channel used for this service bill so it is counted correctly in daily income closing.
              </Typography.Text>
              <Select<ServiceBillPaymentMethod>
                placeholder="Select payment method"
                value={paymentMethod ?? undefined}
                onChange={onPaymentMethodChange}
                options={[
                  { value: 'CASH', label: 'Cash' },
                  { value: 'CARD', label: 'Card' },
                  { value: 'ONLINE_TRANSFER', label: 'Online Transfer' }
                ]}
              />
            </Space>
          </Card>
        ) : null}
        <Table<BillingReviewRow>
          size="small"
          pagination={false}
          rowKey="id"
          tableLayout="fixed"
          scroll={{ y: 360 }}
          dataSource={rows}
          columns={[
            {
              title: 'Type',
              dataIndex: 'type',
              width: 90,
              render: (value) => (value === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>)
            },
            { title: 'Code', dataIndex: 'code', width: 110 },
            {
              title: 'Item',
              dataIndex: 'item',
              render: (value: string) => <Typography.Text ellipsis={{ tooltip: value }}>{value}</Typography.Text>
            },
            {
              title: 'Warranty',
              dataIndex: 'warranty',
              width: 150,
              render: (value: string) => <Typography.Text ellipsis={{ tooltip: value }}>{value}</Typography.Text>
            },
            {
              title: 'Unit Price',
              dataIndex: 'unitPrice',
              width: 120,
              align: 'right',
              render: (value: number) => value.toFixed(2)
            },
            {
              title: 'Qty',
              dataIndex: 'quantity',
              width: 90,
              align: 'right',
              render: (value: number) => value.toFixed(2)
            },
            {
              title: 'Line Total',
              dataIndex: 'lineTotal',
              width: 120,
              align: 'right',
              render: (value: number) => value.toFixed(2)
            }
          ]}
          summary={() => (
            <Table.Summary.Row>
              <Table.Summary.Cell index={0} colSpan={6}>
                <Typography.Text strong>Final Bill Summary</Typography.Text>
              </Table.Summary.Cell>
              <Table.Summary.Cell index={6} align="right">
                <Typography.Text strong>{grandTotal.toFixed(2)}</Typography.Text>
              </Table.Summary.Cell>
            </Table.Summary.Row>
          )}
        />
        <Checkbox checked={confirmed} onChange={(event) => onConfirmedChange(event.target.checked)}>
          I have checked the parts and work done. Save and print this bill now.
        </Checkbox>
      </Space>
    </Modal>
  );
}
