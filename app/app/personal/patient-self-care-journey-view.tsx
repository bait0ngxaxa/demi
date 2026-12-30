import Link from "next/link";

import { pageBackFallback } from "@/components/app-shell/back-target";
import { BackButton } from "@/components/ui/back-control";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { SavedRecordCard } from "./saved-record-card";
import { serviceProgressHref } from "@/modules/patient-self/presentation/service-progress-card";
import type {
  PatientSelfCareJourney,
  PatientSelfFollowupHistoryItem,
  PatientSelfGoalPlanHistoryItem,
  PatientSelfProgramHistoryItem,
} from "@/modules/patient-self/services/patient-self-care-query-service";

import {
  displayPatientBloodPressure,
  displayPatientMeasurement,
  formatPatientCareEndedDate,
  formatPatientDateOnly,
  formatPatientDateTime,
  patientProgramStatusLabels,
  PatientSelfHospitalContext,
  PatientSelfHistoryMoreLink,
  patientFollowupDateText,
  patientFollowupRoundLabel,
  patientFollowupServiceRound,
  patientSelfHistoryPageHref,
} from "./patient-self-care-presentation";

const linkClassName =
  "inline-flex min-h-11 items-center font-semibold text-brand-strong underline decoration-brand-soft underline-offset-4 hover:text-brand focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

function programContextText(program: PatientSelfGoalPlanHistoryItem["program"]): string {
  if (!program) {
    return "ไม่ได้เชื่อมกับโปรแกรม";
  }

  return `โปรแกรมเริ่ม ${formatPatientDateOnly(program.startedAt)} · ${patientProgramStatusLabels[program.status]}`;
}

function ProgramHistoryItem({
  careEndedAt,
  item,
  relationshipId,
}: {
  careEndedAt: Date | null;
  item: PatientSelfProgramHistoryItem;
  relationshipId: string;
}): React.JSX.Element {
  const href = `/app/personal/care/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(item.programId)}`;
  const endDate = item.completedAt
    ? formatPatientDateOnly(item.completedAt)
    : item.status === "CARE_ENDED" && careEndedAt ? formatPatientCareEndedDate(careEndedAt) : null;

  return (
    <SavedRecordCard as="li" tone={item.status === "ACTIVE" ? "current" : "history"}>
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link className={`${linkClassName} break-words`} href={href}>
            โปรแกรมการดูแล
            <span className="sr-only"> เริ่ม {formatPatientDateOnly(item.startedAt)}</span>
          </Link>
          <p className="mt-1 break-words text-sm leading-6 text-text-muted">
            เริ่ม {formatPatientDateOnly(item.startedAt)}
            {endDate ? ` · สิ้นสุด ${endDate}` : null}
          </p>
        </div>
        <StatusBadge variant={item.status === "ACTIVE" ? "info" : "neutral"}>
          {patientProgramStatusLabels[item.status]}
        </StatusBadge>
      </div>
    </SavedRecordCard>
  );
}

/** D4: plans are listed newest first, so the first plan of the first page is the current one. */
function GoalPlanHistoryItem({
  current,
  item,
  relationshipId,
}: {
  current: boolean;
  item: PatientSelfGoalPlanHistoryItem;
  relationshipId: string;
}): React.JSX.Element {
  const href = `/app/personal/care/${encodeURIComponent(relationshipId)}/goal-plans/${encodeURIComponent(item.goalPlanId)}`;

  return (
    <SavedRecordCard as="li" tone={current ? "current" : "history"}>
      <div className="flex flex-wrap items-center gap-2">
        <Link className={`${linkClassName} break-words`} href={href}>
          แผนสุขภาพ รอบที่ {item.roundNumber}
        </Link>
        <StatusBadge variant={current ? "info" : "neutral"}>{current ? "แผนปัจจุบัน" : "ฉบับก่อนหน้า"}</StatusBadge>
      </div>
      <p className="mt-1 break-words text-sm leading-6 text-text">
        เป้าหมายหลัก: {item.primaryGoalLabel}
      </p>
      <p className="mt-1 break-words text-sm leading-6 text-text-muted">
        บันทึก {formatPatientDateTime(item.createdAt)} · {programContextText(item.program)}
      </p>
    </SavedRecordCard>
  );
}

