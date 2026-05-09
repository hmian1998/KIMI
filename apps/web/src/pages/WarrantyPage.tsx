import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getApiErrorMessage } from '../api/client';
import { isWarrantyManagerDesignation } from '../constants/hr';
import { useAuth } from '../context/AuthContext';
import { openPrintDocument } from '../utils/print';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';

function formatDateTime(value?: string | null) {
  return value ? dayjs(value).format('DD MMM YYYY, hh:mm A') : '-';
}

function money(value?: number | string | null) {
  return Number(value ?? 0).toFixed(2);
}

function getWarrantyVehiclePrimaryIdentity(record?: any) {
  return (
    record?.serviceJob?.vehicleRegistrationNo?.trim() ||
    record?.vehicleRegistrationNo?.trim?.() ||
    record?.vehicleChassisNo?.trim() ||
    record?.vehicleEngineNo?.trim() ||
    record?.sale?.invoiceNo?.trim() ||
    'No reg no'
  );
}

function getWarrantyVehicleSecondaryIdentity(record?: any) {
  const primary = getWarrantyVehiclePrimaryIdentity(record);
  const secondaryValues = [record?.vehicleChassisNo?.trim(), record?.vehicleEngineNo?.trim()].filter(
    (value) => Boolean(value) && value !== primary
  );
  return secondaryValues.length > 0 ? secondaryValues.join(' | ') : null;
}

function getWarrantyClaimAhlId(claim?: any) {
  return claim?.ahlReferenceId || claim?.ahlSubmission?.ahlNo || '-';
}

function isOpenClaimStatus(status?: string) {
  return !['APPROVED', 'REJECTED', 'CLOSED'].includes((status ?? '').toUpperCase());
}

function claimStatusColor(status?: string) {
  switch ((status ?? '').toUpperCase()) {
    case 'RECEIVED':
      return 'orange';
    case 'DELIVERED':
      return 'green';
    case 'AHL_SUBMITTED':
      return 'blue';
    case 'AHL_PARTIAL':
      return 'gold';
    case 'CLOSED':
      return 'green';
    case 'APPROVED':
      return 'green';
    case 'REJECTED':
      return 'red';
    default:
      return 'default';
  }
}

function ahlStatusColor(status?: string) {
  switch ((status ?? '').toUpperCase()) {
    case 'CLOSED':
      return 'green';
    case 'PARTIAL':
      return 'gold';
    default:
      return 'blue';
  }
}

function getAhlSubmissionSummary(submission: any) {
  const claims = submission?.claims ?? [];
  const approvedQuantity = claims.reduce((sum: number, claim: any) => sum + Number(claim.ahlApprovedQuantity ?? 0), 0);
  const rejectedQuantity = claims.reduce((sum: number, claim: any) => sum + Number(claim.ahlRejectedQuantity ?? 0), 0);
  const reviewedClaims = claims.filter((claim: any) => ['APPROVED', 'REJECTED', 'AHL_PARTIAL', 'CLOSED'].includes(claim.status)).length;
  const pendingClaims = Math.max(claims.length - reviewedClaims, 0);
  const rejectedAmount = claims.reduce(
    (sum: number, claim: any) => sum + Number(claim.ahlRejectedQuantity ?? 0) * Number(claim.ahlUnitCost ?? 0),
    0
  );

  return {
    approvedQuantity,
    rejectedQuantity,
    pendingClaims,
    rejectedAmount,
    netReceivableAmount: Math.max(Number(submission?.receivableAmount ?? 0) - rejectedAmount, 0)
  };
}

interface WarrantyFeedback {
  type: 'error' | 'info' | 'warning' | 'success';
  message: string;
}

