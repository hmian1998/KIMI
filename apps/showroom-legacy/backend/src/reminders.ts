import { prisma } from "./prisma.js";
import { pakDate } from "./utils.js";

type Channel = "email" | "sms" | "whatsapp";

function enabledChannels(): Channel[] {
  const channels: Channel[] = [];
  if (process.env.REMINDER_EMAIL_ENABLED === "true") channels.push("email");
  if (process.env.REMINDER_SMS_ENABLED === "true") channels.push("sms");
  if (process.env.REMINDER_WHATSAPP_ENABLED === "true") channels.push("whatsapp");
  return channels;
}

async function sendReminder(channel: Channel, payload: { customer: string; contact: string; dueDate: string; amount?: number }) {
  console.log(`[reminder:${channel}] to=${payload.customer} contact=${payload.contact} due=${payload.dueDate} amount=${payload.amount ?? 0}`);
}

function startOfDay(value: Date) {
  const copy = new Date(value);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(value: Date, days: number) {
  const copy = startOfDay(value);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export async function processDueReminders(source: "manual" | "worker") {
  const due = await prisma.reminderSchedule.findMany({
    where: { nextReminderAt: { lte: new Date() }, status: { in: ["PENDING", "SENT"] } },
    include: { customer: true, receivable: true },
  });
  const today = startOfDay(new Date());
  const corporateInvoices = await prisma.corporateInvoice.findMany({
    where: {
      outstandingAmount: { gt: 0 },
      sharedAt: { not: null },
      dueDate: { lte: addDays(today, 90) },
    },
    include: { corporateAccount: true, corporateSale: true },
  });
  const channels = enabledChannels();
  const sent = [];

  for (const r of due) {
    for (const ch of channels) {
      await sendReminder(ch, {
        customer: r.customer.name,
        contact: r.customer.contactNumber,
        dueDate: pakDate(r.dueDate),
        amount: Number(r.receivable?.totalDue ?? 0),
      });
    }

    const next = new Date();
    next.setDate(next.getDate() + 3);
    await prisma.reminderSchedule.update({ where: { id: r.id }, data: { status: "SENT", lastRemindedAt: new Date(), nextReminderAt: next } });
    sent.push({ customer: r.customer.name, dueDate: pakDate(r.dueDate), source, channels });
  }

  for (const invoice of corporateInvoices) {
    const leadDays = Number(invoice.corporateAccount?.reminderLeadDays ?? 7);
    const dueDate = startOfDay(invoice.dueDate);
    const reminderStart = addDays(dueDate, -leadDays);
    if (today < reminderStart) continue;

    const customer = invoice.corporateAccount.companyName;
    const contact = invoice.corporateAccount.phone ?? "";
    for (const ch of channels) {
      await sendReminder(ch, {
        customer,
        contact,
        dueDate: pakDate(invoice.dueDate),
        amount: Number(invoice.outstandingAmount ?? 0),
      });
    }
    sent.push({
      customer,
      invoice: invoice.invoiceNumber,
      dueDate: pakDate(invoice.dueDate),
      source,
      channels,
      kind: "corporate-credit",
    });
  }

  return sent;
}

export function startReminderWorker() {
  const intervalMs = Number(process.env.REMINDER_WORKER_INTERVAL_MS ?? 300000);
  if (process.env.REMINDER_WORKER_ENABLED !== "true") {
    return;
  }
  setInterval(async () => {
    try {
      const sent = await processDueReminders("worker");
      if (sent.length > 0) {
        console.log(`[reminder-worker] processed ${sent.length} reminders`);
      }
    } catch (error) {
      console.error("[reminder-worker] failed", error);
    }
  }, intervalMs);
}
