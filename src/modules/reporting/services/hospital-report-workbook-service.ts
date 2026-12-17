import "server-only";

import {
  roundAchieveScore,
  roundAchieveScoreText,
  roundEndedWithoutFollowup,
  type RoundReport,
} from "../projections/round-report-projection";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import ExcelJS from "exceljs";

import { hospitalDisplayNames } from "@/modules/hospital-hierarchy/presentation/hospital-display-names";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  FOLLOWUP_OUTCOME_LABELS,
  followupAchievementOutcome,
  summarizeFollowupAchievements,
} from "@/modules/followups/domain/followup-achievement";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { PROMS_RESULT_LABELS } from "@/modules/screening/presentation/screening-labels";
import { getPrisma } from "@/lib/db/prisma";
import { ValidationError } from "@/shared/errors/application-error";

import {
  REPORT_CLASSIFICATION_EXPLANATION,
  REPORT_DIABETES_LABEL,
  REPORT_RISK_LABEL,
} from "../presentation/patient-classification-report-labels";

import type {
  HospitalReportFact,
  HospitalReportFollowup,
  HospitalReportGoalPlan,
  HospitalReportProgramRow,
  HospitalReportUnavailableReason,
  HospitalReportingDataset,
  HospitalReportingSummary,
  NetworkReportingDataset,
  NetworkReportingHospital,
  NetworkReportingSection,
} from "../projections/hospital-report-projection";
import { GLOBAL_REPORTING_CAPABILITIES } from "../policies/global-reporting-policy";
import { hospitalReportExportRequestSchema } from "../schemas/hospital-report-schemas";
import {
  HospitalReportExportLimitError,
  getGlobalAdminHospitalReportingDatasetForExport,
  getHospitalReportingDatasetForExport,
} from "./hospital-report-query-service";
import { resolveHospitalReportingAccessContext } from "./hospital-report-access-service";
import { loadReportNationalIds } from "./report-national-id-service";
import {
  globalReportingAuditReasonForError,
  recordGlobalReportingAudit,
  resolveGlobalReportingAccessContext,
} from "./global-reporting-access-service";

const WORKBOOK_TEMPLATE_PATH = join(process.cwd(), "docs", "Dashboard App Demi.xlsx");
const DASHBOARD_SHEET_NAME = "Dashboard ภาพรวม";
const SERVICE_SHEET_NAME = "รายงานการจัดบริการ";
const NETWORK_SUMMARY_SHEET_NAME = "สรุปรายหน่วยบริการ";
const EXPLANATION_SHEET_NAME = "คำอธิบาย";
const SERVICE_UNIT_HEADER = "หน่วยบริการ";
const DATA_START_ROW = 9;
// Dashboard rounds 1–6 (R24A-D11): round 1 = Service 1, round 2 = Goal Plan, rounds 3–6 = Follow-ups.
const DASHBOARD_FOLLOWUPS_PER_ROW = 4;
const SERVICE_FOLLOWUPS_PER_ROW = 4;
const EXCEL_CELL_TEXT_LIMIT = 32_767;
/** Last native column of each template sheet (Dashboard AQ; service sheet BZ in report template v2). */
const DASHBOARD_TEMPLATE_WIDTH = 43;
const SERVICE_TEMPLATE_WIDTH = 78;

/**
 * The workbook's single representation of "no value": an empty cell, whatever the reason (not recorded,
 * missing record, or no source in DEMI). A recorded 0 is a value and stays 0.
 */
const NO_VALUE = null;
type NoValue = typeof NO_VALUE;
type WorkbookCellValue = number | string | NoValue;

function assertCellText(value: string): string {
  if (value.length > EXCEL_CELL_TEXT_LIMIT) {
    throw new HospitalReportExportLimitError("ข้อความในรายงานยาวเกินขีดจำกัดของ Excel");
  }
  return value;
}

function excelArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (!(copy instanceof ArrayBuffer)) throw new Error("Workbook bytes are not available as an ArrayBuffer");
  return copy;
}

/** Every unavailable value, whatever its HospitalReportUnavailableReason, is written as no value. */
function unavailableCell(reason: HospitalReportUnavailableReason): NoValue {
  void reason;
  return NO_VALUE;
}

function factCell<T extends number | string>(fact: HospitalReportFact<T>): T | NoValue {
  if (fact.state === "RECORDED") return fact.value;
  if (fact.state === "NOT_RECORDED") return NO_VALUE;
  return unavailableCell(fact.reason);
}

/**
 * ADR-0037: national IDs keyed by `patientHospitalRelationshipId`, decrypted for this export only. Never part of
 * the report dataset or any read model.
 */
export type ReportNationalIds = ReadonlyMap<string, string>;
const NO_NATIONAL_IDS: ReportNationalIds = new Map();
/** Template column D "ID" on both sheets (owner requirement 2026-12-12): the national ID, not the HN. */
const NATIONAL_ID_COLUMN = 4;

/** NID-D7: 13 digits as a text cell, so Excel keeps every digit; empty when unavailable. */
function setNationalIdCell(row: ExcelJS.Row, program: HospitalReportProgramRow, nationalIds: ReportNationalIds): void {
  const cell = row.getCell(NATIONAL_ID_COLUMN);
  cell.value = nationalIds.get(program.patientHospitalRelationshipId) ?? NO_VALUE;
  cell.style = { ...cell.style, numFmt: "@" };
}

function toExcelDate(isoDate: string): Date {
  return new Date(isoDate);
}

function setExcelDate(row: ExcelJS.Row, column: number): void {
  const cell = row.getCell(column);
  // Template cells share one style object; assigning numFmt in place would date-format the whole row.
  cell.style = { ...cell.style, numFmt: "dd/mm/yyyy" };
}

function setExcelPercent(row: ExcelJS.Row, column: number, ratePercent: number, numFmt = "0%"): void {
  const cell = row.getCell(column);
  cell.value = ratePercent / 100;
  cell.style = { ...cell.style, numFmt };
}

// AS-D1: the staff-entered Achieve score keeps its one decimal.
function setStaffAchieveScore(row: ExcelJS.Row, column: number, round: RoundReport | undefined): boolean {
  const score = roundAchieveScore(round);
  if (score.kind !== "STAFF") return false;
  setExcelPercent(row, column, score.percent, "0.0%");
  return true;
}

function roundReport(program: HospitalReportProgramRow, roundNumber: number): RoundReport | undefined {
  return program.rounds.find((round) => round.roundNumber === roundNumber);
}

// Owner decision BR-04: the Follow-up achievement rate as a percentage cell; empty when it cannot be computed.
function writeAchievementRateCell(row: ExcelJS.Row, column: number, followup: HospitalReportFollowup): void {
  if (followup.achievement === null) {
    row.getCell(column).value = NO_VALUE;
    return;
  }
  setExcelPercent(row, column, followup.achievement.ratePercent);
}

const CHECK_MARK = "\u2713";

/**
 * A pair column (ทำ/ไม่ทำ, มี/ไม่มี, ปรับ/ไม่ปรับ): ✓ in the column that applies, the other empty; an unknown
 * answer leaves both empty. The mark is centered by copying the style, because template cells share one
 * style object (see setExcelDate).
 */
function setPairCells(row: ExcelJS.Row, column: number, answer: boolean | null): void {
  for (const [offset, applies] of [[0, answer === true], [1, answer === false]] as const) {
    const cell = row.getCell(column + offset);
    cell.value = applies ? CHECK_MARK : NO_VALUE;
    cell.style = { ...cell.style, alignment: { ...cell.style.alignment, horizontal: "center", vertical: "middle" } };
  }
}

