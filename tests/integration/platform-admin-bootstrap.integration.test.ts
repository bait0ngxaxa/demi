import { type Prisma, PrismaClient, Role, UserStatus } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import {
  PasswordAuthProvisioningReconciliationError,
} from "@/modules/auth/services/password-auth-provisioning-service";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import {
  bootstrapPlatformAdmin,
  type PlatformAdminBootstrapDependencies,
} from "@/modules/platform-admin-bootstrap/services/platform-admin-bootstrap-service";
import { InfrastructureError } from "@/shared/errors/application-error";
import { accountCreationLegalFields, clearLegalRecords, publishNewerLegalVersion } from "./support/legal";

const prisma = getPrisma();

let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(prisma);
});

const nationalIds = {
  happy: "DEMI-ADMIN-ROOT",
  existingAdmin: "1000000000017",
  existingIdentity: "1000000000025",
  providerFailure: "1000000000033",
  providerReconciliation: "1000000000041",
  unexpectedState: "1000000000050",
  concurrentFirst: "1000000000068",
  concurrentSecond: "1000000000076",
};

const baseInput = {
  givenName: "ผู้ดูแล",
  familyName: "ระบบ",
  password: "correct-horse-battery-staple",
};

async function clearDatabase(): Promise<void> {
  await clearLegalRecords(prisma);
  await prisma.auditEvent.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.workforceActivation.deleteMany();
  await prisma.osmHospitalRelationship.deleteMany();
  await prisma.hospitalOnboardingApplication.deleteMany();
  await prisma.hospitalMembership.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    prisma.hospitalServiceArea.deleteMany(),
  ]);
  await prisma.hospitalServiceAreaEligibility.deleteMany();
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

function inputFor(nationalId: string) {
  return { ...baseInput, nationalId, acceptLegal: LEGAL.acceptLegal };
}

function createProviderProvisioner(authSubject: string) {
  return async ({ userId }: { userId: string; password: string }) => {
    await prisma.user.update({ where: { id: userId }, data: { authSubject } });
    return { userId, authSubject };
  };
}

function createDependencies(
  authSubject: string,
  deleteProviderIdentity: (subject: string) => Promise<void> = async () => undefined,
): PlatformAdminBootstrapDependencies {
  return {
    provisionIdentity: createProviderProvisioner(authSubject),
    deleteProviderIdentity,
  };
}

