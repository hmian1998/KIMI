import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApprovalRequestStatus, ApprovalRequestType, AttendanceDayControlStatus } from '@prisma/client';
import dayjs from 'dayjs';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getAttendanceCutoffForShop } from '../../src/constants/hr.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const apiDir = path.resolve(__dirname, '../..');

let token = '';
let salesUserToken = '';
let inventoryUserToken = '';
let accountsUserToken = '';
let accountsUsername = 'accounts1';
let shopId = '';
let mainShopId = '';
let otherShopId = '';
let otherShopPartId = '';
let serviceShopId = '';
let serviceShopCode = '';
let supplierId = '';
let partId = '';
let secondPartId = '';
let thirdPartId = '';
let customerId = '';
let serviceCustomerId = '';
let serviceTypeId = '';
let servicePlatformId = '';
let servicePartId = '';
let serviceIssueVehicleModel = '';
let billedServiceJobId = '';
let employeeId = '';
let serviceMechanicEmployeeId = '';
let app: Express;
let prisma: typeof import('../../src/lib/prisma.js').prisma;

afterEach(() => {
  vi.restoreAllMocks();
});

async function api() {
  return request(app);
}

async function expectPostingGroupBalancedBySource(input: {
  source: import('@prisma/client').FinancialSource;
  sourceRefId: string;
  expectedLineCount?: number;
}) {
  const rows = await prisma.financialTransaction.findMany({
    where: {
      source: input.source,
      sourceRefId: input.sourceRefId
    },
    orderBy: { createdAt: 'asc' }
  });

  expect(rows.length).toBeGreaterThanOrEqual(input.expectedLineCount ?? 2);
  const postingGroupIds = [...new Set(rows.map((row) => row.postingGroupId).filter(Boolean))];
  expect(postingGroupIds.length).toBe(1);

  const groupedRows = rows.filter((row) => row.postingGroupId === postingGroupIds[0]);
  const debitTotal = groupedRows
    .filter((row) => row.direction === 'DEBIT')
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const creditTotal = groupedRows
    .filter((row) => row.direction === 'CREDIT')
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

  expect(debitTotal).toBeCloseTo(creditTotal, 2);
  return {
    postingGroupId: postingGroupIds[0] as string,
    rows: groupedRows
  };
}

async function expectPostingGroupBalancedByTransactionId(transactionId: string) {
  const seedRow = await prisma.financialTransaction.findUnique({
    where: { id: transactionId }
  });

  expect(seedRow?.postingGroupId).toBeTruthy();

  const groupedRows = await prisma.financialTransaction.findMany({
    where: { postingGroupId: seedRow!.postingGroupId! },
    orderBy: { createdAt: 'asc' }
  });

  expect(groupedRows.length).toBeGreaterThanOrEqual(2);
  const debitTotal = groupedRows
    .filter((row) => row.direction === 'DEBIT')
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
  const creditTotal = groupedRows
    .filter((row) => row.direction === 'CREDIT')
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);

  expect(debitTotal).toBeCloseTo(creditTotal, 2);
  return {
    postingGroupId: seedRow!.postingGroupId!,
    rows: groupedRows
  };
}

async function createServiceTestCustomer(label = `Service Test ${Date.now()}`) {
  const digits = Date.now().toString().slice(-7);
  const created = await (await api())
    .post('/api/customers')
    .set('Authorization', `Bearer ${token}`)
    .send({
      shopId: serviceShopId,
      code: `CUS-SVC-${digits}`,
      businessName: label,
      fullName: label,
      phone: `03${digits.slice(0, 2)}-${digits.padStart(7, '0')}`,
      cnic: `12345-${digits.padStart(7, '0')}-1`,
      address: 'Service test customer',
      region: 'Service',
      salesManagerName: 'Desk'
    })
    .expect(201);

  return created.body.id as string;
}

async function getAvailableServicePlatformId() {
  const platformsRes = await (await api())
    .get('/api/services/platforms')
    .query({ shopId: serviceShopId, showAll: true })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const availablePlatform =
    platformsRes.body.find(
      (platform: any) =>
        platform.status === 'AVAILABLE' &&
        platform.isFree &&
        !platform.activeJob &&
        platform.assignedEmployeeId
    ) ??
    platformsRes.body.find((platform: any) => !platform.activeJob && platform.assignedEmployeeId) ??
    platformsRes.body.find((platform: any) => platform.assignedEmployeeId) ??
    null;

  expect(availablePlatform?.id).toBeTruthy();
  return String(availablePlatform.id);
}

async function ensureTodayAttendanceSubmitted(targetShopId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const attendanceRes = await (await api())
    .get('/api/hr/attendance')
    .query({
      shopId: targetShopId,
      from: today.toISOString(),
      to: tomorrow.toISOString()
    })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  if (attendanceRes.body.lock?.readyForOperations) {
    return;
  }

  if (attendanceRes.body.lock?.needsOpen) {
    await (await api())
      .post('/api/hr/attendance/open')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: targetShopId,
        attendanceDate: today.toISOString()
      })
      .expect(201);
  }

  const employeesRes = await (await api())
    .get('/api/hr/employees')
    .query({ shopId: targetShopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const activeEmployees = employeesRes.body.filter((employee: any) => employee.isActive !== false);
  if (activeEmployees.length === 0) {
    throw new Error(`No active employees available for attendance in shop ${targetShopId}`);
  }

  await (await api())
    .post('/api/hr/attendance/batch')
    .set('Authorization', `Bearer ${token}`)
    .send({
      shopId: targetShopId,
      attendanceDate: today.toISOString(),
      submit: true,
      rows: activeEmployees.map((employee: any) => ({
        employeeId: employee.id,
        status: 'PRESENT'
      }))
    })
    .expect(201);
}

async function clearTodayAttendanceControl(targetShopId: string) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  await prisma.attendanceDayControl.deleteMany({
    where: {
      shopId: targetShopId,
      attendanceDate: today
    }
  });
}

function getPreviousWeekdayIso(dayIndex: number) {
  const current = new Date();
  current.setHours(12, 0, 0, 0);
  do {
    current.setDate(current.getDate() - 1);
  } while (current.getDay() !== dayIndex);
  return current.toISOString();
}