// Yes/no answers (BR-06/BR-07); Follow-ups recorded before the answer existed have none (null).
function setAnswerCells(row: ExcelJS.Row, column: number, answer: boolean | null): void {
  setPairCells(row, column, answer);
}

// Owner decision BR-01: report the service date; older Follow-ups fall back to the recorded date.
function followupDate(followup: HospitalReportFollowup): Date {
  return followup.serviceDate === null
    ? toExcelDate(followup.recordedAt)
    : toExcelDate(`${followup.serviceDate}T00:00:00.000Z`);
}

// Owner decision BR-04: number of scorable Follow-ups with an achievement rate strictly above 70%.
function achievementOver70Cell(program: HospitalReportProgramRow): WorkbookCellValue {
  if (program.followups.items.length === 0) return NO_VALUE;
  const summary = summarizeFollowupAchievements(program.followups.items.map((followup) => followup.achievement));
  return summary.scoredCount === 0 ? NO_VALUE : summary.aboveThresholdCount;
}

function assignmentCell(program: HospitalReportProgramRow): WorkbookCellValue {
  return program.currentRelationshipOsmAssignment.state === "PRESENT"
    ? program.currentRelationshipOsmAssignment.value.displayName
    : NO_VALUE;
}

function finalMeasurementCell(
  program: HospitalReportProgramRow,
  key: "bloodSugar" | "weight" | "waistCircumference" | "systolicBloodPressure" | "diastolicBloodPressure",
): WorkbookCellValue {
  if (program.finalAssessment.state === "MISSING") return NO_VALUE;
  return factCell(program.finalAssessment.value.measurements[key]);
}

function baselineMeasurementCell(
  program: HospitalReportProgramRow,
  key: "bloodSugar" | "weight" | "waistCircumference" | "systolicBloodPressure" | "diastolicBloodPressure",
): WorkbookCellValue {
  if (program.baseline.state === "MISSING") return NO_VALUE;
  return factCell(program.baseline.value.measurements[key]);
}

// Phase A: Dashboard rounds 1-2 DTX/BW come from PatientProgramRoundVitals (WB-DF-01).
function roundVitalsCell(
  record: HospitalReportProgramRow["roundVitals"]["round1"],
  key: "bloodSugar" | "weight",
): WorkbookCellValue {
  return record.state === "MISSING" ? NO_VALUE : factCell(record.value.measurements[key]);
}

function baselineBmiCell(program: HospitalReportProgramRow): WorkbookCellValue {
  return program.baseline.state === "MISSING" ? NO_VALUE : factCell(program.bmi.baseline);
}

function afterBmiCell(program: HospitalReportProgramRow): WorkbookCellValue {
  return program.finalAssessment.state === "MISSING" ? NO_VALUE : factCell(program.bmi.after);
}

function afterHba1cCell(program: HospitalReportProgramRow): WorkbookCellValue {
  return program.finalAssessment.state === "MISSING"
    ? NO_VALUE
    : factCell(program.finalAssessment.value.hba1c);
}

// D7: staff-entered Baseline facts (HbA1c %, CVD risk %).
function baselineFactCell(
  program: HospitalReportProgramRow,
  key: "hba1c" | "cvdRiskScore",
): WorkbookCellValue {
  return program.baseline.state === "MISSING" ? NO_VALUE : factCell(program.baseline.value[key]);
}

// D8 + G-D7: the Before ruler is the Program's earliest-round ไม้บรรทัดวัดใจ (0-10); none = not recorded.
function earliestConfidenceCell(program: HospitalReportProgramRow): WorkbookCellValue {
  const confidence = program.serviceOne.confidence;
  return confidence.state === "PRESENT" ? confidence.value.score : NO_VALUE;
}

function afterCvdRiskCell(program: HospitalReportProgramRow): WorkbookCellValue {
  return program.finalAssessment.state === "MISSING"
    ? NO_VALUE
    : factCell(program.finalAssessment.value.cvdRiskScore);
}

// D9: Patient self-reported minutes per week; After needs the Final Assessment service date.
function weeklyExerciseCell(program: HospitalReportProgramRow, stage: "before" | "after"): WorkbookCellValue {
  if (stage === "after" && program.finalAssessment.state === "MISSING") return NO_VALUE;
  return factCell(program.weeklyExercise[stage]);
}

/** "PAM score" = the PAM total (R2-C). */
function pamScoreCell(program: HospitalReportProgramRow): WorkbookCellValue {
  const pam = program.screening.pam;
  return pam.state === "MISSING" ? NO_VALUE : pam.value.score;
}

/** Q6: PROMs is reported as มีปัญหา/ไม่มีปัญหา, never a total; a legacy combined screening keeps its total. */
function promsCell(program: HospitalReportProgramRow): WorkbookCellValue {
  const proms = program.screening.proms;

  if (proms.state === "MISSING") return NO_VALUE;
  if ("legacyTotal" in proms.value) return proms.value.legacyTotal;
  return proms.value.hasProblem ? PROMS_RESULT_LABELS.problem : PROMS_RESULT_LABELS.noProblem;
}

function rowsPerProgram(program: HospitalReportProgramRow, followupsPerRow: number): number {
  return Math.max(1, Math.ceil(program.followups.items.length / followupsPerRow));
}

function programContinuationGroups(
  programs: readonly HospitalReportProgramRow[],
  followupsPerRow: number,
): Array<{ program: HospitalReportProgramRow; followups: readonly HospitalReportFollowup[]; continuation: number }> {
  return programs.flatMap((program) => {
    const rowCount = rowsPerProgram(program, followupsPerRow);
    return Array.from({ length: rowCount }, (_, index) => ({
      program,
      followups: program.followups.items.slice(index * followupsPerRow, (index + 1) * followupsPerRow),
      continuation: index + 1,
    }));
  });
}

function copyDataStyle(sheet: ExcelJS.Worksheet, rowNumber: number, width: number): void {
  const row = sheet.getRow(rowNumber);
  const templateRow = sheet.getRow(DATA_START_ROW);
  const templateWidth = sheet.name === DASHBOARD_SHEET_NAME ? DASHBOARD_TEMPLATE_WIDTH : SERVICE_TEMPLATE_WIDTH;
  if (rowNumber <= 29 && rowNumber <= sheet.rowCount) {
    for (let column = templateWidth + 1; column <= width; column += 1) {
      const templateCell = templateRow.getCell(templateWidth);
      const cell = row.getCell(column);
      cell.style = {
        ...templateCell.style,
        alignment: { ...templateCell.style.alignment, vertical: "top", wrapText: true },
      };
    }
    return;
  }

  row.height = templateRow.height;
  for (let column = 1; column <= width; column += 1) {
    const templateCell = templateRow.getCell(Math.min(column, templateWidth));
    const cell = row.getCell(column);
    cell.style = {
      ...templateCell.style,
      alignment: {
        ...templateCell.style.alignment,
        vertical: "top",
        wrapText: true,
      },
    };
  }
}

/** Last row of the template's bordered data-entry grid, read before any row is written. */
function templateDataEndRow(sheet: ExcelJS.Worksheet): number {
  let lastRow = DATA_START_ROW - 1;
  for (let rowNumber = DATA_START_ROW; rowNumber <= sheet.rowCount; rowNumber += 1) {
    if (Object.keys(sheet.getRow(rowNumber).getCell(1).border ?? {}).length === 0) break;
    lastRow = rowNumber;
  }
  return lastRow;
}

