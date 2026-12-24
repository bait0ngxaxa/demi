import type { ProgramScreeningReport } from "./program-screening-report";
import type { RoundReport } from "./round-report-projection";
import type {
  FollowupActivityProgressStatus,
  PatientProgramHealthChoiceOption,
} from "@prisma/client";

import type { FollowupAchievement } from "@/modules/followups/domain/followup-achievement";
import type { GoalActivityCategory } from "@/modules/goals/domain/goal-templates";
import type { PatientProgramDisplayState } from "@/modules/patient-program/domain/patient-program-display-state";
import type { HospitalReportCohort, HospitalReportFilters } from "@/modules/reporting/schemas/hospital-report-schemas";

export type HospitalReportUnavailableReason =
  | "SOURCE_MISSING"
  | "CLINICAL_SEMANTICS_UNAPPROVED"
  | "NOT_PROGRAM_SCOPED";

export type HospitalReportFact<T> =
  | { state: "RECORDED"; value: T }
  | { state: "NOT_RECORDED" }
  | { state: "UNAVAILABLE"; reason: HospitalReportUnavailableReason };

export type HospitalReportRecord<T> = { state: "PRESENT"; value: T } | { state: "MISSING" };

export type HospitalReportMeasurementSet = {
  bloodSugar: HospitalReportFact<number>;
  weight: HospitalReportFact<number>;
  waistCircumference: HospitalReportFact<number>;
  systolicBloodPressure: HospitalReportFact<number>;
  diastolicBloodPressure: HospitalReportFact<number>;
};

/** Phase A (WB-DF-01/05): vitals for Dashboard rounds 1-2 from PatientProgramRoundVitals. */
export type HospitalReportRoundVitals = HospitalReportRecord<{
  /** Date-only (YYYY-MM-DD). */
  serviceDate: string;
  measurements: HospitalReportMeasurementSet;
  heightCm: HospitalReportFact<number>;
}>;

export type HospitalReportGoalPlan = {
  id: string;
  roundNumber: number;
  primaryGoalCode: string;
  primaryGoalLabel: string;
  items: readonly {
    activityCode: string;
    activityLabel: string;
    category: GoalActivityCategory | null;
    targetDays: number;
    targetValue: HospitalReportFact<number>;
    targetUnit: HospitalReportFact<string>;
  }[];
};

export type HospitalReportFollowup = {
  id: string;
  roundNumber: number;
  recordedAt: string;
  /** Date-only (YYYY-MM-DD); null for Follow-ups recorded before service dates were captured. */
  serviceDate: string | null;
  planAdjusted: boolean | null;
  hasObstacle: boolean | null;
  /**
   * V2-D4: ทบทวนแผน, the round page's HEALTH_PLAN_REVIEW rule (followupReviewedPlan): linked to its source Goal
   * Plan and R2-F answered, or for Follow-ups before R2, D5 "ปรับแผน" answered.
   */
  planReviewed: boolean;
  /** Owner decision BR-04; null when the Follow-up has no Goal Plan or incomplete achieved days. */
  achievement: FollowupAchievement | null;
  /**
   * V2-D3: achievement.achievedDays split by the source Goal Plan template's activity category (applicable
   * activities only); null when the achievement is not computable or the category has no applicable activity.
   */
  achievedDaysByCategory: { food: number | null; exercise: number | null };
  measurements: HospitalReportMeasurementSet;
  activityProgress: readonly {
    activityCode: string;
    activityLabel: string;
    status: FollowupActivityProgressStatus;
    achievedDays: number | null;
  }[];
};

export type HospitalReportServiceOneActivity = HospitalReportRecord<{ recordedAt: string }>;

