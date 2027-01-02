import { ensureServerEntryExports } from "next/dist/build/webpack/loaders/next-flight-loader/action-validate";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError } from "@/shared/errors/application-error";

const mockedAssociateArtifact = vi.hoisted(() => vi.fn());
const mockedGetProtectedApplicationActor = vi.hoisted(() => vi.fn());
const mockedRecordConfidence = vi.hoisted(() => vi.fn());
const mockedRecordDreamCard = vi.hoisted(() => vi.fn());
const mockedRecordFloatingChart = vi.hoisted(() => vi.fn());
const mockedRecordRoutine = vi.hoisted(() => vi.fn());
const mockedRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({
  revalidatePath: mockedRevalidatePath,
}));

vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mockedGetProtectedApplicationActor,
}));

vi.mock("../services/patient-program-round-tool-service", () => ({
  associatePatientProgramRoundToolArtifact: mockedAssociateArtifact,
  recordPatientProgramRoundToolConfidence: mockedRecordConfidence,
  recordPatientProgramRoundToolDreamCard: mockedRecordDreamCard,
  recordPatientProgramRoundToolFloatingChart: mockedRecordFloatingChart,
  recordPatientProgramRoundToolRoutine: mockedRecordRoutine,
}));

import * as patientProgramRoundToolServerActions from "./patient-program-round-tool-server-actions";
import {
  associatePatientProgramRoundToolArtifactAction,
  recordPatientProgramRoundToolDreamCardAction,
} from "./patient-program-round-tool-server-actions";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const programId = "22222222-2222-4222-8222-222222222222";
const artifactId = "33333333-3333-4333-8333-333333333333";
const actor = { userId: "44444444-4444-4444-8444-444444444444" };
const associatedAt = new Date("2026-08-21T05:00:00.000Z");

function validFormData(): FormData {
  const formData = new FormData();
  formData.set("patientProgramId", programId);
  formData.set("activity", "ROUTINE");
  formData.set("roundNumber", "1");
  formData.set("patientEvidenceArtifactId", artifactId);
  return formData;
}

describe("Patient Program round tool evidence server actions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("exports only values accepted by the Next.js Server Action runtime", () => {
    expect(() => ensureServerEntryExports(Object.values(patientProgramRoundToolServerActions))).not.toThrow();
  });

  it("rejects unexpected authority fields before authentication or persistence", async () => {
    const formData = validFormData();
    formData.set("patientHospitalRelationshipId", relationshipId);

    await expect(associatePatientProgramRoundToolArtifactAction(formData)).resolves.toMatchObject({
      status: "ERROR",
      code: "INVALID_INPUT",
    });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedAssociateArtifact).not.toHaveBeenCalled();
  });

  it("derives the actor server-side, associates the artifact, and revalidates scoped paths", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue(actor);
    mockedAssociateArtifact.mockResolvedValue({
      activity: "ROUTINE",
      operation: "ASSOCIATED",
      associationId: "55555555-5555-4555-8555-555555555555",
      artifactId,
      patientProgramId: programId,
      patientHospitalRelationshipId: relationshipId,
      hospitalId: "66666666-6666-4666-8666-666666666666",
      associatedAt,
    });

    await expect(associatePatientProgramRoundToolArtifactAction(validFormData())).resolves.toMatchObject({
      status: "SUCCESS",
      result: {
        activity: "ROUTINE",
        operation: "ASSOCIATED",
        patientProgramId: programId,
        patientHospitalRelationshipId: relationshipId,
        artifactId,
        associatedAt: associatedAt.toISOString(),
      },
    });
    expect(mockedAssociateArtifact).toHaveBeenCalledWith(actor, {
      patientProgramId: programId,
      patientEvidenceArtifactId: artifactId,
      activity: "ROUTINE",
      roundNumber: 1,
    });
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(1, `/app/patients/${relationshipId}`);
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(2, `/app/patients/${relationshipId}/programs`);
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(
      3,
      `/app/patients/${relationshipId}/programs/${programId}`,
    );
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(4, `/app/patients/${relationshipId}/programs/${programId}/rounds`, "layout");
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(5, `/app/personal/care/${relationshipId}/programs/${programId}`, "layout");
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(6, "/app/personal/care");
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(7, "/app/personal");
    expect(mockedRevalidatePath).toHaveBeenNthCalledWith(8, `/app/patients/${relationshipId}/evidence`);
  });

  it("maps a duplicate association to a safe conflict state", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue(actor);
    mockedAssociateArtifact.mockRejectedValueOnce(new ConflictError("internal conflict"));

    await expect(associatePatientProgramRoundToolArtifactAction(validFormData())).resolves.toMatchObject({
      status: "ERROR",
      code: "CONFLICT",
    });
  });
});

describe("a refused round tool names the field", () => {
  const dreamCard = (fields: Record<string, string>) => {
    const formData = new FormData();
    for (const [name, value] of Object.entries({
      patientProgramId: programId, roundNumber: "1", submissionNonce: artifactId, dream: "ไปทะเล", obstacle: "", weeklyGoal: "เดิน", ...fields,
    })) formData.set(name, value);
    return recordPatientProgramRoundToolDreamCardAction({ status: "IDLE" }, formData);
  };

  it("only spaces is an error at that field, and an unexpected field is the system's fault", async () => {
    expect(await dreamCard({ dream: "  " })).toMatchObject({ fieldErrors: { dream: "กรุณากรอกความฝันของฉัน" } });

    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await dreamCard({ unknownField: "ค่าลับ" })).toMatchObject({ message: expect.stringContaining("เกิดจากระบบ") });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/unknownField|ค่าลับ|ไปทะเล/u);
    log.mockRestore();
  });
});
