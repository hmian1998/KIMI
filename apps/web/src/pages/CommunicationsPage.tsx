import { Alert, Button, Card, Col, Form, Input, Modal, Row, Select, Space, Table, Tag, Typography, message } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isManagerialDesignation } from '../constants/hr';
import { useAuth } from '../context/AuthContext';
import { toUppercaseValue } from '../utils/text';

interface CommunicationsFeedback {
  type: 'success' | 'error';
  message: string;
}

interface ComplaintRecord {
  id: string;
  trackingCode: string;
  sourceType?: string | null;
  documentRef?: string | null;
  departmentLabel: string;
  customerName: string;
  contactNumber: string;
  messageBody: string;
  status: 'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'CLOSED';
  resolutionNotes?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: {
    id: string;
    fullName?: string | null;
    username: string;
  } | null;
  shop?: {
    code: string;
    name: string;
  } | null;
}

interface SystemFeedbackRecord {
  id: string;
  type: 'GLITCH' | 'RECOMMENDATION' | 'TRAINING' | 'DATA_CORRECTION' | 'OTHER';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'BLOCKER';
  status: 'OPEN' | 'IN_REVIEW' | 'PLANNED' | 'RESOLVED' | 'CLOSED';
  title: string;
  description: string;
  pagePath?: string | null;
  pageUrl?: string | null;
  resolutionNotes?: string | null;
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string | null;
  shop?: {
    id: string;
    code: string;
    name: string;
  } | null;
  submittedBy: {
    id: string;
    fullName?: string | null;
    username: string;
  };
  reviewedBy?: {
    id: string;
    fullName?: string | null;
    username: string;
  } | null;
}

const COMPLAINT_STATUS_OPTIONS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_REVIEW', label: 'In Review' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' }
] as const;

