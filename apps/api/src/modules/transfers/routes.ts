import { InterShopRequestStatus, InventoryTxnType, Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody, validateQuery } from '../../middleware/validate.js';
import { audit } from '../../utils/audit.js';
import {
  buildA4PrintBrandProfile,
  renderA4MetaTable,
  renderA4Panel,
  renderA4ReportDocument
} from '../../utils/a4-print.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { assertFinancialPeriodOpen } from '../../utils/financial-period-lock.js';
import { allocateFifoCostBatches, materializeReferenceAllocationsAsIncomingBatches } from '../../utils/inventory-costing.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { sendSMS } from '../../utils/sms.js';
import { normalizeUppercaseText } from '../../utils/text-normalization.js';
import {
  buildTrackingCode,
  buildTrackingUrl,
  createPrintLog,
  escapeHtml
} from '../../utils/thermal-print.js';

const requestSchema = z.object({
  fromShopId: z.string().uuid(),
  toShopId: z.string().uuid(),
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid(),
      quantityRequested: z.coerce.number().int().min(1),
      notes: z.string().trim().transform(normalizeUppercaseText).optional()
    })
  )
});

const reviewSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  items: z
    .array(
      z.object({
        partId: z.string().uuid(),
        quantityApproved: z.coerce.number().int().min(0)
      })
    )
    .optional()
});

const dispatchSchema = z.object({
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid(),
      quantityDispatched: z.coerce.number().int().min(1)
    })
  )
});

const receiveSchema = z.object({
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid(),
      quantityReceived: z.coerce.number().int().min(0),
      quantityReturned: z.coerce.number().int().min(0).optional().default(0)
    })
  )
});

const verifyReturnSchema = z.object({
  notes: z.string().trim().transform(normalizeUppercaseText).optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid(),
      quantityReturned: z.coerce.number().int().min(0)
    })
  )
});

const cancelSchema = z.object({
  notes: z.string().trim().transform(normalizeUppercaseText).optional()
});

const requestsListQuerySchema = z.object({
  shopId: z.string().uuid().optional(),
  status: z.nativeEnum(InterShopRequestStatus).optional(),
  query: z.string().trim().max(120).optional()
});

const supplierCatalogQuerySchema = z.object({
  requestingShopId: z.string().uuid(),
  supplyingShopId: z.string().uuid(),
  query: z.string().trim().max(120).optional()
});

type ReceiveBody = z.infer<typeof receiveSchema>;
type VerifyReturnBody = z.infer<typeof verifyReturnSchema>;
type TransferCapabilityShop = {
  id: string;
  code: string;
  name: string;
  supportsInterShopTransfers: boolean;
};

export const transfersRouter = Router();
transfersRouter.use(authRequired);

async function getTransferCapabilityShopOrThrow(shopId: string, roleLabel: string): Promise<TransferCapabilityShop> {
  const shop = await prisma.shop.findUnique({
    where: { id: shopId },
    select: {
      id: true,
      code: true,
      name: true,
      supportsInterShopTransfers: true
    }
  });

  if (!shop) {
    throw new HttpError(404, `${roleLabel} shop not found`);
  }

  if (!shop.supportsInterShopTransfers) {
    throw new HttpError(400, `${shop.code} is not enabled for inter-shop transfers`);
  }

  return shop;
}

async function assertTransferPairEnabled(fromShopId: string, toShopId: string) {
  await Promise.all([
    getTransferCapabilityShopOrThrow(fromShopId, 'Requesting'),
    getTransferCapabilityShopOrThrow(toShopId, 'Supplying')
  ]);
}

async function generateTransferRequestNo(tx: Prisma.TransactionClient, offset = 0) {
  const latest = await tx.interShopRequest.findFirst({
    orderBy: { createdAt: 'desc' },
    select: { requestNo: true }
  });

  return nextCodeFromLatest('TRF', latest?.requestNo, offset);
}

async function ensureTransferReceivingPart(
  tx: Prisma.TransactionClient,
  receivingShopId: string,
  supplierPartId: string
) {
  const supplierPart = await tx.part.findUnique({
    where: { id: supplierPartId },
    include: {
      category: true
    }
  });

  if (!supplierPart) {
    throw new HttpError(404, 'Supplier part not found for transfer receive');
  }

  let targetCategory = await tx.partCategory.findFirst({
    where: {
      shopId: receivingShopId,
      name: supplierPart.category.name
    }
  });

  if (!targetCategory) {
    targetCategory = await tx.partCategory.create({
      data: {
        shopId: receivingShopId,
        name: supplierPart.category.name,
        description: supplierPart.category.description ?? undefined
      }
    });
  }

  const existingPart = await tx.part.findFirst({
    where: {
      shopId: receivingShopId,
      code: supplierPart.code
    }
  });

  if (existingPart) {
    return tx.part.update({
      where: { id: existingPart.id },
      data: {
        categoryId: targetCategory.id,
        name: supplierPart.name,
        description: supplierPart.description,
        purchasePrice: supplierPart.purchasePrice,
        salePrice: supplierPart.salePrice,
        wholesalePrice: supplierPart.wholesalePrice,
        applicableModels: supplierPart.applicableModels,
        warrantyApplicable: supplierPart.warrantyApplicable,
        warrantyMonths: supplierPart.warrantyMonths,
        reorderLevel: supplierPart.reorderLevel,
        isOnline: supplierPart.isOnline
      }
    });
  }

  return tx.part.create({
    data: {
      shopId: receivingShopId,
      categoryId: targetCategory.id,
      code: supplierPart.code,
      name: supplierPart.name,
      description: supplierPart.description ?? undefined,
      purchasePrice: supplierPart.purchasePrice,
      salePrice: supplierPart.salePrice,
      wholesalePrice: supplierPart.wholesalePrice,
      applicableModels: supplierPart.applicableModels,
      warrantyApplicable: supplierPart.warrantyApplicable,
      warrantyMonths: supplierPart.warrantyMonths,
      reorderLevel: supplierPart.reorderLevel,
      isOnline: supplierPart.isOnline
    }
  });
}

