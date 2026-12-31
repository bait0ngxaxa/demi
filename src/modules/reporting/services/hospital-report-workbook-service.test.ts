import ExcelJS from "exceljs";
import { PatientProgramStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import type {
  HospitalReportProgramRow,
  HospitalReportingDataset,
} from "../projections/hospital-report-projection";
import { generateHospitalReportWorkbook } from "./hospital-report-workbook-service";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const relationshipId = "22222222-2222-4222-8222-222222222222";
const activeProgramId = "33333333-3333-4333-8333-333333333333";
const completedProgramId = "44444444-4444-4444-8444-444444444444";

function program(input: { id: string; status: PatientProgramStatus; followups?: number }): HospitalReportProgramRow {
  const followups = Array.from({ length: input.followups ?? 0 }, (_, index) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(index + 1).padStart(12, "0")}`,
    roundNumber: index + 1,
    recordedAt: new Date(`2026-08-${String(17 + index).padStart(2, "0")}T05:00:00.000Z`).toISOString(),
    serviceDate: null,
    planAdjusted: null,
    hasObstacle: null,
    planReviewed: false,
    achievement: null,
    achievedDaysByCategory: { food: null, exercise: null },
    measurements: {
      bloodSugar: { state: "RECORDED" as const, value: index + 1 },
      weight: { state: "NOT_RECORDED" as const },
      waistCircumference: { state: "NOT_RECORDED" as const },
      systolicBloodPressure: { state: "NOT_RECORDED" as const },
      diastolicBloodPressure: { state: "NOT_RECORDED" as const },
    },
    activityProgress: [{
      activityCode: "walk",
      activityLabel: "เดินออกกำลังกาย",
      status: "PARTIAL" as const,
      achievedDays: null,
    }],
  }));

  return {
    rounds: [], extraRoundsCompleted: 0,
    patientProgramId: input.id,
    patientHospitalRelationshipId: relationshipId,
    patient: {
      displayName: "สมชาย ใจดี",
      givenName: "สมชาย",
      familyName: "ใจดี",
      hospitalNumber: { state: "RECORDED", value: "LOCAL-001" },
    },
    currentRelationshipOsmAssignment: {
      state: "PRESENT",
      value: { displayName: "อสม. ปัจจุบัน", assignedAt: "2026-08-01T05:00:00.000Z" },
    },
    lifecycle: {
      status: input.status,
      startedAt: "2026-08-17T05:00:00.000Z",
      completedAt: input.status === PatientProgramStatus.COMPLETED
        ? { state: "RECORDED", value: "2026-09-01T05:00:00.000Z" }
        : { state: "NOT_RECORDED" },
      careEndedAt: null,
    },
    baseline: {
      state: "PRESENT",
      value: {
        recordedOn: "2026-08-16T00:00:00.000Z",
        measurements: {
          bloodSugar: { state: "NOT_RECORDED" },
          weight: { state: "RECORDED", value: 0 },
          waistCircumference: { state: "NOT_RECORDED" },
          systolicBloodPressure: { state: "RECORDED", value: 120 },
          diastolicBloodPressure: { state: "NOT_RECORDED" },
        },
        heightCm: { state: "RECORDED", value: 0 },
        hba1c: { state: "RECORDED", value: 7.1 },
        confidenceScore: { state: "RECORDED", value: 6 },
        cvdRiskScore: { state: "NOT_RECORDED" },
      },
    },
    roundTools: {
      routine: { state: "PRESENT", value: { recordedAt: "2026-08-18T05:00:00.000Z" } },
      floatingChart: { state: "MISSING" },
      dreamCard: { state: "MISSING" },
      // R1-E: the Before ruler (column M) is the round-1 ไม้บรรทัดวัดใจ, not the Baseline score.
      confidence: { state: "PRESENT", value: { recordedAt: "2026-07-02T03:00:00.000Z", score: 6, roundNumber: 1 } },
    },
    booklet: {
      healthChoice: { round1: { state: "MISSING" }, round4: { state: "MISSING" } },
      microHabit: { state: "MISSING" },
      planReview: { state: "MISSING" },
    },
    goalPlans: {
      totalCount: 1,
      hasMore: false,
      items: [{
        id: "55555555-5555-4555-8555-555555555555",
        roundNumber: 1,
        primaryGoalCode: "weight",
        primaryGoalLabel: "น้ำหนัก",
        items: [{
          activityCode: "walk",
          activityLabel: "เดินออกกำลังกาย",
          category: "EXERCISE",
          targetDays: 3,
          targetValue: { state: "RECORDED", value: 0 },
          targetUnit: { state: "RECORDED", value: "นาที" },
        }],
      }],
    },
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

function dataset(): HospitalReportingDataset {
  return {
    hospital: { id: hospitalId, hospitalCode: "DEMO-A", name: "โรงพยาบาลทดสอบ" },
    cohort: "ACTIVE",
    counts: {
      patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 1 },
      relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 0 },
      programs: { grain: "PATIENT_PROGRAM", total: 2, active: 1, completed: 1, careEnded: 0 },
      classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes: 0, risk: 1 },
    },
    programs: [
      program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE, followups: 7 }),
      program({ id: completedProgramId, status: PatientProgramStatus.COMPLETED }),
    ],
  };
}

describe("Hospital reporting customer workbook export", () => {
  it("keeps rounds 1-6 and writes nothing about rounds 7+ or the round plan beside the template columns (E3-D1)", async () => {
    const record = program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE });
    record.rounds = Array.from({ length: 8 }, (_, index) => ({ roundNumber: index + 1, title: `ครั้งที่ ${index + 1}`, completed: true, plannedItems: 3, doneItems: 1, skippedItems: 2, notDoneAtCloseItems: 2, patientRecordedItems: 1, vitals: { weight: 66, bloodSugar: 123 } }));
    record.extraRoundsCompleted = 2;
    const workbook = new ExcelJS.Workbook();
    const bytes = await generateHospitalReportWorkbook({ ...dataset(), programs: [record] });
    await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
    const dashboard = workbook.getWorksheet("Dashboard ภาพรวม");
    const service = workbook.getWorksheet("รายงานการจัดบริการ");
    expect(dashboard?.getCell("W9").value).toBe(123);
    expect(dashboard?.getCell("X9").value).toBe(66);
    expect(dashboard?.columnCount).toBe(43);
    expect(service?.columnCount).toBe(78);
    for (const sheet of [dashboard, service]) {
      const text = JSON.stringify(sheet?.getSheetValues());
      for (const removed of ["ครั้งเพิ่มเติม", "รายการในแผน", "ผู้ป่วยบันทึกเอง", "ครั้งที่ 7", "ครั้งที่ 8"]) {
        expect(text, removed).not.toContain(removed);
      }
    }
  });

  it("writes the supplied national ID as text in column D of every Program row of the Patient (ADR-0037 NID-D7)", async () => {
    const nationalId = "1000000000009";
    const bytes = await generateHospitalReportWorkbook(
      dataset(),
      new Date("2026-10-11T05:00:00.000Z"),
      new Map([[relationshipId, nationalId]]),
    );
    const workbook = new ExcelJS.Workbook();
    const workbookBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (!(workbookBytes instanceof ArrayBuffer)) throw new Error("Workbook bytes are unavailable");
    await workbook.xlsx.load(workbookBytes);

    for (const name of ["Dashboard ภาพรวม", "รายงานการจัดบริการ"]) {
      const sheet = workbook.getWorksheet(name);
      if (!sheet) throw new Error(`Missing worksheet ${name}`);
      for (const address of ["D9", "D10"]) {
        expect(sheet.getCell(address).value, `${name}!${address}`).toBe(nationalId);
        expect(sheet.getCell(address).numFmt, `${name}!${address}`).toBe("@");
      }
      expect(sheet.getCell("D11").value).toBeNull();
    }
  });

  it("generates the two customer worksheets, retains zero/missing distinctions and writes one row per Program (E3-D2)", async () => {
    const bytes = await generateHospitalReportWorkbook(dataset(), new Date("2026-10-11T05:00:00.000Z"));
    const workbook = new ExcelJS.Workbook();
    const workbookBytes = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    if (!(workbookBytes instanceof ArrayBuffer)) throw new Error("Workbook bytes are unavailable");
    await workbook.xlsx.load(workbookBytes);

    expect(workbook.worksheets.map(({ name }) => name)).toEqual([
      "Dashboard ภาพรวม",
      "รายงานการจัดบริการ",
      "คำอธิบาย",
    ]);

    const dashboard = workbook.getWorksheet("Dashboard ภาพรวม");
    const service = workbook.getWorksheet("รายงานการจัดบริการ");
    expect(dashboard).toBeDefined();
    expect(service).toBeDefined();
    if (!dashboard || !service) throw new Error("Expected report sheets to exist");

    expect(dashboard.getCell("A1").value).toContain("โรงพยาบาลทดสอบ");
    expect(dashboard.getCell("A1").value).not.toContain("DEMO-A");
    expect(dashboard.getCell("B2").value).toBe(1);
    expect(dashboard.getCell("C2").value).toBe("เบาหวาน (DM)");
    // C-D4: DM / Pre-DM counts from the dataset; zero is written as 0, not left empty.
    expect([dashboard.getCell("D2").value, dashboard.getCell("D3").value]).toEqual([0, 1]);
    expect([service.getCell("C3").value, service.getCell("D3").value]).toEqual(["เบาหวาน (DM)", 0]);
    expect([service.getCell("C4").value, service.getCell("D4").value]).toEqual(["กลุ่มเสี่ยง (Pre-DM)", 1]);
    expect(dashboard.columnCount).toBe(43);
    expect(dashboard.getCell("B9").value).toBe("สมชาย");
    expect(dashboard.getCell("C9").value).toBe("ใจดี");
    // ADR-0037 NID-D7: no national ID was supplied, so column D is empty, and the HN is never exported.
    expect(dashboard.getCell("D9").value).toBeNull();
    expect(dashboard.getCell("D9").numFmt).toBe("@");
    expect(dashboard.getCell("J9").value).toBeNull();
    expect(dashboard.getCell("K9").value).toBe(0);
    // No round vitals recorded for rounds 1-2 in this fixture.
    expect(dashboard.getCell("Q9").value).toBeNull();
    // Follow-ups 1–4 fill rounds 3–6; Follow-ups 5+ add neither a value nor a row.
    expect(["W9", "Z9", "AC9", "AF9"].map((address) => dashboard.getCell(address).value)).toEqual([1, 2, 3, 4]);
    expect(dashboard.rowCount).toBe(10);
    expect(["A9", "A10", "A11"].map((address) => dashboard.getCell(address).value)).toEqual([1, 2, null]);
    expect(dashboard.getCell("AI9").value).toBeNull();
    expect(dashboard.getCell("AI10").value).toBeInstanceOf(Date);
    // D7/D8: CVD not recorded on this Baseline; HbA1c is approved and reported as recorded.
    expect(dashboard.getCell("H9").value).toBeNull();
    expect(dashboard.getCell("I9").value).toBe(7.1);
    expect(dashboard.getCell("AJ9").value).toBeNull();
    expect(dashboard.getCell("W10").value).toBeNull();

    expect(service.getCell("A1").value).toBe("Service Process record");
    expect(service.getCell("A2").value).toContain("โรงพยาบาลทดสอบ");
    expect(service.getCell("A2").value).not.toContain("DEMO-A");
    expect(service.getCell("B3").value).toBe(1);
    expect(service.columnCount).toBe(78);
    expect(service.getCell("B9").value).toBe("สมชาย");
    expect(service.getCell("D9").value).toBeNull();
    expect(service.getCell("S8").value).toBe("ทำ");
    expect(service.getCell("T9").value).toBe("\u2713");
    expect(service.getCell("U9").value).toBe("\u2713");
    // Round 2 (V2-D6): one food pair (no food item -> ไม่มี) and the exercise pair with its target days.
    expect(service.getCell("AE9").value).toBe("\u2713");
    expect(service.getCell("AG9").value).toBe("\u2713");
    expect(service.getCell("AI9").value).toBe(3);
    expect(service.getCell("AJ9").value).toBeInstanceOf(Date);
    expect(service.getCell("AJ10").value).toBeNull();
    for (const sheet of [dashboard, service]) {
      sheet.eachRow((row) => row.eachCell((cell) => expect(cell.text).not.toContain("LOCAL-001")));
    }
    expect(["A9", "A10", "A11"].map((address) => service.getCell(address).value)).toEqual([1, 2, null]);
    // D8/D9: confidence ruler 0-10 from the Baseline; self-reported exercise with no entries.
    expect(service.getCell("M9").value).toBe(6);
    expect(service.getCell("N9").value).toBeNull();
    expect(service.getCell("Q9").value).toBeNull();

    const serialized = JSON.stringify({ dashboard: dashboard.getSheetValues(), service: service.getSheetValues() });
    expect(serialized).not.toContain("ไม่มีแหล่งข้อมูลในระบบ");
    expect(serialized).not.toContain("รายละเอียดเป้าหมายและความคืบหน้าที่บันทึก");
    expect(serialized).not.toContain("generatedAt");
  });

  it("keeps only the template-native Service Process guidance when there are few Programs", async () => {
    const bytes = await generateHospitalReportWorkbook(dataset(), new Date("2026-10-11T05:00:00.000Z"));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

    // The grid is trimmed to the two data rows (9–10) of this fixture.
    for (const name of ["Dashboard ภาพรวม", "รายงานการจัดบริการ"] as const) {
      const sheet = workbook.getWorksheet(name)!;
      expect((sheet.getRow(11).values as unknown[]).filter((value) => value !== null && value !== undefined && value !== "")).toEqual([]);
      for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
        expect(sheet.getCell(rowNumber, 1).value).not.toBe("หมายเหตุ");
      }
    }
    const service = workbook.getWorksheet("รายงานการจัดบริการ")!;
    // Report template v2 has AJ31 and AJ37 only; they follow the data after one empty row.
    expect(service.getCell("AJ12").value).toBe("หมายเหตุ");
    expect(service.getCell("AJ18").value).toContain("ภาพรวมความครบถ้วนการจัดบริการ");
    expect(JSON.stringify(service.getSheetValues())).not.toContain("รายละเอียดเป้าหมายและความคืบหน้าที่บันทึก");
  });

  it("adds rows inside the customer columns and shifts native guidance below overflow data", async () => {
    const many = dataset();
    many.programs = Array.from({ length: 25 }, (_, index) =>
      program({ id: `55555555-5555-4555-8555-${String(index + 1).padStart(12, "0")}`, status: PatientProgramStatus.ACTIVE }));
    const bytes = await generateHospitalReportWorkbook(many, new Date("2026-10-11T05:00:00.000Z"));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    const dashboard = workbook.getWorksheet("Dashboard ภาพรวม")!;
    const service = workbook.getWorksheet("รายงานการจัดบริการ")!;
    expect(dashboard.getCell(33, 2).value).toBe("สมชาย");
    expect(service.getCell(33, 2).value).toBe("สมชาย");
    expect(dashboard.columnCount).toBe(43);
    expect(service.columnCount).toBe(78);
    expect(service.getCell("AJ35").value).toBe("หมายเหตุ");
    expect(service.getCell("AJ41").value).toContain("ภาพรวมความครบถ้วนการจัดบริการ");
  });

  it("keeps the canonical empty workbook structure when there are no Programs", async () => {
    const empty = dataset();
    empty.programs = [];
    empty.counts.programs = { grain: "PATIENT_PROGRAM", total: 0, active: 0, completed: 0, careEnded: 0 };
    const bytes = await generateHospitalReportWorkbook(empty, new Date("2026-10-11T05:00:00.000Z"));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);

    expect(workbook.worksheets.map(({ name }) => name)).toEqual(["Dashboard ภาพรวม", "รายงานการจัดบริการ", "คำอธิบาย"]);
    expect(workbook.getWorksheet("Dashboard ภาพรวม")?.columnCount).toBe(43);
    expect(workbook.getWorksheet("รายงานการจัดบริการ")?.columnCount).toBe(78);
    expect(workbook.getWorksheet("Dashboard ภาพรวม")?.getCell("A9").value ?? null).toBeNull();
    expect(workbook.getWorksheet("รายงานการจัดบริการ")?.getCell("A9").value ?? null).toBeNull();
  });
});

// Every explanatory text the workbook used to write for a missing, not-recorded or unavailable value.
const REMOVED_PLACEHOLDERS = [
  "ยังไม่บันทึก",
  "ไม่ได้บันทึก",
  "ไม่มีบันทึก",
  "ไม่มี Baseline ที่เชื่อมกับ Program",
  "ไม่มี Final Assessment",
  "ไม่มีแบบประเมินที่บันทึกในครั้งที่ 1",
  "ไม่มีข้อมูลจำนวนวันที่ทำได้ที่คำนวณได้",
  "ไม่มีข้อมูล",
  "ครั้งนี้ไม่ได้ติดตามผล",
  "ไม่มีแหล่งข้อมูลในระบบ",
  "ยังไม่พร้อมใช้งาน",
  "ไม่ระบุชื่อ",
  "ไม่ระบุนามสกุล",
  "ไม่ทราบปีวินิจฉัย",
  "มอบหมายปัจจุบัน",
  "ยังไม่เปิดครั้งบริการ",
  "ไม่มีครั้งเพิ่มเติม",
  "ไม่มีการติดตาม",
  "ไม่มี Follow-up ในช่องที่เหลือ",
  "ไม่มี Goal Plan ที่ผูกกับ Program นี้",
  "ยังดำเนิน Program",
  "ยังไม่มีนิยามและตัวหารที่ได้รับรอง",
] as const;

async function loadSheets(input: HospitalReportingDataset): Promise<{ dashboard: ExcelJS.Worksheet; service: ExcelJS.Worksheet }> {
  const bytes = await generateHospitalReportWorkbook(input, new Date("2026-10-11T05:00:00.000Z"));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  const dashboard = workbook.getWorksheet("Dashboard ภาพรวม");
  const service = workbook.getWorksheet("รายงานการจัดบริการ");
  if (!dashboard || !service) throw new Error("Expected report sheets to exist");
  return { dashboard, service };
}

function dataRowTexts(sheet: ExcelJS.Worksheet, rows: readonly number[]): string[] {
  return rows.flatMap((rowNumber) => {
    const texts: string[] = [];
    sheet.getRow(rowNumber).eachCell({ includeEmpty: false }, (cell) => texts.push(cell.text));
    return texts;
  });
}

function emptyValue(sheet: ExcelJS.Worksheet, address: string): unknown {
  return sheet.getCell(address).value ?? null;
}

describe("Hospital reporting workbook blanks", () => {
  function missingEverything(): HospitalReportProgramRow {
    const record = program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE, followups: 6 });
    return {
      ...record,
      patient: { displayName: "ไม่ทราบ", givenName: null, familyName: null, hospitalNumber: { state: "NOT_RECORDED" } },
      currentRelationshipOsmAssignment: { state: "MISSING" },
      baseline: { state: "MISSING" },
      finalAssessment: { state: "MISSING" },
      roundTools: { ...record.roundTools, confidence: { state: "MISSING" } },
      goalPlans: { totalCount: 0, hasMore: false, items: [] },
      rounds: [
        { roundNumber: 5, title: "ครั้งที่ 5", completed: true, vitals: null, doneItems: 0, plannedItems: 0, skippedItems: 0, notDoneAtCloseItems: 0, patientRecordedItems: 0, achieveScore: null, followup: null },
        { roundNumber: 7, title: "ครั้งที่ 7", completed: false, vitals: null, doneItems: 0, plannedItems: 1, skippedItems: 0, notDoneAtCloseItems: 0, patientRecordedItems: 0, achieveScore: null, followup: null },
      ],
    };
  }

  it("leaves every missing, not-recorded and unavailable value empty and writes no placeholder text", async () => {
    const { dashboard, service } = await loadSheets({ ...dataset(), programs: [missingEverything()] });

    // Identity: name, family name, HN, illness duration, current อสม. assignment.
    for (const sheet of [dashboard, service]) {
      for (const column of ["B", "C", "D", "E", "F"]) expect(emptyValue(sheet, `${column}9`), `${sheet.name}!${column}9`).toBeNull();
    }
    // Dashboard: Baseline H–P, rounds 1–2 vitals and score, round 5 ended without Follow-up, end date, Final Assessment AJ–AQ.
    for (const column of ["H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "AC", "AD", "AE", "AI", "AJ", "AK", "AL", "AM", "AN", "AO", "AP", "AQ"]) {
      expect(emptyValue(dashboard, `${column}9`), `Dashboard!${column}9`).toBeNull();
    }
    // Service: end date, Baseline, PAM/PROMs, ruler, exercise, Final Assessment, >70% count, booklet choices and
    // round-2 review without a record (G-D8), Goal Plan, Follow-up gaps, and round 5 ended without its Follow-up
    // (BI–BQ). Follow-up 1 exists and did not review its plan, so AL is ไม่ทำ (V2-D4). No micro-habit is ไม่ทำ (AA).
    expect(emptyValue(service, "Z9")).toBeNull();
    expect(emptyValue(service, "AA9")).toBe("\u2713");
    for (const column of ["H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "W", "X", "Y", "AB", "AC", "AD", "AE", "AF", "AG", "AH", "AI", "AK", "AM", "AN", "AQ", "AR", "AS", "AT", "AX", "AY", "AZ", "BA", "BB", "BC", "BD", "BE", "BI", "BJ", "BK", "BL", "BM", "BN", "BO", "BP", "BQ"]) {
      expect(emptyValue(service, `${column}9`), `Service!${column}9`).toBeNull();
    }
    // The open round 7 and the Follow-ups of rounds 7–8 add no column (E3-D1).
    expect([dashboard.columnCount, service.columnCount]).toEqual([43, 78]);

    const texts = [...dataRowTexts(dashboard, [9]), ...dataRowTexts(service, [9])];
    for (const placeholder of REMOVED_PLACEHOLDERS) {
      expect(texts.filter((text) => text.includes(placeholder)), placeholder).toEqual([]);
    }
  });

  it("ends both sheets at the template width when a Program has no round or Follow-up", async () => {
    const { dashboard, service } = await loadSheets({ ...dataset(), programs: [program({ id: completedProgramId, status: PatientProgramStatus.COMPLETED })] });
    expect([dashboard.columnCount, service.columnCount]).toEqual([43, 78]);
  });

  it("keeps recorded zeros as 0", async () => {
    const record = program({ id: completedProgramId, status: PatientProgramStatus.COMPLETED, followups: 1 });
    const [followup] = record.followups.items;
    if (!followup) throw new Error("Expected a Follow-up");
    record.followups = {
      ...record.followups,
      items: [{ ...followup, achievement: { achievedDays: 0, targetDays: 3, ratePercent: 0, aboveThreshold: false }, achievedDaysByCategory: { food: null, exercise: 0 }, measurements: { ...followup.measurements, bloodSugar: { state: "RECORDED", value: 0 } } }],
    };
    record.illnessDuration = { state: "RECORDED", value: 0 };
    record.weeklyExercise = { before: { state: "RECORDED", value: 0 }, after: { state: "NOT_RECORDED" } };
    const { dashboard, service } = await loadSheets({ ...dataset(), programs: [record] });

    expect(dashboard.getCell("E9").value).toBe(0);
    expect(dashboard.getCell("K9").value).toBe(0);
    expect(dashboard.getCell("M9").value).toBe(0);
    expect(dashboard.getCell("W9").value).toBe(0);
    expect(dashboard.getCell("Y9").value).toBe(0);
    expect(service.getCell("N9").value).toBe(0);
    expect(service.getCell("R9").value).toBe(0);
    // V2-D3: 0 exercise days and a 0% rate; no food activity leaves food empty.
    expect(service.getCell("AQ9").value ?? null).toBeNull();
    expect(service.getCell("AR9").value).toBe(0);
    expect(service.getCell("AS9").value).toBe(0);
    expect(service.getCell("AT9").value).toBe("ปรับปรุง");
  });
});

describe("Hospital reporting workbook check marks and explanation sheet", () => {
  const CHECK = "\u2713";

  async function loadWorkbook(input: HospitalReportingDataset): Promise<ExcelJS.Workbook> {
    const bytes = await generateHospitalReportWorkbook(input, new Date("2026-10-11T05:00:00.000Z"));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
    return workbook;
  }

  function pairs(record: HospitalReportProgramRow): HospitalReportProgramRow {
    const [first] = record.followups.items;
    if (!first) throw new Error("Expected Follow-ups");
    const followups = [
      { ...first, roundNumber: 1, planAdjusted: true, hasObstacle: false },
      { ...first, roundNumber: 2, planAdjusted: false, hasObstacle: true },
      { ...first, roundNumber: 3, planAdjusted: null, hasObstacle: null },
      { ...first, roundNumber: 5, planAdjusted: true, hasObstacle: null },
    ];
    return { ...record, followups: { totalCount: followups.length, hasMore: false, items: followups } };
  }

  it("marks the applicable pair column with a centered ✓ and leaves unknown answers empty", async () => {
    const workbook = await loadWorkbook({ ...dataset(), programs: [pairs(program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE, followups: 1 }))] });
    const service = workbook.getWorksheet("รายงานการจัดบริการ");
    if (!service) throw new Error("Expected the service sheet");
    const pair = (left: string): [unknown, unknown] => {
      const right = service.getColumn(service.getColumn(left).number + 1).letter;
      return [service.getCell(`${left}9`).value ?? null, service.getCell(`${right}9`).value ?? null];
    };

    // Round tool presence (BR-02): routine recorded; floating chart and dream card (round-3 block) not recorded.
    expect(pair("S")).toEqual([null, CHECK]);
    expect(pair("U")).toEqual([CHECK, null]);
    expect(pair("AO")).toEqual([null, CHECK]);
    // Goal Plan (BR-03, V2-D6): no food item -> ไม่มี; exercise item -> มี.
    expect(pair("AD")).toEqual([null, CHECK]);
    expect(pair("AG")).toEqual([CHECK, null]);
    // Follow-ups 1-3 (rounds 3-5): ปรับแผน true, false, null; อุปสรรค false, true, null. Round 3 has no ปรับแผน.
    expect(pair("AK")).toEqual([null, CHECK]);
    expect(pair("AM")).toEqual([null, CHECK]);
    expect(pair("AV")).toEqual([null, CHECK]);
    expect(pair("BB")).toEqual([null, CHECK]);
    expect(pair("BD")).toEqual([CHECK, null]);
    expect(pair("BN")).toEqual([null, null]);
    expect(pair("BP")).toEqual([null, null]);

    for (const column of ["S", "T", "U", "V", "AM", "AN", "BN", "BO"]) {
      expect(service.getCell(`${column}9`).alignment, column).toMatchObject({ horizontal: "center", vertical: "middle" });
    }
    // Other cells keep their style: the data cells next to the pairs and the unused template grid rows.
    expect(service.getCell("AJ9").alignment).toEqual(service.getCell("AJ12").alignment);
    expect(service.getCell("AT9").alignment).toEqual(service.getCell("AT12").alignment);
    expect(service.getCell("S12").alignment?.horizontal).toBeUndefined();
    expect(service.getCell("AM12").alignment?.horizontal).toBeUndefined();

    // Follow-up 5 (round 7) has no pair column: its ปรับแผน answer is nowhere beside the template columns (E3-D1).
    expect(service.columnCount).toBe(78);
  });

  it("appends the explanation sheet last with no never-filled list and the DM / Pre-DM line (C-D4)", async () => {
    const workbook = await loadWorkbook(dataset());
    const names = workbook.worksheets.map(({ name }) => name);
    expect(names.at(-1)).toBe("คำอธิบาย");
    const sheet = workbook.getWorksheet("คำอธิบาย");
    if (!sheet) throw new Error("Expected the explanation sheet");

    const rows = Array.from({ length: sheet.rowCount }, (_, index) => (sheet.getRow(index + 1).values as unknown[]).slice(1));
    expect(rows[2]?.[0]).toBe("ช่องว่าง");
    expect(rows[3]?.[0]).toBe(CHECK);
    expect(rows[4]).toEqual([
      "DM / Pre-DM",
      "",
      "จำนวนเบาหวาน (DM) และกลุ่มเสี่ยง (Pre-DM) นับจากกลุ่มผู้ป่วยปัจจุบันที่บันทึกในระบบ ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่ถูกนับ",
    ]);
    // E3-D5: where rounds 7+ are read, named by the labels on the screens.
    expect(rows[5]).toEqual([
      "ครั้งที่ 7 ขึ้นไป",
      "",
      "ไฟล์รายงานแสดงการจัดบริการครั้งที่ 1–6 ตามแบบรายงาน ครั้งที่ 7 ขึ้นไปดูได้ในระบบ DEMI (เมนูรายงานโรงพยาบาล → เปิดแถวของผู้ป่วย → ผลการจัดบริการรายครั้ง หรือหน้ารายงานโปรแกรมของผู้ป่วย)",
    ]);
    expect(rows).toHaveLength(6);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("แผ่นงาน");
    expect(text).not.toContain("ว่างเสมอ");
  });
});

describe("Hospital reporting workbook rounds 1–6 only (E3-D2, E3-D3)", () => {
  type Followup = HospitalReportProgramRow["followups"]["items"][number];

  /** Follow-ups numbered by program round (round 3 = Follow-up 1); every value names its round. */
  function followupOfRound(round: number, ratePercent: number | null): Followup {
    const [template] = program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE, followups: 1 }).followups.items;
    if (!template) throw new Error("Expected a Follow-up");
    return {
      ...template,
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(round).padStart(12, "0")}`,
      roundNumber: round - 2,
      achievement: ratePercent === null ? null : { achievedDays: ratePercent, targetDays: 100, ratePercent, aboveThreshold: ratePercent > 70 },
      measurements: { ...template.measurements, bloodSugar: { state: "RECORDED", value: 9000 + round }, weight: { state: "RECORDED", value: 8000 + round } },
    };
  }

  function withFollowups(followups: Followup[]): HospitalReportProgramRow {
    return {
      ...program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE }),
      followups: { totalCount: followups.length, hasMore: false, items: followups },
    };
  }

  it("writes one row for a Program with twelve rounds and nothing from rounds 7–12", async () => {
    const record = withFollowups(Array.from({ length: 10 }, (_, index) => followupOfRound(index + 3, index < 4 ? 50 : 99)));
    record.rounds = Array.from({ length: 6 }, (_, index) => ({
      roundNumber: index + 7, title: `ครั้งที่ ${index + 7}`, completed: true, plannedItems: 3, doneItems: 3, skippedItems: 0, notDoneAtCloseItems: 0, patientRecordedItems: 0,
      achieveScore: 97, followup: { ratePercent: 99 }, vitals: { bloodSugar: 7000 + index, weight: 6000 + index },
    }));
    record.extraRoundsCompleted = 6;
    const { dashboard, service } = await loadSheets({ ...dataset(), programs: [record] });

    expect(["W9", "X9", "Y9", "Z9", "AA9", "AB9", "AC9", "AD9", "AE9", "AF9", "AG9", "AH9"].map((address) => dashboard.getCell(address).value))
      .toEqual([9003, 8003, 0.5, 9004, 8004, 0.5, 9005, 8005, 0.5, 9006, 8006, 0.5]);
    expect(["AS9", "AZ9", "BL9", "BU9"].map((address) => service.getCell(address).value)).toEqual([0.5, 0.5, 0.5, 0.5]);

    const extraRoundValues = new Set<unknown>([
      0.97, 0.99,
      ...Array.from({ length: 6 }, (_, index) => [9007 + index, 8007 + index, 7000 + index, 6000 + index]).flat(),
    ]);
    for (const sheet of [dashboard, service]) {
      const programRows: number[] = [];
      const leaked: string[] = [];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber >= 9 && row.getCell(2).value === "สมชาย") programRows.push(rowNumber);
        row.eachCell((cell) => { if (extraRoundValues.has(cell.value)) leaked.push(cell.address); });
      });
      expect(programRows, sheet.name).toEqual([9]);
      expect(leaked, sheet.name).toEqual([]);
    }
  });

  it.each([
    ["rounds 3, 5 and 8 above 70%", [[3, 80], [4, 50], [5, 90], [8, 95]], 2],
    ["only round 8 above 70%", [[3, 40], [4, 50], [8, 95]], 0],
    ["rounds 3–6 recorded without a score", [[3, null], [4, null], [8, 95]], null],
    ["a Follow-up of round 8 only", [[8, 95]], null],
  ] as const)("counts column R from rounds 3–6: %s", async (_, rates, expected) => {
    const { service } = await loadSheets({ ...dataset(), programs: [withFollowups(rates.map(([round, rate]) => followupOfRound(round, rate)))] });
    expect(emptyValue(service, "R9")).toBe(expected);
  });
});

