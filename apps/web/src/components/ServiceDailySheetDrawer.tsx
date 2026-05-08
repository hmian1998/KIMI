import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Table,
  Typography,
  message
} from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { openPrintDocument } from '../utils/print';
import { sortByText } from '../utils/sort';

type PaperSize = 'A4' | 'A5';

interface EmployeeRecord {
  id: string;
  employeeNo: string;
  fullName: string;
  designation: string;
  department: string;
  isActive: boolean;
}

interface AssignmentValue {
  employeeId: string | null;
  name: string;
  employeeNo: string;
  designation: string;
}

interface MechanicSlot {
  slotNo: number;
  primary: AssignmentValue | null;
  helper: AssignmentValue | null;
  closed: boolean;
}

interface ExpenseRow {
  sr: number;
  label: string;
  amount: number | null;
}

interface CardEntryRow {
  sr: number;
  leftCardNo: string;
  leftAmount: number | null;
  rightCardNo: string;
  rightAmount: number | null;
}

interface AdvanceRow {
  sr: number;
  nameCode: string;
  amount: number | null;
}

interface SupportingSlipRow {
  label: string;
  checked: boolean;
}

interface DailySheetPayload {
  bankDetails: {
    bankName: string;
    accountName: string;
    accountNumber: string;
  };
  managementAssignments: {
    managerWarranty: AssignmentValue | null;
    finalHeadMee: AssignmentValue | null;
    finalHelper: AssignmentValue | null;
    partsManager: AssignmentValue | null;
    systemOperator: AssignmentValue | null;
    partsHelper: AssignmentValue | null;
    cro: AssignmentValue | null;
  };
  supportingRoles: {
    denterPrimary: AssignmentValue | null;
    denterSecondary: AssignmentValue | null;
    electrician: AssignmentValue | null;
    seatCoverCompound: AssignmentValue | null;
    rimBalance: AssignmentValue | null;
    engineMee: AssignmentValue | null;
    engineAssistantOne: AssignmentValue | null;
    engineAssistantTwo: AssignmentValue | null;
  };
  mechanicSlots: MechanicSlot[];
  expenses: ExpenseRow[];
  cardEntries: CardEntryRow[];
  financialSummary: {
    totalCredit: number | null;
    todayPendingCards: number | null;
    totalPendingCards: number | null;
    stockTransferAmount: number | null;
  };
  operationsBreakdown: {
    jobCardsParts: number | null;
    counterSaleParts: number | null;
    scrapRound: number | null;
    cashReceiveFromReceivables: number | null;
    normalJobsLabour: number | null;
    quickJobsLabour: number | null;
    ctReceive: number | null;
  };
  cashFlowBreakdown: {
    expense: number | null;
    advanceToEmployee: number | null;
    discount: number | null;
    claim: number | null;
    onlineReceive: number | null;
    localPurchases: number | null;
    saleReturnCounter: number | null;
    saleReturnJobCard: number | null;
    creditSales: number | null;
    cashPayToNamedAccount: number | null;
    bankDeposit: number | null;
    ctPay: number | null;
  };
  advances: AdvanceRow[];
  attendanceSummary: {
    presentCount: number | null;
    normalCardsCount: number | null;
    quickCardsCount: number | null;
    claimCardsCount: number | null;
    freeServiceCount: number | null;
  };
  ctSummary: {
    receive: number | null;
    pay: number | null;
    balance: number | null;
    depositAmount: number | null;
    finalBalance: number | null;
  };
  supportingSlips: SupportingSlipRow[];
  notes: string;
}

interface DailySheetRecord {
  id: string | null;
  sheetNo: string | null;
  shopId: string;
  shopName: string;
  sheetDate: string;
  paperSize: PaperSize;
  payload: DailySheetPayload;
  autoFillPayload: DailySheetPayload;
  isExisting: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  createdBy: { id: string; fullName: string; username: string } | null;
  updatedBy: { id: string; fullName: string; username: string } | null;
}

interface DailySheetRegisterRow {
  id: string;
  sheetNo: string;
  sheetDate: string;
  paperSize: PaperSize;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; fullName: string; username: string } | null;
  updatedBy: { id: string; fullName: string; username: string } | null;
}

interface ServiceDailySheetDrawerProps {
  open: boolean;
  onClose: () => void;
  shopId: string;
  shopName: string;
}