transfersRouter.get(
  '/parts-catalog',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateQuery(supplierCatalogQuerySchema),
  asyncHandler(async (req, res) => {
    const requestingShopId = req.query.requestingShopId as string;
    const supplyingShopId = req.query.supplyingShopId as string;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim() : undefined;

    assertShopAccess(req, requestingShopId);

    if (requestingShopId === supplyingShopId) {
      throw new HttpError(400, 'Supplying shop must be different from requesting shop');
    }

    await assertTransferPairEnabled(requestingShopId, supplyingShopId);

    const searchFilter = searchTerm
      ? {
          OR: [
            { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
            { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
            { description: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } }
          ]
        }
      : undefined;

    const parts = await prisma.part.findMany({
      where: {
        shopId: supplyingShopId,
        ...(searchFilter ?? {})
      },
      include: {
        inventoryStocks: {
          where: { shopId: supplyingShopId },
          select: { quantity: true, reserved: true }
        }
      },
      orderBy: [{ code: 'asc' }, { name: 'asc' }]
    });

    res.json(
      parts.map((part) => ({
        id: part.id,
        code: part.code,
        name: part.name,
        purchasePrice: Number(part.purchasePrice),
        salePrice: Number(part.salePrice),
        wholesalePrice: Number(part.wholesalePrice),
        applicableModels: part.applicableModels,
        stockQuantity: part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.quantity), 0),
        reservedQuantity: part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.reserved ?? 0), 0),
        availableQuantity: Math.max(
          0,
          part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.quantity), 0) -
            part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.reserved ?? 0), 0)
        )
      }))
    );
  })
);

