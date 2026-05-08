import { CustomReportDatePreset, CustomReportScheduleFrequency, Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { prisma } from '../../lib/prisma.js';
import { hydrateCustomReportDelivery } from './custom-report-artifacts.js';
import { CUSTOM_REPORT_DATE_PRESETS, CUSTOM_REPORT_SECTION_KEYS, type CustomReportSectionKey } from './custom-report-shared.js';

const CUSTOM_REPORT_DELIVERY_POLL_MS = 60_000;
let scheduleWorkerStarted = false;
let scheduleWorkerTimer: NodeJS.Timeout | null = null;
let scheduleWorkerRunning = false;

export interface CustomReportDeliverySnapshot {
  id: string;
  reportName: string;
  description: string | null;
  baseReportKey: string;
  columnKeys: string[];
  sectionKeys: string[];
  filterDefaults: Prisma.JsonValue | null;
  exportFormats: string[];
  resolvedFrom: Date | null;
  resolvedTo: Date | null;
  deliveryLabel: string;
  deliveredAt: Date;
  schedule: {
    id: string;
    name: string;
    frequency: CustomReportScheduleFrequency;
    datePreset: CustomReportDatePreset;
  } | null;
}

function normalizeSectionKeys(values: string[] | null | undefined) {
  const unique = Array.from(new Set((values ?? []).map((value) => String(value ?? '').trim()).filter(Boolean)));
  return unique.filter((value): value is CustomReportSectionKey =>
    CUSTOM_REPORT_SECTION_KEYS.includes(value as CustomReportSectionKey)
  );
}

export function resolveCustomReportDatePreset(preset: CustomReportDatePreset, reference = dayjs()) {
  switch (preset) {
    case 'TODAY':
      return {
        from: reference.startOf('day'),
        to: reference.endOf('day'),
        label: `Today · ${reference.format('DD MMM YYYY')}`
      };
    case 'YESTERDAY': {
      const prior = reference.subtract(1, 'day');
      return {
        from: prior.startOf('day'),
        to: prior.endOf('day'),
        label: `Yesterday · ${prior.format('DD MMM YYYY')}`
      };
    }
    case 'LAST_7_DAYS':
      return {
        from: reference.subtract(6, 'day').startOf('day'),
        to: reference.endOf('day'),
        label: `${reference.subtract(6, 'day').format('DD MMM')} to ${reference.format('DD MMM YYYY')}`
      };
    case 'LAST_MONTH': {
      const previous = reference.subtract(1, 'month');
      return {
        from: previous.startOf('month'),
        to: previous.endOf('month'),
        label: previous.format('MMMM YYYY')
      };
    }
    case 'MTD':
    default:
      return {
        from: reference.startOf('month'),
        to: reference.endOf('day'),
        label: `${reference.startOf('month').format('DD MMM')} to ${reference.format('DD MMM YYYY')}`
      };
  }
}

function isScheduleDueNow(
  schedule: {
    frequency: CustomReportScheduleFrequency;
    timeHour: number;
    timeMinute: number;
    dayOfWeek: number | null;
    dayOfMonth: number | null;
    lastRunKey: string | null;
    isActive: boolean;
  },
  now = dayjs()
) {
  if (!schedule.isActive) {
    return false;
  }

  const currentMinutes = now.hour() * 60 + now.minute();
  const scheduledMinutes = schedule.timeHour * 60 + schedule.timeMinute;
  if (currentMinutes < scheduledMinutes) {
    return false;
  }

  if (schedule.frequency === 'WEEKLY' && schedule.dayOfWeek !== null && now.day() !== schedule.dayOfWeek) {
    return false;
  }

  if (schedule.frequency === 'MONTHLY') {
    const targetDay = Math.min(schedule.dayOfMonth ?? 1, now.daysInMonth());
    if (now.date() !== targetDay) {
      return false;
    }
  }

  const runKey = buildScheduleRunKey(schedule, now);
  return schedule.lastRunKey !== runKey;
}

function buildScheduleRunKey(
  schedule: {
    id: string;
    frequency: CustomReportScheduleFrequency;
  },
  now = dayjs()
) {
  if (schedule.frequency === 'MONTHLY') {
    return `${schedule.id}:month:${now.format('YYYY-MM')}`;
  }
  if (schedule.frequency === 'WEEKLY') {
    return `${schedule.id}:week:${now.startOf('week').format('YYYY-MM-DD')}`;
  }
  return `${schedule.id}:day:${now.format('YYYY-MM-DD')}`;
}

function buildDeliveryLabel(scheduleName: string, presetLabel: string, deliveredAt = dayjs()) {
  return `${scheduleName} · ${presetLabel} · ${deliveredAt.format('DD MMM, hh:mm A')}`;
}

export async function createCustomReportDeliveryFromSchedule(
  scheduleId: string,
  options?: { now?: dayjs.Dayjs; manual?: boolean }
) {
  const now = options?.now ?? dayjs();
  const schedule = await prisma.customReportSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      customReportDefinition: true,
      recipients: true,
      contactRecipients: true
    }
  });

  if (!schedule || !schedule.isActive || !schedule.customReportDefinition.isActive) {
    return null;
  }

  const recipientUserIds = Array.from(new Set(schedule.recipients.map((entry) => entry.userId)));
  const recipientContactIds = Array.from(new Set(schedule.contactRecipients.map((entry) => entry.adminContactId)));
  if (!recipientUserIds.length && !recipientContactIds.length) {
    return null;
  }

  const runKey = options?.manual
    ? `${schedule.id}:manual:${now.valueOf()}`
    : buildScheduleRunKey(schedule, now);
  const range = resolveCustomReportDatePreset(schedule.datePreset, now);
  const filterDefaultsRecord =
    schedule.customReportDefinition.filterDefaults && typeof schedule.customReportDefinition.filterDefaults === 'object'
      ? { ...(schedule.customReportDefinition.filterDefaults as Record<string, unknown>) }
      : {};
  const filterDefaults = {
    ...filterDefaultsRecord,
    from: range.from.format('YYYY-MM-DD'),
    to: range.to.format('YYYY-MM-DD')
  };

  const delivery = await prisma.$transaction(async (tx) => {
    const existing = await tx.customReportDelivery.findUnique({ where: { runKey } });
    if (existing) {
      return existing;
    }

    const created = await tx.customReportDelivery.create({
      data: {
        customReportDefinitionId: schedule.customReportDefinitionId,
        customReportScheduleId: schedule.id,
        runKey,
        reportName: schedule.customReportDefinition.name,
        description: schedule.customReportDefinition.description,
        baseReportKey: schedule.customReportDefinition.baseReportKey,
        columnKeys: schedule.customReportDefinition.columnKeys,
        sectionKeys: normalizeSectionKeys(schedule.customReportDefinition.sectionKeys),
        highlightRuleKeys: schedule.customReportDefinition.highlightRuleKeys,
        filterDefaults,
        exportFormats: schedule.exportFormats,
        resolvedFrom: range.from.toDate(),
        resolvedTo: range.to.toDate(),
        deliveryLabel: buildDeliveryLabel(schedule.name, range.label, now),
        recipients: {
          createMany: {
            data: recipientUserIds.map((userId) => ({ userId }))
          }
        }
      }
    });

    await tx.customReportSchedule.update({
      where: { id: schedule.id },
      data: {
        lastRunKey: runKey,
        lastRunAt: now.toDate()
      }
    });

    return created;
  });

  await hydrateCustomReportDelivery(delivery.id);

  return delivery;
}

