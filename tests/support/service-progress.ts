import type { ProgramRoundRecord } from "@/modules/patient-program-rounds/services/round-query-service";
import type { buildServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";

import { planDrivenMigrationGuidelineCodes } from "./plan-driven-migration-guideline";

export const progressPatient = { id: "patient-user", person: { givenName: "ชื่อผู้ป่วย", familyName: null } };
export const progressStaff = { id: "staff-user", person: { givenName: "ชื่อเจ้าหน้าที่ลับ", familyName: null } };

/**
 * A Program whose round 1 was opened before the booklet guideline (G-D6): opened rounds keep their plan, so it
 * still lists the ruler and the staff-derived เส้นทางสุขภาพ the services-hub tests rely on.
 */
export function progressProgram(): ProgramRoundRecord {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    patientHospitalRelationshipId: "11111111-1111-4111-8111-111111111111",
    status: "ACTIVE",
    patientHospitalRelationship: { hospitalProfile: null, patientProfile: { person: { user: { id: progressPatient.id } } } },
    initialBaseline: null,
    roundVitals: [], roundActivities: [], roundCompletions: [], roundStepSkips: [], screeningAssessments: [],
    serviceOneRoutines: [], serviceOneFloatingCharts: [], serviceOneDreamCards: [], serviceOneConfidences: [],
    serviceOneHealthChoices: [], serviceOneMicroHabits: [], serviceOneMyChanges: [], serviceOnePlanReviews: [],
    goalPlans: [], followups: [], finalAssessment: null,
    rounds: [{ roundNumber: 1, planItems: planDrivenMigrationGuidelineCodes(1).map((stepCode, index) => ({
      id: `plan-${stepCode}`, stepCode, customTitle: null, position: index + 1, origin: "GUIDELINE",
      removedAt: null, doneAt: null, doneByUser: null, doneNote: null,
    })) }],
  };
}

export function progressRelationship(): Parameters<typeof buildServiceProgress>[0] {
  const program = progressProgram();
  return {
    id: program.patientHospitalRelationshipId, hospitalNumber: null, endedAt: null,
    hospital: { name: "โรงพยาบาลทดสอบ", hospitalCode: "T", status: "ACTIVE" },
    baseline: null, _count: { programs: 0 }, programs: [program],
  };
}