const MANAGEMENT_FIELDS = [
  { key: 'managerWarranty', label: 'Manager / Warranty' },
  { key: 'finalHeadMee', label: 'Final Head Mee' },
  { key: 'finalHelper', label: 'Final Helper' },
  { key: 'partsManager', label: 'Parts Manager' },
  { key: 'systemOperator', label: 'System Operator' },
  { key: 'partsHelper', label: 'Parts Helper' },
  { key: 'cro', label: 'CRO' }
] as const;

const SUPPORTING_ROLE_FIELDS = [
  { key: 'denterPrimary', label: 'Denter 1' },
  { key: 'denterSecondary', label: 'Denter 2' },
  { key: 'electrician', label: 'Electrician' },
  { key: 'seatCoverCompound', label: 'Seat Cover / Compound' },
  { key: 'rimBalance', label: 'Rim Balance' },
  { key: 'engineMee', label: 'Engine Mee' },
  { key: 'engineAssistantOne', label: 'Engine Helper 1' },
  { key: 'engineAssistantTwo', label: 'Engine Helper 2' }
] as const;

const FINANCIAL_SUMMARY_FIELDS = [
  { key: 'totalCredit', label: 'Total Credit' },
  { key: 'todayPendingCards', label: 'Today Pending Cards' },
  { key: 'totalPendingCards', label: 'Total Pending Cards' },
  { key: 'stockTransferAmount', label: 'Stock Transfer Amount' }
] as const;

const OPERATIONS_FIELDS = [
  { key: 'jobCardsParts', label: 'Job Cards Parts' },
  { key: 'counterSaleParts', label: 'Counter Sale Parts' },
  { key: 'scrapRound', label: 'Scrap (Round)' },
  { key: 'cashReceiveFromReceivables', label: 'Cash Receive from Receivables' },
  { key: 'normalJobsLabour', label: 'Normal Jobs Labour' },
  { key: 'quickJobsLabour', label: 'Quick Jobs Labour' },
  { key: 'ctReceive', label: 'C.T Receive' }
] as const;

const CASH_FLOW_FIELDS = [
  { key: 'expense', label: 'Expense' },
  { key: 'advanceToEmployee', label: 'Advance to Employee' },
  { key: 'discount', label: 'Discount' },
  { key: 'claim', label: 'Claim' },
  { key: 'onlineReceive', label: 'Online Receive' },
  { key: 'localPurchases', label: 'Local Purchases' },
  { key: 'saleReturnCounter', label: 'Sale Return Counter' },
  { key: 'saleReturnJobCard', label: 'Sale Return Job Card' },
  { key: 'creditSales', label: 'Credit Sales' },
  { key: 'cashPayToNamedAccount', label: 'Cash Pay to Named Account' },
  { key: 'bankDeposit', label: 'Bank Deposit' },
  { key: 'ctPay', label: 'C.T Pay' }
] as const;

const ATTENDANCE_FIELDS = [
  { key: 'presentCount', label: 'Present #' },
  { key: 'normalCardsCount', label: 'Normal Cards #' },
  { key: 'quickCardsCount', label: 'Quick Cards #' },
  { key: 'claimCardsCount', label: 'Claim Cards #' },
  { key: 'freeServiceCount', label: 'Free Service #' }
] as const;

const CT_FIELDS = [
  { key: 'receive', label: 'C.T Receive' },
  { key: 'pay', label: 'C.T Pay' },
  { key: 'balance', label: 'Balance' },
  { key: 'depositAmount', label: 'Deposit Amount' },
  { key: 'finalBalance', label: 'Final Balance' }
] as const;

function toDisplayValue(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : Number(value).toFixed(2);
}

