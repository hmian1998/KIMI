DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ShowroomRecordType') THEN
    CREATE TYPE "ShowroomRecordType" AS ENUM (
      'MODEL_MASTER',
      'CUSTOMER',
      'INVENTORY_UNIT',
      'PURCHASE_ORDER',
      'DELIVERY_ORDER',
      'BOOKING',
      'POS_SALE',
      'PAYMENT',
      'RECEIVABLE',
      'EXPENSE',
      'DAILY_BOOK',
      'DAILY_VOUCHER',
      'QUOTATION',
      'CORPORATE_SALE',
      'CORPORATE_INVOICE',
      'INSTALLMENT_CASE',
      'DVRS_CASE',
      'SECOND_HAND_PURCHASE',
      'SECOND_HAND_SALE',
      'PRINT_TEMPLATE',
      'REPORT_SNAPSHOT',
      'SETTING_CHANGE'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ShowroomVoucherStatus') THEN
    CREATE TYPE "ShowroomVoucherStatus" AS ENUM ('DRAFT', 'POSTED', 'VOID');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "ShowroomWorkflowRecord" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "recordType" "ShowroomRecordType" NOT NULL,
  "recordNo" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "partyName" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "amountTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "recordDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "notes" TEXT,
  "createdById" TEXT,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShowroomWorkflowRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ShowroomFinancialVoucher" (
  "id" TEXT NOT NULL,
  "shopId" TEXT NOT NULL,
  "voucherNo" TEXT NOT NULL,
  "voucherDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "source" "ShowroomRecordType",
  "sourceId" TEXT,
  "narration" TEXT NOT NULL,
  "status" "ShowroomVoucherStatus" NOT NULL DEFAULT 'DRAFT',
  "totalDebit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "totalCredit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "postedById" TEXT,
  "postedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShowroomFinancialVoucher_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ShowroomFinancialVoucherLine" (
  "id" TEXT NOT NULL,
  "voucherId" TEXT NOT NULL,
  "accountCode" TEXT NOT NULL,
  "accountName" TEXT NOT NULL,
  "debit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "credit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "memo" TEXT,
  CONSTRAINT "ShowroomFinancialVoucherLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ShowroomWorkflowRecord_shopId_recordType_recordNo_key"
  ON "ShowroomWorkflowRecord"("shopId", "recordType", "recordNo");
CREATE INDEX IF NOT EXISTS "ShowroomWorkflowRecord_shopId_recordType_recordDate_idx"
  ON "ShowroomWorkflowRecord"("shopId", "recordType", "recordDate");
CREATE INDEX IF NOT EXISTS "ShowroomWorkflowRecord_shopId_status_recordDate_idx"
  ON "ShowroomWorkflowRecord"("shopId", "status", "recordDate");

CREATE UNIQUE INDEX IF NOT EXISTS "ShowroomFinancialVoucher_shopId_voucherNo_key"
  ON "ShowroomFinancialVoucher"("shopId", "voucherNo");
CREATE INDEX IF NOT EXISTS "ShowroomFinancialVoucher_shopId_voucherDate_idx"
  ON "ShowroomFinancialVoucher"("shopId", "voucherDate");
CREATE INDEX IF NOT EXISTS "ShowroomFinancialVoucher_shopId_status_voucherDate_idx"
  ON "ShowroomFinancialVoucher"("shopId", "status", "voucherDate");
CREATE INDEX IF NOT EXISTS "ShowroomFinancialVoucherLine_voucherId_idx"
  ON "ShowroomFinancialVoucherLine"("voucherId");
CREATE INDEX IF NOT EXISTS "ShowroomFinancialVoucherLine_accountCode_idx"
  ON "ShowroomFinancialVoucherLine"("accountCode");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ShowroomFinancialVoucherLine_voucherId_fkey'
  ) THEN
    ALTER TABLE "ShowroomFinancialVoucherLine"
      ADD CONSTRAINT "ShowroomFinancialVoucherLine_voucherId_fkey"
      FOREIGN KEY ("voucherId") REFERENCES "ShowroomFinancialVoucher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