transfersRouter.get(
  '/requests',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateQuery(requestsListQuerySchema),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string | undefined;
    const status = req.query.status as InterShopRequestStatus | undefined;
    const searchTerm = typeof req.query.query === 'string' ? req.query.query.trim() : undefined;

    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const where: Prisma.InterShopRequestWhereInput = shopId
      ? {
          OR: [{ fromShopId: shopId }, { toShopId: shopId }],
          ...(status ? { status } : {})
        }
      : req.user?.roles.includes('System Admin')
        ? status
          ? { status }
          : {}
        : {
            OR: [
              { fromShopId: { in: req.user?.shopIds ?? [] } },
              { toShopId: { in: req.user?.shopIds ?? [] } }
            ],
            ...(status ? { status } : {})
          };

    const andFilters: Prisma.InterShopRequestWhereInput[] = [];

    if (searchTerm) {
      andFilters.push({
        OR: [
          { requestNo: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
          { notes: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } },
          { fromShop: { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          { fromShop: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          { toShop: { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          { toShop: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          { items: { some: { part: { code: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } } } },
          { items: { some: { part: { name: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } } } },
          { createdBy: { fullName: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } },
          { createdBy: { username: { contains: searchTerm, mode: Prisma.QueryMode.insensitive } } }
        ]
      });
    }

    if (andFilters.length > 0) {
      where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), ...andFilters];
    }

    const rows = await prisma.interShopRequest.findMany({
      where,
      include: {
        fromShop: true,
        toShop: true,
        createdBy: true,
        approvedBy: true,
        dispatchedBy: true,
        receivedBy: true,
        items: {
          include: {
            part: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    res.json(rows);
  })
);

transfersRouter.get(
  '/requests/:id',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  asyncHandler(async (req, res) => {
    const row = await prisma.interShopRequest.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        createdBy: true,
        approvedBy: true,
        dispatchedBy: true,
        receivedBy: true,
        items: {
          include: {
            part: true
          }
        }
      }
    });

    if (!req.user?.roles.includes('System Admin')) {
      if (!req.user?.shopIds.includes(row.fromShopId) && !req.user?.shopIds.includes(row.toShopId)) {
        throw new HttpError(403, 'No access to this transfer request');
      }
    }

    res.json(row);
  })
);

transfersRouter.post(
  '/requests',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(requestSchema),
  asyncHandler(async (req, res) => {
    const { fromShopId, toShopId, notes, items } = req.body;
    assertShopAccess(req, fromShopId);

    if (fromShopId === toShopId) {
      throw new HttpError(400, 'Source and destination shop must be different');
    }

    await assertTransferPairEnabled(fromShopId, toShopId);

    let request: Awaited<ReturnType<typeof prisma.interShopRequest.create>> & {
      fromShop: { phone: string | null; name: string };
      toShop: { phone: string | null; name: string };
      items: Array<{ part: { code: string; name: string } }>;
    };

    let lastDuplicateError: unknown = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        request = await prisma.$transaction(async (tx) => {
          const partRows = await tx.part.findMany({
            where: {
              id: { in: items.map((item) => item.partId) },
              shopId: toShopId
            }
          });
          if (partRows.length !== new Set(items.map((item) => item.partId)).size) {
            throw new HttpError(400, 'One or more requested parts are invalid for supplying shop');
          }

          const requestNo = await generateTransferRequestNo(tx, attempt);

          const created = await tx.interShopRequest.create({
            data: {
              requestNo,
              fromShopId,
              toShopId,
              notes,
              createdById: req.user?.id,
              status: InterShopRequestStatus.REQUESTED,
              items: {
                create: items.map((item) => ({
                  partId: item.partId,
                  quantityRequested: item.quantityRequested,
                  notes: item.notes
                }))
              }
            },
            include: {
              fromShop: true,
              toShop: true,
              items: {
                include: {
                  part: true
                }
              }
            }
          });

          await audit(tx, {
            shopId: fromShopId,
            userId: req.user?.id,
            action: 'CREATE',
            entity: 'InterShopRequest',
            entityId: created.id,
            details: {
              requestNo: created.requestNo,
              toShopId
            }
          });

          if (created.toShop.phone) {
            await sendSMS(tx, {
              shopId: toShopId,
              phone: created.toShop.phone,
              message: `Transfer request ${created.requestNo} received from ${created.fromShop.name}`,
              triggerEvent: 'INTER_SHOP_REQUEST_CREATED',
              referenceType: 'InterShopRequest',
              referenceId: created.id
            });
          }

          return created;
        });

        res.status(201).json(request);
        return;
      } catch (error) {
        const knownError =
          error instanceof Prisma.PrismaClientKnownRequestError ? error : null;
        if (knownError?.code === 'P2002') {
          lastDuplicateError = error;
          continue;
        }
        throw error;
      }
    }

    throw new HttpError(409, 'ERROR: Could not generate a unique transfer request number. Please retry.');
  })
);

transfersRouter.patch(
  '/requests/:id/review',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(reviewSchema),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUnique({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        items: {
          include: {
            part: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Transfer request not found');
    }

    assertShopAccess(req, request.toShopId);
    await assertTransferPairEnabled(request.fromShopId, request.toShopId);

    if (request.status !== InterShopRequestStatus.REQUESTED) {
      throw new HttpError(400, 'Only requested transfers can be reviewed');
    }

    const review = await prisma.$transaction(async (tx) => {
      if (req.body.decision === 'REJECT') {
        const rejected = await tx.interShopRequest.update({
          where: { id: request.id },
          data: {
            status: InterShopRequestStatus.REJECTED,
            rejectedAt: new Date(),
            notes: req.body.notes ?? request.notes,
            approvedById: req.user?.id
          },
          include: {
            fromShop: true,
            toShop: true,
            items: {
              include: {
                part: true
              }
            }
          }
        });

        await audit(tx, {
          shopId: request.toShopId,
          userId: req.user?.id,
          action: 'REJECT',
          entity: 'InterShopRequest',
          entityId: request.id,
          details: {
            requestNo: request.requestNo
          }
        });

        if (request.fromShop.phone) {
          await sendSMS(tx, {
            shopId: request.fromShopId,
            phone: request.fromShop.phone,
            message: `Transfer request ${request.requestNo} was rejected`,
            triggerEvent: 'INTER_SHOP_REQUEST_REJECTED',
            referenceType: 'InterShopRequest',
            referenceId: request.id
          });
        }

        return rejected;
      }

      const approvals = new Map(
        (req.body.items ?? []).map((item) => [item.partId, item.quantityApproved])
      );

      const supplierParts = await tx.part.findMany({
        where: {
          shopId: request.toShopId,
          code: { in: request.items.map((item) => item.part.code) }
        },
        include: {
          inventoryStocks: {
            where: { shopId: request.toShopId },
            select: { quantity: true, reserved: true }
          }
        }
      });

      const supplierAvailabilityByCode = supplierParts.reduce((acc, part) => {
        const availableQty = Math.max(
          0,
          part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.quantity), 0) -
            part.inventoryStocks.reduce((sum, stock) => sum + Number(stock.reserved ?? 0), 0)
        );
        acc.set(part.code, availableQty);
        return acc;
      }, new Map<string, number>());

      let totalApprovedQty = 0;

      for (const item of request.items) {
        const quantityApproved = Number(approvals.get(item.partId) ?? item.quantityRequested);
        if (quantityApproved < 0 || quantityApproved > item.quantityRequested) {
          throw new HttpError(400, `Invalid approved quantity for part ${item.part.code}`);
        }

        const availableQty = supplierAvailabilityByCode.get(item.part.code) ?? 0;
        if (quantityApproved > availableQty) {
          throw new HttpError(
            400,
            `Approved quantity for ${item.part.code} exceeds available supplier stock (${availableQty})`
          );
        }

        await tx.interShopRequestItem.update({
          where: { id: item.id },
          data: { quantityApproved }
        });

        if (quantityApproved > 0) {
          await tx.inventoryStock.update({
            where: {
              shopId_partId: {
                shopId: request.toShopId,
                partId: item.partId
              }
            },
            data: {
              reserved: {
                increment: quantityApproved
              }
            }
          });
        }

        totalApprovedQty += quantityApproved;
      }

      if (totalApprovedQty <= 0) {
        throw new HttpError(400, 'Approve at least one quantity, or reject the request instead.');
      }

      const approved = await tx.interShopRequest.update({
        where: { id: request.id },
        data: {
          status: InterShopRequestStatus.APPROVED,
          approvedAt: new Date(),
          notes: req.body.notes ?? request.notes,
          approvedById: req.user?.id
        },
        include: {
          fromShop: true,
          toShop: true,
          items: {
            include: {
              part: true
            }
          }
        }
      });

      await audit(tx, {
        shopId: request.toShopId,
        userId: req.user?.id,
        action: 'APPROVE',
        entity: 'InterShopRequest',
        entityId: request.id,
        details: {
          requestNo: request.requestNo
        }
      });

      if (request.fromShop.phone) {
        await sendSMS(tx, {
          shopId: request.fromShopId,
          phone: request.fromShop.phone,
          message: `Transfer request ${request.requestNo} approved by ${request.toShop.name}`,
          triggerEvent: 'INTER_SHOP_REQUEST_APPROVED',
          referenceType: 'InterShopRequest',
          referenceId: request.id
        });
      }

      return approved;
    });

    res.json(review);
  })
);

transfersRouter.post(
  '/requests/:id/dispatch',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(dispatchSchema),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUnique({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        items: {
          include: {
            part: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Transfer request not found');
    }

    assertShopAccess(req, request.toShopId);
    await assertTransferPairEnabled(request.fromShopId, request.toShopId);

    const pendingDispatch = request.items.reduce(
      (sum, item) => sum + Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched)),
      0
    );

    if (request.status === InterShopRequestStatus.DISPATCHED && pendingDispatch === 0) {
      throw new HttpError(400, 'All approved items have already been dispatched for this transfer.');
    }

    if (
      request.status !== InterShopRequestStatus.APPROVED &&
      request.status !== InterShopRequestStatus.DISPATCHED
    ) {
      throw new HttpError(400, 'Transfer must be approved before dispatch.');
    }

    const dispatch = await prisma.$transaction(async (tx) => {
      const liveRequest = await tx.interShopRequest.findUniqueOrThrow({
        where: { id: request.id },
        include: {
          fromShop: true,
          toShop: true,
          items: { include: { part: true } }
        }
      });

      await assertFinancialPeriodOpen(tx, {
        shopId: liveRequest.toShopId,
        actionDate: new Date(),
        actionLabel: 'inter-shop transfer dispatches'
      });

      const pendingDispatch = liveRequest.items.reduce(
        (sum, item) => sum + Math.max(0, Number(item.quantityApproved) - Number(item.quantityDispatched)),
        0
      );

      if (liveRequest.status === InterShopRequestStatus.DISPATCHED && pendingDispatch === 0) {
        throw new HttpError(400, 'All approved items have already been dispatched for this transfer.');
      }

      if (
        liveRequest.status !== InterShopRequestStatus.APPROVED &&
        liveRequest.status !== InterShopRequestStatus.DISPATCHED
      ) {
        throw new HttpError(400, 'Transfer must be approved before dispatch.');
      }

      if (liveRequest.status === InterShopRequestStatus.APPROVED) {
        // First dispatch — atomically claim and mark as DISPATCHED
        const claimResult = await tx.interShopRequest.updateMany({
          where: { id: liveRequest.id, status: InterShopRequestStatus.APPROVED },
          data: {
            status: InterShopRequestStatus.DISPATCHED,
            dispatchedAt: new Date(),
            dispatchedById: req.user?.id,
            notes: req.body.notes ?? liveRequest.notes
          }
        });
        if (claimResult.count !== 1) {
          throw new HttpError(409, 'This transfer was just dispatched by someone else. Reload and try again.');
        }
      } else {
        // Re-dispatch for remaining items — verify still in DISPATCHED state
        const claimResult = await tx.interShopRequest.updateMany({
          where: { id: liveRequest.id, status: InterShopRequestStatus.DISPATCHED },
          data: {
            dispatchedAt: new Date(),
            dispatchedById: req.user?.id,
            notes: req.body.notes ?? liveRequest.notes
          }
        });
        if (claimResult.count !== 1) {
          throw new HttpError(409, 'Transfer status changed unexpectedly. Reload and try again.');
        }
      }

      const dispatchMap = new Map(req.body.items.map((item) => [item.partId, item.quantityDispatched]));

      for (const item of liveRequest.items) {
        const quantityToDispatch = Number(dispatchMap.get(item.partId) ?? 0);
        if (quantityToDispatch <= 0) {
          continue;
        }

        const currentDispatched = Number(item.quantityDispatched);
        const currentApproved = Number(item.quantityApproved);
        if (currentDispatched + quantityToDispatch > currentApproved) {
          throw new HttpError(400, `Dispatch exceeds approved quantity for ${item.part.code}`);
        }

        const supplyPart = await tx.part.findFirst({
          where: {
            shopId: request.toShopId,
            code: item.part.code
          }
        });

        if (!supplyPart) {
          throw new HttpError(400, `Part ${item.part.code} not found in supplier shop inventory`);
        }

        const stock = await tx.inventoryStock.findUnique({
          where: {
            shopId_partId: {
              shopId: request.toShopId,
              partId: supplyPart.id
            }
          }
        });

        if (!stock || stock.quantity < quantityToDispatch) {
          throw new HttpError(400, `Insufficient stock to dispatch ${item.part.code}`);
        }

        const reservedReleaseQty = Math.min(Number(stock.reserved ?? 0), quantityToDispatch);

        const stockUpdate = await tx.inventoryStock.updateMany({
          where: {
            shopId: liveRequest.toShopId,
            partId: supplyPart.id,
            quantity: { gte: quantityToDispatch },
            ...(reservedReleaseQty > 0 ? { reserved: { gte: reservedReleaseQty } } : {})
          },
          data: {
            quantity: { decrement: quantityToDispatch },
            ...(reservedReleaseQty > 0
              ? {
                  reserved: { decrement: reservedReleaseQty }
                }
              : {})
          }
        });
        if (stockUpdate.count !== 1) {
          throw new HttpError(409, `Stock changed while dispatching ${item.part.code}. Reload and try again.`);
        }

        const itemClaim = await tx.interShopRequestItem.updateMany({
          where: {
            id: item.id,
            quantityDispatched: currentDispatched
          },
          data: {
            quantityDispatched: {
              increment: quantityToDispatch
            }
          }
        });
        if (itemClaim.count !== 1) {
          throw new HttpError(409, `Dispatch state changed for ${item.part.code}. Reload and try again.`);
        }

        await tx.inventoryTransaction.create({
          data: {
            shopId: liveRequest.toShopId,
            partId: supplyPart.id,
            txnType: InventoryTxnType.TRANSFER_OUT,
            quantity: quantityToDispatch,
            referenceType: 'INTER_SHOP_TRANSFER',
            referenceId: liveRequest.id,
            notes: req.body.notes ?? `Dispatched for ${liveRequest.requestNo}`,
            createdById: req.user?.id
          }
        });

        await allocateFifoCostBatches(tx, {
          shopId: liveRequest.toShopId,
          partId: supplyPart.id,
          quantity: quantityToDispatch,
          fallbackUnitCost: supplyPart.purchasePrice,
          referenceType: 'INTER_SHOP_TRANSFER',
          referenceId: liveRequest.id,
          referenceLineId: item.id,
          notes: req.body.notes ?? `Dispatched for ${liveRequest.requestNo}`,
          expectedStockQty: Number(stock.quantity)
        });
      }

      const refreshed = await tx.interShopRequest.findUniqueOrThrow({
        where: { id: liveRequest.id },
        include: {
          fromShop: true,
          toShop: true,
          items: { include: { part: true } }
        }
      });

      await audit(tx, {
        shopId: liveRequest.toShopId,
        userId: req.user?.id,
        action: 'DISPATCH',
        entity: 'InterShopRequest',
        entityId: liveRequest.id,
        details: {
          requestNo: liveRequest.requestNo,
          dispatchedItems: refreshed.items.map((item) => ({
            partCode: item.part.code,
            quantityDispatched: item.quantityDispatched
          }))
        }
      });

      if (liveRequest.fromShop.phone) {
        await sendSMS(tx, {
          shopId: liveRequest.fromShopId,
          phone: liveRequest.fromShop.phone,
          message: `Transfer ${liveRequest.requestNo} dispatched from ${liveRequest.toShop.name}`,
          triggerEvent: 'INTER_SHOP_TRANSFER_DISPATCHED',
          referenceType: 'InterShopRequest',
          referenceId: liveRequest.id
        });
      }

      return refreshed;
    });

    res.json(dispatch);
  })
);