function applyAutoFillSnapshot(current: DailySheetPayload, autoFill: DailySheetPayload): DailySheetPayload {
  return {
    ...current,
    // Expenses come exclusively from system data — replace entirely with live values
    expenses: autoFill.expenses,
    financialSummary: {
      ...current.financialSummary,
      totalCredit: autoFill.financialSummary.totalCredit,
      todayPendingCards: autoFill.financialSummary.todayPendingCards,
      totalPendingCards: autoFill.financialSummary.totalPendingCards,
      stockTransferAmount: autoFill.financialSummary.stockTransferAmount
    },
    operationsBreakdown: {
      ...current.operationsBreakdown,
      jobCardsParts: autoFill.operationsBreakdown.jobCardsParts,
      counterSaleParts: autoFill.operationsBreakdown.counterSaleParts,
      scrapRound: autoFill.operationsBreakdown.scrapRound,
      cashReceiveFromReceivables: autoFill.operationsBreakdown.cashReceiveFromReceivables,
      normalJobsLabour: autoFill.operationsBreakdown.normalJobsLabour,
      quickJobsLabour: autoFill.operationsBreakdown.quickJobsLabour
    },
    cashFlowBreakdown: {
      ...current.cashFlowBreakdown,
      expense: autoFill.cashFlowBreakdown.expense,
      discount: autoFill.cashFlowBreakdown.discount,
      onlineReceive: autoFill.cashFlowBreakdown.onlineReceive,
      saleReturnCounter: autoFill.cashFlowBreakdown.saleReturnCounter,
      saleReturnJobCard: autoFill.cashFlowBreakdown.saleReturnJobCard,
      creditSales: autoFill.cashFlowBreakdown.creditSales
    },
    attendanceSummary: {
      ...current.attendanceSummary,
      presentCount: autoFill.attendanceSummary.presentCount,
      normalCardsCount: autoFill.attendanceSummary.normalCardsCount,
      quickCardsCount: autoFill.attendanceSummary.quickCardsCount,
      claimCardsCount: autoFill.attendanceSummary.claimCardsCount,
      freeServiceCount: autoFill.attendanceSummary.freeServiceCount
    }
  };
}

function NumericSection(props: {
  title: string;
  fields: readonly { key: string; label: string }[];
  values: Record<string, number | null>;
  onChange: (key: string, value: number | null) => void;
}) {
  return (
    <Card title={props.title}>
      <Row gutter={[12, 12]}>
        {props.fields.map((field) => (
          <Col key={field.key} xs={24} sm={12}>
            <Typography.Text style={{ display: 'block', marginBottom: 6 }}>{field.label}</Typography.Text>
            <InputNumber
              min={0}
              style={{ width: '100%' }}
              value={props.values[field.key] ?? null}
              onChange={(value) => props.onChange(field.key, typeof value === 'number' ? value : null)}
            />
          </Col>
        ))}
      </Row>
    </Card>
  );
}

