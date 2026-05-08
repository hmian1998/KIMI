import { FbrPosInvoiceStatus, IntegrationProvider, OnlineOrderStatus, Prisma, SaleStatus } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { assertShopAccess, authRequired, requirePermission } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import { buildCode } from '../../utils/codes.js';
import { buildFbrPosRequestHeaders, parseFbrPosSettings, testFbrPosConnection } from '../../utils/fbr-pos.js';
import { HttpError } from '../../utils/errors.js';
import { PERMISSIONS } from '../../utils/permissions.js';
import {
  normalizeOptionalEmail,
  normalizeOptionalUppercaseText,
  normalizeUppercaseText
} from '../../utils/text-normalization.js';

const integrationSettingsSchema = z
  .object({
    bridgeMode: z.enum(['LOCAL_SERVICE', 'DIRECT_API']).optional(),
    sellerRegistrationNo: z.string().trim().max(120).optional(),
    softwareRegistrationNo: z.string().trim().max(120).optional(),
    outletId: z.string().trim().max(120).optional(),
    invoicePath: z.string().trim().max(120).optional(),
    testPath: z.string().trim().max(120).optional(),
    printPartsOnlyNote: z.boolean().optional()
  })
  .optional();

const configBaseSchema = z.object({
  shopId: z.string().uuid().optional(),
  provider: z.nativeEnum(IntegrationProvider),
  storeName: z.string().min(2),
  apiKey: z.string().optional(),
  apiSecret: z.string().optional(),
  accessToken: z.string().optional(),
  webhookSecret: z.string().optional(),
  baseUrl: z.string().url().optional(),
  settings: integrationSettingsSchema,
  isActive: z.boolean().optional().default(true)
});

const configSchema = configBaseSchema.superRefine((value, ctx) => {
  if (value.provider === IntegrationProvider.FBR_POS && !value.baseUrl?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['baseUrl'],
      message: 'FBR POS service / API URL is required'
    });
  }
});

const updateConfigSchema = configBaseSchema.partial().superRefine((value, ctx) => {
  if (value.provider === IntegrationProvider.FBR_POS && value.baseUrl !== undefined && !value.baseUrl?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['baseUrl'],
      message: 'FBR POS service / API URL is required'
    });
  }
});

const syncProductsSchema = z.object({
  configId: z.string().uuid(),
  shopId: z.string().uuid(),
  products: z
    .array(
      z.object({
        sku: z.string().min(2),
        title: z.string().min(2),
        price: z.coerce.number().positive(),
        cost: z.coerce.number().nonnegative().optional().default(0),
        categoryName: z.string().optional(),
        warrantyMonths: z.coerce.number().int().nonnegative().optional().default(0),
        isOnline: z.boolean().optional().default(true)
      })
    )
    .optional()
});

const syncOrdersSchema = z.object({
  configId: z.string().uuid(),
  shopId: z.string().uuid(),
  orders: z.array(
    z.object({
      orderNo: z.string().min(2),
      customerName: z.string().min(2),
      customerPhone: z.string().min(6),
      customerEmail: z.string().email().optional(),
      shippingAddress: z.string().optional(),
      items: z.array(
        z.object({
          sku: z.string(),
          qty: z.coerce.number().int().min(1),
          price: z.coerce.number().positive()
        })
      )
    })
  )
});

export const integrationsRouter = Router();
integrationsRouter.use(authRequired, requirePermission(PERMISSIONS.INTEGRATION_MANAGE));

function normalizeCreateConfigPayload(payload: z.infer<typeof configSchema>) {
  return {
    ...payload,
    storeName: normalizeUppercaseText(payload.storeName),
    baseUrl: typeof payload.baseUrl === 'string' && payload.baseUrl.trim().length > 0 ? payload.baseUrl.trim() : undefined,
    settings:
      payload.provider === IntegrationProvider.FBR_POS
        ? (parseFbrPosSettings(payload.settings) as Prisma.InputJsonValue)
        : undefined
  };
}

