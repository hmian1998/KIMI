DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'SaleDraftStage') THEN
    CREATE TYPE "SaleDraftStage" AS ENUM ('DEMAND', 'ARRANGING', 'READY');
  END IF;
END $$;

ALTER TABLE "Sale"
ADD COLUMN IF NOT EXISTS "draftStage" "SaleDraftStage";
