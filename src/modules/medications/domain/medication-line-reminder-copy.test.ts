import { afterEach, describe, expect, it, vi } from "vitest";

import { buildLineNotificationCard } from "@/modules/line/services/line-notification-card";

import { MEDICATION_LINE_REMINDER_TEXT, medicationLineReminderCopy, orderMedicationReminderNames } from "./medication-line-reminders";

function stubLiffEnvironment(): void {
  vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
  vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
  vi.stubEnv("IDENTITY_HASH_SECRET", "line-test-identity-hash-secret-at-least-32");
  vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-AbCdEfGh");
  vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-WorkSpace");
}

const namesOf = (count: number): string[] => Array.from({ length: count }, (_, index) => `ยาทดสอบ ${index + 1}`);

describe("ADR-0033 and ADR-0038 medication reminder copy", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps today's text byte for byte", () => {
    expect(medicationLineReminderCopy({ localTime: "08:00", medicationNames: ["ยาความดัน"] }).text)
      .toBe("ถึงเวลาตามการแจ้งเตือนยาที่คุณตั้งไว้แล้ว กรุณาเปิด DEMI เพื่อตรวจสอบ");
    expect(medicationLineReminderCopy({ localTime: "08:00", medicationNames: namesOf(7) }).text).toBe(MEDICATION_LINE_REMINDER_TEXT);
  });

  it("names the medication in the body only and shows only the time on the lock screen", () => {
    const { card } = medicationLineReminderCopy({ localTime: "20:30", medicationNames: ["Amlodipine 5 mg"] });
    expect(card).toMatchObject({ title: "ยาถึงเวลาแล้ว", tone: "info", destination: "OPEN_PATIENT_MEDICATIONS", altText: "ยาถึงเวลาแล้ว: 20:30 น." });
    expect(card.fields).toEqual([{ label: "เวลา", value: "20:30 น." }, { label: "ยา", value: "Amlodipine 5 mg" }]);
    expect(card.altText).not.toContain("Amlodipine");
  });

  it("bounds a long name and omits a blank one", () => {
    expect([...(medicationLineReminderCopy({ localTime: "07:05", medicationNames: ["ก".repeat(200)] }).card.fields[1]?.value ?? "")]).toHaveLength(120);
    expect(medicationLineReminderCopy({ localTime: "07:05", medicationNames: ["  "] }).card.fields).toHaveLength(1);
  });

  it("names up to five medications and counts the rest after four, within the card's six fields", () => {
    const values = (count: number) => medicationLineReminderCopy({ localTime: "07:00", medicationNames: namesOf(count) }).card.fields;
    expect(values(1)).toEqual([{ label: "เวลา", value: "07:00 น." }, { label: "ยา", value: "ยาทดสอบ 1" }]);
    expect(values(5)).toEqual([{ label: "เวลา", value: "07:00 น." }, ...namesOf(5).map((value) => ({ label: "ยา", value }))]);
    expect(values(6)).toEqual([{ label: "เวลา", value: "07:00 น." }, ...namesOf(4).map((value) => ({ label: "ยา", value })), { label: "ยาอื่น", value: "และอีก 2 รายการ" }]);
    expect(values(7)).toEqual([{ label: "เวลา", value: "07:00 น." }, ...namesOf(4).map((value) => ({ label: "ยา", value })), { label: "ยาอื่น", value: "และอีก 3 รายการ" }]);
  });

  it.each([1, 5, 6, 7])("builds a card for %i medications of the longest name without naming one in the altText", (count) => {
    stubLiffEnvironment();
    const medicationNames = Array.from({ length: count }, (_, index) => `${index}${"ก".repeat(199)}`);
    const { card } = medicationLineReminderCopy({ localTime: "07:00", medicationNames });
    expect(card.fields.length).toBeLessThanOrEqual(6);
    expect(card.fields.every(({ value }) => [...value].length <= 120)).toBe(true);
    expect(buildLineNotificationCard(card).altText).toBe("ยาถึงเวลาแล้ว: 07:00 น.");
  });

  it("orders names in Thai and breaks a tie by schedule", () => {
    const items = [
      { scheduleId: "c", medicationName: "ยาหอม" },
      { scheduleId: "b", medicationName: "เกลือแร่" },
      { scheduleId: "a", medicationName: "ขมิ้นชัน" },
    ];
    // Thai collation sorts เกลือแร่ under ก although it starts with a leading vowel.
    expect(orderMedicationReminderNames(items)).toEqual(["เกลือแร่", "ขมิ้นชัน", "ยาหอม"]);
    expect(orderMedicationReminderNames([...items].reverse())).toEqual(orderMedicationReminderNames(items));
    // Canonically equivalent spellings compare equal, so only the schedule decides.
    const composed = { scheduleId: "2", medicationName: "caf\u00e9" };
    const decomposed = { scheduleId: "1", medicationName: "cafe\u0301" };
    expect(composed.medicationName.localeCompare(decomposed.medicationName, "th")).toBe(0);
    expect(orderMedicationReminderNames([composed, decomposed])).toEqual(["cafe\u0301", "caf\u00e9"]);
    expect(orderMedicationReminderNames([decomposed, composed])).toEqual(["cafe\u0301", "caf\u00e9"]);
  });

  it("rejects a reminder without a medication", () => {
    expect(() => medicationLineReminderCopy({ localTime: "07:00", medicationNames: [] })).toThrow(RangeError);
  });

  it.each(["7:05", "24:00", "08:60", "08:00:00"])("rejects the malformed time %s", (localTime) => {
    expect(() => medicationLineReminderCopy({ localTime, medicationNames: ["ยาความดัน"] })).toThrow(RangeError);
  });

  it("opens the Patient's medications through the Workspace LIFF", () => {
    stubLiffEnvironment();
    const copy = medicationLineReminderCopy({ localTime: "08:00", medicationNames: ["ยาความดัน"] });
    const first = buildLineNotificationCard(copy.card);
    expect(first.contents.footer?.contents[0]).toMatchObject({
      action: { type: "uri", uri: "https://liff.line.me/1234567890-WorkSpace/app/personal/medications" },
    });
    // Deterministic: the same occurrence renders the same payload on every attempt.
    expect(JSON.stringify(buildLineNotificationCard(medicationLineReminderCopy({ localTime: "08:00", medicationNames: ["ยาความดัน"] }).card)))
      .toBe(JSON.stringify(first));
  });
});
