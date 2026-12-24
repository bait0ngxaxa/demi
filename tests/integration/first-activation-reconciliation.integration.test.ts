import { randomInt, randomUUID } from "node:crypto";

import {
  HospitalStatus, MembershipStatus, MembershipType, Prisma, Role, UserStatus, WorkforceActivationOperationState, WorkforceActivationPurpose,
  type PrismaClient,
} from "@prisma/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import {
  FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS, firstActivationStateSelect, isFirstActivationStuck, stuckFirstActivationWhere,
} from "@/modules/account-security/policies/stuck-first-activation-policy";
import {
  listStuckFirstActivations, reconcileFirstActivation, type FirstActivationReconciliationDependencies,
} from "@/modules/account-security/services/first-activation-reconciliation-service";
import { PasswordAuthProvisioningReconciliationError } from "@/modules/auth/services/password-auth-provisioning-service";
import { createProviderLoginAlias } from "@/modules/auth/services/provider-login-alias";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { getParentOwnerInvitationState, inviteParentOwner, issueParentOwnerLink } from "@/modules/hospital-onboarding/services/parent-owner-invitation-service";
import { createChildFacility, issueChildOwnerLink, listManagedChildFacilities } from "@/modules/hospital-service-areas/services/child-facility-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { completePatientActivation, issuePatientActivation } from "@/modules/patient-activation/services/patient-activation-service";
import { completePublicSelfRegistration, lookupPublicSelfRegistration } from "@/modules/self-registration/services/self-registration-service";
import type { HospitalOwnerInvitationIssue } from "@/modules/workforce/services/hospital-owner-invitation";
import {
  completeWorkforceActivation, getWorkforceDetail, listWorkforce, provisionHospitalMember, provisionOsm, regenerateWorkforceActivation,
} from "@/modules/workforce/services/workforce-service";
import { InfrastructureError } from "@/shared/errors/application-error";

import { signedInActor } from "../support/signed-in-actor";
import { accountCreationLegalFields } from "./support/legal";
import { deferred, holdFirstCommit, reportFirstBackend } from "./support/observed-transactions";
import { waitUntilBlockedBy } from "./support/postgres-locks";

// ADR-0044 on real PostgreSQL. Every stuck state is produced by the real activation flow; only Supabase is a double.
const db = getPrisma();
const PASSWORD = "integration-first-activation-password";
const NOT_FOUND = { code: "NOT_FOUND" };
const UNRESOLVED = { name: "FirstActivationUnresolvedError" };
const UNCONFIRMED = { code: "INFRASTRUCTURE" };
let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
let admin: ActorContext;
let secrets: string[] = [];
let provider: FakeProvider;

/** Supabase Auth as far as this flow sees it: identities by subject, one per login alias. */
class FakeProvider {
  readonly identities = new Map<string, string>();
  deletions: string[] = [];

  create(userId: string): string {
    const alias = createProviderLoginAlias(userId);
    if ([...this.identities.values()].includes(alias)) throw new PasswordAuthProvisioningReconciliationError("PROVIDER_IDENTITY_CONFLICT");
    const subject = randomUUID();
    this.identities.set(subject, alias);
    secrets.push(subject);
    return subject;
  }

  dependencies(overrides: FirstActivationReconciliationDependencies = {}): FirstActivationReconciliationDependencies {
    return {
      now: afterWindow,
      findProviderIdentityByLoginAlias: async (alias) => {
        const match = [...this.identities].find(([, value]) => value === alias);
        return match ? { authSubject: match[0] } : null;
      },
      providerIdentityExists: async (subject) => this.identities.has(subject),
      deleteProviderIdentity: async (subject) => { this.deletions.push(subject); this.identities.delete(subject); },
      ...overrides,
    };
  }
}

const afterWindow = (): Date => new Date(Date.now() + FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS + 60_000);
type Provision = (input: { userId: string; password: string }) => Promise<{ userId: string; authSubject: string }>;

const succeed: Provision = async ({ userId }) => {
  const authSubject = provider.create(userId);
  await db.user.update({ where: { id: userId }, data: { authSubject, providerLoginAlias: createProviderLoginAlias(userId) } });
  return { userId, authSubject };
};
/** Supabase created the identity, but the answer was lost. */
const loseAnswer: Provision = async ({ userId }) => {
  provider.create(userId);
  throw new PasswordAuthProvisioningReconciliationError();
};
/** The request was lost before Supabase applied it. */
const loseRequest: Provision = async () => { throw new PasswordAuthProvisioningReconciliationError(); };
/** The identity was mapped, then the process lost its answer. */
const loseAfterMapping: Provision = async (input) => {
  await succeed(input);
  throw new PasswordAuthProvisioningReconciliationError();
};

