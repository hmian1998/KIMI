-- AlterTable
ALTER TABLE "InterShopRequestItem"
ADD COLUMN IF NOT EXISTS "quantityReturned" INTEGER NOT NULL DEFAULT 0;