function insertOverflowRowsBeforeNativeContent(
  sheet: ExcelJS.Worksheet,
  dataRowCount: number,
  templateEndRow: number,
): number {
  const templateRowCount = templateEndRow - DATA_START_ROW + 1;
  const overflowRowCount = Math.max(0, dataRowCount - templateRowCount);
  if (overflowRowCount > 0) {
    sheet.spliceRows(
      templateEndRow + 1,
      0,
      ...Array.from({ length: overflowRowCount }, (): [] => []),
    );
  }
  return overflowRowCount;
}

function clearReportBody(sheet: ExcelJS.Worksheet, endRow: number): void {
  for (let rowNumber = DATA_START_ROW; rowNumber <= endRow; rowNumber += 1) {
    sheet.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell) => {
      cell.value = null;
    });
  }
}

type ClassificationKey = keyof Omit<HospitalReportingSummary["classifications"], "grain">;

/** C-D4: the DM / Pre-DM header counts (C-D1..C-D3); label cells keep the template wording. */
const CLASSIFICATION_FACT_CELLS: Readonly<Record<string, readonly { labelAddress: string; valueAddress: string; label: string; key: ClassificationKey }[]>> = {
  [DASHBOARD_SHEET_NAME]: [
    { labelAddress: "C2", valueAddress: "D2", label: REPORT_DIABETES_LABEL, key: "diabetes" },
    { labelAddress: "C3", valueAddress: "D3", label: REPORT_RISK_LABEL, key: "risk" },
  ],
  [SERVICE_SHEET_NAME]: [
    { labelAddress: "C3", valueAddress: "D3", label: REPORT_DIABETES_LABEL, key: "diabetes" },
    { labelAddress: "C4", valueAddress: "D4", label: REPORT_RISK_LABEL, key: "risk" },
  ],
};

function setClassificationFacts(sheet: ExcelJS.Worksheet, counts: HospitalReportingSummary["classifications"]): void {
  for (const { labelAddress, valueAddress, label, key } of CLASSIFICATION_FACT_CELLS[sheet.name] ?? []) {
    sheet.getCell(labelAddress).value = label;
    sheet.getCell(valueAddress).value = counts[key];
  }
}

function setHeaderFacts(
  sheet: ExcelJS.Worksheet,
  dataset: Pick<HospitalReportingDataset, "hospital" | "counts">,
  hospitalLabel = `โรงพยาบาล: ${assertCellText(dataset.hospital.name)}`,
): void {
  setClassificationFacts(sheet, dataset.counts.classifications);
  if (sheet.name === SERVICE_SHEET_NAME) {
    sheet.getCell("A2").value = hospitalLabel;
    sheet.getCell("A3").value = "จำนวนเคส";
    sheet.getCell("B3").value = dataset.counts.patientHospitalRelationships.value;
    sheet.getCell("E3").value = "Program ทั้งหมด";
    sheet.getCell("F3").value = dataset.counts.programs.total;
    sheet.getCell("A4").value = "ความสัมพันธ์ผู้ป่วยที่ยังไม่มี Program";
    sheet.getCell("B4").value = dataset.counts.relationshipsWithoutProgram.value;
    sheet.getCell("E4").value = "Program ACTIVE / COMPLETED";
    sheet.getCell("F4").value = `${dataset.counts.programs.active} / ${dataset.counts.programs.completed}`;
    return;
  }

  sheet.getCell("A1").value = hospitalLabel;
  sheet.getCell("A2").value = "จำนวนเคส";
  sheet.getCell("B2").value = dataset.counts.patientHospitalRelationships.value;
  sheet.getCell("E2").value = "Program ทั้งหมด";
  sheet.getCell("F2").value = dataset.counts.programs.total;
  sheet.getCell("A3").value = "ความสัมพันธ์ผู้ป่วยที่ยังไม่มี Program";
  sheet.getCell("B3").value = dataset.counts.relationshipsWithoutProgram.value;
  sheet.getCell("E3").value = "Program ACTIVE / COMPLETED";
  sheet.getCell("F3").value = `${dataset.counts.programs.active} / ${dataset.counts.programs.completed}`;
}

function programIdentity(program: HospitalReportProgramRow): readonly (WorkbookCellValue | Date)[] {
  return [
    "",
    program.patient.givenName ?? NO_VALUE,
    program.patient.familyName ?? NO_VALUE,
    // Column D "ID": written by setNationalIdCell; the HN is not exported (ADR-0037 NID-D7).
    NO_VALUE,
    factCell(program.illnessDuration),
    assignmentCell(program),
    toExcelDate(program.lifecycle.startedAt),
  ];
}

/** An active Program or a missing completion date leaves the end date empty. */
function programEndDateCell(program: HospitalReportProgramRow): Date | NoValue {
  return program.lifecycle.completedAt.state === "RECORDED"
    ? toExcelDate(program.lifecycle.completedAt.value)
    : NO_VALUE;
}

