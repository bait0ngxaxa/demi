import type { PatientProgramStatus, Prisma } from "@prisma/client";

import { activePatientHospitalRelationshipWhere } from "@/modules/patient-hospital-relationship/domain/patient-hospital-relationship-lifecycle";

/**
 * ADR-0045: what people see of a Program. CARE_ENDED is derived, never stored: a Program that is ACTIVE in an ended
 * relationship is the Program that the end of care closed, and a reopen makes it ACTIVE again by itself.
 */
export type PatientProgramDisplayState = PatientProgramStatus | "CARE_ENDED";

export const PATIENT_PROGRAM_CARE_ENDED_LABEL = "สิ้นสุดการดูแลก่อนจบโปรแกรม";

/** COMPLETED wins: a Program completed before care ended stays completed. */
export function patientProgramDisplayState(program: {
  status: PatientProgramStatus;
  careEndedAt: Date | null;
}): PatientProgramDisplayState {
  if (program.status === "COMPLETED") return "COMPLETED";
  return program.careEndedAt === null ? "ACTIVE" : "CARE_ENDED";
}

/** The same rule as a query. The three states are mutually exclusive and cover every Program. */
export const patientProgramDisplayStateWhere = {
  ACTIVE: { status: "ACTIVE", patientHospitalRelationship: { is: activePatientHospitalRelationshipWhere } },
  COMPLETED: { status: "COMPLETED" },
  CARE_ENDED: { status: "ACTIVE", patientHospitalRelationship: { is: { NOT: activePatientHospitalRelationshipWhere } } },
} as const satisfies Record<PatientProgramDisplayState, Prisma.PatientProgramWhereInput>;
