import { AttendanceDayControlStatus, Prisma, PrismaClient } from '@prisma/client';
import dayjs from 'dayjs';
import { getAttendanceCutoffForShop, getLateAttendanceWindowMinutes, getShopOperatingHours } from '../constants/hr.js';
import { HttpError } from './errors.js';

type DbClient = PrismaClient | Prisma.TransactionClient;

type AttendanceGateShop = {
  id: string;
  code: string;
  name: string;
  attendanceCutoffHour?: number | null;
  attendanceCutoffMinute?: number | null;
  operatingOpenHour?: number | null;
  operatingOpenMinute?: number | null;
  operatingCloseHour?: number | null;
  operatingCloseMinute?: number | null;
  lateAttendanceWindowMinutes?: number | null;
};

type AttendanceDayControlRecord = Awaited<ReturnType<typeof getAttendanceDayControl>>;

function normalizeAttendanceDate(value: Date) {
  return dayjs(value).startOf('day').toDate();
}

function formatActorLabel(control?: AttendanceDayControlRecord, key: 'openedBy' | 'submittedBy' | 'lastSavedBy' = 'openedBy') {
  const actor = control?.[key];
  return actor?.fullName?.trim() || actor?.username?.trim() || null;
}

function formatAttendanceActor(
  actor?: {
    fullName?: string | null;
    username?: string | null;
  } | null
) {
  return actor?.fullName?.trim() || actor?.username?.trim() || null;
}

export function isTodayAttendanceDate(value: Date) {
  return dayjs(value).startOf('day').isSame(dayjs().startOf('day'), 'day');
}

export async function getAttendanceDayControl(db: DbClient, shopId: string, attendanceDate: Date) {
  return db.attendanceDayControl.findUnique({
    where: {
      shopId_attendanceDate: {
        shopId,
        attendanceDate: normalizeAttendanceDate(attendanceDate)
      }
    },
    include: {
      openedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      submittedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      lastSavedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      },
      reopenedBy: {
        select: {
          id: true,
          username: true,
          fullName: true
        }
      }
    }
  });
}