function writeDashboardRows(
  sheet: ExcelJS.Worksheet,
  programs: readonly HospitalReportProgramRow[],
  nationalIds: ReportNationalIds = NO_NATIONAL_IDS,
): void {
  const groups = programContinuationGroups(programs, DASHBOARD_FOLLOWUPS_PER_ROW);
  const startColumn = 17;
  const followupStartColumn = startColumn + 6;
  let programNumber = 0;

  groups.forEach(({ program, followups, continuation }, index) => {
    const rowNumber = DATA_START_ROW + index;
    copyDataStyle(sheet, rowNumber, DASHBOARD_TEMPLATE_WIDTH);
    const row = sheet.getRow(rowNumber);
    const identity = programIdentity(program);
    const startsProgram = index === 0 || groups[index - 1]?.program.patientProgramId !== program.patientProgramId;
    if (startsProgram) programNumber += 1;
    row.getCell(1).value = startsProgram ? programNumber : "";
    row.getCell(2).value = identity[1];
    row.getCell(3).value = identity[2];
    setNationalIdCell(row, program, nationalIds);
    row.getCell(5).value = identity[4];
    row.getCell(6).value = identity[5];
    row.getCell(7).value = identity[6];
    setExcelDate(row, 7);
    row.getCell(8).value = baselineFactCell(program, "cvdRiskScore");
    row.getCell(9).value = baselineFactCell(program, "hba1c");
    row.getCell(10).value = baselineMeasurementCell(program, "bloodSugar");
    row.getCell(11).value = baselineMeasurementCell(program, "weight");
    row.getCell(12).value = baselineBmiCell(program);
    row.getCell(13).value = program.baseline.state === "PRESENT" ? factCell(program.baseline.value.heightCm) : NO_VALUE;
    row.getCell(14).value = baselineMeasurementCell(program, "waistCircumference");
    row.getCell(15).value = baselineMeasurementCell(program, "systolicBloodPressure");
    row.getCell(16).value = baselineMeasurementCell(program, "diastolicBloodPressure");

    if (continuation === 1) {
      for (const [roundColumn, roundVitals, roundNumber] of [
        [startColumn, program.roundVitals.round1, 1],
        [startColumn + 3, program.roundVitals.round2, 2],
      ] as const) {
        row.getCell(roundColumn).value = roundVitalsCell(roundVitals, "bloodSugar");
        row.getCell(roundColumn + 1).value = roundVitalsCell(roundVitals, "weight");
        // AS-D2: rounds 1-2 have no computed score; only the staff-entered one fills them.
        if (!setStaffAchieveScore(row, roundColumn + 2, roundReport(program, roundNumber))) {
          row.getCell(roundColumn + 2).value = NO_VALUE;
        }
      }
    }
    followups.forEach((followup) => {
      if (followup.roundNumber > 4) return;
      const column = followupStartColumn + (followup.roundNumber - 1) * 3;
      row.getCell(column).value = factCell(followup.measurements.bloodSugar);
      row.getCell(column + 1).value = factCell(followup.measurements.weight);
      writeAchievementRateCell(row, column + 2, followup);
    });
    if (continuation === 1) {
      for (const round of program.rounds) {
        if (round.roundNumber < 3 || round.roundNumber > 6 || !round.vitals) continue;
        const column = followupStartColumn + (round.roundNumber - 3) * 3;
        row.getCell(column).value = round.vitals.bloodSugar ?? NO_VALUE;
        row.getCell(column + 1).value = round.vitals.weight ?? NO_VALUE;
      }
    }
    if (continuation === 1) {
      for (let roundNumber = 3; roundNumber <= 6; roundNumber += 1) {
        const round = roundReport(program, roundNumber);
        const column = followupStartColumn + (roundNumber - 3) * 3;
        // AS-D3: the Follow-up cells of a round that ended without its Follow-up are empty; DTX/BW stay
        // from the round vitals when present.
        if (roundEndedWithoutFollowup(round)) {
          if (!round?.vitals) {
            row.getCell(column).value = NO_VALUE;
            row.getCell(column + 1).value = NO_VALUE;
          }
          row.getCell(column + 2).value = NO_VALUE;
        }
        // AS-D1: a staff-entered score overrides the computed Follow-up rate.
        setStaffAchieveScore(row, column + 2, round);
      }
    }

    row.getCell(35).value = programEndDateCell(program);
    if (program.lifecycle.completedAt.state === "RECORDED") setExcelDate(row, 35);
    row.getCell(36).value = afterCvdRiskCell(program);
    row.getCell(37).value = afterHba1cCell(program);
    row.getCell(38).value = finalMeasurementCell(program, "bloodSugar");
    row.getCell(39).value = finalMeasurementCell(program, "weight");
    row.getCell(40).value = afterBmiCell(program);
    row.getCell(41).value = finalMeasurementCell(program, "waistCircumference");
    row.getCell(42).value = finalMeasurementCell(program, "systolicBloodPressure");
    row.getCell(43).value = finalMeasurementCell(program, "diastolicBloodPressure");
  });
}

function serviceOnePresence(
  program: HospitalReportProgramRow,
  key: keyof HospitalReportProgramRow["serviceOne"],
): boolean {
  return program.serviceOne[key].state === "PRESENT";
}

function firstGoalPlan(program: HospitalReportProgramRow): HospitalReportGoalPlan | null {
  return program.goalPlans.items.reduce<HospitalReportGoalPlan | null>(
    (first, plan) => (first === null || plan.roundNumber < first.roundNumber ? plan : first),
    null,
  );
}

// มี/ไม่มี or ทำ/ไม่ทำ from record presence: no record marks the ไม่มี / ไม่ทำ column (BR-02, BR-03).
function setPresenceCells(row: ExcelJS.Row, column: number, present: boolean): void {
  setPairCells(row, column, present);
}

function maxTargetDays(items: HospitalReportGoalPlan["items"]): WorkbookCellValue {
  return items.length === 0 ? NO_VALUE : Math.max(...items.map((item) => item.targetDays));
}

/**
 * Report template v2 (V2-D1), sheet รายงานการจัดบริการ. Pair columns name their first column (ทำ/มี/ปรับ); the
 * second (ไม่ทำ/ไม่มี/ไม่ปรับ) is the next one.
 */
const SERVICE_ROUND_ONE_COLUMNS = {
  floatingChart: 19, // S–T
  routine: 21, // U–V
  healthChoice: [23, 24, 25], // W–Y ทาง A / B / C (G-D8)
  smallHealthGoal: 26, // Z–AA เป้าหมายพฤติกรรมเล็กๆ ทำ/ไม่ทำ (G-D8)
} as const;

const SERVICE_ROUND_TWO_COLUMNS = {
  planAdjustment: 28, // AB–AC round-2 ทบทวนแผนสุขภาพ ปรับ/ไม่ปรับ (G-D8)
  foodGoal: 30, // AD–AE
  foodTargetDays: 32, // AF
  exerciseGoal: 33, // AG–AH
  exerciseTargetDays: 35, // AI
} as const;

/** ความฝันของฉัน in the round-3 block (V2-D5); a Program-level presence, not Follow-up-derived (V2-D9). */
const SERVICE_DREAM_CARD_COLUMN = 41; // AO–AP
/** ทางเลือกสุขภาพ A / B / C in the round-4 block (G-D8); not Follow-up-derived, so AS-D3 never blanks it (V2-D9). */
const SERVICE_ROUND_FOUR_HEALTH_CHOICE_COLUMNS = [58, 59, 60] as const; // BF–BH

type ServiceFollowupColumns = {
  date: number;
  /** ทบทวนแผน pair; v2 has it in rounds 3 and 4 only. */
  planReview: number | null;
  achievedDaysFood: number;
  achievedDaysExercise: number;
  rate: number;
  outcome: number;
  /** ปรับแผนใหม่ pair; v2 has none in round 3. */
  planAdjusted: number | null;
  obstacle: number;
};

/** Follow-up 1–4 = rounds 3–6, each block mapped explicitly from the template (no offset arithmetic). */
const SERVICE_FOLLOWUP_COLUMNS: Readonly<Record<number, ServiceFollowupColumns>> = {
  // Round 3: AJ, AK–AL, AM–AN, (AO–AP dream card), AQ, AR, AS, AT
  1: { date: 36, planReview: 37, obstacle: 39, achievedDaysFood: 43, achievedDaysExercise: 44, rate: 45, outcome: 46, planAdjusted: null },
  // Round 4: AU, AV–AW, AX, AY, AZ, BA, BB–BC, BD–BE, (BF–BH)
  2: { date: 47, planReview: 48, achievedDaysFood: 50, achievedDaysExercise: 51, rate: 52, outcome: 53, planAdjusted: 54, obstacle: 56 },
  // Round 5: BI, BJ, BK, BL, BM, BN–BO, BP–BQ
  3: { date: 61, planReview: null, achievedDaysFood: 62, achievedDaysExercise: 63, rate: 64, outcome: 65, planAdjusted: 66, obstacle: 68 },
  // Round 6: BR, BS, BT, BU, BV, BW–BX, BY–BZ
  4: { date: 70, planReview: null, achievedDaysFood: 71, achievedDaysExercise: 72, rate: 73, outcome: 74, planAdjusted: 75, obstacle: 77 },
};

const HEALTH_CHOICE_COLUMN_OPTIONS = ["A", "B", "C"] as const;

/**
 * G-D8: ✓ in the column of the chosen path (A / B / C), centered like the pair columns; ขอไปคิด/ปรึกษาครอบครัวก่อน
 * (UNDECIDED) or no record leaves all three empty.
 */
