import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { authRequired } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { validateQuery } from '../../middleware/validate.js';

const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  shopId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(10).optional().default(5)
});

type SearchResultKind =
  | 'CUSTOMER'
  | 'SALE'
  | 'SERVICE_JOB'
  | 'EMPLOYEE'
  | 'PART'
  | 'PURCHASE_ORDER'
  | 'TRANSFER'
  | 'WARRANTY_CLAIM';

type SearchResultItem = {
  id: string;
  kind: SearchResultKind;
  title: string;
  subtitle: string;
  reference: string;
  shopId?: string | null;
  shopCode?: string | null;
  shopName?: string | null;
  openRoute: string;
};

type AuthenticatedUser = NonNullable<Express.Request['user']>;

const SEARCH_KIND_ORDER: SearchResultKind[] = [
  'CUSTOMER',
  'SALE',
  'SERVICE_JOB',
  'PART',
  'PURCHASE_ORDER',
  'TRANSFER',
  'WARRANTY_CLAIM',
  'EMPLOYEE'
];

function canSearchModule(user: AuthenticatedUser, moduleKey: string) {
  if (user.roles.includes('System Admin')) {
    return true;
  }

  if (!Array.isArray(user.moduleAccess) || user.moduleAccess.length === 0) {
    return false;
  }

  return user.moduleAccess.includes(moduleKey);
}

function resolveSearchShopIds(user: AuthenticatedUser, shopId?: string) {
  if (shopId) {
    if (!user.roles.includes('System Admin') && !user.shopIds.includes(shopId)) {
      return [];
    }
    return [shopId];
  }

  return user.shopIds;
}

function shopLabel(shop?: { code?: string | null; name?: string | null } | null) {
  return shop?.code && shop?.name ? `${shop.code} - ${shop.name}` : shop?.code || shop?.name || 'Unknown shop';
}

function buildSubtitle(shop: { code?: string | null; name?: string | null } | null | undefined, parts: Array<string | null | undefined>) {
  return [shop ? shopLabel(shop) : null, ...parts].filter((value) => Boolean(value && value.trim())).join(' · ');
}

function trimText(value?: string | null) {
  return value?.trim() || '';
}

function sortSearchResults(items: SearchResultItem[]) {
  const kindPriority = new Map(SEARCH_KIND_ORDER.map((kind, index) => [kind, index]));
  return [...items].sort((left, right) => {
    const kindDelta = (kindPriority.get(left.kind) ?? 999) - (kindPriority.get(right.kind) ?? 999);
    if (kindDelta !== 0) {
      return kindDelta;
    }
    return left.title.localeCompare(right.title, 'en', { sensitivity: 'base' });
  });
}

export const searchRouter = Router();
searchRouter.use(authRequired);

