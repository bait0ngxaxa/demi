import {
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
  AppointmentLocationType,
  AppointmentStatus,
  AppointmentType,
  FollowupActivityProgressStatus,
  HospitalStatus,
  PatientProgramStatus,
  Profession,
  Role,
} from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import { computeFollowupAchievement } from "@/modules/followups/domain/followup-achievement";
import { roundGuideline } from "@/modules/patient-program-rounds/domain/round-steps";
import { InfrastructureError, NotFoundError } from "@/shared/errors/application-error";

import {
  getOwnPatientAppointmentDetail,
  getOwnPatientAppointmentHistory,
  getOwnPatientCareJourney,
  getOwnPatientFollowupDetail,
  getOwnPatientGoalPlanDetail,
  getOwnLatestPatientGoalPlan,
  getOwnPatientProgramDetail,
  getOwnPatientProgramRounds,
  listOwnFollowupSummaries,
  listOwnPatientAppointmentHub,
  PATIENT_SELF_FOLLOWUP_SUMMARY_LIMIT,
  patientSelfCareQueryInternals,
  type PatientSelfCareQueryDatabase,
} from "./patient-self-care-query-service";

const userId = "22222222-2222-4222-8222-222222222222";
const personId = "33333333-3333-4333-8333-333333333333";
const relationshipId = "44444444-4444-4444-8444-444444444444";
const foreignRelationshipId = "55555555-5555-4555-8555-555555555555";
const programId = "66666666-6666-4666-8666-666666666666";
const goalPlanId = "77777777-7777-4777-8777-777777777777";
const followupId = "88888888-8888-4888-8888-888888888888";
const appointmentId = "99999999-9999-4999-8999-999999999999";

const recordedAt = new Date("2026-08-05T10:30:00.000Z");
const startedAt = new Date("2026-01-03T00:00:00.000Z");

function appointmentRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serviceCode: null, sourceServiceRequestId: null,
    id: appointmentId,
    type: AppointmentType.EDUCATION,
    scheduledAt: recordedAt,
    durationMinutes: 30,
    locationType: AppointmentLocationType.CLINIC,
    locationDetail: "อาคารผู้ป่วยนอก",
    status: AppointmentStatus.SCHEDULED,
    updatedAt: recordedAt,
    responsibleUser: {
      person: { givenName: "Care", familyName: "Clinician" },
      memberships: [{ profession: Profession.DOCTOR }],
    },
    osmAssignmentAtCreation: {
      osmUser: { person: { givenName: "Assigned", familyName: "OSM" } },
    },
    assignedOsmUser: null,
    createdByUser: {
      person: { givenName: "Appointing", familyName: "Nurse" },
      memberships: [{ profession: Profession.NURSE }],
      osmHospitalRelationships: [],
    },
    acknowledgements: [{
      sourceAppointmentUpdatedAt: recordedAt,
      source: AppointmentInteractionSource.OSM_PROXY,
      acknowledgedAt: recordedAt,
      recordedByUserId: "internal-user-id",
    }],
    cancellationRequests: [{
      source: AppointmentInteractionSource.OSM_PROXY,
      status: AppointmentCancellationRequestStatus.PENDING,
      submittedAt: recordedAt,
      sourceAppointmentUpdatedAt: recordedAt,
      submittedByUserId: "internal-user-id",
    }],
    rescheduleRequests: [],
    note: "internal note",
    createdByUserId: "internal-creator-id",
    ...overrides,
  };
}

function actor(roles: readonly Role[] = [Role.PATIENT]): ActorContext {
  return {
    userId,
    personId,
    roles,
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  };
}

function ownRelationshipRecord(): Record<string, unknown> {
  return {
    patientProfile: {
      hospitalRelationships: [
        {
          id: relationshipId,
          hospitalNumber: "HN-001",
          hospital: {
            hospitalCode: "H-001",
            name: "โรงพยาบาล ก",
            status: HospitalStatus.SUSPENDED,
          },
        },
      ],
    },
  };
}

function goalPlanHistoryRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: goalPlanId,
    roundNumber: 7,
    createdAt: recordedAt,
    primaryGoalCode: "weight",
    templateKey: "demi-goals",
    templateVersion: "legacy-prototype-v1",
    patientProgram: {
      status: PatientProgramStatus.COMPLETED,
      startedAt,
      completedAt: recordedAt,
    },
    ...overrides,
  };
}

function followupHistoryRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: followupId,
    roundNumber: 7,
    recordedAt,
    patientProgram: {
      status: PatientProgramStatus.COMPLETED,
      startedAt,
      completedAt: recordedAt,
    },
    ...overrides,
  };
}

