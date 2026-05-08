import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { DashboardPage } from '../DashboardPage';
import { SalesPage } from '../SalesPage';
import { ServicesPage } from '../ServicesPage';
import { FinancePage } from '../FinancePage';

const { mockGet, mockPost, mockPatch, mockDelete, mockPut, authState } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPost: vi.fn(),
  mockPatch: vi.fn(),
  mockDelete: vi.fn(),
  mockPut: vi.fn(),
  authState: {
    user: {
      id: 'user-1',
      username: 'admin',
      fullName: 'System Admin',
      roles: ['System Admin'],
      permissions: ['sales.manage', 'service.manage', 'inventory.manage', 'accounts.manage'],
      shopIds: ['shop-main', 'shop-ghs'],
      moduleAccess: [],
      approvalAccess: []
    },
    token: 'token',
    shops: [
      {
        id: 'shop-main',
        code: 'MAIN',
        name: 'Main Store',
        supportsWholesalePricing: true,
        supportsPurchasing: true,
        supportsSales: true,
        supportsServices: false,
        maxPlatforms: 0
      },
      {
        id: 'shop-ghs',
        code: 'GHS',
        name: 'GHS Service Shop',
        supportsWholesalePricing: false,
        supportsPurchasing: false,
        supportsSales: true,
        supportsServices: true,
        maxPlatforms: 14
      }
    ],
    selectedShopId: 'shop-main',
    setSelectedShopId: vi.fn(),
    analyticsShopIds: ['shop-main'],
    setAnalyticsShopIds: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    reloadShops: vi.fn()
  }
}));

vi.mock('../../api/client', () => ({
  api: {
    get: mockGet,
    post: mockPost,
    patch: mockPatch,
    delete: mockDelete,
    put: mockPut,
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() }
    }
  },
  getApiErrorMessage: () => 'Request failed'
}));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => authState
}));

vi.mock('../../components/ServiceDailySheetDrawer', () => ({
  ServiceDailySheetDrawer: () => null
}));

vi.mock('../../utils/print', () => ({
  openPrintDocument: vi.fn(),
  createPrintWindow: vi.fn(() => window),
  buildApiUrl: vi.fn((path: string) => path)
}));

