import { Alert, Button, Card, Form, Input, Space, Typography, message } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { toUppercaseValue } from '../utils/text';

interface ComplaintContext {
  trackingCode: string;
  sourceType?: string | null;
  documentRef?: string | null;
  departmentLabel: string;
  customerLabel?: string | null;
  amount?: number | null;
  shop: {
    id: string;
    code: string;
    name: string;
  };
}

export function ComplaintsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [lookupForm] = Form.useForm();
  const [complaintForm] = Form.useForm();
  const [context, setContext] = useState<ComplaintContext | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);

  const trackingCode = useMemo(() => searchParams.get('trackingCode')?.trim() ?? '', [searchParams]);

  const loadContext = async (nextTrackingCode: string) => {
    if (!nextTrackingCode) {
      setContext(null);
      return;
    }

    try {
      setLookupLoading(true);
      const response = await api.get<ComplaintContext>('/complaints/public/context', {
        params: { trackingCode: nextTrackingCode }
      });
      setContext(response.data);
      setFeedback(null);
      lookupForm.setFieldsValue({ trackingCode: nextTrackingCode });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Tracking record not found');
      setContext(null);
      setFeedback({ type: 'error', message: detail });
    } finally {
      setLookupLoading(false);
    }
  };

  useEffect(() => {
    lookupForm.setFieldsValue({ trackingCode });
    void loadContext(trackingCode);
  }, [trackingCode, lookupForm]);

  useEffect(() => {
    if (context) {
      complaintForm.setFieldsValue({
        customerName: context.customerLabel ? toUppercaseValue(context.customerLabel) : undefined
      });
    }
  }, [complaintForm, context]);

  return (
    <div
      style={{
        minHeight: '100vh',
        padding: '32px 16px',
        background: 'linear-gradient(180deg, #f8fffb 0%, #eef7ff 100%)'
      }}
    >
      <div style={{ maxWidth: 860, margin: '0 auto' }}>
        <Typography.Title level={2} style={{ marginBottom: 8 }}>
          Customer Complaint
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 24 }}>
          Scan the invoice QR or enter the tracking code to raise a complaint directly to the concerned manager.
        </Typography.Paragraph>

        <Card title="Find Your Invoice / Receipt" style={{ marginBottom: 16 }}>
          <Form
            form={lookupForm}
            layout="vertical"
            onFinish={(values) => {
              const nextTrackingCode = String(values.trackingCode ?? '').trim();
              setSearchParams(nextTrackingCode ? { trackingCode: nextTrackingCode } : {});
            }}
          >
            <Space.Compact style={{ width: '100%' }}>
              <Form.Item name="trackingCode" rules={[{ required: true, message: 'Tracking code is required' }]} style={{ flex: 1, marginBottom: 0 }}>
                <Input placeholder="Enter tracking code" />
              </Form.Item>
              <Button type="primary" htmlType="submit" loading={lookupLoading}>
                Search
              </Button>
            </Space.Compact>
          </Form>
        </Card>

        {feedback ? <Alert style={{ marginBottom: 16 }} type={feedback.type} showIcon message={feedback.message} /> : null}

        {context ? (
          <>
            <Card title="Complaint Context" style={{ marginBottom: 16 }}>
              <Space direction="vertical" size={4}>
                <Typography.Text strong>
                  {context.shop.code} - {context.shop.name}
                </Typography.Text>
                <Typography.Text>Department: {context.departmentLabel}</Typography.Text>
                <Typography.Text>Tracking Code: {context.trackingCode}</Typography.Text>
                <Typography.Text>Document Ref: {context.documentRef || 'Null'}</Typography.Text>
                <Typography.Text>Customer: {context.customerLabel || 'Null'}</Typography.Text>
                <Typography.Text>
                  Amount: {context.amount != null ? Number(context.amount).toFixed(2) : 'Null'}
                </Typography.Text>
              </Space>
            </Card>

            <Card title="Submit Complaint">
              <Form
                form={complaintForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setSubmitLoading(true);
                    await api.post('/complaints/public', {
                      trackingCode: context.trackingCode,
                      customerName: values.customerName,
                      contactNumber: values.contactNumber,
                      messageBody: values.messageBody
                    });
                    message.success('Complaint submitted successfully');
                    setFeedback({
                      type: 'success',
                      message: 'Complaint submitted successfully. The department manager, general manager, and owner can review it now.'
                    });
                    complaintForm.resetFields();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to submit complaint');
                    setFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setSubmitLoading(false);
                  }
                }}
              >
                <Form.Item name="customerName" label="Customer Name" rules={[{ required: true }]}>
                  <Input onChange={(event) => complaintForm.setFieldsValue({ customerName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
                <Form.Item name="contactNumber" label="Contact Number" rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
                <Form.Item name="messageBody" label="Message" rules={[{ required: true }]}>
                  <Input.TextArea
                    rows={5}
                    placeholder="Please explain the issue clearly."
                    onChange={(event) => complaintForm.setFieldsValue({ messageBody: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
                <Button type="primary" htmlType="submit" loading={submitLoading}>
                  Submit Complaint
                </Button>
              </Form>
            </Card>
          </>
        ) : null}
      </div>
    </div>
  );
}
