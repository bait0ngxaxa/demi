BEGIN;
-- CreateTable
CREATE TABLE "AccountSessionBoundary" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "providerConfirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AccountSessionBoundary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountSessionBoundary_userId_providerConfirmedAt_idx" ON "AccountSessionBoundary"("userId", "providerConfirmedAt");

-- AddForeignKey
ALTER TABLE "AccountSessionBoundary" ADD CONSTRAINT "AccountSessionBoundary_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "AccountSessionBoundary" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AccountSessionBoundary" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "AccountSessionBoundary" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "AccountSessionBoundary" FROM authenticated;
  END IF;
END $$;
COMMIT;
