import Link from "next/link";
import type { PatientHospitalHealthHistory } from "@prisma/client";

import { HomeHospitalChip } from "@/components/home/home-hospital-chip";
import { Alert } from "@/components/ui/alert";
import { classNames } from "@/components/ui/class-names";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { PageHeader } from "@/components/ui/page-header";
import { MedicationSummaryItem } from "../../medication-summary-item";
import { ageInBangkok } from "@/modules/family/domain/family-health-summary";
import type { PersonalMedicationDetailDto } from "@/modules/medications/domain/personal-medication-definitions";
import type { PatientSelfGoalPlanDetail, PatientSelfHomeNextAppointment } from "@/modules/patient-self/services/patient-self-care-query-service";
import type { PatientHealthMeasurement, PatientHealthMeasurements, PatientSelfAssignedOsm } from "@/modules/patient-self/services/patient-self-health-query-service";
import type { PatientSelfMeasurementDto } from "@/modules/patient-self-measurements/domain/patient-self-measurement";

import { PatientSelfMeasurementRecordCard } from "../measurements/patient-self-measurement-values";
import { formatPatientDateOnly, formatPatientDateTime } from "../patient-self-care-presentation";

export type PatientHealthSummaryData = {
  person: { givenName: string | null; familyName: string | null } | null;
  dateOfBirth: Date | null;
  history: PatientHospitalHealthHistory | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  measurements: PatientHealthMeasurements | null;
  selfMeasurement: PatientSelfMeasurementDto | null;
  medications: { items: PersonalMedicationDetailDto[]; hasMore: boolean } | null;
  appointment: PatientSelfHomeNextAppointment | null;
  osm: PatientSelfAssignedOsm | null;
  plan: PatientSelfGoalPlanDetail | null;
  readFailures: {
    profile: boolean;
    health: boolean;
    measurements: boolean;
    selfMeasurement: boolean;
    medications: boolean;
    appointment: boolean;
    osm: boolean;
    plan: boolean;
  };
};

const empty = "โรงพยาบาลยังไม่ได้บันทึก";
const linkClass = "inline-flex min-h-11 items-center rounded-control font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";
/** Below lg a link becomes a full-width navigation row (DESIGN.md ListRow look); from lg it is the inline link above. */
const rowLinkClass = classNames(linkClass,
  "max-lg:flex max-lg:min-h-12 max-lg:w-full max-lg:justify-between max-lg:gap-3 max-lg:rounded-panel max-lg:border max-lg:border-border max-lg:bg-surface max-lg:px-4 max-lg:py-3 max-lg:no-underline max-lg:hover:bg-surface-muted");
/** Below lg a phone number becomes a 44px call button; from lg it is the inline link above. */
const callLinkClass = classNames(linkClass,
  "max-lg:justify-center max-lg:border max-lg:border-border-strong max-lg:bg-surface max-lg:px-4 max-lg:tabular-nums max-lg:no-underline max-lg:hover:bg-brand-soft");
/** An empty name/age reads as a muted note, not as a recorded value, in the below-lg pair row. */
const emptyPairValueClass = "max-lg:text-sm max-lg:font-normal max-lg:text-text-muted";
const answer = (value: string | null | undefined): string => value === "YES" ? "มี" : value === "NO" ? "ไม่มี" : "ไม่ทราบ";

/** Decorative trailing chevron of a row link, shown below lg only. */
function RowChevron(): React.JSX.Element {
  return <span aria-hidden="true" className="shrink-0 text-text-muted lg:hidden"><ChevronGlyph direction="right" /></span>;
}

const ITEM_LAYOUT_CLASS = {
  list: "border-b border-border last:border-b-0",
  pair: "max-lg:py-3",
  tile: "max-lg:rounded-panel max-lg:border max-lg:border-border max-lg:bg-surface max-lg:p-3",
  definition: "max-lg:grid max-lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] max-lg:gap-x-4 max-lg:border-b max-lg:border-border max-lg:py-3 max-lg:last:border-b-0",
} as const;

const ITEM_BODY_CLASS = {
  list: undefined,
  pair: "max-lg:mt-0.5 max-lg:font-semibold max-lg:text-text",
  tile: "max-lg:mt-1",
  definition: "max-lg:mt-0 max-lg:text-text",
} as const;

/**
 * One of the 13 customer-confirmed items (docs/CONTEXT.md); the DOM order 1→13 never changes. `layout` only changes
 * how an item looks below lg: `pair` (items 1–2, one row), `tile` (items 3–6, 2×2 metric tiles) or `definition`
 * (items 7–9, label beside the values). From lg every layout is the original divided list.
 */
