import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd';
import type { FormInstance } from 'antd';
import { formatVehicleModelValue, isDiscontinuedVehicleModel } from '../../constants/vehicleModels';

interface Part {
  id: string;
  code: string;
  name: string;
  salePrice?: number | string;
  shelf?: string | null;
  stockQuantity?: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  applicableModels?: string[];
}

interface PdSaleItem {
  itemType: 'PART' | 'LABOUR';
  partId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discount: number;
}

interface QuickSaleCustomerOption {
  value: string;
  label: string;
}

interface QuickSalePartOption {
  value: string;
  label: string;
  searchText?: string;
  part?: Part;
}

interface Props {
  open: boolean;
  submitting: boolean;
  items: PdSaleItem[];
  parts: Part[];
  selectedPartId: string | null;
  quickSaleForm: FormInstance;
  quickSalePartForm: FormInstance;
  quickSaleLabourForm: FormInstance;
  customerOptions: QuickSaleCustomerOption[];
  partOptions: QuickSalePartOption[];
  onClose: () => void;
  onSubmit: (values: { customerId?: string; paidTotal?: number; discountTotal?: number; taxTotal?: number }) => void;
  onAddPart: () => void;
  onAddLabour: () => void;
  onSelectPart: (partId: string) => void;
  onRemoveItem: (index: number) => void;
}