export type HospitalReportProgramRow = {
  rounds: readonly RoundReport[];
  extraRoundsCompleted: number;
  patientProgramId: string;
  patientHospitalRelationshipId: string;
  patient: {
    displayName: string;
    givenName: string | null;
    familyName: string | null;
    hospitalNumber: HospitalReportFact<string>;
  };
  currentRelationshipOsmAssignment: HospitalReportRecord<{
    displayName: string;
    assignedAt: string;
  }>;
  lifecycle: {
    /** ADR-0045: CARE_ENDED only with the INCLUDE_ENDED cohort. */
    status: PatientProgramDisplayState;
    startedAt: string;
    completedAt: HospitalReportFact<string>;
    /** Set only for a CARE_ENDED Program; it is not a completion date. */
    careEndedAt: string | null;
  };
  baseline: HospitalReportRecord<{
    recordedOn: string;
    measurements: HospitalReportMeasurementSet;
    heightCm: HospitalReportFact<number>;
    /** D8: unit approved as %. */
    hba1c: HospitalReportFact<number>;
    /** D8: confidence ruler approved as a 0-10 score. */
    confidenceScore: HospitalReportFact<number>;
    /** D7: staff-entered CVD risk score %, Before. */
    cvdRiskScore: HospitalReportFact<number>;
  }>;
  /** R1-E: round-1 results ("Before"); the dream card is round 3 (SR-D11). A skipped tool is MISSING. */
  serviceOne: {
    routine: HospitalReportServiceOneActivity;
    floatingChart: HospitalReportServiceOneActivity;
    dreamCard: HospitalReportServiceOneActivity;
    /** D8 + G-D7: 0-10 score of the Program's earliest-round ไม้บรรทัดวัดใจ (round 2 by the booklet guideline). */
    confidence: HospitalReportRecord<{ recordedAt: string; score: number; roundNumber: number }>;
  };
  /** G-D8: booklet records of the report template v2 PR2 columns. None is Follow-up-derived (V2-D9). */
  booklet: {
    /** ทางเลือกสุขภาพ of rounds 1 (W–Y) and 4 (BF–BH). */
    healthChoice: {
      round1: HospitalReportRecord<{ recordedAt: string; choice: PatientProgramHealthChoiceOption }>;
      round4: HospitalReportRecord<{ recordedAt: string; choice: PatientProgramHealthChoiceOption }>;
    };
    /** เป้าหมายพฤติกรรมเล็กๆ of round 1 (Z–AA, presence). */
    microHabit: HospitalReportServiceOneActivity;
    /** Round-2 ทบทวนแผนสุขภาพ (AB–AC, its planAdjusted). */
    planReview: HospitalReportRecord<{ recordedAt: string; planAdjusted: boolean }>;
  };
  goalPlans: {
    totalCount: number;
    items: readonly HospitalReportGoalPlan[];
    hasMore: boolean;
  };
  followups: {
    totalCount: number;
    items: readonly HospitalReportFollowup[];
    hasMore: boolean;
  };
  finalAssessment: HospitalReportRecord<{
    recordedAt: string;
    /** Date-only (YYYY-MM-DD); null for assessments recorded before service dates were captured. */
    serviceDate: string | null;
    measurements: HospitalReportMeasurementSet;
    hba1c: HospitalReportFact<number>;
    /** D7: staff-entered CVD risk score %, After. */
    cvdRiskScore: HospitalReportFact<number>;
  }>;
  roundVitals: {
    round1: HospitalReportRoundVitals;
    round2: HospitalReportRoundVitals;
  };
  /** Latest recorded round height, then Baseline used for After BMI; not an After measurement. */
  latestHeightCm: HospitalReportFact<number>;
  /** WB-DF-04: kg/m^2 values only; Before from the Baseline, After from the Final Assessment weight. */
  bmi: {
    baseline: HospitalReportFact<number>;
    after: HospitalReportFact<number>;
  };
  /**
   * PAM/PROMs from the screenings performed in the active plan of an opened round of this Program (R2-C). PAM = total score.
   * PROMs = มีปัญหา/ไม่มีปัญหา (Q6); a legacy combined screening still reports its PROMs total.
   */
  screening: ProgramScreeningReport;
  illnessDuration: HospitalReportFact<number>;
  /**
   * D9: self-reported PersonalExerciseEntry.durationMinutes, average minutes per week over the 28
   * Bangkok days before the Program start date (before) and before the Final Assessment service date
   * (after). NOT_RECORDED when no entry with a duration falls in the window or there is no Final
   * Assessment.
   */
  weeklyExercise: {
    before: HospitalReportFact<number>;
    after: HospitalReportFact<number>;
  };
};

export type HospitalReportCompactProgramRow = HospitalReportProgramRow & {
  completedRounds: number;
  latestServiceDate: string | null;
};

