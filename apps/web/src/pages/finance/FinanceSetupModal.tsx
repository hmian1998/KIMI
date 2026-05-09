import { Alert, Button, Card, Col, Form, Input, InputNumber, Modal, Row, Select, Space, Statistic, Table, Tabs, Tag, Typography } from 'antd';
import type { FormInstance } from 'antd/es/form';

interface OptionRow {
  value: string;
  label: string;
}

interface FinanceFeedback {
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

interface ManualVoucherState {
  initialized: boolean;
  nextBookNo?: number | null;
  nextPageNo?: number | null;
}

interface Props {
  open: boolean;
  onCancel: () => void;
  canUseAccountHeadSetup: boolean;
  canUseManualVoucherSetup: boolean;
  canAdjustOpeningAmount: boolean;
  isSystemAdmin: boolean;
  managedFinanceShopId: string;
  onManagedFinanceShopIdChange: (value: string) => void;
  managedFinanceContextLoading: boolean;
  financeManageShopsLoading: boolean;
  expenseShopOptions: OptionRow[];
  headForm: FormInstance;
  accountHeadFeedback: FinanceFeedback | null;
  managedAccountParentOptions: OptionRow[];
  onCreateAccountHead: (values: Record<string, unknown>) => Promise<void>;
  manualVoucherForm: FormInstance;
  manualVoucherFeedback: FinanceFeedback | null;
  onSaveManualVoucherSequence: (values: Record<string, unknown>) => Promise<void>;
  manualVoucherShopOptions: OptionRow[];
  selectedVoucherControlModuleKey?: string;
  selectedVoucherControlShopId?: string;
  selectedShopId?: string;
  receiptVoucherState: ManualVoucherState | null;
  accountHeadStructureRows: any[];
  systemAccountMappingsLoading: boolean;
  systemAccountMappings: any[];
  canShowIntegrityMonitor: boolean;
  integrityMonitorDays: number;
  onIntegrityMonitorDaysChange: (value: number) => void;
  onRefreshIntegrityMonitor: () => void;
  integrityMonitorLoading: boolean;
  integrityMonitor: any;
  selectedShopName?: string;
}

function money(value: number | string | null | undefined) {
  return `PKR ${Math.round(Number(value ?? 0)).toLocaleString('en-PK')}`;
}

function shortDate(value: string | null | undefined) {
  if (!value) {
    return '-';
  }
  return new Date(value).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
}

function manualVoucherModuleLabel(moduleKey?: string | null) {
  switch ((moduleKey || '').toLowerCase()) {
    case 'customer_credit_sale':
      return 'Customer Credit Sale Voucher';
    case 'customer_receipt':
      return 'Customer Payment Voucher';
    default:
      return 'Manual Voucher';
  }
}

function accountHeadHierarchyLevel(head?: Record<string, unknown> | null) {
  const hierarchy = head?.hierarchy as Record<string, unknown> | undefined;
  const level = Number(hierarchy?.level ?? 0);
  return Number.isFinite(level) && level > 0 ? level : 1;
}

function accountHeadHierarchyPath(head?: Record<string, unknown> | null) {
  const hierarchy = head?.hierarchy as Record<string, unknown> | undefined;
  const levelLabels = [hierarchy?.level1, hierarchy?.level2, hierarchy?.level3, hierarchy?.level4]
    .filter(Boolean)
    .map((entry) => (entry as { name?: string | null }).name)
    .filter(Boolean);
  return levelLabels.join(' / ') || String(head?.name ?? '-');
}

export default function FinanceSetupModal({
  open,
  onCancel,
  canUseAccountHeadSetup,
  canUseManualVoucherSetup,
  canAdjustOpeningAmount,
  isSystemAdmin,
  managedFinanceShopId,
  onManagedFinanceShopIdChange,
  managedFinanceContextLoading,
  financeManageShopsLoading,
  expenseShopOptions,
  headForm,
  accountHeadFeedback,
  managedAccountParentOptions,
  onCreateAccountHead,
  manualVoucherForm,
  manualVoucherFeedback,
  onSaveManualVoucherSequence,
  manualVoucherShopOptions,
  selectedVoucherControlModuleKey,
  selectedVoucherControlShopId,
  selectedShopId,
  receiptVoucherState,
  accountHeadStructureRows,
  systemAccountMappingsLoading,
  systemAccountMappings,
  canShowIntegrityMonitor,
  integrityMonitorDays,
  onIntegrityMonitorDaysChange,
  onRefreshIntegrityMonitor,
  integrityMonitorLoading,
  integrityMonitor,
  selectedShopName
}: Props) {
  const integritySummary = (integrityMonitor?.summary ?? null) as Record<string, unknown> | null;
  const integrityProblemGroups = (integrityMonitor?.problemGroups ?? []) as Array<Record<string, unknown>>;
  const integrityUngroupedRows = (integrityMonitor?.ungroupedRows ?? []) as Array<Record<string, unknown>>;

  return (
    <Modal open={open} title="Finance Setup" width={1460} className="finance-setup-modal" footer={null} onCancel={onCancel}>
      <div className="finance-setup-layout">
        {canUseAccountHeadSetup ? (
          <Card title="Create Account Head" className="finance-setup-panel">
            {isSystemAdmin ? (
              <Form form={headForm} layout="vertical" onFinish={onCreateAccountHead}>
                {accountHeadFeedback ? (
                  <Alert style={{ marginBottom: 12 }} type={accountHeadFeedback.type} showIcon message={accountHeadFeedback.message} />
                ) : null}
                <Form.Item name="managedShopId" label="Shop">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={managedFinanceShopId || undefined}
                    loading={managedFinanceContextLoading || financeManageShopsLoading}
                    options={expenseShopOptions}
                    placeholder="Select shop"
                    onChange={onManagedFinanceShopIdChange}
                  />
                </Form.Item>
                <Form.Item name="code" label="Code" rules={[{ required: true }]}>
                  <Input
                    onChange={(event) =>
                      headForm.setFieldValue('code', String(event.target.value ?? '').toUpperCase())
                    }
                  />
                </Form.Item>
                <Form.Item name="name" label="Name" rules={[{ required: true }]}>
                  <Input
                    onChange={(event) =>
                      headForm.setFieldValue('name', String(event.target.value ?? '').toUpperCase())
                    }
                  />
                </Form.Item>
                <Form.Item name="parentAccountHeadId" label="Parent Account Head">
                  <Select
                    allowClear
                    disabled={!canAdjustOpeningAmount}
                    placeholder={
                      canAdjustOpeningAmount
                        ? 'Optional: place this head under Level 1, 2, or 3'
                        : 'Only System Admin can extend the chart hierarchy'
                    }
                    options={managedAccountParentOptions}
                  />
                </Form.Item>
                <Form.Item name="type" label="Type" rules={[{ required: true }]}>
                  <Select
                    options={[
                      { value: 'INCOME', label: 'INCOME' },
                      { value: 'EXPENSE', label: 'EXPENSE' },
                      { value: 'ASSET', label: 'ASSET' },
                      { value: 'LIABILITY', label: 'LIABILITY' },
                      { value: 'EQUITY', label: 'EQUITY' }
                    ]}
                  />
                </Form.Item>
                <div className="finance-setup-actions">
                  <Button htmlType="submit" type="primary">
                    Save Account Head
                  </Button>
                </div>
                <Typography.Text type="secondary" className="finance-setup-note">
                  Keep new heads inside the right branch so reporting stays readable.
                </Typography.Text>
              </Form>
            ) : (
              <Alert
                type="warning"
                showIcon
                message="System Admin approval required"
                description="Ask System Admin to approve and record new account heads."
              />
            )}
          </Card>
        ) : null}

        {canUseManualVoucherSetup ? (
          <Card title="Manual Voucher Books" className="finance-setup-panel">
            <Form form={manualVoucherForm} layout="vertical" initialValues={{ moduleKey: 'customer_receipt' }} onFinish={onSaveManualVoucherSequence}>
              {manualVoucherFeedback ? (
                <Alert style={{ marginBottom: 12 }} type={manualVoucherFeedback.type} showIcon message={manualVoucherFeedback.message} />
              ) : null}
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message="Only System Admin can set the next manual book/page."
                description="Credit sale books stay separate. Payment and advance receipts share the receipt book."
              />
              <Form.Item name="moduleKey" label="Voucher Book" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'customer_credit_sale', label: 'Customer Credit Sale Voucher Book' },
                    { value: 'customer_receipt', label: 'Customer Payment Voucher Book' }
                  ]}
                />
              </Form.Item>
              <Form.Item name="shopId" label="Assign For Shop" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  loading={financeManageShopsLoading}
                  options={manualVoucherShopOptions}
                  placeholder="Select shop"
                />
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="manualBookNo" label="Next Book No (B#)" rules={[{ required: true }]}>
                    <InputNumber min={1} max={999} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="manualPageNo" label="Next Page No (P#)" rules={[{ required: true }]}>
                    <InputNumber min={1} max={999999} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
              </Row>
              {selectedVoucherControlModuleKey === 'customer_receipt' &&
              selectedVoucherControlShopId === selectedShopId &&
              receiptVoucherState ? (
                <Typography.Text type="secondary">
                  Current {manualVoucherModuleLabel(selectedVoucherControlModuleKey)} sequence for selected shop:{' '}
                  {receiptVoucherState.initialized
                    ? `B# ${receiptVoucherState.nextBookNo ?? '-'} / P# ${receiptVoucherState.nextPageNo ?? '-'}`
                    : 'Not initialized yet'}
                </Typography.Text>
              ) : null}
              <div className="finance-setup-actions">
                <Button htmlType="submit" type="primary">
                  Save Voucher Sequence
                </Button>
              </div>
            </Form>
          </Card>
        ) : null}

        {canUseManualVoucherSetup || canUseAccountHeadSetup ? (
          <Card title="Chart Review" className="finance-setup-panel finance-setup-review-panel">
            <Typography.Text type="secondary">Review the 4-level chart and active posting links.</Typography.Text>
            <Tabs
              style={{ marginTop: 16 }}
              items={[
                {
                  key: 'account-structure',
                  label: 'Head Structure',
                  children: (
                    <Table
                      rowKey="id"
                      size="small"
                      className="finance-setup-review-table"
                      virtual
                      pagination={{ pageSize: 8 }}
                      scroll={{ x: 1120, y: 340 }}
                      dataSource={accountHeadStructureRows}
                      columns={[
                        { title: 'Code', dataIndex: 'code', width: 140 },
                        {
                          title: 'L1',
                          width: 180,
                          render: (_, row: Record<string, unknown>) =>
                            String(
                              ((row.hierarchy as Record<string, unknown> | undefined)?.level1 as { name?: string } | undefined)?.name ??
                                row.name ??
                                '-'
                            )
                        },
                        {
                          title: 'L2',
                          width: 170,
                          render: (_, row: Record<string, unknown>) =>
                            ((row.hierarchy as Record<string, unknown> | undefined)?.level2 as { name?: string } | undefined)?.name ?? '-'
                        },
                        {
                          title: 'L3',
                          width: 170,
                          render: (_, row: Record<string, unknown>) =>
                            ((row.hierarchy as Record<string, unknown> | undefined)?.level3 as { name?: string } | undefined)?.name ?? '-'
                        },
                        {
                          title: 'L4 / Posting',
                          width: 220,
                          render: (_, row: Record<string, unknown>) =>
                            ((row.hierarchy as Record<string, unknown> | undefined)?.level4 as { name?: string } | undefined)?.name ??
                            (accountHeadHierarchyLevel(row) === 4 ? String(row.name ?? '-') : '-')
                        },
                        {
                          title: 'Node',
                          width: 250,
                          render: (_, row: Record<string, unknown>) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong={accountHeadHierarchyLevel(row) === 4}>{String(row.name ?? '-')}</Typography.Text>
                              <Typography.Text type="secondary">{`L${accountHeadHierarchyLevel(row)} · ${accountHeadHierarchyPath(row)}`}</Typography.Text>
                            </Space>
                          )
                        },
                        { title: 'Type', dataIndex: 'type', width: 120 },
                        {
                          title: 'Posting',
                          render: (_, row: Record<string, unknown>) => (
                            <Tag color={row.postingAllowed ? 'green' : 'default'}>{row.postingAllowed ? 'POSTING' : 'GROUP'}</Tag>
                          )
                        }
                      ]}
                    />
                  )
                },
                {
                  key: 'system-links',
                  label: 'System Links',
                  children: (
                    <Table
                      rowKey="key"
                      size="small"
                      className="finance-setup-review-table"
                      loading={systemAccountMappingsLoading}
                      pagination={{ pageSize: 8 }}
                      scroll={{ x: 980, y: 340 }}
                      dataSource={systemAccountMappings}
                      columns={[
                        {
                          title: 'Flow',
                          width: 260,
                          render: (_, row: Record<string, unknown>) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong>{String(row.label ?? '-')}</Typography.Text>
                              <Typography.Text type="secondary">{String(row.trigger ?? '-')}</Typography.Text>
                            </Space>
                          )
                        },
                        { title: 'Source', dataIndex: 'source', width: 150 },
                        {
                          title: 'Debit Head',
                          render: (_, row: Record<string, unknown>) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong>{String(row.debitCode ?? '-')}</Typography.Text>
                              <Typography.Text type="secondary">{String(row.debitLabel ?? '-')}</Typography.Text>
                            </Space>
                          )
                        },
                        {
                          title: 'Credit Head',
                          render: (_, row: Record<string, unknown>) => (
                            <Space direction="vertical" size={0}>
                              <Typography.Text strong>{String(row.creditCode ?? '-')}</Typography.Text>
                              <Typography.Text type="secondary">{String(row.creditLabel ?? '-')}</Typography.Text>
                            </Space>
                          )
                        },
                        {
                          title: 'Notes',
                          render: (_, row: Record<string, unknown>) => String(row.notes ?? '-')
                        }
                      ]}
                    />
                  )
                },
                ...(canShowIntegrityMonitor
                  ? [
                      {
                        key: 'integrity-monitor',
                        label: 'Integrity',
                        children: (
                          <Space direction="vertical" size={14} style={{ width: '100%' }}>
                            <div className="finance-integrity-toolbar">
                              <div>
                                <Typography.Text strong>Recent posting health</Typography.Text>
                                <Typography.Text type="secondary" style={{ display: 'block' }}>
                                  Review grouped journals, ungrouped lines, and suspicious posting batches for{' '}
                                  {selectedShopName ?? 'the selected shop'}.
                                </Typography.Text>
                              </div>
                              <Space wrap>
                                <Select
                                  style={{ width: 150 }}
                                  value={integrityMonitorDays}
                                  onChange={onIntegrityMonitorDaysChange}
                                  options={[
                                    { value: 30, label: 'Last 30 days' },
                                    { value: 90, label: 'Last 90 days' },
                                    { value: 180, label: 'Last 180 days' }
                                  ]}
                                />
                                <Button onClick={onRefreshIntegrityMonitor}>Refresh</Button>
                              </Space>
                            </div>
                            <div className="finance-integrity-summary-grid">
                              <Card size="small">
                                <Statistic title="Transactions" value={Number(integritySummary?.transactionCount ?? 0)} loading={integrityMonitorLoading} />
                              </Card>
                              <Card size="small">
                                <Statistic title="Posting Groups" value={Number(integritySummary?.postingGroupCount ?? 0)} loading={integrityMonitorLoading} />
                              </Card>
                              <Card size="small">
                                <Statistic
                                  title="Problem Groups"
                                  value={Number(integritySummary?.problemGroupCount ?? 0)}
                                  loading={integrityMonitorLoading}
                                  valueStyle={{
                                    color: Number(integritySummary?.problemGroupCount ?? 0) > 0 ? '#c2410c' : '#15803d'
                                  }}
                                />
                              </Card>
                              <Card size="small">
                                <Statistic
                                  title="Ungrouped Lines"
                                  value={Number(integritySummary?.ungroupedTransactionCount ?? 0)}
                                  loading={integrityMonitorLoading}
                                  valueStyle={{
                                    color: Number(integritySummary?.ungroupedTransactionCount ?? 0) > 0 ? '#c2410c' : '#15803d'
                                  }}
                                />
                              </Card>
                            </div>
                            <Alert
                              type={
                                Number(integritySummary?.problemGroupCount ?? 0) > 0 ||
                                Number(integritySummary?.ungroupedTransactionCount ?? 0) > 0
                                  ? 'warning'
                                  : 'success'
                              }
                              showIcon
                              message={
                                Number(integritySummary?.problemGroupCount ?? 0) > 0 ||
                                Number(integritySummary?.ungroupedTransactionCount ?? 0) > 0
                                  ? 'Finance integrity monitor found items that deserve review.'
                                  : 'No unbalanced or ungrouped posting issues were found in the selected window.'
                              }
                              description={
                                integritySummary
                                  ? `Window starts ${shortDate(String(integritySummary.rangeStart ?? ''))}. One-sided groups: ${Number(integritySummary.oneSidedGroupCount ?? 0)}. Mixed-reference groups: ${Number(integritySummary.mixedReferenceGroupCount ?? 0)}.`
                                  : 'Loading the current posting window.'
                              }
                            />
                            <Table
                              rowKey="postingGroupId"
                              size="small"
                              className="finance-setup-review-table"
                              loading={integrityMonitorLoading}
                              pagination={{ pageSize: 6 }}
                              scroll={{ x: 'max-content', y: 260 }}
                              dataSource={integrityProblemGroups}
                              locale={{ emptyText: 'No problem groups in the selected window.' }}
                              columns={[
                                {
                                  title: 'Date',
                                  render: (_, row: Record<string, unknown>) => shortDate(String(row.transactionDate ?? '')),
                                  width: 110
                                },
                                {
                                  title: 'Issue',
                                  render: (_, row: Record<string, unknown>) => (
                                    <Space wrap>
                                      {Array.isArray(row.issueFlags)
                                        ? row.issueFlags.map((flag) => (
                                            <Tag
                                              key={String(flag)}
                                              color={
                                                flag === 'UNBALANCED'
                                                  ? 'red'
                                                  : flag === 'ONE_SIDED'
                                                    ? 'volcano'
                                                    : 'gold'
                                              }
                                            >
                                              {String(flag).replaceAll('_', ' ')}
                                            </Tag>
                                          ))
                                        : null}
                                    </Space>
                                  )
                                },
                                {
                                  title: 'Source',
                                  render: (_, row: Record<string, unknown>) => (
                                    <Space direction="vertical" size={0}>
                                      <Typography.Text strong>{String(row.source ?? '-')}</Typography.Text>
                                      <Typography.Text type="secondary">
                                        {String(row.sourceRefId ?? String(row.postingGroupId ?? '-').slice(0, 12))}
                                      </Typography.Text>
                                    </Space>
                                  )
                                },
                                {
                                  title: 'Debit',
                                  render: (_, row: Record<string, unknown>) => money(Number(row.debitTotal ?? 0)),
                                  width: 120
                                },
                                {
                                  title: 'Credit',
                                  render: (_, row: Record<string, unknown>) => money(Number(row.creditTotal ?? 0)),
                                  width: 120
                                },
                                {
                                  title: 'Lines',
                                  dataIndex: 'lineCount',
                                  width: 90
                                }
                              ]}
                            />
                            <Table
                              rowKey="id"
                              size="small"
                              className="finance-setup-review-table"
                              loading={integrityMonitorLoading}
                              pagination={{ pageSize: 6 }}
                              scroll={{ x: 'max-content', y: 240 }}
                              dataSource={integrityUngroupedRows}
                              locale={{ emptyText: 'No ungrouped lines in the selected window.' }}
                              columns={[
                                {
                                  title: 'Date',
                                  render: (_, row: Record<string, unknown>) => shortDate(String(row.transactionDate ?? '')),
                                  width: 110
                                },
                                {
                                  title: 'Voucher',
                                  render: (_, row: Record<string, unknown>) => (
                                    <Space direction="vertical" size={0}>
                                      <Typography.Text strong>{String(row.transactionNo ?? '-')}</Typography.Text>
                                      <Typography.Text type="secondary">{String(row.source ?? '-')}</Typography.Text>
                                    </Space>
                                  )
                                },
                                {
                                  title: 'Account Head',
                                  render: (_, row: Record<string, unknown>) => {
                                    const accountHead = (row.accountHead ?? {}) as Record<string, unknown>;
                                    return (
                                      <Space direction="vertical" size={0}>
                                        <Typography.Text strong>{String(accountHead.code ?? '-')}</Typography.Text>
                                        <Typography.Text type="secondary">{String(accountHead.name ?? '-')}</Typography.Text>
                                      </Space>
                                    );
                                  }
                                },
                                {
                                  title: 'Direction',
                                  render: (_, row: Record<string, unknown>) => (
                                    <Tag color={row.direction === 'DEBIT' ? 'blue' : 'purple'}>{String(row.direction ?? '-')}</Tag>
                                  ),
                                  width: 110
                                },
                                {
                                  title: 'Amount',
                                  render: (_, row: Record<string, unknown>) => money(Number(row.amount ?? 0)),
                                  width: 120
                                }
                              ]}
                            />
                          </Space>
                        )
                      }
                    ]
                  : [])
              ]}
            />
          </Card>
        ) : null}
      </div>
    </Modal>
  );
}
