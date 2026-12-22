// Mobile layout audit fixture (docs/engineering/MOBILE_LAYOUT_AUDIT.md). Loaded by scripts/mobile-layout-audit.mjs
// through jiti against the disposable integration database only. Hospital registry rows and the OWNER, OSM and
// MEMBER account rows (accounts, roles, memberships) are inserted the way the integration tests insert them: no
// service creates those outside the platform ADMIN registry or an interactive activation. Every other account and
// every care, family, content, support and onboarding record is created through the same application services the
// integration tests use.
import { randomBytes, randomUUID } from "node:crypto";

import { HospitalStatus, MembershipStatus, MembershipType, Role, UserStatus } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { findAssignedPatientDirectory } from "@/modules/patient-directory/services/patient-directory-query-service";
import { createAppointment } from "@/modules/appointments/services/appointment-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { createCaregiverAccountFromInvitation } from "@/modules/family/services/caregiver-account-claim-service";
import { acceptAppointmentGrant, proposeAppointmentGrant } from "@/modules/family/services/appointment-grant-service";
import { createCaregiverInvitation } from "@/modules/family/services/caregiver-relationship-service";
import { createFollowup, createFollowupForProgram } from "@/modules/followups/services/followup-service";
import { createGoalPlan, createGoalPlanForProgram } from "@/modules/goals/services/goal-service";
import { createHospitalContent, publishHospitalContent } from "@/modules/hospital-content/services/hospital-content-service";
import { submitHospitalOnboarding } from "@/modules/hospital-onboarding/services/hospital-onboarding-service";
import { createChildFacility } from "@/modules/hospital-service-areas/services/child-facility-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { acceptCurrentLegalTerms } from "@/modules/legal/services/legal-service";
import { assignOsmToPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { createPersonalMedication } from "@/modules/medications/services/personal-medication-service";
import { createPatientServiceRequest } from "@/modules/patient-service-requests/services/patient-service-request-service";
import { createPatientBaseline } from "@/modules/patient-baseline/services/patient-baseline-service";
import { openPatientProgram } from "@/modules/patient-program/services/patient-program-service";
import { addRoundPlanItem, markCustomItemDone } from "@/modules/patient-program-rounds/services/round-plan-write-service";
import { completePatientProgramRound, recordPatientProgramRoundVitals } from "@/modules/patient-program-rounds/services/round-service";
import { bootstrapPlatformAdmin } from "@/modules/platform-admin-bootstrap/services/platform-admin-bootstrap-service";
import { submitScreening } from "@/modules/screening/services/screening-service";
import { createSupportReport } from "@/modules/support/services/support-report-service";
import { completeWorkforceActivation } from "@/modules/workforce/services/workforce-service";

import { BOOKLET_GOAL_ITEMS, bookletGoalPayload, oneMonthGoalPayload, oneMonthPlan } from "../integration/support/booklet-forms";
import { accountCreationLegalFields, currentLegalAcceptance } from "../integration/support/legal";
import { createPatientFinalAssessment } from "@/modules/patient-final-assessment/services/patient-final-assessment-service";
import { toServiceDateOnly } from "@/shared/time/service-date";
import { roundGuideline } from "@/modules/patient-program-rounds/domain/round-steps";
import { provisionPatientFixture } from "../integration/support/patient-provisioning";
import { allowEveryOnboardingSubmission, ONBOARDING_TEST_CLIENT } from "../support/onboarding-submission";
import { signedInActor } from "../support/signed-in-actor";

export type MobileLayoutRole = "PATIENT" | "OSM" | "OWNER" | "ADMIN" | "MEMBER" | "CAREGIVER" | "NETWORK_OWNER"
  | "PATIENT_ADMIN" | "PATIENT_MEMBER" | "PATIENT_OSM" | "RESTRICTED_MEMBER" | "PATIENT_LONG_NAME";

export type MobileLayoutAccount = {
  role: MobileLayoutRole;
  /** What the person types into the real /login national ID field. */
  identity: string;
  authSubject: string;
  providerLoginAlias: string;
};

export type MobileLayoutFixture = {
  hospitalId: string;
  relationshipId: string;
  intakeRelationshipId?: string;
  initialPlan?: string[];
  programId: string;
  appointmentId: string;
  /** Records on the fixture Patient (not Program-scoped). */
  followupId: string;
  goalPlanId: string;
  screeningId: string;
  supportReportId: string;
  contentId: string;
  onboardingId: string;
  osmRelationshipId: string;
  memberRelationshipId: string;
  caregiverRelationshipId: string;
  grantId: string;
  /** The network Parent's own Patient, whose Program has reached round 3. */
  networkRelationshipId: string;
  networkProgramId: string;
  networkGoalPlanId: string;
  networkFollowupId: string;
  networkHospitalId: string;
  homeLocators: Readonly<Record<string, string>>;
  accounts: readonly MobileLayoutAccount[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** A documentation address (RFC 5737) for the public caregiver claim's rate limit key. */
const CLAIM_IP_ADDRESS = "198.51.100.10";

/**
 * A checksum-valid synthetic Thai national ID, so no test-ID bypass is needed. The first three accounts keep the
 * leading 9 they have always used (their rows are inserted directly); identities that go through a service's
 * thaiNationalIdSchema need a category digit 1-8.
 */
function syntheticNationalId(seed: number, category: "8" | "9" = "9"): string {
  const body = `${category}${String(seed).padStart(11, "0")}`.slice(0, 12);
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (13 - index), 0);
  return `${body}${(11 - (sum % 11)) % 10}`;
}

function syntheticAccount(role: MobileLayoutRole, identity: string): MobileLayoutAccount {
  return { role, identity, authSubject: randomUUID(), providerLoginAlias: `mobile-layout-${randomUUID()}@example.invalid` };
}

/** The application password is never used to sign in (the audit's synthetic provider answers sign-in). */
function syntheticPassword(): string {
  return `Mobile-${randomBytes(18).toString("base64url")}`;
}

/** Stands in for the auth provider: maps the new user to the synthetic account's subject and login alias. */
function provisionInto(account: MobileLayoutAccount) {
  return async ({ userId }: { userId: string; password: string }): Promise<{ userId: string; authSubject: string }> => {
    await getPrisma().user.update({ where: { id: userId }, data: { authSubject: account.authSubject, providerLoginAlias: account.providerLoginAlias } });
    return { userId, authSubject: account.authSubject };
  };
}

async function createStaffAccount(input: {
  role: "OSM" | "OWNER" | "MEMBER";
  accountRole?: MobileLayoutRole;
  hospitalId: string;
  identity: string;
  givenName: string;
  familyName: string;
}): Promise<{ account: MobileLayoutAccount; actor: ActorContext; relationshipId: string }> {
  const prisma = getPrisma();
  const account = syntheticAccount(input.accountRole ?? input.role, input.identity);
  const person = await prisma.person.create({
    data: {
      identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: input.identity }),
      givenName: input.givenName,
      familyName: input.familyName,
    },
    select: { id: true },
  });
  const role = input.role === "OSM" ? Role.OSM : Role.HOSPITAL;
  const user = await prisma.user.create({
    data: {
      personId: person.id,
      status: UserStatus.ACTIVE,
      authSubject: account.authSubject,
      providerLoginAlias: account.providerLoginAlias,
      roles: { create: [{ role }] },
    },
    select: { id: true },
  });
  if (input.role === "OSM") {
    const relationship = await prisma.osmHospitalRelationship.create({
      data: { userId: user.id, hospitalId: input.hospitalId, status: MembershipStatus.ACTIVE },
      select: { id: true },
    });
    return {
      account,
      relationshipId: relationship.id,
      actor: await signedInActor({
        userId: user.id,
        personId: person.id,
        roles: [Role.OSM],
        hospitalMemberships: [],
        osmHospitalRelationships: [{ hospitalId: input.hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
      }),
    };
  }
  const membershipType = input.role === "OWNER" ? MembershipType.OWNER : MembershipType.MEMBER;
  const membership = await prisma.hospitalMembership.create({
    data: { userId: user.id, hospitalId: input.hospitalId, membershipType, status: MembershipStatus.ACTIVE },
    select: { id: true },
  });
  return {
    account,
    relationshipId: membership.id,
    actor: await signedInActor({
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [{
        hospitalId: input.hospitalId,
        membershipType,
        profession: null,
        status: MembershipStatus.ACTIVE,
        hospitalStatus: HospitalStatus.ACTIVE,
      }],
      osmHospitalRelationships: [],
    }),
  };
}

function baselineInput(patientHospitalRelationshipId: string): Record<string, unknown> {
  return {
    patientHospitalRelationshipId,
    recordedOn: new Date(Date.now() - 7 * DAY_MS).toISOString().slice(0, 10),
    weight: 72.5,
    waistCircumference: 90,
    bloodPressureSystolic: 120,
    bloodPressureDiastolic: 80,
    bloodSugarDtx: 95,
    adaptationSummary: "ปรับการกินอาหารได้บางมื้อ",
    adaptationObstacles: "ทำงานกะดึก",
    adaptationOpportunities: "ครอบครัวช่วยเตรียมอาหาร",
    confidenceScore: 7,
    confidenceImprovementPlan: "เดินหลังอาหารเย็นทุกวัน",
    summary: "ความดันและน้ำหนักอยู่ในเกณฑ์ติดตาม",
    recommendations: "ลดอาหารเค็มและติดตามความดันทุกสัปดาห์",
  };
}

function serviceDate(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

/** Follow-up fields shared by the relationship and the Program Follow-up. */
function followupPayload(): Record<string, unknown> {
  return {
    submissionNonce: randomUUID(),
    appointmentId: null,
    // Today (UTC), which is never after today in Bangkok, the service-date reference.
    serviceDate: serviceDate(0),
    planAdjusted: false,
    hasObstacle: false,
    weight: 72,
    waistCircumference: 89,
    systolicBloodPressure: 124,
    diastolicBloodPressure: 82,
    bloodSugar: 105,
    followedPlan: true,
    reflectionNote: "ทำตามแผนได้ต่อเนื่อง",
    generalNote: null,
  };
}

/** One completed custom item makes round one eligible for closure. */
async function markRoundActivity(actor: ActorContext, patientProgramId: string, roundNumber: number): Promise<void> {
  const added = await addRoundPlanItem(actor, {
    patientProgramId, roundNumber, stepCode: "CUSTOM", customTitle: "พูดคุยติดตามที่บ้าน", submissionNonce: randomUUID(),
  });
  if (!added.planItemId) throw new Error("The round plan did not return the added item");
  await markCustomItemDone(actor, { patientProgramId, roundNumber, planItemId: added.planItemId, submissionNonce: randomUUID() });
}

async function closeRoundWithCustomItem(actor: ActorContext, patientProgramId: string, roundNumber: number): Promise<void> {
  await markRoundActivity(actor, patientProgramId, roundNumber);
  await completePatientProgramRound(actor, { patientProgramId, roundNumber, submissionNonce: randomUUID() });
}

/**
 * F2: a separate network Parent Hospital with its own OWNER, one ACTIVE Child facility (created and activated through
 * the child-facility and workforce activation services) and one Patient whose Program has reached round 3, so its
 * Program Goal Plan (round 2) and Program Follow-up (round 3) exist without changing the fixture Hospital's Program.
 */
async function seedNetwork(seed: number, extraIdentity: (n: number) => string): Promise<{
  owner: { account: MobileLayoutAccount; actor: ActorContext };
  relationshipId: string;
  programId: string;
  goalPlanId: string;
  followupId: string;
}> {
  const prisma = getPrisma();
  const parent = await prisma.hospital.create({
    data: {
      hospitalCode: `MOBILE-NET-${seed}`,
      name: "โรงพยาบาลแม่ข่ายตรวจหน้าจอ",
      status: HospitalStatus.ACTIVE,
      serviceAreaEligibility: { create: { kind: "PARENT", verifiedAt: new Date() } },
    },
    select: { id: true },
  });
  const owner = await createStaffAccount({
    role: "OWNER", accountRole: "NETWORK_OWNER", hospitalId: parent.id, identity: extraIdentity(4), givenName: "ผู้ดูแล", familyName: "แม่ข่าย",
  });

  const childOwnerIdentity = extraIdentity(5);
  const child = await createChildFacility(owner.actor, {
    parentHospitalId: parent.id, name: "รพ.สต.ลูกข่ายตรวจหน้าจอ", nationalId: childOwnerIdentity,
    givenName: "สมหญิง", familyName: "ลูกข่าย", mode: "REMOTE", submissionNonce: randomUUID(),
  });
  if (child.invitation.status !== "ACTIVATION_LINK") throw new Error(`Child OWNER invitation is ${child.invitation.status}`);
  const childOwnerPassword = syntheticPassword();
  await completeWorkforceActivation(child.invitation.activationToken, {
    ...(await accountCreationLegalFields(prisma)),
    nationalId: childOwnerIdentity, password: childOwnerPassword, passwordConfirmation: childOwnerPassword,
  }, { provisionIdentity: provisionInto(syntheticAccount("OWNER", childOwnerIdentity)), deleteProviderIdentity: async () => undefined });

  const provisioned = await provisionPatientFixture(owner.actor, {
    identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: extraIdentity(6) },
    targetHospitalId: parent.id,
    givenName: "สมศรี",
    familyName: "แม่ข่าย",
    hospitalNumber: `HN-MOBILE-NET-${seed}`,
  });
  await createPatientBaseline(owner.actor, baselineInput(provisioned.relationshipId));
  const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: provisioned.relationshipId });
  const programId = program.patientProgramId;
  await closeRoundWithCustomItem(owner.actor, programId, 1);
  // Round 2 is the Program's first Goal Plan (GOAL_PLAN_ROUND); completing round 2 opens round 3.
  const goalPlan = await createGoalPlanForProgram(owner.actor, {
    patientProgramId: programId, submissionNonce: randomUUID(), sourceScreeningAssessmentId: null, ...oneMonthGoalPayload(),
  });
  await completePatientProgramRound(owner.actor, { patientProgramId: programId, roundNumber: 2, submissionNonce: randomUUID() });
  // Round 3 is the first Program Follow-up; it reports every activity of the plan (D1/D2).
  const followup = await createFollowupForProgram(owner.actor, {
    ...followupPayload(),
    patientProgramId: programId,
    sourceGoalPlanId: goalPlan.goalPlanId,
    activityProgress: BOOKLET_GOAL_ITEMS.map((item) => ({ goalActivityCode: item.activityCode, status: "DONE", achievedDays: item.targetDays })),
  });

  return { owner, relationshipId: provisioned.relationshipId, programId, goalPlanId: goalPlan.goalPlanId, followupId: followup.followupId };
}