function normalizeUpdateConfigPayload(payload: Partial<z.infer<typeof configSchema>>) {
  return {
    provider: payload.provider,
    apiKey: payload.apiKey,
    apiSecret: payload.apiSecret,
    accessToken: payload.accessToken,
    webhookSecret: payload.webhookSecret,
    isActive: payload.isActive,
    ...(payload.storeName !== undefined ? { storeName: normalizeUppercaseText(payload.storeName) } : {}),
    ...(payload.baseUrl !== undefined
      ? {
          baseUrl:
            typeof payload.baseUrl === 'string' && payload.baseUrl.trim().length > 0 ? payload.baseUrl.trim() : undefined
        }
      : {}),
    ...(payload.settings !== undefined
      ? { settings: parseFbrPosSettings(payload.settings) as Prisma.InputJsonValue }
      : {})
  };
}

integrationsRouter.get(
  '/configs',
  asyncHandler(async (req, res) => {
    const shopId = req.query.shopId as string | undefined;
    if (shopId) {
      assertShopAccess(req, shopId);
    }

    const configs = await prisma.integrationConfig.findMany({
      where: shopId ? { shopId } : undefined,
      orderBy: { createdAt: 'desc' }
    });

    res.json(configs);
  })
);

integrationsRouter.get(
  '/fbr-health',
  asyncHandler(async (req, res) => {
    const shopId = String(req.query.shopId || '').trim();
    if (!shopId) {
      throw new HttpError(400, 'shopId is required');
    }

    assertShopAccess(req, shopId);

    const config = await prisma.integrationConfig.findFirst({
      where: {
        shopId,
        provider: IntegrationProvider.FBR_POS
      },
      orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }]
    });

    const periodDays = 7;
    const since = new Date();
    since.setDate(since.getDate() - periodDays);
    since.setHours(0, 0, 0, 0);

    const recentSales = await prisma.sale.findMany({
      where: {
        shopId,
        status: SaleStatus.CONFIRMED,
        saleDate: {
          gte: since
        }
      },
      select: {
        id: true,
        invoiceNo: true,
        saleDate: true,
        fbrPosStatus: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      },
      orderBy: [{ saleDate: 'desc' }],
      take: 200
    });

    const summary = {
      periodDays,
      totalConfirmed: recentSales.length,
      synced: 0,
      failed: 0,
      pending: 0,
      notRequired: 0,
      notConfigured: 0
    };

    for (const sale of recentSales) {
      switch (sale.fbrPosStatus) {
        case FbrPosInvoiceStatus.SYNCED:
          summary.synced += 1;
          break;
        case FbrPosInvoiceStatus.FAILED:
          summary.failed += 1;
          break;
        case FbrPosInvoiceStatus.PENDING:
          summary.pending += 1;
          break;
        case FbrPosInvoiceStatus.NOT_REQUIRED:
          summary.notRequired += 1;
          break;
        case FbrPosInvoiceStatus.NOT_CONFIGURED:
          summary.notConfigured += 1;
          break;
        default:
          break;
      }
    }

    if (!config) {
      res.json({
        configured: false,
        active: false,
        config: null,
        connection: {
          ok: false,
          status: 0,
          endpoint: '',
          detail: 'FBR fiscalization service is not configured for this shop.'
        },
        summary,
        latestFailure: null,
        latestPending: null,
        latestSync: null
      });
      return;
    }

    const connection = config.isActive
      ? await testFbrPosConnection(config)
      : {
          ok: false,
          status: 0,
          endpoint: config.baseUrl?.trim() || '',
          detail: 'This FBR fiscalization config is inactive.'
        };

    const latestFailure =
      recentSales.find((sale) => sale.fbrPosStatus === FbrPosInvoiceStatus.FAILED) ?? null;
    const latestPending =
      recentSales.find((sale) => sale.fbrPosStatus === FbrPosInvoiceStatus.PENDING) ?? null;
    const latestSync =
      recentSales.find((sale) => sale.fbrPosStatus === FbrPosInvoiceStatus.SYNCED) ?? null;

    res.json({
      configured: true,
      active: config.isActive,
      config: {
        id: config.id,
        storeName: config.storeName,
        baseUrl: config.baseUrl,
        lastSyncAt: config.lastSyncAt,
        updatedAt: config.updatedAt,
        settings: parseFbrPosSettings(config.settings)
      },
      connection,
      summary,
      latestFailure,
      latestPending,
      latestSync
    });
  })
);

