import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Dropdown,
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
  Typography,
  message
} from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { ServiceDailySheetDrawer } from '../components/ServiceDailySheetDrawer';
import { VEHICLE_MODEL_OPTIONS, VEHICLE_MODEL_SET, normalizeVehicleModelKey } from '../constants/vehicleModels';
import { useAuth } from '../context/AuthContext';
import { CUSTOMER_PHONE_MESSAGE, CUSTOMER_PHONE_REGEX, formatCustomerPhoneInput, normalizeCustomerPhone } from '../utils/customer';
import { createPrintWindow, openPrintDocument } from '../utils/print';

interface Customer {
  id: string;
  fullName: string;
  businessName?: string;
  phone?: string;
}

interface ServiceType {
  id: string;
  name: string;
  basePrice?: number | string;
}

interface Mechanic {
  id: string;
  fullName: string;
  username: string;
}

interface Part {
  id: string;
  code: string;
  name: string;
  salePrice?: number | string;
  stockQuantity?: number;
  reservedQuantity?: number;
  availableQuantity?: number;
  applicableModels?: string[];
  warrantyApplicable?: boolean;
  warrantyMonths?: number;
}

interface JobSummary {
  id: string;
  jobNo: string;
  status: string;
  customer: Customer;
  assignedTo?: Mechanic;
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
  assignedMechanic?: Mechanic | null;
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
}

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

function getServiceInvoicePrimaryIdentity(
  invoice?:
    | Pick<InvoiceSearchRow, 'customer' | 'serviceJob'>
    | Pick<InvoiceViewDetail, 'customer' | 'serviceJob'>
    | null
) {
  return getServiceVehiclePrimaryIdentity(invoice?.serviceJob);
}

