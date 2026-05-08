-- Add per-issued-line warranty opt-in fields for service job items
ALTER TABLE "ServiceJobItem"
  ADD COLUMN "warrantySelected" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "warrantyMonths" INTEGER NOT NULL DEFAULT 0;