function nationalId(): string {
  const base = `1${String(randomInt(1, 99_999_999_999)).padStart(11, "0")}`;
  const sum = Array.from(base, Number).reduce((total, digit, index) => total + digit * (13 - index), 0);
  const value = `${base}${(11 - (sum % 11)) % 10}`;
  secrets.push(value);
  return value;
}

async function account(roles: Role[], options: { status?: UserStatus; nationalId?: string; authSubject?: string | null } = {}): Promise<ActorContext> {
  const status = options.status ?? UserStatus.ACTIVE;
  const user = await db.user.create({
    data: {
      status, authSubject: options.authSubject === undefined ? (status === UserStatus.ACTIVE ? randomUUID() : null) : options.authSubject,
      roles: { create: roles.map((role) => ({ role })) },
      person: { create: {
        identityKeyHash: options.nationalId
          ? hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: options.nationalId }) : `h14-${randomUUID()}`,
        givenName: "สมชาย", familyName: "ทดสอบ",
      } },
    },
    select: { id: true, personId: true },
  });
  return signedInActor({ userId: user.id, personId: user.personId, roles, hospitalMemberships: [], osmHospitalRelationships: [] });
}

async function hospital(status: HospitalStatus = HospitalStatus.ACTIVE): Promise<string> {
  const { id } = await db.hospital.create({
    data: {
      hospitalCode: `FA${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`, name: `โรงพยาบาล ${randomUUID().slice(0, 8)}`,
      status, selfRegistrationEnabled: true,
      serviceAreaEligibility: { create: { kind: "PARENT", verifiedAt: new Date(), classifiedByUserId: admin.userId } },
    },
    select: { id: true },
  });
  return id;
}

async function staff(hospitalId: string, membershipType: MembershipType = MembershipType.OWNER): Promise<ActorContext> {
  const actor = await account([Role.HOSPITAL]);
  const membership = { hospitalId, membershipType, status: MembershipStatus.ACTIVE, profession: null };
  await db.hospitalMembership.create({ data: { ...membership, userId: actor.userId } });
  return signedInActor({ ...actor, hospitalMemberships: [{ ...membership, hospitalStatus: HospitalStatus.ACTIVE }] });
}

type Scenario = {
  userId: string;
  hospitalId: string;
  owner: ActorContext;
  /** The kind and Hospital that the ADMIN list shows. */
  listed: { kind: string; hospitalName: string | null };
  /** Uses the link that is open now. */
  attempt: (provision: Provision, now?: () => Date) => Promise<unknown>;
  /** Gets a new link (or capability) through the normal flow, which `attempt` then uses. */
  reissue: () => Promise<unknown>;
};

const token = (issue: HospitalOwnerInvitationIssue): string => {
  if (issue.status !== "ACTIVATION_LINK") throw new Error(`expected an activation link, got ${issue.status}`);
  return issue.activationToken;
};
const present = (value: string | null): string => { if (!value) throw new Error("expected a token"); return value; };
const nameOf = async (id: string): Promise<string> => (await db.hospital.findUniqueOrThrow({ where: { id }, select: { name: true } })).name;
const personFields = { givenName: "สมหญิง", familyName: "ทดสอบ" };

function workforceAttempt(current: () => string, nid: string): Scenario["attempt"] {
  return (provisionIdentity, now) => {
    secrets.push(current());
    return completeWorkforceActivation(current(), { ...LEGAL, nationalId: nid, password: PASSWORD, passwordConfirmation: PASSWORD }, {
      provisionIdentity, deleteProviderIdentity: async () => { throw new Error("clean-up failed"); }, now,
    });
  };
}

async function provisioned(kind: "HOSPITAL_MEMBER" | "OSM"): Promise<Scenario> {
  const hospitalId = await hospital();
  const owner = await staff(hospitalId);
  const nid = nationalId();
  const input = { nationalId: nid, contactPhone: "0812345678", ...personFields, targetHospitalId: hospitalId };
  const created = kind === "OSM" ? await provisionOsm(owner, input) : await provisionHospitalMember(owner, { ...input, profession: "NURSE" });
  let current = present(created.activationToken);
  return {
    userId: created.userId, hospitalId, owner, listed: { kind: kind === "OSM" ? "OSM" : "STAFF", hospitalName: await nameOf(hospitalId) },
    attempt: workforceAttempt(() => current, nid),
    reissue: async () => {
      current = present((await regenerateWorkforceActivation(owner, { userId: created.userId, targetHospitalId: hospitalId, kind, mode: "REMOTE" })).activationToken);
    },
  };
}

