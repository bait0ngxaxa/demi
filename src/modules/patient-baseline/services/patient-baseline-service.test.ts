import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
} from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import { patientBaselineCreateRequestSchema } from "@/modules/patient-baseline/schemas/patient-baseline-schemas";
import { ConflictError, ForbiddenError, InfrastructureError, ValidationError } from "@/shared/errors/application-error";

const mockedAudit = vi.hoisted(() => vi.fn());

vi.mock("@/modules/audit/services/audit-service", () => ({
  recordAuditEvent: mockedAudit,
}));

import {
  createPatientBaseline,
  updatePatientBaseline,
  type PatientBaselineDatabase,
} from "./patient-baseline-service";
import { createPatientBaselineInTransaction } from "./patient-baseline-transaction";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const relationshipId = "22222222-2222-4222-8222-222222222222";
const patientBaselineId = "33333333-3333-4333-8333-333333333333";
const hospitalUserId = "44444444-4444-4444-8444-444444444444";
const personId = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-08-17T05:00:00.000Z");

const hospitalActor: ActorContext = {
  userId: hospitalUserId,
  personId,
  roles: [Role.HOSPITAL],
  hospitalMemberships: [
    {
      hospitalId,
      membershipType: MembershipType.MEMBER,
      profession: null,
      status: MembershipStatus.ACTIVE,
      hospitalStatus: HospitalStatus.ACTIVE,
    },
  ],
  osmHospitalRelationships: [],
};

function validInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    recordedOn: "2026-08-17",
    weight: 72.5,
    heightCm: null,
    waistCircumference: null,
    bloodPressureSystolic: 120,
    bloodPressureDiastolic: 80,
    bloodSugarDtx: null,
    hba1c: null,
    adaptationSummary: "สรุปการปรับตัว",
    adaptationObstacles: null,
    adaptationOpportunities: "โอกาส",
    confidenceScore: 7,
    confidenceImprovementPlan: null,
    summary: "สรุปข้อมูลตั้งต้น",
    recommendations: null,
    ...overrides,
  };
}

function actorRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: hospitalUserId,
    personId,
    status: UserStatus.ACTIVE,
    roles: [{ role: Role.HOSPITAL }],
    memberships: [
      {
        hospitalId,
        membershipType: MembershipType.MEMBER,
        profession: null,
        status: MembershipStatus.ACTIVE,
        hospital: { status: HospitalStatus.ACTIVE },
      },
    ],
    osmHospitalRelationships: [],
    ...overrides,
  };
}

function relationshipRecord(): Record<string, unknown> {
  return {
    id: relationshipId,
    hospitalId,
    hospitalNumber: "HN-001",
    hospital: { id: hospitalId, name: "โรงพยาบาล ก", status: HospitalStatus.ACTIVE },
    patientProfile: {
      person: {
        givenName: "สมชาย",
        familyName: "ผู้ป่วย",
        user: { roles: [{ role: Role.PATIENT }] },
      },
    },
    osmAssignments: [],
  };
}

function baselineRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: patientBaselineId,
    patientHospitalRelationshipId: relationshipId,
    recordedByUserId: hospitalUserId,
    recordedOn: new Date("2026-08-17T00:00:00.000Z"),
    createdAt: now,
    ...overrides,
  };
}

