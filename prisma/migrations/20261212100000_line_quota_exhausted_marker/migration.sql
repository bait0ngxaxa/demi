-- A LINE Push 429 for the monthly message quota pauses scheduler delivery instead of consuming attempts.
-- The scheduler tick records when it first saw the exhaustion and clears it after a later accepted Push;
-- readiness reports it. Nullable only: there is no backfill.
ALTER TABLE "NotificationSchedulerState"
ADD COLUMN "lineQuotaExhaustedAt" TIMESTAMPTZ(3);