async function patientAccount(): Promise<{ userId: string; hospitalId: string; owner: ActorContext; nid: string }> {
  const hospitalId = await hospital();
  const owner = await staff(hospitalId);
  const nid = nationalId();
  const { userId, personId } = await account([Role.PATIENT], { status: UserStatus.PROVISIONED, nationalId: nid });
  await db.patientProfile.create({ data: { personId, hospitalRelationships: { create: { hospitalId, hospitalNumber: `HN-${randomInt(1_000_000)}` } } } });
  return { userId, hospitalId, owner, nid };
}

async function patient(): Promise<Scenario> {
  const { userId, hospitalId, owner } = await patientAccount();
  const issue = async (): Promise<string> => present((await issuePatientActivation(owner, { userId, targetHospitalId: hospitalId, reissue: false })).activationToken);
  let current = await issue();
  return {
    userId, hospitalId, owner, listed: { kind: "PATIENT", hospitalName: await nameOf(hospitalId) },
    attempt: (provisionIdentity, now) => {
      secrets.push(current);
      return completePatientActivation(current, { ...LEGAL, password: PASSWORD, passwordConfirmation: PASSWORD }, {
        provisionIdentity, deleteProviderIdentity: async () => { throw new Error("clean-up failed"); }, now,
      });
    },
    reissue: async () => { current = await issue(); },
  };
}

async function selfRegistration(target: { userId: string; hospitalId: string; owner: ActorContext; nid: string }): Promise<Scenario> {
  const lookup = async (): Promise<string> => {
    const found = await lookupPublicSelfRegistration({ nationalId: target.nid }, { ipAddress: `198.51.100.${randomInt(1, 250)}` });
    if (found.outcome !== "FOUND") throw new Error(`expected FOUND, got ${found.outcome}`);
    return found.capability;
  };
  let current = await lookup();
  return {
    ...target, listed: { kind: "SELF_REGISTRATION", hospitalName: null },
    attempt: (provisionIdentity, now) => {
      secrets.push(current);
      return completePublicSelfRegistration({
        token: current, nationalId: target.nid, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL,
      }, { provisionIdentity, now });
    },
    reissue: async () => { current = await lookup(); },
  };
}

async function staffSelfRegistration(): Promise<Scenario> {
  const hospitalId = await hospital();
  const owner = await staff(hospitalId);
  const nid = nationalId();
  const { userId } = await account([Role.HOSPITAL], { status: UserStatus.PROVISIONED, nationalId: nid });
  await db.hospitalMembership.create({ data: { userId, hospitalId, membershipType: "MEMBER", profession: "NURSE", status: "PROVISIONED" } });
  return selfRegistration({ userId, hospitalId, owner, nid });
}

async function childOwner(): Promise<Scenario> {
  const hospitalId = await hospital();
  const owner = await staff(hospitalId);
  const nid = nationalId();
  const created = await createChildFacility(owner, {
    parentHospitalId: hospitalId, name: `รพ.สต. ${randomUUID().slice(0, 6)}`, nationalId: nid, ...personFields, mode: "REMOTE", submissionNonce: randomUUID(),
  });
  let current = token(created.invitation);
  const { userId } = await db.hospitalMembership.findFirstOrThrow({ where: { hospitalId: created.child.id }, select: { userId: true } });
  return {
    userId, hospitalId, owner, listed: { kind: "CHILD_OWNER", hospitalName: await nameOf(created.child.id) },
    attempt: workforceAttempt(() => current, nid),
    reissue: async () => { current = token(await issueChildOwnerLink(owner, { parentHospitalId: hospitalId, childHospitalId: created.child.id, mode: "REMOTE" })); },
  };
}

async function parentOwner(): Promise<Scenario> {
  const hospitalId = await hospital(HospitalStatus.PENDING_VERIFICATION);
  const nid = nationalId();
  let current = token(await inviteParentOwner(admin, { hospitalId, nationalId: nid, ...personFields, mode: "REMOTE", submissionNonce: randomUUID() }));
  const { userId } = await db.hospitalMembership.findFirstOrThrow({ where: { hospitalId }, select: { userId: true } });
  return {
    userId, hospitalId, owner: admin, listed: { kind: "PARENT_OWNER", hospitalName: await nameOf(hospitalId) },
    attempt: workforceAttempt(() => current, nid),
    reissue: async () => { current = token(await issueParentOwnerLink(admin, { hospitalId, mode: "REMOTE" })); },
  };
}

const scenarios: Record<string, () => Promise<Scenario>> = {
  staff: () => provisioned("HOSPITAL_MEMBER"),
  "อสม.": () => provisioned("OSM"),
  patient,
  "staff self-registration": staffSelfRegistration,
  "patient self-registration": async () => selfRegistration(await patientAccount()),
  "Child OWNER invitation": childOwner,
  "Parent OWNER invitation": parentOwner,
};

