import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import Link from "next/link";

import { decidePatientOsmAssignmentPolicy } from "@/modules/patient-assignment/policies/patient-osm-assignment-policy";
import { decideAccountRecoveryIssuePolicy } from "@/modules/account-security/policies/account-recovery-policy";
import { hasPatientActivationHospitalScope } from "@/modules/patient-activation/policies/patient-activation-policy";
import { getPatientActivationCandidateForRelationship } from "@/modules/patient-activation/services/patient-activation-query-service";
import type { PatientActivationCandidate } from "@/modules/patient-activation/services/patient-activation-query-service";
import { HorizontalTabNav } from "@/components/ui/horizontal-tab-nav";
import { PageHeader } from "@/components/ui/page-header";
import { Panel, PANEL_COMPACT_BELOW_LG_CLASS_NAME } from "@/components/ui/panel";
import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { getPatientClassificationLabel } from "@/modules/patient-classification/presentation/patient-classification-labels";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { getPatientBaselineNavigationState } from "@/modules/patient-baseline/services/patient-baseline-query-service";
import type { PatientBaselineNavigationState } from "@/modules/patient-baseline/services/patient-baseline-query-service";
import {
  getPatientDirectoryDetail,
  getPatientResponsibleOsm,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import type {
  PatientDirectoryDetail,
  PatientDirectorySummary,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import { hasDirectHospitalPatientReadScope } from "@/modules/patient-directory/policies/patient-directory-policy";
import { getPatientClassificationPageContext } from "@/modules/patient-classification/services/patient-classification-query-service";
import type { PatientClassificationPageContext } from "@/modules/patient-classification/services/patient-classification-query-service";
import { getPatientProgramPageContext } from "@/modules/patient-program/services/patient-program-query-service";
import type { PatientProgramProjection } from "@/modules/patient-program/services/patient-program-query-service";
import { getProgramRoundsOverview } from "@/modules/patient-program-rounds/services/round-query-service";
import type { ProgramRoundsOverview } from "@/modules/patient-program-rounds/services/round-query-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ForbiddenError, InfrastructureError, NotFoundError, UnauthenticatedError } from "@/shared/errors/application-error";

import { PatientHealthHistorySection } from "./patient-health-history-section";
import { PatientSelfMeasurementSection } from "./patient-self-measurement-section";
import { PatientProfileView } from "./patient-profile-view";
import { PatientAccountRecoveryPanel } from "./account-recovery-panel";
import { PatientClassificationView } from "./patient-classification-view";
import { CompletedPatientPrograms, PatientProgramView } from "./programs/patient-program-view";
import { PatientProgramOpenControl } from "./programs/program-mutation-controls";
import { resolvePatientCareNextStep } from "@/modules/care-tracking/domain/care-next-step";
import { PatientResponsibleOsmSection, type PatientResponsibleOsmSectionState } from "./patient-responsible-osm-section";

export const metadata: Metadata = {
  title: "รายละเอียดผู้ป่วย",
};

type PatientDetailTab = "overview" | "history" | "profile" | "manage";

type PatientDetailPageProps = {
  params: Promise<{ relationshipId: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

const patientTabs: readonly { id: PatientDetailTab; label: string }[] = [
  { id: "overview", label: "ภาพรวม" },
  { id: "history", label: "ประวัติ" },
  { id: "profile", label: "ข้อมูลผู้ป่วย" },
  { id: "manage", label: "จัดการ" },
];

async function resolveActor(): Promise<ActorContext> {
  try {
    return await getRequestApplicationActor();
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) {
      redirect("/login");
    }

    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }
}

function resolveTab(value: unknown, canManage: boolean): PatientDetailTab {
  if (value === "history" || value === "profile" || value === "overview") {
    return value;
  }

  return value === "manage" && canManage ? "manage" : "overview";
}

function patientTabHref(relationshipId: string, tab: PatientDetailTab, cursor?: string): string {
  const query = new URLSearchParams({ tab });
  if (cursor) query.set("selfMeasurementCursor", cursor);
  return `/app/patients/${encodeURIComponent(relationshipId)}?${query.toString()}`;
}

function formatDateOnly(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(value);
}

function programStatusLabel(program: PatientProgramProjection | null): string {
  if (!program) return "ยังไม่มีโปรแกรม";
  return program.status === "ACTIVE" ? "กำลังดำเนินการ" : "เสร็จสิ้นแล้ว";
}

function programStatusVariant(program: PatientProgramProjection | null): StatusVariant {
  if (!program) return "neutral";
  return program.status === "ACTIVE" ? "success" : "neutral";
}

function roundProgressLabel(
  program: PatientProgramProjection | null,
  overview: ProgramRoundsOverview | null,
  roundsError: boolean,
): string {
  if (!program) return "ยังไม่มีรอบบริการ";
  if (roundsError || !overview || overview.patientProgramId !== program.programId) {
    return "โหลดความคืบหน้าไม่ได้";
  }

  if (overview.rounds.length !== 6) return "ข้อมูลรอบไม่ครบ";
  const completedRounds = overview.rounds.filter((round) => round.state === "COMPLETED").length;
  return `จัดบริการแล้ว ${completedRounds}/6`;
}

function roundProgressVariant(
  program: PatientProgramProjection | null,
  overview: ProgramRoundsOverview | null,
  roundsError: boolean,
): StatusVariant {
  if (!program) return "neutral";
  if (roundsError || !overview || overview.patientProgramId !== program.programId) return "warning";
  return "info";
}

function PatientSummary({
  classification,
  latestProgram,
  patient,
  roundsError,
  roundsOverview,
}: {
  classification: PatientClassificationPageContext["current"];
  latestProgram: PatientProgramProjection | null;
  patient: PatientDirectoryDetail | PatientDirectorySummary;
  roundsError: boolean;
  roundsOverview: ProgramRoundsOverview | null;
}): React.JSX.Element {
  return (
    // Below lg: 2 columns with HN and โรงพยาบาล first; each status badge keeps its <dt> label.
    <Panel aria-label="ข้อมูลสรุปผู้ป่วย" className={`mt-6 max-lg:mt-4 ${PANEL_COMPACT_BELOW_LG_CLASS_NAME}`}>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-3 lg:gap-x-4 lg:gap-y-4 xl:grid-cols-5">
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted lg:text-sm">HN</dt>
          <dd className="mt-1 break-words font-semibold text-text">{patient.hospitalNumber ?? "ไม่ระบุ"}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted lg:text-sm">โรงพยาบาล</dt>
          <dd className="mt-1 break-words font-semibold text-text">{patient.hospital.name}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted lg:text-sm">สถานะผู้ป่วย</dt>
          <dd className="mt-1"><StatusBadge variant={classification ? "info" : "neutral"}>{getPatientClassificationLabel(classification?.classification)}</StatusBadge></dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted lg:text-sm">สถานะโปรแกรม</dt>
          <dd className="mt-1"><StatusBadge variant={programStatusVariant(latestProgram)}>{programStatusLabel(latestProgram)}</StatusBadge></dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs font-semibold text-text-muted lg:text-sm">ความคืบหน้ารอบ</dt>
          <dd className="mt-1"><StatusBadge variant={roundProgressVariant(latestProgram, roundsOverview, roundsError)}>{roundProgressLabel(latestProgram, roundsOverview, roundsError)}</StatusBadge></dd>
        </div>
      </dl>
    </Panel>
  );
}

function PatientActivationStatusPanel({
  candidate,
  relationshipId,
  hospitalId,
  loadFailed,
  canIssueRecovery,
}: {
  candidate: PatientActivationCandidate | null;
  relationshipId: string;
  hospitalId: string;
  loadFailed: boolean;
  canIssueRecovery: boolean;
}): React.JSX.Element {
  if (loadFailed) {
    return (
      <Alert role="alert" variant="warning">
        <p className="font-semibold">โหลดสถานะบัญชีไม่สำเร็จ</p>
        <p className="mt-1">ขณะนี้ยังยืนยันสถานะการเปิดใช้งานไม่ได้ กรุณาลองใหม่ภายหลัง</p>
      </Alert>
    );
  }
  if (!candidate) {
    return (
      <Alert role="status" variant="warning">
        <p className="font-semibold">ไม่พบข้อมูลผู้ป่วยที่พร้อมให้จัดการบัญชี</p>
        <p className="mt-1">ตรวจสอบสถานะบัญชีผู้ป่วยและโรงพยาบาลก่อนดำเนินการ</p>
      </Alert>
    );
  }

  const accountLabel = candidate.accountStatus === "ACTIVE"
    ? "บัญชีใช้งานได้"
    : candidate.accountStatus === "PROVISIONED"
      ? "ยังไม่เปิดใช้งาน"
      : candidate.accountStatus === "SUSPENDED"
        ? "บัญชีถูกระงับ"
        : "ต้องตรวจสอบสถานะ";
  const activationLabel = {
    ACTIVE: "เปิดใช้งานแล้ว",
    NOT_ISSUED: "ยังไม่ได้ออกลิงก์",
    ISSUED: "ออกลิงก์แล้ว",
    IN_PROGRESS: "กำลังเปิดใช้งาน",
    EXPIRED: "ลิงก์หมดอายุ",
    RECONCILIATION_REQUIRED: "ต้องตรวจสอบบัญชีก่อนดำเนินการ",
  }[candidate.activationStatus];
  const statusVariant: StatusVariant = candidate.activationStatus === "ACTIVE"
    ? "success"
    : candidate.activationStatus === "RECONCILIATION_REQUIRED" || candidate.accountStatus === "SUSPENDED"
      ? "warning"
      : candidate.activationStatus === "IN_PROGRESS" || candidate.activationStatus === "ISSUED"
        ? "info"
        : "neutral";
  const activationHref = `/app/patients/activation?hospitalId=${encodeURIComponent(hospitalId)}&relationshipId=${encodeURIComponent(relationshipId)}`;

  return (
    <Panel aria-labelledby="patient-activation-status-heading" className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-text" id="patient-activation-status-heading">บัญชีผู้ป่วย</h3>
        </div>
        <StatusBadge variant={statusVariant}>{activationLabel}</StatusBadge>
      </div>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-text-muted">สถานะบัญชี</dt>
          <dd className="mt-1 font-semibold text-text">{accountLabel}</dd>
        </div>
        {candidate.activationExpiresAt ? (
          <div>
            <dt className="text-text-muted">ลิงก์หมดอายุ</dt>
            <dd className="mt-1 font-semibold text-text">{new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(candidate.activationExpiresAt)}</dd>
          </div>
        ) : null}
      </dl>
      {candidate.activationStatus === "ACTIVE" ? (
        <p className="mt-4 text-sm leading-6 text-text-muted">บัญชีนี้เปิดใช้งานแล้ว</p>
      ) : candidate.accountStatus === "SUSPENDED" ? (
        <p className="mt-4 text-sm leading-6 text-text-muted">
          บัญชีถูกระงับ การเปิดใช้งานใหม่ไม่พร้อมใช้
          {canIssueRecovery ? " หากต้องการกู้คืนบัญชี ให้ใช้ขั้นตอนยืนยันตัวตนด้านล่าง" : " กรุณาติดต่อแอดมินโรงพยาบาลนี้"}
        </p>
      ) : candidate.activationStatus === "RECONCILIATION_REQUIRED" ? (
        <p className="mt-4 text-sm leading-6 text-text-muted">ต้องตรวจสอบข้อมูลบัญชีก่อนออกลิงก์เปิดใช้งาน</p>
      ) : candidate.activationStatus === "IN_PROGRESS" ? (
        <p className="mt-4 text-sm leading-6 text-text-muted">ผู้ป่วยเริ่มเปิดใช้งานบัญชีแล้ว กรุณารอให้ขั้นตอนเสร็จสิ้น</p>
      ) : null}
      {candidate.activationMayBeIssued ? (
        <Link className={`${buttonClassName({ variant: "secondary" })} mt-4`} href={activationHref} prefetch={false}>
          {candidate.activationStatus === "NOT_ISSUED" ? "ออกลิงก์เปิดใช้งาน" : "ออกหรือส่งลิงก์ใหม่"}
        </Link>
      ) : null}
    </Panel>
  );
}

function PatientNextStepPanel({
  canOpenProgram,
  nextStep,
  patientName,
  relationshipId,
}: {
  canOpenProgram: boolean;
  /** Never called for READ_ONLY or PROGRAM_NOT_MANAGEABLE: the page omits the card (COPY-DISTILL R5). */
  nextStep: ReturnType<typeof resolvePatientCareNextStep>;
  patientName: string;
  relationshipId: string;
}): React.JSX.Element {
  let description: string;
  switch (nextStep.type) {
    case "NONE":
      description = "ไม่มีรายการที่ต้องทำต่อ";
      break;
    case "BASELINE":
      description = "แนะนำให้บันทึกข้อมูลตั้งต้นก่อนเปิดโปรแกรม";
      break;
    case "OPEN_PROGRAM":
      description = "พร้อมเปิดโปรแกรม";
      break;
    case "ROUND":
      description = nextStep.state === "IN_PROGRESS"
        ? `ครั้งที่ ${nextStep.roundNumber} ยังไม่จบ`
        : `ถึงครั้งที่ ${nextStep.roundNumber}`;
      break;
    case "AFTER":
      description = "จบครบทุกครั้งแล้ว บันทึก After";
      break;
    case "PROGRAM":
      description = "บันทึก After แล้ว จบโปรแกรมได้";
      break;
    case "ROUNDS_OVERVIEW":
      // ROUNDS_OVERVIEW covers a failed load, fewer than 6 completed rounds, and a locked After: one sentence true for all.
      description = "เปิดภาพรวมการจัดบริการเพื่อดูขั้นตอนถัดไป";
      break;
  }

  const patientPath = `/app/patients/${encodeURIComponent(relationshipId)}`;
  const programPath = "programId" in nextStep
    ? `${patientPath}/programs/${encodeURIComponent(nextStep.programId)}`
    : null;

  return (
    <Panel aria-labelledby="patient-next-step-heading" className={`mt-5 ${PANEL_COMPACT_BELOW_LG_CLASS_NAME}`}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-text" id="patient-next-step-heading">ขั้นตอนถัดไป</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-text-muted">{description}</p>
        </div>
        {/* Below lg every action is full width, the BASELINE secondary control under the primary one. The open
            control is a form, so it is widened from here (its button) rather than rendered again. */}
        <div className="flex shrink-0 flex-col items-stretch gap-3 lg:flex-row lg:flex-wrap lg:items-center max-lg:[&_form_button]:w-full">
          {nextStep.type === "BASELINE" ? (
            <>
              <Link
                aria-label={`บันทึกข้อมูลตั้งต้นให้${patientName}`}
                className={buttonClassName({ variant: "primary" })}
                href={`${patientPath}/baseline`}
                prefetch={false}
              >
                บันทึกข้อมูลตั้งต้น
              </Link>
              {canOpenProgram ? (
                <PatientProgramOpenControl
                  label="เปิดโปรแกรมโดยไม่บันทึกข้อมูลตั้งต้น"
                  relationshipId={relationshipId}
                  variant="secondary"
                />
              ) : null}
            </>
          ) : null}
          {nextStep.type === "OPEN_PROGRAM" ? (
            <PatientProgramOpenControl relationshipId={relationshipId} variant="primary" />
          ) : null}
          {nextStep.type === "ROUND" ? (
            <Link
              aria-label={`${nextStep.state === "IN_PROGRESS" ? "ทำต่อ" : "เริ่ม"}การจัดบริการครั้งที่ ${nextStep.roundNumber} สำหรับ${patientName}`}
              className={buttonClassName({ variant: "primary" })}
              href={`${programPath}/rounds/${nextStep.roundNumber}`}
              prefetch={false}
            >
              {nextStep.state === "IN_PROGRESS" ? "ทำต่อ" : "เริ่ม"}ครั้งที่ {nextStep.roundNumber}
            </Link>
          ) : null}
          {nextStep.type === "AFTER" ? (
            <Link className={buttonClassName({ variant: "primary" })} href={`${programPath}#program-final`} prefetch={false}>
              บันทึก After
            </Link>
          ) : null}
          {nextStep.type === "PROGRAM" ? (
            <Link className={buttonClassName({ variant: "primary" })} href={programPath ?? patientPath} prefetch={false}>
              ไปยังโปรแกรมเพื่อจบโปรแกรม
            </Link>
          ) : null}
          {nextStep.type === "ROUNDS_OVERVIEW" ? (
            <Link className={buttonClassName({ variant: "primary" })} href={`${programPath}/rounds`} prefetch={false}>
              ดูการจัดบริการทั้งหมด
            </Link>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

/**
 * Below lg a history destination is one row: the <li> is the positioning box and the link's ::after covers it
 * (the M4b-2 medications pattern), title left, link text and chevron right.
 */
const HISTORY_ROW_CLASS_NAME =
  "max-lg:relative max-lg:flex max-lg:min-h-14 max-lg:flex-row max-lg:items-center max-lg:justify-between max-lg:gap-3 max-lg:py-2";
const HISTORY_LINK_CLASS_NAME =
  "inline-flex min-h-11 items-center font-semibold text-brand-strong underline underline-offset-4 focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring max-lg:gap-1 max-lg:text-right max-lg:text-sm max-lg:no-underline max-lg:after:absolute max-lg:after:inset-0";

function HistoryRowChevron(): React.JSX.Element {
  return (
    <span aria-hidden="true" className="shrink-0 text-text-muted lg:hidden">
      <ChevronGlyph direction="right" />
    </span>
  );
}

function HistoryTab({
  baseline,
  programs,
  relationshipId,
}: {
  baseline: PatientBaselineNavigationState;
  programs: PatientProgramProjection[];
  relationshipId: string;
}): React.JSX.Element {
  const active = programs.find((program) => program.status === "ACTIVE") ?? null;
  const patientPath = `/app/patients/${encodeURIComponent(relationshipId)}`;
  const simpleDestinations = [
    { label: "นัดหมาย", href: `${patientPath}/appointments`, action: "ดูนัดหมาย" },
    { label: "การคัดกรอง/ประเมิน", href: `${patientPath}/screenings`, action: "ดูประวัติการประเมิน" },
    { label: "แผนสุขภาพ", href: `${patientPath}/goals`, action: "ดูแผนสุขภาพ" },
    { label: "การติดตามผล", href: `${patientPath}/followups`, action: "ดูการติดตามผล" },
    { label: "หลักฐาน/รูปภาพ", href: `${patientPath}/evidence`, action: "ดูหลักฐาน" },
  ] as const;

  return (
    <section aria-labelledby="patient-history-heading" className="scroll-mt-24" id="patient-history" tabIndex={-1}>
      <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
        <h2 className="text-xl font-semibold text-text" id="patient-history-heading">ประวัติและรายการที่เกี่ยวข้อง</h2>
        <ol className="mt-4 divide-y divide-border border-y border-border">
          <li className={active ? `py-4 ${HISTORY_ROW_CLASS_NAME}` : "py-4"}>
            <h3 className="font-semibold text-text max-lg:shrink-0">การจัดบริการ</h3>
            {active ? (
              <Link className={`mt-1 ${HISTORY_LINK_CLASS_NAME} max-lg:mt-0`} href={`${patientPath}/programs/${encodeURIComponent(active.programId)}/rounds`} prefetch={false}>
                ดูการจัดบริการของโปรแกรมปัจจุบัน
                <HistoryRowChevron />
              </Link>
            ) : (
              <p className="mt-1 text-sm leading-6 text-text-muted">ไม่มีโปรแกรมที่กำลังดำเนินการ</p>
            )}
          </li>
          <li className="py-4">
            <h3 className="font-semibold text-text">โปรแกรมที่จบแล้ว</h3>
            <CompletedPatientPrograms programs={programs} relationshipId={relationshipId} />
          </li>
          {simpleDestinations.map((destination) => (
            <li className={`flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between ${HISTORY_ROW_CLASS_NAME}`} key={destination.label}>
              <h3 className="font-semibold text-text max-lg:shrink-0">{destination.label}</h3>
              <Link className={HISTORY_LINK_CLASS_NAME} href={destination.href} prefetch={false}>
                {destination.action}
                <HistoryRowChevron />
              </Link>
            </li>
          ))}
          {baseline.baseline ? (
            <li className={`flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between ${HISTORY_ROW_CLASS_NAME}`}>
              <div>
                <h3 className="font-semibold text-text">ข้อมูลตั้งต้น</h3>
                <p className="text-sm text-text-muted">บันทึกเมื่อ {formatDateOnly(baseline.baseline.recordedOn)}</p>
              </div>
              <Link className={HISTORY_LINK_CLASS_NAME} href={`${patientPath}/baseline`} prefetch={false}>
                ดูข้อมูลตั้งต้น
                <HistoryRowChevron />
              </Link>
            </li>
          ) : null}
        </ol>
      </Panel>
    </section>
  );
}

export default async function PatientDetailPage({
  params,
  searchParams,
}: PatientDetailPageProps): Promise<React.JSX.Element> {
  await connection();
  const { relationshipId } = await params;
  if (relationshipId === "access-requests") {
    notFound();
  }

  const actor = await resolveActor();
  const query = searchParams ? await searchParams : {};
  const requestedTab = typeof query.tab === "string" ? query.tab : undefined;
  const selfMeasurementCursor = typeof query.selfMeasurementCursor === "string"
    ? query.selfMeasurementCursor
    : undefined;
  let patient: PatientDirectoryDetail | PatientDirectorySummary;

  try {
    patient = await getPatientDirectoryDetail(
      actor,
      relationshipId,
      {},
      { includeProfile: requestedTab === "profile" },
    );
  } catch (error: unknown) {
    if (error instanceof NotFoundError) {
      notFound();
    }

    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }

  const canManageAssignment = decidePatientOsmAssignmentPolicy({
    actor,
    capability: "patient:assign-osm",
    targetHospitalId: patient.hospital.id,
  }).allowed;
  const canIssueAccountRecovery = decideAccountRecoveryIssuePolicy(actor, patient.hospital.id).allowed;
  const canManageActivation = hasPatientActivationHospitalScope(actor, patient.hospital.id);
  const hasManagementTab = canManageAssignment || canIssueAccountRecovery || canManageActivation;
  const tab = resolveTab(query.tab, hasManagementTab);
  let activationCandidate: PatientActivationCandidate | null = null;
  let activationLoadFailed = false;
  if (canManageActivation && tab === "manage") {
    try {
      activationCandidate = await getPatientActivationCandidateForRelationship(actor, {
        targetHospitalId: patient.hospital.id,
        patientHospitalRelationshipId: patient.patientHospitalRelationshipId,
      });
    } catch (error: unknown) {
      if (error instanceof NotFoundError) notFound();
      if (error instanceof ForbiddenError) redirect("/app");
      if (error instanceof InfrastructureError) activationLoadFailed = true;
      else throw error;
    }
  }
  const hasHospitalDirectoryAccess = hasDirectHospitalPatientReadScope(actor, patient.hospital.id);
  const isNetworkRead = patient.access === "NETWORK";
  const backLabel = hasHospitalDirectoryAccess
    ? "รายชื่อผู้ป่วยของโรงพยาบาล"
    : isNetworkRead ? "รายชื่อผู้ป่วยของลูกข่าย" : "ผู้ป่วยที่รับผิดชอบ";
  const backHref = hasHospitalDirectoryAccess || isNetworkRead
    ? `/app/patients?hospitalId=${encodeURIComponent(patient.hospital.id)}`
    : "/app/patients/assigned";
  const responsibleOsmStatePromise: Promise<PatientResponsibleOsmSectionState | null> = tab !== "overview"
    ? Promise.resolve(null)
    : isNetworkRead
      ? Promise.resolve({ status: "NETWORK_RESTRICTED" })
      : getPatientResponsibleOsm(actor, {
        hospitalId: patient.hospital.id,
        patientHospitalRelationshipId: patient.patientHospitalRelationshipId,
      }).catch((error: unknown) => {
        if (error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof InfrastructureError) {
          return { status: "ERROR" } as const;
        }

        throw error;
      });

  const [classificationContext, baselineNavigation, programContext, responsibleOsmState] = await Promise.all([
    getPatientClassificationPageContext(actor, relationshipId, undefined, { includeHistory: tab === "profile" })
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) notFound();
        if (error instanceof ForbiddenError) redirect("/app");
        throw error;
      }),
    getPatientBaselineNavigationState(actor, relationshipId)
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) notFound();
        if (error instanceof ForbiddenError) redirect("/app");
        throw error;
      }),
    getPatientProgramPageContext(actor, relationshipId, undefined, { includeHistory: tab === "history" })
      .catch((error: unknown) => {
        if (error instanceof NotFoundError) notFound();
        if (error instanceof ForbiddenError) redirect("/app");
        throw error;
      }),
    responsibleOsmStatePromise,
  ]);

  const latestProgram = programContext.active ?? programContext.latest ?? programContext.history[0] ?? null;
  let roundsOverview: ProgramRoundsOverview | null = null;
  let roundsError = false;
  if (latestProgram) {
    try {
      const loadedOverview = await getProgramRoundsOverview(actor, relationshipId, latestProgram.programId);
      if (loadedOverview.patientProgramId === latestProgram.programId) {
        roundsOverview = loadedOverview;
      } else {
        roundsError = true;
      }
    } catch (error: unknown) {
      if (error instanceof NotFoundError || error instanceof ForbiddenError || error instanceof InfrastructureError) {
        roundsError = true;
      } else {
        throw error;
      }
    }
  }

  const nextStep = resolvePatientCareNextStep({
    access: patient.access,
    baselineExists: Boolean(baselineNavigation.baseline),
    canCreateBaseline: baselineNavigation.canCreate,
    activeProgram: programContext.active
      ? { programId: programContext.active.programId, canManage: programContext.canManage }
      : null,
    canOpenProgram: programContext.canOpen,
    roundsOverview: programContext.active && roundsOverview?.patientProgramId === programContext.active.programId
      ? roundsOverview
      : null,
  });

  const visibleTabs = patientTabs.filter(({ id }) => id !== "manage" || hasManagementTab);

  return (
    <div className="content-detail">
      <PageHeader
        breadcrumbs={[
          { href: backHref, label: backLabel },
          { label: "รายละเอียดผู้ป่วย" },
        ]}
        context={isNetworkRead ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-header-muted">
            <StatusBadge variant="neutral">ดูอย่างเดียว</StatusBadge>
            <span className="break-words">{patient.hospital.name} · การเปิดดูถูกบันทึก</span>
          </p>
        ) : undefined}
        title={patient.displayName}
        titleIsPersonName
      />

      <PatientSummary
        classification={classificationContext.current}
        latestProgram={latestProgram}
        patient={patient}
        roundsError={roundsError}
        roundsOverview={roundsOverview}
      />

      {/* COPY-DISTILL R5: an actor who cannot act gets no next-step card, not a permission sentence. */}
      {isNetworkRead || (nextStep.type === "NONE" && nextStep.reason !== "NO_ACTION") ? null : (
        <PatientNextStepPanel
          canOpenProgram={programContext.canOpen}
          nextStep={nextStep}
          patientName={patient.displayName}
          relationshipId={patient.patientHospitalRelationshipId}
        />
      )}

      <HorizontalTabNav className="mt-6 overflow-x-auto border-b border-border" label="แท็บรายละเอียดผู้ป่วย">
        <ul className="flex min-w-max gap-2">
          {visibleTabs.map(({ id, label }) => (
            <li key={id}>
              <Link
                aria-current={tab === id ? "page" : undefined}
                className={`inline-flex min-h-12 items-center border-b-2 px-4 text-sm font-semibold max-lg:px-3 ${tab === id ? "border-action-primary text-brand-strong" : "border-transparent text-text-muted hover:text-text"}`}
                href={patientTabHref(patient.patientHospitalRelationshipId, id)}
                prefetch={false}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </HorizontalTabNav>

      <div className="pt-6">
        {tab === "overview" ? (
          <>
            {responsibleOsmState ? (
              <PatientResponsibleOsmSection
                canManageAssignment={canManageAssignment}
                relationshipId={patient.patientHospitalRelationshipId}
                state={responsibleOsmState}
              />
            ) : null}
            <PatientProgramView
              baseline={baselineNavigation}
              context={programContext}
              overview={roundsOverview?.patientProgramId === programContext.active?.programId ? roundsOverview : null}
              roundsError={roundsError}
            />
          </>
        ) : null}

        {tab === "history" ? (
          <HistoryTab
            baseline={baselineNavigation}
            programs={programContext.history}
            relationshipId={patient.patientHospitalRelationshipId}
          />
        ) : null}

        {tab === "profile" ? (
          <section aria-label="ข้อมูลผู้ป่วยและประวัติสุขภาพ" className="space-y-6">
            {"profile" in patient ? (
              <PatientProfileView profile={patient.profile} profileSource={patient.profileSource} />
            ) : (
              <Alert role="alert" variant="warning">โหลดข้อมูลโปรไฟล์ไม่สำเร็จ ลองเปิดแท็บข้อมูลผู้ป่วยอีกครั้ง</Alert>
            )}
            <PatientHealthHistorySection actor={actor} relationshipId={relationshipId} />
            <p className="rounded-control bg-info-soft px-4 py-3 text-sm leading-6 text-info">
              สถานะนี้ใช้ร่วมกันทุกโรงพยาบาลที่ดูแลผู้ป่วยรายนี้
            </p>
            <PatientClassificationView context={classificationContext} />
            <PatientSelfMeasurementSection actor={actor} cursor={selfMeasurementCursor} relationshipId={relationshipId} />
            {hasHospitalDirectoryAccess ? (
              <Link
                className={buttonClassName({ variant: "secondary", className: "max-lg:w-full" })}
                href={`/app/patients/${encodeURIComponent(patient.patientHospitalRelationshipId)}/profile`}
                prefetch={false}
              >
                แก้ไขข้อมูลโปรไฟล์และประวัติสุขภาพ
              </Link>
            ) : null}
          </section>
        ) : null}

        {tab === "manage" ? (
          <section aria-labelledby="patient-management-heading" className="space-y-6">
            <h2 className="text-xl font-semibold text-text" id="patient-management-heading">จัดการผู้ป่วย</h2>
            {canManageAssignment ? (
              <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
                <h3 className="font-semibold text-text">ผู้รับผิดชอบ</h3>
                <Link
                  className={`${buttonClassName({ variant: "secondary" })} mt-4`}
                  href={`/app/patients/${encodeURIComponent(patient.patientHospitalRelationshipId)}/assignment`}
                  prefetch={false}
                >
                  จัดการผู้รับผิดชอบ
                </Link>
              </Panel>
            ) : null}
            {canManageActivation ? (
              <PatientActivationStatusPanel
                candidate={activationCandidate}
                canIssueRecovery={canIssueAccountRecovery}
                hospitalId={patient.hospital.id}
                loadFailed={activationLoadFailed}
                relationshipId={patient.patientHospitalRelationshipId}
              />
            ) : null}
            {canIssueAccountRecovery ? <PatientAccountRecoveryPanel relationshipId={patient.patientHospitalRelationshipId} /> : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
