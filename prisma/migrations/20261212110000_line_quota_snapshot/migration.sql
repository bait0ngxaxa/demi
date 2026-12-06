-- The scheduler tick stores the last LINE message quota snapshot (monthly target and this month's
-- approximate consumption) at most every 15 minutes; readiness reports it from the database only.
-- Nullable only: there is no backfill.
CREATE TYPE "LineMessageQuotaType" AS ENUM ('NONE', 'LIMITED');

ALTER TABLE "NotificationSchedulerState"
ADD COLUMN "lineQuotaType" "LineMessageQuotaType",
ADD COLUMN "lineQuotaLimit" INTEGER,
ADD COLUMN "lineQuotaUsage" INTEGER,
ADD COLUMN "lineQuotaObservedAt" TIMESTAMPTZ(3);

ALTER TABLE "NotificationSchedulerState"
ADD CONSTRAINT "NotificationSchedulerState_line_quota_non_negative"
CHECK (
  ("lineQuotaLimit" IS NULL OR "lineQuotaLimit" >= 0)
  AND ("lineQuotaUsage" IS NULL OR "lineQuotaUsage" >= 0)
);

-- A snapshot is written as a whole: no type means no snapshot; LIMITED has a limit, NONE has none.
ALTER TABLE "NotificationSchedulerState"
ADD CONSTRAINT "NotificationSchedulerState_line_quota_snapshot"
CHECK (
  (
    "lineQuotaType" IS NULL
    AND "lineQuotaLimit" IS NULL
    AND "lineQuotaUsage" IS NULL
    AND "lineQuotaObservedAt" IS NULL
  )
  OR (
    "lineQuotaType" IS NOT NULL
    AND "lineQuotaUsage" IS NOT NULL
    AND "lineQuotaObservedAt" IS NOT NULL
    AND ("lineQuotaType" <> 'LIMITED'::"LineMessageQuotaType" OR "lineQuotaLimit" IS NOT NULL)
    AND ("lineQuotaType" <> 'NONE'::"LineMessageQuotaType" OR "lineQuotaLimit" IS NULL)
  )
);
