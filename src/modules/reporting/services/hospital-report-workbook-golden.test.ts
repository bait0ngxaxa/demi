import { readFile } from "node:fs/promises";
import { join } from "node:path";

import ExcelJS from "exceljs";
import { PatientProgramStatus } from "@prisma/client";
import { beforeAll, describe, expect, it } from "vitest";

import type {
  HospitalReportFollowup,
  HospitalReportProgramRow,
  HospitalReportingDataset,
} from "../projections/hospital-report-projection";
import type { RoundReport } from "../projections/round-report-projection";
import { generateHospitalReportWorkbook } from "./hospital-report-workbook-service";

/**
 * Golden column contract for the customer workbook DoD (BF-GAP-WB-00 §4).
 * Every customer column of the first data row is pinned. When a slice closes a
 * gap, update the expected value and its DoD status in the same change.
 */

type DodStatus = "SOURCE_READY" | "DECISION_OPEN" | "SOURCE_MISSING";
type CellValue = string | number | null;
type ColumnContract = readonly [column: string, expected: CellValue, status: DodStatus];

// The former unavailable reasons; the workbook now leaves every unavailable value empty.
const CHECK = "\u2713";
const UNAVAILABLE_LABELS = new Set([
  "ไม่มีแหล่งข้อมูลในระบบ",
  "ยังไม่พร้อมใช้งาน: หน่วยหรือความหมายยังไม่ได้รับรอง",
  "ยังไม่พร้อมใช้งาน: ไม่มีข้อมูลที่ผูกกับ Program นี้",
  "ยังไม่พร้อมใช้งาน: ยังไม่มีสูตรที่ได้รับรอง",
]);

const programId = "33333333-3333-4333-8333-333333333333";
const relationshipId = "22222222-2222-4222-8222-222222222222";
/** ADR-0037: column D "ID" is the national ID (a synthetic test value), never the HN. */
const NATIONAL_ID = "1000000000009";
const NATIONAL_IDS: ReadonlyMap<string, string> = new Map([[relationshipId, NATIONAL_ID]]);
const STARTED_AT = "2026-07-01T03:00:00.000Z";
const COMPLETED_AT = "2026-10-01T03:00:00.000Z";

// Follow-ups 1–4 carry the new structured facts; Follow-up 5 is a legacy record without them.
// Days achieved per Follow-up as [food (stop_sweet, target 4), exercise (exercise_walk, target 3)]:
// 7/7 = 1.0 ดีมาก, 4/7 ≈ 0.57 ปานกลาง, 6/7 ≈ 0.86 ดีมาก, 2/7 ≈ 0.29 ปรับปรุง (V2-D2).
const ACHIEVED_DAYS_BY_CATEGORY = [[4, 3], [2, 2], [3, 3], [1, 1]] as const;
const OUTCOMES = ["ดีมาก", "ปานกลาง", "ดีมาก", "ปรับปรุง"] as const;
// V2-D4: Follow-up 2 did not review its plan.
const PLAN_REVIEWED = [true, false, true, true] as const;
const FOLLOWUP_TARGET_DAYS = 7;

