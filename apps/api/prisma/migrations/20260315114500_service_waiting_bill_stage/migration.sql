-- AlterEnum
ALTER TYPE "ServiceJobStatus" ADD VALUE IF NOT EXISTS 'WAITING_BILL';

-- AlterTable
ALTER TABLE "ServiceJob" ADD COLUMN "inspectionDoneAt" TIMESTAMP(3);