function createDatabase() {
  const database = {
    person: { findFirst: vi.fn().mockResolvedValue(ownRelationshipRecord()) },
    patientHospitalRelationship: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue({ endedAt: null, hospital: { contact: { phoneNumber: "02-000-0000" } } }),
    },
    screeningAssessment: {
      findMany: vi.fn().mockResolvedValue([{ submittedAt: recordedAt, result: { pamTotal: 20 } }]),
    },
    patientBaseline: {
      findUnique: vi.fn().mockResolvedValue({
        recordedOn: new Date("2026-01-02T00:00:00.000Z"),
        weight: 72,
        heightCm: 165,
        waistCircumference: 88,
        bloodPressureSystolic: 120,
        bloodPressureDiastolic: 80,
        bloodSugarDtx: 106,
        hba1c: 5.6,
        recommendations: "คำแนะนำที่ยังไม่เปิดเผย",
        confidenceScore: 9,
        recordedByUserId: "internal-user-id",
      }),
    },
    patientProgram: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: programId,
          status: PatientProgramStatus.COMPLETED,
          startedAt,
          completedAt: recordedAt,
        },
      ]),
      findFirst: vi.fn().mockResolvedValue({
        id: programId,
        status: PatientProgramStatus.COMPLETED,
        startedAt,
        completedAt: recordedAt,
        serviceOneRoutines: [{ recordedAt }],
        serviceOneFloatingCharts: [],
        serviceOneDreamCards: [{ recordedAt }],
        serviceOneConfidences: [{ recordedAt, score: 10, improvementPlan: "gated" }],
        serviceOneHealthChoices: [{ recordedAt }],
        serviceOneMicroHabits: [],
        serviceOneMyChanges: [],
        serviceOnePlanReviews: [],
        finalAssessment: {
          recordedAt,
          weight: 68,
          waistCircumference: 84,
          systolicBloodPressure: 118,
          diastolicBloodPressure: 78,
          bloodSugar: 101,
          recordedByUserId: "internal-user-id",
        },
      }),
    },
    patientGoalPlan: {
      findMany: vi.fn().mockResolvedValue([goalPlanHistoryRecord()]),
      findFirst: vi.fn().mockResolvedValue({
        ...goalPlanHistoryRecord({
          primaryGoalNote: "บันทึกเป้าหมาย",
          weeklyNote: "บันทึกรายสัปดาห์",
          sourceScreeningAssessmentId: "screening-id-must-not-be-selected",
          items: [
            {
              activityCode: "exercise_walk",
              targetDays: 3,
              targetValue: 15,
              targetUnit: "minutes",
            },
          ],
        }),
      }),
    },
    patientFollowup: {
      findMany: vi.fn().mockResolvedValue([followupHistoryRecord()]),
      findFirst: vi.fn().mockResolvedValue({
        ...followupHistoryRecord({
          weight: 70,
          waistCircumference: 87,
          systolicBloodPressure: 121,
          diastolicBloodPressure: 81,
          bloodSugar: 109,
          confidenceScore: 10,
          reflectionNote: "gated reflection",
          confidencePlan: "gated plan",
          generalNote: "not in the patient view",
          sourceGoalPlan: {
            templateKey: "demi-goals",
            templateVersion: "legacy-prototype-v1",
          },
          activityProgress: [
            {
              goalActivityCode: "exercise_walk",
              status: FollowupActivityProgressStatus.DONE,
              note: "not in the patient view",
            },
          ],
        }),
      }),
    },
    patientAppointment: {
      findMany: vi.fn().mockResolvedValue([appointmentRecord()]),
      findFirst: vi.fn().mockResolvedValue(appointmentRecord()),
    },
    hospitalServiceArea: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
  } as unknown as PatientSelfCareQueryDatabase;

  return database;
}

