import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import dayjs from "dayjs";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

type PrintPayload = {
  title: string;
  docNo: string;
  lines: Array<{ label: string; value: string }>;
  createdBy?: string;
};

type ReceiptVoucherPayload = PrintPayload & {
  docLabel?: string;
  date?: string;
  printedAt?: string;
  customerName?: string;
  fatherName?: string;
  relationType?: string;
  contactNumber?: string;
  cnic?: string;
  description?: string;
  amountLabel?: string;
  amountValue?: string;
};

type ReceiptVoucherTemplatePageSize = PrintPageSize | "CUSTOM";

type PrintDesignerLogo = {
  id: string;
  label?: string;
  url: string;
  left: number;
  top: number;
  width: number;
  height: number;
  opacity?: number;
  fit?: "contain" | "cover" | "fill";
};

type PrintDesignerCustomField = {
  id: string;
  label: string;
  binding?: string;
  text?: string;
  left: number;
  top: number;
  width: number;
  height: number;
  fontSize: number;
  color: string;
  align: "left" | "center" | "right";
  bold: boolean;
  uppercase: boolean;
  letterSpacing: number;
  lineHeight: number;
  paddingX: number;
  paddingY: number;
  backgroundColor?: string;
  backgroundOpacity?: number;
  underline: boolean;
  underlineColor: string;
  underlineWidth: number;
  underlineOffset: number;
  visible: boolean;
};

function resolveDesignerLineBinding(binding: string, payload: any) {
  if (!binding.toLowerCase().startsWith("line:")) return null;
  const wanted = binding.slice(5).trim().toUpperCase();
  if (!wanted) return "";
  const line = (Array.isArray(payload?.lines) ? payload.lines : []).find(
    (entry: any) => String(entry?.label ?? "").trim().toUpperCase() === wanted,
  );
  return line ? String(line.value ?? "") : "";
}

type ReceiptVoucherTemplateConfig = {
  designerMode?: "standard" | "absolute";
  backgroundImageUrl?: string;
  backgroundMode?: "cover" | "contain" | "stretch";
  pageOrientation?: "portrait" | "landscape";
  elementGroups?: string[][];
  customFields?: PrintDesignerCustomField[];
  businessMask: {
    visible: boolean;
    top: number;
    right: number;
    width: number;
    height: number;
    color: string;
    opacity: number;
    radius: number;
  };
  businessBlock: {
    visible: boolean;
    top: number;
    right: number;
    width: number;
    align: "left" | "center" | "right";
    showName: boolean;
    showAddress: boolean;
    showPhone: boolean;
    showEmail: boolean;
    nameText?: string;
    addressText?: string;
    phoneText?: string;
    emailText?: string;
    nameColor: string;
    nameSize: number;
    lineSize: number;
  };
  logos: PrintDesignerLogo[];
  divider: {
    visible: boolean;
    left: number;
    right: number;
    top: number;
    color: string;
    width: number;
  };
  printedAt: {
    visible: boolean;
    top: number;
    right: number;
    fontSize: number;
    color: string;
  };
  titleBand: {
    visible: boolean;
    top: number;
    left: number;
    right: number;
    backgroundColor: string;
    textColor: string;
    fontSize: number;
    paddingY: number;
    radius: number;
  };
  content: {
    top: number;
    left: number;
    right: number;
    bottom: number;
    gap: number;
    topGap: number;
  };
  coreFields: {
    showName: boolean;
    nameFormat: "PLAIN" | "WITH_RELATION";
    showRelationType: boolean;
    showRelationName: boolean;
    showContact: boolean;
    showCnic: boolean;
    showDescription: boolean;
    labelWidth: number;
    labelSize: number;
    valueSize: number;
  };
  metaCard: {
    visible: boolean;
    width: number;
    showDocNo: boolean;
    showDate: boolean;
    showAmount: boolean;
    labelSize: number;
    valueSize: number;
    moneySize: number;
  };
  detailGrid: {
    visible: boolean;
    columns: number;
    labelSize: number;
    valueSize: number;
    cardMinHeight: number;
    cardPaddingX: number;
    cardPaddingY: number;
    fieldOverrides?: Record<string, {
      labelSize?: number;
      valueSize?: number;
      cardMinHeight?: number;
      cardPaddingX?: number;
      cardPaddingY?: number;
      spanFull?: boolean;
    }>;
    hiddenLabels: string[];
  };
  systemUser: {
    visible: boolean;
    fontSize: number;
    color: string;
  };
};

export type ReceiptVoucherTemplateRecord = {
  templateKey: string;
  name: string;
  entityTypes: string[];
  pageSize: ReceiptVoucherTemplatePageSize;
  canvasWidth?: number | null;
  canvasHeight?: number | null;
  active: boolean;
  config: ReceiptVoucherTemplateConfig;
};

const BUSINESS_NAME = process.env.PRINT_BUSINESS_NAME ?? "Ghaffar Honda Center";
const BUSINESS_ADDRESS = process.env.PRINT_BUSINESS_ADDRESS ?? "Kamahan Metro Station, 16KM. Ferozpur Road, Lahore.";
const REMOVED_BUSINESS_CONTACTS = new Set(["03028485229"]);
const BUSINESS_CONTACT = sanitizeBusinessContact(process.env.PRINT_BUSINESS_CONTACT ?? "0423-5824970, 0309-3330328");
const BUSINESS_EMAIL = process.env.PRINT_BUSINESS_EMAIL ?? "ghaffarhonda@gmail.com";
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_BUSINESS_LOGO_PATH = path.resolve(MODULE_DIR, "..", "assets", "logo-ghc-original.png");
const LOCAL_QUOTATION_LETTERHEAD_PATH = path.resolve(MODULE_DIR, "..", "assets", "ghaffar-letterhead-page1.png");
const LOCAL_FORM_F_REFERENCE_PATH = path.resolve(MODULE_DIR, "..", "assets", "form-f-reference.png");
const LOCAL_INVOICE_REFERENCE_PATH = path.resolve(MODULE_DIR, "..", "assets", "invoice-format-reference.png");
const LOCAL_REGISTRATION_REFERENCE_PATH = path.resolve(MODULE_DIR, "..", "assets", "registration-letter-reference.png");
const MONEY_HINT_PATTERN = /(amount|total|paid|remaining|charges|discount|price)/i;

function asPkr(value: string) {
  const numeric = Number(value.replace(/[,\\s]/g, ""));
  if (Number.isNaN(numeric)) return value;
  return `PKR ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 2 }).format(numeric)}`;
}

function formatLineValue(label: string, value: string) {
  if (!MONEY_HINT_PATTERN.test(label)) return value;
  return asPkr(value);
}

function sanitizeBusinessContact(value: string) {
  return String(value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .filter((entry) => !REMOVED_BUSINESS_CONTACTS.has(entry.replace(/\D/g, "")))
    .join(", ");
}

function normalizeRelationType(value: unknown) {
  const normalized = String(value ?? "").trim().toUpperCase();
  return normalized === "D/O" || normalized === "W/O" ? normalized : "S/O";
}

function buildRelationDisplay(name: unknown, relationType: unknown, relationName: unknown) {
  const normalizedName = String(name ?? "").trim();
  const normalizedRelationName = String(relationName ?? "").trim();
  if (!normalizedName) return "";
  if (!normalizedRelationName) return normalizedName;
  return `${normalizedName} ${normalizeRelationType(relationType)} ${normalizedRelationName}`;
}

function mimeTypeFromPath(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".svg") return "image/svg+xml";
  return "image/png";
}

function filePathToDataUrl(filePath: string) {
  const fileBuffer = fs.readFileSync(filePath);
  return `data:${mimeTypeFromPath(filePath)};base64,${fileBuffer.toString("base64")}`;
}

function resolveLocalAssetDataUrl(localPath: string) {
  return fs.existsSync(localPath) ? filePathToDataUrl(localPath) : "";
}

function resolveDefaultBusinessLogoUrl() {
  const configured = String(process.env.PRINT_LOGO_URL ?? "").trim();
  if (configured) return configured;
  const localLogo = resolveLocalAssetDataUrl(LOCAL_BUSINESS_LOGO_PATH);
  if (localLogo) return localLogo;
  return "https://ghaffarhonda.com/assets/images/logo-ghc-original.png";
}

const BUSINESS_LOGO_URL = resolveDefaultBusinessLogoUrl();

function resolveDefaultQuotationLetterheadUrl() {
  return resolveLocalAssetDataUrl(LOCAL_QUOTATION_LETTERHEAD_PATH);
}

const QUOTATION_LETTERHEAD_URL = resolveDefaultQuotationLetterheadUrl();
const FORM_F_REFERENCE_URL = resolveLocalAssetDataUrl(LOCAL_FORM_F_REFERENCE_PATH);
const INVOICE_REFERENCE_URL = resolveLocalAssetDataUrl(LOCAL_INVOICE_REFERENCE_PATH);
const REGISTRATION_REFERENCE_URL = resolveLocalAssetDataUrl(LOCAL_REGISTRATION_REFERENCE_PATH);

const DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG: ReceiptVoucherTemplateConfig = {
  designerMode: "standard",
  backgroundImageUrl: QUOTATION_LETTERHEAD_URL,
  backgroundMode: "stretch",
  pageOrientation: "portrait",
  elementGroups: [],
  customFields: [],
  businessMask: {
    visible: true,
    top: 68,
    right: 22,
    width: 304,
    height: 112,
    color: "#ffffff",
    opacity: 0.97,
    radius: 10,
  },
  businessBlock: {
    visible: true,
    top: 78,
    right: 40,
    width: 272,
    align: "right",
    showName: true,
    showAddress: true,
    showPhone: true,
    showEmail: true,
    nameText: "",
    addressText: "",
    phoneText: "",
    emailText: "",
    nameColor: "#c81d25",
    nameSize: 17,
    lineSize: 10.6,
  },
  logos: [],
  divider: {
    visible: true,
    left: 40,
    right: 40,
    top: 181,
    color: "#1f2937",
    width: 1,
  },
  printedAt: {
    visible: true,
    top: 192,
    right: 42,
    fontSize: 10.8,
    color: "#111827",
  },
  titleBand: {
    visible: true,
    top: 224,
    left: 40,
    right: 40,
    backgroundColor: "#d1d5db",
    textColor: "#111827",
    fontSize: 17.5,
    paddingY: 4,
    radius: 0,
  },
  content: {
    top: 286,
    left: 40,
    right: 40,
    bottom: 58,
    gap: 18,
    topGap: 22,
  },
  coreFields: {
    showName: true,
    nameFormat: "PLAIN",
    showRelationType: false,
    showRelationName: false,
    showContact: true,
    showCnic: true,
    showDescription: true,
    labelWidth: 92,
    labelSize: 12,
    valueSize: 13.2,
  },
  metaCard: {
    visible: true,
    width: 236,
    showDocNo: true,
    showDate: true,
    showAmount: true,
    labelSize: 11.2,
    valueSize: 13,
    moneySize: 15,
  },
  detailGrid: {
    visible: true,
    columns: 2,
    labelSize: 10.3,
    valueSize: 13,
    cardMinHeight: 58,
    cardPaddingX: 12,
    cardPaddingY: 10,
    fieldOverrides: {},
    hiddenLabels: [],
  },
  systemUser: {
    visible: true,
    fontSize: 11.2,
    color: "#111827",
  },
};

export const RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS: Array<{ templateKey: string; name: string; entityTypes: string[] }> = [
  { templateKey: "sale-invoice", name: "Sales Invoice", entityTypes: ["sale"] },
  { templateKey: "form-f-letter", name: "Form F", entityTypes: ["sale-form-f"] },
  { templateKey: "registration-letter-letter", name: "Registration Letter", entityTypes: ["sale-registration-letter"] },
  { templateKey: "invoice-letter", name: "Letter Invoice", entityTypes: ["sale-letter-invoice"] },
  { templateKey: "booking-receipt", name: "Booking Receipt", entityTypes: ["booking"] },
  { templateKey: "payment-receipt", name: "Payment Receipt", entityTypes: ["payment"] },
  { templateKey: "dvrs-receipt", name: "DVRS Receipt", entityTypes: ["dvrs"] },
  { templateKey: "installment-document", name: "Installment Documents", entityTypes: ["installment-agreement", "installment-checklist", "installment-settlement"] },
  { templateKey: "purchase-order", name: "Purchase Order / Stock Inward", entityTypes: ["purchase-order"] },
  { templateKey: "delivery-order", name: "Delivery Receiving Note", entityTypes: ["delivery-order"] },
  { templateKey: "secondhand-purchase", name: "Second Hand Purchase", entityTypes: ["secondhand-purchase"] },
  { templateKey: "secondhand-sale", name: "Second Hand Sale", entityTypes: ["secondhand-sale"] },
  { templateKey: "corporate-order", name: "Corporate Order Summary", entityTypes: ["corporate-sale"] },
  { templateKey: "stc-document", name: "STC Documents", entityTypes: ["stc-agreement", "stc-receipt"] },
];

