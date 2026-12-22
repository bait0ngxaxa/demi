import { expect, it } from "vitest";

import { accountDeviceDetail, accountDeviceName, formatObservedAt, sameLookingOrdinals, signOutDeviceLabel } from "./account-device-presentation";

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

it("numbers only entries that look exactly alike, and names both times in the button", () => {
  const entry = (id: string, firstObservedAt: string, overrides: Partial<Device> = {}) => ({
    id, isCurrent: false, firstObservedAt, lastObservedAt: "2026-12-22T03:24:00.000Z", ...device(overrides),
  });
  const list = [
    entry("a", "2026-12-15T01:30:10.000Z"),
    entry("b", "2026-12-15T01:31:00.000Z"),
    entry("c", "2026-12-15T01:30:50.000Z"), // another second of the minute shown for "a"
    entry("d", "2026-12-15T01:30:10.000Z", { deviceType: "TABLET" }),
  ];
  const ordinals = sameLookingOrdinals(list);

  expect([...ordinals]).toEqual([["a", 1], ["c", 2]]);
  expect(signOutDeviceLabel(list[0], ordinals.get("a")))
    .toBe("ออกจากระบบ Windows · Chrome (รายการที่ 1) คอมพิวเตอร์ พบครั้งแรก 15 ธ.ค. 2569 เวลา 08:30 น. พบการใช้งานล่าสุด 22 ธ.ค. 2569 เวลา 10:24 น.");
  expect(signOutDeviceLabel(list[1], ordinals.get("b"))).not.toContain("รายการที่");
});

it("gives every button its own name, whatever fields two devices share", () => {
  const same = { firstObservedAt: "2026-12-15T01:30:10.000Z", lastObservedAt: "2026-12-22T03:24:00.000Z", isCurrent: false };
  const kinds: Partial<Device>[] = [
    { osName: "Android", deviceType: "MOBILE" }, { osName: "Android", deviceType: "TABLET" }, { osName: "Android", deviceType: "UNKNOWN" },
    { osName: "Android", deviceType: "MOBILE", clientType: "LINE_IN_APP" },
    // The browser of a LINE client is not shown, so this one reads like the entry above.
    { osName: "Android", deviceType: "MOBILE", clientType: "LINE_IN_APP", browserName: "Unknown" },
    { osName: "Android", deviceType: "MOBILE" },
  ];
  const list = kinds.map((kind, index) => ({ id: String(index), ...same, ...device(kind) }));
  const labels = (sessions: typeof list): string[] => {
    const ordinals = sameLookingOrdinals(sessions);
    return sessions.map((session) => signOutDeviceLabel(session, ordinals.get(session.id)));
  };

  expect(new Set(labels(list)).size).toBe(list.length);
  expect(labels(list)[0]).toContain("Android · Chrome (รายการที่ 1) โทรศัพท์มือถือ");
  expect(labels(list)[1]).toContain("Android · Chrome แท็บเล็ต");
  // Removing the twin removes the number.
  expect(labels(list.slice(0, 3)).join()).not.toContain("รายการที่");
});
