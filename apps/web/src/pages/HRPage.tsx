import {
  Alert,
  Avatar,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Tree,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import {
  EMPLOYEE_COMPENSATION_TYPE_OPTIONS,
  EMPLOYEE_TARGET_MODE_OPTIONS,
  EMPLOYEE_TARGET_SERVICE_SELECTION_OPTIONS,
  getDepartmentsForShop,
  getDesignationsForShop,
  isAttendanceMarkerDesignation,
  isCroDesignation,
  isManagerialDesignation
} from '../constants/hr';
import { useAuth } from '../context/AuthContext';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';
import { openPrintHtmlDocument } from '../utils/print';
import './HRPage.css';

interface HrFeedback {
  type: 'success' | 'error';
  message: string;
}

type EmployeeDocumentFilter = 'all' | 'needs_attention' | 'ready' | 'missing' | 'expiring_soon' | 'expired';

const EMPLOYEE_DOCUMENT_FILTER_VALUES: EmployeeDocumentFilter[] = [
  'all',
  'needs_attention',
  'ready',
  'missing',
  'expiring_soon',
  'expired'
];

function isEmployeeDocumentFilter(value: string | null): value is EmployeeDocumentFilter {
  return Boolean(value && EMPLOYEE_DOCUMENT_FILTER_VALUES.includes(value as EmployeeDocumentFilter));
}

interface ManagedShopOption {
  id: string;
  code: string;
  name: string;
}

interface EmployeeRecord {
  id: string;
  employeeNo: string;
  fullName: string;
  phone?: string | null;
  email?: string | null;
  photoDataUrl?: string | null;
  cnic?: string | null;
  cnicExpiryDate?: string | null;
  dateOfBirth?: string | null;
  address?: string | null;
  fatherName?: string | null;
  fatherPhone?: string | null;
  motherName?: string | null;
  motherPhone?: string | null;
  siblingContactNumbers?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelation?: string | null;
  secondaryEmergencyName?: string | null;
  secondaryEmergencyPhone?: string | null;
  secondaryEmergencyRelation?: string | null;
  nationality?: string | null;
  maritalStatus?: string | null;
  bloodGroup?: string | null;
  educationSummary?: string | null;
  previousEmploymentSummary?: string | null;
  referenceName?: string | null;
  referencePhone?: string | null;
  referenceRelation?: string | null;
  medicalNotes?: string | null;
  notes?: string | null;
  department: string;
  designation: string;
  compensationType: 'SALARY' | 'WAGES';
  basicSalary: number | string;
  dailyWage: number | string;
  targetMode: string;
  targetValue?: number | string | null;
  targetServiceSelectionMode?: 'COMBINED' | 'INDIVIDUAL' | null;
  targetServiceTypeIds?: string[];
  attendanceWeightPercent?: number | string;
  targetWeightPercent?: number | string;
  isActive: boolean;
  useInSalesManagerDropdown?: boolean;
  joinDate: string;
  createdAt?: string;
  updatedAt?: string;
  userId?: string | null;
  user?: {
    id: string;
    username: string;
    fullName: string;
    status?: string;
  } | null;
  documents?: EmployeeDocumentSummaryRecord[];
}

interface EmployeeDocumentSummaryRecord {
  id: string;
  employeeId: string;
  documentType: 'CV' | 'CNIC_COPY' | 'CERTIFICATE' | 'CONTRACT' | 'PHOTO_ID' | 'OTHER';
  title: string;
  fileName: string;
  mimeType: string;
  expiryDate?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface EmployeeDocumentRecord {
  id: string;
  employeeId: string;
  documentType: 'CV' | 'CNIC_COPY' | 'CERTIFICATE' | 'CONTRACT' | 'PHOTO_ID' | 'OTHER';
  title: string;
  fileName: string;
  mimeType: string;
  fileDataUrl: string;
  expiryDate?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

type EmployeeDocumentLike = Pick<
  EmployeeDocumentRecord,
  'id' | 'employeeId' | 'documentType' | 'title' | 'fileName' | 'mimeType' | 'expiryDate' | 'notes' | 'createdAt' | 'updatedAt'
>;

interface EmployeeDocumentRequirement {
  documentType: EmployeeDocumentRecord['documentType'];
  label: string;
  reason: string;
}

function getEmployeeFileRequestPath(fileRef: string) {
  if (!fileRef || fileRef.startsWith('data:') || fileRef.startsWith('blob:')) {
    return null;
  }

  if (fileRef.startsWith('/api/')) {
    return fileRef.slice('/api'.length);
  }

  if (fileRef.startsWith('/hr/')) {
    return fileRef;
  }

  if (fileRef.startsWith('http://') || fileRef.startsWith('https://')) {
    try {
      const url = new URL(fileRef);
      const apiIndex = url.pathname.indexOf('/api/');
      if (apiIndex >= 0) {
        return `${url.pathname.slice(apiIndex + '/api'.length)}${url.search}`;
      }
    } catch {
      return null;
    }
  }

  return null;
}

async function createEmployeeFileObjectUrl(doc: EmployeeDocumentRecord) {
  const requestPath = getEmployeeFileRequestPath(doc.fileDataUrl);
  if (!requestPath) {
    return { url: doc.fileDataUrl, revoke: false };
  }

  const response = await api.get<Blob>(requestPath, { responseType: 'blob' });
  const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: doc.mimeType || 'application/octet-stream' });
  return { url: URL.createObjectURL(blob), revoke: true };
}

interface EmployeeDocumentComplianceItem extends EmployeeDocumentRequirement {
  status: 'ok' | 'missing' | 'expired' | 'expiring_soon';
  matchedDocument?: EmployeeDocumentLike;
  expiryDate?: string | null;
}

interface EmployeeDocumentComplianceSummary {
  items: EmployeeDocumentComplianceItem[];
  status: 'ready' | 'missing' | 'expired' | 'expiring_soon';
  missingCount: number;
  expiredCount: number;
  expiringSoonCount: number;
  readyCount: number;
}

interface AttendanceRecord {
  id: string;
  attendanceDate: string;
  status: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'SHORT_LEAVE' | 'LEAVE';
  shortLeaveHours?: number | string | null;
  notes?: string | null;
  employee: EmployeeRecord;
}

interface PayrollRecord {
  id: string;
  payrollMonth: string;
  attendanceUnits: number | string;
  attendanceComponent: number | string;
  targetComponent: number | string;
  targetMetricValue: number | string;
  targetProgressPercent: number | string;
  allowances: number | string;
  deductions: number | string;
  netSalary: number | string;
  status: string;
  employee: EmployeeRecord;
}

interface AttendanceLockState {
  locked: boolean;
  cutoffLabel: string;
  shopCode: string;
  attendanceDate?: string;
  status?: 'NOT_REQUIRED' | 'NOT_OPENED' | 'OPEN' | 'SUBMITTED';
  opened?: boolean;
  submitted?: boolean;
  hasSavedDraft?: boolean;
  readyForOperations?: boolean;
  needsOpen?: boolean;
  needsSubmit?: boolean;
  currentUserOwnsSession?: boolean;
  currentUserCanOpen?: boolean;
  currentUserCanSave?: boolean;
  currentUserCanSubmit?: boolean;
  currentUserCanOverride?: boolean;
  openedByName?: string | null;
  openedAt?: string | null;
  submittedByName?: string | null;
  submittedAt?: string | null;
  lastSavedByName?: string | null;
  lastSavedAt?: string | null;
  reopenedByName?: string | null;
  reopenedAt?: string | null;
  reopenReason?: string | null;
  openedAfterCutoff?: boolean;
  submissionWindowExpired?: boolean;
  submissionDeadlineAt?: string | null;
  submissionDeadlineLabel?: string | null;
  openingTimeLabel?: string;
  closingTimeLabel?: string;
  blockingTitle?: string;
  blockingMessage?: string;
}

interface LeaveApplicationRecord {
  id: string;
  leaveDate: string;
  leaveType: 'LEAVE' | 'HALF_DAY' | 'SHORT_LEAVE';
  shortLeaveHours?: number | string | null;
  reason: string;
  approverLane: 'SERVICE_MANAGER' | 'PARTS_MANAGER' | 'ADMIN';
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNotes?: string | null;
  employee: EmployeeRecord;
  requestedBy?: {
    id: string;
    username: string;
    fullName: string;
  } | null;
  reviewedBy?: {
    id: string;
    username: string;
    fullName: string;
  } | null;
}

interface LinkableUser {
  id: string;
  username: string;
  fullName: string;
  employeeProfile?: {
    id: string;
    shopId: string;
    fullName: string;
  } | null;
}

interface ServiceTypeOption {
  id: string;
  name: string;
}

interface HierarchyEmployee {
  id: string;
  fullName: string;
  designation: string;
  department: string;
  managerId?: string | null;
}

interface ApprovalRecord {
  id: string;
  requestNo?: string | null;
  type: string;
  requester?: { id: string; fullName: string } | null;
  reason?: string | null;
  payload?: Record<string, unknown> | null;
  createdAt: string;
  status: string;
}

interface AttendanceDraftRow {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  designation: string;
  status?: AttendanceRecord['status'];
  shortLeaveHours?: number;
  notes?: string;
}

function formatMoney(value: number | string | null | undefined) {
  return Number(value ?? 0).toFixed(2);
}

const EMPLOYEE_MARITAL_STATUS_OPTIONS = [
  { value: 'SINGLE', label: 'Single' },
  { value: 'MARRIED', label: 'Married' },
  { value: 'DIVORCED', label: 'Divorced' },
  { value: 'SEPARATED', label: 'Separated' },
  { value: 'WIDOWED', label: 'Widowed' }
];

const EMPLOYEE_BLOOD_GROUP_OPTIONS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((value) => ({
  value,
  label: value
}));

const EMPLOYEE_DOCUMENT_TYPE_OPTIONS = [
  { value: 'CV', label: 'CV / Resume' },
  { value: 'CNIC_COPY', label: 'CNIC Copy' },
  { value: 'CERTIFICATE', label: 'Certificate' },
  { value: 'CONTRACT', label: 'Contract / Letter' },
  { value: 'PHOTO_ID', label: 'Photo ID / Misc. ID' },
  { value: 'OTHER', label: 'Other' }
] as const;

const DOCUMENT_EXPIRY_SOON_DAYS = 30;

function escapePrintHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function printFieldValue(value?: string | number | boolean | null, options?: { blankLabel?: string }) {
  if (value === null || value === undefined || String(value).trim().length === 0) {
    return `<span class="employee-print__blank">${escapePrintHtml(options?.blankLabel ?? '________________________________')}</span>`;
  }
  return escapePrintHtml(String(value));
}

function printFieldCell(label: string, value?: string | number | boolean | null, options?: { blankLabel?: string; fullWidth?: boolean }) {
  return `
    <div class="employee-print__field${options?.fullWidth ? ' employee-print__field--full' : ''}">
      <div class="employee-print__label">${escapePrintHtml(label)}</div>
      <div class="employee-print__value">${printFieldValue(value, options)}</div>
    </div>
  `;
}

function getTargetLabel(value?: string | null) {
  return EMPLOYEE_TARGET_MODE_OPTIONS.find((option) => option.value === value)?.label ?? value ?? 'Without Target';
}

function getLeaveApproverLaneLabel(value?: LeaveApplicationRecord['approverLane'] | null) {
  switch (value) {
    case 'SERVICE_MANAGER':
      return 'SERVICE MANAGER';
    case 'PARTS_MANAGER':
      return 'PARTS MANAGER';
    default:
      return 'ADMIN';
  }
}

function getEmployeeDocumentTypeLabel(value?: EmployeeDocumentRecord['documentType'] | null) {
  return EMPLOYEE_DOCUMENT_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? value ?? 'Other';
}

function buildEmployeeDocumentRequirements(input: {
  department?: string | null;
  designation?: string | null;
  compensationType?: EmployeeRecord['compensationType'] | null;
}) {
  const department = String(input.department ?? '').trim().toUpperCase();
  const designation = String(input.designation ?? '').trim().toUpperCase();
  const isServiceTechnical =
    ['SERVICE', 'WARRANTY'].includes(department) ||
    /(MECHANIC|ELECTRICIAN|TECHNICIAN|WARRANTY)/.test(designation);
  const isBackOfficeOrManagerial =
    ['ACCOUNTS', 'AUDIT', 'MANAGEMENT', 'ADMINISTRATION', 'APPROVALS', 'HR'].includes(department) ||
    isManagerialDesignation(input.designation);

  const requirements: EmployeeDocumentRequirement[] = [
    {
      documentType: 'CNIC_COPY',
      label: 'CNIC Copy',
      reason: 'Core identity proof for every employee record.'
    },
    {
      documentType: 'PHOTO_ID',
      label: 'Photo ID / Misc. ID',
      reason: 'Basic office identity file for every employee record.'
    }
  ];

  if (input.compensationType === 'SALARY' || isBackOfficeOrManagerial) {
    requirements.push({
      documentType: 'CONTRACT',
      label: 'Contract / Offer Letter',
      reason: 'Required for salaried and management-style positions.'
    });
  }

  if (isServiceTechnical) {
    requirements.push({
      documentType: 'CERTIFICATE',
      label: 'Trade / Qualification Certificate',
      reason: 'Required for service, warranty, and technical staff.'
    });
  }

  if (isBackOfficeOrManagerial) {
    requirements.push({
      documentType: 'CV',
      label: 'CV / Resume',
      reason: 'Required for management, HR, accounts, audit, and office roles.'
    });
  }

  return requirements.filter(
    (requirement, index, allRequirements) =>
      allRequirements.findIndex((entry) => entry.documentType === requirement.documentType) === index
  );
}

function getDocumentExpiryStatus(expiryDate?: string | null) {
  if (!expiryDate) {
    return null;
  }

  const expiry = dayjs(expiryDate);
  if (!expiry.isValid()) {
    return null;
  }
  if (expiry.endOf('day').isBefore(dayjs())) {
    return 'expired' as const;
  }
  if (expiry.diff(dayjs().startOf('day'), 'day') <= DOCUMENT_EXPIRY_SOON_DAYS) {
    return 'expiring_soon' as const;
  }
  return 'ok' as const;
}

function buildEmployeeDocumentCompliance(employee: EmployeeRecord, documents: EmployeeDocumentLike[]) {
  return buildEmployeeDocumentRequirements(employee).map((requirement) => {
    const matchingDocument = documents
      .filter((documentRecord) => documentRecord.documentType === requirement.documentType)
      .sort((left, right) => {
        const leftExpiry = left.expiryDate ? dayjs(left.expiryDate).valueOf() : 0;
        const rightExpiry = right.expiryDate ? dayjs(right.expiryDate).valueOf() : 0;
        return rightExpiry - leftExpiry || dayjs(right.createdAt).valueOf() - dayjs(left.createdAt).valueOf();
      })[0];

    const expiryDate =
      requirement.documentType === 'CNIC_COPY'
        ? employee.cnicExpiryDate ?? matchingDocument?.expiryDate ?? null
        : matchingDocument?.expiryDate ?? null;
    const expiryStatus = getDocumentExpiryStatus(expiryDate);

    return {
      ...requirement,
      matchedDocument: matchingDocument,
      expiryDate,
      status: matchingDocument
        ? expiryStatus === 'expired'
          ? 'expired'
          : expiryStatus === 'expiring_soon'
            ? 'expiring_soon'
            : 'ok'
        : 'missing'
    } satisfies EmployeeDocumentComplianceItem;
  });
}

function getDocumentComplianceTag(item: EmployeeDocumentComplianceItem) {
  if (item.status === 'ok') {
    return <Tag color="green">READY</Tag>;
  }
  if (item.status === 'expired') {
    return <Tag color="red">EXPIRED</Tag>;
  }
  if (item.status === 'expiring_soon') {
    return <Tag color="orange">EXPIRING SOON</Tag>;
  }
  return <Tag color="default">MISSING</Tag>;
}

function buildEmployeeDocumentComplianceSummary(employee: EmployeeRecord) {
  const items = buildEmployeeDocumentCompliance(employee, employee.documents ?? []);
  const summary = items.reduce(
    (counts, item) => {
      if (item.status === 'missing') {
        counts.missingCount += 1;
      } else if (item.status === 'expired') {
        counts.expiredCount += 1;
      } else if (item.status === 'expiring_soon') {
        counts.expiringSoonCount += 1;
      } else {
        counts.readyCount += 1;
      }
      return counts;
    },
    { missingCount: 0, expiredCount: 0, expiringSoonCount: 0, readyCount: 0 }
  );

  const status =
    summary.expiredCount > 0
      ? 'expired'
      : summary.missingCount > 0
        ? 'missing'
        : summary.expiringSoonCount > 0
          ? 'expiring_soon'
          : 'ready';

  return {
    items,
    status,
    ...summary
  } satisfies EmployeeDocumentComplianceSummary;
}

function getEmployeeCompliancePriority(status: EmployeeDocumentComplianceSummary['status']) {
  if (status === 'expired') {
    return 0;
  }
  if (status === 'missing') {
    return 1;
  }
  if (status === 'expiring_soon') {
    return 2;
  }
  return 3;
}

function getEmployeeInitials(name?: string | null) {
  const parts = String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || 'EMP';
}

function buildAttendanceDraftRows(
  employees: EmployeeRecord[],
  attendanceRecords: AttendanceRecord[],
  attendanceDate: string
): AttendanceDraftRow[] {
  const todayRecordMap = new Map(
    attendanceRecords
      .filter((record) => dayjs(record.attendanceDate).format('YYYY-MM-DD') === attendanceDate)
      .map((record) => [record.employee.id, record])
  );

  return sortByText(
    employees.filter((employee) => employee.isActive !== false),
    (employee) => `${employee.employeeNo} ${employee.fullName}`
  ).map((employee) => {
    const todayRecord = todayRecordMap.get(employee.id);
    return {
      employeeId: employee.id,
      employeeNo: employee.employeeNo,
      fullName: employee.fullName,
      designation: employee.designation,
      status: todayRecord?.status,
      shortLeaveHours: todayRecord?.shortLeaveHours != null ? Number(todayRecord.shortLeaveHours) : undefined,
      notes: todayRecord?.notes ?? undefined
    } satisfies AttendanceDraftRow;
  });
}

export function HRPage() {
  const location = useLocation();
  const { selectedShopId, user, shops } = useAuth();
  const [employeeForm] = Form.useForm();
  const [employeeEditForm] = Form.useForm();
  const [employeeDocumentForm] = Form.useForm();
  const [payrollForm] = Form.useForm();
  const [payrollPayForm] = Form.useForm();
  const [leaveForm] = Form.useForm();

  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceTypeOption[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaveApplications, setLeaveApplications] = useState<LeaveApplicationRecord[]>([]);
  const [payroll, setPayroll] = useState<PayrollRecord[]>([]);
  const [linkableUsers, setLinkableUsers] = useState<LinkableUser[]>([]);
  const [attendanceDraftRows, setAttendanceDraftRows] = useState<AttendanceDraftRow[]>([]);
  const [attendanceLock, setAttendanceLock] = useState<AttendanceLockState | null>(null);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeDocumentFilter, setEmployeeDocumentFilter] = useState<EmployeeDocumentFilter>('all');
  const [attendanceSearch, setAttendanceSearch] = useState('');
  const [payrollSearch, setPayrollSearch] = useState('');
  const [employeeEditTarget, setEmployeeEditTarget] = useState<EmployeeRecord | null>(null);
  const [employeeDetailTarget, setEmployeeDetailTarget] = useState<EmployeeRecord | null>(null);
  const [payrollPayTarget, setPayrollPayTarget] = useState<PayrollRecord | null>(null);
  const [employeeDocuments, setEmployeeDocuments] = useState<EmployeeDocumentRecord[]>([]);
  const [employeeDocumentsLoading, setEmployeeDocumentsLoading] = useState(false);
  const [employeeEditSubmitting, setEmployeeEditSubmitting] = useState(false);
  const [employeeDocumentSubmitting, setEmployeeDocumentSubmitting] = useState(false);
  const [payrollPaySubmitting, setPayrollPaySubmitting] = useState(false);
  const [attendanceSubmitting, setAttendanceSubmitting] = useState(false);
  const [attendanceSaving, setAttendanceSaving] = useState(false);
  const [attendanceOpening, setAttendanceOpening] = useState(false);
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveReviewingId, setLeaveReviewingId] = useState<string | null>(null);
  const [pageFeedback, setPageFeedback] = useState<HrFeedback | null>(null);
  const [employeeFeedback, setEmployeeFeedback] = useState<HrFeedback | null>(null);
  const [employeeEditFeedback, setEmployeeEditFeedback] = useState<HrFeedback | null>(null);
  const [employeeDocumentFeedback, setEmployeeDocumentFeedback] = useState<HrFeedback | null>(null);
  const [attendanceFeedback, setAttendanceFeedback] = useState<HrFeedback | null>(null);
  const [leaveFeedback, setLeaveFeedback] = useState<HrFeedback | null>(null);
  const [payrollFeedback, setPayrollFeedback] = useState<HrFeedback | null>(null);
  const [payrollFundingContext, setPayrollFundingContext] = useState<any | null>(null);
  const [payrollFundingLoading, setPayrollFundingLoading] = useState(false);
  const [payrollManageShops, setPayrollManageShops] = useState<ManagedShopOption[]>([]);
  const [payrollManageShopsLoading, setPayrollManageShopsLoading] = useState(false);
  const [payrollTargetShopId, setPayrollTargetShopId] = useState('');
  const [employeeSetupOpen, setEmployeeSetupOpen] = useState(false);
  const [employeeDocumentUpload, setEmployeeDocumentUpload] = useState<{ fileName: string; mimeType: string; fileDataUrl: string } | null>(null);
  const highlightedEmployeeId = useMemo(() => new URLSearchParams(location.search).get('highlightEmployeeId') ?? '', [location.search]);
  const autoOpenedEmployeeIdRef = useRef('');

  useEffect(() => {
    const nextSearch = new URLSearchParams(location.search).get('q') ?? '';
    setEmployeeSearch((current) => (current === nextSearch ? current : nextSearch));
  }, [location.search]);

  useEffect(() => {
    const nextDocumentFilter = new URLSearchParams(location.search).get('docStatus');
    const nextValue = isEmployeeDocumentFilter(nextDocumentFilter) ? nextDocumentFilter : 'all';
    setEmployeeDocumentFilter((current) => (current === nextValue ? current : nextValue));
  }, [location.search]);

  // Hierarchy & Approvals tab state
  const [activeTab, setActiveTab] = useState('main');
  useEffect(() => {
    const requestedTab = new URLSearchParams(location.search).get('tab');
    if (requestedTab === 'attendance' || requestedTab === 'main') {
      setActiveTab('main');
    } else if (requestedTab === 'hierarchy') {
      setActiveTab('hierarchy');
    }
  }, [location.search]);

  useEffect(() => {
    if (activeTab !== 'main' || location.hash !== '#attendance-desk') {
      return;
    }

    const scrollTimer = window.setTimeout(() => {
      document.getElementById('attendance-desk')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);

    return () => window.clearTimeout(scrollTimer);
  }, [activeTab, location.hash]);

  const [hierarchyEmployees, setHierarchyEmployees] = useState<HierarchyEmployee[]>([]);
  const [hierarchyLoading, setHierarchyLoading] = useState(false);
  const [hierarchyFeedback, setHierarchyFeedback] = useState<HrFeedback | null>(null);
  const [managerTargetEmployeeId, setManagerTargetEmployeeId] = useState<string | undefined>(undefined);
  const [managerSelectedId, setManagerSelectedId] = useState<string | undefined>(undefined);
  const [managerSubmitting, setManagerSubmitting] = useState(false);
  const [approvals, setApprovals] = useState<ApprovalRecord[]>([]);
  const [approvalsLoading, setApprovalsLoading] = useState(false);
  const [approvalsFeedback, setApprovalsFeedback] = useState<HrFeedback | null>(null);
  const [approvalReviewingId, setApprovalReviewingId] = useState<string | null>(null);
  const [approvalReviewNotes, setApprovalReviewNotes] = useState<Record<string, string>>({});

  const todayInputValue = dayjs().format('YYYY-MM-DD');

  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedShopId) ?? null,
    [selectedShopId, shops]
  );

  const canManageEmployees = Boolean(user?.roles.includes('System Admin') || user?.permissions.includes('hr.manage'));
  const canManageAttendance = Boolean(
    user?.roles.includes('System Admin') ||
      user?.roles.includes('Shop Manager') ||
      user?.permissions.includes('hr.manage') ||
      user?.permissions.includes('inventory.manage') ||
      isAttendanceMarkerDesignation(user?.employeeProfile?.designation)
  );
  const canSubmitLeaveApplications = Boolean(
    user?.roles.includes('System Admin') ||
      user?.roles.includes('Shop Manager') ||
      user?.permissions.includes('hr.manage') ||
      isAttendanceMarkerDesignation(user?.employeeProfile?.designation) ||
      isCroDesignation(user?.employeeProfile?.designation) ||
      isManagerialDesignation(user?.employeeProfile?.designation)
  );
  const canManageCentralPayrollPayment = Boolean(
    user?.roles.includes('System Admin') || (selectedShop?.code === 'MAIN' && user?.permissions.includes('payroll.manage'))
  );
  const payrollScopeShops = useMemo(
    () => (canManageCentralPayrollPayment ? payrollManageShops : shops),
    [canManageCentralPayrollPayment, payrollManageShops, shops]
  );
  const payrollScopedShopId = canManageCentralPayrollPayment ? payrollTargetShopId || selectedShopId : selectedShopId;
  const payrollFormMonth = Form.useWatch('payrollMonth', payrollForm) ?? dayjs().format('YYYY-MM');
  const payrollScopedShop = useMemo(
    () => payrollScopeShops.find((shop) => shop.id === payrollScopedShopId) ?? null,
    [payrollScopeShops, payrollScopedShopId]
  );
  const payrollNeedsAttendanceFinalityNote = useMemo(
    () => dayjs(`${payrollFormMonth}-01`).isSame(dayjs(), 'month'),
    [payrollFormMonth]
  );

  const departmentOptions = useMemo(() => {
    const selectedDefaults = getDepartmentsForShop({
      code: selectedShop?.code,
      supportsServices: selectedShop?.supportsServices,
      supportsSales: selectedShop?.supportsSales
    });
    return sortByText(selectedDefaults, (value) => value).map((value) => ({ value, label: value }));
  }, [selectedShop]);

  const designationOptions = useMemo(() => {
    const selectedDefaults = getDesignationsForShop({
      code: selectedShop?.code,
      supportsServices: selectedShop?.supportsServices,
      supportsSales: selectedShop?.supportsSales
    });
    return sortByText(selectedDefaults, (value) => value).map((value) => ({ value, label: value }));
  }, [selectedShop]);

  const payrollScopeShopOptions = useMemo(
    () =>
      sortByText(payrollScopeShops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [payrollScopeShops]
  );

  const payrollFundingAccountOptions = useMemo(
    () =>
      sortByText(payrollFundingContext?.treasuryAccounts ?? [], (head: any) => `${head.code} - ${head.name}`).map((head: any) => ({
        value: head.id,
        label: `${head.code} - ${head.name} | Available ${Number(head.balance ?? 0).toFixed(2)}`
      })),
    [payrollFundingContext]
  );

  const linkableUserOptions = useMemo(
    () =>
      sortByText(linkableUsers, (entry) => `${entry.fullName} ${entry.username}`).map((entry) => ({
        value: entry.id,
        label: `${entry.fullName} (${entry.username})${entry.employeeProfile ? ' - already linked' : ''}`,
        disabled: Boolean(entry.employeeProfile)
      })),
    [linkableUsers]
  );

  const load = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const requests: Promise<any>[] = [
        api.get('/hr/employees', { params: { shopId: selectedShopId } }),
        api.get('/hr/attendance', { params: { shopId: selectedShopId } }),
        api.get('/hr/leave-applications', { params: { shopId: selectedShopId } }),
        api.get('/hr/payroll', { params: { shopId: payrollScopedShopId || selectedShopId } })
      ];

      if (canManageEmployees) {
        requests.push(api.get('/hr/linkable-users', { params: { shopId: selectedShopId } }));
      }

      const [empRes, attRes, leaveRes, payRes, linkableUsersRes] = await Promise.all(requests);
      const nextEmployees = empRes.data as EmployeeRecord[];
      const attendancePayload = attRes.data as { records: AttendanceRecord[]; lock: AttendanceLockState };
      const nextLeaveApplications = leaveRes.data as LeaveApplicationRecord[];
      setEmployees(nextEmployees);
      setAttendance(attendancePayload.records ?? []);
      setLeaveApplications(nextLeaveApplications ?? []);
      setAttendanceLock(attendancePayload.lock ?? null);
      setPayroll(payRes.data as PayrollRecord[]);
      setLinkableUsers(linkableUsersRes?.data ?? []);

      setAttendanceDraftRows(buildAttendanceDraftRows(nextEmployees, attendancePayload.records ?? [], todayInputValue));
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load HR data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const loadHierarchy = async () => {
    if (!selectedShopId) return;
    try {
      setHierarchyLoading(true);
      setHierarchyFeedback(null);
      const res = await api.get<HierarchyEmployee[]>('/hr/hierarchy', { params: { shopId: selectedShopId } });
      setHierarchyEmployees(res.data ?? []);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load hierarchy');
      setHierarchyFeedback({ type: 'error', message: detail });
    } finally {
      setHierarchyLoading(false);
    }
  };

  const loadApprovals = async () => {
    if (!selectedShopId) return;
    try {
      setApprovalsLoading(true);
      setApprovalsFeedback(null);
      const res = await api.get<ApprovalRecord[]>('/hr/approvals/pending-for-me', { params: { shopId: selectedShopId } });
      setApprovals(res.data ?? []);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load pending approvals');
      setApprovalsFeedback({ type: 'error', message: detail });
    } finally {
      setApprovalsLoading(false);
    }
  };

  const setManager = async () => {
    if (!managerTargetEmployeeId || !managerSelectedId) return;
    try {
      setManagerSubmitting(true);
      setHierarchyFeedback(null);
      await api.put(`/hr/employees/${managerTargetEmployeeId}/manager`, { managerId: managerSelectedId });
      message.success('Manager assigned');
      setManagerTargetEmployeeId(undefined);
      setManagerSelectedId(undefined);
      await loadHierarchy();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to assign manager');
      setHierarchyFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setManagerSubmitting(false);
    }
  };

  const removeManager = async () => {
    if (!managerTargetEmployeeId) return;
    try {
      setManagerSubmitting(true);
      setHierarchyFeedback(null);
      await api.delete(`/hr/employees/${managerTargetEmployeeId}/manager`);
      message.success('Manager removed');
      setManagerTargetEmployeeId(undefined);
      setManagerSelectedId(undefined);
      await loadHierarchy();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to remove manager');
      setHierarchyFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setManagerSubmitting(false);
    }
  };

  const reviewApproval = async (approvalId: string, status: 'APPROVED' | 'REJECTED') => {
    try {
      setApprovalReviewingId(approvalId);
      setApprovalsFeedback(null);
      await api.patch(`/hr/approvals/${approvalId}/review`, {
        status,
        reviewNotes: approvalReviewNotes[approvalId]?.trim() || undefined
      });
      message.success(`Approval ${status === 'APPROVED' ? 'approved' : 'rejected'}`);
      setApprovalReviewNotes((prev) => { const next = { ...prev }; delete next[approvalId]; return next; });
      await loadApprovals();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review approval');
      setApprovalsFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalReviewingId(null);
    }
  };

  useEffect(() => {
    employeeForm.setFieldsValue({
      joinDate: todayInputValue,
      useInSalesManagerDropdown: false,
      compensationType: 'SALARY',
      targetMode: 'NONE',
      targetServiceSelectionMode: 'COMBINED',
      targetServiceTypeIds: [],
      attendanceWeightPercent: 100,
      targetWeightPercent: 0,
      basicSalary: 0,
      dailyWage: 0
    });
  }, [employeeForm, todayInputValue]);

  useEffect(() => {
    if (!selectedShopId || !selectedShop?.supportsServices) {
      setServiceTypes([]);
      return;
    }

    let cancelled = false;
    api
      .get<ServiceTypeOption[]>('/services/types', { params: { shopId: selectedShopId } })
      .then((response) => {
        if (!cancelled) {
          setServiceTypes(response.data ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setServiceTypes([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedShop?.supportsServices, selectedShopId]);

  useEffect(() => {
    load();
  }, [selectedShopId, payrollScopedShopId]);

  useEffect(() => {
    if (activeTab === 'hierarchy') {
      void loadHierarchy();
      void loadApprovals();
    }
  }, [activeTab, selectedShopId]);

  useEffect(() => {
    if (!selectedShopId) {
      setPayrollTargetShopId('');
      return;
    }

    if (!canManageCentralPayrollPayment) {
      setPayrollTargetShopId(selectedShopId);
      return;
    }

    setPayrollTargetShopId((current) => current || selectedShopId);
  }, [canManageCentralPayrollPayment, selectedShopId]);

  useEffect(() => {
    if (!canManageCentralPayrollPayment) {
      setPayrollManageShops([]);
      setPayrollManageShopsLoading(false);
      return;
    }

    let cancelled = false;
    setPayrollManageShopsLoading(true);
    api
      .get<ManagedShopOption[]>('/shops')
      .then((response) => {
        if (!cancelled) {
          setPayrollManageShops(response.data.filter((shop) => shop.id && shop.code && shop.name));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load shop list for payroll management');
          setPayrollFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPayrollManageShopsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCentralPayrollPayment]);

  useEffect(() => {
    if (!payrollScopedShopId || !canManageCentralPayrollPayment) {
      setPayrollFundingContext(null);
      setPayrollFundingLoading(false);
      return;
    }

    let cancelled = false;
    setPayrollFundingLoading(true);
    api
      .get('/finance/expense-context', { params: { shopId: payrollScopedShopId } })
      .then((response) => {
        if (!cancelled) {
          setPayrollFundingContext(response.data);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          const detail = getApiErrorMessage(error, 'Failed to load Main Store payroll funding accounts');
          setPayrollFeedback({ type: 'error', message: detail });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPayrollFundingLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [canManageCentralPayrollPayment, payrollScopedShopId]);

  useEffect(() => {
    const defaultFundingHead = (payrollFundingContext?.treasuryAccounts ?? []).find((head: any) => head.code === 'CASH_ADMIN');
    if (defaultFundingHead && !payrollPayForm.getFieldValue('paidByAccountHeadId')) {
      payrollPayForm.setFieldsValue({ paidByAccountHeadId: defaultFundingHead.id });
    }
  }, [payrollFundingContext, payrollPayForm]);

  const employeeComplianceSummaryById = useMemo(
    () =>
      new Map(
        employees.map((employee) => [
          employee.id,
          buildEmployeeDocumentComplianceSummary(employee)
        ])
      ),
    [employees]
  );

  const employeeDocumentStatusCounts = useMemo(() => {
    return employees.reduce(
      (counts, employee) => {
        const summary = employeeComplianceSummaryById.get(employee.id);
        if (!summary) {
          counts.ready += 1;
          return counts;
        }
        counts[summary.status] += 1;
        return counts;
      },
      { ready: 0, missing: 0, expiring_soon: 0, expired: 0 }
    );
  }, [employeeComplianceSummaryById, employees]);

  const employeeNeedsAttentionCount = useMemo(
    () =>
      employeeDocumentStatusCounts.missing +
      employeeDocumentStatusCounts.expiring_soon +
      employeeDocumentStatusCounts.expired,
    [employeeDocumentStatusCounts]
  );

  const filteredEmployees = useMemo(() => {
    const searchTerm = employeeSearch.trim().toLowerCase();
    return employees
      .filter((employee) => {
      const summary = employeeComplianceSummaryById.get(employee.id);
      if (employeeDocumentFilter === 'needs_attention' && summary?.status === 'ready') {
        return false;
      }
      if (employeeDocumentFilter !== 'all' && employeeDocumentFilter !== 'needs_attention' && summary?.status !== employeeDocumentFilter) {
        return false;
      }

      if (!searchTerm) {
        return true;
      }

      const complianceText = summary
        ? [
            summary.status,
            ...summary.items.flatMap((item) => [item.label, item.status, item.matchedDocument?.title, item.matchedDocument?.fileName])
          ]
        : [];

      return [employee.employeeNo, employee.fullName, employee.department, employee.designation, employee.user?.username, ...complianceText]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm);
    })
      .sort((left, right) => {
        const leftSummary = employeeComplianceSummaryById.get(left.id);
        const rightSummary = employeeComplianceSummaryById.get(right.id);
        const leftPriority = getEmployeeCompliancePriority(leftSummary?.status ?? 'ready');
        const rightPriority = getEmployeeCompliancePriority(rightSummary?.status ?? 'ready');
        if (leftPriority !== rightPriority) {
          return leftPriority - rightPriority;
        }
        return String(left.fullName).localeCompare(String(right.fullName));
      });
  }, [employeeComplianceSummaryById, employeeDocumentFilter, employeeSearch, employees]);

  const filteredAttendance = useMemo(() => {
    const searchTerm = attendanceSearch.trim().toLowerCase();
    if (!searchTerm) {
      return attendance;
    }

    return attendance.filter((record) =>
      [record.attendanceDate, record.employee?.employeeNo, record.employee?.fullName, record.status, record.employee?.designation]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [attendance, attendanceSearch]);

  const filteredPayroll = useMemo(() => {
    const searchTerm = payrollSearch.trim().toLowerCase();
    if (!searchTerm) {
      return payroll;
    }

    return payroll.filter((row) =>
      [row.payrollMonth, row.employee?.employeeNo, row.employee?.fullName, row.netSalary, row.status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [payroll, payrollSearch]);

  const employeeDetailCompliance = useMemo(
    () => (employeeDetailTarget ? buildEmployeeDocumentCompliance(employeeDetailTarget, employeeDocuments) : []),
    [employeeDetailTarget, employeeDocuments]
  );

  const employeeDetailTimeline = useMemo(() => {
    if (!employeeDetailTarget) {
      return [];
    }

    const items: Array<{ key: string; date?: string | null; title: string; detail: string }> = [];

    items.push({
      key: 'joined',
      date: employeeDetailTarget.joinDate,
      title: 'Joined',
      detail: `${employeeDetailTarget.fullName} joined on ${dayjs(employeeDetailTarget.joinDate).format('DD MMM YYYY')}.`
    });

    if (employeeDetailTarget.createdAt) {
      items.push({
        key: 'created',
        date: employeeDetailTarget.createdAt,
        title: 'Employee Record Created',
        detail: `Employee record was created on ${dayjs(employeeDetailTarget.createdAt).format('DD MMM YYYY, hh:mm A')}.`
      });
    }

    if (employeeDetailTarget.updatedAt) {
      items.push({
        key: 'updated',
        date: employeeDetailTarget.updatedAt,
        title: 'Employee Record Updated',
        detail: `Employee record was last updated on ${dayjs(employeeDetailTarget.updatedAt).format('DD MMM YYYY, hh:mm A')}.`
      });
    }

    if (employeeDetailTarget.user) {
      items.push({
        key: 'linked-user',
        date: employeeDetailTarget.updatedAt ?? employeeDetailTarget.createdAt ?? employeeDetailTarget.joinDate,
        title: 'Linked Login User',
        detail: `${employeeDetailTarget.user.fullName} (${employeeDetailTarget.user.username}) is linked to this employee record.`
      });
    }

    employeeDocuments.forEach((documentRecord) => {
      items.push({
        key: `document-${documentRecord.id}`,
        date: documentRecord.createdAt,
        title: `${getEmployeeDocumentTypeLabel(documentRecord.documentType)} Added`,
        detail: `${documentRecord.title} was uploaded on ${dayjs(documentRecord.createdAt).format('DD MMM YYYY, hh:mm A')}.`
      });
    });

    return items.sort((left, right) => dayjs(right.date ?? 0).valueOf() - dayjs(left.date ?? 0).valueOf());
  }, [employeeDetailTarget, employeeDocuments]);

  const attendanceSummary = useMemo(() => {
    const summary = {
      total: attendanceDraftRows.length,
      pending: 0,
      present: 0,
      shortLeave: 0,
      halfDay: 0,
      leave: 0,
      absent: 0
    };

    for (const row of attendanceDraftRows) {
      switch (row.status) {
        case 'PRESENT':
          summary.present += 1;
          break;
        case 'SHORT_LEAVE':
          summary.shortLeave += 1;
          break;
        case 'HALF_DAY':
          summary.halfDay += 1;
          break;
        case 'LEAVE':
          summary.leave += 1;
          break;
        case 'ABSENT':
          summary.absent += 1;
          break;
        default:
          summary.pending += 1;
          break;
      }
    }

    return summary;
  }, [attendanceDraftRows]);

  const attendanceDeskDisabled = Boolean(
    !canManageAttendance ||
      (attendanceLock?.opened === true && attendanceLock?.currentUserCanSave === false) ||
      attendanceLock?.needsOpen === true
  );

  const attendanceOperationalMessage = useMemo(() => {
    if (!attendanceLock) {
      return 'Attendance deadline and access rules load per shop.';
    }

    const reopenContext =
      attendanceLock.reopenedAt || attendanceLock.reopenedByName || attendanceLock.reopenReason
        ? ` Reopened${attendanceLock.reopenedByName ? ` by ${attendanceLock.reopenedByName}` : ''}${attendanceLock.reopenedAt ? ` at ${dayjs(attendanceLock.reopenedAt).format('hh:mm A')}` : ''}${attendanceLock.reopenReason ? ` for ${attendanceLock.reopenReason}.` : '.'}`
        : '';

    if (attendanceLock.submitted && attendanceLock.submissionWindowExpired) {
      return `Today's attendance was submitted${attendanceLock.submittedByName ? ` by ${attendanceLock.submittedByName}` : ''}${attendanceLock.submittedAt ? ` at ${dayjs(attendanceLock.submittedAt).format('hh:mm A')}` : ''}. The deadline window has passed, so attendance is now locked for today. Service Platform and Parts Desk remain unlocked.${reopenContext}`;
    }

    if (attendanceLock.submitted) {
      return `Today's attendance was submitted${attendanceLock.submittedByName ? ` by ${attendanceLock.submittedByName}` : ''}${attendanceLock.submittedAt ? ` at ${dayjs(attendanceLock.submittedAt).format('hh:mm A')}` : ''}. You can still update and resubmit it until ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel}. Service Platform and Parts Desk are unlocked.${reopenContext}`;
    }

    if (attendanceLock.hasSavedDraft) {
      return `Today's attendance draft was last saved${attendanceLock.lastSavedByName ? ` by ${attendanceLock.lastSavedByName}` : ''}${attendanceLock.lastSavedAt ? ` at ${dayjs(attendanceLock.lastSavedAt).format('hh:mm A')}` : ''}. Save more changes if needed, then submit it by ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel} to unlock Service Platform and Parts Desk.${reopenContext}`;
    }

    if (attendanceLock.submissionWindowExpired) {
      return `${attendanceLock.blockingMessage || `Late attendance missed the ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel} submit window. Ask admin/manager to reopen it.`}${reopenContext}`;
    }

    if (attendanceLock.currentUserCanSubmit && !attendanceLock.currentUserOwnsSession) {
      return `Attendance is open under ${attendanceLock.openedByName ?? 'another user'}, but you can still review and submit it by ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel}.${reopenContext}`;
    }

    if (attendanceLock.currentUserOwnsSession) {
      return `You own today's attendance session. Submit it by ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel} to unlock Service Platform and Parts Desk.${reopenContext}`;
    }

    if (attendanceLock.opened) {
      return `${attendanceLock.openedByName ?? 'Another user'} opened today's attendance${attendanceLock.openedAt ? ` at ${dayjs(attendanceLock.openedAt).format('hh:mm A')}` : ''}. Only that user${attendanceLock.currentUserCanOverride ? ' or admin/manager' : ''} can finish and submit it.${reopenContext}`;
    }

    return `${attendanceLock.blockingMessage || `Open today's attendance first, then submit it by ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel}. Only one user can manage attendance for this shop each day.`}${reopenContext}`;
  }, [attendanceLock]);

  const payrollSummary = useMemo(
    () =>
      payroll.reduce(
        (summary, row) => {
          summary.totalNet += Number(row.netSalary ?? 0);
          if (row.status === 'PAID') {
            summary.paid += 1;
          } else {
            summary.pending += 1;
          }
          return summary;
        },
        { rows: payroll.length, paid: 0, pending: 0, totalNet: 0 }
      ),
    [payroll]
  );

  const openEmployeeEditor = (employee: EmployeeRecord) => {
    setEmployeeEditTarget(employee);
    employeeEditForm.setFieldsValue({
      userId: employee.userId ?? undefined,
      fullName: employee.fullName,
      phone: employee.phone ?? undefined,
      email: employee.email ?? undefined,
      photoDataUrl: employee.photoDataUrl ?? undefined,
      cnic: employee.cnic ?? undefined,
      cnicExpiryDate: employee.cnicExpiryDate ? dayjs(employee.cnicExpiryDate).format('YYYY-MM-DD') : undefined,
      dateOfBirth: employee.dateOfBirth ? dayjs(employee.dateOfBirth).format('YYYY-MM-DD') : undefined,
      address: employee.address ?? undefined,
      fatherName: employee.fatherName ?? undefined,
      fatherPhone: employee.fatherPhone ?? undefined,
      motherName: employee.motherName ?? undefined,
      motherPhone: employee.motherPhone ?? undefined,
      siblingContactNumbers: employee.siblingContactNumbers ?? undefined,
      emergencyContactName: employee.emergencyContactName ?? undefined,
      emergencyContactPhone: employee.emergencyContactPhone ?? undefined,
      emergencyContactRelation: employee.emergencyContactRelation ?? undefined,
      secondaryEmergencyName: employee.secondaryEmergencyName ?? undefined,
      secondaryEmergencyPhone: employee.secondaryEmergencyPhone ?? undefined,
      secondaryEmergencyRelation: employee.secondaryEmergencyRelation ?? undefined,
      nationality: employee.nationality ?? undefined,
      maritalStatus: employee.maritalStatus ?? undefined,
      bloodGroup: employee.bloodGroup ?? undefined,
      educationSummary: employee.educationSummary ?? undefined,
      previousEmploymentSummary: employee.previousEmploymentSummary ?? undefined,
      referenceName: employee.referenceName ?? undefined,
      referencePhone: employee.referencePhone ?? undefined,
      referenceRelation: employee.referenceRelation ?? undefined,
      medicalNotes: employee.medicalNotes ?? undefined,
      notes: employee.notes ?? undefined,
      department: employee.department,
      designation: employee.designation,
      compensationType: employee.compensationType,
      basicSalary: Number(employee.basicSalary ?? 0),
      dailyWage: Number(employee.dailyWage ?? 0),
      targetMode: employee.targetMode ?? 'NONE',
      targetValue: employee.targetValue != null ? Number(employee.targetValue) : undefined,
      targetServiceSelectionMode: employee.targetServiceSelectionMode ?? 'COMBINED',
      targetServiceTypeIds: employee.targetServiceTypeIds ?? [],
      attendanceWeightPercent: Number(employee.attendanceWeightPercent ?? 100),
      targetWeightPercent: Number(employee.targetWeightPercent ?? 0),
      joinDate: employee.joinDate ? dayjs(employee.joinDate).format('YYYY-MM-DD') : todayInputValue,
      isActive: employee.isActive !== false,
      useInSalesManagerDropdown: employee.useInSalesManagerDropdown === true
    });
  };

  const loadEmployeeDocuments = async (employeeId: string) => {
    try {
      setEmployeeDocumentsLoading(true);
      const response = await api.get<EmployeeDocumentRecord[]>(`/hr/employees/${employeeId}/documents`);
      setEmployeeDocuments(response.data ?? []);
      setEmployeeDocumentFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load employee documents');
      setEmployeeDocumentFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setEmployeeDocumentsLoading(false);
    }
  };

  const openEmployeeDetail = async (employee: EmployeeRecord) => {
    setEmployeeDetailTarget(employee);
    setEmployeeDocuments([]);
    setEmployeeDocumentUpload(null);
    employeeDocumentForm.resetFields();
    await loadEmployeeDocuments(employee.id);
  };

  useEffect(() => {
    if (!selectedShopId || !highlightedEmployeeId) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightedEmployeeId}`;
    if (autoOpenedEmployeeIdRef.current === autoOpenKey) {
      return;
    }

    const match = employees.find((employee) => employee.id === highlightedEmployeeId);
    if (!match) {
      return;
    }

    autoOpenedEmployeeIdRef.current = autoOpenKey;
    void openEmployeeDetail(match);
  }, [employees, highlightedEmployeeId, selectedShopId]);

  const openEmployeeDocument = async (doc: EmployeeDocumentRecord) => {
    try {
      const file = await createEmployeeFileObjectUrl(doc);
      const windowRef = window.open(file.url, '_blank', 'noopener,noreferrer');
      if (!windowRef) {
        message.error('Popup blocked. Allow popups to open employee files.');
      }
      if (file.revoke) {
        window.setTimeout(() => URL.revokeObjectURL(file.url), 60_000);
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to open employee document'));
    }
  };

  const downloadEmployeeDocument = async (doc: EmployeeDocumentRecord) => {
    try {
      const file = await createEmployeeFileObjectUrl(doc);
      const anchor = window.document.createElement('a');
      anchor.href = file.url;
      anchor.download = doc.fileName || `${doc.title}.file`;
      window.document.body.appendChild(anchor);
      anchor.click();
      window.document.body.removeChild(anchor);
      if (file.revoke) {
        window.setTimeout(() => URL.revokeObjectURL(file.url), 5_000);
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to download employee document'));
    }
  };

  const deleteEmployeeDocument = async (documentRecord: EmployeeDocumentRecord) => {
    if (!employeeDetailTarget) {
      return;
    }

    try {
      setEmployeeDocumentSubmitting(true);
      await api.delete(`/hr/employees/${employeeDetailTarget.id}/documents/${documentRecord.id}`);
      message.success('Employee document removed');
      setEmployeeDocumentFeedback({ type: 'success', message: `${documentRecord.title} was removed successfully.` });
      await loadEmployeeDocuments(employeeDetailTarget.id);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to remove employee document');
      setEmployeeDocumentFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setEmployeeDocumentSubmitting(false);
    }
  };

  const updateAttendanceDraft = (employeeId: string, patch: Partial<AttendanceDraftRow>) => {
    setAttendanceDraftRows((current) => current.map((row) => (row.employeeId === employeeId ? { ...row, ...patch } : row)));
  };

  const attendanceStatusOptions = [
    { value: 'PRESENT', label: 'Present' },
    { value: 'ABSENT', label: 'Absent' },
    { value: 'LEAVE', label: 'Leave' },
    { value: 'HALF_DAY', label: 'Half Day' },
    { value: 'SHORT_LEAVE', label: 'Short Leave' }
  ] as const;

  const getAttendanceStatusOptions = (_row: AttendanceDraftRow) => [...attendanceStatusOptions];

  const canEditAttendanceRow = (_row: AttendanceDraftRow) => true;

  const canReviewLeaveApplication = (application: LeaveApplicationRecord) => {
    if (user?.roles.includes('System Admin') || user?.permissions.includes('hr.manage')) {
      return true;
    }

    const designation = String(user?.employeeProfile?.designation ?? '').trim().toLowerCase();

    if (application.approverLane === 'SERVICE_MANAGER') {
      return designation === 'service manager';
    }

    if (application.approverLane === 'PARTS_MANAGER') {
      return designation === 'parts manager';
    }

    return isManagerialDesignation(user?.employeeProfile?.designation);
  };

  const getEmployeePrintBranding = () => {
    if (!selectedShop) {
      message.error('Select a shop first to print employee documents.');
      return null;
    }

    return {
      headerTitle: selectedShop.receiptHeaderTitle?.trim() || selectedShop.name,
      headerSubtitle: selectedShop.receiptHeaderSubtitle?.trim() || selectedShop.code,
      printedBy: user?.fullName || user?.username || 'System',
      shopName: selectedShop.name,
      shopCode: selectedShop.code,
      logoDataUrl: selectedShop.printLogoDataUrl || ''
    };
  };

  const renderEmployeePhoto = (employee?: EmployeeRecord | null, options?: { small?: boolean; blankLabel?: string }) => {
    if (employee?.photoDataUrl) {
      return `<img class="${options?.small ? 'employee-card__photo-img' : 'employee-print__photo-img'}" src="${employee.photoDataUrl}" alt="Employee photo" />`;
    }

    return `<div class="${options?.small ? 'employee-card__photo-placeholder' : 'employee-print__photo-placeholder'}">${escapePrintHtml(
      options?.blankLabel ?? 'PHOTO'
    )}</div>`;
  };

  const getEmployeePrintSharedStyles = () => `
    body { background: #f7f8fb; padding: 12px; }
    .print-page { gap: 14px; }
    .employee-print__hero,
    .employee-print__panel,
    .employee-print__signatures,
    .employee-card,
    .agreement-print__hero,
    .agreement-print__panel,
    .agreement-print__signatures {
      border: 1px solid #d9e6ec;
      border-radius: 18px;
      background: #ffffff;
      padding: 18px 20px;
    }
    .employee-print__hero,
    .agreement-print__hero,
    .employee-card {
      background: linear-gradient(180deg, #f6fbff 0%, #ffffff 70%);
    }
    .employee-print__hero-top,
    .agreement-print__hero-top,
    .employee-card__top {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      align-items: flex-start;
    }
    .employee-print__eyebrow,
    .agreement-print__eyebrow,
    .employee-card__eyebrow {
      font-size: 11px;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: #0f8a7a;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .employee-print__hero h1,
    .agreement-print__hero h1,
    .employee-card h1 {
      margin: 0;
      font-size: 26px;
      line-height: 1.1;
      color: #14323d;
    }
    .employee-print__subtitle,
    .agreement-print__subtitle,
    .employee-card__subtitle {
      margin-top: 6px;
      font-size: 13px;
      color: #5a7180;
    }
    .employee-print__logo,
    .agreement-print__logo {
      max-width: 92px;
      max-height: 92px;
      object-fit: contain;
    }
    .employee-print__photo-card,
    .agreement-print__photo-card {
      width: 112px;
      min-width: 112px;
      height: 132px;
      border-radius: 16px;
      border: 1px dashed #bfd0d8;
      background: #fbfcfd;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    .employee-print__photo-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .employee-print__photo-placeholder {
      font-size: 11px;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #8da0aa;
      text-align: center;
      padding: 12px;
    }
    .employee-print__title-row,
    .agreement-print__title-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      gap: 16px;
      margin-top: 16px;
    }
    .employee-print__form-title,
    .agreement-print__form-title {
      font-size: 20px;
      font-weight: 800;
      color: #123341;
    }
    .employee-print__meta-line,
    .agreement-print__meta-line,
    .employee-card__meta-line {
      margin-top: 4px;
      font-size: 12px;
      color: #6a7e8a;
    }
    .employee-print__meta-card,
    .agreement-print__meta-card,
    .employee-card__meta-card {
      min-width: 170px;
      border-radius: 14px;
      background: #f5fbfa;
      border: 1px solid #d6ebe8;
      padding: 10px 12px;
    }
    .employee-print__meta-card span,
    .agreement-print__meta-card span,
    .employee-card__meta-card span {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #6a7e8a;
      margin-bottom: 4px;
    }
    .employee-print__meta-card strong,
    .agreement-print__meta-card strong,
    .employee-card__meta-card strong {
      font-size: 13px;
      color: #163845;
    }
    .employee-print__section-title,
    .agreement-print__section-title,
    .employee-card__section-title {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.16em;
      font-weight: 800;
      color: #0f8a7a;
      margin-bottom: 12px;
    }
    .employee-print__grid,
    .employee-card__grid {
      display: grid;
      gap: 10px 12px;
    }
    .employee-print__grid--four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .employee-print__grid--three,
    .employee-card__grid--three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .employee-print__grid--two,
    .employee-card__grid--two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .employee-print__grid--single,
    .employee-card__grid--single { grid-template-columns: 1fr; }
    .employee-print__field,
    .employee-card__field {
      border-radius: 14px;
      border: 1px solid #e2edf1;
      background: #fbfcfd;
      padding: 10px 12px;
      min-height: 64px;
    }
    .employee-print__label,
    .employee-card__label {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: #6b7c87;
      margin-bottom: 7px;
    }
    .employee-print__value,
    .employee-card__value {
      font-size: 14px;
      font-weight: 600;
      color: #19323d;
      line-height: 1.5;
      word-break: break-word;
    }
    .employee-print__blank {
      display: inline-block;
      min-height: 18px;
      color: #9aa8b0;
      font-weight: 500;
      letter-spacing: 0.03em;
    }
    .employee-print__signatures,
    .agreement-print__signatures {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .employee-print__signature-box,
    .agreement-print__signature-box {
      border-radius: 14px;
      border: 1px dashed #c5d4dc;
      background: #fcfefe;
      padding: 18px 16px 14px;
      min-height: 86px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .employee-print__signature-box span,
    .agreement-print__signature-box span {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #6b7c87;
    }
    .employee-print__signature-box strong,
    .agreement-print__signature-box strong {
      font-size: 14px;
      color: #163845;
    }
    .employee-card {
      max-width: 860px;
      margin: 0 auto;
    }
    .employee-card__body {
      display: grid;
      grid-template-columns: 180px 1fr;
      gap: 16px;
      margin-top: 18px;
      align-items: start;
    }
    .employee-card__photo {
      width: 180px;
      height: 220px;
      border-radius: 18px;
      border: 1px dashed #bfd0d8;
      background: #fbfcfd;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .employee-card__photo-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .employee-card__photo-placeholder {
      text-align: center;
      color: #8da0aa;
      font-size: 12px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      padding: 16px;
    }
    .employee-card__name {
      font-size: 30px;
      line-height: 1.1;
      font-weight: 800;
      color: #123341;
      margin: 0;
    }
    .employee-card__role {
      margin-top: 8px;
      font-size: 15px;
      color: #4f6773;
      font-weight: 600;
    }
    .employee-card__footer {
      margin-top: 18px;
      display: flex;
      justify-content: space-between;
      gap: 16px;
      align-items: flex-end;
    }
    .agreement-print__section-copy {
      font-size: 13px;
      line-height: 1.7;
      color: #19323d;
      margin: 0;
    }
    .agreement-print__bullet-list {
      margin: 0;
      padding-left: 18px;
      color: #19323d;
      line-height: 1.7;
      font-size: 13px;
    }
    .agreement-print__note {
      border-left: 4px solid #0f8a7a;
      background: #f7fffd;
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 13px;
      line-height: 1.7;
      color: #19323d;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .employee-print__hero,
      .employee-print__panel,
      .employee-print__signatures,
      .employee-card,
      .agreement-print__hero,
      .agreement-print__panel,
      .agreement-print__signatures { break-inside: avoid; }
    }
  `;

  const printEmployeeForm = (employee?: EmployeeRecord | null) => {
    const branding = getEmployeePrintBranding();
    if (!branding) {
      return;
    }

    const title = employee ? `Employee Form · ${employee.fullName}` : 'Employee Blank Form';
    const compensationLabel = employee?.compensationType === 'WAGES' ? 'WAGES' : employee ? 'SALARY' : null;
    const targetLabel = employee ? getTargetLabel(employee.targetMode) : null;
    const dateOfBirthLabel = employee?.dateOfBirth ? dayjs(employee.dateOfBirth).format('DD MMM YYYY') : null;
    const cnicExpiryLabel = employee?.cnicExpiryDate ? dayjs(employee.cnicExpiryDate).format('DD MMM YYYY') : null;
    const joinDateLabel = employee?.joinDate ? dayjs(employee.joinDate).format('DD MMM YYYY') : null;

    const bodyHtml = `
      <section class="employee-print__hero">
        <div class="employee-print__hero-top">
          <div class="employee-print__hero-copy">
            <div class="employee-print__eyebrow">Business ERP · Employee Record</div>
            <h1>${escapePrintHtml(branding.headerTitle)}</h1>
            <div class="employee-print__subtitle">${escapePrintHtml(branding.headerSubtitle || branding.shopCode)}</div>
          </div>
          ${branding.logoDataUrl ? `<img class="employee-print__logo" src="${branding.logoDataUrl}" alt="Shop logo" />` : ''}
          <div class="employee-print__photo-card">
            ${renderEmployeePhoto(employee, { blankLabel: 'Paste Employee Photo' })}
          </div>
        </div>
        <div class="employee-print__title-row">
          <div>
            <div class="employee-print__form-title">${employee ? 'Filled Employee Information Form' : 'Blank Employee Information Form'}</div>
            <div class="employee-print__meta-line">${escapePrintHtml(branding.shopName)} · Printed ${escapePrintHtml(dayjs().format('DD MMM YYYY, hh:mm A'))}</div>
          </div>
          <div class="employee-print__meta-card">
            <span>Prepared By</span>
            <strong>${escapePrintHtml(branding.printedBy)}</strong>
          </div>
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Employment Snapshot</div>
        <div class="employee-print__grid employee-print__grid--four">
          ${printFieldCell('Employee No', employee?.employeeNo)}
          ${printFieldCell('Department', employee?.department)}
          ${printFieldCell('Designation', employee?.designation)}
          ${printFieldCell('Linked User', employee?.user ? `${employee.user.fullName} (${employee.user.username})` : null)}
          ${printFieldCell('Compensation', compensationLabel)}
          ${printFieldCell('Basic Salary', employee ? formatMoney(employee.basicSalary) : null)}
          ${printFieldCell('Daily Wage', employee ? formatMoney(employee.dailyWage) : null)}
          ${printFieldCell('Join Date', joinDateLabel)}
          ${printFieldCell('Target Mode', targetLabel)}
          ${printFieldCell('Target Value', employee?.targetValue != null ? formatMoney(employee.targetValue) : null)}
          ${printFieldCell('Attendance Weight %', employee?.attendanceWeightPercent ?? null)}
          ${printFieldCell('Target Weight %', employee?.targetWeightPercent ?? null)}
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Personal Details</div>
        <div class="employee-print__grid employee-print__grid--three">
          ${printFieldCell('Full Name', employee?.fullName)}
          ${printFieldCell('Phone', employee?.phone)}
          ${printFieldCell('Email', employee?.email)}
          ${printFieldCell('CNIC', employee?.cnic)}
          ${printFieldCell('CNIC Expiry Date', cnicExpiryLabel)}
          ${printFieldCell('Date of Birth', dateOfBirthLabel)}
          ${printFieldCell('Status', employee ? (employee.isActive === false ? 'INACTIVE / LEFT' : 'ACTIVE') : null)}
        </div>
        <div class="employee-print__grid employee-print__grid--single">
          ${printFieldCell('Address', employee?.address, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Family Details</div>
        <div class="employee-print__grid employee-print__grid--two">
          ${printFieldCell('Father Name', employee?.fatherName)}
          ${printFieldCell('Father Phone', employee?.fatherPhone)}
          ${printFieldCell('Mother Name', employee?.motherName)}
          ${printFieldCell('Mother Phone', employee?.motherPhone)}
        </div>
        <div class="employee-print__grid employee-print__grid--single">
          ${printFieldCell('Siblings Contact Numbers', employee?.siblingContactNumbers, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Emergency Contacts</div>
        <div class="employee-print__grid employee-print__grid--three">
          ${printFieldCell('Primary Contact Name', employee?.emergencyContactName)}
          ${printFieldCell('Primary Contact Phone', employee?.emergencyContactPhone)}
          ${printFieldCell('Primary Relation', employee?.emergencyContactRelation)}
          ${printFieldCell('Secondary Contact Name', employee?.secondaryEmergencyName)}
          ${printFieldCell('Secondary Contact Phone', employee?.secondaryEmergencyPhone)}
          ${printFieldCell('Secondary Relation', employee?.secondaryEmergencyRelation)}
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Other Details</div>
        <div class="employee-print__grid employee-print__grid--single">
          ${printFieldCell('Notes', employee?.notes, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
        </div>
      </section>

      <section class="employee-print__panel">
        <div class="employee-print__section-title">Background Summary</div>
        <div class="employee-print__grid employee-print__grid--three">
          ${printFieldCell('Nationality', employee?.nationality)}
          ${printFieldCell('Marital Status', employee?.maritalStatus)}
          ${printFieldCell('Blood Group', employee?.bloodGroup)}
          ${printFieldCell('Reference Name', employee?.referenceName)}
          ${printFieldCell('Reference Phone', employee?.referencePhone)}
          ${printFieldCell('Reference Relation / Title', employee?.referenceRelation)}
        </div>
        <div class="employee-print__grid employee-print__grid--single">
          ${printFieldCell('Education Summary', employee?.educationSummary, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
          ${printFieldCell('Previous Employment Summary', employee?.previousEmploymentSummary, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
          ${printFieldCell('Medical / Special Notes', employee?.medicalNotes, { fullWidth: true, blankLabel: '____________________________________________________________________________________________' })}
        </div>
      </section>

      <section class="employee-print__signatures">
        <div class="employee-print__signature-box">
          <span>Prepared By</span>
          <strong>________________________</strong>
        </div>
        <div class="employee-print__signature-box">
          <span>Employee Signature</span>
          <strong>________________________</strong>
        </div>
        <div class="employee-print__signature-box">
          <span>HR / Admin Approval</span>
          <strong>________________________</strong>
        </div>
      </section>
    `;

    openPrintHtmlDocument({
      title,
      bodyHtml,
      autoPrint: true,
      extraStyles: getEmployeePrintSharedStyles()
    });
  };

  const printEmployeeCard = (employee: EmployeeRecord) => {
    const branding = getEmployeePrintBranding();
    if (!branding) {
      return;
    }

    const joinDateLabel = employee.joinDate ? dayjs(employee.joinDate).format('DD MMM YYYY') : null;
    const cnicExpiryLabel = employee.cnicExpiryDate ? dayjs(employee.cnicExpiryDate).format('DD MMM YYYY') : null;
    const bodyHtml = `
      <section class="employee-card">
        <div class="employee-card__top">
          <div>
            <div class="employee-card__eyebrow">Business ERP · Employee Card</div>
            <h1>${escapePrintHtml(branding.headerTitle)}</h1>
            <div class="employee-card__subtitle">${escapePrintHtml(branding.shopName)}</div>
          </div>
          <div class="employee-card__meta-card">
            <span>Printed By</span>
            <strong>${escapePrintHtml(branding.printedBy)}</strong>
          </div>
        </div>
        <div class="employee-card__body">
          <div class="employee-card__photo">
            ${renderEmployeePhoto(employee, { small: true })}
          </div>
          <div>
            <h2 class="employee-card__name">${escapePrintHtml(employee.fullName)}</h2>
            <div class="employee-card__role">${escapePrintHtml(employee.designation)} · ${escapePrintHtml(employee.department)}</div>
            <div class="employee-card__meta-line">Employee No ${escapePrintHtml(employee.employeeNo)} · ${escapePrintHtml(employee.isActive === false ? 'Inactive / Left' : 'Active')}</div>
            <div class="employee-card__grid employee-card__grid--two" style="margin-top: 16px;">
              <div class="employee-card__field">
                <div class="employee-card__label">Phone</div>
                <div class="employee-card__value">${printFieldValue(employee.phone)}</div>
              </div>
              <div class="employee-card__field">
                <div class="employee-card__label">CNIC</div>
                <div class="employee-card__value">${printFieldValue(employee.cnic)}</div>
              </div>
              <div class="employee-card__field">
                <div class="employee-card__label">Join Date</div>
                <div class="employee-card__value">${printFieldValue(joinDateLabel)}</div>
              </div>
              <div class="employee-card__field">
                <div class="employee-card__label">CNIC Expiry</div>
                <div class="employee-card__value">${printFieldValue(cnicExpiryLabel)}</div>
              </div>
              <div class="employee-card__field">
                <div class="employee-card__label">Emergency Phone</div>
                <div class="employee-card__value">${printFieldValue(employee.emergencyContactPhone)}</div>
              </div>
            </div>
            <div class="employee-card__grid employee-card__grid--single" style="margin-top: 12px;">
              <div class="employee-card__field">
                <div class="employee-card__label">Emergency Contact</div>
                <div class="employee-card__value">${printFieldValue(
                  [employee.emergencyContactName, employee.emergencyContactRelation].filter(Boolean).join(' · ') || null
                )}</div>
              </div>
            </div>
          </div>
        </div>
        <div class="employee-card__footer">
          <div class="employee-card__meta-line">This compact card is for office reference and quick employee identification.</div>
          ${branding.logoDataUrl ? `<img class="employee-print__logo" src="${branding.logoDataUrl}" alt="Shop logo" />` : ''}
        </div>
      </section>
    `;

    openPrintHtmlDocument({
      title: `Employee Card · ${employee.fullName}`,
      bodyHtml,
      autoPrint: true,
      extraStyles: getEmployeePrintSharedStyles()
    });
  };

  const printEmployeeCommissionAgreement = (employee?: EmployeeRecord | null) => {
    const branding = getEmployeePrintBranding();
    if (!branding) {
      return;
    }

    const representativeLabel = employee?.fullName ?? '____________________________';
    const designationLabel = employee?.designation ?? '____________________________';
    const employeeNoLabel = employee?.employeeNo ?? '____________________________';

    const bodyHtml = `
      <section class="agreement-print__hero">
        <div class="agreement-print__hero-top">
          <div>
            <div class="agreement-print__eyebrow">Business ERP · HR Annex</div>
            <h1>${escapePrintHtml(branding.headerTitle)}</h1>
            <div class="agreement-print__subtitle">${escapePrintHtml(branding.headerSubtitle || branding.shopCode)}</div>
          </div>
          ${branding.logoDataUrl ? `<img class="agreement-print__logo" src="${branding.logoDataUrl}" alt="Shop logo" />` : ''}
          <div class="agreement-print__photo-card">
            ${renderEmployeePhoto(employee, { blankLabel: 'Employee Photo' })}
          </div>
        </div>
        <div class="agreement-print__title-row">
          <div>
            <div class="agreement-print__form-title">${employee ? 'Sales Commission Agreement' : 'Blank Sales Commission Agreement'}</div>
            <div class="agreement-print__meta-line">${escapePrintHtml(branding.shopName)} · Printed ${escapePrintHtml(dayjs().format('DD MMM YYYY, hh:mm A'))}</div>
          </div>
          <div class="agreement-print__meta-card">
            <span>Prepared By</span>
            <strong>${escapePrintHtml(branding.printedBy)}</strong>
          </div>
        </div>
      </section>

      <section class="agreement-print__panel">
        <div class="agreement-print__section-title">Agreement Parties</div>
        <div class="employee-print__grid employee-print__grid--three">
          ${printFieldCell('Employer', branding.headerTitle)}
          ${printFieldCell('Representative', representativeLabel)}
          ${printFieldCell('Employee No', employeeNoLabel)}
        </div>
        <div class="employee-print__grid employee-print__grid--two" style="margin-top: 12px;">
          ${printFieldCell('Designation', designationLabel)}
          ${printFieldCell('Shop', branding.shopName)}
        </div>
      </section>

      <section class="agreement-print__panel">
        <div class="agreement-print__section-title">1. Authorization</div>
        <p class="agreement-print__section-copy">
          This agreement authorizes the representative to sell goods on behalf of ${escapePrintHtml(branding.headerTitle)}.
          The authority is non-transferable and non-exclusive. The employer may apply business, geographic, or process restrictions whenever needed.
        </p>
        <ul class="agreement-print__bullet-list">
          <li>The representative will sell only under the employer brand.</li>
          <li>Company pricing policy must be followed.</li>
          <li>Discounts cannot be offered without written employer approval.</li>
        </ul>
      </section>

      <section class="agreement-print__panel">
        <div class="agreement-print__section-title">2. Documentation and Systems</div>
        <p class="agreement-print__section-copy">
          The representative must use company-approved documentation, ERP, CRM, and order tools for recording and tracking sales, opportunities, and customer commitments.
        </p>
      </section>

      <section class="agreement-print__panel">
        <div class="agreement-print__section-title">3. Commission and Conduct</div>
        <p class="agreement-print__section-copy">
          Sales commission, if applicable, will be calculated according to the approved management policy, monthly incentive sheet, or written employer direction in force at the time.
        </p>
        <ul class="agreement-print__bullet-list">
          <li>No competing brand representation while acting for the employer.</li>
          <li>Confidential employer data, leads, pricing, and internal practices must remain protected.</li>
          <li>The employer may revise commission rules and controls through written policy.</li>
        </ul>
      </section>

      <section class="agreement-print__panel">
        <div class="agreement-print__section-title">4. Non-Disclosure and Acceptance</div>
        <p class="agreement-print__section-copy">
          By signing below, both parties confirm that they understand and accept the terms of this summarized commission agreement and the employer's operational controls.
        </p>
        <div class="agreement-print__note" style="margin-top: 12px;">
          <strong>نوٹ:</strong> کمپنی سے آنے والی کالز اور ایس ایم ایس کا بروقت جواب دینا ضروری ہے۔ خلاف ورزی کی صورت میں کمپنی مناسب ایکشن لے سکتی ہے۔
        </div>
      </section>

      <section class="agreement-print__signatures">
        <div class="agreement-print__signature-box">
          <span>Employee Signature</span>
          <strong>________________________</strong>
        </div>
        <div class="agreement-print__signature-box">
          <span>${escapePrintHtml(branding.headerTitle)}</span>
          <strong>________________________</strong>
        </div>
        <div class="agreement-print__signature-box">
          <span>Date</span>
          <strong>________________________</strong>
        </div>
      </section>
    `;

    openPrintHtmlDocument({
      title: employee ? `Commission Agreement · ${employee.fullName}` : 'Blank Commission Agreement',
      bodyHtml,
      autoPrint: true,
      extraStyles: getEmployeePrintSharedStyles()
    });
  };

  const resetAttendanceDraft = () => {
    setAttendanceDraftRows(buildAttendanceDraftRows(employees, attendance, todayInputValue));
    setAttendanceFeedback(null);
  };

  const reviewLeaveApplication = async (application: LeaveApplicationRecord, decision: 'APPROVE' | 'REJECT') => {
    try {
      setLeaveReviewingId(application.id);
      setLeaveFeedback(null);
      await api.patch(`/hr/leave-applications/${application.id}/review`, { decision });
      message.success(`Leave application ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
      setLeaveFeedback({
        type: 'success',
        message: `Leave application for ${application.employee.fullName} was ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`
      });
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to review leave application');
      setLeaveFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setLeaveReviewingId(null);
    }
  };

  const markAllAttendancePresent = () => {
    if (attendanceDeskDisabled) {
      const detail = attendanceOperationalMessage;
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }
    setAttendanceDraftRows((current) =>
      current.map((row) =>
        canEditAttendanceRow(row)
          ? {
              ...row,
              status: 'PRESENT',
              shortLeaveHours: undefined
            }
          : row
      )
    );
    setAttendanceFeedback(null);
  };

  const requestAttendanceReopenReason = async () =>
    new Promise<string | null>((resolve) => {
      let reason = '';
      let settled = false;
      const settle = (value: string | null) => {
        if (!settled) {
          settled = true;
          resolve(value);
        }
      };

      Modal.confirm({
        title: 'Reopen locked attendance?',
        okText: 'Reopen Attendance',
        okButtonProps: { danger: true },
        content: (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              This will reopen today&apos;s locked attendance for correction. Add a short reason so the audit trail stays clear.
            </Typography.Text>
            <Input.TextArea
              autoFocus
              rows={3}
              placeholder="Reason for reopening attendance"
              onChange={(event) => {
                reason = toUppercaseValue(event.target.value);
              }}
            />
          </Space>
        ),
        onOk: async () => {
          const normalized = reason.trim();
          if (normalized.length < 5) {
            message.error('Enter a reopen reason with at least 5 characters.');
            throw new Error('Attendance reopen reason is required');
          }
          settle(normalized);
        },
        onCancel: () => settle(null),
        afterClose: () => settle(null)
      });
    });

  const openTodayAttendance = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      setAttendanceOpening(true);
      setAttendanceFeedback(null);
      const reopenReason =
        attendanceLock?.submissionWindowExpired && attendanceLock?.currentUserCanOpen
          ? await requestAttendanceReopenReason()
          : null;
      if (attendanceLock?.submissionWindowExpired && attendanceLock?.currentUserCanOpen && !reopenReason) {
        return;
      }
      const response = await api.post('/hr/attendance/open', {
        shopId: selectedShopId,
        attendanceDate: new Date(todayInputValue).toISOString(),
        reopenReason: reopenReason || undefined
      });
      setAttendanceLock(response.data?.lock ?? null);
      setAttendanceFeedback({
        type: 'success',
        message: reopenReason
          ? `Attendance reopened for ${dayjs(todayInputValue).format('DD MMM YYYY')}. Complete corrections and resubmit before ${response.data?.lock?.submissionDeadlineLabel ?? response.data?.lock?.cutoffLabel ?? 'the shop deadline'}.`
          : `Attendance opened for ${dayjs(todayInputValue).format('DD MMM YYYY')}. Complete all rows and submit before ${response.data?.lock?.submissionDeadlineLabel ?? response.data?.lock?.cutoffLabel ?? 'the shop deadline'}.`
      });
      message.success(reopenReason ? 'Attendance reopened' : 'Attendance opened');
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to open attendance');
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setAttendanceOpening(false);
    }
  };

  const persistAttendance = async (submitFinal: boolean) => {
    if (!selectedShopId) {
      return;
    }

    if (attendanceLock?.needsOpen) {
      const detail = attendanceOperationalMessage;
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    if (attendanceLock?.opened && !(submitFinal ? attendanceLock.currentUserCanSubmit : attendanceLock.currentUserCanSave)) {
      const detail = attendanceOperationalMessage;
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const incomplete = attendanceDraftRows.find((row) => !row.status);
    if (submitFinal && incomplete) {
      const detail = `Set attendance for ${incomplete.fullName} before submitting.`;
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const rowsToPersist = submitFinal
      ? attendanceDraftRows
      : attendanceDraftRows.filter((row) => Boolean(row.status));

    if (rowsToPersist.length === 0) {
      const detail = 'Mark at least one employee before saving attendance.';
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    try {
      if (submitFinal) {
        setAttendanceSubmitting(true);
      } else {
        setAttendanceSaving(true);
      }
      setAttendanceFeedback(null);
      const response = await api.post('/hr/attendance/batch', {
        shopId: selectedShopId,
        attendanceDate: new Date(todayInputValue).toISOString(),
        submit: submitFinal,
        rows: rowsToPersist.map((row) => ({
          employeeId: row.employeeId,
          status: row.status,
          shortLeaveHours: row.status === 'SHORT_LEAVE' ? row.shortLeaveHours : undefined,
          notes: row.notes?.trim() || undefined
        }))
      });
      setAttendanceLock(response.data?.lock ?? null);
      if (submitFinal) {
        message.success(attendanceLock?.submitted ? 'Attendance resubmitted' : 'Attendance submitted');
        setAttendanceFeedback({
          type: 'success',
          message: `Attendance submitted successfully. You can still update and resubmit it until ${response.data?.lock?.submissionDeadlineLabel ?? response.data?.lock?.cutoffLabel ?? 'the deadline'}. Service Platform and Parts Desk are unlocked for today.`
        });
      } else {
        message.success('Attendance draft saved');
        setAttendanceFeedback({
          type: 'success',
          message: `Attendance draft saved. You can keep updating it until ${response.data?.lock?.submissionDeadlineLabel ?? response.data?.lock?.cutoffLabel ?? 'the deadline'}, but Service Platform and Parts Desk stay locked until you submit.`
        });
      }
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, submitFinal ? 'Failed to submit attendance' : 'Failed to save attendance');
      setAttendanceFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      if (submitFinal) {
        setAttendanceSubmitting(false);
      } else {
        setAttendanceSaving(false);
      }
    }
  };

  const submitEmployeeEdit = async () => {
    if (!employeeEditTarget) {
      return;
    }

    try {
      const values = await employeeEditForm.validateFields();
      setEmployeeEditSubmitting(true);
      setEmployeeEditFeedback(null);
      await api.put(`/hr/employees/${employeeEditTarget.id}`, {
        ...values,
        cnicExpiryDate: values.cnicExpiryDate ? new Date(values.cnicExpiryDate).toISOString() : undefined,
        dateOfBirth: values.dateOfBirth ? new Date(values.dateOfBirth).toISOString() : undefined,
        joinDate: new Date(values.joinDate).toISOString(),
        useInSalesManagerDropdown: values.useInSalesManagerDropdown === true
      });
      message.success('Employee updated');
      setEmployeeEditFeedback({ type: 'success', message: 'Employee updated successfully.' });
      setEmployeeEditTarget(null);
      employeeEditForm.resetFields();
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to update employee');
      setEmployeeEditFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setEmployeeEditSubmitting(false);
    }
  };

  // Build tree data for the hierarchy tab
  const hierarchyTreeData = (() => {
    const empMap = new Map(hierarchyEmployees.map((e) => [e.id, e]));
    const childrenMap = new Map<string, HierarchyEmployee[]>();
    const roots: HierarchyEmployee[] = [];

    for (const emp of hierarchyEmployees) {
      if (emp.managerId && empMap.has(emp.managerId)) {
        const siblings = childrenMap.get(emp.managerId) ?? [];
        siblings.push(emp);
        childrenMap.set(emp.managerId, siblings);
      } else {
        roots.push(emp);
      }
    }

    const buildNode = (emp: HierarchyEmployee): any => ({
      key: emp.id,
      title: (
        <span>
          <Typography.Text strong>{emp.fullName}</Typography.Text>
          <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
            {emp.designation} · {emp.department}
          </Typography.Text>
        </span>
      ),
      children: (childrenMap.get(emp.id) ?? []).map(buildNode)
    });

    return roots.map(buildNode);
  })();

  const employeeSelectOptions = hierarchyEmployees.map((e) => ({
    value: e.id,
    label: `${e.fullName} (${e.designation})`
  }));

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            HR & Payroll
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            Keep staff records, fixed mechanic assignments, attendance, and payroll in one place.
          </Typography.Paragraph>
        </div>
        {canManageEmployees && activeTab === 'main' ? (
          <Space>
            <Button onClick={() => printEmployeeForm()}>Print Blank Form</Button>
            <Button onClick={() => printEmployeeCommissionAgreement()}>Print Blank Agreement</Button>
            <Button type="primary" onClick={() => setEmployeeSetupOpen(true)}>
              Add Employee
            </Button>
          </Space>
        ) : null}
      </div>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        style={{ marginBottom: 0 }}
        items={[
          {
            key: 'main',
            label: 'Attendance & Payroll',
            children: null
          },
          {
            key: 'hierarchy',
            label: 'Hierarchy & Approvals',
            children: null
          }
        ]}
      />
      {activeTab === 'hierarchy' && (
        <Space direction="vertical" size={16} style={{ width: '100%', marginTop: 8 }}>
          {hierarchyFeedback ? <Alert type={hierarchyFeedback.type} showIcon message={hierarchyFeedback.message} /> : null}

          <Card title="Employee Hierarchy" loading={hierarchyLoading}>
            {hierarchyTreeData.length === 0 && !hierarchyLoading ? (
              <Typography.Text type="secondary">No hierarchy data available. Assign managers to employees to build the tree.</Typography.Text>
            ) : (
              <Tree
                showLine
                defaultExpandAll
                treeData={hierarchyTreeData}
              />
            )}
          </Card>

          <Card title="Assign Manager">
            <Space wrap size={12} align="end">
              <div>
                <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>Employee</Typography.Text>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select employee"
                  style={{ width: 260 }}
                  value={managerTargetEmployeeId}
                  options={employeeSelectOptions}
                  onChange={setManagerTargetEmployeeId}
                />
              </div>
              <div>
                <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>Manager</Typography.Text>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select manager"
                  style={{ width: 260 }}
                  value={managerSelectedId}
                  options={employeeSelectOptions.filter((o) => o.value !== managerTargetEmployeeId)}
                  onChange={setManagerSelectedId}
                />
              </div>
              <Button
                type="primary"
                loading={managerSubmitting}
                disabled={!managerTargetEmployeeId || !managerSelectedId}
                onClick={() => void setManager()}
              >
                Set Manager
              </Button>
              <Button
                danger
                loading={managerSubmitting}
                disabled={!managerTargetEmployeeId}
                onClick={() => void removeManager()}
              >
                Remove Manager
              </Button>
            </Space>
          </Card>

          <Card title="Pending Approvals (Assigned to Me)" loading={approvalsLoading}>
            {approvalsFeedback ? <Alert style={{ marginBottom: 12 }} type={approvalsFeedback.type} showIcon message={approvalsFeedback.message} /> : null}
            <Table
              rowKey="id"
              dataSource={approvals}
              locale={{ emptyText: 'No pending approvals assigned to you.' }}
              columns={[
                {
                  title: 'Request No',
                  width: 120,
                  render: (_, row: ApprovalRecord) => row.requestNo ?? row.id.slice(0, 8)
                },
                {
                  title: 'Type',
                  dataIndex: 'type',
                  width: 140
                },
                {
                  title: 'Requester',
                  width: 160,
                  render: (_, row: ApprovalRecord) => row.requester?.fullName ?? '-'
                },
                {
                  title: 'Reason',
                  render: (_, row: ApprovalRecord) => row.reason ?? '-'
                },
                {
                  title: 'Payload',
                  width: 200,
                  render: (_, row: ApprovalRecord) =>
                    row.payload ? (
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        {Object.entries(row.payload)
                          .slice(0, 3)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(', ')}
                      </Typography.Text>
                    ) : '-'
                },
                {
                  title: 'Date',
                  width: 120,
                  render: (_, row: ApprovalRecord) => dayjs(row.createdAt).format('DD MMM YYYY')
                },
                {
                  title: 'Actions',
                  width: 280,
                  render: (_, row: ApprovalRecord) => (
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      <Input
                        size="small"
                        placeholder="Review notes (optional)"
                        value={approvalReviewNotes[row.id] ?? ''}
                        onChange={(e) =>
                          setApprovalReviewNotes((prev) => ({ ...prev, [row.id]: e.target.value }))
                        }
                      />
                      <Space size={6}>
                        <Button
                          type="primary"
                          size="small"
                          loading={approvalReviewingId === row.id}
                          onClick={() => void reviewApproval(row.id, 'APPROVED')}
                        >
                          Approve
                        </Button>
                        <Button
                          danger
                          size="small"
                          loading={approvalReviewingId === row.id}
                          onClick={() => void reviewApproval(row.id, 'REJECTED')}
                        >
                          Reject
                        </Button>
                      </Space>
                    </Space>
                  )
                }
              ]}
            />
          </Card>
        </Space>
      )}
      {activeTab === 'main' && (
      <Row gutter={16}>
        <Col span={9}>
          <Card id="attendance-desk" title="Attendance Desk">
            {attendanceFeedback ? <Alert style={{ marginBottom: 12 }} type={attendanceFeedback.type} showIcon message={attendanceFeedback.message} /> : null}
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <Alert
                type={attendanceLock?.submitted ? 'success' : attendanceLock?.opened ? 'warning' : 'info'}
                showIcon
                message={
                  attendanceLock?.submitted
                    ? attendanceLock?.submissionWindowExpired
                      ? 'Attendance submitted and locked for today'
                      : 'Attendance submitted for today'
                    : attendanceLock?.hasSavedDraft
                      ? 'Attendance draft is saved'
                    : attendanceLock?.opened
                      ? 'Attendance is open and waiting for submission'
                      : 'Attendance must be opened first'
                }
                description={
                  attendanceLock
                    ? `${attendanceLock.shopCode} opens ${attendanceLock.openingTimeLabel ?? 'on time'} and closes ${attendanceLock.closingTimeLabel ?? 'on time'}. Attendance must be submitted by ${attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel}. ${attendanceOperationalMessage}`
                    : 'Attendance cutoffs load per shop.'
                }
              />
              <Typography.Text type="secondary">Date: {dayjs(todayInputValue).format('DD MMM YYYY')}</Typography.Text>
              {attendanceLock?.openedAfterCutoff && !attendanceLock.submissionWindowExpired ? (
                <Tag color="red" style={{ width: 'fit-content' }}>
                  LATE WINDOW: submit by {attendanceLock.submissionDeadlineLabel ?? attendanceLock.cutoffLabel}
                </Tag>
              ) : null}
              <Row gutter={[8, 8]}>
                <Col span={12}>
                  <Card size="small">
                    <Typography.Text type="secondary">Active Staff</Typography.Text>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>{attendanceSummary.total}</div>
                  </Card>
                </Col>
                <Col span={12}>
                  <Card size="small">
                    <Typography.Text type="secondary">Pending Marking</Typography.Text>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>{attendanceSummary.pending}</div>
                  </Card>
                </Col>
                <Col span={12}>
                  <Card size="small">
                    <Typography.Text type="secondary">Present</Typography.Text>
                    <div style={{ fontSize: 24, fontWeight: 700 }}>{attendanceSummary.present}</div>
                  </Card>
                </Col>
                <Col span={12}>
                  <Card size="small">
                    <Typography.Text type="secondary">Other Statuses</Typography.Text>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>
                      {attendanceSummary.shortLeave + attendanceSummary.halfDay + attendanceSummary.leave + attendanceSummary.absent}
                    </div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      SHORT {attendanceSummary.shortLeave} · HALF {attendanceSummary.halfDay} · LEAVE {attendanceSummary.leave} · ABSENT {attendanceSummary.absent}
                    </Typography.Text>
                  </Card>
                </Col>
              </Row>
              <Space wrap size={8}>
                <Button
                  onClick={markAllAttendancePresent}
                  disabled={attendanceDeskDisabled || attendanceDraftRows.length === 0}
                >
                  Mark All Present
                </Button>
                <Button onClick={resetAttendanceDraft} disabled={!canManageAttendance || attendanceLock?.needsOpen === true}>
                  Reset to Saved
                </Button>
                <Button
                  type="primary"
                  ghost
                  loading={attendanceOpening}
                  disabled={!canManageAttendance || attendanceLock?.currentUserCanOpen === false}
                  onClick={() => void openTodayAttendance()}
                >
                  {attendanceLock?.submissionWindowExpired ? 'Reopen Attendance' : 'Open Today Attendance'}
                </Button>
                <Typography.Text type="secondary">
                  Only one user can manage attendance for this shop each day. Open first, then submit before the deadline. Admin can step in when needed, and late openings must be submitted within 30 minutes.
                </Typography.Text>
              </Space>
              <Table
                rowKey="employeeId"
                size="small"
                pagination={false}
                scroll={{ y: 420 }}
                dataSource={attendanceDraftRows}
                columns={[
                  {
                    title: 'Employee',
                    render: (_, row: AttendanceDraftRow) => (
                      <div>
                        <Typography.Text strong>{row.fullName}</Typography.Text>
                        <div style={{ color: '#64748b', fontSize: 12 }}>{row.employeeNo} · {row.designation}</div>
                      </div>
                    )
                  },
                  {
                    title: 'Status',
                    render: (_, row: AttendanceDraftRow) => (
                      <Select
                        value={row.status}
                        style={{ width: 140 }}
                        disabled={attendanceDeskDisabled || !canEditAttendanceRow(row)}
                        onChange={(value) =>
                          updateAttendanceDraft(row.employeeId, {
                            status: value,
                            shortLeaveHours: value === 'SHORT_LEAVE' ? row.shortLeaveHours ?? 1 : undefined
                          })
                        }
                      >
                        {getAttendanceStatusOptions(row).map((option) => (
                          <Select.Option key={option.value} value={option.value}>
                            {option.label}
                          </Select.Option>
                        ))}
                      </Select>
                    )
                  },
                  {
                    title: 'Short Hours',
                    render: (_, row: AttendanceDraftRow) => (
                      <InputNumber
                        min={0.5}
                        max={4}
                        step={0.5}
                        value={row.shortLeaveHours}
                        disabled={attendanceDeskDisabled || row.status !== 'SHORT_LEAVE' || !canEditAttendanceRow(row)}
                        onChange={(value) => updateAttendanceDraft(row.employeeId, { shortLeaveHours: Number(value ?? 0) || undefined })}
                      />
                    )
                  },
                  {
                    title: 'Notes',
                    render: (_, row: AttendanceDraftRow) => (
                      <Input
                        value={row.notes}
                        disabled={attendanceDeskDisabled || !canEditAttendanceRow(row)}
                        onChange={(event) => updateAttendanceDraft(row.employeeId, { notes: toUppercaseValue(event.target.value) })}
                      />
                    )
                  }
                ]}
              />
              <Button
                type="primary"
                ghost
                loading={attendanceSaving}
                disabled={!canManageAttendance || attendanceLock?.needsOpen === true || attendanceLock?.currentUserCanSave === false}
                onClick={() => void persistAttendance(false)}
              >
                {attendanceLock?.hasSavedDraft || attendanceLock?.submitted ? 'Save Attendance Changes' : 'Save Attendance Draft'}
              </Button>
              <Button
                type="primary"
                block
                loading={attendanceSubmitting}
                disabled={!canManageAttendance || attendanceLock?.needsOpen === true || attendanceLock?.currentUserCanSubmit === false}
                onClick={() => void persistAttendance(true)}
              >
                {attendanceLock?.submitted ? 'Resubmit Attendance for All Employees' : 'Submit Attendance for All Employees'}
              </Button>
            </Space>
          </Card>

          <Card title="Leave Applications" style={{ marginTop: 16 }}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {leaveFeedback ? <Alert type={leaveFeedback.type} showIcon message={leaveFeedback.message} /> : null}
              <Alert
                type="info"
                showIcon
                message="Leave applications are available here"
                description="Use leave applications when approval is required. CRO can submit service-side applications, Parts Desk can submit spare-parts applications, and the upper role must approve them."
              />
              <Form
                form={leaveForm}
                layout="vertical"
                initialValues={{ leaveDate: todayInputValue, leaveType: 'LEAVE' }}
                onFinish={async (values) => {
                  if (!selectedShopId) {
                    return;
                  }

                  try {
                    setLeaveSubmitting(true);
                    setLeaveFeedback(null);
                    await api.post('/hr/leave-applications', {
                      shopId: selectedShopId,
                      employeeId: values.employeeId,
                      leaveDate: new Date(values.leaveDate).toISOString(),
                      leaveType: values.leaveType,
                      shortLeaveHours: values.leaveType === 'SHORT_LEAVE' ? values.shortLeaveHours : undefined,
                      reason: values.reason
                    });
                    message.success('Leave application submitted');
                    setLeaveFeedback({ type: 'success', message: 'Leave application submitted successfully.' });
                    leaveForm.resetFields();
                    leaveForm.setFieldsValue({ leaveDate: todayInputValue, leaveType: 'LEAVE' });
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to submit leave application');
                    setLeaveFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  } finally {
                    setLeaveSubmitting(false);
                  }
                }}
              >
                <Form.Item name="employeeId" label="Employee" rules={[{ required: true }]} initialValue={undefined}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    disabled={!canSubmitLeaveApplications}
                    options={sortByText(
                      employees.filter((employee) => employee.isActive !== false),
                      (employee) => `${employee.employeeNo} ${employee.fullName}`
                    ).map((employee) => ({
                      value: employee.id,
                      label: `${employee.employeeNo} - ${employee.fullName} (${employee.designation})`
                    }))}
                  />
                </Form.Item>
                <Space style={{ display: 'flex' }}>
                  <Form.Item name="leaveDate" label="Leave Date" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <Input type="date" />
                  </Form.Item>
                  <Form.Item name="leaveType" label="Leave Type" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <Select
                      disabled={!canSubmitLeaveApplications}
                      options={[
                        { value: 'LEAVE', label: 'Leave' },
                        { value: 'HALF_DAY', label: 'Half Day' },
                        { value: 'SHORT_LEAVE', label: 'Short Leave' }
                      ]}
                    />
                  </Form.Item>
                </Space>
                <Form.Item noStyle shouldUpdate={(prev, next) => prev.leaveType !== next.leaveType}>
                  {({ getFieldValue }) =>
                    getFieldValue('leaveType') === 'SHORT_LEAVE' ? (
                      <Form.Item name="shortLeaveHours" label="Short Leave Hours" rules={[{ required: true }]}>
                        <InputNumber min={0.5} max={4} step={0.5} style={{ width: '100%' }} disabled={!canSubmitLeaveApplications} />
                      </Form.Item>
                    ) : null
                  }
                </Form.Item>
                <Form.Item name="reason" label="Reason" rules={[{ required: true, min: 5 }]}>
                  <Input.TextArea
                    rows={3}
                    disabled={!canSubmitLeaveApplications}
                    onChange={(event) => leaveForm.setFieldsValue({ reason: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
                <Button htmlType="submit" type="primary" block loading={leaveSubmitting} disabled={!canSubmitLeaveApplications}>
                  Submit Leave Application
                </Button>
              </Form>

              <Table
                rowKey="id"
                size="small"
                pagination={{ pageSize: 6 }}
                dataSource={leaveApplications}
                locale={{ emptyText: 'No leave applications submitted for this shop yet.' }}
                columns={[
                  {
                    title: 'Date',
                    width: 110,
                    render: (_, row: LeaveApplicationRecord) => dayjs(row.leaveDate).format('DD MMM YYYY')
                  },
                  {
                    title: 'Employee',
                    render: (_, row: LeaveApplicationRecord) => (
                      <div>
                        <Typography.Text strong>{row.employee.fullName}</Typography.Text>
                        <div style={{ color: '#64748b', fontSize: 12 }}>
                          {row.employee.employeeNo} · {row.employee.designation}
                        </div>
                      </div>
                    )
                  },
                  {
                    title: 'Type',
                    width: 130,
                    render: (_, row: LeaveApplicationRecord) =>
                      row.leaveType === 'SHORT_LEAVE'
                        ? `SHORT (${Number(row.shortLeaveHours ?? 0).toFixed(1)}H)`
                        : row.leaveType.replace('_', ' ')
                  },
                  {
                    title: 'Approver',
                    width: 140,
                    render: (_, row: LeaveApplicationRecord) => getLeaveApproverLaneLabel(row.approverLane)
                  },
                  {
                    title: 'Status',
                    width: 110,
                    render: (_, row: LeaveApplicationRecord) => (
                      <Tag color={row.status === 'APPROVED' ? 'green' : row.status === 'REJECTED' ? 'red' : 'gold'}>
                        {row.status}
                      </Tag>
                    )
                  },
                  {
                    title: 'Reason',
                    dataIndex: 'reason'
                  },
                  {
                    title: 'Actions',
                    width: 160,
                    render: (_, row: LeaveApplicationRecord) =>
                      row.status === 'PENDING' && canReviewLeaveApplication(row) ? (
                        <Space size={6}>
                          <Button
                            type="primary"
                            size="small"
                            loading={leaveReviewingId === row.id}
                            onClick={() => void reviewLeaveApplication(row, 'APPROVE')}
                          >
                            Approve
                          </Button>
                          <Button
                            danger
                            size="small"
                            loading={leaveReviewingId === row.id}
                            onClick={() => void reviewLeaveApplication(row, 'REJECT')}
                          >
                            Reject
                          </Button>
                        </Space>
                      ) : (
                        <Typography.Text type="secondary">
                          {row.reviewedBy?.fullName ?? row.requestedBy?.fullName ?? '-'}
                        </Typography.Text>
                      )
                  }
                ]}
              />
            </Space>
          </Card>

          <Card title="Generate Payroll" style={{ marginTop: 16 }}>
            {canManageCentralPayrollPayment ? (
              <Form
                form={payrollForm}
                layout="vertical"
                onFinish={async (values) => {
                  try {
                    setPayrollFeedback(null);
                    await api.post('/hr/payroll/generate', {
                      ...values,
                      shopId: payrollScopedShopId || selectedShopId
                    });
                    message.success('Payroll generated');
                    setPayrollFeedback({
                      type: 'success',
                      message: `Payroll generated successfully for ${payrollScopedShop?.code ?? selectedShop?.code ?? 'the selected shop'}.`
                    });
                    payrollForm.resetFields();
                    await load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to generate payroll');
                    setPayrollFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
                initialValues={{ payrollMonth: dayjs().format('YYYY-MM'), allowances: 0, deductions: 0 }}
              >
                {payrollFeedback ? <Alert style={{ marginBottom: 12 }} type={payrollFeedback.type} showIcon message={payrollFeedback.message} /> : null}
                <Form.Item label="Payroll For Shop">
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={payrollScopedShopId || undefined}
                    loading={payrollManageShopsLoading}
                    options={payrollScopeShopOptions}
                    onChange={setPayrollTargetShopId}
                  />
                </Form.Item>
                <Form.Item name="payrollMonth" label="Payroll Month (YYYY-MM)" rules={[{ required: true }]}>
                  <Input type="month" max={dayjs().format('YYYY-MM')} />
                </Form.Item>
                {payrollNeedsAttendanceFinalityNote ? (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Current month payroll needs finalized attendance"
                    description={`Payroll for ${payrollScopedShop?.code ?? selectedShop?.code ?? 'the selected shop'} will stay blocked until today's attendance is finally submitted. If any attendance day in this month is reopened or left in draft, payroll generation will also stay blocked until that day is resubmitted.`}
                  />
                ) : null}
                <Space style={{ display: 'flex' }}>
                  <Form.Item name="allowances" label="Allowances" style={{ flex: 1 }}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="deductions" label="Deductions" style={{ flex: 1 }}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Space>
                <Button htmlType="submit" type="primary" block>
                  Generate Payroll
                </Button>
              </Form>
            ) : (
              <Alert
                type="info"
                showIcon
                message="Payroll generation is managed only from Main Store"
                description="Branch shops can review payroll history, but Main Store Accounts or System Admin must generate payroll for each shop."
              />
            )}
          </Card>
        </Col>

        <Col span={15}>
          <Card
            title="Employees"
            extra={
              <Space size={8} wrap>
                <Select
                  value={employeeDocumentFilter}
                  onChange={(value) => setEmployeeDocumentFilter(value)}
                  style={{ width: 180 }}
                  options={[
                    { value: 'all', label: 'All Docs Status' },
                    { value: 'needs_attention', label: 'Needs Attention' },
                    { value: 'missing', label: 'Only Missing Docs' },
                    { value: 'expiring_soon', label: 'Only Expiring Soon' },
                    { value: 'expired', label: 'Only Expired' },
                    { value: 'ready', label: 'Only Ready' }
                  ]}
                />
                <Input.Search
                  allowClear
                  placeholder="Search employee, designation, linked user..."
                  value={employeeSearch}
                  onChange={(event) => setEmployeeSearch(event.target.value)}
                  style={{ width: 320 }}
                />
              </Space>
            }
          >
            <Space size={[8, 8]} wrap style={{ marginBottom: 12 }}>
              <Button
                size="small"
                type={employeeDocumentFilter === 'all' ? 'primary' : 'default'}
                onClick={() => setEmployeeDocumentFilter('all')}
              >
                All {employees.length}
              </Button>
              <Button
                size="small"
                type={employeeDocumentFilter === 'needs_attention' ? 'primary' : 'default'}
                danger={employeeDocumentFilter !== 'needs_attention' && employeeNeedsAttentionCount > 0}
                onClick={() => setEmployeeDocumentFilter('needs_attention')}
              >
                Needs Attention {employeeNeedsAttentionCount}
              </Button>
              <Button
                size="small"
                type={employeeDocumentFilter === 'missing' ? 'primary' : 'default'}
                danger={employeeDocumentFilter !== 'missing' && employeeDocumentStatusCounts.missing > 0}
                onClick={() => setEmployeeDocumentFilter('missing')}
              >
                Missing {employeeDocumentStatusCounts.missing}
              </Button>
              <Button
                size="small"
                type={employeeDocumentFilter === 'expiring_soon' ? 'primary' : 'default'}
                onClick={() => setEmployeeDocumentFilter('expiring_soon')}
              >
                Expiring Soon {employeeDocumentStatusCounts.expiring_soon}
              </Button>
              <Button
                size="small"
                type={employeeDocumentFilter === 'expired' ? 'primary' : 'default'}
                danger={employeeDocumentFilter !== 'expired' && employeeDocumentStatusCounts.expired > 0}
                onClick={() => setEmployeeDocumentFilter('expired')}
              >
                Expired {employeeDocumentStatusCounts.expired}
              </Button>
              <Button
                size="small"
                type={employeeDocumentFilter === 'ready' ? 'primary' : 'default'}
                onClick={() => setEmployeeDocumentFilter('ready')}
              >
                Ready {employeeDocumentStatusCounts.ready}
              </Button>
            </Space>
            <Table
              rowKey="id"
              dataSource={filteredEmployees}
              scroll={{ x: 1100 }}
              rowClassName={(row) => (row.id === highlightedEmployeeId ? 'search-highlight-row' : '')}
              columns={[
                { title: 'Employee No', dataIndex: 'employeeNo', width: 110 },
                {
                  title: 'Name',
                  width: 220,
                  render: (_, row: EmployeeRecord) => (
                    <Space size={12}>
                      <Avatar
                        size={42}
                        src={row.photoDataUrl || undefined}
                        style={{ backgroundColor: row.photoDataUrl ? undefined : '#0f8a7a' }}
                      >
                        {!row.photoDataUrl ? getEmployeeInitials(row.fullName) : null}
                      </Avatar>
                      <div>
                        <Typography.Text strong>{row.fullName}</Typography.Text>
                        <div style={{ color: '#64748b', fontSize: 12 }}>{row.phone || row.email || row.employeeNo}</div>
                      </div>
                    </Space>
                  )
                },
                { title: 'Department', dataIndex: 'department', width: 130 },
                { title: 'Designation', dataIndex: 'designation', width: 150 },
                {
                  title: 'Linked User',
                  width: 180,
                  render: (_, row: EmployeeRecord) => row.user ? `${row.user.fullName} (${row.user.username})` : <Typography.Text type="secondary">Not Linked</Typography.Text>
                },
                {
                  title: 'Compensation',
                  width: 130,
                  render: (_, row: EmployeeRecord) => row.compensationType === 'WAGES' ? 'Wages' : 'Salary'
                },
                {
                  title: 'Base / Wage',
                  width: 130,
                  render: (_, row: EmployeeRecord) => row.compensationType === 'WAGES' ? formatMoney(row.dailyWage) : formatMoney(row.basicSalary)
                },
                {
                  title: 'Target Mode',
                  width: 180,
                  render: (_, row: EmployeeRecord) => getTargetLabel(row.targetMode)
                },
                {
                  title: 'Docs',
                  width: 200,
                  render: (_, row: EmployeeRecord) => {
                    const summary = employeeComplianceSummaryById.get(row.id);
                    if (!summary) {
                      return <Typography.Text type="secondary">No summary</Typography.Text>;
                    }

                    const primaryTag =
                      summary.status === 'expired' ? (
                        <Tag color="red">Expired</Tag>
                      ) : summary.status === 'missing' ? (
                        <Tag color="orange">Missing</Tag>
                      ) : summary.status === 'expiring_soon' ? (
                        <Tag color="gold">Expiring</Tag>
                      ) : (
                        <Tag color="green">Ready</Tag>
                      );

                    const detailParts = [
                      summary.missingCount > 0 ? `${summary.missingCount} missing` : null,
                      summary.expiredCount > 0 ? `${summary.expiredCount} expired` : null,
                      summary.expiringSoonCount > 0 ? `${summary.expiringSoonCount} expiring` : null
                    ].filter(Boolean);

                    const tooltipText =
                      summary.items.length === 0
                        ? 'No required documents for this employee profile yet.'
                        : summary.items
                            .map((item) => `${item.label}: ${item.status.replace('_', ' ')}`)
                            .join(' • ');

                    return (
                      <Tooltip title={tooltipText}>
                        <div>
                          <Space size={[4, 4]} wrap>
                            {primaryTag}
                            {summary.items.length ? <Tag>{summary.readyCount}/{summary.items.length}</Tag> : null}
                          </Space>
                          <div style={{ color: '#64748b', fontSize: 12, marginTop: 4 }}>
                            {detailParts.length > 0 ? detailParts.join(' • ') : 'All required files look good'}
                          </div>
                        </div>
                      </Tooltip>
                    );
                  }
                },
                {
                  title: 'Status',
                  width: 100,
                  render: (_, row: EmployeeRecord) => row.isActive === false ? <Tag color="default">Inactive</Tag> : <Tag color="green">Active</Tag>
                },
                {
                  title: 'Actions',
                  fixed: 'right',
                  width: 340,
                  render: (_, row: EmployeeRecord) => (
                    <Space size={6} wrap>
                      <Button size="small" onClick={() => void openEmployeeDetail(row)}>View</Button>
                      <Button size="small" onClick={() => openEmployeeEditor(row)}>Edit</Button>
                      <Button size="small" onClick={() => printEmployeeForm(row)}>Form</Button>
                      <Button size="small" onClick={() => printEmployeeCard(row)}>Card</Button>
                      <Button size="small" onClick={() => printEmployeeCommissionAgreement(row)}>Agreement</Button>
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          <Card
            title="Attendance History"
            style={{ marginTop: 12 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search date, employee, attendance status..."
                value={attendanceSearch}
                onChange={(event) => setAttendanceSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredAttendance}
              columns={[
                { title: 'Date', render: (_, row: AttendanceRecord) => dayjs(row.attendanceDate).format('DD MMM YYYY') },
                { title: 'Employee', render: (_, row: AttendanceRecord) => `${row.employee.fullName} (${row.employee.employeeNo})` },
                { title: 'Designation', render: (_, row: AttendanceRecord) => row.employee.designation },
                { title: 'Status', dataIndex: 'status' },
                {
                  title: 'Short Leave Hours',
                  render: (_, row: AttendanceRecord) => row.status === 'SHORT_LEAVE' ? Number(row.shortLeaveHours ?? 0).toFixed(1) : '-'
                },
                { title: 'Notes', dataIndex: 'notes' }
              ]}
            />
          </Card>

          <Card
            title="Payroll History"
            style={{ marginTop: 12 }}
            extra={
              <Space size={8}>
                {canManageCentralPayrollPayment ? (
                  <Select
                    showSearch
                    optionFilterProp="label"
                    value={payrollScopedShopId || undefined}
                    loading={payrollManageShopsLoading}
                    options={payrollScopeShopOptions}
                    onChange={setPayrollTargetShopId}
                    style={{ width: 220 }}
                  />
                ) : null}
                <Input.Search
                  allowClear
                  placeholder="Search month, employee, salary, status..."
                  value={payrollSearch}
                  onChange={(event) => setPayrollSearch(event.target.value)}
                  style={{ width: 320 }}
                />
              </Space>
            }
          >
            {canManageCentralPayrollPayment ? (
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message="Payroll expense stays on the selected shop, but payment is funded from Main Store"
                description={`Viewing payroll for ${payrollScopedShop?.code ?? selectedShop?.code ?? 'the selected shop'}. Use Mark Paid to settle through Main Store Cash or Cash Admin.`}
              />
            ) : (
              <Alert
                style={{ marginBottom: 12 }}
                type="info"
                showIcon
                message="Payroll payment is managed only from Main Store Accounts"
                description="Branch views can review payroll history, but Main Store Accounts or System Admin must mark payroll as paid."
              />
            )}
            <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
              <Col span={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Payroll Rows</Typography.Text>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{payrollSummary.rows}</div>
                </Card>
              </Col>
              <Col span={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Pending</Typography.Text>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{payrollSummary.pending}</div>
                </Card>
              </Col>
              <Col span={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Paid</Typography.Text>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{payrollSummary.paid}</div>
                </Card>
              </Col>
              <Col span={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Net Total</Typography.Text>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{formatMoney(payrollSummary.totalNet)}</div>
                </Card>
              </Col>
            </Row>
            <Table
              rowKey="id"
              dataSource={filteredPayroll}
              scroll={{ x: 1100 }}
              columns={[
                { title: 'Month', dataIndex: 'payrollMonth' },
                { title: 'Employee', render: (_, row: PayrollRecord) => row.employee.fullName },
                { title: 'Attendance Units', render: (_, row: PayrollRecord) => Number(row.attendanceUnits ?? 0).toFixed(2) },
                { title: 'Attendance Component', render: (_, row: PayrollRecord) => formatMoney(row.attendanceComponent) },
                { title: 'Target Metric', render: (_, row: PayrollRecord) => formatMoney(row.targetMetricValue) },
                { title: 'Target Progress %', render: (_, row: PayrollRecord) => Number(row.targetProgressPercent ?? 0).toFixed(2) },
                { title: 'Target Component', render: (_, row: PayrollRecord) => formatMoney(row.targetComponent) },
                { title: 'Net Salary', render: (_, row: PayrollRecord) => formatMoney(row.netSalary) },
                { title: 'Status', dataIndex: 'status' },
                {
                  title: 'Pay',
                  render: (_, row: PayrollRecord) => (
                    <Button
                      disabled={row.status === 'PAID' || !canManageCentralPayrollPayment}
                      onClick={() => {
                        const defaultFundingHead = (payrollFundingContext?.treasuryAccounts ?? []).find((head: any) => head.code === 'CASH_ADMIN');
                        setPayrollPayTarget(row);
                        payrollPayForm.setFieldsValue({
                          paidByAccountHeadId: payrollPayForm.getFieldValue('paidByAccountHeadId') ?? defaultFundingHead?.id
                        });
                      }}
                    >
                      Mark Paid
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Col>
      </Row>
      )}

      <Drawer
        open={Boolean(employeeDetailTarget)}
        title={employeeDetailTarget ? `Employee Detail · ${employeeDetailTarget.fullName}` : 'Employee Detail'}
        width={860}
        onClose={() => {
          setEmployeeDetailTarget(null);
          setEmployeeDocuments([]);
          setEmployeeDocumentUpload(null);
          setEmployeeDocumentFeedback(null);
          employeeDocumentForm.resetFields();
        }}
        destroyOnHidden
      >
        {employeeDetailTarget ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Card>
              <Space size={16} align="start" wrap>
                <Avatar
                  size={88}
                  src={employeeDetailTarget.photoDataUrl || undefined}
                  style={{ backgroundColor: employeeDetailTarget.photoDataUrl ? undefined : '#0f8a7a', fontSize: 28 }}
                >
                  {!employeeDetailTarget.photoDataUrl ? getEmployeeInitials(employeeDetailTarget.fullName) : null}
                </Avatar>
                <div style={{ flex: 1, minWidth: 240 }}>
                  <Typography.Title level={4} style={{ margin: 0 }}>
                    {employeeDetailTarget.fullName}
                  </Typography.Title>
                  <Typography.Paragraph type="secondary" style={{ marginTop: 6, marginBottom: 8 }}>
                    {employeeDetailTarget.designation} · {employeeDetailTarget.department} · {employeeDetailTarget.employeeNo}
                  </Typography.Paragraph>
                  <Space wrap>
                    <Tag color={employeeDetailTarget.isActive === false ? 'default' : 'green'}>
                      {employeeDetailTarget.isActive === false ? 'INACTIVE / LEFT' : 'ACTIVE'}
                    </Tag>
                    <Tag>{employeeDetailTarget.compensationType === 'WAGES' ? 'WAGES' : 'SALARY'}</Tag>
                    {employeeDetailTarget.user ? <Tag color="blue">{employeeDetailTarget.user.username}</Tag> : null}
                  </Space>
                </div>
                <Space wrap>
                  <Button onClick={() => printEmployeeForm(employeeDetailTarget)}>Print Form</Button>
                  <Button onClick={() => printEmployeeCard(employeeDetailTarget)}>Print Card</Button>
                  <Button onClick={() => printEmployeeCommissionAgreement(employeeDetailTarget)}>Print Agreement</Button>
                </Space>
              </Space>
            </Card>

            <Card title="Employment Snapshot" size="small">
              <Descriptions
                bordered
                size="small"
                column={2}
                items={[
                  { key: 'employeeNo', label: 'Employee No', children: employeeDetailTarget.employeeNo },
                  { key: 'department', label: 'Department', children: employeeDetailTarget.department },
                  { key: 'designation', label: 'Designation', children: employeeDetailTarget.designation },
                  {
                    key: 'linkedUser',
                    label: 'Linked User',
                    children: employeeDetailTarget.user ? `${employeeDetailTarget.user.fullName} (${employeeDetailTarget.user.username})` : 'Not Linked'
                  },
                  {
                    key: 'compensation',
                    label: 'Compensation',
                    children: employeeDetailTarget.compensationType === 'WAGES' ? 'Wages' : 'Salary'
                  },
                  {
                    key: 'base',
                    label: employeeDetailTarget.compensationType === 'WAGES' ? 'Daily Wage' : 'Basic Salary',
                    children:
                      employeeDetailTarget.compensationType === 'WAGES'
                        ? formatMoney(employeeDetailTarget.dailyWage)
                        : formatMoney(employeeDetailTarget.basicSalary)
                  },
                  { key: 'joinDate', label: 'Join Date', children: dayjs(employeeDetailTarget.joinDate).format('DD MMM YYYY') },
                  { key: 'targetMode', label: 'Target Mode', children: getTargetLabel(employeeDetailTarget.targetMode) },
                  {
                    key: 'targetValue',
                    label: 'Target Value',
                    children: employeeDetailTarget.targetValue != null ? formatMoney(employeeDetailTarget.targetValue) : '-'
                  },
                  { key: 'attendanceWeight', label: 'Attendance Weight %', children: String(employeeDetailTarget.attendanceWeightPercent ?? 100) },
                  { key: 'targetWeight', label: 'Target Weight %', children: String(employeeDetailTarget.targetWeightPercent ?? 0) },
                  {
                    key: 'salesManager',
                    label: 'Sales Manager Dropdown',
                    children: employeeDetailTarget.useInSalesManagerDropdown ? 'Shown' : 'Hidden'
                  }
                ]}
              />
            </Card>

            <Card title="Personal Details" size="small">
              <Descriptions
                bordered
                size="small"
                column={2}
                items={[
                  { key: 'phone', label: 'Phone', children: employeeDetailTarget.phone || '-' },
                  { key: 'email', label: 'Email', children: employeeDetailTarget.email || '-' },
                  { key: 'cnic', label: 'CNIC', children: employeeDetailTarget.cnic || '-' },
                  {
                    key: 'cnicExpiry',
                    label: 'CNIC Expiry',
                    children: employeeDetailTarget.cnicExpiryDate ? dayjs(employeeDetailTarget.cnicExpiryDate).format('DD MMM YYYY') : '-'
                  },
                  {
                    key: 'dob',
                    label: 'Date of Birth',
                    children: employeeDetailTarget.dateOfBirth ? dayjs(employeeDetailTarget.dateOfBirth).format('DD MMM YYYY') : '-'
                  },
                  { key: 'address', label: 'Address', span: 2, children: employeeDetailTarget.address || '-' },
                  { key: 'notes', label: 'Other Details / Notes', span: 2, children: employeeDetailTarget.notes || '-' }
                ]}
              />
            </Card>

            <Card title="Family & Emergency Contacts" size="small">
              <Descriptions
                bordered
                size="small"
                column={2}
                items={[
                  { key: 'fatherName', label: 'Father Name', children: employeeDetailTarget.fatherName || '-' },
                  { key: 'fatherPhone', label: 'Father Phone', children: employeeDetailTarget.fatherPhone || '-' },
                  { key: 'motherName', label: 'Mother Name', children: employeeDetailTarget.motherName || '-' },
                  { key: 'motherPhone', label: 'Mother Phone', children: employeeDetailTarget.motherPhone || '-' },
                  { key: 'siblings', label: 'Siblings Contact Numbers', span: 2, children: employeeDetailTarget.siblingContactNumbers || '-' },
                  { key: 'emergency1', label: 'Primary Emergency Contact', children: employeeDetailTarget.emergencyContactName || '-' },
                  { key: 'emergencyPhone1', label: 'Primary Contact Phone', children: employeeDetailTarget.emergencyContactPhone || '-' },
                  { key: 'emergencyRelation1', label: 'Primary Relation', children: employeeDetailTarget.emergencyContactRelation || '-' },
                  { key: 'emergency2', label: 'Secondary Emergency Contact', children: employeeDetailTarget.secondaryEmergencyName || '-' },
                  { key: 'emergencyPhone2', label: 'Secondary Contact Phone', children: employeeDetailTarget.secondaryEmergencyPhone || '-' },
                  { key: 'emergencyRelation2', label: 'Secondary Relation', children: employeeDetailTarget.secondaryEmergencyRelation || '-' }
                ]}
              />
            </Card>

            <Card title="Background Summary" size="small">
              <Descriptions
                bordered
                size="small"
                column={2}
                items={[
                  { key: 'nationality', label: 'Nationality', children: employeeDetailTarget.nationality || '-' },
                  { key: 'maritalStatus', label: 'Marital Status', children: employeeDetailTarget.maritalStatus || '-' },
                  { key: 'bloodGroup', label: 'Blood Group', children: employeeDetailTarget.bloodGroup || '-' },
                  { key: 'referenceName', label: 'Reference Name', children: employeeDetailTarget.referenceName || '-' },
                  { key: 'referencePhone', label: 'Reference Phone', children: employeeDetailTarget.referencePhone || '-' },
                  { key: 'referenceRelation', label: 'Reference Relation / Title', children: employeeDetailTarget.referenceRelation || '-' },
                  { key: 'educationSummary', label: 'Education Summary', span: 2, children: employeeDetailTarget.educationSummary || '-' },
                  {
                    key: 'employmentSummary',
                    label: 'Previous Employment Summary',
                    span: 2,
                    children: employeeDetailTarget.previousEmploymentSummary || '-'
                  },
                  { key: 'medicalNotes', label: 'Medical / Special Notes', span: 2, children: employeeDetailTarget.medicalNotes || '-' }
                ]}
              />
            </Card>

            <Card title="Document Compliance" size="small">
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {employeeDetailCompliance.length === 0 ? (
                  <Alert type="info" showIcon message="No mandatory document rules matched this employee profile." />
                ) : (
                  employeeDetailCompliance.map((item) => (
                    <Card key={item.documentType} size="small">
                      <Space direction="vertical" size={6} style={{ width: '100%' }}>
                        <Space wrap>
                          <Typography.Text strong>{item.label}</Typography.Text>
                          {getDocumentComplianceTag(item)}
                          {item.expiryDate ? (
                            <Tag color={item.status === 'expired' ? 'red' : item.status === 'expiring_soon' ? 'orange' : 'blue'}>
                              EXPIRES {dayjs(item.expiryDate).format('DD MMM YYYY')}
                            </Tag>
                          ) : null}
                        </Space>
                        <Typography.Text type="secondary">{item.reason}</Typography.Text>
                        <Typography.Text type="secondary">
                          {item.matchedDocument
                            ? `Matched with ${item.matchedDocument.title}`
                            : 'Upload this staff file to complete the employee record.'}
                        </Typography.Text>
                      </Space>
                    </Card>
                  ))
                )}
              </Space>
            </Card>

            <Card title="Employee Timeline" size="small">
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                {employeeDetailTimeline.length === 0 ? (
                  <Alert type="info" showIcon message="Timeline details will appear here as employee records and documents grow." />
                ) : (
                  employeeDetailTimeline.map((item) => (
                    <Card key={item.key} size="small">
                      <Space direction="vertical" size={4}>
                        <Space wrap>
                          <Typography.Text strong>{item.title}</Typography.Text>
                          {item.date ? <Tag>{dayjs(item.date).format('DD MMM YYYY, hh:mm A')}</Tag> : null}
                        </Space>
                        <Typography.Text type="secondary">{item.detail}</Typography.Text>
                      </Space>
                    </Card>
                  ))
                )}
              </Space>
            </Card>

            <Card title="Staff Files" size="small" loading={employeeDocumentsLoading}>
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                {employeeDocumentFeedback ? (
                  <Alert type={employeeDocumentFeedback.type} showIcon message={employeeDocumentFeedback.message} />
                ) : null}

                {canManageEmployees ? (
                  <Form
                    form={employeeDocumentForm}
                    layout="vertical"
                    onFinish={async (values) => {
                      if (!employeeDetailTarget) {
                        return;
                      }
                      if (!employeeDocumentUpload) {
                        const detail = 'Choose a file before uploading employee documents.';
                        setEmployeeDocumentFeedback({ type: 'error', message: detail });
                        message.error(detail);
                        return;
                      }
                      try {
                        setEmployeeDocumentSubmitting(true);
                        await api.post(`/hr/employees/${employeeDetailTarget.id}/documents`, {
                          documentType: values.documentType,
                          title: values.title,
                          expiryDate: values.expiryDate ? new Date(values.expiryDate).toISOString() : undefined,
                          notes: values.notes,
                          fileName: employeeDocumentUpload.fileName,
                          mimeType: employeeDocumentUpload.mimeType,
                          fileDataUrl: employeeDocumentUpload.fileDataUrl
                        });
                        message.success('Employee document uploaded');
                        setEmployeeDocumentFeedback({ type: 'success', message: 'Staff file uploaded successfully.' });
                        employeeDocumentForm.resetFields();
                        setEmployeeDocumentUpload(null);
                        await loadEmployeeDocuments(employeeDetailTarget.id);
                      } catch (error) {
                        const detail = getApiErrorMessage(error, 'Failed to upload employee document');
                        setEmployeeDocumentFeedback({ type: 'error', message: detail });
                        message.error(detail);
                      } finally {
                        setEmployeeDocumentSubmitting(false);
                      }
                    }}
                  >
                    <Row gutter={12}>
                      <Col xs={24} md={8}>
                        <Form.Item name="documentType" label="Document Type" rules={[{ required: true }]}>
                          <Select options={EMPLOYEE_DOCUMENT_TYPE_OPTIONS as any} placeholder="Select document type" />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name="title" label="Document Title">
                          <Input placeholder="Optional title" onChange={(event) => employeeDocumentForm.setFieldsValue({ title: toUppercaseValue(event.target.value) })} />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={8}>
                        <Form.Item name="expiryDate" label="Expiry Date">
                          <Input type="date" />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={12}>
                      <Col xs={24} md={12}>
                        <Form.Item label="Select File" required>
                          <Space direction="vertical" size={8} style={{ width: '100%' }}>
                            <input
                              type="file"
                              accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx"
                              onChange={(event) => {
                                const file = event.target.files?.[0];
                                if (!file) {
                                  return;
                                }
                                if (file.size > 4 * 1024 * 1024) {
                                  message.error('Keep staff files under 4 MB.');
                                  event.target.value = '';
                                  return;
                                }
                                const reader = new FileReader();
                                reader.onload = () => {
                                  const result = typeof reader.result === 'string' ? reader.result : '';
                                  setEmployeeDocumentUpload({
                                    fileName: file.name,
                                    mimeType: file.type || 'application/octet-stream',
                                    fileDataUrl: result
                                  });
                                };
                                reader.onerror = () => {
                                  message.error('Failed to read selected staff file.');
                                };
                                reader.readAsDataURL(file);
                                event.target.value = '';
                              }}
                            />
                            <Typography.Text type="secondary">
                              {employeeDocumentUpload ? `Selected: ${employeeDocumentUpload.fileName}` : 'Supported: PDF, image, DOC, DOCX'}
                            </Typography.Text>
                          </Space>
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={12}>
                        <Form.Item name="notes" label="Notes">
                          <Input.TextArea rows={2} onChange={(event) => employeeDocumentForm.setFieldsValue({ notes: toUppercaseValue(event.target.value) })} />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Space>
                      <Button htmlType="submit" type="primary" loading={employeeDocumentSubmitting}>
                        Upload File
                      </Button>
                      <Button
                        onClick={() => {
                          employeeDocumentForm.resetFields();
                          setEmployeeDocumentUpload(null);
                        }}
                        disabled={!employeeDocumentUpload && !employeeDocumentSubmitting}
                      >
                        Clear Upload
                      </Button>
                    </Space>
                  </Form>
                ) : null}

                {employeeDocuments.length === 0 ? (
                  <Alert type="info" showIcon message="No staff files uploaded yet." />
                ) : (
                  employeeDocuments.map((documentRecord) => (
                    <Card key={documentRecord.id} size="small">
                      <Space direction="vertical" size={8} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color="blue">{getEmployeeDocumentTypeLabel(documentRecord.documentType)}</Tag>
                          <Typography.Text strong>{documentRecord.title}</Typography.Text>
                          <Typography.Text type="secondary">{documentRecord.fileName}</Typography.Text>
                          {employeeDetailCompliance.some(
                            (item) => item.documentType === documentRecord.documentType && item.matchedDocument?.id === documentRecord.id
                          ) ? <Tag color="gold">REQUIRED</Tag> : null}
                          {documentRecord.expiryDate ? (
                            <Tag color={getDocumentExpiryStatus(documentRecord.expiryDate) === 'expired' ? 'red' : getDocumentExpiryStatus(documentRecord.expiryDate) === 'expiring_soon' ? 'orange' : 'blue'}>
                              {getDocumentExpiryStatus(documentRecord.expiryDate) === 'expired'
                                ? `EXPIRED ${dayjs(documentRecord.expiryDate).format('DD MMM YYYY')}`
                                : `EXPIRES ${dayjs(documentRecord.expiryDate).format('DD MMM YYYY')}`}
                            </Tag>
                          ) : null}
                        </Space>
                        <Typography.Text type="secondary">
                          Uploaded {dayjs(documentRecord.createdAt).format('DD MMM YYYY, hh:mm A')}
                        </Typography.Text>
                        {documentRecord.notes ? <Typography.Paragraph style={{ marginBottom: 0 }}>{documentRecord.notes}</Typography.Paragraph> : null}
                        <Space wrap>
                          <Button size="small" onClick={() => void openEmployeeDocument(documentRecord)}>
                            Open
                          </Button>
                          <Button size="small" onClick={() => void downloadEmployeeDocument(documentRecord)}>
                            Download
                          </Button>
                          {canManageEmployees ? (
                            <Button
                              danger
                              size="small"
                              loading={employeeDocumentSubmitting}
                              onClick={() =>
                                Modal.confirm({
                                  title: 'Delete employee file?',
                                  content: `Remove ${documentRecord.title} from this employee record?`,
                                  okText: 'Delete',
                                  okButtonProps: { danger: true },
                                  onOk: () => deleteEmployeeDocument(documentRecord)
                                })
                              }
                            >
                              Delete
                            </Button>
                          ) : null}
                        </Space>
                      </Space>
                    </Card>
                  ))
                )}
              </Space>
            </Card>
          </Space>
        ) : null}
      </Drawer>

      <Modal
        open={employeeSetupOpen}
        title="Create Employee"
        footer={null}
        onCancel={() => setEmployeeSetupOpen(false)}
        destroyOnHidden
        width={1460}
        className="employee-setup-modal"
      >
        <Form
          form={employeeForm}
          layout="vertical"
          className="employee-setup-form"
          onFinish={async (values) => {
            try {
              setEmployeeFeedback(null);
              await api.post('/hr/employees', {
                ...values,
                shopId: selectedShopId,
                cnicExpiryDate: values.cnicExpiryDate ? new Date(values.cnicExpiryDate).toISOString() : undefined,
                dateOfBirth: values.dateOfBirth ? new Date(values.dateOfBirth).toISOString() : undefined,
                joinDate: new Date(values.joinDate).toISOString(),
                useInSalesManagerDropdown: values.useInSalesManagerDropdown === true
              });
              message.success('Employee created');
              setEmployeeFeedback({ type: 'success', message: 'Employee created successfully.' });
              employeeForm.resetFields();
              employeeForm.setFieldsValue({
                joinDate: todayInputValue,
                useInSalesManagerDropdown: false,
                compensationType: 'SALARY',
                targetMode: 'NONE',
                targetServiceSelectionMode: 'COMBINED',
                targetServiceTypeIds: [],
                attendanceWeightPercent: 100,
                targetWeightPercent: 0,
                basicSalary: 0,
                dailyWage: 0
              });
              setEmployeeSetupOpen(false);
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to create employee');
              setEmployeeFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {employeeFeedback ? <Alert style={{ marginBottom: 12 }} type={employeeFeedback.type} showIcon message={employeeFeedback.message} /> : null}
          <EmployeeFormFields
            form={employeeForm}
            canManageLink={canManageEmployees}
            todayInputValue={todayInputValue}
            departmentOptions={departmentOptions}
            designationOptions={designationOptions}
            linkableUserOptions={linkableUserOptions}
            serviceTypeOptions={serviceTypes}
            supportsServiceTargets={selectedShop?.supportsServices === true}
          />
          <div className="employee-setup-submit">
            <Button htmlType="submit" type="primary">
              Save Employee
            </Button>
          </div>
        </Form>
      </Modal>

      <Modal
        open={Boolean(payrollPayTarget)}
        title={payrollPayTarget ? `Mark Payroll Paid - ${payrollPayTarget.employee?.fullName}` : 'Mark Payroll Paid'}
        okText="Confirm Payment"
        confirmLoading={payrollPaySubmitting}
        onOk={async () => {
          if (!payrollPayTarget) {
            return;
          }

          try {
            const values = await payrollPayForm.validateFields();
            setPayrollPaySubmitting(true);
            setPayrollFeedback(null);
            await api.patch(`/hr/payroll/${payrollPayTarget.id}/pay`, values);
            message.success('Payroll marked as paid');
            setPayrollFeedback({
              type: 'success',
              message: `Payroll ${payrollPayTarget.payrollMonth} marked as paid through Main Store funding for ${payrollScopedShop?.code ?? selectedShop?.code ?? 'the selected shop'}.`
            });
            setPayrollPayTarget(null);
            payrollPayForm.resetFields();
            await load();
          } catch (error) {
            const detail = getApiErrorMessage(error, 'Failed to update payroll status');
            setPayrollFeedback({ type: 'error', message: detail });
            message.error(detail);
          } finally {
            setPayrollPaySubmitting(false);
          }
        }}
        onCancel={() => {
          if (!payrollPaySubmitting) {
            setPayrollPayTarget(null);
            payrollPayForm.resetFields();
          }
        }}
        destroyOnHidden
      >
        <Form form={payrollPayForm} layout="vertical">
          <Alert
            style={{ marginBottom: 12 }}
            type="info"
            showIcon
            message="Payroll cash-out is always funded from Main Store"
            description={`The payroll expense remains on ${payrollScopedShop?.code ?? selectedShop?.code ?? 'this shop'}, but payment reduces Main Store Cash or Cash Admin.`}
          />
          <Form.Item name="paidByAccountHeadId" label="Paid From Main Store" rules={[{ required: true }]}> 
            <Select showSearch optionFilterProp="label" loading={payrollFundingLoading} options={payrollFundingAccountOptions} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={Boolean(employeeEditTarget)}
        title={employeeEditTarget ? `Edit Employee - ${employeeEditTarget.fullName}` : 'Edit Employee'}
        width={1460}
        className="employee-setup-modal"
        okText="Save Changes"
        confirmLoading={employeeEditSubmitting}
        onOk={() => void submitEmployeeEdit()}
        onCancel={() => {
          if (!employeeEditSubmitting) {
            setEmployeeEditTarget(null);
            employeeEditForm.resetFields();
          }
        }}
        destroyOnHidden
      >
        <Form form={employeeEditForm} layout="vertical" className="employee-setup-form">
          {employeeEditFeedback ? <Alert style={{ marginBottom: 12 }} type={employeeEditFeedback.type} showIcon message={employeeEditFeedback.message} /> : null}
          <EmployeeFormFields
            form={employeeEditForm}
            canManageLink={canManageEmployees}
            todayInputValue={todayInputValue}
            departmentOptions={departmentOptions}
            designationOptions={designationOptions}
            linkableUserOptions={linkableUserOptions}
            serviceTypeOptions={serviceTypes}
            supportsServiceTargets={selectedShop?.supportsServices === true}
            includeStatus
          />
        </Form>
      </Modal>
    </>
  );
}

function EmployeeFormFields({
  form,
  canManageLink,
  todayInputValue,
  departmentOptions,
  designationOptions,
  linkableUserOptions,
  serviceTypeOptions,
  supportsServiceTargets,
  includeStatus = false
}: {
  form: any;
  canManageLink: boolean;
  todayInputValue: string;
  departmentOptions: Array<{ value: string; label: string }>;
  designationOptions: Array<{ value: string; label: string }>;
  linkableUserOptions: Array<{ value: string; label: string; disabled?: boolean }>;
  serviceTypeOptions: ServiceTypeOption[];
  supportsServiceTargets: boolean;
  includeStatus?: boolean;
}) {
  const compensationType = Form.useWatch('compensationType', form);
  const targetMode = Form.useWatch('targetMode', form);
  const selectedServiceTypeIds = Form.useWatch('targetServiceTypeIds', form) ?? [];
  const selectedDepartment = Form.useWatch('department', form);
  const selectedDesignation = Form.useWatch('designation', form);

  useEffect(() => {
    if (compensationType !== 'WAGES') {
      return;
    }

    form.setFieldsValue({
      targetMode: 'NONE',
      targetValue: undefined,
      targetServiceSelectionMode: 'COMBINED',
      targetServiceTypeIds: [],
      attendanceWeightPercent: 100,
      targetWeightPercent: 0
    });
  }, [compensationType, form]);

  useEffect(() => {
    if (targetMode !== 'NONE') {
      return;
    }

    form.setFieldsValue({
      targetValue: undefined,
      targetServiceSelectionMode: 'COMBINED',
      targetServiceTypeIds: [],
      attendanceWeightPercent: 100,
      targetWeightPercent: 0
    });
  }, [form, targetMode]);

  const mergedDepartmentOptions = useMemo(() => {
    const items = new Map(departmentOptions.map((option) => [option.value, option]));
    if (selectedDepartment && !items.has(selectedDepartment)) {
      items.set(selectedDepartment, { value: selectedDepartment, label: selectedDepartment });
    }
    return Array.from(items.values());
  }, [departmentOptions, selectedDepartment]);

  const mergedDesignationOptions = useMemo(() => {
    const items = new Map(designationOptions.map((option) => [option.value, option]));
    if (selectedDesignation && !items.has(selectedDesignation)) {
      items.set(selectedDesignation, { value: selectedDesignation, label: selectedDesignation });
    }
    return Array.from(items.values());
  }, [designationOptions, selectedDesignation]);

  const targetModeOptions = useMemo(
    () =>
      EMPLOYEE_TARGET_MODE_OPTIONS.filter(
        (option) => supportsServiceTargets || option.value !== 'SERVICE_DAILY_TARGET'
      ),
    [supportsServiceTargets]
  );

  const serviceTypeSelectOptions = useMemo(
    () =>
      sortByText(serviceTypeOptions, (entry) => entry.name).map((entry) => ({
        value: entry.id,
        label: entry.name
      })),
    [serviceTypeOptions]
  );

  const requiredDocumentRules = useMemo(
    () =>
      buildEmployeeDocumentRequirements({
        department: selectedDepartment,
        designation: selectedDesignation,
        compensationType: compensationType === 'WAGES' ? 'WAGES' : 'SALARY'
      }),
    [compensationType, selectedDepartment, selectedDesignation]
  );

  return (
    <>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
        Mechanics and service staff should be maintained here, then assigned to platforms from Services.
      </Typography.Paragraph>
      <div className="employee-setup-layout">
        <div className="employee-setup-column">
          <Card size="small" title="Identity & Login" className="employee-setup-panel">
            <Form.Item name="fullName" label="Full Name" rules={[{ required: true }]}>
              <Input onChange={(event) => form.setFieldsValue({ fullName: toUppercaseValue(event.target.value) })} />
            </Form.Item>
            <Form.Item name="userId" label="Linked Login User">
              <Select
                allowClear
                showSearch
                optionFilterProp="label"
                disabled={!canManageLink}
                options={linkableUserOptions}
                placeholder="Optional - link a login user to this employee"
              />
            </Form.Item>
            <Form.Item name="photoDataUrl" hidden>
              <Input />
            </Form.Item>
            <Form.Item shouldUpdate noStyle>
              {() => {
                const currentPhotoDataUrl = form.getFieldValue('photoDataUrl') as string | undefined;
                return (
                  <Form.Item label="Employee Photo" style={{ marginBottom: 0 }}>
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (!file) {
                            return;
                          }
                          if (file.size > 1024 * 1024) {
                            message.error('Keep the employee photo under 1 MB.');
                            event.target.value = '';
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            const result = typeof reader.result === 'string' ? reader.result : '';
                            form.setFieldsValue({ photoDataUrl: result });
                          };
                          reader.onerror = () => {
                            message.error('Failed to read employee photo.');
                          };
                          reader.readAsDataURL(file);
                          event.target.value = '';
                        }}
                      />
                      <Space wrap>
                        <Button size="small" onClick={() => form.setFieldsValue({ photoDataUrl: '' })} disabled={!currentPhotoDataUrl}>
                          Clear Photo
                        </Button>
                        <Typography.Text type="secondary">
                          Used in the full employee form, employee card, and commission agreement print.
                        </Typography.Text>
                      </Space>
                      {currentPhotoDataUrl ? (
                        <div className="employee-setup-photo-preview">
                          <img
                            src={currentPhotoDataUrl}
                            alt="Employee photo preview"
                            style={{ width: 112, height: 132, objectFit: 'cover', borderRadius: 10 }}
                          />
                        </div>
                      ) : (
                        <Typography.Text type="secondary">
                          Optional. Leave blank if you want to paste or attach the photo manually on print.
                        </Typography.Text>
                      )}
                    </Space>
                  </Form.Item>
                );
              }}
            </Form.Item>
          </Card>

          <Card size="small" title="Personal Details" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="phone" label="Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="email" label="Email">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="cnic" label="CNIC" tooltip="Format: 00000-0000000-0">
                  <Input placeholder="00000-0000000-0" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="cnicExpiryDate" label="CNIC Expiry Date">
                  <Input type="date" />
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Form.Item name="dateOfBirth" label="Date of Birth">
                  <Input type="date" max={todayInputValue} />
                </Form.Item>
              </Col>
              <Col xs={24} md={14}>
                <Form.Item name="address" label="Address">
                  <Input onChange={(event) => form.setFieldsValue({ address: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
            </Row>
          </Card>
        </div>

        <div className="employee-setup-column">
          <Card size="small" title="Family Details" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="fatherName" label="Father Name">
                  <Input onChange={(event) => form.setFieldsValue({ fatherName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="fatherPhone" label="Father Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="motherName" label="Mother Name">
                  <Input onChange={(event) => form.setFieldsValue({ motherName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="motherPhone" label="Mother Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="siblingContactNumbers" label="Siblings Contact Numbers" tooltip="You can enter multiple numbers or a short note." style={{ marginBottom: 0 }}>
                  <Input.TextArea
                    rows={2}
                    placeholder="For example: BROTHER 0300-1234567, SISTER 0311-9876543"
                    onChange={(event) => form.setFieldsValue({ siblingContactNumbers: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Emergency Contacts" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={10}>
                <Form.Item name="emergencyContactName" label="Primary Emergency Contact">
                  <Input onChange={(event) => form.setFieldsValue({ emergencyContactName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="emergencyContactPhone" label="Primary Contact Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="emergencyContactRelation" label="Relation">
                  <Input onChange={(event) => form.setFieldsValue({ emergencyContactRelation: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Form.Item name="secondaryEmergencyName" label="Secondary Emergency Contact">
                  <Input onChange={(event) => form.setFieldsValue({ secondaryEmergencyName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="secondaryEmergencyPhone" label="Secondary Contact Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="secondaryEmergencyRelation" label="Relation">
                  <Input onChange={(event) => form.setFieldsValue({ secondaryEmergencyRelation: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="notes" label="Other Details / Notes" style={{ marginBottom: 0 }}>
                  <Input.TextArea rows={3} onChange={(event) => form.setFieldsValue({ notes: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Background Summary" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={8}>
                <Form.Item name="nationality" label="Nationality">
                  <Input onChange={(event) => form.setFieldsValue({ nationality: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="maritalStatus" label="Marital Status">
                  <Select allowClear options={EMPLOYEE_MARITAL_STATUS_OPTIONS} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item name="bloodGroup" label="Blood Group">
                  <Select allowClear options={EMPLOYEE_BLOOD_GROUP_OPTIONS} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="referenceName" label="Reference Name">
                  <Input onChange={(event) => form.setFieldsValue({ referenceName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="referencePhone" label="Reference Phone">
                  <Input />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}>
                <Form.Item name="referenceRelation" label="Reference Relation / Title">
                  <Input onChange={(event) => form.setFieldsValue({ referenceRelation: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="educationSummary" label="Education Summary">
                  <Input.TextArea rows={2} onChange={(event) => form.setFieldsValue({ educationSummary: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item name="previousEmploymentSummary" label="Previous Employment Summary">
                  <Input.TextArea rows={2} onChange={(event) => form.setFieldsValue({ previousEmploymentSummary: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
              <Col xs={24}>
                <Form.Item
                  name="medicalNotes"
                  label="Medical / Special Notes"
                  tooltip="Use this as a short summary instead of a long medical questionnaire."
                  style={{ marginBottom: 0 }}
                >
                  <Input.TextArea rows={2} onChange={(event) => form.setFieldsValue({ medicalNotes: toUppercaseValue(event.target.value) })} />
                </Form.Item>
              </Col>
            </Row>
          </Card>
        </div>

        <div className="employee-setup-column">
          <Card size="small" title="Role & Compliance" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="department" label="Department" rules={[{ required: true }]}>
                  <Select showSearch optionFilterProp="label" options={mergedDepartmentOptions} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="designation" label="Designation" rules={[{ required: true }]}>
                  <Select showSearch optionFilterProp="label" options={mergedDesignationOptions} />
                </Form.Item>
              </Col>
            </Row>
            <Alert
              type="info"
              showIcon
              message="Mandatory Staff Files"
              description={
                requiredDocumentRules.length
                  ? requiredDocumentRules.map((item) => item.label).join(' · ')
                  : 'No mandatory staff files are configured for this employee profile.'
              }
            />
          </Card>

          <Card size="small" title="Compensation & Targets" className="employee-setup-panel">
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item name="compensationType" label="Compensation" rules={[{ required: true }]}>
                  <Select options={EMPLOYEE_COMPENSATION_TYPE_OPTIONS as any} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="targetMode" label="Target Mode" rules={[{ required: true }]}>
                  <Select options={targetModeOptions as any} disabled={compensationType === 'WAGES'} />
                </Form.Item>
              </Col>
              {targetMode === 'SERVICE_DAILY_TARGET' ? (
                <>
                  <Col xs={24}>
                    <Form.Item
                      name="targetServiceTypeIds"
                      label="Service Types for Daily Target"
                      rules={[{ required: true, message: 'Select at least one service type' }]}
                    >
                      <Select
                        mode="multiple"
                        showSearch
                        optionFilterProp="label"
                        options={serviceTypeSelectOptions}
                        placeholder="Select one or more service types"
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24}>
                    <Form.Item
                      name="targetServiceSelectionMode"
                      label="Count Selected Services As"
                      tooltip={
                        selectedServiceTypeIds.length > 1
                          ? 'Combined adds all selected service counts together. Individual uses the lowest completed count among the selected service types.'
                          : 'Select more than one service type if you want to compare combined versus individual target counting.'
                      }
                    >
                      <Select
                        options={EMPLOYEE_TARGET_SERVICE_SELECTION_OPTIONS as any}
                        disabled={selectedServiceTypeIds.length <= 1}
                      />
                    </Form.Item>
                  </Col>
                </>
              ) : null}
              <Col xs={24} md={12}>
                <Form.Item name="basicSalary" label="Basic Salary">
                  <InputNumber min={0} style={{ width: '100%' }} disabled={compensationType === 'WAGES'} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="dailyWage" label="Daily Wage">
                  <InputNumber min={0} style={{ width: '100%' }} disabled={compensationType !== 'WAGES'} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="targetValue" label="Target Value">
                  <InputNumber
                    min={0}
                    style={{ width: '100%' }}
                    disabled={compensationType === 'WAGES' || targetMode === 'NONE'}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="joinDate" label="Join Date" rules={[{ required: true }]}>
                  <Input type="date" max={todayInputValue} />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="attendanceWeightPercent" label="Attendance Weight %">
                  <InputNumber
                    min={0}
                    max={100}
                    style={{ width: '100%' }}
                    disabled={compensationType === 'WAGES' || targetMode === 'NONE'}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item name="targetWeightPercent" label="Target Weight %">
                  <InputNumber
                    min={0}
                    max={100}
                    style={{ width: '100%' }}
                    disabled={compensationType === 'WAGES' || targetMode === 'NONE'}
                  />
                </Form.Item>
              </Col>
            </Row>
          </Card>

          <Card size="small" title="Quick Options" className="employee-setup-panel">
            <Form.Item name="useInSalesManagerDropdown" valuePropName="checked">
              <Checkbox>Show in Sales Manager Dropdown</Checkbox>
            </Form.Item>
            {includeStatus ? (
              <Form.Item name="isActive" label="Status" style={{ marginBottom: 0 }}>
                <Select
                  options={[
                    { value: true, label: 'Active' },
                    { value: false, label: 'Inactive / Left' }
                  ]}
                />
              </Form.Item>
            ) : null}
          </Card>
        </div>
      </div>
    </>
  );
}