async function stuck(create: () => Promise<Scenario> = scenarios.staff, provision: Provision = loseAnswer): Promise<Scenario> {
  const scenario = await create();
  await expect(scenario.attempt(provision)).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  return scenario;
}

const userOf = (userId: string) => db.user.findUniqueOrThrow({ where: { id: userId }, select: { status: true, authSubject: true } });
const listedIds = async (): Promise<string[]> => (await listStuckFirstActivations(admin, { now: afterWindow })).items.map(({ userId }) => userId);
const reconciledAudits = () => db.auditEvent.findMany({
  where: { action: "first_activation.reconciled" }, orderBy: { createdAt: "asc" }, select: { actorUserId: true, resourceType: true, resourceId: true, metadata: true },
});
const outcomes = async (): Promise<unknown[]> => (await reconciledAudits()).map(({ metadata }) => (metadata as Prisma.JsonObject).outcome);
const release = (userId: string, overrides: FirstActivationReconciliationDependencies = {}) =>
  reconcileFirstActivation(admin, { userId }, provider.dependencies(overrides));

async function expectClean(userId: string): Promise<void> {
  expect(await userOf(userId)).toEqual({ status: UserStatus.PROVISIONED, authSubject: null });
  for (const row of await db.workforceActivation.findMany({ where: { userId } })) {
    expect(row).toMatchObject({ claimedAt: null, reconciliationRequiredAt: null, usedAt: null, operationState: "NOT_STARTED", revokedAt: expect.any(Date) });
  }
  for (const row of await db.patientActivation.findMany({ where: { userId } })) {
    expect(row).toMatchObject({
      claimedAt: null, claimExpiresAt: null, providerStartedAt: null, reconciliationRequiredAt: null, usedAt: null, revokedAt: expect.any(Date),
    });
  }
}

async function expectClosedAndListed({ userId }: Scenario): Promise<void> {
  expect((await userOf(userId)).status).toBe(UserStatus.PROVISIONED);
  expect(await listedIds()).toContain(userId);
}

async function clearDatabase(): Promise<void> {
  // Disposable integration database only (the runner validates the URL).
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.consentEvent.deleteMany();
    await tx.legalAcceptance.deleteMany();
    await tx.auditEvent.deleteMany();
    await tx.publicSelfRegistrationRateLimitBucket.deleteMany();
    await tx.accountRecovery.deleteMany();
    await tx.patientActivation.deleteMany();
    await tx.workforceActivation.deleteMany();
    await tx.patientHospitalRelationship.deleteMany();
    await tx.patientProfile.deleteMany();
    await tx.osmHospitalRelationship.deleteMany();
    await tx.hospitalOnboardingApplication.deleteMany();
    await tx.hospitalMembership.deleteMany();
    await tx.hospitalServiceArea.deleteMany();
    await tx.hospitalServiceAreaEligibility.deleteMany();
    await tx.accountSession.deleteMany();
    await tx.userRole.deleteMany();
    await tx.user.deleteMany();
    await tx.hospital.deleteMany();
    await tx.person.deleteMany();
  });
}

beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(db);
  await clearDatabase();
});
beforeEach(async () => {
  secrets = [PASSWORD];
  provider = new FakeProvider();
  admin = await account([Role.ADMIN]);
});
afterEach(clearDatabase);

describe("release and activate again", () => {
  it.each(Object.keys(scenarios))("%s: a lost provider answer is released, then a new activation completes", async (name) => {
    const scenario = await stuck(scenarios[name]);
    const { userId } = scenario;
    await expect(scenario.reissue()).rejects.toThrow();
    const listed = await listStuckFirstActivations(admin, { now: afterWindow });
    expect(listed).toEqual({ hasMore: false, items: [{ userId, displayName: expect.any(String), since: expect.any(Date), ...scenario.listed }] });

    await expect(release(userId)).resolves.toEqual({ outcome: "RELEASED" });
    expect(provider.identities.size).toBe(0);
    await expectClean(userId);
    expect(await listedIds()).toEqual([]);
    const audits = await reconciledAudits();
    expect(audits).toEqual([{
      actorUserId: admin.userId, resourceType: expect.stringMatching(/^(Workforce|Patient)Activation$/u), resourceId: expect.any(String),
      metadata: { outcome: "RELEASED", previousState: "RECONCILIATION_REQUIRED", previousClaimedAt: expect.any(String), providerIdentityDeleted: true },
    }]);

    // The old link stays closed; the normal flow issues one that works.
    await expect(scenario.attempt(succeed)).rejects.toMatchObject({ code: "CONFLICT" });
    await scenario.reissue();
    await scenario.attempt(succeed);
    expect(await userOf(userId)).toEqual({ status: UserStatus.ACTIVE, authSubject: [...provider.identities.keys()][0] });
    expect(await listedIds()).toEqual([]);

    const exposed = JSON.stringify([listed, await db.auditEvent.findMany()]);
    for (const secret of secrets) expect(exposed).not.toContain(secret);
  });
});

