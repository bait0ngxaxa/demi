import { countValue, type ReportingChartCategory } from "@/components/reporting-charts/chart-value";
import { PATIENT_PROGRAM_CARE_ENDED_LABEL } from "@/modules/patient-program/domain/patient-program-display-state";
import type {
  HospitalReportingPageProjection,
  HospitalReportingServiceProcessSummary,
} from "@/modules/reporting/projections/hospital-report-projection";

export const SERVICE_PROCESS_CHART_DESCRIPTION =
  "จำนวนโปรแกรมที่มีบันทึกกิจกรรม ไม่ได้ยืนยันว่าจัดบริการเสร็จสิ้นหรือเกิดผลสำเร็จทางการรักษา";

export function serviceProcessNote(programsTotal: number): string {
  return `โปรแกรมหนึ่งรายการอาจมีบันทึกได้หลายประเภท จึงไม่ควรนำตัวเลขแต่ละแถวมารวมกัน · แถบแสดงสัดส่วนเทียบกับโปรแกรมทั้งหมด ${programsTotal.toLocaleString("th-TH")} รายการ`;
}

/** The four exact-Hospital record-presence counts, in the order the Service 1 report lists them. */
export function serviceProcessCategories(summary: HospitalReportingServiceProcessSummary): readonly ReportingChartCategory[] {
  return [
    { key: "routine", axisLabel: "ตารางกิจวัตร", label: "โปรแกรมที่มีบันทึกตารางกิจวัตร (Routine)", value: countValue(summary.programsWithRoutineRecord.value) },
    { key: "floatingChart", axisLabel: "กราฟวัดลอยจม", label: "โปรแกรมที่มีบันทึกกราฟวัดลอยจม (Floating Chart)", value: countValue(summary.programsWithFloatingChartRecord.value) },
    { key: "dreamCard", axisLabel: "การ์ดความฝัน", label: "โปรแกรมที่มีบันทึกการ์ดความฝัน (Dream Card)", value: countValue(summary.programsWithDreamCardRecord.value) },
    { key: "confidence", axisLabel: "คะแนนความมั่นใจ", label: "โปรแกรมที่มีบันทึกคะแนนความมั่นใจ (Confidence)", value: countValue(summary.programsWithConfidenceRecord.value) },
  ];
}

/**
 * The mutually exclusive progress buckets of the report cohort, each linked to its existing `progress` filter.
 * The ended-care bucket is offered only when the cohort includes ended care (ADR-0045).
 * `progressHref` builds the link from the existing query contract; no new drill-down is introduced.
 */
export function roundProgressCategories(
  roundProgress: HospitalReportingPageProjection["roundProgress"],
  progressHref: (progress: string) => string,
  includesEnded: boolean,
): readonly ReportingChartCategory[] {
  return [
    ...roundProgress.rounds.map((count, round) => ({
      key: `round-${round}`,
      axisLabel: round === 6 ? "6 รอบขึ้นไป" : `${round} รอบ`,
      label: round === 6 ? "ครบอย่างน้อย 6 รอบ" : `ครบ ${round} รอบ`,
      value: countValue(count),
      href: progressHref(String(round)),
    })),
    {
      key: "after-recorded",
      axisLabel: "มี After · รอจบ",
      label: "บันทึก After แล้ว · รอจบโปรแกรม",
      value: countValue(roundProgress.afterRecorded),
      href: progressHref("AFTER_RECORDED"),
    },
    {
      key: "completed",
      axisLabel: "สิ้นสุดโปรแกรม",
      label: "สิ้นสุดโปรแกรม",
      value: countValue(roundProgress.completed),
      href: progressHref("COMPLETED"),
    },
    ...(includesEnded ? [{
      key: "care-ended",
      axisLabel: "สิ้นสุดการดูแล",
      label: PATIENT_PROGRAM_CARE_ENDED_LABEL,
      value: countValue(roundProgress.careEnded),
      href: progressHref("CARE_ENDED"),
    }] : []),
  ];
}
