import {
  LineAccountAction,
  LineMenuSyncState,
  LineProviderCleanupState,
  LineReachability,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError, UnauthenticatedError } from "@/shared/errors/application-error";
import { CurrentPasswordRejectedError } from "@/modules/account-security/adapters/supabase-account-security-provider";

import type { LineChannelInventory } from "../domain/line-authorization-lifecycle";
import { LineFailure } from "../domain/line-errors";
import { createLineSubjectFingerprint } from "./line-identity-fingerprint";
import {
  createLineAccountIntent,
  LineCurrentPasswordAttemptThrottledError,
  LineCurrentPasswordRequiredError,
  getLineAccountSummary,
  lineAccountInternals,
  linkLineAccount as linkLineAccountCore,
  unlinkLineAccount,
} from "./line-account-service";
import type { CurrentLineSession } from "./line-session-service";

// The key guard has its own PostgreSQL tests (tests/integration/identity-hash-keys.integration.test.ts).
vi.mock("@/modules/identity/services/identity-hash-key-state", () => ({ assertIdentityHashKeysMatch: vi.fn() }));

const userId = "83da3ab8-2895-4cab-bb63-19f807246288";
const bindingId = "1a9c6559-3f23-44b6-b920-07d176777772";
const intentId = "82ce5f58-4a66-4b03-a5e8-2418e8544271";
const lineSubject = `U${"a".repeat(32)}`;
const challenge = "secure-256-bit-challenge-for-tests-000000000000000000000";
const session: CurrentLineSession = { userId, sessionHash: "a".repeat(64) };
const now = new Date("2026-10-06T00:00:00.000Z");

function activeIntent(action: LineAccountAction = LineAccountAction.LINK) {
  return {
    id: intentId,
    userId,
    action,
    challengeHash: lineAccountInternals.sha256(challenge),
    sessionHash: session.sessionHash,
    createdAt: new Date(now.getTime() - 1000),
    expiresAt: new Date(now.getTime() + 60_000),
    consumedAt: null,
    outcome: null,
  };
}

type ActionIntentFixture = Omit<ReturnType<typeof activeIntent>, "consumedAt"> & { consumedAt: Date | null };

