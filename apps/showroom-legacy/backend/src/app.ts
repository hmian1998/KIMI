// @ts-nocheck
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import multer from "multer";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import XLSX from "xlsx";
import { z } from "zod";
import { PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "./prisma.js";
import { requireAuth, requireFeatureAccess, requireRole, signToken } from "./auth.js";
import {
  ensureSystemBackupConfig,
  getSystemBackupArchiveById,
  getSystemBackupOverview,
  importSystemBackupArchiveFromFile,
  restoreSystemBackupArchive,
  runSystemBackup,
  saveSystemBackupConfig,
} from "./backup.js";
import {
  RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS,
  buildA5Pdf,
  buildReceiptVoucherPdf,
  generateTemplatePdf,
  receiptVoucherTemplateExists,
  renderReceiptVoucherPreviewHtml,
  resolveReceiptVoucherTemplateRecord,
  resolveTenantPrintSettings,
  listReceiptVoucherTemplateRecords,
} from "./print.js";
import { nextDocNumber, pakDate } from "./utils.js";
import { processDueReminders } from "./reminders.js";
import { allocateSTCPayment, calculateSTCPlan, withOverdue } from "./stc.js";

const MAX_UPLOAD_FILE_SIZE_BYTES = 1 * 1024 * 1024;
const configuredBackupUploadLimitMb = Number(process.env.BACKUP_UPLOAD_LIMIT_MB ?? 2048);
const MAX_BACKUP_UPLOAD_FILE_SIZE_BYTES = Math.max(64, Number.isFinite(configuredBackupUploadLimitMb) ? configuredBackupUploadLimitMb : 2048) * 1024 * 1024;
const BACKUP_UPLOAD_TMP_ROOT = path.resolve(process.cwd(), "storage", "backups", "_upload-tmp");
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_FILE_SIZE_BYTES },
});
const backupUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      try {
        fsSync.mkdirSync(BACKUP_UPLOAD_TMP_ROOT, { recursive: true });
        cb(null, BACKUP_UPLOAD_TMP_ROOT);
      } catch (error: any) {
        cb(error, BACKUP_UPLOAD_TMP_ROOT);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(String(file.originalname ?? "")).toLowerCase() || ".backup";
      cb(null, `${Date.now()}-${randomUUID()}${ext}`);
    },
  }),
  limits: { fileSize: MAX_BACKUP_UPLOAD_FILE_SIZE_BYTES },
});
const app = express();
const DEMO_MODE = process.env.DEMO_MODE === "true";
const LOCAL_UPLOAD_ROOT = path.resolve(process.cwd(), "storage", "uploads");

app.use(cors());
app.use(express.json({ limit: "8mb" }));
app.use((req, res, next) => {
  const noStoreTargets = [
    req.path.startsWith("/print/"),
    req.path.startsWith("/print-designer/templates/"),
    req.path === "/files/content",
  ];
  if (noStoreTargets.some(Boolean)) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.setHeader("Surrogate-Control", "no-store");
  }
  next();
});

const ALL_NAV_ACCESS = ["pos", "bookings", "customers", "inventory", "purchases", "quotations", "corporate", "installments", "dvrs", "payments", "expenses", "daily", "reports", "designer", "settings"] as const;
const FEATURE_STC_ACCESS = "STC_ACCESS";
const FEATURE_INSTALLMENT_PACKAGE_MASTER = "INSTALLMENT_PACKAGE_MASTER";
const USER_FEATURE_ACCESS = [...ALL_NAV_ACCESS, FEATURE_STC_ACCESS, FEATURE_INSTALLMENT_PACKAGE_MASTER] as const;
const ERP_JWT_SECRET = process.env.ERP_JWT_SECRET ?? "";
const ALLOW_LEGACY_SHOWROOM_LOGIN = process.env.ALLOW_LEGACY_SHOWROOM_LOGIN === "true";
const SALES_CASH_ACCOUNT = "Shaban Cash Drawer";
const ADMIN_CASH_ACCOUNT = "Admin Cash Drawer";
const NON_CASH_SETTLEMENT_ACCOUNT = "Bank / Non-Cash";

function normalizeFeatureAccess(values: unknown) {
  const incoming = Array.isArray(values) ? values : [];
  return Array.from(
    new Set(
      incoming
        .map((value) => String(value ?? "").trim())
        .filter((value): value is (typeof USER_FEATURE_ACCESS)[number] => USER_FEATURE_ACCESS.includes(value as any)),
    ),
  );
}

function hasFeatureAccess(auth: { role?: string; featureAccess?: string[] } | undefined, featureKey: string) {
  if (!auth) return false;
  return auth.role === "Admin" || (auth.featureAccess ?? []).includes(featureKey);
}

function normalizedAuthRole(auth: { role?: string } | undefined) {
  return String(auth?.role ?? "").trim().toLowerCase();
}

function normalizedAuthUsername(auth: { username?: string; userId?: string; role?: string; name?: string } | undefined) {
  const direct = String(auth?.username ?? "").trim().toLowerCase();
  if (direct) return direct;
  const displayName = String(auth?.name ?? "").trim().toLowerCase();
  if (displayName === "shaban") return "shaban";
  const userId = String(auth?.userId ?? "").trim().toLowerCase();
  if (userId.startsWith("demo-")) return userId.slice(5);
  return "";
}

function canManageModelMaster(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthRole(auth) === "admin" || normalizedAuthUsername(auth) === "shaban";
}

function canVerifyInstallmentApplication(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthRole(auth) === "admin" || normalizedAuthUsername(auth) === "shaban";
}

function canAllocateInstallmentApplication(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthUsername(auth) === "shaban";
}

function canControlSalesCashDrawer(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthUsername(auth) === "shaban";
}

function canManageDailyAccounting(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthRole(auth) === "admin" || normalizedAuthUsername(auth) === "shaban";
}

function canSearchSalesInvoices(auth: { username?: string; userId?: string; role?: string; featureAccess?: string[] } | undefined) {
  const role = normalizedAuthRole(auth);
  return role === "admin" || role === "operations" || role === "sales manager" || role === "accounts" || hasFeatureAccess(auth, "pos");
}

function canSearchCorporateInvoices(auth: { username?: string; userId?: string; role?: string; featureAccess?: string[] } | undefined) {
  const role = normalizedAuthRole(auth);
  return role === "admin" || role === "accounts" || role === "corporate" || hasFeatureAccess(auth, "corporate");
}

function canRequestSalesReturn(auth: { username?: string; userId?: string; role?: string; featureAccess?: string[] } | undefined) {
  return canSearchSalesInvoices(auth);
}

function canApproveSalesReturn(auth: { username?: string; userId?: string; role?: string } | undefined) {
  return normalizedAuthRole(auth) === "admin";
}

function canCompleteSalesReturnSettlement(auth: { username?: string; userId?: string; role?: string } | undefined, method?: PaymentMethod | string | null) {
  const normalizedMethod = String(method ?? "").trim().toUpperCase();
  if (!normalizedMethod || normalizedMethod === PaymentMethod.CASH) {
    return canControlSalesCashDrawer(auth);
  }
  return normalizedAuthRole(auth) === "admin" || canControlSalesCashDrawer(auth);
}

function settlementAccountForMethod(method: PaymentMethod | string | null | undefined) {
  return String(method ?? "").trim().toUpperCase() === PaymentMethod.CASH ? SALES_CASH_ACCOUNT : NON_CASH_SETTLEMENT_ACCOUNT;
}

function normalizeDailyBalanceAccountName(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw) return SALES_CASH_ACCOUNT;
  const upper = raw.toUpperCase();
  if (upper === "CASH") return SALES_CASH_ACCOUNT;
  if (upper === "ADMIN CASH" || upper === ADMIN_CASH_ACCOUNT.toUpperCase()) return ADMIN_CASH_ACCOUNT;
  return raw;
}

function assertSalesCashDrawerAccess(
  auth: { username?: string; userId?: string; role?: string } | undefined,
  method: PaymentMethod | string | null | undefined,
  contextLabel: string,
) {
  if (String(method ?? "").trim().toUpperCase() !== PaymentMethod.CASH) {
    return null;
  }
  if (canControlSalesCashDrawer(auth)) {
    return null;
  }
  return `${contextLabel} can only be posted from Shaban login because the live cash drawer is handled by Shaban only`;
}

function scopedExpenseDepartmentForAuth(auth: { role?: string } | undefined) {
  const role = normalizedAuthRole(auth);
  if (role === "installments") return "Installment";
  if (role === "corporate") return "Corporate";
  return null;
}

function enforceReportScope(
  auth: { role?: string } | undefined,
  scope: "sales" | "installments" | "corporate" | "profit-loss" | "receivables" | "second-hand" | "expenses",
) {
  const role = normalizedAuthRole(auth);
  if (role === "admin" || role === "operations" || role === "accounts") return null;
  if (role === "installments") {
    return scope === "installments" || scope === "expenses" ? null : "Installment user can only access installment reports";
  }
  if (role === "corporate") {
    return scope === "corporate" || scope === "expenses" ? null : "Corporate user can only access corporate reports";
  }
  if (role === "sales manager") {
    return ["sales", "profit-loss", "receivables", "second-hand"].includes(scope) ? null : "Sales user can only access sales reports";
  }
  return null;
}

function userResponseShape(user: any) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    name: user.fullName,
    role: user.role?.name ?? "",
    active: Boolean(user.active),
    featureAccess: normalizeFeatureAccess(user.featureAccess),
  };
}

const demoModels = [
  { id: "m1", name: "CD70 - RED", modelCode: "CD70-RED-2025", salePrice: 159900, costPrice: 134237, colorOptions: ["RED"], dvrsCharges: 7500, dealerBookingPrice: 151742, salesTax: 24163, advanceTax: 18, nevLevy: 1500, horsePower: 72, weight: 82, active: true },
  { id: "m2", name: "CD70 - BLACK", modelCode: "CD70-BLACK-2025", salePrice: 159900, costPrice: 134237, colorOptions: ["BLACK"], dvrsCharges: 7500, dealerBookingPrice: 151742, salesTax: 24163, advanceTax: 18, nevLevy: 1500, horsePower: 72, weight: 82, active: true },
  { id: "m3", name: "CD70 - BLUE", modelCode: "CD70-BLUE-2025", salePrice: 159900, costPrice: 134237, colorOptions: ["BLUE"], dvrsCharges: 7500, dealerBookingPrice: 151742, salesTax: 24163, advanceTax: 18, nevLevy: 1500, horsePower: 72, weight: 82, active: true },
  { id: "m4", name: "CD DREAM - RED", modelCode: "CDDREAM-RED-2025", salePrice: 170900, costPrice: 143471, colorOptions: ["RED"], dvrsCharges: 7700, dealerBookingPrice: 161958, salesTax: 25826, advanceTax: 18, nevLevy: 1603, horsePower: 72, weight: 82, active: true },
  { id: "m5", name: "CD DREAM - BLACK", modelCode: "CDDREAM-BLACK-2025", salePrice: 170900, costPrice: 143471, colorOptions: ["BLACK"], dvrsCharges: 7700, dealerBookingPrice: 161958, salesTax: 25826, advanceTax: 18, nevLevy: 1603, horsePower: 72, weight: 82, active: true },
  { id: "m6", name: "CD DREAM - SILVER", modelCode: "CDDREAM-SILVER-2025", salePrice: 170900, costPrice: 143471, colorOptions: ["SILVER"], dvrsCharges: 7700, dealerBookingPrice: 161958, salesTax: 25826, advanceTax: 18, nevLevy: 1603, horsePower: 72, weight: 82, active: true },
  { id: "m7", name: "PRIDOR - RED", modelCode: "PRIDOR-RED-2025", salePrice: 211900, costPrice: 177888, colorOptions: ["RED"], dvrsCharges: 8000, dealerBookingPrice: 201158, salesTax: 32021, advanceTax: 18, nevLevy: 1991, horsePower: 97, weight: 96, active: true },
  { id: "m8", name: "PRIDOR - BLACK", modelCode: "PRIDOR-BLACK-2025", salePrice: 211900, costPrice: 177888, colorOptions: ["BLACK"], dvrsCharges: 8000, dealerBookingPrice: 201158, salesTax: 32021, advanceTax: 18, nevLevy: 1991, horsePower: 97, weight: 96, active: true },
  { id: "m9", name: "PRIDOR - BLUE", modelCode: "PRIDOR-BLUE-2025", salePrice: 211900, costPrice: 177888, colorOptions: ["BLUE"], dvrsCharges: 8000, dealerBookingPrice: 201158, salesTax: 32021, advanceTax: 18, nevLevy: 1991, horsePower: 97, weight: 96, active: true },
  { id: "m10", name: "CG125 - RED", modelCode: "CG125-RED-2025", salePrice: 238500, costPrice: 200216, colorOptions: ["RED"], dvrsCharges: 8500, dealerBookingPrice: 226765, salesTax: 36040, advanceTax: 18, nevLevy: 2244, horsePower: 124, weight: 99, active: true },
  { id: "m11", name: "CG125 - BLACK", modelCode: "CG125-BLACK-2025", salePrice: 238500, costPrice: 200216, colorOptions: ["BLACK"], dvrsCharges: 8500, dealerBookingPrice: 226765, salesTax: 36040, advanceTax: 18, nevLevy: 2244, horsePower: 124, weight: 99, active: true },
  { id: "m12", name: "CG125 - BLUE", modelCode: "CG125-BLUE-2025", salePrice: 238500, costPrice: 200216, colorOptions: ["BLUE"], dvrsCharges: 8500, dealerBookingPrice: 226765, salesTax: 36040, advanceTax: 18, nevLevy: 2244, horsePower: 124, weight: 99, active: true },
  { id: "m13", name: "CG125 SELF SPECIAL EDITION - RED", modelCode: "CG125SE-RED-2025", salePrice: 286900, costPrice: 240849, colorOptions: ["RED"], dvrsCharges: 9000, dealerBookingPrice: 272631, salesTax: 43354, advanceTax: 18, nevLevy: 2697, horsePower: 124, weight: 108, active: true },
  { id: "m14", name: "CG125 SELF SPECIAL EDITION - BLACK", modelCode: "CG125SE-BLACK-2025", salePrice: 286900, costPrice: 240849, colorOptions: ["BLACK"], dvrsCharges: 9000, dealerBookingPrice: 272631, salesTax: 43354, advanceTax: 18, nevLevy: 2697, horsePower: 124, weight: 108, active: true },
  { id: "m15", name: "CG125S GOLD - RED", modelCode: "CG125SGOLD-RED-2025", salePrice: 296900, costPrice: 249250, colorOptions: ["RED"], dvrsCharges: 9000, dealerBookingPrice: 281406, salesTax: 44866, advanceTax: 18, nevLevy: 2784, horsePower: 124, weight: 108, active: true },
  { id: "m16", name: "CG125S GOLD - BLACK", modelCode: "CG125SGOLD-BLACK-2025", salePrice: 296900, costPrice: 249250, colorOptions: ["BLACK"], dvrsCharges: 9000, dealerBookingPrice: 281406, salesTax: 44866, advanceTax: 18, nevLevy: 2784, horsePower: 124, weight: 108, active: true },
  { id: "m17", name: "CB125F SPECIAL EDITION - RED", modelCode: "CB125FSE-RED-2025", salePrice: 396900, costPrice: 333205, colorOptions: ["RED"], dvrsCharges: 9500, dealerBookingPrice: 375781, salesTax: 59978, advanceTax: 18, nevLevy: 3717, horsePower: 124, weight: 122, active: true },
  { id: "m18", name: "CB125F SPECIAL EDITION - BLACK", modelCode: "CB125FSE-BLACK-2025", salePrice: 396900, costPrice: 333205, colorOptions: ["BLACK"], dvrsCharges: 9500, dealerBookingPrice: 375781, salesTax: 59978, advanceTax: 18, nevLevy: 3717, horsePower: 124, weight: 122, active: true },
  { id: "m19", name: "CB125F SPECIAL EDITION - BLUE", modelCode: "CB125FSE-BLUE-2025", salePrice: 396900, costPrice: 333205, colorOptions: ["BLUE"], dvrsCharges: 9500, dealerBookingPrice: 375781, salesTax: 59978, advanceTax: 18, nevLevy: 3717, horsePower: 124, weight: 122, active: true },
  { id: "m20", name: "CB125F SPECIAL EDITION - WHITE", modelCode: "CB125FSE-WHITE-2025", salePrice: 396900, costPrice: 333205, colorOptions: ["WHITE"], dvrsCharges: 9500, dealerBookingPrice: 375781, salesTax: 59978, advanceTax: 18, nevLevy: 3717, horsePower: 124, weight: 122, active: true },
  { id: "m21", name: "CB150F - RED", modelCode: "CB150F-RED-2025", salePrice: 499900, costPrice: 419677, colorOptions: ["RED"], dvrsCharges: 10000, dealerBookingPrice: 473264, salesTax: 75542, advanceTax: 18, nevLevy: 4681, horsePower: 150, weight: 124, active: true },
  { id: "m22", name: "CB150F - BLACK", modelCode: "CB150F-BLACK-2025", salePrice: 499900, costPrice: 419677, colorOptions: ["BLACK"], dvrsCharges: 10000, dealerBookingPrice: 473264, salesTax: 75542, advanceTax: 18, nevLevy: 4681, horsePower: 150, weight: 124, active: true },
  { id: "m23", name: "CB150F - SILVER", modelCode: "CB150F-SILVER-2025", salePrice: 503900, costPrice: 423033, colorOptions: ["SILVER"], dvrsCharges: 10000, dealerBookingPrice: 477118, salesTax: 76147, advanceTax: 18, nevLevy: 4720, horsePower: 150, weight: 124, active: true },
  { id: "m24", name: "CB150F - BLUE", modelCode: "CB150F-BLUE-2025", salePrice: 503900, costPrice: 423033, colorOptions: ["BLUE"], dvrsCharges: 10000, dealerBookingPrice: 477118, salesTax: 76147, advanceTax: 18, nevLevy: 4720, horsePower: 150, weight: 124, active: true },
  { id: "m25", name: "CG150 - RED", modelCode: "CG150-RED-2025", salePrice: 449900, costPrice: 377681, colorOptions: ["RED"], dvrsCharges: 10000, dealerBookingPrice: 428294, salesTax: 67983, advanceTax: 18, nevLevy: 4236, horsePower: 150, weight: 124, active: true },
  { id: "m26", name: "CG150 - GREEN", modelCode: "CG150-GREEN-2025", salePrice: 459900, costPrice: 386074, colorOptions: ["GREEN"], dvrsCharges: 10000, dealerBookingPrice: 437880, salesTax: 69494, advanceTax: 18, nevLevy: 4332, horsePower: 150, weight: 124, active: true },
  { id: "m27", name: "CG150 - 2TONE", modelCode: "CG150-2TONE-2025", salePrice: 459900, costPrice: 386074, colorOptions: ["2TONE"], dvrsCharges: 10000, dealerBookingPrice: 437880, salesTax: 69494, advanceTax: 18, nevLevy: 4332, horsePower: 150, weight: 124, active: true },
  { id: "m28", name: "ICON-e - RED", modelCode: "ICONE-RED-2025", salePrice: 419900, costPrice: 415742, colorOptions: ["RED"], dvrsCharges: 9000, dealerBookingPrice: 400499, salesTax: 4158, advanceTax: 18, nevLevy: 0, horsePower: 2, weight: 87, active: true },
  { id: "m29", name: "ICON-e - BLACK", modelCode: "ICONE-BLACK-2025", salePrice: 419900, costPrice: 415742, colorOptions: ["BLACK"], dvrsCharges: 9000, dealerBookingPrice: 400499, salesTax: 4158, advanceTax: 18, nevLevy: 0, horsePower: 2, weight: 87, active: true },
  { id: "m30", name: "ICON-e - WHITE", modelCode: "ICONE-WHITE-2025", salePrice: 419900, costPrice: 415742, colorOptions: ["WHITE"], dvrsCharges: 9000, dealerBookingPrice: 400499, salesTax: 4158, advanceTax: 18, nevLevy: 0, horsePower: 2, weight: 87, active: true },
];
const demoCustomers = [
  { id: "c1", name: "Ali Raza", cnic: "35202-1234567-1", contactNumber: "0300-1112233", permanentAddress: "Faisalabad", customerType: "Individual" },
  { id: "c2", name: "Naeem Traders", cnic: "32700-9988776-5", contactNumber: "0321-4455667", permanentAddress: "Faisalabad", customerType: "Company" },
];
const demoCorporateAccounts: any[] = [
  { id: "co1", companyName: "Faisalabad Textile Group", contactPerson: "Naveed Ahmad", cnicOrNtn: "1234567-8", address: "Canal Road, Faisalabad", phone: "0300-1234567" },
];
let demoPoSeq = 2;
let demoDoSeq = 2;
const demoPurchaseOrders: any[] = [
  {
    id: "po1",
    poNumber: "PO-1",
    status: "PARTIALLY_RECEIVED",
    items: [{ id: "poi1", quantity: 10, modelId: "m1", model: demoModels[0] }],
    deliveryOrders: [{ id: "do1", doNumber: "DO-1", locked: false, confirmed: false, receivingUnits: [{ id: "ru1" }] }],
  },
];
const demoCorporateSales: any[] = [
  {
    id: "cor1",
    requestNumber: "CORP-1",
    corporateAccount: { companyName: "Faisalabad Textile Group" },
    poNumber: "PO-C1",
    status: "SUBMITTED_TO_AHL",
    discount: 0,
    grossAmount: 0,
    netAmount: 0,
  },
];
let demoCorpSeq = 2;

const expenseStore: any[] = [];
let expenseSeq = 1;
const dailyBooksStore: any[] = [];
const dailyVoucherStore: any[] = [];
let dailyVoucherSeq = 1;

const stcSchedulesStore: Array<{
  id: string;
  purchaseOrderId: string;
  installmentNo: number;
  dueDate: string;
  amount: number;
  status: "PENDING" | "PAID" | "OVERDUE";
  paidAmount: number;
  paidAt?: string;
}> = [];
const stcPaymentsStore: Array<{
  id: string;
  purchaseOrderId: string;
  paymentDate: string;
  amount: number;
  method: string;
  reference?: string;
  notes?: string;
  createdAt: string;
}> = [];
const stcAuditStore: Array<{
  id: string;
  purchaseOrderId?: string;
  entityType: string;
  entityId: string;
  action: string;
  reason?: string;
  oldValue?: unknown;
  newValue?: unknown;
  userId?: string;
  createdAt: string;
}> = [];
let stcSeq = 1;

const CNIC_REGEX = /^\d{5}-\d{7}-\d$/;
const NTN_REGEX = /^\d{7}-\d$/;
const CONTACT_REGEX = /^\d{4}-\d{7}$/;
const PAYMENT_REFERENCE_PREFIX = "PAYMENT::";
const DAILY_BOOK_STATUSES = ["WORKING", "OFF_DAY"] as const;
const DAILY_VOUCHER_SECTIONS = ["MMM", "SMH", "SMH Monthly", "Atlas Honda LTD", "Workshop", "Credit & Advances", "DVRS", "Expense", "General"] as const;
const DAILY_VOUCHER_ENTRY_TYPES = ["RECEIPT", "PAYMENT", "TRANSFER", "ADJUSTMENT", "OPENING"] as const;
const DAILY_BALANCE_ACCOUNTS = [SALES_CASH_ACCOUNT, ADMIN_CASH_ACCOUNT, "MMM", "SMH", "Atlas Honda LTD", "Credit & Advances", "Workshop", "DVRS"] as const;
const DEFAULT_QUOTATION_INTRO = "THANK YOU FOR SELECTING GHAFFAR HONDA CENTER FOR YOUR ORGANIZATION. WE ARE PLEASED TO QUOTE OUR MOST COMPETITIVE PRICE AS UNDER:";
const DEFAULT_QUOTATION_PAYMENT_TERMS = "100% ADVANCE THROUGH PAY ORDER OR DEMAND DRAFT IN FAVOR OF ATLAS HONDA LIMITED.";
const DEFAULT_QUOTATION_DELIVERY_TERMS = "WITHIN 20 WORKING DAYS.";
const DEFAULT_QUOTATION_WARRANTY_TERMS = "MANUFACTURING DEFECT IN ENGINE PARTS IS WARRANTED FOR ONE YEAR OR 20000-KM, WHICHEVER COMES EARLIER FROM THE DATE OF SUPPLY.\nMANUFACTURING DEFECT IN BODY PARTS IS WARRANTED FOR SIX-MONTHS OR 6000-KM, WHICHEVER COMES EARLIER FROM THE DATE OF SUPPLY.\nTHREE FREE SERVICE CARDS ARE DELIVERED WITH EACH BIKE.";
const DEFAULT_QUOTATION_TAX_TERMS = "QUOTATION IS BASED ON GOVERNMENT'S EXISTING TAX STRUCTURE; ANY INCREASE THEREIN BY THE GOVERNMENT HEREIN AFTER SHALL BE ON BUYER'S ACCOUNT.\nAHL IS 100% TAX EXEMPTED SO ZERO WITHHOLDING TAX OF TOTAL AMOUNT WILL BE LEVIED ON THE TRANSACTION WHICH WILL BE PAID BY THE BUYER.";
const DEFAULT_QUOTATION_EXEMPTION_NOTE = "WE ARE EXEMPTED FROM INCOME TAX DEDUCTION AT SOURCE";
const DEFAULT_QUOTATION_FOOTER_TITLE = "THANKING YOU,";
const DEFAULT_QUOTATION_FOOTER_SUBTITLE = "SALES DEPARTMENT, GHAFFAR HONDA CENTER";
const DEFAULT_INSTALLMENT_FORM_FEE = 1500;

function uploadSizeLimitMessage() {
  return "File size must be 1 MB or smaller";
}

function uploadSingleFile(req: express.Request, res: express.Response, next: express.NextFunction) {
  upload.single("file")(req, res, (error: any) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: uploadSizeLimitMessage() });
    }
    if (error) {
      return res.status(400).json({ message: error?.message || "File upload failed" });
    }
    next();
  });
}

function backupUploadSizeLimitMessage() {
  return `Backup package must be ${Math.round(MAX_BACKUP_UPLOAD_FILE_SIZE_BYTES / 1024 / 1024)} MB or smaller`;
}

function uploadBackupPackage(req: express.Request, res: express.Response, next: express.NextFunction) {
  backupUpload.single("file")(req, res, (error: any) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: backupUploadSizeLimitMessage() });
    }
    if (error) {
      return res.status(400).json({ message: error?.message || "Backup upload failed" });
    }
    next();
  });
}

function estimateDataUrlBytes(value: unknown) {
  const raw = String(value ?? "").trim();
  const match = raw.match(/^data:.*?;base64,([\s\S]+)$/i);
  if (!match) return 0;
  const base64 = String(match[1] ?? "").replace(/\s+/g, "");
  if (!base64) return 0;
  const padding = (base64.match(/=+$/)?.[0].length ?? 0);
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function validatePrintDesignerAssetSizes(config: any) {
  const oversizedLabels: string[] = [];
  if (estimateDataUrlBytes(config?.backgroundImageUrl) > MAX_UPLOAD_FILE_SIZE_BYTES) {
    oversizedLabels.push("Background image");
  }
  const logos = Array.isArray(config?.logos) ? config.logos : [];
  logos.forEach((logo: any, index: number) => {
    if (estimateDataUrlBytes(logo?.url) > MAX_UPLOAD_FILE_SIZE_BYTES) {
      oversizedLabels.push(`Image element ${index + 1}`);
    }
  });
  if (oversizedLabels.length === 0) return null;
  const joined = oversizedLabels.join(", ");
  return `${joined} must be 1 MB or smaller`;
}

function receiptVoucherTemplateKeyForEntity(entity: string, options?: { saleFormat?: string; stcType?: string }) {
  if (entity === "sale" && (!options?.saleFormat || options.saleFormat === "invoice")) return "sale-invoice";
  if (entity === "booking") return "booking-receipt";
  if (entity === "payment") return "payment-receipt";
  if (entity === "dvrs") return "dvrs-receipt";
  if (entity === "installment-agreement" || entity === "installment-checklist" || entity === "installment-settlement") return "installment-document";
  if (entity === "purchase-order") return "purchase-order";
  if (entity === "delivery-order") return "delivery-order";
  if (entity === "secondhand-purchase") return "secondhand-purchase";
  if (entity === "secondhand-sale") return "secondhand-sale";
  if (entity === "corporate-sale") return "corporate-order";
  if (entity === "corporate-invoice") return "corporate-order";
  if (entity === "stc") return "stc-document";
  return null;
}

function sampleReceiptVoucherPayload(templateKey: string) {
  const common = {
    printedAt: "THURSDAY, APRIL 23, 2026 2:14:28 PM",
    createdBy: "SYSTEM USER",
  };
  switch (templateKey) {
    case "sale-invoice":
      return {
        ...common,
        title: "INVOICE RECEIPT",
        docNo: "INV-320985",
        docLabel: "INVOICE #",
        date: "2026-04-23",
        customerName: "MUHAMMAD DILSHAD",
        fatherName: "CDE",
        relationType: "S/O",
        contactNumber: "0300-4834671",
        cnic: "35201-2127953-7",
        description: "BIKE CD70 CASH FROM MIAN M YOUSAF HAYAT",
        amountLabel: "AMOUNT",
        amountValue: "70000",
        lines: [
          { label: "MODEL", value: "CD70" },
          { label: "VARIANT", value: "RED" },
          { label: "ENGINE NUMBER", value: "EB1234567" },
          { label: "CHASSIS NUMBER", value: "CB1234567" },
          { label: "PAID", value: "70000" },
          { label: "REMAINING", value: "0" },
        ],
      };
    case "form-f-letter":
      return {
        ...common,
        title: "FORM F",
        docNo: "INV-320985",
        docLabel: "INVOICE #",
        date: "2026-04-23",
        customerName: "MUHAMMAD DILSHAD",
        fatherName: "CDE",
        relationType: "S/O",
        contactNumber: "0300-4834671",
        cnic: "35201-2127953-7",
        address: "KAMAHAN ROAD LAHORE",
        modelName: "CD70",
        color: "RED",
        engineNumber: "EB122773",
        chassisNumber: "Y23988",
        year: "2026",
        engineCapacity: "72",
        ownershipType: "PRIVATE",
        seatingCapacity: "02",
        fuelType: "PETROL",
        lines: [],
      };
    case "registration-letter-letter":
      return {
        ...common,
        title: "REGISTRATION LETTER",
        docNo: "INV-320985",
        docLabel: "INVOICE #",
        date: "2026-04-23",
        customerName: "MUHAMMAD DILSHAD",
        fatherName: "CDE",
        relationType: "S/O",
        contactNumber: "0300-4834671",
        cnic: "35201-2127953-7",
        year: "2026",
        refBy: "PASHA TRD (ATIF SB)",
        receivedBy: "NAEEM REF. ATIF SB",
        lines: [],
      };
    case "invoice-letter":
      return {
        ...common,
        title: "LETTER INVOICE",
        docNo: "INV-320985",
        docLabel: "INVOICE #",
        date: "2026-04-23",
        customerName: "MUHAMMAD DILSHAD",
        fatherName: "CDE",
        relationType: "S/O",
        contactNumber: "0300-4834671",
        cnic: "35201-2127953-7",
        address: "KAMAHAN ROAD LAHORE",
        modelName: "CD70",
        color: "RED",
        engineNumber: "EB122773",
        chassisNumber: "Y23988",
        year: "2026",
        invoiceNumber: "320985",
        exFactoryPrice: "135508",
        taxRate: "18",
        salesTaxAmount: "24392",
        unitTotalPrice: "159900",
        lines: [],
      };
    case "booking-receipt":
      return {
        ...common,
        title: "BOOKING RECEIPT",
        docNo: "BKG-12015",
        docLabel: "BOOKING #",
        date: "2026-04-23",
        customerName: "ALI RAZA",
        fatherName: "MUHAMMAD ASLAM",
        relationType: "S/O",
        contactNumber: "0300-1112233",
        cnic: "35202-1234567-1",
        description: "ADVANCE RECEIVED FOR CD70 BLACK",
        amountLabel: "ADVANCE",
        amountValue: "50000",
        lines: [
          { label: "MODEL", value: "CD70" },
          { label: "VARIANT", value: "BLACK" },
          { label: "TOTAL", value: "159900" },
          { label: "ADVANCE", value: "50000" },
          { label: "REMAINING", value: "109900" },
        ],
      };
    case "payment-receipt":
      return {
        ...common,
        title: "PAYMENT RECEIPT",
        docNo: "PAY-82010",
        docLabel: "RECEIPT #",
        date: "2026-04-23",
        customerName: "ABBAS HUSSAIN",
        fatherName: "KHALID HUSSAIN",
        relationType: "S/O",
        contactNumber: "0301-2223344",
        cnic: "35202-2223344-5",
        description: "INSTALLMENT RECEIPT AGAINST APP-22015",
        amountLabel: "AMOUNT",
        amountValue: "10500",
        lines: [
          { label: "METHOD", value: "CASH" },
          { label: "REFERENCE #", value: "REC-20260423" },
          { label: "BANK", value: "-" },
          { label: "OUTSTANDING", value: "215000" },
        ],
      };
    case "dvrs-receipt":
      return {
        ...common,
        title: "DVRS RECEIPT",
        docNo: "DVRS-20260421125312",
        docLabel: "DVRS #",
        date: "2026-04-23",
        customerName: "ABC",
        fatherName: "CDE",
        relationType: "S/O",
        contactNumber: "0300-3404044",
        cnic: "03940-0003030-3",
        description: "DVRS NEW CASE FOR CD70",
        amountLabel: "CHARGES",
        amountValue: "9000",
        lines: [
          { label: "MODEL", value: "CD70" },
          { label: "ENGINE", value: "EB122773" },
          { label: "CHASSIS", value: "Y23988" },
          { label: "ASSIGNED NUMBER", value: "LEA-25-1023" },
          { label: "REMAINING", value: "0" },
        ],
      };
    case "installment-document":
      return {
        ...common,
        title: "INSTALLMENT AGREEMENT",
        docNo: "APP-22015",
        docLabel: "APPLICATION #",
        date: "2026-04-23",
        customerName: "MUHAMMAD AHMAD",
        fatherName: "SHEHZAD AHMAD",
        relationType: "S/O",
        contactNumber: "0302-5557788",
        cnic: "35201-9988776-1",
        description: "INSTALLMENT FILE FOR CB125F",
        amountLabel: "BALANCE",
        amountValue: "285000",
        lines: [
          { label: "PLAN", value: "24 MONTHS / PKR 15000" },
          { label: "ADVANCE RECEIVED", value: "120000" },
          { label: "FORM FEE", value: "1500" },
          { label: "INTEREST", value: "45500" },
          { label: "OUTSTANDING BALANCE", value: "285000" },
          { label: "ALLOCATED UNIT", value: "EB778899 / CH998877" },
        ],
      };
    case "purchase-order":
      return {
        ...common,
        title: "STOCK INWARD REGISTER",
        docNo: "PO-2200978",
        docLabel: "PO #",
        date: "2026-04-23",
        description: "PURCHASE ORDER / STOCK INWARD REGISTER",
        amountLabel: "TOTAL AMOUNT",
        amountValue: "35200000",
        lines: [
          { label: "TOTAL MODELS", value: "6" },
          { label: "MODELS", value: "CD70 X 50, PRIDOR X 12, CG125 X 8" },
          { label: "STATUS", value: "PARTIALLY RECEIVED" },
        ],
      };
    case "delivery-order":
      return {
        ...common,
        title: "RECEIVING NOTE",
        docNo: "DO-2200901",
        docLabel: "DO #",
        date: "2026-04-23",
        description: "DELIVERY RECEIVING AGAINST PURCHASE ORDER PO-2200978",
        amountLabel: "RECEIVED UNITS",
        amountValue: "18",
        lines: [
          { label: "PO NUMBER", value: "PO-2200978" },
          { label: "MODELS", value: "CD70 X 12, PRIDOR X 6" },
          { label: "DATE", value: "2026-04-23" },
        ],
      };
    case "secondhand-purchase":
      return {
        ...common,
        title: "SECOND HAND PURCHASE RECEIPT",
        docNo: "SHP-1002",
        docLabel: "RECEIPT #",
        date: "2026-04-23",
        customerName: "RAO SHABBIR",
        fatherName: "GHULAM HUSSAIN",
        relationType: "S/O",
        contactNumber: "0305-2233445",
        cnic: "35201-3344556-7",
        description: "SECOND HAND PURCHASE OF CD70 BLACK",
        amountLabel: "PURCHASE PRICE",
        amountValue: "95000",
        lines: [
          { label: "ENGINE", value: "SH778899" },
          { label: "TOTAL COST", value: "99000" },
        ],
      };
    case "secondhand-sale":
      return {
        ...common,
        title: "SECOND HAND SALE INVOICE",
        docNo: "SHS-1008",
        docLabel: "INVOICE #",
        date: "2026-04-23",
        customerName: "IMRAN ALI",
        fatherName: "SHOUKAT ALI",
        relationType: "S/O",
        contactNumber: "0307-7766554",
        cnic: "35201-1234432-1",
        description: "SECOND HAND SALE OF CG125 RED",
        amountLabel: "SALE AMOUNT",
        amountValue: "178000",
        lines: [
          { label: "ENGINE", value: "CG554433" },
          { label: "REMAINING", value: "28000" },
        ],
      };
    case "corporate-order":
      return {
        ...common,
        title: "CORPORATE ORDER SUMMARY",
        docNo: "CORP-22018",
        docLabel: "REQUEST #",
        date: "2026-04-23",
        customerName: "FAISALABAD TEXTILE GROUP",
        contactNumber: "0300-1234567",
        cnic: "NTN 1234567-8",
        description: "CORPORATE ORDER SUMMARY",
        lines: [
          { label: "PO NUMBER", value: "PO-C-22018" },
          { label: "MODELS", value: "CD70 X 40, CG125 X 20" },
          { label: "INSTRUMENT", value: "PAY ORDER" },
          { label: "STATUS", value: "DELIVERED TO DEALERSHIP" },
        ],
      };
    case "stc-document":
      return {
        ...common,
        title: "STC AGREEMENT",
        docNo: "PO-22319",
        docLabel: "AGREEMENT #",
        date: "2026-04-23",
        description: "STC AGREEMENT FOR PURCHASE ORDER PO-22319",
        amountLabel: "ADVANCE",
        amountValue: "150000",
        lines: [
          { label: "FUNDING TYPE", value: "STC DEALER FINANCING" },
          { label: "TENURE", value: "12 MONTHS" },
          { label: "ADVANCE", value: "150000" },
          { label: "MONTHLY", value: "25500" },
          { label: "OUTSTANDING", value: "306000" },
        ],
      };
    default:
      return {
        ...common,
        title: "RECEIPT VOUCHER",
        docNo: "RCP-1001",
        docLabel: "VOUCHER #",
        date: "2026-04-23",
        customerName: "MUHAMMAD DILSHAD",
        fatherName: "MIAN YOUSAF HAYAT",
        relationType: "S/O",
        contactNumber: "0300-4834671",
        cnic: "35201-2127953-7",
        description: "BIKE CD70 CASH FROM MIAN M YOUSAF HAYAT",
        amountLabel: "AMOUNT",
        amountValue: "70000",
        lines: [
          { label: "MODEL", value: "CD70" },
          { label: "ENGINE NUMBER", value: "EB1234567" },
          { label: "CHASSIS NUMBER", value: "CH1234567" },
        ],
      };
  }
}

function hasPrintableQuotationItem(items: Array<{ quantity?: number; lineTotal?: number; totalPrice?: number }>) {
  return items.some((item) => Number(item.quantity ?? 0) > 0 && Number(item.totalPrice ?? 0) > 0 && Number(item.lineTotal ?? 0) >= 0);
}

function parseMotorcycleModelMeta(model: any) {
  if (!model?.notes) return {};
  try {
    return JSON.parse(model.notes);
  } catch {
    return {};
  }
}

function expandMotorcycleModelCatalogPricing(model: any) {
  const meta = parseMotorcycleModelMeta(model);
  const exFactoryPrice = Number(meta.exFactoryPrice ?? 0) > 0 ? Number(meta.exFactoryPrice) : Number(model?.costPrice ?? 0);
  const salesTax = Number(meta.salesTax ?? (exFactoryPrice > 0 ? Math.round(exFactoryPrice * 0.18) : 0));
  return {
    ...model,
    suggestedPrice: Number(model?.salePrice ?? 0),
    dealerBookingPrice: Number(model?.costPrice ?? 0),
    exFactoryPrice,
    salesTax,
    advanceTax: Number(meta.advanceTax ?? 0),
    nevLevy: Number(meta.nevLevy ?? 0),
    horsePower: Number(meta.horsePower ?? 0),
    weight: Number(meta.weight ?? 0),
    dvrsCharges: Number(meta.dvrsCharges ?? 0),
  };
}

function formatQuotationBaseModelName(raw: string) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const compactKey = normalizeUpperText(trimmed).replace(/[^A-Z0-9]/g, "");
  const known: Record<string, string> = {
    CD70: "CD70",
    CDDREAM: "CDDream",
    PRIDOR: "Pridor",
    CG125: "CG125",
    CG125S: "CG125S",
    CG125SGOLD: "CG125SGold",
    CB125F: "CB125F",
    CB150F: "CB150F",
    CG150: "CG150",
    ICONE: "Icon-e",
  };
  return known[compactKey] ?? trimmed;
}

function quotationCatalogLookupKey(modelLabel: string, colorLabel: string) {
  return `${normalizeUpperText(modelLabel)}|${normalizeUpperText(colorLabel)}`;
}

function buildQuotationCatalogRowsFromModels(models: any[] = []) {
  const grouped = new Map<string, { name: string; models: any[] }>();
  for (const rawModel of models) {
    const model = expandMotorcycleModelCatalogPricing(rawModel);
    const baseName = formatQuotationBaseModelName(getBaseModelName(model));
    const key = normalizeUpperText(baseName);
    const existing = grouped.get(key) ?? { name: baseName, models: [] };
    existing.models.push(model);
    grouped.set(key, existing);
  }

  const rows: Array<{
    catalogKey: string;
    modelCodes: string[];
    modelLabel: string;
    colorLabel: string;
    unitPrice: number;
    salesTax: number;
    nevLevy: number;
    totalPrice: number;
  }> = [];

  for (const group of grouped.values()) {
    const priceGroups = new Map<string, { models: any[]; unitPrice: number; salesTax: number; nevLevy: number; totalPrice: number }>();
    for (const model of group.models) {
      const unitPrice = Number(model.exFactoryPrice ?? 0);
      const salesTax = Number(model.salesTax ?? 0);
      const nevLevy = Number(model.nevLevy ?? 0);
      const totalPrice = Number(model.suggestedPrice ?? model.salePrice ?? unitPrice + salesTax + nevLevy);
      const priceKey = [unitPrice, salesTax, nevLevy, totalPrice].join("|");
      const existing = priceGroups.get(priceKey) ?? { models: [], unitPrice, salesTax, nevLevy, totalPrice };
      existing.models.push(model);
      priceGroups.set(priceKey, existing);
    }

    const hasMultiplePriceGroups = priceGroups.size > 1;
    Array.from(priceGroups.values())
      .sort((a, b) => a.totalPrice - b.totalPrice)
      .forEach((priceGroup) => {
        const colors = Array.from(
          new Set(
            priceGroup.models
              .map((model) => normalizeUpperText(getVariantName(model) || String(model?.colorOptions?.[0] ?? "")))
              .filter(Boolean),
          ),
        );
        const modelLabel = hasMultiplePriceGroups && colors.length > 0 ? `${group.name} (${colors.join(", ")})` : group.name;
        const colorLabel = colors.join(", ");
        rows.push({
          catalogKey: quotationCatalogLookupKey(modelLabel, colorLabel),
          modelCodes: priceGroup.models.map((model) => normalizeUpperText(model.modelCode)).filter(Boolean).sort(),
          modelLabel,
          colorLabel,
          unitPrice: priceGroup.unitPrice,
          salesTax: priceGroup.salesTax,
          nevLevy: priceGroup.nevLevy,
          totalPrice: priceGroup.totalPrice,
        });
      });
  }

  return rows;
}

function resolveQuotationItemsAgainstCatalog(inputItems: any[], models: any[]) {
  const catalogRows = buildQuotationCatalogRowsFromModels(models);
  const catalogByCodes = new Map(catalogRows.map((row) => [row.modelCodes.join("|"), row]));
  const catalogByLabels = new Map(catalogRows.map((row) => [row.catalogKey, row]));

  return inputItems.map((item, index) => {
    const requestedCodes = Array.isArray(item?.modelCodes)
      ? item.modelCodes.map((value: unknown) => normalizeUpperText(value)).filter(Boolean).sort()
      : [];
    const matched =
      (requestedCodes.length > 0 ? catalogByCodes.get(requestedCodes.join("|")) : null)
      ?? catalogByLabels.get(quotationCatalogLookupKey(String(item?.modelLabel ?? ""), String(item?.colorLabel ?? "")));

    if (!matched) {
      throw new Error(`Quotation row ${String(item?.modelLabel ?? "").trim() || index + 1} could not be matched with model master`);
    }

    const quantity = Math.max(0, Math.floor(Number(item?.quantity ?? 0)));
    return {
      sortOrder: Number(item?.sortOrder ?? index),
      description: normalizeUpperText(item?.description) || null,
      modelLabel: matched.modelLabel,
      colorLabel: matched.colorLabel || null,
      unitPrice: matched.unitPrice,
      salesTax: matched.salesTax,
      nevLevy: matched.nevLevy,
      totalPrice: matched.totalPrice,
      quantity,
      lineTotal: matched.totalPrice * quantity,
    };
  });
}

function currentSystemEntryDate() {
  return new Date();
}

function normalizeUpperText(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

function normalizeCustomerRelationType(value: unknown) {
  const normalized = normalizeUpperText(value);
  return normalized === "D/O" || normalized === "W/O" ? normalized : "S/O";
}

function parseStoredCustomerRelation(value: unknown) {
  const raw = normalizeUpperText(value);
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
      relationName: normalizeUpperText(match[2]),
    };
  }
  return {
    relationType: "S/O",
    relationName: raw,
  };
}

function formatStoredCustomerRelation(relationType: unknown, relationName: unknown) {
  const normalizedName = normalizeUpperText(relationName);
  if (!normalizedName) return "";
  return `${normalizeCustomerRelationType(relationType)} ${normalizedName}`;
}

function resolveCreatedByName(req: any) {
  return normalizeUpperText(req?.auth?.name) || "SYSTEM";
}

function saleRegistrationInfoShape(sale: any) {
  const isSaved = Boolean(sale?.registrationInfoCreatedAt || sale?.registrationInfoUpdatedAt);
  return {
    isSaved,
    registrationDate: sale?.registrationDate ? toDateOnlyString(new Date(sale.registrationDate)) : "",
    customerName: isSaved ? normalizeUpperText(sale?.registrationCustomerName) : "",
    relationType: isSaved ? normalizeCustomerRelationType(sale?.registrationRelationType) : "S/O",
    fatherName: isSaved ? normalizeUpperText(sale?.registrationFatherName) : "",
    contactNumber: isSaved ? normalizeUpperText(sale?.registrationContactNumber) : "",
    cnic: isSaved ? normalizeUpperText(sale?.registrationCnic) : "",
    postalAddress: isSaved ? normalizeUpperText(sale?.registrationPostalAddress) : "",
    permanentAddress: isSaved ? normalizeUpperText(sale?.registrationPermanentAddress) : "",
    receivedBy: isSaved ? normalizeUpperText(sale?.registrationReceivedBy) : "",
    remarks: String(sale?.registrationRemarks ?? "").trim(),
    createdAt: sale?.registrationInfoCreatedAt ? new Date(sale.registrationInfoCreatedAt).toISOString() : "",
    updatedAt: sale?.registrationInfoUpdatedAt ? new Date(sale.registrationInfoUpdatedAt).toISOString() : "",
  };
}

function salesReturnRequestShape(request: any) {
  const invoice = request?.salesInvoice;
  const item = invoice?.items?.[0];
  const unit = invoice?.units?.[0] ?? item?.unit ?? null;
  return {
    id: request.id,
    returnNumber: request.returnNumber,
    salesInvoiceId: request.salesInvoiceId,
    invoiceNumber: invoice?.invoiceNumber ?? "",
    saleDate: invoice?.createdAt ? toDateOnlyString(invoice.createdAt) : "",
    customerName: invoice?.customer?.name ?? request?.customer?.name ?? "",
    customerContactNumber: invoice?.customer?.contactNumber ?? request?.customer?.contactNumber ?? "",
    modelName: item?.model ? getDisplayModelName(item.model) : "",
    color: item?.color ?? unit?.color ?? "",
    engineNumber: unit?.engineNumber ?? "",
    chassisNumber: unit?.chassisNumber ?? "",
    saleAmount: decimalToNumber(invoice?.subtotal ?? 0) - decimalToNumber(invoice?.discount ?? 0),
    paidAmount: decimalToNumber(invoice?.paidAmount ?? 0),
    remainingAmount: decimalToNumber(invoice?.remainingAmount ?? 0),
    requestedRefundAmount: decimalToNumber(request?.requestedRefundAmount ?? 0),
    approvedRefundAmount: decimalToNumber(request?.approvedRefundAmount ?? request?.requestedRefundAmount ?? 0),
    requestedSettlementMethod: request?.requestedSettlementMethod ?? null,
    settlementMethod: request?.settlementMethod ?? null,
    settlementAccount: request?.settlementAccount ?? "",
    requestReason: request?.requestReason ?? "",
    requestNotes: request?.requestNotes ?? "",
    approvalNotes: request?.approvalNotes ?? "",
    rejectionReason: request?.rejectionReason ?? "",
    settlementNotes: request?.settlementNotes ?? "",
    status: request?.status ?? "REQUESTED",
    requestedBy: request?.requestedBy ?? "",
    requestedAt: request?.requestedAt ? new Date(request.requestedAt).toISOString() : "",
    approvedBy: request?.approvedBy ?? "",
    approvedAt: request?.approvedAt ? new Date(request.approvedAt).toISOString() : "",
    rejectedBy: request?.rejectedBy ?? "",
    rejectedAt: request?.rejectedAt ? new Date(request.rejectedAt).toISOString() : "",
    completedBy: request?.completedBy ?? "",
    completedAt: request?.completedAt ? new Date(request.completedAt).toISOString() : "",
  };
}

async function customerNonInstallmentCreditSummary(customerId: string) {
  const aggregate = await prisma.salesInvoice.aggregate({
    _sum: { remainingAmount: true },
    _count: { _all: true },
    where: {
      customerId,
      remainingAmount: { gt: 0 },
      installmentApplication: { is: null },
    },
  });
  return {
    openInvoices: Number(aggregate._count?._all ?? 0),
    outstandingAmount: decimalToNumber(aggregate._sum?.remainingAmount ?? 0),
  };
}

type InstallmentPlanDocumentMeta = {
  DOCCASHPRICE?: number;
  DOCBALANCEAMOUNT?: number;
  DOCCONTRACTTOTALAMOUNT?: number;
  SCHEDULEMODE?: "ADJUST_LAST";
};

const INSTALLMENT_PLAN_META_REGEX = /\[\[PLAN_META:(\{[\s\S]*?\})\]\]/i;

function roundMoney(value: number) {
  return Math.round(Number(value ?? 0) * 100) / 100;
}

function normalizeInstallmentPlanMeta(raw: unknown): InstallmentPlanDocumentMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  const meta: InstallmentPlanDocumentMeta = {};
  if (source.DOCCASHPRICE !== undefined && Number.isFinite(Number(source.DOCCASHPRICE))) {
    meta.DOCCASHPRICE = roundMoney(Number(source.DOCCASHPRICE));
  }
  if (source.DOCBALANCEAMOUNT !== undefined && Number.isFinite(Number(source.DOCBALANCEAMOUNT))) {
    meta.DOCBALANCEAMOUNT = roundMoney(Number(source.DOCBALANCEAMOUNT));
  }
  if (source.DOCCONTRACTTOTALAMOUNT !== undefined && Number.isFinite(Number(source.DOCCONTRACTTOTALAMOUNT))) {
    meta.DOCCONTRACTTOTALAMOUNT = roundMoney(Number(source.DOCCONTRACTTOTALAMOUNT));
  }
  if (String(source.SCHEDULEMODE ?? "").trim().toUpperCase() === "ADJUST_LAST") {
    meta.SCHEDULEMODE = "ADJUST_LAST";
  }
  return Object.keys(meta).length ? meta : null;
}

function parseInstallmentPlanNotes(rawNotes: unknown) {
  const raw = String(rawNotes ?? "");
  const match = raw.match(INSTALLMENT_PLAN_META_REGEX);
  const cleanNotes = normalizeUpperText(raw.replace(INSTALLMENT_PLAN_META_REGEX, "").trim()) || null;
  if (!match) {
    return { cleanNotes, meta: null as InstallmentPlanDocumentMeta | null };
  }
  try {
    return {
      cleanNotes,
      meta: normalizeInstallmentPlanMeta(JSON.parse(match[1])),
    };
  } catch {
    return { cleanNotes, meta: null as InstallmentPlanDocumentMeta | null };
  }
}

function serializeInstallmentPlanNotes(noteText: unknown, meta?: InstallmentPlanDocumentMeta | null) {
  const cleanNotes = normalizeUpperText(noteText) || "";
  const normalizedMeta = normalizeInstallmentPlanMeta(meta);
  if (!normalizedMeta) {
    return cleanNotes || null;
  }
  const metaToken = `[[PLAN_META:${JSON.stringify(normalizedMeta)}]]`;
  return cleanNotes ? `${cleanNotes}\n${metaToken}` : metaToken;
}

function buildInstallmentScheduleAmounts(balanceAmountInput: number, monthlyInstallmentAmountInput: number, tenureMonthsInput: number) {
  const balanceAmount = roundMoney(Number(balanceAmountInput ?? 0));
  const monthlyInstallmentAmount = roundMoney(Number(monthlyInstallmentAmountInput ?? 0));
  const tenureMonths = Math.max(0, Math.trunc(Number(tenureMonthsInput ?? 0)));
  if (tenureMonths <= 0 || balanceAmount <= 0 || monthlyInstallmentAmount <= 0) return [] as number[];
  if (tenureMonths === 1) return [balanceAmount];

  const lastInstallmentAmount = roundMoney(balanceAmount - monthlyInstallmentAmount * (tenureMonths - 1));
  if (lastInstallmentAmount > 0) {
    return Array.from({ length: tenureMonths }, (_, index) => (index === tenureMonths - 1 ? lastInstallmentAmount : monthlyInstallmentAmount));
  }

  const evenBase = Math.floor((balanceAmount / tenureMonths) * 100) / 100;
  const amounts = Array.from({ length: tenureMonths }, () => evenBase);
  const assigned = roundMoney(evenBase * tenureMonths);
  amounts[amounts.length - 1] = roundMoney(balanceAmount - roundMoney(assigned - evenBase));
  return amounts;
}

function calculateInstallmentSnapshot(model: any, plan: any, advanceAmountInput?: number) {
  const planMeta = parseInstallmentPlanNotes(plan?.notes).meta;
  const cashPrice = Number(planMeta?.DOCCASHPRICE ?? model?.salePrice ?? 0);
  const advanceAmount = Number(advanceAmountInput ?? plan?.advanceAmount ?? 0);
  const monthlyInstallmentAmount = Number(plan?.monthlyInstallmentAmount ?? 0);
  const tenureMonths = Number(plan?.tenureMonths ?? 0);
  const formFeeAmount = DEFAULT_INSTALLMENT_FORM_FEE;
  const balancePrincipal = Math.max(cashPrice - advanceAmount, 0);
  const balanceAmount = Number(
    planMeta?.DOCBALANCEAMOUNT
      ?? (planMeta?.DOCCONTRACTTOTALAMOUNT !== undefined
        ? roundMoney(Number(planMeta.DOCCONTRACTTOTALAMOUNT) - advanceAmount)
        : roundMoney(monthlyInstallmentAmount * tenureMonths)),
  );
  const interestAmount = Math.max(balanceAmount - balancePrincipal, 0);
  const contractTotalAmount = Number(planMeta?.DOCCONTRACTTOTALAMOUNT ?? roundMoney(advanceAmount + balanceAmount));
  const scheduleAmounts = buildInstallmentScheduleAmounts(balanceAmount, monthlyInstallmentAmount, tenureMonths);

  return {
    cashPrice,
    advanceAmount,
    formFeeAmount,
    monthlyInstallmentAmount,
    tenureMonths,
    balancePrincipal,
    balanceAmount,
    interestAmount,
    contractTotalAmount,
    scheduleAmounts,
    lastInstallmentAmount: scheduleAmounts.length ? scheduleAmounts[scheduleAmounts.length - 1] : 0,
    planMeta,
  };
}

function installmentDueDateFrom(baseDate: Date, installmentNo: number) {
  const dueDate = new Date(baseDate);
  dueDate.setMonth(dueDate.getMonth() + installmentNo);
  return normalizeDateStart(dueDate);
}

function numericSum(values: Array<number | string | null | undefined>) {
  return values.reduce((sum, value) => sum + Number(value ?? 0), 0);
}

function sanitizeStoredFileName(raw: string) {
  const baseName = path.basename(String(raw ?? "").trim()) || "FILE";
  const sanitized = baseName.replace(/[^\w.\- ]+/g, "_").replace(/\s+/g, " ").trim();
  return sanitized || "FILE";
}

function normalizeStoredFileKey(raw: unknown) {
  return String(raw ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
}

function makeStoredFileDisplayName(rawKey: unknown) {
  const normalized = normalizeStoredFileKey(rawKey);
  const fileName = normalized.split("/").filter(Boolean).pop() ?? "FILE";
  return fileName
    .replace(/^\d+-[0-9a-f-]+-/i, "")
    .replace(/^\d+-/, "");
}

function guessMimeTypeFromFileName(fileName: string) {
  const extension = path.extname(String(fileName ?? "").toLowerCase());
  if (extension === ".pdf") return "application/pdf";
  if ([".jpg", ".jpeg"].includes(extension)) return "image/jpeg";
  if (extension === ".png") return "image/png";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  if (extension === ".bmp") return "image/bmp";
  return "application/octet-stream";
}

function createLocalStoredFileKey(originalName: string) {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `local/${year}/${month}/${day}/${Date.now()}-${randomUUID()}-${sanitizeStoredFileName(originalName)}`;
}

function resolveLocalStoredFilePath(fileKey: string) {
  const normalized = normalizeStoredFileKey(fileKey);
  if (!normalized.startsWith("local/")) {
    throw new Error("Local file key is invalid");
  }
  const relativePath = normalized.slice("local/".length);
  const absolutePath = path.resolve(LOCAL_UPLOAD_ROOT, relativePath);
  if (!absolutePath.toLowerCase().startsWith(LOCAL_UPLOAD_ROOT.toLowerCase())) {
    throw new Error("Local file path escaped storage root");
  }
  return absolutePath;
}

async function writeLocalStoredFile(fileKey: string, buffer: Buffer) {
  const filePath = resolveLocalStoredFilePath(fileKey);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, buffer);
}

async function readStoredFile(fileKey: string) {
  const normalized = normalizeStoredFileKey(fileKey);
  if (!normalized) {
    throw new Error("File key is required");
  }

  const fileName = makeStoredFileDisplayName(normalized);
  if (normalized.startsWith("local/")) {
    const buffer = await fs.readFile(resolveLocalStoredFilePath(normalized));
    return {
      buffer,
      contentType: guessMimeTypeFromFileName(fileName),
      fileName,
    };
  }

  if (!process.env.S3_BUCKET) {
    throw new Error("Remote file storage is not configured");
  }

  const objectResponse = await s3.send(
    new GetObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: normalized,
    }),
  );
  const fileBytes = objectResponse.Body?.transformToByteArray
    ? await objectResponse.Body.transformToByteArray()
    : undefined;
  if (!fileBytes) {
    throw new Error("File not found");
  }
  return {
    buffer: Buffer.from(fileBytes),
    contentType: objectResponse.ContentType || guessMimeTypeFromFileName(fileName),
    fileName,
  };
}

function buildInstallmentApplicationResponseShape(application: any) {
  const schedules = Array.isArray(application?.schedules) ? application.schedules : [];
  const payments = Array.isArray(application?.payments) ? application.payments : [];
  const ledgerEntries = Array.isArray(application?.ledgerEntries) ? application.ledgerEntries : [];
  const documents = Array.isArray(application?.documents) ? application.documents : [];
  const guarantors = Array.isArray(application?.guarantors) ? application.guarantors : [];
  const paidTowardsBalance = numericSum(
    payments
      .filter((payment: any) => payment?.installmentScheduleId)
      .map((payment: any) => Number(payment.amount ?? 0)),
  );
  const upfrontReceived = numericSum(
    payments
      .filter((payment: any) => !payment?.installmentScheduleId)
      .map((payment: any) => Number(payment.amount ?? 0)),
  );
  const outstandingBalance = Math.max(
    Number(application?.salesInvoice?.remainingAmount ?? application?.balanceAmount ?? 0),
    0,
  );
  const overdueCount = schedules.filter((schedule: any) => schedule.status !== "PAID" && new Date(schedule.dueDate) < new Date()).length;
  const paidScheduleCount = schedules.filter((schedule: any) => schedule.status === "PAID").length;
  const formFeePaid = Math.min(Number(application?.formFeeAmount ?? 0), DEFAULT_INSTALLMENT_FORM_FEE);
  const formFeeRemaining = Math.max(DEFAULT_INSTALLMENT_FORM_FEE - formFeePaid, 0);
  const formCompleted = guarantors.length >= 2;
  const requiredAdvanceAmount = Number(application?.plan?.advanceAmount ?? 0);
  const remainingMinimumAdvance = Math.max(requiredAdvanceAmount - Number(application?.advanceAmount ?? 0), 0);
  const plannedScheduleAmounts = buildInstallmentScheduleAmounts(
    Number(application?.balanceAmount ?? 0),
    Number(application?.monthlyInstallmentAmount ?? 0),
    Number(application?.tenureMonths ?? 0),
  );

  return {
    ...application,
    advanceAmount: Number(application?.advanceAmount ?? 0),
    formFeeAmount: Number(application?.formFeeAmount ?? 0),
    cashPrice: Number(application?.cashPrice ?? 0),
    interestAmount: Number(application?.interestAmount ?? 0),
    balanceAmount: Number(application?.balanceAmount ?? 0),
    contractTotalAmount: Number(application?.contractTotalAmount ?? 0),
    monthlyInstallmentAmount: Number(application?.monthlyInstallmentAmount ?? 0),
    schedules: schedules.map((schedule: any) => ({
      ...schedule,
      installmentNo: Number(schedule.installmentNo ?? 0),
      amount: Number(schedule.amount ?? 0),
      paidAmount: Number(schedule.paidAmount ?? 0),
    })),
    payments: payments.map((payment: any) => ({
      ...payment,
      amount: Number(payment.amount ?? 0),
    })),
    ledgerEntries: ledgerEntries.map((entry: any) => ({
      ...entry,
      debit: Number(entry.debit ?? 0),
      credit: Number(entry.credit ?? 0),
      balanceAfter: Number(entry.balanceAfter ?? 0),
    })),
    documents: documents.map((document: any) => ({
      ...document,
      fileName: makeStoredFileDisplayName(document.fileKey),
    })),
    formCompleted,
    formFeePaid,
    formFeeRemaining,
    requiredAdvanceAmount,
    remainingMinimumAdvance,
    outstandingBalance,
    paidTowardsBalance,
    upfrontReceived,
    lastInstallmentAmount: plannedScheduleAmounts.length ? plannedScheduleAmounts[plannedScheduleAmounts.length - 1] : Number(application?.monthlyInstallmentAmount ?? 0),
    scheduleAdjustsLastInstallment: plannedScheduleAmounts.length > 0 && plannedScheduleAmounts.some((amount) => roundMoney(amount) !== roundMoney(Number(application?.monthlyInstallmentAmount ?? 0))),
    overdueCount,
    paidScheduleCount,
    totalScheduleCount: schedules.length,
  };
}

function monthStart(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 0, 0, 0, 0);
}

function addMonths(date: Date, count: number) {
  return new Date(date.getFullYear(), date.getMonth() + count, 1, 0, 0, 0, 0);
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(date: Date) {
  return date.toLocaleDateString("en-PK", { month: "long", year: "numeric" }).toUpperCase();
}

function buildInstallmentReceivablesForecast(rows: any[]) {
  const now = new Date();
  const currentMonthDate = monthStart(now);
  const nextMonthDate = addMonths(currentMonthDate, 1);
  const unpaidRows = rows
    .map((row: any) => {
      const dueDate = new Date(row.dueDate);
      const remainingAmount = Math.max(Number(row.amount ?? 0) - Number(row.paidAmount ?? 0), 0);
      return {
        ...row,
        dueDate,
        remainingAmount,
      };
    })
    .filter((row: any) => row.remainingAmount > 0 && !Number.isNaN(row.dueDate.getTime()));

  const latestDueDate = unpaidRows.length
    ? unpaidRows.reduce((latest: Date, row: any) => (row.dueDate > latest ? row.dueDate : latest), unpaidRows[0].dueDate)
    : currentMonthDate;
  const latestMonthDate = monthStart(latestDueDate);

  const scheduleCountByMonth = new Map<string, number>();
  const amountByMonth = new Map<string, number>();
  const caseIdsByMonth = new Map<string, Set<string>>();
  for (const row of unpaidRows) {
    const key = monthKey(row.dueDate);
    amountByMonth.set(key, Number(amountByMonth.get(key) ?? 0) + Number(row.remainingAmount ?? 0));
    scheduleCountByMonth.set(key, Number(scheduleCountByMonth.get(key) ?? 0) + 1);
    const currentSet = caseIdsByMonth.get(key) ?? new Set<string>();
    currentSet.add(String(row.applicationId ?? ""));
    caseIdsByMonth.set(key, currentSet);
  }

  const months: Array<{
    key: string;
    label: string;
    amount: number;
    scheduleCount: number;
    caseCount: number;
    isCurrentMonth: boolean;
    isNextMonth: boolean;
    isFinalMonth: boolean;
  }> = [];
  for (
    let cursor = new Date(currentMonthDate);
    cursor <= latestMonthDate;
    cursor = addMonths(cursor, 1)
  ) {
    const key = monthKey(cursor);
    months.push({
      key,
      label: monthLabel(cursor),
      amount: Number(amountByMonth.get(key) ?? 0),
      scheduleCount: Number(scheduleCountByMonth.get(key) ?? 0),
      caseCount: (caseIdsByMonth.get(key) ?? new Set()).size,
      isCurrentMonth: key === monthKey(currentMonthDate),
      isNextMonth: key === monthKey(nextMonthDate),
      isFinalMonth: key === monthKey(latestMonthDate),
    });
  }

  const currentMonth = months.find((row) => row.isCurrentMonth) ?? {
    key: monthKey(currentMonthDate),
    label: monthLabel(currentMonthDate),
    amount: 0,
    scheduleCount: 0,
    caseCount: 0,
    isCurrentMonth: true,
    isNextMonth: false,
    isFinalMonth: months.length === 0,
  };
  const nextMonth = months.find((row) => row.isNextMonth) ?? {
    key: monthKey(nextMonthDate),
    label: monthLabel(nextMonthDate),
    amount: 0,
    scheduleCount: 0,
    caseCount: 0,
    isCurrentMonth: false,
    isNextMonth: true,
    isFinalMonth: false,
  };
  const finalMonth = months[months.length - 1] ?? currentMonth;
  const totalRemaining = unpaidRows.reduce((sum: number, row: any) => sum + Number(row.remainingAmount ?? 0), 0);

  return {
    totalRemaining,
    currentMonth,
    nextMonth,
    finalMonth,
    months,
  };
}

function parseDateOnlyInput(value: unknown) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed.length <= 10 ? `${trimmed}T00:00:00` : trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function decimalToNumber(value: unknown) {
  return Number(value ?? 0);
}

function toDateOnlyString(date: Date) {
  return date.toISOString().slice(0, 10);
}

function normalizeDateStart(value: Date) {
  const copy = new Date(value);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function nextDate(value: Date) {
  const copy = new Date(value);
  copy.setDate(copy.getDate() + 1);
  return copy;
}

function isDateWithinRange(value: Date | string | null | undefined, start: Date, end: Date) {
  if (!value) return false;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed >= start && parsed < end;
}

function parseBusinessDateInput(raw: unknown) {
  const trimmed = String(raw ?? "").trim();
  const base = trimmed ? new Date(trimmed.length <= 10 ? `${trimmed}T00:00:00` : trimmed) : currentSystemEntryDate();
  if (Number.isNaN(base.getTime())) {
    throw new Error("Invalid business date");
  }
  const businessDate = normalizeDateStart(base);
  return {
    businessDate,
    businessDateKey: toDateOnlyString(businessDate),
    nextBusinessDate: nextDate(businessDate),
  };
}

function normalizeDailyBookPayload(input: any, businessDate: Date) {
  return {
    businessDate,
    status: DAILY_BOOK_STATUSES.includes(String(input?.status ?? "WORKING") as any)
      ? String(input?.status ?? "WORKING")
      : "WORKING",
    notes: String(input?.notes ?? "").trim() || null,
    openingCash: decimalToNumber(input?.openingCash),
    openingAdminCash: decimalToNumber(input?.openingAdminCash),
    openingMMM: decimalToNumber(input?.openingMMM),
    openingSMH: decimalToNumber(input?.openingSMH),
    openingAtlas: decimalToNumber(input?.openingAtlas),
    openingCreditAdvance: decimalToNumber(input?.openingCreditAdvance),
    openingWorkshop: decimalToNumber(input?.openingWorkshop),
    openingDVRS: decimalToNumber(input?.openingDVRS),
    transferToMMM: decimalToNumber(input?.transferToMMM),
    transferToAdminCash: decimalToNumber(input?.transferToAdminCash),
    transferNotes: String(input?.transferNotes ?? "").trim() || null,
    transferPostedBy: String(input?.transferPostedBy ?? "").trim() || null,
    transferPostedAt: input?.transferPostedAt ? new Date(input.transferPostedAt) : null,
  };
}

function defaultDailyBookSnapshot(businessDate: Date) {
  return {
    businessDate: toDateOnlyString(businessDate),
    status: "WORKING",
    notes: "",
    openingCash: 0,
    openingAdminCash: 0,
    openingMMM: 0,
    openingSMH: 0,
    openingAtlas: 0,
    openingCreditAdvance: 0,
    openingWorkshop: 0,
    openingDVRS: 0,
    transferToMMM: 0,
    transferToAdminCash: 0,
    transferNotes: "",
    transferPostedBy: "",
    transferPostedAt: null,
  };
}

function closingBalanceForAccount(accountBalances: any[] = [], account: string) {
  const row = accountBalances.find((item) => String(item?.account ?? "") === account);
  return decimalToNumber(row?.closing);
}

function buildCarryForwardDailyBookSnapshot(businessDate: Date, accountBalances: any[] = [], sourceDate?: Date | string | null) {
  const snapshot = defaultDailyBookSnapshot(businessDate);
  return {
    ...snapshot,
    openingCash: closingBalanceForAccount(accountBalances, SALES_CASH_ACCOUNT),
    openingAdminCash: closingBalanceForAccount(accountBalances, ADMIN_CASH_ACCOUNT),
    openingMMM: closingBalanceForAccount(accountBalances, "MMM"),
    openingSMH: closingBalanceForAccount(accountBalances, "SMH"),
    openingAtlas: closingBalanceForAccount(accountBalances, "Atlas Honda LTD"),
    openingCreditAdvance: closingBalanceForAccount(accountBalances, "Credit & Advances"),
    openingWorkshop: closingBalanceForAccount(accountBalances, "Workshop"),
    openingDVRS: closingBalanceForAccount(accountBalances, "DVRS"),
    autoFilledFromDate: sourceDate ? toDateOnlyString(new Date(sourceDate)) : null,
    isPersisted: false,
  };
}

async function buildAutoDailyBookSnapshot(businessDate: Date) {
  const previousDayBook = await prisma.dailyBook.findFirst({
    where: { businessDate: { lt: businessDate } },
    orderBy: { businessDate: "desc" },
  });
  if (!previousDayBook) {
    return {
      ...defaultDailyBookSnapshot(businessDate),
      autoFilledFromDate: null,
      isPersisted: false,
    };
  }

  const previousReport = await buildDailyReportPayload(previousDayBook.businessDate);
  return buildCarryForwardDailyBookSnapshot(
    businessDate,
    previousReport.sections.accountBalances,
    previousDayBook.businessDate,
  );
}

async function ensureDailyBookRecord(businessDate: Date) {
  const existing = await prisma.dailyBook.findUnique({ where: { businessDate } });
  if (existing) return existing;
  const snapshot = await buildAutoDailyBookSnapshot(businessDate);
  return prisma.dailyBook.create({ data: normalizeDailyBookPayload(snapshot, businessDate) });
}

function buildDemoDailyBook(businessDate: Date) {
  const key = toDateOnlyString(businessDate);
  let existing = dailyBooksStore.find((row) => row.businessDate === key);
  if (!existing) {
    existing = { id: `db-${key}`, ...defaultDailyBookSnapshot(businessDate) };
    dailyBooksStore.unshift(existing);
  }
  return existing;
}

function summarizePayables(rows: Array<{ costAmount: number; paidAmount: number }>) {
  const totalCost = rows.reduce((sum, row) => sum + decimalToNumber(row.costAmount), 0);
  const totalPaid = rows.reduce((sum, row) => sum + decimalToNumber(row.paidAmount), 0);
  return {
    totalCost,
    totalPaid,
    totalPayable: Math.max(totalCost - totalPaid, 0),
  };
}

function uniqueConflictMessage(err: unknown) {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2002") {
    return null;
  }

  const rawTarget = err.meta?.target;
  const targets = Array.isArray(rawTarget)
    ? rawTarget.map((value) => String(value))
    : rawTarget
      ? [String(rawTarget)]
      : [];

  if (targets.includes("poNumber")) {
    return "Purchase order number already exists";
  }
  if (targets.includes("requestNumber")) {
    return "Corporate request number already exists. Please retry.";
  }
  if (targets.includes("invoiceNumber")) {
    return "Invoice number already exists. Please retry.";
  }

  return "A record with the same unique value already exists";
}

function normalizePaymentProcedure(raw: any, fallbackAmount: number) {
  const channel = String(raw?.channel ?? "").trim();
  if (!["Conventional", "Online"].includes(channel)) {
    throw new Error("Payment channel must be Conventional or Online");
  }

  const bank = String(raw?.bank ?? "").trim();
  if (!bank) {
    throw new Error("Bank is required");
  }

  if (channel === "Online") {
    return {
      channel: "Online",
      bank,
      amount: Number(fallbackAmount ?? 0),
    };
  }

  const mode = String(raw?.mode ?? "").trim();
  const referenceNumber = String(raw?.referenceNumber ?? "").trim();
  const referenceDate = String(raw?.referenceDate ?? "").trim();
  const amount = Number(raw?.amount ?? 0);

  if (!mode) {
    throw new Error("Payment mode is required for conventional payments");
  }
  if (!referenceNumber) {
    throw new Error("Payment reference number is required for conventional payments");
  }
  if (!referenceDate) {
    throw new Error("Payment reference date is required for conventional payments");
  }
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error("Payment amount must be zero or greater");
  }

  return {
    channel: "Conventional",
    mode,
    bank,
    amount,
    referenceNumber,
    referenceDate,
  };
}

function encodePurchasePaymentReference(payment: any) {
  return `${PAYMENT_REFERENCE_PREFIX}${JSON.stringify(payment)}`;
}

function decodePurchasePaymentReference(raw: unknown) {
  const value = String(raw ?? "");
  if (!value.startsWith(PAYMENT_REFERENCE_PREFIX)) {
    return null;
  }

  try {
    return JSON.parse(value.slice(PAYMENT_REFERENCE_PREFIX.length));
  } catch {
    return null;
  }
}

function instrumentFromPaymentProcedure(payment: any, fallbackAmount: number) {
  if (payment.channel === "Online") {
    return {
      instrumentType: "ONLINE",
      instrumentNumber: `ONLINE:${payment.bank}`,
      bankName: payment.bank,
      amount: Number(fallbackAmount ?? payment.amount ?? 0),
      attachmentKey: undefined,
    };
  }

  return {
    instrumentType: `CONVENTIONAL - ${payment.mode}`,
    instrumentNumber: payment.referenceNumber,
    bankName: payment.bank,
    amount: Number(payment.amount ?? 0),
    attachmentKey: payment.referenceDate || undefined,
  };
}

function paymentProcedureFromInstrument(instrument: any) {
  if (!instrument) {
    return null;
  }

  const type = String(instrument.instrumentType ?? "");
  const isConventional = type.startsWith("CONVENTIONAL - ");

  return {
    channel: isConventional ? "Conventional" : "Online",
    mode: isConventional ? type.slice("CONVENTIONAL - ".length) : undefined,
    bank: String(instrument.bankName ?? ""),
    amount: Number(instrument.amount ?? 0),
    referenceNumber: isConventional ? String(instrument.instrumentNumber ?? "") : "",
    referenceDate: isConventional ? String(instrument.attachmentKey ?? "") : "",
  };
}

function poTotalFromSuggestedPrice(po: any) {
  return (po.items ?? []).reduce((sum: number, item: any) => {
    const model = item.model ?? demoModels.find((m: any) => m.id === item.modelId);
    const price = Number(model?.salePrice ?? 0);
    return sum + Number(item.quantity ?? 0) * price;
  }, 0);
}

function stcSummaryForPo(poId: string) {
  const schedules = withOverdue(stcSchedulesStore.filter((s) => s.purchaseOrderId === poId));
  const payments = stcPaymentsStore.filter((p) => p.purchaseOrderId === poId);
  const totalSchedule = schedules.reduce((a, s) => a + Number(s.amount), 0);
  const totalPaid = schedules.reduce((a, s) => a + Number(s.paidAmount), 0);
  const overdueRows = schedules.filter((s) => s.status === "OVERDUE");
  const overdueAmount = overdueRows.reduce((a, s) => a + (Number(s.amount) - Number(s.paidAmount)), 0);
  const dueNext30Rows = schedules.filter((s) => s.status !== "PAID" && new Date(s.dueDate) <= new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const dueNext30Amount = dueNext30Rows.reduce((a, s) => a + Math.max(Number(s.amount) - Number(s.paidAmount), 0), 0);
  return {
    schedules,
    payments,
    totals: {
      totalSchedule,
      totalPaid,
      outstanding: Math.max(totalSchedule - totalPaid, 0),
      overdueCount: overdueRows.length,
      overdueAmount,
      dueNext30: dueNext30Rows.length,
      dueNext30Amount,
    },
  };
}

function stcMergedDueRows() {
  const grouped = new Map<string, { dueDate: string; installmentCount: number; purchaseOrderCount: number; totalAmount: number; paidAmount: number; remaining: number; overdueAmount: number }>();
  const rows = withOverdue(stcSchedulesStore).filter((s) => s.status !== "PAID");
  for (const s of rows) {
    const key = new Date(s.dueDate).toISOString().slice(0, 10);
    const remaining = Math.max(Number(s.amount) - Number(s.paidAmount), 0);
    const row = grouped.get(key) ?? { dueDate: key, installmentCount: 0, purchaseOrderCount: 0, totalAmount: 0, paidAmount: 0, remaining: 0, overdueAmount: 0 };
    row.installmentCount += 1;
    row.totalAmount += Number(s.amount);
    row.paidAmount += Number(s.paidAmount);
    row.remaining += remaining;
    if (s.status === "OVERDUE") row.overdueAmount += remaining;
    grouped.set(key, row);
  }

  const poCountByDate = new Map<string, Set<string>>();
  for (const s of rows) {
    const key = new Date(s.dueDate).toISOString().slice(0, 10);
    const set = poCountByDate.get(key) ?? new Set<string>();
    set.add(s.purchaseOrderId);
    poCountByDate.set(key, set);
  }
  for (const [k, set] of poCountByDate.entries()) {
    const row = grouped.get(k);
    if (row) row.purchaseOrderCount = set.size;
  }

  return Array.from(grouped.values()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

const DVRS_VENDORS = ["Faizan", "Zia"];
const dvrsPayablesStore: Array<{
  id: string;
  dvrsId: string;
  vendor: string;
  costAmount: number;
  paidAmount: number;
  date: string;
  notes: string;
}> = [];
let dvrsPayableSeq = 1;

function dvrsPayableSummaryFromStore(dvrsId: string) {
  const rows = dvrsPayablesStore.filter((e) => e.dvrsId === dvrsId);
  return summarizePayables(rows);
}

async function dvrsPayableSummary(dvrsId: string) {
  const rows = await prisma.dVRSVendorPayable.findMany({
    where: { dvrsRecordId: dvrsId },
    select: { costAmount: true, paidAmount: true },
  });
  return summarizePayables(rows.map((row) => ({ costAmount: decimalToNumber(row.costAmount), paidAmount: decimalToNumber(row.paidAmount) })));
}
const demoUnits: any[] = Array.from({ length: 22 }).map((_, i) => ({
  id: `u-demo-${i + 1}`,
  engineNumber: `ENG-${1000 + i}`,
  chassisNumber: `CHS-${2000 + i}`,
  model: demoModels[i % demoModels.length],
  color: (demoModels[i % demoModels.length].colorOptions ?? ["RED"])[0],
  poNumber: `PO-${1 + Math.floor(i / 5)}`,
  doNumber: `DO-${1 + Math.floor(i / 7)}`,
  status: "IN_STOCK",
}));

const KNOWN_MODEL_VARIANTS = ["RED", "BLACK", "BLUE", "SILVER", "WHITE", "GREEN", "2TONE"];

function normalizeVariantToken(rawValue: string) {
  return String(rawValue ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

function splitModelNameByVariant(rawName: string, variantHint: string) {
  const value = String(rawName ?? "").trim().replace(/\s+/g, " ");
  const hint = normalizeVariantToken(variantHint);
  if (!value || !hint) return null;

  const suffixPatterns = [
    new RegExp(`\\s+-\\s+${hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
    new RegExp(`\\s+${hint.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"),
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

function normalizeModelIdentity(model: any) {
  const rawName = String(model?.name ?? "").trim().replace(/\s+/g, " ");
  const variantHints = [
    String(model?.variant ?? ""),
    String(model?.variantName ?? ""),
    ...(Array.isArray(model?.colorOptions) ? model.colorOptions : []),
    String(model?.modelCode ?? "").split("-").slice(1, -1).join(" "),
  ].filter((value) => String(value ?? "").trim());

  const explicitVariant = normalizeVariantToken(String(model?.variant ?? model?.variantName ?? ""));
  if (explicitVariant) {
    const split = splitModelNameByVariant(rawName, explicitVariant);
    return split ?? {
      baseName: rawName,
      variantName: explicitVariant,
    };
  }

  return parseLegacyModelName(rawName, variantHints);
}

function getDisplayModelName(model: any) {
  const { baseName, variantName } = normalizeModelIdentity(model);
  return variantName ? `${baseName} ${variantName}` : baseName;
}

function getBaseModelName(model: any) {
  return normalizeModelIdentity(model).baseName;
}

function getVariantName(model: any) {
  return normalizeModelIdentity(model).variantName;
}

function summarizeModelItems(items: any[] = []) {
  return items
    .map((item: any) => {
      const model = item?.model;
      const modelName = model ? getDisplayModelName(model) : String(item?.modelId ?? "").trim();
      const quantity = Number(item?.quantity ?? 0);
      return quantity > 1 ? `${modelName} x${quantity}` : modelName;
    })
    .filter(Boolean)
    .join(", ");
}

function quotationResponseShape(quotation: any) {
  return {
    id: quotation.id,
    quotationNumber: quotation.quotationNumber,
    referenceNumber: quotation.referenceNumber,
    quotationDate: quotation.quotationDate,
    validUntil: quotation.validUntil,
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
    status: quotation.status,
    corporateAccount: quotation.corporateAccount ?? null,
    customer: quotation.customer ?? null,
    createdBy: quotation.createdBy ? userResponseShape(quotation.createdBy) : null,
    createdAt: quotation.createdAt,
    items: (quotation.items ?? []).map((item: any) => ({
      id: item.id,
      sortOrder: Number(item.sortOrder ?? 0),
      description: item.description ?? "",
      modelLabel: item.modelLabel,
      colorLabel: item.colorLabel ?? "",
      unitPrice: decimalToNumber(item.unitPrice),
      salesTax: decimalToNumber(item.salesTax),
      nevLevy: decimalToNumber(item.nevLevy),
      totalPrice: decimalToNumber(item.totalPrice),
      quantity: Number(item.quantity ?? 0),
      lineTotal: decimalToNumber(item.lineTotal),
    })),
  };
}

const corporateStatusRankMap: Record<string, number> = {
  DRAFT: 0,
  SUBMITTED_TO_AHL: 1,
  APPROVED_BY_AHL: 2,
  DELIVERED_TO_DEALERSHIP: 3,
  DELIVERED_TO_CUSTOMER: 4,
  CLOSED: 5,
};

const corporateUnitStatusRankMap: Record<string, number> = {
  DELIVERED_TO_DEALERSHIP: 0,
  ALLOCATED: 0,
  DISPATCHED: 0,
  DELIVERED_TO_CUSTOMER: 1,
};

function corporateOrderedQtyByModel(items: any[] = []) {
  const orderedByModel = new Map<string, number>();
  for (const item of items) {
    orderedByModel.set(String(item.modelId), (orderedByModel.get(String(item.modelId)) ?? 0) + Number(item.quantity ?? 0));
  }
  return orderedByModel;
}

function corporateCreditSourceLabel(value: unknown) {
  const normalized = String(value ?? "").trim();
  if (normalized === "ATLAS_HONDA") return "ATLAS HONDA";
  if (normalized === "SHOWROOM") return "SHOWROOM";
  return normalized === "BOTH" ? "BOTH" : normalized;
}

function corporateInvoiceIsShared(invoice: any) {
  return Boolean(invoice?.sharedAt);
}

function addDaysFromDateOnly(baseDate: Date, days: number) {
  const date = normalizeDateStart(baseDate);
  date.setDate(date.getDate() + Math.max(Number(days ?? 0), 0));
  return date;
}

function corporateInvoiceDeliveryAnchor(units: any[] = []) {
  const deliveredDates = units
    .map((unit) => parseDateOnlyInput(unit?.deliveredAt))
    .filter((date): date is Date => Boolean(date))
    .map((date) => normalizeDateStart(date));
  if (deliveredDates.length === 0) return currentSystemEntryDate();
  return deliveredDates.reduce((earliest, date) => (date < earliest ? date : earliest), deliveredDates[0]);
}

function corporateInvoiceDerivedStatus(invoice: any, referenceDate = currentSystemEntryDate()) {
  const outstandingAmount = Math.max(Number(invoice?.outstandingAmount ?? 0), 0);
  const paidAmount = Math.max(Number(invoice?.paidAmount ?? 0), 0);
  if (outstandingAmount <= 0) return "PAID";
  const dueDate = parseDateOnlyInput(invoice?.dueDate);
  const today = normalizeDateStart(referenceDate);
  if (dueDate && normalizeDateStart(dueDate) < today) {
    return "OVERDUE";
  }
  return paidAmount > 0 ? "PARTIALLY_PAID" : "ISSUED";
}

function corporateInvoiceDaysPastDue(invoice: any, referenceDate = currentSystemEntryDate()) {
  const dueDate = parseDateOnlyInput(invoice?.dueDate);
  if (!dueDate) return null;
  const diff = Math.floor((normalizeDateStart(referenceDate).getTime() - normalizeDateStart(dueDate).getTime()) / (24 * 60 * 60 * 1000));
  return Math.max(diff, 0);
}

function corporateInvoiceDaysToDue(invoice: any, referenceDate = currentSystemEntryDate()) {
  const dueDate = parseDateOnlyInput(invoice?.dueDate);
  if (!dueDate) return null;
  return Math.floor((normalizeDateStart(dueDate).getTime() - normalizeDateStart(referenceDate).getTime()) / (24 * 60 * 60 * 1000));
}

function corporateInvoiceRiskLevel(invoice: any, referenceDate = currentSystemEntryDate()) {
  const outstandingAmount = Math.max(Number(invoice?.outstandingAmount ?? 0), 0);
  if (outstandingAmount <= 0) return "LOW";
  const daysPastDue = corporateInvoiceDaysPastDue(invoice, referenceDate);
  if (daysPastDue > 30) return "CRITICAL";
  if (daysPastDue > 0) return "HIGH";
  const daysToDue = corporateInvoiceDaysToDue(invoice, referenceDate);
  if (daysToDue !== null && daysToDue <= 7) return "MEDIUM";
  return "LOW";
}

function corporateInvoiceResponseShape(invoice: any) {
  const grossAmount = Number(invoice?.grossAmount ?? 0);
  const discountAmount = Number(invoice?.discountAmount ?? 0);
  const netAmount = Number(invoice?.netAmount ?? 0);
  const paidAmount = Number(invoice?.paidAmount ?? 0);
  const outstandingAmount = Math.max(Number(invoice?.outstandingAmount ?? 0), 0);
  const derivedStatus = corporateInvoiceDerivedStatus(invoice);
  const isShared = corporateInvoiceIsShared(invoice);
  return {
    ...invoice,
    grossAmount,
    discountAmount,
    netAmount,
    paidAmount,
    outstandingAmount,
    status: derivedStatus,
    isShared,
    generatedAt: invoice?.createdAt ?? null,
    invoiceDate: invoice?.invoiceDate ?? null,
    dueDate: invoice?.dueDate ?? null,
    sharedAt: invoice?.sharedAt ?? null,
    sharedBy: invoice?.sharedBy ?? null,
    shareNotes: invoice?.shareNotes ?? null,
    daysPastDue: corporateInvoiceDaysPastDue(invoice),
    daysToDue: corporateInvoiceDaysToDue(invoice),
    riskLevel: corporateInvoiceRiskLevel(invoice),
    creditSourceLabel: corporateCreditSourceLabel(invoice?.creditSource),
    units: (invoice?.units ?? []).map((unit: any) => ({
      ...unit,
      modelName: unit.model ? getDisplayModelName(unit.model) : unit.modelName ?? "",
    })),
    payments: (invoice?.payments ?? []).map((payment: any) => ({
      ...payment,
      amount: Number(payment.amount ?? 0),
    })),
  };
}

function summarizeCorporateInvoices(invoices: any[] = [], creditLimit = 0) {
  const referenceDate = currentSystemEntryDate();
  const summary = {
    invoiceCount: 0,
    sharedInvoiceCount: 0,
    pendingShareCount: 0,
    paidCount: 0,
    partialCount: 0,
    overdueCount: 0,
    totalGross: 0,
    totalNet: 0,
    totalPaid: 0,
    outstanding: 0,
    pendingShareAmount: 0,
    overdueAmount: 0,
    dueNext7Amount: 0,
    dueNext30Amount: 0,
    bucketCurrent: 0,
    bucket1To30: 0,
    bucket31To60: 0,
    bucket61Plus: 0,
  };
  for (const rawInvoice of invoices) {
    const invoice = corporateInvoiceResponseShape(rawInvoice);
    summary.invoiceCount += 1;
    summary.totalGross += invoice.grossAmount;
    summary.totalNet += invoice.netAmount;
    summary.totalPaid += invoice.paidAmount;
    summary.outstanding += invoice.outstandingAmount;
    if (invoice.isShared) summary.sharedInvoiceCount += 1;
    else {
      summary.pendingShareCount += 1;
      summary.pendingShareAmount += invoice.outstandingAmount;
    }
    if (invoice.status === "PAID") summary.paidCount += 1;
    if (invoice.status === "PARTIALLY_PAID") summary.partialCount += 1;
    if (invoice.status === "OVERDUE") {
      summary.overdueCount += 1;
      summary.overdueAmount += invoice.outstandingAmount;
    }
    const daysPastDue = invoice.daysPastDue;
    const daysToDue = invoice.daysToDue;
    if (invoice.outstandingAmount > 0) {
      if (daysPastDue <= 0) {
        summary.bucketCurrent += invoice.outstandingAmount;
      } else if (daysPastDue <= 30) {
        summary.bucket1To30 += invoice.outstandingAmount;
      } else if (daysPastDue <= 60) {
        summary.bucket31To60 += invoice.outstandingAmount;
      } else {
        summary.bucket61Plus += invoice.outstandingAmount;
      }
      if (daysToDue !== null && daysToDue >= 0 && daysToDue <= 7) {
        summary.dueNext7Amount += invoice.outstandingAmount;
      }
      if (daysToDue !== null && daysToDue >= 0 && daysToDue <= 30) {
        summary.dueNext30Amount += invoice.outstandingAmount;
      }
    }
  }
  const approvedCreditLimit = Math.max(Number(creditLimit ?? 0), 0);
  const utilizationPercent = approvedCreditLimit > 0 ? (summary.outstanding / approvedCreditLimit) * 100 : 0;
  const availableCredit = Math.max(approvedCreditLimit - summary.outstanding, 0);
  let riskLevel = "LOW";
  if (summary.bucket31To60 > 0 || summary.bucket61Plus > 0 || utilizationPercent > 120) {
    riskLevel = "CRITICAL";
  } else if (summary.overdueAmount > 0 || utilizationPercent > 100) {
    riskLevel = "HIGH";
  } else if (summary.dueNext7Amount > 0 || utilizationPercent >= 80) {
    riskLevel = "MEDIUM";
  }
  return {
    ...summary,
    approvedCreditLimit,
    availableCredit,
    utilizationPercent,
    riskLevel,
  };
}

function corporateAccountResponseShape(row: any) {
  const approvedCreditLimit = Number(row?.approvedCreditLimit ?? 0);
  const approvedCreditDays = Number(row?.approvedCreditDays ?? 30);
  const reminderLeadDays = Number(row?.reminderLeadDays ?? 7);
  const exposure = summarizeCorporateInvoices(row?.invoices ?? [], approvedCreditLimit);
  return {
    ...row,
    ntn: row?.cnicOrNtn ?? "",
    approvedCreditEnabled: Boolean(row?.approvedCreditEnabled),
    approvedCreditDays,
    approvedCreditLimit,
    reminderLeadDays,
    creditSourceLabel: corporateCreditSourceLabel(row?.creditSource),
    exposure,
  };
}

function corporateProgressSummary(sale: any) {
  const items = Array.isArray(sale?.items) ? sale.items : [];
  const units = Array.isArray(sale?.units) ? sale.units : [];
  const orderedQty = items.reduce((sum: number, item: any) => sum + Number(item.quantity ?? 0), 0);
  const receivedQty = units.length;
  const allocatedQty = units.filter((unit: any) => String(unit.status ?? "") === "ALLOCATED").length;
  const dispatchedQty = units.filter((unit: any) => String(unit.status ?? "") === "DISPATCHED").length;
  const deliveredQty = units.filter((unit: any) => String(unit.status ?? "") === "DELIVERED_TO_CUSTOMER").length;
  return {
    orderedQty,
    receivedQty,
    pendingReceiveQty: Math.max(orderedQty - receivedQty, 0),
    allocatedQty,
    dispatchedQty,
    deliveredQty,
    pendingDeliveryQty: Math.max(orderedQty - deliveredQty, 0),
  };
}

function deriveCorporateSaleAutoStatus(sale: any) {
  const currentStatus = String(sale?.status ?? "DRAFT");
  if (currentStatus === "CLOSED") return "CLOSED";
  const progress = corporateProgressSummary(sale);
  if (progress.orderedQty > 0 && progress.deliveredQty >= progress.orderedQty) {
    return "DELIVERED_TO_CUSTOMER";
  }
  if (progress.receivedQty > 0) {
    return "DELIVERED_TO_DEALERSHIP";
  }
  return currentStatus;
}

function corporateSaleResponseShape(row: any) {
  const grossAmount = (row.items ?? []).reduce((acc: number, item: any) => acc + Number(item.model?.salePrice ?? 0) * Number(item.quantity ?? 0), 0);
  const discount = Number(row.discount ?? 0);
  const netAmount = Math.max(grossAmount - discount, 0);
  const totalQuantity = (row.items ?? []).reduce((acc: number, item: any) => acc + Number(item.quantity ?? 0), 0);
  const discountPerUnit = totalQuantity > 0 ? discount / totalQuantity : 0;
  const progress = corporateProgressSummary(row);
  const effectiveStatus = deriveCorporateSaleAutoStatus(row);
  const invoices = (row.invoices ?? []).map(corporateInvoiceResponseShape);
  const invoiceSummary = summarizeCorporateInvoices(invoices, Number(row?.approvedCreditLimit ?? row?.corporateAccount?.approvedCreditLimit ?? 0));
  const uninvoicedDeliveredQty = (row.units ?? []).filter(
    (unit: any) => String(unit.status ?? "") === "DELIVERED_TO_CUSTOMER" && !unit.corporateInvoiceId,
  ).length;
  const allInvoicesShared = invoices.length > 0 && invoices.every((invoice: any) => invoice.isShared);
  const canCloseOrder =
    effectiveStatus === "DELIVERED_TO_CUSTOMER"
    && (
      String(row.paymentMode ?? "STANDARD") !== "APPROVED_CREDIT"
      || (uninvoicedDeliveredQty === 0 && allInvoicesShared)
    );
  return {
    ...row,
    status: effectiveStatus,
    paymentProcedure: row.paymentMode === "APPROVED_CREDIT" ? null : paymentProcedureFromInstrument(row.instrument),
    paymentMode: String(row.paymentMode ?? "STANDARD"),
    creditSourceLabel: corporateCreditSourceLabel(row?.creditSource),
    corporateAccount: row.corporateAccount ? corporateAccountResponseShape(row.corporateAccount) : null,
    discount,
    discountPerUnit,
    grossAmount,
    netAmount,
    totalQuantity,
    progress,
    approvedCreditDays: Number(row?.approvedCreditDays ?? row?.corporateAccount?.approvedCreditDays ?? 30),
    approvedCreditLimit: Number(row?.approvedCreditLimit ?? row?.corporateAccount?.approvedCreditLimit ?? 0),
    invoices,
    payments: (row.payments ?? []).map((payment: any) => ({ ...payment, amount: Number(payment.amount ?? 0) })),
    invoiceSummary: {
      ...invoiceSummary,
      uninvoicedDeliveredQty,
      canGenerateInvoice: String(row.paymentMode ?? "STANDARD") === "APPROVED_CREDIT" && uninvoicedDeliveredQty > 0,
      allInvoicesShared,
      canCloseOrder,
    },
    deliveryOrders: (row.deliveryOrders ?? []).map((deliveryOrder: any) => ({
      ...deliveryOrder,
      units: (deliveryOrder.units ?? []).map((unit: any) => ({
        ...unit,
        modelName: unit.model ? getDisplayModelName(unit.model) : "",
      })),
    })),
    units: (row.units ?? []).map((unit: any) => ({
      ...unit,
      modelName: unit.model ? getDisplayModelName(unit.model) : "",
    })),
  };
}

async function syncCorporateSaleStatus(tx: any, corporateSaleId: string) {
  const sale = await tx.corporateSale.findUnique({
    where: { id: corporateSaleId },
    include: {
      items: true,
      units: true,
    },
  });
  if (!sale) {
    throw new Error("Corporate sale not found");
  }
  if (String(sale.status ?? "") === "CLOSED") {
    return sale;
  }
  const nextStatus = deriveCorporateSaleAutoStatus(sale);
  if (nextStatus !== sale.status) {
    return tx.corporateSale.update({
      where: { id: corporateSaleId },
      data: { status: nextStatus as any },
      include: corporateSaleInclude,
    });
  }
  return tx.corporateSale.findUniqueOrThrow({
    where: { id: corporateSaleId },
    include: corporateSaleInclude,
  });
}

const corporateSaleInclude = {
  corporateAccount: { include: { invoices: true } },
  items: { include: { model: true } },
  instrument: true,
  deliveryOrders: { include: { units: { include: { model: true, corporateInvoice: true } } } },
  units: { include: { model: true, deliveryOrder: true, corporateInvoice: true } },
  invoices: { include: { units: { include: { model: true } }, payments: true } },
  payments: true,
};

const corporateInvoiceInclude = {
  corporateAccount: true,
  corporateSale: {
    include: {
      corporateAccount: true,
      items: { include: { model: true } },
      instrument: true,
    },
  },
  units: { include: { model: true, deliveryOrder: true } },
  payments: true,
};

async function syncCorporateInvoiceStatus(tx: any, corporateInvoiceId: string) {
  const invoice = await tx.corporateInvoice.findUnique({
    where: { id: corporateInvoiceId },
    include: corporateInvoiceInclude,
  });
  if (!invoice) {
    throw new Error("Corporate invoice not found");
  }
  const nextStatus = corporateInvoiceDerivedStatus(invoice);
  const nextOutstandingAmount = Math.max(Number(invoice.netAmount ?? 0) - Number(invoice.paidAmount ?? 0), 0);
  if (nextStatus !== invoice.status || nextOutstandingAmount !== Number(invoice.outstandingAmount ?? 0)) {
    return tx.corporateInvoice.update({
      where: { id: corporateInvoiceId },
      data: {
        status: nextStatus as any,
        outstandingAmount: nextOutstandingAmount,
      },
      include: corporateInvoiceInclude,
    });
  }
  return invoice;
}

function buildDvrsCustomerLookupRow(input: {
  lookupKey: string;
  customer: any;
  source: "CUSTOMER" | "NEW_SALE" | "SECOND_HAND_SALE";
  sourceLabel: string;
  type?: "NEW" | "TRANSFER" | null;
  model?: string | null;
  engineNumber?: string | null;
  chassisNumber?: string | null;
  referenceNumber?: string | null;
  defaultCharges?: number | null;
}) {
  return {
    lookupKey: input.lookupKey,
    customerId: String(input.customer?.id ?? ""),
    customerName: String(input.customer?.name ?? ""),
    fatherName: input.customer?.fatherName ?? "",
    cnic: input.customer?.cnic ?? "",
    contactNumber: input.customer?.contactNumber ?? "",
    permanentAddress: input.customer?.permanentAddress ?? "",
    source: input.source,
    sourceLabel: input.sourceLabel,
    type: input.type ?? null,
    model: input.model ?? "",
    engineNumber: input.engineNumber ?? "",
    chassisNumber: input.chassisNumber ?? "",
    referenceNumber: input.referenceNumber ?? "",
    defaultCharges: input.defaultCharges == null ? null : decimalToNumber(input.defaultCharges),
  };
}

function compareCatalogModels(a: any, b: any) {
  const priceDelta = Number(a?.salePrice ?? a?.suggestedPrice ?? 0) - Number(b?.salePrice ?? b?.suggestedPrice ?? 0);
  if (priceDelta !== 0) return priceDelta;

  const aIdentity = normalizeModelIdentity(a);
  const bIdentity = normalizeModelIdentity(b);
  const baseDelta = aIdentity.baseName.localeCompare(bIdentity.baseName);
  if (baseDelta !== 0) return baseDelta;

  return aIdentity.variantName.localeCompare(bIdentity.variantName);
}

function dailyBookResponseShape(dayBook: any, businessDate: Date) {
  if (!dayBook) {
    return {
      ...defaultDailyBookSnapshot(businessDate),
      autoFilledFromDate: null,
      isPersisted: false,
    };
  }
  const rawBusinessDate = dayBook.businessDate ? new Date(dayBook.businessDate) : businessDate;
  const parsedAutoFilledFromDate = dayBook.autoFilledFromDate ? new Date(dayBook.autoFilledFromDate) : null;
  return {
    id: dayBook.id,
    businessDate: toDateOnlyString(Number.isNaN(rawBusinessDate.getTime()) ? businessDate : rawBusinessDate),
    status: String(dayBook.status ?? "WORKING"),
    notes: String(dayBook.notes ?? ""),
    openingCash: decimalToNumber(dayBook.openingCash),
    openingAdminCash: decimalToNumber(dayBook.openingAdminCash),
    openingMMM: decimalToNumber(dayBook.openingMMM),
    openingSMH: decimalToNumber(dayBook.openingSMH),
    openingAtlas: decimalToNumber(dayBook.openingAtlas),
    openingCreditAdvance: decimalToNumber(dayBook.openingCreditAdvance),
    openingWorkshop: decimalToNumber(dayBook.openingWorkshop),
    openingDVRS: decimalToNumber(dayBook.openingDVRS),
    transferToMMM: decimalToNumber(dayBook.transferToMMM),
    transferToAdminCash: decimalToNumber(dayBook.transferToAdminCash),
    transferNotes: String(dayBook.transferNotes ?? ""),
    transferPostedBy: String(dayBook.transferPostedBy ?? ""),
    transferPostedAt: dayBook.transferPostedAt ?? null,
    autoFilledFromDate: parsedAutoFilledFromDate && !Number.isNaN(parsedAutoFilledFromDate.getTime())
      ? toDateOnlyString(parsedAutoFilledFromDate)
      : null,
    isPersisted: Boolean(dayBook.id),
  };
}

function summarizeVoucherSections(vouchers: any[] = []) {
  const grouped = new Map<string, { section: string; inflow: number; outflow: number; net: number; count: number }>();
  for (const row of vouchers) {
    const key = String(row.section ?? "General");
    const current = grouped.get(key) ?? { section: key, inflow: 0, outflow: 0, net: 0, count: 0 };
    current.inflow += decimalToNumber(row.amountIn);
    current.outflow += decimalToNumber(row.amountOut);
    current.net = current.inflow - current.outflow;
    current.count += 1;
    grouped.set(key, current);
  }
  return Array.from(grouped.values()).sort((a, b) => a.section.localeCompare(b.section));
}

function summarizeAccountBalances(dayBook: any, vouchers: any[] = [], cashInflow = 0, cashOutflow = 0) {
  const openings: Record<string, number> = {
    [SALES_CASH_ACCOUNT]: decimalToNumber(dayBook?.openingCash),
    [ADMIN_CASH_ACCOUNT]: decimalToNumber(dayBook?.openingAdminCash),
    MMM: decimalToNumber(dayBook?.openingMMM),
    SMH: decimalToNumber(dayBook?.openingSMH),
    "Atlas Honda LTD": decimalToNumber(dayBook?.openingAtlas),
    "Credit & Advances": decimalToNumber(dayBook?.openingCreditAdvance),
    Workshop: decimalToNumber(dayBook?.openingWorkshop),
    DVRS: decimalToNumber(dayBook?.openingDVRS),
  };

  const movementMap = new Map<string, { account: string; inflow: number; outflow: number }>();
  for (const account of DAILY_BALANCE_ACCOUNTS) {
    movementMap.set(account, { account, inflow: 0, outflow: 0 });
  }
  for (const voucher of vouchers) {
    const key = normalizeDailyBalanceAccountName(voucher.account);
    const row = movementMap.get(key) ?? { account: key, inflow: 0, outflow: 0 };
    row.inflow += decimalToNumber(voucher.amountIn);
    row.outflow += decimalToNumber(voucher.amountOut);
    movementMap.set(key, row);
  }
  const salesCash = movementMap.get(SALES_CASH_ACCOUNT) ?? { account: SALES_CASH_ACCOUNT, inflow: 0, outflow: 0 };
  salesCash.inflow += cashInflow;
  salesCash.outflow += cashOutflow;
  salesCash.outflow += decimalToNumber(dayBook?.transferToMMM) + decimalToNumber(dayBook?.transferToAdminCash);
  movementMap.set(SALES_CASH_ACCOUNT, salesCash);

  const mmm = movementMap.get("MMM") ?? { account: "MMM", inflow: 0, outflow: 0 };
  mmm.inflow += decimalToNumber(dayBook?.transferToMMM);
  movementMap.set("MMM", mmm);

  const adminCash = movementMap.get(ADMIN_CASH_ACCOUNT) ?? { account: ADMIN_CASH_ACCOUNT, inflow: 0, outflow: 0 };
  adminCash.inflow += decimalToNumber(dayBook?.transferToAdminCash);
  movementMap.set(ADMIN_CASH_ACCOUNT, adminCash);

  return Array.from(movementMap.values()).map((row) => {
    const opening = openings[row.account] ?? 0;
    return {
      account: row.account,
      opening,
      inflow: row.inflow,
      outflow: row.outflow,
      closing: opening + row.inflow - row.outflow,
    };
  });
}

function variantBucket(model: any, fallbackColor?: string | null) {
  const token = normalizeVariantToken(String(getVariantName(model) || fallbackColor || ""));
  if (token === "RED") return "red";
  if (token === "BLACK") return "black";
  return "other";
}

function monthStartDate(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function mapExpenseRow(row: any) {
  return {
    ...row,
    amount: decimalToNumber(row.amount),
    paymentMethod: row.paymentMethod ?? PaymentMethod.CASH,
    settlementAccount: normalizeDailyBalanceAccountName(row.settlementAccount ?? settlementAccountForMethod(row.paymentMethod ?? PaymentMethod.CASH)),
  };
}

async function buildDailyReportPayload(dateRaw: unknown) {
  const { businessDate, businessDateKey, nextBusinessDate } = parseBusinessDateInput(dateRaw);
  const monthStart = monthStartDate(businessDate);

  const [dayBook, sales, bookings, payments, expenses, purchaseOrders, deliveryOrders, corporateSales, installmentApplications, dvrsRecords, dvrsCostRows, units, monthSales, monthExpenses, monthDvrsRecords] = await Promise.all([
    prisma.dailyBook.findUnique({
      where: { businessDate },
      include: { vouchers: { include: { model: true }, orderBy: { createdAt: "desc" } } },
    }),
    prisma.salesInvoice.findMany({
      where: { createdAt: { gte: businessDate, lt: nextBusinessDate } },
      include: { customer: true, items: { include: { model: true, unit: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.booking.findMany({
      where: { createdAt: { gte: businessDate, lt: nextBusinessDate } },
      include: { customer: true, items: { include: { model: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: { date: { gte: businessDate, lt: nextBusinessDate } },
      include: { customer: true, salesInvoice: true, booking: true, dvrsRecord: true, installmentSchedule: true, installmentApplication: true },
      orderBy: { date: "asc" },
    }),
    prisma.expenseEntry.findMany({
      where: { date: { gte: businessDate, lt: nextBusinessDate } },
      orderBy: { date: "asc" },
    }),
    prisma.purchaseOrder.findMany({
      where: { date: { gte: businessDate, lt: nextBusinessDate } },
      include: { items: { include: { model: true } } },
      orderBy: { date: "asc" },
    }),
    prisma.deliveryOrder.findMany({
      where: { date: { gte: businessDate, lt: nextBusinessDate } },
      include: { purchaseOrder: true, receivingUnits: { include: { model: true } } },
      orderBy: { date: "asc" },
    }),
    prisma.corporateSale.findMany({
      where: {
        OR: [
          { createdAt: { gte: businessDate, lt: nextBusinessDate } },
          { deliveryOrders: { some: { date: { gte: businessDate, lt: nextBusinessDate } } } },
          { units: { some: { deliveredAt: { gte: businessDate, lt: nextBusinessDate } } } },
        ],
      },
      include: {
        corporateAccount: true,
        items: { include: { model: true } },
        instrument: true,
        deliveryOrders: { include: { units: { include: { model: true } } } },
        units: { include: { model: true, deliveryOrder: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.installmentApplication.findMany({
      where: {
        OR: [
          { createdAt: { gte: businessDate, lt: nextBusinessDate } },
          { verifiedAt: { gte: businessDate, lt: nextBusinessDate } },
          { deliveredAt: { gte: businessDate, lt: nextBusinessDate } },
          { payments: { some: { date: { gte: businessDate, lt: nextBusinessDate } } } },
          { ledgerEntries: { some: { entryDate: { gte: businessDate, lt: nextBusinessDate } } } },
        ],
      },
      include: {
        customer: true,
        model: true,
        plan: true,
        allocatedUnit: true,
        salesInvoice: true,
        schedules: { orderBy: { installmentNo: "asc" } },
        payments: { orderBy: { date: "asc" } },
        ledgerEntries: { orderBy: { entryDate: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.dVRSRecord.findMany({
      where: {
        OR: [
          { createdAt: { gte: businessDate, lt: nextBusinessDate } },
          { assignedAt: { gte: businessDate, lt: nextBusinessDate } },
        ],
      },
      include: { customer: true, payments: true, vendorPayables: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.dVRSVendorPayable.findMany({
      where: { date: { gte: businessDate, lt: nextBusinessDate } },
      include: { dvrsRecord: true },
      orderBy: { date: "asc" },
    }),
    prisma.motorcycleUnit.findMany({
      include: { model: true, saleInvoice: { select: { createdAt: true } } },
    }),
    prisma.salesInvoice.findMany({
      where: { createdAt: { gte: monthStart, lt: nextBusinessDate } },
      include: { items: { include: { model: true } } },
    }),
    prisma.expenseEntry.findMany({
      where: { date: { gte: monthStart, lt: nextBusinessDate } },
    }),
    prisma.dVRSRecord.findMany({
      where: {
        OR: [
          { createdAt: { gte: monthStart, lt: nextBusinessDate } },
          { assignedAt: { gte: monthStart, lt: nextBusinessDate } },
        ],
      },
      include: { vendorPayables: true },
    }),
  ]);

  const effectiveDayBook = dayBook ?? await buildAutoDailyBookSnapshot(businessDate);

  const voucherRows = (dayBook?.vouchers ?? []).map((voucher: any) => ({
    id: voucher.id,
    voucherNumber: voucher.voucherNumber,
    businessDate: businessDateKey,
    section: voucher.section,
    entryType: voucher.entryType,
    account: normalizeDailyBalanceAccountName(voucher.account),
    counterparty: voucher.counterparty ?? "",
    category: voucher.category ?? "",
    description: voucher.description,
    amountIn: decimalToNumber(voucher.amountIn),
    amountOut: decimalToNumber(voucher.amountOut),
    quantity: voucher.quantity ?? null,
    model: voucher.model ? getDisplayModelName(voucher.model) : "",
    paymentMethod: voucher.paymentMethod ?? null,
    referenceNumber: voucher.referenceNumber ?? "",
    notes: voucher.notes ?? "",
    createdAt: voucher.createdAt,
  }));

  const salesRows = sales.map((sale) => {
    const revenue = decimalToNumber(sale.subtotal) - decimalToNumber(sale.discount);
    const quantity = sale.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
    const cost = sale.items.reduce((sum, item) => sum + decimalToNumber(item.model?.costPrice) * Number(item.quantity ?? 0), 0);
    return {
      id: sale.id,
      invoiceNumber: sale.invoiceNumber,
      customer: sale.customer.name,
      model: summarizeModelItems(sale.items),
      quantity,
      revenue,
      cost,
      profit: revenue - cost,
      paid: decimalToNumber(sale.paidAmount),
      remaining: decimalToNumber(sale.remainingAmount),
    };
  });
  const bookingRows = bookings.map((booking) => ({
    id: booking.id,
    bookingNumber: booking.bookingNumber,
    customer: booking.customer.name,
    bookingType: booking.bookingType,
    model: summarizeModelItems(booking.items),
    advanceAmount: decimalToNumber(booking.advanceAmount),
    totalAmount: decimalToNumber(booking.totalAmount),
    remainingAmount: decimalToNumber(booking.remainingAmount),
  }));
  const receivingRows = payments.map((payment) => {
    let source = "Customer Payment";
    if (payment.bookingId) source = "Booking Receipt";
    else if (payment.dvrsRecordId) source = "DVRS Receipt";
    else if (payment.installmentScheduleId) source = "Installment Receipt";
    else if (payment.installmentApplicationId) source = "Installment Advance / Fee";
    else if (payment.salesInvoiceId) source = "Sale Recovery";
    const settlementAccount = normalizeDailyBalanceAccountName(payment.settlementAccount ?? settlementAccountForMethod(payment.method));
    return {
      id: payment.id,
      transactionId: payment.transactionId,
      source,
      customer: payment.customer.name,
      method: payment.method,
      settlementAccount,
      amount: decimalToNumber(payment.amount),
      date: payment.date,
      referenceNumber: payment.referenceNumber ?? "",
      notes: payment.notes ?? "",
    };
  });
  const expenseRows = expenses.map(mapExpenseRow);
  const purchaseRows = purchaseOrders.map((purchaseOrder) => ({
    id: purchaseOrder.id,
    poNumber: purchaseOrder.poNumber,
    fundingType: purchaseOrder.fundingType,
    totalAmount: decimalToNumber(purchaseOrder.totalAmount),
    status: purchaseOrder.status,
    models: summarizeModelItems(purchaseOrder.items),
  }));
  const deliveryRows = deliveryOrders.map((deliveryOrder) => ({
    id: deliveryOrder.id,
    doNumber: deliveryOrder.doNumber,
    poNumber: deliveryOrder.purchaseOrder.poNumber,
    unitsReceived: deliveryOrder.receivingUnits.length,
    models: summarizeModelItems(deliveryOrder.receivingUnits.map((unit: any) => ({ model: unit.model, quantity: 1 }))),
  }));
  const corporateRows = corporateSales.map((corporateSale) => {
    const shaped = corporateSaleResponseShape(corporateSale);
    const deliveryOrdersToday = (corporateSale.deliveryOrders ?? []).filter((deliveryOrder: any) =>
      isDateWithinRange(deliveryOrder.date ?? deliveryOrder.createdAt, businessDate, nextBusinessDate),
    );
    const unitsReceivedToday = deliveryOrdersToday.reduce((sum: number, deliveryOrder: any) => sum + (deliveryOrder.units?.length ?? 0), 0);
    const unitsDeliveredToday = (corporateSale.units ?? []).filter((unit: any) =>
      isDateWithinRange(unit.deliveredAt, businessDate, nextBusinessDate),
    ).length;
    return {
      id: corporateSale.id,
      requestNumber: shaped.requestNumber,
      company: shaped.corporateAccount?.companyName ?? "",
      contactPerson: shaped.corporateAccount?.contactPerson ?? "",
      phone: shaped.corporateAccount?.phone ?? "",
      poNumber: shaped.poNumber,
      paymentChannel: shaped.paymentProcedure?.channel ?? "",
      paymentMode: shaped.paymentProcedure?.mode ?? "",
      models: summarizeModelItems(corporateSale.items),
      totalQuantity: shaped.totalQuantity,
      grossAmount: shaped.grossAmount,
      discount: shaped.discount,
      netAmount: shaped.netAmount,
      status: shaped.status,
      createdToday: isDateWithinRange(corporateSale.createdAt, businessDate, nextBusinessDate) ? businessDateKey : "",
      deliveryOrdersToday: deliveryOrdersToday.map((deliveryOrder: any) => deliveryOrder.doNumber).join(", "),
      unitsReceivedToday,
      unitsDeliveredToday,
    };
  });
  const installmentRows = installmentApplications.map((application) => {
    const shaped = buildInstallmentApplicationResponseShape(application);
    const paymentsToday = (shaped.payments ?? []).filter((payment: any) => isDateWithinRange(payment.date, businessDate, nextBusinessDate));
    const upfrontReceivedToday = paymentsToday
      .filter((payment: any) => !payment.installmentScheduleId)
      .reduce((sum: number, payment: any) => sum + Number(payment.amount ?? 0), 0);
    const collectionReceivedToday = paymentsToday
      .filter((payment: any) => payment.installmentScheduleId)
      .reduce((sum: number, payment: any) => sum + Number(payment.amount ?? 0), 0);
    const ledgerEntriesToday = (shaped.ledgerEntries ?? []).filter((entry: any) => isDateWithinRange(entry.entryDate, businessDate, nextBusinessDate));
    return {
      id: application.id,
      applicationNumber: shaped.applicationNumber,
      customer: shaped.customer?.name ?? "",
      model: getDisplayModelName(shaped.model),
      plan: shaped.plan?.planName ?? `${Number(shaped.tenureMonths ?? shaped.plan?.tenureMonths ?? 0)} MONTHS`,
      status: shaped.status,
      createdToday: isDateWithinRange(application.createdAt, businessDate, nextBusinessDate) ? businessDateKey : "",
      verifiedToday: isDateWithinRange(application.verifiedAt, businessDate, nextBusinessDate) ? businessDateKey : "",
      deliveredToday: isDateWithinRange(application.deliveredAt, businessDate, nextBusinessDate) ? businessDateKey : "",
      upfrontReceivedToday,
      collectionReceivedToday,
      outstandingBalance: shaped.outstandingBalance,
      monthlyInstallmentAmount: shaped.monthlyInstallmentAmount,
      allocatedUnit: shaped.allocatedUnit ? `${shaped.allocatedUnit.engineNumber} / ${shaped.allocatedUnit.chassisNumber}` : "",
      ledgerEntriesToday: ledgerEntriesToday.length,
    };
  });
  const dvrsRows = dvrsRecords.map((record) => {
    const totalCost = record.vendorPayables.reduce((sum, row) => sum + decimalToNumber(row.costAmount), 0);
    const receivedAmount = record.payments.reduce((sum, row) => sum + decimalToNumber(row.amount), 0);
    const assignedAt = record.assignedAt ? new Date(record.assignedAt) : null;
    const recognized = isDateWithinRange(assignedAt, businessDate, nextBusinessDate);
    return {
      id: record.id,
      dvrsNumber: record.dvrsNumber,
      customer: record.customer.name,
      type: record.type,
      model: record.model,
      engineNumber: record.engineNumber ?? "",
      chassisNumber: record.chassisNumber ?? "",
      assignedNumber: record.assignedNumber ?? "",
      assignedAt: assignedAt ? toDateOnlyString(assignedAt) : "",
      totalCharges: decimalToNumber(record.totalCharges),
      receivedAmount,
      totalCost,
      profit: recognized ? decimalToNumber(record.totalCharges) - totalCost : 0,
      recognized,
    };
  });

  const stockMap = new Map<string, { model: string; red: number; black: number; other: number; total: number; inward: number; outward: number; costRate: number; stockValue: number }>();
  for (const unit of units) {
    const baseName = getBaseModelName(unit.model);
    const row = stockMap.get(baseName) ?? {
      model: baseName,
      red: 0,
      black: 0,
      other: 0,
      total: 0,
      inward: 0,
      outward: 0,
      costRate: decimalToNumber(unit.model.costPrice),
      stockValue: 0,
    };
    const receivedAt = normalizeDateStart(new Date(unit.receivedDate ?? unit.createdAt));
    const soldAt = unit.saleInvoice?.createdAt ? normalizeDateStart(new Date(unit.saleInvoice.createdAt)) : null;
    if (receivedAt >= businessDate && receivedAt < nextBusinessDate) {
      row.inward += 1;
    }
    if (soldAt && soldAt >= businessDate && soldAt < nextBusinessDate) {
      row.outward += 1;
    }
    const activeAtClose = receivedAt < nextBusinessDate && (!soldAt || soldAt >= nextBusinessDate);
    if (activeAtClose) {
      const bucket = variantBucket(unit.model, unit.color);
      if (bucket === "red") row.red += 1;
      else if (bucket === "black") row.black += 1;
      else row.other += 1;
      row.total += 1;
      row.stockValue += decimalToNumber(unit.model.costPrice);
    }
    stockMap.set(baseName, row);
  }
  const stockRows = Array.from(stockMap.values()).sort((a, b) => a.model.localeCompare(b.model));

  const motorcycleSales = salesRows.reduce((sum, row) => sum + row.revenue, 0);
  const motorcycleCosts = salesRows.reduce((sum, row) => sum + row.cost, 0);
  const expenseTotal = expenseRows.filter((row) => String(row.department ?? "") !== "DVRS").reduce((sum, row) => sum + row.amount, 0);
  const recognizedDvrsRows = dvrsRows.filter((row) => row.recognized);
  const dvrsCharges = recognizedDvrsRows.reduce((sum, row) => sum + row.totalCharges, 0);
  const dvrsCost = recognizedDvrsRows.reduce((sum, row) => sum + row.totalCost, 0);
  const dvrsPaidOutflow = dvrsCostRows
    .filter((row) => String(row.paymentMethod ?? PaymentMethod.CASH).toUpperCase() === PaymentMethod.CASH)
    .filter((row) => normalizeDailyBalanceAccountName(row.settlementAccount ?? settlementAccountForMethod(row.paymentMethod ?? PaymentMethod.CASH)) === SALES_CASH_ACCOUNT)
    .reduce((sum, row) => sum + decimalToNumber(row.paidAmount), 0);
  const cashReceipts = receivingRows
    .filter((row) => String(row.method ?? "").toUpperCase() === PaymentMethod.CASH)
    .filter((row) => normalizeDailyBalanceAccountName(row.settlementAccount) === SALES_CASH_ACCOUNT)
    .reduce((sum, row) => sum + row.amount, 0);
  const cashExpenseOutflow = expenseRows
    .filter((row) => String(row.paymentMethod ?? PaymentMethod.CASH).toUpperCase() === PaymentMethod.CASH)
    .filter((row) => normalizeDailyBalanceAccountName(row.settlementAccount) === SALES_CASH_ACCOUNT)
    .reduce((sum, row) => sum + row.amount, 0);
  const purchaseOutflow = purchaseRows.reduce((sum, row) => sum + row.totalAmount, 0);
  const dailyProfit = motorcycleSales - motorcycleCosts - expenseTotal + dvrsCharges - dvrsCost;
  const cashTransferredToMMM = decimalToNumber(effectiveDayBook.transferToMMM);
  const cashTransferredToAdmin = decimalToNumber(effectiveDayBook.transferToAdminCash);

  const monthSalesSummary = monthSales.reduce(
    (sum, row) => {
      const revenue = decimalToNumber(row.subtotal) - decimalToNumber(row.discount);
      const cost = row.items.reduce((carry, item) => carry + decimalToNumber(item.model?.costPrice) * Number(item.quantity ?? 0), 0);
      sum.motorcycleSales += revenue;
      sum.motorcycleCosts += cost;
      return sum;
    },
    { motorcycleSales: 0, motorcycleCosts: 0 },
  );
  const monthExpenseTotal = monthExpenses.reduce((sum, row) => sum + decimalToNumber(row.amount), 0);
  const monthExpenseNonDvrsTotal = monthExpenses
    .filter((row: any) => String(row.department ?? "") !== "DVRS")
    .reduce((sum, row) => sum + decimalToNumber(row.amount), 0);
  const monthDvrsRecognizedRows = monthDvrsRecords.filter((row) => isDateWithinRange(row.assignedAt, monthStart, nextBusinessDate));
  const monthDvrsCharges = monthDvrsRecognizedRows.reduce((sum, row) => sum + decimalToNumber(row.totalCharges), 0);
  const monthDvrsCost = monthDvrsRecognizedRows.reduce(
    (sum, row) => sum + (row.vendorPayables ?? []).reduce((carry: number, payable: any) => carry + decimalToNumber(payable.costAmount), 0),
    0,
  );

  return {
    businessDate: businessDateKey,
    dayBook: dailyBookResponseShape(effectiveDayBook, businessDate),
    summary: {
      motorcycleSales,
      motorcycleCosts,
      expenses: expenseTotal,
      dvrsCharges,
      dvrsCost,
      cashReceipts,
      cashExpenseOutflow,
      cashTransferredToMMM,
      cashTransferredToAdmin,
      purchaseOutflow,
      dailyProfit,
    },
    monthToDate: {
      motorcycleSales: monthSalesSummary.motorcycleSales,
      motorcycleCosts: monthSalesSummary.motorcycleCosts,
      expenses: monthExpenseNonDvrsTotal,
      dvrsCharges: monthDvrsCharges,
      dvrsCost: monthDvrsCost,
      netProfit: monthSalesSummary.motorcycleSales - monthSalesSummary.motorcycleCosts - monthExpenseNonDvrsTotal + monthDvrsCharges - monthDvrsCost,
    },
    sections: {
      vouchers: voucherRows,
      voucherSummaryBySection: summarizeVoucherSections(voucherRows),
      accountBalances: summarizeAccountBalances(effectiveDayBook, voucherRows, cashReceipts, cashExpenseOutflow + dvrsPaidOutflow),
      sales: salesRows,
      bookings: bookingRows,
      receivings: receivingRows,
      corporate: corporateRows,
      installments: installmentRows,
      expenses: expenseRows,
      purchases: purchaseRows,
      deliveries: deliveryRows,
      dvrs: dvrsRows,
      stock: stockRows,
      dayClosing: {
        salesCashDrawerAccount: SALES_CASH_ACCOUNT,
        adminCashDrawerAccount: ADMIN_CASH_ACCOUNT,
        transferToMMM: cashTransferredToMMM,
        transferToAdminCash: cashTransferredToAdmin,
        transferNotes: String(effectiveDayBook.transferNotes ?? ""),
        transferPostedBy: String(effectiveDayBook.transferPostedBy ?? ""),
        transferPostedAt: effectiveDayBook.transferPostedAt ?? null,
      },
    },
  };
}

function buildModelStockMap(units: any[]) {
  const stockByModel = new Map<string, { inStockCount: number; reservedCount: number; soldCount: number; totalUnitCount: number }>();

  for (const unit of units) {
    const modelId = String(unit?.modelId ?? unit?.model?.id ?? "").trim();
    if (!modelId) continue;

    const counts = stockByModel.get(modelId) ?? {
      inStockCount: 0,
      reservedCount: 0,
      soldCount: 0,
      totalUnitCount: 0,
    };

    const status = String(unit?.status ?? "").toUpperCase();
    counts.totalUnitCount += 1;
    if (status === "IN_STOCK") counts.inStockCount += 1;
    else if (status === "RESERVED") counts.reservedCount += 1;
    else if (status === "SOLD") counts.soldCount += 1;

    stockByModel.set(modelId, counts);
  }

  return stockByModel;
}

function enrichModelsWithCatalogFields(models: any[], stockByModel = new Map()) {
  return [...models]
    .map((model) => {
      const { baseName, variantName } = normalizeModelIdentity(model);
      const stock = stockByModel.get(model.id) ?? {
        inStockCount: 0,
        reservedCount: 0,
        soldCount: 0,
        totalUnitCount: 0,
      };

      return {
        ...model,
        name: baseName,
        variant: variantName || model?.variant || null,
        baseModelName: baseName,
        variantName,
        displayName: variantName ? `${baseName} ${variantName}` : baseName,
        inStockCount: stock.inStockCount,
        reservedCount: stock.reservedCount,
        soldCount: stock.soldCount,
        totalUnitCount: stock.totalUnitCount,
      };
    })
    .sort(compareCatalogModels);
}

app.use(async (req, res, next) => {
  if (!DEMO_MODE || req.path.startsWith("/health")) {
    return next();
  }

  if (req.method === "POST" && req.path === "/auth/login") {
    const username = String(req.body?.username ?? req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const demoUsers: Record<string, { password: string; role: string; name: string; featureAccess: string[] }> = {
      admin: { password: "Admin@123", role: "Admin", name: "Admin", featureAccess: [...ALL_NAV_ACCESS, FEATURE_STC_ACCESS] },
      shaban: { password: "Shaban@123", role: "Operations", name: "Shaban", featureAccess: ["pos", "bookings", "customers", "inventory", "purchases", "quotations", "dvrs", "payments", "expenses", "daily", "reports", FEATURE_STC_ACCESS] },
      mudassir: { password: "Mudassir@123", role: "Installments", name: "Mudassir", featureAccess: ["customers", "installments", "payments", "daily", "reports"] },
      zohaib: { password: "Zohaib@123", role: "Corporate", name: "Zohaib", featureAccess: ["quotations", "corporate", "daily", "reports"] },
    };
    const hit = demoUsers[username];
    if (hit && hit.password == password) {
      const featureAccess = normalizeFeatureAccess(hit.featureAccess);
      const token = signToken({ userId: `demo-${username}`, username, role: hit.role, name: hit.name, featureAccess });
      return res.json({ token, user: { id: `demo-${username}`, username, name: hit.name, role: hit.role, featureAccess } });
    }
    return res.status(401).json({ message: "Invalid credentials" });
  }

  if (req.method === "GET" && req.path === "/dashboard") {
    const stcPos = demoPurchaseOrders.filter((p: any) => p.fundingType === "STC");
    const stcAgg = stcPos.reduce(
      (acc: any, po: any) => {
        const s = stcSummaryForPo(po.id);
        acc.outstanding += s.totals.outstanding;
        acc.overdueCount += s.totals.overdueCount;
        acc.overdueAmount += s.totals.overdueAmount;
        acc.dueNext30 += s.totals.dueNext30Amount;
        return acc;
      },
      { outstanding: 0, overdueCount: 0, overdueAmount: 0, dueNext30: 0 },
    );
    return res.json({
      cards: { todaySalesCount: 3, todaySalesAmount: 784000, creditOutstanding: 1260000, bookingsPending: 7, unitsInStock: 22, pendingBikesAhl: 4, pendingBikesStc: 2, dvrsPending: 5, installmentOverdue: 4, stcOutstanding: stcAgg.outstanding, stcDueNext30: stcAgg.dueNext30, stcOverdueCount: stcAgg.overdueCount, stcOverdueAmount: stcAgg.overdueAmount },
      salesByModel: [{ model: getDisplayModelName(demoModels[0]), qty: 14 }, { model: getDisplayModelName(demoModels[9]), qty: 8 }],
    });
  }

  if (req.method === "GET" && req.path === "/masters/models") {
    return res.json(
      enrichModelsWithCatalogFields(
        demoModels.map((m: any) => ({
          ...m,
          exFactoryPrice: m.costPrice,
          costPrice: m.dealerBookingPrice,
        })),
        buildModelStockMap(demoUnits),
      ),
    );
  }
  if (req.method === "GET" && req.path === "/masters/customers") {
    const q = String(req.query?.q ?? "").trim().toLowerCase();
    if (!q) return res.json(demoCustomers);
    return res.json(
      demoCustomers.filter(
        (c: any) => c.name.toLowerCase().includes(q) || c.cnic.toLowerCase().includes(q),
      ),
    );
  }
  if (req.method === "GET" && req.path === "/dvrs/customer-lookup") {
    const q = String(req.query?.q ?? "").trim().toLowerCase();
    if (!q) return res.json([]);
    const customerHits = demoCustomers
      .filter(
        (customer: any) =>
          String(customer.name ?? "").toLowerCase().includes(q) ||
          String(customer.cnic ?? "").toLowerCase().includes(q) ||
          String(customer.contactNumber ?? "").toLowerCase().includes(q),
      )
      .map((customer: any) =>
        buildDvrsCustomerLookupRow({
          lookupKey: `customer-${customer.id}`,
          customer,
          source: "CUSTOMER",
          sourceLabel: "Customer",
        }),
      );
    const demoNewSaleRows = demoCustomers.slice(0, 1).flatMap((customer: any) =>
      demoUnits.slice(0, 2)
        .filter(
          (unit: any) =>
            String(customer.name ?? "").toLowerCase().includes(q) ||
            String(customer.cnic ?? "").toLowerCase().includes(q) ||
            String(customer.contactNumber ?? "").toLowerCase().includes(q) ||
            String(unit.engineNumber ?? "").toLowerCase().includes(q) ||
            String(unit.chassisNumber ?? "").toLowerCase().includes(q),
        )
        .map((unit: any) =>
          buildDvrsCustomerLookupRow({
            lookupKey: `new-sale-${unit.id}`,
            customer,
            source: "NEW_SALE",
            sourceLabel: "New Sale",
            type: "NEW",
            model: getDisplayModelName(unit.model),
            engineNumber: unit.engineNumber,
            chassisNumber: unit.chassisNumber,
            referenceNumber: "INV-1",
            defaultCharges: dvrsChargeFromModelCode(unit.model?.modelCode ?? ""),
          }),
        ),
    );
    const demoSecondHandRows = demoCustomers.slice(0, 1)
      .filter(
        (customer: any) =>
          String(customer.name ?? "").toLowerCase().includes(q) ||
          String(customer.cnic ?? "").toLowerCase().includes(q) ||
          String(customer.contactNumber ?? "").toLowerCase().includes(q) ||
          "eng-sh-1".includes(q) ||
          "chs-sh-1".includes(q),
      )
      .map((customer: any) =>
        buildDvrsCustomerLookupRow({
          lookupKey: `second-hand-sale-${customer.id}`,
          customer,
          source: "SECOND_HAND_SALE",
          sourceLabel: "Second Hand Sale",
          type: "TRANSFER",
          model: "CD70",
          engineNumber: "ENG-SH-1",
          chassisNumber: "CHS-SH-1",
          referenceNumber: "SHS-1",
        }),
      );
    return res.json([...demoNewSaleRows, ...demoSecondHandRows, ...customerHits]);
  }
  if (req.method === "POST" && req.path === "/masters/customers") {
    const cnic = String(req.body?.cnic ?? "");
    const contactNumber = String(req.body?.contactNumber ?? "");
    if (!CNIC_REGEX.test(cnic)) {
      return res.status(400).json({ message: "Use format 00000-0000000-0" });
    }
    if (!CONTACT_REGEX.test(contactNumber)) {
      return res.status(400).json({ message: "Use format 0300-1234567" });
    }
    return res.status(201).json({ id: `c${Date.now()}`, ...req.body });
  }
  if (req.method === "GET" && req.path === "/masters/corporate-accounts") return res.json(demoCorporateAccounts.map((a: any) => ({ ...a, ntn: a.cnicOrNtn })));
  if (req.method === "POST" && req.path === "/masters/corporate-accounts") {
    const companyName = String(req.body?.companyName ?? "").trim();
    const contactPerson = String(req.body?.contactPerson ?? "").trim();
    const ntn = String(req.body?.ntn ?? "").trim();
    const address = String(req.body?.address ?? "").trim();
    const phone = String(req.body?.phone ?? "").trim();
    if (companyName.length < 2) return res.status(400).json({ message: "Company name is required" });
    if (!NTN_REGEX.test(ntn)) return res.status(400).json({ message: "NTN must be in format 0000000-0" });
    if (!CONTACT_REGEX.test(phone)) return res.status(400).json({ message: "Use format 0300-1234567" });
    if (address.length < 5) return res.status(400).json({ message: "Address is required" });
    const created = { id: `co${Date.now()}`, companyName, contactPerson, cnicOrNtn: ntn, address, phone, ntn };
    demoCorporateAccounts.unshift(created);
    return res.status(201).json(created);
  }
  if (req.method === "GET" && req.path.startsWith("/masters/installment-plans")) return res.json([{ id: "seed-cd70-plan", tenureMonths: 12, monthlyInstallmentAmount: 10500 }]);

  if (req.method === "GET" && req.path === "/bookings") {
    return res.json([
      { id: "b1", bookingNumber: "BK-202602211", customer: demoCustomers[0], bookingType: "PARTIAL", totalAmount: 157900, remainingAmount: 107900, convertedToSaleId: null },
    ]);
  }
  if (req.method === "POST" && req.path === "/bookings") return res.status(201).json({ id: `b${Date.now()}`, bookingNumber: `BK-${Date.now()}`, ...req.body });

  if (req.method === "GET" && req.path === "/inventory/units") {
    const q = String(req.query?.q ?? "").trim().toLowerCase();
    const status = String(req.query?.status ?? "").trim().toUpperCase();
    return res.json(
      demoUnits.filter((u: any) => {
        const matchStatus = status ? String(u.status).toUpperCase() === status : true;
        const matchQ = q
          ? [u.engineNumber, u.chassisNumber, u.poNumber, u.doNumber, u.model?.name]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(q))
          : true;
        return matchStatus && matchQ;
      }),
    );
  }
  if (req.method === "GET" && req.path === "/purchases/orders") {
    return res.json(
      demoPurchaseOrders.map((po: any) => ({
        ...po,
        paymentProcedure: po.paymentProcedure ?? decodePurchasePaymentReference(po.paymentReference),
      })),
    );
  }

  if (req.method === "POST" && req.path === "/purchases/orders") {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!req.body?.poNumber || items.length === 0) {
      return res.status(400).json({ message: "PO number and at least one item required" });
    }
    const fundingType = String(req.body.fundingType ?? "AHL").toUpperCase();
    if (!["AHL", "STC"].includes(fundingType)) {
      return res.status(400).json({ message: "Funding type must be AHL or STC" });
    }
    const normalizedItems = items.map((it: any, idx: number) => {
      const model = demoModels.find((m: any) => m.id === it.modelId);
      return { id: `poi-${Date.now()}-${idx}`, modelId: it.modelId, quantity: Number(it.quantity ?? 0), model };
    });
    const totalAmount = normalizedItems.reduce((sum: number, it: any) => {
      const model = it.model;
      const unit = fundingType === "STC" ? Number(model?.salePrice ?? 0) : Number(model?.dealerBookingPrice ?? model?.costPrice ?? 0);
      return sum + Number(it.quantity ?? 0) * unit;
    }, 0);
    let payment;
    try {
      payment = normalizePaymentProcedure(req.body?.payment, totalAmount);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid payment procedure" });
    }

    const created = {
      id: `po${demoPoSeq++}`,
      poNumber: String(req.body.poNumber),
      date: currentSystemEntryDate().toISOString(),
      totalAmount,
      paymentReference: encodePurchasePaymentReference(payment),
      paymentProcedure: payment,
      status: "PAID",
      fundingType,
      items: normalizedItems,
      deliveryOrders: [],
    };
    demoPurchaseOrders.unshift(created);
    return res.status(201).json(created);
  }
  if (req.method === "POST" && /^\/purchases\/orders\/[^/]+\/delivery-orders$/.test(req.path)) {
    const poId = req.path.split("/")[3];
    const po = demoPurchaseOrders.find((p) => p.id === poId);
    if (!po) return res.status(404).json({ message: "Purchase order not found" });
    const units = Array.isArray(req.body?.units) ? req.body.units : [];

    const requestedByModel = new Map<string, number>();
    for (const u of units) requestedByModel.set(u.modelId, (requestedByModel.get(u.modelId) ?? 0) + 1);
    const receivedByModel = new Map<string, number>();
    for (const d of po.deliveryOrders ?? []) {
      for (const ru of d.receivingUnits ?? []) {
        receivedByModel.set(ru.modelId, (receivedByModel.get(ru.modelId) ?? 0) + 1);
      }
    }
    for (const item of po.items ?? []) {
      const pending = Number(item.quantity) - (receivedByModel.get(item.modelId) ?? 0);
      const requested = requestedByModel.get(item.modelId) ?? 0;
      if (requested > pending) {
        return res.status(400).json({ message: `Requested qty exceeds pending for ${item.model?.name ?? item.modelId}` });
      }
    }

    const engineSet = new Set<string>();
    const chassisSet = new Set<string>();
    for (const u of units) {
      const e = String(u.engineNumber ?? "").trim();
      const c = String(u.chassisNumber ?? "").trim();
      if (!e || !c) return res.status(400).json({ message: "Engine and chassis are required" });
      if (engineSet.has(e)) return res.status(400).json({ message: "Duplicate engine number in this DO" });
      if (chassisSet.has(c)) return res.status(400).json({ message: "Duplicate chassis number in this DO" });
      engineSet.add(e);
      chassisSet.add(c);
    }

    const allReceiving = demoPurchaseOrders.flatMap((p: any) => (p.deliveryOrders ?? []).flatMap((d: any) => d.receivingUnits ?? []));
    for (const u of units) {
      const existsInStock = demoUnits.some((x: any) => x.engineNumber === u.engineNumber || x.chassisNumber === u.chassisNumber);
      const existsInReceiving = allReceiving.some((x: any) => x.engineNumber === u.engineNumber || x.chassisNumber === u.chassisNumber);
      if (existsInStock || existsInReceiving) {
        return res.status(400).json({ message: `Engine/chassis already exists: ${u.engineNumber} / ${u.chassisNumber}` });
      }
    }

    const created = {
      id: `do${demoDoSeq++}`,
      doNumber: String(req.body?.doNumber ?? `DO-${Date.now()}`),
      date: req.body?.date ?? new Date().toISOString(),
      locked: false,
      confirmed: false,
      receivingUnits: units.map((u: any, idx: number) => ({
        id: `ru-${Date.now()}-${idx}`,
        modelId: u.modelId,
        color: u.color,
        engineNumber: u.engineNumber,
        chassisNumber: u.chassisNumber,
      })),
    };
    po.deliveryOrders.push(created);
    const totalOrdered = (po.items ?? []).reduce((a: number, i: any) => a + Number(i.quantity ?? 0), 0);
    const totalReceived = (po.deliveryOrders ?? []).reduce((a: number, d: any) => a + (d.receivingUnits?.length ?? 0), 0);
    po.status = totalReceived >= totalOrdered ? "FULLY_RECEIVED" : "PARTIALLY_RECEIVED";
    return res.status(201).json(created);
  }
  if (req.method === "POST" && /^\/delivery-orders\/[^/]+\/confirm$/.test(req.path)) {
    const doId = req.path.split("/")[2];
    for (const po of demoPurchaseOrders) {
      const d = (po.deliveryOrders ?? []).find((x: any) => x.id === doId);
      if (d) {
        d.locked = true;
        d.confirmed = true;
        po.status = "PARTIALLY_RECEIVED";
        return res.json({ message: "Confirmed and locked", id: doId });
      }
    }
    return res.status(404).json({ message: "Delivery order not found" });
  }
  if (req.method === "GET" && req.path === "/corporate-sales") return res.json(demoCorporateSales);
  if (req.method === "POST" && req.path === "/corporate-sales") {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const grossAmount = items.reduce((acc: number, it: any) => {
      const qty = Number(it?.quantity ?? 0);
      const model = demoModels.find((m: any) => m.id === it?.modelId);
      return acc + qty * Number(model?.salePrice ?? 0);
    }, 0);
    const totalQty = items.reduce((acc: number, it: any) => acc + Number(it?.quantity ?? 0), 0);
    const discount = Number(req.body?.discount ?? 0);
    const discountPerUnit = totalQty > 0 ? discount / totalQty : 0;
    const netAmount = Math.max(grossAmount - discount, 0);
    let payment;
    try {
      payment = normalizePaymentProcedure(req.body?.payment, netAmount);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid payment procedure" });
    }
    const account = demoCorporateAccounts.find((a: any) => a.id === req.body?.corporateAccountId);
    const created = {
      id: `cor${demoCorpSeq++}`,
      requestNumber: `CORP-${Date.now()}`,
      corporateAccount: account ? { companyName: account.companyName, ntn: account.cnicOrNtn } : { companyName: "Corporate Account" },
      poNumber: req.body?.poNumber,
      poDate: currentSystemEntryDate().toISOString(),
      items,
      instrument: instrumentFromPaymentProcedure(payment, netAmount),
      paymentProcedure: payment,
      status: "DRAFT",
      discount,
      discountPerUnit,
      grossAmount,
      netAmount,
    };
    demoCorporateSales.unshift(created);
    return res.status(201).json(created);
  }
  if (req.method === "PATCH" && /^\/corporate-sales\/[^/]+\/status$/.test(req.path)) {
    const id = req.path.split("/")[2];
    const row = demoCorporateSales.find((c: any) => c.id === id);
    if (!row) return res.status(404).json({ message: "Corporate sale not found" });
    row.status = String(req.body?.status ?? row.status);
    return res.json(row);
  }

  if (req.method === "GET" && req.path === "/expenses") {
    const scopedDepartment = scopedExpenseDepartmentForAuth(req.auth);
    const requestedDepartment = String(req.query?.department ?? "").trim();
    if (scopedDepartment && requestedDepartment && requestedDepartment !== scopedDepartment) {
      return res.status(403).json({ message: `You can only view ${scopedDepartment} expenses` });
    }
    const department = scopedDepartment ?? requestedDepartment;
    const start = String(req.query?.start ?? "").trim();
    const end = String(req.query?.end ?? "").trim();
    const startDate = start ? new Date(start) : null;
    const endDate = end ? new Date(end) : null;

    return res.json(
      expenseStore.filter((r: any) => {
        const depOk = department ? r.department === department : true;
        const rowDate = new Date(r.date);
        const startOk = startDate ? rowDate >= startDate : true;
        const endOk = endDate ? rowDate <= endDate : true;
        return depOk && startOk && endOk;
      }),
    );
  }
  if (req.method === "POST" && req.path === "/expenses") {
    const scopedDepartment = scopedExpenseDepartmentForAuth(req.auth);
    if (scopedDepartment && String(req.body?.department ?? "") !== scopedDepartment) {
      return res.status(403).json({ message: `You can only post ${scopedDepartment} expenses` });
    }
    const row = {
      id: `exp${expenseSeq++}`,
      department: scopedDepartment ?? String(req.body?.department ?? "Showroom Sale"),
      category: String(req.body?.category ?? "General"),
      amount: Number(req.body?.amount ?? 0),
      date: req.body?.date ?? new Date().toISOString(),
      notes: String(req.body?.notes ?? ""),
    };
    expenseStore.unshift(row);
    return res.status(201).json(row);
  }
  if (req.method === "GET" && req.path === "/daily-books/by-date") {
    try {
      const { businessDate } = parseBusinessDateInput(req.query?.date);
      return res.json(buildDemoDailyBook(businessDate));
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid business date" });
    }
  }
  if (req.method === "PUT" && req.path === "/daily-books/by-date") {
    try {
      const { businessDate, businessDateKey } = parseBusinessDateInput(req.body?.date);
      const existing = buildDemoDailyBook(businessDate);
      Object.assign(existing, { ...normalizeDailyBookPayload(req.body, businessDate), businessDate: businessDateKey });
      return res.json(existing);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid business date" });
    }
  }
  if (req.method === "GET" && req.path === "/daily-vouchers") {
    try {
      const { businessDateKey } = parseBusinessDateInput(req.query?.date);
      const section = String(req.query?.section ?? "").trim();
      const rows = dailyVoucherStore.filter((row) => row.businessDate === businessDateKey && (!section || row.section === section));
      return res.json(rows);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid business date" });
    }
  }
  if (req.method === "POST" && req.path === "/daily-vouchers") {
    try {
      const { businessDate, businessDateKey } = parseBusinessDateInput(req.body?.date);
      buildDemoDailyBook(businessDate);
      const amountIn = Number(req.body?.amountIn ?? 0);
      const amountOut = Number(req.body?.amountOut ?? 0);
      if (amountIn <= 0 && amountOut <= 0) {
        return res.status(400).json({ message: "Amount in or amount out is required" });
      }
      const row = {
        id: `dv-${dailyVoucherSeq++}`,
        voucherNumber: `DLY-${Date.now()}`,
        businessDate: businessDateKey,
        section: String(req.body?.section ?? "General"),
        entryType: String(req.body?.entryType ?? "RECEIPT"),
        account: String(req.body?.account ?? "Cash"),
        counterparty: String(req.body?.counterparty ?? ""),
        category: String(req.body?.category ?? ""),
        description: String(req.body?.description ?? ""),
        amountIn,
        amountOut,
        quantity: Number(req.body?.quantity ?? 0) || undefined,
        modelId: req.body?.modelId ? String(req.body.modelId) : undefined,
        paymentMethod: req.body?.paymentMethod ? String(req.body.paymentMethod) : undefined,
        referenceNumber: String(req.body?.referenceNumber ?? ""),
        notes: String(req.body?.notes ?? ""),
        createdAt: new Date().toISOString(),
      };
      dailyVoucherStore.unshift(row);
      return res.status(201).json(row);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid business date" });
    }
  }
  if (req.method === "GET" && req.path === "/installments/applications") return res.json([{ id: "ins1", applicationNumber: "INS-1", customer: demoCustomers[0], status: "VERIFIED", guarantors: [{ id: "g1" }], documents: [{ id: "d1" }] }]);
  if (req.method === "GET" && req.path === "/dvrs") {
    return res.json([{
      id: "dv1",
      dvrsNumber: "DVRS-1",
      customer: demoCustomers[0],
      type: "NEW",
      model: "CD70 RED",
      engineNumber: "ENG-1000",
      chassisNumber: "CHS-2000",
      assignedNumber: "",
      totalCharges: 12000,
      paidAmount: 8000,
      remainingAmount: 4000,
      movements: [],
      status: "ACTIVE",
    }]);
  }
  if (req.method === "GET" && req.path === "/dvrs/vendors") return res.json(DVRS_VENDORS);
  if (req.method === "GET" && req.path === "/dvrs/payables-summary") {
    const ids = ["dv1"];
    const mapped: Record<string, { totalCost: number; totalPaid: number; totalPayable: number }> = {};
    for (const id of ids) mapped[id] = dvrsPayableSummaryFromStore(id);
    return res.json(mapped);
  }
  if (req.method === "GET" && /^\/dvrs\/[^/]+\/payables$/.test(req.path)) {
    const dvrsId = req.path.split("/")[2];
    const entries = dvrsPayablesStore.filter((x) => x.dvrsId === dvrsId);
    return res.json({ entries, summary: dvrsPayableSummaryFromStore(dvrsId) });
  }
  if (req.method === "POST" && /^\/dvrs\/[^/]+\/payables$/.test(req.path)) {
    const dvrsId = req.path.split("/")[2];
    const vendor = String(req.body?.vendor ?? "");
    if (!DVRS_VENDORS.includes(vendor)) {
      return res.status(400).json({ message: "Invalid vendor" });
    }
    const costAmount = Number(req.body?.costAmount ?? 0);
    const paidAmount = Number(req.body?.paidAmount ?? 0);
    if (costAmount <= 0) return res.status(400).json({ message: "Cost amount must be greater than 0" });
    if (paidAmount < 0 || paidAmount > costAmount) return res.status(400).json({ message: "Paid must be between 0 and cost" });
    const row = {
      id: `dvp${dvrsPayableSeq++}`,
      dvrsId,
      vendor,
      costAmount,
      paidAmount,
      date: String(req.body?.date ?? new Date().toISOString()),
      notes: String(req.body?.notes ?? ""),
    };
    dvrsPayablesStore.unshift(row);
    expenseStore.unshift({
      id: `exp-dvrs-${Date.now()}`,
      department: "DVRS",
      category: `Vendor Cost - ${vendor}`,
      amount: costAmount,
      date: row.date,
      notes: `DVRS ${dvrsId} | Demo vendor payable`,
    });
    return res.status(201).json({ row, summary: dvrsPayableSummaryFromStore(dvrsId) });
  }
  if (req.method === "POST" && /^\/dvrs\/[^/]+\/assign-number$/.test(req.path)) {
    const dvrsId = req.path.split("/")[2];
    return res.json({
      id: dvrsId,
      assignedNumber: String(req.body?.assignedNumber ?? "LEA-0001"),
      assignedAt: String(req.body?.assignedDate ?? new Date().toISOString()),
      status: "CLOSED",
    });
  }
  if (req.method === "GET" && req.path === "/receivables") return res.json([{ id: "r1", customer: demoCustomers[0], salesInvoice: { invoiceNumber: "INV-1" }, dueDate: new Date().toISOString(), totalDue: 78000, status: "OPEN" }]);

  if (req.method === "GET" && req.path === "/reports/sales") {
    const reportScopeError = enforceReportScope(req.auth, "sales");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json({ rows: [{ id: "s1", invoiceNumber: "INV-1", customer: demoCustomers[0], subtotal: 157900, remainingAmount: 78000 }], totals: { subtotal: 157900, paid: 79900, remaining: 78000 } });
  }
  if (req.method === "GET" && req.path === "/reports/daily") {
    const today = toDateOnlyString(currentSystemEntryDate());
    const report = {
      businessDate: String(req.query?.date ?? today),
      dayBook: buildDemoDailyBook(currentSystemEntryDate()),
      summary: { motorcycleSales: 157900, motorcycleCosts: 151742, expenses: expenseStore.reduce((sum, row) => sum + Number(row.amount ?? 0), 0), dvrsCharges: 12000, dvrsCost: dvrsPayableSummaryFromStore("dv1").totalCost, dailyProfit: 157900 - 151742 - expenseStore.reduce((sum, row) => sum + Number(row.amount ?? 0), 0) + 12000 - dvrsPayableSummaryFromStore("dv1").totalCost, cashReceipts: 79900, purchaseOutflow: 0 },
      monthToDate: { motorcycleSales: 157900, motorcycleCosts: 151742, expenses: expenseStore.reduce((sum, row) => sum + Number(row.amount ?? 0), 0), dvrsCharges: 12000, dvrsCost: dvrsPayableSummaryFromStore("dv1").totalCost, netProfit: 157900 - 151742 - expenseStore.reduce((sum, row) => sum + Number(row.amount ?? 0), 0) + 12000 - dvrsPayableSummaryFromStore("dv1").totalCost },
      sections: {
        vouchers: dailyVoucherStore,
        voucherSummaryBySection: [],
        accountBalances: [],
        sales: [{ invoiceNumber: "INV-1", customer: "Ali Raza", model: "CD70 RED", quantity: 1, revenue: 157900, cost: 151742, profit: 6158, paid: 79900, remaining: 78000 }],
        bookings: [],
        receivings: [],
        corporate: [{ requestNumber: "CORP-1", company: "FAISALABAD TEXTILE GROUP", poNumber: "PO-C1", models: "CD70 x 6", totalQuantity: 6, grossAmount: 947400, discount: 0, netAmount: 947400, status: "APPROVED_BY_AHL", createdToday: today, deliveryOrdersToday: "DO-C1", unitsReceivedToday: 2, unitsDeliveredToday: 1 }],
        installments: [{ applicationNumber: "INS-1", customer: "ALI RAZA", model: "CD70 RED", plan: "12 MONTHS", status: "ACTIVE", createdToday: today, verifiedToday: "", deliveredToday: "", upfrontReceivedToday: 31500, collectionReceivedToday: 0, outstandingBalance: 126000, monthlyInstallmentAmount: 10500, allocatedUnit: "GH123 / CD123", ledgerEntriesToday: 1 }],
        expenses: expenseStore,
        purchases: [],
        deliveries: [],
        dvrs: [{ dvrsNumber: "DVRS-1", customer: "Ali Raza", totalCharges: 12000, receivedAmount: 4000, totalCost: dvrsPayableSummaryFromStore("dv1").totalCost, profit: 12000 - dvrsPayableSummaryFromStore("dv1").totalCost }],
        stock: [],
      },
    };
    return res.json(report);
  }
  if (req.method === "GET" && req.path === "/reports/profit-loss") {
    const reportScopeError = enforceReportScope(req.auth, "profit-loss");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json({ rows: [{ invoice: "INV-1", revenue: 157900, cost: 146000, netProfit: 11900 }] });
  }
  if (req.method === "GET" && req.path === "/reports/receivables") {
    const reportScopeError = enforceReportScope(req.auth, "receivables");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json([{ id: "r1", customer: demoCustomers[0], dueDate: new Date().toISOString(), totalDue: 78000, status: "OPEN" }]);
  }
  if (req.method === "GET" && req.path === "/reports/installments") {
    const reportScopeError = enforceReportScope(req.auth, "installments");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json({ rows: [{ application: "INS-1", customer: "Ali Raza", status: "VERIFIED", overdue: 1 }] });
  }
  if (req.method === "GET" && req.path === "/reports/corporate-sales") {
    const reportScopeError = enforceReportScope(req.auth, "corporate");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json({ rows: [{ request: "CORP-1", company: "Faisalabad Textile Group", poNumber: "PO-C1", qty: 6, status: "SUBMITTED_TO_AHL" }] });
  }
  if (req.method === "GET" && req.path === "/reports/purchase-inventory") {
    if (["installments", "corporate", "sales manager"].includes(normalizedAuthRole(req.auth))) {
      return res.status(403).json({ message: "You cannot access purchase inventory reports" });
    }
    return res.json({ rows: [{ poNumber: "PO-1", ordered: 10, received: 4, pending: 6, status: "PARTIALLY_RECEIVED" }] });
  }
  if (req.method === "GET" && req.path === "/reports/dvrs") {
    if (["installments", "corporate", "sales manager"].includes(normalizedAuthRole(req.auth))) {
      return res.status(403).json({ message: "You cannot access DVRS reports" });
    }
    return res.json({ rows: [{ dvrsNumber: "DVRS-1", customer: "Ali Raza", type: "NEW", status: "ACTIVE", totalCharges: 12000 }] });
  }
  if (req.method === "GET" && req.path === "/second-hand/profit") {
    const reportScopeError = enforceReportScope(req.auth, "second-hand");
    if (reportScopeError) return res.status(403).json({ message: reportScopeError });
    return res.json({ rows: [{ invoice: "SHS-1", engine: "ENG-SH-1", saleAmount: 95000, totalCost: 82000, profit: 13000 }], totalProfit: 13000 });
  }

  if (req.method === "GET" && req.path.startsWith("/print/")) {
    const buffer = await buildA5Pdf({ title: "Demo A5 Print", docNo: "DEMO-PRINT", createdBy: "Demo User", lines: [{ label: "Mode", value: "Demo" }, { label: "Path", value: req.path }] });
    res.setHeader("Content-Type", "application/pdf");
    return res.send(buffer);
  }

  if (req.method === "POST" && req.path === "/sales/direct") {
    if (!req.body?.unitId) {
      return res.status(400).json({ message: "Unit is compulsory" });
    }
    return res.status(201).json({
      sale: { id: `sale-${Date.now()}`, invoiceNumber: `INV-${Date.now()}` },
      payment: { id: `pay-${Date.now()}` },
    });
  }

  if (["POST", "PATCH"].includes(req.method)) {
    return res.status(200).json({ ok: true, id: `demo-${Date.now()}` });
  }

  return next();
});

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION ?? "auto",
  credentials: process.env.S3_ACCESS_KEY && process.env.S3_SECRET_KEY
    ? {
        accessKeyId: process.env.S3_ACCESS_KEY,
        secretAccessKey: process.env.S3_SECRET_KEY,
      }
    : undefined,
  forcePathStyle: true,
});

async function audit(entityType: string, entityId: string, action: string, actorId: string, before?: unknown, after?: unknown, reason?: string) {
  await prisma.auditLog.create({
    data: {
      entityType,
      entityId,
      action,
      actorId,
      before: before as Prisma.InputJsonValue,
      after: after as Prisma.InputJsonValue,
      reason,
    },
  });
}

function blockIfLocked(status?: string | null) {
  return status === "LOCKED" || status === "CLOSED";
}

function dvrsChargeFromModelCode(modelCode: string) {
  const defaultDvrsByCode: Record<string, number> = {
    CD70: 7500,
    CDDREAM: 7700,
    PRIDOR: 8000,
    CG125: 8500,
    CG125SE: 9000,
    CG125SGOLD: 9000,
    CB125FSE: 9500,
    CB150F: 10000,
    CG150: 10000,
    ICONE: 9000,
  };
  const code = (modelCode ?? "").toUpperCase();
  const codeKey = Object.keys(defaultDvrsByCode).find((k) => code.includes(k)) ?? "";
  return codeKey ? defaultDvrsByCode[codeKey] : 0;
}

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/auth/login", async (req, res) => {
  if (!ALLOW_LEGACY_SHOWROOM_LOGIN) {
    return res.status(410).json({ message: "Use the Business ERP login on localhost:5173 to open the 3S showroom shop." });
  }

  const schema = z.object({ username: z.string().min(3), password: z.string().min(6) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const username = parsed.data.username.trim().toLowerCase();
  const user = await prisma.user.findFirst({ where: { OR: [{ username }, { email: username }] }, include: { role: true } });
  if (!user || !user.active) {
    return res.status(401).json({ message: "Invalid credentials" });
  }
  const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!ok) {
    return res.status(401).json({ message: "Invalid credentials" });
  }

  const featureAccess = normalizeFeatureAccess(user.featureAccess);
  const token = signToken({ userId: user.id, username: user.username, role: user.role.name, name: user.fullName, featureAccess });
  return res.json({ token, user: userResponseShape({ ...user, featureAccess }) });
});

app.post("/auth/erp-bridge", async (req, res) => {
  const schema = z.object({ token: z.string().min(20), shopId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  if (!ERP_JWT_SECRET) {
    return res.status(500).json({ message: "ERP bridge secret is not configured" });
  }

  let erpPayload: any;
  try {
    erpPayload = jwt.verify(parsed.data.token, ERP_JWT_SECRET);
  } catch {
    return res.status(401).json({ message: "ERP session is invalid or expired" });
  }

  const roles = Array.isArray(erpPayload.roles) ? erpPayload.roles.map((role: unknown) => String(role)) : [];
  const permissions = Array.isArray(erpPayload.permissions)
    ? erpPayload.permissions.map((permission: unknown) => String(permission))
    : [];
  const shopIds = Array.isArray(erpPayload.shopIds) ? erpPayload.shopIds.map((shopId: unknown) => String(shopId)) : [];
  const moduleAccess = Array.isArray(erpPayload.moduleAccess)
    ? erpPayload.moduleAccess.map((moduleKey: unknown) => String(moduleKey))
    : [];
  const financeAccess = Array.isArray(erpPayload.financeAccess)
    ? erpPayload.financeAccess.map((financeKey: unknown) => String(financeKey))
    : [];
  const username = String(erpPayload.username ?? "").trim().toLowerCase();
  const requestedShopId = parsed.data.shopId.trim();
  const canEnterShowroom =
    roles.includes("System Admin") ||
    ((moduleAccess.length === 0 || moduleAccess.includes("showroom")) &&
      (roles.some((role: string) => role.toLowerCase().includes("showroom")) || permissions.includes("showroom.manage")));
  const canUseRequestedShop = roles.includes("System Admin") || shopIds.includes(requestedShopId);

  if (!username || !canEnterShowroom || !canUseRequestedShop) {
    return res.status(403).json({ message: "This ERP user is not allowed to open this 3S showroom shop" });
  }

  const lowerRoleText = roles.join(" ").toLowerCase();
  const isErpAdmin = roles.includes("System Admin") || lowerRoleText.includes("admin");
  let roleName = "Operations";
  let featureAccess: string[] = ["pos", "bookings", "customers", "inventory", "purchases", "quotations", "dvrs", "payments", "expenses", "daily", "reports"];

  if (isErpAdmin) {
    roleName = "Admin";
    featureAccess = [...ALL_NAV_ACCESS, FEATURE_STC_ACCESS, FEATURE_INSTALLMENT_PACKAGE_MASTER];
  } else if (lowerRoleText.includes("installment")) {
    roleName = "Installments";
    featureAccess = ["customers", "installments", "payments", "daily", "reports"];
  } else if (lowerRoleText.includes("corporate")) {
    roleName = "Corporate";
    featureAccess = ["quotations", "corporate", "daily", "reports"];
  } else if (lowerRoleText.includes("account")) {
    roleName = "Accounts";
    featureAccess = ["payments", "expenses", "daily", "reports"];
  } else if (lowerRoleText.includes("inventory") || lowerRoleText.includes("store")) {
    roleName = "Store and Inventory";
    featureAccess = ["inventory", "purchases", "daily", "reports"];
  }

  if (
    lowerRoleText.includes("stc") ||
    financeAccess.includes("cash-control") ||
    financeAccess.includes("full-accounting") ||
    permissions.includes("accounts.manage")
  ) {
    featureAccess = Array.from(new Set([...featureAccess, FEATURE_STC_ACCESS]));
  }

  const role = await prisma.role.upsert({
    where: { name: roleName },
    update: {},
    create: { name: roleName, description: `${roleName} access created by ERP bridge` },
  });
  const email = `${username}@erp.local`;
  const fullName = String(erpPayload.name ?? erpPayload.fullName ?? erpPayload.username ?? "ERP User").trim();
  const passwordHash = await bcrypt.hash(randomUUID(), 10);
  const existing = await prisma.user.findFirst({ where: { OR: [{ username }, { email }] }, include: { role: true } });
  const user = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: {
          email,
          fullName,
          roleId: role.id,
          active: true,
          featureAccess: normalizeFeatureAccess(featureAccess),
        },
        include: { role: true },
      })
    : await prisma.user.create({
        data: {
          username,
          email,
          fullName,
          passwordHash,
          roleId: role.id,
          active: true,
          featureAccess: normalizeFeatureAccess(featureAccess),
        },
        include: { role: true },
      });

  const normalizedFeatureAccess = normalizeFeatureAccess(user.featureAccess);
  const legacyToken = signToken({
    userId: user.id,
    username: user.username,
    role: user.role.name,
    name: user.fullName,
    shopId: requestedShopId,
    featureAccess: normalizedFeatureAccess,
  });

  return res.json({ token: legacyToken, user: userResponseShape({ ...user, featureAccess: normalizedFeatureAccess }) });
});

app.get("/admin/roles", requireAuth, requireRole(["Admin"]), async (_req, res) => {
  const roles = await prisma.role.findMany({ orderBy: { name: "asc" } });
  res.json(roles);
});

app.get("/admin/users", requireAuth, requireRole(["Admin"]), async (_req, res) => {
  const users = await prisma.user.findMany({
    include: { role: true },
    orderBy: [{ active: "desc" }, { createdAt: "desc" }],
  });
  res.json(users.map(userResponseShape));
});

app.post("/admin/users", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({
    username: z.string().min(3),
    email: z.string().email(),
    password: z.string().min(6),
    fullName: z.string().min(2),
    roleId: z.string().min(1),
    active: z.boolean().optional().default(true),
    featureAccess: z.array(z.enum(USER_FEATURE_ACCESS)).optional().default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const role = await prisma.role.findUnique({ where: { id: parsed.data.roleId } });
  if (!role) {
    return res.status(404).json({ message: "Role not found" });
  }

  try {
    const created = await prisma.user.create({
      data: {
        username: parsed.data.username.trim().toLowerCase(),
        email: parsed.data.email.trim().toLowerCase(),
        passwordHash: await bcrypt.hash(parsed.data.password, 10),
        fullName: parsed.data.fullName.trim().toUpperCase(),
        roleId: parsed.data.roleId,
        active: Boolean(parsed.data.active),
        featureAccess: normalizeFeatureAccess(parsed.data.featureAccess),
      },
      include: { role: true },
    });
    await audit("User", created.id, "CREATE", req.auth!.userId, undefined, userResponseShape(created));
    res.status(201).json(userResponseShape(created));
  } catch (error: any) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = Array.isArray(error.meta?.target) ? error.meta.target.join(",") : String(error.meta?.target ?? "");
      if (target.includes("email")) {
        return res.status(409).json({ message: "Email already exists" });
      }
      if (target.includes("username")) {
        return res.status(409).json({ message: "Username already exists" });
      }
    }
    throw error;
  }
});

app.patch("/admin/users/:id", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({
    username: z.string().min(3),
    email: z.string().email(),
    password: z.string().min(6).optional(),
    fullName: z.string().min(2),
    roleId: z.string().min(1),
    active: z.boolean().optional().default(true),
    featureAccess: z.array(z.enum(USER_FEATURE_ACCESS)).optional().default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const current = await prisma.user.findUnique({ where: { id: req.params.id }, include: { role: true } });
  if (!current) {
    return res.status(404).json({ message: "User not found" });
  }
  const role = await prisma.role.findUnique({ where: { id: parsed.data.roleId } });
  if (!role) {
    return res.status(404).json({ message: "Role not found" });
  }

  try {
    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        username: parsed.data.username.trim().toLowerCase(),
        email: parsed.data.email.trim().toLowerCase(),
        fullName: parsed.data.fullName.trim().toUpperCase(),
        roleId: parsed.data.roleId,
        active: Boolean(parsed.data.active),
        featureAccess: normalizeFeatureAccess(parsed.data.featureAccess),
        ...(parsed.data.password ? { passwordHash: await bcrypt.hash(parsed.data.password, 10) } : {}),
      },
      include: { role: true },
    });
    await audit("User", updated.id, "UPDATE", req.auth!.userId, userResponseShape(current), userResponseShape(updated));
    res.json(userResponseShape(updated));
  } catch (error: any) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = Array.isArray(error.meta?.target) ? error.meta.target.join(",") : String(error.meta?.target ?? "");
      if (target.includes("email")) {
        return res.status(409).json({ message: "Email already exists" });
      }
      if (target.includes("username")) {
        return res.status(409).json({ message: "Username already exists" });
      }
    }
    throw error;
  }
});

app.get("/admin/backups", requireAuth, requireRole(["Admin"]), async (_req, res) => {
  const overview = await getSystemBackupOverview();
  res.json(overview);
});

app.put("/admin/backups/config", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({
    enabled: z.boolean(),
    frequency: z.enum(["DAILY", "WEEKLY"]),
    dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
    timeOfDay: z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/),
    includeUploads: z.boolean().optional().default(true),
    mirrorEnabled: z.boolean().optional().default(false),
    mirrorPath: z.string().trim().optional().nullable(),
    encryptionEnabled: z.boolean().optional().default(false),
    encryptionPassword: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  try {
    const before = await ensureSystemBackupConfig();
    const updated = await saveSystemBackupConfig(parsed.data);
    await audit("SystemBackupConfig", before.id, "UPDATE", req.auth!.userId, before, updated);
    res.json(updated);
  } catch (error: any) {
    res.status(400).json({ message: String(error?.message ?? error ?? "Failed to save backup config") });
  }
});

app.post("/admin/backups/run", requireAuth, requireRole(["Admin"]), async (req, res) => {
  try {
    const archive = await runSystemBackup({ triggerSource: "MANUAL", createdById: req.auth!.userId });
    await audit("SystemBackup", archive.id, "RUN", req.auth!.userId, undefined, archive).catch((error) => {
      console.warn("Backup audit failed:", error);
    });
    res.status(201).json(archive);
  } catch (error: any) {
    const messageText = String(error?.message ?? error ?? "Backup failed");
    const statusCode = messageText.toLowerCase().includes("already running") ? 409 : 500;
    res.status(statusCode).json({ message: messageText });
  }
});

app.post("/admin/backups/upload", requireAuth, requireRole(["Admin"]), uploadBackupPackage, async (req, res) => {
  const uploaded = req.file as Express.Multer.File | undefined;
  if (!uploaded?.path) {
    return res.status(400).json({ message: "Select a backup package to upload" });
  }
  try {
    const archive = await importSystemBackupArchiveFromFile({
      sourcePath: uploaded.path,
      fileName: uploaded.originalname,
      createdById: req.auth!.userId,
    });
    await audit("SystemBackup", archive.id, "UPLOAD", req.auth!.userId, undefined, archive).catch((error) => {
      console.warn("Backup upload audit failed:", error);
    });
    res.status(201).json(archive);
  } catch (error: any) {
    res.status(400).json({ message: String(error?.message ?? error ?? "Backup upload failed") });
  } finally {
    await fs.rm(uploaded.path, { force: true }).catch(() => null);
  }
});

app.get("/admin/backups/:id/download", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const archive = await getSystemBackupArchiveById(req.params.id);
  if (!archive) {
    return res.status(404).json({ message: "Backup not found" });
  }
  try {
    await fs.access(String(archive.filePath ?? ""));
  } catch {
    return res.status(404).json({ message: "Backup file is missing from storage" });
  }
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  return res.download(String(archive.filePath), String(archive.fileName ?? `backup-${archive.id}.zip`));
});

app.post("/admin/backups/:id/restore", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({
    restorePassword: z.string().trim().optional(),
    reason: z.string().trim().min(5),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  try {
    const result = await restoreSystemBackupArchive(req.params.id, {
      restorePassword: parsed.data.restorePassword,
      reason: parsed.data.reason,
      restoredById: req.auth!.userId,
    });
    res.status(200).json(result);
  } catch (error: any) {
    const messageText = String(error?.message ?? error ?? "Restore failed");
    const lowered = messageText.toLowerCase();
    const statusCode =
      lowered.includes("not found") || lowered.includes("missing")
        ? 404
        : lowered.includes("password") || lowered.includes("running")
          ? 409
          : 500;
    res.status(statusCode).json({ message: messageText });
  }
});

app.get("/print-designer/templates", requireAuth, requireFeatureAccess("designer"), async (_req, res) => {
  const templates = await listReceiptVoucherTemplateRecords(prisma);
  res.json(
    templates.map((template) => ({
      ...template,
      availableDetailLabels: (sampleReceiptVoucherPayload(template.templateKey).lines ?? []).map((line: any) => String(line.label ?? "")),
    })),
  );
});

app.put("/print-designer/templates/:templateKey", requireAuth, requireFeatureAccess("designer"), async (req, res) => {
  const templateKey = String(req.params.templateKey ?? "").trim();
  if (!receiptVoucherTemplateExists(templateKey)) {
    return res.status(404).json({ message: "Print template not found" });
  }
  const before = await resolveReceiptVoucherTemplateRecord(prisma, templateKey);
  const parsed = z
    .object({
      name: z.string().min(2),
      active: z.boolean().optional(),
      pageSize: z.enum(["A4", "A5", "Letter", "CUSTOM"]).optional(),
      canvasWidth: z.number().int().nullable().optional(),
      canvasHeight: z.number().int().nullable().optional(),
      config: z.any().optional(),
      changeReason: z.string().trim().min(5).optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const oversizedAssetMessage = validatePrintDesignerAssetSizes(parsed.data.config);
  if (oversizedAssetMessage) {
    return res.status(400).json({ message: oversizedAssetMessage });
  }

  const defaultTemplate = RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS.find((item) => item.templateKey === templateKey)!;
  await prisma.printTemplate.upsert({
    where: { templateKey },
    create: {
      templateKey,
      name: String(parsed.data.name).trim(),
      entityTypes: [...defaultTemplate.entityTypes],
      pageSize: parsed.data.pageSize ?? "A4",
      canvasWidth: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasWidth ?? null : null,
      canvasHeight: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasHeight ?? null : null,
      active: parsed.data.active ?? true,
      config: parsed.data.config ?? {},
      createdBy: req.auth!.userId,
      updatedBy: req.auth!.userId,
    },
    update: {
      name: String(parsed.data.name).trim(),
      entityTypes: [...defaultTemplate.entityTypes],
      pageSize: parsed.data.pageSize ?? "A4",
      canvasWidth: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasWidth ?? null : null,
      canvasHeight: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasHeight ?? null : null,
      active: parsed.data.active ?? true,
      config: parsed.data.config ?? {},
      updatedBy: req.auth!.userId,
    },
  });

  const saved = await resolveReceiptVoucherTemplateRecord(prisma, templateKey);
  await audit("PrintTemplate", templateKey, "UPSERT", req.auth!.userId, before, saved, parsed.data.changeReason);
  res.json({
    ...saved,
    availableDetailLabels: (sampleReceiptVoucherPayload(templateKey).lines ?? []).map((line: any) => String(line.label ?? "")),
  });
});

app.post("/print-designer/templates/:templateKey/preview", requireAuth, requireFeatureAccess("designer"), async (req, res) => {
  const templateKey = String(req.params.templateKey ?? "").trim();
  if (!receiptVoucherTemplateExists(templateKey)) {
    return res.status(404).json({ message: "Print template not found" });
  }
  const parsed = z
    .object({
      name: z.string().optional(),
      active: z.boolean().optional(),
      pageSize: z.enum(["A4", "A5", "Letter", "CUSTOM"]).optional(),
      canvasWidth: z.number().int().nullable().optional(),
      canvasHeight: z.number().int().nullable().optional(),
      config: z.any().optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const oversizedAssetMessage = validatePrintDesignerAssetSizes(parsed.data.config);
  if (oversizedAssetMessage) {
    return res.status(400).json({ message: oversizedAssetMessage });
  }
  const stored = await resolveReceiptVoucherTemplateRecord(prisma, templateKey);
  const previewTemplate = {
    ...stored,
    name: parsed.data.name ?? stored.name,
    active: parsed.data.active ?? stored.active,
    pageSize: parsed.data.pageSize ?? stored.pageSize,
    canvasWidth: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasWidth ?? stored.canvasWidth : stored.canvasWidth,
    canvasHeight: parsed.data.pageSize === "CUSTOM" ? parsed.data.canvasHeight ?? stored.canvasHeight : stored.canvasHeight,
    config: parsed.data.config ?? stored.config,
  };
  const settings = await resolveTenantPrintSettings(prisma);
  const html = renderReceiptVoucherPreviewHtml(sampleReceiptVoucherPayload(templateKey), settings, previewTemplate);
  res.json({
    html,
    availableDetailLabels: (sampleReceiptVoucherPayload(templateKey).lines ?? []).map((line: any) => String(line.label ?? "")),
  });
});

app.get("/masters/models", requireAuth, async (_req, res) => {
  const [models, unitCounts] = await Promise.all([
    prisma.motorcycleModel.findMany({ where: { active: true } }),
    prisma.motorcycleUnit.groupBy({ by: ["modelId", "status"], _count: { _all: true } }),
  ]);
  if (models.length === 0) {
    return res.json(
      enrichModelsWithCatalogFields(
        demoModels.map((m: any) => ({
          ...m,
          exFactoryPrice: m.costPrice,
          costPrice: m.dealerBookingPrice,
        })),
        buildModelStockMap(demoUnits),
      ),
    );
  }
  const stockByModel = new Map<string, { inStockCount: number; reservedCount: number; soldCount: number; totalUnitCount: number }>();
  for (const row of unitCounts) {
    const counts = stockByModel.get(row.modelId) ?? {
      inStockCount: 0,
      reservedCount: 0,
      soldCount: 0,
      totalUnitCount: 0,
    };
    const count = Number(row._count._all ?? 0);
    counts.totalUnitCount += count;
    if (row.status === "IN_STOCK") counts.inStockCount += count;
    else if (row.status === "RESERVED") counts.reservedCount += count;
    else if (row.status === "SOLD") counts.soldCount += count;
    stockByModel.set(row.modelId, counts);
  }
  const enriched = models.map((m: any) => expandMotorcycleModelCatalogPricing(m));
  res.json(enrichModelsWithCatalogFields(enriched, stockByModel));
});

app.post("/masters/models", requireAuth, async (req, res) => {
  if (!canManageModelMaster(req.auth)) {
    return res.status(403).json({ message: "Only Admin and Shaban can manage model master" });
  }
  const schema = z.object({
    modelCode: z.string().min(2),
    name: z.string().min(2),
    variant: z.string().optional(),
    colorOptions: z.array(z.string().min(1)).min(1),
    salePrice: z.number().positive(),
    costPrice: z.number().positive(),
    active: z.boolean().default(true),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());

  let meta: any = {};
  if (parsed.data.notes) {
    try {
      meta = JSON.parse(parsed.data.notes);
    } catch {
      meta = {};
    }
  }
  const exFactoryPrice = Number(meta.exFactoryPrice ?? 0);
  if (exFactoryPrice > 0) {
    meta.salesTax = Math.round(exFactoryPrice * 0.18);
  }

  try {
    const created = await prisma.motorcycleModel.create({
      data: {
        modelCode: parsed.data.modelCode,
        name: parsed.data.name,
        variant: parsed.data.variant,
        colorOptions: parsed.data.colorOptions,
        salePrice: parsed.data.salePrice,
        costPrice: parsed.data.costPrice,
        active: parsed.data.active,
        notes: Object.keys(meta).length > 0 ? JSON.stringify(meta) : parsed.data.notes,
      },
    });
    await audit("MotorcycleModel", created.id, "CREATE", req.auth!.userId, undefined, created);
    return res.status(201).json(created);
  } catch (err: any) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ message: "Model code already exists" });
    }
    throw err;
  }
});

app.patch("/masters/models/:id", requireAuth, async (req, res) => {
  if (!canManageModelMaster(req.auth)) {
    return res.status(403).json({ message: "Only Admin and Shaban can manage model master" });
  }
  const schema = z.object({
    modelCode: z.string().min(2).optional(),
    name: z.string().min(2).optional(),
    variant: z.string().nullable().optional(),
    colorOptions: z.array(z.string().min(1)).min(1).optional(),
    salePrice: z.number().positive().optional(),
    costPrice: z.number().positive().optional(),
    active: z.boolean().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());

  const existing = await prisma.motorcycleModel.findUnique({ where: { id: req.params.id } });
  if (!existing) return res.status(404).json({ message: "Model not found" });

  let meta: any = {};
  if (parsed.data.notes) {
    try {
      meta = JSON.parse(parsed.data.notes);
    } catch {
      meta = {};
    }
  } else if (existing.notes) {
    try {
      meta = JSON.parse(existing.notes);
    } catch {
      meta = {};
    }
  }
  const exFactoryPrice = Number(meta.exFactoryPrice ?? 0);
  if (exFactoryPrice > 0) {
    meta.salesTax = Math.round(exFactoryPrice * 0.18);
  }

  const data: any = {
    ...parsed.data,
    notes: Object.keys(meta).length > 0 ? JSON.stringify(meta) : parsed.data.notes,
  };

  try {
    const updated = await prisma.motorcycleModel.update({ where: { id: req.params.id }, data });
    await audit("MotorcycleModel", updated.id, "UPDATE", req.auth!.userId, existing, updated);
    return res.json(updated);
  } catch (err: any) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return res.status(409).json({ message: "Model code already exists" });
    }
    throw err;
  }
});

app.get("/masters/customers", requireAuth, async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  const where = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" as const } },
          { cnic: { contains: q, mode: "insensitive" as const } },
          { contactNumber: { contains: q, mode: "insensitive" as const } },
          { referenceName: { contains: q, mode: "insensitive" as const } },
          { referenceContactNumber: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};
  const customers = await prisma.customer.findMany({ where, take: 30, orderBy: { createdAt: "desc" } });
  res.json(customers);
});

app.get("/dvrs/customer-lookup", requireAuth, async (req, res) => {
  const q = String(req.query.q ?? "").trim();
  if (!q) {
    return res.json([]);
  }

  const customerHits = await prisma.customer.findMany({
    where: {
      OR: [
        { name: { contains: q, mode: "insensitive" } },
        { cnic: { contains: q, mode: "insensitive" } },
        { contactNumber: { contains: q, mode: "insensitive" } },
      ],
    },
    take: 12,
    orderBy: { createdAt: "desc" },
  });
  const customerIds = customerHits.map((customer) => customer.id);

  const [soldUnitsByKey, soldInvoicesByCustomer, secondHandVehiclesByKey, secondHandSalesByCustomer] = await Promise.all([
    prisma.motorcycleUnit.findMany({
      where: {
        saleInvoiceId: { not: null },
        OR: [
          { engineNumber: { contains: q, mode: "insensitive" } },
          { chassisNumber: { contains: q, mode: "insensitive" } },
        ],
      },
      include: { model: true, saleInvoice: { include: { customer: true } } },
      take: 12,
      orderBy: { createdAt: "desc" },
    }),
    customerIds.length
      ? prisma.salesInvoice.findMany({
          where: { customerId: { in: customerIds } },
          include: { customer: true, units: { include: { model: true } } },
          take: 12,
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
    prisma.secondHandVehicle.findMany({
      where: {
        OR: [
          { engineNumber: { contains: q, mode: "insensitive" } },
          { chassisNumber: { contains: q, mode: "insensitive" } },
        ],
      },
      include: { sales: { include: { customer: true }, orderBy: { createdAt: "desc" }, take: 1 } },
      take: 12,
      orderBy: { model: "asc" },
    }),
    customerIds.length
      ? prisma.secondHandSale.findMany({
          where: { customerId: { in: customerIds } },
          include: { customer: true, vehicle: true },
          take: 12,
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);

  const customerRows = customerHits.map((customer) =>
    buildDvrsCustomerLookupRow({
      lookupKey: `customer-${customer.id}`,
      customer,
      source: "CUSTOMER",
      sourceLabel: "Customer",
    }),
  );

  const newSaleRowMap = new Map<string, any>();
  const pushNewSaleRow = (unit: any, customer: any, referenceNumber?: string | null) => {
    if (!unit?.id || !customer?.id) return;
    if (newSaleRowMap.has(unit.id)) return;
    newSaleRowMap.set(
      unit.id,
      buildDvrsCustomerLookupRow({
        lookupKey: `new-sale-${unit.id}`,
        customer,
        source: "NEW_SALE",
        sourceLabel: "New Sale",
        type: "NEW",
        model: unit.model ? getDisplayModelName(unit.model) : "",
        engineNumber: unit.engineNumber,
        chassisNumber: unit.chassisNumber,
        referenceNumber: referenceNumber ?? "",
        defaultCharges: dvrsChargeFromModelCode(unit.model?.modelCode ?? ""),
      }),
    );
  };
  soldUnitsByKey.forEach((unit) => pushNewSaleRow(unit, unit.saleInvoice?.customer, unit.saleInvoice?.invoiceNumber));
  soldInvoicesByCustomer.forEach((invoice) => {
    invoice.units.forEach((unit) => pushNewSaleRow(unit, invoice.customer, invoice.invoiceNumber));
  });

  const secondHandRowMap = new Map<string, any>();
  const pushSecondHandRow = (sale: any) => {
    if (!sale?.id || !sale?.customer?.id || !sale?.vehicle) return;
    if (secondHandRowMap.has(sale.id)) return;
    secondHandRowMap.set(
      sale.id,
      buildDvrsCustomerLookupRow({
        lookupKey: `second-hand-sale-${sale.id}`,
        customer: sale.customer,
        source: "SECOND_HAND_SALE",
        sourceLabel: "Second Hand Sale",
        type: "TRANSFER",
        model: sale.vehicle.model,
        engineNumber: sale.vehicle.engineNumber,
        chassisNumber: sale.vehicle.chassisNumber,
        referenceNumber: sale.invoiceNumber ?? "",
      }),
    );
  };
  secondHandSalesByCustomer.forEach(pushSecondHandRow);
  secondHandVehiclesByKey.forEach((vehicle) => {
    const sale = vehicle.sales?.[0];
    if (!sale) return;
    pushSecondHandRow({ ...sale, vehicle });
  });

  res.json([
    ...Array.from(newSaleRowMap.values()),
    ...Array.from(secondHandRowMap.values()),
    ...customerRows,
  ]);
});

app.post("/masters/customers", requireAuth, async (req, res) => {
  const schema = z.object({
    name: z.string().min(2, "Name must be at least 2 characters"),
    fatherName: z.string().optional(),
    relationType: z.enum(["S/O", "D/O", "W/O"]).optional(),
    cnic: z.string().regex(CNIC_REGEX, "Use format 00000-0000000-0"),
    contactNumber: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567"),
    permanentAddress: z.string().min(5, "Address must be at least 5 characters"),
    customerType: z.string().default("Individual"),
    ntn: z.string().optional(),
    referenceName: z.string().optional(),
    referenceContactNumber: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567").optional().or(z.literal("")),
    referenceNotes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  try {
    const created = await prisma.customer.create({
      data: {
        name: parsed.data.name.trim().toUpperCase(),
        fatherName: formatStoredCustomerRelation(parsed.data.relationType, parsed.data.fatherName),
        cnic: parsed.data.cnic.trim(),
        contactNumber: parsed.data.contactNumber.trim(),
        permanentAddress: parsed.data.permanentAddress.trim().toUpperCase(),
        customerType: parsed.data.customerType.trim().toUpperCase(),
        ntn: parsed.data.ntn ? parsed.data.ntn.trim().toUpperCase() : undefined,
        referenceName: parsed.data.referenceName ? parsed.data.referenceName.trim().toUpperCase() : undefined,
        referenceContactNumber: parsed.data.referenceContactNumber ? parsed.data.referenceContactNumber.trim() : undefined,
        referenceNotes: parsed.data.referenceNotes ? parsed.data.referenceNotes.trim().toUpperCase() : undefined,
      },
    });
    await audit("Customer", created.id, "CREATE", req.auth!.userId, undefined, created);
    res.status(201).json(created);
  } catch (error: any) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return res.status(409).json({ message: "Customer with this CNIC already exists" });
    }
    throw error;
  }
});

app.get("/customers/:id/ledger", requireAuth, async (req, res) => {
  const customer = await prisma.customer.findUnique({ where: { id: req.params.id } });
  if (!customer) return res.status(404).json({ message: "Customer not found" });
  const [bookings, invoices, payments, receivables, dvrs] = await Promise.all([prisma.booking.findMany({ where: { customerId: req.params.id }, orderBy: { createdAt: "asc" } }), prisma.salesInvoice.findMany({ where: { customerId: req.params.id }, orderBy: { createdAt: "asc" } }), prisma.payment.findMany({ where: { customerId: req.params.id }, orderBy: { date: "asc" } }), prisma.receivable.findMany({ where: { customerId: req.params.id }, include: { salesInvoice: true }, orderBy: { createdAt: "asc" } }), prisma.dVRSRecord.findMany({ where: { customerId: req.params.id }, orderBy: { createdAt: "asc" } })]);
  const ledger: Array<any> = [];
  for (const b of bookings) ledger.push({ id: b.id, date: b.createdAt, type: "BOOKING", reference: b.bookingNumber, description: `Booking (${b.bookingType})`, debit: Number(b.remainingAmount), credit: 0, amountEffect: Number(b.remainingAmount) });
  for (const iv of invoices) ledger.push({ id: iv.id, date: iv.createdAt, type: "SALE", reference: iv.invoiceNumber, description: "Sales invoice", debit: Number(iv.remainingAmount), credit: 0, amountEffect: Number(iv.remainingAmount) });
  for (const pmt of payments) ledger.push({ id: pmt.id, date: pmt.date, type: "PAYMENT", reference: pmt.transactionId, description: pmt.notes || "Payment received", debit: 0, credit: Number(pmt.amount), amountEffect: -Number(pmt.amount) });
  for (const r of receivables) ledger.push({ id: r.id, date: r.createdAt, type: "RECEIVABLE", reference: r.salesInvoice?.invoiceNumber ?? r.salesInvoiceId, description: "Receivable schedule", debit: Number(r.totalDue), credit: 0, amountEffect: 0 });
  for (const d of dvrs) ledger.push({ id: d.id, date: d.createdAt, type: "DVRS", reference: d.dvrsNumber, description: `${d.type} DVRS`, debit: Number(d.remainingAmount), credit: 0, amountEffect: Number(d.remainingAmount) });
  ledger.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  let runningBalance = 0;
  const rows = ledger.map((entry) => { runningBalance += Number(entry.amountEffect ?? 0); return { ...entry, runningBalance }; });
  res.json({ customer: { id: customer.id, name: customer.name }, rows, closingBalance: runningBalance });
});

app.get("/masters/corporate-accounts", requireAuth, async (_req, res) => {
  const rows = await prisma.corporateAccount.findMany({
    include: { invoices: true },
    orderBy: { companyName: "asc" },
  });
  res.json(rows.map(corporateAccountResponseShape));
});

app.post("/masters/corporate-accounts", requireAuth, async (req, res) => {
  const schema = z.object({
    companyName: z.string().min(2),
    contactPerson: z.string().min(2),
    ntn: z.string().regex(NTN_REGEX, "NTN must be in format 0000000-0"),
    address: z.string().min(5),
    phone: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567"),
    agreementNotes: z.string().optional(),
    approvedCreditEnabled: z.boolean().optional(),
    approvedCreditDays: z.number().int().min(1).max(365).optional(),
    approvedCreditLimit: z.number().min(0).optional(),
    creditSource: z.enum(["SHOWROOM", "ATLAS_HONDA", "BOTH"]).optional(),
    riskNotes: z.string().optional(),
    reminderLeadDays: z.number().int().min(0).max(90).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  if (parsed.data.approvedCreditEnabled && Number(parsed.data.approvedCreditLimit ?? 0) <= 0) {
    return res.status(400).json({ message: "Approved credit limit is required when corporate credit is enabled" });
  }
  const created = await prisma.corporateAccount.create({
    data: {
      companyName: parsed.data.companyName.trim().toUpperCase(),
      contactPerson: parsed.data.contactPerson.trim().toUpperCase(),
      cnicOrNtn: parsed.data.ntn.trim().toUpperCase(),
      address: parsed.data.address.trim().toUpperCase(),
      phone: parsed.data.phone.trim(),
      agreementNotes: parsed.data.agreementNotes ? parsed.data.agreementNotes.trim().toUpperCase() : undefined,
      approvedCreditEnabled: Boolean(parsed.data.approvedCreditEnabled),
      approvedCreditDays: Number(parsed.data.approvedCreditDays ?? 30),
      approvedCreditLimit: Number(parsed.data.approvedCreditLimit ?? 0),
      creditSource: parsed.data.creditSource ?? "BOTH",
      riskNotes: parsed.data.riskNotes ? parsed.data.riskNotes.trim().toUpperCase() : undefined,
      reminderLeadDays: Number(parsed.data.reminderLeadDays ?? 7),
    },
    include: { invoices: true },
  });
  await audit("CorporateAccount", created.id, "CREATE", req.auth!.userId, undefined, created);
  res.status(201).json(corporateAccountResponseShape(created));
});

app.patch("/masters/corporate-accounts/:id", requireAuth, async (req, res) => {
  const schema = z.object({
    companyName: z.string().min(2),
    contactPerson: z.string().min(2),
    ntn: z.string().regex(NTN_REGEX, "NTN must be in format 0000000-0"),
    address: z.string().min(5),
    phone: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567"),
    agreementNotes: z.string().optional(),
    approvedCreditEnabled: z.boolean().optional(),
    approvedCreditDays: z.number().int().min(1).max(365).optional(),
    approvedCreditLimit: z.number().min(0).optional(),
    creditSource: z.enum(["SHOWROOM", "ATLAS_HONDA", "BOTH"]).optional(),
    riskNotes: z.string().optional(),
    reminderLeadDays: z.number().int().min(0).max(90).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  if (parsed.data.approvedCreditEnabled && Number(parsed.data.approvedCreditLimit ?? 0) <= 0) {
    return res.status(400).json({ message: "Approved credit limit is required when corporate credit is enabled" });
  }
  const existing = await prisma.corporateAccount.findUnique({
    where: { id: req.params.id },
    include: { invoices: true },
  });
  if (!existing) {
    return res.status(404).json({ message: "Corporate customer not found" });
  }
  const updated = await prisma.corporateAccount.update({
    where: { id: req.params.id },
    data: {
      companyName: parsed.data.companyName.trim().toUpperCase(),
      contactPerson: parsed.data.contactPerson.trim().toUpperCase(),
      cnicOrNtn: parsed.data.ntn.trim().toUpperCase(),
      address: parsed.data.address.trim().toUpperCase(),
      phone: parsed.data.phone.trim(),
      agreementNotes: parsed.data.agreementNotes ? parsed.data.agreementNotes.trim().toUpperCase() : null,
      approvedCreditEnabled: Boolean(parsed.data.approvedCreditEnabled),
      approvedCreditDays: Number(parsed.data.approvedCreditDays ?? 30),
      approvedCreditLimit: Number(parsed.data.approvedCreditLimit ?? 0),
      creditSource: parsed.data.creditSource ?? "BOTH",
      riskNotes: parsed.data.riskNotes ? parsed.data.riskNotes.trim().toUpperCase() : null,
      reminderLeadDays: Number(parsed.data.reminderLeadDays ?? 7),
    },
    include: { invoices: true },
  });
  await audit("CorporateAccount", updated.id, "UPDATE", req.auth!.userId, existing, updated);
  res.json(corporateAccountResponseShape(updated));
});

app.get("/quotations", requireAuth, async (_req, res) => {
  const rows = await prisma.quotation.findMany({
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      corporateAccount: true,
      customer: true,
      createdBy: { include: { role: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json(rows.map(quotationResponseShape));
});

app.post("/quotations", requireAuth, async (req, res) => {
  const itemSchema = z.object({
    sortOrder: z.number().int().min(0).optional(),
    description: z.string().optional(),
    modelLabel: z.string().min(1),
    colorLabel: z.string().optional(),
    modelCodes: z.array(z.string().min(1)).optional(),
    unitPrice: z.number().min(0),
    salesTax: z.number().min(0),
    nevLevy: z.number().min(0),
    totalPrice: z.number().min(0),
    quantity: z.number().int().min(0),
    lineTotal: z.number().min(0),
  });
  const schema = z.object({
    referenceNumber: z.string().optional(),
    quotationDate: z.string().optional(),
    validUntil: z.string().optional(),
    corporateAccountId: z.string().optional(),
    customerId: z.string().optional(),
    recipientLine1: z.string().min(2),
    recipientLine2: z.string().optional(),
    recipientLine3: z.string().optional(),
    recipientLine4: z.string().optional(),
    recipientCity: z.string().optional(),
    introText: z.string().optional(),
    paymentTerms: z.string().optional(),
    deliveryTerms: z.string().optional(),
    warrantyTerms: z.string().optional(),
    taxTerms: z.string().optional(),
    exemptionNote: z.string().optional(),
    footerTitle: z.string().optional(),
    footerSubtitle: z.string().optional(),
    items: z.array(itemSchema).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  if (!hasPrintableQuotationItem(parsed.data.items)) {
    return res.status(400).json({ message: "Add at least one quotation item with units greater than zero" });
  }
  const quotationModels = await prisma.motorcycleModel.findMany();
  let resolvedItems;
  try {
    resolvedItems = resolveQuotationItemsAgainstCatalog(parsed.data.items, quotationModels);
  } catch (error: any) {
    return res.status(400).json({ message: error?.message ?? "Quotation item values could not be verified against model master" });
  }

  const quotationDate = parseDateOnlyInput(parsed.data.quotationDate) ?? currentSystemEntryDate();
  const validUntil = parseDateOnlyInput(parsed.data.validUntil);
  const quotationNumber = nextDocNumber("QTN");
  const created = await prisma.quotation.create({
    data: {
      quotationNumber,
      referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || quotationNumber,
      quotationDate,
      validUntil,
      corporateAccountId: parsed.data.corporateAccountId ? String(parsed.data.corporateAccountId).trim() : null,
      customerId: parsed.data.customerId ? String(parsed.data.customerId).trim() : null,
      recipientLine1: normalizeUpperText(parsed.data.recipientLine1),
      recipientLine2: normalizeUpperText(parsed.data.recipientLine2) || null,
      recipientLine3: normalizeUpperText(parsed.data.recipientLine3) || null,
      recipientLine4: normalizeUpperText(parsed.data.recipientLine4) || null,
      recipientCity: normalizeUpperText(parsed.data.recipientCity) || null,
      introText: normalizeUpperText(parsed.data.introText) || DEFAULT_QUOTATION_INTRO,
      paymentTerms: normalizeUpperText(parsed.data.paymentTerms) || DEFAULT_QUOTATION_PAYMENT_TERMS,
      deliveryTerms: normalizeUpperText(parsed.data.deliveryTerms) || DEFAULT_QUOTATION_DELIVERY_TERMS,
      warrantyTerms: normalizeUpperText(parsed.data.warrantyTerms) || DEFAULT_QUOTATION_WARRANTY_TERMS,
      taxTerms: normalizeUpperText(parsed.data.taxTerms) || DEFAULT_QUOTATION_TAX_TERMS,
      exemptionNote: normalizeUpperText(parsed.data.exemptionNote) || DEFAULT_QUOTATION_EXEMPTION_NOTE,
      footerTitle: normalizeUpperText(parsed.data.footerTitle) || DEFAULT_QUOTATION_FOOTER_TITLE,
      footerSubtitle: normalizeUpperText(parsed.data.footerSubtitle) || DEFAULT_QUOTATION_FOOTER_SUBTITLE,
      createdById: req.auth!.userId,
      items: {
        create: resolvedItems.map((item, index) => ({
          sortOrder: item.sortOrder ?? index,
          description: item.description,
          modelLabel: item.modelLabel,
          colorLabel: item.colorLabel,
          unitPrice: item.unitPrice,
          salesTax: item.salesTax,
          nevLevy: item.nevLevy,
          totalPrice: item.totalPrice,
          quantity: item.quantity,
          lineTotal: item.lineTotal,
        })),
      },
    },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      corporateAccount: true,
      customer: true,
      createdBy: { include: { role: true } },
    },
  });
  await audit("Quotation", created.id, "CREATE", req.auth!.userId, undefined, created);
  res.status(201).json(quotationResponseShape(created));
});

app.patch("/quotations/:id", requireAuth, async (req, res) => {
  const itemSchema = z.object({
    sortOrder: z.number().int().min(0).optional(),
    description: z.string().optional(),
    modelLabel: z.string().min(1),
    colorLabel: z.string().optional(),
    modelCodes: z.array(z.string().min(1)).optional(),
    unitPrice: z.number().min(0),
    salesTax: z.number().min(0),
    nevLevy: z.number().min(0),
    totalPrice: z.number().min(0),
    quantity: z.number().int().min(0),
    lineTotal: z.number().min(0),
  });
  const schema = z.object({
    referenceNumber: z.string().optional(),
    quotationDate: z.string().optional(),
    validUntil: z.string().optional(),
    corporateAccountId: z.string().nullable().optional(),
    customerId: z.string().nullable().optional(),
    recipientLine1: z.string().min(2),
    recipientLine2: z.string().optional(),
    recipientLine3: z.string().optional(),
    recipientLine4: z.string().optional(),
    recipientCity: z.string().optional(),
    introText: z.string().optional(),
    paymentTerms: z.string().optional(),
    deliveryTerms: z.string().optional(),
    warrantyTerms: z.string().optional(),
    taxTerms: z.string().optional(),
    exemptionNote: z.string().optional(),
    footerTitle: z.string().optional(),
    footerSubtitle: z.string().optional(),
    items: z.array(itemSchema).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  if (!hasPrintableQuotationItem(parsed.data.items)) {
    return res.status(400).json({ message: "Add at least one quotation item with units greater than zero" });
  }
  const quotationModels = await prisma.motorcycleModel.findMany();
  let resolvedItems;
  try {
    resolvedItems = resolveQuotationItemsAgainstCatalog(parsed.data.items, quotationModels);
  } catch (error: any) {
    return res.status(400).json({ message: error?.message ?? "Quotation item values could not be verified against model master" });
  }

  const existing = await prisma.quotation.findUnique({
    where: { id: req.params.id },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      corporateAccount: true,
      customer: true,
      createdBy: { include: { role: true } },
    },
  });
  if (!existing) return res.status(404).json({ message: "Quotation not found" });

  const quotationDate = parseDateOnlyInput(parsed.data.quotationDate) ?? existing.quotationDate;
  const validUntil = parseDateOnlyInput(parsed.data.validUntil);
  const updated = await prisma.quotation.update({
    where: { id: req.params.id },
    data: {
      referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || existing.quotationNumber,
      quotationDate,
      validUntil,
      corporateAccountId: parsed.data.corporateAccountId ? String(parsed.data.corporateAccountId).trim() : null,
      customerId: parsed.data.customerId ? String(parsed.data.customerId).trim() : null,
      recipientLine1: normalizeUpperText(parsed.data.recipientLine1),
      recipientLine2: normalizeUpperText(parsed.data.recipientLine2) || null,
      recipientLine3: normalizeUpperText(parsed.data.recipientLine3) || null,
      recipientLine4: normalizeUpperText(parsed.data.recipientLine4) || null,
      recipientCity: normalizeUpperText(parsed.data.recipientCity) || null,
      introText: normalizeUpperText(parsed.data.introText) || DEFAULT_QUOTATION_INTRO,
      paymentTerms: normalizeUpperText(parsed.data.paymentTerms) || DEFAULT_QUOTATION_PAYMENT_TERMS,
      deliveryTerms: normalizeUpperText(parsed.data.deliveryTerms) || DEFAULT_QUOTATION_DELIVERY_TERMS,
      warrantyTerms: normalizeUpperText(parsed.data.warrantyTerms) || DEFAULT_QUOTATION_WARRANTY_TERMS,
      taxTerms: normalizeUpperText(parsed.data.taxTerms) || DEFAULT_QUOTATION_TAX_TERMS,
      exemptionNote: normalizeUpperText(parsed.data.exemptionNote) || DEFAULT_QUOTATION_EXEMPTION_NOTE,
      footerTitle: normalizeUpperText(parsed.data.footerTitle) || DEFAULT_QUOTATION_FOOTER_TITLE,
      footerSubtitle: normalizeUpperText(parsed.data.footerSubtitle) || DEFAULT_QUOTATION_FOOTER_SUBTITLE,
      items: {
        deleteMany: {},
        create: resolvedItems.map((item, index) => ({
          sortOrder: item.sortOrder ?? index,
          description: item.description,
          modelLabel: item.modelLabel,
          colorLabel: item.colorLabel,
          unitPrice: item.unitPrice,
          salesTax: item.salesTax,
          nevLevy: item.nevLevy,
          totalPrice: item.totalPrice,
          quantity: item.quantity,
          lineTotal: item.lineTotal,
        })),
      },
    },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      corporateAccount: true,
      customer: true,
      createdBy: { include: { role: true } },
    },
  });
  await audit("Quotation", updated.id, "UPDATE", req.auth!.userId, existing, updated);
  res.json(quotationResponseShape(updated));
});

app.get("/masters/installment-plans", requireAuth, async (req, res) => {
  const modelId = req.query.modelId ? String(req.query.modelId) : undefined;
  const includeInactive = String(req.query.includeInactive ?? "").trim() === "1";
  if (includeInactive && !hasFeatureAccess(req.auth, FEATURE_INSTALLMENT_PACKAGE_MASTER)) {
    return res.status(403).json({ message: "Installment package master access is not enabled for this user" });
  }
  const rows = await prisma.installmentPlan.findMany({
    where: {
      ...(includeInactive ? {} : { active: true }),
      ...(modelId ? { modelId } : {}),
    },
    include: { model: true },
  });
  res.json(
    rows
      .sort((a, b) => {
        const modelDelta = compareCatalogModels(a.model, b.model);
        if (modelDelta !== 0) return modelDelta;
        return Number(a.tenureMonths) - Number(b.tenureMonths);
      })
      .map(installmentPlanResponseShape),
  );
});

function installmentPlanResponseShape(row: any) {
  const { cleanNotes, meta } = parseInstallmentPlanNotes(row?.notes);
  const monthlyInstallmentAmount = Number(row.monthlyInstallmentAmount ?? 0);
  const tenureMonths = Number(row.tenureMonths ?? 0);
  const documentBalanceAmount = Number(meta?.DOCBALANCEAMOUNT ?? roundMoney(monthlyInstallmentAmount * tenureMonths));
  const documentCashPrice = Number(meta?.DOCCASHPRICE ?? row?.model?.salePrice ?? 0);
  const documentTotalPayable = Number(meta?.DOCCONTRACTTOTALAMOUNT ?? roundMoney(Number(row.advanceAmount ?? 0) + documentBalanceAmount));
  const scheduleAmounts = buildInstallmentScheduleAmounts(documentBalanceAmount, monthlyInstallmentAmount, tenureMonths);
  return {
    ...row,
    advanceAmount: Number(row.advanceAmount ?? 0),
    monthlyInstallmentAmount,
    formFee: Number(row.formFee ?? 0),
    processingFee: Number(row.processingFee ?? 0),
    lateFee: Number(row.lateFee ?? 0),
    notes: cleanNotes,
    documentCashPrice,
    documentBalanceAmount,
    documentTotalPayable,
    lastInstallmentAmount: scheduleAmounts.length ? scheduleAmounts[scheduleAmounts.length - 1] : monthlyInstallmentAmount,
    scheduleAdjustsLastInstallment: scheduleAmounts.length > 0 && scheduleAmounts.some((amount) => roundMoney(amount) !== roundMoney(monthlyInstallmentAmount)),
  };
}

function installlmentPlanDraftSignature(modelId: string, draft: {
  planName: string | null;
  advanceAmount: number;
  tenureMonths: number;
  monthlyInstallmentAmount: number;
  lateFee: number;
  active: boolean;
  notes?: string | null;
}) {
  const snapshot = calculateInstallmentSnapshot({ salePrice: 0 }, draft, draft.advanceAmount);
  return JSON.stringify([
    modelId,
    draft.planName ?? "",
    Number(draft.advanceAmount ?? 0),
    Number(draft.tenureMonths ?? 0),
    Number(draft.monthlyInstallmentAmount ?? 0),
    Number(snapshot.cashPrice ?? 0),
    Number(snapshot.balanceAmount ?? 0),
    Number(snapshot.contractTotalAmount ?? 0),
    DEFAULT_INSTALLMENT_FORM_FEE,
    Number(draft.lateFee ?? 0),
    Boolean(draft.active),
  ]);
}

async function prepareInstallmentPlanTargets(modelIds: string[], draft: {
  planName: string | null;
  advanceAmount: number;
  tenureMonths: number;
  monthlyInstallmentAmount: number;
  lateFee: number;
  notes: string | null;
  active: boolean;
}) {
  const uniqueModelIds = Array.from(new Set(modelIds.map((value) => String(value ?? "").trim()).filter(Boolean)));
  if (!uniqueModelIds.length) {
    return { errorMessage: "Select at least one model variant" } as const;
  }

  const models = await prisma.motorcycleModel.findMany({
    where: { id: { in: uniqueModelIds } },
    orderBy: { name: "asc" },
  });
  if (models.length !== uniqueModelIds.length) {
    return { errorMessage: "One or more selected model variants were not found" } as const;
  }

  const invalidTargets = models
    .map((model) => {
      const snapshot = calculateInstallmentSnapshot(model, draft, draft.advanceAmount);
      if (snapshot.balanceAmount <= 0) {
        return `${getDisplayModelName(model)} (POSITIVE BALANCE REQUIRED)`;
      }
      if (snapshot.contractTotalAmount < snapshot.cashPrice) {
        return `${getDisplayModelName(model)} (TOTAL CANNOT BE BELOW CASH PRICE)`;
      }
      return null;
    })
    .filter(Boolean) as string[];

  if (invalidTargets.length) {
    return {
      errorMessage: `PACKAGE IS INVALID FOR: ${invalidTargets.join(", ")}`,
    } as const;
  }

  const existingPlans = await prisma.installmentPlan.findMany({
    where: { modelId: { in: uniqueModelIds } },
    include: { model: true },
  });
  const existingSignatures = new Set(
    existingPlans.map((plan) =>
      installlmentPlanDraftSignature(plan.modelId, {
        planName: normalizeUpperText(plan.planName) || null,
        advanceAmount: Number(plan.advanceAmount ?? 0),
        tenureMonths: Number(plan.tenureMonths ?? 0),
        monthlyInstallmentAmount: Number(plan.monthlyInstallmentAmount ?? 0),
        lateFee: Number(plan.lateFee ?? 0),
        active: Boolean(plan.active),
        notes: String(plan.notes ?? ""),
      }),
    ),
  );

  const draftSignatureByModelId = new Map(
    models.map((model) => [
      model.id,
      installlmentPlanDraftSignature(model.id, {
          planName: draft.planName,
          advanceAmount: draft.advanceAmount,
          tenureMonths: draft.tenureMonths,
          monthlyInstallmentAmount: draft.monthlyInstallmentAmount,
          lateFee: draft.lateFee,
          active: draft.active,
          notes: draft.notes,
        }),
    ]),
  );

  const skippedModels = models.filter((model) => existingSignatures.has(String(draftSignatureByModelId.get(model.id))));
  const creatableModels = models.filter((model) => !existingSignatures.has(String(draftSignatureByModelId.get(model.id))));

  return { models, creatableModels, skippedModels } as const;
}

app.post("/masters/installment-plans", requireAuth, requireRole(["Admin", "Installments", "Operations", "Sales Manager"]), requireFeatureAccess(FEATURE_INSTALLMENT_PACKAGE_MASTER), async (req, res) => {
  const schema = z.object({
    modelId: z.string().min(1).optional(),
    modelIds: z.array(z.string().min(1)).min(1).optional(),
    planName: z.string().optional(),
    advanceAmount: z.number().nonnegative(),
    tenureMonths: z.number().int().positive(),
    monthlyInstallmentAmount: z.number().positive(),
    lateFee: z.number().nonnegative().optional(),
    notes: z.string().optional(),
    cashPriceOverride: z.number().positive().optional(),
    documentBalanceAmount: z.number().positive().optional(),
    documentTotalPayable: z.number().positive().optional(),
    active: z.boolean().default(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  const targetModelIds = parsed.data.modelIds?.length ? parsed.data.modelIds : parsed.data.modelId ? [parsed.data.modelId] : [];
  const normalizedDraft = {
    planName: normalizeUpperText(parsed.data.planName) || null,
    advanceAmount: Number(parsed.data.advanceAmount ?? 0),
    tenureMonths: Number(parsed.data.tenureMonths ?? 0),
    monthlyInstallmentAmount: Number(parsed.data.monthlyInstallmentAmount ?? 0),
    lateFee: Number(parsed.data.lateFee ?? 0),
    notes: serializeInstallmentPlanNotes(parsed.data.notes, {
      ...(parsed.data.cashPriceOverride !== undefined ? { DOCCASHPRICE: parsed.data.cashPriceOverride } : {}),
      ...(parsed.data.documentBalanceAmount !== undefined ? { DOCBALANCEAMOUNT: parsed.data.documentBalanceAmount } : {}),
      ...(parsed.data.documentTotalPayable !== undefined ? { DOCCONTRACTTOTALAMOUNT: parsed.data.documentTotalPayable } : {}),
      ...((parsed.data.documentBalanceAmount !== undefined || parsed.data.documentTotalPayable !== undefined) ? { SCHEDULEMODE: "ADJUST_LAST" as const } : {}),
    }),
    active: parsed.data.active,
  };
  const prepared = await prepareInstallmentPlanTargets(targetModelIds, normalizedDraft);
  if ("errorMessage" in prepared) {
    return res.status(400).json({ message: prepared.errorMessage, fieldErrors: { modelIds: [prepared.errorMessage] } });
  }
  if (!prepared.creatableModels.length) {
    return res.status(409).json({
      message: `MATCHING PACKAGE ALREADY EXISTS FOR: ${prepared.skippedModels.map((model) => getDisplayModelName(model)).join(", ")}`,
    });
  }

  const createdRows = await prisma.$transaction(async (tx) => {
    const created: any[] = [];
    for (const model of prepared.creatableModels) {
      created.push(
        await tx.installmentPlan.create({
          data: {
            modelId: model.id,
            planName: normalizedDraft.planName,
            advanceAmount: normalizedDraft.advanceAmount,
            tenureMonths: normalizedDraft.tenureMonths,
            monthlyInstallmentAmount: normalizedDraft.monthlyInstallmentAmount,
            formFee: DEFAULT_INSTALLMENT_FORM_FEE,
            processingFee: DEFAULT_INSTALLMENT_FORM_FEE,
            lateFee: normalizedDraft.lateFee,
            notes: normalizedDraft.notes,
            active: normalizedDraft.active,
          },
          include: { model: true },
        }),
      );
    }
    return created;
  });
  for (const created of createdRows) {
    await audit("InstallmentPlan", created.id, "CREATE", req.auth!.userId, undefined, created);
  }
  const baseMessage = createdRows.length === 1 ? "INSTALLMENT PACKAGE ADDED" : `INSTALLMENT PACKAGES ADDED FOR ${createdRows.length} VARIANTS`;
  const skippedMessage = prepared.skippedModels.length
    ? ` SKIPPED EXISTING PACKAGE ON ${prepared.skippedModels.length} VARIANT${prepared.skippedModels.length === 1 ? "" : "S"}.`
    : "";
  res.status(201).json({
    message: `${baseMessage}.${skippedMessage}`.trim(),
    createdCount: createdRows.length,
    skippedCount: prepared.skippedModels.length,
    skippedModels: prepared.skippedModels.map((model) => getDisplayModelName(model)),
    plans: createdRows.map(installmentPlanResponseShape),
  });
});

app.patch("/masters/installment-plans/:id", requireAuth, requireRole(["Admin", "Installments", "Operations", "Sales Manager"]), requireFeatureAccess(FEATURE_INSTALLMENT_PACKAGE_MASTER), async (req, res) => {
  const schema = z.object({
    planName: z.string().optional(),
    advanceAmount: z.number().nonnegative().optional(),
    tenureMonths: z.number().int().positive().optional(),
    monthlyInstallmentAmount: z.number().positive().optional(),
    lateFee: z.number().nonnegative().optional(),
    notes: z.string().optional(),
    cashPriceOverride: z.number().positive().optional(),
    documentBalanceAmount: z.number().positive().optional(),
    documentTotalPayable: z.number().positive().optional(),
    active: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());

  const existing = await prisma.installmentPlan.findUnique({ where: { id: req.params.id }, include: { model: true } });
  if (!existing) {
    return res.status(404).json({ message: "Installment plan not found" });
  }

  const existingMeta = parseInstallmentPlanNotes(existing.notes).meta;
  const existingCleanNotes = parseInstallmentPlanNotes(existing.notes).cleanNotes;
  const metaMutationRequested =
    parsed.data.cashPriceOverride !== undefined
    || parsed.data.documentBalanceAmount !== undefined
    || parsed.data.documentTotalPayable !== undefined;
  const clearsDocumentMeta =
    !metaMutationRequested
    && (
      parsed.data.advanceAmount !== undefined
      || parsed.data.tenureMonths !== undefined
      || parsed.data.monthlyInstallmentAmount !== undefined
    );
  const nextNotes = parsed.data.notes !== undefined ? parsed.data.notes : existingCleanNotes;
  const nextMeta = clearsDocumentMeta
    ? null
    : normalizeInstallmentPlanMeta({
      DOCCASHPRICE: parsed.data.cashPriceOverride ?? existingMeta?.DOCCASHPRICE,
      DOCBALANCEAMOUNT: parsed.data.documentBalanceAmount ?? existingMeta?.DOCBALANCEAMOUNT,
      DOCCONTRACTTOTALAMOUNT: parsed.data.documentTotalPayable ?? existingMeta?.DOCCONTRACTTOTALAMOUNT,
      SCHEDULEMODE:
        parsed.data.cashPriceOverride !== undefined
        || parsed.data.documentBalanceAmount !== undefined
        || parsed.data.documentTotalPayable !== undefined
        || existingMeta?.SCHEDULEMODE === "ADJUST_LAST"
          ? "ADJUST_LAST"
          : undefined,
    });
  const nextSerializedNotes = serializeInstallmentPlanNotes(nextNotes, nextMeta);
  const nextPlanLike = {
    advanceAmount: parsed.data.advanceAmount ?? Number(existing.advanceAmount ?? 0),
    tenureMonths: parsed.data.tenureMonths ?? Number(existing.tenureMonths ?? 0),
    monthlyInstallmentAmount: parsed.data.monthlyInstallmentAmount ?? Number(existing.monthlyInstallmentAmount ?? 0),
    formFee: DEFAULT_INSTALLMENT_FORM_FEE,
    notes: nextSerializedNotes,
  };
  const snapshot = calculateInstallmentSnapshot(existing.model, nextPlanLike, nextPlanLike.advanceAmount);
  if (snapshot.balanceAmount <= 0) {
    return res.status(400).json({ message: "Monthly installment package must create a positive installment balance" });
  }
  if (snapshot.contractTotalAmount < snapshot.cashPrice) {
    return res.status(400).json({ message: "Package total cannot be less than the model cash price" });
  }

  const updated = await prisma.installmentPlan.update({
    where: { id: req.params.id },
    data: {
      ...(parsed.data.planName !== undefined ? { planName: normalizeUpperText(parsed.data.planName) || null } : {}),
      ...(parsed.data.advanceAmount !== undefined ? { advanceAmount: parsed.data.advanceAmount } : {}),
      ...(parsed.data.tenureMonths !== undefined ? { tenureMonths: parsed.data.tenureMonths } : {}),
      ...(parsed.data.monthlyInstallmentAmount !== undefined ? { monthlyInstallmentAmount: parsed.data.monthlyInstallmentAmount } : {}),
      formFee: DEFAULT_INSTALLMENT_FORM_FEE,
      processingFee: DEFAULT_INSTALLMENT_FORM_FEE,
      ...(parsed.data.lateFee !== undefined ? { lateFee: parsed.data.lateFee } : {}),
      ...((parsed.data.notes !== undefined || clearsDocumentMeta || metaMutationRequested) ? { notes: nextSerializedNotes } : {}),
      ...(parsed.data.active !== undefined ? { active: parsed.data.active } : {}),
    },
    include: { model: true },
  });
  await audit("InstallmentPlan", updated.id, "UPDATE", req.auth!.userId, existing, updated);
  res.json({
    ...installmentPlanResponseShape(updated),
  });
});

app.post("/masters/installment-plans/:id/copy", requireAuth, requireRole(["Admin", "Installments", "Operations", "Sales Manager"]), requireFeatureAccess(FEATURE_INSTALLMENT_PACKAGE_MASTER), async (req, res) => {
  const schema = z.object({
    targetModelIds: z.array(z.string().min(1)).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());

  const existing = await prisma.installmentPlan.findUnique({
    where: { id: req.params.id },
    include: { model: true },
  });
  if (!existing) {
    return res.status(404).json({ message: "Installment package not found" });
  }

  const targetModelIds = parsed.data.targetModelIds.filter((modelId) => modelId !== existing.modelId);
  if (!targetModelIds.length) {
    return res.status(400).json({
      message: "Select at least one other model variant to copy this package",
      fieldErrors: { targetModelIds: ["Select at least one other model variant to copy this package"] },
    });
  }

  const normalizedDraft = {
    planName: normalizeUpperText(existing.planName) || null,
    advanceAmount: Number(existing.advanceAmount ?? 0),
    tenureMonths: Number(existing.tenureMonths ?? 0),
    monthlyInstallmentAmount: Number(existing.monthlyInstallmentAmount ?? 0),
    lateFee: Number(existing.lateFee ?? 0),
    notes: existing.notes,
    active: Boolean(existing.active),
  };
  const prepared = await prepareInstallmentPlanTargets(targetModelIds, normalizedDraft);
  if ("errorMessage" in prepared) {
    return res.status(400).json({ message: prepared.errorMessage, fieldErrors: { targetModelIds: [prepared.errorMessage] } });
  }
  if (!prepared.creatableModels.length) {
    return res.status(409).json({
      message: `MATCHING PACKAGE ALREADY EXISTS FOR: ${prepared.skippedModels.map((model) => getDisplayModelName(model)).join(", ")}`,
    });
  }

  const createdRows = await prisma.$transaction(async (tx) => {
    const created: any[] = [];
    for (const model of prepared.creatableModels) {
      created.push(
        await tx.installmentPlan.create({
          data: {
            modelId: model.id,
            planName: normalizedDraft.planName,
            advanceAmount: normalizedDraft.advanceAmount,
            tenureMonths: normalizedDraft.tenureMonths,
            monthlyInstallmentAmount: normalizedDraft.monthlyInstallmentAmount,
            formFee: DEFAULT_INSTALLMENT_FORM_FEE,
            processingFee: DEFAULT_INSTALLMENT_FORM_FEE,
            lateFee: normalizedDraft.lateFee,
            notes: normalizedDraft.notes,
            active: normalizedDraft.active,
          },
          include: { model: true },
        }),
      );
    }
    return created;
  });

  for (const created of createdRows) {
    await audit("InstallmentPlan", created.id, "CREATE", req.auth!.userId, undefined, created);
  }

  const baseMessage = createdRows.length === 1 ? "INSTALLMENT PACKAGE COPIED TO 1 VARIANT" : `INSTALLMENT PACKAGE COPIED TO ${createdRows.length} VARIANTS`;
  const skippedMessage = prepared.skippedModels.length
    ? ` SKIPPED EXISTING PACKAGE ON ${prepared.skippedModels.length} VARIANT${prepared.skippedModels.length === 1 ? "" : "S"}.`
    : "";
  res.status(201).json({
    message: `${baseMessage}.${skippedMessage}`.trim(),
    createdCount: createdRows.length,
    skippedCount: prepared.skippedModels.length,
    skippedModels: prepared.skippedModels.map((model) => getDisplayModelName(model)),
    plans: createdRows.map(installmentPlanResponseShape),
  });
});

app.get("/dashboard", requireAuth, async (req, res) => {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);

  const [salesToday, unitsInStock, creditOutstanding, bookingsPending, dvrsPending, installmentOverdue] = await Promise.all([
    prisma.salesInvoice.aggregate({ _sum: { subtotal: true }, _count: { _all: true }, where: { createdAt: { gte: start, lt: end } } }),
    prisma.motorcycleUnit.count({ where: { status: "IN_STOCK" } }),
    prisma.receivable.aggregate({ _sum: { totalDue: true }, where: { status: { in: ["OPEN", "OVERDUE"] } } }),
    prisma.booking.count({ where: { convertedToSaleId: null } }),
    prisma.dVRSRecord.count({ where: { status: { in: ["DRAFT", "ACTIVE"] } } }),
    prisma.installmentSchedule.count({ where: { dueDate: { lt: new Date() }, status: { not: "PAID" } } }),
  ]);

  const byModel = await prisma.salesInvoiceItem.groupBy({ by: ["modelId"], _sum: { quantity: true } });
  const modelMap = await prisma.motorcycleModel.findMany({ select: { id: true, name: true, variant: true } });
  const purchaseOrders = await prisma.purchaseOrder.findMany({ include: { items: true, deliveryOrders: { include: { receivingUnits: true } } } });
  const pendingByFunding = purchaseOrders.reduce(
    (acc, po) => {
      const ordered = po.items.reduce((sum, item) => sum + Number(item.quantity ?? 0), 0);
      const received = po.deliveryOrders.reduce((sum, d) => sum + d.receivingUnits.length, 0);
      const pending = Math.max(ordered - received, 0);
      const funding = String(po.fundingType ?? "AHL").toUpperCase();
      if (funding === "STC") acc.stc += pending;
      else acc.ahl += pending;
      return acc;
    },
    { ahl: 0, stc: 0 },
  );
  const stcPoIds = Array.from(new Set(stcSchedulesStore.map((s) => s.purchaseOrderId)));
  const stcAgg = stcPoIds.reduce(
    (acc, poId) => {
      const s = stcSummaryForPo(poId);
      acc.outstanding += s.totals.outstanding;
      acc.dueNext30 += s.totals.dueNext30Amount;
      acc.overdueCount += s.totals.overdueCount;
      acc.overdueAmount += s.totals.overdueAmount;
      return acc;
    },
    { outstanding: 0, dueNext30: 0, overdueCount: 0, overdueAmount: 0 },
  );

  const canSeeStc = hasFeatureAccess(req.auth, FEATURE_STC_ACCESS);
  res.json({
    cards: {
      todaySalesCount: salesToday._count._all,
      todaySalesAmount: Number(salesToday._sum.subtotal ?? 0),
      creditOutstanding: Number(creditOutstanding._sum.totalDue ?? 0),
      bookingsPending,
      unitsInStock,
      pendingBikesAhl: pendingByFunding.ahl,
      pendingBikesStc: canSeeStc ? pendingByFunding.stc : 0,
      dvrsPending,
      installmentOverdue,
      stcOutstanding: canSeeStc ? stcAgg.outstanding : 0,
      stcDueNext30: canSeeStc ? stcAgg.dueNext30 : 0,
      stcOverdueCount: canSeeStc ? stcAgg.overdueCount : 0,
      stcOverdueAmount: canSeeStc ? stcAgg.overdueAmount : 0,
    },
    salesByModel: byModel.map((b) => ({
      model: getDisplayModelName(modelMap.find((m) => m.id === b.modelId) ?? { name: "Unknown" }),
      qty: b._sum.quantity ?? 0,
    })),
  });
});

app.get("/bookings", requireAuth, async (req, res) => {
  const type = req.query.type as "FULL" | "PARTIAL" | "CREDIT" | undefined;
  const list = await prisma.booking.findMany({
    where: type ? { bookingType: type } : undefined,
    include: { customer: true, items: { include: { model: true } }, payments: true },
    orderBy: { createdAt: "desc" },
  });
  res.json(list);
});

app.post("/bookings", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string(),
    modelId: z.string(),
    color: z.string(),
    bookingType: z.enum(["FULL", "PARTIAL", "CREDIT"]),
    advanceAmount: z.number().nonnegative(),
    totalAmount: z.number().positive(),
    expectedDeliveryDate: z.string().optional(),
    expectedDeliveryFrom: z.string().optional(),
    expectedDeliveryTo: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const expectedDeliveryFrom = parsed.data.expectedDeliveryFrom ? new Date(parsed.data.expectedDeliveryFrom) : null;
  const expectedDeliveryTo = parsed.data.expectedDeliveryTo ? new Date(parsed.data.expectedDeliveryTo) : null;
  const legacyExpectedDate = parsed.data.expectedDeliveryDate ? new Date(parsed.data.expectedDeliveryDate) : null;
  if (parsed.data.advanceAmount > 0) {
    const cashAccessError = assertSalesCashDrawerAccess(req.auth, PaymentMethod.CASH, "Booking cash receipts");
    if (cashAccessError) {
      return res.status(403).json({ message: cashAccessError });
    }
  }
  if (expectedDeliveryFrom && Number.isNaN(expectedDeliveryFrom.getTime())) {
    return res.status(400).json({ message: "Expected delivery from date is invalid" });
  }
  if (expectedDeliveryTo && Number.isNaN(expectedDeliveryTo.getTime())) {
    return res.status(400).json({ message: "Expected delivery to date is invalid" });
  }
  if (legacyExpectedDate && Number.isNaN(legacyExpectedDate.getTime())) {
    return res.status(400).json({ message: "Expected delivery date is invalid" });
  }
  if (expectedDeliveryFrom && expectedDeliveryTo && expectedDeliveryFrom > expectedDeliveryTo) {
    return res.status(400).json({ message: "Expected delivery from date cannot be after expected delivery to date" });
  }

  const remainingAmount = parsed.data.totalAmount - parsed.data.advanceAmount;
  const booking = await prisma.booking.create({
    data: {
      bookingNumber: nextDocNumber("BK"),
      customerId: parsed.data.customerId,
      bookingType: parsed.data.bookingType,
      advanceAmount: parsed.data.advanceAmount,
      totalAmount: parsed.data.totalAmount,
      remainingAmount,
      expectedDeliveryDate: expectedDeliveryTo ?? expectedDeliveryFrom ?? legacyExpectedDate,
      expectedDeliveryFrom,
      expectedDeliveryTo,
      createdBy: resolveCreatedByName(req),
      items: {
        create: {
          modelId: parsed.data.modelId,
          color: parsed.data.color,
          unitPrice: parsed.data.totalAmount,
          quantity: 1,
        },
      },
    },
    include: { items: true },
  });

  if (parsed.data.advanceAmount > 0) {
    await prisma.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: parsed.data.customerId,
        amount: parsed.data.advanceAmount,
        date: new Date(),
        method: PaymentMethod.CASH,
        settlementAccount: settlementAccountForMethod(PaymentMethod.CASH),
        bookingId: booking.id,
        notes: "Advance against booking",
        createdBy: resolveCreatedByName(req),
      },
    });
  }

  await audit("Booking", booking.id, "CREATE", req.auth!.userId, undefined, booking);
  res.status(201).json(booking);
});

app.post("/bookings/:id/convert-sale", requireAuth, async (req, res) => {
  const schema = z.object({
    unitId: z.string().min(1),
    dueDate: z.string().optional(),
    discount: z.number().nonnegative().default(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const booking = await prisma.booking.findUnique({ where: { id: req.params.id }, include: { items: true, customer: true } });
  if (!booking) {
    return res.status(404).json({ message: "Booking not found" });
  }
  if (booking.convertedToSaleId || blockIfLocked(booking.status)) {
    return res.status(400).json({ message: "Booking is already converted or locked" });
  }

  const item = booking.items[0];
  const unit = await prisma.motorcycleUnit.findUnique({ where: { id: parsed.data.unitId } });
  if (!unit) return res.status(404).json({ message: "Unit not found" });
  if (unit.status !== "IN_STOCK") return res.status(400).json({ message: "Selected unit is not in stock" });
  if (unit.modelId !== item.modelId) return res.status(400).json({ message: "Selected unit does not match booking model" });

  const subtotal = Number(item.unitPrice);
  const paidAlready = Number(booking.advanceAmount);
  const remaining = subtotal - paidAlready - parsed.data.discount;

  const sale = await prisma.salesInvoice.create({
    data: {
      invoiceNumber: nextDocNumber("INV"),
      customerId: booking.customerId,
      subtotal,
      discount: parsed.data.discount,
      paidAmount: paidAlready,
      remainingAmount: remaining,
      dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
      createdBy: resolveCreatedByName(req),
      items: {
        create: {
          modelId: item.modelId,
          color: item.color,
          quantity: 1,
          unitPrice: item.unitPrice,
          unitId: unit.id,
        },
      },
    },
  });

  await prisma.booking.update({ where: { id: booking.id }, data: { convertedToSaleId: sale.id, status: "CLOSED", remainingAmount: remaining } });
  await prisma.motorcycleUnit.update({ where: { id: unit.id }, data: { status: "SOLD", saleInvoiceId: sale.id } });

  if (remaining > 0 && parsed.data.dueDate) {
    const receivable = await prisma.receivable.create({
      data: {
        customerId: booking.customerId,
        salesInvoiceId: sale.id,
        totalDue: remaining,
        dueDate: new Date(parsed.data.dueDate),
      },
    });
    await prisma.reminderSchedule.create({
      data: {
        receivableId: receivable.id,
        customerId: booking.customerId,
        dueDate: new Date(parsed.data.dueDate),
        status: "PENDING",
        nextReminderAt: new Date(parsed.data.dueDate),
        assignedStaffId: req.auth!.userId,
      },
    });
  }

  await audit("SaleInvoice", sale.id, "CONVERT_FROM_BOOKING", req.auth!.userId, booking, sale);
  res.json(sale);
});

app.post("/sales/direct", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string(),
    modelId: z.string(),
    color: z.string(),
    unitId: z.string().min(1),
    totalAmount: z.number().positive().optional(),
    discount: z.number().nonnegative().optional(),
    paidAmount: z.number().nonnegative().optional(),
    method: z.union([z.nativeEnum(PaymentMethod), z.literal("CREDIT")]).default(PaymentMethod.CASH),
    referenceName: z.string().optional(),
    referenceContactNumber: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567").optional().or(z.literal("")),
    referenceNotes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const model = await prisma.motorcycleModel.findUnique({ where: { id: parsed.data.modelId } });
  if (!model) {
    return res.status(404).json({ message: "Model not found" });
  }
  const customer = await prisma.customer.findUnique({ where: { id: parsed.data.customerId } });
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }

  const unit = await prisma.motorcycleUnit.findUnique({ where: { id: parsed.data.unitId } });
  if (!unit) return res.status(404).json({ message: "Unit not found" });
  if (unit.status !== "IN_STOCK") return res.status(400).json({ message: "Unit is not in stock" });

  const subtotal = parsed.data.totalAmount ?? Number(model.salePrice);
  const discount = Number(parsed.data.discount ?? 0);
  if (discount >= subtotal) {
    return res.status(400).json({ message: "Discount must be less than sale amount" });
  }
  const netAmount = subtotal - discount;
  const paid = parsed.data.paidAmount ?? netAmount;
  if (paid > netAmount) {
    return res.status(400).json({ message: "Paid amount cannot exceed net payable amount" });
  }
  const selectedMethod = parsed.data.method;
  if (selectedMethod === "CREDIT" && paid > 0) {
    return res.status(400).json({ message: "Use an actual receipt method when any amount is received. CREDIT is only for unpaid credit sale." });
  }
  const receiptMethod = selectedMethod === "CREDIT" ? PaymentMethod.OTHER : selectedMethod;
  if (paid > 0) {
    const cashAccessError = assertSalesCashDrawerAccess(req.auth, receiptMethod, "Sales cash receipts");
    if (cashAccessError) {
      return res.status(403).json({ message: cashAccessError });
    }
  }
  const remaining = netAmount - paid;
  const customerReferenceName = normalizeUpperText(customer.referenceName);
  const inlineReferenceName = normalizeUpperText(parsed.data.referenceName);
  const referenceNameToStore = customerReferenceName || inlineReferenceName;
  const referenceContactToStore = customer.referenceContactNumber?.trim() || parsed.data.referenceContactNumber?.trim() || "";
  const referenceNotesToStore = normalizeUpperText(customer.referenceNotes) || normalizeUpperText(parsed.data.referenceNotes);
  if (remaining > 0 && !referenceNameToStore) {
    return res.status(400).json({ message: "Credit sale requires customer reference details" });
  }
  if (remaining <= 0 && inlineReferenceName && !referenceContactToStore) {
    return res.status(400).json({ message: "Reference contact number is required when credit reference is entered" });
  }
  if (remaining > 0 && !referenceContactToStore) {
    return res.status(400).json({ message: "Credit sale requires reference contact number" });
  }

  const sale = await prisma.salesInvoice.create({
    data: {
      invoiceNumber: nextDocNumber("INV"),
      customerId: parsed.data.customerId,
      subtotal,
      discount,
      paidAmount: paid,
      remainingAmount: remaining,
      creditReferenceName: remaining > 0 ? referenceNameToStore : undefined,
      creditReferenceContactNumber: remaining > 0 ? referenceContactToStore : undefined,
      creditReferenceNotes: remaining > 0 ? referenceNotesToStore : undefined,
      createdBy: resolveCreatedByName(req),
      items: {
        create: {
          modelId: parsed.data.modelId,
          color: parsed.data.color,
          quantity: 1,
          unitPrice: subtotal,
          unitId: parsed.data.unitId,
        },
      },
    },
  });

  let payment = null;
  if (paid > 0) {
    payment = await prisma.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: parsed.data.customerId,
        amount: paid,
        date: new Date(),
        method: receiptMethod,
        settlementAccount: settlementAccountForMethod(receiptMethod),
        salesInvoiceId: sale.id,
        notes: remaining > 0 ? "Direct sale part payment" : "Direct sale payment",
        createdBy: resolveCreatedByName(req),
      },
    });
  }

  await prisma.motorcycleUnit.update({ where: { id: parsed.data.unitId }, data: { status: "SOLD", saleInvoiceId: sale.id } });

  if (remaining > 0) {
    const dueDate = new Date();
    dueDate.setDate(dueDate.getDate() + 30);
    const receivable = await prisma.receivable.create({
      data: {
        customerId: parsed.data.customerId,
        salesInvoiceId: sale.id,
        totalDue: remaining,
        dueDate,
      },
    });
    await prisma.reminderSchedule.create({
      data: {
        receivableId: receivable.id,
        customerId: parsed.data.customerId,
        dueDate,
        status: "PENDING",
        nextReminderAt: dueDate,
        assignedStaffId: req.auth!.userId,
      },
    });
  }

  await audit("SaleInvoice", sale.id, "DIRECT_SALE", req.auth!.userId, undefined, sale);
  res.status(201).json({ sale, payment });
});

app.get("/sales-return-requests", requireAuth, async (req, res) => {
  if (!canRequestSalesReturn(req.auth)) {
    return res.status(403).json({ message: "Sales return access is not allowed for this user" });
  }
  const q = String(req.query.q ?? "").trim();
  const status = String(req.query.status ?? "").trim().toUpperCase();
  const where: Prisma.SalesReturnRequestWhereInput = {};
  if (status) {
    where.status = status as any;
  }
  if (q) {
    where.OR = [
      { returnNumber: { contains: q, mode: "insensitive" } },
      { requestReason: { contains: q, mode: "insensitive" } },
      { salesInvoice: { is: { invoiceNumber: { contains: q, mode: "insensitive" } } } },
      { customer: { is: { name: { contains: q, mode: "insensitive" } } } },
      { salesInvoice: { is: { items: { some: { unit: { is: { engineNumber: { contains: q, mode: "insensitive" } } } } } } } },
      { salesInvoice: { is: { items: { some: { unit: { is: { chassisNumber: { contains: q, mode: "insensitive" } } } } } } } },
    ];
  }
  const rows = await prisma.salesReturnRequest.findMany({
    where,
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
    orderBy: { requestedAt: "desc" },
  });
  res.json({ rows: rows.map(salesReturnRequestShape) });
});

app.post("/sales-return-requests", requireAuth, async (req, res) => {
  if (!canRequestSalesReturn(req.auth)) {
    return res.status(403).json({ message: "Sales return request is not allowed for this user" });
  }
  const schema = z.object({
    salesInvoiceId: z.string().min(1),
    requestReason: z.string().min(5, "Return reason must be at least 5 characters"),
    requestNotes: z.string().optional(),
    requestedRefundAmount: z.number().nonnegative().default(0),
    requestedSettlementMethod: z.nativeEnum(PaymentMethod).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const sale = await prisma.salesInvoice.findUnique({
    where: { id: parsed.data.salesInvoiceId },
    include: {
      customer: true,
      installmentApplication: true,
      salesReturnRequest: true,
      items: { include: { model: true, unit: true } },
      units: true,
      receivable: true,
    },
  });
  if (!sale) {
    return res.status(404).json({ message: "Sale not found" });
  }
  if (sale.installmentApplication) {
    return res.status(400).json({ message: "Installment-delivered sales must be handled through the installment desk" });
  }
  if (sale.salesReturnRequest) {
    return res.status(409).json({ message: "Sales return request already exists for this invoice" });
  }
  if (blockIfLocked(sale.status)) {
    return res.status(400).json({ message: "This sale is locked and cannot be returned from this screen" });
  }
  const item = sale.items[0];
  const unit = sale.units[0] ?? item?.unit ?? null;
  if (!unit) {
    return res.status(400).json({ message: "Returned sale must have a linked motorcycle unit" });
  }
  const paidAmount = decimalToNumber(sale.paidAmount);
  if (parsed.data.requestedRefundAmount > paidAmount) {
    return res.status(400).json({ message: "Requested refund cannot exceed received amount on this sale" });
  }
  if (parsed.data.requestedRefundAmount > 0 && !parsed.data.requestedSettlementMethod) {
    return res.status(400).json({ message: "Settlement method is required when refund amount is greater than zero" });
  }

  const created = await prisma.salesReturnRequest.create({
    data: {
      returnNumber: nextDocNumber("RET"),
      salesInvoiceId: sale.id,
      customerId: sale.customerId,
      unitId: unit.id,
      requestReason: normalizeUpperText(parsed.data.requestReason),
      requestNotes: normalizeUpperText(parsed.data.requestNotes),
      requestedRefundAmount: parsed.data.requestedRefundAmount,
      requestedSettlementMethod: parsed.data.requestedSettlementMethod,
      requestedBy: resolveCreatedByName(req),
      requestedAt: currentSystemEntryDate(),
    },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
  });
  const shaped = salesReturnRequestShape(created);
  await audit("SalesReturnRequest", created.id, "CREATE_REQUEST", req.auth!.userId, undefined, shaped, parsed.data.requestReason);
  res.status(201).json(shaped);
});

app.post("/sales-return-requests/:id/approve", requireAuth, async (req, res) => {
  if (!canApproveSalesReturn(req.auth)) {
    return res.status(403).json({ message: "Only admin can approve sales return requests" });
  }
  const schema = z.object({
    approvedRefundAmount: z.number().nonnegative().optional(),
    approvalNotes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const requestRow = await prisma.salesReturnRequest.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
  });
  if (!requestRow) {
    return res.status(404).json({ message: "Sales return request not found" });
  }
  if (requestRow.status !== "REQUESTED") {
    return res.status(400).json({ message: "Only requested sales returns can be approved" });
  }
  const maxRefund = decimalToNumber(requestRow.salesInvoice?.paidAmount ?? 0);
  const approvedRefundAmount = parsed.data.approvedRefundAmount == null ? decimalToNumber(requestRow.requestedRefundAmount) : Number(parsed.data.approvedRefundAmount);
  if (approvedRefundAmount > maxRefund) {
    return res.status(400).json({ message: "Approved refund cannot exceed received amount on this sale" });
  }

  const before = salesReturnRequestShape(requestRow);
  const updated = await prisma.salesReturnRequest.update({
    where: { id: requestRow.id },
    data: {
      status: "APPROVED",
      approvedRefundAmount,
      approvalNotes: normalizeUpperText(parsed.data.approvalNotes),
      approvedBy: resolveCreatedByName(req),
      approvedAt: currentSystemEntryDate(),
      rejectionReason: null,
      rejectedBy: null,
      rejectedAt: null,
    },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
  });
  const shaped = salesReturnRequestShape(updated);
  await audit("SalesReturnRequest", updated.id, "APPROVE", req.auth!.userId, before, shaped, parsed.data.approvalNotes);
  res.json(shaped);
});

app.post("/sales-return-requests/:id/reject", requireAuth, async (req, res) => {
  if (!canApproveSalesReturn(req.auth)) {
    return res.status(403).json({ message: "Only admin can reject sales return requests" });
  }
  const schema = z.object({
    rejectionReason: z.string().min(5, "Rejection reason must be at least 5 characters"),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const requestRow = await prisma.salesReturnRequest.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
  });
  if (!requestRow) {
    return res.status(404).json({ message: "Sales return request not found" });
  }
  if (requestRow.status !== "REQUESTED") {
    return res.status(400).json({ message: "Only requested sales returns can be rejected" });
  }
  const before = salesReturnRequestShape(requestRow);
  const updated = await prisma.salesReturnRequest.update({
    where: { id: requestRow.id },
    data: {
      status: "REJECTED",
      rejectionReason: normalizeUpperText(parsed.data.rejectionReason),
      rejectedBy: resolveCreatedByName(req),
      rejectedAt: currentSystemEntryDate(),
    },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
        },
      },
    },
  });
  const shaped = salesReturnRequestShape(updated);
  await audit("SalesReturnRequest", updated.id, "REJECT", req.auth!.userId, before, shaped, parsed.data.rejectionReason);
  res.json(shaped);
});

app.post("/sales-return-requests/:id/complete", requireAuth, async (req, res) => {
  const schema = z.object({
    settlementMethod: z.nativeEnum(PaymentMethod).optional(),
    settlementNotes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const requestRow = await prisma.salesReturnRequest.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      salesInvoice: {
        include: {
          customer: true,
          items: { include: { model: true, unit: true } },
          units: true,
          receivable: true,
        },
      },
    },
  });
  if (!requestRow) {
    return res.status(404).json({ message: "Sales return request not found" });
  }
  if (requestRow.status !== "APPROVED") {
    return res.status(400).json({ message: "Only approved sales return requests can be completed" });
  }
  const refundAmount = decimalToNumber(requestRow.approvedRefundAmount ?? requestRow.requestedRefundAmount);
  const settlementMethod = refundAmount > 0 ? parsed.data.settlementMethod ?? requestRow.requestedSettlementMethod : undefined;
  if (refundAmount > 0 && !settlementMethod) {
    return res.status(400).json({ message: "Settlement method is required before completing refund" });
  }
  if (!canCompleteSalesReturnSettlement(req.auth, settlementMethod)) {
    return res.status(403).json({ message: "Only Shaban can complete cash return settlement. Admin can complete non-cash settlements." });
  }
  if (refundAmount > 0) {
    const cashAccessError = assertSalesCashDrawerAccess(req.auth, settlementMethod, "Sales return cash refund");
    if (cashAccessError) {
      return res.status(403).json({ message: cashAccessError });
    }
  }

  const before = salesReturnRequestShape(requestRow);
  const completed = await prisma.$transaction(async (tx) => {
    const latest = await tx.salesReturnRequest.findUnique({
      where: { id: requestRow.id },
      include: {
        customer: true,
        salesInvoice: {
          include: {
            customer: true,
            items: { include: { model: true, unit: true } },
            units: true,
            receivable: true,
          },
        },
      },
    });
    if (!latest) {
      throw new Error("Sales return request not found");
    }
    if (latest.status !== "APPROVED") {
      throw new Error("Only approved sales return requests can be completed");
    }
    const invoice = latest.salesInvoice;
    if (!invoice) {
      throw new Error("Linked sales invoice not found");
    }
    const item = invoice.items[0];
    const unit = invoice.units[0] ?? item?.unit ?? null;
    if (unit) {
      await tx.motorcycleUnit.update({
        where: { id: unit.id },
        data: {
          status: "IN_STOCK",
          bookingId: null,
          saleInvoiceId: null,
        },
      });
    }

    await tx.salesInvoice.update({
      where: { id: invoice.id },
      data: {
        status: "CLOSED",
      },
    });

    await tx.receivable.updateMany({
      where: { salesInvoiceId: invoice.id },
      data: {
        totalDue: 0,
        status: "SETTLED",
      },
    });

    await tx.reminderSchedule.updateMany({
      where: { receivable: { is: { salesInvoiceId: invoice.id } } },
      data: {
        status: "SETTLED",
      },
    });

    if (refundAmount > 0 && settlementMethod) {
      await tx.expenseEntry.create({
        data: {
          department: "Showroom Sale",
          category: "SALES RETURN REFUND",
          amount: refundAmount,
          paymentMethod: settlementMethod,
          settlementAccount: settlementAccountForMethod(settlementMethod),
          date: currentSystemEntryDate(),
          notes: normalizeUpperText(`${latest.returnNumber} / ${invoice.invoiceNumber}${parsed.data.settlementNotes ? ` / ${parsed.data.settlementNotes}` : ""}`),
          createdBy: resolveCreatedByName(req),
        },
      });
    }

    return tx.salesReturnRequest.update({
      where: { id: latest.id },
      data: {
        status: "COMPLETED",
        settlementMethod: settlementMethod ?? null,
        settlementAccount: settlementMethod ? settlementAccountForMethod(settlementMethod) : null,
        settlementNotes: normalizeUpperText(parsed.data.settlementNotes),
        completedBy: resolveCreatedByName(req),
        completedAt: currentSystemEntryDate(),
      },
      include: {
        customer: true,
        salesInvoice: {
          include: {
            customer: true,
            items: { include: { model: true, unit: true } },
            units: true,
          },
        },
      },
    });
  });

  const shaped = salesReturnRequestShape(completed);
  await audit("SalesReturnRequest", completed.id, "COMPLETE_RETURN", req.auth!.userId, before, shaped, parsed.data.settlementNotes);
  res.json(shaped);
});

app.get("/sales/desk-search", requireAuth, async (req, res) => {
  if (!canSearchSalesInvoices(req.auth)) {
    return res.status(403).json({ message: "Sales invoice search is not allowed for this user" });
  }
  const invoiceNumber = String(req.query.invoiceNumber ?? "").trim();
  const contactNumber = String(req.query.contactNumber ?? "").trim();
  const engineNumber = String(req.query.engineNumber ?? "").trim();
  const chassisNumber = String(req.query.chassisNumber ?? "").trim();
  const showAll = String(req.query.showAll ?? "").trim() === "1";
  const contains = (value: string) => ({ contains: value, mode: "insensitive" as const });

  if (!showAll && !invoiceNumber && !contactNumber && !engineNumber && !chassisNumber) {
    return res.json({ rows: [] });
  }

  const where = showAll
    ? undefined
    : {
        OR: [
          ...(invoiceNumber ? [{ invoiceNumber: contains(invoiceNumber) }] : []),
          ...(contactNumber ? [{ customer: { is: { contactNumber: contains(contactNumber) } } }] : []),
          ...(engineNumber ? [{ units: { some: { engineNumber: contains(engineNumber) } } }, { items: { some: { unit: { is: { engineNumber: contains(engineNumber) } } } } }] : []),
          ...(chassisNumber ? [{ units: { some: { chassisNumber: contains(chassisNumber) } } }, { items: { some: { unit: { is: { chassisNumber: contains(chassisNumber) } } } } }] : []),
        ],
      };

  const sales = await prisma.salesInvoice.findMany({
    where,
    include: {
      customer: true,
      salesReturnRequest: true,
      items: { include: { model: true, unit: true } },
      units: true,
      payments: { orderBy: { createdAt: "asc" } },
      convertedFromBookings: { select: { bookingNumber: true, advanceAmount: true, createdAt: true } },
    },
    orderBy: { createdAt: "desc" },
    take: showAll ? 50 : 20,
  });

  const rows = sales.map((sale) => {
    const firstItem = sale.items[0];
    const unit = sale.units[0] ?? firstItem?.unit ?? null;
    return {
      id: sale.id,
      invoiceNumber: sale.invoiceNumber,
      saleDate: toDateOnlyString(sale.createdAt),
      registrationDate: sale.registrationInfoCreatedAt && sale.registrationDate ? toDateOnlyString(sale.registrationDate) : null,
      customerName: sale.customer.name,
      contactNumber: sale.customer.contactNumber,
      cnic: sale.customer.cnic,
      modelName: firstItem?.model ? getDisplayModelName(firstItem.model) : "-",
      engineNumber: unit?.engineNumber ?? "",
      chassisNumber: unit?.chassisNumber ?? "",
      status: sale.status,
      amount: Number(sale.subtotal),
      paidAmount: Number(sale.paidAmount),
      remainingAmount: Number(sale.remainingAmount),
      bookingNumber: sale.convertedFromBookings[0]?.bookingNumber ?? "",
      returnStatus: sale.salesReturnRequest?.status ?? "",
      returnNumber: sale.salesReturnRequest?.returnNumber ?? "",
    };
  });

  res.json({ rows });
});

app.get("/sales/:id/registration-info", requireAuth, async (req, res) => {
  if (!canSearchSalesInvoices(req.auth)) {
    return res.status(403).json({ message: "Sales registration desk is not allowed for this user" });
  }
  const sale = await prisma.salesInvoice.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      salesReturnRequest: true,
      items: { include: { model: true, unit: true } },
      units: true,
      payments: { orderBy: { createdAt: "asc" } },
      convertedFromBookings: {
        select: {
          bookingNumber: true,
          advanceAmount: true,
          createdAt: true,
          customer: { select: { id: true, name: true, fatherName: true, contactNumber: true, cnic: true, permanentAddress: true } },
        },
      },
    },
  });
  if (!sale) {
    return res.status(404).json({ message: "Sale not found" });
  }

  const firstItem = sale.items[0];
  const unit = sale.units[0] ?? firstItem?.unit ?? null;
  const buyerRelation = parseStoredCustomerRelation(sale.customer.fatherName);
  const paymentSummary = sale.payments.length > 0 ? sale.payments[sale.payments.length - 1] : null;
  const creditSummary = await customerNonInstallmentCreditSummary(sale.customerId);
  res.json({
    id: sale.id,
    invoiceNumber: sale.invoiceNumber,
    saleDate: toDateOnlyString(sale.createdAt),
    bookingInfo: {
      customerId: sale.customer.id,
      customerName: sale.customer.name,
      relationType: buyerRelation.relationType,
      fatherName: buyerRelation.relationName,
      contactNumber: sale.customer.contactNumber,
      cnic: sale.customer.cnic,
      address: sale.customer.permanentAddress,
      bookingNumber: sale.convertedFromBookings[0]?.bookingNumber ?? "",
      referenceName: sale.customer.referenceName ?? "",
      referenceContactNumber: sale.customer.referenceContactNumber ?? "",
      referenceNotes: sale.customer.referenceNotes ?? "",
    },
    bikeInfo: {
      regLetterNo: sale.invoiceNumber,
      bikeName: firstItem?.model ? getBaseModelName(firstItem.model) : "-",
      modelYear: String(sale.createdAt.getFullYear()),
      color: firstItem?.color ?? unit?.color ?? "",
      engineNumber: unit?.engineNumber ?? "",
      chassisNumber: unit?.chassisNumber ?? "",
      horsePower: Number(firstItem?.model?.horsePower ?? 0),
      weight: Number(firstItem?.model?.weight ?? 0),
    },
    priceInfo: {
      exFactoryPrice: Number(firstItem?.model?.exFactoryPrice ?? 0),
      salesTax: Number(firstItem?.model?.salesTax ?? 0),
      salesTaxRate: Number(firstItem?.model?.advanceTax ?? 0),
      total: Number(sale.subtotal ?? 0),
    },
    paymentInfo: {
      method: paymentSummary?.method ?? "",
      accountNumber: paymentSummary?.referenceNumber ?? "",
      accountName: sale.customer.name,
      received: Number(sale.paidAmount ?? 0),
      pending: Number(sale.remainingAmount ?? 0),
    },
    creditSummary,
    salesReturnRequest: sale.salesReturnRequest
      ? {
          id: sale.salesReturnRequest.id,
          returnNumber: sale.salesReturnRequest.returnNumber,
          status: sale.salesReturnRequest.status,
        }
      : null,
    registrationInfo: saleRegistrationInfoShape(sale),
  });
});

app.patch("/sales/:id/registration-info", requireAuth, async (req, res) => {
  if (!canSearchSalesInvoices(req.auth)) {
    return res.status(403).json({ message: "Sales registration update is not allowed for this user" });
  }
  const schema = z.object({
    registrationDate: z.string().min(1),
    customerName: z.string().min(2),
    relationType: z.enum(["S/O", "D/O", "W/O"]).default("S/O"),
    fatherName: z.string().optional().default(""),
    contactNumber: z.string().regex(/^\d{4}-\d{7}$/, "Use format 0300-1234567"),
    cnic: z.string().regex(/^\d{5}-\d{7}-\d$/, "Use format 00000-0000000-0"),
    postalAddress: z.string().min(5),
    permanentAddress: z.string().optional().default(""),
    receivedBy: z.string().optional().default(""),
    remarks: z.string().optional().default(""),
    confirmCreditRegistration: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const registrationDate = parseDateOnlyInput(parsed.data.registrationDate);
  if (!registrationDate) {
    return res.status(400).json({ message: "Invalid registration date" });
  }
  const existing = await prisma.salesInvoice.findUnique({ where: { id: req.params.id }, include: { customer: true } });
  if (!existing) {
    return res.status(404).json({ message: "Sale not found" });
  }
  const creditSummary = await customerNonInstallmentCreditSummary(existing.customerId);
  if (creditSummary.outstandingAmount > 0 && !parsed.data.confirmCreditRegistration) {
    const outstandingLabel = new Intl.NumberFormat("en-PK").format(creditSummary.outstandingAmount);
    return res.status(409).json({
      message: `Customer has outstanding credit balance of PKR ${outstandingLabel}. Confirm before saving registration info.`,
      requiresCreditConfirmation: true,
      creditOutstandingAmount: creditSummary.outstandingAmount,
      openCreditInvoices: creditSummary.openInvoices,
    });
  }

  const before = saleRegistrationInfoShape(existing);
  const registrationCreatedAt = existing.registrationInfoCreatedAt ?? currentSystemEntryDate();
  const updated = await prisma.salesInvoice.update({
    where: { id: req.params.id },
    data: {
      registrationDate,
      registrationCustomerName: normalizeUpperText(parsed.data.customerName),
      registrationRelationType: normalizeCustomerRelationType(parsed.data.relationType),
      registrationFatherName: normalizeUpperText(parsed.data.fatherName),
      registrationContactNumber: normalizeUpperText(parsed.data.contactNumber),
      registrationCnic: normalizeUpperText(parsed.data.cnic),
      registrationPostalAddress: normalizeUpperText(parsed.data.postalAddress),
      registrationPermanentAddress: normalizeUpperText(parsed.data.permanentAddress || parsed.data.postalAddress),
      registrationReceivedBy: normalizeUpperText(parsed.data.receivedBy),
      registrationRemarks: String(parsed.data.remarks ?? "").trim(),
      registrationInfoCreatedAt: registrationCreatedAt,
      registrationInfoUpdatedAt: currentSystemEntryDate(),
    },
    include: { customer: true },
  });
  await audit("SaleInvoice", updated.id, "UPDATE_REGISTRATION_INFO", req.auth!.userId, before, saleRegistrationInfoShape(updated));
  res.json({ registrationInfo: saleRegistrationInfoShape(updated) });
});

app.delete("/sales/:id/registration-info", requireAuth, async (req, res) => {
  if (!canSearchSalesInvoices(req.auth)) {
    return res.status(403).json({ message: "Sales registration reset is not allowed for this user" });
  }
  const existing = await prisma.salesInvoice.findUnique({ where: { id: req.params.id }, include: { customer: true } });
  if (!existing) {
    return res.status(404).json({ message: "Sale not found" });
  }
  const before = saleRegistrationInfoShape(existing);
  const updated = await prisma.salesInvoice.update({
    where: { id: req.params.id },
    data: {
      registrationDate: null,
      registrationCustomerName: null,
      registrationRelationType: null,
      registrationFatherName: null,
      registrationContactNumber: null,
      registrationCnic: null,
      registrationPostalAddress: null,
      registrationPermanentAddress: null,
      registrationReceivedBy: null,
      registrationRemarks: null,
      registrationInfoCreatedAt: null,
      registrationInfoUpdatedAt: null,
    },
    include: { customer: true },
  });
  await audit("SaleInvoice", updated.id, "RESET_REGISTRATION_INFO", req.auth!.userId, before, saleRegistrationInfoShape(updated));
  res.json({ registrationInfo: saleRegistrationInfoShape(updated) });
});

app.post("/payments", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string(),
    amount: z.number().positive(),
    method: z.nativeEnum(PaymentMethod),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
    bookingId: z.string().optional(),
    salesInvoiceId: z.string().optional(),
    dvrsRecordId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const cashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.method, "Cash receipts");
  if (cashAccessError) {
    return res.status(403).json({ message: cashAccessError });
  }
  const payment = await prisma.payment.create({
    data: {
      ...parsed.data,
      transactionId: nextDocNumber("PAY"),
      date: new Date(),
      settlementAccount: settlementAccountForMethod(parsed.data.method),
      createdBy: resolveCreatedByName(req),
    },
  });

  if (parsed.data.salesInvoiceId) {
    const invoice = await prisma.salesInvoice.findUniqueOrThrow({ where: { id: parsed.data.salesInvoiceId } });
    const newPaid = Number(invoice.paidAmount) + parsed.data.amount;
    const remaining = Number(invoice.subtotal) - Number(invoice.discount) - newPaid;
    await prisma.salesInvoice.update({ where: { id: invoice.id }, data: { paidAmount: newPaid, remainingAmount: remaining } });
    if (remaining <= 0) {
      await prisma.receivable.updateMany({ where: { salesInvoiceId: invoice.id }, data: { totalDue: 0, status: "SETTLED" } });
    } else {
      await prisma.receivable.updateMany({ where: { salesInvoiceId: invoice.id }, data: { totalDue: remaining } });
    }
  }

  if (parsed.data.dvrsRecordId) {
    const dvrs = await prisma.dVRSRecord.findUniqueOrThrow({ where: { id: parsed.data.dvrsRecordId } });
    const newPaid = Number(dvrs.paidAmount) + parsed.data.amount;
    const remaining = Math.max(Number(dvrs.totalCharges) - newPaid, 0);
    await prisma.dVRSRecord.update({
      where: { id: dvrs.id },
      data: {
        paidAmount: newPaid,
        remainingAmount: remaining,
        status: dvrs.status === "DRAFT" ? "ACTIVE" : dvrs.status,
      },
    });
  }

  res.status(201).json(payment);
});

app.get("/receivables", requireAuth, async (req, res) => {
  const status = (req.query.status as "OPEN" | "OVERDUE" | "SETTLED" | undefined) ?? undefined;
  const list = await prisma.receivable.findMany({
    where: status ? { status } : undefined,
    include: { customer: true, salesInvoice: true, reminders: true },
    orderBy: { dueDate: "asc" },
  });
  res.json(list);
});

app.post("/installments/applications/advance", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string(),
    modelId: z.string(),
    planId: z.string(),
    advanceAmount: z.number().positive(),
    formFeeAmount: z.number().min(0).max(DEFAULT_INSTALLMENT_FORM_FEE).optional(),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const [model, plan, customer] = await Promise.all([
    prisma.motorcycleModel.findUnique({ where: { id: parsed.data.modelId } }),
    prisma.installmentPlan.findUnique({ where: { id: parsed.data.planId } }),
    prisma.customer.findUnique({ where: { id: parsed.data.customerId } }),
  ]);
  if (!model) {
    return res.status(404).json({ message: "Model not found" });
  }
  if (!plan || !plan.active) {
    return res.status(404).json({ message: "Installment package not found" });
  }
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }
  if (plan.modelId !== model.id) {
    return res.status(400).json({ message: "Selected installment package does not belong to this model" });
  }

  const requiredAdvanceAmount = Number(plan.advanceAmount ?? 0);
  const snapshot = calculateInstallmentSnapshot(model, plan, requiredAdvanceAmount);
  if (snapshot.balanceAmount <= 0) {
    return res.status(400).json({ message: "Installment package must create a positive balance after advance" });
  }
  if (snapshot.contractTotalAmount < snapshot.cashPrice) {
    return res.status(400).json({ message: "Installment package total cannot be less than the model cash price" });
  }

  const formFeeAmount = Number(parsed.data.formFeeAmount ?? 0);
  const appData = await prisma.$transaction(async (tx) => {
    const created = await tx.installmentApplication.create({
      data: {
        applicationNumber: nextDocNumber("INS"),
        customerId: parsed.data.customerId,
        modelId: parsed.data.modelId,
        planId: parsed.data.planId,
        advanceAmount: parsed.data.advanceAmount,
        formFeeAmount,
        cashPrice: snapshot.cashPrice,
        interestAmount: snapshot.interestAmount,
        balanceAmount: snapshot.balanceAmount,
        contractTotalAmount: snapshot.contractTotalAmount,
        monthlyInstallmentAmount: snapshot.monthlyInstallmentAmount,
        tenureMonths: snapshot.tenureMonths,
        notes: normalizeUpperText(parsed.data.notes) || null,
        createdBy: resolveCreatedByName(req),
      },
    });

    await tx.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: parsed.data.customerId,
        installmentApplicationId: created.id,
        amount: parsed.data.advanceAmount,
        date: new Date(),
        method: parsed.data.paymentMethod,
        settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
        referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
        bankName: normalizeUpperText(parsed.data.bankName) || null,
        notes: "INSTALLMENT ADVANCE RECEIVED",
        createdBy: resolveCreatedByName(req),
      },
    });

    if (formFeeAmount > 0) {
      await tx.payment.create({
        data: {
          transactionId: nextDocNumber("PAY"),
          customerId: parsed.data.customerId,
          installmentApplicationId: created.id,
          amount: formFeeAmount,
          date: new Date(),
          method: parsed.data.paymentMethod,
          settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
          referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
          bankName: normalizeUpperText(parsed.data.bankName) || null,
          notes: "INSTALLMENT FORM FEE",
          createdBy: resolveCreatedByName(req),
        },
      });
    }

    return tx.installmentApplication.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        payments: true,
        schedules: true,
        ledgerEntries: true,
      },
    });
  });

  await audit("InstallmentApplication", appData.id, "ADVANCE_RECEIVED", req.auth!.userId, undefined, appData);
  res.status(201).json(buildInstallmentApplicationResponseShape(appData));
});

app.post("/installments/applications", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string(),
    modelId: z.string(),
    planId: z.string(),
    advanceAmount: z.number().positive(),
    formFeeAmount: z.number().nonnegative().optional(),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
    guarantors: z
      .array(
        z.object({
          name: z.string().min(2),
          fatherName: z.string().optional(),
          cnic: z.string().regex(CNIC_REGEX, "Use format 00000-0000000-0"),
          contact: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567"),
          homeAddress: z.string().min(5),
          workAddress: z.string().min(5),
          relationship: z.string(),
        }),
      )
      .min(2),
    cheques: z.array(z.object({ bankName: z.string(), chequeNumber: z.string(), chequeDate: z.string(), amount: z.number().positive() })).default([]),
    documents: z.array(z.object({ documentType: z.string(), fileKey: z.string() })).default([]),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const legacyCashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.paymentMethod, "Installment cash receipts");
  if (legacyCashAccessError) {
    return res.status(403).json({ message: legacyCashAccessError });
  }

  const [model, plan, customer] = await Promise.all([
    prisma.motorcycleModel.findUnique({ where: { id: parsed.data.modelId } }),
    prisma.installmentPlan.findUnique({ where: { id: parsed.data.planId } }),
    prisma.customer.findUnique({ where: { id: parsed.data.customerId } }),
  ]);
  if (!model) {
    return res.status(404).json({ message: "Model not found" });
  }
  if (!plan || !plan.active) {
    return res.status(404).json({ message: "Installment package not found" });
  }
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }
  if (plan.modelId !== model.id) {
    return res.status(400).json({ message: "Selected installment package does not belong to this model" });
  }

  const requiredAdvanceAmount = Number(plan.advanceAmount ?? 0);
  const snapshot = calculateInstallmentSnapshot(model, plan, requiredAdvanceAmount);
  if (snapshot.balanceAmount <= 0) {
    return res.status(400).json({ message: "Installment package must create a positive balance after advance" });
  }
  if (snapshot.contractTotalAmount < snapshot.cashPrice) {
    return res.status(400).json({ message: "Installment package total cannot be less than the model cash price" });
  }

  const formFeeAmount = DEFAULT_INSTALLMENT_FORM_FEE;

  const appData = await prisma.$transaction(async (tx) => {
    const created = await tx.installmentApplication.create({
      data: {
        applicationNumber: nextDocNumber("INS"),
        customerId: parsed.data.customerId,
        modelId: parsed.data.modelId,
        planId: parsed.data.planId,
        advanceAmount: parsed.data.advanceAmount,
        formFeeAmount,
        cashPrice: snapshot.cashPrice,
        interestAmount: snapshot.interestAmount,
        balanceAmount: snapshot.balanceAmount,
        contractTotalAmount: snapshot.contractTotalAmount,
        monthlyInstallmentAmount: snapshot.monthlyInstallmentAmount,
        tenureMonths: snapshot.tenureMonths,
        notes: normalizeUpperText(parsed.data.notes) || null,
        createdBy: resolveCreatedByName(req),
        guarantors: {
          createMany: {
            data: parsed.data.guarantors.map((g) => ({
              name: normalizeUpperText(g.name),
              fatherName: normalizeUpperText(g.fatherName) || null,
              cnic: g.cnic,
              contact: g.contact,
              address: `HOME: ${normalizeUpperText(g.homeAddress)}; WORK: ${normalizeUpperText(g.workAddress)}`,
              homeAddress: normalizeUpperText(g.homeAddress),
              workAddress: normalizeUpperText(g.workAddress),
              relationship: normalizeUpperText(g.relationship),
            })),
          },
        },
        cheques: parsed.data.cheques.length
          ? {
              createMany: {
                data: parsed.data.cheques.map((c) => ({
                  bankName: normalizeUpperText(c.bankName),
                  chequeNumber: normalizeUpperText(c.chequeNumber),
                  chequeDate: new Date(c.chequeDate),
                  amount: c.amount,
                  status: "PENDING",
                })),
              },
            }
          : undefined,
        documents: parsed.data.documents.length
          ? {
              createMany: {
                data: parsed.data.documents.map((document) => ({
                  documentType: normalizeUpperText(document.documentType),
                  fileKey: String(document.fileKey ?? "").trim(),
                })),
              },
            }
          : undefined,
      },
    });

    await tx.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: parsed.data.customerId,
        installmentApplicationId: created.id,
        amount: parsed.data.advanceAmount,
        date: new Date(),
        method: parsed.data.paymentMethod,
        settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
        referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
        bankName: normalizeUpperText(parsed.data.bankName) || null,
        notes: "INSTALLMENT ADVANCE RECEIVED",
        createdBy: resolveCreatedByName(req),
      },
    });

    if (formFeeAmount > 0) {
      await tx.payment.create({
        data: {
          transactionId: nextDocNumber("PAY"),
          customerId: parsed.data.customerId,
          installmentApplicationId: created.id,
          amount: formFeeAmount,
          date: new Date(),
          method: parsed.data.paymentMethod,
          settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
          referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
          bankName: normalizeUpperText(parsed.data.bankName) || null,
          notes: "INSTALLMENT FORM FEE",
          createdBy: resolveCreatedByName(req),
        },
      });
    }

    return tx.installmentApplication.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        payments: true,
        schedules: true,
        ledgerEntries: true,
      },
    });
  });

  await audit("InstallmentApplication", appData.id, "CREATE", req.auth!.userId, undefined, appData);
  res.status(201).json(buildInstallmentApplicationResponseShape(appData));
});

app.post("/installments/applications/:id/form", requireAuth, requireRole(["Installments", "Accounts", "Admin"]), async (req, res) => {
  const schema = z.object({
    notes: z.string().optional(),
    formFeeAmount: z.number().min(0).max(DEFAULT_INSTALLMENT_FORM_FEE).optional(),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    guarantors: z
      .array(
        z.object({
          name: z.string().min(2),
          fatherName: z.string().optional(),
          cnic: z.string().regex(CNIC_REGEX, "Use format 00000-0000000-0"),
          contact: z.string().regex(CONTACT_REGEX, "Use format 0300-1234567"),
          homeAddress: z.string().min(5),
          workAddress: z.string().min(5),
          relationship: z.string(),
        }),
      )
      .min(2),
    cheques: z.array(z.object({ bankName: z.string(), chequeNumber: z.string(), chequeDate: z.string(), amount: z.number().positive() })).default([]),
    documents: z.array(z.object({ documentType: z.string(), fileKey: z.string() })).default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      payments: true,
      schedules: true,
      ledgerEntries: true,
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }
  if (current.status !== "APPLIED") {
    return res.status(400).json({ message: "Only applied installment cases can be completed" });
  }
  if (current.allocatedUnitId || current.salesInvoiceId) {
    return res.status(400).json({ message: "This installment case is already allocated or delivered" });
  }

  const alreadyPaidFormFee = Math.min(Number(current.formFeeAmount ?? 0), DEFAULT_INSTALLMENT_FORM_FEE);
  const remainingFormFee = Math.max(DEFAULT_INSTALLMENT_FORM_FEE - alreadyPaidFormFee, 0);
  const requestedFormFee = Number(parsed.data.formFeeAmount ?? 0);
  if (requestedFormFee > remainingFormFee) {
    return res.status(400).json({
      message: `Remaining form fee for this case is PKR ${remainingFormFee.toLocaleString()}`,
      fieldErrors: { formFeeAmount: [`Remaining form fee for this case is PKR ${remainingFormFee.toLocaleString()}`] },
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.guarantor.deleteMany({ where: { applicationId: current.id } });
    await tx.cheque.deleteMany({ where: { applicationId: current.id } });
    await tx.verificationDocument.deleteMany({ where: { applicationId: current.id } });

    const nextFormFeeAmount = alreadyPaidFormFee + requestedFormFee;
    if (requestedFormFee > 0) {
      await tx.payment.create({
        data: {
          transactionId: nextDocNumber("PAY"),
          customerId: current.customerId,
          installmentApplicationId: current.id,
          amount: requestedFormFee,
          date: new Date(),
          method: parsed.data.paymentMethod,
          settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
          referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
          bankName: normalizeUpperText(parsed.data.bankName) || null,
          notes: "INSTALLMENT FORM FEE",
          createdBy: resolveCreatedByName(req),
        },
      });
    }

    return tx.installmentApplication.update({
      where: { id: current.id },
      data: {
        formFeeAmount: nextFormFeeAmount,
        notes: normalizeUpperText(parsed.data.notes) || current.notes || null,
        guarantors: {
          createMany: {
            data: parsed.data.guarantors.map((g) => ({
              name: normalizeUpperText(g.name),
              fatherName: normalizeUpperText(g.fatherName) || null,
              cnic: g.cnic,
              contact: g.contact,
              address: `HOME: ${normalizeUpperText(g.homeAddress)}; WORK: ${normalizeUpperText(g.workAddress)}`,
              homeAddress: normalizeUpperText(g.homeAddress),
              workAddress: normalizeUpperText(g.workAddress),
              relationship: normalizeUpperText(g.relationship),
            })),
          },
        },
        cheques: parsed.data.cheques.length
          ? {
              createMany: {
                data: parsed.data.cheques.map((c) => ({
                  bankName: normalizeUpperText(c.bankName),
                  chequeNumber: normalizeUpperText(c.chequeNumber),
                  chequeDate: new Date(c.chequeDate),
                  amount: c.amount,
                  status: "PENDING",
                })),
              },
            }
          : undefined,
        documents: parsed.data.documents.length
          ? {
              createMany: {
                data: parsed.data.documents.map((document) => ({
                  documentType: normalizeUpperText(document.documentType),
                  fileKey: String(document.fileKey ?? "").trim(),
                })),
              },
            }
          : undefined,
      },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        payments: true,
        schedules: true,
        ledgerEntries: true,
        allocatedUnit: true,
        salesInvoice: true,
      },
    });
  });

  await audit("InstallmentApplication", updated.id, "FORM_COMPLETED", req.auth!.userId, current, updated);
  res.json(buildInstallmentApplicationResponseShape(updated));
});

app.post("/installments/applications/:id/advance", requireAuth, requireRole(["Installments", "Accounts", "Admin"]), async (req, res) => {
  const schema = z.object({
    amount: z.number().positive(),
    method: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const cashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.method, "Installment cash receipts");
  if (cashAccessError) {
    return res.status(403).json({ message: cashAccessError });
  }

  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      payments: true,
      schedules: true,
      ledgerEntries: true,
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }
  if (current.status !== "APPLIED") {
    return res.status(400).json({ message: "Additional advance can only be received before verification" });
  }
  if (!current.plan) {
    return res.status(400).json({ message: "Installment package is missing on this case" });
  }

  const requiredAdvanceAmount = Number(current.plan.advanceAmount ?? 0);
  const currentAdvanceAmount = Number(current.advanceAmount ?? 0);
  const remainingMinimumAdvance = Math.max(requiredAdvanceAmount - currentAdvanceAmount, 0);
  if (remainingMinimumAdvance <= 0) {
    return res.status(400).json({ message: "Minimum advance has already been fully received for this case" });
  }
  if (Number(parsed.data.amount) > remainingMinimumAdvance) {
    return res.status(400).json({
      message: `Remaining minimum advance for this case is PKR ${remainingMinimumAdvance.toLocaleString()}`,
      fieldErrors: { amount: [`Remaining minimum advance for this case is PKR ${remainingMinimumAdvance.toLocaleString()}`] },
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: current.customerId,
        installmentApplicationId: current.id,
        amount: parsed.data.amount,
        date: new Date(),
        method: parsed.data.method,
        settlementAccount: settlementAccountForMethod(parsed.data.method),
        referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
        bankName: normalizeUpperText(parsed.data.bankName) || null,
        notes: normalizeUpperText(parsed.data.notes) || "INSTALLMENT ADVANCE RECEIVED",
        createdBy: resolveCreatedByName(req),
      },
    });

    return tx.installmentApplication.update({
      where: { id: current.id },
      data: {
        advanceAmount: currentAdvanceAmount + Number(parsed.data.amount),
      },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        payments: true,
        schedules: true,
        ledgerEntries: true,
        allocatedUnit: true,
        salesInvoice: true,
      },
    });
  });

  await audit("InstallmentApplication", updated.id, "ADVANCE_TOPUP", req.auth!.userId, current, updated);
  res.json(buildInstallmentApplicationResponseShape(updated));
});

app.post("/installments/applications/:id/documents", requireAuth, requireRole(["Installments", "Accounts", "Admin"]), async (req, res) => {
  const schema = z.object({
    documents: z.array(z.object({ documentType: z.string().min(2), fileKey: z.string().min(1) })).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      schedules: true,
      payments: true,
      ledgerEntries: true,
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }

  await prisma.verificationDocument.createMany({
    data: parsed.data.documents.map((document) => ({
      applicationId: current.id,
      documentType: normalizeUpperText(document.documentType),
      fileKey: normalizeStoredFileKey(document.fileKey),
    })),
  });

  const updated = await prisma.installmentApplication.findUniqueOrThrow({
    where: { id: current.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
      allocatedUnit: true,
      salesInvoice: true,
    },
  });

  await audit("InstallmentApplication", updated.id, "ADD_DOCUMENTS", req.auth!.userId, current, updated);
  res.status(201).json(buildInstallmentApplicationResponseShape(updated));
});

app.get("/installments/applications/:id/available-units", requireAuth, async (req, res) => {
  const application = await prisma.installmentApplication.findUnique({ where: { id: req.params.id } });
  if (!application) {
    return res.status(404).json({ message: "Application not found" });
  }
  const units = await prisma.motorcycleUnit.findMany({
    where: { modelId: application.modelId, status: "IN_STOCK" },
    include: { model: true },
    orderBy: [{ receivedDate: "asc" }, { createdAt: "asc" }],
  });
  res.json(units);
});

app.post("/installments/applications/:id/verify", requireAuth, async (req, res) => {
  if (!canVerifyInstallmentApplication(req.auth)) {
    return res.status(403).json({ message: "Only Admin and Shaban can verify installment cases" });
  }
  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }
  if (current.status !== "APPLIED") {
    return res.status(400).json({ message: "Only applied applications can be verified" });
  }
  if ((current.guarantors ?? []).length < 2) {
    return res.status(400).json({ message: "Complete the installment form before verification" });
  }
  const requiredAdvanceAmount = Number(current.plan?.advanceAmount ?? 0);
  const remainingMinimumAdvance = Math.max(requiredAdvanceAmount - Number(current.advanceAmount ?? 0), 0);
  if (remainingMinimumAdvance > 0) {
    return res.status(400).json({ message: `Receive the remaining minimum advance of PKR ${remainingMinimumAdvance.toLocaleString()} before verification` });
  }
  if (current.verifiedAt) {
    return res.status(400).json({ message: "This installment case is already verified" });
  }

  const updated = await prisma.installmentApplication.update({
    where: { id: req.params.id },
    data: {
      status: "VERIFIED",
      verifiedAt: new Date(),
    },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  await audit("InstallmentApplication", updated.id, "VERIFY", req.auth!.userId, current, updated);
  res.json(buildInstallmentApplicationResponseShape(updated));
});

app.post("/installments/applications/:id/allocate", requireAuth, async (req, res) => {
  if (!canAllocateInstallmentApplication(req.auth)) {
    return res.status(403).json({ message: "Only Shaban can allocate installment bikes" });
  }
  const schema = z.object({ unitId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      guarantors: true,
      cheques: true,
      documents: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }
  if (current.status !== "VERIFIED") {
    return res.status(400).json({ message: "Only verified installment cases can be allocated" });
  }
  if (!current.verifiedAt) {
    return res.status(400).json({ message: "Verify the installment case before allocation" });
  }
  if (current.allocatedUnitId) {
    return res.status(400).json({ message: "A bike is already allocated to this application" });
  }

  const unit = await prisma.motorcycleUnit.findUnique({ where: { id: parsed.data.unitId }, include: { model: true } });
  if (!unit) {
    return res.status(404).json({ message: "Selected unit not found" });
  }
  if (unit.status !== "IN_STOCK") {
    return res.status(400).json({ message: "Selected unit is not available in stock" });
  }
  if (unit.modelId !== current.modelId) {
    return res.status(400).json({ message: "Selected unit does not match the installment model" });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.motorcycleUnit.update({
      where: { id: unit.id },
      data: { status: "RESERVED" },
    });
    return tx.installmentApplication.update({
      where: { id: req.params.id },
      data: {
        allocatedAt: new Date(),
        allocatedUnitId: unit.id,
      },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        schedules: { orderBy: { installmentNo: "asc" } },
        payments: { orderBy: { date: "asc" } },
        ledgerEntries: { orderBy: { entryDate: "asc" } },
        allocatedUnit: true,
        salesInvoice: true,
      },
    });
  });
  await audit("InstallmentApplication", updated.id, "ALLOCATE_UNIT", req.auth!.userId, current, updated);
  res.json(buildInstallmentApplicationResponseShape(updated));
});

app.post("/installments/applications/:id/deliver", requireAuth, requireRole(["Installments", "Accounts", "Admin"]), async (req, res) => {
  const schema = z.object({ firstDueDate: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const current = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      allocatedUnit: true,
      salesInvoice: true,
    },
  });
  if (!current) {
    return res.status(404).json({ message: "Application not found" });
  }
  if (current.status !== "VERIFIED") {
    return res.status(400).json({ message: "Only verified and allocated applications can be delivered" });
  }
  if (!current.allocatedUnitId || !current.allocatedUnit) {
    return res.status(400).json({ message: "No allocated bike found for this application" });
  }
  if (current.salesInvoiceId) {
    return res.status(400).json({ message: "Installment bike is already delivered for this application" });
  }

  const deliveryDate = new Date();
  const firstDueAnchor = parsed.data.firstDueDate ? parseDateOnlyInput(parsed.data.firstDueDate) : deliveryDate;
  if (!firstDueAnchor) {
    return res.status(400).json({ message: "Invalid first due date" });
  }

  const scheduleAmounts = buildInstallmentScheduleAmounts(
    Number(current.balanceAmount ?? 0),
    Number(current.monthlyInstallmentAmount ?? current.plan.monthlyInstallmentAmount ?? 0),
    Number(current.tenureMonths ?? current.plan.tenureMonths ?? 0),
  );
  const scheduleRows = scheduleAmounts.map((amount, index) => ({
    applicationId: current.id,
    installmentNo: index + 1,
    dueDate: installmentDueDateFrom(firstDueAnchor, index + 1),
    amount,
    status: "PENDING",
  }));
  if (scheduleRows.length === 0) {
    return res.status(400).json({ message: "No installment schedule could be created for this package" });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const sale = await tx.salesInvoice.create({
      data: {
        invoiceNumber: nextDocNumber("INV"),
        customerId: current.customerId,
        subtotal: Number(current.contractTotalAmount ?? 0),
        discount: 0,
        paidAmount: Number(current.advanceAmount ?? 0),
        remainingAmount: Number(current.balanceAmount ?? 0),
        dueDate: scheduleRows[0].dueDate,
        createdBy: resolveCreatedByName(req),
        items: {
          create: {
            modelId: current.modelId,
            color: current.allocatedUnit?.color ?? getVariantName(current.model) ?? "",
            quantity: 1,
            unitPrice: Number(current.contractTotalAmount ?? 0),
            unitId: current.allocatedUnitId,
          },
        },
      },
    });

    await tx.motorcycleUnit.update({
      where: { id: current.allocatedUnitId },
      data: { status: "SOLD", saleInvoiceId: sale.id },
    });

    await tx.installmentSchedule.createMany({ data: scheduleRows });
    await tx.installmentLedgerEntry.create({
      data: {
        applicationId: current.id,
        entryDate: deliveryDate,
        entryType: "LEDGER_OPEN",
        description: `DELIVERED ${getDisplayModelName(current.model)} AGAINST ${sale.invoiceNumber}`,
        debit: Number(current.balanceAmount ?? 0),
        credit: 0,
        balanceAfter: Number(current.balanceAmount ?? 0),
        referenceNumber: sale.invoiceNumber,
      },
    });

    return tx.installmentApplication.update({
      where: { id: current.id },
      data: {
        status: "ACTIVE",
        approvedAt: new Date(),
        deliveredAt: deliveryDate,
        ledgerCreatedAt: deliveryDate,
        salesInvoiceId: sale.id,
      },
      include: {
        customer: true,
        model: true,
        plan: true,
        guarantors: true,
        cheques: true,
        documents: true,
        schedules: { orderBy: { installmentNo: "asc" } },
        payments: true,
        ledgerEntries: { orderBy: { entryDate: "asc" } },
        allocatedUnit: true,
        salesInvoice: true,
      },
    });
  });
  await audit("InstallmentApplication", updated.id, "DELIVER_AND_OPEN_LEDGER", req.auth!.userId, current, updated);
  res.json(buildInstallmentApplicationResponseShape(updated));
});

app.post("/purchases/orders", requireAuth, requireRole(["Store and Inventory", "Operations", "Admin"]), async (req, res) => {
  const schema = z.object({
    poNumber: z.string(),
    date: z.string().optional(),
    totalAmount: z.number().positive().optional(),
    payment: z.unknown(),
    fundingType: z.enum(["AHL", "STC"]).default("AHL"),
    items: z.array(z.object({ modelId: z.string(), quantity: z.number().int().positive() })).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const modelsById = new Map<string, any>();
  const referencedModelIds = Array.from(new Set(parsed.data.items.map((i) => i.modelId)));
  const dbModels = await prisma.motorcycleModel.findMany({ where: { id: { in: referencedModelIds } } });
  if (dbModels.length !== referencedModelIds.length) {
    return res.status(400).json({ message: "One or more selected models were not found" });
  }
  dbModels.forEach((m: any) => modelsById.set(m.id, m));
  const totalAmount = parsed.data.items.reduce((sum, i) => {
    const model = modelsById.get(i.modelId);
    const unit = parsed.data.fundingType === "STC" ? Number(model?.salePrice ?? 0) : Number(model?.costPrice ?? 0);
    return sum + i.quantity * unit;
  }, 0);
  let payment;
  try {
    payment = normalizePaymentProcedure(parsed.data.payment, totalAmount);
  } catch (error: any) {
    return res.status(400).json({ message: error?.message ?? "Invalid payment procedure" });
  }

  const po = await prisma.purchaseOrder.create({
    data: {
      poNumber: parsed.data.poNumber,
      date: currentSystemEntryDate(),
      totalAmount,
      paymentReference: encodePurchasePaymentReference(payment),
      fundingType: parsed.data.fundingType,
      status: "PAID",
      createdBy: resolveCreatedByName(req),
      items: { createMany: { data: parsed.data.items.map((i) => ({ modelId: i.modelId, quantity: i.quantity })) } },
    },
    include: { items: true },
  });
  res.status(201).json({ ...po, paymentProcedure: payment });
});

app.post("/purchases/orders/:id/delivery-orders", requireAuth, requireRole(["Store and Inventory", "Operations", "Admin"]), async (req, res) => {
  const schema = z.object({
    doNumber: z.string(),
    date: z.string(),
    units: z.array(z.object({ modelId: z.string(), color: z.string(), engineNumber: z.string(), chassisNumber: z.string() })).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: req.params.id },
    include: { items: true, deliveryOrders: { include: { receivingUnits: true } } },
  });
  if (!po) {
    return res.status(404).json({ message: "Purchase order not found" });
  }
  if (po.locked || po.status === "CLOSED") {
    return res.status(400).json({ message: "Purchase order is locked" });
  }

  const normalizedUnits = parsed.data.units.map((u) => ({
    ...u,
    color: u.color.trim().toUpperCase(),
    engineNumber: u.engineNumber.trim().toUpperCase(),
    chassisNumber: u.chassisNumber.trim().toUpperCase(),
  }));
  const payloadEngine = normalizedUnits.map((u) => u.engineNumber);
  const payloadChassis = normalizedUnits.map((u) => u.chassisNumber);
  const duplicateEngineErrors: Array<{ index: number; fields: Record<string, string> }> = [];
  const duplicateChassisErrors: Array<{ index: number; fields: Record<string, string> }> = [];
  const engineIndexMap = new Map<string, number[]>();
  const chassisIndexMap = new Map<string, number[]>();
  normalizedUnits.forEach((unit, index) => {
    engineIndexMap.set(unit.engineNumber, [...(engineIndexMap.get(unit.engineNumber) ?? []), index]);
    chassisIndexMap.set(unit.chassisNumber, [...(chassisIndexMap.get(unit.chassisNumber) ?? []), index]);
  });
  if (new Set(payloadEngine).size !== payloadEngine.length) {
    for (const [engineNumber, indexes] of engineIndexMap.entries()) {
      if (indexes.length < 2) continue;
      for (const index of indexes) {
        duplicateEngineErrors.push({ index, fields: { engineNumber: `ENGINE NUMBER ${engineNumber} IS DUPLICATE IN THIS RECEIVING LIST` } });
      }
    }
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED ENGINE NUMBER", unitErrors: duplicateEngineErrors });
  }
  if (new Set(payloadChassis).size !== payloadChassis.length) {
    for (const [chassisNumber, indexes] of chassisIndexMap.entries()) {
      if (indexes.length < 2) continue;
      for (const index of indexes) {
        duplicateChassisErrors.push({ index, fields: { chassisNumber: `CHASSIS NUMBER ${chassisNumber} IS DUPLICATE IN THIS RECEIVING LIST` } });
      }
    }
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED CHASSIS NUMBER", unitErrors: duplicateChassisErrors });
  }

  const existingUnits = await prisma.motorcycleUnit.findMany({
    where: {
      OR: [{ engineNumber: { in: payloadEngine } }, { chassisNumber: { in: payloadChassis } }],
    },
    select: { engineNumber: true, chassisNumber: true },
  });
  if (existingUnits.length > 0) {
    const unitErrors = normalizedUnits.flatMap((unit, index) => {
      const matched = existingUnits.find((existing) => existing.engineNumber === unit.engineNumber || existing.chassisNumber === unit.chassisNumber);
      if (!matched) return [];
      const fields: Record<string, string> = {};
      if (matched.engineNumber === unit.engineNumber) {
        fields.engineNumber = `ENGINE NUMBER ${unit.engineNumber} ALREADY EXISTS IN STOCK`;
      }
      if (matched.chassisNumber === unit.chassisNumber) {
        fields.chassisNumber = `CHASSIS NUMBER ${unit.chassisNumber} ALREADY EXISTS IN STOCK`;
      }
      return [{ index, fields }];
    });
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED STOCK CONFLICT", unitErrors });
  }

  const existingReceiving = await prisma.receivingUnit.findMany({
    where: {
      OR: [{ engineNumber: { in: payloadEngine } }, { chassisNumber: { in: payloadChassis } }],
    },
    select: { engineNumber: true, chassisNumber: true },
  });
  if (existingReceiving.length > 0) {
    const unitErrors = normalizedUnits.flatMap((unit, index) => {
      const matched = existingReceiving.find((existing) => existing.engineNumber === unit.engineNumber || existing.chassisNumber === unit.chassisNumber);
      if (!matched) return [];
      const fields: Record<string, string> = {};
      if (matched.engineNumber === unit.engineNumber) {
        fields.engineNumber = `ENGINE NUMBER ${unit.engineNumber} ALREADY EXISTS IN ANOTHER DO`;
      }
      if (matched.chassisNumber === unit.chassisNumber) {
        fields.chassisNumber = `CHASSIS NUMBER ${unit.chassisNumber} ALREADY EXISTS IN ANOTHER DO`;
      }
      return [{ index, fields }];
    });
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED DO CONFLICT", unitErrors });
  }

  const orderedByModel = new Map<string, number>();
  for (const item of po.items) {
    orderedByModel.set(item.modelId, (orderedByModel.get(item.modelId) ?? 0) + item.quantity);
  }

  const receivedByModel = new Map<string, number>();
  for (const d of po.deliveryOrders) {
    for (const ru of d.receivingUnits) {
      receivedByModel.set(ru.modelId, (receivedByModel.get(ru.modelId) ?? 0) + 1);
    }
  }

  const incomingByModel = new Map<string, number>();
  for (const u of normalizedUnits) {
    incomingByModel.set(u.modelId, (incomingByModel.get(u.modelId) ?? 0) + 1);
  }

  for (const [modelId, qty] of incomingByModel.entries()) {
    const ordered = orderedByModel.get(modelId) ?? 0;
    const received = receivedByModel.get(modelId) ?? 0;
    const pending = ordered - received;
    if (qty > pending) {
      return res.status(400).json({ message: `Receiving qty exceeds pending for model ${modelId}` });
    }
  }

  const delivery = await prisma.deliveryOrder.create({
    data: {
      purchaseOrderId: req.params.id,
      doNumber: parsed.data.doNumber.trim().toUpperCase(),
      date: new Date(parsed.data.date),
      createdBy: resolveCreatedByName(req),
      receivingUnits: { createMany: { data: normalizedUnits } },
    },
    include: { receivingUnits: true },
  });

  const totalOrdered = Array.from(orderedByModel.values()).reduce((a, b) => a + b, 0);
  const totalReceivedAfter = Array.from(receivedByModel.values()).reduce((a, b) => a + b, 0) + parsed.data.units.length;
  const nextStatus = totalReceivedAfter >= totalOrdered ? "FULLY_RECEIVED" : "PARTIALLY_RECEIVED";

  await prisma.purchaseOrder.update({ where: { id: req.params.id }, data: { status: nextStatus } });
  res.status(201).json(delivery);
});

app.post("/delivery-orders/:id/confirm", requireAuth, requireRole(["Store and Inventory", "Operations", "Admin"]), async (req, res) => {
  const delivery = await prisma.deliveryOrder.findUnique({ where: { id: req.params.id }, include: { receivingUnits: true, purchaseOrder: true } });
  if (!delivery) {
    return res.status(404).json({ message: "Delivery order not found" });
  }
  if (delivery.locked) {
    return res.status(400).json({ message: "Delivery order already locked" });
  }

  for (const unit of delivery.receivingUnits) {
    await prisma.motorcycleUnit.create({
      data: {
        modelId: unit.modelId,
        color: unit.color,
        engineNumber: unit.engineNumber,
        chassisNumber: unit.chassisNumber,
        purchaseSource: "AHL",
        poNumber: delivery.purchaseOrder.poNumber,
        doNumber: delivery.doNumber,
        receivedDate: delivery.date,
      },
    });
  }

  await prisma.deliveryOrder.update({ where: { id: delivery.id }, data: { confirmed: true, locked: true } });
  res.json({ message: "Confirmed and locked", id: delivery.id });
});

app.patch("/delivery-orders/:id/units/:unitId", requireAuth, requireRole(["Store and Inventory", "Operations", "Admin"]), async (req, res) => {
  const schema = z.object({ engineNumber: z.string(), chassisNumber: z.string(), color: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const delivery = await prisma.deliveryOrder.findUnique({ where: { id: req.params.id } });
  if (!delivery) {
    return res.status(404).json({ message: "Delivery order not found" });
  }
  if (delivery.locked || delivery.confirmed) {
    return res.status(400).json({ message: "Cannot edit units after confirmation/lock" });
  }
  const updated = await prisma.receivingUnit.update({
    where: { id: req.params.unitId },
    data: {
      engineNumber: parsed.data.engineNumber.trim().toUpperCase(),
      chassisNumber: parsed.data.chassisNumber.trim().toUpperCase(),
      color: parsed.data.color.trim().toUpperCase(),
    },
  });
  await audit("DeliveryOrder", delivery.id, "EDIT_RECEIVING_UNIT", req.auth!.userId, undefined, updated);
  res.json(updated);
});

app.post("/purchases/orders/:id/unlock", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const reason = String(req.body.reason ?? "").trim();
  if (!reason) {
    return res.status(400).json({ message: "Reason is required" });
  }
  await prisma.purchaseOrder.update({ where: { id: req.params.id }, data: { locked: false, lockReason: reason } });
  await audit("PurchaseOrder", req.params.id, "UNLOCK", req.auth!.userId, undefined, undefined, reason);
  res.json({ ok: true });
});

app.post("/delivery-orders/:id/unlock", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const reason = String(req.body.reason ?? "").trim();
  if (!reason) {
    return res.status(400).json({ message: "Reason is required" });
  }
  await prisma.deliveryOrder.update({ where: { id: req.params.id }, data: { locked: false } });
  await audit("DeliveryOrder", req.params.id, "UNLOCK", req.auth!.userId, undefined, undefined, reason);
  res.json({ ok: true });
});

app.post("/api/purchase-orders/:id/stc/preview", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const tenureMonths = Number(req.body?.tenureMonths ?? 0);
  const dueDay = Number(req.body?.dueDay ?? 15);
  const orderDate = req.body?.orderDate ?? new Date().toISOString();
  if (![6, 9, 12].includes(tenureMonths)) return res.status(400).json({ message: "Tenure must be 6, 9, or 12 months" });

  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { items: { include: { model: true } } } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });

  let totalValue = poTotalFromSuggestedPrice(po);
  const overrides = Array.isArray(req.body?.unitPriceOverrides) ? req.body.unitPriceOverrides : [];
  if (overrides.length > 0) {
    const reason = String(req.body?.overrideReason ?? "").trim();
    if (!reason) return res.status(400).json({ message: "Override reason required" });
    totalValue = (po.items ?? []).reduce((sum: number, it: any) => {
      const ov = overrides.find((o: any) => o.modelId === it.modelId);
      const model = it.model ?? demoModels.find((m: any) => m.id === it.modelId);
      const unit = ov ? Number(ov.unitPrice) : Number(model?.salePrice ?? 0);
      return sum + unit * Number(it.quantity ?? 0);
    }, 0);
    stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: "OVERRIDE_UNIT_PRICE", reason, oldValue: {}, newValue: overrides, userId: req.auth?.userId, createdAt: new Date().toISOString() });
  }

  const plan = calculateSTCPlan(totalValue, tenureMonths as any, orderDate, dueDay);
  res.json(plan);
});

app.post("/api/purchase-orders/:id/stc/enable", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const tenureMonths = Number(req.body?.tenureMonths ?? 0);
  const dueDay = Number(req.body?.dueDay ?? 15);
  const orderDate = req.body?.orderDate ?? new Date().toISOString();
  if (![6, 9, 12].includes(tenureMonths)) return res.status(400).json({ message: "Tenure must be 6, 9, or 12 months" });

  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id }, include: { items: { include: { model: true } } } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });
  if (po.stcLockedAt) return res.status(400).json({ message: "STC is locked. Admin unlock required." });

  const plan = calculateSTCPlan(poTotalFromSuggestedPrice(po), tenureMonths as any, orderDate, dueDay);

  if (DEMO_MODE) {
    po.fundingType = "STC";
    po.stcTenureMonths = tenureMonths;
    po.stcDueDay = dueDay;
    po.stcTotalValue = plan.totalValue;
    po.stcDownPayment = plan.downPayment;
    po.stcMarkupAmount = plan.markupAmount;
    po.stcAdvancePayable = plan.advancePayable;
    po.stcFinancedPrincipal = plan.financedPrincipal;
    po.stcMonthlyInstallment = plan.monthlyInstallment;
    po.stcStatus = "Active";
    po.stcEnabledAt = new Date().toISOString();
  } else {
    await prisma.purchaseOrder.update({
      where: { id: po.id },
      data: {
        fundingType: "STC",
        stcTenureMonths: tenureMonths,
        stcDueDay: dueDay,
        stcTotalValue: plan.totalValue,
        stcDownPayment: plan.downPayment,
        stcMarkupAmount: plan.markupAmount,
        stcAdvancePayable: plan.advancePayable,
        stcFinancedPrincipal: plan.financedPrincipal,
        stcMonthlyInstallment: plan.monthlyInstallment,
        stcStatus: "Active",
        stcEnabledAt: new Date(),
      } as any,
    });
  }

  for (let i = stcSchedulesStore.length - 1; i >= 0; i -= 1) {
    if (stcSchedulesStore[i].purchaseOrderId === po.id) stcSchedulesStore.splice(i, 1);
  }
  for (let i = stcPaymentsStore.length - 1; i >= 0; i -= 1) {
    if (stcPaymentsStore[i].purchaseOrderId === po.id) stcPaymentsStore.splice(i, 1);
  }
  plan.schedule.forEach((s) => {
    stcSchedulesStore.push({ id: `stcs${stcSeq++}`, purchaseOrderId: po.id, installmentNo: s.installmentNo, dueDate: s.dueDate, amount: s.amount, status: "PENDING", paidAmount: 0 });
  });
  if (plan.advancePayable > 0) {
    const advancePayment = {
      id: `stcp${stcSeq++}`,
      purchaseOrderId: po.id,
      paymentDate: new Date(orderDate).toISOString(),
      amount: plan.advancePayable,
      method: "ADVANCE",
      reference: "AUTO-POSTED",
      notes: "Auto-posted advance at STC enable",
      createdAt: new Date().toISOString(),
    };
    stcPaymentsStore.unshift(advancePayment);
    stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: "STC_ADVANCE_AUTO_POST", userId: req.auth?.userId, createdAt: new Date().toISOString(), newValue: advancePayment });
  }
  stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: "STC_ENABLE", userId: req.auth?.userId, createdAt: new Date().toISOString(), newValue: plan });

  res.status(201).json({ purchaseOrderId: po.id, ...plan });
});

app.get("/api/purchase-orders/:id/stc", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });
  res.json({ purchaseOrder: po, ...stcSummaryForPo(po.id) });
});

app.post("/api/purchase-orders/:id/stc/payments", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });

  const amount = Number(req.body?.amount ?? 0);
  if (amount <= 0) return res.status(400).json({ message: "Payment amount must be greater than 0" });
  const paymentDate = String(req.body?.paymentDate ?? new Date().toISOString());

  const schedule = stcSchedulesStore.filter((s) => s.purchaseOrderId === po.id).sort((a, b) => a.installmentNo - b.installmentNo);
  const alloc = allocateSTCPayment(schedule as any, amount, paymentDate);
  for (const s of alloc.updated) {
    const idx = stcSchedulesStore.findIndex((x) => x.id === s.id);
    if (idx >= 0) stcSchedulesStore[idx] = s;
  }

  const payment = {
    id: `stcp${stcSeq++}`,
    purchaseOrderId: po.id,
    paymentDate,
    amount,
    method: String(req.body?.method ?? "CASH"),
    reference: req.body?.reference,
    notes: req.body?.notes,
    createdAt: new Date().toISOString(),
  };
  stcPaymentsStore.unshift(payment);

  res.status(201).json({ payment, unallocated: alloc.unallocated, ...stcSummaryForPo(po.id) });
});

app.post("/api/purchase-orders/:id/stc/lock", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });
  const reason = String(req.body?.reason ?? "Agreement printed");

  if (DEMO_MODE) {
    po.stcLockedAt = new Date().toISOString();
    po.stcLockReason = reason;
  } else {
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { stcLockedAt: new Date(), stcLockReason: reason } as any });
  }
  stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: "STC_LOCK", reason, userId: req.auth?.userId, createdAt: new Date().toISOString() });
  res.json({ ok: true });
});

app.post("/api/purchase-orders/:id/stc/unlock", requireAuth, requireRole(["Admin"]), requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });
  const reason = String(req.body?.reason ?? "").trim();
  if (!reason) return res.status(400).json({ message: "Unlock reason is required" });

  if (DEMO_MODE) {
    po.stcLockedAt = null;
    po.stcLockReason = null;
  } else {
    await prisma.purchaseOrder.update({ where: { id: po.id }, data: { stcLockedAt: null, stcLockReason: null } as any });
  }
  stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: "STC_UNLOCK", reason, userId: req.auth?.userId, createdAt: new Date().toISOString() });
  res.json({ ok: true });
});

app.post("/api/purchase-orders/:id/stc/print", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (req, res) => {
  const po = DEMO_MODE
    ? demoPurchaseOrders.find((p: any) => p.id === req.params.id)
    : await prisma.purchaseOrder.findUnique({ where: { id: req.params.id } });
  if (!po) return res.status(404).json({ message: "Purchase order not found" });
  const type = String(req.body?.type ?? "agreement");
  if (!["agreement", "receipt"].includes(type)) return res.status(400).json({ message: "Print type must be agreement or receipt" });
  if (type === "agreement" && po.stcLockedAt) return res.status(400).json({ message: "Agreement already printed and locked. Unlock to reprint." });

  const summary = stcSummaryForPo(po.id);
  const settings = await resolveTenantPrintSettings(prisma);
  const stcTemplate = await resolveReceiptVoucherTemplateRecord(prisma, "stc-document");
  const buffer = await buildReceiptVoucherPdf({
    title: `STC ${type === "agreement" ? "Agreement" : "Payment Receipt"}`,
    docNo: po.poNumber,
    docLabel: type === "agreement" ? "AGREEMENT #" : "RECEIPT #",
    date: pakDate(currentSystemEntryDate()),
    description: `STC ${type === "agreement" ? "AGREEMENT" : "PAYMENT RECEIPT"} FOR PURCHASE ORDER ${po.poNumber}`,
    amountLabel: type === "agreement" ? "ADVANCE" : "OUTSTANDING",
    amountValue: String(type === "agreement" ? Number(po.stcAdvancePayable ?? 0) : Number(summary.totals.outstanding ?? 0)),
    createdBy: po.createdBy ?? resolveCreatedByName(req),
    lines: [
      { label: "Funding Type", value: "STC Dealer Financing" },
      { label: "Tenure", value: `${po.stcTenureMonths ?? "-"} months` },
      { label: "Advance", value: String(po.stcAdvancePayable ?? 0) },
      { label: "Monthly", value: String(po.stcMonthlyInstallment ?? 0) },
      { label: "Outstanding", value: String(summary.totals.outstanding) },
    ],
  }, settings, stcTemplate);

  if (type === "agreement") {
    if (DEMO_MODE) {
      po.stcLockedAt = new Date().toISOString();
      po.stcLockReason = "Auto lock after first agreement print";
    } else {
      await prisma.purchaseOrder.update({ where: { id: po.id }, data: { stcLockedAt: new Date(), stcLockReason: "Auto lock after first agreement print" } as any });
    }
  }
  stcAuditStore.unshift({ id: `stca${stcSeq++}`, purchaseOrderId: po.id, entityType: "PurchaseOrder", entityId: po.id, action: `STC_PRINT_${type.toUpperCase()}`, userId: req.auth?.userId, createdAt: new Date().toISOString() });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=stc-${type}-${po.poNumber}.pdf`);
  res.send(buffer);
});

app.get("/api/reports/stc-liability", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (_req, res) => {
  const rows = (DEMO_MODE ? demoPurchaseOrders : await prisma.purchaseOrder.findMany()).filter((p: any) => p.fundingType === "STC").map((p: any) => ({ poNumber: p.poNumber, stcStatus: p.stcStatus ?? "Draft", totalValue: Number(p.stcTotalValue ?? 0), markup: Number(p.stcMarkupAmount ?? 0), outstanding: stcSummaryForPo(p.id).totals.outstanding }));
  res.json({ rows });
});

app.get("/api/reports/stc-upcoming", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (_req, res) => {
  const rows = withOverdue(stcSchedulesStore).filter((s) => s.status !== "PAID" && new Date(s.dueDate) <= new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  const mergedRows = stcMergedDueRows().filter((r) => new Date(r.dueDate) <= new Date(Date.now() + 30 * 24 * 60 * 60 * 1000));
  res.json({ rows, mergedRows });
});

app.get("/api/reports/stc-merged-due", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (_req, res) => {
  res.json({ rows: stcMergedDueRows() });
});

app.get("/api/reports/stc-paid-pending", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (_req, res) => {
  const rows = withOverdue(stcSchedulesStore).map((s) => ({ ...s, remaining: s.amount - s.paidAmount }));
  res.json({ rows });
});

app.get("/api/reports/stc-markup", requireAuth, requireFeatureAccess(FEATURE_STC_ACCESS), async (_req, res) => {
  const rows = (DEMO_MODE ? demoPurchaseOrders : await prisma.purchaseOrder.findMany()).filter((p: any) => p.fundingType === "STC").map((p: any) => ({ poNumber: p.poNumber, totalValue: Number(p.stcTotalValue ?? 0), markup: Number(p.stcMarkupAmount ?? 0), advance: Number(p.stcAdvancePayable ?? 0) }));
  res.json({ rows });
});

app.get("/dvrs", requireAuth, async (_req, res) => {
  const list = await prisma.dVRSRecord.findMany({ include: { customer: true, charges: true, movements: true }, orderBy: { createdAt: "desc" } });
  res.json(
    list.map((row) => ({
      ...row,
      totalCharges: decimalToNumber(row.totalCharges),
      paidAmount: decimalToNumber(row.paidAmount),
      remainingAmount: decimalToNumber(row.remainingAmount),
    })),
  );
});

app.post("/dvrs", requireAuth, async (req, res) => {
  const schema = z.object({
    customerId: z.string().min(1),
    type: z.enum(["NEW", "TRANSFER"]),
    model: z.string().min(1),
    engineNumber: z.string().min(1, "Engine number is required"),
    chassisNumber: z.string().min(1, "Chassis number is required"),
    totalCharges: z.number().nonnegative(),
    receivedAmount: z.number().nonnegative().optional(),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    approveCredit: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  const customer = await prisma.customer.findUnique({ where: { id: parsed.data.customerId } });
  if (!customer) return res.status(404).json({ message: "Customer not found" });
  const normalizedModel = parsed.data.model.trim().toUpperCase();
  const normalizedEngine = parsed.data.engineNumber.trim().toUpperCase();
  const normalizedChassis = parsed.data.chassisNumber.trim().toUpperCase();
  const existingAgainstUnit = await prisma.dVRSRecord.findFirst({
    where: {
      OR: [
        { engineNumber: normalizedEngine },
        { chassisNumber: normalizedChassis },
      ],
    },
    select: { dvrsNumber: true, engineNumber: true, chassisNumber: true },
  });
  if (existingAgainstUnit) {
    const fieldErrors: Record<string, string[]> = {};
    if (existingAgainstUnit.engineNumber === normalizedEngine) {
      fieldErrors.engineNumber = [`ENGINE NUMBER ${normalizedEngine} IS ALREADY REGISTERED UNDER ${existingAgainstUnit.dvrsNumber}`];
    }
    if (existingAgainstUnit.chassisNumber === normalizedChassis) {
      fieldErrors.chassisNumber = [`CHASSIS NUMBER ${normalizedChassis} IS ALREADY REGISTERED UNDER ${existingAgainstUnit.dvrsNumber}`];
    }
    return res.status(409).json({
      message: `DVRS ALREADY EXISTS UNDER ${existingAgainstUnit.dvrsNumber}`,
      fieldErrors,
    });
  }

  const receivedAmount = Number(parsed.data.receivedAmount ?? 0);
  if (receivedAmount > 0) {
    const cashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.paymentMethod, "DVRS cash receipts");
    if (cashAccessError) {
      return res.status(403).json({ message: cashAccessError });
    }
  }
  if (receivedAmount > parsed.data.totalCharges) {
    return res.status(400).json({ message: "Received amount cannot be greater than total charges" });
  }
  if (parsed.data.approveCredit && receivedAmount > 0) {
    return res.status(400).json({ message: "Approve credit is only allowed when no payment is received" });
  }
  const initialStatus = receivedAmount > 0 || parsed.data.approveCredit ? "ACTIVE" : "DRAFT";

  const created = await prisma.$transaction(async (tx) => {
    const createdRecord = await tx.dVRSRecord.create({
      data: {
        dvrsNumber: nextDocNumber("DVRS"),
        customerId: parsed.data.customerId,
        type: parsed.data.type,
        model: normalizedModel,
        engineNumber: normalizedEngine,
        chassisNumber: normalizedChassis,
        totalCharges: parsed.data.totalCharges,
        paidAmount: receivedAmount,
        remainingAmount: Math.max(parsed.data.totalCharges - receivedAmount, 0),
        status: initialStatus,
        createdBy: resolveCreatedByName(req),
        charges: parsed.data.totalCharges > 0 ? { create: [{ component: "Manual DVRS Charge", amount: parsed.data.totalCharges }] } : undefined,
      },
      include: { customer: true, charges: true, movements: true },
    });

    if (receivedAmount > 0) {
      await tx.payment.create({
        data: {
          transactionId: nextDocNumber("PAY"),
          customerId: parsed.data.customerId,
          dvrsRecordId: createdRecord.id,
          amount: receivedAmount,
          date: new Date(),
          method: parsed.data.paymentMethod,
          settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
          notes: "Received at DVRS creation",
          createdBy: resolveCreatedByName(req),
        },
      });
    }

    return createdRecord;
  });

  const createdResponse = {
    ...created,
    totalCharges: decimalToNumber(created.totalCharges),
    paidAmount: decimalToNumber(created.paidAmount),
    remainingAmount: decimalToNumber(created.remainingAmount),
    payableSummary: await dvrsPayableSummary(created.id),
  };
  await audit("DVRSRecord", created.id, "CREATE_MANUAL", req.auth!.userId, undefined, { ...createdResponse, receivedAmount, approveCredit: Boolean(parsed.data.approveCredit) });
  res.status(201).json(createdResponse);
});

app.post("/dvrs/:id/movement", requireAuth, async (req, res) => {
  const schema = z.object({ receiverName: z.string(), receiverCnic: z.string().regex(CNIC_REGEX, "CNIC must be in format 35201-9133749-5").optional(), signatureKey: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const dvrs = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!dvrs) {
    return res.status(404).json({ message: "DVRS not found" });
  }
  if (blockIfLocked(dvrs.status)) {
    return res.status(400).json({ message: "DVRS record is locked" });
  }
  const movement = await prisma.dVRSFileMovement.create({
    data: {
      dvrsRecordId: req.params.id,
      movedAt: new Date(),
      receiverName: parsed.data.receiverName,
      receiverCnic: parsed.data.receiverCnic,
      signatureKey: parsed.data.signatureKey,
    },
  });
  res.status(201).json(movement);
});

app.get("/dvrs/vendors", requireAuth, async (_req, res) => {
  res.json(DVRS_VENDORS);
});

app.get("/dvrs/payables-summary", requireAuth, async (_req, res) => {
  const rows = await prisma.dVRSRecord.findMany({ select: { id: true } });
  const mapped: Record<string, { totalCost: number; totalPaid: number; totalPayable: number }> = {};
  for (const r of rows) {
    mapped[r.id] = await dvrsPayableSummary(r.id);
  }
  res.json(mapped);
});

app.get("/dvrs/:id/payables", requireAuth, async (req, res) => {
  const rec = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!rec) return res.status(404).json({ message: "DVRS not found" });
  const entries = await prisma.dVRSVendorPayable.findMany({
    where: { dvrsRecordId: req.params.id },
    orderBy: { date: "desc" },
  });
  res.json({
    entries: entries.map((entry) => ({
      ...entry,
      costAmount: decimalToNumber(entry.costAmount),
      paidAmount: decimalToNumber(entry.paidAmount),
    })),
    summary: await dvrsPayableSummary(req.params.id),
  });
});

app.post("/dvrs/:id/payables", requireAuth, async (req, res) => {
  const rec = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!rec) return res.status(404).json({ message: "DVRS not found" });

  const schema = z.object({
    vendor: z.string(),
    costAmount: z.number().positive(),
    paidAmount: z.number().nonnegative().default(0),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    date: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  if (!DVRS_VENDORS.includes(parsed.data.vendor)) return res.status(400).json({ message: "Invalid vendor" });
  if (parsed.data.paidAmount > parsed.data.costAmount) return res.status(400).json({ message: "Paid must be less than or equal to cost" });
  if (parsed.data.paidAmount > 0) {
    const cashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.paymentMethod, "DVRS vendor cash payments");
    if (cashAccessError) {
      return res.status(403).json({ message: cashAccessError });
    }
  }

  const row = await prisma.dVRSVendorPayable.create({
    data: {
      dvrsRecordId: req.params.id,
      vendor: parsed.data.vendor,
      costAmount: parsed.data.costAmount,
      paidAmount: parsed.data.paidAmount,
      paymentMethod: parsed.data.paymentMethod,
      settlementAccount: parsed.data.paidAmount > 0 ? settlementAccountForMethod(parsed.data.paymentMethod) : null,
      date: parsed.data.date ? new Date(parsed.data.date) : new Date(),
      notes: parsed.data.notes ?? "",
    },
  });
  await prisma.expenseEntry.create({
    data: {
      department: "DVRS",
      category: `Vendor Cost - ${parsed.data.vendor}`,
      amount: parsed.data.costAmount,
      date: parsed.data.date ? new Date(parsed.data.date) : new Date(),
      notes: `DVRS ${rec.dvrsNumber} | ${rec.engineNumber ?? ""} / ${rec.chassisNumber ?? ""} | ${parsed.data.notes ?? "Vendor payable entry"}`.trim(),
      createdBy: req.auth!.userId,
    },
  });
  const payableResponse = {
    ...row,
    costAmount: decimalToNumber(row.costAmount),
    paidAmount: decimalToNumber(row.paidAmount),
  };
  await audit("DVRSRecord", req.params.id, "ADD_PAYABLE_COST", req.auth!.userId, undefined, payableResponse);
  res.status(201).json({
    row: payableResponse,
    summary: await dvrsPayableSummary(req.params.id),
  });
});

app.post("/dvrs/:id/assign-number", requireAuth, async (req, res) => {
  const schema = z.object({
    assignedNumber: z.string().min(2),
    assignedDate: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  if (parsed.data.fundingType === "STC" && !hasFeatureAccess(req.auth, FEATURE_STC_ACCESS)) {
    return res.status(403).json({ message: "STC access is not enabled for this user" });
  }
  const rec = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!rec) {
    return res.status(404).json({ message: "DVRS not found" });
  }
  const assignedAt = parsed.data.assignedDate ? new Date(parsed.data.assignedDate) : new Date();
  if (Number.isNaN(assignedAt.getTime())) {
    return res.status(400).json({ message: "Invalid assigned date" });
  }
  const updated = await prisma.dVRSRecord.update({
    where: { id: req.params.id },
    data: {
      assignedNumber: parsed.data.assignedNumber.trim(),
      assignedAt,
      status: "CLOSED",
    },
  });
  await audit("DVRSRecord", req.params.id, "ASSIGN_NUMBER", req.auth!.userId, rec, updated);
  res.json({
    ...updated,
    totalCharges: decimalToNumber(updated.totalCharges),
    paidAmount: decimalToNumber(updated.paidAmount),
    remainingAmount: decimalToNumber(updated.remainingAmount),
  });
});

app.patch("/dvrs/:id/charges", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({ charges: z.array(z.object({ component: z.string(), amount: z.number().nonnegative() })) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const rec = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!rec) {
    return res.status(404).json({ message: "DVRS not found" });
  }
  await prisma.dVRSCharge.deleteMany({ where: { dvrsRecordId: req.params.id } });
  await prisma.dVRSCharge.createMany({ data: parsed.data.charges.map((c) => ({ dvrsRecordId: req.params.id, component: c.component, amount: c.amount })) });
  const totalCharges = parsed.data.charges.reduce((a, c) => a + c.amount, 0);
  const updated = await prisma.dVRSRecord.update({ where: { id: req.params.id }, data: { totalCharges, remainingAmount: Math.max(totalCharges - Number(rec.paidAmount), 0) } });
  await audit("DVRSRecord", req.params.id, "ADMIN_CHARGE_ADJUSTMENT", req.auth!.userId, rec, updated);
  res.json(updated);
});

app.post("/dvrs/:id/approve-credit", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const rec = await prisma.dVRSRecord.findUnique({ where: { id: req.params.id } });
  if (!rec) {
    return res.status(404).json({ message: "DVRS not found" });
  }
  if (Number(rec.paidAmount) > 0) {
    return res.status(400).json({ message: "Approve credit is only for DVRS records without payment" });
  }
  if (rec.status !== "DRAFT") {
    return res.status(400).json({ message: "Only draft no-payment DVRS records can be approved as credit" });
  }
  const updated = await prisma.dVRSRecord.update({ where: { id: req.params.id }, data: { status: "ACTIVE" } });
  await audit("DVRSRecord", req.params.id, "APPROVE_CREDIT", req.auth!.userId, rec, updated);
  res.json(updated);
});

app.post("/files/upload", requireAuth, uploadSingleFile, async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "No file" });
  }
  const safeOriginalName = sanitizeStoredFileName(req.file.originalname);

  if (process.env.S3_BUCKET) {
    const key = `${Date.now()}-${randomUUID()}-${safeOriginalName}`;
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
        Body: req.file.buffer,
        ContentType: req.file.mimetype,
      }),
    );
    return res.json({ key, originalName: safeOriginalName, mimeType: req.file.mimetype, storage: "S3" });
  }

  const key = createLocalStoredFileKey(safeOriginalName);
  await writeLocalStoredFile(key, req.file.buffer);
  res.json({ key, originalName: safeOriginalName, mimeType: req.file.mimetype, storage: "LOCAL" });
});

app.get("/files/content", requireAuth, async (req, res) => {
  const key = normalizeStoredFileKey(req.query.key);
  if (!key) {
    return res.status(400).json({ message: "File key is required" });
  }

  try {
    const file = await readStoredFile(key);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `inline; filename="${sanitizeStoredFileName(file.fileName)}"`);
    return res.send(file.buffer);
  } catch (error: any) {
    return res.status(404).json({ message: error?.message || "File not found" });
  }
});

app.get("/search/invoices", requireAuth, async (req, res) => {
  const rawQuery = String(req.query.q ?? "").trim();
  const limitInput = Number(req.query.limit ?? 12);
  const limit = Number.isFinite(limitInput) ? Math.max(1, Math.min(limitInput, 30)) : 12;
  if (rawQuery.length < 2) {
    return res.json({ rows: [] });
  }

  const containsQuery = { contains: rawQuery, mode: "insensitive" as const };
  const salesAccess = canSearchSalesInvoices(req.auth);
  const corporateAccess = canSearchCorporateInvoices(req.auth);

  const [salesRows, secondHandRows, corporateInvoiceRows] = await Promise.all([
    salesAccess
      ? prisma.salesInvoice.findMany({
          where: {
            OR: [
              { invoiceNumber: containsQuery },
              { customer: { is: { name: containsQuery } } },
              { customer: { is: { contactNumber: containsQuery } } },
              { customer: { is: { cnic: containsQuery } } },
              { items: { some: { model: { is: { name: containsQuery } } } } },
              { items: { some: { model: { is: { variant: containsQuery } } } } },
              { items: { some: { model: { is: { modelCode: containsQuery } } } } },
              { items: { some: { color: containsQuery } } },
              { items: { some: { unit: { is: { engineNumber: containsQuery } } } } },
              { items: { some: { unit: { is: { chassisNumber: containsQuery } } } } },
              { units: { some: { engineNumber: containsQuery } } },
              { units: { some: { chassisNumber: containsQuery } } },
            ],
          },
          include: {
            customer: true,
            items: { include: { model: true, unit: true } },
            units: true,
          },
          orderBy: { createdAt: "desc" },
          take: limit,
        })
      : Promise.resolve([]),
    salesAccess
      ? prisma.secondHandSale.findMany({
          where: {
            OR: [
              { invoiceNumber: containsQuery },
              { customer: { is: { name: containsQuery } } },
              { customer: { is: { contactNumber: containsQuery } } },
              { customer: { is: { cnic: containsQuery } } },
              { vehicle: { is: { model: containsQuery } } },
              { vehicle: { is: { color: containsQuery } } },
              { vehicle: { is: { engineNumber: containsQuery } } },
              { vehicle: { is: { chassisNumber: containsQuery } } },
            ],
          },
          include: { customer: true, vehicle: true },
          orderBy: { createdAt: "desc" },
          take: limit,
        })
      : Promise.resolve([]),
    corporateAccess
      ? prisma.corporateInvoice.findMany({
          where: {
            OR: [
              { invoiceNumber: containsQuery },
              { corporateAccount: { is: { companyName: containsQuery } } },
              { corporateAccount: { is: { contactPerson: containsQuery } } },
              { corporateAccount: { is: { phone: containsQuery } } },
              { corporateAccount: { is: { cnicOrNtn: containsQuery } } },
              { corporateSale: { is: { requestNumber: containsQuery } } },
              { corporateSale: { is: { poNumber: containsQuery } } },
              { units: { some: { engineNumber: containsQuery } } },
              { units: { some: { chassisNumber: containsQuery } } },
              { units: { some: { model: { is: { name: containsQuery } } } } },
              { units: { some: { model: { is: { variant: containsQuery } } } } },
              { units: { some: { model: { is: { modelCode: containsQuery } } } } },
            ],
          },
          include: {
            corporateAccount: true,
            corporateSale: { select: { requestNumber: true, poNumber: true } },
            units: { include: { model: true } },
          },
          orderBy: { createdAt: "desc" },
          take: limit,
        })
      : Promise.resolve([]),
  ]);

  const rows = [
    ...salesRows.map((sale) => {
      const primaryUnit = sale.items.find((item) => item.unit)?.unit ?? sale.units[0] ?? null;
      return {
        id: sale.id,
        kind: "sale",
        invoiceNumber: sale.invoiceNumber,
        partyName: sale.customer.name,
        contactNumber: sale.customer.contactNumber ?? "",
        cnicOrNtn: sale.customer.cnic ?? "",
        modelSummary: summarizeModelItems(sale.items),
        engineNumber: primaryUnit?.engineNumber ?? "",
        chassisNumber: primaryUnit?.chassisNumber ?? "",
        amount: Number(sale.subtotal ?? 0),
        status: sale.status,
        date: sale.createdAt,
      };
    }),
    ...secondHandRows.map((sale) => ({
      id: sale.id,
      kind: "secondhand-sale",
      invoiceNumber: sale.invoiceNumber,
      partyName: sale.customer.name,
      contactNumber: sale.customer.contactNumber ?? "",
      cnicOrNtn: sale.customer.cnic ?? "",
      modelSummary: `${sale.vehicle.model}${sale.vehicle.color ? ` ${sale.vehicle.color}` : ""}`.trim(),
      engineNumber: sale.vehicle.engineNumber ?? "",
      chassisNumber: sale.vehicle.chassisNumber ?? "",
      amount: Number(sale.saleAmount ?? 0),
      status: sale.remainingAmount > 0 ? "PARTIAL" : "PAID",
      date: sale.createdAt,
    })),
    ...corporateInvoiceRows.map((invoice) => ({
      id: invoice.id,
      kind: "corporate-invoice",
      invoiceNumber: invoice.invoiceNumber,
      partyName: invoice.corporateAccount.companyName,
      contactNumber: invoice.corporateAccount.phone ?? "",
      cnicOrNtn: invoice.corporateAccount.cnicOrNtn ?? "",
      modelSummary:
        invoice.units.length > 0
          ? invoice.units
              .map((unit) => getDisplayModelName(unit.model))
              .filter(Boolean)
              .join(", ")
          : `${invoice.corporateSale?.requestNumber ?? ""}${invoice.corporateSale?.poNumber ? ` / ${invoice.corporateSale.poNumber}` : ""}`.trim(),
      engineNumber: invoice.units[0]?.engineNumber ?? "",
      chassisNumber: invoice.units[0]?.chassisNumber ?? "",
      amount: Number(invoice.netAmount ?? 0),
      status: invoice.status,
      date: invoice.invoiceDate,
    })),
  ]
    .sort((left, right) => new Date(right.date).getTime() - new Date(left.date).getTime())
    .slice(0, limit);

  res.json({ rows });
});

app.get('/reports/sales', requireAuth, async (req, res) => {
  const reportScopeError = enforceReportScope(req.auth, "sales");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const startRaw = req.query.start ? String(req.query.start).trim() : "";
  const endRaw = req.query.end ? String(req.query.end).trim() : "";
  const dateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;

  const parseSafeDate = (raw: string) => {
    if (!raw) return undefined;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };

  const start = dateOnlyRegex.test(startRaw)
    ? parseSafeDate(`${startRaw}T00:00:00`)
    : parseSafeDate(startRaw);
  const end = dateOnlyRegex.test(endRaw)
    ? parseSafeDate(`${endRaw}T00:00:00`)
    : parseSafeDate(endRaw);
  const endWasDateOnly = dateOnlyRegex.test(endRaw);

  const createdAt: Prisma.DateTimeFilter = {};
  if (start) createdAt.gte = start;
  if (end) {
    const endAtMidnight =
      endWasDateOnly ||
      (end.getHours() === 0 &&
        end.getMinutes() === 0 &&
        end.getSeconds() === 0 &&
        end.getMilliseconds() === 0);
    if (endAtMidnight) {
      const nextDay = new Date(end);
      nextDay.setDate(nextDay.getDate() + 1);
      createdAt.lt = nextDay;
    } else {
      createdAt.lte = end;
    }
  }

  const rows = await prisma.salesInvoice.findMany({
    where: Object.keys(createdAt).length > 0 ? { createdAt } : undefined,
    include: { customer: true, items: { include: { model: true } } },
    orderBy: { createdAt: 'desc' },
  });

  if (req.query.format === "excel") {
    const data = rows.map((r) => ({
      invoice: r.invoiceNumber,
      date: pakDate(r.createdAt),
      customer: r.customer.name,
      model: r.items[0]?.model ? getDisplayModelName(r.items[0].model) : "",
      subtotal: Number(r.subtotal),
      paid: Number(r.paidAmount),
      remaining: Number(r.remainingAmount),
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, "Sales");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename=sales-report.xlsx");
    return res.send(buffer);
  }

  const totals = rows.reduce(
    (acc, r) => {
      acc.subtotal += Number(r.subtotal);
      acc.paid += Number(r.paidAmount);
      acc.remaining += Number(r.remainingAmount);
      return acc;
    },
    { subtotal: 0, paid: 0, remaining: 0 },
  );

  res.json({ rows, totals });
});

app.get("/reports/receivables", requireAuth, async (req, res) => {
  const reportScopeError = enforceReportScope(req.auth, "receivables");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const receivables = await prisma.receivable.findMany({ include: { customer: true, salesInvoice: true }, orderBy: { dueDate: "asc" } });
  if (req.query.format === "excel") {
    const data = receivables.map((r) => ({
      customer: r.customer.name,
      invoice: r.salesInvoice.invoiceNumber,
      dueDate: pakDate(r.dueDate),
      amount: Number(r.totalDue),
      status: r.status,
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, "Receivables");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", "attachment; filename=receivables.xlsx");
    return res.send(buffer);
  }
  res.json(receivables);
});

app.get("/inventory/units", requireAuth, async (req, res) => {
  const status = req.query.status ? String(req.query.status) : undefined;
  const q = req.query.q ? String(req.query.q) : "";
  const units = await prisma.motorcycleUnit.findMany({
    where: {
      ...(status ? { status: status as any } : {}),
      ...(q
        ? {
            OR: [
              { engineNumber: { contains: q, mode: "insensitive" } },
              { chassisNumber: { contains: q, mode: "insensitive" } },
              { poNumber: { contains: q, mode: "insensitive" } },
              { doNumber: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: { model: true },
    orderBy: { createdAt: "desc" },
  });
  res.json(units);
});

app.get("/purchases/orders", requireAuth, async (_req, res) => {
  const rows = await prisma.purchaseOrder.findMany({
    include: { items: { include: { model: true } }, deliveryOrders: { include: { receivingUnits: true } } },
    orderBy: { createdAt: "desc" },
  });
  res.json(
    rows.map((row) => ({
      ...row,
      paymentProcedure: decodePurchasePaymentReference(row.paymentReference),
    })),
  );
});

app.get("/installments/applications", requireAuth, async (_req, res) => {
  const rows = await prisma.installmentApplication.findMany({
    include: {
      customer: true,
      model: true,
      plan: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      guarantors: true,
      cheques: true,
      documents: true,
      allocatedUnit: true,
      salesInvoice: true,
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
    },
    orderBy: { createdAt: "desc" },
  });
  res.json(rows.map((row) => buildInstallmentApplicationResponseShape(row)));
});

app.get("/installments/applications/:id/schedules", requireAuth, async (req, res) => {
  const rows = await prisma.installmentSchedule.findMany({
    where: { applicationId: req.params.id },
    include: { payments: true },
    orderBy: { installmentNo: "asc" },
  });
  res.json(
    rows.map((row) => ({
      ...row,
      installmentNo: Number(row.installmentNo ?? 0),
      amount: Number(row.amount ?? 0),
      paidAmount: Number(row.paidAmount ?? 0),
      remainingAmount: Math.max(Number(row.amount ?? 0) - Number(row.paidAmount ?? 0), 0),
      payments: row.payments.map((payment) => ({ ...payment, amount: Number(payment.amount ?? 0) })),
    })),
  );
});

app.get("/installments/applications/:id/ledger", requireAuth, async (req, res) => {
  const application = await prisma.installmentApplication.findUnique({
    where: { id: req.params.id },
    include: {
      customer: true,
      model: true,
      plan: true,
      schedules: { orderBy: { installmentNo: "asc" } },
      guarantors: true,
      cheques: true,
      documents: true,
      allocatedUnit: true,
      salesInvoice: true,
      payments: { orderBy: { date: "asc" } },
      ledgerEntries: { orderBy: { entryDate: "asc" } },
    },
  });
  if (!application) {
    return res.status(404).json({ message: "Application not found" });
  }
  res.json(buildInstallmentApplicationResponseShape(application));
});

app.get("/installments/receivables-forecast", requireAuth, async (_req, res) => {
  const rows = await prisma.installmentSchedule.findMany({
    select: {
      id: true,
      applicationId: true,
      dueDate: true,
      amount: true,
      paidAmount: true,
    },
    orderBy: { dueDate: "asc" },
  });
  res.json(
    buildInstallmentReceivablesForecast(
      rows.map((row) => ({
        ...row,
        amount: Number(row.amount ?? 0),
        paidAmount: Number(row.paidAmount ?? 0),
      })),
    ),
  );
});

app.post("/installments/schedules/:id/payment", requireAuth, async (req, res) => {
  const schema = z.object({
    amount: z.number().positive(),
    method: z.nativeEnum(PaymentMethod),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const schedule = await prisma.installmentSchedule.findUnique({
    where: { id: req.params.id },
    include: {
      application: {
        include: {
          customer: true,
          plan: true,
          salesInvoice: true,
          schedules: true,
          ledgerEntries: { orderBy: { entryDate: "asc" } },
        },
      },
    },
  });
  if (!schedule) {
    return res.status(404).json({ message: "Schedule not found" });
  }
  if (schedule.application.status !== "ACTIVE") {
    return res.status(400).json({ message: "Installment application is not active for payments" });
  }

  const scheduleRemaining = Math.max(Number(schedule.amount ?? 0) - Number(schedule.paidAmount ?? 0), 0);
  if (scheduleRemaining <= 0) {
    return res.status(400).json({ message: "Selected installment is already fully paid" });
  }
  if (parsed.data.amount > scheduleRemaining) {
    return res.status(400).json({ message: `Received amount cannot exceed this installment balance of PKR ${scheduleRemaining.toLocaleString()}` });
  }

  const outstandingBefore = Math.max(
    Number(schedule.application.salesInvoice?.remainingAmount ?? schedule.application.balanceAmount ?? 0),
    0,
  );
  if (parsed.data.amount > outstandingBefore) {
    return res.status(400).json({ message: `Received amount cannot exceed the case balance of PKR ${outstandingBefore.toLocaleString()}` });
  }

  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.create({
      data: {
        transactionId: nextDocNumber("PAY"),
        customerId: schedule.application.customerId,
        installmentApplicationId: schedule.applicationId,
        installmentScheduleId: schedule.id,
        salesInvoiceId: schedule.application.salesInvoiceId ?? null,
        amount: parsed.data.amount,
        date: new Date(),
        method: parsed.data.method,
        settlementAccount: settlementAccountForMethod(parsed.data.method),
        referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
        bankName: normalizeUpperText(parsed.data.bankName) || null,
        notes: normalizeUpperText(parsed.data.notes) || "INSTALLMENT RECEIPT",
        createdBy: resolveCreatedByName(req),
      },
    });

    const newPaid = Number(schedule.paidAmount ?? 0) + parsed.data.amount;
    const scheduleStatus = newPaid >= Number(schedule.amount ?? 0) ? "PAID" : "PARTIAL";
    await tx.installmentSchedule.update({
      where: { id: schedule.id },
      data: {
        paidAmount: newPaid,
        status: scheduleStatus,
        paidAt: scheduleStatus === "PAID" ? new Date() : null,
      },
    });

    const outstandingAfter = Math.max(outstandingBefore - parsed.data.amount, 0);
    if (schedule.application.salesInvoiceId) {
      await tx.salesInvoice.update({
        where: { id: schedule.application.salesInvoiceId },
        data: {
          paidAmount: Number(schedule.application.salesInvoice?.paidAmount ?? schedule.application.advanceAmount ?? 0) + parsed.data.amount,
          remainingAmount: outstandingAfter,
        },
      });
    }

    await tx.installmentLedgerEntry.create({
      data: {
        applicationId: schedule.applicationId,
        entryDate: new Date(),
        entryType: "INSTALLMENT_RECEIPT",
        description: `INSTALLMENT ${Number(schedule.installmentNo ?? 0)} RECEIVED`,
        debit: 0,
        credit: parsed.data.amount,
        balanceAfter: outstandingAfter,
        referenceNumber: payment.transactionId,
      },
    });

    const refreshedSchedules = await tx.installmentSchedule.findMany({ where: { applicationId: schedule.applicationId } });
    const allPaid = refreshedSchedules.every((row) => Math.max(Number(row.amount ?? 0) - Number(row.paidAmount ?? 0), 0) <= 0);
    if (allPaid && outstandingAfter <= 0) {
      await tx.installmentApplication.update({
        where: { id: schedule.applicationId },
        data: { status: "CLOSED" },
      });
    }

    const refreshedApplication = await tx.installmentApplication.findUniqueOrThrow({
      where: { id: schedule.applicationId },
      include: {
        customer: true,
        model: true,
        plan: true,
        schedules: { orderBy: { installmentNo: "asc" } },
        guarantors: true,
        cheques: true,
        documents: true,
        allocatedUnit: true,
        salesInvoice: true,
        payments: { orderBy: { date: "asc" } },
        ledgerEntries: { orderBy: { entryDate: "asc" } },
      },
    });

    return { payment, application: refreshedApplication };
  });

  await audit("InstallmentApplication", schedule.applicationId, "INSTALLMENT_PAYMENT", req.auth!.userId, undefined, {
    scheduleId: schedule.id,
    amount: parsed.data.amount,
    transactionId: result.payment.transactionId,
  });
  res.status(201).json({
    payment: { ...result.payment, amount: Number(result.payment.amount ?? 0) },
    application: buildInstallmentApplicationResponseShape(result.application),
  });
});

app.post("/installments/schedules/:id/override", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({ amount: z.number().positive().optional(), dueDate: z.string().optional(), status: z.string().optional(), reason: z.string().min(5) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const before = await prisma.installmentSchedule.findUnique({ where: { id: req.params.id } });
  if (!before) {
    return res.status(404).json({ message: "Schedule not found" });
  }
  const updated = await prisma.installmentSchedule.update({
    where: { id: req.params.id },
    data: {
      ...(parsed.data.amount ? { amount: parsed.data.amount } : {}),
      ...(parsed.data.dueDate ? { dueDate: new Date(parsed.data.dueDate) } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
    },
  });
  await audit("InstallmentSchedule", req.params.id, "ADMIN_OVERRIDE", req.auth!.userId, before, updated, parsed.data.reason);
  res.json(updated);
});

app.post("/second-hand/purchases", requireAuth, async (req, res) => {
  const schema = z.object({
    sellerId: z.string(),
    vehicle: z.object({ model: z.string(), year: z.number().int(), engineNumber: z.string(), chassisNumber: z.string(), color: z.string(), conditionNotes: z.string().optional() }),
    purchasePrice: z.number().positive(),
    expenses: z.array(z.object({ category: z.string(), amount: z.number().nonnegative(), notes: z.string().optional() })).default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());

  const normalizedVehicle = {
    model: parsed.data.vehicle.model.trim().toUpperCase(),
    year: parsed.data.vehicle.year,
    engineNumber: parsed.data.vehicle.engineNumber.trim().toUpperCase(),
    chassisNumber: parsed.data.vehicle.chassisNumber.trim().toUpperCase(),
    color: parsed.data.vehicle.color.trim().toUpperCase(),
    conditionNotes: parsed.data.vehicle.conditionNotes ? parsed.data.vehicle.conditionNotes.trim().toUpperCase() : undefined,
  };
  let vehicle;
  try {
    vehicle = await prisma.secondHandVehicle.create({ data: normalizedVehicle });
  } catch (err: any) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") return res.status(409).json({ message: "Engine number or chassis number already exists" });
    throw err;
  }
  const totalExpenses = parsed.data.expenses.reduce((acc, e) => acc + e.amount, 0);
  const purchase = await prisma.secondHandPurchase.create({
    data: {
      receiptNumber: nextDocNumber("SHP"),
      sellerId: parsed.data.sellerId,
      vehicleId: vehicle.id,
      purchasePrice: parsed.data.purchasePrice,
      totalCost: parsed.data.purchasePrice + totalExpenses,
      createdBy: resolveCreatedByName(req),
      expenses: { createMany: { data: parsed.data.expenses.map((row) => ({ ...row, category: row.category.trim().toUpperCase(), notes: row.notes ? row.notes.trim().toUpperCase() : undefined })) } },
    },
    include: { vehicle: true, expenses: true, seller: true },
  });
  res.status(201).json(purchase);
});

app.get("/second-hand/vehicles", requireAuth, async (req, res) => {
  const availableOnly = String(req.query.availableOnly ?? "true").toLowerCase() !== "false";
  const vehicles = await prisma.secondHandVehicle.findMany({ include: { purchases: { include: { seller: true, expenses: true }, orderBy: { createdAt: "desc" } }, sales: { include: { customer: true }, orderBy: { createdAt: "desc" } } } });
  const rows = vehicles.map((v) => {
    const latestPurchase = v.purchases[0] ?? null;
    const latestSale = v.sales[0] ?? null;
    const isSold = v.sales.length > 0;
    const totalExpenses = latestPurchase ? latestPurchase.expenses.reduce((acc, e) => acc + Number(e.amount), 0) : 0;
    const totalCost = latestPurchase ? Number(latestPurchase.totalCost) : 0;
    const suggestedSaleAmount = totalCost > 0 ? totalCost : Number(latestPurchase?.purchasePrice ?? 0) + totalExpenses;
    return { id: v.id, model: v.model, year: v.year, engineNumber: v.engineNumber, chassisNumber: v.chassisNumber, color: v.color, conditionNotes: v.conditionNotes, availability: isSold ? "SOLD" : "AVAILABLE", isSold, purchase: latestPurchase ? { id: latestPurchase.id, receiptNumber: latestPurchase.receiptNumber, purchasePrice: Number(latestPurchase.purchasePrice), totalCost, seller: latestPurchase.seller, purchasedAt: latestPurchase.createdAt } : null, sale: latestSale ? { id: latestSale.id, invoiceNumber: latestSale.invoiceNumber, saleAmount: Number(latestSale.saleAmount), customer: latestSale.customer, soldAt: latestSale.createdAt } : null, suggestedSaleAmount };
  }).filter((row) => (availableOnly ? !row.isSold : true)).sort((x, y) => { if (x.isSold !== y.isSold) return x.isSold ? 1 : -1; const xt = x.purchase?.purchasedAt ? new Date(x.purchase.purchasedAt).getTime() : 0; const yt = y.purchase?.purchasedAt ? new Date(y.purchase.purchasedAt).getTime() : 0; return yt - xt; });
  res.json(rows);
});

app.post("/second-hand/sales", requireAuth, async (req, res) => {
  const schema = z.object({ customerId: z.string(), vehicleId: z.string(), saleAmount: z.number().positive(), paidAmount: z.number().nonnegative().default(0) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json(parsed.error.flatten());
  const sale = await prisma.secondHandSale.create({
    data: {
      invoiceNumber: nextDocNumber("SHS"),
      customerId: parsed.data.customerId,
      vehicleId: parsed.data.vehicleId,
      saleAmount: parsed.data.saleAmount,
      paidAmount: parsed.data.paidAmount,
      remainingAmount: parsed.data.saleAmount - parsed.data.paidAmount,
      createdBy: resolveCreatedByName(req),
    },
    include: { vehicle: true, customer: true },
  });
  res.status(201).json(sale);
});

app.get("/second-hand/profit", requireAuth, async (_req, res) => {
  const reportScopeError = enforceReportScope(_req.auth, "second-hand");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const sales = await prisma.secondHandSale.findMany({ include: { vehicle: true } });
  const purchases = await prisma.secondHandPurchase.findMany({ include: { vehicle: true } });
  const purchaseMap = new Map(purchases.map((p) => [p.vehicleId, p]));
  const rows = sales.map((s) => {
    const p = purchaseMap.get(s.vehicleId);
    const totalCost = p ? Number(p.totalCost) : 0;
    const profit = Number(s.saleAmount) - totalCost;
    return { invoice: s.invoiceNumber, engine: s.vehicle.engineNumber, saleAmount: Number(s.saleAmount), totalCost, profit };
  });
  res.json({ rows, totalProfit: rows.reduce((a, r) => a + r.profit, 0) });
});

app.post("/corporate-sales", requireAuth, async (req, res) => {
  const schema = z.object({
    corporateAccountId: z.string(),
    poNumber: z.string(),
    poDate: z.string().optional(),
    items: z.array(z.object({ modelId: z.string(), quantity: z.number().int().positive() })).min(1),
    discount: z.number().nonnegative().default(0),
    paymentMode: z.enum(["STANDARD", "APPROVED_CREDIT"]).optional(),
    approvedCreditDays: z.number().int().min(1).max(365).optional(),
    payment: z.unknown().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const account = await prisma.corporateAccount.findUnique({
    where: { id: parsed.data.corporateAccountId },
    include: { invoices: true },
  });
  if (!account) {
    return res.status(404).json({ message: "Corporate customer not found" });
  }
  const modelIds = parsed.data.items.map((i) => i.modelId);
  const models = await prisma.motorcycleModel.findMany({ where: { id: { in: modelIds } } });
  const grossAmount = parsed.data.items.reduce((acc, i) => {
    const m = models.find((x) => x.id === i.modelId);
    return acc + (m ? Number(m.salePrice) * i.quantity : 0);
  }, 0);
  const totalQuantity = parsed.data.items.reduce((acc, i) => acc + i.quantity, 0);
  const discountPerUnit = totalQuantity > 0 ? parsed.data.discount / totalQuantity : 0;
  const netAmount = Math.max(grossAmount - parsed.data.discount, 0);
  const paymentMode = parsed.data.paymentMode ?? "STANDARD";
  const approvedCreditDays = paymentMode === "APPROVED_CREDIT"
    ? Number(parsed.data.approvedCreditDays ?? account.approvedCreditDays ?? 30)
    : null;
  const accountCreditLimit = Number(account.approvedCreditLimit ?? 0);
  let payment = null;
  if (paymentMode === "APPROVED_CREDIT") {
    const accountName = account.companyName || "Corporate customer";
    if (!account.approvedCreditEnabled) {
      return res.status(400).json({ message: `${accountName} does not have approved credit terms. Enable credit days and limit in Corporate Customer setup first.` });
    }
    if (accountCreditLimit <= 0) {
      return res.status(400).json({ message: `${accountName} has no approved credit limit. Set a limit before creating a credit order.` });
    }
    const exposure = summarizeCorporateInvoices(account.invoices ?? [], accountCreditLimit);
    const projectedExposure = Number(exposure.outstanding ?? 0) + netAmount;
    if (projectedExposure > accountCreditLimit) {
      return res.status(400).json({
        message: `${accountName} credit limit exceeded. Projected exposure PKR ${projectedExposure.toLocaleString("en-PK")} is above limit PKR ${accountCreditLimit.toLocaleString("en-PK")}.`,
      });
    }
  } else {
    try {
      payment = normalizePaymentProcedure(parsed.data.payment, netAmount);
    } catch (error: any) {
      return res.status(400).json({ message: error?.message ?? "Invalid payment procedure" });
    }
  }

  const created = await prisma.corporateSale.create({
    data: {
      requestNumber: nextDocNumber("CORP"),
      corporateAccountId: account.id,
      poNumber: parsed.data.poNumber,
      poDate: currentSystemEntryDate(),
      discount: parsed.data.discount,
      paymentMode,
      approvedCreditDays,
      approvedCreditLimit: paymentMode === "APPROVED_CREDIT" ? accountCreditLimit : null,
      creditSource: paymentMode === "APPROVED_CREDIT" ? (account.creditSource ?? "BOTH") : null,
      createdBy: resolveCreatedByName(req),
      items: { createMany: { data: parsed.data.items } },
      ...(payment ? { instrument: { create: instrumentFromPaymentProcedure(payment, netAmount) } } : {}),
    },
    include: corporateSaleInclude,
  });
  if (parsed.data.discount > 0) {
    await audit("CorporateSale", created.id, "DISCOUNT_APPLIED", req.auth!.userId, undefined, { discount: parsed.data.discount, grossAmount, netAmount });
  }
  if (paymentMode === "APPROVED_CREDIT") {
    await audit("CorporateSale", created.id, "APPROVED_CREDIT_SELECTED", req.auth!.userId, undefined, {
      approvedCreditDays,
      approvedCreditLimit: accountCreditLimit,
      creditSource: account.creditSource,
    });
  }
  res.status(201).json(corporateSaleResponseShape(created));
});

app.get("/corporate-sales", requireAuth, async (_req, res) => {
  const rows = await prisma.corporateSale.findMany({
    include: corporateSaleInclude,
    orderBy: { createdAt: "desc" },
  });
  res.json(rows.map(corporateSaleResponseShape));
});

app.patch("/corporate-sales/:id/status", requireAuth, async (req, res) => {
  const status = String(req.body.status ?? "");
  const allowed = ["DRAFT", "SUBMITTED_TO_AHL", "APPROVED_BY_AHL", "CLOSED"];
  if (!allowed.includes(status)) {
    return res.status(400).json({ message: "Use DO receiving and unit flow for dealership/customer delivery statuses" });
  }
  const existing = await prisma.corporateSale.findUnique({
    where: { id: req.params.id },
    include: corporateSaleInclude,
  });
  if (!existing) {
    return res.status(404).json({ message: "Corporate sale not found" });
  }
  if (String(existing.status ?? "") === "CLOSED") {
    return res.status(400).json({ message: "Closed corporate order cannot be changed again" });
  }

  const effectiveStatus = deriveCorporateSaleAutoStatus(existing);
  const progress = corporateProgressSummary(existing);
  if (progress.receivedQty > 0 && status !== "CLOSED") {
    return res.status(400).json({ message: "Dealership delivery has started. Use corporate DO receiving and unit flow instead of moving status back" });
  }

  if (status === "CLOSED") {
    if (effectiveStatus !== "DELIVERED_TO_CUSTOMER") {
      return res.status(400).json({ message: "All corporate units must be delivered to customer before closing the order" });
    }
    const shaped = corporateSaleResponseShape(existing);
    if (String(existing.paymentMode ?? "STANDARD") === "APPROVED_CREDIT") {
      if (Number(shaped.invoiceSummary?.uninvoicedDeliveredQty ?? 0) > 0) {
        return res.status(400).json({ message: "Generate the corporate invoice for all delivered units before closing the order" });
      }
      if (Number(shaped.invoiceSummary?.pendingShareCount ?? 0) > 0) {
        return res.status(400).json({ message: "Share all generated corporate invoices before closing the order" });
      }
    }
    const closed = await prisma.corporateSale.update({
      where: { id: req.params.id },
      data: { status: "CLOSED", closedAt: new Date() },
      include: corporateSaleInclude,
    });
    await audit("CorporateSale", closed.id, "STATUS_UPDATE", req.auth!.userId, existing, { status: "CLOSED" });
    return res.json(corporateSaleResponseShape(closed));
  }

  const currentRank = corporateStatusRankMap[effectiveStatus] ?? 0;
  const targetRank = corporateStatusRankMap[status] ?? 0;
  if (targetRank < currentRank) {
    return res.status(400).json({ message: "Corporate order cannot be moved backward" });
  }

  const updated = await prisma.corporateSale.update({
    where: { id: req.params.id },
    data: { status: status as any },
    include: corporateSaleInclude,
  });
  await audit("CorporateSale", updated.id, "STATUS_UPDATE", req.auth!.userId, existing, { status });
  res.json(corporateSaleResponseShape(updated));
});

app.post("/corporate-sales/:id/delivery-orders", requireAuth, async (req, res) => {
  const schema = z.object({
    doNumber: z.string().min(1),
    units: z.array(
      z.object({
        modelId: z.string().min(1),
        color: z.string().optional(),
        engineNumber: z.string().min(1),
        chassisNumber: z.string().min(1),
      }),
    ).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const sale = await prisma.corporateSale.findUnique({
    where: { id: req.params.id },
    include: corporateSaleInclude,
  });
  if (!sale) {
    return res.status(404).json({ message: "Corporate sale not found" });
  }
  if (String(sale.status ?? "") === "CLOSED") {
    return res.status(400).json({ message: "Closed corporate order cannot receive more units" });
  }
  if ((corporateStatusRankMap[String(sale.status ?? "DRAFT")] ?? 0) < corporateStatusRankMap.APPROVED_BY_AHL) {
    return res.status(400).json({ message: "Approve the corporate order by AHL before DO receiving" });
  }
  const normalizedDoNumber = normalizeUpperText(parsed.data.doNumber);
  if (sale.deliveryOrders.some((deliveryOrder: any) => normalizeUpperText(deliveryOrder.doNumber) === normalizedDoNumber)) {
    return res.status(400).json({ message: "Corporate DO number already exists for this request" });
  }

  const normalizedUnits = parsed.data.units.map((unit) => ({
    modelId: String(unit.modelId).trim(),
    color: normalizeUpperText(unit.color) || null,
    engineNumber: normalizeUpperText(unit.engineNumber),
    chassisNumber: normalizeUpperText(unit.chassisNumber),
  }));
  const payloadEngines = normalizedUnits.map((unit) => unit.engineNumber);
  const payloadChassis = normalizedUnits.map((unit) => unit.chassisNumber);
  const engineIndexMap = new Map<string, number[]>();
  const chassisIndexMap = new Map<string, number[]>();
  normalizedUnits.forEach((unit, index) => {
    engineIndexMap.set(unit.engineNumber, [...(engineIndexMap.get(unit.engineNumber) ?? []), index]);
    chassisIndexMap.set(unit.chassisNumber, [...(chassisIndexMap.get(unit.chassisNumber) ?? []), index]);
  });
  if (new Set(payloadEngines).size !== payloadEngines.length) {
    const unitErrors = Array.from(engineIndexMap.entries()).flatMap(([engineNumber, indexes]) =>
      indexes.length < 2 ? [] : indexes.map((index) => ({ index, fields: { engineNumber: `ENGINE NUMBER ${engineNumber} IS DUPLICATE IN THIS RECEIVING LIST` } })),
    );
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED ENGINE NUMBER", unitErrors });
  }
  if (new Set(payloadChassis).size !== payloadChassis.length) {
    const unitErrors = Array.from(chassisIndexMap.entries()).flatMap(([chassisNumber, indexes]) =>
      indexes.length < 2 ? [] : indexes.map((index) => ({ index, fields: { chassisNumber: `CHASSIS NUMBER ${chassisNumber} IS DUPLICATE IN THIS RECEIVING LIST` } })),
    );
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED CHASSIS NUMBER", unitErrors });
  }

  const existingStockUnits = await prisma.motorcycleUnit.findMany({
    where: {
      OR: [{ engineNumber: { in: payloadEngines } }, { chassisNumber: { in: payloadChassis } }],
    },
    select: { engineNumber: true, chassisNumber: true },
  });
  if (existingStockUnits.length > 0) {
    const unitErrors = normalizedUnits.flatMap((unit, index) => {
      const matched = existingStockUnits.find((existing) => existing.engineNumber === unit.engineNumber || existing.chassisNumber === unit.chassisNumber);
      if (!matched) return [];
      const fields: Record<string, string> = {};
      if (matched.engineNumber === unit.engineNumber) fields.engineNumber = `ENGINE NUMBER ${unit.engineNumber} ALREADY EXISTS IN STOCK`;
      if (matched.chassisNumber === unit.chassisNumber) fields.chassisNumber = `CHASSIS NUMBER ${unit.chassisNumber} ALREADY EXISTS IN STOCK`;
      return [{ index, fields }];
    });
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED STOCK CONFLICT", unitErrors });
  }

  const existingCorporateUnits = await prisma.corporateSaleUnit.findMany({
    where: {
      OR: [{ engineNumber: { in: payloadEngines } }, { chassisNumber: { in: payloadChassis } }],
    },
    select: { engineNumber: true, chassisNumber: true },
  });
  if (existingCorporateUnits.length > 0) {
    const unitErrors = normalizedUnits.flatMap((unit, index) => {
      const matched = existingCorporateUnits.find((existing) => existing.engineNumber === unit.engineNumber || existing.chassisNumber === unit.chassisNumber);
      if (!matched) return [];
      const fields: Record<string, string> = {};
      if (matched.engineNumber === unit.engineNumber) fields.engineNumber = `ENGINE NUMBER ${unit.engineNumber} ALREADY EXISTS IN ANOTHER CORPORATE DO`;
      if (matched.chassisNumber === unit.chassisNumber) fields.chassisNumber = `CHASSIS NUMBER ${unit.chassisNumber} ALREADY EXISTS IN ANOTHER CORPORATE DO`;
      return [{ index, fields }];
    });
    return res.status(400).json({ message: "FIX THE HIGHLIGHTED DO CONFLICT", unitErrors });
  }

  const orderedByModel = corporateOrderedQtyByModel(sale.items);
  const corporateItemByModel = new Map(sale.items.map((item: any) => [String(item.modelId), item]));
  const receivedByModel = new Map<string, number>();
  for (const unit of sale.units) {
    receivedByModel.set(String(unit.modelId), (receivedByModel.get(String(unit.modelId)) ?? 0) + 1);
  }
  const incomingByModel = new Map<string, number>();
  for (const unit of normalizedUnits) {
    if (!orderedByModel.has(String(unit.modelId))) {
      return res.status(400).json({ message: `Model ${unit.modelId} is not part of this corporate order` });
    }
    incomingByModel.set(String(unit.modelId), (incomingByModel.get(String(unit.modelId)) ?? 0) + 1);
  }
  for (const [modelId, qty] of incomingByModel.entries()) {
    const pending = (orderedByModel.get(modelId) ?? 0) - (receivedByModel.get(modelId) ?? 0);
    if (qty > pending) {
      const modelName = getDisplayModelName(corporateItemByModel.get(modelId)?.model ?? {}) || modelId;
      return res.status(400).json({ message: `Receiving qty exceeds pending for model ${modelName}` });
    }
  }

  const updatedSale = await prisma.$transaction(async (tx) => {
    const createdDelivery = await tx.corporateDeliveryOrder.create({
      data: {
        corporateSaleId: sale.id,
        doNumber: normalizedDoNumber,
        date: new Date(),
        units: {
          createMany: {
            data: normalizedUnits.map((unit) => {
              const corporateItem = corporateItemByModel.get(String(unit.modelId));
              const variantName = getVariantName(corporateItem?.model ?? {}) || null;
              return {
                corporateSaleId: sale.id,
                corporateSaleItemId: corporateItem.id,
                modelId: unit.modelId,
                color: unit.color || variantName,
                engineNumber: unit.engineNumber,
                chassisNumber: unit.chassisNumber,
                status: "DELIVERED_TO_DEALERSHIP",
              };
            }),
          },
        },
      },
      include: { units: true },
    });
    const synced = await syncCorporateSaleStatus(tx, sale.id);
    return { createdDelivery, synced };
  });

  await audit("CorporateSale", sale.id, "DO_RECEIVING", req.auth!.userId, undefined, { doNumber: normalizedDoNumber, units: normalizedUnits.length });
  res.status(201).json(corporateSaleResponseShape(updatedSale.synced));
});

app.patch("/corporate-sales/:id/units/:unitId/status", requireAuth, async (req, res) => {
  const schema = z.object({
    status: z.literal("DELIVERED_TO_CUSTOMER"),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  const currentUnit = await prisma.corporateSaleUnit.findUnique({
    where: { id: req.params.unitId },
    include: {
      corporateSale: {
        include: corporateSaleInclude,
      },
      model: true,
    },
  });
  if (!currentUnit || currentUnit.corporateSaleId !== req.params.id) {
    return res.status(404).json({ message: "Corporate unit not found" });
  }
  if (String(currentUnit.corporateSale?.status ?? "") === "CLOSED") {
    return res.status(400).json({ message: "Closed corporate order cannot be changed" });
  }

  const currentRank = corporateUnitStatusRankMap[String(currentUnit.status ?? "")] ?? 0;
  const targetRank = corporateUnitStatusRankMap[parsed.data.status] ?? 0;
  if (targetRank <= currentRank) {
    return res.status(400).json({ message: "Corporate unit cannot be moved backward" });
  }
  if (targetRank !== currentRank + 1) {
    return res.status(400).json({ message: "Complete the previous corporate unit stage first" });
  }

  const updatedSale = await prisma.$transaction(async (tx) => {
    await tx.corporateSaleUnit.update({
      where: { id: currentUnit.id },
      data: {
        status: parsed.data.status as any,
        ...(parsed.data.status === "DELIVERED_TO_CUSTOMER" ? { deliveredAt: new Date() } : {}),
        ...(parsed.data.notes !== undefined ? { notes: normalizeUpperText(parsed.data.notes) || null } : {}),
      },
    });
    return syncCorporateSaleStatus(tx, req.params.id);
  });

  await audit("CorporateSaleUnit", currentUnit.id, "STATUS_UPDATE", req.auth!.userId, currentUnit, { status: parsed.data.status });
  res.json(corporateSaleResponseShape(updatedSale));
});

app.post("/corporate-sales/:id/invoices/generate", requireAuth, async (req, res) => {
  const schema = z.object({
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const sale = await prisma.corporateSale.findUnique({
    where: { id: req.params.id },
    include: corporateSaleInclude,
  });
  if (!sale) {
    return res.status(404).json({ message: "Corporate sale not found" });
  }
  if (String(sale.paymentMode ?? "STANDARD") !== "APPROVED_CREDIT") {
    return res.status(400).json({ message: "Credit invoice can only be generated for approved credit corporate orders" });
  }
  const deliveredUninvoicedUnits = (sale.units ?? []).filter(
    (unit: any) => String(unit.status ?? "") === "DELIVERED_TO_CUSTOMER" && !unit.corporateInvoiceId,
  );
  if (deliveredUninvoicedUnits.length === 0) {
    return res.status(400).json({ message: "No delivered uninvoiced corporate units are available" });
  }

  const totalQuantity = (sale.items ?? []).reduce((acc: number, item: any) => acc + Number(item.quantity ?? 0), 0);
  const discountPerUnit = totalQuantity > 0 ? Number(sale.discount ?? 0) / totalQuantity : 0;
  const grossAmount = deliveredUninvoicedUnits.reduce(
    (sum: number, unit: any) => sum + Number(unit.model?.salePrice ?? 0),
    0,
  );
  const discountAmount = deliveredUninvoicedUnits.length * discountPerUnit;
  const netAmount = Math.max(grossAmount - discountAmount, 0);
  const creditDays = Number(sale.approvedCreditDays ?? sale.corporateAccount?.approvedCreditDays ?? 30);
  const deliveryAnchorDate = corporateInvoiceDeliveryAnchor(deliveredUninvoicedUnits);
  const invoiceDate = deliveryAnchorDate;
  const dueDate = addDaysFromDateOnly(deliveryAnchorDate, creditDays);

  const createdInvoice = await prisma.$transaction(async (tx) => {
    const invoice = await tx.corporateInvoice.create({
      data: {
        invoiceNumber: nextDocNumber("CINV"),
        corporateSaleId: sale.id,
        corporateAccountId: sale.corporateAccountId,
        invoiceDate,
        dueDate,
        grossAmount,
        discountAmount,
        netAmount,
        paidAmount: 0,
        outstandingAmount: netAmount,
        status: "ISSUED",
        creditDays,
        creditSource: sale.creditSource ?? sale.corporateAccount?.creditSource ?? "BOTH",
        notes: normalizeUpperText(parsed.data.notes) || null,
        createdBy: resolveCreatedByName(req),
        units: {
          connect: deliveredUninvoicedUnits.map((unit: any) => ({ id: unit.id })),
        },
      },
      include: corporateInvoiceInclude,
    });
    return syncCorporateInvoiceStatus(tx, invoice.id);
  });

  await audit("CorporateInvoice", createdInvoice.id, "GENERATE", req.auth!.userId, undefined, {
    corporateSaleId: sale.id,
    units: deliveredUninvoicedUnits.length,
    grossAmount,
    netAmount,
    creditDays,
    deliveryAnchorDate,
    dueDate,
  });
  res.status(201).json(corporateInvoiceResponseShape(createdInvoice));
});

app.post("/corporate-invoices/:id/share", requireAuth, async (req, res) => {
  const schema = z.object({
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const invoice = await prisma.corporateInvoice.findUnique({
    where: { id: req.params.id },
    include: corporateInvoiceInclude,
  });
  if (!invoice) {
    return res.status(404).json({ message: "Corporate invoice not found" });
  }
  if (corporateInvoiceIsShared(invoice)) {
    return res.status(400).json({ message: "Corporate invoice is already shared" });
  }

  const sharedAt = currentSystemEntryDate();
  const creditDays = Number(invoice.creditDays ?? invoice.corporateSale?.approvedCreditDays ?? 30);
  const deliveryAnchorDate = corporateInvoiceDeliveryAnchor(invoice.units ?? []);
  const dueDate = parseDateOnlyInput(invoice.dueDate) ?? addDaysFromDateOnly(deliveryAnchorDate, creditDays);

  const sharedInvoice = await prisma.$transaction(async (tx) => {
    await tx.corporateInvoice.update({
      where: { id: invoice.id },
      data: {
        invoiceDate: parseDateOnlyInput(invoice.invoiceDate) ?? deliveryAnchorDate,
        dueDate,
        sharedAt,
        sharedBy: resolveCreatedByName(req),
        shareNotes: normalizeUpperText(parsed.data.notes) || null,
      },
    });
    return syncCorporateInvoiceStatus(tx, invoice.id);
  });

  await audit("CorporateInvoice", sharedInvoice.id, "SHARE", req.auth!.userId, invoice, {
    sharedAt,
    creditDays,
    deliveryAnchorDate,
    dueDate,
  });
  res.json(corporateInvoiceResponseShape(sharedInvoice));
});

app.post("/corporate-invoices/:id/payments", requireAuth, async (req, res) => {
  const schema = z.object({
    amount: z.number().positive(),
    method: z.nativeEnum(PaymentMethod),
    referenceNumber: z.string().optional(),
    bankName: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const invoice = await prisma.corporateInvoice.findUnique({
    where: { id: req.params.id },
    include: corporateInvoiceInclude,
  });
  if (!invoice) {
    return res.status(404).json({ message: "Corporate invoice not found" });
  }
  if (!corporateInvoiceIsShared(invoice)) {
    return res.status(400).json({ message: "Share the corporate invoice before receiving collection" });
  }
  if (Number(parsed.data.amount) > Number(invoice.outstandingAmount ?? 0)) {
    return res.status(400).json({ message: "Payment amount cannot exceed invoice outstanding amount" });
  }

  const payment = await prisma.$transaction(async (tx) => {
    const createdPayment = await tx.corporatePayment.create({
      data: {
        transactionId: nextDocNumber("CPAY"),
        corporateAccountId: invoice.corporateAccountId,
        corporateSaleId: invoice.corporateSaleId,
        corporateInvoiceId: invoice.id,
        amount: parsed.data.amount,
        date: new Date(),
        method: parsed.data.method,
        referenceNumber: normalizeUpperText(parsed.data.referenceNumber) || null,
        bankName: normalizeUpperText(parsed.data.bankName) || null,
        notes: normalizeUpperText(parsed.data.notes) || "CORPORATE COLLECTION RECEIVED",
        createdBy: resolveCreatedByName(req),
      },
    });
    const nextPaidAmount = Number(invoice.paidAmount ?? 0) + Number(parsed.data.amount ?? 0);
    await tx.corporateInvoice.update({
      where: { id: invoice.id },
      data: {
        paidAmount: nextPaidAmount,
        outstandingAmount: Math.max(Number(invoice.netAmount ?? 0) - nextPaidAmount, 0),
      },
    });
    await syncCorporateInvoiceStatus(tx, invoice.id);
    return createdPayment;
  });

  const updatedInvoice = await prisma.corporateInvoice.findUniqueOrThrow({
    where: { id: invoice.id },
    include: corporateInvoiceInclude,
  });
  await audit("CorporatePayment", payment.id, "CREATE", req.auth!.userId, undefined, {
    corporateInvoiceId: invoice.id,
    amount: parsed.data.amount,
    method: parsed.data.method,
  });
  res.status(201).json({
    payment: { ...payment, amount: Number(payment.amount ?? 0) },
    invoice: corporateInvoiceResponseShape(updatedInvoice),
  });
});

app.get("/expenses", requireAuth, async (_req, res) => {
  const scopedDepartment = scopedExpenseDepartmentForAuth(_req.auth);
  const requestedDepartment = String(_req.query?.department ?? "").trim();
  if (scopedDepartment && requestedDepartment && requestedDepartment !== scopedDepartment) {
    return res.status(403).json({ message: `You can only view ${scopedDepartment} expenses` });
  }
  const department = scopedDepartment ?? requestedDepartment;
  const start = String(_req.query?.start ?? "").trim();
  const end = String(_req.query?.end ?? "").trim();
  const startDate = start ? new Date(start) : null;
  const endDate = end ? new Date(end) : null;
  const where: Prisma.ExpenseEntryWhereInput = {};
  if (department) where.department = department;
  if (startDate || endDate) {
    where.date = {};
    if (startDate) where.date.gte = startDate;
    if (endDate) where.date.lte = endDate;
  }
  const rows = await prisma.expenseEntry.findMany({
    where,
    orderBy: { date: "desc" },
  });
  res.json(rows.map(mapExpenseRow));
});

app.post("/expenses", requireAuth, async (req, res) => {
  const schema = z.object({
    department: z.enum(["Installment", "Second Hand", "Corporate", "Showroom Sale", "DVRS", "General", "Workshop"]),
    category: z.string().min(2),
    amount: z.number().positive(),
    paymentMethod: z.nativeEnum(PaymentMethod).default(PaymentMethod.CASH),
    date: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }
  const scopedDepartment = scopedExpenseDepartmentForAuth(req.auth);
  if (scopedDepartment && parsed.data.department !== scopedDepartment) {
    return res.status(403).json({ message: `You can only post ${scopedDepartment} expenses` });
  }
  const cashAccessError = assertSalesCashDrawerAccess(req.auth, parsed.data.paymentMethod, "Cash expenses");
  if (cashAccessError) {
    return res.status(403).json({ message: cashAccessError });
  }
  const row = await prisma.expenseEntry.create({
    data: {
      department: scopedDepartment ?? parsed.data.department,
      category: parsed.data.category,
      amount: parsed.data.amount,
      paymentMethod: parsed.data.paymentMethod,
      settlementAccount: settlementAccountForMethod(parsed.data.paymentMethod),
      date: parsed.data.date ? new Date(parsed.data.date) : new Date(),
      notes: parsed.data.notes ?? "",
      createdBy: req.auth!.userId,
    },
  });
  const expenseResponse = mapExpenseRow(row);
  await audit("Expense", row.id, "CREATE", req.auth!.userId, undefined, expenseResponse);
  res.status(201).json(expenseResponse);
});

app.get("/daily-books/by-date", requireAuth, async (req, res) => {
  try {
    const { businessDate } = parseBusinessDateInput(req.query.date);
    const dayBook = await prisma.dailyBook.findUnique({ where: { businessDate } });
    res.json(dayBook ? dailyBookResponseShape(dayBook, businessDate) : await buildAutoDailyBookSnapshot(businessDate));
  } catch (error: any) {
    res.status(400).json({ message: error?.message ?? "Invalid business date" });
  }
});

app.put("/daily-books/by-date", requireAuth, async (req, res) => {
  try {
    if (!canManageDailyAccounting(req.auth)) {
      return res.status(403).json({ message: "Only Admin and Shaban can update daily accounting controls" });
    }
    const { businessDate } = parseBusinessDateInput(req.body?.date);
    const payload = normalizeDailyBookPayload(req.body, businessDate);
    const existing = await prisma.dailyBook.findUnique({ where: { businessDate } });
    const existingTransferToMMM = decimalToNumber(existing?.transferToMMM);
    const existingTransferToAdminCash = decimalToNumber(existing?.transferToAdminCash);
    const requestedTransferToMMM = decimalToNumber(payload.transferToMMM);
    const requestedTransferToAdminCash = decimalToNumber(payload.transferToAdminCash);
    const transferFieldsChanged =
      requestedTransferToMMM !== existingTransferToMMM ||
      requestedTransferToAdminCash !== existingTransferToAdminCash ||
      String(payload.transferNotes ?? "") !== String(existing?.transferNotes ?? "");
    if (transferFieldsChanged && !canControlSalesCashDrawer(req.auth)) {
      return res.status(403).json({ message: "Only Shaban can post end-of-day cash drawer transfers" });
    }
    const existingReport = await buildDailyReportPayload(businessDate);
    const availableSalesCashBeforeTransfer =
      closingBalanceForAccount(existingReport.sections.accountBalances, SALES_CASH_ACCOUNT) +
      existingTransferToMMM +
      existingTransferToAdminCash;
    const requestedTransferTotal = requestedTransferToMMM + requestedTransferToAdminCash;
    if (requestedTransferTotal > availableSalesCashBeforeTransfer + 0.0001) {
      return res.status(400).json({
        message: `End-of-day transfer exceeds Shaban cash drawer. Available before transfer is PKR ${availableSalesCashBeforeTransfer.toLocaleString()}`,
        fieldErrors: {
          transferToMMM: [`Available Shaban cash before transfer is PKR ${availableSalesCashBeforeTransfer.toLocaleString()}`],
          transferToAdminCash: [`Requested transfer total cannot exceed PKR ${availableSalesCashBeforeTransfer.toLocaleString()}`],
        },
      });
    }
    if (requestedTransferTotal > 0) {
      if (transferFieldsChanged || !existing?.transferPostedAt) {
        payload.transferPostedBy = resolveCreatedByName(req);
        payload.transferPostedAt = new Date();
      } else {
        payload.transferPostedBy = existing?.transferPostedBy ?? null;
        payload.transferPostedAt = existing?.transferPostedAt ?? null;
      }
    } else {
      payload.transferPostedBy = null;
      payload.transferPostedAt = null;
    }
    const record = existing
      ? await prisma.dailyBook.update({ where: { id: existing.id }, data: payload })
      : await prisma.dailyBook.create({ data: payload });
    await audit(
      "DailyBook",
      record.id,
      existing ? "UPDATE" : "CREATE",
      req.auth!.userId,
      existing ? dailyBookResponseShape(existing, businessDate) : undefined,
      dailyBookResponseShape(record, businessDate),
    );
    res.json(dailyBookResponseShape(record, businessDate));
  } catch (error: any) {
    res.status(400).json({ message: error?.message ?? "Invalid business date" });
  }
});

app.get("/daily-vouchers", requireAuth, async (req, res) => {
  try {
    const { businessDate } = parseBusinessDateInput(req.query.date);
    const section = String(req.query.section ?? "").trim();
    const dayBook = await prisma.dailyBook.findUnique({
      where: { businessDate },
      include: {
        vouchers: {
          where: section ? { section } : undefined,
          include: { model: true },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    const rows = (dayBook?.vouchers ?? []).map((voucher) => ({
      id: voucher.id,
      voucherNumber: voucher.voucherNumber,
      businessDate: toDateOnlyString(businessDate),
      section: voucher.section,
      entryType: voucher.entryType,
      account: normalizeDailyBalanceAccountName(voucher.account),
      counterparty: voucher.counterparty ?? "",
      category: voucher.category ?? "",
      description: voucher.description,
      amountIn: decimalToNumber(voucher.amountIn),
      amountOut: decimalToNumber(voucher.amountOut),
      quantity: voucher.quantity ?? null,
      model: voucher.model ? getDisplayModelName(voucher.model) : "",
      paymentMethod: voucher.paymentMethod ?? null,
      referenceNumber: voucher.referenceNumber ?? "",
      notes: voucher.notes ?? "",
      createdAt: voucher.createdAt,
    }));
    res.json(rows);
  } catch (error: any) {
    res.status(400).json({ message: error?.message ?? "Invalid business date" });
  }
});

app.post("/daily-vouchers", requireAuth, async (req, res) => {
  try {
    if (!canManageDailyAccounting(req.auth)) {
      return res.status(403).json({ message: "Only Admin and Shaban can post manual accounting adjustments" });
    }
    const { businessDate } = parseBusinessDateInput(req.body?.date);
    const dayBook = await ensureDailyBookRecord(businessDate);
    const schema = z.object({
      section: z.enum(DAILY_VOUCHER_SECTIONS),
      entryType: z.enum(DAILY_VOUCHER_ENTRY_TYPES),
      account: z.enum(DAILY_BALANCE_ACCOUNTS),
      counterparty: z.string().optional(),
      category: z.string().optional(),
      description: z.string().min(2),
      amountIn: z.number().nonnegative().default(0),
      amountOut: z.number().nonnegative().default(0),
      quantity: z.number().int().positive().optional(),
      modelId: z.string().optional(),
      paymentMethod: z.nativeEnum(PaymentMethod).optional(),
      referenceNumber: z.string().optional(),
      notes: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json(parsed.error.flatten());
    if (parsed.data.amountIn <= 0 && parsed.data.amountOut <= 0) {
      return res.status(400).json({ message: "Amount in or amount out is required" });
    }
    if (parsed.data.amountIn > 0 && parsed.data.amountOut > 0) {
      return res.status(400).json({ message: "Use either amount in or amount out per voucher row" });
    }
    const created = await prisma.dailyVoucherEntry.create({
      data: {
        voucherNumber: nextDocNumber("DLY"),
        dayBookId: dayBook.id,
        section: parsed.data.section,
        entryType: parsed.data.entryType,
        account: normalizeDailyBalanceAccountName(parsed.data.account),
        counterparty: parsed.data.counterparty ?? "",
        category: parsed.data.category ?? "",
        description: parsed.data.description,
        amountIn: parsed.data.amountIn,
        amountOut: parsed.data.amountOut,
        quantity: parsed.data.quantity,
        modelId: parsed.data.modelId || undefined,
        paymentMethod: parsed.data.paymentMethod,
        referenceNumber: parsed.data.referenceNumber ?? "",
        notes: parsed.data.notes ?? "",
      },
      include: { model: true },
    });
    const voucherResponse = {
      id: created.id,
      voucherNumber: created.voucherNumber,
      businessDate: toDateOnlyString(businessDate),
      section: created.section,
      entryType: created.entryType,
      account: normalizeDailyBalanceAccountName(created.account),
      counterparty: created.counterparty ?? "",
      category: created.category ?? "",
      description: created.description,
      amountIn: decimalToNumber(created.amountIn),
      amountOut: decimalToNumber(created.amountOut),
      quantity: created.quantity ?? null,
      model: created.model ? getDisplayModelName(created.model) : "",
      paymentMethod: created.paymentMethod ?? null,
      referenceNumber: created.referenceNumber ?? "",
      notes: created.notes ?? "",
      createdAt: created.createdAt,
    };
    await audit("DailyVoucherEntry", created.id, "CREATE", req.auth!.userId, undefined, voucherResponse);
    res.status(201).json(voucherResponse);
  } catch (error: any) {
    res.status(400).json({ message: error?.message ?? "Invalid business date" });
  }
});

app.get("/reports/daily", requireAuth, async (req, res) => {
  try {
    const report = await buildDailyReportPayload(req.query.date);
    if (req.query.format === "excel") {
      const wb = XLSX.utils.book_new();
      const summarySheet = XLSX.utils.json_to_sheet([
        { metric: "Business Date", value: report.businessDate },
        { metric: "Day Status", value: report.dayBook.status },
        { metric: "Motorcycle Sales", value: report.summary.motorcycleSales },
        { metric: "Motorcycle Costs", value: report.summary.motorcycleCosts },
        { metric: "Expenses", value: report.summary.expenses },
        { metric: "DVRS Charges", value: report.summary.dvrsCharges },
        { metric: "DVRS Cost", value: report.summary.dvrsCost },
        { metric: "Daily Profit", value: report.summary.dailyProfit },
      ]);
      XLSX.utils.book_append_sheet(wb, summarySheet, "Summary");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.vouchers), "Voucher Book");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.sales), "Sales");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.receivings), "Receivings");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.corporate ?? []), "Corporate");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.installments ?? []), "Installments");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.expenses), "Expenses");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.purchases), "Purchases");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.dvrs), "DVRS");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(report.sections.stock), "Stock");
      const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename=daily-report-${report.businessDate}.xlsx`);
      return res.send(buffer);
    }
    res.json(report);
  } catch (error: any) {
    res.status(400).json({ message: error?.message ?? "Failed to build daily report" });
  }
});

app.get("/reports/profit-loss", requireAuth, async (_req, res) => {
  const reportScopeError = enforceReportScope(_req.auth, "profit-loss");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const sales = await prisma.salesInvoice.findMany({ include: { items: { include: { model: true } } } });
  const rows = sales.map((s) => {
    const revenue = Number(s.subtotal) - Number(s.discount);
    const cost = (s.items[0] ? Number(s.items[0].model.costPrice) : 0) * (s.items[0]?.quantity ?? 1);
    const grossProfit = revenue - cost;
    return { invoice: s.invoiceNumber, revenue, cost, grossProfit, discount: Number(s.discount), netProfit: grossProfit };
  });
  res.json({ rows, summary: { revenue: rows.reduce((a, r) => a + r.revenue, 0), cost: rows.reduce((a, r) => a + r.cost, 0), netProfit: rows.reduce((a, r) => a + r.netProfit, 0) } });
});

app.get("/reports/installments", requireAuth, async (_req, res) => {
  const reportScopeError = enforceReportScope(_req.auth, "installments");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const apps = await prisma.installmentApplication.findMany({
    include: {
      customer: true,
      model: true,
      schedules: true,
      allocatedUnit: true,
      salesInvoice: true,
      payments: true,
      ledgerEntries: true,
    },
    orderBy: { createdAt: "desc" },
  });
  const rows = apps.map((application) => {
    const shaped = buildInstallmentApplicationResponseShape(application);
    return {
      application: shaped.applicationNumber,
      customer: shaped.customer?.name ?? "",
      model: getDisplayModelName(shaped.model),
      status: shaped.status,
      overdue: shaped.overdueCount,
      outstanding: shaped.outstandingBalance,
      advance: shaped.advanceAmount,
      monthly: shaped.monthlyInstallmentAmount,
      allocatedUnit: shaped.allocatedUnit ? `${shaped.allocatedUnit.engineNumber} / ${shaped.allocatedUnit.chassisNumber}` : "-",
      deliveredAt: shaped.deliveredAt,
    };
  });
  res.json({ rows });
});

app.get("/reports/corporate-sales", requireAuth, async (_req, res) => {
  const reportScopeError = enforceReportScope(_req.auth, "corporate");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const rows = await prisma.corporateSale.findMany({ include: corporateSaleInclude, orderBy: { createdAt: "desc" } });
  const mapped = rows.map((row) => {
    const shaped = corporateSaleResponseShape(row);
    return {
      request: shaped.requestNumber,
      company: shaped.corporateAccount?.companyName ?? "",
      poNumber: shaped.poNumber,
      qty: shaped.totalQuantity,
      status: shaped.status,
      paymentMode: shaped.paymentMode,
      invoiceCount: Number(shaped.invoiceSummary?.invoiceCount ?? 0),
      outstanding: Number(shaped.invoiceSummary?.outstanding ?? 0),
      overdueAmount: Number(shaped.invoiceSummary?.overdueAmount ?? 0),
      delivered: Number(shaped.progress?.deliveredQty ?? 0),
    };
  });
  res.json({ rows: mapped });
});

app.get("/reports/corporate-credit", requireAuth, async (_req, res) => {
  const reportScopeError = enforceReportScope(_req.auth, "corporate");
  if (reportScopeError) {
    return res.status(403).json({ message: reportScopeError });
  }
  const [accounts, invoices] = await Promise.all([
    prisma.corporateAccount.findMany({
      include: { invoices: true },
      orderBy: { companyName: "asc" },
    }),
    prisma.corporateInvoice.findMany({
      include: corporateInvoiceInclude,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
    }),
  ]);

  const accountRows = accounts.map((account) => corporateAccountResponseShape(account));
  const invoiceRows = invoices.map((invoice) => corporateInvoiceResponseShape(invoice));
  const summary = {
    approvedAccounts: accountRows.filter((row) => row.approvedCreditEnabled).length,
    activeCreditAccounts: accountRows.filter((row) => Number(row.exposure?.outstanding ?? 0) > 0).length,
    totalApprovedLimit: accountRows.reduce((sum, row) => sum + Number(row.approvedCreditLimit ?? 0), 0),
    totalExposure: accountRows.reduce((sum, row) => sum + Number(row.exposure?.outstanding ?? 0), 0),
    totalOverdue: accountRows.reduce((sum, row) => sum + Number(row.exposure?.overdueAmount ?? 0), 0),
    totalDueNext7: accountRows.reduce((sum, row) => sum + Number(row.exposure?.dueNext7Amount ?? 0), 0),
    totalDueNext30: accountRows.reduce((sum, row) => sum + Number(row.exposure?.dueNext30Amount ?? 0), 0),
    highRiskAccounts: accountRows.filter((row) => ["HIGH", "CRITICAL"].includes(String(row.exposure?.riskLevel ?? ""))).length,
    criticalRiskAccounts: accountRows.filter((row) => String(row.exposure?.riskLevel ?? "") === "CRITICAL").length,
    issuedInvoices: invoiceRows.length,
    overdueInvoices: invoiceRows.filter((row) => row.status === "OVERDUE").length,
    aging: {
      current: accountRows.reduce((sum, row) => sum + Number(row.exposure?.bucketCurrent ?? 0), 0),
      bucket1To30: accountRows.reduce((sum, row) => sum + Number(row.exposure?.bucket1To30 ?? 0), 0),
      bucket31To60: accountRows.reduce((sum, row) => sum + Number(row.exposure?.bucket31To60 ?? 0), 0),
      bucket61Plus: accountRows.reduce((sum, row) => sum + Number(row.exposure?.bucket61Plus ?? 0), 0),
    },
  };

  res.json({
    summary,
    accounts: accountRows,
    invoices: invoiceRows,
  });
});

app.get("/reports/purchase-inventory", requireAuth, async (_req, res) => {
  if (["installments", "corporate", "sales manager"].includes(normalizedAuthRole(_req.auth))) {
    return res.status(403).json({ message: "You cannot access purchase inventory reports" });
  }
  const purchaseOrders = await prisma.purchaseOrder.findMany({ include: { items: true, deliveryOrders: { include: { receivingUnits: true } } } });
  const rows = purchaseOrders.map((po) => {
    const ordered = po.items.reduce((a, i) => a + i.quantity, 0);
    const received = po.deliveryOrders.reduce((a, d) => a + d.receivingUnits.length, 0);
    return { poNumber: po.poNumber, ordered, received, pending: ordered - received, status: po.status };
  });
  res.json({ rows });
});

app.get("/reports/dvrs", requireAuth, async (_req, res) => {
  if (normalizedAuthRole(_req.auth) === "installments" || normalizedAuthRole(_req.auth) === "corporate" || normalizedAuthRole(_req.auth) === "sales manager") {
    return res.status(403).json({ message: "You cannot access DVRS reports" });
  }
  const rows = await prisma.dVRSRecord.findMany({ include: { customer: true, movements: true, charges: true, vendorPayables: true }, orderBy: { createdAt: "desc" } });
  const mapped = [];
  for (const r of rows) {
    const summary = await dvrsPayableSummary(r.id);
    const recognizedProfit = r.assignedAt ? Number(r.totalCharges) - summary.totalCost : 0;
    mapped.push({
      dvrsNumber: r.dvrsNumber,
      customer: r.customer.name,
      type: r.type,
      status: r.status,
      model: r.model,
      engineNumber: r.engineNumber,
      chassisNumber: r.chassisNumber,
      assignedNumber: r.assignedNumber,
      assignedAt: r.assignedAt,
      totalCharges: Number(r.totalCharges),
      totalCost: summary.totalCost,
      profit: recognizedProfit,
      pendingMovements: r.movements.length === 0,
    });
  }
  res.json({ rows: mapped });
});

app.post("/reminders/run", requireAuth, requireRole(["Accounts", "Admin"]), async (_req, res) => {
  const sent = await processDueReminders("manual");
  res.json({ sentCount: sent.length, sent });
});

app.get("/print/:entity/:id", requireAuth, async (req, res) => {
  const { entity, id } = req.params;
  let title = "A5 Document";
  let docNo = id;
  const lines: Array<{ label: string; value: string }> = [];
  let docLabel = "VOUCHER #";
  let documentDate = pakDate(currentSystemEntryDate());
  let customerName = "";
  let fatherName = "";
  let relationType = "S/O";
  let contactNumber = "";
  let cnic = "";
  let description = "";
  let amountLabel = "";
  let amountValue = "";
  let createdByName = resolveCreatedByName(req);
  const formatMoney = (value: number) => new Intl.NumberFormat("en-PK").format(Number(value ?? 0));

  if (entity === "quotation") {
    const quotation = await prisma.quotation.findUnique({
      where: { id },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        corporateAccount: true,
      },
    });
    if (!quotation) return res.status(404).json({ message: "Quotation not found" });
    const printableItems = quotation.items.filter((item) => Number(item.quantity ?? 0) > 0);
    if (printableItems.length === 0) {
      return res.status(400).json({ message: "Quotation has no printable item with units greater than zero" });
    }
    const settings = await resolveTenantPrintSettings(prisma);
    const pdf = await generateTemplatePdf("quotation-a4", {
      quotationNumber: quotation.quotationNumber,
      referenceNumber: quotation.referenceNumber,
      date: pakDate(quotation.quotationDate),
      validityText: quotation.validUntil ? `OUR OFFER IS VALID TILL ${pakDate(quotation.validUntil)}.` : "",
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
      items: printableItems.map((item) => ({
        description: item.description ?? "",
        modelLabel: item.modelLabel,
        colorLabel: item.colorLabel ?? "",
        unitPrice: formatMoney(decimalToNumber(item.unitPrice)),
        salesTax: formatMoney(decimalToNumber(item.salesTax)),
        nevLevy: formatMoney(decimalToNumber(item.nevLevy)),
        totalPrice: formatMoney(decimalToNumber(item.totalPrice)),
        quantity: Number(item.quantity ?? 0),
        lineTotal: formatMoney(decimalToNumber(item.lineTotal)),
      })),
    }, settings);
    await prisma.printLog.create({
      data: { entityType: entity, entityId: id, printedById: req.auth!.userId },
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename=quotation-${quotation.quotationNumber}.pdf`);
    return res.send(pdf);
  }

  if (entity === "delivery-day") {
    const dayValue = id === "today" ? currentSystemEntryDate() : parseDateOnlyInput(id);
    if (!dayValue) return res.status(400).json({ message: "Invalid delivery date" });
    const start = normalizeDateStart(dayValue);
    const end = nextDate(start);
    const deliveryOrders = await prisma.deliveryOrder.findMany({
      where: { date: { gte: start, lt: end } },
      include: {
        purchaseOrder: true,
        receivingUnits: { include: { model: true } },
      },
      orderBy: [{ date: "asc" }, { doNumber: "asc" }],
    });
    const rows = deliveryOrders.flatMap((deliveryOrder) =>
      deliveryOrder.receivingUnits.map((unit) => ({
        doNumber: deliveryOrder.doNumber,
        poNumber: deliveryOrder.purchaseOrder.poNumber,
        model: getDisplayModelName(unit.model),
        color: unit.color,
        engineNumber: unit.engineNumber,
        chassisNumber: unit.chassisNumber,
      })),
    );
    if (rows.length === 0) {
      return res.status(404).json({ message: `No delivery received on ${pakDate(start)}` });
    }
    const grouped = new Map<string, number>();
    rows.forEach((row) => {
      grouped.set(row.model, (grouped.get(row.model) ?? 0) + 1);
    });
    const summaryRows = Array.from(grouped.entries())
      .map(([model, units]) => ({ model, units }))
      .sort((a, b) => a.model.localeCompare(b.model));
    const settings = await resolveTenantPrintSettings(prisma);
    const pdf = await generateTemplatePdf("delivery-day-a4", {
      dateLabel: pakDate(start),
      deliveryOrderCount: deliveryOrders.length,
      totalUnits: rows.length,
      rows,
      summaryRows,
    }, settings);
    await prisma.printLog.create({
      data: { entityType: entity, entityId: toDateOnlyString(start), printedById: req.auth!.userId },
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename=deliveries-${toDateOnlyString(start)}.pdf`);
    return res.send(pdf);
  }

  if (entity === "sale") {
    const sale = await prisma.salesInvoice.findUnique({
      where: { id },
      include: { customer: true, items: { include: { model: true, unit: true } } },
    });
    if (!sale) return res.status(404).json({ message: "Not found" });
    const firstItem = sale.items[0];
    const requestedFormat = String(req.query.format ?? "invoice").toLowerCase();
    const templateId = requestedFormat === "form-f" ? "form-f-letter" : requestedFormat === "reg-letter" ? "registration-letter-letter" : requestedFormat === "letter-invoice" ? "invoice-letter" : "sales-invoice-a5";
    const designerTemplateKey =
      requestedFormat === "form-f"
        ? "form-f-letter"
        : requestedFormat === "reg-letter"
          ? "registration-letter-letter"
          : requestedFormat === "letter-invoice"
            ? "invoice-letter"
            : "sale-invoice";
    const settings = await resolveTenantPrintSettings(prisma);
    const saleModel = firstItem?.model ?? null;
    const baseModelName = getBaseModelName(saleModel ?? {});
    const variantName = getVariantName(saleModel ?? {}) || (firstItem?.color ?? firstItem?.unit?.color ?? "");
    const colorName = firstItem?.color ?? firstItem?.unit?.color ?? getVariantName(saleModel ?? {});
    const exFactoryPrice = Number((saleModel as any)?.exFactoryPrice ?? 0);
    const salesTaxAmount = Number((saleModel as any)?.salesTax ?? 0);
    const unitTotalPrice = Number(firstItem?.unitPrice ?? sale.subtotal ?? 0);
    const taxRate = exFactoryPrice > 0 && salesTaxAmount > 0 ? Math.round((salesTaxAmount / exFactoryPrice) * 100) : 0;
    const nevLevy = Number((saleModel as any)?.nevLevy ?? 0);
    const fuelType = baseModelName.toUpperCase().includes("ICON") ? "ELECTRIC" : "PETROL";
    const saleCustomerRelation = parseStoredCustomerRelation(sale.customer.fatherName);
    const registrationInfo = saleRegistrationInfoShape(sale);
    const useRegistrationInfo = requestedFormat === "form-f" || requestedFormat === "reg-letter" || requestedFormat === "letter-invoice";
    if (useRegistrationInfo && !registrationInfo.isSaved) {
      return res.status(400).json({ message: "Registration info is not saved yet for this sale" });
    }
    const printDate = useRegistrationInfo ? pakDate(registrationInfo.registrationDate) : pakDate(sale.createdAt);
    const salePrintPayload = {
      invoiceNumber: sale.invoiceNumber,
      date: printDate,
      saleDate: sale.createdAt,
      createdBy: sale.createdBy ?? resolveCreatedByName(req),
      docLabel: "INVOICE #",
      customerName: useRegistrationInfo ? registrationInfo.customerName : sale.customer.name,
      fatherName: useRegistrationInfo ? registrationInfo.fatherName : saleCustomerRelation.relationName,
      relationType: useRegistrationInfo ? registrationInfo.relationType : saleCustomerRelation.relationType,
      contactNumber: useRegistrationInfo ? registrationInfo.contactNumber : (sale.customer.contactNumber ?? ""),
      cnic: useRegistrationInfo ? registrationInfo.cnic : (sale.customer.cnic ?? ""),
      address: useRegistrationInfo ? (registrationInfo.postalAddress || registrationInfo.permanentAddress) : (sale.customer.permanentAddress ?? ""),
      permanentAddress: registrationInfo.permanentAddress,
      description: `${baseModelName}${variantName ? ` ${variantName}` : ""} SALE AGAINST ${sale.invoiceNumber}`,
      amountLabel: "INVOICE AMOUNT",
      amountValue: String(sale.subtotal),
      modelName: baseModelName,
      variantName,
      modelCode: saleModel?.modelCode ?? "",
      color: colorName,
      engineNumber: firstItem?.unit?.engineNumber ?? "",
      chassisNumber: firstItem?.unit?.chassisNumber ?? "",
      year: String(sale.createdAt.getFullYear()),
      engineCapacity: String((saleModel as any)?.horsePower ?? 72),
      fuelType,
      ownershipType: "PRIVATE",
      seatingCapacity: "02",
      exFactoryPrice: String(Math.round(exFactoryPrice || 0)),
      salesTaxAmount: String(Math.round(salesTaxAmount || 0)),
      nevLevy: String(Math.round(nevLevy || 0)),
      unitTotalPrice: String(Math.round(unitTotalPrice || 0)),
      taxRate: taxRate ? String(taxRate) : "",
      refBy: "PASHA TRD (ATIF SB)",
      receivedBy: registrationInfo.receivedBy || "NAEEM REF. ATIF SB",
      remarks: registrationInfo.remarks,
      registrationDate: registrationInfo.registrationDate,
      subtotal: String(sale.subtotal),
      paidAmount: String(sale.paidAmount),
      remainingAmount: String(sale.remainingAmount),
      lines: [
        { label: "MODEL", value: baseModelName },
        { label: "VARIANT", value: variantName || "-" },
        { label: "COLOR", value: colorName || "-" },
        { label: "ENGINE NUMBER", value: firstItem?.unit?.engineNumber ?? "-" },
        { label: "CHASSIS NUMBER", value: firstItem?.unit?.chassisNumber ?? "-" },
        { label: "NEV LEVY", value: String(Math.round(nevLevy || 0)) },
        { label: "SUBTOTAL", value: String(sale.subtotal) },
        { label: "PAID", value: String(sale.paidAmount) },
        { label: "REMAINING", value: String(sale.remainingAmount) },
        { label: "REGISTRATION DATE", value: registrationInfo.registrationDate },
        { label: "REGISTRATION NAME", value: registrationInfo.customerName || "-" },
        { label: "REGISTRATION CONTACT", value: registrationInfo.contactNumber || "-" },
      ],
    };
    const pack =
      requestedFormat === "invoice"
        ? await buildReceiptVoucherPdf(salePrintPayload, settings, await resolveReceiptVoucherTemplateRecord(prisma, "sale-invoice"))
        : await buildReceiptVoucherPdf(salePrintPayload, settings, await resolveReceiptVoucherTemplateRecord(prisma, designerTemplateKey));
    await prisma.salesInvoice.update({ where: { id }, data: { status: "LOCKED" } });
    await prisma.printLog.create({
      data: { entityType: entity, entityId: id, printedById: req.auth!.userId },
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline; filename=" + entity + "-" + templateId + "-" + id + ".pdf");
    return res.send(pack);
  }

  if (entity === "booking") {
    const booking = await prisma.booking.findUnique({ where: { id }, include: { customer: true, items: { include: { model: true } } } });
    if (!booking) {
      return res.status(404).json({ message: "Not found" });
    }
    const firstItem = booking.items[0];
    const bookingModel = firstItem?.model ?? null;
    const settings = await resolveTenantPrintSettings(prisma);
    const baseModelName = getBaseModelName(bookingModel ?? {});
    const variantName = getVariantName(bookingModel ?? {}) || (firstItem?.color ?? "");
    const colorName = firstItem?.color ?? getVariantName(bookingModel ?? {});
    const bookingCustomerRelation = parseStoredCustomerRelation(booking.customer.fatherName);
    const expectedFrom = booking.expectedDeliveryFrom ? pakDate(booking.expectedDeliveryFrom) : "";
    const expectedTo = booking.expectedDeliveryTo ? pakDate(booking.expectedDeliveryTo) : booking.expectedDeliveryDate ? pakDate(booking.expectedDeliveryDate) : "";
    const pack = await buildReceiptVoucherPdf({
      bookingNumber: booking.bookingNumber,
      date: pakDate(booking.createdAt),
      createdBy: booking.createdBy ?? resolveCreatedByName(req),
      docLabel: "BOOKING #",
      customerName: booking.customer.name,
      fatherName: bookingCustomerRelation.relationName,
      relationType: bookingCustomerRelation.relationType,
      contactNumber: booking.customer.contactNumber ?? "",
      cnic: booking.customer.cnic ?? "",
      description: `BOOKING ADVANCE FOR ${baseModelName}${variantName ? ` ${variantName}` : ""}`,
      amountLabel: "ADVANCE",
      amountValue: String(booking.advanceAmount),
      modelName: baseModelName,
      variantName,
      color: colorName,
      totalAmount: String(booking.totalAmount),
      advanceAmount: String(booking.advanceAmount),
      remainingAmount: String(booking.remainingAmount),
      lines: [
        { label: "MODEL", value: baseModelName },
        { label: "VARIANT", value: variantName || "-" },
        { label: "COLOR", value: colorName || "-" },
        { label: "TOTAL", value: String(booking.totalAmount) },
        { label: "ADVANCE", value: String(booking.advanceAmount) },
        { label: "REMAINING", value: String(booking.remainingAmount) },
        ...(expectedFrom ? [{ label: "EXPECTED FROM", value: expectedFrom }] : []),
        ...(expectedTo ? [{ label: "EXPECTED TO", value: expectedTo }] : []),
      ],
    }, settings, await resolveReceiptVoucherTemplateRecord(prisma, "booking-receipt"));
    await prisma.booking.update({ where: { id }, data: { status: "LOCKED" } });
    await prisma.printLog.create({
      data: {
        entityType: entity,
        entityId: id,
        printedById: req.auth!.userId,
      },
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename=${entity}-${id}.pdf`);
    return res.send(pack);
  } else if (entity === "payment") {
    const payment = await prisma.payment.findUnique({
      where: { id },
      include: { customer: true, salesInvoice: true, booking: true, dvrsRecord: true, installmentApplication: true, installmentSchedule: true },
    });
    if (!payment) {
      return res.status(404).json({ message: "Not found" });
    }
    title = "Payment Receipt";
    docNo = payment.transactionId;
    docLabel = "RECEIPT #";
    documentDate = pakDate(payment.date);
    customerName = payment.customer.name;
    ({ relationType, relationName: fatherName } = parseStoredCustomerRelation(payment.customer.fatherName));
    contactNumber = payment.customer.contactNumber ?? "";
    cnic = payment.customer.cnic ?? "";
    amountLabel = "AMOUNT";
    amountValue = String(payment.amount);
    createdByName = payment.createdBy ?? resolveCreatedByName(req);
    description =
      normalizeUpperText(payment.notes) ||
      (payment.installmentScheduleId
        ? `INSTALLMENT RECEIPT AGAINST ${payment.installmentApplication?.applicationNumber ?? payment.installmentScheduleId}`
        : payment.installmentApplicationId
          ? `INSTALLMENT ADVANCE / FORM FEE AGAINST ${payment.installmentApplication?.applicationNumber ?? payment.installmentApplicationId}`
          : payment.salesInvoiceId
            ? `SALE PAYMENT AGAINST ${payment.salesInvoice?.invoiceNumber ?? payment.salesInvoiceId}`
            : payment.bookingId
              ? `BOOKING RECEIPT AGAINST ${payment.booking?.bookingNumber ?? payment.bookingId}`
              : payment.dvrsRecordId
                ? `DVRS RECEIPT AGAINST ${payment.dvrsRecord?.dvrsNumber ?? payment.dvrsRecordId}`
                : "PAYMENT RECEIPT");
    lines.push(
      { label: "CUSTOMER", value: payment.customer.name },
      { label: "Amount", value: String(payment.amount) },
      { label: "METHOD", value: payment.method },
      { label: "DATE", value: pakDate(payment.date) },
      { label: "REFERENCE #", value: payment.referenceNumber ?? "-" },
      { label: "BANK", value: payment.bankName ?? "-" },
    );
  } else if (entity === "delivery-order") {
    const d = await prisma.deliveryOrder.findUnique({ where: { id }, include: { purchaseOrder: true, receivingUnits: { include: { model: true } } } });
    if (!d) return res.status(404).json({ message: "Not found" });
    title = "Receiving Note";
    docNo = d.doNumber;
    docLabel = "DO #";
    documentDate = pakDate(d.date);
    description = `DELIVERY RECEIVING AGAINST PURCHASE ORDER ${d.purchaseOrder.poNumber}`;
    amountLabel = "RECEIVED UNITS";
    amountValue = String(d.receivingUnits.length);
    createdByName = d.createdBy ?? d.purchaseOrder.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "PO Number", value: d.purchaseOrder.poNumber },
      { label: "Received Units", value: String(d.receivingUnits.length) },
      { label: "Models", value: summarizeModelItems(d.receivingUnits.map((unit: any) => ({ model: unit.model, quantity: 1 }))) || "N/A" },
      { label: "Date", value: pakDate(d.date) },
    );
    await prisma.deliveryOrder.update({ where: { id }, data: { locked: true } });
  } else if (entity === "purchase-order") {
    const po = await prisma.purchaseOrder.findUnique({ where: { id }, include: { items: { include: { model: true } } } });
    if (!po) return res.status(404).json({ message: "Not found" });
    title = "Stock Inward Register";
    docNo = po.poNumber;
    docLabel = "PO #";
    documentDate = pakDate(po.date);
    description = "PURCHASE ORDER / STOCK INWARD REGISTER";
    amountLabel = "TOTAL AMOUNT";
    amountValue = String(po.totalAmount);
    createdByName = po.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Total Models", value: String(po.items.length) },
      { label: "Models", value: summarizeModelItems(po.items) || "N/A" },
      { label: "Total Amount", value: String(po.totalAmount) },
      { label: "Status", value: po.status },
    );
    await prisma.purchaseOrder.update({ where: { id }, data: { locked: true } });
  } else if (entity === "dvrs") {
    const dvrs = await prisma.dVRSRecord.findUnique({ where: { id }, include: { customer: true } });
    if (!dvrs) return res.status(404).json({ message: "Not found" });
    title = "DVRS Receipt";
    docNo = dvrs.dvrsNumber;
    docLabel = "DVRS #";
    documentDate = pakDate(dvrs.createdAt);
    customerName = dvrs.customer.name;
    ({ relationType, relationName: fatherName } = parseStoredCustomerRelation(dvrs.customer.fatherName));
    contactNumber = dvrs.customer.contactNumber ?? "";
    cnic = dvrs.customer.cnic ?? "";
    description = `DVRS ${dvrs.type} CASE FOR ${dvrs.model}`;
    amountLabel = "CHARGES";
    amountValue = String(dvrs.totalCharges);
    createdByName = dvrs.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Customer", value: dvrs.customer.name },
      { label: "Model", value: dvrs.model },
      { label: "Engine", value: dvrs.engineNumber ?? "" },
      { label: "Chassis", value: dvrs.chassisNumber ?? "" },
      { label: "Type", value: dvrs.type },
      { label: "Assigned Number", value: dvrs.assignedNumber ?? "" },
      { label: "Charges", value: String(dvrs.totalCharges) },
      { label: "Remaining", value: String(dvrs.remainingAmount) },
    );
    if (!dvrs.assignedNumber) {
      await prisma.dVRSRecord.update({ where: { id }, data: { status: "LOCKED" } });
    }
  } else if (entity === "installment-agreement" || entity === "installment-checklist" || entity === "installment-settlement") {
    const appData = await prisma.installmentApplication.findUnique({
      where: { id },
      include: {
        customer: true,
        plan: true,
        model: true,
        schedules: { orderBy: { installmentNo: "asc" } },
        payments: true,
        allocatedUnit: true,
        salesInvoice: true,
        ledgerEntries: { orderBy: { entryDate: "asc" } },
      },
    });
    if (!appData) return res.status(404).json({ message: "Not found" });
    const shaped = buildInstallmentApplicationResponseShape(appData);
    title = entity === "installment-agreement" ? "Installment Agreement" : entity === "installment-checklist" ? "Verification Checklist" : "Settlement Letter";
    docNo = shaped.applicationNumber;
    docLabel = "APPLICATION #";
    documentDate = pakDate(appData.createdAt);
    customerName = shaped.customer.name;
    ({ relationType, relationName: fatherName } = parseStoredCustomerRelation(shaped.customer.fatherName));
    contactNumber = shaped.customer.contactNumber ?? "";
    cnic = shaped.customer.cnic ?? "";
    description = `${title.toUpperCase()} FOR ${getDisplayModelName(shaped.model)}`;
    amountLabel = entity === "installment-settlement" ? "OUTSTANDING" : "BALANCE";
    amountValue = String(entity === "installment-settlement" ? shaped.outstandingBalance : shaped.balanceAmount);
    createdByName = appData.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Customer", value: shaped.customer.name },
      { label: "Model", value: getDisplayModelName(shaped.model) },
      { label: "Plan", value: `${shaped.plan.planName ?? `${shaped.plan.tenureMonths} MONTHS`} / PKR ${shaped.monthlyInstallmentAmount}` },
      { label: "Status", value: shaped.status },
      { label: "Cash Price", value: String(shaped.cashPrice) },
      { label: "Advance Received", value: String(shaped.advanceAmount) },
      { label: "Form Fee", value: String(shaped.formFeeAmount) },
      { label: "Interest", value: String(shaped.interestAmount) },
      { label: "Balance Amount", value: String(shaped.balanceAmount) },
      { label: "Outstanding Balance", value: String(shaped.outstandingBalance) },
      { label: "Installments", value: `${shaped.tenureMonths} x PKR ${shaped.monthlyInstallmentAmount}` },
      { label: "Allocated Unit", value: shaped.allocatedUnit ? `${shaped.allocatedUnit.engineNumber} / ${shaped.allocatedUnit.chassisNumber}` : "-" },
      { label: "Delivered At", value: shaped.deliveredAt ? pakDate(shaped.deliveredAt) : "-" },
    );
  } else if (entity === "secondhand-purchase") {
    const shp = await prisma.secondHandPurchase.findUnique({ where: { id }, include: { seller: true, vehicle: true } });
    if (!shp) return res.status(404).json({ message: "Not found" });
    title = "Second Hand Purchase Receipt";
    docNo = shp.receiptNumber;
    docLabel = "RECEIPT #";
    documentDate = pakDate(shp.createdAt);
    customerName = shp.seller.name;
    ({ relationType, relationName: fatherName } = parseStoredCustomerRelation(shp.seller.fatherName));
    contactNumber = shp.seller.contactNumber ?? "";
    cnic = shp.seller.cnic ?? "";
    description = `SECOND HAND PURCHASE OF ${shp.vehicle.model} ${shp.vehicle.color}`;
    amountLabel = "PURCHASE PRICE";
    amountValue = String(shp.purchasePrice);
    createdByName = shp.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Seller", value: shp.seller.name },
      { label: "Engine", value: shp.vehicle.engineNumber },
      { label: "Purchase Price", value: String(shp.purchasePrice) },
      { label: "Total Cost", value: String(shp.totalCost) },
    );
  } else if (entity === "secondhand-sale") {
    const shs = await prisma.secondHandSale.findUnique({ where: { id }, include: { customer: true, vehicle: true } });
    if (!shs) return res.status(404).json({ message: "Not found" });
    title = "Second Hand Sale Invoice";
    docNo = shs.invoiceNumber;
    docLabel = "INVOICE #";
    documentDate = pakDate(shs.createdAt);
    customerName = shs.customer.name;
    ({ relationType, relationName: fatherName } = parseStoredCustomerRelation(shs.customer.fatherName));
    contactNumber = shs.customer.contactNumber ?? "";
    cnic = shs.customer.cnic ?? "";
    description = `SECOND HAND SALE OF ${shs.vehicle.model} ${shs.vehicle.color}`;
    amountLabel = "SALE AMOUNT";
    amountValue = String(shs.saleAmount);
    createdByName = shs.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Customer", value: shs.customer.name },
      { label: "Engine", value: shs.vehicle.engineNumber },
      { label: "Sale Amount", value: String(shs.saleAmount) },
      { label: "Remaining", value: String(shs.remainingAmount) },
    );
  } else if (entity === "corporate-invoice") {
    const invoice = await prisma.corporateInvoice.findUnique({
      where: { id },
      include: {
        corporateAccount: true,
        corporateSale: true,
        units: { include: { model: true } },
      },
    });
    if (!invoice) return res.status(404).json({ message: "Not found" });
    title = "Corporate Invoice";
    docNo = invoice.invoiceNumber;
    docLabel = "INVOICE #";
    documentDate = pakDate(invoice.invoiceDate);
    customerName = invoice.corporateAccount.companyName;
    contactNumber = invoice.corporateAccount.phone ?? "";
    cnic = invoice.corporateAccount.cnicOrNtn ?? "";
    description = `CORPORATE INVOICE AGAINST ${invoice.corporateSale.poNumber}`;
    amountLabel = "NET AMOUNT";
    amountValue = String(invoice.netAmount);
    createdByName = invoice.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Company", value: invoice.corporateAccount.companyName },
      { label: "Request #", value: invoice.corporateSale.requestNumber },
      { label: "PO Number", value: invoice.corporateSale.poNumber },
      { label: "Units", value: String(invoice.units.length) },
      { label: "Models", value: invoice.units.length > 0 ? invoice.units.map((unit) => getDisplayModelName(unit.model)).join(", ") : "-" },
      { label: "Credit Days", value: String(invoice.creditDays) },
      { label: "Due Date", value: pakDate(invoice.dueDate) },
      { label: "Outstanding", value: String(invoice.outstandingAmount) },
      { label: "Status", value: invoice.status },
    );
  } else if (entity === "corporate-sale") {
    const corp = await prisma.corporateSale.findUnique({ where: { id }, include: corporateSaleInclude });
    if (!corp) return res.status(404).json({ message: "Not found" });
    const shaped = corporateSaleResponseShape(corp);
    title = "Corporate Delivery Note";
    docNo = shaped.requestNumber;
    docLabel = "REQUEST #";
    documentDate = pakDate(shaped.createdAt);
    customerName = shaped.corporateAccount?.companyName ?? "";
    contactNumber = shaped.corporateAccount?.phone ?? "";
    cnic = shaped.corporateAccount?.cnicOrNtn ?? "";
    description = "CORPORATE ORDER SUMMARY";
    createdByName = shaped.createdBy ?? resolveCreatedByName(req);
    lines.push(
      { label: "Company", value: shaped.corporateAccount?.companyName ?? "" },
      { label: "PO Number", value: shaped.poNumber },
      { label: "Models", value: summarizeModelItems(shaped.items) || "N/A" },
      { label: "Settlement", value: shaped.paymentMode === "APPROVED_CREDIT" ? `APPROVED CREDIT (${shaped.approvedCreditDays ?? 30} DAYS)` : (shaped.instrument?.instrumentType ?? "N/A") },
      { label: "Credit Source", value: shaped.creditSourceLabel || "-" },
      { label: "Outstanding", value: String(Number(shaped.invoiceSummary?.outstanding ?? 0)) },
      { label: "Status", value: shaped.status },
    );
  }

  const settings = await resolveTenantPrintSettings(prisma);
  const voucherTemplateKey = receiptVoucherTemplateKeyForEntity(entity);
  const voucherTemplate = voucherTemplateKey ? await resolveReceiptVoucherTemplateRecord(prisma, voucherTemplateKey) : undefined;
  const buffer = await buildReceiptVoucherPdf({
    title,
    docNo,
    docLabel,
    date: documentDate,
    customerName,
    fatherName,
    relationType,
    contactNumber,
    cnic,
    description,
    amountLabel,
    amountValue,
    createdBy: createdByName,
    lines,
  }, settings, voucherTemplate);
  await prisma.printLog.create({
    data: {
      entityType: entity,
      entityId: id,
      printedById: req.auth!.userId,
    },
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename=${entity}-${id}.pdf`);
  res.send(buffer);
});

app.post("/admin/unlock", requireAuth, requireRole(["Admin"]), async (req, res) => {
  const schema = z.object({ entityType: z.string(), entityId: z.string(), reason: z.string().min(5) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json(parsed.error.flatten());
  }

  if (parsed.data.entityType === "booking") {
    await prisma.booking.update({ where: { id: parsed.data.entityId }, data: { status: "ACTIVE" } });
  }
  if (parsed.data.entityType === "sale") {
    await prisma.salesInvoice.update({ where: { id: parsed.data.entityId }, data: { status: "ACTIVE" } });
  }
  if (parsed.data.entityType === "purchase-order") {
    await prisma.purchaseOrder.update({ where: { id: parsed.data.entityId }, data: { locked: false } });
  }
  if (parsed.data.entityType === "delivery-order") {
    await prisma.deliveryOrder.update({ where: { id: parsed.data.entityId }, data: { locked: false } });
  }
  if (parsed.data.entityType === "dvrs") {
    await prisma.dVRSRecord.update({ where: { id: parsed.data.entityId }, data: { status: "ACTIVE" } });
  }

  await prisma.printLog.create({
    data: {
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      printedById: req.auth!.userId,
      unlockReason: parsed.data.reason,
    },
  });

  await audit(parsed.data.entityType, parsed.data.entityId, "UNLOCK", req.auth!.userId, undefined, undefined, parsed.data.reason);
  res.json({ ok: true });
});

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const conflictMessage = uniqueConflictMessage(err);
  if (conflictMessage) {
    return res.status(409).json({ message: conflictMessage });
  }
  if (err instanceof Error && err.message.startsWith("PDF browser is not available.")) {
    console.error(err);
    return res.status(503).json({ message: err.message });
  }
  console.error(err);
  res.status(500).json({ message: "Internal server error" });
});

export default app;