describe("Phase 3C platform admin bootstrap PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await clearDatabase();
    await prisma.$disconnect();
  });

  it("creates one ACTIVE ADMIN with no hospital role or membership and writes bounded audit", async () => {
    const providerSubject = "11111111-1111-4111-8111-111111111111";

    const result = await bootstrapPlatformAdmin(
      inputFor(nationalIds.happy),
      createDependencies(providerSubject),
    );

    const person = await prisma.person.findUnique({
      where: {
        identityKeyHash: hashIdentityReference({
          namespace: "thai-national-id",
          value: nationalIds.happy,
        }),
      },
      select: { id: true, identityKeyHash: true },
    });
    const user = await prisma.user.findUnique({
      where: { id: result.userId },
      select: {
        status: true,
        authSubject: true,
        roles: { select: { role: true } },
        memberships: true,
      },
    });
    const audit = await prisma.auditEvent.findFirst({
      where: { action: "platform_admin.bootstrapped", resourceId: result.userId },
      select: { actorUserId: true, resourceType: true, metadata: true },
    });

    expect(person?.id).toBeTruthy();
    expect(person?.identityKeyHash).not.toContain(nationalIds.happy);
    expect(user).toEqual({
      status: UserStatus.ACTIVE,
      authSubject: providerSubject,
      roles: [{ role: Role.ADMIN }],
      memberships: [],
    });
    expect(audit).toEqual({
      actorUserId: null,
      resourceType: "User",
      metadata: { role: Role.ADMIN, source: "trusted_cli" },
    });
    expect(JSON.stringify(audit?.metadata)).not.toContain(nationalIds.happy);
    expect(JSON.stringify(audit?.metadata)).not.toContain(baseInput.password);
    expect(await prisma.userRole.count({ where: { role: Role.ADMIN } })).toBe(1);
    expect(await prisma.userRole.count({ where: { role: Role.HOSPITAL } })).toBe(0);
    expect(await prisma.hospitalMembership.count()).toBe(0);
  });

  it("refuses to create a second admin regardless of existing admin status", async () => {
    const person = await prisma.person.create({
      data: { identityKeyHash: "integration-existing-admin" },
    });
    const existingAdmin = await prisma.user.create({
      data: { personId: person.id, status: UserStatus.SUSPENDED },
    });
    await prisma.userRole.create({ data: { userId: existingAdmin.id, role: Role.ADMIN } });
    const provisionIdentity = vi.fn();

    await expect(
      bootstrapPlatformAdmin(inputFor(nationalIds.existingAdmin), {
        provisionIdentity,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.userRole.count({ where: { role: Role.ADMIN } })).toBe(1);
  });

  it("does not overwrite an existing Person/User or grant ADMIN", async () => {
    const person = await prisma.person.create({
      data: {
        identityKeyHash: hashIdentityReference({
          namespace: "thai-national-id",
          value: nationalIds.existingIdentity,
        }),
      },
    });
    const user = await prisma.user.create({
      data: { personId: person.id, status: UserStatus.ACTIVE, authSubject: "existing-subject" },
    });
    await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
    const provisionIdentity = vi.fn();

    await expect(
      bootstrapPlatformAdmin(inputFor(nationalIds.existingIdentity), {
        provisionIdentity,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      prisma.user.findUnique({
        where: { id: user.id },
        select: { status: true, authSubject: true, roles: true },
      }),
    ).resolves.toEqual({
      status: UserStatus.ACTIVE,
      authSubject: "existing-subject",
      roles: [{ userId: user.id, role: Role.HOSPITAL, createdAt: expect.any(Date) }],
    });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.userRole.count({ where: { role: Role.ADMIN } })).toBe(0);
  });

  it("rejects a blank or oversized admin identifier without creating any local or provider state", async () => {
    const provisionIdentity = vi.fn();

    await expect(
      bootstrapPlatformAdmin(inputFor(" ".repeat(33)), { provisionIdentity }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(0);
    expect(provisionIdentity).not.toHaveBeenCalled();
  });

  it("compensates the new local identity when provider provisioning fails", async () => {
    const provisionIdentity = vi
      .fn()
      .mockRejectedValue(new InfrastructureError("provider unavailable"));

    await expect(
      bootstrapPlatformAdmin(inputFor(nationalIds.providerFailure), { provisionIdentity }),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.userRole.count()).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(0);
  });

  it("preserves only reconciliation-required provisioned local state", async () => {
    const provisionIdentity = vi
      .fn()
      .mockRejectedValue(new PasswordAuthProvisioningReconciliationError());

    await expect(
      bootstrapPlatformAdmin(inputFor(nationalIds.providerReconciliation), {
        provisionIdentity,
      }),
    ).rejects.toMatchObject({
      code: "INFRASTRUCTURE",
      requiresReconciliation: true,
    });

    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count({ where: { status: UserStatus.PROVISIONED } })).toBe(1);
    expect(await prisma.userRole.count()).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(0);
  });

  it("does not repair a target User whose status changed before finalization", async () => {
    const providerSubject = "22222222-2222-4222-8222-222222222222";
    const deleteProviderIdentity = vi.fn().mockResolvedValue(undefined);
    const provisionIdentity = async ({ userId }: { userId: string; password: string }) => {
      await prisma.user.update({
        where: { id: userId },
        data: { authSubject: providerSubject, status: UserStatus.ACTIVE },
      });
      return { userId, authSubject: providerSubject };
    };

    await expect(
      bootstrapPlatformAdmin(inputFor(nationalIds.unexpectedState), {
        provisionIdentity,
        deleteProviderIdentity,
      }),
    ).rejects.toMatchObject({
      code: "INFRASTRUCTURE",
      requiresReconciliation: true,
    });

    const person = await prisma.person.findUnique({
      where: {
        identityKeyHash: hashIdentityReference({
          namespace: "thai-national-id",
          value: nationalIds.unexpectedState,
        }),
      },
      select: { id: true },
    });
    const user = await prisma.user.findUnique({
      where: { personId: person?.id ?? "" },
      select: { status: true, authSubject: true, roles: true },
    });

    expect(user?.status).toBe(UserStatus.ACTIVE);
    expect(user?.authSubject).toBe(providerSubject);
    expect(user?.roles).toHaveLength(0);
    // The User is ACTIVE, so its credential is never destroyed: an operator reconciles it.
    expect(deleteProviderIdentity).not.toHaveBeenCalled();
    expect(await prisma.userRole.count({ where: { role: Role.ADMIN } })).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(0);
  });

  it("allows only one concurrent first-admin bootstrap and compensates the loser", async () => {
    const providerSubjects = new Set([
      "44444444-4444-4444-8444-444444444444",
      "55555555-5555-4555-8555-555555555555",
    ]);
    const deletedProviderSubjects: string[] = [];
    const providers: Array<PlatformAdminBootstrapDependencies> = [
      {
        provisionIdentity: createProviderProvisioner([...providerSubjects][0]),
        deleteProviderIdentity: async (subject) => {
          deletedProviderSubjects.push(subject);
        },
      },
      {
        provisionIdentity: createProviderProvisioner([...providerSubjects][1]),
        deleteProviderIdentity: async (subject) => {
          deletedProviderSubjects.push(subject);
        },
      },
    ];

    const outcomes = await Promise.allSettled([
      bootstrapPlatformAdmin(inputFor(nationalIds.concurrentFirst), providers[0]),
      bootstrapPlatformAdmin(inputFor(nationalIds.concurrentSecond), providers[1]),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    expect(await prisma.userRole.count({ where: { role: Role.ADMIN } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "platform_admin.bootstrapped" } })).toBe(1);
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    // Depending on the serialization winner, the loser may fail before or
    // after provider provisioning. Both paths must leave exactly one local
    // admin and no leaked provider subject.
    expect(deletedProviderSubjects.length).toBeLessThanOrEqual(1);
    expect(deletedProviderSubjects.every((subject) => providerSubjects.has(subject))).toBe(true);
  });
});

describe("platform admin bootstrap ambiguous finalization and compensation", () => {
  const subject = "66666666-6666-4666-8666-666666666666";
  /** Interactive transactions in order: 1 identity, 2 finalization, 3 mapping detachment, 4 local cleanup. */
  const FINALIZATION = 2;
  const DETACHMENT = 3;
  const LOCAL_CLEANUP = 4;
  const lostConnection = () => new Error("Server has closed the connection");

  type Operation = (transaction: Prisma.TransactionClient) => Promise<unknown>;
  type Transact = (operation: Operation, options?: object) => Promise<unknown>;
  /** `onBegin` runs first inside the service's own transaction, so it sees the backend that runs its statements. */
  type Intercept = (call: number, run: (onBegin?: Operation) => Promise<unknown>) => Promise<unknown>;

  /** Every statement and transaction still runs on PostgreSQL; only the outcome the service observes is altered. */
  function interceptedDatabase(intercept: Intercept, readUser?: () => Promise<unknown>): PrismaClient {
    let calls = 0;
    return new Proxy(prisma, {
      get(target, property) {
        if (property === "$transaction") {
          return (operation: Operation, options?: object) => {
            calls += 1;
            return intercept(calls, (onBegin) => (target.$transaction as Transact)(async (transaction) => {
              await onBegin?.(transaction);
              return operation(transaction);
            }, options));
          };
        }
        if (property === "user" && readUser) {
          return new Proxy(target.user, {
            get: (delegate, method) => method === "findUnique" ? readUser : Reflect.get(delegate, method),
          });
        }
        return Reflect.get(target, property);
      },
    });
  }

  function failBefore(call: number): Intercept {
    return (current, run) => current === call ? Promise.reject(lostConnection()) : run();
  }

  const backendPid = async (transaction: Prisma.TransactionClient): Promise<number> =>
    (await transaction.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`)[0].pid;

  /** The backends that block exactly `waiterPid`; lock waits of any other session are not in the answer. */
  const blockersOf = async (waiterPid: number): Promise<number[]> =>
    (await prisma.$queryRaw<{ blockers: number[] }[]>`SELECT pg_blocking_pids(${waiterPid}::int) AS "blockers"`)[0].blockers;

  const untilBlockedBy = (waiterPid: number, holderPid: number): Promise<void> => vi.waitFor(async () => {
    expect(await blockersOf(waiterPid)).toEqual([holderPid]);
  }, { timeout: 3_000, interval: 20 });

  function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((settle) => { resolve = settle; });
    return { promise, resolve };
  }

  const readTarget = () => prisma.user.findFirstOrThrow({
    select: { id: true, status: true, authSubject: true, roles: { select: { role: true } } },
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await clearDatabase();
  });

  it("recovers a finalization that committed although its acknowledgement was lost", async () => {
    const deleteProviderIdentity = vi.fn(async () => undefined);
    const database = interceptedDatabase(async (call, run) => {
      const result = await run();
      if (call === FINALIZATION) throw lostConnection();
      return result;
    });

    const result = await bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      ...createDependencies(subject, deleteProviderIdentity), database,
    });

    expect(deleteProviderIdentity).not.toHaveBeenCalled();
    expect(await readTarget()).toEqual({
      id: result.userId, status: UserStatus.ACTIVE, authSubject: subject, roles: [{ role: Role.ADMIN }],
    });
    expect(await prisma.legalAcceptance.count({ where: { userId: result.userId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "platform_admin.bootstrapped" } })).toBe(1);
  });

  it("recovers a finalization that commits only after the outcome was first read", async () => {
    const otherConnection = new PrismaClient();
    const deleteProviderIdentity = vi.fn(async () => undefined);
    let commitLate: (() => Promise<unknown>) | null = null;
    const database = interceptedDatabase(async (call, run) => {
      if (call === FINALIZATION) {
        commitLate = run;
        throw lostConnection();
      }
      if (call === DETACHMENT) await commitLate?.();
      return run();
    });

    try {
      const result = await bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
        ...createDependencies(subject, deleteProviderIdentity), database,
      });
      expect(deleteProviderIdentity).not.toHaveBeenCalled();
      expect(await otherConnection.user.findUniqueOrThrow({ where: { id: result.userId }, select: { status: true, authSubject: true } }))
        .toEqual({ status: UserStatus.ACTIVE, authSubject: subject });
    } finally {
      await otherConnection.$disconnect();
    }
  });

  it("waits for a transaction still holding the User and preserves the identity it activates", async () => {
    const otherConnection = new PrismaClient();
    const deleteProviderIdentity = vi.fn(async () => undefined);
    const released = deferred();
    let holder: Promise<unknown> = Promise.resolve();
    let detachment: Promise<unknown> = Promise.resolve();
    // The service turns any error of this transaction into a reconciliation error, so the wait is asserted outside it.
    let observed: "nothing" | "detachment blocked by the holder" = "nothing";
    const database = interceptedDatabase(async (call, run) => {
      if (call === FINALIZATION) throw lostConnection();
      if (call !== DETACHMENT) return run();
      const { id } = await readTarget();
      const holding = deferred<number>();
      holder = otherConnection.$transaction(async (transaction) => {
        await transaction.user.update({ where: { id }, data: { status: UserStatus.ACTIVE } });
        holding.resolve(await backendPid(transaction));
        await released.promise;
      }, { timeout: 10_000 });
      const holderPid = await Promise.race([holding.promise, holder.then(() => Promise.reject(new Error("The holder ended early")))]);

      const detaching = deferred<number>();
      detachment = run(async (transaction) => detaching.resolve(await backendPid(transaction)));
      const detachmentPid = await Promise.race([detaching.promise, detachment.then(() => Promise.reject(new Error("The detachment did not wait")))]);
      await untilBlockedBy(detachmentPid, holderPid);
      observed = "detachment blocked by the holder";
      released.resolve();
      return detachment;
    });

    try {
      await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
        ...createDependencies(subject, deleteProviderIdentity), database,
      })).rejects.toMatchObject({ requiresReconciliation: true });
      expect(observed).toBe("detachment blocked by the holder");
      await holder;
      expect(deleteProviderIdentity).not.toHaveBeenCalled();
      expect(await readTarget()).toMatchObject({ status: UserStatus.ACTIVE, authSubject: subject, roles: [] });
    } finally {
      released.resolve();
      await Promise.allSettled([holder, detachment]);
      await otherConnection.$disconnect();
    }
  });

  it("does not take an unrelated lock wait for the observed one", async () => {
    const otherConnection = new PrismaClient();
    const released = deferred();
    const holding = deferred<number>();
    const waiting = deferred<number>();
    const lock = (transaction: Prisma.TransactionClient) => transaction.$executeRaw`SELECT pg_advisory_xact_lock(20261223)`;
    const holder = otherConnection.$transaction(async (transaction) => {
      await lock(transaction);
      holding.resolve(await backendPid(transaction));
      await released.promise;
    }, { timeout: 10_000 });
    let waiter: Promise<unknown> = Promise.resolve();

    try {
      const holderPid = await Promise.race([holding.promise, holder.then(() => Promise.reject(new Error("The holder ended early")))]);
      waiter = otherConnection.$transaction(async (transaction) => {
        waiting.resolve(await backendPid(transaction));
        await lock(transaction);
      }, { timeout: 10_000 });
      const waiterPid = await Promise.race([waiting.promise, waiter.then(() => Promise.reject(new Error("The waiter did not wait")))]);
      await untilBlockedBy(waiterPid, holderPid);

      // While that wait is real, a session outside it is not reported as blocked.
      await prisma.$transaction(async (transaction) => {
        expect(await blockersOf(await backendPid(transaction))).toEqual([]);
      });
    } finally {
      released.resolve();
      await Promise.allSettled([holder, waiter]);
      await otherConnection.$disconnect();
    }
  });

  it("compensates a finalization that failed before commit, detaching the mapping before the provider call", async () => {
    let mappingAtDeletion: string | null | undefined;
    const deleteProviderIdentity = vi.fn(async () => {
      mappingAtDeletion = (await readTarget()).authSubject;
    });

    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      ...createDependencies(subject, deleteProviderIdentity), database: interceptedDatabase(failBefore(FINALIZATION)),
    })).rejects.toSatisfy((error: unknown) =>
      error instanceof InfrastructureError && !("requiresReconciliation" in error));

    expect(deleteProviderIdentity).toHaveBeenCalledExactlyOnceWith(subject);
    expect(mappingAtDeletion).toBeNull();
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.userRole.count()).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(0);
  });

  it("deletes nothing when the finalization outcome cannot be read", async () => {
    const deleteProviderIdentity = vi.fn(async () => undefined);
    let failReads = false;
    const readUser = vi.fn(async () => {
      if (failReads) throw lostConnection();
      return prisma.user.findFirstOrThrow();
    });
    const database = interceptedDatabase(async (call, run) => {
      if (call !== FINALIZATION) return run();
      failReads = true;
      throw lostConnection();
    }, readUser);

    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      ...createDependencies(subject, deleteProviderIdentity), database,
    })).rejects.toMatchObject({ requiresReconciliation: true });

    expect(deleteProviderIdentity).not.toHaveBeenCalled();
    expect(await readTarget()).toMatchObject({ status: UserStatus.PROVISIONED, authSubject: subject });
  });

  it.each([
    ["the mapping changed", { authSubject: "77777777-7777-4777-8777-777777777777" }],
    ["the User became ACTIVE", { status: UserStatus.ACTIVE }],
    ["the User gained authority", { roles: { create: { role: Role.HOSPITAL } } }],
  ])("deletes nothing when %s before the conditional detachment", async (_label, change) => {
    const deleteProviderIdentity = vi.fn(async () => undefined);
    const database = interceptedDatabase(async (call, run) => {
      if (call === FINALIZATION) throw lostConnection();
      if (call === DETACHMENT) await prisma.user.update({ where: { id: (await readTarget()).id }, data: change });
      return run();
    });

    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      ...createDependencies(subject, deleteProviderIdentity), database,
    })).rejects.toMatchObject({ requiresReconciliation: true });

    expect(deleteProviderIdentity).not.toHaveBeenCalled();
    expect((await readTarget()).authSubject).toBe("authSubject" in change ? change.authSubject : subject);
  });

  it("does not take another administrator for its own success", async () => {
    const deleteProviderIdentity = vi.fn(async () => undefined);
    let otherAdminId = "";
    const database = interceptedDatabase(async (call, run) => {
      if (call === FINALIZATION) {
        const other = await prisma.user.create({
          data: {
            status: UserStatus.ACTIVE,
            person: { create: { identityKeyHash: "integration-other-admin" } },
            roles: { create: { role: Role.ADMIN } },
          },
        });
        otherAdminId = other.id;
      }
      return run();
    });

    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      ...createDependencies(subject, deleteProviderIdentity), database,
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(deleteProviderIdentity).toHaveBeenCalledExactlyOnceWith(subject);
    expect(await prisma.user.findMany({ select: { id: true } })).toEqual([{ id: otherAdminId }]);
  });

  it("keeps a recoverable local identity when provider deletion fails after the detachment", async () => {
    const provisionIdentity = async ({ userId }: { userId: string }) => {
      await prisma.user.update({
        where: { id: userId },
        data: { authSubject: subject, providerLoginAlias: `${userId}@auth.demi.internal` },
      });
      return { userId, authSubject: subject };
    };

    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
      provisionIdentity,
      deleteProviderIdentity: async () => { throw new Error("provider unavailable"); },
      database: interceptedDatabase(failBefore(FINALIZATION)),
    })).rejects.toMatchObject({ requiresReconciliation: true });

    const user = await prisma.user.findFirstOrThrow({ select: { id: true, status: true, authSubject: true, providerLoginAlias: true } });
    expect(user).toEqual({
      id: user.id, status: UserStatus.PROVISIONED, authSubject: null, providerLoginAlias: `${user.id}@auth.demi.internal`,
    });
    expect(await prisma.userRole.count()).toBe(0);
  });

  it.each([["detachment", DETACHMENT, 0], ["local cleanup", LOCAL_CLEANUP, 1]])(
    "requires reconciliation when the %s transaction fails",
    async (_label, call, providerDeletions) => {
      const deleteProviderIdentity = vi.fn(async () => undefined);
      const database = interceptedDatabase((current, run) =>
        current === FINALIZATION || current === call ? Promise.reject(lostConnection()) : run());

      await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
        ...createDependencies(subject, deleteProviderIdentity), database,
      })).rejects.toMatchObject({ requiresReconciliation: true });

      expect(deleteProviderIdentity).toHaveBeenCalledTimes(providerDeletions);
      expect(await readTarget()).toMatchObject({ status: UserStatus.PROVISIONED, roles: [] });
    },
  );

  it.each([["still ours", null, 1], ["changed", "77777777-7777-4777-8777-777777777777", 0]])(
    "after an unreadable provider mapping, compensates only when the identity is proven %s",
    async (_label, changedSubject, providerDeletions) => {
      const deleteProviderIdentity = vi.fn(async () => undefined);
      const database = interceptedDatabase((_call, run) => run(), async () => {
        if (changedSubject) {
          await prisma.user.update({ where: { id: (await readTarget()).id }, data: { authSubject: changedSubject } });
        }
        throw lostConnection();
      });

      await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), {
        ...createDependencies(subject, deleteProviderIdentity), database,
      })).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

      expect(deleteProviderIdentity).toHaveBeenCalledTimes(providerDeletions);
      expect(await prisma.user.count()).toBe(changedSubject ? 1 : 0);
    },
  );
});

describe("LG-1 operator legal acceptance at platform admin bootstrap (ADR-0028)", () => {
  beforeEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await clearDatabase();
  });

  it("refuses a missing or stale acceptance without creating an identity", async () => {
    const provisionIdentity = vi.fn();
    await expect(bootstrapPlatformAdmin({ ...baseInput, nationalId: nationalIds.happy } as never, { provisionIdentity }))
      .rejects.toMatchObject({ code: "VALIDATION" });
    await publishNewerLegalVersion(prisma, "TERMS", "bootstrap-terms-2");
    await expect(bootstrapPlatformAdmin(inputFor(nationalIds.happy), { provisionIdentity }))
      .rejects.toMatchObject({ name: "LegalVersionConflictError" });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.person.count()).toBe(0);
  });

  it("records the acceptance with source ADMIN_BOOTSTRAP and no channel", async () => {
    const result = await bootstrapPlatformAdmin(inputFor(nationalIds.happy), createDependencies("11111111-1111-4111-8111-111111111199"));
    expect(await prisma.legalAcceptance.findMany({ where: { userId: result.userId }, select: { termsVersionId: true, privacyVersionId: true, source: true, channel: true } }))
      .toEqual([{ ...LEGAL.acceptLegal, source: "ADMIN_BOOTSTRAP", channel: null }]);
  });
});
