/**
 * Phase R2 booklet inputs shared by integration tests of other domains (Goal Plans, Follow-ups, reports).
 * New Goal Plans use template booklet-v1: food and exercise sections with their activity items.
 */
export const BOOKLET_GOAL_ITEMS = [
  { activityCode: "stop_sweet", targetDays: 4 },
  { activityCode: "cardio", targetDays: 3, targetValue: 15, targetUnit: "minutes" },
] as const;

export function bookletPlan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    goals: { weightLossKg: 3, waistCm: null, bloodSugarMgDl: 130, hba1cPercent: 7, customText: null },
    food: { notSet: false, planText: "งดน้ำหวาน", startDate: null },
    exercise: { notSet: false, planText: "เดินเร็วหลังอาหารเย็น", startDate: null },
    problemsAfterOneMonth: null,
    patientSignatureName: "ผู้ป่วยทดสอบ",
    witnessSignatureName: "พยานทดสอบ",
    ...overrides,
  };
}

/** The payload part of a booklet Goal Plan request (no scope or nonce). */
export function bookletGoalPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { items: BOOKLET_GOAL_ITEMS, booklet: bookletPlan(), ...overrides };
}

/**
 * G-D11: a 1-month plan (Program rounds 2-3: the first plan and a round-3 adjustment): food and exercise with
 * their activity items, no goals and no "หลังลองทำไปแล้ว 1 เดือน". The server sets the horizon from the round.
 */
export function oneMonthPlan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return bookletPlan({
    goals: { weightLossKg: null, waistCm: null, bloodSugarMgDl: null, hba1cPercent: null, customText: null },
    other: null,
    ...overrides,
  });
}

/** The payload part of a 1-month Goal Plan request (no scope or nonce). */
export function oneMonthGoalPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { items: BOOKLET_GOAL_ITEMS, booklet: oneMonthPlan(), ...overrides };
}

/** A dated life table with one row (R2-G). */
export function routineTable(routineDate = "2026-10-20"): Record<string, unknown> {
  return {
    routineDate,
    entries: [{ timeText: "06:00", activity: "ตื่นนอน ดื่มน้ำ", adjustment: "เดิน 15 นาที" }],
  };
}

/** The booklet dream card (R2-G). */
export function dreamCard(dream = "อยากเล่นกับหลานได้นานขึ้น"): Record<string, unknown> {
  return { dream, obstacle: null, weeklyGoal: "เดินเล่นกับหลานวันละ 10 นาที" };
}

/** G-D3: เป้าหมายพฤติกรรมเล็กๆ (booklet p.9). */
export function microHabit(goal = "ตื่นมาแกว่งแขน 15 นาที"): Record<string, unknown> {
  return { goal, targetDate: "2026-12-31", contractMade: true, companionName: null };
}

/** G-D2: ทางเลือกสุขภาพ (booklet p.8 / p.32). */
export function healthChoice(choice: "A" | "B" | "C" | "UNDECIDED" = "B"): Record<string, unknown> {
  return { choice, importantNow: "อยากเล่นกับหลานได้นาน", contactChannels: ["OSM"] };
}

/** G-D4: the round-2 ทบทวนแผนสุขภาพ. */
export function planReview(planAdjusted = true): Record<string, unknown> {
  return { followedPlan: true, whatHappened: "ทำได้บ้างบางวัน", planAdjusted, adjustmentNote: planAdjusted ? "ลดหวานเพิ่ม" : null };
}

/** A booklet PAM screening answer set (total 10, กลุ่มทั่วไป). */
export function pamScreeningResponses(): Record<string, unknown> {
  return { instrument: "PAM", responses: { answers: { "pam-1": 2, "pam-2": 2, "pam-3": 2, "pam-4": 2, "pam-5": 2 } } };
}

/** Fills R2 fields that tests of other concerns do not set; explicit input fields win. */
export function withDefaults<A, I, D, T>(
  service: (actor: A, input: I, dependencies?: D) => Promise<T>,
  defaults: Record<string, unknown>,
): (actor: A, input: I, dependencies?: D) => Promise<T> {
  return (actor, input, dependencies) =>
    service(actor, (typeof input === "object" && input !== null ? { ...defaults, ...input } : input) as I, dependencies);
}

/** G-D13: การเปลี่ยนแปลงของฉัน of round 1 ("ปัจจุบัน" and "อนาคต"). */
export function myChangeRoundOne(currentText = "เหนื่อยง่าย ปวดเข่า"): Record<string, unknown> {
  return { currentText, futureText: "เดินแล้วไม่เจ็บเข่า" };
}

/** G-D13: การเปลี่ยนแปลงของฉัน of round 5 ("3 เดือนต่อมา"). */
export function myChangeRoundFive(threeMonthsLaterText = "รอบเอวลดลง น้ำหนักลดลง"): Record<string, unknown> {
  return { threeMonthsLaterText };
}
