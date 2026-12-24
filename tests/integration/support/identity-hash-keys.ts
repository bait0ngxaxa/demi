import { vi } from "vitest";

/** Key environments for tests that change the identity hash keys (ADR-0046). Synthetic values only. */
export const WRAP_KEY_2 = Buffer.from("rotation-test-wrap-key-number-02").toString("base64");
export const WRAP_KEY_3 = Buffer.from("rotation-test-wrap-key-number-03").toString("base64");
export const LAYERS = { one: undefined, two: `2:${WRAP_KEY_2}`, three: `2:${WRAP_KEY_2},3:${WRAP_KEY_3}` } as const;

/**
 * The keys are read once per process, so a "process" with other keys is a fresh module graph. Everything that hashes,
 * checks a session or compares an error class must come from the returned modules, test helpers included.
 */
export async function processWithKeys(wrapKeys: string | undefined, secret?: string) {
  vi.resetModules();
  vi.stubEnv("DEMI_IDENTITY_HASH_WRAP_KEYS", wrapKeys);
  if (secret !== undefined) vi.stubEnv("IDENTITY_HASH_SECRET", secret);
  return {
    account: await import("@/modules/line/services/line-account-service"),
    activation: await import("@/modules/patient-activation/services/patient-activation-service"),
    bootstrap: await import("@/modules/platform-admin-bootstrap/services/platform-admin-bootstrap-service"),
    claim: await import("@/modules/family/services/caregiver-account-claim-service"),
    fixtures: await import("./national-id"),
    identity: await import("@/modules/identity/services/identity-service"),
    invitations: await import("@/modules/family/services/caregiver-relationship-service"),
    keyState: await import("@/modules/identity/services/identity-hash-key-state"),
    login: await import("@/modules/auth/services/password-login-identity-service"),
    onboarding: await import("@/modules/hospital-onboarding/services/hospital-onboarding-service"),
    provisioning: await import("./patient-provisioning"),
    readiness: await import("@/lib/health/application-readiness"),
    recovery: await import("@/modules/line/services/line-password-recovery-service"),
    registry: await import("@/modules/auth/services/account-session-registry"),
    report: await import("@/modules/reporting/services/hospital-report-workbook-service"),
    reset: await import("@/modules/account-security/services/mediated-password-reset-service"),
    session: await import("@/modules/auth/services/account-session-identity"),
    signIn: await import("../../support/signed-in-actor"),
    workforce: await import("@/modules/workforce/services/workforce-service"),
  };
}

export type KeyProcess = Awaited<ReturnType<typeof processWithKeys>>;
