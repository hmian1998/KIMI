import { OnlineOrderStatus, Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import {
  assertShopAccess,
  authRequired,
  optionalAuth,
  requirePermission
} from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { nextCodeFromLatest } from '../../utils/codes.js';
import { HttpError } from '../../utils/errors.js';
import { syncSaleToFbrPos } from '../../utils/fbr-pos.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import { sendSMS } from '../../utils/sms.js';
import { createSaleFlow } from '../sales/service.js';

const orderSchema = z.object({
  shopId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  customerName: z.string().min(2),
  customerPhone: z.string().min(6),
  customerEmail: z.string().email().optional(),
  shippingAddress: z.string().optional(),
  notes: z.string().optional(),
  items: z.array(
    z.object({
      partId: z.string().uuid(),
      quantity: z.coerce.number().int().min(1)
    })
  )
});

const statusSchema = z.object({
  status: z.nativeEnum(OnlineOrderStatus)
});

const MAX_CODE_RETRIES = 12;

function isOrderNoUniqueError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }

  if (error.code !== 'P2002') {
    return false;
  }

  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.includes('orderNo');
  }

  if (typeof target === 'string') {
    return target.includes('orderNo');
  }

  return false;
}

export const onlineRouter = Router();

onlineRouter.get(
  '/shops',
  asyncHandler(async (_req, res) => {
    const shops = await prisma.shop.findMany({
      where: { isActive: true },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' }
    });
    res.json(shops);
  })
);

onlineRouter.get(
  '/catalog',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;

    const parts = await prisma.part.findMany({
      where: {
        shopId,
        isOnline: true
      },
      include: {
        inventoryStocks: {
          where: { shopId }
        }
      },
      orderBy: { name: 'asc' }
    });

    res.json(
      parts.map((part) => ({
        id: part.id,
        code: part.code,
        name: part.name,
        salePrice: Number(part.salePrice),
        availableQty: part.inventoryStocks[0]?.quantity ?? 0,
        description: part.description
      }))
    );
  })
);

onlineRouter.get(
  '/orders/history',
  asyncHandler(async (req, res) => {
    const phone = req.query.phone as string;
    if (!phone) {
      throw new HttpError(400, 'Phone is required');
    }

    const orders = await prisma.onlineOrder.findMany({
      where: { customerPhone: phone },
      include: { items: { include: { part: true } }, sale: true },
      orderBy: { orderDate: 'desc' }
    });

    res.json(orders);
  })
);

onlineRouter.post(
  '/orders',
  optionalAuth,
  validateBody(orderSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.$transaction(async (tx) => {
      const latestOrder = await tx.onlineOrder.findFirst({
        where: { orderNo: { startsWith: 'WEB-' } },
        select: { orderNo: true },
        orderBy: { orderNo: 'desc' }
      });

      const parts = await tx.part.findMany({
        where: {
          id: {
            in: req.body.items.map((x) => x.partId)
          },
          shopId: req.body.shopId,
          isOnline: true
        }
      });

      if (parts.length !== req.body.items.length) {
        throw new HttpError(400, 'One or more products are invalid for online ordering');
      }

      const partMap = new Map(parts.map((x) => [x.id, x]));

      const lineItems = req.body.items.map((item) => {
        const part = partMap.get(item.partId)!;
        return {
          partId: item.partId,
          quantity: item.quantity,
          unitPrice: part.salePrice,
          lineTotal: item.quantity * Number(part.salePrice)
        };
      });

      const totalAmount = lineItems.reduce((sum, x) => sum + Number(x.lineTotal), 0);

      let created:
        | (Prisma.OnlineOrderGetPayload<{
            include: {
              items: {
                include: { part: true };
              };
            };
          }>)
        | null = null;

      for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt += 1) {
        const orderNo = nextCodeFromLatest('WEB', latestOrder?.orderNo, attempt);
        try {
          created = await tx.onlineOrder.create({
            data: {
              shopId: req.body.shopId,
              orderNo,
              customerId: req.body.customerId,
              customerName: req.body.customerName,
              customerPhone: req.body.customerPhone,
              customerEmail: req.body.customerEmail,
              shippingAddress: req.body.shippingAddress,
              notes: req.body.notes,
              totalAmount,
              status: OnlineOrderStatus.NEW,
              items: {
                create: lineItems
              }
            },
            include: {
              items: {
                include: { part: true }
              }
            }
          });
          break;
        } catch (error) {
          if (isOrderNoUniqueError(error) && attempt < MAX_CODE_RETRIES - 1) {
            continue;
          }
          throw error;
        }
      }

      if (!created) {
        throw new HttpError(500, 'Failed to generate online order number. Please retry.');
      }

      await sendSMS(tx, {
        shopId: req.body.shopId,
        customerId: created.customerId ?? undefined,
        phone: created.customerPhone,
        message: `Online order ${created.orderNo} received. We will confirm shortly.`,
        triggerEvent: 'ONLINE_ORDER_CREATED',
        referenceType: 'OnlineOrder',
        referenceId: created.id
      });

      return created;
    });

    res.status(201).json(order);
  })
);

