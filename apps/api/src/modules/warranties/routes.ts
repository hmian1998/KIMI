import {
  FinancialDirection,
  FinancialSource,
  InventoryTxnType,
  Prisma,
  WarrantyAhlSubmissionStatus,
  WarrantyClaimStatus,
  WarrantyStatus
} from '@prisma/client';
import dayjs from 'dayjs';
import { type Request, Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { isWarrantyManagerDesignation } from '../../constants/hr.js';
import {
  buildA4PrintBrandProfile,
  renderA4MetaTable,
  renderA4Panel,
  renderA4ReportDocument
} from '../../utils/a4-print.js';
import { audit } from '../../utils/audit.js';
import { isValidCnic } from '../../utils/cnic.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { createBalancedFinancialEntries } from '../../utils/financial.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { sendSMS } from '../../utils/sms.js';
import { buildTrackingCode, buildTrackingUrl, createPrintLog, escapeHtml, formatMoney } from '../../utils/thermal-print.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';

const warrantyListQuerySchema = z.object({
  shopId: z.string().uuid(),
  serviceJobId: z.string().uuid().optional()
});

const claimListQuerySchema = z.object({
  shopId: z.string().uuid()
});

const invoiceLookupQuerySchema = z.object({
  shopId: z.string().uuid(),
  invoiceNo: z.string().trim().min(1)
});

const ahlSubmissionListQuerySchema = z.object({
  shopId: z.string().uuid()
});

const notFutureDate = (label: string) =>
  z.coerce.date().refine((value) => !dayjs(value).isAfter(dayjs(), 'day'), `${label} cannot be in the future`);

const warrantySchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid(),
  saleId: z.string().uuid().optional(),
  saleItemId: z.string().uuid().optional(),
  partId: z.string().uuid().optional(),
  serviceJobId: z.string().uuid().optional(),
  serialNumber: z.string().trim().max(120).transform(normalizeUppercaseText).optional(),
  vehicleChassisNo: z.string().trim().max(50).transform(normalizeVehicleField).optional(),
  vehicleEngineNo: z.string().trim().max(50).transform(normalizeVehicleField).optional(),
  vehiclePurchaseDate: notFutureDate('Vehicle purchase date').optional(),
  startDate: notFutureDate('Start date'),
  months: z.coerce.number().int().min(1),
  notes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
});

const claimSchema = z.object({
  warrantyId: z.string().uuid(),
  ahlReferenceId: z.string().trim().min(2).max(50).transform(normalizeAhlReferenceId),
  issueDescription: z.string().trim().min(5).transform(normalizeUppercaseText),
  verifyVehicleChassisNo: z.string().trim().max(50).transform(normalizeVehicleField).optional(),
  verifyVehicleEngineNo: z.string().trim().max(50).transform(normalizeVehicleField).optional(),
  verifyVehiclePurchaseDate: notFutureDate('Verified purchase date').optional()
});

const receiveInvoiceClaimSchema = z.object({
  shopId: z.string().uuid(),
  saleId: z.string().uuid(),
  items: z
    .array(
        z.object({
          saleItemId: z.string().uuid(),
          quantityClaimed: z.coerce.number().int().min(1),
          issueDescription: z.string().trim().min(5).transform(normalizeUppercaseText),
          receivedNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
        })
    )
    .min(1)
});

const deliverClaimSchema = z.object({
  deliveredNotes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
});

const ahlSubmissionSchema = z.object({
  shopId: z.string().uuid(),
  ahlNo: z.string().trim().min(2).max(50).transform(normalizeAhlReferenceId),
  claimIds: z.array(z.string().uuid()).min(1),
  notes: z.string().trim().max(500).transform(normalizeUppercaseText).optional()
});

const ahlClaimReviewSchema = z.object({
  approvedQuantity: z.coerce.number().int().min(0),
  rejectedQuantity: z.coerce.number().int().min(0),
  reviewNotes: z.string().trim().min(3).transform(normalizeUppercaseText)
});

const reviewSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().trim().min(3).transform(normalizeUppercaseText)
});

const MAX_CODE_RETRIES = 12;

type DB = Prisma.TransactionClient;

function assertWarrantyReviewAccess(req: Request, shopId: string) {
  assertShopAccess(req, shopId);

  const isSystemAdmin = req.user?.roles.includes('System Admin') === true;
  const isWarrantyManagerReviewer = isWarrantyManagerDesignation(req.user?.employeeProfile?.designation);
  const hasWarrantyPermission =
    isSystemAdmin || req.user?.permissions.includes(PERMISSIONS.WARRANTY_MANAGE) === true;

  if (hasWarrantyPermission && (isSystemAdmin || isWarrantyManagerReviewer)) {
    return;
  }

  throw new HttpError(403, 'Warranty reviews require a Warranty Manager or System Admin login.');
}

function normalizeVehicleField(value?: string | null): string {
  return (value ?? '').trim().toUpperCase();
}

function normalizeAhlReferenceId(value?: string | null): string {
  return (value ?? '').trim().toUpperCase();
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatPrintDate(value?: Date | string | null) {
  return value ? dayjs(value).format('DD MMM YYYY') : '-';
}

function formatPrintDateTime(value?: Date | string | null) {
  return value ? dayjs(value).format('DD MMM YYYY, hh:mm A') : '-';
}

function formatActorLabel(actor?: { fullName?: string | null; username?: string | null } | null) {
  return actor?.fullName?.trim() || actor?.username?.trim() || '-';
}

function getWarrantyVehiclePrimaryIdentity(warranty?: {
  serviceJob?: { vehicleRegistrationNo?: string | null; vehicleChassisNo?: string | null; vehicleEngineNo?: string | null } | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
  sale?: { invoiceNo?: string | null } | null;
} | null) {
  return (
    warranty?.serviceJob?.vehicleRegistrationNo?.trim() ||
    warranty?.vehicleChassisNo?.trim() ||
    warranty?.serviceJob?.vehicleChassisNo?.trim() ||
    warranty?.vehicleEngineNo?.trim() ||
    warranty?.serviceJob?.vehicleEngineNo?.trim() ||
    warranty?.sale?.invoiceNo?.trim() ||
    '-'
  );
}

function getWarrantyVehicleSecondaryIdentity(warranty?: {
  serviceJob?: { vehicleChassisNo?: string | null; vehicleEngineNo?: string | null } | null;
  vehicleChassisNo?: string | null;
  vehicleEngineNo?: string | null;
} | null) {
  const primary = getWarrantyVehiclePrimaryIdentity(warranty);
  const values = [
    warranty?.vehicleChassisNo?.trim(),
    warranty?.serviceJob?.vehicleChassisNo?.trim(),
    warranty?.vehicleEngineNo?.trim(),
    warranty?.serviceJob?.vehicleEngineNo?.trim()
  ].filter((value): value is string => Boolean(value) && value !== primary);

  return values.length ? Array.from(new Set(values)).join(' | ') : '-';
}

function renderNarrativeValue(value?: string | null) {
  return value?.trim()
    ? `<div class="erp-a4-note">${escapeHtml(value.trim())}</div>`
    : '<div class="erp-a4-note">-</div>';
}

function isClaimNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('claimNo');
  }

  if (typeof target === 'string') {
    return target.includes('claimNo');
  }

  return false;
}

function isAhlNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('ahlNo');
  }

  if (typeof target === 'string') {
    return target.includes('ahlNo');
  }

  return false;
}

async function getShopCode(shopId: string) {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: { code: true, name: true }
  });

  if (!shop) {
    throw new HttpError(404, 'Shop not found');
  }

  return { code: (shop.code ?? '').trim().toUpperCase(), name: shop.name };
}

async function generateClaimNo(tx: DB) {
  const latestClaim = await tx.warrantyClaim.findFirst({
    where: { claimNo: { startsWith: 'WCL-' } },
    select: { claimNo: true },
    orderBy: { claimNo: 'desc' }
  });

  for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
    const claimNo = nextCodeFromLatest('WCL', latestClaim?.claimNo, attempt);

    try {
      return claimNo;
    } catch (error) {
      if (isClaimNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new HttpError(500, 'Failed to generate claim number. Please retry.');
}

async function ensureWarrantyForSaleItem(
  tx: DB,
  sale: {
    id: string;
    invoiceNo: string;
    shopId: string;
    customerId: string | null;
    saleDate: Date;
  },
  saleItem: {
    id: string;
    partId: string | null;
    warrantyMonths: number;
  }
) {
  const existing = await tx.warranty.findFirst({
    where: {
      saleItemId: saleItem.id,
      status: { not: WarrantyStatus.VOID }
    },
    orderBy: { createdAt: 'asc' }
  });

  if (existing) {
    return existing;
  }

  if (!sale.customerId) {
    throw new HttpError(400, 'This invoice has no customer linked. Register a manual warranty first.');
  }

  if (!saleItem.partId) {
    throw new HttpError(400, 'Warranty claim requires a part-backed invoice line.');
  }

  if (Number(saleItem.warrantyMonths ?? 0) <= 0) {
    throw new HttpError(400, 'This invoice line does not have warranty coverage.');
  }

  return tx.warranty.create({
    data: {
      shopId: sale.shopId,
      customerId: sale.customerId,
      saleId: sale.id,
      saleItemId: saleItem.id,
      partId: saleItem.partId,
      startDate: sale.saleDate,
      endDate: dayjs(sale.saleDate).add(Number(saleItem.warrantyMonths ?? 0), 'month').toDate(),
      notes: `Auto warranty regenerated from invoice ${sale.invoiceNo}`
    }
  });
}

function getCommittedClaimQuantity(
  claims: Array<{ status: WarrantyClaimStatus; quantityClaimed: number | null }>
) {
  return claims
    .filter((claim) => claim.status !== WarrantyClaimStatus.REJECTED)
    .reduce((sum, claim) => sum + Number(claim.quantityClaimed ?? 0), 0);
}

export const warrantiesRouter = Router();
warrantiesRouter.use(authRequired);

warrantiesRouter.get(
  '/',
  validateQuery(warrantyListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, serviceJobId } = req.query as z.infer<typeof warrantyListQuerySchema>;
    assertShopAccess(req, shopId);

    await prisma.warranty.updateMany({
      where: {
        shopId,
        endDate: { lt: new Date() },
        status: WarrantyStatus.ACTIVE
      },
      data: { status: WarrantyStatus.EXPIRED }
    });

    const warranties = await prisma.warranty.findMany({
      where: {
        shopId,
        ...(serviceJobId ? { serviceJobId } : {})
      },
      include: {
        customer: true,
        part: true,
        sale: true,
        saleItem: true,
        serviceJob: true,
        claims: {
          include: {
            ahlSubmission: true
          },
          orderBy: { claimDate: 'desc' }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(warranties);
  })
);

warrantiesRouter.get(
  '/invoice-lookup',
  validateQuery(invoiceLookupQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId, invoiceNo } = req.query as z.infer<typeof invoiceLookupQuerySchema>;
    assertShopAccess(req, shopId);

    const sale = await prisma.sale.findFirst({
      where: {
        shopId,
        invoiceNo: invoiceNo.trim()
      },
      include: {
        customer: true,
        items: {
          include: {
            part: true
          }
        },
        warranties: {
          include: {
            claims: {
              include: {
                ahlSubmission: true
              }
            }
          }
        }
      }
    });

    if (!sale) {
      throw new HttpError(404, 'Invoice not found');
    }

    const items = sale.items.map((item) => {
      const relatedClaims = sale.warranties
        .filter((warranty) => warranty.saleItemId === item.id && warranty.status !== WarrantyStatus.VOID)
        .flatMap((warranty) => warranty.claims);
      const committedQty = getCommittedClaimQuantity(relatedClaims);
      const remainingClaimQty = Math.max(Number(item.quantity) - committedQty, 0);
      const eligible = Boolean(sale.customerId && item.partId && Number(item.warrantyMonths ?? 0) > 0 && remainingClaimQty > 0);

      let eligibilityMessage = '';
      if (!sale.customerId) {
        eligibilityMessage = 'This invoice has no customer-linked warranty record.';
      } else if (!item.partId) {
        eligibilityMessage = 'This invoice line is not a tracked part.';
      } else if (Number(item.warrantyMonths ?? 0) <= 0) {
        eligibilityMessage = 'No warranty coverage exists on this line.';
      } else if (remainingClaimQty <= 0) {
        eligibilityMessage = 'All claimable quantity is already used on this invoice line.';
      }

      return {
        saleItemId: item.id,
        description: item.description,
        part: item.part,
        quantitySold: Number(item.quantity),
        quantityClaimed: committedQty,
        quantityAvailableToClaim: remainingClaimQty,
        warrantyMonths: Number(item.warrantyMonths ?? 0),
        eligible,
        eligibilityMessage
      };
    });

    res.json({
      id: sale.id,
      invoiceNo: sale.invoiceNo,
      saleDate: sale.saleDate,
      customer: sale.customer,
      paymentMethod: sale.paymentMethod,
      items
    });
  })
);

warrantiesRouter.post(
  '/',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(warrantySchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);

    const [shop, customer] = await Promise.all([
      prisma.shop.findUnique({
        where: { id: req.body.shopId },
        select: { supportsServices: true }
      }),
      prisma.customer.findUnique({
        where: { id: req.body.customerId },
        select: { cnic: true }
      })
    ]);

    if (!shop) {
      throw new HttpError(404, 'Shop not found');
    }

    if (shop.supportsServices && !isValidCnic(customer?.cnic)) {
      throw new HttpError(400, 'Warranty and Free Service require customer CNIC in 00000-0000000-0 format');
    }

    if (req.body.partId) {
      const part = await prisma.part.findUnique({
        where: { id: req.body.partId },
        select: { id: true, shopId: true }
      });

      if (!part || part.shopId !== req.body.shopId) {
        throw new HttpError(400, 'Selected part is invalid for this shop');
      }
    }

    let serviceJob:
      | {
          id: string;
          shopId: string;
          customerId: string;
          vehicleChassisNo: string | null;
          vehicleEngineNo: string | null;
          vehiclePurchaseDate: Date | null;
        }
      | null = null;

    if (req.body.serviceJobId) {
      serviceJob = await prisma.serviceJob.findUnique({
        where: { id: req.body.serviceJobId },
        select: {
          id: true,
          shopId: true,
          customerId: true,
          vehicleChassisNo: true,
          vehicleEngineNo: true,
          vehiclePurchaseDate: true
        }
      });

      if (!serviceJob) {
        throw new HttpError(404, 'Service job not found for warranty');
      }

      if (serviceJob.shopId !== req.body.shopId) {
        throw new HttpError(400, 'Service job shop does not match warranty shop');
      }

      if (serviceJob.customerId !== req.body.customerId) {
        throw new HttpError(400, 'Service job customer does not match warranty customer');
      }

      if (!req.body.vehicleChassisNo || !req.body.vehicleEngineNo || !req.body.vehiclePurchaseDate) {
        throw new HttpError(
          400,
          'Service warranty requires Chassis Number, Engine Number, and Date of Purchase'
        );
      }

      if (
        serviceJob.vehicleChassisNo &&
        normalizeVehicleField(req.body.vehicleChassisNo) !== normalizeVehicleField(serviceJob.vehicleChassisNo)
      ) {
        throw new HttpError(400, 'Chassis Number does not match service job record');
      }
    }

    const warranty = await prisma.warranty.create({
      data: {
        shopId: req.body.shopId,
        customerId: req.body.customerId,
        saleId: req.body.saleId,
        saleItemId: req.body.saleItemId,
        partId: req.body.partId,
        serviceJobId: req.body.serviceJobId,
        serialNumber: req.body.serialNumber,
        vehicleChassisNo: req.body.vehicleChassisNo ?? serviceJob?.vehicleChassisNo ?? undefined,
        vehicleEngineNo: req.body.vehicleEngineNo ?? serviceJob?.vehicleEngineNo ?? undefined,
        vehiclePurchaseDate: req.body.vehiclePurchaseDate ?? serviceJob?.vehiclePurchaseDate ?? undefined,
        startDate: req.body.startDate,
        endDate: dayjs(req.body.startDate).add(req.body.months, 'month').toDate(),
        notes: req.body.notes
      }
    });

    await audit(prisma, {
      shopId: req.body.shopId,
      userId: req.user?.id,
      action: 'CREATE',
      entity: 'Warranty',
      entityId: warranty.id,
      details: {
        serviceJobId: req.body.serviceJobId,
        vehicleChassisNo: req.body.vehicleChassisNo ?? serviceJob?.vehicleChassisNo,
        vehicleEngineNo: req.body.vehicleEngineNo ?? serviceJob?.vehicleEngineNo,
        vehiclePurchaseDate: req.body.vehiclePurchaseDate ?? serviceJob?.vehiclePurchaseDate
      }
    });

    res.status(201).json(warranty);
  })
);

