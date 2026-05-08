import { DeleteOutlined, DownOutlined, PlusOutlined, UpOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  message
} from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, getApiErrorMessage } from '../../api/client';
import {
  CUSTOM_REPORT_BASE_OPTIONS,
  CUSTOM_REPORT_DELIVERY_CHANNEL_OPTIONS,
  CUSTOM_REPORT_DATE_PRESET_OPTIONS,
  CUSTOM_REPORT_EXPORT_OPTIONS,
  CUSTOM_REPORT_FILTER_LABELS,
  CUSTOM_REPORT_HIGHLIGHT_OPTIONS,
  CUSTOM_REPORT_SCHEDULE_FREQUENCY_OPTIONS,
  CUSTOM_REPORT_SECTION_OPTIONS,
  CUSTOM_REPORT_SIMPLE_OPTIONS,
  CUSTOM_REPORT_WHATSAPP_PROFIT_LABELS,
  type BuiltInReportKey,
  type CustomReportDeliveryChannelConfig,
  type CustomReportDeliveryConfigStatus,
  type CustomReportDefinition,
  type CustomReportSchedule,
  type CustomReportFilterDefaults,
  type CustomReportFilterKey,
  type CustomReportGeneratorLookups,
  getCustomComputedColumnLabel,
  getCustomComputedColumns,
  getCustomReportBaseLabel,
  getCustomReportFilterKeys,
  getCustomReportStatusOptions,
  getSuggestedCustomReportColumns,
  isWhatsAppProfitReportKey,
  isCustomComputedColumnKey
} from '../../utils/custom-report-generator';
import { sortByText } from '../../utils/sort';

type CustomReportFormValues = {
  name: string;
  description?: string;
  baseReportKey: BuiltInReportKey;
  columnKeys: string[];
  sectionKeys: string[];
  highlightRuleKeys: string[];
  exportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  assignedUserIds: string[];
  isActive: boolean;
  filterDefaults?: CustomReportFilterDefaults;
};

type DeliveryScheduleFormValues = {
  name: string;
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  datePreset: 'TODAY' | 'YESTERDAY' | 'MTD' | 'LAST_7_DAYS' | 'LAST_MONTH';
  timeLabel: string;
  dayOfWeek?: number;
  dayOfMonth?: number;
  timezone: string;
  exportFormats: Array<'csv' | 'pdf' | 'xlsx'>;
  deliveryChannels: Array<'IN_APP' | 'EMAIL' | 'WHATSAPP'>;
  recipientUserIds: string[];
  recipientContactIds: string[];
  isActive: boolean;
};

type DeliveryChannelConfigFormValues = {
  whatsapp: {
    apiBaseUrl: string;
    phoneNumberId: string;
    token: string;
  };
  email: {
    host: string;
    port: number | null;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  };
};

interface Props {
  open: boolean;
  onClose: () => void;
  launchMode?: 'generator' | 'channels';
}

function buildShopScopedLabel(parts: Array<string | null | undefined>) {
  return parts.filter(Boolean).join(' · ');
}

const EMPTY_LOOKUPS: CustomReportGeneratorLookups = {
  shops: [],
  categories: [],
  parts: [],
  serviceTypes: [],
  platforms: [],
  customers: [],
  suppliers: [],
  employees: [],
  accountHeads: [],
  users: [],
  adminContacts: []
};

const DEFAULT_SECTION_KEYS = ['overview', 'filters', 'trend', 'distribution', 'insightTables', 'grandTotals'];

