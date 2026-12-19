import Link from "next/link";

import {
  ROUND_SUMMARY_STEP,
  roundStepKey,
  type RoundCompletionFact,
  type RoundStepState,
  type RoundStepStatus,
} from "../domain/round-steps";
import { formatRoundDate, roundLockedLabel, roundSkipDescription, roundStepStatusLabel } from "./round-labels";
import { RoundStateIcon } from "./round-state-icon";

type StepCode = string;

/** PATIENT reads its own steps ("คุณ"); CAREGIVER reads a patient's steps; both see who closes the round. */
export type RoundStepTimelineAudience = "STAFF" | "PATIENT" | "CAREGIVER";

const BY_PATIENT_LABELS: Readonly<Record<RoundStepTimelineAudience, string>> = {
  STAFF: "ผู้ป่วยบันทึกเอง",
  PATIENT: "คุณบันทึกแล้ว",
  CAREGIVER: "ผู้ป่วยบันทึกเอง",
};

type RoundStepTimelineProps = {
  steps: readonly RoundStepState[];
  audience?: RoundStepTimelineAudience;
  roundNumber: number;
  currentStep?: StepCode;
  completion: RoundCompletionFact | null;
  locked: boolean;
  hrefForStep?: (code: StepCode) => string;
  /** Static mode only (never nested in a step link): rendered in the step row below its meta line. */
  renderStepAction?: (step: RoundStepState) => React.ReactNode;
};

export function RoundStepTimeline({
  steps, roundNumber, currentStep, completion, locked, hrefForStep, renderStepAction, audience = "STAFF",
}: RoundStepTimelineProps): React.JSX.Element {
  const stepAction = hrefForStep ? undefined : renderStepAction;
  const summaryStatus: RoundStepStatus = completion ? "DONE" : locked ? "LOCKED" : "TODO";
  const nodes = [
    ...steps.map((step) => ({
      step,
      code: roundStepKey(step),
      label: step.label,
      origin: step.origin,
      byPatient: step.evidence?.byPatient,
      status: step.status,
      statusLabel: roundStepStatusLabel(step),
      meta: step.status === "DONE"
        ? `${formatRoundDate(step.evidence?.at ?? null)}${step.evidence?.byDisplayName != null ? ` · ${step.evidence.byDisplayName}` : ""}`
        : step.status === "SKIPPED"
          ? `เหตุผลที่ข้าม: ${roundSkipDescription(step) ?? "ไม่ระบุเหตุผล"} · ${formatRoundDate(step.skip?.at ?? null)}`
          : step.status === "LOCKED" ? roundLockedLabel(roundNumber)
            // The status line already says "ยังไม่ได้บันทึก"; patients and caregivers get no second copy of it.
            : audience === "STAFF" ? "ยังไม่ได้บันทึก" : null,
    })),
    {
      step: null,
      origin: undefined,
      byPatient: false,
      code: ROUND_SUMMARY_STEP,
      label: `สรุปและจบบริการครั้งที่ ${roundNumber}`,
      status: summaryStatus,
      statusLabel: completion ? "บันทึกแล้ว" : locked ? "ยังเปิดไม่ได้" : "ยังไม่ได้บันทึก",
      meta: completion
        ? `${formatRoundDate(completion.completedAt)}${completion.completedByDisplayName != null ? ` · ${completion.completedByDisplayName}` : ""}`
        : locked ? roundLockedLabel(roundNumber) : audience === "STAFF" ? "ยังไม่ได้บันทึก" : "เจ้าหน้าที่/อสม. จะสรุปให้",
    },
  ];

  return (
    <ol aria-label="ขั้นตอนของครั้งนี้" className="min-w-0">
      {nodes.map((node, index) => {
        const resolved = node.status === "DONE" || node.status === "SKIPPED";
        const current = node.code === currentStep;
        const className = `relative flex min-h-11 min-w-0 gap-3 rounded-control p-2 text-sm ${current ? "bg-brand-soft ring-1 ring-brand" : ""}`;
        const action = node.step && stepAction ? stepAction(node.step) : null;
        // A step action may hold block content (a form), so its body is a div; without one the markup is unchanged.
        const Body = stepAction ? "div" : "span";
        const content = (
          <>
            <span className={`relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full border bg-surface font-semibold ${resolved ? "border-brand text-brand-strong" : "border-border-strong text-text"}`}>
              {index + 1}
            </span>
            <Body className="min-w-0 flex-1 break-words pb-3">
              <span className="block font-semibold text-text">{node.label}</span>
              {node.origin ? <span className="block text-sm leading-5 text-text-muted">{node.origin === "GUIDELINE" ? "ตามแนวทาง" : "เพิ่มเอง"}</span> : null}
              {node.byPatient ? <span className="block text-sm leading-5 text-brand-strong">{BY_PATIENT_LABELS[audience]}</span> : null}
              <span className={`mt-1 flex items-center gap-1 ${node.status === "DONE" ? "text-success" : node.status === "SKIPPED" ? "text-warning" : "text-text-muted"}`}>
                <RoundStateIcon status={node.status} />{node.statusLabel}
              </span>
              {node.meta === null ? null : <span className="mt-1 block text-sm leading-5 text-text-subtle">{node.meta}</span>}
              {action}
            </Body>
          </>
        );

        return (
          <li className="relative" key={node.code}>
            {index < nodes.length - 1 ? (
              <span aria-hidden="true" className={`pointer-events-none absolute -bottom-2 left-6 top-10 z-10 w-px ${resolved ? "bg-brand" : "bg-border"}`} />
            ) : null}
            {hrefForStep ? (
              <Link aria-current={current ? "step" : undefined} className={`${className} hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2`} href={hrefForStep(node.code)}>
                {content}
              </Link>
            ) : <div className={className}>{content}</div>}
          </li>
        );
      })}
    </ol>
  );
}
