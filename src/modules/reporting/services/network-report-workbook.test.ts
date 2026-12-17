import ExcelJS from "exceljs";
import { PatientProgramStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import type {
  HospitalReportProgramRow,
  HospitalReportingSummary,
  NetworkReportingDataset,
  NetworkReportingSection,
} from "../projections/hospital-report-projection";
import { generateHospitalReportWorkbook, generateNetworkReportWorkbook } from "./hospital-report-workbook-service";

const DASHBOARD = "Dashboard ภาพรวม";
const SERVICE = "รายงานการจัดบริการ";
const SUMMARY = "สรุปรายหน่วยบริการ";

function programId(index: number): string {
  return `33333333-3333-4333-8333-${String(index).padStart(12, "0")}`;
}

function program(index: number, givenName: string, followupCount = 0): HospitalReportProgramRow {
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
    patientProgramId: programId(index),
    patientHospitalRelationshipId: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
    patient: {
      displayName: `${givenName} ทดสอบ`,
      givenName,
      familyName: "ทดสอบ",
      hospitalNumber: { state: "RECORDED", value: `HN-${index}` },
    },
    currentRelationshipOsmAssignment: { state: "MISSING" },
    lifecycle: { status: PatientProgramStatus.ACTIVE, startedAt: "2026-08-17T05:00:00.000Z", completedAt: { state: "NOT_RECORDED" } },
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

function counts(
  relationships: number,
  active: number,
  completed: number,
  withoutProgram: number,
  diabetes = 0,
  risk = 0,
): HospitalReportingSummary {
  return {
    patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: relationships },
    relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: withoutProgram },
    programs: { grain: "PATIENT_PROGRAM", total: active + completed, active, completed },
    classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes, risk },
  };
}

const parentSection: NetworkReportingSection = {
  hospital: { id: "11111111-1111-4111-8111-000000000001", hospitalCode: "P-001", name: "โรงพยาบาลแม่ข่าย", createdAt: new Date("2026-01-05T00:00:00.000Z"), kind: "PARENT" },
  counts: counts(3, 2, 0, 1, 2, 1),
  // Five Follow-ups: the first Program spans two rows on both sheets.
  programs: [program(1, "แม่หนึ่ง", 5), program(2, "แม่สอง")],
};
const childSection: NetworkReportingSection = {
  hospital: { id: "11111111-1111-4111-8111-000000000002", hospitalCode: "C-002", name: "รพ.สต.ลูกข่าย ก", createdAt: new Date("2026-01-05T00:00:00.000Z"), kind: "CHILD" },
  counts: counts(1, 1, 0, 0, 0, 1),
  programs: [program(3, "ลูกหนึ่ง")],
};

function networkDataset(): NetworkReportingDataset {
  return {
    parent: { id: parentSection.hospital.id, hospitalCode: "P-001", name: "โรงพยาบาลแม่ข่าย" },
    cohort: "ACTIVE",
    counts: counts(4, 3, 0, 1, 2, 2),
    hospitals: [parentSection, childSection],
  };
}

async function load(bytes: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  return workbook;
}

function sheet(workbook: ExcelJS.Workbook, name: string): ExcelJS.Worksheet {
  const found = workbook.getWorksheet(name);
  if (!found) throw new Error(`Missing worksheet ${name}`);
  return found;
}

