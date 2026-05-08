import { Alert, Col, Form, Input, InputNumber, Modal, Row, Typography, type FormInstance } from 'antd';

type ServicePartFulfillmentStatus = 'REQUESTED' | 'GIVEN' | 'RETURN_PENDING';

interface EditableIssuedItem {
  jobNo: string;
  itemType: 'PART' | 'LABOR';
  fulfillmentStatus?: ServicePartFulfillmentStatus;
  description: string;
  quantity: number;
  unitPrice: number;
  warrantySelected?: boolean;
  partCode?: string;
}

interface ServiceIssuedItemEditModalProps {
  open: boolean;
  item: EditableIssuedItem | null;
  form: FormInstance;
  submitting: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}

export default function ServiceIssuedItemEditModal({
  open,
  item,
  form,
  submitting,
  onSubmit,
  onCancel
}: ServiceIssuedItemEditModalProps) {
  return (
    <Modal
      open={open}
      title={item ? `Edit ${item.itemType} - ${item.jobNo}` : 'Edit Issued Entry'}
      okText="Save Changes"
      confirmLoading={submitting}
      onOk={onSubmit}
      onCancel={onCancel}
      destroyOnHidden
    >
      {item ? (
        <Form form={form} layout="vertical" preserve={false}>
          {item.itemType === 'LABOR' ? (
            <div style={{ marginBottom: 14, padding: '8px 12px', background: '#f5f5f5', borderRadius: 6, border: '1px solid #e0e0e0' }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Service Description
              </Typography.Text>
              <div>
                <Typography.Text strong>{item.description}</Typography.Text>
              </div>
            </div>
          ) : (
            <div style={{ marginBottom: 14, padding: '8px 12px', background: '#f5f5f5', borderRadius: 6, border: '1px solid #e0e0e0' }}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Part
              </Typography.Text>
              <div>
                <Typography.Text strong>
                  {item.partCode ? `${item.partCode} — ` : ''}
                  {item.description}
                </Typography.Text>
              </div>
            </div>
          )}

          {!item.warrantySelected ? (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 12 }}
              message={`Price limit: minimum ${(item.unitPrice * 0.95).toFixed(2)} (max 5% reduction from original ${item.unitPrice.toFixed(2)})`}
            />
          ) : null}

          <Row gutter={8}>
            <Col span={12}>
              <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                <InputNumber min={1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="unitPrice"
                label="Unit Price"
                rules={
                  item.warrantySelected
                    ? []
                    : [
                        { required: true, message: 'Please enter Unit Price' },
                        {
                          validator: async (_, value) => {
                            if (item.warrantySelected) {
                              return;
                            }
                            const min = item.unitPrice * 0.95;
                            if (Number(value) < min - 0.005) {
                              throw new Error(`Min allowed: ${min.toFixed(2)}`);
                            }
                          }
                        }
                      ]
                }
              >
                <InputNumber min={0} style={{ width: '100%' }} disabled={item.warrantySelected} />
              </Form.Item>
            </Col>
          </Row>

          {item.warrantySelected ? <Typography.Text type="secondary">Warranty line — unit price is always 0.</Typography.Text> : null}

          {item.itemType === 'PART' && item.fulfillmentStatus === 'GIVEN' ? (
            <>
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 10 }}
                message="This part has already been given to the technician. Only Parts section staff (Inventory Staff or higher) can edit it. A reason is mandatory."
              />
              <Form.Item
                name="reason"
                label="Reason for Edit"
                rules={[{ required: true, min: 5, message: 'Reason is required (minimum 5 characters)' }]}
              >
                <Input.TextArea rows={3} placeholder="Enter reason for editing this issued part…" />
              </Form.Item>
            </>
          ) : null}

          {item.itemType === 'PART' && item.fulfillmentStatus === 'REQUESTED' ? (
            <Alert
              type="info"
              showIcon
              style={{ marginTop: 8 }}
              message="This part has not been given yet — quantity and price can be adjusted freely."
            />
          ) : null}
        </Form>
      ) : null}
    </Modal>
  );
}
