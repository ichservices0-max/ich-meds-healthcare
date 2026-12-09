-- Add reversible block and soft-delete fields to patients (preserves all existing records)
ALTER TABLE "patients"
ADD COLUMN IF NOT EXISTS "isBlocked" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "patients"
ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
