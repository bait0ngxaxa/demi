import { GOAL_PLAN_ROUND, isMyChangeRound, MIN_HEALTH_PATH_REVIEW_ROUND, PLAN_REVIEW_RECORD_ROUND } from "./round-catalog";
import type {
  PatientProgramRoundSkipReason,
  PatientProgramRoundStepCode,
} from "@prisma/client";

/**
 * ADR-0022 (plan-driven service rounds; supersedes SR-D1/SR-D4): every opened round has a materialized,
 * ordered plan. ROUND_GUIDELINES (the customer's booklets "แนวทางการทำงาน อสม." and "สมุดสุขภาพ DiActive
 * Journey", G-D1 2026-12-11; before that the Canva "ผลการจัดบริการ" boxes, 2026-10-21) only seeds the plans of
 * rounds 1-6, and ROUND_ITEM_CATALOG describes every item a plan can hold. A step covers one or more checklist
 * items; the plan position is the stepper order.
 */
export type RoundStepCode = PatientProgramRoundStepCode;

export type RoundStepKind =
  | "FORM"
  | "PER_ROUND_TOOL"
  | "SCREENING"
  | "GOAL_PLAN"
  | "FOLLOWUP_REVIEW"
  /** G-D4: round 2 "ทบทวนแผนสุขภาพ", answered by its own staff record (PatientProgramServiceOnePlanReview). */
  | "PLAN_REVIEW_RECORD"
  | "DERIVED"
  | "CUSTOM";

export type RoundStepDefinition = {
  code: RoundStepCode;
  label: string;
  kind: RoundStepKind;
  /** Checklist items this step satisfies (x/y counting is by item). */
  items: readonly string[];
  /** SR-D3: every checklist step can be skipped with a reason; only the summary cannot. */
  skippable: boolean;
};

/** Items 1-7 of every round, recorded together in the vitals step. */
export const VITALS_ITEMS = [
  "ชื่อ-สกุล",
  "อาชีพ",
  "น้ำหนัก",
  "ส่วนสูง",
  "รอบเอว",
  "ค่าน้ำตาล",
  "ความดัน",
] as const;

/** The measurements the vitals step needs; the order is the order the step UI lists them. */
export const VITALS_MEASUREMENTS = [
  "weight",
  "heightCm",
  "waistCircumference",
  "bloodSugar",
  "systolicBloodPressure",
  "diastolicBloodPressure",
] as const;

export type VitalsMeasurement = (typeof VITALS_MEASUREMENTS)[number];

/** FR-7b: a round's Follow-up holding any vitals measurement is staff vitals evidence of that round. */
export function followupHoldsVitals(
  followup: Partial<Record<VitalsMeasurement, number | null>> | null | undefined,
): boolean {
  return Boolean(followup && VITALS_MEASUREMENTS.some((measurement) => followup[measurement] != null));
}

export const VITALS_MEASUREMENT_LABELS: Readonly<Record<VitalsMeasurement, string>> = {
  weight: "น้ำหนัก",
  heightCm: "ส่วนสูง",
  waistCircumference: "รอบเอว",
  bloodSugar: "ค่าน้ำตาล",
  systolicBloodPressure: "ความดันตัวบน",
  diastolicBloodPressure: "ความดันตัวล่าง",
};

/**
 * Height is required in rounds 1-2. Later rounds may record it in the Follow-up (R2-D) and otherwise use
 * the latest recorded height (WB-DF-05), so it is never missing there.
 */
export function requiredVitalsMeasurements(roundNumber: number): readonly VitalsMeasurement[] {
  return roundNumber <= 2
    ? VITALS_MEASUREMENTS
    : VITALS_MEASUREMENTS.filter((measurement) => measurement !== "heightCm");
}

