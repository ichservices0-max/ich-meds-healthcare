ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "type" TEXT DEFAULT 'in-person';