describe("provider states", () => {
  it("releases when the provider has nothing", async () => {
    const { userId } = await stuck(scenarios.patient, loseRequest);
    await release(userId);
    expect(provider.deletions).toEqual([]);
    expect((await reconciledAudits())[0].metadata).toMatchObject({ outcome: "RELEASED", providerIdentityDeleted: false });
    await expectClean(userId);
  });

  it.each(["staff", "patient"])("deletes and detaches a mapped identity (%s)", async (name) => {
    const { userId } = await stuck(scenarios[name], loseAfterMapping);
    const { authSubject } = await userOf(userId);
    expect(authSubject).not.toBeNull();
    await release(userId);
    expect(provider.deletions).toEqual([authSubject]);
    await expectClean(userId);
  });

  it("releases a mapped subject that is already gone", async () => {
    const { userId } = await stuck(scenarios.staff, loseAfterMapping);
    provider.identities.clear();
    await release(userId);
    expect(provider.deletions).toEqual([]);
    await expectClean(userId);
  });

  it("releases a mapping without any claim, closes the open link and audits the User once", async () => {
    const scenario = await scenarios.staff();
    await succeed({ userId: scenario.userId, password: PASSWORD });
    expect(await listedIds()).toEqual([scenario.userId]);
    await release(scenario.userId);
    await expectClean(scenario.userId);
    expect(await reconciledAudits()).toEqual([expect.objectContaining({ resourceType: "User", resourceId: scenario.userId })]);
    await scenario.reissue();
    await scenario.attempt(succeed);
    expect((await userOf(scenario.userId)).status).toBe(UserStatus.ACTIVE);
  });

  it("releases a patient marker without a claim", async () => {
    const { userId } = await stuck(scenarios.patient);
    await db.patientActivation.updateMany({ where: { userId }, data: { claimedAt: null, claimExpiresAt: null } });
    await expect(reconcileFirstActivation(admin, { userId }, provider.dependencies({ now: () => new Date() })))
      .rejects.toMatchObject({ name: "FirstActivationNotSettledError" });
    expect(await listedIds()).toEqual([userId]);
    await release(userId);
    await expectClean(userId);
  });

  it("releases a process that stopped before it could store a marker, also when its relationship and Hospital ended", async () => {
    const scenario = await stuck();
    // As if the process had died right after the provider request.
    await db.workforceActivation.updateMany({ where: { userId: scenario.userId }, data: { reconciliationRequiredAt: null, operationState: "PROVIDER_STARTED" } });
    await db.auditEvent.deleteMany({ where: { action: "workforce_activation.reconciliation_required" } });
    await db.hospitalMembership.updateMany({ where: { userId: scenario.userId }, data: { status: "ENDED" } });
    await db.hospital.update({ where: { id: scenario.hospitalId }, data: { status: "SUSPENDED" } });

    await release(scenario.userId);
    await expectClean(scenario.userId);
    expect((await reconciledAudits())[0].metadata).toMatchObject({ previousState: "PROVIDER_STARTED" });
    expect(await db.auditEvent.count({ where: { action: "workforce_activation.reconciliation_required", actorUserId: admin.userId } })).toBe(1);
    expect(await db.hospitalMembership.findFirst({ where: { userId: scenario.userId } })).toMatchObject({ status: "ENDED" });
  });

  const failures: Record<string, {
    provision?: Provision; outcome: string; error: object;
    arrange?: (scenario: Scenario) => Promise<FirstActivationReconciliationDependencies | void>; repair?: (scenario: Scenario) => Promise<void>;
  }> = {
    "alias on a different subject": {
      provision: loseAfterMapping, outcome: "UNRESOLVED", error: UNRESOLVED,
      arrange: async ({ userId }) => { provider.identities.clear(); provider.create(userId); },
      repair: async () => { provider.identities.clear(); },
    },
    "target mapped by another User": {
      outcome: "UNRESOLVED", error: UNRESOLVED,
      arrange: async () => { await account([Role.PATIENT], { authSubject: [...provider.identities.keys()][0] }); },
      repair: async () => { await db.user.updateMany({ where: { authSubject: [...provider.identities.keys()][0] }, data: { authSubject: randomUUID() } }); },
    },
    "alias probe error": {
      outcome: "PROVIDER_UNCONFIRMED", error: UNCONFIRMED,
      arrange: async () => ({ findProviderIdentityByLoginAlias: async () => { throw new InfrastructureError(); } }),
    },
    "presence probe error": {
      provision: loseAfterMapping, outcome: "PROVIDER_UNCONFIRMED", error: UNCONFIRMED,
      arrange: async () => ({ providerIdentityExists: async () => { throw new InfrastructureError(); } }),
    },
    "delete error": {
      outcome: "PROVIDER_UNCONFIRMED", error: UNCONFIRMED,
      arrange: async () => ({ deleteProviderIdentity: async () => { throw new InfrastructureError(); } }),
    },
    "identity still present after the delete": {
      outcome: "PROVIDER_UNCONFIRMED", error: UNCONFIRMED, arrange: async () => ({ deleteProviderIdentity: async () => undefined }),
    },
  };

  it.each(Object.keys(failures))("%s: stays closed and listed, and a second run succeeds", async (name) => {
    const failure = failures[name];
    const scenario = await stuck(scenarios.staff, failure.provision);
    const before = await userOf(scenario.userId);
    const overrides = await failure.arrange?.(scenario) ?? {};
    const identities = provider.identities.size;

    await expect(release(scenario.userId, overrides)).rejects.toMatchObject(failure.error);
    expect(await outcomes()).toEqual([failure.outcome]);
    expect(await userOf(scenario.userId)).toEqual(before);
    expect(provider.identities.size).toBe(identities);
    await expectClosedAndListed(scenario);
    await expect(scenario.reissue()).rejects.toThrow();

    await failure.repair?.(scenario);
    await expect(release(scenario.userId)).resolves.toEqual({ outcome: "RELEASED" });
    expect(await outcomes()).toEqual([failure.outcome, "RELEASED"]);
    await expectClean(scenario.userId);
    const exposed = JSON.stringify(await db.auditEvent.findMany());
    for (const secret of secrets) expect(exposed).not.toContain(secret);
  });

  it("stays closed when the release cannot commit after the identity was deleted, and a second run succeeds", async () => {
    const scenario = await stuck(scenarios.staff, loseAfterMapping);
    let deleted = false;
    const database = new Proxy(db, {
      get(target, key) {
        if (key === "$transaction" && deleted) return async () => { throw new Error("database unavailable"); };
        return Reflect.get(target, key, target) as unknown;
      },
    }) as PrismaClient;
    const dependencies = provider.dependencies();
    await expect(release(scenario.userId, {
      database, deleteProviderIdentity: async (subject) => { await dependencies.deleteProviderIdentity?.(subject); deleted = true; },
    })).rejects.toMatchObject(UNCONFIRMED);
    expect(provider.identities.size).toBe(0);
    await expectClosedAndListed(scenario);
    await release(scenario.userId);
    await expectClean(scenario.userId);
  });

  it("keeps an account with a used activation closed as unresolved", async () => {
    const scenario = await stuck();
    await db.workforceActivation.create({ data: {
      userId: scenario.userId, tokenHash: randomUUID(), expiresAt: new Date(), createdByUserId: admin.userId, claimedAt: new Date(), usedAt: new Date(),
      revokedAt: new Date(), operationState: "FINALIZED",
    } });
    await expect(release(scenario.userId)).rejects.toMatchObject(UNRESOLVED);
    expect(await outcomes()).toEqual(["UNRESOLVED"]);
    expect(provider.deletions).toEqual([]);
    await expectClosedAndListed(scenario);
  });
});

