
import {
  HospitalOnboardingApplicationStatus,
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Role,
  UserStatus,
} from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { InfrastructureError } from "@/shared/errors/application-error";
import {
  approveHospitalOnboarding,
  HospitalOnboardingSubmissionRateLimitedError,
  rejectHospitalOnboarding,
  submitHospitalOnboarding,
} from "@/modules/hospital-onboarding/services/hospital-onboarding-service";
import { createPublicSelfRegistrationRateLimiter } from "@/modules/self-registration/services/public-self-registration-rate-limit";
import { PasswordAuthProvisioningReconciliationError } from "@/modules/auth/services/password-auth-provisioning-service";
import { accountCreationLegalFields, clearLegalRecords, publishNewerLegalVersion } from "./support/legal";
import { allowEveryOnboardingSubmission, ONBOARDING_TEST_CLIENT } from "../support/onboarding-submission";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();

let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(prisma);
});
// The Master seed is read-only by default; integration tests apply it to the local test database.

const nationalIds = {
  first: "1000000000009",
  second: "1000000000017",
  third: "1000000000025",
  fourth: "1000000000033",
  fifth: "1000000000041",
  sixth: "1000000000050",
};

async function clearDatabase(): Promise<void> {
  await clearLegalRecords(prisma);
  await prisma.publicSelfRegistrationRateLimitBucket.deleteMany({ where: { category: { in: ["ONBOARD_IP", "ONBOARD_GLOBAL"] } } });
  await prisma.auditEvent.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.workforceActivation.deleteMany();
  await prisma.osmHospitalRelationship.deleteMany();
  await prisma.hospitalOnboardingApplication.deleteMany();
  await prisma.hospitalMembership.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.hospitalServiceAreaEligibility.deleteMany();
  await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    prisma.hospitalServiceArea.deleteMany(),
  ]);
  await prisma.accountSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

/**
 * ADR-0017: Hospitals are registered by Platform ADMIN (no Master seed); these are the pending ones under test.
 * ADR-0018: public onboarding is for Parents only, so they carry network role PARENT.
 */
async function registerPendingHospitals(): Promise<void> {
  for (const [hospitalCode, name] of [["KANG", "โรงพยาบาลแก่งคอย"], ["KHON", "โรงพยาบาลขอนแก่น"]] as const) {
    await prisma.hospital.create({
      data: {
        hospitalCode, name, status: HospitalStatus.PENDING_VERIFICATION,
        serviceAreaEligibility: { create: { kind: "PARENT", verifiedAt: new Date() } },
      },
    });
  }
}