export type HospitalReportingPageProjection = {
  hospital: { id: string; hospitalCode: string; name: string };
  /** Phase F: whether Patients whose care ended are part of this report. */
  cohort: HospitalReportCohort;
  counts: HospitalReportingSummary;
  /** Full-cohort Program record-presence counts; independent of filters and pagination. */
  serviceProcess: HospitalReportingServiceProcessSummary;
  filters: HospitalReportFilters;
  roundProgress: { rounds: readonly number[]; afterRecorded: number; completed: number; careEnded: number };
  page: {
    items: readonly HospitalReportCompactProgramRow[];
    total: number;
    number: number;
    previousCursor: string | null;
    pageSize: number;
    nextCursor: string | null;
  };
};

/** The ADR-0013 Parent-to-Child dashboard values: relationships and Programs, no classification. */
export type HospitalReportingRelationshipSummary = {
  patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP"; value: number };
  relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP"; value: number };
  programs: { grain: "PATIENT_PROGRAM"; total: number; active: number; completed: number };
};

/** ADR-0045: `active` excludes the Programs that the end of care closed; total = active + completed + careEnded. */
export type HospitalReportingCohortSummary = Omit<HospitalReportingRelationshipSummary, "programs"> & {
  programs: HospitalReportingRelationshipSummary["programs"] & { careEnded: number };
};

export type HospitalReportingSummary = HospitalReportingCohortSummary & {
  /**
   * C-D1/C-D2: relationships of the same cohort as patientHospitalRelationships whose Patient profile's current
   * PatientClassification is DIABETES (DM) or RISK (Pre-DM). Unclassified Patients are in neither count.
   */
  classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP"; diabetes: number; risk: number };
};

export type ParentChildHospitalReportingSection<T> = {
  state: "AVAILABLE";
  value: T;
};

/**
 * Programs with the Service 1 result the workbook reports (round 1; dream card round 3). The four counts
 * overlap: one Program can hold several records, so they must never be summed.
 */
export type HospitalReportingServiceProcessSummary = {
  programsWithRoutineRecord: { grain: "PATIENT_PROGRAM"; value: number };
  programsWithFloatingChartRecord: { grain: "PATIENT_PROGRAM"; value: number };
  programsWithDreamCardRecord: { grain: "PATIENT_PROGRAM"; value: number };
  programsWithConfidenceRecord: { grain: "PATIENT_PROGRAM"; value: number };
};

export type ParentChildHospitalReportingServiceProcessSummary = HospitalReportingServiceProcessSummary;

export type ParentChildHospitalReportingProjection = {
  operation: "PARENT_CHILD_REPORT";
  access: "PARENT_OWNER";
  parent: { id: string; name: string };
  hospital: { id: string; name: string };
  content: {
    state: "AVAILABLE";
    dashboard: ParentChildHospitalReportingSection<HospitalReportingRelationshipSummary>;
    serviceProcess: ParentChildHospitalReportingSection<ParentChildHospitalReportingServiceProcessSummary>;
  };
};

export type ParentChildHospitalReportPageProjection = ParentChildHospitalReportingProjection;

export type HospitalReportingDataset = Omit<HospitalReportingPageProjection, "page" | "filters" | "roundProgress" | "serviceProcess"> & {
  programs: readonly HospitalReportProgramRow[];
};

export type NetworkReportingHospital = {
  id: string;
  hospitalCode: string;
  name: string;
  /** Tells same-named network Hospitals apart; the code is never shown. */
  createdAt: Date;
  kind: "PARENT" | "CHILD";
};

/** ADR-0025: one Hospital of a network export, with the same summary and rows its single-Hospital export holds. */
export type NetworkReportingSection = {
  hospital: NetworkReportingHospital;
  counts: HospitalReportingSummary;
  programs: readonly HospitalReportProgramRow[];
};

export type NetworkReportingDataset = {
  parent: { id: string; hospitalCode: string; name: string };
  cohort: HospitalReportingDataset["cohort"];
  /** Sums of the section counts. */
  counts: HospitalReportingSummary;
  /** The Parent first (when selected), then Children by name. */
  hospitals: readonly NetworkReportingSection[];
};

