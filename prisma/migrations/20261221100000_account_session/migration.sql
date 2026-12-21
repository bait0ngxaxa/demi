BEGIN;
-- CreateEnum
CREATE TYPE "AccountDevice" AS ENUM ('DESKTOP', 'MOBILE', 'TABLET', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AccountClient" AS ENUM ('WEB', 'LINE_IN_APP', 'UNKNOWN');

-- CreateTable
CREATE TABLE "AccountSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionHash" CHAR(64) NOT NULL,
    "hashVersion" INTEGER NOT NULL DEFAULT 1,
    "deviceType" "AccountDevice" NOT NULL DEFAULT 'UNKNOWN',
    "browserName" VARCHAR(32) NOT NULL DEFAULT 'Unknown',
    "osName" VARCHAR(32) NOT NULL DEFAULT 'Unknown',
    "clientType" "AccountClient" NOT NULL DEFAULT 'UNKNOWN',
    "signedInAt" TIMESTAMPTZ(3),
    "firstSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),
    "revokeReason" VARCHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AccountSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountSession_sessionHash_key" ON "AccountSession"("sessionHash");

-- CreateIndex
CREATE INDEX "AccountSession_userId_revokedAt_lastSeenAt_idx" ON "AccountSession"("userId", "revokedAt", "lastSeenAt" DESC);

-- AddForeignKey
ALTER TABLE "AccountSession" ADD CONSTRAINT "AccountSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "AccountSession" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "AccountSession" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON "AccountSession" FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON "AccountSession" FROM authenticated;
  END IF;
END $$;
COMMIT;
