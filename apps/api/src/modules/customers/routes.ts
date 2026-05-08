import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { generateCustomerCode, CUSTOMER_PHONE_MESSAGE, isCustomerPhoneValid, normalizeCustomerPhone } from '../../utils/customer.js';
import {
  DEFAULT_CUSTOMER_RETENTION_COMPLAINT_HOURS,
  DEFAULT_CUSTOMER_RETENTION_INACTIVE_DAYS,
  DEFAULT_CUSTOMER_RETENTION_LIMIT,
  DEFAULT_CUSTOMER_RETENTION_WARRANTY_DAYS,
  loadCustomerRetentionDesk
} from '../../utils/customer-retention.js';
import { CNIC_REGEX, normalizeCnic } from '../../utils/cnic.js';
import { hasApprovalAccess } from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { normalizeOptionalEmail, normalizeUppercaseText } from '../../utils/text-normalization.js';

const customerListQuerySchema = z.object({
  shopId: z.string().uuid().optional(),
  query: z.string().trim().max(120).optional(),
  includeArchived: z.coerce.boolean().optional(),
  lookup: z.coerce.boolean().optional()
});

const customerRetentionQuerySchema = z.object({
  shopId: z.string().uuid(),
  inactiveDays: z.coerce.number().int().min(30).max(365).optional().default(DEFAULT_CUSTOMER_RETENTION_INACTIVE_DAYS),
  warrantyDays: z.coerce.number().int().min(1).max(365).optional().default(DEFAULT_CUSTOMER_RETENTION_WARRANTY_DAYS),
  complaintHours: z.coerce.number().int().min(1).max(720).optional().default(DEFAULT_CUSTOMER_RETENTION_COMPLAINT_HOURS),
  limit: z.coerce.number().int().min(1).max(200).optional().default(DEFAULT_CUSTOMER_RETENTION_LIMIT)
});

const optionalEmailSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
  z.string().trim().email().optional()
);

const customerPhoneSchema = z
  .string()
  .trim()
  .transform((value) => normalizeCustomerPhone(value))
  .refine((value) => isCustomerPhoneValid(value), CUSTOMER_PHONE_MESSAGE);

const customerCnicSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim().length === 0 ? undefined : value),
  z.string().trim().regex(CNIC_REGEX, 'CNIC must be in 00000-0000000-0 format').optional()
);

const customerCreateSchema = z.object({
  shopId: z.string().uuid(),
  code: z.string().trim().min(2).max(60).optional(),
  businessName: z.string().trim().min(2).max(160),
  fullName: z.string().trim().min(2).max(160),
  phone: customerPhoneSchema,
  cnic: customerCnicSchema,
  email: optionalEmailSchema,
  address: z.string().trim().min(4).max(300),
  region: z.string().trim().min(2).max(80),
  salesManagerName: z.string().trim().min(2).max(120)
});

const customerUpdateSchema = z.object({
  code: z.string().trim().min(2).max(60).optional(),
  businessName: z.string().trim().min(2).max(160).optional(),
  fullName: z.string().trim().min(2).max(160).optional(),
  phone: customerPhoneSchema.optional(),
  cnic: customerCnicSchema,
  email: optionalEmailSchema,
  address: z.string().trim().min(4).max(300).optional(),
  region: z.string().trim().min(2).max(80).optional(),
  salesManagerName: z.string().trim().min(2).max(120).optional()
});

const customerDeleteRequestSchema = z.object({
  reason: z.string().trim().min(5).max(400)
});

const deleteRequestListQuerySchema = z.object({
  shopId: z.string().uuid(),
  status: z.enum(['REQUESTED', 'APPROVED', 'REJECTED']).optional()
});

const deleteRequestReviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reviewNotes: z.string().trim().max(500).optional()
});

export const customersRouter = Router();
customersRouter.use(authRequired);

async function assertUniqueCustomerPhone(shopId: string, phone: string, excludeId?: string) {
  const existing = await prisma.customer.findFirst({
    where: {
      shopId,
      phone,
      ...(excludeId ? { NOT: { id: excludeId } } : {})
    }
  });

  if (existing) {
    throw new HttpError(409, `ERROR: Contact Number ${phone} is already assigned to customer ${existing.fullName}.`);
  }
}

