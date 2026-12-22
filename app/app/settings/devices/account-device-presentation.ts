import { appointmentCardDateTime } from "@/modules/appointments/domain/appointment-card-fields";
import type { AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

type DeviceIdentity = Pick<AccountSessionSummary, "deviceType" | "browserName" | "osName" | "clientType">;

const DEVICE_TYPE_LABELS: Readonly<Record<AccountSessionSummary["deviceType"], string>> = {
  DESKTOP: "คอมพิวเตอร์",
  MOBILE: "โทรศัพท์มือถือ",
  TABLET: "แท็บเล็ต",
  UNKNOWN: "ไม่ทราบประเภทอุปกรณ์",
};

/** The registry stores "Unknown" for anything the User-Agent does not state (account-device.ts). */
function known(value: string): string | null {
  const name = value.trim();
  return name === "" || name.toUpperCase() === "UNKNOWN" ? null : name;
}

/** "Windows · Chrome", "iOS · LINE"; one short Thai fallback instead of a row of unknown values. */
function plainDeviceName(device: DeviceIdentity): string {
  const os = known(device.osName);
  if (device.clientType === "LINE_IN_APP") return os ? `${os} · LINE` : "LINE";
  const browser = known(device.browserName);
  if (!os && !browser) return DEVICE_TYPE_LABELS[device.deviceType];
  return `${os ?? "ไม่ทราบระบบปฏิบัติการ"} · ${browser ?? "ไม่ทราบเบราว์เซอร์"}`;
}

/** The name, with "(รายการที่ N)" only for an entry that looks exactly like another one in the list. */
export function accountDeviceName(device: DeviceIdentity, ordinal?: number): string {
  const name = plainDeviceName(device);
  return ordinal === undefined ? name : `${name} (รายการที่ ${ordinal})`;
}

/** Second line under the name; null when it would only repeat it. */
export function accountDeviceDetail(device: DeviceIdentity): string | null {
  const type = device.deviceType === "UNKNOWN" ? null : DEVICE_TYPE_LABELS[device.deviceType];
  if (device.clientType === "LINE_IN_APP") return type ? `${type} · เปิดในแอป LINE` : "เปิดในแอป LINE";
  if (!known(device.osName) && !known(device.browserName)) return "ไม่ทราบระบบปฏิบัติการและเบราว์เซอร์";
  return type;
}

/** "22 ธ.ค. 2569 เวลา 10:24 น." in Asia/Bangkok, or null when the value is not a date. */
export function formatObservedAt(iso: string): string | null {
  const instant = new Date(iso);
  return Number.isNaN(instant.getTime()) ? null : appointmentCardDateTime(instant);
}

/** Accessible name of a row's button: the visible label first, then everything the row shows about the device. */
export function signOutDeviceLabel(session: AccountSessionSummary, ordinal?: number): string {
  const first = formatObservedAt(session.firstObservedAt) ?? "ไม่ทราบเวลา";
  const last = formatObservedAt(session.lastObservedAt) ?? "ไม่ทราบเวลา";
  const name = [accountDeviceName(session, ordinal), accountDeviceDetail(session)].filter(Boolean).join(" ");
  return `ออกจากระบบ ${name} พบครั้งแรก ${first} พบการใช้งานล่าสุด ${last}`;
}

/**
 * 1, 2, … in list order for entries whose buttons would have the same accessible name, keyed by session id. Pass the
 * whole list, recent and stale together, so that no two buttons on the page share a name. An ordinal is a label for
 * this list only: it may change with the list and never identifies the session an operation acts on.
 */
export function sameLookingOrdinals(sessions: readonly AccountSessionSummary[]): ReadonlyMap<string, number> {
  const groups = new Map<string, string[]>();
  for (const session of sessions) {
    const look = signOutDeviceLabel(session);
    groups.set(look, [...(groups.get(look) ?? []), session.id]);
  }
  return new Map([...groups.values()].filter((ids) => ids.length > 1).flatMap((ids) => ids.map((id, index) => [id, index + 1] as const)));
}
