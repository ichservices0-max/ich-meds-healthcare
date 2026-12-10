ALTER TABLE "appointments"
ALTER COLUMN "type" SET DEFAULT 'in-person';

ALTER TABLE "appointments"
ALTER COLUMN "type" SET NOT NULL;