function setHealthChoiceCells(
  row: ExcelJS.Row,
  columns: readonly number[],
  record: HospitalReportProgramRow["booklet"]["healthChoice"]["round1"],
): void {
  const choice = record.state === "PRESENT" ? record.value.choice : null;
  HEALTH_CHOICE_COLUMN_OPTIONS.forEach((option, index) => {
    const column = columns[index];
    if (column === undefined) return;
    const cell = row.getCell(column);
    cell.value = choice === option ? CHECK_MARK : NO_VALUE;
    cell.style = { ...cell.style, alignment: { ...cell.style.alignment, horizontal: "center", vertical: "middle" } };
  });
}

// G-D8: the booklet records, written on the Program's first row only (none is Follow-up-derived, V2-D9).
function writeBookletCells(row: ExcelJS.Row, program: HospitalReportProgramRow): void {
  const { booklet } = program;
  setHealthChoiceCells(row, SERVICE_ROUND_ONE_COLUMNS.healthChoice, booklet.healthChoice.round1);
  // BR-02: a round-1 record is ทำ, none is ไม่ทำ.
  setPresenceCells(row, SERVICE_ROUND_ONE_COLUMNS.smallHealthGoal, booklet.microHabit.state === "PRESENT");
  setAnswerCells(row, SERVICE_ROUND_TWO_COLUMNS.planAdjustment, booklet.planReview.state === "PRESENT" ? booklet.planReview.value.planAdjusted : null);
  setHealthChoiceCells(row, SERVICE_ROUND_FOUR_HEALTH_CHOICE_COLUMNS, booklet.healthChoice.round4);
}

function pairColumns(column: number | null): number[] {
  return column === null ? [] : [column, column + 1];
}

/** Every Follow-up-derived cell of one block (AS-D3 / V2-D9). */
function serviceFollowupCellColumns(columns: ServiceFollowupColumns): number[] {
  return [
    columns.date,
    ...pairColumns(columns.planReview),
    columns.achievedDaysFood,
    columns.achievedDaysExercise,
    columns.rate,
    columns.outcome,
    ...pairColumns(columns.planAdjusted),
    ...pairColumns(columns.obstacle),
  ];
}

// Round 2 (Goal Plan) from the Program's first Goal Plan (BR-03); v2 has one food presence pair (V2-D6).
function writeRoundTwoGoalCells(row: ExcelJS.Row, program: HospitalReportProgramRow): void {
  const plan = firstGoalPlan(program);
  if (plan === null) return;
  const foodItems = plan.items.filter((item) => item.category === "FOOD");
  const exerciseItems = plan.items.filter((item) => item.category === "EXERCISE");

  setPresenceCells(row, SERVICE_ROUND_TWO_COLUMNS.foodGoal, foodItems.length > 0);
  row.getCell(SERVICE_ROUND_TWO_COLUMNS.foodTargetDays).value = maxTargetDays(foodItems);
  setPresenceCells(row, SERVICE_ROUND_TWO_COLUMNS.exerciseGoal, exerciseItems.length > 0);
  row.getCell(SERVICE_ROUND_TWO_COLUMNS.exerciseTargetDays).value = maxTargetDays(exerciseItems);
}

// V2-D2: ผลลัพธ์ที่ได้ from the Follow-up's BR-04 ratio; empty when the achievement cannot be computed.
function outcomeCell(followup: HospitalReportFollowup): WorkbookCellValue {
  const outcome = followupAchievementOutcome(followup.achievement);
  return outcome === null ? NO_VALUE : FOLLOWUP_OUTCOME_LABELS[outcome];
}

function writeServiceFollowupCells(row: ExcelJS.Row, followups: readonly HospitalReportFollowup[]): void {
  followups.forEach((followup) => {
    const columns = SERVICE_FOLLOWUP_COLUMNS[followup.roundNumber];
    if (columns === undefined) return;
    row.getCell(columns.date).value = followupDate(followup);
    setExcelDate(row, columns.date);
    // V2-D4: written only for an existing Follow-up; ทำ when the round page's ทบทวนแผน rule holds.
    if (columns.planReview !== null) setPairCells(row, columns.planReview, followup.planReviewed);
    // V2-D3: the days split by category; food + exercise is the BR-04 achievedDays.
    row.getCell(columns.achievedDaysFood).value = followup.achievedDaysByCategory.food ?? NO_VALUE;
    row.getCell(columns.achievedDaysExercise).value = followup.achievedDaysByCategory.exercise ?? NO_VALUE;
    writeAchievementRateCell(row, columns.rate, followup);
    row.getCell(columns.outcome).value = outcomeCell(followup);
    if (columns.planAdjusted !== null) setAnswerCells(row, columns.planAdjusted, followup.planAdjusted);
    setAnswerCells(row, columns.obstacle, followup.hasObstacle);
  });
}

function writeServiceRows(
  sheet: ExcelJS.Worksheet,
  programs: readonly HospitalReportProgramRow[],
  nationalIds: ReportNationalIds = NO_NATIONAL_IDS,
): void {
  const groups = programContinuationGroups(programs, SERVICE_FOLLOWUPS_PER_ROW);
  let programNumber = 0;

  groups.forEach(({ program, followups, continuation }, index) => {
    const rowNumber = DATA_START_ROW + index;
    copyDataStyle(sheet, rowNumber, SERVICE_TEMPLATE_WIDTH);
    const row = sheet.getRow(rowNumber);
    const identity = programIdentity(program);
    const priorProgramId = groups[index - 1]?.program.patientProgramId;
    const startsProgram = priorProgramId !== program.patientProgramId;
    if (startsProgram) programNumber += 1;
    row.getCell(1).value = startsProgram ? programNumber : "";
    row.getCell(2).value = identity[1];
    row.getCell(3).value = identity[2];
    setNationalIdCell(row, program, nationalIds);
    row.getCell(5).value = identity[4];
    row.getCell(6).value = identity[5];
    row.getCell(7).value = identity[6];
    setExcelDate(row, 7);
    row.getCell(8).value = programEndDateCell(program);
    if (program.lifecycle.completedAt.state === "RECORDED") setExcelDate(row, 8);
    row.getCell(9).value = baselineMeasurementCell(program, "bloodSugar");
    row.getCell(10).value = baselineMeasurementCell(program, "weight");
    row.getCell(11).value = pamScoreCell(program);
    row.getCell(12).value = promsCell(program);
    row.getCell(13).value = earliestConfidenceCell(program);
    row.getCell(14).value = weeklyExerciseCell(program, "before");
    row.getCell(15).value = finalMeasurementCell(program, "bloodSugar");
    row.getCell(16).value = finalMeasurementCell(program, "weight");
    row.getCell(17).value = weeklyExerciseCell(program, "after");
    row.getCell(18).value = achievementOver70Cell(program);
    if (continuation === 1) {
      // Owner decision BR-02: "ทำ" means the Service 1 activity has a record in DEMI.
      setPresenceCells(row, SERVICE_ROUND_ONE_COLUMNS.floatingChart, serviceOnePresence(program, "floatingChart"));
      setPresenceCells(row, SERVICE_ROUND_ONE_COLUMNS.routine, serviceOnePresence(program, "routine"));
      setPresenceCells(row, SERVICE_DREAM_CARD_COLUMN, serviceOnePresence(program, "dreamCard"));
      writeBookletCells(row, program);
      writeRoundTwoGoalCells(row, program);
    }
    writeServiceFollowupCells(row, followups);
    if (continuation === 1) writeServiceNoFollowupCells(row, program);
  });
}