describe("accounts that are not stuck", () => {
  it("never lists or touches a pending onboarding applicant or a bootstrap ADMIN", async () => {
    const [applicantSubject, adminSubject] = [randomUUID(), randomUUID()];
    const applicant = await account([], { status: UserStatus.PROVISIONED, authSubject: applicantSubject });
    const bootstrap = await account([Role.ADMIN], { status: UserStatus.PROVISIONED, authSubject: adminSubject });
    await db.hospitalOnboardingApplication.create({
      data: { hospitalId: await hospital(HospitalStatus.PENDING_VERIFICATION), applicantUserId: applicant.userId },
    });
    for (const [subject, { userId }] of [[applicantSubject, applicant], [adminSubject, bootstrap]] as const) {
      provider.identities.set(subject, createProviderLoginAlias(userId));
      // Even an old activation row must not make them reconcilable.
      await db.workforceActivation.create({ data: {
        userId, tokenHash: randomUUID(), expiresAt: new Date(), createdByUserId: admin.userId, claimedAt: new Date(0), operationState: "PROVIDER_STARTED",
      } });
    }
    expect(await listedIds()).toEqual([]);
    for (const { userId } of [applicant, bootstrap]) await expect(release(userId)).rejects.toMatchObject(NOT_FOUND);
    expect(provider.deletions).toEqual([]);
    expect(provider.identities.size).toBe(2);
    expect((await userOf(applicant.userId)).authSubject).toBe(applicantSubject);
    expect((await userOf(bootstrap.userId)).authSubject).toBe(adminSubject);
  });

  it("refuses an unknown User, an ACTIVE account and an account with an unresolved reset", async () => {
    const { userId, hospitalId } = await stuck();
    await db.workforceActivation.create({ data: {
      userId, tokenHash: randomUUID(), purpose: WorkforceActivationPurpose.RESET, expiresAt: new Date(), createdByUserId: admin.userId,
      claimedAt: new Date(), revokedAt: new Date(), operationState: "CLAIMED",
      hospitalId, relationshipId: randomUUID(), relationshipKind: "staff", verificationMethod: "IN_PERSON_ID_CARD",
    } });
    for (const id of [randomUUID(), admin.userId, userId]) await expect(release(id)).rejects.toMatchObject(NOT_FOUND);
    expect(provider.deletions).toEqual([]);
  });

  it("refuses a running claim, and tells when a marked one may be retried", async () => {
    const scenario = await scenarios.staff();
    await scenario.attempt(async (input) => {
      expect(await listStuckFirstActivations(admin)).toEqual({ items: [], hasMore: false });
      await expect(release(scenario.userId, { now: () => new Date() })).rejects.toMatchObject(NOT_FOUND);
      return succeed(input);
    });
    expect((await userOf(scenario.userId)).status).toBe(UserStatus.ACTIVE);

    const marked = await stuck();
    const { claimedAt } = await db.workforceActivation.findFirstOrThrow({ where: { userId: marked.userId } });
    await expect(release(marked.userId, { now: () => new Date() })).rejects.toMatchObject({
      name: "FirstActivationNotSettledError", retryAt: new Date((claimedAt?.getTime() ?? 0) + FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS),
    });
    expect(provider.deletions).toEqual([]);
    expect(await reconciledAudits()).toEqual([]);
  });

  it("lists exactly the Users that the pure definition calls stuck", async () => {
    await stuck(scenarios.patient, loseAfterMapping);
    await stuck(scenarios.staff);
    await scenarios["อสม."]();
    const mappedOnly = await scenarios.patient();
    await succeed({ userId: mappedOnly.userId, password: PASSWORD });
    const neverSent = await scenarios.patient();
    await db.patientActivation.updateMany({ where: { userId: neverSent.userId }, data: { claimedAt: new Date(), claimExpiresAt: new Date() } });

    for (const now of [new Date(), afterWindow()]) {
      const users = await db.user.findMany({ select: firstActivationStateSelect });
      const expected = users.filter((user) => isFirstActivationStuck(user, now)).map(({ id }) => id).sort();
      const matched = await db.user.findMany({ where: stuckFirstActivationWhere(now), select: { id: true } });
      expect(matched.map(({ id }) => id).sort()).toEqual(expected);
      expect((await listStuckFirstActivations(admin, { now: () => now })).items.map(({ userId }) => userId).sort()).toEqual(expected);
      expect(expected).toHaveLength(3);
      expect(expected).not.toContain(neverSent.userId);
    }
  });

  it("lists the oldest first, at most 50, and says that more exist", async () => {
    const started = Date.now() - 86_400_000;
    const users: string[] = [];
    for (let index = 0; index < 52; index += 1) {
      const { userId } = await account([Role.OSM], { status: UserStatus.PROVISIONED });
      users.push(userId);
      await db.workforceActivation.create({ data: {
        userId, tokenHash: randomUUID(), expiresAt: new Date(), createdByUserId: admin.userId,
        claimedAt: new Date(started - index * 1000), operationState: WorkforceActivationOperationState.PROVIDER_STARTED,
      } });
    }
    const { items, hasMore } = await listStuckFirstActivations(admin);
    expect(hasMore).toBe(true);
    expect(items.map(({ userId }) => userId)).toEqual(users.reverse().slice(0, 50));
  });
});

