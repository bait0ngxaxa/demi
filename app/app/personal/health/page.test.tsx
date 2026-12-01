import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connection } from "next/server";
import { getPatientPersonalHomePageContext } from "@/modules/patient-self/transport/patient-self-page-context";
import { getOwnPatientHospitalProfile } from "@/modules/patient-hospital-profile/services/patient-hospital-profile-service";
import { getPatientHealthInformation } from "@/modules/patient-hospital-profile/services/patient-health-history-service";
import { getOwnCurrentAssignedOsm, getOwnLatestStaffMeasurements } from "@/modules/patient-self/services/patient-self-health-query-service";
import { getOwnLatestPatientGoalPlan, getOwnNextAppointmentForRelationship } from "@/modules/patient-self/services/patient-self-care-query-service";
import { listOwnActiveMedicationSummaries } from "@/modules/medications/services/personal-medication-query-service";
import { listOwnPatientSelfMeasurements } from "@/modules/patient-self-measurements/services/patient-self-measurement-service";
import { PATIENT_ACCESS_UNAVAILABLE } from "@/modules/patient-self/transport/patient-access-unavailable";
import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import Page from "./page";
import Loading from "./loading";
import ErrorPage from "../error";

vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("@/modules/patient-self/transport/patient-self-page-context", () => ({ getPatientPersonalHomePageContext: vi.fn() }));
vi.mock("@/modules/patient-hospital-profile/services/patient-hospital-profile-service", () => ({ getOwnPatientHospitalProfile: vi.fn() }));
vi.mock("@/modules/patient-hospital-profile/services/patient-health-history-service", () => ({ getPatientHealthInformation: vi.fn() }));
vi.mock("@/modules/patient-self/services/patient-self-health-query-service", () => ({ getOwnCurrentAssignedOsm: vi.fn(), getOwnLatestStaffMeasurements: vi.fn() }));
vi.mock("@/modules/patient-self/services/patient-self-care-query-service", () => ({ getOwnLatestPatientGoalPlan: vi.fn(), getOwnNextAppointmentForRelationship: vi.fn() }));
vi.mock("@/modules/medications/services/personal-medication-query-service", () => ({ listOwnActiveMedicationSummaries: vi.fn() }));
vi.mock("@/modules/patient-self-measurements/services/patient-self-measurement-service", () => ({ listOwnPatientSelfMeasurements: vi.fn() }));

const id = "44444444-4444-4444-8444-444444444444";
const second = "55555555-5555-4555-8555-555555555555";
const ended = "66666666-6666-4666-8666-666666666666";
const actor = { userId: "user", personId: "person", roles: ["PATIENT" as const], hospitalMemberships: [], osmHospitalRelationships: [] };
const hospital = (relationshipId: string, hospitalName: string, careEndedAt: Date | null = null) => ({
  relationshipId, hospitalName, hospitalId: relationshipId, hospitalCode: "H", hospitalNumber: null, careEndedAt,
  hospitalStatus: "ACTIVE" as const, hospitalContact: { status: "AVAILABLE" as const,
    contact: { hospital: { hospitalCode: "H", name: hospitalName }, addressText: null, phoneNumber: "021234567", location: null } },
});
const date = new Date("2026-10-20T00:00:00Z");

