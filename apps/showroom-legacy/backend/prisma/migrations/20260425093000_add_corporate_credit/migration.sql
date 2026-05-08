-- CreateEnum
CREATE TYPE "CorporateUnitStatus" AS ENUM ('DELIVERED_TO_DEALERSHIP', 'ALLOCATED', 'DISPATCHED', 'DELIVERED_TO_CUSTOMER');

-- CreateEnum
CREATE TYPE "CorporateCreditSource" AS ENUM ('SHOWROOM', 'ATLAS_HONDA', 'BOTH');

-- CreateEnum
CREATE TYPE "CorporatePaymentMode" AS ENUM ('STANDARD', 'APPROVED_CREDIT');

-- CreateEnum
CREATE TYPE "CorporateInvoiceStatus" AS ENUM ('ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE');

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "expectedDeliveryFrom" TIMESTAMP(3),
ADD COLUMN     "expectedDeliveryTo" TIMESTAMP(3),
ALTER COLUMN "advanceAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "totalAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "remainingAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "BookingItem" ALTER COLUMN "unitPrice" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Cheque" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "CorporateAccount" ADD COLUMN     "approvedCreditDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "approvedCreditEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approvedCreditLimit" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "creditSource" "CorporateCreditSource" NOT NULL DEFAULT 'BOTH',
ADD COLUMN     "reminderLeadDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "riskNotes" TEXT;

-- AlterTable
ALTER TABLE "CorporateSale" ADD COLUMN     "approvedCreditDays" INTEGER,
ADD COLUMN     "approvedCreditLimit" DECIMAL(65,30),
ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "creditSource" "CorporateCreditSource",
ADD COLUMN     "discount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "paymentMode" "CorporatePaymentMode" NOT NULL DEFAULT 'STANDARD';

-- AlterTable
ALTER TABLE "DVRSCharge" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DVRSChargeMaster" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DVRSRecord" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "assignedNumber" TEXT,
ADD COLUMN     "createdBy" TEXT,
ALTER COLUMN "totalCharges" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "paidAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "remainingAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DVRSVendorPayable" ALTER COLUMN "costAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "paidAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DailyBook" ALTER COLUMN "openingCash" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingMMM" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingSMH" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingAtlas" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingCreditAdvance" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingWorkshop" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "openingDVRS" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DailyVoucherEntry" ALTER COLUMN "amountIn" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "amountOut" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "DeliveryOrder" ADD COLUMN     "createdBy" TEXT;

-- AlterTable
ALTER TABLE "ExpenseEntry" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Guarantor" ADD COLUMN     "homeAddress" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "workAddress" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "InstallmentApplication" ADD COLUMN     "advanceAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "allocatedAt" TIMESTAMP(3),
ADD COLUMN     "allocatedUnitId" TEXT,
ADD COLUMN     "balanceAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "cashPrice" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "contractTotalAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "formFeeAmount" DECIMAL(65,30) NOT NULL DEFAULT 1500,
ADD COLUMN     "interestAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "ledgerCreatedAt" TIMESTAMP(3),
ADD COLUMN     "monthlyInstallmentAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "salesInvoiceId" TEXT,
ADD COLUMN     "tenureMonths" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "InstallmentPlan" ADD COLUMN     "formFee" DECIMAL(65,30) NOT NULL DEFAULT 1500,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "planName" TEXT,
ALTER COLUMN "advanceAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "monthlyInstallmentAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "processingFee" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "lateFee" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "InstallmentSchedule" ADD COLUMN     "installmentNo" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "paidAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Instrument" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "MotorcycleModel" ALTER COLUMN "salePrice" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "costPrice" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "installmentApplicationId" TEXT,
ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "PurchaseOrder" ADD COLUMN     "createdBy" TEXT,
ADD COLUMN     "fundingType" TEXT NOT NULL DEFAULT 'Cash',
ADD COLUMN     "stcAdvancePayable" DECIMAL(65,30),
ADD COLUMN     "stcDownPayment" DECIMAL(65,30),
ADD COLUMN     "stcDueDay" INTEGER DEFAULT 15,
ADD COLUMN     "stcEnabledAt" TIMESTAMP(3),
ADD COLUMN     "stcFinancedPrincipal" DECIMAL(65,30),
ADD COLUMN     "stcLockReason" TEXT,
ADD COLUMN     "stcLockedAt" TIMESTAMP(3),
ADD COLUMN     "stcMarkupAmount" DECIMAL(65,30),
ADD COLUMN     "stcMonthlyInstallment" DECIMAL(65,30),
ADD COLUMN     "stcStatus" TEXT,
ADD COLUMN     "stcTenureMonths" INTEGER,
ADD COLUMN     "stcTotalValue" DECIMAL(65,30),
ALTER COLUMN "totalAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Receivable" ALTER COLUMN "totalDue" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "SalesInvoice" ADD COLUMN     "createdBy" TEXT,
ALTER COLUMN "subtotal" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "discount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "paidAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "remainingAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "SalesInvoiceItem" ALTER COLUMN "unitPrice" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "SecondHandExpense" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "SecondHandPurchase" ADD COLUMN     "createdBy" TEXT,
ALTER COLUMN "purchasePrice" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "totalCost" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "SecondHandSale" ADD COLUMN     "createdBy" TEXT,
ALTER COLUMN "saleAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "paidAmount" SET DATA TYPE DECIMAL(65,30),
ALTER COLUMN "remainingAmount" SET DATA TYPE DECIMAL(65,30);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "featureAccess" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "username" TEXT;