function createLinkHarness(options: {
  intent?: ActionIntentFixture | null;
  userStatus?: UserStatus;
  binding?: Record<string, unknown> | null;
  history?: readonly Record<string, unknown>[];
  bindings?: readonly Record<string, unknown>[];
  lifecycleRows?: readonly Record<string, unknown>[];
} = {}) {
  const intent = options.intent === undefined ? activeIntent() : options.intent;
  const binding = options.binding ?? null;
  const history = options.history ?? [];
  const bindings = options.bindings ?? (binding ? [binding] : []);
  const lifecycleRows = options.lifecycleRows ?? [];
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { findUnique: vi.fn().mockResolvedValue({ status: options.userStatus ?? UserStatus.ACTIVE, person: { identityKeyHash: "c".repeat(64) } }) },
    lineAccountActionIntent: {
      findUnique: vi.fn().mockImplementation(async () => intent),
      update: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: intentId, expiresAt: new Date(now.getTime() + 300_000) }),
    },
    lineAccountBinding: {
      findFirst: vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
        if ("unlinkedAt" in where && where.unlinkedAt === null) return binding && binding.unlinkedAt == null ? binding : null;
        if ("lineSubjectFingerprintKeyId" in where) {
          const keyId = where.lineSubjectFingerprintKeyId as { not: string };
          return history.find((entry) => entry.lineSubjectFingerprint !== "" && entry.lineSubjectFingerprintKeyId !== keyId.not) ?? null;
        }
        if ("lineSubjectFingerprint" in where) {
          const fingerprint = where.lineSubjectFingerprint as string;
          return history.find((entry) => entry.lineSubjectFingerprint === fingerprint) ?? null;
        }
        return binding;
      }),
      findMany: vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => typeof where.lineSubjectFingerprint === "string"
        ? history.filter((entry) => entry.lineSubjectFingerprint === where.lineSubjectFingerprint)
        : bindings),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => bindings.find((entry) => entry.id === where.id) ?? binding),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockResolvedValue({ id: bindingId, lifecycleVersion: 1 }),
      update: vi.fn().mockResolvedValue({ id: bindingId, lifecycleVersion: 2 }),
    },
    lineAuthorizationLifecycle: {
      count: vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
        const bindingIdFilter = where.bindingId;
        const ids = bindingIdFilter && typeof bindingIdFilter === "object" && "in" in bindingIdFilter
          ? bindingIdFilter.in as string[]
          : [bindingIdFilter as string];
        let rows = lifecycleRows.filter((row) => ids.includes(row.bindingId as string));
        if (where.requestedAt && typeof where.requestedAt === "object" && "not" in where.requestedAt) {
          rows = rows.filter((row) => row.requestedAt !== null && row.requestedAt !== undefined);
        }
        return rows.length;
      }),
      findMany: vi.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
        let rows = lifecycleRows.filter((row) => row.bindingId === where.bindingId);
        if (where.requestedAt && typeof where.requestedAt === "object" && "not" in where.requestedAt) {
          rows = rows.filter((row) => row.requestedAt !== null && row.requestedAt !== undefined);
        }
        return rows;
      }),
    },
    auditEvent: { create: vi.fn().mockResolvedValue({}), findFirst: vi.fn().mockResolvedValue(null) },
  };
  const database = {
    user: { findUnique: vi.fn().mockResolvedValue({ status: options.userStatus ?? UserStatus.ACTIVE, person: { identityKeyHash: "c".repeat(64) } }) },
    lineAccountActionIntent: { findUnique: vi.fn().mockResolvedValue(intent) },
    lineAccountBinding: { findFirst: vi.fn().mockResolvedValue({ id: bindingId }) },
    $transaction: vi.fn(async (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx)),
  };
  return { database, tx, intent };
}

const accountInventory: LineChannelInventory = { channels: [{ kind: "ACCOUNT", channelId: "1234567890", environment: "ACCOUNT" }] };

function dependencies(database: ReturnType<typeof createLinkHarness>["database"]) {
  return {
    database: database as unknown as PrismaClient,
    now: () => now,
    currentSession: async () => session,
    verifyIdentity: vi.fn(async () => ({ subject: lineSubject })),
    verifyCurrentPassword: vi.fn(async () => undefined),
    attemptThrottle: {
      isBlocked: vi.fn(async () => false),
      recordFailure: vi.fn(async () => undefined),
    },
  };
}

type LinkInput = Omit<Parameters<typeof linkLineAccountCore>[0], "currentPassword"> & { currentPassword?: string };

function linkLineAccount(input: LinkInput, deps: Parameters<typeof linkLineAccountCore>[1] = {}) {
  return linkLineAccountCore(
    { ...input, currentPassword: input.currentPassword ?? "test-current-password" },
    {
      ...deps,
      verifyCurrentPassword: deps.verifyCurrentPassword ?? (async () => undefined),
      attemptThrottle: deps.attemptThrottle ?? { isBlocked: async () => false, recordFailure: async () => undefined },
    },
  );
}