export function buildAttendanceDayGate(input: {
  shop: AttendanceGateShop;
  attendanceDate: Date;
  control: AttendanceDayControlRecord | null;
  currentUserId?: string | null;
  currentUserCanOverride?: boolean;
}) {
  const normalizedDate = dayjs(input.attendanceDate).startOf('day');
  const isToday = normalizedDate.isSame(dayjs().startOf('day'), 'day');
  const cutoff = getAttendanceCutoffForShop(input.shop.code, input.shop);
  const operatingHours = getShopOperatingHours(input.shop.code, input.shop);
  const lateAttendanceWindowMinutes = getLateAttendanceWindowMinutes(input.shop.code, input.shop);
  const cutoffAt = normalizedDate.hour(cutoff.hour).minute(cutoff.minute).second(0).millisecond(0);
  const opensAt = normalizedDate
    .hour(operatingHours.openHour)
    .minute(operatingHours.openMinute)
    .second(0)
    .millisecond(0);
  const closesAt = normalizedDate
    .hour(operatingHours.closeHour)
    .minute(operatingHours.closeMinute)
    .second(0)
    .millisecond(0);
  const opened = Boolean(input.control);
  const submitted = Boolean(input.control?.submittedAt);
  const openedAt = input.control?.openedAt ? dayjs(input.control.openedAt) : null;
  const openedAfterCutoff = Boolean(openedAt && openedAt.isAfter(cutoffAt));
  const submissionDeadlineAt =
    openedAfterCutoff && openedAt
      ? openedAt.add(lateAttendanceWindowMinutes, 'minute')
      : cutoffAt;
  const submissionWindowExpired = isToday && opened && dayjs().isAfter(submissionDeadlineAt);
  const currentUserOwnsSession = Boolean(
    input.currentUserId && input.control?.openedById && input.control.openedById === input.currentUserId
  );
  const currentUserCanOverride = Boolean(input.currentUserCanOverride);
  const lockedForNormalUsers = isToday && dayjs().isAfter(cutoffAt);
  const needsOpen = isToday && !opened;
  const needsSubmit = isToday && opened && !submitted;
  const readyForOperations = !isToday || submitted;
  const hasSavedDraft = Boolean(input.control?.lastSavedAt);

  let status: 'NOT_REQUIRED' | 'NOT_OPENED' | 'OPEN' | 'SUBMITTED' = 'NOT_REQUIRED';
  if (isToday) {
    status = submitted ? 'SUBMITTED' : opened ? 'OPEN' : 'NOT_OPENED';
  }

  let blockingTitle = '';
  let blockingMessage = '';
  if (isToday && !submitted) {
    if (!opened) {
      blockingTitle = 'Attendance must be opened and submitted first';
      blockingMessage = `Open today's attendance for ${input.shop.code} first. Only one user can manage attendance for this shop each day, and Service Platform / Parts Desk stay locked until attendance is submitted by ${submissionDeadlineAt.format('hh:mm A')}.`;
    } else if (submissionWindowExpired) {
      blockingTitle = submitted ? 'Attendance is locked after final submit' : 'Late attendance submit window has expired';
      blockingMessage = `Today's attendance for ${input.shop.code} had to be finalized by ${submissionDeadlineAt.format('hh:mm A')}. ${currentUserCanOverride ? 'Admin/manager can reopen attendance with a reason if a correction is still needed.' : 'Ask admin/manager to reopen attendance and complete it.'}`;
    } else if (currentUserOwnsSession) {
      blockingTitle = 'Finish today attendance submission first';
      blockingMessage = `You opened today's attendance for ${input.shop.code} at ${dayjs(input.control?.openedAt).format('hh:mm A')}. Submit it by ${submissionDeadlineAt.format('hh:mm A')} to unlock Service Platform and Parts Desk.`;
    } else if (currentUserCanOverride) {
      blockingTitle = 'Attendance is open under another user';
      blockingMessage = `${formatActorLabel(input.control) ?? 'Another user'} opened today's attendance for ${input.shop.code} at ${dayjs(input.control?.openedAt).format('hh:mm A')}. Admin/manager can still review and submit it by ${submissionDeadlineAt.format('hh:mm A')}.`;
    } else {
      blockingTitle = 'Attendance is already being handled by another user';
      blockingMessage = `${formatActorLabel(input.control) ?? 'Another user'} opened today's attendance for ${input.shop.code} at ${dayjs(input.control?.openedAt).format('hh:mm A')}. Only that user can complete and submit it, and operations stay locked until then.`;
    }
  }

  return {
    shopId: input.shop.id,
    shopCode: input.shop.code,
    shopName: input.shop.name,
    attendanceDate: normalizedDate.toISOString(),
    isToday,
    status,
    opened,
    submitted,
    readyForOperations,
    needsOpen,
    needsSubmit,
    openedAfterCutoff,
    submissionWindowExpired,
    currentUserOwnsSession,
    currentUserCanOverride,
    currentUserCanOpen:
      isToday &&
      (!opened || (submissionWindowExpired && currentUserCanOverride)),
    currentUserCanSave:
      isToday &&
      opened &&
      !submissionWindowExpired &&
      (currentUserOwnsSession || currentUserCanOverride),
    currentUserCanSubmit:
      isToday &&
      opened &&
      !submissionWindowExpired &&
      (currentUserOwnsSession || currentUserCanOverride),
    hasSavedDraft,
    openedById: input.control?.openedById ?? null,
    openedByName: formatActorLabel(input.control, 'openedBy'),
    openedAt: input.control?.openedAt?.toISOString() ?? null,
    submittedById: input.control?.submittedById ?? null,
    submittedByName: formatActorLabel(input.control, 'submittedBy'),
    submittedAt: input.control?.submittedAt?.toISOString() ?? null,
    lastSavedById: input.control?.lastSavedById ?? null,
    lastSavedByName: formatActorLabel(input.control, 'lastSavedBy'),
    lastSavedAt: input.control?.lastSavedAt?.toISOString() ?? null,
    reopenedById: input.control?.reopenedById ?? null,
    reopenedByName: formatAttendanceActor(input.control?.reopenedBy),
    reopenedAt: input.control?.reopenedAt?.toISOString() ?? null,
    reopenReason: input.control?.reopenReason ?? null,
    cutoffAt: cutoffAt.toISOString(),
    cutoffLabel: cutoffAt.format('hh:mm A'),
    submissionDeadlineAt: submissionDeadlineAt.toISOString(),
    submissionDeadlineLabel: submissionDeadlineAt.format('hh:mm A'),
    openingTimeLabel: opensAt.format('hh:mm A'),
    closingTimeLabel: closesAt.format('hh:mm A'),
    lateAttendanceWindowMinutes,
    lockedForNormalUsers,
    blockingTitle,
    blockingMessage
  };
}

export async function buildTodayAttendanceDayGate(db: DbClient, shop: AttendanceGateShop, currentUserId?: string | null) {
  const attendanceDate = dayjs().startOf('day').toDate();
  const resolvedShop =
    shop.attendanceCutoffHour != null &&
    shop.attendanceCutoffMinute != null &&
    shop.operatingOpenHour != null &&
    shop.operatingOpenMinute != null &&
    shop.operatingCloseHour != null &&
    shop.operatingCloseMinute != null &&
    shop.lateAttendanceWindowMinutes != null
      ? shop
      : await db.shop.findUniqueOrThrow({
          where: { id: shop.id },
          select: {
            id: true,
            code: true,
            name: true,
            attendanceCutoffHour: true,
            attendanceCutoffMinute: true,
            operatingOpenHour: true,
            operatingOpenMinute: true,
            operatingCloseHour: true,
            operatingCloseMinute: true,
            lateAttendanceWindowMinutes: true
          }
        });
  const control = await getAttendanceDayControl(db, shop.id, attendanceDate);
  return buildAttendanceDayGate({
    shop: resolvedShop,
    attendanceDate,
    control,
    currentUserId
  });
}