/** What a plan item is, independent of the round it is planned in (ADR-0022). */
export type RoundItemCatalogEntry = RoundStepDefinition & {
  /** May be planned in more than one round of a Program. */
  repeatable: boolean;
  /** Answered once per Program; later rounds reuse that answer (KNOW_SELF, PAM, PROMS, HEALTH_PATH). */
  oncePerProgram: boolean;
  /** G-D6: kept for history (enum, ledger, old plans) but not offered when adding an item to a plan. */
  retired?: boolean;
  /** Recorded by the assigned อสม. or the patient's hospital staff only (FR-D4a). */
  staffOnly: boolean;
  /** The registered patient may record it in their own open round (FR-D4a; enabled by FR-4). */
  patientRecordable: boolean;
};

type RoundItemFlags = Pick<RoundItemCatalogEntry, "repeatable" | "oncePerProgram" | "staffOnly" | "patientRecordable">;

const PER_ROUND: RoundItemFlags = { repeatable: true, oncePerProgram: false, staffOnly: false, patientRecordable: true };
const ONCE_PER_PROGRAM: RoundItemFlags = { repeatable: false, oncePerProgram: true, staffOnly: false, patientRecordable: true };
const STAFF_REVIEW: RoundItemFlags = { repeatable: true, oncePerProgram: false, staffOnly: true, patientRecordable: false };

function catalogEntry(
  code: RoundStepCode,
  label: string,
  kind: RoundStepKind,
  flags: RoundItemFlags,
  items: readonly string[] = [label],
): RoundItemCatalogEntry {
  return { code, label, kind, items, skippable: true, ...flags };
}

export const ROUND_ITEM_CATALOG: Readonly<Record<RoundStepCode, RoundItemCatalogEntry>> = {
  VITALS: catalogEntry("VITALS", "ข้อมูลทั่วไปและสัญญาณชีพ", "FORM", PER_ROUND, VITALS_ITEMS),
  // SR-D12: "รู้จักตัวฉันเอง" = the preferred name, also offered in the vitals step of round 1.
  KNOW_SELF: catalogEntry("KNOW_SELF", "รู้จักตัวฉันเอง", "FORM", ONCE_PER_PROGRAM),
  PAM: catalogEntry("PAM", "PAM", "SCREENING", ONCE_PER_PROGRAM),
  PROMS: catalogEntry("PROMS", "PROMs", "SCREENING", ONCE_PER_PROGRAM),
  FLOATING_CHART: catalogEntry("FLOATING_CHART", "กราฟวัดลอยจม", "PER_ROUND_TOOL", PER_ROUND),
  CONFIDENCE_RULER: catalogEntry("CONFIDENCE_RULER", "ไม้บรรทัดวัดใจ", "PER_ROUND_TOOL", PER_ROUND),
  ROUTINE: catalogEntry("ROUTINE", "ตารางชีวิตของฉัน", "PER_ROUND_TOOL", PER_ROUND),
  // SR-D9: derived from round 1 vitals; no form, so nobody records it. G-D6: no longer in a guideline and not
  // offered in "เพิ่มรายการ"; plans that already hold it keep it.
  HEALTH_PATH: { ...catalogEntry("HEALTH_PATH", "เส้นทางสุขภาพ", "DERIVED", { ...ONCE_PER_PROGRAM, patientRecordable: false }), retired: true },
  // Answered by the round's Follow-up plan review; round 2's guideline answers it with its own record (G-D4).
  HEALTH_PLAN_REVIEW: catalogEntry("HEALTH_PLAN_REVIEW", "ทบทวนแผนสุขภาพ", "FOLLOWUP_REVIEW", STAFF_REVIEW),
  DREAM_CARD: catalogEntry("DREAM_CARD", "ความฝันของฉัน", "PER_ROUND_TOOL", PER_ROUND),
  // Interim default, PENDING customer confirmation: answered by the round's Follow-up planAdjusted.
  HEALTHY_PLAN: catalogEntry("HEALTHY_PLAN", "แผนสุขภาพดีของฉัน", "GOAL_PLAN", STAFF_REVIEW),
  // SR-D9: read-only timeline of the rounds, DONE when the actor confirms the review (round 6).
  HEALTH_PATH_REVIEW: catalogEntry("HEALTH_PATH_REVIEW", "ทบทวนเส้นทางสุขภาพ", "DERIVED", STAFF_REVIEW),
  // FR-D2: a free-text item; its title is its label and it is DONE once marked "ทำแล้ว".
  CUSTOM: catalogEntry("CUSTOM", "รายการเพิ่มเติม", "CUSTOM", PER_ROUND),
  // G-D2: booklet p.8 / p.32, chosen in round 1 and again in round 4.
  HEALTH_CHOICE: catalogEntry("HEALTH_CHOICE", "ทางเลือกสุขภาพ", "PER_ROUND_TOOL", PER_ROUND),
  // G-D3: booklet "เส้นทางสุขภาพ — 1. เป้าหมายพฤติกรรมเล็กๆ (Micro-habits Tracker)", rounds 1-4.
  MICRO_HABIT: catalogEntry("MICRO_HABIT", "เส้นทางสุขภาพ · เป้าหมายพฤติกรรมเล็กๆ", "PER_ROUND_TOOL", PER_ROUND),
  // G-D13: booklet p.58 "การเปลี่ยนแปลงของฉัน — บันทึกการเดินทางของฉัน", rounds 1 and 5 only (MY_CHANGE_ROUNDS).
  MY_CHANGE: catalogEntry("MY_CHANGE", "การเปลี่ยนแปลงของฉัน", "PER_ROUND_TOOL", PER_ROUND),
};

