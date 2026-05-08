export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  roles: string[];
  permissions: string[];
  shopIds: string[];
  aiAccess: string[];
  moduleAccess: string[];
  approvalAccess: string[];
  reportAccess: string[];
  financeAccess: string[];
  aiAccessCustom?: string[];
  moduleAccessCustom?: string[];
  approvalAccessCustom?: string[];
  reportAccessCustom?: string[];
  financeAccessCustom?: string[];
  roleProfileId?: string | null;
  roleProfileName?: string | null;
  employeeProfile?: {
    id: string;
    shopId: string;
    employeeNo: string;
    fullName: string;
    department: string;
    designation: string;
    isActive: boolean;
  } | null;
}

export interface Shop {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  receiptHeaderTitle?: string | null;
  receiptHeaderSubtitle?: string | null;
  printLogoDataUrl?: string | null;
  receiptFooterLine1?: string | null;
  receiptFooterLine2?: string | null;
  receiptFooterLine3?: string | null;
  bankName?: string | null;
  bankAccountName?: string | null;
  bankAccountNumber?: string | null;
  supportsWholesalePricing: boolean;
  supportsPurchasing: boolean;
  supportsSales: boolean;
  supportsServices: boolean;
  supportsShowroom: boolean;
  supportsInterShopTransfers: boolean;
  servicePlatformManagedByParts?: boolean;
  maxPlatforms: number;
  operatingOpenHour?: number;
  operatingOpenMinute?: number;
  operatingCloseHour?: number;
  operatingCloseMinute?: number;
  attendanceCutoffHour?: number;
  attendanceCutoffMinute?: number;
  lateAttendanceWindowMinutes?: number;
  overtimeLimitMinutes?: number;
  isActive?: boolean;
}