warrantiesRouter.get(
  '/claims',
  validateQuery(claimListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof claimListQuerySchema>;
    assertShopAccess(req, shopId);

    const claims = await prisma.warrantyClaim.findMany({
      where: { warranty: { shopId } },
      include: {
        warranty: {
          include: {
            customer: true,
            part: true,
            sale: true,
            saleItem: true,
            serviceJob: true
          }
        },
        ahlSubmission: true,
        reviewedBy: true
      },
      orderBy: { claimDate: 'desc' }
    });

    res.json(claims);
  })
);

warrantiesRouter.post(
  '/claims',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(claimSchema),
  asyncHandler(async (req, res) => {
    const warranty = await prisma.warranty.findUnique({
      where: { id: req.body.warrantyId },
      include: { customer: true }
    });
    if (!warranty) {
      throw new HttpError(404, 'Warranty not found');
    }

    assertShopAccess(req, warranty.shopId);

    if (warranty.status !== WarrantyStatus.ACTIVE || warranty.endDate < new Date()) {
      throw new HttpError(400, 'Warranty is not active');
    }

    const requiresVehicleVerification = Boolean(
      warranty.serviceJobId ||
        warranty.vehicleChassisNo ||
        warranty.vehicleEngineNo ||
        warranty.vehiclePurchaseDate
    );

    const submittedChassis = req.body.verifyVehicleChassisNo;
    const submittedEngine = req.body.verifyVehicleEngineNo;
    const submittedPurchaseDate = req.body.verifyVehiclePurchaseDate;
    const submittedAhlReferenceId = normalizeAhlReferenceId(req.body.ahlReferenceId);

    if (requiresVehicleVerification) {
      if (!submittedChassis || !submittedEngine || !submittedPurchaseDate) {
        throw new HttpError(
          400,
          'Claim verification requires Chassis Number, Engine Number, and Date of Purchase'
        );
      }

      if (
        warranty.vehicleChassisNo &&
        normalizeVehicleField(submittedChassis) !== normalizeVehicleField(warranty.vehicleChassisNo)
      ) {
        throw new HttpError(400, 'Chassis Number verification failed');
      }

      if (
        warranty.vehicleEngineNo &&
        normalizeVehicleField(submittedEngine) !== normalizeVehicleField(warranty.vehicleEngineNo)
      ) {
        throw new HttpError(400, 'Engine Number verification failed');
      }

      if (
        warranty.vehiclePurchaseDate &&
        !dayjs(submittedPurchaseDate).isSame(dayjs(warranty.vehiclePurchaseDate), 'day')
      ) {
        throw new HttpError(400, 'Date of Purchase verification failed');
      }
    }

    const claim = await prisma.$transaction(async (tx) => {
      let created: Awaited<ReturnType<typeof tx.warrantyClaim.create>> | null = null;

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const claimNo = nextCodeFromLatest(
          'WCL',
          (
            await tx.warrantyClaim.findFirst({
              where: { claimNo: { startsWith: 'WCL-' } },
              select: { claimNo: true },
              orderBy: { claimNo: 'desc' }
            })
          )?.claimNo,
          attempt
        );

        try {
          created = await tx.warrantyClaim.create({
            data: {
              warrantyId: warranty.id,
              ahlReferenceId: submittedAhlReferenceId,
              claimNo,
              quantityClaimed: 1,
              issueDescription: req.body.issueDescription,
              verifyVehicleChassisNo: submittedChassis,
              verifyVehicleEngineNo: submittedEngine,
              verifyVehiclePurchaseDate: submittedPurchaseDate,
              verificationPassed: requiresVehicleVerification ? true : false,
              verificationNotes: requiresVehicleVerification
                ? 'Verified against stored service warranty data'
                : 'Vehicle verification not required for this warranty',
              createdById: req.user?.id,
              status: WarrantyClaimStatus.SUBMITTED
            },
            include: { warranty: true }
          });
          break;
        } catch (error) {
          if (isClaimNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!created) {
        throw new HttpError(500, 'Failed to generate claim number. Please retry.');
      }

      await audit(tx, {
        shopId: warranty.shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'WarrantyClaim',
        entityId: created.id,
        details: {
          claimNo: created.claimNo,
          warrantyId: warranty.id,
          ahlReferenceId: created.ahlReferenceId,
          verificationPassed: created.verificationPassed
        }
      });

      await sendSMS(tx, {
        shopId: warranty.shopId,
        customerId: warranty.customerId,
        phone: warranty.customer.phone,
        message: `Warranty claim ${created.claimNo} submitted successfully`,
        triggerEvent: 'WARRANTY_CLAIM_SUBMITTED',
        referenceType: 'WarrantyClaim',
        referenceId: created.id
      });

      return created;
    });

    res.status(201).json(claim);
  })
);

warrantiesRouter.post(
  '/claims/receive-from-invoice',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(receiveInvoiceClaimSchema),
  asyncHandler(async (req, res) => {
    const { shopId, saleId, items } = req.body as z.infer<typeof receiveInvoiceClaimSchema>;
    assertShopAccess(req, shopId);

    const { code: shopCode } = await getShopCode(shopId);
    if (!['MAIN', 'MH'].includes(shopCode)) {
      throw new HttpError(400, 'Invoice-based warranty receiving is enabled for MAIN and MH only.');
    }

    const createdClaims = await prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({
        where: { id: saleId },
        include: {
          customer: true,
          items: {
            include: {
              part: true
            }
          }
        }
      });

      if (!sale || sale.shopId !== shopId) {
        throw new HttpError(404, 'Invoice not found for this shop');
      }

      if (!sale.customerId) {
        throw new HttpError(
          400,
          'This invoice has no customer-linked warranty record. Register a manual warranty first.'
        );
      }

      const created: Awaited<ReturnType<typeof tx.warrantyClaim.create>>[] = [];

      for (const requestItem of items) {
        const saleItem = sale.items.find((item) => item.id === requestItem.saleItemId);
        if (!saleItem) {
          throw new HttpError(400, 'Selected invoice line does not belong to this invoice.');
        }

        if (!saleItem.partId) {
          throw new HttpError(400, `${saleItem.description} is not a part-backed invoice line.`);
        }

        if (Number(saleItem.warrantyMonths ?? 0) <= 0) {
          throw new HttpError(400, `${saleItem.description} does not have warranty coverage.`);
        }

        const warranty = await ensureWarrantyForSaleItem(
          tx,
          {
            id: sale.id,
            invoiceNo: sale.invoiceNo,
            shopId: sale.shopId,
            customerId: sale.customerId,
            saleDate: sale.saleDate
          },
          {
            id: saleItem.id,
            partId: saleItem.partId,
            warrantyMonths: Number(saleItem.warrantyMonths ?? 0)
          }
        );

        const existingClaims = await tx.warrantyClaim.findMany({
          where: {
            warrantyId: warranty.id,
            status: { not: WarrantyClaimStatus.REJECTED }
          }
        });

        const committedQty = getCommittedClaimQuantity(existingClaims);
        const remainingQty = Math.max(Number(saleItem.quantity) - committedQty, 0);
        if (requestItem.quantityClaimed > remainingQty) {
          throw new HttpError(
            400,
            `Only ${remainingQty} qty is still claimable for ${saleItem.part?.code ?? saleItem.description}.`
          );
        }

        let createdClaim: Awaited<ReturnType<typeof tx.warrantyClaim.create>> | null = null;

        for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
          const claimNo = nextCodeFromLatest(
            'WCL',
            (
              await tx.warrantyClaim.findFirst({
                where: { claimNo: { startsWith: 'WCL-' } },
                select: { claimNo: true },
                orderBy: { claimNo: 'desc' }
              })
            )?.claimNo,
            attempt
          );

          try {
            createdClaim = await tx.warrantyClaim.create({
              data: {
                warrantyId: warranty.id,
                claimNo,
                quantityClaimed: requestItem.quantityClaimed,
                issueDescription: requestItem.issueDescription,
                verificationPassed: true,
                verificationNotes: `Received against invoice ${sale.invoiceNo}`,
                receivedNotes: requestItem.receivedNotes,
                receivedAt: new Date(),
                createdById: req.user?.id,
                status: WarrantyClaimStatus.RECEIVED
              }
            });
            break;
          } catch (error) {
            if (isClaimNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
              continue;
            }
            throw error;
          }
        }

        if (!createdClaim) {
          throw new HttpError(500, 'Failed to generate claim number. Please retry.');
        }

        created.push(createdClaim);
      }

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'WarrantyClaim',
        entityId: sale.id,
        details: {
          mode: 'INVOICE_RECEIVE',
          invoiceNo: sale.invoiceNo,
          claims: created.map((claim) => ({ id: claim.id, claimNo: claim.claimNo, quantity: claim.quantityClaimed }))
        }
      });

      if (sale.customer?.phone) {
        await sendSMS(tx, {
          shopId,
          customerId: sale.customer.id,
          phone: sale.customer.phone,
          message: `${created.length} warranty claim${created.length === 1 ? '' : 's'} received against invoice ${sale.invoiceNo}`,
          triggerEvent: 'WARRANTY_CLAIM_RECEIVED',
          referenceType: 'Sale',
          referenceId: sale.id
        });
      }

      return created;
    });

    res.status(201).json(createdClaims);
  })
);