export function ServiceDailySheetDrawer({ open, onClose, shopId, shopName }: ServiceDailySheetDrawerProps) {
  const [selectedDate, setSelectedDate] = useState<Dayjs>(dayjs());
  const [sheet, setSheet] = useState<DailySheetRecord | null>(null);
  const [autoFillPayload, setAutoFillPayload] = useState<DailySheetPayload | null>(null);
  const [recentSheets, setRecentSheets] = useState<DailySheetRegisterRow[]>([]);
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const employeeOptions = useMemo(
    () =>
      sortByText(
        employees.filter((employee) => employee.isActive),
        (employee) => `${employee.fullName} (${employee.employeeNo})${employee.designation ? ` - ${employee.designation}` : ''}`
      )
        .map((employee) => ({
          value: employee.id,
          label: `${employee.fullName} (${employee.employeeNo})${employee.designation ? ` - ${employee.designation}` : ''}`
        })),
    [employees]
  );

  const resolveEmployee = useCallback(
    (employeeId?: string | null): AssignmentValue | null => {
      if (!employeeId) {
        return null;
      }

      const employee = employees.find((row) => row.id === employeeId);
      if (!employee) {
        return null;
      }

      return {
        employeeId: employee.id,
        name: employee.fullName,
        employeeNo: employee.employeeNo,
        designation: employee.designation
      };
    },
    [employees]
  );

  const load = useCallback(async () => {
    if (!open || !shopId) {
      return;
    }

    setLoading(true);
    try {
      const [sheetRes, employeesRes, registerRes] = await Promise.all([
        api.get<DailySheetRecord>('/services/daily-sheets', {
          params: {
            shopId,
            sheetDate: selectedDate.startOf('day').toISOString()
          }
        }),
        api.get<EmployeeRecord[]>('/hr/employees', { params: { shopId } }),
        api.get<DailySheetRegisterRow[]>('/services/daily-sheets/register', {
          params: {
            shopId,
            limit: 12
          }
        })
      ]);

      setSheet(sheetRes.data);
      setAutoFillPayload(sheetRes.data.autoFillPayload);
      setEmployees(employeesRes.data);
      setRecentSheets(registerRes.data);
      setFeedback(null);
    } catch (error: unknown) {
      const detail = getApiErrorMessage(error, 'Failed to load daily service sheet');
      setFeedback({ type: 'error', message: detail });
    } finally {
      setLoading(false);
    }
  }, [open, selectedDate, shopId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-refresh live figures every 60 seconds while the drawer is open
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = loading || saving;
  }, [loading, saving]);

  useEffect(() => {
    if (!open || !shopId) return;

    const intervalId = setInterval(() => {
      if (busyRef.current) return;
      void (async () => {
        try {
          const res = await api.get<{ autoFillPayload: DailySheetPayload }>('/services/daily-sheets/live', {
            params: { shopId, sheetDate: selectedDate.startOf('day').toISOString() }
          });
          setAutoFillPayload(res.data.autoFillPayload);
          setSheet((current) =>
            current
              ? { ...current, payload: applyAutoFillSnapshot(current.payload, res.data.autoFillPayload) }
              : current
          );
        } catch {
          // silently ignore poll errors — full reload on next manual action
        }
      })();
    }, 60_000);

    return () => clearInterval(intervalId);
  }, [open, shopId, selectedDate]); // eslint-disable-line react-hooks/exhaustive-deps

  const updateSheet = useCallback((updater: (current: DailySheetRecord) => DailySheetRecord) => {
    setSheet((current) => (current ? updater(current) : current));
  }, []);

  const saveSheet = useCallback(
    async (printAfter?: PaperSize) => {
      if (!sheet) {
        return;
      }

      setSaving(true);
      try {
        const response = await api.post<DailySheetRecord>('/services/daily-sheets', {
          shopId,
          sheetDate: selectedDate.startOf('day').toISOString(),
          paperSize: printAfter ?? sheet.paperSize,
          payload: sheet.payload
        });

        setSheet(response.data);
        setAutoFillPayload(response.data.autoFillPayload);
        setFeedback({ type: 'success', message: `Daily sheet ${response.data.sheetNo ?? ''} saved.`.trim() });
        message.success('Daily service sheet saved');
        void load();

        if (printAfter && response.data.id) {
          await openPrintDocument(`/services/daily-sheets/${response.data.id}/print?paperSize=${printAfter}`);
        }
      } catch (error: unknown) {
        const detail = getApiErrorMessage(error, 'Failed to save daily service sheet');
        setFeedback({ type: 'error', message: detail });
      } finally {
        setSaving(false);
      }
    },
    [load, selectedDate, sheet, shopId]
  );

  const applyLiveFigures = useCallback(() => {
    if (!autoFillPayload) {
      message.info('Live figures are still loading.');
      return;
    }

    updateSheet((current) => ({
      ...current,
      payload: applyAutoFillSnapshot(current.payload, autoFillPayload)
    }));
    message.success('Live daily figures refreshed');
  }, [autoFillPayload, updateSheet]);

  const updateManagementAssignment = useCallback(
    (key: keyof DailySheetPayload['managementAssignments'], employeeId?: string | null) => {
      updateSheet((current) => ({
        ...current,
        payload: {
          ...current.payload,
          managementAssignments: {
            ...current.payload.managementAssignments,
            [key]: resolveEmployee(employeeId)
          }
        }
      }));
    },
    [resolveEmployee, updateSheet]
  );

  const updateSupportingRole = useCallback(
    (key: keyof DailySheetPayload['supportingRoles'], employeeId?: string | null) => {
      updateSheet((current) => ({
        ...current,
        payload: {
          ...current.payload,
          supportingRoles: {
            ...current.payload.supportingRoles,
            [key]: resolveEmployee(employeeId)
          }
        }
      }));
    },
    [resolveEmployee, updateSheet]
  );

  const mechanicColumns = useMemo(
    () => [
      {
        title: 'Lift',
        dataIndex: 'slotNo',
        width: 72,
        render: (value: number) => <strong>{value}</strong>
      },
      {
        title: 'Mechanic',
        render: (_: unknown, row: MechanicSlot) => (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={row.closed ? 'Closed' : 'Select mechanic'}
            disabled={row.closed}
            value={row.primary?.employeeId ?? undefined}
            options={employeeOptions}
            style={{ width: '100%' }}
            onChange={(value) =>
              updateSheet((current) => ({
                ...current,
                payload: {
                  ...current.payload,
                  mechanicSlots: current.payload.mechanicSlots.map((slot) =>
                    slot.slotNo === row.slotNo
                      ? {
                          ...slot,
                          primary: resolveEmployee(value)
                        }
                      : slot
                  )
                }
              }))
            }
          />
        )
      },
      {
        title: 'Helper',
        render: (_: unknown, row: MechanicSlot) => (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            placeholder={row.closed ? 'Closed' : 'Select helper'}
            disabled={row.closed}
            value={row.helper?.employeeId ?? undefined}
            options={employeeOptions}
            style={{ width: '100%' }}
            onChange={(value) =>
              updateSheet((current) => ({
                ...current,
                payload: {
                  ...current.payload,
                  mechanicSlots: current.payload.mechanicSlots.map((slot) =>
                    slot.slotNo === row.slotNo
                      ? {
                          ...slot,
                          helper: resolveEmployee(value)
                        }
                      : slot
                  )
                }
              }))
            }
          />
        )
      },
      {
        title: 'Closed',
        width: 88,
        render: (_: unknown, row: MechanicSlot) => (
          <Checkbox
            checked={row.closed}
            onChange={(event) =>
              updateSheet((current) => ({
                ...current,
                payload: {
                  ...current.payload,
                  mechanicSlots: current.payload.mechanicSlots.map((slot) =>
                    slot.slotNo === row.slotNo
                      ? {
                          ...slot,
                          closed: event.target.checked,
                          primary: event.target.checked ? null : slot.primary,
                          helper: event.target.checked ? null : slot.helper
                        }
                      : slot
                  )
                }
              }))
            }
          />
        )
      }
    ],
    [employeeOptions, resolveEmployee, updateSheet]
  );

  return (
    <Drawer
      title="Service Daily Sheet"
      open={open}
      onClose={onClose}
      width={1200}
      destroyOnHidden={false}
      extra={
        <Space wrap>
          <Button onClick={() => void load()} disabled={loading || saving}>
            Reload
          </Button>
          <Button onClick={applyLiveFigures} disabled={!sheet || !autoFillPayload || loading || saving}>
            Refresh Live Figures
          </Button>
          <Button onClick={() => void saveSheet('A5')} loading={saving}>
            Save & Print A5
          </Button>
          <Button onClick={() => void saveSheet('A4')} loading={saving}>
            Save & Print A4
          </Button>
          <Button type="primary" onClick={() => void saveSheet()} loading={saving}>
            Save Sheet
          </Button>
        </Space>
      }
    >
      {feedback ? (
        <Alert
          style={{ marginBottom: 16 }}
          type={feedback.type}
          showIcon
          closable
          message={feedback.message}
          onClose={() => setFeedback(null)}
        />
      ) : null}

      <Alert
        style={{ marginBottom: 16 }}
        type="info"
        showIcon
        message="Live figures can be pulled in for service counts, billed parts and labour, receivable collection, expenses, discounts, online receipts, returns, scrap, and stock transfers."
        description="Use Refresh Live Figures whenever the day changes. Staff assignments, card rows, slips, and notes stay in manager control, while expense rows refresh from the day’s actual expense postings."
      />

      <Card style={{ marginBottom: 16 }}>
        <Space wrap size={[12, 12]} style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space wrap size={[12, 12]}>
            <DatePicker
              value={selectedDate}
              allowClear={false}
              onChange={(value) => setSelectedDate(value ?? dayjs())}
              format="DD-MMM-YYYY"
            />
            <Select
              value={sheet?.paperSize ?? 'A4'}
              style={{ width: 120 }}
              options={[
                { label: 'A4', value: 'A4' },
                { label: 'A5', value: 'A5' }
              ]}
              onChange={(value: PaperSize) =>
                updateSheet((current) => ({
                  ...current,
                  paperSize: value
                }))
              }
            />
          </Space>

          {sheet ? (
            <Descriptions size="small" column={3}>
              <Descriptions.Item label="Shop">{shopName}</Descriptions.Item>
              <Descriptions.Item label="Sheet No">{sheet.sheetNo ?? 'Draft'}</Descriptions.Item>
              <Descriptions.Item label="Updated">
                {sheet.updatedAt ? dayjs(sheet.updatedAt).format('DD-MMM-YYYY hh:mm A') : '—'}
              </Descriptions.Item>
            </Descriptions>
          ) : null}
        </Space>
      </Card>

      {sheet ? (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card title="Recent Daily Sheets" loading={loading}>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={recentSheets}
              locale={{ emptyText: 'No saved daily sheets yet for this shop.' }}
              columns={[
                {
                  title: 'Date',
                  dataIndex: 'sheetDate',
                  width: 130,
                  render: (value: string) => dayjs(value).format('DD-MMM-YYYY')
                },
                { title: 'Sheet', dataIndex: 'sheetNo', width: 120 },
                { title: 'Paper', dataIndex: 'paperSize', width: 90 },
                {
                  title: 'Updated',
                  dataIndex: 'updatedAt',
                  width: 180,
                  render: (value: string) => dayjs(value).format('DD-MMM-YYYY hh:mm A')
                },
                {
                  title: 'By',
                  width: 170,
                  render: (_: unknown, row: DailySheetRegisterRow) => row.updatedBy?.fullName ?? row.createdBy?.fullName ?? '—'
                },
                {
                  title: 'Actions',
                  width: 240,
                  render: (_: unknown, row: DailySheetRegisterRow) => (
                    <Space wrap size={6}>
                      <Button size="small" onClick={() => setSelectedDate(dayjs(row.sheetDate))}>
                        Open
                      </Button>
                      <Button
                        size="small"
                        onClick={() => void openPrintDocument(`/services/daily-sheets/${row.id}/print?paperSize=A5`)}
                      >
                        Print A5
                      </Button>
                      <Button
                        size="small"
                        onClick={() => void openPrintDocument(`/services/daily-sheets/${row.id}/print?paperSize=A4`)}
                      >
                        Print A4
                      </Button>
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          <Row gutter={[16, 16]}>
            <Col xs={24} lg={8}>
              <Card title="Bank Details" loading={loading}>
                <Space direction="vertical" style={{ width: '100%' }} size={12}>
                  <div>
                    <Typography.Text style={{ display: 'block', marginBottom: 6 }}>Bank</Typography.Text>
                    <Input
                      value={sheet.payload.bankDetails.bankName}
                      onChange={(event) =>
                        updateSheet((current) => ({
                          ...current,
                          payload: {
                            ...current.payload,
                            bankDetails: {
                              ...current.payload.bankDetails,
                              bankName: event.target.value
                            }
                          }
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Typography.Text style={{ display: 'block', marginBottom: 6 }}>Account Name</Typography.Text>
                    <Input
                      value={sheet.payload.bankDetails.accountName}
                      onChange={(event) =>
                        updateSheet((current) => ({
                          ...current,
                          payload: {
                            ...current.payload,
                            bankDetails: {
                              ...current.payload.bankDetails,
                              accountName: event.target.value
                            }
                          }
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Typography.Text style={{ display: 'block', marginBottom: 6 }}>Account Number</Typography.Text>
                    <Input
                      value={sheet.payload.bankDetails.accountNumber}
                      onChange={(event) =>
                        updateSheet((current) => ({
                          ...current,
                          payload: {
                            ...current.payload,
                            bankDetails: {
                              ...current.payload.bankDetails,
                              accountNumber: event.target.value
                            }
                          }
                        }))
                      }
                    />
                  </div>
                </Space>
              </Card>
            </Col>

            <Col xs={24} lg={16}>
              <Card title="Management & Support Roles" loading={loading}>
                <Row gutter={[16, 16]}>
                  <Col xs={24} md={12}>
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      {MANAGEMENT_FIELDS.map((field) => (
                        <div key={field.key}>
                          <Typography.Text style={{ display: 'block', marginBottom: 6 }}>{field.label}</Typography.Text>
                          <Select
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            value={sheet.payload.managementAssignments[field.key]?.employeeId ?? undefined}
                            options={employeeOptions}
                            style={{ width: '100%' }}
                            onChange={(value) => updateManagementAssignment(field.key, value)}
                          />
                        </div>
                      ))}
                    </Space>
                  </Col>

                  <Col xs={24} md={12}>
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      {SUPPORTING_ROLE_FIELDS.map((field) => (
                        <div key={field.key}>
                          <Typography.Text style={{ display: 'block', marginBottom: 6 }}>{field.label}</Typography.Text>
                          <Select
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            value={sheet.payload.supportingRoles[field.key]?.employeeId ?? undefined}
                            options={employeeOptions}
                            style={{ width: '100%' }}
                            onChange={(value) => updateSupportingRole(field.key, value)}
                          />
                        </div>
                      ))}
                    </Space>
                  </Col>
                </Row>
              </Card>
            </Col>
          </Row>

          <Card title="Lift + Mechanic Assignment" loading={loading}>
            <Table
              size="small"
              pagination={false}
              rowKey="slotNo"
              dataSource={sheet.payload.mechanicSlots}
              columns={mechanicColumns}
            />
          </Card>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <Card
                title="Expense Rows"
                loading={loading}
                extra={<Typography.Text type="secondary" style={{ fontSize: 12 }}>Auto-filled from system • updates every 60 s</Typography.Text>}
              >
                <Table
                  size="small"
                  pagination={false}
                  rowKey="sr"
                  dataSource={sheet.payload.expenses.filter((r) => r.label?.trim() || r.amount !== null)}
                  locale={{ emptyText: 'No expenses recorded for this date' }}
                  columns={[
                    { title: 'Sr', dataIndex: 'sr', width: 50 },
                    { title: 'Expense', dataIndex: 'label' },
                    {
                      title: 'Amount',
                      width: 130,
                      align: 'right' as const,
                      render: (_: unknown, row: ExpenseRow) => (
                        <Typography.Text strong>
                          {row.amount !== null ? Number(row.amount).toFixed(2) : '—'}
                        </Typography.Text>
                      )
                    }
                  ]}
                />
              </Card>
            </Col>

            <Col xs={24} xl={12}>
              <Card title="Card / Payment Table" loading={loading}>
                <Table
                  size="small"
                  pagination={false}
                  rowKey="sr"
                  dataSource={sheet.payload.cardEntries}
                  columns={[
                    { title: '#', dataIndex: 'sr', width: 56 },
                    {
                      title: 'Card #',
                      render: (_: unknown, row: CardEntryRow) => (
                        <Input
                          value={row.leftCardNo}
                          onChange={(event) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                cardEntries: current.payload.cardEntries.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, leftCardNo: event.target.value } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Amount',
                      width: 120,
                      render: (_: unknown, row: CardEntryRow) => (
                        <InputNumber
                          min={0}
                          style={{ width: '100%' }}
                          value={row.leftAmount ?? null}
                          onChange={(value) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                cardEntries: current.payload.cardEntries.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, leftAmount: typeof value === 'number' ? value : null } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Card #',
                      render: (_: unknown, row: CardEntryRow) => (
                        <Input
                          value={row.rightCardNo}
                          onChange={(event) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                cardEntries: current.payload.cardEntries.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, rightCardNo: event.target.value } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Amount',
                      width: 120,
                      render: (_: unknown, row: CardEntryRow) => (
                        <InputNumber
                          min={0}
                          style={{ width: '100%' }}
                          value={row.rightAmount ?? null}
                          onChange={(value) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                cardEntries: current.payload.cardEntries.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, rightAmount: typeof value === 'number' ? value : null } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    }
                  ]}
                />

                <Descriptions size="small" column={3} style={{ marginTop: 12 }}>
                  <Descriptions.Item label="Left Total">
                    {toDisplayValue(sheet.payload.cardEntries.reduce((sum, row) => sum + Number(row.leftAmount ?? 0), 0))}
                  </Descriptions.Item>
                  <Descriptions.Item label="Right Total">
                    {toDisplayValue(sheet.payload.cardEntries.reduce((sum, row) => sum + Number(row.rightAmount ?? 0), 0))}
                  </Descriptions.Item>
                  <Descriptions.Item label="Grand Total">
                    {toDisplayValue(
                      sheet.payload.cardEntries.reduce(
                        (sum, row) => sum + Number(row.leftAmount ?? 0) + Number(row.rightAmount ?? 0),
                        0
                      )
                    )}
                  </Descriptions.Item>
                </Descriptions>
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <NumericSection
                title="Financial Summary"
                fields={FINANCIAL_SUMMARY_FIELDS}
                values={sheet.payload.financialSummary}
                onChange={(key, value) =>
                  updateSheet((current) => ({
                    ...current,
                    payload: {
                      ...current.payload,
                      financialSummary: {
                        ...current.payload.financialSummary,
                        [key]: value
                      }
                    }
                  }))
                }
              />
            </Col>
            <Col xs={24} xl={12}>
              <NumericSection
                title="Revenue / Operations"
                fields={OPERATIONS_FIELDS}
                values={sheet.payload.operationsBreakdown}
                onChange={(key, value) =>
                  updateSheet((current) => ({
                    ...current,
                    payload: {
                      ...current.payload,
                      operationsBreakdown: {
                        ...current.payload.operationsBreakdown,
                        [key]: value
                      }
                    }
                  }))
                }
              />
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <NumericSection
                title="Expense / Cash Flow"
                fields={CASH_FLOW_FIELDS}
                values={sheet.payload.cashFlowBreakdown}
                onChange={(key, value) =>
                  updateSheet((current) => ({
                    ...current,
                    payload: {
                      ...current.payload,
                      cashFlowBreakdown: {
                        ...current.payload.cashFlowBreakdown,
                        [key]: value
                      }
                    }
                  }))
                }
              />
            </Col>
            <Col xs={24} xl={12}>
              <Card title="Advance Register" loading={loading}>
                <Table
                  size="small"
                  pagination={false}
                  rowKey="sr"
                  dataSource={sheet.payload.advances}
                  columns={[
                    { title: 'Sr', dataIndex: 'sr', width: 56 },
                    {
                      title: 'Name / Code',
                      render: (_: unknown, row: AdvanceRow) => (
                        <Input
                          value={row.nameCode}
                          onChange={(event) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                advances: current.payload.advances.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, nameCode: event.target.value } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Amount',
                      width: 160,
                      render: (_: unknown, row: AdvanceRow) => (
                        <InputNumber
                          min={0}
                          style={{ width: '100%' }}
                          value={row.amount ?? null}
                          onChange={(value) =>
                            updateSheet((current) => ({
                              ...current,
                              payload: {
                                ...current.payload,
                                advances: current.payload.advances.map((entry) =>
                                  entry.sr === row.sr ? { ...entry, amount: typeof value === 'number' ? value : null } : entry
                                )
                              }
                            }))
                          }
                        />
                      )
                    }
                  ]}
                />
              </Card>
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <NumericSection
                title="Attendance / Job Cards"
                fields={ATTENDANCE_FIELDS}
                values={sheet.payload.attendanceSummary}
                onChange={(key, value) =>
                  updateSheet((current) => ({
                    ...current,
                    payload: {
                      ...current.payload,
                      attendanceSummary: {
                        ...current.payload.attendanceSummary,
                        [key]: value
                      }
                    }
                  }))
                }
              />
            </Col>
            <Col xs={24} xl={12}>
              <NumericSection
                title="C.T Summary"
                fields={CT_FIELDS}
                values={sheet.payload.ctSummary}
                onChange={(key, value) =>
                  updateSheet((current) => ({
                    ...current,
                    payload: {
                      ...current.payload,
                      ctSummary: {
                        ...current.payload.ctSummary,
                        [key]: value
                      }
                    }
                  }))
                }
              />
            </Col>
          </Row>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={12}>
              <Card title="Supporting Slips" loading={loading}>
                <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  {sheet.payload.supportingSlips.map((slip, index) => (
                    <Checkbox
                      key={`${slip.label}-${index}`}
                      checked={slip.checked}
                      onChange={(event) =>
                        updateSheet((current) => ({
                          ...current,
                          payload: {
                            ...current.payload,
                            supportingSlips: current.payload.supportingSlips.map((entry, entryIndex) =>
                              entryIndex === index ? { ...entry, checked: event.target.checked } : entry
                            )
                          }
                        }))
                      }
                    >
                      {slip.label}
                    </Checkbox>
                  ))}
                </Space>
              </Card>
            </Col>

            <Col xs={24} xl={12}>
              <Card title="Notes" loading={loading}>
                <Input.TextArea
                  rows={12}
                  value={sheet.payload.notes}
                  onChange={(event) =>
                    updateSheet((current) => ({
                      ...current,
                      payload: {
                        ...current.payload,
                        notes: event.target.value
                      }
                    }))
                  }
                />
              </Card>
            </Col>
          </Row>
        </Space>
      ) : (
        <Card loading={loading}>
          <Typography.Text type="secondary">Preparing the daily service sheet for {shopName}.</Typography.Text>
        </Card>
      )}
    </Drawer>
  );
}