export default function ServicePartsDeskQuickSaleModal({
  open,
  submitting,
  items,
  parts,
  selectedPartId,
  quickSaleForm,
  quickSalePartForm,
  quickSaleLabourForm,
  customerOptions,
  partOptions,
  onClose,
  onSubmit,
  onAddPart,
  onAddLabour,
  onSelectPart,
  onRemoveItem
}: Props) {
  const selectedPart = selectedPartId ? parts.find((part) => part.id === selectedPartId) ?? null : null;
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice - item.discount, 0);

  return (
    <Modal
      open={open}
      title="Quick Sale — Parts Desk"
      width={680}
      onCancel={onClose}
      footer={null}
      destroyOnHidden
    >
      <Form form={quickSaleForm} layout="vertical" onFinish={(values) => onSubmit(values)}>
        <Form.Item name="customerId" label="Customer (optional)">
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder="Walk-in / No customer"
            options={customerOptions}
          />
        </Form.Item>

        <Card size="small" title="Add Part" style={{ marginBottom: 12 }}>
          <Form form={quickSalePartForm} layout="vertical">
            <Form.Item name="partId" label="Part" rules={[{ required: true, message: 'Select a part' }]}>
              <Select
                showSearch
                placeholder="Search by code, name or model…"
                filterOption={(input, option) => {
                  const text = (option as { searchText?: string })?.searchText ?? String(option?.label ?? '');
                  return text.toLowerCase().includes(input.toLowerCase());
                }}
                options={partOptions}
                optionRender={(option) => {
                  const part = (option.data as { part?: Part })?.part;
                  if (!part) return option.label;
                  const available = Number(part.availableQuantity ?? part.stockQuantity ?? 0) - Number(part.reservedQuantity ?? 0);
                  const models = part.applicableModels ?? [];
                  return (
                    <div className="pd-part-option">
                      <div className="pd-part-option__main">
                        <span className="pd-part-option__code">{part.code}</span>
                        <span className="pd-part-option__name">{part.name}</span>
                        <span className="pd-part-option__models">
                          {models.length > 0 ? (
                            models.map((model) => (
                              <span
                                key={model}
                                className={`pd-part-option__model-badge${isDiscontinuedVehicleModel(model) ? ' pd-part-option__model-badge--discontinued' : ''}`}
                              >
                                {formatVehicleModelValue(model)}
                              </span>
                            ))
                          ) : (
                            <span className="pd-part-option__model-badge">ALL MODELS</span>
                          )}
                        </span>
                      </div>
                      <div className="pd-part-option__side">
                        <span
                          className={`pd-part-option__stockline${Number(part.stockQuantity ?? 0) <= 0 ? ' pd-part-option__stockline--zero' : ''}`}
                        >
                          Stock {Number(part.stockQuantity ?? 0)}
                        </span>
                        <span className="pd-part-option__stocksub">Avl {available}</span>
                        {part.shelf ? <span className="pd-part-option__shelf">Shelf {part.shelf}</span> : null}
                      </div>
                      <div className="pd-part-option__meta">
                        <span className="pd-part-option__pill pd-part-option__pill--price">
                          Retail {Number(part.salePrice ?? 0).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  );
                }}
                popupClassName="pd-part-select-dropdown"
                popupMatchSelectWidth={560}
                listHeight={380}
                onChange={(value) => onSelectPart(String(value))}
              />
            </Form.Item>
            {selectedPart ? (
              <div className="pd-part-selected-card">
                <div className="pd-part-selected-card__title">
                  {selectedPart.code} — {selectedPart.name}
                </div>
                <div className="pd-part-selected-card__pills">
                  <span className="pd-part-option__pill pd-part-option__pill--stock">
                    Available {Number(selectedPart.availableQuantity ?? selectedPart.stockQuantity ?? 0) - Number(selectedPart.reservedQuantity ?? 0)}
                  </span>
                  <span className="pd-part-option__pill">On Hand {Number(selectedPart.stockQuantity ?? 0)}</span>
                  <span className="pd-part-option__pill pd-part-option__pill--price">
                    Retail {Number(selectedPart.salePrice ?? 0).toFixed(2)}
                  </span>
                  {(selectedPart.applicableModels ?? []).map((model) => (
                    <span key={model} className="pd-part-option__pill pd-part-option__pill--model">
                      {model}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
            <Space style={{ display: 'flex' }}>
              <Form.Item name="quantity" label="Qty" initialValue={1} style={{ flex: 1 }}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="unitPrice" label="Unit Price" style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="discount" label="Discount" initialValue={0} style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
            <Button onClick={onAddPart}>Add Part</Button>
          </Form>
        </Card>

        <Card size="small" title="Add Quick Labour" style={{ marginBottom: 12 }}>
          <Form form={quickSaleLabourForm} layout="vertical">
            <Form.Item name="labourDescription" label="Description" rules={[{ required: true, message: 'Enter description' }]}>
              <Input placeholder="e.g. Labour charge, oil change, repair" />
            </Form.Item>
            <Space style={{ display: 'flex' }}>
              <Form.Item name="labourQty" label="Qty" initialValue={1} style={{ flex: 1 }}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="labourUnitPrice"
                label="Unit Price"
                rules={[{ required: true, message: 'Enter price' }]}
                style={{ flex: 1 }}
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item name="labourDiscount" label="Discount" initialValue={0} style={{ flex: 1 }}>
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
            <Button onClick={onAddLabour}>Add Labour</Button>
          </Form>
        </Card>

        {items.length > 0 ? (
          <Table
            rowKey={(_, index) => String(index)}
            size="small"
            pagination={false}
            style={{ marginBottom: 12 }}
            dataSource={items}
            columns={[
              {
                title: 'Type',
                dataIndex: 'itemType',
                width: 70,
                render: (value: string) => <Tag color={value === 'LABOUR' ? 'purple' : 'blue'}>{value === 'LABOUR' ? 'Labour' : 'Part'}</Tag>
              },
              { title: 'Description', dataIndex: 'description' },
              { title: 'Qty', dataIndex: 'quantity', width: 60 },
              { title: 'Price', dataIndex: 'unitPrice', width: 80, render: (value: number) => value.toFixed(2) },
              { title: 'Disc', dataIndex: 'discount', width: 70, render: (value: number) => value.toFixed(2) },
              {
                title: '',
                width: 60,
                render: (_value, _row, index) => (
                  <Button size="small" danger onClick={() => onRemoveItem(index)}>
                    ✕
                  </Button>
                )
              }
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={5}>
                  <Typography.Text strong>Subtotal: {subtotal.toFixed(2)}</Typography.Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1} />
              </Table.Summary.Row>
            )}
          />
        ) : (
          <Alert type="info" showIcon message="No items added yet. Add parts or labour above." style={{ marginBottom: 12 }} />
        )}

        <Form.Item name="discountTotal" label="Invoice Discount" initialValue={0}>
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item name="taxTotal" label="Tax" initialValue={0}>
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <Form.Item
          name="paidTotal"
          label="Paid Amount"
          rules={[{ required: true, message: 'Enter paid amount' }]}
          initialValue={subtotal}
        >
          <InputNumber min={0} style={{ width: '100%' }} />
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={submitting} disabled={items.length === 0}>
          Create Invoice & Print
        </Button>
      </Form>
    </Modal>
  );
}
