import { LineAccountAction, Prisma, PrismaClient, Role } from "@prisma/client";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import { createReleaseLayout, runNode } from "../support/release-layout.mjs";
import resetDatabase from "./database-isolation.global-setup";
import { LAYERS, processWithKeys, WRAP_KEY_2, WRAP_KEY_3, type KeyProcess } from "./support/identity-hash-keys";
import { accountCreationLegalFields } from "./support/legal";
import { thaiNationalId } from "./support/national-id";

/** The rehearsal of ADR-0046: real services write the data, the keys are rotated twice, real services read it again. */

const db = getPrisma();
const NATIONAL_ID = "thai-national-id";
const password = "rehearsal-password-2026";
const names = { givenName: "ทดสอบ", familyName: "หมุนกุญแจ" };

const TABLES = {
  Person: ["identityKeyHash"],
  CaregiverInvitation: ["recipientIdentityKeyHash"],
  PatientAccessRequest: ["identityKeyHash"],
  AccountSession: ["sessionHash"],
  LineAccountBinding: ["lineSubjectFingerprint", "lineSubjectFingerprintKeyId"],
  LinePasswordRecoveryCapability: ["lineSubjectFingerprint"],
} as const;
type Snapshot = Record<string, { rest: unknown; hashes: unknown }[]>;

/** Every row of the six tables as stored, with the hash columns apart from everything else. */
async function snapshot(): Promise<Snapshot> {
  const result: Snapshot = {};
  for (const [table, columns] of Object.entries(TABLES)) {
    result[table] = await db.$queryRaw`
      SELECT to_jsonb(t) - ${[...columns]}::text[] AS "rest",
        (SELECT jsonb_object_agg(key, value) FROM jsonb_each(to_jsonb(t)) WHERE key = ANY(${[...columns]}::text[])) AS "hashes"
      FROM ${Prisma.raw(`"${table}"`)} AS t ORDER BY "id"`;
  }
  return result;
}
/** Run after processWithKeys, so that the service belongs to that process. */
const rotate = async (input: { mode: "DRY_RUN" | "APPLY"; batchSize?: number }) =>
  (await import("@/modules/identity/services/identity-hash-rotation-service")).rotateIdentityHashKeys(input);
const keyState = () => db.identityHashKeyState.findUniqueOrThrow({ where: { id: 1 } });
const everything = async () => ({ rows: await snapshot(), state: await keyState(), audits: await db.auditEvent.count() });

/** Only the hashes changed: each of them that exists, and nothing else in any row. */
function expectOnlyHashesChanged(before: Snapshot, after: Snapshot): void {
  for (const table of Object.keys(TABLES)) {
    expect(after[table].map(({ rest }) => rest), table).toEqual(before[table].map(({ rest }) => rest));
    after[table].forEach(({ hashes }, index) => {
      for (const [column, value] of Object.entries(hashes as Record<string, string | null>)) {
        const old = (before[table][index].hashes as Record<string, string | null>)[column];
        if (old === null || old === "") expect(value, `${table}.${column}`).toBe(old);
        else expect(value, `${table}.${column}`).not.toBe(old);
      }
    });
  }
}

const provisionIdentity = async ({ userId }: { userId: string }) => {
  const authSubject = randomUUID();
  await db.user.update({ where: { id: userId }, data: { authSubject } });
  return { userId, authSubject };
};

const lineSubject = () => `U${randomUUID().replaceAll("-", "")}`;
const throttle = { isBlocked: async () => false, recordFailure: async () => undefined };
const line = (userId: string, subject: string) => ({
  database: db, currentSession: async () => ({ userId, sessionHash: "a".repeat(64) }), verifyIdentity: async () => ({ subject }),
  verifyCurrentPassword: async () => undefined, attemptThrottle: throttle,
});
async function link(app: KeyProcess, userId: string, subject: string) {
  const dependencies = line(userId, subject);
  const intent = await app.account.createLineAccountIntent(LineAccountAction.LINK, dependencies);
  return app.account.linkLineAccount({ ...intent, idToken: "token", currentPassword: password }, dependencies);
}
async function unlink(app: KeyProcess, userId: string, subject: string) {
  const dependencies = line(userId, subject);
  return app.account.unlinkLineAccount(await app.account.createLineAccountIntent(LineAccountAction.UNLINK, dependencies), dependencies);
}