function followupAt(index: number): HospitalReportFollowup {
  const days = ACHIEVED_DAYS_BY_CATEGORY[index];
  const achievedDays = days === undefined ? undefined : days[0] + days[1];
  const recordedAt = `2026-0${7 + Math.floor(index / 2)}-${index % 2 === 0 ? "10" : "24"}T03:00:00.000Z`;
  return {
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, "0")}`,
    roundNumber: index + 1,
    recordedAt,
    // Service dates are a day earlier than the recorded date to prove the report uses them.
    serviceDate: achievedDays === undefined ? null : `2026-0${7 + Math.floor(index / 2)}-${index % 2 === 0 ? "09" : "23"}`,
    planAdjusted: achievedDays === undefined ? null : index % 2 === 1,
    hasObstacle: achievedDays === undefined ? null : index === 3,
    planReviewed: PLAN_REVIEWED[index] ?? false,
    achievedDaysByCategory: { food: days?.[0] ?? null, exercise: days?.[1] ?? null },
    achievement: achievedDays === undefined
      ? null
      : {
          achievedDays,
          targetDays: FOLLOWUP_TARGET_DAYS,
          ratePercent: Math.round((achievedDays * 100) / FOLLOWUP_TARGET_DAYS),
          aboveThreshold: achievedDays * 100 > 70 * FOLLOWUP_TARGET_DAYS,
        },
    measurements: {
      bloodSugar: { state: "RECORDED", value: 120 - index },
      weight: { state: "RECORDED", value: 72 - index * 0.5 },
      waistCircumference: { state: "NOT_RECORDED" },
      systolicBloodPressure: { state: "NOT_RECORDED" },
      diastolicBloodPressure: { state: "NOT_RECORDED" },
    },
    activityProgress: [
      { activityCode: "stop_sweet", activityLabel: "ลดหวาน", status: "DONE", achievedDays: days?.[0] ?? null },
      { activityCode: "exercise_walk", activityLabel: "เดินออกกำลังกาย", status: "DONE", achievedDays: days?.[1] ?? null },
    ],
  };
}

function rateCell(followup: HospitalReportFollowup): CellValue {
  return followup.achievement === null ? null : followup.achievement.ratePercent / 100;
}

function roundVitals(
  serviceDate: string,
  bloodSugar: number,
  weight: number,
): HospitalReportProgramRow["roundVitals"]["round1"] {
  return {
    state: "PRESENT",
    value: {
      serviceDate,
      measurements: {
        bloodSugar: { state: "RECORDED", value: bloodSugar },
        weight: { state: "RECORDED", value: weight },
        waistCircumference: { state: "NOT_RECORDED" },
        systolicBloodPressure: { state: "NOT_RECORDED" },
        diastolicBloodPressure: { state: "NOT_RECORDED" },
      },
      heightCm: { state: "RECORDED", value: 162 },
    },
  };
}

const FOLLOWUPS = Array.from({ length: 5 }, (_, index) => followupAt(index));

function goldenProgram(): HospitalReportProgramRow {
  return {
    rounds: [], extraRoundsCompleted: 0,
    patientProgramId: programId,
    patientHospitalRelationshipId: relationshipId,
    patient: {
      displayName: "สมหญิง รักษ์สุขภาพ",
      givenName: "สมหญิง",
      familyName: "รักษ์สุขภาพ",
      hospitalNumber: { state: "RECORDED", value: "HN-0001" },
    },
    currentRelationshipOsmAssignment: {
      state: "PRESENT",
      value: { displayName: "อสม. สมศรี", assignedAt: "2026-06-15T03:00:00.000Z" },
    },
    lifecycle: {
      status: PatientProgramStatus.COMPLETED,
      startedAt: STARTED_AT,
      completedAt: { state: "RECORDED", value: COMPLETED_AT },
      careEndedAt: null,
    },
    baseline: {
      state: "PRESENT",
      value: {
        recordedOn: "2026-06-30T00:00:00.000Z",
        measurements: {
          bloodSugar: { state: "RECORDED", value: 128 },
          weight: { state: "RECORDED", value: 74.5 },
          waistCircumference: { state: "RECORDED", value: 92 },
          systolicBloodPressure: { state: "RECORDED", value: 138 },
          diastolicBloodPressure: { state: "RECORDED", value: 88 },
        },
        heightCm: { state: "RECORDED", value: 162 },
        hba1c: { state: "RECORDED", value: 7.4 },
        confidenceScore: { state: "RECORDED", value: 6 },
        cvdRiskScore: { state: "RECORDED", value: 12.5 },
      },
    },
    serviceOne: {
      routine: { state: "PRESENT", value: { recordedAt: "2026-07-02T03:00:00.000Z" } },
      floatingChart: { state: "PRESENT", value: { recordedAt: "2026-07-02T03:00:00.000Z" } },
      dreamCard: { state: "MISSING" },
      // G-D7: the earliest-round ruler (round 2 by the booklet guideline).
      confidence: { state: "PRESENT", value: { recordedAt: "2026-07-09T03:00:00.000Z", score: 6, roundNumber: 2 } },
    },
    // G-D8: ทาง B in round 1, a round-1 micro-habit, round 2 adjusted the plan, ทาง C in round 4.
    booklet: {
      healthChoice: {
        round1: { state: "PRESENT", value: { recordedAt: "2026-07-02T03:00:00.000Z", choice: "B" } },
        round4: { state: "PRESENT", value: { recordedAt: "2026-07-30T03:00:00.000Z", choice: "C" } },
      },
      microHabit: { state: "PRESENT", value: { recordedAt: "2026-07-02T03:00:00.000Z" } },
      planReview: { state: "PRESENT", value: { recordedAt: "2026-07-09T03:00:00.000Z", planAdjusted: true } },
    },
    goalPlans: {
      totalCount: 1,
      hasMore: false,
      items: [{
        id: "55555555-5555-4555-8555-555555555555",
        roundNumber: 1,
        primaryGoalCode: "weight",
        primaryGoalLabel: "น้ำหนักลด",
        items: [
          {
            activityCode: "stop_sweet",
            activityLabel: "ลดหวาน",
            category: "FOOD",
            targetDays: 4,
            targetValue: { state: "NOT_RECORDED" },
            targetUnit: { state: "NOT_RECORDED" },
          },
          {
            activityCode: "exercise_walk",
            activityLabel: "เดินออกกำลังกาย",
            category: "EXERCISE",
            targetDays: 3,
            targetValue: { state: "RECORDED", value: 30 },
            targetUnit: { state: "RECORDED", value: "minutes" },
          },
        ],
      }],
    },
    followups: { totalCount: FOLLOWUPS.length, items: FOLLOWUPS, hasMore: false },
    finalAssessment: {
      state: "PRESENT",
      value: {
        recordedAt: "2026-09-30T03:00:00.000Z",
        serviceDate: "2026-09-29",
        measurements: {
          bloodSugar: { state: "RECORDED", value: 108 },
          weight: { state: "RECORDED", value: 69 },
          waistCircumference: { state: "RECORDED", value: 86 },
          systolicBloodPressure: { state: "RECORDED", value: 126 },
          diastolicBloodPressure: { state: "RECORDED", value: 80 },
        },
        hba1c: { state: "RECORDED", value: 6.8 },
        cvdRiskScore: { state: "RECORDED", value: 9.8 },
      },
    },
    roundVitals: {
      round1: roundVitals("2026-07-02", 118, 74),
      round2: roundVitals("2026-07-09", 112, 73),
    },
    latestHeightCm: { state: "RECORDED", value: 162 },
    bmi: {
      baseline: { state: "RECORDED", value: 28.4 },
      after: { state: "RECORDED", value: 26.3 },
    },
    // A legacy combined screening (legacy-prototype-v1) keeps its PAM and PROMs totals.
    screening: {
      pam: { state: "PRESENT", value: { submittedAt: "2026-07-02T03:00:00.000Z", score: 15 } },
      proms: { state: "PRESENT", value: { submittedAt: "2026-07-02T03:00:00.000Z", legacyTotal: 18 } },
    },
    illnessDuration: { state: "RECORDED", value: 9 },
    weeklyExercise: { before: { state: "RECORDED", value: 37.5 }, after: { state: "RECORDED", value: 150 } },
  };
}

function goldenDataset(): HospitalReportingDataset {
  return {
    hospital: { id: "11111111-1111-4111-8111-111111111111", hospitalCode: "GOLD-01", name: "รพ.สต. ทดสอบ" },
    cohort: "ACTIVE",
    counts: {
      patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 1 },
      relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 0 },
      programs: { grain: "PATIENT_PROGRAM", total: 1, active: 0, completed: 1, careEnded: 0 },
      classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes: 1, risk: 0 },
    },
    programs: [goldenProgram()],
  };
}

const DATE_CELLS: Readonly<Record<string, string>> = {
  [STARTED_AT]: "date:2026-07-01",
  [COMPLETED_AT]: "date:2026-10-01",
};

function dateToken(iso: string): string {
  return DATE_CELLS[iso] ?? `date:${iso.slice(0, 10)}`;
}

const DASHBOARD_ROUND_LETTERS = ["Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "AA", "AB", "AC", "AD", "AE", "AF", "AG", "AH"] as const;

// R24A-D11: round 1 = Service 1, round 2 = Goal Plan, rounds 3–6 = Follow-ups 1–4.
function dashboardRoundColumns(): ColumnContract[] {
  const followups = FOLLOWUPS.slice(0, 4);
  return DASHBOARD_ROUND_LETTERS.map((column, index): ColumnContract => {
    const round = Math.floor(index / 3) + 1;
    const field = index % 3;
    if (round <= 2) {
      // Phase A: rounds 1-2 DTX/BW come from PatientProgramRoundVitals; AS-D2: the score is staff-entered only.
      if (field === 2) return [column, null, "SOURCE_READY"];
      const vitals = round === 1 ? [118, 74] : [112, 73];
      return [column, vitals[field] ?? null, "SOURCE_READY"];
    }
    const followup = followups[round - 3];
    if (!followup) return [column, null, "SOURCE_READY"];
    if (field === 0) return [column, followup.measurements.bloodSugar.state === "RECORDED" ? followup.measurements.bloodSugar.value : null, "SOURCE_READY"];
    if (field === 1) return [column, followup.measurements.weight.state === "RECORDED" ? followup.measurements.weight.value : null, "SOURCE_READY"];
    return [column, rateCell(followup), "SOURCE_READY"];
  });
}

const DASHBOARD_ROW_9: readonly ColumnContract[] = [
  ["A", 1, "SOURCE_READY"],
  ["B", "สมหญิง", "SOURCE_READY"],
  ["C", "รักษ์สุขภาพ", "SOURCE_READY"],
  ["D", NATIONAL_ID, "SOURCE_READY"],
  ["E", 9, "SOURCE_READY"],
  ["F", "อสม. สมศรี", "SOURCE_READY"],
  ["G", dateToken(STARTED_AT), "SOURCE_READY"],
  // D7/D8: staff-entered CVD risk % and HbA1c %.
  ["H", 12.5, "SOURCE_READY"],
  ["I", 7.4, "SOURCE_READY"],
  ["J", 128, "SOURCE_READY"],
  ["K", 74.5, "SOURCE_READY"],
  ["L", 28.4, "SOURCE_READY"],
  ["M", 162, "SOURCE_READY"],
  ["N", 92, "SOURCE_READY"],
  ["O", 138, "SOURCE_READY"],
  ["P", 88, "SOURCE_READY"],
  ...dashboardRoundColumns(),
  ["AI", dateToken(COMPLETED_AT), "SOURCE_READY"],
  ["AJ", 9.8, "SOURCE_READY"],
  ["AK", 6.8, "SOURCE_READY"],
  ["AL", 108, "SOURCE_READY"],
  ["AM", 69, "SOURCE_READY"],
  ["AN", 26.3, "SOURCE_READY"],
  ["AO", 86, "SOURCE_READY"],
  ["AP", 126, "SOURCE_READY"],
  ["AQ", 80, "SOURCE_READY"],
];

type ServiceFollowupField =
  | "date" | "reviewed" | "notReviewed" | "food" | "exercise" | "rate" | "outcome"
  | "adjusted" | "notAdjusted" | "obstacle" | "noObstacle";

// Report template v2 blocks of Follow-ups 1–4 (rounds 3–6); ความฝันของฉัน and ทางเลือกสุขภาพ are pinned separately.
const SERVICE_FOLLOWUP_BLOCKS: readonly (readonly (readonly [string, ServiceFollowupField])[])[] = [
  [["AJ", "date"], ["AK", "reviewed"], ["AL", "notReviewed"], ["AM", "obstacle"], ["AN", "noObstacle"],
    ["AQ", "food"], ["AR", "exercise"], ["AS", "rate"], ["AT", "outcome"]],
  [["AU", "date"], ["AV", "reviewed"], ["AW", "notReviewed"], ["AX", "food"], ["AY", "exercise"], ["AZ", "rate"],
    ["BA", "outcome"], ["BB", "adjusted"], ["BC", "notAdjusted"], ["BD", "obstacle"], ["BE", "noObstacle"]],
  [["BI", "date"], ["BJ", "food"], ["BK", "exercise"], ["BL", "rate"], ["BM", "outcome"],
    ["BN", "adjusted"], ["BO", "notAdjusted"], ["BP", "obstacle"], ["BQ", "noObstacle"]],
  [["BR", "date"], ["BS", "food"], ["BT", "exercise"], ["BU", "rate"], ["BV", "outcome"],
    ["BW", "adjusted"], ["BX", "notAdjusted"], ["BY", "obstacle"], ["BZ", "noObstacle"]],
];

const answer = (value: boolean | null): [CellValue, CellValue] =>
  value === null ? [null, null] : value ? [CHECK, null] : [null, CHECK];

function followupFieldValue(followup: HospitalReportFollowup, slot: number, field: ServiceFollowupField): CellValue {
  switch (field) {
    case "date":
      return dateToken(followup.serviceDate === null ? followup.recordedAt : `${followup.serviceDate}T00:00:00.000Z`);
    case "reviewed": return answer(followup.planReviewed)[0];
    case "notReviewed": return answer(followup.planReviewed)[1];
    case "food": return ACHIEVED_DAYS_BY_CATEGORY[slot]?.[0] ?? null;
    case "exercise": return ACHIEVED_DAYS_BY_CATEGORY[slot]?.[1] ?? null;
    case "rate": return rateCell(followup);
    case "outcome": return OUTCOMES[slot] ?? null;
    case "adjusted": return answer(followup.planAdjusted)[0];
    case "notAdjusted": return answer(followup.planAdjusted)[1];
    case "obstacle": return answer(followup.hasObstacle)[0];
    case "noObstacle": return answer(followup.hasObstacle)[1];
  }
}

function followupServiceColumns(): ColumnContract[] {
  const followups = FOLLOWUPS.slice(0, 4);
  return SERVICE_FOLLOWUP_BLOCKS.flatMap((block, slot): ColumnContract[] => {
    const followup = followups[slot];
    return block.map(([column, field]): ColumnContract => [
      column,
      followup ? followupFieldValue(followup, slot, field) : null,
      "SOURCE_READY",
    ]);
  });
}

// G-D8: the booklet columns (report template v2 PR2).
const SERVICE_BOOKLET_COLUMNS: readonly ColumnContract[] = [
  ["W", null, "SOURCE_READY"],
  ["X", CHECK, "SOURCE_READY"],
  ["Y", null, "SOURCE_READY"],
  ["Z", CHECK, "SOURCE_READY"],
  ["AA", null, "SOURCE_READY"],
  ["AB", CHECK, "SOURCE_READY"],
  ["AC", null, "SOURCE_READY"],
  ["BF", null, "SOURCE_READY"],
  ["BG", null, "SOURCE_READY"],
  ["BH", CHECK, "SOURCE_READY"],
];

const SERVICE_ROW_9: readonly ColumnContract[] = [
  ["A", 1, "SOURCE_READY"],
  ["B", "สมหญิง", "SOURCE_READY"],
  ["C", "รักษ์สุขภาพ", "SOURCE_READY"],
  ["D", NATIONAL_ID, "SOURCE_READY"],
  ["E", 9, "SOURCE_READY"],
  ["F", "อสม. สมศรี", "SOURCE_READY"],
  ["G", dateToken(STARTED_AT), "SOURCE_READY"],
  ["H", dateToken(COMPLETED_AT), "SOURCE_READY"],
  ["I", 128, "SOURCE_READY"],
  ["J", 74.5, "SOURCE_READY"],
  ["K", 15, "SOURCE_READY"],
  ["L", 18, "SOURCE_READY"],
  // D8 + G-D7: confidence ruler 0-10 from the earliest-round ruler; D9: self-reported exercise minutes per week.
  ["M", 6, "SOURCE_READY"],
  ["N", 37.5, "SOURCE_READY"],
  ["O", 108, "SOURCE_READY"],
  ["P", 69, "SOURCE_READY"],
  ["Q", 150, "SOURCE_READY"],
  // 100% and 86% are above 70%.
  ["R", 2, "SOURCE_READY"],
  // Round 1: กราฟวัดลอยจม, ตารางกิจวัตร.
  ["S", CHECK, "SOURCE_READY"],
  ["T", null, "SOURCE_READY"],
  ["U", CHECK, "SOURCE_READY"],
  ["V", null, "SOURCE_READY"],
  ...SERVICE_BOOKLET_COLUMNS,
  // Round 2: food goal (มี, max 4 days), exercise goal (มี, max 3 days).
  ["AD", CHECK, "SOURCE_READY"],
  ["AE", null, "SOURCE_READY"],
  ["AF", 4, "SOURCE_READY"],
  ["AG", CHECK, "SOURCE_READY"],
  ["AH", null, "SOURCE_READY"],
  ["AI", 3, "SOURCE_READY"],
  // V2-D5: ความฝันของฉัน in the round-3 block; the golden Program has no dream card.
  ["AO", null, "SOURCE_READY"],
  ["AP", CHECK, "SOURCE_READY"],
  ...followupServiceColumns(),
];

function normalizedCell(sheet: ExcelJS.Worksheet, address: string): CellValue {
  const value = sheet.getCell(address).value;
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return `date:${value.toISOString().slice(0, 10)}`;
  if (typeof value === "string" || typeof value === "number") return value;
  throw new Error(`Unexpected cell value type at ${sheet.name}!${address}`);
}

function headerValues(sheet: ExcelJS.Worksheet, rows: readonly number[], lastColumn: number): Array<CellValue> {
  return rows.flatMap((rowNumber) => Array.from({ length: lastColumn }, (_, index) => {
    const value = sheet.getRow(rowNumber).getCell(index + 1).value;
    return typeof value === "string" || typeof value === "number" ? value : null;
  }));
}

async function loadWorkbook(bytes: Uint8Array): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (!(buffer instanceof ArrayBuffer)) throw new Error("Workbook bytes are unavailable");
  await workbook.xlsx.load(buffer);
  return workbook;
}

function sheetOrThrow(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const sheet = workbook.getWorksheet(name);
  if (!sheet) throw new Error(`Missing worksheet ${name}`);
  return sheet;
}

describe("customer workbook golden column contract (BF-GAP-WB-00)", () => {
  let generated: ExcelJS.Workbook;
  let dashboard: ExcelJS.Worksheet;
  let service: ExcelJS.Worksheet;
  let template: ExcelJS.Workbook;

  beforeAll(async () => {
    generated = await loadWorkbook(
      await generateHospitalReportWorkbook(goldenDataset(), new Date("2026-10-12T03:00:00.000Z"), NATIONAL_IDS),
    );
    dashboard = sheetOrThrow(generated, "Dashboard ภาพรวม");
    service = sheetOrThrow(generated, "รายงานการจัดบริการ");
    template = await loadWorkbook(await readFile(join(process.cwd(), "docs", "Dashboard App Demi.xlsx")));
  });

  it("matches the customer workbook worksheet and column boundaries exactly", () => {
    expect(generated.worksheets.map(({ name }) => name)).toEqual([
      "Dashboard ภาพรวม",
      "รายงานการจัดบริการ",
      "คำอธิบาย",
    ]);
    // E3-D1: the file ends at the last template column (Dashboard AQ, service sheet BZ).
    expect(dashboard.columnCount).toBe(43);
    expect(service.columnCount).toBe(78);
    for (const [sheet, templateWidth] of [[dashboard, 43], [service, 78]] as const) {
      const outside: string[] = [];
      sheet.eachRow((row) => row.eachCell((cell, column) => {
        if (column > templateWidth) outside.push(cell.address);
      }));
      expect(outside, sheet.name).toEqual([]);
    }
  });

  it("pins every Dashboard ภาพรวม customer column A–AQ on the Program's only row", () => {
    expect(DASHBOARD_ROW_9).toHaveLength(43);
    for (const [column, expected] of DASHBOARD_ROW_9) {
      expect(normalizedCell(dashboard, `${column}9`), `Dashboard ภาพรวม!${column}9`).toEqual(expected);
    }
    // E3-D2: Follow-up 5 (round 7) adds no second row.
    expect(dashboard.rowCount).toBe(9);
  });

  it("pins every รายงานการจัดบริการ customer column A–BZ on the Program's only row", () => {
    expect(SERVICE_ROW_9).toHaveLength(78);
    expect(new Set(SERVICE_ROW_9.map(([column]) => column)).size).toBe(78);
    for (const [column, expected] of SERVICE_ROW_9) {
      expect(normalizedCell(service, `${column}9`), `รายงานการจัดบริการ!${column}9`).toEqual(expected);
    }
    // E3-D2: the row below the Program is empty; Follow-up 5 (round 7) adds no second row.
    for (let column = 1; column <= 78; column += 1) {
      const { address } = service.getCell(10, column);
      expect(normalizedCell(service, address), address).toBeNull();
    }
  });

  it("writes column D as a 13-digit text cell on both sheets and never the HN (ADR-0037 NID-D7)", () => {
    for (const sheet of [dashboard, service]) {
      const cell = sheet.getCell("D9");
      expect(cell.value, sheet.name).toBe(NATIONAL_ID);
      expect(cell.numFmt, sheet.name).toBe("@");
      sheet.eachRow((row) => row.eachCell((cell) => expect(cell.text).not.toContain("HN-0001")));
    }
  });

  it("never shows an unavailable label in any customer column", () => {
    for (const [column, expected] of [...DASHBOARD_ROW_9, ...SERVICE_ROW_9]) {
      expect(typeof expected === "string" && UNAVAILABLE_LABELS.has(expected), column).toBe(false);
    }
    for (const [column, , status] of SERVICE_ROW_9) {
      if (status === "SOURCE_MISSING") expect(normalizedCell(service, `${column}9`), column).toBeNull();
    }
  });

  it("keeps the customer header rows from the workbook template", () => {
    const templateDashboard = sheetOrThrow(template, "Dashboard ภาพรวม");
    const templateService = sheetOrThrow(template, "รายงานการจัดบริการ");
    expect(headerValues(dashboard, [4, 5, 6, 7], 43)).toEqual(headerValues(templateDashboard, [4, 5, 6, 7], 43));
    expect(headerValues(service, [5, 6, 7, 8], 78)).toEqual(headerValues(templateService, [5, 6, 7, 8], 78));
  });

  it("places Hospital, case-count and classification facts in each sheet's native header rows", () => {
    expect(normalizedCell(dashboard, "A1")).toBe("โรงพยาบาล: รพ.สต. ทดสอบ");
    expect(normalizedCell(dashboard, "A2")).toBe("จำนวนเคส");
    expect(normalizedCell(dashboard, "B2")).toBe(1);
    expect(normalizedCell(dashboard, "E2")).toBe("Program ทั้งหมด");
    expect(normalizedCell(dashboard, "C2")).toBe("เบาหวาน (DM)");
    expect(normalizedCell(dashboard, "A3")).toBe("ความสัมพันธ์ผู้ป่วยที่ยังไม่มี Program");
    expect(normalizedCell(dashboard, "E3")).toBe("Program ACTIVE / COMPLETED");
    expect(normalizedCell(dashboard, "C3")).toBe("กลุ่มเสี่ยง (Pre-DM)");
    expect(normalizedCell(dashboard, "F2")).toBe(1);
    expect(normalizedCell(dashboard, "B3")).toBe(0);

    expect(normalizedCell(service, "A1")).toBe("Service Process record");
    expect(normalizedCell(service, "A2")).toBe("โรงพยาบาล: รพ.สต. ทดสอบ");
    expect(normalizedCell(service, "A3")).toBe("จำนวนเคส");
    expect(normalizedCell(service, "B3")).toBe(1);
    expect(normalizedCell(service, "E3")).toBe("Program ทั้งหมด");
    expect(normalizedCell(service, "A4")).toBe("ความสัมพันธ์ผู้ป่วยที่ยังไม่มี Program");
    expect(normalizedCell(service, "E4")).toBe("Program ACTIVE / COMPLETED");
    expect(normalizedCell(service, "C3")).toBe("เบาหวาน (DM)");
    expect(normalizedCell(service, "C4")).toBe("กลุ่มเสี่ยง (Pre-DM)");
    expect(normalizedCell(service, "F3")).toBe(1);
    expect(normalizedCell(service, "B4")).toBe(0);
    expect(normalizedCell(dashboard, "A1")).not.toContain("GOLD-01");
    expect(normalizedCell(service, "A2")).not.toContain("GOLD-01");
  });

  it("keeps native customer notes below the data and adds no generated note or detail sections", () => {
    const templateService = sheetOrThrow(template, "รายงานการจัดบริการ");
    // Report template v2 keeps only AJ31 (หมายเหตุ) and AJ37 below the data grid.
    expect(normalizedCell(templateService, "AJ31")).toBe("หมายเหตุ");
    expect(normalizedCell(templateService, "AJ37")).not.toBeNull();
    // The grid is trimmed to the one data row, so the notes follow after one empty row.
    for (const [address, templateAddress] of [["AJ11", "AJ31"], ["AJ17", "AJ37"]] as const) {
      expect(normalizedCell(service, address), address).toEqual(normalizedCell(templateService, templateAddress));
    }

    for (const sheet of [dashboard, service]) {
      const values = sheet.getSheetValues().flat(2);
      expect(values).not.toContain("รายละเอียดเป้าหมายและความคืบหน้าที่บันทึก (ไม่ใช่คะแนนผลสำเร็จ)");
      for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
        expect(sheet.getCell(rowNumber, 1).value).not.toBe("หมายเหตุ");
      }
    }
  });

  it("reports the current DoD coverage of the customer columns", () => {
    const count = (status: DodStatus): number =>
      [...DASHBOARD_ROW_9, ...SERVICE_ROW_9].filter(([, , columnStatus]) => columnStatus === status).length;
    expect({
      SOURCE_READY: count("SOURCE_READY"),
      DECISION_OPEN: count("DECISION_OPEN"),
      SOURCE_MISSING: count("SOURCE_MISSING"),
    }).toEqual({ SOURCE_READY: 121, DECISION_OPEN: 0, SOURCE_MISSING: 0 });
  });

  it("never overwrites template columns A–BZ outside the header facts and the data rows", () => {
    const templateService = sheetOrThrow(template, "รายงานการจัดบริการ");
    // Template rows 31–37 (the notes) sit at rows 11–17 below the one data row.
    for (const templateRow of [5, 6, 7, 8, 31, 32, 33, 34, 35, 36, 37]) {
      const rowNumber = templateRow < 9 ? templateRow : templateRow - 20;
      for (let column = 1; column <= 78; column += 1) {
        const address = service.getCell(rowNumber, column).address;
        expect(service.getCell(rowNumber, column).value ?? null, address)
          .toEqual(templateService.getCell(templateRow, column).value ?? null);
      }
    }
  });

  it("splits the achieved days by category so food + exercise is the BR-04 achieved days (V2-D3)", () => {
    for (const [slot, [foodColumn, exerciseColumn]] of [["AQ", "AR"], ["AX", "AY"], ["BJ", "BK"], ["BS", "BT"]].entries()) {
      const food = normalizedCell(service, `${foodColumn}9`);
      const exercise = normalizedCell(service, `${exerciseColumn}9`);
      expect(typeof food === "number" && typeof exercise === "number" ? food + exercise : null)
        .toBe(FOLLOWUPS[slot]?.achievement?.achievedDays);
    }
  });

  it("writes ผลลัพธ์ที่ได้ from the rate band and ทบทวนแผน from the round page rule (V2-D2, V2-D4)", () => {
    expect(["AT9", "BA9", "BM9", "BV9"].map((address) => normalizedCell(service, address)))
      .toEqual(["ดีมาก", "ปานกลาง", "ดีมาก", "ปรับปรุง"]);
    expect([normalizedCell(service, "AK9"), normalizedCell(service, "AL9")]).toEqual([CHECK, null]);
    expect([normalizedCell(service, "AV9"), normalizedCell(service, "AW9")]).toEqual([null, CHECK]);
  });

  it("writes the DM / Pre-DM header counts, 0 included, and lists no never-filled cell on คำอธิบาย (C-D4)", () => {
    const dashboard = sheetOrThrow(generated, "Dashboard ภาพรวม");
    expect([normalizedCell(dashboard, "C2"), normalizedCell(dashboard, "D2")]).toEqual(["เบาหวาน (DM)", 1]);
    expect([normalizedCell(dashboard, "C3"), normalizedCell(dashboard, "D3")]).toEqual(["กลุ่มเสี่ยง (Pre-DM)", 0]);
    expect([normalizedCell(service, "C3"), normalizedCell(service, "D3")]).toEqual(["เบาหวาน (DM)", 1]);
    expect([normalizedCell(service, "C4"), normalizedCell(service, "D4")]).toEqual(["กลุ่มเสี่ยง (Pre-DM)", 0]);

    const explanation = sheetOrThrow(generated, "คำอธิบาย");
    const listed = explanation.getSheetValues().flatMap((row) =>
      Array.isArray(row) && (row[1] === "รายงานการจัดบริการ" || row[1] === "Dashboard ภาพรวม") ? [String(row[2])] : []);
    expect(listed).toEqual([]);
    const text = explanation.getSheetValues().flat(2).join(" ");
    expect(text).not.toContain("ผลลัพธ์ที่ได้");
    expect(text).toContain("ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่ถูกนับ");
  });
});

/**
 * R2 golden case: a booklet plan (template booklet-v1, same food and exercise activity codes) and the
 * booklet screenings. PAM score = the PAM total; PROMs = มีปัญหา/ไม่มีปัญหา (Q6). Every other column
 * of the row is unchanged from the legacy case above.
 */
describe("customer workbook golden columns with ended care included (ADR-0045)", () => {
  it("counts a Program closed by the end of care on its own, leaves its end date empty and keeps every other column", async () => {
    const closed: HospitalReportProgramRow = {
      ...goldenProgram(),
      lifecycle: { status: "CARE_ENDED", startedAt: STARTED_AT, completedAt: { state: "NOT_RECORDED" }, careEndedAt: COMPLETED_AT },
    };
    const base = goldenDataset();
    const generated = await loadWorkbook(await generateHospitalReportWorkbook({
      ...base,
      cohort: "INCLUDE_ENDED",
      counts: { ...base.counts, programs: { grain: "PATIENT_PROGRAM", total: 6, active: 2, completed: 3, careEnded: 1 } },
      programs: [closed],
    }, new Date("2026-10-12T03:00:00.000Z"), NATIONAL_IDS));
    const dashboard = sheetOrThrow(generated, "Dashboard ภาพรวม");
    const service = sheetOrThrow(generated, "รายงานการจัดบริการ");

    for (const [sheet, label, value] of [[dashboard, "E3", "F3"], [service, "E4", "F4"]] as const) {
      expect(sheet.getCell(label).value).toBe("Program ACTIVE / COMPLETED / สิ้นสุดการดูแลก่อนจบ");
      expect(sheet.getCell(value).value).toBe("2 / 3 / 1");
    }
    for (const [sheet, columns, endColumn] of [[dashboard, DASHBOARD_ROW_9, "AI"], [service, SERVICE_ROW_9, "H"]] as const) {
      for (const [column, value] of columns) {
        expect(normalizedCell(sheet, `${column}9`), `${sheet.name}!${column}9`).toEqual(column === endColumn ? null : value);
      }
    }
  });
});

describe("customer workbook golden columns for the booklet forms (R2)", () => {
  function bookletProgram(promsHasProblem: boolean): HospitalReportProgramRow {
    const program = goldenProgram();

    return {
      ...program,
      screening: {
        pam: { state: "PRESENT", value: { submittedAt: "2026-07-02T03:00:00.000Z", score: 12 } },
        proms: { state: "PRESENT", value: { submittedAt: "2026-07-02T03:10:00.000Z", hasProblem: promsHasProblem } },
      },
      goalPlans: {
        ...program.goalPlans,
        items: program.goalPlans.items.map((plan) => ({
          ...plan,
          primaryGoalCode: "healthy-plan",
          primaryGoalLabel: "แผน “สุขภาพดี” ของฉัน",
        })),
      },
    };
  }

  async function serviceSheet(promsHasProblem: boolean): Promise<ExcelJS.Worksheet> {
    const dataset = { ...goldenDataset(), programs: [bookletProgram(promsHasProblem)] };
    const generated = await loadWorkbook(await generateHospitalReportWorkbook(dataset, new Date("2026-10-12T03:00:00.000Z"), NATIONAL_IDS));
    return sheetOrThrow(generated, "รายงานการจัดบริการ");
  }

  it("pins PAM score and the PROMs result, and keeps every other service column", async () => {
    const service = await serviceSheet(true);
    const expected: readonly ColumnContract[] = SERVICE_ROW_9.map(([column, value, status]): ColumnContract =>
      column === "K" ? [column, 12, status] : column === "L" ? [column, "มีปัญหา", status] : [column, value, status],
    );

    for (const [column, value] of expected) {
      expect(normalizedCell(service, `${column}9`), `รายงานการจัดบริการ!${column}9`).toEqual(value);
    }
    expect(normalizedCell(await serviceSheet(false), "L9")).toBe("ไม่มีปัญหา");
  });
});

/**
 * AS-1 golden case: the staff-entered Achieve score (AS-D1/AS-D2) and the empty Follow-up cells of a
 * completed round without its Follow-up (AS-D3). Rounds 3–4 have Follow-ups 1–2, round 5 ended without
 * Follow-up 3, round 6 is still open without one, and round 7 is an extra round with a staff score.
 */
describe("customer workbook golden columns for the staff-entered Achieve score (AS-1)", () => {
  function round(
    roundNumber: number,
    completed: boolean,
    achieveScore: number | null,
    followup: HospitalReportFollowup | null,
  ): RoundReport {
    return {
      roundNumber,
      title: `ครั้งที่ ${roundNumber}`,
      completed,
      vitals: null,
      doneItems: 1,
      plannedItems: 1,
      skippedItems: 0,
      notDoneAtCloseItems: 0,
      patientRecordedItems: 0,
      achieveScore,
      followup: followup ? { ratePercent: followup.achievement?.ratePercent ?? null } : null,
    };
  }

  function asOneProgram(): HospitalReportProgramRow {
    const followups = FOLLOWUPS.slice(0, 2);

    return {
      ...goldenProgram(),
      followups: { totalCount: followups.length, items: followups, hasMore: false },
      rounds: [
        round(1, true, 55.5, null),
        round(2, true, null, null),
        round(3, true, 90, FOLLOWUPS[0] ?? null),
        round(4, true, null, FOLLOWUPS[1] ?? null),
        round(5, true, null, null),
        round(6, false, null, null),
        round(7, false, 80, null),
      ],
      extraRoundsCompleted: 0,
    };
  }

  let dashboard: ExcelJS.Worksheet;
  let service: ExcelJS.Worksheet;

  beforeAll(async () => {
    const generated = await loadWorkbook(await generateHospitalReportWorkbook(
      { ...goldenDataset(), programs: [asOneProgram()] },
      new Date("2026-10-12T03:00:00.000Z"),
    ));
    dashboard = sheetOrThrow(generated, "Dashboard ภาพรวม");
    service = sheetOrThrow(generated, "รายงานการจัดบริการ");
  });

  it("fills rounds 1–2 with the staff score and leaves the cell empty otherwise", () => {
    expect(normalizedCell(dashboard, "Q9")).toBe(118);
    expect(dashboard.getCell("S9").value).toBeCloseTo(0.555, 10);
    expect(dashboard.getCell("S9").numFmt).toBe("0.0%");
    expect(dashboard.getCell("V9").value ?? null).toBeNull();
  });

  it("lets the staff score override the computed rate and falls back to the computed rate", () => {
    const [followupOne, followupTwo] = FOLLOWUPS;
    expect(normalizedCell(dashboard, "W9")).toBe(followupOne?.measurements.bloodSugar.state === "RECORDED" ? followupOne.measurements.bloodSugar.value : null);
    expect(dashboard.getCell("Y9").value).toBeCloseTo(0.9, 10);
    expect(normalizedCell(dashboard, "AB9")).toEqual(followupTwo ? rateCell(followupTwo) : null);
    // The service sheet keeps the computed Follow-up rate.
    expect(normalizedCell(service, "AS9")).toEqual(followupOne ? rateCell(followupOne) : null);
  });

  it("leaves every Follow-up cell of a completed round without its Follow-up empty", () => {
    for (const column of ["AC", "AD", "AE"]) {
      expect(dashboard.getCell(`${column}9`).value ?? null, `Dashboard ภาพรวม!${column}9`).toBeNull();
    }
    // Round 5 = Follow-up block 3 (BI–BQ).
    for (const column of ["BI", "BJ", "BK", "BL", "BM", "BN", "BO", "BP", "BQ"]) {
      expect(service.getCell(`${column}9`).value ?? null, `รายงานการจัดบริการ!${column}9`).toBeNull();
    }
  });

  it("leaves an open round without a Follow-up unchanged", () => {
    for (const column of ["AF", "AG", "AH"]) {
      expect(normalizedCell(dashboard, `${column}9`), `Dashboard ภาพรวม!${column}9`).toBeNull();
    }
    for (const column of ["BR", "BS", "BT", "BU", "BV", "BW", "BX", "BY", "BZ"]) {
      expect(normalizedCell(service, `${column}9`), `รายงานการจัดบริการ!${column}9`).toBeNull();
    }
  });

  it("blanks every new Follow-up-derived cell of round 3 but keeps ความฝันของฉัน (V2-D9)", async () => {
    const program: HospitalReportProgramRow = {
      ...goldenProgram(),
      serviceOne: { ...goldenProgram().serviceOne, dreamCard: { state: "PRESENT", value: { recordedAt: "2026-07-20T03:00:00.000Z" } } },
      followups: { totalCount: 0, items: [], hasMore: false },
      rounds: [round(1, true, null, null), round(2, true, null, null), round(3, true, null, null)],
    };
    const sheet = sheetOrThrow(await loadWorkbook(await generateHospitalReportWorkbook(
      { ...goldenDataset(), programs: [program] },
      new Date("2026-10-12T03:00:00.000Z"),
    )), "รายงานการจัดบริการ");
    for (const column of ["AJ", "AK", "AL", "AM", "AN", "AQ", "AR", "AS", "AT"]) {
      expect(normalizedCell(sheet, `${column}9`), column).toBeNull();
    }
    expect([normalizedCell(sheet, "AO9"), normalizedCell(sheet, "AP9")]).toEqual([CHECK, null]);
  });

  it("leaves the staff score of round 7 out of the file (E3-D1)", () => {
    for (const sheet of [dashboard, service]) {
      const values: unknown[] = [];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber >= 9) row.eachCell((cell) => values.push(cell.value));
      });
      expect(values, sheet.name).not.toContain(0.8);
      expect(values.map(String).join(" "), sheet.name).not.toMatch(/ครั้งที่ 7|Achieve score/u);
    }
  });
});
