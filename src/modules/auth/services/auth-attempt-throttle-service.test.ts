import { beforeEach, describe, expect, it, vi } from "vitest";

import { AUTH_ATTEMPT_THROTTLE, clearIdentityAttemptThrottle, createAuthAttemptThrottle, type AuthAttemptInput } from "./auth-attempt-throttle-service";

const mocks = vi.hoisted(() => ({ recordAuditEvent: vi.fn() }));

vi.mock("@/modules/audit/services/audit-service", () => ({ recordAuditEvent: mocks.recordAuditEvent }));

const NOW = new Date("2026-12-06T03:00:00.000Z");
const SECRET = "a-test-only-throttle-secret-with-32-chars";
const input: AuthAttemptInput = { scope: "PASSWORD_LOGIN", identityHash: "a".repeat(64), clientIp: "203.0.113.9", now: NOW };

type BucketRow = { failureCount: number; blockedUntil: Date | null };

/** Answers the upsert for the IDENTITY key first, then the IP key, as recordFailure issues them. */
function database(identityBucket: BucketRow, ipBucket: BucketRow) {
  const transaction = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValueOnce([identityBucket]).mockResolvedValueOnce([ipBucket]),
  };
  return {
    transaction,
    client: { $transaction: vi.fn(async (operation: (client: typeof transaction) => Promise<void>) => operation(transaction)) },
  };
}

function upsertThresholds(calls: unknown[][]): unknown[][] {
  return calls.map((call) => call.slice(1).filter((value) => typeof value === "number"));
}

describe("authentication attempt throttle thresholds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shares the IP key across a /64 and keeps identity-only checks for invalid addresses", async () => {
    const findMany = vi.fn<(query: { where: { keyHash: { in: string[] } } }) => Promise<never[]>>().mockResolvedValue([]);
    const throttle = createAuthAttemptThrottle({
      database: { authenticationAttemptThrottleBucket: { findMany } } as never, secret: SECRET,
    });
    for (const clientIp of ["2001:db8::1", "2001:db8::2", "invalid"]) {
      await throttle.isBlocked({ ...input, clientIp });
    }
    const keys = findMany.mock.calls.map(([query]) => query.where.keyHash.in);
    expect(keys[0]).toHaveLength(2);
    expect(keys[1]).toEqual(keys[0]);
    expect(keys[2]).toEqual(keys[0].slice(0, 1));
  });

  it("clears only the IDENTITY key of one scope and one identity", async () => {
    const findMany = vi.fn<(query: { where: { keyHash: { in: string[] } } }) => Promise<never[]>>().mockResolvedValue([]);
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const client = { authenticationAttemptThrottleBucket: { findMany, deleteMany } } as never;
    await createAuthAttemptThrottle({ database: client, secret: SECRET }).isBlocked(input);
    const [identityKey, ipKey] = findMany.mock.calls[0]?.[0].where.keyHash.in ?? [];

    await clearIdentityAttemptThrottle({ scope: input.scope, identityHash: input.identityHash }, { database: client, secret: SECRET });

    expect(ipKey).toBeTruthy();
    expect(deleteMany.mock.calls).toEqual([[{ where: { keyHash: { in: [identityKey] } } }]]);
  });

  it("caps, blocks and expires each key at its own dimension threshold: five per identity, thirty per IP", async () => {
    expect(AUTH_ATTEMPT_THROTTLE.maxFailures).toEqual({ IDENTITY: 5, IP: 30 });
    const { client, transaction } = database({ failureCount: 1, blockedUntil: null }, { failureCount: 1, blockedUntil: null });

    await createAuthAttemptThrottle({ database: client as never, secret: SECRET }).recordFailure(input);

    expect(upsertThresholds(transaction.$queryRaw.mock.calls)).toEqual([[5, 5, 5], [30, 30, 30]]);
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("audits the identity block at the 5th failure without auditing an IP key below thirty", async () => {
    const { client } = database({ failureCount: 5, blockedUntil: NOW }, { failureCount: 5, blockedUntil: null });

    await createAuthAttemptThrottle({ database: client as never, secret: SECRET }).recordFailure(input);

    expect(mocks.recordAuditEvent).toHaveBeenCalledOnce();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: "auth.password_login.throttled", metadata: { dimension: "IDENTITY", outcome: "BLOCKED" } }),
      expect.anything(),
    );
  });

  it("audits the IP block at the 30th failure only", async () => {
    const { client } = database({ failureCount: 1, blockedUntil: null }, { failureCount: 30, blockedUntil: NOW });

    await createAuthAttemptThrottle({ database: client as never, secret: SECRET }).recordFailure(input);

    expect(mocks.recordAuditEvent).toHaveBeenCalledOnce();
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { dimension: "IP", outcome: "BLOCKED" } }),
      expect.anything(),
    );
    expect(JSON.stringify(mocks.recordAuditEvent.mock.calls)).not.toContain("203.0.113.9");
  });

  it("does not audit again while a key is already blocked", async () => {
    const { client, transaction } = database({ failureCount: 5, blockedUntil: NOW }, { failureCount: 30, blockedUntil: NOW });
    transaction.$queryRaw.mockReset().mockResolvedValue([]);

    await createAuthAttemptThrottle({ database: client as never, secret: SECRET }).recordFailure(input);

    expect(transaction.$queryRaw.mock.calls[0]?.[0].join("")).toContain(`"blockedUntil" IS NULL`);
    expect(mocks.recordAuditEvent).not.toHaveBeenCalled();
  });
});
