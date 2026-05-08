import { ComplaintStatus } from '@prisma/client';
import { Request, Router } from 'express';
import { z } from 'zod';
import { isManagerialDesignation } from '../../constants/hr.js';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { HttpError } from '../../utils/errors.js';
import { normalizeOptionalUppercaseText, normalizeUppercaseText } from '../../utils/text-normalization.js';

const publicComplaintContextSchema = z.object({
  trackingCode: z.string().min(4)
});

const publicComplaintSchema = z.object({
  trackingCode: z.string().min(4),
  customerName: z.string().min(2).max(120),
  contactNumber: z.string().min(6).max(40),
  messageBody: z.string().min(5).max(1000)
});

const complaintReviewSchema = z.object({
  status: z.nativeEnum(ComplaintStatus),
  resolutionNotes: z.string().max(1000).optional()
});

function resolveComplaintDepartment(sourceType?: string | null) {
  const normalized = String(sourceType ?? '').trim().toUpperCase();
  if (normalized.startsWith('SERVICE')) {
    return 'Service Department';
  }
  if (normalized.startsWith('SALE') || normalized.startsWith('CUSTOMER')) {
    return 'Sales / Parts Department';
  }
  if (normalized.startsWith('PURCHASE') || normalized.startsWith('SUPPLIER') || normalized.startsWith('TREASURY') || normalized.includes('CLOSING')) {
    return 'Accounts Department';
  }
  if (normalized.startsWith('TRANSFER')) {
    return 'Inventory / Transfer Department';
  }
  return 'General Department';
}

async function getTrackingLog(trackingCode: string) {
  const normalized = trackingCode.trim();
  if (!normalized) {
    throw new HttpError(400, 'Tracking code is required');
  }

  const log = await prisma.printLog.findFirst({
    where: { trackingCode: normalized },
    include: {
      shop: {
        select: {
          id: true,
          code: true,
          name: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  if (!log || !log.shopId || !log.shop) {
    throw new HttpError(404, 'Tracking record not found');
  }

  return log;
}

function hasGeneralComplaintAccess(designation?: string | null) {
  const normalized = String(designation ?? '').trim().toLowerCase();
  return normalized === 'general manager' || normalized === 'owner(superadmin)';
}

function hasDepartmentComplaintAccess(departmentLabel: string, designation?: string | null) {
  const normalized = String(designation ?? '').trim().toLowerCase();
  const normalizedDepartment = String(departmentLabel).trim().toLowerCase();

  if (!normalized || !isManagerialDesignation(designation)) {
    return false;
  }

  if (hasGeneralComplaintAccess(designation)) {
    return true;
  }

  if (normalizedDepartment.includes('service')) {
    return normalized === 'service manager';
  }

  if (normalizedDepartment.includes('sales') || normalizedDepartment.includes('parts') || normalizedDepartment.includes('inventory') || normalizedDepartment.includes('transfer')) {
    return normalized === 'parts manager';
  }

  if (normalizedDepartment.includes('account')) {
    return normalized === 'accounts manager' || normalized === 'audit manager' || normalized === 'approvals manager';
  }

  return true;
}

function assertComplaintDeskAccess(req: Request, complaintOrDepartment: { departmentLabel: string; shopId: string } | string) {
  if (req.user?.roles.includes('System Admin') || req.user?.roles.includes('Shop Manager')) {
    return;
  }

  const departmentLabel = typeof complaintOrDepartment === 'string' ? complaintOrDepartment : complaintOrDepartment.departmentLabel;
  const profile = req.user?.employeeProfile;
  if (!profile?.isActive) {
    throw new HttpError(403, 'Complaints are visible to department manager, general manager, and owner only.');
  }

  if (hasDepartmentComplaintAccess(departmentLabel, profile.designation)) {
    return;
  }

  throw new HttpError(403, 'Complaints are visible to department manager, general manager, and owner only.');
}

export const complaintsRouter = Router();

complaintsRouter.get(
  '/public/context',
  asyncHandler(async (req, res) => {
    const parsed = publicComplaintContextSchema.parse(req.query);
    const log = await getTrackingLog(parsed.trackingCode);
    const payload = (log.payloadSnapshot ?? {}) as Record<string, unknown>;

    res.json({
      trackingCode: log.trackingCode,
      sourceType: log.sourceType,
      documentRef: log.documentRef,
      departmentLabel: resolveComplaintDepartment(log.sourceType),
      shop: log.shop,
      customerLabel:
        String(payload.businessName || payload.customerName || payload.customer || payload.regNumber || '').trim() || null,
      amount:
        typeof payload.amount === 'number'
          ? payload.amount
          : typeof payload.netTotal === 'number'
            ? payload.netTotal
            : typeof payload.totalAmount === 'number'
              ? payload.totalAmount
              : null
    });
  })
);

complaintsRouter.post(
  '/public',
  validateBody(publicComplaintSchema),
  asyncHandler(async (req, res) => {
    const log = await getTrackingLog(req.body.trackingCode);

    const complaint = await prisma.complaint.create({
      data: {
        shopId: log.shopId!,
        printLogId: log.id,
        trackingCode: log.trackingCode,
        sourceType: log.sourceType,
        documentRef: log.documentRef,
        departmentLabel: resolveComplaintDepartment(log.sourceType),
        customerName: normalizeUppercaseText(req.body.customerName),
        contactNumber: req.body.contactNumber.trim(),
        messageBody: normalizeUppercaseText(req.body.messageBody)
      }
    });

    res.status(201).json({
      id: complaint.id,
      message: 'Complaint submitted successfully. The department manager and owner can review it now.'
    });
  })
);

complaintsRouter.get(
  '/',
  authRequired,
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '');
    assertShopAccess(req, shopId);
    const shop = await prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true }
    });
    if (!shop) {
      throw new HttpError(404, 'Shop not found');
    }

    const complaints = await prisma.complaint.findMany({
      where: { shopId },
      include: {
        shop: {
          select: {
            code: true,
            name: true
          }
        },
        resolvedBy: {
          select: {
            id: true,
            fullName: true,
            username: true
          }
        }
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }]
    });

    const visibleComplaints = complaints.filter((complaint) => {
      try {
        assertComplaintDeskAccess(req, complaint);
        return true;
      } catch {
        return false;
      }
    });

    res.json(visibleComplaints);
  })
);

complaintsRouter.patch(
  '/:id',
  authRequired,
  validateBody(complaintReviewSchema),
  asyncHandler(async (req, res) => {
    const complaint = await prisma.complaint.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, complaint.shopId);
    assertComplaintDeskAccess(req, complaint);

    const updated = await prisma.complaint.update({
      where: { id: complaint.id },
      data: {
        status: req.body.status,
        resolutionNotes: normalizeOptionalUppercaseText(req.body.resolutionNotes),
        resolvedAt: req.body.status === ComplaintStatus.OPEN ? null : new Date(),
        resolvedById: req.body.status === ComplaintStatus.OPEN ? null : req.user?.id
      },
      include: {
        resolvedBy: {
          select: {
            id: true,
            fullName: true,
            username: true
          }
        }
      }
    });

    res.json(updated);
  })
);