describe("Patient SELF care read projections", () => {
  it("reads the latest exact-relationship plan and resolves item titles through the existing detail projection", async () => {
    const database = createDatabase();
    const result = await getOwnLatestPatientGoalPlan(actor(), relationshipId, { database });
    expect(database.patientGoalPlan.findFirst).toHaveBeenNthCalledWith(1, {
      where: { patientHospitalRelationshipId: relationshipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true },
    });
    expect(result?.goalPlanId).toBe(goalPlanId);
    expect(result?.items[0]?.activityLabel).toBeTruthy();
    vi.mocked(database.patientGoalPlan.findFirst).mockResolvedValue(null);
    expect(await getOwnLatestPatientGoalPlan(actor(), relationshipId, { database })).toBeNull();
  });

  it("does not read a latest plan for a foreign relationship", async () => {
    const database = createDatabase();
    await expect(getOwnLatestPatientGoalPlan(actor(), foreignRelationshipId, { database })).rejects.toBeInstanceOf(NotFoundError);
    expect(database.patientGoalPlan.findFirst).not.toHaveBeenCalled();
  });
  it("reads only factual Screening and Baseline fields from the exact relationship", async () => {
    const database = createDatabase();

    const result = await getOwnPatientCareJourney(actor([Role.OSM, Role.PATIENT]), relationshipId, {
      database,
    });

    expect(result.relationship).toEqual({
      relationshipId,
      hospitalCode: "H-001",
      hospitalName: "โรงพยาบาล ก",
      hospitalNumber: "HN-001",
      hospitalStatus: HospitalStatus.SUSPENDED,
    });
    expect(database.screeningAssessment.findMany).toHaveBeenCalledWith({
      where: { patientHospitalRelationshipId: relationshipId },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      skip: 0,
      take: 51,
      select: patientSelfCareQueryInternals.screeningPatientSelect,
    });
    expect(database.patientBaseline.findUnique).toHaveBeenCalledWith({
      where: { patientHospitalRelationshipId: relationshipId },
      select: patientSelfCareQueryInternals.baselinePatientSelect,
    });
    expect(result.screenings).toEqual([{ submittedAt: recordedAt, status: "RECORDED" }]);
    expect(result.historyPages).toEqual({
      screenings: { page: 1, hasMore: false },
      programs: { page: 1, hasMore: false },
      goalPlans: { page: 1, hasMore: false },
      followups: { page: 1, hasMore: false },
    });
    expect(result.baseline).toEqual({
      recordedOn: new Date("2026-01-02T00:00:00.000Z"),
      measurements: {
        weight: 72,
        heightCm: 165,
        waistCircumference: 88,
        systolicBloodPressure: 120,
        diastolicBloodPressure: 80,
        bloodSugarDtx: 106,
        hba1c: 5.6,
      },
    });

    const projection = JSON.stringify({ screenings: result.screenings, baseline: result.baseline });
    for (const withheld of ["pamTotal", "promsTotal", "level", "zone", "responses", "recommendations", "confidenceScore", "recordedByUserId"]) {
      expect(projection).not.toContain(withheld);
    }
    expect(projection).not.toContain("BMI");
    expect(projection).not.toContain("diagnosis");
  });

  it("does not query any care record when the located relationship is foreign", async () => {
    const database = createDatabase();

    await expect(
      getOwnPatientCareJourney(actor(), foreignRelationshipId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(database.screeningAssessment.findMany).not.toHaveBeenCalled();
    expect(database.patientBaseline.findUnique).not.toHaveBeenCalled();
    expect(database.patientProgram.findMany).not.toHaveBeenCalled();
    expect(database.patientGoalPlan.findMany).not.toHaveBeenCalled();
    expect(database.patientFollowup.findMany).not.toHaveBeenCalled();
  });

  it("bounds care history queries and can continue Follow-up history after round six", async () => {
    const database = createDatabase();
    database.patientFollowup.findMany = vi.fn().mockResolvedValue(
      Array.from({ length: 51 }, (_, index) =>
        followupHistoryRecord({ roundNumber: index + 1 }),
      ),
    );

    const firstPage = await getOwnPatientCareJourney(
      actor(),
      relationshipId,
      { database },
      { followupPage: "1" },
    );

    expect(database.patientProgram.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 51 }),
    );
    expect(database.patientGoalPlan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 51 }),
    );
    expect(database.patientFollowup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 51 }),
    );
    expect(firstPage.followups).toHaveLength(50);
    expect(firstPage.followups.at(-1)?.roundNumber).toBe(50);
    expect(firstPage.historyPages.followups).toEqual({ page: 1, hasMore: true });

    database.patientFollowup.findMany = vi
      .fn()
      .mockResolvedValue([followupHistoryRecord({ roundNumber: 51 })]);
    const secondPage = await getOwnPatientCareJourney(
      actor(),
      relationshipId,
      { database },
      { followupPage: "2" },
    );

    expect(database.patientFollowup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 50, take: 51 }),
    );
    expect(secondPage.followups).toMatchObject([{ roundNumber: 51 }]);
    expect(secondPage.historyPages.followups).toEqual({ page: 2, hasMore: false });
  });

  it("rejects malformed history page requests before querying care records", async () => {
    const database = createDatabase();

    await expect(
      getOwnPatientCareJourney(actor(), relationshipId, { database }, { followupPage: "0" }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(database.screeningAssessment.findMany).not.toHaveBeenCalled();
    expect(database.patientFollowup.findMany).not.toHaveBeenCalled();
  });

  it("returns Program lifecycle, factual Service 1 dates, Goal/Follow-up history, and raw Final facts", async () => {
    const database = createDatabase();

    const result = await getOwnPatientProgramDetail(actor(), relationshipId, programId, { database });

    expect(database.patientProgram.findFirst).toHaveBeenCalledWith({
      where: { id: programId, patientHospitalRelationshipId: relationshipId },
      select: patientSelfCareQueryInternals.programDetailSelect,
    });
    expect(database.patientGoalPlan.findMany).toHaveBeenCalledWith({
      where: { patientProgramId: programId, patientHospitalRelationshipId: relationshipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: 0,
      take: 51,
      select: patientSelfCareQueryInternals.goalPlanHistorySelect,
    });
    expect(database.patientFollowup.findMany).toHaveBeenCalledWith({
      where: { patientProgramId: programId, patientHospitalRelationshipId: relationshipId },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      skip: 0,
      take: 51,
      select: patientSelfCareQueryInternals.followupHistorySelect,
    });
    expect(result.status).toBe(PatientProgramStatus.COMPLETED);
    expect(result.serviceOne).toEqual([
      { label: "Routine", recordedAt },
      { label: "Floating Chart", recordedAt: null },
      { label: "Dream Card", recordedAt },
      { label: "Confidence", recordedAt },
      { label: "ทางเลือกสุขภาพ", recordedAt },
      { label: "เป้าหมายพฤติกรรมเล็กๆ", recordedAt: null },
      { label: "การเปลี่ยนแปลงของฉัน", recordedAt: null },
      { label: "ทบทวนแผนสุขภาพ", recordedAt: null },
    ]);
    expect(result.goalPlans[0]).toMatchObject({
      goalPlanId,
      roundNumber: 7,
      primaryGoalLabel: "น้ำหนักลด",
    });
    expect(result.followups[0]).toMatchObject({ followupId, roundNumber: 7 });
    expect(result.finalAssessment).toEqual({
      recordedAt,
      measurements: {
        weight: 68,
        waistCircumference: 84,
        systolicBloodPressure: 118,
        diastolicBloodPressure: 78,
      },
    });
    expect(result.historyPages).toEqual({
      goalPlans: { page: 1, hasMore: false },
      followups: { page: 1, hasMore: false },
    });
    expect(JSON.stringify(patientSelfCareQueryInternals.programDetailSelect)).not.toContain(
      "bloodSugar",
    );

    const projection = JSON.stringify(result);
    for (const withheld of ["canManage", "canOpen", "score", "confidenceScore", "improvementPlan", "evidence", "pamTotal", "zone", "responses"]) {
      expect(projection).not.toContain(withheld);
    }
  });

  it("reads Goal Plan notes and activity targets without joining Screening context", async () => {
    const database = createDatabase();

    const result = await getOwnPatientGoalPlanDetail(actor(), relationshipId, goalPlanId, { database });

    expect(database.patientGoalPlan.findFirst).toHaveBeenCalledWith({
      where: { id: goalPlanId, patientHospitalRelationshipId: relationshipId },
      select: patientSelfCareQueryInternals.goalPlanDetailSelect,
    });
    expect(result).toMatchObject({
      goalPlanId,
      roundNumber: 7,
      primaryGoalLabel: "น้ำหนักลด",
      primaryGoalNote: "บันทึกเป้าหมาย",
      weeklyNote: "บันทึกรายสัปดาห์",
      items: [
        {
          activityLabel: "เดินออกกำลังกาย",
          targetDays: 3,
          targetValue: 15,
          targetUnit: "minutes",
        },
      ],
    });
    expect(JSON.stringify(patientSelfCareQueryInternals.goalPlanDetailSelect)).not.toContain(
      "sourceScreening",
    );
    expect(JSON.stringify(result)).not.toContain("sourceScreening");
  });

  it("reads round 7 Follow-up facts and safe progress while withholding gated fields", async () => {
    const database = createDatabase();

    const result = await getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database });

    expect(database.patientFollowup.findFirst).toHaveBeenCalledWith({
      where: { id: followupId, patientHospitalRelationshipId: relationshipId },
      select: patientSelfCareQueryInternals.followupDetailSelect,
    });
    expect(result).toMatchObject({
      followupId,
      roundNumber: 7,
      measurements: {
        weight: 70,
        waistCircumference: 87,
        systolicBloodPressure: 121,
        diastolicBloodPressure: 81,
      },
      activityProgress: [
        { activityLabel: "เดินออกกำลังกาย", status: FollowupActivityProgressStatus.DONE },
      ],
    });
    const projection = JSON.stringify(result);
    for (const withheld of ["confidenceScore", "reflectionNote", "confidencePlan", "generalNote", "note"]) {
      expect(projection).not.toContain(withheld);
    }
    expect(JSON.stringify(patientSelfCareQueryInternals.followupDetailSelect)).not.toContain(
      "bloodSugar",
    );
  });

  it("scores the Follow-up detail with the shared BR-04 function and never against a plan outside the relationship", async () => {
    const database = createDatabase();
    const progress = [{ goalActivityCode: "exercise_walk", status: FollowupActivityProgressStatus.DONE, achievedDays: 3 }];
    const items = [{ activityCode: "exercise_walk", targetDays: 4 }];
    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(followupHistoryRecord({
      serviceDate: new Date("2026-08-04T00:00:00.000Z"), planAdjusted: true, hasObstacle: false,
      sourceGoalPlan: { templateKey: "demi-goals", templateVersion: "legacy-prototype-v1", patientHospitalRelationshipId: relationshipId, items },
      activityProgress: progress,
    }));
    const scored = await getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database });
    expect(scored.achievement).toEqual(computeFollowupAchievement(progress, items));
    expect(scored).toMatchObject({ planAdjusted: true, hasObstacle: false, serviceDate: new Date("2026-08-04T00:00:00.000Z") });
    expect(scored.activityProgress).toEqual([{ activityLabel: "เดินออกกำลังกาย", status: "DONE", achievedDays: 3, targetDays: 4 }]);

    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(followupHistoryRecord({
      sourceGoalPlan: { templateKey: "demi-goals", templateVersion: "legacy-prototype-v1", patientHospitalRelationshipId: foreignRelationshipId, items },
      activityProgress: progress,
    }));
    const foreignPlan = await getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database });
    expect(foreignPlan.achievement).toBeNull();
    expect(foreignPlan.activityProgress[0]?.targetDays).toBeNull();
  });

  it("lists the latest Program's and relationship-only Follow-ups, bounded and scored like staff", async () => {
    const database = createDatabase();
    const items = [{ activityCode: "exercise_walk", targetDays: 5 }];
    const scorable = [{ goalActivityCode: "exercise_walk", status: FollowupActivityProgressStatus.PARTIAL, achievedDays: 4 }];
    database.patientProgram.findFirst = vi.fn().mockResolvedValue({ id: programId });
    database.patientFollowup.findMany = vi.fn().mockResolvedValue([
      { id: "f-4", roundNumber: 2, patientProgramId: programId, serviceDate: recordedAt, recordedAt, planAdjusted: false, hasObstacle: true,
        sourceGoalPlan: { patientHospitalRelationshipId: relationshipId, items }, activityProgress: scorable },
      { id: "f-3", roundNumber: 1, patientProgramId: programId, serviceDate: null, recordedAt, planAdjusted: null, hasObstacle: null,
        sourceGoalPlan: { patientHospitalRelationshipId: relationshipId, items },
        activityProgress: [{ goalActivityCode: "exercise_walk", status: FollowupActivityProgressStatus.DONE, achievedDays: null }] },
      { id: "f-0", roundNumber: 1, patientProgramId: null, serviceDate: recordedAt, recordedAt, planAdjusted: null, hasObstacle: null,
        sourceGoalPlan: null, activityProgress: [] },
    ]);

    const result = await listOwnFollowupSummaries(actor(), relationshipId, { database });

    expect(database.patientProgram.findFirst).toHaveBeenCalledWith({
      where: { patientHospitalRelationshipId: relationshipId },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    expect(database.patientFollowup.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { patientHospitalRelationshipId: relationshipId, OR: [{ patientProgramId: null }, { patientProgramId: programId }] },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      take: PATIENT_SELF_FOLLOWUP_SUMMARY_LIMIT,
    }));
    expect(PATIENT_SELF_FOLLOWUP_SUMMARY_LIMIT).toBe(24);
    expect(result.map(({ followupId: id, roundNumber }) => [id, roundNumber])).toEqual([["f-4", 4], ["f-3", 3], ["f-0", null]]);
    expect(result[0]?.achievement).toEqual(computeFollowupAchievement(scorable, items));
    expect(result[0]).toMatchObject({ planAdjusted: false, hasObstacle: true });
    expect(result[1]?.achievement).toBeNull();
    expect(result[2]?.achievement).toBeNull();
  });

  it("lists only relationship-only Follow-ups before a Program and denies another patient's relationship", async () => {
    const database = createDatabase();
    database.patientProgram.findFirst = vi.fn().mockResolvedValue(null);
    database.patientFollowup.findMany = vi.fn().mockResolvedValue([]);
    await expect(listOwnFollowupSummaries(actor(), relationshipId, { database })).resolves.toEqual([]);
    expect(database.patientFollowup.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { patientHospitalRelationshipId: relationshipId, OR: [{ patientProgramId: null }] },
    }));

    const denied = createDatabase();
    await expect(listOwnFollowupSummaries(actor(), foreignRelationshipId, { database: denied })).rejects.toBeInstanceOf(NotFoundError);
    await expect(listOwnFollowupSummaries(actor([Role.OSM]), relationshipId, { database: denied })).rejects.toThrow();
    expect(denied.patientFollowup.findMany).not.toHaveBeenCalled();
  });

  it("fails safely when Follow-up activity labels cannot be resolved", async () => {
    const database = createDatabase();

    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(
      followupHistoryRecord({
        sourceGoalPlan: null,
        activityProgress: [],
      }),
    );
    const unlinked = await getOwnPatientFollowupDetail(actor(), relationshipId, followupId, {
      database,
    });
    expect(unlinked.activityProgress).toEqual([]);

    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(
      followupHistoryRecord({
        sourceGoalPlan: { templateKey: "demi-goals", templateVersion: "missing-version" },
        activityProgress: [],
      }),
    );
    await expect(
      getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database }),
    ).rejects.toBeInstanceOf(InfrastructureError);

    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(
      followupHistoryRecord({
        sourceGoalPlan: {
          templateKey: "demi-goals",
          templateVersion: "legacy-prototype-v1",
        },
        activityProgress: [
          {
            goalActivityCode: "missing_activity",
            status: FollowupActivityProgressStatus.DONE,
          },
        ],
      }),
    );
    await expect(
      getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database }),
    ).rejects.toBeInstanceOf(InfrastructureError);
  });

  it("reads only approved appointment fields and scopes detail by both IDs", async () => {
    const database = createDatabase();

    const history = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });

    expect(database.patientAppointment.findMany).toHaveBeenCalledWith({
      where: { patientHospitalRelationshipId: relationshipId },
      orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
      skip: 0,
      take: 51,
      select: patientSelfCareQueryInternals.appointmentPatientSelect(relationshipId),
    });
    expect(history.appointments).toMatchObject([
      {
        appointmentId,
        type: AppointmentType.EDUCATION,
        scheduledAt: recordedAt,
        durationMinutes: 30,
        locationType: AppointmentLocationType.CLINIC,
        locationDetail: "อาคารผู้ป่วยนอก",
        status: AppointmentStatus.SCHEDULED,
        updatedAt: recordedAt,
        responsibleDisplayName: "Care Clinician",
        responsibleProfession: Profession.DOCTOR,
        osmAtCreationDisplayName: "Assigned OSM",
        acknowledgement: {
          source: AppointmentInteractionSource.OSM_PROXY,
          acknowledgedAt: recordedAt,
        },
        cancellationRequests: [{
          source: AppointmentInteractionSource.OSM_PROXY,
          status: AppointmentCancellationRequestStatus.PENDING,
          submittedAt: recordedAt,
        }],
      },
    ]);
    expect(history.historyPage).toEqual({ page: 1, hasMore: false });
    expect(JSON.stringify(history)).not.toMatch(/responsibleUser|createdBy|internal note|canManage/);

    const detail = await getOwnPatientAppointmentDetail(actor(), relationshipId, appointmentId, {
      database,
    });

    expect(database.patientAppointment.findFirst).toHaveBeenCalledWith({
      where: { id: appointmentId, patientHospitalRelationshipId: relationshipId },
      select: patientSelfCareQueryInternals.appointmentPatientSelect(relationshipId),
    });
    expect(detail).toMatchObject({
      updatedAt: recordedAt,
      responsibleDisplayName: "Care Clinician",
      responsibleProfession: Profession.DOCTOR,
      osmAtCreationDisplayName: "Assigned OSM",
      acknowledgement: {
        source: AppointmentInteractionSource.OSM_PROXY,
        acknowledgedAt: recordedAt,
      },
      cancellationRequests: [{
        source: AppointmentInteractionSource.OSM_PROXY,
        status: AppointmentCancellationRequestStatus.PENDING,
        submittedAt: recordedAt,
      }],
    });
    expect(JSON.stringify(detail)).not.toMatch(/responsibleUser|createdBy|internal note/);
    expect(detail.parentHospitalName).toBeNull();
    expect(database.hospitalServiceArea.findFirst).toHaveBeenCalledWith({
      where: { endedAt: null, child: { is: { patientRelationships: { some: { id: relationshipId } } } } },
      select: { parent: { select: { name: true } } },
    });
    // E4: the Patient's own view gets the Hospital phone; the Patient phone is never read for it.
    expect(detail.contactPhones).toEqual({ assignedOsmPhone: null, hospitalPhone: "02-000-0000", patientPhone: null });
    expect(database.patientHospitalRelationship.findUnique).toHaveBeenCalledTimes(1);
  });

  it("names the current network Parent of a child-facility relationship on the detail", async () => {
    const database = createDatabase();
    database.hospitalServiceArea.findFirst = vi.fn().mockResolvedValue({ parent: { name: "โรงพยาบาลแม่ข่าย" } });

    const detail = await getOwnPatientAppointmentDetail(actor(), relationshipId, appointmentId, { database });

    expect(detail.parentHospitalName).toBe("โรงพยาบาลแม่ข่าย");
  });

  it("bounds appointment history and reads older pages on request", async () => {
    const database = createDatabase();
    database.patientAppointment.findMany = vi.fn().mockResolvedValue(
      Array.from({ length: 51 }, (_, index) => appointmentRecord({
        scheduledAt: new Date(recordedAt.getTime() - index),
        locationDetail: null,
      })),
    );

    const firstPage = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });
    expect(firstPage.appointments).toHaveLength(50);
    expect(firstPage.historyPage).toEqual({ page: 1, hasMore: true });

    database.patientAppointment.findMany = vi.fn().mockResolvedValue([
      appointmentRecord({ locationDetail: null }),
    ]);
    const secondPage = await getOwnPatientAppointmentHistory(
      actor(),
      relationshipId,
      { database },
      "2",
    );

    expect(database.patientAppointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 50, take: 51 }),
    );
    expect(secondPage.appointments).toHaveLength(1);
    expect(secondPage.historyPage).toEqual({ page: 2, hasMore: false });
  });

  it.each([
    ["COORDINATOR", Profession.COORDINATOR],
    ["OTHER", Profession.OTHER],
    ["null profession", null],
  ] as const)("keeps historical %s responsibility readable in the Patient projection", async (_label, profession) => {
    const database = createDatabase();
    database.patientAppointment.findMany = vi.fn().mockResolvedValue([
      appointmentRecord({
        responsibleUser: {
          person: { givenName: "History", familyName: "Coordinator" },
          memberships: [{ profession }],
        },
      }),
    ]);

    const history = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });

    expect(history.appointments[0]).toMatchObject({
      responsibleDisplayName: "History Coordinator",
      responsibleProfession: profession,
    });
    expect(JSON.stringify(history)).not.toMatch(
      /responsibleUserId|membershipType|createdByUser|note|phone|email|assignmentId|actorUserId|resolverUserId/,
    );
  });

  it("shows an unassigned responsible person as not specified", async () => {
    const database = createDatabase();
    database.patientAppointment.findMany = vi.fn().mockResolvedValue([
      appointmentRecord({ responsibleUser: null }),
    ]);

    const history = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });

    expect(history.appointments[0]).toMatchObject({
      responsibleDisplayName: null,
      responsibleProfession: null,
    });
  });

  it("returns the same not-found result for foreign Program, Goal Plan, Follow-up, and Appointment IDs", async () => {
    const database = createDatabase();
    database.patientProgram.findFirst = vi.fn().mockResolvedValue(null);
    database.patientGoalPlan.findFirst = vi.fn().mockResolvedValue(null);
    database.patientFollowup.findFirst = vi.fn().mockResolvedValue(null);
    database.patientAppointment.findFirst = vi.fn().mockResolvedValue(null);

    await expect(
      getOwnPatientProgramDetail(actor(), relationshipId, programId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getOwnPatientGoalPlanDetail(actor(), relationshipId, goalPlanId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getOwnPatientFollowupDetail(actor(), relationshipId, followupId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getOwnPatientAppointmentDetail(actor(), relationshipId, appointmentId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(database.patientProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: programId, patientHospitalRelationshipId: relationshipId },
      }),
    );
    expect(database.patientAppointment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: appointmentId, patientHospitalRelationshipId: relationshipId },
      }),
    );
  });

  it("returns the Patient's own round history read-only without recorder identities", async () => {
    const database = createDatabase();
    const recorder = { person: { givenName: "ชื่อเจ้าหน้าที่", familyName: "ต้องไม่รั่ว" } };
    database.patientProgram.findFirst = vi.fn().mockResolvedValue({
      id: programId,
      patientHospitalRelationshipId: relationshipId,
      status: PatientProgramStatus.ACTIVE,
      initialBaseline: { heightCm: 165 },
      roundVitals: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          roundNumber: 1,
          serviceDate: new Date("2026-08-05T00:00:00.000Z"),
          weight: 72,
          heightCm: 165,
          waistCircumference: 88,
          systolicBloodPressure: 126,
          diastolicBloodPressure: 80,
          bloodSugar: 100,
          recordedByUser: recorder,
        },
      ],
      roundActivities: [],
      roundCompletions: [],
      roundStepSkips: [],
      // ADR-0022: round 1 is opened with its guideline plan.
      rounds: [
        {
          roundNumber: 1,
          planItems: roundGuideline(1).map((definition, index) => ({
            id: `plan-1-${definition.code}`,
            stepCode: definition.code,
            customTitle: null,
            position: index + 1,
            removedAt: null,
            doneAt: null,
            doneByUser: null,
          })),
        },
      ],
      patientHospitalRelationship: {
      findFirst: vi.fn().mockResolvedValue(null), hospitalProfile: null },
      screeningAssessments: [],
      serviceOneRoutines: [{ roundNumber: 1, recordedAt, recordedByUser: recorder, routineDate: null, entries: [], serviceOneArtifactAssociation: null }],
      serviceOneFloatingCharts: [],
      serviceOneDreamCards: [],
      serviceOneConfidences: [],
      serviceOneHealthChoices: [],
      serviceOneMicroHabits: [],
      serviceOneMyChanges: [],
      serviceOnePlanReviews: [],
      goalPlans: [],
      followups: [],
      finalAssessment: { serviceDate: null, recordedAt, recordedBy: recorder },
    });

    const result = await getOwnPatientProgramRounds(actor(), relationshipId, programId, { database });

    expect(database.patientProgram.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: programId, patientHospitalRelationshipId: relationshipId } }),
    );
    expect(result.rounds).toHaveLength(6);
    // Vitals (7 items) and the routine (1); G-D6: round 1 no longer lists the derived health path.
    expect(result.overview.rounds[0]).toMatchObject({ state: "IN_PROGRESS", resolvedItems: 8, totalItems: 15 });
    expect(result.rounds[0]?.vitals).toMatchObject({ weight: 72, bmi: 26.4, recordedByDisplayName: null });
    expect(result.rounds[0]?.canManage).toBe(false);
    expect(result.overview.after.state).toBe("RECORDED");
    expect(JSON.stringify(result)).not.toContain("ต้องไม่รั่ว");
    expect(JSON.stringify(result)).not.toContain("ชื่อเจ้าหน้าที่");
  });

  it("denies round history for non-Patient actors and for a Program outside the own relationship", async () => {
    const database = createDatabase();
    database.patientProgram.findFirst = vi.fn().mockResolvedValue(null);

    await expect(
      getOwnPatientProgramRounds(actor([Role.OSM]), relationshipId, programId, { database }),
    ).rejects.toThrow();
    await expect(
      getOwnPatientProgramRounds(actor(), relationshipId, programId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getOwnPatientProgramRounds(actor(), "not-a-uuid", programId, { database }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("keeps the Patient DTOs allowlisted and structurally free of operator/clinical fields", () => {
    const selectors = JSON.stringify(patientSelfCareQueryInternals);

    for (const withheld of [
      "pamTotal",
      "promsTotal",
      "level",
      "zone",
      "responses",
      "scoringVersion",
      "recommendations",
      "confidenceScore",
      "confidencePlan",
      "reflectionNote",
      "generalNote",
      "responsibleUserId",
      "createdByUser",
      "recordedByUser",
      "serviceOneArtifact",
      "patientEvidenceArtifact",
      "sourceScreeningAssessmentId",
    ]) {
      expect(selectors).not.toContain(withheld);
    }

    const appointmentSelector = JSON.stringify(
      patientSelfCareQueryInternals.appointmentPatientSelect(relationshipId),
    );
    // ADR-0027 (AP-5): this projection already names staff and อสม., so it names the appointer too, by name
    // and role only.
    const appointmentSelect = patientSelfCareQueryInternals.appointmentPatientSelect(relationshipId);
    expect(appointmentSelect.createdByUser.select.person).toEqual({ select: { givenName: true, familyName: true } });
    expect(appointmentSelect.createdByUser.select.memberships.select).toEqual({ profession: true });
    expect(appointmentSelect.createdByUser.select.osmHospitalRelationships.select).toEqual({ id: true });
    expect(Object.keys(appointmentSelect.createdByUser.select).sort()).toEqual(["memberships", "osmHospitalRelationships", "person"]);
    expect(appointmentSelect.assignedOsmUser).toEqual({ select: { person: { select: { givenName: true, familyName: true } } } });
    for (const withheld of [
      "responsibleUserId",
      "createdByUserId",
      "recordedByUser",
      "submittedByUser",
      "resolvedByUser",
      "submissionNonce",
      "internal note",
      "phone",
      "email",
      "assignmentId",
      "recordedByUserId",
      "submittedByUserId",
      "resolvedByUserId",
      "membershipType",
      "hospitalId",
      "userId",
    ]) {
      expect(appointmentSelector).not.toContain(withheld);
    }
  });
});

describe("AF-4 Patient appointment hub", () => {
  const now = new Date("2026-10-23T00:00:00.000Z");
  const otherRelationshipId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const endedRelationshipId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

  function hubDatabase() {
    const database = createDatabase();
    const relationship = (id: string, name: string, endedAt: Date | null) => ({
      id, hospitalNumber: null, endedAt, hospital: { hospitalCode: name, name, status: HospitalStatus.ACTIVE },
    });
    database.person.findFirst = vi.fn().mockResolvedValue({
      patientProfile: {
        hospitalRelationships: [
          relationship(relationshipId, "โรงพยาบาล ก", null),
          relationship(otherRelationshipId, "รพ.สต. ข", null),
          relationship(endedRelationshipId, "โรงพยาบาล ค", new Date("2026-01-01T00:00:00.000Z")),
        ],
      },
    });
    database.patientAppointment.findMany = vi.fn().mockResolvedValue([
      appointmentRecord({
        patientHospitalRelationshipId: otherRelationshipId,
        patientHospitalRelationship: {
      findFirst: vi.fn().mockResolvedValue(null), hospitalId: "hospital-b" },
        responsibleUser: {
          person: { givenName: "Care", familyName: "Nurse" },
          memberships: [
            { hospitalId: "hospital-a", profession: Profession.DOCTOR },
            { hospitalId: "hospital-b", profession: Profession.NURSE },
          ],
        },
      }),
    ]);
    database.patientAppointment.findFirst = vi.fn().mockResolvedValue(null);
    return database;
  }

  it("merges every non-ended own relationship into one upcoming list and lists ended ones separately", async () => {
    const database = hubDatabase();

    const hub = await listOwnPatientAppointmentHub(actor(), {}, { database, now });

    expect(hub.tab).toBe("upcoming");
    expect(hub.relationships.map((item) => item.relationshipId)).toEqual([relationshipId, otherRelationshipId]);
    expect(hub.endedRelationships.map((item) => item.relationshipId)).toEqual([endedRelationshipId]);
    expect(database.patientAppointment.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        AND: [
          { patientHospitalRelationshipId: { in: [relationshipId, otherRelationshipId] } },
          { status: "SCHEDULED", scheduledAt: { gte: now } },
        ],
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      take: 51,
    }));
    expect(hub.appointments).toEqual([expect.objectContaining({
      appointmentId,
      relationshipId: otherRelationshipId,
      hospitalName: "รพ.สต. ข",
      responsibleProfession: Profession.NURSE,
    })]);
    expect(JSON.stringify(hub)).not.toMatch(/hospital-b|hospitalId|responsibleUser/);
  });

  it("orders history newest first, filters only by an own non-ended Hospital and ignores other values", async () => {
    const database = hubDatabase();

    const filtered = await listOwnPatientAppointmentHub(
      actor(),
      { tab: "history", hospital: otherRelationshipId.toUpperCase() },
      { database, now },
    );
    expect(filtered.selectedRelationshipId).toBe(otherRelationshipId);
    expect(database.patientAppointment.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: {
        AND: [
          { patientHospitalRelationshipId: { in: [otherRelationshipId] } },
          { OR: [{ status: { not: "SCHEDULED" } }, { scheduledAt: { lt: now } }] },
        ],
      },
      orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
    }));

    for (const hospital of [endedRelationshipId, foreignRelationshipId, "not-a-uuid"]) {
      const hub = await listOwnPatientAppointmentHub(actor(), { tab: "bogus", hospital }, { database, now });
      expect(hub.tab).toBe("upcoming");
      expect(hub.selectedRelationshipId).toBeNull();
      expect(database.patientAppointment.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([{ patientHospitalRelationshipId: { in: [relationshipId, otherRelationshipId] } }]),
        }),
      }));
    }
  });

  it("continues after an in-scope cursor and restarts from the first page for an unknown one", async () => {
    const database = hubDatabase();
    const anchorAt = new Date("2026-11-01T00:00:00.000Z");
    database.patientAppointment.findFirst = vi.fn()
      .mockResolvedValueOnce({ id: appointmentId, scheduledAt: anchorAt })
      .mockResolvedValueOnce(null);
    database.patientAppointment.findMany = vi.fn().mockResolvedValue(
      Array.from({ length: 51 }, (_, index) => appointmentRecord({
        id: String(index).padStart(8, "0") + "-0000-4000-8000-000000000000",
        patientHospitalRelationshipId: relationshipId,
        patientHospitalRelationship: {
      findFirst: vi.fn().mockResolvedValue(null), hospitalId: "hospital-a" },
      })),
    );

    const next = await listOwnPatientAppointmentHub(actor(), { cursor: appointmentId }, { database, now });
    expect(database.patientAppointment.findFirst).toHaveBeenCalledWith({
      where: { AND: [expect.anything(), { id: appointmentId }] },
      select: { id: true, scheduledAt: true },
    });
    expect(database.patientAppointment.findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { AND: [expect.anything(), { OR: [
        { scheduledAt: { gt: anchorAt } },
        { scheduledAt: anchorAt, id: { gt: appointmentId } },
      ] }] },
    }));
    expect(next.appointments).toHaveLength(50);
    expect(next.nextCursor).toBe(next.appointments[49]?.appointmentId);

    await listOwnPatientAppointmentHub(actor(), { cursor: foreignRelationshipId }, { database, now });
    const lastWhere = vi.mocked(database.patientAppointment.findMany).mock.lastCall?.[0]?.where;
    expect(lastWhere).toEqual({
      AND: [
        { patientHospitalRelationshipId: { in: [relationshipId, otherRelationshipId] } },
        { status: "SCHEDULED", scheduledAt: { gte: now } },
      ],
    });
  });

  it("denies a caregiver-only actor and reads nothing", async () => {
    const database = hubDatabase();

    await expect(listOwnPatientAppointmentHub(actor([Role.CAREGIVER]), {}, { database, now }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(database.person.findFirst).not.toHaveBeenCalled();
    expect(database.patientAppointment.findMany).not.toHaveBeenCalled();
  });
});

