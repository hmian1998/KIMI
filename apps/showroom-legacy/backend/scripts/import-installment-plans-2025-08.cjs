const { PrismaClient } = require("../node_modules/@prisma/client");

const prisma = new PrismaClient();

function serializeInstallmentPlanNotes(noteText, meta) {
  const clean = String(noteText ?? "").trim().toUpperCase();
  const normalizedMeta = {};
  if (Number.isFinite(Number(meta?.DOCCASHPRICE))) normalizedMeta.DOCCASHPRICE = Number(meta.DOCCASHPRICE);
  if (Number.isFinite(Number(meta?.DOCBALANCEAMOUNT))) normalizedMeta.DOCBALANCEAMOUNT = Number(meta.DOCBALANCEAMOUNT);
  if (Number.isFinite(Number(meta?.DOCCONTRACTTOTALAMOUNT))) normalizedMeta.DOCCONTRACTTOTALAMOUNT = Number(meta.DOCCONTRACTTOTALAMOUNT);
  if (meta?.SCHEDULEMODE === "ADJUST_LAST") normalizedMeta.SCHEDULEMODE = "ADJUST_LAST";
  const token = Object.keys(normalizedMeta).length ? `[[PLAN_META:${JSON.stringify(normalizedMeta)}]]` : "";
  if (clean && token) return `${clean}\n${token}`;
  return clean || token || null;
}

const PLAN_NAME_BY_TENURE = {
  3: "3 MONTHS",
  6: "6 MONTHS",
  12: "12 MONTHS",
};

const PLAN_ROWS = [
  {
    label: "CD 70",
    names: ["CD70"],
    plans: [
      { tenure: 3, retail: 160000, advance: 100000, balance: 75000, total: 175000, monthly: 25000 },
      { tenure: 6, retail: 160000, advance: 80000, balance: 110000, total: 190000, monthly: 18340 },
      { tenure: 12, retail: 160000, advance: 50000, balance: 150000, total: 200000, monthly: 12500 },
    ],
  },
  {
    label: "CD DREAM",
    names: ["CD DREAM"],
    plans: [
      { tenure: 3, retail: 171000, advance: 100000, balance: 86000, total: 186000, monthly: 28700 },
      { tenure: 6, retail: 171000, advance: 81000, balance: 120000, total: 201000, monthly: 20000 },
      { tenure: 12, retail: 171000, advance: 61000, balance: 158000, total: 219000, monthly: 13200 },
    ],
  },
  {
    label: "PRIDOR",
    names: ["PRIDOR"],
    plans: [
      { tenure: 3, retail: 212000, advance: 112000, balance: 118000, total: 230000, monthly: 39350 },
      { tenure: 6, retail: 212000, advance: 106000, balance: 142000, total: 248000, monthly: 23700 },
      { tenure: 12, retail: 212000, advance: 85000, balance: 187000, total: 272000, monthly: 15600 },
    ],
  },
  {
    label: "CG125",
    names: ["CG125"],
    plans: [
      { tenure: 3, retail: 238500, advance: 138500, balance: 121000, total: 259500, monthly: 40350 },
      { tenure: 6, retail: 238500, advance: 120000, balance: 160500, total: 280500, monthly: 26750 },
      { tenure: 12, retail: 238500, advance: 100000, balance: 204500, total: 305000, monthly: 17100 },
    ],
  },
  {
    label: "CG125 SE",
    names: ["CG125 SELF SPECIAL EDITION"],
    plans: [
      { tenure: 3, retail: 287000, advance: 150000, balance: 161000, total: 311000, monthly: 53700 },
      { tenure: 6, retail: 287000, advance: 143500, balance: 197500, total: 341000, monthly: 32920 },
      { tenure: 12, retail: 287000, advance: 115000, balance: 280000, total: 395000, monthly: 23350 },
    ],
  },
  {
    label: "CG125 GOLD",
    names: ["CG125S GOLD"],
    plans: [
      { tenure: 3, retail: 297000, advance: 160000, balance: 161000, total: 321000, monthly: 53700 },
      { tenure: 6, retail: 297000, advance: 148500, balance: 202500, total: 351000, monthly: 33750 },
      { tenure: 12, retail: 297000, advance: 120000, balance: 285000, total: 405000, monthly: 23750 },
    ],
  },
  {
    label: "CB 150 F (R/B)",
    names: ["CB150F"],
    variants: ["RED", "BLACK"],
    plans: [
      { tenure: 3, retail: 500000, advance: 300000, balance: 230000, total: 530000, monthly: 76700 },
      { tenure: 6, retail: 500000, advance: 300000, balance: 260000, total: 560000, monthly: 43340 },
      { tenure: 12, retail: 500000, advance: 200000, balance: 420000, total: 620000, monthly: 35000 },
    ],
  },
  {
    label: "CB 125 F",
    names: ["CB125F SPECIAL EDITION"],
    plans: [
      { tenure: 3, retail: 397000, advance: 220000, balance: 207000, total: 427000, monthly: 69000 },
      { tenure: 6, retail: 397000, advance: 197000, balance: 260000, total: 457000, monthly: 43340 },
      { tenure: 12, retail: 397000, advance: 167000, balance: 350000, total: 517000, monthly: 29200 },
    ],
  },
  {
    label: "CB 150F (S/B)",
    names: ["CB150F"],
    variants: ["SILVER", "BLUE"],
    plans: [
      { tenure: 3, retail: 504000, advance: 300000, balance: 234000, total: 534000, monthly: 78000 },
      { tenure: 6, retail: 504000, advance: 252000, balance: 312000, total: 564000, monthly: 52000 },
      { tenure: 12, retail: 504000, advance: 204000, balance: 420000, total: 624000, monthly: 35000 },
    ],
  },
  {
    label: "CG 150 RED",
    names: ["CG150"],
    variants: ["RED"],
    plans: [
      { tenure: 3, retail: 450000, advance: 250000, balance: 230000, total: 480000, monthly: 76700 },
      { tenure: 6, retail: 450000, advance: 225000, balance: 285000, total: 510000, monthly: 47500 },
      { tenure: 12, retail: 450000, advance: 200000, balance: 370000, total: 570000, monthly: 30850 },
    ],
  },
  {
    label: "CG 150 GREEN 2 TONE",
    names: ["CG150"],
    variants: ["GREEN", "2TONE"],
    plans: [
      { tenure: 3, retail: 460000, advance: 260000, balance: 230000, total: 490000, monthly: 76700 },
      { tenure: 6, retail: 460000, advance: 230000, balance: 290000, total: 520000, monthly: 48350 },
      { tenure: 12, retail: 460000, advance: 210000, balance: 370000, total: 580000, monthly: 30850 },
    ],
  },
  {
    label: "ICON-E",
    names: ["ICON-e"],
    plans: [
      { tenure: 3, retail: 420000, advance: 220000, balance: 230000, total: 450000, monthly: 76700 },
      { tenure: 6, retail: 420000, advance: 210000, balance: 270000, total: 480000, monthly: 45000 },
      { tenure: 12, retail: 420000, advance: 180000, balance: 360000, total: 540000, monthly: 30000 },
    ],
  },
];

