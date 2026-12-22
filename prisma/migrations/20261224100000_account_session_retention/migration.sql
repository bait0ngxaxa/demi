-- ADR-0042: work queue of the retention maintenance. Only revoked sessions that still carry device metadata are in it,
-- so minimized rows, which are kept as revocation evidence, are never scanned again. The predicate must stay identical
-- to the one in account-session-maintenance-service.ts. Prisma cannot express a partial index, so it exists only here.
CREATE INDEX "AccountSession_revoked_metadata_idx" ON "AccountSession" ("revokedAt", "id")
  WHERE "revokedAt" IS NOT NULL AND (
    "deviceType" <> 'UNKNOWN' OR "browserName" <> 'Unknown' OR "osName" <> 'Unknown' OR "clientType" <> 'UNKNOWN'
  );
