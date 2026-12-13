import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { PersonNameText } from "@/components/ui/person-name-text";
import {
  APPOINTMENT_TYPE_LABELS,
  type AppointmentTypeValue,
} from "@/modules/appointments/domain/appointment-definitions";
import {
  FOLLOWUP_PROGRESS_STATUS_LABELS,
  type FollowupProgressStatus,
} from "@/modules/followups/domain/followup-definitions";
import type {
  FollowupDetail,
  FollowupProgramDetail,
} from "@/modules/followups/services/followup-query-service";
import { FollowupAchievementSummary } from "@/modules/followups/presentation/followup-achievement-summary";
import { LINE_WEB_NAVIGATION_PATHS } from "@/modules/line/domain/line-navigation-intents";

export type FollowupDetailViewScope =
  | {
      kind: "relationship";
      relationshipId: string;
    }
  | {
      kind: "program";
      relationshipId: string;
      patientProgramId: string;
      canManage: boolean;
      programStatus: "ACTIVE" | "COMPLETED";
    };

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "full",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

function progressVariant(status: FollowupProgressStatus): StatusVariant {
  if (status === "DONE") {
    return "success";
  }

  if (status === "PARTIAL") {
    return "warning";
  }

  if (status === "NOT_DONE") {
    return "danger";
  }

  return "neutral";
}

function measurementValue(value: number | null, unit: string): string {
  return value === null ? "ไม่ได้ระบุ" : `${value} ${unit}`;
}

function formatServiceDate(value: Date | null): string {
  return value === null
    ? "ไม่ได้บันทึก (รายการก่อนมีช่องนี้)"
    : new Intl.DateTimeFormat("th-TH", { dateStyle: "full", timeZone: "UTC" }).format(value);
}

function yesNoValue(value: boolean | null, yes: string, no: string): string {
  if (value === null) {
    return "ไม่ได้บันทึก (รายการก่อนมีช่องนี้)";
  }

  return value ? yes : no;
}