describe("LINE account lifecycle service", () => {
  beforeEach(() => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    vi.stubEnv("IDENTITY_HASH_SECRET", "line-test-identity-hash-secret-at-least-32");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("creates a cryptographically random 256-bit challenge with a five-minute bound intent", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findUnique: vi.fn().mockResolvedValue({ status: UserStatus.ACTIVE, person: { givenName: null, familyName: null } }) },
      lineAccountBinding: { findFirst: vi.fn() },
      lineAccountActionIntent: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockImplementation(({ data }) => ({ id: intentId, expiresAt: data.expiresAt })),
      },
    };
    const database = { $transaction: vi.fn(async (operation) => operation(tx)) };
    const created = await createLineAccountIntent(LineAccountAction.LINK, {
      database: database as unknown as PrismaClient,
      currentSession: async () => session,
      now: () => now,
    });
    expect(Buffer.from(created.challenge, "base64url")).toHaveLength(32);
    expect(tx.lineAccountActionIntent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        challengeHash: lineAccountInternals.sha256(created.challenge),
        sessionHash: session.sessionHash,
        expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
      }),
    }));
    expect(created.challenge).not.toBe(lineAccountInternals.sha256(created.challenge));
  });

  it("verifies LINE before entering the transaction, then creates the binding and minimizes audit metadata", async () => {
    const harness = createLinkHarness();
    const deps = dependencies(harness.database);
    const verifyIdentity = vi.fn(async () => ({ subject: lineSubject }));
    deps.verifyIdentity = verifyIdentity;
    const result = await linkLineAccount({ intentId, challenge, idToken: "raw-id-token" }, deps);
    expect(verifyIdentity).toHaveBeenCalledOnce();
    expect(harness.database.$transaction).toHaveBeenCalledOnce();
    expect(result).toEqual({ status: "LINKED", bindingId, lifecycleVersion: 1 });
    expect(harness.tx.$queryRaw.mock.invocationCallOrder[0]).toBeGreaterThan(verifyIdentity.mock.invocationCallOrder[0]);
    expect(harness.tx.lineAccountBinding.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        lineUserId: lineSubject,
        lineSubjectFingerprint: createLineSubjectFingerprint(lineSubject).fingerprint,
        lineSubjectFingerprintKeyId: createLineSubjectFingerprint(lineSubject).keyId,
        reachability: LineReachability.UNKNOWN,
        providerCleanupState: null,
      }),
    });
    expect(harness.tx.auditEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "line.account.linked",
        resourceType: "LineAccountBinding",
        resourceId: bindingId,
      }),
    });
    expect(JSON.stringify(harness.tx.auditEvent.create.mock.calls)).not.toContain(lineSubject);
  });

  it("does not call LINE when the intent is stale, replayed, or bound to another session", async () => {
    const expiredHarness = createLinkHarness({ intent: { ...activeIntent(), expiresAt: now } });
    const expired = dependencies(expiredHarness.database);
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, expired)).rejects.toMatchObject({ code: "LINK_INTENT_INVALID_EXPIRED_OR_REPLAYED" });
    expect(expired.verifyIdentity).not.toHaveBeenCalled();

    const replayedHarness = createLinkHarness({ intent: { ...activeIntent(), consumedAt: now } });
    const replayed = dependencies(replayedHarness.database);
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, replayed)).rejects.toBeInstanceOf(LineFailure);
    expect(replayed.verifyIdentity).not.toHaveBeenCalled();

    const changedSessionHarness = createLinkHarness();
    const changedSession = dependencies(changedSessionHarness.database);
    changedSession.currentSession = async () => ({ ...session, sessionHash: "b".repeat(64) });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, changedSession)).rejects.toBeInstanceOf(LineFailure);
    expect(changedSession.verifyIdentity).not.toHaveBeenCalled();
  });

  it("rejects invalid LINE verification and an account that became inactive before commit", async () => {
    const invalidHarness = createLinkHarness();
    const invalid = dependencies(invalidHarness.database);
    invalid.verifyIdentity = vi.fn(async () => { throw new LineFailure("LINE_TOKEN_INVALID_OR_EXPIRED"); });
    await expect(linkLineAccount({ intentId, challenge, idToken: "expired" }, invalid)).rejects.toMatchObject({ code: "LINE_TOKEN_INVALID_OR_EXPIRED" });
    expect(invalidHarness.database.$transaction).not.toHaveBeenCalled();

    const inactiveHarness = createLinkHarness();
    inactiveHarness.database.user.findUnique.mockResolvedValueOnce({ status: UserStatus.ACTIVE, person: { identityKeyHash: "c".repeat(64) } });
    inactiveHarness.tx.user.findUnique.mockResolvedValueOnce({ status: UserStatus.SUSPENDED });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(inactiveHarness.database))).rejects.toMatchObject({ code: "DEMI_ACCOUNT_INELIGIBLE" });
    expect(inactiveHarness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("requires the correct current DEMI password before verifying LINE or creating a binding", async () => {
    const harness = createLinkHarness();
    const deps = dependencies(harness.database);
    const verifyCurrentPassword = vi.fn(async () => { throw new CurrentPasswordRejectedError(); });
    deps.verifyCurrentPassword = verifyCurrentPassword;

    await expect(linkLineAccountCore({ intentId, challenge, idToken: "raw-id-token", currentPassword: "wrong-password" }, deps))
      .rejects.toBeInstanceOf(CurrentPasswordRejectedError);

    expect(verifyCurrentPassword).toHaveBeenCalledWith({ userId, currentPassword: "wrong-password" });
    expect(deps.attemptThrottle.recordFailure).toHaveBeenCalledOnce();
    expect(deps.verifyIdentity).not.toHaveBeenCalled();
    expect(harness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  describe("step-up after a recent sign-in", () => {
    const minutesBefore = (minutes: number): Date => new Date(now.getTime() - minutes * 60_000);
    const request = { intentId, challenge, idToken: "raw-id-token" };
    function recent(harness: ReturnType<typeof createLinkHarness>, passwordAuthenticatedAt: Date | null | undefined = minutesBefore(5)) {
      return { ...dependencies(harness.database), currentSession: async (): Promise<CurrentLineSession> => ({ ...session, passwordAuthenticatedAt }) };
    }
    const linkedAudit = (harness: ReturnType<typeof createLinkHarness>): unknown => harness.tx.auditEvent.create.mock.calls
      .map(([input]) => (input as { data: { action: string; metadata?: unknown } }).data)
      .find(({ action }) => action === "line.account.linked")?.metadata;

    it("links without a password, never calls the verifier and audits only the method", async () => {
      const harness = createLinkHarness();
      const deps = recent(harness);
      await expect(linkLineAccountCore(request, deps)).resolves.toMatchObject({ status: "LINKED" });
      expect(deps.verifyCurrentPassword).not.toHaveBeenCalled();
      expect(deps.attemptThrottle.isBlocked).not.toHaveBeenCalled();
      expect(linkedAudit(harness)).toEqual({ stepUp: "RECENT_SIGN_IN" });
    });

    it.each([["old", minutesBefore(11)], ["unknown", null], ["absent", undefined]])("refuses an %s sign-in, then accepts the same intent with the password", async (_label, passwordAuthenticatedAt) => {
      const harness = createLinkHarness();
      const deps = { ...recent(harness), currentSession: async (): Promise<CurrentLineSession> => ({ ...session, passwordAuthenticatedAt }) };
      await expect(linkLineAccountCore(request, deps)).rejects.toBeInstanceOf(LineCurrentPasswordRequiredError);
      expect(deps.attemptThrottle.recordFailure).not.toHaveBeenCalled();
      expect(deps.verifyIdentity).not.toHaveBeenCalled();
      expect(harness.database.$transaction).not.toHaveBeenCalled();
      expect(harness.tx.lineAccountActionIntent.update).not.toHaveBeenCalled();

      await expect(linkLineAccountCore({ ...request, currentPassword: "right-password" }, deps)).resolves.toMatchObject({ status: "LINKED" });
      expect(deps.verifyCurrentPassword).toHaveBeenCalledWith({ userId, currentPassword: "right-password" });
      expect(linkedAudit(harness)).toEqual({ stepUp: "PASSWORD" });
    });

    it("still refuses and throttles a wrong password", async () => {
      const harness = createLinkHarness();
      const deps = { ...recent(harness), verifyCurrentPassword: vi.fn(async () => { throw new CurrentPasswordRejectedError(); }) };
      await expect(linkLineAccountCore({ ...request, currentPassword: "wrong-password" }, deps)).rejects.toBeInstanceOf(CurrentPasswordRejectedError);
      expect(deps.attemptThrottle.recordFailure).toHaveBeenCalledOnce();
      deps.attemptThrottle.isBlocked.mockResolvedValue(true);
      await expect(linkLineAccountCore({ ...request, currentPassword: "wrong-password" }, deps)).rejects.toBeInstanceOf(LineCurrentPasswordAttemptThrottledError);
      expect(harness.database.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ["from another session", { ...activeIntent(), sessionHash: "b".repeat(64) }],
      ["that expired", { ...activeIntent(), expiresAt: now }],
      ["that was used", { ...activeIntent(), consumedAt: now }],
    ])("still refuses an intent %s", async (_label, intent) => {
      const harness = createLinkHarness({ intent });
      await expect(linkLineAccountCore(request, recent(harness))).rejects.toMatchObject({ code: "LINK_INTENT_INVALID_EXPIRED_OR_REPLAYED" });
      expect(harness.database.$transaction).not.toHaveBeenCalled();
    });

    it("still refuses a revoked session", async () => {
      const harness = createLinkHarness();
      const deps = { ...recent(harness), currentSession: async (): Promise<CurrentLineSession> => { throw new UnauthenticatedError(); } };
      await expect(linkLineAccountCore(request, deps)).rejects.toBeInstanceOf(UnauthenticatedError);
      expect(harness.database.$transaction).not.toHaveBeenCalled();
    });

    it("keeps the answer of an intent created at 9 minutes when it is confirmed at 13 minutes", async () => {
      const harness = createLinkHarness({ intent: { ...activeIntent(), createdAt: minutesBefore(4) } });
      const deps = recent(harness, minutesBefore(13));
      await expect(linkLineAccountCore(request, deps)).resolves.toMatchObject({ status: "LINKED" });
      expect(deps.verifyCurrentPassword).not.toHaveBeenCalled();
    });

    it("tells the client about a LINK intent only", async () => {
      const create = async (action: LineAccountAction, passwordAuthenticatedAt: Date | null) => {
        const harness = createLinkHarness({ binding: { id: bindingId, unlinkedAt: null } });
        return createLineAccountIntent(action, recent(harness, passwordAuthenticatedAt));
      };
      expect(await create(LineAccountAction.LINK, minutesBefore(10))).toMatchObject({ passwordRequired: false });
      expect(await create(LineAccountAction.LINK, minutesBefore(11))).toMatchObject({ passwordRequired: true });
      expect(await create(LineAccountAction.LINK, null)).toMatchObject({ passwordRequired: true });
      const unlink = await create(LineAccountAction.UNLINK, minutesBefore(1));
      expect(Object.keys(unlink).sort()).toEqual(["challenge", "expiresAt", "intentId"]);
    });

    it.each([
      ["the stored name", { givenName: " สมหญิง ", familyName: "ทดสอบ" }, "สมหญิง ทดสอบ"],
      ["null without a stored name", { givenName: null, familyName: " " }, null],
    ])("returns %s of the session's own User with a LINK intent, and keeps it out of the audit", async (_label, person, expected) => {
      const harness = createLinkHarness();
      harness.tx.user.findUnique.mockResolvedValue({ status: UserStatus.ACTIVE, person });
      expect(await createLineAccountIntent(LineAccountAction.LINK, recent(harness))).toMatchObject({ demiAccountName: expected });
      expect(harness.tx.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: userId } }));
      expect(harness.tx.auditEvent.create).not.toHaveBeenCalled();
    });
  });

  it("returns an idempotent same-user binding without incrementing its lifecycle", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const existing = {
      id: bindingId,
      userId,
      lineSubjectFingerprint: identity.fingerprint,
      lineSubjectFingerprintKeyId: identity.keyId,
      lifecycleVersion: 4,
    };
    const harness = createLinkHarness({ binding: existing, history: [existing] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(harness.database))).resolves.toEqual({
      status: "ALREADY_LINKED",
      bindingId,
      lifecycleVersion: 4,
    });
    expect(harness.tx.lineAccountBinding.update).not.toHaveBeenCalled();
    expect(harness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("rejects a different active LINE subject on this User and an active subject on another User", async () => {
    const current = createLineSubjectFingerprint(lineSubject);
    const other = createLineSubjectFingerprint(`U${"b".repeat(32)}`);
    const ownBinding = { id: bindingId, userId, lineSubjectFingerprint: other.fingerprint, lineSubjectFingerprintKeyId: other.keyId };
    const ownHarness = createLinkHarness({ binding: ownBinding, history: [ownBinding] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(ownHarness.database)))
      .rejects.toMatchObject({ code: "LINE_BINDING_CONFLICT" });
    expect(ownHarness.tx.lineAccountBinding.create).not.toHaveBeenCalled();

    const otherOwner = { ...ownBinding, userId: "ca8b9f8d-9084-4b86-9860-c8c95e246d76", lineSubjectFingerprint: current.fingerprint, lineSubjectFingerprintKeyId: current.keyId };
    const otherHarness = createLinkHarness({ history: [otherOwner] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(otherHarness.database)))
      .rejects.toMatchObject({ code: "LINE_BINDING_CONFLICT" });
    expect(otherHarness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("reactivates only the same user's retained fingerprint and resets presentation state", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const history = {
      id: bindingId,
      userId,
      lineSubjectFingerprint: identity.fingerprint,
      lineSubjectFingerprintKeyId: identity.keyId,
      unlinkedAt: now,
    };
    const harness = createLinkHarness({ history: [history] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(harness.database))).resolves.toEqual({
      status: "LINKED",
      bindingId,
      lifecycleVersion: 2,
    });
    expect(harness.tx.lineAccountBinding.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: bindingId },
      data: expect.objectContaining({
        lineUserId: lineSubject,
        unlinkedAt: null,
        lifecycleVersion: { increment: 1 },
        presentationRole: null,
        reachability: LineReachability.UNKNOWN,
        providerCleanupState: null,
        providerCleanupAttemptCount: 0,
      }),
    }));
  });

  it("fails closed without a derived inventory instead of allowing unrestricted Relink", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const revoked = {
      id: bindingId,
      userId,
      lineSubjectFingerprint: identity.fingerprint,
      lineSubjectFingerprintKeyId: identity.keyId,
      unlinkedAt: now,
      lifecycleVersion: 2,
    };
    const intentHarness = createLinkHarness({ history: [revoked], bindings: [revoked] });
    await expect(createLineAccountIntent(LineAccountAction.LINK, {
      ...dependencies(intentHarness.database), enforceRelinkPolicy: true,
    })).rejects.toMatchObject({ code: "LINE_CONFIGURATION_MISSING" });
    expect(intentHarness.tx.lineAccountActionIntent.create).not.toHaveBeenCalled();

    const linkHarness = createLinkHarness({ history: [revoked], binding: revoked, bindings: [revoked] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, {
      ...dependencies(linkHarness.database), enforceRelinkPolicy: true,
    })).rejects.toMatchObject({ code: "LINE_CONFIGURATION_MISSING" });
    expect(linkHarness.tx.lineAccountBinding.update).not.toHaveBeenCalled();
    expect(linkHarness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("blocks known history and legacy revoked bindings without lifecycle rows until Recovery", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const revoked = {
      id: bindingId,
      userId,
      lineSubjectFingerprint: identity.fingerprint,
      lineSubjectFingerprintKeyId: identity.keyId,
      unlinkedAt: now,
      lifecycleVersion: 2,
    };
    const policy = { enforceRelinkPolicy: true, authorizationInventory: accountInventory };

    const observedHistory = createLinkHarness({
      history: [revoked],
      bindings: [revoked],
      lifecycleRows: [{ bindingId, bindingVersion: 1, requestedAt: null }],
    });
    await expect(createLineAccountIntent(LineAccountAction.LINK, {
      ...dependencies(observedHistory.database), ...policy,
    })).rejects.toMatchObject({ code: "LINE_RECOVERY_REQUIRED" });
    expect(observedHistory.tx.lineAccountActionIntent.create).not.toHaveBeenCalled();

    // A legacy Unlink never recorded obligations; that is not proof the grant was removed.
    const legacy = createLinkHarness({ history: [revoked], binding: revoked, bindings: [revoked] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, {
      ...dependencies(legacy.database), ...policy,
    })).rejects.toMatchObject({ code: "LINE_RECOVERY_REQUIRED" });
    expect(legacy.tx.lineAccountBinding.update).not.toHaveBeenCalled();
    expect(legacy.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("links to a new account only after the previous owner unlinked, retiring just the old cleanup locator", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const previousOwner = "ca8b9f8d-9084-4b86-9860-c8c95e246d76";
    const historical = {
      id: "2f6fbd7e-7a54-4a43-9c1f-0d8c1a1e9f10",
      userId: previousOwner,
      lineSubjectFingerprint: identity.fingerprint,
      lineSubjectFingerprintKeyId: identity.keyId,
      unlinkedAt: now,
      reconcileLeaseExpiresAt: null,
    };
    const harness = createLinkHarness({ history: [historical] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(harness.database)))
      .resolves.toEqual({ status: "LINKED", bindingId, lifecycleVersion: 1 });
    // A new binding for this User; the previous owner's binding (and its lifecycle history) is never reassigned.
    expect(harness.tx.lineAccountBinding.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId, lineSubjectFingerprint: identity.fingerprint }) });
    expect(harness.tx.lineAccountBinding.update).not.toHaveBeenCalled();
    expect(harness.tx.lineAccountBinding.updateMany).toHaveBeenCalledWith({
      where: { id: historical.id, unlinkedAt: { not: null }, lineUserId: { not: null } },
      data: { lineUserId: null, providerCleanupState: LineProviderCleanupState.CONFIRMED_CLEAN },
    });
    expect(harness.tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      action: "line.account.cleanup.superseded", resourceId: historical.id,
    }) }));
  });

  it("asks to retry while the previous owner's Rich Menu cleanup lease is active", async () => {
    const identity = createLineSubjectFingerprint(lineSubject);
    const harness = createLinkHarness({ history: [{
      id: "2f6fbd7e-7a54-4a43-9c1f-0d8c1a1e9f10", userId: "ca8b9f8d-9084-4b86-9860-c8c95e246d76",
      lineSubjectFingerprint: identity.fingerprint, lineSubjectFingerprintKeyId: identity.keyId,
      unlinkedAt: now, reconcileLeaseExpiresAt: new Date(now.getTime() + 30_000),
    }] });
    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(harness.database)))
      .rejects.toMatchObject({ code: "LINE_PROVIDER_TRANSIENT" });
    expect(harness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
    expect(harness.tx.lineAccountBinding.updateMany).not.toHaveBeenCalled();
  });

  it("fails closed on an incompatible retained fingerprint key version using targeted queries", async () => {
    const incompatible = {
      id: bindingId,
      userId,
      lineSubjectFingerprint: "b".repeat(64),
      lineSubjectFingerprintKeyId: "legacy-key-version",
      unlinkedAt: now,
    };
    const harness = createLinkHarness({ history: [incompatible] });

    await expect(linkLineAccount({ intentId, challenge, idToken: "token" }, dependencies(harness.database)))
      .rejects.toMatchObject({ code: "LINE_BINDING_CONFLICT" });

    expect(harness.tx.lineAccountBinding.findFirst).toHaveBeenCalledWith({
      where: {
        lineSubjectFingerprint: { not: "" },
        lineSubjectFingerprintKeyId: { not: createLineSubjectFingerprint(lineSubject).keyId },
      },
      select: { id: true },
    });
    expect(harness.tx.lineAccountBinding.create).not.toHaveBeenCalled();
  });

  it("authoritatively unlinks locally and leaves provider cleanup for post-commit", async () => {
    const intent = activeIntent(LineAccountAction.UNLINK);
    const activeBinding = { id: bindingId, lineUserId: lineSubject, lifecycleVersion: 8 };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findUnique: vi.fn().mockResolvedValue({ status: UserStatus.ACTIVE, person: { givenName: null, familyName: null } }) },
      lineAccountActionIntent: { findUnique: vi.fn().mockResolvedValue(intent), update: vi.fn().mockResolvedValue({}) },
      lineAccountBinding: {
        findFirst: vi.fn().mockResolvedValue(activeBinding),
        update: vi.fn().mockResolvedValue({ id: bindingId, lifecycleVersion: 9 }),
      },
      auditEvent: { create: vi.fn().mockResolvedValue({}) },
    };
    const database = {
      user: { findUnique: vi.fn().mockResolvedValue({ status: UserStatus.ACTIVE, person: { givenName: null, familyName: null } }) },
      lineAccountActionIntent: { findUnique: vi.fn().mockResolvedValue(intent) },
      $transaction: vi.fn(async (operation) => operation(tx)),
    };
    const result = await unlinkLineAccount({ intentId, challenge }, {
      database: database as unknown as PrismaClient,
      currentSession: async () => session,
      now: () => now,
      disconnectionReadinessUnavailable: true,
    });
    expect(result).toEqual({ status: "UNLINKED", bindingId, lifecycleVersion: 9 });
    expect(tx.lineAccountBinding.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: bindingId },
      data: expect.objectContaining({
        unlinkedAt: now,
        lifecycleVersion: { increment: 1 },
        presentationRole: null,
        providerCleanupState: LineProviderCleanupState.PENDING,
        menuExpectedKey: "UNLINKED",
      }),
    }));
    expect(JSON.stringify(tx.lineAccountBinding.update.mock.calls)).not.toContain(lineSubject);
    expect(tx.auditEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ metadata: { disconnectionReadiness: "UNAVAILABLE" } }),
    }));
  });

  it("does not issue self-service intents for non-ACTIVE DEMI users", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findUnique: vi.fn().mockResolvedValue({ status: UserStatus.SUSPENDED }) },
    };
    const database = { $transaction: vi.fn(async (operation) => operation(tx)) };
    await expect(createLineAccountIntent(LineAccountAction.LINK, {
      database: database as unknown as PrismaClient,
      currentSession: async () => session,
      now: () => now,
    })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("bounds how often an authenticated user can create short-lived action intents", async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      user: { findUnique: vi.fn().mockResolvedValue({ status: UserStatus.ACTIVE, person: { givenName: null, familyName: null } }) },
      lineAccountBinding: { findFirst: vi.fn() },
      lineAccountActionIntent: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        count: vi.fn().mockResolvedValue(5),
        create: vi.fn(),
      },
    };
    const database = { $transaction: vi.fn(async (operation) => operation(tx)) };
    await expect(createLineAccountIntent(LineAccountAction.LINK, {
      database: database as unknown as PrismaClient,
      currentSession: async () => session,
      now: () => now,
    })).rejects.toMatchObject({ code: "LINE_RATE_LIMITED" });
    expect(tx.lineAccountActionIntent.create).not.toHaveBeenCalled();
  });

  it("keeps unlink available for an ACTIVE account with no operational workspace", async () => {
    const observedAt = new Date("2026-10-26T05:00:00.000Z");
    const findActiveBinding = vi.fn().mockResolvedValue({
      reachability: LineReachability.FRIEND,
      reachabilityObservedAt: observedAt,
      menuSyncState: LineMenuSyncState.UNKNOWN,
      providerCleanupState: null,
    });
    const database = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: userId,
          personId: "d1a0b194-e404-4688-a7d4-42c693e2a112",
          status: UserStatus.ACTIVE,
          roles: [],
          memberships: [],
          osmHospitalRelationships: [],
        }),
      },
      lineAccountBinding: {
        findFirst: findActiveBinding,
      },
    };
    await expect(getLineAccountSummary({ database: database as unknown as PrismaClient, currentSession: async () => session }))
      .resolves.toMatchObject({ status: "INELIGIBLE", canUnlink: true, reachability: LineReachability.FRIEND, reachabilityObservedAt: observedAt });
    expect(findActiveBinding).toHaveBeenCalledWith(expect.objectContaining({
      select: expect.objectContaining({ reachabilityObservedAt: true }),
    }));
  });
});