async function assertUniqueCustomerCode(shopId: string, code: string, excludeId?: string) {
  const existing = await prisma.customer.findFirst({
    where: {
      shopId,
      code,
      ...(excludeId ? { NOT: { id: excludeId } } : {})
    }
  });

  if (existing) {
    throw new HttpError(409, `ERROR: Customer Code ${code} is already in use in this shop.`);
  }
}

function normalizeCustomerPayload<T extends {
  businessName?: string;
  fullName?: string;
  address?: string;
  region?: string;
  salesManagerName?: string;
  email?: string | undefined;
  cnic?: string | undefined;
}>(payload: T) {
  const normalized: Record<string, unknown> = {
    ...payload
  };

  if (payload.businessName !== undefined) {
    normalized.businessName = normalizeUppercaseText(payload.businessName);
  }
  if (payload.fullName !== undefined) {
    normalized.fullName = normalizeUppercaseText(payload.fullName);
  }
  if (payload.address !== undefined) {
    normalized.address = normalizeUppercaseText(payload.address);
  }
  if (payload.region !== undefined) {
    normalized.region = normalizeUppercaseText(payload.region);
  }
  if (payload.salesManagerName !== undefined) {
    normalized.salesManagerName = normalizeUppercaseText(payload.salesManagerName);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'email')) {
    normalized.email = normalizeOptionalEmail(payload.email);
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'cnic')) {
    normalized.cnic = normalizeCnic(payload.cnic);
  }

  return normalized as T & { email?: string | null; cnic?: string | null };
}

async function assertMainStoreEntity(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { code: true }
  });

  if (shop?.code !== 'MAIN') {
    throw new HttpError(403, 'Customer delete requests are allowed only in MAIN Store.');
  }
}

async function countCustomerHistory(customerId: string) {
  // Run all counts in parallel to avoid sequential round-trips.
  const counts = await Promise.all([
    prisma.sale.count({ where: { customerId } }),
    prisma.serviceBooking.count({ where: { customerId } }),
    prisma.serviceJob.count({ where: { customerId } }),
    prisma.warranty.count({ where: { customerId } }),
    prisma.onlineOrder.count({ where: { customerId } }),
    prisma.sMSLog.count({ where: { customerId } })
  ]);

  return counts.reduce((sum, n) => sum + n, 0);
}

async function assertNoPendingCustomerDeleteRequest(customerId: string) {
  const existing = await prisma.deleteRequest.findFirst({
    where: {
      customerId,
      entityType: 'CUSTOMER',
      status: 'REQUESTED'
    }
  });

  if (existing) {
    throw new HttpError(409, 'A customer delete request is already waiting for admin approval.');
  }
}

customersRouter.get(
  '/',
  validateQuery(customerListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string | undefined;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim() : undefined;
    const lookupOnly =
      typeof req.query.lookup === 'boolean' ? req.query.lookup : req.query.lookup === 'true';
    const includeArchived =
      typeof req.query.includeArchived === 'boolean'
        ? req.query.includeArchived
        : req.query.includeArchived === 'true';
    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const where = {
      ...(shopId ? { shopId } : {}),
      ...(includeArchived ? {} : { isArchived: false }),
      ...(searchTerm
        ? {
            OR: [
              { code: { contains: searchTerm, mode: 'insensitive' as const } },
              { businessName: { contains: searchTerm, mode: 'insensitive' as const } },
              { fullName: { contains: searchTerm, mode: 'insensitive' as const } },
              { phone: { contains: searchTerm, mode: 'insensitive' as const } },
              { cnic: { contains: searchTerm, mode: 'insensitive' as const } },
              { email: { contains: searchTerm, mode: 'insensitive' as const } },
              { address: { contains: searchTerm, mode: 'insensitive' as const } },
              { region: { contains: searchTerm, mode: 'insensitive' as const } },
              { salesManagerName: { contains: searchTerm, mode: 'insensitive' as const } }
            ]
          }
        : {})
    };

    const customers = await prisma.customer.findMany({
      where,
      ...(lookupOnly
        ? {
            select: {
              id: true,
              code: true,
              businessName: true,
              fullName: true,
              phone: true,
              cnic: true,
              address: true,
              region: true,
              salesManagerName: true
            }
          }
        : {}),
      orderBy: [{ isArchived: 'asc' }, { createdAt: 'desc' }]
    });

    res.json(customers);
  })
);