/** A guideline step: the catalog entry, with this round's kind and label when they differ. */
function guidelineStep(code: RoundStepCode, kind?: RoundStepKind, label?: string): RoundStepDefinition {
  const entry = ROUND_ITEM_CATALOG[code];
  const stepLabel = label ?? entry.label;

  return { code, label: stepLabel, kind: kind ?? entry.kind, items: label ? [label] : entry.items, skippable: entry.skippable };
}

const VITALS_STEP = guidelineStep("VITALS");
const PLAN_REVIEW_STEP = guidelineStep("HEALTH_PLAN_REVIEW");
const RULER_STEP = guidelineStep("CONFIDENCE_RULER");
const ROUTINE_STEP = guidelineStep("ROUTINE");
const FLOATING_CHART_STEP = guidelineStep("FLOATING_CHART");
const HEALTH_CHOICE_STEP = guidelineStep("HEALTH_CHOICE");
const MICRO_HABIT_STEP = guidelineStep("MICRO_HABIT");
const MY_CHANGE_STEP = guidelineStep("MY_CHANGE");

/** G-D5: round 2 lists the Program's first Goal Plan as its own item. */
export const ROUND_TWO_HEALTHY_PLAN_LABEL = "แผนดูแลตนเองใน 1 เดือน";

/**
 * The guideline that seeds the plans of rounds 1-6 (G-D6, booklet guideline 2026-12-11); it is copied into
 * PatientProgramRoundPlanItem when a round opens, so changing it never rewrites the plan of an opened round.
 * PAM/PROMs stay in round 1 although the booklets do not have them: the report Before needs them.
 */
export const ROUND_GUIDELINES: Readonly<Record<number, readonly RoundStepDefinition[]>> = {
  1: [
    VITALS_STEP,
    guidelineStep("KNOW_SELF"),
    guidelineStep("PAM"),
    guidelineStep("PROMS"),
    FLOATING_CHART_STEP,
    ROUTINE_STEP,
    HEALTH_CHOICE_STEP,
    MICRO_HABIT_STEP,
    // G-D13: "ปัจจุบัน" and "อนาคต".
    MY_CHANGE_STEP,
  ],
  // G-D4/G-D5: round 2 reviews the round-1 plan in its own record and makes the first Goal Plan as its own item.
  2: [
    VITALS_STEP,
    guidelineStep("HEALTH_PLAN_REVIEW", "PLAN_REVIEW_RECORD"),
    RULER_STEP,
    MICRO_HABIT_STEP,
    guidelineStep("HEALTHY_PLAN", "GOAL_PLAN", ROUND_TWO_HEALTHY_PLAN_LABEL),
  ],
  // SR-D11: ความฝันของฉัน belongs to round 3.
  3: [VITALS_STEP, PLAN_REVIEW_STEP, RULER_STEP, guidelineStep("DREAM_CARD"), MICRO_HABIT_STEP],
  4: [VITALS_STEP, PLAN_REVIEW_STEP, FLOATING_CHART_STEP, ROUTINE_STEP, MICRO_HABIT_STEP, HEALTH_CHOICE_STEP, guidelineStep("HEALTHY_PLAN")],
  // G-D13: "3 เดือนต่อมา".
  5: [VITALS_STEP, PLAN_REVIEW_STEP, ROUTINE_STEP, MY_CHANGE_STEP],
  6: [VITALS_STEP, guidelineStep("HEALTH_PATH_REVIEW"), PLAN_REVIEW_STEP, RULER_STEP],
};

