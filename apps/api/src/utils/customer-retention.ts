import { ComplaintStatus, Prisma, PrismaClient, WarrantyStatus } from '@prisma/client';
import dayjs from 'dayjs';

type DB = PrismaClient | Prisma.TransactionClient;

export const DEFAULT_CUSTOMER_RETENTION_INACTIVE_DAYS = 90;
export const DEFAULT_CUSTOMER_RETENTION_WARRANTY_DAYS = 30;
export const DEFAULT_CUSTOMER_RETENTION_COMPLAINT_HOURS = 48;
export const DEFAULT_CUSTOMER_RETENTION_LIMIT = 80;

export type CustomerRetentionPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type CustomerRetentionReasonKey = 'OPEN_COMPLAINT' | 'WARRANTY_EXPIRING' | 'INACTIVE';

export interface CustomerRetentionReason {
  key: CustomerRetentionReasonKey;
  label: string;
  detail: string;
  priority: CustomerRetentionPriority;
}

export interface CustomerRetentionRow {
  customerId: string;
  customerCode: string;
  businessName: string;
  fullName: string;
  phone: string;
  region?: string | null;
  salesManagerName?: string | null;
  lastActivityAt?: string | null;
  daysSinceActivity: number | null;
  nextWarrantyExpiryAt?: string | null;
  upcomingWarrantyCount: number;
  openComplaintCount: number;
  oldestComplaintAt?: string | null;
  historyCounts: {
    sales: number;
    serviceJobs: number;
    warranties: number;
    onlineOrders: number;
  };
  highestPriority: CustomerRetentionPriority;
  reasons: CustomerRetentionReason[];
  suggestedAction: string;
}

export interface CustomerRetentionDesk {
  thresholds: {
    inactiveDays: number;
    warrantyDays: number;
    complaintHours: number;
  };
  summary: {
    totalCustomers: number;
    atRiskCustomers: number;
    inactiveCustomers: number;
    warrantyDueCustomers: number;
    complaintFollowUps: number;
    highPriorityCustomers: number;
  };
  rows: CustomerRetentionRow[];
}

interface LoadCustomerRetentionOptions {
  shopId: string;
  inactiveDays?: number;
  warrantyDays?: number;
  complaintHours?: number;
  limit?: number;
}

const retentionPriorityRank: Record<CustomerRetentionPriority, number> = {
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1
};

function maxDateValue(dates: Array<Date | null | undefined>) {
  return dates.reduce<Date | null>((latest, current) => {
    if (!current) {
      return latest;
    }
    if (!latest || current.getTime() > latest.getTime()) {
      return current;
    }
    return latest;
  }, null);
}

export function pickPrimaryRetentionReason(summary: CustomerRetentionDesk['summary']): CustomerRetentionReasonKey | null {
  if (summary.complaintFollowUps > 0) {
    return 'OPEN_COMPLAINT';
  }
  if (summary.warrantyDueCustomers > 0) {
    return 'WARRANTY_EXPIRING';
  }
  if (summary.inactiveCustomers > 0) {
    return 'INACTIVE';
  }
  return null;
}