export async function buildA5Pdf(payload: PrintPayload) {
  const printedAt = dayjs();
  const qrDataUrl = await QRCode.toDataURL(payload.docNo);
  const base64 = qrDataUrl.replace(/^data:image\/png;base64,/, "");
  const qrBuffer = Buffer.from(base64, "base64");

  const doc = new PDFDocument({ size: "A5", margin: 24 });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));

  const left = doc.page.margins.left;
  const top = doc.page.margins.top;
  const bodyWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  let cursorY = top;

  doc.save();
  doc.roundedRect(left, cursorY, bodyWidth, 76, 5).fill("#eef2f7");
  doc.restore();
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(14).text(BUSINESS_NAME, left + 10, cursorY + 10, { width: bodyWidth - 76 });
  doc.font("Helvetica").fontSize(8.5).text(BUSINESS_ADDRESS, left + 10, cursorY + 30, { width: bodyWidth - 76 });
  doc.font("Helvetica").fontSize(8.5).text(BUSINESS_CONTACT, left + 10, cursorY + 45, { width: bodyWidth - 76 });
  doc.image(qrBuffer, left + bodyWidth - 56, cursorY + 12, { width: 42 });
  cursorY += 88;

  doc.save();
  doc.roundedRect(left, cursorY, bodyWidth, 62, 5).strokeColor("#94a3b8").lineWidth(1).stroke();
  doc.restore();
  doc.fillColor("#111827").font("Helvetica-Bold").fontSize(12).text(payload.title.toUpperCase(), left + 10, cursorY + 8, { width: bodyWidth - 20, align: "center" });
  doc.font("Helvetica").fontSize(8.5).text(`Document No: ${payload.docNo}`, left + 10, cursorY + 28);
  doc.text(`Printed At: ${printedAt.format("DD-MM-YYYY hh:mm A")}`, left + bodyWidth / 2, cursorY + 28);
  doc.text(`Printed By: ${payload.createdBy ?? "System"}`, left + 10, cursorY + 42);
  cursorY += 74;

  const tableHeaderHeight = 20;
  const tableBottomReserve = 140;
  const rowNoWidth = 24;
  const labelWidth = 112;
  const valueWidth = bodyWidth - rowNoWidth - labelWidth;


  const drawTableHeader = () => {
    doc.save();
    doc.rect(left, cursorY, bodyWidth, tableHeaderHeight).fill("#1f2937");
    doc.restore();
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8.5);
    doc.text("#", left + 6, cursorY + 6, { width: rowNoWidth - 8, align: "left" });
    doc.text("Field", left + rowNoWidth + 4, cursorY + 6, { width: labelWidth - 8 });
    doc.text("Value", left + rowNoWidth + labelWidth + 4, cursorY + 6, { width: valueWidth - 8 });
    cursorY += tableHeaderHeight;
  };

  drawTableHeader();
  payload.lines.forEach((line, index) => {
    const value = formatLineValue(line.label, String(line.value ?? ""));
    const labelHeight = doc.heightOfString(line.label, { width: labelWidth - 8, align: "left" });
    const valueHeight = doc.heightOfString(value, { width: valueWidth - 8, align: "left" });
    const rowHeight = Math.max(20, labelHeight + 8, valueHeight + 8);

    if (cursorY + rowHeight > doc.page.height - doc.page.margins.bottom - tableBottomReserve) {
      doc.addPage();
      cursorY = doc.page.margins.top;
      drawTableHeader();
    }

    doc.save();
    doc.rect(left, cursorY, bodyWidth, rowHeight).fill(index % 2 === 0 ? "#f8fafc" : "#eef2f7");
    doc.restore();
    doc.rect(left, cursorY, bodyWidth, rowHeight).strokeColor("#cbd5e1").lineWidth(0.6).stroke();
    doc.font("Helvetica").fillColor("#111827").fontSize(9).text(String(index + 1), left + 6, cursorY + 5, { width: rowNoWidth - 10 });
    doc.text(line.label, left + rowNoWidth + 4, cursorY + 5, { width: labelWidth - 8 });
    doc.text(value, left + rowNoWidth + labelWidth + 4, cursorY + 5, { width: valueWidth - 8 });

    cursorY += rowHeight;
  });

  if (cursorY + 120 > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    cursorY = doc.page.margins.top;
  }

  cursorY += 10;
  doc.save();
  doc.roundedRect(left, cursorY, bodyWidth, 44, 5).strokeColor("#94a3b8").lineWidth(1).stroke();
  doc.restore();
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#111827").text("Review Checklist", left + 8, cursorY + 7);
  doc.font("Helvetica").fontSize(8).text("[ ] Amounts and balances verified  [ ] Customer details verified  [ ] Stock/unit details verified", left + 8, cursorY + 20, { width: bodyWidth - 16 });
  cursorY += 58;

  const signWidth = (bodyWidth - 12) / 2;
  doc.rect(left, cursorY, signWidth, 48).strokeColor("#334155").lineWidth(1).stroke();
  doc.rect(left + signWidth + 12, cursorY, signWidth, 48).strokeColor("#334155").lineWidth(1).stroke();
  doc.font("Helvetica").fontSize(8).fillColor("#111827").text("Customer Signature", left + 8, cursorY + 34);
  doc.text("Authorized Signature", left + signWidth + 20, cursorY + 34);

  doc.end();

  return await new Promise<Buffer>((resolve) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
  });
}



export async function buildMotorcycleSaleFormsPdf(payload: any, format: "invoice" | "form-f" | "reg-letter" | "pack" = "pack") {
  const doc = new PDFDocument({ size: "A4", margin: 28 });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const safe = (v: unknown) => String(v ?? "").trim();
  const variant = safe(payload?.variantName) || safe(payload?.color);
  const saleDate = dayjs(payload?.saleDate ?? new Date());
  const year = safe(payload?.year) || saleDate.format("YYYY");
  const draw = (title: string, rows: Array<[string, string]>) => {
    doc.font("Helvetica-Bold").fontSize(16).text(title, left, 32, { width, align: "center" });
    doc.moveTo(left, 56).lineTo(left + width, 56).stroke();
    let y = 74;
    rows.forEach((r) => {
      doc.font("Helvetica").fontSize(10).text(r[0] + ":", left, y, { width: 220 });
      doc.font("Helvetica-Bold").fontSize(10).text(r[1], left + 224, y, { width: width - 224 });
      y += 20;
    });
  };
  const invoiceRows: Array<[string, string]> = [["Customer Name", safe(payload?.customerName)], ["Father/Husband Name", safe(payload?.fatherName)], ["Phone No", safe(payload?.contactNumber)], ["CNIC No", safe(payload?.cnic)], ["Address", safe(payload?.address)], ["Date", saleDate.format("DD-MMM-YY")], ["Year", year], ["Model", safe(payload?.modelName)], ["Variant", variant], ["Engine Number", safe(payload?.engineNumber)], ["Chassis Number", safe(payload?.chassisNumber)], ["Color", safe(payload?.color)], ["Ref. by", safe(payload?.refBy) || "PASHA TRD (ATIF SB)"], ["Received By", safe(payload?.receivedBy) || "NAEEM REF. ATIF SB"]];
  const formFRows: Array<[string, string]> = [["1. Full Name (Block Letters)", safe(payload?.customerName)], ["2. Father/Husband Name", safe(payload?.fatherName)], ["3. Postal Address", safe(payload?.address)], ["Permanent Address", safe(payload?.address)], ["4. Phone No", safe(payload?.contactNumber)], ["6. CNIC", safe(payload?.cnic)], ["7. Maker Name", "HONDA"], ["8. Make", safe(payload?.modelCode) || safe(payload?.modelName)], ["9. Year of Manufacture", year], ["10. Colour", safe(payload?.color)], ["11. Chassis Number", safe(payload?.chassisNumber)], ["12. Engine Number", safe(payload?.engineNumber)], ["13. Engine Capacity", safe(payload?.engineCapacity) || "72"], ["14. Type of Fuel", "Petrol"]];
  const regLetterRows: Array<[string, string]> = [["Invoice Number", safe(payload?.invoiceNumber)], ["Engine Number", safe(payload?.engineNumber)], ["Chassis Number", safe(payload?.chassisNumber)], ["Delivery Date", saleDate.format("DD-MMM-YY")], ["Customer", safe(payload?.customerName)], ["Father Name", safe(payload?.fatherName)], ["Phone / CNIC", `${safe(payload?.contactNumber)}  ${safe(payload?.cnic)}`.trim()], ["Address", safe(payload?.address)], ["Model / Year / Color", `${safe(payload?.modelName)} ${year} ${safe(payload?.color)}`.trim()]];
  if (format === "invoice") {
    draw("INVOICE RECEIPT", invoiceRows);
  } else if (format === "form-f") {
    draw("FORM F", formFRows);
  } else if (format === "reg-letter") {
    draw("REGISTRATION LETTER", regLetterRows);
  } else {
    draw("INVOICE RECEIPT", invoiceRows);
    doc.addPage({ size: "A4", margin: 28 });
    draw("FORM F", formFRows);
    doc.addPage({ size: "A4", margin: 28 });
    draw("REGISTRATION LETTER", regLetterRows);
  }
  doc.end();
  return await new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
}

type PrintPageSize = "A5" | "A4" | "Letter";
type PrintTemplateId =
  | "receipt-voucher-a4"
  | "booking-receipt-a5"
  | "sales-invoice-a5"
  | "registration-letter-letter"
  | "form-f-letter"
  | "invoice-letter"
  | "quotation-a4"
  | "delivery-day-a4";

type TenantPrintSettings = {
  businessName: string;
  address: string;
  phone: string;
  businessEmail?: string;
  invoiceFooter: string;
  terms: string;
  logoUrl?: string;
};

type EngineTemplate = {
  id: PrintTemplateId;
  pageSize: PrintPageSize;
  canvasWidth: number;
  canvasHeight: number;
  render: (payload: any, settings: TenantPrintSettings) => string;
};

const A5_CANVAS = { width: 559.37, height: 793.71 };
const A4_CANVAS = { width: 794, height: 1123 };
const LETTER_CANVAS = { width: 816, height: 1056 };
const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);

function engineEsc(v: unknown) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizePrintAssetUrl(value?: string | null) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (/^data:/i.test(raw)) return raw;
  if (/^https?:/i.test(raw)) return raw;
  if (/^file:/i.test(raw)) {
    try {
      const parsed = new URL(raw);
      const decodedPath = fileURLToPath(parsed);
      return fs.existsSync(decodedPath) ? filePathToDataUrl(decodedPath) : "";
    } catch {
      return "";
    }
  }
  if (/^[A-Za-z]:\\/.test(raw)) {
    return fs.existsSync(raw) ? filePathToDataUrl(raw) : "";
  }
  if (path.isAbsolute(raw)) {
    return fs.existsSync(raw) ? filePathToDataUrl(raw) : "";
  }
  return raw;
}

function validReceiptVoucherPageSize(value: unknown): value is ReceiptVoucherTemplatePageSize {
  return value === "A4" || value === "A5" || value === "Letter" || value === "CUSTOM";
}

function clampNumber(value: unknown, fallback: number, min?: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  if (typeof min === "number" && numeric < min) return min;
  return numeric;
}

function normalizeHiddenLabels(values: unknown) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((value) => String(value ?? "").trim().toUpperCase())
        .filter(Boolean),
    ),
  );
}

function normalizeElementGroups(values: unknown) {
  return (Array.isArray(values) ? values : [])
    .map((group) => Array.from(new Set((Array.isArray(group) ? group : []).map((value) => String(value ?? "").trim()).filter(Boolean))))
    .filter((group) => group.length > 1);
}

function normalizeDetailFieldOverrides(values: unknown) {
  const source = values && typeof values === "object" ? (values as Record<string, any>) : {};
  const entries = Object.entries(source).map(([key, override]) => {
    const value = override && typeof override === "object" ? override : {};
    return [
      String(key).trim().toUpperCase(),
      {
        labelSize: clampNumber(value.labelSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.labelSize, 1),
        valueSize: clampNumber(value.valueSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.valueSize, 1),
        cardMinHeight: clampNumber(value.cardMinHeight, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardMinHeight, 24),
        cardPaddingX: clampNumber(value.cardPaddingX, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardPaddingX, 0),
        cardPaddingY: clampNumber(value.cardPaddingY, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardPaddingY, 0),
        spanFull: value.spanFull !== undefined ? Boolean(value.spanFull) : undefined,
      },
    ] as const;
  }).filter(([key]) => key);
  return Object.fromEntries(entries);
}

function normalizeReceiptVoucherLogos(values: unknown): PrintDesignerLogo[] {
  return (Array.isArray(values) ? values : [])
    .map((value, index) => {
      const source = value && typeof value === "object" ? (value as any) : {};
      const fit = source.fit === "cover" || source.fit === "fill" ? source.fit : "contain";
      const url = String(source.url ?? "").trim();
      if (!url) return null;
      return {
        id: String(source.id ?? `logo-${index + 1}`),
        label: String(source.label ?? "").trim() || undefined,
        url,
        left: clampNumber(source.left, 40, 0),
        top: clampNumber(source.top, 40, 0),
        width: clampNumber(source.width, 120, 1),
        height: clampNumber(source.height, 60, 1),
        opacity: clampNumber(source.opacity, 1, 0),
        fit,
      };
    })
    .filter(Boolean) as PrintDesignerLogo[];
}

function normalizeReceiptVoucherCustomFields(values: unknown): PrintDesignerCustomField[] {
  return (Array.isArray(values) ? values : [])
    .map((value, index) => {
      const source = value && typeof value === "object" ? (value as any) : {};
      const id = String(source.id ?? `field-${index + 1}`).trim();
      const label = String(source.label ?? id).trim();
      if (!id || !label) return null;
      return {
        id,
        label,
        binding: String(source.binding ?? "").trim() || undefined,
        text: String(source.text ?? "").trim(),
        left: clampNumber(source.left, 0, 0),
        top: clampNumber(source.top, 0, 0),
        width: clampNumber(source.width, 120, 1),
        height: clampNumber(source.height, 22, 1),
        fontSize: clampNumber(source.fontSize, 12, 1),
        color: String(source.color ?? "#111111"),
        align: source.align === "center" || source.align === "right" ? source.align : "left",
        bold: source.bold !== undefined ? Boolean(source.bold) : true,
        uppercase: source.uppercase !== undefined ? Boolean(source.uppercase) : true,
        letterSpacing: clampNumber(source.letterSpacing, 0),
        lineHeight: clampNumber(source.lineHeight, 1.12, 0.2),
        paddingX: clampNumber(source.paddingX, 0, 0),
        paddingY: clampNumber(source.paddingY, 0, 0),
        backgroundColor: String(source.backgroundColor ?? "").trim(),
        backgroundOpacity: clampNumber(source.backgroundOpacity, 0, 0),
        underline: source.underline !== undefined ? Boolean(source.underline) : false,
        underlineColor: String(source.underlineColor ?? "#111111"),
        underlineWidth: clampNumber(source.underlineWidth, 1, 0),
        underlineOffset: clampNumber(source.underlineOffset, 0, 0),
        visible: source.visible !== undefined ? Boolean(source.visible) : true,
      } satisfies PrintDesignerCustomField;
    })
    .filter(Boolean) as PrintDesignerCustomField[];
}

