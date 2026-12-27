import { LineAccountAction, Role, UserStatus, type PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import resetDatabase from "./database-isolation.global-setup";
import { LAYERS, processWithKeys, type KeyProcess } from "./support/identity-hash-keys";
import { accountCreationLegalFields } from "./support/legal";
import { thaiNationalId } from "./support/national-id";

/** ADR-0046: a process whose identity hash keys are not those of the database writes no hash. */

const db: PrismaClient = getPrisma();
const OTHER_SECRET = "another-identity-hash-secret-at-least-32-characters";

const state = () => db.identityHashKeyState.findMany({ select: { id: true, layers: true, checkValue: true } });
const counts = async () => ({
  persons: await db.person.count(), sessions: await db.accountSession.count(),
  bindings: await db.lineAccountBinding.count(), invitations: await db.caregiverInvitation.count(),
});
const refused = { code: "INFRASTRUCTURE" };

async function account(process: KeyProcess, roles: Role[]): Promise<{ actor: ActorContext; nationalId: string }> {
  const nationalId = thaiNationalId();
  const person = await process.identity.resolvePerson({ identity: { namespace: "thai-national-id", value: nationalId }, givenName: "ทดสอบ" });
  const user = await db.user.create({ data: {
    personId: person.id, status: UserStatus.ACTIVE, authSubject: randomUUID(), roles: { create: roles.map(role => ({ role })) },
  } });
  if (roles.includes(Role.PATIENT)) await db.patientProfile.create({ data: { personId: person.id } });
  return { nationalId, actor: { userId: user.id, personId: person.id, roles, hospitalMemberships: [], osmHospitalRelationships: [] } };
}

beforeEach(async () => {
  vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
  vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
  await resetDatabase();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
// The next file starts with the ordinary keys and records them itself.
afterAll(async () => { await resetDatabase(); await db.$disconnect(); });

describe("the recorded keys", () => {
  it("are one protected row without browser access", async () => {
    expect(await db.$queryRaw`
      SELECT relrowsecurity AND pg_get_userbyid(relowner) = current_user
        AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = c.oid)
        AND NOT EXISTS (SELECT FROM aclexplode(coalesce(relacl, acldefault('r', relowner))) WHERE grantee = 0) AS protected
      FROM pg_class c WHERE c.oid = 'public."IdentityHashKeyState"'::regclass`).toEqual([{ protected: true }]);
    // The disposable database grants both roles on creation, so this proves the REVOKE of the migration.
    expect(await db.$queryRaw`
      SELECT rolname, has_table_privilege(rolname, 'public."IdentityHashKeyState"',
        'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') AS privileged
      FROM pg_roles WHERE rolname IN ('anon', 'authenticated') ORDER BY rolname
    `).toEqual([{ rolname: "anon", privileged: false }, { rolname: "authenticated", privileged: false }]);
    const checkValue = "0".repeat(64);
    await expect(db.identityHashKeyState.create({ data: { id: 2, layers: 1, checkValue } })).rejects.toThrow("IdentityHashKeyState_single_row_check");
    await expect(db.identityHashKeyState.create({ data: { layers: 0, checkValue } })).rejects.toThrow("IdentityHashKeyState_layers_check");
  });

  it("are written once by concurrent first uses, on a plain client and in Serializable transactions", async () => {
    const app = await processWithKeys(LAYERS.one);
    const { runSerializableTransaction } = await import("@/lib/db/serializable-transaction");
    const create = (index: number) => {
      const input = { identity: { namespace: "thai-national-id", value: thaiNationalId() } };
      return index % 2 === 0
        ? app.identity.createPerson(input)
        : runSerializableTransaction(db, tx => app.identity.createPerson(input, app.identity.createIdentityStore(tx)), 10);
    };
    const created = await Promise.all(Array.from({ length: 8 }, (_, index) => create(index)));

    expect(new Set(created.map(({ id }) => id)).size).toBe(8);
    expect(await state()).toEqual([{ id: 1, ...app.keyState.configuredIdentityHashKeyState() }]);
  });

  it("are checked in the transaction of the insert, also when the store has a plain client", async () => {
    const app = await processWithKeys(LAYERS.one);
    const input = { identity: { namespace: "thai-national-id", value: thaiNationalId() } };
    await app.identity.createPerson(input);
    await db.identityHashKeyState.deleteMany();
    // The insert fails, so the row that the same transaction recorded must be gone too.
    await expect(app.identity.createIdentityStore(db).createPerson({
      identityKeyHash: app.identity.hashIdentityReference(input.identity),
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await state()).toEqual([]);
  });
});

describe.each([
  ["another secret", LAYERS.one, LAYERS.one, OTHER_SECRET],
  ["one layer too many", LAYERS.one, LAYERS.two, undefined],
  ["one layer too few", LAYERS.two, LAYERS.one, undefined],
])("a process with %s", (_label, recorded, configured, secret) => {
  let right: KeyProcess;
  let wrong: KeyProcess;
  let patient: Awaited<ReturnType<typeof account>>;
  let legal: Awaited<ReturnType<typeof accountCreationLegalFields>>;
  let before: Awaited<ReturnType<typeof counts>>;
  let recordedState: Awaited<ReturnType<typeof state>>;
  const sessionId = randomUUID();
  const errors = vi.fn();

  beforeEach(async () => {
    right = await processWithKeys(recorded);
    patient = await account(right, [Role.PATIENT]);
    const hash = right.session.hashAccountSessionId(sessionId);
    expect(await right.registry.authorizeAccountSession(patient.actor, hash, "LOGIN", null)).toBe("ALLOWED");
    expect(await right.registry.revokeCurrentAccountSessionOnSignOut(patient.actor.userId, hash)).toBe(true);
    legal = await accountCreationLegalFields(db);
    wrong = await processWithKeys(configured, secret);
    await wrong.signIn.signedInActor(patient.actor);
    before = await counts();
    recordedState = await state();
    errors.mockReset();
    vi.spyOn(console, "error").mockImplementation(errors);
  });
  afterEach(async () => {
    expect(await counts()).toEqual(before);
    expect(await state()).toEqual(recordedState);
  });

  const nothingStored = async (work: Promise<unknown>) => {
    await expect(work).rejects.toMatchObject(refused);
    // One report, with the class of the problem only.
    expect(errors.mock.calls.map(([, report]) => report)).toEqual([expect.objectContaining({ scope: "identity.hash-keys", errorClass: "Error" })]);
    const logged = JSON.stringify(errors.mock.calls);
    for (const value of [recordedState[0].checkValue, process.env.IDENTITY_HASH_SECRET, patient.nationalId]) expect(logged).not.toContain(value);
  };

  it("finds nobody and creates no second Person", async () => {
    expect(await wrong.login.resolvePasswordLoginIdentity(patient.nationalId)).toBeNull();
    await nothingStored(wrong.identity.resolvePerson({ identity: { namespace: "thai-national-id", value: patient.nationalId } }));
  });

  it("refuses a revoked session instead of enrolling it again", async () => {
    await nothingStored(wrong.registry.authorizeAccountSession(patient.actor, wrong.session.hashAccountSessionId(sessionId), "REQUEST", null));
  });

  it("links no LINE account", async () => {
    const dependencies = {
      database: db, currentSession: async () => ({ userId: patient.actor.userId, sessionHash: "a".repeat(64) }),
      verifyIdentity: async () => ({ subject: `U${"1".repeat(32)}` }), verifyCurrentPassword: async () => undefined,
      attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
    };
    const intent = await wrong.account.createLineAccountIntent(LineAccountAction.LINK, dependencies);
    await nothingStored(wrong.account.linkLineAccount({ ...intent, idToken: "token", currentPassword: "password" }, dependencies));
  });

  it("issues no caregiver invitation", async () => {
    await nothingStored(wrong.invitations.createCaregiverInvitation(patient.actor, { nationalId: thaiNationalId() }));
  });

  it("creates no account from an invitation, a bootstrap or an onboarding", async () => {
    const names = { givenName: "ทดสอบ", familyName: "กุญแจผิด" };
    const password = { password: "correct-horse-battery-staple", passwordConfirmation: "correct-horse-battery-staple" };
    // Issued under the wrong key as well; otherwise the claim already ends at the comparison with the invitation.
    const nationalId = thaiNationalId();
    const token = "t".repeat(43);
    const { hashCaregiverInvitationToken } = await import("@/modules/family/services/caregiver-invitation-token-service");
    const { id: patientProfileId } = await db.patientProfile.findUniqueOrThrow({ where: { personId: patient.actor.personId } });
    const issuedAt = new Date();
    await db.caregiverInvitation.create({ data: {
      patientProfileId, issuedByUserId: patient.actor.userId, tokenHash: hashCaregiverInvitationToken(token),
      recipientIdentityKeyHash: wrong.identity.hashIdentityReference({ namespace: "thai-national-id", value: nationalId }),
      issuedAt, expiresAt: new Date(issuedAt.getTime() + 24 * 60 * 60_000), requestedScopes: { appointmentRelationshipIds: [], resources: [] },
    } });
    before = await counts();
    const deleteProviderIdentity = vi.fn(async () => undefined);
    await nothingStored(wrong.claim.createCaregiverAccountFromInvitation({ token, nationalId, ...names, ...password, ...legal }, { ipAddress: "203.0.113.1" }, {
      database: db, rateLimiter: { consume: async () => true }, deleteProviderIdentity,
      createProviderIdentity: async ({ userId }) => ({ authSubject: randomUUID(), providerLoginAlias: `${userId}@test.invalid` }),
    }));
    expect(deleteProviderIdentity).toHaveBeenCalledOnce();

    errors.mockReset();
    const provisionIdentity = vi.fn();
    await nothingStored(wrong.bootstrap.bootstrapPlatformAdmin(
      { nationalId: "DEMI-ADMIN-ROOT", ...names, password: password.password, acceptLegal: legal.acceptLegal }, { provisionIdentity }));

    errors.mockReset();
    await db.hospital.create({ data: { hospitalCode: "KEYS-1", name: "โรงพยาบาลทดสอบกุญแจ", status: "PENDING_VERIFICATION",
      serviceAreaEligibility: { create: { kind: "PARENT", verifiedAt: new Date() } } } });
    await nothingStored(wrong.onboarding.submitHospitalOnboarding(
      { hospitalCode: "KEYS-1", nationalId: thaiNationalId(), ...names, ...password, ...legal }, { ipAddress: "203.0.113.2" },
      { provisionIdentity, rateLimiter: { consume: async () => true } }));
    expect(provisionIdentity).not.toHaveBeenCalled();
  });

  it("is not ready, without writing", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role");
    vi.stubEnv("SUPABASE_PATIENT_EVIDENCE_BUCKET", "test-evidence");
    vi.stubEnv("DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "r".repeat(32));
    vi.resetModules();
    const { GET } = await import("../../app/api/health/route");
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "unavailable", checks: { database: true, migrations: true, configuration: true, identityHashKeys: false, jitOff: true },
    });
  });
});

it("reports ready before the first use and records nothing", async () => {
  const app = await processWithKeys(LAYERS.one);
  expect(await app.readiness.getApplicationReadiness({ configurationValid: () => true })).toMatchObject({ ready: true, checks: { identityHashKeys: true } });
  expect(await state()).toEqual([]);
});