integrationsRouter.post(
  '/configs',
  validateBody(configSchema),
  asyncHandler(async (req, res) => {
    if (req.body.shopId) {
      assertShopAccess(req, req.body.shopId);
    }

    const payload = normalizeCreateConfigPayload(req.body);
    const config = await prisma.integrationConfig.create({
      data: {
        provider: payload.provider,
        storeName: payload.storeName,
        apiKey: payload.apiKey,
        apiSecret: payload.apiSecret,
        accessToken: payload.accessToken,
        webhookSecret: payload.webhookSecret,
        baseUrl: payload.baseUrl,
        settings: payload.settings,
        isActive: payload.isActive,
        ...(payload.shopId ? { shop: { connect: { id: payload.shopId } } } : {})
      }
    });
    res.status(201).json(config);
  })
);

integrationsRouter.patch(
  '/configs/:id',
  validateBody(updateConfigSchema),
  asyncHandler(async (req, res) => {
    const existing = await prisma.integrationConfig.findUniqueOrThrow({ where: { id: req.params.id } });
    if (existing.shopId) {
      assertShopAccess(req, existing.shopId);
    }

    const config = await prisma.integrationConfig.update({
      where: { id: existing.id },
      data: normalizeUpdateConfigPayload(req.body)
    });
    res.json(config);
  })
);

integrationsRouter.post(
  '/configs/:id/test',
  asyncHandler(async (req, res) => {
    const config = await prisma.integrationConfig.findUniqueOrThrow({ where: { id: req.params.id } });
    if (config.shopId) {
      assertShopAccess(req, config.shopId);
    }

    if (config.provider === IntegrationProvider.FBR_POS) {
      const result = await testFbrPosConnection(config);
      res.json(result);
      return;
    }

    if (!config.baseUrl?.trim()) {
      res.status(400).json({
        ok: false,
        status: 0,
        endpoint: '',
        detail: 'Base URL is required to test this integration'
      });
      return;
    }

    try {
      const response = await fetch(config.baseUrl, {
        method: 'GET',
        headers: buildFbrPosRequestHeaders(config)
      });
      const detail = response.ok ? undefined : await response.text();
      res.json({
        ok: response.ok,
        status: response.status,
        endpoint: config.baseUrl,
        detail: detail?.trim() || undefined
      });
    } catch (error) {
      res.json({
        ok: false,
        status: 0,
        endpoint: config.baseUrl,
        detail: error instanceof Error ? error.message : 'Connection test failed'
      });
    }
  })
);

