import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Form,
  Input,
  Modal,
  Row,
  Select,
  Space,
  Tabs,
  Tag,
  Typography,
  message
} from 'antd';
import './ServicesPage.css';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isCroDesignation } from '../constants/hr';
import {
  formatVehicleModelValue,
  toCanonicalVehicleModelValue,
  VEHICLE_MODEL_OPTIONS,
  normalizeVehicleModelKey
} from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { normalizeCustomerPhone } from '../utils/customer';
import { CNIC_REGEX, formatCnicInput } from '../utils/cnic';
import { createPrintWindow, openPrintDocument } from '../utils/print';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';

interface Customer {
  id: string;
  fullName: string;
  businessName?: string;
  phone?: string;
  cnic?: string;
}

interface ServiceType {
  id: string;
  name: string;
  basePrice?: number | string;
}

interface Mechanic {
  id: string;
  fullName: string;
  employeeNo?: string | null;
  designation?: string | null;
  userId?: string | null;
  user?: {
    username?: string | null;
  } | null;
}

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
  warrantyApplicable?: boolean;
  warrantyMonths?: number;
}

const is99999PackageCode = (code?: string | null) => (code ?? '').trim().toUpperCase().startsWith('99999');

interface JobSummary {
  id: string;
  jobNo: string;
  status: string;
  customer: Customer;
  assignedTo?: Mechanic;
  assignedEmployee?: Mechanic | null;
  openedAt?: string;
  platformAssignedAt?: string | null;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  customerNotes?: string | null;
}

interface Platform {
  id: string;
  platformNo: number;
  name: string;
  status: 'AVAILABLE' | 'IN_USE' | 'MAINTENANCE';
  assignedMechanicId?: string | null;
  assignedEmployeeId?: string | null;
  assignedMechanic?: Mechanic | null;
  assignedEmployee?: Mechanic | null;
  activeJob?: JobSummary | null;
  isFree: boolean;
  notes?: string | null;
}

interface Booking {
  id: string;
  bookingNo: string;
  customer: Customer;
  serviceType: ServiceType;
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleYear?: number | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehiclePurchaseDate?: string | null;
  odometerKm?: number | null;
  fuelLevel?: string | null;
  status: string;
  preferredDate: string;
  source: string;
  notes?: string;
  job?: {
    id: string;
    jobNo: string;
    status: string;
    platform?: { platformNo: number; name: string } | null;
  } | null;
}

interface Job {
  id: string;
  jobNo: string;
  status: 'OPEN' | 'IN_PROGRESS' | 'INSPECTION' | 'WAITING_BILL' | 'COMPLETED' | 'CLOSED';
  customer: Customer;
  serviceType?: ServiceType | null;
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleYear?: number | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehiclePurchaseDate?: string | null;
  odometerKm?: number | null;
  fuelLevel?: string | null;
  assignedTo?: Mechanic | null;
  assignedEmployee?: Mechanic | null;
  platform?: { id: string; platformNo: number; name: string } | null;
  previousPlatform?: { id: string; platformNo: number; name: string } | null;
  laborTotal?: number;
  partsTotal?: number;
  grandTotal: number;
  sale?: { id: string; invoiceNo: string } | null;
  customerNotes?: string | null;
  internalNotes?: string | null;
  items?: Array<{
    id: string;
    partId?: string | null;
    itemType: string;
    description: string;
    quantity: number | string;
    unitPrice: number | string;
    lineTotal: number | string;
    warrantySelected?: boolean;
    warrantyMonths?: number | null;
    warrantyProvider?: string | null;
    warrantyReason?: string | null;
    fulfillmentStatus?: ServicePartFulfillmentStatus;
    requestedAt?: string | null;
    requestedById?: string | null;
    givenAt?: string | null;
    givenById?: string | null;
    returnPendingAt?: string | null;
    returnedVerifiedAt?: string | null;
    returnedVerifiedById?: string | null;
    partsDeskNotes?: string | null;
    part?: {
      id: string;
      code: string;
      name: string;
    } | null;
  }>;
  openedAt: string;
  platformAssignedAt?: string | null;
  inspectionAt?: string | null;
  inspectionDoneAt?: string | null;
}

interface ServiceBoardSettings {
  shopId: string;
  shopCode: string;
  maxPlatforms: number;
  overtimeLimitMinutes: number;
  attendanceGate?: AttendanceOperationsGate;
}

interface AttendanceOperationsGate {
  shopId: string;
  shopCode: string;
  shopName: string;
  attendanceDate: string;
  opened: boolean;
  submitted: boolean;
  readyForOperations: boolean;
  openedByName?: string | null;
  openedAt?: string | null;
  submittedByName?: string | null;
  submittedAt?: string | null;
  cutoffLabel: string;
  openedAfterCutoff?: boolean;
  submissionWindowExpired?: boolean;
  submissionDeadlineAt?: string | null;
  submissionDeadlineLabel?: string | null;
  openingTimeLabel: string;
  closingTimeLabel: string;
  blockingTitle: string;
  blockingMessage: string;
}

interface ServiceCatalogCacheEntry {
  customers: Customer[];
  types: ServiceType[];
  parts: Part[];
  loadedAt: number;
}

const SERVICE_CATALOG_CACHE_TTL_MS = 2 * 60 * 1000;
const SERVICE_BOARD_REFRESH_INTERVAL_MS = 30 * 1000;

const LazyServiceDailySheetDrawer = lazy(async () => ({
  default: (await import('../components/ServiceDailySheetDrawer')).ServiceDailySheetDrawer
}));
const LazyServiceInvoiceFinderModal = lazy(() => import('./services/ServiceInvoiceFinderModal'));
const LazyServiceInvoiceViewModal = lazy(() => import('./services/ServiceInvoiceViewModal'));
const LazyServicePartsDeskQuickSaleModal = lazy(() => import('./services/ServicePartsDeskQuickSaleModal'));
const LazyServiceQueueJobDetailsModal = lazy(() => import('./services/ServiceQueueJobDetailsModal'));
const LazyServicePlatformDetailsModal = lazy(() => import('./services/ServicePlatformDetailsModal'));
const LazyServiceBillingReviewModal = lazy(() => import('./services/ServiceBillingReviewModal'));
const LazyServiceQuickJobCardModal = lazy(() => import('./services/ServiceQuickJobCardModal'));
const LazyServicePlatformJobAssignModal = lazy(() => import('./services/ServicePlatformJobAssignModal'));
const LazyServiceQueueAssignModal = lazy(() => import('./services/ServiceQueueAssignModal'));
const LazyServicePartsDeskGivenSummaryModal = lazy(() => import('./services/ServicePartsDeskGivenSummaryModal'));
const LazyServiceNillInvoiceModal = lazy(() => import('./services/ServiceNillInvoiceModal'));
const LazyServiceCampaignEditorModal = lazy(() => import('./services/ServiceCampaignEditorModal'));
const LazyServiceCampaignReviewModal = lazy(() => import('./services/ServiceCampaignReviewModal'));
const LazyServiceCampaignCopyModal = lazy(() => import('./services/ServiceCampaignCopyModal'));
const LazyServiceCampaignsTab = lazy(() => import('./services/ServiceCampaignsTab'));
const LazyServiceJobOperationsTab = lazy(() => import('./services/ServiceJobOperationsTab'));
const LazyServicePartsDeskTab = lazy(() => import('./services/ServicePartsDeskTab'));
const LazyServiceIssuedItemDeleteModal = lazy(() => import('./services/ServiceIssuedItemDeleteModal'));
const LazyServiceIssuedItemEditModal = lazy(() => import('./services/ServiceIssuedItemEditModal'));
const LazyServiceTypeSetupModal = lazy(() => import('./services/ServiceTypeSetupModal'));
const LazyServiceDuplicatePartPromptModal = lazy(() => import('./services/ServiceDuplicatePartPromptModal'));

interface QuickCustomerLookup {
  jobId: string;
  jobNo: string;
  customerId: string;
  customerName: string;
  customerPhone?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehicleModel?: string | null;
  vehicleMake?: string | null;
  odometerKm?: number | null;
  serviceTypeId?: string | null;
  serviceTypeName?: string | null;
}

function getCustomerDisplayName(
  customer?:
    | Pick<Customer, 'businessName' | 'fullName'>
    | { businessName?: string | null; fullName?: string | null }
    | null
) {
  return customer?.businessName?.trim() || customer?.fullName || 'This customer';
}

function isFreeServiceTypeName(value?: string | null) {
  return String(value ?? '').trim().toUpperCase().includes('FREE SERVICE');
}

function getMechanicDisplayName(target?: {
  assignedEmployee?: Mechanic | null;
  assignedMechanic?: Mechanic | null;
  assignedTo?: Mechanic | null;
  user?: { username?: string | null } | null;
} | null) {
  const assignedMechanicName = target?.assignedMechanic?.fullName;
  const assignedMechanicUsername = target?.assignedMechanic?.user?.username;
  const isServiceDeskFallback =
    String(assignedMechanicName ?? '')
      .trim()
      .toUpperCase()
      .includes('SERVICE DESK') ||
    ['service1', 'service2'].includes(String(assignedMechanicUsername ?? '').trim().toLowerCase());

  return (
    target?.assignedEmployee?.fullName ||
    (!isServiceDeskFallback ? assignedMechanicName : undefined) ||
    target?.assignedTo?.fullName ||
    target?.assignedTo?.user?.username ||
    (!isServiceDeskFallback ? assignedMechanicUsername : undefined) ||
    'Unassigned'
  );
}

function getServiceVehiclePrimaryIdentity(
  target?:
    | {
        vehicleRegistrationNo?: string | null;
        vehicleChassisNo?: string | null;
        vehicleEngineNo?: string | null;
      }
    | null
) {
  return (
    target?.vehicleRegistrationNo?.trim() ||
    target?.vehicleChassisNo?.trim() ||
    target?.vehicleEngineNo?.trim() ||
    'No reg no'
  );
}

function getServiceVehicleSecondaryIdentity(
  target?:
    | {
        vehicleRegistrationNo?: string | null;
        vehicleChassisNo?: string | null;
        vehicleEngineNo?: string | null;
      }
    | null
) {
  const primary = getServiceVehiclePrimaryIdentity(target);
  const values = [target?.vehicleChassisNo?.trim(), target?.vehicleEngineNo?.trim()].filter(
    (value) => Boolean(value) && value !== primary
  );
  return values.length > 0 ? values.join(' | ') : null;
}

function formatServiceVehicleLabel(
  target?:
    | {
        vehicleRegistrationNo?: string | null;
        vehicleMake?: string | null;
        vehicleModel?: string | null;
      }
    | null
) {
  const values = [
    target?.vehicleRegistrationNo?.trim() || 'N/A',
    target?.vehicleMake?.trim(),
    formatVehicleModelValue(target?.vehicleModel)
  ].filter(Boolean);
  return values.join(' ').trim();
}

function getPartsDeskLocationLabel(job: Pick<Job, 'status' | 'platform' | 'previousPlatform'>) {
  if (job.platform) {
    return `P-${String(job.platform.platformNo).padStart(2, '0')} ${job.platform.name}`;
  }
  if (job.previousPlatform) {
    return `LAST: P-${String(job.previousPlatform.platformNo).padStart(2, '0')} ${job.previousPlatform.name}`;
  }
  if (job.status === 'WAITING_BILL') {
    return 'WAITING BILL';
  }
  if (job.status === 'INSPECTION') {
    return 'INSPECTION';
  }
  return 'OFF PLATFORM';
}

type DragPayload =
  | { kind: 'UNASSIGNED_JOB'; jobId: string }
  | { kind: 'PLATFORM_JOB'; jobId: string; platformId: string };

interface DuplicatePartPrompt {
  partLabel: string;
  existingQty?: number;
  newQty: number;
}

interface EditableIssuedItemContext {
  jobId: string;
  jobNo: string;
  itemId: string;
  itemType: 'PART' | 'LABOR';
  fulfillmentStatus?: ServicePartFulfillmentStatus;
  description: string;
  quantity: number;
  unitPrice: number;
  warrantySelected?: boolean;
  partId?: string;
  partCode?: string;
}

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

function getTodayInputValue() {
  return dayjs().format('YYYY-MM-DD');
}

function getCurrentDateTimeLocalValue() {
  return dayjs().format('YYYY-MM-DDTHH:mm');
}

type ServiceBillPaymentMethod = 'CASH' | 'CARD' | 'ONLINE_TRANSFER';

interface DeleteIssuedItemContext {
  jobId: string;
  jobNo: string;
  itemId: string;
  itemType: 'PART' | 'LABOR';
  fulfillmentStatus?: ServicePartFulfillmentStatus;
  description: string;
  partCode?: string;
}

type IssueCatalogKind = 'SERVICE' | 'PART';
type ServicePartFulfillmentStatus = 'REQUESTED' | 'GIVEN' | 'RETURN_PENDING';

interface PartsDeskQueueRow {
  itemId: string;
  jobId: string;
  jobNo: string;
  jobStatus: Job['status'];
  customerName: string;
  customerBusinessName?: string;
  customerNotes?: string | null;
  platformLabel: string;
  vehicleLabel: string;
  vehiclePrimaryLabel: string;
  vehicleSecondaryLabel?: string | null;
  vehicleRegistrationNo?: string | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  vehicleType?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  serviceTypeName?: string | null;
  partCode: string;
  partName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  requestedAt?: string | null;
  givenAt?: string | null;
  returnPendingAt?: string | null;
  partsDeskNotes?: string | null;
}

interface PartsDeskGivenSummaryRow {
  key: string;
  partId?: string | null;
  partCode: string;
  partName: string;
  totalQty: number;
  totalLineValue: number;
  bikeCount: number;
  lineCount: number;
  rows: PartsDeskQueueRow[];
}

interface IssueCatalogOption {
  value: string;
  kind: IssueCatalogKind;
  refId: string;
  label: string;
  name: string;
  unitPrice: number;
}

type InvoiceStatusFilter = 'ALL' | 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
type ReturnRequestStatusValue = 'REQUESTED' | 'APPROVED' | 'REJECTED';

interface InvoiceReturnRequest {
  id: string;
  requestNo: string;
  status: ReturnRequestStatusValue;
  requestedAt: string;
}

interface InvoiceSearchItem {
  id: string;
  description: string;
  quantity: number;
  quantityReturned?: number;
  unitPrice: number | string;
  part?: { code?: string | null; name?: string | null } | null;
}

interface InvoiceSearchRow {
  id: string;
  invoiceNo: string;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  saleDate: string;
  netTotal: number | string;
  dueTotal: number | string;
  customer?: { fullName?: string | null; businessName?: string | null } | null;
  serviceJob?: {
    id: string;
    jobNo?: string | null;
    vehicleRegistrationNo?: string | null;
    vehicleChassisNo?: string | null;
    vehicleEngineNo?: string | null;
  } | null;
  returnRequests?: InvoiceReturnRequest[];
  items?: InvoiceSearchItem[];
}

interface InvoiceViewDetail extends InvoiceSearchRow {
  subTotal: number | string;
  discountTotal: number | string;
  taxTotal: number | string;
  paidTotal: number | string;
  paymentMethod?: string | null;
  pricingMode?: string | null;
  notes?: string | null;
  customer?: {
    fullName?: string | null;
    businessName?: string | null;
    phone?: string | null;
  } | null;
  shop?: {
    code?: string | null;
    name?: string | null;
  } | null;
}

interface ServiceModalFeedback {
  type: 'success' | 'error' | 'warning';
  message: string;
}

type CampaignDiscountType = 'FLAT_PERCENT' | 'LABOUR_PERCENT' | 'PARTS_PERCENT' | 'FREE_SERVICE';
type CampaignStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'INACTIVE';

interface ServiceCampaign {
  id: string;
  shopId: string;
  name: string;
  description?: string | null;
  discountType: CampaignDiscountType;
  discountValue: number | string;
  maxCapAmount?: number | string | null;
  serviceTypeId?: string | null;
  serviceType?: { id: string; name: string } | null;
  status: CampaignStatus;
  approvalNotes?: string | null;
  approvedBy?: { id: string; fullName: string } | null;
  approvedAt?: string | null;
  sourceCampaignId?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  createdBy?: { id: string; fullName: string } | null;
  createdAt: string;
  _count?: { sales: number };
}

function normalizeVehicleIdentity(value?: string | null): string {
  return String(value ?? '')
    .trim()
    .toUpperCase();
}

function getBookingSearchHaystack(booking: Booking): string {
  return [
    booking.bookingNo,
    booking.serviceType?.name ?? '',
    booking.vehicleRegistrationNo ?? '',
    booking.vehicleChassisNo ?? '',
    booking.vehicleEngineNo ?? '',
    booking.vehicleMake ?? '',
    booking.vehicleModel ?? '',
    booking.status,
    booking.source,
    booking.job?.jobNo ?? ''
  ]
    .join(' ')
    .toLowerCase();
}

function getJobSearchHaystack(job: Job): string {
  return [
    job.jobNo,
    job.serviceType?.name ?? '',
    job.vehicleRegistrationNo ?? '',
    job.vehicleChassisNo ?? '',
    job.vehicleEngineNo ?? '',
    job.vehicleMake ?? '',
    job.vehicleModel ?? '',
    job.status,
    job.assignedTo?.fullName ?? '',
    job.platform?.name ?? '',
    job.platform?.platformNo ?? ''
  ]
    .join(' ')
    .toLowerCase();
}