warrantiesRouter.patch(
  '/claims/:id/deliver',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(deliverClaimSchema),
  asyncHandler(async (req, res) => {
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.warrantyClaim.findUnique({
        where: { id: req.params.id },
        include: {
          warranty: {
            include: {
              customer: true,
              part: true,
              sale: true
            }
          }
        }
      });

      if (!claim) {
        throw new HttpError(404, 'Claim not found');
      }

      assertShopAccess(req, claim.warranty.shopId);

      const deliverableStatuses = new Set<WarrantyClaimStatus>([
        WarrantyClaimStatus.RECEIVED,
        WarrantyClaimStatus.APPROVED
      ]);
      if (!deliverableStatuses.has(claim.status)) {
        throw new HttpError(400, 'Only received warranty claims can be delivered.');
      }

      if (!claim.warranty.partId || !claim.warranty.part) {
        throw new HttpError(400, 'Replacement delivery requires a tracked part.');
      }

      const stock = await tx.inventoryStock.findUnique({
        where: {
          shopId_partId: {
            shopId: claim.warranty.shopId,
            partId: claim.warranty.partId
          }
        }
      });

      const availableQty = Math.max(Number(stock?.quantity ?? 0) - Number(stock?.reserved ?? 0), 0);
      if (availableQty < Number(claim.quantityClaimed ?? 0)) {
        throw new HttpError(
          400,
          `Only ${availableQty} qty is available for ${claim.warranty.part.code} - ${claim.warranty.part.name}.`
        );
      }

      await tx.inventoryStock.update({
        where: {
          shopId_partId: {
            shopId: claim.warranty.shopId,
            partId: claim.warranty.partId
          }
        },
        data: {
          quantity: {
            decrement: Number(claim.quantityClaimed ?? 0)
          }
        }
      });

      await tx.inventoryTransaction.create({
        data: {
          shopId: claim.warranty.shopId,
          partId: claim.warranty.partId,
          txnType: InventoryTxnType.RETURN_OUT,
          quantity: Number(claim.quantityClaimed ?? 0),
          referenceType: 'WARRANTY',
          referenceId: claim.id,
          notes: `Warranty replacement delivered for ${claim.claimNo}`,
          createdById: req.user?.id
        }
      });

      const delivered = await tx.warrantyClaim.update({
        where: { id: claim.id },
        data: {
          status: WarrantyClaimStatus.DELIVERED,
          deliveredAt: new Date(),
          deliveredNotes: req.body.deliveredNotes,
          reviewNotes: claim.reviewNotes ?? 'Replacement delivered'
        },
        include: {
          warranty: {
            include: {
              customer: true,
              part: true,
              sale: true
            }
          }
        }
      });

      await audit(tx, {
        shopId: claim.warranty.shopId,
        userId: req.user?.id,
        action: 'UPDATE',
        entity: 'WarrantyClaim',
        entityId: claim.id,
        details: {
          actionType: 'DELIVER_REPLACEMENT',
          claimNo: claim.claimNo,
          quantityClaimed: claim.quantityClaimed
        }
      });

      if (claim.warranty.customer?.phone) {
        await sendSMS(tx, {
          shopId: claim.warranty.shopId,
          customerId: claim.warranty.customerId,
          phone: claim.warranty.customer.phone,
          message: `Replacement delivered for warranty claim ${claim.claimNo}`,
          triggerEvent: 'WARRANTY_CLAIM_DELIVERED',
          referenceType: 'WarrantyClaim',
          referenceId: claim.id
        });
      }

      return delivered;
    });

    res.json(updated);
  })
);