it.each([null, "request"])("SR-C patient projections add only service/source (%s)", async (sourceServiceRequestId) => {
  const database = createDatabase();
  database.patientAppointment.findMany = vi.fn().mockResolvedValue([appointmentRecord({ serviceCode: "EMPOWERMENT", sourceServiceRequestId })]);
  const history = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });
  expect(history.appointments[0]).toMatchObject({ serviceCode: "EMPOWERMENT", source: sourceServiceRequestId ? "PATIENT_REQUEST" : "HOSPITAL" });
  expect(Object.keys(history.appointments[0] ?? {}).sort()).toEqual(["appointmentId", "type", "scheduledAt", "durationMinutes", "locationType", "locationDetail", "status", "updatedAt", "responsibleDisplayName", "responsibleProfession", "osmAtCreationDisplayName", "assignedOsmDisplayName", "appointer", "acknowledgement", "cancellationRequests", "pendingReschedule", "serviceCode", "source"].sort());
});

describe("PATIENT-APPT-DISTILL pending reschedule projection", () => {
  it("reads a pending reschedule as one bounded PENDING row inside the appointment select", () => {
    expect(patientSelfCareQueryInternals.appointmentPatientSelect(relationshipId).rescheduleRequests).toEqual({
      where: { status: AppointmentCancellationRequestStatus.PENDING },
      take: 1,
      select: { id: true },
    });
  });

  it.each([
    [[], false],
    [[{ id: "pending-reschedule" }], true],
  ])("projects pendingReschedule from the selected rows (%j)", async (rescheduleRequests, expected) => {
    const database = createDatabase();
    database.patientAppointment.findMany = vi.fn().mockResolvedValue([appointmentRecord({ rescheduleRequests })]);
    const history = await getOwnPatientAppointmentHistory(actor(), relationshipId, { database });
    expect(history.appointments[0]?.pendingReschedule).toBe(expected);
    expect(history.appointments[0]?.cancellationRequests[0]).toEqual({
      source: AppointmentInteractionSource.OSM_PROXY,
      status: AppointmentCancellationRequestStatus.PENDING,
      submittedAt: recordedAt,
      sourceAppointmentUpdatedAt: recordedAt,
    });
    expect(JSON.stringify(history)).not.toContain("pending-reschedule");
  });
});
