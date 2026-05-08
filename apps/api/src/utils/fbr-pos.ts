import { FbrPosInvoiceStatus, IntegrationProvider, Prisma, PrismaClient, SaleStatus } from '@prisma/client';

type DB = PrismaClient | Prisma.TransactionClient;

export interface FbrPosSettings {
  bridgeMode?: 'LOCAL_SERVICE' | 'DIRECT_API';
  sellerRegistrationNo?: string;
  softwareRegistrationNo?: string;
  outletId?: string;
  invoicePath?: string;
  testPath?: string;
  printPartsOnlyNote?: boolean;
}

export interface FbrPosTestResult {
  ok: boolean;
  endpoint: string;
  status: number;
  detail?: string;
}

export interface FbrPosSaleSnapshot {
  fbrPosStatus: FbrPosInvoiceStatus;
  fbrPosInvoiceNo: string | null;
  fbrPosQrPayload: string | null;
  fbrPosPostedAt: Date | null;
  fbrPosError: string | null;
}

interface IntegrationConfigLike {
  id: string;
  apiKey?: string | null;
  apiSecret?: string | null;
  accessToken?: string | null;
  webhookSecret?: string | null;
  baseUrl?: string | null;
  settings?: Prisma.JsonValue | null;
}

const DEFAULT_FBR_POS_INVOICE_PATH = '/invoice';
const DEFAULT_FBR_POS_TEST_PATH = '/health';

function readStringSetting(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function truncateError(value: unknown) {
  const text = String(value ?? '').trim();
  if (text.length <= 480) {
    return text || null;
  }
  return `${text.slice(0, 477)}...`;
}

function extractNestedObject(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return undefined;
  }
  return input as Record<string, unknown>;
}

function findValueInResponse(
  source: Record<string, unknown> | undefined,
  keys: string[]
): string | undefined {
  if (!source) {
    return undefined;
  }

  for (const key of keys) {
    const direct = source[key];
    if (typeof direct === 'string' && direct.trim().length > 0) {
      return direct.trim();
    }
  }

  for (const nestedKey of ['data', 'result', 'payload', 'invoice']) {
    const nested = extractNestedObject(source[nestedKey]);
    const nestedValue = findValueInResponse(nested, keys);
    if (nestedValue) {
      return nestedValue;
    }
  }

  return undefined;
}

function extractErrorDetail(source: unknown) {
  const objectValue = extractNestedObject(source);
  if (!objectValue) {
    return truncateError(source);
  }
  return (
    findValueInResponse(objectValue, ['error', 'message', 'detail', 'details', 'reason']) ??
    truncateError(JSON.stringify(objectValue))
  );
}

function responseSignalsFailure(source: unknown) {
  const objectValue = extractNestedObject(source);
  if (!objectValue) {
    return false;
  }

  if (objectValue.success === false || objectValue.ok === false) {
    return true;
  }

  const statusValue = typeof objectValue.status === 'string' ? objectValue.status.trim().toLowerCase() : '';
  return ['error', 'failed', 'failure', 'rejected'].includes(statusValue);
}

async function readResponsePayload(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') || '';
  if (contentType.toLowerCase().includes('application/json')) {
    return response.json();
  }

  const text = await response.text();
  if (!text.trim()) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function buildInvoiceEndpoint(baseUrl: string, path?: string) {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const normalizedPath = (path?.trim() || DEFAULT_FBR_POS_INVOICE_PATH).replace(/^\/+/, '');
  return new URL(normalizedPath, normalizedBase).toString();
}

export function parseFbrPosSettings(value?: Prisma.JsonValue | null): FbrPosSettings {
  const objectValue = extractNestedObject(value) ?? {};
  return {
    bridgeMode:
      readStringSetting(objectValue, 'bridgeMode') === 'DIRECT_API' ? 'DIRECT_API' : 'LOCAL_SERVICE',
    sellerRegistrationNo: readStringSetting(objectValue, 'sellerRegistrationNo'),
    softwareRegistrationNo: readStringSetting(objectValue, 'softwareRegistrationNo'),
    outletId: readStringSetting(objectValue, 'outletId'),
    invoicePath: readStringSetting(objectValue, 'invoicePath'),
    testPath: readStringSetting(objectValue, 'testPath'),
    printPartsOnlyNote: objectValue.printPartsOnlyNote === true
  };
}

export function buildFbrPosRequestHeaders(config: IntegrationConfigLike) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json'
  };

  if (config.apiKey?.trim()) {
    headers['x-api-key'] = config.apiKey.trim();
  }
  if (config.apiSecret?.trim()) {
    headers['x-api-secret'] = config.apiSecret.trim();
  }
  if (config.webhookSecret?.trim()) {
    headers['x-bridge-secret'] = config.webhookSecret.trim();
  }
  if (config.accessToken?.trim()) {
    headers.Authorization = `Bearer ${config.accessToken.trim()}`;
  }

  return headers;
}