/**
 * The fixture Hospital (ACTIVE) with its OWNER, a MEMBER and one OSM assigned to one ACTIVE Patient with a Baseline,
 * a Program whose round 1 is open, one upcoming appointment, one personal medication, one Follow-up, Goal Plan and
 * screening outside the Program, one support report and one published knowledge item; a CAREGIVER linked to the
 * Patient with an accepted appointment grant; a platform ADMIN; one pending hospital onboarding application; and the
 * separate network (seedNetwork). Every account has accepted the current legal terms, so no notice covers pages.
 * `longNamePatient` (header audit only) adds a Patient with a long Thai name and no appointment.
 */
export async function seedMobileLayoutFixture({ homeOnly = false, longNamePatient = false, tutorialIntake = false, tutorialClosing = false, tutorialStage = "" } = {}): Promise<MobileLayoutFixture> {
  const prisma = getPrisma();
  const seed = Date.now() % 100_000_000;
  /** Identities for the accounts added in M6-2b, disjoint from the first three by their category digit. */
  const extraIdentity = (n: number): string => syntheticNationalId(seed * 10 + n, "8");
  const hospital = await prisma.hospital.create({
    data: { hospitalCode: `MOBILE-${seed}`, name: "โรงพยาบาลตรวจหน้าจอมือถือ", status: HospitalStatus.ACTIVE },
    select: { id: true },
  });
  const owner = await createStaffAccount({
    role: "OWNER", hospitalId: hospital.id, identity: syntheticNationalId(seed * 10 + 1), givenName: "ผู้ดูแล", familyName: "โรงพยาบาล",
  });
  const osm = await createStaffAccount({
    role: "OSM", hospitalId: hospital.id, identity: syntheticNationalId(seed * 10 + 2), givenName: "สมใจ", familyName: "อสม.",
  });
  const member = await createStaffAccount({
    role: "MEMBER", hospitalId: hospital.id, identity: extraIdentity(1), givenName: "สมพร", familyName: "เจ้าหน้าที่",
  });

  const patientIdentity = syntheticNationalId(seed * 10 + 3);
  const provisioned = await provisionPatientFixture(owner.actor, {
    identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: patientIdentity },
    targetHospitalId: hospital.id,
    givenName: "สมชาย",
    familyName: "ตรวจหน้าจอ",
    hospitalNumber: `HN-MOBILE-${seed}`,
  });
  // Activation hands credentials over interactively; the audit only needs the resulting ACTIVE account.
  const patient = syntheticAccount("PATIENT", patientIdentity);
  await prisma.user.update({
    where: { id: provisioned.userId },
    data: { status: UserStatus.ACTIVE, authSubject: patient.authSubject, providerLoginAlias: patient.providerLoginAlias },
  });
  const patientActor: ActorContext = await signedInActor({
    userId: provisioned.userId,
    personId: provisioned.personId,
    roles: [Role.PATIENT],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  });
  const relationshipId = provisioned.relationshipId;

  await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: relationshipId, osmUserId: osm.actor.userId });
  await createPatientBaseline(owner.actor, baselineInput(relationshipId));
  // Opening the Program also opens guideline round 1 (patient-program-service).
  const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: relationshipId });
  if (tutorialClosing) await markRoundActivity(owner.actor, program.patientProgramId, 1);
  const assignee = tutorialStage === "visit" ? await createStaffAccount({
    role: "OSM", hospitalId: hospital.id, identity: extraIdentity(9), givenName: "สมฤดี", familyName: "อสม.",
  }) : osm;
  const appointment = await createAppointment(owner.actor, {
    patientHospitalRelationshipId: relationshipId,
    submissionNonce: randomUUID(),
    scheduledAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    // A time-only edit needs an explicit duration. The form defaults an absent duration to 30 minutes.
    ...(tutorialStage === "reschedule" ? { durationMinutes: 45 } : {}),
    locationType: "HOME_VISIT",
    responsibleUserId: null,
    type: "FOLLOW_UP",
    assignedOsmUserId: assignee.actor.userId,
  });
  // A late last dose so the home's "ยามื้อถัดไป" row is present for almost every run time (MOB-M4A).
  await createPersonalMedication(patientActor, { medicationName: "ยาลดความดัน", instructionText: "หลังอาหาร", times: ["08:00", "18:00", "23:59"] });

  // F1: records the existing Patient's pages realistically list; none is Program-scoped, so round 1 stays as it was.
  const screening = await submitScreening(osm.actor, {
    patientHospitalRelationshipId: relationshipId,
    submissionNonce: randomUUID(),
    instrument: "PAM",
    responses: { answers: { "pam-1": 2, "pam-2": 2, "pam-3": 2, "pam-4": 2, "pam-5": 2 } },
  });
  const goalPlan = await createGoalPlan(osm.actor, {
    patientHospitalRelationshipId: relationshipId, submissionNonce: randomUUID(), sourceScreeningAssessmentId: null, ...bookletGoalPayload(),
  });
  const followup = await createFollowup(osm.actor, { ...followupPayload(), patientHospitalRelationshipId: relationshipId, activityProgress: [] });
  const supportReport = await createSupportReport(patientActor, {
    hospitalId: hospital.id, category: "ACCESS", message: "เปิดหน้านัดหมายแล้วไม่เห็นเวลานัดล่าสุด",
  });

  // One published knowledge item (not NEWS, so it is listed under ความรู้ rather than ข่าวสาร).
  const draft = await createHospitalContent(owner.actor, {
    hospitalId: hospital.id,
    submissionNonce: randomUUID(),
    title: "กินอาหารลดเค็มอย่างไรให้อร่อย",
    body: "ลดน้ำปลาและซอสในแต่ละมื้อทีละน้อย\nเพิ่มรสเปรี้ยวจากมะนาวแทนความเค็ม",
    category: "FOOD",
    sourceText: "คู่มือโภชนาการของโรงพยาบาล",
  });
  if (draft.outcome === "UNCONFIRMED") throw new Error("Hospital content draft was not confirmed");
  const published = await publishHospitalContent(owner.actor, { contentId: draft.content.id, expectedUpdatedAt: draft.content.expectedUpdatedAt });
  if (published.outcome === "UNCONFIRMED") throw new Error("Hospital content publication was not confirmed");

  // CAREGIVER: a new account claimed from the Patient's invitation (the public claim also records its legal
  // acceptance), then an appointment grant the Patient proposes and the caregiver accepts.
  const caregiverIdentity = extraIdentity(2);
  const caregiver = syntheticAccount("CAREGIVER", caregiverIdentity);
  const invitation = await createCaregiverInvitation(patientActor, { nationalId: caregiverIdentity });
  const caregiverPassword = syntheticPassword();
  const claimed = await createCaregiverAccountFromInvitation({
    ...(await accountCreationLegalFields(prisma)),
    token: invitation.plaintextToken,
    nationalId: caregiverIdentity,
    givenName: "สมหญิง",
    familyName: "ผู้ดูแล",
    password: caregiverPassword,
    passwordConfirmation: caregiverPassword,
  }, { ipAddress: CLAIM_IP_ADDRESS }, {
    rateLimiter: { consume: async () => true },
    createProviderIdentity: async () => ({ authSubject: caregiver.authSubject, providerLoginAlias: caregiver.providerLoginAlias }),
    deleteProviderIdentity: async () => undefined,
  });
  const caregiverPersonId = (await prisma.user.findUniqueOrThrow({ where: { id: claimed.userId }, select: { personId: true } })).personId;
  const caregiverActor: ActorContext = await signedInActor({
    userId: claimed.userId, personId: caregiverPersonId, roles: [Role.CAREGIVER], hospitalMemberships: [], osmHospitalRelationships: [],
  });
  const { grantId } = await proposeAppointmentGrant(patientActor, {
    caregiverRelationshipId: claimed.relationshipId, patientHospitalRelationshipId: relationshipId,
  });
  await acceptAppointmentGrant(caregiverActor, grantId);

  // ADMIN: the trusted bootstrap, which records the ADMIN's legal acceptance with the role.
  const legal = await currentLegalAcceptance(prisma);
  const admin = syntheticAccount("ADMIN", extraIdentity(3));
  await bootstrapPlatformAdmin({
    nationalId: admin.identity, givenName: "ผู้ดูแล", familyName: "ระบบ", password: syntheticPassword(), acceptLegal: legal,
  }, { provisionIdentity: provisionInto(admin), deleteProviderIdentity: async () => undefined });

  // One pending onboarding application. Its Hospital is a registry row (PENDING_VERIFICATION, network PARENT, as
  // public onboarding requires); the applicant account is created by the onboarding service.
  const pendingCode = `MOBILE-APPLY-${seed}`;
  await prisma.hospital.create({
    data: {
      hospitalCode: pendingCode,
      name: "โรงพยาบาลรอตรวจสอบ",
      status: HospitalStatus.PENDING_VERIFICATION,
      serviceAreaEligibility: { create: { kind: "PARENT", verifiedAt: new Date() } },
    },
  });
  const applicantIdentity = extraIdentity(7);
  const applicantPassword = syntheticPassword();
  const onboarding = await submitHospitalOnboarding({
    ...(await accountCreationLegalFields(prisma)),
    hospitalCode: pendingCode,
    nationalId: applicantIdentity,
    givenName: "ผู้สมัคร",
    familyName: "โรงพยาบาล",
    password: applicantPassword,
    passwordConfirmation: applicantPassword,
  }, ONBOARDING_TEST_CLIENT, {
    rateLimiter: allowEveryOnboardingSubmission,
    provisionIdentity: provisionInto(syntheticAccount("OWNER", applicantIdentity)),
    deleteProviderIdentity: async () => undefined,
  });

  const network = await seedNetwork(seed, extraIdentity);
  const [networkMembership] = network.owner.actor.hospitalMemberships;
  if (!networkMembership) throw new Error("Missing network owner membership");

  for (const actor of [owner.actor, osm.actor, ...(assignee === osm ? [] : [assignee.actor]), member.actor, network.owner.actor, patientActor]) {
    await acceptCurrentLegalTerms(actor, { ...legal, channel: "WEB" });
  }

  const homeAccounts: MobileLayoutAccount[] = [];
  const homeLocators: Record<string, string> = {};
  if (homeOnly) {
    const longHospital = await prisma.hospital.create({
      data: {
        hospitalCode: `HOME-LONG-${seed}`,
        name: "โรงพยาบาลส่งเสริมสุขภาพชุมชนเพื่อการดูแลต่อเนื่องและฟื้นฟูสุขภาพประชาชนในพื้นที่ตัวอย่าง",
        status: HospitalStatus.ACTIVE,
      },
    });
    homeLocators["[long-hid]"] = longHospital.id;
    for (const [index, accountRole] of (["PATIENT_ADMIN", "PATIENT_MEMBER", "PATIENT_OSM"] as const).entries()) {
      const identity = syntheticNationalId(seed * 10 + index + 30, "8");
      const account = syntheticAccount(accountRole, identity);
      const record = await provisionPatientFixture(owner.actor, {
        identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: identity },
        targetHospitalId: hospital.id,
        givenName: "ผู้ทดสอบ",
        familyName: "หลายบทบาท",
        hospitalNumber: `HN-HOME-${seed}-${index}`,
      });
      const otherRole = accountRole === "PATIENT_ADMIN" ? Role.ADMIN : accountRole === "PATIENT_MEMBER" ? Role.HOSPITAL : Role.OSM;
      await prisma.user.update({
        where: { id: record.userId },
        data: {
          status: UserStatus.ACTIVE, authSubject: account.authSubject, providerLoginAlias: account.providerLoginAlias,
          roles: { create: { role: otherRole } },
        },
      });
      if (accountRole === "PATIENT_MEMBER") {
        await prisma.hospitalMembership.create({
          data: { userId: record.userId, hospitalId: longHospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE },
        });
      }
      if (accountRole === "PATIENT_OSM") {
        await prisma.osmHospitalRelationship.create({
          data: { userId: record.userId, hospitalId: longHospital.id, status: MembershipStatus.ACTIVE },
        });
      }
      await acceptCurrentLegalTerms({ userId: record.userId, personId: record.personId, roles: [Role.PATIENT, otherRole],
        hospitalMemberships: [], osmHospitalRelationships: [] }, { ...legal, channel: "WEB" });
      homeLocators[`[${accountRole.toLowerCase()}-rel]`] = record.relationshipId;
      homeAccounts.push(account);
    }
    const restricted = await createStaffAccount({
      role: "MEMBER", accountRole: "RESTRICTED_MEMBER", hospitalId: longHospital.id,
      identity: syntheticNationalId(seed * 10 + 33, "8"), givenName: "ผู้ทดสอบ", familyName: "จำกัดสิทธิ์",
    });
    await prisma.hospitalMembership.update({ where: { id: restricted.relationshipId }, data: { status: MembershipStatus.SUSPENDED } });
    await acceptCurrentLegalTerms(restricted.actor, { ...legal, channel: "WEB" });
    homeAccounts.push(restricted.account);
  }
  if (longNamePatient) {
    // Stacked Thai vowels and tone marks in a long greeting, to check wrapping and mark clipping beside the artwork.
    const identity = syntheticNationalId(seed * 10 + 34, "8");
    const account = syntheticAccount("PATIENT_LONG_NAME", identity);
    const record = await provisionPatientFixture(owner.actor, {
      identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: identity },
      targetHospitalId: hospital.id,
      givenName: "ศรีสุดาวรรณ์พิมพ์ชนกนันท์",
      familyName: "เจริญสุขสวัสดิ์ภิญโญยิ่งวัฒนกุลชัย",
      hospitalNumber: `HN-HEADER-${seed}`,
    });
    await prisma.user.update({
      where: { id: record.userId },
      data: { status: UserStatus.ACTIVE, authSubject: account.authSubject, providerLoginAlias: account.providerLoginAlias },
    });
    await acceptCurrentLegalTerms({ userId: record.userId, personId: record.personId, roles: [Role.PATIENT],
      hospitalMemberships: [], osmHospitalRelationships: [] }, { ...legal, channel: "WEB" });
    homeAccounts.push(account);
  }

  if (tutorialStage === "request") {
    await createPatientServiceRequest(patientActor, {
      relationshipId, serviceCode: "SCREENING", preferredOsmRelationshipId: null,
      preferredDate: toServiceDateOnly(new Date(Date.now() + 7 * DAY_MS)), preferredSlot: "MORNING",
    });
  } else if (tutorialStage === "visit") {
    const assigned = await findAssignedPatientDirectory(assignee.actor, { lookupType: "NAME", value: "", page: 1 });
    if (assigned.items.length) throw new Error("Appointment-only actor gained directory access");
  } else if (tutorialStage === "directory") {
    await provisionPatientFixture(owner.actor, {
      identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: extraIdentity(8) },
      targetHospitalId: hospital.id, givenName: "สมชาย", familyName: "ตัวอย่าง", hospitalNumber: "HN-OTHER",
    });
    const assigned = await findAssignedPatientDirectory(osm.actor, { lookupType: "NAME", value: "สมชาย", page: 1 });
    if (assigned.items.length !== 1 || assigned.items[0]?.patientHospitalRelationshipId !== relationshipId) {
      throw new Error("Unexpected assigned patient search scope");
    }
  } else if (tutorialStage && !["baseline", "reschedule", "osm-baseline", "osm-open"].includes(tutorialStage)) {
    const patientProgramId = program.patientProgramId;
    if (tutorialStage === "path") {
      await recordPatientProgramRoundVitals(owner.actor, {
        patientProgramId, roundNumber: 1, submissionNonce: randomUUID(), serviceDate: toServiceDateOnly(new Date()),
        weight: 64, heightCm: 165, waistCircumference: 82, systolicBloodPressure: 120, diastolicBloodPressure: 78, bloodSugar: 105,
      });
    }
    await closeRoundWithCustomItem(owner.actor, patientProgramId, 1);
    if (tutorialStage === "third" || tutorialStage === "fourth") {
      const firstPlan = await createGoalPlanForProgram(owner.actor, {
        patientProgramId, submissionNonce: randomUUID(), sourceScreeningAssessmentId: null,
        items: [BOOKLET_GOAL_ITEMS[0]],
        booklet: oneMonthPlan({ exercise: { notSet: true, planText: null, startDate: null } }),
      });
      await completePatientProgramRound(owner.actor, { patientProgramId, roundNumber: 2, submissionNonce: randomUUID() });
      if (tutorialStage === "fourth") {
        for (const roundNumber of [3, 4]) {
          await createFollowupForProgram(owner.actor, {
            ...followupPayload(), patientProgramId, sourceGoalPlanId: firstPlan.goalPlanId,
            planAdjusted: roundNumber === 4,
            activityProgress: [{ goalActivityCode: "stop_sweet", status: "DONE", achievedDays: 4 }],
          });
          if (roundNumber === 3) {
            await completePatientProgramRound(owner.actor, { patientProgramId, roundNumber, submissionNonce: randomUUID() });
          }
        }
      }
    } else if (tutorialStage === "six" || tutorialStage === "assessed" || tutorialStage === "path") {
      await createGoalPlanForProgram(owner.actor, {
        patientProgramId, submissionNonce: randomUUID(), sourceScreeningAssessmentId: null, ...oneMonthGoalPayload(),
      });
      await completePatientProgramRound(owner.actor, { patientProgramId, roundNumber: 2, submissionNonce: randomUUID() });
      for (let round = 3; round <= (tutorialStage === "path" ? 5 : 6); round++) await closeRoundWithCustomItem(owner.actor, patientProgramId, round);
      if (tutorialStage === "assessed") {
        await createPatientFinalAssessment(owner.actor, {
          patientProgramId, patientHospitalRelationshipId: relationshipId, serviceDate: toServiceDateOnly(new Date()), weight: 64,
        });
      }
    }
  }

  let intakeRelationshipId: string | undefined;
  if (tutorialIntake) {
    const intake = await provisionPatientFixture(owner.actor, {
      identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: extraIdentity(8) },
      targetHospitalId: hospital.id,
      givenName: "มาลี", familyName: "ตัวอย่าง", hospitalNumber: "HN-INTAKE",
    });
    await prisma.user.update({ where: { id: intake.userId }, data: { status: UserStatus.ACTIVE } });
    if (tutorialStage === "osm-baseline" || tutorialStage === "osm-open") {
      await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: intake.relationshipId, osmUserId: osm.actor.userId });
    }
    if (tutorialStage !== "baseline" && tutorialStage !== "osm-baseline") {
      await createPatientBaseline(owner.actor, baselineInput(intake.relationshipId));
    }
    intakeRelationshipId = intake.relationshipId;
  }

  return {
    ...(intakeRelationshipId ? { intakeRelationshipId, initialPlan: roundGuideline(1).map(item => item.code) } : {}),
    hospitalId: hospital.id,
    relationshipId,
    programId: program.patientProgramId,
    appointmentId: appointment.appointmentId,
    followupId: followup.followupId,
    goalPlanId: goalPlan.goalPlanId,
    screeningId: screening.screeningAssessmentId,
    supportReportId: supportReport.id,
    contentId: draft.content.id,
    onboardingId: onboarding.applicationId,
    osmRelationshipId: osm.relationshipId,
    memberRelationshipId: member.relationshipId,
    caregiverRelationshipId: claimed.relationshipId,
    grantId,
    networkRelationshipId: network.relationshipId,
    networkProgramId: network.programId,
    networkGoalPlanId: network.goalPlanId,
    networkFollowupId: network.followupId,
    networkHospitalId: networkMembership.hospitalId,
    homeLocators,
    accounts: [patient, assignee.account, owner.account, admin, member.account, caregiver, network.owner.account, ...homeAccounts],
  };
}