describe("ADR-0025 network report workbook", () => {
  it("adds the summary sheet after the two template sheets and the explanation sheet last", async () => {
    const workbook = await load(await generateNetworkReportWorkbook(networkDataset()));

    expect(workbook.worksheets.map(({ name }) => name)).toEqual([DASHBOARD, SERVICE, SUMMARY, "คำอธิบาย"]);
  });

  it("appends หน่วยบริการ after the round report columns without moving any existing column", async () => {
    const dataset = networkDataset();
    const network = await load(await generateNetworkReportWorkbook(dataset));
    const single = await load(await generateHospitalReportWorkbook({
      hospital: dataset.parent,
      cohort: dataset.cohort,
      counts: dataset.counts,
      programs: dataset.hospitals.flatMap(({ programs }) => programs),
    }));

    for (const [name, lastExistingColumn] of [[DASHBOARD, 52], [SERVICE, 87]] as const) {
      const networkSheet = sheet(network, name);
      const singleSheet = sheet(single, name);
      expect(singleSheet.columnCount).toBe(lastExistingColumn);
      expect(networkSheet.columnCount).toBe(lastExistingColumn + 1);
      expect(networkSheet.getCell(8, lastExistingColumn + 1).value).toBe("หน่วยบริการ");
      expect(networkSheet.getCell(8, lastExistingColumn + 1).font).toEqual(networkSheet.getCell(8, lastExistingColumn).font);
      // Header rows differ only in the Hospital label; every data and column header cell is unchanged.
      for (let row = 5; row <= 12; row += 1) {
        for (let column = 1; column <= lastExistingColumn; column += 1) {
          expect(networkSheet.getCell(row, column).value, `${name} R${row}C${column}`).toEqual(singleSheet.getCell(row, column).value);
        }
      }
    }
  });

  it("groups rows by Hospital in dataset order with continuous numbering and labels every row", async () => {
    const workbook = await load(await generateNetworkReportWorkbook(networkDataset()));

    for (const [name, unitColumn] of [[DASHBOARD, "BA"], [SERVICE, "CJ"]] as const) {
      const target = sheet(workbook, name);
      expect([9, 10, 11, 12].map((row) => target.getCell(`B${row}`).value)).toEqual(["แม่หนึ่ง", "แม่หนึ่ง", "แม่สอง", "ลูกหนึ่ง"]);
      expect([9, 10, 11, 12].map((row) => target.getCell(`A${row}`).value)).toEqual([1, "", 2, 3]);
      expect([9, 10, 11, 12].map((row) => target.getCell(`${unitColumn}${row}`).value)).toEqual([
        "โรงพยาบาลแม่ข่าย",
        "โรงพยาบาลแม่ข่าย",
        "โรงพยาบาลแม่ข่าย",
        "รพ.สต.ลูกข่าย ก",
      ]);
      expect(target.getCell(`${unitColumn}13`).value).toBeNull();
    }
  });

  it("labels the header with the Parent and network size and sums the counts", async () => {
    const workbook = await load(await generateNetworkReportWorkbook(networkDataset()));
    const dashboard = sheet(workbook, DASHBOARD);
    const service = sheet(workbook, SERVICE);

    expect(dashboard.getCell("A1").value).toBe("โรงพยาบาล: โรงพยาบาลแม่ข่าย และเครือข่าย (2 แห่ง)");
    expect(service.getCell("A2").value).toBe("โรงพยาบาล: โรงพยาบาลแม่ข่าย และเครือข่าย (2 แห่ง)");
    expect(dashboard.getCell("B2").value).toBe(4);
    expect(dashboard.getCell("F2").value).toBe(3);
    expect(dashboard.getCell("B3").value).toBe(1);
    // C-D3: DM / Pre-DM are the network totals, summed per relationship.
    expect([dashboard.getCell("D2").value, dashboard.getCell("D3").value]).toEqual([2, 2]);
    expect([service.getCell("D3").value, service.getCell("D4").value]).toEqual([2, 2]);
    expect(service.getCell("B3").value).toBe(4);
    expect(service.getCell("F4").value).toBe("3 / 0");
  });

  it("writes one count-only summary row per Hospital and a total row", async () => {
    const workbook = await load(await generateNetworkReportWorkbook(networkDataset()));
    const summary = sheet(workbook, SUMMARY);
    const rows = [1, 2, 3, 4].map((row) => (summary.getRow(row).values as unknown[]).slice(1));

    expect(rows).toEqual([
      ["หน่วยบริการ", "ประเภท", "จำนวนเคส", "Program ทั้งหมด", "ACTIVE", "COMPLETED", "ความสัมพันธ์ที่ยังไม่มี Program", "เบาหวาน (DM)", "กลุ่มเสี่ยง (Pre-DM)"],
      ["โรงพยาบาลแม่ข่าย", "แม่ข่าย", 3, 2, 2, 0, 1, 2, 1],
      ["รพ.สต.ลูกข่าย ก", "ลูกข่าย", 1, 1, 1, 0, 0, 0, 1],
      ["รวม", "", 4, 3, 3, 0, 1, 2, 2],
    ]);
    expect(summary.rowCount).toBe(4);
    expect(JSON.stringify(rows)).not.toContain("แม่หนึ่ง");
    expect(JSON.stringify(rows)).not.toMatch(/P-001|C-002/u);
  });

  it("opens filtered through หน่วยบริการ and every continuation row, with the headers frozen", async () => {
    const dataset = networkDataset();
    const child: NetworkReportingSection = { ...childSection, programs: [program(3, "ลูกหนึ่ง", 9)] };
    const workbook = await load(await generateNetworkReportWorkbook({ ...dataset, hospitals: [parentSection, child] }));

    for (const [name, unitColumn] of [[DASHBOARD, "BA"], [SERVICE, "CJ"]] as const) {
      const target = sheet(workbook, name);
      // Parent rows 9-11 (two + one), Child rows 12-14 (nine Follow-ups).
      expect(target.autoFilter).toBe(`A8:${unitColumn}14`);
      expect(target.getCell(`${unitColumn}8`).value).toBe("หน่วยบริการ");
      expect([9, 10, 11, 12, 13, 14].map((row) => target.getCell(`${unitColumn}${row}`).value)).toEqual([
        ...Array<string>(3).fill("โรงพยาบาลแม่ข่าย"),
        ...Array<string>(3).fill("รพ.สต.ลูกข่าย ก"),
      ]);
      expect(target.views[0]).toMatchObject({ state: "frozen", xSplit: 3, ySplit: 8 });
    }
  });

  it("filters the summary sheet without its total row", async () => {
    const summary = sheet(await load(await generateNetworkReportWorkbook(networkDataset())), SUMMARY);

    expect(summary.autoFilter).toBe("A1:I3");
    expect(summary.getCell("A4").value).toBe("รวม");
    expect(summary.views[0]).toMatchObject({ state: "frozen", xSplit: 0, ySplit: 1 });
  });

  it("filters only the header row when no selected Hospital has a Program", async () => {
    const dataset = networkDataset();
    const hospitals = dataset.hospitals.map((section) => ({ ...section, programs: [] }));
    const workbook = await load(await generateNetworkReportWorkbook({ ...dataset, hospitals }));

    expect(sheet(workbook, DASHBOARD).autoFilter).toBe("A8:BA8");
    expect(sheet(workbook, SERVICE).autoFilter).toBe("A8:CJ8");
  });

  it("tells a same-named Child apart by its Parent in the unit column and summary, never by code", async () => {
    const dataset = networkDataset();
    const twin: NetworkReportingSection = {
      ...dataset.hospitals[1] as NetworkReportingSection,
      hospital: { id: "11111111-1111-4111-8111-000000000003", hospitalCode: "C-003", name: "รพ.สต.ลูกข่าย  ก", createdAt: new Date("2026-02-05T00:00:00.000Z"), kind: "CHILD" },
      programs: [],
    };
    const parentTwin: NetworkReportingSection = { ...parentSection, hospital: { ...parentSection.hospital, name: "รพ.สต.ลูกข่าย ก" } };
    const workbook = await load(await generateNetworkReportWorkbook({ ...dataset, hospitals: [parentTwin, ...dataset.hospitals.slice(1), twin] }));
    const summary = sheet(workbook, SUMMARY);

    expect([2, 3, 4].map((row) => summary.getCell(`A${row}`).value)).toEqual([
      "รพ.สต.ลูกข่าย ก · ขึ้นทะเบียน 5 ม.ค. 2569",
      "รพ.สต.ลูกข่าย ก · ลูกข่ายของ โรงพยาบาลแม่ข่าย · ขึ้นทะเบียน 5 ม.ค. 2569",
      "รพ.สต.ลูกข่าย  ก · ลูกข่ายของ โรงพยาบาลแม่ข่าย · ขึ้นทะเบียน 5 ก.พ. 2569",
    ]);
  });
});