/** The guideline of a round; rounds 7-12 (FR-D3) have none and open with an empty plan. */
export function roundGuideline(roundNumber: number): readonly RoundStepDefinition[] {
  return ROUND_GUIDELINES[roundNumber] ?? [];
}

export function isStepInGuideline(roundNumber: number, stepCode: string): boolean {
  return roundGuideline(roundNumber).some((definition) => definition.code === stepCode);
}

/** Per-round tools (SR-D8); a result needs an active plan item of its round (DB trigger). */
export type PerRoundToolCode = "CONFIDENCE_RULER" | "ROUTINE" | "FLOATING_CHART" | "DREAM_CARD" | "HEALTH_CHOICE" | "MICRO_HABIT" | "MY_CHANGE";

export const ROUND_SKIP_REASON_LABELS: Readonly<Record<PatientProgramRoundSkipReason, string>> = {
  PATIENT_DECLINED: "ผู้ป่วยปฏิเสธ",
  PATIENT_UNABLE: "ผู้ป่วยทำไม่ได้",
  EQUIPMENT_UNAVAILABLE: "ไม่มีอุปกรณ์",
  OTHER: "อื่น ๆ",
  // FR-D1: recorded by the system for the items still unresolved when a round is ended.
  NOT_DONE_AT_CLOSE: "ยังไม่ได้ทำเมื่อจบบริการ",
};

export type RoundStepEvidence = {
  at: Date | null;
  byDisplayName: string | null;
  byPatient?: boolean;
  recordedRoundNumber?: number;
};

export type RoundStepSkipFact = {
  /** ADR-0022 (FR-1b): a skip belongs to one plan item. */
  planItemId: string;
  stepCode: RoundStepCode;
  reasonCode: PatientProgramRoundSkipReason;
  note: string | null;
  at: Date;
  byDisplayName: string | null;
};

export type RoundCompletionFact = {
  completedAt: Date;
  completedByDisplayName: string | null;
};

/** A recorded vitals source of a round and which of its measurements hold a value. */
export type RoundVitalsFact = RoundStepEvidence & {
  measurements: readonly VitalsMeasurement[];
  /** When the source was recorded; the latest of a round's two sources is the one shown. */
  recordedAt: Date;
};

export type RoundFollowupFact = RoundVitalsFact & {
  goalPlanLinked: boolean;
  planAdjusted: boolean | null;
  /** R2-F: ทำตามแผนได้/ไม่ได้; null for Follow-ups recorded before R2. */
  followedPlan: boolean | null;
  /** R2-F: "เกิดอะไรขึ้นบ้าง?" (reflectionNote) is not blank. */
  reflectionAnswered: boolean;
  /** The Goal Plan adjusted from this Follow-up, if any. */
  adjustedPlan: RoundStepEvidence | null;
};

/** One item of a round's plan. `id` is null in the guideline preview of a round not opened yet. */
export type RoundPlanItemFact = {
  id: string | null;
  stepCode: RoundStepCode;
  customTitle: string | null;
  position: number;
  removed: boolean;
  origin?: "GUIDELINE" | "ADDED";
  doneNote?: string | null;
  /** CUSTOM "ทำแล้ว". */
  done: RoundStepEvidence | null;
};

/** An opened round (PatientProgramRound) with all of its plan items, removed ones included. */
export type RoundPlanFact = {
  planItems: readonly RoundPlanItemFact[];
};

