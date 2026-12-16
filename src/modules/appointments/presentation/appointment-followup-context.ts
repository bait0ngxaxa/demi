type AppointmentFollowupContextInput = {
  relationshipId: string;
  appointmentId: string;
  activeProgram: { programId: string } | null;
  canRecordFollowup: boolean;
};

export type AppointmentFollowupContext = {
  description: string;
  href: string;
  label: string;
};

export function getAppointmentFollowupContext({
  activeProgram,
  appointmentId,
  canRecordFollowup,
  relationshipId,
}: AppointmentFollowupContextInput): AppointmentFollowupContext | null {
  if (!activeProgram && !canRecordFollowup) return null;

  const encodedRelationshipId = encodeURIComponent(relationshipId);
  const encodedAppointmentId = encodeURIComponent(appointmentId);

  if (activeProgram && canRecordFollowup) {
    return {
      description: "นัดหมายนี้เสร็จสิ้นแล้ว",
      href: `/app/patients/${encodedRelationshipId}/programs/${encodeURIComponent(activeProgram.programId)}/followups/new?appointmentId=${encodedAppointmentId}`,
      label: "บันทึกการติดตามผลในโปรแกรมปัจจุบัน",
    };
  }

  if (activeProgram) {
    return {
      description: "นัดหมายนี้เสร็จสิ้นแล้ว",
      href: `/app/patients/${encodedRelationshipId}/programs/${encodeURIComponent(activeProgram.programId)}`,
      label: "ดูโปรแกรมปัจจุบัน",
    };
  }

  return {
    description: "นัดหมายนี้เสร็จสิ้นแล้ว",
    href: `/app/patients/${encodedRelationshipId}/followups/new?appointmentId=${encodedAppointmentId}`,
    label: "บันทึกการติดตามผล",
  };
}