transfersRouter.post(
  '/requests/:id/receive',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(receiveSchema),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUnique({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        items: {
          include: {
            part: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Transfer request not found');
    }

    assertShopAccess(req, request.fromShopId);
    await assertTransferPairEnabled(request.fromShopId, request.toShopId);

    if (request.status !== InterShopRequestStatus.DISPATCHED) {
      throw new HttpError(400, 'Transfer must be dispatched before receiving');
    }

    const receive = await prisma.$transaction(async (tx) => {
      await assertFinancialPeriodOpen(tx, {
        shopId: request.fromShopId,
        actionDate: new Date(),
        actionLabel: 'inter-shop transfer receipts'
      });

      const payload = req.body as ReceiveBody;

      const receiveMap = new Map<string, { quantityReceived: number; quantityReturned: number }>(
        payload.items.map((item) => [
          item.partId,
          {
            quantityReceived: Number(item.quantityReceived ?? 0),
            quantityReturned: Number(item.quantityReturned ?? 0)
          }
        ])
      );

      let processedAnyItem = false;

      for (const item of request.items) {
        const receiveInput = receiveMap.get(item.partId);
        const quantityReceived = Number(receiveInput?.quantityReceived ?? 0);
        const quantityReturned = Number(receiveInput?.quantityReturned ?? 0);
        const pendingDispatched =
          Number(item.quantityDispatched) -
          Number(item.quantityReceived) -
          Number(item.quantityReturned) -
          Number(item.quantityReturnPending);

        if (quantityReceived < 0 || quantityReturned < 0) {
          throw new HttpError(400, `Invalid receive/return quantity for ${item.part.code}`);
        }

        if (pendingDispatched <= 0) {
          if (quantityReceived > 0 || quantityReturned > 0) {
            throw new HttpError(400, `No pending dispatched quantity is left for ${item.part.code}`);
          }
          continue;
        }

        if (quantityReceived <= 0 && quantityReturned <= 0) {
          continue;
        }

        if (quantityReceived + quantityReturned > pendingDispatched) {
          throw new HttpError(
            400,
            `Receive + return exceeds pending dispatched quantity for ${item.part.code}`
          );
        }

        if (quantityReceived > 0) {
          const receivingPart = await ensureTransferReceivingPart(tx, request.fromShopId, item.partId);

          await tx.inventoryStock.upsert({
            where: {
              shopId_partId: {
                shopId: request.fromShopId,
                partId: receivingPart.id
              }
            },
            create: {
              shopId: request.fromShopId,
              partId: receivingPart.id,
              quantity: quantityReceived,
              reserved: 0
            },
            update: {
              quantity: { increment: quantityReceived }
            }
          });

          await tx.inventoryTransaction.create({
            data: {
              shopId: request.fromShopId,
              partId: receivingPart.id,
              txnType: InventoryTxnType.TRANSFER_IN,
              quantity: quantityReceived,
              referenceType: 'INTER_SHOP_TRANSFER',
              referenceId: request.id,
              notes: req.body.notes ?? `Received for ${request.requestNo}`,
              createdById: req.user?.id
            }
          });

          await materializeReferenceAllocationsAsIncomingBatches(tx, {
            sourceShopId: request.toShopId,
            sourcePartId: item.partId,
            targetShopId: request.fromShopId,
            targetPartId: receivingPart.id,
            quantity: quantityReceived,
            referenceType: 'INTER_SHOP_TRANSFER',
            referenceId: request.id,
            referenceLineId: item.id,
            fallbackUnitCost: receivingPart.purchasePrice
          });
        }

        await tx.interShopRequestItem.update({
          where: { id: item.id },
          data: {
            quantityReceived: {
              increment: quantityReceived
            },
            quantityReturnPending: {
              increment: quantityReturned
            },
            quantityReturned: {
              increment: 0
            }
          }
        });

        processedAnyItem = true;
      }

      if (!processedAnyItem) {
        throw new HttpError(400, 'No receive/return quantity submitted');
      }

      const refreshed = await tx.interShopRequest.findUniqueOrThrow({
        where: { id: request.id },
        include: {
          items: { include: { part: true } },
          fromShop: true,
          toShop: true
        }
      });

      // allClosed: every item must have its full approved qty dispatched AND
      // all dispatched qty accounted for (received + returned + return-pending).
      // Partial dispatch alone must NOT mark the transfer as RECEIVED.
      const allClosed = refreshed.items.every(
        (item) =>
          Number(item.quantityDispatched) >= Number(item.quantityApproved) &&
          Number(item.quantityReceived) +
            Number(item.quantityReturned) +
            Number(item.quantityReturnPending) >=
          Number(item.quantityDispatched)
      );
      const hasPendingReturnVerification = refreshed.items.some((item) => Number(item.quantityReturnPending) > 0);
      const nextStatus = hasPendingReturnVerification
        ? InterShopRequestStatus.RETURN_PENDING
        : allClosed
          ? InterShopRequestStatus.RECEIVED
          : InterShopRequestStatus.DISPATCHED;

      const updated = await tx.interShopRequest.update({
        where: { id: request.id },
        data: {
          status: nextStatus,
          receivedAt: nextStatus === InterShopRequestStatus.RECEIVED ? new Date() : undefined,
          receivedById: nextStatus === InterShopRequestStatus.RECEIVED ? req.user?.id : undefined,
          notes: req.body.notes ?? request.notes
        },
        include: {
          fromShop: true,
          toShop: true,
          items: { include: { part: true } }
        }
      });

      await audit(tx, {
        shopId: request.fromShopId,
        userId: req.user?.id,
        action:
          nextStatus === InterShopRequestStatus.RETURN_PENDING
            ? 'RECEIVE_WITH_RETURN_PENDING'
            : nextStatus === InterShopRequestStatus.RECEIVED
              ? 'RECEIVE'
              : 'PARTIAL_RECEIVE',
        entity: 'InterShopRequest',
        entityId: request.id,
        details: {
          requestNo: request.requestNo,
          items: refreshed.items.map((item) => ({
            partCode: item.part.code,
            quantityDispatched: item.quantityDispatched,
            quantityReceived: item.quantityReceived,
            quantityReturnPending: item.quantityReturnPending,
            quantityReturned: item.quantityReturned
          }))
        }
      });

      if (request.toShop.phone) {
        await sendSMS(tx, {
          shopId: request.toShopId,
          phone: request.toShop.phone,
          message:
            nextStatus === InterShopRequestStatus.RETURN_PENDING
              ? `Transfer ${request.requestNo} has returned qty waiting for supplier verification`
              : `Transfer ${request.requestNo} ${nextStatus === InterShopRequestStatus.RECEIVED ? 'fully received' : 'partially received'} by ${request.fromShop.name}`,
          triggerEvent: 'INTER_SHOP_TRANSFER_RECEIVED',
          referenceType: 'InterShopRequest',
          referenceId: request.id
        });
      }

      return updated;
    });

    res.json(receive);
  })
);

transfersRouter.post(
  '/requests/:id/verify-return',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(verifyReturnSchema),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUnique({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        items: {
          include: {
            part: true
          }
        }
      }
    });

    if (!request) {
      throw new HttpError(404, 'Transfer request not found');
    }

    assertShopAccess(req, request.toShopId);
    await assertTransferPairEnabled(request.fromShopId, request.toShopId);

    if (request.status !== InterShopRequestStatus.RETURN_PENDING) {
      throw new HttpError(400, 'This transfer has no supplier return verification pending');
    }

    const verification = await prisma.$transaction(async (tx) => {
      await assertFinancialPeriodOpen(tx, {
        shopId: request.toShopId,
        actionDate: new Date(),
        actionLabel: 'inter-shop transfer return verification'
      });

      const payload = req.body as VerifyReturnBody;
      const verifyMap = new Map<string, number>(
        payload.items.map((item) => [item.partId, Number(item.quantityReturned ?? 0)])
      );

      let processedAnyItem = false;

      for (const item of request.items) {
        const quantityToVerify = Number(verifyMap.get(item.partId) ?? 0);
        const pendingReturnQty = Number(item.quantityReturnPending);

        if (quantityToVerify < 0) {
          throw new HttpError(400, `Invalid return verification quantity for ${item.part.code}`);
        }

        if (quantityToVerify === 0) {
          continue;
        }

        if (quantityToVerify > pendingReturnQty) {
          throw new HttpError(
            400,
            `Verified return quantity for ${item.part.code} cannot exceed pending supplier verification (${pendingReturnQty})`
          );
        }

        await tx.inventoryStock.upsert({
          where: {
            shopId_partId: {
              shopId: request.toShopId,
              partId: item.partId
            }
          },
          create: {
            shopId: request.toShopId,
            partId: item.partId,
            quantity: quantityToVerify,
            reserved: 0
          },
          update: {
            quantity: { increment: quantityToVerify }
          }
        });

        await tx.inventoryTransaction.create({
          data: {
            shopId: request.toShopId,
            partId: item.partId,
            txnType: InventoryTxnType.RETURN_IN,
            quantity: quantityToVerify,
            referenceType: 'INTER_SHOP_TRANSFER',
            referenceId: request.id,
            notes: req.body.notes ?? `Supplier verified return for ${request.requestNo}`,
            createdById: req.user?.id
          }
        });

        await materializeReferenceAllocationsAsIncomingBatches(tx, {
          sourceShopId: request.toShopId,
          sourcePartId: item.partId,
          targetShopId: request.toShopId,
          targetPartId: item.partId,
          quantity: quantityToVerify,
          referenceType: 'INTER_SHOP_TRANSFER',
          referenceId: request.id,
          referenceLineId: item.id,
          fallbackUnitCost: item.part.purchasePrice
        });

        await tx.interShopRequestItem.update({
          where: { id: item.id },
          data: {
            quantityReturnPending: {
              decrement: quantityToVerify
            },
            quantityReturned: {
              increment: quantityToVerify
            }
          }
        });

        processedAnyItem = true;
      }

      if (!processedAnyItem) {
        throw new HttpError(400, 'No return verification quantity submitted');
      }

      const refreshed = await tx.interShopRequest.findUniqueOrThrow({
        where: { id: request.id },
        include: {
          items: { include: { part: true } },
          fromShop: true,
          toShop: true
        }
      });

      const allClosed = refreshed.items.every(
        (item) =>
          Number(item.quantityDispatched) >= Number(item.quantityApproved) &&
          Number(item.quantityReceived) + Number(item.quantityReturned) >= Number(item.quantityDispatched)
      );
      const hasPendingReturnVerification = refreshed.items.some((item) => Number(item.quantityReturnPending) > 0);
      const nextStatus = hasPendingReturnVerification
        ? InterShopRequestStatus.RETURN_PENDING
        : allClosed
          ? InterShopRequestStatus.RECEIVED
          : InterShopRequestStatus.DISPATCHED;

      const updated = await tx.interShopRequest.update({
        where: { id: request.id },
        data: {
          status: nextStatus,
          receivedAt: nextStatus === InterShopRequestStatus.RECEIVED ? new Date() : undefined,
          receivedById:
            nextStatus === InterShopRequestStatus.RECEIVED
              ? request.receivedById ?? req.user?.id
              : undefined,
          notes: req.body.notes ?? request.notes
        },
        include: {
          fromShop: true,
          toShop: true,
          items: { include: { part: true } }
        }
      });

      await audit(tx, {
        shopId: request.toShopId,
        userId: req.user?.id,
        action:
          nextStatus === InterShopRequestStatus.RECEIVED ? 'VERIFY_RETURN_COMPLETE' : 'VERIFY_RETURN_PARTIAL',
        entity: 'InterShopRequest',
        entityId: request.id,
        details: {
          requestNo: request.requestNo,
          items: refreshed.items.map((item) => ({
            partCode: item.part.code,
            quantityReceived: item.quantityReceived,
            quantityReturnPending: item.quantityReturnPending,
            quantityReturned: item.quantityReturned
          }))
        }
      });

      if (request.fromShop.phone) {
        await sendSMS(tx, {
          shopId: request.fromShopId,
          phone: request.fromShop.phone,
          message:
            nextStatus === InterShopRequestStatus.RECEIVED
              ? `Transfer ${request.requestNo} return verified by ${request.toShop.name} and fully completed`
              : `Transfer ${request.requestNo} return partially verified by ${request.toShop.name}`,
          triggerEvent: 'INTER_SHOP_TRANSFER_RECEIVED',
          referenceType: 'InterShopRequest',
          referenceId: request.id
        });
      }

      return updated;
    });

    res.json(verification);
  })
);