/** Plain facts of one Program, loaded once and shared by every status computation. */
export type ProgramRoundFacts = {
  programActive: boolean;
  preferredName: string | null;
  preferredNameEvidence?: RoundStepEvidence | null;
  /** R2-C: per instrument; a legacy combined screening fills both. */
  screenings: Readonly<Record<"PAM" | "PROMS", RoundStepEvidence | null>>;
  /** PatientProgramRoundVitals by round. */
  roundVitals: Partial<Record<number, RoundVitalsFact>>;
  /** The round's Follow-up (Follow-up k = round k + 2). */
  followups: Partial<Record<number, RoundFollowupFact>>;
  tools: Readonly<Record<PerRoundToolCode, Partial<Record<number, RoundStepEvidence>>>>;
  firstGoalPlan: RoundStepEvidence | null;
  /** G-D4: the round-2 ทบทวนแผนสุขภาพ record (PatientProgramServiceOnePlanReview). */
  roundTwoPlanReview?: RoundStepEvidence | null;
  healthPathReviewed: RoundStepEvidence | null;
  healthPathReviews?: Partial<Record<number, RoundStepEvidence>>;
  completions: Partial<Record<number, RoundCompletionFact>>;
  skips: Partial<Record<number, readonly RoundStepSkipFact[]>>;
  /** Opened rounds and their plans (ADR-0022). */
  rounds: Partial<Record<number, RoundPlanFact>>;
};

export type RoundStepStatus = "DONE" | "SKIPPED" | "TODO" | "LOCKED";

export type RoundStepState = RoundStepDefinition & {
  /** The plan item; null in the guideline preview of a round not opened yet. */
  planItemId: string | null;
  origin?: "GUIDELINE" | "ADDED";
  doneNote?: string | null;
  status: RoundStepStatus;
  evidence: RoundStepEvidence | null;
  skip: RoundStepSkipFact | null;
  /** VITALS only: required measurements without a value in the round's record; empty otherwise. */
  missingMeasurements: readonly VitalsMeasurement[];
};

export type RoundState =
  | "COMPLETED"
  | "IN_PROGRESS"
  | "NOT_STARTED"
  | "LOCKED";

export type RoundStatus = {
  roundNumber: number;
  state: RoundState;
  steps: readonly RoundStepState[];
  resolvedItems: number;
  totalItems: number;
  completion: RoundCompletionFact | null;
  /** Writes are accepted (SR-D5): Program active, round opened and open, previous round completed. */
  writable: boolean;
  /** FR-D1: at least one active plan item DONE while the round is writable, and no completion blocker. */
  canComplete: boolean;
  /** Why this round cannot be ended yet whatever its items say (Thai, shown as-is); null when nothing blocks it. */
  completionBlockedReason: string | null;
};

/**
 * Owner decision (2026-11-14, with D2): the first Goal Plan can only be made in round 2,
 * and every Program Follow-up (rounds 3+) reports on a Goal Plan, so round 2 cannot end without one.
 * G-D5: that plan is round 2's own HEALTHY_PLAN item ("แผนดูแลตนเองใน 1 เดือน"); the guard stays on the round, so
 * removing or skipping the item does not lift it.
 */
export const ROUND_GOAL_PLAN_REQUIRED_MESSAGE =
  "ต้องสร้างแผนสุขภาพก่อนจบบริการครั้งที่ 2 เพราะการติดตามผลตั้งแต่ครั้งที่ 3 ต้องบันทึกตามแผนนี้";

function roundCompletionBlockedReason(facts: ProgramRoundFacts, roundNumber: number): string | null {
  return roundNumber === GOAL_PLAN_ROUND && !facts.firstGoalPlan ? ROUND_GOAL_PLAN_REQUIRED_MESSAGE : null;
}

/** SR-D5: round 1, or the previous round completed; never a completed round. */
export function isRoundOpenForWrites(
  completedRounds: ReadonlySet<number>,
  roundNumber: number,
): boolean {
  return !completedRounds.has(roundNumber) && (roundNumber === 1 || completedRounds.has(roundNumber - 1));
}

