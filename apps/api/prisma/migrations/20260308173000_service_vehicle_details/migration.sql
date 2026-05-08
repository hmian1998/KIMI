-- AlterTable
ALTER TABLE "ServiceBooking" ADD COLUMN     "fuelLevel" TEXT,
ADD COLUMN     "odometerKm" INTEGER,
ADD COLUMN     "vehicleChassisNo" TEXT,
ADD COLUMN     "vehicleMake" TEXT,
ADD COLUMN     "vehicleModel" TEXT,
ADD COLUMN     "vehicleRegistrationNo" TEXT,
ADD COLUMN     "vehicleType" TEXT,
ADD COLUMN     "vehicleYear" INTEGER;

-- AlterTable
ALTER TABLE "ServiceJob" ADD COLUMN     "fuelLevel" TEXT,
ADD COLUMN     "odometerKm" INTEGER,
ADD COLUMN     "vehicleChassisNo" TEXT,
ADD COLUMN     "vehicleMake" TEXT,
ADD COLUMN     "vehicleModel" TEXT,
ADD COLUMN     "vehicleRegistrationNo" TEXT,
ADD COLUMN     "vehicleType" TEXT,
ADD COLUMN     "vehicleYear" INTEGER;

-- CreateIndex
CREATE INDEX "ServiceBooking_shopId_vehicleRegistrationNo_idx" ON "ServiceBooking"("shopId", "vehicleRegistrationNo");

-- CreateIndex
CREATE INDEX "ServiceJob_shopId_vehicleRegistrationNo_idx" ON "ServiceJob"("shopId", "vehicleRegistrationNo");