async function createAdmin(label: string): Promise<ActorContext> {
  const person = await prisma.person.create({
    data: { identityKeyHash: `integration-admin-${label}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: Role.ADMIN } });
  return signedInActor({ userId: user.id, personId: person.id, roles: [Role.ADMIN], hospitalMemberships: [], osmHospitalRelationships: [] });
}

function createProviderProvisioner(authSubject: string) {
  return async ({ userId }: { userId: string; password: string }) => {
    await prisma.user.update({ where: { id: userId }, data: { authSubject } });
    return { userId, authSubject };
  };
}

async function submit(
  hospitalCode: string,
  nationalId: string,
  authSubject: string,
): Promise<{ applicationId: string; applicantUserId: string }> {
  return submitHospitalOnboarding(
    { ...LEGAL,
      hospitalCode,
      nationalId,
      givenName: "ผู้สมัคร",
      familyName: "ทดสอบ",
      password: "correct-horse-battery-staple",
      passwordConfirmation: "correct-horse-battery-staple",
    },
    ONBOARDING_TEST_CLIENT,
    { rateLimiter: allowEveryOnboardingSubmission, provisionIdentity: createProviderProvisioner(authSubject) },
  );
}

describe("Phase 3B hospital onboarding PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  beforeEach(async () => {
    await clearDatabase();
    await registerPendingHospitals();
  });

  afterAll(async () => {
    await clearDatabase();
    await prisma.$disconnect();
  });

  it("creates a provisioned applicant and pending application without authority", async () => {
    const result = await submit("KANG", nationalIds.first, "66666666-6666-4666-8666-666666666666");
    const user = await prisma.user.findUnique({
      where: { id: result.applicantUserId },
      select: { status: true, authSubject: true, roles: true, memberships: true },
    });
    const application = await prisma.hospitalOnboardingApplication.findUnique({
      where: { id: result.applicationId },
      select: { status: true, hospital: { select: { status: true } } },
    });

    expect(user?.status).toBe(UserStatus.PROVISIONED);
    expect(user?.authSubject).toBe("66666666-6666-4666-8666-666666666666");
    expect(user?.roles).toHaveLength(0);
    expect(user?.memberships).toHaveLength(0);
    expect(application).toEqual({
      status: HospitalOnboardingApplicationStatus.PENDING,
      hospital: { status: HospitalStatus.PENDING_VERIFICATION },
    });

    const audit = await prisma.auditEvent.findFirst({
      where: { action: "hospital_onboarding.submitted" },
      select: { metadata: true },
    });
    const auditText = JSON.stringify(audit?.metadata);
    expect(auditText).not.toContain(nationalIds.first);
    expect(auditText).not.toContain("correct-horse-battery-staple");
  });

  it("approves atomically into active hospital owner access without ADMIN", async () => {
    const result = await submit("KANG", nationalIds.second, "77777777-7777-4777-8777-777777777777");
    const admin = await createAdmin("approve");

    await expect(
      approveHospitalOnboarding(admin, { applicationId: result.applicationId }),
    ).resolves.toEqual({ applicationId: result.applicationId });

    const user = await prisma.user.findUnique({
      where: { id: result.applicantUserId },
      select: { status: true, roles: { select: { role: true } }, memberships: true },
    });
    const hospital = await prisma.hospital.findUnique({
      where: { hospitalCode: "KANG" },
      select: { status: true },
    });
    const application = await prisma.hospitalOnboardingApplication.findUnique({
      where: { id: result.applicationId },
      select: { status: true, reviewedByUserId: true, reviewedAt: true },
    });

    expect(user?.status).toBe(UserStatus.ACTIVE);
    expect(user?.roles.map(({ role }) => role)).toEqual([Role.HOSPITAL]);
    expect(user?.memberships).toEqual([
      expect.objectContaining({
        hospitalId: expect.any(String),
        membershipType: MembershipType.OWNER,
        status: MembershipStatus.ACTIVE,
      }),
    ]);
    expect(hospital?.status).toBe(HospitalStatus.ACTIVE);
    expect(application?.status).toBe(HospitalOnboardingApplicationStatus.APPROVED);
    expect(application?.reviewedByUserId).toBe(admin.userId);
    expect(application?.reviewedAt).toBeInstanceOf(Date);
    expect(
      await prisma.auditEvent.count({ where: { action: "hospital_onboarding.approved" } }),
    ).toBe(1);
    expect(
      await prisma.userRole.count({ where: { userId: result.applicantUserId, role: Role.ADMIN } }),
    ).toBe(0);
  });

  it("rejects without activation, role, or membership and remains repeat-safe", async () => {
    const result = await submit("KHON", nationalIds.third, "88888888-8888-4888-8888-888888888888");
    const admin = await createAdmin("reject");

    await expect(
      rejectHospitalOnboarding(admin, {
        applicationId: result.applicationId,
        rejectionReason: "ข้อมูลยังไม่เพียงพอ",
      }),
    ).resolves.toEqual({ applicationId: result.applicationId });

    await expect(
      rejectHospitalOnboarding(admin, { applicationId: result.applicationId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      approveHospitalOnboarding(admin, { applicationId: result.applicationId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const user = await prisma.user.findUnique({
      where: { id: result.applicantUserId },
      select: { status: true, roles: true, memberships: true },
    });
    const hospital = await prisma.hospital.findUnique({
      where: { hospitalCode: "KHON" },
      select: { status: true },
    });
    const application = await prisma.hospitalOnboardingApplication.findUnique({
      where: { id: result.applicationId },
      select: { status: true, rejectionReason: true },
    });

    expect(user?.status).toBe(UserStatus.PROVISIONED);
    expect(user?.roles).toHaveLength(0);
    expect(user?.memberships).toHaveLength(0);
    expect(hospital?.status).toBe(HospitalStatus.PENDING_VERIFICATION);
    expect(application).toEqual({
      status: HospitalOnboardingApplicationStatus.REJECTED,
      rejectionReason: "ข้อมูลยังไม่เพียงพอ",
    });
  });

  it("denies duplicate identity and duplicate pending hospital claims", async () => {
    await submit("KANG", nationalIds.fourth, "99999999-9999-4999-8999-999999999999");
    await expect(
      submit("KHON", nationalIds.fourth, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      submit("KANG", nationalIds.fifth, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.hospitalOnboardingApplication.count()).toBe(1);
  });

  it("rejects unknown and already active hospitals", async () => {
    await expect(
      submit("NOT-A-HOSPITAL", nationalIds.sixth, "cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const result = await submit("KANG", nationalIds.sixth, "dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    const admin = await createAdmin("active");
    await approveHospitalOnboarding(admin, { applicationId: result.applicationId });

    await expect(
      submit("KANG", "1000000000068", "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rate limits submissions per client IP and overall in the persisted store before any write or provisioning", async () => {
    const rateLimiter = createPublicSelfRegistrationRateLimiter(prisma);
    const now = new Date();
    const provisionIdentity = vi.fn(createProviderProvisioner("66666666-6666-4666-8666-666666666677"));
    const dependencies = { rateLimiter, now: () => now, provisionIdentity };
    const submission = (nationalId: string) => ({ ...LEGAL,
      hospitalCode: "KANG",
      nationalId,
      givenName: "ผู้สมัคร",
      familyName: "ทดสอบ",
      password: "correct-horse-battery-staple",
      passwordConfirmation: "correct-horse-battery-staple",
    });
    const busyClient = { ipAddress: "198.51.100.60" };

    // Invalid input counts: ten refused submissions use up the client IP's hour.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(submitHospitalOnboarding({ ...submission(nationalIds.first), hospitalCode: "" }, busyClient, dependencies))
        .rejects.toMatchObject({ code: "VALIDATION" });
    }
    await expect(submitHospitalOnboarding(submission(nationalIds.first), busyClient, dependencies))
      .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.hospitalOnboardingApplication.count()).toBe(0);

    // The ten counted attempts plus 189 more leave room for exactly one more submission today, from any IP.
    for (let attempt = 0; attempt < 189; attempt += 1) await rateLimiter.consume("ONBOARD_GLOBAL", "GLOBAL", now);
    await expect(submitHospitalOnboarding(submission(nationalIds.first), { ipAddress: "198.51.100.61" }, dependencies))
      .resolves.toMatchObject({ applicationId: expect.any(String) });
    await expect(submitHospitalOnboarding(submission(nationalIds.second), { ipAddress: "198.51.100.62" }, dependencies))
      .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
    expect(provisionIdentity).toHaveBeenCalledOnce();
    expect(await prisma.hospitalOnboardingApplication.count()).toBe(1);
  });

  it("compensates newly-created identity when provider provisioning fails", async () => {
    await expect(
      submitHospitalOnboarding(
        { ...LEGAL,
          hospitalCode: "KANG",
          nationalId: "1000000000076",
          givenName: "ผู้สมัคร",
          familyName: "ล้มเหลว",
          password: "correct-horse-battery-staple",
          passwordConfirmation: "correct-horse-battery-staple",
        },
        ONBOARDING_TEST_CLIENT,
        {
          rateLimiter: allowEveryOnboardingSubmission,
          provisionIdentity: async () => {
            throw new InfrastructureError("provider unavailable");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.hospitalOnboardingApplication.count()).toBe(0);
  });

  it("surfaces provider reconciliation and leaves no approvable application", async () => {
    await expect(
      submitHospitalOnboarding(
        { ...LEGAL,
          hospitalCode: "KANG",
          nationalId: "1000000000084",
          givenName: "ผู้สมัคร",
          familyName: "ต้องตรวจสอบ",
          password: "correct-horse-battery-staple",
          passwordConfirmation: "correct-horse-battery-staple",
        },
        ONBOARDING_TEST_CLIENT,
        {
          rateLimiter: allowEveryOnboardingSubmission,
          provisionIdentity: async () => {
            throw new PasswordAuthProvisioningReconciliationError();
          },
        },
      ),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

    expect(await prisma.hospitalOnboardingApplication.count()).toBe(0);
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count({ where: { status: UserStatus.PROVISIONED } })).toBe(1);
  });

  it.each([
    [UserStatus.ACTIVE, "1000000000092"],
    [UserStatus.INVITED, "1000000000106"],
    [UserStatus.SUSPENDED, "1000000000114"],
  ] as const)("rejects approval when applicant is %s before approval", async (status, nationalId) => {
    const result = await submit("KANG", nationalId, "ffffffff-ffff-4fff-8fff-ffffffffffff");
    const admin = await createAdmin(`inconsistent-${status}`);
    await prisma.user.update({ where: { id: result.applicantUserId }, data: { status } });

    await expect(
      approveHospitalOnboarding(admin, { applicationId: result.applicationId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const application = await prisma.hospitalOnboardingApplication.findUnique({
      where: { id: result.applicationId },
      select: { status: true },
    });
    const hospital = await prisma.hospital.findUnique({
      where: { hospitalCode: "KANG" },
      select: { status: true },
    });
    const applicant = await prisma.user.findUnique({
      where: { id: result.applicantUserId },
      select: { status: true, roles: true, memberships: true },
    });

    expect(application?.status).toBe(HospitalOnboardingApplicationStatus.PENDING);
    expect(hospital?.status).toBe(HospitalStatus.PENDING_VERIFICATION);
    expect(applicant?.status).toBe(status);
    expect(applicant?.roles).toHaveLength(0);
    expect(applicant?.memberships).toHaveLength(0);
    expect(
      await prisma.auditEvent.count({ where: { action: "hospital_onboarding.approved" } }),
    ).toBe(0);
  });

  it("denies review to a hospital owner who is not a Platform ADMIN", async () => {
    const result = await submit("KANG", "1000000000106", "12121212-1212-4121-8121-121212121212");
    const person = await prisma.person.create({ data: { identityKeyHash: "integration-owner" } });
    const ownerUser = await prisma.user.create({
      data: { personId: person.id, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    await prisma.userRole.create({ data: { userId: ownerUser.id, role: Role.HOSPITAL } });
    const owner = await signedInActor({
      userId: ownerUser.id, personId: person.id, roles: [Role.HOSPITAL], hospitalMemberships: [], osmHospitalRelationships: [],
    });

    await expect(
      approveHospitalOnboarding(owner, { applicationId: result.applicationId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("LG-1 legal acceptance at hospital onboarding (ADR-0028)", () => {
  beforeEach(async () => {
    await clearDatabase();
    await registerPendingHospitals();
  });

  afterAll(async () => {
    await clearDatabase();
  });

  const applicant = {
    hospitalCode: "KANG",
    nationalId: nationalIds.sixth,
    givenName: "ผู้สมัคร",
    familyName: "กฎหมาย",
    password: "correct-horse-battery-staple",
    passwordConfirmation: "correct-horse-battery-staple",
  };

  it("refuses a missing or stale acceptance without creating an applicant", async () => {
    const provisionIdentity = vi.fn();
    await expect(submitHospitalOnboarding({ ...applicant, channel: "WEB" } as never, ONBOARDING_TEST_CLIENT, { rateLimiter: allowEveryOnboardingSubmission, provisionIdentity })).rejects.toMatchObject({ code: "VALIDATION" });
    await publishNewerLegalVersion(prisma, "TERMS", "onboarding-terms-2");
    await expect(submitHospitalOnboarding({ ...applicant, ...LEGAL }, ONBOARDING_TEST_CLIENT, { rateLimiter: allowEveryOnboardingSubmission, provisionIdentity })).rejects.toMatchObject({ name: "LegalVersionConflictError" });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.person.count()).toBe(0);
    expect(await prisma.legalAcceptance.count()).toBe(0);
  });

  it("records the applicant acceptance with source HOSPITAL_ONBOARDING", async () => {
    const result = await submitHospitalOnboarding({ ...applicant, ...LEGAL }, ONBOARDING_TEST_CLIENT, { rateLimiter: allowEveryOnboardingSubmission, provisionIdentity: createProviderProvisioner("66666666-6666-4666-8666-666666666699") });
    expect(await prisma.legalAcceptance.findMany({ where: { userId: result.applicantUserId }, select: { termsVersionId: true, privacyVersionId: true, source: true, channel: true } }))
      .toEqual([{ ...LEGAL.acceptLegal, source: "HOSPITAL_ONBOARDING", channel: "WEB" }]);
  });
});
