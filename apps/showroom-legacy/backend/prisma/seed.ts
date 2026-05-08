import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const ALL_NAV_ACCESS = ["dashboard", "pos", "bookings", "customers", "inventory", "purchases", "quotations", "corporate", "installments", "dvrs", "payments", "expenses", "daily", "reports", "settings"];
  const roles = [
    { name: "Admin", description: "Full system access" },
    { name: "Operations", description: "Showroom operations, purchases, DVRS, reports" },
    { name: "Installments", description: "Installment department access" },
    { name: "Corporate", description: "Corporate sales access" },
    { name: "Accounts", description: "Accounts and payment approvals" },
    { name: "Sales Manager", description: "Sales approval and supervision" },
    { name: "Store and Inventory", description: "Inventory inward and unit handling" },
  ];

  for (const role of roles) {
    await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: role,
    });
  }

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "Admin" } });
  const opsRole = await prisma.role.findUniqueOrThrow({ where: { name: "Operations" } });
  const installmentRole = await prisma.role.findUniqueOrThrow({ where: { name: "Installments" } });
  const corporateRole = await prisma.role.findUniqueOrThrow({ where: { name: "Corporate" } });

  const users = [
    { username: "admin", fullName: "Admin", email: "admin@ghaffarhonda.local", password: "Admin@123", roleId: adminRole.id, featureAccess: [...ALL_NAV_ACCESS, "STC_ACCESS"] },
    { username: "shaban", fullName: "Shaban", email: "shaban@ghaffarhonda.local", password: "Shaban@123", roleId: opsRole.id, featureAccess: ["dashboard", "pos", "bookings", "customers", "inventory", "purchases", "quotations", "dvrs", "payments", "expenses", "daily", "reports", "STC_ACCESS"] },
    { username: "mudassir", fullName: "Mudassir", email: "mudassir@ghaffarhonda.local", password: "Mudassir@123", roleId: installmentRole.id, featureAccess: ["dashboard", "customers", "installments", "payments", "daily", "reports"] },
    { username: "zohaib", fullName: "Zohaib", email: "zohaib@ghaffarhonda.local", password: "Zohaib@123", roleId: corporateRole.id, featureAccess: ["dashboard", "quotations", "corporate", "daily", "reports"] },
  ];

  for (const u of users) {
    const passwordHash = await bcrypt.hash(u.password, 10);
    const existing = await prisma.user.findFirst({ where: { OR: [{ username: u.username }, { email: u.email }] } });
    if (existing) {
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          username: u.username,
          fullName: u.fullName,
          email: u.email,
          passwordHash,
          roleId: u.roleId,
          active: true,
          featureAccess: u.featureAccess,
        },
      });
    } else {
      await prisma.user.create({
        data: {
          username: u.username,
          email: u.email,
          fullName: u.fullName,
          passwordHash,
          roleId: u.roleId,
          featureAccess: u.featureAccess,
        },
      });
    }
  }

  const models = [
    { modelCode: "CD70-RED-2025", name: "CD70", variant: "RED", colorOptions: ["RED"], salePrice: 159900, costPrice: 151742, notes: JSON.stringify({ dvrsCharges: 7500, dealerBookingPrice: 151742, exFactoryPrice: 134237 }) },
    { modelCode: "CD70-BLACK-2025", name: "CD70", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 159900, costPrice: 151742, notes: JSON.stringify({ dvrsCharges: 7500, dealerBookingPrice: 151742, exFactoryPrice: 134237 }) },
    { modelCode: "CD70-BLUE-2025", name: "CD70", variant: "BLUE", colorOptions: ["BLUE"], salePrice: 159900, costPrice: 151742, notes: JSON.stringify({ dvrsCharges: 7500, dealerBookingPrice: 151742, exFactoryPrice: 134237 }) },
    { modelCode: "CDDREAM-RED-2025", name: "CD DREAM", variant: "RED", colorOptions: ["RED"], salePrice: 170900, costPrice: 161958, notes: JSON.stringify({ dvrsCharges: 7700, dealerBookingPrice: 161958, exFactoryPrice: 143471 }) },
    { modelCode: "CDDREAM-BLACK-2025", name: "CD DREAM", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 170900, costPrice: 161958, notes: JSON.stringify({ dvrsCharges: 7700, dealerBookingPrice: 161958, exFactoryPrice: 143471 }) },
    { modelCode: "CDDREAM-SILVER-2025", name: "CD DREAM", variant: "SILVER", colorOptions: ["SILVER"], salePrice: 170900, costPrice: 161958, notes: JSON.stringify({ dvrsCharges: 7700, dealerBookingPrice: 161958, exFactoryPrice: 143471 }) },
    { modelCode: "PRIDOR-RED-2025", name: "PRIDOR", variant: "RED", colorOptions: ["RED"], salePrice: 211900, costPrice: 201158, notes: JSON.stringify({ dvrsCharges: 8000, dealerBookingPrice: 201158, exFactoryPrice: 177888 }) },
    { modelCode: "PRIDOR-BLACK-2025", name: "PRIDOR", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 211900, costPrice: 201158, notes: JSON.stringify({ dvrsCharges: 8000, dealerBookingPrice: 201158, exFactoryPrice: 177888 }) },
    { modelCode: "PRIDOR-BLUE-2025", name: "PRIDOR", variant: "BLUE", colorOptions: ["BLUE"], salePrice: 211900, costPrice: 201158, notes: JSON.stringify({ dvrsCharges: 8000, dealerBookingPrice: 201158, exFactoryPrice: 177888 }) },
    { modelCode: "CG125-RED-2025", name: "CG125", variant: "RED", colorOptions: ["RED"], salePrice: 238500, costPrice: 226765, notes: JSON.stringify({ dvrsCharges: 8500, dealerBookingPrice: 226765, exFactoryPrice: 200216 }) },
    { modelCode: "CG125-BLACK-2025", name: "CG125", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 238500, costPrice: 226765, notes: JSON.stringify({ dvrsCharges: 8500, dealerBookingPrice: 226765, exFactoryPrice: 200216 }) },
    { modelCode: "CG125-BLUE-2025", name: "CG125", variant: "BLUE", colorOptions: ["BLUE"], salePrice: 238500, costPrice: 226765, notes: JSON.stringify({ dvrsCharges: 8500, dealerBookingPrice: 226765, exFactoryPrice: 200216 }) },
    { modelCode: "CG125SE-RED-2025", name: "CG125 SELF SPECIAL EDITION", variant: "RED", colorOptions: ["RED"], salePrice: 286900, costPrice: 272631, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 272631, exFactoryPrice: 240849 }) },
    { modelCode: "CG125SE-BLACK-2025", name: "CG125 SELF SPECIAL EDITION", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 286900, costPrice: 272631, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 272631, exFactoryPrice: 240849 }) },
    { modelCode: "CG125SGOLD-RED-2025", name: "CG125S GOLD", variant: "RED", colorOptions: ["RED"], salePrice: 296900, costPrice: 281406, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 281406, exFactoryPrice: 249250 }) },
    { modelCode: "CG125SGOLD-BLACK-2025", name: "CG125S GOLD", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 296900, costPrice: 281406, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 281406, exFactoryPrice: 249250 }) },
    { modelCode: "CB125FSE-RED-2025", name: "CB125F SPECIAL EDITION", variant: "RED", colorOptions: ["RED"], salePrice: 396900, costPrice: 375781, notes: JSON.stringify({ dvrsCharges: 9500, dealerBookingPrice: 375781, exFactoryPrice: 333205 }) },
    { modelCode: "CB125FSE-BLACK-2025", name: "CB125F SPECIAL EDITION", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 396900, costPrice: 375781, notes: JSON.stringify({ dvrsCharges: 9500, dealerBookingPrice: 375781, exFactoryPrice: 333205 }) },
    { modelCode: "CB125FSE-BLUE-2025", name: "CB125F SPECIAL EDITION", variant: "BLUE", colorOptions: ["BLUE"], salePrice: 396900, costPrice: 375781, notes: JSON.stringify({ dvrsCharges: 9500, dealerBookingPrice: 375781, exFactoryPrice: 333205 }) },
    { modelCode: "CB125FSE-WHITE-2025", name: "CB125F SPECIAL EDITION", variant: "WHITE", colorOptions: ["WHITE"], salePrice: 396900, costPrice: 375781, notes: JSON.stringify({ dvrsCharges: 9500, dealerBookingPrice: 375781, exFactoryPrice: 333205 }) },
    { modelCode: "CB150F-RED-2025", name: "CB150F", variant: "RED", colorOptions: ["RED"], salePrice: 499900, costPrice: 473264, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 473264, exFactoryPrice: 419677 }) },
    { modelCode: "CB150F-BLACK-2025", name: "CB150F", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 499900, costPrice: 473264, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 473264, exFactoryPrice: 419677 }) },
    { modelCode: "CB150F-SILVER-2025", name: "CB150F", variant: "SILVER", colorOptions: ["SILVER"], salePrice: 503900, costPrice: 477118, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 477118, exFactoryPrice: 423033 }) },
    { modelCode: "CB150F-BLUE-2025", name: "CB150F", variant: "BLUE", colorOptions: ["BLUE"], salePrice: 503900, costPrice: 477118, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 477118, exFactoryPrice: 423033 }) },
    { modelCode: "CG150-RED-2025", name: "CG150", variant: "RED", colorOptions: ["RED"], salePrice: 449900, costPrice: 428294, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 428294, exFactoryPrice: 377681 }) },
    { modelCode: "CG150-GREEN-2025", name: "CG150", variant: "GREEN", colorOptions: ["GREEN"], salePrice: 459900, costPrice: 437880, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 437880, exFactoryPrice: 386074 }) },
    { modelCode: "CG150-2TONE-2025", name: "CG150", variant: "2TONE", colorOptions: ["2TONE"], salePrice: 459900, costPrice: 437880, notes: JSON.stringify({ dvrsCharges: 10000, dealerBookingPrice: 437880, exFactoryPrice: 386074 }) },
    { modelCode: "ICONE-RED-2025", name: "ICON-e", variant: "RED", colorOptions: ["RED"], salePrice: 419900, costPrice: 400499, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 400499, exFactoryPrice: 415742 }) },
    { modelCode: "ICONE-BLACK-2025", name: "ICON-e", variant: "BLACK", colorOptions: ["BLACK"], salePrice: 419900, costPrice: 400499, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 400499, exFactoryPrice: 415742 }) },
    { modelCode: "ICONE-WHITE-2025", name: "ICON-e", variant: "WHITE", colorOptions: ["WHITE"], salePrice: 419900, costPrice: 400499, notes: JSON.stringify({ dvrsCharges: 9000, dealerBookingPrice: 400499, exFactoryPrice: 415742 }) },
  ];

  for (const m of models) {
    await prisma.motorcycleModel.upsert({
      where: { modelCode: m.modelCode },
      update: {},
      create: m,
    });
  }

  const customers = [
    {
      name: "Ali Raza",
      fatherName: "Raza Hussain",
      cnic: "35202-1234567-1",
      contactNumber: "0300-1112233",
      permanentAddress: "Sargodha Road, Faisalabad",
      customerType: "Individual",
    },
    {
      name: "Naeem Traders",
      fatherName: "",
      cnic: "32700-9988776-5",
      contactNumber: "0321-4455667",
      permanentAddress: "Jhang Bazar, Faisalabad",
      customerType: "Company",
      ntn: "1234567-8",
    },
  ];

  for (const c of customers) {
    await prisma.customer.upsert({
      where: { cnic: c.cnic },
      update: {},
      create: c,
    });
  }

  const corpRows = [
    {
      companyName: "Faisalabad Textile Group",
      contactPerson: "Usman Tariq",
      cnicOrNtn: "5500123-4",
      address: "Civil Lines, Faisalabad",
      phone: "041-2345566",
      agreementNotes: "Quarterly corporate supply",
    },
    {
      companyName: "Sargodha Services Ltd",
      contactPerson: "Imran Khalid",
      cnicOrNtn: "37000-7766554-1",
      address: "University Road, Sargodha",
      phone: "048-9981122",
    },
  ];
  for (const row of corpRows) {
    const existing = await prisma.corporateAccount.findFirst({ where: { companyName: row.companyName } });
    if (!existing) {
      await prisma.corporateAccount.create({ data: row });
    }
  }

  const cd70 = await prisma.motorcycleModel.findFirstOrThrow({ where: { modelCode: { startsWith: "CD70-" } } });
  await prisma.installmentPlan.upsert({
    where: { id: "seed-cd70-plan" },
    update: {},
    create: {
      id: "seed-cd70-plan",
      modelId: cd70.id,
      advanceAmount: 50000,
      tenureMonths: 12,
      monthlyInstallmentAmount: 10500,
      processingFee: 5000,
      lateFee: 1000,
    },
  });
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
