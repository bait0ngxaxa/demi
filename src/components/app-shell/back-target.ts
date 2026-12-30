import { matchesRoutePattern, pathnameOf } from "./mobile-screen-kind";

/** Where a page goes back to when nobody knows which page opened it. The label names that page. */
export type BackFallback = { fallbackHref: string; fallbackLabel: string };

export type BackTarget = { href: string; label: string };

const BACK_TO_PATIENT_LABEL = "กลับไปรายละเอียดผู้ป่วย";

const ROUND_PATTERN = "/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]";

/** The first match wins, so the fixed addresses come before the patient page's pattern. */
const BACK_LABELS: readonly (readonly [pattern: string, label: string])[] = [
  ["/app", "กลับไปหน้าหลัก"],
  ["/app/appointments", "กลับไปรายการนัดหมาย"],
  ["/app/hospitals/reporting", "กลับไปรายงานโรงพยาบาล"],
  ["/app/workforce/osm/[relationshipId]", "กลับไปข้อมูล อสม."],
  ["/app/users/patient/[relationshipId]", "กลับไปรายละเอียดผู้ใช้"],
  ["/app/services", "กลับไปรายการจัดบริการ"],
  ["/app/patients", "กลับไปรายชื่อผู้ป่วย"],
  ["/app/patients/assigned", "กลับไปผู้ป่วยที่ดูแล"],
  ["/app/patients/service-requests", "กลับไปคำขอรับบริการ"],
  ["/app/patients/[relationshipId]", BACK_TO_PATIENT_LABEL],
  ["/app/patients/[relationshipId]/programs/[programId]/rounds", "กลับไปการจัดบริการรายครั้ง"],
  ["/app/patients/[relationshipId]/programs/[programId]", "กลับไปรายละเอียดโปรแกรม"],
  ["/app/patients/[relationshipId]/baseline", "กลับไปข้อมูลตั้งต้น"],
  ["/app/patients/[relationshipId]/profile", "กลับไปข้อมูลสำหรับโรงพยาบาล"],
  ["/app/patients/[relationshipId]/appointments", "กลับไปประวัตินัดหมาย"],
  ["/app/patients/[relationshipId]/goals", "กลับไปประวัติแผนสุขภาพ"],
  ["/app/patients/[relationshipId]/followups", "กลับไปประวัติการติดตามผล"],
  ["/app/patients/[relationshipId]/screenings", "กลับไปประวัติการประเมิน"],
  ["/app/patients/[relationshipId]/programs/[programId]/goals", "กลับไปประวัติแผนสุขภาพ"],
  ["/app/patients/[relationshipId]/programs/[programId]/followups", "กลับไปประวัติการติดตามผล"],
  ["/app/personal", "กลับไปหน้าหลัก"],
  ["/app/personal/care", "กลับไปบริการ"],
  ["/app/personal/health", "กลับไปข้อมูลสุขภาพ"],
  ["/app/personal/appointments", "กลับไปนัดหมาย"],
  ["/app/personal/appointments/[relationshipId]", "กลับไปนัดหมาย"],
  ["/app/personal/services", "กลับไปขอรับบริการ"],
  ["/app/personal/care/[relationshipId]", "กลับไปประวัติการรับบริการ"],
  ["/app/personal/care/[relationshipId]/programs/[programId]", "กลับไปโปรแกรม"],
  ["/app/personal/care/[relationshipId]/programs/[programId]/rounds", "กลับไปการรับบริการรายครั้ง"],
  ["/app/family/members/[relationshipId]", "กลับไปสรุปสุขภาพ"],
];

function backLabelOf(href: string): string | null {
  if (matchesRoutePattern(href, ROUND_PATTERN)) return `กลับไปครั้งที่ ${pathnameOf(href).split("/").at(-1)}`;
  return BACK_LABELS.find(([pattern]) => matchesRoutePattern(href, pattern))?.[1] ?? null;
}

/** The fallback of every page below a patient. */
export function patientBackFallback(relationshipId: string): BackFallback {
  return { fallbackHref: `/app/patients/${encodeURIComponent(relationshipId)}`, fallbackLabel: BACK_TO_PATIENT_LABEL };
}

/** A fallback to a page that BACK_LABELS names. */
export function pageBackFallback(href: string): BackFallback {
  return { fallbackHref: href, fallbackLabel: backLabelOf(href) ?? "ย้อนกลับ" };
}

/** The patient page's own fallback: a network read names the network's list, any other list has its usual name. */
export function patientListBackFallback(href: string, networkRead: boolean): BackFallback {
  return {
    fallbackHref: href,
    fallbackLabel: networkRead ? "กลับไปรายชื่อผู้ป่วยของลูกข่าย" : backLabelOf(href) ?? "กลับไปรายชื่อผู้ป่วย",
  };
}

export function resolveBackTarget(opener: string | null, { fallbackHref, fallbackLabel }: BackFallback): BackTarget {
  if (opener === null) return { href: fallbackHref, label: fallbackLabel };
  // The fallback's own page keeps the fallback's wording, which can be more exact (a network read).
  const label = pathnameOf(opener) === pathnameOf(fallbackHref) ? fallbackLabel : backLabelOf(opener) ?? fallbackLabel;
  return { href: opener, label };
}
