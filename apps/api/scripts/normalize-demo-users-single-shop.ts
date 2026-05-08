import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DEFAULT_PASSWORD = 'Pass@12345';

async function upsertDemoUser(input: {
  username: string;
  fullName: string;
  email: string;
  roles: string[];
  shopCodes: string[];
  passwordHash: string;
}) {
  const user = await prisma.user.upsert({
    where: { username: input.username },
    update: {
      fullName: input.fullName,
      email: input.email,
      passwordHash: input.passwordHash,
      status: 'ACTIVE'
    },
    create: {
      username: input.username,
      fullName: input.fullName,
      email: input.email,
      passwordHash: input.passwordHash,
      status: 'ACTIVE'
    }
  });

  const roleRows = await prisma.role.findMany({
    where: { name: { in: input.roles } },
    select: { id: true, name: true }
  });
  const shopRows = await prisma.shop.findMany({
    where: { code: { in: input.shopCodes } },
    select: { id: true, code: true }
  });

  await prisma.$transaction(async (tx) => {
    await tx.userRole.deleteMany({ where: { userId: user.id } });
    await tx.userShop.deleteMany({ where: { userId: user.id } });

    if (roleRows.length > 0) {
      await tx.userRole.createMany({
        data: roleRows.map((role) => ({
          userId: user.id,
          roleId: role.id
        }))
      });
    }

    if (shopRows.length > 0) {
      await tx.userShop.createMany({
        data: shopRows.map((shop) => ({
          userId: user.id,
          shopId: shop.id
        }))
      });
    }
  });
}

async function main() {
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  const specs = [
    { username: 'admin', fullName: 'System Administrator', email: 'admin@bmp.local', roles: ['System Admin'], shopCodes: ['MAIN', 'MH', 'GHS', 'GHC'] },
    { username: 'manager1', fullName: 'Main Store Manager', email: 'manager1@bmp.local', roles: ['Shop Manager'], shopCodes: ['MAIN'] },
    { username: 'manager2', fullName: 'MH Shop Manager', email: 'manager2@bmp.local', roles: ['Shop Manager'], shopCodes: ['MH'] },
    { username: 'manager3', fullName: 'GHS Service Manager', email: 'manager3@bmp.local', roles: ['Shop Manager'], shopCodes: ['GHS'] },
    { username: 'manager4', fullName: 'GHC Service Manager', email: 'manager4@bmp.local', roles: ['Shop Manager'], shopCodes: ['GHC'] },
    { username: 'sales1', fullName: 'Main Store Sales Officer', email: 'sales1@bmp.local', roles: ['Sales User'], shopCodes: ['MAIN'] },
    { username: 'sales2', fullName: 'MH Shop Sales Officer', email: 'sales2@bmp.local', roles: ['Sales User'], shopCodes: ['MH'] },
    { username: 'service1', fullName: 'Service Technician', email: 'service1@bmp.local', roles: ['Service Staff'], shopCodes: ['GHS'] },
    { username: 'service2', fullName: 'City Center Mechanic', email: 'service2@bmp.local', roles: ['Service Staff'], shopCodes: ['GHC'] },
    { username: 'inventory1', fullName: 'Main Store Inventory Controller', email: 'inventory1@bmp.local', roles: ['Inventory Staff'], shopCodes: ['MAIN'] },
    { username: 'inventory2', fullName: 'MH Shop Inventory Controller', email: 'inventory2@bmp.local', roles: ['Inventory Staff'], shopCodes: ['MH'] },
    { username: 'inventory3', fullName: 'GHS Inventory Controller', email: 'inventory3@bmp.local', roles: ['Inventory Staff'], shopCodes: ['GHS'] },
    { username: 'inventory4', fullName: 'GHC Inventory Controller', email: 'inventory4@bmp.local', roles: ['Inventory Staff'], shopCodes: ['GHC'] },
    { username: 'hr1', fullName: 'HR Manager', email: 'hr1@bmp.local', roles: ['HR Manager'], shopCodes: ['MAIN'] },
    { username: 'accounts1', fullName: 'Main Store Accounts Officer', email: 'accounts1@bmp.local', roles: ['Accounts User'], shopCodes: ['MAIN'] },
    { username: 'accounts2', fullName: 'GHS Accounts Officer', email: 'accounts2@bmp.local', roles: ['Accounts User'], shopCodes: ['GHS'] },
    { username: 'accounts3', fullName: 'GHC Accounts Officer', email: 'accounts3@bmp.local', roles: ['Accounts User'], shopCodes: ['GHC'] }
  ];

  for (const spec of specs) {
    await upsertDemoUser({ ...spec, passwordHash });
  }

  console.log(`Normalized ${specs.length} demo users to single-shop assignments.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
