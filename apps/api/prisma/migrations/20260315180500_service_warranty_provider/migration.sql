-- Add warranty provider source for service line items and warranties
ALTER TABLE "ServiceJobItem"
  ADD COLUMN "warrantyProvider" TEXT;

ALTER TABLE "Warranty"
  ADD COLUMN "warrantyProvider" TEXT;