export async function runDueCustomReportSchedules(reference = dayjs()) {
  const schedules = await prisma.customReportSchedule.findMany({
    where: {
      isActive: true,
      customReportDefinition: {
        isActive: true
      }
    },
    select: {
      id: true,
      frequency: true,
      timeHour: true,
      timeMinute: true,
      dayOfWeek: true,
      dayOfMonth: true,
      lastRunKey: true,
      isActive: true
    }
  });

  for (const schedule of schedules) {
    if (!isScheduleDueNow(schedule, reference)) {
      continue;
    }
    try {
      await createCustomReportDeliveryFromSchedule(schedule.id, { now: reference });
    } catch (error) {
      console.error('[custom-report-schedule] failed', schedule.id, error);
    }
  }
}

export function startCustomReportScheduleWorker() {
  if (scheduleWorkerStarted || process.env.NODE_ENV === 'test') {
    return;
  }

  scheduleWorkerStarted = true;

  const tick = async () => {
    if (scheduleWorkerRunning) {
      return;
    }
    scheduleWorkerRunning = true;
    try {
      await runDueCustomReportSchedules();
    } finally {
      scheduleWorkerRunning = false;
    }
  };

  void tick();
  scheduleWorkerTimer = setInterval(() => {
    void tick();
  }, CUSTOM_REPORT_DELIVERY_POLL_MS);
}

export function stopCustomReportScheduleWorker() {
  if (scheduleWorkerTimer) {
    clearInterval(scheduleWorkerTimer);
    scheduleWorkerTimer = null;
  }
  scheduleWorkerStarted = false;
}