export function FollowupDetailView({
  canContinueAssignedFollowup = false,
  detail,
  scope,
}: {
  /** Server-derived: the viewer currently has an assigned-Patient OSM scope. */
  canContinueAssignedFollowup?: boolean;
  detail: FollowupDetail | FollowupProgramDetail;
  scope: FollowupDetailViewScope;
}): React.JSX.Element {
  const relationshipId = scope.relationshipId;
  const linkedProgramId = scope.kind === "program" ? scope.patientProgramId : detail.patientProgramId;
  const isProgramRoute = scope.kind === "program";
  const historyHref = linkedProgramId
    ? `/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(linkedProgramId)}/followups`
    : `/app/patients/${encodeURIComponent(relationshipId)}/followups`;
  const activityLabels = new Map(
    detail.sourceGoalPlan?.items.map((item) => [item.activityCode, item.activityLabel]) ?? [],
  );
  const targetDays = new Map(
    detail.sourceGoalPlan?.items.map((item) => [item.activityCode, item.targetDays]) ?? [],
  );
  // The workbook names a Program Follow-up's date วันที่ติดตาม; the stored field is still serviceDate.
  const serviceDateLabel = linkedProgramId ? "วันที่ติดตาม" : "วันที่ให้บริการ";

  return (
    <div className="max-w-5xl">
      <PageHeader
        actions={<StatusBadge variant="info">บันทึกแล้ว</StatusBadge>}
        breadcrumbs={
          isProgramRoute
            ? [
                {
                  href: `/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(scope.patientProgramId)}`,
                  label: "รายละเอียดโปรแกรม",
                },
                {
                  href: historyHref,
                  label: "ประวัติการติดตามผล",
                },
                { label: `รอบที่ ${detail.roundNumber}` },
              ]
            : [
                {
                  href: `/app/patients/${encodeURIComponent(relationshipId)}`,
                  label: "รายละเอียดผู้ป่วย",
                },
                {
                  href: historyHref,
                  label: "ประวัติการติดตามผลทั้งหมด",
                },
                { label: `รอบที่ ${detail.roundNumber}` },
              ]
        }
        description={
          isProgramRoute
            ? "รายละเอียดการติดตามผลรอบที่บันทึกไว้ในโปรแกรมนี้"
            : "รายละเอียดการติดตามผลรอบที่บันทึกไว้ในประวัติของผู้ป่วย"
        }
        title={`การติดตามผลรอบที่ ${detail.roundNumber}`}
      />

      <div className="space-y-6 pt-8">
        <Panel>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-2xl font-semibold tracking-[-0.03em] text-text">
                <PersonNameText name={detail.patient.displayName} />
              </h2>
              <p className="mt-1 text-sm leading-6 text-text-muted">{detail.patient.hospital.name}</p>
            </div>
            <p className="text-sm text-text-muted">
              HN ของโรงพยาบาลนี้: {detail.patient.hospitalNumber ?? "ไม่ระบุ"}
            </p>
          </div>
          <dl className="mt-6 grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-text-muted">{serviceDateLabel}</dt>
              <dd className="mt-1 font-semibold text-text">{formatServiceDate(detail.serviceDate)}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">บันทึกเมื่อ</dt>
              <dd className="mt-1 font-semibold text-text">{formatDate(detail.recordedAt)}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">ผู้บันทึก</dt>
              <dd className="mt-1 font-semibold text-text">{detail.createdByDisplayName}</dd>
            </div>
          </dl>
        </Panel>

        {!isProgramRoute && detail.patientProgramId ? (
          <Alert variant="info">
            รอบนี้บันทึกอยู่ในโปรแกรมที่ระบุไว้ จึงแสดงแยกจากประวัติก่อนมีโปรแกรม
            <Link
              className="ml-1 font-semibold underline decoration-brand-soft underline-offset-4"
              href={`/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(detail.patientProgramId)}`}
            >
              เปิดรายละเอียดโปรแกรม
            </Link>
          </Alert>
        ) : null}

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">รายการที่อ้างอิง</h2>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <p className="text-sm text-text-muted">นัดหมาย</p>
              {detail.appointment ? (
                <p className="mt-1 font-semibold text-text">
                  {APPOINTMENT_TYPE_LABELS[detail.appointment.type as AppointmentTypeValue]} · {formatDate(detail.appointment.scheduledAt)}
                </p>
              ) : (
                <p className="mt-1 font-semibold text-text">ไม่มีการเชื่อมโยงนัดหมาย</p>
              )}
            </div>
            <div>
              <p className="text-sm text-text-muted">แผนสุขภาพ</p>
              {detail.sourceGoalPlan ? (
                <p className="mt-1 font-semibold text-text">
                  รอบที่ {detail.sourceGoalPlan.roundNumber} · {detail.sourceGoalPlan.primaryGoalLabel}
                </p>
              ) : (
                <p className="mt-1 font-semibold text-text">ไม่มีการเชื่อมโยงแผนสุขภาพ</p>
              )}
            </div>
          </div>
          {detail.sourceGoalPlan ? (
            <div className="mt-5 border-t border-border pt-5">
              <p className="text-sm leading-6 text-text-muted">
                กิจกรรมและเป้าหมายด้านล่างอ้างอิงจากแผนสุขภาพรอบนี้โดยตรง ไม่ได้เปลี่ยนตามแผนสุขภาพล่าสุด
              </p>
              <p className="mt-2 text-sm text-text-muted">
                {detail.sourceGoalPlan.primaryGoalNote ?? "ไม่มีหมายเหตุเป้าหมายหลัก"} · {detail.sourceGoalPlan.weeklyNote ?? "ไม่มีหมายเหตุรายสัปดาห์"}
              </p>
            </div>
          ) : null}
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">ค่าที่บันทึกในการติดตามผล</h2>
          <dl className="mt-5 grid gap-4 border-y border-border py-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-text-muted">น้ำหนัก</dt>
              <dd className="mt-1 font-semibold text-text">{measurementValue(detail.weight, "kg")}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">รอบเอว</dt>
              <dd className="mt-1 font-semibold text-text">{measurementValue(detail.waistCircumference, "cm")}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">ความดันตัวบน</dt>
              <dd className="mt-1 font-semibold text-text">
                {measurementValue(detail.systolicBloodPressure, "mmHg")}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">ความดันตัวล่าง</dt>
              <dd className="mt-1 font-semibold text-text">
                {measurementValue(detail.diastolicBloodPressure, "mmHg")}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">น้ำตาลในเลือด / DTX</dt>
              <dd className="mt-1 font-semibold text-text">
                {measurementValue(detail.bloodSugar, "DTX / mg%")}
              </dd>
            </div>
            {detail.heightCm !== null ? (
              <div>
                <dt className="text-sm text-text-muted">ส่วนสูง</dt>
                <dd className="mt-1 font-semibold text-text">{measurementValue(detail.heightCm, "cm")}</dd>
              </div>
            ) : null}
          </dl>
          <p className="mt-4 text-sm leading-6 text-text-muted">
            แสดงเฉพาะค่าที่บันทึกไว้ ไม่มีการคำนวณผลหรือคำแนะนำอัตโนมัติ
          </p>
        </Panel>

        {detail.sourceGoalPlan ? (
          <Panel>
            <h2 className="text-xl font-semibold tracking-[-0.02em]">ความคืบหน้าตามแผนสุขภาพ</h2>
            <ul className="mt-6 space-y-5">
              {detail.activityProgress.map((progress) => (
                <li className="border-t border-border pt-5 first:border-t-0 first:pt-0" key={progress.progressId}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <h3 className="font-semibold text-text">
                      {activityLabels.get(progress.goalActivityCode) ?? progress.goalActivityCode}
                    </h3>
                    <StatusBadge variant={progressVariant(progress.status)}>
                      {FOLLOWUP_PROGRESS_STATUS_LABELS[progress.status]}
                    </StatusBadge>
                  </div>
                  <p className="mt-3 text-sm leading-6 text-text-muted">
                    จำนวนวันที่ทำได้:{" "}
                    <span className="font-semibold text-text">
                      {progress.achievedDays === null
                        ? progress.status === "NOT_APPLICABLE"
                          ? "ไม่เกี่ยวข้อง"
                          : "ไม่ได้บันทึก"
                        : targetDays.has(progress.goalActivityCode)
                          ? `${progress.achievedDays} จาก ${targetDays.get(progress.goalActivityCode)} วัน`
                          : `${progress.achievedDays} วัน`}
                    </span>
                  </p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-text">
                    {progress.note ?? "ไม่มีหมายเหตุกิจกรรม"}
                  </p>
                </li>
              ))}
            </ul>
            {detail.activityProgress.length === 0 ? (
              <p className="mt-5 text-sm leading-6 text-text-muted">รอบนี้ไม่มีรายการความคืบหน้าที่บันทึกไว้</p>
            ) : null}
            {detail.achievement ? (
              <div className="mt-6 border-t border-border pt-5">
                <h3 className="text-sm font-semibold text-text-muted">อัตราความสำเร็จตามเป้า</h3>
                <div className="mt-2">
                  <FollowupAchievementSummary achievement={detail.achievement} />
                </div>
              </div>
            ) : null}
          </Panel>
        ) : null}

        {detail.followedPlan !== null ? (
          <Panel>
            <h2 className="text-xl font-semibold tracking-[-0.02em]">ทบทวนแผนสุขภาพ</h2>
            <dl className="mt-5 grid gap-4 border-y border-border py-5">
              <div>
                <dt className="text-sm text-text-muted">ทำตามแผนได้หรือไม่</dt>
                <dd className="mt-1 font-semibold text-text">
                  {yesNoValue(detail.followedPlan, "ทำตามแผนได้", "ทำตามแผนไม่ได้")}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">เกิดอะไรขึ้นบ้าง?</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                  {detail.reflectionNote ?? "ไม่ได้ระบุ"}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-text-muted">คำแนะนำจากผู้เชี่ยวชาญ</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                  {detail.expertAdvice ?? "ไม่ได้ระบุ"}
                </dd>
              </div>
            </dl>
          </Panel>
        ) : null}

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">การปรับแผนและอุปสรรค</h2>
          <dl className="mt-5 grid gap-4 border-y border-border py-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-text-muted">ปรับแผนใหม่</dt>
              <dd className="mt-1 font-semibold text-text">
                {yesNoValue(detail.planAdjusted, "ปรับแผน", "ไม่ปรับแผน")}
              </dd>
              {detail.planAdjusted && linkedProgramId ? (
                <dd className="mt-2 text-sm leading-6">
                  {detail.adjustedGoalPlan ? (
                    <Link
                      className="font-semibold text-brand-strong underline decoration-brand-soft underline-offset-4"
                      href={`/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(linkedProgramId)}/goals/${encodeURIComponent(detail.adjustedGoalPlan.goalPlanId)}`}
                    >
                      แผนสุขภาพที่ปรับ: รอบที่ {detail.adjustedGoalPlan.roundNumber}
                    </Link>
                  ) : scope.kind === "program" && scope.canManage && scope.programStatus === "ACTIVE" ? (
                    <Link
                      className="font-semibold text-brand-strong underline decoration-brand-soft underline-offset-4"
                      href={`/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(linkedProgramId)}/goals/new?sourceFollowupId=${encodeURIComponent(detail.followupId)}`}
                    >
                      สร้างแผนสุขภาพรอบใหม่จากการติดตามครั้งนี้
                    </Link>
                  ) : (
                    <span className="text-text-muted">ยังไม่มีแผนสุขภาพที่สร้างจากการติดตามครั้งนี้</span>
                  )}
                </dd>
              ) : null}
            </div>
            <div>
              <dt className="text-sm text-text-muted">อุปสรรค</dt>
              <dd className="mt-1 font-semibold text-text">
                {yesNoValue(detail.hasObstacle, "มีอุปสรรค", "ไม่มีอุปสรรค")}
              </dd>
            </div>
            {detail.hasObstacle ? (
              <div className="sm:col-span-2">
                <dt className="text-sm text-text-muted">รายละเอียดอุปสรรค</dt>
                <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                  {detail.obstacleNote ?? "ไม่ได้ระบุ"}
                </dd>
              </div>
            ) : null}
          </dl>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">ความมั่นใจ / สิ่งที่ต้องการสะท้อน / หมายเหตุ</h2>
          <dl className="mt-5 space-y-5 border-y border-border py-5">
            <div>
              <dt className="text-sm text-text-muted">คะแนนความมั่นใจ (0–10)</dt>
              <dd className="mt-1 font-semibold text-text">
                {detail.confidenceScore === null ? "ไม่ได้ระบุ" : detail.confidenceScore}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">สิ่งที่ต้องการสะท้อน</dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                {detail.reflectionNote ?? "ไม่ได้ระบุ"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">แผนต่อเนื่อง</dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                {detail.confidencePlan ?? "ไม่ได้ระบุ"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">หมายเหตุทั่วไป</dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-text">
                {detail.generalNote ?? "ไม่ได้ระบุ"}
              </dd>
            </div>
          </dl>
        </Panel>

        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <Link
            className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
            href={historyHref}
          >
            กลับไปประวัติการติดตามผล
          </Link>
          <Link
            className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
            href={`/app/patients/${encodeURIComponent(relationshipId)}`}
          >
            กลับไปยังรายละเอียดผู้ป่วย
          </Link>
          {canContinueAssignedFollowup ? (
            <Link
              className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
              href={LINE_WEB_NAVIGATION_PATHS.START_OSM_FOLLOWUP}
            >
              เลือกผู้ป่วยรายถัดไปเพื่อบันทึกติดตาม
            </Link>
          ) : null}
        </div>
      </div>
    </div>
  );
}
