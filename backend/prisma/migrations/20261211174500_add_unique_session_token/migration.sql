-- Enforce unique token numbers per doctor session (prevents duplicate tokens under concurrent bookings)
CREATE UNIQUE INDEX IF NOT EXISTS "appointments_sessionId_tokenNumber_key"
ON "appointments"("sessionId", "tokenNumber");
