import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { UserStatus } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { ROLE_DEFAULTS } from '../src/utils/permissions.js';

const showroomUsers = [
  {
    username: 'shaban',
    fullName: 'Shaban',
    email: 'shaban@ghaffarhonda.local',
    password: 'Shaban@123',
    roles: ['Showroom Operations', 'Showroom STC Officer']
  },
  {
    username: 'mudassir',
    fullName: 'Mudassir',
    email: 'mudassir@ghaffarhonda.local',
    password: 'Mudassir@123',
    roles: ['Showroom Installments']
  },
  {
    username: 'zohaib',
    fullName: 'Zohaib',
    email: 'zohaib@ghaffarhonda.local',
    password: 'Zohaib@123',
    roles: ['Showroom Corporate']
  }
];

async function ensureBuiltInRoleDefaults() {
  const permissionKeys = Array.from(new Set(Object.values(ROLE_DEFAULTS).flat()));
  for (const key of permissionKeys) {
    await prisma.permission.upsert({
      where: { key },
      create: { key, name: key },
      update: {}
    });
  }

  const permissions = await prisma.permission.findMany({
    where: { key: { in: permissionKeys } },
    select: { id: true, key: true }
  });
  const permissionIdByKey = new Map(permissions.map((permission) => [permission.key, permission.id]));

  for (const [roleName, keys] of Object.entries(ROLE_DEFAULTS)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      create: { name: roleName, isSystem: true },
      update: { isSystem: true }
    });

    const permissionIds = keys
      .map((key) => permissionIdByKey.get(key))
      .filter((permissionId): permissionId is string => Boolean(permissionId));

    if (permissionIds.length) {
      await prisma.rolePermission.createMany({
        data: permissionIds.map((permissionId) => ({ roleId: role.id, permissionId })),
        skipDuplicates: true
      });
    }
  }
}

async function ensureShowroomShop() {
  return prisma.shop.upsert({
    where: { code: '3S' },
    create: {
      code: '3S',
      name: 'Ghaffar Honda Center 3S Showroom',
      address: '3S Showroom',
      phone: '+10000000005',
      email: 'showroom@bmp.local',
      supportsWholesalePricing: false,
      supportsPurchasing: false,
      supportsSales: false,
      supportsServices: false,
      supportsShowroom: true,
      maxPlatforms: 0
    },
    update: {
      supportsWholesalePricing: false,
      supportsPurchasing: false,
      supportsSales: false,
      supportsServices: false,
      supportsShowroom: true,
      maxPlatforms: 0
    },
    select: { id: true, code: true, name: true }
  });
}

async function syncShowroomUsers() {
  await ensureBuiltInRoleDefaults();
  const showroomShop = await ensureShowroomShop();

  for (const item of showroomUsers) {
    const passwordHash = await bcrypt.hash(item.password, 10);
    const existingUser = await prisma.user.findFirst({
      where: { OR: [{ username: item.username }, { email: item.email }] },
      select: { id: true }
    });

    const user = existingUser
      ? await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            username: item.username,
            fullName: item.fullName,
            email: item.email,
            passwordHash,
            status: UserStatus.ACTIVE,
            roleProfileId: null,
            moduleAccessCustom: [],
            approvalAccessCustom: [],
            financeAccessCustom: [],
            reportAccessCustom: [],
            aiAccessCustom: []
          },
          select: { id: true, username: true }
        })
      : await prisma.user.create({
          data: {
            username: item.username,
            fullName: item.fullName,
            email: item.email,
            passwordHash,
            status: UserStatus.ACTIVE
          },
          select: { id: true, username: true }
        });

    const roles = await prisma.role.findMany({
      where: { name: { in: item.roles } },
      select: { id: true, name: true }
    });
    if (roles.length !== item.roles.length) {
      const found = new Set(roles.map((role) => role.name));
      const missing = item.roles.filter((roleName) => !found.has(roleName));
      throw new Error(`Missing showroom role(s): ${missing.join(', ')}`);
    }

    await prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: user.id } });
      await tx.userShop.deleteMany({ where: { userId: user.id } });
      await tx.userRole.createMany({
        data: roles.map((role) => ({ userId: user.id, roleId: role.id })),
        skipDuplicates: true
      });
      await tx.userShop.create({
        data: { userId: user.id, shopId: showroomShop.id }
      });
    });

    console.log(`Synced ${user.username} for ${showroomShop.code} - ${showroomShop.name}`);
  }
}

syncShowroomUsers()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