function recoveryDependencies(subject: string) {
  const sendPush = vi.fn(async (...message: string[]) => { void message; return { kind: "ACCEPTED" as const }; });
  return {
    database: db, lineLiffId: "1234567890-AbCdEf", flexMessages: false, attemptThrottle: throttle, sendPush,
    sendLineMessage: async () => ({ kind: "ACCEPTED" }),
    verifyIdentity: async () => ({ subject, verifiedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }),
    createReplacementIdentity: async ({ userId, resetId }: { userId: string; resetId: string }) => ({
      authSubject: randomUUID(), providerLoginAlias: `${userId}.${resetId}@auth.demi.internal`,
    }),
    deleteProviderIdentity: async () => undefined,
  };
}

/** A person is one Person row, whichever key layers find it. */
const personIdOf = async (app: KeyProcess, nationalId: string) =>
  (await app.identity.findPersonByIdentity({ namespace: NATIONAL_ID, value: nationalId }))?.id ?? null;

async function workbookText(buffer: Buffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  const values: string[] = [];
  workbook.eachSheet(sheet => sheet.eachRow(row => row.eachCell(cell => values.push(cell.text))));
  return values.join(" ");
}

const minimal = async (app: KeyProcess, count = 3) => {
  for (let index = 0; index < count; index += 1) {
    await app.identity.createPerson({ identity: { namespace: NATIONAL_ID, value: thaiNationalId() }, ...names });
  }
};

beforeEach(async () => {
  vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
  vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
  await resetDatabase();
});
afterEach(() => vi.unstubAllEnvs());
// Rows wrapped with the keys of this file must not reach the next one.
afterAll(async () => { await resetDatabase(); await db.$disconnect(); });

