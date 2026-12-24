import { join } from "node:path";

import ExcelJS from "exceljs";
import { PatientProgramStatus } from "@prisma/client";
import { beforeAll, describe, expect, it } from "vitest";

import type {
  HospitalReportProgramRow,
  HospitalReportingDataset,
  NetworkReportingDataset,
} from "../projections/hospital-report-projection";
import { generateHospitalReportWorkbook, generateNetworkReportWorkbook } from "./hospital-report-workbook-service";

const DASHBOARD = "Dashboard ภาพรวม";
const SERVICE = "รายงานการจัดบริการ";
const NATIVE_WIDTH = { [DASHBOARD]: 43, [SERVICE]: 78 } as const;
const SHEETS = [DASHBOARD, SERVICE] as const;
const FIRST_DATA_ROW = 9;

function program(index: number, followupCount = 0): HospitalReportProgramRow {
  const followups = Array.from({ length: followupCount }, (_, followupIndex) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index * 100 + followupIndex).padStart(12, "0")}`,
    roundNumber: followupIndex + 1,
    recordedAt: "2026-09-01T05:00:00.000Z",
    serviceDate: null,
    planAdjusted: null,
    hasObstacle: null,
    planReviewed: false,
    achievement: null,
    achievedDaysByCategory: { food: null, exercise: null },
    measurements: {
      bloodSugar: { state: "RECORDED" as const, value: followupIndex + 100 },
      weight: { state: "NOT_RECORDED" as const },
      waistCircumference: { state: "NOT_RECORDED" as const },
      systolicBloodPressure: { state: "NOT_RECORDED" as const },
      diastolicBloodPressure: { state: "NOT_RECORDED" as const },
    },
    activityProgress: [],
  }));
  return {
    rounds: [],
    extraRoundsCompleted: 0,
    patientProgramId: `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`,
    patientHospitalRelationshipId: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
    patient: {
      displayName: `ผู้ป่วย${index} ทดสอบ`,
      givenName: `ผู้ป่วย${index}`,
      familyName: "ทดสอบ",
      hospitalNumber: { state: "RECORDED", value: `HN-${index}` },
    },
    currentRelationshipOsmAssignment: { state: "MISSING" },
    lifecycle: { status: PatientProgramStatus.COMPLETED, startedAt: "2026-08-17T05:00:00.000Z", completedAt: { state: "RECORDED", value: "2026-11-17T05:00:00.000Z" }, careEndedAt: null },
    baseline: { state: "MISSING" },
    serviceOne: {
      routine: { state: "MISSING" },
      floatingChart: { state: "MISSING" },
      dreamCard: { state: "MISSING" },
      confidence: { state: "MISSING" },
    },
    booklet: {
      healthChoice: { round1: { state: "MISSING" }, round4: { state: "MISSING" } },
      microHabit: { state: "MISSING" },
      planReview: { state: "MISSING" },
    },
    goalPlans: { totalCount: 0, hasMore: false, items: [] },
    followups: { totalCount: followups.length, items: followups, hasMore: false },
    finalAssessment: { state: "MISSING" },
    roundVitals: { round1: { state: "MISSING" }, round2: { state: "MISSING" } },
    latestHeightCm: { state: "NOT_RECORDED" },
    bmi: { baseline: { state: "NOT_RECORDED" }, after: { state: "NOT_RECORDED" } },
    screening: { pam: { state: "MISSING" }, proms: { state: "MISSING" } },
    illnessDuration: { state: "NOT_RECORDED" },
    weeklyExercise: { before: { state: "NOT_RECORDED" }, after: { state: "NOT_RECORDED" } },
  };
}

/** One sheet row per Program (E3-D2); every third one, the first included, has Follow-ups of rounds 3–12. */
function programsFilling(dataRowCount: number): HospitalReportProgramRow[] {
  return Array.from({ length: dataRowCount }, (_, index) => program(index + 1, index % 3 === 0 ? 10 : 4));
}

const hospital = { id: "11111111-1111-4111-8111-000000000001", hospitalCode: "P-001", name: "โรงพยาบาลแม่ข่าย" };

function dataset(dataRowCount: number): HospitalReportingDataset {
  const programs = programsFilling(dataRowCount);
  return {
    hospital,
    cohort: "ACTIVE",
    counts: {
      patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: programs.length },
      relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 0 },
      programs: { grain: "PATIENT_PROGRAM", total: programs.length, active: 0, completed: programs.length, careEnded: 0 },
      classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes: 0, risk: 0 },
    },
    programs,
  };
}

function networkDataset(dataRowCount: number): NetworkReportingDataset {
  const { cohort, counts, programs } = dataset(dataRowCount);
  return {
    parent: hospital,
    cohort,
    counts,
    hospitals: [{ hospital: { ...hospital, createdAt: new Date("2026-01-05T00:00:00.000Z"), kind: "PARENT" }, counts, programs }],
  };
}

const WORKBOOKS = [
  ["single-Hospital", (rows: number) => generateHospitalReportWorkbook(dataset(rows))],
  ["network", (rows: number) => generateNetworkReportWorkbook(networkDataset(rows))],
] as const;

async function load(bytes: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  return workbook;
}

function sheetOf(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const found = workbook.getWorksheet(name);
  if (!found) throw new Error(`Missing worksheet ${name}`);
  return found;
}

let template: ExcelJS.Workbook;
beforeAll(async () => {
  template = new ExcelJS.Workbook();
  await template.xlsx.readFile(join(process.cwd(), "docs", "Dashboard App Demi.xlsx"));
});

describe.each(WORKBOOKS)("date and Achieve score column widths in the %s workbook", (_, generate) => {
  it("shows every date and a 100.0% score in full and keeps every other template width", async () => {
    const workbook = await load(await generate(2));
    // E4-D5: S, V, Y, AB, AE and AH; the service sheet's rate columns are wide enough in the template.
    const scoreColumns = { [DASHBOARD]: [19, 22, 25, 28, 31, 34], [SERVICE]: [] as number[] };
    const expectedDateColumns = { [DASHBOARD]: [7, 35], [SERVICE]: [7, 8, 36, 47, 61, 70] };
    for (const name of SHEETS) {
      const sheet = sheetOf(workbook, name);
      const dateColumns = new Set<number>();
      sheet.eachRow((row) => row.eachCell((cell, column) => {
        if (cell.numFmt === "dd/mm/yyyy") dateColumns.add(column);
      }));
      expect([...dateColumns].sort((left, right) => left - right), name).toEqual(expectedDateColumns[name]);
      for (let column = 1; column <= NATIVE_WIDTH[name]; column += 1) {
        const width = sheet.getColumn(column).width;
        if (dateColumns.has(column)) expect(width, `${name} column ${column}`).toBeGreaterThanOrEqual(11);
        else if (scoreColumns[name].includes(column)) expect(width, `${name} column ${column}`).toBeGreaterThanOrEqual(8);
        else expect(width, `${name} column ${column}`).toBe(sheetOf(template, name).getColumn(column).width);
      }
    }
  });
});

/** Every native cell of the row as value, style and merge, so a moved row can be compared with its template row. */
function rowLayout(sheet: ExcelJS.Worksheet, rowNumber: number, width: number, withValues: boolean): unknown {
  const row = sheet.getRow(rowNumber);
  return {
    height: row.height,
    cells: Array.from({ length: width }, (_, index) => {
      const cell = row.getCell(index + 1);
      return { value: withValues ? cell.value : null, style: cell.style, master: cell.isMerged ? cell.master.address : null };
    }),
  };
}

function lastBorderedRow(sheet: ExcelJS.Worksheet, width: number): number {
  for (let rowNumber = sheet.rowCount; rowNumber >= FIRST_DATA_ROW; rowNumber -= 1) {
    for (let column = 1; column <= width; column += 1) {
      if (Object.keys(sheet.getCell(rowNumber, column).border ?? {}).length > 0) return rowNumber;
    }
  }
  return FIRST_DATA_ROW - 1;
}

describe.each(WORKBOOKS)("data grid of the %s workbook", (_, generate) => {
  it.each([0, 1, 2, 21, 22, 23, 40])("keeps exactly %i bordered data rows and the notes after one empty row", async (dataRowCount) => {
    const workbook = await load(await generate(dataRowCount));
    const lastDataRow = FIRST_DATA_ROW - 1 + dataRowCount;

    for (const name of SHEETS) {
      const sheet = sheetOf(workbook, name);
      const native = sheetOf(template, name);
      const width = NATIVE_WIDTH[name];
      expect(lastBorderedRow(sheet, sheet.columnCount), name).toBe(lastDataRow);
      for (let row = FIRST_DATA_ROW; row <= lastDataRow; row += 1) {
        expect(Object.keys(sheet.getCell(row, 1).border ?? {}).length, `${name} row ${row}`).toBeGreaterThan(0);
        expect(sheet.getCell(row, 2).value, `${name} row ${row}`).toMatch(/^ผู้ป่วย/u);
      }
      expect([...sheet.model.merges].sort(), name).toEqual([...native.model.merges].sort());
      for (let row = 1; row < FIRST_DATA_ROW; row += 1) {
        // Rows 1–4 also hold the Hospital facts.
        expect(rowLayout(sheet, row, width, row > 4), `${name} row ${row}`).toEqual(rowLayout(native, row, width, row > 4));
      }
    }

    expect(sheetOf(workbook, DASHBOARD).rowCount).toBe(lastDataRow);
    const service = sheetOf(workbook, SERVICE);
    const nativeService = sheetOf(template, SERVICE);
    expect(service.getCell(lastDataRow + 2, 36).value).toBe("หมายเหตุ");
    expect(service.rowCount).toBe(lastDataRow + 8);
    expect((service.getRow(lastDataRow + 1).values as unknown[]).filter(Boolean)).toEqual([]);
    // Template rows 31–37 move as one block.
    for (let offset = 0; offset <= 6; offset += 1) {
      expect(rowLayout(service, lastDataRow + 2 + offset, 78, true), `note row ${offset}`)
        .toEqual(rowLayout(nativeService, 31 + offset, 78, true));
    }
  });
});