export async function openAttendanceDayControl(input: {
  db: DbClient;
  shop: AttendanceGateShop;
  attendanceDate: Date;
  userId: string;
  canOverrideExisting?: boolean;
  reopenReason?: string | null;
}) {
  const attendanceDate = normalizeAttendanceDate(input.attendanceDate);
  const existing = await getAttendanceDayControl(input.db, input.shop.id, attendanceDate);
  if (existing) {
    const gate = buildAttendanceDayGate({
      shop: input.shop,
      attendanceDate,
      control: existing,
      currentUserId: input.userId,
      currentUserCanOverride: input.canOverrideExisting
    });

    if (gate.submissionWindowExpired && input.canOverrideExisting) {
      if (!input.reopenReason?.trim() || input.reopenReason.trim().length < 5) {
        throw new HttpError(400, 'Reopen reason must be at least 5 characters.');
      }
      return input.db.attendanceDayControl.update({
        where: { id: existing.id },
        data: {
          openedById: input.userId,
          openedAt: new Date(),
          lastSavedById: input.userId,
          lastSavedAt: new Date(),
          status: AttendanceDayControlStatus.OPEN,
          submittedAt: null,
          submittedById: null,
          reopenedAt: new Date(),
          reopenedById: input.userId,
          reopenReason: input.reopenReason.trim()
        },
        include: {
          openedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          },
          submittedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          },
          lastSavedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          },
          reopenedBy: {
            select: {
              id: true,
              username: true,
              fullName: true
            }
          }
        }
      });
    }

    if (existing.submittedAt) {
      return existing;
    }

    if (existing.openedById !== input.userId && !input.canOverrideExisting) {
      throw new HttpError(
        409,
        `${formatActorLabel(existing) ?? 'Another user'} already opened today's attendance for ${input.shop.code}. Only one user can manage attendance for this shop per day.`
      );
    }
    return existing;
  }

  try {
    return await input.db.attendanceDayControl.create({
      data: {
        shopId: input.shop.id,
        attendanceDate,
        status: AttendanceDayControlStatus.OPEN,
        openedById: input.userId,
        lastSavedById: input.userId
      },
      include: {
        openedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        submittedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        lastSavedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        },
        reopenedBy: {
          select: {
            id: true,
            username: true,
            fullName: true
          }
        }
      }
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      const concurrent = await getAttendanceDayControl(input.db, input.shop.id, attendanceDate);
      if (concurrent) {
        if (concurrent.openedById !== input.userId && !concurrent.submittedAt) {
          throw new HttpError(
            409,
            `${formatActorLabel(concurrent) ?? 'Another user'} already opened today's attendance for ${input.shop.code}. Only one user can manage attendance for this shop per day.`
          );
        }
        return concurrent;
      }
    }
    throw error;
  }
}

export async function assertAttendanceDayCanBeSubmitted(input: {
  db: DbClient;
  shop: AttendanceGateShop;
  attendanceDate: Date;
  userId?: string | null;
  canOverrideOwnership?: boolean;
}) {
  if (!isTodayAttendanceDate(input.attendanceDate)) {
    return null;
  }

  const control = await getAttendanceDayControl(input.db, input.shop.id, input.attendanceDate);
  if (!control) {
    throw new HttpError(
      409,
      `Open today's attendance for ${input.shop.code} first. Only one user can manage daily attendance, and Service Platform / Parts Desk stay locked until it is submitted.`
    );
  }

  const gate = buildAttendanceDayGate({
    shop: input.shop,
    attendanceDate: input.attendanceDate,
    control,
    currentUserId: input.userId,
    currentUserCanOverride: input.canOverrideOwnership
  });

  if (gate.submissionWindowExpired) {
    throw new HttpError(
      409,
      `Today's attendance for ${input.shop.code} missed the late submit window. It had to be submitted by ${gate.submissionDeadlineLabel}. Ask admin/manager to reopen attendance and complete it.`
    );
  }

  if (!input.userId || (!input.canOverrideOwnership && control.openedById !== input.userId)) {
    throw new HttpError(
      409,
      `${formatActorLabel(control) ?? 'Another user'} opened today's attendance for ${input.shop.code}. Only that user${input.canOverrideOwnership ? ' or admin/manager' : ''} can save or submit it.`
    );
  }

  return control;
}

export async function markAttendanceDaySubmitted(input: {
  db: DbClient;
  controlId: string;
  userId?: string | null;
}) {
  return input.db.attendanceDayControl.update({
    where: { id: input.controlId },
    data: {
      status: AttendanceDayControlStatus.SUBMITTED,
      submittedById: input.userId ?? null,
      submittedAt: new Date(),
      lastSavedById: input.userId ?? null,
      lastSavedAt: new Date()
    }
  });
}

export function assertAttendanceOperationsReady(gate: ReturnType<typeof buildAttendanceDayGate>, areaLabel: string) {
  if (gate.readyForOperations) {
    return;
  }

  throw new HttpError(
    409,
    `${gate.blockingTitle || `${areaLabel} is locked until attendance is submitted`}. ${gate.blockingMessage || `Open and submit today's attendance for ${gate.shopCode} first.`}`
  );
}
