import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ConflictError, InfrastructureError } from "@/shared/errors/application-error";
import { LegalVersionConflictError } from "@/modules/legal/services/legal-version-reader";

import {
  completePatientActivation,
  getPatientActivationDetails,
  issuePatientActivation,
} from "../services/patient-activation-service";
import { findPatientActivationCandidates } from "../services/patient-activation-query-service";
import {
  initialPatientActivationCompletionActionState,
  initialPatientActivationIssueActionState,
} from "./action-state";
import {
  completePatientActivationAction,
  findPatientActivationCandidatesAction,
  getPatientActivationDetailsAction,
  issuePatientActivationAction,
} from "./server-actions";
import {
  HEALTH_CONSENT_VERSION_ID,
  legalAcceptanceFixture,
  setLegalAcceptanceFields,
} from "../../../../tests/support/legal-fixtures";

const mockedRevalidatePath = vi.hoisted(() => vi.fn());

const mockedUserAgent = vi.hoisted(() => ({ value: "Mozilla/5.0" }));

vi.mock("next/cache", () => ({ revalidatePath: mockedRevalidatePath }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": mockedUserAgent.value }) }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: vi.fn(),
}));
vi.mock("../services/patient-activation-service", () => ({
  completePatientActivation: vi.fn(),
  getPatientActivationDetails: vi.fn(),
  issuePatientActivation: vi.fn(),
}));
vi.mock("../services/patient-activation-query-service", () => ({
  findPatientActivationCandidates: vi.fn(),
}));

const mockedGetProtectedApplicationActor = vi.mocked(getProtectedApplicationActor);
const mockedIssuePatientActivation = vi.mocked(issuePatientActivation);
const mockedGetPatientActivationDetails = vi.mocked(getPatientActivationDetails);
const mockedCompletePatientActivation = vi.mocked(completePatientActivation);
const mockedFindPatientActivationCandidates = vi.mocked(findPatientActivationCandidates);

function createIssueFormData(reissue = false): FormData {
  const formData = new FormData();
  formData.set("userId", "11111111-1111-4111-8111-111111111111");
  formData.set("targetHospitalId", "22222222-2222-4222-8222-222222222222");
  formData.set("reissue", String(reissue));
  formData.set("role", "ADMIN");
  formData.set("status", "ACTIVE");
  return formData;
}

function createLookupFormData(lookupType = "NATIONAL_ID", value = "1000000000009"): FormData {
  const formData = new FormData();
  formData.set("targetHospitalId", "22222222-2222-4222-8222-222222222222");
  formData.set("lookupType", lookupType);
  formData.set("value", value);
  return formData;
}