function normalizeReceiptVoucherTemplateConfig(input: unknown): ReceiptVoucherTemplateConfig {
  const source = input && typeof input === "object" ? (input as any) : {};
  const businessMask = source.businessMask && typeof source.businessMask === "object" ? source.businessMask : {};
  const businessBlock = source.businessBlock && typeof source.businessBlock === "object" ? source.businessBlock : {};
  const divider = source.divider && typeof source.divider === "object" ? source.divider : {};
  const printedAt = source.printedAt && typeof source.printedAt === "object" ? source.printedAt : {};
  const titleBand = source.titleBand && typeof source.titleBand === "object" ? source.titleBand : {};
  const content = source.content && typeof source.content === "object" ? source.content : {};
  const coreFields = source.coreFields && typeof source.coreFields === "object" ? source.coreFields : {};
  const metaCard = source.metaCard && typeof source.metaCard === "object" ? source.metaCard : {};
  const detailGrid = source.detailGrid && typeof source.detailGrid === "object" ? source.detailGrid : {};
  const systemUser = source.systemUser && typeof source.systemUser === "object" ? source.systemUser : {};

  return {
    designerMode: source.designerMode === "absolute" ? "absolute" : "standard",
    backgroundImageUrl: String(source.backgroundImageUrl ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.backgroundImageUrl ?? "").trim(),
    backgroundMode: source.backgroundMode === "contain" || source.backgroundMode === "cover" ? source.backgroundMode : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.backgroundMode,
    pageOrientation: source.pageOrientation === "landscape" ? "landscape" : "portrait",
    elementGroups: normalizeElementGroups(source.elementGroups),
    customFields: normalizeReceiptVoucherCustomFields(source.customFields ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.customFields),
    businessMask: {
      visible: businessMask.visible !== undefined ? Boolean(businessMask.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.visible,
      top: clampNumber(businessMask.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.top, 0),
      right: clampNumber(businessMask.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.right, 0),
      width: clampNumber(businessMask.width, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.width, 0),
      height: clampNumber(businessMask.height, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.height, 0),
      color: String(businessMask.color ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.color),
      opacity: clampNumber(businessMask.opacity, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.opacity, 0),
      radius: clampNumber(businessMask.radius, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask.radius, 0),
    },
    businessBlock: {
      visible: businessBlock.visible !== undefined ? Boolean(businessBlock.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.visible,
      top: clampNumber(businessBlock.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.top, 0),
      right: clampNumber(businessBlock.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.right, 0),
      width: clampNumber(businessBlock.width, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.width, 1),
      align: businessBlock.align === "left" || businessBlock.align === "center" ? businessBlock.align : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.align,
      showName: businessBlock.showName !== undefined ? Boolean(businessBlock.showName) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.showName,
      showAddress: businessBlock.showAddress !== undefined ? Boolean(businessBlock.showAddress) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.showAddress,
      showPhone: businessBlock.showPhone !== undefined ? Boolean(businessBlock.showPhone) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.showPhone,
      showEmail: businessBlock.showEmail !== undefined ? Boolean(businessBlock.showEmail) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.showEmail,
      nameText: String(businessBlock.nameText ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.nameText ?? "").trim(),
      addressText: String(businessBlock.addressText ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.addressText ?? "").trim(),
      phoneText: String(businessBlock.phoneText ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.phoneText ?? "").trim(),
      emailText: String(businessBlock.emailText ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.emailText ?? "").trim(),
      nameColor: String(businessBlock.nameColor ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.nameColor),
      nameSize: clampNumber(businessBlock.nameSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.nameSize, 1),
      lineSize: clampNumber(businessBlock.lineSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock.lineSize, 1),
    },
    logos: normalizeReceiptVoucherLogos(source.logos),
    divider: {
      visible: divider.visible !== undefined ? Boolean(divider.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.visible,
      left: clampNumber(divider.left, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.left, 0),
      right: clampNumber(divider.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.right, 0),
      top: clampNumber(divider.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.top, 0),
      color: String(divider.color ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.color),
      width: clampNumber(divider.width, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider.width, 0),
    },
    printedAt: {
      visible: printedAt.visible !== undefined ? Boolean(printedAt.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt.visible,
      top: clampNumber(printedAt.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt.top, 0),
      right: clampNumber(printedAt.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt.right, 0),
      fontSize: clampNumber(printedAt.fontSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt.fontSize, 1),
      color: String(printedAt.color ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt.color),
    },
    titleBand: {
      visible: titleBand.visible !== undefined ? Boolean(titleBand.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.visible,
      top: clampNumber(titleBand.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.top, 0),
      left: clampNumber(titleBand.left, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.left, 0),
      right: clampNumber(titleBand.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.right, 0),
      backgroundColor: String(titleBand.backgroundColor ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.backgroundColor),
      textColor: String(titleBand.textColor ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.textColor),
      fontSize: clampNumber(titleBand.fontSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.fontSize, 1),
      paddingY: clampNumber(titleBand.paddingY, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.paddingY, 0),
      radius: clampNumber(titleBand.radius, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand.radius, 0),
    },
    content: {
      top: clampNumber(content.top, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.top, 0),
      left: clampNumber(content.left, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.left, 0),
      right: clampNumber(content.right, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.right, 0),
      bottom: clampNumber(content.bottom, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.bottom, 0),
      gap: clampNumber(content.gap, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.gap, 0),
      topGap: clampNumber(content.topGap, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content.topGap, 0),
    },
    coreFields: {
      showName: coreFields.showName !== undefined ? Boolean(coreFields.showName) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showName,
      nameFormat: String(coreFields.nameFormat ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.nameFormat).toUpperCase() === "WITH_RELATION" ? "WITH_RELATION" : "PLAIN",
      showRelationType: coreFields.showRelationType !== undefined ? Boolean(coreFields.showRelationType) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showRelationType,
      showRelationName: coreFields.showRelationName !== undefined ? Boolean(coreFields.showRelationName) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showRelationName,
      showContact: coreFields.showContact !== undefined ? Boolean(coreFields.showContact) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showContact,
      showCnic: coreFields.showCnic !== undefined ? Boolean(coreFields.showCnic) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showCnic,
      showDescription: coreFields.showDescription !== undefined ? Boolean(coreFields.showDescription) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.showDescription,
      labelWidth: clampNumber(coreFields.labelWidth, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.labelWidth, 40),
      labelSize: clampNumber(coreFields.labelSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.labelSize, 1),
      valueSize: clampNumber(coreFields.valueSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields.valueSize, 1),
    },
    metaCard: {
      visible: metaCard.visible !== undefined ? Boolean(metaCard.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.visible,
      width: clampNumber(metaCard.width, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.width, 80),
      showDocNo: metaCard.showDocNo !== undefined ? Boolean(metaCard.showDocNo) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.showDocNo,
      showDate: metaCard.showDate !== undefined ? Boolean(metaCard.showDate) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.showDate,
      showAmount: metaCard.showAmount !== undefined ? Boolean(metaCard.showAmount) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.showAmount,
      labelSize: clampNumber(metaCard.labelSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.labelSize, 1),
      valueSize: clampNumber(metaCard.valueSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.valueSize, 1),
      moneySize: clampNumber(metaCard.moneySize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard.moneySize, 1),
    },
    detailGrid: {
      visible: detailGrid.visible !== undefined ? Boolean(detailGrid.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.visible,
      columns: Math.max(1, Math.min(3, Math.round(clampNumber(detailGrid.columns, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.columns, 1)))),
      labelSize: clampNumber(detailGrid.labelSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.labelSize, 1),
      valueSize: clampNumber(detailGrid.valueSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.valueSize, 1),
      cardMinHeight: clampNumber(detailGrid.cardMinHeight, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardMinHeight, 24),
      cardPaddingX: clampNumber(detailGrid.cardPaddingX, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardPaddingX, 0),
      cardPaddingY: clampNumber(detailGrid.cardPaddingY, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid.cardPaddingY, 0),
      fieldOverrides: normalizeDetailFieldOverrides(detailGrid.fieldOverrides),
      hiddenLabels: normalizeHiddenLabels(detailGrid.hiddenLabels),
    },
    systemUser: {
      visible: systemUser.visible !== undefined ? Boolean(systemUser.visible) : DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.systemUser.visible,
      fontSize: clampNumber(systemUser.fontSize, DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.systemUser.fontSize, 1),
      color: String(systemUser.color ?? DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.systemUser.color),
    },
  };
}

function resolveReceiptVoucherPageMetrics(pageSize: ReceiptVoucherTemplatePageSize, canvasWidth?: number | null, canvasHeight?: number | null, pageOrientation: "portrait" | "landscape" = "portrait") {
  const landscape = pageOrientation === "landscape";
  if (pageSize === "A5") {
    return {
      pageSize,
      canvasWidth: landscape ? A5_CANVAS.height : A5_CANVAS.width,
      canvasHeight: landscape ? A5_CANVAS.width : A5_CANVAS.height,
      pdfFormat: "A5" as const,
      cssPage: landscape ? "A5 landscape" : `${A5_CANVAS.width}px ${A5_CANVAS.height}px`,
      landscape,
    };
  }
  if (pageSize === "Letter") {
    return {
      pageSize,
      canvasWidth: landscape ? LETTER_CANVAS.height : LETTER_CANVAS.width,
      canvasHeight: landscape ? LETTER_CANVAS.width : LETTER_CANVAS.height,
      pdfFormat: "Letter" as const,
      cssPage: landscape ? "Letter landscape" : "Letter",
      landscape,
    };
  }
  if (pageSize === "CUSTOM") {
    const safeWidth = clampNumber(canvasWidth, A4_CANVAS.width, 300);
    const safeHeight = clampNumber(canvasHeight, A4_CANVAS.height, 300);
    const orientedWidth = landscape ? safeHeight : safeWidth;
    const orientedHeight = landscape ? safeWidth : safeHeight;
    return {
      pageSize,
      canvasWidth: orientedWidth,
      canvasHeight: orientedHeight,
      pdfFormat: "A4" as const,
      cssPage: `${orientedWidth}px ${orientedHeight}px`,
      landscape,
    };
  }
  return {
    pageSize: "A4" as const,
    canvasWidth: landscape ? A4_CANVAS.height : A4_CANVAS.width,
    canvasHeight: landscape ? A4_CANVAS.width : A4_CANVAS.height,
    pdfFormat: "A4" as const,
    cssPage: landscape ? "A4 landscape" : "A4",
    landscape,
  };
}

function buildReceiptVoucherTemplateRecord(definition: (typeof RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS)[number], overrides?: Partial<ReceiptVoucherTemplateRecord>): ReceiptVoucherTemplateRecord {
  const defaults = defaultDesignerTemplateOverrides(definition.templateKey);
  return {
    templateKey: definition.templateKey,
    name: String(overrides?.name ?? defaults?.name ?? definition.name),
    entityTypes: Array.isArray(overrides?.entityTypes) && overrides?.entityTypes.length > 0 ? overrides.entityTypes.map((value) => String(value)) : [...definition.entityTypes],
    pageSize: validReceiptVoucherPageSize(overrides?.pageSize) ? overrides!.pageSize : validReceiptVoucherPageSize(defaults?.pageSize) ? defaults!.pageSize : "A4",
    canvasWidth: overrides?.canvasWidth ?? defaults?.canvasWidth ?? null,
    canvasHeight: overrides?.canvasHeight ?? defaults?.canvasHeight ?? null,
    active: overrides?.active !== undefined ? Boolean(overrides.active) : defaults?.active !== undefined ? Boolean(defaults.active) : true,
    config: normalizeReceiptVoucherTemplateConfig({
      ...(defaults?.config ?? {}),
      ...(overrides?.config ?? {}),
    }),
  };
}

function defaultReceiptVoucherTemplateRecord(templateKey: string) {
  const definition = RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS.find((item) => item.templateKey === templateKey);
  if (!definition) return null;
  return buildReceiptVoucherTemplateRecord(definition);
}

function tag(name: string, attrs: string, body = "") {
  return `${LT}${name}${attrs ? " " + attrs : ""}${GT}${body}${LT}/${name}${GT}`;
}

function abs(left: number, top: number, text: string, size = 11, bold = false) {
  return tag("div", `class="abs" style="position:absolute;left:${left}px;top:${top}px;font-size:${size}px;font-weight:${bold ? 700 : 400};"`, engineEsc(text));
}

function line(left: number, top: number, width: number) {
  return tag("div", `class="abs" style="position:absolute;left:${left}px;top:${top}px;width:${width}px;border-top:1px solid #111;"`);
}

function frame(template: EngineTemplate, body: string) {
  const cssPage =
    template.pageSize === "A5"
      ? `${A5_CANVAS.width}px ${A5_CANVAS.height}px`
      : template.pageSize === "A4"
        ? "A4"
        : `${LETTER_CANVAS.width}px ${LETTER_CANVAS.height}px`;
  const css = `@page { size: ${cssPage}; margin: 0; } html, body { margin: 0; padding: 0; width: ${template.canvasWidth}px; height: ${template.canvasHeight}px; } .print-page { position: relative; width: ${template.canvasWidth}px; height: ${template.canvasHeight}px; font-family: Helvetica, Arial, sans-serif; color: #111; }`;
  const head = tag("head", "", tag("meta", "charset='utf-8'") + tag("style", "", css));
  return `${LT}!doctype html${GT}` + tag("html", "", head + tag("body", "", body));
}

function dynamicFrame(pageSize: ReceiptVoucherTemplatePageSize, canvasWidth: number, canvasHeight: number, body: string, pageOrientation: "portrait" | "landscape" = "portrait") {
  const metrics = resolveReceiptVoucherPageMetrics(pageSize, canvasWidth, canvasHeight, pageOrientation);
  const css = `@page { size: ${metrics.cssPage}; margin: 0; } html, body { margin: 0; padding: 0; width: ${metrics.canvasWidth}px; height: ${metrics.canvasHeight}px; } .print-page { position: relative; width: ${metrics.canvasWidth}px; height: ${metrics.canvasHeight}px; font-family: Helvetica, Arial, sans-serif; color: #111; }`;
  const head = tag("head", "", tag("meta", "charset='utf-8'") + tag("style", "", css));
  return `${LT}!doctype html${GT}` + tag("html", "", head + tag("body", "", body));
}

function rowBlock(startTop: number, rows: any[]) {
  return rows.map((r, i) => abs(60, startTop + i * 28, String(r[0]), 11, false) + abs(260, startTop + i * 28, String(r[1]), 11, false)).join("");
}

type LegalTextOptions = {
  bold?: boolean;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
  lineHeight?: number;
  upper?: boolean;
};

const LETTER_REFERENCE_CANVAS = { width: 612, height: 792 };
const LETTER_REFERENCE_SCALE_X = LETTER_CANVAS.width / LETTER_REFERENCE_CANVAS.width;
const LETTER_REFERENCE_SCALE_Y = LETTER_CANVAS.height / LETTER_REFERENCE_CANVAS.height;

function scaleLetterX(value: number) {
  return Number((value * LETTER_REFERENCE_SCALE_X).toFixed(2));
}

function scaleLetterY(value: number) {
  return Number((value * LETTER_REFERENCE_SCALE_Y).toFixed(2));
}

function scaleLetterWidth(value: number) {
  return Number((value * LETTER_REFERENCE_SCALE_X).toFixed(2));
}

function scaleLetterHeight(value: number) {
  return Number((value * LETTER_REFERENCE_SCALE_Y).toFixed(2));
}

function scaleLetterFont(value: number) {
  return Number((value * LETTER_REFERENCE_SCALE_Y).toFixed(2));
}

function absoluteLegalField(
  id: string,
  label: string,
  binding: string | undefined,
  left: number,
  top: number,
  width: number,
  height: number,
  fontSize: number,
  overrides?: Partial<PrintDesignerCustomField>,
): PrintDesignerCustomField {
  return {
    id,
    label,
    binding,
    text: "",
    left: scaleLetterX(left),
    top: scaleLetterY(top),
    width: scaleLetterWidth(width),
    height: scaleLetterHeight(height),
    fontSize: scaleLetterFont(fontSize),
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
    underlineOffset: scaleLetterHeight(12),
    visible: true,
    ...overrides,
  };
}

function makeAbsoluteLegalConfig(assetUrl: string, customFields: PrintDesignerCustomField[]): ReceiptVoucherTemplateConfig {
  return {
    designerMode: "absolute",
    backgroundImageUrl: assetUrl,
    backgroundMode: "stretch",
    pageOrientation: "portrait",
    elementGroups: [],
    customFields,
    businessMask: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessMask, visible: false },
    businessBlock: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.businessBlock, visible: false },
    logos: [],
    divider: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.divider, visible: false },
    printedAt: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.printedAt, visible: false },
    titleBand: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.titleBand, visible: false },
    content: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.content },
    coreFields: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.coreFields, showName: false, showRelationType: false, showRelationName: false, showContact: false, showCnic: false, showDescription: false },
    metaCard: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.metaCard, visible: false },
    detailGrid: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.detailGrid, visible: false },
    systemUser: { ...DEFAULT_RECEIPT_VOUCHER_TEMPLATE_CONFIG.systemUser, visible: false },
  };
}