function humanizeColumnKey(key: string) {
  return key
    .replace(/^calc:/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

const COLUMN_DISPLAY_LABELS: Record<string, string> = {
  invoiceNo: 'Invoice #',
  jobNo: 'Job #',
  serviceType: 'Service',
  vehicleRegistrationNo: 'Reg Number',
  vehicleChassisNo: 'Chassis Number',
  vehicleEngineNo: 'Engine Number',
  partCode: 'Part Code',
  partName: 'Part Name',
  qty: 'Qty',
  unitPrice: 'Price',
  avgUnitPrice: 'Avg Price'
};

function getColumnDisplayLabel(baseReportKey: BuiltInReportKey | undefined, key: string) {
  if (isCustomComputedColumnKey(key) && baseReportKey) {
    return getCustomComputedColumnLabel(baseReportKey, key);
  }
  return COLUMN_DISPLAY_LABELS[key] ?? humanizeColumnKey(key);
}

export default function CustomReportGeneratorModal({ open, onClose, launchMode = 'generator' }: Props) {
  const [form] = Form.useForm<CustomReportFormValues>();
  const [scheduleForm] = Form.useForm<DeliveryScheduleFormValues>();
  const [channelConfigForm] = Form.useForm<DeliveryChannelConfigFormValues>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [channelConfigSaving, setChannelConfigSaving] = useState(false);
  const [definitions, setDefinitions] = useState<CustomReportDefinition[]>([]);
  const [lookups, setLookups] = useState<CustomReportGeneratorLookups>(EMPTY_LOOKUPS);
  const [deliveryConfigStatus, setDeliveryConfigStatus] = useState<CustomReportDeliveryConfigStatus | null>(null);
  const [channelConfig, setChannelConfig] = useState<CustomReportDeliveryChannelConfig | null>(null);
  const [channelSetupOpen, setChannelSetupOpen] = useState(false);
  const [futureChannelSetupExpanded, setFutureChannelSetupExpanded] = useState(false);
  const [adminContactDrafts, setAdminContactDrafts] = useState<Record<string, { fullName: string; phone: string }>>({});
  const [savingAdminContactId, setSavingAdminContactId] = useState<string | null>(null);
  const [testingAdminContactId, setTestingAdminContactId] = useState<string | null>(null);
  const [creatingAdminContact, setCreatingAdminContact] = useState(false);
  const [newAdminContact, setNewAdminContact] = useState({ fullName: '', phone: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [reportSearch, setReportSearch] = useState('');
  const lastAutoColumnBaseRef = useRef<BuiltInReportKey | undefined>(undefined);
  const selectedBaseReportKey = Form.useWatch('baseReportKey', form) as BuiltInReportKey | undefined;
  const selectedColumnKeys = (Form.useWatch('columnKeys', form) as string[] | undefined) ?? [];
  const selectedSectionKeys = (Form.useWatch('sectionKeys', form) as string[] | undefined) ?? [];
  const selectedHighlightRuleKeys = (Form.useWatch('highlightRuleKeys', form) as string[] | undefined) ?? [];
  const selectedFilterDefaults = (Form.useWatch('filterDefaults', form) as CustomReportFilterDefaults | undefined) ?? {};
  const selectedShopIds = selectedFilterDefaults.shopIds ?? [];
  const scheduleFrequency = (Form.useWatch('frequency', scheduleForm) as DeliveryScheduleFormValues['frequency'] | undefined) ?? 'DAILY';
  const selectedDeliveryChannels = (Form.useWatch('deliveryChannels', scheduleForm) as DeliveryScheduleFormValues['deliveryChannels'] | undefined) ?? ['IN_APP'];
  const selectedScheduleExportFormats = (Form.useWatch('exportFormats', scheduleForm) as Array<'csv' | 'pdf' | 'xlsx'> | undefined) ?? ['csv', 'pdf', 'xlsx'];
  const isInAppSelected = selectedDeliveryChannels.includes('IN_APP');
  const isWhatsAppSelected = selectedDeliveryChannels.includes('WHATSAPP');
  const isSelectedBaseReportWhatsAppEligible = selectedBaseReportKey ? isWhatsAppProfitReportKey(selectedBaseReportKey) : false;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [definitionsRes, lookupsRes, configStatusRes, channelConfigRes] = await Promise.all([
        api.get<CustomReportDefinition[]>('/reports/custom-definitions/admin'),
        api.get<CustomReportGeneratorLookups>('/reports/custom-definitions/lookups'),
        api.get<CustomReportDeliveryConfigStatus>('/reports/custom-delivery-config-status'),
        api.get<CustomReportDeliveryChannelConfig>('/reports/custom-delivery-config')
      ]);
      setDefinitions(definitionsRes.data);
      setLookups(lookupsRes.data);
      setDeliveryConfigStatus(configStatusRes.data);
      setChannelConfig(channelConfigRes.data);
      channelConfigForm.setFieldsValue({
        whatsapp: {
          apiBaseUrl: channelConfigRes.data.whatsapp.apiBaseUrl ?? '',
          phoneNumberId: channelConfigRes.data.whatsapp.phoneNumberId ?? '',
          token: ''
        },
        email: {
          host: channelConfigRes.data.email.host ?? '',
          port: channelConfigRes.data.email.port ?? null,
          secure: Boolean(channelConfigRes.data.email.secure),
          user: channelConfigRes.data.email.user ?? '',
          pass: '',
          from: channelConfigRes.data.email.from ?? ''
        }
      });
    } catch (error) {
      const detail = getApiErrorMessage(error, 'Failed to load report generator data');
      message.error(detail);
    } finally {
      setLoading(false);
    }
  }, [channelConfigForm]);

  useEffect(() => {
    if (!open) {
      setChannelSetupOpen(false);
      return;
    }
    void loadData();
  }, [loadData, open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (launchMode === 'channels') {
      setChannelSetupOpen(true);
    }
  }, [launchMode, open]);

  useEffect(() => {
    if (!open || !selectedBaseReportKey || selectedColumnKeys.length > 0) {
      return;
    }

    const suggestedColumns = getSuggestedCustomReportColumns(selectedBaseReportKey);
    if (!suggestedColumns.length || lastAutoColumnBaseRef.current === selectedBaseReportKey) {
      return;
    }

    lastAutoColumnBaseRef.current = selectedBaseReportKey;
    form.setFieldValue('columnKeys', suggestedColumns);
  }, [form, open, selectedBaseReportKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!channelSetupOpen) {
      setFutureChannelSetupExpanded(false);
      return;
    }

    if (deliveryConfigStatus?.whatsapp.configured || deliveryConfigStatus?.email.configured) {
      setFutureChannelSetupExpanded(true);
      return;
    }

    setFutureChannelSetupExpanded(false);
  }, [channelSetupOpen, deliveryConfigStatus?.email.configured, deliveryConfigStatus?.whatsapp.configured]);

  useEffect(() => {
    setAdminContactDrafts((current) => {
      const next = { ...current };
      for (const contact of lookups.adminContacts) {
        if (!(contact.id in next)) {
          next[contact.id] = { fullName: contact.fullName, phone: contact.phone };
        }
      }
      return next;
    });
  }, [lookups.adminContacts]);

  const resetForCreate = useCallback(() => {
    setEditingId(null);
    setEditingScheduleId(null);
    scheduleForm.setFieldsValue({
      name: '',
      frequency: 'DAILY',
      datePreset: 'MTD',
      timeLabel: '09:00',
      timezone: 'Asia/Karachi',
      exportFormats: ['csv', 'pdf', 'xlsx'],
      deliveryChannels: ['IN_APP'],
      recipientUserIds: [],
      recipientContactIds: [],
      isActive: true
    });
    form.setFieldsValue({
      name: '',
      description: '',
      baseReportKey: 'sales',
      columnKeys: getSuggestedCustomReportColumns('sales'),
      sectionKeys: DEFAULT_SECTION_KEYS,
      highlightRuleKeys: [],
      exportFormats: ['csv', 'pdf', 'xlsx'],
      assignedUserIds: [],
      isActive: true,
      filterDefaults: {}
    });
  }, [form, scheduleForm]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!editingId) {
      resetForCreate();
    }
  }, [editingId, open, resetForCreate]);

  const openDefinition = useCallback(
    (definition: CustomReportDefinition) => {
      setEditingId(definition.id);
      setEditingScheduleId(null);
      form.setFieldsValue({
        name: definition.name,
        description: definition.description ?? '',
        baseReportKey: definition.baseReportKey,
        columnKeys: definition.columnKeys?.length ? definition.columnKeys : getSuggestedCustomReportColumns(definition.baseReportKey),
        sectionKeys: definition.sectionKeys?.length ? definition.sectionKeys : DEFAULT_SECTION_KEYS,
        highlightRuleKeys: definition.highlightRuleKeys ?? [],
        exportFormats: definition.exportFormats,
        assignedUserIds: definition.assignedUsers?.map((entry) => entry.id) ?? [],
        isActive: definition.isActive,
        filterDefaults: definition.filterDefaults ?? {}
      });
      scheduleForm.setFieldsValue({
        name: '',
        frequency: 'DAILY',
        datePreset: 'MTD',
        timeLabel: '09:00',
        timezone: 'Asia/Karachi',
        exportFormats: definition.exportFormats,
        deliveryChannels: ['IN_APP'],
        recipientUserIds: definition.assignedUsers?.map((entry) => entry.id) ?? [],
        recipientContactIds: [],
        isActive: true
      });
    },
    [form, scheduleForm]
  );

  const handleDelete = useCallback(
    async (definitionId: string) => {
      try {
        await api.delete(`/reports/custom-definitions/${definitionId}`);
        message.success('Custom report deleted.');
        if (editingId === definitionId) {
          resetForCreate();
        }
        await loadData();
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Failed to delete custom report'));
      }
    },
    [editingId, loadData, resetForCreate]
  );

  const filteredLookups = useMemo(() => {
    const shopSet = new Set(selectedShopIds);
    const includeRow = (shopId?: string | null) => shopSet.size === 0 || (shopId ? shopSet.has(shopId) : false);
    const categoryId = selectedFilterDefaults.categoryId;
    return {
      categories: lookups.categories.filter((row) => includeRow(row.shopId)),
      parts: lookups.parts.filter((row) => includeRow(row.shopId) && (!categoryId || row.categoryId === categoryId)),
      serviceTypes: lookups.serviceTypes.filter((row) => includeRow(row.shopId)),
      platforms: lookups.platforms.filter((row) => includeRow(row.shopId)),
      customers: lookups.customers.filter((row) => includeRow(row.shopId)),
      suppliers: lookups.suppliers.filter((row) => includeRow(row.shopId)),
      employees: lookups.employees.filter((row) => includeRow(row.shopId)),
      accountHeads: lookups.accountHeads.filter((row) => includeRow(row.shopId))
    };
  }, [lookups, selectedFilterDefaults.categoryId, selectedShopIds]);

  const editingDefinition = useMemo(
    () => definitions.find((definition) => definition.id === editingId) ?? null,
    [definitions, editingId]
  );

  const assignedLookupUsers = useMemo(() => {
    const assignedIds = new Set(editingDefinition?.assignedUsers?.map((entry) => entry.id) ?? []);
    return lookups.users.filter((user) => assignedIds.has(user.id));
  }, [editingDefinition?.assignedUsers, lookups.users]);

  const activeAdminContacts = useMemo(
    () => lookups.adminContacts.filter((contact) => contact.isActive),
    [lookups.adminContacts]
  );

  const recipientUserOptions = useMemo(
    () =>
      assignedLookupUsers.map((user) => ({
        value: user.id,
        label: `${user.fullName} · @${user.username}`
      })),
    [assignedLookupUsers]
  );

  const recipientContactOptions = useMemo(
    () =>
      activeAdminContacts.map((contact) => ({
        value: contact.id,
        label: `${contact.fullName} · ${contact.normalizedPhone}`
      })),
    [activeAdminContacts]
  );

  const deliveryChannelOptions = useMemo(
    () =>
      CUSTOM_REPORT_DELIVERY_CHANNEL_OPTIONS.map((entry) => ({
        value: entry.value,
        label: entry.label,
        disabled: entry.value === 'WHATSAPP' ? !isSelectedBaseReportWhatsAppEligible : false
      })),
    [isSelectedBaseReportWhatsAppEligible]
  );

  useEffect(() => {
    if (isSelectedBaseReportWhatsAppEligible || !selectedDeliveryChannels.includes('WHATSAPP')) {
      return;
    }
    scheduleForm.setFieldValue(
      'deliveryChannels',
      selectedDeliveryChannels.filter((channel) => channel !== 'WHATSAPP')
    );
  }, [isSelectedBaseReportWhatsAppEligible, scheduleForm, selectedDeliveryChannels]);

  useEffect(() => {
    if (!isWhatsAppSelected || selectedScheduleExportFormats.includes('pdf')) {
      return;
    }
    scheduleForm.setFieldValue('exportFormats', [...selectedScheduleExportFormats, 'pdf']);
  }, [isWhatsAppSelected, scheduleForm, selectedScheduleExportFormats]);

  const departmentOptions = useMemo(
    () =>
      sortByText(
        Array.from(new Set(filteredLookups.employees.map((entry) => entry.department).filter(Boolean) as string[])).map((value) => ({
          value,
          label: value
        })),
        (entry) => entry.label
      ),
    [filteredLookups.employees]
  );

  const designationOptions = useMemo(
    () =>
      sortByText(
        Array.from(new Set(filteredLookups.employees.map((entry) => entry.designation).filter(Boolean) as string[])).map((value) => ({
          value,
          label: value
        })),
        (entry) => entry.label
      ),
    [filteredLookups.employees]
  );

  const activeFilterKeys = useMemo<CustomReportFilterKey[]>(() => {
    if (!selectedBaseReportKey) {
      return [];
    }
    return getCustomReportFilterKeys(selectedBaseReportKey);
  }, [selectedBaseReportKey]);

  const computedColumnOptions = useMemo(
    () => (selectedBaseReportKey ? getCustomComputedColumns(selectedBaseReportKey) : []),
    [selectedBaseReportKey]
  );

  const suggestedColumnOptions = useMemo(
    () =>
      [
        ...(selectedBaseReportKey ? getSuggestedCustomReportColumns(selectedBaseReportKey) : []).map((key) => ({
          value: key,
          label: getColumnDisplayLabel(selectedBaseReportKey, key)
        })),
        ...computedColumnOptions.map((entry) => ({
          value: entry.value,
          label: `${entry.label} · Computed`
        }))
      ],
    [computedColumnOptions, selectedBaseReportKey]
  );

  const definitionRows = useMemo(
    () =>
      definitions
        .map((definition) => ({
          key: definition.id,
          ...definition,
          assignedCount: definition.assignedUsers?.length ?? 0
        }))
        .filter((definition) => {
          const search = reportSearch.trim().toLowerCase();
          if (!search) {
            return true;
          }
          return [
            definition.name,
            definition.description,
            getCustomReportBaseLabel(definition.baseReportKey),
            ...(definition.assignedUsers?.map((entry) => `${entry.fullName} ${entry.username}`) ?? [])
          ]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(search));
        }),
    [definitions, reportSearch]
  );

  const scheduleRows = editingDefinition?.schedules ?? [];
  const reportSummary = useMemo(
    () => ({
      total: definitions.length,
      live: definitions.filter((definition) => definition.isActive).length,
      scheduled: definitions.filter((definition) => (definition.schedules?.length ?? 0) > 0).length,
      assignedUsers: new Set(definitions.flatMap((definition) => definition.assignedUsers?.map((entry) => entry.id) ?? [])).size
    }),
    [definitions]
  );

  const moveColumn = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= selectedColumnKeys.length) {
      return;
    }
    const next = [...selectedColumnKeys];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    form.setFieldValue('columnKeys', next);
  };

  const addColumnKey = (key: string) => {
    if (selectedColumnKeys.includes(key)) {
      return;
    }
    form.setFieldValue('columnKeys', [...selectedColumnKeys, key]);
  };

  const removeColumn = (target: string) => {
    form.setFieldValue(
      'columnKeys',
      selectedColumnKeys.filter((value) => value !== target)
    );
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= selectedSectionKeys.length) {
      return;
    }
    const next = [...selectedSectionKeys];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    form.setFieldValue('sectionKeys', next);
  };

  const removeSection = (target: string) => {
    form.setFieldValue(
      'sectionKeys',
      selectedSectionKeys.filter((value) => value !== target)
    );
  };

  const suggestedQuickColumns = useMemo(
    () =>
      suggestedColumnOptions
        .filter((entry) => !selectedColumnKeys.includes(entry.value))
        .slice(0, 10),
    [selectedColumnKeys, suggestedColumnOptions]
  );

  const resetScheduleEditor = useCallback(() => {
    setEditingScheduleId(null);
    scheduleForm.setFieldsValue({
      name: '',
      frequency: 'DAILY',
      datePreset: 'MTD',
      timeLabel: '09:00',
      timezone: 'Asia/Karachi',
      exportFormats: editingDefinition?.exportFormats?.length ? editingDefinition.exportFormats : ['csv', 'pdf', 'xlsx'],
      deliveryChannels: ['IN_APP'],
      recipientUserIds: editingDefinition?.assignedUsers?.map((entry) => entry.id) ?? [],
      recipientContactIds: [],
      isActive: true,
      dayOfWeek: undefined,
      dayOfMonth: undefined
    });
  }, [editingDefinition?.assignedUsers, editingDefinition?.exportFormats, scheduleForm]);

  const openScheduleEdit = useCallback(
    (schedule: CustomReportSchedule) => {
      setEditingScheduleId(schedule.id);
      scheduleForm.setFieldsValue({
        name: schedule.name,
        frequency: schedule.frequency,
        datePreset: schedule.datePreset,
        timeLabel: schedule.timeLabel,
        timezone: schedule.timezone,
        exportFormats: schedule.exportFormats,
        deliveryChannels: schedule.deliveryChannels,
        recipientUserIds: schedule.recipientUsers.map((entry) => entry.id),
        recipientContactIds: schedule.recipientAdminContacts.map((entry) => entry.id),
        isActive: schedule.isActive,
        dayOfWeek: schedule.dayOfWeek ?? undefined,
        dayOfMonth: schedule.dayOfMonth ?? undefined
      });
    },
    [scheduleForm]
  );

  const onSubmit = async (values: CustomReportFormValues) => {
    try {
      setSaving(true);
      const payload = {
        ...values,
        filterDefaults: values.filterDefaults ?? {}
      };
      let response;
      if (editingId) {
        response = await api.patch<CustomReportDefinition>(`/reports/custom-definitions/${editingId}`, payload);
        message.success('Custom report updated.');
      } else {
        response = await api.post<CustomReportDefinition>('/reports/custom-definitions', payload);
        message.success('Custom report created.');
      }
      await loadData();
      if (response?.data) {
        openDefinition(response.data);
      } else {
        resetForCreate();
      }
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save custom report'));
    } finally {
      setSaving(false);
    }
  };

  const onScheduleSubmit = async (values: DeliveryScheduleFormValues) => {
    if (!editingId) {
      message.warning('Save the custom report first before adding delivery schedules.');
      return;
    }
    if (values.deliveryChannels.includes('WHATSAPP')) {
      if (!selectedBaseReportKey || !isWhatsAppProfitReportKey(selectedBaseReportKey)) {
        message.error('WhatsApp delivery is limited to profit-focused reports only.');
        return;
      }
      if (!values.recipientContactIds?.length) {
        message.error('Select at least one validated admin WhatsApp contact for WhatsApp delivery.');
        return;
      }
    }
    if (values.deliveryChannels.includes('IN_APP') && !values.recipientUserIds?.length) {
      message.error('Select at least one assigned user for in-app delivery.');
      return;
    }
    try {
      setScheduleSaving(true);
      const payload = {
        ...values,
        recipientUserIds: values.recipientUserIds ?? [],
        recipientContactIds: values.recipientContactIds ?? [],
        exportFormats: values.exportFormats ?? ['csv', 'pdf', 'xlsx']
      };
      if (editingScheduleId) {
        await api.patch(`/reports/custom-schedules/${editingScheduleId}`, payload);
        message.success('Delivery schedule updated.');
      } else {
        await api.post(`/reports/custom-definitions/${editingId}/schedules`, payload);
        message.success('Delivery schedule created.');
      }
      await loadData();
      resetScheduleEditor();
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save delivery schedule'));
    } finally {
      setScheduleSaving(false);
    }
  };

  const applyProfitQuickStart = useCallback(
    (reportKey: BuiltInReportKey) => {
      form.setFieldsValue({
        baseReportKey: reportKey,
        columnKeys: getSuggestedCustomReportColumns(reportKey),
        sectionKeys: DEFAULT_SECTION_KEYS,
        exportFormats: ['csv', 'pdf', 'xlsx'],
        highlightRuleKeys:
          reportKey === 'financial-summary'
            ? ['negativeAmounts', 'dueExposure']
            : reportKey === 'service-cash-profit-expense'
            ? ['negativeAmounts', 'statusAttention']
            : ['negativeAmounts']
      });
    },
    [form]
  );

  const handleAdminContactSave = useCallback(
    async (contactId: string) => {
      const draft = adminContactDrafts[contactId] ?? { fullName: '', phone: '' };
      try {
        setSavingAdminContactId(contactId);
        const response = await api.patch(`/reports/custom-delivery-admin-contacts/${contactId}`, draft);
        const updatedContact = response.data as CustomReportGeneratorLookups['adminContacts'][number];
        setLookups((current) => ({
          ...current,
          adminContacts: current.adminContacts.map((contact) => (contact.id === contactId ? updatedContact : contact))
        }));
        setAdminContactDrafts((current) => ({
          ...current,
          [contactId]: { fullName: updatedContact.fullName, phone: updatedContact.phone }
        }));
        message.success('Admin WhatsApp contact updated.');
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Failed to update admin contact'));
      } finally {
        setSavingAdminContactId(null);
      }
    },
    [adminContactDrafts]
  );

  const handleCreateAdminContact = useCallback(async () => {
    try {
      setCreatingAdminContact(true);
      const response = await api.post('/reports/custom-delivery-admin-contacts', newAdminContact);
      const created = response.data as CustomReportGeneratorLookups['adminContacts'][number];
      setLookups((current) => ({
        ...current,
        adminContacts: [...current.adminContacts, created].sort((a, b) => a.fullName.localeCompare(b.fullName))
      }));
      setAdminContactDrafts((current) => ({
        ...current,
        [created.id]: { fullName: created.fullName, phone: created.phone }
      }));
      setNewAdminContact({ fullName: '', phone: '' });
      message.success('Admin WhatsApp contact added.');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to create admin contact'));
    } finally {
      setCreatingAdminContact(false);
    }
  }, [newAdminContact]);

  const handleWhatsAppTest = useCallback(async (adminContactId: string) => {
    try {
      setTestingAdminContactId(adminContactId);
      const response = await api.post('/reports/custom-delivery-whatsapp-test', { adminContactId });
      const target = response.data?.target ? ` to ${response.data.target}` : '';
      message.success(`WhatsApp PDF test sent${target}.`);
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to send WhatsApp PDF test'));
    } finally {
      setTestingAdminContactId(null);
    }
  }, []);

  const handleSaveChannelConfig = useCallback(async () => {
    try {
      const values = await channelConfigForm.validateFields();
      setChannelConfigSaving(true);
      const response = await api.put('/reports/custom-delivery-config', values);
      const nextStatus = response.data?.status as CustomReportDeliveryConfigStatus | undefined;
      const nextConfig = response.data?.config as CustomReportDeliveryChannelConfig | undefined;
      if (nextStatus) {
        setDeliveryConfigStatus(nextStatus);
      }
      if (nextConfig) {
        setChannelConfig(nextConfig);
        channelConfigForm.setFieldsValue({
          whatsapp: {
            apiBaseUrl: nextConfig.whatsapp.apiBaseUrl ?? '',
            phoneNumberId: nextConfig.whatsapp.phoneNumberId ?? '',
            token: ''
          },
          email: {
            host: nextConfig.email.host ?? '',
            port: nextConfig.email.port ?? null,
            secure: Boolean(nextConfig.email.secure),
            user: nextConfig.email.user ?? '',
            pass: '',
            from: nextConfig.email.from ?? ''
          }
        });
      }
      message.success('Delivery channel setup saved.');
    } catch (error) {
      message.error(getApiErrorMessage(error, 'Failed to save delivery channel setup'));
    } finally {
      setChannelConfigSaving(false);
    }
  }, [channelConfigForm]);

  const handleDeleteSchedule = useCallback(
    async (scheduleId: string) => {
      try {
        await api.delete(`/reports/custom-schedules/${scheduleId}`);
        message.success('Delivery schedule deleted.');
        await loadData();
        if (editingScheduleId === scheduleId) {
          resetScheduleEditor();
        }
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Failed to delete delivery schedule'));
      }
    },
    [editingScheduleId, loadData, resetScheduleEditor]
  );

  const handleRunScheduleNow = useCallback(
    async (scheduleId: string) => {
      try {
        await api.post(`/reports/custom-schedules/${scheduleId}/deliver-now`);
        message.success('Scheduled delivery queued now.');
      } catch (error) {
        message.error(getApiErrorMessage(error, 'Failed to run scheduled delivery'));
      }
    },
    []
  );

  const renderFilterField = (filterKey: CustomReportFilterKey) => {
    switch (filterKey) {
      case 'customerId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.customers.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.code ?? null, row.fullName])
            }))}
          />
        );
      case 'supplierId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.suppliers.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.code ?? null, row.name])
            }))}
          />
        );
      case 'categoryId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.categories.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.name])
            }))}
          />
        );
      case 'partId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.parts.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.code, row.name, row.category?.name ?? null])
            }))}
          />
        );
      case 'serviceTypeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.serviceTypes.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.name])
            }))}
          />
        );
      case 'platformId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.platforms.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.platformNo ? `P-${String(row.platformNo).padStart(2, '0')}` : null, row.name])
            }))}
          />
        );
      case 'employeeId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.employees.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.employeeNo ?? null, row.fullName, row.designation ?? null])
            }))}
          />
        );
      case 'accountHeadId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={filteredLookups.accountHeads.map((row) => ({
              value: row.id,
              label: buildShopScopedLabel([row.shop.code, row.code ?? null, row.name, row.type ?? null])
            }))}
          />
        );
      case 'itemKeys':
        return <Select mode="tags" tokenSeparators={[',']} placeholder="Add one or more item labels" />;
      case 'itemKind':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.itemKind]} />;
      case 'scopeMode':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.scopeMode]} />;
      case 'status': {
        const statusOptions = selectedBaseReportKey ? getCustomReportStatusOptions(selectedBaseReportKey) : [];
        return statusOptions.length ? <Select allowClear options={statusOptions} /> : <Input placeholder="Status value" />;
      }
      case 'saleType':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.saleType]} />;
      case 'txnType':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.txnType]} />;
      case 'direction':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.direction]} />;
      case 'source':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.source]} />;
      case 'payrollMonth':
        return <Input placeholder="YYYY-MM" />;
      case 'lowStockOnly':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.lowStockOnly]} />;
      case 'fromShopId':
      case 'toShopId':
        return (
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={lookups.shops.map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }))}
          />
        );
      case 'department':
        return <Select allowClear showSearch optionFilterProp="label" options={departmentOptions} />;
      case 'designation':
        return <Select allowClear showSearch optionFilterProp="label" options={designationOptions} />;
      case 'isActive':
        return <Select allowClear options={[...CUSTOM_REPORT_SIMPLE_OPTIONS.isActive]} />;
      default:
        return <Input />;
    }
  };

  return (
    <>
      <Modal
        open={open}
        title="Report Generator"
        footer={null}
        width={1580}
        onCancel={onClose}
        destroyOnHidden
      >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Admin-only custom report builder"
        description="Build a reusable report on top of an existing report family, choose the exact column order, keep filters optional when they are not needed, and assign the final report only to the users who should see it. Built-in role hierarchy still applies underneath."
      />

      <Card size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <Space direction="vertical" size={2}>
            <Typography.Text strong>Quick Actions</Typography.Text>
            <Typography.Text type="secondary">
              Open delivery channels directly, start a new custom report, or jump into a profit-report quick start.
            </Typography.Text>
          </Space>
          <Space wrap>
            <Button onClick={() => setChannelSetupOpen(true)}>Open Channel Setup</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={resetForCreate}>
              New Report
            </Button>
          </Space>
        </div>
      </Card>

      <Card size="small" title="Profit Report Quick Starts" style={{ marginBottom: 16 }}>
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          These are the report families that can later use WhatsApp PDF delivery to validated admin contacts. Start from one of them and we will preload the recommended columns and summary blocks.
        </Typography.Paragraph>
        <Space wrap>
          {CUSTOM_REPORT_WHATSAPP_PROFIT_LABELS.map((entry) => (
            <Button key={entry.value} onClick={() => applyProfitQuickStart(entry.value as BuiltInReportKey)}>
              {entry.label}
            </Button>
          ))}
        </Space>
      </Card>

      <Card
        title="Saved Custom Reports"
        style={{ marginBottom: 16 }}
        extra={
          <Space wrap>
            <Input.Search
              allowClear
              placeholder="Search saved reports"
              value={reportSearch}
              onChange={(event) => setReportSearch(event.target.value)}
              style={{ width: 240 }}
            />
            <Button type="primary" icon={<PlusOutlined />} onClick={resetForCreate}>
              New Report
            </Button>
          </Space>
        }
      >
            <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
              <Col xs={24} sm={12} lg={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Reports</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700, color: '#15304b' }}>{reportSummary.total}</div>
                </Card>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Live</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700, color: '#0f766e' }}>{reportSummary.live}</div>
                </Card>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Scheduled</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700, color: '#7c3aed' }}>{reportSummary.scheduled}</div>
                </Card>
              </Col>
              <Col xs={24} sm={12} lg={6}>
                <Card size="small">
                  <Typography.Text type="secondary">Users Covered</Typography.Text>
                  <div style={{ fontSize: 28, fontWeight: 700, color: '#c2410c' }}>{reportSummary.assignedUsers}</div>
                </Card>
              </Col>
            </Row>
            <Table
              size="small"
              loading={loading}
              dataSource={definitionRows}
              pagination={{ pageSize: 5 }}
              locale={{ emptyText: <Empty description="No custom reports created yet." /> }}
              onRow={(record) => ({
                onClick: () => openDefinition(record as CustomReportDefinition)
              })}
              columns={[
                {
                  title: 'Report',
                  dataIndex: 'name',
                  render: (_, row: CustomReportDefinition & { assignedCount: number }) => (
                    <Space direction="vertical" size={2}>
                      <Typography.Text strong>{row.name}</Typography.Text>
                      <Typography.Text type="secondary">{getCustomReportBaseLabel(row.baseReportKey)}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Users',
                  dataIndex: 'assignedCount',
                  width: 76,
                  render: (value: number) => value
                },
                {
                  title: 'Exports',
                  dataIndex: 'exportFormats',
                  width: 160,
                  render: (value: string[]) => (
                    <Space size={[4, 4]} wrap>
                      {value.map((entry) => (
                        <Tag key={entry}>{entry.toUpperCase()}</Tag>
                      ))}
                    </Space>
                  )
                },
                {
                  title: 'Status',
                  dataIndex: 'isActive',
                  width: 88,
                  render: (value: boolean) => <Tag color={value ? 'green' : 'default'}>{value ? 'LIVE' : 'PAUSED'}</Tag>
                },
                {
                  title: 'Action',
                  width: 90,
                  render: (_, row: CustomReportDefinition) => (
                    <Popconfirm
                      title="Delete this custom report?"
                      description="The assigned users will lose access to it immediately."
                      onConfirm={(event) => {
                        event?.stopPropagation();
                        void handleDelete(row.id);
                      }}
                    >
                      <Button
                        danger
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </Popconfirm>
                  )
                }
              ]}
            />
      </Card>

      <Form form={form} layout="vertical" onFinish={onSubmit}>
            <Card
              title={editingId ? 'Edit Custom Report' : 'Create Custom Report'}
              extra={
                selectedBaseReportKey ? (
                  <Space wrap>
                    <Tag color="blue">{getCustomReportBaseLabel(selectedBaseReportKey)}</Tag>
                    <Tag color={isSelectedBaseReportWhatsAppEligible ? 'green' : 'default'}>
                      {isSelectedBaseReportWhatsAppEligible ? 'WhatsApp Profit Eligible' : 'In-App First'}
                    </Tag>
                    <Tag color="geekblue">{selectedColumnKeys.length} columns</Tag>
                  </Space>
                ) : null
              }
            >
              <Row gutter={16}>
                <Col xs={24} lg={12}>
                  <Form.Item name="name" label="Report Name" rules={[{ required: true, message: 'Enter a report name.' }]}>
                    <Input placeholder="Example: Owner Collection Report" />
                  </Form.Item>
                </Col>
                <Col xs={24} lg={12}>
                  <Form.Item name="baseReportKey" label="Base Report" rules={[{ required: true, message: 'Select a base report.' }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      options={CUSTOM_REPORT_BASE_OPTIONS}
                      onChange={(value: BuiltInReportKey) => {
                        form.setFieldsValue({
                          columnKeys: getSuggestedCustomReportColumns(value),
                          sectionKeys: DEFAULT_SECTION_KEYS,
                          filterDefaults: {
                            shopIds: selectedShopIds.length ? selectedShopIds : undefined
                          }
                        });
                      }}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24}>
                  <Form.Item name="description" label="Owner Note / Purpose">
                    <Input.TextArea rows={3} placeholder="Explain what this report is for and who should use it." />
                  </Form.Item>
                </Col>
              </Row>

              <Row gutter={16}>
                <Col xs={24} lg={12}>
                  <Form.Item name="assignedUserIds" label="Which Users Can Access This Report?">
                    <Select
                      mode="multiple"
                      showSearch
                      optionFilterProp="label"
                      placeholder="Select one or more users"
                      options={lookups.users.map((row) => ({ value: row.id, label: `${row.fullName} · @${row.username}` }))}
                    />
                  </Form.Item>
                </Col>
                <Col xs={24} lg={6}>
                  <Form.Item name="exportFormats" label="Allowed Exports" rules={[{ required: true, message: 'Select at least one export format.' }]}>
                    <Select mode="multiple" options={CUSTOM_REPORT_EXPORT_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))} />
                  </Form.Item>
                </Col>
                <Col xs={24} lg={6}>
                  <Form.Item name="isActive" label="Live for Users" valuePropName="checked">
                    <Switch checkedChildren="Live" unCheckedChildren="Paused" />
                  </Form.Item>
                </Col>
              </Row>

              <Card
                size="small"
                title="Columns & Order"
                extra={<Tag color="blue">{selectedColumnKeys.length} selected</Tag>}
                style={{ marginBottom: 16 }}
              >
                <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                  Pick the main columns here. Raw columns and supported computed columns can live in one ordered list, so the final left-to-right result is exactly what users will see and export.
                </Typography.Paragraph>
                <Form.Item name="columnKeys" rules={[{ required: true, message: 'Select at least one column.' }]}>
                  <Select
                    mode="tags"
                    tokenSeparators={[',']}
                    placeholder="Select suggested columns, computed columns, or type your own key"
                    options={suggestedColumnOptions}
                  />
                </Form.Item>
                {suggestedQuickColumns.length ? (
                  <div style={{ marginBottom: 12 }}>
                    <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
                      Quick add
                    </Typography.Text>
                    <Space wrap>
                      {suggestedQuickColumns.map((entry) => (
                        <Button key={entry.value} size="small" onClick={() => addColumnKey(entry.value)}>
                          {entry.label}
                        </Button>
                      ))}
                    </Space>
                  </div>
                ) : null}
                {selectedColumnKeys.length ? (
                  <Row gutter={[8, 8]}>
                    {selectedColumnKeys.map((key, index) => (
                      <Col xs={24} xl={12} key={`${key}-${index}`}>
                        <Card size="small" bodyStyle={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <Space style={{ minWidth: 0 }}>
                              <Tag color="blue">{index + 1}</Tag>
                              <Typography.Text ellipsis style={{ maxWidth: 360 }}>
                                {getColumnDisplayLabel(selectedBaseReportKey, key)}
                              </Typography.Text>
                              {isCustomComputedColumnKey(key) ? <Tag color="purple">Computed</Tag> : null}
                            </Space>
                            <Space>
                              <Button size="small" icon={<UpOutlined />} onClick={() => moveColumn(index, -1)} disabled={index === 0} />
                              <Button size="small" icon={<DownOutlined />} onClick={() => moveColumn(index, 1)} disabled={index === selectedColumnKeys.length - 1} />
                              <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeColumn(key)} />
                            </Space>
                          </div>
                        </Card>
                      </Col>
                    ))}
                  </Row>
                ) : null}
              </Card>

              <Card size="small" title="Section Blocks" style={{ marginBottom: 16 }}>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                  Choose which summary sections appear before the detailed table. If a selected section has no data for the chosen report, it stays hidden automatically.
                </Typography.Paragraph>
                <Form.Item name="sectionKeys">
                  <Select
                    mode="multiple"
                    placeholder="Select report sections"
                    options={CUSTOM_REPORT_SECTION_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))}
                  />
                </Form.Item>
                {selectedSectionKeys.length ? (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {selectedSectionKeys.map((key, index) => {
                      const section = CUSTOM_REPORT_SECTION_OPTIONS.find((entry) => entry.value === key);
                      return (
                        <Card key={`${key}-${index}`} size="small" bodyStyle={{ padding: '10px 12px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                            <Space direction="vertical" size={0}>
                              <Space>
                                <Tag color="geekblue">{index + 1}</Tag>
                                <Typography.Text>{section?.label ?? key}</Typography.Text>
                              </Space>
                              <Typography.Text type="secondary">{section?.description ?? 'Custom section'}</Typography.Text>
                            </Space>
                            <Space>
                              <Button size="small" icon={<UpOutlined />} onClick={() => moveSection(index, -1)} disabled={index === 0} />
                              <Button size="small" icon={<DownOutlined />} onClick={() => moveSection(index, 1)} disabled={index === selectedSectionKeys.length - 1} />
                              <Button size="small" danger icon={<DeleteOutlined />} onClick={() => removeSection(key)} />
                            </Space>
                          </div>
                        </Card>
                      );
                    })}
                  </Space>
                ) : (
                  <Alert type="warning" showIcon message="No section blocks selected. The detailed table will still open, but the custom summary lane will stay minimal." />
                )}
              </Card>

              <Card size="small" title="Conditional Highlights" style={{ marginBottom: 16 }}>
                <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                  Add modded visual cues for overdue balances, stock pressure, variance issues, or status risk. These highlights stay attached to the saved custom report and its delivered snapshots.
                </Typography.Paragraph>
                <Form.Item name="highlightRuleKeys">
                  <Select
                    mode="multiple"
                    placeholder="Select highlight rules"
                    options={CUSTOM_REPORT_HIGHLIGHT_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))}
                  />
                </Form.Item>
                {selectedHighlightRuleKeys.length ? (
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    {selectedHighlightRuleKeys.map((key) => {
                      const rule = CUSTOM_REPORT_HIGHLIGHT_OPTIONS.find((entry) => entry.value === key);
                      return (
                        <Card key={key} size="small" bodyStyle={{ padding: '10px 12px' }}>
                          <Space direction="vertical" size={0}>
                            <Typography.Text strong>{rule?.label ?? key}</Typography.Text>
                            <Typography.Text type="secondary">{rule?.description ?? 'Custom highlight rule'}</Typography.Text>
                          </Space>
                        </Card>
                      );
                    })}
                  </Space>
                ) : (
                  <Alert type="info" showIcon message="No highlight rules selected. The report will stay clean and neutral without conditional color emphasis." />
                )}
              </Card>

              <Card
                size="small"
                title="Default Report Scope & Filters"
                extra={activeFilterKeys.length ? <Tag color="geekblue">{activeFilterKeys.length} runtime filters</Tag> : undefined}
              >
                <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
                  Leave any field blank if you want the user to decide it at runtime. Date range stays editable when the report is opened.
                </Typography.Paragraph>
                <Row gutter={16}>
                  <Col xs={24} lg={12}>
                    <Form.Item name={['filterDefaults', 'shopIds']} label="Default Shops">
                      <Select
                        mode="multiple"
                        showSearch
                        maxTagCount="responsive"
                        optionFilterProp="label"
                        placeholder="Leave blank to use the current scope"
                        options={lookups.shops.map((shop) => ({ value: shop.id, label: `${shop.code} · ${shop.name}` }))}
                      />
                    </Form.Item>
                  </Col>
                </Row>
                <Row gutter={[12, 0]}>
                  {activeFilterKeys.map((filterKey) => (
                    <Col xs={24} md={12} lg={8} xl={6} key={filterKey}>
                      <Form.Item name={['filterDefaults', filterKey]} label={CUSTOM_REPORT_FILTER_LABELS[filterKey]}>
                        {renderFilterField(filterKey)}
                      </Form.Item>
                    </Col>
                  ))}
                </Row>
                {!activeFilterKeys.length ? (
                  <Alert type="success" showIcon message="This base report does not need extra saved filters." />
                ) : null}
              </Card>

              <Card
                size="small"
                title="Scheduled Delivery"
                extra={
                  <Button size="small" onClick={() => setChannelSetupOpen(true)}>
                    Channel Setup
                  </Button>
                }
                style={{ marginTop: 16 }}
              >
                {!editingId ? (
                  <Alert
                    type="info"
                    showIcon
                    message="Save the custom report first"
                    description="Once the report exists, you can schedule daily, weekly, or monthly in-app deliveries for selected assigned users."
                  />
                ) : (
                  <Space direction="vertical" size={16} style={{ width: '100%' }}>
                    <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
                      Deliveries always arrive in-app first. You can also add email or WhatsApp dispatch on top, and the system will record whether each channel really delivered or was skipped because setup is missing.
                    </Typography.Paragraph>
                    <Alert
                      type="info"
                      showIcon
                      message="WhatsApp is locked down harder than other channels"
                      description={`Only profit-focused reports can use WhatsApp, and only validated admin contacts can receive them. Eligible base reports: ${CUSTOM_REPORT_WHATSAPP_PROFIT_LABELS.map((entry) => entry.label).join(', ')}.`}
                    />
                    {editingDefinition?.assignedUsers?.length ? null : (
                      <Alert
                        type="warning"
                        showIcon
                        message="No in-app users are assigned to this report yet"
                        description="That is fine for WhatsApp-only schedules. If you want in-app delivery too, assign users to this report first so hierarchy stays protected."
                      />
                    )}
                    {isWhatsAppSelected ? (
                      <Space direction="vertical" size={10} style={{ width: '100%' }}>
                        {!isSelectedBaseReportWhatsAppEligible ? (
                          <Alert
                            type="warning"
                            showIcon
                            message="This base report cannot use WhatsApp"
                            description="Switch to a profit-focused report first, or remove WhatsApp from the delivery channels."
                          />
                        ) : null}
                        <Alert
                          type={activeAdminContacts.length ? 'success' : 'warning'}
                          showIcon
                          message={`Validated admin contacts ready: ${activeAdminContacts.length}`}
                          description={
                            activeAdminContacts.length
                              ? activeAdminContacts
                                  .map((contact) => `${contact.fullName} · ${contact.normalizedPhone}`)
                                  .join(' | ')
                              : 'No admin WhatsApp contacts are saved yet.'
                          }
                        />
                      </Space>
                    ) : null}
                    <Row gutter={16} align="top">
                      <Col xs={24} xl={10}>
                        <Card
                          size="small"
                          title="Current Schedules"
                          extra={<Tag color="blue">{scheduleRows.length}</Tag>}
                        >
                          {scheduleRows.length ? (
                            <Space direction="vertical" size={10} style={{ width: '100%' }}>
                              {scheduleRows.map((schedule) => (
                                <Card key={schedule.id} size="small" bodyStyle={{ padding: '12px 14px' }}>
                                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                                    <Space direction="vertical" size={2}>
                                      <Typography.Text strong>{schedule.name}</Typography.Text>
                                      <Typography.Text type="secondary">
                                        {schedule.frequency} · {schedule.datePreset} · {schedule.timeLabel}
                                        {schedule.frequency === 'WEEKLY' && schedule.dayOfWeek !== null && schedule.dayOfWeek !== undefined
                                          ? ` · ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][schedule.dayOfWeek]}`
                                          : ''}
                                        {schedule.frequency === 'MONTHLY' && schedule.dayOfMonth ? ` · Day ${schedule.dayOfMonth}` : ''}
                                      </Typography.Text>
                                      <Typography.Text type="secondary">
                                        In-app: {schedule.recipientUsers.length} · WhatsApp: {schedule.recipientAdminContacts.length} · Last run: {schedule.lastRunAt ? new Date(schedule.lastRunAt).toLocaleString() : 'Not yet'}
                                      </Typography.Text>
                                    </Space>
                                    <Space wrap>
                                      {schedule.deliveryChannels.map((entry) => (
                                        <Tag key={`channel-${entry}`} color={entry === 'IN_APP' ? 'blue' : entry === 'EMAIL' ? 'geekblue' : 'purple'}>
                                          {entry === 'IN_APP' ? 'IN-APP' : entry}
                                        </Tag>
                                      ))}
                                      {schedule.exportFormats.map((entry) => (
                                        <Tag key={entry}>{entry.toUpperCase()}</Tag>
                                      ))}
                                      <Tag color={schedule.isActive ? 'green' : 'default'}>{schedule.isActive ? 'ACTIVE' : 'PAUSED'}</Tag>
                                      <Button size="small" onClick={() => openScheduleEdit(schedule)}>
                                        Edit
                                      </Button>
                                      <Button size="small" onClick={() => void handleRunScheduleNow(schedule.id)}>
                                        Deliver Now
                                      </Button>
                                      <Popconfirm
                                        title="Delete this delivery schedule?"
                                        onConfirm={() => void handleDeleteSchedule(schedule.id)}
                                      >
                                        <Button size="small" danger icon={<DeleteOutlined />} />
                                      </Popconfirm>
                                    </Space>
                                  </div>
                                </Card>
                              ))}
                            </Space>
                          ) : (
                            <Alert type="success" showIcon message="No delivery schedules yet. Add one here whenever this report needs to reach users automatically." />
                          )}
                        </Card>
                      </Col>
                      <Col xs={24} xl={14}>
                        <Card
                          size="small"
                          title={editingScheduleId ? 'Edit Schedule' : 'Create Schedule'}
                          extra={<Tag color={editingScheduleId ? 'gold' : 'green'}>{editingScheduleId ? 'Editing' : 'New'}</Tag>}
                        >
                          <Form form={scheduleForm} layout="vertical" onFinish={onScheduleSubmit} component={false}>
                      <Row gutter={16}>
                        <Col xs={24} lg={10}>
                          <Form.Item name="name" label="Schedule Name" rules={[{ required: true, message: 'Enter a schedule name.' }]}>
                            <Input placeholder="Example: Daily Owner Packet" />
                          </Form.Item>
                        </Col>
                        <Col xs={24} lg={5}>
                          <Form.Item name="frequency" label="Frequency" rules={[{ required: true }]}>
                            <Select options={CUSTOM_REPORT_SCHEDULE_FREQUENCY_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))} />
                          </Form.Item>
                        </Col>
                        <Col xs={24} lg={5}>
                          <Form.Item name="datePreset" label="Date Window" rules={[{ required: true }]}>
                            <Select options={CUSTOM_REPORT_DATE_PRESET_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))} />
                          </Form.Item>
                        </Col>
                        <Col xs={24} lg={4}>
                          <Form.Item name="timeLabel" label="Run Time" rules={[{ required: true, message: 'Use HH:mm format.' }]}>
                            <Input type="time" />
                          </Form.Item>
                        </Col>
                        {scheduleFrequency === 'WEEKLY' ? (
                          <Col xs={24} lg={8}>
                            <Form.Item name="dayOfWeek" label="Weekday" rules={[{ required: true, message: 'Select a weekday.' }]}>
                              <Select options={Array.from({ length: 7 }).map((_, index) => ({ value: index, label: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][index] }))} />
                            </Form.Item>
                          </Col>
                        ) : null}
                        {scheduleFrequency === 'MONTHLY' ? (
                          <Col xs={24} lg={8}>
                            <Form.Item name="dayOfMonth" label="Day of Month" rules={[{ required: true, message: 'Select a calendar day.' }]}>
                              <Select options={Array.from({ length: 31 }).map((_, index) => ({ value: index + 1, label: `Day ${index + 1}` }))} />
                            </Form.Item>
                          </Col>
                        ) : null}
                        {isInAppSelected ? (
                          <Col xs={24} lg={8}>
                            <Form.Item
                              name="recipientUserIds"
                              label="In-App Recipients"
                              extra="Recipients must already be assigned to this custom report."
                            >
                              <Select
                                mode="multiple"
                                showSearch
                                optionFilterProp="label"
                                options={recipientUserOptions}
                              />
                            </Form.Item>
                          </Col>
                        ) : null}
                        {isWhatsAppSelected ? (
                          <Col xs={24} lg={8}>
                            <Form.Item
                              name="recipientContactIds"
                              label="WhatsApp Admin Contacts"
                              extra="Only saved validated admin contacts are selectable here."
                            >
                              <Select
                                mode="multiple"
                                showSearch
                                optionFilterProp="label"
                                options={recipientContactOptions}
                              />
                            </Form.Item>
                          </Col>
                        ) : null}
                        <Col xs={24} lg={8}>
                          <Form.Item
                            name="exportFormats"
                            label="Delivery Exports"
                            rules={[{ required: true }]}
                            extra={isWhatsAppSelected ? 'PDF stays mandatory while WhatsApp is selected because WhatsApp delivery sends document files only.' : undefined}
                          >
                            <Select mode="multiple" options={CUSTOM_REPORT_EXPORT_OPTIONS.map((entry) => ({ value: entry.value, label: entry.label }))} />
                          </Form.Item>
                        </Col>
                        <Col xs={24} lg={8}>
                          <Form.Item
                            name="deliveryChannels"
                            label="Delivery Channels"
                            rules={[{ required: true }]}
                            extra="Choose the channels you want. Email can stay dormant for later. WhatsApp is reserved for profit reports to validated admin contacts."
                          >
                            <Select
                              mode="multiple"
                              options={deliveryChannelOptions}
                            />
                          </Form.Item>
                        </Col>
                        <Col xs={24} lg={8}>
                          <Form.Item name="isActive" label="Schedule State" valuePropName="checked">
                            <Switch checkedChildren="Active" unCheckedChildren="Paused" />
                          </Form.Item>
                        </Col>
                      </Row>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                        <Button onClick={resetScheduleEditor}>Clear Schedule Form</Button>
                        <Button
                          type="primary"
                          loading={scheduleSaving}
                          onClick={() => scheduleForm.submit()}
                        >
                          {editingScheduleId ? 'Update Schedule' : 'Create Schedule'}
                        </Button>
                      </div>
                    </Form>
                        </Card>
                      </Col>
                    </Row>
                  </Space>
                )}
              </Card>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                <Typography.Text type="secondary">
                  Hierarchy stays protected: the assigned user still needs the underlying built-in report permission and role access before this custom report will appear.
                </Typography.Text>
                <Space>
                  <Button onClick={resetForCreate}>Clear Form</Button>
                  <Button type="primary" htmlType="submit" loading={saving}>
                    {editingId ? 'Update Custom Report' : 'Create Custom Report'}
                  </Button>
                </Space>
              </div>
            </Card>
      </Form>
      </Modal>

      <Modal
        open={channelSetupOpen}
        title="Delivery Channel Setup"
        footer={null}
        width={980}
        onCancel={() => setChannelSetupOpen(false)}
        destroyOnHidden
      >
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Alert
            type="info"
            showIcon
            message="WhatsApp is the secured dispatch lane here"
            description="Profit-focused reports can go to validated admin contacts only. WhatsApp sends document files only here, not text messages. Email can stay dormant until you decide to enable SMTP later."
          />

          <Card size="small" title="In-App Delivery" style={{ marginBottom: 16 }}>
            <Space direction="vertical" size={8}>
              <Tag color={deliveryConfigStatus?.inApp.configured ? 'green' : 'default'}>
                {deliveryConfigStatus?.inApp.configured ? 'READY' : 'CHECK'}
              </Tag>
              <Typography.Text type="secondary">
                {deliveryConfigStatus?.inApp.note ?? 'In-app delivery is always available.'}
              </Typography.Text>
            </Space>
          </Card>

          <Card
            size="small"
            title="Future Setup"
            extra={
              <Button size="small" onClick={() => setFutureChannelSetupExpanded((current) => !current)}>
                {futureChannelSetupExpanded ? 'Hide Future Setup' : 'Show Future Setup'}
              </Button>
            }
          >
            <Space direction="vertical" size={10} style={{ width: '100%' }}>
              <Typography.Text type="secondary">
                You do not need these today. Keep them tucked away until you actually want WhatsApp PDF delivery or SMTP email.
              </Typography.Text>
              <Space wrap>
                <Tag color={deliveryConfigStatus?.whatsapp.configured ? 'green' : 'gold'}>
                  WhatsApp {deliveryConfigStatus?.whatsapp.configured ? 'Configured' : 'Later'}
                </Tag>
                <Tag color={deliveryConfigStatus?.email.configured ? 'green' : 'default'}>
                  Email {deliveryConfigStatus?.email.configured ? 'Configured' : 'Later'}
                </Tag>
              </Space>
            </Space>

            {futureChannelSetupExpanded ? (
              <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
                <Col xs={24} md={12}>
                  <Card size="small" title="WhatsApp Cloud API">
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      <Tag color={deliveryConfigStatus?.whatsapp.configured ? 'green' : 'gold'}>
                        {deliveryConfigStatus?.whatsapp.configured ? 'CONFIGURED' : 'SETUP NEEDED'}
                      </Tag>
                      <Typography.Text type="secondary">
                        {deliveryConfigStatus?.whatsapp.note ?? 'WhatsApp Cloud API status is loading.'}
                      </Typography.Text>
                      <Space wrap>
                        <Tag color={deliveryConfigStatus?.whatsapp.phoneNumberIdPresent ? 'green' : 'default'}>Phone Number ID</Tag>
                        <Tag color={deliveryConfigStatus?.whatsapp.tokenPresent ? 'green' : 'default'}>Permanent Token</Tag>
                      </Space>
                      <Form form={channelConfigForm} layout="vertical" component={false}>
                        <Form.Item
                          name={['whatsapp', 'apiBaseUrl']}
                          label="API Base URL"
                          extra="Leave the default unless Meta gives you a different Graph API version base."
                          style={{ marginBottom: 8 }}
                        >
                          <Input placeholder="https://graph.facebook.com/v19.0" />
                        </Form.Item>
                        <Form.Item
                          name={['whatsapp', 'phoneNumberId']}
                          label="Phone Number ID"
                          style={{ marginBottom: 8 }}
                        >
                          <Input placeholder="Meta WhatsApp Phone Number ID" />
                        </Form.Item>
                        <Form.Item
                          name={['whatsapp', 'token']}
                          label="Permanent Token"
                          extra={channelConfig?.whatsapp.tokenPresent ? 'Leave blank to keep the saved token unchanged.' : 'Paste the permanent access token here.'}
                          style={{ marginBottom: 0 }}
                        >
                          <Input.Password placeholder={channelConfig?.whatsapp.tokenPresent ? 'Saved token already exists' : 'Paste permanent token'} />
                        </Form.Item>
                      </Form>
                    </Space>
                  </Card>
                </Col>
                <Col xs={24} md={12}>
                  <Card size="small" title="Email">
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      <Tag color={deliveryConfigStatus?.email.configured ? 'green' : 'default'}>
                        {deliveryConfigStatus?.email.configured ? 'READY' : 'FUTURE READY'}
                      </Tag>
                      <Typography.Text type="secondary">
                        {deliveryConfigStatus?.email.note ?? 'Email setup can stay empty until you need it.'}
                      </Typography.Text>
                      <Space wrap>
                        <Tag color={deliveryConfigStatus?.email.hostPresent ? 'green' : 'default'}>SMTP Host</Tag>
                        <Tag color={deliveryConfigStatus?.email.portPresent ? 'green' : 'default'}>SMTP Port</Tag>
                        <Tag color={deliveryConfigStatus?.email.fromPresent ? 'green' : 'default'}>From Address</Tag>
                      </Space>
                      <Form form={channelConfigForm} layout="vertical" component={false}>
                        <Form.Item name={['email', 'host']} label="SMTP Host" style={{ marginBottom: 8 }}>
                          <Input placeholder="smtp.example.com" />
                        </Form.Item>
                        <Form.Item name={['email', 'port']} label="SMTP Port" style={{ marginBottom: 8 }}>
                          <Input type="number" placeholder="587" />
                        </Form.Item>
                        <Form.Item name={['email', 'secure']} label="Use TLS / Secure Port" valuePropName="checked" style={{ marginBottom: 8 }}>
                          <Switch checkedChildren="Secure" unCheckedChildren="Plain" />
                        </Form.Item>
                        <Form.Item name={['email', 'user']} label="SMTP Username" style={{ marginBottom: 8 }}>
                          <Input placeholder="mailer@example.com" />
                        </Form.Item>
                        <Form.Item
                          name={['email', 'pass']}
                          label="SMTP Password"
                          extra={channelConfig?.email.passPresent ? 'Leave blank to keep the saved SMTP password unchanged.' : 'Optional if your SMTP relay does not require it.'}
                          style={{ marginBottom: 8 }}
                        >
                          <Input.Password placeholder={channelConfig?.email.passPresent ? 'Saved password already exists' : 'SMTP password'} />
                        </Form.Item>
                        <Form.Item name={['email', 'from']} label="From Address" style={{ marginBottom: 0 }}>
                          <Input placeholder="reports@example.com" />
                        </Form.Item>
                      </Form>
                    </Space>
                  </Card>
                </Col>
              </Row>
            ) : null}
          </Card>

          {futureChannelSetupExpanded ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button type="primary" loading={channelConfigSaving} onClick={() => void handleSaveChannelConfig()}>
                Save Channel Setup
              </Button>
            </div>
          ) : null}

          <Card size="small" title="Validated Admin Numbers">
            <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
              These are the only admin contacts who can receive WhatsApp PDF delivery when a custom report schedule is marked for WhatsApp. You can manage them here and send a document-only test once the Cloud API is configured.
            </Typography.Paragraph>
            <Space.Compact style={{ width: '100%', marginBottom: 12 }}>
              <Input
                value={newAdminContact.fullName}
                placeholder="Admin full name"
                onChange={(event) => setNewAdminContact((current) => ({ ...current, fullName: event.target.value }))}
              />
              <Input
                value={newAdminContact.phone}
                placeholder="03xx1234567"
                onChange={(event) => setNewAdminContact((current) => ({ ...current, phone: event.target.value }))}
              />
              <Button type="primary" loading={creatingAdminContact} onClick={() => void handleCreateAdminContact()}>
                Add Admin Contact
              </Button>
            </Space.Compact>
            <Table
              size="small"
              pagination={false}
              rowKey="id"
              dataSource={lookups.adminContacts}
              columns={[
                {
                  title: 'Admin',
                  render: (_, row) => (
                    <Space direction="vertical" size={0}>
                      <Typography.Text strong>{row.fullName}</Typography.Text>
                      <Typography.Text type="secondary">{row.notes || 'Admin WhatsApp contact'}</Typography.Text>
                    </Space>
                  )
                },
                {
                  title: 'Admin Number',
                  render: (_, row) => (
                    <Space.Compact style={{ width: '100%' }}>
                      <Input
                        value={adminContactDrafts[row.id]?.fullName ?? row.fullName}
                        placeholder="Full name"
                        onChange={(event) =>
                          setAdminContactDrafts((current) => ({
                            ...current,
                            [row.id]: {
                              fullName: event.target.value,
                              phone: current[row.id]?.phone ?? row.phone
                            }
                          }))
                        }
                      />
                      <Input
                        value={adminContactDrafts[row.id]?.phone ?? row.phone}
                        placeholder="03xx1234567 or 923xx..."
                        onChange={(event) =>
                          setAdminContactDrafts((current) => ({
                            ...current,
                            [row.id]: {
                              fullName: current[row.id]?.fullName ?? row.fullName,
                              phone: event.target.value
                            }
                          }))
                        }
                      />
                      <Button
                        loading={savingAdminContactId === row.id}
                        onClick={() => void handleAdminContactSave(row.id)}
                      >
                        Save
                      </Button>
                    </Space.Compact>
                  )
                },
                {
                  title: 'WhatsApp Target',
                  dataIndex: 'normalizedWhatsAppPhone',
                  render: (value: string | null | undefined) => value || '-'
                },
                {
                  title: 'Status',
                  render: (_, row) => (
                    <Tag color={row.isActive ? 'green' : 'default'}>
                      {row.isActive ? 'ACTIVE' : 'INACTIVE'}
                    </Tag>
                  )
                },
                {
                  title: 'Reason',
                  render: () => 'Ready for WhatsApp delivery'
                },
                {
                  title: 'Test PDF',
                  render: (_, row) => (
                    <Button
                      size="small"
                      disabled={!deliveryConfigStatus?.whatsapp.configured}
                      loading={testingAdminContactId === row.id}
                      onClick={() => void handleWhatsAppTest(row.id)}
                    >
                      Send Test PDF
                    </Button>
                  )
                }
              ]}
            />
          </Card>
        </Space>
      </Modal>
    </>
  );
}