export function ServicesPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { selectedShopId, shops, user, setSelectedShopId } = useAuth();

  const [typeForm] = Form.useForm();
  const [bookingForm] = Form.useForm();
  const [jobCardForm] = Form.useForm();
  const [quickJobCardForm] = Form.useForm();
  const [startForm] = Form.useForm();
  const [laborForm] = Form.useForm();
  const [partForm] = Form.useForm();
  const [jobIssueForm] = Form.useForm();
  const [platformIssueForm] = Form.useForm();
  const [statusForm] = Form.useForm();
  const [platformJobForm] = Form.useForm();
  const [itemEditForm] = Form.useForm();
  const [pdQuickSalePartForm] = Form.useForm();
  const [pdQuickSaleLabourForm] = Form.useForm();
  const [pdQuickSaleForm] = Form.useForm();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [types, setTypes] = useState<ServiceType[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [mechanics, setMechanics] = useState<Mechanic[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(false);
  const serviceCatalogCacheRef = useRef<Record<string, ServiceCatalogCacheEntry>>({});
  const activeServiceLoadShopIdRef = useRef<string | null>(null);
  const wasDocumentVisibleRef = useRef(typeof document === 'undefined' ? true : !document.hidden);
  const [overtimeLimitMinutes, setOvertimeLimitMinutes] = useState(120);
  const [savedOvertimeLimitMinutes, setSavedOvertimeLimitMinutes] = useState(120);
  const [overtimeLastSyncedAt, setOvertimeLastSyncedAt] = useState<string | null>(null);
  const [overtimeSaving, setOvertimeSaving] = useState(false);
  const [attendanceGate, setAttendanceGate] = useState<AttendanceOperationsGate | null>(null);
  const [platformJobModalOpen, setPlatformJobModalOpen] = useState(false);
  const [platformJobSubmitting, setPlatformJobSubmitting] = useState(false);
  const [selectedPlatformForJob, setSelectedPlatformForJob] = useState<Platform | null>(null);
  const [platformDetailsOpen, setPlatformDetailsOpen] = useState(false);
  const [selectedPlatformForDetails, setSelectedPlatformForDetails] = useState<Platform | null>(null);
  const [bookingsSearch, setBookingsSearch] = useState('');
  const [jobsSearch, setJobsSearch] = useState('');
  const [routeSearchJobId, setRouteSearchJobId] = useState<string | null>(null);
  const [platformQueueSearch, setPlatformQueueSearch] = useState('');
  const [platformAssignSearch, setPlatformAssignSearch] = useState('');
  const [inspectionQueueSearch, setInspectionQueueSearch] = useState('');
  const [platformMechanicModalOpen, setPlatformMechanicModalOpen] = useState(false);
  const [platformMechanicSubmitting, setPlatformMechanicSubmitting] = useState(false);
  const [selectedPlatformForMechanic, setSelectedPlatformForMechanic] = useState<Platform | null>(null);
  const [platformMechanicId, setPlatformMechanicId] = useState('');
  const [isDocumentVisible, setIsDocumentVisible] = useState(
    typeof document === 'undefined' ? true : !document.hidden
  );
  const deferredBookingsSearch = useDeferredValue(bookingsSearch);
  const deferredJobsSearch = useDeferredValue(jobsSearch);
  const deferredPlatformQueueSearch = useDeferredValue(platformQueueSearch);
  const deferredInspectionQueueSearch = useDeferredValue(inspectionQueueSearch);
  const deferredCustomers = useDeferredValue(customers);
  const deferredTypes = useDeferredValue(types);
  const deferredParts = useDeferredValue(parts);
  const deferredMechanics = useDeferredValue(mechanics);
  const deferredPlatforms = useDeferredValue(platforms);
  const [queueAssignModalOpen, setQueueAssignModalOpen] = useState(false);
  const [queueAssignSubmitting, setQueueAssignSubmitting] = useState(false);
  const [queueAssignJob, setQueueAssignJob] = useState<Job | null>(null);
  const [queueAssignPlatformId, setQueueAssignPlatformId] = useState<string>('');
  const [quickJobModalOpen, setQuickJobModalOpen] = useState(false);
  const [quickJobSubmitting, setQuickJobSubmitting] = useState(false);
  const [quickJobError, setQuickJobError] = useState<string | null>(null);
  const [bookingCreateError, setBookingCreateError] = useState<string | null>(null);
  const [quickLookupOptions, setQuickLookupOptions] = useState<QuickCustomerLookup[]>([]);
  const [quickLookupLoading, setQuickLookupLoading] = useState(false);
  const [platformActionSubmitting, setPlatformActionSubmitting] = useState(false);
  const [jobIssueSubmitting, setJobIssueSubmitting] = useState(false);
  const [billingJobId, setBillingJobId] = useState<string | null>(null);
  const [inspectionTransferJobId, setInspectionTransferJobId] = useState<string | null>(null);
  const [inspectionDoneJobId, setInspectionDoneJobId] = useState<string | null>(null);
  const [queueJobDetailsOpen, setQueueJobDetailsOpen] = useState(false);
  const [selectedQueueJobId, setSelectedQueueJobId] = useState<string | null>(null);
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dragOverPlatformId, setDragOverPlatformId] = useState<string | null>(null);
  const [inspectionDropActive, setInspectionDropActive] = useState(false);
  const [dragDropSubmitting, setDragDropSubmitting] = useState(false);
  const [duplicatePartPrompt, setDuplicatePartPrompt] = useState<DuplicatePartPrompt | null>(null);
  const [editingIssuedItem, setEditingIssuedItem] = useState<EditableIssuedItemContext | null>(null);
  const [itemEditModalOpen, setItemEditModalOpen] = useState(false);
  const [itemEditSubmitting, setItemEditSubmitting] = useState(false);
  const [assignedAnimationJobId, setAssignedAnimationJobId] = useState<string | null>(null);
  const [inspectionAnimationJobId, setInspectionAnimationJobId] = useState<string | null>(null);
  const [nillInvoiceJob, setNillInvoiceJob] = useState<Job | null>(null);
  const [nillInvoiceReason, setNillInvoiceReason] = useState('');
  const [nillInvoiceConfirmed, setNillInvoiceConfirmed] = useState(false);
  const [nillInvoiceSubmitting, setNillInvoiceSubmitting] = useState(false);
  const [deleteIssuedPrompt, setDeleteIssuedPrompt] = useState<DeleteIssuedItemContext | null>(null);
  const [deleteIssuedReason, setDeleteIssuedReason] = useState('');
  const [deleteIssuedPartsApproval, setDeleteIssuedPartsApproval] = useState(false);
  const [deleteIssuedSubmitting, setDeleteIssuedSubmitting] = useState(false);
  const [invoiceFinderOpen, setInvoiceFinderOpen] = useState(false);
  const [invoiceFinderRows, setInvoiceFinderRows] = useState<InvoiceSearchRow[]>([]);
  const [invoiceFinderLoading, setInvoiceFinderLoading] = useState(false);
  const [invoiceFinderQuery, setInvoiceFinderQuery] = useState('');
  const [invoiceFinderInvoiceNo, setInvoiceFinderInvoiceNo] = useState('');
  const [invoiceFinderStatus, setInvoiceFinderStatus] = useState<InvoiceStatusFilter>('ALL');
  const [pageFeedback, setPageFeedback] = useState<ServiceModalFeedback | null>(null);
  const [invoiceFinderFeedback, setInvoiceFinderFeedback] = useState<ServiceModalFeedback | null>(null);
  const [invoiceViewOpen, setInvoiceViewOpen] = useState(false);
  const [invoiceViewLoading, setInvoiceViewLoading] = useState(false);
  const [invoiceViewFeedback, setInvoiceViewFeedback] = useState<ServiceModalFeedback | null>(null);
  const [invoiceViewTarget, setInvoiceViewTarget] = useState<InvoiceViewDetail | null>(null);
  const [invoiceReturnTarget, setInvoiceReturnTarget] = useState<InvoiceSearchRow | null>(null);
  const [invoiceReturnReason, setInvoiceReturnReason] = useState('');
  const [invoiceReturnQtyByItemId, setInvoiceReturnQtyByItemId] = useState<Record<string, number>>({});
  const [invoiceReturnSubmitting, setInvoiceReturnSubmitting] = useState(false);
  const [invoiceReturnFeedback, setInvoiceReturnFeedback] = useState<ServiceModalFeedback | null>(null);
  const [billingReviewJob, setBillingReviewJob] = useState<Job | null>(null);
  const [billingReviewConfirmed, setBillingReviewConfirmed] = useState(false);
  const [billingReviewPaymentMethod, setBillingReviewPaymentMethod] = useState<ServiceBillPaymentMethod | null>(null);
  const [partsDeskActionItemId, setPartsDeskActionItemId] = useState<string | null>(null);
  const [partsDeskGivenSummaryTarget, setPartsDeskGivenSummaryTarget] = useState<PartsDeskGivenSummaryRow | null>(null);
  const [partsDeskGivenSearch, setPartsDeskGivenSearch] = useState('');
  const [pdQuickSaleOpen, setPdQuickSaleOpen] = useState(false);
  const [pdQuickSaleSubmitting, setPdQuickSaleSubmitting] = useState(false);
  interface PdSaleItem { itemType: 'PART' | 'LABOUR'; partId?: string; description: string; quantity: number; unitPrice: number; discount: number; }
  const [pdQuickSaleItems, setPdQuickSaleItems] = useState<PdSaleItem[]>([]);
  const [pdQuickSelectedPartId, setPdQuickSelectedPartId] = useState<string | null>(null);
  const [activeServiceTab, setActiveServiceTab] = useState<string>('platforms');
  const [serviceTypeSetupOpen, setServiceTypeSetupOpen] = useState(false);
  const [dailySheetOpen, setDailySheetOpen] = useState(false);
  const [campaigns, setCampaigns] = useState<ServiceCampaign[]>([]);
  const [campaignsLoading, setCampaignsLoading] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignModalSubmitting, setCampaignModalSubmitting] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<ServiceCampaign | null>(null);
  const [campaignIncludeAll, setCampaignIncludeAll] = useState(true);
  const [billingCampaignId, setBillingCampaignId] = useState<string | null>(null);
  const [campaignCopyModalOpen, setCampaignCopyModalOpen] = useState(false);
  const [campaignCopyTarget, setCampaignCopyTarget] = useState<ServiceCampaign | null>(null);
  const [campaignCopyShopId, setCampaignCopyShopId] = useState<string>('');
  const [campaignCopySubmitting, setCampaignCopySubmitting] = useState(false);
  const [campaignReviewTarget, setCampaignReviewTarget] = useState<ServiceCampaign | null>(null);
  const [campaignReviewNotes, setCampaignReviewNotes] = useState('');
  const [campaignReviewModalOpen, setCampaignReviewModalOpen] = useState(false);
  const [campaignReviewSubmitting, setCampaignReviewSubmitting] = useState(false);
  const [campaignForm] = Form.useForm();
  const duplicatePartPromptResolverRef = useRef<((value: boolean) => void) | null>(null);
  const assignedAnimationTimerRef = useRef<number | null>(null);
  const inspectionAnimationTimerRef = useRef<number | null>(null);
  const platformIssueSearchRef = useRef<any>(null);
  const overtimeSyncSkipRef = useRef(false);

  const isServiceStaffOnly = useMemo(
    () =>
      user?.roles.includes('Service Staff') === true &&
      user?.permissions.includes('service.manage') !== true &&
      !isCroDesignation(user?.employeeProfile?.designation) &&
      !user.roles.includes('System Admin') &&
      !user.roles.includes('Shop Manager'),
    [user]
  );
  const isCroDeskOnly = useMemo(
    () =>
      user?.roles.includes('Service Staff') === true &&
      isCroDesignation(user?.employeeProfile?.designation) &&
      !user.roles.includes('System Admin') &&
      !user.roles.includes('Shop Manager'),
    [user]
  );
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canManageServiceWorkflow = Boolean(
    !isCroDeskOnly &&
      (isSystemAdmin ||
        user?.roles.includes('Shop Manager') === true ||
        user?.permissions.includes('service.manage') === true)
  );
  const canManagePartsDesk =
    isSystemAdmin ||
    user?.roles.includes('Shop Manager') === true ||
    user?.roles.includes('Inventory Staff') === true ||
    user?.permissions.includes('inventory.manage') === true;
  const canManageDailyServiceSheet =
    !isCroDeskOnly && (isSystemAdmin || user?.roles.includes('Shop Manager') === true);
  const canRequestInvoiceReturn =
    isSystemAdmin ||
    user?.permissions.includes('sales.manage') === true ||
    user?.permissions.includes('service.manage') === true;

  const showServicePageFeedback = useCallback((type: ServiceModalFeedback['type'], messageText: string) => {
    setPageFeedback({ type, message: messageText });
  }, []);

  const showServicePageSuccess = useCallback(
    (messageText: string) => {
      showServicePageFeedback('success', messageText);
      message.success(messageText);
    },
    [showServicePageFeedback]
  );

  const showServicePageWarning = useCallback(
    (messageText: string) => {
      showServicePageFeedback('warning', messageText);
      message.warning(messageText);
    },
    [showServicePageFeedback]
  );

  const showServicePageError = useCallback(
    (error: unknown, fallback: string) => {
      const detail = getApiErrorMessage(error, fallback);
      showServicePageFeedback('error', detail);
      message.error(detail);
      return detail;
    },
    [showServicePageFeedback]
  );

  const selectedShop = useMemo(() => shops.find((shop) => shop.id === selectedShopId) ?? null, [shops, selectedShopId]);
  const serviceEnabledForShop = Boolean(selectedShop?.supportsServices);
  const servicePlatformManagedByParts = Boolean(selectedShop?.servicePlatformManagedByParts);
  const canManagePlatformWorkflow = Boolean(
    !isCroDeskOnly && (canManageServiceWorkflow || (servicePlatformManagedByParts && canManagePartsDesk))
  );
  const canAssignPlatformMechanics = canManageServiceWorkflow;
  const canCreateServiceJobCard = Boolean(isCroDeskOnly || canManagePlatformWorkflow);
  const isPartsDeskOnly = !isCroDeskOnly && canManagePartsDesk && !canManagePlatformWorkflow;
  const maxPlatformsForShop = selectedShop?.maxPlatforms ?? 0;
  const attendanceGateBlocksOperations = Boolean(
    serviceEnabledForShop &&
      !isCroDeskOnly &&
      (canManagePlatformWorkflow || canManagePartsDesk) &&
      attendanceGate &&
      !attendanceGate.readyForOperations
  );
  const attendanceGateMessage = attendanceGate?.blockingMessage
    ?? (attendanceGate
      ? `Open and submit today's attendance for ${attendanceGate.shopCode} by ${attendanceGate.submissionDeadlineLabel ?? attendanceGate.cutoffLabel} to unlock Service Platform and Parts Desk.`
      : '');
  const openAttendanceDesk = useCallback(() => {
    navigate('/hr?tab=attendance#attendance-desk');
  }, [navigate]);

  // Auto-switch to first service-enabled shop when current shop has no services
  useEffect(() => {
    if (!serviceEnabledForShop && shops.length > 0) {
      const firstServiceShop = shops.find((s) => s.supportsServices);
      if (firstServiceShop && firstServiceShop.id !== selectedShopId) {
        setSelectedShopId(firstServiceShop.id);
      }
    }
  }, [serviceEnabledForShop, shops, selectedShopId, setSelectedShopId]);
  const jobsById = useMemo(() => new Map(jobs.map((job) => [job.id, job])), [jobs]);
  const partsById = useMemo(() => new Map(parts.map((part) => [part.id, part])), [parts]);
  const findActiveJobForCustomer = useCallback(
    (customerId?: string | null) =>
      jobs.find(
        (job) =>
          job.customer.id === customerId &&
          (job.status === 'OPEN' ||
            job.status === 'IN_PROGRESS' ||
            job.status === 'INSPECTION' ||
            job.status === 'WAITING_BILL')
      ) ?? null,
    [jobs]
  );
  const findActiveBookingForCustomer = useCallback(
    (customerId?: string | null, excludeBookingId?: string | null) =>
      bookings.find(
        (booking) =>
          booking.customer.id === customerId &&
          booking.status !== 'CANCELLED' &&
          !booking.job &&
          booking.id !== excludeBookingId
      ) ?? null,
    [bookings]
  );
  const getActiveServiceProcessConflictMessage = useCallback(
    (customerId?: string | null, excludeBookingId?: string | null) => {
      const activeJob = findActiveJobForCustomer(customerId);
      if (activeJob) {
        const customerLabel = getCustomerDisplayName(activeJob.customer);
        return `${customerLabel} is already in process on ${activeJob.jobNo}. Complete that job first.`;
      }

      const activeBooking = findActiveBookingForCustomer(customerId, excludeBookingId);
      if (activeBooking) {
        const customerLabel = getCustomerDisplayName(activeBooking.customer);
        return `${customerLabel} already has booking ${activeBooking.bookingNo} in process. Complete, convert, or cancel that booking first.`;
      }

      return null;
    },
    [findActiveBookingForCustomer, findActiveJobForCustomer]
  );
  const warrantyProviderOptions = useMemo(() => {
    const shopCode = selectedShop?.code?.toUpperCase();
    const options = [{ value: 'AHL', label: 'AHL' }];
    if (shopCode) {
      options.push({ value: shopCode, label: shopCode });
    }
    return options;
  }, [selectedShop?.code]);
  const partFormJobId = Form.useWatch('jobId', partForm);
  const partFormPartId = Form.useWatch('partId', partForm);
  const partFormWarrantySelected = Boolean(Form.useWatch('warrantySelected', partForm));
  const jobIssueJobId = Form.useWatch('jobId', jobIssueForm);
  const jobIssueItemKey = Form.useWatch('itemKey', jobIssueForm);
  const jobIssueWarrantySelected = Boolean(Form.useWatch('warrantySelected', jobIssueForm));
  const platformIssueItemKey = Form.useWatch('itemKey', platformIssueForm);
  const platformIssueWarrantySelected = Boolean(Form.useWatch('warrantySelected', platformIssueForm));
  const quickJobServiceTypeId = Form.useWatch('serviceTypeId', quickJobCardForm);
  const quickJobCustomerId = Form.useWatch('customerId', quickJobCardForm);
  const quickSelectedServiceType = useMemo(
    () => types.find((type) => type.id === quickJobServiceTypeId) ?? null,
    [quickJobServiceTypeId, types]
  );
  const quickJobRequiresCnic = Boolean(!quickJobCustomerId && isFreeServiceTypeName(quickSelectedServiceType?.name));

  useEffect(() => {
    setActiveServiceTab(isPartsDeskOnly ? 'parts-desk' : 'platforms');
  }, [isCroDeskOnly, isPartsDeskOnly, selectedShopId]);

  useEffect(() => {
    if (activeServiceTab === 'campaigns') {
      loadCampaigns();
    }
  }, [activeServiceTab, selectedShopId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadCampaigns = useCallback(async (includeAll?: boolean): Promise<ServiceCampaign[] | undefined> => {
    if (!selectedShopId) return;
    setCampaignsLoading(true);
    try {
      const res = await api.get<ServiceCampaign[]>('/service-campaigns', {
        params: { shopId: selectedShopId, includeAll: includeAll ?? campaignIncludeAll }
      });
      setCampaigns(res.data);
      return res.data;
    } catch {
      message.error('Failed to load campaigns');
    } finally {
      setCampaignsLoading(false);
    }
  }, [selectedShopId, campaignIncludeAll]);

  const load = useCallback(async () => {
    if (!selectedShopId) {
      activeServiceLoadShopIdRef.current = null;
      return;
    }

    const requestedShopId = selectedShopId;
    activeServiceLoadShopIdRef.current = requestedShopId;

    if (!serviceEnabledForShop) {
      setCustomers([]);
      setTypes([]);
      setBookings([]);
      setJobs([]);
      setParts([]);
      setMechanics([]);
      setPlatforms([]);
      setAttendanceGate(null);
      return;
    }

    const cachedCatalog = serviceCatalogCacheRef.current[requestedShopId];
    const canReuseCachedCatalog = Boolean(cachedCatalog && Date.now() - cachedCatalog.loadedAt < SERVICE_CATALOG_CACHE_TTL_MS);

    if (canReuseCachedCatalog && cachedCatalog) {
      setCustomers(cachedCatalog.customers);
      setTypes(cachedCatalog.types);
      setParts(cachedCatalog.parts);
    } else {
      setCustomers([]);
      setTypes([]);
      setParts([]);
    }

    setLoading(true);
    try {
      const [bookingRes, jobsRes, mechanicsRes, platformsRes, settingsRes] = await Promise.allSettled([
        api.get('/services/bookings', { params: { shopId: requestedShopId } }),
        api.get('/services/jobs', { params: { shopId: requestedShopId } }),
        api.get('/services/mechanics', { params: { shopId: requestedShopId } }),
        api.get('/services/platforms', { params: { shopId: requestedShopId, showAll: 'true' } }),
        api.get<ServiceBoardSettings>('/services/settings', { params: { shopId: requestedShopId } })
      ]);

      if (activeServiceLoadShopIdRef.current !== requestedShopId) {
        return;
      }

      const failedLoads: string[] = [];

      if (bookingRes.status === 'fulfilled') {
        setBookings(bookingRes.value.data);
      } else {
        failedLoads.push('bookings');
      }
      if (jobsRes.status === 'fulfilled') {
        setJobs(jobsRes.value.data);
      } else {
        failedLoads.push('jobs');
      }
      if (mechanicsRes.status === 'fulfilled') {
        setMechanics(mechanicsRes.value.data);
      } else {
        failedLoads.push('mechanics');
      }
      if (platformsRes.status === 'fulfilled') {
        setPlatforms(platformsRes.value.data);
      } else {
        failedLoads.push('platforms');
      }
      if (settingsRes.status === 'fulfilled') {
        const syncedOvertime = Number(settingsRes.value.data?.overtimeLimitMinutes || 120);
        overtimeSyncSkipRef.current = true;
        setOvertimeLimitMinutes(syncedOvertime);
        setSavedOvertimeLimitMinutes(syncedOvertime);
        setOvertimeLastSyncedAt(dayjs().toISOString());
        setAttendanceGate(settingsRes.value.data?.attendanceGate ?? null);
      } else {
        failedLoads.push('board settings');
        setAttendanceGate(null);
      }

      if (failedLoads.length > 0) {
        showServicePageWarning(`Server sync partial. Failed: ${failedLoads.join(', ')}`);
      } else {
        setPageFeedback(null);
      }

      void Promise.allSettled([
        api.get<Customer[]>('/customers', { params: { shopId: requestedShopId, lookup: 'true' } }),
        api.get<ServiceType[]>('/services/types', { params: { shopId: requestedShopId } }),
        api.get<Part[]>('/inventory/parts', { params: { shopId: requestedShopId, lookup: 'true' } })
      ]).then((catalogSettled) => {
        if (activeServiceLoadShopIdRef.current !== requestedShopId) {
          return;
        }

        const [customersRes, typesRes, partsRes] = catalogSettled;
        const failedCatalogLoads: string[] = [];

        const nextCustomers =
          customersRes.status === 'fulfilled'
            ? customersRes.value.data
            : canReuseCachedCatalog && cachedCatalog
              ? cachedCatalog.customers
              : [];
        const nextTypes =
          typesRes.status === 'fulfilled'
            ? typesRes.value.data
            : canReuseCachedCatalog && cachedCatalog
              ? cachedCatalog.types
              : [];
        const nextParts =
          partsRes.status === 'fulfilled'
            ? partsRes.value.data
            : canReuseCachedCatalog && cachedCatalog
              ? cachedCatalog.parts
              : [];

        if (customersRes.status === 'fulfilled') {
          setCustomers(nextCustomers);
        } else if (!canReuseCachedCatalog) {
          failedCatalogLoads.push('customers');
        }

        if (typesRes.status === 'fulfilled') {
          setTypes(nextTypes);
        } else if (!canReuseCachedCatalog) {
          failedCatalogLoads.push('service types');
        }

        if (partsRes.status === 'fulfilled') {
          setParts(nextParts);
        } else if (!canReuseCachedCatalog) {
          failedCatalogLoads.push('parts');
        }

        serviceCatalogCacheRef.current[requestedShopId] = {
          customers: nextCustomers,
          types: nextTypes,
          parts: nextParts,
          loadedAt: Date.now()
        };

        if (failedCatalogLoads.length > 0) {
          showServicePageFeedback(
            'warning',
            `Service board is ready. Background catalog sync failed: ${failedCatalogLoads.join(', ')}`
          );
        }
      });
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to load service module data');
    } finally {
      setLoading(false);
    }
  }, [selectedShopId, serviceEnabledForShop, showServicePageError, showServicePageFeedback, showServicePageWarning]);

  useEffect(() => {
    if (!selectedShopId || !serviceEnabledForShop) {
      return;
    }

    if (overtimeSyncSkipRef.current) {
      overtimeSyncSkipRef.current = false;
      return;
    }

    if (overtimeLimitMinutes === savedOvertimeLimitMinutes) {
      return;
    }

    const timer = window.setTimeout(async () => {
      setOvertimeSaving(true);
      try {
        const response = await api.post<{ overtimeLimitMinutes: number }>('/services/settings/overtime-limit', {
          shopId: selectedShopId,
          overtimeLimitMinutes
        });
        const syncedOvertime = Number(response.data?.overtimeLimitMinutes || overtimeLimitMinutes);
        overtimeSyncSkipRef.current = true;
        setOvertimeLimitMinutes(syncedOvertime);
        setSavedOvertimeLimitMinutes(syncedOvertime);
        setOvertimeLastSyncedAt(dayjs().toISOString());
      } catch (error: unknown) {
        message.error(getApiErrorMessage(error, 'Failed to update over-time limit'));
        overtimeSyncSkipRef.current = true;
        setOvertimeLimitMinutes(savedOvertimeLimitMinutes);
      } finally {
        setOvertimeSaving(false);
      }
    }, 450);

    return () => window.clearTimeout(timer);
  }, [overtimeLimitMinutes, savedOvertimeLimitMinutes, selectedShopId, serviceEnabledForShop]);

  useEffect(() => {
    jobCardForm.resetFields();
    quickJobCardForm.resetFields();
    bookingForm.resetFields();
    startForm.resetFields();
    laborForm.resetFields();
    partForm.resetFields();
    jobIssueForm.resetFields();
    partForm.setFieldsValue({
      quantity: 1,
      warrantySelected: false,
      warrantyProvider: undefined,
      warrantyReason: undefined
    });
    platformIssueForm.resetFields();
    statusForm.resetFields();
    itemEditForm.resetFields();
    setQueueAssignModalOpen(false);
    setQueueAssignJob(null);
    setQueueAssignPlatformId('');
    setQuickJobModalOpen(false);
    setQuickJobSubmitting(false);
    setQuickJobError(null);
    setBookingCreateError(null);
    setQuickLookupOptions([]);
    setPlatformAssignSearch('');
    setBookingsSearch('');
    setJobsSearch('');
    setQueueJobDetailsOpen(false);
    setSelectedQueueJobId(null);
    setItemEditModalOpen(false);
    setEditingIssuedItem(null);
    setNillInvoiceJob(null);
    setNillInvoiceReason('');
    setNillInvoiceConfirmed(false);
    setNillInvoiceSubmitting(false);
    setAssignedAnimationJobId(null);
    setInspectionAnimationJobId(null);
    if (assignedAnimationTimerRef.current) {
      window.clearTimeout(assignedAnimationTimerRef.current);
      assignedAnimationTimerRef.current = null;
    }
    if (inspectionAnimationTimerRef.current) {
      window.clearTimeout(inspectionAnimationTimerRef.current);
      inspectionAnimationTimerRef.current = null;
    }
    setDeleteIssuedPrompt(null);
    setDeleteIssuedReason('');
    setDeleteIssuedPartsApproval(false);
    setDeleteIssuedSubmitting(false);
    setInvoiceFinderOpen(false);
    setPageFeedback(null);
    setInvoiceFinderRows([]);
    setInvoiceFinderLoading(false);
    setInvoiceFinderQuery('');
    setInvoiceFinderInvoiceNo('');
    setInvoiceFinderStatus('ALL');
    setInvoiceReturnTarget(null);
    setInvoiceReturnReason('');
    setInvoiceReturnSubmitting(false);
    setPartsDeskActionItemId(null);
    clearDragState();
    void load();
  }, [selectedShopId, serviceEnabledForShop, load]);

  useEffect(() => {
    const syncVisibility = () => {
      setIsDocumentVisible(typeof document === 'undefined' ? true : !document.hidden);
    };

    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    window.addEventListener('focus', syncVisibility);

    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      window.removeEventListener('focus', syncVisibility);
    };
  }, []);

  useEffect(() => {
    if (selectedShopId && serviceEnabledForShop && isDocumentVisible && !wasDocumentVisibleRef.current) {
      void load();
    }
    wasDocumentVisibleRef.current = isDocumentVisible;
  }, [isDocumentVisible, load, selectedShopId, serviceEnabledForShop]);

  useEffect(() => {
    if (!selectedShopId || !serviceEnabledForShop || !isDocumentVisible) {
      return;
    }

    const interval = window.setInterval(() => {
      void load();
    }, SERVICE_BOARD_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [selectedShopId, serviceEnabledForShop, isDocumentVisible, load]);

  useEffect(() => {
    return () => {
      if (duplicatePartPromptResolverRef.current) {
        duplicatePartPromptResolverRef.current(false);
        duplicatePartPromptResolverRef.current = null;
      }
      if (assignedAnimationTimerRef.current) {
        window.clearTimeout(assignedAnimationTimerRef.current);
        assignedAnimationTimerRef.current = null;
      }
      if (inspectionAnimationTimerRef.current) {
        window.clearTimeout(inspectionAnimationTimerRef.current);
        inspectionAnimationTimerRef.current = null;
      }
    };
  }, []);

  const filteredBookings = useMemo(() => {
    const query = deferredBookingsSearch.trim().toLowerCase();
    if (!query) {
      return bookings;
    }

    return bookings.filter((booking) => getBookingSearchHaystack(booking).includes(query));
  }, [bookings, deferredBookingsSearch]);

  const filteredJobs = useMemo(() => {
    const query = deferredJobsSearch.trim().toLowerCase();
    if (!query) {
      return jobs;
    }

    return jobs.filter((job) => getJobSearchHaystack(job).includes(query));
  }, [deferredJobsSearch, jobs]);

  const startableJobs = useMemo(
    () =>
      sortByText(
        jobs.filter((job) => (job.status === 'OPEN' || job.status === 'IN_PROGRESS') && !job.platform),
        (job) => `${job.jobNo} - ${getServiceVehiclePrimaryIdentity(job)}`
      ),
    [jobs]
  );

  const editableJobs = useMemo(
    () =>
      sortByText(
        jobs.filter((job) => job.status === 'OPEN' || job.status === 'IN_PROGRESS'),
        (job) => `${job.jobNo} - ${job.customer.fullName}${job.vehicleRegistrationNo ? ` (${job.vehicleRegistrationNo})` : ''}`
      ),
    [jobs]
  );
  const selectedJobForPartForm = useMemo(
    () => (partFormJobId ? jobsById.get(partFormJobId) ?? null : null),
    [jobsById, partFormJobId]
  );

  const needsPartFormWarrantyVerificationInputs = Boolean(
    partFormWarrantySelected && selectedJobForPartForm
  );

  const canModifyIssuedItems = (job?: Job | null) =>
    Boolean(
      job &&
        !job.sale?.id &&
        (job.status === 'OPEN' ||
          job.status === 'IN_PROGRESS' ||
          job.status === 'INSPECTION')
    );

  const inspectionJobs = useMemo(
    () => jobs.filter((job) => (job.status === 'INSPECTION' || job.status === 'WAITING_BILL') && !job.sale),
    [jobs]
  );
  const partsDeskBillingJobs = useMemo(
    () =>
      [...jobs]
        .filter((job) => job.status === 'WAITING_BILL' && !job.sale)
        .sort((left, right) => {
          const leftTime = dayjs(left.inspectionDoneAt ?? left.inspectionAt ?? left.openedAt).valueOf();
          const rightTime = dayjs(right.inspectionDoneAt ?? right.inspectionAt ?? right.openedAt).valueOf();
          return leftTime - rightTime;
        }),
    [jobs]
  );
  const partsDeskBillingOverdueCount = useMemo(
    () =>
      partsDeskBillingJobs.filter((job) =>
        dayjs().diff(dayjs(job.inspectionDoneAt ?? job.inspectionAt ?? job.openedAt), 'minute') > overtimeLimitMinutes
      ).length,
    [overtimeLimitMinutes, partsDeskBillingJobs]
  );

  const unassignedJobsForPlatform = useMemo(() => {
    const query = deferredPlatformQueueSearch.trim().toLowerCase();
    if (!query) {
      return startableJobs;
    }

    return startableJobs.filter((job) => {
      const haystack = `${job.jobNo} ${job.vehicleRegistrationNo ?? ''} ${job.vehicleChassisNo ?? ''} ${job.vehicleEngineNo ?? ''} ${job.vehicleMake ?? ''} ${job.vehicleModel ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [deferredPlatformQueueSearch, startableJobs]);

  const inspectionQueue = useMemo(() => {
    const query = deferredInspectionQueueSearch.trim().toLowerCase();
    if (!query) {
      return inspectionJobs;
    }

    return inspectionJobs.filter((job) => {
      const haystack =
        `${job.jobNo} ${job.vehicleRegistrationNo ?? ''} ${job.vehicleChassisNo ?? ''} ${job.vehicleEngineNo ?? ''} ${job.vehicleMake ?? ''} ${job.vehicleModel ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [deferredInspectionQueueSearch, inspectionJobs]);

  const getPartUnitPrice = (partId?: string | null) => {
    if (!partId) {
      return 0;
    }
    const selectedPart = partsById.get(partId);
    return Number(selectedPart?.salePrice ?? 0);
  };

  const getChargeablePartUnitPrice = (partId?: string | null, warrantySelected?: boolean) => {
    if (warrantySelected) {
      return 0;
    }
    return getPartUnitPrice(partId);
  };

  const getChargeableIssueUnitPrice = (option: IssueCatalogOption | null | undefined, warrantySelected?: boolean) => {
    if (!option) {
      return 0;
    }
    if (warrantySelected) {
      return 0;
    }
    return option.kind === 'PART' ? getPartUnitPrice(option.refId) : Number(option.unitPrice ?? 0);
  };

  const getIssuedItemEffectiveUnitPrice = (item: NonNullable<Job['items']>[number]) =>
    item.warrantySelected && Number(item.warrantyMonths ?? 0) > 0 ? 0 : Number(item.unitPrice);

  const getIssuedItemEffectiveLineTotal = (item: NonNullable<Job['items']>[number]) =>
    Number(item.quantity) * getIssuedItemEffectiveUnitPrice(item);

  const getPartFulfillmentStatus = (
    item?: NonNullable<Job['items']>[number] | null
  ): ServicePartFulfillmentStatus => (item?.fulfillmentStatus as ServicePartFulfillmentStatus | undefined) ?? 'GIVEN';

  const isRequestedPartLine = (item?: NonNullable<Job['items']>[number] | null) =>
    item?.itemType === 'PART' && getPartFulfillmentStatus(item) === 'REQUESTED';

  const isGivenPartLine = (item?: NonNullable<Job['items']>[number] | null) =>
    item?.itemType === 'PART' && getPartFulfillmentStatus(item) === 'GIVEN';

  const isReturnPendingPartLine = (item?: NonNullable<Job['items']>[number] | null) =>
    item?.itemType === 'PART' && getPartFulfillmentStatus(item) === 'RETURN_PENDING';

  const isBillableIssuedItem = (item?: NonNullable<Job['items']>[number] | null) =>
    item?.itemType === 'LABOR' || isGivenPartLine(item);

  const hasOutstandingPartsDeskLines = (job?: Job | null) =>
    (job?.items ?? []).some((item) => item.itemType === 'PART' && getPartFulfillmentStatus(item) !== 'GIVEN');

  const getFulfillmentStatusTag = (status?: ServicePartFulfillmentStatus) => {
    const value = status ?? 'GIVEN';
    if (value === 'REQUESTED') {
      return <Tag color="gold">REQUESTED</Tag>;
    }
    if (value === 'RETURN_PENDING') {
      return <Tag color="volcano">RETURN PENDING</Tag>;
    }
    return <Tag color="green">GIVEN</Tag>;
  };

  const getPartById = (partId?: string | null) =>
    partId ? partsById.get(partId) : undefined;

  const getPartAvailableQuantity = useCallback((partId?: string | null) => {
    const part = getPartById(partId);
    if (!part) {
      return 0;
    }

    const explicitAvailable = Number(part.availableQuantity ?? NaN);
    if (Number.isFinite(explicitAvailable)) {
      return Math.max(0, explicitAvailable);
    }

    return Math.max(0, Number(part.stockQuantity ?? 0) - Number(part.reservedQuantity ?? 0));
  }, [parts]);

  const selectedJobForCombinedIssue = useMemo(
    () => (jobIssueJobId ? jobsById.get(jobIssueJobId) ?? null : null),
    [jobIssueJobId, jobsById]
  );

  const selectedPlatformJobForIssue = useMemo(() => {
    const activeJobId = selectedPlatformForDetails?.activeJob?.id;
    if (!activeJobId) {
      return null;
    }
    return jobsById.get(activeJobId) ?? null;
  }, [jobsById, selectedPlatformForDetails?.activeJob?.id]);

  const isPartApplicableForVehicleModel = useCallback((part: Part, vehicleModel?: string | null) => {
    const applicableModels = part.applicableModels ?? [];
    if (applicableModels.length === 0) {
      return true;
    }

    const normalizedVehicleModel = normalizeVehicleModelKey(vehicleModel);
    if (!normalizedVehicleModel) {
      return false;
    }

    return applicableModels.some((model) => normalizeVehicleModelKey(model) === normalizedVehicleModel);
  }, []);

  const getApplicablePartsForVehicleModel = useCallback(
    (vehicleModel?: string | null) =>
      deferredParts.filter((part) => !is99999PackageCode(part.code) && isPartApplicableForVehicleModel(part, vehicleModel)),
    [deferredParts, isPartApplicableForVehicleModel]
  );

  const formatPartModelApplicability = useCallback((part: Part) => {
    const applicableModels = part.applicableModels ?? [];
    return applicableModels.length > 0 ? applicableModels.map((model) => formatVehicleModelValue(model)).join(', ') : 'All Models';
  }, []);

  const formatPartSelectLabel = useCallback(
    (part: Part) =>
      `${part.code} - ${part.name} | Available ${getPartAvailableQuantity(part.id)}${
        Number(part.reservedQuantity ?? 0) > 0 ? ` | Reserved ${Number(part.reservedQuantity ?? 0)}` : ''
      } | Unit ${Number(part.salePrice ?? 0).toFixed(2)} | ${formatPartModelApplicability(part)}`,
    [formatPartModelApplicability, getPartAvailableQuantity]
  );

  const partFormFilteredParts = useMemo(
    () => sortByText(getApplicablePartsForVehicleModel(selectedJobForPartForm?.vehicleModel), (part) => part.name),
    [getApplicablePartsForVehicleModel, selectedJobForPartForm?.vehicleModel]
  );

  const partSupportsWarranty = (partId?: string | null) => {
    const part = getPartById(partId);
    return Boolean(part?.warrantyApplicable);
  };

  const partFormWarrantyUnsupported = Boolean(partFormPartId) && !partSupportsWarranty(partFormPartId);

  const serviceIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () =>
      sortByText(
        deferredTypes.map((type) => ({
          value: `SERVICE:${type.id}`,
          kind: 'SERVICE' as const,
          refId: type.id,
          label: `${type.name} (Service ${Number(type.basePrice ?? 0).toFixed(2)})`,
          name: type.name,
          unitPrice: Number(type.basePrice ?? 0)
        })),
        (option) => option.name
      ),
    [deferredTypes]
  );

  const jobIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () =>
      sortByText(
        [
          ...serviceIssueCatalogOptions,
          ...getApplicablePartsForVehicleModel(selectedJobForCombinedIssue?.vehicleModel).map((part) => ({
            value: `PART:${part.id}`,
            kind: 'PART' as const,
            refId: part.id,
            label: formatPartSelectLabel(part),
            name: part.name,
            unitPrice: Number(part.salePrice ?? 0)
          }))
        ],
        (option) => option.name
      ),
    [
      serviceIssueCatalogOptions,
      getApplicablePartsForVehicleModel,
      selectedJobForCombinedIssue?.vehicleModel,
      formatPartSelectLabel
    ]
  );

  const platformIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () =>
      sortByText(
        [
          ...serviceIssueCatalogOptions,
          ...getApplicablePartsForVehicleModel(selectedPlatformJobForIssue?.vehicleModel).map((part) => ({
            value: `PART:${part.id}`,
            kind: 'PART' as const,
            refId: part.id,
            label: formatPartSelectLabel(part),
            name: part.name,
            unitPrice: Number(part.salePrice ?? 0)
          }))
        ],
        (option) => option.name
      ),
    [
      serviceIssueCatalogOptions,
      getApplicablePartsForVehicleModel,
      selectedPlatformJobForIssue?.vehicleModel,
      formatPartSelectLabel
    ]
  );

  const selectedJobIssueOption = useMemo(
    () => jobIssueCatalogOptions.find((option) => option.value === jobIssueItemKey) ?? null,
    [jobIssueCatalogOptions, jobIssueItemKey]
  );
  const selectedPlatformIssueOption = useMemo(
    () => platformIssueCatalogOptions.find((option) => option.value === platformIssueItemKey) ?? null,
    [platformIssueCatalogOptions, platformIssueItemKey]
  );

  const selectedJobIssuePartId =
    selectedJobIssueOption?.kind === 'PART' ? selectedJobIssueOption.refId : undefined;
  const selectedPlatformIssuePartId =
    selectedPlatformIssueOption?.kind === 'PART' ? selectedPlatformIssueOption.refId : undefined;
  const selectedJobIssuePart = getPartById(selectedJobIssuePartId);
  const selectedPlatformIssuePart = getPartById(selectedPlatformIssuePartId);

  const selectedJobIssueSupportsWarranty = Boolean(
    selectedJobIssueOption &&
      (selectedJobIssueOption.kind === 'SERVICE' ||
        (selectedJobIssueOption.kind === 'PART' && partSupportsWarranty(selectedJobIssuePartId)))
  );
  const selectedPlatformIssueSupportsWarranty = Boolean(
    selectedPlatformIssueOption &&
      (selectedPlatformIssueOption.kind === 'SERVICE' ||
        (selectedPlatformIssueOption.kind === 'PART' && partSupportsWarranty(selectedPlatformIssuePartId)))
  );

  const needsJobIssueWarrantyVerificationInputs = Boolean(
    jobIssueWarrantySelected && selectedJobIssueOption && selectedJobForCombinedIssue
  );

  const getKnownCustomerCnic = useCallback(
    (job?: Job | null) => {
      if (!job?.customer?.id) {
        return formatCnicInput(job?.customer?.cnic ?? '');
      }
      const knownCustomer = customers.find((customer) => customer.id === job.customer.id);
      return formatCnicInput(job.customer.cnic ?? knownCustomer?.cnic ?? '');
    },
    [customers]
  );

  const buildWarrantyVerificationPayload = (
    job: Job | null | undefined,
    values: {
      warrantySelected?: boolean;
      customerCnic?: string;
      vehicleChassisNo?: string;
      vehicleEngineNo?: string;
      vehiclePurchaseDate?: string;
    }
  ) => {
    if (!values.warrantySelected) {
      return {};
    }

    const customerCnic = formatCnicInput(values.customerCnic || getKnownCustomerCnic(job) || '');
    const vehicleChassisNo = (values.vehicleChassisNo || job?.vehicleChassisNo || '').trim();
    const vehicleEngineNo = (values.vehicleEngineNo || job?.vehicleEngineNo || '').trim();
    const vehiclePurchaseDate = values.vehiclePurchaseDate || (job?.vehiclePurchaseDate ? dayjs(job.vehiclePurchaseDate).format('YYYY-MM-DD') : '');

    if (!CNIC_REGEX.test(customerCnic)) {
      throw new Error('Warranty selected. Please enter Customer CNIC in 00000-0000000-0 format.');
    }

    if (!vehicleChassisNo || !vehicleEngineNo || !vehiclePurchaseDate) {
      throw new Error('Warranty selected. Please enter Chassis Number, Engine Number, and Date of Purchase.');
    }

    return {
      customerCnic,
      vehicleChassisNo,
      vehicleEngineNo,
      vehiclePurchaseDate
    };
  };

  const availablePlatforms = useMemo(
    () =>
      sortByText(
        platforms.filter(
          (platform) => platform.status === 'AVAILABLE' && platform.isFree && Boolean(platform.assignedEmployeeId)
        ),
        (platform) => platform.name
      ),
    [platforms]
  );

  const queueAssignPlatformOptions = useMemo(() => {
    const query = platformAssignSearch.trim().toLowerCase();
    if (!query) {
      return availablePlatforms;
    }

    return availablePlatforms.filter((platform) => {
      const haystack = `${platform.platformNo} ${platform.name} ${getMechanicDisplayName(platform)}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [availablePlatforms, platformAssignSearch]);

  const customerOptions = useMemo(
    () =>
      sortByText(deferredCustomers, (customer) => customer.fullName).map((customer) => ({
        value: customer.id,
        label: customer.fullName
      })),
    [deferredCustomers]
  );
  const serviceTypeOptions = useMemo(
    () =>
      sortByText(deferredTypes, (type) => type.name).map((type) => ({
        value: type.id,
        label: type.name
      })),
    [deferredTypes]
  );
  const quickLookupSelectOptions = useMemo(
    () =>
      !quickJobModalOpen
        ? []
        :
      sortByText(
        quickLookupOptions,
        (option) =>
          `Reg: ${option.vehicleRegistrationNo ?? '-'} | Chassis: ${option.vehicleChassisNo ?? '-'} | Engine: ${option.vehicleEngineNo ?? '-'} | ${option.customerName}`
      ).map((option) => ({
        value: option.jobId,
        label: `Reg: ${option.vehicleRegistrationNo ?? '-'} | Chassis: ${option.vehicleChassisNo ?? '-'} | Engine: ${option.vehicleEngineNo ?? '-'} | ${option.customerName}`
      })),
    [quickJobModalOpen, quickLookupOptions]
  );
  const bookingWithoutJobOptions = useMemo(
    () =>
      sortByText(
        bookings.filter((booking) => !booking.job),
        (booking) => `${booking.bookingNo} - ${booking.customer.fullName}`
      )
        .map((booking) => ({
          value: booking.id,
          label: `${booking.bookingNo} - ${booking.customer.fullName}`
        })),
    [bookings]
  );
  const startableJobOptions = useMemo(
    () => startableJobs.map((job) => ({
        value: job.id,
        label: `${job.jobNo} - ${job.customer.fullName}`
      })),
    [startableJobs]
  );
  const platformJobSelectOptions = useMemo(
    () =>
      startableJobOptions.map((job) => ({
        ...job,
        label: `${job.label}${jobsById.get(job.value)?.vehicleRegistrationNo ? ` (${jobsById.get(job.value)?.vehicleRegistrationNo})` : ''}`
      })),
    [jobsById, startableJobOptions]
  );
  const startServiceJobOptions = useMemo(
    () =>
      startableJobs.map((job) => ({
        value: job.id,
        label: `${job.jobNo} - ${getServiceVehiclePrimaryIdentity(job)}`
      })),
    [startableJobs]
  );
  const platformOptions = useMemo(
    () =>
      sortByText(deferredPlatforms, (platform) => platform.name).map((platform) => ({
        value: platform.id,
        label: `${platform.name} (${platform.status})`
      })),
    [deferredPlatforms]
  );
  const selectedPlatformMechanicTitle = selectedPlatformForMechanic
    ? `P-${String(selectedPlatformForMechanic.platformNo ?? 0).padStart(2, '0')} - ${selectedPlatformForMechanic.name}`
    : 'Service Platform';
  const queueAssignPlatformCards = useMemo(
    () =>
      queueAssignPlatformOptions.map((platform) => ({
        id: platform.id,
        platformCode: `P-${String(platform.platformNo).padStart(2, '0')}`,
        name: platform.name,
        mechanicLabel: getMechanicDisplayName(platform)
      })),
    [queueAssignPlatformOptions]
  );
  const mechanicOptions = useMemo(
    () =>
      sortByText(deferredMechanics, (mechanic) => mechanic.fullName).map((mechanic) => ({
        value: mechanic.id,
        label: `${mechanic.fullName}${mechanic.employeeNo ? ` (${mechanic.employeeNo})` : ''}${mechanic.designation ? ` - ${mechanic.designation}` : ''}`
      })),
    [deferredMechanics]
  );
  const editableJobOptions = useMemo(
    () =>
      editableJobs.map((job) => ({
        value: job.id,
        label: `${job.jobNo} - ${job.customer.fullName}${job.vehicleRegistrationNo ? ` (${job.vehicleRegistrationNo})` : ''}`
      })),
    [editableJobs]
  );
  const availablePlatformOptions = useMemo(
    () =>
      availablePlatforms.map((platform) => ({
        value: platform.id,
        label: `${platform.name} (${getMechanicDisplayName(platform)})`
      })),
    [availablePlatforms]
  );
  const partFormPartOptions = useMemo(
    () =>
      partFormFilteredParts.map((part) => ({
        value: part.id,
        label: formatPartSelectLabel(part)
      })),
    [formatPartSelectLabel, partFormFilteredParts]
  );
  const campaignTargetShopOptions = useMemo(
    () =>
      !campaignCopyModalOpen
        ? []
        :
      sortByText(
        shops.filter((shop) => shop.id !== selectedShopId),
        (shop) => `${shop.code} — ${shop.name}`
      ).map((shop) => ({
        value: shop.id,
        label: `${shop.code} — ${shop.name}`
      })),
    [campaignCopyModalOpen, selectedShopId, shops]
  );
  const quickSaleCustomerOptions = useMemo(
    () =>
      !pdQuickSaleOpen
        ? []
        :
      sortByText(deferredCustomers, (customer) => `${customer.fullName}${customer.phone ? ` — ${customer.phone}` : ''}`).map((customer) => ({
        value: customer.id,
        label: `${customer.fullName}${customer.phone ? ` — ${customer.phone}` : ''}`
      })),
    [deferredCustomers, pdQuickSaleOpen]
  );
  const quickSalePartOptions = useMemo(
    () =>
      !pdQuickSaleOpen
        ? []
        :
      sortByText(deferredParts, (part) => part.name).map((part) => ({
        value: part.id,
        label: `${part.code} — ${part.name}`,
        searchText: [part.code, part.name, ...(part.applicableModels ?? [])].join(' '),
        part
      })),
    [deferredParts, pdQuickSaleOpen]
  );

  const findVehicleIdentityConflict = useCallback(
    (vehicleChassisNo?: string, vehicleEngineNo?: string) => {
      const chassis = normalizeVehicleIdentity(vehicleChassisNo);
      const engine = normalizeVehicleIdentity(vehicleEngineNo);

      if (!chassis && !engine) {
        return null;
      }

      type Source = {
        refType: 'Job' | 'Booking';
        refNo: string;
        customerName: string;
        vehicleChassisNo: string;
        vehicleEngineNo: string;
      };

      const sources: Source[] = [
        ...jobs.map((job) => ({
          refType: 'Job' as const,
          refNo: job.jobNo,
          customerName: job.customer.fullName,
          vehicleChassisNo: normalizeVehicleIdentity(job.vehicleChassisNo),
          vehicleEngineNo: normalizeVehicleIdentity(job.vehicleEngineNo)
        })),
        ...bookings.map((booking) => ({
          refType: 'Booking' as const,
          refNo: booking.bookingNo,
          customerName: booking.customer.fullName,
          vehicleChassisNo: normalizeVehicleIdentity(booking.vehicleChassisNo),
          vehicleEngineNo: normalizeVehicleIdentity(booking.vehicleEngineNo)
        }))
      ];

      for (const source of sources) {
        if (
          chassis &&
          source.vehicleChassisNo === chassis &&
          engine &&
          source.vehicleEngineNo &&
          source.vehicleEngineNo !== engine
        ) {
          return `Chassis Number ${chassis} is already linked with Engine Number ${source.vehicleEngineNo} (${source.refType} ${source.refNo}, Customer: ${source.customerName})`;
        }

        if (
          engine &&
          source.vehicleEngineNo === engine &&
          chassis &&
          source.vehicleChassisNo &&
          source.vehicleChassisNo !== chassis
        ) {
          return `Engine Number ${engine} is already linked with Chassis Number ${source.vehicleChassisNo} (${source.refType} ${source.refNo}, Customer: ${source.customerName})`;
        }
      }

      return null;
    },
    [bookings, jobs]
  );

  const markQuickVehicleFieldErrors = useCallback(
    (errorMessage: string) => {
      if (errorMessage.startsWith('Chassis Number')) {
        quickJobCardForm.setFields([
          { name: 'vehicleChassisNo', errors: [errorMessage] },
          { name: 'vehicleEngineNo', errors: ['Enter the matching engine number for this chassis.'] }
        ]);
        return;
      }

      if (errorMessage.startsWith('Engine Number')) {
        quickJobCardForm.setFields([
          { name: 'vehicleEngineNo', errors: [errorMessage] },
          { name: 'vehicleChassisNo', errors: ['Enter the matching chassis number for this engine.'] }
        ]);
      }
    },
    [quickJobCardForm]
  );

  const markJobCardVehicleFieldErrors = useCallback(
    (errorMessage: string) => {
      if (errorMessage.startsWith('Chassis Number')) {
        jobCardForm.setFields([
          { name: 'vehicleChassisNo', errors: [errorMessage] },
          { name: 'vehicleEngineNo', errors: ['Enter the matching engine number for this chassis.'] }
        ]);
        return;
      }

      if (errorMessage.startsWith('Engine Number')) {
        jobCardForm.setFields([
          { name: 'vehicleEngineNo', errors: [errorMessage] },
          { name: 'vehicleChassisNo', errors: ['Enter the matching chassis number for this engine.'] }
        ]);
      }
    },
    [jobCardForm]
  );

  const inUsePlatforms = useMemo(() => platforms.filter((platform) => platform.status === 'IN_USE'), [platforms]);
  const maintenancePlatforms = useMemo(
    () => platforms.filter((platform) => platform.status === 'MAINTENANCE'),
    [platforms]
  );

  const platformsSorted = useMemo(
    () => [...platforms].sort((a, b) => a.platformNo - b.platformNo),
    [platforms]
  );

  const formatElapsedFrom = (startedAt?: string | null) => {
    if (!startedAt) {
      return 'N/A';
    }

    const started = dayjs(startedAt);
    if (!started.isValid()) {
      return 'N/A';
    }

    const totalMinutes = Math.max(dayjs().diff(started, 'minute'), 0);
    if (totalMinutes < 1) {
      return '< 1m';
    }

    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;
    const segments = [
      days > 0 ? `${days}d` : null,
      hours > 0 ? `${hours}h` : null,
      `${minutes}m`
    ].filter(Boolean);

    return segments.join(' ');
  };

  const formatElapsedBetween = (startedAt?: string | null, endedAt?: string | null) => {
    if (!startedAt) {
      return 'N/A';
    }

    const started = dayjs(startedAt);
    const ended = endedAt ? dayjs(endedAt) : dayjs();
    if (!started.isValid() || !ended.isValid()) {
      return 'N/A';
    }

    const totalMinutes = Math.max(ended.diff(started, 'minute'), 0);
    if (totalMinutes < 1) {
      return '< 1m';
    }

    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;
    const segments = [
      days > 0 ? `${days}d` : null,
      hours > 0 ? `${hours}h` : null,
      `${minutes}m`
    ].filter(Boolean);

    return segments.join(' ');
  };

  const getJobTimeBreakdown = (job?: { openedAt?: string | null; platformAssignedAt?: string | null; inspectionAt?: string | null; inspectionDoneAt?: string | null } | null) => {
    if (!job) {
      return {
        unassigned: 'N/A',
        onLift: 'N/A',
        inspection: 'N/A'
      };
    }

    return {
      unassigned: job.platformAssignedAt
        ? formatElapsedBetween(job.openedAt, job.platformAssignedAt)
        : formatElapsedFrom(job.openedAt),
      onLift: job.platformAssignedAt
        ? formatElapsedBetween(job.platformAssignedAt, job.inspectionAt ?? undefined)
        : 'Not Assigned',
      inspection: job.inspectionAt
        ? formatElapsedBetween(job.inspectionAt, job.inspectionDoneAt ?? undefined)
        : 'Not Started'
    };
  };

  const getElapsedMinutes = (platform: Platform) =>
    platform.activeJob?.openedAt ? dayjs().diff(dayjs(platform.activeJob.openedAt), 'minute') : 0;

  const isPlatformOverTime = (platform: Platform) =>
    platform.status === 'IN_USE' && Boolean(platform.activeJob) && getElapsedMinutes(platform) > overtimeLimitMinutes;

  const detailedPlatformJob = useMemo(() => {
    if (!selectedPlatformForDetails?.activeJob?.id) {
      return null;
    }
    return jobsById.get(selectedPlatformForDetails.activeJob.id) ?? null;
  }, [jobsById, selectedPlatformForDetails]);

  const needsPlatformIssueWarrantyVerificationInputs = Boolean(
    platformIssueWarrantySelected && selectedPlatformIssueOption && detailedPlatformJob
  );

  const detailedQueueJob = useMemo(
    () => (selectedQueueJobId ? jobsById.get(selectedQueueJobId) ?? null : null),
    [jobsById, selectedQueueJobId]
  );

  const detailedPartItems = useMemo(
    () => (detailedPlatformJob?.items ?? []).filter((item) => item.itemType === 'PART'),
    [detailedPlatformJob]
  );
  const detailedGivenPartItems = useMemo(
    () => detailedPartItems.filter((item) => isGivenPartLine(item)),
    [detailedPartItems]
  );
  const detailedRequestedPartItems = useMemo(
    () => detailedPartItems.filter((item) => isRequestedPartLine(item)),
    [detailedPartItems]
  );
  const detailedReturnPendingPartItems = useMemo(
    () => detailedPartItems.filter((item) => isReturnPendingPartLine(item)),
    [detailedPartItems]
  );

  const detailedLaborItems = useMemo(
    () => (detailedPlatformJob?.items ?? []).filter((item) => item.itemType === 'LABOR'),
    [detailedPlatformJob]
  );

  const detailedIssuedItems = useMemo(() => detailedPlatformJob?.items ?? [], [detailedPlatformJob]);
  const detailedPlatformLaborTotal = Number(detailedPlatformJob?.laborTotal ?? 0);
  const detailedPlatformPartsTotal = Number(detailedPlatformJob?.partsTotal ?? 0);
  const detailedPlatformGrandTotal = Number(detailedPlatformJob?.grandTotal ?? 0);

  const detailedPartsIssuedQty = useMemo(
    () => detailedGivenPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [detailedGivenPartItems]
  );
  const detailedPartsRequestedQty = useMemo(
    () => detailedRequestedPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [detailedRequestedPartItems]
  );
  const detailedPartsReturnPendingQty = useMemo(
    () => detailedReturnPendingPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [detailedReturnPendingPartItems]
  );

  const detailedLaborQty = useMemo(
    () => detailedLaborItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [detailedLaborItems]
  );

  const queueJobPartItems = useMemo(
    () => (detailedQueueJob?.items ?? []).filter((item) => item.itemType === 'PART'),
    [detailedQueueJob]
  );
  const queueJobGivenPartItems = useMemo(
    () => queueJobPartItems.filter((item) => isGivenPartLine(item)),
    [queueJobPartItems]
  );
  const queueJobRequestedPartItems = useMemo(
    () => queueJobPartItems.filter((item) => isRequestedPartLine(item)),
    [queueJobPartItems]
  );
  const queueJobReturnPendingPartItems = useMemo(
    () => queueJobPartItems.filter((item) => isReturnPendingPartLine(item)),
    [queueJobPartItems]
  );

  const queueJobLaborItems = useMemo(
    () => (detailedQueueJob?.items ?? []).filter((item) => item.itemType === 'LABOR'),
    [detailedQueueJob]
  );

  const queueJobIssuedItems = useMemo(() => detailedQueueJob?.items ?? [], [detailedQueueJob]);
  const queueJobLaborTotal = Number(detailedQueueJob?.laborTotal ?? 0);
  const queueJobPartsTotal = Number(detailedQueueJob?.partsTotal ?? 0);
  const queueJobGrandTotal = Number(detailedQueueJob?.grandTotal ?? 0);

  const queueJobPartsIssuedQty = useMemo(
    () => queueJobGivenPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [queueJobGivenPartItems]
  );
  const queueJobPartsRequestedQty = useMemo(
    () => queueJobRequestedPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [queueJobRequestedPartItems]
  );
  const queueJobPartsReturnPendingQty = useMemo(
    () => queueJobReturnPendingPartItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [queueJobReturnPendingPartItems]
  );

  const queueJobLaborQty = useMemo(
    () => queueJobLaborItems.reduce((sum, item) => sum + Number(item.quantity), 0),
    [queueJobLaborItems]
  );

  const billingReviewRows = useMemo(() => getBillingReviewRows(billingReviewJob), [billingReviewJob]);
  const billingReviewServiceTotal = useMemo(
    () => billingReviewRows.filter((row) => row.type === 'SERVICE').reduce((sum, row) => sum + row.lineTotal, 0),
    [billingReviewRows]
  );
  const billingReviewPartsTotal = useMemo(
    () => billingReviewRows.filter((row) => row.type === 'PART').reduce((sum, row) => sum + row.lineTotal, 0),
    [billingReviewRows]
  );
  const billingActiveCampaign = useMemo(
    () => (billingCampaignId ? campaigns.find((c) => c.id === billingCampaignId) ?? null : null),
    [billingCampaignId, campaigns]
  );
  const billingCampaignDiscount = useMemo(
    () => computeBillingCampaignDiscount(billingReviewRows, billingActiveCampaign),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [billingReviewRows, billingActiveCampaign]
  );
  const billingReviewGrandTotal = Math.max(0, billingReviewServiceTotal + billingReviewPartsTotal - billingCampaignDiscount);

  const canEditDetailedPlatformItems = canManagePlatformWorkflow && canModifyIssuedItems(detailedPlatformJob);
  const canEditDetailedQueueItems = canManagePlatformWorkflow && canModifyIssuedItems(detailedQueueJob);
  const isPartsDeskWorkspaceActive = canManagePartsDesk && activeServiceTab === 'parts-desk';
  const partsDeskRequestedRows = useMemo<PartsDeskQueueRow[]>(
    () =>
      !isPartsDeskWorkspaceActive
        ? []
        :
      jobs
        .flatMap((job) =>
          (job.items ?? [])
            .filter((item) => isRequestedPartLine(item))
            .map((item) => ({
              itemId: item.id,
              jobId: job.id,
              jobNo: job.jobNo,
              jobStatus: job.status,
              customerName: job.customer.fullName,
              customerBusinessName: job.customer.businessName,
              customerNotes: job.customerNotes,
              platformLabel: getPartsDeskLocationLabel(job),
              vehicleLabel: formatServiceVehicleLabel(job),
              vehiclePrimaryLabel: getServiceVehiclePrimaryIdentity(job),
              vehicleSecondaryLabel: getServiceVehicleSecondaryIdentity(job),
              vehicleRegistrationNo: job.vehicleRegistrationNo,
              vehicleChassisNo: job.vehicleChassisNo,
              vehicleEngineNo: job.vehicleEngineNo,
              vehicleType: job.vehicleType,
              vehicleMake: job.vehicleMake,
              vehicleModel: formatVehicleModelValue(job.vehicleModel),
              serviceTypeName: job.serviceType?.name ?? null,
              partCode: item.part?.code ?? '-',
              partName: item.part?.name ?? item.description,
              quantity: Number(item.quantity),
              unitPrice: Number(item.unitPrice ?? 0),
              lineTotal: Number(item.unitPrice ?? 0) * Number(item.quantity),
              requestedAt: item.requestedAt,
              givenAt: item.givenAt,
              returnPendingAt: item.returnPendingAt,
              partsDeskNotes: item.partsDeskNotes
            }))
        )
        .sort((a, b) => dayjs(b.requestedAt ?? b.givenAt ?? 0).valueOf() - dayjs(a.requestedAt ?? a.givenAt ?? 0).valueOf()),
    [isPartsDeskWorkspaceActive, jobs]
  );
  const partsDeskReturnRows = useMemo<PartsDeskQueueRow[]>(
    () =>
      !isPartsDeskWorkspaceActive
        ? []
        :
      jobs
        .flatMap((job) =>
          (job.items ?? [])
            .filter((item) => isReturnPendingPartLine(item))
            .map((item) => ({
              itemId: item.id,
              jobId: job.id,
              jobNo: job.jobNo,
              jobStatus: job.status,
              customerName: job.customer.fullName,
              customerBusinessName: job.customer.businessName,
              customerNotes: job.customerNotes,
              platformLabel: getPartsDeskLocationLabel(job),
              vehicleLabel: formatServiceVehicleLabel(job),
              vehiclePrimaryLabel: getServiceVehiclePrimaryIdentity(job),
              vehicleSecondaryLabel: getServiceVehicleSecondaryIdentity(job),
              vehicleRegistrationNo: job.vehicleRegistrationNo,
              vehicleChassisNo: job.vehicleChassisNo,
              vehicleEngineNo: job.vehicleEngineNo,
              vehicleType: job.vehicleType,
              vehicleMake: job.vehicleMake,
              vehicleModel: formatVehicleModelValue(job.vehicleModel),
              serviceTypeName: job.serviceType?.name ?? null,
              partCode: item.part?.code ?? '-',
              partName: item.part?.name ?? item.description,
              quantity: Number(item.quantity),
              unitPrice: Number(item.unitPrice ?? 0),
              lineTotal: Number(item.unitPrice ?? 0) * Number(item.quantity),
              requestedAt: item.requestedAt,
              givenAt: item.givenAt,
              returnPendingAt: item.returnPendingAt,
              partsDeskNotes: item.partsDeskNotes
            }))
        )
        .sort((a, b) => dayjs(b.returnPendingAt ?? b.givenAt ?? 0).valueOf() - dayjs(a.returnPendingAt ?? a.givenAt ?? 0).valueOf()),
    [isPartsDeskWorkspaceActive, jobs]
  );
  const partsDeskGivenRows = useMemo<PartsDeskQueueRow[]>(
    () =>
      !isPartsDeskWorkspaceActive
        ? []
        :
      jobs
        .filter((job) => !job.sale)
        .flatMap((job) =>
          (job.items ?? [])
            .filter((item) => isGivenPartLine(item))
            .map((item) => ({
              itemId: item.id,
              jobId: job.id,
              jobNo: job.jobNo,
              jobStatus: job.status,
              customerName: job.customer.fullName,
              customerBusinessName: job.customer.businessName,
              customerNotes: job.customerNotes,
              platformLabel: getPartsDeskLocationLabel(job),
              vehicleLabel: formatServiceVehicleLabel(job),
              vehiclePrimaryLabel: getServiceVehiclePrimaryIdentity(job),
              vehicleSecondaryLabel: getServiceVehicleSecondaryIdentity(job),
              vehicleRegistrationNo: job.vehicleRegistrationNo,
              vehicleChassisNo: job.vehicleChassisNo,
              vehicleEngineNo: job.vehicleEngineNo,
              vehicleType: job.vehicleType,
              vehicleMake: job.vehicleMake,
              vehicleModel: formatVehicleModelValue(job.vehicleModel),
              serviceTypeName: job.serviceType?.name ?? null,
              partCode: item.part?.code ?? '-',
              partName: item.part?.name ?? item.description,
              quantity: Number(item.quantity),
              unitPrice: item.warrantySelected ? 0 : Number(item.unitPrice ?? 0),
              lineTotal: item.warrantySelected ? 0 : Number(item.lineTotal ?? 0),
              requestedAt: item.requestedAt,
              givenAt: item.givenAt,
              returnPendingAt: item.returnPendingAt,
              partsDeskNotes: item.partsDeskNotes
            }))
        )
        .sort((a, b) => dayjs(b.givenAt ?? b.requestedAt ?? 0).valueOf() - dayjs(a.givenAt ?? a.requestedAt ?? 0).valueOf()),
    [isPartsDeskWorkspaceActive, jobs]
  );
  const partsDeskGivenSummaryRows = useMemo<PartsDeskGivenSummaryRow[]>(
    () => {
      if (!isPartsDeskWorkspaceActive) {
        return [];
      }
      const grouped = new Map<string, PartsDeskGivenSummaryRow>();
      for (const row of partsDeskGivenRows) {
        const key = `${row.partCode}::${row.partName}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.totalQty += row.quantity;
          existing.totalLineValue += row.lineTotal;
          existing.lineCount += 1;
          existing.rows.push(row);
        } else {
          grouped.set(key, {
            key,
            partCode: row.partCode,
            partName: row.partName,
            totalQty: row.quantity,
            totalLineValue: row.lineTotal,
            bikeCount: 0,
            lineCount: 1,
            rows: [row]
          });
        }
      }

      return Array.from(grouped.values())
        .map((group) => ({
          ...group,
          bikeCount: new Set(group.rows.map((row) => row.jobId)).size,
          rows: group.rows.sort(
            (a, b) => dayjs(b.givenAt ?? b.requestedAt ?? 0).valueOf() - dayjs(a.givenAt ?? a.requestedAt ?? 0).valueOf()
          )
        }))
        .sort((a, b) => {
          if (b.totalQty !== a.totalQty) {
            return b.totalQty - a.totalQty;
          }
          return a.partName.localeCompare(b.partName);
        });
    },
    [isPartsDeskWorkspaceActive, partsDeskGivenRows]
  );

  const addLaborToJob = async (values: {
    jobId: string;
    description: string;
    quantity: number;
    unitPrice: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: string;
  }) => {
    await api.post(`/services/jobs/${values.jobId}/labor`, {
      description: values.description,
      quantity: values.quantity,
      unitPrice: values.unitPrice,
      warrantySelected: values.warrantySelected ?? false,
      warrantyProvider: values.warrantyProvider || undefined,
      warrantyReason: values.warrantyReason || undefined,
      customerCnic: values.customerCnic || undefined,
      vehicleChassisNo: values.vehicleChassisNo || undefined,
      vehicleEngineNo: values.vehicleEngineNo || undefined,
      vehiclePurchaseDate: values.vehiclePurchaseDate ? dayjs(values.vehiclePurchaseDate).toISOString() : undefined
    });
  };

  const issuePartToJob = async (values: {
    jobId: string;
    partId: string;
    quantity: number;
    unitPrice?: number;
    allowMerge?: boolean;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: string;
  }) => {
    await api.post(`/services/jobs/${values.jobId}/parts`, {
      partId: values.partId,
      quantity: values.quantity,
      unitPrice: values.unitPrice,
      allowMerge: values.allowMerge ?? false,
      warrantySelected: values.warrantySelected ?? false,
      warrantyProvider: values.warrantyProvider || undefined,
      warrantyReason: values.warrantyReason || undefined,
      customerCnic: values.customerCnic || undefined,
      vehicleChassisNo: values.vehicleChassisNo || undefined,
      vehicleEngineNo: values.vehicleEngineNo || undefined,
      vehiclePurchaseDate: values.vehiclePurchaseDate ? dayjs(values.vehiclePurchaseDate).toISOString() : undefined
    });
  };

  const askAddMoreConfirmation = (payload: {
    partLabel: string;
    existingQty?: number;
    newQty: number;
  }) =>
    new Promise<boolean>((resolve) => {
      if (duplicatePartPromptResolverRef.current) {
        duplicatePartPromptResolverRef.current(false);
        duplicatePartPromptResolverRef.current = null;
      }

      duplicatePartPromptResolverRef.current = resolve;
      setDuplicatePartPrompt(payload);
    });

  const resolveDuplicatePartPrompt = (decision: boolean) => {
    const resolver = duplicatePartPromptResolverRef.current;
    duplicatePartPromptResolverRef.current = null;
    setDuplicatePartPrompt(null);
    if (resolver) {
      resolver(decision);
    }
  };

  const hasDuplicatePartEntry = (jobId: string, partId: string) => {
    const job = jobsById.get(jobId);
    if (!job) {
      return false;
    }

    return (job.items ?? []).some(
      (item) =>
        item.itemType === 'PART' &&
        getPartFulfillmentStatus(item) === 'REQUESTED' &&
        ((item.part?.id && item.part.id === partId) || (item.partId && item.partId === partId))
    );
  };

  const confirmDuplicatePartEntry = async (values: { jobId: string; partId: string; quantity: number }) => {
    const job = jobsById.get(values.jobId);
    if (!job) {
      return true;
    }

    const existingPartEntry = (job.items ?? []).find(
      (item) =>
        item.itemType === 'PART' &&
        getPartFulfillmentStatus(item) === 'REQUESTED' &&
        ((item.part?.id && item.part.id === values.partId) || (item.partId && item.partId === values.partId))
    );

    if (!existingPartEntry) {
      return true;
    }

    const part = partsById.get(values.partId);
    const existingQty = Number(existingPartEntry.quantity);
    const newQty = Number(values.quantity);

    return askAddMoreConfirmation({
      partLabel: part ? `${part.code} - ${part.name}` : existingPartEntry.description,
      existingQty,
      newQty
    });
  };

  const issuePartWithDuplicatePrompt = async (values: {
    jobId: string;
    partId: string;
    quantity: number;
    unitPrice?: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: string;
  }, setSubmitting?: (value: boolean) => void) => {
    const part = getPartById(values.partId);
    if (!part) {
      message.error('Selected part is no longer available');
      return false;
    }

    const availableQuantity = getPartAvailableQuantity(values.partId);
    if (Number(values.quantity) > availableQuantity) {
      message.error(`Only ${availableQuantity} qty is available right now for ${part.code} - ${part.name}.`);
      return false;
    }

    const runIssueRequest = async (payload: {
      jobId: string;
      partId: string;
      quantity: number;
      unitPrice?: number;
      allowMerge?: boolean;
      warrantySelected?: boolean;
      warrantyProvider?: string;
      warrantyReason?: string;
      customerCnic?: string;
      vehicleChassisNo?: string;
      vehicleEngineNo?: string;
      vehiclePurchaseDate?: string;
    }) => {
      setSubmitting?.(true);
      try {
        await issuePartToJob(payload);
      } finally {
        setSubmitting?.(false);
      }
    };

    const localDuplicate = hasDuplicatePartEntry(values.jobId, values.partId);
    const shouldContinue = localDuplicate ? await confirmDuplicatePartEntry(values) : true;
    if (!shouldContinue) {
      message.info('No changes made');
      return false;
    }

    try {
      await runIssueRequest({
        jobId: values.jobId,
        partId: values.partId,
        quantity: values.quantity,
        unitPrice: values.unitPrice,
        allowMerge: localDuplicate,
        warrantySelected: values.warrantySelected,
        warrantyProvider: values.warrantyProvider,
        warrantyReason: values.warrantyReason,
        customerCnic: values.customerCnic,
        vehicleChassisNo: values.vehicleChassisNo,
        vehicleEngineNo: values.vehicleEngineNo,
        vehiclePurchaseDate: values.vehiclePurchaseDate
      });
      return true;
    } catch (error: any) {
      if (error?.response?.status !== 409) {
        throw error;
      }

      const part = partsById.get(values.partId);
      const allowMerge = await askAddMoreConfirmation({
        partLabel: part ? `${part.code} - ${part.name}` : 'Selected part',
        newQty: Number(values.quantity)
      });

      if (!allowMerge) {
        message.info('No changes made');
        return false;
      }

      await runIssueRequest({
        jobId: values.jobId,
        partId: values.partId,
        quantity: values.quantity,
        unitPrice: values.unitPrice,
        allowMerge: true,
        warrantySelected: values.warrantySelected,
        warrantyProvider: values.warrantyProvider,
        warrantyReason: values.warrantyReason,
        customerCnic: values.customerCnic,
        vehicleChassisNo: values.vehicleChassisNo,
        vehicleEngineNo: values.vehicleEngineNo,
        vehiclePurchaseDate: values.vehiclePurchaseDate
      });
      return true;
    }
  };

  const createJobCard = async (values: any) => {
    if (!selectedShopId) {
      return;
    }

    jobCardForm.setFields([{ name: 'customerId', errors: [] }]);

    const localConflict = findVehicleIdentityConflict(values.vehicleChassisNo, values.vehicleEngineNo);
    if (localConflict) {
      markJobCardVehicleFieldErrors(localConflict);
      message.error(localConflict);
      return;
    }

    const activeCustomerConflict = getActiveServiceProcessConflictMessage(values.customerId, values.bookingId);
    if (activeCustomerConflict) {
      jobCardForm.setFields([{ name: 'customerId', errors: [activeCustomerConflict] }]);
      message.error(activeCustomerConflict);
      return;
    }

    try {
      await api.post('/services/jobs', {
        shopId: selectedShopId,
        bookingId: values.bookingId,
        customerId: values.customerId,
        serviceTypeId: values.serviceTypeId,
        vehicleType: values.vehicleType,
        vehicleMake: values.vehicleMake,
        vehicleModel: values.vehicleModel,
        vehicleYear: values.vehicleYear,
        vehicleRegistrationNo: values.vehicleRegistrationNo,
        vehicleChassisNo: values.vehicleChassisNo,
        vehicleEngineNo: values.vehicleEngineNo,
        vehiclePurchaseDate: values.vehiclePurchaseDate
          ? dayjs(values.vehiclePurchaseDate).toISOString()
          : undefined,
        odometerKm: values.odometerKm,
        fuelLevel: values.fuelLevel,
        customerNotes: values.customerNotes,
        internalNotes: values.internalNotes
      });
      showServicePageSuccess('Job card created. Assign a platform to start service.');
      jobCardForm.resetFields();
      await load();
    } catch (error: unknown) {
      const errorMessage = showServicePageError(error, 'Failed to create job card');
      markJobCardVehicleFieldErrors(errorMessage);
    }
  };

  const submitBooking = async (values: any) => {
    if (!selectedShopId) {
      return;
    }

    setBookingCreateError(null);
    bookingForm.setFields([{ name: 'customerId', errors: [] }]);

    const activeCustomerConflict = getActiveServiceProcessConflictMessage(values.customerId);
    if (activeCustomerConflict) {
      setBookingCreateError(activeCustomerConflict);
      bookingForm.setFields([{ name: 'customerId', errors: [activeCustomerConflict] }]);
      message.error(activeCustomerConflict);
      return;
    }

    try {
      await api.post('/services/bookings', {
        ...values,
        shopId: selectedShopId,
        vehiclePurchaseDate: values.vehiclePurchaseDate ? dayjs(values.vehiclePurchaseDate).toISOString() : undefined,
        preferredDate: dayjs(values.preferredDate).toISOString()
      });
      showServicePageSuccess('Booking created');
      setBookingCreateError(null);
      bookingForm.resetFields();
      bookingForm.setFieldsValue({
        preferredDate: getCurrentDateTimeLocalValue(),
        source: 'ONLINE'
      });
      await load();
    } catch (error: unknown) {
      const detail = showServicePageError(error, 'Failed to create booking');
      setBookingCreateError(detail);
    }
  };

  const handleJobCardValuesChange = (changedValues: Record<string, unknown>) => {
    if ('vehicleChassisNo' in changedValues || 'vehicleEngineNo' in changedValues) {
      jobCardForm.setFields([
        { name: 'vehicleChassisNo', errors: [] },
        { name: 'vehicleEngineNo', errors: [] }
      ]);
    }
  };

  const normalizePhone = (value?: string | null) => normalizeCustomerPhone(value);

  const handleQuickCustomerLookupSearch = async (keyword: string) => {
    const query = keyword.trim();
    if (!selectedShopId || query.length < 2) {
      setQuickLookupOptions([]);
      setQuickLookupLoading(false);
      return;
    }

    setQuickLookupLoading(true);
    try {
      const response = await api.get<QuickCustomerLookup[]>('/services/customer-lookup', {
        params: {
          shopId: selectedShopId,
          query
        }
      });
      setQuickLookupOptions(response.data);
    } catch {
      setQuickLookupOptions([]);
    } finally {
      setQuickLookupLoading(false);
    }
  };

  const applyQuickLookup = (selectedJobId: string) => {
    const selected = quickLookupOptions.find((option) => option.jobId === selectedJobId);
    if (!selected) {
      return;
    }
    const customer = customers.find((entry) => entry.id === selected.customerId);

    quickJobCardForm.setFieldsValue({
      customerId: selected.customerId,
      customerName: selected.customerName,
      customerPhone: selected.customerPhone ?? undefined,
      customerCnic: customer?.cnic ?? undefined,
      vehicleRegistrationNo: selected.vehicleRegistrationNo ?? undefined,
      vehicleChassisNo: selected.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selected.vehicleEngineNo ?? undefined,
      vehicleModel: toCanonicalVehicleModelValue(selected.vehicleModel) ?? undefined,
      vehicleMake: selected.vehicleMake ?? undefined,
      // The current visit must capture a fresh odometer reading.
      odometerKm: undefined,
      serviceTypeId: selected.serviceTypeId ?? undefined
    });
  };

  const openQuickJobCardDesk = useCallback(() => {
    quickJobCardForm.resetFields();
    setQuickJobError(null);
    setQuickLookupOptions([]);
    setQuickJobModalOpen(true);
  }, [quickJobCardForm]);

  const createQuickJobCard = async (values: any) => {
    if (!selectedShopId) {
      return;
    }

    setQuickJobError(null);
    quickJobCardForm.setFields([{ name: 'customerName', errors: [] }]);
    setQuickJobSubmitting(true);
    try {
      const customerName = toUppercaseValue(values.customerName).trim();
      const customerPhone = normalizeCustomerPhone(values.customerPhone);
      const customerCnic = formatCnicInput(values.customerCnic);
      const vehicleRegistrationNo = toUppercaseValue(values.vehicleRegistrationNo).trim();
      const vehicleChassisNo = toUppercaseValue(values.vehicleChassisNo).trim();
      const vehicleEngineNo = toUppercaseValue(values.vehicleEngineNo).trim();
      const vehicleModel = toCanonicalVehicleModelValue(values.vehicleModel) ?? '';
      const vehicleMake = toUppercaseValue(values.vehicleMake).trim();
      const customerNotes = toUppercaseValue(values.customerNotes).trim();

      const localConflict = findVehicleIdentityConflict(vehicleChassisNo, vehicleEngineNo);
      if (localConflict) {
        setQuickJobError(localConflict);
        markQuickVehicleFieldErrors(localConflict);
        message.error(localConflict);
        return;
      }

      let customerId: string | undefined = values.customerId;
      if (!customerId) {
        const normalizedPhone = normalizePhone(customerPhone);
        const normalizedName = customerName.toLowerCase();
        const existingCustomer = customers.find(
          (customer) =>
            (normalizedPhone.length > 0 && normalizePhone(customer.phone) === normalizedPhone) ||
            customer.fullName.trim().toLowerCase() === normalizedName
        );
        if (existingCustomer) {
          customerId = existingCustomer.id;
        }
      }

      if (!customerId) {
        const customerCode = `CUS-${Date.now().toString().slice(-8)}${Math.floor(Math.random() * 100)
          .toString()
          .padStart(2, '0')}`;
        const createdCustomer = await api.post('/customers', {
          shopId: selectedShopId,
          code: customerCode,
          businessName: customerName,
          fullName: customerName,
          phone: customerPhone,
          cnic: customerCnic || undefined,
          address: 'Walk-in service customer',
          region: selectedShop?.code ?? 'General',
          salesManagerName: 'Service Desk'
        });
        customerId = createdCustomer.data.id;
      }

      if (customerId && CNIC_REGEX.test(customerCnic)) {
        const matchedCustomer = customers.find((customer) => customer.id === customerId);
        if (!matchedCustomer?.cnic || matchedCustomer.cnic !== customerCnic) {
          await api.put(`/customers/${customerId}`, { cnic: customerCnic });
        }
      }

      const activeCustomerConflict = getActiveServiceProcessConflictMessage(customerId);
      if (activeCustomerConflict) {
        setQuickJobError(activeCustomerConflict);
        quickJobCardForm.setFields([{ name: 'customerName', errors: [activeCustomerConflict] }]);
        message.error(activeCustomerConflict);
        return;
      }

      await api.post('/services/jobs', {
        shopId: selectedShopId,
        customerId,
        serviceTypeId: values.serviceTypeId,
        vehicleMake: vehicleMake || undefined,
        vehicleModel,
        vehicleRegistrationNo,
        vehicleChassisNo,
        vehicleEngineNo,
        odometerKm: values.odometerKm,
        customerNotes: customerNotes || undefined
      });

      showServicePageSuccess('Job card created and added to unassigned queue');
      setQuickJobModalOpen(false);
      quickJobCardForm.resetFields();
      setQuickJobError(null);
      setQuickLookupOptions([]);
      await load();
    } catch (error: unknown) {
      const errorMessage = showServicePageError(error, 'Failed to create job card');
      setQuickJobError(errorMessage);
      markQuickVehicleFieldErrors(errorMessage);
    } finally {
      setQuickJobSubmitting(false);
    }
  };

  const generateJobCardFromBooking = async (booking: Booking) => {
    try {
      await api.post(`/services/bookings/${booking.id}/generate-job-card`, {});
      showServicePageSuccess('Job card generated from booking');
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to generate job card');
    }
  };

  const startService = async (values: any) => {
    try {
      await assignJobToPlatform(values.jobId, values.platformId);
      showServicePageSuccess('Service started on selected platform');
      triggerAssignedAnimation(values.jobId);
      startForm.resetFields();
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to start service on platform');
    }
  };

  const openPlatformJobModal = (platform: Platform, preselectedJobId?: string) => {
    const existingJobId = platformJobForm.getFieldValue('jobId');
    setSelectedPlatformForJob(platform);
    platformJobForm.resetFields();
    if (preselectedJobId || existingJobId) {
      platformJobForm.setFieldsValue({ jobId: preselectedJobId ?? existingJobId });
    }
    setPlatformJobModalOpen(true);
  };

  const assignJobToSelectedPlatform = async () => {
    if (!selectedPlatformForJob) {
      return;
    }

    const values = await platformJobForm.validateFields();
    setPlatformJobSubmitting(true);
    try {
      await assignJobToPlatform(values.jobId, selectedPlatformForJob.id);
      showServicePageSuccess(`Job card assigned to ${selectedPlatformForJob.name}`);
      triggerAssignedAnimation(values.jobId);
      setPlatformJobModalOpen(false);
      setSelectedPlatformForJob(null);
      platformJobForm.resetFields();
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to assign job card to platform');
    } finally {
      setPlatformJobSubmitting(false);
    }
  };

  const openQueueAssignModal = (job: Job) => {
    setQueueAssignJob(job);
    setQueueAssignPlatformId('');
    setPlatformAssignSearch('');
    setQueueAssignModalOpen(true);
  };

  const assignQueueJobToPlatform = async () => {
    if (!queueAssignJob || !queueAssignPlatformId) {
      message.error('Select a platform to continue');
      return;
    }

    setQueueAssignSubmitting(true);
    try {
      await assignJobToPlatform(queueAssignJob.id, queueAssignPlatformId);
      showServicePageSuccess(`Job card ${queueAssignJob.jobNo} assigned and service started`);
      triggerAssignedAnimation(queueAssignJob.id);
      setQueueAssignModalOpen(false);
      setQueueAssignJob(null);
      setQueueAssignPlatformId('');
      setPlatformAssignSearch('');
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to assign job card to platform');
    } finally {
      setQueueAssignSubmitting(false);
    }
  };

  useEffect(() => {
    if (!selectedPlatformForDetails) {
      return;
    }

    const latest = platforms.find((platform) => platform.id === selectedPlatformForDetails.id);
    if (latest) {
      setSelectedPlatformForDetails((current) => (current?.id === latest.id ? latest : current));
    }
  }, [platforms, selectedPlatformForDetails?.id]);

  useEffect(() => {
    if (detailedPlatformJob) {
      platformIssueForm.setFieldsValue({
        quantity: 1,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
      return;
    }

    platformIssueForm.resetFields();
  }, [detailedPlatformJob?.id, platformIssueForm]);

  useEffect(() => {
    if (!platformDetailsOpen || !detailedPlatformJob) {
      return;
    }

    if (!(detailedPlatformJob.status === 'OPEN' || detailedPlatformJob.status === 'IN_PROGRESS')) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      platformIssueSearchRef.current?.focus?.();
    }, 140);

    return () => window.clearTimeout(timeoutId);
  }, [platformDetailsOpen, detailedPlatformJob?.id, detailedPlatformJob?.status]);

  useEffect(() => {
    if (!partFormPartId) {
      return;
    }

    const stillAllowed = partFormFilteredParts.some((part) => part.id === partFormPartId);
    if (!stillAllowed) {
      partForm.setFieldsValue({
        partId: undefined,
        unitPrice: undefined,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
    }
  }, [partFormPartId, partFormFilteredParts, partForm]);

  useEffect(() => {
    if (!jobIssueItemKey) {
      return;
    }

    const stillAllowed = jobIssueCatalogOptions.some((option) => option.value === jobIssueItemKey);
    if (!stillAllowed) {
      jobIssueForm.setFieldsValue({
        itemKey: undefined,
        description: undefined,
        unitPrice: undefined,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
    }
  }, [jobIssueItemKey, jobIssueCatalogOptions, jobIssueForm]);

  useEffect(() => {
    if (!platformIssueItemKey) {
      return;
    }

    const stillAllowed = platformIssueCatalogOptions.some((option) => option.value === platformIssueItemKey);
    if (!stillAllowed) {
      platformIssueForm.setFieldsValue({
        itemKey: undefined,
        description: undefined,
        unitPrice: undefined,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
    }
  }, [platformIssueItemKey, platformIssueCatalogOptions, platformIssueForm]);

  useEffect(() => {
    const nextUnitPrice = getChargeablePartUnitPrice(partFormPartId, partFormWarrantySelected);
    const currentUnitPrice = Number(partForm.getFieldValue('unitPrice') ?? 0);
    if (currentUnitPrice !== nextUnitPrice) {
      partForm.setFieldsValue({ unitPrice: nextUnitPrice });
    }
  }, [partFormPartId, partFormWarrantySelected, partForm]);

  useEffect(() => {
    if (!partFormWarrantySelected || !selectedJobForPartForm) {
      return;
    }

    partForm.setFieldsValue({
      customerCnic: getKnownCustomerCnic(selectedJobForPartForm) || undefined,
      vehicleChassisNo: selectedJobForPartForm.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selectedJobForPartForm.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: selectedJobForPartForm.vehiclePurchaseDate
        ? dayjs(selectedJobForPartForm.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [partFormWarrantySelected, selectedJobForPartForm, partForm, getKnownCustomerCnic]);

  useEffect(() => {
    if (!selectedJobIssueOption) {
      return;
    }
    jobIssueForm.setFieldsValue({
      ...(selectedJobIssueOption.kind === 'SERVICE' ? { description: selectedJobIssueOption.name } : {}),
      unitPrice: getChargeableIssueUnitPrice(selectedJobIssueOption, jobIssueWarrantySelected),
      quantity: Number(jobIssueForm.getFieldValue('quantity') ?? 1) || 1
    });
  }, [
    selectedJobIssueOption,
    jobIssueWarrantySelected,
    getChargeableIssueUnitPrice,
    jobIssueForm
  ]);

  useEffect(() => {
    if (!selectedPlatformIssueOption) {
      return;
    }
    platformIssueForm.setFieldsValue({
      ...(selectedPlatformIssueOption.kind === 'SERVICE' ? { description: selectedPlatformIssueOption.name } : {}),
      unitPrice: getChargeableIssueUnitPrice(selectedPlatformIssueOption, platformIssueWarrantySelected),
      quantity: Number(platformIssueForm.getFieldValue('quantity') ?? 1) || 1
    });
  }, [
    selectedPlatformIssueOption,
    platformIssueWarrantySelected,
    getChargeableIssueUnitPrice,
    platformIssueForm
  ]);

  useEffect(() => {
    if (!jobIssueWarrantySelected || !selectedJobForCombinedIssue || !selectedJobIssueOption) {
      return;
    }

    jobIssueForm.setFieldsValue({
      customerCnic: getKnownCustomerCnic(selectedJobForCombinedIssue) || undefined,
      vehicleChassisNo: selectedJobForCombinedIssue.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selectedJobForCombinedIssue.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: selectedJobForCombinedIssue.vehiclePurchaseDate
        ? dayjs(selectedJobForCombinedIssue.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [jobIssueWarrantySelected, selectedJobForCombinedIssue, selectedJobIssueOption, jobIssueForm, getKnownCustomerCnic]);

  useEffect(() => {
    if (!platformIssueWarrantySelected || !detailedPlatformJob || !selectedPlatformIssueOption) {
      return;
    }

    platformIssueForm.setFieldsValue({
      customerCnic: getKnownCustomerCnic(detailedPlatformJob) || undefined,
      vehicleChassisNo: detailedPlatformJob.vehicleChassisNo ?? undefined,
      vehicleEngineNo: detailedPlatformJob.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: detailedPlatformJob.vehiclePurchaseDate
        ? dayjs(detailedPlatformJob.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [platformIssueWarrantySelected, detailedPlatformJob, selectedPlatformIssueOption, platformIssueForm, getKnownCustomerCnic]);

  const submitCombinedJobIssue = async (values: {
    jobId: string;
    itemKey: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: string;
    partsApprovalConfirmed?: boolean;
  }) => {
    if (!selectedJobIssueOption) {
      message.error('Select service or part');
      return;
    }

    setJobIssueSubmitting(true);
    try {
      if (selectedJobIssueOption.kind === 'SERVICE') {
        if (values.warrantySelected && !values.warrantyProvider) {
          message.error('Select warranty provider');
          return;
        }
        const verificationPayload = buildWarrantyVerificationPayload(selectedJobForCombinedIssue, values);
        await addLaborToJob({
          jobId: values.jobId,
          description: (values.description || selectedJobIssueOption.name).trim(),
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          warrantySelected: values.warrantySelected,
          warrantyProvider: values.warrantyProvider,
          warrantyReason: values.warrantyReason,
          ...verificationPayload
        });
        showServicePageSuccess('Service item added');
      } else {
        if (values.warrantySelected && !values.warrantyProvider) {
          message.error('Select warranty provider');
          return;
        }

        const verificationPayload = buildWarrantyVerificationPayload(selectedJobForCombinedIssue, values);
        const submitted = await issuePartWithDuplicatePrompt({
          jobId: values.jobId,
          partId: selectedJobIssueOption.refId,
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          warrantySelected: values.warrantySelected,
          warrantyProvider: values.warrantyProvider,
          warrantyReason: values.warrantyReason,
          ...verificationPayload
        });
        if (!submitted) {
          return;
        }
        showServicePageSuccess(
          servicePlatformManagedByParts ? 'Part issued directly on platform' : 'Part request sent to Parts Desk'
        );
      }

      jobIssueForm.resetFields();
      jobIssueForm.setFieldsValue({
        quantity: 1,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to add entry');
    } finally {
      setJobIssueSubmitting(false);
    }
  };

  const submitCombinedPlatformIssue = async (values: {
    itemKey: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
    customerCnic?: string;
    vehicleChassisNo?: string;
    vehicleEngineNo?: string;
    vehiclePurchaseDate?: string;
  }) => {
    if (!detailedPlatformJob || !selectedPlatformIssueOption) {
      return;
    }

    setPlatformActionSubmitting(true);
    try {
      if (selectedPlatformIssueOption.kind === 'SERVICE') {
        if (values.warrantySelected && !values.warrantyProvider) {
          message.error('Select warranty provider');
          return;
        }
        const verificationPayload = buildWarrantyVerificationPayload(detailedPlatformJob, values);
        await addLaborToJob({
          jobId: detailedPlatformJob.id,
          description: (values.description || selectedPlatformIssueOption.name).trim(),
          quantity: values.quantity,
          unitPrice: values.unitPrice,
          warrantySelected: values.warrantySelected,
          warrantyProvider: values.warrantyProvider,
          warrantyReason: values.warrantyReason,
          ...verificationPayload
        });
        showServicePageSuccess('Service item saved');
      } else {
        if (values.warrantySelected && !values.warrantyProvider) {
          message.error('Select warranty provider');
          return;
        }

        const verificationPayload = buildWarrantyVerificationPayload(detailedPlatformJob, values);
        const submitted = await issuePartWithDuplicatePrompt(
          {
            jobId: detailedPlatformJob.id,
            partId: selectedPlatformIssueOption.refId,
            quantity: values.quantity,
            unitPrice: values.unitPrice,
            warrantySelected: values.warrantySelected,
            warrantyProvider: values.warrantyProvider,
            warrantyReason: values.warrantyReason,
            ...verificationPayload
          },
          setPlatformActionSubmitting
        );
        if (!submitted) {
          return;
        }
        showServicePageSuccess('Part request sent to Parts Desk');
      }

      platformIssueForm.resetFields();
      platformIssueForm.setFieldsValue({
        quantity: 1,
        warrantySelected: false,
        warrantyProvider: undefined,
        warrantyReason: undefined
      });
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to add entry');
    } finally {
      setPlatformActionSubmitting(false);
    }
  };

  const openIssuedItemEditor = (job: Job, item: NonNullable<Job['items']>[number]) => {
    if (!canModifyIssuedItems(job)) {
      message.warning(
        job.status === 'WAITING_BILL'
          ? 'Waiting-bill jobs are locked. Send the bike back to the previous platform to edit parts/services again.'
          : 'Issued entries cannot be modified in current job state'
      );
      return;
    }

    if (isReturnPendingPartLine(item)) {
      message.warning('This part line is waiting for Parts Desk return verification');
      return;
    }

    const payload: EditableIssuedItemContext = {
      jobId: job.id,
      jobNo: job.jobNo,
      itemId: item.id,
      itemType: item.itemType === 'PART' ? 'PART' : 'LABOR',
      fulfillmentStatus: item.itemType === 'PART' ? getPartFulfillmentStatus(item) : undefined,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: item.warrantySelected ? 0 : Number(item.unitPrice),
      warrantySelected: Boolean(item.warrantySelected),
      partId: item.part?.id ?? item.partId ?? undefined,
      partCode: item.part?.code ?? undefined
    };

    setEditingIssuedItem(payload);
    setItemEditModalOpen(true);
  };

  const closeIssuedItemEditor = () => {
    setItemEditModalOpen(false);
    setEditingIssuedItem(null);
    itemEditForm.resetFields();
  };

  useEffect(() => {
    if (!itemEditModalOpen || !editingIssuedItem) {
      return;
    }
    // Set form values AFTER modal opens so the form is mounted and fields exist
    itemEditForm.setFieldsValue({
      quantity: editingIssuedItem.quantity,
      unitPrice: editingIssuedItem.warrantySelected ? 0 : editingIssuedItem.unitPrice,
      reason: ''
    });
  }, [itemEditModalOpen, editingIssuedItem, itemEditForm]);

  const submitIssuedItemEdit = async () => {
    if (!editingIssuedItem) {
      return;
    }

    const values = await itemEditForm.validateFields();

    // ── 5% price floor check (client-side guard) ──────────────────────────
    if (!editingIssuedItem.warrantySelected && values.unitPrice !== undefined) {
      const originalPrice = editingIssuedItem.unitPrice;
      const minAllowed = originalPrice * 0.95;
      if (Number(values.unitPrice) < minAllowed - 0.005) {
        message.error(
          `Unit price cannot be reduced by more than 5%. Minimum allowed: ${minAllowed.toFixed(2)}`
        );
        return;
      }
    }

    if (editingIssuedItem.itemType === 'PART' && editingIssuedItem.partId) {
      const nextQuantity = Number(values.quantity);
      const deltaQty = nextQuantity - Number(editingIssuedItem.quantity);
      if (deltaQty > 0) {
        const availableQuantity = getPartAvailableQuantity(editingIssuedItem.partId);
        if (deltaQty > availableQuantity) {
          message.error(
            `Only ${availableQuantity} qty is available right now for ${editingIssuedItem.partCode ?? editingIssuedItem.description}.`
          );
          return;
        }
      }
    }

    setItemEditSubmitting(true);
    try {
      const isWarrantyLine = editingIssuedItem.warrantySelected;
      const payload: Record<string, unknown> = {
        quantity: values.quantity,
        unitPrice: isWarrantyLine ? 0 : values.unitPrice
      };
      if (editingIssuedItem.itemType === 'LABOR') {
        // Description is read-only; send original value unchanged
        payload.description = editingIssuedItem.description;
      } else if (editingIssuedItem.fulfillmentStatus === 'GIVEN') {
        payload.reason = values.reason;
      }

      await api.patch(
        `/services/jobs/${editingIssuedItem.jobId}/items/${editingIssuedItem.itemId}`,
        payload
      );
      showServicePageSuccess('Issued entry updated');
      closeIssuedItemEditor();
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to update issued entry');
    } finally {
      setItemEditSubmitting(false);
    }
  };

  const deleteIssuedItem = (job: Job, item: NonNullable<Job['items']>[number]) => {
    if (!canModifyIssuedItems(job)) {
      message.warning(
        job.status === 'WAITING_BILL'
          ? 'Waiting-bill jobs are locked. Send the bike back to the previous platform to edit parts/services again.'
          : 'Issued entries cannot be modified in current job state'
      );
      return;
    }

    if (isReturnPendingPartLine(item)) {
      message.warning('This part line is already waiting for Parts Desk return verification');
      return;
    }

    setDeleteIssuedPrompt({
      jobId: job.id,
      jobNo: job.jobNo,
      itemId: item.id,
      itemType: item.itemType === 'PART' ? 'PART' : 'LABOR',
      fulfillmentStatus: item.itemType === 'PART' ? getPartFulfillmentStatus(item) : undefined,
      description: item.itemType === 'PART' ? item.part?.name || item.description : item.description,
      partCode: item.part?.code ?? undefined
    });
    setDeleteIssuedReason('');
    setDeleteIssuedPartsApproval(false);
  };

  const closeDeleteIssuedPrompt = () => {
    if (deleteIssuedSubmitting) {
      return;
    }
    setDeleteIssuedPrompt(null);
    setDeleteIssuedReason('');
    setDeleteIssuedPartsApproval(false);
  };

  const confirmDeleteIssuedItem = async () => {
    if (!deleteIssuedPrompt) {
      return;
    }

    if (deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN') {
      const trimmedReason = deleteIssuedReason.trim();
      if (trimmedReason.length < 5) {
        message.error('Reason is required (minimum 5 characters)');
        return;
      }
    }

    setDeleteIssuedSubmitting(true);
    try {
      const payload =
        deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN'
          ? {
              reason: deleteIssuedReason.trim(),
              partsApprovalConfirmed: deleteIssuedPartsApproval
            }
          : undefined;

      await api.delete(`/services/jobs/${deleteIssuedPrompt.jobId}/items/${deleteIssuedPrompt.itemId}`, {
        data: payload
      });
      showServicePageSuccess(
        deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN'
          ? servicePlatformManagedByParts
            ? 'Given part removed and restored to stock'
            : 'Part return sent to Parts Desk for verification'
          : 'Entry removed successfully'
      );
      setDeleteIssuedPrompt(null);
      setDeleteIssuedReason('');
      setDeleteIssuedPartsApproval(false);
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to delete issued entry');
    } finally {
      setDeleteIssuedSubmitting(false);
    }
  };

  const getIssuedLineCount = (job?: Job | null): number | null => {
    if (!job || !Array.isArray(job.items)) {
      return null;
    }
    return job.items.filter((item) => Number(item.quantity) > 0 && isBillableIssuedItem(item)).length;
  };

  function getBillingReviewRows(job?: Job | null): BillingReviewRow[] {
    return (job?.items ?? [])
      .filter((item) => Number(item.quantity) > 0 && isBillableIssuedItem(item))
      .map((item) => ({
        id: item.id,
        type: item.itemType === 'PART' ? 'PART' : 'SERVICE',
        code: item.itemType === 'PART' ? item.part?.code ?? '-' : 'SERVICE',
        item: item.itemType === 'PART' ? item.part?.name || item.description : item.description,
        warranty:
          item.warrantySelected && Number(item.warrantyMonths ?? 0) > 0
            ? `${item.warrantyProvider ?? '-'}${item.warrantyReason ? ` | ${item.warrantyReason}` : ''}`
            : 'No',
        quantity: Number(item.quantity),
        unitPrice: getIssuedItemEffectiveUnitPrice(item),
        lineTotal: getIssuedItemEffectiveLineTotal(item)
      }));
  }

  const openBillingReviewModal = (job: Job) => {
    setBillingReviewJob(job);
    setBillingReviewConfirmed(false);
    setBillingReviewPaymentMethod(null);
    setBillingCampaignId(null);
    void (async () => {
      const fresh = await loadCampaigns(false);
      if (fresh) {
        const active = fresh.filter((campaign) => isCampaignCurrentlyApplicable(campaign));
        if (active.length === 1) {
          setBillingCampaignId(active[0].id);
        }
      }
    })();
  };

  function campaignDiscountLabel(c: ServiceCampaign): string {
    const val = Number(c.discountValue);
    switch (c.discountType) {
      case 'FLAT_PERCENT': return `${val}% off entire bill`;
      case 'LABOUR_PERCENT': return `${val}% off labour`;
      case 'PARTS_PERCENT': return `${val}% off parts`;
      case 'FREE_SERVICE': return '100% free labour';
    }
  }

  function isCampaignCurrentlyApplicable(campaign: ServiceCampaign): boolean {
    if (campaign.status !== 'ACTIVE') {
      return false;
    }
    const now = dayjs();
    if (campaign.startsAt && dayjs(campaign.startsAt).isAfter(now)) {
      return false;
    }
    if (campaign.endsAt && dayjs(campaign.endsAt).isBefore(now)) {
      return false;
    }
    return true;
  }

  function getCampaignTimingState(campaign: ServiceCampaign): 'ACTIVE_NOW' | 'UPCOMING' | 'EXPIRED' | 'INACTIVE' {
    if (campaign.status !== 'ACTIVE') {
      return 'INACTIVE';
    }
    const now = dayjs();
    if (campaign.startsAt && dayjs(campaign.startsAt).isAfter(now)) {
      return 'UPCOMING';
    }
    if (campaign.endsAt && dayjs(campaign.endsAt).isBefore(now)) {
      return 'EXPIRED';
    }
    return 'ACTIVE_NOW';
  }

  function computeBillingCampaignDiscount(rows: BillingReviewRow[], campaign: ServiceCampaign | null): number {
    if (!campaign) return 0;
    const pct = Number(campaign.discountValue) / 100;
    const rawDiscount = rows.reduce((sum, row) => {
      const isLabour = row.type === 'SERVICE';
      const isPart = row.type === 'PART';
      let lineDiscount = 0;
      if (campaign.discountType === 'FLAT_PERCENT') lineDiscount = row.lineTotal * pct;
      else if (campaign.discountType === 'LABOUR_PERCENT' && isLabour) lineDiscount = row.lineTotal * pct;
      else if (campaign.discountType === 'PARTS_PERCENT' && isPart) lineDiscount = row.lineTotal * pct;
      else if (campaign.discountType === 'FREE_SERVICE' && isLabour) lineDiscount = row.lineTotal;
      return sum + lineDiscount;
    }, 0);
    const cap = campaign.maxCapAmount != null ? Number(campaign.maxCapAmount) : Infinity;
    return Math.min(rawDiscount, cap);
  }

  const billingSelectableCampaigns = useMemo(
    () => campaigns.filter((campaign) => isCampaignCurrentlyApplicable(campaign)),
    [campaigns]
  );

  useEffect(() => {
    if (!billingCampaignId) {
      return;
    }
    if (!billingSelectableCampaigns.some((campaign) => campaign.id === billingCampaignId)) {
      setBillingCampaignId(null);
    }
  }, [billingCampaignId, billingSelectableCampaigns]);

  const openCampaignModal = (campaign?: ServiceCampaign) => {
    setEditingCampaign(campaign ?? null);
    if (campaign) {
      campaignForm.setFieldsValue({
        name: campaign.name,
        description: campaign.description ?? '',
        discountType: campaign.discountType,
        discountValue: Number(campaign.discountValue),
        maxCapAmount: campaign.maxCapAmount != null ? Number(campaign.maxCapAmount) : undefined,
        serviceTypeId: campaign.serviceTypeId ?? undefined,
        startsAt: campaign.startsAt ? dayjs(campaign.startsAt).format('YYYY-MM-DDTHH:mm') : '',
        endsAt: campaign.endsAt ? dayjs(campaign.endsAt).format('YYYY-MM-DDTHH:mm') : ''
      });
    } else {
      campaignForm.resetFields();
    }
    setCampaignModalOpen(true);
  };

  const closeCampaignModal = () => {
    if (campaignModalSubmitting) return;
    setCampaignModalOpen(false);
    setEditingCampaign(null);
    campaignForm.resetFields();
  };

  const submitCampaignForm = async () => {
    let values: Record<string, unknown>;
    try {
      values = await campaignForm.validateFields();
    } catch {
      return;
    }
    setCampaignModalSubmitting(true);
    try {
      const payload = {
        shopId: selectedShopId,
        name: values.name,
        description: values.description || undefined,
        discountType: values.discountType,
        discountValue: values.discountValue,
        maxCapAmount: values.maxCapAmount != null ? values.maxCapAmount : (editingCampaign ? null : undefined),
        serviceTypeId: values.serviceTypeId || undefined,
        startsAt: values.startsAt ? dayjs(values.startsAt as string).toISOString() : undefined,
        endsAt: values.endsAt ? dayjs(values.endsAt as string).toISOString() : undefined
      };
      if (editingCampaign) {
        await api.put(`/service-campaigns/${editingCampaign.id}`, payload);
        message.success('Campaign updated');
      } else {
        await api.post('/service-campaigns', payload);
        message.success('Campaign created');
      }
      closeCampaignModal();
      await loadCampaigns();
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to save campaign'));
    } finally {
      setCampaignModalSubmitting(false);
    }
  };

  const deactivateCampaign = async (campaign: ServiceCampaign) => {
    try {
      await api.patch(`/service-campaigns/${campaign.id}/deactivate`);
      message.success('Campaign deactivated');
      await loadCampaigns();
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to deactivate campaign'));
    }
  };

  const reactivateCampaign = async (campaign: ServiceCampaign) => {
    try {
      await api.patch(`/service-campaigns/${campaign.id}/reactivate`);
      message.success('Campaign reactivated');
      await loadCampaigns();
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to reactivate campaign'));
    }
  };

  const openCampaignReview = (campaign: ServiceCampaign) => {
    setCampaignReviewTarget(campaign);
    setCampaignReviewNotes('');
    setCampaignReviewModalOpen(true);
  };

  const submitCampaignReview = async (decision: 'APPROVE' | 'REJECT') => {
    if (!campaignReviewTarget) return;
    setCampaignReviewSubmitting(true);
    try {
      await api.patch(`/service-campaigns/${campaignReviewTarget.id}/review`, {
        decision,
        approvalNotes: campaignReviewNotes || undefined
      });
      message.success(`Campaign ${decision === 'APPROVE' ? 'approved' : 'rejected'}`);
      setCampaignReviewModalOpen(false);
      setCampaignReviewTarget(null);
      await loadCampaigns();
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to submit review'));
    } finally {
      setCampaignReviewSubmitting(false);
    }
  };

  const openCampaignCopy = (campaign: ServiceCampaign) => {
    setCampaignCopyTarget(campaign);
    setCampaignCopyShopId('');
    setCampaignCopyModalOpen(true);
  };

  const submitCampaignCopy = async () => {
    if (!campaignCopyTarget || !campaignCopyShopId) {
      message.error('Select a target shop');
      return;
    }
    setCampaignCopySubmitting(true);
    try {
      await api.post(`/service-campaigns/${campaignCopyTarget.id}/copy`, {
        targetShopId: campaignCopyShopId
      });
      message.success('Campaign copied — awaiting admin approval in target shop');
      setCampaignCopyModalOpen(false);
      setCampaignCopyTarget(null);
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to copy campaign'));
    } finally {
      setCampaignCopySubmitting(false);
    }
  };

  const deleteCampaign = async (campaign: ServiceCampaign) => {
    try {
      await api.delete(`/service-campaigns/${campaign.id}`);
      message.success('Campaign deleted');
      await loadCampaigns();
    } catch (error: unknown) {
      message.error(getApiErrorMessage(error, 'Failed to delete campaign'));
    }
  };

  const closeBillingReviewModal = () => {
    if (billingJobId) {
      return;
    }
    setBillingReviewJob(null);
    setBillingReviewConfirmed(false);
    setBillingReviewPaymentMethod(null);
  };

  const canGenerateNillBill = (job?: Job | null) =>
    Boolean(
      job &&
        job.status === 'WAITING_BILL' &&
        !job.sale &&
        getIssuedLineCount(job) === 0 &&
        !hasOutstandingPartsDeskLines(job)
    );

  const openNillInvoiceModal = (job: Job) => {
    if (hasOutstandingPartsDeskLines(job)) {
      message.error('Resolve all Parts Desk requests/returns before generating Nill Bill.');
      return;
    }
    setNillInvoiceJob(job);
    setNillInvoiceReason('');
    setNillInvoiceConfirmed(false);
  };

  const closeNillInvoiceModal = () => {
    if (nillInvoiceSubmitting) {
      return;
    }
    setNillInvoiceJob(null);
    setNillInvoiceReason('');
    setNillInvoiceConfirmed(false);
  };

  const generateNillInvoiceForJob = async () => {
    if (!nillInvoiceJob) {
      return;
    }

    if (hasOutstandingPartsDeskLines(nillInvoiceJob)) {
      message.error('Resolve all Parts Desk requests/returns before generating Nill Bill.');
      return;
    }

    if (!nillInvoiceConfirmed) {
      message.error('Please confirm that nothing was done before generating Nill bill.');
      return;
    }

    const printWindow = createPrintWindow();
    if (!printWindow) {
      return;
    }

    setNillInvoiceSubmitting(true);
    try {
      const response = await api.post(`/services/jobs/${nillInvoiceJob.id}/generate-nill-invoice`, {
        confirmNoWorkDone: true,
        reason: nillInvoiceReason.trim() || undefined
      });

      const saleId = response.data?.id as string | undefined;
      if (!saleId) {
        throw new Error('Nill invoice id not returned');
      }

      showServicePageSuccess(`Nill bill saved for ${nillInvoiceJob.jobNo}`);
      setNillInvoiceJob(null);
      setNillInvoiceReason('');
      setNillInvoiceConfirmed(false);
      await load();
      if (response.data?.fbrPosStatus === 'FAILED') {
        message.warning(
          response.data?.fbrPosError?.trim()
            ? `Nill bill saved, but FBR POS sync failed. ${response.data.fbrPosError}`
            : 'Nill bill saved, but FBR POS sync failed. Retry before using the final FBR bill.'
        );
        try {
          printWindow.close();
        } catch {
          // ignore
        }
      } else if (response.data?.fbrPosStatus === 'PENDING') {
        message.warning('Nill bill saved, but FBR POS sync is still pending. Retry before using the final FBR bill.');
        try {
          printWindow.close();
        } catch {
          // ignore
        }
      } else {
        await openPrintDocument(`/sales/${saleId}/print`, printWindow);
      }
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to save/print Nill bill');
      try {
        printWindow.close();
      } catch {
        // ignore
      }
    } finally {
      setNillInvoiceSubmitting(false);
    }
  };

  const finalizeSaveAndPrintBillForJob = async (job: Job) => {
    if (hasOutstandingPartsDeskLines(job)) {
      message.error('Resolve all Parts Desk requests/returns before Save Bill & Print.');
      return false;
    }

    const issuedLineCount = getIssuedLineCount(job);
    if (issuedLineCount !== null && issuedLineCount < 1) {
      message.warning(`${job.jobNo} has no issued part/service lines. Use Nill Bill if nothing was done.`);
      openNillInvoiceModal(job);
      return false;
    }

    const reviewRows = getBillingReviewRows(job);
    const reviewGrandTotal = reviewRows.reduce((sum, row) => sum + row.lineTotal, 0);
    if (reviewGrandTotal > 0 && !billingReviewPaymentMethod) {
      message.error('Please select Cash, Card, or Online Transfer before saving the bill.');
      return false;
    }

    const printWindow = createPrintWindow();
    if (!printWindow) {
      return;
    }

    setBillingJobId(job.id);
    try {
      const response = await api.post(`/services/jobs/${job.id}/generate-invoice`, {
        paymentMethod: reviewGrandTotal > 0 ? billingReviewPaymentMethod : undefined,
        campaignId: billingCampaignId ?? undefined
      });
      const saleId = response.data?.id as string | undefined;
      if (!saleId) {
        throw new Error('Invoice id not returned');
      }
      showServicePageSuccess('Bill saved successfully');
      await load();
      if (response.data?.fbrPosStatus === 'FAILED') {
        message.warning(
          response.data?.fbrPosError?.trim()
            ? `Bill saved, but FBR POS sync failed. ${response.data.fbrPosError}`
            : 'Bill saved, but FBR POS sync failed. Retry before using the final FBR bill.'
        );
        try {
          printWindow.close();
        } catch {
          // ignore
        }
      } else if (response.data?.fbrPosStatus === 'PENDING') {
        message.warning('Bill saved, but FBR POS sync is still pending. Retry before using the final FBR bill.');
        try {
          printWindow.close();
        } catch {
          // ignore
        }
      } else {
        await openPrintDocument(`/sales/${saleId}/print`, printWindow);
      }
      return true;
    } catch (error: unknown) {
      const errorMessage = getApiErrorMessage(error, 'Failed to save/print bill');
      if (errorMessage.toLowerCase().includes('no issued part/service lines')) {
        showServicePageWarning(`${job.jobNo} has no issued lines. Use Nill Bill if nothing was done.`);
        openNillInvoiceModal(job);
        try {
          printWindow.close();
        } catch {
          // ignore
        }
        return false;
      }
      showServicePageError(error, 'Failed to save/print bill');
      const escapedMessage = String(errorMessage)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
      message.error(errorMessage);
      try {
        printWindow.document.open();
        printWindow.document.write(`
          <html>
            <head><title>Billing Failed</title></head>
            <body style="font-family: Arial, sans-serif; padding: 20px;">
              <h3 style="margin: 0 0 8px 0; color: #cf1322;">Save & Print Bill failed</h3>
              <p style="margin: 0;">${escapedMessage}</p>
            </body>
          </html>
        `);
        printWindow.document.close();
      } catch {
        // ignore fallback rendering errors
      }
      return false;
    } finally {
      setBillingJobId(null);
    }
  };

  const saveAndPrintBillForJob = async (job: Job) => {
    if (!canManagePartsDesk) {
      message.warning('Save Bill & Print is available only to Parts Desk users.');
      return;
    }

    if (hasOutstandingPartsDeskLines(job)) {
      message.error('Resolve all Parts Desk requests/returns before Save Bill & Print.');
      return;
    }

    const issuedLineCount = getIssuedLineCount(job);
    if (issuedLineCount !== null && issuedLineCount < 1) {
      message.warning(`${job.jobNo} has no issued part/service lines. Use Nill Bill if nothing was done.`);
      openNillInvoiceModal(job);
      return;
    }
    openBillingReviewModal(job);
  };

  const confirmSaveAndPrintBill = async () => {
    if (!billingReviewJob) {
      return;
    }
    if (!billingReviewConfirmed) {
      message.error('Please confirm that the parts and work done are correct before billing.');
      return;
    }
    const completed = await finalizeSaveAndPrintBillForJob(billingReviewJob);
    if (completed) {
      setBillingReviewJob(null);
      setBillingReviewConfirmed(false);
      setBillingReviewPaymentMethod(null);
      setBillingCampaignId(null);
    }
  };

  const giveRequestedPartFromDesk = async (row: PartsDeskQueueRow) => {
    setPartsDeskActionItemId(row.itemId);
    try {
      await api.post(`/services/jobs/${row.jobId}/items/${row.itemId}/give`);
      showServicePageSuccess(`${row.partCode} given to ${row.jobNo}`);
      await load();
    } catch (error) {
      showServicePageError(error, 'Failed to give requested part');
    } finally {
      setPartsDeskActionItemId(null);
    }
  };

  const confirmReturnedPartFromDesk = async (row: PartsDeskQueueRow) => {
    setPartsDeskActionItemId(row.itemId);
    try {
      await api.post(`/services/jobs/${row.jobId}/items/${row.itemId}/confirm-return`);
      showServicePageSuccess(`${row.partCode} return verified for ${row.jobNo}`);
      await load();
    } catch (error) {
      showServicePageError(error, 'Failed to verify returned part');
    } finally {
      setPartsDeskActionItemId(null);
    }
  };

  const transferJobToInspection = async (job: Job) => {
    setInspectionTransferJobId(job.id);
    try {
      await api.post(`/services/jobs/${job.id}/transfer-inspection`);
      showServicePageSuccess(`${job.jobNo} moved to inspection and platform released`);
      triggerInspectionAnimation(job.id);
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to transfer job to inspection');
    } finally {
      setInspectionTransferJobId(null);
    }
  };

  const transferActivePlatformJobToInspection = async () => {
    if (!detailedPlatformJob) {
      return;
    }
    await transferJobToInspection(detailedPlatformJob);
  };

  const returnJobToPreviousPlatform = async (job: Job) => {
    try {
      await api.post(`/services/jobs/${job.id}/return-previous-platform`);
      showServicePageSuccess(`${job.jobNo} returned to its previous working platform`);
      await load();
    } catch (error) {
      showServicePageError(error, 'Failed to return bike to previous platform');
    }
  };

  const markInspectionDone = async (job: Job) => {
    setInspectionDoneJobId(job.id);
    try {
      await api.post(`/services/jobs/${job.id}/complete-inspection`);
      showServicePageSuccess(`${job.jobNo} moved to waiting bill`);
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to complete inspection');
    } finally {
      setInspectionDoneJobId(null);
    }
  };

  const searchInvoices = async (options?: {
    q?: string;
    invoiceNo?: string;
    status?: InvoiceStatusFilter;
  }) => {
    if (!selectedShopId) {
      return;
    }

    const q = options?.q ?? invoiceFinderQuery;
    const invoiceNo = options?.invoiceNo ?? invoiceFinderInvoiceNo;
    const status = options?.status ?? invoiceFinderStatus;

    setInvoiceFinderLoading(true);
    try {
      setInvoiceFinderFeedback(null);
      const response = await api.get('/sales', {
        params: {
          shopId: selectedShopId,
          q: q.trim() || undefined,
          invoiceNo: invoiceNo.trim() || undefined,
          status: status === 'ALL' ? undefined : status,
          limit: 250
        }
      });
      setInvoiceFinderRows(response.data);
      if (options) {
        setInvoiceReturnFeedback(null);
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load invoices');
      setInvoiceFinderFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setInvoiceFinderLoading(false);
    }
  };

  const openInvoiceView = useCallback(async (saleId: string) => {
    setInvoiceViewOpen(true);
    setInvoiceViewLoading(true);
    setInvoiceViewFeedback(null);
    try {
      const response = await api.get<InvoiceViewDetail>(`/sales/${saleId}`);
      setInvoiceViewTarget(response.data);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load invoice details');
      setInvoiceViewFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setInvoiceViewLoading(false);
    }
  }, []);

  const openInvoiceFinder = () => {
    setInvoiceFinderQuery('');
    setInvoiceFinderInvoiceNo('');
    setInvoiceFinderStatus('ALL');
    setInvoiceFinderFeedback(null);
    setInvoiceReturnFeedback(null);
    setInvoiceFinderOpen(true);
    void searchInvoices({
      q: '',
      invoiceNo: '',
      status: 'ALL'
    });
  };

  const closeInvoiceFinder = () => {
    if (invoiceFinderLoading || invoiceReturnSubmitting) {
      return;
    }
    setInvoiceFinderOpen(false);
    setInvoiceFinderRows([]);
    setInvoiceFinderQuery('');
    setInvoiceFinderInvoiceNo('');
    setInvoiceFinderStatus('ALL');
    setInvoiceFinderFeedback(null);
    setInvoiceReturnFeedback(null);
    setInvoiceReturnTarget(null);
    setInvoiceReturnReason('');
    setInvoiceReturnQtyByItemId({});
  };

  const submitInvoiceReturn = async () => {
    if (!invoiceReturnTarget) {
      return;
    }

    const reason = invoiceReturnReason.trim();
    if (reason.length < 5) {
      const detail = 'Return reason is required (minimum 5 characters)';
      setInvoiceReturnFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    const selectedItems = (invoiceReturnTarget.items ?? [])
      .map((item) => ({
        saleItemId: item.id,
        quantity: Number(invoiceReturnQtyByItemId[item.id] ?? 0)
      }))
      .filter((item) => item.quantity > 0);

    if (selectedItems.length === 0) {
      const detail = 'Select at least one bill item and enter a return qty';
      setInvoiceReturnFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setInvoiceReturnSubmitting(true);
    try {
      setInvoiceReturnFeedback(null);
      await api.post(`/sales/${invoiceReturnTarget.id}/return`, {
        reason,
        items: selectedItems
      });
      message.success(`Return approval requested for ${invoiceReturnTarget.invoiceNo}`);
      setInvoiceFinderFeedback({
        type: 'success',
        message: `Return approval requested for ${invoiceReturnTarget.invoiceNo}.`
      });
      setInvoiceReturnTarget(null);
      setInvoiceReturnReason('');
      setInvoiceReturnQtyByItemId({});
      await searchInvoices();
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to request invoice return');
      setInvoiceReturnFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setInvoiceReturnSubmitting(false);
    }
  };

  const openQueueJobDetails = (jobId: string) => {
    setSelectedQueueJobId(jobId);
    setQueueJobDetailsOpen(true);
  };

  useEffect(() => {
    const nextJobId = new URLSearchParams(location.search).get('jobId');
    setRouteSearchJobId((current) => (current === nextJobId ? current : nextJobId));
  }, [location.search]);

  useEffect(() => {
    if (!routeSearchJobId) {
      return;
    }
    if (!jobsById.has(routeSearchJobId)) {
      return;
    }
    if (selectedQueueJobId === routeSearchJobId && queueJobDetailsOpen) {
      return;
    }
    openQueueJobDetails(routeSearchJobId);
  }, [jobsById, queueJobDetailsOpen, routeSearchJobId, selectedQueueJobId]);

  // ── Parts Desk Quick Sale ────────────────────────────────────────────────
  const pdAddPart = () => {
    pdQuickSalePartForm.validateFields().then((vals) => {
      const part = parts.find((p) => p.id === vals.partId);
      setPdQuickSaleItems((prev) => [
        ...prev,
        {
          itemType: 'PART' as const,
          partId: vals.partId,
          description: part?.name ?? vals.partId,
          quantity: Number(vals.quantity ?? 1),
          unitPrice: Number(vals.unitPrice ?? part?.salePrice ?? 0),
          discount: Number(vals.discount ?? 0)
        }
      ]);
      pdQuickSalePartForm.resetFields();
      setPdQuickSelectedPartId(null);
    }).catch(() => {/* validation error */});
  };

  const pdAddLabour = () => {
    pdQuickSaleLabourForm.validateFields().then((vals) => {
      setPdQuickSaleItems((prev) => [
        ...prev,
        {
          itemType: 'LABOUR' as const,
          description: String(vals.labourDescription ?? ''),
          quantity: Number(vals.labourQty ?? 1),
          unitPrice: Number(vals.labourUnitPrice ?? 0),
          discount: Number(vals.labourDiscount ?? 0)
        }
      ]);
      pdQuickSaleLabourForm.resetFields();
    }).catch(() => {/* validation error */});
  };

  const pdSubmitQuickSale = async (values: { customerId?: string; paidTotal?: number; discountTotal?: number; taxTotal?: number }) => {
    if (!selectedShopId || pdQuickSaleItems.length === 0) {
      message.error('Add at least one item');
      return;
    }
    setPdQuickSaleSubmitting(true);
    try {
      const res = await api.post<{
        id: string;
        invoiceNo: string;
        fbrPosStatus?: 'NOT_CONFIGURED' | 'NOT_REQUIRED' | 'PENDING' | 'SYNCED' | 'FAILED';
        fbrPosError?: string | null;
      }>('/sales', {
        shopId: selectedShopId,
        customerId: values.customerId,
        invoiceType: 'QUICK',
        pricingMode: 'RETAIL',
        discountTotal: values.discountTotal || 0,
        taxTotal: values.taxTotal || 0,
        paidTotal: values.paidTotal,
        items: pdQuickSaleItems.map(({ itemType: _t, ...rest }) => rest)
      });
      message.success(`Invoice ${res.data.invoiceNo} created`);
      setPdQuickSaleItems([]);
      pdQuickSaleForm.resetFields();
      pdQuickSalePartForm.resetFields();
      pdQuickSaleLabourForm.resetFields();
      setPdQuickSaleOpen(false);
      if (res.data?.fbrPosStatus === 'FAILED') {
        message.warning(
          res.data?.fbrPosError?.trim()
            ? `Invoice ${res.data.invoiceNo} saved, but FBR POS sync failed. ${res.data.fbrPosError}`
            : `Invoice ${res.data.invoiceNo} saved, but FBR POS sync failed. Retry before using the final FBR bill.`
        );
      } else if (res.data?.fbrPosStatus === 'PENDING') {
        message.warning(`Invoice ${res.data.invoiceNo} saved, but FBR POS sync is still pending.`);
      } else {
        void openPrintDocument(`/sales/${res.data.id}/print`);
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to create sale'));
    } finally {
      setPdQuickSaleSubmitting(false);
    }
  };

  const openPartsDeskBillingQueue = useCallback(
    (options?: { closeQueueDetails?: boolean; closePlatformDetails?: boolean }) => {
      if (options?.closeQueueDetails) {
        setQueueJobDetailsOpen(false);
        setSelectedQueueJobId(null);
      }
      if (options?.closePlatformDetails) {
        setPlatformDetailsOpen(false);
        setSelectedPlatformForDetails(null);
      }
      setActiveServiceTab('parts-desk');
    },
    []
  );

  const renderPartsDeskBillingHandoffButton = (job: Job, size: 'small' | 'middle' | 'large' = 'small') =>
    canManagePartsDesk && !job.sale && job.status === 'WAITING_BILL' ? (
      <Button size={size} onClick={() => openPartsDeskBillingQueue()}>
        Open Parts Desk
      </Button>
    ) : null;

  const buildServiceJobPrintMenuItems = (job: Job): MenuProps['items'] => {
    const items: NonNullable<MenuProps['items']> = [
      {
        key: 'job-card',
        label: 'Print Job Card'
      }
    ];

    if (job.sale?.id) {
      items.push({
        key: 'bill',
        label: `Print Bill (${job.sale.invoiceNo})`
      });
    } else {
      items.push({
        key: 'bill-pending',
        label: 'Print Bill (after billing)',
        disabled: true
      });
    }

    return items;
  };

  const handleServiceJobPrintMenuClick = (job: Job, key: string) => {
    if (key === 'job-card') {
      void openPrintDocument(`/services/jobs/${job.id}/print`);
      return;
    }

    if (key === 'bill' && job.sale?.id) {
      void openPrintDocument(`/sales/${job.sale.id}/print`);
    }
  };

  const assignJobToPlatform = async (jobId: string, platformId: string) => {
    await api.patch(`/services/jobs/${jobId}/assign-platform`, { platformId });
  };

  const openPlatformMechanicModal = (platform: Platform) => {
    if (mechanics.length === 0) {
      showServicePageWarning('No active mechanics found for this shop. Add or activate mechanics in HR first.');
      return;
    }

    setSelectedPlatformForMechanic(platform);
    setPlatformMechanicId(platform.assignedEmployeeId ?? '');
    setPlatformMechanicModalOpen(true);
  };

  const closePlatformMechanicModal = () => {
    if (platformMechanicSubmitting) return;
    setPlatformMechanicModalOpen(false);
    setSelectedPlatformForMechanic(null);
    setPlatformMechanicId('');
  };

  const assignMechanicToSelectedPlatform = async () => {
    if (!selectedPlatformForMechanic) {
      return;
    }

    if (!platformMechanicId) {
      showServicePageWarning('Select a mechanic for this platform.');
      return;
    }

    setPlatformMechanicSubmitting(true);
    try {
      await api.patch(`/services/platforms/${selectedPlatformForMechanic.id}/assign`, {
        employeeId: platformMechanicId
      });
      showServicePageSuccess(`Mechanic assigned to ${selectedPlatformMechanicTitle}.`);
      setPlatformMechanicModalOpen(false);
      setSelectedPlatformForMechanic(null);
      setPlatformMechanicId('');
      await load();
    } catch (error) {
      showServicePageError(error, 'Failed to assign mechanic to platform');
    } finally {
      setPlatformMechanicSubmitting(false);
    }
  };

  const triggerAssignedAnimation = (jobId?: string | null) => {
    if (!jobId) {
      return;
    }

    setAssignedAnimationJobId(jobId);
    if (assignedAnimationTimerRef.current) {
      window.clearTimeout(assignedAnimationTimerRef.current);
    }
    assignedAnimationTimerRef.current = window.setTimeout(() => {
      setAssignedAnimationJobId((current) => (current === jobId ? null : current));
      assignedAnimationTimerRef.current = null;
    }, 2600);
  };

  const triggerInspectionAnimation = (jobId?: string | null) => {
    if (!jobId) {
      return;
    }

    setInspectionAnimationJobId(jobId);
    if (inspectionAnimationTimerRef.current) {
      window.clearTimeout(inspectionAnimationTimerRef.current);
    }
    inspectionAnimationTimerRef.current = window.setTimeout(() => {
      setInspectionAnimationJobId((current) => (current === jobId ? null : current));
      inspectionAnimationTimerRef.current = null;
    }, 2600);
  };

  const clearDragState = () => {
    setDragPayload(null);
    setDragOverPlatformId(null);
    setInspectionDropActive(false);
  };

  const beginDragUnassignedJob = (job: Job) => {
    setDragPayload({ kind: 'UNASSIGNED_JOB', jobId: job.id });
  };

  const beginDragPlatformJob = (platform: Platform) => {
    if (!platform.activeJob) {
      return;
    }
    setDragPayload({
      kind: 'PLATFORM_JOB',
      jobId: platform.activeJob.id,
      platformId: platform.id
    });
  };

  const canDropOnPlatform = (platform: Platform) =>
    dragPayload?.kind === 'UNASSIGNED_JOB' &&
    platform.status === 'AVAILABLE' &&
    platform.isFree &&
    Boolean(platform.assignedEmployeeId);

  const onPlatformDragOver = (event: DragEvent, platform: Platform) => {
    if (!canDropOnPlatform(platform)) {
      return;
    }
    event.preventDefault();
    setDragOverPlatformId(platform.id);
  };

  const onPlatformDrop = async (event: DragEvent, platform: Platform) => {
    event.preventDefault();
    if (!dragPayload || dragPayload.kind !== 'UNASSIGNED_JOB') {
      clearDragState();
      return;
    }

    if (!canDropOnPlatform(platform)) {
      clearDragState();
      return;
    }

    setDragDropSubmitting(true);
    try {
      await assignJobToPlatform(dragPayload.jobId, platform.id);
      const job = jobsById.get(dragPayload.jobId);
      showServicePageSuccess(`Job card ${job?.jobNo ?? ''} assigned to ${platform.name}`.trim());
      triggerAssignedAnimation(dragPayload.jobId);
      await load();
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to assign job card by drag & drop');
    } finally {
      setDragDropSubmitting(false);
      clearDragState();
    }
  };

  const onInspectionDragOver = (event: DragEvent) => {
    if (dragPayload?.kind !== 'PLATFORM_JOB') {
      return;
    }
    event.preventDefault();
    setInspectionDropActive(true);
  };

  const onInspectionDrop = async (event: DragEvent) => {
    event.preventDefault();
    if (!dragPayload || dragPayload.kind !== 'PLATFORM_JOB') {
      clearDragState();
      return;
    }

    const job = jobsById.get(dragPayload.jobId);
    if (!job || job.status !== 'IN_PROGRESS') {
      clearDragState();
      return;
    }

    setDragDropSubmitting(true);
    try {
      await transferJobToInspection(job);
    } finally {
      setDragDropSubmitting(false);
      clearDragState();
    }
  };

  const partsDeskTabContent = canManagePartsDesk ? (
    <Suspense
      fallback={
        <Card title="Parts Desk">
          <Typography.Text type="secondary">Loading parts desk workspace...</Typography.Text>
        </Card>
      }
    >
      <LazyServicePartsDeskTab
        attendanceGateBlocksOperations={attendanceGateBlocksOperations}
        attendanceGate={attendanceGate}
        attendanceGateMessage={attendanceGateMessage}
        onResolveAttendanceGate={openAttendanceDesk}
        servicePlatformManagedByParts={servicePlatformManagedByParts}
        partsDeskRequestedRows={partsDeskRequestedRows}
        partsDeskReturnRows={partsDeskReturnRows}
        partsDeskGivenRows={partsDeskGivenRows}
        partsDeskGivenSummaryRows={partsDeskGivenSummaryRows}
        partsDeskBillingJobs={partsDeskBillingJobs}
        partsDeskBillingOverdueCount={partsDeskBillingOverdueCount}
        setPdQuickSaleItems={setPdQuickSaleItems}
        pdQuickSaleForm={pdQuickSaleForm}
        pdQuickSalePartForm={pdQuickSalePartForm}
        pdQuickSaleLabourForm={pdQuickSaleLabourForm}
        setPdQuickSelectedPartId={setPdQuickSelectedPartId}
        setPdQuickSaleOpen={setPdQuickSaleOpen}
        openQueueJobDetails={openQueueJobDetails}
        partsDeskActionItemId={partsDeskActionItemId}
        giveRequestedPartFromDesk={giveRequestedPartFromDesk}
        confirmReturnedPartFromDesk={confirmReturnedPartFromDesk}
        partsDeskGivenSearch={partsDeskGivenSearch}
        setPartsDeskGivenSearch={setPartsDeskGivenSearch}
        setPartsDeskGivenSummaryTarget={setPartsDeskGivenSummaryTarget}
        getServiceVehiclePrimaryIdentity={getServiceVehiclePrimaryIdentity}
        getServiceVehicleSecondaryIdentity={getServiceVehicleSecondaryIdentity}
        formatElapsedFrom={formatElapsedFrom}
        overtimeLimitMinutes={overtimeLimitMinutes}
        hasOutstandingPartsDeskLines={hasOutstandingPartsDeskLines}
        billingJobId={billingJobId}
        saveAndPrintBillForJob={saveAndPrintBillForJob}
        canGenerateNillBill={canGenerateNillBill}
        openNillInvoiceModal={openNillInvoiceModal}
        showServicePageError={showServicePageError}
      />
    </Suspense>
  ) : null;

  const croDeskContent = isCroDeskOnly ? (
    <Row gutter={16}>
      <Col xs={24} lg={10}>
        <Card title="CRO Job Card Desk">
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="CRO access"
              description="CRO only creates job cards here. Platform movement, inspection, parts issue, and billing stay with the operating desk."
            />
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Open Job Cards">{jobs.length}</Descriptions.Item>
              <Descriptions.Item label="Inspection Queue">{inspectionJobs.length}</Descriptions.Item>
              <Descriptions.Item label="Waiting Bill">{partsDeskBillingJobs.length}</Descriptions.Item>
            </Descriptions>
            <Button type="primary" size="large" block onClick={openQuickJobCardDesk}>
              + New Job Card
            </Button>
          </Space>
        </Card>
      </Col>
      <Col xs={24} lg={14}>
        <Card title="Current Service Desk Status">
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              Create the job card here, then let the service operating desk take over platform assignment and the rest of the workflow.
            </Typography.Paragraph>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Shop">{selectedShop?.name ?? 'N/A'}</Descriptions.Item>
              <Descriptions.Item label="Available Platforms">{availablePlatforms.length}</Descriptions.Item>
              <Descriptions.Item label="In Use Platforms">{inUsePlatforms.length}</Descriptions.Item>
            </Descriptions>
          </Space>
        </Card>
      </Col>
    </Row>
  ) : null;

  // These booking/job-operation helpers remain dormant while the main floor uses
  // the recovered Platform Screens workspace instead of the older tab lanes.
  void bookingCreateError;
  void jobIssueSubmitting;
  void isServiceStaffOnly;
  void filteredBookings;
  void filteredJobs;
  void needsPartFormWarrantyVerificationInputs;
  void partFormWarrantyUnsupported;
  void selectedJobIssuePart;
  void selectedJobIssueSupportsWarranty;
  void needsJobIssueWarrantyVerificationInputs;
  void customerOptions;
  void bookingWithoutJobOptions;
  void startServiceJobOptions;
  void platformOptions;
  void mechanicOptions;
  void editableJobOptions;
  void availablePlatformOptions;
  void partFormPartOptions;
  void createJobCard;
  void submitBooking;
  void handleJobCardValuesChange;
  void generateJobCardFromBooking;
  void startService;
  void submitCombinedJobIssue;

  return (
    <>
      {activeServiceTab !== 'bookings' ? (
        <>
          <Form form={bookingForm} layout="vertical" />
          <Form form={jobCardForm} layout="vertical" />
        </>
      ) : null}

      {activeServiceTab !== 'platforms' ? (
        <>
          <Form form={startForm} layout="vertical" />
          <Form form={jobIssueForm} layout="vertical">
            <Form.Item name="jobId" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="itemKey" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="warrantySelected" hidden valuePropName="checked">
              <Checkbox />
            </Form.Item>
          </Form>
          <Form form={partForm} layout="vertical">
            <Form.Item name="jobId" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="partId" hidden>
              <Input />
            </Form.Item>
            <Form.Item name="warrantySelected" hidden valuePropName="checked">
              <Checkbox />
            </Form.Item>
          </Form>
          <Form form={laborForm} layout="vertical" />
          <Form form={statusForm} layout="inline" />
        </>
      ) : null}

      {!platformDetailsOpen ? (
        <Form form={platformIssueForm} layout="vertical">
          <Form.Item name="itemKey" hidden>
            <Input />
          </Form.Item>
          <Form.Item name="warrantySelected" hidden valuePropName="checked">
            <Checkbox />
          </Form.Item>
        </Form>
      ) : null}

      {!platformJobModalOpen ? <Form form={platformJobForm} layout="vertical" /> : null}
      {!quickJobModalOpen ? <Form form={quickJobCardForm} layout="vertical" /> : null}
      {!itemEditModalOpen ? <Form form={itemEditForm} layout="vertical" preserve={false} /> : null}
      {!campaignModalOpen ? <Form form={campaignForm} layout="vertical" preserve={false} /> : null}
      {!pdQuickSaleOpen ? (
        <>
          <Form form={pdQuickSaleForm} layout="vertical" />
          <Form form={pdQuickSalePartForm} layout="vertical" />
          <Form form={pdQuickSaleLabourForm} layout="vertical" />
        </>
      ) : null}

      <div
        className="services-page-workbench-header"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}
      >
        <div>
          <Typography.Title level={3}>
            {isPartsDeskOnly
              ? 'Service Parts Desk'
              : isCroDeskOnly
                ? 'Service CRO Desk'
                : servicePlatformManagedByParts
                  ? 'Service Platform & Parts Control'
                : 'Service, Job Cards & Platform Management'}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: -8 }}>
            {isPartsDeskOnly
              ? 'Parts Desk receives part requests from platforms, gives stock, verifies returns, and controls final billing.'
              : isCroDeskOnly
                ? 'CRO is limited to creating job cards. Platform movement, parts issue, and billing stay with the operating desk.'
                : servicePlatformManagedByParts
                  ? 'This shop runs in Parts-managed platform mode. Parts staff can issue parts directly on the platform screen, bill there, and skip separate give/return verification.'
                : 'Workflow: create job card, assign platform, move to inspection, mark inspection done/waiting bill, then hand off to Parts Desk for billing and collection.'}
          </Typography.Paragraph>
        </div>
        <Space wrap>
          {attendanceGateBlocksOperations ? (
            <Button type="primary" onClick={openAttendanceDesk}>
              Open Attendance & Submit
            </Button>
          ) : null}
          {serviceEnabledForShop && canCreateServiceJobCard ? (
            <Button type="primary" onClick={openQuickJobCardDesk} disabled={attendanceGateBlocksOperations}>
              New Job Card
            </Button>
          ) : null}
          {serviceEnabledForShop && canManageDailyServiceSheet ? (
            <Button onClick={() => setDailySheetOpen(true)}>Daily Service Sheet</Button>
          ) : null}
          {serviceEnabledForShop && canManageServiceWorkflow ? (
            <Button onClick={() => setServiceTypeSetupOpen(true)}>Open Service Type Setup</Button>
          ) : null}
          {!isCroDeskOnly ? <Button onClick={() => openInvoiceFinder()}>Search & Print Old Invoices</Button> : null}
        </Space>
      </div>

      {!serviceEnabledForShop ? (
        <Alert
          type="warning"
          showIcon
          message="Services are disabled for this selected shop"
          description="Switch to a service-enabled shop (GHS or GHC) from the top selector to manage job cards and platforms."
          style={{ marginBottom: 16 }}
        />
      ) : null}

      {attendanceGateBlocksOperations ? (
        <div className="service-attendance-lock-strip" role="status">
          <div>
            <strong>{attendanceGate?.blockingTitle || 'Attendance must be submitted first'}</strong>
            <span>{attendanceGateMessage}</span>
          </div>
          <Button type="primary" onClick={openAttendanceDesk}>
            Open Attendance & Submit
          </Button>
        </div>
      ) : null}

      {pageFeedback ? (
        <Alert
          type={pageFeedback.type}
          showIcon
          closable
          message={pageFeedback.message}
          onClose={() => setPageFeedback(null)}
          style={{ marginBottom: 16 }}
        />
      ) : null}

      {serviceTypeSetupOpen ? (
        <Suspense
          fallback={
            <Modal
              open
              title="Service Type Setup"
              footer={null}
              onCancel={() => setServiceTypeSetupOpen(false)}
              width={920}
              className="services-type-modal"
            >
              <Typography.Text type="secondary">Loading service type setup...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceTypeSetupModal
            open={serviceTypeSetupOpen}
            form={typeForm}
            onCancel={() => setServiceTypeSetupOpen(false)}
            onSubmit={async (values) => {
              try {
                await api.post('/services/types', { ...values, shopId: selectedShopId });
                showServicePageSuccess('Service type created');
                typeForm.resetFields();
                setServiceTypeSetupOpen(false);
                await load();
              } catch (error: unknown) {
                showServicePageError(error, 'Failed to create service type');
              }
            }}
          />
        </Suspense>
      ) : null}

      {!serviceTypeSetupOpen ? <Form form={typeForm} layout="vertical" preserve={false} /> : null}

      {serviceEnabledForShop && selectedShop && dailySheetOpen ? (
        <Suspense fallback={null}>
          <LazyServiceDailySheetDrawer
            open={dailySheetOpen}
            onClose={() => setDailySheetOpen(false)}
            shopId={selectedShopId}
            shopName={selectedShop.name}
          />
        </Suspense>
      ) : null}

      {invoiceFinderOpen || invoiceReturnTarget ? (
        <Suspense
          fallback={
            <Modal open title="Invoice Finder (Old Bills)" footer={null} onCancel={closeInvoiceFinder} destroyOnHidden>
              <Typography.Text type="secondary">Loading invoice tools...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceInvoiceFinderModal
            open={invoiceFinderOpen}
            rows={invoiceFinderRows}
            loading={invoiceFinderLoading}
            query={invoiceFinderQuery}
            invoiceNo={invoiceFinderInvoiceNo}
            status={invoiceFinderStatus}
            feedback={invoiceFinderFeedback}
            canRequestInvoiceReturn={canRequestInvoiceReturn}
            returnTarget={invoiceReturnTarget}
            returnReason={invoiceReturnReason}
            returnQtyByItemId={invoiceReturnQtyByItemId}
            returnSubmitting={invoiceReturnSubmitting}
            returnFeedback={invoiceReturnFeedback}
            onClose={closeInvoiceFinder}
            onQueryChange={setInvoiceFinderQuery}
            onInvoiceNoChange={setInvoiceFinderInvoiceNo}
            onStatusChange={setInvoiceFinderStatus}
            onSearch={() => {
              void searchInvoices();
            }}
            onClear={() => {
              setInvoiceFinderQuery('');
              setInvoiceFinderInvoiceNo('');
              setInvoiceFinderStatus('ALL');
              void searchInvoices({
                q: '',
                invoiceNo: '',
                status: 'ALL'
              });
            }}
            onOpenInvoiceView={(saleId) => {
              void openInvoiceView(saleId);
            }}
            onPrintInvoice={(saleId) => {
              void openPrintDocument(`/sales/${saleId}/print`);
            }}
            onPrintJobCard={(jobId) => {
              void openPrintDocument(`/services/jobs/${jobId}/print`);
            }}
            onOpenReturnRequest={(row) => {
              setInvoiceReturnTarget(row);
              setInvoiceReturnReason('');
              setInvoiceReturnFeedback(null);
              setInvoiceReturnQtyByItemId(
                Object.fromEntries((row.items ?? []).map((item) => [item.id, 0]))
              );
            }}
            onCancelReturnRequest={() => {
              if (invoiceReturnSubmitting) {
                return;
              }
              setInvoiceReturnTarget(null);
              setInvoiceReturnReason('');
              setInvoiceReturnFeedback(null);
              setInvoiceReturnQtyByItemId({});
            }}
            onReturnReasonChange={setInvoiceReturnReason}
            onReturnQtyChange={(itemId, quantity) => {
              setInvoiceReturnQtyByItemId((current) => ({
                ...current,
                [itemId]: quantity
              }));
            }}
            onSubmitReturn={() => {
              void submitInvoiceReturn();
            }}
          />
        </Suspense>
      ) : null}

      {invoiceViewOpen || invoiceViewLoading || invoiceViewTarget ? (
        <Suspense
          fallback={
            <Modal
              open
              title={invoiceViewTarget ? `Invoice View - ${invoiceViewTarget.invoiceNo}` : 'Invoice View'}
              footer={null}
              onCancel={() => {
                setInvoiceViewOpen(false);
                setInvoiceViewTarget(null);
                setInvoiceViewFeedback(null);
              }}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading invoice details...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceInvoiceViewModal
            open={invoiceViewOpen}
            loading={invoiceViewLoading}
            feedback={invoiceViewFeedback}
            invoice={invoiceViewTarget}
            onClose={() => {
              setInvoiceViewOpen(false);
              setInvoiceViewTarget(null);
              setInvoiceViewFeedback(null);
            }}
            onPrint={(invoiceId) => {
              void openPrintDocument(`/sales/${invoiceId}/print`);
            }}
          />
        </Suspense>
      ) : null}

      {queueJobDetailsOpen && detailedQueueJob ? (
        <Suspense
          fallback={
            <Modal open title={`Job Card ${detailedQueueJob.jobNo}`} footer={null} onCancel={() => {
              setQueueJobDetailsOpen(false);
              setSelectedQueueJobId(null);
            }} destroyOnHidden>
              <Typography.Text type="secondary">Loading job details...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceQueueJobDetailsModal
            open={queueJobDetailsOpen}
            job={detailedQueueJob}
            issuedItems={queueJobIssuedItems}
            inShopDuration={formatElapsedFrom(detailedQueueJob.openedAt)}
            previousPlatformLabel={
              detailedQueueJob.previousPlatform
                ? `P-${String(detailedQueueJob.previousPlatform.platformNo).padStart(2, '0')} ${detailedQueueJob.previousPlatform.name}`
                : 'Not Recorded'
            }
            waitingBillDuration={
              detailedQueueJob.inspectionDoneAt
                ? formatElapsedFrom(detailedQueueJob.inspectionDoneAt)
                : detailedQueueJob.status === 'WAITING_BILL'
                  ? formatElapsedFrom(detailedQueueJob.inspectionAt)
                  : 'Not Waiting'
            }
            timeBreakdown={getJobTimeBreakdown(detailedQueueJob)}
            laborTotal={queueJobLaborTotal}
            partsTotal={queueJobPartsTotal}
            grandTotal={queueJobGrandTotal}
            partsIssuedQty={queueJobPartsIssuedQty}
            partsRequestedQty={queueJobPartsRequestedQty}
            partsReturnPendingQty={queueJobPartsReturnPendingQty}
            laborQty={queueJobLaborQty}
            canManagePartsDesk={canManagePartsDesk}
            canEditItems={canEditDetailedQueueItems}
            servicePlatformManagedByParts={servicePlatformManagedByParts}
            isSystemAdmin={isSystemAdmin}
            hasOutstandingPartsDeskLines={hasOutstandingPartsDeskLines(detailedQueueJob)}
            canGenerateNillBill={canGenerateNillBill(detailedQueueJob)}
            moveToInspectionLoading={inspectionTransferJobId === detailedQueueJob.id}
            inspectionDoneLoading={inspectionDoneJobId === detailedQueueJob.id}
            saveBillLoading={billingJobId === detailedQueueJob.id}
            printMenuItems={buildServiceJobPrintMenuItems(detailedQueueJob)}
            onClose={() => {
              setQueueJobDetailsOpen(false);
              setSelectedQueueJobId(null);
            }}
            onPrintMenuClick={(key) => handleServiceJobPrintMenuClick(detailedQueueJob, key)}
            onMoveToInspection={() => {
              void transferJobToInspection(detailedQueueJob);
            }}
            onReturnToPreviousPlatform={() => {
              void returnJobToPreviousPlatform(detailedQueueJob);
            }}
            onInspectionDone={() => {
              void markInspectionDone(detailedQueueJob);
            }}
            onSaveBillAndPrint={() => {
              void saveAndPrintBillForJob(detailedQueueJob);
            }}
            onOpenNillBill={() => openNillInvoiceModal(detailedQueueJob)}
            onOpenPartsDesk={() => openPartsDeskBillingQueue({ closeQueueDetails: true })}
            renderFulfillmentStatus={(row) =>
              row.itemType === 'PART' ? getFulfillmentStatusTag(getPartFulfillmentStatus(row)) : <Tag color="blue">READY</Tag>
            }
            isReturnPendingPartLine={isReturnPendingPartLine}
            onEditItem={(row) => openIssuedItemEditor(detailedQueueJob, row)}
            onDeleteItem={(row) => deleteIssuedItem(detailedQueueJob, row)}
          />
        </Suspense>
      ) : null}

      {serviceEnabledForShop ? (
        isPartsDeskOnly ? (
          partsDeskTabContent
        ) : isCroDeskOnly ? (
          croDeskContent
        ) : (
        <Tabs
          className="services-platform-tabs"
          activeKey={activeServiceTab}
          onChange={setActiveServiceTab}
          destroyOnHidden
          items={[
            {
              key: 'platforms',
              label: 'Platform Screens',
              children: activeServiceTab === 'platforms' ? (
                <Suspense
                  fallback={
                    <>
                      <Form form={startForm} layout="vertical" />
                      <Form form={jobIssueForm} layout="vertical">
                        <Form.Item name="jobId" hidden>
                          <Input />
                        </Form.Item>
                        <Form.Item name="itemKey" hidden>
                          <Input />
                        </Form.Item>
                        <Form.Item name="warrantySelected" hidden valuePropName="checked">
                          <Checkbox />
                        </Form.Item>
                      </Form>
                      <Form form={partForm} layout="vertical">
                        <Form.Item name="jobId" hidden>
                          <Input />
                        </Form.Item>
                        <Form.Item name="partId" hidden>
                          <Input />
                        </Form.Item>
                        <Form.Item name="warrantySelected" hidden valuePropName="checked">
                          <Checkbox />
                        </Form.Item>
                      </Form>
                      <Form form={laborForm} layout="vertical" />
                      <Form form={statusForm} layout="inline" />
                      <Card title="Platform Screens">
                        <Typography.Text type="secondary">Loading platform workspace...</Typography.Text>
                      </Card>
                    </>
                  }
                >
                  <LazyServiceJobOperationsTab
                    attendanceGateBlocksOperations={attendanceGateBlocksOperations}
                    attendanceGateMessage={attendanceGateMessage}
                    onResolveAttendanceGate={openAttendanceDesk}
                    loading={loading}
                    canManagePlatformWorkflow={canManagePlatformWorkflow}
                    servicePlatformManagedByParts={servicePlatformManagedByParts}
                    dragDropSubmitting={dragDropSubmitting}
                    platformQueueSearch={platformQueueSearch}
                    setPlatformQueueSearch={setPlatformQueueSearch}
                    unassignedJobsForPlatform={unassignedJobsForPlatform}
                    openQuickJobCardDesk={openQuickJobCardDesk}
                    openQueueAssignModal={openQueueAssignModal}
                    beginDragUnassignedJob={beginDragUnassignedJob}
                    clearDragState={clearDragState}
                    openQueueJobDetails={openQueueJobDetails}
                    getServiceVehiclePrimaryIdentity={getServiceVehiclePrimaryIdentity}
                    getServiceVehicleSecondaryIdentity={getServiceVehicleSecondaryIdentity}
                    getJobTimeBreakdown={getJobTimeBreakdown}
                    inspectionDropActive={inspectionDropActive}
                    onInspectionDragOver={onInspectionDragOver}
                    setInspectionDropActive={setInspectionDropActive}
                    onInspectionDrop={onInspectionDrop}
                    inspectionQueueSearch={inspectionQueueSearch}
                    setInspectionQueueSearch={setInspectionQueueSearch}
                    inspectionQueue={inspectionQueue}
                    inspectionAnimationJobId={inspectionAnimationJobId}
                    formatElapsedFrom={formatElapsedFrom}
                    renderPartsDeskBillingHandoffButton={renderPartsDeskBillingHandoffButton}
                    isSystemAdmin={isSystemAdmin}
                    returnJobToPreviousPlatform={returnJobToPreviousPlatform}
                    markInspectionDone={markInspectionDone}
                    inspectionDoneJobId={inspectionDoneJobId}
                    platformsSorted={platformsSorted}
                    availablePlatforms={availablePlatforms}
                    inUsePlatforms={inUsePlatforms}
                    maintenancePlatforms={maintenancePlatforms}
                    maxPlatformsForShop={maxPlatformsForShop}
                    overtimeLimitMinutes={overtimeLimitMinutes}
                    setOvertimeLimitMinutes={setOvertimeLimitMinutes}
                    overtimeSaving={overtimeSaving}
                    overtimeLastSyncedAt={overtimeLastSyncedAt}
                    isPlatformOverTime={isPlatformOverTime}
                    canDropOnPlatform={canDropOnPlatform}
                    dragOverPlatformId={dragOverPlatformId}
                    setDragOverPlatformId={setDragOverPlatformId}
                    jobsById={jobsById}
                    assignedAnimationJobId={assignedAnimationJobId}
                    onPlatformDragOver={onPlatformDragOver}
                    beginDragPlatformJob={beginDragPlatformJob}
                    onPlatformDrop={onPlatformDrop}
                    setSelectedPlatformForDetails={setSelectedPlatformForDetails}
                    setPlatformDetailsOpen={setPlatformDetailsOpen}
                    openPlatformJobModal={openPlatformJobModal}
                    openPlatformMechanicModal={openPlatformMechanicModal}
                    canAssignPlatformMechanics={canAssignPlatformMechanics}
                    mechanicCount={mechanics.length}
                    startableJobs={startableJobs}
                    transferJobToInspection={transferJobToInspection}
                    inspectionTransferJobId={inspectionTransferJobId}
                    getMechanicDisplayName={getMechanicDisplayName}
                    load={load}
                  />
                </Suspense>
              ) : null
            },
          ...(canManageServiceWorkflow
            ? [
                {
                  key: 'campaigns',
                  label: 'Campaigns',
                  children: activeServiceTab === 'campaigns' ? (
                    <Suspense
                      fallback={
                        <Card title="Service Campaigns & Discounts">
                          <Typography.Text type="secondary">Loading campaigns workspace...</Typography.Text>
                        </Card>
                      }
                    >
                      <LazyServiceCampaignsTab
                        campaignsLoading={campaignsLoading}
                        campaigns={campaigns}
                        campaignIncludeAll={campaignIncludeAll}
                        onCampaignIncludeAllChange={(checked) => {
                          setCampaignIncludeAll(checked);
                          void loadCampaigns(checked);
                        }}
                        onNewCampaign={() => openCampaignModal()}
                        isSystemAdmin={isSystemAdmin}
                        campaignDiscountLabel={(campaign) => campaignDiscountLabel(campaign as ServiceCampaign)}
                        getCampaignTimingState={(campaign) => getCampaignTimingState(campaign as ServiceCampaign)}
                        onEditCampaign={(campaign) => openCampaignModal(campaign as ServiceCampaign)}
                        onReviewCampaign={(campaign) => openCampaignReview(campaign as ServiceCampaign)}
                        onDeactivateCampaign={(campaign) => {
                          void deactivateCampaign(campaign as ServiceCampaign);
                        }}
                        onReactivateCampaign={(campaign) => {
                          void reactivateCampaign(campaign as ServiceCampaign);
                        }}
                        onCopyCampaign={(campaign) => openCampaignCopy(campaign as ServiceCampaign)}
                        onDeleteCampaign={(campaign) => {
                          void deleteCampaign(campaign as ServiceCampaign);
                        }}
                      />
                    </Suspense>
                  ) : null
                }
              ]
            : []),
          ...(canManagePartsDesk
            ? [
                {
                  key: 'parts-desk',
                  label: 'Parts Desk',
                  children: activeServiceTab === 'parts-desk' ? partsDeskTabContent : null
                }
              ]
            : [])
        ]}
        />
        )
      ) : null}

      {partsDeskGivenSummaryTarget ? (
        <Suspense
          fallback={
            <Modal
              open
              title={`Given But Not Billed - ${partsDeskGivenSummaryTarget.partCode}`}
              width={980}
              footer={null}
              onCancel={() => setPartsDeskGivenSummaryTarget(null)}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading parts desk summary...</Typography.Text>
            </Modal>
          }
        >
          <LazyServicePartsDeskGivenSummaryModal
            open={Boolean(partsDeskGivenSummaryTarget)}
            summary={partsDeskGivenSummaryTarget}
            onClose={() => setPartsDeskGivenSummaryTarget(null)}
            onOpenJob={openQueueJobDetails}
            formatElapsedFrom={formatElapsedFrom}
          />
        </Suspense>
      ) : null}

      <Modal
        open={platformMechanicModalOpen}
        title={`Assign Mechanic - ${selectedPlatformMechanicTitle}`}
        okText="Assign Mechanic"
        confirmLoading={platformMechanicSubmitting}
        onOk={assignMechanicToSelectedPlatform}
        onCancel={closePlatformMechanicModal}
        destroyOnHidden
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label="Platform">{selectedPlatformMechanicTitle}</Descriptions.Item>
            <Descriptions.Item label="Current Mechanic">
              {getMechanicDisplayName(selectedPlatformForMechanic)}
            </Descriptions.Item>
          </Descriptions>
          <Select
            showSearch
            optionFilterProp="label"
            placeholder="Select mechanic"
            value={platformMechanicId || undefined}
            options={mechanicOptions}
            onChange={setPlatformMechanicId}
            style={{ width: '100%' }}
          />
          <Typography.Text type="secondary">
            Mechanics are maintained in HR. Active fixed assignments can only be replaced after the previous employee is inactive or archived.
          </Typography.Text>
        </Space>
      </Modal>

      {duplicatePartPrompt ? (
        <Suspense
          fallback={
            <Modal
              open
              title="Part Already Added"
              closable={false}
              maskClosable={false}
              keyboard={false}
              footer={null}
              onCancel={() => resolveDuplicatePartPrompt(false)}
              zIndex={2400}
            >
              <Typography.Text type="secondary">Loading duplicate part prompt...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceDuplicatePartPromptModal
            open={Boolean(duplicatePartPrompt)}
            prompt={duplicatePartPrompt}
            onResolve={resolveDuplicatePartPrompt}
          />
        </Suspense>
      ) : null}

      {nillInvoiceJob ? (
        <Suspense
          fallback={
            <Modal
              open
              title={`Generate Nill Bill - ${nillInvoiceJob.jobNo}`}
              footer={null}
              onCancel={closeNillInvoiceModal}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading nill bill dialog...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceNillInvoiceModal
            open={Boolean(nillInvoiceJob)}
            jobNo={nillInvoiceJob.jobNo}
            reason={nillInvoiceReason}
            confirmed={nillInvoiceConfirmed}
            confirmLoading={nillInvoiceSubmitting}
            onReasonChange={setNillInvoiceReason}
            onConfirmedChange={setNillInvoiceConfirmed}
            onSubmit={generateNillInvoiceForJob}
            onCancel={closeNillInvoiceModal}
          />
        </Suspense>
      ) : null}

      {deleteIssuedPrompt ? (
        <Suspense
          fallback={
            <Modal open title="Delete Issued Entry" footer={null} onCancel={closeDeleteIssuedPrompt} destroyOnHidden>
              <Typography.Text type="secondary">Loading delete dialog...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceIssuedItemDeleteModal
            open={Boolean(deleteIssuedPrompt)}
            prompt={deleteIssuedPrompt}
            submitting={deleteIssuedSubmitting}
            reason={deleteIssuedReason}
            onReasonChange={setDeleteIssuedReason}
            onCancel={closeDeleteIssuedPrompt}
            onConfirm={confirmDeleteIssuedItem}
          />
        </Suspense>
      ) : null}

      {billingReviewJob ? (
        <Suspense
          fallback={
            <Modal
              open
              title={`Review Bill Before Save & Print - ${billingReviewJob.jobNo}`}
              width={980}
              footer={null}
              onCancel={closeBillingReviewModal}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading billing review...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceBillingReviewModal
            open={Boolean(billingReviewJob)}
            title={`Review Bill Before Save & Print - ${billingReviewJob.jobNo}`}
            confirmLoading={Boolean(billingJobId === billingReviewJob.id)}
            confirmDisabled={
              !billingReviewConfirmed ||
              billingReviewRows.length < 1 ||
              (billingReviewGrandTotal > 0 && !billingReviewPaymentMethod)
            }
            jobNo={billingReviewJob.jobNo}
            jobStatus={billingReviewJob.status}
            regNumber={getServiceVehiclePrimaryIdentity(billingReviewJob)}
            chassisEngine={getServiceVehicleSecondaryIdentity(billingReviewJob) || 'N/A'}
            vehicleModelLabel={formatVehicleModelValue(billingReviewJob.vehicleModel) || 'N/A'}
            serviceTotal={billingReviewServiceTotal}
            partsTotal={billingReviewPartsTotal}
            campaignDiscount={billingCampaignDiscount}
            grandTotal={billingReviewGrandTotal}
            issuedLinesCount={billingReviewRows.length}
            activeCampaignLabel={billingActiveCampaign ? campaignDiscountLabel(billingActiveCampaign) : null}
            activeCampaignCapAmount={
              billingActiveCampaign?.maxCapAmount != null ? Number(billingActiveCampaign.maxCapAmount) : null
            }
            campaignOptions={billingSelectableCampaigns.map((campaign) => ({
              value: campaign.id,
              label: `${campaign.name} — ${campaignDiscountLabel(campaign)}`
            }))}
            selectedCampaignId={billingCampaignId}
            paymentMethod={billingReviewPaymentMethod}
            rows={billingReviewRows}
            confirmed={billingReviewConfirmed}
            onCancel={closeBillingReviewModal}
            onConfirm={confirmSaveAndPrintBill}
            onCampaignChange={(value) => setBillingCampaignId(value)}
            onPaymentMethodChange={(value) => setBillingReviewPaymentMethod(value)}
            onConfirmedChange={(checked) => setBillingReviewConfirmed(checked)}
          />
        </Suspense>
      ) : null}

      {itemEditModalOpen ? (
        <Suspense
          fallback={
            <Modal open title="Edit Issued Entry" footer={null} onCancel={closeIssuedItemEditor} destroyOnHidden>
              <Typography.Text type="secondary">Loading item editor...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceIssuedItemEditModal
            open={itemEditModalOpen}
            item={editingIssuedItem}
            form={itemEditForm}
            submitting={itemEditSubmitting}
            onSubmit={submitIssuedItemEdit}
            onCancel={closeIssuedItemEditor}
          />
        </Suspense>
      ) : null}

      {platformJobModalOpen ? (
        <Suspense
          fallback={
            <Modal
              open
              title={
                selectedPlatformForJob
                  ? `Assign Job Card to ${selectedPlatformForJob.name} (P-${String(selectedPlatformForJob.platformNo).padStart(2, '0')})`
                  : 'Assign Job Card'
              }
              footer={null}
              onCancel={() => {
                setPlatformJobModalOpen(false);
                setSelectedPlatformForJob(null);
                platformJobForm.resetFields();
              }}
            >
              <Typography.Text type="secondary">Loading assignment dialog...</Typography.Text>
            </Modal>
          }
        >
          <LazyServicePlatformJobAssignModal
            open={platformJobModalOpen}
            title={
              selectedPlatformForJob
                ? `Assign Job Card to ${selectedPlatformForJob.name} (P-${String(selectedPlatformForJob.platformNo).padStart(2, '0')})`
                : 'Assign Job Card'
            }
            form={platformJobForm}
            confirmLoading={platformJobSubmitting}
            jobOptions={platformJobSelectOptions}
            onSubmit={assignJobToSelectedPlatform}
            onCancel={() => {
              setPlatformJobModalOpen(false);
              setSelectedPlatformForJob(null);
              platformJobForm.resetFields();
            }}
          />
        </Suspense>
      ) : null}

      {queueAssignModalOpen ? (
        <Suspense
          fallback={
            <Modal
              open
              title={queueAssignJob ? `Assign ${queueAssignJob.jobNo} to Platform` : 'Assign Job Card'}
              footer={null}
              onCancel={() => {
                setQueueAssignModalOpen(false);
                setQueueAssignJob(null);
                setQueueAssignPlatformId('');
                setPlatformAssignSearch('');
              }}
            >
              <Typography.Text type="secondary">Loading platform assignment...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceQueueAssignModal
            open={queueAssignModalOpen}
            title={queueAssignJob ? `Assign ${queueAssignJob.jobNo} to Platform` : 'Assign Job Card'}
            confirmLoading={queueAssignSubmitting}
            job={
              queueAssignJob
                ? {
                    jobNo: queueAssignJob.jobNo,
                    primaryIdentity: getServiceVehiclePrimaryIdentity(queueAssignJob),
                    secondaryIdentity: getServiceVehicleSecondaryIdentity(queueAssignJob) || 'N/A'
                  }
                : null
            }
            searchValue={platformAssignSearch}
            selectedPlatformId={queueAssignPlatformId}
            platforms={queueAssignPlatformCards}
            onSearchChange={setPlatformAssignSearch}
            onSelectPlatform={setQueueAssignPlatformId}
            onSubmit={assignQueueJobToPlatform}
            onCancel={() => {
              setQueueAssignModalOpen(false);
              setQueueAssignJob(null);
              setQueueAssignPlatformId('');
              setPlatformAssignSearch('');
            }}
          />
        </Suspense>
      ) : null}

      {quickJobModalOpen ? (
        <Suspense
          fallback={
            <Modal
              open
              title="Create Job Card (Quick)"
              width={920}
              footer={null}
              onCancel={() => {
                setQuickJobModalOpen(false);
                quickJobCardForm.resetFields();
                setQuickJobError(null);
                setQuickLookupOptions([]);
              }}
            >
              <Typography.Text type="secondary">Loading quick job card...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceQuickJobCardModal
            open={quickJobModalOpen}
            form={quickJobCardForm}
            confirmLoading={quickJobSubmitting}
            error={quickJobError}
            lookupLoading={quickLookupLoading}
            lookupOptions={quickLookupSelectOptions}
            serviceTypeOptions={serviceTypeOptions}
            vehicleModelOptions={VEHICLE_MODEL_OPTIONS}
            requiresCnic={quickJobRequiresCnic}
            onSubmit={createQuickJobCard}
            onCancel={() => {
              setQuickJobModalOpen(false);
              quickJobCardForm.resetFields();
              setQuickJobError(null);
              setQuickLookupOptions([]);
            }}
            onLookupSearch={handleQuickCustomerLookupSearch}
            onLookupChange={(value) => {
              if (!value) {
                quickJobCardForm.setFieldsValue({
                  customerId: undefined,
                  customerCnic: undefined,
                  odometerKm: undefined
                });
                return;
              }
              applyQuickLookup(String(value));
            }}
            onVehicleIdentityChange={() => {
              setQuickJobError(null);
              quickJobCardForm.setFields([
                { name: 'vehicleChassisNo', errors: [] },
                { name: 'vehicleEngineNo', errors: [] }
              ]);
            }}
          />
        </Suspense>
      ) : null}

      {platformDetailsOpen && selectedPlatformForDetails ? (
        <Suspense
          fallback={
            <Modal
              open
              title={`Platform ${selectedPlatformForDetails.name} (P-${String(selectedPlatformForDetails.platformNo).padStart(2, '0')})`}
              width={960}
              footer={null}
              onCancel={() => {
                setPlatformDetailsOpen(false);
                setSelectedPlatformForDetails(null);
              }}
              destroyOnHidden
            >
              <Typography.Text type="secondary">Loading platform details...</Typography.Text>
            </Modal>
          }
        >
          <LazyServicePlatformDetailsModal
            open={platformDetailsOpen}
            platform={selectedPlatformForDetails}
            job={detailedPlatformJob}
            platformIssueForm={platformIssueForm}
            platformIssueSearchRef={platformIssueSearchRef}
            platformIssueCatalogOptions={platformIssueCatalogOptions}
            selectedPlatformIssueOption={selectedPlatformIssueOption}
            selectedPlatformIssuePart={selectedPlatformIssuePart}
            selectedPlatformIssueSupportsWarranty={selectedPlatformIssueSupportsWarranty}
            platformIssueWarrantySelected={platformIssueWarrantySelected}
            needsPlatformIssueWarrantyVerificationInputs={needsPlatformIssueWarrantyVerificationInputs}
            warrantyProviderOptions={warrantyProviderOptions}
            timeBreakdown={detailedPlatformJob ? getJobTimeBreakdown(detailedPlatformJob) : { unassigned: '0m', onLift: '0m', inspection: '0m' }}
            inShopDuration={detailedPlatformJob ? formatElapsedFrom(detailedPlatformJob.openedAt) : '0m'}
            waitingBillDuration={
              detailedPlatformJob
                ? detailedPlatformJob.inspectionDoneAt
                  ? formatElapsedFrom(detailedPlatformJob.inspectionDoneAt)
                  : detailedPlatformJob.status === 'WAITING_BILL'
                    ? formatElapsedFrom(detailedPlatformJob.inspectionAt)
                    : 'Not Waiting'
                : 'Not Waiting'
            }
            serviceItemsCount={detailedLaborItems.length}
            serviceItemsQty={detailedLaborQty}
            partsGivenCount={detailedGivenPartItems.length}
            partsIssuedQty={detailedPartsIssuedQty}
            partsRequestedCount={detailedRequestedPartItems.length}
            partsRequestedQty={detailedPartsRequestedQty}
            partsReturnPendingCount={detailedReturnPendingPartItems.length}
            partsReturnPendingQty={detailedPartsReturnPendingQty}
            laborTotal={detailedPlatformLaborTotal}
            partsTotal={detailedPlatformPartsTotal}
            grandTotal={detailedPlatformGrandTotal}
            servicePlatformManagedByParts={servicePlatformManagedByParts}
            canManagePartsDesk={canManagePartsDesk}
            canEditItems={canEditDetailedPlatformItems}
            hasOutstandingPartsDeskLines={hasOutstandingPartsDeskLines(detailedPlatformJob)}
            canGenerateNillBill={canGenerateNillBill(detailedPlatformJob)}
            platformActionSubmitting={platformActionSubmitting}
            inspectionTransferLoading={inspectionTransferJobId === detailedPlatformJob?.id}
            inspectionDoneLoading={inspectionDoneJobId === detailedPlatformJob?.id}
            billingLoading={billingJobId === detailedPlatformJob?.id}
            issuedItems={detailedIssuedItems}
            printMenuItems={detailedPlatformJob ? buildServiceJobPrintMenuItems(detailedPlatformJob) : []}
            getAvailableQuantity={getPartAvailableQuantity}
            getFulfillmentStatusTag={(row) => getFulfillmentStatusTag(getPartFulfillmentStatus(row))}
            isReturnPendingPartLine={isReturnPendingPartLine}
            onIssueCatalogChange={(value) => {
              const nextOption = platformIssueCatalogOptions.find((option) => option.value === value);
              platformIssueForm.setFieldsValue({
                description: nextOption?.kind === 'SERVICE' ? nextOption.name : undefined,
                unitPrice: getChargeableIssueUnitPrice(nextOption, false),
                quantity: Number(platformIssueForm.getFieldValue('quantity') ?? 1) || 1,
                warrantySelected: false,
                warrantyProvider: undefined,
                warrantyReason: undefined,
                vehicleChassisNo: undefined,
                vehicleEngineNo: undefined,
                vehiclePurchaseDate: undefined
              });
            }}
            onSubmitCombinedPlatformIssue={submitCombinedPlatformIssue}
            onClose={() => {
              setPlatformDetailsOpen(false);
              setSelectedPlatformForDetails(null);
            }}
            onPrintMenuClick={(key) => {
              if (detailedPlatformJob) {
                handleServiceJobPrintMenuClick(detailedPlatformJob, key);
              }
            }}
            onMoveToInspection={transferActivePlatformJobToInspection}
            onInspectionDone={() => {
              if (detailedPlatformJob) {
                void markInspectionDone(detailedPlatformJob);
              }
            }}
            onSaveBillAndPrint={() => {
              if (detailedPlatformJob) {
                void saveAndPrintBillForJob(detailedPlatformJob);
              }
            }}
            onOpenNillBill={() => {
              if (detailedPlatformJob) {
                openNillInvoiceModal(detailedPlatformJob);
              }
            }}
            onOpenPartsDesk={() => openPartsDeskBillingQueue({ closePlatformDetails: true })}
            onEditItem={(row) => {
              if (detailedPlatformJob) {
                openIssuedItemEditor(detailedPlatformJob, row);
              }
            }}
            onDeleteItem={(row) => {
              if (detailedPlatformJob) {
                void deleteIssuedItem(detailedPlatformJob, row);
              }
            }}
          />
        </Suspense>
      ) : null}

      {campaignModalOpen ? (
        <Suspense
          fallback={
            <Modal open title={editingCampaign ? `Edit Campaign — ${editingCampaign.name}` : 'New Campaign'} footer={null} onCancel={closeCampaignModal}>
              <Typography.Text type="secondary">Loading campaign editor...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceCampaignEditorModal
            open={campaignModalOpen}
            editingCampaignName={editingCampaign?.name}
            submitting={campaignModalSubmitting}
            form={campaignForm}
            serviceTypeOptions={serviceTypeOptions}
            onClose={closeCampaignModal}
            onSubmit={() => {
              void submitCampaignForm();
            }}
          />
        </Suspense>
      ) : null}

      {campaignReviewModalOpen && campaignReviewTarget ? (
        <Suspense
          fallback={
            <Modal open title={`Review Campaign — ${campaignReviewTarget.name}`} footer={null} onCancel={() => setCampaignReviewModalOpen(false)}>
              <Typography.Text type="secondary">Loading campaign review...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceCampaignReviewModal
            open={campaignReviewModalOpen}
            campaignName={campaignReviewTarget.name}
            discountTypeLabel={campaignReviewTarget.discountType.replace(/_/g, ' ')}
            discountValueLabel={campaignDiscountLabel(campaignReviewTarget)}
            maxCapAmount={campaignReviewTarget.maxCapAmount != null ? Number(campaignReviewTarget.maxCapAmount) : null}
            description={campaignReviewTarget.description}
            notes={campaignReviewNotes}
            submitting={campaignReviewSubmitting}
            onNotesChange={setCampaignReviewNotes}
            onClose={() => {
              setCampaignReviewModalOpen(false);
              setCampaignReviewTarget(null);
              setCampaignReviewNotes('');
            }}
            onReject={() => {
              void submitCampaignReview('REJECT');
            }}
            onApprove={() => {
              void submitCampaignReview('APPROVE');
            }}
          />
        </Suspense>
      ) : null}

      {campaignCopyModalOpen && campaignCopyTarget ? (
        <Suspense
          fallback={
            <Modal open title={`Copy Campaign — ${campaignCopyTarget.name}`} footer={null} onCancel={() => setCampaignCopyModalOpen(false)}>
              <Typography.Text type="secondary">Loading campaign copy...</Typography.Text>
            </Modal>
          }
        >
          <LazyServiceCampaignCopyModal
            open={campaignCopyModalOpen}
            campaignName={campaignCopyTarget.name}
            targetShopId={campaignCopyShopId}
            targetShopOptions={campaignTargetShopOptions}
            submitting={campaignCopySubmitting}
            onTargetShopChange={setCampaignCopyShopId}
            onClose={() => {
              setCampaignCopyModalOpen(false);
              setCampaignCopyTarget(null);
              setCampaignCopyShopId('');
            }}
            onSubmit={() => {
              void submitCampaignCopy();
            }}
          />
        </Suspense>
      ) : null}

      {pdQuickSaleOpen ? (
        <Suspense
          fallback={
            <Modal open={pdQuickSaleOpen} title="Quick Sale — Parts Desk" footer={null} closable={false}>
              <Typography.Text type="secondary">Loading quick sale tools...</Typography.Text>
            </Modal>
          }
        >
          <LazyServicePartsDeskQuickSaleModal
            open={pdQuickSaleOpen}
            submitting={pdQuickSaleSubmitting}
            items={pdQuickSaleItems}
            parts={parts}
            selectedPartId={pdQuickSelectedPartId}
            quickSaleForm={pdQuickSaleForm}
            quickSalePartForm={pdQuickSalePartForm}
            quickSaleLabourForm={pdQuickSaleLabourForm}
            customerOptions={quickSaleCustomerOptions}
            partOptions={quickSalePartOptions}
            onClose={() => setPdQuickSaleOpen(false)}
            onSubmit={(values) => void pdSubmitQuickSale(values)}
            onAddPart={pdAddPart}
            onAddLabour={pdAddLabour}
            onSelectPart={(id) => {
              setPdQuickSelectedPartId(id);
              const part = parts.find((candidate) => candidate.id === id);
              pdQuickSalePartForm.setFieldsValue({
                quantity: 1,
                unitPrice: Number(part?.salePrice ?? 0),
                discount: 0
              });
            }}
            onRemoveItem={(index) => setPdQuickSaleItems((prev) => prev.filter((_, currentIndex) => currentIndex !== index))}
          />
        </Suspense>
      ) : null}
    </>
  );
}
