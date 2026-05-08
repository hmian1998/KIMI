-- CreateTable
CREATE TABLE "ExpenseEntry" (
    "id" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DVRSVendorPayable" (
    "id" TEXT NOT NULL,
    "dvrsRecordId" TEXT NOT NULL,
    "vendor" TEXT NOT NULL,
    "costAmount" DECIMAL(12,2) NOT NULL,
    "paidAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "date" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DVRSVendorPayable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyBook" (
    "id" TEXT NOT NULL,
    "businessDate" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'WORKING',
    "notes" TEXT,
    "openingCash" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingMMM" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingSMH" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingAtlas" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingCreditAdvance" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingWorkshop" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "openingDVRS" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyBook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DailyVoucherEntry" (
    "id" TEXT NOT NULL,
    "voucherNumber" TEXT NOT NULL,
    "dayBookId" TEXT NOT NULL,
    "section" TEXT NOT NULL,
    "entryType" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "counterparty" TEXT,
    "category" TEXT,
    "description" TEXT NOT NULL,
    "amountIn" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountOut" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "quantity" INTEGER,
    "modelId" TEXT,
    "paymentMethod" "PaymentMethod",
    "referenceNumber" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyVoucherEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DailyBook_businessDate_key" ON "DailyBook"("businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "DailyVoucherEntry_voucherNumber_key" ON "DailyVoucherEntry"("voucherNumber");

-- AddForeignKey
ALTER TABLE "DVRSVendorPayable" ADD CONSTRAINT "DVRSVendorPayable_dvrsRecordId_fkey" FOREIGN KEY ("dvrsRecordId") REFERENCES "DVRSRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyVoucherEntry" ADD CONSTRAINT "DailyVoucherEntry_dayBookId_fkey" FOREIGN KEY ("dayBookId") REFERENCES "DailyBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyVoucherEntry" ADD CONSTRAINT "DailyVoucherEntry_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "MotorcycleModel"("id") ON DELETE SET NULL ON UPDATE CASCADE;
