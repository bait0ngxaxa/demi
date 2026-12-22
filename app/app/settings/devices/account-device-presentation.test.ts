import { expect, it } from "vitest";

import { accountDeviceDetail, accountDeviceName, formatObservedAt } from "./account-device-presentation";

type Device = Parameters<typeof accountDeviceName>[0];
const device = (overrides: Partial<Device>): Device => ({ deviceType: "DESKTOP", osName: "Windows", browserName: "Chrome", clientType: "WEB", ...overrides });

it.each<[Partial<Device>, string, string | null]>([
  [{}, "Windows · Chrome", "คอมพิวเตอร์"],
  [{ deviceType: "MOBILE", osName: "iOS", browserName: "Safari" }, "iOS · Safari", "โทรศัพท์มือถือ"],
  [{ deviceType: "TABLET", osName: "Android", browserName: "Samsung Internet" }, "Android · Samsung Internet", "แท็บเล็ต"],
  [{ deviceType: "MOBILE", osName: "Android", clientType: "LINE_IN_APP" }, "Android · LINE", "โทรศัพท์มือถือ · เปิดในแอป LINE"],
  [{ deviceType: "UNKNOWN", osName: "Unknown", browserName: "Unknown", clientType: "LINE_IN_APP" }, "LINE", "เปิดในแอป LINE"],
  [{ browserName: "Unknown", clientType: "UNKNOWN" }, "Windows · ไม่ทราบเบราว์เซอร์", "คอมพิวเตอร์"],
  [{ deviceType: "UNKNOWN", osName: "Unknown" }, "ไม่ทราบระบบปฏิบัติการ · Chrome", null],
  [{ deviceType: "UNKNOWN", osName: "Unknown", browserName: "Unknown", clientType: "UNKNOWN" }, "ไม่ทราบประเภทอุปกรณ์", "ไม่ทราบระบบปฏิบัติการและเบราว์เซอร์"],
  [{ deviceType: "MOBILE", osName: "Unknown", browserName: "Unknown", clientType: "UNKNOWN" }, "โทรศัพท์มือถือ", "ไม่ทราบระบบปฏิบัติการและเบราว์เซอร์"],
])("names %o without raw values", (overrides, name, detail) => {
  expect(accountDeviceName(device(overrides))).toBe(name);
  expect(accountDeviceDetail(device(overrides))).toBe(detail);
});

it("shows Thai Buddhist Era dates in Bangkok time and survives a malformed value", () => {
  expect(formatObservedAt("2026-12-22T03:24:00.000Z")).toBe("22 ธ.ค. 2569 เวลา 10:24 น.");
  expect(formatObservedAt("2026-12-31T17:05:00.000Z")).toBe("1 ม.ค. 2570 เวลา 00:05 น.");
  expect(formatObservedAt("not a date")).toBeNull();
});
