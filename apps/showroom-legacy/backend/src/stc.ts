import dayjs from "dayjs";

export type STCTenure = 6 | 9 | 12;

export type STCScheduleRow = {
  installmentNo: number;
  dueDate: string;
  amount: number;
  status: "PENDING" | "PAID" | "OVERDUE";
  paidAmount: number;
  paidAt?: string;
};

export type STCPlanResult = {
  totalValue: number;
  tenureMonths: STCTenure;
  dueDay: number;
  downPayment: number;
  markupAmount: number;
  advancePayable: number;
  financedPrincipal: number;
  monthlyInstallment: number;
  schedule: STCScheduleRow[];
};

function floored(n: number) {
  return Math.floor(n);
}

export function calculateSTCPlan(totalValue: number, tenureMonths: STCTenure, orderDate: string | Date, dueDay = 15): STCPlanResult {
  const tv = floored(totalValue);
  const plan =
    tenureMonths === 6
      ? { downPct: 0.25, markupPct: 0 }
      : tenureMonths === 9
        ? { downPct: 0.25, markupPct: 0.01 }
        : { downPct: 0.3, markupPct: 0.02 };

  const downPayment = floored(tv * plan.downPct);
  const markupAmount = floored(tv * plan.markupPct);
  const advancePayable = downPayment + markupAmount;
  const financedPrincipal = tv - downPayment;

  const baseMonthly = floored(financedPrincipal / tenureMonths);
  const remainder = financedPrincipal - baseMonthly * tenureMonths;

  const base = dayjs(orderDate).add(1, "month").date(dueDay);
  const schedule: STCScheduleRow[] = Array.from({ length: tenureMonths }).map((_, idx) => {
    const isLast = idx === tenureMonths - 1;
    return {
      installmentNo: idx + 1,
      dueDate: base.add(idx, "month").toISOString(),
      amount: baseMonthly + (isLast ? remainder : 0),
      status: "PENDING",
      paidAmount: 0,
    };
  });

  return {
    totalValue: tv,
    tenureMonths,
    dueDay,
    downPayment,
    markupAmount,
    advancePayable,
    financedPrincipal,
    monthlyInstallment: baseMonthly,
    schedule,
  };
}

export function allocateSTCPayment(schedule: STCScheduleRow[], amount: number, paymentDate: string) {
  let remaining = floored(amount);
  const updated = schedule.map((s) => ({ ...s }));
  for (const s of updated) {
    if (remaining <= 0) break;
    const unpaid = s.amount - s.paidAmount;
    if (unpaid <= 0) continue;
    const applied = Math.min(unpaid, remaining);
    s.paidAmount += applied;
    remaining -= applied;
    if (s.paidAmount >= s.amount) {
      s.status = "PAID";
      s.paidAt = paymentDate;
    }
  }
  return { updated, unallocated: remaining };
}

export function withOverdue(schedule: STCScheduleRow[], today = new Date()) {
  return schedule.map((s) => {
    if (s.status === "PAID") return s;
    if (dayjs(today).isAfter(dayjs(s.dueDate), "day")) {
      return { ...s, status: "OVERDUE" as const };
    }
    return s;
  });
}
