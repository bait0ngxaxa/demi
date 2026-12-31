import { beforeEach, describe, expect, it, vi } from "vitest";

import { listRepoSourceFiles, readRepoSource } from "../../../tests/support/repo-source-index";

const getActor = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: getActor }));

import { saveOwnContactEmailAction } from "@/modules/account-settings/transport/server-actions";
import { rejectRescheduleRequestAction } from "@/modules/appointments/transport/reschedule-request-actions";
import { proposeAppointmentGrantAction, revokeResourceGrantAction } from "@/modules/family/transport/appointment-grant-actions";
import { revokePendingCaregiverInvitationAction } from "@/modules/family/transport/server-actions";
import { readHospitalContactForOwnerAction } from "@/modules/hospital-contact/transport/server-actions";
import { readHospitalContentCurrentAction } from "@/modules/hospital-content/transport/server-actions";
import { setHospitalSelfRegistrationEnabledAction } from "@/modules/hospital-settings/transport/server-actions";
import { publishLegalVersionAction } from "@/modules/legal/transport/server-actions";
import { setPatientClassificationAction } from "@/modules/patient-classification/transport/server-actions";
import { correctPatientNameAction, savePatientHealthHistoryAction } from "@/modules/patient-hospital-profile/transport/hospital-patient-edit-actions";
import { updateOwnPatientHospitalProfileAction } from "@/modules/patient-hospital-profile/transport/server-actions";
import { previewPatientCareReopenAction } from "@/modules/patient-hospital-relationship/transport/reopen-actions";
import { endPatientHospitalRelationshipAction } from "@/modules/patient-hospital-relationship/transport/server-actions";
import { withdrawOwnPatientServiceRequestAction } from "@/modules/patient-service-requests/transport/server-actions";
import { createSupportReportAction } from "@/modules/support/transport/server-actions";
import { deleteUserRecordAction, lockSuspectedTakeoverAction } from "@/modules/user-management/transport/server-actions";
import { readPersonalWeightGoalAction } from "@/modules/weight-goals/transport/server-actions";

import { UnauthenticatedError } from "./application-error";
import { isSessionExpired, SESSION_EXPIRED_MESSAGE } from "./session-expired";

const id = "11111111-1111-4111-8111-111111111111";
const form = (fields: Record<string, string> = {}): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const idle = { status: "IDLE", message: "" } as never;
const patientMessage = "หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง";

beforeEach(() => {
  getActor.mockReset().mockRejectedValue(new UnauthenticatedError());
});

describe("an expired session is not a missing permission (V12)", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["contact email", () => saveOwnContactEmailAction({})],
    ["problem report", () => createSupportReportAction({})],
    ["legal publication", () => publishLegalVersionAction({})],
    ["Hospital self-registration", () => setHospitalSelfRegistrationEnabledAction(idle, form({ hospitalId: id, enabled: "true" }))],
    ["family invitation", () => revokePendingCaregiverInvitationAction(idle, form({ invitationId: id }))],
    ["appointment sharing", () => proposeAppointmentGrantAction(idle, form())],
    ["resource sharing", () => revokeResourceGrantAction(idle, form())],
    ["patient health history", () => savePatientHealthHistoryAction(id, idle, form())],
    ["patient name", () => correctPatientNameAction(id, idle, form())],
    ["patient classification", () => setPatientClassificationAction(idle, form({ patientHospitalRelationshipId: id, classification: "RISK" }))],
    ["end of care", () => endPatientHospitalRelationshipAction(id, idle, form())],
    ["care reopen", () => previewPatientCareReopenAction(id, idle, form())],
    ["user deletion", () => deleteUserRecordAction(idle, form())],
    ["account lock", () => lockSuspectedTakeoverAction(idle, form())],
  ])("%s", async (_name, run) => {
    const state = await run() as { message: string; code?: string };
    expect(state.message).toBe(SESSION_EXPIRED_MESSAGE);
    expect(isSessionExpired(state)).toBe(true);
    // Never an unknown outcome: nothing was written.
    expect(state.code).not.toBe("UNAVAILABLE");
  });

  it.each<[string, () => Promise<unknown>]>([
    ["service request", () => withdrawOwnPatientServiceRequestAction(idle, form({ requestId: id }))],
    ["reschedule request", () => rejectRescheduleRequestAction(idle, form())],
    ["Hospital profile", () => updateOwnPatientHospitalProfileAction(id, idle, form())],
    ["weight goal", () => readPersonalWeightGoalAction(form())],
  ])("%s, which a patient can use, has the patient's own message", async (_name, run) => {
    expect(await run()).toMatchObject({ message: patientMessage });
  });

  it("the two owner reads name it by status", async () => {
    expect(await readHospitalContactForOwnerAction(id)).toEqual({ status: "UNAUTHENTICATED" });
    expect(await readHospitalContentCurrentAction(id)).toEqual({ status: "UNAUTHENTICATED" });
  });

  it("no action mapper joins the two codes again", () => {
    const joined = listRepoSourceFiles("src/modules")
      .filter(({ name }) => name.endsWith(".ts") && !name.includes(".test."))
      .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/"))
      .filter((path) => path.includes("/transport/"))
      .filter((path) => /"FORBIDDEN" \|\| error\.code === "UNAUTHENTICATED"|ForbiddenError \|\| error instanceof (?:UnauthenticatedError|ApplicationError && error\.code === "UNAUTHENTICATED")/.test(readRepoSource(path)))
      .map((path) => path.slice(path.indexOf("src/modules/")));
    // Activation completion has no session: whoever opens the link is not signed in.
    expect(joined).toEqual(["src/modules/workforce/transport/server-actions.ts"]);
  });
});
