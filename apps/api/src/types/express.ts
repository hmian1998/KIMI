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
