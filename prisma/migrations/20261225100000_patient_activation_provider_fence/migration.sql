-- A claim whose provider request may have been sent must never return to normal reuse when its lease expires, even if the
-- reconciliation marker and its audit event could not be committed. claimedAt/claimExpiresAt cannot tell that claim from
-- one that stopped before the provider, which stays safely recoverable. NULL means the provider was never contacted.
ALTER TABLE "PatientActivation" ADD COLUMN "providerStartedAt" TIMESTAMP(3);