// AS-D3 / V2-D9: every Follow-up-derived cell of a completed round 3-6 that ended without its Follow-up is empty.
function writeServiceNoFollowupCells(row: ExcelJS.Row, program: HospitalReportProgramRow): void {
  for (let roundNumber = 3; roundNumber <= 6; roundNumber += 1) {
    if (!roundEndedWithoutFollowup(roundReport(program, roundNumber))) continue;
    const columns = SERVICE_FOLLOWUP_COLUMNS[roundNumber - 2];
    if (columns === undefined) continue;
    for (const column of serviceFollowupCellColumns(columns)) row.getCell(column).value = NO_VALUE;
  }
}

function roundReportText(round: RoundReport): string {
  return `ทำแล้ว ${round.doneItems}/${round.plannedItems} รายการในแผน; ข้าม ${round.skippedItems}; ยังไม่ได้ทำเมื่อจบบริการ ${round.notDoneAtCloseItems}; ผู้ป่วยบันทึกเอง ${round.patientRecordedItems}`;
}

/** A round that was never opened has no value. */
function roundReportCell(round: RoundReport | undefined): WorkbookCellValue {
  return round ? roundReportText(round) : NO_VALUE;
}

/** "label value" when the value exists; a missing value drops the whole segment. */
function textSegment(label: string, value: number | string | NoValue): string | NoValue {
  return value === NO_VALUE ? NO_VALUE : `${label} ${value}`;
}

/** Joins the present segments of one listed item; missing segments are left out. */
function joinSegments(segments: readonly (string | NoValue)[]): string {
  return segments.filter((segment): segment is string => segment !== NO_VALUE).join("; ");
}

/** One line per listed item; an empty list has no value. */
function multiRecordCell(lines: readonly string[]): WorkbookCellValue {
  return lines.length === 0 ? NO_VALUE : assertCellText(lines.join("\n"));
}

/** Only an actual score is listed; not recorded, no Follow-up or not scorable leave the segment out. */
function achieveScoreSegment(round: RoundReport): string | NoValue {
  const score = roundAchieveScore(round);
  return score.kind === "STAFF" || score.kind === "FOLLOWUP"
    ? `Achieve score ${roundAchieveScoreText(score)}`
    : NO_VALUE;
}

function extraRoundLine(round: RoundReport): string {
  const status = round.completed ? "จบบริการแล้ว" : "ยังไม่จบบริการ";
  return `${round.title} (${status}): ${joinSegments([roundReportText(round), achieveScoreSegment(round)])}`;
}

function bloodPressureSegment(measurements: HospitalReportFollowup["measurements"]): string | NoValue {
  const systolic = factCell(measurements.systolicBloodPressure);
  const diastolic = factCell(measurements.diastolicBloodPressure);
  if (systolic !== NO_VALUE && diastolic !== NO_VALUE) return `ความดัน ${systolic}/${diastolic}`;
  return textSegment("ความดันตัวบน", systolic) ?? textSegment("ความดันตัวล่าง", diastolic);
}

function answerSegment(label: string, answer: boolean | null, words: readonly [string, string]): string | NoValue {
  return answer === null ? NO_VALUE : `${label} ${answer ? words[0] : words[1]}`;
}

function extraFollowupLine(followup: HospitalReportFollowup): string {
  return `ครั้งที่ ${followup.roundNumber + 2}: ${joinSegments([
    followup.serviceDate ?? followup.recordedAt,
    textSegment("น้ำตาล", factCell(followup.measurements.bloodSugar)),
    textSegment("น้ำหนัก", factCell(followup.measurements.weight)),
    textSegment("รอบเอว", factCell(followup.measurements.waistCircumference)),
    bloodPressureSegment(followup.measurements),
    textSegment("จำนวนวันที่ทำได้", followup.achievement?.achievedDays ?? NO_VALUE),
    textSegment("ผลสำเร็จ", followup.achievement ? `${followup.achievement.ratePercent}%` : NO_VALUE),
    textSegment("ผลลัพธ์", outcomeCell(followup)),
    answerSegment("ปรับแผน", followup.planAdjusted, ["ปรับ", "ไม่ปรับ"]),
    answerSegment("อุปสรรค", followup.hasObstacle, ["มี", "ไม่มี"]),
  ])}`;
}

const ROUND_REPORT_HEADER_ROW = 8;
const ROUND_REPORT_HEADERS = ["ครั้งเพิ่มเติม (จำนวน)", ...Array.from({ length: 6 }, (_, index) => `ครั้งที่ ${index + 1} · รายการในแผน`), "รายละเอียดครั้งเพิ่มเติม", "การติดตามครั้งเพิ่มเติม"];

function roundReportStartColumn(sheet: ExcelJS.Worksheet): number {
  return (sheet.name === DASHBOARD_SHEET_NAME ? DASHBOARD_TEMPLATE_WIDTH : SERVICE_TEMPLATE_WIDTH) + 1;
}

function lastRoundReportColumn(sheet: ExcelJS.Worksheet): number {
  return roundReportStartColumn(sheet) + ROUND_REPORT_HEADERS.length - 1;
}

/** Append after the native columns; their positions and clinical meanings stay fixed. */
function writeRoundReportColumns(sheet: ExcelJS.Worksheet, programs: readonly HospitalReportProgramRow[]): void {
  const start = roundReportStartColumn(sheet);
  ROUND_REPORT_HEADERS.forEach((header, index) => {
    const cell = sheet.getCell(ROUND_REPORT_HEADER_ROW, start + index);
    cell.value = header;
    cell.style = { ...sheet.getCell(ROUND_REPORT_HEADER_ROW, start - 1).style, alignment: { vertical: "top", wrapText: true } };
    sheet.getColumn(start + index).width = index === 0 ? 22 : 42;
  });
  sheet.getRow(ROUND_REPORT_HEADER_ROW).height = Math.max(sheet.getRow(ROUND_REPORT_HEADER_ROW).height ?? 0, 60);
  let rowNumber = DATA_START_ROW;
  for (const program of programs) {
    const row = sheet.getRow(rowNumber);
    row.getCell(start).value = program.extraRoundsCompleted;
    for (let round = 1; round <= 6; round += 1) row.getCell(start + round).value = roundReportCell(program.rounds.find((item) => item.roundNumber === round));
    row.getCell(start + 7).value = multiRecordCell(program.rounds.filter((round) => round.roundNumber >= 7).map(extraRoundLine));
    row.getCell(start + 8).value = multiRecordCell(program.followups.items.filter((followup) => followup.roundNumber >= 5).map(extraFollowupLine));
    for (let column = start; column <= start + 8; column += 1) row.getCell(column).alignment = { vertical: "top", wrapText: true };
    rowNumber += rowsPerProgram(program, DASHBOARD_FOLLOWUPS_PER_ROW);
  }
}

/**
 * Opens the sheet with Excel filters on `headerRow` and the header frozen; with no data rows the range is the header
 * row only. Excel itself extends the range over a filled row directly below `lastRow` (a total or a note).
 */
function applyFilterAndFreeze(
  sheet: ExcelJS.Worksheet,
  range: { headerRow: number; lastColumn: number; lastRow: number; frozenColumns: number },
): void {
  sheet.autoFilter = {
    from: { row: range.headerRow, column: 1 },
    to: { row: Math.max(range.headerRow, range.lastRow), column: range.lastColumn },
  };
  // Keeps the template's other view settings (zoom, active cell); only Excel's normal view mode can freeze panes.
  sheet.views = [{ ...sheet.views[0], style: undefined, state: "frozen", xSplit: range.frozenColumns, ySplit: range.headerRow }];
}