export async function loadCustomerRetentionDesk(db: DB, options: LoadCustomerRetentionOptions): Promise<CustomerRetentionDesk> {
  const inactiveDays = options.inactiveDays ?? DEFAULT_CUSTOMER_RETENTION_INACTIVE_DAYS;
  const warrantyDays = options.warrantyDays ?? DEFAULT_CUSTOMER_RETENTION_WARRANTY_DAYS;
  const complaintHours = options.complaintHours ?? DEFAULT_CUSTOMER_RETENTION_COMPLAINT_HOURS;
  const limit = options.limit ?? DEFAULT_CUSTOMER_RETENTION_LIMIT;

  const todayStart = dayjs().startOf('day');
  const warrantyWindowEnd = dayjs().add(warrantyDays, 'day').endOf('day');

  const [customers, openComplaints] = await Promise.all([
    db.customer.findMany({
      where: {
        shopId: options.shopId,
        isArchived: false
      },
      select: {
        id: true,
        code: true,
        businessName: true,
        fullName: true,
        phone: true,
        region: true,
        salesManagerName: true,
        sales: {
          select: {
            saleDate: true
          },
          orderBy: {
            saleDate: 'desc'
          },
          take: 1
        },
        serviceJobs: {
          select: {
            openedAt: true
          },
          orderBy: {
            openedAt: 'desc'
          },
          take: 1
        },
        onlineOrders: {
          select: {
            orderDate: true
          },
          orderBy: {
            orderDate: 'desc'
          },
          take: 1
        },
        warranties: {
          where: {
            status: WarrantyStatus.ACTIVE,
            endDate: {
              gte: todayStart.toDate(),
              lte: warrantyWindowEnd.toDate()
            }
          },
          select: {
            id: true,
            endDate: true
          },
          orderBy: {
            endDate: 'asc'
          },
          take: 5
        },
        _count: {
          select: {
            sales: true,
            serviceJobs: true,
            warranties: true,
            onlineOrders: true
          }
        }
      }
    }),
    db.complaint.findMany({
      where: {
        shopId: options.shopId,
        status: {
          in: [ComplaintStatus.OPEN, ComplaintStatus.IN_REVIEW]
        }
      },
      select: {
        contactNumber: true,
        createdAt: true,
        status: true
      }
    })
  ]);

  const complaintsByPhone = new Map<string, Array<{ createdAt: Date; status: ComplaintStatus }>>();
  for (const complaint of openComplaints) {
    const bucket = complaintsByPhone.get(complaint.contactNumber) ?? [];
    bucket.push({
      createdAt: complaint.createdAt,
      status: complaint.status
    });
    complaintsByPhone.set(complaint.contactNumber, bucket);
  }

  const rows = customers
    .map<CustomerRetentionRow>((customer) => {
      const lastSaleAt = customer.sales[0]?.saleDate ?? null;
      const lastServiceAt = customer.serviceJobs[0]?.openedAt ?? null;
      const lastOnlineOrderAt = customer.onlineOrders[0]?.orderDate ?? null;
      const lastActivityAt = maxDateValue([lastSaleAt, lastServiceAt, lastOnlineOrderAt]);
      const daysSinceActivity = lastActivityAt ? dayjs().diff(lastActivityAt, 'day') : null;
      const complaintMatches = complaintsByPhone.get(customer.phone) ?? [];
      const oldestComplaintAt = complaintMatches.reduce<Date | null>((oldest, entry) => {
        if (!oldest || entry.createdAt.getTime() < oldest.getTime()) {
          return entry.createdAt;
        }
        return oldest;
      }, null);
      const complaintFollowUpCount = complaintMatches.filter((entry) => dayjs().diff(entry.createdAt, 'hour') >= complaintHours).length;
      const upcomingWarrantyCount = customer.warranties.length;
      const nextWarrantyExpiryAt = customer.warranties[0]?.endDate ?? null;

      const reasons: CustomerRetentionReason[] = [];

      if (complaintFollowUpCount > 0) {
        reasons.push({
          key: 'OPEN_COMPLAINT',
          label: 'Open Complaint',
          detail:
            complaintFollowUpCount === 1
              ? '1 complaint still needs customer follow-up'
              : `${complaintFollowUpCount} complaints still need customer follow-up`,
          priority: 'HIGH'
        });
      }

      if (upcomingWarrantyCount > 0 && nextWarrantyExpiryAt) {
        const daysLeft = Math.max(dayjs(nextWarrantyExpiryAt).diff(dayjs(), 'day'), 0);
        reasons.push({
          key: 'WARRANTY_EXPIRING',
          label: 'Warranty Due',
          detail:
            upcomingWarrantyCount === 1
              ? `1 active warranty expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`
              : `${upcomingWarrantyCount} active warranties expire within ${warrantyDays} days`,
          priority: 'MEDIUM'
        });
      }

      if (daysSinceActivity !== null && daysSinceActivity >= inactiveDays) {
        reasons.push({
          key: 'INACTIVE',
          label: 'Inactive Customer',
          detail: `No sale, service, or online order in the last ${daysSinceActivity} day${daysSinceActivity === 1 ? '' : 's'}`,
          priority: 'LOW'
        });
      }

      const highestPriority =
        reasons.sort((left, right) => retentionPriorityRank[right.priority] - retentionPriorityRank[left.priority])[0]?.priority ?? 'LOW';

      return {
        customerId: customer.id,
        customerCode: customer.code,
        businessName: customer.businessName,
        fullName: customer.fullName,
        phone: customer.phone,
        region: customer.region,
        salesManagerName: customer.salesManagerName,
        lastActivityAt: lastActivityAt?.toISOString() ?? null,
        daysSinceActivity,
        nextWarrantyExpiryAt: nextWarrantyExpiryAt?.toISOString() ?? null,
        upcomingWarrantyCount,
        openComplaintCount: complaintFollowUpCount,
        oldestComplaintAt: oldestComplaintAt?.toISOString() ?? null,
        historyCounts: {
          sales: customer._count.sales,
          serviceJobs: customer._count.serviceJobs,
          warranties: customer._count.warranties,
          onlineOrders: customer._count.onlineOrders
        },
        highestPriority,
        reasons,
        suggestedAction:
          complaintFollowUpCount > 0
            ? 'Call customer and close the complaint loop.'
            : upcomingWarrantyCount > 0
              ? 'Call before warranty expiry and invite the customer back.'
              : 'Re-engage this customer for service or repeat purchase follow-up.'
      };
    })
    .filter((row) => row.reasons.length > 0)
    .sort((left, right) => {
      const priorityDelta = retentionPriorityRank[right.highestPriority] - retentionPriorityRank[left.highestPriority];
      if (priorityDelta !== 0) {
        return priorityDelta;
      }
      return (right.daysSinceActivity ?? 0) - (left.daysSinceActivity ?? 0);
    });

  return {
    thresholds: {
      inactiveDays,
      warrantyDays,
      complaintHours
    },
    summary: {
      totalCustomers: customers.length,
      atRiskCustomers: rows.length,
      inactiveCustomers: rows.filter((row) => row.reasons.some((reason) => reason.key === 'INACTIVE')).length,
      warrantyDueCustomers: rows.filter((row) => row.reasons.some((reason) => reason.key === 'WARRANTY_EXPIRING')).length,
      complaintFollowUps: rows.filter((row) => row.reasons.some((reason) => reason.key === 'OPEN_COMPLAINT')).length,
      highPriorityCustomers: rows.filter((row) => row.highestPriority === 'HIGH').length
    },
    rows: rows.slice(0, limit)
  };
}