/** The plan of a round: the opened round's plan, else the guideline as a preview (rounds 7-12: empty). */
export function roundPlan(facts: ProgramRoundFacts, roundNumber: number): readonly RoundPlanItemFact[] {
  return (
    facts.rounds[roundNumber]?.planItems ??
    roundGuideline(roundNumber).map((definition, index) => ({
      id: null,
      stepCode: definition.code,
      customTitle: null,
      position: index + 1,
      removed: false,
      done: null,
    }))
  );
}

/** A plan item's definition: its round's guideline step, else its catalog entry (CUSTOM: its own title). */
export function planItemDefinition(roundNumber: number, item: RoundPlanItemFact): RoundStepDefinition {
  if (item.stepCode === "CUSTOM") {
    const title = item.customTitle ?? ROUND_ITEM_CATALOG.CUSTOM.label;

    return { ...guidelineStep("CUSTOM"), label: title, items: [title] };
  }

  return (
    roundGuideline(roundNumber).find((definition) => definition.code === item.stepCode) ??
    guidelineStep(item.stepCode)
  );
}

/** A round's vitals sources, latest recorded first: its round vitals and its Follow-up measurements. */
function roundVitalsSources(facts: ProgramRoundFacts, roundNumber: number): readonly RoundVitalsFact[] {
  return [facts.roundVitals[roundNumber], facts.followups[roundNumber]]
    .filter((source): source is RoundVitalsFact => source !== undefined)
    .sort((left, right) => right.recordedAt.getTime() - left.recordedAt.getTime());
}

function missingFrom(source: RoundVitalsFact | undefined, roundNumber: number): readonly VitalsMeasurement[] {
  const recorded = source?.measurements ?? [];

  return requiredVitalsMeasurements(roundNumber).filter((measurement) => !recorded.includes(measurement));
}

/**
 * Items 1-7 count as done when either source holds every required measurement (the latest such source is
 * the evidence); otherwise the latest source's missing measurements are reported.
 */
function vitalsOutcome(
  facts: ProgramRoundFacts,
  roundNumber: number,
): { evidence: RoundStepEvidence | null; missing: readonly VitalsMeasurement[] } {
  const sources = roundVitalsSources(facts, roundNumber);
  const complete = sources.find((source) => missingFrom(source, roundNumber).length === 0);

  return complete
    ? { evidence: { at: complete.at, byDisplayName: complete.byDisplayName, byPatient: complete.byPatient }, missing: [] }
    : { evidence: null, missing: missingFrom(sources[0], roundNumber) };
}

/** How DONE is computed for each step (single source for every view and the completion guard). */
function stepEvidence(
  facts: ProgramRoundFacts,
  roundNumber: number,
  definition: RoundStepDefinition,
  item: RoundPlanItemFact,
): RoundStepEvidence | null {
  const followup = facts.followups[roundNumber] ?? null;

  switch (definition.code) {
    case "VITALS":
      return vitalsOutcome(facts, roundNumber).evidence;
    case "CUSTOM":
      return item.done;
    case "KNOW_SELF":
      return facts.preferredName ? facts.preferredNameEvidence ?? { at: null, byDisplayName: null } : null;
    case "PAM":
    case "PROMS":
      return facts.screenings[definition.code];
    case "CONFIDENCE_RULER":
    case "ROUTINE":
    case "FLOATING_CHART":
    case "DREAM_CARD":
    case "HEALTH_CHOICE":
    case "MICRO_HABIT":
    case "MY_CHANGE":
      return facts.tools[definition.code][roundNumber] ?? null;
    case "HEALTH_PATH":
      return facts.roundVitals[1] ?? null;
    case "HEALTH_PATH_REVIEW":
      return facts.healthPathReviews ? facts.healthPathReviews[roundNumber] ?? null : roundNumber === MIN_HEALTH_PATH_REVIEW_ROUND ? facts.healthPathReviewed : null;
    case "HEALTH_PLAN_REVIEW":
      if (definition.kind === "GOAL_PLAN") {
        return facts.firstGoalPlan;
      }
      // G-D4: round 2 has no Follow-up; its own review record answers it. Rounds 3+ keep followupReviewedPlan.
      if (definition.kind === "PLAN_REVIEW_RECORD") {
        return roundNumber === PLAN_REVIEW_RECORD_ROUND ? facts.roundTwoPlanReview ?? null : null;
      }

      return followup && followupReviewedPlan(followup) ? followup : null;
    case "HEALTHY_PLAN":
      // G-D5: round 2's "แผนดูแลตนเองใน 1 เดือน" is the Program's first Goal Plan.
      if (roundNumber === GOAL_PLAN_ROUND) {
        return facts.firstGoalPlan;
      }

      // Interim rule: false = current plan confirmed; true = a new plan adjusted from that Follow-up.
      if (!followup || followup.planAdjusted === null) {
        return null;
      }

      return followup.planAdjusted ? followup.adjustedPlan : followup;
    default:
      return null;
  }
}