integrationsRouter.post(
  '/sync/products',
  validateBody(syncProductsSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);
    const config = await prisma.integrationConfig.findUniqueOrThrow({ where: { id: req.body.configId } });

    let products = req.body.products;
    if (!products && config.provider === IntegrationProvider.SHOPIFY && config.baseUrl && config.accessToken) {
      const endpoint = `${config.baseUrl.replace(/\/$/, '')}/admin/api/2024-10/products.json?limit=50`;
      const response = await fetch(endpoint, {
        headers: {
          'X-Shopify-Access-Token': config.accessToken,
          'Content-Type': 'application/json'
        }
      });

      if (response.ok) {
        const data = (await response.json()) as {
          products: Array<{ title: string; variants: Array<{ sku: string; price: string }> }>;
        };

        products = data.products
          .flatMap((product) =>
            product.variants.map((variant) => ({
              sku: variant.sku || product.title.replace(/\s+/g, '-').toUpperCase(),
              title: product.title,
              price: Number(variant.price),
              cost: 0,
              categoryName: 'Shopify',
              warrantyMonths: 0,
              isOnline: true
            }))
          )
          .filter((x) => x.sku);
      }
    }

    if (!products || products.length === 0) {
      res.json({ synced: 0, message: 'No products available to sync' });
      return;
    }

    const synced = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const product of products!) {
        const normalizedCategoryName = normalizeUppercaseText(product.categoryName ?? 'External Sync');
        const normalizedSku = normalizeUppercaseText(product.sku);
        const normalizedTitle = normalizeUppercaseText(product.title);
        const category = await tx.partCategory.upsert({
          where: {
            shopId_name: {
              shopId: req.body.shopId,
              name: normalizedCategoryName
            }
          },
          create: {
            shopId: req.body.shopId,
            name: normalizedCategoryName
          },
          update: {}
        });

        const part = await tx.part.upsert({
          where: {
            shopId_code: {
              shopId: req.body.shopId,
              code: normalizedSku
            }
          },
          create: {
            shopId: req.body.shopId,
            categoryId: category.id,
            code: normalizedSku,
            name: normalizedTitle,
            purchasePrice: product.cost,
            salePrice: product.price,
            wholesalePrice: product.price,
            warrantyApplicable: (product.warrantyMonths ?? 0) > 0,
            warrantyMonths: product.warrantyMonths ?? 0,
            reorderLevel: 0,
            isOnline: product.isOnline ?? true
          },
          update: {
            name: normalizedTitle,
            salePrice: product.price,
            wholesalePrice: product.price,
            purchasePrice: product.cost,
            warrantyApplicable: (product.warrantyMonths ?? 0) > 0,
            warrantyMonths: product.warrantyMonths ?? 0,
            isOnline: product.isOnline ?? true
          }
        });

        await tx.inventoryStock.upsert({
          where: {
            shopId_partId: {
              shopId: req.body.shopId,
              partId: part.id
            }
          },
          create: {
            shopId: req.body.shopId,
            partId: part.id,
            quantity: 0,
            reserved: 0
          },
          update: {}
        });

        count += 1;
      }

      await tx.integrationConfig.update({
        where: { id: config.id },
        data: { lastSyncAt: new Date() }
      });

      return count;
    });

    res.json({ synced });
  })
);

integrationsRouter.post(
  '/sync/orders',
  validateBody(syncOrdersSchema),
  asyncHandler(async (req, res) => {
    assertShopAccess(req, req.body.shopId);

    const createdOrders = await prisma.$transaction(async (tx) => {
      const result = [];

      for (const order of req.body.orders) {
        const existing = await tx.onlineOrder.findFirst({
          where: {
            shopId: req.body.shopId,
            orderNo: order.orderNo
          }
        });

        if (existing) {
          continue;
        }

        const partCodes = order.items.map((x) => normalizeUppercaseText(x.sku));
        const parts = await tx.part.findMany({
          where: {
            shopId: req.body.shopId,
            code: { in: partCodes }
          }
        });
        const partMap = new Map(parts.map((p) => [p.code, p]));

        const orderItems = order.items
          .map((item) => {
            const part = partMap.get(normalizeUppercaseText(item.sku));
            if (!part) {
              return null;
            }
            return {
              partId: part.id,
              quantity: item.qty,
              unitPrice: item.price,
              lineTotal: item.qty * item.price
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        if (!orderItems.length) {
          continue;
        }

        const created = await tx.onlineOrder.create({
          data: {
            shopId: req.body.shopId,
            orderNo: order.orderNo || buildCode('SYNC', await tx.onlineOrder.count()),
            customerName: normalizeUppercaseText(order.customerName),
            customerPhone: order.customerPhone,
            customerEmail: normalizeOptionalEmail(order.customerEmail),
            shippingAddress: normalizeOptionalUppercaseText(order.shippingAddress),
            totalAmount: orderItems.reduce((sum, item) => sum + item.lineTotal, 0),
            status: OnlineOrderStatus.NEW,
            items: {
              create: orderItems
            }
          }
        });

        result.push(created);
      }

      return result;
    });

    await prisma.integrationConfig.update({
      where: { id: req.body.configId },
      data: { lastSyncAt: new Date() }
    });

    res.json({ syncedOrders: createdOrders.length, orders: createdOrders });
  })
);