searchRouter.get(
  '/global',
  validateQuery(globalSearchQuerySchema),
  asyncHandler(async (req, res) => {
    if (!req.user) {
      res.status(401).json({ message: 'Unauthorized' });
      return;
    }

    const { q, shopId, limit } = req.query as z.infer<typeof globalSearchQuerySchema>;
    const normalizedQuery = q.trim();
    const accessibleShopIds = resolveSearchShopIds(req.user, shopId);

    if (!accessibleShopIds.length) {
      res.json({ query: normalizedQuery, items: [] satisfies SearchResultItem[] });
      return;
    }

    const queryMode = Prisma.QueryMode.insensitive;

    const [
      customers,
      sales,
      serviceJobs,
      employees,
      parts,
      purchaseOrders,
      transfers,
      warrantyClaims
    ] = await Promise.all([
      canSearchModule(req.user, 'customers')
        ? prisma.customer.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              OR: [
                { code: { contains: normalizedQuery, mode: queryMode } },
                { businessName: { contains: normalizedQuery, mode: queryMode } },
                { fullName: { contains: normalizedQuery, mode: queryMode } },
                { phone: { contains: normalizedQuery, mode: queryMode } },
                { cnic: { contains: normalizedQuery, mode: queryMode } }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ updatedAt: 'desc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'sales')
        ? prisma.sale.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              OR: [
                { invoiceNo: { contains: normalizedQuery, mode: queryMode } },
                {
                  customer: {
                    OR: [
                      { code: { contains: normalizedQuery, mode: queryMode } },
                      { businessName: { contains: normalizedQuery, mode: queryMode } },
                      { fullName: { contains: normalizedQuery, mode: queryMode } },
                      { phone: { contains: normalizedQuery, mode: queryMode } }
                    ]
                  }
                },
                {
                  serviceJob: {
                    OR: [
                      { jobNo: { contains: normalizedQuery, mode: queryMode } },
                      { vehicleRegistrationNo: { contains: normalizedQuery, mode: queryMode } },
                      { vehicleChassisNo: { contains: normalizedQuery, mode: queryMode } },
                      { vehicleEngineNo: { contains: normalizedQuery, mode: queryMode } }
                    ]
                  }
                }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              customer: { select: { code: true, businessName: true, fullName: true } },
              serviceJob: { select: { id: true, jobNo: true, vehicleRegistrationNo: true } }
            },
            orderBy: [{ saleDate: 'desc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'services')
        ? prisma.serviceJob.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              OR: [
                { jobNo: { contains: normalizedQuery, mode: queryMode } },
                { vehicleRegistrationNo: { contains: normalizedQuery, mode: queryMode } },
                { vehicleChassisNo: { contains: normalizedQuery, mode: queryMode } },
                { vehicleEngineNo: { contains: normalizedQuery, mode: queryMode } },
                {
                  customer: {
                    OR: [
                      { code: { contains: normalizedQuery, mode: queryMode } },
                      { businessName: { contains: normalizedQuery, mode: queryMode } },
                      { fullName: { contains: normalizedQuery, mode: queryMode } },
                      { phone: { contains: normalizedQuery, mode: queryMode } }
                    ]
                  }
                }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              customer: { select: { businessName: true, fullName: true, phone: true } }
            },
            orderBy: [{ openedAt: 'desc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'hr')
        ? prisma.employee.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              OR: [
                { employeeNo: { contains: normalizedQuery, mode: queryMode } },
                { fullName: { contains: normalizedQuery, mode: queryMode } },
                { phone: { contains: normalizedQuery, mode: queryMode } },
                { cnic: { contains: normalizedQuery, mode: queryMode } },
                { designation: { contains: normalizedQuery, mode: queryMode } }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ fullName: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'inventory')
        ? prisma.part.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              isArchived: false,
              OR: [
                { code: { contains: normalizedQuery, mode: queryMode } },
                { uniquePartId: { contains: normalizedQuery, mode: queryMode } },
                { name: { contains: normalizedQuery, mode: queryMode } },
                { description: { contains: normalizedQuery, mode: queryMode } }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ code: 'asc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'purchases')
        ? prisma.purchaseOrder.findMany({
            where: {
              shopId: { in: accessibleShopIds },
              OR: [
                { orderNo: { contains: normalizedQuery, mode: queryMode } },
                { ahlOrderNo: { contains: normalizedQuery, mode: queryMode } },
                {
                  supplier: {
                    OR: [
                      { code: { contains: normalizedQuery, mode: queryMode } },
                      { name: { contains: normalizedQuery, mode: queryMode } }
                    ]
                  }
                },
                {
                  items: {
                    some: {
                      OR: [
                        { part: { code: { contains: normalizedQuery, mode: queryMode } } },
                        { part: { name: { contains: normalizedQuery, mode: queryMode } } }
                      ]
                    }
                  }
                }
              ]
            },
            include: {
              shop: { select: { id: true, code: true, name: true } },
              supplier: { select: { code: true, name: true } }
            },
            orderBy: [{ orderDate: 'desc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'transfers')
        ? prisma.interShopRequest.findMany({
            where: {
              OR: [{ fromShopId: { in: accessibleShopIds } }, { toShopId: { in: accessibleShopIds } }],
              AND: [
                {
                  OR: [
                    { requestNo: { contains: normalizedQuery, mode: queryMode } },
                    { notes: { contains: normalizedQuery, mode: queryMode } },
                    {
                      items: {
                        some: {
                          OR: [
                            { part: { code: { contains: normalizedQuery, mode: queryMode } } },
                            { part: { name: { contains: normalizedQuery, mode: queryMode } } }
                          ]
                        }
                      }
                    }
                  ]
                }
              ]
            },
            include: {
              fromShop: { select: { id: true, code: true, name: true } },
              toShop: { select: { id: true, code: true, name: true } }
            },
            orderBy: [{ requestDate: 'desc' }],
            take: limit
          })
        : Promise.resolve([]),
      canSearchModule(req.user, 'warranty')
        ? prisma.warrantyClaim.findMany({
            where: {
              warranty: {
                shopId: { in: accessibleShopIds }
              },
              OR: [
                { claimNo: { contains: normalizedQuery, mode: queryMode } },
                { ahlReferenceId: { contains: normalizedQuery, mode: queryMode } },
                { issueDescription: { contains: normalizedQuery, mode: queryMode } },
                {
                  warranty: {
                    customer: {
                      OR: [
                        { code: { contains: normalizedQuery, mode: queryMode } },
                        { businessName: { contains: normalizedQuery, mode: queryMode } },
                        { fullName: { contains: normalizedQuery, mode: queryMode } },
                        { phone: { contains: normalizedQuery, mode: queryMode } }
                      ]
                    }
                  }
                },
                {
                  warranty: {
                    part: {
                      OR: [
                        { code: { contains: normalizedQuery, mode: queryMode } },
                        { name: { contains: normalizedQuery, mode: queryMode } }
                      ]
                    }
                  }
                }
              ]
            },
            include: {
              warranty: {
                include: {
                  shop: { select: { id: true, code: true, name: true } },
                  customer: { select: { businessName: true, fullName: true } },
                  part: { select: { code: true, name: true } }
                }
              }
            },
            orderBy: [{ claimDate: 'desc' }],
            take: limit
          })
        : Promise.resolve([])
    ]);

    const transferAccessibleShopSet = new Set(accessibleShopIds);

    const items = sortSearchResults([
      ...customers.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'CUSTOMER',
        title: trimText(row.businessName) || row.fullName,
        subtitle: buildSubtitle(row.shop, [row.code, row.fullName, row.phone]),
        reference: row.code,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/customers?q=${encodeURIComponent(row.code)}&highlightCustomerId=${encodeURIComponent(row.id)}`
      })),
      ...sales.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'SALE',
        title: row.invoiceNo,
        subtitle: buildSubtitle(row.shop, [
          row.customer?.businessName || row.customer?.fullName || 'Walk-in customer',
          row.serviceJob?.jobNo ? `Job ${row.serviceJob.jobNo}` : null,
          row.status
        ]),
        reference: row.invoiceNo,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/sales?invoiceNo=${encodeURIComponent(row.invoiceNo)}&highlightSaleId=${encodeURIComponent(row.id)}`
      })),
      ...serviceJobs.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'SERVICE_JOB',
        title: row.jobNo,
        subtitle: buildSubtitle(row.shop, [
          row.customer?.businessName || row.customer?.fullName || 'Walk-in customer',
          row.vehicleRegistrationNo || row.vehicleChassisNo || row.vehicleEngineNo || null,
          row.status
        ]),
        reference: row.jobNo,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/services?jobId=${encodeURIComponent(row.id)}`
      })),
      ...parts.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'PART',
        title: `${row.code} - ${row.name}`,
        subtitle: buildSubtitle(row.shop, [
          trimText(row.uniquePartId) ? `Unique ${row.uniquePartId}` : null,
          trimText(row.description)
        ]),
        reference: row.code,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/inventory?q=${encodeURIComponent(row.code)}&highlightPartId=${encodeURIComponent(row.id)}`
      })),
      ...purchaseOrders.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'PURCHASE_ORDER',
        title: row.orderNo,
        subtitle: buildSubtitle(row.shop, [
          row.supplier ? `${row.supplier.code} - ${row.supplier.name}` : null,
          row.ahlOrderNo ? `AHL ${row.ahlOrderNo}` : null,
          row.status
        ]),
        reference: row.orderNo,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/purchases?q=${encodeURIComponent(row.orderNo)}&highlightPurchaseId=${encodeURIComponent(row.id)}`
      })),
      ...transfers.map<SearchResultItem>((row) => {
        const preferredShop =
          transferAccessibleShopSet.has(row.toShopId) || !transferAccessibleShopSet.has(row.fromShopId)
            ? row.toShop
            : row.fromShop;
        return {
          id: row.id,
          kind: 'TRANSFER',
          title: row.requestNo,
          subtitle: buildSubtitle(preferredShop, [
            `${shopLabel(row.fromShop)} → ${shopLabel(row.toShop)}`,
            row.status
          ]),
          reference: row.requestNo,
          shopId: preferredShop.id,
          shopCode: preferredShop.code,
          shopName: preferredShop.name,
          openRoute: `/transfers?q=${encodeURIComponent(row.requestNo)}&highlightTransferId=${encodeURIComponent(row.id)}`
        };
      }),
      ...warrantyClaims.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'WARRANTY_CLAIM',
        title: row.claimNo,
        subtitle: buildSubtitle(row.warranty.shop, [
          row.warranty.customer?.businessName || row.warranty.customer?.fullName || null,
          row.warranty.part ? `${row.warranty.part.code} - ${row.warranty.part.name}` : null,
          row.status
        ]),
        reference: row.claimNo,
        shopId: row.warranty.shop.id,
        shopCode: row.warranty.shop.code,
        shopName: row.warranty.shop.name,
        openRoute: `/warranty?q=${encodeURIComponent(row.claimNo)}&highlightClaimId=${encodeURIComponent(row.id)}`
      })),
      ...employees.map<SearchResultItem>((row) => ({
        id: row.id,
        kind: 'EMPLOYEE',
        title: row.fullName,
        subtitle: buildSubtitle(row.shop, [row.employeeNo, row.designation, row.phone]),
        reference: row.employeeNo,
        shopId: row.shopId,
        shopCode: row.shop.code,
        shopName: row.shop.name,
        openRoute: `/hr?q=${encodeURIComponent(row.employeeNo)}&highlightEmployeeId=${encodeURIComponent(row.id)}`
      }))
    ]);

    res.json({
      query: normalizedQuery,
      items
    });
  })
);