function getServiceInvoiceSecondaryIdentity(
  invoice?:
    | Pick<InvoiceSearchRow, 'customer' | 'serviceJob'>
    | Pick<InvoiceViewDetail, 'customer' | 'serviceJob'>
    | null
) {
  return getServiceVehicleSecondaryIdentity(invoice?.serviceJob);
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
  customerName: string;
  customerBusinessName?: string;
  customerNotes?: string | null;
  platformLabel: string;
  vehicleLabel: string;
  partCode: string;
  partName: string;
  quantity: number;
  requestedAt?: string | null;
  givenAt?: string | null;
  returnPendingAt?: string | null;
  partsDeskNotes?: string | null;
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

function getLatestInvoiceReturnRequest(row?: { returnRequests?: InvoiceReturnRequest[] | null } | null) {
  return row?.returnRequests?.[0] ?? null;
}

function getRemainingInvoiceReturnQty(item: Pick<InvoiceSearchItem, 'quantity' | 'quantityReturned'>) {
  return Math.max(0, Number(item.quantity) - Number(item.quantityReturned ?? 0));
}

function returnRequestTagColor(status: ReturnRequestStatusValue): string {
  if (status === 'APPROVED') {
    return 'green';
  }
  if (status === 'REJECTED') {
    return 'red';
  }
  return 'orange';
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
  const { selectedShopId, shops, user } = useAuth();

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
  const [platformAssignForm] = Form.useForm();
  const [platformStatusForm] = Form.useForm();
  const [platformJobForm] = Form.useForm();
  const [itemEditForm] = Form.useForm();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [types, setTypes] = useState<ServiceType[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [parts, setParts] = useState<Part[]>([]);
  const [mechanics, setMechanics] = useState<Mechanic[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(false);
  const [overtimeLimitMinutes, setOvertimeLimitMinutes] = useState(120);
  const [savedOvertimeLimitMinutes, setSavedOvertimeLimitMinutes] = useState(120);
  const [overtimeLastSyncedAt, setOvertimeLastSyncedAt] = useState<string | null>(null);
  const [overtimeSaving, setOvertimeSaving] = useState(false);
  const [platformJobModalOpen, setPlatformJobModalOpen] = useState(false);
  const [platformJobSubmitting, setPlatformJobSubmitting] = useState(false);
  const [selectedPlatformForJob, setSelectedPlatformForJob] = useState<Platform | null>(null);
  const [platformDetailsOpen, setPlatformDetailsOpen] = useState(false);
  const [selectedPlatformForDetails, setSelectedPlatformForDetails] = useState<Platform | null>(null);
  const [showPlatformExtendedDetails, setShowPlatformExtendedDetails] = useState(false);
  const [bookingsSearch, setBookingsSearch] = useState('');
  const [jobsSearch, setJobsSearch] = useState('');
  const [platformQueueSearch, setPlatformQueueSearch] = useState('');
  const [platformAssignSearch, setPlatformAssignSearch] = useState('');
  const [inspectionQueueSearch, setInspectionQueueSearch] = useState('');
  const deferredBookingsSearch = useDeferredValue(bookingsSearch);
  const deferredJobsSearch = useDeferredValue(jobsSearch);
  const deferredPlatformQueueSearch = useDeferredValue(platformQueueSearch);
  const deferredInspectionQueueSearch = useDeferredValue(inspectionQueueSearch);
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
      !user.roles.includes('System Admin') &&
      !user.roles.includes('Shop Manager'),
    [user]
  );
  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const canManageServiceWorkflow =
    isSystemAdmin ||
    user?.roles.includes('Shop Manager') === true ||
    user?.permissions.includes('service.manage') === true;
  const canManagePartsDesk =
    isSystemAdmin ||
    user?.roles.includes('Shop Manager') === true ||
    user?.roles.includes('Inventory Staff') === true ||
    user?.permissions.includes('inventory.manage') === true;
  const canManageDailyServiceSheet = isSystemAdmin || user?.roles.includes('Shop Manager') === true;
  const isPartsDeskOnly = canManagePartsDesk && !canManageServiceWorkflow;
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
  const maxPlatformsForShop = selectedShop?.maxPlatforms ?? 0;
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

  useEffect(() => {
    setActiveServiceTab(isPartsDeskOnly ? 'parts-desk' : 'platforms');
  }, [isPartsDeskOnly, selectedShopId]);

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
      return;
    }

    if (!serviceEnabledForShop) {
      setTypes([]);
      setBookings([]);
      setJobs([]);
      setParts([]);
      setMechanics([]);
      setPlatforms([]);
      return;
    }

    setLoading(true);
    try {
      const [cusRes, typeRes, bookingRes, jobsRes, partsRes, mechanicsRes, platformsRes, settingsRes] =
        await Promise.allSettled([
        api.get('/customers', { params: { shopId: selectedShopId } }),
        api.get('/services/types', { params: { shopId: selectedShopId } }),
        api.get('/services/bookings', { params: { shopId: selectedShopId } }),
        api.get('/services/jobs', { params: { shopId: selectedShopId } }),
        api.get('/inventory/parts', { params: { shopId: selectedShopId } }),
        api.get('/services/mechanics', { params: { shopId: selectedShopId } }),
        api.get('/services/platforms', { params: { shopId: selectedShopId } }),
        api.get<ServiceBoardSettings>('/services/settings', { params: { shopId: selectedShopId } })
      ]);

      const failedLoads: string[] = [];

      if (cusRes.status === 'fulfilled') {
        setCustomers(cusRes.value.data);
      } else {
        failedLoads.push('customers');
      }
      if (typeRes.status === 'fulfilled') {
        setTypes(typeRes.value.data);
      } else {
        failedLoads.push('service types');
      }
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
      if (partsRes.status === 'fulfilled') {
        setParts(partsRes.value.data);
      } else {
        failedLoads.push('parts');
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
      } else {
        failedLoads.push('board settings');
      }

      if (failedLoads.length > 0) {
        showServicePageWarning(`Server sync partial. Failed: ${failedLoads.join(', ')}`);
      } else {
        setPageFeedback(null);
      }
    } catch (error: unknown) {
      showServicePageError(error, 'Failed to load service module data');
    } finally {
      setLoading(false);
    }
  }, [selectedShopId, serviceEnabledForShop, showServicePageError, showServicePageWarning]);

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
    platformAssignForm.resetFields();
    platformStatusForm.resetFields();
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
    if (!selectedShopId || !serviceEnabledForShop) {
      return;
    }

    const interval = window.setInterval(() => {
      void load();
    }, 15000);

    return () => window.clearInterval(interval);
  }, [selectedShopId, serviceEnabledForShop, load]);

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
    () => jobs.filter((job) => (job.status === 'OPEN' || job.status === 'IN_PROGRESS') && !job.platform),
    [jobs]
  );

  const editableJobs = useMemo(() => jobs.filter((job) => job.status === 'OPEN' || job.status === 'IN_PROGRESS'), [jobs]);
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
    (vehicleModel?: string | null) => parts.filter((part) => isPartApplicableForVehicleModel(part, vehicleModel)),
    [isPartApplicableForVehicleModel, parts]
  );

  const formatPartModelApplicability = useCallback((part: Part) => {
    const applicableModels = part.applicableModels ?? [];
    return applicableModels.length > 0 ? applicableModels.join(', ') : 'All Models';
  }, []);

  const formatPartSelectLabel = useCallback(
    (part: Part) =>
      `${part.code} - ${part.name} | Available ${getPartAvailableQuantity(part.id)}${
        Number(part.reservedQuantity ?? 0) > 0 ? ` | Reserved ${Number(part.reservedQuantity ?? 0)}` : ''
      } | Unit ${Number(part.salePrice ?? 0).toFixed(2)} | ${formatPartModelApplicability(part)}`,
    [formatPartModelApplicability, getPartAvailableQuantity]
  );

  const partFormFilteredParts = useMemo(
    () => getApplicablePartsForVehicleModel(selectedJobForPartForm?.vehicleModel),
    [getApplicablePartsForVehicleModel, selectedJobForPartForm?.vehicleModel]
  );

  const partSupportsWarranty = (partId?: string | null) => {
    const part = getPartById(partId);
    return Boolean(part?.warrantyApplicable);
  };

  const partFormWarrantyUnsupported = Boolean(partFormPartId) && !partSupportsWarranty(partFormPartId);

  const serviceIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () => [
      ...types.map((type) => ({
        value: `SERVICE:${type.id}`,
        kind: 'SERVICE' as const,
        refId: type.id,
        label: `${type.name} (Service ${Number(type.basePrice ?? 0).toFixed(2)})`,
        name: type.name,
        unitPrice: Number(type.basePrice ?? 0)
      }))
    ],
    [types]
  );

  const jobIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () => [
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
    [
      serviceIssueCatalogOptions,
      getApplicablePartsForVehicleModel,
      selectedJobForCombinedIssue?.vehicleModel,
      formatPartSelectLabel
    ]
  );

  const platformIssueCatalogOptions = useMemo<IssueCatalogOption[]>(
    () => [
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

  const buildWarrantyVerificationPayload = (
    job: Job | null | undefined,
    values: {
      warrantySelected?: boolean;
      vehicleChassisNo?: string;
      vehicleEngineNo?: string;
      vehiclePurchaseDate?: string;
    }
  ) => {
    if (!values.warrantySelected) {
      return {};
    }

    const vehicleChassisNo = (values.vehicleChassisNo || job?.vehicleChassisNo || '').trim();
    const vehicleEngineNo = (values.vehicleEngineNo || job?.vehicleEngineNo || '').trim();
    const vehiclePurchaseDate = values.vehiclePurchaseDate || (job?.vehiclePurchaseDate ? dayjs(job.vehiclePurchaseDate).format('YYYY-MM-DD') : '');

    if (!vehicleChassisNo || !vehicleEngineNo || !vehiclePurchaseDate) {
      throw new Error('Warranty selected. Please enter Chassis Number, Engine Number, and Date of Purchase.');
    }

    return {
      vehicleChassisNo,
      vehicleEngineNo,
      vehiclePurchaseDate
    };
  };

  const availablePlatforms = useMemo(
    () =>
      platforms.filter(
        (platform) => platform.status === 'AVAILABLE' && platform.isFree && Boolean(platform.assignedMechanicId)
      ),
    [platforms]
  );

  const queueAssignPlatformOptions = useMemo(() => {
    const query = platformAssignSearch.trim().toLowerCase();
    if (!query) {
      return availablePlatforms;
    }

    return availablePlatforms.filter((platform) => {
      const haystack = `${platform.platformNo} ${platform.name} ${platform.assignedMechanic?.fullName ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [availablePlatforms, platformAssignSearch]);

  const customerOptions = useMemo(
    () => customers.map((customer) => ({ value: customer.id, label: customer.fullName })),
    [customers]
  );
  const serviceTypeOptions = useMemo(
    () => types.map((type) => ({ value: type.id, label: type.name })),
    [types]
  );
  const bookingWithoutJobOptions = useMemo(
    () =>
      bookings
        .filter((booking) => !booking.job)
        .map((booking) => ({
          value: booking.id,
          label: `${booking.bookingNo} - ${booking.customer.fullName}`
        })),
    [bookings]
  );
  const startableJobOptions = useMemo(
    () =>
      startableJobs.map((job) => ({
        value: job.id,
        label: `${job.jobNo} - ${job.customer.fullName}`
      })),
    [startableJobs]
  );
  const platformOptions = useMemo(
    () =>
      platforms.map((platform) => ({
        value: platform.id,
        label: `${platform.name} (${platform.status})`
      })),
    [platforms]
  );
  const mechanicOptions = useMemo(
    () =>
      mechanics.map((mechanic) => ({
        value: mechanic.id,
        label: `${mechanic.fullName} (${mechanic.username})`
      })),
    [mechanics]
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

  const canEditDetailedPlatformItems = canManageServiceWorkflow && canModifyIssuedItems(detailedPlatformJob);
  const canEditDetailedQueueItems = canManageServiceWorkflow && canModifyIssuedItems(detailedQueueJob);
  const partsDeskRequestedRows = useMemo<PartsDeskQueueRow[]>(
    () =>
      jobs
        .flatMap((job) =>
          (job.items ?? [])
            .filter((item) => isRequestedPartLine(item))
            .map((item) => ({
              itemId: item.id,
              jobId: job.id,
              jobNo: job.jobNo,
              customerName: job.customer.fullName,
              customerBusinessName: job.customer.businessName,
              customerNotes: job.customerNotes,
              platformLabel: job.platform
                ? `P-${String(job.platform.platformNo).padStart(2, '0')} ${job.platform.name}`
                : 'Not on platform yet',
              vehicleLabel:
                `${job.vehicleRegistrationNo || 'N/A'} ${job.vehicleMake ?? ''} ${job.vehicleModel ?? ''}`.trim(),
              partCode: item.part?.code ?? '-',
              partName: item.part?.name ?? item.description,
              quantity: Number(item.quantity),
              requestedAt: item.requestedAt,
              givenAt: item.givenAt,
              returnPendingAt: item.returnPendingAt,
              partsDeskNotes: item.partsDeskNotes
            }))
        )
        .sort((a, b) => dayjs(b.requestedAt ?? b.givenAt ?? 0).valueOf() - dayjs(a.requestedAt ?? a.givenAt ?? 0).valueOf()),
    [jobs]
  );
  const partsDeskReturnRows = useMemo<PartsDeskQueueRow[]>(
    () =>
      jobs
        .flatMap((job) =>
          (job.items ?? [])
            .filter((item) => isReturnPendingPartLine(item))
            .map((item) => ({
              itemId: item.id,
              jobId: job.id,
              jobNo: job.jobNo,
              customerName: job.customer.fullName,
              customerBusinessName: job.customer.businessName,
              customerNotes: job.customerNotes,
              platformLabel: job.platform
                ? `P-${String(job.platform.platformNo).padStart(2, '0')} ${job.platform.name}`
                : 'Waiting away from platform',
              vehicleLabel:
                `${job.vehicleRegistrationNo || 'N/A'} ${job.vehicleMake ?? ''} ${job.vehicleModel ?? ''}`.trim(),
              partCode: item.part?.code ?? '-',
              partName: item.part?.name ?? item.description,
              quantity: Number(item.quantity),
              requestedAt: item.requestedAt,
              givenAt: item.givenAt,
              returnPendingAt: item.returnPendingAt,
              partsDeskNotes: item.partsDeskNotes
            }))
        )
        .sort((a, b) => dayjs(b.returnPendingAt ?? b.givenAt ?? 0).valueOf() - dayjs(a.returnPendingAt ?? a.givenAt ?? 0).valueOf()),
    [jobs]
  );

  const addLaborToJob = async (values: {
    jobId: string;
    description: string;
    quantity: number;
    unitPrice: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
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

    quickJobCardForm.setFieldsValue({
      customerId: selected.customerId,
      customerName: selected.customerName,
      customerPhone: selected.customerPhone ?? undefined,
      vehicleRegistrationNo: selected.vehicleRegistrationNo ?? undefined,
      vehicleChassisNo: selected.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selected.vehicleEngineNo ?? undefined,
      vehicleModel:
        selected.vehicleModel && VEHICLE_MODEL_SET.has(selected.vehicleModel)
          ? selected.vehicleModel
          : undefined,
      vehicleMake: selected.vehicleMake ?? undefined,
      odometerKm: selected.odometerKm ?? undefined,
      serviceTypeId: selected.serviceTypeId ?? undefined
    });
  };

  const createQuickJobCard = async (values: any) => {
    if (!selectedShopId) {
      return;
    }

    setQuickJobError(null);
    quickJobCardForm.setFields([{ name: 'customerName', errors: [] }]);
    setQuickJobSubmitting(true);
    try {
      const customerName = String(values.customerName ?? '').trim();
      const customerPhone = normalizeCustomerPhone(values.customerPhone);
      const vehicleRegistrationNo = String(values.vehicleRegistrationNo ?? '').trim();
      const vehicleChassisNo = String(values.vehicleChassisNo ?? '').trim();
      const vehicleEngineNo = String(values.vehicleEngineNo ?? '').trim();
      const vehicleModel = String(values.vehicleModel ?? '').trim();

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
          address: 'Walk-in service customer',
          region: selectedShop?.code ?? 'General',
          salesManagerName: 'Service Desk'
        });
        customerId = createdCustomer.data.id;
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
        vehicleMake: values.vehicleMake,
        vehicleModel,
        vehicleRegistrationNo,
        vehicleChassisNo,
        vehicleEngineNo,
        odometerKm: values.odometerKm,
        customerNotes: values.customerNotes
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
    if (!platformDetailsOpen) {
      setShowPlatformExtendedDetails(false);
      return;
    }

    setShowPlatformExtendedDetails(false);
  }, [platformDetailsOpen, selectedPlatformForDetails?.id]);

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
      vehicleChassisNo: selectedJobForPartForm.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selectedJobForPartForm.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: selectedJobForPartForm.vehiclePurchaseDate
        ? dayjs(selectedJobForPartForm.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [partFormWarrantySelected, selectedJobForPartForm, partForm]);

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
      vehicleChassisNo: selectedJobForCombinedIssue.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selectedJobForCombinedIssue.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: selectedJobForCombinedIssue.vehiclePurchaseDate
        ? dayjs(selectedJobForCombinedIssue.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [jobIssueWarrantySelected, selectedJobForCombinedIssue, selectedJobIssueOption, jobIssueForm]);

  useEffect(() => {
    if (!platformIssueWarrantySelected || !detailedPlatformJob || !selectedPlatformIssueOption) {
      return;
    }

    platformIssueForm.setFieldsValue({
      vehicleChassisNo: detailedPlatformJob.vehicleChassisNo ?? undefined,
      vehicleEngineNo: detailedPlatformJob.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: detailedPlatformJob.vehiclePurchaseDate
        ? dayjs(detailedPlatformJob.vehiclePurchaseDate).format('YYYY-MM-DD')
        : getTodayInputValue()
    });
  }, [platformIssueWarrantySelected, detailedPlatformJob, selectedPlatformIssueOption, platformIssueForm]);

  const submitCombinedJobIssue = async (values: {
    jobId: string;
    itemKey: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    warrantySelected?: boolean;
    warrantyProvider?: string;
    warrantyReason?: string;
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
        showServicePageSuccess('Part request sent to Parts Desk');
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
    itemEditForm.setFieldsValue({
      description: payload.description,
      quantity: payload.quantity,
      unitPrice: payload.unitPrice,
      reason: '',
      partsApprovalConfirmed: false
    });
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

    if (editingIssuedItem.warrantySelected) {
      itemEditForm.setFieldsValue({ unitPrice: 0 });
    }
  }, [itemEditModalOpen, editingIssuedItem, itemEditForm]);

  const submitIssuedItemEdit = async () => {
    if (!editingIssuedItem) {
      return;
    }

    const values = await itemEditForm.validateFields();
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
        payload.description = values.description;
      } else if (editingIssuedItem.fulfillmentStatus === 'GIVEN') {
        payload.reason = values.reason;
        payload.partsApprovalConfirmed = values.partsApprovalConfirmed === true;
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
          ? 'Part return sent to Parts Desk for verification'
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
        const active = fresh.filter((c) => c.status === 'ACTIVE');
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
      await openPrintDocument(`/sales/${saleId}/print`, printWindow);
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
      await openPrintDocument(`/sales/${saleId}/print`, printWindow);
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

  const openPartsDeskBillingQueue = useCallback(
    (options?: { closeQueueDetails?: boolean; closePlatformDetails?: boolean }) => {
      if (options?.closeQueueDetails) {
        setQueueJobDetailsOpen(false);
        setSelectedQueueJobId(null);
      }
      if (options?.closePlatformDetails) {
        setPlatformDetailsOpen(false);
        setSelectedPlatformForDetails(null);
        setShowPlatformExtendedDetails(false);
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
    Boolean(platform.assignedMechanicId);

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
    <Row gutter={16}>
      <Col span={7}>
        <Card title="Parts Desk Summary" style={{ marginBottom: 16 }}>
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={1}>
              <Descriptions.Item label="Pending Give Lines">{partsDeskRequestedRows.length}</Descriptions.Item>
              <Descriptions.Item label="Pending Return Lines">{partsDeskReturnRows.length}</Descriptions.Item>
              <Descriptions.Item label="Ready for Billing">{partsDeskBillingJobs.length}</Descriptions.Item>
              <Descriptions.Item label="Billing Overdue">{partsDeskBillingOverdueCount}</Descriptions.Item>
              <Descriptions.Item label="Requested Qty">
                {partsDeskRequestedRows.reduce((sum, row) => sum + row.quantity, 0)}
              </Descriptions.Item>
              <Descriptions.Item label="Return Qty">
                {partsDeskReturnRows.reduce((sum, row) => sum + row.quantity, 0)}
              </Descriptions.Item>
            </Descriptions>
            <Alert
              type="info"
              showIcon
              message="Parts Desk control"
              description="Service staff request parts here. Parts Desk gives the item, verifies returned items, and controls final billing/collection."
            />
          </Space>
        </Card>
      </Col>
      <Col span={17}>
        <Card
          title="Pending Give Requests"
          extra={<Tag color={partsDeskRequestedRows.length > 0 ? 'gold' : 'green'}>{partsDeskRequestedRows.length} waiting</Tag>}
          style={{ marginBottom: 16 }}
        >
          <Table<PartsDeskQueueRow>
            rowKey="itemId"
            size="small"
            virtual
            scroll={{ x: 'max-content', y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No part requests are waiting right now.' }}
            dataSource={partsDeskRequestedRows}
            columns={[
              {
                title: 'Job',
                width: 140,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.jobNo}</Typography.Text>
                    <Typography.Text type="secondary">{row.platformLabel}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Reg / Vehicle',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.vehicleLabel}</Typography.Text>
                    {row.customerNotes ? <Typography.Text type="secondary">Notes: {row.customerNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              {
                title: 'Part',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.partCode}</Typography.Text>
                    <Typography.Text type="secondary">{row.partName}</Typography.Text>
                  </Space>
                )
              },
              { title: 'Qty', dataIndex: 'quantity', width: 90, align: 'right' },
              {
                title: 'Requested',
                width: 140,
                render: (_, row) => (row.requestedAt ? `${formatElapsedFrom(row.requestedAt)} ago` : 'Just now')
              },
              {
                title: 'Actions',
                width: 170,
                render: (_, row) => (
                  <Space>
                    <Button size="small" onClick={() => openQueueJobDetails(row.jobId)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      loading={partsDeskActionItemId === row.itemId}
                      onClick={() => void giveRequestedPartFromDesk(row)}
                    >
                      GIVE
                    </Button>
                  </Space>
                )
              }
            ]}
          />
        </Card>

        <Card
          title="Return Verification Queue"
          extra={<Tag color={partsDeskReturnRows.length > 0 ? 'volcano' : 'green'}>{partsDeskReturnRows.length} waiting</Tag>}
        >
          <Table<PartsDeskQueueRow>
            rowKey="itemId"
            size="small"
            virtual
            scroll={{ x: 'max-content', y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No part returns need verification right now.' }}
            dataSource={partsDeskReturnRows}
            columns={[
              {
                title: 'Job',
                width: 140,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.jobNo}</Typography.Text>
                    <Typography.Text type="secondary">{row.platformLabel}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Reg / Vehicle',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.vehicleLabel}</Typography.Text>
                    {row.customerNotes ? <Typography.Text type="secondary">Notes: {row.customerNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              {
                title: 'Part',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.partCode}</Typography.Text>
                    <Typography.Text type="secondary">{row.partName}</Typography.Text>
                    {row.partsDeskNotes ? <Typography.Text type="secondary">Return note: {row.partsDeskNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              { title: 'Qty', dataIndex: 'quantity', width: 90, align: 'right' },
              {
                title: 'Waiting',
                width: 140,
                render: (_, row) => (row.returnPendingAt ? `${formatElapsedFrom(row.returnPendingAt)} ago` : 'Waiting')
              },
              {
                title: 'Actions',
                width: 190,
                render: (_, row) => (
                  <Space>
                    <Button size="small" onClick={() => openQueueJobDetails(row.jobId)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      danger
                      loading={partsDeskActionItemId === row.itemId}
                      onClick={() => void confirmReturnedPartFromDesk(row)}
                    >
                      Confirm Return
                    </Button>
                  </Space>
                )
              }
            ]}
          />
        </Card>

        <Card
          title="Ready for Billing"
          extra={
            <Space size={8}>
              {partsDeskBillingOverdueCount > 0 ? <Tag color="red">{partsDeskBillingOverdueCount} overdue</Tag> : null}
              <Tag color={partsDeskBillingJobs.length > 0 ? 'blue' : 'green'}>{partsDeskBillingJobs.length} waiting</Tag>
            </Space>
          }
          style={{ marginTop: 16 }}
        >
          <Table<Job>
            rowKey="id"
            size="small"
            virtual
            scroll={{ x: 'max-content', y: 320 }}
            pagination={{ pageSize: 6 }}
            locale={{ emptyText: 'No bikes are waiting for Parts Desk billing right now.' }}
            dataSource={partsDeskBillingJobs}
            columns={[
              {
                title: 'Job',
                width: 140,
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.jobNo}</Typography.Text>
                    <Typography.Text type="secondary">{row.platform ? `${row.platform.platformNo} - ${row.platform.name}` : 'No platform'}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Reg / Vehicle',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{getServiceVehiclePrimaryIdentity(row)}</Typography.Text>
                    {getServiceVehicleSecondaryIdentity(row) ? (
                      <Typography.Text type="secondary">{getServiceVehicleSecondaryIdentity(row)}</Typography.Text>
                    ) : null}
                    {row.customerNotes ? <Typography.Text type="secondary">Notes: {row.customerNotes}</Typography.Text> : null}
                  </Space>
                )
              },
              {
                title: 'Vehicle',
                render: (_, row) => (
                  <Space direction="vertical" size={0}>
                    <Typography.Text strong>{row.vehicleRegistrationNo || 'No reg no'}</Typography.Text>
                    <Typography.Text type="secondary">{row.vehicleChassisNo || 'No chassis no'}</Typography.Text>
                  </Space>
                )
              },
              {
                title: 'Waiting',
                width: 150,
                render: (_, row) => {
                  const overdue =
                    dayjs().diff(dayjs(row.inspectionDoneAt ?? row.inspectionAt ?? row.openedAt), 'minute') >
                    overtimeLimitMinutes;
                  return (
                    <Space direction="vertical" size={0}>
                      <Typography.Text type={overdue ? 'danger' : undefined}>
                        {formatElapsedFrom(row.inspectionDoneAt ?? row.inspectionAt ?? row.openedAt)}
                      </Typography.Text>
                      {overdue ? <Tag color="red">Billing Overdue</Tag> : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Desk Status',
                width: 170,
                render: (_, row) =>
                  hasOutstandingPartsDeskLines(row) ? (
                    <Tag color="gold">Parts Desk Pending</Tag>
                  ) : (
                    <Tag color="green">Ready to Bill</Tag>
                  )
              },
              {
                title: 'Actions',
                width: 310,
                render: (_, row) => (
                  <Space wrap>
                    <Button size="small" onClick={() => openQueueJobDetails(row.id)}>
                      Details
                    </Button>
                    <Button
                      type="primary"
                      size="small"
                      onClick={async () => {
                        try {
                          await saveAndPrintBillForJob(row);
                        } catch (error: unknown) {
                          showServicePageError(error, 'Failed to save/print bill');
                        }
                      }}
                      disabled={hasOutstandingPartsDeskLines(row)}
                      loading={billingJobId === row.id}
                    >
                      Save Bill & Print
                    </Button>
                    {canGenerateNillBill(row) ? (
                      <Button size="small" onClick={() => openNillInvoiceModal(row)}>
                        Nill Bill
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Card>
      </Col>
    </Row>
  ) : null;

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3}>
            {isPartsDeskOnly ? 'Service Parts Desk' : 'Service, Job Cards & Platform Management'}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: -8 }}>
            {isPartsDeskOnly
              ? 'Parts Desk receives part requests from platforms, gives stock, verifies returns, and controls final billing.'
              : 'Workflow: create job card, assign platform, move to inspection, mark inspection done/waiting bill, then hand off to Parts Desk for billing and collection.'}
          </Typography.Paragraph>
        </div>
        <Space wrap>
          {serviceEnabledForShop && canManageDailyServiceSheet ? (
            <Button onClick={() => setDailySheetOpen(true)}>Daily Service Sheet</Button>
          ) : null}
          {serviceEnabledForShop && canManageServiceWorkflow ? (
            <Button onClick={() => setServiceTypeSetupOpen(true)}>Open Service Type Setup</Button>
          ) : null}
          <Button onClick={() => openInvoiceFinder()}>Search & Print Old Invoices</Button>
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

      <Modal open={serviceTypeSetupOpen} title="Service Type Setup" footer={null} onCancel={() => setServiceTypeSetupOpen(false)}>
        <Form
          form={typeForm}
          layout="vertical"
          onFinish={async (values) => {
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
        >
          <Form.Item name="name" label="Type Name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="basePrice" label="Base Price" rules={[{ required: true }]}>
            <InputNumber min={0} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="description" label="Description">
            <Input />
          </Form.Item>
          <Button htmlType="submit" type="primary" block>
            Save Type
          </Button>
        </Form>
      </Modal>

      {serviceEnabledForShop && selectedShop ? (
        <ServiceDailySheetDrawer
          open={dailySheetOpen}
          onClose={() => setDailySheetOpen(false)}
          shopId={selectedShopId}
          shopName={selectedShop.name}
        />
      ) : null}

      {serviceEnabledForShop ? (
        isPartsDeskOnly ? (
          partsDeskTabContent
        ) : (
        <Tabs
          activeKey={activeServiceTab}
          onChange={setActiveServiceTab}
          items={[
          {
            key: 'bookings',
            label: 'Bookings & Job Cards',
            children: (
              <Row gutter={16}>
                <Col span={8}>
                  <Card title="Create Service Booking">
                    {bookingCreateError ? (
                      <Alert type="error" showIcon message={bookingCreateError} style={{ marginBottom: 12 }} />
                    ) : null}
                    <Form
                      form={bookingForm}
                      layout="vertical"
                      initialValues={{
                        preferredDate: getCurrentDateTimeLocalValue(),
                        source: 'ONLINE'
                      }}
                      onFinish={async (values) => {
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
                            vehiclePurchaseDate: values.vehiclePurchaseDate
                              ? dayjs(values.vehiclePurchaseDate).toISOString()
                              : undefined,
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
                      }}
                    >
                      <Row gutter={12}>
                        <Col span={12}>
                          <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
                            <Select
                              showSearch
                              optionFilterProp="label"
                              options={customerOptions}
                            />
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
                            <Select
                              allowClear
                              options={[
                                { value: 'Motorcycle', label: 'Motorcycle' },
                                { value: 'Scooter', label: 'Scooter' },
                                { value: 'Car', label: 'Car' }
                              ]}
                            />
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
                            <Select
                              allowClear
                              options={[
                                { value: 'Empty', label: 'Empty' },
                                { value: 'Quarter', label: 'Quarter' },
                                { value: 'Half', label: 'Half' },
                                { value: 'Three Quarters', label: 'Three Quarters' },
                                { value: 'Full', label: 'Full' }
                              ]}
                            />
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
                    <Form
                      form={jobCardForm}
                      layout="vertical"
                      onFinish={createJobCard}
                      onValuesChange={(changedValues) => {
                        if ('vehicleChassisNo' in changedValues || 'vehicleEngineNo' in changedValues) {
                          jobCardForm.setFields([
                            { name: 'vehicleChassisNo', errors: [] },
                            { name: 'vehicleEngineNo', errors: [] }
                          ]);
                        }
                      }}
                    >
                      <Row gutter={12}>
                        <Col span={8}>
                          <Form.Item name="bookingId" label="Booking (Optional)">
                            <Select
                              allowClear
                              options={bookingWithoutJobOptions}
                            />
                          </Form.Item>
                        </Col>
                        <Col span={8}>
                          <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
                            <Select
                              showSearch
                              optionFilterProp="label"
                              options={customerOptions}
                            />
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
                            <Select
                              allowClear
                              options={[
                                { value: 'Motorcycle', label: 'Motorcycle' },
                                { value: 'Scooter', label: 'Scooter' },
                                { value: 'Car', label: 'Car' }
                              ]}
                            />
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
                            <Select
                              allowClear
                              options={[
                                { value: 'Empty', label: 'Empty' },
                                { value: 'Quarter', label: 'Quarter' },
                                { value: 'Half', label: 'Half' },
                                { value: 'Three Quarters', label: 'Three Quarters' },
                                { value: 'Full', label: 'Full' }
                              ]}
                            />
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
                        onChange={(event) => setBookingsSearch(event.target.value)}
                        style={{ width: 340 }}
                      />
                    }
                  >
                    <Table
                      loading={loading}
                      rowKey="id"
                      dataSource={filteredBookings}
                      virtual
                      scroll={{ x: 'max-content', y: 420 }}
                      pagination={{ pageSize: 7 }}
                      columns={[
                        { title: 'Booking', dataIndex: 'bookingNo' },
                        {
                          title: 'Reg Number',
                          render: (_, row: Booking) => getServiceVehiclePrimaryIdentity(row)
                        },
                        { title: 'Service', render: (_, row: Booking) => row.serviceType.name },
                        {
                          title: 'Vehicle',
                          render: (_, row: Booking) =>
                            row.vehicleRegistrationNo
                              ? `${row.vehicleRegistrationNo} ${row.vehicleMake ?? ''} ${row.vehicleModel ?? ''}`.trim()
                              : 'N/A'
                        },
                        { title: 'Date', render: (_, row: Booking) => dayjs(row.preferredDate).format('YYYY-MM-DD HH:mm') },
                        { title: 'Status', dataIndex: 'status' },
                        {
                          title: 'Job Card',
                          render: (_, row: Booking) =>
                            row.job ? (
                              <Tag color="green">{row.job.jobNo}</Tag>
                            ) : (
                              <Button size="small" onClick={() => generateJobCardFromBooking(row)}>
                                Generate Job Card
                              </Button>
                            )
                        }
                      ]}
                    />
                  </Card>
                </Col>
              </Row>
            )
          },
          {
            key: 'jobs',
            label: 'Job Operations',
            children: (
              <>
                <Row gutter={16}>
                  <Col span={8}>
                    <Card title="Start Service (Platform = Staff)" style={{ marginBottom: 16 }}>
                      <Form form={startForm} layout="vertical" onFinish={startService}>
                        <Form.Item name="jobId" label="Job Card" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={startableJobs.map((job) => ({
                              value: job.id,
                              label: `${job.jobNo} - ${getServiceVehiclePrimaryIdentity(job)}`
                            }))}
                          />
                        </Form.Item>
                        <Form.Item name="platformId" label="Available Platform" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={availablePlatforms.map((platform) => ({
                              value: platform.id,
                              label: `${platform.name} (${platform.assignedMechanic?.fullName || 'Unassigned'})`
                            }))}
                          />
                        </Form.Item>
                        <Button type="primary" htmlType="submit" block>
                          Start Service
                        </Button>
                      </Form>
                    </Card>

                    <Card title="Add Service / Part Entry" style={{ marginBottom: 16 }}>
                      <Form form={jobIssueForm} layout="vertical" onFinish={submitCombinedJobIssue}>
                        <Form.Item name="jobId" label="Job" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={editableJobs.map((job) => ({
                              value: job.id,
                              label: `${job.jobNo} - ${job.customer.fullName}${job.vehicleRegistrationNo ? ` (${job.vehicleRegistrationNo})` : ''}`
                            }))}
                          />
                        </Form.Item>
                        <Form.Item name="itemKey" label="Service or Part (Search)" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={jobIssueCatalogOptions}
                            onChange={(value) => {
                              const nextOption = jobIssueCatalogOptions.find((option) => option.value === value);
                              jobIssueForm.setFieldsValue({
                                description: nextOption?.kind === 'SERVICE' ? nextOption.name : undefined,
                                unitPrice: getChargeableIssueUnitPrice(nextOption, false),
                                quantity: Number(jobIssueForm.getFieldValue('quantity') ?? 1) || 1,
                                warrantySelected: false,
                                warrantyProvider: undefined,
                                warrantyReason: undefined,
                                vehicleChassisNo: undefined,
                                vehicleEngineNo: undefined,
                                vehiclePurchaseDate: undefined
                              });
                            }}
                          />
                        </Form.Item>
                        {selectedJobIssuePart ? (
                          <Space wrap size={8} style={{ marginTop: -4, marginBottom: 12 }}>
                            <Tag color={getPartAvailableQuantity(selectedJobIssuePart.id) > 0 ? 'green' : 'red'}>
                              Available {getPartAvailableQuantity(selectedJobIssuePart.id)}
                            </Tag>
                            <Tag color="blue">On Hand {Number(selectedJobIssuePart.stockQuantity ?? 0)}</Tag>
                            <Tag color={Number(selectedJobIssuePart.reservedQuantity ?? 0) > 0 ? 'gold' : 'default'}>
                              Reserved {Number(selectedJobIssuePart.reservedQuantity ?? 0)}
                            </Tag>
                          </Space>
                        ) : null}
                        {selectedJobIssueOption?.kind === 'PART' ? (
                          <Alert
                            type="info"
                            showIcon
                            style={{ marginBottom: 12 }}
                            message="This part will be requested from Parts Desk"
                            description="Stock leaves only after Parts Desk clicks GIVE. Billing will include only GIVEN part lines."
                          />
                        ) : null}

                        {selectedJobIssueOption?.kind === 'SERVICE' ? (
                          <Form.Item
                            name="description"
                            label="Service Description"
                            rules={[{ required: true, message: 'Enter service description' }]}
                          >
                            <Input />
                          </Form.Item>
                        ) : null}

                        {selectedJobIssueOption ? (
                          <>
                            <Form.Item
                              name="warrantySelected"
                              valuePropName="checked"
                              tooltip="Tick only when this issued line should carry warranty."
                            >
                              <Checkbox disabled={!selectedJobIssueSupportsWarranty}>Warranty for this issued line</Checkbox>
                            </Form.Item>
                            {!selectedJobIssueSupportsWarranty && selectedJobIssueOption.kind === 'PART' ? (
                              <Typography.Text type="secondary">
                                Warranty is disabled for this part in inventory master. Enable `Warranty Applicable` in Part setup.
                              </Typography.Text>
                            ) : null}
                            {jobIssueWarrantySelected ? (
                              <Row gutter={8}>
                                <Col span={10}>
                                  <Form.Item
                                    name="warrantyProvider"
                                    label="Warranty Provider"
                                    rules={[{ required: true, message: 'Select provider' }]}
                                  >
                                    <Select options={warrantyProviderOptions} />
                                  </Form.Item>
                                </Col>
                                <Col span={14}>
                                  <Form.Item name="warrantyReason" label="Reason">
                                    <Input placeholder="Optional warranty note..." />
                                  </Form.Item>
                                </Col>
                              </Row>
                            ) : null}
                            {needsJobIssueWarrantyVerificationInputs ? (
                              <Row gutter={8}>
                                <Col span={8}>
                                  <Form.Item
                                    name="vehicleChassisNo"
                                    label="Chassis No (for warranty)"
                                    rules={[{ required: true, message: 'Chassis Number is required for warranty' }]}
                                  >
                                    <Input placeholder="Required for warranty" />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item
                                    name="vehicleEngineNo"
                                    label="Engine No (for warranty)"
                                    rules={[{ required: true, message: 'Engine Number is required for warranty' }]}
                                  >
                                    <Input placeholder="Required for warranty" />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item
                                    name="vehiclePurchaseDate"
                                    label="Purchase Date (for warranty)"
                                    rules={[{ required: true, message: 'Date of Purchase is required for warranty' }]}
                                  >
                                    <Input type="date" max={getTodayInputValue()} />
                                  </Form.Item>
                                </Col>
                              </Row>
                            ) : null}
                          </>
                        ) : null}

                        <Row gutter={8}>
                          <Col span={12}>
                            <Form.Item name="unitPrice" label="Unit Price" rules={[{ required: true }]}>
                            <InputNumber
                              min={0}
                              style={{ width: '100%' }}
                              disabled={Boolean(selectedJobIssueOption && jobIssueWarrantySelected)}
                            />
                          </Form.Item>
                          </Col>
                          <Col span={12}>
                            <Form.Item name="quantity" label="Qty" rules={[{ required: true }]} initialValue={1}>
                              <InputNumber min={1} style={{ width: '100%' }} />
                            </Form.Item>
                          </Col>
                        </Row>
                        <Button type="primary" htmlType="submit" loading={jobIssueSubmitting} block>
                          {selectedJobIssueOption?.kind === 'PART' ? 'Request Part from Parts Desk' : 'Add Service Entry'}
                        </Button>
                      </Form>
                    </Card>

                    <Card title="Add Labor Item" style={{ marginBottom: 16, display: 'none' }}>
                      <Form
                        form={laborForm}
                        layout="vertical"
                        onFinish={async (values) => {
                          try {
                            await addLaborToJob({
                              jobId: values.jobId,
                              description: values.description,
                              quantity: values.quantity,
                              unitPrice: values.unitPrice
                            });
                            showServicePageSuccess('Labor item added');
                            laborForm.resetFields();
                            await load();
                          } catch (error: unknown) {
                            showServicePageError(error, 'Failed to add labor item');
                          }
                        }}
                      >
                        <Form.Item name="jobId" label="Job" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={editableJobs.map((job) => ({
                              value: job.id,
                              label: `${job.jobNo} - ${job.customer.fullName}${job.vehicleRegistrationNo ? ` (${job.vehicleRegistrationNo})` : ''}`
                            }))}
                          />
                        </Form.Item>
                        <Form.Item name="serviceTypeId" label="Service/Labor Template (Search)">
                          <Select
                            showSearch
                            allowClear
                            optionFilterProp="label"
                            options={types.map((type) => ({
                              value: type.id,
                              label: `${type.name} (Base ${Number(type.basePrice ?? 0).toFixed(2)})`
                            }))}
                            onChange={(serviceTypeId) => {
                              if (!serviceTypeId) {
                                return;
                              }
                              const type = types.find((item) => item.id === serviceTypeId);
                              if (type) {
                                laborForm.setFieldsValue({
                                  description: type.name,
                                  unitPrice: Number(type.basePrice ?? 0)
                                });
                              }
                            }}
                          />
                        </Form.Item>
                        <Form.Item name="description" label="Description" rules={[{ required: true }]}>
                          <Input />
                        </Form.Item>
                        <Space style={{ display: 'flex' }}>
                          <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                            <InputNumber min={1} />
                          </Form.Item>
                          <Form.Item name="unitPrice" label="Unit Price" rules={[{ required: true }]}>
                            <InputNumber min={0} />
                          </Form.Item>
                        </Space>
                        <Button htmlType="submit" block>
                          Add Labor
                        </Button>
                      </Form>
                    </Card>

                    <Card title="Issue Part to Job" style={{ display: 'none' }}>
                      <Form
                        form={partForm}
                        layout="vertical"
                        onFinish={async (values) => {
                          try {
                            if (values.warrantySelected && !partSupportsWarranty(values.partId)) {
                              message.error('Selected part does not support warranty');
                              return;
                            }
                            if (values.warrantySelected && !values.warrantyProvider) {
                              message.error('Select warranty provider');
                              return;
                            }

                            const verificationPayload = buildWarrantyVerificationPayload(selectedJobForPartForm, values);
                            const submitted = await issuePartWithDuplicatePrompt({
                              jobId: values.jobId,
                              partId: values.partId,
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
                            showServicePageSuccess('Part request sent to Parts Desk');
                            partForm.resetFields();
                            partForm.setFieldsValue({
                              quantity: 1,
                              warrantySelected: false,
                              warrantyProvider: undefined,
                              warrantyReason: undefined
                            });
                            await load();
                          } catch (error: unknown) {
                            showServicePageError(error, 'Failed to issue part');
                          }
                        }}
                      >
                        <Form.Item name="jobId" label="Job" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={editableJobs.map((job) => ({
                              value: job.id,
                              label: `${job.jobNo} - ${job.customer.fullName}${job.vehicleRegistrationNo ? ` (${job.vehicleRegistrationNo})` : ''}`
                            }))}
                          />
                        </Form.Item>
                        <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            options={partFormFilteredParts.map((part) => ({
                              value: part.id,
                              label: formatPartSelectLabel(part)
                            }))}
                            onChange={(partId) => {
                              partForm.setFieldsValue({
                                unitPrice: getPartUnitPrice(partId),
                                warrantySelected: false,
                                warrantyProvider: undefined,
                                warrantyReason: undefined
                              });
                            }}
                          />
                        </Form.Item>
                        <Form.Item
                          name="warrantySelected"
                          valuePropName="checked"
                          tooltip="Tick only when this issued part should carry warranty."
                        >
                          <Checkbox
                            disabled={!partSupportsWarranty(partFormPartId)}
                            onChange={(event) => {
                              if (!event.target.checked) {
                                return;
                              }
                              if (!partSupportsWarranty(partFormPartId)) {
                                message.info('Selected part has no warranty');
                                partForm.setFieldsValue({
                                  warrantySelected: false,
                                  warrantyProvider: undefined,
                                  warrantyReason: undefined
                                });
                              }
                            }}
                          >
                            Warranty for this issued line
                          </Checkbox>
                        </Form.Item>
                        {partFormWarrantyUnsupported ? (
                          <Typography.Text type="secondary">
                            Warranty is disabled for this part in inventory master. Enable `Warranty Applicable` in Part setup.
                          </Typography.Text>
                        ) : null}
                        {partFormWarrantySelected ? (
                          <Row gutter={8}>
                            <Col span={10}>
                              <Form.Item
                                name="warrantyProvider"
                                label="Warranty Provider"
                                rules={[{ required: true, message: 'Select provider' }]}
                              >
                                <Select options={warrantyProviderOptions} />
                              </Form.Item>
                            </Col>
                            <Col span={14}>
                              <Form.Item name="warrantyReason" label="Reason">
                                <Input placeholder="Optional warranty note..." />
                              </Form.Item>
                            </Col>
                          </Row>
                        ) : null}
                        {needsPartFormWarrantyVerificationInputs ? (
                          <Row gutter={8}>
                            <Col span={8}>
                              <Form.Item
                                name="vehicleChassisNo"
                                label="Chassis No (for warranty)"
                                rules={[{ required: true, message: 'Chassis Number is required for warranty' }]}
                              >
                                <Input placeholder="Required for warranty" />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item
                                name="vehicleEngineNo"
                                label="Engine No (for warranty)"
                                rules={[{ required: true, message: 'Engine Number is required for warranty' }]}
                              >
                                <Input placeholder="Required for warranty" />
                              </Form.Item>
                            </Col>
                            <Col span={8}>
                              <Form.Item
                                name="vehiclePurchaseDate"
                                label="Purchase Date (for warranty)"
                                rules={[{ required: true, message: 'Date of Purchase is required for warranty' }]}
                              >
                                <Input type="date" max={getTodayInputValue()} />
                              </Form.Item>
                            </Col>
                          </Row>
                        ) : null}
                          <Row gutter={8}>
                            <Col span={12}>
                              <Form.Item name="unitPrice" label="Unit Price">
                                <InputNumber
                                  min={0}
                                  style={{ width: '100%' }}
                                  disabled={partFormWarrantySelected}
                                />
                              </Form.Item>
                            </Col>
                          <Col span={12}>
                            <Form.Item name="quantity" label="Qty" rules={[{ required: true }]}>
                              <InputNumber min={1} style={{ width: '100%' }} />
                            </Form.Item>
                          </Col>
                        </Row>
                        <Button htmlType="submit" block>
                          Issue Part
                        </Button>
                      </Form>
                    </Card>
                  </Col>

                  <Col span={16}>
                    <Card title="Update Job Status" style={{ marginBottom: 16 }}>
                      <Form
                        form={statusForm}
                        layout="inline"
                        onFinish={async (values) => {
                          try {
                            await api.patch(`/services/jobs/${values.jobId}/status`, {
                              status: values.status
                            });
                            showServicePageSuccess('Job status updated');
                            statusForm.resetFields();
                            await load();
                          } catch (error: unknown) {
                            showServicePageError(error, 'Failed to update status');
                          }
                        }}
                      >
                        <Form.Item name="jobId" label="Job" rules={[{ required: true }]}>
                          <Select style={{ width: 220 }} options={jobs.map((job) => ({ value: job.id, label: job.jobNo }))} />
                        </Form.Item>
                        <Form.Item name="status" label="Status" rules={[{ required: true }]}>
                          <Select
                            style={{ width: 180 }}
                            options={[
                              { value: 'OPEN', label: 'OPEN' },
                              { value: 'IN_PROGRESS', label: 'IN_PROGRESS' },
                              { value: 'INSPECTION', label: 'INSPECTION' },
                              { value: 'WAITING_BILL', label: 'WAITING_BILL' },
                              { value: 'COMPLETED', label: 'COMPLETED' },
                              { value: 'CLOSED', label: 'CLOSED' }
                            ]}
                          />
                        </Form.Item>
                        <Button type="primary" htmlType="submit">
                          Update
                        </Button>
                      </Form>
                    </Card>

                    <Card
                      title="Service Jobs"
                      extra={
                        <Input.Search
                          allowClear
                          placeholder="Search job, reg, chassis, engine, mechanic..."
                          value={jobsSearch}
                          onChange={(event) => setJobsSearch(event.target.value)}
                          style={{ width: 340 }}
                        />
                      }
                    >
                      <Table
                        loading={loading}
                        rowKey="id"
                        dataSource={filteredJobs}
                        virtual
                        scroll={{ x: 'max-content', y: 520 }}
                        pagination={{ pageSize: 8 }}
                        columns={[
                          { title: 'Job Card', dataIndex: 'jobNo' },
                          { title: 'Opened', render: (_, row: Job) => dayjs(row.openedAt).format('YYYY-MM-DD HH:mm') },
                          {
                            title: 'Reg Number',
                            render: (_, row: Job) => getServiceVehiclePrimaryIdentity(row)
                          },
                          {
                            title: 'Vehicle',
                            render: (_, row: Job) =>
                              row.vehicleRegistrationNo
                                ? `${row.vehicleRegistrationNo} ${row.vehicleMake ?? ''} ${row.vehicleModel ?? ''}`.trim()
                                : 'N/A'
                          },
                          { title: 'Status', render: (_, row: Job) => <Tag>{row.status}</Tag> },
                          {
                            title: 'Time',
                            render: (_, row: Job) => {
                              if (row.status === 'WAITING_BILL') {
                                return `Bill Wait: ${formatElapsedFrom(row.inspectionDoneAt ?? row.inspectionAt)}`;
                              }
                              if (row.status === 'INSPECTION') {
                                return `Inspection: ${formatElapsedFrom(row.inspectionAt ?? row.openedAt)}`;
                              }
                              return `Open: ${formatElapsedFrom(row.openedAt)}`;
                            }
                          },
                          {
                            title: 'Platform',
                            render: (_, row: Job) =>
                              row.platform ? `${row.platform.platformNo} - ${row.platform.name}` : <Tag color="gold">Not Assigned</Tag>
                          },
                          { title: 'Mechanic', render: (_, row: Job) => row.assignedTo?.fullName || 'Unassigned' },
                          { title: 'Total', dataIndex: 'grandTotal' },
                          {
                            title: 'Actions',
                            render: (_, row: Job) => (
                              <Space wrap>
                                <Button size="small" onClick={() => openQueueJobDetails(row.id)}>
                                  Details
                                </Button>
                                {!row.platform && (row.status === 'OPEN' || row.status === 'IN_PROGRESS') ? (
                                  <Button
                                    size="small"
                                    onClick={() => {
                                      startForm.setFieldsValue({ jobId: row.id });
                                      message.info('Select platform in Start Service panel');
                                    }}
                                  >
                                    Start Service
                                  </Button>
                                ) : null}
                                {row.status === 'IN_PROGRESS' && !row.sale ? (
                                  <Button
                                    size="small"
                                    onClick={() => transferJobToInspection(row)}
                                    loading={inspectionTransferJobId === row.id}
                                  >
                                    Move to Inspection
                                  </Button>
                                ) : null}
                                {row.status === 'INSPECTION' && !row.sale ? (
                                  <Button
                                    size="small"
                                    onClick={() => markInspectionDone(row)}
                                    loading={inspectionDoneJobId === row.id}
                                  >
                                    Inspection Done
                                  </Button>
                                ) : null}
                                {renderPartsDeskBillingHandoffButton(row)}
                                {isSystemAdmin && (row.status === 'INSPECTION' || row.status === 'WAITING_BILL') && !row.sale ? (
                                  <Button size="small" onClick={() => returnJobToPreviousPlatform(row)}>
                                    Back to Previous Platform
                                  </Button>
                                ) : null}
                              </Space>
                            )
                          }
                        ]}
                      />
                    </Card>
                  </Col>
                </Row>
              </>
            )
          },
          {
            key: 'platforms',
            label: 'Platform Screens',
            children: (
              <>
                <Row gutter={16}>
                  <Col span={7}>
                    <Card title="Platform Summary" style={{ marginBottom: 16 }}>
                      <Typography.Paragraph>Total configured: {platforms.length}/{maxPlatformsForShop}</Typography.Paragraph>
                      <Typography.Paragraph>Available: {availablePlatforms.length}</Typography.Paragraph>
                      <Typography.Paragraph>In Use: {inUsePlatforms.length}</Typography.Paragraph>
                      <Typography.Paragraph>Maintenance: {maintenancePlatforms.length}</Typography.Paragraph>
                      <Typography.Paragraph style={{ marginBottom: 8 }}>
                        Over-time after (minutes):
                      </Typography.Paragraph>
                      <InputNumber
                        min={30}
                        max={1440}
                        value={overtimeLimitMinutes}
                        onChange={(value) => setOvertimeLimitMinutes(Number(value || 120))}
                        style={{ width: '100%', marginBottom: 8 }}
                      />
                      <Space wrap size={8} style={{ marginBottom: 12 }}>
                        <Tag color={overtimeSaving ? 'processing' : 'default'} style={{ marginInlineEnd: 0 }}>
                          {overtimeSaving ? 'Syncing board...' : `Customer board synced at ${overtimeLimitMinutes} min`}
                        </Tag>
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {overtimeLastSyncedAt
                            ? `Last synced to board: ${dayjs(overtimeLastSyncedAt).format('DD MMM YYYY, hh:mm:ss A')}`
                            : 'Last synced to board: waiting for first sync'}
                        </Typography.Text>
                      </Space>
                      <Space wrap style={{ marginBottom: 12 }}>
                        <Tag color="green">AVAILABLE</Tag>
                        <Tag color="blue">IN USE</Tag>
                        <Tag color="red">OVER TIME</Tag>
                        {dragDropSubmitting ? <Tag color="processing">Drag/Drop Processing</Tag> : null}
                      </Space>
                      <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                        Drag unassigned job tiles to available platforms. Drag active platform job tiles to Inspection Queue.
                      </Typography.Paragraph>
                      <Button
                        block
                        onClick={async () => {
                          if (!selectedShopId) {
                            return;
                          }
                          try {
                            await api.post('/services/platforms/initialize', {
                              shopId: selectedShopId,
                              totalPlatforms: maxPlatformsForShop
                            });
                            showServicePageSuccess(`Platform set synchronized up to ${maxPlatformsForShop}`);
                            await load();
                          } catch (error: unknown) {
                            showServicePageError(error, 'Failed to initialize platforms');
                          }
                        }}
                        disabled={!serviceEnabledForShop || maxPlatformsForShop < 1}
                      >
                        {`Ensure ${maxPlatformsForShop} Platforms`}
                      </Button>
                    </Card>

                    <Card
                      title="Unassigned Job Queue"
                      style={{ marginBottom: 16 }}
                      extra={
                        <Button
                          size="small"
                          type="primary"
                          onClick={() => {
                            quickJobCardForm.resetFields();
                            setQuickJobError(null);
                            setQuickLookupOptions([]);
                            setQuickJobModalOpen(true);
                          }}
                        >
                          + New Job Card
                        </Button>
                      }
                    >
                      <Input.Search
                        allowClear
                        placeholder="Search job card, reg, chassis, engine..."
                        value={platformQueueSearch}
                        onChange={(event) => setPlatformQueueSearch(event.target.value)}
                        style={{ marginBottom: 12 }}
                      />
                      {availablePlatforms.length === 0 ? (
                        <Typography.Text type="warning">
                          No available platforms right now. Free a platform or assign mechanic to continue.
                        </Typography.Text>
                      ) : null}
                      <Row gutter={[10, 10]} style={{ marginTop: 8 }}>
                        {unassignedJobsForPlatform.length === 0 ? (
                          <Col span={24}>
                            <Card
                              size="small"
                              style={{
                                background: '#fffbe6',
                                border: '1px solid #ffe58f'
                              }}
                            >
                              <Typography.Text type="secondary">No open unassigned job cards</Typography.Text>
                            </Card>
                          </Col>
                        ) : (
                          unassignedJobsForPlatform.map((job) => (
                            <Col xs={24} sm={12} lg={24} xl={12} key={job.id}>
                              <Card
                                size="small"
                                hoverable
                                draggable
                                onDragStart={(event) => {
                                  event.dataTransfer.effectAllowed = 'move';
                                  event.dataTransfer.setData('text/plain', job.id);
                                  beginDragUnassignedJob(job);
                                }}
                                onDragEnd={clearDragState}
                                onDoubleClick={() => openQueueJobDetails(job.id)}
                                style={{
                                  background: '#fff7e6',
                                  border: '1px solid #ffd591',
                                  minHeight: 206
                                }}
                              >
                                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Typography.Text strong>{job.jobNo}</Typography.Text>
                                    <Tag color="orange">UNASSIGNED</Tag>
                                  </div>
                                  <Typography.Text type="secondary">Reg: {getServiceVehiclePrimaryIdentity(job)}</Typography.Text>
                                  <Typography.Text type="secondary">
                                    Chassis / Engine: {getServiceVehicleSecondaryIdentity(job) ?? 'N/A'}
                                  </Typography.Text>
                                  <Typography.Text type="secondary">
                                    Unassigned Time: {getJobTimeBreakdown(job).unassigned}
                                  </Typography.Text>
                                  {job.customerNotes ? (
                                    <Typography.Text type="secondary">Customer Notes: {job.customerNotes}</Typography.Text>
                                  ) : null}
                                  <Typography.Text type="secondary">Current Total: {Number(job.grandTotal ?? 0).toFixed(2)}</Typography.Text>
                                  <Typography.Text type="secondary">Drag this tile to any green platform.</Typography.Text>
                                  <Button
                                    type="primary"
                                    size="small"
                                    disabled={availablePlatforms.length === 0 || dragDropSubmitting}
                                    onClick={() => openQueueAssignModal(job)}
                                  >
                                    Choose Platform & Assign
                                  </Button>
                                </Space>
                              </Card>
                            </Col>
                          ))
                        )}
                      </Row>
                    </Card>

                    <Card
                      title="Inspection Queue"
                      style={{
                        marginBottom: 16,
                        border:
                          inspectionDropActive && dragPayload?.kind === 'PLATFORM_JOB'
                            ? '2px dashed #1677ff'
                            : undefined,
                        background:
                          inspectionDropActive && dragPayload?.kind === 'PLATFORM_JOB'
                            ? '#f0f9ff'
                            : undefined
                      }}
                      onDragOver={onInspectionDragOver}
                      onDragLeave={() => setInspectionDropActive(false)}
                      onDrop={onInspectionDrop}
                    >
                      <Input.Search
                        allowClear
                        placeholder="Search inspection job, reg, chassis, engine..."
                        value={inspectionQueueSearch}
                        onChange={(event) => setInspectionQueueSearch(event.target.value)}
                        style={{ marginBottom: 12 }}
                      />
                      <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>
                        Drop active platform jobs here to move them into Inspection.
                      </Typography.Paragraph>
                      <Row gutter={[10, 10]}>
                        {inspectionQueue.length === 0 ? (
                          <Col span={24}>
                            <Card
                              size="small"
                              style={{
                                background: '#f0f5ff',
                                border: '1px solid #adc6ff'
                              }}
                            >
                              <Typography.Text type="secondary">No jobs waiting for inspection billing</Typography.Text>
                            </Card>
                          </Col>
                        ) : (
                          inspectionQueue.map((job) => (
                            <Col xs={24} sm={12} lg={24} xl={12} key={job.id}>
                              <Card
                                className={job.id === inspectionAnimationJobId ? 'service-motion-inspection' : undefined}
                                size="small"
                                hoverable
                                onDoubleClick={() => openQueueJobDetails(job.id)}
                                style={{
                                  background: '#e6f4ff',
                                  border: '1px solid #91caff',
                                  minHeight: 206
                                }}
                              >
                                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Typography.Text strong>{job.jobNo}</Typography.Text>
                                    <Space size={6} wrap>
                                      {job.previousPlatform ? (
                                        <Tag color="purple" style={{ marginInlineEnd: 0 }}>
                                          Return: P-{String(job.previousPlatform.platformNo).padStart(2, '0')}
                                        </Tag>
                                      ) : null}
                                      <Tag color={job.status === 'WAITING_BILL' ? 'gold' : 'cyan'} style={{ marginInlineEnd: 0 }}>
                                        {job.status === 'WAITING_BILL' ? 'WAITING BILL' : 'INSPECTION'}
                                      </Tag>
                                    </Space>
                                  </div>
                                  <Typography.Text type="secondary">Reg: {getServiceVehiclePrimaryIdentity(job)}</Typography.Text>
                                  <Typography.Text type="secondary">
                                    Chassis / Engine: {getServiceVehicleSecondaryIdentity(job) ?? 'N/A'}
                                  </Typography.Text>
                                  <Typography.Text type="secondary">
                                    Unassigned: {getJobTimeBreakdown(job).unassigned} | On Lift: {getJobTimeBreakdown(job).onLift}
                                  </Typography.Text>
                                  <Typography.Text type="secondary">
                                    {job.status === 'WAITING_BILL'
                                      ? `Inspection: ${getJobTimeBreakdown(job).inspection} | Waiting Bill: ${formatElapsedFrom(job.inspectionDoneAt ?? job.inspectionAt)}`
                                      : `Inspection: ${getJobTimeBreakdown(job).inspection}`}
                                  </Typography.Text>
                                  {job.previousPlatform ? (
                                    <Typography.Text type="secondary">
                                      Previous Platform: {job.previousPlatform.name}
                                    </Typography.Text>
                                  ) : null}
                                  {job.customerNotes ? (
                                    <Typography.Text type="secondary">Customer Notes: {job.customerNotes}</Typography.Text>
                                  ) : null}
                                  <Typography.Text type="secondary">Current Total: {Number(job.grandTotal ?? 0).toFixed(2)}</Typography.Text>
                                  {hasOutstandingPartsDeskLines(job) ? (
                                    <Tag color="gold" style={{ marginInlineEnd: 0 }}>
                                      Parts Desk Pending
                                    </Tag>
                                  ) : null}
                                  <Space wrap>
                                    {job.status === 'INSPECTION' ? (
                                      <Button
                                        size="small"
                                        onClick={() => markInspectionDone(job)}
                                        loading={inspectionDoneJobId === job.id}
                                      >
                                        Inspection Done
                                      </Button>
                                    ) : null}
                                    {renderPartsDeskBillingHandoffButton(job)}
                                    {isSystemAdmin && (job.status === 'INSPECTION' || job.status === 'WAITING_BILL') && !job.sale ? (
                                      <Button size="small" onClick={() => returnJobToPreviousPlatform(job)}>
                                        Back to Previous Platform
                                      </Button>
                                    ) : null}
                                  </Space>
                                </Space>
                              </Card>
                            </Col>
                          ))
                        )}
                      </Row>
                    </Card>

                    {!isServiceStaffOnly ? (
                      <Card title="Assign Mechanic to Platform" style={{ marginBottom: 16 }}>
                        <Form
                          form={platformAssignForm}
                          layout="vertical"
                          onFinish={async (values) => {
                            try {
                              await api.patch(`/services/platforms/${values.platformId}/assign`, {
                                mechanicUserId: values.mechanicUserId ?? null
                              });
                              showServicePageSuccess('Platform assignment updated');
                              platformAssignForm.resetFields();
                              await load();
                            } catch (error: unknown) {
                              showServicePageError(error, 'Failed to assign platform mechanic');
                            }
                          }}
                        >
                          <Form.Item name="platformId" label="Platform" rules={[{ required: true }]}>
                            <Select options={platformOptions.map((platform) => ({ ...platform, label: platform.label.replace(/ \(.+\)$/, '') }))} />
                          </Form.Item>
                          <Form.Item name="mechanicUserId" label="Mechanic Staff">
                            <Select allowClear options={mechanicOptions} />
                          </Form.Item>
                          <Button htmlType="submit" block>
                            Save Assignment
                          </Button>
                        </Form>
                      </Card>
                    ) : null}

                    {!isServiceStaffOnly ? (
                      <Card title="Platform Status Control">
                        <Form
                          form={platformStatusForm}
                          layout="vertical"
                          onFinish={async (values) => {
                            try {
                              await api.patch(`/services/platforms/${values.platformId}/status`, {
                                status: values.status,
                                notes: values.notes
                              });
                              showServicePageSuccess('Platform status updated');
                              platformStatusForm.resetFields();
                              await load();
                            } catch (error: unknown) {
                              showServicePageError(error, 'Failed to update platform status');
                            }
                          }}
                        >
                          <Form.Item name="platformId" label="Platform" rules={[{ required: true }]}>
                            <Select options={platformOptions.map((platform) => ({ ...platform, label: platform.label.replace(/ \(.+\)$/, '') }))} />
                          </Form.Item>
                          <Form.Item name="status" label="Status" rules={[{ required: true }]}>
                            <Select
                              options={[
                                { value: 'AVAILABLE', label: 'AVAILABLE' },
                                { value: 'MAINTENANCE', label: 'MAINTENANCE' },
                                { value: 'IN_USE', label: 'IN_USE' }
                              ]}
                            />
                          </Form.Item>
                          <Form.Item name="notes" label="Notes">
                            <Input />
                          </Form.Item>
                          <Button htmlType="submit" block>
                            Update Status
                          </Button>
                        </Form>
                      </Card>
                    ) : null}
                  </Col>

                  <Col span={17}>
                    <Card title="Live Platform Board">
                      <Typography.Paragraph type="secondary">
                        One-screen platform boxes with role-based visibility. Mechanics only see their assigned platforms.
                      </Typography.Paragraph>
                      <Typography.Paragraph type="secondary" style={{ marginTop: -8 }}>
                        Double-click any platform box to open live vehicle/job details.
                      </Typography.Paragraph>
                      <Row gutter={[12, 12]}>
                        {platformsSorted.map((platform) => {
                          const overTime = isPlatformOverTime(platform);
                          const draggablePlatformJob =
                            Boolean(platform.activeJob) && platform.activeJob?.status === 'IN_PROGRESS';
                          const canAcceptDraggedJob = canDropOnPlatform(platform);
                          const isDropHover = dragOverPlatformId === platform.id && canAcceptDraggedJob;
                          const tone =
                            overTime
                              ? { background: '#fff1f0', border: '#ff4d4f', color: 'red' as const, label: 'OVER TIME' }
                              : platform.status === 'IN_USE'
                                ? { background: '#e6f4ff', border: '#1677ff', color: 'blue' as const, label: 'IN USE' }
                                : platform.status === 'AVAILABLE'
                                  ? {
                                      background: '#f6ffed',
                                      border: '#52c41a',
                                      color: 'green' as const,
                                      label: 'AVAILABLE'
                                    }
                                  : {
                                      background: '#fff7e6',
                                      border: '#fa8c16',
                                      color: 'orange' as const,
                                      label: 'MAINTENANCE'
                                    };

                          return (
                            <Col xs={24} sm={12} lg={8} xl={6} key={platform.id}>
                              <Card
                                className={
                                  platform.activeJob?.id === assignedAnimationJobId
                                    ? 'service-motion-assigned'
                                    : undefined
                                }
                                size="small"
                                hoverable
                                draggable={draggablePlatformJob}
                                onDragStart={(event) => {
                                  if (!draggablePlatformJob) {
                                    event.preventDefault();
                                    return;
                                  }
                                  event.dataTransfer.effectAllowed = 'move';
                                  event.dataTransfer.setData('text/plain', platform.activeJob?.id ?? '');
                                  beginDragPlatformJob(platform);
                                }}
                                onDragEnd={clearDragState}
                                onDragOver={(event) => onPlatformDragOver(event, platform)}
                                onDragLeave={() => {
                                  if (dragOverPlatformId === platform.id) {
                                    setDragOverPlatformId(null);
                                  }
                                }}
                                onDrop={(event) => onPlatformDrop(event, platform)}
                                onDoubleClick={() => {
                                  setSelectedPlatformForDetails(platform);
                                  setPlatformDetailsOpen(true);
                                }}
                                style={{
                                  background: tone.background,
                                  border: isDropHover ? '2px dashed #1677ff' : `1px solid ${tone.border}`,
                                  minHeight: 220,
                                  cursor: draggablePlatformJob ? 'grab' : 'pointer'
                                }}
                              >
                                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <Typography.Text strong>{`P-${String(platform.platformNo).padStart(2, '0')}`}</Typography.Text>
                                    <Tag color={tone.color}>{tone.label}</Tag>
                                  </div>
                                  <Typography.Text>{platform.name}</Typography.Text>
                                  <Typography.Text type="secondary">
                                    Mechanic: {platform.assignedMechanic?.fullName || 'Unassigned'}
                                  </Typography.Text>
                                  {platform.activeJob ? (
                                    <>
                                      <Typography.Text strong>{platform.activeJob.jobNo}</Typography.Text>
                                      <Typography.Text type="secondary">
                                        Reg: {getServiceVehiclePrimaryIdentity(jobsById.get(platform.activeJob.id) ?? platform.activeJob)}
                                      </Typography.Text>
                                      {getServiceVehicleSecondaryIdentity(jobsById.get(platform.activeJob.id) ?? platform.activeJob) ? (
                                        <Typography.Text type="secondary">
                                          Chassis / Engine: {getServiceVehicleSecondaryIdentity(jobsById.get(platform.activeJob.id) ?? platform.activeJob)}
                                        </Typography.Text>
                                      ) : null}
                                      {platform.activeJob.customerNotes ? (
                                        <Typography.Text type="secondary">
                                          Customer Notes: {platform.activeJob.customerNotes}
                                        </Typography.Text>
                                      ) : null}
                                      <Typography.Text type="secondary">
                                        Unassigned: {getJobTimeBreakdown(platform.activeJob).unassigned}
                                      </Typography.Text>
                                      <Typography.Text type={overTime ? 'danger' : 'secondary'}>
                                        On Lift: {getJobTimeBreakdown(platform.activeJob).onLift}
                                      </Typography.Text>
                                      {platform.activeJob.status === 'IN_PROGRESS' ? (
                                        <Typography.Text type="secondary">Drag this tile to Inspection Queue.</Typography.Text>
                                      ) : null}
                                    </>
                                  ) : (
                                    <Typography.Text type="secondary">No active job</Typography.Text>
                                  )}
                                  {platform.status === 'AVAILABLE' ? (
                                    <Button
                                      size="small"
                                      type="primary"
                                      disabled={!platform.assignedMechanicId || startableJobs.length === 0 || dragDropSubmitting}
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        openPlatformJobModal(platform);
                                      }}
                                    >
                                      Assign Job Card
                                    </Button>
                                  ) : null}
                                </Space>
                              </Card>
                            </Col>
                          );
                        })}
                      </Row>
                    </Card>
                  </Col>
                </Row>
              </>
            )
          },
          ...(canManageServiceWorkflow
            ? [
                {
                  key: 'campaigns',
                  label: 'Campaigns',
                  children: (
                    <Row gutter={16}>
                      <Col span={24}>
                        <Card
                          title="Service Campaigns & Discounts"
                          extra={
                            <Space>
                              <Checkbox
                                checked={campaignIncludeAll}
                                onChange={(e) => {
                                  setCampaignIncludeAll(e.target.checked);
                                  loadCampaigns(e.target.checked);
                                }}
                              >
                                Show all statuses
                              </Checkbox>
                              <Button type="primary" onClick={() => openCampaignModal()}>
                                New Campaign
                              </Button>
                            </Space>
                          }
                        >
                          <Alert
                            type="info"
                            showIcon
                            style={{ marginBottom: 12 }}
                            message="Campaign workflow"
                            description="Manager creates → System Admin approves. Only ACTIVE campaigns appear in billing. System Admin can deactivate, reactivate, or copy to other shops."
                          />
                          <Table<ServiceCampaign>
                            rowKey="id"
                            size="small"
                            loading={campaignsLoading}
                            dataSource={campaigns}
                            pagination={{ pageSize: 20 }}
                            locale={{ emptyText: 'No campaigns yet. Click New Campaign to create one.' }}
                            columns={[
                              {
                                title: 'Name',
                                dataIndex: 'name',
                                render: (name: string, row: ServiceCampaign) => (
                                  <Space direction="vertical" size={0}>
                                    <Typography.Text strong>{name}</Typography.Text>
                                    {row.description ? (
                                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>{row.description}</Typography.Text>
                                    ) : null}
                                    {row.sourceCampaignId ? <Tag color="cyan" style={{ fontSize: 11 }}>Copied</Tag> : null}
                                  </Space>
                                )
                              },
                              {
                                title: 'Discount',
                                width: 200,
                                render: (_: unknown, row: ServiceCampaign) => (
                                  <Space direction="vertical" size={0}>
                                    <Tag color="volcano">{campaignDiscountLabel(row)}</Tag>
                                    {row.maxCapAmount != null && Number(row.maxCapAmount) > 0 ? (
                                      <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                                        Max cap: {Number(row.maxCapAmount).toFixed(2)}
                                      </Typography.Text>
                                    ) : null}
                                  </Space>
                                )
                              },
                              {
                                title: 'Applies To',
                                width: 150,
                                render: (_: unknown, row: ServiceCampaign) =>
                                  row.serviceType ? (
                                    <Tag color="geekblue">{row.serviceType.name}</Tag>
                                  ) : (
                                    <Typography.Text type="secondary">All jobs</Typography.Text>
                                  )
                              },
                              {
                                title: 'Valid Period',
                                width: 180,
                                render: (_: unknown, row: ServiceCampaign) => {
                                  if (!row.startsAt && !row.endsAt) return <Typography.Text type="secondary">Always</Typography.Text>;
                                  const start = row.startsAt ? dayjs(row.startsAt).format('DD MMM YY') : '—';
                                  const end = row.endsAt ? dayjs(row.endsAt).format('DD MMM YY') : '—';
                                  return <Typography.Text>{start} → {end}</Typography.Text>;
                                }
                              },
                              {
                                title: 'Status',
                                width: 150,
                                render: (_: unknown, row: ServiceCampaign) => {
                                  const colorMap: Record<CampaignStatus, string> = {
                                    ACTIVE: 'green',
                                    PENDING_APPROVAL: 'gold',
                                    REJECTED: 'red',
                                    INACTIVE: 'default'
                                  };
                                  return (
                                    <Space direction="vertical" size={0}>
                                      <Tag color={colorMap[row.status]}>{row.status.replace('_', ' ')}</Tag>
                                      {row.approvalNotes ? (
                                        <Typography.Text type="secondary" style={{ fontSize: 11 }}>{row.approvalNotes}</Typography.Text>
                                      ) : null}
                                    </Space>
                                  );
                                }
                              },
                              {
                                title: 'Actions',
                                width: 280,
                                render: (_: unknown, row: ServiceCampaign) => (
                                  <Space size={4} wrap>
                                    <Button size="small" onClick={() => openCampaignModal(row)}>Edit</Button>
                                    {isSystemAdmin && row.status === 'PENDING_APPROVAL' ? (
                                      <Button size="small" type="primary" onClick={() => openCampaignReview(row)}>Review</Button>
                                    ) : null}
                                    {isSystemAdmin && row.status === 'ACTIVE' ? (
                                      <Button size="small" onClick={() => deactivateCampaign(row)}>Deactivate</Button>
                                    ) : null}
                                    {isSystemAdmin && row.status === 'INACTIVE' ? (
                                      <Button size="small" onClick={() => reactivateCampaign(row)}>Reactivate</Button>
                                    ) : null}
                                    {isSystemAdmin ? (
                                      <Button size="small" onClick={() => openCampaignCopy(row)}>Copy</Button>
                                    ) : null}
                                    {isSystemAdmin ? (
                                      <Button
                                        size="small"
                                        danger
                                        onClick={() =>
                                          Modal.confirm({
                                            title: `Delete "${row.name}"?`,
                                            content: 'Only possible if the campaign has never been used in any invoice.',
                                            okText: 'Delete',
                                            okButtonProps: { danger: true },
                                            onOk: () => deleteCampaign(row)
                                          })
                                        }
                                      >
                                        Delete
                                      </Button>
                                    ) : null}
                                  </Space>
                                )
                              }
                            ]}
                          />
                        </Card>
                      </Col>
                    </Row>
                  )
                }
              ]
            : []),
          ...(canManagePartsDesk
            ? [
                {
                  key: 'parts-desk',
                  label: 'Parts Desk',
                  children: partsDeskTabContent
                }
              ]
            : [])
        ]}
        />
        )
      ) : null}

      <Modal
        open={Boolean(duplicatePartPrompt)}
        title="Part Already Added"
        closable={false}
        maskClosable={false}
        keyboard={false}
        onCancel={() => resolveDuplicatePartPrompt(false)}
        zIndex={2400}
        footer={[
          <Button key="no" onClick={() => resolveDuplicatePartPrompt(false)}>
            No
          </Button>,
          <Button key="yes" type="primary" onClick={() => resolveDuplicatePartPrompt(true)}>
            Yes
          </Button>
        ]}
      >
        {duplicatePartPrompt ? (
          <Space direction="vertical" size={4}>
            <Typography.Text strong>{duplicatePartPrompt.partLabel}</Typography.Text>
            <Typography.Text type="secondary">
              {typeof duplicatePartPrompt.existingQty === 'number'
                ? `Current Qty: ${duplicatePartPrompt.existingQty.toFixed(2)} | New Qty: ${duplicatePartPrompt.newQty.toFixed(2)}`
                : `New Qty: ${duplicatePartPrompt.newQty.toFixed(2)}`}
            </Typography.Text>
            <Typography.Text>Add More?</Typography.Text>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(nillInvoiceJob)}
        title={nillInvoiceJob ? `Generate Nill Bill - ${nillInvoiceJob.jobNo}` : 'Generate Nill Bill'}
        okText="Confirm Nill & Print"
        confirmLoading={nillInvoiceSubmitting}
        onOk={generateNillInvoiceForJob}
        onCancel={closeNillInvoiceModal}
        cancelButtonProps={{ disabled: nillInvoiceSubmitting }}
        destroyOnClose
      >
        {nillInvoiceJob ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="No part/service line found for this job."
              description="Use Nill bill only when inspection is done and truly nothing was done."
            />
            <Input.TextArea
              rows={3}
              value={nillInvoiceReason}
              onChange={(event) => setNillInvoiceReason(event.target.value)}
              placeholder="Optional reason (e.g., customer left / no work required)"
            />
            <Checkbox
              checked={nillInvoiceConfirmed}
              onChange={(event) => setNillInvoiceConfirmed(event.target.checked)}
            >
              I confirm nothing was done on this job.
            </Checkbox>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(deleteIssuedPrompt)}
        title={
          deleteIssuedPrompt
            ? `${
                deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN'
                  ? 'Send Part Return to Parts Desk'
                  : `Delete ${deleteIssuedPrompt.itemType === 'PART' ? 'Part' : 'Service'}`
              } - ${deleteIssuedPrompt.jobNo}`
            : 'Delete Issued Entry'
        }
        zIndex={2410}
        okText={
          deleteIssuedPrompt?.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN'
            ? 'Send to Parts Desk'
            : 'Delete'
        }
        okType="danger"
        confirmLoading={deleteIssuedSubmitting}
        onOk={confirmDeleteIssuedItem}
        onCancel={closeDeleteIssuedPrompt}
        cancelButtonProps={{ disabled: deleteIssuedSubmitting }}
        destroyOnClose
      >
        {deleteIssuedPrompt ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Typography.Text>
              {deleteIssuedPrompt.itemType === 'PART'
                ? deleteIssuedPrompt.fulfillmentStatus === 'GIVEN'
                  ? 'This will send the part back to Parts Desk for return verification. Stock will be restored only after Parts Desk confirms the return.'
                  : 'This will remove the requested part line before it is given to the platform.'
                : 'This will remove the service/labor line from the job bill.'}
            </Typography.Text>
            <Typography.Text strong>
              {deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.partCode
                ? `${deleteIssuedPrompt.partCode} - ${deleteIssuedPrompt.description}`
                : deleteIssuedPrompt.description}
            </Typography.Text>
            {deleteIssuedPrompt.itemType === 'PART' && deleteIssuedPrompt.fulfillmentStatus === 'GIVEN' ? (
              <>
                <Input.TextArea
                  rows={3}
                  value={deleteIssuedReason}
                  placeholder="Reason for sending this part back to Parts Desk (minimum 5 characters)"
                  onChange={(event) => setDeleteIssuedReason(event.target.value)}
                />
              </>
            ) : null}
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(billingReviewJob)}
        title={billingReviewJob ? `Review Bill Before Save & Print - ${billingReviewJob.jobNo}` : 'Review Bill'}
        width={980}
        okText="Confirm Save & Print"
        confirmLoading={Boolean(billingReviewJob && billingJobId === billingReviewJob.id)}
        okButtonProps={{
          disabled:
            !billingReviewConfirmed ||
            billingReviewRows.length < 1 ||
            (billingReviewGrandTotal > 0 && !billingReviewPaymentMethod)
        }}
        onOk={confirmSaveAndPrintBill}
        onCancel={closeBillingReviewModal}
        destroyOnClose
      >
        {billingReviewJob ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message={`Please review ${billingReviewJob.jobNo} before final billing.`}
              description="Check the parts issued and service work once, then choose how payment was collected. Billing and printing will happen only after this confirmation."
            />
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Reg Number">{getServiceVehiclePrimaryIdentity(billingReviewJob)}</Descriptions.Item>
              <Descriptions.Item label="Status">{billingReviewJob.status}</Descriptions.Item>
              <Descriptions.Item label="Chassis / Engine">{getServiceVehicleSecondaryIdentity(billingReviewJob) || 'N/A'}</Descriptions.Item>
              <Descriptions.Item label="Vehicle Model">{billingReviewJob.vehicleModel || 'N/A'}</Descriptions.Item>
              <Descriptions.Item label="Service Total">{billingReviewServiceTotal.toFixed(2)}</Descriptions.Item>
              <Descriptions.Item label="Parts Total">{billingReviewPartsTotal.toFixed(2)}</Descriptions.Item>
              {billingCampaignDiscount > 0 ? (
                <Descriptions.Item label="Campaign Discount">
                  <Typography.Text type="danger">−{billingCampaignDiscount.toFixed(2)}</Typography.Text>
                </Descriptions.Item>
              ) : null}
              <Descriptions.Item label="Grand Total">
                <Typography.Text strong>{billingReviewGrandTotal.toFixed(2)}</Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Issued Lines">{billingReviewRows.length}</Descriptions.Item>
            </Descriptions>
            <Card
              size="small"
              title="Campaign / Discount"
              extra={
                billingActiveCampaign ? (
                  <Tag color="volcano">{campaignDiscountLabel(billingActiveCampaign)}</Tag>
                ) : null
              }
            >
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Typography.Text type="secondary">
                  Optional: Apply an active campaign to this bill for a discount. Leave blank for no discount.
                </Typography.Text>
                <Select
                  allowClear
                  style={{ width: '100%' }}
                  placeholder="No campaign — full price"
                  value={billingCampaignId ?? undefined}
                  onChange={(value) => setBillingCampaignId(value ?? null)}
                  options={campaigns
                    .filter((c) => c.status === 'ACTIVE')
                    .map((c) => ({
                      value: c.id,
                      label: `${c.name} — ${campaignDiscountLabel(c)}`
                    }))}
                />
                {billingActiveCampaign && billingCampaignDiscount > 0 ? (
                  <Alert
                    type="success"
                    showIcon
                    message={`Campaign discount: −${billingCampaignDiscount.toFixed(2)}${
                      billingActiveCampaign.maxCapAmount != null &&
                      billingCampaignDiscount >= Number(billingActiveCampaign.maxCapAmount)
                        ? ` (capped at ${Number(billingActiveCampaign.maxCapAmount).toFixed(2)})`
                        : ''
                    }`}
                    description={`Discounted total: ${billingReviewGrandTotal.toFixed(2)}`}
                  />
                ) : null}
              </Space>
            </Card>
            {billingReviewGrandTotal > 0 ? (
              <Card size="small" title="Payment Closing">
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Typography.Text type="secondary">
                    Select the payment channel used for this service bill so it is counted correctly in daily income closing.
                  </Typography.Text>
                  <Select<ServiceBillPaymentMethod>
                    placeholder="Select payment method"
                    value={billingReviewPaymentMethod ?? undefined}
                    onChange={(value) => setBillingReviewPaymentMethod(value)}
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
              virtual
              pagination={false}
              rowKey="id"
              scroll={{ x: 'max-content', y: 360 }}
              dataSource={billingReviewRows}
              columns={[
                { title: 'Type', dataIndex: 'type', width: 90, render: (value) => (value === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>) },
                { title: 'Code', dataIndex: 'code', width: 120 },
                { title: 'Item', dataIndex: 'item' },
                { title: 'Warranty', dataIndex: 'warranty' },
                { title: 'Unit Price', dataIndex: 'unitPrice', width: 120, align: 'right', render: (value: number) => value.toFixed(2) },
                { title: 'Qty', dataIndex: 'quantity', width: 90, align: 'right', render: (value: number) => value.toFixed(2) },
                { title: 'Line Total', dataIndex: 'lineTotal', width: 120, align: 'right', render: (value: number) => value.toFixed(2) }
              ]}
              summary={() => (
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={6}>
                    <Typography.Text strong>Final Bill Summary</Typography.Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={6} align="right">
                    <Typography.Text strong>{billingReviewGrandTotal.toFixed(2)}</Typography.Text>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              )}
            />
            <Checkbox checked={billingReviewConfirmed} onChange={(event) => setBillingReviewConfirmed(event.target.checked)}>
              I have checked the parts and work done. Save and print this bill now.
            </Checkbox>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={itemEditModalOpen}
        title={editingIssuedItem ? `Edit ${editingIssuedItem.itemType} - ${editingIssuedItem.jobNo}` : 'Edit Issued Entry'}
        okText="Save Changes"
        confirmLoading={itemEditSubmitting}
        onOk={submitIssuedItemEdit}
        onCancel={closeIssuedItemEditor}
        destroyOnClose
      >
        {editingIssuedItem ? (
          <Form form={itemEditForm} layout="vertical" preserve={false}>
            {editingIssuedItem.itemType === 'LABOR' ? (
              <Form.Item name="description" label="Service Description" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            ) : (
              <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                Part: {editingIssuedItem.partCode ? `${editingIssuedItem.partCode} - ` : ''}
                {editingIssuedItem.description}
              </Typography.Paragraph>
            )}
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
                    editingIssuedItem.warrantySelected
                      ? []
                      : [{ required: true, message: 'Please enter Unit Price' }]
                  }
                >
                  <InputNumber
                    min={0}
                    style={{ width: '100%' }}
                    disabled={editingIssuedItem.warrantySelected}
                  />
                </Form.Item>
              </Col>
            </Row>
            {editingIssuedItem.warrantySelected ? (
              <Typography.Text type="secondary">Warranty line is always free. Unit price is fixed at 0.</Typography.Text>
            ) : null}
            {editingIssuedItem.itemType === 'PART' && editingIssuedItem.fulfillmentStatus === 'GIVEN' ? (
              <>
                <Form.Item
                  name="reason"
                  label="Reason"
                  rules={[{ required: true, min: 5, message: 'Reason is required (minimum 5 characters)' }]}
                >
                  <Input.TextArea rows={3} placeholder="Enter reason for part edit..." />
                </Form.Item>
                <Form.Item
                  name="partsApprovalConfirmed"
                  valuePropName="checked"
                  rules={[
                    {
                      validator: async (_, value) => {
                        if (value) {
                          return;
                        }
                        throw new Error('Parts section confirmation is required');
                      }
                    }
                  ]}
                >
                  <Checkbox>Confirmed by Parts section user</Checkbox>
                </Form.Item>
              </>
            ) : null}
            {editingIssuedItem.itemType === 'PART' && editingIssuedItem.fulfillmentStatus === 'REQUESTED' ? (
              <Alert
                type="info"
                showIcon
                style={{ marginTop: 8 }}
                message="Requested part line"
                description="This part has not been given yet. You can still adjust quantity or price without Parts Desk confirmation."
              />
            ) : null}
          </Form>
        ) : null}
      </Modal>

      <Modal
        open={invoiceFinderOpen}
        title="Invoice Finder (Old Bills)"
        width={1320}
        onCancel={closeInvoiceFinder}
        footer={null}
        destroyOnClose
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row gutter={8}>
            <Col span={10}>
              <Input
                allowClear
                placeholder="Search by reg, chassis, engine..."
                value={invoiceFinderQuery}
                onChange={(event) => setInvoiceFinderQuery(event.target.value)}
                onPressEnter={() => void searchInvoices()}
              />
            </Col>
            <Col span={6}>
              <Input
                allowClear
                placeholder="Invoice number"
                value={invoiceFinderInvoiceNo}
                onChange={(event) => setInvoiceFinderInvoiceNo(event.target.value)}
                onPressEnter={() => void searchInvoices()}
              />
            </Col>
            <Col span={4}>
              <Select
                value={invoiceFinderStatus}
                style={{ width: '100%' }}
                onChange={(value: InvoiceStatusFilter) => setInvoiceFinderStatus(value)}
                options={[
                  { value: 'ALL', label: 'All' },
                  { value: 'CONFIRMED', label: 'Confirmed' },
                  { value: 'CANCELLED', label: 'Cancelled' },
                  { value: 'DRAFT', label: 'Draft' }
                ]}
              />
            </Col>
            <Col span={4}>
              <Space>
                <Button type="primary" onClick={() => void searchInvoices()} loading={invoiceFinderLoading}>
                  Search
                </Button>
                <Button
                  onClick={() => {
                    setInvoiceFinderQuery('');
                    setInvoiceFinderInvoiceNo('');
                    setInvoiceFinderStatus('ALL');
                    void searchInvoices({
                      q: '',
                      invoiceNo: '',
                      status: 'ALL'
                    });
                  }}
                >
                  Clear
                </Button>
              </Space>
            </Col>
          </Row>

          {invoiceFinderFeedback ? <Alert type={invoiceFinderFeedback.type} showIcon message={invoiceFinderFeedback.message} /> : null}

          <Table
            rowKey="id"
            loading={invoiceFinderLoading}
            dataSource={invoiceFinderRows}
            virtual
            tableLayout="fixed"
            scroll={{ x: 1480, y: 420 }}
            pagination={{ pageSize: 8 }}
            columns={[
              {
                title: 'Invoice',
                width: 150,
                render: (_, row: InvoiceSearchRow) => <span style={{ whiteSpace: 'nowrap' }}>{row.invoiceNo}</span>
              },
              {
                title: 'Status',
                width: 150,
                render: (_, row: InvoiceSearchRow) => (
                  <Tag color={row.status === 'CANCELLED' ? 'red' : row.status === 'DRAFT' ? 'orange' : 'green'}>
                    {row.status}
                  </Tag>
                )
              },
              {
                title: 'Reg Number',
                width: 240,
                render: (_, row: InvoiceSearchRow) => {
                  const primary = getServiceInvoicePrimaryIdentity(row);
                  const secondary = getServiceInvoiceSecondaryIdentity(row);
                  return (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{primary}</Typography.Text>
                      {secondary ? <Typography.Text type="secondary">{secondary}</Typography.Text> : null}
                    </Space>
                  );
                }
              },
              {
                title: 'Chassis Number',
                width: 180,
                render: (_, row: InvoiceSearchRow) => (
                  <span style={{ whiteSpace: 'nowrap' }}>{row.serviceJob?.vehicleChassisNo ?? '-'}</span>
                )
              },
              {
                title: 'Date',
                width: 170,
                render: (_, row: InvoiceSearchRow) => dayjs(row.saleDate).format('YYYY-MM-DD HH:mm')
              },
              {
                title: 'Net',
                width: 120,
                render: (_, row: InvoiceSearchRow) => Number(row.netTotal ?? 0).toFixed(2)
              },
              {
                title: 'Due',
                width: 120,
                render: (_, row: InvoiceSearchRow) => Number(row.dueTotal ?? 0).toFixed(2)
              },
              {
                title: 'Return',
                width: 180,
                render: (_, row: InvoiceSearchRow) => {
                  const latestRequest = getLatestInvoiceReturnRequest(row);
                  return latestRequest ? (
                    <Tag color={returnRequestTagColor(latestRequest.status)}>
                      {latestRequest.requestNo} · {latestRequest.status}
                    </Tag>
                  ) : (
                    <Typography.Text type="secondary">-</Typography.Text>
                  );
                }
              },
              {
                title: 'Actions',
                width: 300,
                render: (_, row: InvoiceSearchRow) => (
                  <Space wrap size={8} className="app-table-action-group app-table-action-group--invoice">
                    <Button size="small" style={{ minWidth: 72 }} onClick={() => void openInvoiceView(row.id)}>
                      View
                    </Button>
                    <Button size="small" style={{ minWidth: 72 }} onClick={() => openPrintDocument(`/sales/${row.id}/print`)}>
                      Print
                    </Button>
                    {canRequestInvoiceReturn ? (
                      <Button
                        size="small"
                        danger
                        style={{ minWidth: 130 }}
                        disabled={row.status === 'CANCELLED' || row.status === 'DRAFT' || getLatestInvoiceReturnRequest(row)?.status === 'REQUESTED'}
                        onClick={() => {
                          setInvoiceReturnTarget(row);
                          setInvoiceReturnReason('');
                          setInvoiceReturnFeedback(null);
                          setInvoiceReturnQtyByItemId(
                            Object.fromEntries(
                              (row.items ?? []).map((item) => [item.id, 0])
                            )
                          );
                        }}
                      >
                        {getLatestInvoiceReturnRequest(row)?.status === 'REQUESTED' ? 'Return Pending' : 'Request Return'}
                      </Button>
                    ) : null}
                  </Space>
                )
              }
            ]}
          />
        </Space>
      </Modal>

      <Modal
        open={invoiceViewOpen}
        title={
          invoiceViewTarget
            ? `Invoice View - ${invoiceViewTarget.invoiceNo}${invoiceViewTarget.serviceJob?.vehicleRegistrationNo ? ` | ${invoiceViewTarget.serviceJob.vehicleRegistrationNo}` : ''}`
            : 'Invoice View'
        }
        width={980}
        footer={[
          <Button
            key="close"
            onClick={() => {
              setInvoiceViewOpen(false);
              setInvoiceViewTarget(null);
              setInvoiceViewFeedback(null);
            }}
          >
            Close
          </Button>,
          <Button
            key="print"
            type="primary"
            disabled={!invoiceViewTarget}
            onClick={() => {
              if (invoiceViewTarget) {
                void openPrintDocument(`/sales/${invoiceViewTarget.id}/print`);
              }
            }}
          >
            Print Invoice
          </Button>
        ]}
        onCancel={() => {
          setInvoiceViewOpen(false);
          setInvoiceViewTarget(null);
          setInvoiceViewFeedback(null);
        }}
        destroyOnClose
      >
        <Space direction="vertical" style={{ width: '100%' }} size={14}>
          {invoiceViewFeedback ? <Alert type={invoiceViewFeedback.type} showIcon message={invoiceViewFeedback.message} /> : null}
          {invoiceViewLoading ? (
            <Typography.Text type="secondary">Loading invoice details...</Typography.Text>
          ) : invoiceViewTarget ? (
            <>
              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Invoice">{invoiceViewTarget.invoiceNo}</Descriptions.Item>
                <Descriptions.Item label="Status">{invoiceViewTarget.status}</Descriptions.Item>
                <Descriptions.Item label="Reg Number">{getServiceInvoicePrimaryIdentity(invoiceViewTarget)}</Descriptions.Item>
                <Descriptions.Item label="Contact Name">{invoiceViewTarget.customer?.fullName?.trim() || '-'}</Descriptions.Item>
                <Descriptions.Item label="Shop">
                  {invoiceViewTarget.shop?.code ? `${invoiceViewTarget.shop.code} - ${invoiceViewTarget.shop.name ?? ''}` : '-'}
                </Descriptions.Item>
                <Descriptions.Item label="Date">{dayjs(invoiceViewTarget.saleDate).format('YYYY-MM-DD HH:mm')}</Descriptions.Item>
                <Descriptions.Item label="Price Tier">{invoiceViewTarget.pricingMode ?? 'RETAIL'}</Descriptions.Item>
                <Descriptions.Item label="Payment Method">{invoiceViewTarget.paymentMethod ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Job Card">{invoiceViewTarget.serviceJob?.jobNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Chassis No">{invoiceViewTarget.serviceJob?.vehicleChassisNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Vehicle Reg">{invoiceViewTarget.serviceJob?.vehicleRegistrationNo ?? '-'}</Descriptions.Item>
                <Descriptions.Item label="Phone">{invoiceViewTarget.customer?.phone?.trim() || '-'}</Descriptions.Item>
              </Descriptions>

              <Table
                rowKey="id"
                size="small"
                virtual
                pagination={false}
                scroll={{ x: 'max-content', y: 320 }}
                dataSource={invoiceViewTarget.items ?? []}
                columns={[
                  {
                    title: 'Item',
                    render: (_, row: InvoiceSearchItem) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text strong>{row.part?.code ? `${row.part.code} - ${row.description}` : row.description}</Typography.Text>
                        <Typography.Text type="secondary">
                          Qty {row.quantity} | Returned {Number(row.quantityReturned ?? 0)}
                        </Typography.Text>
                      </Space>
                    )
                  },
                  {
                    title: 'Unit Price',
                    width: 120,
                    render: (_, row: InvoiceSearchItem) => Number(row.unitPrice).toFixed(2)
                  },
                  {
                    title: 'Line Total',
                    width: 120,
                    render: (_, row: InvoiceSearchItem) => (Number(row.quantity) * Number(row.unitPrice)).toFixed(2)
                  }
                ]}
              />

              <Descriptions bordered size="small" column={2}>
                <Descriptions.Item label="Sub Total">{Number(invoiceViewTarget.subTotal ?? 0).toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="Discount">{Number(invoiceViewTarget.discountTotal ?? 0).toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="Tax">{Number(invoiceViewTarget.taxTotal ?? 0).toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="Net Total">{Number(invoiceViewTarget.netTotal ?? 0).toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="Paid">{Number(invoiceViewTarget.paidTotal ?? 0).toFixed(2)}</Descriptions.Item>
                <Descriptions.Item label="Due">{Number(invoiceViewTarget.dueTotal ?? 0).toFixed(2)}</Descriptions.Item>
              </Descriptions>

              {invoiceViewTarget.notes?.trim() ? (
                <div>
                  <Typography.Text type="secondary">Notes</Typography.Text>
                  <div>{invoiceViewTarget.notes}</div>
                </div>
              ) : null}
            </>
          ) : (
            <Alert type="warning" showIcon message="Invoice details are not available right now." />
          )}
        </Space>
      </Modal>

      <Modal
        open={Boolean(invoiceReturnTarget)}
        title={invoiceReturnTarget ? `Request Return Approval - ${invoiceReturnTarget.invoiceNo}` : 'Request Return Approval'}
        okText="Submit Return Request"
        okButtonProps={{ danger: true }}
        confirmLoading={invoiceReturnSubmitting}
        onOk={submitInvoiceReturn}
        onCancel={() => {
          if (invoiceReturnSubmitting) {
            return;
          }
          setInvoiceReturnTarget(null);
          setInvoiceReturnReason('');
          setInvoiceReturnQtyByItemId({});
          setInvoiceReturnFeedback(null);
        }}
        destroyOnClose
      >
        {invoiceReturnTarget ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            {invoiceReturnFeedback ? <Alert type={invoiceReturnFeedback.type} showIcon message={invoiceReturnFeedback.message} /> : null}
            <Typography.Text type="secondary">
              This creates an admin approval request first. Select one or more bill items and exact return qty. Inventory, accounts, and billing linkage reverse only after approval.
            </Typography.Text>
            <Table
              rowKey="id"
              size="small"
              virtual
              pagination={false}
              scroll={{ x: 'max-content', y: 320 }}
              dataSource={invoiceReturnTarget.items ?? []}
              columns={[
                {
                  title: 'Item',
                  render: (_, row: InvoiceSearchItem) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.part?.code ? `${row.part.code} - ${row.description}` : row.description}</Typography.Text>
                      <Typography.Text type="secondary">
                        Sold: {row.quantity} | Already Returned: {Number(row.quantityReturned ?? 0)} | Remaining: {getRemainingInvoiceReturnQty(row)}
                      </Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Unit Price',
                  width: 120,
                  render: (_, row: InvoiceSearchItem) => Number(row.unitPrice).toFixed(2)
                },
                {
                  title: 'Return Qty',
                  width: 140,
                  render: (_, row: InvoiceSearchItem) => {
                    const remaining = getRemainingInvoiceReturnQty(row);
                    return (
                      <InputNumber
                        min={0}
                        max={remaining}
                        disabled={remaining <= 0}
                        value={invoiceReturnQtyByItemId[row.id] ?? 0}
                        style={{ width: '100%' }}
                        onChange={(value) =>
                          setInvoiceReturnQtyByItemId((prev) => ({
                            ...prev,
                            [row.id]: Math.max(0, Math.min(Number(value ?? 0), remaining))
                          }))
                        }
                      />
                    );
                  }
                }
              ]}
            />
            <Input.TextArea
              rows={3}
              value={invoiceReturnReason}
              placeholder="Return reason (minimum 5 characters)"
              onChange={(event) => setInvoiceReturnReason(event.target.value)}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={platformJobModalOpen}
        title={
          selectedPlatformForJob
            ? `Assign Job Card to ${selectedPlatformForJob.name} (P-${String(selectedPlatformForJob.platformNo).padStart(2, '0')})`
            : 'Assign Job Card'
        }
        okText="Assign and Start Service"
        confirmLoading={platformJobSubmitting}
        onOk={assignJobToSelectedPlatform}
        onCancel={() => {
          setPlatformJobModalOpen(false);
          setSelectedPlatformForJob(null);
          platformJobForm.resetFields();
        }}
      >
        <Form form={platformJobForm} layout="vertical">
          <Form.Item
            name="jobId"
            label="Open Job Card"
            rules={[{ required: true, message: 'Select a job card to assign' }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              options={startableJobOptions.map((job) => ({
                ...job,
                label: `${job.label}${jobsById.get(job.value)?.vehicleRegistrationNo ? ` (${jobsById.get(job.value)?.vehicleRegistrationNo})` : ''}`
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={queueAssignModalOpen}
        title={queueAssignJob ? `Assign ${queueAssignJob.jobNo} to Platform` : 'Assign Job Card'}
        okText="Assign and Start Service"
        confirmLoading={queueAssignSubmitting}
        onOk={assignQueueJobToPlatform}
        onCancel={() => {
          setQueueAssignModalOpen(false);
          setQueueAssignJob(null);
          setQueueAssignPlatformId('');
          setPlatformAssignSearch('');
        }}
        width={820}
      >
        {queueAssignJob ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Card size="small" style={{ background: '#fff7e6', border: '1px solid #ffd591' }}>
              <Space direction="vertical" size={2}>
                <Typography.Text strong>{queueAssignJob.jobNo}</Typography.Text>
                <Typography.Text type="secondary">Reg: {getServiceVehiclePrimaryIdentity(queueAssignJob)}</Typography.Text>
                <Typography.Text type="secondary">
                  Chassis / Engine: {getServiceVehicleSecondaryIdentity(queueAssignJob) || 'N/A'}
                </Typography.Text>
              </Space>
            </Card>

            <Input.Search
              allowClear
              placeholder="Search platform no, name or mechanic..."
              value={platformAssignSearch}
              onChange={(event) => setPlatformAssignSearch(event.target.value)}
            />

            <Row gutter={[10, 10]}>
              {queueAssignPlatformOptions.length === 0 ? (
                <Col span={24}>
                  <Typography.Text type="secondary">No matching available platforms found.</Typography.Text>
                </Col>
              ) : (
                queueAssignPlatformOptions.map((platform) => (
                  <Col xs={24} sm={12} md={8} key={platform.id}>
                    <Card
                      size="small"
                      hoverable
                      onClick={() => setQueueAssignPlatformId(platform.id)}
                      style={{
                        background: queueAssignPlatformId === platform.id ? '#e6f4ff' : '#f6ffed',
                        border: `2px solid ${queueAssignPlatformId === platform.id ? '#1677ff' : '#52c41a'}`
                      }}
                    >
                      <Space direction="vertical" size={2}>
                        <Typography.Text strong>{`P-${String(platform.platformNo).padStart(2, '0')}`}</Typography.Text>
                        <Typography.Text>{platform.name}</Typography.Text>
                        <Typography.Text type="secondary">
                          Mechanic: {platform.assignedMechanic?.fullName ?? 'Unassigned'}
                        </Typography.Text>
                      </Space>
                    </Card>
                  </Col>
                ))
              )}
            </Row>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={quickJobModalOpen}
        title="Create Job Card (Quick)"
        width={920}
        okText="Create Job Card"
        confirmLoading={quickJobSubmitting}
        onOk={() => quickJobCardForm.submit()}
        onCancel={() => {
          setQuickJobModalOpen(false);
          quickJobCardForm.resetFields();
          setQuickJobError(null);
          setQuickLookupOptions([]);
        }}
      >
        <Form
          form={quickJobCardForm}
          layout="vertical"
          onFinish={createQuickJobCard}
          onFinishFailed={({ errorFields }) => {
            const firstError = errorFields[0]?.errors?.[0];
            if (firstError) {
              message.error(firstError);
            } else {
              message.error('Please fill the required fields');
            }
          }}
          onValuesChange={(changedValues) => {
            if ('vehicleChassisNo' in changedValues || 'vehicleEngineNo' in changedValues) {
              setQuickJobError(null);
              quickJobCardForm.setFields([
                { name: 'vehicleChassisNo', errors: [] },
                { name: 'vehicleEngineNo', errors: [] }
              ]);
            }
          }}
        >
          {quickJobError ? (
            <Alert type="error" showIcon message={quickJobError} style={{ marginBottom: 12 }} />
          ) : null}
          <Form.Item name="customerId" hidden>
            <Input />
          </Form.Item>

          <Row gutter={12}>
            <Col span={16}>
              <Form.Item
                name="lookupJobId"
                label="Find Existing Customer / Vehicle (Reg, Chassis, Engine, Name)"
                tooltip="Optional: search previous jobs to auto-fill customer and vehicle details."
              >
                <Select
                  showSearch
                  allowClear
                  filterOption={false}
                  optionFilterProp="label"
                  loading={quickLookupLoading}
                  onSearch={handleQuickCustomerLookupSearch}
                  onChange={(value) => {
                    if (!value) {
                      quickJobCardForm.setFieldsValue({ customerId: undefined });
                      return;
                    }
                    applyQuickLookup(String(value));
                  }}
                  options={quickLookupOptions.map((option) => ({
                    value: option.jobId,
                    label: `Reg: ${option.vehicleRegistrationNo ?? '-'} | Chassis: ${option.vehicleChassisNo ?? '-'} | Engine: ${option.vehicleEngineNo ?? '-'} | ${option.customerName}`
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="serviceTypeId"
                label="Service Type"
                rules={[{ required: true, message: 'Service Type is required' }]}
              >
                <Select showSearch optionFilterProp="label" options={serviceTypeOptions} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                name="vehicleRegistrationNo"
                label="Reg No."
                rules={[{ required: true, message: 'Reg No. is required' }]}
              >
                <Input placeholder="LEA-1234" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="vehicleModel"
                label="Vehicle Model"
                rules={[{ required: true, message: 'Vehicle Model is required' }]}
              >
                <Select showSearch optionFilterProp="label" options={VEHICLE_MODEL_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                name="customerName"
                label="Cust Name"
                rules={[{ required: true, message: 'Customer Name is required' }]}
              >
                <Input placeholder="Customer full name" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="customerPhone"
                label="Contact Number"
                rules={[
                  { required: true, message: 'Contact Number is required' },
                  { pattern: CUSTOMER_PHONE_REGEX, message: CUSTOMER_PHONE_MESSAGE }
                ]}
              >
                <Input
                  maxLength={12}
                  placeholder="0301-2345678"
                  onChange={(event) => {
                    quickJobCardForm.setFieldsValue({
                      customerPhone: formatCustomerPhoneInput(event.target.value)
                    });
                  }}
                />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item
                name="vehicleChassisNo"
                label="Chassis Number"
                rules={[{ required: true, message: 'Chassis Number is required' }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="vehicleEngineNo"
                label="Engine Number"
                rules={[{ required: true, message: 'Engine Number is required' }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="odometerKm"
                label="Odometer KM"
                rules={[{ required: true, message: 'Odometer KM is required' }]}
              >
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="vehicleMake" label="Vehicle Make">
                <Input placeholder="Honda" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="customerNotes"
                label="Customer Notes"
                rules={[{ required: true, message: 'Customer Notes are required' }]}
              >
                <Input placeholder="Complaint / required work..." />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      <Modal
        open={queueJobDetailsOpen}
        title={detailedQueueJob ? `Job Card ${detailedQueueJob.jobNo}` : 'Job Details'}
        width={860}
        footer={null}
        onCancel={() => {
          setQueueJobDetailsOpen(false);
          setSelectedQueueJobId(null);
        }}
      >
        {detailedQueueJob ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
                  <Descriptions bordered size="small" column={2}>
                    <Descriptions.Item label="Status">
                      <Tag color={detailedQueueJob.status === 'WAITING_BILL' ? 'gold' : detailedQueueJob.status === 'INSPECTION' ? 'cyan' : 'blue'}>
                        {detailedQueueJob.status}
                      </Tag>
                    </Descriptions.Item>
                    <Descriptions.Item label="Reg Number">{getServiceVehiclePrimaryIdentity(detailedQueueJob)}</Descriptions.Item>
                    <Descriptions.Item label="Customer Notes" span={2}>
                      {detailedQueueJob.customerNotes || 'No customer notes'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Opened At">
                      {dayjs(detailedQueueJob.openedAt).format('YYYY-MM-DD HH:mm:ss')}
                    </Descriptions.Item>
                    <Descriptions.Item label="In Shop">{formatElapsedFrom(detailedQueueJob.openedAt)}</Descriptions.Item>
                    <Descriptions.Item label="Vehicle Reg">{detailedQueueJob.vehicleRegistrationNo || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Vehicle">
                      {detailedQueueJob.vehicleType || 'N/A'} {detailedQueueJob.vehicleMake ?? ''} {detailedQueueJob.vehicleModel ?? ''}
                    </Descriptions.Item>
              <Descriptions.Item label="Chassis No">{detailedQueueJob.vehicleChassisNo || 'N/A'}</Descriptions.Item>
              <Descriptions.Item label="Engine No">{detailedQueueJob.vehicleEngineNo || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Date of Purchase">
                      {detailedQueueJob.vehiclePurchaseDate
                        ? dayjs(detailedQueueJob.vehiclePurchaseDate).format('YYYY-MM-DD')
                        : 'N/A'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Unassigned Time">{getJobTimeBreakdown(detailedQueueJob).unassigned}</Descriptions.Item>
                    <Descriptions.Item label="On Lift Time">{getJobTimeBreakdown(detailedQueueJob).onLift}</Descriptions.Item>
                    <Descriptions.Item label="Inspection Time">{getJobTimeBreakdown(detailedQueueJob).inspection}</Descriptions.Item>
              <Descriptions.Item label="Previous Platform">
                {detailedQueueJob.previousPlatform
                  ? `P-${String(detailedQueueJob.previousPlatform.platformNo).padStart(2, '0')} ${detailedQueueJob.previousPlatform.name}`
                  : 'Not Recorded'}
              </Descriptions.Item>
              <Descriptions.Item label="Waiting Bill Time">
                {detailedQueueJob.inspectionDoneAt
                  ? formatElapsedFrom(detailedQueueJob.inspectionDoneAt)
                  : detailedQueueJob.status === 'WAITING_BILL'
                    ? formatElapsedFrom(detailedQueueJob.inspectionAt)
                    : 'Not Waiting'}
              </Descriptions.Item>
                  <Descriptions.Item label="Bill Total">{queueJobGrandTotal.toFixed(2)}</Descriptions.Item>
                  <Descriptions.Item label="Parts Given (Qty)">{queueJobPartsIssuedQty}</Descriptions.Item>
                  <Descriptions.Item label="Parts Requested (Qty)">{queueJobPartsRequestedQty}</Descriptions.Item>
                  <Descriptions.Item label="Parts Return Pending (Qty)">{queueJobPartsReturnPendingQty}</Descriptions.Item>
                  <Descriptions.Item label="Services (Qty)">{queueJobLaborQty}</Descriptions.Item>
                </Descriptions>

                {hasOutstandingPartsDeskLines(detailedQueueJob) ? (
                  <Alert
                    type="warning"
                    showIcon
                    message="Parts Desk still has pending work on this bike"
                    description="Requested parts must be given, and return-pending parts must be verified by Parts Desk before billing."
                  />
                ) : detailedQueueJob.status === 'WAITING_BILL' ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Billing handoff is with Parts Desk"
                    description="Save Bill & Print and Nill Bill are handled from the Parts Desk billing queue. Parts/services editing is locked in waiting-bill stage until System Admin sends the bike back to the previous platform."
                  />
                ) : null}

                <Card size="small" style={{ background: '#fafafa', border: '1px solid #d9d9d9' }}>
                  <Space size={24} wrap>
                    <Typography.Text>Service Total: <Typography.Text strong>{queueJobLaborTotal.toFixed(2)}</Typography.Text></Typography.Text>
                    <Typography.Text>Parts Total: <Typography.Text strong>{queueJobPartsTotal.toFixed(2)}</Typography.Text></Typography.Text>
                    <Typography.Text>Bill Total: <Typography.Text strong>{queueJobGrandTotal.toFixed(2)}</Typography.Text></Typography.Text>
                  </Space>
                </Card>

            <Space wrap>
              <Dropdown
                menu={{
                  items: buildServiceJobPrintMenuItems(detailedQueueJob),
                  onClick: ({ key }) => handleServiceJobPrintMenuClick(detailedQueueJob, String(key))
                }}
                trigger={['click']}
              >
                <Button>Print</Button>
              </Dropdown>
              {detailedQueueJob.status === 'IN_PROGRESS' ? (
                <Button onClick={() => transferJobToInspection(detailedQueueJob)} loading={inspectionTransferJobId === detailedQueueJob.id}>
                  Move to Inspection
                </Button>
              ) : null}
              {isSystemAdmin && (detailedQueueJob.status === 'INSPECTION' || detailedQueueJob.status === 'WAITING_BILL') && !detailedQueueJob.sale ? (
                <Button onClick={() => returnJobToPreviousPlatform(detailedQueueJob)}>
                  Back to Previous Platform
                </Button>
              ) : null}
              {detailedQueueJob.status === 'INSPECTION' ? (
                <Button onClick={() => markInspectionDone(detailedQueueJob)} loading={inspectionDoneJobId === detailedQueueJob.id}>
                  Inspection Done
                </Button>
              ) : null}
              {canManagePartsDesk && !detailedQueueJob.sale?.id && detailedQueueJob.status === 'WAITING_BILL' ? (
                <Button onClick={() => openPartsDeskBillingQueue({ closeQueueDetails: true })}>Open Parts Desk</Button>
              ) : null}
            </Space>

            <Table
              size="small"
              virtual
              pagination={false}
              rowKey="id"
              scroll={{ x: 'max-content', y: 360 }}
              dataSource={queueJobIssuedItems}
              locale={{ emptyText: 'No issued items yet' }}
              columns={[
                {
                  title: 'Type',
                  render: (_, row) => (row.itemType === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>)
                },
                { title: 'Code', render: (_, row) => (row.itemType === 'PART' ? row.part?.code || '-' : '-') },
                {
                  title: 'Item',
                  render: (_, row) => (row.itemType === 'PART' ? row.part?.name || row.description : row.description)
                },
                {
                  title: 'Desk Status',
                  render: (_, row) =>
                    row.itemType === 'PART' ? getFulfillmentStatusTag(getPartFulfillmentStatus(row)) : <Tag color="blue">READY</Tag>
                },
                { title: 'Unit Price', render: (_, row) => Number(row.unitPrice).toFixed(2) },
                { title: 'Qty', render: (_, row) => Number(row.quantity).toFixed(2) },
                {
                  title: 'Warranty',
                  render: (_, row) =>
                    row.warrantySelected && Number(row.warrantyMonths ?? 0) > 0
                      ? `Yes (${row.warrantyProvider ?? '-'}${row.warrantyReason ? ` | ${row.warrantyReason}` : ''})`
                      : 'No'
                },
                {
                  title: 'Desk Notes',
                  render: (_, row) => row.partsDeskNotes || '-'
                },
                { title: 'Line Total', render: (_, row) => Number(row.lineTotal).toFixed(2) },
                ...(canEditDetailedQueueItems
                  ? [
                      {
                        title: 'Actions',
                        render: (_: unknown, row: NonNullable<Job['items']>[number]) => (
                          <Space size={6}>
                            <Button
                              size="small"
                              disabled={isReturnPendingPartLine(row)}
                              onClick={() => openIssuedItemEditor(detailedQueueJob, row)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="small"
                              danger
                              disabled={isReturnPendingPartLine(row)}
                              onClick={() => deleteIssuedItem(detailedQueueJob, row)}
                            >
                              Delete
                            </Button>
                          </Space>
                        )
                      }
                    ]
                  : [])
              ]}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={platformDetailsOpen}
        title={
          selectedPlatformForDetails
            ? `Platform ${selectedPlatformForDetails.name} (P-${String(selectedPlatformForDetails.platformNo).padStart(2, '0')})`
            : 'Platform Details'
        }
        width={960}
        footer={null}
        styles={{ body: { maxHeight: '74vh', overflowY: 'auto' } }}
        onCancel={() => {
          setPlatformDetailsOpen(false);
          setSelectedPlatformForDetails(null);
          setShowPlatformExtendedDetails(false);
        }}
      >
        {selectedPlatformForDetails ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Platform Status">{selectedPlatformForDetails.status}</Descriptions.Item>
              <Descriptions.Item label="Assigned Mechanic">
                {selectedPlatformForDetails.assignedMechanic?.fullName || 'Unassigned'}
              </Descriptions.Item>
              <Descriptions.Item label="Current Job Card">
                {selectedPlatformForDetails.activeJob?.jobNo || 'No active job'}
              </Descriptions.Item>
              <Descriptions.Item label="Reg Number">
                {getServiceVehiclePrimaryIdentity(detailedPlatformJob ?? selectedPlatformForDetails.activeJob)}
              </Descriptions.Item>
            </Descriptions>

            {detailedPlatformJob ? (
              <>
                <Descriptions bordered size="small" column={2}>
                  <Descriptions.Item label="Job Status">{detailedPlatformJob.status}</Descriptions.Item>
                  <Descriptions.Item label="In Shop">{formatElapsedFrom(detailedPlatformJob.openedAt)}</Descriptions.Item>
                  <Descriptions.Item label="Customer Notes" span={2}>
                    {detailedPlatformJob.customerNotes || 'No customer notes'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Vehicle">
                    {detailedPlatformJob.vehicleRegistrationNo || 'N/A'} / {detailedPlatformJob.vehicleModel || 'N/A'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Chassis / Engine">
                    {detailedPlatformJob.vehicleChassisNo || 'N/A'} / {detailedPlatformJob.vehicleEngineNo || 'N/A'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Service Items (Lines)">{detailedLaborItems.length}</Descriptions.Item>
                  <Descriptions.Item label="Service Items (Qty)">{detailedLaborQty}</Descriptions.Item>
                  <Descriptions.Item label="Parts Given (Lines)">{detailedGivenPartItems.length}</Descriptions.Item>
                  <Descriptions.Item label="Parts Given (Qty)">{detailedPartsIssuedQty}</Descriptions.Item>
                  <Descriptions.Item label="Parts Requested (Lines)">{detailedRequestedPartItems.length}</Descriptions.Item>
                  <Descriptions.Item label="Parts Requested (Qty)">{detailedPartsRequestedQty}</Descriptions.Item>
                  <Descriptions.Item label="Return Pending (Lines)">{detailedReturnPendingPartItems.length}</Descriptions.Item>
                  <Descriptions.Item label="Return Pending (Qty)">{detailedPartsReturnPendingQty}</Descriptions.Item>
                  <Descriptions.Item label="Bill Total">{detailedPlatformGrandTotal.toFixed(2)}</Descriptions.Item>
                </Descriptions>

                {hasOutstandingPartsDeskLines(detailedPlatformJob) ? (
                  <Alert
                    type="warning"
                    showIcon
                    message="Parts Desk still has pending work on this bike"
                    description="Requested parts must be given, and return-pending parts must be verified by Parts Desk before billing."
                  />
                ) : detailedPlatformJob.status === 'WAITING_BILL' ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Billing handoff is with Parts Desk"
                    description="Save Bill & Print and Nill Bill are handled from the Parts Desk billing queue. If anything must be edited, send the bike back to the previous platform first. Given/return checks still stay with Parts Desk."
                  />
                ) : null}

                <Space style={{ justifyContent: 'space-between', width: '100%' }}>
                  <Typography.Text type="secondary">
                    Opened: {dayjs(detailedPlatformJob.openedAt).format('YYYY-MM-DD HH:mm:ss')}
                  </Typography.Text>
                  <Button type="link" onClick={() => setShowPlatformExtendedDetails((value) => !value)}>
                    {showPlatformExtendedDetails ? 'Hide full vehicle details' : 'Show full vehicle details'}
                  </Button>
                </Space>

                {showPlatformExtendedDetails ? (
                  <Descriptions bordered size="small" column={2}>
                    <Descriptions.Item label="In Shop">{formatElapsedFrom(detailedPlatformJob.openedAt)}</Descriptions.Item>
                    <Descriptions.Item label="Vehicle Type">{detailedPlatformJob.vehicleType || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Vehicle Make">{detailedPlatformJob.vehicleMake || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Vehicle Year">{detailedPlatformJob.vehicleYear || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Date of Purchase">
                      {detailedPlatformJob.vehiclePurchaseDate
                        ? dayjs(detailedPlatformJob.vehiclePurchaseDate).format('YYYY-MM-DD')
                        : 'N/A'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Odometer Km">{detailedPlatformJob.odometerKm ?? 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Fuel Level">{detailedPlatformJob.fuelLevel || 'N/A'}</Descriptions.Item>
                    <Descriptions.Item label="Unassigned Time">{getJobTimeBreakdown(detailedPlatformJob).unassigned}</Descriptions.Item>
                    <Descriptions.Item label="On Lift Time">{getJobTimeBreakdown(detailedPlatformJob).onLift}</Descriptions.Item>
                    <Descriptions.Item label="Inspection Time">{getJobTimeBreakdown(detailedPlatformJob).inspection}</Descriptions.Item>
                    <Descriptions.Item label="Waiting Bill Time">
                      {detailedPlatformJob.inspectionDoneAt
                        ? formatElapsedFrom(detailedPlatformJob.inspectionDoneAt)
                        : detailedPlatformJob.status === 'WAITING_BILL'
                          ? formatElapsedFrom(detailedPlatformJob.inspectionAt)
                          : 'Not Waiting'}
                    </Descriptions.Item>
                  </Descriptions>
                ) : null}

                <Card size="small" style={{ background: '#fafafa', border: '1px solid #d9d9d9' }}>
                  <Space size={24} wrap>
                    <Typography.Text>Service Total: <Typography.Text strong>{detailedPlatformLaborTotal.toFixed(2)}</Typography.Text></Typography.Text>
                    <Typography.Text>Parts Total: <Typography.Text strong>{detailedPlatformPartsTotal.toFixed(2)}</Typography.Text></Typography.Text>
                    <Typography.Text>Bill Total: <Typography.Text strong>{detailedPlatformGrandTotal.toFixed(2)}</Typography.Text></Typography.Text>
                  </Space>
                </Card>

                <Space wrap>
                  <Dropdown
                    menu={{
                      items: buildServiceJobPrintMenuItems(detailedPlatformJob),
                      onClick: ({ key }) => handleServiceJobPrintMenuClick(detailedPlatformJob, String(key))
                    }}
                    trigger={['click']}
                  >
                    <Button>Print</Button>
                  </Dropdown>
                  {detailedPlatformJob.status === 'IN_PROGRESS' ? (
                    <Button
                      onClick={transferActivePlatformJobToInspection}
                      loading={inspectionTransferJobId === detailedPlatformJob.id}
                    >
                      Move to Inspection
                    </Button>
                  ) : null}
                  {detailedPlatformJob.status === 'INSPECTION' ? (
                    <Button
                      onClick={() => markInspectionDone(detailedPlatformJob)}
                      loading={inspectionDoneJobId === detailedPlatformJob.id}
                    >
                      Inspection Done
                    </Button>
                  ) : null}
                  {canManagePartsDesk && !detailedPlatformJob.sale?.id && detailedPlatformJob.status === 'WAITING_BILL' ? (
                    <Button onClick={() => openPartsDeskBillingQueue({ closePlatformDetails: true })}>Open Parts Desk</Button>
                  ) : null}
                </Space>

                {detailedPlatformJob.status === 'IN_PROGRESS' || detailedPlatformJob.status === 'OPEN' ? (
                  <Card size="small" title={`Issue Parts/Services to ${detailedPlatformJob.jobNo}`}>
                    <Form form={platformIssueForm} layout="vertical" onFinish={submitCombinedPlatformIssue}>
                      <Form.Item name="itemKey" label="Service / Part (Search)" rules={[{ required: true }]}>
                        <Select
                          ref={platformIssueSearchRef}
                          showSearch
                          autoFocus
                          optionFilterProp="label"
                          options={platformIssueCatalogOptions}
                          onChange={(value) => {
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
                        />
                      </Form.Item>
                      {selectedPlatformIssuePart ? (
                        <Space wrap size={8} style={{ marginTop: -4, marginBottom: 12 }}>
                          <Tag color={getPartAvailableQuantity(selectedPlatformIssuePart.id) > 0 ? 'green' : 'red'}>
                            Available {getPartAvailableQuantity(selectedPlatformIssuePart.id)}
                          </Tag>
                          <Tag color="blue">On Hand {Number(selectedPlatformIssuePart.stockQuantity ?? 0)}</Tag>
                          <Tag color={Number(selectedPlatformIssuePart.reservedQuantity ?? 0) > 0 ? 'gold' : 'default'}>
                            Reserved {Number(selectedPlatformIssuePart.reservedQuantity ?? 0)}
                          </Tag>
                        </Space>
                      ) : null}
                      {selectedPlatformIssueOption?.kind === 'PART' ? (
                        <Alert
                          type="info"
                          showIcon
                          style={{ marginBottom: 12 }}
                          message="This part will be requested from Parts Desk"
                          description="Stock leaves only after Parts Desk clicks GIVE. Billing will include only GIVEN part lines."
                        />
                      ) : null}

                      {selectedPlatformIssueOption?.kind === 'SERVICE' ? (
                        <Form.Item
                          name="description"
                          label="Service Description"
                          rules={[{ required: true, message: 'Enter service description' }]}
                        >
                          <Input placeholder="Oil change, tuning, brake adjustment..." />
                        </Form.Item>
                      ) : null}

                      {selectedPlatformIssueOption ? (
                        <>
                          <Form.Item
                            name="warrantySelected"
                            valuePropName="checked"
                            tooltip="Tick only when this issued line should carry warranty."
                          >
                            <Checkbox disabled={!selectedPlatformIssueSupportsWarranty}>Warranty for this issued line</Checkbox>
                          </Form.Item>
                          {!selectedPlatformIssueSupportsWarranty && selectedPlatformIssueOption.kind === 'PART' ? (
                            <Typography.Text type="secondary">
                              Warranty is disabled for this part in inventory master. Enable `Warranty Applicable` in Part setup.
                            </Typography.Text>
                          ) : null}
                          {platformIssueWarrantySelected ? (
                            <Row gutter={8}>
                              <Col span={10}>
                                <Form.Item
                                  name="warrantyProvider"
                                  label="Warranty Provider"
                                  rules={[{ required: true, message: 'Select provider' }]}
                                >
                                  <Select options={warrantyProviderOptions} />
                                </Form.Item>
                              </Col>
                              <Col span={14}>
                                <Form.Item name="warrantyReason" label="Reason">
                                  <Input placeholder="Optional warranty note..." />
                                </Form.Item>
                              </Col>
                            </Row>
                          ) : null}
                          {needsPlatformIssueWarrantyVerificationInputs ? (
                            <Row gutter={8}>
                              <Col span={8}>
                                <Form.Item
                                  name="vehicleChassisNo"
                                  label="Chassis No (for warranty)"
                                  rules={[{ required: true, message: 'Chassis Number is required for warranty' }]}
                                >
                                  <Input placeholder="Required for warranty" />
                                </Form.Item>
                              </Col>
                              <Col span={8}>
                                <Form.Item
                                  name="vehicleEngineNo"
                                  label="Engine No (for warranty)"
                                  rules={[{ required: true, message: 'Engine Number is required for warranty' }]}
                                >
                                  <Input placeholder="Required for warranty" />
                                </Form.Item>
                              </Col>
                              <Col span={8}>
                                <Form.Item
                                  name="vehiclePurchaseDate"
                                  label="Purchase Date (for warranty)"
                                  rules={[{ required: true, message: 'Date of Purchase is required for warranty' }]}
                                >
                                  <Input type="date" max={getTodayInputValue()} />
                                </Form.Item>
                              </Col>
                            </Row>
                          ) : null}
                        </>
                      ) : null}

                      <Row gutter={8}>
                        <Col span={12}>
                          <Form.Item name="unitPrice" label="Unit Price" rules={[{ required: true }]}>
                                <InputNumber
                                  min={0}
                                  style={{ width: '100%' }}
                                  disabled={Boolean(selectedPlatformIssueOption && platformIssueWarrantySelected)}
                                />
                              </Form.Item>
                        </Col>
                        <Col span={12}>
                          <Form.Item name="quantity" label="Qty" initialValue={1} rules={[{ required: true }]}>
                            <InputNumber min={1} style={{ width: '100%' }} />
                          </Form.Item>
                        </Col>
                      </Row>
                      <Button type="primary" htmlType="submit" loading={platformActionSubmitting} block>
                        {selectedPlatformIssueOption?.kind === 'PART' ? 'Request Part from Parts Desk' : 'Add Service Entry'}
                      </Button>
                    </Form>
                  </Card>
                ) : (
                  <Alert
                    type="info"
                    showIcon
                    message="This job is no longer in platform-work stage."
                    description={
                      detailedPlatformJob.status === 'WAITING_BILL'
                        ? 'Waiting-bill jobs are read-only here. Send the bike back to the previous platform to edit it, and keep all GIVE/RETURN verification with Parts Desk.'
                        : 'Parts/services entry is locked in inspection/completed states.'
                    }
                  />
                )}

                <Table
                  size="small"
                  virtual
                  pagination={false}
                  rowKey="id"
                  scroll={{ x: 'max-content', y: 360 }}
                  dataSource={detailedIssuedItems}
                  locale={{ emptyText: 'No issued items yet' }}
                  columns={[
                    {
                      title: 'Type',
                      render: (_, row) => (row.itemType === 'PART' ? <Tag color="geekblue">PART</Tag> : <Tag color="gold">SERVICE</Tag>)
                    },
                    {
                      title: 'Code',
                      render: (_, row) => (row.itemType === 'PART' ? row.part?.code || '-' : '-')
                    },
                    {
                      title: 'Description',
                      render: (_, row) => row.itemType === 'PART' ? row.part?.name || row.description : row.description
                    },
                    {
                      title: 'Desk Status',
                      render: (_, row) =>
                        row.itemType === 'PART' ? getFulfillmentStatusTag(getPartFulfillmentStatus(row)) : <Tag color="blue">READY</Tag>
                    },
                    {
                      title: 'Unit Price',
                      render: (_, row) => Number(row.unitPrice).toFixed(2)
                    },
                    {
                      title: 'Qty',
                      render: (_, row) => Number(row.quantity).toFixed(2)
                    },
                    {
                      title: 'Warranty',
                      render: (_, row) =>
                        row.warrantySelected && Number(row.warrantyMonths ?? 0) > 0
                          ? `Yes (${row.warrantyProvider ?? '-'}${row.warrantyReason ? ` | ${row.warrantyReason}` : ''})`
                          : 'No'
                    },
                    {
                      title: 'Line Total',
                      render: (_, row) => Number(row.lineTotal).toFixed(2)
                    },
                    {
                      title: 'Desk Notes',
                      render: (_, row) => row.partsDeskNotes || '-'
                    },
                    ...(canEditDetailedPlatformItems
                      ? [
                          {
                            title: 'Actions',
                            render: (_: unknown, row: NonNullable<Job['items']>[number]) => (
                              <Space size={6}>
                                <Button
                                  size="small"
                                  disabled={isReturnPendingPartLine(row)}
                                  onClick={() => openIssuedItemEditor(detailedPlatformJob, row)}
                                >
                                  Edit
                                </Button>
                                <Button
                                  size="small"
                                  danger
                                  disabled={isReturnPendingPartLine(row)}
                                  onClick={() => deleteIssuedItem(detailedPlatformJob, row)}
                                >
                                  Delete
                                </Button>
                              </Space>
                            )
                          }
                        ]
                      : [])
                  ]}
                />

              </>
            ) : (
              <Typography.Text type="secondary">
                No active job details on this platform right now.
              </Typography.Text>
            )}
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={campaignModalOpen}
        title={editingCampaign ? `Edit Campaign — ${editingCampaign.name}` : 'New Campaign'}
        okText={editingCampaign ? 'Save Changes' : 'Create Campaign'}
        confirmLoading={campaignModalSubmitting}
        onOk={submitCampaignForm}
        onCancel={closeCampaignModal}
        destroyOnClose
        width={600}
      >
        <Form form={campaignForm} layout="vertical" preserve={false}>
          <Form.Item name="name" label="Campaign Name" rules={[{ required: true, min: 2, max: 120, message: 'Name is required (2–120 chars)' }]}>
            <Input placeholder="e.g. Eid Discount, Summer Service Special" />
          </Form.Item>
          <Form.Item name="description" label="Description (optional)">
            <Input.TextArea rows={2} placeholder="Brief description shown to billing staff" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="discountType" label="Discount Type" rules={[{ required: true, message: 'Select a discount type' }]}>
                <Select
                  placeholder="Select type"
                  options={[
                    { value: 'FLAT_PERCENT', label: 'Flat % off entire bill' },
                    { value: 'LABOUR_PERCENT', label: '% off labour only' },
                    { value: 'PARTS_PERCENT', label: '% off parts only' },
                    { value: 'FREE_SERVICE', label: '100% free labour (Free Service)' }
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item
                name="discountValue"
                label="Discount %"
                rules={[{ required: true, type: 'number', min: 0, max: 100, message: 'Enter 0–100' }]}
                tooltip="For Free Service type this is ignored (always 100%)"
              >
                <InputNumber min={0} max={100} step={5} style={{ width: '100%' }} addonAfter="%" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="serviceTypeId" label="Limit to Service Type (optional)" tooltip="Leave blank to apply to all jobs">
            <Select
              allowClear
              placeholder="All service types"
              options={types.map((t) => ({ value: t.id, label: t.name }))}
            />
          </Form.Item>
          <Form.Item
            name="maxCapAmount"
            label="Maximum Discount Cap (optional)"
            tooltip="Total discount will be capped at this amount. Leave blank for no cap."
          >
            <InputNumber min={0} step={100} style={{ width: '100%' }} placeholder="e.g. 500 — leave blank for unlimited" addonBefore="PKR" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="startsAt" label="Starts At (optional)">
                <Input type="datetime-local" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="endsAt" label="Ends At (optional)">
                <Input type="datetime-local" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* Campaign Review Modal — System Admin approve/reject */}
      <Modal
        open={campaignReviewModalOpen}
        title={`Review Campaign — ${campaignReviewTarget?.name ?? ''}`}
        onCancel={() => {
          setCampaignReviewModalOpen(false);
          setCampaignReviewTarget(null);
          setCampaignReviewNotes('');
        }}
        footer={
          <Space>
            <Button
              onClick={() => {
                setCampaignReviewModalOpen(false);
                setCampaignReviewTarget(null);
                setCampaignReviewNotes('');
              }}
            >
              Cancel
            </Button>
            <Button danger loading={campaignReviewSubmitting} onClick={() => void submitCampaignReview('REJECT')}>
              Reject
            </Button>
            <Button type="primary" loading={campaignReviewSubmitting} onClick={() => void submitCampaignReview('APPROVE')}>
              Approve &amp; Activate
            </Button>
          </Space>
        }
        width={480}
        destroyOnClose
      >
        {campaignReviewTarget ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Descriptions size="small" column={1} bordered>
              <Descriptions.Item label="Type">{campaignReviewTarget.discountType.replace(/_/g, ' ')}</Descriptions.Item>
              <Descriptions.Item label="Value">{campaignDiscountLabel(campaignReviewTarget)}</Descriptions.Item>
              {campaignReviewTarget.maxCapAmount != null && Number(campaignReviewTarget.maxCapAmount) > 0 ? (
                <Descriptions.Item label="Max Cap">PKR {Number(campaignReviewTarget.maxCapAmount).toFixed(2)}</Descriptions.Item>
              ) : null}
              {campaignReviewTarget.description ? (
                <Descriptions.Item label="Description">{campaignReviewTarget.description}</Descriptions.Item>
              ) : null}
            </Descriptions>
            <Form.Item label="Approval Notes (optional)" style={{ marginBottom: 0 }}>
              <Input.TextArea
                rows={3}
                placeholder="Optional note for the campaign creator..."
                value={campaignReviewNotes}
                onChange={(e) => setCampaignReviewNotes(e.target.value)}
              />
            </Form.Item>
          </Space>
        ) : null}
      </Modal>

      {/* Campaign Copy Modal — copy to another shop */}
      <Modal
        open={campaignCopyModalOpen}
        title={`Copy Campaign — ${campaignCopyTarget?.name ?? ''}`}
        okText="Copy to Shop (Pending Approval)"
        confirmLoading={campaignCopySubmitting}
        onOk={() => void submitCampaignCopy()}
        onCancel={() => {
          setCampaignCopyModalOpen(false);
          setCampaignCopyTarget(null);
          setCampaignCopyShopId('');
        }}
        width={440}
        destroyOnClose
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            The copied campaign will be created as <Tag color="gold">PENDING APPROVAL</Tag> in the target shop and must be approved by a System Admin before it becomes active.
          </Typography.Text>
          <Form.Item label="Target Shop" required style={{ marginBottom: 0 }}>
            <Select
              style={{ width: '100%' }}
              placeholder="Select target shop"
              value={campaignCopyShopId || undefined}
              onChange={(value) => setCampaignCopyShopId(value)}
              options={shops
                .filter((s) => s.id !== selectedShopId)
                .map((s) => ({ value: s.id, label: `${s.code} — ${s.name}` }))}
            />
          </Form.Item>
        </Space>
      </Modal>
    </>
  );
}