/** The leaf header row 8 of both template sheets; ลำดับ / ชื่อ / สกุล stay visible. */
function applyTemplateFilters(
  { dashboardSheet, serviceSheet }: TemplateWorkbook,
  programs: readonly HospitalReportProgramRow[],
  lastColumn: (sheet: ExcelJS.Worksheet) => number,
): void {
  for (const [sheet, followupsPerRow] of [
    [dashboardSheet, DASHBOARD_FOLLOWUPS_PER_ROW],
    [serviceSheet, SERVICE_FOLLOWUPS_PER_ROW],
  ] as const) {
    applyFilterAndFreeze(sheet, {
      headerRow: ROUND_REPORT_HEADER_ROW,
      lastColumn: lastColumn(sheet),
      lastRow: DATA_START_ROW + programContinuationGroups(programs, followupsPerRow).length - 1,
      frozenColumns: 3,
    });
  }
}

type TemplateWorkbook = {
  workbook: ExcelJS.Workbook;
  dashboardSheet: ExcelJS.Worksheet;
  serviceSheet: ExcelJS.Worksheet;
};

/** The customer template, which must still hold exactly its two worksheets. */
async function loadTemplateWorkbook(generatedAt: Date): Promise<TemplateWorkbook> {
  const template = await readFile(WORKBOOK_TEMPLATE_PATH);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(excelArrayBuffer(template));

  if (
    workbook.worksheets.length !== 2 ||
    workbook.getWorksheet(DASHBOARD_SHEET_NAME) === undefined ||
    workbook.getWorksheet(SERVICE_SHEET_NAME) === undefined
  ) {
    throw new Error("The customer report workbook no longer has the expected two worksheets");
  }

  const dashboardSheet = workbook.getWorksheet(DASHBOARD_SHEET_NAME);
  const serviceSheet = workbook.getWorksheet(SERVICE_SHEET_NAME);
  if (!dashboardSheet || !serviceSheet) throw new Error("The customer report worksheets are unavailable");

  workbook.creator = "DEMI";
  workbook.lastModifiedBy = "DEMI";
  workbook.created = generatedAt;
  workbook.modified = generatedAt;
  return { workbook, dashboardSheet, serviceSheet };
}

function writeTemplateSheets(
  { dashboardSheet, serviceSheet }: TemplateWorkbook,
  dataset: HospitalReportingDataset,
  nationalIds: ReportNationalIds,
  hospitalLabel?: string,
): void {
  const dashboardTemplateEndRow = templateDataEndRow(dashboardSheet);
  const serviceTemplateEndRow = templateDataEndRow(serviceSheet);
  const serviceRowCount = programContinuationGroups(dataset.programs, SERVICE_FOLLOWUPS_PER_ROW).length;
  const serviceOverflowRowCount = insertOverflowRowsBeforeNativeContent(
    serviceSheet,
    serviceRowCount,
    serviceTemplateEndRow,
  );
  clearReportBody(dashboardSheet, dashboardTemplateEndRow);
  clearReportBody(serviceSheet, serviceTemplateEndRow + serviceOverflowRowCount);
  setHeaderFacts(dashboardSheet, dataset, hospitalLabel);
  setHeaderFacts(serviceSheet, dataset, hospitalLabel);
  writeDashboardRows(dashboardSheet, dataset.programs, nationalIds);
  writeServiceRows(serviceSheet, dataset.programs, nationalIds);
  writeRoundReportColumns(dashboardSheet, dataset.programs);
  writeRoundReportColumns(serviceSheet, dataset.programs);
}

/**
 * Appended last; the template sheets keep their layout. Since C-D4 every template cell has a source, so there is
 * no never-filled list.
 */
function writeExplanationSheet(template: TemplateWorkbook): void {
  const sheet = template.workbook.addWorksheet(EXPLANATION_SHEET_NAME);
  sheet.columns = [{ width: 24 }, { width: 12 }, { width: 70 }];
  sheet.addRow(["คำอธิบายรายงาน"]).font = { bold: true };
  sheet.addRow([]);
  sheet.addRow(["ช่องว่าง", "", "ไม่มีการบันทึกข้อมูล หรือระบบคำนวณค่านั้นไม่ได้ (ค่า 0 คือค่าที่บันทึกเป็น 0)"]);
  const markRow = sheet.addRow([CHECK_MARK, "", "ตัวเลือกที่ตรงกับข้อมูลในคอลัมน์คู่ (ทำ/ไม่ทำ, มี/ไม่มี, ปรับ/ไม่ปรับ); ถ้าไม่ทราบคำตอบ ทั้งสองช่องว่าง"]);
  markRow.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
  sheet.addRow(["DM / Pre-DM", "", REPORT_CLASSIFICATION_EXPLANATION]);
  sheet.addRow(["ตัวกรอง", "", `ไฟล์เปิดพร้อมตัวกรองที่แถว ${ROUND_REPORT_HEADER_ROW} ของแผ่นรายงาน ในไฟล์เครือข่าย ใช้ตัวกรองของคอลัมน์ "${SERVICE_UNIT_HEADER}" เพื่อดูหน่วยบริการเดียว`]);
  sheet.eachRow((row) => {
    row.getCell(3).alignment = { vertical: "top", wrapText: true };
  });
}

export async function generateHospitalReportWorkbook(
  dataset: HospitalReportingDataset,
  generatedAt: Date = new Date(),
  nationalIds: ReportNationalIds = NO_NATIONAL_IDS,
): Promise<Buffer> {
  const template = await loadTemplateWorkbook(generatedAt);
  writeTemplateSheets(template, dataset, nationalIds);
  applyTemplateFilters(template, dataset.programs, lastRoundReportColumn);
  writeExplanationSheet(template);

  return Buffer.from(await template.workbook.xlsx.writeBuffer());
}

/** ADR-0025: appended after the round report columns, so no template column moves. */
function serviceUnitColumn(sheet: ExcelJS.Worksheet): number {
  return lastRoundReportColumn(sheet) + 1;
}

/** Names only: a same-named Child gets its Parent, a same-named Parent its registration date. */
function serviceUnitLabels(dataset: NetworkReportingDataset): ReadonlyMap<string, string> {
  return hospitalDisplayNames(dataset.hospitals.map(({ hospital }) => ({
    id: hospital.id,
    name: hospital.name,
    parentName: hospital.kind === "CHILD" ? dataset.parent.name : null,
    registeredAt: hospital.createdAt,
  })));
}

function serviceUnitLabel(hospital: NetworkReportingHospital, labels: ReadonlyMap<string, string>): string {
  return assertCellText(labels.get(hospital.id) ?? hospital.name);
}

/** Every row of a Program, continuation rows included, names its Hospital so the sheet filters correctly. */
function writeServiceUnitColumn(
  sheet: ExcelJS.Worksheet,
  sections: readonly NetworkReportingSection[],
  labels: ReadonlyMap<string, string>,
): void {
  const column = serviceUnitColumn(sheet);
  const header = sheet.getCell(ROUND_REPORT_HEADER_ROW, column);
  header.value = SERVICE_UNIT_HEADER;
  header.style = { ...sheet.getCell(ROUND_REPORT_HEADER_ROW, roundReportStartColumn(sheet) - 1).style, alignment: { vertical: "top", wrapText: true } };
  sheet.getColumn(column).width = 36;
  const followupsPerRow = sheet.name === DASHBOARD_SHEET_NAME ? DASHBOARD_FOLLOWUPS_PER_ROW : SERVICE_FOLLOWUPS_PER_ROW;
  let rowNumber = DATA_START_ROW;
  for (const section of sections) {
    const label = serviceUnitLabel(section.hospital, labels);
    for (const program of section.programs) {
      for (let continuation = 0; continuation < rowsPerProgram(program, followupsPerRow); continuation += 1) {
        const cell = sheet.getRow(rowNumber).getCell(column);
        cell.value = label;
        cell.alignment = { vertical: "top", wrapText: true };
        rowNumber += 1;
      }
    }
  }
}

