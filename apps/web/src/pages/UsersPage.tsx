import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Col,
  Row,
  Select,
  Space,
  Tag,
  Table,
  Typography,
  message
} from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { api, getApiErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import './UsersPage.css';
import CustomReportGeneratorModal from './users/CustomReportGeneratorModal';
import {
  AI_ACCESS_OPTIONS,
  APPROVAL_ACCESS_OPTIONS,
  CONTROL_MODULE_OPTIONS,
  CONTROL_SUITE_PRESETS,
  FINANCE_ACCESS_OPTIONS,
  REPORT_ACCESS_OPTIONS,
  REPORT_ACCESS_TEMPLATES
} from '../utils/control-suite';
import { sortByText } from '../utils/sort';
import { toUppercaseValue } from '../utils/text';

interface UserRightsFeedback {
  type: 'success' | 'error';
  message: string;
}

function summarizeKeys(keys: string[] | undefined, options: Array<{ value: string; label: string }>) {
  if (!Array.isArray(keys) || keys.length === 0) {
    return 'Default';
  }

  const labelMap = new Map(options.map((item) => [item.value, item.label]));
  return keys.map((key) => labelMap.get(key) ?? key).join(', ');
}

function uniqueNormalized(values: string[]) {
  return Array.from(new Set(values.map((value) => String(value || '').trim()).filter(Boolean)));
}

function buildRoleAccess(roleIds: string[] | undefined, roles: any[]) {
  const selectedRoles = roles.filter((role) => Array.isArray(roleIds) && roleIds.includes(role.id));
  const roleNames = selectedRoles.map((role) => String(role.name));
  const permissionKeys = uniqueNormalized(
    selectedRoles.flatMap((role) =>
      Array.isArray(role.rolePermissions) ? role.rolePermissions.map((entry: any) => String(entry.permission?.key || '')) : []
    )
  );
  const permissionSet = new Set(permissionKeys);
  const roleSet = new Set(roleNames);
  const aiKeys: string[] = [];
  const moduleKeys = ['dashboard'];
  const approvalKeys: string[] = [];
  const reportKeys: string[] = [];
  const financeKeys: string[] = [];

  if (roleSet.has('System Admin')) {
    return {
      aiKeys: AI_ACCESS_OPTIONS.map((item) => String(item.value)),
      moduleKeys: CONTROL_MODULE_OPTIONS.map((item) => String(item.value)),
      approvalKeys: APPROVAL_ACCESS_OPTIONS.map((item) => String(item.value)),
      reportKeys: REPORT_ACCESS_OPTIONS.map((item) => String(item.value)),
      financeKeys: FINANCE_ACCESS_OPTIONS.map((item) => String(item.value))
    };
  }

  if (permissionSet.has('reports.view')) {
    aiKeys.push('assistant-use', 'assistant-multi-shop', 'assistant-detailed-print');
  }

  if (permissionSet.has('customers.manage')) moduleKeys.push('customers');
  if (permissionSet.has('sales.manage')) moduleKeys.push('sales');
  if (permissionSet.has('showroom.manage')) moduleKeys.push('showroom');
  if (permissionSet.has('service.manage') || permissionSet.has('inventory.manage')) moduleKeys.push('services');
  if (permissionSet.has('inventory.manage')) moduleKeys.push('inventory');
  if (permissionSet.has('transfer.manage')) moduleKeys.push('transfers');
  if (permissionSet.has('purchase.manage')) moduleKeys.push('purchases');
  if (permissionSet.has('warranty.manage')) moduleKeys.push('warranty');
  if (permissionSet.has('accounts.manage')) moduleKeys.push('finance');
  if (permissionSet.has('hr.manage') || permissionSet.has('payroll.manage')) moduleKeys.push('hr');
  if (roleSet.has('Shop Manager') || permissionSet.has('settings.manage')) moduleKeys.push('communications');
  if (permissionSet.has('online.manage')) moduleKeys.push('online');
  if (permissionSet.has('reports.view')) moduleKeys.push('reports');
  if (permissionSet.has('settings.manage')) moduleKeys.push('settings');
  if (permissionSet.has('reports.view')) {
    reportKeys.push(...REPORT_ACCESS_OPTIONS.map((item) => String(item.value)));
  }

  if (permissionSet.has('accounts.manage')) {
    approvalKeys.push(
      'daily-closing',
      'voucher-cancellation',
      'voucher-cancellation-customer-payment',
      'voucher-cancellation-customer-advance',
      'voucher-cancellation-supplier-payment',
      'credit-sale-void'
    );
  }
  if (permissionSet.has('inventory.manage')) approvalKeys.push('stock-adjustment', 'bulk-inventory-import', 'product-delete');
  if (permissionSet.has('purchase.manage')) approvalKeys.push('purchase-cancellation', 'purchase-return');
  if (permissionSet.has('showroom.manage')) approvalKeys.push('showroom-purchase');
  if (permissionSet.has('transfer.manage')) approvalKeys.push('transfer-request');
  if (permissionSet.has('sales.manage')) approvalKeys.push('sale-return', 'credit-sale-void');
  if (permissionSet.has('customers.manage')) approvalKeys.push('customer-delete');
  if (permissionSet.has('warranty.manage')) approvalKeys.push('warranty-review');

  if (permissionSet.has('accounts.manage')) {
    financeKeys.push(
      'finance-desk-expense',
      'finance-desk-customer-payment',
      'finance-desk-customer-advance',
      'finance-desk-supplier-payment',
      'finance-desk-treasury',
      'finance-closing-workspace',
      'finance-closing-create',
      'finance-ledgers-view',
      'finance-voucher-cancellation-request',
      'finance-period-lock-manage'
    );
  }

  return {
    aiKeys: uniqueNormalized(aiKeys),
    moduleKeys: uniqueNormalized(moduleKeys),
    approvalKeys: uniqueNormalized(approvalKeys),
    reportKeys: uniqueNormalized(reportKeys),
    financeKeys: uniqueNormalized(financeKeys)
  };
}

function includesSystemAdmin(roleIds: string[] | undefined, roles: any[]) {
  const selectedRoles = roles.filter((role) => Array.isArray(roleIds) && roleIds.includes(role.id));
  return selectedRoles.some((role) => String(role.name).trim().toLowerCase() === 'system admin');
}

export function UsersPage() {
  const { shops, user, reloadUser } = useAuth();
  const [permissionForm] = Form.useForm();
  const [roleForm] = Form.useForm();
  const [roleProfileForm] = Form.useForm();
  const [userForm] = Form.useForm();
  const [assignForm] = Form.useForm();

  const [permissions, setPermissions] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [roleProfiles, setRoleProfiles] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [roleSearch, setRoleSearch] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [profileSearch, setProfileSearch] = useState('');
  const [pageFeedback, setPageFeedback] = useState<UserRightsFeedback | null>(null);
  const [permissionFeedback, setPermissionFeedback] = useState<UserRightsFeedback | null>(null);
  const [roleFeedback, setRoleFeedback] = useState<UserRightsFeedback | null>(null);
  const [roleProfileFeedback, setRoleProfileFeedback] = useState<UserRightsFeedback | null>(null);
  const [userFeedback, setUserFeedback] = useState<UserRightsFeedback | null>(null);
  const [assignmentFeedback, setAssignmentFeedback] = useState<UserRightsFeedback | null>(null);
  const [lifecycleFeedback, setLifecycleFeedback] = useState<UserRightsFeedback | null>(null);
  const [roleProfileEditId, setRoleProfileEditId] = useState<string | null>(null);
  const [permissionRoleSetupOpen, setPermissionRoleSetupOpen] = useState(false);
  const [roleProfileSetupOpen, setRoleProfileSetupOpen] = useState(false);
  const [userSetupOpen, setUserSetupOpen] = useState(false);
  const [userControlOpen, setUserControlOpen] = useState(false);
  const [customReportGeneratorOpen, setCustomReportGeneratorOpen] = useState(false);
  const [customReportGeneratorLaunchMode, setCustomReportGeneratorLaunchMode] = useState<'generator' | 'channels'>('generator');
  const [userLifecycleOpen, setUserLifecycleOpen] = useState(false);
  const [userLifecycleLoading, setUserLifecycleLoading] = useState(false);
  const [userLifecycle, setUserLifecycle] = useState<any | null>(null);
  const [approvalReassignOpen, setApprovalReassignOpen] = useState(false);
  const [approvalReassignLoading, setApprovalReassignLoading] = useState(false);
  const [approvalReassignSubmitting, setApprovalReassignSubmitting] = useState(false);
  const [approvalReassignState, setApprovalReassignState] = useState<any | null>(null);
  const [approvalReassignTargetId, setApprovalReassignTargetId] = useState<string>('');
  const [approvalReassignReason, setApprovalReassignReason] = useState('');
  const selectedCreateRoleProfileId = Form.useWatch('roleProfileId', userForm) as string | undefined;
  const selectedAssignRoleProfileId = Form.useWatch('roleProfileId', assignForm) as string | undefined;
  const selectedCreateRoleIds = (Form.useWatch('roleIds', userForm) as string[] | undefined) ?? [];
  const selectedAssignRoleIds = (Form.useWatch('roleIds', assignForm) as string[] | undefined) ?? [];

  const isSystemAdmin = user?.roles.includes('System Admin') === true;
  const permissionOptions = useMemo(
    () =>
      sortByText(permissions, (permission) => permission.key).map((permission) => ({
        value: permission.id,
        label: permission.key
      })),
    [permissions]
  );
  const roleOptions = useMemo(
    () =>
      sortByText(roles, (role) => role.name).map((role) => ({
        value: role.id,
        label: role.name
      })),
    [roles]
  );
  const shopOptions = useMemo(
    () =>
      sortByText(shops, (shop) => `${shop.code} - ${shop.name}`).map((shop) => ({
        value: shop.id,
        label: `${shop.code} - ${shop.name}`
      })),
    [shops]
  );
  const roleProfileOptions = useMemo(
    () =>
      sortByText(roleProfiles, (profile) => profile.name).map((profile) => ({
        value: profile.id,
        label: profile.name
      })),
    [roleProfiles]
  );
  const userOptions = useMemo(
    () =>
      sortByText(users, (row) => `${row.username} - ${row.fullName}`).map((row) => ({
        value: row.id,
        label: `${row.username} - ${row.fullName}`
      })),
    [users]
  );

  const createUserAllowsMultiShop = true;
  const assignUserAllowsMultiShop = true;
  const createUsesRoleProfile = Boolean(selectedCreateRoleProfileId);
  const assignUsesRoleProfile = Boolean(selectedAssignRoleProfileId);
  const createRoleAccess = useMemo(() => buildRoleAccess(selectedCreateRoleIds, roles), [selectedCreateRoleIds, roles]);
  const assignRoleAccess = useMemo(() => buildRoleAccess(selectedAssignRoleIds, roles), [selectedAssignRoleIds, roles]);
  const createHasSystemAdminRole = useMemo(() => includesSystemAdmin(selectedCreateRoleIds, roles), [selectedCreateRoleIds, roles]);
  const assignHasSystemAdminRole = useMemo(() => includesSystemAdmin(selectedAssignRoleIds, roles), [selectedAssignRoleIds, roles]);
  const createModuleOptions = useMemo(
    () => CONTROL_MODULE_OPTIONS.filter((item) => createRoleAccess.moduleKeys.includes(String(item.value))),
    [createRoleAccess.moduleKeys]
  );
  const createApprovalOptions = useMemo(
    () => APPROVAL_ACCESS_OPTIONS.filter((item) => createRoleAccess.approvalKeys.includes(String(item.value))),
    [createRoleAccess.approvalKeys]
  );
  const createReportOptions = useMemo(
    () => REPORT_ACCESS_OPTIONS.filter((item) => createRoleAccess.reportKeys.includes(String(item.value))),
    [createRoleAccess.reportKeys]
  );
  const createFinanceOptions = useMemo(
    () => FINANCE_ACCESS_OPTIONS.filter((item) => createRoleAccess.financeKeys.includes(String(item.value))),
    [createRoleAccess.financeKeys]
  );
  const createAiOptions = useMemo(
    () => AI_ACCESS_OPTIONS.filter((item) => createRoleAccess.aiKeys.includes(String(item.value))),
    [createRoleAccess.aiKeys]
  );
  const assignModuleOptions = useMemo(
    () => CONTROL_MODULE_OPTIONS.filter((item) => assignRoleAccess.moduleKeys.includes(String(item.value))),
    [assignRoleAccess.moduleKeys]
  );
  const assignApprovalOptions = useMemo(
    () => APPROVAL_ACCESS_OPTIONS.filter((item) => assignRoleAccess.approvalKeys.includes(String(item.value))),
    [assignRoleAccess.approvalKeys]
  );
  const assignReportOptions = useMemo(
    () => REPORT_ACCESS_OPTIONS.filter((item) => assignRoleAccess.reportKeys.includes(String(item.value))),
    [assignRoleAccess.reportKeys]
  );
  const assignFinanceOptions = useMemo(
    () => FINANCE_ACCESS_OPTIONS.filter((item) => assignRoleAccess.financeKeys.includes(String(item.value))),
    [assignRoleAccess.financeKeys]
  );
  const assignAiOptions = useMemo(
    () => AI_ACCESS_OPTIONS.filter((item) => assignRoleAccess.aiKeys.includes(String(item.value))),
    [assignRoleAccess.aiKeys]
  );

  const normalizeShopIds = (shopIds: string[] | string | undefined) => {
    if (Array.isArray(shopIds)) {
      return shopIds.filter(Boolean);
    }
    if (shopIds) {
      return [shopIds];
    }
    return [];
  };

  const loadUserLifecycle = async (userId: string) => {
    setUserLifecycleLoading(true);
    setLifecycleFeedback(null);
    try {
      const res = await api.get(`/users/${userId}/lifecycle`);
      setUserLifecycle(res.data);
      setUserLifecycleOpen(true);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load user lifecycle');
      setLifecycleFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setUserLifecycleLoading(false);
    }
  };

  const runLifecycleAction = async (action: 'archive' | 'reactivate' | 'delete') => {
    if (!userLifecycle?.id) {
      return;
    }

    try {
      setLifecycleFeedback(null);
      if (action === 'delete') {
        await api.delete(`/users/${userLifecycle.id}`);
        message.success('User deleted');
      } else {
        const status = action === 'archive' ? 'INACTIVE' : 'ACTIVE';
        await api.patch(`/users/${userLifecycle.id}/status`, { status });
        message.success(action === 'archive' ? 'User archived' : 'User reactivated');
      }

      await load();
      if (action === 'delete') {
        setUserLifecycleOpen(false);
        setUserLifecycle(null);
      } else {
        const refreshed = await api.get(`/users/${userLifecycle.id}/lifecycle`);
        setUserLifecycle(refreshed.data);
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, `Failed to ${action} user`);
      setLifecycleFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  const openApprovalReassignModal = async (approvalId: string) => {
    try {
      setApprovalReassignLoading(true);
      const response = await api.get(`/hr/approvals/${approvalId}/reassign-candidates`);
      setApprovalReassignState(response.data);
      setApprovalReassignTargetId('');
      setApprovalReassignReason('');
      setApprovalReassignOpen(true);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load reassignment options');
      setLifecycleFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalReassignLoading(false);
    }
  };

  const submitApprovalReassign = async () => {
    if (!approvalReassignState?.approval?.id) {
      return;
    }
    if (!approvalReassignTargetId) {
      message.error('Select the new reviewer first.');
      return;
    }
    if (approvalReassignReason.trim().length < 3) {
      message.error('Add a short reassignment reason.');
      return;
    }

    try {
      setApprovalReassignSubmitting(true);
      await api.patch(`/hr/approvals/${approvalReassignState.approval.id}/reassign`, {
        assignedToEmpId: approvalReassignTargetId,
        reason: approvalReassignReason.trim()
      });
      message.success('Approval reassigned');
      setApprovalReassignOpen(false);
      setApprovalReassignState(null);
      setApprovalReassignTargetId('');
      setApprovalReassignReason('');
      if (userLifecycle?.id) {
        await loadUserLifecycle(userLifecycle.id);
      }
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to reassign approval');
      setLifecycleFeedback({ type: 'error', message: detail });
      message.error(detail);
    } finally {
      setApprovalReassignSubmitting(false);
    }
  };

  const applyRoleProfileReportTemplate = (templateKey: string) => {
    const template = REPORT_ACCESS_TEMPLATES.find((entry) => entry.key === templateKey);
    if (!template) {
      return;
    }

    const currentModules = (roleProfileForm.getFieldValue('moduleAccess') as string[] | undefined) ?? [];
    roleProfileForm.setFieldsValue({
      moduleAccess: uniqueNormalized([...currentModules, 'reports']),
      reportAccess: [...template.reportAccess]
    });
    message.success(`${template.label} applied to the control profile.`);
  };

  const applyUserReportTemplate = (
    target: 'create' | 'assign',
    templateKey: string,
    allowedOptions: Array<{ value: string; label: string }>
  ) => {
    const template = REPORT_ACCESS_TEMPLATES.find((entry) => entry.key === templateKey);
    if (!template) {
      return;
    }

    const form = target === 'create' ? userForm : assignForm;
    const allowedKeys = new Set(allowedOptions.map((option) => String(option.value)));
    const nextReports = template.reportAccess.filter((key) => allowedKeys.has(key));
    const currentModules = (form.getFieldValue('moduleAccessCustom') as string[] | undefined) ?? [];
    const nextModules = (target === 'create' ? createModuleOptions : assignModuleOptions).some((option) => option.value === 'reports')
      ? uniqueNormalized([...currentModules, 'reports'])
      : currentModules;

    form.setFieldsValue({
      moduleAccessCustom: nextModules,
      reportAccessCustom: nextReports
    });

    if (nextReports.length === 0) {
      message.warning(`${template.label} does not match the currently selected backend role.`);
      return;
    }

    if (nextReports.length < template.reportAccess.length) {
      message.info(`${template.label} applied with only the reports allowed by the selected backend role.`);
      return;
    }

    message.success(`${template.label} applied.`);
  };

  const applyRoleProfilePreset = (presetKey: keyof typeof CONTROL_SUITE_PRESETS) => {
    const preset = CONTROL_SUITE_PRESETS[presetKey];
    if (!preset) {
      return;
    }

    roleProfileForm.setFieldsValue({
      name: roleProfileForm.getFieldValue('name') || preset.label,
      moduleAccess: [...preset.moduleAccess],
      approvalAccess: [...preset.approvalAccess],
      reportAccess: [...preset.reportAccess],
      financeAccess: [...preset.financeAccess]
    });
    message.success(`${preset.label} applied to the control profile.`);
  };

  const applyControlPreset = (target: 'create' | 'assign', presetKey: keyof typeof CONTROL_SUITE_PRESETS) => {
    const preset = CONTROL_SUITE_PRESETS[presetKey];
    if (!preset) {
      return;
    }

    const form = target === 'create' ? userForm : assignForm;
    const matchingProfile = roleProfiles.find(
      (profile) => String(profile.name).trim().toLowerCase() === preset.label.trim().toLowerCase()
    );

    form.setFieldsValue({
      roleProfileId: matchingProfile?.id ?? undefined,
      aiAccessCustom: matchingProfile ? [] : [],
      moduleAccessCustom: matchingProfile ? [] : [...preset.moduleAccess],
      approvalAccessCustom: matchingProfile ? [] : [...preset.approvalAccess],
      reportAccessCustom: matchingProfile ? [] : [...preset.reportAccess],
      financeAccessCustom: matchingProfile ? [] : [...preset.financeAccess]
    });
  };

  const applyDailyClosingCashDeskPreset = (target: 'create' | 'assign') => {
    applyControlPreset(target, 'DAILY_CLOSING_CASH_DESK');
    const form = target === 'create' ? userForm : assignForm;
    const accountsUserRole = roles.find((role) => String(role.name).trim().toLowerCase() === 'accounts user');
    if (accountsUserRole) {
      form.setFieldsValue({ roleIds: [accountsUserRole.id] });
    }
  };

  const applyWarrantyManagerPreset = (target: 'create' | 'assign') => {
    applyControlPreset(target, 'WARRANTY_MANAGER');
    const form = target === 'create' ? userForm : assignForm;
    const warrantyRole = roles.find((role) => {
      const normalizedName = String(role.name).trim().toLowerCase();
      return normalizedName === 'warranty manager' || normalizedName === 'warranty user' || normalizedName === 'warranty officer';
    });

    form.setFieldsValue({
      roleIds: warrantyRole ? [warrantyRole.id] : form.getFieldValue('roleIds'),
      aiAccessCustom: form.getFieldValue('roleProfileId') ? [] : ['assistant-use']
    });

    const matchingProfile = roleProfiles.find(
      (profile) => String(profile.name).trim().toLowerCase() === CONTROL_SUITE_PRESETS.WARRANTY_MANAGER.label.trim().toLowerCase()
    );

    if (!warrantyRole && !matchingProfile) {
      message.info('Warranty preset applied. Select a role with warranty.manage if this user still needs backend review access.');
    } else if (!warrantyRole) {
      message.info('Warranty control profile applied. If needed, also pick a role with warranty.manage.');
    }
  };

  const applyFinanceApproverOnlyPreset = (target: 'create' | 'assign') => {
    applyControlPreset(target, 'FINANCE_APPROVER_ONLY');
    const form = target === 'create' ? userForm : assignForm;
    const accountsUserRole = roles.find((role) => String(role.name).trim().toLowerCase() === 'accounts user');
    if (accountsUserRole) {
      form.setFieldsValue({ roleIds: [accountsUserRole.id] });
    }
    message.success('Finance Approver Only preset applied.');
  };

  const applyExpenseDeskOnlyPreset = (target: 'create' | 'assign') => {
    applyControlPreset(target, 'EXPENSE_DESK_ONLY');
    const form = target === 'create' ? userForm : assignForm;
    const accountsUserRole = roles.find((role) => String(role.name).trim().toLowerCase() === 'accounts user');
    if (accountsUserRole) {
      form.setFieldsValue({ roleIds: [accountsUserRole.id] });
    }
    message.success('Expense Desk Only preset applied.');
  };

  const applyReportViewerOnlyPreset = (target: 'create' | 'assign') => {
    applyControlPreset(target, 'REPORT_VIEWER_ONLY');
    message.success('Report Viewer Only preset applied. Pair it with a backend role that already has reports.view.');
  };

  const applySelectedUserToAssignmentForm = (userId: string) => {
    const selectedUser = users.find((entry) => entry.id === userId);
    if (!selectedUser) {
      return;
    }

    assignForm.setFieldsValue({
      userId,
      username: selectedUser.username,
      roleIds: Array.isArray(selectedUser.userRoles) ? selectedUser.userRoles.map((entry: any) => entry.roleId) : [],
      shopIds: Array.isArray(selectedUser.userShops) ? selectedUser.userShops.map((entry: any) => entry.shopId) : [],
      roleProfileId: selectedUser.roleProfileId ?? undefined,
      aiAccessCustom: selectedUser.aiAccessCustom ?? [],
      moduleAccessCustom: selectedUser.moduleAccessCustom ?? [],
      approvalAccessCustom: selectedUser.approvalAccessCustom ?? [],
      reportAccessCustom: selectedUser.reportAccessCustom ?? [],
      financeAccessCustom: selectedUser.financeAccessCustom ?? []
    });
  };

  const openUserControlForUser = (userId: string) => {
    applySelectedUserToAssignmentForm(userId);
    setAssignmentFeedback(null);
    setUserLifecycleOpen(false);
    setUserControlOpen(true);
  };

  const load = async () => {
    if (!isSystemAdmin) {
      return;
    }
    try {
      const [perRes, roleRes, roleProfileRes, userRes] = await Promise.all([
        api.get('/users/permissions'),
        api.get('/users/roles'),
        api.get('/users/role-profiles'),
        api.get('/users')
      ]);
      setPermissions(perRes.data);
      setRoles(roleRes.data);
      setRoleProfiles(roleProfileRes.data);
      setUsers(userRes.data);
      setPageFeedback(null);
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load user rights data');
      setPageFeedback({ type: 'error', message: detail });
      message.error(detail);
    }
  };

  useEffect(() => {
    if (!isSystemAdmin) {
      return;
    }
    void load();
  }, [isSystemAdmin]);

  useEffect(() => {
    setPageFeedback(null);
    setPermissionFeedback(null);
    setRoleFeedback(null);
    setRoleProfileFeedback(null);
    setUserFeedback(null);
    setAssignmentFeedback(null);
  }, [isSystemAdmin]);

  useEffect(() => {
    if (createUsesRoleProfile) {
      return;
    }
    const currentAiAccess = (userForm.getFieldValue('aiAccessCustom') as string[] | undefined) ?? [];
    const currentModules = (userForm.getFieldValue('moduleAccessCustom') as string[] | undefined) ?? [];
    const currentApprovals = (userForm.getFieldValue('approvalAccessCustom') as string[] | undefined) ?? [];
    const currentReports = (userForm.getFieldValue('reportAccessCustom') as string[] | undefined) ?? [];
    const currentFinance = (userForm.getFieldValue('financeAccessCustom') as string[] | undefined) ?? [];
    const nextAiAccess = currentAiAccess.filter((value) => createRoleAccess.aiKeys.includes(String(value)));
    const nextModules = currentModules.filter((value) => createRoleAccess.moduleKeys.includes(String(value)));
    const nextApprovals = currentApprovals.filter((value) => createRoleAccess.approvalKeys.includes(String(value)));
    const nextReports = currentReports.filter((value) => createRoleAccess.reportKeys.includes(String(value)));
    const nextFinance = currentFinance.filter((value) => createRoleAccess.financeKeys.includes(String(value)));
    if (
      nextAiAccess.length !== currentAiAccess.length ||
      nextModules.length !== currentModules.length ||
      nextApprovals.length !== currentApprovals.length ||
      nextReports.length !== currentReports.length ||
      nextFinance.length !== currentFinance.length
    ) {
      userForm.setFieldsValue({
        aiAccessCustom: nextAiAccess,
        moduleAccessCustom: nextModules,
        approvalAccessCustom: nextApprovals,
        reportAccessCustom: nextReports,
        financeAccessCustom: nextFinance
      });
    }
  }, [createRoleAccess.aiKeys, createRoleAccess.approvalKeys, createRoleAccess.financeKeys, createRoleAccess.moduleKeys, createRoleAccess.reportKeys, createUsesRoleProfile, userForm]);

  useEffect(() => {
    if (assignUsesRoleProfile) {
      return;
    }
    const currentAiAccess = (assignForm.getFieldValue('aiAccessCustom') as string[] | undefined) ?? [];
    const currentModules = (assignForm.getFieldValue('moduleAccessCustom') as string[] | undefined) ?? [];
    const currentApprovals = (assignForm.getFieldValue('approvalAccessCustom') as string[] | undefined) ?? [];
    const currentReports = (assignForm.getFieldValue('reportAccessCustom') as string[] | undefined) ?? [];
    const currentFinance = (assignForm.getFieldValue('financeAccessCustom') as string[] | undefined) ?? [];
    const nextAiAccess = currentAiAccess.filter((value) => assignRoleAccess.aiKeys.includes(String(value)));
    const nextModules = currentModules.filter((value) => assignRoleAccess.moduleKeys.includes(String(value)));
    const nextApprovals = currentApprovals.filter((value) => assignRoleAccess.approvalKeys.includes(String(value)));
    const nextReports = currentReports.filter((value) => assignRoleAccess.reportKeys.includes(String(value)));
    const nextFinance = currentFinance.filter((value) => assignRoleAccess.financeKeys.includes(String(value)));
    if (
      nextAiAccess.length !== currentAiAccess.length ||
      nextModules.length !== currentModules.length ||
      nextApprovals.length !== currentApprovals.length ||
      nextReports.length !== currentReports.length ||
      nextFinance.length !== currentFinance.length
    ) {
      assignForm.setFieldsValue({
        aiAccessCustom: nextAiAccess,
        moduleAccessCustom: nextModules,
        approvalAccessCustom: nextApprovals,
        reportAccessCustom: nextReports,
        financeAccessCustom: nextFinance
      });
    }
  }, [assignForm, assignRoleAccess.aiKeys, assignRoleAccess.approvalKeys, assignRoleAccess.financeKeys, assignRoleAccess.moduleKeys, assignRoleAccess.reportKeys, assignUsesRoleProfile]);

  const filteredRoles = useMemo(() => {
    const searchTerm = roleSearch.trim().toLowerCase();
    if (!searchTerm) {
      return roles;
    }

    return roles.filter((role) =>
      [
        role.name,
        role.description,
        ...(Array.isArray(role.rolePermissions) ? role.rolePermissions.map((permission: any) => permission.permission?.key) : [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [roleSearch, roles]);

  const filteredRoleProfiles = useMemo(() => {
    const searchTerm = profileSearch.trim().toLowerCase();
    if (!searchTerm) {
      return roleProfiles;
    }

    return roleProfiles.filter((profile) =>
      [
        profile.name,
        profile.description,
        ...(profile.aiAccess || []),
        ...(profile.moduleAccess || []),
        ...(profile.approvalAccess || []),
        ...(profile.reportAccess || []),
        ...(profile.financeAccess || [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [profileSearch, roleProfiles]);

  const filteredUsers = useMemo(() => {
    const searchTerm = userSearch.trim().toLowerCase();
    if (!searchTerm) {
      return users;
    }

    return users.filter((row) =>
      [
        row.username,
        row.fullName,
        row.email,
        row.roleProfileName,
        ...(Array.isArray(row.roles) ? row.roles : []),
        ...(Array.isArray(row.userShops) ? row.userShops.map((x: any) => `${x.shop?.code} ${x.shop?.name}`) : []),
        ...(Array.isArray(row.effectiveAiAccess) ? row.effectiveAiAccess : []),
        ...(Array.isArray(row.effectiveModuleAccess) ? row.effectiveModuleAccess : []),
        ...(Array.isArray(row.effectiveApprovalAccess) ? row.effectiveApprovalAccess : []),
        ...(Array.isArray(row.effectiveReportAccess) ? row.effectiveReportAccess : []),
        ...(Array.isArray(row.effectiveFinanceAccess) ? row.effectiveFinanceAccess : [])
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(searchTerm)
    );
  }, [userSearch, users]);

  if (!isSystemAdmin) {
    return (
      <>
        <Typography.Title level={3}>Control Suite</Typography.Title>
        <Alert
          type="warning"
          showIcon
          message="System Admin approval required"
          description="Ask System Admin to approve and record changes to roles, permissions, users, and control-suite profiles."
        />
      </>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 0 }}>
            Control Suite
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ maxWidth: 960, marginTop: 8, marginBottom: 0 }}>
            Roles and permissions remain the hard backend authority. Control Suite profiles let us shape which modules a user can see and which approval queues they should carry, without weakening those backend rules.
          </Typography.Paragraph>
        </div>
        <Space wrap>
          <Button
            onClick={() => {
              setPermissionFeedback(null);
              setRoleFeedback(null);
              setPermissionRoleSetupOpen(true);
            }}
          >
            Open Permission & Role Setup
          </Button>
          <Button
            onClick={() => {
              setRoleProfileEditId(null);
              roleProfileForm.resetFields();
              setRoleProfileFeedback(null);
              setRoleProfileSetupOpen(true);
            }}
          >
            Open Control Profile Setup
          </Button>
          <Button
            type="primary"
            onClick={() => {
              setUserFeedback(null);
              userForm.resetFields();
              setUserSetupOpen(true);
            }}
          >
            Create User
          </Button>
          <Button
            onClick={() => {
              setAssignmentFeedback(null);
              assignForm.resetFields();
              setUserControlOpen(true);
            }}
          >
            Update User Control
          </Button>
          <Button
            onClick={() => {
              setCustomReportGeneratorLaunchMode('generator');
              setCustomReportGeneratorOpen(true);
            }}
          >
            Open Report Generator
          </Button>
          <Button
            onClick={() => {
              setCustomReportGeneratorLaunchMode('channels');
              setCustomReportGeneratorOpen(true);
            }}
          >
            Channel Setup
          </Button>
        </Space>
      </div>
      {pageFeedback ? <Alert style={{ marginBottom: 16 }} type={pageFeedback.type} showIcon message={pageFeedback.message} /> : null}
      {lifecycleFeedback ? <Alert style={{ marginBottom: 16 }} type={lifecycleFeedback.type} showIcon message={lifecycleFeedback.message} /> : null}
      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col span={12}>
          <Card
            title="Control Profiles"
            extra={
              <Input.Search
                allowClear
                placeholder="Search profile, AI, module, approval..."
                value={profileSearch}
                onChange={(event) => setProfileSearch(event.target.value)}
                style={{ width: 280 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredRoleProfiles}
              pagination={{ pageSize: 5 }}
              columns={[
                { title: 'Profile', dataIndex: 'name' },
                {
                  title: 'AI Controls',
                  render: (_, row) => summarizeKeys(row.aiAccess, AI_ACCESS_OPTIONS)
                },
                {
                  title: 'Modules',
                  render: (_, row) => summarizeKeys(row.moduleAccess, CONTROL_MODULE_OPTIONS)
                },
                {
                  title: 'Approvals',
                  render: (_, row) => summarizeKeys(row.approvalAccess, APPROVAL_ACCESS_OPTIONS)
                },
                {
                  title: 'Reports',
                  render: (_, row) => summarizeKeys(row.reportAccess, REPORT_ACCESS_OPTIONS)
                },
                {
                  title: 'Finance Features',
                  render: (_, row) => summarizeKeys(row.financeAccess, FINANCE_ACCESS_OPTIONS)
                },
                {
                  title: 'Action',
                  render: (_, row) => (
                    <Button
                      size="small"
                      onClick={() => {
                        setRoleProfileEditId(row.id);
                        roleProfileForm.setFieldsValue({
                          name: row.name,
                          description: row.description,
                          aiAccess: row.aiAccess || [],
                          moduleAccess: row.moduleAccess || [],
                          approvalAccess: row.approvalAccess || [],
                          reportAccess: row.reportAccess || [],
                          financeAccess: row.financeAccess || []
                        });
                        setRoleProfileFeedback(null);
                        setRoleProfileSetupOpen(true);
                      }}
                    >
                      Edit
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Col>

        <Col span={12}>
          <Card
            title="Roles"
            extra={
              <Input.Search
                allowClear
                placeholder="Search role or permission..."
                value={roleSearch}
                onChange={(event) => setRoleSearch(event.target.value)}
                style={{ width: 280 }}
              />
            }
          >
            <Table
              rowKey="id"
              dataSource={filteredRoles}
              pagination={{ pageSize: 5 }}
              columns={[
                { title: 'Role', dataIndex: 'name' },
                {
                  title: 'Permissions',
                  render: (_, row) => row.rolePermissions?.map((permission: any) => permission.permission.key).join(', ')
                }
              ]}
            />
          </Card>
        </Col>
      </Row>

      <Card
        title="Users"
        style={{ marginTop: 16 }}
        extra={
          <Input.Search
            allowClear
            placeholder="Search username, role, shop, AI, control profile..."
            value={userSearch}
            onChange={(event) => setUserSearch(event.target.value)}
            style={{ width: 340 }}
          />
        }
      >
        <Table
          rowKey="id"
          dataSource={filteredUsers}
          pagination={{ pageSize: 8 }}
          scroll={{ x: 1200 }}
          columns={[
            { title: 'Username', dataIndex: 'username', width: 150 },
            { title: 'Name', dataIndex: 'fullName', width: 180 },
            {
              title: 'Status',
              width: 110,
              render: (_, row) => <Tag color={row.status === 'ACTIVE' ? 'green' : 'orange'}>{row.status}</Tag>
            },
            {
              title: 'Roles',
              width: 180,
              render: (_, row) => (Array.isArray(row.roles) ? row.roles.join(', ') : '-')
            },
            {
              title: 'Control Profile',
              width: 180,
              render: (_, row) => row.roleProfileName || '-'
            },
            {
              title: 'AI Controls',
              width: 220,
              render: (_, row) => summarizeKeys(row.effectiveAiAccess, AI_ACCESS_OPTIONS)
            },
            {
              title: 'Visible Modules',
              width: 260,
              render: (_, row) => summarizeKeys(row.effectiveModuleAccess, CONTROL_MODULE_OPTIONS)
            },
            {
              title: 'Approval Queues',
              width: 220,
              render: (_, row) => summarizeKeys(row.effectiveApprovalAccess, APPROVAL_ACCESS_OPTIONS)
            },
            {
              title: 'Reports',
              width: 260,
              render: (_, row) => summarizeKeys(row.effectiveReportAccess, REPORT_ACCESS_OPTIONS)
            },
            {
              title: 'Finance Features',
              width: 260,
              render: (_, row) => summarizeKeys(row.effectiveFinanceAccess, FINANCE_ACCESS_OPTIONS)
            },
            {
              title: 'Shops',
              width: 180,
              render: (_, row) => row.userShops?.map((x: any) => x.shop.code).join(', ')
            },
            {
              title: 'Action',
              width: 260,
              render: (_, row) => (
                <Space wrap>
                  <Button size="small" type="primary" ghost onClick={() => openUserControlForUser(row.id)}>
                    Edit Roles & Access
                  </Button>
                  <Button size="small" onClick={() => loadUserLifecycle(row.id)} loading={userLifecycleLoading && userLifecycle?.id === row.id}>
                    Manage User
                  </Button>
                </Space>
              )
            }
          ]}
        />
      </Card>

      <Modal
        open={permissionRoleSetupOpen}
        title="Permission & Role Setup"
        footer={null}
        width={1180}
        className="users-control-modal"
        onCancel={() => setPermissionRoleSetupOpen(false)}
        destroyOnHidden
      >
        <div className="users-role-setup-grid">
          <Card title="Create Permission" className="users-control-panel">
            <Form
              form={permissionForm}
              layout="vertical"
              className="users-control-form"
              onFinish={async (values) => {
                try {
                  setPermissionFeedback(null);
                  await api.post('/users/permissions', values);
                  message.success('Permission saved');
                  setPermissionFeedback({ type: 'success', message: 'Permission saved successfully.' });
                  permissionForm.resetFields();
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to save permission');
                  setPermissionFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              {permissionFeedback ? <Alert style={{ marginBottom: 12 }} type={permissionFeedback.type} showIcon message={permissionFeedback.message} /> : null}
              <Typography.Paragraph type="secondary" className="users-control-note">
                Build backend permission keys here first, then use them in roles and control profiles.
              </Typography.Paragraph>
              <Form.Item name="key" label="Permission Key" rules={[{ required: true }]}>
                <Input placeholder="module.action" />
              </Form.Item>
              <Form.Item name="name" label="Permission Name" rules={[{ required: true }]}>
                <Input onChange={(event) => permissionForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })} />
              </Form.Item>
              <Form.Item name="description" label="Description">
                <Input onChange={(event) => permissionForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })} />
              </Form.Item>
              <Button htmlType="submit" type="primary" block>
                Save Permission
              </Button>
            </Form>
          </Card>

          <Card title="Create Role" className="users-control-panel">
            <Form
              form={roleForm}
              layout="vertical"
              className="users-control-form"
              onFinish={async (values) => {
                try {
                  setRoleFeedback(null);
                  await api.post('/users/roles', {
                    ...values,
                    permissionIds: values.permissionIds || []
                  });
                  message.success('Role created');
                  setRoleFeedback({ type: 'success', message: 'Role created successfully.' });
                  roleForm.resetFields();
                  await load();
                } catch (error) {
                  const detail = getApiErrorMessage(error, 'Failed to create role');
                  setRoleFeedback({ type: 'error', message: detail });
                  message.error(detail);
                }
              }}
            >
              {roleFeedback ? <Alert style={{ marginBottom: 12 }} type={roleFeedback.type} showIcon message={roleFeedback.message} /> : null}
              <Typography.Paragraph type="secondary" className="users-control-note">
                Keep the role clean and broad here. The finer narrowing happens later in Control Suite.
              </Typography.Paragraph>
              <Form.Item name="name" label="Role Name" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="description" label="Description">
                <Input onChange={(event) => roleForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })} />
              </Form.Item>
              <Form.Item name="permissionIds" label="Permissions">
                <Select
                  mode="multiple"
                  showSearch
                  optionFilterProp="label"
                  options={permissionOptions}
                />
              </Form.Item>
              <Button htmlType="submit" block>
                Create Role
              </Button>
            </Form>
          </Card>
        </div>
      </Modal>

      <Modal
        open={roleProfileSetupOpen}
        title={roleProfileEditId ? 'Edit Control Suite Profile' : 'Control Suite Profile'}
        footer={null}
        width={1360}
        className="users-control-modal"
        onCancel={() => {
          setRoleProfileSetupOpen(false);
          setRoleProfileEditId(null);
          roleProfileForm.resetFields();
          setRoleProfileFeedback(null);
        }}
        destroyOnHidden
      >
        <Form
          form={roleProfileForm}
          layout="vertical"
          className="users-control-form"
          onFinish={async (values) => {
            try {
              setRoleProfileFeedback(null);
              if (roleProfileEditId) {
                await api.patch(`/users/role-profiles/${roleProfileEditId}`, values);
                message.success('Control profile updated');
                setRoleProfileFeedback({ type: 'success', message: 'Control profile updated successfully.' });
              } else {
                await api.post('/users/role-profiles', values);
                message.success('Control profile created');
                setRoleProfileFeedback({ type: 'success', message: 'Control profile created successfully.' });
              }
              roleProfileForm.resetFields();
              setRoleProfileEditId(null);
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to save control profile');
              setRoleProfileFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {roleProfileFeedback ? <Alert style={{ marginBottom: 12 }} type={roleProfileFeedback.type} showIcon message={roleProfileFeedback.message} /> : null}
          <div className="users-control-layout">
            <div className="users-control-column">
              <Card title="Profile Basics" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Use a control profile as your reusable default. Then apply it to users and only adjust exceptions.
                </Typography.Paragraph>
                <Form.Item name="name" label="Profile Name" rules={[{ required: true }]}>
                  <Input
                    placeholder="Accounts Manager Profile"
                    onChange={(event) => roleProfileForm.setFieldsValue({ name: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
                <Form.Item name="description" label="Description">
                  <Input
                    placeholder="Optional note for this control profile"
                    onChange={(event) => roleProfileForm.setFieldsValue({ description: toUppercaseValue(event.target.value) })}
                  />
                </Form.Item>
              </Card>
            </div>
            <div className="users-control-column">
              <Card title="Profile Access" className="users-control-panel">
                <Form.Item name="aiAccess" label="AI Controls">
                  <Select mode="multiple" optionFilterProp="label" options={AI_ACCESS_OPTIONS} />
                </Form.Item>
                <Form.Item name="moduleAccess" label="Visible Modules">
                  <Select mode="multiple" optionFilterProp="label" options={CONTROL_MODULE_OPTIONS} />
                </Form.Item>
                <Form.Item name="approvalAccess" label="Approval Queues">
                  <Select mode="multiple" optionFilterProp="label" options={APPROVAL_ACCESS_OPTIONS} />
                </Form.Item>
                <Form.Item name="reportAccess" label="Visible Reports">
                  <Select mode="multiple" optionFilterProp="label" options={REPORT_ACCESS_OPTIONS} />
                </Form.Item>
                <Form.Item name="financeAccess" label="Finance Features">
                  <Select mode="multiple" optionFilterProp="label" options={FINANCE_ACCESS_OPTIONS} />
                </Form.Item>
              </Card>
            </div>
            <div className="users-control-side">
              <Card title="Quick Presets" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Start from a ready-made shape, then fine-tune the access in the center.
                </Typography.Paragraph>
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Button className="users-control-preset-btn" onClick={() => applyRoleProfilePreset('DAILY_CLOSING_CASH_DESK')}>Daily Closing Cash Desk</Button>
                  <Button className="users-control-preset-btn" onClick={() => applyRoleProfilePreset('FINANCE_APPROVER_ONLY')}>Finance Approver Only</Button>
                  <Button className="users-control-preset-btn" onClick={() => applyRoleProfilePreset('EXPENSE_DESK_ONLY')}>Expense Desk Only</Button>
                  <Button className="users-control-preset-btn" onClick={() => applyRoleProfilePreset('REPORT_VIEWER_ONLY')}>Report Viewer Only</Button>
                  <Button className="users-control-preset-btn" onClick={() => applyRoleProfilePreset('WARRANTY_MANAGER')}>Warranty Manager</Button>
                </Space>
              </Card>
              <Card title="Quick Report Bundles" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Apply a report bundle in one click, then trim the final list later if needed.
                </Typography.Paragraph>
                <div className="users-control-chip-list">
                  {REPORT_ACCESS_TEMPLATES.map((template) => (
                    <Button key={template.key} size="small" onClick={() => applyRoleProfileReportTemplate(template.key)}>
                      {template.label}
                    </Button>
                  ))}
                </div>
              </Card>
            </div>
          </div>
          <div className="users-control-submit">
            {roleProfileEditId ? (
              <Button
                onClick={() => {
                  setRoleProfileEditId(null);
                  roleProfileForm.resetFields();
                  setRoleProfileFeedback(null);
                }}
              >
                Cancel Edit
              </Button>
            ) : null}
            <Button htmlType="submit" type="primary">
              {roleProfileEditId ? 'Update Control Profile' : 'Create Control Profile'}
            </Button>
          </div>
        </Form>
      </Modal>

      <Modal
        open={userSetupOpen}
        title="Create User"
        footer={null}
        width={1360}
        className="users-control-modal"
        onCancel={() => {
          setUserSetupOpen(false);
          userForm.resetFields();
          setUserFeedback(null);
        }}
        destroyOnHidden
      >
        <Form
          form={userForm}
          layout="vertical"
          className="users-control-form"
          onFinish={async (values) => {
            try {
              setUserFeedback(null);
              await api.post('/users', {
                ...values,
                roleIds: values.roleIds || [],
                shopIds: normalizeShopIds(values.shopIds),
                roleProfileId: values.roleProfileId || null,
                aiAccessCustom: createUsesRoleProfile ? [] : values.aiAccessCustom || [],
                moduleAccessCustom: createUsesRoleProfile ? [] : values.moduleAccessCustom || [],
                approvalAccessCustom: createUsesRoleProfile ? [] : values.approvalAccessCustom || [],
                reportAccessCustom: createUsesRoleProfile ? [] : values.reportAccessCustom || [],
                financeAccessCustom: createUsesRoleProfile ? [] : values.financeAccessCustom || []
              });
              message.success('User created');
              setUserFeedback({ type: 'success', message: 'User created successfully.' });
              userForm.resetFields();
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to create user');
              setUserFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {userFeedback ? <Alert style={{ marginBottom: 12 }} type={userFeedback.type} showIcon message={userFeedback.message} /> : null}
          <div className="users-control-layout">
            <div className="users-control-column">
              <Card title="User Basics" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Start with the login identity, backend role, and shop scope on the left.
                </Typography.Paragraph>
                <Form.Item name="username" label="Username" rules={[{ required: true }]}>
                  <Input onChange={(event) => userForm.setFieldsValue({ username: event.target.value.toLowerCase() })} />
                </Form.Item>
                <Form.Item name="fullName" label="Full Name" rules={[{ required: true }]}>
                  <Input onChange={(event) => userForm.setFieldsValue({ fullName: toUppercaseValue(event.target.value) })} />
                </Form.Item>
                <Form.Item name="email" label="Email">
                  <Input />
                </Form.Item>
                <Form.Item name="password" label="Password" rules={[{ required: true }]}>
                  <Input.Password />
                </Form.Item>
                <Form.Item
                  name="roleIds"
                  label="Roles"
                  rules={[
                    {
                      validator: async (_, value) => {
                        if (Array.isArray(value) && value.length > 0) {
                          return;
                        }
                        throw new Error('Please assign at least one role.');
                      }
                    }
                  ]}
                >
                  <Select mode="multiple" showSearch optionFilterProp="label" options={roleOptions} />
                </Form.Item>
                <Form.Item
                  name="shopIds"
                  label="Shops"
                  rules={[
                    {
                      validator: async (_, value) => {
                        const normalized = normalizeShopIds(value);
                        if (createHasSystemAdminRole || normalized.length > 0) {
                          return;
                        }
                        throw new Error('Please assign at least one shop to non-admin users.');
                      }
                    }
                  ]}
                >
                  <Select
                    mode={createUserAllowsMultiShop ? 'multiple' : undefined}
                    maxCount={createUserAllowsMultiShop ? undefined : 1}
                    showSearch
                    optionFilterProp="label"
                    placeholder={createUserAllowsMultiShop ? 'Assign shops' : 'Assign one shop'}
                    options={shopOptions}
                  />
                </Form.Item>
                <Form.Item name="roleProfileId" label="Control Profile">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    placeholder="Optional control-suite profile"
                    options={roleProfileOptions}
                  />
                </Form.Item>
                <Typography.Text type="secondary">
                  One profile can save you repeated setup work. Pick it here first, then only change the exceptions in the center.
                </Typography.Text>
              </Card>
            </div>

            <div className="users-control-column">
              <Card title="Access & Click Selections" className="users-control-panel">
                {createUsesRoleProfile ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="This user is currently following a control profile"
                    description="The profile controls the custom selections below. Clear the profile if you want to fine-tune these manually."
                  />
                ) : null}
                <Form.Item name="aiAccessCustom" label="Custom AI Controls">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={createAiOptions}
                    disabled={createUsesRoleProfile}
                    placeholder={createUsesRoleProfile ? 'Profile controls AI access' : 'Optional custom AI controls'}
                  />
                </Form.Item>
                <Form.Item name="moduleAccessCustom" label="Custom Module Visibility">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={createModuleOptions}
                    disabled={createUsesRoleProfile}
                    placeholder={createUsesRoleProfile ? 'Profile controls modules' : 'Optional custom module visibility'}
                  />
                </Form.Item>
                <Form.Item name="approvalAccessCustom" label="Custom Approval Queues">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={createApprovalOptions}
                    disabled={createUsesRoleProfile}
                    placeholder={createUsesRoleProfile ? 'Profile controls approvals' : 'Optional custom approval queues'}
                  />
                </Form.Item>
                <Form.Item name="reportAccessCustom" label="Custom Report Visibility">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={createReportOptions}
                    disabled={createUsesRoleProfile}
                    placeholder={createUsesRoleProfile ? 'Profile controls reports' : 'Tick only the reports this user can view'}
                  />
                </Form.Item>
                <Form.Item name="financeAccessCustom" label="Custom Finance Features">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={createFinanceOptions}
                    disabled={createUsesRoleProfile}
                    placeholder={createUsesRoleProfile ? 'Profile controls finance features' : 'Tick only the finance actions this user can use'}
                  />
                </Form.Item>
              </Card>
            </div>

            <div className="users-control-side">
              <Card title="Quick Presets" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  These are the one-click shapes you asked for, grouped together on the right instead of dragging the form downward.
                </Typography.Paragraph>
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Button className="users-control-preset-btn" onClick={() => applyDailyClosingCashDeskPreset('create')}>
                    Daily Closing Cash Desk
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyWarrantyManagerPreset('create')}>
                    Warranty Manager
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyFinanceApproverOnlyPreset('create')}>
                    Finance Approver Only
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyExpenseDeskOnlyPreset('create')}>
                    Expense Desk Only
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyReportViewerOnlyPreset('create')}>
                    Report Viewer Only
                  </Button>
                </Space>
              </Card>

              <Card title="Quick Report Bundles" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Apply a bundle here, then use the center column to fine-tune if needed.
                </Typography.Paragraph>
                <div className="users-control-chip-list">
                  {REPORT_ACCESS_TEMPLATES.map((template) => (
                    <Button
                      key={template.key}
                      size="small"
                      onClick={() => applyUserReportTemplate('create', template.key, createReportOptions)}
                    >
                      {template.label}
                    </Button>
                  ))}
                </div>
              </Card>
            </div>
          </div>

          <div className="users-control-submit">
            <Typography.Text type="secondary" className="users-control-submit-note">
              Assign one or more shops here for shared finance, daily closing, or cash-responsibility users. Profiles narrow visibility but do not replace backend role permissions.
            </Typography.Text>
            <Button htmlType="submit" type="primary">
              Create User
            </Button>
          </div>
        </Form>
      </Modal>

      <Modal
        open={userLifecycleOpen}
        title="User Lifecycle"
        footer={null}
        onCancel={() => {
          setUserLifecycleOpen(false);
          setUserLifecycle(null);
          setLifecycleFeedback(null);
        }}
        destroyOnHidden
      >
        {lifecycleFeedback ? <Alert style={{ marginBottom: 12 }} type={lifecycleFeedback.type} showIcon message={lifecycleFeedback.message} /> : null}
        {userLifecycle ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Card size="small">
              <Space direction="vertical" size={4}>
                <Typography.Title level={5} style={{ margin: 0 }}>
                  {userLifecycle.fullName}
                </Typography.Title>
                <Typography.Text type="secondary">@{userLifecycle.username}</Typography.Text>
                <Tag color={userLifecycle.status === 'ACTIVE' ? 'green' : 'orange'}>{userLifecycle.status}</Tag>
                <Typography.Text type="secondary">
                  Roles: {Array.isArray(userLifecycle.roles) && userLifecycle.roles.length ? userLifecycle.roles.join(', ') : '-'}
                </Typography.Text>
                <Typography.Text type="secondary">
                  Shops:{' '}
                  {Array.isArray(userLifecycle.shops) && userLifecycle.shops.length
                    ? userLifecycle.shops.map((shop: any) => shop.code).join(', ')
                    : 'No shop assignment'}
                </Typography.Text>
                <Space wrap style={{ marginTop: 8 }}>
                  <Button type="primary" ghost onClick={() => openUserControlForUser(userLifecycle.id)}>
                    Edit Roles & Access
                  </Button>
                  <Button onClick={() => setUserLifecycleOpen(false)}>
                    Close
                  </Button>
                </Space>
              </Space>
            </Card>

            {userLifecycle.employeeProfile ? (
              <Alert
                type="warning"
                showIcon
                message="Linked employee profile"
                description={`Employee ${userLifecycle.employeeProfile.employeeNo} - ${userLifecycle.employeeProfile.fullName} is still attached to this login.`}
              />
            ) : null}

            {Array.isArray(userLifecycle.archiveBlockingReasons) && userLifecycle.archiveBlockingReasons.length ? (
              <Alert
                type="warning"
                showIcon
                message="Archive is blocked right now"
                description={
                  <div>
                    {userLifecycle.archiveBlockingReasons.map((reason: string) => (
                      <div key={reason}>{reason}</div>
                    ))}
                  </div>
                }
              />
            ) : userLifecycle.status === 'ACTIVE' ? (
              <Alert type="success" showIcon message="This user can be archived safely." />
            ) : null}

            {Array.isArray(userLifecycle.blockingReasons) && userLifecycle.blockingReasons.length ? (
              <Alert
                type="warning"
                showIcon
                message="Delete is blocked right now"
                description={
                  <div>
                    {userLifecycle.blockingReasons.map((reason: string) => (
                      <div key={reason}>{reason}</div>
                    ))}
                  </div>
                }
              />
            ) : (
              <Alert type="success" showIcon message="This user can be deleted safely." />
            )}

            <Card size="small" title="Pending Direct Approvals">
              {Array.isArray(userLifecycle.pendingAssignedApprovals) && userLifecycle.pendingAssignedApprovals.length ? (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {userLifecycle.pendingAssignedApprovals.map((approval: any) => (
                    <Card key={approval.id} size="small" bodyStyle={{ padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                        <Space direction="vertical" size={2}>
                          <Typography.Text strong>{approval.requestNo}</Typography.Text>
                          <Typography.Text type="secondary">{approval.requestTypeLabel}</Typography.Text>
                        </Space>
                        <Tag color="gold">{approval.shop?.code || 'SHOP'}</Tag>
                      </div>
                      <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                        Requested by: {approval.requestedByName || 'System / Staff'}
                      </Typography.Text>
                      <Typography.Text type="secondary" style={{ display: 'block' }}>
                        Raised: {dayjs(approval.createdAt).format('DD MMM YYYY, hh:mm A')}
                      </Typography.Text>
                      <Space wrap style={{ marginTop: 10 }}>
                        <Button
                          size="small"
                          loading={approvalReassignLoading && approvalReassignState?.approval?.id === approval.id}
                          onClick={() => void openApprovalReassignModal(approval.id)}
                        >
                          Reassign Approval
                        </Button>
                      </Space>
                    </Card>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">No direct approval assignments are blocking archive for this user.</Typography.Text>
              )}
            </Card>

            <Card size="small" title="Today's Attendance Ownership">
              {Array.isArray(userLifecycle.activeAttendanceOwnership) && userLifecycle.activeAttendanceOwnership.length ? (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {userLifecycle.activeAttendanceOwnership.map((entry: any) => (
                    <Card key={entry.shopId} size="small" bodyStyle={{ padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                        <Space direction="vertical" size={2}>
                          <Typography.Text strong>{entry.shopCode}</Typography.Text>
                          <Typography.Text type="secondary">
                            {entry.submitted ? 'Attendance saved and still editable' : 'Attendance still open'}
                          </Typography.Text>
                        </Space>
                        <Tag color={entry.submitted ? 'blue' : 'orange'}>
                          Submit by {entry.submissionDeadlineLabel}
                        </Tag>
                      </div>
                      <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                        {entry.openedAt
                          ? `Opened ${dayjs(entry.openedAt).format('DD MMM YYYY, hh:mm A')}`
                          : 'Opened today'}
                        {entry.openedAfterCutoff ? ' | Late window' : ''}
                      </Typography.Text>
                    </Card>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">This user is not holding today attendance ownership for any shop.</Typography.Text>
              )}
            </Card>

            <Card size="small" title="Operational History">
              {Array.isArray(userLifecycle.historyCounts) && userLifecycle.historyCounts.length ? (
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {userLifecycle.historyCounts.map((entry: any) => (
                    <div key={entry.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                      <Typography.Text>{entry.label}</Typography.Text>
                      <Typography.Text strong>{entry.count}</Typography.Text>
                    </div>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">No operational history linked to this user.</Typography.Text>
              )}
            </Card>

            <Card size="small" title="Recent User Audit Timeline">
              {Array.isArray(userLifecycle.auditTimeline) && userLifecycle.auditTimeline.length ? (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {userLifecycle.auditTimeline.map((entry: any) => (
                    <Card key={entry.id} size="small" bodyStyle={{ padding: 12 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                        <Typography.Text strong>{entry.summary}</Typography.Text>
                        <Typography.Text type="secondary">{dayjs(entry.createdAt).format('DD MMM YYYY, hh:mm A')}</Typography.Text>
                      </div>
                      <Typography.Text type="secondary" style={{ display: 'block', marginTop: 8 }}>
                        By: {entry.actorName || 'System'}
                        {entry.shopCode ? ` | ${entry.shopCode}` : ''}
                      </Typography.Text>
                    </Card>
                  ))}
                </Space>
              ) : (
                <Typography.Text type="secondary">No user-account audit events recorded yet.</Typography.Text>
              )}
            </Card>

            <Space wrap>
              {userLifecycle.status === 'ACTIVE' ? (
                <Button onClick={() => runLifecycleAction('archive')} disabled={!userLifecycle.canArchive}>
                  Archive User
                </Button>
              ) : (
                <Button onClick={() => runLifecycleAction('reactivate')}>
                  Reactivate User
                </Button>
              )}
              <Button danger onClick={() => runLifecycleAction('delete')} disabled={!userLifecycle.canDelete}>
                Delete User
              </Button>
            </Space>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={approvalReassignOpen}
        title={approvalReassignState ? `Reassign ${approvalReassignState.approval?.requestNo}` : 'Reassign Approval'}
        confirmLoading={approvalReassignSubmitting}
        okText="Reassign"
        onCancel={() => {
          setApprovalReassignOpen(false);
          setApprovalReassignState(null);
          setApprovalReassignTargetId('');
          setApprovalReassignReason('');
        }}
        onOk={() => void submitApprovalReassign()}
      >
        {approvalReassignState ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="Move this direct approval to another active reviewer"
              description="Use this when the current assignee is absent, overloaded, archived, or should not carry this request anymore."
            />
            <Card size="small">
              <Space direction="vertical" size={4}>
                <Typography.Text strong>{approvalReassignState.approval?.requestNo}</Typography.Text>
                <Typography.Text type="secondary">{approvalReassignState.approval?.requestType}</Typography.Text>
                <Typography.Text type="secondary">
                  Current reviewer:{' '}
                  {approvalReassignState.approval?.currentAssignee
                    ? `${approvalReassignState.approval.currentAssignee.fullName} (${approvalReassignState.approval.currentAssignee.employeeNo})`
                    : 'No reviewer assigned'}
                </Typography.Text>
              </Space>
            </Card>
            <Select
              showSearch
              optionFilterProp="label"
              value={approvalReassignTargetId || undefined}
              onChange={(value) => setApprovalReassignTargetId(String(value))}
              placeholder="Select the new reviewer"
              options={(approvalReassignState.candidates ?? []).map((candidate: any) => ({
                value: candidate.id,
                label: `${candidate.fullName} (${candidate.employeeNo}) - ${candidate.designation}`
              }))}
            />
            <Input.TextArea
              rows={4}
              value={approvalReassignReason}
              onChange={(event) => setApprovalReassignReason(event.target.value)}
              placeholder="Add a short reason for the reassignment"
            />
          </Space>
        ) : null}
      </Modal>

      <CustomReportGeneratorModal
        open={customReportGeneratorOpen}
        onClose={() => setCustomReportGeneratorOpen(false)}
        launchMode={customReportGeneratorLaunchMode}
      />

      <Modal
        open={userControlOpen}
        title="Edit User Roles & Access"
        footer={null}
        width={1360}
        className="users-control-modal"
        onCancel={() => {
          setUserControlOpen(false);
          assignForm.resetFields();
          setAssignmentFeedback(null);
        }}
        destroyOnHidden
      >
        <Form
          form={assignForm}
          layout="vertical"
          className="users-control-form"
          onFinish={async (values) => {
            try {
              setAssignmentFeedback(null);
              await api.put(`/users/${values.userId}/assignments`, {
                username: values.username,
                roleIds: values.roleIds || [],
                shopIds: normalizeShopIds(values.shopIds),
                roleProfileId: values.roleProfileId || null,
                aiAccessCustom: assignUsesRoleProfile ? [] : values.aiAccessCustom || [],
                moduleAccessCustom: assignUsesRoleProfile ? [] : values.moduleAccessCustom || [],
                approvalAccessCustom: assignUsesRoleProfile ? [] : values.approvalAccessCustom || [],
                reportAccessCustom: assignUsesRoleProfile ? [] : values.reportAccessCustom || [],
                financeAccessCustom: assignUsesRoleProfile ? [] : values.financeAccessCustom || []
              });
              message.success('User control updated');
              setAssignmentFeedback({ type: 'success', message: 'User control updated successfully.' });
              if (values.userId === user?.id) {
                await reloadUser();
              }
              assignForm.resetFields();
              await load();
            } catch (error) {
              const detail = getApiErrorMessage(error, 'Failed to update user control');
              setAssignmentFeedback({ type: 'error', message: detail });
              message.error(detail);
            }
          }}
        >
          {assignmentFeedback ? <Alert style={{ marginBottom: 12 }} type={assignmentFeedback.type} showIcon message={assignmentFeedback.message} /> : null}
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="You can change roles even after the user is created"
            description="Use this screen to update backend roles, shop assignments, control profile, and the exact access selections for the selected user."
          />
          <div className="users-control-layout">
            <div className="users-control-column">
              <Card title="User Basics" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Pick the user first, then adjust the backend role and shop scope from this left column.
                </Typography.Paragraph>
                <Form.Item name="userId" label="User" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    options={userOptions}
                    onChange={(value) => applySelectedUserToAssignmentForm(String(value))}
                  />
                </Form.Item>
                <Form.Item name="username" label="Username" rules={[{ required: true }]}>
                  <Input onChange={(event) => assignForm.setFieldsValue({ username: event.target.value.toLowerCase() })} />
                </Form.Item>
                <Form.Item
                  name="roleIds"
                  label="Roles"
                  rules={[
                    {
                      validator: async (_, value) => {
                        if (Array.isArray(value) && value.length > 0) {
                          return;
                        }
                        throw new Error('Please assign at least one role.');
                      }
                    }
                  ]}
                >
                  <Select mode="multiple" showSearch optionFilterProp="label" options={roleOptions} />
                </Form.Item>
                <Form.Item
                  name="shopIds"
                  label="Shops"
                  rules={[
                    {
                      validator: async (_, value) => {
                        const normalized = normalizeShopIds(value);
                        if (assignHasSystemAdminRole || normalized.length > 0) {
                          return;
                        }
                        throw new Error('Please assign at least one shop to non-admin users.');
                      }
                    }
                  ]}
                >
                  <Select
                    mode={assignUserAllowsMultiShop ? 'multiple' : undefined}
                    maxCount={assignUserAllowsMultiShop ? undefined : 1}
                    showSearch
                    optionFilterProp="label"
                    placeholder={assignUserAllowsMultiShop ? 'Assign shops' : 'Assign one shop'}
                    options={shopOptions}
                  />
                </Form.Item>
                <Form.Item name="roleProfileId" label="Control Profile">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    placeholder="Optional control-suite profile"
                    options={roleProfileOptions}
                  />
                </Form.Item>
              </Card>
            </div>

            <div className="users-control-column">
              <Card title="Access & Click Selections" className="users-control-panel">
                {assignUsesRoleProfile ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="This user is currently following a control profile"
                    description="The profile controls the custom selections below. Clear the profile if you want to fine-tune these manually."
                  />
                ) : null}
                <Form.Item name="aiAccessCustom" label="Custom AI Controls">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={assignAiOptions}
                    disabled={assignUsesRoleProfile}
                    placeholder={assignUsesRoleProfile ? 'Profile controls AI access' : 'Optional custom AI controls'}
                  />
                </Form.Item>
                <Form.Item name="moduleAccessCustom" label="Custom Module Visibility">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={assignModuleOptions}
                    disabled={assignUsesRoleProfile}
                    placeholder={assignUsesRoleProfile ? 'Profile controls modules' : 'Optional custom module visibility'}
                  />
                </Form.Item>
                <Form.Item name="approvalAccessCustom" label="Custom Approval Queues">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={assignApprovalOptions}
                    disabled={assignUsesRoleProfile}
                    placeholder={assignUsesRoleProfile ? 'Profile controls approvals' : 'Optional custom approval queues'}
                  />
                </Form.Item>
                <Form.Item name="reportAccessCustom" label="Custom Report Visibility">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={assignReportOptions}
                    disabled={assignUsesRoleProfile}
                    placeholder={assignUsesRoleProfile ? 'Profile controls reports' : 'Tick only the reports this user can view'}
                  />
                </Form.Item>
                <Form.Item name="financeAccessCustom" label="Custom Finance Features">
                  <Select
                    mode="multiple"
                    optionFilterProp="label"
                    options={assignFinanceOptions}
                    disabled={assignUsesRoleProfile}
                    placeholder={assignUsesRoleProfile ? 'Profile controls finance features' : 'Tick only the finance actions this user can use'}
                  />
                </Form.Item>
              </Card>
            </div>

            <div className="users-control-side">
              <Card title="Quick Presets" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Apply one of these on the right, then check the middle column to confirm the final shape.
                </Typography.Paragraph>
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Button className="users-control-preset-btn" onClick={() => applyDailyClosingCashDeskPreset('assign')}>
                    Daily Closing Cash Desk
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyWarrantyManagerPreset('assign')}>
                    Warranty Manager
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyFinanceApproverOnlyPreset('assign')}>
                    Finance Approver Only
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyExpenseDeskOnlyPreset('assign')}>
                    Expense Desk Only
                  </Button>
                  <Button className="users-control-preset-btn" onClick={() => applyReportViewerOnlyPreset('assign')}>
                    Report Viewer Only
                  </Button>
                </Space>
              </Card>

              <Card title="Quick Report Bundles" className="users-control-panel">
                <Typography.Paragraph type="secondary" className="users-control-note">
                  Use bundles for fast setup, then trim the exact report list in the center if needed.
                </Typography.Paragraph>
                <div className="users-control-chip-list">
                  {REPORT_ACCESS_TEMPLATES.map((template) => (
                    <Button
                      key={template.key}
                      size="small"
                      onClick={() => applyUserReportTemplate('assign', template.key, assignReportOptions)}
                    >
                      {template.label}
                    </Button>
                  ))}
                </div>
              </Card>
            </div>
          </div>

          <div className="users-control-submit">
            <Typography.Text type="secondary" className="users-control-submit-note">
              Multi-shop assignment works here for shared finance, daily closing, and cash-responsibility users. Control profiles narrow visibility only; backend permissions still come from roles.
            </Typography.Text>
            <Button htmlType="submit" type="primary">
              Save User Control
            </Button>
          </div>
        </Form>
      </Modal>
    </>
  );
}