export async function testFbrPosConnection(config: IntegrationConfigLike): Promise<FbrPosTestResult> {
  if (!config.baseUrl?.trim()) {
    return {
      ok: false,
      endpoint: '',
      status: 0,
      detail: 'Service / API URL is missing'
    };
  }

  const settings = parseFbrPosSettings(config.settings);
  const normalizedBase = config.baseUrl.endsWith('/') ? config.baseUrl : `${config.baseUrl}/`;
  const normalizedPath = (settings.testPath?.trim() || DEFAULT_FBR_POS_TEST_PATH).replace(/^\/+/, '');
  const endpoint = new URL(normalizedPath, normalizedBase).toString();

  try {
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: buildFbrPosRequestHeaders(config)
    });
    const payload = await readResponsePayload(response);

    return {
      ok: response.ok && !responseSignalsFailure(payload),
      endpoint,
      status: response.status,
      detail: response.ok ? undefined : extractErrorDetail(payload)
    };
  } catch (error) {
    return {
      ok: false,
      endpoint,
      status: 0,
      detail: truncateError(error instanceof Error ? error.message : error) ?? 'Connection test failed'
    };
  }
}

export async function syncSaleToFbrPos(db: PrismaClient, saleId: string): Promise<FbrPosSaleSnapshot> {
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    include: {
      customer: {
        select: {
          id: true,
          code: true,
          businessName: true,
          fullName: true,
          phone: true,
          cnic: true,
          address: true
        }
      },
      serviceJob: {
        select: {
          id: true,
          jobNo: true,
          vehicleRegistrationNo: true,
          vehicleChassisNo: true,
          vehicleEngineNo: true,
          vehicleType: true,
          vehicleMake: true,
          vehicleModel: true
        }
      },
      shop: {
        select: {
          id: true,
          code: true,
          name: true,
          address: true,
          phone: true,
          email: true,
          integrationConfigs: {
            where: {
              provider: IntegrationProvider.FBR_POS,
              isActive: true
            },
            orderBy: { updatedAt: 'desc' },
            take: 1
          }
        }
      },
      items: {
        include: {
          part: {
            select: {
              code: true,
              name: true
            }
          }
        }
      }
    }
  });

  if (!sale) {
    throw new Error(`Sale ${saleId} not found for FBR POS sync`);
  }

  const currentSnapshot: FbrPosSaleSnapshot = {
    fbrPosStatus: sale.fbrPosStatus,
    fbrPosInvoiceNo: sale.fbrPosInvoiceNo ?? null,
    fbrPosQrPayload: sale.fbrPosQrPayload ?? null,
    fbrPosPostedAt: sale.fbrPosPostedAt ?? null,
    fbrPosError: sale.fbrPosError ?? null
  };

  if (sale.status !== SaleStatus.CONFIRMED) {
    return currentSnapshot;
  }

  const fbrEligibleItems = sale.items.filter((item) => Boolean(item.partId));
  if (fbrEligibleItems.length < 1) {
    if (sale.fbrPosStatus === FbrPosInvoiceStatus.NOT_REQUIRED) {
      return currentSnapshot;
    }

    const updated = await db.sale.update({
      where: { id: sale.id },
      data: {
        fbrPosStatus: FbrPosInvoiceStatus.NOT_REQUIRED,
        fbrPosInvoiceNo: null,
        fbrPosQrPayload: null,
        fbrPosPostedAt: null,
        fbrPosError: 'Only spare parts lines are shared with FBR POS. Labour/service-only invoices are excluded.'
      },
      select: {
        fbrPosStatus: true,
        fbrPosInvoiceNo: true,
        fbrPosQrPayload: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      }
    });
    return updated;
  }

  const config = sale.shop.integrationConfigs[0];
  if (!config) {
    if (sale.fbrPosStatus === FbrPosInvoiceStatus.NOT_CONFIGURED) {
      return currentSnapshot;
    }
    const updated = await db.sale.update({
      where: { id: sale.id },
      data: {
        fbrPosStatus: FbrPosInvoiceStatus.NOT_CONFIGURED,
        fbrPosError: null
      },
      select: {
        fbrPosStatus: true,
        fbrPosInvoiceNo: true,
        fbrPosQrPayload: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      }
    });
    return updated;
  }

  const settings = parseFbrPosSettings(config.settings);
  if (!config.baseUrl?.trim()) {
    const updated = await db.sale.update({
      where: { id: sale.id },
      data: {
        fbrPosStatus: FbrPosInvoiceStatus.FAILED,
        fbrPosError: 'FBR POS service / API URL is missing'
      },
      select: {
        fbrPosStatus: true,
        fbrPosInvoiceNo: true,
        fbrPosQrPayload: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      }
    });
    return updated;
  }

  await db.sale.update({
    where: { id: sale.id },
    data: {
      fbrPosStatus: FbrPosInvoiceStatus.PENDING,
      fbrPosError: null
    }
  });

  const endpoint = buildInvoiceEndpoint(config.baseUrl, settings.invoicePath);
  const goodsSubTotal = fbrEligibleItems.reduce((sum, item) => sum + Number(item.quantity) * Number(item.unitPrice), 0);
  const goodsDiscountTotal = fbrEligibleItems.reduce((sum, item) => sum + Number(item.discount), 0);
  const goodsNetTotal = fbrEligibleItems.reduce((sum, item) => sum + Number(item.lineTotal), 0);
  const payload = {
    saleId: sale.id,
    invoiceNo: sale.invoiceNo,
    invoiceMode: 'PARTS_ONLY_FOR_FBR',
    saleDate: sale.saleDate.toISOString(),
    shop: {
      id: sale.shop.id,
      code: sale.shop.code,
      name: sale.shop.name,
      address: sale.shop.address,
      phone: sale.shop.phone,
      email: sale.shop.email,
      storeName: config.storeName,
      sellerRegistrationNo: settings.sellerRegistrationNo,
      softwareRegistrationNo: settings.softwareRegistrationNo,
      outletId: settings.outletId
    },
    customer: sale.customer
      ? {
          id: sale.customer.id,
          code: sale.customer.code,
          businessName: sale.customer.businessName,
          fullName: sale.customer.fullName,
          phone: sale.customer.phone,
          cnic: sale.customer.cnic,
          address: sale.customer.address
        }
      : null,
    serviceJob: sale.serviceJob
      ? {
          id: sale.serviceJob.id,
          jobNo: sale.serviceJob.jobNo,
          vehicleRegistrationNo: sale.serviceJob.vehicleRegistrationNo,
          vehicleChassisNo: sale.serviceJob.vehicleChassisNo,
          vehicleEngineNo: sale.serviceJob.vehicleEngineNo,
          vehicleType: sale.serviceJob.vehicleType,
          vehicleMake: sale.serviceJob.vehicleMake,
          vehicleModel: sale.serviceJob.vehicleModel
        }
      : null,
    totals: {
      subTotal: goodsSubTotal,
      discountTotal: goodsDiscountTotal,
      taxTotal: 0,
      netTotal: goodsNetTotal,
      paidTotal: goodsNetTotal,
      dueTotal: 0
    },
    erpTotals: {
      subTotal: Number(sale.subTotal),
      discountTotal: Number(sale.discountTotal),
      taxTotal: Number(sale.taxTotal),
      netTotal: Number(sale.netTotal),
      paidTotal: Number(sale.paidTotal),
      dueTotal: Number(sale.dueTotal)
    },
    items: fbrEligibleItems.map((item) => ({
      partCode: item.part?.code ?? null,
      partName: item.part?.name ?? null,
      description: item.description,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      discount: Number(item.discount),
      lineTotal: Number(item.lineTotal)
    }))
  };

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: buildFbrPosRequestHeaders(config),
      body: JSON.stringify(payload)
    });
    const responsePayload = await readResponsePayload(response);
    const responseObject = extractNestedObject(responsePayload);
    const invoiceNo =
      findValueInResponse(responseObject, [
        'fbrInvoiceNo',
        'fbrInvoiceNumber',
        'invoiceNumber',
        'invoiceNo',
        'invoice_number'
      ]) ?? null;
    const qrPayload =
      findValueInResponse(responseObject, ['qrCode', 'qrValue', 'qrPayload', 'invoiceQr', 'qr']) ??
      invoiceNo ??
      null;

    if (!response.ok || responseSignalsFailure(responsePayload) || !invoiceNo) {
      const updated = await db.sale.update({
        where: { id: sale.id },
        data: {
          fbrPosStatus: FbrPosInvoiceStatus.FAILED,
          fbrPosInvoiceNo: invoiceNo,
          fbrPosQrPayload: qrPayload,
          fbrPosError:
            extractErrorDetail(responsePayload) ||
            `FBR POS sync failed with status ${response.status}`,
          fbrPosResponse: responsePayload === undefined ? Prisma.JsonNull : (responsePayload as Prisma.InputJsonValue)
        },
        select: {
          fbrPosStatus: true,
          fbrPosInvoiceNo: true,
          fbrPosQrPayload: true,
          fbrPosPostedAt: true,
          fbrPosError: true
        }
      });
      return updated;
    }

    const now = new Date();
    const updated = await db.sale.update({
      where: { id: sale.id },
      data: {
        fbrPosStatus: FbrPosInvoiceStatus.SYNCED,
        fbrPosInvoiceNo: invoiceNo,
        fbrPosQrPayload: qrPayload,
        fbrPosPostedAt: now,
        fbrPosError: null,
        fbrPosResponse: responsePayload === undefined ? Prisma.JsonNull : (responsePayload as Prisma.InputJsonValue)
      },
      select: {
        fbrPosStatus: true,
        fbrPosInvoiceNo: true,
        fbrPosQrPayload: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      }
    });

    await db.integrationConfig.update({
      where: { id: config.id },
      data: {
        lastSyncAt: now
      }
    });

    return updated;
  } catch (error) {
    const updated = await db.sale.update({
      where: { id: sale.id },
      data: {
        fbrPosStatus: FbrPosInvoiceStatus.FAILED,
        fbrPosError: truncateError(error instanceof Error ? error.message : error) ?? 'FBR POS sync failed'
      },
      select: {
        fbrPosStatus: true,
        fbrPosInvoiceNo: true,
        fbrPosQrPayload: true,
        fbrPosPostedAt: true,
        fbrPosError: true
      }
    });
    return updated;
  }
}