function defaultFormFLegalFields() {
  const underlineField = (
    id: string,
    label: string,
    binding: string,
    left: number,
    top: number,
    width: number,
    fontSize = 8.98,
    overrides?: Partial<PrintDesignerCustomField>,
  ) =>
    absoluteLegalField(id, label, binding, left, top, width, 14, fontSize, {
      backgroundColor: "#ffffff",
      backgroundOpacity: 1,
      underline: true,
      underlineOffset: scaleLetterHeight(10.8),
      ...overrides,
    });

  return [
    underlineField("form-f-customer-name", "Customer Name", "customerName", 252, 90.51, 260),
    underlineField("form-f-father-name", "Father / Husband Name", "fatherName", 252, 112.11, 260),
    absoluteLegalField("form-f-address-postal", "Postal Address", "address", 153, 140.85, 360, 44, 8.98, { lineHeight: 1.55 }),
    absoluteLegalField("form-f-address-permanent", "Permanent Address", "address", 153, 191.25, 360, 44, 8.98, { lineHeight: 1.55 }),
    underlineField("form-f-phone", "Phone Number", "contactNumber", 153, 241.71, 146),
    underlineField("form-f-cnic", "CNIC", "cnic", 153, 270.51, 149, 8.7, { uppercase: false }),
    underlineField("form-f-color", "Color", "color", 153, 284.91, 146),
    underlineField("form-f-engine-number", "Engine Number", "engineNumber", 153, 299.31, 146),
    underlineField("form-f-model-name", "Model", "modelName", 421.56, 256.11, 99),
    underlineField("form-f-year", "Year", "year", 421.56, 270.51, 99),
    underlineField("form-f-chassis-number", "Chassis Number", "chassisNumber", 421.56, 284.91, 99),
    underlineField("form-f-engine-capacity", "Engine Capacity", "engineCapacity", 421.56, 299.31, 34),
    absoluteLegalField("form-f-ownership-type", "Ownership Type", "ownershipType", 346.5, 349.71, 176, 14, 8.98),
    absoluteLegalField("form-f-seating-capacity", "Seating Capacity", "seatingCapacity", 258, 335.25, 24, 12, 7.98, {
      align: "center",
      uppercase: false,
      backgroundColor: "#ffffff",
      backgroundOpacity: 1,
      paddingX: 2,
      paddingY: 1,
    }),
    absoluteLegalField("form-f-fuel-petrol", "Fuel Tick Petrol", "fuelPetrolTick", 147.6, 319.95, 12, 12, 10.5, { align: "center", uppercase: false }),
    absoluteLegalField("form-f-fuel-diesel", "Fuel Tick Diesel", "fuelDieselTick", 205.2, 319.95, 12, 12, 10.5, { align: "center", uppercase: false }),
    absoluteLegalField("form-f-fuel-electric", "Fuel Tick Electric", "fuelElectricTick", 262.8, 319.95, 12, 12, 10.5, { align: "center", uppercase: false }),
    absoluteLegalField("form-f-fuel-cng", "Fuel Tick CNG", "fuelCngTick", 321.36, 319.95, 12, 12, 10.5, { align: "center", uppercase: false }),
    absoluteLegalField("form-f-fuel-hybrid", "Fuel Tick Hybrid", "fuelHybridTick", 378.96, 319.95, 12, 12, 10.5, { align: "center", uppercase: false }),
  ];
}