describe("concurrency", () => {
  it("a finalization that arrives after the fence fails and does not activate the User", async () => {
    const scenario = await scenarios.staff();
    const [reached, resume] = [deferred(), deferred()];
    const late = scenario.attempt(async (input) => {
      const identity = await succeed(input);
      reached.resolve();
      await resume.promise;
      return identity;
    });
    late.catch(() => undefined);
    await reached.promise;
    await expect(release(scenario.userId, {
      // The fence is committed; let the late request run to its end before the provider answers.
      findProviderIdentityByLoginAlias: async () => {
        resume.resolve();
        await expect(late).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
        throw new InfrastructureError();
      },
    })).rejects.toMatchObject(UNCONFIRMED);
    await expectClosedAndListed(scenario);
    await release(scenario.userId);
    await expectClean(scenario.userId);
  });

  it("two ADMINs at once release once and audit once", async () => {
    const { userId } = await stuck();
    const other = await account([Role.ADMIN]);
    const held = holdFirstCommit(db);
    const first = reconcileFirstActivation(admin, { userId }, provider.dependencies({ database: held.database }));
    const pid = await held.held;
    const waiting = reportFirstBackend(db);
    const second = reconcileFirstActivation(other, { userId }, provider.dependencies({ database: waiting.database }));
    second.catch(() => undefined);
    await waitUntilBlockedBy(db, await waiting.started, pid);
    held.release();
    const results = await Promise.allSettled([first, second]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: expect.stringMatching(/^(NOT_FOUND|CONFLICT)$/u) } });
    expect(await outcomes()).toEqual(["RELEASED"]);
    await expectClean(userId);
  });

  it("a slow second ADMIN cannot delete the identity of a newer activation", async () => {
    const scenario = await stuck();
    const other = await account([Role.ADMIN]);
    const dependencies = provider.dependencies();
    await expect(reconcileFirstActivation(other, { userId: scenario.userId }, provider.dependencies({
      findProviderIdentityByLoginAlias: async (alias) => {
        // Meanwhile the first ADMIN releases the account and the person activates it.
        await release(scenario.userId);
        await scenario.reissue();
        await scenario.attempt(succeed);
        return dependencies.findProviderIdentityByLoginAlias?.(alias) ?? null;
      },
    }))).rejects.toMatchObject(NOT_FOUND);
    const { status, authSubject } = await userOf(scenario.userId);
    expect(status).toBe(UserStatus.ACTIVE);
    expect([...provider.identities.keys()]).toEqual([authSubject]);
  });
});

