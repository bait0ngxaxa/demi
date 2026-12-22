BEGIN;
-- ADR-0040 review remediation: durable, database-ordered account-wide revocation generations.
ALTER TABLE "User" ADD COLUMN "accountSessionGeneration" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AccountSessionBoundary" ADD COLUMN "generation" INTEGER;

-- Existing boundaries get generations 1..n per owner in creation order; pending ones stay pending.
WITH ordered AS (
  SELECT "id", ROW_NUMBER() OVER (PARTITION BY "userId" ORDER BY "createdAt", "id") AS "generation"
  FROM "AccountSessionBoundary"
)
UPDATE "AccountSessionBoundary" AS b SET "generation" = ordered."generation"
FROM ordered WHERE ordered."id" = b."id";

UPDATE "User" AS u SET "accountSessionGeneration" = latest."generation"
FROM (SELECT "userId", MAX("generation") AS "generation" FROM "AccountSessionBoundary" GROUP BY "userId") AS latest
WHERE latest."userId" = u."id";

ALTER TABLE "AccountSessionBoundary" ALTER COLUMN "generation" SET NOT NULL;
ALTER TABLE "AccountSessionBoundary" ADD CONSTRAINT "AccountSessionBoundary_generation_check" CHECK ("generation" > 0);
ALTER TABLE "User" ADD CONSTRAINT "User_accountSessionGeneration_check" CHECK ("accountSessionGeneration" >= 0);

-- CreateIndex
CREATE UNIQUE INDEX "AccountSessionBoundary_userId_generation_key" ON "AccountSessionBoundary"("userId", "generation");
COMMIT;