customersRouter.get(
  '/retention',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateQuery(customerRetentionQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, inactiveDays, warrantyDays, complaintHours, limit } =
      req.query as z.infer<typeof customerRetentionQuerySchema>;

    assertShopAccess(req, shopId);

    const retentionDesk = await loadCustomerRetentionDesk(prisma, {
      shopId,
      inactiveDays,
      warrantyDays,
      complaintHours,
      limit
    });

    res.json(retentionDesk);
  })
);

customersRouter.post(
  '/',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateBody(customerCreateSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const payload = normalizeCustomerPayload(req.body);

    const code =
      typeof req.body.code === 'string' && req.body.code.trim().length > 0 ? req.body.code.trim() : generateCustomerCode();

    await assertUniqueCustomerPhone(req.body.shopId, req.body.phone);
    await assertUniqueCustomerCode(req.body.shopId, code);

    const customer = await prisma.customer.create({
      data: {
        ...payload,
        code
      }
    });
    res.status(201).json(customer);
  })
);

customersRouter.put(
  '/:id',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateBody(customerUpdateSchema),
  asyncHandler(async (req, res) => {
    const existing = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, existing.shopId);
    const payload = normalizeCustomerPayload(req.body);

    if (existing.isArchived && !req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'Archived customers can only be updated by System Admin after unarchive.');
    }

    const nextPhone = req.body.phone ?? existing.phone;
    const nextCode = typeof req.body.code === 'string' && req.body.code.trim().length > 0 ? req.body.code.trim() : existing.code;

    await assertUniqueCustomerPhone(existing.shopId, nextPhone, existing.id);
    await assertUniqueCustomerCode(existing.shopId, nextCode, existing.id);

    const customer = await prisma.customer.update({
      where: { id: req.params.id },
      data: {
        ...payload,
        code: nextCode
      }
    });
    res.json(customer);
  })
);