describe("the rotation rehearsal", () => {
  const layout = createReleaseLayout();
  beforeAll(() => { layout.switchTo(layout.addRelease("release-001", { sources: true })); });
  afterAll(() => layout.remove());

  /** The deployed command, with the new keys in its environment file only. */
  const command = (wrapKeys: string, ...args: string[]) => {
    layout.writeEnvironment({
      ...Object.fromEntries(["DATABASE_URL", "DIRECT_URL", "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "NEXT_PUBLIC_SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DEMI_NATIONAL_ID_KEYS", "DEMI_NATIONAL_ID_KEY_CURRENT"].map(name => [name, process.env[name] ?? ""])),
      DEMI_IDENTITY_HASH_WRAP_KEYS: wrapKeys,
    });
    return runNode([`--env-file=${layout.envFile}`, join(layout.current, "scripts", "identity-hash-rotate.mjs"), ...args], { cwd: layout.current });
  };

  it("keeps every person, session and LINE account through two rotations", async () => {
    let app = await processWithKeys(LAYERS.one);
    const legal = await accountCreationLegalFields(db);
    const credentials = { ...legal, password, passwordConfirmation: password };
    const hospital = await app.fixtures.hospital("โรงพยาบาลซ้อมหมุนกุญแจ");
    const second = await app.fixtures.hospital("โรงพยาบาลซ้อมหมุนกุญแจ สอง");
    let owner: ActorContext = await app.signIn.signedInActor(await app.fixtures.owner(hospital.id));
    const secondOwner = await app.fixtures.owner(second.id);

    // Patients through the import and their activation links; two links stay unused, one for each rotation.
    const patients = [];
    for (const nationalId of [thaiNationalId(), thaiNationalId(), thaiNationalId()]) {
      const personId = await app.fixtures.patient(owner, hospital.id, nationalId);
      const { id: userId } = await db.user.findUniqueOrThrow({ where: { personId } });
      const issued = await app.activation.issuePatientActivation(owner, { userId, targetHospitalId: hospital.id, reissue: false });
      if (!issued.activationToken) throw new Error("Expected an activation link");
      patients.push({ nationalId, personId, userId, token: issued.activationToken });
    }
    const [patient, ...waiting] = patients;
    await app.activation.completePatientActivation(patient.token, credentials, { provisionIdentity });

    // Staff and an อสม., both activated with their national ID.
    const people = { targetHospitalId: hospital.id, contactPhone: "0812345678", ...names };
    const staffId = thaiNationalId();
    const osmId = thaiNationalId();
    const staff = await app.workforce.provisionHospitalMember(owner, { ...people, nationalId: staffId, profession: "NURSE" });
    const osm = await app.workforce.provisionOsm(owner, { ...people, nationalId: osmId });
    for (const [created, nationalId] of [[staff, staffId], [osm, osmId]] as const) {
      if (!created.activationToken) throw new Error("Expected an activation link");
      await app.workforce.completeWorkforceActivation(created.activationToken, { ...credentials, nationalId }, { provisionIdentity });
    }
    const personIds = {
      patient: patient.personId,
      staff: (await db.user.findUniqueOrThrow({ where: { id: staff.userId } })).personId,
      osm: (await db.user.findUniqueOrThrow({ where: { id: osm.userId } })).personId,
    };

    // Two invitations to people without an account.
    let patientActor: ActorContext = await app.signIn.signedInActor({
      userId: patient.userId, personId: patient.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [],
    });
    const invited: { nationalId: string; token: string }[] = [];
    for (const nationalId of [thaiNationalId(), thaiNationalId()]) {
      invited.push({ nationalId, token: (await app.invitations.createCaregiverInvitation(patientActor, { nationalId })).plaintextToken });
    }

    // Two sessions, one of them revoked.
    const sessions = { active: randomUUID(), revoked: randomUUID() };
    for (const id of Object.values(sessions)) {
      expect(await app.registry.authorizeAccountSession(patient, app.session.hashAccountSessionId(id), "LOGIN", null)).toBe("ALLOWED");
    }
    expect(await app.registry.revokeCurrentAccountSessionOnSignOut(patient.userId, app.session.hashAccountSessionId(sessions.revoked))).toBe(true);

    // LINE: the patient and the อสม. are linked, the staff member unlinked; the อสม. has a pending recovery.
    const subjects = { patient: lineSubject(), staff: lineSubject(), osm: lineSubject() };
    await link(app, patient.userId, subjects.patient);
    await link(app, osm.userId, subjects.osm);
    const staffBinding = await link(app, staff.userId, subjects.staff);
    await unlink(app, staff.userId, subjects.staff);
    const recovery = recoveryDependencies(subjects.osm);
    await app.recovery.requestLinePasswordRecovery({ nationalId: osmId }, recovery);
    const { id: capabilityId } = await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: osm.userId } });
    const openRecovery = () => app.recovery.openLinePasswordRecovery({ capabilityId, idToken: "fresh-line-id-token-for-recovery" }, recovery);
    expect(await openRecovery()).toEqual({ status: "READY" });

    // A row of the retired request flow, and a binding whose fingerprint was removed.
    await db.patientAccessRequest.create({ data: {
      hospitalId: hospital.id, identityKeyHash: app.identity.hashIdentityReference({ namespace: NATIONAL_ID, value: patient.nationalId }),
    } });
    const { keyId } = (await import("@/modules/line/services/line-identity-fingerprint")).createLineSubjectFingerprint("U");
    await db.lineAccountBinding.create({ data: {
      userId: staff.userId, lineSubjectFingerprint: "", lineSubjectFingerprintKeyId: keyId, unlinkedAt: new Date(),
    } });

    const old = { [1]: LAYERS.one, [2]: LAYERS.two } as const;
    for (const round of [1, 2] as const) {
      const wrapKeys = round === 1 ? LAYERS.two : LAYERS.three;
      const before = await everything();
      const dry = await command(wrapKeys);
      expect(dry).toMatchObject({ code: 0, stderr: "" });
      expect(dry.stdout).toContain('"status":"READY"');
      expect(await everything()).toEqual(before);

      const applied = await command(wrapKeys, "--apply", "--batch-size", "2");
      expect(applied).toMatchObject({ code: 0, stderr: "" });
      expect(applied.stdout).toContain(`"status":"APPLIED","durationMs"`);
      const after = await everything();
      expectOnlyHashesChanged(before.rows, after.rows);
      expect(after.state).toMatchObject({ layers: round + 1 });
      const audit = await db.auditEvent.findMany({ where: { action: "identity.hash_keys.rotated" }, orderBy: { createdAt: "asc" } });
      expect(audit).toHaveLength(round);
      expect(audit[round - 1]).toMatchObject({ actorUserId: null, metadata: {
        fromLayers: round, toLayers: round + 1, persons: before.rows.Person.length, accountSessions: before.rows.AccountSession.length,
        lineBindings: before.rows.LineAccountBinding.length - 1, lineKeyIds: before.rows.LineAccountBinding.length,
        lineRecoveries: 1, patientAccessRequests: 1, caregiverInvitations: round === 1 ? 2 : 1,
      } });

      const again = await command(wrapKeys, "--apply");
      expect(again).toMatchObject({ code: 0, stderr: "" });
      expect(again.stdout).toContain('"status":"ALREADY_APPLIED"');
      expect(await everything()).toEqual(after);
      const output = [dry, applied, again].map(({ stdout }) => stdout).join("");
      for (const secret of [WRAP_KEY_2, WRAP_KEY_3, process.env.IDENTITY_HASH_SECRET ?? "", process.env.DIRECT_URL ?? "", patient.nationalId, after.state.checkValue]) {
        expect(output).not.toContain(secret);
      }

      // A process that was left running with the old environment can write none of the hashes.
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const stale = await processWithKeys(old[round]);
      const refused = { code: "INFRASTRUCTURE" };
      await expect(stale.identity.resolvePerson({ identity: { namespace: NATIONAL_ID, value: patient.nationalId } })).rejects.toMatchObject(refused);
      await expect(stale.registry.authorizeAccountSession(patient, stale.session.hashAccountSessionId(sessions.revoked), "REQUEST", null)).rejects.toMatchObject(refused);
      await expect(link(stale, staff.userId, subjects.staff)).rejects.toMatchObject(refused);
      const staleActor = await stale.signIn.signedInActor({ ...patientActor });
      await expect(stale.invitations.createCaregiverInvitation(staleActor, { nationalId: thaiNationalId() })).rejects.toMatchObject(refused);
      expect(await stale.readiness.getApplicationReadiness({ configurationValid: () => true })).toMatchObject({ ready: false, checks: { identityHashKeys: false } });
      vi.restoreAllMocks();
      expect((await db.person.count())).toBe(after.rows.Person.length);

      app = await processWithKeys(wrapKeys);
      owner = await app.signIn.signedInActor({ ...owner });
      patientActor = await app.signIn.signedInActor({ ...patientActor });
      expect(await app.readiness.getApplicationReadiness({ configurationValid: () => true })).toMatchObject({ ready: true });

      // The login lookup finds the same person.
      for (const [nationalId, personId] of [[patient.nationalId, personIds.patient], [staffId, personIds.staff], [osmId, personIds.osm]]) {
        expect(await personIdOf(app, nationalId)).toBe(personId);
        expect(await app.login.resolvePasswordLoginIdentity(nationalId)).toMatchObject({
          authSubject: (await db.user.findUniqueOrThrow({ where: { personId } })).authSubject,
        });
      }

      // An activation link and an invitation from before the rotation still work.
      const next = waiting[round - 1];
      await app.activation.completePatientActivation(next.token, credentials, { provisionIdentity });
      expect(await app.login.resolvePasswordLoginIdentity(next.nationalId)).not.toBeNull();
      const guest = invited[round - 1];
      const claimed = await app.claim.createCaregiverAccountFromInvitation({ ...credentials, ...names, ...guest }, { ipAddress: `203.0.113.${round}` }, {
        database: db, rateLimiter: { consume: async () => true }, deleteProviderIdentity: async () => undefined,
        createProviderIdentity: async ({ userId }) => ({ authSubject: randomUUID(), providerLoginAlias: `${userId}@test.invalid` }),
      });
      expect(await personIdOf(app, guest.nationalId)).toBe((await db.user.findUniqueOrThrow({ where: { id: claimed.userId } })).personId);

      // A mediated reset accepts the national ID of the staff member.
      const membership = await db.hospitalMembership.findFirstOrThrow({ where: { userId: staff.userId } });
      const reset = await app.reset.issueMediatedPasswordReset(owner, {
        targetKind: "staff", hospitalId: hospital.id, relationshipId: membership.id, mode: "IN_PERSON",
      }, { database: db });
      await app.reset.completeMediatedPasswordReset({
        token: reset.token, nationalId: staffId, newPassword: `${password}-${round}`, passwordConfirmation: `${password}-${round}`,
      }, recoveryDependencies(subjects.staff));

      // Importing the patient in another Hospital finds the same Person, and the export accepts the stored national ID.
      const persons = await db.person.count();
      const imported = await app.provisioning.provisionPatientFixture(secondOwner, {
        identity: { namespace: NATIONAL_ID, value: patient.nationalId }, targetHospitalId: second.id,
        givenName: "ผู้ป่วย", familyName: `เลขบัตร ${patient.nationalId.slice(-4)}`, hospitalNumber: "HN-SECOND",
      });
      expect(imported.personId).toBe(patient.personId);
      expect(await db.person.count()).toBe(persons);
      const report = await app.report.exportHospitalReportingWorkbook(owner, { hospitalId: hospital.id });
      expect(await workbookText(report.buffer)).toContain(patient.nationalId);

      // The active session goes on, the revoked one stays out.
      const session = (id: string) => app.registry.authorizeAccountSession(patient, app.session.hashAccountSessionId(id), "REQUEST", null);
      const registered = await db.accountSession.count({ where: { userId: patient.userId } });
      expect(await session(sessions.active)).toBe("ALLOWED");
      expect(await session(sessions.revoked)).toBe("REVOKED");
      expect(await db.accountSession.count({ where: { userId: patient.userId } })).toBe(registered);

      // LINE: idempotent link, conflict with another account, relink of the retained binding, unlink, recovery.
      await db.lineAccountActionIntent.deleteMany();
      expect(await link(app, patient.userId, subjects.patient)).toMatchObject({ status: "ALREADY_LINKED" });
      await expect(link(app, staff.userId, subjects.patient)).rejects.toMatchObject({ code: "LINE_BINDING_CONFLICT" });
      expect(await link(app, staff.userId, subjects.staff)).toMatchObject({ status: "LINKED", bindingId: staffBinding.bindingId });
      expect(await unlink(app, staff.userId, subjects.staff)).toMatchObject({ status: "UNLINKED" });
      expect(await openRecovery()).toEqual({ status: "READY" });
    }

    await app.recovery.completeLinePasswordRecoveryWithIdentityToken({
      capabilityId, idToken: "fresh-line-id-token-for-recovery", newPassword: `${password}-line`, passwordConfirmation: `${password}-line`,
    }, recovery);
    expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ completedAt: expect.any(Date) });
  }, 180_000);
});