describe("patient activation Server Actions", () => {
  beforeEach(() => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example");
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("does not resolve an actor for malformed issuance input", async () => {
    const result = await issuePatientActivationAction(
      initialPatientActivationIssueActionState,
      new FormData(),
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedIssuePatientActivation).not.toHaveBeenCalled();
  });

  it("rejects an invalid reissue flag instead of defaulting it", async () => {
    const formData = createIssueFormData();
    formData.set("reissue", "unexpected");

    const result = await issuePatientActivationAction(
      initialPatientActivationIssueActionState,
      formData,
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedIssuePatientActivation).not.toHaveBeenCalled();
  });

  it("does not resolve an actor for malformed activation lookup input", async () => {
    const result = await findPatientActivationCandidatesAction(
      { status: "IDLE" },
      new FormData(),
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedFindPatientActivationCandidates).not.toHaveBeenCalled();
  });

  it("serializes only the activation lookup projection", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "33333333-3333-4333-8333-333333333333",
      personId: "44444444-4444-4444-8444-444444444444",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedFindPatientActivationCandidates.mockResolvedValue([
      {
        userId: "11111111-1111-4111-8111-111111111111",
        patientProfileId: "55555555-5555-4555-8555-555555555555",
        hospitalId: "22222222-2222-4222-8222-222222222222",
        displayName: "สมชาย ผู้ป่วย",
        hospitalNumber: "HN-001",
        accountStatus: "PROVISIONED",
        activationStatus: "NOT_ISSUED",
        activationExpiresAt: null,
        activationMayBeIssued: true,
      },
    ]);

    const result = await findPatientActivationCandidatesAction(
      { status: "IDLE" },
      createLookupFormData(),
    );

    expect(mockedFindPatientActivationCandidates).toHaveBeenCalledWith(
      expect.anything(),
      {
        targetHospitalId: "22222222-2222-4222-8222-222222222222",
        lookupType: "NATIONAL_ID",
        value: "1000000000009",
      },
    );
    expect(result).toEqual({
      status: "SUCCESS",
      candidates: [
        expect.objectContaining({
          displayName: "สมชาย ผู้ป่วย",
          activationStatus: "NOT_ISSUED",
          activationExpiresAt: null,
        }),
      ],
    });
    expect(JSON.stringify(result)).not.toContain("1000000000009");
    expect(JSON.stringify(result)).not.toContain("identityKeyHash");
  });

  it.each([
    {
      lookupType: "NAME",
      value: "สมชาย",
      message: "พบผู้ป่วยหลายรายการ กรุณาระบุชื่อให้ละเอียดขึ้น",
    },
    {
      lookupType: "HOSPITAL_NUMBER",
      value: "HN-001",
      message:
        "พบข้อมูลผู้ป่วยหลายรายการสำหรับ HN นี้ กรุณาตรวจสอบข้อมูลหรือติดต่อแอดมินโรงพยาบาล",
    },
    {
      lookupType: "NATIONAL_ID",
      value: "1000000000009",
      message: "พบข้อมูลผู้ป่วยหลายรายการที่ต้องตรวจสอบ กรุณาติดต่อแอดมินโรงพยาบาล",
    },
  ])(
    "returns lookup-aware guidance when a $lookupType search is ambiguous",
    async ({ lookupType, value, message }) => {
      mockedGetProtectedApplicationActor.mockResolvedValue({
        userId: "33333333-3333-4333-8333-333333333333",
        personId: "44444444-4444-4444-8444-444444444444",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      });
      mockedFindPatientActivationCandidates.mockRejectedValue(
        new ConflictError("Patient activation lookup returned too many matches"),
      );

      const result = await findPatientActivationCandidatesAction(
        { status: "IDLE" },
        createLookupFormData(lookupType, value),
      );

      expect(result).toEqual({
        status: "ERROR",
        code: "TOO_MANY_RESULTS",
        message,
      });

      if (lookupType === "HOSPITAL_NUMBER") {
        expect(message).not.toContain("ระบุชื่อ");
      }
    },
  );

  it("passes only the explicit activation request and serializes an ephemeral URL token", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "33333333-3333-4333-8333-333333333333",
      personId: "44444444-4444-4444-8444-444444444444",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedIssuePatientActivation.mockResolvedValue({
      outcome: "ISSUED",
      userId: "11111111-1111-4111-8111-111111111111",
      patientProfileId: "55555555-5555-4555-8555-555555555555",
      hospitalId: "22222222-2222-4222-8222-222222222222",
      activationToken: "raw-token-is-returned-once",
      activationExpiresAt: new Date("2026-08-16T00:00:00.000Z"),
    });

    const result = await issuePatientActivationAction(
      initialPatientActivationIssueActionState,
      createIssueFormData(true),
    );

    expect(mockedIssuePatientActivation).toHaveBeenCalledWith(
      expect.anything(),
      {
        userId: "11111111-1111-4111-8111-111111111111",
        targetHospitalId: "22222222-2222-4222-8222-222222222222",
        reissue: true,
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: {
        outcome: "ISSUED",
        activationToken: "raw-token-is-returned-once",
        activationUrl: "https://demi.example/activate/patient#raw-token-is-returned-once",
        activationExpiresAt: "2026-08-16T00:00:00.000Z",
      },
    });
    expect(mockedRevalidatePath).toHaveBeenCalledWith("/app/patients/activation");
    expect(JSON.stringify(result)).not.toContain("ADMIN");
  });

  it("returns an explicit already-active result without asking for a new token", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "33333333-3333-4333-8333-333333333333",
      personId: "44444444-4444-4444-8444-444444444444",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedIssuePatientActivation.mockResolvedValue({
      outcome: "ALREADY_ACTIVE",
      userId: "11111111-1111-4111-8111-111111111111",
      patientProfileId: "55555555-5555-4555-8555-555555555555",
      hospitalId: "22222222-2222-4222-8222-222222222222",
      activationToken: null,
      activationExpiresAt: null,
    });

    const result = await issuePatientActivationAction(
      initialPatientActivationIssueActionState,
      createIssueFormData(),
    );

    expect(result).toMatchObject({ status: "SUCCESS", result: { outcome: "ALREADY_ACTIVE" } });
    expect(JSON.stringify(result)).not.toContain("password");
  });

  it("maps public activation details to safe display data", async () => {
    mockedGetPatientActivationDetails.mockResolvedValue({
      displayName: "สมชาย ผู้ป่วย",
      hospitalName: "โรงพยาบาลทดสอบ",
      activationExpiresAt: new Date("2026-08-16T00:00:00.000Z"),
    });

    await expect(getPatientActivationDetailsAction("opaque-token")).resolves.toEqual({
      status: "AVAILABLE",
      displayName: "สมชาย ผู้ป่วย",
      hospitalName: "โรงพยาบาลทดสอบ",
      activationExpiresAt: "2026-08-16T00:00:00.000Z",
    });
  });

  it("uses a generic public state for an invalid activation", async () => {
    mockedGetPatientActivationDetails.mockRejectedValue(new ConflictError());

    await expect(getPatientActivationDetailsAction("unknown-token")).resolves.toEqual({
      status: "INVALID",
      message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
    });
  });

  it("does not call the link invalid when the system could not check it", async () => {
    mockedGetPatientActivationDetails.mockRejectedValue(new InfrastructureError());

    await expect(getPatientActivationDetailsAction("opaque-token")).resolves.toEqual({ status: "UNAVAILABLE" });
  });

  it("validates password confirmation before calling the claim service", async () => {
    const formData = new FormData();
    formData.set("password", "patient-password-123");
    formData.set("passwordConfirmation", "different-password");

    const result = await completePatientActivationAction(
      "opaque-token",
      initialPatientActivationCompletionActionState,
      formData,
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedCompletePatientActivation).not.toHaveBeenCalled();
  });

  it("returns success after the patient activation service completes", async () => {
    mockedCompletePatientActivation.mockResolvedValue({
      userId: "11111111-1111-4111-8111-111111111111",
      hospitalId: "22222222-2222-4222-8222-222222222222",
    });
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("password", "patient-password-123");
    formData.set("passwordConfirmation", "patient-password-123");

    const result = await completePatientActivationAction(
      "opaque-token",
      initialPatientActivationCompletionActionState,
      formData,
    );

    expect(mockedCompletePatientActivation).toHaveBeenCalledWith("opaque-token", {
      password: "patient-password-123",
      passwordConfirmation: "patient-password-123",
      acceptLegal: legalAcceptanceFixture,
      consents: [],
      channel: "WEB",
    });
    expect(result).toEqual({ status: "SUCCESS" });
  });

  it("requires the Terms + Privacy checkbox before calling the service (LG-D4)", async () => {
    const formData = new FormData();
    formData.set("password", "patient-password-123");
    formData.set("passwordConfirmation", "patient-password-123");
    formData.set("legalTermsVersionId", legalAcceptanceFixture.termsVersionId);
    formData.set("legalPrivacyVersionId", legalAcceptanceFixture.privacyVersionId);

    const result = await completePatientActivationAction("opaque-token", initialPatientActivationCompletionActionState, formData);

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT", fieldErrors: { acceptLegal: expect.stringContaining("ยอมรับ") } });
    expect(mockedCompletePatientActivation).not.toHaveBeenCalled();
  });

  it("passes only the chosen consent and the LIFF channel taken from the request", async () => {
    mockedUserAgent.value = "Mozilla/5.0 (iPhone) Line/14.0.0 LIFF";
    mockedCompletePatientActivation.mockResolvedValue({
      userId: "11111111-1111-4111-8111-111111111111",
      hospitalId: "22222222-2222-4222-8222-222222222222",
    });
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("password", "patient-password-123");
    formData.set("passwordConfirmation", "patient-password-123");
    formData.set("consent.HEALTH_DATA_DISCLOSURE_CONSENT", HEALTH_CONSENT_VERSION_ID);
    formData.set("channel", "WEB");

    await completePatientActivationAction("opaque-token", initialPatientActivationCompletionActionState, formData);

    expect(mockedCompletePatientActivation).toHaveBeenCalledWith("opaque-token", expect.objectContaining({
      consents: [{ kind: "HEALTH_DATA_DISCLOSURE_CONSENT", documentVersionId: HEALTH_CONSENT_VERSION_ID }],
      channel: "LIFF",
    }));
    mockedUserAgent.value = "Mozilla/5.0";
  });

  it("reports a newer legal version as recoverable instead of a dead link", async () => {
    mockedCompletePatientActivation.mockRejectedValue(new LegalVersionConflictError());
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("password", "patient-password-123");
    formData.set("passwordConfirmation", "patient-password-123");

    await expect(completePatientActivationAction("opaque-token", initialPatientActivationCompletionActionState, formData))
      .resolves.toMatchObject({ status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: expect.stringContaining("เวอร์ชันใหม่") });
  });
});