customersRouter.get(
  '/delete-requests',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateQuery(deleteRequestListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);
    await assertMainStoreEntity(shopId);

    const requests = await prisma.deleteRequest.findMany({
      where: {
        shopId,
        entityType: 'CUSTOMER',
        ...(req.query.status ? { status: req.query.status as 'REQUESTED' | 'APPROVED' | 'REJECTED' } : {})
      },
      include: {
        customer: true,
        requestedBy: { select: { id: true, fullName: true, username: true } },
        reviewedBy: { select: { id: true, fullName: true, username: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(requests);
  })
);

customersRouter.post(
  '/:id/delete-request',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateBody(customerDeleteRequestSchema),
  asyncHandler(async (req, res) => {
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, customer.shopId);
    await assertMainStoreEntity(customer.shopId);

    if (customer.isArchived) {
      throw new HttpError(409, 'This customer is already archived.');
    }

    await assertNoPendingCustomerDeleteRequest(customer.id);

    const created = await prisma.deleteRequest.create({
      data: {
        shopId: customer.shopId,
        entityType: 'CUSTOMER',
        customerId: customer.id,
        reason: req.body.reason,
        requestedById: req.user?.id
      },
      include: {
        customer: true,
        requestedBy: { select: { fullName: true, username: true } }
      }
    });

    res.status(201).json(created);
  })
);

customersRouter.patch(
  '/delete-requests/:id/review',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  validateBody(deleteRequestReviewSchema),
  asyncHandler(async (req, res) => {
    if (
      req.user?.roles.includes('System Admin') !== true &&
      !hasApprovalAccess(req.user?.approvalAccess, 'customer-delete')
    ) {
      throw new HttpError(403, 'Customer delete approval is restricted to approvers with customer-delete queue access.');
    }

    const request = await prisma.deleteRequest.findUnique({
      where: { id: req.params.id },
      include: { customer: true }
    });

    if (!request || request.entityType !== 'CUSTOMER') {
      throw new HttpError(404, 'Customer delete request not found');
    }

    assertShopAccess(req, request.shopId);
    await assertMainStoreEntity(request.shopId);

    if (request.status !== 'REQUESTED') {
      throw new HttpError(409, 'This customer delete request has already been reviewed.');
    }

    const reviewed = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        return tx.deleteRequest.update({
          where: { id: request.id },
          data: {
            status: 'REJECTED',
            reviewNotes: req.body.reviewNotes?.trim() || null,
            reviewedById: req.user?.id,
            reviewedAt: new Date()
          },
          include: {
            customer: true,
            requestedBy: { select: { fullName: true, username: true } },
            reviewedBy: { select: { fullName: true, username: true } }
          }
        });
      }

      const historyCount = request.customer ? await countCustomerHistory(request.customer.id) : 0;
      let actionTaken: 'ARCHIVED' | 'DELETED' = 'DELETED';

      if (request.customer) {
        if (historyCount > 0) {
          await tx.customer.update({
            where: { id: request.customer.id },
            data: {
              isArchived: true,
              archivedAt: new Date()
            }
          });
          actionTaken = 'ARCHIVED';
        } else {
          await tx.customer.delete({ where: { id: request.customer.id } });
        }
      }

      return tx.deleteRequest.update({
        where: { id: request.id },
        data: {
          status: 'APPROVED',
          reviewNotes: req.body.reviewNotes?.trim() || null,
          actionTaken,
          reviewedById: req.user?.id,
          reviewedAt: new Date(),
          appliedAt: new Date()
        },
        include: {
          customer: true,
          requestedBy: { select: { fullName: true, username: true } },
          reviewedBy: { select: { fullName: true, username: true } }
        }
      });
    });

    res.json(reviewed);
  })
);

customersRouter.patch(
  '/:id/unarchive',
  requirePermission(PERMISSIONS.CUSTOMERS_MANAGE),
  asyncHandler(async (req, res) => {
    if (!req.user?.roles.includes('System Admin')) {
      throw new HttpError(403, 'System Admin approval is required to unarchive a customer.');
    }

    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, customer.shopId);
    await assertMainStoreEntity(customer.shopId);

    const updated = await prisma.customer.update({
      where: { id: customer.id },
      data: {
        isArchived: false,
        archivedAt: null
      }
    });

    res.json(updated);
  })
);

customersRouter.get(
  '/:id/history',
  asyncHandler(async (req, res) => {
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, customer.shopId);

    const [sales, jobs, warranties, onlineOrders] = await Promise.all([
      prisma.sale.findMany({
        where: { customerId: customer.id },
        include: {
          items: {
            include: {
              part: true
            }
          },
          serviceJob: {
            select: {
              id: true,
              jobNo: true,
              vehicleRegistrationNo: true
            }
          }
        },
        orderBy: { saleDate: 'desc' }
      }),
      prisma.serviceJob.findMany({
        where: { customerId: customer.id },
        include: {
          items: true,
          sale: {
            select: {
              id: true,
              invoiceNo: true,
              netTotal: true,
              paidTotal: true,
              dueTotal: true
            }
          },
          platform: {
            select: {
              name: true
            }
          },
          serviceType: {
            select: {
              name: true
            }
          }
        },
        orderBy: { openedAt: 'desc' }
      }),
      prisma.warranty.findMany({
        where: { customerId: customer.id },
        include: { claims: { select: { id: true, claimNo: true, claimDate: true, status: true } } },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.onlineOrder.findMany({
        where: { customerId: customer.id },
        include: { items: { select: { id: true, partId: true, quantity: true, unitPrice: true, lineTotal: true } } },
        orderBy: { orderDate: 'desc' }
      })
    ]);

    res.json({ customer, sales, serviceJobs: jobs, warranties, onlineOrders });
  })
);