describe("the rotation command service", () => {
  it("wraps more rows than one batch and reports their number", async () => {
    const old = await processWithKeys(LAYERS.one);
    await minimal(old, 1);
    await db.$executeRaw`
      INSERT INTO "Person" ("id", "identityKeyHash", "updatedAt")
      SELECT gen_random_uuid(), encode(sha256(i::text::bytea), 'hex'), now() FROM generate_series(1, 20000) AS i`;
    await processWithKeys(LAYERS.two);
    const report = await rotate({ mode: "APPLY" });
    expect(report).toMatchObject({ status: "APPLIED", fromLayers: 1, toLayers: 2, batchSize: 1000, rows: { persons: 20001 } });
    // The number for the pull request; counts and time only.
    console.info("ROTATION", JSON.stringify(report));
    const [{ wrong }] = await db.$queryRaw<{ wrong: number }[]>`
      SELECT count(*)::int AS "wrong" FROM "Person" AS p JOIN generate_series(1, 20000) AS i ON p."identityKeyHash" = encode(sha256(i::text::bytea), 'hex')`;
    expect(wrong).toBe(0);
  }, 60_000);

  it("rolls everything back when the last batch fails", async () => {
    await minimal(await processWithKeys(LAYERS.one), 5);
    const [last] = await db.person.findMany({ orderBy: { id: "desc" }, take: 1, select: { id: true } });
    const before = await everything();
    await db.$executeRaw(Prisma.raw(`CREATE FUNCTION fail_last_rotation_batch() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW."id" = '${last.id}' THEN RAISE EXCEPTION 'rehearsed failure'; END IF; RETURN NEW; END $$`));
    await db.$executeRaw`CREATE TRIGGER fail_last_rotation_batch BEFORE UPDATE ON "Person" FOR EACH ROW EXECUTE FUNCTION fail_last_rotation_batch()`;
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await processWithKeys(LAYERS.two);
    try {
      await expect(rotate({ mode: "APPLY", batchSize: 1 })).rejects.toThrow("rehearsed failure");
      expect(await everything()).toEqual(before);
    } finally {
      logged.mockRestore();
      await db.$executeRaw`DROP TRIGGER fail_last_rotation_batch ON "Person"`;
      await db.$executeRaw`DROP FUNCTION fail_last_rotation_batch()`;
    }
    expect(await rotate({ mode: "APPLY", batchSize: 1 })).toMatchObject({ status: "APPLIED", rows: { persons: 5 } });
  });

  it.each([
    ["two new keys at once", LAYERS.three, undefined, "KEYS_DO_NOT_MATCH"],
    ["another first secret", LAYERS.two, "another-identity-hash-secret-at-least-32-characters", "KEYS_DO_NOT_MATCH"],
    ["another first secret and no new key", LAYERS.one, "another-identity-hash-secret-at-least-32-characters", "KEYS_DO_NOT_MATCH"],
  ])("refuses %s", async (_label, wrapKeys, secret, reason) => {
    await minimal(await processWithKeys(LAYERS.one));
    const before = await everything();
    await processWithKeys(wrapKeys, secret);
    for (const mode of ["DRY_RUN", "APPLY"] as const) {
      await expect(rotate({ mode })).rejects.toMatchObject({ reason });
    }
    expect(await everything()).toEqual(before);
  });

  it("refuses a changed old wrap key, a removed layer and a database without recorded keys", async () => {
    await minimal(await processWithKeys(LAYERS.one));
    await processWithKeys(LAYERS.two);
    await rotate({ mode: "APPLY" });
    const before = await everything();
    for (const wrapKeys of [`2:${WRAP_KEY_3}`, `2:${WRAP_KEY_3},3:${WRAP_KEY_2}`, LAYERS.one]) {
      await processWithKeys(wrapKeys);
      await expect(rotate({ mode: "APPLY" })).rejects.toMatchObject({ reason: "KEYS_DO_NOT_MATCH" });
    }
    expect(await everything()).toEqual(before);
    await db.identityHashKeyState.deleteMany();
    await processWithKeys(LAYERS.three);
    await expect(rotate({ mode: "APPLY" })).rejects.toMatchObject({ reason: "KEYS_NOT_RECORDED" });
    expect(await snapshot()).toEqual(before.rows);
  });

  it("refuses a LINE fingerprint of an unknown key", async () => {
    const old = await processWithKeys(LAYERS.one);
    const person = await old.identity.createPerson({ identity: { namespace: NATIONAL_ID, value: thaiNationalId() } });
    const user = await db.user.create({ data: { personId: person.id, status: "ACTIVE" } });
    await db.lineAccountBinding.create({ data: {
      userId: user.id, lineSubjectFingerprint: "f".repeat(64), lineSubjectFingerprintKeyId: "unknown-key", unlinkedAt: new Date(),
    } });
    const before = await everything();
    await processWithKeys(LAYERS.two);
    for (const mode of ["DRY_RUN", "APPLY"] as const) {
      await expect(rotate({ mode })).rejects.toMatchObject({ reason: "UNKNOWN_LINE_KEY" });
    }
    expect(await everything()).toEqual(before);
  });

  it("refuses while the application still writes", async () => {
    await minimal(await processWithKeys(LAYERS.one));
    const before = await everything();
    await processWithKeys(LAYERS.two);
    const writer = new PrismaClient();
    try {
      await writer.$transaction(async tx => {
        await tx.$executeRaw`UPDATE "Person" SET "version" = "version"`;
        await expect(rotate({ mode: "APPLY" })).rejects.toMatchObject({ reason: "DATABASE_IN_USE" });
      }, { timeout: 20_000 });
    } finally {
      await writer.$disconnect();
    }
    expect(await everything()).toEqual(before);
  }, 30_000);
});
