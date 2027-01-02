import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, InfrastructureError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), register: vi.fn(), revalidate: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("@/modules/hospital-governance/services/hospital-governance-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/hospital-governance/services/hospital-governance-service")>()),
  applyHospitalBulkRegistration: mocks.register,
}));

import { HospitalBulkRegistrationRejectedError } from "@/modules/hospital-governance/services/hospital-governance-service";

import { applyHospitalBulkRegistrationAction } from "./server-actions";

const submissionNonce = "11111111-1111-4111-8111-111111111111";
const csvText = "name\nโรงพยาบาล ก\n";

function register(): ReturnType<typeof applyHospitalBulkRegistrationAction> {
  const data = new FormData();
  data.set("csvText", csvText);
  data.set("submissionNonce", submissionNonce);
  data.append("confirmRow", "2");
  return applyHospitalBulkRegistrationAction({ status: "IDLE" }, data);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ userId: "admin" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("the outcome of a Hospital file registration", () => {
  it.each([false, true])("passes the original identity on and reports replayed=%s", async (replayed) => {
    mocks.register.mockResolvedValue({ hospitals: [{}, {}], replayed });
    expect(await register()).toEqual({ status: "APPLIED", submissionNonce, count: 2, replayed, completedAt: expect.any(Number) });
    expect(mocks.register).toHaveBeenCalledExactlyOnceWith({ userId: "admin" }, { csvText, submissionNonce, confirmedRowNumbers: [2] });
  });

  it("stays registered when the refresh fails, and registers once", async () => {
    mocks.register.mockResolvedValue({ hospitals: [{}], replayed: false });
    mocks.revalidate.mockImplementation(() => { throw new Error("cache failure"); });
    expect(await register()).toMatchObject({ status: "APPLIED", submissionNonce, count: 1, refreshFailed: true });
    expect(mocks.register).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });

  it.each([["an infrastructure error", new InfrastructureError()], ["an unknown error", new Error("private detail")]])(
    "is open for %s, without calling it a failure",
    async (_name, error) => {
      mocks.register.mockRejectedValue(error);
      expect(await register()).toEqual({ status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE });
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/private detail|โรงพยาบาล ก/u);
    },
  );

  it.each([
    ["a conflict", new ConflictError(), "CONFLICT"],
    ["a missing permission", new ForbiddenError(), "FORBIDDEN"],
    ["a refused request", new ValidationError(), "INVALID_INPUT"],
  ])("is a refusal for %s", async (_name, error, code) => {
    mocks.register.mockRejectedValue(error);
    expect(await register()).toMatchObject({ status: "ERROR", code });
  });

  it("is a refusal for an ended session", async () => {
    mocks.actor.mockRejectedValue(new UnauthenticatedError());
    expect(await register()).toEqual({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("returns the re-evaluated rows of a rejected file under its own nonce", async () => {
    const rows = [{ rowNumber: 2, name: "โรงพยาบาล ก", status: "SIMILAR_NAME", similarTo: [] }];
    mocks.register.mockRejectedValue(new HospitalBulkRegistrationRejectedError({ rows: rows as never, unconfirmedRowNumbers: [2] }));
    expect(await register()).toMatchObject({ status: "PREVIEW", csvText, submissionNonce, rows, message: expect.stringContaining("ยังไม่ได้เพิ่มโรงพยาบาลใด") });
  });
});
