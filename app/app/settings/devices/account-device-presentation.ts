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
export function accountDeviceName(device: DeviceIdentity): string {
  const os = known(device.osName);
  if (device.clientType === "LINE_IN_APP") return os ? `${os} · LINE` : "LINE";
  const browser = known(device.browserName);
  if (!os && !browser) return DEVICE_TYPE_LABELS[device.deviceType];
  return `${os ?? "ไม่ทราบระบบปฏิบัติการ"} · ${browser ?? "ไม่ทราบเบราว์เซอร์"}`;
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