transfersRouter.patch(
  '/requests/:id/cancel',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  validateBody(cancelSchema),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUniqueOrThrow({
      where: { id: req.params.id },
      include: { items: true }
    });
    assertShopAccess(req, request.fromShopId);
    await assertTransferPairEnabled(request.fromShopId, request.toShopId);

    if (
      request.status !== InterShopRequestStatus.REQUESTED &&
      request.status !== InterShopRequestStatus.APPROVED
    ) {
      throw new HttpError(
        400,
        'Transfer request can only be cancelled before dispatch (status must be REQUESTED or APPROVED)'
      );
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      // If already approved, release the reserved inventory at the supplier shop
      if (request.status === InterShopRequestStatus.APPROVED) {
        for (const item of request.items) {
          const reservedQty = Number(item.quantityApproved ?? 0);
          if (reservedQty > 0) {
            await tx.inventoryStock.updateMany({
              where: { shopId: request.toShopId, partId: item.partId },
              data: { reserved: { decrement: reservedQty } }
            });
          }
        }
      }

      const result = await tx.interShopRequest.update({
        where: { id: request.id },
        data: {
          status: InterShopRequestStatus.CANCELLED,
          notes: req.body.notes ?? request.notes
        },
        include: {
          fromShop: true,
          toShop: true,
          items: { include: { part: true } }
        }
      });

      await audit(tx, {
        shopId: request.fromShopId,
        userId: req.user?.id,
        action: 'CANCEL',
        entity: 'InterShopRequest',
        entityId: request.id,
        details: {
          requestNo: request.requestNo,
          previousStatus: request.status,
          reservedReleased: request.status === InterShopRequestStatus.APPROVED
        }
      });

      return result;
    });

    res.json(cancelled);
  })
);