describe("PH-1 patient health page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getPatientPersonalHomePageContext).mockResolvedValue({ actor, person: { givenName: "สมชาย", familyName: "ใจดี" },
      hospitalRelationships: [hospital(id, "โรงพยาบาล ก"), hospital(second, "โรงพยาบาล ข"), hospital(ended, "โรงพยาบาลเดิม", date)] });
    vi.mocked(getOwnPatientHospitalProfile).mockResolvedValue({ relationshipId: id, hospitalName: "โรงพยาบาล ก", person: { givenName: "สมชาย", familyName: "ใจดี" },
      profile: { gender: null, phoneNumber: null, addressText: null, emergencyContactName: null, emergencyContactPhone: null, occupation: null, educationLevel: null }, emergencyContactRelationship: null, source: "HOSPITAL_LOCAL", version: 1 });
    vi.mocked(getPatientHealthInformation).mockResolvedValue({ history: null, dateOfBirth: null });
    vi.mocked(getOwnLatestStaffMeasurements).mockResolvedValue({ weight: null, heightCm: null, waistCircumference: null, bmi: null });
    vi.mocked(listOwnPatientSelfMeasurements).mockResolvedValue({ items: [], nextCursor: null });
    vi.mocked(listOwnActiveMedicationSummaries).mockResolvedValue({ items: [], hasMore: false });
    vi.mocked(getOwnNextAppointmentForRelationship).mockResolvedValue(null);
    vi.mocked(getOwnCurrentAssignedOsm).mockResolvedValue(null);
    vi.mocked(getOwnLatestPatientGoalPlan).mockResolvedValue(null);
  });
  it("renders all 13 items in Canva order with explicit empty states and the measurement route intact", async () => {
    const html = renderToStaticMarkup(await Page());
    expect([...html.matchAll(/data-health-item="(\d+)"/g)].map((match) => Number(match[1]))).toEqual(Array.from({ length: 13 }, (_, index) => index + 1));
    for (const label of ["ชื่อ-สกุล", "อายุ", "น้ำหนัก", "ส่วนสูง", "BMI", "รอบเอว", "โรคประจำตัว", "ประวัติครอบครัว (พ่อแม่และญาติสายตรง)", "ผู้ติดต่อกรณีฉุกเฉิน", "รายการยาที่กำลังติดตาม", "ยังไม่มีรายการยาที่คุณบันทึกไว้และกำลังติดตาม", "การนัดหมาย", "อสม.ผู้ดูแล + เบอร์ติดต่อ", "แผนสุขภาพ",
      "โรงพยาบาลยังไม่ได้บันทึก", "ยังไม่มีนัดหมายถัดไป", "ยังไม่มี อสม.ผู้ดูแล", "คุณยังไม่ได้บันทึกค่าที่วัดเอง", 'href="/app/personal/measurements"']) expect(html).toContain(label);
    expect(connection).toHaveBeenCalledOnce();
  });
  it.each([undefined, "not-a-uuid", "99999999-9999-4999-8999-999999999999", ended, [id, second]])("defaults an invalid/unavailable locator %j to Personal Home's first active relationship", async (relationshipId) => {
    await Page({ searchParams: Promise.resolve({ relationshipId }) });
    expect(getOwnLatestStaffMeasurements).toHaveBeenCalledWith(actor, id);
    expect(getOwnCurrentAssignedOsm).toHaveBeenCalledWith(actor, id);
  });
  it("switches all relationship data to a validated own hospital and renders its selected option", async () => {
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ relationshipId: second }) }));
    for (const read of [getOwnPatientHospitalProfile, getPatientHealthInformation, getOwnLatestStaffMeasurements, getOwnNextAppointmentForRelationship, getOwnCurrentAssignedOsm, getOwnLatestPatientGoalPlan]) expect(read).toHaveBeenCalledWith(actor, second);
    expect(html).toContain(`value="${second}" selected=""`);
    expect(html).toContain('action="/app/personal/health"');
    expect(html).toContain('name="relationshipId"');
    expect(html).not.toContain("โรงพยาบาลเดิม");
  });
  it("keeps self-reported values separate, shows BMI as a value, and links contacts, medication, appointment and plan", async () => {
    vi.mocked(getOwnLatestStaffMeasurements).mockResolvedValue({ weight: { value: 70, date, source: "ติดตามผล" }, heightCm: { value: 160, date, source: "ข้อมูลตั้งต้น" }, waistCircumference: null,
      bmi: { value: 27.3, date, source: "ติดตามผล", heightDate: date, heightSource: "ข้อมูลตั้งต้น" } });
    vi.mocked(listOwnPatientSelfMeasurements).mockResolvedValue({ items: [{ measurementId: "self", measuredAt: date, createdAt: date,
      weight: 55, bloodSugar: 110, systolicBloodPressure: 120, diastolicBloodPressure: 80, note: null, canDelete: false }], nextCursor: null });
    vi.mocked(getOwnCurrentAssignedOsm).mockResolvedValue({ displayName: "สมศรี อสม.", contactPhone: "0812345678" });
    vi.mocked(listOwnActiveMedicationSummaries).mockResolvedValue({ items: [{ id: "med", medicationName: "ยาทดสอบ", instructionText: "ครั้งละ 1 เม็ด หลังอาหาร",
      status: "ACTIVE", stoppedAt: null, createdAt: date.toISOString(), updatedAt: date.toISOString(), schedules: [{ localTime: "08:00" }] }], hasMore: false });
    vi.mocked(getOwnNextAppointmentForRelationship).mockResolvedValue({ appointmentId: "appt", scheduledAt: date, needsAcknowledgement: false });
    vi.mocked(getOwnLatestPatientGoalPlan).mockResolvedValue({ relationship: { relationshipId: id, hospitalName: "โรงพยาบาล ก", hospitalCode: "H", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null },
      goalPlanId: "plan", roundNumber: 1, createdAt: date, primaryGoalLabel: "เคลื่อนไหว", program: null, primaryGoalNote: null, weeklyNote: null,
      items: [{ activityLabel: "เดิน", targetDays: 3, targetValue: null, targetUnit: null }] });
    const html = renderToStaticMarkup(await Page());
    for (const value of ["70 กก.", "27.3", "ข้อมูลตั้งต้น", "ค่าที่วัดเอง", "ผู้ป่วยบันทึกเอง", "55 ", "ระดับน้ำตาลในเลือด", "110", "mg/dL", "ความดันโลหิต (ตัวบน / ตัวล่าง)", "120 / 80", "mmHg", "สมศรี อสม.", 'href="tel:0812345678"', "รายการยาที่กำลังติดตาม", "ข้อความประกอบที่คุณบันทึก", "ครั้งละ 1 เม็ด หลังอาหาร", 'dateTime="08:00"', `/app/personal/appointments/${id}/appt`, `/app/personal/care/${id}/goal-plans/plan`, "เดิน"]) expect(html).toContain(value);
    expect(html.indexOf("70 กก.")).toBeLessThan(html.indexOf(">ค่าที่วัดเอง</p>"));
    expect(html.indexOf("55 ")).toBeGreaterThan(html.indexOf(">ค่าที่วัดเอง</p>"));
    expect(html).toContain('href="/app/personal/medications"');
    expect(html).toContain("ไปที่ยา");
    expect(html).not.toContain("น้ำหนักเกิน");
  });
  it("renders multiple personal medication entries with exact wrapping times and existing hasMore navigation", async () => {
    const longName = "ยาสำหรับติดตามความดันโลหิต".repeat(6);
    const longText = "ข้อความประกอบที่ฉันบันทึกไว้เอง ".repeat(12);
    vi.mocked(listOwnActiveMedicationSummaries).mockResolvedValue({ items: [
      { id: "med-empty", medicationName: longName, instructionText: null, status: "ACTIVE", stoppedAt: null,
        createdAt: date.toISOString(), updatedAt: date.toISOString(), schedules: [] },
      { id: "med-times", medicationName: "ยาอีกชนิด", instructionText: longText, status: "ACTIVE", stoppedAt: null,
        createdAt: date.toISOString(), updatedAt: date.toISOString(), schedules: [{ localTime: "08:00" }, { localTime: "12:30" }, { localTime: "20:00" }] },
    ], hasMore: true });

    const html = renderToStaticMarkup(await Page());

    for (const value of [longName, longText, "ยังไม่ได้บันทึกข้อความประกอบ", "ยังไม่ได้บันทึกเวลา", "เวลาที่ต้องการติดตามใน DEMI",
      '<time dateTime="08:00">08:00</time>', '<time dateTime="12:30">12:30</time>', '<time dateTime="20:00">20:00</time>', "ดูยาทั้งหมด"]) {
      expect(html).toContain(value);
    }
    expect(html).toContain("flex-wrap");
    expect(html).toContain("break-words");
    expect(html).toContain('href="/app/personal/medications"');
    expect(html).toMatch(/<ul aria-label="รายการยาที่กำลังติดตาม"[^>]*><li/u);
    expect(html).not.toContain("08:00, 12:30");
    expect(html).not.toContain("ยาที่รับประทาน");
    expect(html).not.toContain("กำลังรับประทาน");
    expect(html).not.toContain("วิธีรับประทาน");
  });
  it("keeps medication read failures scoped to the existing health-page retry", async () => {
    vi.mocked(listOwnActiveMedicationSummaries).mockRejectedValue(new InfrastructureError());

    const html = renderToStaticMarkup(await Page());

    expect(html).toContain("โหลดข้อมูลส่วนนี้ไม่สำเร็จ");
    expect(html).toContain(`href="/app/personal/health?relationshipId=${id}"`);
    expect(html).not.toContain("ยังไม่มีรายการยาที่คุณบันทึกไว้และกำลังติดตาม");
  });
  it("shows hospital phone when assigned OSM has no phone", async () => {
    vi.mocked(getOwnCurrentAssignedOsm).mockResolvedValue({ displayName: "อสม. ทดสอบ", contactPhone: null });
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("ยังไม่มีเบอร์ อสม.");
    expect(html).toContain('href="tel:021234567"');
  });
  it("renders age, tri-state history, family history and emergency contact from the selected hospital", async () => {
    vi.mocked(getPatientHealthInformation).mockResolvedValue({ dateOfBirth: new Date("1980-01-01"),
      history: { id: "history", patientHospitalRelationshipId: id, diabetes: "YES", hypertension: "NO", otherConditions: "หอบหืด",
        familyHypertension: "UNKNOWN", familyDiabetes: "YES", familyHeartDisease: "NO", familyStroke: "YES", diagnosisYear: null,
        version: 1, createdAt: date, updatedAt: date } });
    const profile = await getOwnPatientHospitalProfile(actor, id);
    vi.mocked(getOwnPatientHospitalProfile).mockResolvedValue({ ...profile,
      profile: { ...profile.profile, emergencyContactName: "ญาติ ใจดี", emergencyContactPhone: "0891234567" } });
    const html = renderToStaticMarkup(await Page());
    for (const value of ["ปี", "เบาหวาน: มี", "ความดันโลหิตสูง: ไม่มี", "หอบหืด", "ความดันโลหิตสูง: ไม่ทราบ", "โรคหัวใจ: ไม่มี", "อัมพฤกษ์/อัมพาต: มี", "ญาติ ใจดี", 'href="tel:0891234567"']) expect(html).toContain(value);
  });
  it("does not read summary data for a non-patient or an account with no active hospital", async () => {
    vi.mocked(getPatientPersonalHomePageContext).mockResolvedValue(PATIENT_ACCESS_UNAVAILABLE);
    expect(renderToStaticMarkup(await Page())).toContain("บัญชีนี้ยังเปิดข้อมูลผู้ป่วยไม่ได้");
    expect(getOwnLatestStaffMeasurements).not.toHaveBeenCalled();
    vi.mocked(getPatientPersonalHomePageContext).mockResolvedValue(null);
    expect(renderToStaticMarkup(await Page())).toContain("ยังไม่มีโรงพยาบาลที่พร้อมแสดงข้อมูลสุขภาพ");
    expect(getOwnCurrentAssignedOsm).not.toHaveBeenCalled();
  });
  it("uses loading and sanitized retry states; one failed source leaves the remaining summary visible", async () => {
    expect(renderToStaticMarkup(<Loading />)).toContain("กำลังโหลดข้อมูลสุขภาพ");
    const html = renderToStaticMarkup(<ErrorPage error={new Error("private data")} retry={() => undefined} />);
    expect(html).toContain("ลองอีกครั้ง"); expect(html).not.toContain("private data");
    vi.mocked(getOwnLatestStaffMeasurements).mockRejectedValue(new InfrastructureError());
    vi.mocked(getOwnNextAppointmentForRelationship).mockResolvedValue({ appointmentId: "appt", scheduledAt: date, needsAcknowledgement: false });
    const partial = renderToStaticMarkup(await Page());
    expect(partial).toContain("โหลดข้อมูลส่วนนี้ไม่สำเร็จ");
    expect(partial).toContain("ข้อมูลไม่พร้อมแสดง");
    expect(partial).toContain("สมชาย ใจดี");
    expect(partial).toContain(`/app/personal/appointments/${id}/appt`);
  });
  it.each([new ForbiddenError(), new UnauthenticatedError()])("propagates authorization errors from a failed source", async (error) => {
    vi.mocked(getOwnLatestStaffMeasurements).mockRejectedValue(error);
    await expect(Page()).rejects.toBe(error);
  });
});
