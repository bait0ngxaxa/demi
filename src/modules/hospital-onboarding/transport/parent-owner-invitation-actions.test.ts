import { beforeEach, describe, expect, it, vi } from "vitest";

import { MALFORMED_FORM_MESSAGE } from "@/shared/forms/field-errors";

import { changeParentOwnerInvitee, inviteParentOwner } from "../services/parent-owner-invitation-service";
import { changeParentOwnerInviteeAction, inviteParentOwnerAction } from "./parent-owner-invitation-actions";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: vi.fn() }));
vi.mock("../services/parent-owner-invitation-service", () => ({
  cancelParentOwnerInvitation: vi.fn(),
  changeParentOwnerInvitee: vi.fn(),
  inviteParentOwner: vi.fn(),
  issueParentOwnerLink: vi.fn(),
  revokeParentOwnerLink: vi.fn(),
}));

const id = "11111111-1111-4111-8111-111111111111";

function form(change: Record<string, string>): FormData {
  const data = new FormData();
  const values = { hospitalId: id, submissionNonce: id, mode: "REMOTE", nationalId: "1101700203450", givenName: "ก", familyName: "ข", ...change };
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "false");
});

describe.each([
  ["invite", inviteParentOwnerAction, inviteParentOwner],
  ["change", changeParentOwnerInviteeAction, changeParentOwnerInvitee],
] as const)("a refused Parent OWNER invitee: %s", (_name, action, service) => {
  it("names each wrong field before the service runs", async () => {
    await expect(action({ status: "IDLE" }, form({ nationalId: "", givenName: "ก".repeat(121) }))).resolves.toMatchObject({
      status: "ERROR",
      code: "INVALID_INPUT",
      fieldErrors: { nationalId: "กรุณากรอกเลขบัตรประชาชน", givenName: "ชื่อต้องไม่เกิน 120 ตัวอักษร" },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it("blames the system for a broken hidden field and logs no value", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(action({ status: "IDLE" }, form({ hospitalId: "ความลับ" })))
      .resolves.toEqual({ status: "ERROR", code: "INVALID_INPUT", message: MALFORMED_FORM_MESSAGE });
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/ความลับ|1101700203450/u);
    logged.mockRestore();
  });
});