/**
 * ทบทวนแผน (HEALTH_PLAN_REVIEW of rounds 3+) is done by a Follow-up linked to its source Goal Plan that answers
 * R2-F: ทำตามแผนได้/ไม่ได้ and a non-blank "เกิดอะไรขึ้นบ้าง?". Follow-ups recorded before R2 have no followedPlan
 * and keep D5: "ปรับแผน" answered. The round page and the report (V2-D4) both use this rule.
 */
export function followupReviewedPlan(
  followup: Pick<RoundFollowupFact, "goalPlanLinked" | "followedPlan" | "reflectionAnswered" | "planAdjusted">,
): boolean {
  if (!followup.goalPlanLinked) return false;
  if (followup.followedPlan !== null) return followup.reflectionAnswered;
  return followup.planAdjusted !== null;
}

/** A round's status over `plan`: active items in position order; removed items are ignored. */
export function computeRoundStatus(
  facts: ProgramRoundFacts,
  roundNumber: number,
  plan: readonly RoundPlanItemFact[],
): RoundStatus {
  const completedRounds = new Set(
    Object.keys(facts.completions).map((value) => Number(value)),
  );
  const completion = facts.completions[roundNumber] ?? null;
  const locked = !completion && roundNumber > 1 && !completedRounds.has(roundNumber - 1);
  const skips = facts.skips[roundNumber] ?? [];
  // Only the pre-booklet round-2 guideline seeded ROUTINE. Removed items still identify that plan.
  const legacyRoundTwoPlan = roundNumber === GOAL_PLAN_ROUND &&
    plan.some((item) => item.stepCode === "ROUTINE" && item.origin === "GUIDELINE");
  const activeItems = plan.filter((item) => !item.removed).sort((left, right) => left.position - right.position);
  const steps: RoundStepState[] = activeItems.map((item) => {
    const definition = legacyRoundTwoPlan && item.stepCode === "HEALTH_PLAN_REVIEW"
      ? guidelineStep("HEALTH_PLAN_REVIEW", "GOAL_PLAN")
      : planItemDefinition(roundNumber, item);
    const recorded = stepEvidence(facts, roundNumber, definition, item);
    const storedSkip = item.id === null ? null : skips.find((candidate) => candidate.planItemId === item.id) ?? null;
    // A later Program-level answer cannot rewrite the history of a closed round. Auto-close skips
    // prove the item was TODO at close; manual skips may only be replaced before that close.
    const frozenSkip = completion && storedSkip && (storedSkip.reasonCode === "NOT_DONE_AT_CLOSE" || (recorded?.recordedRoundNumber !== undefined && recorded.recordedRoundNumber > roundNumber));
    const evidence = frozenSkip ? null : recorded;
    const skip = evidence ? null : storedSkip;
    const status: RoundStepStatus = evidence ? "DONE" : skip ? "SKIPPED" : locked ? "LOCKED" : "TODO";

    const missingMeasurements = definition.code === "VITALS" ? vitalsOutcome(facts, roundNumber).missing : [];

    return { ...definition, planItemId: item.id, origin: item.origin, doneNote: item.doneNote, status, evidence, skip, missingMeasurements };
  });
  const resolved = steps.filter((state) => state.status === "DONE" || state.status === "SKIPPED");
  const completionBlockedReason = completion ? null : roundCompletionBlockedReason(facts, roundNumber);
  const resolvedItems = resolved.reduce((total, state) => total + state.items.length, 0);
  const totalItems = steps.reduce((total, state) => total + state.items.length, 0);
  const writable =
    facts.programActive && facts.rounds[roundNumber] !== undefined && isRoundOpenForWrites(completedRounds, roundNumber);
  const state: RoundState = completion
    ? "COMPLETED"
    : locked
      ? "LOCKED"
      : resolved.length > 0
        ? "IN_PROGRESS"
        : "NOT_STARTED";

  return {
    roundNumber,
    state,
    steps,
    resolvedItems,
    totalItems,
    completion,
    writable,
    canComplete: writable && steps.some((step) => step.status === "DONE") && !completionBlockedReason,
    completionBlockedReason,
  };
}