export function WarrantyPage() {
  const location = useLocation();
  const { user, selectedShopId, shops } = useAuth();
  const [warrantyForm] = Form.useForm();
  const [claimForm] = Form.useForm();
  const [reviewForm] = Form.useForm();
  const [ahlSubmissionForm] = Form.useForm();
  const [ahlReviewForm] = Form.useForm();
  const [customers, setCustomers] = useState<any[]>([]);
  const [parts, setParts] = useState<any[]>([]);
  const [serviceJobs, setServiceJobs] = useState<any[]>([]);
  const [warranties, setWarranties] = useState<any[]>([]);
  const [claims, setClaims] = useState<any[]>([]);
  const [ahlSubmissions, setAhlSubmissions] = useState<any[]>([]);
  const [warrantySearch, setWarrantySearch] = useState('');
  const [claimSearch, setClaimSearch] = useState('');
  const [ahlSubmissionSearch, setAhlSubmissionSearch] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceLookup, setInvoiceLookup] = useState<any | null>(null);
  const [invoiceLookupLoading, setInvoiceLookupLoading] = useState(false);
  const [claimReceiving, setClaimReceiving] = useState(false);
  const [invoiceClaimDrafts, setInvoiceClaimDrafts] = useState<Record<string, any>>({});
  const [selectedAhlClaimIds, setSelectedAhlClaimIds] = useState<React.Key[]>([]);
  const [submittingAhl, setSubmittingAhl] = useState(false);
  const [deliveringClaimId, setDeliveringClaimId] = useState<string | null>(null);
  const [ahlReviewTarget, setAhlReviewTarget] = useState<any | null>(null);
  const [claimDetailTarget, setClaimDetailTarget] = useState<any | null>(null);
  const [reviewingAhl, setReviewingAhl] = useState(false);
  const [pageFeedback, setPageFeedback] = useState<WarrantyFeedback | null>(null);
  const [invoiceDeskFeedback, setInvoiceDeskFeedback] = useState<WarrantyFeedback | null>(null);
  const [manualWarrantyFeedback, setManualWarrantyFeedback] = useState<WarrantyFeedback | null>(null);
  const [ahlReviewFeedback, setAhlReviewFeedback] = useState<WarrantyFeedback | null>(null);
  const [manualWarrantySetupOpen, setManualWarrantySetupOpen] = useState(false);
  const highlightedClaimId = useMemo(() => new URLSearchParams(location.search).get('highlightClaimId') ?? '', [location.search]);
  const autoOpenedClaimIdRef = useRef('');
  useEffect(() => {
    const nextSearch = new URLSearchParams(location.search).get('q') ?? '';
    setClaimSearch((current) => (current === nextSearch ? current : nextSearch));
  }, [location.search]);

  const selectedWarrantyServiceJobId = Form.useWatch('serviceJobId', warrantyForm);
  const selectedClaimWarrantyId = Form.useWatch('warrantyId', claimForm);
  const reviewedApprovedQuantity = Form.useWatch('approvedQuantity', ahlReviewForm);
  const reviewedRejectedQuantity = Form.useWatch('rejectedQuantity', ahlReviewForm);

  const selectedShop = useMemo(
    () => shops.find((shop) => shop.id === selectedShopId) ?? null,
    [shops, selectedShopId]
  );

  const selectedShopCode = (selectedShop?.code ?? '').trim().toUpperCase();
  const isMainStore = selectedShopCode === 'MAIN';
  const isMhStore = selectedShopCode === 'MH';
  const supportsInvoiceWarrantyDesk = isMainStore || isMhStore;
  const canReviewClaims =
    Boolean(user?.roles.includes('System Admin')) ||
    Boolean(user?.permissions.includes('warranty.manage') && isWarrantyManagerDesignation(user?.employeeProfile?.designation));
  const canReviewAhl = canReviewClaims;
  const customerOptions = useMemo(
    () =>
      sortByText(customers, (customer) => `${customer.code} - ${customer.businessName || customer.fullName}`).map((customer) => ({
        value: customer.id,
        label: `${customer.code} - ${customer.businessName || customer.fullName}`
      })),
    [customers]
  );
  const partOptions = useMemo(
    () =>
      sortByText(parts, (part) => part.name).map((part) => ({
        value: part.id,
        label: `${part.code} - ${part.name}`
      })),
    [parts]
  );
  const serviceJobOptions = useMemo(
    () =>
      sortByText(
        serviceJobs,
        (job) => `${job.jobNo} - ${job.vehicleRegistrationNo ?? job.vehicleChassisNo ?? 'No reg no'}`
      ).map((job) => ({
        value: job.id,
        label: `${job.jobNo} - ${job.vehicleRegistrationNo ?? job.vehicleChassisNo ?? 'No reg no'}`
      })),
    [serviceJobs]
  );
  const warrantyOptions = useMemo(
    () =>
      sortByText(
        warranties,
        (warranty) =>
          `${getWarrantyVehiclePrimaryIdentity(warranty)}${
            getWarrantyVehicleSecondaryIdentity(warranty) ? ` | ${getWarrantyVehicleSecondaryIdentity(warranty)}` : ''
          } | ${warranty.part?.code ?? 'PRD'} - ${warranty.part?.name ?? 'Part'} | ${warranty.status}`
      ).map((warranty) => ({
        value: warranty.id,
        label: `${getWarrantyVehiclePrimaryIdentity(warranty)}${
          getWarrantyVehicleSecondaryIdentity(warranty) ? ` | ${getWarrantyVehicleSecondaryIdentity(warranty)}` : ''
        } | ${warranty.part?.code ?? 'PRD'} - ${warranty.part?.name ?? 'Part'} | ${warranty.status}`
      })),
    [warranties]
  );
  const filteredWarranties = useMemo(() => {
    const searchTerm = warrantySearch.trim().toLowerCase();
    if (!searchTerm) {
      return warranties;
    }

    return warranties.filter((warranty) =>
      [
        warranty.part?.code,
        warranty.part?.name,
        warranty.sale?.invoiceNo,
        warranty.serviceJob?.jobNo,
        warranty.serviceJob?.vehicleRegistrationNo,
        warranty.serialNumber,
        warranty.vehicleChassisNo,
        warranty.vehicleEngineNo,
        warranty.status
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [warranties, warrantySearch]);

  const activeClaims = useMemo(() => claims.filter((claim) => isOpenClaimStatus(claim.status)), [claims]);

  const filteredClaims = useMemo(() => {
    const searchTerm = claimSearch.trim().toLowerCase();
    if (!searchTerm) {
      return activeClaims;
    }

    return activeClaims.filter((claim) =>
      [
        claim.claimNo,
        claim.warranty?.sale?.invoiceNo,
        claim.warranty?.serviceJob?.vehicleRegistrationNo,
        claim.warranty?.vehicleChassisNo,
        claim.warranty?.vehicleEngineNo,
        claim.warranty?.part?.code,
        claim.warranty?.part?.name,
        claim.issueDescription,
        claim.status,
        claim.ahlReferenceId,
        claim.ahlSubmission?.ahlNo
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [activeClaims, claimSearch]);

  const reviewableClaims = useMemo(
    () => claims.filter((claim) => ['SUBMITTED', 'RECEIVED'].includes(String(claim.status).toUpperCase())),
    [claims]
  );
  const reviewableClaimOptions = useMemo(
    () =>
      sortByText(
        reviewableClaims,
        (claim) =>
          `${claim.claimNo} - ${getWarrantyVehiclePrimaryIdentity(claim.warranty)}${
            getWarrantyClaimAhlId(claim) !== '-' ? ` - AHL ${getWarrantyClaimAhlId(claim)}` : ''
          } - ${claim.status}`
      ).map((claim) => ({
        value: claim.id,
        label: `${claim.claimNo} - ${getWarrantyVehiclePrimaryIdentity(claim.warranty)}${
          getWarrantyClaimAhlId(claim) !== '-' ? ` - AHL ${getWarrantyClaimAhlId(claim)}` : ''
        } - ${claim.status}`
      })),
    [reviewableClaims]
  );

  const deliveredClaimsReadyForAhl = useMemo(
    () =>
      claims.filter(
        (claim) =>
          claim.status === 'DELIVERED' &&
          !claim.ahlSubmissionId &&
          claim.warranty?.part &&
          claim.warranty?.sale?.invoiceNo
      ),
    [claims]
  );

  const selectedDeliveredClaims = useMemo(
    () => deliveredClaimsReadyForAhl.filter((claim) => selectedAhlClaimIds.includes(claim.id)),
    [deliveredClaimsReadyForAhl, selectedAhlClaimIds]
  );

  const selectedAhlReferenceIds = useMemo(
    () =>
      Array.from(
        new Set(
          selectedDeliveredClaims
            .map((claim) => String(claim.ahlReferenceId ?? '').trim().toUpperCase())
            .filter(Boolean)
        )
      ),
    [selectedDeliveredClaims]
  );

  const selectedAhlReferenceId = selectedAhlReferenceIds.length === 1 ? selectedAhlReferenceIds[0] : undefined;
  const hasSelectedAhlReferenceConflict = selectedAhlReferenceIds.length > 1;

  const filteredAhlSubmissions = useMemo(() => {
    const searchTerm = ahlSubmissionSearch.trim().toLowerCase();
    if (!searchTerm) {
      return ahlSubmissions;
    }

    return ahlSubmissions.filter((submission) =>
      [
        submission.ahlNo,
        submission.notes,
        submission.status,
        ...(submission.claims ?? []).flatMap((claim: any) => [
          claim.claimNo,
          claim.warranty?.sale?.invoiceNo,
          claim.ahlReferenceId,
          claim.warranty?.serviceJob?.vehicleRegistrationNo,
          claim.warranty?.part?.code,
          claim.warranty?.part?.name
        ])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [ahlSubmissionSearch, ahlSubmissions]);

  const selectedWarrantyServiceJob = useMemo(
    () => serviceJobs.find((job) => job.id === selectedWarrantyServiceJobId) ?? null,
    [selectedWarrantyServiceJobId, serviceJobs]
  );

  const selectedClaimWarranty = useMemo(
    () => warranties.find((warranty) => warranty.id === selectedClaimWarrantyId) ?? null,
    [selectedClaimWarrantyId, warranties]
  );

  const ahlReviewSummary = useMemo(() => {
    if (!ahlReviewTarget) {
      return null;
    }

    const claimedQuantity = Number(ahlReviewTarget.quantityClaimed ?? 0);
    const approvedQuantity = Number(reviewedApprovedQuantity ?? 0);
    const rejectedQuantity = Number(reviewedRejectedQuantity ?? 0);
    const remainingQuantity = claimedQuantity - approvedQuantity - rejectedQuantity;
    const unitCost = Number(ahlReviewTarget.ahlUnitCost ?? ahlReviewTarget.warranty?.part?.purchasePrice ?? 0);

    return {
      claimedQuantity,
      approvedQuantity,
      rejectedQuantity,
      remainingQuantity,
      unitCost,
      approvedAmount: approvedQuantity * unitCost,
      rejectedAmount: rejectedQuantity * unitCost
    };
  }, [ahlReviewTarget, reviewedApprovedQuantity, reviewedRejectedQuantity]);

  useEffect(() => {
    if (!selectedShopId || !highlightedClaimId) {
      return;
    }

    const autoOpenKey = `${selectedShopId}:${highlightedClaimId}`;
    if (autoOpenedClaimIdRef.current === autoOpenKey) {
      return;
    }

    const match = claims.find((claim) => claim.id === highlightedClaimId);
    if (!match) {
      return;
    }

    autoOpenedClaimIdRef.current = autoOpenKey;
    setClaimDetailTarget(match);
  }, [claims, highlightedClaimId, selectedShopId]);

  useEffect(() => {
    if (!claimDetailTarget) {
      return;
    }

    const refreshedClaim = claims.find((claim) => claim.id === claimDetailTarget.id);
    if (!refreshedClaim) {
      setClaimDetailTarget(null);
      return;
    }

    if (refreshedClaim !== claimDetailTarget) {
      setClaimDetailTarget(refreshedClaim);
    }
  }, [claimDetailTarget, claims]);

  const load = async () => {
    if (!selectedShopId) {
      return;
    }

    try {
      const requests = [
        api.get('/customers', { params: { shopId: selectedShopId, lookup: 'true' } }),
        api.get('/inventory/parts', { params: { shopId: selectedShopId, lookup: 'true' } }),
        api.get('/warranties', { params: { shopId: selectedShopId } }),
        api.get('/warranties/claims', { params: { shopId: selectedShopId } })
      ];

      if (selectedShop?.supportsServices) {
        requests.push(api.get('/services/jobs', { params: { shopId: selectedShopId } }));
      }

      if (isMainStore) {
        requests.push(api.get('/warranties/ahl-submissions', { params: { shopId: selectedShopId } }));
      }

      const responses = await Promise.all(requests);
      const [customerRes, partRes, warrantyRes, claimRes, maybeJobsRes, maybeAhlRes] = responses;

      setCustomers(customerRes.data);
      setParts(partRes.data);
      setWarranties(warrantyRes.data);
      setClaims(claimRes.data);
      setServiceJobs(selectedShop?.supportsServices ? (maybeJobsRes as any)?.data ?? [] : []);
      setAhlSubmissions(isMainStore ? ((selectedShop?.supportsServices ? maybeAhlRes : maybeJobsRes) as any)?.data ?? [] : []);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load warranty data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    if (!selectedWarrantyServiceJob) {
      warrantyForm.setFieldsValue({
        vehicleChassisNo: undefined,
        vehicleEngineNo: undefined,
        vehiclePurchaseDate: undefined
      });
      return;
    }

    warrantyForm.setFieldsValue({
      vehicleChassisNo: selectedWarrantyServiceJob.vehicleChassisNo ?? undefined,
      vehicleEngineNo: selectedWarrantyServiceJob.vehicleEngineNo ?? undefined,
      vehiclePurchaseDate: selectedWarrantyServiceJob.vehiclePurchaseDate
        ? dayjs(selectedWarrantyServiceJob.vehiclePurchaseDate).format('YYYY-MM-DD')
        : undefined
    });
  }, [selectedWarrantyServiceJob, warrantyForm]);

  useEffect(() => {
    if (!selectedClaimWarranty) {
      claimForm.setFieldsValue({
        ahlReferenceId: undefined,
        verifyVehicleChassisNo: undefined,
        verifyVehicleEngineNo: undefined,
        verifyVehiclePurchaseDate: undefined
      });
      return;
    }

    claimForm.setFieldsValue({
      ahlReferenceId: undefined,
      verifyVehicleChassisNo:
        selectedClaimWarranty.vehicleChassisNo ?? selectedClaimWarranty.serviceJob?.vehicleChassisNo ?? undefined,
      verifyVehicleEngineNo:
        selectedClaimWarranty.vehicleEngineNo ?? selectedClaimWarranty.serviceJob?.vehicleEngineNo ?? undefined,
      verifyVehiclePurchaseDate: selectedClaimWarranty.vehiclePurchaseDate
        ? dayjs(selectedClaimWarranty.vehiclePurchaseDate).format('YYYY-MM-DD')
        : undefined
    });
  }, [claimForm, selectedClaimWarranty]);

  useEffect(() => {
    if (selectedAhlReferenceId) {
      ahlSubmissionForm.setFieldsValue({ ahlNo: selectedAhlReferenceId });
      return;
    }

    if (selectedAhlClaimIds.length === 0) {
      ahlSubmissionForm.setFieldsValue({ ahlNo: undefined });
    }
  }, [ahlSubmissionForm, selectedAhlClaimIds.length, selectedAhlReferenceId]);

  const lookupInvoice = async (nextInvoiceNo?: string) => {
    const targetInvoiceNo = (nextInvoiceNo ?? invoiceNo).trim();
    if (!selectedShopId || !targetInvoiceNo) {
      message.error('Enter invoice number');
      return;
    }

    setInvoiceLookupLoading(true);
    setInvoiceDeskFeedback(null);
    try {
      const response = await api.get('/warranties/invoice-lookup', {
        params: {
          shopId: selectedShopId,
          invoiceNo: targetInvoiceNo
        }
      });
      setInvoiceLookup(response.data);
      setInvoiceClaimDrafts(
        Object.fromEntries(
          (response.data.items ?? []).map((item: any) => [
            item.saleItemId,
            {
              selected: false,
              quantityClaimed: item.quantityAvailableToClaim > 0 ? 1 : 0,
              issueDescription: '',
              receivedNotes: ''
            }
          ])
        )
      );
    } catch (error: any) {
      setInvoiceLookup(null);
      setInvoiceClaimDrafts({});
      const detail = getApiErrorMessage(error, 'Failed to find invoice');
      setInvoiceDeskFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setInvoiceLookupLoading(false);
    }
  };

  const receiveSelectedInvoiceClaims = async () => {
    if (!selectedShopId || !invoiceLookup) {
      return;
    }

    const selectedItems = (invoiceLookup.items ?? [])
      .map((item: any) => ({ item, draft: invoiceClaimDrafts[item.saleItemId] }))
      .filter((entry: any) => entry.draft?.selected);

    if (selectedItems.length === 0) {
      message.error('Select at least one invoice line to receive');
      return;
    }

    for (const entry of selectedItems) {
      const qty = Number(entry.draft.quantityClaimed ?? 0);
      if (qty <= 0 || qty > Number(entry.item.quantityAvailableToClaim ?? 0)) {
        message.error(`Set a valid claim qty for ${entry.item.part?.code ?? entry.item.description}`);
        return;
      }
      if (!String(entry.draft.issueDescription ?? '').trim() || String(entry.draft.issueDescription ?? '').trim().length < 5) {
        message.error(`Issue details are required for ${entry.item.part?.code ?? entry.item.description}`);
        return;
      }
    }

    setClaimReceiving(true);
    setInvoiceDeskFeedback(null);
    try {
      await api.post('/warranties/claims/receive-from-invoice', {
        shopId: selectedShopId,
        saleId: invoiceLookup.id,
        items: selectedItems.map((entry: any) => ({
          saleItemId: entry.item.saleItemId,
          quantityClaimed: Number(entry.draft.quantityClaimed),
          issueDescription: String(entry.draft.issueDescription).trim(),
          receivedNotes: String(entry.draft.receivedNotes ?? '').trim() || undefined
        }))
      });
      message.success('Warranty claim received');
      setInvoiceDeskFeedback({ type: 'success', message: 'Warranty claim received successfully.' });
      await load();
      await lookupInvoice(invoiceLookup.invoiceNo);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to receive warranty claim');
      setInvoiceDeskFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setClaimReceiving(false);
    }
  };

  const deliverClaim = async (claimId: string) => {
    setDeliveringClaimId(claimId);
    setInvoiceDeskFeedback(null);
    try {
      await api.patch(`/warranties/claims/${claimId}/deliver`, {});
      message.success('Replacement delivered');
      setInvoiceDeskFeedback({ type: 'success', message: 'Replacement delivered and stock adjusted.' });
      await load();
      if (invoiceLookup?.invoiceNo) {
        await lookupInvoice(invoiceLookup.invoiceNo);
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to deliver replacement');
      setInvoiceDeskFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setDeliveringClaimId(null);
    }
  };

  const submitAhl = async (values: any) => {
    if (!selectedShopId) {
      return;
    }

    if (selectedAhlClaimIds.length === 0) {
      message.error('Select delivered claims first');
      return;
    }

    if (hasSelectedAhlReferenceConflict) {
      const detail = 'Selected claims have different AHL IDs. Submit one AHL ID batch at a time.';
      setInvoiceDeskFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setSubmittingAhl(true);
    setInvoiceDeskFeedback(null);
    try {
      await api.post('/warranties/ahl-submissions', {
        shopId: selectedShopId,
        ahlNo: values.ahlNo,
        notes: values.notes,
        claimIds: selectedAhlClaimIds
      });
      message.success('AHL submission recorded');
      ahlSubmissionForm.resetFields();
      setSelectedAhlClaimIds([]);
      setInvoiceDeskFeedback({ type: 'success', message: 'AHL batch submitted successfully.' });
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to submit AHL batch');
      setInvoiceDeskFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setSubmittingAhl(false);
    }
  };

  const openAhlReview = (claim: any) => {
    setAhlReviewFeedback(null);
    setAhlReviewTarget(claim);
    ahlReviewForm.setFieldsValue({
      approvedQuantity: Number(claim.quantityClaimed ?? 0),
      rejectedQuantity: 0,
      reviewNotes: ''
    });
  };

  const openClaimDetail = (claim: any) => {
    setClaimDetailTarget(claim);
  };

  const printClaim = (claimId: string) => {
    void openPrintDocument(`/warranties/claims/${claimId}/print`);
  };

  const submitAhlReview = async (values: any) => {
    if (!ahlReviewTarget) {
      return;
    }

    const claimedQuantity = Number(ahlReviewTarget.quantityClaimed ?? 0);
    const approvedQuantity = Number(values.approvedQuantity ?? 0);
    const rejectedQuantity = Number(values.rejectedQuantity ?? 0);

    if (approvedQuantity + rejectedQuantity !== claimedQuantity) {
      const detail = `Approved qty + rejected qty must exactly match claimed qty ${claimedQuantity}.`;
      setAhlReviewFeedback({ type: 'error', message: detail });
      message.error(detail);
      return;
    }

    setReviewingAhl(true);
    setAhlReviewFeedback(null);
    try {
      const response = await api.patch(
        `/warranties/ahl-submissions/${ahlReviewTarget.ahlSubmissionId}/claims/${ahlReviewTarget.id}/review`,
        values
      );
      const submissionStatus = response.data?.submissionStatus;
      const remainingClaimsToReview = Number(response.data?.remainingClaimsToReview ?? 0);
      const rejectedAmount = Number(response.data?.rejectedAmount ?? 0);
      const batchApprovedQuantity = Number(response.data?.batchApprovedQuantity ?? 0);
      const batchRejectedQuantity = Number(response.data?.batchRejectedQuantity ?? 0);
      const batchRejectedAmount = Number(response.data?.batchRejectedAmount ?? rejectedAmount);
      const netReceivableAmount = Number(response.data?.netReceivableAmount ?? 0);
      const summaryMessage =
        submissionStatus === 'CLOSED'
          ? `AHL review saved. This batch is now fully closed. Net receivable ${money(netReceivableAmount)}.`
          : submissionStatus === 'PARTIAL'
            ? remainingClaimsToReview > 0
              ? `AHL review saved. Batch is partial and ${remainingClaimsToReview} claim(s) still need review. Approved qty ${batchApprovedQuantity}, rejected qty ${batchRejectedQuantity}.`
              : `AHL review saved. Batch is partial after rejected adjustments of ${money(batchRejectedAmount)}. Net receivable ${money(netReceivableAmount)}.`
            : 'AHL review saved successfully.';
      message.success(summaryMessage);
      setAhlReviewFeedback({ type: 'success', message: summaryMessage });
      setInvoiceDeskFeedback({ type: 'success', message: summaryMessage });
      setAhlReviewTarget(null);
      ahlReviewForm.resetFields();
      await load();
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to save AHL review');
      setAhlReviewFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setReviewingAhl(false);
    }
  };

  useEffect(() => {
    load();
  }, [selectedShopId, selectedShop?.supportsServices, isMainStore]);

  useEffect(() => {
    setInvoiceLookup(null);
    setInvoiceClaimDrafts({});
    setSelectedAhlClaimIds([]);
    setInvoiceNo('');
    setPageFeedback(null);
    setInvoiceDeskFeedback(null);
    setManualWarrantyFeedback(null);
    setAhlReviewFeedback(null);
  }, [selectedShopId]);

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <Typography.Title level={3} style={{ marginBottom: 0 }}>
          Warranty Management
        </Typography.Title>
        {!supportsInvoiceWarrantyDesk ? (
          <Button type="primary" onClick={() => setManualWarrantySetupOpen(true)}>
            Open Warranty Setup
          </Button>
        ) : null}
      </div>
      {pageFeedback ? (
        <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} />
      ) : null}
      <Typography.Paragraph type="secondary" style={{ maxWidth: 980 }}>
        {isMainStore
          ? 'MAIN uses invoice-based warranty claims with a full Receive -> Deliver -> AHL flow.'
          : isMhStore
            ? 'MH uses a simpler invoice-based warranty flow. AHL batching stays out of the daily counter workflow here.'
            : 'Service and other shops can keep using the manual warranty registration and claim review workflow.'}
      </Typography.Paragraph>

      {!supportsInvoiceWarrantyDesk ? (
        <Modal open={manualWarrantySetupOpen} title="Register Warranty" footer={null} onCancel={() => setManualWarrantySetupOpen(false)}>
          <Form
            form={warrantyForm}
            layout="vertical"
            initialValues={{ startDate: dayjs().format('YYYY-MM-DD') }}
            onFinish={async (values) => {
              setManualWarrantyFeedback(null);
              try {
                await api.post('/warranties', {
                  ...values,
                  shopId: selectedShopId,
                  startDate: new Date(values.startDate).toISOString(),
                  vehiclePurchaseDate: values.vehiclePurchaseDate
                    ? new Date(values.vehiclePurchaseDate).toISOString()
                    : undefined
                });
                message.success('Warranty registered');
                warrantyForm.resetFields();
                warrantyForm.setFieldsValue({ startDate: dayjs().format('YYYY-MM-DD') });
                setManualWarrantyFeedback({ type: 'success', message: 'Warranty registered successfully.' });
                setManualWarrantySetupOpen(false);
                load();
              } catch (error) {
                const detail = getApiErrorMessage(error, 'Failed to register warranty');
                setManualWarrantyFeedback({ type: 'error', message: detail });
                message.error(detail);
              }
            }}
          >
            {manualWarrantyFeedback ? (
              <Alert style={{ marginBottom: 12 }} type={manualWarrantyFeedback.type} showIcon message={manualWarrantyFeedback.message} />
            ) : null}
            <Form.Item name="customerId" label="Customer" rules={[{ required: true }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={customerOptions}
              />
            </Form.Item>
            <Form.Item name="partId" label="Part" rules={[{ required: true }]}>
              <Select
                showSearch
                optionFilterProp="label"
                options={partOptions}
              />
            </Form.Item>
            {selectedShop?.supportsServices ? (
              <Form.Item name="serviceJobId" label="Service Job (Optional)">
                <Select
                  allowClear
                  showSearch
                  optionFilterProp="label"
                  options={serviceJobOptions}
                />
              </Form.Item>
            ) : null}
            <Form.Item name="startDate" label="Start Date" rules={[{ required: true }]}>
              <Input type="date" max={dayjs().format('YYYY-MM-DD')} />
            </Form.Item>
            <Form.Item name="months" label="Warranty Months" rules={[{ required: true }]}>
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="serialNumber" label="Serial Number" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
              <Input />
            </Form.Item>
            <Form.Item name="vehicleChassisNo" label="Chassis Number" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
              <Input />
            </Form.Item>
            <Form.Item name="vehicleEngineNo" label="Engine Number" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
              <Input />
            </Form.Item>
            <Form.Item name="vehiclePurchaseDate" label="Date of Purchase">
              <Input type="date" max={dayjs().format('YYYY-MM-DD')} />
            </Form.Item>
            <Button type="primary" htmlType="submit" block>
              Register
            </Button>
          </Form>
        </Modal>
      ) : null}

      {supportsInvoiceWarrantyDesk ? (
        <>
          <Card
            title={isMainStore ? 'Invoice Warranty Claim Desk' : 'Invoice Warranty Desk'}
            extra={
              <Space>
                <Input
                  placeholder="Enter invoice no"
                  value={invoiceNo}
                  onChange={(event) => setInvoiceNo(toUppercaseValue(event.target.value))}
                  style={{ width: 220 }}
                  onPressEnter={() => lookupInvoice()}
                />
                <Button type="primary" loading={invoiceLookupLoading} onClick={() => lookupInvoice()}>
                  Find Invoice
                </Button>
              </Space>
            }
          >
            {invoiceDeskFeedback ? (
              <Alert style={{ marginBottom: 16 }} type={invoiceDeskFeedback.type} showIcon message={invoiceDeskFeedback.message} />
            ) : null}
            {invoiceLookup ? (
              <>
                <Descriptions bordered size="small" column={2} style={{ marginBottom: 16 }}>
                  <Descriptions.Item label="Invoice">{invoiceLookup.invoiceNo}</Descriptions.Item>
                  <Descriptions.Item label="Date">{formatDateTime(invoiceLookup.saleDate)}</Descriptions.Item>
                  <Descriptions.Item label="Business">
                    {invoiceLookup.customer?.businessName || invoiceLookup.customer?.fullName || '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Customer">
                    {invoiceLookup.customer?.fullName || '-'}
                  </Descriptions.Item>
                  <Descriptions.Item label="Contact">{invoiceLookup.customer?.phone || '-'}</Descriptions.Item>
                  <Descriptions.Item label="Payment">{invoiceLookup.paymentMethod || '-'}</Descriptions.Item>
                </Descriptions>
                {!invoiceLookup.customer ? (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message="This invoice has no customer-linked warranty record."
                    description="For MAIN and MH invoice warranty claims, the invoice needs a linked customer. If needed, register a manual warranty first."
                  />
                ) : null}
                <Table
                  rowKey="saleItemId"
                  virtual
                  pagination={false}
                  scroll={{ x: 'max-content', y: 360 }}
                  dataSource={invoiceLookup.items ?? []}
                  columns={[
                    {
                      title: 'Receive',
                      width: 90,
                      render: (_, row: any) => (
                        <input
                          type="checkbox"
                          checked={Boolean(invoiceClaimDrafts[row.saleItemId]?.selected)}
                          disabled={!row.eligible}
                          onChange={(event) =>
                            setInvoiceClaimDrafts((current) => ({
                              ...current,
                              [row.saleItemId]: {
                                ...current[row.saleItemId],
                                selected: event.target.checked
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Part',
                      render: (_, row: any) => (
                        <div>
                          <Typography.Text strong>{`${row.part?.code ?? '-'} - ${row.description}`}</Typography.Text>
                          {!row.eligible && row.eligibilityMessage ? (
                            <div>
                              <Typography.Text type="danger">{row.eligibilityMessage}</Typography.Text>
                            </div>
                          ) : null}
                        </div>
                      )
                    },
                    { title: 'Sold Qty', dataIndex: 'quantitySold', width: 90 },
                    { title: 'Claimed', dataIndex: 'quantityClaimed', width: 90 },
                    { title: 'Claimable', dataIndex: 'quantityAvailableToClaim', width: 100 },
                    {
                      title: 'Qty to Receive',
                      width: 130,
                      render: (_, row: any) => (
                        <InputNumber
                          min={1}
                          max={Number(row.quantityAvailableToClaim ?? 0)}
                          disabled={!invoiceClaimDrafts[row.saleItemId]?.selected || !row.eligible}
                          value={invoiceClaimDrafts[row.saleItemId]?.quantityClaimed}
                          onChange={(value) =>
                            setInvoiceClaimDrafts((current) => ({
                              ...current,
                              [row.saleItemId]: {
                                ...current[row.saleItemId],
                                quantityClaimed: Number(value ?? 0)
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Issue',
                      width: 240,
                      render: (_, row: any) => (
                        <Input
                          disabled={!invoiceClaimDrafts[row.saleItemId]?.selected || !row.eligible}
                          value={invoiceClaimDrafts[row.saleItemId]?.issueDescription}
                          placeholder="Describe the issue"
                          onChange={(event) =>
                            setInvoiceClaimDrafts((current) => ({
                              ...current,
                              [row.saleItemId]: {
                                ...current[row.saleItemId],
                                issueDescription: toUppercaseValue(event.target.value)
                              }
                            }))
                          }
                        />
                      )
                    },
                    {
                      title: 'Desk Notes',
                      width: 220,
                      render: (_, row: any) => (
                        <Input
                          disabled={!invoiceClaimDrafts[row.saleItemId]?.selected || !row.eligible}
                          value={invoiceClaimDrafts[row.saleItemId]?.receivedNotes}
                          placeholder="Optional receiving note"
                          onChange={(event) =>
                            setInvoiceClaimDrafts((current) => ({
                              ...current,
                              [row.saleItemId]: {
                                ...current[row.saleItemId],
                                receivedNotes: toUppercaseValue(event.target.value)
                              }
                            }))
                          }
                        />
                      )
                    }
                  ]}
                />
                <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end' }}>
                  <Button type="primary" loading={claimReceiving} onClick={receiveSelectedInvoiceClaims}>
                    Receive Selected Claims
                  </Button>
                </div>
              </>
            ) : (
              <Alert
                type="info"
                showIcon
                message={isMainStore ? 'Find an invoice to start the warranty process' : 'Find an invoice to receive a warranty claim'}
                description="Invoice claim intake starts here so the claim stays tied to the original bill line."
              />
            )}
          </Card>

          <Card
            title={isMainStore ? 'Warranty Claim Pipeline' : 'Warranty Claim Register'}
            style={{ marginTop: 16 }}
            extra={
              <Input.Search
                allowClear
                placeholder="Search claim, invoice, AHL ID, reg, chassis, part, status..."
                value={claimSearch}
                onChange={(event) => setClaimSearch(event.target.value)}
                style={{ width: 320 }}
              />
            }
          >
            <Table
              rowKey="id"
              virtual
              dataSource={filteredClaims}
              pagination={{ pageSize: 8 }}
              scroll={{ x: 'max-content', y: 440 }}
              rowClassName={(row) => (row.id === highlightedClaimId ? 'search-highlight-row' : '')}
              onRow={(row) => ({
                onClick: () => openClaimDetail(row),
                style: { cursor: 'pointer' }
              })}
              columns={[
                { title: 'Claim No', dataIndex: 'claimNo', width: 120 },
                { title: 'Invoice', render: (_, row) => row.warranty?.sale?.invoiceNo || '-' },
                {
                  title: 'Reg Number',
                  render: (_, row) => getWarrantyVehiclePrimaryIdentity(row.warranty)
                },
                { title: 'Part', render: (_, row) => `${row.warranty?.part?.code ?? '-'} - ${row.warranty?.part?.name ?? '-'}` },
                { title: 'Qty', dataIndex: 'quantityClaimed', width: 70 },
                { title: 'Issue', dataIndex: 'issueDescription' },
                { title: 'AHL ID', width: 130, render: (_, row) => getWarrantyClaimAhlId(row) },
                {
                  title: 'Status',
                  width: 120,
                  render: (_, row) => <Tag color={claimStatusColor(row.status)}>{row.status}</Tag>
                },
                { title: 'Received', width: 160, render: (_, row) => formatDateTime(row.receivedAt || row.claimDate) },
                { title: 'Delivered', width: 160, render: (_, row) => formatDateTime(row.deliveredAt) },
                {
                  title: 'Actions',
                  width: 320,
                  render: (_, row) => (
                    <Space wrap>
                      <Button
                        size="small"
                        onClick={(event) => {
                          event.stopPropagation();
                          openClaimDetail(row);
                        }}
                      >
                        View
                      </Button>
                      <Button
                        size="small"
                        onClick={(event) => {
                          event.stopPropagation();
                          printClaim(row.id);
                        }}
                      >
                        Print
                      </Button>
                      {row.status === 'RECEIVED' ? (
                        <Button
                          size="small"
                          type="primary"
                          loading={deliveringClaimId === row.id}
                          onClick={(event) => {
                            event.stopPropagation();
                            void deliverClaim(row.id);
                          }}
                        >
                          Deliver
                        </Button>
                      ) : null}
                      {isMainStore && row.status === 'AHL_SUBMITTED' && canReviewAhl ? (
                        <Button
                          size="small"
                          onClick={(event) => {
                            event.stopPropagation();
                            openAhlReview(row);
                          }}
                        >
                          AHL Review
                        </Button>
                      ) : null}
                    </Space>
                  )
                }
              ]}
            />
          </Card>

          {isMainStore ? (
            <>
              <Card title="Delivered Claims Ready for AHL" style={{ marginTop: 16 }}>
                <Form form={ahlSubmissionForm} layout="vertical" onFinish={submitAhl}>
                  <Row gutter={16}>
                    <Col span={8}>
                      <Form.Item
                        name="ahlNo"
                        label="AHL ID"
                        rules={[{ required: true }]}
                        getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                      >
                        <Input placeholder="AHL-#### or vendor ref" />
                      </Form.Item>
                    </Col>
                    <Col span={12}>
                      <Form.Item name="notes" label="Submission Notes" getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}>
                        <Input placeholder="Optional AHL submission note" />
                      </Form.Item>
                    </Col>
                    <Col span={4} style={{ display: 'flex', alignItems: 'end' }}>
                      <Button type="primary" htmlType="submit" loading={submittingAhl} block>
                        Submit to AHL
                      </Button>
                    </Col>
                  </Row>
                </Form>
                <Alert
                  style={{ marginBottom: 16 }}
                  type="info"
                  showIcon
                  message="AHL submission logic"
                  description="Select only the delivered claim lines you want to submit in this AHL batch. Mixed submissions are allowed, and later review can approve or reject each claim line separately."
                />
                {hasSelectedAhlReferenceConflict ? (
                  <Alert
                    style={{ marginBottom: 16 }}
                    type="warning"
                    showIcon
                    message="Selected claims have different AHL IDs"
                    description="Pick claims with the same AHL ID before submitting this batch."
                  />
                ) : null}
                <Table
                  rowKey="id"
                  virtual
                  dataSource={deliveredClaimsReadyForAhl}
                  pagination={false}
                  scroll={{ x: 'max-content', y: 360 }}
                  rowSelection={{
                    selectedRowKeys: selectedAhlClaimIds,
                    onChange: (keys) => setSelectedAhlClaimIds(keys)
                  }}
                  columns={[
                    { title: 'Claim No', dataIndex: 'claimNo', width: 120 },
                    { title: 'Invoice', render: (_, row) => row.warranty?.sale?.invoiceNo || '-' },
                    {
                      title: 'Reg Number',
                      render: (_, row) => getWarrantyVehiclePrimaryIdentity(row.warranty)
                    },
                    { title: 'AHL ID', width: 130, render: (_, row) => getWarrantyClaimAhlId(row) },
                    { title: 'Part', render: (_, row) => `${row.warranty?.part?.code ?? '-'} - ${row.warranty?.part?.name ?? '-'}` },
                    { title: 'Qty', dataIndex: 'quantityClaimed', width: 70 },
                    {
                      title: 'Expected Receivable',
                      width: 140,
                      render: (_, row) => money(Number(row.warranty?.part?.purchasePrice ?? 0) * Number(row.quantityClaimed ?? 0))
                    }
                  ]}
                />
              </Card>

              <Card
                title="AHL Submission Register"
                style={{ marginTop: 16 }}
                extra={
                  <Input.Search
                    allowClear
                    placeholder="Search AHL ID, claim no, reg, part..."
                    value={ahlSubmissionSearch}
                    onChange={(event) => setAhlSubmissionSearch(event.target.value)}
                    style={{ width: 320 }}
                  />
                }
              >
                <Table
                  rowKey="id"
                  virtual
                  scroll={{ x: 'max-content', y: 480 }}
                  dataSource={filteredAhlSubmissions}
                  expandable={{
                    expandedRowRender: (row) => (
                      <Table
                        rowKey="id"
                        pagination={false}
                        dataSource={row.claims}
                        columns={[
                          { title: 'Claim No', dataIndex: 'claimNo', width: 120 },
                          { title: 'Invoice', render: (_, claim: any) => claim.warranty?.sale?.invoiceNo || '-' },
                          { title: 'AHL ID', width: 120, render: (_, claim: any) => getWarrantyClaimAhlId(claim) },
                          {
                            title: 'Part',
                            render: (_, claim: any) => `${claim.warranty?.part?.code ?? '-'} - ${claim.warranty?.part?.name ?? '-'}`
                          },
                          { title: 'Claimed', dataIndex: 'quantityClaimed', width: 80 },
                          { title: 'Approved', dataIndex: 'ahlApprovedQuantity', width: 80, render: (value) => value ?? '-' },
                          { title: 'Rejected', dataIndex: 'ahlRejectedQuantity', width: 80, render: (value) => value ?? '-' },
                          { title: 'Line Amount', render: (_, claim: any) => money(claim.ahlSubmittedAmount) },
                          { title: 'Status', render: (_, claim: any) => <Tag color={claimStatusColor(claim.status)}>{claim.status}</Tag> },
                          {
                            title: 'Action',
                            width: 120,
                            render: (_, claim: any) =>
                              claim.status === 'AHL_SUBMITTED' && canReviewAhl ? (
                                <Button size="small" onClick={() => openAhlReview(claim)}>
                                  Review
                                </Button>
                              ) : null
                          }
                        ]}
                      />
                    )
                  }}
                  columns={[
                    { title: 'AHL ID', dataIndex: 'ahlNo' },
                    {
                      title: 'Submitted At',
                      render: (_, row) => formatDateTime(row.submittedAt)
                    },
                    {
                      title: 'Claims',
                      render: (_, row) => row.claims?.length ?? 0
                    },
                    {
                      title: 'Qty Summary',
                      width: 210,
                      render: (_, row) => {
                        const summary = getAhlSubmissionSummary(row);
                        return `Approved ${summary.approvedQuantity} | Rejected ${summary.rejectedQuantity} | Pending ${summary.pendingClaims}`;
                      }
                    },
                    {
                      title: 'Receivable',
                      render: (_, row) => money(row.receivableAmount)
                    },
                    {
                      title: 'Net Receivable',
                      render: (_, row) => money(getAhlSubmissionSummary(row).netReceivableAmount)
                    },
                    {
                      title: 'Rejected Adjustment',
                      render: (_, row) => money(getAhlSubmissionSummary(row).rejectedAmount)
                    },
                    {
                      title: 'Status',
                      render: (_, row) => <Tag color={ahlStatusColor(row.status)}>{row.status}</Tag>
                    },
                    {
                      title: 'Notes',
                      render: (_, row) => row.notes || '-'
                    }
                  ]}
                />
              </Card>
            </>
          ) : null}
        </>
      ) : (
        <Row gutter={16}>
          <Col span={8}>
            <Card title="File Claim">
              <Form
                form={claimForm}
                layout="vertical"
                onFinish={async (values) => {
                  setManualWarrantyFeedback(null);
                  try {
                    await api.post('/warranties/claims', {
                      ...values,
                      ahlReferenceId: String(values.ahlReferenceId ?? '').trim(),
                      verifyVehiclePurchaseDate: values.verifyVehiclePurchaseDate
                        ? new Date(values.verifyVehiclePurchaseDate).toISOString()
                        : undefined
                    });
                    message.success('Claim submitted');
                    claimForm.resetFields();
                    setManualWarrantyFeedback({ type: 'success', message: 'Warranty claim submitted successfully.' });
                    load();
                  } catch (error) {
                    const detail = getApiErrorMessage(error, 'Failed to file claim');
                    setManualWarrantyFeedback({ type: 'error', message: detail });
                    message.error(detail);
                  }
                }}
              >
                <Form.Item name="warrantyId" label="Warranty" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    options={warrantyOptions}
                  />
                </Form.Item>
                <Form.Item
                  name="issueDescription"
                  label="Issue"
                  rules={[{ required: true }]}
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                >
                  <Input.TextArea rows={4} />
                </Form.Item>
                <Form.Item
                  name="ahlReferenceId"
                  label="AHL ID"
                  rules={[{ required: true }]}
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                >
                  <Input placeholder="Required AHL ID / vendor reference" />
                </Form.Item>
                <Form.Item
                  name="verifyVehicleChassisNo"
                  label="Verify Chassis Number"
                  extra="Auto-filled from warranty data"
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                >
                  <Input />
                </Form.Item>
                <Form.Item
                  name="verifyVehicleEngineNo"
                  label="Verify Engine Number"
                  extra="Auto-filled from warranty data"
                  getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                >
                  <Input />
                </Form.Item>
                <Form.Item name="verifyVehiclePurchaseDate" label="Verify Date of Purchase" extra="Auto-filled from warranty data">
                  <Input type="date" max={dayjs().format('YYYY-MM-DD')} />
                </Form.Item>
                <Button htmlType="submit" block>
                  Submit Claim
                </Button>
              </Form>
            </Card>

            {canReviewClaims ? (
              <Card title="Review Claim" style={{ marginTop: 16 }}>
                <Form
                  form={reviewForm}
                  layout="vertical"
                  onFinish={async (values) => {
                    setManualWarrantyFeedback(null);
                    try {
                      await api.patch(`/warranties/claims/${values.claimId}/review`, {
                        status: values.status,
                        reviewNotes: values.reviewNotes
                      });
                      message.success('Claim reviewed');
                      reviewForm.resetFields();
                      setManualWarrantyFeedback({ type: 'success', message: 'Warranty claim review saved successfully.' });
                      load();
                    } catch (error) {
                      const detail = getApiErrorMessage(error, 'Failed to review claim');
                      setManualWarrantyFeedback({ type: 'error', message: detail });
                      message.error(detail);
                    }
                  }}
                >
                  <Form.Item name="claimId" label="Claim" rules={[{ required: true }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      options={reviewableClaimOptions}
                    />
                  </Form.Item>
                  <Form.Item name="status" label="Decision" rules={[{ required: true }]}>
                    <Select options={[{ value: 'APPROVED', label: 'APPROVED' }, { value: 'REJECTED', label: 'REJECTED' }]} />
                  </Form.Item>
                  <Form.Item
                    name="reviewNotes"
                    label="Notes"
                    rules={[{ required: true }]}
                    getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
                  >
                    <Input.TextArea rows={3} />
                  </Form.Item>
                  <Button htmlType="submit" block>
                    Save Review
                  </Button>
                </Form>
              </Card>
            ) : null}
          </Col>

          <Col span={16}>
            <Card
              title="Warranties"
              extra={
                <Input.Search
                  allowClear
                  placeholder="Search reg, chassis, engine, part, invoice, job..."
                  value={warrantySearch}
                  onChange={(event) => setWarrantySearch(event.target.value)}
                  style={{ width: 320 }}
                />
              }
            >
              <Table
                rowKey="id"
                virtual
                dataSource={filteredWarranties}
                scroll={{ x: 'max-content', y: 440 }}
                columns={[
                  {
                    title: 'Reg Number',
                    render: (_, row) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text strong>{getWarrantyVehiclePrimaryIdentity(row)}</Typography.Text>
                        {getWarrantyVehicleSecondaryIdentity(row) ? (
                          <Typography.Text type="secondary">{getWarrantyVehicleSecondaryIdentity(row)}</Typography.Text>
                        ) : null}
                      </Space>
                    )
                  },
                  { title: 'Part', render: (_, row) => row.part?.name || '-' },
                  { title: 'Service Job', render: (_, row) => row.serviceJob?.jobNo || '-' },
                  { title: 'Start', render: (_, row) => formatDateTime(row.startDate) },
                  { title: 'End', render: (_, row) => formatDateTime(row.endDate) },
                  { title: 'Chassis', dataIndex: 'vehicleChassisNo' },
                  { title: 'Engine', dataIndex: 'vehicleEngineNo' },
                  { title: 'Status', render: (_, row) => <Tag color={claimStatusColor(row.status)}>{row.status}</Tag> }
                ]}
              />
            </Card>

            <Card
              title="Warranty Claims"
              style={{ marginTop: 16 }}
              extra={
                <Input.Search
                  allowClear
                  placeholder="Search claim no, AHL ID, reg, chassis, engine, issue..."
                  value={claimSearch}
                  onChange={(event) => setClaimSearch(event.target.value)}
                  style={{ width: 320 }}
                />
              }
            >
              <Table
                rowKey="id"
                virtual
                dataSource={filteredClaims}
                scroll={{ x: 'max-content', y: 440 }}
                rowClassName={(row) => (row.id === highlightedClaimId ? 'search-highlight-row' : '')}
                onRow={(row) => ({
                  onClick: () => openClaimDetail(row),
                  style: { cursor: 'pointer' }
                })}
                columns={[
                  { title: 'Claim No', dataIndex: 'claimNo' },
                  {
                    title: 'Reg Number',
                    render: (_, row) => (
                      <Space direction="vertical" size={0}>
                        <Typography.Text strong>{getWarrantyVehiclePrimaryIdentity(row.warranty)}</Typography.Text>
                        {getWarrantyVehicleSecondaryIdentity(row.warranty) ? (
                          <Typography.Text type="secondary">{getWarrantyVehicleSecondaryIdentity(row.warranty)}</Typography.Text>
                        ) : null}
                      </Space>
                    )
                  },
                  { title: 'Issue', dataIndex: 'issueDescription' },
                  { title: 'AHL ID', render: (_, row) => getWarrantyClaimAhlId(row) },
                  { title: 'Verification', render: (_, row) => (row.verificationPassed ? 'PASSED' : 'NOT REQUIRED/FAILED') },
                  { title: 'Status', render: (_, row) => <Tag color={claimStatusColor(row.status)}>{row.status}</Tag> },
                  { title: 'Reviewed By', render: (_, row) => row.reviewedBy?.fullName || '-' },
                  {
                    title: 'Actions',
                    width: 180,
                    render: (_, row) => (
                    <Space wrap>
                        <Button
                          size="small"
                          onClick={(event) => {
                            event.stopPropagation();
                            openClaimDetail(row);
                          }}
                        >
                          View
                        </Button>
                        <Button
                          size="small"
                          onClick={(event) => {
                            event.stopPropagation();
                            printClaim(row.id);
                          }}
                        >
                          Print
                        </Button>
                        {row.status === 'SUBMITTED' && canReviewClaims ? (
                          <Button
                            size="small"
                            onClick={(event) => {
                              event.stopPropagation();
                              reviewForm.setFieldsValue({
                                claimId: row.id,
                                status: undefined,
                                reviewNotes: undefined
                              });
                            }}
                          >
                            Queue Review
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
      )}

      <Modal
        open={Boolean(claimDetailTarget)}
        width={980}
        title={claimDetailTarget ? `Warranty Claim Detail - ${claimDetailTarget.claimNo}` : 'Warranty Claim Detail'}
        onCancel={() => setClaimDetailTarget(null)}
        footer={[
          claimDetailTarget ? (
            <Button key="print" onClick={() => printClaim(claimDetailTarget.id)}>
              Print
            </Button>
          ) : null,
          claimDetailTarget?.status === 'RECEIVED' ? (
            <Button
              key="deliver"
              type="primary"
              loading={deliveringClaimId === claimDetailTarget.id}
              onClick={() => void deliverClaim(claimDetailTarget.id)}
            >
              Deliver Replacement
            </Button>
          ) : null,
          isMainStore && claimDetailTarget?.status === 'AHL_SUBMITTED' && canReviewAhl ? (
            <Button key="ahl-review" onClick={() => openAhlReview(claimDetailTarget)}>
              AHL Review
            </Button>
          ) : null,
          <Button key="close" onClick={() => setClaimDetailTarget(null)}>
            Close
          </Button>
        ]}
      >
        {claimDetailTarget ? (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Row gutter={[12, 12]}>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Claim No</Typography.Text>
                  <div style={{ fontWeight: 700 }}>{claimDetailTarget.claimNo}</div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Status</Typography.Text>
                  <div>
                    <Tag color={claimStatusColor(claimDetailTarget.status)}>{claimDetailTarget.status}</Tag>
                  </div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Claim Qty</Typography.Text>
                  <div style={{ fontWeight: 700 }}>{Number(claimDetailTarget.quantityClaimed ?? 0).toFixed(0)}</div>
                </Card>
              </Col>
              <Col xs={24} md={6}>
                <Card size="small">
                  <Typography.Text type="secondary">AHL ID</Typography.Text>
                  <div style={{ fontWeight: 700 }}>{getWarrantyClaimAhlId(claimDetailTarget)}</div>
                </Card>
              </Col>
            </Row>

            <Descriptions bordered size="small" column={2}>
              <Descriptions.Item label="Invoice">{claimDetailTarget.warranty?.sale?.invoiceNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="Service Job">{claimDetailTarget.warranty?.serviceJob?.jobNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="Customer">
                {claimDetailTarget.warranty?.customer?.businessName ||
                  claimDetailTarget.warranty?.customer?.fullName ||
                  '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Contact">{claimDetailTarget.warranty?.customer?.phone || '-'}</Descriptions.Item>
              <Descriptions.Item label="Reg Number">{getWarrantyVehiclePrimaryIdentity(claimDetailTarget.warranty)}</Descriptions.Item>
              <Descriptions.Item label="Vehicle Detail">
                {getWarrantyVehicleSecondaryIdentity(claimDetailTarget.warranty) || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Part">
                {`${claimDetailTarget.warranty?.part?.code ?? '-'} - ${claimDetailTarget.warranty?.part?.name ?? '-'}`}
              </Descriptions.Item>
              <Descriptions.Item label="Warranty Status">
                <Tag color={claimStatusColor(claimDetailTarget.warranty?.status)}>
                  {claimDetailTarget.warranty?.status ?? '-'}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Received At">
                {formatDateTime(claimDetailTarget.receivedAt || claimDetailTarget.claimDate)}
              </Descriptions.Item>
              <Descriptions.Item label="Delivered At">{formatDateTime(claimDetailTarget.deliveredAt)}</Descriptions.Item>
              <Descriptions.Item label="Verification">
                {claimDetailTarget.verificationPassed ? 'PASSED' : 'NOT REQUIRED / FAILED'}
              </Descriptions.Item>
              <Descriptions.Item label="Reviewed By">
                {claimDetailTarget.reviewedBy?.fullName || claimDetailTarget.reviewedBy?.username || '-'}
              </Descriptions.Item>
            </Descriptions>

            <Card size="small" title="Claim Issue">
              <Typography.Paragraph style={{ marginBottom: 0 }}>
                {claimDetailTarget.issueDescription || '-'}
              </Typography.Paragraph>
            </Card>

            <Row gutter={[12, 12]}>
              <Col xs={24} lg={12}>
                <Card size="small" title="Verification Snapshot">
                  <Descriptions bordered size="small" column={1}>
                    <Descriptions.Item label="Chassis">
                      {claimDetailTarget.verifyVehicleChassisNo ||
                        claimDetailTarget.warranty?.vehicleChassisNo ||
                        claimDetailTarget.warranty?.serviceJob?.vehicleChassisNo ||
                        '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Engine">
                      {claimDetailTarget.verifyVehicleEngineNo ||
                        claimDetailTarget.warranty?.vehicleEngineNo ||
                        claimDetailTarget.warranty?.serviceJob?.vehicleEngineNo ||
                        '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Date of Purchase">
                      {formatDateTime(claimDetailTarget.verifyVehiclePurchaseDate || claimDetailTarget.warranty?.vehiclePurchaseDate)}
                    </Descriptions.Item>
                    <Descriptions.Item label="Verification Notes">
                      {claimDetailTarget.verificationNotes || '-'}
                    </Descriptions.Item>
                  </Descriptions>
                </Card>
              </Col>
              <Col xs={24} lg={12}>
                <Card size="small" title="Review & AHL Summary">
                  <Descriptions bordered size="small" column={1}>
                    <Descriptions.Item label="Received Notes">{claimDetailTarget.receivedNotes || '-'}</Descriptions.Item>
                    <Descriptions.Item label="Review Notes">{claimDetailTarget.reviewNotes || '-'}</Descriptions.Item>
                    <Descriptions.Item label="AHL Review Notes">{claimDetailTarget.ahlReviewNotes || '-'}</Descriptions.Item>
                    <Descriptions.Item label="Approved Qty">
                      {claimDetailTarget.ahlApprovedQuantity ?? '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Rejected Qty">
                      {claimDetailTarget.ahlRejectedQuantity ?? '-'}
                    </Descriptions.Item>
                    <Descriptions.Item label="Submitted Amount">
                      {money(claimDetailTarget.ahlSubmittedAmount)}
                    </Descriptions.Item>
                  </Descriptions>
                </Card>
              </Col>
            </Row>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(ahlReviewTarget)}
        title={ahlReviewTarget ? `AHL Review - ${ahlReviewTarget.claimNo}` : 'AHL Review'}
        onCancel={() => {
          setAhlReviewTarget(null);
          setAhlReviewFeedback(null);
          ahlReviewForm.resetFields();
        }}
        onOk={() => ahlReviewForm.submit()}
        okText="Save AHL Review"
        confirmLoading={reviewingAhl}
      >
        {ahlReviewTarget ? (
          <Form form={ahlReviewForm} layout="vertical" onFinish={submitAhlReview}>
            {ahlReviewFeedback ? (
              <Alert style={{ marginBottom: 16 }} type={ahlReviewFeedback.type} showIcon message={ahlReviewFeedback.message} />
            ) : null}
            <Descriptions bordered size="small" column={1} style={{ marginBottom: 16 }}>
              <Descriptions.Item label="Invoice">{ahlReviewTarget.warranty?.sale?.invoiceNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="Part">
                {`${ahlReviewTarget.warranty?.part?.code ?? '-'} - ${ahlReviewTarget.warranty?.part?.name ?? '-'}`}
              </Descriptions.Item>
              <Descriptions.Item label="Claimed Qty">{ahlReviewTarget.quantityClaimed}</Descriptions.Item>
              <Descriptions.Item label="AHL ID">{ahlReviewTarget.ahlSubmission?.ahlNo || '-'}</Descriptions.Item>
              <Descriptions.Item label="Unit Cost">{money(ahlReviewSummary?.unitCost)}</Descriptions.Item>
            </Descriptions>
            {ahlReviewSummary ? (
              <Alert
                style={{ marginBottom: 16 }}
                type={ahlReviewSummary.remainingQuantity === 0 ? 'success' : 'warning'}
                showIcon
                message={
                  ahlReviewSummary.remainingQuantity === 0
                    ? 'Review quantity is balanced'
                    : `Still allocate ${ahlReviewSummary.remainingQuantity} qty before saving`
                }
                description={`Approved amount ${money(ahlReviewSummary.approvedAmount)} | Rejected adjustment ${money(ahlReviewSummary.rejectedAmount)}`}
              />
            ) : null}
            <Form.Item name="approvedQuantity" label="Approved Qty" rules={[{ required: true }]}>
              <InputNumber min={0} max={Number(ahlReviewTarget.quantityClaimed ?? 0)} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="rejectedQuantity" label="Rejected Qty" rules={[{ required: true }]}>
              <InputNumber min={0} max={Number(ahlReviewTarget.quantityClaimed ?? 0)} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="reviewNotes"
              label="Review Notes"
              rules={[{ required: true }]}
              getValueFromEvent={(event) => toUppercaseValue(event?.target?.value)}
            >
              <Input.TextArea rows={4} />
            </Form.Item>
          </Form>
        ) : null}
      </Modal>
    </>
  );
}
