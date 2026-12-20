-- ADR-0038: one LINE Push per (recipient, localDate, localTime). The application is not live, so the
-- per-schedule outbox is replaced without a backfill.
DROP TABLE "MedicationLineReminderNotification";

CREATE TYPE "MedicationLineReminderItemState" AS ENUM ('CANDIDATE', 'INCLUDED', 'EXCLUDED');

CREATE TABLE "MedicationLineReminderDispatch" (
  "id" UUID NOT NULL,
  "localDate" DATE NOT NULL,
  "localTime" TIME(6) NOT NULL,
  "dueAt" TIMESTAMPTZ(3) NOT NULL,
  "recipientUserId" UUID NOT NULL,
  "bindingId" UUID,
  "bindingLifecycleVersion" INTEGER,
  "preferenceVersion" INTEGER,
  "state" "MedicationLineReminderState" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "retryKey" UUID NOT NULL DEFAULT gen_random_uuid(),
  "leaseToken" UUID,
  "leaseExpiresAt" TIMESTAMPTZ(3),
  "itemsFrozenAt" TIMESTAMPTZ(3),
  "firstAttemptAt" TIMESTAMPTZ(3),
  "lastAttemptAt" TIMESTAMPTZ(3),
  "safeOutcome" "MedicationLineReminderOutcome",
  "terminalAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "MedicationLineReminderDispatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MedicationLineReminderDispatch_attempt_count_check" CHECK ("attemptCount" >= 0),
  CONSTRAINT "MedicationLineReminderDispatch_local_time_check" CHECK ("localTime" >= TIME '00:00' AND "localTime" < TIME '24:00'),
  CONSTRAINT "MedicationLineReminderDispatch_authority_check" CHECK (
    ("bindingId" IS NULL AND "bindingLifecycleVersion" IS NULL AND "preferenceVersion" IS NULL)
    OR
    ("bindingId" IS NOT NULL AND "bindingLifecycleVersion" IS NOT NULL AND "bindingLifecycleVersion" > 0
      AND "preferenceVersion" IS NOT NULL AND "preferenceVersion" > 0)
  ),
  CONSTRAINT "MedicationLineReminderDispatch_claim_check" CHECK (
    ("state" = 'CLAIMED' AND "leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)
    OR ("state" <> 'CLAIMED' AND "leaseToken" IS NULL AND "leaseExpiresAt" IS NULL)
  ),
  CONSTRAINT "MedicationLineReminderDispatch_terminal_check" CHECK (
    (("state" IN ('PROVIDER_ACCEPTED', 'SUPPRESSED', 'PERMANENT_FAILURE', 'OUTCOME_UNKNOWN')) = ("terminalAt" IS NOT NULL))
  ),
  -- Items are frozen by, and only by, the first reserved attempt.
  CONSTRAINT "MedicationLineReminderDispatch_frozen_check" CHECK (("itemsFrozenAt" IS NULL) = ("firstAttemptAt" IS NULL)),
  CONSTRAINT "MedicationLineReminderDispatch_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "MedicationLineReminderDispatch_bindingId_fkey" FOREIGN KEY ("bindingId") REFERENCES "LineAccountBinding"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "MedicationLineReminderDispatch_retryKey_key" ON "MedicationLineReminderDispatch"("retryKey");
CREATE UNIQUE INDEX "MedicationLineReminderDispatch_leaseToken_key" ON "MedicationLineReminderDispatch"("leaseToken");
CREATE UNIQUE INDEX "MedicationLineReminderDispatch_recipient_day_time_key"
  ON "MedicationLineReminderDispatch"("recipientUserId", "localDate", "localTime");
CREATE INDEX "MedicationLineReminderDispatch_state_due_idx" ON "MedicationLineReminderDispatch"("state", "dueAt");
CREATE INDEX "MedicationLineReminderDispatch_state_lease_idx" ON "MedicationLineReminderDispatch"("state", "leaseExpiresAt");
CREATE INDEX "MedicationLineReminderDispatch_state_terminal_idx" ON "MedicationLineReminderDispatch"("state", "terminalAt");

CREATE TABLE "MedicationLineReminderDispatchItem" (
  "id" UUID NOT NULL,
  "dispatchId" UUID NOT NULL,
  "scheduleId" UUID NOT NULL,
  "personalMedicationId" UUID NOT NULL,
  "localDate" DATE NOT NULL,
  "localTime" TIME(6) NOT NULL,
  "sourceUpdatedAt" TIMESTAMPTZ(3) NOT NULL,
  "state" "MedicationLineReminderItemState" NOT NULL DEFAULT 'CANDIDATE',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "MedicationLineReminderDispatchItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MedicationLineReminderDispatchItem_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "MedicationLineReminderDispatch"("id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "MedicationLineReminderDispatchItem_schedule_day_time_key"
  ON "MedicationLineReminderDispatchItem"("scheduleId", "localDate", "localTime");
CREATE INDEX "MedicationLineReminderDispatchItem_dispatch_idx" ON "MedicationLineReminderDispatchItem"("dispatchId");

-- 20261216100000_public_table_rls covered only the tables that existed then.
ALTER TABLE "MedicationLineReminderDispatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MedicationLineReminderDispatchItem" ENABLE ROW LEVEL SECURITY;