function HealthItem({ number, title, layout = "list", children }: {
  number: number;
  title: string;
  layout?: keyof typeof ITEM_LAYOUT_CLASS;
  children: React.ReactNode;
}): React.JSX.Element {
  return <div className={classNames("min-w-0 py-5", layout === "list" ? undefined : "lg:border-b lg:border-border lg:last:border-b-0", ITEM_LAYOUT_CLASS[layout])} data-health-item={number}>
    <h3 className={classNames("font-semibold text-text", layout === "list" ? undefined : "max-lg:text-sm max-lg:font-medium max-lg:text-text-muted")}>{title}</h3>
    <div className={classNames("mt-2 break-words text-text-muted", ITEM_BODY_CLASS[layout])}>{children}</div>
  </div>;
}

function HealthReadFailure({ retryHref }: { retryHref: string }): React.JSX.Element {
  return <Alert className="mt-2" role="alert" variant="warning">
    โหลดข้อมูลส่วนนี้ไม่สำเร็จ กรุณา <Link className={linkClass} href={retryHref}>ลองโหลดหน้าใหม่</Link>
  </Alert>;
}

function Measurement({ fact, unit, unavailable = false }: {
  fact: PatientHealthMeasurement | null;
  unit: string;
  unavailable?: boolean;
}): React.JSX.Element {
  if (unavailable) return <p>ข้อมูลไม่พร้อมแสดง</p>;
  // Value and unit stay one text run ("70 กก."), large below lg.
  return fact ? <>
    <p className="font-semibold tabular-nums text-text max-lg:text-xl max-lg:leading-tight">{fact.value}{unit ? ` ${unit}` : ""}</p>
    <p className="mt-1 text-sm max-lg:text-xs max-lg:leading-5">{formatPatientDateOnly(fact.date)} · {fact.source}</p>
  </> : <p className="max-lg:text-sm">{empty}</p>;
}

function Phone({ value, call = false }: { value: string | null; call?: boolean }): React.JSX.Element {
  return value ? <a className={call ? callLinkClass : linkClass} href={`tel:${value.replace(/[^0-9+]/g, "")}`}>{value}</a> : <span>{empty}</span>;
}

