import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Form,
  Input,
  InputNumber,
  Layout,
  Menu,
  Modal,
  Radio,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Typography,
  message,
} from "antd";
import {
  ApartmentOutlined,
  AppstoreOutlined,
  BarChartOutlined,
  CarOutlined,
  DollarOutlined,
  FileDoneOutlined,
  FileTextOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  ShopOutlined,
  TeamOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import axios from "axios";

const { Header, Sider, Content } = Layout;
const { Title, Text } = Typography;

const SHOWROOM_AUTH_TOKEN_KEY = "showroomLegacyToken";
const SHOWROOM_AUTH_USER_KEY = "showroomLegacyUser";
const BMP_AUTH_TOKEN_KEY = "bmp_token";
const showroomAssetUrl = (assetName: string) => `${import.meta.env.BASE_URL}${assetName.replace(/^\/+/, "")}`;

function clearShowroomSession() {
  localStorage.removeItem(SHOWROOM_AUTH_TOKEN_KEY);
  localStorage.removeItem(SHOWROOM_AUTH_USER_KEY);
}

const api = axios.create({ baseURL: import.meta.env.VITE_API_URL ?? "/showroom-legacy-api" });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem(SHOWROOM_AUTH_TOKEN_KEY);
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
api.interceptors.response.use(
  (resp) => resp,
  (error) => {
    const status = error?.response?.status;
    const requestUrl = String(error?.config?.url ?? "");
    const isLoginRequest = requestUrl.includes("/auth/login");
    const hadToken = Boolean(localStorage.getItem(SHOWROOM_AUTH_TOKEN_KEY));

    if (status === 401 && !isLoginRequest && hadToken) {
      clearShowroomSession();
      message.error("Session expired. Please login again from ERP.");
      window.setTimeout(() => window.location.replace(getMainErpLoginUrl()), 300);
    }
    return Promise.reject(error);
  },
);

type NavKey = "pos" | "bookings" | "customers" | "inventory" | "purchases" | "quotations" | "corporate" | "installments" | "stc" | "dvrs" | "payments" | "expenses" | "daily" | "reports" | "designer" | "settings";
const FEATURE_STC_ACCESS = "STC_ACCESS";
const FEATURE_INSTALLMENT_PACKAGE_MASTER = "INSTALLMENT_PACKAGE_MASTER";

const navItems: Array<{ key: NavKey; icon: ReactNode; label: string; requiredFeature?: string }> = [
  { key: "pos", icon: <DollarOutlined />, label: "POS Sales" },
  { key: "bookings", icon: <FileDoneOutlined />, label: "Bookings" },
  { key: "customers", icon: <TeamOutlined />, label: "Customers" },
  { key: "inventory", icon: <CarOutlined />, label: "Inventory" },
  { key: "purchases", icon: <ShopOutlined />, label: "Purchases" },
  { key: "quotations", icon: <FileTextOutlined />, label: "Quotations" },
  { key: "corporate", icon: <ApartmentOutlined />, label: "Corporate Sales" },
  { key: "installments", icon: <SafetyCertificateOutlined />, label: "Installments" },
  { key: "stc", icon: <DollarOutlined />, label: "STC", requiredFeature: FEATURE_STC_ACCESS },
  { key: "dvrs", icon: <FileTextOutlined />, label: "DVRS" },
  { key: "payments", icon: <WalletOutlined />, label: "Payments & Receivables" },
  { key: "expenses", icon: <FileTextOutlined />, label: "Expenses" },
  { key: "daily", icon: <FileTextOutlined />, label: "Daily Report" },
  { key: "reports", icon: <BarChartOutlined />, label: "Reports" },
  { key: "designer", icon: <FileTextOutlined />, label: "Print Designer" },
  { key: "settings", icon: <SettingOutlined />, label: "Settings" },
];

const moduleThemeByNav: Record<NavKey, string> = {
  pos: "sales",
  bookings: "sales",
  customers: "sales",
  quotations: "sales",
  inventory: "inventory",
  purchases: "inventory",
  corporate: "corporate",
  installments: "installments",
  stc: "inventory",
  dvrs: "dvrs",
  payments: "payments",
  expenses: "expenses",
  daily: "daily",
  reports: "reports",
  designer: "settings",
  settings: "settings",
};


const allNavKeys = navItems.map((item) => item.key as NavKey);

function getRequestedNavKeyFromLocation(): NavKey | null {
  if (typeof window === "undefined") return null;
  const screen = new URLSearchParams(window.location.search).get("screen");
  return allNavKeys.includes(screen as NavKey) ? (screen as NavKey) : null;
}

function getMainErpReturnPath() {
  const screen = getRequestedNavKeyFromLocation() ?? "pos";
  return `/showroom?screen=${encodeURIComponent(screen)}`;
}

function getMainErpLoginUrl() {
  return `/login?from=${encodeURIComponent(getMainErpReturnPath())}`;
}

const roleDefaultNavAccess: Record<string, NavKey[]> = {
  admin: allNavKeys,
  operations: ["pos", "bookings", "customers", "inventory", "purchases", "quotations", "dvrs", "payments", "expenses", "daily", "reports"],
  installments: ["customers", "installments", "payments", "expenses", "daily", "reports"],
  corporate: ["quotations", "corporate", "expenses", "daily", "reports"],
  accounts: ["quotations", "payments", "daily", "reports"],
  "sales manager": ["pos", "bookings", "customers", "quotations", "reports"],
  "store and inventory": ["inventory", "purchases", "reports"],
};

const roleForcedNavAccess: Partial<Record<string, NavKey[]>> = {
  installments: ["expenses", "reports"],
  corporate: ["expenses", "reports"],
};

function getUserFeatureAccess(user: any): string[] {
  return Array.isArray(user?.featureAccess) ? user.featureAccess.map((value: any) => String(value)) : [];
}

function userIsShaban(user: any) {
  const username = String(user?.username ?? "").trim().toLowerCase();
  if (username === "shaban") return true;
  const displayName = String(user?.name ?? user?.fullName ?? "").trim().toLowerCase();
  return displayName === "shaban";
}

function userCanManageModelMaster(user: any) {
  const role = String(user?.role ?? "").trim().toLowerCase();
  return role === "admin" || userIsShaban(user);
}

function userCanVerifyInstallmentCases(user: any) {
  const role = String(user?.role ?? "").trim().toLowerCase();
  return role === "admin" || userIsShaban(user);
}

function userCanAllocateInstallmentCases(user: any) {
  return userIsShaban(user);
}

function allowedNavKeysForUser(user: any): NavKey[] {
  const role = String(user?.role ?? "").toLowerCase();
  if (role === "admin") return allNavKeys;
  const explicitNavAccess = allNavKeys.filter((key) => getUserFeatureAccess(user).includes(key));
  const stcKeys = userHasFeature(user, FEATURE_STC_ACCESS) ? ["stc" as NavKey] : [];
  if (explicitNavAccess.length > 0) {
    const forcedKeys = roleForcedNavAccess[role] ?? [];
    const packageKeys = userHasFeature(user, FEATURE_INSTALLMENT_PACKAGE_MASTER) ? ["settings" as NavKey] : [];
    const modelMasterKeys = userCanManageModelMaster(user) ? ["settings" as NavKey] : [];
    return Array.from(new Set([...explicitNavAccess, ...stcKeys, ...forcedKeys, ...packageKeys, ...modelMasterKeys]));
  }
  if (userHasFeature(user, FEATURE_INSTALLMENT_PACKAGE_MASTER)) {
    const forcedKeys = roleForcedNavAccess[role] ?? [];
    const modelMasterKeys = userCanManageModelMaster(user) ? ["settings" as NavKey] : [];
    return Array.from(new Set(["settings", ...stcKeys, ...forcedKeys, ...modelMasterKeys])) as NavKey[];
  }
  if (userCanManageModelMaster(user)) {
    const forcedKeys = roleForcedNavAccess[role] ?? [];
    return Array.from(new Set(["settings", ...stcKeys, ...forcedKeys])) as NavKey[];
  }
  return Array.from(new Set([...(roleDefaultNavAccess[role] ?? ["pos"]), ...stcKeys]));
}

function expenseDepartmentsForUser(user: any) {
  const role = String(user?.role ?? "").toLowerCase();
  if (role === "installments") return ["Installment"];
  if (role === "corporate") return ["Corporate"];
  return DAILY_EXPENSE_DEPARTMENTS;
}

function userHasFeature(user: any, featureKey: string) {
  const role = String(user?.role ?? "").toLowerCase();
  if (role === "admin") return true;
  return getUserFeatureAccess(user).includes(featureKey);
}

function userCanControlSalesCashDrawer(user: any) {
  return userIsShaban(user);
}

function userCanManageDailyAccounting(user: any) {
  const role = String(user?.role ?? "").trim().toLowerCase();
  return role === "admin" || userCanControlSalesCashDrawer(user);
}

function userCanSearchSalesInvoices(user: any) {
  const role = String(user?.role ?? "").trim().toLowerCase();
  return role === "admin" || role === "operations" || role === "sales manager" || role === "accounts" || getUserFeatureAccess(user).includes("pos");
}

function userCanSearchCorporateInvoices(user: any) {
  const role = String(user?.role ?? "").trim().toLowerCase();
  return role === "admin" || role === "accounts" || role === "corporate" || getUserFeatureAccess(user).includes("corporate");
}

function userCanUseGlobalInvoiceSearch(user: any) {
  return userCanSearchSalesInvoices(user) || userCanSearchCorporateInvoices(user);
}

function userCanRequestSalesReturn(user: any) {
  return userCanSearchSalesInvoices(user);
}

function userCanApproveSalesReturn(user: any) {
  return String(user?.role ?? "").trim().toLowerCase() === "admin";
}

function userCanCompleteSalesReturn(user: any, method?: string | null) {
  const normalizedMethod = String(method ?? "").trim().toUpperCase();
  if (!normalizedMethod || normalizedMethod === "CASH") {
    return userCanControlSalesCashDrawer(user);
  }
  return String(user?.role ?? "").trim().toLowerCase() === "admin" || userCanControlSalesCashDrawer(user);
}

const useModels = () => useQuery({ queryKey: ["models"], queryFn: async () => (await api.get("/masters/models")).data });
const useCustomers = (q = "") => useQuery({ queryKey: ["customers", q], queryFn: async () => (await api.get(`/masters/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`)).data });
const useDvrsCustomerLookup = (q = "") =>
  useQuery({
    queryKey: ["dvrs-customer-lookup", q],
    enabled: q.trim().length >= 2,
    queryFn: async () => (await api.get(`/dvrs/customer-lookup?q=${encodeURIComponent(q)}`)).data,
  });

type SectionSwitcherItem = {
  key: string;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  content: ReactNode;
};

function SectionSwitcher({
  items,
  activeKey,
  onChange,
  className = "",
}: {
  items: SectionSwitcherItem[];
  activeKey: string;
  onChange: (key: string) => void;
  className?: string;
}) {
  const activeItem = items.find((item) => item.key === activeKey) ?? items[0];
  return (
    <div className={`section-switcher ${className}`.trim()}>
      <div className="section-switcher-track">
        {items.map((item) => {
          const active = item.key === activeKey;
          return (
            <button
              key={item.key}
              type="button"
              className={`section-switcher-card${active ? " active" : ""}`}
              onClick={() => onChange(item.key)}
            >
              {item.icon ? <span className="section-switcher-icon">{item.icon}</span> : null}
              <span className="section-switcher-copy">
                <span className="section-switcher-title">{item.title}</span>
                {item.subtitle ? <span className="section-switcher-subtitle">{item.subtitle}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
      {activeItem?.subtitle ? <div className="section-switcher-active-note">{activeItem.subtitle}</div> : null}
    </div>
  );
}

function WorkspaceHero({
  eyebrow,
  title,
  description,
  stats = [],
}: {
  eyebrow?: string;
  title: string;
  description: string;
  stats?: string[];
}) {
  return (
    <div className="workspace-hero">
      <div className="workspace-hero-copy">
        {eyebrow ? <div className="workspace-hero-eyebrow">{eyebrow}</div> : null}
        <Title level={3} className="workspace-hero-title">{title}</Title>
        <Text className="workspace-hero-description">{description}</Text>
      </div>
      {stats.length > 0 ? (
        <div className="workspace-hero-stats">
          {stats.map((stat) => (
            <span key={stat} className="workspace-hero-stat">{stat}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
const DAILY_BOOK_STATUS_OPTIONS = ["WORKING", "OFF_DAY"].map((value) => ({ value, label: value === "OFF_DAY" ? "Off Day" : "Working Day" }));
const DAILY_VOUCHER_SECTION_OPTIONS = ["MMM", "SMH", "SMH Monthly", "Atlas Honda LTD", "Workshop", "Credit & Advances", "DVRS", "Expense", "General"].map((value) => ({ value }));
const DAILY_VOUCHER_ENTRY_TYPE_OPTIONS = ["RECEIPT", "PAYMENT", "TRANSFER", "ADJUSTMENT", "OPENING"].map((value) => ({ value }));
const DAILY_EXPENSE_DEPARTMENTS = ["Installment", "Second Hand", "Corporate", "Showroom Sale", "DVRS", "General", "Workshop"];
const SALES_CASH_DRAWER_ACCOUNT = "Shaban Cash Drawer";
const ADMIN_CASH_DRAWER_ACCOUNT = "Admin Cash Drawer";
const NON_CASH_SETTLEMENT_ACCOUNT = "Bank / Non-Cash";
const DAILY_BALANCE_ACCOUNT_OPTIONS = [
  SALES_CASH_DRAWER_ACCOUNT,
  ADMIN_CASH_DRAWER_ACCOUNT,
  "MMM",
  "SMH",
  "Atlas Honda LTD",
  "Credit & Advances",
  "Workshop",
  "DVRS",
].map((value) => ({ value, label: value }));
const PAYMENT_METHOD_OPTIONS = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER"].map((value) => ({
  value,
  label: value.replace(/_/g, " "),
}));
const DIRECT_SALE_METHOD_OPTIONS = ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER", "CREDIT"].map((value) => ({
  value,
  label: value.replace(/_/g, " "),
}));
const CUSTOMER_RELATION_OPTIONS = ["S/O", "D/O", "W/O"].map((value) => ({ value, label: value }));

function normalizeCustomerRelationType(value: unknown) {
  const normalized = String(value ?? "").trim().toUpperCase();
  return ["S/O", "D/O", "W/O"].includes(normalized) ? normalized : "S/O";
}

function parseStoredCustomerRelation(rawValue: unknown) {
  const raw = String(rawValue ?? "").trim().toUpperCase();
  if (!raw) {
    return {
      relationType: "S/O",
      relationName: "",
    };
  }
  const match = raw.match(/^(S\/O|D\/O|W\/O)\s+(.+)$/);
  if (match) {
    return {
      relationType: normalizeCustomerRelationType(match[1]),
      relationName: String(match[2] ?? "").trim(),
    };
  }
  return {
    relationType: "S/O",
    relationName: raw,
  };
}

function formatCustomerNameWithRelation(name: unknown, relationValue: unknown) {
  const normalizedName = String(name ?? "").trim().toUpperCase();
  if (!normalizedName) return "";
  const relation = parseStoredCustomerRelation(relationValue);
  return relation.relationName ? `${normalizedName} ${relation.relationType} ${relation.relationName}` : normalizedName;
}

function getCustomerReferenceSummary(customer: any) {
  const referenceName = String(customer?.referenceName ?? "").trim();
  const referenceContactNumber = String(customer?.referenceContactNumber ?? "").trim();
  const referenceNotes = String(customer?.referenceNotes ?? "").trim();
  if (!referenceName && !referenceContactNumber && !referenceNotes) return "";
  return [
    referenceName ? `REF: ${referenceName}` : "",
    referenceContactNumber ? `CONTACT: ${referenceContactNumber}` : "",
    referenceNotes ? `NOTES: ${referenceNotes}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

function customerOptions(customers: any[] = []) {
  return customers.map((c: any) => ({
    label: [c.name, c.cnic, c.contactNumber, getCustomerReferenceSummary(c)].filter(Boolean).join(" | "),
    value: c.id,
  }));
}

function buildCorporateAccountSearchLabel(account: any) {
  return [
    account?.companyName,
    account?.contactPerson ? `CONTACT: ${account.contactPerson}` : null,
    account?.phone ? `PHONE: ${account.phone}` : null,
    account?.ntn ? `NTN: ${account.ntn}` : account?.cnicOrNtn ? `NTN: ${account.cnicOrNtn}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
}

function formatCnicInput(raw: string) {
  const digits = (raw || "").replace(/\D/g, "").slice(0, 13);
  const p1 = digits.slice(0, 5);
  const p2 = digits.slice(5, 12);
  const p3 = digits.slice(12, 13);
  if (digits.length <= 5) return p1;
  if (digits.length <= 12) return `${p1}-${p2}`;
  return `${p1}-${p2}-${p3}`;
}

function formatContactInput(raw: string) {
  const digits = (raw || "").replace(/\D/g, "").slice(0, 11);
  const p1 = digits.slice(0, 4);
  const p2 = digits.slice(4, 11);
  if (digits.length <= 4) return p1;
  return `${p1}-${p2}`;
}

function guessCustomerDraftFromSearch(raw: string) {
  const trimmed = String(raw ?? "").trim();
  const digits = trimmed.replace(/\D/g, "");
  return {
    name: trimmed && !digits ? trimmed : undefined,
    cnic: digits.length >= 13 ? formatCnicInput(trimmed) : undefined,
    contactNumber: digits.length >= 10 && digits.length <= 11 ? formatContactInput(trimmed) : undefined,
    relationType: "S/O",
    customerType: "Individual",
  };
}

function createInstallmentGuarantorValue() {
  return {
    name: "",
    fatherName: "",
    cnic: "",
    contact: "",
    homeAddress: "",
    workAddress: "",
    relationship: "",
  };
}

function getInstallmentGuarantorTitle(index: number) {
  if (index === 0) return "Guarantor 1";
  if (index === 1) return "Guarantor 2";
  if (index === 2) return "Support Guarantor / Maarfat";
  return `Additional Guarantor ${index + 1}`;
}

function buildDvrsCustomerOptions(rows: any[] = []) {
  return rows.map((customer: any) => ({
    label: [customer.name, customer.cnic, customer.contactNumber].filter(Boolean).join(" | "),
    selectedLabel: customer.name,
    value: customer.id,
    customerId: customer.id,
    name: customer.name,
    cnic: customer.cnic,
    contactNumber: customer.contactNumber,
  }));
}

function buildDvrsVehicleLookupOptionLabel(row: any) {
  return [
    row.sourceLabel,
    row.referenceNumber ? `Ref: ${row.referenceNumber}` : null,
    row.customerName ? `Buyer: ${row.customerName}` : null,
    row.model ? `Model: ${getDvrsModelDisplayName(row.model)}` : null,
    row.engineNumber ? `Engine: ${row.engineNumber}` : null,
    row.chassisNumber ? `Chassis: ${row.chassisNumber}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
}

function buildDvrsVehicleLookupSelectedLabel(row: any) {
  return [
    row.sourceLabel,
    row.referenceNumber ? `Ref: ${row.referenceNumber}` : null,
    row.engineNumber ? `Engine: ${row.engineNumber}` : null,
  ]
    .filter(Boolean)
    .join(" | ");
}

function buildDvrsVehicleLookupOptions(rows: any[] = []) {
  return rows
    .filter((row: any) => row.source !== "CUSTOMER")
    .map((row: any) => ({
      label: buildDvrsVehicleLookupOptionLabel(row),
      selectedLabel: buildDvrsVehicleLookupSelectedLabel(row),
      value: row.lookupKey,
      customerId: row.customerId,
      customerName: row.customerName,
      type: row.type,
      model: row.model,
      engineNumber: row.engineNumber,
      chassisNumber: row.chassisNumber,
      defaultCharges: row.defaultCharges,
      source: row.source,
      sourceLabel: row.sourceLabel,
      referenceNumber: row.referenceNumber,
    }));
}

function buildDvrsRecordOptionLabel(row: any) {
  const parts = [
    row.dvrsNumber,
    row.customer?.name,
    row.model ? `Model: ${getDvrsModelDisplayName(row.model)}` : null,
    row.engineNumber ? `Engine: ${row.engineNumber}` : null,
    row.chassisNumber ? `Chassis: ${row.chassisNumber}` : null,
    row.assignedNumber ? `Assigned #: ${row.assignedNumber}` : null,
  ].filter(Boolean);
  return parts.join(" | ");
}

function buildDvrsRecordSelectedLabel(row: any) {
  return [row.dvrsNumber, row.customer?.name, row.engineNumber ? `Engine: ${row.engineNumber}` : null]
    .filter(Boolean)
    .join(" | ");
}

function buildDvrsRecordOptions(rows: any[] = []) {
  return rows.map((row: any) => ({
    label: buildDvrsRecordOptionLabel(row),
    selectedLabel: buildDvrsRecordSelectedLabel(row),
    value: row.id,
  }));
}

function formatDvrsBaseModelName(raw: string) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const compactKey = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const known: Record<string, string> = {
    CD70: "CD70",
    CDDREAM: "CDDream",
    PRIDOR: "Pridor",
    CG125: "CG125",
    CG125S: "CG125S",
    CG125SGOLD: "CG125SGold",
    CB125F: "CB125F",
    CB150F: "CB150F",
    ICONE: "Icon-e",
  };
  if (known[compactKey]) {
    return known[compactKey];
  }

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  return parts
    .map((part, index) => {
      if (/\d/.test(part)) return part.toUpperCase();
      const lower = part.toLowerCase();
      if (index === 0 && lower.length <= 3) return lower.toUpperCase();
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join("");
}

function getDvrsModelDisplayName(raw: string) {
  return formatDvrsBaseModelName(getModelBaseName({ name: String(raw ?? "") }));
}

function buildDvrsModelOptions(groups: ModelCatalogGroup[] = []) {
  return groups.map((group) => {
    return {
      label: getDvrsModelDisplayName(group.name),
      value: getDvrsModelDisplayName(group.name),
    };
  });
}

function formatNtnInput(raw: string) {
  const digits = (raw || "").replace(/\D/g, "").slice(0, 8);
  const p1 = digits.slice(0, 7);
  const p2 = digits.slice(7, 8);
  if (digits.length <= 7) return p1;
  return `${p1}-${p2}`;
}

function formatAmount(value: number) {
  return Number(value ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatWholeAmount(value: number) {
  return Number(value ?? 0).toLocaleString();
}

function renderReadableSelectOption(option: any) {
  return (
    <div style={{ whiteSpace: "normal", lineHeight: 1.35, overflowWrap: "anywhere" }}>
      {String(option?.data?.label ?? "")}
    </div>
  );
}

function formatFileSize(value: number) {
  const size = Number(value ?? 0);
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size >= 1024 * 1024 * 1024) return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  if (size >= 1024) return `${(size / 1024).toFixed(2)} KB`;
  return `${size} B`;
}

function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString();
}

const KNOWN_MODEL_VARIANTS = ["RED", "BLACK", "BLUE", "SILVER", "WHITE", "GREEN", "2TONE"];

function normalizeVariantToken(rawValue: string) {
  return String(rawValue ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

function splitModelNameByVariant(rawName: string, variantHint: string) {
  const value = String(rawName ?? "").trim().replace(/\s+/g, " ");
  const hint = normalizeVariantToken(variantHint);
  if (!value || !hint) return null;

  const escapedHint = hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suffixPatterns = [
    new RegExp(`\\s+-\\s+${escapedHint}$`, "i"),
    new RegExp(`\\s+${escapedHint}$`, "i"),
  ];

  for (const pattern of suffixPatterns) {
    if (!pattern.test(value)) continue;
    const baseName = value.replace(pattern, "").trim();
    if (baseName) {
      return {
        baseName,
        variantName: hint,
      };
    }
  }

  return null;
}

function parseLegacyModelName(rawName: string, variantHints: string[] = []) {
  const value = String(rawName ?? "").trim().replace(/\s+/g, " ");
  const normalizedHints = variantHints.map(normalizeVariantToken).filter(Boolean);

  for (const hint of normalizedHints) {
    const split = splitModelNameByVariant(value, hint);
    if (split) return split;
  }

  const hyphenParts = value.split(/\s+-\s+/).map((part) => part.trim()).filter(Boolean);
  if (hyphenParts.length >= 2) {
    const lastPart = normalizeVariantToken(hyphenParts[hyphenParts.length - 1] ?? "");
    if (normalizedHints.includes(lastPart) || KNOWN_MODEL_VARIANTS.includes(lastPart)) {
      return {
        baseName: hyphenParts.slice(0, -1).join(" - "),
        variantName: lastPart,
      };
    }
  }

  const wordParts = value.split(/\s+/).filter(Boolean);
  if (wordParts.length >= 2) {
    const lastWord = normalizeVariantToken(wordParts[wordParts.length - 1] ?? "");
    if (normalizedHints.includes(lastWord) || KNOWN_MODEL_VARIANTS.includes(lastWord)) {
      return {
        baseName: wordParts.slice(0, -1).join(" "),
        variantName: lastWord,
      };
    }
  }

  return {
    baseName: value,
    variantName: normalizedHints[0] ?? "",
  };
}

function getModelBaseName(model: any) {
  const explicit = String(model?.baseModelName ?? "").trim();
  if (explicit) return explicit;
  const rawName = String(model?.name ?? "").trim();
  const rawVariant = normalizeVariantToken(String(model?.variant ?? model?.variantName ?? ""));
  if (rawVariant) {
    return splitModelNameByVariant(rawName, rawVariant)?.baseName ?? rawName;
  }
  return parseLegacyModelName(rawName, [
    String(model?.variant ?? ""),
    String(model?.variantName ?? ""),
    ...(Array.isArray(model?.colorOptions) ? model.colorOptions : []),
    String(model?.modelCode ?? "").split("-").slice(1, -1).join(" "),
  ]).baseName;
}

function getModelVariantName(model: any) {
  const explicit = normalizeVariantToken(String(model?.variantName ?? model?.variant ?? ""));
  if (explicit) return explicit;
  return parseLegacyModelName(String(model?.name ?? "").trim(), [
    String(model?.variant ?? ""),
    String(model?.variantName ?? ""),
    ...(Array.isArray(model?.colorOptions) ? model.colorOptions : []),
    String(model?.modelCode ?? "").split("-").slice(1, -1).join(" "),
  ]).variantName;
}

function getModelDisplayName(model: any) {
  const baseName = getModelBaseName(model);
  const variantName = getModelVariantName(model);
  return variantName ? `${baseName} ${variantName}` : baseName;
}

function getModelSalePrice(model: any) {
  return Number(model?.suggestedPrice ?? model?.salePrice ?? 0);
}

function getModelInStockCount(model: any) {
  return Number(model?.inStockCount ?? 0);
}

function getModelReservedCount(model: any) {
  return Number(model?.reservedCount ?? 0);
}

function getModelStockSummary(model: any) {
  const inStockCount = getModelInStockCount(model);
  const reservedCount = getModelReservedCount(model);
  if (reservedCount > 0) {
    return `Stock ${inStockCount} | Reserved ${reservedCount}`;
  }
  return `Stock ${inStockCount}`;
}

function compareModelsBySalePrice(a: any, b: any) {
  const priceDelta = getModelSalePrice(a) - getModelSalePrice(b);
  if (priceDelta !== 0) return priceDelta;
  const baseDelta = getModelBaseName(a).localeCompare(getModelBaseName(b));
  if (baseDelta !== 0) return baseDelta;
  return getModelVariantName(a).localeCompare(getModelVariantName(b));
}

type ModelCatalogGroup = {
  key: string;
  name: string;
  variants: any[];
  minSalePrice: number;
  maxSalePrice: number;
  inStockCount: number;
  reservedCount: number;
};

type QuotationCatalogRow = {
  key: string;
  sortOrder: number;
  description: string;
  modelLabel: string;
  colorLabel: string;
  modelCodes: string[];
  unitPrice: number;
  salesTax: number;
  nevLevy: number;
  totalPrice: number;
  quantity: number;
  lineTotal: number;
};

function buildModelCatalogGroups(models: any[] = []): ModelCatalogGroup[] {
  const groups = new Map<string, ModelCatalogGroup>();

  for (const model of [...models].sort(compareModelsBySalePrice)) {
    const name = getModelBaseName(model);
    const key = name.toUpperCase();
    const salePrice = getModelSalePrice(model);
    const existing = groups.get(key) ?? {
      key,
      name,
      variants: [],
      minSalePrice: salePrice,
      maxSalePrice: salePrice,
      inStockCount: 0,
      reservedCount: 0,
    };

    existing.variants.push(model);
    existing.minSalePrice = Math.min(existing.minSalePrice, salePrice);
    existing.maxSalePrice = Math.max(existing.maxSalePrice, salePrice);
    existing.inStockCount += getModelInStockCount(model);
    existing.reservedCount += getModelReservedCount(model);
    groups.set(key, existing);
  }

  return Array.from(groups.values()).sort((a, b) => {
    const priceDelta = a.minSalePrice - b.minSalePrice;
    if (priceDelta !== 0) return priceDelta;
    return a.name.localeCompare(b.name);
  });
}

function getQuotationUnitPrice(model: any) {
  return Number(model?.exFactoryPrice ?? model?.dealerBookingPrice ?? model?.costPrice ?? 0);
}

function getQuotationSalesTax(model: any) {
  return Number(model?.salesTax ?? Math.round(getQuotationUnitPrice(model) * 0.18));
}

function getQuotationNevLevy(model: any) {
  return Number(model?.nevLevy ?? 0);
}

function getQuotationTotalPrice(model: any) {
  return Number(model?.suggestedPrice ?? model?.salePrice ?? (getQuotationUnitPrice(model) + getQuotationSalesTax(model) + getQuotationNevLevy(model)));
}

function buildQuotationCatalogRows(models: any[] = []): QuotationCatalogRow[] {
  const rows: QuotationCatalogRow[] = [];
  const groupedCatalog = buildModelCatalogGroups(models);

  groupedCatalog.forEach((group) => {
    const priceGroups = new Map<string, { models: any[]; unitPrice: number; salesTax: number; nevLevy: number; totalPrice: number }>();
    [...group.variants].sort(compareModelsBySalePrice).forEach((model) => {
      const unitPrice = getQuotationUnitPrice(model);
      const salesTax = getQuotationSalesTax(model);
      const nevLevy = getQuotationNevLevy(model);
      const totalPrice = getQuotationTotalPrice(model);
      const priceKey = [unitPrice, salesTax, nevLevy, totalPrice].join("|");
      const existing = priceGroups.get(priceKey) ?? { models: [], unitPrice, salesTax, nevLevy, totalPrice };
      existing.models.push(model);
      priceGroups.set(priceKey, existing);
    });

    const hasMultiplePriceGroups = priceGroups.size > 1;
    Array.from(priceGroups.values())
      .sort((a, b) => a.totalPrice - b.totalPrice)
      .forEach((priceGroup) => {
        const colors = Array.from(
          new Set(
            priceGroup.models
              .map((model) => getModelVariantName(model) || String(model?.colorOptions?.[0] ?? "").trim())
              .filter(Boolean),
          ),
        );
        const baseLabel = formatDvrsBaseModelName(group.name);
        const modelLabel = hasMultiplePriceGroups && colors.length > 0 ? `${baseLabel} (${colors.join(", ")})` : baseLabel;
        rows.push({
          key: `${group.key}-${priceGroup.unitPrice}-${priceGroup.salesTax}-${priceGroup.nevLevy}-${priceGroup.totalPrice}`,
          sortOrder: rows.length,
          description: "",
          modelLabel,
          colorLabel: colors.join(", "),
          modelCodes: priceGroup.models.map((model) => String(model?.modelCode ?? "").trim()).filter(Boolean),
          unitPrice: priceGroup.unitPrice,
          salesTax: priceGroup.salesTax,
          nevLevy: priceGroup.nevLevy,
          totalPrice: priceGroup.totalPrice,
          quantity: 0,
          lineTotal: 0,
        });
      });
  });

  return rows;
}

function normalizeQuotationRows(rows: QuotationCatalogRow[] = []) {
  return rows.map((row, index) => {
    const quantity = Math.max(0, Math.floor(Number(row.quantity ?? 0)));
    const totalPrice = Number(row.totalPrice ?? 0);
    return {
      ...row,
      sortOrder: index,
      modelCodes: Array.isArray(row.modelCodes) ? row.modelCodes : [],
      quantity,
      lineTotal: quantity * totalPrice,
    };
  });
}

function quotationCatalogLookupKey(modelLabel: string, colorLabel: string) {
  return `${String(modelLabel ?? "").trim().toUpperCase()}|${String(colorLabel ?? "").trim().toUpperCase()}`;
}

function attachQuotationRowModelCodes(rows: QuotationCatalogRow[] = [], catalogRows: QuotationCatalogRow[] = []) {
  const modelCodeMap = new Map(catalogRows.map((row) => [quotationCatalogLookupKey(row.modelLabel, row.colorLabel), row.modelCodes]));
  return rows.map((row) => ({
    ...row,
    modelCodes: modelCodeMap.get(quotationCatalogLookupKey(row.modelLabel, row.colorLabel)) ?? row.modelCodes ?? [],
  }));
}

function buildModelGroupOptions(groups: ModelCatalogGroup[]) {
  return groups.map((group) => {
    const priceLabel = group.minSalePrice === group.maxSalePrice
      ? `PKR ${formatWholeAmount(group.minSalePrice)}`
      : `From PKR ${formatWholeAmount(group.minSalePrice)}`;
    const stockLabel = group.reservedCount > 0
      ? `Stock ${group.inStockCount} | Reserved ${group.reservedCount}`
      : `Stock ${group.inStockCount}`;
    const variantLabel = `${group.variants.length} variant${group.variants.length === 1 ? "" : "s"}`;
    return {
      label: `${group.name} | ${variantLabel} | ${stockLabel} | ${priceLabel}`,
      value: group.key,
    };
  });
}

function buildModelVariantOptions(group?: ModelCatalogGroup | null) {
  if (!group) return [];
  return [...group.variants].sort(compareModelsBySalePrice).map((model) => ({
    label: `${getModelVariantName(model) || "Standard"} | ${getModelStockSummary(model)} | PKR ${formatWholeAmount(getModelSalePrice(model))}`,
    value: model.id,
  }));
}

function renderModelSummary(name: string, detail?: string) {
  return (
    <div>
      <Text strong>{name}</Text>
      {detail ? <Text type="secondary" style={{ display: "block" }}>{detail}</Text> : null}
    </div>
  );
}

function getItemModelName(item: any) {
  if (!item) return "";
  if (item.model) return getModelDisplayName(item.model);
  const baseName = getModelBaseName(item);
  const variantName = getModelVariantName(item) || String(item?.color ?? "").trim();
  return variantName ? `${baseName} ${variantName}` : baseName;
}

function renderGlobalInvoiceSearchOption(row: GlobalInvoiceSearchRow) {
  const documentLabel =
    row.kind === "sale"
      ? "Sales Invoice"
      : row.kind === "secondhand-sale"
        ? "Second Hand Invoice"
        : "Corporate Invoice";
  const metaParts = [
    row.partyName,
    row.modelSummary,
    row.engineNumber ? `ENGINE ${row.engineNumber}` : "",
    row.chassisNumber ? `CHASSIS ${row.chassisNumber}` : "",
  ].filter(Boolean);
  const supportParts = [
    row.contactNumber,
    row.cnicOrNtn,
    row.status,
    row.amount ? `PKR ${formatAmount(Number(row.amount ?? 0))}` : "",
    row.date ? toLocalDateInputValue(row.date) : "",
  ].filter(Boolean);
  return (
    <div className="global-invoice-search-option">
      <div className="global-invoice-search-option-top">
        <Tag color={row.kind === "corporate-invoice" ? "blue" : row.kind === "secondhand-sale" ? "green" : "cyan"}>
          {documentLabel}
        </Tag>
        <Text strong>{row.invoiceNumber}</Text>
      </div>
      {metaParts.length > 0 ? <Text type="secondary" className="global-invoice-search-option-line">{metaParts.join(" | ")}</Text> : null}
      {supportParts.length > 0 ? <Text type="secondary" className="global-invoice-search-option-line">{supportParts.join(" | ")}</Text> : null}
    </div>
  );
}

function currentLocalDateInputValue() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function useDebouncedValue<T>(value: T, delayMs: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedValue(value), delayMs);
    return () => window.clearTimeout(timeout);
  }, [value, delayMs]);
  return debouncedValue;
}

function toLocalDateInputValue(value?: string | Date | null) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function getPurchaseUnitPrice(model: any, fundingType: string) {
  const normalizedFunding = String(fundingType ?? "AHL").toUpperCase();
  if (normalizedFunding === "STC") {
    return Number(model?.suggestedPrice ?? model?.salePrice ?? 0);
  }
  return Number(model?.dealerBookingPrice ?? model?.costPrice ?? 0);
}

const DEALER_CODE = "105234";
const PAYMENT_CHANNEL_OPTIONS = ["Conventional", "Online"];
const CONVENTIONAL_PAYMENT_MODES = [
  "Demand Draft / PayOrder",
  "Collection Slip",
  "Phone Banking",
  "Credit Balance",
  "UBL Online",
];
const CONVENTIONAL_BANKS = [
  "APNAA MICROFINANCE BANK",
  "ADVANS MICROFINANCE BANK",
  "AL BARAKA BANK (PAKISTAN) LIMITED",
  "ALLIED BANK LIMITED",
  "ALLIED ISLAMIC BANK",
  "ASKARI BANK LIMITED",
  "BANK AL HABIB ISLAMIC BANKING",
  "BANK ALFALAH ISLAMIC BANKING",
  "BANK ALFALAH LIMITED",
  "BANK AL-HABIB LIMITED",
  "BANK OF TOKYO - MITSUBISHI UF",
  "BANKISLAMI PAKISTAN LIMITED",
  "CITI BANK",
  "DEUTSCHE BANK",
  "DUBAI ISLAMIC BANK PAKISTAN LIMITED",
  "FAYSAL BANK LIMITED",
  "FINCA MICROFINANCE BANK",
  "FIRST MICROFINANCE BANK",
  "FIRST WOMEN BANK LIMITED",
  "HABIB BANK LIMITED",
  "HABIB METROPOLITAN BANK LIMITED",
  "HBL ISLAMIC BANKING",
  "JS BANK LIMITED",
  "KHUSHHALI MICROFINANCE BANK",
  "MCB BANK LIMITED",
  "MCB ISLAMIC BANK LIMITED",
  "MEEZAN BANK LIMITED",
  "MOBILINK MICROFINANCE BANK",
  "NATIONAL BANK OF PAKISTAN",
  "NRSP MICROFINANCE BANK",
  "S.M.E. BANK LIMITED",
  "SAMBA BANK LIMITED",
  "SILKBANK LIMITED",
  "SINDH BANK LIMITED",
  "SINDH MICROFINANCE BANK",
  "SONERI BANK LIMITED",
  "STANDARD CHARTERED BANK (PAKISTAN) LIMITED",
  "SUMMIT BANK LIMITED",
  "TELENOR MICROFINANCE BANK",
  "THE BANK OF KHYBER",
  "THE BANK OF PUNJAB",
  "U MICROFINANCE BANK",
  "UNITED BANK LIMITED",
  "ZARAI TARAQIATI BANK LIMITED",
  "OTHER",
];
const ONLINE_PAYMENT_BANKS = [
  "HABALL Payments",
  "KUICKPAY",
  "1BILL",
  "HABIB BANK LTD - M/C - HBL",
];
const CORPORATE_CREDIT_SOURCE_OPTIONS = [
  { label: "Showroom", value: "SHOWROOM" },
  { label: "Atlas Honda", value: "ATLAS_HONDA" },
  { label: "Both", value: "BOTH" },
];
const CORPORATE_PAYMENT_MODE_OPTIONS = [
  { label: "Standard Payment", value: "STANDARD" },
  { label: "Approved Credit", value: "APPROVED_CREDIT" },
];
const CORPORATE_COLLECTION_METHOD_OPTIONS = [
  "CASH",
  "BANK_TRANSFER",
  "CARD",
  "CHEQUE",
  "PAYORDER",
  "DD",
  "OTHER",
];

function toSelectOptions(values: string[]) {
  return values.map((value) => ({ label: value, value }));
}

function getPaymentReferenceNumberLabel(mode: string) {
  if (mode === "Demand Draft / PayOrder") return "Demand Draft / PayOrder No";
  if (mode === "Collection Slip") return "Collection Slip No";
  if (mode === "Phone Banking") return "Phone Banking Ref No";
  if (mode === "Credit Balance") return "Credit Balance Ref No";
  if (mode === "UBL Online") return "UBL Online Ref No";
  return "Reference No";
}

function getPaymentReferenceDateLabel(mode: string) {
  if (mode === "Demand Draft / PayOrder") return "Demand Draft / PayOrder Date";
  if (mode === "Collection Slip") return "Collection Slip Date";
  if (mode === "Phone Banking") return "Phone Banking Date";
  if (mode === "Credit Balance") return "Credit Balance Date";
  if (mode === "UBL Online") return "UBL Online Date";
  return "Reference Date";
}

function buildPaymentProcedure(values: any, defaultAmount: number) {
  const paymentChannel = String(values?.paymentChannel ?? "Conventional");
  if (paymentChannel === "Online") {
    return {
      channel: "Online",
      bank: String(values?.paymentBank ?? "").trim(),
      amount: defaultAmount,
    };
  }

  return {
    channel: "Conventional",
    mode: String(values?.paymentMode ?? CONVENTIONAL_PAYMENT_MODES[0]),
    bank: String(values?.paymentBank ?? "").trim(),
    amount: Number(values?.paymentAmount ?? 0),
    referenceNumber: String(values?.paymentReferenceNumber ?? "").trim(),
    referenceDate: String(values?.paymentReferenceDate ?? "").trim(),
  };
}

function getApiErrorMessage(error: any, fallback: string) {
  let payload = error?.response?.data;
  if (typeof payload === "string" && payload.trim()) {
    try {
      payload = JSON.parse(payload);
    } catch {
      return payload.trim();
    }
  }
  if (typeof payload?.message === "string" && payload.message.trim()) {
    return payload.message.trim();
  }
  if (typeof error?.message === "string" && error.message.trim()) {
    return error.message.trim();
  }

  const fieldErrors = payload?.fieldErrors ?? payload?.error?.fieldErrors;
  if (fieldErrors && typeof fieldErrors === "object") {
    for (const messages of Object.values(fieldErrors)) {
      if (Array.isArray(messages)) {
        const firstMessage = messages.find((messageText) => typeof messageText === "string" && messageText.trim());
        if (firstMessage) {
          return String(firstMessage).trim();
        }
      }
    }
  }

  const formErrors = payload?.formErrors ?? payload?.error?.formErrors;
  if (Array.isArray(formErrors)) {
    const firstFormError = formErrors.find((messageText) => typeof messageText === "string" && messageText.trim());
    if (firstFormError) {
      return String(firstFormError).trim();
    }
  }

  return fallback;
}

async function getApiErrorMessageAsync(error: any, fallback: string) {
  const payload = error?.response?.data;
  if (typeof Blob !== "undefined" && payload instanceof Blob) {
    try {
      const text = (await payload.text()).trim();
      if (text) {
        try {
          const parsed = JSON.parse(text);
          const messageText = parsed?.message ?? parsed?.error?.message;
          if (typeof messageText === "string" && messageText.trim()) {
            return messageText.trim();
          }
        } catch {
          return text;
        }
      }
    } catch {
      // Fall back to the normal Axios message handling below.
    }
  }
  return getApiErrorMessage(error, fallback);
}

function getApiFieldErrors(error: any) {
  const payload = error?.response?.data;
  const fieldErrors = payload?.fieldErrors ?? payload?.error?.fieldErrors;
  return fieldErrors && typeof fieldErrors === "object" ? fieldErrors : null;
}

function applyApiFieldErrors(form: any, error: any, fieldNameMap?: Record<string, string>) {
  const fieldErrors = getApiFieldErrors(error);
  if (!fieldErrors) return false;
  const nextFields = Object.entries(fieldErrors)
    .filter(([, messages]) => Array.isArray(messages) && messages.length > 0)
    .map(([name, messages]) => ({
      name: fieldNameMap?.[name] ?? name,
      errors: (messages as any[]).map((text) => String(text)),
    }));
  if (nextFields.length === 0) return false;
  form.setFields(nextFields as any);
  const firstFieldName = nextFields[0]?.name;
  if (firstFieldName) {
    form.scrollToField(firstFieldName);
  }
  return true;
}

function getPurchaseOrderFormDefaults() {
  return {
    date: currentLocalDateInputValue(),
    fundingType: "AHL",
    paymentChannel: "Conventional",
    paymentMode: CONVENTIONAL_PAYMENT_MODES[0],
    quantities: {},
  };
}

function getQuotationFormDefaults() {
  return {
    partyType: "CORPORATE",
    customerId: undefined,
    corporateAccountId: undefined,
    quotationDate: currentLocalDateInputValue(),
    validUntil: "",
    recipientLine1: "",
    recipientLine2: "",
    recipientLine3: "",
    recipientLine4: "",
    recipientCity: "",
    introText: "THANK YOU FOR SELECTING GHAFFAR HONDA CENTER FOR YOUR ORGANIZATION. WE ARE PLEASED TO QUOTE OUR MOST COMPETITIVE PRICE AS UNDER:",
    paymentTerms: "100% ADVANCE THROUGH PAY ORDER OR DEMAND DRAFT IN FAVOR OF ATLAS HONDA LIMITED.",
    deliveryTerms: "WITHIN 20 WORKING DAYS.",
    warrantyTerms: "MANUFACTURING DEFECT IN ENGINE PARTS IS WARRANTED FOR ONE YEAR OR 20000-KM, WHICHEVER COMES EARLIER FROM THE DATE OF SUPPLY.\nMANUFACTURING DEFECT IN BODY PARTS IS WARRANTED FOR SIX-MONTHS OR 6000-KM, WHICHEVER COMES EARLIER FROM THE DATE OF SUPPLY.\nTHREE FREE SERVICE CARDS ARE DELIVERED WITH EACH BIKE.",
    taxTerms: "QUOTATION IS BASED ON GOVERNMENT'S EXISTING TAX STRUCTURE; ANY INCREASE THEREIN BY THE GOVERNMENT HEREIN AFTER SHALL BE ON BUYER'S ACCOUNT.\nAHL IS 100% TAX EXEMPTED SO ZERO WITHHOLDING TAX OF TOTAL AMOUNT WILL BE LEVIED ON THE TRANSACTION WHICH WILL BE PAID BY THE BUYER.",
    exemptionNote: "WE ARE EXEMPTED FROM INCOME TAX DEDUCTION AT SOURCE",
    footerTitle: "THANKING YOU,",
    footerSubtitle: "SALES DEPARTMENT, GHAFFAR HONDA CENTER",
  };
}

function getCorporateRequestFormDefaults() {
  return {
    discount: 0,
    poDate: currentLocalDateInputValue(),
    corporatePaymentMode: "STANDARD",
    approvedCreditDays: 30,
    paymentChannel: "Conventional",
    paymentMode: CONVENTIONAL_PAYMENT_MODES[0],
    quantities: {},
  };
}

const SALE_PRINT_OPTIONS = [
  { key: "invoice", label: "Invoice", description: "A5 sales invoice for the customer copy." },
  { key: "form-f", label: "Form F", description: "Registration application print for the sold bike." },
  { key: "reg-letter", label: "Registration Letter", description: "Letter format for registration follow-up." },
  { key: "letter-invoice", label: "Letter Invoice", description: "Full letter-size invoice sheet." },
];

type PrintOption = {
  key: string;
  label: string;
  description: string;
};

type PdfActionKey = "open" | "share" | "print";

type PdfDocumentResource = {
  blob: Blob;
  fileName: string;
};

type PrintDialogOptionConfig = PrintOption & {
  loadPdf: () => Promise<PdfDocumentResource>;
};

type PrintDialogConfig = {
  title: string;
  subtitle?: string;
  note?: string;
  options: PrintDialogOptionConfig[];
  mode?: "print" | "pdf";
};

type GlobalInvoiceSearchRow = {
  id: string;
  kind: "sale" | "secondhand-sale" | "corporate-invoice";
  invoiceNumber: string;
  partyName: string;
  contactNumber?: string;
  cnicOrNtn?: string;
  modelSummary?: string;
  engineNumber?: string;
  chassisNumber?: string;
  amount?: number;
  status?: string;
  date: string;
};

function getPdfFileNameFromHeaders(headers: any, fallbackFileName: string) {
  const rawDisposition = String(headers?.["content-disposition"] ?? headers?.["Content-Disposition"] ?? "").trim();
  if (!rawDisposition) return fallbackFileName;
  const utf8Match = rawDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/["]/g, "").trim() || fallbackFileName;
    } catch {
      return utf8Match[1].replace(/["]/g, "").trim() || fallbackFileName;
    }
  }
  const basicMatch = rawDisposition.match(/filename="?([^\";]+)"?/i);
  return basicMatch?.[1]?.trim() || fallbackFileName;
}

function normalizePdfFileName(fileName: string, fallbackStem = "document") {
  const cleaned = String(fileName ?? "").trim().replace(/[\\/:*?"<>|]+/g, "-");
  if (!cleaned) return `${fallbackStem}.pdf`;
  return cleaned.toLowerCase().endsWith(".pdf") ? cleaned : `${cleaned}.pdf`;
}

function createObjectUrl(blob: Blob) {
  return window.URL.createObjectURL(blob);
}

function withCacheBust(path: string) {
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}_=${Date.now()}`;
}

function revokeObjectUrlLater(url: string, delayMs = 60_000) {
  window.setTimeout(() => window.URL.revokeObjectURL(url), delayMs);
}

function canSharePdfFiles() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof File !== "undefined";
}

async function fetchPdfResource(path: string, fallbackMessage: string, fallbackFileName: string): Promise<PdfDocumentResource> {
  try {
    const response = await api.get(withCacheBust(path), {
      responseType: "blob",
      headers: {
        "Cache-Control": "no-cache",
        Pragma: "no-cache",
      },
    });
    return {
      blob: response.data as Blob,
      fileName: normalizePdfFileName(
        getPdfFileNameFromHeaders(response.headers, fallbackFileName),
        fallbackFileName.replace(/\.pdf$/i, ""),
      ),
    };
  } catch (error: any) {
    message.error(await getApiErrorMessageAsync(error, fallbackMessage));
    throw error;
  }
}

async function openPdfResource(resource: PdfDocumentResource) {
  const url = createObjectUrl(resource.blob);
  const popup = window.open(url, "_blank", "noopener,noreferrer");
  if (popup) {
    revokeObjectUrlLater(url);
    return;
  }
  window.URL.revokeObjectURL(url);
  throw new Error("Popup blocked");
}

async function printPdfResource(resource: PdfDocumentResource) {
  const url = createObjectUrl(resource.blob);
  await new Promise<void>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.right = "0";
    frame.style.bottom = "0";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    frame.style.opacity = "0";

    let settled = false;
    let printStarted = false;
    const cleanup = () => {
      if (frame.parentNode) {
        frame.parentNode.removeChild(frame);
      }
      window.URL.revokeObjectURL(url);
    };

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.setTimeout(cleanup, 1_500);
      if (error) reject(error);
      else resolve();
    };

    const timeoutId = window.setTimeout(() => finish(new Error("Print preview timed out")), 15_000);

    frame.onload = () => {
      try {
        const currentHref = frame.contentWindow?.location?.href ?? "";
        if (!printStarted && (!currentHref || currentHref === "about:blank")) {
          return;
        }
        const frameWindow = frame.contentWindow;
        if (!frameWindow) {
          window.clearTimeout(timeoutId);
          finish(new Error("Print preview unavailable"));
          return;
        }
        const afterPrint = () => {
          frameWindow.removeEventListener("afterprint", afterPrint);
          window.clearTimeout(timeoutId);
          finish();
        };
        frameWindow.addEventListener("afterprint", afterPrint);
        printStarted = true;
        frameWindow.focus();
        frameWindow.print();
        window.setTimeout(() => {
          window.clearTimeout(timeoutId);
          finish();
        }, 3_000);
      } catch (error: any) {
        window.clearTimeout(timeoutId);
        finish(error instanceof Error ? error : new Error("Print failed"));
      }
    };

    frame.onerror = () => {
      window.clearTimeout(timeoutId);
      finish(new Error("Failed to load PDF for printing"));
    };

    frame.src = url;
    document.body.appendChild(frame);
  });
}

function downloadPdfResource(resource: PdfDocumentResource) {
  const url = createObjectUrl(resource.blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = normalizePdfFileName(resource.fileName);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  revokeObjectUrlLater(url, 5_000);
}

async function sharePdfResource(resource: PdfDocumentResource) {
  const normalizedFileName = normalizePdfFileName(resource.fileName);
  if (canSharePdfFiles()) {
    const file = new File([resource.blob], normalizedFileName, { type: "application/pdf" });
    const sharePayload = { files: [file], title: normalizedFileName };
    if (!navigator.canShare || navigator.canShare(sharePayload)) {
      try {
        await navigator.share(sharePayload);
        return;
      } catch (error: any) {
        if (error?.name === "AbortError") return;
        throw error;
      }
    }
  }
  downloadPdfResource(resource);
  message.info("PDF downloaded. Share it from your device.");
}

function cloneJsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

const MAX_UPLOAD_FILE_SIZE_BYTES = 1 * 1024 * 1024;

function uploadSizeLimitMessage(subject = "File") {
  return `${subject} must be 1 MB or smaller`;
}

function isFileTooLarge(file: File | null | undefined) {
  return Number(file?.size ?? 0) > MAX_UPLOAD_FILE_SIZE_BYTES;
}

function assertFileWithinUploadLimit(file: File | null | undefined, subject = "File") {
  if (file && isFileTooLarge(file)) {
    throw new Error(uploadSizeLimitMessage(subject));
  }
}

function readFileAsDataUrl(file: File) {
  assertFileWithinUploadLimit(file, "File");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File) {
  assertFileWithinUploadLimit(file, "File");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsText(file);
  });
}

function downloadJsonFile(fileName: string, payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = createObjectUrl(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  revokeObjectUrlLater(url, 5_000);
}

async function printPdfPath(path: string, fallbackMessage: string, fallbackFileName = "document.pdf") {
  const resource = await fetchPdfResource(path, fallbackMessage, fallbackFileName);
  await printPdfResource(resource);
}

function buildEntityPrintOption({
  key,
  label,
  description,
  entity,
  id,
  format,
  fallbackMessage,
  fileName,
}: {
  key: string;
  label: string;
  description: string;
  entity: string;
  id: string;
  format?: string;
  fallbackMessage: string;
  fileName?: string;
}): PrintDialogOptionConfig {
  const query = format ? `?format=${encodeURIComponent(format)}` : "";
  return {
    key,
    label,
    description,
    loadPdf: () => fetchPdfResource(`/print/${entity}/${id}${query}`, fallbackMessage, fileName ?? `${entity}-${id}.pdf`),
  };
}

function buildSalePrintOptions(id: string) {
  return SALE_PRINT_OPTIONS.map((option) =>
    buildEntityPrintOption({
      key: option.key,
      label: option.label,
      description: option.description,
      entity: "sale",
      id,
      format: option.key,
      fallbackMessage: "Failed to print sale document",
    }),
  );
}

function buildSecondHandSalePrintOptions(id: string) {
  return [
    buildEntityPrintOption({
      key: "secondhand-sale-invoice",
      label: "Second Hand Sale Invoice",
      description: "Receipt-style invoice print for the second hand sale.",
      entity: "secondhand-sale",
      id,
      fallbackMessage: "Failed to print second hand sale invoice",
    }),
  ];
}

function buildCorporateInvoicePrintOptions(id: string) {
  return [
    buildEntityPrintOption({
      key: "corporate-invoice",
      label: "Corporate Invoice",
      description: "Corporate invoice print for the shared credit or standard invoice.",
      entity: "corporate-invoice",
      id,
      fallbackMessage: "Failed to print corporate invoice",
    }),
  ];
}

function buildGlobalInvoicePrintDialog(row: GlobalInvoiceSearchRow): PrintDialogConfig {
  if (row.kind === "sale") {
    return {
      title: row.invoiceNumber ? `Invoice ${row.invoiceNumber}` : "Sale documents",
      subtitle: row.partyName ? `Customer: ${row.partyName}` : "Choose which sale document to print.",
      note: "Choose the required sale print. Invoice is A5, while the other options support registration paperwork.",
      options: buildSalePrintOptions(row.id),
    };
  }
  if (row.kind === "secondhand-sale") {
    return {
      title: row.invoiceNumber ? `Invoice ${row.invoiceNumber}` : "Second hand sale invoice",
      subtitle: row.partyName ? `Customer: ${row.partyName}` : "Use this second hand sale invoice print.",
      note: "Open or print the second hand sale invoice directly from search.",
      options: buildSecondHandSalePrintOptions(row.id),
    };
  }
  return {
    title: row.invoiceNumber ? `Invoice ${row.invoiceNumber}` : "Corporate invoice",
    subtitle: row.partyName ? `Company: ${row.partyName}` : "Use this corporate invoice print.",
    note: "Use this corporate invoice print after the invoice has been generated and shared.",
    options: buildCorporateInvoicePrintOptions(row.id),
  };
}

function PrintOptionsModal({
  open,
  title,
  subtitle,
  note,
  options,
  mode,
  loadingKey,
  onAction,
  onClose,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  note?: string;
  options: PrintOption[];
  mode: "print" | "pdf";
  loadingKey?: string | null;
  onAction: (optionKey: string, action: PdfActionKey) => void;
  onClose: () => void;
}) {
  const shareLabel = canSharePdfFiles() ? "Share PDF" : "Download PDF";
  return (
    <Modal
      title={title}
      open={open}
      onCancel={onClose}
      destroyOnClose
      width={760}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <div className="print-options-modal">
        {subtitle ? <Text type="secondary" className="print-options-subtitle">{subtitle}</Text> : null}
        {note ? <Alert type="info" showIcon message={note} className="print-options-note" /> : null}
        <div className="print-options-grid">
          {options.map((option) => (
            <div key={option.key} className="print-option-card">
              <div className="print-option-copy">
                <Text strong>{option.label}</Text>
                <Text type="secondary" className="print-option-description">{option.description}</Text>
              </div>
              {mode === "pdf" ? (
                <div className="print-option-actions">
                  <Button onClick={() => onAction(option.key, "print")} loading={loadingKey === `${option.key}:print`}>
                    Print
                  </Button>
                  <Button onClick={() => onAction(option.key, "open")} loading={loadingKey === `${option.key}:open`}>
                    Open PDF
                  </Button>
                  <Button type="primary" onClick={() => onAction(option.key, "share")} loading={loadingKey === `${option.key}:share`}>
                    {shareLabel}
                  </Button>
                </div>
              ) : (
                <Button type="primary" onClick={() => onAction(option.key, "print")} loading={loadingKey === `${option.key}:print`}>
                  Print
                </Button>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function usePrintOptionsDialog() {
  const [config, setConfig] = useState<PrintDialogConfig | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const pdfCacheRef = useRef<Map<string, PdfDocumentResource>>(new Map());

  const performAction = async (option: PrintDialogOptionConfig, action: PdfActionKey) => {
    const nextLoadingKey = `${option.key}:${action}`;
    setLoadingKey(nextLoadingKey);
    try {
      let resource = pdfCacheRef.current.get(option.key);
      if (!resource) {
        resource = await option.loadPdf();
        pdfCacheRef.current.set(option.key, resource);
      }
      if (action === "share") {
        await sharePdfResource(resource);
      } else if (action === "print") {
        await printPdfResource(resource);
      } else {
        await openPdfResource(resource);
      }
    } catch (error: any) {
      if (!error?.response) {
        const fallbackMessage =
          action === "share"
            ? "Failed to share PDF"
            : action === "print"
              ? "Failed to print PDF"
              : "Failed to open PDF";
        message.error(getApiErrorMessage(error, fallbackMessage));
      }
    } finally {
      setLoadingKey(null);
    }
  };

  const handleAction = async (optionKey: string, action: PdfActionKey) => {
    const option = config?.options.find((candidate) => candidate.key === optionKey);
    if (!option) return;
    await performAction(option, action);
  };

  const closePrintDialog = () => {
    setLoadingKey(null);
    pdfCacheRef.current.clear();
    setConfig(null);
  };

  return {
    openPrintDialog: (nextConfig: PrintDialogConfig) => {
      pdfCacheRef.current.clear();
      const mode = nextConfig.mode ?? "print";
      if (mode === "print" && nextConfig.options.length === 1) {
        void performAction(nextConfig.options[0], "print");
        return;
      }
      setConfig(nextConfig);
    },
    closePrintDialog,
    printDialogNode: (
      <PrintOptionsModal
        open={!!config}
        title={config?.title ?? "Prints"}
        subtitle={config?.subtitle}
        note={config?.note}
        options={config?.options ?? []}
        mode={config?.mode ?? "print"}
        loadingKey={loadingKey}
        onAction={handleAction}
        onClose={closePrintDialog}
      />
    ),
  };
}

function PaymentProcedureFields({
  form,
  totalAmount,
  orderNumberName,
  orderNumberLabel,
  orderDateName,
  orderDateLabel,
}: {
  form: any;
  totalAmount: number;
  orderNumberName: string;
  orderNumberLabel: string;
  orderDateName: string;
  orderDateLabel: string;
}) {
  const paymentChannel = String(Form.useWatch("paymentChannel", form) ?? "Conventional");
  const paymentMode = String(Form.useWatch("paymentMode", form) ?? CONVENTIONAL_PAYMENT_MODES[0]);
  const numberLabel = getPaymentReferenceNumberLabel(paymentMode);
  const dateLabel = getPaymentReferenceDateLabel(paymentMode);
  const fixedOrderDate = currentLocalDateInputValue();

  useEffect(() => {
    if (form.getFieldValue(orderDateName) !== fixedOrderDate) {
      form.setFieldValue(orderDateName, fixedOrderDate);
    }
  }, [fixedOrderDate, form, orderDateName]);

  return (
    <>
      <div className="payment-procedure-notice">Notice: No WHT will be deducted effective from July 1, 2025.</div>
      <div className="payment-procedure-panel">
        <Row gutter={[32, 8]}>
          <Col xs={24} xl={12}>
            <div className="payment-compact-field">
              <Text className="payment-compact-label">Dealer Code :</Text>
              <Text strong className="payment-compact-value">{DEALER_CODE}</Text>
            </div>
            <div className="payment-compact-field">
              <Text className="payment-compact-label">{`${orderNumberLabel} :`}</Text>
              <Form.Item className="payment-compact-item payment-compact-item-wide" name={orderNumberName} rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </div>
          </Col>
          <Col xs={24} xl={12}>
            <div className="payment-compact-field">
              <Text className="payment-compact-label">{`${orderDateLabel} :`}</Text>
              <Form.Item className="payment-compact-item payment-compact-item-date" name={orderDateName} rules={[{ required: true }]}>
                <Input type="date" disabled />
              </Form.Item>
            </div>
            <div className="payment-compact-field">
              <Text className="payment-compact-label payment-compact-label-required">Payment Channel :</Text>
              <Form.Item className="payment-compact-item payment-compact-item-medium" name="paymentChannel" rules={[{ required: true }]}>
                <Select options={toSelectOptions(PAYMENT_CHANNEL_OPTIONS)} />
              </Form.Item>
            </div>
          </Col>
        </Row>
      </div>

      <div className="payment-procedure-panel payment-procedure-panel-secondary">
        {paymentChannel === "Conventional" ? (
          <Row gutter={[32, 8]}>
            <Col xs={24} xl={12}>
              <div className="payment-compact-field">
                <Text className="payment-compact-label">Payment Mode :</Text>
                <Form.Item className="payment-compact-item payment-compact-item-medium" name="paymentMode" rules={[{ required: true }]}>
                  <Select options={toSelectOptions(CONVENTIONAL_PAYMENT_MODES)} />
                </Form.Item>
              </div>
              <div className="payment-compact-field">
                <Text className="payment-compact-label">{`${numberLabel} :`}</Text>
                <Form.Item className="payment-compact-item payment-compact-item-medium" name="paymentReferenceNumber" rules={[{ required: true }]}>
                  <Input />
                </Form.Item>
              </div>
              <div className="payment-compact-field">
                <Text className="payment-compact-label">{`${dateLabel} :`}</Text>
                <Form.Item className="payment-compact-item payment-compact-item-date" name="paymentReferenceDate" rules={[{ required: true }]}>
                  <Input type="date" />
                </Form.Item>
              </div>
            </Col>
            <Col xs={24} xl={12}>
              <div className="payment-compact-field">
                <Text className="payment-compact-label payment-compact-label-required">Bank :</Text>
                <Form.Item className="payment-compact-item payment-compact-item-medium" name="paymentBank" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="---Select---"
                    options={toSelectOptions(CONVENTIONAL_BANKS)}
                  />
                </Form.Item>
              </div>
              <div className="payment-compact-field">
                <Text className="payment-compact-label">Amount :</Text>
                <Form.Item className="payment-compact-item payment-compact-item-amount" name="paymentAmount" rules={[{ required: true }]}>
                  <InputNumber min={0} style={{ width: "100%" }} />
                </Form.Item>
              </div>
            </Col>
          </Row>
        ) : (
          <Row gutter={[32, 8]} align="middle">
            <Col xs={24} xl={12}>
              <div className="payment-compact-field">
                <Text className="payment-compact-label payment-compact-label-required">Bank :</Text>
                <Form.Item className="payment-compact-item payment-compact-item-medium" name="paymentBank" rules={[{ required: true }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="---Select---"
                    options={toSelectOptions(ONLINE_PAYMENT_BANKS)}
                  />
                </Form.Item>
              </div>
            </Col>
            <Col xs={24} xl={12}>
              <div className="payment-compact-summary">
                <Text type="secondary">Amount auto from order total.</Text>
                <Text strong>{`PKR ${formatAmount(totalAmount)}`}</Text>
              </div>
            </Col>
          </Row>
        )}
      </div>
    </>
  );
}


async function openPdfBlob(pdfBlob: Blob) {
  await openPdfResource({ blob: pdfBlob, fileName: "document.pdf" });
}

function createInstallmentDocumentDraft() {
  return {
    id: `inst-doc-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    documentType: "",
    file: null as File | null,
    error: "",
  };
}

function prepareInstallmentDocumentDrafts(drafts: any[] = []) {
  let hasError = false;
  const normalizedDrafts = (drafts ?? []).map((draft: any) => {
    const documentType = String(draft?.documentType ?? "").trim();
    const file = draft?.file ?? null;
    let error = "";
    if (!documentType && !file) {
      return { ...draft, documentType: "", file: null, error: "" };
    }
    if (documentType.length < 2) {
      error = "ENTER DOCUMENT TYPE";
      hasError = true;
    } else if (!file) {
      error = "SELECT A FILE";
      hasError = true;
    } else if (isFileTooLarge(file)) {
      error = uploadSizeLimitMessage("Document");
      hasError = true;
    }
    return { ...draft, documentType, file, error };
  });
  return {
    hasError,
    drafts: normalizedDrafts,
    payload: normalizedDrafts.filter((draft: any) => draft.documentType && draft.file),
  };
}

async function uploadStoredFile(file: File) {
  assertFileWithinUploadLimit(file, "File");
  const formData = new FormData();
  formData.append("file", file);
  return (
    await api.post("/files/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    })
  ).data;
}

async function openStoredFile(fileKey: string) {
  const response = await api.get(withCacheBust(`/files/content?key=${encodeURIComponent(fileKey)}`), {
    responseType: "blob",
    headers: {
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
  });
  await openPdfBlob(response.data as Blob);
}

async function loadStcDocument(purchaseOrderId: string, type: "agreement" | "receipt"): Promise<PdfDocumentResource> {
  try {
    const response = await api.post(`/api/purchase-orders/${purchaseOrderId}/stc/print`, { type }, { responseType: "blob" });
    return {
      blob: response.data as Blob,
      fileName: normalizePdfFileName(
        getPdfFileNameFromHeaders(response.headers, `stc-${type}-${purchaseOrderId}.pdf`),
        `stc-${type}-${purchaseOrderId}`,
      ),
    };
  } catch (error: any) {
    message.error(getApiErrorMessage(error, "Failed to print STC document"));
    throw error;
  }
}

function QuickAddCustomerButton({
  onCreated,
  initialValues,
  buttonLabel = "+ New",
}: {
  onCreated: (created?: any) => any;
  initialValues?: Record<string, any>;
  buttonLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();

  const showCustomerSaveError = (error: any) => {
    const payload = error?.response?.data;
    const fieldErrors = payload?.fieldErrors ?? payload?.error?.fieldErrors;
    if (fieldErrors && typeof fieldErrors === "object") {
      const nextFields = Object.entries(fieldErrors)
        .filter(([, messages]) => Array.isArray(messages) && messages.length > 0)
        .map(([name, messages]) => ({
          name,
          errors: (messages as any[]).map((text) => String(text)),
        }));
      if (nextFields.length > 0) {
        form.setFields(nextFields as any);
      }
    }
    message.error(getApiErrorMessage(error, "Failed to save customer"));
  };

  const create = useMutation({
    mutationFn: async (v: any) => (await api.post("/masters/customers", v)).data,
    onSuccess: async (created: any) => {
      try {
        message.success("Customer added");
        setOpen(false);
        form.resetFields();
        await onCreated(created);
      } catch (error: any) {
        console.error("Customer created but post-save handling failed", error);
        message.warning("Customer saved, but selection did not complete automatically");
      }
    },
    onError: showCustomerSaveError,
  });

  const openModal = () => {
    const parsedRelation = parseStoredCustomerRelation(initialValues?.fatherName);
    form.setFieldsValue({
      customerType: "Individual",
      relationType: parsedRelation.relationName ? parsedRelation.relationType : "S/O",
      ...initialValues,
      fatherName: parsedRelation.relationName || initialValues?.fatherName,
    });
    setOpen(true);
  };

  return (
    <>
      <Button onClick={openModal}>{buttonLabel}</Button>
      <Modal title="Add New Customer" open={open} onCancel={() => setOpen(false)} onOk={() => form.submit()} confirmLoading={create.isPending} okText="Save Customer">
        <Form
          form={form}
          layout="vertical"
          onFinish={(v: any) => create.mutate(v)}
          onFinishFailed={(result: any) => {
            const firstError = result?.errorFields?.[0]?.errors?.[0];
            if (firstError) {
              message.error(String(firstError));
            }
          }}
        >
          <Form.Item name="name" label="Name" rules={[{ required: true, message: "Name is required" }, { min: 2, message: "Name must be at least 2 characters" }]}><Input /></Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="relationType" label="Relation" initialValue="S/O">
                <Radio.Group
                  optionType="button"
                  buttonStyle="solid"
                  options={CUSTOMER_RELATION_OPTIONS}
                  style={{ width: "100%" }}
                />
              </Form.Item>
            </Col>
            <Col span={16}>
              <Form.Item name="fatherName" label="Father / Husband Name"><Input /></Form.Item>
            </Col>
          </Row>
          <Form.Item name="cnic" label="CNIC" rules={[{ required: true, message: "CNIC is required" }, { pattern: /^\d{5}-\d{7}-\d$/, message: "Use format 00000-0000000-0" }]}>
            <Input maxLength={15} placeholder="00000-0000000-0" onChange={(e) => form.setFieldValue("cnic", formatCnicInput(e.target.value))} />
          </Form.Item>
          <Form.Item name="contactNumber" label="Contact Number" rules={[{ required: true, message: "Contact Number is required" }, { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}>
            <Input maxLength={12} placeholder="0300-1234567" onChange={(e) => form.setFieldValue("contactNumber", formatContactInput(e.target.value))} />
          </Form.Item>
          <Form.Item name="permanentAddress" label="Address" rules={[{ required: true, message: "Address is required" }, { min: 5, message: "Address must be at least 5 characters" }]}><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="customerType" label="Type" initialValue="Individual"><Select options={[{ value: "Individual" }, { value: "Company" }]} /></Form.Item>
          <Divider>Reference For Credit</Divider>
          <Form.Item name="referenceName" label="Reference Name">
            <Input placeholder="Reference person name" />
          </Form.Item>
          <Form.Item name="referenceContactNumber" label="Reference Contact Number" rules={[{ pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}>
            <Input maxLength={12} placeholder="0300-1234567" onChange={(e) => form.setFieldValue("referenceContactNumber", formatContactInput(e.target.value))} />
          </Form.Item>
          <Form.Item name="referenceNotes" label="Reference Notes">
            <Input.TextArea rows={2} placeholder="Optional notes for credit reference" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}


export default function App() {
  const [token, setToken] = useState(localStorage.getItem(SHOWROOM_AUTH_TOKEN_KEY));
  const [user, setUser] = useState<any>(() => {
    const raw = localStorage.getItem(SHOWROOM_AUTH_USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  });
  const [erpBridgeLoading, setErpBridgeLoading] = useState(false);
  const [active, setActive] = useState<NavKey>(() => getRequestedNavKeyFromLocation() ?? "pos");
  const [defaultReportTab, setDefaultReportTab] = useState<string>("sales");
  const [globalInvoiceSearchTerm, setGlobalInvoiceSearchTerm] = useState("");
  const [selectedGlobalInvoiceId, setSelectedGlobalInvoiceId] = useState<string | undefined>(undefined);
  const debouncedGlobalInvoiceSearchTerm = useDebouncedValue(globalInvoiceSearchTerm.trim(), 180);
  const canUseGlobalInvoiceSearch = userCanUseGlobalInvoiceSearch(user);
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const embeddedMode = useMemo(() => new URLSearchParams(window.location.search).get("embedded") === "1", []);

  useEffect(() => {
    if (embeddedMode) return;
    window.location.replace(getMainErpReturnPath());
  }, [embeddedMode]);

  useEffect(() => {
    const role = String(user?.role ?? "").toLowerCase();
    if (role === "corporate") setDefaultReportTab("corporate");
    else if (role === "installments") setDefaultReportTab("installments");
    else setDefaultReportTab("sales");
  }, [user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const erpToken = params.get("erpToken");
    const shopId = params.get("shopId");
    if (!erpToken) return;

    setErpBridgeLoading(true);
    api
      .post("/auth/erp-bridge", { token: erpToken, shopId })
      .then((response) => {
        const nextToken = response.data?.token;
        const nextUser = response.data?.user;
        if (!nextToken || !nextUser) throw new Error("Invalid ERP bridge response");
        localStorage.setItem(SHOWROOM_AUTH_TOKEN_KEY, nextToken);
        localStorage.setItem(SHOWROOM_AUTH_USER_KEY, JSON.stringify(nextUser));
        setToken(nextToken);
        setUser(nextUser);
        params.delete("erpToken");
        const nextSearch = params.toString();
        window.history.replaceState(null, "", `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`);
      })
      .catch((error) => {
        clearShowroomSession();
        message.error(getApiErrorMessage(error, "ERP login bridge failed. Please reopen the 3S module from ERP."));
        window.setTimeout(() => window.location.replace(getMainErpLoginUrl()), 800);
      })
      .finally(() => setErpBridgeLoading(false));
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("erpToken")) return;
    if (localStorage.getItem(BMP_AUTH_TOKEN_KEY)) return;
    clearShowroomSession();
    setToken(null);
    setUser(null);
    window.setTimeout(() => window.location.replace(getMainErpLoginUrl()), 50);
  }, [token]);

  useEffect(() => {
    if (token || erpBridgeLoading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("erpToken")) return;
    window.setTimeout(() => window.location.replace(getMainErpLoginUrl()), 50);
  }, [erpBridgeLoading, token]);

  const globalInvoiceSearch = useQuery({
    queryKey: ["global-invoice-search", debouncedGlobalInvoiceSearchTerm, user?.role, user?.username],
    enabled: !!token && canUseGlobalInvoiceSearch && debouncedGlobalInvoiceSearchTerm.length >= 2,
    queryFn: async () =>
      (await api.get("/search/invoices", { params: { q: debouncedGlobalInvoiceSearchTerm, limit: 12 } })).data,
  });

  const allowedKeys: NavKey[] = token ? allowedNavKeysForUser(user) : ["pos"];
  const filteredNavItems = navItems.filter(
    (item) => allowedKeys.includes(item.key) && (!item.requiredFeature || userHasFeature(user, item.requiredFeature)),
  );
  const activeModuleTheme = moduleThemeByNav[active] ?? "sales";
  const activeModuleLabel = navItems.find((item) => item.key === active)?.label ?? "POS Sales";
  const globalInvoiceSearchRows: GlobalInvoiceSearchRow[] = globalInvoiceSearch.data?.rows ?? [];

  useEffect(() => {
    if (!allowedKeys.includes(active)) {
      setActive(allowedKeys[0] ?? "pos");
    }
  }, [active, allowedKeys]);

  useEffect(() => {
    const requestedNavKey = getRequestedNavKeyFromLocation();
    if (requestedNavKey && allowedKeys.includes(requestedNavKey) && active !== requestedNavKey) {
      setActive(requestedNavKey);
    }
  }, [active, allowedKeys]);

  const handleGlobalInvoiceSelect = (value: string) => {
    const selectedRow = globalInvoiceSearchRows.find((row) => row.id === value);
    setSelectedGlobalInvoiceId(undefined);
    setGlobalInvoiceSearchTerm("");
    if (!selectedRow) {
      message.error("Invoice search result not found");
      return;
    }
    openPrintDialog(buildGlobalInvoicePrintDialog(selectedRow));
  };

  const activeScreenNode = (
    <>
      {active === "bookings" && <Bookings />}
      {active === "customers" && <Customers />}
      {active === "pos" && <PosSales user={user} />}
      {active === "inventory" && <Inventory />}
      {active === "purchases" && <Purchases user={user} />}
      {active === "stc" && <Purchases user={user} focusStc />}
      {active === "quotations" && <Quotations />}
      {active === "corporate" && <CorporateSales />}
      {active === "installments" && <Installments />}
      {active === "dvrs" && <Dvrs />}
      {active === "payments" && <Payments user={user} />}
      {active === "expenses" && <Expenses user={user} />}
      {active === "daily" && <DailyReportDesk user={user} />}
      {active === "reports" && <Reports initialTab={defaultReportTab} user={user} />}
      {active === "designer" && <PrintDesigner />}
      {active === "settings" && <Settings user={user} />}
    </>
  );

  if (!embeddedMode) {
    return (
      <div className="login-wrap">
        <Card className="login-card">
          <Title level={3}>Opening Business ERP</Title>
          <Text type="secondary">3S Showroom now opens inside the main Business ERP shell.</Text>
        </Card>
      </div>
    );
  }

  if (!token) {
    if (erpBridgeLoading) {
      return (
        <div className="login-wrap">
          <Card className="login-card">
            <Title level={3}>Opening 3S Showroom</Title>
            <Text type="secondary">Using your ERP login session. No second login is required.</Text>
          </Card>
        </div>
      );
    }
    return (
      <div className="login-wrap">
        <Card className="login-card">
          <Title level={3}>Use ERP Login</Title>
          <Text type="secondary">3S Showroom is a shop inside Business ERP. Sign in from localhost:5173 to continue.</Text>
          <Button type="primary" block style={{ marginTop: 16 }} onClick={() => window.location.replace(getMainErpLoginUrl())}>
            Open ERP Login
          </Button>
        </Card>
      </div>
    );
  }

  if (embeddedMode) {
    return (
      <div className={`showroom-embedded-shell module-theme-${activeModuleTheme}`}>
        <div className="showroom-embedded-toolbar">
          <div className="showroom-embedded-title">
            <Text type="secondary" className="showroom-embedded-eyebrow">Live 3S flow</Text>
            <Title level={4}>{activeModuleLabel}</Title>
          </div>
          {canUseGlobalInvoiceSearch ? (
            <div className="global-invoice-search showroom-embedded-search">
              <Text type="secondary" className="global-invoice-search-label">Invoice Search</Text>
              <Select
                showSearch
                allowClear
                value={selectedGlobalInvoiceId}
                searchValue={globalInvoiceSearchTerm}
                placeholder="Search invoice / customer / company / contact / engine / chassis"
                filterOption={false}
                onSearch={setGlobalInvoiceSearchTerm}
                onClear={() => {
                  setSelectedGlobalInvoiceId(undefined);
                  setGlobalInvoiceSearchTerm("");
                }}
                onChange={(value) => {
                  if (!value) {
                    setSelectedGlobalInvoiceId(undefined);
                    return;
                  }
                  setSelectedGlobalInvoiceId(value);
                  handleGlobalInvoiceSelect(String(value));
                }}
                options={globalInvoiceSearchRows.map((row) => ({
                  value: row.id,
                  label: renderGlobalInvoiceSearchOption(row),
                }))}
                notFoundContent={
                  debouncedGlobalInvoiceSearchTerm.length < 2
                    ? "Type at least 2 characters"
                    : globalInvoiceSearch.isFetching
                      ? "Searching invoices..."
                      : "No invoice found"
                }
                popupClassName="global-invoice-search-popup"
                className="global-invoice-search-select"
              />
            </div>
          ) : null}
        </div>
        <main className="showroom-embedded-content">
          {activeScreenNode}
        </main>
        {printDialogNode}
      </div>
    );
  }

  return (
    <Layout className={`app-shell module-theme-${activeModuleTheme}`} style={{ minHeight: "100vh" }}>
      <Sider width={260} theme="light" className="main-sider">
        <div className="brand">
          <div className="brand-mark">
            <img src={showroomAssetUrl("ghc-logo.png")} alt="Ghaffar Honda Center" className="brand-mark-image" />
          </div>
          <div>
            <Title level={5} className="brand-title" style={{ margin: 0 }}>Ghaffar Honda Center</Title>
            <Text type="secondary" className="brand-subtitle">Sales, Recovery & Operations</Text>
          </div>
        </div>
        <Menu mode="inline" selectedKeys={[active]} items={filteredNavItems} onClick={(e) => setActive(e.key as NavKey)} />
      </Sider>
      <Layout>
        <Header className="top-header">
          <div className="top-header-copy">
            <Text strong>{`${user?.name ?? "User"} (${user?.role ?? "Role"})`}</Text>
            <span className="module-chip">{activeModuleLabel}</span>
          </div>
          <div className="top-header-actions">
            {canUseGlobalInvoiceSearch ? (
              <div className="global-invoice-search">
                <Text type="secondary" className="global-invoice-search-label">Invoice Search</Text>
                <Select
                  showSearch
                  allowClear
                  value={selectedGlobalInvoiceId}
                  searchValue={globalInvoiceSearchTerm}
                  placeholder="Search invoice / customer / company / contact / engine / chassis"
                  filterOption={false}
                  onSearch={setGlobalInvoiceSearchTerm}
                  onClear={() => {
                    setSelectedGlobalInvoiceId(undefined);
                    setGlobalInvoiceSearchTerm("");
                  }}
                  onChange={(value) => {
                    if (!value) {
                      setSelectedGlobalInvoiceId(undefined);
                      return;
                    }
                    setSelectedGlobalInvoiceId(value);
                    handleGlobalInvoiceSelect(String(value));
                  }}
                  options={globalInvoiceSearchRows.map((row) => ({
                    value: row.id,
                    label: renderGlobalInvoiceSearchOption(row),
                  }))}
                  notFoundContent={
                    debouncedGlobalInvoiceSearchTerm.length < 2
                      ? "Type at least 2 characters"
                      : globalInvoiceSearch.isFetching
                        ? "Searching invoices..."
                        : "No invoice found"
                  }
                  popupClassName="global-invoice-search-popup"
                  className="global-invoice-search-select"
                />
              </div>
            ) : null}
            <Button onClick={() => { clearShowroomSession(); localStorage.removeItem(BMP_AUTH_TOKEN_KEY); setUser(null); setToken(null); window.location.replace(getMainErpLoginUrl()); }}>Logout</Button>
          </div>
        </Header>
        <Content className="main-content">
          {activeScreenNode}
        </Content>
        {printDialogNode}
      </Layout>
    </Layout>
  );
}

function Bookings() {
  const [form] = Form.useForm();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();

  const [customerSearch, setCustomerSearch] = useState("");
  const draftKey = "booking-draft-v1";
  const { data, refetch } = useQuery({ queryKey: ["bookings"], queryFn: async () => (await api.get("/bookings")).data });
  const { data: models } = useModels();
  const { data: customers, refetch: refetchCustomers } = useCustomers(customerSearch);
  const modelGroups = useMemo(() => buildModelCatalogGroups(models ?? []), [models]);
  const selectedModelGroupKey = Form.useWatch("modelGroupKey", form);
  const selectedBookingModelId = Form.useWatch("modelId", form);
  const selectedBookingModelGroup = useMemo(
    () => modelGroups.find((group) => group.key === selectedModelGroupKey) ?? null,
    [modelGroups, selectedModelGroupKey],
  );
  const bookingVariantOptions = useMemo(
    () => buildModelVariantOptions(selectedBookingModelGroup),
    [selectedBookingModelGroup],
  );

  useEffect(() => {
    const raw = localStorage.getItem(draftKey);
    if (raw) form.setFieldsValue(JSON.parse(raw));
  }, [form]);

  useEffect(() => {
    if (!selectedBookingModelId) return;
    const selectedModel = (models ?? []).find((model: any) => model.id === selectedBookingModelId);
    if (!selectedModel) return;
    const groupKey = getModelBaseName(selectedModel).toUpperCase();
    if (form.getFieldValue("modelGroupKey") !== groupKey) {
      form.setFieldValue("modelGroupKey", groupKey);
    }
  }, [form, models, selectedBookingModelId]);

  useEffect(() => {
    if (!selectedBookingModelGroup) return;
    const variantIds = selectedBookingModelGroup.variants.map((model: any) => model.id);
    if (selectedBookingModelId && variantIds.includes(selectedBookingModelId)) return;
    form.setFieldValue("modelId", selectedBookingModelGroup.variants.length === 1 ? selectedBookingModelGroup.variants[0].id : undefined);
  }, [form, selectedBookingModelGroup, selectedBookingModelId]);

  const create = useMutation({
    mutationFn: async (values: any) => {
      const selectedModel = (models ?? []).find((model: any) => model.id === values.modelId);
      return (
        await api.post("/bookings", {
          customerId: values.customerId,
          modelId: values.modelId,
          color: getModelVariantName(selectedModel) || "STANDARD",
          bookingType: values.bookingType,
          totalAmount: Number(values.totalAmount),
          advanceAmount: Number(values.advanceAmount ?? 0),
          expectedDeliveryFrom: values.expectedDeliveryFrom || undefined,
          expectedDeliveryTo: values.expectedDeliveryTo || undefined,
        })
      ).data;
    },
    onSuccess: async (created: any) => {
      message.success("Booking created");
      form.resetFields();
      localStorage.removeItem(draftKey);
      if (created?.id) {
        openPrintDialog({
          title: created?.bookingNumber ? `Booking ${created.bookingNumber}` : "Booking print",
          subtitle: created?.customer?.name ? `Customer: ${created.customer.name}` : "Booking receipt",
          note: "Use this booking receipt for the initial booking record.",
          options: [
            buildEntityPrintOption({
              key: "booking-a5",
              label: "Booking Receipt",
              description: "A5 booking receipt for the customer copy.",
              entity: "booking",
              id: created.id,
              fallbackMessage: "Failed to print booking receipt",
            }),
          ],
        });
      }
      await refetch();
    },
  });

  const submitBooking = (values: any) => {
    const expectedFrom = String(values.expectedDeliveryFrom ?? "").trim();
    const expectedTo = String(values.expectedDeliveryTo ?? "").trim();
    if (expectedFrom && expectedTo && new Date(expectedFrom) > new Date(expectedTo)) {
      message.error("Expected delivery FROM cannot be after TO");
      return;
    }
    create.mutate(values);
  };

  return (
    <>
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <Card title="Booking Form">
            <Form form={form} layout="vertical" onValuesChange={(_, all) => localStorage.setItem(draftKey, JSON.stringify(all))} onFinish={submitBooking}>
              <Form.Item label="Customer" required>
                <Space.Compact style={{ width: "100%" }}>
                  <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                    <Select
                      style={{ width: "100%" }}
                      options={customerOptions(customers ?? [])}
                      showSearch
                      placeholder="Search by name, CNIC, contact"
                      onSearch={(v) => setCustomerSearch(v)}
                      optionFilterProp="label"
                    />
                  </Form.Item>
                  <QuickAddCustomerButton onCreated={() => refetchCustomers()} />
                </Space.Compact>
              </Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="modelGroupKey" label="Model" rules={[{ required: true, message: "Please select model" }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Select model"
                      options={buildModelGroupOptions(modelGroups)}
                    />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="modelId" label="Variant" rules={[{ required: true, message: "Please select variant" }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder={selectedBookingModelGroup ? "Select variant" : "Select model first"}
                      disabled={!selectedBookingModelGroup}
                      options={bookingVariantOptions}
                    />
                  </Form.Item>
                </Col>
              </Row>
              <Form.Item name="bookingType" label="Type" initialValue="PARTIAL" rules={[{ required: true }]}><Select options={[{ value: "FULL" }, { value: "PARTIAL" }, { value: "CREDIT" }]} /></Form.Item>
              <Form.Item name="totalAmount" label="Total Amount" rules={[{ required: true }]}><InputNumber style={{ width: "100%" }} /></Form.Item>
              <Form.Item name="advanceAmount" label="Advance" initialValue={0}><InputNumber style={{ width: "100%" }} /></Form.Item>
              <Row gutter={12}>
                <Col span={12}>
                  <Form.Item name="expectedDeliveryFrom" label="Expected Delivery From">
                    <Input type="date" />
                  </Form.Item>
                </Col>
                <Col span={12}>
                  <Form.Item name="expectedDeliveryTo" label="Expected Delivery To">
                    <Input type="date" />
                  </Form.Item>
                </Col>
              </Row>
              <Button type="primary" htmlType="submit" loading={create.isPending} block>Create Booking</Button>
            </Form>
          </Card>
        </Col>
        <Col xs={24} xl={15}>
          <Card title="Bookings" extra={<Badge count={data?.length ?? 0} />}>
            <Table rowKey="id" dataSource={data ?? []} pagination={{ pageSize: 8 }} columns={[
              { title: "Booking#", dataIndex: "bookingNumber" },
              { title: "Customer", render: (_: any, r: any) => r.customer.name },
              { title: "Model", render: (_: any, r: any) => getItemModelName(r.items?.[0]) || "-" },
              { title: "Type", dataIndex: "bookingType", render: (v: string) => <Tag>{v}</Tag> },
              { title: "Expected Delivery", render: (_: any, r: any) => r.expectedDeliveryFrom || r.expectedDeliveryTo || r.expectedDeliveryDate ? [r.expectedDeliveryFrom, r.expectedDeliveryTo ?? r.expectedDeliveryDate].filter(Boolean).join(" TO ") : "-" },
              { title: "Total", dataIndex: "totalAmount" },
              { title: "Remaining", dataIndex: "remainingAmount" },
              {
                title: "Action",
                render: (_: any, r: any) => (
                  <Button
                    onClick={() =>
                      openPrintDialog({
                        title: r.bookingNumber ? `Booking ${r.bookingNumber}` : "Booking print",
                        subtitle: r.customer?.name ? `Customer: ${r.customer.name}` : "Booking receipt",
                        note: "Use this booking receipt for the booking record.",
                        options: [
                          buildEntityPrintOption({
                            key: "booking-a5",
                            label: "Booking Receipt",
                            description: "A5 booking receipt for the customer copy.",
                            entity: "booking",
                            id: r.id,
                            fallbackMessage: "Failed to print booking receipt",
                          }),
                        ],
                      })
                    }
                  >
                    Prints
                  </Button>
                ),
              },
            ]} />
          </Card>
        </Col>
      </Row>
      {printDialogNode}
    </>
  );
}

function PosSales({ user }: { user: any }) {
  const [activePosTab, setActivePosTab] = useState("direct-cash-sale");
  const [customerSearch, setCustomerSearch] = useState("");
  const [directSaleForm] = Form.useForm();
  const [convertForm] = Form.useForm();
  const [secondHandSaleForm] = Form.useForm();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const { data: bookings, refetch } = useQuery({ queryKey: ["bookings-pos"], queryFn: async () => (await api.get("/bookings")).data });
  const { data: units } = useQuery({ queryKey: ["stock-units"], queryFn: async () => (await api.get("/inventory/units?status=IN_STOCK")).data });
  const { data: secondHandVehicles } = useQuery({ queryKey: ["second-hand-vehicles", true], queryFn: async () => (await api.get("/second-hand/vehicles?availableOnly=true")).data });
  const { data: models } = useModels();
  const canUseSalesCashDrawer = userCanControlSalesCashDrawer(user);
  const modelGroups = useMemo(() => buildModelCatalogGroups(models ?? []), [models]);
  const openSalePrints = (sale: any) => {
    if (!sale?.id) return;
    openPrintDialog({
      title: sale.invoiceNumber ? `Invoice ${sale.invoiceNumber}` : "Sale documents",
      subtitle: sale.customer?.name ? `Customer: ${sale.customer.name}` : "Choose which sale document to print.",
      note: "Choose the required sale document. You can print multiple formats from the same sale without leaving this screen.",
      options: buildSalePrintOptions(sale.id),
    });
  };
  const convert = useMutation({
    mutationFn: async (payload: any) => (await api.post(`/bookings/${payload.bookingId}/convert-sale`, payload)).data,
    onSuccess: async (sale: any) => {
      message.success("Converted to sale");
      convertForm.resetFields(["unitId", "discount", "dueDate"]);
      openSalePrints(sale);
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to convert booking"));
    },
  });
  const directCashSale = useMutation({
    mutationFn: async (payload: any) => (await api.post("/sales/direct", payload)).data,
    onSuccess: async (res: any) => {
      const invoiceNo = res?.sale?.invoiceNumber;
      const isCreditSale = Number(res?.sale?.remainingAmount ?? 0) > 0;
      message.success(invoiceNo ? `${isCreditSale ? "Credit sale" : "Sale"} created: ${invoiceNo}` : isCreditSale ? "Credit sale created" : "Sale created");
      directSaleForm.resetFields();
      directSaleForm.setFieldsValue({
        discount: 0,
        method: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER",
      });
      openSalePrints(res?.sale);
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to create cash sale"));
    },
  });

  const { data: customers, refetch: refetchCustomers } = useCustomers(customerSearch);
  const customerList = customers ?? [];
  const selectedDirectModelGroupKey = Form.useWatch("modelGroupKey", directSaleForm);
  const selectedDirectCustomerId = Form.useWatch("customerId", directSaleForm);
  const selectedDirectModelId = Form.useWatch('modelId', directSaleForm);
  const selectedDirectUnitId = Form.useWatch('unitId', directSaleForm);
  const directPaidAmount = Number(Form.useWatch("paidAmount", directSaleForm) ?? 0);
  const selectedDirectModelGroup = useMemo(
    () => modelGroups.find((group) => group.key === selectedDirectModelGroupKey) ?? null,
    [modelGroups, selectedDirectModelGroupKey],
  );
  const selectedDirectCustomer = useMemo(
    () => customerList.find((customer: any) => customer.id === selectedDirectCustomerId) ?? null,
    [customerList, selectedDirectCustomerId],
  );
  const directVariantOptions = useMemo(
    () => buildModelVariantOptions(selectedDirectModelGroup),
    [selectedDirectModelGroup],
  );
  const selectedDirectModel = useMemo(
    () => (models ?? []).find((m: any) => m.id === selectedDirectModelId),
    [models, selectedDirectModelId],
  );
  const directUnitsForModel = useMemo(
    () =>
      (units ?? []).filter((u: any) => {
        const unitModelId = u.modelId ?? u.model?.id;
        return Boolean(selectedDirectModelId) && unitModelId === selectedDirectModelId && String(u.status ?? '').toUpperCase() === 'IN_STOCK';
      }),
    [units, selectedDirectModelId],
  );
  const selectedDirectUnit = useMemo(
    () => directUnitsForModel.find((u: any) => u.id === selectedDirectUnitId),
    [directUnitsForModel, selectedDirectUnitId],
  );
  const selectedConvertBookingId = Form.useWatch("bookingId", convertForm);
  const selectedConvertUnitId = Form.useWatch("unitId", convertForm);
  const selectedSecondHandVehicleId = Form.useWatch("vehicleId", secondHandSaleForm);
  const selectedBooking = useMemo(() => (bookings ?? []).find((b: any) => b.id === selectedConvertBookingId), [bookings, selectedConvertBookingId]);
  const selectedBookingModelId = selectedBooking?.items?.[0]?.modelId;
  const convertUnitsForBooking = useMemo(() => (units ?? []).filter((u: any) => { const unitModelId = u.modelId ?? u.model?.id; return Boolean(selectedBookingModelId) && unitModelId === selectedBookingModelId && String(u.status ?? "").toUpperCase() === "IN_STOCK"; }), [selectedBookingModelId, units]);
  const selectedSecondHandVehicle = useMemo(() => (secondHandVehicles ?? []).find((v: any) => v.id === selectedSecondHandVehicleId), [secondHandVehicles, selectedSecondHandVehicleId]);

  useEffect(() => {
    if (!selectedDirectModelId) return;
    const selectedModel = (models ?? []).find((model: any) => model.id === selectedDirectModelId);
    if (!selectedModel) return;
    const groupKey = getModelBaseName(selectedModel).toUpperCase();
    if (directSaleForm.getFieldValue("modelGroupKey") !== groupKey) {
      directSaleForm.setFieldValue("modelGroupKey", groupKey);
    }
  }, [directSaleForm, models, selectedDirectModelId]);

  useEffect(() => {
    if (!selectedDirectModelGroup) return;
    const variantIds = selectedDirectModelGroup.variants.map((model: any) => model.id);
    if (selectedDirectModelId && variantIds.includes(selectedDirectModelId)) return;
    directSaleForm.setFieldsValue({
      modelId: selectedDirectModelGroup.variants.length === 1 ? selectedDirectModelGroup.variants[0].id : undefined,
      unitId: undefined,
      color: undefined,
    });
  }, [directSaleForm, selectedDirectModelGroup, selectedDirectModelId]);

  useEffect(() => {
    if (!selectedDirectModelId) {
      directSaleForm.setFieldValue("totalAmount", undefined);
      return;
    }
    directSaleForm.setFieldValue("totalAmount", Number(selectedDirectModel?.salePrice ?? 0));
  }, [directSaleForm, selectedDirectModel?.salePrice, selectedDirectModelId]);

  useEffect(() => {
    if (!selectedDirectUnitId) return;
    const selectedUnitStillValid = directUnitsForModel.some((u: any) => u.id === selectedDirectUnitId);
    if (!selectedUnitStillValid) {
      directSaleForm.setFieldsValue({ unitId: undefined, color: undefined });
    }
  }, [directSaleForm, directUnitsForModel, selectedDirectUnitId]);

  useEffect(() => {
    if (!selectedDirectUnitId) {
      directSaleForm.setFieldValue('color', undefined);
      return;
    }
    directSaleForm.setFieldValue('color', selectedDirectUnit?.color ?? undefined);
  }, [directSaleForm, selectedDirectUnit?.color, selectedDirectUnitId]);

  useEffect(() => {
    if (!selectedConvertUnitId) return;
    const selectedUnitStillValid = convertUnitsForBooking.some((u: any) => u.id === selectedConvertUnitId);
    if (!selectedUnitStillValid) convertForm.setFieldValue("unitId", undefined);
  }, [convertForm, convertUnitsForBooking, selectedConvertUnitId]);

  useEffect(() => {
    if (!selectedSecondHandVehicle) return;
    const current = secondHandSaleForm.getFieldValue("saleAmount");
    if (current === undefined || current === null || Number(current) <= 0) secondHandSaleForm.setFieldValue("saleAmount", Number(selectedSecondHandVehicle.suggestedSaleAmount ?? 0));
  }, [secondHandSaleForm, selectedSecondHandVehicle]);
  const directTotal = Number(Form.useWatch("totalAmount", directSaleForm) ?? 0);
  const directDiscount = Number(Form.useWatch("discount", directSaleForm) ?? 0);
  const netPayable = Math.max(directTotal - directDiscount, 0);
  const directRemaining = Math.max(netPayable - directPaidAmount, 0);
  const directIsCreditSale = directRemaining > 0;
  const selectedCustomerReferenceSummary = getCustomerReferenceSummary(selectedDirectCustomer);

  useEffect(() => {
    if (!selectedDirectCustomer) {
      directSaleForm.setFieldsValue({
        referenceName: "",
        referenceContactNumber: "",
        referenceNotes: "",
      });
      return;
    }
    directSaleForm.setFieldsValue({
      referenceName: selectedDirectCustomer.referenceName ?? "",
      referenceContactNumber: selectedDirectCustomer.referenceContactNumber ?? "",
      referenceNotes: selectedDirectCustomer.referenceNotes ?? "",
    });
  }, [directSaleForm, selectedDirectCustomer]);

  const secondHandPurchase = useMutation({ mutationFn: async (values: any) => api.post("/second-hand/purchases", values), onSuccess: () => message.success("Second hand purchase created") });
  const secondHandSale = useMutation({ mutationFn: async (values: any) => api.post("/second-hand/sales", values), onSuccess: () => { message.success("Second hand sale created"); secondHandSaleForm.resetFields(["vehicleId", "saleAmount", "paidAmount"]); } });

  const posSections: SectionSwitcherItem[] = [
    {
      key: "direct-cash-sale",
      title: "Direct Sale",
      subtitle: "Walk-in cash or credit sale",
      icon: <DollarOutlined />,
      content: (
          <Card>
            <Form
              form={directSaleForm}
              layout="vertical"
              initialValues={{ discount: 0, method: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER" }}
              onFinish={(v: any) =>
                directCashSale.mutate({
                  ...v,
                  totalAmount: Number(v.totalAmount),
                  discount: Number(v.discount || 0),
                  paidAmount:
                    v.paidAmount === undefined || v.paidAmount === null || v.paidAmount === ""
                      ? Math.max(Number(v.totalAmount || 0) - Number(v.discount || 0), 0)
                      : Number(v.paidAmount),
                  method: v.method || (canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER"),
                })
              }
            >
              <Row gutter={12}>
                <Col span={10}>
                  <Form.Item label="Customer" required>
                    <Space.Compact style={{ width: "100%" }}>
                      <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                        <Select
                          style={{ width: "100%" }}
                          showSearch
                          optionFilterProp="label"
                          onSearch={(v) => setCustomerSearch(v)}
                          placeholder="Search Customer"
                          options={customerOptions(customerList)}
                        />
                      </Form.Item>
                      <QuickAddCustomerButton onCreated={() => refetchCustomers()} />
                    </Space.Compact>
                  </Form.Item>
                </Col>
                <Col span={5}>
                  <Form.Item name="modelGroupKey" label="Model" rules={[{ required: true, message: "Please select model" }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Select model"
                      options={buildModelGroupOptions(modelGroups)}
                    />
                  </Form.Item>
                </Col>
                <Col span={4}>
                  <Form.Item name="modelId" label="Variant" rules={[{ required: true, message: "Please select variant" }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder={selectedDirectModelGroup ? "Select variant" : "Select model first"}
                      disabled={!selectedDirectModelGroup}
                      options={directVariantOptions}
                    />
                  </Form.Item>
                </Col>
                <Col span={5}><Form.Item name="unitId" label="Unit" rules={[{ required: true, message: "Unit is compulsory" }]}><Select options={directUnitsForModel.map((u: any) => ({ label: `${u.engineNumber} / ${u.chassisNumber}`, value: u.id }))} /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={8}><Form.Item name="color" label="Color" rules={[{ required: true }]}><Input readOnly /></Form.Item></Col>
                <Col span={8}><Form.Item name="totalAmount" label="Sale Amount" rules={[{ required: true }]}><InputNumber style={{ width: "100%" }} /></Form.Item></Col>
                <Col span={8}><Form.Item name="discount" label="Discount" initialValue={0}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={8}><Form.Item label="Net Payable"><InputNumber value={netPayable} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
                <Col span={8}><Form.Item name="paidAmount" label="Paid Amount" rules={[{ required: true, message: "Paid Amount is required" }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
                <Col span={8}><Form.Item label="Credit Balance"><InputNumber value={directRemaining} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
              </Row>
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="method" label="Received Method">
                    <Select
                      options={DIRECT_SALE_METHOD_OPTIONS.map((option) => ({
                        ...option,
                        disabled: option.value === "CASH" && !canUseSalesCashDrawer,
                      }))}
                    />
                  </Form.Item>
                </Col>
              </Row>
              {selectedDirectCustomer ? (
                <Alert
                  style={{ marginBottom: 16 }}
                  type={selectedCustomerReferenceSummary ? "success" : directIsCreditSale ? "warning" : "info"}
                  showIcon
                  message={selectedCustomerReferenceSummary ? "Saved customer reference found" : directIsCreditSale ? "Credit sale needs reference" : "Fully paid sale"}
                  description={
                    selectedCustomerReferenceSummary
                      ? selectedCustomerReferenceSummary
                      : directIsCreditSale
                        ? "Enter reference details below if this customer does not already have a saved credit reference."
                        : "Reference details stay optional when no credit balance remains."
                  }
                />
              ) : null}
              <Card size="small" title="Reference For Credit" style={{ marginBottom: 16 }}>
                <Row gutter={12}>
                  <Col span={8}>
                    <Form.Item
                      name="referenceName"
                      label="Reference Name"
                    >
                      <Input placeholder="Reference person name" />
                    </Form.Item>
                  </Col>
                  <Col span={8}>
                    <Form.Item
                      name="referenceContactNumber"
                      label="Reference Contact Number"
                      rules={[
                        { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" },
                      ]}
                    >
                      <Input maxLength={12} placeholder="0300-1234567" onChange={(e) => directSaleForm.setFieldValue("referenceContactNumber", formatContactInput(e.target.value))} />
                    </Form.Item>
                  </Col>
                  <Col span={8}>
                    <Form.Item name="referenceNotes" label="Reference Notes">
                      <Input placeholder="Optional remarks for credit" />
                    </Form.Item>
                  </Col>
                </Row>
              </Card>
              <Button type="primary" htmlType="submit" loading={directCashSale.isPending}>{directIsCreditSale ? "Create Credit Sale" : "Create Sale"}</Button>
            </Form>
          </Card>
      ),
    },
    {
      key: "new-bike-sale",
      title: "Booked Sale",
      subtitle: "Convert booking into invoice",
      icon: <FileDoneOutlined />,
      content: (
          <Card>
            <Form form={convertForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => convert.mutate(v)}>
              <Form.Item name="bookingId" label="Booking" rules={[{ required: true }]}>
                <Select
                  style={{ width: 340 }}
                  placeholder="Booking"
                  options={(bookings ?? [])
                    .filter((b: any) => !b.convertedToSaleId)
                    .map((b: any) => ({
                      label: `${b.bookingNumber} - ${b.customer.name} - ${getItemModelName(b.items?.[0]) || "Model pending"}`,
                      value: b.id,
                    }))}
                />
              </Form.Item>
              <Form.Item name="unitId" label="Assign Unit" rules={[{ required: true, message: "Unit is compulsory" }]}>
                <Select
                  style={{ width: 260 }}
                  placeholder="Assign unit"
                  options={convertUnitsForBooking.map((u: any) => ({ label: `${u.engineNumber} / ${u.chassisNumber}`, value: u.id }))}
                />
              </Form.Item>
              <Form.Item name="discount" label="Discount">
                <InputNumber placeholder="Discount" />
              </Form.Item>
              <Form.Item className="stacked-inline-action">
                <Button type="primary" htmlType="submit" loading={convert.isPending}>
                  Convert to Sale
                </Button>
              </Form.Item>
            </Form>
          </Card>
      ),
    },
    {
      key: "sales-registration-desk",
      title: "Registration Desk",
      subtitle: "Legal registration data and prints",
      icon: <SafetyCertificateOutlined />,
      content: <SalesRegistrationDesk />,
    },
    ...(userCanRequestSalesReturn(user)
      ? [
          {
            key: "sales-returns-desk",
            title: "Sales Returns",
            subtitle: "Request, approve, and settle returns",
            icon: <WalletOutlined />,
            content: <SalesReturnsDesk user={user} />,
          },
        ]
      : []),
    {
      key: "secondhand-buy",
      title: "Used Purchase",
      subtitle: "Buy second-hand inventory",
      icon: <ShopOutlined />,
      content: (
          <Card>
            <Form layout="vertical" onFinish={(v: any) => secondHandPurchase.mutate({ ...v, purchasePrice: Number(v.purchasePrice), vehicle: { ...v, year: Number(v.year) }, expenses: [{ category: "repair", amount: Number(v.expenseRepair || 0) }, { category: "other", amount: Number(v.expenseOther || 0) }].filter((x) => x.amount > 0) })}>
              <Row gutter={12}><Col span={8}><Form.Item label="Seller" required><Space.Compact style={{ width: "100%" }}><Form.Item name="sellerId" rules={[{ required: true, message: "Please select seller" }]} noStyle><Select style={{ width: "100%" }} showSearch optionFilterProp="label" onSearch={(v) => setCustomerSearch(v)} options={customerOptions(customers ?? [])} /></Form.Item><QuickAddCustomerButton onCreated={() => refetchCustomers()} /></Space.Compact></Form.Item></Col><Col span={8}><Form.Item name="model" label="Model" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={8}><Form.Item name="year" label="Year" rules={[{ required: true }]}><InputNumber style={{ width: "100%" }} /></Form.Item></Col></Row>
              <Row gutter={12}><Col span={8}><Form.Item name="engineNumber" label="Engine" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={8}><Form.Item name="chassisNumber" label="Chassis" rules={[{ required: true }]}><Input /></Form.Item></Col><Col span={8}><Form.Item name="color" label="Color" rules={[{ required: true }]}><Input /></Form.Item></Col></Row>
              <Row gutter={12}><Col span={8}><Form.Item name="purchasePrice" label="Purchase Price" rules={[{ required: true }]}><InputNumber style={{ width: "100%" }} /></Form.Item></Col><Col span={8}><Form.Item name="expenseRepair" label="Repair Expense"><InputNumber style={{ width: "100%" }} /></Form.Item></Col><Col span={8}><Form.Item name="expenseOther" label="Other Expense"><InputNumber style={{ width: "100%" }} /></Form.Item></Col></Row>
              <Button type="primary" htmlType="submit" loading={secondHandPurchase.isPending}>Save Purchase</Button>
            </Form>
          </Card>
      ),
    },
    {
      key: "secondhand-sell",
      title: "Used Sale",
      subtitle: "Sell second-hand inventory",
      icon: <CarOutlined />,
      content: (
          <Card>
            <Form form={secondHandSaleForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => secondHandSale.mutate({ ...v, saleAmount: Number(v.saleAmount), paidAmount: Number(v.paidAmount || 0) })}>
              <Form.Item label="Customer" required>
                <Space.Compact>
                  <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                    <Select style={{ width: 260 }} showSearch optionFilterProp="label" onSearch={(v) => setCustomerSearch(v)} placeholder="Search Customer" options={customerOptions(customers ?? [])} />
                  </Form.Item>
                  <QuickAddCustomerButton onCreated={() => refetchCustomers()} />
                </Space.Compact>
              </Form.Item>
              <Form.Item name="vehicleId" label="Vehicle" rules={[{ required: true, message: "Please select vehicle" }]}>
                <Select style={{ width: 360 }} showSearch optionFilterProp="label" placeholder="Select available vehicle" options={(secondHandVehicles ?? []).map((v: any) => ({ value: v.id, label: `${v.model} | ${v.engineNumber} | ${v.chassisNumber} | Cost PKR ${Number(v.purchase?.totalCost ?? 0).toLocaleString()}` }))} />
              </Form.Item>
              <Form.Item name="saleAmount" label="Sale Amount" rules={[{ required: true }]}>
                <InputNumber placeholder="Sale Amount" />
              </Form.Item>
              <Form.Item name="paidAmount" label="Paid Amount">
                <InputNumber placeholder="Paid" />
              </Form.Item>
              <Form.Item className="stacked-inline-action">
                <Button type="primary" htmlType="submit">Save Sale</Button>
              </Form.Item>
            </Form>
          </Card>
      ),
    },
  ];
  const activePosSection = posSections.find((item) => item.key === activePosTab) ?? posSections[0];

  useEffect(() => {
    if (!posSections.some((item) => item.key === activePosTab)) {
      setActivePosTab(String(posSections[0]?.key ?? "direct-cash-sale"));
    }
  }, [activePosTab, posSections]);

  return (
    <>
      <WorkspaceHero
        eyebrow="SHOWROOM SALES"
        title="Sales Workbench"
        description="Handle walk-in sales, booking conversion, registration paperwork, returns, and second-hand flow from one clean desk."
        stats={["Fast invoice search", "Credit guarded by reference", "Legal prints from registration desk"]}
      />
      <SectionSwitcher items={posSections} activeKey={activePosSection?.key ?? "direct-cash-sale"} onChange={setActivePosTab} />
      <div className="section-switcher-panel">{activePosSection?.content}</div>
      {printDialogNode}
    </>
  );
}

function SalesRegistrationDesk() {
  const [registrationForm] = Form.useForm();
  const [searchDraft, setSearchDraft] = useState({
    invoiceNumber: "",
    contactNumber: "",
    engineNumber: "",
    chassisNumber: "",
  });
  const [searchFilters, setSearchFilters] = useState({
    invoiceNumber: "",
    contactNumber: "",
    engineNumber: "",
    chassisNumber: "",
    showAll: false,
  });
  const [selectedSaleId, setSelectedSaleId] = useState<string>("");
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const hasSearchFilters = searchFilters.showAll || Object.entries(searchFilters).some(([key, value]) => key !== "showAll" && String(value ?? "").trim().length > 0);

  const saleSearch = useQuery({
    queryKey: ["sales-registration-desk-search", searchFilters],
    enabled: hasSearchFilters,
    queryFn: async () => (await api.get("/sales/desk-search", { params: searchFilters })).data,
  });

  const selectedSaleDetail = useQuery({
    queryKey: ["sales-registration-desk-detail", selectedSaleId],
    enabled: !!selectedSaleId,
    queryFn: async () => (await api.get(`/sales/${selectedSaleId}/registration-info`)).data,
  });

  useEffect(() => {
    const rows = saleSearch.data?.rows ?? [];
    if (rows.length === 0) {
      setSelectedSaleId("");
      return;
    }
    if (!selectedSaleId || !rows.some((row: any) => row.id === selectedSaleId)) {
      setSelectedSaleId(rows[0].id);
    }
  }, [saleSearch.data, selectedSaleId]);

  useEffect(() => {
    if (selectedSaleDetail.data?.registrationInfo) {
      registrationForm.setFieldsValue(selectedSaleDetail.data.registrationInfo);
    } else {
      registrationForm.resetFields();
    }
  }, [registrationForm, selectedSaleDetail.data]);

  const saveRegistrationInfo = useMutation({
    mutationFn: async (values: any) => (await api.patch(`/sales/${selectedSaleId}/registration-info`, values)).data,
    onSuccess: async () => {
      message.success("Registration info updated");
      await selectedSaleDetail.refetch();
      await saleSearch.refetch();
    },
    onError: (error: any, values: any) => {
      if (error?.response?.status === 409 && error?.response?.data?.requiresCreditConfirmation && !values?.confirmCreditRegistration) {
        const outstandingLabel = formatAmount(Number(error?.response?.data?.creditOutstandingAmount ?? 0));
        Modal.confirm({
          title: "Customer Has Credit Balance",
          content: `This customer still has PKR ${outstandingLabel} pending on non-installment credit invoices. Do you still want to save registration info?`,
          okText: "Confirm Save",
          onOk: () => saveRegistrationInfo.mutate({ ...values, confirmCreditRegistration: true }),
        });
        return;
      }
      if (applyApiFieldErrors(registrationForm, error)) {
        message.error("FIX THE HIGHLIGHTED REGISTRATION FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to update registration info"));
    },
  });

  const resetRegistrationInfo = useMutation({
    mutationFn: async () => (await api.delete(`/sales/${selectedSaleId}/registration-info`)).data,
    onSuccess: async () => {
      message.success("Registration info cleared");
      await selectedSaleDetail.refetch();
      await saleSearch.refetch();
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to clear registration info"));
    },
  });

  const runSearch = (patch: Partial<typeof searchFilters> = {}) => {
    setSearchFilters({
      invoiceNumber: String(patch.invoiceNumber ?? searchDraft.invoiceNumber).trim(),
      contactNumber: String(patch.contactNumber ?? searchDraft.contactNumber).trim(),
      engineNumber: String(patch.engineNumber ?? searchDraft.engineNumber).trim(),
      chassisNumber: String(patch.chassisNumber ?? searchDraft.chassisNumber).trim(),
      showAll: Boolean(patch.showAll ?? false),
    });
  };

  const openSaleDeskPrint = (format: "invoice" | "reg-letter" | "form-f" | "letter-invoice", label: string, description: string) => {
    if (!selectedSaleId || !selectedSaleDetail.data) {
      message.error("Select sale first");
      return;
    }
    openPrintDialog({
      title: selectedSaleDetail.data.invoiceNumber ? `Invoice ${selectedSaleDetail.data.invoiceNumber}` : label,
      subtitle: selectedSaleDetail.data.bookingInfo?.customerName ? `Customer: ${selectedSaleDetail.data.bookingInfo.customerName}` : "Sale print",
      note:
        format === "invoice"
          ? "Sale receipt and normal invoice use sold customer data."
          : "Registration prints use the separate registration info saved for this sale.",
      options: [
        buildEntityPrintOption({
          key: `sale-desk-${format}`,
          label,
          description,
          entity: "sale",
          id: selectedSaleId,
          format,
          fallbackMessage: `Failed to print ${label.toLowerCase()}`,
        }),
      ],
    });
  };

  const deskRows = saleSearch.data?.rows ?? [];
  const detail = selectedSaleDetail.data;
  const registrationInfoSaved = Boolean(detail?.registrationInfo?.isSaved);
  const copyBookingInfoToRegistration = () => {
    if (!detail?.bookingInfo) return;
    registrationForm.setFieldsValue({
      registrationDate: "",
      customerName: detail.bookingInfo.customerName ?? "",
      relationType: detail.bookingInfo.relationType ?? "S/O",
      fatherName: detail.bookingInfo.fatherName ?? "",
      contactNumber: detail.bookingInfo.contactNumber ?? "",
      cnic: detail.bookingInfo.cnic ?? "",
      postalAddress: detail.bookingInfo.address ?? "",
      permanentAddress: detail.bookingInfo.address ?? "",
      receivedBy: "",
      remarks: "",
    });
  };

  return (
    <>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card title="Find Sale">
          <Row gutter={[12, 12]} align="bottom">
            <Col xs={24} md={8}>
              <Text strong>Find by Invoice No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input
                  value={searchDraft.invoiceNumber}
                  onChange={(e) => setSearchDraft((current) => ({ ...current, invoiceNumber: e.target.value }))}
                  placeholder="Invoice No."
                />
                <Button onClick={() => runSearch({ invoiceNumber: searchDraft.invoiceNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24} md={8}>
              <Text strong>Find by Cell No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input
                  value={searchDraft.contactNumber}
                  onChange={(e) => setSearchDraft((current) => ({ ...current, contactNumber: formatContactInput(e.target.value) }))}
                  placeholder="0300-1234567"
                />
                <Button onClick={() => runSearch({ contactNumber: searchDraft.contactNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24} md={8}>
              <Text strong>Find by Engine & Chassis No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input
                  value={searchDraft.engineNumber}
                  onChange={(e) => setSearchDraft((current) => ({ ...current, engineNumber: e.target.value }))}
                  placeholder="Engine No."
                />
                <Input
                  value={searchDraft.chassisNumber}
                  onChange={(e) => setSearchDraft((current) => ({ ...current, chassisNumber: e.target.value }))}
                  placeholder="Chassis No."
                />
                <Button onClick={() => runSearch({ engineNumber: searchDraft.engineNumber, chassisNumber: searchDraft.chassisNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24}>
              <Space>
                <Button onClick={() => runSearch({ showAll: true, invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "" })}>Show All</Button>
                <Button
                  onClick={() => {
                    setSearchDraft({ invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "" });
                    setSearchFilters({ invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "", showAll: false });
                    setSelectedSaleId("");
                  }}
                >
                  Clear
                </Button>
              </Space>
            </Col>
          </Row>
          <Table
            style={{ marginTop: 16 }}
            size="small"
            rowKey="id"
            loading={saleSearch.isFetching}
            pagination={{ pageSize: 8 }}
            dataSource={deskRows}
            rowClassName={(record: any) => (record.id === selectedSaleId ? "installment-selected-row" : "")}
            onRow={(record: any) => ({
              onClick: () => setSelectedSaleId(record.id),
            })}
            columns={[
              { title: "Invoice", dataIndex: "invoiceNumber", width: 150 },
              { title: "Date", dataIndex: "saleDate", width: 120 },
              { title: "Registration Date", dataIndex: "registrationDate", width: 140, render: (value: string) => value || "-" },
              { title: "Customer", dataIndex: "customerName" },
              { title: "Model", dataIndex: "modelName" },
              { title: "Engine", dataIndex: "engineNumber" },
              { title: "Chassis", dataIndex: "chassisNumber" },
              { title: "Pending", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.remainingAmount ?? 0))}` },
            ]}
          />
        </Card>

        {detail ? (
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={8}>
              <Card title="Booking Info">
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Sale Inv. No.">{detail.invoiceNumber}</Descriptions.Item>
                  <Descriptions.Item label="Date">{detail.saleDate}</Descriptions.Item>
                  <Descriptions.Item label="Customer">{detail.bookingInfo?.customerName ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Relation">{detail.bookingInfo?.relationType ?? "-"} {detail.bookingInfo?.fatherName ?? ""}</Descriptions.Item>
                  <Descriptions.Item label="Cell No.">{detail.bookingInfo?.contactNumber ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="CNIC">{detail.bookingInfo?.cnic ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Address">{detail.bookingInfo?.address ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Reference">{getCustomerReferenceSummary(detail.bookingInfo) || "-"}</Descriptions.Item>
                  <Descriptions.Item label="Booking No.">{detail.bookingInfo?.bookingNumber || "-"}</Descriptions.Item>
                </Descriptions>
              </Card>
              <Card title="Price / Payment" style={{ marginTop: 16 }}>
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Value Excl. Tax">PKR {formatAmount(Number(detail.priceInfo?.exFactoryPrice ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Sales Tax">PKR {formatAmount(Number(detail.priceInfo?.salesTax ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Total">PKR {formatAmount(Number(detail.priceInfo?.total ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Payment Mode">{detail.paymentInfo?.method ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Received">PKR {formatAmount(Number(detail.paymentInfo?.received ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Pending">PKR {formatAmount(Number(detail.paymentInfo?.pending ?? 0))}</Descriptions.Item>
                </Descriptions>
              </Card>
            </Col>
            <Col xs={24} xl={8}>
              <Card title="Bike Info">
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Reg. Letter No.">{detail.bikeInfo?.regLetterNo ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Bike Name">{detail.bikeInfo?.bikeName ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Engine No.">{detail.bikeInfo?.engineNumber ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Chassis No.">{detail.bikeInfo?.chassisNumber ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Model">{detail.bikeInfo?.modelYear ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Colour">{detail.bikeInfo?.color ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Horse Power">{detail.bikeInfo?.horsePower ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Weight">{detail.bikeInfo?.weight ?? "-"}</Descriptions.Item>
                </Descriptions>
              </Card>
              <Card title="Prints" style={{ marginTop: 16 }}>
                <Space wrap>
                  <Button onClick={() => openSaleDeskPrint("invoice", "Sale Receipt", "Receipt-style sale invoice print.")}>Sale Receipt</Button>
                  <Button disabled={!registrationInfoSaved} onClick={() => openSaleDeskPrint("letter-invoice", "Registration Invoice", "Registration invoice / letter invoice print.")}>Registration Invoice</Button>
                  <Button disabled={!registrationInfoSaved} onClick={() => openSaleDeskPrint("reg-letter", "Registration Letter", "Registration letter print.")}>Reg. Letter</Button>
                  <Button disabled={!registrationInfoSaved} onClick={() => openSaleDeskPrint("form-f", "Form F", "Form F legal print.")}>Form F</Button>
                </Space>
                {!registrationInfoSaved ? (
                  <Alert
                    style={{ marginTop: 12 }}
                    type="warning"
                    showIcon
                    message="Registration documents stay locked until registration info is saved."
                  />
                ) : null}
              </Card>
            </Col>
            <Col xs={24} xl={8}>
              <Card
                title="Registration Info"
                extra={
                  <Space>
                    <Button size="small" onClick={copyBookingInfoToRegistration} disabled={!detail?.bookingInfo}>
                      Copy Booking Info
                    </Button>
                    <Button
                      size="small"
                      danger
                      disabled={!registrationInfoSaved}
                      loading={resetRegistrationInfo.isPending}
                      onClick={() =>
                        Modal.confirm({
                          title: "Clear Registration Info?",
                          content: "This will mark the registration side as not filled and lock the registration documents again.",
                          okText: "Clear",
                          okButtonProps: { danger: true },
                          onOk: () => resetRegistrationInfo.mutateAsync(),
                        })
                      }
                    >
                      Reset Saved
                    </Button>
                    <Button
                      size="small"
                      onClick={() =>
                        registrationForm.setFieldsValue({
                          registrationDate: "",
                          customerName: "",
                          relationType: "S/O",
                          fatherName: "",
                          contactNumber: "",
                          cnic: "",
                          postalAddress: "",
                          permanentAddress: "",
                          receivedBy: "",
                          remarks: "",
                        })
                      }
                    >
                      Clear
                    </Button>
                  </Space>
                }
              >
                <Form form={registrationForm} layout="vertical" onFinish={(values: any) => saveRegistrationInfo.mutate(values)}>
                  <Descriptions size="small" column={1} bordered style={{ marginBottom: 16 }}>
                    <Descriptions.Item label="Registration Info Created At">{detail.registrationInfo?.createdAt ? formatDateTime(detail.registrationInfo.createdAt) : "-"}</Descriptions.Item>
                    <Descriptions.Item label="Last Registration Save At">{detail.registrationInfo?.updatedAt ? formatDateTime(detail.registrationInfo.updatedAt) : "-"}</Descriptions.Item>
                  </Descriptions>
                  {Number(detail.creditSummary?.outstandingAmount ?? 0) > 0 ? (
                    <Alert
                      style={{ marginBottom: 16 }}
                      type="warning"
                      showIcon
                      message={`Customer has PKR ${formatAmount(Number(detail.creditSummary?.outstandingAmount ?? 0))} pending on ${Number(detail.creditSummary?.openInvoices ?? 0)} non-installment credit invoice(s).`}
                      description="Registration info can still be saved, but only after confirmation."
                    />
                  ) : null}
                  {!registrationInfoSaved ? (
                    <Alert
                      style={{ marginBottom: 16 }}
                      type="info"
                      showIcon
                      message="Registration info is blank until you fill and save it. Use Copy Booking Info if you want to start from sold customer data."
                    />
                  ) : null}
                  <Form.Item name="registrationDate" label="Registration Date" rules={[{ required: true, message: "Registration Date is required" }]}>
                    <Input type="date" />
                  </Form.Item>
                  <Form.Item name="customerName" label="Customer Name" rules={[{ required: true, message: "Customer Name is required" }, { min: 2, message: "Customer Name must be at least 2 characters" }]}>
                    <Input />
                  </Form.Item>
                  <Row gutter={12}>
                    <Col span={8}>
                      <Form.Item name="relationType" label="Relation" initialValue="S/O">
                        <Radio.Group optionType="button" buttonStyle="solid" options={CUSTOMER_RELATION_OPTIONS} style={{ width: "100%" }} />
                      </Form.Item>
                    </Col>
                    <Col span={16}>
                      <Form.Item name="fatherName" label="Father / Husband Name">
                        <Input />
                      </Form.Item>
                    </Col>
                  </Row>
                  <Form.Item name="contactNumber" label="Cell No." rules={[{ required: true, message: "Cell No. is required" }, { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}>
                    <Input maxLength={12} placeholder="0300-1234567" onChange={(e) => registrationForm.setFieldValue("contactNumber", formatContactInput(e.target.value))} />
                  </Form.Item>
                  <Form.Item name="cnic" label="CNIC" rules={[{ required: true, message: "CNIC is required" }, { pattern: /^\d{5}-\d{7}-\d$/, message: "Use format 00000-0000000-0" }]}>
                    <Input maxLength={15} placeholder="00000-0000000-0" onChange={(e) => registrationForm.setFieldValue("cnic", formatCnicInput(e.target.value))} />
                  </Form.Item>
                  <Form.Item name="postalAddress" label="Postal Address" rules={[{ required: true, message: "Postal Address is required" }, { min: 5, message: "Postal Address must be at least 5 characters" }]}>
                    <Input.TextArea rows={2} />
                  </Form.Item>
                  <Form.Item name="permanentAddress" label="Permanent Address">
                    <Input.TextArea rows={2} />
                  </Form.Item>
                  <Form.Item name="receivedBy" label="Received By">
                    <Input />
                  </Form.Item>
                  <Form.Item name="remarks" label="Remarks">
                    <Input.TextArea rows={3} />
                  </Form.Item>
                  <Button type="primary" htmlType="submit" loading={saveRegistrationInfo.isPending}>
                    Save Registration Info
                  </Button>
                </Form>
              </Card>
            </Col>
          </Row>
        ) : hasSearchFilters ? (
          <Card>
            <Text type="secondary">{saleSearch.isFetching ? "Searching sales..." : "No sale selected."}</Text>
          </Card>
        ) : null}
      </Space>
      {printDialogNode}
    </>
  );
}

function SalesReturnsDesk({ user }: { user: any }) {
  const [requestForm] = Form.useForm();
  const [approveForm] = Form.useForm();
  const [rejectForm] = Form.useForm();
  const [completeForm] = Form.useForm();
  const [searchDraft, setSearchDraft] = useState({
    invoiceNumber: "",
    contactNumber: "",
    engineNumber: "",
    chassisNumber: "",
  });
  const [searchFilters, setSearchFilters] = useState({
    invoiceNumber: "",
    contactNumber: "",
    engineNumber: "",
    chassisNumber: "",
    showAll: false,
  });
  const [returnsSearch, setReturnsSearch] = useState("");
  const [returnsStatus, setReturnsStatus] = useState<string>("");
  const [selectedSaleId, setSelectedSaleId] = useState<string>("");
  const [approveTarget, setApproveTarget] = useState<any | null>(null);
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [completeTarget, setCompleteTarget] = useState<any | null>(null);
  const canApprove = userCanApproveSalesReturn(user);
  const canRequest = userCanRequestSalesReturn(user);
  const hasSearchFilters = searchFilters.showAll || Object.entries(searchFilters).some(([key, value]) => key !== "showAll" && String(value ?? "").trim().length > 0);

  const saleSearch = useQuery({
    queryKey: ["sales-returns-desk-search", searchFilters],
    enabled: canRequest && hasSearchFilters,
    queryFn: async () => (await api.get("/sales/desk-search", { params: searchFilters })).data,
  });

  const selectedSaleDetail = useQuery({
    queryKey: ["sales-returns-desk-detail", selectedSaleId],
    enabled: !!selectedSaleId && canRequest,
    queryFn: async () => (await api.get(`/sales/${selectedSaleId}/registration-info`)).data,
  });

  const salesReturnRequests = useQuery({
    queryKey: ["sales-return-requests", returnsSearch, returnsStatus],
    enabled: canRequest,
    queryFn: async () =>
      (
        await api.get("/sales-return-requests", {
          params: {
            q: returnsSearch.trim() || undefined,
            status: returnsStatus || undefined,
          },
        })
      ).data,
  });

  useEffect(() => {
    const rows = saleSearch.data?.rows ?? [];
    if (rows.length === 0) {
      setSelectedSaleId("");
      return;
    }
    if (!selectedSaleId || !rows.some((row: any) => row.id === selectedSaleId)) {
      setSelectedSaleId(rows[0].id);
    }
  }, [saleSearch.data, selectedSaleId]);

  useEffect(() => {
    const detail = selectedSaleDetail.data;
    if (!detail) {
      requestForm.resetFields();
      return;
    }
    requestForm.setFieldsValue({
      requestedRefundAmount: Number(detail.paymentInfo?.received ?? 0),
      requestedSettlementMethod: Number(detail.paymentInfo?.received ?? 0) > 0 ? (detail.paymentInfo?.method || (userCanControlSalesCashDrawer(user) ? "CASH" : "BANK_TRANSFER")) : undefined,
      requestReason: "",
      requestNotes: "",
    });
  }, [requestForm, selectedSaleDetail.data, user]);

  const refreshReturnsDesk = async () => {
    await Promise.all([saleSearch.refetch(), selectedSaleDetail.refetch(), salesReturnRequests.refetch()]);
  };

  const createRequest = useMutation({
    mutationFn: async (values: any) =>
      (
        await api.post("/sales-return-requests", {
          salesInvoiceId: selectedSaleId,
          requestedRefundAmount: Number(values.requestedRefundAmount ?? 0),
          requestedSettlementMethod: values.requestedSettlementMethod || undefined,
          requestReason: values.requestReason,
          requestNotes: values.requestNotes,
        })
      ).data,
    onSuccess: async () => {
      message.success("Sales return request created");
      requestForm.resetFields(["requestReason", "requestNotes"]);
      await refreshReturnsDesk();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(requestForm, error)) {
        message.error("FIX THE HIGHLIGHTED RETURN REQUEST FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to create sales return request"));
    },
  });

  const approveReturn = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: any }) =>
      (await api.post(`/sales-return-requests/${id}/approve`, { approvedRefundAmount: Number(values.approvedRefundAmount ?? 0), approvalNotes: values.approvalNotes })).data,
    onSuccess: async () => {
      message.success("Sales return approved");
      setApproveTarget(null);
      approveForm.resetFields();
      await refreshReturnsDesk();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(approveForm, error)) {
        message.error("FIX THE HIGHLIGHTED APPROVAL FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to approve sales return"));
    },
  });

  const rejectReturn = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: any }) =>
      (await api.post(`/sales-return-requests/${id}/reject`, { rejectionReason: values.rejectionReason })).data,
    onSuccess: async () => {
      message.success("Sales return rejected");
      setRejectTarget(null);
      rejectForm.resetFields();
      await refreshReturnsDesk();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(rejectForm, error)) {
        message.error("FIX THE HIGHLIGHTED REJECTION FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to reject sales return"));
    },
  });

  const completeReturn = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: any }) =>
      (await api.post(`/sales-return-requests/${id}/complete`, { settlementMethod: values.settlementMethod || undefined, settlementNotes: values.settlementNotes })).data,
    onSuccess: async () => {
      message.success("Sales return completed");
      setCompleteTarget(null);
      completeForm.resetFields();
      await refreshReturnsDesk();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(completeForm, error)) {
        message.error("FIX THE HIGHLIGHTED COMPLETION FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to complete sales return"));
    },
  });

  const runSearch = (patch: Partial<typeof searchFilters> = {}) => {
    setSearchFilters({
      invoiceNumber: String(patch.invoiceNumber ?? searchDraft.invoiceNumber).trim(),
      contactNumber: String(patch.contactNumber ?? searchDraft.contactNumber).trim(),
      engineNumber: String(patch.engineNumber ?? searchDraft.engineNumber).trim(),
      chassisNumber: String(patch.chassisNumber ?? searchDraft.chassisNumber).trim(),
      showAll: Boolean(patch.showAll ?? false),
    });
  };

  const detail = selectedSaleDetail.data;
  const detailReturnStatus = String(detail?.salesReturnRequest?.status ?? "").trim();
  const canRequestSelectedSale = Boolean(detail && !detailReturnStatus);
  const requestRows = salesReturnRequests.data?.rows ?? [];

  return (
    <>
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Card title="Sales Return Search">
          <Row gutter={[12, 12]} align="bottom">
            <Col xs={24} md={8}>
              <Text strong>Find by Invoice No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input value={searchDraft.invoiceNumber} onChange={(e) => setSearchDraft((current) => ({ ...current, invoiceNumber: e.target.value }))} placeholder="Invoice No." />
                <Button onClick={() => runSearch({ invoiceNumber: searchDraft.invoiceNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24} md={8}>
              <Text strong>Find by Cell No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input value={searchDraft.contactNumber} onChange={(e) => setSearchDraft((current) => ({ ...current, contactNumber: formatContactInput(e.target.value) }))} placeholder="0300-1234567" />
                <Button onClick={() => runSearch({ contactNumber: searchDraft.contactNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24} md={8}>
              <Text strong>Find by Engine & Chassis No.</Text>
              <Space.Compact style={{ width: "100%", marginTop: 8 }}>
                <Input value={searchDraft.engineNumber} onChange={(e) => setSearchDraft((current) => ({ ...current, engineNumber: e.target.value }))} placeholder="Engine No." />
                <Input value={searchDraft.chassisNumber} onChange={(e) => setSearchDraft((current) => ({ ...current, chassisNumber: e.target.value }))} placeholder="Chassis No." />
                <Button onClick={() => runSearch({ engineNumber: searchDraft.engineNumber, chassisNumber: searchDraft.chassisNumber })}>OK</Button>
              </Space.Compact>
            </Col>
            <Col xs={24}>
              <Space>
                <Button onClick={() => runSearch({ showAll: true, invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "" })}>Show All</Button>
                <Button
                  onClick={() => {
                    setSearchDraft({ invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "" });
                    setSearchFilters({ invoiceNumber: "", contactNumber: "", engineNumber: "", chassisNumber: "", showAll: false });
                    setSelectedSaleId("");
                  }}
                >
                  Clear
                </Button>
              </Space>
            </Col>
          </Row>
          <Table
            style={{ marginTop: 16 }}
            size="small"
            rowKey="id"
            loading={saleSearch.isFetching}
            pagination={{ pageSize: 8 }}
            dataSource={saleSearch.data?.rows ?? []}
            rowClassName={(record: any) => (record.id === selectedSaleId ? "installment-selected-row" : "")}
            onRow={(record: any) => ({ onClick: () => setSelectedSaleId(record.id) })}
            columns={[
              { title: "Invoice", dataIndex: "invoiceNumber", width: 150 },
              { title: "Customer", dataIndex: "customerName" },
              { title: "Model", dataIndex: "modelName" },
              { title: "Engine", dataIndex: "engineNumber" },
              { title: "Chassis", dataIndex: "chassisNumber" },
              { title: "Paid", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.paidAmount ?? 0))}` },
              { title: "Pending", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.remainingAmount ?? 0))}` },
              { title: "Return", render: (_: any, row: any) => row.returnStatus ? <Tag color={row.returnStatus === "COMPLETED" ? "green" : row.returnStatus === "REJECTED" ? "red" : "gold"}>{row.returnStatus}</Tag> : <Tag>OPEN</Tag> },
            ]}
          />
        </Card>

        {detail ? (
          <Row gutter={[16, 16]}>
            <Col xs={24} xl={10}>
              <Card title="Sale Summary">
                <Descriptions size="small" column={1} bordered>
                  <Descriptions.Item label="Invoice">{detail.invoiceNumber}</Descriptions.Item>
                  <Descriptions.Item label="Sale Date">{detail.saleDate}</Descriptions.Item>
                  <Descriptions.Item label="Customer">{detail.bookingInfo?.customerName ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Model">{detail.bikeInfo?.bikeName ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Engine">{detail.bikeInfo?.engineNumber ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Chassis">{detail.bikeInfo?.chassisNumber ?? "-"}</Descriptions.Item>
                  <Descriptions.Item label="Received">PKR {formatAmount(Number(detail.paymentInfo?.received ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Pending">PKR {formatAmount(Number(detail.paymentInfo?.pending ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Existing Return">{detailReturnStatus || "-"}</Descriptions.Item>
                </Descriptions>
              </Card>
            </Col>
            <Col xs={24} xl={14}>
              <Card title="Create Sales Return Request">
                {detailReturnStatus ? (
                  <Alert
                    type={detailReturnStatus === "REJECTED" ? "error" : detailReturnStatus === "COMPLETED" ? "success" : "warning"}
                    showIcon
                    message={`This invoice already has a sales return request in status ${detailReturnStatus}.`}
                    description={detail?.salesReturnRequest?.returnNumber ? `Return No: ${detail.salesReturnRequest.returnNumber}` : undefined}
                  />
                ) : (
                  <Form form={requestForm} layout="vertical" onFinish={(values: any) => createRequest.mutate(values)}>
                    <Alert
                      style={{ marginBottom: 16 }}
                      type="info"
                      showIcon
                      message="Sales return is maker-checker protected"
                      description="User raises request first. Admin approves or rejects it. Stock and refund move only when the approved return is completed."
                    />
                    <Row gutter={12}>
                      <Col span={8}>
                        <Form.Item name="requestedRefundAmount" label="Requested Refund" rules={[{ required: true, message: "Requested Refund is required" }]}>
                          <InputNumber min={0} style={{ width: "100%" }} />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name="requestedSettlementMethod" label="Requested Settlement Method">
                          <Select
                            allowClear
                            options={PAYMENT_METHOD_OPTIONS.map((option) => ({
                              ...option,
                              disabled: option.value === "CASH" && !userCanControlSalesCashDrawer(user),
                            }))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Form.Item name="requestReason" label="Return Reason" rules={[{ required: true, message: "Return Reason is required" }, { min: 5, message: "Return Reason must be at least 5 characters" }]}>
                      <Input.TextArea rows={3} />
                    </Form.Item>
                    <Form.Item name="requestNotes" label="Request Notes">
                      <Input.TextArea rows={2} />
                    </Form.Item>
                    <Button type="primary" htmlType="submit" loading={createRequest.isPending} disabled={!canRequestSelectedSale}>
                      Create Return Request
                    </Button>
                  </Form>
                )}
              </Card>
            </Col>
          </Row>
        ) : null}

        <Card
          title="Sales Return Requests"
          extra={
            <Space>
              <Input.Search allowClear placeholder="Search requests" onSearch={setReturnsSearch} style={{ width: 220 }} />
              <Select
                allowClear
                placeholder="Status"
                style={{ width: 180 }}
                value={returnsStatus || undefined}
                onChange={(value) => setReturnsStatus(String(value ?? ""))}
                options={["REQUESTED", "APPROVED", "REJECTED", "COMPLETED"].map((value) => ({ value, label: value }))}
              />
            </Space>
          }
        >
          <Table
            rowKey="id"
            size="small"
            loading={salesReturnRequests.isFetching}
            dataSource={requestRows}
            pagination={{ pageSize: 8 }}
            columns={[
              { title: "Return #", dataIndex: "returnNumber", width: 160 },
              { title: "Invoice", dataIndex: "invoiceNumber", width: 160 },
              { title: "Customer", dataIndex: "customerName" },
              { title: "Model", dataIndex: "modelName" },
              { title: "Engine", dataIndex: "engineNumber", width: 130 },
              { title: "Chassis", dataIndex: "chassisNumber", width: 130 },
              { title: "Requested Refund", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.requestedRefundAmount ?? 0))}` },
              { title: "Approved Refund", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.approvedRefundAmount ?? 0))}` },
              { title: "Status", render: (_: any, row: any) => <Tag color={row.status === "COMPLETED" ? "green" : row.status === "REJECTED" ? "red" : row.status === "APPROVED" ? "blue" : "gold"}>{row.status}</Tag> },
              { title: "Requested At", render: (_: any, row: any) => formatDateTime(row.requestedAt) },
              {
                title: "Action",
                width: 250,
                render: (_: any, row: any) => (
                  <Space wrap>
                    {row.status === "REQUESTED" && canApprove ? (
                      <>
                        <Button
                          size="small"
                          onClick={() => {
                            setApproveTarget(row);
                            approveForm.setFieldsValue({
                              approvedRefundAmount: Number(row.requestedRefundAmount ?? 0),
                              approvalNotes: row.approvalNotes ?? "",
                            });
                          }}
                        >
                          Approve
                        </Button>
                        <Button
                          size="small"
                          danger
                          onClick={() => {
                            setRejectTarget(row);
                            rejectForm.setFieldsValue({ rejectionReason: "" });
                          }}
                        >
                          Reject
                        </Button>
                      </>
                    ) : null}
                    {row.status === "APPROVED" && userCanCompleteSalesReturn(user, row.requestedSettlementMethod || row.settlementMethod) ? (
                      <Button
                        size="small"
                        type="primary"
                        onClick={() => {
                          setCompleteTarget(row);
                          completeForm.setFieldsValue({
                            settlementMethod: row.requestedSettlementMethod || row.settlementMethod || (Number(row.approvedRefundAmount ?? 0) > 0 ? (userCanControlSalesCashDrawer(user) ? "CASH" : "BANK_TRANSFER") : undefined),
                            settlementNotes: row.settlementNotes ?? "",
                          });
                        }}
                      >
                        Complete Return
                      </Button>
                    ) : null}
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      </Space>

      <Modal
        title={approveTarget ? `Approve ${approveTarget.returnNumber}` : "Approve Sales Return"}
        open={!!approveTarget}
        onCancel={() => {
          setApproveTarget(null);
          approveForm.resetFields();
        }}
        onOk={() => approveForm.submit()}
        confirmLoading={approveReturn.isPending}
        okText="Approve"
      >
        <Form form={approveForm} layout="vertical" onFinish={(values: any) => approveTarget && approveReturn.mutate({ id: approveTarget.id, values })}>
          <Form.Item name="approvedRefundAmount" label="Approved Refund" rules={[{ required: true, message: "Approved Refund is required" }]}>
            <InputNumber min={0} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="approvalNotes" label="Approval Notes">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={rejectTarget ? `Reject ${rejectTarget.returnNumber}` : "Reject Sales Return"}
        open={!!rejectTarget}
        onCancel={() => {
          setRejectTarget(null);
          rejectForm.resetFields();
        }}
        onOk={() => rejectForm.submit()}
        confirmLoading={rejectReturn.isPending}
        okText="Reject"
        okButtonProps={{ danger: true }}
      >
        <Form form={rejectForm} layout="vertical" onFinish={(values: any) => rejectTarget && rejectReturn.mutate({ id: rejectTarget.id, values })}>
          <Form.Item name="rejectionReason" label="Rejection Reason" rules={[{ required: true, message: "Rejection Reason is required" }, { min: 5, message: "Rejection Reason must be at least 5 characters" }]}>
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={completeTarget ? `Complete ${completeTarget.returnNumber}` : "Complete Sales Return"}
        open={!!completeTarget}
        onCancel={() => {
          setCompleteTarget(null);
          completeForm.resetFields();
        }}
        onOk={() => completeForm.submit()}
        confirmLoading={completeReturn.isPending}
        okText="Complete Return"
      >
        <Form form={completeForm} layout="vertical" onFinish={(values: any) => completeTarget && completeReturn.mutate({ id: completeTarget.id, values })}>
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message="Completion posts the final stock and refund reversal"
            description="Use CASH only from Shaban login. Admin can complete non-cash settlement."
          />
          <Form.Item name="settlementMethod" label="Settlement Method" rules={Number(completeTarget?.approvedRefundAmount ?? 0) > 0 ? [{ required: true, message: "Settlement Method is required" }] : []}>
            <Select
              allowClear
              options={PAYMENT_METHOD_OPTIONS.map((option) => ({
                ...option,
                disabled: option.value === "CASH" && !userCanControlSalesCashDrawer(user),
              }))}
            />
          </Form.Item>
          <Form.Item name="settlementNotes" label="Settlement Notes">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function Customers() {
  const [form] = Form.useForm();
  const [search, setSearch] = useState("");
  const [ledgerCustomer, setLedgerCustomer] = useState<any | null>(null);
  const { data, refetch } = useCustomers(search);
  const { data: ledgerData, isFetching: ledgerLoading } = useQuery({
    queryKey: ["customer-ledger", ledgerCustomer?.id],
    enabled: !!ledgerCustomer?.id,
    queryFn: async () => (await api.get(`/customers/${ledgerCustomer.id}/ledger`)).data,
  });
  const create = useMutation({ mutationFn: async (v: any) => api.post("/masters/customers", v), onSuccess: async () => { form.resetFields(); message.success("Customer created"); await refetch(); } });
  return (
    <>
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <Card title="New Customer">
            <Form form={form} layout="vertical" onFinish={(v) => create.mutate(v)}>
              <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
              <Row gutter={12}>
                <Col span={8}>
                  <Form.Item name="relationType" label="Relation" initialValue="S/O">
                    <Radio.Group
                      optionType="button"
                      buttonStyle="solid"
                      options={CUSTOMER_RELATION_OPTIONS}
                      style={{ width: "100%" }}
                    />
                  </Form.Item>
                </Col>
                <Col span={16}>
                  <Form.Item name="fatherName" label="Father / Husband Name"><Input /></Form.Item>
                </Col>
              </Row>
              <Form.Item name="cnic" label="CNIC" rules={[{ required: true }, { pattern: /^\d{5}-\d{7}-\d$/, message: "Use format 00000-0000000-0" }]}><Input maxLength={15} placeholder="00000-0000000-0" onChange={(e) => form.setFieldValue("cnic", formatCnicInput(e.target.value))} /></Form.Item>
              <Form.Item name="contactNumber" label="Contact" rules={[{ required: true }, { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}><Input maxLength={12} placeholder="0300-1234567" onChange={(e) => form.setFieldValue("contactNumber", formatContactInput(e.target.value))} /></Form.Item>
              <Form.Item name="permanentAddress" label="Address" rules={[{ required: true }, { min: 5, message: "Address must be at least 5 characters" }]}><Input.TextArea rows={2} /></Form.Item>
              <Form.Item name="customerType" label="Type" initialValue="Individual"><Select options={[{ value: "Individual" }, { value: "Company" }]} /></Form.Item>
              <Divider>Reference For Credit</Divider>
              <Form.Item name="referenceName" label="Reference Name"><Input /></Form.Item>
              <Form.Item name="referenceContactNumber" label="Reference Contact Number" rules={[{ pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}><Input maxLength={12} placeholder="0300-1234567" onChange={(e) => form.setFieldValue("referenceContactNumber", formatContactInput(e.target.value))} /></Form.Item>
              <Form.Item name="referenceNotes" label="Reference Notes"><Input.TextArea rows={2} /></Form.Item>
              <Button type="primary" htmlType="submit" block>Create</Button>
            </Form>
          </Card>
        </Col>
        <Col xs={24} xl={15}><Card title="Customers" extra={<Input.Search allowClear placeholder="Search by Name, CNIC, Contact, Reference" onSearch={setSearch} style={{ width: 320 }} />}><Table rowKey="id" dataSource={data ?? []} columns={[{ title: "Name", dataIndex: "name" }, { title: "CNIC", dataIndex: "cnic" }, { title: "Contact", dataIndex: "contactNumber" }, { title: "Reference", render: (_: any, row: any) => getCustomerReferenceSummary(row) || "-" }, { title: "Type", dataIndex: "customerType" }, { title: "Ledger", render: (_: any, r: any) => <Button size="small" onClick={() => setLedgerCustomer(r)}>Ledger</Button> }]} /></Card></Col>
      </Row>
      <Modal title={ledgerCustomer ? `Ledger: ${ledgerCustomer.name}` : "Customer Ledger"} open={!!ledgerCustomer} onCancel={() => setLedgerCustomer(null)} footer={null} width={980}>
        <Text strong>{`Closing Balance: PKR ${Number(ledgerData?.closingBalance ?? 0).toLocaleString()}`}</Text>
        <Table rowKey="id" loading={ledgerLoading} dataSource={ledgerData?.rows ?? []} pagination={{ pageSize: 10 }} columns={[{ title: "Date", render: (_: any, r: any) => new Date(r.date).toLocaleDateString() }, { title: "Type", dataIndex: "type" }, { title: "Reference", dataIndex: "reference" }, { title: "Description", dataIndex: "description" }, { title: "Debit", dataIndex: "debit" }, { title: "Credit", dataIndex: "credit" }, { title: "Running Balance", dataIndex: "runningBalance" }]} />
      </Modal>
    </>
  );
}

function Inventory({ initialStatus }: { initialStatus?: string }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string | undefined>(initialStatus);
  useEffect(() => {
    setStatus(initialStatus);
  }, [initialStatus]);
  const { data } = useQuery({
    queryKey: ["units", search, status],
    queryFn: async () =>
      (
        await api.get(`/inventory/units?q=${encodeURIComponent(search)}${status ? `&status=${encodeURIComponent(status)}` : ""}`)
      ).data,
  });
  return (
    <Card
      title="Motorcycle Units"
      extra={
        <Space>
          <Select
            allowClear
            placeholder="Status"
            style={{ width: 160 }}
            value={status}
            onChange={(v) => setStatus(v)}
            options={["IN_STOCK", "RESERVED", "SOLD", "RETURNED"].map((x) => ({ value: x }))}
          />
          <Input.Search placeholder="Engine / Chassis / PO / DO" onSearch={setSearch} style={{ width: 320 }} />
        </Space>
      }
    >
      <Table rowKey="id" dataSource={data ?? []} columns={[{ title: "Engine", dataIndex: "engineNumber" }, { title: "Chassis", dataIndex: "chassisNumber" }, { title: "Model", render: (_: any, r: any) => getModelDisplayName(r.model) }, { title: "Color", dataIndex: "color" }, { title: "PO", dataIndex: "poNumber" }, { title: "DO", dataIndex: "doNumber" }, { title: "Status", dataIndex: "status", render: (v: string) => <Tag>{v}</Tag> }]} />
    </Card>
  );
}

function Purchases({ user, focusStc = false }: { user: any; focusStc?: boolean }) {
  const [poForm] = Form.useForm();
  const [stcForm] = Form.useForm();
  const [stcPayForm] = Form.useForm();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const [selectedPoId, setSelectedPoId] = useState<string>();
  const [doNumber, setDoNumber] = useState("");
  const [receivePlan, setReceivePlan] = useState<Record<string, number>>({});
  const [generatedUnits, setGeneratedUnits] = useState<Array<{ modelId: string; modelName: string; color: string; engineNumber: string; chassisNumber: string }>>([]);
  const [doUnitErrors, setDoUnitErrors] = useState<Record<number, { color?: string; engineNumber?: string; chassisNumber?: string }>>({});
  const [doSectionError, setDoSectionError] = useState("");
  const canSeeStc = userHasFeature(user, FEATURE_STC_ACCESS);
  const stcSectionRef = useRef<HTMLDivElement | null>(null);
  const { data: models } = useModels();
  const modelsById = useMemo(() => new Map((models ?? []).map((model: any) => [model.id, model])), [models]);
  const { data: orders, refetch } = useQuery({ queryKey: ["po"], queryFn: async () => (await api.get("/purchases/orders")).data });
  const poQuantities = Form.useWatch("quantities", poForm) ?? {};
  const poFundingType = String(Form.useWatch("fundingType", poForm) ?? "AHL").toUpperCase();

  useEffect(() => {
    if (!focusStc || !canSeeStc) return;
    window.setTimeout(() => stcSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
  }, [canSeeStc, focusStc]);

  const focusDoField = (index: number, field: "color" | "engineNumber" | "chassisNumber") => {
    window.requestAnimationFrame(() => {
      document.getElementById(`do-unit-${index}-${field}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const applyDoUnitErrors = (
    nextErrors: Record<number, { color?: string; engineNumber?: string; chassisNumber?: string }>,
    nextMessage: string,
  ) => {
    setDoUnitErrors(nextErrors);
    setDoSectionError(nextMessage);
    const firstEntry = Object.entries(nextErrors)[0];
    const firstField = firstEntry ? (Object.keys(firstEntry[1])[0] as "color" | "engineNumber" | "chassisNumber" | undefined) : undefined;
    if (firstEntry && firstField) {
      focusDoField(Number(firstEntry[0]), firstField);
    }
  };
  const purchaseRows = useMemo(
    () =>
      [...(models ?? [])]
        .sort((a: any, b: any) => {
          const priceDelta = getPurchaseUnitPrice(a, poFundingType) - getPurchaseUnitPrice(b, poFundingType);
          if (priceDelta !== 0) return priceDelta;
          return getModelDisplayName(a).localeCompare(getModelDisplayName(b));
        })
        .map((model: any, index: number) => {
          const quantity = Math.max(0, Math.floor(Number((poQuantities as Record<string, number>)[model.id] ?? 0)));
          const unitPrice = getPurchaseUnitPrice(model, poFundingType);
          return {
            key: model.id,
            sr: index + 1,
            modelId: model.id,
            modelName: getModelDisplayName(model),
            stockDetail: getModelStockSummary(model),
            quantity,
            unitPrice,
            amount: quantity * unitPrice,
          };
        }),
    [models, poFundingType, poQuantities],
  );
  const computedTotal = purchaseRows.reduce((sum, row) => sum + row.amount, 0);
  const createPo = useMutation({
    mutationFn: async (v: any) =>
      api.post("/purchases/orders", {
        poNumber: v.poNumber,
        date: currentLocalDateInputValue(),
        fundingType: v.fundingType,
        totalAmount: Number(v.totalAmount),
        payment: v.payment,
        items: (v.items ?? []).map((it: any) => ({ modelId: it.modelId, quantity: Number(it.quantity) })),
      }),
    onSuccess: async (resp: any, vars: any) => {
      const createdPoId = resp?.data?.id;
      const createdOrderDate = String(resp?.data?.date ?? new Date().toISOString());
      message.success("PO created");
      poForm.resetFields();
      poForm.setFieldsValue(getPurchaseOrderFormDefaults());
      if (createdPoId) {
        setSelectedPoId(createdPoId);
        stcForm.setFieldValue("purchaseOrderId", createdPoId);
        stcForm.setFieldValue("orderDate", createdOrderDate);
        if (String(vars?.fundingType ?? "").toUpperCase() === "STC") {
          stcPreview.mutate({
            purchaseOrderId: createdPoId,
            tenureMonths: Number(stcForm.getFieldValue("tenureMonths") ?? 6),
            orderDate: createdOrderDate,
            dueDay: Number(stcForm.getFieldValue("dueDay") ?? 15),
          });
        }
      }
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to save PO"));
    },
  });
  const addDo = useMutation({
    mutationFn: async (v: any) =>
      (await api.post(`/purchases/orders/${v.purchaseOrderId}/delivery-orders`, {
        doNumber: v.doNumber,
        date: new Date().toISOString(),
        units: v.units,
      })).data,
    onSuccess: async (created: any) => {
      message.success("DO saved");
      if (created?.id) {
        await api.post(`/delivery-orders/${created.id}/confirm`);
        message.success("DO confirmed and inventory updated");
      }
      setGeneratedUnits([]);
      setReceivePlan({});
      setDoNumber("");
      setDoUnitErrors({});
      setDoSectionError("");
      await refetch();
    },
    onError: (err: any) => {
      const unitErrors = Array.isArray(err?.response?.data?.unitErrors) ? err.response.data.unitErrors : [];
      if (unitErrors.length > 0) {
        const nextErrors = unitErrors.reduce((acc: Record<number, { color?: string; engineNumber?: string; chassisNumber?: string }>, row: any) => {
          const index = Number(row?.index);
          if (Number.isNaN(index)) return acc;
          acc[index] = { ...(acc[index] ?? {}), ...(row?.fields ?? {}) };
          return acc;
        }, {});
        applyDoUnitErrors(nextErrors, String(err?.response?.data?.message ?? "FIX THE HIGHLIGHTED RECEIVING ENTRIES"));
        return;
      }
      message.error(err?.response?.data?.message ?? "Failed to save DO");
    },
  });
  const confirmDo = useMutation({
    mutationFn: async (id: string) => api.post(`/delivery-orders/${id}/confirm`),
    onSuccess: async () => {
      message.success("DO confirmed and inventory updated");
      await refetch();
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message ?? "Failed to confirm DO");
    },
  });

  const stcPoId = Form.useWatch("purchaseOrderId", stcForm);
  const stcData = useQuery({
    queryKey: ["stc", stcPoId],
    enabled: !!stcPoId,
    queryFn: async () => (await api.get(`/api/purchase-orders/${stcPoId}/stc`)).data,
  });
  const stcLocked = Boolean(stcData.data?.purchaseOrder?.stcLockedAt);
  const stcPreview = useMutation({ mutationFn: async (v: any) => (await api.post(`/api/purchase-orders/${v.purchaseOrderId}/stc/preview`, v)).data, onSuccess: (d: any) => message.success(`Preview ready: Monthly PKR ${d.monthlyInstallment}`) });
  const stcEnable = useMutation({ mutationFn: async (v: any) => (await api.post(`/api/purchase-orders/${v.purchaseOrderId}/stc/enable`, v)).data, onSuccess: async () => { message.success("STC enabled"); await refetch(); await stcData.refetch(); } });
  const stcPay = useMutation({ mutationFn: async (v: any) => (await api.post(`/api/purchase-orders/${v.purchaseOrderId}/stc/payments`, v)).data, onSuccess: async () => { message.success("STC payment posted"); stcPayForm.resetFields(); await stcData.refetch(); } });
  const stcLock = useMutation({ mutationFn: async (v: any) => api.post(`/api/purchase-orders/${v.purchaseOrderId}/stc/lock`, { reason: v.reason }), onSuccess: async () => { message.success("STC locked"); await stcData.refetch(); } });
  const stcUnlock = useMutation({ mutationFn: async (v: any) => api.post(`/api/purchase-orders/${v.purchaseOrderId}/stc/unlock`, { reason: v.reason }), onSuccess: async () => { message.success("STC unlocked"); await stcData.refetch(); } });

  useEffect(() => {
    if (stcPoId) {
      stcPayForm.setFieldValue("purchaseOrderId", stcPoId);
    }
  }, [stcPoId, stcPayForm]);

  useEffect(() => {
    if (!canSeeStc && poForm.getFieldValue("fundingType") === "STC") {
      poForm.setFieldValue("fundingType", "AHL");
    }
  }, [canSeeStc, poForm]);

  const selectedPo = (orders ?? []).find((o: any) => o.id === selectedPoId);
  const pendingRows = (selectedPo?.items ?? []).map((item: any) => {
    const currentModel = modelsById.get(item.modelId) ?? item.model;
    const ordered = Number(item.quantity ?? 0);
    const received = (selectedPo?.deliveryOrders ?? []).reduce((acc: number, d: any) => {
      const cnt = (d.receivingUnits ?? []).filter((u: any) => u.modelId === item.modelId).length;
      return acc + cnt;
    }, 0);
    const pending = Math.max(ordered - received, 0);
    return {
      modelId: item.modelId,
      modelName: getModelDisplayName(currentModel),
      stockDetail: currentModel ? getModelStockSummary(currentModel) : undefined,
      ordered,
      received,
      pending,
    };
  });

  const generateReceiveRows = () => {
    if (!selectedPoId) {
      message.error("Select purchase order first");
      return;
    }
    if (!doNumber.trim()) {
      message.error("Enter DO number first");
      return;
    }
    const rows: Array<{ modelId: string; modelName: string; color: string; engineNumber: string; chassisNumber: string }> = [];
    for (const p of pendingRows) {
      const qty = Math.max(0, Math.floor(Number(receivePlan[p.modelId] ?? 0)));
      if (qty > p.pending) {
        message.error(`Receive qty exceeds pending for ${p.modelName}`);
        return;
      }
      for (let i = 0; i < qty; i += 1) {
        rows.push({ modelId: p.modelId, modelName: p.modelName, color: "", engineNumber: "", chassisNumber: "" });
      }
    }
    if (rows.length === 0) {
      message.error("Enter receive qty greater than zero");
      return;
    }
    setDoUnitErrors({});
    setDoSectionError("");
    setGeneratedUnits(rows);
  };

  const saveDo = () => {
    if (!selectedPoId) return;
    const nextErrors: Record<number, { color?: string; engineNumber?: string; chassisNumber?: string }> = {};
    const engineSet = new Map<string, number[]>();
    const chassisSet = new Map<string, number[]>();
    generatedUnits.forEach((row, index) => {
      const color = String(row.color ?? "").trim().toUpperCase();
      const engineNumber = String(row.engineNumber ?? "").trim().toUpperCase();
      const chassisNumber = String(row.chassisNumber ?? "").trim().toUpperCase();
      if (!color) {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), color: "COLOR IS REQUIRED" };
      }
      if (!engineNumber) {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), engineNumber: "ENGINE NUMBER IS REQUIRED" };
      }
      if (!chassisNumber) {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), chassisNumber: "CHASSIS NUMBER IS REQUIRED" };
      }
      if (engineNumber) {
        engineSet.set(engineNumber, [...(engineSet.get(engineNumber) ?? []), index]);
      }
      if (chassisNumber) {
        chassisSet.set(chassisNumber, [...(chassisSet.get(chassisNumber) ?? []), index]);
      }
    });
    for (const [engineNumber, indexes] of engineSet.entries()) {
      if (indexes.length < 2) continue;
      indexes.forEach((index) => {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), engineNumber: `ENGINE NUMBER ${engineNumber} IS DUPLICATE IN THIS LIST` };
      });
    }
    for (const [chassisNumber, indexes] of chassisSet.entries()) {
      if (indexes.length < 2) continue;
      indexes.forEach((index) => {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), chassisNumber: `CHASSIS NUMBER ${chassisNumber} IS DUPLICATE IN THIS LIST` };
      });
    }
    if (Object.keys(nextErrors).length > 0) {
      applyDoUnitErrors(nextErrors, "FIX THE HIGHLIGHTED RECEIVING ENTRIES");
      return;
    }
    setDoUnitErrors({});
    setDoSectionError("");
    addDo.mutate({ purchaseOrderId: selectedPoId, doNumber, units: generatedUnits });
  };

  const submitPurchaseOrder = (values: any) => {
    const items = purchaseRows
      .filter((row) => row.quantity > 0)
      .map((row) => ({ modelId: row.modelId, quantity: row.quantity }));

    if (items.length === 0) {
      message.error("Enter quantity for at least one model");
      return;
    }

    createPo.mutate({
      ...values,
      items,
      payment: buildPaymentProcedure(values, computedTotal),
      totalAmount: computedTotal,
    });
  };

  const openPurchasePrints = (purchaseOrder: any) => {
    const deliveryOptions = (purchaseOrder.deliveryOrders ?? []).map((deliveryOrder: any) =>
      buildEntityPrintOption({
        key: `delivery-${deliveryOrder.id}`,
        label: deliveryOrder.doNumber ?? "Delivery Order",
        description: `Receiving note for ${deliveryOrder.doNumber ?? "this delivery order"}.`,
        entity: "delivery-order",
        id: deliveryOrder.id,
        fallbackMessage: "Failed to print delivery order",
      }),
    );
    openPrintDialog({
      title: purchaseOrder.poNumber ? `Purchase ${purchaseOrder.poNumber}` : "Purchase prints",
      subtitle: `${purchaseOrder.deliveryOrders?.length ?? 0} delivery orders linked to this purchase order.`,
      note: "Print the stock inward register or any related delivery note from one place.",
      options: [
        buildEntityPrintOption({
          key: "purchase-order-a5",
          label: "Purchase Order",
          description: "Stock inward register for this purchase order.",
          entity: "purchase-order",
          id: purchaseOrder.id,
          fallbackMessage: "Failed to print purchase order",
        }),
        ...deliveryOptions,
      ],
    });
  };

  const openStcPrints = () => {
    const purchaseOrderId = String(stcForm.getFieldValue("purchaseOrderId") ?? "").trim();
    if (!purchaseOrderId) {
      message.error("Select PO");
      return;
    }
    const selectedOrder = (orders ?? []).find((order: any) => order.id === purchaseOrderId);
    const options: PrintDialogOptionConfig[] = [];
    if (!stcLocked) {
      options.push({
        key: "stc-agreement",
        label: "Agreement",
        description: "First agreement print. This auto-locks STC after printing.",
        loadPdf: async () => {
          const resource = await loadStcDocument(purchaseOrderId, "agreement");
          await refetch();
          await stcData.refetch();
          return resource;
        },
      });
    }
    options.push({
      key: "stc-receipt",
      label: "Receipt",
      description: "STC payment receipt for dealership records.",
      loadPdf: () => loadStcDocument(purchaseOrderId, "receipt"),
    });
    openPrintDialog({
      title: selectedOrder?.poNumber ? `STC Prints - ${selectedOrder.poNumber}` : "STC documents",
      subtitle: stcLocked ? "Agreement is already locked; receipt print is still available." : "Agreement print will auto-lock STC after the first successful print.",
      note: "Use these STC prints only after reviewing tenure, advance, and monthly installment details.",
      options,
    });
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card title="Create Purchase Order">
        <Form
          form={poForm}
          layout="vertical"
          onFinish={submitPurchaseOrder}
          initialValues={getPurchaseOrderFormDefaults()}
        >
          <PaymentProcedureFields
            form={poForm}
            totalAmount={computedTotal}
            orderNumberName="poNumber"
            orderNumberLabel="Purchase Order No"
            orderDateName="date"
            orderDateLabel="Purchase Order Date"
          />

          <Row gutter={12}>
            <Col xs={24} md={6}>
              <Form.Item name="fundingType" label="Funding Type" rules={[{ required: true }]}>
                <Select options={canSeeStc ? [{ value: "AHL" }, { value: "STC" }] : [{ value: "AHL" }]} />
              </Form.Item>
            </Col>
          </Row>
          <Table
            bordered
            className="purchase-order-matrix"
            size="small"
            pagination={false}
            rowKey="modelId"
            dataSource={purchaseRows}
            columns={[
              { title: "Sr", dataIndex: "sr", width: 60 },
              { title: "Model", render: (_: any, row: any) => renderModelSummary(row.modelName, row.stockDetail) },
              {
                title: "Quantity",
                dataIndex: "quantity",
                width: 200,
                align: "right",
                render: (_: any, row: any) => (
                  <Form.Item name={["quantities", row.modelId]} initialValue={0} noStyle>
                    <InputNumber min={0} precision={0} controls={false} className="purchase-qty-input" />
                  </Form.Item>
                ),
              },
              {
                title: "Unit Price",
                dataIndex: "unitPrice",
                width: 210,
                align: "right",
                render: (value: number) => formatAmount(value),
              },
              {
                title: "Amount",
                dataIndex: "amount",
                width: 210,
                align: "right",
                render: (value: number, row: any) => (row.quantity > 0 ? formatAmount(value) : ""),
              },
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={4}>
                  <Text strong>Total</Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">
                  <Text strong>{formatAmount(computedTotal)}</Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />

          <div className="purchase-order-actions">
            <Button type="primary" htmlType="submit" loading={createPo.isPending}>Order</Button>
          </div>
        </Form>
      </Card>
      <Card title="Add DO Receiving" extra={<Button onClick={() => printPdfPath("/print/delivery-day/today", "Failed to print today's deliveries", "deliveries-today.pdf")}>Print Deliveries Today</Button>}>
        <Space direction="vertical" style={{ width: "100%" }}>
          <Space wrap>
            <Select
              style={{ width: 240 }}
              placeholder="Purchase Order"
              value={selectedPoId}
              onChange={(v) => {
                setSelectedPoId(v);
                setGeneratedUnits([]);
                setReceivePlan({});
                setDoUnitErrors({});
                setDoSectionError("");
              }}
              options={(orders ?? []).map((o: any) => ({ label: o.poNumber, value: o.id }))}
            />
            <Input style={{ width: 220 }} placeholder="DO Number" value={doNumber} onChange={(e) => setDoNumber(e.target.value.toUpperCase())} />
            <Button onClick={generateReceiveRows}>Generate Unit Entry Rows</Button>
          </Space>

          {selectedPo && (
            <Table
              size="small"
              rowKey="modelId"
              pagination={false}
              dataSource={pendingRows}
              columns={[
                { title: "Model", render: (_: any, row: any) => renderModelSummary(row.modelName, row.stockDetail) },
                { title: "Ordered", dataIndex: "ordered" },
                { title: "Received", dataIndex: "received" },
                { title: "Pending", dataIndex: "pending" },
                {
                  title: "Receive Now",
                  render: (_: any, r: any) => (
                    <InputNumber
                      min={0}
                      max={r.pending}
                      value={receivePlan[r.modelId] ?? 0}
                      onChange={(v) => setReceivePlan((prev) => ({ ...prev, [r.modelId]: Number(v ?? 0) }))}
                    />
                  ),
                },
              ]}
            />
          )}

          {doSectionError && generatedUnits.length > 0 && (
            <Alert type="error" showIcon message={doSectionError} />
          )}

          {generatedUnits.length > 0 && (
            <>
              <Text strong>{`Enter details for ${generatedUnits.length} received units`}</Text>
              <Table
                size="small"
                pagination={false}
                rowKey={(_, idx) => String(idx)}
                dataSource={generatedUnits}
                columns={[
                  { title: "Model", dataIndex: "modelName" },
                  {
                    title: "Color",
                    render: (_: any, row: any, idx: number) => (
                      <div>
                        <Input
                          id={`do-unit-${idx}-color`}
                          status={doUnitErrors[idx]?.color ? "error" : ""}
                          value={row.color}
                          onChange={(e) => {
                            const nextValue = e.target.value.toUpperCase();
                            setGeneratedUnits((prev) => prev.map((r, i) => (i === idx ? { ...r, color: nextValue } : r)));
                            setDoUnitErrors((prev) => ({ ...prev, [idx]: { ...(prev[idx] ?? {}), color: undefined } }));
                          }}
                        />
                        {doUnitErrors[idx]?.color ? <Text type="danger" style={{ fontSize: 12 }}>{doUnitErrors[idx]?.color}</Text> : null}
                      </div>
                    ),
                  },
                  {
                    title: "Engine Number",
                    render: (_: any, row: any, idx: number) => (
                      <div>
                        <Input
                          id={`do-unit-${idx}-engineNumber`}
                          status={doUnitErrors[idx]?.engineNumber ? "error" : ""}
                          value={row.engineNumber}
                          onChange={(e) => {
                            const nextValue = e.target.value.toUpperCase().trim();
                            setGeneratedUnits((prev) => prev.map((r, i) => (i === idx ? { ...r, engineNumber: nextValue } : r)));
                            setDoUnitErrors((prev) => ({ ...prev, [idx]: { ...(prev[idx] ?? {}), engineNumber: undefined } }));
                          }}
                        />
                        {doUnitErrors[idx]?.engineNumber ? <Text type="danger" style={{ fontSize: 12 }}>{doUnitErrors[idx]?.engineNumber}</Text> : null}
                      </div>
                    ),
                  },
                  {
                    title: "Chassis Number",
                    render: (_: any, row: any, idx: number) => (
                      <div>
                        <Input
                          id={`do-unit-${idx}-chassisNumber`}
                          status={doUnitErrors[idx]?.chassisNumber ? "error" : ""}
                          value={row.chassisNumber}
                          onChange={(e) => {
                            const nextValue = e.target.value.toUpperCase().trim();
                            setGeneratedUnits((prev) => prev.map((r, i) => (i === idx ? { ...r, chassisNumber: nextValue } : r)));
                            setDoUnitErrors((prev) => ({ ...prev, [idx]: { ...(prev[idx] ?? {}), chassisNumber: undefined } }));
                          }}
                        />
                        {doUnitErrors[idx]?.chassisNumber ? <Text type="danger" style={{ fontSize: 12 }}>{doUnitErrors[idx]?.chassisNumber}</Text> : null}
                      </div>
                    ),
                  },
                ]}
              />
              <Button type="primary" onClick={saveDo} loading={addDo.isPending}>Save DO</Button>
            </>
          )}
        </Space>
      </Card>
      <Card title="PO and DO Registry">
        <Table
          rowKey="id"
          dataSource={orders ?? []}
          columns={[
            { title: "PO", dataIndex: "poNumber" },
            { title: "Status", dataIndex: "status", render: (v: string) => <Tag>{v}</Tag> },
            { title: "Ordered", render: (_: any, r: any) => r.items.reduce((a: number, i: any) => a + i.quantity, 0) },
            { title: "Received", render: (_: any, r: any) => r.deliveryOrders.reduce((a: number, d: any) => a + d.receivingUnits.length, 0) },
            ...(canSeeStc
              ? [{
                  title: "STC",
                  render: (_: any, r: any) => {
                    if (r.fundingType !== "STC") return <Text type="secondary">AHL</Text>;
                    return (
                      <Space direction="vertical" size={0}>
                        <Tag color="blue">{`STC ${r.stcStatus ?? "Draft"}`}</Tag>
                        <Text type="secondary">{`Advance: PKR ${Number(r.stcAdvancePayable ?? 0).toLocaleString()}`}</Text>
                        <Text type="secondary">{`Monthly: PKR ${Number(r.stcMonthlyInstallment ?? 0).toLocaleString()}`}</Text>
                        {r.stcLockedAt && <Tag color="red">Locked</Tag>}
                      </Space>
                    );
                  },
                }]
              : []),
            { title: "Prints", render: (_: any, r: any) => <Button size="small" onClick={() => openPurchasePrints(r)}>Prints</Button> },
            {
              title: "DOs",
              render: (_: any, r: any) => (
                <Space>
                  {r.deliveryOrders.map((d: any) => (
                    <Space key={d.id}>
                      <Button size="small" onClick={() => confirmDo.mutate(d.id)} disabled={d.locked || d.confirmed}>{d.confirmed ? `${d.doNumber} Confirmed` : `Confirm ${d.doNumber}`}</Button>
                    </Space>
                  ))}
                </Space>
              ),
            },
          ]}
        />
      </Card>

      {focusStc && !canSeeStc && (
        <Alert type="warning" showIcon message="STC access is not enabled for this 3S user." />
      )}

      {canSeeStc && (
        <div ref={stcSectionRef}>
          <Card title="STC Dealer Financing">
            <Alert type="info" showIcon message="After creating PO/DO, select the PO here and click Preview then Enable STC to generate financing details." style={{ marginBottom: 12 }} />
            <Form form={stcForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => stcPreview.mutate(v)}>
              <Form.Item name="purchaseOrderId" label="Purchase Order" rules={[{ required: true }]}>
                <Select style={{ width: 220 }} placeholder="Purchase Order" options={(orders ?? []).map((o: any) => ({ label: `${o.poNumber} (${o.fundingType ?? "AHL"})`, value: o.id }))} />
              </Form.Item>
              <Form.Item name="tenureMonths" label="Tenure (Months)" initialValue={6} rules={[{ required: true }]}>
                <Select style={{ width: 120 }} options={[6, 9, 12].map((v) => ({ value: v }))} />
              </Form.Item>
              <Form.Item name="orderDate" label="Order Date" initialValue={new Date().toISOString()} rules={[{ required: true }]}>
                <Input style={{ width: 220 }} placeholder="Order date ISO" />
              </Form.Item>
              <Form.Item name="dueDay" label="Due Day" initialValue={15} rules={[{ required: true }]}>
                <InputNumber min={1} max={28} />
              </Form.Item>
              <Form.Item className="stacked-inline-action">
                <Button type="default" htmlType="submit" loading={stcPreview.isPending}>Preview</Button>
              </Form.Item>
              <Form.Item className="stacked-inline-action">
                <Button type="primary" onClick={() => stcEnable.mutate(stcForm.getFieldsValue())} loading={stcEnable.isPending} disabled={stcLocked}>Enable STC</Button>
              </Form.Item>
              <Form.Item className="stacked-inline-action">
                <Button onClick={openStcPrints} disabled={!stcPoId}>Prints</Button>
              </Form.Item>
            </Form>

            {stcPreview.data && (
              <Card size="small" style={{ marginTop: 12 }}>
                <Text strong>{`Total: PKR ${stcPreview.data.totalValue} | Down: PKR ${stcPreview.data.downPayment} | Markup: PKR ${stcPreview.data.markupAmount} | Advance: PKR ${stcPreview.data.advancePayable} | Financed: PKR ${stcPreview.data.financedPrincipal} | Monthly: PKR ${stcPreview.data.monthlyInstallment}`}</Text>
                <Table rowKey="installmentNo" size="small" pagination={false} dataSource={stcPreview.data.schedule} columns={[{ title: "#", dataIndex: "installmentNo" }, { title: "Due Date", dataIndex: "dueDate" }, { title: "Amount", dataIndex: "amount" }]} />
              </Card>
            )}

            {stcData.data && (
              <>
                <Divider />
                {stcData.data.purchaseOrder?.stcLockedAt && <Alert type="warning" showIcon message={`STC is locked: ${stcData.data.purchaseOrder?.stcLockReason ?? "Agreement printed"}`} style={{ marginBottom: 8 }} />}
                <Text strong>{`Advance Paid: PKR ${Number(stcData.data.purchaseOrder?.stcAdvancePayable ?? 0).toLocaleString()} | Total Paid: PKR ${Number(stcData.data.totals?.totalPaid ?? 0).toLocaleString()} | Outstanding: PKR ${Number(stcData.data.totals?.outstanding ?? 0).toLocaleString()} | Overdue: ${stcData.data.totals?.overdueCount ?? 0} (PKR ${Number(stcData.data.totals?.overdueAmount ?? 0).toLocaleString()}) | Due next 30 days: ${stcData.data.totals?.dueNext30 ?? 0}`}</Text>
                <Table rowKey="id" size="small" dataSource={stcData.data.schedules ?? []} columns={[{ title: "Inst#", dataIndex: "installmentNo" }, { title: "Due", dataIndex: "dueDate" }, { title: "Amount", dataIndex: "amount" }, { title: "Paid", dataIndex: "paidAmount" }, { title: "Status", dataIndex: "status", render: (v: string) => <Tag color={v === "PAID" ? "green" : v === "OVERDUE" ? "red" : "gold"}>{v}</Tag> }]} />

                <Form form={stcPayForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => stcPay.mutate(v)} style={{ marginTop: 8 }}>
                  <Form.Item name="purchaseOrderId" label="Purchase Order ID" initialValue={stcPoId} rules={[{ required: true }]}><Input style={{ width: 200 }} /></Form.Item>
                  <Form.Item name="paymentDate" label="Payment Date" initialValue={new Date().toISOString()} rules={[{ required: true }]}><Input style={{ width: 220 }} /></Form.Item>
                  <Form.Item name="amount" label="Amount" rules={[{ required: true }]}><InputNumber placeholder="Amount" min={1} /></Form.Item>
                  <Form.Item name="method" label="Method" initialValue="BANK_TRANSFER"><Select style={{ width: 160 }} options={["BANK_TRANSFER", "CASH", "CHEQUE"].map((x) => ({ value: x }))} /></Form.Item>
                  <Form.Item name="reference" label="Reference"><Input placeholder="Ref" /></Form.Item>
                  <Form.Item name="notes" label="Notes"><Input placeholder="Notes" /></Form.Item>
                  <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit">Add STC Payment</Button></Form.Item>
                  <Form.Item className="stacked-inline-action"><Button onClick={() => stcLock.mutate({ purchaseOrderId: stcPoId, reason: "Agreement printed" })} disabled={!stcPoId || !!stcData.data.purchaseOrder?.stcLockedAt}>Lock</Button></Form.Item>
                  <Form.Item className="stacked-inline-action"><Button onClick={() => stcUnlock.mutate({ purchaseOrderId: stcPoId, reason: "Admin unlock" })} disabled={!stcPoId || !stcData.data.purchaseOrder?.stcLockedAt}>Unlock</Button></Form.Item>
                </Form>

                <Table rowKey="id" size="small" dataSource={stcData.data.payments ?? []} columns={[{ title: "Date", dataIndex: "paymentDate" }, { title: "Amount", dataIndex: "amount" }, { title: "Method", dataIndex: "method" }, { title: "Reference", dataIndex: "reference" }]} />
              </>
            )}
          </Card>
        </div>
      )}
      {printDialogNode}
    </Space>
  );
}

function Quotations() {
  const [form] = Form.useForm();
  const queryClient = useQueryClient();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const [editingQuotation, setEditingQuotation] = useState<any>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const { data: models } = useModels();
  const { data: accounts } = useQuery({ queryKey: ["corp-accounts"], queryFn: async () => (await api.get("/masters/corporate-accounts")).data });
  const { data: customers, refetch: refetchCustomers } = useCustomers(customerSearch);
  const { data: quotations } = useQuery({ queryKey: ["quotations"], queryFn: async () => (await api.get("/quotations")).data });
  const defaultQuotationRows = useMemo(
    () => normalizeQuotationRows(buildQuotationCatalogRows(models ?? [])),
    [models],
  );
  const [quotationRows, setQuotationRows] = useState<QuotationCatalogRow[]>([]);
  const partyType = Form.useWatch("partyType", form) ?? "CORPORATE";

  useEffect(() => {
    if (editingQuotation) return;
    setQuotationRows(defaultQuotationRows);
  }, [defaultQuotationRows, editingQuotation]);

  useEffect(() => {
    if (partyType === "INDIVIDUAL" && form.getFieldValue("corporateAccountId")) {
      form.setFieldValue("corporateAccountId", undefined);
    }
    if (partyType === "CORPORATE" && form.getFieldValue("customerId")) {
      form.setFieldValue("customerId", undefined);
    }
    if (partyType === "MANUAL") {
      if (form.getFieldValue("corporateAccountId")) {
        form.setFieldValue("corporateAccountId", undefined);
      }
      if (form.getFieldValue("customerId")) {
        form.setFieldValue("customerId", undefined);
      }
    }
  }, [form, partyType]);

  const resetQuotationEditor = () => {
    setEditingQuotation(null);
    form.resetFields();
    form.setFieldsValue(getQuotationFormDefaults());
    setQuotationRows(defaultQuotationRows);
  };

  const saveQuotation = useMutation({
    mutationFn: async (values: any) => {
      if (!quotationRows.some((row) => Number(row.quantity ?? 0) > 0)) {
        throw new Error("ADD AT LEAST ONE QUOTATION ITEM WITH UNITS GREATER THAN ZERO");
      }
      const payload = {
        ...values,
        corporateAccountId: values.partyType === "CORPORATE" ? values.corporateAccountId : undefined,
        customerId: values.partyType === "INDIVIDUAL" ? values.customerId : undefined,
        items: quotationRows.map((row) => ({
          sortOrder: row.sortOrder,
          description: row.description,
          modelLabel: row.modelLabel,
          colorLabel: row.colorLabel,
          modelCodes: row.modelCodes,
          unitPrice: row.unitPrice,
          salesTax: row.salesTax,
          nevLevy: row.nevLevy,
          totalPrice: row.totalPrice,
          quantity: row.quantity,
          lineTotal: row.lineTotal,
        })),
      };
      return editingQuotation
        ? (await api.patch(`/quotations/${editingQuotation.id}`, payload)).data
        : (await api.post("/quotations", payload)).data;
    },
    onSuccess: async () => {
      message.success(editingQuotation ? "Quotation updated" : "Quotation saved");
      await queryClient.invalidateQueries({ queryKey: ["quotations"] });
      resetQuotationEditor();
    },
    onError: (err: any) => {
      if (applyApiFieldErrors(form, err)) {
        message.error("FIX THE HIGHLIGHTED QUOTATION FIELDS");
        return;
      }
      message.error(getApiErrorMessage(err, editingQuotation ? "Failed to update quotation" : "Failed to save quotation"));
    },
  });

  const totalUnits = quotationRows.reduce((sum, row) => sum + row.quantity, 0);
  const grandTotal = quotationRows.reduce((sum, row) => sum + row.lineTotal, 0);

  const openQuotationForEdit = (quotation: any) => {
    setEditingQuotation(quotation);
    form.setFieldsValue({
      partyType: quotation.customer?.id ? "INDIVIDUAL" : quotation.corporateAccount?.id ? "CORPORATE" : "MANUAL",
      customerId: quotation.customer?.id,
      corporateAccountId: quotation.corporateAccount?.id,
      referenceNumber: quotation.referenceNumber ?? quotation.quotationNumber,
      quotationDate: toLocalDateInputValue(quotation.quotationDate) || currentLocalDateInputValue(),
      validUntil: toLocalDateInputValue(quotation.validUntil),
      recipientLine1: quotation.recipientLine1,
      recipientLine2: quotation.recipientLine2,
      recipientLine3: quotation.recipientLine3,
      recipientLine4: quotation.recipientLine4,
      recipientCity: quotation.recipientCity,
      introText: quotation.introText,
      paymentTerms: quotation.paymentTerms,
      deliveryTerms: quotation.deliveryTerms,
      warrantyTerms: quotation.warrantyTerms,
      taxTerms: quotation.taxTerms,
      exemptionNote: quotation.exemptionNote,
      footerTitle: quotation.footerTitle,
      footerSubtitle: quotation.footerSubtitle,
    });
    setQuotationRows(
      attachQuotationRowModelCodes(
        normalizeQuotationRows(
          (quotation.items ?? []).map((item: any, index: number) => ({
            modelCodes: [],
            key: `${item.modelLabel}-${index}`,
            sortOrder: Number(item.sortOrder ?? index),
            description: String(item.description ?? ""),
            modelLabel: String(item.modelLabel ?? ""),
            colorLabel: String(item.colorLabel ?? ""),
          unitPrice: Number(item.unitPrice ?? 0),
          salesTax: Number(item.salesTax ?? 0),
          nevLevy: Number(item.nevLevy ?? 0),
          totalPrice: Number(item.totalPrice ?? 0),
            quantity: Number(item.quantity ?? 0),
            lineTotal: Number(item.lineTotal ?? 0),
          })),
        ),
        defaultQuotationRows,
      ),
    );
  };

  const applyCorporateRecipient = (corporateAccountId?: string) => {
    const account = (accounts ?? []).find((candidate: any) => candidate.id === corporateAccountId);
    if (!account) return;
    form.setFieldsValue({
      recipientLine1: account.companyName ?? "",
      recipientLine2: account.contactPerson ? `ATTN: ${account.contactPerson}` : "",
      recipientLine3: account.address ?? "",
    });
  };

  const applyIndividualRecipient = (customerId?: string) => {
    const customer = (customers ?? []).find((candidate: any) => candidate.id === customerId);
    if (!customer) return;
    const relation = parseStoredCustomerRelation(customer.fatherName);
    form.setFieldsValue({
      recipientLine1: customer.name ?? "",
      recipientLine2: relation.relationName ? `${relation.relationType} ${relation.relationName}` : "",
      recipientLine3: customer.permanentAddress ?? "",
      recipientLine4: [customer.contactNumber, customer.cnic].filter(Boolean).join(" | "),
      recipientCity: "",
    });
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card
        title={editingQuotation ? `Update Quotation${editingQuotation.quotationNumber ? ` - ${editingQuotation.quotationNumber}` : ""}` : "Create Quotation"}
        extra={editingQuotation ? <Button onClick={resetQuotationEditor}>New Quotation</Button> : null}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={getQuotationFormDefaults()}
          onFinish={(values: any) => saveQuotation.mutate(values)}
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message="Quotation prints in A4 format and is ready to open, print, or share as a PDF."
          />
          <Row gutter={12}>
            <Col xs={24} md={6}>
              <Form.Item name="partyType" label="Quotation For" rules={[{ required: true }]}>
                <Select options={[{ value: "CORPORATE" }, { value: "INDIVIDUAL" }, { value: "MANUAL", label: "SINGLE NAME / MANUAL" }]} />
              </Form.Item>
            </Col>
            {partyType === "CORPORATE" ? (
              <Col xs={24} md={8}>
                <Form.Item name="corporateAccountId" label="Corporate Customer">
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    options={(accounts ?? []).map((account: any) => ({ label: buildCorporateAccountSearchLabel(account), value: account.id }))}
                    onChange={(value) => applyCorporateRecipient(value)}
                  />
                </Form.Item>
              </Col>
            ) : partyType === "MANUAL" ? (
              <Col xs={24} md={8}>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 24 }}
                  message="Single-name quotation"
                  description="Use Recipient Line 1 for the name only. Customer or corporate selection is not required."
                />
              </Col>
            ) : (
              <Col xs={24} md={8}>
                <Form.Item name="customerId" label="Individual Customer">
                  <Space.Compact style={{ width: "100%" }}>
                    <Select
                      style={{ width: "100%" }}
                      allowClear
                      showSearch
                      optionFilterProp="label"
                      onSearch={(value) => setCustomerSearch(value)}
                      options={customerOptions(customers ?? [])}
                      onChange={(value) => applyIndividualRecipient(value)}
                    />
                    <QuickAddCustomerButton onCreated={() => refetchCustomers()} />
                  </Space.Compact>
                </Form.Item>
              </Col>
            )}
            <Col xs={24} md={8}><Form.Item name="referenceNumber" label="Reference Number"><Input placeholder="AUTO OR CUSTOM REFERENCE" /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="quotationDate" label="Quotation Date" rules={[{ required: true }]}><Input type="date" /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="validUntil" label="Valid Until"><Input type="date" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={8}><Form.Item name="recipientLine1" label={partyType === "MANUAL" ? "Name" : "Recipient Line 1"} rules={[{ required: true, message: partyType === "MANUAL" ? "Name is required" : "Recipient line 1 is required" }]}><Input placeholder={partyType === "MANUAL" ? "Single Name" : undefined} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="recipientLine2" label="Recipient Line 2"><Input /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="recipientLine3" label="Recipient Line 3"><Input /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={8}><Form.Item name="recipientLine4" label="Recipient Line 4"><Input /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="recipientCity" label="City / Final Line"><Input /></Form.Item></Col>
          </Row>
          <Form.Item name="introText" label="Intro Text"><Input.TextArea rows={2} /></Form.Item>

          <Table
            bordered
            size="small"
            className="quotation-matrix"
            pagination={false}
            rowKey="key"
            dataSource={quotationRows}
            columns={[
              { title: "Model", dataIndex: "modelLabel" },
              { title: "Colors", dataIndex: "colorLabel", width: 170, render: (value: string) => value || "-" },
              {
                title: "Unit Price",
                dataIndex: "unitPrice",
                width: 160,
                align: "right",
                render: (value: number) => formatWholeAmount(value),
              },
              {
                title: "Sales Tax",
                dataIndex: "salesTax",
                width: 160,
                align: "right",
                render: (value: number) => formatWholeAmount(value),
              },
              {
                title: "NEV Levy",
                dataIndex: "nevLevy",
                width: 150,
                align: "right",
                render: (value: number) => formatWholeAmount(value),
              },
              { title: "Total", dataIndex: "totalPrice", width: 150, align: "right", render: (value: number) => formatWholeAmount(value) },
              {
                title: "Units",
                dataIndex: "quantity",
                width: 110,
                align: "right",
                render: (_: any, row: QuotationCatalogRow) => (
                  <InputNumber
                    min={0}
                    precision={0}
                    controls={false}
                    value={row.quantity}
                    onChange={(value) =>
                      setQuotationRows((prev) =>
                        normalizeQuotationRows(
                          prev.map((candidate) => (candidate.key === row.key ? { ...candidate, quantity: Number(value ?? 0) } : candidate)),
                        ),
                      )
                    }
                  />
                ),
              },
              { title: "Line Total", dataIndex: "lineTotal", width: 170, align: "right", render: (value: number) => formatWholeAmount(value) },
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={6}>
                  <Text strong>Total</Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">
                  <Text strong>{formatWholeAmount(totalUnits)}</Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={2} align="right">
                  <Text strong>{formatWholeAmount(grandTotal)}</Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />

          <Row gutter={12} style={{ marginTop: 12 }}>
            <Col xs={24} md={6}><Form.Item label="Total Units"><InputNumber value={totalUnits} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item label="Grand Total"><InputNumber value={grandTotal} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>

          <Row gutter={12}>
            <Col xs={24} md={12}><Form.Item name="paymentTerms" label="Payment Terms"><Input.TextArea rows={3} /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="deliveryTerms" label="Delivery Terms"><Input.TextArea rows={3} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={12}><Form.Item name="warrantyTerms" label="Warranty Terms"><Input.TextArea rows={5} /></Form.Item></Col>
            <Col xs={24} md={12}><Form.Item name="taxTerms" label="Taxes & Duties"><Input.TextArea rows={5} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={12}><Form.Item name="exemptionNote" label="Exemption Note"><Input /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="footerTitle" label="Footer Title"><Input /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="footerSubtitle" label="Footer Subtitle"><Input /></Form.Item></Col>
          </Row>
          <div className="purchase-order-actions">
            <Button type="primary" htmlType="submit" loading={saveQuotation.isPending}>{editingQuotation ? "Update Quotation" : "Save Quotation"}</Button>
          </div>
        </Form>
      </Card>

      <Card title="Quotation Register">
        <Table
          rowKey="id"
          dataSource={quotations ?? []}
          columns={[
            { title: "Quotation", dataIndex: "quotationNumber" },
            { title: "Reference", dataIndex: "referenceNumber", render: (value: string) => value || "-" },
            { title: "Date", dataIndex: "quotationDate", render: (value: string) => toLocalDateInputValue(value) || "-" },
            { title: "Party", render: (_: any, row: any) => row.customer?.name ?? row.corporateAccount?.companyName ?? "-" },
            { title: "Recipient", render: (_: any, row: any) => [row.recipientLine1, row.recipientLine2, row.recipientCity].filter(Boolean).join(" | ") || "-" },
            { title: "Units", render: (_: any, row: any) => formatWholeAmount((row.items ?? []).reduce((sum: number, item: any) => sum + Number(item.quantity ?? 0), 0)) },
            { title: "Amount", render: (_: any, row: any) => formatWholeAmount((row.items ?? []).reduce((sum: number, item: any) => sum + Number(item.lineTotal ?? 0), 0)) },
            { title: "Created By", render: (_: any, row: any) => row.createdBy?.name ?? "-" },
            {
              title: "Actions",
              render: (_: any, row: any) => (
                <Space>
                  <Button size="small" onClick={() => openQuotationForEdit(row)}>Edit</Button>
                  <Button
                    size="small"
                    type="primary"
                    onClick={() =>
                      openPrintDialog({
                        title: row.quotationNumber ? `Quotation ${row.quotationNumber}` : "Quotation PDF",
                        subtitle: row.customer?.name ?? row.corporateAccount?.companyName ?? "Open or share the quotation PDF.",
                        note: "This quotation is prepared in A4 format and can be opened, printed from the viewer, or shared as a PDF.",
                        mode: "pdf",
                        options: [
                          buildEntityPrintOption({
                            key: `quotation-${row.id}`,
                            label: "Quotation A4",
                            description: "Official quotation PDF with current circular pricing.",
                            entity: "quotation",
                            id: row.id,
                            fallbackMessage: "Failed to load quotation PDF",
                            fileName: `quotation-${row.quotationNumber ?? row.id}.pdf`,
                          }),
                        ],
                      })
                    }
                  >
                    PDF
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      {printDialogNode}
    </Space>
  );
}

function CorporateSales() {
  const [form] = Form.useForm();
  const [accountForm] = Form.useForm();
  const [invoicePaymentForm] = Form.useForm();
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [doModalOpen, setDoModalOpen] = useState(false);
  const [flowModalOpen, setFlowModalOpen] = useState(false);
  const [selectedCorporateOrderId, setSelectedCorporateOrderId] = useState<string>();
  const [editingCorporateAccount, setEditingCorporateAccount] = useState<any | null>(null);
  const [invoicePaymentTarget, setInvoicePaymentTarget] = useState<any | null>(null);
  const [corporateDoNumber, setCorporateDoNumber] = useState("");
  const [corporateReceivePlan, setCorporateReceivePlan] = useState<Record<string, number>>({});
  const [generatedCorporateUnits, setGeneratedCorporateUnits] = useState<Array<{ modelId: string; modelName: string; engineNumber: string; chassisNumber: string }>>([]);
  const [corporateDoUnitErrors, setCorporateDoUnitErrors] = useState<Record<number, { engineNumber?: string; chassisNumber?: string }>>({});
  const [corporateDoSectionError, setCorporateDoSectionError] = useState("");
  const [corporatePipelineSearch, setCorporatePipelineSearch] = useState("");
  const corporateCreditAccountSyncRef = useRef<string | null>(null);

  const { data: models } = useModels();
  const { data: accounts, refetch: refetchAccounts } = useQuery({ queryKey: ["corp-accounts"], queryFn: async () => (await api.get("/masters/corporate-accounts")).data });
  const { data: rows, refetch } = useQuery({ queryKey: ["corporate"], queryFn: async () => (await api.get("/corporate-sales")).data });
  const corporateQuantities = Form.useWatch("quantities", form) ?? {};
  const discount = Number(Form.useWatch("discount", form) ?? 0);
  const selectedCorporateAccountId = Form.useWatch("corporateAccountId", form);
  const corporatePaymentMode = String(Form.useWatch("corporatePaymentMode", form) ?? "STANDARD");
  const accountCreditEnabled = Boolean(Form.useWatch("approvedCreditEnabled", accountForm));
  const corporateRows = useMemo(
    () =>
      [...(models ?? [])]
        .sort((a: any, b: any) => {
          const priceDelta = Number(a?.salePrice ?? 0) - Number(b?.salePrice ?? 0);
          if (priceDelta !== 0) return priceDelta;
          return getModelDisplayName(a).localeCompare(getModelDisplayName(b));
        })
        .map((model: any, index: number) => {
          const quantity = Math.max(0, Math.floor(Number((corporateQuantities as Record<string, number>)[model.id] ?? 0)));
          const unitPrice = Number(model?.salePrice ?? 0);
          return {
            key: model.id,
            sr: index + 1,
            modelId: model.id,
            modelName: getModelDisplayName(model),
            stockDetail: getModelStockSummary(model),
            quantity,
            unitPrice,
            amount: quantity * unitPrice,
          };
        }),
    [corporateQuantities, models],
  );
  const gross = corporateRows.reduce((sum, row) => sum + row.amount, 0);
  const totalQty = corporateRows.reduce((sum, row) => sum + row.quantity, 0);
  const discountPerUnit = totalQty > 0 ? discount / totalQty : 0;
  const net = Math.max(gross - discount, 0);
  const selectedCorporateAccount = useMemo(
    () => (accounts ?? []).find((account: any) => account.id === selectedCorporateAccountId) ?? null,
    [accounts, selectedCorporateAccountId],
  );
  const projectedCreditExposure = Number(selectedCorporateAccount?.exposure?.outstanding ?? 0) + (corporatePaymentMode === "APPROVED_CREDIT" ? net : 0);
  const approvedCreditLimit = Number(selectedCorporateAccount?.approvedCreditLimit ?? 0);
  const projectedCreditUtilization = approvedCreditLimit > 0 ? (projectedCreditExposure / approvedCreditLimit) * 100 : 0;
  const selectedCorporateOrder = useMemo(
    () => (rows ?? []).find((row: any) => row.id === selectedCorporateOrderId) ?? null,
    [rows, selectedCorporateOrderId],
  );
  useEffect(() => {
    if (!selectedCorporateAccountId || !selectedCorporateAccount) {
      corporateCreditAccountSyncRef.current = null;
      return;
    }
    if (corporateCreditAccountSyncRef.current === String(selectedCorporateAccountId)) return;
    corporateCreditAccountSyncRef.current = String(selectedCorporateAccountId);
    const nextMode = selectedCorporateAccount.approvedCreditEnabled ? "APPROVED_CREDIT" : "STANDARD";
    form.setFieldsValue({
      corporatePaymentMode: nextMode,
      approvedCreditDays: Number(selectedCorporateAccount.approvedCreditDays ?? 30),
    });
  }, [selectedCorporateAccountId, selectedCorporateAccount, form]);
  const filteredCorporateRows = useMemo(() => {
    const search = corporatePipelineSearch.trim().toUpperCase();
    if (!search) return rows ?? [];
    return (rows ?? []).filter((row: any) =>
      [
        row?.requestNumber,
        row?.poNumber,
        row?.status,
        row?.corporateAccount?.companyName,
        row?.corporateAccount?.contactPerson,
        row?.corporateAccount?.phone,
        row?.corporateAccount?.ntn,
        row?.corporateAccount?.cnicOrNtn,
        ...(row?.invoices ?? []).map((invoice: any) => invoice?.invoiceNumber),
      ]
        .filter(Boolean)
        .some((value) => String(value).toUpperCase().includes(search)),
    );
  }, [corporatePipelineSearch, rows]);
  const corporatePendingRows = useMemo(
    () =>
      (selectedCorporateOrder?.items ?? []).map((item: any) => {
        const ordered = Number(item.quantity ?? 0);
        const received = (selectedCorporateOrder?.units ?? []).filter((unit: any) => unit.modelId === item.modelId).length;
        const pending = Math.max(ordered - received, 0);
        return {
          modelId: item.modelId,
          modelName: item.model ? getModelDisplayName(item.model) : item.modelName ?? item.modelLabel ?? item.modelId,
          stockDetail: item.model ? getModelStockSummary(item.model) : "",
          ordered,
          received,
          pending,
        };
      }),
    [selectedCorporateOrder],
  );

  const focusCorporateDoField = (index: number, field: "engineNumber" | "chassisNumber") => {
    window.requestAnimationFrame(() => {
      document.getElementById(`corporate-do-unit-${index}-${field}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const applyCorporateDoUnitErrors = (
    nextErrors: Record<number, { engineNumber?: string; chassisNumber?: string }>,
    nextMessage: string,
  ) => {
    setCorporateDoUnitErrors(nextErrors);
    setCorporateDoSectionError(nextMessage);
    const firstEntry = Object.entries(nextErrors)[0];
    const firstField = firstEntry ? (Object.keys(firstEntry[1])[0] as "engineNumber" | "chassisNumber" | undefined) : undefined;
    if (firstEntry && firstField) {
      focusCorporateDoField(Number(firstEntry[0]), firstField);
    }
  };

  const resetCorporateDoDraft = () => {
    setCorporateDoNumber("");
    setCorporateReceivePlan({});
    setGeneratedCorporateUnits([]);
    setCorporateDoUnitErrors({});
    setCorporateDoSectionError("");
  };

  const normalizeCorporateUnitWorkflowStatus = (status: string) => {
    if (status === "DELIVERED_TO_CUSTOMER") return "DELIVERED_TO_CUSTOMER";
    return "DELIVERED_TO_DEALERSHIP";
  };

  const getCorporateUnitStatusColor = (status: string) => {
    if (normalizeCorporateUnitWorkflowStatus(status) === "DELIVERED_TO_CUSTOMER") return "green";
    return "blue";
  };

  const getCorporateOrderStatusColor = (status: string) => {
    if (status === "CLOSED") return "green";
    if (status === "DELIVERED_TO_CUSTOMER") return "cyan";
    if (status === "DELIVERED_TO_DEALERSHIP") return "blue";
    if (status === "APPROVED_BY_AHL") return "gold";
    if (status === "SUBMITTED_TO_AHL") return "orange";
    return "default";
  };

  const getCorporateRiskColor = (riskLevel: string) => {
    if (riskLevel === "CRITICAL") return "red";
    if (riskLevel === "HIGH") return "volcano";
    if (riskLevel === "MEDIUM") return "gold";
    return "green";
  };

  const getNextCorporateUnitStatus = (status: string) => {
    if (normalizeCorporateUnitWorkflowStatus(status) === "DELIVERED_TO_CUSTOMER") return null;
    return "DELIVERED_TO_CUSTOMER";
  };

  const canMarkCorporateUnitDelivered = (status: string) => {
    return getNextCorporateUnitStatus(status) === "DELIVERED_TO_CUSTOMER";
  };

  const getCorporateUnitStatusLabel = (status: string) => {
    return normalizeCorporateUnitWorkflowStatus(status).replaceAll("_", " ");
  };

  const getCorporateUnitActionLabel = (status: string) => {
    return canMarkCorporateUnitDelivered(status) ? "Mark Delivered" : "";
  };

  const create = useMutation({
    mutationFn: async (v: any) =>
      api.post("/corporate-sales", {
        poDate: currentLocalDateInputValue(),
        discount: Number(v.discount || 0),
        corporateAccountId: v.corporateAccountId,
        poNumber: v.poNumber,
        paymentMode: v.paymentMode,
        ...(v.paymentMode === "APPROVED_CREDIT" ? { approvedCreditDays: Number(v.approvedCreditDays ?? 30) } : {}),
        items: (v.items ?? []).map((it: any) => ({ modelId: it.modelId, quantity: Number(it.quantity) })),
        ...(v.payment ? { payment: v.payment } : {}),
      }),
    onSuccess: async () => {
      message.success("Corporate request created");
      form.resetFields();
      form.setFieldsValue(getCorporateRequestFormDefaults());
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to create corporate request"));
    },
  });
  const updateStatus = useMutation({
    mutationFn: async (v: any) => api.patch(`/corporate-sales/${v.id}/status`, { status: v.status }),
    onSuccess: async (_resp: any, vars: any) => {
      message.success(vars?.successMessage ?? "Corporate order updated");
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to update corporate order"));
    },
  });
  const addCorporateDo = useMutation({
    mutationFn: async (v: any) => (await api.post(`/corporate-sales/${v.id}/delivery-orders`, v.payload)).data,
    onSuccess: async () => {
      message.success("Corporate DO saved");
      resetCorporateDoDraft();
      setDoModalOpen(false);
      await refetch();
    },
    onError: (err: any) => {
      const unitErrors = Array.isArray(err?.response?.data?.unitErrors) ? err.response.data.unitErrors : [];
      if (unitErrors.length > 0) {
        const nextErrors = unitErrors.reduce((acc: Record<number, { engineNumber?: string; chassisNumber?: string }>, row: any) => {
          const index = Number(row?.index);
          if (Number.isNaN(index)) return acc;
          acc[index] = { ...(acc[index] ?? {}), ...(row?.fields ?? {}) };
          return acc;
        }, {});
        applyCorporateDoUnitErrors(nextErrors, String(err?.response?.data?.message ?? "FIX THE HIGHLIGHTED RECEIVING ENTRIES"));
        return;
      }
      message.error(getApiErrorMessage(err, "Failed to save corporate DO"));
    },
  });
  const updateCorporateUnitStatus = useMutation({
    mutationFn: async (v: any) => api.patch(`/corporate-sales/${v.saleId}/units/${v.unitId}/status`, v.payload),
    onSuccess: async (_resp: any, vars: any) => {
      message.success(vars?.successMessage ?? "Corporate unit updated");
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to update corporate unit"));
    },
  });

  const markCorporateUnitDelivered = (sale: any, unit: any) => {
    if (!canMarkCorporateUnitDelivered(String(unit.status ?? ""))) return;
    updateCorporateUnitStatus.mutate({
      saleId: sale.id,
      unitId: unit.id,
      payload: { status: "DELIVERED_TO_CUSTOMER" },
      successMessage: "Corporate unit delivered to customer",
    });
  };

  const addCorporateAccount = useMutation({
    mutationFn: async (v: any) =>
      (
        await (editingCorporateAccount
          ? api.patch(`/masters/corporate-accounts/${editingCorporateAccount.id}`, v)
          : api.post("/masters/corporate-accounts", v))
      ).data,
    onSuccess: async (created: any) => {
      message.success(editingCorporateAccount ? "Corporate customer updated" : "Corporate customer added");
      setAccountModalOpen(false);
      setEditingCorporateAccount(null);
      accountForm.resetFields();
      await refetchAccounts();
      corporateCreditAccountSyncRef.current = null;
      form.setFieldValue("corporateAccountId", created.id);
      form.setFieldsValue({
        corporatePaymentMode: created.approvedCreditEnabled ? "APPROVED_CREDIT" : "STANDARD",
        approvedCreditDays: Number(created.approvedCreditDays ?? 30),
      });
    },
    onError: (err: any) => message.error(err?.response?.data?.message ?? err?.message ?? "Failed to save corporate customer"),
  });
  const generateCorporateInvoice = useMutation({
    mutationFn: async (saleId: string) => (await api.post(`/corporate-sales/${saleId}/invoices/generate`, {})).data,
    onSuccess: async () => {
      message.success("Corporate credit invoice generated. Due date is based on delivery date plus approved credit days.");
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to generate corporate invoice"));
    },
  });
  const shareCorporateInvoice = useMutation({
    mutationFn: async (invoiceId: string) => (await api.post(`/corporate-invoices/${invoiceId}/share`, {})).data,
    onSuccess: async () => {
      message.success("Corporate invoice shared. Reminder deadline remains based on delivery date.");
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to share corporate invoice"));
    },
  });
  const receiveCorporatePayment = useMutation({
    mutationFn: async (values: any) => (await api.post(`/corporate-invoices/${values.invoiceId}/payments`, values.payload)).data,
    onSuccess: async () => {
      message.success("Corporate collection received");
      setInvoicePaymentTarget(null);
      invoicePaymentForm.resetFields();
      await refetch();
    },
    onError: (err: any) => {
      message.error(getApiErrorMessage(err, "Failed to receive corporate payment"));
    },
  });

  const submitCorporateOrder = (values: any) => {
    const items = corporateRows
      .filter((row) => row.quantity > 0)
      .map((row) => ({ modelId: row.modelId, quantity: row.quantity }));

    if (items.length === 0) {
      message.error("Enter quantity for at least one model");
      return;
    }

    if (values.corporatePaymentMode === "APPROVED_CREDIT") {
      const accountName = selectedCorporateAccount?.companyName ?? "this corporate customer";
      if (!selectedCorporateAccount?.approvedCreditEnabled) {
        message.error(`Credit sale blocked: enable approved credit terms for ${accountName} first.`);
        if (selectedCorporateAccount) openCorporateAccountModal(selectedCorporateAccount);
        return;
      }
      if (approvedCreditLimit <= 0) {
        message.error(`Credit sale blocked: set an approved credit limit for ${accountName}.`);
        openCorporateAccountModal(selectedCorporateAccount);
        return;
      }
      if (projectedCreditExposure > approvedCreditLimit) {
        message.error(`Credit sale blocked: projected exposure PKR ${formatAmount(projectedCreditExposure)} exceeds the approved limit PKR ${formatAmount(approvedCreditLimit)}.`);
        return;
      }
    }

    create.mutate({
      ...values,
      items,
      paymentMode: values.corporatePaymentMode,
      approvedCreditDays: values.corporatePaymentMode === "APPROVED_CREDIT" ? Number(values.approvedCreditDays ?? selectedCorporateAccount?.approvedCreditDays ?? 30) : undefined,
      payment: values.corporatePaymentMode === "APPROVED_CREDIT" ? null : buildPaymentProcedure(values, net),
    });
  };

  const openCorporateAccountModal = (record?: any) => {
    setEditingCorporateAccount(record ?? null);
    setAccountModalOpen(true);
    accountForm.setFieldsValue(
      record
        ? {
            companyName: record.companyName,
            contactPerson: record.contactPerson,
            ntn: record.ntn ?? record.cnicOrNtn,
            phone: record.phone,
            address: record.address,
            agreementNotes: record.agreementNotes,
            approvedCreditEnabled: Boolean(record.approvedCreditEnabled),
            approvedCreditDays: Number(record.approvedCreditDays ?? 30),
            approvedCreditLimit: Number(record.approvedCreditLimit ?? 0),
            creditSource: record.creditSource ?? "BOTH",
            riskNotes: record.riskNotes,
            reminderLeadDays: Number(record.reminderLeadDays ?? 7),
          }
        : {
            approvedCreditEnabled: false,
            approvedCreditDays: 30,
            approvedCreditLimit: 0,
            creditSource: "BOTH",
            reminderLeadDays: 7,
          },
    );
  };

  const openCorporateDoModal = (record: any) => {
    setSelectedCorporateOrderId(record.id);
    resetCorporateDoDraft();
    setDoModalOpen(true);
  };

  const openCorporateFlowModal = (record: any) => {
    setSelectedCorporateOrderId(record.id);
    setFlowModalOpen(true);
  };

  const openCorporatePaymentModal = (invoice: any) => {
    setInvoicePaymentTarget(invoice);
    invoicePaymentForm.setFieldsValue({
      amount: Number(invoice.outstandingAmount ?? 0),
      method: "BANK_TRANSFER",
      referenceNumber: "",
      bankName: "",
      notes: "",
    });
  };

  const generateCorporateReceiveRows = () => {
    if (!selectedCorporateOrder) {
      message.error("Select a corporate order first");
      return;
    }
    if (!corporateDoNumber.trim()) {
      message.error("Enter DO number first");
      return;
    }
    const nextRows: Array<{ modelId: string; modelName: string; engineNumber: string; chassisNumber: string }> = [];
    for (const row of corporatePendingRows) {
      const qty = Math.max(0, Math.floor(Number(corporateReceivePlan[row.modelId] ?? 0)));
      if (qty > row.pending) {
        message.error(`Receive qty exceeds pending for ${row.modelName}`);
        return;
      }
      for (let index = 0; index < qty; index += 1) {
        nextRows.push({
          modelId: row.modelId,
          modelName: row.modelName,
          engineNumber: "",
          chassisNumber: "",
        });
      }
    }
    if (nextRows.length === 0) {
      message.error("Enter receive qty greater than zero");
      return;
    }
    setCorporateDoUnitErrors({});
    setCorporateDoSectionError("");
    setGeneratedCorporateUnits(nextRows);
  };

  const saveCorporateDo = () => {
    if (!selectedCorporateOrder) return;
    const nextErrors: Record<number, { engineNumber?: string; chassisNumber?: string }> = {};
    const engineSet = new Map<string, number[]>();
    const chassisSet = new Map<string, number[]>();
    generatedCorporateUnits.forEach((row, index) => {
      const engineNumber = String(row.engineNumber ?? "").trim().toUpperCase();
      const chassisNumber = String(row.chassisNumber ?? "").trim().toUpperCase();
      if (!engineNumber) {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), engineNumber: "ENGINE NUMBER IS REQUIRED" };
      }
      if (!chassisNumber) {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), chassisNumber: "CHASSIS NUMBER IS REQUIRED" };
      }
      if (engineNumber) {
        engineSet.set(engineNumber, [...(engineSet.get(engineNumber) ?? []), index]);
      }
      if (chassisNumber) {
        chassisSet.set(chassisNumber, [...(chassisSet.get(chassisNumber) ?? []), index]);
      }
    });
    for (const [engineNumber, indexes] of engineSet.entries()) {
      if (indexes.length < 2) continue;
      indexes.forEach((index) => {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), engineNumber: `ENGINE NUMBER ${engineNumber} IS DUPLICATE IN THIS LIST` };
      });
    }
    for (const [chassisNumber, indexes] of chassisSet.entries()) {
      if (indexes.length < 2) continue;
      indexes.forEach((index) => {
        nextErrors[index] = { ...(nextErrors[index] ?? {}), chassisNumber: `CHASSIS NUMBER ${chassisNumber} IS DUPLICATE IN THIS LIST` };
      });
    }
    if (Object.keys(nextErrors).length > 0) {
      applyCorporateDoUnitErrors(nextErrors, "FIX THE HIGHLIGHTED RECEIVING ENTRIES");
      return;
    }
    setCorporateDoUnitErrors({});
    setCorporateDoSectionError("");
    addCorporateDo.mutate({
      id: selectedCorporateOrder.id,
      payload: {
        doNumber: corporateDoNumber,
        units: generatedCorporateUnits.map((row) => ({
          modelId: row.modelId,
          engineNumber: row.engineNumber,
          chassisNumber: row.chassisNumber,
        })),
      },
    });
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card
        title="Corporate Credit Setup"
        extra={<Button onClick={() => openCorporateAccountModal()}>+ New Corporate Customer</Button>}
      >
        <Table
          size="small"
          rowKey="id"
          pagination={false}
          dataSource={accounts ?? []}
          columns={[
            { title: "Company", render: (_: any, row: any) => row.companyName },
            { title: "Contact", render: (_: any, row: any) => row.contactPerson },
            { title: "Phone", dataIndex: "phone", width: 140 },
            {
              title: "Credit",
              width: 140,
              render: (_: any, row: any) => (
                <Tag color={row.approvedCreditEnabled ? "green" : "default"}>
                  {row.approvedCreditEnabled ? `${row.approvedCreditDays} DAYS` : "STANDARD ONLY"}
                </Tag>
              ),
            },
            {
              title: "Source",
              width: 140,
              render: (_: any, row: any) => row.creditSourceLabel || "-",
            },
            {
              title: "Limit",
              width: 140,
              render: (_: any, row: any) => formatAmount(Number(row.approvedCreditLimit ?? 0)),
            },
            {
              title: "Exposure",
              width: 140,
              render: (_: any, row: any) => formatAmount(Number(row.exposure?.outstanding ?? 0)),
            },
            {
              title: "Overdue",
              width: 140,
              render: (_: any, row: any) => formatAmount(Number(row.exposure?.overdueAmount ?? 0)),
            },
            {
              title: "Utilization",
              width: 120,
              render: (_: any, row: any) => `${Math.round(Number(row.exposure?.utilizationPercent ?? 0))}%`,
            },
            {
              title: "Risk",
              width: 120,
              render: (_: any, row: any) => (
                <Tag color={getCorporateRiskColor(String(row.exposure?.riskLevel ?? "LOW"))}>
                  {String(row.exposure?.riskLevel ?? "LOW")}
                </Tag>
              ),
            },
            {
              title: "Actions",
              width: 110,
              render: (_: any, row: any) => (
                <Button size="small" onClick={() => openCorporateAccountModal(row)}>
                  Edit
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Card title="Corporate Request" extra={<Button onClick={() => openCorporateAccountModal()}>+ New Corporate Customer</Button>}>
        <Form
          form={form}
          layout="vertical"
          onFinish={submitCorporateOrder}
          initialValues={getCorporateRequestFormDefaults()}
        >
          <Row gutter={12}>
            <Col span={8}><Form.Item name="corporateAccountId" label="Corporate Customer" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" options={(accounts ?? []).map((a: any) => ({ label: buildCorporateAccountSearchLabel(a), value: a.id }))} /></Form.Item></Col>
            <Col span={8}><Form.Item name="discount" label="Discount"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>

          {selectedCorporateAccount ? (
            <Alert
              type={selectedCorporateAccount.approvedCreditEnabled ? "info" : "warning"}
              showIcon
              style={{ marginBottom: 16 }}
              action={
                <Button size="small" onClick={() => openCorporateAccountModal(selectedCorporateAccount)}>
                  {selectedCorporateAccount.approvedCreditEnabled ? "Edit Credit Terms" : "Enable Credit Terms"}
                </Button>
              }
              message={
                selectedCorporateAccount.approvedCreditEnabled
                  ? `Approved credit available: ${selectedCorporateAccount.approvedCreditDays} days | Limit PKR ${formatAmount(Number(selectedCorporateAccount.approvedCreditLimit ?? 0))} | Current exposure PKR ${formatAmount(Number(selectedCorporateAccount.exposure?.outstanding ?? 0))}`
                  : "Credit sale is locked for this customer until approved credit terms are enabled."
              }
              description={
                selectedCorporateAccount.approvedCreditEnabled
                  ? `Source: ${selectedCorporateAccount.creditSourceLabel || "BOTH"} | Due next 7 days PKR ${formatAmount(Number(selectedCorporateAccount.exposure?.dueNext7Amount ?? 0))} | Overdue PKR ${formatAmount(Number(selectedCorporateAccount.exposure?.overdueAmount ?? 0))}`
                  : "Use Enable Credit Terms to set days and limit before making a corporate credit order."
              }
            />
          ) : null}

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="corporatePaymentMode" label="Settlement Type" rules={[{ required: true }]}>
                <Select
                  options={CORPORATE_PAYMENT_MODE_OPTIONS.map((option) => ({
                    ...option,
                    label:
                      option.value === "APPROVED_CREDIT" && !selectedCorporateAccount?.approvedCreditEnabled
                        ? "Approved Credit (enable customer terms first)"
                        : option.label,
                    disabled: option.value === "APPROVED_CREDIT" && !selectedCorporateAccount?.approvedCreditEnabled,
                  }))}
                />
              </Form.Item>
            </Col>
            {corporatePaymentMode === "APPROVED_CREDIT" ? (
              <Col span={16}>
                <Card size="small" style={{ marginBottom: 16 }}>
                  <Space wrap size={16}>
                    <Text strong>{`Projected Exposure: PKR ${formatAmount(projectedCreditExposure)}`}</Text>
                    <Text>{`Limit: PKR ${formatAmount(approvedCreditLimit)}`}</Text>
                    <Text>{`Utilization: ${Math.round(projectedCreditUtilization)}%`}</Text>
                    <Tag color={projectedCreditUtilization > 100 ? "red" : projectedCreditUtilization >= 80 ? "gold" : "green"}>
                      {projectedCreditUtilization > 100 ? "LIMIT BREACH RISK" : projectedCreditUtilization >= 80 ? "HIGH UTILIZATION" : "WITHIN LIMIT"}
                    </Tag>
                  </Space>
                </Card>
              </Col>
            ) : null}
          </Row>

          {corporatePaymentMode === "APPROVED_CREDIT" ? (
            <Space direction="vertical" style={{ width: "100%" }}>
              <Card size="small" style={{ marginBottom: 0 }}>
                <Row gutter={12}>
                  <Col span={10}><Form.Item name="poNumber" label="Purchase Order No" rules={[{ required: true }]}><Input /></Form.Item></Col>
                  <Col span={7}><Form.Item name="poDate" label="Purchase Order Date" rules={[{ required: true }]}><Input type="date" disabled /></Form.Item></Col>
                  <Col span={7}><Form.Item name="approvedCreditDays" label="Credit Days For This Order" rules={[{ required: true }]}><InputNumber min={1} max={365} style={{ width: "100%" }} /></Form.Item></Col>
                </Row>
              </Card>
              <Card size="small" style={{ marginBottom: 16 }}>
                <Space direction="vertical" style={{ width: "100%" }}>
                  <Text strong>Approved Credit Terms</Text>
                  <Text>{`Default account credit is ${Number(selectedCorporateAccount?.approvedCreditDays ?? 30)} days, but you can set custom days for this order.`}</Text>
                  <Text>{`Credit source: ${selectedCorporateAccount?.creditSourceLabel || "BOTH"}.`}</Text>
                  <Text type="secondary">Payment procedure is skipped for approved credit orders. Credit starts from unit delivery date, and the order closes only after invoice sharing is completed.</Text>
                </Space>
              </Card>
            </Space>
          ) : (
            <PaymentProcedureFields
              form={form}
              totalAmount={net}
              orderNumberName="poNumber"
              orderNumberLabel="Purchase Order No"
              orderDateName="poDate"
              orderDateLabel="Purchase Order Date"
            />
          )}

          <Table
            bordered
            className="purchase-order-matrix"
            size="small"
            pagination={false}
            rowKey="modelId"
            dataSource={corporateRows}
            columns={[
              { title: "Sr", dataIndex: "sr", width: 60 },
              { title: "Model", render: (_: any, row: any) => renderModelSummary(row.modelName, row.stockDetail) },
              {
                title: "Quantity",
                dataIndex: "quantity",
                width: 200,
                align: "right",
                render: (_: any, row: any) => (
                  <Form.Item name={["quantities", row.modelId]} initialValue={0} noStyle>
                    <InputNumber min={0} precision={0} controls={false} className="purchase-qty-input" />
                  </Form.Item>
                ),
              },
              {
                title: "Unit Price",
                dataIndex: "unitPrice",
                width: 210,
                align: "right",
                render: (value: number) => formatAmount(value),
              },
              {
                title: "Amount",
                dataIndex: "amount",
                width: 210,
                align: "right",
                render: (value: number, row: any) => (row.quantity > 0 ? formatAmount(value) : ""),
              },
            ]}
            summary={() => (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={4}>
                  <Text strong>Total</Text>
                </Table.Summary.Cell>
                <Table.Summary.Cell index={1} align="right">
                  <Text strong>{formatAmount(gross)}</Text>
                </Table.Summary.Cell>
              </Table.Summary.Row>
            )}
          />

          <Row gutter={12}>
            <Col span={6}><Form.Item label="Total Qty"><InputNumber value={totalQty} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item label="Gross"><InputNumber value={gross} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item label="Discount / Unit"><InputNumber value={discountPerUnit} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item label="Net"><InputNumber value={net} readOnly controls={false} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
          <div className="purchase-order-actions">
            <Button type="primary" htmlType="submit" loading={create.isPending}>Order</Button>
          </div>
        </Form>
      </Card>

      <Modal
        title={editingCorporateAccount ? "Edit Corporate Customer" : "Add Corporate Customer"}
        open={accountModalOpen}
        onCancel={() => {
          setAccountModalOpen(false);
          setEditingCorporateAccount(null);
          accountForm.resetFields();
        }}
        onOk={() => accountForm.submit()}
        confirmLoading={addCorporateAccount.isPending}
        okText="Save Customer"
        width={760}
      >
        <Form form={accountForm} layout="vertical" onFinish={(v: any) => addCorporateAccount.mutate(v)}>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="companyName" label="Company Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="contactPerson" label="Contact Person" rules={[{ required: true }]}><Input /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="ntn" label="NTN" rules={[{ required: true }, { pattern: /^\d{7}-\d$/, message: "Use format 0000000-0" }]}>
                <Input maxLength={9} placeholder="0000000-0" onChange={(e) => accountForm.setFieldValue("ntn", formatNtnInput(e.target.value))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="phone" label="Phone" rules={[{ required: true }, { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}>
                <Input maxLength={12} placeholder="0300-1234567" onChange={(e) => accountForm.setFieldValue("phone", formatContactInput(e.target.value))} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="creditSource" label="Credit Source">
                <Select options={CORPORATE_CREDIT_SOURCE_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="address" label="Address" rules={[{ required: true }]}><Input.TextArea rows={2} /></Form.Item>
          <Divider>Approved Credit Terms</Divider>
          <Row gutter={12}>
            <Col span={8}><Form.Item name="approvedCreditEnabled" label="Approved Credit" valuePropName="checked"><Checkbox>Enable approved corporate credit</Checkbox></Form.Item></Col>
            <Col span={8}>
              <Form.Item
                name="approvedCreditDays"
                label="Credit Days"
                rules={[
                  {
                    validator: async (_, value) => {
                      if (!accountCreditEnabled || Number(value) > 0) return;
                      throw new Error("Enter credit days for approved credit");
                    },
                  },
                ]}
              >
                <InputNumber min={1} max={365} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item
                name="approvedCreditLimit"
                label="Approved Credit Limit"
                rules={[
                  {
                    validator: async (_, value) => {
                      if (!accountCreditEnabled || Number(value) > 0) return;
                      throw new Error("Enter approved credit limit");
                    },
                  },
                ]}
              >
                <InputNumber min={0} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="reminderLeadDays" label="Reminder Lead Days"><InputNumber min={0} max={90} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="agreementNotes" label="Agreement Notes"><Input /></Form.Item></Col>
          </Row>
          <Form.Item name="riskNotes" label="Risk Notes"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>

      <Card
        title="Corporate Pipeline"
        extra={
          <Input.Search
            allowClear
            placeholder="Search By Request / PO / Company / Contact / NTN / Phone"
            style={{ width: 300 }}
            value={corporatePipelineSearch}
            onChange={(e) => setCorporatePipelineSearch(e.target.value.toUpperCase())}
          />
        }
      >
        <Table
          className="corporate-pipeline-table"
          rowKey="id"
          dataSource={filteredCorporateRows}
          scroll={{ x: 1680 }}
          columns={[
            { title: "Request", dataIndex: "requestNumber", width: 170 },
            {
              title: "Company",
              width: 260,
              render: (_: any, r: any) => (
                <div className="corporate-pipeline-company">
                  {r.corporateAccount?.companyName ?? "Corporate Account"}
                </div>
              ),
            },
            { title: "PO", dataIndex: "poNumber", width: 150 },
            { title: "Qty", dataIndex: "totalQuantity", width: 90 },
            { title: "Net", dataIndex: "netAmount", width: 140, render: (value: any) => formatAmount(Number(value ?? 0)) },
            {
              title: "Settlement",
              width: 150,
              render: (_: any, record: any) => (
                <Tag color={record.paymentMode === "APPROVED_CREDIT" ? "blue" : "default"}>
                  {record.paymentMode === "APPROVED_CREDIT" ? "APPROVED CREDIT" : "STANDARD"}
                </Tag>
              ),
            },
            {
              title: "Outstanding",
              width: 140,
              render: (_: any, record: any) => formatAmount(Number(record.invoiceSummary?.outstanding ?? 0)),
            },
            {
              title: "Risk",
              width: 120,
              render: (_: any, record: any) => (
                <Tag color={getCorporateRiskColor(String(record.invoiceSummary?.riskLevel ?? "LOW"))}>
                  {String(record.invoiceSummary?.riskLevel ?? "LOW")}
                </Tag>
              ),
            },
            {
              title: "Progress",
              width: 240,
              render: (_: any, record: any) => (
                <div className="corporate-pipeline-progress">
                  <div>RECEIVED: {record.progress?.receivedQty ?? 0} / {record.progress?.orderedQty ?? 0}</div>
                  <div>PENDING DELIVERY: {record.progress?.pendingDeliveryQty ?? 0}</div>
                  <div>DELIVERED: {record.progress?.deliveredQty ?? 0}</div>
                </div>
              ),
            },
            {
              title: "Status",
              dataIndex: "status",
              width: 190,
              render: (value: string) => <Tag color={getCorporateOrderStatusColor(value)}>{value.replaceAll("_", " ")}</Tag>,
            },
            {
              title: "Actions",
              width: 360,
              render: (_: any, record: any) => (
                <Space wrap className="corporate-pipeline-actions">
                  {record.status === "DRAFT" ? (
                    <Button size="small" onClick={(event) => { event.stopPropagation(); updateStatus.mutate({ id: record.id, status: "SUBMITTED_TO_AHL", successMessage: "Corporate order submitted to AHL" }); }} loading={updateStatus.isPending}>
                      Submit To AHL
                    </Button>
                  ) : null}
                  {record.status === "SUBMITTED_TO_AHL" ? (
                    <Button size="small" onClick={(event) => { event.stopPropagation(); updateStatus.mutate({ id: record.id, status: "APPROVED_BY_AHL", successMessage: "Corporate order approved by AHL" }); }} loading={updateStatus.isPending}>
                      Approve By AHL
                    </Button>
                  ) : null}
                  {record.status !== "CLOSED" && Number(record.progress?.pendingReceiveQty ?? 0) > 0 && ["APPROVED_BY_AHL", "DELIVERED_TO_DEALERSHIP"].includes(String(record.status ?? "")) ? (
                    <Button size="small" type="primary" onClick={(event) => { event.stopPropagation(); openCorporateDoModal(record); }}>
                      DO Receiving
                    </Button>
                  ) : null}
                  {Number(record.progress?.receivedQty ?? 0) > 0 && Number(record.progress?.pendingDeliveryQty ?? 0) > 0 ? (
                    <Button size="small" onClick={(event) => { event.stopPropagation(); openCorporateFlowModal(record); }}>
                      Delivered Setup
                    </Button>
                  ) : null}
                  {record.status === "DELIVERED_TO_CUSTOMER" ? (
                    record.invoiceSummary?.canCloseOrder ? (
                      <Button size="small" onClick={(event) => { event.stopPropagation(); updateStatus.mutate({ id: record.id, status: "CLOSED", successMessage: "Corporate order closed" }); }} loading={updateStatus.isPending}>
                        Close Order
                      </Button>
                    ) : record.paymentMode === "APPROVED_CREDIT" ? (
                      <Button size="small" disabled>
                        {Number(record.invoiceSummary?.uninvoicedDeliveredQty ?? 0) > 0 ? "Generate Invoice First" : "Share Invoice Pending"}
                      </Button>
                    ) : null
                  ) : null}
                </Space>
              ),
            },
          ]}
          onRow={(record: any) => ({
            onClick: () => openCorporateFlowModal(record),
            style: { cursor: "pointer" },
          })}
        />
      </Card>

      <Modal
        title={selectedCorporateOrder?.requestNumber ? `Corporate DO Receiving - ${selectedCorporateOrder.requestNumber}` : "Corporate DO Receiving"}
        open={doModalOpen}
        onCancel={() => {
          setDoModalOpen(false);
          resetCorporateDoDraft();
        }}
        footer={[
          <Button key="cancel" onClick={() => {
            setDoModalOpen(false);
            resetCorporateDoDraft();
          }}>
            Cancel
          </Button>,
          <Button key="save" type="primary" onClick={saveCorporateDo} loading={addCorporateDo.isPending} disabled={generatedCorporateUnits.length === 0}>
            Save DO
          </Button>,
        ]}
        width={1120}
        destroyOnClose
      >
        {selectedCorporateOrder ? (
          <Space direction="vertical" style={{ width: "100%" }}>
            <Row gutter={12}>
              <Col span={6}><Statistic title="Ordered" value={selectedCorporateOrder.progress?.orderedQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Received" value={selectedCorporateOrder.progress?.receivedQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Pending Receive" value={selectedCorporateOrder.progress?.pendingReceiveQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Status" value={selectedCorporateOrder.status?.replaceAll("_", " ") ?? "-"} /></Col>
            </Row>
            <Space wrap>
              <Input style={{ width: 220 }} value={selectedCorporateOrder.poNumber} readOnly addonBefore="PO" />
              <Input style={{ width: 320 }} value={selectedCorporateOrder.corporateAccount?.companyName ?? ""} readOnly addonBefore="Corporate Customer" />
              <Input style={{ width: 220 }} placeholder="DO Number" value={corporateDoNumber} onChange={(e) => setCorporateDoNumber(e.target.value.toUpperCase())} />
              <Button onClick={generateCorporateReceiveRows}>Generate Unit Entry Rows</Button>
            </Space>

            <Table
              size="small"
              pagination={false}
              rowKey="modelId"
              dataSource={corporatePendingRows}
              columns={[
                { title: "Model", render: (_: any, row: any) => renderModelSummary(row.modelName, row.stockDetail) },
                { title: "Ordered", dataIndex: "ordered", width: 110 },
                { title: "Received", dataIndex: "received", width: 110 },
                { title: "Pending", dataIndex: "pending", width: 110 },
                {
                  title: "Receive Now",
                  width: 160,
                  render: (_: any, row: any) => (
                    <InputNumber
                      min={0}
                      max={row.pending}
                      precision={0}
                      controls={false}
                      value={corporateReceivePlan[row.modelId] ?? 0}
                      onChange={(value) => setCorporateReceivePlan((prev) => ({ ...prev, [row.modelId]: Number(value ?? 0) }))}
                    />
                  ),
                },
              ]}
            />

            {corporateDoSectionError ? <Alert type="error" showIcon message={corporateDoSectionError} /> : null}

            {generatedCorporateUnits.length > 0 ? (
              <Space direction="vertical" style={{ width: "100%" }}>
                <Text strong>Enter details for {generatedCorporateUnits.length} received units</Text>
                <Table
                  size="small"
                  rowKey={(_, index) => String(index)}
                  pagination={false}
                  dataSource={generatedCorporateUnits}
                  columns={[
                    { title: "Model", dataIndex: "modelName", width: 280 },
                    {
                      title: "Engine Number",
                      render: (_: any, row: any, index: number) => (
                        <div id={`corporate-do-unit-${index}-engineNumber`}>
                          <Input
                            status={corporateDoUnitErrors[index]?.engineNumber ? "error" : ""}
                            value={row.engineNumber}
                            onChange={(event) => {
                              const nextValue = event.target.value.toUpperCase();
                              setGeneratedCorporateUnits((prev) => prev.map((entry, entryIndex) => (entryIndex === index ? { ...entry, engineNumber: nextValue } : entry)));
                              setCorporateDoUnitErrors((prev) => ({ ...prev, [index]: { ...(prev[index] ?? {}), engineNumber: undefined } }));
                            }}
                          />
                          {corporateDoUnitErrors[index]?.engineNumber ? <Text type="danger" style={{ fontSize: 12 }}>{corporateDoUnitErrors[index]?.engineNumber}</Text> : null}
                        </div>
                      ),
                    },
                    {
                      title: "Chassis Number",
                      render: (_: any, row: any, index: number) => (
                        <div id={`corporate-do-unit-${index}-chassisNumber`}>
                          <Input
                            status={corporateDoUnitErrors[index]?.chassisNumber ? "error" : ""}
                            value={row.chassisNumber}
                            onChange={(event) => {
                              const nextValue = event.target.value.toUpperCase();
                              setGeneratedCorporateUnits((prev) => prev.map((entry, entryIndex) => (entryIndex === index ? { ...entry, chassisNumber: nextValue } : entry)));
                              setCorporateDoUnitErrors((prev) => ({ ...prev, [index]: { ...(prev[index] ?? {}), chassisNumber: undefined } }));
                            }}
                          />
                          {corporateDoUnitErrors[index]?.chassisNumber ? <Text type="danger" style={{ fontSize: 12 }}>{corporateDoUnitErrors[index]?.chassisNumber}</Text> : null}
                        </div>
                      ),
                    },
                  ]}
                />
              </Space>
            ) : null}
          </Space>
        ) : null}
      </Modal>

      <Modal
        title={selectedCorporateOrder?.requestNumber ? `Corporate Order Details - ${selectedCorporateOrder.requestNumber}` : "Corporate Order Details"}
        open={flowModalOpen}
        onCancel={() => setFlowModalOpen(false)}
        footer={null}
        width={1180}
        destroyOnClose
      >
        {selectedCorporateOrder ? (
          <Space direction="vertical" style={{ width: "100%" }}>
            <Space wrap>
              <Input style={{ width: 220 }} value={selectedCorporateOrder.requestNumber ?? ""} readOnly addonBefore="Request" />
              <Input style={{ width: 220 }} value={selectedCorporateOrder.poNumber ?? ""} readOnly addonBefore="PO" />
              <Input style={{ width: 320 }} value={selectedCorporateOrder.corporateAccount?.companyName ?? ""} readOnly addonBefore="Company" />
              <Input style={{ width: 180 }} value={selectedCorporateOrder.status?.replaceAll("_", " ") ?? ""} readOnly addonBefore="Status" />
            </Space>
            <Space wrap>
              <Input style={{ width: 220 }} value={selectedCorporateOrder.corporateAccount?.contactPerson ?? "-"} readOnly addonBefore="Contact" />
              <Input style={{ width: 210 }} value={selectedCorporateOrder.corporateAccount?.phone ?? "-"} readOnly addonBefore="Phone" />
              <Input style={{ width: 220 }} value={selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? "APPROVED CREDIT" : (selectedCorporateOrder.paymentProcedure?.channel ?? "-")} readOnly addonBefore="Settlement" />
              <Input style={{ width: 220 }} value={selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? `${selectedCorporateOrder.approvedCreditDays ?? 30} DAYS` : (selectedCorporateOrder.paymentProcedure?.mode ?? selectedCorporateOrder.paymentProcedure?.bank ?? "-")} readOnly addonBefore="Terms / Mode" />
              <Input style={{ width: 180 }} value={formatAmount(Number(selectedCorporateOrder.netAmount ?? 0))} readOnly addonBefore="Net" />
            </Space>
            <Row gutter={12}>
              <Col span={6}><Statistic title="Ordered" value={selectedCorporateOrder.progress?.orderedQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Received" value={selectedCorporateOrder.progress?.receivedQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Pending Delivery" value={selectedCorporateOrder.progress?.pendingDeliveryQty ?? 0} /></Col>
              <Col span={6}><Statistic title="Delivered" value={selectedCorporateOrder.progress?.deliveredQty ?? 0} /></Col>
            </Row>
            {selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? (
              <Row gutter={12}>
                <Col span={6}><Statistic title="Invoices" value={selectedCorporateOrder.invoiceSummary?.invoiceCount ?? 0} /></Col>
                <Col span={6}><Statistic title="Outstanding" value={formatAmount(Number(selectedCorporateOrder.invoiceSummary?.outstanding ?? 0))} /></Col>
                <Col span={6}><Statistic title="Pending Share" value={selectedCorporateOrder.invoiceSummary?.pendingShareCount ?? 0} /></Col>
                <Col span={6}><Statistic title="Uninvoiced Delivered Units" value={selectedCorporateOrder.invoiceSummary?.uninvoicedDeliveredQty ?? 0} /></Col>
              </Row>
            ) : null}
            <Alert
              type="info"
              showIcon
              message="Click any corporate order from the pipeline to review its PO details, delivery orders, and delivered engine / chassis numbers. After DO receiving, mark each delivered unit here. Once all units are delivered, close the order from the pipeline."
            />
            {selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? (
              <Alert
                type={Number(selectedCorporateOrder.invoiceSummary?.overdueAmount ?? 0) > 0 ? "error" : "warning"}
                showIcon
                message={`Approved credit: ${selectedCorporateOrder.approvedCreditDays ?? 30} days | Source: ${selectedCorporateOrder.creditSourceLabel || "BOTH"} | Risk: ${selectedCorporateOrder.invoiceSummary?.riskLevel ?? "LOW"}`}
                description={`Exposure PKR ${formatAmount(Number(selectedCorporateOrder.invoiceSummary?.outstanding ?? 0))} against limit PKR ${formatAmount(Number(selectedCorporateOrder.approvedCreditLimit ?? 0))}. Pending share invoices: ${selectedCorporateOrder.invoiceSummary?.pendingShareCount ?? 0} | Pending share amount PKR ${formatAmount(Number(selectedCorporateOrder.invoiceSummary?.pendingShareAmount ?? 0))}. Due next 7 days PKR ${formatAmount(Number(selectedCorporateOrder.invoiceSummary?.dueNext7Amount ?? 0))}.`}
              />
            ) : null}
            {selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? (
              <Space wrap>
                <Button
                  type="primary"
                  disabled={!selectedCorporateOrder.invoiceSummary?.canGenerateInvoice}
                  loading={generateCorporateInvoice.isPending}
                  onClick={() => generateCorporateInvoice.mutate(selectedCorporateOrder.id)}
                >
                  Generate Credit Invoice
                </Button>
                <Text type="secondary">Generate an invoice for all delivered uninvoiced units. Credit days begin from unit delivery date. Share invoice is the final step before close.</Text>
              </Space>
            ) : null}
            <Card title="Ordered Models">
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={selectedCorporateOrder.items ?? []}
                columns={[
                  { title: "Model", render: (_: any, item: any) => item.model?.displayName ?? item.modelName ?? item.modelLabel ?? getItemModelName(item) ?? "-" },
                  { title: "Qty", dataIndex: "quantity", width: 90 },
                  { title: "Unit Price", render: (_: any, item: any) => formatAmount(Number(item.model?.salePrice ?? item.unitPrice ?? 0)), width: 150 },
                ]}
              />
            </Card>
            {selectedCorporateOrder.paymentMode === "APPROVED_CREDIT" ? (
              <Card title="Credit Invoices">
                <Table
                  size="small"
                  rowKey="id"
                  pagination={false}
                  dataSource={selectedCorporateOrder.invoices ?? []}
                  columns={[
                    { title: "Invoice", dataIndex: "invoiceNumber", width: 150 },
                    { title: "Generated", dataIndex: "generatedAt", render: (value: string) => toLocalDateInputValue(value) || "-" },
                    { title: "Shared Date", dataIndex: "sharedAt", render: (value: string) => toLocalDateInputValue(value) || "-" },
                    { title: "Due Date", dataIndex: "dueDate", render: (value: string) => toLocalDateInputValue(value) || "-" },
                    { title: "Units", render: (_: any, row: any) => Number(row.units?.length ?? 0), width: 90 },
                    { title: "Net", render: (_: any, row: any) => formatAmount(Number(row.netAmount ?? 0)), width: 140 },
                    { title: "Paid", render: (_: any, row: any) => formatAmount(Number(row.paidAmount ?? 0)), width: 140 },
                    { title: "Outstanding", render: (_: any, row: any) => formatAmount(Number(row.outstandingAmount ?? 0)), width: 140 },
                    { title: "Days Past Due", render: (_: any, row: any) => row.isShared ? (row.daysPastDue ?? 0) : "-", width: 110 },
                    {
                      title: "Share",
                      width: 130,
                      render: (_: any, row: any) => <Tag color={row.isShared ? "green" : "orange"}>{row.isShared ? "SHARED" : "PENDING SHARE"}</Tag>,
                    },
                    {
                      title: "Status",
                      width: 130,
                      render: (_: any, row: any) => <Tag color={!row.isShared ? "orange" : row.status === "OVERDUE" ? "red" : row.status === "PAID" ? "green" : "blue"}>{!row.isShared ? "PENDING SHARE" : String(row.status ?? "").replaceAll("_", " ")}</Tag>,
                    },
                    {
                      title: "Risk",
                      width: 110,
                      render: (_: any, row: any) => <Tag color={!row.isShared ? "default" : getCorporateRiskColor(String(row.riskLevel ?? "LOW"))}>{!row.isShared ? "NOT STARTED" : String(row.riskLevel ?? "LOW")}</Tag>,
                    },
                    {
                      title: "Action",
                      width: 180,
                      render: (_: any, row: any) =>
                        !row.isShared ? (
                          <Button size="small" type="primary" onClick={() => shareCorporateInvoice.mutate(row.id)} loading={shareCorporateInvoice.isPending}>
                            Share Invoice
                          </Button>
                        ) : Number(row.outstandingAmount ?? 0) > 0 ? (
                          <Button size="small" type="primary" onClick={() => openCorporatePaymentModal(row)}>
                            Receive
                          </Button>
                        ) : (
                          <Text type="secondary">Settled</Text>
                        ),
                    },
                  ]}
                />
              </Card>
            ) : null}
            <Card title="Delivery Orders">
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={selectedCorporateOrder.deliveryOrders ?? []}
                columns={[
                  { title: "DO Number", dataIndex: "doNumber" },
                  { title: "Date", dataIndex: "date", render: (value: string) => toLocalDateInputValue(value) || "-" },
                  { title: "Units", render: (_: any, row: any) => Number(row.units?.length ?? 0) },
                  { title: "Models", render: (_: any, row: any) => Array.from(new Set((row.units ?? []).map((unit: any) => unit.modelName).filter(Boolean))).join(", ") || "-" },
                ]}
              />
            </Card>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={selectedCorporateOrder.units ?? []}
              columns={[
                { title: "DO", dataIndex: "deliveryOrder", render: (_: any, unit: any) => unit.deliveryOrder?.doNumber ?? unit.deliveryOrderId ?? "-" },
                { title: "Model", dataIndex: "modelName" },
                { title: "Engine Number", dataIndex: "engineNumber" },
                { title: "Chassis Number", dataIndex: "chassisNumber" },
                { title: "Invoice", render: (_: any, unit: any) => unit.corporateInvoice?.invoiceNumber ?? "-" },
                {
                  title: "Status",
                  dataIndex: "status",
                  render: (value: string) => <Tag color={getCorporateUnitStatusColor(value)}>{getCorporateUnitStatusLabel(value)}</Tag>,
                },
                { title: "Notes", dataIndex: "notes", render: (value: string) => value || "-" },
                {
                  title: "Update",
                  render: (_: any, unit: any) => {
                    const nextStatus = getNextCorporateUnitStatus(String(unit.status ?? ""));
                    if (!nextStatus || selectedCorporateOrder.status === "CLOSED") return <Text type="secondary">Completed</Text>;
                    return (
                      <Button
                        size="small"
                        type="primary"
                        onClick={() => markCorporateUnitDelivered(selectedCorporateOrder, unit)}
                        loading={updateCorporateUnitStatus.isPending}
                      >
                        {getCorporateUnitActionLabel(String(unit.status ?? ""))}
                      </Button>
                    );
                  },
                },
              ]}
            />
          </Space>
        ) : null}
      </Modal>

      <Modal
        title={invoicePaymentTarget?.invoiceNumber ? `Receive Corporate Collection - ${invoicePaymentTarget.invoiceNumber}` : "Receive Corporate Collection"}
        open={!!invoicePaymentTarget}
        onCancel={() => {
          setInvoicePaymentTarget(null);
          invoicePaymentForm.resetFields();
        }}
        onOk={() => invoicePaymentForm.submit()}
        confirmLoading={receiveCorporatePayment.isPending}
        okText="Receive Payment"
        width={680}
      >
        <Form
          form={invoicePaymentForm}
          layout="vertical"
          onFinish={(values: any) =>
            receiveCorporatePayment.mutate({
              invoiceId: invoicePaymentTarget.id,
              payload: values,
            })
          }
        >
          {invoicePaymentTarget ? (
            <Alert
              style={{ marginBottom: 16 }}
              type="info"
              showIcon
              message={`Outstanding PKR ${formatAmount(Number(invoicePaymentTarget.outstandingAmount ?? 0))}`}
              description={`Company: ${invoicePaymentTarget.corporateAccount?.companyName ?? "-"} | Due: ${toLocalDateInputValue(invoicePaymentTarget.dueDate) || "-"} | Risk: ${invoicePaymentTarget.riskLevel ?? "LOW"}`}
            />
          ) : null}
          <Row gutter={12}>
            <Col span={12}><Form.Item name="amount" label="Received Amount" rules={[{ required: true }]}><InputNumber min={0.01} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={12}><Form.Item name="method" label="Method" rules={[{ required: true }]}><Select options={toSelectOptions(CORPORATE_COLLECTION_METHOD_OPTIONS)} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}><Form.Item name="referenceNumber" label="Reference Number"><Input /></Form.Item></Col>
            <Col span={12}><Form.Item name="bankName" label="Bank"><Input /></Form.Item></Col>
          </Row>
          <Form.Item name="notes" label="Notes"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

function Installments() {
  const [advanceForm] = Form.useForm();
  const [completeForm] = Form.useForm();
  const [advanceTopupForm] = Form.useForm();
  const [paymentForm] = Form.useForm();
  const [overrideForm] = Form.useForm();
  const [allocateForm] = Form.useForm();
  const [deliverForm] = Form.useForm();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const currentUser = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(SHOWROOM_AUTH_USER_KEY) ?? "{}");
    } catch {
      return {};
    }
  }, []);

  const [customerSearch, setCustomerSearch] = useState("");
  const [selectedApplicationId, setSelectedApplicationId] = useState<string>("");
  const [verifyTarget, setVerifyTarget] = useState<any | null>(null);
  const [allocateTarget, setAllocateTarget] = useState<any | null>(null);
  const [deliverTarget, setDeliverTarget] = useState<any | null>(null);
  const [completeFormTarget, setCompleteFormTarget] = useState<any | null>(null);
  const [advanceTopupTarget, setAdvanceTopupTarget] = useState<any | null>(null);
  const [completeDocumentDrafts, setCompleteDocumentDrafts] = useState<any[]>([createInstallmentDocumentDraft()]);
  const [caseDocumentDrafts, setCaseDocumentDrafts] = useState<any[]>([createInstallmentDocumentDraft()]);
  const { data: models } = useModels();
  const { data: customers, refetch: refetchCustomers } = useCustomers(customerSearch);
  const modelGroups = useMemo(() => buildModelCatalogGroups(models ?? []), [models]);
  const selectedModelGroupKey = Form.useWatch("modelGroupKey", advanceForm);
  const selectedModel = Form.useWatch("modelId", advanceForm);
  const selectedPlanId = Form.useWatch("planId", advanceForm);
  const selectedModelGroup = useMemo(
    () => modelGroups.find((group) => group.key === selectedModelGroupKey) ?? null,
    [modelGroups, selectedModelGroupKey],
  );
  const installmentVariantOptions = useMemo(
    () => buildModelVariantOptions(selectedModelGroup),
    [selectedModelGroup],
  );
  const { data: plans } = useQuery({
    queryKey: ["plans", selectedModel],
    queryFn: async () => (await api.get(`/masters/installment-plans${selectedModel ? `?modelId=${selectedModel}` : ""}`)).data,
  });
  const { data: rows, refetch } = useQuery({
    queryKey: ["installment-apps"],
    queryFn: async () => (await api.get("/installments/applications")).data,
  });
  const receivablesForecast = useQuery({
    queryKey: ["installment-receivables-forecast"],
    queryFn: async () => (await api.get("/installments/receivables-forecast")).data,
  });
  const availableUnits = useQuery({
    queryKey: ["installment-available-units", allocateTarget?.id],
    enabled: !!allocateTarget?.id,
    queryFn: async () => (await api.get(`/installments/applications/${allocateTarget.id}/available-units`)).data,
  });
  const selectedCase = useMemo(
    () => (rows ?? []).find((row: any) => row.id === selectedApplicationId) ?? (rows ?? [])[0] ?? null,
    [rows, selectedApplicationId],
  );
  const ledgerCase = useQuery({
    queryKey: ["installment-ledger", selectedCase?.id],
    enabled: !!selectedCase?.id,
    queryFn: async () => (await api.get(`/installments/applications/${selectedCase.id}/ledger`)).data,
  });
  const selectedPlan = useMemo(
    () => (plans ?? []).find((plan: any) => plan.id === selectedPlanId) ?? null,
    [plans, selectedPlanId],
  );
  const selectedVariantModel = useMemo(
    () => (models ?? []).find((model: any) => model.id === selectedModel) ?? null,
    [models, selectedModel],
  );
  const calculator = useMemo(() => {
    if (!selectedVariantModel || !selectedPlan) return null;
    const cashPrice = Number(selectedPlan.documentCashPrice ?? selectedVariantModel.salePrice ?? 0);
    const advanceAmount = Number(selectedPlan.advanceAmount ?? 0);
    const monthlyInstallmentAmount = Number(selectedPlan.monthlyInstallmentAmount ?? 0);
    const tenureMonths = Number(selectedPlan.tenureMonths ?? 0);
    const formFeeAmount = Number(selectedPlan.formFee ?? selectedPlan.processingFee ?? 1500);
    const balancePrincipal = Math.max(cashPrice - advanceAmount, 0);
    const balanceAmount = Number(selectedPlan.documentBalanceAmount ?? (monthlyInstallmentAmount * tenureMonths));
    const interestAmount = Math.max(balanceAmount - balancePrincipal, 0);
    const contractTotalAmount = Number(selectedPlan.documentTotalPayable ?? (advanceAmount + balanceAmount));
    const lastInstallmentAmount = Number(selectedPlan.lastInstallmentAmount ?? monthlyInstallmentAmount);
    const scheduleAdjustsLastInstallment = Boolean(selectedPlan.scheduleAdjustsLastInstallment) || lastInstallmentAmount !== monthlyInstallmentAmount;
    return {
      cashPrice,
      advanceAmount,
      formFeeAmount,
      monthlyInstallmentAmount,
      tenureMonths,
      balanceAmount,
      interestAmount,
      contractTotalAmount,
      lastInstallmentAmount,
      scheduleAdjustsLastInstallment,
    };
  }, [selectedPlan, selectedVariantModel]);
  const selectedLedgerCase = ledgerCase.data ?? selectedCase;
  const selectedSchedules = selectedLedgerCase?.schedules ?? [];
  const unpaidSchedules = selectedSchedules.filter((schedule: any) => Number(schedule.amount ?? 0) - Number(schedule.paidAmount ?? 0) > 0);
  const isSelectedCaseAdminOverrideReady = String(currentUser?.role ?? "").toLowerCase() === "admin";
  const canCurrentUserVerifyCases = userCanVerifyInstallmentCases(currentUser);
  const canCurrentUserAllocateCases = userCanAllocateInstallmentCases(currentUser);

  const updateDocumentDraftList = (setter: any, draftId: string, patch: any) => {
    const nextFile = Object.prototype.hasOwnProperty.call(patch ?? {}, "file") ? patch.file : undefined;
    if (nextFile && isFileTooLarge(nextFile)) {
      message.error(uploadSizeLimitMessage("Document"));
    }
    setter((current: any[]) =>
      current.map((draft: any) => {
        if (draft.id !== draftId) return draft;
        const file = Object.prototype.hasOwnProperty.call(patch ?? {}, "file")
          ? (isFileTooLarge(nextFile) ? null : nextFile)
          : draft.file;
        const error = file ? "" : (nextFile && isFileTooLarge(nextFile) ? uploadSizeLimitMessage("Document") : "");
        return { ...draft, ...patch, file, error };
      }),
    );
  };

  const addDocumentDraftRow = (setter: any) => {
    setter((current: any[]) => [...current, createInstallmentDocumentDraft()]);
  };

  const removeDocumentDraftRow = (setter: any, draftId: string) => {
    setter((current: any[]) => {
      const next = current.filter((draft: any) => draft.id !== draftId);
      return next.length > 0 ? next : [createInstallmentDocumentDraft()];
    });
  };

  const uploadInstallmentDocumentPayload = async (drafts: any[]) =>
    Promise.all(
      drafts.map(async (draft: any) => {
        const upload = await uploadStoredFile(draft.file);
        return {
          documentType: draft.documentType,
          fileKey: upload.key,
        };
      }),
    );

  useEffect(() => {
    if (!selectedModel) return;
    const selectedVariantModel = (models ?? []).find((model: any) => model.id === selectedModel);
    if (!selectedVariantModel) return;
    const groupKey = getModelBaseName(selectedVariantModel).toUpperCase();
    if (advanceForm.getFieldValue("modelGroupKey") !== groupKey) {
      advanceForm.setFieldValue("modelGroupKey", groupKey);
    }
  }, [advanceForm, models, selectedModel]);

  useEffect(() => {
    if (!selectedModelGroup) return;
    const variantIds = selectedModelGroup.variants.map((model: any) => model.id);
    if (selectedModel && variantIds.includes(selectedModel)) return;
    advanceForm.setFieldsValue({
      modelId: selectedModelGroup.variants.length === 1 ? selectedModelGroup.variants[0].id : undefined,
      planId: undefined,
    });
  }, [advanceForm, selectedModel, selectedModelGroup]);

  useEffect(() => {
    if (!selectedPlan) return;
    const requiredAdvance = Number(selectedPlan.advanceAmount ?? 0);
    const currentAdvance = Number(advanceForm.getFieldValue("advanceAmount") ?? 0);
    if (!currentAdvance || currentAdvance < requiredAdvance) {
      advanceForm.setFieldValue("advanceAmount", requiredAdvance);
    }
    if (advanceForm.getFieldValue("formFeeAmount") === undefined) {
      advanceForm.setFieldValue("formFeeAmount", 0);
    }
  }, [advanceForm, selectedPlan]);

  useEffect(() => {
    if (!rows?.length) {
      setSelectedApplicationId("");
      return;
    }
    if (!selectedApplicationId || !rows.some((row: any) => row.id === selectedApplicationId)) {
      setSelectedApplicationId(rows[0].id);
    }
  }, [rows, selectedApplicationId]);

  useEffect(() => {
    if (!selectedCase?.id || unpaidSchedules.length === 0) {
      paymentForm.resetFields();
      return;
    }
    const currentScheduleId = paymentForm.getFieldValue("scheduleId");
    const currentScheduleStillOpen = unpaidSchedules.some((schedule: any) => schedule.id === currentScheduleId);
    if (currentScheduleStillOpen) return;
    const firstOpen = unpaidSchedules[0];
    paymentForm.setFieldsValue({
      scheduleId: firstOpen.id,
      amount: Math.max(Number(firstOpen.amount ?? 0) - Number(firstOpen.paidAmount ?? 0), 0),
      method: "CASH",
    });
  }, [paymentForm, selectedCase?.id, unpaidSchedules]);

  useEffect(() => {
    setCaseDocumentDrafts([createInstallmentDocumentDraft()]);
  }, [selectedLedgerCase?.id]);

  const handleCompleteInstallmentForm = (values: any) => {
    const preparedDocuments = prepareInstallmentDocumentDrafts(completeDocumentDrafts);
    setCompleteDocumentDrafts(preparedDocuments.drafts);
    if (preparedDocuments.hasError) {
      message.error("FIX THE HIGHLIGHTED DOCUMENT FIELDS");
      return;
    }
    if (!completeFormTarget?.id) {
      message.error("SELECT AN ADVANCE CASE FIRST");
      return;
    }
    completeInstallmentForm.mutate({ ...values, documents: preparedDocuments.payload, id: completeFormTarget.id });
  };

  const handleAddCaseDocuments = () => {
    if (!selectedLedgerCase?.id) {
      message.error("SELECT AN INSTALLMENT CASE FIRST");
      return;
    }
    const preparedDocuments = prepareInstallmentDocumentDrafts(caseDocumentDrafts);
    setCaseDocumentDrafts(preparedDocuments.drafts);
    if (preparedDocuments.hasError) {
      message.error("FIX THE HIGHLIGHTED DOCUMENT FIELDS");
      return;
    }
    if (preparedDocuments.payload.length === 0) {
      message.error("ADD AT LEAST ONE DOCUMENT");
      return;
    }
    addDocuments.mutate({ applicationId: selectedLedgerCase.id, documents: preparedDocuments.payload });
  };

  const receiveAdvance = useMutation({
    mutationFn: async (values: any) =>
      (await api.post("/installments/applications/advance", {
        customerId: values.customerId,
        modelId: values.modelId,
        planId: values.planId,
        advanceAmount: Number(values.advanceAmount),
        formFeeAmount: Number(values.formFeeAmount ?? 0),
        paymentMethod: values.paymentMethod,
        referenceNumber: values.referenceNumber,
        bankName: values.bankName,
        notes: values.notes,
      })).data,
    onSuccess: async (created: any) => {
      message.success("Installment advance received");
      advanceForm.resetFields();
      advanceForm.setFieldsValue({ paymentMethod: "CASH", formFeeAmount: 0 });
      setSelectedApplicationId(created?.id ?? "");
      await refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(advanceForm, error)) {
        message.error("FIX THE HIGHLIGHTED ADVANCE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to receive installment advance"));
    },
  });
  const completeInstallmentForm = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/applications/${values.id}/form`, {
        notes: values.notes,
        formFeeAmount: Number(values.formFeeAmount ?? 0),
        paymentMethod: values.paymentMethod,
        referenceNumber: values.referenceNumber,
        bankName: values.bankName,
        guarantors: (Array.isArray(values.guarantors) ? values.guarantors : []).map((guarantor: any) => ({
          name: guarantor?.name,
          fatherName: guarantor?.fatherName,
          cnic: guarantor?.cnic,
          contact: guarantor?.contact,
          homeAddress: guarantor?.homeAddress,
          workAddress: guarantor?.workAddress,
          relationship: guarantor?.relationship,
        })),
        cheques: values.chequeNumber
          ? [
              {
                bankName: values.chequeBank,
                chequeNumber: values.chequeNumber,
                chequeDate: values.chequeDate || currentLocalDateInputValue(),
                amount: Number(values.chequeAmount),
              },
            ]
          : [],
        documents: await uploadInstallmentDocumentPayload(values.documents ?? []),
      })).data,
    onSuccess: async (updated: any) => {
      message.success("Installment form completed");
      setCompleteFormTarget(null);
      completeForm.resetFields();
      setCompleteDocumentDrafts([createInstallmentDocumentDraft()]);
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(completeForm, error)) {
        message.error("FIX THE HIGHLIGHTED FORM FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to complete installment form"));
    },
  });
  const receiveMoreAdvance = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/applications/${values.id}/advance`, {
        amount: Number(values.amount),
        method: values.method,
        referenceNumber: values.referenceNumber,
        bankName: values.bankName,
        notes: values.notes,
      })).data,
    onSuccess: async (updated: any) => {
      message.success("Additional advance received");
      setAdvanceTopupTarget(null);
      advanceTopupForm.resetFields();
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(advanceTopupForm, error)) {
        message.error("FIX THE HIGHLIGHTED ADVANCE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to receive additional advance"));
    },
  });
  const addDocuments = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/applications/${values.applicationId}/documents`, {
        documents: await uploadInstallmentDocumentPayload(values.documents ?? []),
      })).data,
    onSuccess: async (updated: any) => {
      message.success("Installment documents uploaded");
      setCaseDocumentDrafts([createInstallmentDocumentDraft()]);
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to upload installment documents"));
    },
  });
  const verify = useMutation({
    mutationFn: async (values: any) => (await api.post(`/installments/applications/${values.id}/verify`)).data,
    onSuccess: async (updated: any) => {
      message.success("Installment case verified");
      setVerifyTarget(null);
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to verify installment case"));
    },
  });
  const allocate = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/applications/${values.id}/allocate`, { unitId: values.unitId })).data,
    onSuccess: async (updated: any) => {
      message.success("Bike allocated to installment case");
      setAllocateTarget(null);
      allocateForm.resetFields();
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(allocateForm, error)) {
        message.error("FIX THE HIGHLIGHTED ALLOCATION FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to allocate bike"));
    },
  });
  const deliver = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/applications/${values.id}/deliver`, { firstDueDate: values.firstDueDate })).data,
    onSuccess: async (updated: any) => {
      message.success("Bike delivered and installment ledger created");
      setDeliverTarget(null);
      deliverForm.resetFields();
      setSelectedApplicationId(updated?.id ?? selectedApplicationId);
      await refetch();
      await ledgerCase.refetch();
      await receivablesForecast.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(deliverForm, error)) {
        message.error("FIX THE HIGHLIGHTED DELIVERY FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to deliver installment bike"));
    },
  });
  const receiveInstallment = useMutation({
    mutationFn: async (values: any) =>
      (await api.post(`/installments/schedules/${values.scheduleId}/payment`, {
        amount: Number(values.amount),
        method: values.method,
        referenceNumber: values.referenceNumber,
        bankName: values.bankName,
        notes: values.notes,
      })).data,
    onSuccess: async () => {
      message.success("Installment received");
      await refetch();
      await ledgerCase.refetch();
      await receivablesForecast.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(paymentForm, error)) {
        message.error("FIX THE HIGHLIGHTED PAYMENT FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to receive installment"));
    },
  });
  const scheduleOverride = useMutation({
    mutationFn: async (values: any) =>
      api.post(`/installments/schedules/${values.scheduleId}/override`, {
        amount: Number(values.amount),
        reason: values.reason,
      }),
    onSuccess: async () => {
      message.success("Schedule override applied");
      await refetch();
      await ledgerCase.refetch();
      await receivablesForecast.refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(overrideForm, error)) {
        message.error("FIX THE HIGHLIGHTED OVERRIDE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to apply schedule override"));
    },
  });

  const openInstallmentPrints = (record: any) => {
    openPrintDialog({
      title: record.applicationNumber ? `Installment ${record.applicationNumber}` : "Installment prints",
      subtitle: record.customer?.name ? `Customer: ${record.customer.name}` : "Installment documents",
      note: `Outstanding balance PKR ${formatAmount(Number(record.outstandingBalance ?? 0))}.`,
      options: [
        buildEntityPrintOption({ key: "installment-agreement", label: "Agreement", description: "Installment agreement print.", entity: "installment-agreement", id: record.id, fallbackMessage: "Failed to print installment agreement" }),
        buildEntityPrintOption({ key: "installment-checklist", label: "Checklist", description: "Verification checklist print.", entity: "installment-checklist", id: record.id, fallbackMessage: "Failed to print installment checklist" }),
        buildEntityPrintOption({ key: "installment-settlement", label: "Settlement", description: "Settlement letter print.", entity: "installment-settlement", id: record.id, fallbackMessage: "Failed to print installment settlement letter" }),
      ],
    });
  };

  const openCompleteFormModal = (record: any) => {
    setCompleteFormTarget(record);
    completeForm.resetFields();
    setCompleteDocumentDrafts([createInstallmentDocumentDraft()]);
    completeForm.setFieldsValue({
      formFeeAmount: Math.max(Number(record?.formFeeRemaining ?? 0), 0),
      paymentMethod: "CASH",
      notes: record?.notes ?? "",
      guarantors: [createInstallmentGuarantorValue(), createInstallmentGuarantorValue()],
    });
  };

  const openAdvanceTopupModal = (record: any) => {
    setAdvanceTopupTarget(record);
    advanceTopupForm.resetFields();
    advanceTopupForm.setFieldsValue({
      amount: Number(record?.remainingMinimumAdvance ?? 0),
      method: "CASH",
    });
  };

  const openVerifyModal = (record: any) => {
    setVerifyTarget(record);
  };

  const openAllocateModal = (record: any) => {
    setAllocateTarget(record);
    allocateForm.resetFields();
  };

  const openDeliverModal = (record: any) => {
    setDeliverTarget(record);
    const nextDue = new Date();
    nextDue.setMonth(nextDue.getMonth() + 1);
    deliverForm.setFieldsValue({ firstDueDate: toLocalDateInputValue(nextDue) });
  };

  const handleScheduleSelection = (scheduleId: string) => {
    const schedule = unpaidSchedules.find((row: any) => row.id === scheduleId);
    if (!schedule) return;
    paymentForm.setFieldValue("amount", Math.max(Number(schedule.amount ?? 0) - Number(schedule.paidAmount ?? 0), 0));
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message="Installment workflow"
        description="ADVANCE RECEIVED -> FORM FILLED -> VERIFIED -> BIKE ALLOCATED -> DELIVERED -> LEDGER CREATED -> INSTALLMENT RECOVERY."
      />
      <Card title="Installment Advance Receipt">
        <Form form={advanceForm} layout="vertical" onFinish={(values: any) => receiveAdvance.mutate(values)} initialValues={{ paymentMethod: "CASH", formFeeAmount: 0 }}>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item label="Customer" required>
                <Space.Compact style={{ width: "100%" }}>
                  <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                    <Select style={{ width: "100%" }} showSearch optionFilterProp="label" onSearch={(v) => setCustomerSearch(v)} options={customerOptions(customers ?? [])} />
                  </Form.Item>
                  <QuickAddCustomerButton
                    onCreated={async (created) => {
                      await refetchCustomers();
                      if (created?.id) {
                        advanceForm.setFieldValue("customerId", created.id);
                      }
                    }}
                  />
                </Space.Compact>
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="modelGroupKey" label="Model" rules={[{ required: true, message: "Please select model" }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select model"
                  options={buildModelGroupOptions(modelGroups)}
                />
              </Form.Item>
            </Col>
            <Col span={5}>
              <Form.Item name="modelId" label="Variant" rules={[{ required: true, message: "Please select variant" }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder={selectedModelGroup ? "Select variant" : "Select model first"}
                  disabled={!selectedModelGroup}
                  options={installmentVariantOptions}
                />
              </Form.Item>
            </Col>
            <Col span={5}>
              <Form.Item name="planId" label="Plan" rules={[{ required: true }]}>
                <Select
                  className="readable-data-select"
                  showSearch
                  optionFilterProp="label"
                  optionLabelProp="selectedLabel"
                  popupMatchSelectWidth={720}
                  optionRender={renderReadableSelectOption}
                  options={(plans ?? []).map((plan: any) => ({
                    label: [
                      plan.planName ?? `${plan.tenureMonths} MONTHS`,
                      `ADV PKR ${formatWholeAmount(Number(plan.advanceAmount ?? 0))}`,
                      `BAL PKR ${formatWholeAmount(Number(plan.documentBalanceAmount ?? Number(plan.monthlyInstallmentAmount ?? 0) * Number(plan.tenureMonths ?? 0)))}`,
                      `TOTAL PKR ${formatWholeAmount(Number(plan.documentTotalPayable ?? Number(plan.advanceAmount ?? 0) + Number(plan.monthlyInstallmentAmount ?? 0) * Number(plan.tenureMonths ?? 0)))}`,
                      `EMI PKR ${formatWholeAmount(Number(plan.monthlyInstallmentAmount ?? 0))}`,
                      Number(plan.lastInstallmentAmount ?? plan.monthlyInstallmentAmount ?? 0) !== Number(plan.monthlyInstallmentAmount ?? 0)
                        ? `LAST EMI PKR ${formatWholeAmount(Number(plan.lastInstallmentAmount ?? 0))}`
                        : null,
                    ].filter(Boolean).join(" | "),
                    selectedLabel: [
                      plan.planName ?? `${plan.tenureMonths} MONTHS`,
                      `ADV PKR ${formatWholeAmount(Number(plan.advanceAmount ?? 0))}`,
                      `EMI PKR ${formatWholeAmount(Number(plan.monthlyInstallmentAmount ?? 0))}`,
                      Number(plan.lastInstallmentAmount ?? plan.monthlyInstallmentAmount ?? 0) !== Number(plan.monthlyInstallmentAmount ?? 0)
                        ? `LAST PKR ${formatWholeAmount(Number(plan.lastInstallmentAmount ?? 0))}`
                        : null,
                    ].filter(Boolean).join(" | "),
                    value: plan.id,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          {calculator && (
            <Card size="small" className="installment-calculator-card">
              <Row gutter={[12, 12]}>
                <Col xs={12} md={4}><Statistic title="Cash Price" prefix="PKR" value={calculator.cashPrice} /></Col>
                <Col xs={12} md={4}><Statistic title="Minimum Advance" prefix="PKR" value={calculator.advanceAmount} /></Col>
                <Col xs={12} md={4}><Statistic title="Form Fee" prefix="PKR" value={calculator.formFeeAmount} /></Col>
                <Col xs={12} md={4}><Statistic title="Interest" prefix="PKR" value={calculator.interestAmount} /></Col>
                <Col xs={12} md={4}><Statistic title="Balance" prefix="PKR" value={calculator.balanceAmount} /></Col>
                <Col xs={12} md={4}><Statistic title="Installment" value={`${calculator.tenureMonths} x PKR ${formatWholeAmount(calculator.monthlyInstallmentAmount)}`} /></Col>
              </Row>
              {calculator.scheduleAdjustsLastInstallment && (
                <Alert
                  style={{ marginTop: 12 }}
                  type="info"
                  message={`LAST INSTALLMENT AUTO-ADJUSTS TO PKR ${formatWholeAmount(calculator.lastInstallmentAmount)} TO MATCH THE DOCUMENT TOTAL.`}
                />
              )}
            </Card>
          )}
          <Row gutter={12}>
            <Col span={6}><Form.Item name="advanceAmount" label="Advance Received" rules={[{ required: true }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="formFeeAmount" label="Form Fee Received Now"><InputNumber min={0} max={1500} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="paymentMethod" label="Receipt Method" rules={[{ required: true }]}><Select options={["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER"].map((value) => ({ value, label: value.replace("_", " ") }))} /></Form.Item></Col>
            <Col span={6}><Form.Item name="referenceNumber" label="Receipt Reference"><Input placeholder="BANK / RECEIPT REFERENCE" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}><Form.Item name="bankName" label="Bank / Channel"><Input placeholder="BANK / CHANNEL" /></Form.Item></Col>
            <Col span={16}><Form.Item name="notes" label="Notes"><Input placeholder="ADVANCE NOTES OR SALES CASH REMARKS" /></Form.Item></Col>
          </Row>
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message="Advance can be received on customer data only."
            description="After receiving the advance, use COMPLETE FORM from the pipeline to add guarantors, cheque, and documents. Cash receipts post into the sales cash side through payment records."
          />
          <Button type="primary" htmlType="submit" loading={receiveAdvance.isPending}>Receive Advance</Button>
        </Form>
      </Card>
      <Card title="Installment Pipeline">
        <Table
          rowKey="id"
          dataSource={rows ?? []}
          pagination={{ pageSize: 8 }}
          rowClassName={(record: any) => (record.id === selectedCase?.id ? "installment-selected-row" : "")}
          onRow={(record: any) => ({ onClick: () => setSelectedApplicationId(record.id) })}
          columns={[
            { title: "Case", dataIndex: "applicationNumber" },
            { title: "Customer", render: (_: any, record: any) => record.customer?.name ?? "-" },
            { title: "Model", render: (_: any, record: any) => getModelDisplayName(record.model) },
            { title: "Package", render: (_: any, record: any) => `${record.tenureMonths} MONTHS / PKR ${formatWholeAmount(Number(record.monthlyInstallmentAmount ?? 0))}` },
            { title: "Advance", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.advanceAmount ?? 0))}` },
            { title: "Required Advance", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.requiredAdvanceAmount ?? 0))}` },
            { title: "Outstanding", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.outstandingBalance ?? 0))}` },
            { title: "Form", render: (_: any, record: any) => <Tag color={record.formCompleted ? "green" : "gold"}>{record.formCompleted ? "COMPLETED" : "PENDING"}</Tag> },
            { title: "Status", dataIndex: "status", render: (value: string) => <Tag color={value === "ACTIVE" ? "green" : value === "VERIFIED" ? "blue" : value === "CLOSED" ? "default" : "gold"}>{value}</Tag> },
            { title: "Unit", render: (_: any, record: any) => record.allocatedUnit ? `${record.allocatedUnit.engineNumber} / ${record.allocatedUnit.chassisNumber}` : "-" },
            {
              title: "Actions",
              render: (_: any, record: any) => (
                <Space wrap>
                  <Button size="small" onClick={() => setSelectedApplicationId(record.id)}>Open</Button>
                  <Button size="small" onClick={() => openAdvanceTopupModal(record)} disabled={record.status !== "APPLIED" || Number(record.remainingMinimumAdvance ?? 0) <= 0}>Add Advance</Button>
                  <Button size="small" onClick={() => openCompleteFormModal(record)} disabled={record.status !== "APPLIED" || record.formCompleted}>Complete Form</Button>
                  <Button size="small" onClick={() => openVerifyModal(record)} disabled={!canCurrentUserVerifyCases || record.status !== "APPLIED" || !record.formCompleted || Number(record.remainingMinimumAdvance ?? 0) > 0}>Verify</Button>
                  <Button size="small" onClick={() => openAllocateModal(record)} disabled={!canCurrentUserAllocateCases || record.status !== "VERIFIED" || !!record.allocatedUnit}>Allocate</Button>
                  <Button size="small" type="primary" onClick={() => openDeliverModal(record)} disabled={record.status !== "VERIFIED" || !record.allocatedUnit}>Deliver</Button>
                  <Button size="small" onClick={() => openInstallmentPrints(record)}>Prints</Button>
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Card title="Monthly Installment Receivables">
        <Row gutter={[12, 12]}>
          <Col xs={24} md={6}>
            <Statistic
              title={`This Month - ${receivablesForecast.data?.currentMonth?.label ?? "-"}`}
              prefix="PKR"
              value={Number(receivablesForecast.data?.currentMonth?.amount ?? 0)}
              loading={receivablesForecast.isFetching}
            />
          </Col>
          <Col xs={24} md={6}>
            <Statistic
              title={`Next Month - ${receivablesForecast.data?.nextMonth?.label ?? "-"}`}
              prefix="PKR"
              value={Number(receivablesForecast.data?.nextMonth?.amount ?? 0)}
              loading={receivablesForecast.isFetching}
            />
          </Col>
          <Col xs={24} md={6}>
            <Statistic
              title={`Last Installment Month - ${receivablesForecast.data?.finalMonth?.label ?? "-"}`}
              prefix="PKR"
              value={Number(receivablesForecast.data?.finalMonth?.amount ?? 0)}
              loading={receivablesForecast.isFetching}
            />
          </Col>
          <Col xs={24} md={6}>
            <Statistic
              title="Total Remaining Receivable"
              prefix="PKR"
              value={Number(receivablesForecast.data?.totalRemaining ?? 0)}
              loading={receivablesForecast.isFetching}
            />
          </Col>
        </Row>
        <Alert
          style={{ marginTop: 16, marginBottom: 16 }}
          type="info"
          showIcon
          message="This forecast is built from unpaid installment schedule balances."
          description="It shows this month, next month, and every remaining installment month until the final due month."
        />
        <Table
          rowKey="key"
          size="small"
          loading={receivablesForecast.isFetching}
          pagination={false}
          locale={{ emptyText: "No installment receivables scheduled yet." }}
          dataSource={receivablesForecast.data?.months ?? []}
          columns={[
            { title: "Month", dataIndex: "label" },
            { title: "Receivable", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.amount ?? 0))}` },
            { title: "Schedules", dataIndex: "scheduleCount" },
            { title: "Cases", dataIndex: "caseCount" },
            {
              title: "Marker",
              render: (_: any, record: any) => (
                <Space wrap>
                  {record.isCurrentMonth ? <Tag color="blue">THIS MONTH</Tag> : null}
                  {record.isNextMonth ? <Tag color="green">NEXT MONTH</Tag> : null}
                  {record.isFinalMonth ? <Tag color="gold">LAST INSTALLMENT MONTH</Tag> : null}
                </Space>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        title={completeFormTarget ? `Complete Installment Form - ${completeFormTarget.applicationNumber}` : "Complete Installment Form"}
        open={!!completeFormTarget}
        onCancel={() => {
          setCompleteFormTarget(null);
          completeForm.resetFields();
          setCompleteDocumentDrafts([createInstallmentDocumentDraft()]);
        }}
        onOk={() => completeForm.submit()}
        confirmLoading={completeInstallmentForm.isPending}
        okText="Save Form"
        width={1100}
      >
        <Form form={completeForm} layout="vertical" onFinish={handleCompleteInstallmentForm} initialValues={{ paymentMethod: "CASH" }}>
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message={completeFormTarget ? `Advance already received from ${completeFormTarget.customer?.name ?? "customer"}.` : "Complete installment form"}
            description="Use this step to add guarantors, cheque details, and verification documents. Form fee can be received here if it was not taken with the advance."
          />
          <Row gutter={12}>
            <Col span={6}><Form.Item name="formFeeAmount" label="Form Fee Receive Now"><InputNumber min={0} max={1500} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="paymentMethod" label="Receipt Method" rules={[{ required: true }]}><Select options={["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER"].map((value) => ({ value, label: value.replace("_", " ") }))} /></Form.Item></Col>
            <Col span={6}><Form.Item name="referenceNumber" label="Receipt Reference"><Input placeholder="BANK / RECEIPT REFERENCE" /></Form.Item></Col>
            <Col span={6}><Form.Item name="bankName" label="Bank / Channel"><Input placeholder="BANK / CHANNEL" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={24}><Form.Item name="notes" label="Form Notes"><Input placeholder="VERIFICATION NOTES OR FORM REMARKS" /></Form.Item></Col>
          </Row>
          <Divider>Guarantors</Divider>
          <Form.List
            name="guarantors"
            rules={[
              {
                validator: async (_, value) => {
                  if (Array.isArray(value) && value.length >= 2) return;
                  throw new Error("Add at least 2 guarantors");
                },
              },
            ]}
          >
            {(fields, { add, remove }, { errors }) => (
              <Space direction="vertical" style={{ width: "100%" }} size={16}>
                {fields.map((field, index) => (
                  <Card
                    key={field.key}
                    size="small"
                    title={getInstallmentGuarantorTitle(index)}
                    extra={
                      index >= 2 ? (
                        <Button danger size="small" onClick={() => remove(field.name)}>
                          Remove
                        </Button>
                      ) : null
                    }
                  >
                    <Row gutter={12}>
                      <Col span={8}>
                        <Form.Item name={[field.name, "name"]} label="Name" rules={[{ required: true }]}>
                          <Input placeholder="Name" />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name={[field.name, "fatherName"]} label="Father Name">
                          <Input placeholder="Father Name" />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item
                          name={[field.name, "cnic"]}
                          label="CNIC"
                          rules={[{ required: true }, { pattern: /^\d{5}-\d{7}-\d$/, message: "Use format 00000-0000000-0" }]}
                        >
                          <Input
                            maxLength={15}
                            placeholder="00000-0000000-0"
                            onChange={(e) => completeForm.setFieldValue(["guarantors", field.name, "cnic"], formatCnicInput(e.target.value))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={12}>
                      <Col span={8}>
                        <Form.Item
                          name={[field.name, "contact"]}
                          label="Contact Number"
                          rules={[{ required: true }, { pattern: /^\d{4}-\d{7}$/, message: "Use format 0300-1234567" }]}
                        >
                          <Input
                            maxLength={12}
                            placeholder="0300-1234567"
                            onChange={(e) => completeForm.setFieldValue(["guarantors", field.name, "contact"], formatContactInput(e.target.value))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name={[field.name, "homeAddress"]} label="Home Address" rules={[{ required: true }]}>
                          <Input placeholder="Home Address" />
                        </Form.Item>
                      </Col>
                      <Col span={8}>
                        <Form.Item name={[field.name, "workAddress"]} label="Work Address" rules={[{ required: true }]}>
                          <Input placeholder="Work Address" />
                        </Form.Item>
                      </Col>
                    </Row>
                    <Row gutter={12}>
                      <Col span={8}>
                        <Form.Item name={[field.name, "relationship"]} label="Relationship" rules={[{ required: true }]}>
                          <Input placeholder={index === 2 ? "Support Guarantor / Maarfat Relationship" : "Relationship"} />
                        </Form.Item>
                      </Col>
                    </Row>
                  </Card>
                ))}
                <Button
                  onClick={() => add(createInstallmentGuarantorValue())}
                >
                  {fields.length === 2 ? "Add Support Guarantor / Maarfat" : "Add Another Guarantor"}
                </Button>
                {errors.length > 0 ? <Typography.Text type="danger">{errors[0]}</Typography.Text> : null}
              </Space>
            )}
          </Form.List>
          <Divider>Security Cheque</Divider>
          <Row gutter={12}>
            <Col span={6}><Form.Item name="chequeBank" label="Bank"><Input placeholder="Bank" /></Form.Item></Col>
            <Col span={6}><Form.Item name="chequeNumber" label="Cheque Number"><Input placeholder="Cheque #" /></Form.Item></Col>
            <Col span={6}><Form.Item name="chequeDate" label="Cheque Date"><Input type="date" /></Form.Item></Col>
            <Col span={6}><Form.Item name="chequeAmount" label="Cheque Amount"><InputNumber style={{ width: "100%" }} placeholder="Amount" /></Form.Item></Col>
          </Row>
          <Divider>Verification Documents</Divider>
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            showIcon
            message="Upload the actual installment case documents here."
            description="CNIC, proof of residence, salary paper, reference documents, and any signed case paper can be attached."
          />
          <Space direction="vertical" style={{ width: "100%" }}>
            {completeDocumentDrafts.map((draft: any, index: number) => (
              <Card key={draft.id} size="small">
                <Row gutter={12} align="middle">
                  <Col xs={24} md={8}>
                    <Text type="secondary">Document Type</Text>
                    <Input
                      value={draft.documentType}
                      placeholder="CNIC FRONT / CNIC BACK / RESIDENCE PROOF"
                      status={draft.error ? "error" : ""}
                      onChange={(event) => updateDocumentDraftList(setCompleteDocumentDrafts, draft.id, { documentType: event.target.value })}
                    />
                  </Col>
                  <Col xs={24} md={10}>
                    <Text type="secondary">File</Text>
                    <Input
                      type="file"
                      status={draft.error ? "error" : ""}
                      accept=".pdf,.jpg,.jpeg,.png,.webp"
                      onChange={(event) => updateDocumentDraftList(setCompleteDocumentDrafts, draft.id, { file: event.target.files?.[0] ?? null })}
                    />
                    <div><Text type="secondary">{draft.file?.name ?? "NO FILE SELECTED"}</Text></div>
                  </Col>
                  <Col xs={24} md={6} style={{ display: "flex", alignItems: "end", gap: 8 }}>
                    <Button onClick={() => addDocumentDraftRow(setCompleteDocumentDrafts)}>Add Row</Button>
                    <Button danger disabled={completeDocumentDrafts.length === 1} onClick={() => removeDocumentDraftRow(setCompleteDocumentDrafts, draft.id)}>Remove</Button>
                  </Col>
                </Row>
                {draft.error ? <Text type="danger">{draft.error}</Text> : null}
                {!draft.error && index === completeDocumentDrafts.length - 1 ? <Text type="secondary">Leave a row blank if you do not need it.</Text> : null}
              </Card>
            ))}
          </Space>
        </Form>
      </Modal>
      <Modal
        title={advanceTopupTarget ? `Receive Remaining Advance - ${advanceTopupTarget.applicationNumber}` : "Receive Remaining Advance"}
        open={!!advanceTopupTarget}
        onCancel={() => {
          setAdvanceTopupTarget(null);
          advanceTopupForm.resetFields();
        }}
        onOk={() => advanceTopupForm.submit()}
        confirmLoading={receiveMoreAdvance.isPending}
        okText="Receive Advance"
        width={760}
      >
        <Form form={advanceTopupForm} layout="vertical" onFinish={(values: any) => receiveMoreAdvance.mutate({ ...values, id: advanceTopupTarget.id })}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message={advanceTopupTarget ? `Remaining minimum advance: PKR ${formatAmount(Number(advanceTopupTarget.remainingMinimumAdvance ?? 0))}` : "Receive remaining advance"}
            description="Use this to complete the package minimum advance before verification."
          />
          <Row gutter={12}>
            <Col span={6}><Form.Item name="amount" label="Advance Amount" rules={[{ required: true }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col span={6}><Form.Item name="method" label="Receipt Method" rules={[{ required: true }]}><Select options={["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER"].map((value) => ({ value, label: value.replace("_", " ") }))} /></Form.Item></Col>
            <Col span={6}><Form.Item name="referenceNumber" label="Receipt Reference"><Input placeholder="BANK / RECEIPT REFERENCE" /></Form.Item></Col>
            <Col span={6}><Form.Item name="bankName" label="Bank / Channel"><Input placeholder="BANK / CHANNEL" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col span={24}><Form.Item name="notes" label="Notes"><Input placeholder="ADVANCE TOP-UP NOTES" /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>
      {selectedLedgerCase && (
        <Card title={`Installment Case Desk - ${selectedLedgerCase.applicationNumber}`}>
          <Row gutter={[12, 12]}>
            <Col xs={24} md={6}><Statistic title="Cash Price" prefix="PKR" value={Number(selectedLedgerCase.cashPrice ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Advance Received" prefix="PKR" value={Number(selectedLedgerCase.advanceAmount ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Required Advance" prefix="PKR" value={Number(selectedLedgerCase.requiredAdvanceAmount ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Interest" prefix="PKR" value={Number(selectedLedgerCase.interestAmount ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Outstanding Balance" prefix="PKR" value={Number(selectedLedgerCase.outstandingBalance ?? 0)} /></Col>
          </Row>
          <Row gutter={[12, 12]} style={{ marginTop: 8 }}>
            <Col xs={24} md={6}><Statistic title="Monthly Installment" prefix="PKR" value={Number(selectedLedgerCase.monthlyInstallmentAmount ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Tenure" value={`${selectedLedgerCase.tenureMonths ?? 0} Months`} /></Col>
            <Col xs={24} md={6}><Statistic title="Form Fee" prefix="PKR" value={Number(selectedLedgerCase.formFeeAmount ?? 0)} /></Col>
            <Col xs={24} md={6}><Statistic title="Advance Shortfall" prefix="PKR" value={Number(selectedLedgerCase.remainingMinimumAdvance ?? 0)} /></Col>
          </Row>
          <Alert
            style={{ marginTop: 16 }}
            type={selectedLedgerCase.status === "ACTIVE" ? "success" : selectedLedgerCase.status === "VERIFIED" ? "info" : "warning"}
            message={`STATUS: ${selectedLedgerCase.status}`}
            description={[
              selectedLedgerCase.formCompleted ? "FORM COMPLETED." : "FORM PENDING. COMPLETE GUARANTORS, CHEQUE, AND DOCUMENTS BEFORE VERIFICATION.",
              Number(selectedLedgerCase.remainingMinimumAdvance ?? 0) > 0 ? `MINIMUM ADVANCE SHORTFALL: PKR ${formatAmount(Number(selectedLedgerCase.remainingMinimumAdvance ?? 0))}. RECEIVE THE REMAINING ADVANCE BEFORE VERIFICATION.` : "MINIMUM ADVANCE FULLY RECEIVED.",
              selectedLedgerCase.verifiedAt ? `VERIFIED ON: ${new Date(selectedLedgerCase.verifiedAt).toLocaleDateString()}.` : "VERIFICATION PENDING.",
              `FORM FEE PAID: PKR ${formatAmount(Number(selectedLedgerCase.formFeePaid ?? selectedLedgerCase.formFeeAmount ?? 0))}.`,
              Number(selectedLedgerCase.formFeeRemaining ?? 0) > 0 ? `FORM FEE REMAINING: PKR ${formatAmount(Number(selectedLedgerCase.formFeeRemaining ?? 0))}.` : "FORM FEE FULLY RECEIVED.",
              selectedLedgerCase.allocatedUnit ? `ALLOCATED UNIT: ${selectedLedgerCase.allocatedUnit.engineNumber} / ${selectedLedgerCase.allocatedUnit.chassisNumber}.` : selectedLedgerCase.status === "VERIFIED" ? "VERIFIED. BIKE ALLOCATION IS STILL PENDING." : "NO BIKE ALLOCATED YET.",
              selectedLedgerCase.deliveredAt ? `DELIVERED: ${new Date(selectedLedgerCase.deliveredAt).toLocaleDateString()}` : "NOT DELIVERED YET.",
            ].join(" ")}
          />
          <Tabs
            style={{ marginTop: 16 }}
            items={[
              {
                key: "schedule",
                label: "Ledger Schedule",
                children: (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={selectedSchedules}
                    columns={[
                      { title: "#", dataIndex: "installmentNo", width: 70 },
                      { title: "Due Date", dataIndex: "dueDate", render: (value: any) => value ? new Date(value).toLocaleDateString() : "-" },
                      { title: "Amount", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.amount ?? 0))}` },
                      { title: "Paid", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.paidAmount ?? 0))}` },
                      { title: "Remaining", render: (_: any, record: any) => `PKR ${formatAmount(Math.max(Number(record.amount ?? 0) - Number(record.paidAmount ?? 0), 0))}` },
                      { title: "Status", dataIndex: "status", render: (value: string) => <Tag>{value}</Tag> },
                    ]}
                  />
                ),
              },
              {
                key: "recovery",
                label: "Receive Installment",
                children: selectedLedgerCase.status === "ACTIVE" ? (
                  <Form form={paymentForm} layout="vertical" onFinish={(values: any) => receiveInstallment.mutate(values)}>
                    <Row gutter={12}>
                      <Col xs={24} md={8}>
                        <Form.Item name="scheduleId" label="Installment" rules={[{ required: true }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            onChange={handleScheduleSelection}
                            options={unpaidSchedules.map((schedule: any) => {
                              const remaining = Math.max(Number(schedule.amount ?? 0) - Number(schedule.paidAmount ?? 0), 0);
                              return {
                                value: schedule.id,
                                label: `#${schedule.installmentNo} | ${new Date(schedule.dueDate).toLocaleDateString()} | BAL PKR ${formatWholeAmount(remaining)}`,
                              };
                            })}
                          />
                        </Form.Item>
                      </Col>
                      <Col xs={24} md={4}><Form.Item name="amount" label="Received Amount" rules={[{ required: true }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
                      <Col xs={24} md={4}><Form.Item name="method" label="Method" rules={[{ required: true }]}><Select options={["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "PAYORDER", "DD", "OTHER"].map((value) => ({ value, label: value.replace("_", " ") }))} /></Form.Item></Col>
                      <Col xs={24} md={4}><Form.Item name="referenceNumber" label="Reference #"><Input /></Form.Item></Col>
                      <Col xs={24} md={4}><Form.Item name="bankName" label="Bank / Channel"><Input /></Form.Item></Col>
                    </Row>
                    <Row gutter={12}>
                      <Col xs={24} md={18}><Form.Item name="notes" label="Notes"><Input placeholder="INSTALLMENT RECEIPT NOTES" /></Form.Item></Col>
                      <Col xs={24} md={6} style={{ display: "flex", alignItems: "end" }}><Button type="primary" htmlType="submit" loading={receiveInstallment.isPending}>Receive Installment</Button></Col>
                    </Row>
                  </Form>
                ) : (
                  <Alert type="warning" showIcon message="Installment recovery opens after delivery and ledger creation." />
                ),
              },
              {
                key: "ledger",
                label: "Ledger Entries",
                children: (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    dataSource={selectedLedgerCase.ledgerEntries ?? []}
                    columns={[
                      { title: "Date", dataIndex: "entryDate", render: (value: any) => value ? new Date(value).toLocaleDateString() : "-" },
                      { title: "Type", dataIndex: "entryType" },
                      { title: "Description", dataIndex: "description" },
                      { title: "Debit", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.debit ?? 0))}` },
                      { title: "Credit", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.credit ?? 0))}` },
                      { title: "Balance", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.balanceAfter ?? 0))}` },
                      { title: "Reference", dataIndex: "referenceNumber", render: (value: any) => value || "-" },
                    ]}
                  />
                ),
              },
              {
                key: "documents",
                label: `Documents (${selectedLedgerCase.documents?.length ?? 0})`,
                children: (
                  <Space direction="vertical" style={{ width: "100%" }}>
                    <Table
                      rowKey="id"
                      size="small"
                      pagination={false}
                      locale={{ emptyText: "No installment documents uploaded yet." }}
                      dataSource={selectedLedgerCase.documents ?? []}
                      columns={[
                        { title: "Document Type", dataIndex: "documentType" },
                        { title: "File", render: (_: any, record: any) => record.fileName || record.fileKey || "-" },
                        {
                          title: "Action",
                          render: (_: any, record: any) => (
                            <Button
                              size="small"
                              onClick={async () => {
                                try {
                                  await openStoredFile(record.fileKey);
                                } catch (error: any) {
                                  message.error(getApiErrorMessage(error, "Failed to open installment document"));
                                }
                              }}
                            >
                              Open
                            </Button>
                          ),
                        },
                      ]}
                    />
                    <Divider>Upload More Documents</Divider>
                    <Space direction="vertical" style={{ width: "100%" }}>
                      {caseDocumentDrafts.map((draft: any) => (
                        <Card key={draft.id} size="small">
                          <Row gutter={12} align="middle">
                            <Col xs={24} md={8}>
                              <Text type="secondary">Document Type</Text>
                              <Input
                                value={draft.documentType}
                                placeholder="FORM / CNIC / VERIFICATION PAPER"
                                status={draft.error ? "error" : ""}
                                onChange={(event) => updateDocumentDraftList(setCaseDocumentDrafts, draft.id, { documentType: event.target.value })}
                              />
                            </Col>
                            <Col xs={24} md={10}>
                              <Text type="secondary">File</Text>
                              <Input
                                type="file"
                                status={draft.error ? "error" : ""}
                                accept=".pdf,.jpg,.jpeg,.png,.webp"
                                onChange={(event) => updateDocumentDraftList(setCaseDocumentDrafts, draft.id, { file: event.target.files?.[0] ?? null })}
                              />
                              <div><Text type="secondary">{draft.file?.name ?? "NO FILE SELECTED"}</Text></div>
                            </Col>
                            <Col xs={24} md={6} style={{ display: "flex", alignItems: "end", gap: 8 }}>
                              <Button onClick={() => addDocumentDraftRow(setCaseDocumentDrafts)}>Add Row</Button>
                              <Button danger disabled={caseDocumentDrafts.length === 1} onClick={() => removeDocumentDraftRow(setCaseDocumentDrafts, draft.id)}>Remove</Button>
                            </Col>
                          </Row>
                          {draft.error ? <Text type="danger">{draft.error}</Text> : null}
                        </Card>
                      ))}
                    </Space>
                    <Button type="primary" loading={addDocuments.isPending} onClick={handleAddCaseDocuments}>
                      Upload Documents
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      )}
      {isSelectedCaseAdminOverrideReady && selectedLedgerCase && (
        <Card title="Admin Override Schedule">
          <Form form={overrideForm} layout="inline" className="stacked-inline-form" onFinish={(values: any) => scheduleOverride.mutate(values)}>
            <Form.Item name="scheduleId" label="Installment" rules={[{ required: true }]}>
              <Select
                style={{ width: 280 }}
                options={selectedSchedules.map((schedule: any) => ({
                  value: schedule.id,
                  label: `#${schedule.installmentNo} | ${new Date(schedule.dueDate).toLocaleDateString()} | PKR ${formatWholeAmount(Number(schedule.amount ?? 0))}`,
                }))}
              />
            </Form.Item>
            <Form.Item name="amount" label="New Amount" rules={[{ required: true }]}>
              <InputNumber min={0} style={{ width: 160 }} />
            </Form.Item>
            <Form.Item name="reason" label="Reason" rules={[{ required: true }]}><Input placeholder="Override reason" /></Form.Item>
            <Form.Item className="stacked-inline-action">
              <Button type="primary" htmlType="submit" loading={scheduleOverride.isPending}>Apply Override</Button>
            </Form.Item>
          </Form>
        </Card>
      )}
      <Modal
        title={verifyTarget ? `Verify Installment Case - ${verifyTarget.applicationNumber}` : "Verify Installment Case"}
        open={!!verifyTarget}
        onCancel={() => setVerifyTarget(null)}
        onOk={() => verifyTarget && verify.mutate({ id: verifyTarget.id })}
        confirmLoading={verify.isPending}
        okText="Verify Case"
        width={980}
      >
        <Space direction="vertical" style={{ width: "100%" }} size={16}>
          <Alert
            type="info"
            showIcon
            message={verifyTarget?.model ? `REVIEW GUARANTOR AND CHEQUE DETAILS FOR ${getModelDisplayName(verifyTarget.model)}` : "Review installment case details before verification."}
            description="Verification is allowed for Admin and Shaban only. Bike allocation is a separate next step."
          />
          <Descriptions bordered size="small" column={2}>
            <Descriptions.Item label="Customer">{verifyTarget?.customer?.name ?? "-"}</Descriptions.Item>
            <Descriptions.Item label="Case #">{verifyTarget?.applicationNumber ?? "-"}</Descriptions.Item>
            <Descriptions.Item label="Model">{verifyTarget?.model ? getModelDisplayName(verifyTarget.model) : "-"}</Descriptions.Item>
            <Descriptions.Item label="Package">{verifyTarget?.plan?.planName ?? `${verifyTarget?.tenureMonths ?? 0} MONTHS`}</Descriptions.Item>
            <Descriptions.Item label="Advance Received">{`PKR ${formatAmount(Number(verifyTarget?.advanceAmount ?? 0))}`}</Descriptions.Item>
            <Descriptions.Item label="Required Advance">{`PKR ${formatAmount(Number(verifyTarget?.requiredAdvanceAmount ?? 0))}`}</Descriptions.Item>
            <Descriptions.Item label="Outstanding">{`PKR ${formatAmount(Number(verifyTarget?.outstandingBalance ?? 0))}`}</Descriptions.Item>
            <Descriptions.Item label="Documents">{Array.isArray(verifyTarget?.documents) && verifyTarget.documents.length > 0 ? verifyTarget.documents.map((document: any) => document.documentType).join(", ") : "NO DOCUMENTS ATTACHED"}</Descriptions.Item>
          </Descriptions>
          <Divider style={{ margin: "4px 0" }}>Guarantors</Divider>
          <Row gutter={[12, 12]}>
            {(verifyTarget?.guarantors ?? []).map((guarantor: any, index: number) => (
              <Col xs={24} md={12} key={guarantor.id ?? `${guarantor.cnic}-${index}`}>
                <Card size="small" title={getInstallmentGuarantorTitle(index)}>
                  <Descriptions size="small" column={1}>
                    <Descriptions.Item label="Name">{guarantor.name ?? "-"}</Descriptions.Item>
                    <Descriptions.Item label="Father Name">{guarantor.fatherName ?? "-"}</Descriptions.Item>
                    <Descriptions.Item label="CNIC">{guarantor.cnic ?? "-"}</Descriptions.Item>
                    <Descriptions.Item label="Contact">{guarantor.contact ?? "-"}</Descriptions.Item>
                    <Descriptions.Item label="Relationship">{guarantor.relationship ?? "-"}</Descriptions.Item>
                    <Descriptions.Item label="Home Address">{guarantor.homeAddress || guarantor.address || "-"}</Descriptions.Item>
                    <Descriptions.Item label="Work Address">{guarantor.workAddress || "-"}</Descriptions.Item>
                  </Descriptions>
                </Card>
              </Col>
            ))}
          </Row>
          {(verifyTarget?.guarantors ?? []).length === 0 ? <Alert type="warning" showIcon message="No guarantor details are available on this case yet." /> : null}
          <Divider style={{ margin: "4px 0" }}>Security Cheque</Divider>
          {(verifyTarget?.cheques ?? []).length > 0 ? (
            <Table
              rowKey={(record: any) => record.id ?? record.chequeNumber}
              size="small"
              pagination={false}
              dataSource={verifyTarget?.cheques ?? []}
              columns={[
                { title: "Bank", dataIndex: "bankName" },
                { title: "Cheque #", dataIndex: "chequeNumber" },
                { title: "Date", dataIndex: "chequeDate", render: (value: any) => value ? new Date(value).toLocaleDateString() : "-" },
                { title: "Amount", render: (_: any, record: any) => `PKR ${formatAmount(Number(record.amount ?? 0))}` },
                { title: "Status", dataIndex: "status", render: (value: string) => value || "-" },
              ]}
            />
          ) : (
            <Alert type="warning" showIcon message="No security cheque is attached to this installment case yet." />
          )}
        </Space>
      </Modal>
      <Modal
        title={allocateTarget ? `Allocate Bike - ${allocateTarget.applicationNumber}` : "Allocate Bike"}
        open={!!allocateTarget}
        onCancel={() => {
          setAllocateTarget(null);
          allocateForm.resetFields();
        }}
        onOk={() => allocateForm.submit()}
        confirmLoading={allocate.isPending}
        okText="Allocate Bike"
      >
        <Form form={allocateForm} layout="vertical" onFinish={(values: any) => allocate.mutate({ id: allocateTarget.id, unitId: values.unitId })}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message={allocateTarget?.model ? `ALLOCATE A BIKE FOR ${getModelDisplayName(allocateTarget.model)}` : "Allocate the bike to this verified installment case."}
            description="Allocation is handled separately after verification. Shaban can reserve the exact engine and chassis for this case."
          />
          <Form.Item name="unitId" label="Available Bike" rules={[{ required: true, message: "Please select a bike to allocate" }]}>
            <Select
              showSearch
              optionFilterProp="label"
              loading={availableUnits.isFetching}
              options={(availableUnits.data ?? []).map((unit: any) => ({
                value: unit.id,
                label: `${unit.engineNumber} | ${unit.chassisNumber} | ${unit.color}`,
              }))}
            />
          </Form.Item>
          {(availableUnits.data ?? []).length === 0 && !availableUnits.isFetching && (
            <Alert type="warning" showIcon message="No in-stock bike is available for this installment model right now." />
          )}
        </Form>
      </Modal>
      <Modal
        title={deliverTarget ? `Deliver Bike - ${deliverTarget.applicationNumber}` : "Deliver Bike"}
        open={!!deliverTarget}
        onCancel={() => setDeliverTarget(null)}
        onOk={() => deliverForm.submit()}
        confirmLoading={deliver.isPending}
        okText="Deliver & Open Ledger"
      >
        <Form form={deliverForm} layout="vertical" onFinish={(values: any) => deliver.mutate({ id: deliverTarget.id, firstDueDate: values.firstDueDate })}>
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 12 }}
            message={deliverTarget?.allocatedUnit ? `ALLOCATED UNIT: ${deliverTarget.allocatedUnit.engineNumber} / ${deliverTarget.allocatedUnit.chassisNumber}` : "This case will create the ledger and full installment schedule on delivery."}
          />
          <Form.Item name="firstDueDate" label="First Due Date" rules={[{ required: true }]}>
            <Input type="date" />
          </Form.Item>
        </Form>
      </Modal>
      {printDialogNode}
    </Space>
  );
}

function Dvrs() {
  const [payableForm] = Form.useForm();
  const [createForm] = Form.useForm();
  const [assignForm] = Form.useForm();
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const [dvrsCustomerSearch, setDvrsCustomerSearch] = useState("");
  const [dvrsVehicleSearch, setDvrsVehicleSearch] = useState("");
  const [selectedDvrsCustomerOption, setSelectedDvrsCustomerOption] = useState<any | null>(null);
  const [selectedDvrsVehicleOption, setSelectedDvrsVehicleOption] = useState<any | null>(null);
  const [assignTarget, setAssignTarget] = useState<any | null>(null);
  const selectedDvrsId = Form.useWatch("dvrsId", payableForm);
  const dvrsReceivedAmount = Form.useWatch("receivedAmount", createForm);
  const matchedBikeLookupKey = Form.useWatch("matchedBikeLookupKey", createForm);
  const { data: models } = useModels();
  const dvrsModelGroups = useMemo(() => buildModelCatalogGroups(models ?? []), [models]);
  const dvrsModelOptions = useMemo(() => buildDvrsModelOptions(dvrsModelGroups), [dvrsModelGroups]);
  const { data, refetch } = useQuery({ queryKey: ["dvrs"], queryFn: async () => (await api.get("/dvrs")).data });
  const { data: dvrsCustomers, refetch: refetchCustomers, isFetching: isFetchingDvrsCustomers } = useCustomers(dvrsCustomerSearch);
  const dvrsVehicleLookup = useDvrsCustomerLookup(dvrsVehicleSearch);
  const dvrsRecordOptions = useMemo(() => buildDvrsRecordOptions(data ?? []), [data]);
  const { data: vendors } = useQuery({ queryKey: ["dvrs-vendors"], queryFn: async () => (await api.get("/dvrs/vendors")).data });
  const { data: payableSummary, refetch: refetchPayableSummary } = useQuery({ queryKey: ["dvrs-payable-summary"], queryFn: async () => (await api.get("/dvrs/payables-summary")).data });
  const { data: payableDetail, refetch: refetchPayableDetail } = useQuery({ queryKey: ["dvrs-payables", selectedDvrsId], enabled: !!selectedDvrsId, queryFn: async () => (await api.get(`/dvrs/${selectedDvrsId}/payables`)).data });

  const dvrsCustomerOptions = useMemo(() => {
    const rows = buildDvrsCustomerOptions(dvrsCustomers ?? []);
    if (!selectedDvrsCustomerOption || rows.some((row) => row.value === selectedDvrsCustomerOption.value)) {
      return rows;
    }
    return [selectedDvrsCustomerOption, ...rows];
  }, [dvrsCustomers, selectedDvrsCustomerOption]);

  const dvrsVehicleOptions = useMemo(() => {
    const rows = buildDvrsVehicleLookupOptions(dvrsVehicleLookup.data ?? []);
    if (!selectedDvrsVehicleOption || rows.some((row) => row.value === selectedDvrsVehicleOption.value)) {
      return rows;
    }
    return [selectedDvrsVehicleOption, ...rows];
  }, [dvrsVehicleLookup.data, selectedDvrsVehicleOption]);

  const matchedVehicleOption = useMemo(
    () => dvrsVehicleOptions.find((option) => option.value === matchedBikeLookupKey) ?? selectedDvrsVehicleOption,
    [dvrsVehicleOptions, matchedBikeLookupKey, selectedDvrsVehicleOption],
  );

  useEffect(() => {
    if (Number(dvrsReceivedAmount ?? 0) > 0 && createForm.getFieldValue("approveCredit")) {
      createForm.setFieldValue("approveCredit", false);
    }
  }, [createForm, dvrsReceivedAmount]);

  const createManualDvrs = useMutation({
    mutationFn: async (v: any) => {
      const { matchedBikeLookupKey, ...payload } = v;
      return api.post("/dvrs", {
        ...payload,
        totalCharges: Number(v.totalCharges),
        receivedAmount: Number(v.receivedAmount || 0),
        approveCredit: Boolean(v.approveCredit),
      });
    },
    onSuccess: async () => {
      message.success("DVRS record created");
      createForm.resetFields();
      setDvrsCustomerSearch("");
      setDvrsVehicleSearch("");
      setSelectedDvrsCustomerOption(null);
      setSelectedDvrsVehicleOption(null);
      await refetch();
      await refetchPayableSummary();
    },
    onError: (err: any) => {
      if (applyApiFieldErrors(createForm, err)) {
        message.error(getApiErrorMessage(err, "FIX THE HIGHLIGHTED DVRS FIELDS"));
        return;
      }
      message.error(getApiErrorMessage(err, "Failed to create DVRS record"));
    },
  });
  const addMove = useMutation({ mutationFn: async (v: any) => api.post(`/dvrs/${v.dvrsId}/movement`, { receiverName: v.receiverName, receiverCnic: v.receiverCnic }), onSuccess: async () => { message.success("Movement added"); await refetch(); }, onError: (err: any) => message.error(err?.response?.data?.message ?? "Failed to add movement") });
  const approveCredit = useMutation({
    mutationFn: async (id: string) => api.post(`/dvrs/${id}/approve-credit`),
    onSuccess: async () => {
      message.success("DVRS credit approved");
      await refetch();
    },
    onError: (err: any) => message.error(getApiErrorMessage(err, "Failed to approve DVRS credit")),
  });
  const adjustCharge = useMutation({ mutationFn: async (v: any) => api.patch(`/dvrs/${v.dvrsId}/charges`, { charges: [{ component: v.component, amount: Number(v.amount) }] }), onSuccess: async () => { message.success("Charges adjusted"); await refetch(); } });
  const addPayable = useMutation({
    mutationFn: async (v: any) => api.post(`/dvrs/${v.dvrsId}/payables`, { vendor: v.vendor, costAmount: Number(v.costAmount), paidAmount: Number(v.paidAmount || 0), notes: v.notes }),
    onSuccess: async () => {
      message.success("DVRS vendor cost added");
      payableForm.resetFields(["vendor", "costAmount", "paidAmount", "notes"]);
      await refetch();
      await refetchPayableSummary();
      await refetchPayableDetail();
    },
    onError: (err: any) => message.error(getApiErrorMessage(err, "Failed to add DVRS vendor cost")),
  });
  const assignNumber = useMutation({
    mutationFn: async (v: any) => api.post(`/dvrs/${v.dvrsId}/assign-number`, { assignedNumber: v.assignedNumber, assignedDate: v.assignedDate }),
    onSuccess: async () => {
      message.success("Registration number assigned");
      setAssignTarget(null);
      assignForm.resetFields();
      await refetch();
      await refetchPayableSummary();
    },
    onError: (err: any) => message.error(getApiErrorMessage(err, "Failed to assign registration number")),
  });

  const applyDvrsVehicleSelection = (_value: string, option: any) => {
    const currentCharges = Number(createForm.getFieldValue("totalCharges") ?? 0);
    const baseModelName = option?.model
      ? getDvrsModelDisplayName(option.model)
      : createForm.getFieldValue("model") || "";
    setSelectedDvrsVehicleOption(option ?? null);
    createForm.setFieldsValue({
      matchedBikeLookupKey: option?.value,
      type: option?.type ?? createForm.getFieldValue("type") ?? "NEW",
      model: baseModelName,
      engineNumber: option?.engineNumber || createForm.getFieldValue("engineNumber") || "",
      chassisNumber: option?.chassisNumber || createForm.getFieldValue("chassisNumber") || "",
      totalCharges: currentCharges > 0 ? currentCharges : Number(option?.defaultCharges ?? 0),
    });
  };

  const openAssignModal = (record: any) => {
    setAssignTarget(record);
    assignForm.setFieldsValue({
      dvrsId: record.id,
      assignedNumber: record.assignedNumber ?? "",
      assignedDate: record.assignedAt ? String(record.assignedAt).slice(0, 10) : currentLocalDateInputValue(),
    });
  };

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card title="Create DVRS Record">
        <Form form={createForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => createManualDvrs.mutate(v)}>
          <Form.Item label="Customer" required>
            <Space.Compact>
              <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                <Select
                  style={{ width: 340 }}
                  showSearch
                  filterOption={false}
                  optionFilterProp="label"
                  optionLabelProp="selectedLabel"
                  popupMatchSelectWidth={520}
                  optionRender={(option) => <div style={{ whiteSpace: "normal", lineHeight: 1.35 }}>{String(option.data.label ?? "")}</div>}
                  placeholder="Search customer / CNIC / contact"
                  onSearch={(value) => setDvrsCustomerSearch(value)}
                  onSelect={(_value, option) => setSelectedDvrsCustomerOption(option)}
                  onClear={() => setSelectedDvrsCustomerOption(null)}
                  options={dvrsCustomerOptions}
                  loading={isFetchingDvrsCustomers}
                  notFoundContent="No customer found. Use + New."
                  allowClear
                />
              </Form.Item>
              <QuickAddCustomerButton
                initialValues={guessCustomerDraftFromSearch(dvrsCustomerSearch)}
                onCreated={async (created) => {
                  await refetchCustomers();
                  if (!created?.id) return;
                  const nextOption = {
                    label: [created.name, created.cnic, created.contactNumber].filter(Boolean).join(" | "),
                    selectedLabel: created.name,
                    value: created.id,
                    customerId: created.id,
                    name: created.name,
                    cnic: created.cnic,
                    contactNumber: created.contactNumber,
                  };
                  setSelectedDvrsCustomerOption(nextOption);
                  createForm.setFieldsValue({ customerId: created.id });
                  setDvrsCustomerSearch("");
                }}
              />
            </Space.Compact>
          </Form.Item>
          <Form.Item
            name="matchedBikeLookupKey"
            label="Match Sold Bike"
            extra={matchedVehicleOption
              ? [
                  matchedVehicleOption.customerName ? `Buyer: ${matchedVehicleOption.customerName}` : null,
                  matchedVehicleOption.referenceNumber ? `Reference: ${matchedVehicleOption.referenceNumber}` : null,
                ]
                  .filter(Boolean)
                  .join(" | ")
              : "Optional. Use this to match the sold bike, then register it on the selected customer."}
          >
            <Select
              style={{ width: 420 }}
              showSearch
              allowClear
              filterOption={false}
              optionFilterProp="label"
              optionLabelProp="selectedLabel"
              popupMatchSelectWidth={760}
              optionRender={(option) => <div style={{ whiteSpace: "normal", lineHeight: 1.35 }}>{String(option.data.label ?? "")}</div>}
              placeholder="Search sold bike / buyer / CNIC / contact / engine / chassis"
              onSearch={(value) => setDvrsVehicleSearch(value)}
              onSelect={applyDvrsVehicleSelection}
              onClear={() => {
                setSelectedDvrsVehicleOption(null);
                createForm.setFieldValue("matchedBikeLookupKey", undefined);
              }}
              options={dvrsVehicleOptions}
              loading={dvrsVehicleLookup.isFetching}
              notFoundContent={dvrsVehicleSearch.trim().length >= 2 ? "No sold bike found" : "Type to search sold bike data"}
            />
          </Form.Item>
          <Form.Item name="type" label="Type" initialValue="NEW" rules={[{ required: true }]}><Select style={{ width: 140 }} options={[{ value: "NEW" }, { value: "TRANSFER" }]} /></Form.Item>
          <Form.Item name="model" label="Model" rules={[{ required: true }]}>
            <Select
              style={{ width: 180 }}
              showSearch
              optionFilterProp="label"
              placeholder="Select model"
              options={dvrsModelOptions}
            />
          </Form.Item>
          <Form.Item name="engineNumber" label="Engine #" rules={[{ required: true, message: "Engine is required" }]}><Input placeholder="Engine #" style={{ width: 170 }} /></Form.Item>
          <Form.Item name="chassisNumber" label="Chassis #" rules={[{ required: true, message: "Chassis is required" }]}><Input placeholder="Chassis #" style={{ width: 170 }} /></Form.Item>
          <Form.Item name="totalCharges" label="Total Charges" rules={[{ required: true }]}><InputNumber placeholder="Total Charges" min={0} /></Form.Item>
          <Form.Item name="receivedAmount" label="Received Amount" initialValue={0}><InputNumber placeholder="Received Amount" min={0} /></Form.Item>
          <Form.Item name="approveCredit" label="Approve Credit" valuePropName="checked">
            <Checkbox disabled={Number(dvrsReceivedAmount ?? 0) > 0}>Mark as approved credit for no-payment DVRS</Checkbox>
          </Form.Item>
          <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit" loading={createManualDvrs.isPending}>Create DVRS</Button></Form.Item>
        </Form>
      </Card>
            <Card title="DVRS File Movement"><Form layout="inline" className="stacked-inline-form" onFinish={(v: any) => addMove.mutate(v)}><Form.Item name="dvrsId" label="DVRS Record" rules={[{ required: true }]}><Select style={{ width: 560 }} showSearch optionFilterProp="label" optionLabelProp="selectedLabel" popupMatchSelectWidth={720} optionRender={(option) => <div style={{ whiteSpace: "normal", lineHeight: 1.35 }}>{String(option.data.label ?? "")}</div>} placeholder="Search DVRS / Name / Engine / Chassis / Assigned #" options={dvrsRecordOptions} /></Form.Item><Form.Item name="receiverName" label="Receiver" rules={[{ required: true }]}><Input placeholder="Receiver" /></Form.Item><Form.Item name="receiverCnic" label="Receiver CNIC" rules={[{ pattern: /^\d{5}-\d{7}-\d$/, message: "Use format 00000-0000000-0" }]}><Input maxLength={15} placeholder="Receiver CNIC" /></Form.Item><Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit">Add</Button></Form.Item></Form></Card>
      <Card title="Admin Charge Adjustment"><Form layout="inline" className="stacked-inline-form" onFinish={(v: any) => adjustCharge.mutate(v)}><Form.Item name="dvrsId" label="DVRS Record" rules={[{ required: true }]}><Select style={{ width: 560 }} showSearch optionFilterProp="label" optionLabelProp="selectedLabel" popupMatchSelectWidth={720} optionRender={(option) => <div style={{ whiteSpace: "normal", lineHeight: 1.35 }}>{String(option.data.label ?? "")}</div>} placeholder="Search DVRS / Name / Engine / Chassis / Assigned #" options={dvrsRecordOptions} /></Form.Item><Form.Item name="component" label="Component" rules={[{ required: true }]}><Input placeholder="Component" /></Form.Item><Form.Item name="amount" label="Amount" rules={[{ required: true }]}><InputNumber placeholder="Amount" /></Form.Item><Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit">Adjust</Button></Form.Item></Form></Card>
      <Card title="DVRS Vendor Cost / Payables">
        <Alert
          type="info"
          showIcon
          message="Adding vendor cost posts a DVRS expense and keeps the unpaid balance in payable tracking."
          style={{ marginBottom: 12 }}
        />
        <Form form={payableForm} layout="inline" className="stacked-inline-form" onFinish={(v: any) => addPayable.mutate(v)}>
          <Form.Item name="dvrsId" label="DVRS Record" rules={[{ required: true }]}><Select style={{ width: 560 }} showSearch optionFilterProp="label" optionLabelProp="selectedLabel" popupMatchSelectWidth={720} optionRender={(option) => <div style={{ whiteSpace: "normal", lineHeight: 1.35 }}>{String(option.data.label ?? "")}</div>} placeholder="Search DVRS / Name / Engine / Chassis / Assigned #" options={dvrsRecordOptions} /></Form.Item>
          <Form.Item name="vendor" label="Vendor" rules={[{ required: true }]}><Select style={{ width: 160 }} placeholder="Vendor" options={(vendors ?? ["Faizan", "Zia"]).map((v: string) => ({ value: v }))} /></Form.Item>
          <Form.Item name="costAmount" label="Cost" rules={[{ required: true }]}><InputNumber placeholder="Cost" min={1} /></Form.Item>
          <Form.Item name="paidAmount" label="Paid Amount" initialValue={0}><InputNumber placeholder="Paid" min={0} /></Form.Item>
          <Form.Item name="notes" label="Notes"><Input placeholder="Notes" style={{ width: 220 }} /></Form.Item>
          <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit" loading={addPayable.isPending}>Add Cost</Button></Form.Item>
        </Form>
        {selectedDvrsId && <><Divider /><Text strong>{`Total Cost: PKR ${Number(payableDetail?.summary?.totalCost ?? 0).toLocaleString()} | Paid: PKR ${Number(payableDetail?.summary?.totalPaid ?? 0).toLocaleString()} | Payable: PKR ${Number(payableDetail?.summary?.totalPayable ?? 0).toLocaleString()}`}</Text><Table rowKey="id" size="small" dataSource={payableDetail?.entries ?? []} columns={[{ title: "Date", dataIndex: "date" }, { title: "Vendor", dataIndex: "vendor" }, { title: "Cost", dataIndex: "costAmount" }, { title: "Paid", dataIndex: "paidAmount" }, { title: "Notes", dataIndex: "notes" }]} /></>}
      </Card>
      <Card title="DVRS Registry">
        <Table rowKey="id" dataSource={data ?? []} columns={[
          { title: "DVRS#", dataIndex: "dvrsNumber" },
          { title: "Customer", render: (_: any, r: any) => r.customer.name },
          { title: "Type", dataIndex: "type" },
          { title: "Model", dataIndex: "model", render: (value: string) => getDvrsModelDisplayName(value) },
          { title: "Engine", dataIndex: "engineNumber" },
          { title: "Chassis", dataIndex: "chassisNumber" },
          { title: "Assigned #", dataIndex: "assignedNumber", render: (v: string) => v || "-" },
          { title: "Charges", dataIndex: "totalCharges" },
          { title: "Received", dataIndex: "paidAmount" },
          { title: "Remaining", dataIndex: "remainingAmount" },
          { title: "Cost", render: (_: any, r: any) => payableSummary?.[r.id]?.totalCost ?? 0 },
          { title: "Payable", render: (_: any, r: any) => payableSummary?.[r.id]?.totalPayable ?? 0 },
          { title: "Net Profit", render: (_: any, r: any) => r.assignedNumber ? Number((Number(r.totalCharges ?? 0) - Number(payableSummary?.[r.id]?.totalCost ?? 0)).toFixed(2)) : 0 },
          { title: "Moves", render: (_: any, r: any) => r.movements.length },
          { title: "Status", dataIndex: "status", render: (v: string) => <Tag color={v === "CLOSED" ? "green" : "orange"}>{v}</Tag> },
          {
            title: "Actions",
            render: (_: any, r: any) => (
              <Space>
                <Button size="small" onClick={() => openPrintDialog({ title: r.dvrsNumber ? `DVRS ${r.dvrsNumber}` : "DVRS print", subtitle: r.customer?.name ? `Customer: ${r.customer.name}` : "DVRS receipt", note: "Use this receipt for the current DVRS record.", options: [buildEntityPrintOption({ key: "dvrs-a5", label: "DVRS Receipt", description: "A5 DVRS receipt print.", entity: "dvrs", id: r.id, fallbackMessage: "Failed to print DVRS receipt" })] })}>Prints</Button>
                <Button size="small" onClick={() => openAssignModal(r)} disabled={!!r.assignedNumber}>Assign Number</Button>
                {Number(r.paidAmount ?? 0) <= 0 && r.status === "DRAFT" ? <Button size="small" onClick={() => approveCredit.mutate(r.id)}>Approve Credit</Button> : null}
              </Space>
            ),
          },
        ]} />
      </Card>
      <Modal
        title={assignTarget?.dvrsNumber ? `Assign Number - ${assignTarget.dvrsNumber}` : "Assign Number"}
        open={!!assignTarget}
        onCancel={() => {
          setAssignTarget(null);
          assignForm.resetFields();
        }}
        onOk={() => assignForm.submit()}
        confirmLoading={assignNumber.isPending}
        okText="Save"
      >
        <Form form={assignForm} layout="vertical" onFinish={(values: any) => assignNumber.mutate(values)}>
          <Form.Item name="dvrsId" hidden><Input /></Form.Item>
          <Form.Item name="assignedNumber" label="Assigned / Registration Number" rules={[{ required: true }]}><Input placeholder="LEA-1234" /></Form.Item>
          <Form.Item name="assignedDate" label="Assigned Date" rules={[{ required: true }]}><Input type="date" /></Form.Item>
        </Form>
      </Modal>
      {printDialogNode}
    </Space>
  );
}

function Payments({ user }: { user: any }) {
  const [form] = Form.useForm();
  const [customerSearch, setCustomerSearch] = useState("");
  const canUseSalesCashDrawer = userCanControlSalesCashDrawer(user);
  const { data: customers, refetch: refetchCustomers } = useCustomers(customerSearch);
  const { data: receivables, refetch } = useQuery({ queryKey: ["receivables"], queryFn: async () => (await api.get("/receivables")).data });
  useEffect(() => {
    form.setFieldsValue({ method: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER" });
  }, [canUseSalesCashDrawer, form]);
  const postPayment = useMutation({
    mutationFn: async (v: any) => api.post("/payments", { ...v, amount: Number(v.amount), method: v.method || (canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER") }),
    onSuccess: async () => {
      message.success("Payment posted");
      form.resetFields(["customerId", "salesInvoiceId", "amount", "notes", "referenceNumber", "bankName"]);
      form.setFieldsValue({ method: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER" });
      await refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(form, error)) {
        message.error("FIX THE HIGHLIGHTED PAYMENT FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to post payment"));
    },
  });
  const runReminders = useMutation({ mutationFn: async () => api.post("/reminders/run"), onSuccess: (r: any) => message.success(`DUE REMINDERS SENT: ${r.data.sentCount}`) });
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      {!canUseSalesCashDrawer ? (
        <Alert
          type="info"
          showIcon
          message="Cash drawer security"
          description="Cash receipts are posted only from Shaban login because the live cash drawer is controlled by Shaban. You can still post bank and other non-cash receipts here."
        />
      ) : (
        <Alert
          type="success"
          showIcon
          message="Live sales cash drawer"
          description="This login can receive live cash into Shaban Cash Drawer. End-of-day transfer to MMM or Admin Cash Drawer should be posted from Daily Report."
        />
      )}
      <Card title="Post Payment">
        <Form form={form} layout="inline" className="stacked-inline-form" onFinish={(v: any) => postPayment.mutate(v)}>
          <Form.Item label="Customer" required>
            <Space.Compact>
              <Form.Item name="customerId" rules={[{ required: true, message: "Please select customer" }]} noStyle>
                <Select style={{ width: 260 }} placeholder="Search Customer" showSearch optionFilterProp="label" onSearch={(v) => setCustomerSearch(v)} options={customerOptions(customers ?? [])} />
              </Form.Item>
              <QuickAddCustomerButton onCreated={() => refetchCustomers()} />
            </Space.Compact>
          </Form.Item>
          <Form.Item name="salesInvoiceId" label="Invoice ID">
            <Input placeholder="Invoice ID (optional)" style={{ width: 220 }} />
          </Form.Item>
          <Form.Item name="amount" label="Amount" rules={[{ required: true }]}>
            <InputNumber placeholder="Amount" />
          </Form.Item>
          <Form.Item name="method" label="Method" initialValue={canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER"}>
            <Select
              style={{ width: 170 }}
              options={PAYMENT_METHOD_OPTIONS.map((option) => ({
                ...option,
                disabled: option.value === "CASH" && !canUseSalesCashDrawer,
              }))}
            />
          </Form.Item>
          <Form.Item name="referenceNumber" label="Reference #"><Input placeholder="Receipt / cheque / bank ref" style={{ width: 220 }} /></Form.Item>
          <Form.Item name="bankName" label="Bank / Source"><Input placeholder="Bank / wallet / branch" style={{ width: 220 }} /></Form.Item>
          <Form.Item name="notes" label="Notes"><Input placeholder={canUseSalesCashDrawer ? `Cash goes to ${SALES_CASH_DRAWER_ACCOUNT}` : `Non-cash goes to ${NON_CASH_SETTLEMENT_ACCOUNT}`} style={{ width: 260 }} /></Form.Item>
          <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit">Save</Button></Form.Item>
          <Form.Item className="stacked-inline-action"><Button onClick={() => runReminders.mutate()} loading={runReminders.isPending}>Send Due Reminders</Button></Form.Item>
        </Form>
      </Card>
      <Card title="Receivables"><Table rowKey="id" dataSource={receivables ?? []} columns={[{ title: "Customer", render: (_: any, r: any) => r.customer.name }, { title: "Invoice", render: (_: any, r: any) => r.salesInvoice.invoiceNumber }, { title: "Due", dataIndex: "dueDate" }, { title: "Amount", dataIndex: "totalDue" }, { title: "Status", dataIndex: "status", render: (v: string) => <Tag>{v}</Tag> }]} /></Card>
    </Space>
  );
}

function Expenses({ user }: { user: any }) {
  const [form] = Form.useForm();
  const canUseSalesCashDrawer = userCanControlSalesCashDrawer(user);

  const { data, refetch } = useQuery({ queryKey: ["expenses"], queryFn: async () => (await api.get("/expenses")).data });
  useEffect(() => {
    form.setFieldsValue({ paymentMethod: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER" });
  }, [canUseSalesCashDrawer, form]);
  const create = useMutation({
    mutationFn: async (v: any) => api.post("/expenses", { ...v, amount: Number(v.amount), date: v.date || new Date().toISOString() }),
    onSuccess: async () => {
      message.success("Expense posted");
      form.resetFields();
      form.setFieldsValue({ paymentMethod: canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER" });
      await refetch();
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(form, error)) {
        message.error("FIX THE HIGHLIGHTED EXPENSE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to post expense"));
    },
  });

  const departments = expenseDepartmentsForUser(user);
  const scopedExpenseRole = String(user?.role ?? "").toLowerCase();

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      {(scopedExpenseRole === "installments" || scopedExpenseRole === "corporate") ? (
        <Alert
          type="info"
          showIcon
          message={`These ${scopedExpenseRole === "installments" ? "installment" : "corporate"} expenses are tracked under the same showroom accounting.`}
          description={canUseSalesCashDrawer
            ? `Cash expenses from this login will reduce ${SALES_CASH_DRAWER_ACCOUNT}.`
            : `Cash expenses can only be posted by Shaban. Use bank / non-cash here, or let Shaban post the cash expense from the sales drawer.`}
        />
      ) : null}
      {scopedExpenseRole !== "installments" && scopedExpenseRole !== "corporate" ? (
        <Alert
          type={canUseSalesCashDrawer ? "success" : "info"}
          showIcon
          message={canUseSalesCashDrawer ? "Live cash expense control" : "Non-cash expense mode"}
          description={canUseSalesCashDrawer
            ? `This login can post cash expenses against ${SALES_CASH_DRAWER_ACCOUNT}.`
            : `This login can still record expenses, but live cash expense posting is restricted to Shaban.`}
        />
      ) : null}
      <Tabs
        items={departments.map((dep) => ({
        key: dep,
        label: dep,
        children: (
          <Space direction="vertical" style={{ width: "100%" }}>
            <Card title={`${dep} Expense Entry`}>
              <Form form={form} layout="inline" className="stacked-inline-form" onFinish={(v: any) => create.mutate({ ...v, department: dep })}>
                <Form.Item name="category" label="Category" rules={[{ required: true }]}><Input placeholder="Category" /></Form.Item>
                <Form.Item name="amount" label="Amount" rules={[{ required: true }]}><InputNumber placeholder="Amount" min={1} /></Form.Item>
                <Form.Item name="paymentMethod" label="Method" initialValue={canUseSalesCashDrawer ? "CASH" : "BANK_TRANSFER"}>
                  <Select
                    style={{ width: 170 }}
                    options={PAYMENT_METHOD_OPTIONS.map((option) => ({
                      ...option,
                      disabled: option.value === "CASH" && !canUseSalesCashDrawer,
                    }))}
                  />
                </Form.Item>
                <Form.Item name="date" label="Date"><Input placeholder="Date (ISO optional)" style={{ width: 220 }} /></Form.Item>
                <Form.Item name="notes" label="Notes"><Input placeholder={canUseSalesCashDrawer ? `Cash can hit ${SALES_CASH_DRAWER_ACCOUNT}` : `Non-cash settles to ${NON_CASH_SETTLEMENT_ACCOUNT}`} style={{ width: 260 }} /></Form.Item>
                <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit" loading={create.isPending}>Add Expense</Button></Form.Item>
              </Form>
            </Card>
            <Card title={`${dep} Expenses`}>
              <Table
                rowKey="id"
                dataSource={(data ?? []).filter((r: any) => r.department === dep)}
                columns={[
                  { title: "Date", dataIndex: "date" },
                  { title: "Category", dataIndex: "category" },
                  { title: "Amount", dataIndex: "amount" },
                  { title: "Method", dataIndex: "paymentMethod" },
                  { title: "Settlement", dataIndex: "settlementAccount" },
                  { title: "Notes", dataIndex: "notes" },
                ]}
              />
            </Card>
          </Space>
        ),
        }))}
      />
    </Space>
  );
}

function DailyReportDesk({ user }: { user: any }) {
  const [dayForm] = Form.useForm();
  const [voucherForm] = Form.useForm();
  const qc = useQueryClient();
  const { data: models } = useModels();
  const [businessDate, setBusinessDate] = useState(() => new Date().toISOString().slice(0, 10));
  const canManageDaily = userCanManageDailyAccounting(user);
  const canPostDayEndTransfer = userCanControlSalesCashDrawer(user);
  const dayBook = useQuery({
    queryKey: ["daily-book", businessDate],
    queryFn: async () => (await api.get(`/daily-books/by-date?date=${businessDate}`)).data,
  });
  const vouchers = useQuery({
    queryKey: ["daily-vouchers", businessDate],
    queryFn: async () => (await api.get(`/daily-vouchers?date=${businessDate}`)).data,
  });
  const report = useQuery({
    queryKey: ["daily-report", businessDate],
    queryFn: async () => (await api.get(`/reports/daily?date=${businessDate}`)).data,
  });

  useEffect(() => {
    if (!dayBook.data) return;
    dayForm.setFieldsValue(dayBook.data);
  }, [dayBook.data, dayForm]);

  useEffect(() => {
    voucherForm.setFieldsValue({
      section: "General",
      entryType: "RECEIPT",
      account: SALES_CASH_DRAWER_ACCOUNT,
      amountIn: 0,
      amountOut: 0,
    });
  }, [voucherForm]);

  const saveDayBook = useMutation({
    mutationFn: async (values: any) =>
      (await api.put("/daily-books/by-date", {
        ...values,
        date: businessDate,
        openingCash: Number(values.openingCash ?? 0),
        openingAdminCash: Number(values.openingAdminCash ?? 0),
        openingMMM: Number(values.openingMMM ?? 0),
        openingSMH: Number(values.openingSMH ?? 0),
        openingAtlas: Number(values.openingAtlas ?? 0),
        openingCreditAdvance: Number(values.openingCreditAdvance ?? 0),
        openingWorkshop: Number(values.openingWorkshop ?? 0),
        openingDVRS: Number(values.openingDVRS ?? 0),
        transferToMMM: Number(values.transferToMMM ?? 0),
        transferToAdminCash: Number(values.transferToAdminCash ?? 0),
      })).data,
    onSuccess: async () => {
      message.success("Opening balances updated");
      await qc.invalidateQueries({ queryKey: ["daily-book", businessDate] });
      await qc.invalidateQueries({ queryKey: ["daily-report", businessDate] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(dayForm, error)) {
        message.error("FIX THE HIGHLIGHTED DAILY ACCOUNTING FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to save opening balances"));
    },
  });

  const createVoucher = useMutation({
    mutationFn: async (values: any) =>
      (await api.post("/daily-vouchers", {
        ...values,
        date: businessDate,
        quantity: values.quantity ? Number(values.quantity) : undefined,
        amountIn: Number(values.amountIn ?? 0),
        amountOut: Number(values.amountOut ?? 0),
      })).data,
    onSuccess: async () => {
      message.success("Manual adjustment saved");
      voucherForm.resetFields(["counterparty", "category", "description", "amountIn", "amountOut", "quantity", "modelId", "referenceNumber", "notes"]);
      voucherForm.setFieldsValue({ section: "General", entryType: "RECEIPT", account: SALES_CASH_DRAWER_ACCOUNT, amountIn: 0, amountOut: 0 });
      await qc.invalidateQueries({ queryKey: ["daily-vouchers", businessDate] });
      await qc.invalidateQueries({ queryKey: ["daily-report", businessDate] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(voucherForm, error)) {
        message.error("FIX THE HIGHLIGHTED MANUAL ADJUSTMENT FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to save manual adjustment"));
    },
  });

  const modelOptions = (models ?? []).map((model: any) => ({
    value: model.id,
    label: `${model.displayName ?? model.name} | Cost PKR ${Number(model.dealerBookingPrice ?? model.costPrice ?? 0).toLocaleString()}`,
  }));
  const summary = report.data?.summary ?? {};
  const monthToDate = report.data?.monthToDate ?? {};
  const sections = report.data?.sections ?? {};
  const dayClosing = sections.dayClosing ?? {};
  const autoCountTags = [
    { label: "Sales", value: sections.sales?.length ?? 0 },
    { label: "Receivings", value: sections.receivings?.length ?? 0 },
    { label: "Corporate", value: sections.corporate?.length ?? 0 },
    { label: "Installments", value: sections.installments?.length ?? 0 },
    { label: "Expenses", value: sections.expenses?.length ?? 0 },
    { label: "Purchases", value: sections.purchases?.length ?? 0 },
    { label: "Deliveries", value: sections.deliveries?.length ?? 0 },
    { label: "DVRS", value: sections.dvrs?.length ?? 0 },
  ];
  const carriedFromDate = dayBook.data?.autoFilledFromDate;
  const dayBookHelpMessage = carriedFromDate
    ? `Opening balances auto-carried from ${carriedFromDate}. Save only if you want to override them for this day.`
    : "This report is system-generated. Use opening balances and manual adjustments only for off-system movement, off-day setup, or audit corrections.";

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card title="Daily Report" extra={<Button onClick={() => window.open(`${api.defaults.baseURL}/reports/daily?date=${encodeURIComponent(businessDate)}&format=excel`, "_blank")}>Export Excel</Button>}>
        <Space wrap>
          <Input type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} style={{ width: 170 }} />
          <Button onClick={() => {
            void dayBook.refetch();
            void vouchers.refetch();
            void report.refetch();
          }}>Refresh</Button>
          <Text type="secondary">Auto-generated from sales, receivings, corporate activity, installment activity, expenses, purchases, deliveries, stock, and DVRS for the selected date.</Text>
        </Space>
        <div style={{ marginTop: 12 }}>
          <Alert
            type={carriedFromDate ? "success" : "info"}
            showIcon
            message={dayBookHelpMessage}
            description="System sections are pulled automatically by business date, including showroom, corporate, and installment activity. Manual input is only for opening balances, off-day status, and exceptional off-system movements."
          />
        </div>
        <div style={{ marginTop: 12 }}>
          <Alert
            type={canPostDayEndTransfer ? "success" : "warning"}
            showIcon
            message={canPostDayEndTransfer ? "Cash drawer control is active under Shaban login" : "Daily report is visible, but live drawer control stays with Shaban"}
            description={canPostDayEndTransfer
              ? `Cash receipts and cash expenses land in ${SALES_CASH_DRAWER_ACCOUNT}. End-of-day transfer to MMM or ${ADMIN_CASH_DRAWER_ACCOUNT} should be posted from this screen.`
              : `Only Shaban can post live cash receipts, cash expenses, and end-of-day transfer from ${SALES_CASH_DRAWER_ACCOUNT}. You can still review the accounting picture here.`}
          />
        </div>
        <Space wrap size={[8, 8]} style={{ marginTop: 12 }}>
          {autoCountTags.map((item) => (
            <Tag key={item.label}>{item.label}: {item.value}</Tag>
          ))}
        </Space>
      </Card>

      <Row gutter={[12, 12]}>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Motorcycle Sales" prefix="PKR" value={summary.motorcycleSales ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Motorcycle Costs" prefix="PKR" value={summary.motorcycleCosts ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Expenses" prefix="PKR" value={summary.expenses ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="DVRS Charges" prefix="PKR" value={summary.dvrsCharges ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="DVRS Cost" prefix="PKR" value={summary.dvrsCost ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Cash Receipts" prefix="PKR" value={summary.cashReceipts ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Cash Expense Outflow" prefix="PKR" value={summary.cashExpenseOutflow ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Cash to MMM" prefix="PKR" value={summary.cashTransferredToMMM ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Cash to Admin Drawer" prefix="PKR" value={summary.cashTransferredToAdmin ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="Purchase Outflow" prefix="PKR" value={summary.purchaseOutflow ?? 0} /></Card></Col>
        <Col xs={24} md={8} lg={6}><Card><Statistic title="L55 Daily Profit" prefix="PKR" value={summary.dailyProfit ?? 0} valueStyle={{ color: Number(summary.dailyProfit ?? 0) >= 0 ? "#3f8600" : "#cf1322" }} /></Card></Col>
      </Row>

      <Card title="Month To Date">
        <Row gutter={[12, 12]}>
          <Col xs={24} md={6}><Statistic title="Sales" prefix="PKR" value={monthToDate.motorcycleSales ?? 0} /></Col>
          <Col xs={24} md={6}><Statistic title="Costs" prefix="PKR" value={monthToDate.motorcycleCosts ?? 0} /></Col>
          <Col xs={24} md={6}><Statistic title="Expenses" prefix="PKR" value={monthToDate.expenses ?? 0} /></Col>
          <Col xs={24} md={6}><Statistic title="Net Profit" prefix="PKR" value={monthToDate.netProfit ?? 0} valueStyle={{ color: Number(monthToDate.netProfit ?? 0) >= 0 ? "#3f8600" : "#cf1322" }} /></Col>
        </Row>
      </Card>

      <Tabs items={[
        {
          key: "voucher-book",
          label: "Closing & Adjustments",
          children: (
            <Space direction="vertical" style={{ width: "100%" }}>
              <Card title="Day-End Drawer Transfer">
                <Descriptions bordered size="small" column={2}>
                  <Descriptions.Item label="Sales Cash Drawer">{dayClosing.salesCashDrawerAccount ?? SALES_CASH_DRAWER_ACCOUNT}</Descriptions.Item>
                  <Descriptions.Item label="Admin Cash Drawer">{dayClosing.adminCashDrawerAccount ?? ADMIN_CASH_DRAWER_ACCOUNT}</Descriptions.Item>
                  <Descriptions.Item label="Transfer to MMM">PKR {formatAmount(Number(dayClosing.transferToMMM ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Transfer to Admin">PKR {formatAmount(Number(dayClosing.transferToAdminCash ?? 0))}</Descriptions.Item>
                  <Descriptions.Item label="Posted By">{dayClosing.transferPostedBy || "-"}</Descriptions.Item>
                  <Descriptions.Item label="Posted At">{dayClosing.transferPostedAt ? new Date(dayClosing.transferPostedAt).toLocaleString() : "-"}</Descriptions.Item>
                  <Descriptions.Item label="Notes" span={2}>{dayClosing.transferNotes || "-"}</Descriptions.Item>
                </Descriptions>
              </Card>
              <Card title="Closing Balances">
                <Table rowKey="account" dataSource={report.data?.sections?.accountBalances ?? []} columns={[
                  { title: "Account", dataIndex: "account" },
                  { title: "Opening", dataIndex: "opening" },
                  { title: "Inflow", dataIndex: "inflow" },
                  { title: "Outflow", dataIndex: "outflow" },
                  { title: "Closing", dataIndex: "closing" },
                ]} pagination={false} />
              </Card>
              <Card title="Manual Adjustment Summary">
                <Table rowKey="section" dataSource={report.data?.sections?.voucherSummaryBySection ?? []} columns={[
                  { title: "Section", dataIndex: "section" },
                  { title: "Entries", dataIndex: "count" },
                  { title: "Inflow", dataIndex: "inflow" },
                  { title: "Outflow", dataIndex: "outflow" },
                  { title: "Net", dataIndex: "net" },
                ]} pagination={false} />
              </Card>
              <Card title="Manual Adjustment Rows">
                <Table rowKey="id" loading={vouchers.isFetching} dataSource={vouchers.data ?? report.data?.sections?.vouchers ?? []} columns={[
                  { title: "Voucher#", dataIndex: "voucherNumber" },
                  { title: "Section", dataIndex: "section" },
                  { title: "Entry", dataIndex: "entryType" },
                  { title: "Account", dataIndex: "account" },
                  { title: "Counterparty", dataIndex: "counterparty" },
                  { title: "Description", dataIndex: "description" },
                  { title: "In", dataIndex: "amountIn" },
                  { title: "Out", dataIndex: "amountOut" },
                ]} />
              </Card>
            </Space>
          ),
        },
        {
          key: "sales",
          label: "Sales",
          children: <Table rowKey="id" dataSource={report.data?.sections?.sales ?? []} columns={[
            { title: "Invoice", dataIndex: "invoiceNumber" },
            { title: "Customer", dataIndex: "customer" },
            { title: "Model", dataIndex: "model", render: (value: string) => getDvrsModelDisplayName(value) },
            { title: "Qty", dataIndex: "quantity" },
            { title: "Revenue", dataIndex: "revenue" },
            { title: "Cost", dataIndex: "cost" },
            { title: "Profit", dataIndex: "profit" },
          ]} />,
        },
        {
          key: "receivings",
          label: "Receivings",
          children: <Table rowKey="id" dataSource={report.data?.sections?.receivings ?? []} columns={[
            { title: "Transaction", dataIndex: "transactionId" },
            { title: "Source", dataIndex: "source" },
            { title: "Customer", dataIndex: "customer" },
            { title: "Method", dataIndex: "method" },
            { title: "Settlement", dataIndex: "settlementAccount" },
            { title: "Amount", dataIndex: "amount" },
            { title: "Notes", dataIndex: "notes" },
          ]} />,
        },
        {
          key: "corporate",
          label: "Corporate",
          children: <Table rowKey="id" dataSource={report.data?.sections?.corporate ?? []} columns={[
            { title: "Request", dataIndex: "requestNumber" },
            { title: "Company", dataIndex: "company" },
            { title: "PO", dataIndex: "poNumber" },
            { title: "Models", dataIndex: "models" },
            { title: "Qty", dataIndex: "totalQuantity" },
            { title: "Gross", dataIndex: "grossAmount" },
            { title: "Discount", dataIndex: "discount" },
            { title: "Net", dataIndex: "netAmount" },
            { title: "Status", dataIndex: "status" },
            { title: "DO Today", dataIndex: "deliveryOrdersToday", render: (value: string) => value || "-" },
            { title: "Received Today", dataIndex: "unitsReceivedToday" },
            { title: "Delivered Today", dataIndex: "unitsDeliveredToday" },
          ]} />,
        },
        {
          key: "installments",
          label: "Installments",
          children: <Table rowKey="id" dataSource={report.data?.sections?.installments ?? []} columns={[
            { title: "Application", dataIndex: "applicationNumber" },
            { title: "Customer", dataIndex: "customer" },
            { title: "Model", dataIndex: "model", render: (value: string) => getDvrsModelDisplayName(value) },
            { title: "Plan", dataIndex: "plan" },
            { title: "Status", dataIndex: "status" },
            { title: "Created Today", dataIndex: "createdToday", render: (value: string) => value || "-" },
            { title: "Verified Today", dataIndex: "verifiedToday", render: (value: string) => value || "-" },
            { title: "Delivered Today", dataIndex: "deliveredToday", render: (value: string) => value || "-" },
            { title: "Upfront Today", dataIndex: "upfrontReceivedToday" },
            { title: "Collections Today", dataIndex: "collectionReceivedToday" },
            { title: "Outstanding", dataIndex: "outstandingBalance" },
            { title: "Allocated Unit", dataIndex: "allocatedUnit", render: (value: string) => value || "-" },
          ]} />,
        },
        {
          key: "expenses",
          label: "Expenses",
          children: <Table rowKey="id" dataSource={report.data?.sections?.expenses ?? []} columns={[
            { title: "Department", dataIndex: "department" },
            { title: "Category", dataIndex: "category" },
            { title: "Amount", dataIndex: "amount" },
            { title: "Method", dataIndex: "paymentMethod" },
            { title: "Settlement", dataIndex: "settlementAccount" },
            { title: "Date", dataIndex: "date" },
            { title: "Notes", dataIndex: "notes" },
          ]} />,
        },
        {
          key: "purchases",
          label: "Purchases & Atlas",
          children: (
            <Space direction="vertical" style={{ width: "100%" }}>
              <Card title="Purchase Orders">
                <Table rowKey="id" dataSource={report.data?.sections?.purchases ?? []} columns={[
                  { title: "PO", dataIndex: "poNumber" },
                  { title: "Funding", dataIndex: "fundingType" },
                  { title: "Models", dataIndex: "models" },
                  { title: "Amount", dataIndex: "totalAmount" },
                  { title: "Status", dataIndex: "status" },
                ]} />
              </Card>
              <Card title="Deliveries">
                <Table rowKey="id" dataSource={report.data?.sections?.deliveries ?? []} columns={[
                  { title: "DO", dataIndex: "doNumber" },
                  { title: "PO", dataIndex: "poNumber" },
                  { title: "Units Received", dataIndex: "unitsReceived" },
                  { title: "Models", dataIndex: "models" },
                ]} />
              </Card>
            </Space>
          ),
        },
        {
          key: "dvrs",
          label: "DVRS",
          children: <Table rowKey="id" dataSource={report.data?.sections?.dvrs ?? []} columns={[
            { title: "DVRS#", dataIndex: "dvrsNumber" },
            { title: "Customer", dataIndex: "customer" },
            { title: "Type", dataIndex: "type" },
            { title: "Model", dataIndex: "model" },
            { title: "Engine", dataIndex: "engineNumber" },
            { title: "Chassis", dataIndex: "chassisNumber" },
            { title: "Assigned #", dataIndex: "assignedNumber", render: (v: string) => v || "-" },
            { title: "Charges", dataIndex: "totalCharges" },
            { title: "Received", dataIndex: "receivedAmount" },
            { title: "Cost", dataIndex: "totalCost" },
            { title: "Profit", dataIndex: "profit" },
          ]} />,
        },
        {
          key: "stock",
          label: "Stock Detail",
          children: <Table rowKey="model" dataSource={report.data?.sections?.stock ?? []} columns={[
            { title: "Model", dataIndex: "model" },
            { title: "Red", dataIndex: "red" },
            { title: "Black", dataIndex: "black" },
            { title: "Other", dataIndex: "other" },
            { title: "Total", dataIndex: "total" },
            { title: "Inward", dataIndex: "inward" },
            { title: "Outward", dataIndex: "outward" },
            { title: "Value", dataIndex: "stockValue" },
          ]} />,
        },
      ]} />

      <Card title="Opening Balances & Day-End Control" extra={<Text type="secondary">{canManageDaily ? "Optional override" : "Read only"}</Text>}>
        <Form form={dayForm} layout="vertical" onFinish={(values: any) => saveDayBook.mutate(values)}>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="status" label="Day Status"><Select options={DAILY_BOOK_STATUS_OPTIONS} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={18}><Form.Item name="notes" label="Notes"><Input placeholder="Off-day reason / opening note / audit note" disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="openingCash" label="Opening Shaban Cash Drawer"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingAdminCash" label="Opening Admin Cash Drawer"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingMMM" label="Opening MMM"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingSMH" label="Opening SMH"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="openingAtlas" label="Opening Atlas Honda LTD"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingCreditAdvance" label="Opening Credit & Advances"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingWorkshop" label="Opening Workshop"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="openingDVRS" label="Opening DVRS"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          <Divider>End-of-Day Transfer</Divider>
          <Alert
            type={canPostDayEndTransfer ? "success" : "info"}
            showIcon
            style={{ marginBottom: 12 }}
            message={canPostDayEndTransfer ? "Post Shaban drawer closing transfer here" : "Only Shaban can post drawer transfer"}
            description={canPostDayEndTransfer
              ? `Move cash from ${SALES_CASH_DRAWER_ACCOUNT} into MMM and ${ADMIN_CASH_DRAWER_ACCOUNT} at the end of the day.`
              : `You can review the transfer details, but only Shaban can move cash out of ${SALES_CASH_DRAWER_ACCOUNT}.`}
          />
          <Row gutter={12}>
            <Col xs={24} md={8}><Form.Item name="transferToMMM" label="Transfer To MMM"><InputNumber min={0} style={{ width: "100%" }} disabled={!canPostDayEndTransfer} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="transferToAdminCash" label="Transfer To Admin Cash Drawer"><InputNumber min={0} style={{ width: "100%" }} disabled={!canPostDayEndTransfer} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="transferNotes" label="Transfer Notes"><Input placeholder="Cash handover / balance split note" disabled={!canPostDayEndTransfer} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={12}><Text type="secondary">Transfer Posted By: {String(dayBook.data?.transferPostedBy ?? "").trim() || "-"}</Text></Col>
            <Col xs={24} md={12}><Text type="secondary">Transfer Posted At: {dayBook.data?.transferPostedAt ? new Date(dayBook.data.transferPostedAt).toLocaleString() : "-"}</Text></Col>
          </Row>
          {canManageDaily ? (
            <Button type="primary" htmlType="submit" loading={saveDayBook.isPending}>Save Daily Accounting</Button>
          ) : (
            <Alert type="warning" showIcon message="Daily accounting changes are limited to Admin and Shaban." />
          )}
        </Form>
      </Card>

      <Card title="Manual Adjustments Only" extra={<Text type="secondary">{canManageDaily ? "Optional" : "Read only"}</Text>}>
        <Form form={voucherForm} layout="vertical" onFinish={(values: any) => createVoucher.mutate(values)}>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="section" label="Section" rules={[{ required: true }]}><Select options={DAILY_VOUCHER_SECTION_OPTIONS} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="entryType" label="Entry Type" rules={[{ required: true }]}><Select options={DAILY_VOUCHER_ENTRY_TYPE_OPTIONS} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="account" label="Account" rules={[{ required: true }]}><Select options={DAILY_BALANCE_ACCOUNT_OPTIONS} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="counterparty" label="Counterparty"><Input placeholder="Client / Vendor / Investor / Staff" disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="category" label="Category"><Input placeholder="Transfer / correction / external entry" disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="description" label="Description" rules={[{ required: true }]}><Input placeholder="Adjustment detail" disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="amountIn" label="Amount In"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="amountOut" label="Amount Out"><InputNumber min={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="quantity" label="Qty"><InputNumber min={1} precision={0} style={{ width: "100%" }} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="modelId" label="Model"><Select allowClear showSearch optionFilterProp="label" options={modelOptions} disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="referenceNumber" label="Reference #"><Input placeholder="Voucher / cheque / PO / ref" disabled={!canManageDaily} /></Form.Item></Col>
            <Col xs={24} md={5}><Form.Item name="notes" label="Notes"><Input placeholder="Optional notes" disabled={!canManageDaily} /></Form.Item></Col>
          </Row>
          {canManageDaily ? (
            <Button type="primary" htmlType="submit" loading={createVoucher.isPending}>Add Manual Adjustment</Button>
          ) : (
            <Alert type="warning" showIcon message="Manual accounting adjustments are limited to Admin and Shaban." />
          )}
        </Form>
      </Card>
    </Space>
  );
}

function Reports({ initialTab, user }: { initialTab?: string; user: any }) {
  const [activeTab, setActiveTab] = useState(initialTab ?? "sales");
  const { openPrintDialog, printDialogNode } = usePrintOptionsDialog();
  const canSeeStc = userHasFeature(user, FEATURE_STC_ACCESS);
  const reportRole = String(user?.role ?? "").toLowerCase();
  const scopedExpenseDepartment = reportRole === "installments" ? "Installment" : reportRole === "corporate" ? "Corporate" : undefined;
  const [startDate, setStartDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [department, setDepartment] = useState<string | undefined>(undefined);

  const reportQuery = (path: string, enabled = true) => useQuery({ queryKey: [path], enabled, queryFn: async () => (await api.get(path)).data });
  const sales = useQuery({
    queryKey: ["/reports/sales", startDate, endDate],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (startDate) params.set("start", new Date(startDate).toISOString());
      if (endDate) params.set("end", new Date(endDate).toISOString());
      const url = `/reports/sales${params.toString() ? `?${params.toString()}` : ""}`;
      return (await api.get(url)).data;
    },
  });
  const pnl = reportQuery("/reports/profit-loss");
  const recv = reportQuery("/reports/receivables");
  const inst = reportQuery("/reports/installments");
  const corp = reportQuery("/reports/corporate-sales");
  const corpCredit = reportQuery("/reports/corporate-credit");
  const pinv = reportQuery("/reports/purchase-inventory");
  const dvrs = reportQuery("/reports/dvrs");
  const sh = reportQuery("/second-hand/profit");
  const exp = useQuery({
    queryKey: ["/expenses", startDate, endDate, scopedExpenseDepartment ?? department],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (startDate) params.set("start", new Date(startDate).toISOString());
      if (endDate) params.set("end", new Date(endDate).toISOString());
      if (scopedExpenseDepartment ?? department) params.set("department", scopedExpenseDepartment ?? department ?? "");
      const url = `/expenses${params.toString() ? `?${params.toString()}` : ""}`;
      return (await api.get(url)).data;
    },
  });
  const stcLiability = reportQuery("/api/reports/stc-liability", canSeeStc);
  const stcUpcoming = reportQuery("/api/reports/stc-upcoming", canSeeStc);
  const stcMergedDue = reportQuery("/api/reports/stc-merged-due", canSeeStc);
  const stcPaidPending = reportQuery("/api/reports/stc-paid-pending", canSeeStc);
  const stcMarkup = reportQuery("/api/reports/stc-markup", canSeeStc);

  useEffect(() => {
    if (!canSeeStc && activeTab.startsWith("stc")) {
      setActiveTab("sales");
    }
  }, [activeTab, canSeeStc]);

  const reportItems = [
      { key: "sales", label: "Sales", children: <Card extra={<Button onClick={() => window.open(`${api.defaults.baseURL}/reports/sales?format=excel`, "_blank")}>Export Excel</Button>}><Text>Total: PKR {sales.data?.totals?.subtotal ?? 0}</Text><Table rowKey="id" dataSource={sales.data?.rows ?? []} columns={[{ title: "Invoice", dataIndex: "invoiceNumber" }, { title: "Customer", render: (_: any, r: any) => r.customer.name }, { title: "Model", render: (_: any, r: any) => getItemModelName(r.items?.[0]) || "-" }, { title: "Subtotal", dataIndex: "subtotal" }, { title: "Remaining", dataIndex: "remainingAmount" }, { title: "Print", render: (_: any, r: any) => <Button size="small" onClick={() => openPrintDialog({ title: r.invoiceNumber ? `Invoice ${r.invoiceNumber}` : "Sale documents", subtitle: r.customer?.name ? `Customer: ${r.customer.name}` : "Choose which sale document to print.", note: "Choose the required sale print. Invoice is A5, while the other options support registration paperwork.", options: buildSalePrintOptions(r.id) })}>Prints</Button> }]} /></Card> },
      { key: "pnl", label: "Profit/Loss", children: <Card><Table rowKey="invoice" dataSource={pnl.data?.rows ?? []} columns={[{ title: "Invoice", dataIndex: "invoice" }, { title: "Revenue", dataIndex: "revenue" }, { title: "Cost", dataIndex: "cost" }, { title: "Net", dataIndex: "netProfit" }]} /></Card> },
      { key: "receivables", label: "Receivables", children: <Card extra={<Button onClick={() => window.open(`${api.defaults.baseURL}/reports/receivables?format=excel`, "_blank")}>Export Excel</Button>}><Table rowKey="id" dataSource={recv.data ?? []} columns={[{ title: "Customer", render: (_: any, r: any) => r.customer.name }, { title: "Due Date", dataIndex: "dueDate" }, { title: "Amount", dataIndex: "totalDue" }, { title: "Status", dataIndex: "status" }]} /></Card> },
      { key: "installments", label: "Installments", children: <Card><Table rowKey="application" dataSource={inst.data?.rows ?? []} columns={[{ title: "Application", dataIndex: "application" }, { title: "Customer", dataIndex: "customer" }, { title: "Status", dataIndex: "status" }, { title: "Overdue", dataIndex: "overdue" }]} /></Card> },
      { key: "corporate", label: "Corporate", children: <Card><Table rowKey="request" dataSource={corp.data?.rows ?? []} columns={[{ title: "Request", dataIndex: "request" }, { title: "Company", dataIndex: "company" }, { title: "PO", dataIndex: "poNumber" }, { title: "Qty", dataIndex: "qty" }, { title: "Settlement", dataIndex: "paymentMode", render: (value: string) => value === "APPROVED_CREDIT" ? "APPROVED CREDIT" : "STANDARD" }, { title: "Invoices", dataIndex: "invoiceCount" }, { title: "Outstanding", dataIndex: "outstanding", render: (value: number) => formatAmount(Number(value ?? 0)) }, { title: "Overdue", dataIndex: "overdueAmount", render: (value: number) => formatAmount(Number(value ?? 0)) }, { title: "Delivered", dataIndex: "delivered" }, { title: "Status", dataIndex: "status" }]} /></Card> },
      {
        key: "corporate-credit",
        label: "Corporate Credit Risk",
        children: (
          <Space direction="vertical" style={{ width: "100%" }}>
            <Row gutter={12}>
              <Col span={6}><Statistic title="Approved Accounts" value={corpCredit.data?.summary?.approvedAccounts ?? 0} /></Col>
              <Col span={6}><Statistic title="Active Credit Accounts" value={corpCredit.data?.summary?.activeCreditAccounts ?? 0} /></Col>
              <Col span={6}><Statistic title="Total Exposure" value={`PKR ${formatAmount(Number(corpCredit.data?.summary?.totalExposure ?? 0))}`} /></Col>
              <Col span={6}><Statistic title="Total Overdue" value={`PKR ${formatAmount(Number(corpCredit.data?.summary?.totalOverdue ?? 0))}`} /></Col>
            </Row>
            <Card title="Credit Accounts">
              <Table
                rowKey="id"
                dataSource={corpCredit.data?.accounts ?? []}
                columns={[
                  { title: "Company", dataIndex: "companyName" },
                  { title: "Days", dataIndex: "approvedCreditDays", width: 90 },
                  { title: "Source", dataIndex: "creditSourceLabel", width: 140 },
                  { title: "Limit", dataIndex: "approvedCreditLimit", render: (value: number) => formatAmount(Number(value ?? 0)), width: 140 },
                  { title: "Exposure", render: (_: any, row: any) => formatAmount(Number(row.exposure?.outstanding ?? 0)), width: 140 },
                  { title: "Overdue", render: (_: any, row: any) => formatAmount(Number(row.exposure?.overdueAmount ?? 0)), width: 140 },
                  { title: "Due Next 7", render: (_: any, row: any) => formatAmount(Number(row.exposure?.dueNext7Amount ?? 0)), width: 140 },
                  { title: "Utilization", render: (_: any, row: any) => `${Math.round(Number(row.exposure?.utilizationPercent ?? 0))}%`, width: 110 },
                  { title: "Risk", render: (_: any, row: any) => <Tag color={String(row.exposure?.riskLevel ?? "") === "CRITICAL" ? "red" : String(row.exposure?.riskLevel ?? "") === "HIGH" ? "volcano" : String(row.exposure?.riskLevel ?? "") === "MEDIUM" ? "gold" : "green"}>{String(row.exposure?.riskLevel ?? "LOW")}</Tag>, width: 110 },
                ]}
              />
            </Card>
            <Card title="Invoice Aging">
              <Table
                rowKey="id"
                dataSource={corpCredit.data?.invoices ?? []}
                columns={[
                  { title: "Invoice", dataIndex: "invoiceNumber" },
                  { title: "Company", render: (_: any, row: any) => row.corporateAccount?.companyName ?? "-" },
                  { title: "Shared Date", dataIndex: "sharedAt", render: (value: string) => toLocalDateInputValue(value) || "-" },
                  { title: "Due Date", dataIndex: "dueDate", render: (value: string) => toLocalDateInputValue(value) || "-" },
                  { title: "Outstanding", dataIndex: "outstandingAmount", render: (value: number) => formatAmount(Number(value ?? 0)) },
                  { title: "Days Past Due", render: (_: any, row: any) => row.isShared ? (row.daysPastDue ?? 0) : "-", width: 120 },
                  { title: "Status", render: (_: any, row: any) => <Tag color={!row.isShared ? "orange" : row.status === "OVERDUE" ? "red" : row.status === "PAID" ? "green" : "blue"}>{!row.isShared ? "PENDING SHARE" : String(row.status ?? "").replaceAll("_", " ")}</Tag>, width: 120 },
                  { title: "Risk", render: (_: any, row: any) => <Tag color={!row.isShared ? "default" : String(row.riskLevel ?? "") === "CRITICAL" ? "red" : String(row.riskLevel ?? "") === "HIGH" ? "volcano" : String(row.riskLevel ?? "") === "MEDIUM" ? "gold" : "green"}>{!row.isShared ? "NOT STARTED" : String(row.riskLevel ?? "LOW")}</Tag>, width: 110 },
                ]}
              />
            </Card>
          </Space>
        ),
      },
      { key: "purchase", label: "Purchase & Inventory", children: <Card><Table rowKey="poNumber" dataSource={pinv.data?.rows ?? []} columns={[{ title: "PO", dataIndex: "poNumber" }, { title: "Ordered", dataIndex: "ordered" }, { title: "Received", dataIndex: "received" }, { title: "Pending", dataIndex: "pending" }, { title: "Status", dataIndex: "status" }]} /></Card> },
      { key: "dvrs", label: "DVRS", children: <Card><Table rowKey="dvrsNumber" dataSource={dvrs.data?.rows ?? []} columns={[{ title: "DVRS#", dataIndex: "dvrsNumber" }, { title: "Customer", dataIndex: "customer" }, { title: "Type", dataIndex: "type" }, { title: "Model", dataIndex: "model", render: (value: string) => getDvrsModelDisplayName(value) }, { title: "Engine", dataIndex: "engineNumber" }, { title: "Chassis", dataIndex: "chassisNumber" }, { title: "Assigned #", dataIndex: "assignedNumber", render: (v: string) => v || "-" }, { title: "Status", dataIndex: "status" }, { title: "Charges", dataIndex: "totalCharges" }, { title: "Cost", dataIndex: "totalCost" }, { title: "Profit", dataIndex: "profit" }]} /></Card> },
      { key: "second", label: "Second Hand", children: <Card><Text>Total Profit: PKR {sh.data?.totalProfit ?? 0}</Text><Table rowKey="invoice" dataSource={sh.data?.rows ?? []} columns={[{ title: "Invoice", dataIndex: "invoice" }, { title: "Engine", dataIndex: "engine" }, { title: "Sale", dataIndex: "saleAmount" }, { title: "Cost", dataIndex: "totalCost" }, { title: "Profit", dataIndex: "profit" }]} /></Card> },
      { key: "expenses", label: "Expenses", children: <Card><Table rowKey="id" dataSource={exp.data ?? []} columns={[{ title: "Department", dataIndex: "department" }, { title: "Category", dataIndex: "category" }, { title: "Amount", dataIndex: "amount" }, { title: "Date", dataIndex: "date" }]} /></Card> },
      ...(canSeeStc ? [
        { key: "stc-liability", label: "STC Liability", children: <Card><Table rowKey="poNumber" dataSource={stcLiability.data?.rows ?? []} columns={[{ title: "PO", dataIndex: "poNumber" }, { title: "Status", dataIndex: "stcStatus" }, { title: "Total", dataIndex: "totalValue" }, { title: "Markup", dataIndex: "markup" }, { title: "Outstanding", dataIndex: "outstanding" }]} /></Card> },
        { key: "stc-upcoming", label: "STC Upcoming Due", children: <Card><Table rowKey="id" dataSource={stcUpcoming.data?.rows ?? []} columns={[{ title: "PO Id", dataIndex: "purchaseOrderId" }, { title: "Installment", dataIndex: "installmentNo" }, { title: "Due Date", dataIndex: "dueDate" }, { title: "Amount", dataIndex: "amount" }, { title: "Status", dataIndex: "status" }]} /></Card> },
        { key: "stc-merged-due", label: "STC Merged Monthly Due", children: <Card><Table rowKey="dueDate" dataSource={stcMergedDue.data?.rows ?? []} columns={[{ title: "Due Date", dataIndex: "dueDate" }, { title: "POs", dataIndex: "purchaseOrderCount" }, { title: "Installments", dataIndex: "installmentCount" }, { title: "Gross Due", dataIndex: "totalAmount" }, { title: "Paid", dataIndex: "paidAmount" }, { title: "Payable", dataIndex: "remaining" }, { title: "Overdue", dataIndex: "overdueAmount" }]} /></Card> },
        { key: "stc-paid-pending", label: "STC Paid vs Pending", children: <Card><Table rowKey="id" dataSource={stcPaidPending.data?.rows ?? []} columns={[{ title: "PO Id", dataIndex: "purchaseOrderId" }, { title: "Inst#", dataIndex: "installmentNo" }, { title: "Amount", dataIndex: "amount" }, { title: "Paid", dataIndex: "paidAmount" }, { title: "Remaining", dataIndex: "remaining" }, { title: "Status", dataIndex: "status" }]} /></Card> },
        { key: "stc-markup", label: "STC Markup Cost", children: <Card><Table rowKey="poNumber" dataSource={stcMarkup.data?.rows ?? []} columns={[{ title: "PO", dataIndex: "poNumber" }, { title: "Total Value", dataIndex: "totalValue" }, { title: "Markup", dataIndex: "markup" }, { title: "Advance", dataIndex: "advance" }]} /></Card> },
      ] : []),
    ];

  const visibleReportKeys =
    reportRole === "installments"
      ? ["installments", "expenses"]
      : reportRole === "corporate"
        ? ["corporate", "corporate-credit", "expenses"]
        : reportRole === "sales manager"
          ? ["sales", "pnl", "receivables", "second"]
          : reportItems.map((item) => String(item.key));
  const visibleReportItems = reportItems.filter((item) => visibleReportKeys.includes(String(item.key)));
  const reportSectionSubtitles: Record<string, string> = {
    sales: "Invoices, totals, and prints",
    pnl: "Revenue, cost, and margin",
    receivables: "Outstanding customer balances",
    installments: "Recovery and overdue position",
    corporate: "Orders, invoices, and settlement",
    "corporate-credit": "Exposure, aging, and risk",
    purchase: "Purchase and stock movement",
    dvrs: "Charges, cost, and net profit",
    second: "Second-hand sale performance",
    expenses: "Department expense history",
    "stc-liability": "Total STC obligation",
    "stc-upcoming": "Upcoming installment dues",
    "stc-merged-due": "Merged monthly due picture",
    "stc-paid-pending": "Paid versus pending installments",
    "stc-markup": "Markup cost visibility",
  };
  const reportSections: SectionSwitcherItem[] = visibleReportItems.map((item) => ({
    key: String(item.key),
    title: String(item.label),
    subtitle: reportSectionSubtitles[String(item.key)] ?? "Report section",
    icon:
      String(item.key) === "sales" ? <DollarOutlined /> :
      String(item.key) === "pnl" ? <BarChartOutlined /> :
      String(item.key) === "receivables" ? <WalletOutlined /> :
      String(item.key) === "installments" ? <FileDoneOutlined /> :
      String(item.key) === "corporate" ? <ApartmentOutlined /> :
      String(item.key) === "corporate-credit" ? <SafetyCertificateOutlined /> :
      String(item.key) === "purchase" ? <ShopOutlined /> :
      String(item.key) === "dvrs" ? <SafetyCertificateOutlined /> :
      String(item.key) === "second" ? <CarOutlined /> :
      String(item.key) === "expenses" ? <WalletOutlined /> :
      String(item.key).startsWith("stc") ? <AppstoreOutlined /> :
      <BarChartOutlined />,
    content: item.children,
  }));

  useEffect(() => {
    if (!visibleReportItems.some((item) => item.key === activeTab)) {
      setActiveTab(String(visibleReportItems[0]?.key ?? "sales"));
    }
  }, [activeTab, visibleReportItems]);

  const activeReportSection = reportSections.find((item) => item.key === activeTab) ?? reportSections[0];

  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <WorkspaceHero
        eyebrow="BUSINESS REPORTING"
        title="Insight Center"
        description="Review sales, recovery, corporate exposure, stock, and finance from one reporting workspace with cleaner sections and exports."
        stats={["Date-driven filters", "Role-based visibility", "Direct print and export routes"]}
      />
      <Card title="Report Filters">
        <Space wrap>
          <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ width: 170 }} />
          <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ width: 170 }} />
          {scopedExpenseDepartment ? (
            <Tag>{`EXPENSES: ${scopedExpenseDepartment.toUpperCase()}`}</Tag>
          ) : (
            <Select allowClear placeholder="Department" value={department} onChange={(v) => setDepartment(v)} style={{ width: 190 }} options={DAILY_EXPENSE_DEPARTMENTS.map((x) => ({ value: x }))} />
          )}
          <Button onClick={() => {
            const now = new Date();
            setStartDate(new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10));
            setEndDate(new Date().toISOString().slice(0, 10));
            if (!scopedExpenseDepartment) setDepartment(undefined);
          }}>Clear Filters</Button>
        </Space>
      </Card>
      <SectionSwitcher items={reportSections} activeKey={activeReportSection?.key ?? "sales"} onChange={setActiveTab} className="section-switcher-reports" />
      <div className="section-switcher-panel">{activeReportSection?.content}</div>
      {printDialogNode}
    </Space>
  );
}

type DesignerTemplate = {
  templateKey: string;
  name: string;
  entityTypes: string[];
  pageSize: "A4" | "A5" | "Letter" | "CUSTOM";
  canvasWidth?: number | null;
  canvasHeight?: number | null;
  active: boolean;
  availableDetailLabels: string[];
  config: any;
};

type DesignerSelection =
  | { kind: "businessMask" }
  | { kind: "businessBlock" }
  | { kind: "divider" }
  | { kind: "printedAt" }
  | { kind: "titleBand" }
  | { kind: "content" }
  | { kind: "coreFields" }
  | { kind: "metaCard" }
  | { kind: "detailGrid" }
  | { kind: "detailRow"; label: string }
  | { kind: "systemUser" }
  | { kind: "logo"; index: number }
  | { kind: "customField"; index: number };

type DesignerResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function getDesignerCanvasMetrics(template: DesignerTemplate) {
  const orientation = String(template.config?.pageOrientation ?? "portrait");
  const orient = (width: number, height: number) => orientation === "landscape" ? { width: height, height: width } : { width, height };
  if (template.pageSize === "A5") return orient(559.37, 793.71);
  if (template.pageSize === "Letter") return orient(816, 1056);
  if (template.pageSize === "CUSTOM") return orient(Number(template.canvasWidth ?? 794), Number(template.canvasHeight ?? 1123));
  return orient(794, 1123);
}

function getDesignerSamplePayload(templateKey: string) {
  const common = {
    title: "RECEIPT VOUCHER",
    docNo: "320985",
    docLabel: "VOUCHER #",
    date: "2024-12-01",
    printedAt: "THURSDAY, APRIL 23, 2026 2:14:28 PM",
    customerName: "MUHAMMAD DILSHAD",
    fatherName: "CDE",
    relationType: "S/O",
    contactNumber: "0300-4834671",
    cnic: "35201-2127953-7",
    description: "BIKE CD70 CASH FROM MIAN M YOUSAF HAYAT",
    amountLabel: "AMOUNT",
    amountValue: "70000",
    createdBy: "SHABAN",
  };
  if (templateKey === "sale-invoice") return { ...common, title: "SALES INVOICE", docLabel: "INVOICE #", modelName: "CD70", color: "RED", engineNumber: "EB122773", chassisNumber: "Y23988", exFactoryPrice: "135508", taxRate: "18", salesTaxAmount: "24392", nevLevy: "1500", unitTotalPrice: "159900", lines: [{ label: "MODEL", value: "CD70" }, { label: "VARIANT", value: "RED" }, { label: "ENGINE NUMBER", value: "EB122773" }, { label: "CHASSIS NUMBER", value: "Y23988" }, { label: "PAID", value: "70000" }, { label: "REMAINING", value: "0" }] };
  if (templateKey === "form-f-letter") return { ...common, title: "FORM F", docLabel: "INVOICE #", modelName: "CD70", color: "RED", engineNumber: "EB122773", chassisNumber: "Y23988", year: "2026", address: "KAMAHAN ROAD LAHORE", engineCapacity: "72", ownershipType: "PRIVATE", seatingCapacity: "02", fuelType: "PETROL", lines: [] };
  if (templateKey === "registration-letter-letter") return { ...common, title: "REGISTRATION LETTER", year: "2026", refBy: "PASHA TRD (ATIF SB)", receivedBy: "NAEEM REF. ATIF SB", lines: [] };
  if (templateKey === "invoice-letter") return { ...common, title: "LETTER INVOICE", modelName: "CD70", color: "RED", engineNumber: "EB122773", chassisNumber: "Y23988", year: "2026", address: "KAMAHAN ROAD LAHORE", invoiceNumber: "320985", exFactoryPrice: "135508", taxRate: "18", salesTaxAmount: "24392", nevLevy: "1500", unitTotalPrice: "159900", lines: [] };
  if (templateKey === "booking-receipt") return { ...common, title: "BOOKING RECEIPT", docLabel: "BOOKING #", amountLabel: "ADVANCE", amountValue: "50000", lines: [{ label: "MODEL", value: "CD70" }, { label: "VARIANT", value: "BLACK" }, { label: "TOTAL", value: "159900" }, { label: "ADVANCE", value: "50000" }, { label: "REMAINING", value: "109900" }, { label: "EXPECTED FROM", value: "2026-04-28" }, { label: "EXPECTED TO", value: "2026-05-05" }] };
  if (templateKey === "payment-receipt") return { ...common, title: "PAYMENT RECEIPT", docLabel: "RECEIPT #", amountLabel: "AMOUNT", amountValue: "10500", lines: [{ label: "METHOD", value: "CASH" }, { label: "REFERENCE #", value: "REC-20260423" }, { label: "BANK", value: "-" }, { label: "OUTSTANDING", value: "215000" }] };
  if (templateKey === "dvrs-receipt") return { ...common, title: "DVRS RECEIPT", docLabel: "DVRS #", amountLabel: "CHARGES", amountValue: "9000", lines: [{ label: "MODEL", value: "CD70" }, { label: "ENGINE", value: "EB122773" }, { label: "CHASSIS", value: "Y23988" }, { label: "ASSIGNED NUMBER", value: "LEA-25-1023" }, { label: "REMAINING", value: "0" }] };
  if (templateKey === "installment-document") return { ...common, title: "INSTALLMENT AGREEMENT", docLabel: "APPLICATION #", amountLabel: "BALANCE", amountValue: "285000", lines: [{ label: "PLAN", value: "24 MONTHS / PKR 15000" }, { label: "ADVANCE RECEIVED", value: "120000" }, { label: "FORM FEE", value: "1500" }, { label: "INTEREST", value: "45500" }, { label: "OUTSTANDING BALANCE", value: "285000" }, { label: "ALLOCATED UNIT", value: "EB778899 / CH998877" }] };
  if (templateKey === "corporate-order") return { ...common, title: "CORPORATE ORDER SUMMARY", customerName: "FAISALABAD TEXTILE GROUP", contactNumber: "0300-1234567", cnic: "NTN 1234567-8", description: "CORPORATE ORDER SUMMARY", amountLabel: "", amountValue: "", lines: [{ label: "PO NUMBER", value: "PO-C-22018" }, { label: "MODELS", value: "CD70 X 40, CG125 X 20" }, { label: "INSTRUMENT", value: "PAY ORDER" }, { label: "STATUS", value: "DELIVERED TO DEALERSHIP" }] };
  if (templateKey === "stc-document") return { ...common, title: "STC AGREEMENT", docLabel: "AGREEMENT #", amountLabel: "ADVANCE", amountValue: "150000", lines: [{ label: "FUNDING TYPE", value: "STC DEALER FINANCING" }, { label: "TENURE", value: "12 MONTHS" }, { label: "ADVANCE", value: "150000" }, { label: "MONTHLY", value: "25500" }, { label: "OUTSTANDING", value: "306000" }] };
  return { ...common, lines: [{ label: "MODEL", value: "CD70" }, { label: "ENGINE NUMBER", value: "EB122773" }, { label: "CHASSIS NUMBER", value: "Y23988" }] };
}

function getDesignerMode(template: DesignerTemplate | null | undefined) {
  return String(template?.config?.designerMode ?? "standard").toLowerCase() === "absolute" ? "absolute" : "standard";
}

function resolveDesignerBindingValue(binding: string | undefined, sample: any) {
  const key = String(binding ?? "").trim();
  if (!key) return "";
  if (key.toLowerCase().startsWith("line:")) {
    const wanted = key.slice(5).trim().toUpperCase();
    const line = (Array.isArray(sample?.lines) ? sample.lines : []).find((entry: any) => String(entry?.label ?? "").trim().toUpperCase() === wanted);
    return line?.value ?? "";
  }
  if (key === "relationDisplay") {
    return formatCustomerNameWithRelation(sample?.customerName, `${sample?.relationType ?? "S/O"} ${sample?.fatherName ?? ""}`.trim());
  }
  if (key === "cnicSpaced") {
    return String(sample?.cnic ?? "").trim().split("").join("  ");
  }
  if (key === "fuelPetrolTick") return String(sample?.fuelType ?? "").toUpperCase() === "PETROL" ? "✓" : "";
  if (key === "fuelDieselTick") return String(sample?.fuelType ?? "").toUpperCase() === "DIESEL" ? "✓" : "";
  if (key === "fuelElectricTick") return String(sample?.fuelType ?? "").toUpperCase() === "ELECTRIC" ? "✓" : "";
  if (key === "fuelCngTick") return String(sample?.fuelType ?? "").toUpperCase() === "CNG" ? "✓" : "";
  if (key === "fuelHybridTick") return String(sample?.fuelType ?? "").toUpperCase() === "HYBRID" ? "✓" : "";
  if (key === "businessName") return "GHAFFAR HONDA CENTER";
  if (key === "businessAddress") return "17-KM FEROZPUR ROAD, BANK STOP, LAHORE";
  if (key === "businessPhone") return "0301-8458229";
  if (key === "businessEmail") return "GHAFFARHONDA@GMAIL.COM";
  return sample?.[key] ?? "";
}

const DESIGNER_BINDING_LABELS: Record<string, string> = {
  title: "TITLE",
  docNo: "DOCUMENT NUMBER",
  docLabel: "DOCUMENT LABEL",
  date: "DATE",
  printedAt: "PRINTED AT",
  customerName: "CUSTOMER NAME",
  fatherName: "FATHER / HUSBAND NAME",
  relationType: "RELATION TYPE",
  relationDisplay: "NAME + RELATION",
  contactNumber: "CONTACT NUMBER",
  cnic: "CNIC / NTN",
  cnicSpaced: "CNIC / NTN (SPACED)",
  description: "DESCRIPTION",
  amountLabel: "AMOUNT LABEL",
  amountValue: "AMOUNT VALUE",
  createdBy: "SYSTEM USER",
  modelName: "MODEL",
  color: "COLOR / VARIANT",
  engineNumber: "ENGINE NUMBER",
  chassisNumber: "CHASSIS NUMBER",
  invoiceNumber: "INVOICE NUMBER",
  exFactoryPrice: "EX-FACTORY PRICE",
  salesTaxAmount: "SALES TAX AMOUNT",
  taxRate: "TAX RATE",
  nevLevy: "NEV LEVY",
  unitTotalPrice: "UNIT TOTAL PRICE",
  year: "YEAR",
  address: "ADDRESS",
  engineCapacity: "ENGINE CAPACITY",
  ownershipType: "OWNERSHIP TYPE",
  seatingCapacity: "SEATING CAPACITY",
  fuelType: "FUEL TYPE",
  refBy: "REFERENCE BY",
  receivedBy: "RECEIVED BY",
  businessName: "BUSINESS NAME",
  businessAddress: "BUSINESS ADDRESS",
  businessPhone: "BUSINESS PHONE",
  businessEmail: "BUSINESS EMAIL",
  fuelPetrolTick: "FUEL PETROL TICK",
  fuelDieselTick: "FUEL DIESEL TICK",
  fuelElectricTick: "FUEL ELECTRIC TICK",
  fuelCngTick: "FUEL CNG TICK",
  fuelHybridTick: "FUEL HYBRID TICK",
};

function formatDesignerBindingLabel(key: string) {
  return DESIGNER_BINDING_LABELS[key] ?? key.replace(/([A-Z])/g, " $1").replace(/[_-]+/g, " ").trim().toUpperCase();
}

function getDesignerBindingOptions(template: DesignerTemplate | null | undefined) {
  if (!template) return [];
  const sample = getDesignerSamplePayload(template.templateKey);
  const options: Array<{ value: string; label: string }> = [];
  const seen = new Set<string>();
  const push = (value: string, label?: string) => {
    const key = String(value ?? "").trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    options.push({ value: key, label: label ?? formatDesignerBindingLabel(key) });
  };

  Object.keys(sample ?? {}).forEach((key) => {
    if (key === "lines") return;
    const value = (sample as any)?.[key];
    if (value !== null && value !== undefined && typeof value !== "object") push(key);
  });

  ["relationDisplay", "cnicSpaced", "businessName", "businessAddress", "businessPhone", "businessEmail", "fuelPetrolTick", "fuelDieselTick", "fuelElectricTick", "fuelCngTick", "fuelHybridTick"].forEach((key) => push(key));

  (Array.isArray(sample?.lines) ? sample.lines : []).forEach((line: any) => {
    const label = String(line?.label ?? "").trim().toUpperCase();
    if (!label) return;
    push(`line:${label}`, `${label} (DETAIL LINE)`);
  });

  return options;
}

function designerSelectableStyle(selected: boolean) {
  return selected
    ? { outline: "2px solid #1677ff", boxShadow: "0 0 0 1px rgba(22,119,255,0.2)", cursor: "move" as const }
    : { outline: "1px dashed rgba(22,119,255,0.35)", cursor: "move" as const };
}

function designerSelectionLabel(selection: DesignerSelection) {
  if (selection.kind === "logo") return `IMAGE ${selection.index + 1}`;
  if (selection.kind === "customField") return `FIELD ${selection.index + 1}`;
  if (selection.kind === "detailRow") return `${selection.label} BOX`;
  return selection.kind.replace(/([A-Z])/g, " $1").toUpperCase();
}

function designerSelectionToken(selection: DesignerSelection) {
  if (selection.kind === "logo") return `logo:${selection.index}`;
  if (selection.kind === "customField") return `customField:${selection.index}`;
  if (selection.kind === "detailRow") return `detailRow:${selection.label}`;
  return selection.kind;
}

function parseDesignerSelectionToken(token: string): DesignerSelection | null {
  if (token.startsWith("logo:")) {
    const index = Number(token.slice(5));
    return Number.isInteger(index) ? { kind: "logo", index } : null;
  }
  if (token.startsWith("customField:")) {
    const index = Number(token.slice("customField:".length));
    return Number.isInteger(index) ? { kind: "customField", index } : null;
  }
  if (token.startsWith("detailRow:")) {
    const label = token.slice("detailRow:".length).trim();
    return label ? { kind: "detailRow", label } : null;
  }
  if (["businessMask", "businessBlock", "divider", "printedAt", "titleBand", "content", "coreFields", "metaCard", "detailGrid", "systemUser"].includes(token)) {
    return { kind: token as any };
  }
  return null;
}

function getDesignerVisibleDetailRows(template: DesignerTemplate) {
  const sample = getDesignerSamplePayload(template.templateKey);
  const hiddenLabels = new Set(
    [
      "CUSTOMER",
      "NAME",
      "CELL NO.",
      "CELL NO",
      "CONTACT",
      "PHONE",
      "CNIC",
      "CNIC #",
      "DESCRIPTION",
      String(sample.amountLabel ?? "").trim().toUpperCase(),
      "DATE",
      String(sample.docLabel ?? "").trim().toUpperCase(),
      ...((template.config?.detailGrid?.hiddenLabels ?? []) as string[]),
    ].filter(Boolean),
  );
  return (sample.lines ?? []).filter((line: any) => !hiddenLabels.has(String(line.label ?? "").toUpperCase()));
}

function collectDesignerSelectionTokens(template: DesignerTemplate) {
  const logoTokens: string[] = [];
  const logos = Array.isArray(template.config?.logos) ? template.config.logos : [];
  logos.forEach((_logo: any, index: number) => logoTokens.push(`logo:${index}`));
  const customFieldTokens: string[] = [];
  const customFields = Array.isArray(template.config?.customFields) ? template.config.customFields : [];
  customFields.forEach((field: any, index: number) => {
    if (field?.visible === false) return;
    customFieldTokens.push(`customField:${index}`);
  });
  if (getDesignerMode(template) === "absolute") {
    return [...logoTokens, ...customFieldTokens];
  }
  const tokens = [
    "businessMask",
    "businessBlock",
    "divider",
    "printedAt",
    "titleBand",
    "content",
    "coreFields",
    "metaCard",
    "detailGrid",
    "systemUser",
  ];
  tokens.push(...logoTokens);
  getDesignerVisibleDetailRows(template).forEach((line: any) => {
    const label = String(line.label ?? "").trim().toUpperCase();
    if (label) tokens.push(`detailRow:${label}`);
  });
  tokens.push(...customFieldTokens);
  return tokens;
}

function getDesignerSelectionFrame(template: DesignerTemplate, selection: DesignerSelection) {
  const metrics = getDesignerCanvasMetrics(template);
  const config = template.config ?? {};
  const customFields = Array.isArray(config.customFields) ? config.customFields : [];
  if (selection.kind === "customField") {
    const field = customFields[selection.index] ?? {};
    return {
      left: Number(field.left ?? 40),
      top: Number(field.top ?? 40),
      width: Math.max(20, Number(field.width ?? 120)),
      height: Math.max(16, Number(field.height ?? 24)),
      resize: "both" as const,
    };
  }
  const logos = Array.isArray(config.logos) ? config.logos : [];
  const visibleDetailRows = getDesignerVisibleDetailRows(template);
  const content = config.content ?? {};
  const coreFields = config.coreFields ?? {};
  const metaCard = config.metaCard ?? {};
  const detailGrid = config.detailGrid ?? {};
  const systemUser = config.systemUser ?? {};
  const contentLeft = Number(content.left ?? 40);
  const contentTop = Number(content.top ?? 286);
  const contentRight = Number(content.right ?? 40);
  const contentBottom = Number(content.bottom ?? 58);
  const contentWidth = Math.max(120, metrics.width - contentLeft - contentRight);
  const contentHeight = Math.max(140, metrics.height - contentTop - contentBottom);
  const metaWidth = metaCard.visible !== false ? Math.max(80, Number(metaCard.width ?? 236)) : 0;
  const topGap = Number(content.topGap ?? 22);
  const contentGap = Number(content.gap ?? 18);
  const coreWidth = metaCard.visible !== false ? Math.max(120, contentWidth - metaWidth - topGap) : contentWidth;
  const coreRowCount = [
    coreFields.showName !== false,
    coreFields.showRelationType === true,
    coreFields.showRelationName === true,
    coreFields.showContact !== false,
    coreFields.showCnic !== false,
    coreFields.showDescription !== false,
  ].filter(Boolean).length;
  const coreHeight = Math.max(88, coreRowCount * (Number(coreFields.valueSize ?? 13.2) + 12));
  const metaHeight = metaCard.visible !== false
    ? 44
      + (metaCard.showDocNo !== false ? Number(metaCard.valueSize ?? 13) + 12 : 0)
      + (metaCard.showDate !== false ? Number(metaCard.valueSize ?? 13) + 12 : 0)
      + (metaCard.showAmount !== false ? Number(metaCard.moneySize ?? 15) + 28 : 0)
    : 0;
  const detailTop = contentTop + Math.max(coreHeight, metaHeight) + contentGap;
  const detailHeight = Math.max(86, contentHeight - Math.max(coreHeight, metaHeight) - contentGap - (systemUser.visible !== false ? Number(systemUser.fontSize ?? 11.2) + 28 : 0));
  if (selection.kind === "logo") {
    const logo = logos[selection.index] ?? {};
    return {
      left: Number(logo.left ?? 40),
      top: Number(logo.top ?? 40),
      width: Math.max(24, Number(logo.width ?? 120)),
      height: Math.max(24, Number(logo.height ?? 60)),
      resize: "both" as const,
    };
  }
  if (selection.kind === "businessMask") {
    const mask = config.businessMask ?? {};
    const width = Math.max(24, Number(mask.width ?? 304));
    return {
      left: metrics.width - Number(mask.right ?? 22) - width,
      top: Number(mask.top ?? 68),
      width,
      height: Math.max(24, Number(mask.height ?? 112)),
      resize: "both" as const,
    };
  }
  if (selection.kind === "businessBlock") {
    const block = config.businessBlock ?? {};
    const width = Math.max(80, Number(block.width ?? 272));
    const lineSize = Number(block.lineSize ?? 10.6);
    const nameSize = Number(block.nameSize ?? 17);
    const visibleLines = [
      block.showName !== false ? nameSize * 1.35 : 0,
      block.showAddress !== false ? lineSize * 1.45 : 0,
      block.showPhone !== false ? lineSize * 1.45 : 0,
      block.showEmail !== false ? lineSize * 1.45 : 0,
    ].filter(Boolean);
    return {
      left: metrics.width - Number(block.right ?? 40) - width,
      top: Number(block.top ?? 78),
      width,
      height: Math.max(38, visibleLines.reduce((sum, value) => sum + Number(value), 0) + 10),
      resize: "x" as const,
    };
  }
  if (selection.kind === "divider") {
    const divider = config.divider ?? {};
    const left = Number(divider.left ?? 40);
    const width = Math.max(40, metrics.width - left - Number(divider.right ?? 40));
    return {
      left,
      top: Number(divider.top ?? 181) - 4,
      width,
      height: 8,
      resize: "x" as const,
    };
  }
  if (selection.kind === "printedAt") {
    const printedAt = config.printedAt ?? {};
    const width = 220;
    return {
      left: metrics.width - Number(printedAt.right ?? 42) - width,
      top: Number(printedAt.top ?? 192),
      width,
      height: Math.max(18, Number(printedAt.fontSize ?? 10.8) * 1.6),
      resize: "none" as const,
    };
  }
  if (selection.kind === "titleBand") {
    const titleBand = config.titleBand ?? {};
    const left = Number(titleBand.left ?? 40);
    const width = Math.max(80, metrics.width - left - Number(titleBand.right ?? 40));
    return {
      left,
      top: Number(titleBand.top ?? 224),
      width,
      height: Math.max(24, Number(titleBand.fontSize ?? 17.5) + Number(titleBand.paddingY ?? 4) * 2 + 8),
      resize: "x" as const,
    };
  }
  if (selection.kind === "coreFields") {
    return {
      left: contentLeft,
      top: contentTop,
      width: coreWidth,
      height: coreHeight,
      resize: "none" as const,
    };
  }
  if (selection.kind === "metaCard") {
    return {
      left: contentLeft + contentWidth - metaWidth,
      top: contentTop,
      width: metaWidth,
      height: Math.max(72, metaHeight),
      resize: "x" as const,
    };
  }
  if (selection.kind === "detailGrid") {
    return {
      left: contentLeft,
      top: detailTop,
      width: contentWidth,
      height: detailHeight,
      resize: "none" as const,
    };
  }
  if (selection.kind === "detailRow") {
    const columns = Math.max(1, Number(detailGrid.columns ?? 2));
    const fieldOverrides = detailGrid.fieldOverrides ?? {};
    const layoutRows: Array<{ label: string; left: number; top: number; width: number; height: number }> = [];
    let rowIndex = 0;
    let colIndex = 0;
    const columnGap = 16;
    const rowGap = 12;
    const baseColumnWidth = (contentWidth - columnGap * (columns - 1)) / columns;
    visibleDetailRows.forEach((line: any) => {
      const label = String(line.label ?? "").trim().toUpperCase();
      const override = fieldOverrides[label] ?? {};
      const fullWidth = override.spanFull ?? (/(description|address|models|notes|plan|allocated unit|engine\/chassis)/i.test(label) || String(line.value ?? "").length > 48);
      const height = Number(override.cardMinHeight ?? detailGrid.cardMinHeight ?? 58);
      if (fullWidth) {
        if (colIndex !== 0) {
          rowIndex += 1;
          colIndex = 0;
        }
        layoutRows.push({ label, left: contentLeft, top: detailTop + rowIndex * (height + rowGap), width: contentWidth, height });
        rowIndex += 1;
        colIndex = 0;
      } else {
        const left = contentLeft + colIndex * (baseColumnWidth + columnGap);
        const top = detailTop + rowIndex * (height + rowGap);
        layoutRows.push({ label, left, top, width: baseColumnWidth, height });
        colIndex += 1;
        if (colIndex >= columns) {
          colIndex = 0;
          rowIndex += 1;
        }
      }
    });
    const match = layoutRows.find((row) => row.label === selection.label);
    if (match) {
      return { ...match, resize: "y" as const };
    }
  }
  if (selection.kind === "systemUser") {
    return {
      left: contentLeft,
      top: contentTop + contentHeight - (Number(systemUser.fontSize ?? 11.2) + 10),
      width: 260,
      height: Math.max(24, Number(systemUser.fontSize ?? 11.2) + 10),
      resize: "none" as const,
    };
  }
  const left = Number(content.left ?? 40);
  return {
    left,
    top: Number(content.top ?? 286),
    width: Math.max(80, metrics.width - left - Number(content.right ?? 40)),
    height: Math.max(80, metrics.height - Number(content.top ?? 286) - Number(content.bottom ?? 58)),
    resize: "both" as const,
  };
}

function getDesignerResizeHandles(mode: "none" | "x" | "y" | "both") {
  if (mode === "x") return ["w", "e"] as DesignerResizeHandle[];
  if (mode === "y") return ["n", "s"] as DesignerResizeHandle[];
  if (mode === "both") return ["nw", "n", "ne", "w", "e", "sw", "s", "se"] as DesignerResizeHandle[];
  return [] as DesignerResizeHandle[];
}

function getDesignerResizeHandleStyle(handle: DesignerResizeHandle) {
  const base: React.CSSProperties = {
    pointerEvents: "auto",
    position: "absolute",
    width: 14,
    height: 14,
    borderRadius: 4,
    background: "#1677ff",
    border: "2px solid #ffffff",
    boxShadow: "0 2px 8px rgba(22,119,255,0.35)",
  };
  switch (handle) {
    case "n":
      return { ...base, left: "50%", top: -7, transform: "translateX(-50%)", cursor: "ns-resize" };
    case "s":
      return { ...base, left: "50%", bottom: -7, transform: "translateX(-50%)", cursor: "ns-resize" };
    case "e":
      return { ...base, right: -7, top: "50%", transform: "translateY(-50%)", cursor: "ew-resize" };
    case "w":
      return { ...base, left: -7, top: "50%", transform: "translateY(-50%)", cursor: "ew-resize" };
    case "ne":
      return { ...base, right: -7, top: -7, cursor: "nesw-resize" };
    case "nw":
      return { ...base, left: -7, top: -7, cursor: "nwse-resize" };
    case "sw":
      return { ...base, left: -7, bottom: -7, cursor: "nesw-resize" };
    case "se":
    default:
      return { ...base, right: -7, bottom: -7, cursor: "nwse-resize" };
  }
}

function getResizedFrame(
  startFrame: { left: number; top: number; width: number; height: number },
  handle: DesignerResizeHandle,
  dx: number,
  dy: number,
  metrics: { width: number; height: number },
  minWidth: number,
  minHeight: number,
) {
  let nextLeft = startFrame.left;
  let nextTop = startFrame.top;
  let nextWidth = startFrame.width;
  let nextHeight = startFrame.height;

  if (handle.includes("e")) {
    nextWidth = Math.max(minWidth, Math.min(startFrame.width + dx, metrics.width - startFrame.left));
  }
  if (handle.includes("s")) {
    nextHeight = Math.max(minHeight, Math.min(startFrame.height + dy, metrics.height - startFrame.top));
  }
  if (handle.includes("w")) {
    const maxLeft = startFrame.left + startFrame.width - minWidth;
    nextLeft = Math.max(0, Math.min(startFrame.left + dx, maxLeft));
    nextWidth = Math.max(minWidth, startFrame.width + (startFrame.left - nextLeft));
  }
  if (handle.includes("n")) {
    const maxTop = startFrame.top + startFrame.height - minHeight;
    nextTop = Math.max(0, Math.min(startFrame.top + dy, maxTop));
    nextHeight = Math.max(minHeight, startFrame.height + (startFrame.top - nextTop));
  }

  return {
    left: nextLeft,
    top: nextTop,
    width: nextWidth,
    height: nextHeight,
  };
}

function PrintDesignerCanvas({
  template,
  selectedElement,
  selectedTokens,
  onSelect,
  onBeginDrag,
  onBeginResize,
}: {
  template: DesignerTemplate;
  selectedElement: DesignerSelection;
  selectedTokens: string[];
  onSelect: (selection: DesignerSelection, event?: React.MouseEvent<HTMLElement>) => void;
  onBeginDrag: (selection: DesignerSelection, event: React.MouseEvent<HTMLElement>, scale: number) => void;
  onBeginResize: (selection: DesignerSelection, handle: DesignerResizeHandle, event: React.MouseEvent<HTMLElement>, scale: number) => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [wrapWidth, setWrapWidth] = useState(760);
  const metrics = getDesignerCanvasMetrics(template);
  const sample = getDesignerSamplePayload(template.templateKey);
  const scale = Math.min(1, Math.max(0.42, (wrapWidth - 24) / metrics.width));
  const selectedFrame = getDesignerSelectionFrame(template, selectedElement);
  const selectedTokenSet = useMemo(() => new Set(selectedTokens), [selectedTokens]);
  const resizeHandles = useMemo(
    () => getDesignerResizeHandles(selectedFrame?.resize ?? "none"),
    [selectedFrame],
  );

  useEffect(() => {
    if (!wrapRef.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width;
      if (width) {
        setWrapWidth(width);
      }
    });
    observer.observe(wrapRef.current);
    return () => observer.disconnect();
  }, []);

  const detailRows = getDesignerVisibleDetailRows(template);
  const customFields = Array.isArray(template.config?.customFields) ? template.config.customFields : [];
  const designerMode = getDesignerMode(template);
  const backgroundImageUrl = String(template.config?.backgroundImageUrl ?? "").trim();
  const backgroundMode = String(template.config?.backgroundMode ?? "stretch");
  const mask = template.config?.businessMask ?? {};
  const block = template.config?.businessBlock ?? {};
  const divider = template.config?.divider ?? {};
  const printedAt = template.config?.printedAt ?? {};
  const titleBand = template.config?.titleBand ?? {};
  const content = template.config?.content ?? {};
  const coreFields = template.config?.coreFields ?? {};
  const metaCard = template.config?.metaCard ?? {};
  const detailGrid = template.config?.detailGrid ?? {};
  const detailFieldOverrides = detailGrid.fieldOverrides ?? {};
  const systemUser = template.config?.systemUser ?? {};
  const logos = Array.isArray(template.config?.logos) ? template.config.logos : [];
  const businessNameText = String(block.nameText ?? "").trim() || "GHAFFAR HONDA CENTER";
  const businessAddressText = String(block.addressText ?? "").trim() || "KAMAHAN METRO STATION, 16KM. FEROZPUR ROAD, LAHORE.";
  const businessPhoneText = String(block.phoneText ?? "").trim() || "0423-5824970, 0309-3330328";
  const businessEmailText = String(block.emailText ?? "").trim() || "GHAFFARHONDA@GMAIL.COM";

  const pageBackgroundStyle =
    backgroundImageUrl
      ? backgroundMode === "contain"
        ? { backgroundImage: `url(${backgroundImageUrl})`, backgroundRepeat: "no-repeat", backgroundPosition: "center top", backgroundSize: "contain" }
        : backgroundMode === "cover"
          ? { backgroundImage: `url(${backgroundImageUrl})`, backgroundRepeat: "no-repeat", backgroundPosition: "center top", backgroundSize: "cover" }
          : { backgroundImage: `url(${backgroundImageUrl})`, backgroundRepeat: "no-repeat", backgroundPosition: "left top", backgroundSize: "100% 100%" }
      : {};

  return (
    <div ref={wrapRef} style={{ width: "100%", overflow: "auto", padding: 12, background: "#eef4f8", borderRadius: 12, position: "relative" }}>
      <div style={{ width: metrics.width * scale, height: metrics.height * scale, position: "relative" }}>
        <div
          style={{
            width: metrics.width,
            height: metrics.height,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            position: "absolute",
            left: 0,
            top: 0,
            background: "#fff",
            boxShadow: "0 14px 34px rgba(15, 23, 42, 0.16)",
            ...pageBackgroundStyle,
          }}
        >
          {mask.visible && (
            <div
              onMouseDown={(event) => onBeginDrag({ kind: "businessMask" }, event, scale)}
              onClick={(event) => onSelect({ kind: "businessMask" }, event)}
              style={{
                position: "absolute",
                top: Number(mask.top ?? 68),
                right: Number(mask.right ?? 22),
                width: Number(mask.width ?? 304),
                height: Number(mask.height ?? 112),
                background: String(mask.color ?? "#ffffff"),
                opacity: Number(mask.opacity ?? 0.97),
                borderRadius: Number(mask.radius ?? 10),
                ...designerSelectableStyle(selectedTokenSet.has("businessMask")),
              }}
            />
          )}
          {block.visible && (
            <div
              onMouseDown={(event) => onBeginDrag({ kind: "businessBlock" }, event, scale)}
              onClick={(event) => onSelect({ kind: "businessBlock" }, event)}
              style={{
                position: "absolute",
                top: Number(block.top ?? 78),
                right: Number(block.right ?? 40),
                width: Number(block.width ?? 272),
                textAlign: String(block.align ?? "right") as any,
                userSelect: "none",
                ...designerSelectableStyle(selectedTokenSet.has("businessBlock")),
              }}
            >
              {block.showName !== false && <div style={{ fontSize: Number(block.nameSize ?? 17), fontWeight: 800, color: String(block.nameColor ?? "#c81d25"), textTransform: "uppercase" }}>{businessNameText}</div>}
              {block.showAddress !== false && <div style={{ fontSize: Number(block.lineSize ?? 10.6), lineHeight: 1.28 }}>{businessAddressText}</div>}
              {block.showPhone !== false && <div style={{ fontSize: Number(block.lineSize ?? 10.6), lineHeight: 1.28 }}>{businessPhoneText}</div>}
              {block.showEmail !== false && <div style={{ fontSize: Number(block.lineSize ?? 10.6), lineHeight: 1.28 }}>{businessEmailText}</div>}
            </div>
          )}
          {logos.map((logo: any, index: number) =>
            logo.url ? (
              <img
                key={logo.id ?? index}
                src={logo.url}
                alt={logo.label ?? `logo-${index + 1}`}
                onMouseDown={(event) => onBeginDrag({ kind: "logo", index }, event, scale)}
                onClick={(event) => onSelect({ kind: "logo", index }, event)}
                style={{
                  position: "absolute",
                  left: Number(logo.left ?? 40),
                  top: Number(logo.top ?? 40),
                  width: Number(logo.width ?? 120),
                  height: Number(logo.height ?? 60),
                  objectFit: String(logo.fit ?? "contain") as any,
                  opacity: Number(logo.opacity ?? 1),
                  ...designerSelectableStyle(selectedTokenSet.has(`logo:${index}`)),
                }}
              />
            ) : null,
          )}
          {divider.visible !== false && (
            <div
              onMouseDown={(event) => onBeginDrag({ kind: "divider" }, event, scale)}
              onClick={(event) => onSelect({ kind: "divider" }, event)}
              style={{
                position: "absolute",
                left: Number(divider.left ?? 40),
                right: Number(divider.right ?? 40),
                top: Number(divider.top ?? 181),
                borderTop: `${Number(divider.width ?? 1)}px solid ${String(divider.color ?? "#1f2937")}`,
                ...designerSelectableStyle(selectedTokenSet.has("divider")),
              }}
            />
          )}
          {printedAt.visible !== false && (
            <div
              onMouseDown={(event) => onBeginDrag({ kind: "printedAt" }, event, scale)}
              onClick={(event) => onSelect({ kind: "printedAt" }, event)}
              style={{
                position: "absolute",
                top: Number(printedAt.top ?? 192),
                right: Number(printedAt.right ?? 42),
                fontSize: Number(printedAt.fontSize ?? 10.8),
                color: String(printedAt.color ?? "#111827"),
                userSelect: "none",
                ...designerSelectableStyle(selectedTokenSet.has("printedAt")),
              }}
            >
              {String(sample.printedAt ?? "").toUpperCase()}
            </div>
          )}
          {titleBand.visible !== false && (
            <div
              onMouseDown={(event) => onBeginDrag({ kind: "titleBand" }, event, scale)}
              onClick={(event) => onSelect({ kind: "titleBand" }, event)}
              style={{
                position: "absolute",
                top: Number(titleBand.top ?? 224),
                left: Number(titleBand.left ?? 40),
                right: Number(titleBand.right ?? 40),
                padding: `${Number(titleBand.paddingY ?? 4)}px 12px`,
                background: String(titleBand.backgroundColor ?? "#d1d5db"),
                color: String(titleBand.textColor ?? "#111827"),
                textAlign: "center",
                fontSize: Number(titleBand.fontSize ?? 17.5),
                fontWeight: 800,
                borderRadius: Number(titleBand.radius ?? 0),
                textTransform: "uppercase",
                userSelect: "none",
                ...designerSelectableStyle(selectedTokenSet.has("titleBand")),
              }}
            >
              {String(sample.title ?? "").toUpperCase()}
            </div>
          )}
          {customFields
            .map((field: any, index: number) => {
              if (field?.visible === false) return null;
              const resolvedBinding = String(field.binding ?? "").trim() ? resolveDesignerBindingValue(field.binding, sample) : "";
              const value = String(String(field.binding ?? "").trim() ? resolvedBinding : field.text ?? "");
              const displayValue = Boolean(field.uppercase) ? value.toUpperCase() : value;
              return (
                <div
                  key={field.id ?? `custom-field-${index}`}
                  onMouseDown={(event) => onBeginDrag({ kind: "customField", index }, event, scale)}
                  onClick={(event) => onSelect({ kind: "customField", index }, event)}
                  style={{
                    position: "absolute",
                    left: Number(field.left ?? 40),
                    top: Number(field.top ?? 40),
                    width: Number(field.width ?? 120),
                    height: Number(field.height ?? 24),
                    boxSizing: "border-box",
                    overflow: "visible",
                    ...designerSelectableStyle(selectedTokenSet.has(`customField:${index}`)),
                  }}
                >
                  {field.backgroundColor && Number(field.backgroundOpacity ?? 0) > 0 ? (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        background: String(field.backgroundColor),
                        opacity: Number(field.backgroundOpacity ?? 0),
                      }}
                    />
                  ) : null}
                  {field.underline ? (
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        top: Number(field.underlineOffset ?? Math.max(0, Number(field.height ?? 24) - 2)),
                        borderTop: `${Number(field.underlineWidth ?? 1)}px solid ${String(field.underlineColor ?? "#111111")}`,
                      }}
                    />
                  ) : null}
                  <div
                    style={{
                      position: "relative",
                      zIndex: 1,
                      width: "100%",
                      height: "100%",
                      padding: `${Number(field.paddingY ?? 0)}px ${Number(field.paddingX ?? 0)}px`,
                      boxSizing: "border-box",
                      fontSize: Number(field.fontSize ?? 12),
                      fontWeight: Boolean(field.bold) ? 700 : 400,
                      color: String(field.color ?? "#111111"),
                      textAlign: String(field.align ?? "left") as any,
                      lineHeight: Number(field.lineHeight ?? 1.12),
                      letterSpacing: Number(field.letterSpacing ?? 0),
                      whiteSpace: "pre-wrap",
                      userSelect: "none",
                    }}
                  >
                    {displayValue}
                  </div>
                </div>
              );
            })}
          {designerMode === "absolute" ? null : (
          <div
            onMouseDown={(event) => onBeginDrag({ kind: "content" }, event, scale)}
            onClick={(event) => onSelect({ kind: "content" }, event)}
            style={{
              position: "absolute",
              top: Number(content.top ?? 286),
              left: Number(content.left ?? 40),
              right: Number(content.right ?? 40),
              bottom: Number(content.bottom ?? 58),
              display: "flex",
              flexDirection: "column",
              gap: Number(content.gap ?? 18),
              userSelect: "none",
              ...designerSelectableStyle(selectedTokenSet.has("content")),
            }}
          >
            <div style={{ display: "grid", gridTemplateColumns: metaCard.visible !== false ? `minmax(0, 1.5fr) ${Number(metaCard.width ?? 236)}px` : "1fr", gap: Number(content.topGap ?? 22), alignItems: "start" }}>
              <div
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect({ kind: "coreFields" }, event);
                }}
                style={{ display: "flex", flexDirection: "column", gap: 8, ...designerSelectableStyle(selectedTokenSet.has("coreFields")) }}
              >
                {(() => {
                  const relation = parseStoredCustomerRelation(`${sample.relationType ?? ""} ${sample.fatherName ?? ""}`.trim());
                  const showCombinedName = String(coreFields.nameFormat ?? "PLAIN").toUpperCase() === "WITH_RELATION";
                  const previewName = showCombinedName
                    ? formatCustomerNameWithRelation(sample.customerName, `${relation.relationType} ${relation.relationName}`.trim())
                    : sample.customerName;
                  const relationName = relation.relationName;
                  const relationType = relation.relationType;
                  return (
                    <>
                      {coreFields.showName !== false && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>NAME</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500 }}>{previewName}</div></div>}
                      {coreFields.showRelationType === true && relationName && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>RELATION</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500 }}>{relationType}</div></div>}
                      {coreFields.showRelationName === true && relationName && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>FATHER / HUSBAND NAME</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500 }}>{relationName}</div></div>}
                      {coreFields.showContact !== false && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>CELL NO.</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500 }}>{sample.contactNumber}</div></div>}
                      {coreFields.showCnic !== false && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>CNIC #</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500 }}>{sample.cnic}</div></div>}
                      {coreFields.showDescription !== false && <div style={{ display: "grid", gridTemplateColumns: `${Number(coreFields.labelWidth ?? 92)}px 1fr`, gap: 10, marginTop: 6 }}><div style={{ fontSize: Number(coreFields.labelSize ?? 12), fontWeight: 800 }}>DESCRIPTION</div><div style={{ fontSize: Number(coreFields.valueSize ?? 13.2), fontWeight: 500, lineHeight: 1.35 }}>{sample.description}</div></div>}
                    </>
                  );
                })()}
              </div>
              {metaCard.visible !== false && (
                <div
                  onMouseDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect({ kind: "metaCard" }, event);
                  }}
                  style={{ border: "1px solid #d1d5db", borderRadius: 10, padding: "12px 14px", background: "#fbfbfc", display: "flex", flexDirection: "column", gap: 10, ...designerSelectableStyle(selectedTokenSet.has("metaCard")) }}
                >
                  {metaCard.showDocNo !== false && <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", gap: 10 }}><div style={{ fontSize: Number(metaCard.labelSize ?? 11.2), fontWeight: 800 }}>{sample.docLabel}</div><div style={{ fontSize: Number(metaCard.valueSize ?? 13), fontWeight: 600 }}>{sample.docNo}</div></div>}
                  {metaCard.showDate !== false && <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", gap: 10 }}><div style={{ fontSize: Number(metaCard.labelSize ?? 11.2), fontWeight: 800 }}>DATE</div><div style={{ fontSize: Number(metaCard.valueSize ?? 13), fontWeight: 600 }}>{sample.date}</div></div>}
                  {metaCard.showAmount !== false && sample.amountValue ? <div style={{ display: "grid", gridTemplateColumns: "92px 1fr", gap: 10, marginTop: 10, paddingTop: 10, borderTop: "1px solid #e5e7eb" }}><div style={{ fontSize: Number(metaCard.labelSize ?? 11.2), fontWeight: 800 }}>{sample.amountLabel}</div><div style={{ fontSize: Number(metaCard.moneySize ?? 15), fontWeight: 600 }}>{sample.amountValue}</div></div> : null}
                </div>
              )}
            </div>
            {detailGrid.visible !== false && detailRows.length > 0 && (
              <div
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect({ kind: "detailGrid" }, event);
                }}
                style={{ display: "grid", gridTemplateColumns: `repeat(${Number(detailGrid.columns ?? 2)}, minmax(0, 1fr))`, gap: "12px 16px", ...designerSelectableStyle(selectedTokenSet.has("detailGrid")) }}
              >
                {detailRows.map((line: any, index: number) => {
                  const labelKey = String(line.label ?? "").trim().toUpperCase();
                  const fieldOverride = detailFieldOverrides[labelKey] ?? {};
                  const fullWidth = fieldOverride.spanFull ?? (/(description|address|models|notes|plan|allocated unit|engine\/chassis)/i.test(String(line.label ?? "")) || String(line.value ?? "").length > 48);
                  return (
                    <div
                      key={`${line.label}-${index}`}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect({ kind: "detailRow", label: labelKey }, event);
                      }}
                      style={{
                        border: "1px solid #e5e7eb",
                        borderRadius: 10,
                        padding: `${Number(fieldOverride.cardPaddingY ?? detailGrid.cardPaddingY ?? 10)}px ${Number(fieldOverride.cardPaddingX ?? detailGrid.cardPaddingX ?? 12)}px`,
                        background: "#fff",
                        minHeight: Number(fieldOverride.cardMinHeight ?? detailGrid.cardMinHeight ?? 58),
                        gridColumn: fullWidth ? "1 / -1" : undefined,
                        ...designerSelectableStyle(selectedTokenSet.has(`detailRow:${labelKey}`)),
                      }}
                    >
                      <div style={{ fontSize: Number(fieldOverride.labelSize ?? detailGrid.labelSize ?? 10.3), fontWeight: 800, color: "#6b7280", textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 4 }}>{line.label}</div>
                      <div style={{ fontSize: Number(fieldOverride.valueSize ?? detailGrid.valueSize ?? 13), fontWeight: 600, lineHeight: 1.35 }}>{line.value}</div>
                    </div>
                  );
                })}
              </div>
            )}
            {systemUser.visible !== false && (
              <div
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelect({ kind: "systemUser" }, event);
                }}
                style={{ marginTop: "auto", fontSize: Number(systemUser.fontSize ?? 11.2), color: String(systemUser.color ?? "#111827"), display: "flex", gap: 8, ...designerSelectableStyle(selectedTokenSet.has("systemUser")) }}
              >
                <strong>SYSTEM USER:</strong>
                <span>{sample.createdBy}</span>
              </div>
            )}
          </div>
          )}
          {selectedFrame && selectedFrame.resize !== "none" && (
            <div
              style={{
                position: "absolute",
                left: selectedFrame.left,
                top: selectedFrame.top,
                width: selectedFrame.width,
                height: selectedFrame.height,
                pointerEvents: "none",
                border: "1px solid rgba(22,119,255,0.55)",
                boxSizing: "border-box",
              }}
            >
              {resizeHandles.map((handle) => (
                <div
                  key={handle}
                  onMouseDown={(event) => onBeginResize(selectedElement, handle, event, scale)}
                  style={getDesignerResizeHandleStyle(handle)}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}


function PrintDesigner() {
  const DESIGNER_UNDO_LIMIT = 60;
  const qc = useQueryClient();
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>("");
  const [draftTemplate, setDraftTemplate] = useState<DesignerTemplate | null>(null);
  const [selectedElement, setSelectedElement] = useState<DesignerSelection>({ kind: "titleBand" });
  const [selectedElementTokens, setSelectedElementTokens] = useState<string[]>(["titleBand"]);
  const [previewHtml, setPreviewHtml] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewSeq = useRef(0);
  const dragState = useRef<any>(null);
  const undoStackRef = useRef<DesignerTemplate[]>([]);
  const imageUploadInputRef = useRef<HTMLInputElement | null>(null);
  const importLayoutInputRef = useRef<HTMLInputElement | null>(null);
  const restoreAllInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingTemplateChangeReasons, setPendingTemplateChangeReasons] = useState<string[]>([]);
  const [deleteCustomFieldTarget, setDeleteCustomFieldTarget] = useState<{ index: number; label: string } | null>(null);
  const [deleteCustomFieldReason, setDeleteCustomFieldReason] = useState("");
  const { data: templates, isLoading } = useQuery({
    queryKey: ["print-designer-templates"],
    queryFn: async () => (await api.get("/print-designer/templates")).data as DesignerTemplate[],
  });

  useEffect(() => {
    if (!templates?.length) return;
    if (!selectedTemplateKey || !templates.some((template) => template.templateKey === selectedTemplateKey)) {
      setSelectedTemplateKey(templates[0].templateKey);
    }
  }, [selectedTemplateKey, templates]);

  useEffect(() => {
    if (!templates?.length || !selectedTemplateKey) return;
    const nextTemplate = templates.find((template) => template.templateKey === selectedTemplateKey);
    if (nextTemplate) {
      undoStackRef.current = [];
      setPendingTemplateChangeReasons([]);
      setDeleteCustomFieldTarget(null);
      setDeleteCustomFieldReason("");
      setDraftTemplate(cloneJsonValue(nextTemplate));
      const nextTokens = collectDesignerSelectionTokens(nextTemplate);
      const nextToken = nextTokens[0] ?? "titleBand";
      const nextSelection = parseDesignerSelectionToken(nextToken) ?? { kind: "titleBand" };
      setSelectedElement(nextSelection);
      setSelectedElementTokens([nextToken]);
    }
  }, [selectedTemplateKey, templates]);

  const clearUndoHistory = () => {
    undoStackRef.current = [];
  };

  const pushUndoSnapshot = (template: DesignerTemplate | null | undefined) => {
    if (!template) return;
    const snapshot = cloneJsonValue(template);
    const nextSerialized = JSON.stringify(snapshot);
    const lastSnapshot = undoStackRef.current[undoStackRef.current.length - 1];
    if (lastSnapshot && JSON.stringify(lastSnapshot) === nextSerialized) return;
    undoStackRef.current = [...undoStackRef.current.slice(-(DESIGNER_UNDO_LIMIT - 1)), snapshot];
  };

  const applyDraftTemplateUpdate = (
    updater: (current: DesignerTemplate) => DesignerTemplate | null,
    options?: { recordHistory?: boolean },
  ) => {
    setDraftTemplate((current) => {
      if (!current) return current;
      const next = updater(current);
      if (!next) return current;
      if (next === current) return current;
      if (options?.recordHistory !== false) {
        undoStackRef.current = [...undoStackRef.current.slice(-(DESIGNER_UNDO_LIMIT - 1)), cloneJsonValue(current)];
      }
      return next;
    });
  };

  useEffect(() => {
    if (!draftTemplate) return;
    const validTokens = new Set(collectDesignerSelectionTokens(draftTemplate));
    const filtered = selectedElementTokens.filter((token) => validTokens.has(token));
    if (filtered.length !== selectedElementTokens.length) {
      const fallbackToken = collectDesignerSelectionTokens(draftTemplate)[0] ?? "titleBand";
      const nextTokens = filtered.length > 0 ? filtered : [fallbackToken];
      setSelectedElementTokens(nextTokens);
      const nextSelection = parseDesignerSelectionToken(nextTokens[nextTokens.length - 1]);
      if (nextSelection) setSelectedElement(nextSelection);
    }
  }, [draftTemplate, selectedElementTokens]);

  const resolveGroupedTokens = (token: string) => {
    const groups = Array.isArray(draftTemplate?.config?.elementGroups) ? draftTemplate?.config?.elementGroups : [];
    const match = groups.find((group: string[]) => group.includes(token));
    return match && match.length > 1 ? match : [token];
  };

  const handleSelectElement = (selection: DesignerSelection, event?: React.MouseEvent<HTMLElement>) => {
    const token = designerSelectionToken(selection);
    const groupedTokens = resolveGroupedTokens(token);
    const additive = Boolean(event?.shiftKey || event?.ctrlKey || event?.metaKey);
    setSelectedElement(selection);
    setSelectedElementTokens((current) => {
      if (!additive) {
        return [...groupedTokens];
      }
      const next = new Set(current);
      const allSelected = groupedTokens.every((groupedToken: string) => next.has(groupedToken));
      if (allSelected) {
        groupedTokens.forEach((groupedToken: string) => next.delete(groupedToken));
      } else {
        groupedTokens.forEach((groupedToken: string) => next.add(groupedToken));
      }
      const values = Array.from(next);
      return values.length > 0 ? values : [token];
    });
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!draftTemplate) return;
      const target = event.target as HTMLElement | null;
      const tagName = String(target?.tagName ?? "").toLowerCase();
      const editable = target?.isContentEditable || ["input", "textarea", "select"].includes(tagName);
      if (editable) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        const previous = undoStackRef.current.pop();
        if (previous) {
          dragState.current = null;
          setDraftTemplate(cloneJsonValue(previous));
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        const tokens = collectDesignerSelectionTokens(draftTemplate);
        setSelectedElementTokens(tokens);
        const last = parseDesignerSelectionToken(tokens[tokens.length - 1] ?? tokens[0] ?? "titleBand");
        if (last) setSelectedElement(last);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [draftTemplate]);

  const groupSelectedElements = () => {
    if (!draftTemplate || selectedElementTokens.length < 2) return;
    const currentGroups = Array.isArray(draftTemplate.config?.elementGroups) ? draftTemplate.config.elementGroups : [];
    const normalized = Array.from(new Set(selectedElementTokens));
    const nextGroups = [
      ...currentGroups.filter((group: string[]) => !group.some((token: string) => normalized.includes(token))),
      normalized,
    ];
    patchConfig({ elementGroups: nextGroups });
    message.success("Elements grouped");
  };

  const ungroupSelectedElements = () => {
    if (!draftTemplate) return;
    const currentGroups = Array.isArray(draftTemplate.config?.elementGroups) ? draftTemplate.config.elementGroups : [];
    const nextGroups = currentGroups.filter((group: string[]) => !group.some((token: string) => selectedElementTokens.includes(token)));
    patchConfig({ elementGroups: nextGroups });
    message.success("Group removed");
  };

  const patchSelection = (selection: DesignerSelection, patch: Record<string, any>) => {
    if (selection.kind === "logo") {
      patchLogo(selection.index, patch);
      return;
    }
    if (selection.kind === "customField") {
      applyDraftTemplateUpdate((current) => {
        const nextFields = Array.isArray(current.config?.customFields) ? [...current.config.customFields] : [];
        nextFields[selection.index] = { ...(nextFields[selection.index] ?? {}), ...patch };
        return {
          ...current,
          config: {
            ...current.config,
            customFields: nextFields,
          },
        };
      });
      return;
    }
    if (selection.kind === "detailRow") {
      applyDraftTemplateUpdate((current) => {
        const currentDetailGrid = current.config?.detailGrid ?? {};
        const currentOverrides = currentDetailGrid.fieldOverrides ?? {};
        return {
          ...current,
          config: {
            ...current.config,
            detailGrid: {
              ...currentDetailGrid,
              fieldOverrides: {
                ...currentOverrides,
                [selection.label]: {
                  ...(currentOverrides[selection.label] ?? {}),
                  ...patch,
                },
              },
            },
          },
        };
      });
      return;
    }
    patchConfigSection(selection.kind, patch);
  };

  const handleBeginDrag = (selection: DesignerSelection, event: React.MouseEvent<HTMLElement>, scale = 1) => {
    if (!draftTemplate) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedElement(selection);
    pushUndoSnapshot(draftTemplate);
    const metrics = getDesignerCanvasMetrics(draftTemplate);
    dragState.current = {
      action: "move",
      selection,
      selections: (selectedElementTokens.includes(designerSelectionToken(selection)) ? selectedElementTokens : [designerSelectionToken(selection)])
        .map((token) => parseDesignerSelectionToken(token))
        .filter(Boolean),
      startX: event.clientX,
      startY: event.clientY,
      startTemplate: cloneJsonValue(draftTemplate),
      metrics,
      scale,
    };
  };

  const handleBeginResize = (selection: DesignerSelection, handle: DesignerResizeHandle, event: React.MouseEvent<HTMLElement>, scale = 1) => {
    if (!draftTemplate) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedElement(selection);
    pushUndoSnapshot(draftTemplate);
    const metrics = getDesignerCanvasMetrics(draftTemplate);
    dragState.current = {
      action: "resize",
      selection,
      selections: [selection],
      handle,
      startX: event.clientX,
      startY: event.clientY,
      startTemplate: cloneJsonValue(draftTemplate),
      metrics,
      scale,
    };
  };

  useEffect(() => {
    const handleMove = (event: MouseEvent) => {
      if (!dragState.current) return;
      const state = dragState.current;
      const scale = Number(state.scale ?? 1) || 1;
      const dx = (event.clientX - state.startX) / scale;
      const dy = (event.clientY - state.startY) / scale;
      const startTemplate = state.startTemplate as DesignerTemplate;
      const metrics = state.metrics as { width: number; height: number };
      const applyPatchToSelection = (baseConfig: any, selection: DesignerSelection, patch: Record<string, any>) => {
        if (selection.kind === "logo") {
          const nextLogos = Array.isArray(baseConfig?.logos) ? cloneJsonValue(baseConfig.logos) : [];
          nextLogos[selection.index] = { ...(nextLogos[selection.index] ?? {}), ...patch };
          return { ...baseConfig, logos: nextLogos };
        }
        if (selection.kind === "customField") {
          const nextFields = Array.isArray(baseConfig?.customFields) ? cloneJsonValue(baseConfig.customFields) : [];
          nextFields[selection.index] = { ...(nextFields[selection.index] ?? {}), ...patch };
          return { ...baseConfig, customFields: nextFields };
        }
        if (selection.kind === "detailRow") {
          const nextDetailGrid = { ...(baseConfig?.detailGrid ?? {}) };
          const nextOverrides = { ...(nextDetailGrid.fieldOverrides ?? {}) };
          nextOverrides[selection.label] = { ...(nextOverrides[selection.label] ?? {}), ...patch };
          nextDetailGrid.fieldOverrides = nextOverrides;
          return { ...baseConfig, detailGrid: nextDetailGrid };
        }
        return {
          ...baseConfig,
          [selection.kind]: {
            ...(baseConfig?.[selection.kind] ?? {}),
            ...patch,
          },
        };
      };
      const applyPatch = (selection: DesignerSelection, patch: Record<string, any>) => {
        applyDraftTemplateUpdate(
          (current) => ({ ...current, config: applyPatchToSelection(startTemplate.config ?? {}, selection, patch) }),
          { recordHistory: false },
        );
      };
      const applyMoveForSelections = (patchFactory: (selection: DesignerSelection) => Record<string, any> | null) => {
        applyDraftTemplateUpdate((current) => {
          let nextConfig = cloneJsonValue(startTemplate.config ?? {});
          const selections = Array.isArray(state.selections) ? state.selections : [state.selection];
          selections.forEach((selection: DesignerSelection) => {
            const patch = patchFactory(selection);
            if (!patch) return;
            nextConfig = applyPatchToSelection(nextConfig, selection, patch);
          });
          return { ...current, config: nextConfig };
        }, { recordHistory: false });
      };

      if (state.action === "resize") {
        const resizeHandle = (state.handle ?? "se") as DesignerResizeHandle;
        const startFrame = getDesignerSelectionFrame(startTemplate, state.selection);
        if (!startFrame) return;
        switch (state.selection.kind) {
          case "customField": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 20, 12);
            applyPatch(state.selection, {
              left: nextFrame.left,
              top: nextFrame.top,
              width: nextFrame.width,
              height: nextFrame.height,
            });
            break;
          }
          case "detailRow": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, startFrame.width, 24);
            applyPatch(state.selection, {
              cardMinHeight: nextFrame.height,
            });
            break;
          }
          case "businessMask": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 40, 28);
            applyPatch(state.selection, {
              top: nextFrame.top,
              right: Math.max(0, metrics.width - nextFrame.left - nextFrame.width),
              width: nextFrame.width,
              height: nextFrame.height,
            });
            break;
          }
          case "businessBlock": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 120, startFrame.height);
            applyPatch(state.selection, {
              top: nextFrame.top,
              right: Math.max(0, metrics.width - nextFrame.left - nextFrame.width),
              width: nextFrame.width,
            });
            break;
          }
          case "metaCard": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 120, startFrame.height);
            applyPatch(state.selection, {
              width: nextFrame.width,
            });
            break;
          }
          case "divider":
          case "titleBand": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 80, startFrame.height);
            applyPatch(state.selection, {
              left: nextFrame.left,
              right: Math.max(0, metrics.width - nextFrame.left - nextFrame.width),
            });
            break;
          }
          case "content": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 160, 120);
            applyPatch(state.selection, {
              left: nextFrame.left,
              top: nextFrame.top,
              right: Math.max(0, metrics.width - nextFrame.left - nextFrame.width),
              bottom: Math.max(0, metrics.height - nextFrame.top - nextFrame.height),
            });
            break;
          }
          case "logo": {
            const nextFrame = getResizedFrame(startFrame, resizeHandle, dx, dy, metrics, 24, 24);
            applyPatch(state.selection, {
              left: nextFrame.left,
              top: nextFrame.top,
              width: nextFrame.width,
              height: nextFrame.height,
            });
            break;
          }
          default:
            break;
        }
        return;
      }

      switch (state.selection.kind) {
        case "businessMask":
        case "businessBlock":
        case "printedAt": {
          applyMoveForSelections((selection) => {
            if (!["businessMask", "businessBlock", "printedAt"].includes(selection.kind)) return null;
            const start = startTemplate.config?.[selection.kind] ?? {};
            return {
              top: Math.max(0, Number(start.top ?? 0) + dy),
              right: Math.max(0, Number(start.right ?? 0) - dx),
            };
          });
          break;
        }
        case "divider":
        case "titleBand": {
          applyMoveForSelections((selection) => {
            if (!["divider", "titleBand"].includes(selection.kind)) return null;
            const start = startTemplate.config?.[selection.kind] ?? {};
            const startLeft = Number(start.left ?? 0);
            const startRight = Number(start.right ?? 0);
            const width = metrics.width - startLeft - startRight;
            const nextLeft = Math.max(0, startLeft + dx);
            const nextRight = Math.max(0, metrics.width - (nextLeft + width));
            return {
              top: Math.max(0, Number(start.top ?? 0) + dy),
              left: nextLeft,
              right: nextRight,
            };
          });
          break;
        }
        case "content": {
          applyMoveForSelections((selection) => {
            if (selection.kind !== "content") return null;
            const start = startTemplate.config?.content ?? {};
            const startLeft = Number(start.left ?? 0);
            const startRight = Number(start.right ?? 0);
            const width = metrics.width - startLeft - startRight;
            const nextLeft = Math.max(0, startLeft + dx);
            const nextRight = Math.max(0, metrics.width - (nextLeft + width));
            return {
              top: Math.max(0, Number(start.top ?? 0) + dy),
              left: nextLeft,
              right: nextRight,
            };
          });
          break;
        }
        case "logo": {
          applyMoveForSelections((selection) => {
            if (selection.kind !== "logo") return null;
            const startLogos = Array.isArray(startTemplate.config?.logos) ? startTemplate.config.logos : [];
            const start = startLogos[selection.index] ?? {};
            return {
              left: Math.max(0, Number(start.left ?? 0) + dx),
              top: Math.max(0, Number(start.top ?? 0) + dy),
            };
          });
          break;
        }
        case "customField": {
          applyMoveForSelections((selection) => {
            if (selection.kind !== "customField") return null;
            const startFields = Array.isArray(startTemplate.config?.customFields) ? startTemplate.config.customFields : [];
            const start = startFields[selection.index] ?? {};
            return {
              left: Math.max(0, Number(start.left ?? 0) + dx),
              top: Math.max(0, Number(start.top ?? 0) + dy),
            };
          });
          break;
        }
        default:
          break;
      }
    };

    const handleUp = () => {
      dragState.current = null;
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, []);

  const runPreview = async (template: DesignerTemplate | null) => {
    if (!template) return;
    const requestId = ++previewSeq.current;
    setPreviewLoading(true);
    try {
      const { data } = await api.post(`/print-designer/templates/${template.templateKey}/preview`, {
        name: template.name,
        active: template.active,
        pageSize: template.pageSize,
        canvasWidth: template.pageSize === "CUSTOM" ? Number(template.canvasWidth ?? 0) || null : null,
        canvasHeight: template.pageSize === "CUSTOM" ? Number(template.canvasHeight ?? 0) || null : null,
        config: template.config,
      });
      if (previewSeq.current === requestId) {
        setPreviewHtml(String(data?.html ?? ""));
      }
    } catch (error: any) {
      if (previewSeq.current === requestId) {
        setPreviewHtml("");
      }
      message.error(getApiErrorMessage(error, "Failed to refresh print preview"));
    } finally {
      if (previewSeq.current === requestId) {
        setPreviewLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!draftTemplate) return;
    const timeoutId = window.setTimeout(() => {
      void runPreview(draftTemplate);
    }, 120);
    return () => window.clearTimeout(timeoutId);
  }, [draftTemplate]);

  const saveTemplate = useMutation({
    mutationFn: async (template: DesignerTemplate) =>
      (
        await api.put(`/print-designer/templates/${template.templateKey}`, {
          name: template.name,
          active: template.active,
          pageSize: template.pageSize,
          canvasWidth: template.pageSize === "CUSTOM" ? Number(template.canvasWidth ?? 0) || null : null,
          canvasHeight: template.pageSize === "CUSTOM" ? Number(template.canvasHeight ?? 0) || null : null,
          config: template.config,
          changeReason: pendingTemplateChangeReasons.length > 0 ? pendingTemplateChangeReasons.join(" | ") : undefined,
        })
      ).data as DesignerTemplate,
    onSuccess: async (saved) => {
      message.success("Print template saved");
      clearUndoHistory();
      setPendingTemplateChangeReasons([]);
      setDeleteCustomFieldTarget(null);
      setDeleteCustomFieldReason("");
      setDraftTemplate(cloneJsonValue(saved));
      await qc.invalidateQueries({ queryKey: ["print-designer-templates"] });
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to save print template"));
    },
  });

  const normalizeImportedTemplate = (raw: any, baseTemplate: DesignerTemplate) => {
    const imported = raw?.template ? raw.template : raw;
    if (!imported || typeof imported !== "object") {
      throw new Error("Invalid layout file");
    }
    return {
      ...cloneJsonValue(baseTemplate),
      ...cloneJsonValue(imported),
      templateKey: baseTemplate.templateKey,
      entityTypes: [...baseTemplate.entityTypes],
      availableDetailLabels: [...baseTemplate.availableDetailLabels],
    } as DesignerTemplate;
  };

  const exportCurrentLayout = () => {
    if (!draftTemplate) return;
    downloadJsonFile(`${draftTemplate.templateKey}-layout.json`, {
      kind: "print-designer-template",
      exportedAt: new Date().toISOString(),
      template: draftTemplate,
    });
    message.success("Layout backup downloaded");
  };

  const exportAllLayouts = () => {
    if (!templates?.length) return;
    downloadJsonFile("print-designer-backup-all.json", {
      kind: "print-designer-backup",
      exportedAt: new Date().toISOString(),
      templates,
    });
    message.success("All layout backups downloaded");
  };

  const handleImportLayout = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !draftTemplate) return;
    try {
      const parsed = JSON.parse(await readFileAsText(file));
      const nextTemplate = normalizeImportedTemplate(parsed, draftTemplate);
      const saved = await saveTemplate.mutateAsync(nextTemplate);
      clearUndoHistory();
      setPendingTemplateChangeReasons([]);
      setDraftTemplate(cloneJsonValue(saved));
      message.success("Layout restored");
    } catch (error: any) {
      message.error(getApiErrorMessage(error, "Failed to import layout"));
    }
  };

  const handleRestoreAllLayouts = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !templates?.length) return;
    try {
      const parsed = JSON.parse(await readFileAsText(file));
      const importedTemplates = Array.isArray(parsed?.templates) ? parsed.templates : Array.isArray(parsed) ? parsed : [];
      if (importedTemplates.length === 0) {
        throw new Error("No templates found in backup");
      }
      const templateMap = new Map(importedTemplates.map((template: any) => [String(template?.templateKey ?? ""), template]));
      const matchedTemplates = templates
        .filter((template) => templateMap.has(template.templateKey))
        .map((template) => normalizeImportedTemplate(templateMap.get(template.templateKey), template));
      if (matchedTemplates.length === 0) {
        throw new Error("No matching templates found in backup");
      }
      await Promise.all(
        matchedTemplates.map((template) =>
          api.put(`/print-designer/templates/${template.templateKey}`, {
            name: template.name,
            active: template.active,
            pageSize: template.pageSize,
            canvasWidth: template.pageSize === "CUSTOM" ? Number(template.canvasWidth ?? 0) || null : null,
            canvasHeight: template.pageSize === "CUSTOM" ? Number(template.canvasHeight ?? 0) || null : null,
            config: template.config,
          }),
        ),
      );
      await qc.invalidateQueries({ queryKey: ["print-designer-templates"] });
      const refreshed = (await api.get("/print-designer/templates")).data as DesignerTemplate[];
      const nextCurrent = refreshed.find((template) => template.templateKey === selectedTemplateKey);
      if (nextCurrent) {
        clearUndoHistory();
        setPendingTemplateChangeReasons([]);
        setDraftTemplate(cloneJsonValue(nextCurrent));
      }
      message.success("All matching layouts restored");
    } catch (error: any) {
      message.error(getApiErrorMessage(error, "Failed to restore all layouts"));
    }
  };

  const patchDraft = (patch: Partial<DesignerTemplate>) => {
    applyDraftTemplateUpdate((current) => ({ ...current, ...patch }));
  };

  const patchConfig = (patch: Record<string, any>) => {
    applyDraftTemplateUpdate((current) => ({ ...current, config: { ...current.config, ...patch } }));
  };

  const patchConfigSection = (section: string, patch: Record<string, any>) => {
    applyDraftTemplateUpdate((current) => ({
      ...current,
      config: {
        ...current.config,
        [section]: {
          ...(current.config?.[section] ?? {}),
          ...patch,
        },
      },
    }));
  };

  const patchLogo = (index: number, patch: Record<string, any>) => {
    applyDraftTemplateUpdate((current) => {
      const nextLogos = Array.isArray(current.config?.logos) ? [...current.config.logos] : [];
      nextLogos[index] = { ...(nextLogos[index] ?? {}), ...patch };
      return {
        ...current,
        config: {
          ...current.config,
          logos: nextLogos,
        },
      };
    });
  };

  const removeLogo = (index: number) => {
    applyDraftTemplateUpdate((current) => {
      const nextLogos = (Array.isArray(current.config?.logos) ? current.config.logos : []).filter((_: any, logoIndex: number) => logoIndex !== index);
      return { ...current, config: { ...current.config, logos: nextLogos } };
    });
  };

  const addLogo = () => {
    applyDraftTemplateUpdate((current) => {
      const nextLogos = [...(Array.isArray(current.config?.logos) ? current.config.logos : []), { id: `logo-${Date.now()}`, label: "IMAGE", url: "", left: 40, top: 40, width: 120, height: 60, opacity: 1, fit: "contain" }];
      return { ...current, config: { ...current.config, logos: nextLogos } };
    });
  };

  const addImageElementFromDataUrl = (dataUrl: string, fileName?: string) => {
    applyDraftTemplateUpdate((current) => {
      const nextLogos = [
        ...(Array.isArray(current.config?.logos) ? current.config.logos : []),
        {
          id: `logo-${Date.now()}`,
          label: String(fileName ?? "IMAGE").replace(/\.[a-z0-9]+$/i, "").toUpperCase() || "IMAGE",
          url: dataUrl,
          left: 40,
          top: 40,
          width: 140,
          height: 80,
          opacity: 1,
          fit: "contain",
        },
      ];
      return { ...current, config: { ...current.config, logos: nextLogos } };
    });
  };

  const addCustomField = () => {
    applyDraftTemplateUpdate((current) => {
      const nextFields = [
        ...(Array.isArray(current.config?.customFields) ? current.config.customFields : []),
        {
          id: `field-${Date.now()}`,
          label: "NEW FIELD",
          binding: "",
          text: "NEW TEXT",
          left: 60,
          top: 60,
          width: 160,
          height: 24,
          fontSize: 12,
          color: "#111111",
          align: "left",
          bold: true,
          uppercase: true,
          letterSpacing: 0,
          lineHeight: 1.12,
          paddingX: 0,
          paddingY: 0,
          backgroundColor: "",
          backgroundOpacity: 0,
          underline: false,
          underlineColor: "#111111",
          underlineWidth: 1,
          underlineOffset: 22,
          visible: true,
        },
      ];
      return { ...current, config: { ...current.config, customFields: nextFields } };
    });
  };

  const removeCustomField = (index: number) => {
    setDeleteCustomFieldTarget({
      index,
      label: String(designerCustomFields[index]?.label ?? `FIELD ${index + 1}`).toUpperCase(),
    });
    setDeleteCustomFieldReason("");
  };

  const confirmRemoveCustomField = () => {
    if (!deleteCustomFieldTarget) return;
    const reason = deleteCustomFieldReason.trim().toUpperCase();
    if (reason.length < 5) {
      message.error("DELETE REASON MUST BE AT LEAST 5 CHARACTERS");
      return;
    }
    const removedLabel = deleteCustomFieldTarget.label;
    applyDraftTemplateUpdate((current) => {
      const nextFields = (Array.isArray(current.config?.customFields) ? current.config.customFields : []).filter((_: any, fieldIndex: number) => fieldIndex !== deleteCustomFieldTarget.index);
      return { ...current, config: { ...current.config, customFields: nextFields } };
    });
    setPendingTemplateChangeReasons((current) => [...current, `DELETE BOX ${removedLabel}: ${reason}`]);
    setDeleteCustomFieldTarget(null);
    setDeleteCustomFieldReason("");
    message.success("BOX REMOVED. SAVE LAYOUT TO APPLY.");
  };

  const resetTemplate = () => {
    const fresh = templates?.find((template) => template.templateKey === selectedTemplateKey);
    if (fresh) {
      clearUndoHistory();
      setPendingTemplateChangeReasons([]);
      setDraftTemplate(cloneJsonValue(fresh));
      message.info("Designer reset to saved layout");
    }
  };

  const updateVisibleDetailLabels = (visibleLabels: string[]) => {
    if (!draftTemplate) return;
    const hiddenLabels = (draftTemplate.availableDetailLabels ?? []).filter((label) => !visibleLabels.includes(label));
    patchConfigSection("detailGrid", { hiddenLabels });
  };

  const currentVisibleDetailLabels = (draftTemplate?.availableDetailLabels ?? []).filter(
    (label) => !(draftTemplate?.config?.detailGrid?.hiddenLabels ?? []).includes(label),
  );
  const designerBindingOptions = useMemo(() => getDesignerBindingOptions(draftTemplate), [draftTemplate]);

  if (isLoading || !draftTemplate) {
    return (
      <Card title="Print Designer">
        <Text>Loading print templates...</Text>
      </Card>
    );
  }

  const logos = Array.isArray(draftTemplate.config?.logos) ? draftTemplate.config.logos : [];
  const designerCustomFields = Array.isArray(draftTemplate.config?.customFields) ? draftTemplate.config.customFields : [];
  const selectedTitle = selectedElementTokens.length > 1 ? `Selected Elements: ${selectedElementTokens.length}` : `Selected Element: ${designerSelectionLabel(selectedElement)}`;
  const selectedConfig =
    selectedElement.kind === "logo"
      ? logos[selectedElement.index] ?? {}
      : selectedElement.kind === "customField"
        ? designerCustomFields[selectedElement.index] ?? {}
      : selectedElement.kind === "detailRow"
        ? draftTemplate.config?.detailGrid?.fieldOverrides?.[selectedElement.label] ?? {}
        : draftTemplate.config?.[selectedElement.kind] ?? {};
  const selectedCanMove = selectedElement.kind === "logo" || selectedElement.kind === "customField" || selectedElement.kind === "businessMask" || selectedElement.kind === "businessBlock" || selectedElement.kind === "printedAt" || selectedElement.kind === "divider" || selectedElement.kind === "titleBand" || selectedElement.kind === "content";
  const selectedUsesRight = selectedElement.kind === "businessMask" || selectedElement.kind === "businessBlock" || selectedElement.kind === "printedAt";
  const selectedSupportsWidth = selectedElement.kind === "logo" || selectedElement.kind === "customField" || selectedElement.kind === "businessMask" || selectedElement.kind === "businessBlock" || selectedElement.kind === "metaCard" || selectedElement.kind === "divider" || selectedElement.kind === "titleBand" || selectedElement.kind === "content";
  const selectedSupportsHeight = selectedElement.kind === "logo" || selectedElement.kind === "customField" || selectedElement.kind === "businessMask" || selectedElement.kind === "content";
  const selectedSupportsFontSize = selectedElement.kind === "customField" || selectedElement.kind === "titleBand" || selectedElement.kind === "printedAt" || selectedElement.kind === "systemUser";
  const selectedSupportsOpacity = selectedElement.kind === "logo" || selectedElement.kind === "businessMask" || selectedElement.kind === "customField";
  const selectedSupportsColor = selectedElement.kind === "customField" || selectedElement.kind === "titleBand" || selectedElement.kind === "printedAt" || selectedElement.kind === "businessMask" || selectedElement.kind === "businessBlock" || selectedElement.kind === "divider" || selectedElement.kind === "systemUser";
  const groupedSelections = Array.isArray(draftTemplate.config?.elementGroups) ? draftTemplate.config.elementGroups : [];
  const hasGroupedSelection = groupedSelections.some((group: string[]) => group.some((token: string) => selectedElementTokens.includes(token)));

  return (
    <Space direction="vertical" style={{ width: "100%" }} size={16}>
      <Card
        title="Print Designer"
        extra={
          <Space wrap>
            <Select
              value={selectedTemplateKey}
              onChange={setSelectedTemplateKey}
              style={{ width: 260 }}
              options={(templates ?? []).map((template) => ({
                value: template.templateKey,
                label: template.name,
              }))}
            />
            <Button onClick={resetTemplate}>Reset</Button>
            <Button onClick={exportCurrentLayout}>Export Layout</Button>
            <Button onClick={() => importLayoutInputRef.current?.click()}>Import Layout</Button>
            <Button onClick={exportAllLayouts}>Backup All</Button>
            <Button onClick={() => restoreAllInputRef.current?.click()}>Restore All</Button>
            <Button onClick={() => void runPreview(draftTemplate)} loading={previewLoading}>Refresh Preview</Button>
            <Button type="primary" onClick={() => saveTemplate.mutate(draftTemplate)} loading={saveTemplate.isPending}>Save Layout</Button>
          </Space>
        }
      >
        <input ref={importLayoutInputRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={handleImportLayout} />
        <input ref={restoreAllInputRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={handleRestoreAllLayouts} />
        <Alert
          type="info"
          showIcon
          message="Permanent print logic"
          description="This designer controls the live receipt, invoice, and legal sale documents. Assign the PRINT DESIGNER menu to a dedicated user from User Control Suite if you want one person managing layouts only."
        />
        <Divider />
        <Row gutter={[16, 16]}>
          <Col xs={24} xl={11}>
            <Space direction="vertical" style={{ width: "100%" }} size={16}>
              <Card size="small" title="Template Details">
                <Row gutter={12}>
                  <Col xs={24} md={12}>
                    <Text strong style={{ display: "block", marginBottom: 6 }}>Template Name</Text>
                    <Input value={draftTemplate.name} onChange={(e) => patchDraft({ name: e.target.value })} />
                  </Col>
                  <Col xs={24} md={12}>
                    <Text strong style={{ display: "block", marginBottom: 6 }}>Used For</Text>
                    <div>{draftTemplate.entityTypes.map((value) => <Tag key={value}>{value.toUpperCase()}</Tag>)}</div>
                  </Col>
                </Row>
                <Divider />
                <Checkbox checked={draftTemplate.active} onChange={(e) => patchDraft({ active: e.target.checked })}>Template Active</Checkbox>
              </Card>
              <Alert
                type="success"
                showIcon
                message="Live editor enabled"
                description="Use the Visual Editor on the right. Click any highlighted element, drag it directly, and resize it from the blue handles. Shift+Click adds to selection, Ctrl+A selects all, and Group / Remove Group control linked movement."
              />
              <Tabs
                items={[
                  {
                    key: "page",
                    label: "Page",
                    children: (
                      <Space direction="vertical" style={{ width: "100%" }} size={16}>
                        <Card size="small" title="Page Format">
                          <Row gutter={12}>
                            <Col xs={24} md={8}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Page Size</Text>
                              <Select value={draftTemplate.pageSize} onChange={(value) => patchDraft({ pageSize: value as any })} style={{ width: "100%" }} options={[{ value: "A4" }, { value: "A5" }, { value: "Letter" }, { value: "CUSTOM" }]} />
                            </Col>
                            <Col xs={24} md={8}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Orientation</Text>
                              <Select
                                value={draftTemplate.config?.pageOrientation ?? "portrait"}
                                onChange={(value) => patchConfig({ pageOrientation: value })}
                                style={{ width: "100%" }}
                                options={[{ value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }]}
                              />
                            </Col>
                            {draftTemplate.pageSize === "CUSTOM" && (
                              <>
                                <Col xs={24} md={8}>
                                  <Text strong style={{ display: "block", marginBottom: 6 }}>Custom Width (px)</Text>
                                  <InputNumber min={300} style={{ width: "100%" }} value={Number(draftTemplate.canvasWidth ?? 794)} onChange={(value) => patchDraft({ canvasWidth: Number(value ?? 794) })} />
                                </Col>
                                <Col xs={24} md={8}>
                                  <Text strong style={{ display: "block", marginBottom: 6 }}>Custom Height (px)</Text>
                                  <InputNumber min={300} style={{ width: "100%" }} value={Number(draftTemplate.canvasHeight ?? 1123)} onChange={(value) => patchDraft({ canvasHeight: Number(value ?? 1123) })} />
                                </Col>
                              </>
                            )}
                          </Row>
                          <Divider />
                          <Row gutter={12}>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Background Image</Text>
                              <Input
                                type="file"
                                accept="image/*"
                                onChange={async (event) => {
                                  const file = event.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const dataUrl = await readFileAsDataUrl(file);
                                    patchConfig({ backgroundImageUrl: dataUrl });
                                  } catch (error: any) {
                                    message.error(getApiErrorMessage(error, "Failed to read file"));
                                  }
                                  event.target.value = "";
                                }}
                              />
                            </Col>
                            <Col xs={24} md={6}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Background Fit</Text>
                              <Select
                                value={draftTemplate.config?.backgroundMode ?? "stretch"}
                                onChange={(value) => patchConfig({ backgroundMode: value })}
                                style={{ width: "100%" }}
                                options={[{ value: "stretch", label: "Stretch" }, { value: "contain", label: "Contain" }, { value: "cover", label: "Cover" }]}
                              />
                            </Col>
                            <Col xs={24} md={6} style={{ display: "flex", alignItems: "end" }}>
                              <Button onClick={() => patchConfig({ backgroundImageUrl: "" })}>Remove Background Image</Button>
                            </Col>
                          </Row>
                          <Divider />
                          <Row gutter={12}>
                            <Col xs={24} md={6}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Content Top</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.top ?? 286)} onChange={(value) => patchConfigSection("content", { top: Number(value ?? 286) })} />
                            </Col>
                            <Col xs={24} md={6}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Content Left</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.left ?? 40)} onChange={(value) => patchConfigSection("content", { left: Number(value ?? 40) })} />
                            </Col>
                            <Col xs={24} md={6}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Content Right</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.right ?? 40)} onChange={(value) => patchConfigSection("content", { right: Number(value ?? 40) })} />
                            </Col>
                            <Col xs={24} md={6}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Content Bottom</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.bottom ?? 58)} onChange={(value) => patchConfigSection("content", { bottom: Number(value ?? 58) })} />
                            </Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Section Gap</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.gap ?? 18)} onChange={(value) => patchConfigSection("content", { gap: Number(value ?? 18) })} />
                            </Col>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Top Row Gap</Text>
                              <InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.content?.topGap ?? 22)} onChange={(value) => patchConfigSection("content", { topGap: Number(value ?? 22) })} />
                            </Col>
                          </Row>
                        </Card>
                        <Card
                          size="small"
                          title="Image Elements"
                          extra={
                            <Space wrap>
                              <input
                                ref={imageUploadInputRef}
                                type="file"
                                accept="image/*"
                                style={{ display: "none" }}
                                onChange={async (event) => {
                                  const file = event.target.files?.[0];
                                  if (!file) return;
                                  try {
                                    const dataUrl = await readFileAsDataUrl(file);
                                    addImageElementFromDataUrl(dataUrl, file.name);
                                  } catch (error: any) {
                                    message.error(getApiErrorMessage(error, "Failed to read file"));
                                  }
                                  event.target.value = "";
                                }}
                              />
                              <Button onClick={() => imageUploadInputRef.current?.click()}>Upload PNG / JPG</Button>
                              <Button onClick={addLogo}>+ Add Empty Element</Button>
                            </Space>
                          }
                        >
                          <Space direction="vertical" style={{ width: "100%" }} size={12}>
                            {logos.length === 0 && <Text type="secondary">No movable image elements added yet. Upload any PNG, JPG, logo, or icon here and drag it anywhere on the page.</Text>}
                            {logos.map((logo: any, index: number) => (
                              <Card
                                key={logo.id ?? index}
                                size="small"
                                title={`Image Element ${index + 1}`}
                                extra={<Button size="small" danger onClick={() => removeLogo(index)}>Remove</Button>}
                              >
                                <Row gutter={12}>
                                  <Col xs={24} md={8}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Element Name</Text>
                                    <Input value={logo.label ?? ""} onChange={(e) => patchLogo(index, { label: e.target.value })} />
                                  </Col>
                                  <Col xs={24} md={8}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Image File</Text>
                                    <Input
                                      type="file"
                                      accept="image/*"
                                      onChange={async (event) => {
                                        const file = event.target.files?.[0];
                                        if (!file) return;
                                        try {
                                          const dataUrl = await readFileAsDataUrl(file);
                                          patchLogo(index, { url: dataUrl });
                                        } catch (error: any) {
                                          message.error(getApiErrorMessage(error, "Failed to read file"));
                                        }
                                        event.target.value = "";
                                      }}
                                    />
                                  </Col>
                                  <Col xs={24} md={8}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Fit</Text>
                                    <Select value={logo.fit ?? "contain"} onChange={(value) => patchLogo(index, { fit: value })} style={{ width: "100%" }} options={[{ value: "contain" }, { value: "cover" }, { value: "fill" }]} />
                                  </Col>
                                </Row>
                                <Row gutter={12} style={{ marginTop: 12 }}>
                                  <Col xs={24} md={6}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Left</Text>
                                    <InputNumber min={0} style={{ width: "100%" }} value={Number(logo.left ?? 0)} onChange={(value) => patchLogo(index, { left: Number(value ?? 0) })} />
                                  </Col>
                                  <Col xs={24} md={6}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Top</Text>
                                    <InputNumber min={0} style={{ width: "100%" }} value={Number(logo.top ?? 0)} onChange={(value) => patchLogo(index, { top: Number(value ?? 0) })} />
                                  </Col>
                                  <Col xs={24} md={6}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Width</Text>
                                    <InputNumber min={1} style={{ width: "100%" }} value={Number(logo.width ?? 120)} onChange={(value) => patchLogo(index, { width: Number(value ?? 120) })} />
                                  </Col>
                                  <Col xs={24} md={6}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Height</Text>
                                    <InputNumber min={1} style={{ width: "100%" }} value={Number(logo.height ?? 60)} onChange={(value) => patchLogo(index, { height: Number(value ?? 60) })} />
                                  </Col>
                                </Row>
                                <Row gutter={12} style={{ marginTop: 12 }}>
                                  <Col xs={24} md={6}>
                                    <Text strong style={{ display: "block", marginBottom: 6 }}>Opacity</Text>
                                    <InputNumber min={0} max={1} step={0.1} style={{ width: "100%" }} value={Number(logo.opacity ?? 1)} onChange={(value) => patchLogo(index, { opacity: Number(value ?? 1) })} />
                                  </Col>
                                </Row>
                              </Card>
                            ))}
                          </Space>
                        </Card>
                      </Space>
                    ),
                  },
                  {
                    key: "header",
                    label: "Header",
                    children: (
                      <Space direction="vertical" style={{ width: "100%" }} size={16}>
                        <Card size="small" title="Business Block">
                          <Row gutter={12}>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.businessBlock?.visible)} onChange={(e) => patchConfigSection("businessBlock", { visible: e.target.checked })}>Show Business Block</Checkbox></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Top</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessBlock?.top ?? 78)} onChange={(value) => patchConfigSection("businessBlock", { top: Number(value ?? 78) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Right</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessBlock?.right ?? 40)} onChange={(value) => patchConfigSection("businessBlock", { right: Number(value ?? 40) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Width</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessBlock?.width ?? 272)} onChange={(value) => patchConfigSection("businessBlock", { width: Number(value ?? 272) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Align</Text><Select value={draftTemplate.config?.businessBlock?.align ?? "right"} onChange={(value) => patchConfigSection("businessBlock", { align: value })} style={{ width: "100%" }} options={[{ value: "left" }, { value: "center" }, { value: "right" }]} /></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Name Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessBlock?.nameSize ?? 17)} onChange={(value) => patchConfigSection("businessBlock", { nameSize: Number(value ?? 17) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Line Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessBlock?.lineSize ?? 10.6)} onChange={(value) => patchConfigSection("businessBlock", { lineSize: Number(value ?? 10.6) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Name Color</Text><Input type="color" value={draftTemplate.config?.businessBlock?.nameColor ?? "#c81d25"} onChange={(e) => patchConfigSection("businessBlock", { nameColor: e.target.value })} /></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24}><Text strong style={{ display: "block", marginBottom: 6 }}>Business Name Text</Text><Input value={draftTemplate.config?.businessBlock?.nameText ?? ""} onChange={(e) => patchConfigSection("businessBlock", { nameText: e.target.value.toUpperCase() })} placeholder="Leave blank to use global business name" /></Col>
                            <Col xs={24}><Text strong style={{ display: "block", marginBottom: 6 }}>Address Text</Text><Input value={draftTemplate.config?.businessBlock?.addressText ?? ""} onChange={(e) => patchConfigSection("businessBlock", { addressText: e.target.value.toUpperCase() })} placeholder="Leave blank to use global address" /></Col>
                            <Col xs={24} md={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Phone Text</Text><Input value={draftTemplate.config?.businessBlock?.phoneText ?? ""} onChange={(e) => patchConfigSection("businessBlock", { phoneText: e.target.value.toUpperCase() })} placeholder="Leave blank to use global phone" /></Col>
                            <Col xs={24} md={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Email Text</Text><Input value={draftTemplate.config?.businessBlock?.emailText ?? ""} onChange={(e) => patchConfigSection("businessBlock", { emailText: e.target.value.toUpperCase() })} placeholder="Leave blank to use global email" /></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.businessBlock?.showName)} onChange={(e) => patchConfigSection("businessBlock", { showName: e.target.checked })}>Business Name</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.businessBlock?.showAddress)} onChange={(e) => patchConfigSection("businessBlock", { showAddress: e.target.checked })}>Address</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.businessBlock?.showPhone)} onChange={(e) => patchConfigSection("businessBlock", { showPhone: e.target.checked })}>Phone</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.businessBlock?.showEmail)} onChange={(e) => patchConfigSection("businessBlock", { showEmail: e.target.checked })}>Email</Checkbox></Col>
                          </Row>
                        </Card>
                        <Card size="small" title="Mask, Divider, Printed Time and Title Band">
                          <Row gutter={[12, 12]}>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Business Mask</Text>
                              <Checkbox checked={Boolean(draftTemplate.config?.businessMask?.visible)} onChange={(e) => patchConfigSection("businessMask", { visible: e.target.checked })}>Show Mask</Checkbox>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Mask Top</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessMask?.top ?? 68)} onChange={(value) => patchConfigSection("businessMask", { top: Number(value ?? 68) })} /></Col>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Mask Right</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessMask?.right ?? 22)} onChange={(value) => patchConfigSection("businessMask", { right: Number(value ?? 22) })} /></Col>
                              </Row>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Mask Width</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessMask?.width ?? 304)} onChange={(value) => patchConfigSection("businessMask", { width: Number(value ?? 304) })} /></Col>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Mask Height</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessMask?.height ?? 112)} onChange={(value) => patchConfigSection("businessMask", { height: Number(value ?? 112) })} /></Col>
                              </Row>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Mask Opacity</Text><InputNumber min={0} max={1} step={0.1} style={{ width: "100%" }} value={Number(draftTemplate.config?.businessMask?.opacity ?? 0.97)} onChange={(value) => patchConfigSection("businessMask", { opacity: Number(value ?? 0.97) })} /></Col>
                                <Col span={12}><Input type="color" value={draftTemplate.config?.businessMask?.color ?? "#ffffff"} onChange={(e) => patchConfigSection("businessMask", { color: e.target.value })} /></Col>
                              </Row>
                            </Col>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Divider and Time</Text>
                              <Checkbox checked={Boolean(draftTemplate.config?.divider?.visible)} onChange={(e) => patchConfigSection("divider", { visible: e.target.checked })}>Show Divider</Checkbox>
                              <Checkbox style={{ display: "block", marginTop: 8 }} checked={Boolean(draftTemplate.config?.printedAt?.visible)} onChange={(e) => patchConfigSection("printedAt", { visible: e.target.checked })}>Show Printed Time</Checkbox>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Divider Top</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.divider?.top ?? 181)} onChange={(value) => patchConfigSection("divider", { top: Number(value ?? 181) })} /></Col>
                                <Col span={12}><Input type="color" value={draftTemplate.config?.divider?.color ?? "#1f2937"} onChange={(e) => patchConfigSection("divider", { color: e.target.value })} /></Col>
                              </Row>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Time Top</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.printedAt?.top ?? 192)} onChange={(value) => patchConfigSection("printedAt", { top: Number(value ?? 192) })} /></Col>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Time Right</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.printedAt?.right ?? 42)} onChange={(value) => patchConfigSection("printedAt", { right: Number(value ?? 42) })} /></Col>
                              </Row>
                              <Row gutter={12} style={{ marginTop: 12 }}>
                                <Col span={12}><Text strong style={{ display: "block", marginBottom: 6 }}>Time Font Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.printedAt?.fontSize ?? 10.8)} onChange={(value) => patchConfigSection("printedAt", { fontSize: Number(value ?? 10.8) })} /></Col>
                                <Col span={12}><Input type="color" value={draftTemplate.config?.printedAt?.color ?? "#111827"} onChange={(e) => patchConfigSection("printedAt", { color: e.target.value })} /></Col>
                              </Row>
                            </Col>
                          </Row>
                          <Divider />
                          <Text strong style={{ display: "block", marginBottom: 6 }}>Title Band</Text>
                          <Checkbox checked={Boolean(draftTemplate.config?.titleBand?.visible)} onChange={(e) => patchConfigSection("titleBand", { visible: e.target.checked })}>Show Title Band</Checkbox>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Top</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.top ?? 224)} onChange={(value) => patchConfigSection("titleBand", { top: Number(value ?? 224) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Left</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.left ?? 40)} onChange={(value) => patchConfigSection("titleBand", { left: Number(value ?? 40) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Right</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.right ?? 40)} onChange={(value) => patchConfigSection("titleBand", { right: Number(value ?? 40) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Font Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.fontSize ?? 17.5)} onChange={(value) => patchConfigSection("titleBand", { fontSize: Number(value ?? 17.5) })} /></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Padding</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.paddingY ?? 4)} onChange={(value) => patchConfigSection("titleBand", { paddingY: Number(value ?? 4) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Band Radius</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.titleBand?.radius ?? 0)} onChange={(value) => patchConfigSection("titleBand", { radius: Number(value ?? 0) })} /></Col>
                            <Col xs={24} md={6}><Input type="color" value={draftTemplate.config?.titleBand?.backgroundColor ?? "#d1d5db"} onChange={(e) => patchConfigSection("titleBand", { backgroundColor: e.target.value })} /></Col>
                            <Col xs={24} md={6}><Input type="color" value={draftTemplate.config?.titleBand?.textColor ?? "#111827"} onChange={(e) => patchConfigSection("titleBand", { textColor: e.target.value })} /></Col>
                          </Row>
                        </Card>
                      </Space>
                    ),
                  },
                  {
                    key: "data",
                    label: "Data",
                    children: (
                      <Space direction="vertical" style={{ width: "100%" }} size={16}>
                        <Card
                          size="small"
                          title="Custom Text / Data Boxes"
                          extra={<Button onClick={addCustomField}>Add Box</Button>}
                        >
                          <Space direction="vertical" style={{ width: "100%" }} size={12}>
                            <Text type="secondary">
                              Add movable boxes for any print template. Select a box in the live preview to drag, stretch from any side, style the text, and bind it to department data from the dropdown.
                            </Text>
                            {(designerCustomFields.length === 0 ? [] : designerCustomFields).map((field: any, index: number) => (
                              <Card
                                key={field.id ?? index}
                                size="small"
                                title={`${index + 1}. ${String(field.label ?? "FIELD").toUpperCase()}`}
                                extra={
                                  <Space>
                                    <Button size="small" onClick={() => handleSelectElement({ kind: "customField", index })}>Select</Button>
                                    <Button size="small" danger onClick={() => removeCustomField(index)}>Delete</Button>
                                  </Space>
                                }
                              >
                                <Text type="secondary">{String(field.binding ?? "").trim() || "STATIC TEXT FIELD"}</Text>
                              </Card>
                            ))}
                          </Space>
                        </Card>
                        <Card size="small" title="Core Customer Fields">
                          <Row gutter={[12, 12]}>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showName)} onChange={(e) => patchConfigSection("coreFields", { showName: e.target.checked })}>Show Name</Checkbox></Col>
                            <Col xs={24} md={12}>
                              <Text strong style={{ display: "block", marginBottom: 6 }}>Name Format</Text>
                              <Select
                                value={draftTemplate.config?.coreFields?.nameFormat ?? "PLAIN"}
                                onChange={(value) => patchConfigSection("coreFields", { nameFormat: value })}
                                style={{ width: "100%" }}
                                options={[
                                  { value: "PLAIN", label: "Plain Name" },
                                  { value: "WITH_RELATION", label: "Name + S/O / D/O / W/O" },
                                ]}
                              />
                            </Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showRelationType)} onChange={(e) => patchConfigSection("coreFields", { showRelationType: e.target.checked })}>Show Relation (S/O / D/O / W/O)</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showRelationName)} onChange={(e) => patchConfigSection("coreFields", { showRelationName: e.target.checked })}>Show Father / Husband Name</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showContact)} onChange={(e) => patchConfigSection("coreFields", { showContact: e.target.checked })}>Show Contact Number</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showCnic)} onChange={(e) => patchConfigSection("coreFields", { showCnic: e.target.checked })}>Show CNIC / NTN</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.coreFields?.showDescription)} onChange={(e) => patchConfigSection("coreFields", { showDescription: e.target.checked })}>Show Description</Checkbox></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Label Width</Text><InputNumber min={40} style={{ width: "100%" }} value={Number(draftTemplate.config?.coreFields?.labelWidth ?? 92)} onChange={(value) => patchConfigSection("coreFields", { labelWidth: Number(value ?? 92) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.coreFields?.labelSize ?? 12)} onChange={(value) => patchConfigSection("coreFields", { labelSize: Number(value ?? 12) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.coreFields?.valueSize ?? 13.2)} onChange={(value) => patchConfigSection("coreFields", { valueSize: Number(value ?? 13.2) })} /></Col>
                          </Row>
                        </Card>
                        <Card size="small" title="Meta Box">
                          <Row gutter={[12, 12]}>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.metaCard?.visible)} onChange={(e) => patchConfigSection("metaCard", { visible: e.target.checked })}>Show Meta Box</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.metaCard?.showDocNo)} onChange={(e) => patchConfigSection("metaCard", { showDocNo: e.target.checked })}>Show Document Number</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.metaCard?.showDate)} onChange={(e) => patchConfigSection("metaCard", { showDate: e.target.checked })}>Show Date</Checkbox></Col>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.metaCard?.showAmount)} onChange={(e) => patchConfigSection("metaCard", { showAmount: e.target.checked })}>Show Amount</Checkbox></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Width</Text><InputNumber min={80} style={{ width: "100%" }} value={Number(draftTemplate.config?.metaCard?.width ?? 236)} onChange={(value) => patchConfigSection("metaCard", { width: Number(value ?? 236) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.metaCard?.labelSize ?? 11.2)} onChange={(value) => patchConfigSection("metaCard", { labelSize: Number(value ?? 11.2) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.metaCard?.valueSize ?? 13)} onChange={(value) => patchConfigSection("metaCard", { valueSize: Number(value ?? 13) })} /></Col>
                            <Col xs={24} md={6}><Text strong style={{ display: "block", marginBottom: 6 }}>Money Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.metaCard?.moneySize ?? 15)} onChange={(value) => patchConfigSection("metaCard", { moneySize: Number(value ?? 15) })} /></Col>
                          </Row>
                        </Card>
                        <Card size="small" title="Detail Grid and Optional Fields">
                          <Row gutter={[12, 12]}>
                            <Col xs={24}><Checkbox checked={Boolean(draftTemplate.config?.detailGrid?.visible)} onChange={(e) => patchConfigSection("detailGrid", { visible: e.target.checked })}>Show Detail Grid</Checkbox></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Columns</Text><InputNumber min={1} max={3} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.columns ?? 2)} onChange={(value) => patchConfigSection("detailGrid", { columns: Number(value ?? 2) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.labelSize ?? 10.3)} onChange={(value) => patchConfigSection("detailGrid", { labelSize: Number(value ?? 10.3) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.valueSize ?? 13)} onChange={(value) => patchConfigSection("detailGrid", { valueSize: Number(value ?? 13) })} /></Col>
                          </Row>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Card Height</Text><InputNumber min={24} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.cardMinHeight ?? 58)} onChange={(value) => patchConfigSection("detailGrid", { cardMinHeight: Number(value ?? 58) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Card Padding X</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.cardPaddingX ?? 12)} onChange={(value) => patchConfigSection("detailGrid", { cardPaddingX: Number(value ?? 12) })} /></Col>
                            <Col xs={24} md={8}><Text strong style={{ display: "block", marginBottom: 6 }}>Card Padding Y</Text><InputNumber min={0} style={{ width: "100%" }} value={Number(draftTemplate.config?.detailGrid?.cardPaddingY ?? 10)} onChange={(value) => patchConfigSection("detailGrid", { cardPaddingY: Number(value ?? 10) })} /></Col>
                          </Row>
                          <Divider />
                          <Text strong style={{ display: "block", marginBottom: 6 }}>Show These Detail Fields</Text>
                          <Checkbox.Group
                            style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}
                            options={(draftTemplate.availableDetailLabels ?? []).map((label) => ({ label, value: label }))}
                            value={currentVisibleDetailLabels}
                            onChange={(values) => updateVisibleDetailLabels((values as string[]).map((value) => String(value)))}
                          />
                          <Divider />
                          <Checkbox checked={Boolean(draftTemplate.config?.systemUser?.visible)} onChange={(e) => patchConfigSection("systemUser", { visible: e.target.checked })}>Show System User</Checkbox>
                          <Row gutter={12} style={{ marginTop: 12 }}>
                            <Col xs={24} md={12}><Text strong style={{ display: "block", marginBottom: 6 }}>System User Font</Text><InputNumber min={1} style={{ width: "100%" }} value={Number(draftTemplate.config?.systemUser?.fontSize ?? 11.2)} onChange={(value) => patchConfigSection("systemUser", { fontSize: Number(value ?? 11.2) })} /></Col>
                            <Col xs={24} md={12}><Text strong style={{ display: "block", marginBottom: 6 }}>System User Color</Text><Input type="color" value={draftTemplate.config?.systemUser?.color ?? "#111827"} onChange={(e) => patchConfigSection("systemUser", { color: e.target.value })} /></Col>
                          </Row>
                        </Card>
                      </Space>
                    ),
                  },
                ]}
              />
            </Space>
          </Col>
          <Col xs={24} xl={13}>
            <Card title="Live Preview" extra={<Tag color={draftTemplate.active ? "green" : "red"}>{draftTemplate.active ? "ACTIVE" : "INACTIVE"}</Tag>}>
              <Card size="small" style={{ marginBottom: 12, background: "#f8fbff", borderColor: "#cfe2ff" }} title={selectedTitle}>
                <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>
                  Click a part, drag it, or resize it from the blue handle. Shift+Click builds a multi-selection, Ctrl+A selects all visible elements, and grouped selections move together.
                </Text>
                <Space wrap style={{ marginBottom: 12 }}>
                  <Button onClick={() => setSelectedElementTokens([designerSelectionToken(selectedElement)])}>Keep Only This</Button>
                  <Button onClick={() => setSelectedElementTokens([designerSelectionToken(selectedElement)])} disabled={selectedElementTokens.length <= 1}>Reset Multi-Select</Button>
                  <Button type="primary" ghost onClick={groupSelectedElements} disabled={selectedElementTokens.length < 2}>Group Selected</Button>
                  <Button onClick={ungroupSelectedElements} disabled={!hasGroupedSelection}>Remove Group</Button>
                  <Tag color={selectedElementTokens.length > 1 ? "blue" : "default"}>{selectedElementTokens.length} selected</Tag>
                </Space>
                <Space wrap size={12} align="end">
                  {selectedCanMove ? (
                    <>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>{selectedUsesRight ? "Right" : "Left"}</Text>
                        <InputNumber
                          min={0}
                          style={{ width: 110 }}
                          value={Number((selectedUsesRight ? selectedConfig.right : selectedConfig.left) ?? 0)}
                          onChange={(value) => patchSelection(selectedElement, selectedUsesRight ? { right: Number(value ?? 0) } : { left: Number(value ?? 0) })}
                        />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Top</Text>
                        <InputNumber min={0} style={{ width: 110 }} value={Number(selectedConfig.top ?? 0)} onChange={(value) => patchSelection(selectedElement, { top: Number(value ?? 0) })} />
                      </div>
                    </>
                  ) : null}
                  {selectedSupportsWidth && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>Width</Text>
                      <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.width ?? 0)} onChange={(value) => patchSelection(selectedElement, { width: Number(value ?? 0) })} />
                    </div>
                  )}
                  {selectedSupportsHeight && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>Height</Text>
                      <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.height ?? 0)} onChange={(value) => patchSelection(selectedElement, { height: Number(value ?? 0) })} />
                    </div>
                  )}
                  {selectedSupportsFontSize && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>Font</Text>
                      <InputNumber min={1} style={{ width: 100 }} value={Number(selectedConfig.fontSize ?? 12)} onChange={(value) => patchSelection(selectedElement, { fontSize: Number(value ?? 12) })} />
                    </div>
                  )}
                  {selectedSupportsOpacity && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>Opacity</Text>
                      <InputNumber
                        min={0}
                        max={1}
                        step={0.1}
                        style={{ width: 100 }}
                        value={Number(selectedElement.kind === "customField" ? selectedConfig.backgroundOpacity ?? 0 : selectedConfig.opacity ?? 1)}
                        onChange={(value) =>
                          patchSelection(
                            selectedElement,
                            selectedElement.kind === "customField" ? { backgroundOpacity: Number(value ?? 0) } : { opacity: Number(value ?? 1) },
                          )
                        }
                      />
                    </div>
                  )}
                  {selectedSupportsColor && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>
                        {selectedElement.kind === "titleBand" ? "Band" : selectedElement.kind === "businessBlock" ? "Name" : selectedElement.kind === "customField" ? "Text" : "Color"}
                      </Text>
                      <Input
                        type="color"
                        value={
                          selectedElement.kind === "titleBand"
                            ? selectedConfig.backgroundColor ?? "#d1d5db"
                            : selectedElement.kind === "businessBlock"
                              ? selectedConfig.nameColor ?? "#c81d25"
                              : selectedElement.kind === "customField"
                                ? selectedConfig.color ?? "#111111"
                              : selectedConfig.color ?? "#111827"
                        }
                        onChange={(e) =>
                          patchSelection(
                            selectedElement,
                            selectedElement.kind === "titleBand"
                              ? { backgroundColor: e.target.value }
                              : selectedElement.kind === "businessBlock"
                                ? { nameColor: e.target.value }
                                : selectedElement.kind === "customField"
                                  ? { color: e.target.value }
                                : { color: e.target.value },
                          )
                        }
                        style={{ width: 72 }}
                      />
                    </div>
                  )}
                  {selectedElement.kind === "titleBand" && (
                    <div>
                      <Text strong style={{ display: "block", marginBottom: 6 }}>Text</Text>
                      <Input type="color" value={selectedConfig.textColor ?? "#111827"} onChange={(e) => patchSelection(selectedElement, { textColor: e.target.value })} style={{ width: 72 }} />
                    </div>
                  )}
                  {selectedElement.kind === "coreFields" && (
                    <>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Label Width</Text>
                        <InputNumber min={40} style={{ width: 120 }} value={Number(selectedConfig.labelWidth ?? 92)} onChange={(value) => patchSelection(selectedElement, { labelWidth: Number(value ?? 92) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.labelSize ?? 12)} onChange={(value) => patchSelection(selectedElement, { labelSize: Number(value ?? 12) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.valueSize ?? 13.2)} onChange={(value) => patchSelection(selectedElement, { valueSize: Number(value ?? 13.2) })} />
                      </div>
                    </>
                  )}
                  {selectedElement.kind === "metaCard" && (
                    <>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.labelSize ?? 11.2)} onChange={(value) => patchSelection(selectedElement, { labelSize: Number(value ?? 11.2) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.valueSize ?? 13)} onChange={(value) => patchSelection(selectedElement, { valueSize: Number(value ?? 13) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Money Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.moneySize ?? 15)} onChange={(value) => patchSelection(selectedElement, { moneySize: Number(value ?? 15) })} />
                      </div>
                    </>
                  )}
                  {selectedElement.kind === "detailGrid" && (
                    <>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Columns</Text>
                        <InputNumber min={1} max={3} style={{ width: 100 }} value={Number(selectedConfig.columns ?? 2)} onChange={(value) => patchSelection(selectedElement, { columns: Number(value ?? 2) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.labelSize ?? 10.3)} onChange={(value) => patchSelection(selectedElement, { labelSize: Number(value ?? 10.3) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.valueSize ?? 13)} onChange={(value) => patchSelection(selectedElement, { valueSize: Number(value ?? 13) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Card Height</Text>
                        <InputNumber min={24} style={{ width: 110 }} value={Number(selectedConfig.cardMinHeight ?? 58)} onChange={(value) => patchSelection(selectedElement, { cardMinHeight: Number(value ?? 58) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad X</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.cardPaddingX ?? 12)} onChange={(value) => patchSelection(selectedElement, { cardPaddingX: Number(value ?? 12) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad Y</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.cardPaddingY ?? 10)} onChange={(value) => patchSelection(selectedElement, { cardPaddingY: Number(value ?? 10) })} />
                      </div>
                    </>
                  )}
                  {selectedElement.kind === "detailRow" && (
                    <>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Label Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.labelSize ?? draftTemplate.config?.detailGrid?.labelSize ?? 10.3)} onChange={(value) => patchSelection(selectedElement, { labelSize: Number(value ?? draftTemplate.config?.detailGrid?.labelSize ?? 10.3) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Value Size</Text>
                        <InputNumber min={1} style={{ width: 110 }} value={Number(selectedConfig.valueSize ?? draftTemplate.config?.detailGrid?.valueSize ?? 13)} onChange={(value) => patchSelection(selectedElement, { valueSize: Number(value ?? draftTemplate.config?.detailGrid?.valueSize ?? 13) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Box Height</Text>
                        <InputNumber min={24} style={{ width: 110 }} value={Number(selectedConfig.cardMinHeight ?? draftTemplate.config?.detailGrid?.cardMinHeight ?? 58)} onChange={(value) => patchSelection(selectedElement, { cardMinHeight: Number(value ?? draftTemplate.config?.detailGrid?.cardMinHeight ?? 58) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad X</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.cardPaddingX ?? draftTemplate.config?.detailGrid?.cardPaddingX ?? 12)} onChange={(value) => patchSelection(selectedElement, { cardPaddingX: Number(value ?? draftTemplate.config?.detailGrid?.cardPaddingX ?? 12) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad Y</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.cardPaddingY ?? draftTemplate.config?.detailGrid?.cardPaddingY ?? 10)} onChange={(value) => patchSelection(selectedElement, { cardPaddingY: Number(value ?? draftTemplate.config?.detailGrid?.cardPaddingY ?? 10) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Full Width</Text>
                        <Checkbox checked={Boolean(selectedConfig.spanFull)} onChange={(event) => patchSelection(selectedElement, { spanFull: event.target.checked })}>Stretch row</Checkbox>
                      </div>
                    </>
                  )}
                  {selectedElement.kind === "businessBlock" && (
                    <>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Business Name</Text>
                        <Input value={String(selectedConfig.nameText ?? "")} onChange={(e) => patchSelection(selectedElement, { nameText: e.target.value.toUpperCase() })} />
                      </div>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Address</Text>
                        <Input value={String(selectedConfig.addressText ?? "")} onChange={(e) => patchSelection(selectedElement, { addressText: e.target.value.toUpperCase() })} />
                      </div>
                      <div style={{ minWidth: 180 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Phone</Text>
                        <Input value={String(selectedConfig.phoneText ?? "")} onChange={(e) => patchSelection(selectedElement, { phoneText: e.target.value.toUpperCase() })} />
                      </div>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Email</Text>
                        <Input value={String(selectedConfig.emailText ?? "")} onChange={(e) => patchSelection(selectedElement, { emailText: e.target.value.toUpperCase() })} />
                      </div>
                    </>
                  )}
                  {selectedElement.kind === "customField" && (
                    <>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Field Name</Text>
                        <Input value={String(selectedConfig.label ?? "")} onChange={(e) => patchSelection(selectedElement, { label: e.target.value.toUpperCase() })} />
                      </div>
                      <div style={{ minWidth: 280 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Data Field</Text>
                        <Select
                          showSearch
                          allowClear
                          optionFilterProp="label"
                          style={{ width: "100%" }}
                          value={String(selectedConfig.binding ?? "").trim() || undefined}
                          onChange={(value) => patchSelection(selectedElement, { binding: String(value ?? "") })}
                          options={designerBindingOptions}
                          placeholder="Select document data"
                        />
                      </div>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Custom Binding Key</Text>
                        <Input value={String(selectedConfig.binding ?? "")} onChange={(e) => patchSelection(selectedElement, { binding: e.target.value })} placeholder="Optional manual key" />
                      </div>
                      <div style={{ minWidth: 220 }}>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Static Text</Text>
                        <Input value={String(selectedConfig.text ?? "")} onChange={(e) => patchSelection(selectedElement, { text: e.target.value })} placeholder="Used when no binding is set" />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Align</Text>
                        <Select value={selectedConfig.align ?? "left"} onChange={(value) => patchSelection(selectedElement, { align: value })} style={{ width: 120 }} options={[{ value: "left" }, { value: "center" }, { value: "right" }]} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Bold</Text>
                        <Checkbox checked={Boolean(selectedConfig.bold)} onChange={(event) => patchSelection(selectedElement, { bold: event.target.checked })}>Bold text</Checkbox>
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Uppercase</Text>
                        <Checkbox checked={selectedConfig.uppercase !== false} onChange={(event) => patchSelection(selectedElement, { uppercase: event.target.checked })}>Uppercase output</Checkbox>
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Line Height</Text>
                        <InputNumber min={0.5} step={0.05} style={{ width: 100 }} value={Number(selectedConfig.lineHeight ?? 1.12)} onChange={(value) => patchSelection(selectedElement, { lineHeight: Number(value ?? 1.12) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Letter Spacing</Text>
                        <InputNumber min={-1} step={0.05} style={{ width: 100 }} value={Number(selectedConfig.letterSpacing ?? 0)} onChange={(value) => patchSelection(selectedElement, { letterSpacing: Number(value ?? 0) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad X</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.paddingX ?? 0)} onChange={(value) => patchSelection(selectedElement, { paddingX: Number(value ?? 0) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Pad Y</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.paddingY ?? 0)} onChange={(value) => patchSelection(selectedElement, { paddingY: Number(value ?? 0) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Background</Text>
                        <Input type="color" value={selectedConfig.backgroundColor ?? "#ffffff"} onChange={(e) => patchSelection(selectedElement, { backgroundColor: e.target.value })} style={{ width: 72 }} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Underline</Text>
                        <Checkbox checked={Boolean(selectedConfig.underline)} onChange={(event) => patchSelection(selectedElement, { underline: event.target.checked })}>Show underline</Checkbox>
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Underline Color</Text>
                        <Input type="color" value={selectedConfig.underlineColor ?? "#111111"} onChange={(e) => patchSelection(selectedElement, { underlineColor: e.target.value })} style={{ width: 72 }} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Underline Width</Text>
                        <InputNumber min={0} step={0.2} style={{ width: 100 }} value={Number(selectedConfig.underlineWidth ?? 1)} onChange={(value) => patchSelection(selectedElement, { underlineWidth: Number(value ?? 1) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Underline Offset</Text>
                        <InputNumber min={0} style={{ width: 100 }} value={Number(selectedConfig.underlineOffset ?? Math.max(0, Number(selectedConfig.height ?? 24) - 2))} onChange={(value) => patchSelection(selectedElement, { underlineOffset: Number(value ?? 0) })} />
                      </div>
                      <div>
                        <Text strong style={{ display: "block", marginBottom: 6 }}>Visible</Text>
                        <Checkbox checked={selectedConfig.visible !== false} onChange={(event) => patchSelection(selectedElement, { visible: event.target.checked })}>Show field</Checkbox>
                      </div>
                    </>
                  )}
                </Space>
              </Card>
              <Tabs
                defaultActiveKey="visual"
                items={[
                  {
                    key: "visual",
                    label: "Visual Editor",
                    children: (
                      <PrintDesignerCanvas
                        template={draftTemplate}
                        selectedElement={selectedElement}
                        selectedTokens={selectedElementTokens}
                        onSelect={handleSelectElement}
                        onBeginDrag={handleBeginDrag}
                        onBeginResize={handleBeginResize}
                      />
                    ),
                  },
                  {
                    key: "exact",
                    label: "Exact Render",
                    children: (
                      <div style={{ border: "1px solid #d9d9d9", borderRadius: 12, overflow: "hidden", background: "#f5f7fb", minHeight: 920 }}>
                        {previewHtml ? (
                          <iframe title="Print preview" srcDoc={previewHtml} style={{ width: "100%", height: 920, border: "none", background: "#f5f7fb" }} />
                        ) : (
                          <div style={{ padding: 24 }}>
                            <Text>{previewLoading ? "Generating preview..." : "Preview will appear here."}</Text>
                          </div>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </Card>
          </Col>
        </Row>
      </Card>
      <Modal
        title={deleteCustomFieldTarget ? `Delete Box - ${deleteCustomFieldTarget.label}` : "Delete Box"}
        open={Boolean(deleteCustomFieldTarget)}
        onCancel={() => {
          setDeleteCustomFieldTarget(null);
          setDeleteCustomFieldReason("");
        }}
        onOk={confirmRemoveCustomField}
        okText="Delete Box"
        okButtonProps={{ danger: true, disabled: deleteCustomFieldReason.trim().length < 5 }}
      >
        <Space direction="vertical" style={{ width: "100%" }} size={12}>
          <Text>
            Enter a delete reason to confirm removing this box from the current print layout.
          </Text>
          <Input.TextArea
            rows={4}
            value={deleteCustomFieldReason}
            onChange={(event) => setDeleteCustomFieldReason(event.target.value.toUpperCase())}
            placeholder="DELETE REASON"
          />
          <Text type="secondary">This removes the box from the draft layout. Save Layout to persist the change.</Text>
        </Space>
      </Modal>
    </Space>
  );
}

function Settings({ user }: { user: any }) {
  const [modelForm] = Form.useForm();
  const [editModelForm] = Form.useForm();
  const [planForm] = Form.useForm();
  const [editPlanForm] = Form.useForm();
  const [copyPlanForm] = Form.useForm();
  const [userForm] = Form.useForm();
  const [backupForm] = Form.useForm();
  const [restoreBackupForm] = Form.useForm();
  const [editingModel, setEditingModel] = useState<any | null>(null);
  const [editingPlan, setEditingPlan] = useState<any | null>(null);
  const [copyingPlan, setCopyingPlan] = useState<any | null>(null);
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [downloadingBackupId, setDownloadingBackupId] = useState<string | null>(null);
  const [restoreBackupTarget, setRestoreBackupTarget] = useState<any | null>(null);
  const backupUploadInputRef = useRef<HTMLInputElement | null>(null);
  const qc = useQueryClient();
  const isAdmin = String(user?.role ?? "").toLowerCase() === "admin";
  const canUseAdminUnlockTool = isAdmin;
  const canManageModelMaster = userCanManageModelMaster(user);
  const canManageInstallmentPackages = isAdmin || userHasFeature(user, FEATURE_INSTALLMENT_PACKAGE_MASTER);
  const { data: models } = useModels();
  const { data: roles } = useQuery({
    queryKey: ["admin-roles"],
    enabled: isAdmin,
    queryFn: async () => (await api.get("/admin/roles")).data,
  });
  const { data: users } = useQuery({
    queryKey: ["admin-users"],
    enabled: isAdmin,
    queryFn: async () => (await api.get("/admin/users")).data,
  });
  const { data: installmentPlans } = useQuery({
    queryKey: ["installment-plans-admin"],
    enabled: canManageInstallmentPackages,
    queryFn: async () => (await api.get("/masters/installment-plans?includeInactive=1")).data,
  });
  const { data: backupState } = useQuery({
    queryKey: ["system-backups"],
    enabled: isAdmin,
    queryFn: async () => (await api.get("/admin/backups")).data,
  });
  const installmentPackageModelGroups = useMemo(() => buildModelCatalogGroups(models ?? []), [models]);
  const installmentPackageFlatModelOptions = useMemo(
    () =>
      (models ?? []).map((model: any) => {
        const baseName = getModelBaseName(model);
        const variantName = getModelVariantName(model) || "STANDARD";
        const priceText = formatWholeAmount(Number(model.suggestedPrice ?? model.salePrice ?? 0));
        return {
          value: model.id,
          baseName,
          variantName,
          label: `${baseName} | ${variantName} | PKR ${priceText}`,
        };
    }),
    [models],
  );
  const allInstallmentPackageModelIds = useMemo(
    () => installmentPackageFlatModelOptions.map((option: any) => option.value),
    [installmentPackageFlatModelOptions],
  );
  const installmentPackageModelOptions = useMemo(() => {
    const grouped = new Map<string, { value: string; label: string }[]>();
    for (const option of installmentPackageFlatModelOptions) {
      const items = grouped.get(option.baseName) ?? [];
      items.push({ value: option.value, label: option.label });
      grouped.set(option.baseName, items);
    }
    return Array.from(grouped.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([baseName, options]) => ({
        label: baseName,
        options: options.sort((a, b) => a.label.localeCompare(b.label)),
      }));
  }, [installmentPackageFlatModelOptions]);
  const installmentPackageGroupOptions = useMemo(
    () =>
      installmentPackageModelGroups.map((group) => ({
        value: group.key,
        label: `${group.name.toUpperCase()} (${group.variants.length} VARIANTS)`,
      })),
    [installmentPackageModelGroups],
  );
  const copyInstallmentPackageModelOptions = useMemo(
    () =>
      installmentPackageModelOptions
        .map((group: any) => ({
          ...group,
          options: (group.options ?? []).filter((option: any) => option.value !== copyingPlan?.modelId),
        }))
        .filter((group: any) => (group.options ?? []).length),
    [installmentPackageModelOptions, copyingPlan],
  );
  const packageTargetMode = String(Form.useWatch("targetMode", planForm) ?? "BASE_MODELS");
  const packageTargetModelIds = Form.useWatch("modelIds", planForm) ?? [];
  const packageTargetGroupKeys = Form.useWatch("modelGroupKeys", planForm) ?? [];
  const copyTargetMode = String(Form.useWatch("targetMode", copyPlanForm) ?? "SIBLING_VARIANTS");
  const copyTargetModelIds = Form.useWatch("targetModelIds", copyPlanForm) ?? [];
  const copyTargetGroupKeys = Form.useWatch("modelGroupKeys", copyPlanForm) ?? [];
  const resolveInstallmentPlanTargetIds = (values: any) => {
    const targetMode = String(values?.targetMode ?? "SELECT_VARIANTS");
    if (targetMode === "ALL_MODELS") {
      return allInstallmentPackageModelIds;
    }
    if (targetMode === "BASE_MODELS") {
      const groupKeys = new Set((Array.isArray(values?.modelGroupKeys) ? values.modelGroupKeys : []).map((value: any) => String(value ?? "").trim().toUpperCase()).filter(Boolean));
      return installmentPackageModelGroups
        .filter((group) => groupKeys.has(String(group.key ?? "").trim().toUpperCase()))
        .flatMap((group) => (group.variants ?? []).map((variant: any) => variant.id));
    }
    return Array.isArray(values?.modelIds) ? values.modelIds : [];
  };
  const resolveInstallmentCopyTargetIds = (values: any) => {
    if (!copyingPlan?.modelId) return [];
    const targetMode = String(values?.targetMode ?? "SIBLING_VARIANTS");
    if (targetMode === "ALL_MODELS") {
      return allInstallmentPackageModelIds.filter((modelId: string) => modelId !== copyingPlan.modelId);
    }
    if (targetMode === "BASE_MODELS") {
      const groupKeys = new Set((Array.isArray(values?.modelGroupKeys) ? values.modelGroupKeys : []).map((value: any) => String(value ?? "").trim().toUpperCase()).filter(Boolean));
      return installmentPackageModelGroups
        .filter((group) => groupKeys.has(String(group.key ?? "").trim().toUpperCase()))
        .flatMap((group) => (group.variants ?? []).map((variant: any) => variant.id))
        .filter((modelId: string) => modelId !== copyingPlan.modelId);
    }
    if (targetMode === "SIBLING_VARIANTS") {
      const sourceBaseKey = String(getModelBaseName(copyingPlan.model)).trim().toUpperCase();
      return installmentPackageModelGroups
        .filter((group) => String(group.key ?? "").trim().toUpperCase() === sourceBaseKey)
        .flatMap((group) => (group.variants ?? []).map((variant: any) => variant.id))
        .filter((modelId: string) => modelId !== copyingPlan.modelId);
    }
    return Array.isArray(values?.targetModelIds) ? values.targetModelIds : [];
  };
  const applyInstallmentPackageTargetError = (formInstance: any, targetMode: string, fieldLabel: string) => {
    if (targetMode === "ALL_MODELS") {
      message.error(`NO ACTIVE MODELS ARE AVAILABLE FOR ${fieldLabel}`);
      return;
    }
    if (targetMode === "BASE_MODELS") {
      formInstance.setFields([{ name: "modelGroupKeys", errors: ["SELECT AT LEAST ONE BASE MODEL"] }]);
      message.error("SELECT AT LEAST ONE BASE MODEL");
      return;
    }
    formInstance.setFields([{ name: fieldLabel === "ADD" ? "modelIds" : "targetModelIds", errors: ["SELECT AT LEAST ONE MODEL VARIANT"] }]);
    message.error("SELECT AT LEAST ONE MODEL VARIANT");
  };
  const addTargetCount = useMemo(
    () => resolveInstallmentPlanTargetIds({ targetMode: packageTargetMode, modelIds: packageTargetModelIds, modelGroupKeys: packageTargetGroupKeys }).length,
    [allInstallmentPackageModelIds, installmentPackageModelGroups, packageTargetGroupKeys, packageTargetMode, packageTargetModelIds],
  );
  const copyTargetCount = useMemo(
    () => resolveInstallmentCopyTargetIds({ targetMode: copyTargetMode, targetModelIds: copyTargetModelIds, modelGroupKeys: copyTargetGroupKeys }).length,
    [allInstallmentPackageModelIds, installmentPackageModelGroups, copyTargetGroupKeys, copyTargetMode, copyTargetModelIds, copyingPlan],
  );
  const accessOptions = [
    ...navItems.map((item) => ({ label: String(item.label).toUpperCase(), value: item.key })),
    { label: "INSTALLMENT PACKAGE MASTER", value: FEATURE_INSTALLMENT_PACKAGE_MASTER },
    { label: "STC ACCESS", value: FEATURE_STC_ACCESS },
  ];
  const unlock = useMutation({ mutationFn: async (v: any) => api.post("/admin/unlock", v), onSuccess: () => message.success("Record unlocked with audit") });
  const addModel = useMutation({
    mutationFn: async (v: any) =>
      api.post("/masters/models", {
        modelCode: String(v.modelCode).trim().toUpperCase(),
        name: String(v.name).trim().toUpperCase(),
        variant: String(v.variant ?? "").trim().toUpperCase() || undefined,
        colorOptions: String(v.colorOptions)
          .split(",")
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean),
        salePrice: Number(v.salePrice),
        costPrice: Number(v.costPrice),
        notes: JSON.stringify({
          exFactoryPrice: Number(v.exFactoryPrice ?? 0),
          advanceTax: Number(v.advanceTax ?? 0),
          nevLevy: Number(v.nevLevy ?? 0),
          horsePower: Number(v.horsePower ?? 0),
          weight: Number(v.weight ?? 0),
          dvrsCharges: Number(v.dvrsCharges ?? 0),
          dealerBookingPrice: Number(v.costPrice ?? 0),
          suggestedPrice: Number(v.salePrice ?? 0),
        }),
      }),
    onSuccess: async () => {
      message.success("Model added");
      modelForm.resetFields();
      await qc.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message ?? "Failed to add model");
    },
  });
  const updateModel = useMutation({
    mutationFn: async (v: any) =>
      api.patch(`/masters/models/${v.id}`, {
        modelCode: String(v.modelCode).trim().toUpperCase(),
        name: String(v.name).trim().toUpperCase(),
        variant: String(v.variant ?? "").trim().toUpperCase() || null,
        colorOptions: String(v.colorOptions)
          .split(",")
          .map((x) => x.trim().toUpperCase())
          .filter(Boolean),
        salePrice: Number(v.salePrice),
        costPrice: Number(v.costPrice),
        notes: JSON.stringify({
          exFactoryPrice: Number(v.exFactoryPrice ?? 0),
          advanceTax: Number(v.advanceTax ?? 0),
          nevLevy: Number(v.nevLevy ?? 0),
          horsePower: Number(v.horsePower ?? 0),
          weight: Number(v.weight ?? 0),
          dvrsCharges: Number(v.dvrsCharges ?? 0),
          dealerBookingPrice: Number(v.costPrice ?? 0),
          suggestedPrice: Number(v.salePrice ?? 0),
        }),
      }),
    onSuccess: async () => {
      message.success("Model updated");
      setEditingModel(null);
      editModelForm.resetFields();
      await qc.invalidateQueries({ queryKey: ["models"] });
    },
    onError: (err: any) => {
      message.error(err?.response?.data?.message ?? "Failed to update model");
    },
  });
  const addInstallmentPlan = useMutation({
    mutationFn: async (values: any) =>
      (await api.post("/masters/installment-plans", {
        modelIds: values.modelIds,
        planName: values.planName,
        advanceAmount: Number(values.advanceAmount),
        tenureMonths: Number(values.tenureMonths),
        monthlyInstallmentAmount: Number(values.monthlyInstallmentAmount),
        formFee: 1500,
        lateFee: Number(values.lateFee ?? 0),
        notes: values.notes,
        active: Boolean(values.active ?? true),
      })).data,
    onSuccess: async (result: any) => {
      message.success(String(result?.message ?? "Installment package added"));
      planForm.resetFields();
      planForm.setFieldsValue({ targetMode: "BASE_MODELS", modelIds: [], modelGroupKeys: [], formFee: 1500, lateFee: 0, active: true });
      await qc.invalidateQueries({ queryKey: ["installment-plans-admin"] });
      await qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(planForm, error)) {
        message.error("FIX THE HIGHLIGHTED INSTALLMENT PACKAGE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to add installment package"));
    },
  });
  const updateInstallmentPlan = useMutation({
    mutationFn: async (values: any) =>
      (await api.patch(`/masters/installment-plans/${values.id}`, {
        planName: values.planName,
        advanceAmount: Number(values.advanceAmount),
        tenureMonths: Number(values.tenureMonths),
        monthlyInstallmentAmount: Number(values.monthlyInstallmentAmount),
        formFee: 1500,
        lateFee: Number(values.lateFee ?? 0),
        notes: values.notes,
        active: Boolean(values.active),
      })).data,
    onSuccess: async () => {
      message.success("Installment package updated");
      setEditingPlan(null);
      editPlanForm.resetFields();
      await qc.invalidateQueries({ queryKey: ["installment-plans-admin"] });
      await qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(editPlanForm, error)) {
        message.error("FIX THE HIGHLIGHTED INSTALLMENT PACKAGE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to update installment package"));
    },
  });
  const copyInstallmentPlan = useMutation({
    mutationFn: async (values: any) => {
      if (!copyingPlan?.id) {
        throw new Error("Missing installment package to copy");
      }
      return (
        await api.post(`/masters/installment-plans/${copyingPlan.id}/copy`, {
          targetModelIds: values.targetModelIds,
        })
      ).data;
    },
    onSuccess: async (result: any) => {
      message.success(String(result?.message ?? "Installment package copied"));
      setCopyingPlan(null);
      copyPlanForm.resetFields();
      copyPlanForm.setFieldsValue({ targetMode: "SIBLING_VARIANTS", targetModelIds: [], modelGroupKeys: [] });
      await qc.invalidateQueries({ queryKey: ["installment-plans-admin"] });
      await qc.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(copyPlanForm, error)) {
        message.error("FIX THE HIGHLIGHTED COPY TARGETS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to copy installment package"));
    },
  });
  const submitInstallmentPlan = (values: any) => {
    const modelIds = resolveInstallmentPlanTargetIds(values);
    if (!modelIds.length) {
      applyInstallmentPackageTargetError(planForm, String(values?.targetMode ?? "SELECT_VARIANTS"), "ADD");
      return;
    }
    addInstallmentPlan.mutate({ ...values, modelIds });
  };
  const submitCopyInstallmentPlan = (values: any) => {
    const targetModelIds = resolveInstallmentCopyTargetIds(values);
    if (!targetModelIds.length) {
      applyInstallmentPackageTargetError(copyPlanForm, String(values?.targetMode ?? "SIBLING_VARIANTS"), "COPY");
      return;
    }
    copyInstallmentPlan.mutate({ ...values, targetModelIds });
  };
  const saveUser = useMutation({
    mutationFn: async (values: any) => {
      const payload = {
        username: String(values.username ?? "").trim(),
        email: String(values.email ?? "").trim(),
        fullName: String(values.fullName ?? "").trim(),
        roleId: values.roleId,
        active: Boolean(values.active),
        featureAccess: values.featureAccess ?? [],
        ...(values.password ? { password: String(values.password) } : {}),
      };
      if (editingUser?.id) {
        return (await api.patch(`/admin/users/${editingUser.id}`, payload)).data;
      }
      return (await api.post("/admin/users", payload)).data;
    },
    onSuccess: async () => {
      message.success(editingUser ? "User updated" : "User added");
      setEditingUser(null);
      setUserModalOpen(false);
      userForm.resetFields();
      await qc.invalidateQueries({ queryKey: ["admin-users"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(userForm, error)) {
        message.error(getApiErrorMessage(error, "FIX THE HIGHLIGHTED USER FIELDS"));
        return;
      }
      message.error(getApiErrorMessage(error, editingUser ? "Failed to update user" : "Failed to add user"));
    },
  });
  const saveBackupConfig = useMutation({
    mutationFn: async (values: any) =>
      (
        await api.put("/admin/backups/config", {
          enabled: Boolean(values.enabled),
          frequency: String(values.frequency ?? "DAILY").toUpperCase(),
          dayOfWeek: String(values.frequency ?? "DAILY").toUpperCase() === "WEEKLY" ? Number(values.dayOfWeek ?? 0) : null,
          timeOfDay: String(values.timeOfDay ?? "23:00"),
          includeUploads: Boolean(values.includeUploads),
          mirrorEnabled: Boolean(values.mirrorEnabled),
          mirrorPath: String(values.mirrorPath ?? "").trim() || null,
          encryptionEnabled: Boolean(values.encryptionEnabled),
          encryptionPassword: String(values.encryptionPassword ?? ""),
        })
      ).data,
    onSuccess: async () => {
      message.success("Backup schedule saved");
      await qc.invalidateQueries({ queryKey: ["system-backups"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(backupForm, error)) {
        message.error("FIX THE HIGHLIGHTED BACKUP SETTINGS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to save backup schedule"));
    },
  });
  const runBackupNow = useMutation({
    mutationFn: async () => (await api.post("/admin/backups/run")).data,
    onSuccess: async () => {
      message.success("Backup completed and saved");
      await qc.invalidateQueries({ queryKey: ["system-backups"] });
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to run backup"));
    },
  });
  const uploadBackupArchive = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      return (
        await api.post("/admin/backups/upload", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        })
      ).data;
    },
    onSuccess: async () => {
      message.success("Backup package uploaded. Review it below before restoring.");
      await qc.invalidateQueries({ queryKey: ["system-backups"] });
    },
    onError: (error: any) => {
      message.error(getApiErrorMessage(error, "Failed to upload backup package"));
    },
  });
  useEffect(() => {
    if (!backupState?.config) return;
    backupForm.setFieldsValue({
      enabled: Boolean(backupState.config.enabled),
      frequency: String(backupState.config.frequency ?? "DAILY").toUpperCase(),
      dayOfWeek: backupState.config.dayOfWeek ?? 0,
      timeOfDay: String(backupState.config.timeOfDay ?? "23:00"),
      includeUploads: Boolean(backupState.config.includeUploads),
      mirrorEnabled: Boolean(backupState.config.mirrorEnabled),
      mirrorPath: String(backupState.config.mirrorPath ?? ""),
      encryptionEnabled: Boolean(backupState.config.encryptionEnabled),
      encryptionPassword: "",
    });
  }, [backupState, backupForm]);
  const backupFrequency = Form.useWatch("frequency", backupForm) ?? String(backupState?.config?.frequency ?? "DAILY").toUpperCase();
  const backupMirrorEnabled = Boolean(Form.useWatch("mirrorEnabled", backupForm));
  const backupEncryptionEnabled = Boolean(Form.useWatch("encryptionEnabled", backupForm));
  const handleBackupUploadChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!/\.(zip|ghbak)$/i.test(file.name)) {
      message.error("Upload only ERP backup packages: .zip or .ghbak");
      event.target.value = "";
      return;
    }
    uploadBackupArchive.mutate(file, {
      onSettled: () => {
        event.target.value = "";
      },
    });
  };
  const downloadBackupArchive = async (row: any) => {
    setDownloadingBackupId(row.id);
    try {
      const response = await api.get(withCacheBust(`/admin/backups/${row.id}/download`), {
        responseType: "blob",
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
      });
      const url = window.URL.createObjectURL(response.data as Blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = row.fileName ?? `backup-${row.id}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
    } catch (error: any) {
      message.error(getApiErrorMessage(error, "Failed to download backup"));
    } finally {
      setDownloadingBackupId(null);
    }
  };
  const restoreBackupMutation = useMutation({
    mutationFn: async (values: any) =>
      (
        await api.post(`/admin/backups/${restoreBackupTarget.id}/restore`, {
          reason: String(values.reason ?? "").trim(),
          restorePassword: String(values.restorePassword ?? "").trim(),
        })
      ).data,
    onSuccess: async (result: any) => {
      message.success(result?.restartRecommended ? "Backup restored. Backend restart is recommended." : "Backup restored.");
      setRestoreBackupTarget(null);
      restoreBackupForm.resetFields();
      await qc.invalidateQueries({ queryKey: ["system-backups"] });
    },
    onError: (error: any) => {
      if (applyApiFieldErrors(restoreBackupForm, error)) {
        message.error("FIX THE HIGHLIGHTED RESTORE FIELDS");
        return;
      }
      message.error(getApiErrorMessage(error, "Failed to restore backup"));
    },
  });
  return (
    <Space direction="vertical" style={{ width: "100%" }}>
      <Card title="Settings and Controls">
        <Alert
          type="warning"
          showIcon
          message="Record lock policy"
          description="Every first print locks records. Admin can unlock with reason; action is stored in audit and print logs."
        />
        <Divider />
        <Text>Use backend endpoint `POST /admin/unlock` for supervised unlock. Use `POST /files/upload` for cloud attachments.</Text>
        <Divider />
        <Text strong>Print Header Configured:</Text>
        <Text style={{ display: "block" }}>Ghaffar Honda Center</Text>
        <Text style={{ display: "block" }}>Kamahan Metro Station, 16KM. Ferozpur Road, Lahore.</Text>
        <Text style={{ display: "block" }}>0423-5824970, 0309-3330328</Text>
      </Card>
      {isAdmin && (
        <Card
          title="System Backup"
          extra={
            <Space>
              <Tag color="blue">Keeps latest 3 backups</Tag>
              <input
                ref={backupUploadInputRef}
                type="file"
                accept=".zip,.ghbak,application/zip,application/octet-stream"
                style={{ display: "none" }}
                onChange={handleBackupUploadChange}
              />
              <Button
                onClick={() => backupUploadInputRef.current?.click()}
                loading={uploadBackupArchive.isPending}
                disabled={Boolean(backupState?.running) || Boolean(backupState?.restoring)}
              >
                Upload Backup
              </Button>
              <Button onClick={() => runBackupNow.mutate()} loading={runBackupNow.isPending || Boolean(backupState?.running)} disabled={Boolean(backupState?.restoring)}>
                Run Backup Now
              </Button>
            </Space>
          }
        >
          <Alert
            type="info"
            showIcon
            message="Automatic backup storage"
            description={
              <>
                <div>{`Backup files are stored locally at: ${String(backupState?.config?.storagePath ?? "D:\\SW\\POS Showroom\\backend\\storage\\backups")}`}</div>
                <div>{backupState?.config?.usesLocalUploads ? "Local uploaded files are included in each backup package." : "S3 is enabled, so only database/config/assets are included from this machine."}</div>
                <div>{backupState?.config?.mirrorEnabled && backupState?.config?.mirrorPath ? `Mirror copy path: ${String(backupState.config.mirrorPath)}` : "Mirror copy is currently disabled."}</div>
              </>
            }
          />
          <Alert
            style={{ marginTop: 12 }}
            type="warning"
            showIcon
            message="Upload/restore safety"
            description="Upload only .zip or .ghbak packages generated by this ERP backup system. Upload registers the package first; restore still requires an Admin reason, and encrypted packages require the backup password."
          />
          <Divider />
          <Form form={backupForm} layout="vertical" onFinish={(values: any) => saveBackupConfig.mutate(values)}>
            <Row gutter={12}>
              <Col xs={24} md={5}>
                <Form.Item name="enabled" valuePropName="checked" label="Auto Backup">
                  <Checkbox>Enable scheduler</Checkbox>
                </Form.Item>
              </Col>
              <Col xs={24} md={5}>
                <Form.Item name="frequency" label="Frequency" rules={[{ required: true }]}>
                  <Select
                    options={[
                      { value: "DAILY", label: "DAILY" },
                      { value: "WEEKLY", label: "WEEKLY" },
                    ]}
                  />
                </Form.Item>
              </Col>
              {backupFrequency === "WEEKLY" && (
                <Col xs={24} md={5}>
                  <Form.Item name="dayOfWeek" label="Day" rules={[{ required: true }]}>
                    <Select
                      options={[
                        { value: 0, label: "SUNDAY" },
                        { value: 1, label: "MONDAY" },
                        { value: 2, label: "TUESDAY" },
                        { value: 3, label: "WEDNESDAY" },
                        { value: 4, label: "THURSDAY" },
                        { value: 5, label: "FRIDAY" },
                        { value: 6, label: "SATURDAY" },
                      ]}
                    />
                  </Form.Item>
                </Col>
              )}
              <Col xs={24} md={5}>
                <Form.Item name="timeOfDay" label="Time" rules={[{ required: true }]}>
                  <Input type="time" />
                </Form.Item>
              </Col>
              <Col xs={24} md={backupFrequency === "WEEKLY" ? 3 : 8}>
                <Form.Item name="includeUploads" valuePropName="checked" label="Package Content">
                  <Checkbox disabled={!backupState?.config?.usesLocalUploads}>Include local uploads</Checkbox>
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={6}>
                <Form.Item name="mirrorEnabled" valuePropName="checked" label="External Mirror Copy">
                  <Checkbox>Copy to another folder / drive</Checkbox>
                </Form.Item>
              </Col>
              <Col xs={24} md={10}>
                <Form.Item name="mirrorPath" label="Mirror Path" rules={backupMirrorEnabled ? [{ required: true, message: "Mirror path is required" }] : []}>
                  <Input placeholder="E:\\POS-Backups or OneDrive sync folder" disabled={!backupMirrorEnabled} />
                </Form.Item>
              </Col>
              <Col xs={24} md={7}>
                <Form.Item name="encryptionEnabled" valuePropName="checked" label="Encryption">
                  <Checkbox>Encrypt backup package with password</Checkbox>
                </Form.Item>
              </Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={10}>
                <Form.Item
                  name="encryptionPassword"
                  label={backupState?.config?.hasEncryptionPassword ? "Backup Password (leave blank to keep existing)" : "Backup Password"}
                  rules={backupEncryptionEnabled && !backupState?.config?.hasEncryptionPassword ? [{ required: true, message: "Backup password is required" }] : []}
                >
                  <Input.Password placeholder={backupState?.config?.hasEncryptionPassword ? "ENTER NEW PASSWORD ONLY IF YOU WANT TO CHANGE IT" : "ENTER BACKUP PASSWORD"} disabled={!backupEncryptionEnabled} />
                </Form.Item>
              </Col>
            </Row>
            <Space wrap>
              <Button type="primary" htmlType="submit" loading={saveBackupConfig.isPending}>Save Schedule</Button>
              <Tag color={String(backupState?.config?.lastState ?? "").toUpperCase() === "SUCCESS" ? "green" : String(backupState?.config?.lastState ?? "").toUpperCase() === "FAILED" ? "red" : String(backupState?.config?.lastState ?? "").toUpperCase() === "RUNNING" ? "blue" : "default"}>
                {String(backupState?.config?.lastState ?? "IDLE").toUpperCase()}
              </Tag>
              <Text>{`Next Run: ${formatDateTime(backupState?.config?.nextRunAt)}`}</Text>
              <Text>{`Last Success: ${formatDateTime(backupState?.config?.lastSuccessAt)}`}</Text>
              {backupState?.restoring ? <Tag color="gold">RESTORE RUNNING</Tag> : null}
            </Space>
            {backupState?.config?.lastError ? (
              <Alert
                style={{ marginTop: 12 }}
                type="error"
                showIcon
                message="Last backup error"
                description={backupState.config.lastError}
              />
            ) : null}
          </Form>
          <Divider />
          <Table
            rowKey="id"
            size="small"
            locale={{ emptyText: "No backups saved yet" }}
            dataSource={backupState?.archives ?? []}
            pagination={false}
            columns={[
              { title: "File", dataIndex: "fileName" },
              { title: "Created", render: (_: any, row: any) => formatDateTime(row.completedAt ?? row.createdAt) },
              { title: "Source", dataIndex: "triggerSource" },
              { title: "Size", render: (_: any, row: any) => formatFileSize(Number(row.fileSizeBytes ?? 0)) },
              { title: "Uploads", render: (_: any, row: any) => <Tag color={row.includesUploads ? "green" : "default"}>{row.includesUploads ? "INCLUDED" : "DB ONLY"}</Tag> },
              { title: "Encrypted", render: (_: any, row: any) => <Tag color={row.encrypted ? "purple" : "default"}>{row.encrypted ? "YES" : "NO"}</Tag> },
              { title: "Mirror", render: (_: any, row: any) => <Tag color={row.mirrorStored ? "cyan" : "default"}>{row.mirrorStored ? "YES" : "NO"}</Tag> },
              { title: "Checksum", render: (_: any, row: any) => row.checksumSha256 ? `${String(row.checksumSha256).slice(0, 12)}...` : "-" },
              {
                title: "Action",
                render: (_: any, row: any) => (
                  <Space>
                    <Button size="small" onClick={() => downloadBackupArchive(row)} loading={downloadingBackupId === row.id}>
                      Download
                    </Button>
                    <Button
                      size="small"
                      danger
                      disabled={Boolean(backupState?.running) || Boolean(backupState?.restoring)}
                      onClick={() => {
                        setRestoreBackupTarget(row);
                        restoreBackupForm.setFieldsValue({ reason: "", restorePassword: "" });
                      }}
                    >
                      Restore
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      )}
      <Modal
        title={restoreBackupTarget ? `Restore Backup - ${restoreBackupTarget.fileName}` : "Restore Backup"}
        open={!!restoreBackupTarget}
        onCancel={() => {
          setRestoreBackupTarget(null);
          restoreBackupForm.resetFields();
        }}
        onOk={() => restoreBackupForm.submit()}
        confirmLoading={restoreBackupMutation.isPending}
        okText="Restore Now"
        okButtonProps={{ danger: true }}
      >
        <Alert
          type="warning"
          showIcon
          message="Restore will replace current system data with this backup package."
          description="Use this only when you intentionally want to roll the system back. Current DB, uploads, assets, and .env may be replaced."
        />
        <Divider />
        <Form form={restoreBackupForm} layout="vertical" onFinish={(values: any) => restoreBackupMutation.mutate(values)}>
          <Form.Item
            name="reason"
            label="Restore Reason"
            rules={[{ required: true, message: "Restore reason is required" }, { min: 5, message: "Write a proper reason" }]}
          >
            <Input.TextArea rows={3} placeholder="WHY ARE YOU RESTORING THIS BACKUP?" />
          </Form.Item>
          {restoreBackupTarget?.encrypted ? (
            <Form.Item
              name="restorePassword"
              label="Backup Password"
              rules={[{ required: true, message: "Backup password is required for encrypted backups" }]}
            >
              <Input.Password placeholder="ENTER BACKUP PASSWORD" />
            </Form.Item>
          ) : null}
        </Form>
      </Modal>
      {canUseAdminUnlockTool && (
        <Card title="Admin Unlock Tool">
          <Form layout="inline" className="stacked-inline-form" onFinish={(v: any) => unlock.mutate(v)}>
            <Form.Item name="entityType" label="Entity Type" rules={[{ required: true }]}><Select style={{ width: 190 }} options={["booking", "sale", "purchase-order", "delivery-order", "dvrs"].map((x) => ({ value: x }))} /></Form.Item>
            <Form.Item name="entityId" label="Entity ID" rules={[{ required: true }]}><Input placeholder="Entity ID" style={{ width: 260 }} /></Form.Item>
            <Form.Item name="reason" label="Reason" rules={[{ required: true }]}><Input placeholder="Unlock reason" style={{ width: 320 }} /></Form.Item>
            <Form.Item className="stacked-inline-action"><Button type="primary" htmlType="submit">Unlock</Button></Form.Item>
          </Form>
        </Card>
      )}
      {isAdmin && (
        <Card
          title="User Control Suite"
          extra={<Button onClick={() => { setEditingUser(null); setUserModalOpen(true); userForm.resetFields(); userForm.setFieldsValue({ active: true, featureAccess: ["pos"] }); }}>+ Add User</Button>}
        >
          <Table
            rowKey="id"
            size="small"
            dataSource={users ?? []}
            columns={[
              { title: "Name", dataIndex: "name" },
              { title: "Username", dataIndex: "username" },
              { title: "Email", dataIndex: "email" },
              { title: "Role", dataIndex: "role" },
              { title: "Status", render: (_: any, row: any) => <Tag color={row.active ? "green" : "red"}>{row.active ? "ACTIVE" : "INACTIVE"}</Tag> },
              { title: "Features", render: (_: any, row: any) => (row.featureAccess ?? []).map((value: string) => accessOptions.find((option) => option.value === value)?.label ?? value).join(", ") || "-" },
              {
                title: "Action",
                render: (_: any, row: any) => (
                  <Button
                    size="small"
                    onClick={() => {
                      setEditingUser(row);
                      setUserModalOpen(true);
                      userForm.setFieldsValue({
                        username: row.username,
                        email: row.email,
                        fullName: row.name,
                        roleId: (roles ?? []).find((role: any) => role.name === row.role)?.id,
                        active: row.active,
                        featureAccess: row.featureAccess ?? [],
                        password: "",
                      });
                    }}
                  >
                    Edit
                  </Button>
                ),
              },
            ]}
          />
        </Card>
      )}
      {canManageInstallmentPackages && (
        <Card title="Installment Package Master">
          <Form
            form={planForm}
            layout="vertical"
            initialValues={{ targetMode: "BASE_MODELS", formFee: 1500, lateFee: 0, active: true }}
            onFinish={submitInstallmentPlan}
            onFinishFailed={() => message.error("FIX THE HIGHLIGHTED INSTALLMENT PACKAGE FIELDS")}
          >
            <Row gutter={12}>
              <Col xs={24} md={6}>
                <Form.Item name="targetMode" label="Apply To" rules={[{ required: true }]}>
                  <Select
                    options={[
                      { value: "BASE_MODELS", label: "SELECT MODELS (ALL THEIR VARIANTS)" },
                      { value: "ALL_MODELS", label: "ALL MODELS" },
                      { value: "SELECT_VARIANTS", label: "ADVANCED: SPECIFIC VARIANTS" },
                    ]}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                {packageTargetMode === "BASE_MODELS" ? (
                  <Space direction="vertical" style={{ width: "100%" }}>
                    <Form.Item name="modelGroupKeys" label="Models" rules={[{ required: true }]}>
                      <Select
                        mode="multiple"
                        showSearch
                        maxTagCount="responsive"
                        optionFilterProp="label"
                        options={installmentPackageGroupOptions}
                        placeholder="SELECT MODELS LIKE CD70, CDDREAM, PRIDOR"
                      />
                    </Form.Item>
                    <Space wrap>
                      <Button size="small" onClick={() => planForm.setFieldValue("modelGroupKeys", installmentPackageGroupOptions.map((option: any) => option.value))}>Select All Models</Button>
                      <Button size="small" onClick={() => planForm.setFieldValue("modelGroupKeys", [])}>Clear</Button>
                    </Space>
                  </Space>
                ) : packageTargetMode === "ALL_MODELS" ? (
                  <Form.Item label="Target Scope">
                    <Alert type="info" showIcon message={`THIS PACKAGE WILL BE CREATED FOR ALL ACTIVE MODEL VARIANTS (${allInstallmentPackageModelIds.length})`} />
                  </Form.Item>
                ) : (
                  <Form.Item name="modelIds" label="Specific Variants" rules={[{ required: true }]}>
                    <Select
                      mode="multiple"
                      showSearch
                      maxTagCount="responsive"
                      optionFilterProp="label"
                      options={installmentPackageModelOptions}
                      placeholder="SELECT ONLY IF YOU REALLY NEED VARIANT-WISE DIFFERENCE"
                    />
                  </Form.Item>
                )}
              </Col>
              <Col xs={24} md={4}><Form.Item name="planName" label="Package Name"><Input placeholder="12 MONTH EASY PLAN" /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="advanceAmount" label="Advance" rules={[{ required: true }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="tenureMonths" label="Tenure" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={4}><Form.Item name="monthlyInstallmentAmount" label="Monthly Installment" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="formFee" label="Form Fee"><InputNumber disabled value={1500} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="lateFee" label="Late Fee"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={8}><Form.Item name="notes" label="Notes"><Input placeholder="PACKAGE NOTES" /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="active" label="Active" valuePropName="checked"><Checkbox>Active Package</Checkbox></Form.Item></Col>
              <Col xs={24} md={4} style={{ display: "flex", alignItems: "end" }}><Button type="primary" onClick={() => planForm.submit()} loading={addInstallmentPlan.isPending}>Add Package</Button></Col>
            </Row>
            <Space wrap size={[8, 8]}>
              <Tag color="blue">{`TARGET VARIANTS: ${addTargetCount}`}</Tag>
              <Text type="secondary">NORMAL FLOW: PICK MODELS ONLY, AND THE SYSTEM WILL APPLY THE SAME PACKAGE TO ALL THEIR VARIANTS IN ONE GO.</Text>
            </Space>
          </Form>
          <Divider />
          <Table
            rowKey="id"
            size="small"
            dataSource={installmentPlans ?? []}
            columns={[
              { title: "Model", render: (_: any, row: any) => getModelDisplayName(row.model) },
              { title: "Package", render: (_: any, row: any) => row.planName ?? `${row.tenureMonths} MONTHS` },
              { title: "Retail", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.documentCashPrice ?? row.model?.salePrice ?? 0))}` },
              { title: "Advance", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.advanceAmount ?? 0))}` },
              { title: "Balance + Markup", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.documentBalanceAmount ?? (Number(row.monthlyInstallmentAmount ?? 0) * Number(row.tenureMonths ?? 0))))}` },
              { title: "Total Payable", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.documentTotalPayable ?? (Number(row.advanceAmount ?? 0) + Number(row.monthlyInstallmentAmount ?? 0) * Number(row.tenureMonths ?? 0))))}` },
              { title: "Monthly", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.monthlyInstallmentAmount ?? 0))}` },
              { title: "Last EMI", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.lastInstallmentAmount ?? row.monthlyInstallmentAmount ?? 0))}` },
              { title: "Tenure", dataIndex: "tenureMonths" },
              { title: "Form Fee", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.formFee ?? row.processingFee ?? 0))}` },
              { title: "Late Fee", render: (_: any, row: any) => `PKR ${formatAmount(Number(row.lateFee ?? 0))}` },
              { title: "Status", render: (_: any, row: any) => <Tag color={row.active ? "green" : "red"}>{row.active ? "ACTIVE" : "INACTIVE"}</Tag> },
              {
                title: "Action",
                render: (_: any, row: any) => (
                  <Space>
                    <Button
                      size="small"
                      onClick={() => {
                        setEditingPlan(row);
                        editPlanForm.setFieldsValue({
                          id: row.id,
                          modelId: row.modelId,
                          planName: row.planName,
                          advanceAmount: Number(row.advanceAmount ?? 0),
                          tenureMonths: Number(row.tenureMonths ?? 0),
                          monthlyInstallmentAmount: Number(row.monthlyInstallmentAmount ?? 0),
                          formFee: Number(row.formFee ?? row.processingFee ?? 1500),
                          lateFee: Number(row.lateFee ?? 0),
                          notes: row.notes,
                          active: Boolean(row.active),
                        });
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      size="small"
                      onClick={() => {
                        setCopyingPlan(row);
                        copyPlanForm.setFieldsValue({ targetMode: "SIBLING_VARIANTS", targetModelIds: [], modelGroupKeys: [] });
                      }}
                    >
                      Copy
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Card>
      )}
      {canManageModelMaster && (
      <Card title="Model Master">
        <Form form={modelForm} layout="vertical" onFinish={(v: any) => addModel.mutate(v)} initialValues={{ colorOptions: "RED", exFactoryPrice: 0, advanceTax: 0, nevLevy: 0, horsePower: 0, weight: 0, dvrsCharges: 0 }} onFinishFailed={() => message.error("Fill required model fields") }>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="modelCode" label="Model Code" rules={[{ required: true }]}><Input placeholder="CB150F-BLACK-2026" /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="name" label="Model Name" rules={[{ required: true }]}><Input placeholder="CB150F" /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="variant" label="Variant"><Input placeholder="BLACK" /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="colorOptions" label="Colors (comma separated)" rules={[{ required: true }]}><Input placeholder="BLACK, RED" /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="salePrice" label="Suggested Price (MRP)" rules={[{ required: true, message: "Suggested price is required" }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="costPrice" label="Dealer Booking Price (Cost)" rules={[{ required: true, message: "Dealer booking price is required" }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6} style={{ display: "flex", alignItems: "end" }}><Button type="primary" htmlType="submit" loading={addModel.isPending}>Add Model</Button></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="exFactoryPrice" label="Ex Factory Price"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item label="Sales Tax"><InputNumber disabled value={Math.round(Number(modelForm.getFieldValue("exFactoryPrice") ?? 0) * 0.18)} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="advanceTax" label="Advance Tax"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="nevLevy" label="NEV Levy"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="horsePower" label="Horse Power"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="weight" label="Weight"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={6}><Form.Item name="dvrsCharges" label="DVRS Charges"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
        </Form>
        <Divider />
        <Table
          rowKey="id"
          size="small"
          dataSource={models ?? []}
          columns={[
            { title: "Code", dataIndex: "modelCode" },
            { title: "Name", dataIndex: "name" },
            { title: "Variant", dataIndex: "variant" },
            { title: "In Stock", dataIndex: "inStockCount", render: (value: any) => Number(value ?? 0) },
            { title: "Reserved", dataIndex: "reservedCount", render: (value: any) => Number(value ?? 0) },
            { title: "Suggested (MRP)", dataIndex: "suggestedPrice" },
            { title: "Dealer Booking (Cost)", dataIndex: "dealerBookingPrice" },
            { title: "Ex Factory", dataIndex: "exFactoryPrice" },
            { title: "Sales Tax", dataIndex: "salesTax" },
            { title: "Adv Tax", dataIndex: "advanceTax" },
            { title: "NEV Levy", dataIndex: "nevLevy" },
            { title: "HP", dataIndex: "horsePower" },
            { title: "Weight", dataIndex: "weight" },
            { title: "DVRS", dataIndex: "dvrsCharges" },
            {
              title: "Action",
              render: (_: any, r: any) => (
                <Button
                  size="small"
                  onClick={() => {
                    setEditingModel(r);
                    editModelForm.setFieldsValue({
                      id: r.id,
                      modelCode: r.modelCode,
                      name: r.name,
                      variant: r.variant,
                      colorOptions: Array.isArray(r.colorOptions) ? r.colorOptions.join(", ") : "",
                      salePrice: Number(r.suggestedPrice ?? r.salePrice ?? 0),
                      costPrice: Number(r.dealerBookingPrice ?? r.costPrice ?? 0),
                      exFactoryPrice: Number(r.exFactoryPrice ?? 0),
                      advanceTax: Number(r.advanceTax ?? 0),
                      nevLevy: Number(r.nevLevy ?? 0),
                      horsePower: Number(r.horsePower ?? 0),
                      weight: Number(r.weight ?? 0),
                      dvrsCharges: Number(r.dvrsCharges ?? 0),
                    });
                  }}
                >
                  Edit
                </Button>
              ),
            },
          ]}
        />
      </Card>
      )}
      <Modal
        title="Update Model"
        open={!!editingModel}
        onCancel={() => setEditingModel(null)}
        onOk={() => editModelForm.submit()}
        confirmLoading={updateModel.isPending}
        width={900}
      >
        <Form form={editModelForm} layout="vertical" onFinish={(v: any) => updateModel.mutate(v)}>
          <Form.Item name="id" hidden><Input /></Form.Item>
          <Row gutter={12}>
            <Col xs={24} md={8}><Form.Item name="modelCode" label="Model Code" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="name" label="Model Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="variant" label="Variant"><Input /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={8}><Form.Item name="colorOptions" label="Colors (comma separated)" rules={[{ required: true }]}><Input /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="salePrice" label="Suggested Price (MRP)" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={8}><Form.Item name="costPrice" label="Dealer Booking Price (Cost)" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={4}><Form.Item name="exFactoryPrice" label="Ex Factory"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item label="Sales Tax"><InputNumber disabled value={Math.round(Number(editModelForm.getFieldValue("exFactoryPrice") ?? 0) * 0.18)} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item name="advanceTax" label="Advance Tax"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item name="nevLevy" label="NEV Levy"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item name="horsePower" label="HP"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
            <Col xs={24} md={4}><Form.Item name="weight" label="Weight"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
          <Row gutter={12}>
            <Col xs={24} md={6}><Form.Item name="dvrsCharges" label="DVRS Charges"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
          </Row>
        </Form>
      </Modal>
      {canManageInstallmentPackages && (
        <Modal
          title="Update Installment Package"
          open={!!editingPlan}
          onCancel={() => {
            setEditingPlan(null);
            editPlanForm.resetFields();
          }}
          onOk={() => editPlanForm.submit()}
          confirmLoading={updateInstallmentPlan.isPending}
          width={920}
        >
          <Form form={editPlanForm} layout="vertical" onFinish={(values: any) => updateInstallmentPlan.mutate(values)} onFinishFailed={() => message.error("FIX THE HIGHLIGHTED INSTALLMENT PACKAGE FIELDS")}>
            <Form.Item name="id" hidden><Input /></Form.Item>
            <Row gutter={12}>
              <Col xs={24} md={6}>
                <Form.Item name="modelId" label="Model Variant">
                  <Select
                    disabled
                    options={(models ?? []).map((model: any) => ({
                      value: model.id,
                      label: `${getModelDisplayName(model)} | PKR ${formatWholeAmount(Number(model.suggestedPrice ?? model.salePrice ?? 0))}`,
                    }))}
                  />
                </Form.Item>
              </Col>
              <Col xs={24} md={6}><Form.Item name="planName" label="Package Name"><Input /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="advanceAmount" label="Advance" rules={[{ required: true }]}><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="tenureMonths" label="Tenure" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="monthlyInstallmentAmount" label="Monthly Installment" rules={[{ required: true }]}><InputNumber min={1} style={{ width: "100%" }} /></Form.Item></Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={4}><Form.Item name="formFee" label="Form Fee"><InputNumber disabled value={1500} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={4}><Form.Item name="lateFee" label="Late Fee"><InputNumber min={0} style={{ width: "100%" }} /></Form.Item></Col>
              <Col xs={24} md={10}><Form.Item name="notes" label="Notes"><Input /></Form.Item></Col>
              <Col xs={24} md={6}><Form.Item name="active" label="Active" valuePropName="checked"><Checkbox>Keep this package active</Checkbox></Form.Item></Col>
            </Row>
          </Form>
        </Modal>
      )}
      {canManageInstallmentPackages && (
        <Modal
          title={copyingPlan ? `Copy Installment Package - ${copyingPlan.planName ?? `${copyingPlan.tenureMonths} MONTHS`}` : "Copy Installment Package"}
          open={!!copyingPlan}
          onCancel={() => {
            setCopyingPlan(null);
            copyPlanForm.resetFields();
          }}
          onOk={() => copyPlanForm.submit()}
          confirmLoading={copyInstallmentPlan.isPending}
          okText="Copy Package"
          width={860}
        >
          <Form form={copyPlanForm} layout="vertical" onFinish={submitCopyInstallmentPlan} initialValues={{ targetMode: "SIBLING_VARIANTS" }}>
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 16 }}
              message={
                copyingPlan
                  ? `SOURCE: ${getModelDisplayName(copyingPlan.model)} | ${copyingPlan.planName ?? `${copyingPlan.tenureMonths} MONTHS`} | PKR ${formatAmount(Number(copyingPlan.monthlyInstallmentAmount ?? 0))} MONTHLY`
                  : "Choose where to copy this package"
              }
            />
            <Form.Item name="targetMode" label="Copy To" rules={[{ required: true }]}>
              <Select
                options={[
                  { value: "SIBLING_VARIANTS", label: "ALL OTHER VARIANTS OF SAME MODEL" },
                  { value: "BASE_MODELS", label: "SELECT MODELS (ALL THEIR VARIANTS)" },
                  { value: "SELECT_VARIANTS", label: "ADVANCED: SPECIFIC VARIANTS" },
                  { value: "ALL_MODELS", label: "ALL OTHER MODELS" },
                ]}
              />
            </Form.Item>
            {copyTargetMode === "BASE_MODELS" ? (
              <Space direction="vertical" style={{ width: "100%" }}>
                <Form.Item name="modelGroupKeys" label="Models" rules={[{ required: true }]}>
                  <Select
                    mode="multiple"
                    showSearch
                    maxTagCount="responsive"
                    optionFilterProp="label"
                    options={installmentPackageGroupOptions.filter((option: any) => String(option.value ?? "").trim().toUpperCase() !== String(getModelBaseName(copyingPlan?.model)).trim().toUpperCase())}
                    placeholder="SELECT MODELS TO RECEIVE THIS SAME PACKAGE"
                  />
                </Form.Item>
                <Space wrap>
                  <Button size="small" onClick={() => copyPlanForm.setFieldValue("modelGroupKeys", installmentPackageGroupOptions.filter((option: any) => String(option.value ?? "").trim().toUpperCase() !== String(getModelBaseName(copyingPlan?.model)).trim().toUpperCase()).map((option: any) => option.value))}>Select All Models</Button>
                  <Button size="small" onClick={() => copyPlanForm.setFieldValue("modelGroupKeys", [])}>Clear</Button>
                </Space>
              </Space>
            ) : copyTargetMode === "SELECT_VARIANTS" ? (
              <Form.Item name="targetModelIds" label="Copy To Model Variants" rules={[{ required: true }]}>
                <Select
                  mode="multiple"
                  showSearch
                  maxTagCount="responsive"
                  optionFilterProp="label"
                  options={copyInstallmentPackageModelOptions}
                  placeholder="SELECT ONE OR MORE TARGET VARIANTS"
                />
              </Form.Item>
            ) : copyTargetMode === "ALL_MODELS" ? (
              <Alert type="info" showIcon message={`THIS PACKAGE WILL BE COPIED TO ALL OTHER ACTIVE MODEL VARIANTS (${copyTargetCount})`} />
            ) : (
              <Alert type="info" showIcon message={`THIS PACKAGE WILL BE COPIED TO ALL OTHER VARIANTS OF THE SAME MODEL (${copyTargetCount})`} />
            )}
            <Space wrap size={[8, 8]}>
              <Tag color="green">{`TARGET VARIANTS: ${copyTargetCount}`}</Tag>
              <Text type="secondary">NORMAL FLOW: COPY TO SAME-MODEL VARIANTS OR TO FULL SELECTED MODELS, WITHOUT CHOOSING EACH VARIANT ONE BY ONE.</Text>
            </Space>
          </Form>
        </Modal>
      )}
      {isAdmin && (
        <Modal
          title={editingUser ? `Edit User - ${editingUser.name}` : "Add User"}
          open={userModalOpen}
          onCancel={() => {
            setEditingUser(null);
            setUserModalOpen(false);
            userForm.resetFields();
          }}
          onOk={() => userForm.submit()}
          confirmLoading={saveUser.isPending}
          okText={editingUser ? "Update User" : "Save User"}
          width={760}
        >
          <Form
            form={userForm}
            layout="vertical"
            onFinish={(values: any) => saveUser.mutate(values)}
            initialValues={{ active: true, featureAccess: ["pos"] }}
          >
            <Row gutter={12}>
              <Col xs={24} md={12}><Form.Item name="fullName" label="Full Name" rules={[{ required: true }]}><Input /></Form.Item></Col>
              <Col xs={24} md={12}><Form.Item name="roleId" label="Role" rules={[{ required: true }]}><Select options={(roles ?? []).map((role: any) => ({ label: role.name, value: role.id }))} /></Form.Item></Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={12}><Form.Item name="username" label="Username" rules={[{ required: true }, { min: 3 }]}><Input /></Form.Item></Col>
              <Col xs={24} md={12}><Form.Item name="email" label="Email" rules={[{ required: true }, { type: "email" }]}><Input /></Form.Item></Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} md={12}>
                <Form.Item
                  name="password"
                  label={editingUser ? "Password (Optional)" : "Password"}
                  rules={editingUser ? [{ min: 6, message: "Password must be at least 6 characters" }] : [{ required: true }, { min: 6, message: "Password must be at least 6 characters" }]}
                >
                  <Input.Password autoComplete="new-password" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}><Form.Item name="active" label="Active" valuePropName="checked"><Checkbox>Allow login for this user</Checkbox></Form.Item></Col>
            </Row>
            <Form.Item name="featureAccess" label="Enabled Features" rules={[{ required: true, message: "Select at least one feature" }]}>
              <Checkbox.Group options={accessOptions} />
            </Form.Item>
          </Form>
        </Modal>
      )}
    </Space>
  );
}