function defaultInvoiceLetterFields() {
  return [
    absoluteLegalField("invoice-date-top", "Date Top", "date", 87, 72.38, 90, 14, 10.98, { uppercase: false }),
    absoluteLegalField("invoice-customer-relation-top", "Customer / Relation Top", "relationDisplay", 150, 128.06, 380, 20, 10.2, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-contact", "Contact Number", "contactNumber", 101.4, 158.72, 92, 16, 11.98, { uppercase: false }),
    absoluteLegalField("invoice-cnic", "CNIC", "cnic", 366.85, 158.72, 120, 16, 11.98, { uppercase: false }),
    absoluteLegalField("invoice-address", "Address", "address", 101.4, 187.58, 330, 22, 10.98),
    absoluteLegalField("invoice-model", "Model", "modelName", 232.5, 273.98, 44, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-ex-factory", "Ex Factory Price", "exFactoryPrice", 283.5, 273.98, 60, 14, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-tax-rate", "Tax Rate", "taxRate", 371.4, 273.98, 24, 14, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-sales-tax", "Sales Tax Amount", "salesTaxAmount", 426.6, 273.98, 52, 14, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-unit-total", "Unit Total Price", "unitTotalPrice", 487.44, 273.98, 56, 14, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-chassis-top", "Chassis Number Top", "chassisNumber", 207.96, 309.98, 68, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-engine-top", "Engine Number Top", "engineNumber", 199.32, 345.98, 76, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-year-top", "Year Top", "year", 223.8, 374.78, 36, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-color-top", "Color Top", "color", 208.8, 410.78, 64, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-no-top", "Invoice Number Top", "invoiceNumber", 212.4, 446.78, 64, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-total-bottom", "Grand Total", "unitTotalPrice", 487.2, 475.58, 60, 14, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-customer-relation-bottom", "Customer / Relation Bottom", "relationDisplay", 146, 631.95, 340, 18, 8.6, { align: "center", uppercase: false }),
    absoluteLegalField("invoice-date-bottom", "Date Bottom", "date", 495.24, 633.98, 60, 14, 10.98, { uppercase: false }),
    absoluteLegalField("invoice-no-bottom", "Invoice Number Bottom", "invoiceNumber", 101.4, 677.18, 66, 14, 10.98, { uppercase: false }),
    absoluteLegalField("invoice-contact-bottom", "Contact Number Bottom", "contactNumber", 291, 677.18, 86, 14, 10.98, { uppercase: false }),
    absoluteLegalField("invoice-cnic-bottom", "CNIC Bottom", "cnic", 496.77, 677.18, 102, 14, 10.98, { uppercase: false }),
    absoluteLegalField("invoice-year-bottom", "Year Bottom", "year", 106.2, 727.58, 34, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-chassis-bottom", "Chassis Number Bottom", "chassisNumber", 228.6, 727.58, 70, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-engine-bottom", "Engine Number Bottom", "engineNumber", 388.2, 727.58, 80, 14, 10.98, { align: "center" }),
    absoluteLegalField("invoice-color-bottom", "Color Bottom", "color", 489.3, 727.58, 64, 14, 10.98, { align: "center" }),
  ];
}

function defaultRegistrationLetterFields() {
  return [
    absoluteLegalField("reg-date-top", "Date Top", "date", 485.76, 73.58, 62, 14, 10.98, { uppercase: false }),
    absoluteLegalField("reg-year", "Year", "year", 505.92, 159.5, 34, 14, 10.98, { align: "center" }),
    absoluteLegalField("reg-customer-top", "Customer / Relation Top", "relationDisplay", 139.2, 188.66, 320, 18, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("reg-ref-label", "Ref Label", undefined, 206.04, 578.73, 36, 12, 7.98, { text: "REF. BY:", uppercase: false }),
    absoluteLegalField("reg-ref-value", "Ref Value", "refBy", 240.96, 578.97, 120, 12, 7.98, { uppercase: false }),
    absoluteLegalField("reg-received-label", "Received Label", undefined, 186.48, 591.09, 56, 12, 7.98, { text: "RECEIVED BY:", uppercase: false }),
    absoluteLegalField("reg-received-value", "Received Value", "receivedBy", 240.96, 591.33, 120, 12, 7.98, { uppercase: false }),
    absoluteLegalField("reg-date-bottom", "Date Bottom", "date", 485.76, 632.18, 62, 14, 10.98, { uppercase: false }),
    absoluteLegalField("reg-customer-bottom", "Customer / Relation Bottom", "relationDisplay", 132.84, 719.18, 320, 18, 10.98, { align: "center", uppercase: false }),
    absoluteLegalField("reg-phone-label", "Phone Label", undefined, 46.56, 762.14, 62, 14, 10.98, { text: "PHONE NO.", uppercase: false }),
    absoluteLegalField("reg-phone-value", "Phone Number", "contactNumber", 111.27, 762.14, 98, 14, 10.98, { uppercase: false }),
    absoluteLegalField("reg-cnic-label", "CNIC Label", undefined, 305.51, 762.14, 56, 14, 10.98, { text: "CNIC NO.", uppercase: false }),
    absoluteLegalField("reg-cnic-value", "CNIC", "cnicSpaced", 363.36, 762.14, 190, 14, 10.98, { uppercase: false, letterSpacing: 0.35 }),
  ];
}

function defaultDesignerTemplateOverrides(templateKey: string): Partial<ReceiptVoucherTemplateRecord> | null {
  if (templateKey === "form-f-letter") {
    return {
      pageSize: "Letter",
      config: makeAbsoluteLegalConfig(FORM_F_REFERENCE_URL, defaultFormFLegalFields()),
    };
  }
  if (templateKey === "invoice-letter") {
    return {
      pageSize: "Letter",
      config: makeAbsoluteLegalConfig(INVOICE_REFERENCE_URL, defaultInvoiceLetterFields()),
    };
  }
  if (templateKey === "registration-letter-letter") {
    return {
      pageSize: "Letter",
      config: makeAbsoluteLegalConfig(REGISTRATION_REFERENCE_URL, defaultRegistrationLetterFields()),
    };
  }
  return null;
}

function absLayer(left: number, top: number, width: number, height: number, extraStyle = "", body = "") {
  const style = [
    "position:absolute",
    `left:${left}px`,
    `top:${top}px`,
    `width:${width}px`,
    `height:${height}px`,
    extraStyle,
  ]
    .filter(Boolean)
    .join(";");
  return tag("div", `class="abs" style="${style}"`, body);
}

function absTextBlock(left: number, top: number, width: number, text: unknown, size: number, options: LegalTextOptions = {}) {
  const content = options.upper === false ? String(text ?? "").trim() : String(text ?? "").trim().toUpperCase();
  const style = [
    "position:absolute",
    `left:${left}px`,
    `top:${top}px`,
    `width:${width}px`,
    `font-size:${size}px`,
    `font-weight:${options.bold ? 700 : 400}`,
    `text-align:${options.align ?? "left"}`,
    `line-height:${options.lineHeight ?? 1.08}`,
    "white-space:pre-wrap",
    typeof options.letterSpacing === "number" ? `letter-spacing:${options.letterSpacing}px` : "",
  ]
    .filter(Boolean)
    .join(";");
  return tag("div", `class="abs" style="${style}"`, engineEsc(content));
}

function pdfText(left: number, top: number, width: number, text: unknown, size: number, options: LegalTextOptions = {}) {
  return absTextBlock(scaleLetterX(left), scaleLetterY(top), scaleLetterWidth(width), text, scaleLetterFont(size), options);
}

function pdfMask(left: number, top: number, width: number, height: number, background = "#ffffff") {
  return absLayer(scaleLetterX(left), scaleLetterY(top), scaleLetterWidth(width), scaleLetterHeight(height), `background:${background};`);
}

function pdfLine(left: number, top: number, width: number, color = "#111111", stroke = 0.75) {
  return tag(
    "div",
    `class="abs" style="position:absolute;left:${scaleLetterX(left)}px;top:${scaleLetterY(top)}px;width:${scaleLetterWidth(width)}px;border-top:${Math.max(1, scaleLetterFont(stroke))}px solid ${color};"`,
  );
}

function renderAbsoluteBackground(assetUrl: string) {
  const normalized = normalizePrintAssetUrl(assetUrl);
  return normalized ? tag("div", `class="abs" style="position:absolute;inset:0;background:url('${engineEsc(normalized)}') center top / 100% 100% no-repeat;"`) : "";
}

function uppercaseText(value: unknown) {
  return String(value ?? "").trim().toUpperCase();
}

function formatPlainNumber(value: unknown) {
  const raw = String(value ?? "")
    .replace(/,/g, "")
    .trim();
  if (!raw) return "";
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return raw.toUpperCase();
  return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/\.?0+$/, "");
}

function formatSpacedCnic(value: unknown) {
  const raw = String(value ?? "").trim();
  return raw ? raw.split("").join("  ") : "";
}

function buildInlineRelationDisplay(name: unknown, relationType: unknown, relationName: unknown) {
  const normalizedName = uppercaseText(name);
  const normalizedRelationName = uppercaseText(relationName);
  if (!normalizedName) return "";
  if (!normalizedRelationName) return normalizedName;
  return `${normalizedName}  ${normalizeRelationType(relationType)}  ${normalizedRelationName}`;
}

function fitLegalFontSize(text: string, baseSize: number, preferredLength = 24, minimumRatio = 0.62) {
  const length = String(text ?? "").trim().length;
  if (!length || length <= preferredLength) return baseSize;
  const ratio = Math.max(minimumRatio, preferredLength / length);
  return Number((baseSize * ratio).toFixed(2));
}

function inferVehicleFuelType(payload: any) {
  const explicit = uppercaseText(payload?.fuelType);
  if (explicit) return explicit;
  const modelName = uppercaseText(payload?.modelName ?? payload?.modelCode);
  return modelName.includes("ICON") ? "ELECTRIC" : "PETROL";
}

function renderFormFTemplate(payload: any) {
  const customerName = uppercaseText(payload?.customerName);
  const fatherName = uppercaseText(payload?.fatherName);
  const address = uppercaseText(payload?.address);
  const phone = uppercaseText(payload?.contactNumber);
  const cnic = uppercaseText(payload?.cnic);
  const modelName = uppercaseText(payload?.modelName ?? payload?.modelCode);
  const year = uppercaseText(payload?.year);
  const color = uppercaseText(payload?.color ?? payload?.variantName);
  const engineNumber = uppercaseText(payload?.engineNumber);
  const chassisNumber = uppercaseText(payload?.chassisNumber);
  const engineCapacity = formatPlainNumber(payload?.engineCapacity);
  const ownershipType = uppercaseText(payload?.ownershipType || "PRIVATE");
  const seatingCapacity = uppercaseText(payload?.seatingCapacity || "02");
  const fuelType = inferVehicleFuelType(payload);
  const formValue = (left: number, top: number, width: number, text: unknown, size = 8.98, options: LegalTextOptions = {}) =>
    pdfMask(left - 2, top - 2.5, width + 4, 14) +
    pdfLine(left, top + 10.8, width) +
    pdfText(left, top, width, text, size, { bold: true, ...options });
  const fuelTickPositions: Record<string, [number, number]> = {
    PETROL: [147.6, 319.95],
    DIESEL: [205.2, 319.95],
    ELECTRIC: [262.8, 319.95],
    CNG: [321.36, 319.95],
    HYBRID: [378.96, 319.95],
  };
  const selectedFuel = fuelTickPositions[fuelType] ?? fuelTickPositions.PETROL;

  return `
    <div class="print-page" style="background:#ffffff;">
      ${renderAbsoluteBackground(FORM_F_REFERENCE_URL)}
      ${formValue(252, 90.51, 260, customerName)}
      ${formValue(252, 112.11, 260, fatherName)}
      ${pdfText(153, 140.85, 360, address, 8.98, { bold: true, lineHeight: 1.55 })}
      ${pdfText(153, 191.25, 360, address, 8.98, { bold: true, lineHeight: 1.55 })}
      ${formValue(153, 241.71, 146, phone)}
      ${formValue(153, 270.51, 149, cnic, 8.7, { upper: false, letterSpacing: 0 })}
      ${formValue(153, 284.91, 146, color)}
      ${formValue(153, 299.31, 146, engineNumber)}
      ${formValue(421.56, 256.11, 99, modelName)}
      ${formValue(421.56, 270.51, 99, year)}
      ${formValue(421.56, 284.91, 99, chassisNumber)}
      ${formValue(421.56, 299.31, 34, engineCapacity)}
      ${pdfText(346.5, 349.71, 176, ownershipType, 8.98, { bold: true })}
      ${pdfMask(254, 332.2, 30, 16)}
      ${pdfText(258, 335.25, 24, seatingCapacity, 7.98, { bold: true, align: "center", upper: false })}
      ${pdfText(selectedFuel[0], selectedFuel[1], 12, "✓", 10.5, { bold: true, upper: false, align: "center" })}
    </div>
  `;
}

function renderInvoiceLetterTemplate(payload: any) {
  const relationLine = buildInlineRelationDisplay(payload?.customerName, payload?.relationType, payload?.fatherName);
  const topRelationFont = fitLegalFontSize(relationLine, 10.2, 22, 0.58);
  const bottomRelationFont = fitLegalFontSize(relationLine, 8.6, 20, 0.6);
  const phone = uppercaseText(payload?.contactNumber);
  const cnic = uppercaseText(payload?.cnic);
  const address = uppercaseText(payload?.address);
  const modelName = uppercaseText(payload?.modelName ?? payload?.modelCode);
  const exFactoryPrice = formatPlainNumber(payload?.exFactoryPrice);
  const taxRate = formatPlainNumber(payload?.taxRate);
  const salesTaxAmount = formatPlainNumber(payload?.salesTaxAmount);
  const totalPrice = formatPlainNumber(payload?.unitTotalPrice ?? payload?.subtotal ?? payload?.amountValue);
  const chassisNumber = uppercaseText(payload?.chassisNumber);
  const engineNumber = uppercaseText(payload?.engineNumber);
  const year = uppercaseText(payload?.year);
  const color = uppercaseText(payload?.color ?? payload?.variantName);
  const invoiceNumber = uppercaseText(payload?.invoiceNumber);

  return `
    <div class="print-page" style="background:#ffffff;">
      ${pdfText(87, 72.38, 90, payload?.date, 10.98, { bold: true, upper: false })}
      ${pdfText(150, 128.06, 380, relationLine, topRelationFont, { bold: true, align: "center", upper: false })}
      ${pdfText(101.4, 158.72, 92, phone, 11.98, { bold: true, upper: false })}
      ${pdfText(366.85, 158.72, 120, cnic, 11.98, { bold: true, upper: false })}
      ${pdfText(101.4, 187.58, 330, address, 10.98, { bold: true })}
      ${pdfText(232.5, 273.98, 44, modelName, 10.98, { bold: true, align: "center" })}
      ${pdfText(283.5, 273.98, 60, exFactoryPrice, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(371.4, 273.98, 24, taxRate, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(426.6, 273.98, 52, salesTaxAmount, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(487.44, 273.98, 56, totalPrice, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(207.96, 309.98, 68, chassisNumber, 10.98, { bold: true, align: "center" })}
      ${pdfText(199.32, 345.98, 76, engineNumber, 10.98, { bold: true, align: "center" })}
      ${pdfText(223.8, 374.78, 36, year, 10.98, { bold: true, align: "center" })}
      ${pdfText(208.8, 410.78, 64, color, 10.98, { bold: true, align: "center" })}
      ${pdfText(212.4, 446.78, 64, invoiceNumber, 10.98, { bold: true, align: "center" })}
      ${pdfText(487.2, 475.58, 60, totalPrice, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(146, 631.95, 340, relationLine, bottomRelationFont, { bold: true, align: "center", upper: false })}
      ${pdfText(495.24, 633.98, 60, payload?.date, 10.98, { bold: true, upper: false })}
      ${pdfText(101.4, 677.18, 66, invoiceNumber, 10.98, { bold: true, upper: false })}
      ${pdfText(291, 677.18, 86, phone, 10.98, { bold: true, upper: false })}
      ${pdfText(496.77, 677.18, 102, cnic, 10.98, { bold: true, upper: false })}
      ${pdfText(106.2, 727.58, 34, year, 10.98, { bold: true, align: "center" })}
      ${pdfText(228.6, 727.58, 70, chassisNumber, 10.98, { bold: true, align: "center" })}
      ${pdfText(388.2, 727.58, 80, engineNumber, 10.98, { bold: true, align: "center" })}
      ${pdfText(489.3, 727.58, 64, color, 10.98, { bold: true, align: "center" })}
    </div>
  `;
}

function renderRegistrationLetterTemplate(payload: any) {
  const relationLine = buildInlineRelationDisplay(payload?.customerName, payload?.relationType, payload?.fatherName);
  const phone = uppercaseText(payload?.contactNumber);
  const cnic = formatSpacedCnic(payload?.cnic);
  const refBy = uppercaseText(payload?.refBy || "PASHA TRD (ATIF SB)");
  const receivedBy = uppercaseText(payload?.receivedBy || "NAEEM REF. ATIF SB");

  return `
    <div class="print-page" style="background:#ffffff;">
      ${pdfText(485.76, 73.58, 62, payload?.date, 10.98, { bold: true, upper: false })}
      ${pdfText(505.92, 159.5, 34, payload?.year, 10.98, { bold: true, align: "center" })}
      ${pdfText(139.2, 188.66, 320, relationLine, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(206.04, 578.73, 36, "Ref. by:", 7.98, { bold: true, upper: false })}
      ${pdfText(240.96, 578.97, 120, refBy, 7.98, { bold: true, upper: false })}
      ${pdfText(186.48, 591.09, 56, "Received By:", 7.98, { bold: true, upper: false })}
      ${pdfText(240.96, 591.33, 120, receivedBy, 7.98, { bold: true, upper: false })}
      ${pdfText(485.76, 632.18, 62, payload?.date, 10.98, { bold: true, upper: false })}
      ${pdfText(132.84, 719.18, 320, relationLine, 10.98, { bold: true, align: "center", upper: false })}
      ${pdfText(46.56, 762.14, 62, "Phone No.", 10.98, { bold: true, upper: false })}
      ${pdfText(111.27, 762.14, 98, phone, 10.98, { bold: true, upper: false })}
      ${pdfText(305.51, 762.14, 56, "CNIC No.", 10.98, { bold: true, upper: false })}
      ${pdfText(363.36, 762.14, 190, cnic, 10.98, { bold: true, upper: false, letterSpacing: 0.35 })}
    </div>
  `;
}

function makeTemplate(id: PrintTemplateId, pageSize: PrintPageSize, width: number, height: number, fn: (payload: any, settings: TenantPrintSettings) => string): EngineTemplate {
  return { id, pageSize, canvasWidth: width, canvasHeight: height, render: (payload, settings) => frame(templateRegistry[id], fn(payload, settings)) };
}

function resolveDesignerCustomFieldValue(field: PrintDesignerCustomField, payload: any, settings: TenantPrintSettings) {
  const binding = String(field.binding ?? "").trim();
  const fuelType = inferVehicleFuelType(payload);
  if (!binding) return String(field.text ?? "");
  const lineValue = resolveDesignerLineBinding(binding, payload);
  if (lineValue !== null) return lineValue;
  if (binding === "relationDisplay") {
    return buildInlineRelationDisplay(payload?.customerName, payload?.relationType, payload?.fatherName);
  }
  if (binding === "cnicSpaced") {
    return formatSpacedCnic(payload?.cnic);
  }
  if (binding === "fuelPetrolTick") {
    return fuelType === "PETROL" ? "✓" : "";
  }
  if (binding === "fuelDieselTick") {
    return fuelType === "DIESEL" ? "✓" : "";
  }
  if (binding === "fuelElectricTick") {
    return fuelType === "ELECTRIC" ? "✓" : "";
  }
  if (binding === "fuelCngTick") {
    return fuelType === "CNG" ? "✓" : "";
  }
  if (binding === "fuelHybridTick") {
    return fuelType === "HYBRID" ? "✓" : "";
  }
  if (binding === "businessName") return String(settings.businessName ?? "");
  if (binding === "businessAddress") return String(settings.address ?? "");
  if (binding === "businessPhone") return String(settings.phone ?? "");
  if (binding === "businessEmail") return String(settings.businessEmail ?? BUSINESS_EMAIL ?? "");
  if (binding.startsWith("settings.")) {
    const key = binding.slice("settings.".length);
    return String((settings as any)?.[key] ?? "");
  }
  return String(payload?.[binding] ?? field.text ?? "");
}

function renderDesignerCustomFields(payload: ReceiptVoucherPayload, settings: TenantPrintSettings, config: ReceiptVoucherTemplateConfig) {
  return (config.customFields ?? [])
    .filter((field) => field.visible !== false)
    .map((field) => {
      const rawValue = resolveDesignerCustomFieldValue(field, payload, settings);
      const value = field.uppercase ? String(rawValue ?? "").trim().toUpperCase() : String(rawValue ?? "").trim();
      const maskMarkup =
        field.backgroundColor && Number(field.backgroundOpacity ?? 0) > 0
          ? `<div style="position:absolute;inset:0;background:${field.backgroundColor};opacity:${Number(field.backgroundOpacity ?? 0)};"></div>`
          : "";
      const underlineMarkup = field.underline
        ? `<div style="position:absolute;left:0;right:0;top:${Number(field.underlineOffset ?? field.height - 2)}px;border-top:${Math.max(0, Number(field.underlineWidth ?? 1))}px solid ${field.underlineColor || "#111111"};"></div>`
        : "";
      return `
        <div class="rv-custom-field" style="left:${field.left}px;top:${field.top}px;width:${field.width}px;height:${field.height}px;">
          ${maskMarkup}
          ${underlineMarkup}
          <div style="position:relative;z-index:1;width:100%;height:100%;padding:${field.paddingY}px ${field.paddingX}px;box-sizing:border-box;font-size:${field.fontSize}px;font-weight:${field.bold ? 700 : 400};color:${field.color};text-align:${field.align};line-height:${field.lineHeight};letter-spacing:${field.letterSpacing}px;white-space:pre-wrap;">${engineEsc(value)}</div>
        </div>
      `;
    })
    .join("");
}

function renderAbsoluteDesignerLayout(payload: ReceiptVoucherPayload, settings: TenantPrintSettings, templateConfig?: ReceiptVoucherTemplateConfig) {
  const config = normalizeReceiptVoucherTemplateConfig(templateConfig);
  const backgroundUrl = normalizePrintAssetUrl(config.backgroundImageUrl);
  const backgroundStyle =
    backgroundUrl
      ? config.backgroundMode === "contain"
        ? `url('${engineEsc(backgroundUrl)}') center top / contain no-repeat`
        : config.backgroundMode === "cover"
          ? `url('${engineEsc(backgroundUrl)}') center top / cover no-repeat`
          : `url('${engineEsc(backgroundUrl)}') left top / 100% 100% no-repeat`
      : "none";

  const fieldMarkup = renderDesignerCustomFields(payload, settings, config);

  const logoMarkup = (config.logos ?? [])
    .map((logo) => {
      const url = normalizePrintAssetUrl(logo.url);
      if (!url) return "";
      return `<img class="rv-custom-logo" alt="${engineEsc(logo.label ?? "logo")}" src="${engineEsc(url)}" style="left:${logo.left}px;top:${logo.top}px;width:${logo.width}px;height:${logo.height}px;opacity:${clampNumber(logo.opacity, 1, 0)};object-fit:${logo.fit === "cover" || logo.fit === "fill" ? logo.fit : "contain"};" />`;
    })
    .join("");

  return tag(
    "div",
    "class='print-page rv-page rv-page--absolute'",
    `
      <style>
        .rv-page--absolute { background:#fff; overflow:hidden; }
        .rv-page--absolute .rv-absolute-bg { position:absolute; inset:0; background:${backgroundStyle}; }
        .rv-page--absolute .rv-custom-logo { position:absolute; display:block; }
        .rv-page--absolute .rv-custom-field { position:absolute; box-sizing:border-box; overflow:visible; }
      </style>
      <div class="rv-absolute-bg"></div>
      ${logoMarkup}
      ${fieldMarkup}
    `,
  );
}

function renderReceiptVoucherLayout(payload: ReceiptVoucherPayload, settings: TenantPrintSettings, templateConfig?: ReceiptVoucherTemplateConfig) {
  const config = normalizeReceiptVoucherTemplateConfig(templateConfig);
  const printedAt = String(payload.printedAt ?? dayjs().format("dddd, MMMM D, YYYY h:mm:ss A"));
  const compactLevel =
    (Array.isArray(payload.lines) ? payload.lines.length : 0) >= 10 || String(payload.description ?? "").length > 140 ? 1 : 0;
  const compactScale = compactLevel ? 0.93 : 1;
  const backgroundUrl = normalizePrintAssetUrl(config.backgroundImageUrl);
  const backgroundStyle =
    backgroundUrl
      ? config.backgroundMode === "contain"
        ? `url('${engineEsc(backgroundUrl)}') center top / contain no-repeat`
        : config.backgroundMode === "cover"
          ? `url('${engineEsc(backgroundUrl)}') center top / cover no-repeat`
          : `url('${engineEsc(backgroundUrl)}') left top / 100% 100% no-repeat`
      : "none";
  const hiddenGridLabels = new Set(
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
      String(payload.amountLabel ?? "").trim().toUpperCase(),
      "DATE",
      String(payload.docLabel ?? "").trim().toUpperCase(),
      ...config.detailGrid.hiddenLabels,
    ].filter(Boolean),
  );
  const detailRows = (Array.isArray(payload.lines) ? payload.lines : [])
    .filter((line) => String(line?.label ?? "").trim() && String(line?.value ?? "").trim())
    .map((line) => {
      const label = String(line.label ?? "").trim();
      const value = formatLineValue(label, String(line.value ?? "").trim());
      if (hiddenGridLabels.has(label.toUpperCase())) return "";
      const fieldOverride = config.detailGrid.fieldOverrides?.[label.toUpperCase()] ?? {};
      const fullWidth = fieldOverride.spanFull ?? (/(description|address|models|notes|plan|allocated unit|engine\/chassis)/i.test(label) || value.length > 48);
      const emphasized = MONEY_HINT_PATTERN.test(label);
      return `
        <div class="rv-field-card${fullWidth ? " rv-field-card--full" : ""}" style="min-height:${fieldOverride.cardMinHeight ?? config.detailGrid.cardMinHeight}px;padding:${fieldOverride.cardPaddingY ?? config.detailGrid.cardPaddingY}px ${fieldOverride.cardPaddingX ?? config.detailGrid.cardPaddingX}px;">
          <div class="rv-field-label" style="font-size:${(fieldOverride.labelSize ?? config.detailGrid.labelSize) * compactScale}px;">${engineEsc(label)}</div>
          <div class="rv-field-value${emphasized ? " rv-field-value--money" : ""}" style="font-size:${(fieldOverride.valueSize ?? config.detailGrid.valueSize) * compactScale}px;">${engineEsc(value)}</div>
        </div>
      `;
    })
    .join("");

  const relationType = normalizeRelationType(payload.relationType);
  const relationName = String(payload.fatherName ?? "").trim();
  const relationAwareName = config.coreFields.nameFormat === "WITH_RELATION"
    ? buildRelationDisplay(payload.customerName, relationType, relationName)
    : String(payload.customerName ?? "").trim();
  const coreRows = [
    config.coreFields.showName && relationAwareName ? { label: "NAME", value: relationAwareName } : null,
    config.coreFields.showRelationType && relationName ? { label: "RELATION", value: relationType } : null,
    config.coreFields.showRelationName && relationName ? { label: "FATHER / HUSBAND NAME", value: relationName } : null,
    config.coreFields.showContact && payload.contactNumber ? { label: "CELL NO.", value: payload.contactNumber } : null,
    config.coreFields.showCnic && payload.cnic ? { label: "CNIC #", value: payload.cnic } : null,
    config.coreFields.showDescription && payload.description ? { label: "DESCRIPTION", value: payload.description } : null,
  ].filter(Boolean) as Array<{ label: string; value: string }>;

  const coreMarkup = coreRows
    .map(
      (row) => `
        <div class="rv-core-row${/DESCRIPTION/i.test(row.label) ? " rv-core-row--description" : ""}">
          <div class="rv-core-label">${engineEsc(row.label)}</div>
          <div class="rv-core-value">${engineEsc(row.value)}</div>
        </div>
      `,
    )
    .join("");

  const metaRows = [
    config.metaCard.showDocNo ? `
      <div class="rv-meta-row">
        <div class="rv-meta-label">${engineEsc(String(payload.docLabel ?? "VOUCHER #"))}</div>
        <div class="rv-meta-value">${engineEsc(payload.docNo)}</div>
      </div>
    ` : "",
    config.metaCard.showDate ? `
      <div class="rv-meta-row">
        <div class="rv-meta-label">DATE</div>
        <div class="rv-meta-value">${engineEsc(String(payload.date ?? ""))}</div>
      </div>
    ` : "",
    config.metaCard.showAmount && String(payload.amountValue ?? "").trim()
      ? `
        <div class="rv-meta-row rv-meta-row--amount">
          <div class="rv-meta-label">${engineEsc(String(payload.amountLabel ?? "AMOUNT"))}</div>
          <div class="rv-meta-value rv-meta-value--money">${engineEsc(formatLineValue(String(payload.amountLabel ?? "AMOUNT"), String(payload.amountValue ?? "")))}</div>
        </div>
      `
      : "",
  ].filter(Boolean).join("");

  const businessName = String(config.businessBlock.nameText ?? "").trim() || settings.businessName;
  const businessAddress = String(config.businessBlock.addressText ?? "").trim() || settings.address;
  const businessPhone = String(config.businessBlock.phoneText ?? "").trim() || settings.phone;
  const businessEmail = String(config.businessBlock.emailText ?? "").trim() || (settings.businessEmail ?? BUSINESS_EMAIL);
  const businessLines = [
    config.businessBlock.showName ? `<div class="rv-brand-name">${engineEsc(businessName)}</div>` : "",
    config.businessBlock.showAddress ? `<div class="rv-brand-address">${engineEsc(businessAddress)}</div>` : "",
    config.businessBlock.showPhone ? `<div class="rv-brand-phone">${engineEsc(businessPhone)}</div>` : "",
    config.businessBlock.showEmail ? `<div class="rv-brand-email">${engineEsc(businessEmail)}</div>` : "",
  ].filter(Boolean).join("");

  const logoMarkup = config.logos
    .map((logo) => {
      const url = normalizePrintAssetUrl(logo.url);
      if (!url) return "";
      return `<img class="rv-custom-logo" alt="${engineEsc(logo.label ?? "logo")}" src="${engineEsc(url)}" style="left:${logo.left}px;top:${logo.top}px;width:${logo.width}px;height:${logo.height}px;opacity:${clampNumber(logo.opacity, 1, 0)};object-fit:${logo.fit === "cover" || logo.fit === "fill" ? logo.fit : "contain"};" />`;
    })
    .join("");

  const topColumns = config.metaCard.visible && metaRows ? `minmax(0, 1.5fr) ${config.metaCard.width}px` : "1fr";

  return tag(
    "div",
    "class='print-page rv-page'",
    `
      <style>
        .rv-page { background: #fff; overflow: hidden; }
        .rv-letterhead { position: absolute; inset: 0; background: ${backgroundStyle}; }
        .rv-brand-mask { position: absolute; top: ${config.businessMask.top}px; right: ${config.businessMask.right}px; width: ${config.businessMask.width}px; height: ${config.businessMask.height}px; background: ${config.businessMask.color}; opacity: ${config.businessMask.opacity}; border-radius: ${config.businessMask.radius}px; }
        .rv-brand-copy { position: absolute; top: ${config.businessBlock.top}px; right: ${config.businessBlock.right}px; width: ${config.businessBlock.width}px; text-align: ${config.businessBlock.align}; }
        .rv-brand-name { font-size: ${config.businessBlock.nameSize * compactScale}px; font-weight: 800; color: ${config.businessBlock.nameColor}; letter-spacing: 0.4px; text-transform: uppercase; }
        .rv-brand-address, .rv-brand-phone, .rv-brand-email { font-size: ${config.businessBlock.lineSize * compactScale}px; line-height: 1.28; color: #111827; }
        .rv-custom-logo { position: absolute; display: block; }
        .rv-custom-field { position: absolute; box-sizing: border-box; overflow: visible; }
        .rv-divider { position: absolute; left: ${config.divider.left}px; right: ${config.divider.right}px; top: ${config.divider.top}px; border-top: ${config.divider.width}px solid ${config.divider.color}; }
        .rv-printed-at { position: absolute; top: ${config.printedAt.top}px; right: ${config.printedAt.right}px; font-size: ${config.printedAt.fontSize * compactScale}px; color: ${config.printedAt.color}; }
        .rv-title-band { position: absolute; top: ${config.titleBand.top}px; left: ${config.titleBand.left}px; right: ${config.titleBand.right}px; background: ${config.titleBand.backgroundColor}; color: ${config.titleBand.textColor}; text-align: center; font-size: ${config.titleBand.fontSize * compactScale}px; font-weight: 800; padding: ${config.titleBand.paddingY}px 12px; border-radius: ${config.titleBand.radius}px; text-transform: uppercase; }
        .rv-content { position: absolute; top: ${config.content.top}px; left: ${config.content.left}px; right: ${config.content.right}px; bottom: ${config.content.bottom}px; display: flex; flex-direction: column; gap: ${config.content.gap}px; }
        .rv-top { display: grid; grid-template-columns: ${topColumns}; gap: ${config.content.topGap}px; align-items: start; }
        .rv-core { display: flex; flex-direction: column; gap: 8px; }
        .rv-core-row { display: grid; grid-template-columns: ${config.coreFields.labelWidth}px 1fr; gap: 10px; align-items: start; }
        .rv-core-row--description { margin-top: 6px; }
        .rv-core-label { font-size: ${config.coreFields.labelSize * compactScale}px; font-weight: 800; color: #111827; }
        .rv-core-value { font-size: ${config.coreFields.valueSize * compactScale}px; color: #111827; line-height: 1.35; font-weight: 500; }
        .rv-meta { border: 1px solid #d1d5db; border-radius: 10px; padding: 12px 14px; background: #fbfbfc; display: flex; flex-direction: column; gap: 10px; }
        .rv-meta-row { display: grid; grid-template-columns: 92px 1fr; gap: 10px; align-items: start; }
        .rv-meta-row--amount { margin-top: 10px; padding-top: 10px; border-top: 1px solid #e5e7eb; }
        .rv-meta-label { font-size: ${config.metaCard.labelSize * compactScale}px; font-weight: 800; color: #111827; text-transform: uppercase; }
        .rv-meta-value { font-size: ${config.metaCard.valueSize * compactScale}px; color: #111827; font-weight: 600; word-break: break-word; }
        .rv-meta-value--money { font-size: ${config.metaCard.moneySize * compactScale}px; color: #0f172a; }
        .rv-fields { display: grid; grid-template-columns: repeat(${config.detailGrid.columns}, minmax(0, 1fr)); gap: 12px 16px; }
        .rv-field-card { border: 1px solid #e5e7eb; border-radius: 10px; padding: ${config.detailGrid.cardPaddingY}px ${config.detailGrid.cardPaddingX}px; background: #fff; min-height: ${config.detailGrid.cardMinHeight}px; }
        .rv-field-card--full { grid-column: 1 / -1; }
        .rv-field-label { font-size: ${config.detailGrid.labelSize * compactScale}px; font-weight: 800; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 4px; }
        .rv-field-value { font-size: ${config.detailGrid.valueSize * compactScale}px; color: #111827; font-weight: 600; line-height: 1.35; word-break: break-word; }
        .rv-field-value--money { color: #0f172a; }
        .rv-system-user { margin-top: auto; font-size: ${config.systemUser.fontSize * compactScale}px; color: ${config.systemUser.color}; display: flex; gap: 8px; }
        .rv-system-user strong { font-weight: 800; }
      </style>
      <div class="rv-letterhead"></div>
      ${config.businessMask.visible ? `<div class="rv-brand-mask"></div>` : ""}
      ${config.businessBlock.visible ? `<div class="rv-brand-copy">${businessLines}</div>` : ""}
      ${logoMarkup}
      ${renderDesignerCustomFields(payload, settings, config)}
      ${config.divider.visible ? `<div class="rv-divider"></div>` : ""}
      ${config.printedAt.visible ? `<div class="rv-printed-at">${engineEsc(printedAt)}</div>` : ""}
      ${config.titleBand.visible ? `<div class="rv-title-band">${engineEsc(payload.title)}</div>` : ""}
      <div class="rv-content">
        <div class="rv-top">
          <div class="rv-core">${coreMarkup}</div>
          ${config.metaCard.visible && metaRows ? `<div class="rv-meta">${metaRows}</div>` : ""}
        </div>
        ${config.detailGrid.visible && detailRows ? `<div class="rv-fields">${detailRows}</div>` : ""}
        ${config.systemUser.visible ? `<div class="rv-system-user"><strong>SYSTEM USER:</strong><span>${engineEsc(String(payload.createdBy ?? "SYSTEM"))}</span></div>` : ""}
      </div>
    `,
  );
}

export function renderReceiptVoucherPreviewHtml(payload: ReceiptVoucherPayload, settings: TenantPrintSettings, template: Partial<ReceiptVoucherTemplateRecord> | null | undefined) {
  const record = template ? buildReceiptVoucherTemplateRecord({ templateKey: "preview", name: "Preview", entityTypes: [] }, template) : buildReceiptVoucherTemplateRecord({ templateKey: "preview", name: "Preview", entityTypes: [] });
  const metrics = resolveReceiptVoucherPageMetrics(record.pageSize, record.canvasWidth, record.canvasHeight, record.config.pageOrientation ?? "portrait");
  const body =
    record.config?.designerMode === "absolute"
      ? renderAbsoluteDesignerLayout(payload, settings, record.config)
      : renderReceiptVoucherLayout(payload, settings, record.config);
  return dynamicFrame(metrics.pageSize, metrics.canvasWidth, metrics.canvasHeight, body, record.config.pageOrientation ?? "portrait");
}

const templateRegistry: Record<PrintTemplateId, EngineTemplate> = {
  "receipt-voucher-a4": makeTemplate("receipt-voucher-a4", "A4", A4_CANVAS.width, A4_CANVAS.height, renderReceiptVoucherLayout),
  "booking-receipt-a5": makeTemplate("booking-receipt-a5", "A4", A4_CANVAS.width, A4_CANVAS.height, renderReceiptVoucherLayout),
  "sales-invoice-a5": makeTemplate("sales-invoice-a5", "A4", A4_CANVAS.width, A4_CANVAS.height, renderReceiptVoucherLayout),
  "registration-letter-letter": makeTemplate("registration-letter-letter", "Letter", LETTER_CANVAS.width, LETTER_CANVAS.height, (p, _s) => renderRegistrationLetterTemplate(p)),
  "form-f-letter": makeTemplate("form-f-letter", "Letter", LETTER_CANVAS.width, LETTER_CANVAS.height, (p, _s) => renderFormFTemplate(p)),
  "invoice-letter": makeTemplate("invoice-letter", "Letter", LETTER_CANVAS.width, LETTER_CANVAS.height, (p, _s) => renderInvoiceLetterTemplate(p)),
  "quotation-a4": makeTemplate("quotation-a4", "A4", A4_CANVAS.width, A4_CANVAS.height, (p, _s) => {
    const rows = Array.isArray(p.items) ? p.items : [];
    const letterheadUrl = normalizePrintAssetUrl(QUOTATION_LETTERHEAD_URL);
    const recipientLines = [p.recipientLine1, p.recipientLine2, p.recipientLine3, p.recipientLine4, p.recipientCity]
      .map((value) => String(value ?? "").trim())
      .filter(Boolean);
    const parsePrintedNumber = (value: any) => {
      const cleaned = String(value ?? "")
        .replace(/,/g, "")
        .trim();
      return cleaned ? Number(cleaned) || 0 : 0;
    };
    const totalUnits = rows.reduce((sum: number, row: any) => sum + Number(row.quantity ?? 0), 0);
    const grandTotal = rows.reduce((sum: number, row: any) => sum + parsePrintedNumber(row.lineTotal), 0);
    const colorsSummary = Array.from(
      new Set(
        rows
          .flatMap((row: any) =>
            String(row.colorLabel ?? "")
              .split(",")
              .map((value) => value.trim())
              .filter(Boolean),
          ),
      ),
    ).join(", ");
    const textFootprint = [
      p.introText,
      p.validityText,
      p.paymentTerms,
      p.deliveryTerms,
      p.warrantyTerms,
      p.taxTerms,
      p.exemptionNote,
      p.footerTitle,
      p.footerSubtitle,
      ...recipientLines,
    ].reduce((sum, value) => sum + String(value ?? "").length, 0);
    const compactLevel = rows.length >= 8 || textFootprint > 1700 ? 3 : rows.length >= 6 || textFootprint > 1350 ? 2 : rows.length >= 4 || textFootprint > 1000 ? 1 : 0;
    const cellPadding = compactLevel === 3 ? 3 : compactLevel === 2 ? 4 : compactLevel === 1 ? 5 : 6;
    const descriptionSize = compactLevel >= 2 ? 9.4 : compactLevel === 1 ? 9.8 : 10.4;
    const baseFont = compactLevel >= 2 ? 10.5 : compactLevel === 1 ? 10.8 : 11;
    const smallFont = compactLevel === 3 ? 9.1 : compactLevel === 2 ? 9.3 : compactLevel === 1 ? 9.45 : 9.6;
    const titleFont = compactLevel >= 2 ? 12.2 : 12.5;
    const termsFont = compactLevel === 3 ? 9.7 : compactLevel === 2 ? 9.85 : compactLevel === 1 ? 9.95 : 10.1;
    const termsTitleFont = compactLevel >= 2 ? 12.3 : 12.6;
    const introBottomMargin = compactLevel >= 2 ? 7 : 8;
    const tableBottomMargin = compactLevel >= 2 ? 7 : 8;
    const exemptionTopMargin = compactLevel >= 2 ? 6 : 8;
    const exemptionBottomMargin = compactLevel >= 2 ? 8 : 9;
    const footerTopMargin = compactLevel >= 2 ? 6 : 8;
    const noteTopMargin = compactLevel >= 2 ? 10 : 12;
    const tableRows = rows
      .map(
        (row: any, index: number) => `
          <tr>
            ${
              index === 0
                ? `<td rowspan="${Math.max(rows.length, 1)}" class="quote-description"><strong>HONDA MOTORCYCLE</strong><div class="quote-description-copy">LOCAL ASSEMBLED 4-STROKE AIR-COOLED ENGINE WITH REAR VIEW MIRROR, TOOL KIT, OWNER'S MANUAL AND BATTERY FREE SERVICE CARDS</div><div class="quote-colors"><strong>COLOURS:</strong><br/>${engineEsc(colorsSummary || "AS PER MODEL")}</div></td>`
                : ""
            }
            <td>${engineEsc(row.modelLabel ?? "")}</td>
            <td class="num">${engineEsc(row.unitPrice ?? "")}</td>
            <td class="num">${engineEsc(row.salesTax ?? "")}</td>
            <td class="num">${engineEsc(row.nevLevy ?? "")}</td>
            <td class="num">${engineEsc(row.totalPrice ?? "")}</td>
            <td class="num">${engineEsc(row.quantity ?? "")}</td>
            <td class="num">${engineEsc(row.lineTotal ?? "")}</td>
          </tr>
        `,
      )
      .join("");

    return `
      <div class="print-page quote-page">
        <style>
          .quote-page { position: relative; overflow: hidden; padding: 162px 28px 28px; box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; background: #ffffff; color: #111827; }
          .quote-letterhead { position: absolute; inset: 0; background: ${letterheadUrl ? `url('${engineEsc(letterheadUrl)}') center top / 100% 100% no-repeat` : "none"}; z-index: 0; }
          .quote-content { position: relative; z-index: 1; }
          .quote-meta { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; margin-bottom: 10px; }
          .quote-address { flex: 1 1 auto; font-size: ${baseFont}px; line-height: 1.36; font-weight: 700; min-height: 56px; }
          .quote-address div + div { margin-top: 2px; }
          .quote-ref { width: 228px; margin-top: 82px; border: 1.3px solid #111827; background: rgba(255,255,255,0.98); }
          .quote-ref-row { display: flex; justify-content: space-between; gap: 10px; padding: 6px 9px; border-bottom: 1px solid #111827; font-size: ${smallFont}px; }
          .quote-ref-row:last-child { border-bottom: none; }
          .quote-greeting { font-size: ${baseFont}px; margin: 0 0 5px; font-weight: 700; }
          .quote-intro { font-size: ${baseFont}px; line-height: 1.34; margin: 0 0 ${introBottomMargin}px; }
          .quote-table { width: 100%; border-collapse: collapse; font-size: ${smallFont}px; margin-bottom: ${tableBottomMargin}px; background: rgba(255,255,255,0.98); }
          .quote-table th, .quote-table td { border: 1px solid #111827; padding: ${cellPadding}px ${Math.max(cellPadding + 1, 5)}px; vertical-align: top; }
          .quote-table thead th { color: #c1121f; text-align: center; font-weight: 700; }
          .quote-table .num { text-align: right; white-space: nowrap; }
          .quote-description { width: 184px; font-size: ${descriptionSize}px; line-height: 1.32; }
          .quote-description-copy { margin-top: 10px; }
          .quote-colors { margin-top: 10px; }
          .quote-total-row td { font-weight: 700; }
          .quote-total-label { text-align: center; }
          .quote-price-note { text-align: center; font-weight: 700; }
          .quote-terms-title { color: #c1121f; font-size: ${termsTitleFont}px; font-weight: 800; text-decoration: underline; margin: 12px 0 8px; letter-spacing: 0.15px; }
          .quote-terms-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 18px; }
          .quote-term-card { break-inside: avoid; page-break-inside: avoid; padding-bottom: 1px; }
          .quote-term-label { font-size: ${termsFont}px; font-weight: 800; text-decoration: underline; margin-bottom: 3px; }
          .quote-term-value { font-size: ${termsFont}px; font-weight: 500; line-height: 1.36; white-space: pre-wrap; }
          .quote-exemption { margin: ${exemptionTopMargin}px 0 ${exemptionBottomMargin}px; color: #c1121f; text-align: center; font-style: italic; font-weight: 700; text-decoration: underline; font-size: ${termsFont}px; }
          .quote-footer-title { margin-top: ${footerTopMargin}px; font-size: ${baseFont}px; font-weight: 700; }
          .quote-footer-subtitle { margin-top: 2px; font-size: ${smallFont}px; }
          .quote-computer-note { margin-top: ${noteTopMargin}px; text-align: center; font-style: italic; font-weight: 700; font-size: ${smallFont}px; }
        </style>
        <div class="quote-letterhead"></div>
        <div class="quote-content">
          <div class="quote-meta">
            <div class="quote-address">
              ${recipientLines.map((lineValue: any) => `<div>${engineEsc(lineValue)}</div>`).join("")}
            </div>
            <div class="quote-ref">
              <div class="quote-ref-row"><strong>REF#</strong><span>${engineEsc(p.referenceNumber ?? p.quotationNumber ?? "")}</span></div>
              <div class="quote-ref-row"><strong>DATE</strong><span>${engineEsc(p.date ?? "")}</span></div>
            </div>
          </div>
          <div class="quote-greeting">RESPECTED SIR,</div>
          <div class="quote-intro">${engineEsc(p.introText ?? "")}</div>
          <table class="quote-table">
            <thead>
              <tr>
                <th>DESCRIPTION</th>
                <th>MODEL</th>
                <th>UNIT PRICE (RS)</th>
                <th>SALES TAX @ 18%</th>
                <th>N.E.V LEVY</th>
                <th>TOTAL</th>
                <th>UNITS</th>
                <th>TOTAL PRICE IN RS.</th>
              </tr>
            </thead>
            <tbody>
              ${tableRows}
              <tr class="quote-total-row">
                <td class="quote-total-label" colspan="6">TOTAL</td>
                <td class="num">${engineEsc(totalUnits)}</td>
                <td class="num">${engineEsc(new Intl.NumberFormat("en-PK").format(grandTotal))}</td>
              </tr>
              <tr>
                <td class="quote-price-note" colspan="8">PRICES ARE INCLUSIVE OF ALL THE GOVERNMENT TAXES</td>
              </tr>
            </tbody>
          </table>
          <div class="quote-terms-title">TERMS &amp; CONDITIONS:</div>
          <div class="quote-terms-grid">
            <div class="quote-term-card">
              <div class="quote-term-label">PAYMENT:</div>
              <div class="quote-term-value">${engineEsc(p.paymentTerms ?? "")}</div>
            </div>
            <div class="quote-term-card">
              <div class="quote-term-label">VALIDITY:</div>
              <div class="quote-term-value">${engineEsc(p.validityText ?? "")}</div>
            </div>
            <div class="quote-term-card">
              <div class="quote-term-label">WARRANTY:</div>
              <div class="quote-term-value">${engineEsc(p.warrantyTerms ?? "")}</div>
            </div>
            <div class="quote-term-card">
              <div class="quote-term-label">DELIVERY:</div>
              <div class="quote-term-value">${engineEsc(p.deliveryTerms ?? "")}</div>
            </div>
            <div class="quote-term-card" style="grid-column: 1 / span 2;">
              <div class="quote-term-label">TAXES &amp; DUTIES:</div>
              <div class="quote-term-value">${engineEsc(p.taxTerms ?? "")}</div>
            </div>
          </div>
          <div class="quote-exemption">${engineEsc(p.exemptionNote ?? "")}</div>
          <div class="quote-footer-title">${engineEsc(p.footerTitle ?? "")}</div>
          <div class="quote-footer-subtitle">${engineEsc(p.footerSubtitle ?? "")}</div>
          <div class="quote-computer-note">THIS IS A COMPUTER GENERATED DOCUMENT AND DOES NOT REQUIRE ANY SIGN OR STAMP</div>
        </div>
      </div>
    `;
  }),
  "delivery-day-a4": makeTemplate("delivery-day-a4", "A4", A4_CANVAS.width, A4_CANVAS.height, (p, s) => {
    const rows = Array.isArray(p.rows) ? p.rows : [];
    const summaryRows = Array.isArray(p.summaryRows) ? p.summaryRows : [];
    const detailRows = rows
      .map(
        (row: any, index: number) => `
          <tr>
            <td>${index + 1}</td>
            <td>${engineEsc(row.doNumber ?? "")}</td>
            <td>${engineEsc(row.poNumber ?? "")}</td>
            <td>${engineEsc(row.model ?? "")}</td>
            <td>${engineEsc(row.color ?? "")}</td>
            <td>${engineEsc(row.engineNumber ?? "")}</td>
            <td>${engineEsc(row.chassisNumber ?? "")}</td>
          </tr>
        `,
      )
      .join("");
    const groupedRows = summaryRows
      .map(
        (row: any) => `
          <tr>
            <td>${engineEsc(row.model ?? "")}</td>
            <td class="num">${engineEsc(row.units ?? "")}</td>
          </tr>
        `,
      )
      .join("");
    return `
      <div class="print-page delivery-page">
        <style>
          .delivery-page { padding: 42px 48px; box-sizing: border-box; font-family: Arial, Helvetica, sans-serif; color: #111827; }
          .delivery-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 18px; }
          .delivery-brand { font-size: 28px; font-weight: 700; color: #163a8a; }
          .delivery-sub { font-size: 11px; color: #4b5563; margin-top: 8px; line-height: 1.45; }
          .delivery-box { border: 2px solid #1f2937; min-width: 250px; }
          .delivery-box-row { display: flex; justify-content: space-between; gap: 12px; padding: 8px 12px; border-bottom: 2px solid #1f2937; font-size: 12px; }
          .delivery-box-row:last-child { border-bottom: none; }
          .delivery-title { text-align: center; font-size: 20px; font-weight: 700; margin: 16px 0 8px; }
          .delivery-note { text-align: center; font-size: 13px; color: #4b5563; margin-bottom: 16px; }
          .delivery-table, .delivery-summary { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 18px; }
          .delivery-table th, .delivery-table td, .delivery-summary th, .delivery-summary td { border: 1px solid #1f2937; padding: 7px 8px; }
          .delivery-table thead th, .delivery-summary thead th { background: #eef2ff; font-weight: 700; }
          .delivery-summary-wrap { display: grid; grid-template-columns: 1.3fr 0.7fr; gap: 18px; margin-top: 14px; }
          .delivery-section-title { font-size: 13px; font-weight: 700; margin: 0 0 8px; }
          .num { text-align: right; }
          .delivery-signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px; margin-top: 42px; }
          .delivery-sign-line { border-top: 1px solid #1f2937; padding-top: 8px; text-align: center; font-size: 12px; }
        </style>
        <div class="delivery-head">
          <div>
            <div class="delivery-brand">${engineEsc(s.businessName)}</div>
            <div class="delivery-sub">${engineEsc(s.address)}<br/>${engineEsc(s.phone)}</div>
          </div>
          <div class="delivery-box">
            <div class="delivery-box-row"><strong>DELIVERY DATE</strong><span>${engineEsc(p.dateLabel ?? "")}</span></div>
            <div class="delivery-box-row"><strong>DELIVERY ORDERS</strong><span>${engineEsc(p.deliveryOrderCount ?? "")}</span></div>
            <div class="delivery-box-row"><strong>UNITS RECEIVED</strong><span>${engineEsc(p.totalUnits ?? "")}</span></div>
          </div>
        </div>
        <div class="delivery-title">DELIVERIES RECEIVED</div>
        <div class="delivery-note">PRINT THIS DAILY INWARD SHEET FOR STORE AND ADMIN SIGN-OFF.</div>
        <table class="delivery-table">
          <thead>
            <tr>
              <th style="width:50px">SR</th>
              <th style="width:100px">DO NO.</th>
              <th style="width:100px">PO NO.</th>
              <th>MODEL</th>
              <th style="width:80px">COLOR</th>
              <th style="width:150px">ENGINE NO.</th>
              <th style="width:170px">CHASSIS NO.</th>
            </tr>
          </thead>
          <tbody>${detailRows}</tbody>
        </table>
        <div class="delivery-summary-wrap">
          <div>
            <div class="delivery-section-title">UNIT-WISE MODEL SUMMARY</div>
            <table class="delivery-summary">
              <thead>
                <tr><th>MODEL</th><th style="width:120px">UNITS</th></tr>
              </thead>
              <tbody>${groupedRows}</tbody>
            </table>
          </div>
          <div>
            <div class="delivery-section-title">CHECKLIST</div>
            <table class="delivery-summary">
              <tbody>
                <tr><td>[ ] ENGINE NUMBERS VERIFIED</td></tr>
                <tr><td>[ ] CHASSIS NUMBERS VERIFIED</td></tr>
                <tr><td>[ ] MODEL COUNTS VERIFIED</td></tr>
                <tr><td>[ ] STOCK ENTRY COMPLETED</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="delivery-signatures">
          <div class="delivery-sign-line">PREPARED BY</div>
          <div class="delivery-sign-line">STORE INCHARGE</div>
          <div class="delivery-sign-line">ADMIN APPROVAL</div>
        </div>
      </div>
    `;
  }),
};

let browserInstance: Promise<any> | null = null;
const PDF_CACHE_TTL_MS = 5 * 60 * 1000;
const pdfRenderCache = new Map<string, { expiresAt: number; buffer: Buffer }>();
const PDF_RENDER_CACHE_VERSION = "2026-04-23-legal-prints-v1";

function getCachedPdf(cacheKey: string) {
  const now = Date.now();
  for (const [key, entry] of pdfRenderCache.entries()) {
    if (entry.expiresAt <= now) {
      pdfRenderCache.delete(key);
    }
  }
  const cached = pdfRenderCache.get(cacheKey);
  if (!cached || cached.expiresAt <= now) {
    pdfRenderCache.delete(cacheKey);
    return null;
  }
  return Buffer.from(cached.buffer);
}

function setCachedPdf(cacheKey: string, buffer: Buffer) {
  pdfRenderCache.set(cacheKey, {
    expiresAt: Date.now() + PDF_CACHE_TTL_MS,
    buffer: Buffer.from(buffer),
  });
}

function createPdfCacheKey(parts: Array<string | number | boolean | null | undefined>) {
  return createHash("sha1")
    .update([PDF_RENDER_CACHE_VERSION, ...parts.map((part) => String(part ?? ""))].join("|"))
    .digest("hex");
}

async function getBrowser() {
  if (!browserInstance) {
    const candidates = [
      process.env.CHROME_EXECUTABLE_PATH,
      process.env.PUPPETEER_EXECUTABLE_PATH,
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      `${process.env.HOME ?? ""}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    ].filter(Boolean) as string[];
    const executablePath = candidates.find((x) => fs.existsSync(x));
    const launchOptions = {
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    };

    browserInstance = (async () => {
      try {
        if (executablePath) {
          return await puppeteer.launch({
            ...launchOptions,
            executablePath,
          });
        }

        return await puppeteer.launch({
          ...launchOptions,
          channel: "chrome",
        });
      } catch (error) {
        browserInstance = null;
        const detail = error instanceof Error && error.message.trim() ? ` ${error.message.trim()}` : "";
        throw new Error(
          `PDF browser is not available. Install Google Chrome or set CHROME_EXECUTABLE_PATH / PUPPETEER_EXECUTABLE_PATH.${detail}`,
        );
      }
    })();
  }
  return browserInstance;
}

void getBrowser().catch(() => {
  browserInstance = null;
});

export async function resolveTenantPrintSettings(prisma: any): Promise<TenantPrintSettings> {
  const fallback: TenantPrintSettings = {
    businessName: BUSINESS_NAME,
    address: BUSINESS_ADDRESS,
    phone: BUSINESS_CONTACT,
    businessEmail: BUSINESS_EMAIL,
    invoiceFooter: process.env.PRINT_INVOICE_FOOTER ?? "Thank you for your business",
    terms: process.env.PRINT_TERMS ?? "All sales subject to policy",
    logoUrl: BUSINESS_LOGO_URL,
  };
  try {
    let rows;
    try {
      rows = await prisma.$queryRawUnsafe(`SELECT "businessName", "address", "phone", "email", "invoiceFooter", "terms", "logoUrl" FROM "TenantSettings" ORDER BY "updatedAt" DESC LIMIT 1`);
    } catch {
      rows = await prisma.$queryRawUnsafe(`SELECT "businessName", "address", "phone", "invoiceFooter", "terms", "logoUrl" FROM "TenantSettings" ORDER BY "updatedAt" DESC LIMIT 1`);
    }
    const first = Array.isArray(rows) ? rows[0] : null;
    if (!first) return fallback;
    return {
      businessName: first.businessName ?? fallback.businessName,
      address: first.address ?? fallback.address,
      phone: sanitizeBusinessContact(first.phone ?? fallback.phone),
      businessEmail: first.email ?? fallback.businessEmail,
      invoiceFooter: first.invoiceFooter ?? fallback.invoiceFooter,
      terms: first.terms ?? fallback.terms,
      logoUrl: String(first.logoUrl ?? "").trim() || fallback.logoUrl,
    };
  } catch {
    return fallback;
  }
}

export async function listReceiptVoucherTemplateRecords(prisma: any): Promise<ReceiptVoucherTemplateRecord[]> {
  const defaults = RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS.map((definition) => buildReceiptVoucherTemplateRecord(definition));
  try {
    const rows = typeof prisma?.printTemplate?.findMany === "function"
      ? await prisma.printTemplate.findMany({
          where: { templateKey: { in: defaults.map((item) => item.templateKey) } },
          orderBy: { name: "asc" },
        })
      : [];
    const rowMap = new Map((Array.isArray(rows) ? rows : []).map((row: any) => [String(row.templateKey), row]));
    return defaults.map((item) => {
      const stored = rowMap.get(item.templateKey);
      if (!stored) return item;
      return buildReceiptVoucherTemplateRecord(
        { templateKey: item.templateKey, name: item.name, entityTypes: item.entityTypes },
        {
          name: stored.name,
          entityTypes: stored.entityTypes,
          pageSize: stored.pageSize,
          canvasWidth: stored.canvasWidth,
          canvasHeight: stored.canvasHeight,
          active: stored.active,
          config: stored.config,
        },
      );
    });
  } catch {
    return defaults;
  }
}

export async function resolveReceiptVoucherTemplateRecord(prisma: any, templateKey: string): Promise<ReceiptVoucherTemplateRecord> {
  const fallback = defaultReceiptVoucherTemplateRecord(templateKey) ?? buildReceiptVoucherTemplateRecord({ templateKey, name: templateKey, entityTypes: [] });
  try {
    if (typeof prisma?.printTemplate?.findUnique !== "function") return fallback;
    const stored = await prisma.printTemplate.findUnique({ where: { templateKey } });
    if (!stored) return fallback;
    return buildReceiptVoucherTemplateRecord(
      { templateKey: fallback.templateKey, name: fallback.name, entityTypes: fallback.entityTypes },
      {
        name: stored.name,
        entityTypes: stored.entityTypes,
        pageSize: stored.pageSize,
        canvasWidth: stored.canvasWidth,
        canvasHeight: stored.canvasHeight,
        active: stored.active,
        config: stored.config,
      },
    );
  } catch {
    return fallback;
  }
}

export function receiptVoucherTemplateExists(templateKey: string) {
  return Boolean(defaultReceiptVoucherTemplateRecord(templateKey));
}

export function availableReceiptVoucherTemplateKeys() {
  return RECEIPT_VOUCHER_TEMPLATE_DEFINITIONS.map((item) => item.templateKey);
}

async function renderPdfFromHtml(html: string, pageSize: ReceiptVoucherTemplatePageSize, canvasWidth?: number | null, canvasHeight?: number | null, pageOrientation: "portrait" | "landscape" = "portrait") {
  const cacheKey = createPdfCacheKey(["receipt", pageSize, canvasWidth, canvasHeight, pageOrientation, html]);
  const cached = getCachedPdf(cacheKey);
  if (cached) {
    return cached;
  }
  const browser = await getBrowser();
  const page = await browser.newPage();
  const metrics = resolveReceiptVoucherPageMetrics(pageSize, canvasWidth, canvasHeight, pageOrientation);
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  const pdf = await page.pdf({
    format: metrics.pdfFormat,
    width: pageSize === "CUSTOM" ? `${metrics.canvasWidth}px` : undefined,
    height: pageSize === "CUSTOM" ? `${metrics.canvasHeight}px` : undefined,
    landscape: metrics.landscape,
    printBackground: true,
    preferCSSPageSize: true,
    margin: { top: "0", right: "0", bottom: "0", left: "0" },
    scale: 1,
    displayHeaderFooter: false,
  });
  await page.close();
  const buffer = Buffer.from(pdf);
  setCachedPdf(cacheKey, buffer);
  return buffer;
}

export async function buildReceiptVoucherPdf(payload: ReceiptVoucherPayload, settings: TenantPrintSettings, template?: Partial<ReceiptVoucherTemplateRecord> | null) {
  const record = template
    ? buildReceiptVoucherTemplateRecord({ templateKey: template.templateKey ?? "preview", name: template.name ?? "Preview", entityTypes: template.entityTypes ?? [] }, template)
    : buildReceiptVoucherTemplateRecord({ templateKey: "receipt-voucher", name: "Receipt Voucher", entityTypes: [] });
  const html = renderReceiptVoucherPreviewHtml(payload, settings, record);
  return renderPdfFromHtml(html, record.pageSize, record.canvasWidth, record.canvasHeight, record.config.pageOrientation ?? "portrait");
}

export async function generateTemplatePdf(templateId: PrintTemplateId, payload: any, settings: TenantPrintSettings) {
  const template = templateRegistry[templateId];
  if (!template) throw new Error(`Unknown template: ${templateId}`);
  const html = template.render(payload, settings);
  const cacheKey = createPdfCacheKey(["template", templateId, html]);
  const cached = getCachedPdf(cacheKey);
  if (cached) {
    return cached;
  }
  const browser = await getBrowser();
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  const pdf = await page.pdf({
    format: template.pageSize === "A5" ? "A5" : template.pageSize === "A4" ? "A4" : "Letter",
    printBackground: true,
    preferCSSPageSize: true,
    margin: { top: "0", right: "0", bottom: "0", left: "0" },
    scale: 1,
    displayHeaderFooter: false,
  });
  await page.close();
  const buffer = Buffer.from(pdf);
  setCachedPdf(cacheKey, buffer);
  return buffer;
}
