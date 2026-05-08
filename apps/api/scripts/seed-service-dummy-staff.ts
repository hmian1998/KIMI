import { config as loadEnv } from 'dotenv';
import { PrismaClient } from '@prisma/client';

loadEnv({ path: new URL('../.env', import.meta.url).pathname });

const prisma = new PrismaClient();

const DUMMY_STAFF = [
  { employeeNo: 'SRV-001', fullName: 'Dummy Service Manager', department: 'Management', designation: 'Service Manager', basicSalary: 65000, useInSalesManagerDropdown: true },
  { employeeNo: 'SRV-002', fullName: 'Dummy CRO', department: 'CRO', designation: 'Customer Relations Officer', basicSalary: 38000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-003', fullName: 'Dummy Parts Manager', department: 'Parts', designation: 'Parts Manager', basicSalary: 47000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-004', fullName: 'Dummy Warranty Officer', department: 'Warranty', designation: 'Warranty Officer', basicSalary: 42000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-005', fullName: 'Dummy Mechanic A', department: 'Mechanic', designation: 'Senior Mechanic', basicSalary: 52000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-006', fullName: 'Dummy Mechanic B', department: 'Mechanic', designation: 'Mechanic', basicSalary: 48000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-007', fullName: 'Dummy Mechanic Helper', department: 'Mechanic Helper', designation: 'Helper', basicSalary: 30000, useInSalesManagerDropdown: false },
  { employeeNo: 'SRV-008', fullName: 'Dummy Electrician', department: 'Service', designation: 'Electrician', basicSalary: 41000, useInSalesManagerDropdown: false }
] as const;

const MECHANIC_DESIGNATIONS = new Set(['head mechanic', 'senior mechanic', 'mechanic']);

async function main() {
  const serviceShops = await prisma.shop.findMany({
    where: { supportsServices: true, isActive: true },
    select: { id: true, code: true, name: true }
  });

  const summary: Array<{ shop: string; created: number; updated: number }> = [];

  for (const shop of serviceShops) {
    let created = 0;
    let updated = 0;
    for (const row of DUMMY_STAFF) {
      const employeeNo = `${shop.code}-${row.employeeNo}`;
      const existing = await prisma.employee.findUnique({
        where: {
          shopId_employeeNo: {
            shopId: shop.id,
            employeeNo
          }
        },
        select: { id: true }
      });

      if (existing) {
        await prisma.employee.update({
          where: { id: existing.id },
          data: {
            fullName: `${shop.code} ${row.fullName}`,
            department: row.department,
            designation: row.designation,
            basicSalary: row.basicSalary,
            isActive: true,
            useInSalesManagerDropdown: row.useInSalesManagerDropdown,
            joinDate: new Date('2026-01-01T00:00:00.000Z')
          }
        });
        updated += 1;
      } else {
        await prisma.employee.create({
          data: {
            shopId: shop.id,
            employeeNo,
            fullName: `${shop.code} ${row.fullName}`,
            department: row.department,
            designation: row.designation,
            basicSalary: row.basicSalary,
            isActive: true,
            useInSalesManagerDropdown: row.useInSalesManagerDropdown,
            joinDate: new Date('2026-01-01T00:00:00.000Z')
          }
        });
        created += 1;
      }
    }

    const mechanicEmployees = await prisma.employee.findMany({
      where: {
        shopId: shop.id,
        isActive: true
      },
      select: { id: true, designation: true, fullName: true },
      orderBy: [{ designation: 'asc' }, { fullName: 'asc' }]
    });

    const assignableMechanics = mechanicEmployees.filter((employee) =>
      MECHANIC_DESIGNATIONS.has(String(employee.designation ?? '').trim().toLowerCase())
    );

    if (assignableMechanics.length > 0) {
      const platforms = await prisma.servicePlatform.findMany({
        where: { shopId: shop.id, isActive: true },
        select: { id: true, platformNo: true },
        orderBy: { platformNo: 'asc' }
      });

      for (const [index, platform] of platforms.entries()) {
        const mechanic = assignableMechanics[index % assignableMechanics.length];
        await prisma.servicePlatform.update({
          where: { id: platform.id },
          data: {
            assignedMechanicId: null,
            assignedEmployeeId: mechanic.id
          }
        });
      }
    }

    summary.push({ shop: `${shop.code} - ${shop.name}`, created, updated });
  }

  console.log(JSON.stringify({ serviceShops: serviceShops.length, summary }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