export function PatientHealthSummary({ hospitals, selected, summary }: {
  hospitals: readonly { relationshipId: string; hospitalName: string }[];
  selected: { relationshipId: string; hospitalName: string; hospitalPhone: string | null } | null;
  summary: PatientHealthSummaryData | null;
}): React.JSX.Element {
  const id = selected?.relationshipId;
  const history = summary?.history;
  const age = summary?.dateOfBirth ? ageInBangkok(summary.dateOfBirth, new Date()) : null;
  const fullName = [summary?.person?.givenName, summary?.person?.familyName].filter(Boolean).join(" ");
  const hiddenMobileMedicationCount = Math.max(0, (summary?.medications?.items.length ?? 0) - 3);
  const retryHref = id ? `/app/personal/health?relationshipId=${encodeURIComponent(id)}` : "/app/personal/health";
  return <div className="min-w-0 max-w-4xl">
    <PageHeader
      icon="care"
      title="ข้อมูลสุขภาพ"
      context={<HomeHospitalChip action="/app/personal/health" fieldName="relationshipId" selectId="health-hospital"
        groups={[{ label: null, options: hospitals.map((hospital) => ({ value: hospital.relationshipId, label: hospital.hospitalName })) }]}
        selectedLabel={selected?.hospitalName ?? null} selectedValue={id ?? null} />}
    />
    {!summary || !selected ? <Alert className="mt-6" variant="info">ยังไม่มีโรงพยาบาลที่พร้อมแสดงข้อมูลสุขภาพ ดูประวัติเดิมได้ที่ <Link className={linkClass} href="/app/personal/care">บริการ</Link></Alert> : <>
      <section aria-labelledby="health-general" className="mt-8 max-lg:mt-5">
        {/* Below lg the name/age row sits right under the hospital chip; the heading stays for screen readers. */}
        <h2 className="text-xl font-semibold text-text max-lg:sr-only" id="health-general">ข้อมูลทั่วไป</h2>
        <div className="mt-2 grid grid-cols-2 gap-x-4 max-lg:mt-0 max-lg:rounded-panel max-lg:border max-lg:border-border max-lg:bg-surface max-lg:px-4 lg:gap-x-8">
          <HealthItem layout="pair" number={1} title="ชื่อ-สกุล">
            {summary.readFailures.profile ? <HealthReadFailure retryHref={retryHref} /> : <p className={fullName ? undefined : emptyPairValueClass}>{fullName || empty}</p>}
          </HealthItem>
          <HealthItem layout="pair" number={2} title="อายุ">
            {summary.readFailures.health ? <HealthReadFailure retryHref={retryHref} /> : <p className={age === null ? emptyPairValueClass : undefined}>{age === null ? empty : `${age} ปี`}</p>}
          </HealthItem>
        </div>
      </section>
      <section aria-labelledby="health-measurements" className="mt-8">
        <h2 className="text-xl font-semibold text-text" id="health-measurements">ค่าร่างกายล่าสุด</h2>
        <p className="mt-2 text-sm text-text-muted">ค่าที่เจ้าหน้าที่บันทึก</p>
        {summary.readFailures.measurements ? <HealthReadFailure retryHref={retryHref} /> : null}
        <div className="grid grid-cols-2 gap-3 max-lg:mt-3 lg:gap-x-8 lg:gap-y-0">
          <HealthItem layout="tile" number={3} title="น้ำหนัก"><Measurement fact={summary.measurements?.weight ?? null} unit="กก." unavailable={summary.readFailures.measurements} /></HealthItem>
          <HealthItem layout="tile" number={4} title="ส่วนสูง"><Measurement fact={summary.measurements?.heightCm ?? null} unit="ซม." unavailable={summary.readFailures.measurements} /></HealthItem>
          <HealthItem layout="tile" number={5} title="BMI"><Measurement fact={summary.measurements?.bmi ?? null} unit="" unavailable={summary.readFailures.measurements} />
            {summary.measurements?.bmi ? <p className="mt-1 text-sm max-lg:line-clamp-2 max-lg:text-xs max-lg:leading-5">คำนวณจากน้ำหนักข้างต้นและส่วนสูงล่าสุด · {formatPatientDateOnly(summary.measurements.bmi.heightDate)} · {summary.measurements.bmi.heightSource}</p> : null}
          </HealthItem>
          <HealthItem layout="tile" number={6} title="รอบเอว"><Measurement fact={summary.measurements?.waistCircumference ?? null} unit="ซม." unavailable={summary.readFailures.measurements} /></HealthItem>
        </div>
        <div className="mt-4 space-y-3">
          <p className="text-sm text-text-muted">ค่าที่วัดเอง</p>
          {summary.readFailures.selfMeasurement ? <HealthReadFailure retryHref={retryHref} /> : summary.selfMeasurement ? <PatientSelfMeasurementRecordCard item={summary.selfMeasurement} /> : <p className="text-text-muted">คุณยังไม่ได้บันทึกค่าที่วัดเอง</p>}
          <Link className={rowLinkClass} href="/app/personal/measurements">บันทึกค่าใหม่ / ดูค่าที่วัดเอง<RowChevron /></Link>
        </div>
      </section>
      <section aria-labelledby="health-history" className="mt-8">
        <h2 className="text-xl font-semibold text-text" id="health-history">ประวัติสุขภาพและผู้ติดต่อ</h2>
        <div className="max-lg:mt-3 max-lg:rounded-panel max-lg:border max-lg:border-border max-lg:bg-surface max-lg:px-4">
        <HealthItem layout="definition" number={7} title="โรคประจำตัว">
          {summary.readFailures.health ? <HealthReadFailure retryHref={retryHref} /> : <>
            {!history ? <p>{empty}</p> : null}
            <p>เบาหวาน: {answer(history?.diabetes)}</p><p>ความดันโลหิตสูง: {answer(history?.hypertension)}</p>
            <p className="whitespace-pre-wrap">อื่น ๆ: {history?.otherConditions || "ยังไม่มีข้อมูลโรคอื่น ๆ"}</p>
          </>}
        </HealthItem>
        <HealthItem layout="definition" number={8} title="ประวัติครอบครัว (พ่อแม่และญาติสายตรง)">
          {summary.readFailures.health ? <p>ข้อมูลประวัติสุขภาพไม่พร้อมแสดง</p> : <>
            {!history ? <p>{empty}</p> : null}
            <p>ความดันโลหิตสูง: {answer(history?.familyHypertension)}</p><p>เบาหวาน: {answer(history?.familyDiabetes)}</p>
            <p>โรคหัวใจ: {answer(history?.familyHeartDisease)}</p><p>อัมพฤกษ์/อัมพาต: {answer(history?.familyStroke)}</p>
          </>}
        </HealthItem>
        <HealthItem layout="definition" number={9} title="ผู้ติดต่อกรณีฉุกเฉิน">
          {summary.readFailures.profile ? <HealthReadFailure retryHref={retryHref} /> : <><p>{summary.emergencyContactName || empty}</p><Phone value={summary.emergencyContactPhone} /></>}
        </HealthItem>
        </div>
      </section>
      <section aria-labelledby="health-care" className="mt-8">
        <h2 className="text-xl font-semibold text-text" id="health-care">ยา นัดหมาย และแผนสุขภาพ</h2>
        <HealthItem number={10} title="รายการยาที่กำลังติดตาม">
          {summary.readFailures.medications ? <HealthReadFailure retryHref={retryHref} /> : summary.medications?.items.length ? <ul aria-label="รายการยาที่กำลังติดตาม" className="mt-2 divide-y divide-border max-lg:[&>li:nth-child(n+4)]:hidden">{summary.medications.items.map((medication) => <MedicationSummaryItem
            instructionText={medication.instructionText}
            key={medication.id}
            medicationName={medication.medicationName}
            times={medication.schedules.map(({ localTime }) => localTime)}
          />)}</ul> : <p>ยังไม่มีรายการยาที่คุณบันทึกไว้และกำลังติดตาม</p>}
          {/* Below lg only the first three rows show (CSS above), so say how many more there are and point to all of them. */}
          {!summary.readFailures.medications && hiddenMobileMedicationCount > 0 ? <p className="mt-2 text-sm text-text-muted lg:hidden">และอีก {hiddenMobileMedicationCount} รายการ</p> : null}
          {!summary.readFailures.medications ? <Link className={classNames(rowLinkClass, "max-lg:mt-3")} href="/app/personal/medications">{hiddenMobileMedicationCount > 0 && !summary.medications?.hasMore ? <><span className="lg:hidden">ดูยาทั้งหมด</span><span className="max-lg:hidden">ไปที่ยา</span></> : summary.medications?.hasMore ? "ดูยาทั้งหมด" : "ไปที่ยา"}<RowChevron /></Link> : null}
        </HealthItem>
        <HealthItem number={11} title="การนัดหมาย">
          {summary.readFailures.appointment ? <HealthReadFailure retryHref={retryHref} /> : summary.appointment ? <Link className={classNames(rowLinkClass, "max-lg:text-text max-lg:tabular-nums")} href={`/app/personal/appointments/${id}/${summary.appointment.appointmentId}`}>{formatPatientDateTime(summary.appointment.scheduledAt)}<RowChevron /></Link> : <p>ยังไม่มีนัดหมายถัดไป</p>}
          <p className="max-lg:mt-1"><Link className={linkClass} href={`/app/personal/appointments?subject=me&hospital=${id}`}>ดูนัดหมายทั้งหมด</Link></p>
        </HealthItem>
        <HealthItem number={12} title="อสม.ผู้ดูแล + เบอร์ติดต่อ">
          {summary.readFailures.osm ? <HealthReadFailure retryHref={retryHref} /> : <>
          {/* Below lg the name and the call button share one row; the fallback to the hospital phone is unchanged. */}
          <div className="max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:justify-between max-lg:gap-x-3 max-lg:gap-y-2">
            <p className="max-lg:min-w-0 max-lg:font-semibold max-lg:text-text">{summary.osm ? summary.osm.displayName || "โรงพยาบาลยังไม่ได้บันทึกชื่อ อสม." : "ยังไม่มี อสม.ผู้ดูแล"}</p>
            {summary.osm?.contactPhone ? <Phone call value={summary.osm.contactPhone} /> : null}
          </div>
          {summary.osm?.contactPhone ? null : <>
            <p>{summary.osm ? "ยังไม่มีเบอร์ อสม." : "โรงพยาบาลยังไม่ได้มอบหมาย อสม."}</p>
            <p className="mt-1 max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-2">ติดต่อโรงพยาบาล: <Phone call value={selected.hospitalPhone} /></p>
          </>}
          </>}
        </HealthItem>
        <HealthItem number={13} title="แผนสุขภาพ">
          {summary.readFailures.plan ? <HealthReadFailure retryHref={retryHref} /> : summary.plan ? <>
            <p className="max-lg:text-sm">{formatPatientDateOnly(summary.plan.createdAt)}</p><p className="mt-1 font-semibold text-text max-lg:mt-0.5">{summary.plan.primaryGoalLabel}</p>
            <ul className="mt-2 list-inside list-disc max-lg:mt-1 max-lg:text-sm">{summary.plan.items.map((item, index) => <li key={index}>{item.activityLabel}</li>)}</ul>
            <Link className={classNames(rowLinkClass, "max-lg:mt-3")} href={`/app/personal/care/${id}/goal-plans/${summary.plan.goalPlanId}`}>ดูแผนสุขภาพ<RowChevron /></Link>
          </> : <p>{empty}แผนสุขภาพ</p>}
        </HealthItem>
      </section>
    </>}
    {/* Desktop keeps this shortcut; below lg the row link in "ค่าร่างกายล่าสุด" is the one entry point. */}
    <p className="mt-6 max-lg:hidden"><Link className={linkClass} href="/app/personal/measurements">ค่าที่วัดเอง</Link></p>
  </div>;
}