function createDatabase(input: {
  existing?: Record<string, unknown> | null;
  baselineUsage?: Record<string, unknown> | null;
  createResult?: Record<string, unknown>;
  createError?: unknown;
  transactionErrors?: unknown[];
  authoritativeActor?: Record<string, unknown>;
} = {}): {
  database: PatientBaselineDatabase;
  transaction: {
    user: { findUnique: ReturnType<typeof vi.fn> };
    patientHospitalRelationship: { findFirst: ReturnType<typeof vi.fn> };
    patientBaseline: {
      findUnique: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
    patientProgram: {
      findFirst: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };
} {
  const transaction = {
    user: {
      findUnique: vi.fn().mockResolvedValue(input.authoritativeActor ?? actorRecord()),
    },
    patientHospitalRelationship: {
      findFirst: vi.fn().mockResolvedValue(relationshipRecord()),
    },
    patientBaseline: {
      findUnique: vi.fn().mockResolvedValue(input.existing ?? null),
      create: input.createError
        ? vi.fn().mockRejectedValue(input.createError)
        : vi.fn().mockResolvedValue(input.createResult ?? baselineRecord()),
    },
    patientProgram: {
      findFirst: vi.fn().mockResolvedValue(input.baselineUsage ?? null),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };

  let transactionAttempt = 0;

  const database = {
    $transaction: vi.fn(async (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>) => {
      const transactionError = input.transactionErrors?.[transactionAttempt];
      transactionAttempt += 1;

      if (transactionError) {
        throw transactionError;
      }

      return operation(transaction as unknown as Prisma.TransactionClient);
    }),
  } as unknown as PatientBaselineDatabase;

  return { database, transaction };
}

describe("Patient Baseline service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedAudit.mockResolvedValue(undefined);
  });

  it("creates a partial relationship-owned Baseline with an authoritative recorder and bounded audit", async () => {
    const { database, transaction } = createDatabase();

    const result = await createPatientBaseline(hospitalActor, validInput(), {
      database,
      now: () => now,
    });

    expect(result).toMatchObject({
      patientBaselineId,
      patientHospitalRelationshipId: relationshipId,
      hospitalId,
      recordedByUserId: hospitalUserId,
      recordedOn: new Date("2026-08-17T00:00:00.000Z"),
      createdAt: now,
    });
    expect(transaction.patientBaseline.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        patientHospitalRelationshipId: relationshipId,
        recordedByUserId: hospitalUserId,
        recordedOn: new Date("2026-08-17T00:00:00.000Z"),
        weight: 72.5,
        waistCircumference: null,
        bloodPressureSystolic: 120,
        bloodSugarDtx: null,
        createdAt: now,
      }),
      select: expect.anything(),
    });
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: hospitalUserId,
        action: "patient_baseline.created",
        resourceType: "PatientBaseline",
        resourceId: patientBaselineId,
        metadata: {
          patientBaselineId,
          patientHospitalRelationshipId: relationshipId,
        },
      }),
      transaction,
    );
    const auditInput = mockedAudit.mock.calls[0]?.[0] as { metadata?: Record<string, unknown> };
    expect(auditInput.metadata).not.toHaveProperty("weight");
    expect(auditInput.metadata).not.toHaveProperty("summary");
    expect(transaction).not.toHaveProperty("screeningAssessment");
    expect(transaction).not.toHaveProperty("patientGoalPlan");
    expect(transaction).not.toHaveProperty("patientAppointment");
    expect(transaction).not.toHaveProperty("patientFollowup");
  });

  it("persists the optional Before CVD risk score and rejects values outside 0-100 or with two decimals (D7)", async () => {
    const { database, transaction } = createDatabase();

    await createPatientBaseline(hospitalActor, validInput({ cvdRiskScore: 12.5 }), { database, now: () => now });

    expect(transaction.patientBaseline.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cvdRiskScore: 12.5 }),
      select: expect.anything(),
    });

    const absent = createDatabase();
    await createPatientBaseline(hospitalActor, validInput(), { database: absent.database, now: () => now });
    expect(absent.transaction.patientBaseline.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ cvdRiskScore: null }),
      select: expect.anything(),
    });

    for (const cvdRiskScore of [100.1, -1, 12.34]) {
      const rejected = createDatabase();
      await expect(
        createPatientBaseline(hospitalActor, validInput({ cvdRiskScore }), { database: rejected.database }),
      ).rejects.toBeInstanceOf(ValidationError);
      expect(rejected.transaction.patientBaseline.create).not.toHaveBeenCalled();
    }
  });

  it("runs the composable Baseline operation on the supplied transaction without nesting", async () => {
    const { database, transaction } = createDatabase();
    const suppliedTransaction = transaction as unknown as Prisma.TransactionClient;

    expect(suppliedTransaction).not.toHaveProperty("$transaction");
    await expect(
      createPatientBaselineInTransaction(
        suppliedTransaction,
        hospitalActor,
        patientBaselineCreateRequestSchema.parse(validInput()),
        now,
      ),
    ).resolves.toMatchObject({ patientBaselineId, recordedByUserId: hospitalUserId });

    expect(database.$transaction).not.toHaveBeenCalled();
    expect(transaction.patientBaseline.create).toHaveBeenCalledOnce();
    expect(mockedAudit).toHaveBeenCalledWith(expect.anything(), suppliedTransaction);
  });

  it("does not accept a browser recorder and derives the actor from the server context", async () => {
    const { database } = createDatabase();

    await expect(
      createPatientBaseline(
        hospitalActor,
        validInput({ recordedByUserId: "66666666-6666-4666-8666-666666666666" }),
        { database },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects a second Baseline without overwriting the existing row", async () => {
    const { database, transaction } = createDatabase({ existing: baselineRecord() });

    await expect(
      createPatientBaseline(hospitalActor, validInput(), { database, transactionRetries: 0 }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(transaction.patientBaseline.create).not.toHaveBeenCalled();
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("retries serialization conflicts without duplicating the Baseline audit", async () => {
    const serializationError = new Prisma.PrismaClientKnownRequestError("serialization failure", {
      code: "P2034",
      clientVersion: "6.19.3",
    });
    const { database, transaction } = createDatabase({ transactionErrors: [serializationError] });

    await createPatientBaseline(hospitalActor, validInput(), { database, now: () => now });

    expect(database.$transaction).toHaveBeenCalledTimes(2);
    expect(transaction.patientBaseline.create).toHaveBeenCalledOnce();
    expect(mockedAudit).toHaveBeenCalledOnce();
  });

  it("maps serialization retry exhaustion to a safe conflict", async () => {
    const serializationError = new Prisma.PrismaClientKnownRequestError("serialization failure", {
      code: "P2034",
      clientVersion: "6.19.3",
    });
    const { database, transaction } = createDatabase({ transactionErrors: [serializationError] });

    await expect(
      createPatientBaseline(hospitalActor, validInput(), { database, transactionRetries: 0 }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "การบันทึกข้อมูลตั้งต้นขัดแย้งกับคำขออื่น กรุณาลองอีกครั้ง",
    });
    expect(transaction.patientBaseline.create).not.toHaveBeenCalled();
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("does not link a newly created Baseline when historical usage already exists", async () => {
    const { database, transaction } = createDatabase({ baselineUsage: { id: "previous-program" } });

    await createPatientBaseline(hospitalActor, validInput(), { database, now: () => now });

    expect(transaction.patientProgram.findFirst).toHaveBeenCalledWith({
      where: {
        patientHospitalRelationshipId: relationshipId,
        initialBaselineId: patientBaselineId,
      },
      select: { id: true },
    });
    expect(transaction.patientProgram.updateMany).not.toHaveBeenCalled();
  });

  it("answers a concurrent duplicate Baseline with a clean conflict and never retries it", async () => {
    const duplicateError = new Prisma.PrismaClientKnownRequestError("duplicate", {
      code: "P2002",
      clientVersion: "6.19.3",
      meta: { modelName: "PatientBaseline", target: ["patientHospitalRelationshipId"] },
    });
    const { database, transaction } = createDatabase({ createError: duplicateError });

    await expect(
      createPatientBaseline(hospitalActor, validInput(), { database }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(transaction.patientBaseline.create).toHaveBeenCalledOnce();
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("keeps Baseline and audit creation inside the same transaction boundary", async () => {
    mockedAudit.mockRejectedValueOnce(new InfrastructureError("audit unavailable"));
    const { database, transaction } = createDatabase();

    await expect(createPatientBaseline(hospitalActor, validInput(), { database })).rejects.toBeInstanceOf(
      InfrastructureError,
    );
    expect(transaction.patientBaseline.create).toHaveBeenCalledOnce();
    expect(database.$transaction).toHaveBeenCalledOnce();
    expect(mockedAudit.mock.calls[0]?.[1]).toBe(transaction);
  });

  it("denies ADMIN-only actors through the server-side relationship policy", async () => {
    const adminActor = { ...hospitalActor, roles: [Role.ADMIN] } satisfies ActorContext;
    const { database, transaction } = createDatabase({
      authoritativeActor: actorRecord({ roles: [{ role: Role.ADMIN }], memberships: [] }),
    });

    await expect(createPatientBaseline(adminActor, validInput(), { database })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(transaction.patientBaseline.create).not.toHaveBeenCalled();
  });
});

describe("a Baseline date is not in the future (Asia/Bangkok)", () => {
  // 02:00 on 18 August in Bangkok, still 17 August in UTC.
  const earlyMorning = new Date("2026-08-17T19:00:00.000Z");
  const refusal = { code: "VALIDATION", field: "recordedOn", message: "วันที่ข้อมูลตั้งต้นต้องไม่เป็นวันในอนาคต" };

  it.each([
    ["at noon", now, "2026-08-17", "2026-08-18"],
    ["between 00:00 and 07:00", earlyMorning, "2026-08-18", "2026-08-19"],
  ])("create %s accepts today and refuses tomorrow", async (_name, clock, today, tomorrow) => {
    const accepted = createDatabase();
    await createPatientBaseline(hospitalActor, validInput({ recordedOn: today }), { database: accepted.database, now: () => clock });
    expect(accepted.transaction.patientBaseline.create).toHaveBeenCalledOnce();

    const refused = createDatabase();
    await expect(
      createPatientBaseline(hospitalActor, validInput({ recordedOn: tomorrow }), { database: refused.database, now: () => clock }),
    ).rejects.toMatchObject(refusal);
    expect(refused.transaction.patientBaseline.create).not.toHaveBeenCalled();
  });

  /** The stored row an edit loads; `recordedOn` is the only value the edits below change. */
  function storedBaseline(recordedOn: string) {
    const { patientHospitalRelationshipId: _relationship, ...values } = validInput();
    void _relationship;
    const stored = { ...values, cvdRiskScore: null, id: patientBaselineId, recordedOn: new Date(`${recordedOn}T00:00:00.000Z`), updatedAt: now };
    const { database, transaction } = createDatabase({ existing: stored });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    Object.assign(transaction.patientBaseline, { updateMany });
    return { database, updateMany };
  }

  const edit = (recordedOn: string) => validInput({ recordedOn, expectedUpdatedAt: now.toISOString() });

  it.each([
    ["at noon", now, "2026-08-17", "2026-08-18"],
    ["between 00:00 and 07:00", earlyMorning, "2026-08-18", "2026-08-19"],
  ])("edit %s accepts today and refuses tomorrow", async (_name, clock, today, tomorrow) => {
    const accepted = storedBaseline("2026-08-01");
    await expect(updatePatientBaseline(hospitalActor, edit(today), { database: accepted.database, now: () => clock }))
      .resolves.toMatchObject({ outcome: "UPDATED", changedFields: ["recordedOn"] });

    const refused = storedBaseline("2026-08-01");
    await expect(updatePatientBaseline(hospitalActor, edit(tomorrow), { database: refused.database, now: () => clock }))
      .rejects.toMatchObject(refusal);
    expect(refused.updateMany).not.toHaveBeenCalled();
  });

  it("a resend of a save that already applied still succeeds", async () => {
    const applied = storedBaseline("2026-08-18");
    await expect(updatePatientBaseline(hospitalActor, edit("2026-08-18"), { database: applied.database, now: () => now }))
      .resolves.toMatchObject({ outcome: "UNCHANGED" });
  });
});
