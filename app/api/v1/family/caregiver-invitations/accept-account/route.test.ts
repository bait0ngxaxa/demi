import { beforeEach, describe, expect, it, vi } from "vitest";

import { caregiverAccountClaimResponseSchema } from "@/modules/family/schemas/caregiver-relationship-schemas";
import { UnauthenticatedError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), create: vi.fn() }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("@/modules/family/services/caregiver-account-claim-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/family/services/caregiver-account-claim-service")>()),
  createCaregiverAccountFromInvitation: mocks.create,
}));

import {
  CaregiverAccountClaimInvalidFieldsError,
  CaregiverAccountClaimRejectedError,
} from "@/modules/family/services/caregiver-account-claim-service";

import { POST } from "./route";

async function claim(): Promise<{ status: number; body: unknown }> {
  const response = await POST(new Request("https://demi.example.org/api/v1/family/caregiver-invitations/accept-account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  }));
  return { status: response.status, body: await response.json() };
}

describe("POST accept-account", () => {
  beforeEach(() => {
    mocks.actor.mockReset().mockRejectedValue(new UnauthenticatedError());
    mocks.create.mockReset();
  });

  it("names the fields whose shape is wrong, in the form the page reads", async () => {
    mocks.create.mockRejectedValue(new CaregiverAccountClaimInvalidFieldsError(["passwordConfirmation"]));
    const { status, body } = await claim();
    expect(status).toBe(400);
    expect(caregiverAccountClaimResponseSchema.parse(body)).toMatchObject({ code: "INVALID_FIELDS", fields: ["passwordConfirmation"] });
  });

  it("keeps the neutral rejection without a code or fields", async () => {
    mocks.create.mockRejectedValue(new CaregiverAccountClaimRejectedError());
    const { status, body } = await claim();
    expect(status).toBe(400);
    expect(Object.keys(caregiverAccountClaimResponseSchema.parse(body)).sort()).toEqual(["message", "status"]);
  });
});
