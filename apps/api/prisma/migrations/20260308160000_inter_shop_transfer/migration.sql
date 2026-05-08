-- CreateEnum
CREATE TYPE "InterShopRequestStatus" AS ENUM ('REQUESTED', 'APPROVED', 'REJECTED', 'DISPATCHED', 'RECEIVED', 'CANCELLED');

-- CreateTable
CREATE TABLE "InterShopRequest" (
    "id" TEXT NOT NULL,
    "requestNo" TEXT NOT NULL,
    "fromShopId" TEXT NOT NULL,
    "toShopId" TEXT NOT NULL,
    "status" "InterShopRequestStatus" NOT NULL DEFAULT 'REQUESTED',
    "requestDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "rejectedAt" TIMESTAMP(3),
    "dispatchedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "dispatchedById" TEXT,
    "receivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InterShopRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InterShopRequestItem" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "partId" TEXT NOT NULL,
    "quantityRequested" INTEGER NOT NULL,
    "quantityApproved" INTEGER NOT NULL DEFAULT 0,
    "quantityDispatched" INTEGER NOT NULL DEFAULT 0,
    "quantityReceived" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,

    CONSTRAINT "InterShopRequestItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InterShopRequest_requestNo_key" ON "InterShopRequest"("requestNo");

-- CreateIndex
CREATE INDEX "InterShopRequest_fromShopId_requestDate_idx" ON "InterShopRequest"("fromShopId", "requestDate");

-- CreateIndex
CREATE INDEX "InterShopRequest_toShopId_requestDate_idx" ON "InterShopRequest"("toShopId", "requestDate");

-- CreateIndex
CREATE INDEX "InterShopRequest_status_idx" ON "InterShopRequest"("status");

-- CreateIndex
CREATE INDEX "InterShopRequestItem_partId_idx" ON "InterShopRequestItem"("partId");

-- CreateIndex
CREATE UNIQUE INDEX "InterShopRequestItem_requestId_partId_key" ON "InterShopRequestItem"("requestId", "partId");

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_fromShopId_fkey" FOREIGN KEY ("fromShopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_toShopId_fkey" FOREIGN KEY ("toShopId") REFERENCES "Shop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_dispatchedById_fkey" FOREIGN KEY ("dispatchedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequest" ADD CONSTRAINT "InterShopRequest_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequestItem" ADD CONSTRAINT "InterShopRequestItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "InterShopRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterShopRequestItem" ADD CONSTRAINT "InterShopRequestItem_partId_fkey" FOREIGN KEY ("partId") REFERENCES "Part"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

