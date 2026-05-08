DO $$
BEGIN
  ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'SUBMITTED';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TYPE "PurchaseOrderStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TYPE "InventoryTxnType" ADD VALUE IF NOT EXISTS 'PURCHASE_RECEIVE';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PurchasePaymentStatus') THEN
    CREATE TYPE "PurchasePaymentStatus" AS ENUM ('UNPAID', 'PARTIAL', 'PAID', 'OVERPAID');
  END IF;
END $$;

ALTER TABLE "PurchaseOrder"
  ADD COLUMN IF NOT EXISTS "ahlOrderNo" TEXT,
  ADD COLUMN IF NOT EXISTS "paymentMethod" TEXT,
  ADD COLUMN IF NOT EXISTS "prepaymentAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "paymentStatus" "PurchasePaymentStatus" NOT NULL DEFAULT 'UNPAID',
  ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "submittedById" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseOrder_submittedById_fkey'
  ) THEN
    ALTER TABLE "PurchaseOrder"
      ADD CONSTRAINT "PurchaseOrder_submittedById_fkey"
      FOREIGN KEY ("submittedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "PurchaseDelivery" (
  "id" TEXT NOT NULL,
  "purchaseOrderId" TEXT NOT NULL,
  "doNo" TEXT NOT NULL,
  "notes" TEXT,
  "totalReceivedQty" INTEGER NOT NULL DEFAULT 0,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "receivedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PurchaseDelivery_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "PurchaseDeliveryItem" (
  "id" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "purchaseOrderItemId" TEXT NOT NULL,
  "partId" TEXT NOT NULL,
  "receivedQty" INTEGER NOT NULL,
  CONSTRAINT "PurchaseDeliveryItem_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseDelivery_purchaseOrderId_fkey'
  ) THEN
    ALTER TABLE "PurchaseDelivery"
      ADD CONSTRAINT "PurchaseDelivery_purchaseOrderId_fkey"
      FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseDelivery_receivedById_fkey'
  ) THEN
    ALTER TABLE "PurchaseDelivery"
      ADD CONSTRAINT "PurchaseDelivery_receivedById_fkey"
      FOREIGN KEY ("receivedById") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseDeliveryItem_deliveryId_fkey'
  ) THEN
    ALTER TABLE "PurchaseDeliveryItem"
      ADD CONSTRAINT "PurchaseDeliveryItem_deliveryId_fkey"
      FOREIGN KEY ("deliveryId") REFERENCES "PurchaseDelivery"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseDeliveryItem_purchaseOrderItemId_fkey'
  ) THEN
    ALTER TABLE "PurchaseDeliveryItem"
      ADD CONSTRAINT "PurchaseDeliveryItem_purchaseOrderItemId_fkey"
      FOREIGN KEY ("purchaseOrderItemId") REFERENCES "PurchaseOrderItem"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'PurchaseDeliveryItem_partId_fkey'
  ) THEN
    ALTER TABLE "PurchaseDeliveryItem"
      ADD CONSTRAINT "PurchaseDeliveryItem_partId_fkey"
      FOREIGN KEY ("partId") REFERENCES "Part"("id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "PurchaseDelivery_purchaseOrderId_doNo_key"
  ON "PurchaseDelivery"("purchaseOrderId", "doNo");

CREATE INDEX IF NOT EXISTS "PurchaseDelivery_receivedAt_idx"
  ON "PurchaseDelivery"("receivedAt");

CREATE INDEX IF NOT EXISTS "PurchaseDeliveryItem_deliveryId_idx"
  ON "PurchaseDeliveryItem"("deliveryId");

CREATE INDEX IF NOT EXISTS "PurchaseDeliveryItem_purchaseOrderItemId_idx"
  ON "PurchaseDeliveryItem"("purchaseOrderItemId");

CREATE INDEX IF NOT EXISTS "PurchaseDeliveryItem_partId_idx"
  ON "PurchaseDeliveryItem"("partId");

CREATE INDEX IF NOT EXISTS "PurchaseOrder_status_orderDate_idx"
  ON "PurchaseOrder"("status", "orderDate");