-- CreateTable
CREATE TABLE "Quotation" (
    "id" TEXT NOT NULL,
    "quotationNumber" TEXT NOT NULL,
    "referenceNumber" TEXT,
    "quotationDate" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3),
    "corporateAccountId" TEXT,
    "customerId" TEXT,
    "recipientLine1" TEXT NOT NULL,
    "recipientLine2" TEXT,
    "recipientLine3" TEXT,
    "recipientLine4" TEXT,
    "recipientCity" TEXT,
    "introText" TEXT,
    "paymentTerms" TEXT,
    "deliveryTerms" TEXT,
    "warrantyTerms" TEXT,
    "taxTerms" TEXT,
    "exemptionNote" TEXT,
    "footerTitle" TEXT,
    "footerSubtitle" TEXT,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Quotation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuotationItem" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "modelLabel" TEXT NOT NULL,
    "colorLabel" TEXT,
    "unitPrice" DECIMAL(65,30) NOT NULL,
    "salesTax" DECIMAL(65,30) NOT NULL,
    "nevLevy" DECIMAL(65,30) NOT NULL,
    "totalPrice" DECIMAL(65,30) NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(65,30) NOT NULL,

    CONSTRAINT "QuotationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporateDeliveryOrder" (
    "id" TEXT NOT NULL,
    "corporateSaleId" TEXT NOT NULL,
    "doNumber" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorporateDeliveryOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporateSaleUnit" (
    "id" TEXT NOT NULL,
    "corporateSaleId" TEXT NOT NULL,
    "corporateSaleItemId" TEXT NOT NULL,
    "deliveryOrderId" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "color" TEXT,
    "engineNumber" TEXT NOT NULL,
    "chassisNumber" TEXT NOT NULL,
    "status" "CorporateUnitStatus" NOT NULL DEFAULT 'DELIVERED_TO_DEALERSHIP',
    "corporateInvoiceId" TEXT,
    "allocatedAt" TIMESTAMP(3),
    "dispatchedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "dispatchReference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorporateSaleUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporateInvoice" (
    "id" TEXT NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "corporateSaleId" TEXT NOT NULL,
    "corporateAccountId" TEXT NOT NULL,
    "invoiceDate" TIMESTAMP(3) NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "grossAmount" DECIMAL(65,30) NOT NULL,
    "discountAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(65,30) NOT NULL,
    "paidAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "outstandingAmount" DECIMAL(65,30) NOT NULL,
    "status" "CorporateInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "creditDays" INTEGER NOT NULL DEFAULT 30,
    "creditSource" "CorporateCreditSource",
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorporateInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CorporatePayment" (
    "id" TEXT NOT NULL,
    "transactionId" TEXT NOT NULL,
    "corporateAccountId" TEXT NOT NULL,
    "corporateSaleId" TEXT,
    "corporateInvoiceId" TEXT,
    "amount" DECIMAL(65,30) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "referenceNumber" TEXT,
    "bankName" TEXT,
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CorporatePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InstallmentLedgerEntry" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entryType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "debit" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "credit" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "balanceAfter" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "referenceNumber" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InstallmentLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "STCSchedule" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "installmentNo" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "paidAmount" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "STCSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "STCPayment" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT NOT NULL,
    "paymentDate" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(65,30) NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "STCPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "STCAuditLog" (
    "id" TEXT NOT NULL,
    "purchaseOrderId" TEXT,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "oldValue" JSONB,
    "newValue" JSONB,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "STCAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrintTemplate" (
    "id" TEXT NOT NULL,
    "templateKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "entityTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pageSize" TEXT NOT NULL DEFAULT 'A4',
    "canvasWidth" INTEGER,
    "canvasHeight" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "config" JSONB NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrintTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Quotation_quotationNumber_key" ON "Quotation"("quotationNumber");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateSaleUnit_engineNumber_key" ON "CorporateSaleUnit"("engineNumber");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateSaleUnit_chassisNumber_key" ON "CorporateSaleUnit"("chassisNumber");

-- CreateIndex
CREATE UNIQUE INDEX "CorporateInvoice_invoiceNumber_key" ON "CorporateInvoice"("invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "CorporatePayment_transactionId_key" ON "CorporatePayment"("transactionId");

-- CreateIndex
CREATE UNIQUE INDEX "PrintTemplate_templateKey_key" ON "PrintTemplate"("templateKey");

-- CreateIndex
CREATE UNIQUE INDEX "InstallmentApplication_allocatedUnitId_key" ON "InstallmentApplication"("allocatedUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "InstallmentApplication_salesInvoiceId_key" ON "InstallmentApplication"("salesInvoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_corporateAccountId_fkey" FOREIGN KEY ("corporateAccountId") REFERENCES "CorporateAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quotation" ADD CONSTRAINT "Quotation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuotationItem" ADD CONSTRAINT "QuotationItem_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_installmentApplicationId_fkey" FOREIGN KEY ("installmentApplicationId") REFERENCES "InstallmentApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateDeliveryOrder" ADD CONSTRAINT "CorporateDeliveryOrder_corporateSaleId_fkey" FOREIGN KEY ("corporateSaleId") REFERENCES "CorporateSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateSaleUnit" ADD CONSTRAINT "CorporateSaleUnit_corporateSaleId_fkey" FOREIGN KEY ("corporateSaleId") REFERENCES "CorporateSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateSaleUnit" ADD CONSTRAINT "CorporateSaleUnit_corporateSaleItemId_fkey" FOREIGN KEY ("corporateSaleItemId") REFERENCES "CorporateSaleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateSaleUnit" ADD CONSTRAINT "CorporateSaleUnit_deliveryOrderId_fkey" FOREIGN KEY ("deliveryOrderId") REFERENCES "CorporateDeliveryOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateSaleUnit" ADD CONSTRAINT "CorporateSaleUnit_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "MotorcycleModel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateSaleUnit" ADD CONSTRAINT "CorporateSaleUnit_corporateInvoiceId_fkey" FOREIGN KEY ("corporateInvoiceId") REFERENCES "CorporateInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateInvoice" ADD CONSTRAINT "CorporateInvoice_corporateSaleId_fkey" FOREIGN KEY ("corporateSaleId") REFERENCES "CorporateSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporateInvoice" ADD CONSTRAINT "CorporateInvoice_corporateAccountId_fkey" FOREIGN KEY ("corporateAccountId") REFERENCES "CorporateAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporatePayment" ADD CONSTRAINT "CorporatePayment_corporateAccountId_fkey" FOREIGN KEY ("corporateAccountId") REFERENCES "CorporateAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporatePayment" ADD CONSTRAINT "CorporatePayment_corporateSaleId_fkey" FOREIGN KEY ("corporateSaleId") REFERENCES "CorporateSale"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CorporatePayment" ADD CONSTRAINT "CorporatePayment_corporateInvoiceId_fkey" FOREIGN KEY ("corporateInvoiceId") REFERENCES "CorporateInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstallmentApplication" ADD CONSTRAINT "InstallmentApplication_allocatedUnitId_fkey" FOREIGN KEY ("allocatedUnitId") REFERENCES "MotorcycleUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstallmentApplication" ADD CONSTRAINT "InstallmentApplication_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "SalesInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InstallmentLedgerEntry" ADD CONSTRAINT "InstallmentLedgerEntry_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "InstallmentApplication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "STCSchedule" ADD CONSTRAINT "STCSchedule_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "STCPayment" ADD CONSTRAINT "STCPayment_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
