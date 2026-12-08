import { beforeEach, describe, expect, it, vi } from "vitest";

import { getLineLoginEnv, getServerEnv } from "@/lib/env/server";
import { createAuthAttemptThrottle } from "@/modules/auth/services/auth-attempt-throttle-service";
import {
  decodeHospitalContentCursor,
  encodeHospitalContentCursor,
} from "@/modules/hospital-content/services/hospital-content-cursor";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { createLineSubjectFingerprint } from "@/modules/line/services/line-identity-fingerprint";
import { hashLineSessionId, lineRecoveryHandoffScope } from "@/modules/line/services/line-session-service";
import { createPatientImportPreviewBinding } from "@/modules/patient-provisioning/transport/patient-import-file-binding";
import { createPublicSelfRegistrationRateLimiter } from "@/modules/self-registration/services/public-self-registration-rate-limit";

vi.mock("@/lib/env/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env/server")>()),
  getServerEnv: vi.fn(),
  getLineLoginEnv: vi.fn(),
}));

const IDENTITY = "scope-test-identity-hash-secret-32-characters";
const SIGNING = "scope-test-app-signing-secret-32-characters!";

function configureSecrets(secrets: { identity: string; signing: string }): void {
  vi.mocked(getServerEnv).mockReturnValue({
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://postgres:password@localhost:5432/demi_test",
    DIRECT_URL: "postgresql://postgres:password@localhost:5432/demi_test",
    IDENTITY_HASH_SECRET: secrets.identity,
    DEMI_APP_SIGNING_SECRET: secrets.signing,
    NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  });
  vi.mocked(getLineLoginEnv).mockReturnValue({
    DEMI_LINE_LOGIN_CHANNEL_ID: "1234567890",
    DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org",
    IDENTITY_HASH_SECRET: secrets.identity,
    DEMI_APP_SIGNING_SECRET: secrets.signing,
  });
}

/** Value under the original secrets, with only the identity secret rotated, and with only the signing secret rotated. */
async function underRotation<T>(derive: () => T | Promise<T>): Promise<{ original: T; identityRotated: T; signingRotated: T }> {
  configureSecrets({ identity: IDENTITY, signing: SIGNING });
  const original = await derive();
  configureSecrets({ identity: `${IDENTITY}-rotated`, signing: SIGNING });
  const identityRotated = await derive();
  configureSecrets({ identity: IDENTITY, signing: `${SIGNING}-rotated` });
  const signingRotated = await derive();
  return { original, identityRotated, signingRotated };
}

const actor = {
  userId: "33333333-3333-4333-8333-333333333333",
  personId: "44444444-4444-4444-8444-444444444444",
  roles: [],
  hospitalMemberships: [],
  osmHospitalRelationships: [],
};
const hospitalId = "11111111-1111-4111-8111-111111111111";

describe("short-lived signing uses DEMI_APP_SIGNING_SECRET, never the identity secret", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps a list cursor valid across an identity-secret change and invalidates it on a signing-secret change", () => {
    const cursor = { version: 1 as const, hospitalId, updatedAt: "2026-10-05T12:34:56.789Z", id: "abcdefab-cdef-4abc-8abc-abcdefabcdef" };
    configureSecrets({ identity: IDENTITY, signing: SIGNING });
    const token = encodeHospitalContentCursor(actor, cursor);

    configureSecrets({ identity: `${IDENTITY}-rotated`, signing: SIGNING });
    expect(decodeHospitalContentCursor(actor, hospitalId, token)).toEqual(cursor);

    configureSecrets({ identity: IDENTITY, signing: `${SIGNING}-rotated` });
    expect(() => decodeHospitalContentCursor(actor, hospitalId, token)).toThrow();
  });

  it("keys authentication throttle buckets with the signing secret only", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const database = { authenticationAttemptThrottleBucket: { findMany } };
    const input = { scope: "PASSWORD_LOGIN" as const, identityHash: "a".repeat(64), clientIp: "203.0.113.9", now: new Date("2026-12-07T00:00:00.000Z") };
    const queriedKeys = async (): Promise<unknown> => {
      findMany.mockClear();
      await createAuthAttemptThrottle({ database: database as never }).isBlocked(input);
      return findMany.mock.calls[0]?.[0];
    };

    const keys = await underRotation(queriedKeys);
    expect(keys.identityRotated).toEqual(keys.original);
    expect(keys.signingRotated).not.toEqual(keys.original);
  });

  it("keys public self-registration rate-limit buckets with the signing secret only", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    const database = { $queryRaw: queryRaw, $executeRaw: vi.fn() };
    const bucketKey = async (): Promise<unknown> => {
      queryRaw.mockClear();
      await createPublicSelfRegistrationRateLimiter(database as never).isExhausted("IP_MISS", "203.0.113.9", new Date("2026-12-07T00:00:00.000Z"));
      return queryRaw.mock.calls[0]?.slice(1);
    };

    const keys = await underRotation(bucketKey);
    expect(keys.identityRotated).toEqual(keys.original);
    expect(keys.signingRotated).not.toEqual(keys.original);
  });

  it("binds an import preview to the signing secret only", async () => {
    const binding = await underRotation(() => createPatientImportPreviewBinding("f".repeat(64), hospitalId, actor.userId));
    expect(binding.identityRotated).toBe(binding.original);
    expect(binding.signingRotated).not.toBe(binding.original);
  });

  it("keys LINE session hashes and Recovery handoff scopes with the signing secret only", async () => {
    const intent = await underRotation(() => {
      const sessionHash = hashLineSessionId("70f59f2e-c97a-46d2-8c9f-bf35de411057");
      return { sessionHash, scope: lineRecoveryHandoffScope({ userId: actor.userId, sessionHash }) };
    });
    expect(intent.identityRotated).toEqual(intent.original);
    expect(intent.signingRotated.sessionHash).not.toBe(intent.original.sessionHash);
    expect(intent.signingRotated.scope).not.toBe(intent.original.scope);
  });
});

describe("persistent identity hashes keep IDENTITY_HASH_SECRET", () => {
  beforeEach(() => vi.clearAllMocks());

  it("leaves hashIdentityReference unchanged by DEMI_APP_SIGNING_SECRET", async () => {
    const hash = await underRotation(() => hashIdentityReference({ namespace: "trusted-registry", value: "person-a" }));
    expect(hash.signingRotated).toBe(hash.original);
    expect(hash.identityRotated).not.toBe(hash.original);
  });

  it("leaves the LINE subject fingerprint unchanged by DEMI_APP_SIGNING_SECRET", async () => {
    const fingerprint = await underRotation(() => createLineSubjectFingerprint("U1234567890abcdef1234567890abcdef"));
    expect(fingerprint.signingRotated).toEqual(fingerprint.original);
    expect(fingerprint.identityRotated.fingerprint).not.toBe(fingerprint.original.fingerprint);
  });
});
