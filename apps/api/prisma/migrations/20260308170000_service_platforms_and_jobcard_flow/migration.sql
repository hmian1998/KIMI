-- CreateEnum
CREATE TYPE "ServicePlatformStatus" AS ENUM ('AVAILABLE', 'IN_USE', 'MAINTENANCE');

-- AlterTable
ALTER TABLE "ServiceJob" ADD COLUMN     "platformId" TEXT;

-- CreateTable
CREATE TABLE "ServicePlatform" (
    "id" TEXT NOT NULL,
    "shopId" TEXT NOT NULL,
    "platformNo" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ServicePlatformStatus" NOT NULL DEFAULT 'AVAILABLE',
    "assignedMechanicId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServicePlatform_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ServicePlatform_shopId_status_idx" ON "ServicePlatform"("shopId", "status");

-- CreateIndex
CREATE INDEX "ServicePlatform_assignedMechanicId_idx" ON "ServicePlatform"("assignedMechanicId");

-- CreateIndex
CREATE UNIQUE INDEX "ServicePlatform_shopId_platformNo_key" ON "ServicePlatform"("shopId", "platformNo");

-- CreateIndex
CREATE INDEX "ServiceJob_platformId_idx" ON "ServiceJob"("platformId");

-- AddForeignKey
ALTER TABLE "ServiceJob" ADD CONSTRAINT "ServiceJob_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "ServicePlatform"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServicePlatform" ADD CONSTRAINT "ServicePlatform_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServicePlatform" ADD CONSTRAINT "ServicePlatform_assignedMechanicId_fkey" FOREIGN KEY ("assignedMechanicId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