function resolveTargetModels(allModels, group) {
  return allModels.filter((model) => {
    if (!group.names.includes(model.name)) return false;
    if (Array.isArray(group.variants) && group.variants.length) {
      return group.variants.includes(String(model.variant ?? "").toUpperCase());
    }
    return true;
  });
}

(async () => {
  const allModels = await prisma.motorcycleModel.findMany({
    where: { active: true },
    orderBy: [{ name: "asc" }, { variant: "asc" }],
  });
  const existingPlans = await prisma.installmentPlan.findMany({
    include: { model: true },
  });

  let createdCount = 0;
  let updatedCount = 0;
  const warnings = [];

  for (const group of PLAN_ROWS) {
    const targetModels = resolveTargetModels(allModels, group);
    if (!targetModels.length) {
      warnings.push(`No active models matched for ${group.label}`);
      continue;
    }

    for (const model of targetModels) {
      for (const plan of group.plans) {
        const payload = {
          planName: PLAN_NAME_BY_TENURE[plan.tenure],
          advanceAmount: plan.advance,
          tenureMonths: plan.tenure,
          monthlyInstallmentAmount: plan.monthly,
          formFee: 1500,
          processingFee: 1500,
          lateFee: 0,
          notes: serializeInstallmentPlanNotes("GHC INSTALLMENT PLAN 05 AUG 2025.", {
            DOCCASHPRICE: plan.retail,
            DOCBALANCEAMOUNT: plan.balance,
            DOCCONTRACTTOTALAMOUNT: plan.total,
            SCHEDULEMODE: "ADJUST_LAST",
          }),
          active: true,
        };

        const existing = existingPlans.find((row) => row.modelId === model.id && Number(row.tenureMonths) === plan.tenure);
        if (existing) {
          await prisma.installmentPlan.update({
            where: { id: existing.id },
            data: payload,
          });
          updatedCount += 1;
        } else {
          await prisma.installmentPlan.create({
            data: {
              modelId: model.id,
              ...payload,
            },
          });
          createdCount += 1;
        }
      }
    }
  }

  console.log(JSON.stringify({
    createdCount,
    updatedCount,
    totalModels: allModels.length,
    warnings,
  }, null, 2));
})()
  .catch(async (error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
