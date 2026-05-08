-- AlterTable
ALTER TABLE "ServiceBooking"
  ADD COLUMN "vehicleEngineNo" TEXT,
  ADD COLUMN "vehiclePurchaseDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ServiceJob"
  ADD COLUMN "vehicleEngineNo" TEXT,
  ADD COLUMN "vehiclePurchaseDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Warranty"
  ADD COLUMN "vehicleChassisNo" TEXT,
  ADD COLUMN "vehicleEngineNo" TEXT,
  ADD COLUMN "vehiclePurchaseDate" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WarrantyClaim"
  ADD COLUMN "verifyVehicleChassisNo" TEXT,
  ADD COLUMN "verifyVehicleEngineNo" TEXT,
  ADD COLUMN "verifyVehiclePurchaseDate" TIMESTAMP(3),
  ADD COLUMN "verificationPassed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "verificationNotes" TEXT;
