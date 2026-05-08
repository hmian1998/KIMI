-- AlterEnum
ALTER TYPE "ServiceJobStatus" ADD VALUE IF NOT EXISTS 'INSPECTION';

-- AlterTable
ALTER TABLE "ServiceJob" ADD COLUMN "inspectionAt" TIMESTAMP(3);