function FollowupHistoryItem({
  item,
  relationshipId,
}: {
  item: PatientSelfFollowupHistoryItem;
  relationshipId: string;
}): React.JSX.Element {
  const href = `/app/personal/care/${encodeURIComponent(relationshipId)}/followups/${encodeURIComponent(item.followupId)}`;

  return (
    <SavedRecordCard as="li" tone="history">
      <Link className={`${linkClassName} break-words`} href={href}>
        {patientFollowupRoundLabel(patientFollowupServiceRound(item.roundNumber, item.program !== null))} · {patientFollowupDateText(item.serviceDate, item.recordedAt)}
      </Link>
      <p className="mt-1 break-words text-sm leading-6 text-text-muted">
        บันทึก {formatPatientDateTime(item.recordedAt)} · {programContextText(item.program)}
      </p>
    </SavedRecordCard>
  );
}

function HistoryList({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <ul className="mt-4 space-y-3">{children}</ul>;
}

export function PatientSelfCareJourneyView({
  journey, healthHistory,
}: {
  journey: PatientSelfCareJourney;
  healthHistory?: React.ReactNode;
}): React.JSX.Element {
  const relationshipId = journey.relationship.relationshipId;
  const careHref = "/app/personal/care/" + encodeURIComponent(relationshipId);
  const pageParams = {
    screeningPage: journey.historyPages.screenings.page,
    programPage: journey.historyPages.programs.page,
    goalPlanPage: journey.historyPages.goalPlans.page,
    followupPage: journey.historyPages.followups.page,
  };
  const back = pageBackFallback(serviceProgressHref(relationshipId));
  const appointmentsHref = `/app/personal/appointments/${encodeURIComponent(relationshipId)}`;

  return (
    <div className="max-w-5xl">
      <PageHeader
        actions={
          <Link
            className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
            href={appointmentsHref}
          >
            นัดหมายของโรงพยาบาลนี้
          </Link>
        }
        back={back}
        breadcrumbs={[
          { href: "/app/personal", label: "พื้นที่ส่วนตัว" },
          { href: "/app/personal/care", label: "บริการ" },
          { label: journey.relationship.hospitalName },
        ]}
        title="ประวัติการรับบริการ"
      />

      <div className="space-y-8 pt-6">
        <PatientSelfHospitalContext relationship={journey.relationship} />
        {healthHistory}

        <section aria-labelledby="patient-self-screening-heading">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-self-screening-heading">
            การคัดกรอง
          </h2>
          {/* The Screening projection has no persisted ID; keep the existing date/index React key. */}
          {journey.screenings.length > 0 ? (
            <HistoryList>
              {journey.screenings.map((screening, index) => (
                <SavedRecordCard as="li" key={`${screening.submittedAt.toISOString()}-${index}`} tone="history">
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <time className="break-words font-medium text-text" dateTime={screening.submittedAt.toISOString()}>
                      บันทึก {formatPatientDateTime(screening.submittedAt)}
                    </time>
                    <StatusBadge variant="neutral">บันทึกแล้ว</StatusBadge>
                  </div>
                </SavedRecordCard>
              ))}
            </HistoryList>
          ) : (
            <EmptyState className="mt-4" title="ยังไม่มีข้อมูลการคัดกรอง" />
          )}
          {journey.historyPages.screenings.hasMore ? (
            <PatientSelfHistoryMoreLink
              href={patientSelfHistoryPageHref(careHref, pageParams, "screeningPage")}
            />
          ) : null}
        </section>

        <section aria-labelledby="patient-self-baseline-heading">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-self-baseline-heading">
            ข้อมูลเริ่มต้น / Baseline
          </h2>
          {journey.baseline ? (
            <Panel className="mt-4">
              <p className="text-sm text-text-muted">
                วันที่บันทึก: {formatPatientDateOnly(journey.baseline.recordedOn)}
              </p>
              <dl className="mt-5 grid min-w-0 gap-x-8 gap-y-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">น้ำหนัก</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientMeasurement(journey.baseline.measurements.weight, "kg")}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">ส่วนสูง</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientMeasurement(journey.baseline.measurements.heightCm, "cm")}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">รอบเอว</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientMeasurement(journey.baseline.measurements.waistCircumference, "cm")}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">ความดันโลหิต</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientBloodPressure(
                      journey.baseline.measurements.systolicBloodPressure,
                      journey.baseline.measurements.diastolicBloodPressure,
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">ระดับน้ำตาลในเลือด (DTX)</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientMeasurement(journey.baseline.measurements.bloodSugarDtx, "DTX / mg/dL")}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-sm font-semibold text-text-muted">HbA1c</dt>
                  <dd className="mt-1 break-words font-semibold text-text">
                    {displayPatientMeasurement(journey.baseline.measurements.hba1c, "%")}
                  </dd>
                </div>
              </dl>
            </Panel>
          ) : (
            <EmptyState className="mt-4" title="ยังไม่มีข้อมูลเริ่มต้น" />
          )}
        </section>

        <section aria-labelledby="patient-self-programs-heading">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-self-programs-heading">
            โปรแกรมการดูแล
          </h2>
          {journey.programs.length > 0 ? (
            <HistoryList>
              {journey.programs.map((item) => (
                <ProgramHistoryItem careEndedAt={journey.relationship.careEndedAt} item={item} key={item.programId} relationshipId={relationshipId} />
              ))}
            </HistoryList>
          ) : (
            <EmptyState className="mt-4" title="ยังไม่มีโปรแกรมการดูแล" />
          )}
          {journey.historyPages.programs.hasMore ? (
            <PatientSelfHistoryMoreLink
              href={patientSelfHistoryPageHref(careHref, pageParams, "programPage")}
            />
          ) : null}
        </section>

        <section aria-labelledby="patient-self-goals-heading">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-self-goals-heading">
            แผนสุขภาพ
          </h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            แผนล่าสุดคือแผนที่ใช้อยู่ตอนนี้
          </p>
          {journey.goalPlans.length > 0 ? (
            <HistoryList>
              {journey.goalPlans.map((item, index) => (
                <GoalPlanHistoryItem
                  current={journey.historyPages.goalPlans.page === 1 && index === 0}
                  item={item}
                  key={item.goalPlanId}
                  relationshipId={relationshipId}
                />
              ))}
            </HistoryList>
          ) : (
            <EmptyState className="mt-4" title="ยังไม่มีแผนสุขภาพ" />
          )}
          {journey.historyPages.goalPlans.hasMore ? (
            <PatientSelfHistoryMoreLink
              href={patientSelfHistoryPageHref(careHref, pageParams, "goalPlanPage")}
            />
          ) : null}
        </section>

        <section aria-labelledby="patient-self-followups-heading">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-self-followups-heading">
              การติดตาม
            </h2>
            {journey.followups.length > 0 ? (
              <p className="text-sm text-text-muted">
                แสดง {journey.followups.length} รายการในหน้านี้
              </p>
            ) : null}
          </div>
          {journey.followups.length > 0 ? (
            <HistoryList>
              {journey.followups.map((item) => (
                <FollowupHistoryItem item={item} key={item.followupId} relationshipId={relationshipId} />
              ))}
            </HistoryList>
          ) : (
            <EmptyState className="mt-4" title="ยังไม่มีข้อมูลติดตาม" />
          )}
          {journey.historyPages.followups.hasMore ? (
            <PatientSelfHistoryMoreLink
              href={patientSelfHistoryPageHref(careHref, pageParams, "followupPage")}
            />
          ) : null}
        </section>

        <BackButton {...back} />
      </div>
    </div>
  );
}