describe("Hospital reporting workbook booklet columns (G-D7, G-D8)", () => {
  const CHECK = "\u2713";
  const recordedAt = "2026-07-02T03:00:00.000Z";
  type Choice = "A" | "B" | "C" | "UNDECIDED" | null;

  function withBooklet(input: { round1: Choice; round4: Choice; microHabit: boolean; planAdjusted: boolean | null }): HospitalReportProgramRow {
    const record = program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE, followups: 1 });
    const choice = (value: Choice) => (value === null ? { state: "MISSING" as const } : { state: "PRESENT" as const, value: { recordedAt, choice: value } });
    return {
      ...record,
      booklet: {
        healthChoice: { round1: choice(input.round1), round4: choice(input.round4) },
        microHabit: input.microHabit ? { state: "PRESENT", value: { recordedAt } } : { state: "MISSING" },
        planReview: input.planAdjusted === null ? { state: "MISSING" } : { state: "PRESENT", value: { recordedAt, planAdjusted: input.planAdjusted } },
      },
    };
  }

  async function serviceRow(record: HospitalReportProgramRow): Promise<(address: string) => unknown> {
    const { service } = await loadSheets({ ...dataset(), programs: [record] });
    return (address) => service.getCell(address).value ?? null;
  }

  it.each([
    ["A", [CHECK, null, null]],
    ["B", [null, CHECK, null]],
    ["C", [null, null, CHECK]],
    ["UNDECIDED", [null, null, null]],
    [null, [null, null, null]],
  ] as const)("marks ทางเลือกสุขภาพ %s in W–Y and BF–BH", async (choice, expected) => {
    const cell = await serviceRow(withBooklet({ round1: choice, round4: choice, microHabit: false, planAdjusted: null }));

    expect(["W9", "X9", "Y9"].map(cell)).toEqual(expected);
    expect(["BF9", "BG9", "BH9"].map(cell)).toEqual(expected);
  });

  it("reports the two rounds independently and centers the mark like the pair columns", async () => {
    const { service } = await loadSheets({ ...dataset(), programs: [withBooklet({ round1: "A", round4: "C", microHabit: true, planAdjusted: true })] });

    expect(["W9", "X9", "Y9", "BF9", "BG9", "BH9"].map((address) => service.getCell(address).value ?? null)).toEqual([CHECK, null, null, null, null, CHECK]);
    expect(service.getCell("W9").alignment).toMatchObject({ horizontal: "center", vertical: "middle" });
    expect(service.getCell("BH9").alignment).toMatchObject({ horizontal: "center", vertical: "middle" });
  });

  it.each([
    [true, [CHECK, null]],
    [false, [null, CHECK]],
  ] as const)("marks the round-1 micro-habit presence %s in Z–AA (BR-02)", async (present, expected) => {
    const cell = await serviceRow(withBooklet({ round1: null, round4: null, microHabit: present, planAdjusted: null }));

    expect(["Z9", "AA9"].map(cell)).toEqual(expected);
  });

  it.each([
    [true, [CHECK, null]],
    [false, [null, CHECK]],
    [null, [null, null]],
  ] as const)("marks the round-2 review planAdjusted %s in AB–AC", async (planAdjusted, expected) => {
    const cell = await serviceRow(withBooklet({ round1: null, round4: null, microHabit: false, planAdjusted }));

    expect(["AB9", "AC9"].map(cell)).toEqual(expected);
  });

  it("writes the booklet cells on the Program's only row, also with a Follow-up of round 7", async () => {
    const record = withBooklet({ round1: "B", round4: "A", microHabit: true, planAdjusted: false });
    const [first] = record.followups.items;
    if (!first) throw new Error("Expected a Follow-up");
    const followups = Array.from({ length: 5 }, (_, index) => ({ ...first, roundNumber: index + 1 }));
    const { service } = await loadSheets({ ...dataset(), programs: [{ ...record, followups: { totalCount: 5, hasMore: false, items: followups } }] });

    expect(["W", "X", "Y", "Z", "AA", "AB", "AC", "BF", "BG", "BH"].map((column) => service.getCell(`${column}9`).value ?? null))
      .toEqual([null, CHECK, null, CHECK, null, null, CHECK, CHECK, null, null]);
    expect(service.getCell("B10").value ?? null).toBeNull();
  });

  it("writes the Before ruler (M) from the earliest-round ruler the query selected", async () => {
    const record = program({ id: activeProgramId, status: PatientProgramStatus.ACTIVE });
    const cell = await serviceRow({ ...record, roundTools: { ...record.roundTools, confidence: { state: "PRESENT", value: { recordedAt, score: 3, roundNumber: 2 } } } });

    expect(cell("M9")).toBe(3);
  });
});