const SYSTEM_FEEDBACK_STATUS_OPTIONS = [
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_REVIEW', label: 'In Review' },
  { value: 'PLANNED', label: 'Planned' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' }
] as const;

const SYSTEM_FEEDBACK_SEVERITY_OPTIONS = [
  { value: 'LOW', label: 'Low' },
  { value: 'MEDIUM', label: 'Medium' },
  { value: 'HIGH', label: 'High' },
  { value: 'BLOCKER', label: 'Blocker' }
] as const;

const COMPLAINT_FOLLOW_UP_HOURS = 48;

type ComplaintStatusFilter = 'ALL' | ComplaintRecord['status'];
type ComplaintDeskView = 'ALL' | 'FOLLOW_UP';
type SystemFeedbackStatusFilter = 'ALL' | SystemFeedbackRecord['status'];

function isComplaintStatusFilter(value: string | null | undefined): value is ComplaintStatusFilter {
  return value === 'ALL' || value === 'OPEN' || value === 'IN_REVIEW' || value === 'RESOLVED' || value === 'CLOSED';
}

function isComplaintDeskView(value: string | null | undefined): value is ComplaintDeskView {
  return value === 'ALL' || value === 'FOLLOW_UP';
}

function complaintStatusColor(status: ComplaintRecord['status']) {
  switch (status) {
    case 'OPEN':
      return 'red';
    case 'IN_REVIEW':
      return 'gold';
    case 'RESOLVED':
      return 'green';
    case 'CLOSED':
      return 'blue';
    default:
      return 'default';
  }
}

function systemFeedbackStatusColor(status: SystemFeedbackRecord['status']) {
  switch (status) {
    case 'OPEN':
      return 'red';
    case 'IN_REVIEW':
      return 'gold';
    case 'PLANNED':
      return 'purple';
    case 'RESOLVED':
      return 'green';
    case 'CLOSED':
      return 'blue';
    default:
      return 'default';
  }
}

function systemFeedbackSeverityColor(severity: SystemFeedbackRecord['severity']) {
  switch (severity) {
    case 'BLOCKER':
      return 'red';
    case 'HIGH':
      return 'volcano';
    case 'MEDIUM':
      return 'gold';
    default:
      return 'blue';
  }
}

function systemFeedbackTypeLabel(type: SystemFeedbackRecord['type']) {
  return type.replaceAll('_', ' ');
}

export function CommunicationsPage() {
  const location = useLocation();
  const { selectedShopId, user } = useAuth();
  const [smsForm] = Form.useForm();
  const [callForm] = Form.useForm();
  const [complaintReviewForm] = Form.useForm();
  const [systemFeedbackReviewForm] = Form.useForm();
  const [smsLogs, setSmsLogs] = useState<any[]>([]);
  const [callLogs, setCallLogs] = useState<any[]>([]);
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [systemFeedback, setSystemFeedback] = useState<SystemFeedbackRecord[]>([]);
  const [smsSearch, setSmsSearch] = useState('');
  const [callSearch, setCallSearch] = useState('');
  const [complaintSearch, setComplaintSearch] = useState('');
  const [systemFeedbackSearch, setSystemFeedbackSearch] = useState('');
  const [complaintStatusFilter, setComplaintStatusFilter] = useState<ComplaintStatusFilter>('ALL');
  const [systemFeedbackStatusFilter, setSystemFeedbackStatusFilter] = useState<SystemFeedbackStatusFilter>('ALL');
  const [complaintDeskView, setComplaintDeskView] = useState<ComplaintDeskView>('ALL');
  const [pageFeedback, setPageFeedback] = useState<CommunicationsFeedback | null>(null);
  const [smsFeedback, setSmsFeedback] = useState<CommunicationsFeedback | null>(null);
  const [callFeedback, setCallFeedback] = useState<CommunicationsFeedback | null>(null);
  const [complaintFeedback, setComplaintFeedback] = useState<CommunicationsFeedback | null>(null);
  const [systemFeedbackMessage, setSystemFeedbackMessage] = useState<CommunicationsFeedback | null>(null);
  const [complaintReviewTarget, setComplaintReviewTarget] = useState<ComplaintRecord | null>(null);
  const [complaintReviewSubmitting, setComplaintReviewSubmitting] = useState(false);
  const [systemFeedbackReviewTarget, setSystemFeedbackReviewTarget] = useState<SystemFeedbackRecord | null>(null);
  const [systemFeedbackReviewSubmitting, setSystemFeedbackReviewSubmitting] = useState(false);

  const canSendCommunications = Boolean(user?.roles.includes('System Admin') || user?.permissions.includes('settings.manage'));
  const canReviewComplaints = Boolean(
    user?.roles.includes('System Admin') ||
      user?.roles.includes('Shop Manager') ||
      isManagerialDesignation(user?.employeeProfile?.designation)
  );
  const canReviewSystemFeedback = canReviewComplaints || Boolean(user?.permissions.includes('settings.manage'));

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const nextComplaintSearch = params.get('complaintSearch') ?? '';
    const nextComplaintStatus = params.get('complaintStatus');
    const nextComplaintView = params.get('complaintView');

    setComplaintSearch((current) => (current === nextComplaintSearch ? current : nextComplaintSearch));
    setComplaintStatusFilter((current) =>
      current === (isComplaintStatusFilter(nextComplaintStatus) ? nextComplaintStatus : 'ALL')
        ? current
        : isComplaintStatusFilter(nextComplaintStatus)
          ? nextComplaintStatus
          : 'ALL'
    );
    setComplaintDeskView((current) =>
      current === (isComplaintDeskView(nextComplaintView) ? nextComplaintView : 'ALL')
        ? current
        : isComplaintDeskView(nextComplaintView)
          ? nextComplaintView
          : 'ALL'
    );
  }, [location.search]);

  const load = async () => {
    if (!selectedShopId) {
      return;
    }
    try {
      const [smsRes, callRes, complaintRes, systemFeedbackRes] = await Promise.all([
        api.get('/communications/sms-logs', { params: { shopId: selectedShopId } }),
        api.get('/communications/call-logs', { params: { shopId: selectedShopId } }),
        canReviewComplaints ? api.get('/complaints', { params: { shopId: selectedShopId } }) : Promise.resolve({ data: [] }),
        canReviewSystemFeedback ? api.get('/feedback', { params: { shopId: selectedShopId } }) : Promise.resolve({ data: [] })
      ]);
      setSmsLogs(smsRes.data);
      setCallLogs(callRes.data);
      setComplaints(complaintRes?.data ?? []);
      setSystemFeedback(systemFeedbackRes?.data ?? []);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load communication data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    void load();
  }, [selectedShopId, canReviewComplaints, canReviewSystemFeedback]);

  const filteredSmsLogs = useMemo(() => {
    const searchTerm = smsSearch.trim().toLowerCase();
    if (!searchTerm) {
      return smsLogs;
    }

    return smsLogs.filter((row) =>
      [row.createdAt, row.phone, row.triggerEvent, row.status, row.message]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [smsLogs, smsSearch]);

  const filteredCallLogs = useMemo(() => {
    const searchTerm = callSearch.trim().toLowerCase();
    if (!searchTerm) {
      return callLogs;
    }

    return callLogs.filter((row) =>
      [row.callTime, row.phone, row.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [callLogs, callSearch]);

  const filteredComplaints = useMemo(() => {
    const searchTerm = complaintSearch.trim().toLowerCase();
    return complaints.filter((row) => {
      if (complaintStatusFilter !== 'ALL' && row.status !== complaintStatusFilter) {
        return false;
      }

      if (complaintDeskView === 'FOLLOW_UP') {
        const isOpenFollowUpState = row.status === 'OPEN' || row.status === 'IN_REVIEW';
        if (!isOpenFollowUpState || dayjs().diff(row.createdAt, 'hour') < COMPLAINT_FOLLOW_UP_HOURS) {
          return false;
        }
      }

      if (!searchTerm) {
        return true;
      }

      return [
        row.trackingCode,
        row.documentRef,
        row.customerName,
        row.contactNumber,
        row.departmentLabel,
        row.messageBody,
        row.status,
        row.shop?.code,
        row.shop?.name
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm);
    });
  }, [complaintDeskView, complaintSearch, complaintStatusFilter, complaints]);

  const filteredSystemFeedback = useMemo(() => {
    const searchTerm = systemFeedbackSearch.trim().toLowerCase();
    return systemFeedback.filter((row) => {
      if (systemFeedbackStatusFilter !== 'ALL' && row.status !== systemFeedbackStatusFilter) {
        return false;
      }

      if (!searchTerm) {
        return true;
      }

      return [
        row.title,
        row.description,
        row.type,
        row.severity,
        row.status,
        row.pagePath,
        row.shop?.code,
        row.shop?.name,
        row.submittedBy?.fullName,
        row.submittedBy?.username,
        row.reviewedBy?.fullName,
        row.reviewedBy?.username,
        row.resolutionNotes
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm);
    });
  }, [systemFeedback, systemFeedbackSearch, systemFeedbackStatusFilter]);

  return (
    <>
      <Typography.Title level={3}>Complaints & Communication</Typography.Title>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}

      {canReviewSystemFeedback ? (
        <Card
          title="Trial Feedback Desk"
          style={{ marginBottom: 16 }}
          extra={
            <Space wrap>
              <Select
                value={systemFeedbackStatusFilter}
                onChange={setSystemFeedbackStatusFilter}
                style={{ width: 160 }}
                options={[{ value: 'ALL', label: 'All Statuses' }, ...SYSTEM_FEEDBACK_STATUS_OPTIONS]}
              />
              <Input.Search
                allowClear
                placeholder="Search user, page, issue, status..."
                value={systemFeedbackSearch}
                onChange={(event) => setSystemFeedbackSearch(event.target.value)}
                style={{ width: 320 }}
              />
            </Space>
          }
        >
          {systemFeedbackMessage ? <Alert style={{ marginBottom: 12 }} type={systemFeedbackMessage.type} showIcon message={systemFeedbackMessage.message} /> : null}
          <Alert
            style={{ marginBottom: 12 }}
            type="info"
            showIcon
            message="This desk captures glitches and recommendations from staff during trial/live use."
            description="Each row includes who reported it, the active shop, and the page path so admin can fix issues even if the user does not explain them later."
          />
          <Table
            rowKey="id"
            dataSource={filteredSystemFeedback}
            scroll={{ x: 1200 }}
            columns={[
              {
                title: 'Priority',
                width: 150,
                render: (_, row: SystemFeedbackRecord) => (
                  <Space direction="vertical" size={4}>
                    <Tag color={systemFeedbackSeverityColor(row.severity)}>{row.severity}</Tag>
                    <Tag>{systemFeedbackTypeLabel(row.type)}</Tag>
                  </Space>
                )
              },
              {
                title: 'Feedback',
                width: 360,
                render: (_, row: SystemFeedbackRecord) => (
                  <div>
                    <Typography.Text strong>{row.title}</Typography.Text>
                    <Typography.Paragraph style={{ marginBottom: 0 }} ellipsis={{ rows: 2 }}>
                      {row.description}
                    </Typography.Paragraph>
                  </div>
                )
              },
              {
                title: 'User / Shop',
                width: 220,
                render: (_, row: SystemFeedbackRecord) => (
                  <div>
                    <Typography.Text strong>{row.submittedBy.fullName || row.submittedBy.username}</Typography.Text>
                    <div style={{ color: '#64748b', fontSize: 12 }}>{row.shop ? `${row.shop.code} · ${row.shop.name}` : 'No shop captured'}</div>
                  </div>
                )
              },
              {
                title: 'Page',
                width: 220,
                render: (_, row: SystemFeedbackRecord) => (
                  <Typography.Text copyable={Boolean(row.pagePath)} type="secondary">
                    {row.pagePath || 'Not captured'}
                  </Typography.Text>
                )
              },
              {
                title: 'Status',
                width: 130,
                render: (_, row: SystemFeedbackRecord) => <Tag color={systemFeedbackStatusColor(row.status)}>{row.status.replaceAll('_', ' ')}</Tag>
              },
              {
                title: 'Reported',
                width: 150,
                render: (_, row: SystemFeedbackRecord) => dayjs(row.createdAt).format('DD MMM, hh:mm A')
              },
              {
                title: 'Action',
                fixed: 'right',
                width: 100,
                render: (_, row: SystemFeedbackRecord) => (
                  <Button
                    onClick={() => {
                      setSystemFeedbackReviewTarget(row);
                      systemFeedbackReviewForm.setFieldsValue({
                        status: row.status,
                        severity: row.severity,
                        resolutionNotes: row.resolutionNotes ?? undefined
                      });
                    }}
                  >
                    Review
                  </Button>
                )
              }
            ]}
          />
        </Card>
      ) : null}

      {canReviewComplaints ? (
        <Card
          title="Complaint Desk"
          style={{ marginBottom: 16 }}
          extra={
            <Space wrap>
              <Select
                value={complaintStatusFilter}
                onChange={setComplaintStatusFilter}
                style={{ width: 160 }}
                options={[{ value: 'ALL', label: 'All Statuses' }, ...COMPLAINT_STATUS_OPTIONS]}
              />
              <Button type={complaintDeskView === 'FOLLOW_UP' ? 'primary' : 'default'} onClick={() => setComplaintDeskView((current) => (current === 'FOLLOW_UP' ? 'ALL' : 'FOLLOW_UP'))}>
                {complaintDeskView === 'FOLLOW_UP' ? 'Showing Follow-up' : 'Follow-up Only'}
              </Button>
              <Input.Search
                allowClear
                placeholder="Search tracking, customer, message, status..."
                value={complaintSearch}
                onChange={(event) => setComplaintSearch(event.target.value)}
                style={{ width: 320 }}
              />
            </Space>
          }
        >
          {complaintFeedback ? <Alert style={{ marginBottom: 12 }} type={complaintFeedback.type} showIcon message={complaintFeedback.message} /> : null}
          {complaintDeskView === 'FOLLOW_UP' ? (
            <Alert
              style={{ marginBottom: 12 }}
              type="info"
              showIcon
              message={`Showing open complaints older than ${COMPLAINT_FOLLOW_UP_HOURS} hours`}
            />
          ) : null}
          <Table
            rowKey="id"
            dataSource={filteredComplaints}
            scroll={{ x: 1100 }}
            columns={[
              {
                title: 'Tracking',
                width: 150,
                render: (_, row: ComplaintRecord) => (
                  <div>
                    <Typography.Text strong>{row.trackingCode}</Typography.Text>
                    <div style={{ color: '#64748b', fontSize: 12 }}>{row.documentRef || 'Null'}</div>
                  </div>
                )
              },
              {
                title: 'Customer',
                width: 180,
                render: (_, row: ComplaintRecord) => (
                  <div>
                    <Typography.Text strong>{row.customerName}</Typography.Text>
                    <div style={{ color: '#64748b', fontSize: 12 }}>{row.contactNumber}</div>
                  </div>
                )
              },
              { title: 'Department', dataIndex: 'departmentLabel', width: 160 },
              {
                title: 'Message',
                dataIndex: 'messageBody',
                width: 280,
                render: (value: string) => <Typography.Text>{value}</Typography.Text>
              },
              {
                title: 'Status',
                width: 120,
                render: (_, row: ComplaintRecord) => <Tag color={complaintStatusColor(row.status)}>{row.status.replaceAll('_', ' ')}</Tag>
              },
              {
                title: 'Updated By',
                width: 160,
                render: (_, row: ComplaintRecord) => row.resolvedBy ? row.resolvedBy.fullName || row.resolvedBy.username : 'Pending'
              },
              {
                title: 'Action',
                fixed: 'right',
                width: 100,
                render: (_, row: ComplaintRecord) => (
                  <Button
                    onClick={() => {
                      setComplaintReviewTarget(row);
                      complaintReviewForm.setFieldsValue({
                        status: row.status,
                        resolutionNotes: row.resolutionNotes ?? undefined
                      });
                    }}
                  >
                    Review
                  </Button>
                )
              }
            ]}
          />
        </Card>
      ) : null}

      <Row gutter={16}>
        <Col span={8}>
          <Card title="Send SMS">
            {!canSendCommunications ? (
              <Alert
                type="info"
                showIcon
                message="SMS sending is managed by authorized communication staff"
                description="You can still review complaints here if your role/designation allows it."
              />
            ) : (
              <Form
                form={smsForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setSmsFeedback(null);
                    await api.post('/communications/sms-logs', {
                      ...values,
                      shopId: selectedShopId
                    });
                    message.success('SMS logged and sent');
                    setSmsFeedback({ type: 'success', message: 'SMS logged and sent successfully.' });
                    smsForm.resetFields();
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to send SMS');
                    setSmsFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                {smsFeedback ? <Alert style={{ marginBottom: 12 }} type={smsFeedback.type} showIcon message={smsFeedback.message} /> : null}
                <Form.Item name="phone" label="Phone" rules={[{ required: true }]}> 
                  <Input />
                </Form.Item>
                <Form.Item
                  name="triggerEvent"
                  label="Trigger Event"
                  rules={[{ required: true }]}
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                > 
                  <Input />
                </Form.Item>
                <Form.Item
                  name="message"
                  label="Message"
                  rules={[{ required: true }]}
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                > 
                  <Input.TextArea rows={4} />
                </Form.Item>
                <Button htmlType="submit" type="primary" block>
                  Send SMS
                </Button>
              </Form>
            )}
          </Card>

          <Card title="Log Call" style={{ marginTop: 16 }}>
            {!canSendCommunications ? (
              <Alert
                type="info"
                showIcon
                message="Call logging is managed by authorized communication staff"
                description="Complaint handling remains available through the complaint desk if you are a manager."
              />
            ) : (
              <Form
                form={callForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setCallFeedback(null);
                    await api.post('/communications/call-logs', {
                      ...values,
                      shopId: selectedShopId
                    });
                    message.success('Call log created');
                    setCallFeedback({ type: 'success', message: 'Call log created successfully.' });
                    callForm.resetFields();
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to log call');
                    setCallFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                {callFeedback ? <Alert style={{ marginBottom: 12 }} type={callFeedback.type} showIcon message={callFeedback.message} /> : null}
                <Form.Item name="phone" label="Phone" rules={[{ required: true }]}> 
                  <Input />
                </Form.Item>
                <Form.Item name="notes" label="Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                  <Input.TextArea rows={3} />
                </Form.Item>
                <Button htmlType="submit" block>
                  Save Call Log
                </Button>
              </Form>
            )}
          </Card>
        </Col>

        <Col span={16}>
          <Card
            title="SMS Logs"
            extra={
              <Input.Search
                allowClear
                placeholder="Search phone, event, status, message..."
                value={smsSearch}
                onChange={(event) => setSmsSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredSmsLogs}
              columns={[
                { title: 'Time', dataIndex: 'createdAt' },
                { title: 'Phone', dataIndex: 'phone' },
                { title: 'Event', dataIndex: 'triggerEvent' },
                { title: 'Status', dataIndex: 'status' },
                { title: 'Message', dataIndex: 'message' }
              ]}
            />
          </Card>

          <Card
            title="Call Logs"
            style={{ marginTop: 16 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search phone, notes, call time..."
                value={callSearch}
                onChange={(event) => setCallSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredCallLogs}
              columns={[
                { title: 'Time', dataIndex: 'callTime' },
                { title: 'Phone', dataIndex: 'phone' },
                { title: 'Notes', dataIndex: 'notes' }
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Modal
        open={Boolean(systemFeedbackReviewTarget)}
        title={systemFeedbackReviewTarget ? `Review Trial Feedback - ${systemFeedbackReviewTarget.title}` : 'Review Trial Feedback'}
        okText="Save Feedback Review"
        confirmLoading={systemFeedbackReviewSubmitting}
        onOk={async () => {
          if (!systemFeedbackReviewTarget) {
            return;
          }

          try {
            const values = await systemFeedbackReviewForm.validateFields();
            setSystemFeedbackReviewSubmitting(true);
            setSystemFeedbackMessage(null);
            await api.patch(`/feedback/${systemFeedbackReviewTarget.id}`, values);
            message.success('Trial feedback updated');
            setSystemFeedbackMessage({ type: 'success', message: 'Trial feedback status updated successfully.' });
            setSystemFeedbackReviewTarget(null);
            systemFeedbackReviewForm.resetFields();
            await load();
          } catch (error) {
            const detail = getApiErrorMessage(error, 'Failed to update trial feedback');
            setSystemFeedbackMessage({ type: 'error', message: detail });
            message.error(detail);
          } finally {
            setSystemFeedbackReviewSubmitting(false);
          }
        }}
        onCancel={() => {
          if (!systemFeedbackReviewSubmitting) {
            setSystemFeedbackReviewTarget(null);
            systemFeedbackReviewForm.resetFields();
          }
        }}
        destroyOnHidden
      >
        {systemFeedbackReviewTarget ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={systemFeedbackReviewTarget.description}
              description={systemFeedbackReviewTarget.pagePath ? `Reported from ${systemFeedbackReviewTarget.pagePath}` : undefined}
            />
            <Form form={systemFeedbackReviewForm} layout="vertical">
              <Form.Item name="status" label="Status" rules={[{ required: true }]}>
                <Select options={SYSTEM_FEEDBACK_STATUS_OPTIONS as any} />
              </Form.Item>
              <Form.Item name="severity" label="Priority" rules={[{ required: true }]}>
                <Select options={SYSTEM_FEEDBACK_SEVERITY_OPTIONS as any} />
              </Form.Item>
              <Form.Item name="resolutionNotes" label="Resolution Notes">
                <Input.TextArea rows={4} placeholder="What was fixed, planned, or explained to the user?" />
              </Form.Item>
            </Form>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(complaintReviewTarget)}
        title={complaintReviewTarget ? `Review Complaint - ${complaintReviewTarget.trackingCode}` : 'Review Complaint'}
        okText="Save Review"
        confirmLoading={complaintReviewSubmitting}
        onOk={async () => {
          if (!complaintReviewTarget) {
            return;
          }

          try {
            const values = await complaintReviewForm.validateFields();
            setComplaintReviewSubmitting(true);
            setComplaintFeedback(null);
            await api.patch(`/complaints/${complaintReviewTarget.id}`, values);
            message.success('Complaint updated');
            setComplaintFeedback({ type: 'success', message: 'Complaint status updated successfully.' });
            setComplaintReviewTarget(null);
            complaintReviewForm.resetFields();
            await load();
          } catch (error) {
            const detail = getApiErrorMessage(error, 'Failed to update complaint');
            setComplaintFeedback({ type: 'error', message: detail });
            message.error(detail);
          } finally {
            setComplaintReviewSubmitting(false);
          }
        }}
        onCancel={() => {
          if (!complaintReviewSubmitting) {
            setComplaintReviewTarget(null);
            complaintReviewForm.resetFields();
          }
        }}
        destroyOnHidden
      >
        <Form form={complaintReviewForm} layout="vertical">
          <Form.Item name="status" label="Status" rules={[{ required: true }]}> 
            <Select options={COMPLAINT_STATUS_OPTIONS as any} />
          </Form.Item>
          <Form.Item name="resolutionNotes" label="Resolution Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
