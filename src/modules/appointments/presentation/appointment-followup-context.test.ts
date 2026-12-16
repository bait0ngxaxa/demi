import { describe, expect, it } from "vitest";

import { getAppointmentFollowupContext } from "./appointment-followup-context";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const appointmentId = "22222222-2222-4222-8222-222222222222";
const programId = "33333333-3333-4333-8333-333333333333";

describe("getAppointmentFollowupContext", () => {
  it("does not suggest recording when the active Program is readable but not writable", () => {
    const context = getAppointmentFollowupContext({
      activeProgram: { programId },
      appointmentId,
      canRecordFollowup: false,
      relationshipId,
    });

    expect(context).toEqual({
      description: "นัดหมายนี้เสร็จสิ้นแล้ว",
      href: `/app/patients/${relationshipId}/programs/${programId}`,
      label: "ดูโปรแกรมปัจจุบัน",
    });
    expect(context?.description).not.toContain("คุณสามารถบันทึก");
  });

  it("keeps completed Appointment context inside the writable active Program", () => {
    expect(
      getAppointmentFollowupContext({
        activeProgram: { programId },
        appointmentId,
        canRecordFollowup: true,
        relationshipId,
      }),
    ).toEqual({
      description: "นัดหมายนี้เสร็จสิ้นแล้ว",
      href: `/app/patients/${relationshipId}/programs/${programId}/followups/new?appointmentId=${appointmentId}`,
      label: "บันทึกการติดตามผลในโปรแกรมปัจจุบัน",
    });
  });

  it("does not infer standalone creation authority from a missing program", () => {
    expect(getAppointmentFollowupContext({
      activeProgram: null, appointmentId, relationshipId, canRecordFollowup: false,
    })).toBeNull();
  });

  it("uses the relationship compatibility route when standalone creation is authorized", () => {
    expect(
      getAppointmentFollowupContext({
        activeProgram: null,
        appointmentId,
        canRecordFollowup: true,
        relationshipId,
      }),
    ).toEqual({
      description: "นัดหมายนี้เสร็จสิ้นแล้ว",
      href: `/app/patients/${relationshipId}/followups/new?appointmentId=${appointmentId}`,
      label: "บันทึกการติดตามผล",
    });
  });
});