describe("authorization and Hospital screens", () => {
  it("refuses OWNER, MEMBER, อสม. and a revoked session", async () => {
    const scenario = await stuck();
    const actors = [scenario.owner, await staff(scenario.hospitalId, MembershipType.MEMBER), await account([Role.OSM])];
    for (const actor of actors) {
      await expect(listStuckFirstActivations(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(reconcileFirstActivation(actor, { userId: scenario.userId }, provider.dependencies())).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    const revoked = await account([Role.ADMIN]);
    await db.accountSession.updateMany({ where: { userId: revoked.userId }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });
    await expect(reconcileFirstActivation(revoked, { userId: scenario.userId }, provider.dependencies())).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await expect(listStuckFirstActivations(null)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(provider.deletions).toEqual([]);
    expect(await reconciledAudits()).toEqual([]);
    await expectClosedAndListed(scenario);
  });

  it("shows the Hospital that an ADMIN must act, and keeps the healthy label for a running claim", async () => {
    const scenario = await scenarios.staff();
    const status = async () => {
      const { rows } = await listWorkforce(scenario.owner, { targetHospitalId: scenario.hospitalId });
      const row = rows.find(({ userId }) => userId === scenario.userId);
      const detail = await getWorkforceDetail(scenario.owner, { kind: "staff", relationshipId: row?.id });
      return [row?.activationStatus, detail.activationInProgress, detail.activationReconciliationRequired, detail.activationLinkUsable];
    };
    expect(await status()).toEqual(["PENDING", false, false, true]);
    await expect(scenario.attempt(async (input) => {
      expect(await status()).toEqual(["IN_PROGRESS", true, false, false]);
      return loseAnswer(input);
    })).rejects.toThrow();
    expect(await status()).toEqual(["RECONCILIATION_REQUIRED", false, true, false]);
  });

  it("reports the same state on the Child and Parent OWNER invitations", async () => {
    const child = await scenarios["Child OWNER invitation"]();
    const childStatus = async () => (await listManagedChildFacilities(child.owner, { parentHospitalId: child.hospitalId }))[0].invitation?.link.status;
    const parent = await scenarios["Parent OWNER invitation"]();
    const parentStatus = async () => (await getParentOwnerInvitationState(admin, { hospitalId: parent.hospitalId })).invitation?.link.status;
    for (const [scenario, status] of [[child, childStatus], [parent, parentStatus]] as const) {
      expect(await status()).toBe("OPEN");
      await expect(scenario.attempt(async (input) => {
        expect(await status()).toBe("IN_USE");
        return loseAnswer(input);
      })).rejects.toThrow();
      expect(await status()).toBe("RECONCILIATION_REQUIRED");
      await release(scenario.userId);
      expect(await status()).toBe("NONE");
    }
  });
});