export const HOSPITAL_REPORT_UNAVAILABLE_FIELDS = {
  hospitalIdentity: { coverage: "SOURCE_BACKED", source: "Hospital.id/name/hospitalCode" },
  patientIdentity: {
    coverage: "SOURCE_BACKED",
    source: "PatientHospitalRelationship -> PatientProfile -> Person",
  },
  hospitalLocalId: {
    coverage: "SOURCE_BACKED",
    source: "PatientHospitalRelationship.hospitalNumber",
  },
  illnessDuration: { coverage: "DERIVED_WB_DF_11", source: "PatientHospitalHealthHistory.diagnosisYear (B.E.); current Bangkok year minus diagnosis year; current hospital-local history" },
  responsibleOsm: {
    coverage: "SOURCE_BACKED_RELATIONSHIP_CURRENT_ONLY",
    source: "PatientOsmAssignment with endedAt null",
    limitation: "Current relationship assignment is not historical Program or service attribution.",
  },
  baselineMeasurements: {
    coverage: "SOURCE_BACKED",
    source: "PatientProgram.initialBaselineId -> PatientBaseline",
  },
  baselineHeight: {
    coverage: "SOURCE_BACKED_REQUIRES_PROJECTION_EXTENSION",
    source: "PatientBaseline.heightCm",
  },
  baselineHba1c: {
    coverage: "SOURCE_BACKED_APPROVED_D8",
    source: "PatientBaseline.hba1c",
    limitation: "Unit approved as % (customer decision D8).",
  },
  baselineConfidence: {
    coverage: "SOURCE_BACKED_APPROVED_D8",
    source: "PatientProgramServiceOneConfidence.score of the Program's earliest round with a ruler (G-D7)",
    limitation:
      "Confidence ruler approved as a 0-10 score (customer decision D8). The Before column is the earliest-round ruler: round 2 by the booklet guideline (2026-12-11), round 1 for Programs that recorded it there; a Program without any ruler shows as not recorded. PatientBaseline.confidenceScore is not reported.",
  },
  cvdRisk: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientBaseline.cvdRiskScore (Before) and PatientFinalAssessment.cvdRiskScore (After)",
    limitation:
      "Staff-entered % 0-100, one decimal, optional; no calculation (D7, WB-DF-17). Records made before the field existed show as not recorded.",
  },
  bmi: {
    coverage: "DERIVED_WB_DF_04",
    source: "weight / (latest recorded height)^2 from PatientBaseline, PatientProgramRoundVitals and PatientFinalAssessment",
    limitation:
      "Value only (WB-DF-04): no category or interpretation. After uses the latest recorded height because Final Assessment records none.",
  },
  pamProms: {
    coverage: "SOURCE_BACKED_PROGRAM_SCOPED",
    source: "ScreeningAssessment.patientProgramId + instrument (screenings performed in the active plan of an opened round)",
    limitation: "Screenings recorded outside a Program round are not linked to a Program stage and are not reported.",
  },
  weeklyExercise: {
    coverage: "DERIVED_D9_SELF_REPORTED",
    source:
      "PersonalExerciseEntry.durationMinutes of the Patient profile: minutes in the 28 Asia/Bangkok days before the Program start date (Before) or the Final Assessment service date (After), divided by 4",
    limitation:
      "Self-reported by the Patient (ผู้ป่วยบันทึกเอง), not a clinical measurement; entries without a duration are not counted. Supersedes Wellness Q79 for this aggregate only (D9, WB-DF-16). Disclosure basis: Patient consent confirmed by the Product Owner 2026-10-16; the entries belong to the Patient profile, so every Hospital related to the Patient gets the same aggregate.",
  },
  serviceOne: {
    coverage: "SOURCE_BACKED_RECORD_PRESENCE",
    source:
      "Per-round Service 1 records (Phase R1, SR-D8): round 1 for กราฟวัดลอยจม / ตารางชีวิตของฉัน, round 3 for ความฝันของฉัน",
    limitation:
      "Record presence does not prove service delivery or outcome. A step skipped with a reason has no record and reports as ไม่ทำ.",
  },
  goalTargets: {
    coverage: "SOURCE_BACKED",
    source: "PatientGoalPlan and PatientGoalItem for the exact Program",
    limitation: "Targets are not observed achievement.",
  },
  followupFacts: {
    coverage: "SOURCE_BACKED",
    source: "PatientFollowup and PatientFollowupActivityProgress for the exact Program",
    limitation: "Recorded time and status do not prove an in-person encounter or treatment success.",
  },
  finalMeasurements: {
    coverage: "SOURCE_BACKED",
    source: "PatientFinalAssessment for the exact Program",
  },
  afterHba1c: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientFinalAssessment.hba1c",
    limitation: "Final Assessments recorded before HbA1c was captured show as not recorded.",
  },
  afterHeight: {
    coverage: "SOURCE_BACKED_LATEST_RECORDED",
    source: "Latest PatientProgramRoundVitals.heightCm through the opened rounds, then PatientBaseline.heightCm",
    limitation: "Final Assessment records no height of its own; this is the latest recorded height.",
  },
  serviceRoundMeasurements: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientProgramRoundVitals for rounds 1-12 or current-round PatientFollowup measurements for rounds 3-12",
    limitation: "Programs without round vitals recorded show as not recorded for rounds 1-2.",
  },
  achievement: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientFollowupActivityProgress.achievedDays over the source Goal Plan targetDays (BR-04)",
    limitation: "Follow-ups recorded before achieved days were captured cannot be scored.",
  },
  achieveScore: {
    coverage: "SOURCE_BACKED_STAFF_ENTERED_DERIVED_FALLBACK",
    source:
      "PatientProgramRoundAchieveScore.score per opened round (AS-D1); without one, rounds 3-6 use the BR-04 rate of the round's Program Follow-up",
    limitation:
      "Staff-entered % 0-100, one decimal, by the patient's Hospital OWNER/MEMBER (AS-1). Rounds 1-2 have no computed score (AS-D2). A completed round without a Follow-up shows ครั้งนี้ไม่ได้ติดตามผล on screen and leaves its workbook Follow-up cells empty (AS-D3).",
  },
  planAdjustmentObstacle: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientFollowup.planAdjusted / hasObstacle (BR-06/BR-07)",
    limitation: "Follow-ups recorded before these answers were captured show as not recorded.",
  },
  outcome: {
    coverage: "DERIVED_V2_D2",
    source: "Band of the exact BR-04 ratio achievedDays / targetDays of each Follow-up (report template v2)",
    limitation:
      "Below 0.5 ปรับปรุง, from 0.5 below 0.8 ปานกลาง, 0.8 and above ดีมาก (V2-D2). A Follow-up whose achievement cannot be computed has no outcome.",
  },
  achievedDaysByCategory: {
    coverage: "DERIVED_V2_D3",
    source: "BR-04 achieved days of applicable activities, split by the source Goal Plan template category FOOD / EXERCISE",
    limitation: "Empty when the achievement cannot be computed or the category has no applicable activity.",
  },
  planReview: {
    coverage: "DERIVED_V2_D4",
    source: "PatientFollowup source Goal Plan + followedPlan / reflectionNote (R2-F), or planAdjusted before R2 (D5)",
    limitation: "Written for rounds 3 and 4 only, and only when the round's Follow-up exists.",
  },
  healthChoice: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientProgramServiceOneHealthChoice.choice of rounds 1 (W–Y) and 4 (BF–BH) (G-D2, G-D8)",
    limitation: "✓ in the chosen path's column; ขอไปคิด/ปรึกษาครอบครัวก่อน or no record leaves all three empty.",
  },
  smallHealthGoal: {
    coverage: "SOURCE_BACKED_RECORD_PRESENCE",
    source: "PatientProgramServiceOneMicroHabit of round 1 (G-D3, G-D8)",
    limitation: "BR-02 presence: a record is ทำ, none is ไม่ทำ; the Program's first row only.",
  },
  patientClassificationCounts: {
    coverage: "SOURCE_BACKED_APPROVED_C_D1",
    source:
      "PatientClassification.classification (current) of each PatientHospitalRelationship's Patient profile, in the report cohort: DIABETES = เบาหวาน (DM), RISK = กลุ่มเสี่ยง (Pre-DM)",
    limitation:
      "Counted per Patient-Hospital relationship (C-D2); unclassified Patients are in neither count, so DM + Pre-DM can be below จำนวนเคส. Current classification only, not PatientClassificationHistory. The network total sums the Hospitals (C-D3).",
  },
  goalPlanAdjustment: {
    coverage: "SOURCE_BACKED_NEW_RECORDS",
    source: "PatientProgramServiceOnePlanReview.planAdjusted of round 2 (G-D4, G-D8)",
    limitation: "No round-2 review leaves both columns empty.",
  },
} as const;