warrantiesRouter.get(
  '/ahl-submissions',
  validateQuery(ahlSubmissionListQuerySchema),
  asyncHandler(async (req, res) => {
    const { shopId } = req.query as z.infer<typeof ahlSubmissionListQuerySchema>;
    assertShopAccess(req, shopId);

    const { code: shopCode } = await getShopCode(shopId);
    if (shopCode !== 'MAIN') {
      return res.json([]);
    }

    const submissions = await prisma.warrantyAhlSubmission.findMany({
      where: { shopId },
      include: {
        claims: {
          include: {
            warranty: {
              include: {
                customer: true,
                part: true,
                sale: true
              }
            }
          },
          orderBy: { claimDate: 'asc' }
        }
      },
      orderBy: { submittedAt: 'desc' }
    });

    res.json(submissions);
  })
);

warrantiesRouter.post(
  '/ahl-submissions',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(ahlSubmissionSchema),
  asyncHandler(async (req, res) => {
    const { shopId, ahlNo, claimIds, notes } = req.body as z.infer<typeof ahlSubmissionSchema>;
    assertShopAccess(req, shopId);
    const normalizedAhlNo = normalizeAhlReferenceId(ahlNo);

    const { code: shopCode } = await getShopCode(shopId);
    if (shopCode !== 'MAIN') {
      throw new HttpError(400, 'AHL warranty submission is available in MAIN only.');
    }

    const submission = await prisma.$transaction(async (tx) => {
      const claims = await tx.warrantyClaim.findMany({
        where: {
          id: { in: claimIds }
        },
        include: {
          warranty: {
            include: {
              part: true,
              customer: true,
              sale: true
            }
          }
        }
      });

      if (claims.length !== claimIds.length) {
        throw new HttpError(400, 'Some selected claims were not found.');
      }

      const mismatchedClaims = claims.filter(
        (claim) => normalizeAhlReferenceId(claim.ahlReferenceId) && normalizeAhlReferenceId(claim.ahlReferenceId) !== normalizedAhlNo
      );
      if (mismatchedClaims.length > 0) {
        throw new HttpError(
          400,
          `Selected claims are tied to another AHL ID. Expected ${normalizedAhlNo} for ${mismatchedClaims
            .map((claim) => claim.claimNo)
            .join(', ')}.`
        );
      }

      for (const claim of claims) {
        if (claim.warranty.shopId !== shopId) {
          throw new HttpError(400, 'Selected claims must belong to the same shop.');
        }

        if (claim.status !== WarrantyClaimStatus.DELIVERED) {
          throw new HttpError(400, `${claim.claimNo} must be delivered before AHL submission.`);
        }

        if (claim.ahlSubmissionId) {
          throw new HttpError(400, `${claim.claimNo} is already linked to AHL ${claim.ahlSubmissionId}.`);
        }

        if (!claim.warranty.part) {
          throw new HttpError(400, `${claim.claimNo} is missing part details for AHL submission.`);
        }
      }

      const receivableAmount = roundMoney(
        claims.reduce(
          (sum, claim) => sum + Number(claim.warranty.part?.purchasePrice ?? 0) * Number(claim.quantityClaimed ?? 0),
          0
        )
      );

      let createdSubmission: Awaited<ReturnType<typeof tx.warrantyAhlSubmission.create>> | null = null;

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        try {
          createdSubmission = await tx.warrantyAhlSubmission.create({
            data: {
              shopId,
              ahlNo: normalizedAhlNo,
              notes,
              receivableAmount
            }
          });
          break;
        } catch (error) {
          if (isAhlNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!createdSubmission) {
        throw new HttpError(500, 'Failed to create AHL submission. Please retry.');
      }

      for (const claim of claims) {
        const unitCost = roundMoney(Number(claim.warranty.part?.purchasePrice ?? 0));
        const lineAmount = roundMoney(unitCost * Number(claim.quantityClaimed ?? 0));

        await tx.warrantyClaim.update({
          where: { id: claim.id },
          data: {
            ahlSubmissionId: createdSubmission.id,
            ahlReferenceId: createdSubmission.ahlNo,
            ahlSubmittedAt: new Date(),
            ahlUnitCost: unitCost,
            ahlSubmittedAmount: lineAmount,
            status: WarrantyClaimStatus.AHL_SUBMITTED
          }
        });
      }

      await createBalancedFinancialEntries(
        tx,
        [
          {
            shopId,
            accountHeadCode: 'RECEIVABLE',
            source: FinancialSource.WARRANTY,
            sourceRefId: createdSubmission.id,
            description: `AHL warranty receivable ${createdSubmission.ahlNo}`,
            direction: FinancialDirection.DEBIT,
            amount: receivableAmount,
            createdById: req.user?.id
          },
          {
            shopId,
            accountHeadCode: 'WARRANTY_RECOVERY',
            source: FinancialSource.WARRANTY,
            sourceRefId: createdSubmission.id,
            description: `Warranty recovery booked ${createdSubmission.ahlNo}`,
            direction: FinancialDirection.CREDIT,
            amount: receivableAmount,
            createdById: req.user?.id
          }
        ],
        { label: `Warranty submission ${createdSubmission.ahlNo}` }
      );

      await audit(tx, {
        shopId,
        userId: req.user?.id,
        action: 'CREATE',
        entity: 'WarrantyAhlSubmission',
        entityId: createdSubmission.id,
        details: {
          ahlNo: createdSubmission.ahlNo,
          claims: claims.map((claim) => claim.claimNo),
          receivableAmount
        }
      });

      return tx.warrantyAhlSubmission.findUniqueOrThrow({
        where: { id: createdSubmission.id },
        include: {
          claims: {
            include: {
              warranty: {
                include: {
                  customer: true,
                  part: true,
                  sale: true
                }
              }
            }
          }
        }
      });
    });

    res.status(201).json(submission);
  })
);

warrantiesRouter.patch(
  '/ahl-submissions/:submissionId/claims/:claimId/review',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(ahlClaimReviewSchema),
  asyncHandler(async (req, res) => {
    const updated = await prisma.$transaction(async (tx) => {
      const claim = await tx.warrantyClaim.findUnique({
        where: { id: req.params.claimId },
        include: {
          ahlSubmission: true,
          warranty: {
            include: {
              part: true,
              customer: true
            }
          }
        }
      });

      if (!claim || claim.ahlSubmissionId !== req.params.submissionId || !claim.ahlSubmission) {
        throw new HttpError(404, 'AHL-linked claim not found');
      }

      assertWarrantyReviewAccess(req, claim.warranty.shopId);

      const pendingAhlReviewStatuses = new Set<WarrantyClaimStatus>([
        WarrantyClaimStatus.AHL_SUBMITTED,
        WarrantyClaimStatus.AHL_PARTIAL
      ]);
      if (!pendingAhlReviewStatuses.has(claim.status)) {
        throw new HttpError(400, 'This claim is not waiting for AHL review.');
      }

      const approvedQuantity = Number(req.body.approvedQuantity ?? 0);
      const rejectedQuantity = Number(req.body.rejectedQuantity ?? 0);
      const claimedQuantity = Number(claim.quantityClaimed ?? 0);

      if (approvedQuantity + rejectedQuantity !== claimedQuantity) {
        throw new HttpError(
          400,
          `Approved qty plus rejected qty must equal claimed qty ${claimedQuantity} for ${claim.claimNo}.`
        );
      }

      const unitCost = roundMoney(Number(claim.ahlUnitCost ?? claim.warranty.part?.purchasePrice ?? 0));
      const rejectedAmount = roundMoney(rejectedQuantity * unitCost);

      if (rejectedAmount > 0) {
        await createBalancedFinancialEntries(
          tx,
          [
            {
              shopId: claim.warranty.shopId,
              accountHeadCode: 'RECEIVABLE',
              source: FinancialSource.WARRANTY,
              sourceRefId: claim.ahlSubmission.id,
              description: `AHL rejection adjustment ${claim.ahlSubmission.ahlNo} / ${claim.claimNo}`,
              direction: FinancialDirection.CREDIT,
              amount: rejectedAmount,
              createdById: req.user?.id
            },
            {
              shopId: claim.warranty.shopId,
              accountHeadCode: 'WARRANTY_RECOVERY',
              source: FinancialSource.WARRANTY,
              sourceRefId: claim.ahlSubmission.id,
              description: `Warranty recovery reversal ${claim.ahlSubmission.ahlNo} / ${claim.claimNo}`,
              direction: FinancialDirection.DEBIT,
              amount: rejectedAmount,
              createdById: req.user?.id
            }
          ],
          { label: `Warranty rejection ${claim.ahlSubmission.ahlNo}` }
        );
      }

      const nextStatus = WarrantyClaimStatus.CLOSED;

      const savedClaim = await tx.warrantyClaim.update({
        where: { id: claim.id },
        data: {
          status: nextStatus,
          ahlApprovedQuantity: approvedQuantity,
          ahlRejectedQuantity: rejectedQuantity,
          ahlReviewNotes: req.body.reviewNotes,
          reviewedById: req.user?.id,
          reviewedAt: new Date()
        },
        include: {
          ahlSubmission: true,
          warranty: {
            include: {
              customer: true,
              part: true,
              sale: true
            }
          }
        }
      });

      const batchClaims = await tx.warrantyClaim.findMany({
        where: { ahlSubmissionId: claim.ahlSubmissionId }
      });

      const finalizedAhlStatuses = new Set<WarrantyClaimStatus>([
        WarrantyClaimStatus.APPROVED,
        WarrantyClaimStatus.REJECTED,
        WarrantyClaimStatus.AHL_PARTIAL,
        WarrantyClaimStatus.CLOSED
      ]);
      const allReviewed = batchClaims.every((entry) => finalizedAhlStatuses.has(entry.status));
      const hasAnyShortfall = batchClaims.some((entry) => Number(entry.ahlRejectedQuantity ?? 0) > 0);

      const nextSubmissionStatus = allReviewed
        ? hasAnyShortfall
          ? WarrantyAhlSubmissionStatus.PARTIAL
          : WarrantyAhlSubmissionStatus.CLOSED
        : WarrantyAhlSubmissionStatus.SUBMITTED;

      await tx.warrantyAhlSubmission.update({
        where: { id: claim.ahlSubmissionId! },
        data: {
          status: nextSubmissionStatus
        }
      });

      await audit(tx, {
        shopId: claim.warranty.shopId,
        userId: req.user?.id,
        action: 'UPDATE',
        entity: 'WarrantyClaim',
        entityId: claim.id,
        details: {
          actionType: 'AHL_REVIEW',
          submissionNo: claim.ahlSubmission.ahlNo,
          approvedQuantity,
          rejectedQuantity
        }
      });

      const batchRejectedAmount = roundMoney(
        batchClaims.reduce(
          (sum, entry) => sum + Number(entry.ahlRejectedQuantity ?? 0) * Number(entry.ahlUnitCost ?? 0),
          0
        )
      );

      const batchApprovedQuantity = batchClaims.reduce((sum, entry) => sum + Number(entry.ahlApprovedQuantity ?? 0), 0);
      const batchRejectedQuantity = batchClaims.reduce((sum, entry) => sum + Number(entry.ahlRejectedQuantity ?? 0), 0);
      const netReceivableAmount = roundMoney(Number(claim.ahlSubmission.receivableAmount ?? 0) - batchRejectedAmount);

      return {
        ...savedClaim,
        submissionStatus: nextSubmissionStatus,
        remainingClaimsToReview: batchClaims.filter((entry) => !finalizedAhlStatuses.has(entry.status)).length,
        rejectedAmount,
        batchApprovedQuantity,
        batchRejectedQuantity,
        batchRejectedAmount,
        netReceivableAmount
      };
    });

    res.json(updated);
  })
);

warrantiesRouter.patch(
  '/claims/:id/review',
  requirePermission(PERMISSIONS.WARRANTY_MANAGE),
  validateBody(reviewSchema),
  asyncHandler(async (req, res) => {
    const claim = await prisma.warrantyClaim.findUnique({
      where: { id: req.params.id },
      include: {
        warranty: {
          include: {
            customer: true
          }
        }
      }
    });

    if (!claim) {
      throw new HttpError(404, 'Claim not found');
    }

    assertWarrantyReviewAccess(req, claim.warranty.shopId);

    const reviewableStatuses = new Set<WarrantyClaimStatus>([
      WarrantyClaimStatus.SUBMITTED,
      WarrantyClaimStatus.RECEIVED
    ]);
    if (!reviewableStatuses.has(claim.status)) {
      throw new HttpError(400, 'This claim is already reviewed or is no longer waiting claim review.');
    }

    const updated = await prisma.warrantyClaim.update({
      where: { id: claim.id },
      data: {
        status: req.body.status === 'APPROVED' ? WarrantyClaimStatus.APPROVED : WarrantyClaimStatus.REJECTED,
        reviewNotes: req.body.reviewNotes,
        reviewedById: req.user?.id,
        reviewedAt: new Date()
      }
    });

    await sendSMS(prisma, {
      shopId: claim.warranty.shopId,
      customerId: claim.warranty.customerId,
      phone: claim.warranty.customer.phone,
      message: `Warranty claim ${claim.claimNo} ${updated.status.toLowerCase()}`,
      triggerEvent: 'WARRANTY_CLAIM_REVIEWED',
      referenceType: 'WarrantyClaim',
      referenceId: claim.id
    });

    res.json(updated);
  })
);

warrantiesRouter.get(
  '/claims/:id/print',
  asyncHandler(async (req, res) => {
    const claim = await prisma.warrantyClaim.findUnique({
      where: { id: req.params.id },
      include: {
        warranty: {
          include: {
            customer: true,
            part: true,
            sale: true,
            saleItem: true,
            serviceJob: true,
            shop: {
              select: {
                id: true,
                code: true,
                name: true,
                receiptHeaderTitle: true,
                receiptHeaderSubtitle: true,
                receiptFooterLine1: true,
                receiptFooterLine2: true,
                receiptFooterLine3: true,
                printLogoDataUrl: true
              }
            }
          }
        },
        ahlSubmission: true,
        createdBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        reviewedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      }
    });

    if (!claim) {
      throw new HttpError(404, 'Warranty claim not found');
    }

    assertShopAccess(req, claim.warranty.shopId);

    const trackingCode = buildTrackingCode(claim.warranty.shop.code, 'WARRANTY-CLAIM', claim.claimNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: claim.warranty.shopId,
      sourceType: 'WARRANTY_CLAIM',
      sourceId: claim.id,
      documentRef: claim.claimNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        claimNo: claim.claimNo,
        status: claim.status,
        ahlNo: claim.ahlSubmission?.ahlNo ?? claim.ahlReferenceId ?? null,
        invoiceNo: claim.warranty.sale?.invoiceNo ?? null,
        serviceJobNo: claim.warranty.serviceJob?.jobNo ?? null,
        customer:
          claim.warranty.customer.businessName ||
          claim.warranty.customer.fullName ||
          null
      }
    });

    const unitCost = roundMoney(Number(claim.ahlUnitCost ?? claim.warranty.part?.purchasePrice ?? 0));
    const approvedQuantity = Number(claim.ahlApprovedQuantity ?? 0);
    const rejectedQuantity = Number(claim.ahlRejectedQuantity ?? 0);
    const submittedAmount = roundMoney(Number(claim.ahlSubmittedAmount ?? unitCost * Number(claim.quantityClaimed ?? 0)));
    const rejectedAmount = roundMoney(rejectedQuantity * unitCost);
    const netReceivableAmount = Math.max(roundMoney(submittedAmount - rejectedAmount), 0);
    const customerName =
      claim.warranty.customer.businessName ||
      claim.warranty.customer.fullName ||
      '-';
    const warrantyProvider = claim.warranty.warrantyProvider?.trim() || '-';
    const statusHtml =
      claim.ahlSubmissionId || claim.ahlSubmittedAt
        ? ''
        : '<div class="erp-a4-status erp-a4-status--muted">This claim is still in internal processing. AHL receivable figures remain provisional until the claim is submitted to AHL.</div>';
    const watermarkHtml =
      claim.status === WarrantyClaimStatus.REJECTED
        ? '<div class="erp-a4-watermark"><span>REJECTED</span></div>'
        : '';

    const html = renderA4ReportDocument({
      documentTitle: 'Warranty Claim Sheet',
      documentRef: claim.claimNo,
      heroEyebrow: 'Warranty Operations',
      heroBadge: claim.status.replaceAll('_', ' '),
      statusHtml,
      watermarkHtml,
      brand: buildA4PrintBrandProfile(claim.warranty.shop, claim.warranty.shop.name),
      summaryCards: [
        { label: 'Claim Qty', value: String(Number(claim.quantityClaimed ?? 0)) },
        { label: 'Approved Qty', value: String(approvedQuantity), tone: approvedQuantity > 0 ? 'success' : 'muted' },
        { label: 'Rejected Qty', value: String(rejectedQuantity), tone: rejectedQuantity > 0 ? 'warning' : 'muted' },
        { label: 'Submitted Amount', value: formatMoney(submittedAmount) },
        { label: 'Unit Cost', value: formatMoney(unitCost), tone: 'muted' },
        { label: 'Net Receivable', value: formatMoney(netReceivableAmount), tone: netReceivableAmount > 0 ? 'success' : 'warning' }
      ],
      bodyHtml: [
        renderA4Panel(
          'Claim Overview',
          renderA4MetaTable([
            [
              { label: 'Claim No', value: claim.claimNo },
              { label: 'Claim Date', value: formatPrintDateTime(claim.claimDate) }
            ],
            [
              { label: 'Status', value: claim.status.replaceAll('_', ' ') },
              { label: 'Tracking Code', value: trackingCode }
            ],
            [
              { label: 'Invoice No', value: claim.warranty.sale?.invoiceNo ?? '-' },
              { label: 'Service Job', value: claim.warranty.serviceJob?.jobNo ?? '-' }
            ],
            [
              { label: 'AHL ID', value: claim.ahlSubmission?.ahlNo ?? claim.ahlReferenceId ?? '-' },
              { label: 'AHL Batch Status', value: claim.ahlSubmission?.status?.replaceAll('_', ' ') ?? '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Customer & Vehicle',
          renderA4MetaTable([
            [
              { label: 'Customer', value: customerName },
              { label: 'Contact', value: claim.warranty.customer.phone ?? '-' }
            ],
            [
              { label: 'CNIC', value: claim.warranty.customer.cnic ?? '-' },
              { label: 'Claim Owner Shop', value: `${claim.warranty.shop.code} - ${claim.warranty.shop.name}` }
            ],
            [
              { label: 'Primary Identity', value: getWarrantyVehiclePrimaryIdentity(claim.warranty) },
              { label: 'Vehicle Detail', value: getWarrantyVehicleSecondaryIdentity(claim.warranty) }
            ],
            [
              { label: 'Vehicle Purchase Date', value: formatPrintDate(claim.warranty.vehiclePurchaseDate) },
              { label: 'Serial Number', value: claim.warranty.serialNumber ?? '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Part & Warranty Coverage',
          renderA4MetaTable([
            [
              {
                label: 'Part',
                value: `${claim.warranty.part?.code ?? '-'} - ${claim.warranty.part?.name ?? '-'}`
              },
              { label: 'Warranty Status', value: claim.warranty.status.replaceAll('_', ' ') }
            ],
            [
              { label: 'Warranty Start', value: formatPrintDate(claim.warranty.startDate) },
              { label: 'Warranty End', value: formatPrintDate(claim.warranty.endDate) }
            ],
            [
              { label: 'Warranty Provider', value: warrantyProvider },
              { label: 'Coverage Source', value: claim.warranty.serviceJobId ? 'Service Job Coverage' : claim.warranty.saleId ? 'Invoice Coverage' : 'Manual Warranty' }
            ]
          ])
        ),
        renderA4Panel(
          'Verification Snapshot',
          renderA4MetaTable([
            [
              {
                label: 'Verified Chassis',
                value:
                  claim.verifyVehicleChassisNo ||
                  claim.warranty.vehicleChassisNo ||
                  claim.warranty.serviceJob?.vehicleChassisNo ||
                  '-'
              },
              {
                label: 'Verified Engine',
                value:
                  claim.verifyVehicleEngineNo ||
                  claim.warranty.vehicleEngineNo ||
                  claim.warranty.serviceJob?.vehicleEngineNo ||
                  '-'
              }
            ],
            [
              {
                label: 'Verified Purchase Date',
                value: formatPrintDate(claim.verifyVehiclePurchaseDate || claim.warranty.vehiclePurchaseDate)
              },
              { label: 'Verification Result', value: claim.verificationPassed ? 'Passed' : 'Not Required / Failed' }
            ],
            [
              { label: 'Verification Notes', value: claim.verificationNotes ?? '-' },
              { label: 'Reviewed By', value: formatActorLabel(claim.reviewedBy) }
            ]
          ])
        ),
        renderA4Panel(
          'Review & AHL Summary',
          renderA4MetaTable([
            [
              { label: 'AHL Submitted At', value: formatPrintDateTime(claim.ahlSubmittedAt || claim.ahlSubmission?.submittedAt) },
              { label: 'AHL Receivable', value: formatMoney(Number(claim.ahlSubmission?.receivableAmount ?? 0)), numeric: true }
            ],
            [
              { label: 'Submitted Amount', value: formatMoney(submittedAmount), numeric: true },
              { label: 'Unit Cost', value: formatMoney(unitCost), numeric: true }
            ],
            [
              { label: 'Approved Quantity', value: String(approvedQuantity), numeric: true },
              { label: 'Rejected Quantity', value: String(rejectedQuantity), numeric: true }
            ],
            [
              { label: 'Rejected Amount', value: formatMoney(rejectedAmount), numeric: true },
              { label: 'Net Receivable', value: formatMoney(netReceivableAmount), numeric: true }
            ],
            [
              { label: 'Review Notes', value: claim.reviewNotes ?? '-' },
              { label: 'AHL Review Notes', value: claim.ahlReviewNotes ?? '-' }
            ]
          ])
        ),
        renderA4Panel(
          'Claim Narrative & Notes',
          `
            <div>
              <strong>Issue Description</strong>
              ${renderNarrativeValue(claim.issueDescription)}
            </div>
            <div>
              <strong>Received Notes</strong>
              ${renderNarrativeValue(claim.receivedNotes)}
            </div>
            <div>
              <strong>Delivered Notes</strong>
              ${renderNarrativeValue(claim.deliveredNotes)}
            </div>
          `
        ),
        renderA4Panel(
          'Processing Timeline',
          renderA4MetaTable([
            [
              { label: 'Created At', value: formatPrintDateTime(claim.createdAt) },
              { label: 'Created By', value: formatActorLabel(claim.createdBy) }
            ],
            [
              { label: 'Received At', value: formatPrintDateTime(claim.receivedAt) },
              { label: 'Delivered At', value: formatPrintDateTime(claim.deliveredAt) }
            ],
            [
              { label: 'Reviewed At', value: formatPrintDateTime(claim.reviewedAt) },
              { label: 'Last Updated', value: formatPrintDateTime(claim.updatedAt) }
            ]
          ])
        )
      ].join('')
    });

    res.type('html').send(html);
  })
);