function buildGetResponse(url: string) {
  const mainShop = authState.shops[0];

  if (url.includes('/shops')) {
    return { data: authState.shops };
  }

  if (url.includes('/dashboard/admin')) {
    return {
      data: {
        month: '2026-04',
        shops: 2,
        users: 1,
        salesCount: 0,
        salesNet: 0,
        purchaseCount: 0,
        purchaseNet: 0,
        serviceJobs: 0,
        lowStockItems: 0,
        pendingTransfers: 0,
        perShop: authState.shops.map((shop) => ({
          shopId: shop.id,
          shopCode: shop.code,
          shopName: shop.name,
          supportsSales: shop.supportsSales,
          supportsPurchasing: shop.supportsPurchasing,
          supportsServices: shop.supportsServices,
          salesCount: 0,
          salesValue: 0,
          purchaseCount: 0,
          purchaseValue: 0,
          openServiceJobs: 0,
          lowStockItems: 0,
          pendingTransfers: 0
        }))
      }
    };
  }

  if (url.includes('/dashboard/shop/')) {
    return {
      data: {
        shopId: mainShop.id,
        shopCode: mainShop.code,
        shopName: mainShop.name,
        month: '2026-04',
        salesCount: 0,
        salesValue: 0,
        purchaseCount: 0,
        purchaseValue: 0,
        openServiceJobs: 0,
        lowStockItems: 0,
        pendingTransfers: 0,
        payrollCount: 0,
        payrollValue: 0,
        purchaseDraftCount: 0,
        purchaseSubmittedCount: 0,
        purchasePartialReceivedCount: 0
      }
    };
  }

  if (url.includes('/dashboard/approvals')) {
    return {
      data: {
        generatedAt: '2026-04-23T10:00:00.000Z',
        summary: {
          total: 0,
          priorities: { high: 0, medium: 0, low: 0 },
          kinds: []
          // Intentionally omit `escalations` to match the older live payload
          // that caused the white-screen regression.
        },
        items: []
      }
    };
  }

  if (url.includes('/dashboard/warranty-review-queue')) {
    return {
      data: {
        generatedAt: '2026-04-23T10:00:00.000Z',
        summary: {
          total: 0,
          priorities: { high: 0, medium: 0, low: 0 },
          kinds: []
        },
        items: []
      }
    };
  }

  if (url.includes('/dashboard/approval-duplicates')) {
    return {
      data: {
        summary: {
          total: 0,
          kinds: []
        },
        items: []
      }
    };
  }

  if (url.includes('/dashboard/exceptions')) {
    return {
      data: {
        generatedAt: '2026-04-23T10:00:00.000Z',
        summary: {
          total: 0,
          priorities: { high: 0, medium: 0, low: 0 },
          kinds: [],
          states: { OPEN: 0, SNOOZED: 0, RESOLVED: 0 },
          buckets: {
            OPERATIONS_BLOCKER: 0,
            REVENUE_AT_RISK: 0,
            SUPPLY_RISK: 0,
            VENDOR_EXPOSURE: 0
          },
          focus: []
        },
        items: [],
        snoozedItems: [],
        resolvedItems: []
      }
    };
  }

  if (url.includes('/finance/account-heads')) {
    return { data: [] };
  }

  if (url.includes('/finance/transactions')) {
    return { data: [] };
  }

  if (url.includes('/finance/summary')) {
    return {
      data: {
        incomeTotal: 0,
        expenseTotal: 0,
        net: 0,
        receivableTotal: 0,
        payableTotal: 0,
        receivableAccountCount: 0,
        payableOrderCount: 0
      }
    };
  }

  if (url.includes('/finance/daily-closings')) {
    return { data: [] };
  }

  if (url.includes('/finance/daily-closing')) {
    return {
      data: {
        closingDate: '2026-04-08',
        previousClosingAmount: 0,
        systemOpeningAmount: 0,
        openingAmount: 0,
        income: { cash: 0, card: 0, onlineTransfer: 0, total: 0 },
        expenseTotal: 0,
        closingAmount: 0,
        invoiceCounts: { service: 0, sale: 0, total: 0 },
        transfers: { toMMM: 0, toMHM: 0, toCashAdmin: 0, allocatedTotal: 0, unallocated: 0 },
        pettyCashBalance: 0,
        tomorrowOpeningAmount: 0,
        majorHeadBalances: {
          mmm: 0,
          mhm: 0,
          cashAdmin: 0,
          cashDrawer: 0,
          total: 0,
          totalTracked: 0
        },
        treasuryAccounts: [],
        supplierPaymentsToday: {
          mmm: 0,
          mhm: 0,
          cash: 0,
          cashAdmin: 0,
          total: 0
        },
        treasuryBalances: [],
        expenseHeads: [],
        pendingApprovalCount: 0,
        approvedCount: 0,
        rejectedCount: 0,
        approvedTodayCount: 0,
        entryCountToday: 0,
        entriesSavedToday: 0,
        todayRecordedTotal: 0
      }
    };
  }

  if (url.includes('/finance/credit-sales')) {
    return { data: [] };
  }

  if (url.includes('/finance/sale-payments')) {
    return { data: [] };
  }

  if (url.includes('/finance/payables')) {
    return { data: [] };
  }

  if (url.includes('/finance/purchase-payments')) {
    return { data: [] };
  }

  if (url.includes('/finance/treasury-balances')) {
    return {
      data: {
        asOf: '2026-04-08',
        groups: {
          cashDrawer: 0,
          cashAdmin: 0,
          mmm: 0,
          mhm: 0,
          totalMajor: 0,
          totalTracked: 0
        },
        accounts: []
      }
    };
  }

  if (url.includes('/finance/treasury-movements')) {
    return { data: [] };
  }

  if (url.includes('/finance/treasury-reconciliation')) {
    return {
      data: {
        asOf: '2026-04-08',
        summary: {
          closingAllocation: 0,
          operatingIn: 0,
          directReceive: 0,
          transferIn: 0,
          transferOut: 0,
          supplierPayments: 0,
          expenses: 0,
          otherOut: 0,
          balance: 0
        },
        rows: []
      }
    };
  }

  if (url.includes('/finance/customer-ledgers')) {
    return { data: [] };
  }

  if (url.includes('/finance/expense-context')) {
    return {
      data: {
        shop: { id: mainShop.id, code: mainShop.code, name: mainShop.name },
        fundingShop: { id: mainShop.id, code: mainShop.code, name: mainShop.name },
        heads: [],
        treasuryAccounts: []
      }
    };
  }

  if (url.includes('/finance/managed-shop-context')) {
    return {
      data: {
        shop: { id: mainShop.id, code: mainShop.code, name: mainShop.name },
        heads: [],
        treasuryAccounts: [],
        payables: []
      }
    };
  }

  if (url.includes('/finance/customer-advance-context')) {
    return {
      data: {
        shop: { id: mainShop.id, code: mainShop.code, name: mainShop.name },
        fundingShop: { id: mainShop.id, code: mainShop.code, name: mainShop.name },
        customers: [],
        fundingAccounts: [],
        receiptVoucherState: {
          moduleKey: 'CUSTOMER_PAYMENT_VOUCHER',
          label: 'Customer Payment Voucher',
          initialized: false,
          nextBookNo: null,
          nextPageNo: null,
          updatedAt: null
        }
      }
    };
  }

  return { data: [] };
}

beforeEach(() => {
  authState.selectedShopId = 'shop-main';
  mockGet.mockImplementation(async (url: string) => buildGetResponse(url));
  mockPost.mockResolvedValue({ data: {} });
  mockPatch.mockResolvedValue({ data: {} });
  mockDelete.mockResolvedValue({ data: {} });
  mockPut.mockResolvedValue({ data: {} });
});

describe('high-risk page smoke tests', () => {
  it('renders DashboardPage without crashing when approvals summary lacks escalations', async () => {
    authState.selectedShopId = 'shop-main';

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <DashboardPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });

  it('renders SalesPage without crashing', async () => {
    render(
      <MemoryRouter>
        <SalesPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Sales Management')).toBeInTheDocument();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });

  it('renders ServicesPage without crashing', async () => {
    authState.selectedShopId = 'shop-ghs';

    render(
      <MemoryRouter>
        <ServicesPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Service, Job Cards & Platform Management')).toBeInTheDocument();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });

  it('renders FinancePage without crashing', async () => {
    authState.selectedShopId = 'shop-main';

    render(
      <MemoryRouter>
        <FinancePage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Accounts & Finance')).toBeInTheDocument();
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
  });
});
