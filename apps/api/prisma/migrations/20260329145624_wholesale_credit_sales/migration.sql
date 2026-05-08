DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SalePricingMode') THEN
    CREATE TYPE "SalePricingMode" AS ENUM ('RETAIL', 'WHOLESALE');
  END IF;
END $$;

ALTER TABLE "Part"
  ADD COLUMN IF NOT EXISTS "wholesalePrice" DECIMAL(12,2);

UPDATE "Part"
SET "wholesalePrice" = "salePrice"
WHERE "wholesalePrice" IS NULL;

ALTER TABLE "Part"
  ALTER COLUMN "wholesalePrice" SET NOT NULL;

ALTER TABLE "Sale"
  ADD COLUMN IF NOT EXISTS "pricingMode" "SalePricingMode" NOT NULL DEFAULT 'RETAIL';

CREATE TABLE IF NOT EXISTS "SalePayment" (
  "id" TEXT NOT NULL,
  "saleId" TEXT NOT NULL,
  "voucherNo" TEXT NOT NULL,
  "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "amount" DECIMAL(12,2) NOT NULL,
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SalePayment_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'SalePayment_saleId_fkey'
  ) THEN
    ALTER TABLE "SalePayment"
      ADD CONSTRAINT "SalePayment_saleId_fkey"
      FOREIGN KEY ("saleId") REFERENCES "Sale"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'SalePayment_createdById_fkey'
  ) THEN
    ALTER TABLE "SalePayment"
      ADD CONSTRAINT "SalePayment_createdById_fkey"
      FOREIGN KEY ("createdById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "SalePayment_voucherNo_key"
  ON "SalePayment"("voucherNo");

CREATE INDEX IF NOT EXISTS "SalePayment_saleId_paymentDate_idx"
  ON "SalePayment"("saleId", "paymentDate");