export const ROUND_SUMMARY_STEP = "SUMMARY" as const;

/** G-D13: การเปลี่ยนแปลงของฉัน belongs to rounds 1 and 5 (DB CHECK). */
export const MY_CHANGE_UNAVAILABLE_REASON = "การเปลี่ยนแปลงของฉันบันทึกได้ในครั้งที่ 1 และ 5";

/** Shared by plan writers and the editor's disabled choices. Authorization is checked separately. */
export function roundPlanItemUnavailableReason(facts: ProgramRoundFacts, roundNumber: number, stepCode: RoundStepCode): string | null {
  const current = computeRoundStatus(facts, roundNumber, roundPlan(facts, roundNumber));
  if (stepCode !== "CUSTOM" && current.steps.some((step) => step.code === stepCode)) return "รายการนี้อยู่ในแผนแล้ว";
  if (ROUND_ITEM_CATALOG[stepCode].oncePerProgram && Object.keys(facts.rounds).some((key) => {
    const otherRound = Number(key);
    return otherRound !== roundNumber && computeRoundStatus(facts, otherRound, roundPlan(facts, otherRound)).steps.some((step) => step.code === stepCode && step.status === "DONE");
  })) return "รายการนี้ทำแล้วในโปรแกรมนี้";
  if (ROUND_ITEM_CATALOG[stepCode].retired) return "รายการนี้ไม่อยู่ในแนวทางการจัดบริการแล้ว";
  if (stepCode === "MY_CHANGE" && !isMyChangeRound(roundNumber)) return MY_CHANGE_UNAVAILABLE_REASON;
  // G-D4/G-D5: round 2 makes the first Goal Plan and reviews the round-1 plan without one.
  if (roundNumber !== GOAL_PLAN_ROUND && ["HEALTH_PLAN_REVIEW", "HEALTHY_PLAN"].includes(stepCode) && !facts.firstGoalPlan) return "ต้องมีแผนสุขภาพก่อนเพิ่มรายการนี้";
  if (stepCode === "HEALTH_PATH_REVIEW" && (roundNumber < MIN_HEALTH_PATH_REVIEW_ROUND || !facts.roundVitals[1])) return "ทบทวนเส้นทางสุขภาพได้ตั้งแต่ครั้งที่ 6 และต้องมีสัญญาณชีพครั้งที่ 1";
  return null;
}

/**
 * SR-D7: after saving `afterCode`, go to the next unresolved step after it, then any unresolved step
 * before it, then the summary.
 */
export function nextRoundStep(
  steps: readonly RoundStepState[],
  afterCode: string | null,
): string {
  const index = afterCode ? steps.findIndex((state) => roundStepKey(state) === afterCode) : -1;
  const ordered = [...steps.slice(index + 1), ...steps.slice(0, Math.max(index, 0))];
  const next = ordered.find((state) => state.status === "TODO");

  return next ? roundStepKey(next) : ROUND_SUMMARY_STEP;
}

/** CUSTOM titles may repeat, so navigation uses the materialized item identity. */
export function roundStepKey(step: Pick<RoundStepState, "code" | "planItemId">): string {
  return step.code === "CUSTOM" && step.planItemId ? step.planItemId : step.code;
}
