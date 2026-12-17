import Link from "next/link";

import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { ENDED_CARE_STAGES } from "@/modules/care-tracking/domain/care-stage";
import { roundStepKey, type RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import { RoundStepTimeline } from "@/modules/patient-program-rounds/presentation/round-step-timeline";
import { RoundStrip } from "@/modules/patient-program-rounds/presentation/round-strip";
import type { ServiceProgress } from "../services/patient-service-progress-query-service";

export type ServicesHubTab = "rounds" | "followups";

/** The patient's services hub on one tab and Hospital; recording returns land here. */
export function serviceProgressHref(relationshipId: string, tab: ServicesHubTab = "rounds"): string {
  return `/app/personal/care?tab=${tab}&relationshipId=${encodeURIComponent(relationshipId)}`;
}

/** Patient-only destinations; the read-only caregiver card passes none and renders plain text. */
export type ServiceProgressLinks = {
  roundHref: (roundNumber: number) => string;
  followupsHref: string;
};

/** PATIENT reads its own card ("คุณ"); CAREGIVER reads a patient's card, read-only. */
export type ServiceProgressViewer = "PATIENT" | "CAREGIVER";

type CurrentRound = NonNullable<ServiceProgress["currentRound"]>;

const SELF_RECORDABLE_LABELS: Readonly<Record<ServiceProgressViewer, string>> = {
  PATIENT: "คุณบันทึกได้",
  CAREGIVER: "ผู้ป่วยบันทึกได้",
};

const STAFF_WILL_DO_LABEL = "เจ้าหน้าที่/อสม. จะทำให้";

const linkClassName = "font-semibold text-brand-strong underline decoration-brand-soft underline-offset-4 hover:text-brand focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

function formatCompletedDate(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" }).format(value);
}

/**
 * The card's counterpart of the staff row's next action: one line, in this order — what the patient can record
 * now, else what staff/อสม. still do, else the round's close. Null while the round has no plan yet.
 */
export function serviceNextLine(round: CurrentRound, viewer: ServiceProgressViewer): string | null {
  if (round.steps.length === 0) return null;
  const recordable = round.selfRecordableStepKeys.length;
  if (recordable > 0) return `ต่อไป: ${SELF_RECORDABLE_LABELS[viewer]} ${recordable} รายการ`;
  const todo = round.steps.filter((step) => step.status === "TODO").length;
  if (todo > 0) return `ต่อไป: รอเจ้าหน้าที่/อสม. ทำ ${todo} รายการ`;
  return `ต่อไป: รอเจ้าหน้าที่/อสม. สรุปและจบครั้งที่ ${round.number}`;
}

/**
 * Same order as the staff care-tracking row: Hospital, stage badge, progress line, "ต่อไป", round strip, then the
 * current round's steps in plan order. Read-only by default; only the SELF server view supplies `renderStepAction`
 * (the link to the step's recording screen) and `links`.
 */
export function ServiceProgressCard({ progress, viewer = "CAREGIVER", links, renderStepAction }: {
  progress: ServiceProgress;
  viewer?: ServiceProgressViewer;
  links?: ServiceProgressLinks;
  renderStepAction?: (step: RoundStepState) => React.ReactNode;
}): React.JSX.Element {
  const round = progress.currentRound;
  const pastRounds = progress.rounds.filter((item) => item.state === "COMPLETED");
  const nextLine = round ? serviceNextLine(round, viewer) : null;
  const selfRecordable = new Set(round?.selfRecordableStepKeys ?? []);

  // Only a TODO step says who does it, and only a step the patient can record now gets the recording link.
  const stepAction = (step: RoundStepState): React.ReactNode => {
    if (step.status !== "TODO") return null;
    const recordable = selfRecordable.has(roundStepKey(step));
    return <>
      <span className="mt-1 block text-xs font-semibold leading-5 text-text-muted" data-step-responsibility="">
        {recordable ? SELF_RECORDABLE_LABELS[viewer] : STAFF_WILL_DO_LABEL}
      </span>
      {recordable ? renderStepAction?.(step) : null}
    </>;
  };

  return <article className="min-w-0 scroll-mt-6" id={`service-${progress.relationshipId}`} aria-labelledby={`service-heading-${progress.relationshipId}`}>
    <Panel>
      <h3 className="break-words text-lg font-semibold text-text" id={`service-heading-${progress.relationshipId}`}>{progress.hospitalName}</h3>
      <p className="sr-only">สถานะการดูแล</p>
      <StatusBadge className="mt-2" variant={ENDED_CARE_STAGES.has(progress.stage) ? "neutral" : "info"}>{progress.stageLabel}</StatusBadge>
      {progress.programId ? <>
        {round ? <>
          <p className="mt-3 font-semibold text-text">ครั้งที่ {round.number} · ทำแล้ว {round.doneItems}/{round.plannedItems} รายการ</p>
          {nextLine ? <p className="mt-1 text-sm text-text" data-service-next="">{nextLine}</p> : null}
        </> : null}
        {/* The pills' 44px hit areas reach into the panel padding so the first pill lines up with the text. */}
        <div className={links ? "mt-2 -mx-2" : "mt-3"}>
          <RoundStrip
            entries={progress.rounds.map(({ number, state }) => ({ roundNumber: number, state }))}
            hrefForRound={links?.roundHref}
            label={`ความคืบหน้าแต่ละครั้งที่ ${progress.hospitalName}`}
          />
        </div>
        {round ? <section className="mt-4 min-w-0 border-t border-border pt-4" aria-label={`ขั้นตอนของครั้งที่ ${round.number}`}>
          {round.steps.length === 0 ? (
            <p className="text-sm text-text-muted">ยังไม่มีรายการในแผน เจ้าหน้าที่/อสม. จะเพิ่มรายการให้</p>
          ) : (
            <div className="-mx-2">
              <RoundStepTimeline
                audience={viewer}
                completion={null}
                locked={false}
                renderStepAction={stepAction}
                roundNumber={round.number}
                steps={round.steps}
              />
            </div>
          )}
          {links && round.number >= 3 && round.followupRecorded ? <p className="mt-4 text-sm text-text">
            ครั้งนี้บันทึกการติดตามแล้ว · <Link className={linkClassName} href={links.followupsHref}>ดูในแท็บการติดตาม</Link>
          </p> : null}
        </section> : null}
        {links && pastRounds.length > 0 ? <section className="mt-6 min-w-0 border-t border-border pt-4">
          <h4 className="font-semibold text-text">ครั้งที่ผ่านมา</h4>
          <ul className="mt-1">
            {pastRounds.map((item) => <li key={item.number}>
              <Link className={`${linkClassName} inline-flex min-h-11 items-center`} href={links.roundHref(item.number)}>
                ครั้งที่ {item.number}{item.completedAt ? ` · เสร็จ ${formatCompletedDate(item.completedAt)}` : ""}
              </Link>
            </li>)}
          </ul>
        </section> : null}
      </> : <p className="mt-3 text-text">{progress.stage === "PROGRAM_COMPLETED" ? "โปรแกรมล่าสุดจบแล้ว" : "ยังไม่เริ่มโปรแกรม เจ้าหน้าที่/อสม. จะนัดหมายครั้งแรก"}</p>}
      {progress.nextAppointment !== undefined ? <p className="mt-6 border-t border-border pt-4 text-sm text-text-muted">
        {progress.nextAppointment ? <>นัดถัดไป · <time dateTime={progress.nextAppointment.scheduledAt.toISOString()}>{new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(progress.nextAppointment.scheduledAt)}</time></> : "ยังไม่มีนัด"}
      </p> : null}
    </Panel>
  </article>;
}