const NETWORK_SUMMARY_HEADERS = [
  SERVICE_UNIT_HEADER,
  "ประเภท",
  "จำนวนเคส",
  "Program ทั้งหมด",
  "ACTIVE",
  "COMPLETED",
  "ความสัมพันธ์ที่ยังไม่มี Program",
  REPORT_DIABETES_LABEL,
  REPORT_RISK_LABEL,
] as const;

function summaryRowValues(counts: HospitalReportingSummary): number[] {
  return [
    counts.patientHospitalRelationships.value,
    counts.programs.total,
    counts.programs.active,
    counts.programs.completed,
    counts.relationshipsWithoutProgram.value,
    counts.classifications.diabetes,
    counts.classifications.risk,
  ];
}

/** One row per Hospital plus a total; counts only, no Patient data. */
function writeNetworkSummarySheet(
  workbook: ExcelJS.Workbook,
  dataset: NetworkReportingDataset,
  labels: ReadonlyMap<string, string>,
): void {
  const sheet = workbook.addWorksheet(NETWORK_SUMMARY_SHEET_NAME);
  const wideColumn = NETWORK_SUMMARY_HEADERS.indexOf("ความสัมพันธ์ที่ยังไม่มี Program");
  sheet.columns = NETWORK_SUMMARY_HEADERS.map((_, index) => ({ width: index === 0 ? 44 : index === wideColumn ? 30 : 18 }));
  sheet.addRow([...NETWORK_SUMMARY_HEADERS]).font = { bold: true };
  for (const section of dataset.hospitals) {
    sheet.addRow([
      serviceUnitLabel(section.hospital, labels),
      section.hospital.kind === "PARENT" ? "แม่ข่าย" : "ลูกข่าย",
      ...summaryRowValues(section.counts),
    ]);
  }
  sheet.addRow(["รวม", "", ...summaryRowValues(dataset.counts)]).font = { bold: true };
  applyFilterAndFreeze(sheet, {
    headerRow: 1,
    lastColumn: NETWORK_SUMMARY_HEADERS.length,
    lastRow: 1 + dataset.hospitals.length,
    frozenColumns: 0,
  });
}

/**
 * ADR-0025: the customer template filled with every selected network Hospital, grouped by Hospital in dataset
 * order with continuous Program numbering, plus the "หน่วยบริการ" column and a per-Hospital summary sheet.
 */
export async function generateNetworkReportWorkbook(
  dataset: NetworkReportingDataset,
  generatedAt: Date = new Date(),
  nationalIds: ReportNationalIds = NO_NATIONAL_IDS,
): Promise<Buffer> {
  const template = await loadTemplateWorkbook(generatedAt);
  const programs = dataset.hospitals.flatMap((section) => section.programs);
  writeTemplateSheets(
    template,
    {
      hospital: dataset.parent,
      cohort: dataset.cohort,
      counts: dataset.counts,
      programs,
    },
    nationalIds,
    `โรงพยาบาล: ${assertCellText(dataset.parent.name)} และเครือข่าย (${dataset.hospitals.length.toLocaleString("th-TH")} แห่ง)`,
  );
  const labels = serviceUnitLabels(dataset);
  writeServiceUnitColumn(template.dashboardSheet, dataset.hospitals, labels);
  writeServiceUnitColumn(template.serviceSheet, dataset.hospitals, labels);
  applyTemplateFilters(template, programs, serviceUnitColumn);
  writeNetworkSummarySheet(template.workbook, dataset, labels);
  writeExplanationSheet(template);

  return Buffer.from(await template.workbook.xlsx.writeBuffer());
}

export async function exportHospitalReportingWorkbook(
  actor: ActorContext | null | undefined,
  input: unknown,
): Promise<{ buffer: Buffer; generatedAt: Date }> {
  const dataset = await getHospitalReportingDatasetForExport(actor, input);
  const nationalIds = await loadReportNationalIds(getPrisma(), dataset.programs);
  const buffer = await generateHospitalReportWorkbook(dataset, new Date(), nationalIds);
  const generatedAt = new Date();

  const access = await resolveHospitalReportingAccessContext(
    actor,
    dataset.hospital.id,
    "hospital:report:export",
  );
  await recordAuditEvent({
    actorUserId: access.actor.userId,
    action: "hospital_reporting.export.prepared",
    resourceType: "Hospital",
    resourceId: access.hospital.id,
    metadata: {
      capability: "hospital:report:export",
      accessBasis: access.accessBasis,
      generatedAt: generatedAt.toISOString(),
      outcome: "prepared",
      programCount: dataset.programs.length,
      cohort: dataset.cohort,
      // ADR-0037 NID-D7: a count only, never a value.
      includesIdentityNumber: true,
      identityNumberCount: nationalIds.size,
    },
  });

  return { buffer, generatedAt };
}

export async function exportGlobalAdminHospitalReportingWorkbook(
  actor: ActorContext | null | undefined,
  input: unknown,
): Promise<{ buffer: Buffer; generatedAt: Date; hospitalCode: string }> {
  const parsed = hospitalReportExportRequestSchema.safeParse(input);
  if (!parsed.success) {
    await recordGlobalReportingAudit({
      actorUserId: actor?.userId,
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      outcome: "denied",
      reason: "INVALID_REQUEST",
    });
    throw new ValidationError("ข้อมูลคำขอส่งออกรายงานไม่ถูกต้อง");
  }

  let dataset: HospitalReportingDataset;
  let nationalIds: ReportNationalIds;
  let buffer: Buffer;
  const generatedAt = new Date();
  try {
    dataset = await getGlobalAdminHospitalReportingDatasetForExport(actor, parsed.data);
    nationalIds = await loadReportNationalIds(getPrisma(), dataset.programs);
    buffer = await generateHospitalReportWorkbook(dataset, generatedAt, nationalIds);
    await resolveGlobalReportingAccessContext(
      actor,
      GLOBAL_REPORTING_CAPABILITIES.export,
      dataset.hospital.id,
    );
  } catch (error: unknown) {
    await recordGlobalReportingAudit({
      actorUserId: actor?.userId,
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      hospitalId: parsed.data.hospitalId,
      outcome: "denied",
      reason: globalReportingAuditReasonForError(error),
    });
    throw error;
  }

  await recordGlobalReportingAudit({
    actorUserId: actor?.userId,
    capability: GLOBAL_REPORTING_CAPABILITIES.export,
    hospitalId: dataset.hospital.id,
    outcome: "prepared",
    identityNumberCount: nationalIds.size,
  });

  return { buffer, generatedAt, hospitalCode: dataset.hospital.hospitalCode };
}

export const hospitalReportWorkbookInternals = {
  assignmentCell,
  factCell,
  programContinuationGroups,
  rowsPerProgram,
  serviceUnitColumn,
  setHeaderFacts,
  writeDashboardRows,
  writeServiceRows,
};