transfersRouter.get(
  '/requests/:id/print',
  requirePermission(PERMISSIONS.TRANSFER_MANAGE),
  asyncHandler(async (req, res) => {
    const request = await prisma.interShopRequest.findUniqueOrThrow({
      where: { id: req.params.id },
      include: {
        fromShop: true,
        toShop: true,
        items: { include: { part: true } }
      }
    });

    if (!req.user?.roles.includes('System Admin')) {
      if (!req.user?.shopIds.includes(request.fromShopId) && !req.user?.shopIds.includes(request.toShopId)) {
        throw new HttpError(403, 'No access to this transfer request');
      }
    }

    const trackingCode = buildTrackingCode(request.fromShop.code, 'TRANSFER-REQUEST', request.requestNo);
    const qrValue = buildTrackingUrl(req, trackingCode) || trackingCode;

    await createPrintLog(prisma, {
      shopId: request.fromShopId,
      sourceType: 'TRANSFER_REQUEST',
      sourceId: request.id,
      documentRef: request.requestNo,
      trackingCode,
      qrValue,
      printedById: req.user?.id,
      payloadSnapshot: {
        requestNo: request.requestNo,
        fromShop: request.fromShop.name,
        toShop: request.toShop.name,
        status: request.status,
        itemCount: request.items.length
      }
    });

    const totals = request.items.reduce(
      (acc, item) => {
        acc.requested += Number(item.quantityRequested ?? 0);
        acc.approved += Number(item.quantityApproved ?? 0);
        acc.dispatched += Number(item.quantityDispatched ?? 0);
        acc.received += Number(item.quantityReceived ?? 0);
        return acc;
      },
      { requested: 0, approved: 0, dispatched: 0, received: 0 }
    );

    const itemRows =
      request.items.length > 0
        ? request.items
            .map(
              (item) => `
                <tr>
                  <td>${escapeHtml(item.part.code)}</td>
                  <td>${escapeHtml(item.part.name)}</td>
                  <td class="num">${Number(item.quantityRequested ?? 0)}</td>
                  <td class="num">${Number(item.quantityApproved ?? 0)}</td>
                  <td class="num">${Number(item.quantityDispatched ?? 0)}</td>
                  <td class="num">${Number(item.quantityReceived ?? 0)}</td>
                </tr>
              `
            )
            .join('')
        : '<tr><td colspan="6">No transfer items found.</td></tr>';

    const html = renderA4ReportDocument({
      documentTitle: 'Inter Shop Transfer Request',
      documentRef: request.requestNo,
      heroEyebrow: 'Inventory Movement',
      heroBadge: request.status.replaceAll('_', ' '),
      brand: buildA4PrintBrandProfile(request.fromShop, request.fromShop.name),
      summaryCards: [
        { label: 'Part Types', value: String(request.items.length) },
        { label: 'Requested Qty', value: String(totals.requested) },
        { label: 'Approved Qty', value: String(totals.approved), tone: 'muted' },
        { label: 'Dispatched Qty', value: String(totals.dispatched), tone: 'warning' },
        { label: 'Received Qty', value: String(totals.received), tone: 'success' }
      ],
      bodyHtml: [
        renderA4Panel(
          'Request Overview',
          renderA4MetaTable([
            [
              { label: 'Request No', value: request.requestNo },
              { label: 'Request Date', value: new Date(request.requestDate).toLocaleString() }
            ],
            [
              { label: 'Requesting Shop', value: `${request.fromShop.code} - ${request.fromShop.name}` },
              { label: 'Supplying Shop', value: `${request.toShop.code} - ${request.toShop.name}` }
            ],
            [
              { label: 'Status', value: request.status.replaceAll('_', ' ') },
              { label: 'Tracking Code', value: trackingCode }
            ]
          ])
        ),
        renderA4Panel(
          'Transfer Item Detail',
          `
            <table class="erp-a4-data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Item</th>
                  <th class="num">Requested</th>
                  <th class="num">Approved</th>
                  <th class="num">Dispatched</th>
                  <th class="num">Received</th>
                </tr>
              </thead>
              <tbody>
                ${itemRows}
              </tbody>
              <tfoot>
                <tr>
                  <td colspan="2">Total</td>
                  <td class="num">${totals.requested}</td>
                  <td class="num">${totals.approved}</td>
                  <td class="num">${totals.dispatched}</td>
                  <td class="num">${totals.received}</td>
                </tr>
              </tfoot>
            </table>
          `
        ),
        renderA4Panel(
          'Notes & Tracking',
          renderA4MetaTable([
            [
              { label: 'Notes', value: request.notes?.trim() || '-' },
              { label: 'Tracking Link', value: qrValue }
            ]
          ])
        )
      ].join('')
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  })
);