function resolveIntegrationDatabaseUrl(rawUrl?: string): string {
  const fallback = 'postgresql://postgres:postgres@localhost:5432/bmp_db?schema=integration_test';
  if (!rawUrl) {
    return fallback;
  }

  try {
    const parsed = new URL(rawUrl);
    const currentSchema = parsed.searchParams.get('schema');
    if (!currentSchema || currentSchema.toLowerCase() === 'public') {
      parsed.searchParams.set('schema', 'integration_test');
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

beforeAll(async () => {
  process.env.NODE_ENV = process.env.NODE_ENV || 'test';
  process.env.PORT = process.env.PORT || '4001';
  process.env.CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
  process.env.APP_MODE = process.env.APP_MODE || 'local';
  process.env.DATABASE_URL = resolveIntegrationDatabaseUrl(
    process.env.INTEGRATION_DATABASE_URL || process.env.DATABASE_URL
  );
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_value_123456';
  process.env.JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '12h';

  execSync('npm run db:push', {
    cwd: apiDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL
    }
  });

  prisma = (await import('../../src/lib/prisma.js')).prisma;
  const loaded = await import('../../src/app.js');
  app = loaded.app;

  execSync('npm run db:seed', {
    cwd: apiDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL
    }
  });

  const loginRes = await (await api())
    .post('/api/auth/login')
    .send({ username: 'admin', password: 'Pass@12345' })
    .expect(200);

  token = loginRes.body.token;

  const salesLoginRes = await (await api())
    .post('/api/auth/login')
    .send({ username: 'sales1', password: 'Pass@12345' })
    .expect(200);
  salesUserToken = salesLoginRes.body.token;

  const inventoryLoginRes = await (await api())
    .post('/api/auth/login')
    .send({ username: 'inventory1', password: 'Pass@12345' })
    .expect(200);
  inventoryUserToken = inventoryLoginRes.body.token;

  const accountsLoginRes = await (await api())
    .post('/api/auth/login')
    .send({ username: accountsUsername, password: 'Pass@12345' })
    .expect(200);
  accountsUserToken = accountsLoginRes.body.token;
  accountsUsername = accountsLoginRes.body.user.username;

  const shopsRes = await (await api())
    .get('/api/shops')
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  const salesShop =
    shopsRes.body.find((shop: any) => shop.code === 'MAIN') ??
    shopsRes.body.find((shop: any) => shop.supportsSales && !shop.supportsServices) ??
    shopsRes.body[0];
  const supplyShop =
    shopsRes.body.find((shop: any) => shop.code === 'MH') ??
    shopsRes.body.find((shop: any) => shop.id !== salesShop.id);
  const serviceShop =
    shopsRes.body.find((shop: any) => shop.code === 'GHS') ??
    shopsRes.body.find((shop: any) => shop.supportsServices);

  shopId = salesShop.id;
  mainShopId = shopsRes.body.find((shop: any) => shop.code === 'MAIN')?.id ?? '';
  otherShopId = supplyShop?.id || '';
  serviceShopId = serviceShop?.id || '';
  serviceShopCode = serviceShop?.code || '';

  if (!shopId) {
    throw new Error('Sales-enabled shop is required for integration tests');
  }
  if (!serviceShopId) {
    throw new Error('Service-enabled shop is required for integration tests');
  }

  const suppliersRes = await (await api())
    .get('/api/suppliers')
    .query({ shopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  supplierId = suppliersRes.body[0].id;

  const partsRes = await (await api())
    .get('/api/inventory/parts')
    .query({ shopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const otherPartsRes = otherShopId
    ? await (await api())
        .get('/api/inventory/parts')
        .query({ shopId: otherShopId })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    : null;

  const otherCodes = new Set((otherPartsRes?.body ?? []).map((part: any) => part.code));
  const transferablePart = partsRes.body.find((part: any) => otherCodes.has(part.code));
  partId = transferablePart?.id ?? partsRes.body[0].id;
  otherShopPartId =
    (otherPartsRes?.body ?? []).find((part: any) => part.code === transferablePart?.code)?.id ?? '';
  secondPartId = partsRes.body.find((part: any) => part.id !== partId)?.id ?? '';
  thirdPartId =
    partsRes.body.find((part: any) => part.id !== partId && part.id !== secondPartId)?.id ?? '';

  if (!partId || !secondPartId || !thirdPartId) {
    throw new Error('At least three purchasable parts are required for purchase draft edit integration tests');
  }

  const servicePartsRes = await (await api())
    .get('/api/inventory/parts')
    .query({ shopId: serviceShopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const warrantyServicePart =
    servicePartsRes.body.find((part: any) => part.warrantyApplicable && Number(part.warrantyMonths) > 0) ??
    servicePartsRes.body[0];
  servicePartId = warrantyServicePart.id;
  serviceIssueVehicleModel =
    Array.isArray(warrantyServicePart.applicableModels) && warrantyServicePart.applicableModels.length > 0
      ? String(warrantyServicePart.applicableModels[0])
      : 'CB125F';

  if (!warrantyServicePart.warrantyApplicable || Number(warrantyServicePart.warrantyMonths) < 1) {
    await (await api())
      .put(`/api/inventory/parts/${servicePartId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyApplicable: true,
        warrantyMonths: 3
      })
      .expect(200);
  }

  const customersRes = await (await api())
    .get('/api/customers')
    .query({ shopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  customerId = customersRes.body[0].id;

  serviceCustomerId = await createServiceTestCustomer('Service Integration Customer');

  const typesRes = await (await api())
    .get('/api/services/types')
    .query({ shopId: serviceShopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  if (typesRes.body.length === 0) {
    const createdType = await (await api())
      .post('/api/services/types')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        name: `Test Service ${Date.now()}`,
        basePrice: 25
      })
      .expect(201);
    serviceTypeId = createdType.body.id;
  } else {
    serviceTypeId = typesRes.body[0].id;
  }

  const employeesRes = await (await api())
    .get('/api/hr/employees')
    .query({ shopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  if (employeesRes.body.length > 0) {
    employeeId = employeesRes.body[0].id;
  } else {
    const createdEmployee = await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        fullName: 'Test Employee',
        department: 'Test',
        designation: 'Tester',
        basicSalary: 1000,
        joinDate: new Date().toISOString()
      })
      .expect(201);
    employeeId = createdEmployee.body.id;
  }

  const serviceEmployeesRes = await (await api())
    .get('/api/hr/employees')
    .query({ shopId: serviceShopId })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  const existingServiceMechanic = serviceEmployeesRes.body.find(
    (employee: any) => employee.isActive !== false && ['Mechanic', 'Head Mechanic'].includes(employee.designation)
  );

  if (existingServiceMechanic) {
    serviceMechanicEmployeeId = existingServiceMechanic.id;
  } else {
    const createdServiceMechanic = await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        fullName: 'Integration Service Mechanic',
        department: 'Service',
        designation: 'Mechanic',
        basicSalary: 1200,
        joinDate: new Date().toISOString()
      })
      .expect(201);

    serviceMechanicEmployeeId = createdServiceMechanic.body.id;
  }

  let platformsRes = await (await api())
    .get('/api/services/platforms')
    .query({ shopId: serviceShopId, showAll: true })
    .set('Authorization', `Bearer ${token}`)
    .expect(200);

  if (platformsRes.body.length === 0) {
    await (await api())
      .post('/api/services/platforms/initialize')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        totalPlatforms: 2
      })
      .expect(201);

    platformsRes = await (await api())
      .get('/api/services/platforms')
      .query({ shopId: serviceShopId, showAll: true })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  }

  const availablePlatform = platformsRes.body.find((platform: any) => platform.status === 'AVAILABLE' && platform.isFree);
  servicePlatformId = availablePlatform?.id || platformsRes.body.find((platform: any) => !platform.activeJob)?.id || platformsRes.body[0]?.id;

  if (servicePlatformId && serviceMechanicEmployeeId) {
    await (await api())
      .patch(`/api/services/platforms/${servicePlatformId}/assign`)
      .set('Authorization', `Bearer ${token}`)
      .send({ employeeId: serviceMechanicEmployeeId })
      .expect(200);
  }
});

describe('Core workflow integration tests', () => {
  it('Create customer', async () => {
    const response = await (await api())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        code: `CUS-${Date.now()}`,
        businessName: 'Integration Customer Business',
        fullName: 'Integration Customer',
        phone: `0301-${Date.now().toString().slice(-7)}`,
        address: 'Integration Test Address',
        region: 'Integration Region',
        salesManagerName: 'Main Store Sales Officer'
      })
      .expect(201);

    expect(response.body.id).toBeTruthy();
  });

  it('Capture and review internal trial feedback', async () => {
    const created = await (await api())
      .post('/api/feedback')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        shopId,
        type: 'GLITCH',
        severity: 'HIGH',
        title: 'Integration feedback capture',
        description: 'User found a screen issue during trial testing.',
        pagePath: '/reports?trial=1'
      })
      .expect(201);

    expect(created.body.id).toBeTruthy();
    expect(created.body.submittedBy.username).toBe(accountsUsername);
    expect(created.body.status).toBe('OPEN');

    const list = await (await api())
      .get('/api/feedback')
      .query({ shopId, search: 'trial testing' })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(list.body.some((row: any) => row.id === created.body.id)).toBe(true);

    const reviewed = await (await api())
      .patch(`/api/feedback/${created.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        status: 'RESOLVED',
        severity: 'MEDIUM',
        resolutionNotes: 'Reviewed and resolved during integration test.'
      })
      .expect(200);

    expect(reviewed.body.status).toBe('RESOLVED');
    expect(reviewed.body.reviewedBy.username).toBe('admin');
    expect(reviewed.body.reviewedAt).toBeTruthy();
  });

  it('Restrict supplier master creation to Main Store only', async () => {
    if (!otherShopId) {
      return;
    }

    await (await api())
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: otherShopId,
        code: `SUPX-${Date.now()}`,
        name: 'Should Be Blocked Outside Main'
      })
      .expect(403);

    if (!mainShopId) {
      return;
    }

    const createdRes = await (await api())
      .post('/api/suppliers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        code: `SUPM-${Date.now()}`,
        name: 'Main Store Supplier'
      })
      .expect(201);

    expect(createdRes.body.id).toBeTruthy();
  });

  it('Create sale and verify inventory reduced', async () => {
    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const before = stockBeforeRes.body.find((row: any) => row.partId === partId);
    const beforeQty = before.quantity;

    await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paidTotal: 18,
        items: [
          {
            partId,
            quantity: 1
          }
        ]
      })
      .expect(201);

    const stockAfterRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const after = stockAfterRes.body.find((row: any) => row.partId === partId);
    expect(after.quantity).toBe(beforeQty - 1);
  });

  it('Split mixed sales posting between parts revenue and workshop labour', async () => {
    const saleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paymentMethod: 'CASH',
        paidTotal: 35,
        items: [
          {
            partId,
            quantity: 1,
            unitPrice: 20
          },
          {
            description: 'WHEEL ALIGNMENT LABOUR',
            quantity: 1,
            unitPrice: 15
          }
        ]
      })
      .expect(201);

    const financeTransactionsRes = await (await api())
      .get('/api/finance/transactions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const saleTransactions = financeTransactionsRes.body.filter((row: any) => row.sourceRefId === saleRes.body.id);
    const partsRevenueTxn = saleTransactions.find(
      (row: any) => row.accountHead?.code === 'SALES' && row.direction === 'CREDIT'
    );
    const labourRevenueTxn = saleTransactions.find(
      (row: any) => row.accountHead?.code === 'WORKSHOP_LABOUR' && row.direction === 'CREDIT'
    );

    expect(partsRevenueTxn).toBeTruthy();
    expect(labourRevenueTxn).toBeTruthy();
    expect(Number(partsRevenueTxn.amount)).toBeCloseTo(20, 2);
    expect(Number(labourRevenueTxn.amount)).toBeCloseTo(15, 2);
  });

  it('Syncs confirmed sales to FBR POS and prints the FBR invoice block when configured', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          success: true,
          invoiceNumber: 'FBRPOS-INV-0001-ABCD',
          qrPayload: 'FBRPOS-INV-0001-ABCD'
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json'
          }
        }
      )
    );

    vi.stubGlobal('fetch', fetchMock);

    await (await api())
      .post('/api/integrations/configs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        provider: 'FBR_POS',
        storeName: 'MAIN STORE FBR BRIDGE',
        baseUrl: 'http://fbr-bridge.local',
        accessToken: 'bridge-token',
        settings: {
          sellerRegistrationNo: 'SRN-001',
          softwareRegistrationNo: 'SW-001',
          outletId: 'POS-1',
          invoicePath: '/invoice'
        }
      })
      .expect(201);

    const saleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paidTotal: 18,
        items: [
          {
            partId,
            quantity: 1
          }
        ]
      })
      .expect(201);

    expect(saleRes.body.fbrPosStatus).toBe('SYNCED');
    expect(saleRes.body.fbrPosInvoiceNo).toBe('FBRPOS-INV-0001-ABCD');
    expect(fetchMock).toHaveBeenCalled();

    const printRes = await (await api())
      .get(`/api/sales/${saleRes.body.id}/print`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(String(printRes.text)).toContain('FBR POS VERIFIED');
    expect(String(printRes.text)).toContain('FBRPOS-INV-0001-ABCD');
  });

  it('Surfaces FBR fiscalization health with recent invoice status summary', async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/health')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            'content-type': 'application/json'
          }
        });
      }

      return new Response(
        JSON.stringify({
          success: true,
          invoiceNumber: 'FBRPOS-INV-HEALTH-0001',
          qrPayload: 'FBRPOS-INV-HEALTH-0001'
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json'
          }
        }
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    await (await api())
      .post('/api/integrations/configs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        provider: 'FBR_POS',
        storeName: 'MAIN STORE FBR HEALTH',
        baseUrl: 'http://fbr-bridge.local',
        accessToken: 'bridge-token',
        settings: {
          outletId: 'POS-1',
          invoicePath: '/invoice',
          testPath: '/health'
        }
      })
      .expect(201);

    await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paidTotal: 18,
        items: [
          {
            partId,
            quantity: 1
          }
        ]
      })
      .expect(201);

    const healthRes = await (await api())
      .get('/api/integrations/fbr-health')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(healthRes.body.configured).toBe(true);
    expect(healthRes.body.connection?.ok).toBe(true);
    expect(healthRes.body.summary?.synced).toBeGreaterThanOrEqual(1);
    expect(healthRes.body.config?.storeName).toContain('FBR HEALTH');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('Skips FBR POS sync for labour-only invoices and marks them as not required', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await (await api())
      .post('/api/integrations/configs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        provider: 'FBR_POS',
        storeName: 'MAIN STORE FBR BRIDGE',
        baseUrl: 'http://fbr-bridge.local',
        accessToken: 'bridge-token',
        settings: {
          sellerRegistrationNo: 'SRN-001',
          softwareRegistrationNo: 'SW-001',
          outletId: 'POS-1',
          invoicePath: '/invoice'
        }
      })
      .expect(201);

    const saleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paidTotal: 500,
        items: [
          {
            description: 'LABOUR CHARGES',
            quantity: 1,
            unitPrice: 500
          }
        ]
      })
      .expect(201);

    expect(saleRes.body.fbrPosStatus).toBe('NOT_REQUIRED');
    expect(fetchMock).not.toHaveBeenCalled();

    const printRes = await (await api())
      .get(`/api/sales/${saleRes.body.id}/print`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(String(printRes.text)).not.toContain('FBR POS VERIFIED');
  });

  it('Manage Main Store draft demand flow and only reduce stock on final confirm', async () => {
    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${salesUserToken}`)
      .expect(200);
    const before = stockBeforeRes.body.find((row: any) => row.partId === secondPartId);
    const beforeQty = Number(before.quantity);

    const createdDraftRes = await (await api())
      .post('/api/sales/drafts')
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({
        shopId,
        customerId
      })
      .expect(201);

    expect(createdDraftRes.body.status).toBe('DRAFT');
    expect(createdDraftRes.body.invoiceNo).toContain('DMD-');
    expect(createdDraftRes.body.draftStage).toBe('DEMAND');

    const draftId = createdDraftRes.body.id as string;

    const addedLineRes = await (await api())
      .post(`/api/sales/drafts/${draftId}/items`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({
        partId: secondPartId,
        quantity: 2
      })
      .expect(201);

    expect(addedLineRes.body.items).toHaveLength(1);

    const duplicateAddRes = await (await api())
      .post(`/api/sales/drafts/${draftId}/items`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({
        partId: secondPartId,
        quantity: 1
      })
      .expect(409);
    expect(String(duplicateAddRes.body.message)).toContain('already exists');

    const arrangingRes = await (await api())
      .post(`/api/sales/drafts/${draftId}/stage`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({ stage: 'ARRANGING' })
      .expect(200);
    expect(arrangingRes.body.draftStage).toBe('ARRANGING');

    const readyRes = await (await api())
      .post(`/api/sales/drafts/${draftId}/stage`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({ stage: 'READY' })
      .expect(200);
    expect(readyRes.body.draftStage).toBe('READY');

    const stockDuringDraftRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${salesUserToken}`)
      .expect(200);
    const duringDraft = stockDuringDraftRes.body.find((row: any) => row.partId === secondPartId);
    expect(Number(duringDraft.quantity)).toBe(beforeQty);

    const confirmedRes = await (await api())
      .post(`/api/sales/drafts/${draftId}/confirm`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({
        customerId,
        paidTotal: Number(addedLineRes.body.netTotal)
      })
      .expect(200);

    expect(confirmedRes.body.status).toBe('CONFIRMED');
    expect(confirmedRes.body.invoiceNo).toContain('INV-');

    const stockAfterConfirmRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${salesUserToken}`)
      .expect(200);
    const after = stockAfterConfirmRes.body.find((row: any) => row.partId === secondPartId);
    expect(Number(after.quantity)).toBe(beforeQty - 2);

    const remainingDraftsRes = await (await api())
      .get('/api/sales/drafts')
      .query({ shopId })
      .set('Authorization', `Bearer ${salesUserToken}`)
      .expect(200);
    expect(remainingDraftsRes.body.some((row: any) => row.id === draftId)).toBe(false);
  });

  it('Search and print old invoices data, and allow admin-only return with stock rollback', async () => {
    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const stockBefore = stockBeforeRes.body.find((row: any) => row.partId === partId);
    const beforeQty = Number(stockBefore.quantity);

    const createdSaleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        items: [
          {
            partId,
            quantity: 1
          }
        ]
      })
      .expect(201);

    const saleId = createdSaleRes.body.id as string;
    const invoiceNo = createdSaleRes.body.invoiceNo as string;
    expect(invoiceNo).toContain('INV-');

    const searchByInvoiceRes = await (await api())
      .get('/api/sales')
      .query({ shopId, invoiceNo })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(searchByInvoiceRes.body.some((row: any) => row.id === saleId)).toBe(true);

    const searchByJobOrInvoiceRes = await (await api())
      .get('/api/sales')
      .query({ shopId, q: invoiceNo })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(searchByJobOrInvoiceRes.body.some((row: any) => row.id === saleId)).toBe(true);

    const nonAdminReturnRes = await (await api())
      .post(`/api/sales/${saleId}/return`)
      .set('Authorization', `Bearer ${salesUserToken}`)
      .send({
        reason: 'Wrong invoice test by sales user',
        items: [{ saleItemId: createdSaleRes.body.items[0].id, quantity: 1 }]
      })
      .expect(201);
    expect(nonAdminReturnRes.body.request?.requestNo).toBeTruthy();

    const returnedRes = await (await api())
      .post(`/api/sales/return-requests/${nonAdminReturnRes.body.request.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        reviewNotes: 'Approved in integration test'
      })
      .expect(200);
    expect(returnedRes.body.sale.status).toBe('CANCELLED');

    const cancelledSearchRes = await (await api())
      .get('/api/sales')
      .query({ shopId, status: 'CANCELLED', invoiceNo })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(cancelledSearchRes.body.some((row: any) => row.id === saleId)).toBe(true);

    const stockAfterReturnRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const stockAfterReturn = stockAfterReturnRes.body.find((row: any) => row.partId === partId);
    expect(Number(stockAfterReturn.quantity)).toBe(beforeQty);

    const inventoryTxnRes = await (await api())
      .get('/api/inventory/transactions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const returnTxn = inventoryTxnRes.body.find(
      (row: any) => row.referenceId === saleId && row.txnType === 'RETURN_IN'
    );
    expect(returnTxn).toBeTruthy();
  });

  it('Create purchase and verify inventory increased', async () => {
    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const before = stockBeforeRes.body.find((row: any) => row.partId === partId);
    const beforeQty = before.quantity;

    const orderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 3, unitCost: 10 }]
      })
      .expect(201);

    const itemId = orderRes.body.items[0].id;

    await (await api())
      .post(`/api/purchases/orders/${orderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    const payablesRes = await (await api())
      .get('/api/finance/payables')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const createdPayable = payablesRes.body.find((row: any) => row.id === orderRes.body.id);
    expect(createdPayable).toBeTruthy();
    expect(Number(createdPayable.paidAmount)).toBeCloseTo(0, 2);
    expect(Number(createdPayable.payableAmount)).toBeCloseTo(30, 2);

    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    expect(cashAdminHead).toBeTruthy();

    await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 50,
        notes: 'Integration test treasury funding'
      })
      .expect(201);

    await (await api())
      .post('/api/finance/purchase-payments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        purchaseOrderId: orderRes.body.id,
        payerAccountCode: 'CASH_ADMIN',
        amount: 5
      })
      .expect(201);

    const financeTransactionsRes = await (await api())
      .get('/api/finance/transactions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const linkedOrderTransactions = financeTransactionsRes.body.filter((row: any) => row.sourceRefId === orderRes.body.id);
    expect(linkedOrderTransactions.length).toBeGreaterThanOrEqual(2);
    expect(linkedOrderTransactions.some((row: any) => row.direction === 'CREDIT')).toBe(true);
    expect(linkedOrderTransactions.some((row: any) => row.direction === 'DEBIT')).toBe(true);
    expect(
      linkedOrderTransactions.some(
        (row: any) => row.createdBy?.username === 'admin' || row.createdBy?.fullName
      )
    ).toBe(true);

    const payablesAfterPaymentRes = await (await api())
      .get('/api/finance/payables')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const payableAfterPayment = payablesAfterPaymentRes.body.find((row: any) => row.id === orderRes.body.id);
    expect(payableAfterPayment).toBeTruthy();
    expect(Number(payableAfterPayment.paidAmount)).toBeCloseTo(5, 2);
    expect(Number(payableAfterPayment.payableAmount)).toBeCloseTo(25, 2);

    const vendorPositionBeforeReceiveRes = await (await api())
      .get('/api/finance/vendor-positions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const vendorRowBeforeReceive = vendorPositionBeforeReceiveRes.body.rows.find((row: any) => row.id === orderRes.body.id);
    expect(vendorRowBeforeReceive).toBeTruthy();
    expect(vendorRowBeforeReceive.isAhl).toBe(true);
    expect(Number(vendorRowBeforeReceive.orderedQty)).toBe(3);
    expect(Number(vendorRowBeforeReceive.receivedQty)).toBe(0);
    expect(Number(vendorRowBeforeReceive.pendingQty)).toBe(3);
    expect(String(vendorRowBeforeReceive.receiveStatus)).toBe('NOT_RECEIVED');

    const receiveRes = await (await api())
      .post(`/api/purchases/orders/${orderRes.body.id}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        doNo: `DO-${Date.now()}`,
        notes: 'Integration receiving note',
        receivedItems: [{ itemId, receivedQty: 3 }]
      })
      .expect(200);

    const stockAfterRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const after = stockAfterRes.body.find((row: any) => row.partId === partId);
    expect(after.quantity).toBe(beforeQty + 3);

    const vendorPositionAfterReceiveRes = await (await api())
      .get('/api/finance/vendor-positions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const vendorRowAfterReceive = vendorPositionAfterReceiveRes.body.rows.find((row: any) => row.id === orderRes.body.id);
    expect(vendorRowAfterReceive).toBeTruthy();
    expect(Number(vendorRowAfterReceive.receivedQty)).toBe(3);
    expect(Number(vendorRowAfterReceive.pendingQty)).toBe(0);
    expect(String(vendorRowAfterReceive.receiveStatus)).toBe('RECEIVED');
    expect(Number(vendorPositionAfterReceiveRes.body.summary.paidAmount)).toBeGreaterThanOrEqual(5);
    expect(Number(vendorPositionAfterReceiveRes.body.summary.pendingReceiptOrders)).toBeGreaterThanOrEqual(0);

    const deliveryId = receiveRes.body.deliveries?.[0]?.id;
    expect(deliveryId).toBeTruthy();

    const financeTransactionsAfterReceiveRes = await (await api())
      .get('/api/finance/transactions')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const receiveTransactions = financeTransactionsAfterReceiveRes.body.filter((row: any) => row.sourceRefId === deliveryId);
    const inventoryAssetCodes = new Set(['PARTS_STOCK', 'TYRES_STOCK', 'TUBES_STOCK', 'OIL_STOCK']);
    const expenseCapitalizationCodes = new Set(['PURCHASE', 'WORKSHOP_CONSUMABLES']);
    expect(
      receiveTransactions.some(
        (row: any) => inventoryAssetCodes.has(row.accountHead?.code) && row.direction === 'DEBIT'
      )
    ).toBe(true);
    expect(
      receiveTransactions.some(
        (row: any) => expenseCapitalizationCodes.has(row.accountHead?.code) && row.direction === 'CREDIT'
      )
    ).toBe(true);
  });

  it('Allows supplier payment voucher cancellation review through the specific supplier-payment approval queue', async () => {
    const accountsRole = await prisma.role.findUnique({
      where: { name: 'Accounts User' },
      select: { id: true }
    });
    expect(accountsRole?.id).toBeTruthy();

    const approverUsername = `supvc${Date.now().toString().slice(-6)}`;
    const approverPassword = 'Pass@12345';

    await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: approverUsername,
        fullName: 'SUPPLIER VOUCHER APPROVER',
        password: approverPassword,
        roleIds: [accountsRole!.id],
        shopIds: [shopId],
        approvalAccessCustom: ['voucher-cancellation-supplier-payment']
      })
      .expect(201);

    const approverLoginRes = await (await api())
      .post('/api/auth/login')
      .send({ username: approverUsername, password: approverPassword })
      .expect(200);
    const approverToken = approverLoginRes.body.token as string;

    const orderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 20 }]
      })
      .expect(201);

    await (await api())
      .post(`/api/purchases/orders/${orderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-SP-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    expect(cashAdminHead?.id).toBeTruthy();

    await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 100,
        notes: 'Supplier voucher approval test funding'
      })
      .expect(201);

    const paymentRes = await (await api())
      .post('/api/finance/purchase-payments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        purchaseOrderId: orderRes.body.id,
        payerAccountCode: 'CASH_ADMIN',
        amount: 10
      })
      .expect(201);

    const cancellationRequestRes = await (await api())
      .post('/api/finance/voucher-cancellation-requests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        voucherType: 'SUPPLIER_PAYMENT',
        voucherId: paymentRes.body.id,
        reason: 'Need to reverse supplier payment test voucher'
      })
      .expect(201);

    const reviewRes = await (await api())
      .post(`/api/finance/voucher-cancellation-requests/${cancellationRequestRes.body.id}/review`)
      .set('Authorization', `Bearer ${approverToken}`)
      .send({
        decision: 'APPROVE',
        reviewNotes: 'Approved with supplier payment queue'
      })
      .expect(200);

    expect(reviewRes.body.status).toBe('APPROVED');
    expect(reviewRes.body.reviewedBy?.username).toBe(approverUsername);
  });

  it('Blocks reviewing your own voucher cancellation request', async () => {
    const orderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 22 }]
      })
      .expect(201);

    await (await api())
      .post(`/api/purchases/orders/${orderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-SRV-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    expect(cashAdminHead?.id).toBeTruthy();

    await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 100,
        notes: 'Self-review block test funding'
      })
      .expect(201);

    const paymentRes = await (await api())
      .post('/api/finance/purchase-payments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        purchaseOrderId: orderRes.body.id,
        payerAccountCode: 'CASH_ADMIN',
        amount: 12
      })
      .expect(201);

    const cancellationRequestRes = await (await api())
      .post('/api/finance/voucher-cancellation-requests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        voucherType: 'SUPPLIER_PAYMENT',
        voucherId: paymentRes.body.id,
        reason: 'Self-review should be blocked'
      })
      .expect(201);

    await (await api())
      .post(`/api/finance/voucher-cancellation-requests/${cancellationRequestRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        reviewNotes: 'Attempting self approval'
      })
      .expect(409);
  });

  it('Writes grouped balanced postings for core finance cash workflows', async () => {
    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    const expenseHead = accountHeadsRes.body.find((row: any) => row.code === 'EXPENSE');
    expect(cashAdminHead?.id).toBeTruthy();
    expect(expenseHead?.id).toBeTruthy();

    const treasuryReceiveRes = await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 200,
        notes: 'Balanced posting treasury funding test'
      })
      .expect(201);

    const treasuryPosting = await expectPostingGroupBalancedBySource({
      source: 'TREASURY',
      sourceRefId: treasuryReceiveRes.body.id
    });
    expect(treasuryPosting.rows.length).toBe(2);

    await prisma.manualVoucherModuleSequence.upsert({
      where: {
        shopId_moduleKey: {
          shopId,
          moduleKey: 'customer_credit_sale'
        }
      },
      update: {
        initialized: true,
        nextBookNo: 1,
        nextPageNo: 1
      },
      create: {
        shopId,
        moduleKey: 'customer_credit_sale',
        initialized: true,
        nextBookNo: 1,
        nextPageNo: 1
      }
    });

    await prisma.manualVoucherModuleSequence.upsert({
      where: {
        shopId_moduleKey: {
          shopId,
          moduleKey: 'customer_receipt'
        }
      },
      update: {
        initialized: true,
        nextBookNo: 1,
        nextPageNo: 1
      },
      create: {
        shopId,
        moduleKey: 'customer_receipt',
        initialized: true,
        nextBookNo: 1,
        nextPageNo: 1
      }
    });

    const creditSaleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paymentMethod: 'CASH',
        paidTotal: 0,
        items: [{ description: 'BALANCED CUSTOMER PAYMENT TEST', quantity: 1, unitPrice: 40 }]
      })
      .expect(201);

    const customerReceiptSequence = await prisma.manualVoucherModuleSequence.findUnique({
      where: {
        shopId_moduleKey: {
          shopId,
          moduleKey: 'customer_receipt'
        }
      }
    });
    expect(customerReceiptSequence?.nextBookNo).toBeTruthy();
    expect(customerReceiptSequence?.nextPageNo).toBeTruthy();

    const customerPaymentPostRes = await (await api())
      .post('/api/finance/sale-payments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        saleId: creditSaleRes.body.id,
        paymentMethod: 'CASH',
        manualBookNo: customerReceiptSequence!.nextBookNo,
        manualPageNo: customerReceiptSequence!.nextPageNo,
        amount: 10
      })
      .expect(201);

    const customerPaymentPosting = await expectPostingGroupBalancedBySource({
      source: 'SALE',
      sourceRefId: customerPaymentPostRes.body.id
    });
    expect(customerPaymentPosting.rows.length).toBe(2);

    const advanceReceiptSequence = await prisma.manualVoucherModuleSequence.findUnique({
      where: {
        shopId_moduleKey: {
          shopId,
          moduleKey: 'customer_receipt'
        }
      }
    });
    expect(advanceReceiptSequence?.nextBookNo).toBeTruthy();
    expect(advanceReceiptSequence?.nextPageNo).toBeTruthy();

    const advanceRes = await (await api())
      .post('/api/finance/customer-advances')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paymentMethod: 'CASH',
        manualBookNo: advanceReceiptSequence!.nextBookNo,
        manualPageNo: advanceReceiptSequence!.nextPageNo,
        amount: 15,
        notes: 'Balanced advance test'
      })
      .expect(201);

    const advancePosting = await expectPostingGroupBalancedBySource({
      source: 'CUSTOMER_ADVANCE',
      sourceRefId: advanceRes.body.id
    });
    expect(advancePosting.rows.length).toBe(2);

    const expenseRes = await (await api())
      .post('/api/finance/expenses')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        accountHeadId: expenseHead.id,
        paidByAccountHeadId: cashAdminHead.id,
        amount: 12,
        description: 'BALANCED EXPENSE TEST'
      })
      .expect(201);

    const expensePosting = await expectPostingGroupBalancedBySource({
      source: 'EXPENSE',
      sourceRefId: expenseRes.body.id
    });
    expect(expensePosting.rows.length).toBe(2);

    const purchaseOrderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 15 }]
      })
      .expect(201);

    await (await api())
      .post(`/api/purchases/orders/${purchaseOrderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-BAL-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    const supplierPaymentRes = await (await api())
      .post('/api/finance/purchase-payments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        purchaseOrderId: purchaseOrderRes.body.id,
        payerAccountCode: 'CASH_ADMIN',
        amount: 10
      })
      .expect(201);

    const supplierPaymentPosting = await expectPostingGroupBalancedByTransactionId(supplierPaymentRes.body.id);
    expect(supplierPaymentPosting.rows.length).toBe(2);
  });

  it('Blocks approving your own daily closing', async () => {
    const dailyClosingPayloadRes = await (await api())
      .get('/api/finance/daily-closing')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const saveRes = await (await api())
      .post('/api/finance/daily-closing')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        openingAmount: Number(dailyClosingPayloadRes.body.openingAmount ?? 0),
        transferToMMM: 0,
        transferToMHM: 0,
        transferToCashAdmin: 0,
        dependencyAcknowledged: true
      })
      .expect(201);

    const savedId = saveRes.body.savedEntry?.id;
    expect(savedId).toBeTruthy();

    await (await api())
      .post(`/api/finance/daily-closing/${savedId}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        decision: 'APPROVE',
        reviewNotes: 'Attempting self approval'
      })
      .expect(409);
  });

  it('Blocks locked-month operational postings across sales, purchases, inventory, and reversals', async () => {
    const currentMonth = new Date();
    const currentPeriodMonth = new Date(
      Date.UTC(currentMonth.getUTCFullYear(), currentMonth.getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const saleBeforeLockRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        paymentMethod: 'CASH',
        items: [{ partId, quantity: 1, unitPrice: 25 }]
      })
      .expect(201);

    const saleItemId = saleBeforeLockRes.body.items.find((item: any) => item.partId === partId)?.id;
    expect(saleItemId).toBeTruthy();

    const orderBeforeLockRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 10 }]
      })
      .expect(201);

    const purchaseItemId = orderBeforeLockRes.body.items[0]?.id;
    expect(purchaseItemId).toBeTruthy();

    await (await api())
      .post(`/api/purchases/orders/${orderBeforeLockRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-LOCK-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    const adjustmentRequestRes = await (await api())
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        partId,
        quantity: 1,
        adjustmentType: 'IN',
        notes: 'LOCK TEST ADJUSTMENT'
      })
      .expect(201);

    await prisma.financialPeriodLock.upsert({
      where: {
        shopId_periodMonth: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      },
      update: {
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'INTEGRATION PERIOD LOCK PHASE 2'
      },
      create: {
        shopId,
        periodMonth: currentPeriodMonth,
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'INTEGRATION PERIOD LOCK PHASE 2'
      }
    });

    try {
      const lockedSaleCreateRes = await (await api())
        .post('/api/sales')
        .set('Authorization', `Bearer ${token}`)
        .send({
          shopId,
          customerId,
          paymentMethod: 'CASH',
          items: [{ partId, quantity: 1, unitPrice: 25 }]
        })
        .expect(409);

      expect(String(lockedSaleCreateRes.body.message)).toContain('locked');

      const lockedSubmitRes = await (await api())
        .post('/api/purchases/orders')
        .set('Authorization', `Bearer ${token}`)
        .send({
          shopId,
          supplierId,
          items: [{ partId, quantity: 1, unitCost: 10 }]
        })
        .expect(201);

      const lockedSubmitAttemptRes = await (await api())
        .post(`/api/purchases/orders/${lockedSubmitRes.body.id}/submit`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          ahlOrderNo: `AHL-LOCK-SUBMIT-${Date.now()}`,
          paymentMethod: 'BANK_TRANSFER'
        })
        .expect(409);

      expect(String(lockedSubmitAttemptRes.body.message)).toContain('locked');

      const lockedReceiveRes = await (await api())
        .post(`/api/purchases/orders/${orderBeforeLockRes.body.id}/receive`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          doNo: `DO-LOCK-${Date.now()}`,
          notes: 'LOCK TEST RECEIVE',
          receivedItems: [{ itemId: purchaseItemId, receivedQty: 1 }]
        })
        .expect(409);

      expect(String(lockedReceiveRes.body.message)).toContain('locked');

      const lockedAdjustmentReviewRes = await (await api())
        .patch(`/api/inventory/adjustment-requests/${adjustmentRequestRes.body.id}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({ decision: 'APPROVE' })
        .expect(409);

      expect(String(lockedAdjustmentReviewRes.body.message)).toContain('locked');

      const saleReturnRequestRes = await (await api())
        .post(`/api/sales/${saleBeforeLockRes.body.id}/return`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          reason: 'LOCK TEST RETURN',
          items: [{ saleItemId, quantity: 1 }]
        })
        .expect(201);

      const lockedSaleReturnReviewRes = await (await api())
        .post(`/api/sales/return-requests/${saleReturnRequestRes.body.request.id}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          decision: 'APPROVE'
        })
        .expect(409);

      expect(String(lockedSaleReturnReviewRes.body.message)).toContain('locked');

      const purchaseCancelRequestRes = await (await api())
        .post(`/api/purchases/orders/${orderBeforeLockRes.body.id}/cancel-request`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          reason: 'LOCK TEST CANCELLATION'
        })
        .expect(201);

      const lockedPurchaseCancelReviewRes = await (await api())
        .post(`/api/purchases/cancel-requests/${purchaseCancelRequestRes.body.request.id}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          decision: 'APPROVE'
        })
        .expect(409);

      expect(String(lockedPurchaseCancelReviewRes.body.message)).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      });
    }
  });

  it('Blocks service billing when the job belongs to a locked financial period', async () => {
    const realNow = new Date();
    const previousMonthNow = new Date(
      Date.UTC(realNow.getUTCFullYear(), realNow.getUTCMonth() - 1, 15, 10, 0, 0, 0)
    );
    const previousPeriodMonth = new Date(
      Date.UTC(previousMonthNow.getUTCFullYear(), previousMonthNow.getUTCMonth(), 1, 0, 0, 0, 0)
    );
    let lockedJobId = '';

    try {
      await ensureTodayAttendanceSubmitted(serviceShopId);

      const localCustomerId = await createServiceTestCustomer(`Locked Month Service ${Date.now()}`);
      const localPlatformId = await getAvailableServicePlatformId();

      const bookingRes = await (await api())
        .post('/api/services/bookings')
        .set('Authorization', `Bearer ${token}`)
        .send({
          shopId: serviceShopId,
          customerId: localCustomerId,
          serviceTypeId,
          vehicleModel: serviceIssueVehicleModel,
          vehicleChassisNo: `LOCK-CHS-${Date.now()}`,
          vehicleEngineNo: `LOCK-ENG-${Date.now()}`,
          vehiclePurchaseDate: new Date().toISOString(),
          preferredDate: new Date().toISOString(),
          source: 'ONLINE'
        })
        .expect(201);

      const jobCardRes = await (await api())
        .post(`/api/services/bookings/${bookingRes.body.id}/generate-job-card`)
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(201);

      lockedJobId = jobCardRes.body.id as string;

      await (await api())
        .patch(`/api/services/jobs/${lockedJobId}/assign-platform`)
        .set('Authorization', `Bearer ${token}`)
        .send({ platformId: localPlatformId })
        .expect(200);

      await (await api())
        .post(`/api/services/jobs/${lockedJobId}/labor`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          description: 'Locked month labor',
          quantity: 1,
          unitPrice: 35
        })
        .expect(201);

      await (await api())
        .post(`/api/services/jobs/${lockedJobId}/transfer-inspection`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      await (await api())
        .post(`/api/services/jobs/${lockedJobId}/complete-inspection`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      await prisma.serviceJob.update({
        where: { id: lockedJobId },
        data: {
          openedAt: previousMonthNow
        }
      });

      await prisma.financialPeriodLock.upsert({
        where: {
          shopId_periodMonth: {
            shopId: serviceShopId,
            periodMonth: previousPeriodMonth
          }
        },
        update: {
          status: 'LOCKED',
          lockedAt: new Date(),
          lockedReason: 'LOCKED PRIOR SERVICE MONTH'
        },
        create: {
          shopId: serviceShopId,
          periodMonth: previousPeriodMonth,
          status: 'LOCKED',
          lockedAt: new Date(),
          lockedReason: 'LOCKED PRIOR SERVICE MONTH'
        }
      });

      const lockedBillingRes = await (await api())
        .post(`/api/services/jobs/${lockedJobId}/generate-invoice`)
        .set('Authorization', `Bearer ${token}`)
        .send({ paymentMethod: 'CASH' })
        .expect(409);

      expect(String(lockedBillingRes.body.message)).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId: serviceShopId,
          periodMonth: previousPeriodMonth
        }
      });

      if (lockedJobId) {
        const existingJob = await prisma.serviceJob.findUnique({
          where: { id: lockedJobId },
          select: { saleId: true }
        });

        if (existingJob && !existingJob.saleId) {
          await (await api())
            .post(`/api/services/jobs/${lockedJobId}/generate-invoice`)
            .set('Authorization', `Bearer ${token}`)
            .send({ paymentMethod: 'CASH' })
            .expect(201);
        }
      }
    }
  });

  it('Blocks transfer dispatch when the supplier shop financial period is locked', async () => {
    if (!otherShopId) {
      throw new Error('Second shop is required for transfer workflow test');
    }
    if (!otherShopPartId) {
      throw new Error('Matching supplier-shop part is required for transfer workflow test');
    }

    const currentPeriodMonth = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 0, 0, 0, 0)
    );

    await prisma.financialPeriodLock.upsert({
      where: {
        shopId_periodMonth: {
          shopId: otherShopId,
          periodMonth: currentPeriodMonth
        }
      },
      update: {
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER DISPATCH'
      },
      create: {
        shopId: otherShopId,
        periodMonth: currentPeriodMonth,
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER DISPATCH'
      }
    });

    try {
      const requestRes = await (await api())
        .post('/api/transfers/requests')
        .set('Authorization', `Bearer ${token}`)
        .send({
          fromShopId: shopId,
          toShopId: otherShopId,
          items: [{ partId: otherShopPartId, quantityRequested: 1 }]
        })
        .expect(201);

      await (await api())
        .patch(`/api/transfers/requests/${requestRes.body.id}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          decision: 'APPROVE',
          items: [{ partId: otherShopPartId, quantityApproved: 1 }]
        })
        .expect(200);

      const dispatchRes = await (await api())
        .post(`/api/transfers/requests/${requestRes.body.id}/dispatch`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          items: [{ partId: otherShopPartId, quantityDispatched: 1 }]
        })
        .expect(409);

      expect(String(dispatchRes.body.message ?? '')).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId: otherShopId,
          periodMonth: currentPeriodMonth
        }
      });
    }
  });

  it('Blocks transfer receive and return verification when the related financial period is locked', async () => {
    if (!otherShopId) {
      throw new Error('Second shop is required for transfer workflow test');
    }
    if (!otherShopPartId) {
      throw new Error('Matching supplier-shop part is required for transfer workflow test');
    }

    const currentPeriodMonth = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 0, 0, 0, 0)
    );

    const requestRes = await (await api())
      .post('/api/transfers/requests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fromShopId: shopId,
        toShopId: otherShopId,
        items: [{ partId: otherShopPartId, quantityRequested: 1 }]
      })
      .expect(201);

    await (await api())
      .patch(`/api/transfers/requests/${requestRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        items: [{ partId: otherShopPartId, quantityApproved: 1 }]
      })
      .expect(200);

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/dispatch`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityDispatched: 1 }]
      })
      .expect(200);

    await prisma.financialPeriodLock.upsert({
      where: {
        shopId_periodMonth: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      },
      update: {
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER RECEIVE'
      },
      create: {
        shopId,
        periodMonth: currentPeriodMonth,
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER RECEIVE'
      }
    });

    try {
      const receiveLockedRes = await (await api())
        .post(`/api/transfers/requests/${requestRes.body.id}/receive`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          items: [{ partId: otherShopPartId, quantityReceived: 1 }]
        })
        .expect(409);

      expect(String(receiveLockedRes.body.message ?? '')).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      });
    }

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityReceived: 0, quantityReturned: 1 }]
      })
      .expect(200);

    await prisma.financialPeriodLock.upsert({
      where: {
        shopId_periodMonth: {
          shopId: otherShopId,
          periodMonth: currentPeriodMonth
        }
      },
      update: {
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER VERIFY RETURN'
      },
      create: {
        shopId: otherShopId,
        periodMonth: currentPeriodMonth,
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK TRANSFER VERIFY RETURN'
      }
    });

    try {
      const verifyLockedRes = await (await api())
        .post(`/api/transfers/requests/${requestRes.body.id}/verify-return`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          items: [{ partId: otherShopPartId, quantityReturned: 1 }]
        })
        .expect(409);

      expect(String(verifyLockedRes.body.message ?? '')).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId: otherShopId,
          periodMonth: currentPeriodMonth
        }
      });
    }
  });

  it('Blocks bulk inventory import approval when the financial period is locked', async () => {
    const currentPeriodMonth = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1, 0, 0, 0, 0)
    );
    let importRequestId = '';

    const partsRes = await (await api())
      .get('/api/inventory/parts')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const targetPart = partsRes.body.find((row: any) => row.id === partId) ?? partsRes.body[0];
    expect(targetPart).toBeTruthy();

    const nextStock = Number(targetPart.inventoryStocks?.[0]?.quantity ?? targetPart.stockQuantity ?? 0) + 1;
    const csvHeader =
      'part_code,part_name,purchase_price,sale_price,reorder_level,warranty_applicable,warranty_months,is_online,stock_quantity,description';
    const csvRow = [
      targetPart.code,
      targetPart.name,
      Number(targetPart.purchasePrice ?? 0).toFixed(2),
      Number(targetPart.salePrice ?? 0).toFixed(2),
      Number(targetPart.reorderLevel ?? 0),
      targetPart.warrantyApplicable ? 'true' : 'false',
      Number(targetPart.warrantyMonths ?? 0),
      targetPart.isOnline ? 'true' : 'false',
      nextStock,
      targetPart.description ?? ''
    ].join(',');

    const importRes = await (await api())
      .post('/api/inventory/parts/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        csvContent: `${csvHeader}\n${csvRow}\n`
      })
      .expect(201);

    importRequestId = importRes.body.id as string;

    await prisma.financialPeriodLock.upsert({
      where: {
        shopId_periodMonth: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      },
      update: {
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK BULK IMPORT APPROVAL'
      },
      create: {
        shopId,
        periodMonth: currentPeriodMonth,
        status: 'LOCKED',
        lockedAt: new Date(),
        lockedReason: 'LOCK BULK IMPORT APPROVAL'
      }
    });

    try {
      const reviewRes = await (await api())
        .patch(`/api/inventory/bulk-import-requests/${importRequestId}/review`)
        .set('Authorization', `Bearer ${token}`)
        .send({ decision: 'APPROVE', reviewNotes: 'Lock test review' })
        .expect(409);

      expect(String(reviewRes.body.message ?? '')).toContain('locked');
    } finally {
      await prisma.financialPeriodLock.deleteMany({
        where: {
          shopId,
          periodMonth: currentPeriodMonth
        }
      });

      if (importRequestId) {
        await (await api())
          .patch(`/api/inventory/bulk-import-requests/${importRequestId}/review`)
          .set('Authorization', `Bearer ${token}`)
          .send({ decision: 'REJECT', reviewNotes: 'Cleanup after lock test' })
          .expect(200);
      }
    }
  });

  it('Allow draft purchase orders to add, edit, and remove lines before submission', async () => {
    const createRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 10 }]
      })
      .expect(201);

    expect(createRes.body.status).toBe('DRAFT');
    expect(createRes.body.items).toHaveLength(1);
    expect(Number(createRes.body.totalAmount)).toBeCloseTo(20, 2);

    const createdOrderId = createRes.body.id as string;
    const firstItemId = createRes.body.items[0].id as string;

    const addLineRes = await (await api())
      .post(`/api/purchases/orders/${createdOrderId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: secondPartId,
        quantity: 3,
        unitCost: 25
      })
      .expect(201);

    expect(addLineRes.body.items).toHaveLength(2);
    expect(Number(addLineRes.body.totalAmount)).toBeCloseTo(95, 2);

    const addedItem = addLineRes.body.items.find((item: any) => item.partId === secondPartId);
    expect(addedItem).toBeTruthy();

    const updateFirstLineRes = await (await api())
      .patch(`/api/purchases/orders/${createdOrderId}/items/${firstItemId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        quantity: 5,
        unitCost: 12
      })
      .expect(200);

    expect(updateFirstLineRes.body.items.some((item: any) => item.partId === partId)).toBe(true);
    expect(Number(updateFirstLineRes.body.totalAmount)).toBeCloseTo(135, 2);

    const updatedSecondItem = updateFirstLineRes.body.items.find((item: any) => item.partId === secondPartId);
    expect(updatedSecondItem).toBeTruthy();

    const removeLineRes = await (await api())
      .delete(`/api/purchases/orders/${createdOrderId}/items/${updatedSecondItem.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(removeLineRes.body.items).toHaveLength(1);
    expect(removeLineRes.body.items[0].partId).toBe(partId);
    expect(Number(removeLineRes.body.totalAmount)).toBeCloseTo(60, 2);
    expect(Number(removeLineRes.body.orderedQty)).toBe(5);
    expect(Number(removeLineRes.body.pendingQty)).toBe(5);

    await (await api())
      .post(`/api/purchases/orders/${createdOrderId}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-DRAFT-${Date.now()}`,
        paymentMethod: 'CASH'
      })
      .expect(200);

    await (await api())
      .post(`/api/purchases/orders/${createdOrderId}/items`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: secondPartId,
        quantity: 1,
        unitCost: 15
      })
      .expect(400);
  });

  it('Show existing open purchase orders for the same part before adding another draft line', async () => {
    const createRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 10 }]
      })
      .expect(201);

    const overlapRes = await (await api())
      .get('/api/purchases/orders/part-overlaps')
      .query({ shopId, partId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(overlapRes.body.part.id).toBe(partId);
    expect(Array.isArray(overlapRes.body.rows)).toBe(true);
    expect(overlapRes.body.rows.some((row: any) => row.orderNo === createRes.body.orderNo)).toBe(true);

    const excludeRes = await (await api())
      .get('/api/purchases/orders/part-overlaps')
      .query({ shopId, partId, excludeOrderId: createRes.body.id })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(excludeRes.body.rows.some((row: any) => row.orderNo === createRes.body.orderNo)).toBe(false);
  });

  it('Warn Main Store before wholesale sale cuts below platform demand reserve but still allows override', async () => {
    const partsRes = await (await api())
      .get('/api/inventory/parts')
      .query({ shopId: mainShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const targetPart =
      partsRes.body.find((row: any) => Number(row.stockQuantity ?? 0) >= 2) ??
      partsRes.body.find((row: any) => Number(row.stockQuantity ?? 0) >= 1);

    expect(targetPart?.id).toBeTruthy();

    const stockBefore = Number(targetPart.stockQuantity ?? 0);
    const demandSeedQty = 1;
    const warningQty = Math.max(1, stockBefore - demandSeedQty);

    await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        invoiceType: 'QUICK',
        pricingMode: 'RETAIL',
        paidTotal: Number(targetPart.salePrice ?? 0) * demandSeedQty,
        items: [{ partId: targetPart.id, quantity: demandSeedQty }]
      })
      .expect(201);

    const warningRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        invoiceType: 'QUICK',
        pricingMode: 'WHOLESALE',
        paidTotal: Number(targetPart.wholesalePrice ?? targetPart.salePrice ?? 0) * warningQty,
        items: [{ partId: targetPart.id, quantity: warningQty }]
      })
      .expect(428);

    expect(String(warningRes.body.message ?? warningRes.body.error ?? '')).toContain('Main Store wholesale caution');

    await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        invoiceType: 'QUICK',
        pricingMode: 'WHOLESALE',
        paidTotal: Number(targetPart.wholesalePrice ?? targetPart.salePrice ?? 0) * warningQty,
        wholesaleDemandOverride: true,
        items: [{ partId: targetPart.id, quantity: warningQty }]
      })
      .expect(201);
  });

  it('Expose monthly wholesale reserve rows for Main Store sales', async () => {
    const reserveRes = await (await api())
      .get('/api/sales/wholesale-demand-reserve')
      .query({ shopId: mainShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(reserveRes.body.rows)).toBe(true);
    expect(reserveRes.body.rows.some((row: any) => typeof row.partId === 'string')).toBe(true);
  });

  it('Bulk inventory CSV update changes name/prices/stock and blocks duplicate codes', async () => {
    const exportRes = await (await api())
      .get('/api/inventory/parts/export')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(String(exportRes.text).toLowerCase()).toContain('part_code');

    const partsRes = await (await api())
      .get('/api/inventory/parts')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const targetPart = partsRes.body.find((row: any) => row.id === partId) ?? partsRes.body[0];
    expect(targetPart).toBeTruthy();

    const previousName = targetPart.name as string;
    const previousPurchase = Number(targetPart.purchasePrice);
    const previousSale = Number(targetPart.salePrice);
    const previousReorder = Number(targetPart.reorderLevel ?? 0);
    const previousStock = Number(targetPart.inventoryStocks?.[0]?.quantity ?? 0);

    const changedName = `${previousName} BULK`;
    const changedPurchase = previousPurchase + 1;
    const changedSale = previousSale + 2;
    const changedReorder = previousReorder + 1;
    const changedStock = previousStock + 2;

    const csvHeader =
      'part_code,part_name,purchase_price,sale_price,reorder_level,warranty_applicable,warranty_months,is_online,stock_quantity,description';
    const csvRow = [
      targetPart.code,
      changedName,
      changedPurchase.toFixed(2),
      changedSale.toFixed(2),
      changedReorder,
      targetPart.warrantyApplicable ? 'true' : 'false',
      targetPart.warrantyMonths,
      targetPart.isOnline ? 'true' : 'false',
      changedStock,
      ''
    ].join(',');

    const importRes = await (await api())
      .post('/api/inventory/parts/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        csvContent: `${csvHeader}\n${csvRow}\n`
      })
      .expect(201);

    const reviewedImportRes = await (await api())
      .patch(`/api/inventory/bulk-import-requests/${importRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({ decision: 'APPROVE', reviewNotes: 'Integration approval' })
      .expect(200);

    expect(Number(reviewedImportRes.body.requestedPartUpdates ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(reviewedImportRes.body.requestedStockUpdates ?? 0)).toBeGreaterThanOrEqual(1);

    const verifyPartsRes = await (await api())
      .get('/api/inventory/parts')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const updatedPart = verifyPartsRes.body.find((row: any) => row.id === targetPart.id);

    expect(updatedPart.name).toBe(changedName);
    expect(Number(updatedPart.purchasePrice)).toBeCloseTo(changedPurchase, 2);
    expect(Number(updatedPart.salePrice)).toBeCloseTo(changedSale, 2);
    expect(Number(updatedPart.reorderLevel)).toBe(changedReorder);
    expect(Number(updatedPart.inventoryStocks?.[0]?.quantity ?? 0)).toBe(changedStock);

    const duplicateUploadCsv = `${csvHeader}\n${targetPart.code},${changedName}\n${targetPart.code},${changedName}\n`;
    await (await api())
      .post('/api/inventory/parts/import')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        csvContent: duplicateUploadCsv
      })
      .expect(400);
  });

  it('Require admin approval before stock adjustment changes inventory', async () => {
    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const before = stockBeforeRes.body.find((row: any) => row.partId === partId);
    const beforeQty = Number(before.quantity);

    const createdRequestRes = await (await api())
      .post('/api/inventory/adjustments')
      .set('Authorization', `Bearer ${inventoryUserToken}`)
      .send({
        shopId,
        partId,
        quantity: 2,
        adjustmentType: 'IN',
        notes: 'Integration approval request'
      })
      .expect(201);

    expect(createdRequestRes.body.requestNo).toContain('SAR-');
    expect(createdRequestRes.body.status).toBe('REQUESTED');

    const stockAfterRequestRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const afterRequest = stockAfterRequestRes.body.find((row: any) => row.partId === partId);
    expect(Number(afterRequest.quantity)).toBe(beforeQty);

    const reviewedRequestRes = await (await api())
      .patch(`/api/inventory/adjustment-requests/${createdRequestRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        reviewNotes: 'Approved in integration'
      })
      .expect(200);

    expect(reviewedRequestRes.body.status).toBe('APPROVED');

    const stockAfterApprovalRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const afterApproval = stockAfterApprovalRes.body.find((row: any) => row.partId === partId);
    expect(Number(afterApproval.quantity)).toBe(beforeQty + 2);

    const financials = await prisma.financialTransaction.findMany({
      where: {
        shopId,
        source: 'OTHER',
        sourceRefId: createdRequestRes.body.id
      },
      include: {
        accountHead: true
      }
    });

    expect(financials.some((entry) => entry.accountHead.code === 'TREASURY_ADJUSTMENT')).toBe(true);
    expect(
      financials.some((entry) =>
        ['PARTS_STOCK', 'TYRES_STOCK', 'TUBES_STOCK', 'OIL_STOCK'].includes(entry.accountHead.code)
      )
    ).toBe(true);
  });

  it('Provision 4-level automotive chart of accounts for finance', async () => {
    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId: mainShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const salesHead = accountHeadsRes.body.find((row: any) => row.code === 'SALES');
    const labourRevenueHead = accountHeadsRes.body.find((row: any) => row.code === 'WORKSHOP_LABOUR');
    const cashHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH');
    const partsInventoryHead = accountHeadsRes.body.find((row: any) => row.code === 'PARTS_STOCK');
    const workshopConsumablesHead = accountHeadsRes.body.find((row: any) => row.code === 'WORKSHOP_CONSUMABLES');

    expect(salesHead).toBeTruthy();
    expect(labourRevenueHead).toBeTruthy();
    expect(cashHead).toBeTruthy();
    expect(partsInventoryHead).toBeTruthy();
    expect(workshopConsumablesHead).toBeTruthy();

    expect(salesHead.hierarchy?.level).toBe(4);
    expect(salesHead.hierarchy?.level1?.code).toBe('INC');
    expect(salesHead.hierarchy?.level2?.code).toBe('INC_OPS');
    expect(salesHead.hierarchy?.level3?.code).toBe('INC_SALES');

    expect(cashHead.hierarchy?.level).toBe(4);
    expect(cashHead.hierarchy?.level1?.code).toBe('AST');
    expect(cashHead.hierarchy?.level2?.code).toBe('AST_CUR');
    expect(cashHead.hierarchy?.level3?.code).toBe('AST_TRE');

    expect(labourRevenueHead.hierarchy?.level1?.code).toBe('INC');
    expect(labourRevenueHead.hierarchy?.level2?.code).toBe('INC_OPS');
    expect(labourRevenueHead.hierarchy?.level3?.code).toBe('INC_SALES');

    expect(workshopConsumablesHead.hierarchy?.level1?.code).toBe('EXP');
    expect(workshopConsumablesHead.hierarchy?.level2?.code).toBe('EXP_DIRECT');
    expect(workshopConsumablesHead.hierarchy?.level3?.code).toBe('EXP_CONS');
  });

  it('Allow Receive Into Treasury only for System Admin', async () => {
    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    expect(cashAdminHead).toBeTruthy();

    await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 25,
        notes: 'Should be blocked for accounts user'
      })
      .expect(403);

    const receiveRes = await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 25,
        notes: 'System admin treasury receive'
      })
      .expect(201);

    expect(receiveRes.body.movementNo).toContain('TMV-');
  });

  it('Lock finance posting by month and only allow System Admin to reopen it', async () => {
    const now = new Date();
    const periodMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const accountHeadsRes = await (await api())
      .get('/api/finance/account-heads')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const cashAdminHead = accountHeadsRes.body.find((row: any) => row.code === 'CASH_ADMIN');
    expect(cashAdminHead).toBeTruthy();

    await (await api())
      .post('/api/finance/period-locks/lock')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        periodMonth,
        reason: 'MONTH CLOSE TEST'
      })
      .expect(200);

    const blockedMovementRes = await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 15,
        notes: 'Should be blocked by month close'
      })
      .expect(409);

    expect(String(blockedMovementRes.body.message)).toContain('locked');

    await (await api())
      .post('/api/finance/period-locks/reopen')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        shopId,
        periodMonth,
        reason: 'NON ADMIN SHOULD NOT REOPEN'
      })
      .expect(403);

    await (await api())
      .post('/api/finance/period-locks/reopen')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        periodMonth,
        reason: 'MONTH REOPEN TEST'
      })
      .expect(200);

    const reopenedMovementRes = await (await api())
      .post('/api/finance/treasury-movements')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        movementType: 'RECEIVE',
        toAccountHeadId: cashAdminHead.id,
        amount: 15,
        notes: 'Should work after reopen'
      })
      .expect(201);

    expect(reopenedMovementRes.body.movementNo).toContain('TMV-');
  });

  it('Blocks submitting draft purchase orders that belong to a locked month', async () => {
    const previousMonthStart = dayjs().subtract(1, 'month').startOf('month');
    const previousPeriodMonth = previousMonthStart.format('YYYY-MM');

    const draftOrderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        supplierId,
        items: [{ partId, quantity: 2, unitCost: 25 }]
      })
      .expect(201);

    await prisma.purchaseOrder.update({
      where: { id: draftOrderRes.body.id },
      data: {
        orderDate: previousMonthStart.add(5, 'day').toDate()
      }
    });

    await (await api())
      .post('/api/finance/period-locks/lock')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        periodMonth: previousPeriodMonth,
        reason: 'LOCK PRIOR-MONTH PURCHASE SUBMIT TEST'
      })
      .expect(200);

    const blockedSubmitRes = await (await api())
      .post(`/api/purchases/orders/${draftOrderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-LOCK-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(409);

    expect(String(blockedSubmitRes.body.message)).toContain('locked');

    await (await api())
      .post('/api/finance/period-locks/reopen')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        periodMonth: previousPeriodMonth,
        reason: 'REOPEN PRIOR-MONTH PURCHASE SUBMIT TEST'
      })
      .expect(200);

    await (await api())
      .post(`/api/purchases/orders/${draftOrderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-LOCK-${Date.now()}-OK`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);
  });

  it('Blocks service platform workflow until today attendance is opened and submitted', async () => {
    const attendanceDate = new Date();
    attendanceDate.setHours(0, 0, 0, 0);

    await prisma.attendanceDayControl.deleteMany({
      where: {
        shopId: serviceShopId,
        attendanceDate
      }
    });

    const localServiceCustomerId = await createServiceTestCustomer('Service Attendance Gate');
    const localServicePlatformId = await getAvailableServicePlatformId();

    const bookingRes = await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: localServiceCustomerId,
        serviceTypeId,
        vehicleModel: serviceIssueVehicleModel,
        preferredDate: new Date().toISOString(),
        source: 'MANUAL'
      })
      .expect(201);

    const jobCardRes = await (await api())
      .post(`/api/services/bookings/${bookingRes.body.id}/generate-job-card`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(201);

    const blockedRes = await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/assign-platform`)
      .set('Authorization', `Bearer ${token}`)
      .send({ platformId: localServicePlatformId })
      .expect(409);

    expect(String(blockedRes.body.message)).toContain('Attendance');

    await ensureTodayAttendanceSubmitted(serviceShopId);

    await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/assign-platform`)
      .set('Authorization', `Bearer ${token}`)
      .send({ platformId: localServicePlatformId })
      .expect(200);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/transfer-inspection`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });

  it('Create service booking, move to inspection, bill, and free platform', async () => {
    await ensureTodayAttendanceSubmitted(serviceShopId);

    const localServiceCustomerId = await createServiceTestCustomer('Service Billing Flow');
    const localServicePlatformId = await getAvailableServicePlatformId();
    const vehicleChassisNo = `CHS-${Date.now()}`;
    const vehicleEngineNo = `ENG-${Date.now()}`;
    const vehiclePurchaseDate = new Date().toISOString();
    const servicePartsBeforeRes = await (await api())
      .get('/api/inventory/parts')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const servicePartBefore =
      servicePartsBeforeRes.body.find((part: any) => part.id === servicePartId) ??
      servicePartsBeforeRes.body[0];
    const firstIssueUnitPrice = Number(servicePartBefore.salePrice ?? 0);
    const secondIssueUnitPrice = firstIssueUnitPrice + 7;

    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const stockBefore = stockBeforeRes.body.find((row: any) => row.partId === servicePartId);
    const stockBeforeQty = Number(stockBefore?.quantity ?? 0);

    const bookingRes = await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: localServiceCustomerId,
        serviceTypeId,
        vehicleModel: serviceIssueVehicleModel,
        vehicleChassisNo,
        vehicleEngineNo,
        vehiclePurchaseDate,
        preferredDate: new Date().toISOString(),
        source: 'ONLINE'
      })
      .expect(201);

    const jobCardRes = await (await api())
      .post(`/api/services/bookings/${bookingRes.body.id}/generate-job-card`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(201);

    expect(jobCardRes.body.id).toBeTruthy();
    expect(jobCardRes.body.status).toBe('OPEN');

    const startedRes = await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/assign-platform`)
      .set('Authorization', `Bearer ${token}`)
      .send({ platformId: localServicePlatformId })
      .expect(200);

    expect(startedRes.body.status).toBe('IN_PROGRESS');
    expect(startedRes.body.platformId).toBe(localServicePlatformId);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/labor`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Inspection flow labor',
        quantity: 1,
        unitPrice: 35
      })
      .expect(201);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: servicePartId,
        quantity: 1,
        warrantySelected: true,
        warrantyProvider: serviceShopCode || 'GHS'
      })
      .expect(201);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: servicePartId,
        quantity: 1
      })
      .expect(409);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: servicePartId,
        quantity: 1,
        unitPrice: secondIssueUnitPrice,
        allowMerge: true
      })
      .expect(201);

    const jobsAfterMergeRes = await (await api())
      .get('/api/services/jobs')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const mergedJob = jobsAfterMergeRes.body.find((job: any) => job.id === jobCardRes.body.id);
    const mergedPartEntry = mergedJob.items.find(
      (item: any) => item.itemType === 'PART' && item.partId === servicePartId
    );
    const laborEntry = mergedJob.items.find((item: any) => item.itemType === 'LABOR');

    expect(mergedPartEntry).toBeTruthy();
    expect(Number(mergedPartEntry.quantity)).toBe(2);
    expect(Number(mergedPartEntry.unitPrice)).toBe(0);
    expect(Number(mergedPartEntry.lineTotal)).toBe(0);
    expect(laborEntry).toBeTruthy();

    await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/items/${mergedPartEntry.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        quantity: 1,
        reason: 'Quantity correction after inspection',
        partsApprovalConfirmed: true
      })
      .expect(200);

    await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/items/${laborEntry.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Inspection flow labor revised',
        quantity: 2,
        unitPrice: 40
      })
      .expect(200);

    await (await api())
      .delete(`/api/services/jobs/${jobCardRes.body.id}/items/${laborEntry.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const stockAfterEditRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const stockAfterEdit = stockAfterEditRes.body.find((row: any) => row.partId === servicePartId);
    expect(Number(stockAfterEdit?.quantity ?? 0)).toBe(stockBeforeQty);

    const inspectionRes = await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/transfer-inspection`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(inspectionRes.body.status).toBe('INSPECTION');
    expect(inspectionRes.body.platformId).toBeNull();

    const readyForBillingRes = await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/complete-inspection`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(readyForBillingRes.body.status).toBe('WAITING_BILL');

    const waitingBillJobsRes = await (await api())
      .get('/api/services/jobs')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const waitingBillJob = waitingBillJobsRes.body.find((job: any) => job.id === jobCardRes.body.id);
    const waitingBillPartEntry = waitingBillJob.items.find(
      (item: any) => item.itemType === 'PART' && item.partId === servicePartId
    );
    expect(waitingBillPartEntry).toBeTruthy();

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/items/${waitingBillPartEntry.id}/give`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const closingDependencyBeforeBillingRes = await (await api())
      .get('/api/finance/daily-closing')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(closingDependencyBeforeBillingRes.body.dependencyCheck).toBeTruthy();
    expect(
      closingDependencyBeforeBillingRes.body.dependencyCheck.items.some((item: any) => item.key === 'UNBILLED_SERVICE_JOBS')
    ).toBe(true);
    expect(
      closingDependencyBeforeBillingRes.body.dependencyCheck.items.some((item: any) => item.key === 'GIVEN_NOT_BILLED_PARTS')
    ).toBe(true);
    expect(
      closingDependencyBeforeBillingRes.body.dependencyCheck.items
        .find((item: any) => item.key === 'UNBILLED_SERVICE_JOBS')
        ?.refs?.includes(jobCardRes.body.jobNo)
    ).toBe(true);
    expect(
      closingDependencyBeforeBillingRes.body.dependencyCheck.items
        .find((item: any) => item.key === 'GIVEN_NOT_BILLED_PARTS')
        ?.refs?.includes(jobCardRes.body.jobNo)
    ).toBe(true);

    await (await api())
      .post('/api/finance/daily-closing')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        openingAmount: Number(closingDependencyBeforeBillingRes.body.openingAmount ?? 0),
        transferToMMM: 0,
        transferToMHM: 0,
        transferToCashAdmin: 0,
        dependencyAcknowledged: false
      })
      .expect(400);

    const platformsAfterTransfer = await (await api())
      .get('/api/services/platforms')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const releasedPlatform = platformsAfterTransfer.body.find((platform: any) => platform.id === localServicePlatformId);
    expect(releasedPlatform?.status).toBe('AVAILABLE');

    const billedRes = await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/generate-invoice`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(billedRes.body.id).toBeTruthy();
    expect(billedRes.body.invoiceNo).toContain('INV-');
    const billedWarrantyLine = billedRes.body.items.find((item: any) => item.partId === servicePartId);
    expect(billedWarrantyLine).toBeTruthy();
    expect(Number(billedWarrantyLine.unitPrice)).toBe(0);
    expect(Number(billedWarrantyLine.lineTotal)).toBe(0);

    const closingDependencyAfterBillingRes = await (await api())
      .get('/api/finance/daily-closing')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(
      closingDependencyAfterBillingRes.body.dependencyCheck.items
        .find((item: any) => item.key === 'UNBILLED_SERVICE_JOBS')
        ?.refs?.includes(jobCardRes.body.jobNo) ?? false
    ).toBe(false);
    expect(
      closingDependencyAfterBillingRes.body.dependencyCheck.items
        .find((item: any) => item.key === 'GIVEN_NOT_BILLED_PARTS')
        ?.refs?.includes(jobCardRes.body.jobNo) ?? false
    ).toBe(false);

    const stockAfterBillingRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const stockAfterBilling = stockAfterBillingRes.body.find((row: any) => row.partId === servicePartId);
    expect(Number(stockAfterBilling?.quantity ?? 0)).toBe(stockBeforeQty - 1);

    billedServiceJobId = jobCardRes.body.id;
  });

  it('Blocks duplicate service bookings when the same customer already has a live booking', async () => {
    const suffix = Date.now().toString().slice(-7);
    const phonePrefix = `03${suffix.slice(0, 2)}`;
    const customerRes = await (await api())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        code: `CUS-BK-${suffix}`,
        businessName: `Booking Guard ${suffix}`,
        fullName: `Booking Guard ${suffix}`,
        phone: `${phonePrefix}-${suffix.padStart(7, '0')}`,
        address: 'Service test customer',
        region: 'Service',
        salesManagerName: 'Desk'
      })
      .expect(201);

    await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: customerRes.body.id,
        serviceTypeId,
        vehicleRegistrationNo: `BK-${suffix}`,
        preferredDate: new Date().toISOString(),
        source: 'MANUAL'
      })
      .expect(201);

    const duplicateRes = await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: customerRes.body.id,
        serviceTypeId,
        vehicleRegistrationNo: `BK-${Number(suffix) + 1}`,
        preferredDate: new Date().toISOString(),
        source: 'MANUAL'
      })
      .expect(400);

    expect(String(duplicateRes.body.message ?? '')).toContain('already has booking');
  });

  it('Service warranty claim requires chassis/engine/purchase-date verification', async () => {
    expect(billedServiceJobId).toBeTruthy();

    const warrantiesRes = await (await api())
      .get('/api/warranties')
      .query({ shopId: serviceShopId, serviceJobId: billedServiceJobId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const serviceWarranty = warrantiesRes.body.find((row: any) => row.serviceJobId === billedServiceJobId);
    expect(serviceWarranty).toBeTruthy();

    await (await api())
      .post('/api/warranties/claims')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyId: serviceWarranty.id,
        ahlReferenceId: `AHL-MISS-${Date.now()}`,
        issueDescription: 'Missing verification should fail'
      })
      .expect(400);

    await (await api())
      .post('/api/warranties/claims')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyId: serviceWarranty.id,
        ahlReferenceId: `AHL-BAD-${Date.now()}`,
        issueDescription: 'Wrong engine number should fail',
        verifyVehicleChassisNo: serviceWarranty.vehicleChassisNo,
        verifyVehicleEngineNo: `${serviceWarranty.vehicleEngineNo}-X`,
        verifyVehiclePurchaseDate: serviceWarranty.vehiclePurchaseDate
      })
      .expect(400);

    const claimRes = await (await api())
      .post('/api/warranties/claims')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyId: serviceWarranty.id,
        ahlReferenceId: `AHL-GOOD-${Date.now()}`,
        issueDescription: 'Verified service warranty claim',
        verifyVehicleChassisNo: serviceWarranty.vehicleChassisNo,
        verifyVehicleEngineNo: serviceWarranty.vehicleEngineNo,
        verifyVehiclePurchaseDate: serviceWarranty.vehiclePurchaseDate
      })
      .expect(201);

    expect(claimRes.body.verificationPassed).toBe(true);
  });

  it('Service billing should not require verification when warranty is not selected on issued part', async () => {
    await ensureTodayAttendanceSubmitted(serviceShopId);

    const localServiceCustomerId = await createServiceTestCustomer('Service No Warranty Flow');
    const localServicePlatformId = await getAvailableServicePlatformId();
    const bookingRes = await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: localServiceCustomerId,
        serviceTypeId,
        vehicleModel: serviceIssueVehicleModel,
        preferredDate: new Date().toISOString(),
        source: 'MANUAL'
      })
      .expect(201);

    const jobCardRes = await (await api())
      .post(`/api/services/bookings/${bookingRes.body.id}/generate-job-card`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(201);

    await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/assign-platform`)
      .set('Authorization', `Bearer ${token}`)
      .send({ platformId: localServicePlatformId })
      .expect(200);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: servicePartId,
        quantity: 1,
        warrantySelected: false
      })
      .expect(201);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/transfer-inspection`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/complete-inspection`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const waitingBillJobsRes = await (await api())
      .get('/api/services/jobs')
      .query({ shopId: serviceShopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const waitingBillJob = waitingBillJobsRes.body.find((job: any) => job.id === jobCardRes.body.id);
    const waitingBillPartEntry = waitingBillJob.items.find(
      (item: any) => item.itemType === 'PART' && item.partId === servicePartId
    );
    expect(waitingBillPartEntry).toBeTruthy();

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/items/${waitingBillPartEntry.id}/give`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const billedRes = await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/generate-invoice`)
      .set('Authorization', `Bearer ${token}`)
      .send({ paymentMethod: 'CASH' })
      .expect(201);

    expect(billedRes.body.id).toBeTruthy();

    const warrantiesRes = await (await api())
      .get('/api/warranties')
      .query({ shopId: serviceShopId, serviceJobId: jobCardRes.body.id })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(warrantiesRes.body.length).toBe(0);
  });

  it('Blocks duplicate active service job cards for the same vehicle', async () => {
    const duplicateGuardCustomerId = await createServiceTestCustomer('Duplicate Job Guard');
    const suffix = Date.now().toString();
    const vehicleRegistrationNo = `TST-${suffix.slice(-4)}`;
    const vehicleChassisNo = `CHS-DUP-${suffix}`;
    const vehicleEngineNo = `ENG-DUP-${suffix}`;

    const firstJobRes = await (await api())
      .post('/api/services/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: duplicateGuardCustomerId,
        serviceTypeId,
        vehicleModel: serviceIssueVehicleModel,
        vehicleRegistrationNo,
        vehicleChassisNo,
        vehicleEngineNo
      })
      .expect(201);

    expect(firstJobRes.body.status).toBe('OPEN');

    const duplicateJobRes = await (await api())
      .post('/api/services/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId: duplicateGuardCustomerId,
        serviceTypeId,
        vehicleModel: serviceIssueVehicleModel,
        vehicleRegistrationNo,
        vehicleChassisNo,
        vehicleEngineNo
      })
      .expect(400);

    expect(String(duplicateJobRes.body.message)).toContain('already in queue');
    expect(String(duplicateJobRes.body.message)).toContain(firstJobRes.body.jobNo);
  });

  it('Register warranty and file claim', async () => {
    const warrantyRes = await (await api())
      .post('/api/warranties')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        partId,
        startDate: new Date().toISOString(),
        months: 6,
        notes: 'Integration warranty'
      })
      .expect(201);

    const claimRes = await (await api())
      .post('/api/warranties/claims')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyId: warrantyRes.body.id,
        ahlReferenceId: `AHL-${Date.now()}`,
        issueDescription: 'Integration claim issue details'
      })
      .expect(201);

    expect(claimRes.body.id).toBeTruthy();
  });

  it('Print warranty claim sheet as premium A4 document', async () => {
    const warrantyRes = await (await api())
      .post('/api/warranties')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId,
        partId,
        startDate: new Date().toISOString(),
        months: 6,
        notes: 'Warranty print test'
      })
      .expect(201);

    const claimRes = await (await api())
      .post('/api/warranties/claims')
      .set('Authorization', `Bearer ${token}`)
      .send({
        warrantyId: warrantyRes.body.id,
        ahlReferenceId: `AHL-PRINT-${Date.now()}`,
        issueDescription: 'Warranty print coverage check'
      })
      .expect(201);

    const printRes = await (await api())
      .get(`/api/warranties/claims/${claimRes.body.id}/print`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept', 'text/html')
      .expect(200);

    expect(printRes.headers['content-type']).toContain('text/html');
    expect(String(printRes.text)).toContain('Warranty Claim Sheet');
    expect(String(printRes.text)).toContain(claimRes.body.claimNo);
  });

  it('Generate payroll', async () => {
    const attendanceDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    await (await api())
      .post('/api/hr/attendance')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        employeeId,
        attendanceDate,
        status: 'PRESENT'
      })
      .expect(201);

    await ensureTodayAttendanceSubmitted(shopId);

    const payrollRes = await (await api())
      .post('/api/hr/payroll/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        payrollMonth: new Date().toISOString().slice(0, 7),
        allowances: 100,
        deductions: 20
      })
      .expect(201);

    expect(payrollRes.body.length).toBeGreaterThan(0);
    await clearTodayAttendanceControl(shopId);
  });

  it('Blocks payroll generation when attendance in the payroll month is still open', async () => {
    const adminUser = await prisma.user.findFirst({
      where: { username: 'admin' },
      select: { id: true }
    });

    expect(adminUser?.id).toBeTruthy();

    const today = dayjs().startOf('day').toDate();
    await clearTodayAttendanceControl(shopId);

    await prisma.attendanceDayControl.create({
      data: {
        shopId,
        attendanceDate: today,
        status: AttendanceDayControlStatus.OPEN,
        openedById: adminUser!.id,
        openedAt: new Date(),
        lastSavedById: adminUser!.id,
        lastSavedAt: new Date()
      }
    });

    const payrollBlockedRes = await (await api())
      .post('/api/hr/payroll/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        payrollMonth: new Date().toISOString().slice(0, 7),
        allowances: 0,
        deductions: 0
      })
      .expect(409);

    expect(String(payrollBlockedRes.body.message)).toContain('Attendance is still draft or reopened');

    await ensureTodayAttendanceSubmitted(shopId);
    await clearTodayAttendanceControl(shopId);
  });

  it('Requires a reason and writes an audit trail when reopening locked attendance', async () => {
    const adminUser = await prisma.user.findFirst({
      where: { username: 'admin' },
      select: { id: true, fullName: true }
    });
    const shop = await prisma.shop.findUnique({
      where: { id: shopId },
      select: { code: true }
    });

    expect(adminUser?.id).toBeTruthy();
    expect(shop?.code).toBeTruthy();

    const fixedNow = dayjs().startOf('day').hour(15).minute(0).second(0).millisecond(0);
    const cutoff = getAttendanceCutoffForShop(shop!.code);
    const reopenedAttendanceDate = fixedNow.startOf('day').toDate();
    const lateOpenedAt = fixedNow
      .startOf('day')
      .hour(cutoff.hour)
      .minute(cutoff.minute)
      .add(5, 'minute');

    await clearTodayAttendanceControl(shopId);
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow.toDate());

    try {
      const reopenLoginRes = await (await api())
        .post('/api/auth/login')
        .send({ username: 'admin', password: 'Pass@12345' })
        .expect(200);
      const reopenToken = String(reopenLoginRes.body.token);

      await prisma.attendanceDayControl.create({
        data: {
          shopId,
          attendanceDate: reopenedAttendanceDate,
          status: AttendanceDayControlStatus.SUBMITTED,
          openedById: adminUser!.id,
          openedAt: lateOpenedAt.toDate(),
          submittedById: adminUser!.id,
          submittedAt: lateOpenedAt.add(10, 'minute').toDate(),
          lastSavedById: adminUser!.id,
          lastSavedAt: lateOpenedAt.add(10, 'minute').toDate()
        }
      });

      await (await api())
        .post('/api/hr/attendance/open')
        .set('Authorization', `Bearer ${reopenToken}`)
        .send({
          shopId,
          attendanceDate: reopenedAttendanceDate.toISOString()
        })
        .expect(400);

      const reopenRes = await (await api())
        .post('/api/hr/attendance/open')
        .set('Authorization', `Bearer ${reopenToken}`)
        .send({
          shopId,
          attendanceDate: reopenedAttendanceDate.toISOString(),
          reopenReason: 'CORRECTION REQUIRED AFTER FINAL LOCK'
        })
        .expect(201);

      expect(reopenRes.body.lock?.submitted).toBe(false);
      expect(reopenRes.body.lock?.reopenedByName).toBeTruthy();
      expect(String(reopenRes.body.lock?.reopenReason)).toContain('CORRECTION REQUIRED');

      const auditLog = await prisma.auditLog.findFirst({
        where: {
          entity: 'AttendanceDayControl',
          action: 'REOPEN',
          entityId: reopenRes.body.control.id
        },
        orderBy: { createdAt: 'desc' }
      });

      expect(auditLog?.details).toBeTruthy();
      expect(JSON.stringify(auditLog?.details ?? {})).toContain('CORRECTION REQUIRED AFTER FINAL LOCK');
    } finally {
      vi.useRealTimers();
      await clearTodayAttendanceControl(shopId);
    }
  });

  it('Uses shop-configured operating rules for attendance gates', async () => {
    const targetShopId = mainShopId || shopId;
    const originalShop = await prisma.shop.findUnique({
      where: { id: targetShopId },
      select: {
        operatingOpenHour: true,
        operatingOpenMinute: true,
        operatingCloseHour: true,
        operatingCloseMinute: true,
        attendanceCutoffHour: true,
        attendanceCutoffMinute: true,
        lateAttendanceWindowMinutes: true,
        monthlySalesTarget: true,
        monthlyWorkshopTarget: true,
        monthlyPurchaseTarget: true
      }
    });

    expect(originalShop).toBeTruthy();

    const restorePayload = {
      operatingOpenHour: originalShop!.operatingOpenHour,
      operatingOpenMinute: originalShop!.operatingOpenMinute,
      operatingCloseHour: originalShop!.operatingCloseHour,
      operatingCloseMinute: originalShop!.operatingCloseMinute,
      attendanceCutoffHour: originalShop!.attendanceCutoffHour,
      attendanceCutoffMinute: originalShop!.attendanceCutoffMinute,
      lateAttendanceWindowMinutes: originalShop!.lateAttendanceWindowMinutes,
      monthlySalesTarget: Number(originalShop!.monthlySalesTarget ?? 0),
      monthlyWorkshopTarget: Number(originalShop!.monthlyWorkshopTarget ?? 0),
      monthlyPurchaseTarget: Number(originalShop!.monthlyPurchaseTarget ?? 0)
    };

    try {
      const updateRes = await (await api())
        .put(`/api/shops/${targetShopId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          operatingOpenHour: 8,
          operatingOpenMinute: 30,
          operatingCloseHour: 20,
          operatingCloseMinute: 30,
          attendanceCutoffHour: 9,
          attendanceCutoffMinute: 15,
          lateAttendanceWindowMinutes: 45,
          monthlySalesTarget: 310000,
          monthlyWorkshopTarget: 91000,
          monthlyPurchaseTarget: 205000
        })
        .expect(200);

      expect(updateRes.body.operatingOpenHour).toBe(8);
      expect(updateRes.body.operatingOpenMinute).toBe(30);
      expect(updateRes.body.operatingCloseHour).toBe(20);
      expect(updateRes.body.operatingCloseMinute).toBe(30);
      expect(updateRes.body.attendanceCutoffHour).toBe(9);
      expect(updateRes.body.attendanceCutoffMinute).toBe(15);
      expect(updateRes.body.lateAttendanceWindowMinutes).toBe(45);
      expect(Number(updateRes.body.monthlySalesTarget ?? 0)).toBe(310000);
      expect(Number(updateRes.body.monthlyWorkshopTarget ?? 0)).toBe(91000);
      expect(Number(updateRes.body.monthlyPurchaseTarget ?? 0)).toBe(205000);

      const from = dayjs().startOf('day').toISOString();
      const to = dayjs().startOf('day').add(1, 'day').toISOString();
      const attendanceRes = await (await api())
        .get('/api/hr/attendance')
        .query({ shopId: targetShopId, from, to })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(attendanceRes.body.lock?.openingTimeLabel).toBe('08:30 AM');
      expect(attendanceRes.body.lock?.closingTimeLabel).toBe('08:30 PM');
      expect(attendanceRes.body.lock?.cutoffLabel).toBe('09:15 AM');
      expect(attendanceRes.body.lock?.lateAttendanceWindowMinutes).toBe(45);

      const ownerDashboardRes = await (await api())
        .get('/api/dashboard/owner')
        .query({ shopIds: [targetShopId] })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const targetShopRow = ownerDashboardRes.body.shopRows.find((row: any) => row.shopId === targetShopId);
      expect(targetShopRow).toBeTruthy();
      expect(Number(targetShopRow.salesTargetValue ?? 0)).toBeGreaterThan(0);
      expect(Number(targetShopRow.workshopTargetValue ?? 0)).toBeGreaterThan(0);
      expect(Number(targetShopRow.purchaseTargetValue ?? 0)).toBeGreaterThan(0);
    } finally {
      await (await api())
        .put(`/api/shops/${targetShopId}`)
        .set('Authorization', `Bearer ${token}`)
        .send(restorePayload)
        .expect(200);
    }
  });

  it('Allow absent attendance on both working days and Friday', async () => {
    const thursdayDate = getPreviousWeekdayIso(4);
    const fridayDate = getPreviousWeekdayIso(5);

    await (await api())
      .post('/api/hr/attendance')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        employeeId,
        attendanceDate: thursdayDate,
        status: 'ABSENT'
      })
      .expect(201);

    await (await api())
      .post('/api/hr/attendance')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        employeeId,
        attendanceDate: fridayDate,
        status: 'ABSENT'
      })
      .expect(201);
  });

  it('Surfaces centralized audit timeline filters for settings model changes', async () => {
    const createdRes = await (await api())
      .post('/api/settings/ai-models')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `AUDIT MODEL ${Date.now()}`,
        provider: 'OPENAI',
        model: 'gpt-5.4-mini',
        isActive: true,
        isDefault: false
      })
      .expect(201);

    const logsRes = await (await api())
      .get('/api/settings/audit-logs')
      .query({
        module: 'Settings',
        entity: 'AiModelConfig',
        action: 'AI_MODEL_CREATED',
        limit: 20
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(logsRes.body.rows)).toBe(true);
    expect(logsRes.body.summary?.totalRows).toBeGreaterThan(0);

    const createdRow = logsRes.body.rows.find((row: any) => row.entityId === createdRes.body.id);
    expect(createdRow?.module).toBe('Settings');
    expect(createdRow?.action).toBe('AI_MODEL_CREATED');

    await (await api())
      .delete(`/api/settings/ai-models/${createdRes.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
  });

  it('Creates and surfaces platform backup snapshots for system admin', async () => {
    const backupDir = mkdtempSync(path.join(tmpdir(), 'bmp-platform-backup-'));
    process.env.PLATFORM_BACKUP_DIR = backupDir;

    try {
      const beforeRes = await (await api())
        .get('/api/settings/backup-status')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(beforeRes.body.backupDirectory).toBe(backupDir);
      expect(beforeRes.body.totalSnapshots).toBe(0);

      const createRes = await (await api())
        .post('/api/settings/backup-snapshots')
        .set('Authorization', `Bearer ${token}`)
        .send({
          note: 'Before restore rehearsal'
        })
        .expect(201);

      expect(createRes.body.note).toBe('Before restore rehearsal');
      expect(createRes.body.rowCount).toBeGreaterThan(0);
      expect(existsSync(createRes.body.filePath)).toBe(true);
      expect(existsSync(createRes.body.metaPath)).toBe(true);

      const afterRes = await (await api())
        .get('/api/settings/backup-status')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(afterRes.body.totalSnapshots).toBe(1);
      expect(afterRes.body.latestSnapshot?.id).toBe(createRes.body.id);

      const auditRes = await (await api())
        .get('/api/settings/audit-logs')
        .query({
          module: 'Settings',
          entity: 'PlatformBackupSnapshot',
          action: 'PLATFORM_BACKUP_CREATED',
          limit: 20
        })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      expect(auditRes.body.rows.some((row: any) => row.entityId === createRes.body.id)).toBe(true);
    } finally {
      delete process.env.PLATFORM_BACKUP_DIR;
      rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it('Allow attendance to be saved again before the active deadline window expires', async () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const attendanceRes = await (await api())
      .get('/api/hr/attendance')
      .query({
        shopId,
        from: today.toISOString(),
        to: tomorrow.toISOString()
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    if (attendanceRes.body.lock?.needsOpen) {
      await (await api())
        .post('/api/hr/attendance/open')
        .set('Authorization', `Bearer ${token}`)
        .send({
          shopId,
          attendanceDate: today.toISOString()
        })
        .expect(201);
    }

    const employeesRes = await (await api())
      .get('/api/hr/employees')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const activeEmployees = employeesRes.body.filter((employee: any) => employee.isActive !== false);
    expect(activeEmployees.length).toBeGreaterThan(0);

    const firstSave = await (await api())
      .post('/api/hr/attendance/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        attendanceDate: today.toISOString(),
        submit: false,
        rows: activeEmployees.map((employee: any) => ({
          employeeId: employee.id,
          status: 'PRESENT'
        }))
      })
      .expect(201);

    expect(firstSave.body.lock?.submitted).toBe(false);
    expect(firstSave.body.lock?.hasSavedDraft).toBe(true);
    expect(firstSave.body.lock?.readyForOperations).toBe(false);
    expect(firstSave.body.lock?.currentUserCanSubmit).toBe(true);
    expect(firstSave.body.lock?.currentUserCanSave).toBe(true);

    const updatedRows = activeEmployees.map((employee: any, index: number) => ({
      employeeId: employee.id,
      status: index === 0 ? 'HALF_DAY' : 'PRESENT'
    }));

    const secondSave = await (await api())
      .post('/api/hr/attendance/batch')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        attendanceDate: today.toISOString(),
        submit: true,
        rows: updatedRows
      })
      .expect(201);

    expect(secondSave.body.lock?.submitted).toBe(true);
    expect(secondSave.body.lock?.readyForOperations).toBe(true);
    expect(secondSave.body.lock?.currentUserCanSubmit).toBe(true);

    const verifyRes = await (await api())
      .get('/api/hr/attendance')
      .query({
        shopId,
        from: today.toISOString(),
        to: tomorrow.toISOString()
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const updatedRecord = verifyRes.body.records.find(
      (record: any) =>
        record.employeeId === activeEmployees[0].id &&
        String(record.attendanceDate).slice(0, 10) === today.toISOString().slice(0, 10)
    );
    expect(updatedRecord?.status).toBe('HALF_DAY');
  });

  it('Submit and approve leave application through HR flow', async () => {
    const leaveDate = getPreviousWeekdayIso(1);
    const leaveDay = leaveDate.slice(0, 10);
    const rangeStart = new Date(`${leaveDay}T00:00:00.000Z`);
    rangeStart.setUTCDate(rangeStart.getUTCDate() - 1);
    const rangeEnd = new Date(`${leaveDay}T23:59:59.999Z`);
    rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);

    const createdRes = await (await api())
      .post('/api/hr/leave-applications')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        employeeId,
        leaveDate,
        leaveType: 'SHORT_LEAVE',
        shortLeaveHours: 2,
        reason: 'Medical appointment'
      })
      .expect(201);

    expect(createdRes.body.status).toBe('PENDING');
    expect(createdRes.body.approverLane).toBeTruthy();

    const reviewedRes = await (await api())
      .patch(`/api/hr/leave-applications/${createdRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({ decision: 'APPROVE' })
      .expect(200);

    expect(reviewedRes.body.status).toBe('APPROVED');

    const attendanceRes = await (await api())
      .get('/api/hr/attendance')
      .query({ shopId, from: rangeStart.toISOString(), to: rangeEnd.toISOString() })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const matchingRow = attendanceRes.body.records.find(
      (row: any) => row.employee.id === employeeId && String(row.notes ?? '').includes('APPROVED LEAVE APPLICATION')
    );
    expect(matchingRow?.status).toBe('SHORT_LEAVE');
  });

  it('Inter-shop demand request, dispatch, receive and verify inventory movement', async () => {
    if (!otherShopId) {
      throw new Error('Second shop is required for transfer workflow test');
    }
    if (!otherShopPartId) {
      throw new Error('Matching supplier-shop part is required for transfer workflow test');
    }

    const stockBeforeRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const before = stockBeforeRes.body.find((row: any) => row.partId === partId);
    const beforeQty = before.quantity;

    const requestRes = await (await api())
      .post('/api/transfers/requests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fromShopId: shopId,
        toShopId: otherShopId,
        items: [{ partId: otherShopPartId, quantityRequested: 2 }]
      })
      .expect(201);

    await (await api())
      .patch(`/api/transfers/requests/${requestRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        items: [{ partId: otherShopPartId, quantityApproved: 2 }]
      })
      .expect(200);

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/dispatch`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityDispatched: 2 }]
      })
      .expect(200);

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityReceived: 2 }]
      })
      .expect(200);

    const stockAfterRes = await (await api())
      .get('/api/inventory/stocks')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const after = stockAfterRes.body.find((row: any) => row.partId === partId);
    expect(after.quantity).toBe(beforeQty + 2);
  });

  it('Blocks receiving or returning more transfer quantity after dispatched stock is fully closed', async () => {
    if (!otherShopId) {
      throw new Error('Second shop is required for transfer workflow test');
    }
    if (!otherShopPartId) {
      throw new Error('Matching supplier-shop part is required for transfer workflow test');
    }

    const requestRes = await (await api())
      .post('/api/transfers/requests')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fromShopId: shopId,
        toShopId: otherShopId,
        items: [{ partId: otherShopPartId, quantityRequested: 1 }]
      })
      .expect(201);

    await (await api())
      .patch(`/api/transfers/requests/${requestRes.body.id}/review`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        decision: 'APPROVE',
        items: [{ partId: otherShopPartId, quantityApproved: 1 }]
      })
      .expect(200);

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/dispatch`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityDispatched: 1 }]
      })
      .expect(200);

    await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId: otherShopPartId, quantityReceived: 1, quantityReturned: 0 }]
      })
      .expect(200);

    const overReceiveRes = await (await api())
      .post(`/api/transfers/requests/${requestRes.body.id}/receive`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ partId, quantityReceived: 0, quantityReturned: 1 }]
      })
      .expect(400);

    expect(overReceiveRes.body.message).toContain('Transfer must be dispatched before receiving');
  });

  it('Verify reports return data', async () => {
    const salesReport = await (await api())
      .get('/api/reports/sales')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const inventoryReport = await (await api())
      .get('/api/reports/inventory-stock')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const payrollReport = await (await api())
      .get('/api/reports/payroll')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const transferReport = await (await api())
      .get('/api/reports/inter-shop-transfers')
      .query({ shopId })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(salesReport.body.rows)).toBe(true);
    expect(Array.isArray(inventoryReport.body.rows)).toBe(true);
    expect(Array.isArray(payrollReport.body.rows)).toBe(true);
    expect(Array.isArray(transferReport.body.rows)).toBe(true);
  });

  it('Shows only assigned custom reports that still respect built-in hierarchy', async () => {
    const accountsUser = await prisma.user.findUnique({
      where: { username: accountsUsername },
      select: { id: true }
    });
    expect(accountsUser?.id).toBeTruthy();

    const allowedName = `Accounts Sales View ${Date.now()}`;
    const blockedName = `Accounts Hidden Inventory ${Date.now()}`;

    await (await api())
      .post('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: allowedName,
        baseReportKey: 'sales',
        columnKeys: ['invoiceNo', 'saleDate', 'customer', 'netTotal', 'paidTotal', 'dueTotal'],
        filterDefaults: { shopIds: [mainShopId] },
        exportFormats: ['csv', 'pdf', 'xlsx'],
        assignedUserIds: [accountsUser!.id],
        isActive: true
      })
      .expect(201);

    await (await api())
      .post('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: blockedName,
        baseReportKey: 'inventory-stock',
        columnKeys: ['part', 'quantity', 'reserved', 'reorderLevel'],
        filterDefaults: { shopIds: [mainShopId] },
        exportFormats: ['csv'],
        assignedUserIds: [accountsUser!.id],
        isActive: true
      })
      .expect(201);

    const visibleForAccountsRes = await (await api())
      .get('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .expect(200);

    expect(visibleForAccountsRes.body.some((row: any) => row.name === allowedName)).toBe(true);
    expect(visibleForAccountsRes.body.some((row: any) => row.name === blockedName)).toBe(false);

    const adminListRes = await (await api())
      .get('/api/reports/custom-definitions/admin')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const allowedRow = adminListRes.body.find((row: any) => row.name === allowedName);
    expect(allowedRow?.assignedUsers?.some((entry: any) => entry.id === accountsUser!.id)).toBe(true);
  });

  it('Creates scheduled custom report deliveries with saved sections and assigned recipients', async () => {
    const accountsUser = await prisma.user.findUnique({
      where: { username: accountsUsername },
      select: { id: true }
    });
    expect(accountsUser?.id).toBeTruthy();

    const reportName = `Accounts Scheduled Sales ${Date.now()}`;
    const definitionRes = await (await api())
      .post('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: reportName,
        description: 'Scheduled collection snapshot',
        baseReportKey: 'sales',
        columnKeys: ['invoiceNo', 'saleDate', 'netTotal', 'paidTotal', 'dueTotal', 'calc:paidPct'],
        sectionKeys: ['overview', 'filters', 'grandTotals'],
        filterDefaults: { shopIds: [mainShopId] },
        exportFormats: ['csv', 'pdf'],
        assignedUserIds: [accountsUser!.id],
        isActive: true
      })
      .expect(201);

    expect(definitionRes.body.sectionKeys).toEqual(['overview', 'filters', 'grandTotals']);

    const scheduleRes = await (await api())
      .post(`/api/reports/custom-definitions/${definitionRes.body.id}/schedules`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Morning Snapshot',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '09:15',
        timezone: 'Asia/Karachi',
        exportFormats: ['csv', 'pdf'],
        recipientUserIds: [accountsUser!.id],
        isActive: true
      })
      .expect(201);

    expect(scheduleRes.body.recipientUsers).toHaveLength(1);
    expect(scheduleRes.body.recipientUsers[0].id).toBe(accountsUser!.id);

    await (await api())
      .post(`/api/reports/custom-schedules/${scheduleRes.body.id}/deliver-now`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    const deliveriesRes = await (await api())
      .get('/api/reports/custom-deliveries')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .expect(200);

    const delivery = deliveriesRes.body.find((row: any) => row.reportName === reportName);
    expect(delivery).toBeTruthy();
    expect(delivery.sectionKeys).toEqual(['overview', 'filters', 'grandTotals']);
    expect(delivery.exportFormats).toEqual(['csv', 'pdf']);
    expect(delivery.columnKeys).toContain('calc:paidPct');
    expect(delivery.schedule?.name).toBe('Morning Snapshot');
    expect(delivery.resolvedFrom).toBeTruthy();
    expect(delivery.resolvedTo).toBeTruthy();

    await (await api())
      .post(`/api/reports/custom-deliveries/${delivery.id}/viewed`)
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .expect(200);

    await (await api())
      .post(`/api/reports/custom-deliveries/${delivery.id}/archive`)
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .expect(200);

    await (await api())
      .post(`/api/reports/custom-deliveries/${delivery.id}/restore`)
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .expect(200);
  });

  it('Restricts WhatsApp custom report delivery to profit reports and validated admin numbers', async () => {
    const adminUser = await prisma.user.findUnique({
      where: { username: 'admin' },
      select: { id: true }
    });
    const accountsUser = await prisma.user.findUnique({
      where: { username: accountsUsername },
      select: { id: true }
    });

    expect(adminUser?.id).toBeTruthy();
    expect(accountsUser?.id).toBeTruthy();

    const createdContactRes = await (await api())
      .post('/api/reports/custom-delivery-admin-contacts')
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'Mian Muhammad Mushtaq', phone: '03001234567' })
      .expect(201);

    expect(createdContactRes.body.normalizedPhone).toBe('923001234567');

    const lookupsRes = await (await api())
      .get('/api/reports/custom-definitions/lookups')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const adminContact = lookupsRes.body.adminContacts.find((row: any) => row.id === createdContactRes.body.id);
    expect(adminContact?.normalizedPhone).toBe('923001234567');
    expect(adminContact?.isActive).toBe(true);

    await (await api())
      .get('/api/reports/custom-delivery-config-status')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await (await api())
      .post('/api/reports/custom-delivery-whatsapp-test')
      .set('Authorization', `Bearer ${token}`)
      .send({ adminContactId: createdContactRes.body.id })
      .expect(400);

    const profitDefinitionRes = await (await api())
      .post('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `WhatsApp Profit ${Date.now()}`,
        baseReportKey: 'sales-profit',
        columnKeys: ['invoiceNo', 'saleDate', 'revenue', 'costOfGoodsSold', 'grossProfit', 'marginPct'],
        filterDefaults: { shopIds: [mainShopId] },
        exportFormats: ['csv', 'pdf'],
        assignedUserIds: [adminUser!.id, accountsUser!.id],
        isActive: true
      })
      .expect(201);

    const validWhatsappScheduleRes = await (await api())
      .post(`/api/reports/custom-definitions/${profitDefinitionRes.body.id}/schedules`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Profit WhatsApp Admin',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '09:30',
        timezone: 'Asia/Karachi',
        exportFormats: ['csv', 'pdf'],
        deliveryChannels: ['WHATSAPP'],
        recipientUserIds: [],
        recipientContactIds: [createdContactRes.body.id],
        isActive: true
      })
      .expect(201);

    expect(validWhatsappScheduleRes.body.deliveryChannels).toEqual(['WHATSAPP']);
    expect(validWhatsappScheduleRes.body.recipientUsers).toHaveLength(0);
    expect(validWhatsappScheduleRes.body.recipientAdminContacts).toHaveLength(1);
    expect(validWhatsappScheduleRes.body.recipientAdminContacts[0].id).toBe(createdContactRes.body.id);

    const nonProfitDefinitionRes = await (await api())
      .post('/api/reports/custom-definitions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `WhatsApp Sales ${Date.now()}`,
        baseReportKey: 'sales',
        columnKeys: ['invoiceNo', 'saleDate', 'netTotal', 'paidTotal', 'dueTotal'],
        filterDefaults: { shopIds: [mainShopId] },
        exportFormats: ['csv'],
        assignedUserIds: [adminUser!.id],
        isActive: true
      })
      .expect(201);

    await (await api())
      .post(`/api/reports/custom-definitions/${nonProfitDefinitionRes.body.id}/schedules`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Sales WhatsApp Admin',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '10:00',
        timezone: 'Asia/Karachi',
        exportFormats: ['csv'],
        deliveryChannels: ['WHATSAPP'],
        recipientUserIds: [],
        recipientContactIds: [createdContactRes.body.id],
        isActive: true
      })
      .expect(400);

    await (await api())
      .post(`/api/reports/custom-definitions/${profitDefinitionRes.body.id}/schedules`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Profit In-App Missing',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '10:10',
        timezone: 'Asia/Karachi',
        exportFormats: ['csv'],
        deliveryChannels: ['IN_APP'],
        recipientUserIds: [],
        recipientContactIds: [],
        isActive: true
      })
      .expect(400);

    await (await api())
      .post(`/api/reports/custom-definitions/${profitDefinitionRes.body.id}/schedules`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'Profit In-App Accounts',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '10:15',
        timezone: 'Asia/Karachi',
        exportFormats: ['csv'],
        deliveryChannels: ['IN_APP'],
        recipientUserIds: [accountsUser!.id],
        recipientContactIds: [],
        isActive: true
      })
      .expect(201);
  });

  it('Page ledger-style reports while keeping totals and running balances', async () => {
    const salesLedgerReport = await (await api())
      .get('/api/reports/sales-ledger')
      .query({ shopId, page: 1, pageSize: 25 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const cashLedgerReport = await (await api())
      .get('/api/reports/cash-ledger')
      .query({ shopId, page: 1, pageSize: 25 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(salesLedgerReport.body.page).toBe(1);
    expect(salesLedgerReport.body.pageSize).toBe(25);
    expect(typeof salesLedgerReport.body.totalRows).toBe('number');
    expect(salesLedgerReport.body.totalRows).toBeGreaterThanOrEqual(salesLedgerReport.body.rows.length);
    expect(Array.isArray(salesLedgerReport.body.rows)).toBe(true);
    if (salesLedgerReport.body.rows.length > 0) {
      expect(typeof salesLedgerReport.body.rows[0].runningDue).toBe('number');
    }

    expect(cashLedgerReport.body.page).toBe(1);
    expect(cashLedgerReport.body.pageSize).toBe(25);
    expect(typeof cashLedgerReport.body.totalRows).toBe('number');
    expect(cashLedgerReport.body.totalRows).toBeGreaterThanOrEqual(cashLedgerReport.body.rows.length);
    expect(Array.isArray(cashLedgerReport.body.rows)).toBe(true);
    if (cashLedgerReport.body.rows.length > 0) {
      expect(typeof cashLedgerReport.body.rows[0].balance).toBe('number');
    }
    expect(typeof cashLedgerReport.body.totalDebit).toBe('number');
    expect(typeof cashLedgerReport.body.totalCredit).toBe('number');
  });

  it('Page grouped and finance summary reports while keeping whole-range totals', async () => {
    const [ledgerSummaryReport, ledgerSummaryLastPaymentReport, supplierPurchasesReport, financialSummaryReport] = await Promise.all([
      (await api())
        .get('/api/reports/ledger-summary')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/ledger-summary-last-payment')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/supplier-purchases')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/financial-summary')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(ledgerSummaryReport.body.page).toBe(1);
    expect(ledgerSummaryReport.body.pageSize).toBe(25);
    expect(typeof ledgerSummaryReport.body.totalRows).toBe('number');
    expect(ledgerSummaryReport.body.totalRows).toBeGreaterThanOrEqual(ledgerSummaryReport.body.rows.length);
    expect(typeof ledgerSummaryReport.body.totalDebit).toBe('number');
    expect(typeof ledgerSummaryReport.body.totalCredit).toBe('number');

    expect(ledgerSummaryLastPaymentReport.body.page).toBe(1);
    expect(ledgerSummaryLastPaymentReport.body.pageSize).toBe(25);
    expect(typeof ledgerSummaryLastPaymentReport.body.totalRows).toBe('number');
    expect(ledgerSummaryLastPaymentReport.body.totalRows).toBeGreaterThanOrEqual(
      ledgerSummaryLastPaymentReport.body.rows.length
    );
    expect(typeof ledgerSummaryLastPaymentReport.body.totalDebit).toBe('number');
    expect(typeof ledgerSummaryLastPaymentReport.body.totalCredit).toBe('number');

    expect(supplierPurchasesReport.body.page).toBe(1);
    expect(supplierPurchasesReport.body.pageSize).toBe(25);
    expect(typeof supplierPurchasesReport.body.totalRows).toBe('number');
    expect(supplierPurchasesReport.body.totalRows).toBeGreaterThanOrEqual(supplierPurchasesReport.body.rows.length);
    expect(typeof supplierPurchasesReport.body.totalOrders).toBe('number');
    expect(typeof supplierPurchasesReport.body.totalAmount).toBe('number');

    expect(financialSummaryReport.body.page).toBe(1);
    expect(financialSummaryReport.body.pageSize).toBe(25);
    expect(typeof financialSummaryReport.body.totalRows).toBe('number');
    expect(financialSummaryReport.body.totalRows).toBeGreaterThanOrEqual(financialSummaryReport.body.rows.length);
    expect(typeof financialSummaryReport.body.income).toBe('number');
    expect(typeof financialSummaryReport.body.expense).toBe('number');
    expect(typeof financialSummaryReport.body.net).toBe('number');
  });

  it('Pages sales margin report families while keeping whole-range totals', async () => {
    const [salesProfitReport, costOfGoodsSoldReport] = await Promise.all([
      (await api())
        .get('/api/reports/sales-profit')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/cost-of-goods-sold')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(salesProfitReport.body.page).toBe(1);
    expect(salesProfitReport.body.pageSize).toBe(25);
    expect(typeof salesProfitReport.body.totalRows).toBe('number');
    expect(salesProfitReport.body.totalRows).toBeGreaterThanOrEqual(salesProfitReport.body.rows.length);
    expect(typeof salesProfitReport.body.totalRevenue).toBe('number');
    expect(typeof salesProfitReport.body.totalCogs).toBe('number');
    expect(typeof salesProfitReport.body.grossProfit).toBe('number');

    expect(costOfGoodsSoldReport.body.page).toBe(1);
    expect(costOfGoodsSoldReport.body.pageSize).toBe(25);
    expect(typeof costOfGoodsSoldReport.body.totalRows).toBe('number');
    expect(costOfGoodsSoldReport.body.totalRows).toBeGreaterThanOrEqual(costOfGoodsSoldReport.body.rows.length);
    expect(typeof costOfGoodsSoldReport.body.totalRevenue).toBe('number');
    expect(typeof costOfGoodsSoldReport.body.totalCogs).toBe('number');
    expect(typeof costOfGoodsSoldReport.body.grossProfit).toBe('number');
  });

  it('Pages sale trend and salesman sale reports while keeping whole-range totals', async () => {
    const [saleTrendReport, salesmanSaleReport] = await Promise.all([
      (await api())
        .get('/api/reports/sale-trend')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/salesman-sale')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(saleTrendReport.body.page).toBe(1);
    expect(saleTrendReport.body.pageSize).toBe(25);
    expect(typeof saleTrendReport.body.totalRows).toBe('number');
    expect(saleTrendReport.body.totalRows).toBeGreaterThanOrEqual(saleTrendReport.body.rows.length);
    expect(typeof saleTrendReport.body.totalNet).toBe('number');
    expect(typeof saleTrendReport.body.totalPaid).toBe('number');
    expect(typeof saleTrendReport.body.totalDue).toBe('number');

    expect(salesmanSaleReport.body.page).toBe(1);
    expect(salesmanSaleReport.body.pageSize).toBe(25);
    expect(typeof salesmanSaleReport.body.totalRows).toBe('number');
    expect(salesmanSaleReport.body.totalRows).toBeGreaterThanOrEqual(salesmanSaleReport.body.rows.length);
    expect(typeof salesmanSaleReport.body.invoiceCount).toBe('number');
    expect(typeof salesmanSaleReport.body.totalNet).toBe('number');
    expect(typeof salesmanSaleReport.body.totalPaid).toBe('number');
    expect(typeof salesmanSaleReport.body.totalDue).toBe('number');
  });

  it('Pages customer sales history while preserving customer totals and visual summary metadata', async () => {
    const customerHistoryReport = await (await api())
      .get(`/api/reports/customer-sales-history/${customerId}`)
      .query({ page: 1, pageSize: 25 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(customerHistoryReport.body.page).toBe(1);
    expect(customerHistoryReport.body.pageSize).toBe(25);
    expect(typeof customerHistoryReport.body.totalRows).toBe('number');
    expect(customerHistoryReport.body.totalRows).toBeGreaterThanOrEqual(customerHistoryReport.body.rows.length);
    expect(typeof customerHistoryReport.body.totalOrders).toBe('number');
    expect(typeof customerHistoryReport.body.totalSpent).toBe('number');
    expect(typeof customerHistoryReport.body.totalPaid).toBe('number');
    expect(typeof customerHistoryReport.body.totalDue).toBe('number');
    expect(Array.isArray(customerHistoryReport.body.trendBreakdown)).toBe(true);
    expect(Array.isArray(customerHistoryReport.body.topItems)).toBe(true);
  });

  it('Pages today in/out while preserving whole-range stock movement totals', async () => {
    const todayInOutReport = await (await api())
      .get('/api/reports/today-in-out')
      .query({ shopId, page: 1, pageSize: 25 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(todayInOutReport.body.page).toBe(1);
    expect(todayInOutReport.body.pageSize).toBe(25);
    expect(typeof todayInOutReport.body.totalRows).toBe('number');
    expect(todayInOutReport.body.totalRows).toBeGreaterThanOrEqual(todayInOutReport.body.rows.length);
    expect(typeof todayInOutReport.body.totalOpeningQty).toBe('number');
    expect(typeof todayInOutReport.body.totalInQty).toBe('number');
    expect(typeof todayInOutReport.body.totalOutQty).toBe('number');
    expect(typeof todayInOutReport.body.totalClosingQty).toBe('number');
  });

  it('Page service report families while keeping full-range summary metadata', async () => {
    const [serviceBookingsReport, serviceJobsStatusReport] = await Promise.all([
      (await api())
        .get('/api/reports/service-bookings')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/service-jobs-status')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(serviceBookingsReport.body.page).toBe(1);
    expect(serviceBookingsReport.body.pageSize).toBe(25);
    expect(typeof serviceBookingsReport.body.totalRows).toBe('number');
    expect(serviceBookingsReport.body.totalRows).toBeGreaterThanOrEqual(serviceBookingsReport.body.rows.length);
    expect(typeof serviceBookingsReport.body.count).toBe('number');
    expect(typeof serviceBookingsReport.body.completedJobs).toBe('number');
    expect(Array.isArray(serviceBookingsReport.body.rows)).toBe(true);

    expect(serviceJobsStatusReport.body.page).toBe(1);
    expect(serviceJobsStatusReport.body.pageSize).toBe(25);
    expect(typeof serviceJobsStatusReport.body.totalRows).toBe('number');
    expect(serviceJobsStatusReport.body.totalRows).toBeGreaterThanOrEqual(serviceJobsStatusReport.body.rows.length);
    expect(Array.isArray(serviceJobsStatusReport.body.rows)).toBe(true);
    expect(serviceJobsStatusReport.body.grouped).toBeTruthy();
    expect(Array.isArray(serviceJobsStatusReport.body.grouped)).toBe(false);
    expect(typeof serviceJobsStatusReport.body.grouped).toBe('object');
  });

  it('Page inventory movement-style reports while keeping full-range totals', async () => {
    const [incomingItemsReport, outgoingItemsReport, stockEditReport] = await Promise.all([
      (await api())
        .get('/api/reports/incoming-items')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/outgoing-items')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/stock-edit-report')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(incomingItemsReport.body.page).toBe(1);
    expect(incomingItemsReport.body.pageSize).toBe(25);
    expect(typeof incomingItemsReport.body.totalRows).toBe('number');
    expect(incomingItemsReport.body.totalRows).toBeGreaterThanOrEqual(incomingItemsReport.body.rows.length);
    expect(typeof incomingItemsReport.body.totalQty).toBe('number');

    expect(outgoingItemsReport.body.page).toBe(1);
    expect(outgoingItemsReport.body.pageSize).toBe(25);
    expect(typeof outgoingItemsReport.body.totalRows).toBe('number');
    expect(outgoingItemsReport.body.totalRows).toBeGreaterThanOrEqual(outgoingItemsReport.body.rows.length);
    expect(typeof outgoingItemsReport.body.totalQty).toBe('number');

    expect(stockEditReport.body.page).toBe(1);
    expect(stockEditReport.body.pageSize).toBe(25);
    expect(typeof stockEditReport.body.totalRows).toBe('number');
    expect(stockEditReport.body.totalRows).toBeGreaterThanOrEqual(stockEditReport.body.rows.length);
    expect(typeof stockEditReport.body.increaseQty).toBe('number');
    expect(typeof stockEditReport.body.decreaseQty).toBe('number');
  });

  it('Pages employee report while keeping whole-range staffing metadata and keeps shop operations report lean', async () => {
    const [employeeReport, shopOperationsReport] = await Promise.all([
      (await api())
        .get('/api/reports/employee')
        .query({ shopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/shop-operations')
        .query({ shopIds: [shopId, serviceShopId] })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(employeeReport.body.page).toBe(1);
    expect(employeeReport.body.pageSize).toBe(25);
    expect(typeof employeeReport.body.totalRows).toBe('number');
    expect(employeeReport.body.totalRows).toBeGreaterThanOrEqual(employeeReport.body.rows.length);
    expect(typeof employeeReport.body.activeCount).toBe('number');
    expect(typeof employeeReport.body.inactiveCount).toBe('number');
    expect(typeof employeeReport.body.averageBasicSalary).toBe('number');
    expect(Array.isArray(employeeReport.body.departmentBreakdown)).toBe(true);
    expect(Array.isArray(employeeReport.body.designationBreakdown)).toBe(true);

    expect(Array.isArray(shopOperationsReport.body.rows)).toBe(true);
    expect(shopOperationsReport.body.rows.length).toBeGreaterThan(0);
    expect(typeof shopOperationsReport.body.rows[0].salesCount).toBe('number');
    expect(typeof shopOperationsReport.body.rows[0].salesNet).toBe('number');
    expect(typeof shopOperationsReport.body.rows[0].employeesCount).toBe('number');
  });

  it('Pages payroll, warranty, and transfer report families while keeping whole-range metadata', async () => {
    const payrollMonth = '2099-11';
    const transferTargetShopId = otherShopId || serviceShopId;

    await prisma.payroll.deleteMany({
      where: {
        employeeId,
        payrollMonth
      }
    });

    await prisma.payroll.create({
      data: {
        shopId: mainShopId,
        employeeId,
        payrollMonth,
        basicSalary: 42000,
        allowances: 3500,
        deductions: 1200,
        netSalary: 44300,
        attendanceComponent: 0,
        attendanceUnits: 0,
        targetComponent: 0,
        targetMetricValue: 0,
        targetProgressPercent: 100
      }
    });

    const seededWarranty = await prisma.warranty.create({
      data: {
        shopId: mainShopId,
        customerId,
        partId,
        startDate: dayjs().subtract(10, 'day').toDate(),
        endDate: dayjs().add(355, 'day').toDate(),
        status: 'ACTIVE',
        warrantyProvider: 'AHL',
        notes: 'Integration test warranty'
      }
    });

    await prisma.warrantyClaim.create({
      data: {
        warrantyId: seededWarranty.id,
        claimNo: `WCL-T-${Date.now().toString().slice(-8)}`,
        issueDescription: 'Integration test claim'
      }
    });

    await prisma.interShopRequest.create({
      data: {
        requestNo: `ISR-T-${Date.now().toString().slice(-8)}`,
        fromShopId: mainShopId,
        toShopId: transferTargetShopId,
        status: 'APPROVED',
        notes: 'Integration test transfer',
        items: {
          create: {
            partId,
            quantityRequested: 6,
            quantityApproved: 5,
            quantityDispatched: 4,
            quantityReceived: 3,
            quantityReturned: 1
          }
        }
      }
    });

    const [storeWarrantyReport, warrantyReport, payrollReport, transferReport] = await Promise.all([
      (await api())
        .get('/api/reports/store-warranties')
        .query({ shopId: mainShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/warranty')
        .query({ shopIds: [mainShopId, transferTargetShopId], page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/payroll')
        .query({ shopIds: [mainShopId], month: payrollMonth, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/inter-shop-transfers')
        .query({ shopIds: [mainShopId, transferTargetShopId], page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    expect(storeWarrantyReport.body.page).toBe(1);
    expect(storeWarrantyReport.body.pageSize).toBe(25);
    expect(typeof storeWarrantyReport.body.totalRows).toBe('number');
    expect(storeWarrantyReport.body.totalRows).toBeGreaterThanOrEqual(storeWarrantyReport.body.rows.length);
    expect(typeof storeWarrantyReport.body.totalClaims).toBe('number');

    expect(warrantyReport.body.page).toBe(1);
    expect(warrantyReport.body.pageSize).toBe(25);
    expect(typeof warrantyReport.body.totalRows).toBe('number');
    expect(warrantyReport.body.totalRows).toBeGreaterThanOrEqual(warrantyReport.body.rows.length);
    expect(typeof warrantyReport.body.totalClaims).toBe('number');
    expect(Array.isArray(warrantyReport.body.partBreakdown)).toBe(true);

    expect(payrollReport.body.page).toBe(1);
    expect(payrollReport.body.pageSize).toBe(25);
    expect(typeof payrollReport.body.totalRows).toBe('number');
    expect(payrollReport.body.totalRows).toBeGreaterThanOrEqual(payrollReport.body.rows.length);
    expect(typeof payrollReport.body.total).toBe('number');
    expect(typeof payrollReport.body.totalGross).toBe('number');
    expect(typeof payrollReport.body.allowanceTotal).toBe('number');
    expect(typeof payrollReport.body.deductionTotal).toBe('number');
    expect(Array.isArray(payrollReport.body.departmentBreakdown)).toBe(true);
    expect(Array.isArray(payrollReport.body.topEarners)).toBe(true);

    expect(transferReport.body.page).toBe(1);
    expect(transferReport.body.pageSize).toBe(25);
    expect(typeof transferReport.body.totalRows).toBe('number');
    expect(transferReport.body.totalRows).toBeGreaterThanOrEqual(transferReport.body.rows.length);
    expect(transferReport.body.grouped).toBeTruthy();
    expect(typeof transferReport.body.grouped).toBe('object');
    expect(Array.isArray(transferReport.body.receivingBreakdown)).toBe(true);
    expect(typeof transferReport.body.totals?.requested).toBe('number');
    expect(typeof transferReport.body.totals?.received).toBe('number');
  });

  it('Pages amount-heavy service analytics while keeping whole-range totals', async () => {
    const [creditOutstandingReport, discountReport, partsLabourReport, servicePartsSaleReport, returnsReport] = await Promise.all([
      (await api())
        .get('/api/reports/credit-outstanding-dues')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/discount-report')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/parts-labour-sales')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/service-parts-sale-report')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/returns-report')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    for (const response of [creditOutstandingReport, discountReport, partsLabourReport, servicePartsSaleReport, returnsReport]) {
      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(25);
      expect(typeof response.body.totalRows).toBe('number');
      expect(response.body.totalRows).toBeGreaterThanOrEqual(response.body.rows.length);
      expect(Array.isArray(response.body.rows)).toBe(true);
    }

    expect(typeof creditOutstandingReport.body.totalNet).toBe('number');
    expect(typeof creditOutstandingReport.body.totalPaid).toBe('number');
    expect(typeof creditOutstandingReport.body.totalDue).toBe('number');
    expect(typeof discountReport.body.totalSubTotal).toBe('number');
    expect(typeof discountReport.body.discountTotal).toBe('number');
    expect(typeof discountReport.body.totalNet).toBe('number');
    expect(typeof partsLabourReport.body.totalQty).toBe('number');
    expect(typeof partsLabourReport.body.totalAmount).toBe('number');
    expect(typeof servicePartsSaleReport.body.totalQty).toBe('number');
    expect(typeof servicePartsSaleReport.body.totalAmount).toBe('number');
    expect(typeof returnsReport.body.totalAmount).toBe('number');
  });

  it('Pages grouped service analytics while keeping whole-range summary totals', async () => {
    const [dailyInvoicesReport, liftwiseDetailsReport, customersDataBankReport] = await Promise.all([
      (await api())
        .get('/api/reports/daily-invoices-sales')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/liftwise-report-details')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/customers-data-bank')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    for (const response of [dailyInvoicesReport, liftwiseDetailsReport, customersDataBankReport]) {
      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(25);
      expect(typeof response.body.totalRows).toBe('number');
      expect(response.body.totalRows).toBeGreaterThanOrEqual(response.body.rows.length);
      expect(Array.isArray(response.body.rows)).toBe(true);
    }

    expect(typeof dailyInvoicesReport.body.totalSales).toBe('number');
    expect(typeof dailyInvoicesReport.body.totalPaid).toBe('number');
    expect(typeof dailyInvoicesReport.body.totalDue).toBe('number');
    expect(typeof liftwiseDetailsReport.body.totalAmount).toBe('number');
    expect(typeof liftwiseDetailsReport.body.totalLabourAmount).toBe('number');
    expect(typeof liftwiseDetailsReport.body.totalPartsAmount).toBe('number');
    expect(typeof liftwiseDetailsReport.body.totalTimeMinutes).toBe('number');
    expect(typeof customersDataBankReport.body.totalSpend).toBe('number');
    expect(typeof customersDataBankReport.body.visits).toBe('number');
  });

  it('Pages remaining service analytics while keeping whole-range totals', async () => {
    const [
      commissionReport,
      dailyLabourReport,
      labourOver500Report,
      liftwiseTotalsReport,
      servicePartsSaleLiftwiseReport,
      timeConsumedReport,
      leftoutCustomersReport,
      incentiveCalculationReport,
      bikeWashReport
    ] = await Promise.all([
      (await api())
        .get('/api/reports/commission-report')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/daily-labour-amount')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/labour-over-500')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/liftwise-totals')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/service-parts-sale-liftwise')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/time-consumed')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/leftout-customers')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/incentive-calculation')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/bike-wash-report')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    for (const response of [
      commissionReport,
      dailyLabourReport,
      labourOver500Report,
      liftwiseTotalsReport,
      servicePartsSaleLiftwiseReport,
      timeConsumedReport,
      leftoutCustomersReport,
      incentiveCalculationReport,
      bikeWashReport
    ]) {
      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(25);
      expect(typeof response.body.totalRows).toBe('number');
      expect(response.body.totalRows).toBeGreaterThanOrEqual(response.body.rows.length);
      expect(Array.isArray(response.body.rows)).toBe(true);
    }

    expect(typeof commissionReport.body.labourAmount).toBe('number');
    expect(typeof commissionReport.body.partsAmount).toBe('number');
    expect(typeof commissionReport.body.billedAmount).toBe('number');
    expect(typeof commissionReport.body.commissionBase).toBe('number');
    expect(typeof dailyLabourReport.body.labourAmount).toBe('number');
    expect(typeof labourOver500Report.body.labourAmount).toBe('number');
    expect(typeof labourOver500Report.body.partsAmount).toBe('number');
    expect(typeof labourOver500Report.body.totalAmount).toBe('number');
    expect(typeof liftwiseTotalsReport.body.totalLabourAmount).toBe('number');
    expect(typeof liftwiseTotalsReport.body.totalPartsAmount).toBe('number');
    expect(typeof liftwiseTotalsReport.body.totalAmount).toBe('number');
    expect(typeof servicePartsSaleLiftwiseReport.body.totalInvoices).toBe('number');
    expect(typeof servicePartsSaleLiftwiseReport.body.totalQty).toBe('number');
    expect(typeof servicePartsSaleLiftwiseReport.body.totalAmount).toBe('number');
    expect(typeof timeConsumedReport.body.totalMinutes).toBe('number');
    expect(typeof timeConsumedReport.body.totalLabourAmount).toBe('number');
    expect(typeof timeConsumedReport.body.totalAmount).toBe('number');
    expect(typeof leftoutCustomersReport.body.totalWaitingMinutes).toBe('number');
    expect(typeof leftoutCustomersReport.body.totalAmount).toBe('number');
    expect(typeof incentiveCalculationReport.body.labourAmount).toBe('number');
    expect(typeof incentiveCalculationReport.body.partsAmount).toBe('number');
    expect(typeof incentiveCalculationReport.body.billedAmount).toBe('number');
    expect(typeof incentiveCalculationReport.body.incentiveBase).toBe('number');
    expect(typeof bikeWashReport.body.totalQty).toBe('number');
    expect(typeof bikeWashReport.body.totalAmount).toBe('number');
  });

  it('Pages the last service and customer analytics while keeping whole-range totals', async () => {
    const [
      serviceCashProfitExpenseReport,
      liftwisePercentageReport,
      liftwiseTargetsReport,
      servicePartsSaleReport,
      multipleVisitsReport,
      averageBikesReport,
      oldNewCustomersReport
    ] = await Promise.all([
      (await api())
        .get('/api/reports/service-cash-profit-expense')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/liftwise-percentage')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/liftwise-targets')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/service-parts-sale')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/multiple-visits')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/average-bikes')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200),
      (await api())
        .get('/api/reports/old-new-customers')
        .query({ shopId: serviceShopId, page: 1, pageSize: 25 })
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
    ]);

    for (const response of [
      serviceCashProfitExpenseReport,
      liftwisePercentageReport,
      liftwiseTargetsReport,
      servicePartsSaleReport,
      multipleVisitsReport,
      averageBikesReport,
      oldNewCustomersReport
    ]) {
      expect(response.body.page).toBe(1);
      expect(response.body.pageSize).toBe(25);
      expect(typeof response.body.totalRows).toBe('number');
      expect(response.body.totalRows).toBeGreaterThanOrEqual(response.body.rows.length);
      expect(Array.isArray(response.body.rows)).toBe(true);
    }

    expect(typeof serviceCashProfitExpenseReport.body.invoices).toBe('number');
    expect(typeof serviceCashProfitExpenseReport.body.totalSales).toBe('number');
    expect(typeof serviceCashProfitExpenseReport.body.totalPaid).toBe('number');
    expect(typeof serviceCashProfitExpenseReport.body.totalExpense).toBe('number');
    expect(typeof serviceCashProfitExpenseReport.body.cashInHand).toBe('number');
    expect(typeof serviceCashProfitExpenseReport.body.dailyProfit).toBe('number');
    expect(typeof liftwisePercentageReport.body.jobs).toBe('number');
    expect(typeof liftwisePercentageReport.body.totalRevenue).toBe('number');
    expect(typeof liftwiseTargetsReport.body.totalJobs).toBe('number');
    expect(typeof liftwiseTargetsReport.body.activePlatforms).toBe('number');
    expect(typeof liftwiseTargetsReport.body.totalActualJobs).toBe('number');
    expect(typeof liftwiseTargetsReport.body.totalTargetJobs).toBe('number');
    expect(typeof servicePartsSaleReport.body.totalInvoices).toBe('number');
    expect(typeof servicePartsSaleReport.body.totalQty).toBe('number');
    expect(typeof servicePartsSaleReport.body.totalAmount).toBe('number');
    expect(typeof multipleVisitsReport.body.customers).toBe('number');
    expect(typeof multipleVisitsReport.body.visits).toBe('number');
    expect(typeof averageBikesReport.body.totalBikes).toBe('number');
    expect(typeof averageBikesReport.body.days).toBe('number');
    expect(typeof averageBikesReport.body.averageBikes).toBe('number');
    expect(typeof oldNewCustomersReport.body.newCustomers).toBe('number');
    expect(typeof oldNewCustomersReport.body.oldCustomers).toBe('number');
  });

  it('Reports API and database health clearly', async () => {
    const healthRes = await (await api()).get('/api/health').expect(200);

    expect(healthRes.body.ok).toBe(true);
    expect(healthRes.body.api?.status).toBe('ONLINE');
    expect(healthRes.body.database?.status).toBe('ONLINE');
    expect(typeof healthRes.body.checkedAt).toBe('string');
  });

  it('Allow System Admin to edit any user username from Control Suite', async () => {
    const renamedUsername = `inventory${Date.now().toString().slice(-6)}`;

    const usersRes = await (await api())
      .get('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const inventoryUser = usersRes.body.find((row: any) => row.username === 'inventory1');
    expect(inventoryUser?.id).toBeTruthy();

    const updateRes = await (await api())
      .put(`/api/users/${inventoryUser.id}/assignments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: renamedUsername
      })
      .expect(200);

    expect(updateRes.body.username).toBe(renamedUsername);

    const reloginRes = await (await api())
      .post('/api/auth/login')
      .send({ username: renamedUsername, password: 'Pass@12345' })
      .expect(200);

    expect(reloginRes.body.user.username).toBe(renamedUsername);
    inventoryUserToken = reloginRes.body.token;
  });

  it('Allow System Admin to assign multiple shops to a non-admin user', async () => {
    const usersRes = await (await api())
      .get('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const accountsUser = usersRes.body.find((row: any) => row.username.startsWith('accounts'));
    expect(accountsUser?.id).toBeTruthy();

    const updatedRes = await (await api())
      .put(`/api/users/${accountsUser.id}/assignments`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopIds: [mainShopId, otherShopId].filter(Boolean)
      })
      .expect(200);

    expect(Array.isArray(updatedRes.body.userShops)).toBe(true);
    expect(updatedRes.body.userShops.length).toBeGreaterThanOrEqual(2);
  });

  it('Allow System Admin to create a user with a control profile and dedupe repeated role/shop assignments', async () => {
    const accountsRole = await prisma.role.findUnique({
      where: { name: 'Accounts User' },
      select: { id: true }
    });
    expect(accountsRole?.id).toBeTruthy();

    const profileRes = await (await api())
      .post('/api/users/role-profiles')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: `Accounts Control ${Date.now()}`,
        moduleAccess: ['dashboard', 'finance', 'reports'],
        approvalAccess: ['daily-closing', 'voucher-cancellation'],
        aiAccess: ['assistant-use']
      })
      .expect(201);

    const createdRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `control${Date.now().toString().slice(-6)}`,
        fullName: 'CONTROL USER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id, accountsRole!.id],
        shopIds: [mainShopId, mainShopId],
        roleProfileId: profileRes.body.id
      })
      .expect(201);

    expect(createdRes.body.roleProfileName).toBe(profileRes.body.name);
    expect(createdRes.body.userRoles).toHaveLength(1);
    expect(createdRes.body.userShops).toHaveLength(1);
    expect(createdRes.body.userRoles[0].roleId).toBe(accountsRole!.id);
    expect(createdRes.body.userShops[0].shopId).toBe(mainShopId);
  });

  it('Reject creating a user without any roles', async () => {
    const res = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `norole${Date.now().toString().slice(-6)}`,
        fullName: 'NO ROLE USER',
        password: 'Pass@12345',
        roleIds: [],
        shopIds: [mainShopId]
      })
      .expect(400);

    expect(String(res.body.message)).toContain('at least one role');
  });

  it('Reject creating a non-admin user without any shops but allow System Admin without shops', async () => {
    const accountsRole = await prisma.role.findUnique({
      where: { name: 'Accounts User' },
      select: { id: true }
    });
    const systemAdminRole = await prisma.role.findUnique({
      where: { name: 'System Admin' },
      select: { id: true }
    });
    expect(accountsRole?.id).toBeTruthy();
    expect(systemAdminRole?.id).toBeTruthy();

    const rejectRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `noshop${Date.now().toString().slice(-6)}`,
        fullName: 'NO SHOP USER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: []
      })
      .expect(400);

    expect(String(rejectRes.body.message)).toContain('at least one shop');

    const allowRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `sys${Date.now().toString().slice(-6)}`,
        fullName: 'SYS ADMIN USER',
        password: 'Pass@12345',
        roleIds: [systemAdminRole!.id],
        shopIds: []
      })
      .expect(201);

    expect(allowRes.body.userRoles).toHaveLength(1);
    expect(allowRes.body.userShops).toHaveLength(0);
  });

  it('Allow archiving and deleting a clean user, but block deleting linked users and last active system admin', async () => {
    const systemAdminRole = await prisma.role.findUnique({
      where: { name: 'System Admin' },
      select: { id: true }
    });
    const accountsRole = await prisma.role.findUnique({
      where: { name: 'Accounts User' },
      select: { id: true }
    });
    expect(systemAdminRole?.id).toBeTruthy();
    expect(accountsRole?.id).toBeTruthy();

    const cleanUserRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `clean${Date.now().toString().slice(-6)}`,
        fullName: 'CLEAN USER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: [mainShopId]
      })
      .expect(201);

    const cleanLifecycleRes = await (await api())
      .get(`/api/users/${cleanUserRes.body.id}/lifecycle`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(cleanLifecycleRes.body.auditTimeline)).toBe(true);
    expect(cleanLifecycleRes.body.canDelete).toBe(false);
    expect(cleanLifecycleRes.body.canArchive).toBe(true);
    expect(Array.isArray(cleanLifecycleRes.body.blockingReasons)).toBe(true);
    expect(cleanLifecycleRes.body.blockingReasons.join(' ')).toContain('archived before deletion');

    await (await api())
      .patch(`/api/users/${cleanUserRes.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'INACTIVE' })
      .expect(200);

    const archivedLifecycleRes = await (await api())
      .get(`/api/users/${cleanUserRes.body.id}/lifecycle`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(archivedLifecycleRes.body.canDelete).toBe(true);

    await (await api())
      .delete(`/api/users/${cleanUserRes.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const attendanceOwnerRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `attn${Date.now().toString().slice(-6)}`,
        fullName: 'ATTENDANCE OWNER USER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: [otherShopId || mainShopId]
      })
      .expect(201);

    const attendanceShopId = otherShopId || mainShopId;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    await prisma.attendanceDayControl.deleteMany({
      where: {
        shopId: attendanceShopId,
        attendanceDate: today
      }
    });

    await prisma.attendanceDayControl.create({
      data: {
        shopId: attendanceShopId,
        attendanceDate: today,
        status: AttendanceDayControlStatus.OPEN,
        openedById: attendanceOwnerRes.body.id,
        openedAt: new Date(),
        lastSavedById: attendanceOwnerRes.body.id,
        lastSavedAt: new Date()
      }
    });

    const attendanceLifecycleRes = await (await api())
      .get(`/api/users/${attendanceOwnerRes.body.id}/lifecycle`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(attendanceLifecycleRes.body.canArchive).toBe(false);
    expect(Array.isArray(attendanceLifecycleRes.body.activeAttendanceOwnership)).toBe(true);
    expect(attendanceLifecycleRes.body.activeAttendanceOwnership.length).toBe(1);
    expect(String(attendanceLifecycleRes.body.archiveBlockingReasons.join(' '))).toContain('owns today attendance');

    const attendanceArchiveBlockedRes = await (await api())
      .patch(`/api/users/${attendanceOwnerRes.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'INACTIVE' })
      .expect(400);

    expect(String(attendanceArchiveBlockedRes.body.message)).toContain('owns today attendance');

    await prisma.attendanceDayControl.deleteMany({
      where: {
        shopId: attendanceShopId,
        attendanceDate: today
      }
    });

    const linkedUserRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `linked${Date.now().toString().slice(-6)}`,
        fullName: 'LINKED EMPLOYEE USER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: [mainShopId]
      })
      .expect(201);

    const employeeNo = `EMP-${Date.now().toString().slice(-6)}`;

    await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo,
        fullName: 'LINKED EMPLOYEE USER',
        department: 'ACCOUNTS',
        designation: 'ACCOUNTS OFFICER',
        basicSalary: 25000,
        joinDate: new Date().toISOString(),
        userId: linkedUserRes.body.id
      })
      .expect(201);

    const linkedEmployee = await prisma.employee.findFirst({
      where: { shopId: mainShopId, employeeNo },
      select: { id: true, userId: true }
    });
    const linkedUserId = linkedEmployee?.userId;
    expect(linkedUserId).toBeTruthy();

    await prisma.approvalRequest.create({
      data: {
        shopId: mainShopId,
        requestType: ApprovalRequestType.OTHER,
        status: ApprovalRequestStatus.PENDING,
        requestedById: linkedUserId!,
        requestedByEmpId: linkedEmployee?.id ?? null,
        assignedToEmpId: linkedEmployee?.id ?? null,
        reason: 'PENDING APPROVAL BEFORE ARCHIVE',
        requestNo: `APR-${Date.now().toString().slice(-8)}`
      }
    });

    const linkedLifecycleBeforeArchiveRes = await (await api())
      .get(`/api/users/${linkedUserId}/lifecycle`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(linkedLifecycleBeforeArchiveRes.body.canArchive).toBe(false);
    expect(Array.isArray(linkedLifecycleBeforeArchiveRes.body.pendingAssignedApprovals)).toBe(true);
    expect(linkedLifecycleBeforeArchiveRes.body.pendingAssignedApprovals.length).toBe(1);
    expect(String(linkedLifecycleBeforeArchiveRes.body.archiveBlockingReasons.join(' '))).toContain('reviewed or reassigned');

    const reassignedUserRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `backupapprover${Date.now().toString().slice(-4)}`,
        fullName: 'BACKUP APPROVER',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: [mainShopId]
      })
      .expect(201);

    const reassignedEmployeeNo = `EMP-${(Date.now() + 1).toString().slice(-6)}`;

    await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo: reassignedEmployeeNo,
        fullName: 'BACKUP APPROVER',
        department: 'ACCOUNTS',
        designation: 'ACCOUNTS OFFICER',
        basicSalary: 26000,
        joinDate: new Date().toISOString(),
        userId: reassignedUserRes.body.id
      })
      .expect(201);

    const reassignedEmployee = await prisma.employee.findFirst({
      where: { shopId: mainShopId, employeeNo: reassignedEmployeeNo },
      select: { id: true }
    });
    expect(reassignedEmployee?.id).toBeTruthy();

    const pendingApproval = await prisma.approvalRequest.findFirst({
      where: {
        assignedToEmpId: linkedEmployee?.id ?? null,
        status: ApprovalRequestStatus.PENDING
      },
      select: { id: true, assignedToEmpId: true }
    });
    expect(pendingApproval?.id).toBeTruthy();

    const reassignCandidatesRes = await (await api())
      .get(`/api/hr/approvals/${pendingApproval!.id}/reassign-candidates`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(reassignCandidatesRes.body.candidates)).toBe(true);
    expect(reassignCandidatesRes.body.candidates.some((entry: any) => entry.id === reassignedEmployee?.id)).toBe(true);

    await (await api())
      .patch(`/api/hr/approvals/${pendingApproval!.id}/reassign`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        assignedToEmpId: reassignedEmployee!.id,
        reason: 'Primary reviewer is off today'
      })
      .expect(200);

    const linkedLifecycleAfterReassignRes = await (await api())
      .get(`/api/users/${linkedUserId}/lifecycle`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(linkedLifecycleAfterReassignRes.body.pendingAssignedApprovals)).toBe(true);
    expect(linkedLifecycleAfterReassignRes.body.pendingAssignedApprovals.length).toBe(0);
    expect(linkedLifecycleAfterReassignRes.body.canArchive).toBe(true);

    await (await api())
      .patch(`/api/users/${linkedUserId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'INACTIVE' })
      .expect(200);

    const linkedDeleteRes = await (await api())
      .delete(`/api/users/${linkedUserId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);

    expect(String(linkedDeleteRes.body.message)).toContain('Linked employee profile');

    const meRes = await (await api())
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const selfArchiveRes = await (await api())
      .patch(`/api/users/${meRes.body.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'INACTIVE' })
      .expect(400);

    expect(String(selfArchiveRes.body.message)).toContain('own account');
  });

  it('Store employee personal, family, and emergency details in HR records', async () => {
    const employeeNo = `EMP-DETAIL-${Date.now().toString().slice(-6)}`;
    const samplePhotoDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5Z2J8AAAAASUVORK5CYII=';

    const createRes = await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo,
        fullName: 'Aqsa Naseer',
        phone: '0300-1112233',
        email: 'aqsa.naseer@example.com',
        photoDataUrl: samplePhotoDataUrl,
        cnic: '35202-1234567-8',
        cnicExpiryDate: new Date('2031-03-14').toISOString(),
        dateOfBirth: new Date('1996-03-14').toISOString(),
        address: 'House 12, Main Bazar',
        fatherName: 'Naseer Ahmad',
        fatherPhone: '0301-2223344',
        motherName: 'Rashida Begum',
        motherPhone: '0302-3334455',
        siblingContactNumbers: 'BROTHER 0303-4445566, SISTER 0304-5556677',
        emergencyContactName: 'Tariq Mehmood',
        emergencyContactPhone: '0305-6667788',
        emergencyContactRelation: 'UNCLE',
        secondaryEmergencyName: 'Shazia Tariq',
        secondaryEmergencyPhone: '0306-7778899',
        secondaryEmergencyRelation: 'AUNT',
        nationality: 'Pakistani',
        maritalStatus: 'Single',
        bloodGroup: 'B+',
        educationSummary: 'BACHELOR OF COMMERCE',
        previousEmploymentSummary: '2 YEARS ACCOUNTS SUPPORT EXPERIENCE',
        referenceName: 'Kamran Asif',
        referencePhone: '0307-1112233',
        referenceRelation: 'FORMER MANAGER',
        medicalNotes: 'NONE',
        notes: 'NEEDS UPDATED ADDRESS VERIFICATION',
        department: 'HR',
        designation: 'HR OFFICER',
        basicSalary: 32000,
        joinDate: new Date('2024-01-10').toISOString()
      })
      .expect(201);

    expect(createRes.body.cnic).toBe('35202-1234567-8');
    expect(dayjs(createRes.body.cnicExpiryDate).format('YYYY-MM-DD')).toBe('2031-03-14');
    expect(createRes.body.fatherName).toBe('NASEER AHMAD');
    expect(createRes.body.motherName).toBe('RASHIDA BEGUM');
    expect(createRes.body.emergencyContactName).toBe('TARIQ MEHMOOD');
    expect(createRes.body.secondaryEmergencyRelation).toBe('AUNT');
    expect(createRes.body.nationality).toBe('PAKISTANI');
    expect(createRes.body.maritalStatus).toBe('SINGLE');
    expect(createRes.body.referenceRelation).toBe('FORMER MANAGER');
    expect(createRes.body.photoDataUrl).toBe(samplePhotoDataUrl);

    const accountsRole = await prisma.role.findFirst({
      where: { name: 'Accounts User' },
      select: { id: true }
    });
    expect(accountsRole?.id).toBeTruthy();

    const linkedUserRes = await (await api())
      .post('/api/users')
      .set('Authorization', `Bearer ${token}`)
      .send({
        username: `empdetail${Date.now().toString().slice(-6)}`,
        fullName: 'AQSA NASEER LOGIN',
        password: 'Pass@12345',
        roleIds: [accountsRole!.id],
        shopIds: [mainShopId]
      })
      .expect(201);

    const updateRes = await (await api())
      .put(`/api/hr/employees/${createRes.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        userId: linkedUserRes.body.id,
        fullName: 'Aqsa Naseer',
        phone: '0300-1112233',
        email: 'aqsa.naseer@example.com',
        photoDataUrl: '',
        cnic: '35202-1234567-8',
        cnicExpiryDate: new Date('2034-06-30').toISOString(),
        dateOfBirth: new Date('1996-03-14').toISOString(),
        address: 'House 22, Main Bazar',
        fatherName: 'Naseer Ahmad',
        fatherPhone: '0301-2223344',
        motherName: 'Rashida Begum',
        motherPhone: '0302-3334455',
        siblingContactNumbers: 'BROTHER 0303-4445566',
        emergencyContactName: 'Tariq Mehmood',
        emergencyContactPhone: '0305-6667788',
        emergencyContactRelation: 'UNCLE',
        secondaryEmergencyName: 'Shazia Tariq',
        secondaryEmergencyPhone: '0306-7778899',
        secondaryEmergencyRelation: 'AUNT',
        nationality: 'Pakistani',
        maritalStatus: 'Married',
        bloodGroup: 'B+',
        educationSummary: 'MBA',
        previousEmploymentSummary: '4 YEARS HR OPERATIONS EXPERIENCE',
        referenceName: 'Kamran Asif',
        referencePhone: '0307-1112233',
        referenceRelation: 'HR DIRECTOR',
        medicalNotes: 'ALLERGY NOTE UPDATED',
        notes: 'VERIFIED ON SECOND PASS',
        department: 'HR',
        designation: 'HR OFFICER',
        compensationType: 'SALARY',
        basicSalary: 32000,
        dailyWage: 0,
        targetMode: 'NONE',
        targetServiceSelectionMode: 'COMBINED',
        targetServiceTypeIds: [],
        targetValue: null,
        attendanceWeightPercent: 100,
        targetWeightPercent: 0,
        isActive: true,
        useInSalesManagerDropdown: false,
        joinDate: new Date('2024-01-10').toISOString()
      })
      .expect(200);

    expect(updateRes.body.address).toBe('HOUSE 22, MAIN BAZAR');
    expect(dayjs(updateRes.body.cnicExpiryDate).format('YYYY-MM-DD')).toBe('2034-06-30');
    expect(updateRes.body.siblingContactNumbers).toContain('0303-4445566');
    expect(updateRes.body.maritalStatus).toBe('MARRIED');
    expect(updateRes.body.educationSummary).toBe('MBA');
    expect(updateRes.body.medicalNotes).toBe('ALLERGY NOTE UPDATED');
    expect(updateRes.body.notes).toBe('VERIFIED ON SECOND PASS');
    expect(updateRes.body.photoDataUrl).toBeNull();
    expect(updateRes.body.user?.id).toBe(linkedUserRes.body.id);
  });

  it('Store and delete employee document attachments from HR records', async () => {
    const employeeCreateRes = await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo: `EMP-DOC-${Date.now().toString().slice(-6)}`,
        fullName: 'Bilal Tariq',
        department: 'HR',
        designation: 'HR ASSISTANT',
        basicSalary: 28000,
        joinDate: new Date('2025-02-01').toISOString()
      })
      .expect(201);

    const samplePdfDataUrl = 'data:application/pdf;base64,JVBERi0xLjQKJcTl8uXrp/Og0MTGCjEgMCBvYmoKPDwvVHlwZS9DYXRhbG9nPj4KZW5kb2JqCnRyYWlsZXIKPDw+PgolJUVPRg==';

    const createDocumentRes = await (await api())
      .post(`/api/hr/employees/${employeeCreateRes.body.id}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        documentType: 'CV',
        title: 'Updated CV',
        fileName: 'bilal-tariq-cv.pdf',
        mimeType: 'application/pdf',
        fileDataUrl: samplePdfDataUrl,
        expiryDate: new Date('2029-01-15').toISOString(),
        notes: 'Latest recruitment copy'
      })
      .expect(201);

    expect(createDocumentRes.body.documentType).toBe('CV');
    expect(createDocumentRes.body.title).toBe('UPDATED CV');
    expect(createDocumentRes.body.fileName).toBe('bilal-tariq-cv.pdf');
    expect(dayjs(createDocumentRes.body.expiryDate).format('YYYY-MM-DD')).toBe('2029-01-15');

    const listDocumentsRes = await (await api())
      .get(`/api/hr/employees/${employeeCreateRes.body.id}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(Array.isArray(listDocumentsRes.body)).toBe(true);
    expect(listDocumentsRes.body).toHaveLength(1);
    expect(listDocumentsRes.body[0].mimeType).toBe('application/pdf');
    expect(listDocumentsRes.body[0].fileDataUrl).toBe(samplePdfDataUrl);
    expect(dayjs(listDocumentsRes.body[0].expiryDate).format('YYYY-MM-DD')).toBe('2029-01-15');

    await (await api())
      .delete(`/api/hr/employees/${employeeCreateRes.body.id}/documents/${createDocumentRes.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const listAfterDeleteRes = await (await api())
      .get(`/api/hr/employees/${employeeCreateRes.body.id}/documents`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(listAfterDeleteRes.body).toEqual([]);
  });

  it('Surfaces employee document risk in the exception center for HR-authorized users', async () => {
    const employeeNo = `EMP-RISK-${Date.now().toString().slice(-6)}`;

    await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo,
        fullName: 'Risk Employee',
        department: 'HR',
        designation: 'HR OFFICER',
        basicSalary: 30000,
        joinDate: new Date('2025-01-10').toISOString()
      })
      .expect(201);

    const exceptionsRes = await (await api())
      .get('/api/dashboard/exceptions')
      .query({ shopIds: [mainShopId], limit: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const employeeDocumentException = exceptionsRes.body.items.find(
      (item: any) => item.kind === 'EMPLOYEE_DOCUMENT_RISK' && String(item.title).includes(employeeNo)
    );

    expect(employeeDocumentException).toBeTruthy();
    expect(String(employeeDocumentException.metricLabel || '')).toMatch(/missing|expired|expiring/i);
  });

  it('Allows exception owner assignment, snooze, reopen, and resolve workflow', async () => {
    const employeeNo = `EMP-WF-${Date.now().toString().slice(-6)}`;

    await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo,
        fullName: 'Workflow Employee',
        department: 'HR',
        designation: 'HR OFFICER',
        basicSalary: 28000,
        joinDate: new Date('2025-02-15').toISOString()
      })
      .expect(201);

    const exceptionsRes = await (await api())
      .get('/api/dashboard/exceptions')
      .query({ shopIds: [mainShopId], limit: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const employeeDocumentException = exceptionsRes.body.items.find(
      (item: any) => item.kind === 'EMPLOYEE_DOCUMENT_RISK' && String(item.title).includes(employeeNo)
    );

    expect(employeeDocumentException).toBeTruthy();

    const ownerCandidatesRes = await (await api())
      .get('/api/dashboard/exceptions/owner-candidates')
      .query({
        exceptionKey: employeeDocumentException.id,
        kind: employeeDocumentException.kind,
        shopId: employeeDocumentException.shopId
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(ownerCandidatesRes.body.candidates.length).toBeGreaterThan(0);
    const ownerCandidateId = String(ownerCandidatesRes.body.candidates[0].id);

    await (await api())
      .patch('/api/dashboard/exceptions/assign')
      .set('Authorization', `Bearer ${token}`)
      .send({
        exceptionKey: employeeDocumentException.id,
        kind: employeeDocumentException.kind,
        shopId: employeeDocumentException.shopId,
        assignedToUserId: ownerCandidateId,
        note: 'Assigned for HR cleanup'
      })
      .expect(200);

    const snoozedUntil = dayjs().add(1, 'day').toISOString();

    await (await api())
      .patch('/api/dashboard/exceptions/snooze')
      .set('Authorization', `Bearer ${token}`)
      .send({
        exceptionKey: employeeDocumentException.id,
        kind: employeeDocumentException.kind,
        shopId: employeeDocumentException.shopId,
        snoozedUntil,
        reason: 'Waiting for employee documents'
      })
      .expect(200);

    const snoozedRes = await (await api())
      .get('/api/dashboard/exceptions')
      .query({ shopIds: [mainShopId], limit: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const snoozedItem = snoozedRes.body.snoozedItems.find((item: any) => item.id === employeeDocumentException.id);
    expect(snoozedItem).toBeTruthy();
    expect(snoozedItem.workflowStatus).toBe('SNOOZED');
    expect(snoozedItem.assignedTo?.id).toBe(ownerCandidateId);
    expect(snoozedRes.body.summary.states.SNOOZED).toBeGreaterThan(0);

    await (await api())
      .patch('/api/dashboard/exceptions/reopen')
      .set('Authorization', `Bearer ${token}`)
      .send({
        exceptionKey: employeeDocumentException.id,
        kind: employeeDocumentException.kind,
        shopId: employeeDocumentException.shopId
      })
      .expect(200);

    const reopenedRes = await (await api())
      .get('/api/dashboard/exceptions')
      .query({ shopIds: [mainShopId], limit: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const reopenedItem = reopenedRes.body.items.find((item: any) => item.id === employeeDocumentException.id);
    expect(reopenedItem).toBeTruthy();
    expect(reopenedItem.workflowStatus).toBe('OPEN');
    expect(reopenedItem.assignedTo?.id).toBe(ownerCandidateId);

    await (await api())
      .patch('/api/dashboard/exceptions/resolve')
      .set('Authorization', `Bearer ${token}`)
      .send({
        exceptionKey: employeeDocumentException.id,
        kind: employeeDocumentException.kind,
        shopId: employeeDocumentException.shopId,
        note: 'Employee documents verified and completed'
      })
      .expect(200);

    const resolvedRes = await (await api())
      .get('/api/dashboard/exceptions')
      .query({ shopIds: [mainShopId], limit: 100 })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const resolvedItem = resolvedRes.body.resolvedItems.find((item: any) => item.id === employeeDocumentException.id);
    expect(resolvedItem).toBeTruthy();
    expect(resolvedItem.workflowStatus).toBe('RESOLVED');
    expect(String(resolvedItem.workflowNote || '')).toMatch(/verified and completed/i);
    expect(resolvedRes.body.summary.states.RESOLVED).toBeGreaterThan(0);
  });

  it('Surfaces grouped reminders and supports snooze, reopen, and dismiss workflow', async () => {
    const employeeNo = `EMP-RM-${Date.now().toString().slice(-6)}`;
    const reminderDigits = `${Date.now()}`.slice(-7);

    await (await api())
      .post('/api/hr/employees')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        employeeNo,
        fullName: 'Reminder Workflow Employee',
        department: 'HR',
        designation: 'HR OFFICER',
        basicSalary: 35000,
        joinDate: new Date('2025-03-01').toISOString()
      })
      .expect(201);

    const retentionCustomerRes = await (await api())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        code: `CUS-RM-${reminderDigits}`,
        businessName: 'Reminder Retention Customer',
        fullName: 'Reminder Retention Customer',
        phone: `03${reminderDigits.slice(0, 2)}-${reminderDigits.padStart(7, '0')}`,
        address: 'Retention reminder desk',
        region: 'MAIN',
        salesManagerName: 'FOLLOW UP'
      })
      .expect(201);

    await prisma.complaint.create({
      data: {
        shopId: mainShopId,
        customerName: 'REMINDER RETENTION CUSTOMER',
        contactNumber: retentionCustomerRes.body.phone,
        messageBody: 'CUSTOMER STILL WAITING FOR FOLLOW-UP',
        status: 'OPEN',
        createdAt: dayjs().subtract(4, 'day').toDate()
      }
    });

    const remindersRes = await (await api())
      .get('/api/dashboard/reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const employeeDocsReminder = remindersRes.body.items.find(
      (item: any) => item.kind === 'EMPLOYEE_DOCUMENTS' && item.shopId === mainShopId
    );
    expect(employeeDocsReminder).toBeTruthy();
    expect(String(employeeDocsReminder.openRoute || '')).toContain('/hr?');
    expect(String(employeeDocsReminder.openRoute || '')).toContain('docStatus=needs_attention');

    const customerRetentionReminder = remindersRes.body.items.find(
      (item: any) => item.kind === 'CUSTOMER_RETENTION' && item.shopId === mainShopId
    );
    expect(customerRetentionReminder).toBeTruthy();
    expect(String(customerRetentionReminder.openRoute || '')).toContain('/communications?');
    expect(String(customerRetentionReminder.openRoute || '')).toContain('complaintView=FOLLOW_UP');

    const overdueOrderRes = await (await api())
      .post('/api/purchases/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: mainShopId,
        supplierId,
        items: [{ partId, quantity: 1, unitCost: 15 }]
      })
      .expect(201);

    await (await api())
      .post(`/api/purchases/orders/${overdueOrderRes.body.id}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        ahlOrderNo: `AHL-RM-${Date.now()}`,
        paymentMethod: 'BANK_TRANSFER'
      })
      .expect(200);

    await prisma.purchaseOrder.update({
      where: { id: overdueOrderRes.body.id },
      data: {
        submittedAt: dayjs().subtract(3, 'day').toDate()
      }
    });

    const remindersWithPurchaseDelayRes = await (await api())
      .get('/api/dashboard/reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const purchaseDelayReminder = remindersWithPurchaseDelayRes.body.items.find(
      (item: any) => item.kind === 'PURCHASE_RECEIPT_DELAY' && item.shopId === mainShopId
    );
    expect(purchaseDelayReminder).toBeTruthy();
    expect(String(purchaseDelayReminder.openRoute || '')).toContain('/finance?');
    expect(String(purchaseDelayReminder.openRoute || '')).toContain('workspace=ledgers');
    expect(String(purchaseDelayReminder.openRoute || '')).toContain('vendorPositionMode=OPEN');
    expect(String(purchaseDelayReminder.openRoute || '')).toContain('vendorSupplierKey=');

    const snoozedUntil = dayjs().add(1, 'day').toISOString();

    await (await api())
      .patch('/api/dashboard/reminders/snooze')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reminderKey: employeeDocsReminder.id,
        snoozedUntil,
        reason: 'Waiting for HR documents to arrive'
      })
      .expect(200);

    const snoozedRes = await (await api())
      .get('/api/dashboard/reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const snoozedItem = snoozedRes.body.snoozedItems.find((item: any) => item.id === employeeDocsReminder.id);
    expect(snoozedItem).toBeTruthy();
    expect(snoozedItem.workflowStatus).toBe('SNOOZED');

    await (await api())
      .patch('/api/dashboard/reminders/reopen')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reminderKey: employeeDocsReminder.id
      })
      .expect(200);

    const reopenedRes = await (await api())
      .get('/api/dashboard/reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const reopenedItem = reopenedRes.body.items.find((item: any) => item.id === employeeDocsReminder.id);
    expect(reopenedItem).toBeTruthy();
    expect(reopenedItem.workflowStatus).toBe('OPEN');

    await (await api())
      .patch('/api/dashboard/reminders/dismiss')
      .set('Authorization', `Bearer ${token}`)
      .send({
        reminderKey: employeeDocsReminder.id,
        note: 'Handled outside the system for now'
      })
      .expect(200);

    const dismissedRes = await (await api())
      .get('/api/dashboard/reminders')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const dismissedItem = dismissedRes.body.dismissedItems.find((item: any) => item.id === employeeDocsReminder.id);
    expect(dismissedItem).toBeTruthy();
    expect(dismissedItem.workflowStatus).toBe('DISMISSED');
    expect(String(dismissedItem.dismissalNote || '')).toMatch(/outside the system/i);
  });

  it('Allow service part model compatibility checks to match legacy uppercase applicable model tags', async () => {
    expect(servicePartId).toBeTruthy();

    await ensureTodayAttendanceSubmitted(serviceShopId);

    await prisma.part.update({
      where: { id: servicePartId },
      data: { applicableModels: ['CDDREAM', 'CD70', 'PRIDOR'] }
    });

    const customerId = await createServiceTestCustomer('Legacy Model Compatibility');
    const platformId = await getAvailableServicePlatformId();

    const bookingRes = await (await api())
      .post('/api/services/bookings')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId: serviceShopId,
        customerId,
        serviceTypeId,
        vehicleModel: 'PRIDOR',
        preferredDate: new Date().toISOString(),
        source: 'MANUAL'
      })
      .expect(201);

    const jobCardRes = await (await api())
      .post(`/api/services/bookings/${bookingRes.body.id}/generate-job-card`)
      .set('Authorization', `Bearer ${token}`)
      .send({})
      .expect(201);

    await (await api())
      .patch(`/api/services/jobs/${jobCardRes.body.id}/assign-platform`)
      .set('Authorization', `Bearer ${token}`)
      .send({ platformId })
      .expect(200);

    await (await api())
      .post(`/api/services/jobs/${jobCardRes.body.id}/parts`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        partId: servicePartId,
        quantity: 1
      })
      .expect(201);
  });

  it('Surface customer retention follow-up for inactivity, warranty expiry, and open complaints', async () => {
    const seedPart = await prisma.part.findUnique({
      where: { id: partId },
      select: {
        id: true,
        salePrice: true
      }
    });
    expect(seedPart?.id).toBeTruthy();

    const retentionCustomerRes = await (await api())
      .post('/api/customers')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        businessName: `RETENTION TEST ${Date.now()}`,
        fullName: 'RETENTION CONTACT',
        phone: `03${Date.now().toString().slice(-2)}-${Date.now().toString().slice(-7)}`,
        cnic: `12345-${Date.now().toString().slice(-7)}-1`,
        address: 'RETENTION MARKET',
        region: 'RETENTION',
        salesManagerName: 'DESK'
      })
      .expect(201);

    const retentionCustomerId = retentionCustomerRes.body.id as string;
    const oldActivityDate = dayjs().subtract(120, 'day').toDate();

    const saleRes = await (await api())
      .post('/api/sales')
      .set('Authorization', `Bearer ${token}`)
      .send({
        shopId,
        customerId: retentionCustomerId,
        invoiceType: 'QUICK',
        pricingMode: 'RETAIL',
        paidTotal: Number(seedPart?.salePrice ?? 0),
        items: [{ partId, quantity: 1 }]
      })
      .expect(201);

    await prisma.sale.update({
      where: { id: saleRes.body.id },
      data: { saleDate: oldActivityDate }
    });

    await prisma.warranty.create({
      data: {
        shopId,
        customerId: retentionCustomerId,
        partId,
        startDate: oldActivityDate,
        endDate: dayjs().add(10, 'day').toDate(),
        status: 'ACTIVE',
        notes: 'Retention warranty follow-up'
      }
    });

    await prisma.complaint.create({
      data: {
        shopId,
        customerName: 'RETENTION CONTACT',
        contactNumber: retentionCustomerRes.body.phone,
        messageBody: 'CUSTOMER STILL WAITING FOR FOLLOW-UP',
        status: 'OPEN',
        createdAt: dayjs().subtract(4, 'day').toDate()
      }
    });

    const retentionRes = await (await api())
      .get('/api/customers/retention')
      .query({
        shopId,
        inactiveDays: 90,
        warrantyDays: 30,
        complaintHours: 48
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const matchedRow = retentionRes.body.rows.find((row: any) => row.customerId === retentionCustomerId);
    expect(matchedRow).toBeTruthy();
    expect(matchedRow.reasons.some((reason: any) => reason.key === 'INACTIVE')).toBe(true);
    expect(matchedRow.reasons.some((reason: any) => reason.key === 'WARRANTY_EXPIRING')).toBe(true);
    expect(matchedRow.reasons.some((reason: any) => reason.key === 'OPEN_COMPLAINT')).toBe(true);
    expect(matchedRow.highestPriority).toBe('HIGH');
    expect(Number(matchedRow.openComplaintCount ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(matchedRow.upcomingWarrantyCount ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(matchedRow.daysSinceActivity ?? 0)).toBeGreaterThanOrEqual(90);
    expect(Number(retentionRes.body.summary.atRiskCustomers ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(retentionRes.body.summary.highPriorityCustomers ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('Surface forecasted reorder planning from recent outbound demand', async () => {
    const category = await prisma.partCategory.findFirst({
      where: { shopId: mainShopId },
      select: { id: true }
    });
    expect(category?.id).toBeTruthy();

    const suffix = Date.now().toString().slice(-8);
    const forecastPart = await prisma.part.create({
      data: {
        shopId: mainShopId,
        categoryId: String(category?.id),
        code: `FRC-${suffix}`,
        uniquePartId: `FRC-${suffix}`,
        name: `FORECAST PART ${suffix}`,
        purchasePrice: 100,
        salePrice: 140,
        wholesalePrice: 130,
        reorderLevel: 5,
        vendorType: 'MARKET',
        warrantyApplicable: true,
        warrantyMonths: 3,
        applicableModels: []
      }
    });

    await prisma.inventoryStock.create({
      data: {
        shopId: mainShopId,
        partId: forecastPart.id,
        quantity: 22,
        reserved: 0
      }
    });

    await prisma.inventoryTransaction.create({
      data: {
        shopId: mainShopId,
        partId: forecastPart.id,
        txnType: 'SALE_OUT',
        quantity: 18,
        referenceType: 'SALE_FORECAST_TEST',
        referenceId: `forecast-${suffix}`,
        notes: 'Forecast test demand',
        createdAt: dayjs().subtract(3, 'day').toDate()
      }
    });

    const forecastRes = await (await api())
      .get('/api/inventory/reorder-forecast')
      .query({
        shopId: mainShopId,
        lookbackDays: 30,
        coverageDays: 30
      })
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const matchedRow = forecastRes.body.rows.find((row: any) => row.partId === forecastPart.id);
    expect(matchedRow).toBeTruthy();
    expect(matchedRow.state).toBe('PLAN_NOW');
    expect(Number(matchedRow.lookbackDemandQty ?? 0)).toBe(18);
    expect(Number(matchedRow.salesDemandQty ?? 0)).toBe(18);
    expect(Number(matchedRow.suggestedOrderQty ?? 0)).toBeGreaterThan(0);
    expect(Number(forecastRes.body.summary.actionableRows ?? 0)).toBeGreaterThanOrEqual(1);
    expect(Number(forecastRes.body.summary.planNowRows ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it('Allow users to edit their own username', async () => {
    const renamedUsername = `accounts${Date.now().toString().slice(-6)}`;

    const profileRes = await (await api())
      .patch('/api/auth/profile')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        username: renamedUsername
      })
      .expect(200);

    expect(profileRes.body.username).toBe(renamedUsername);
    accountsUsername = renamedUsername;

    const reloginRes = await (await api())
      .post('/api/auth/login')
      .send({ username: accountsUsername, password: 'Pass@12345' })
      .expect(200);

    expect(reloginRes.body.user.username).toBe(renamedUsername);
    accountsUserToken = reloginRes.body.token;
  });

  it('Allow users to change their own password', async () => {
    const nextPassword = 'Pass@12345-NEW';

    await (await api())
      .post('/api/auth/reset-password')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        oldPassword: 'Pass@12345',
        newPassword: nextPassword
      })
      .expect(200);

    const reloginRes = await (await api())
      .post('/api/auth/login')
      .send({ username: accountsUsername, password: nextPassword })
      .expect(200);

    expect(reloginRes.body.user.username).toBe(accountsUsername);
    accountsUserToken = reloginRes.body.token;

    await (await api())
      .post('/api/auth/reset-password')
      .set('Authorization', `Bearer ${accountsUserToken}`)
      .send({
        oldPassword: nextPassword,
        newPassword: 'Pass@12345'
      })
      .expect(200);

    const restoreReloginRes = await (await api())
      .post('/api/auth/login')
      .send({ username: accountsUsername, password: 'Pass@12345' })
      .expect(200);

    accountsUserToken = restoreReloginRes.body.token;
  });
});
