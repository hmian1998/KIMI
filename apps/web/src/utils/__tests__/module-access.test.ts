import { describe, expect, it } from 'vitest';
import type { AuthUser, Shop } from '../../types';
import { canAccessModule } from '../module-access';

const baseShop: Shop = {
  id: 'shop-1',
  code: 'GHC',
  name: 'Ghaffar Honda Center',
  supportsWholesalePricing: false,
  supportsPurchasing: true,
  supportsSales: true,
  supportsServices: true,
  supportsShowroom: false,
  maxPlatforms: 0
};

const showroomShop: Shop = {
  ...baseShop,
  id: 'shop-3s',
  code: '3S',
  name: 'Ghaffar Honda Center 3S Showroom',
  supportsPurchasing: false,
  supportsSales: false,
  supportsServices: false,
  supportsShowroom: true
};

const adminUser: AuthUser = {
  id: 'admin',
  username: 'admin',
  fullName: 'System Administrator',
  roles: ['System Admin'],
  permissions: [
    'customers.manage',
    'sales.manage',
    'showroom.manage',
    'service.manage',
    'inventory.manage',
    'transfer.manage',
    'purchase.manage',
    'warranty.manage',
    'accounts.manage',
    'reports.view',
    'settings.manage'
  ],
  shopIds: [baseShop.id, showroomShop.id],
  aiAccess: [],
  moduleAccess: ['showroom'],
  approvalAccess: [],
  reportAccess: [],
  financeAccess: []
};

const showroomUser: AuthUser = {
  ...adminUser,
  id: 'showroom-user',
  username: 'showroom-user',
  fullName: 'Showroom User',
  roles: ['Showroom Sales'],
  moduleAccess: ['showroom'],
  permissions: ['showroom.manage']
};

describe('canAccessModule', () => {
  it('does not trap System Admin inside imported limited module access', () => {
    expect(canAccessModule('/sales', adminUser, baseShop)).toBe(true);
    expect(canAccessModule('/services', adminUser, baseShop)).toBe(true);
    expect(canAccessModule('/inventory', adminUser, baseShop)).toBe(true);
    expect(canAccessModule('/showroom', adminUser, showroomShop)).toBe(true);
  });

  it('keeps non-admin showroom users limited to showroom modules', () => {
    expect(canAccessModule('/showroom', showroomUser, showroomShop)).toBe(true);
    expect(canAccessModule('/sales', showroomUser, baseShop)).toBe(false);
    expect(canAccessModule('/inventory', showroomUser, showroomShop)).toBe(false);
  });
});