onlineRouter.use(authRequired);

onlineRouter.get(
  '/orders',
  requirePermission(PERMISSIONS.ONLINE_MANAGE),
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string;
    assertShopAccess(req, shopId);

    const orders = await prisma.onlineOrder.findMany({
      where: { shopId },
      include: { items: { include: { part: true } }, sale: true },
      orderBy: { orderDate: 'desc' }
    });

    res.json(orders);
  })
);

onlineRouter.patch(
  '/orders/:id/status',
  requirePermission(PERMISSIONS.ONLINE_MANAGE),
  validateBody(statusSchema),
  asyncHandler(async (req, res) => {
    const order = await prisma.onlineOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    assertShopAccess(req, order.shopId);

    const updated = await prisma.onlineOrder.update({
      where: { id: order.id },
      data: { status: req.body.status }
    });

    await sendSMS(prisma, {
      shopId: updated.shopId,
      customerId: updated.customerId ?? undefined,
      phone: updated.customerPhone,
      message: `Order ${updated.orderNo} status: ${updated.status}`,
      triggerEvent: 'ONLINE_ORDER_STATUS',
      referenceType: 'OnlineOrder',
      referenceId: updated.id
    });

    res.json(updated);
  })
);

onlineRouter.post(
  '/orders/:id/confirm',
  requirePermission(PERMISSIONS.ONLINE_MANAGE),
  asyncHandler(async (req, res) => {
    const order = await prisma.onlineOrder.findUnique({
      where: { id: req.params.id },
      include: { items: true, sale: true }
    });
    if (!order) {
      throw new HttpError(404, 'Order not found');
    }

    assertShopAccess(req, order.shopId);

    if (order.status === OnlineOrderStatus.CANCELLED) {
      throw new HttpError(400, 'Cancelled order cannot be confirmed');
    }

    if (order.sale) {
      res.json(order.sale);
      return;
    }

    const createdSale = await prisma.$transaction(async (tx) => {
      const createdSale = await createSaleFlow(
        tx,
        {
          shopId: order.shopId,
          customerId: order.customerId ?? undefined,
          onlineOrderId: order.id,
          notes: `Online order conversion ${order.orderNo}`,
          items: order.items.map((item) => ({
            partId: item.partId,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            discount: 0,
            warrantyMonths: 0
          }))
        },
        req.user?.id,
        { userRoles: req.user?.roles }
      );

      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          status: OnlineOrderStatus.CONFIRMED
        }
      });

      return createdSale;
    });
    const sale = {
      ...createdSale,
      ...(await syncSaleToFbrPos(prisma, createdSale.id))
    };

    await sendSMS(prisma, {
      shopId: order.shopId,
      customerId: order.customerId ?? undefined,
      phone: order.customerPhone,
      message: `Order ${order.orderNo} confirmed. Invoice ${sale.invoiceNo} generated.`,
      triggerEvent: 'ONLINE_ORDER_CONFIRMED',
      referenceType: 'OnlineOrder',
      referenceId: order.id
    });

    res.status(201).json(sale);
  })
);
