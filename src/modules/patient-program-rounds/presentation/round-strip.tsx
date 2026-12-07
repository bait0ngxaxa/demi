import Link from "next/link";

import { ScrollRegion } from "@/components/ui/scroll-region";

import type { RoundState, RoundStepStatus } from "../domain/round-steps";
import { RoundStateIcon } from "./round-state-icon";

export type RoundStripEntry = {
  roundNumber: number;
  state: RoundState;
};

export const ROUND_STRIP_STATE_LABELS: Readonly<Record<RoundState, string>> = {
  COMPLETED: "จบแล้ว",
  IN_PROGRESS: "กำลังทำ",
  NOT_STARTED: "ยังไม่เริ่ม",
  LOCKED: "ยังเปิดไม่ได้",
};

/** CT-3: the state is readable without colour or hover (touch devices); the sr-only text stays the name. */
export const ROUND_STRIP_ICON_STATUSES: Readonly<Record<RoundState, RoundStepStatus | null>> = {
  COMPLETED: "DONE",
  IN_PROGRESS: "TODO",
  NOT_STARTED: null,
  LOCKED: "LOCKED",
};

export const ROUND_STRIP_STATE_CLASSES: Readonly<Record<RoundState, string>> = {
  COMPLETED: "border-brand bg-brand text-white",
  IN_PROGRESS: "border-dashed border-brand bg-brand-soft text-brand-strong",
  NOT_STARTED: "border-border-strong bg-surface text-text",
  LOCKED: "border-border bg-surface-muted text-text-subtle",
};

const PILL_CLASS_NAME =
  "flex h-7 min-w-7 items-center justify-center gap-0.5 rounded-full border px-1.5 text-xs font-semibold leading-none [&>svg]:size-3";

function RoundStateGlyph({ state }: { state: RoundState }): React.JSX.Element | null {
  const status = ROUND_STRIP_ICON_STATUSES[state];
  return status === null ? null : <RoundStateIcon status={status} />;
}

function roundStripName(entry: RoundStripEntry): string {
  return `ครั้งที่ ${entry.roundNumber} ${ROUND_STRIP_STATE_LABELS[entry.state]}`;
}

/** The round still to finish: the only opened round that is neither completed nor locked. */
function isCurrentRound(state: RoundState): boolean {
  return state === "IN_PROGRESS" || state === "NOT_STARTED";
}

/**
 * One row per opened round, the same for staff, patient and caregiver: number first, then the state glyph.
 * With `hrefForRound` each unlocked pill is a link with a 44px hit area around the 28px pill; the focus ring is
 * drawn on the pill inside that area, so the scroller never clips it.
 */
export function RoundStrip({ label, entries, hrefForRound }: {
  label: string;
  entries: readonly RoundStripEntry[];
  hrefForRound?: (roundNumber: number) => string;
}): React.JSX.Element | null {
  if (entries.length === 0) return null;

  if (!hrefForRound) {
    return (
      // Below lg the strip stays in one row. ScrollRegion contains the sr-only labels of clipped rounds
      // so their absolute positioning cannot widen the page.
      <ScrollRegion className="max-lg:overflow-x-auto" label={label}>
        <ol aria-label="ความคืบหน้าแต่ละครั้ง" className="flex flex-wrap gap-1.5 max-lg:flex-nowrap max-lg:[&>li]:shrink-0">
          {entries.map((entry) => (
            <li data-round-state={entry.state} key={entry.roundNumber}>
              <span
                aria-hidden="true"
                className={`${PILL_CLASS_NAME} ${ROUND_STRIP_STATE_CLASSES[entry.state]}`}
                title={roundStripName(entry)}
              >
                {entry.roundNumber}
                <RoundStateGlyph state={entry.state} />
              </span>
              <span className="sr-only">{roundStripName(entry)}</span>
            </li>
          ))}
        </ol>
      </ScrollRegion>
    );
  }

  return (
    <ScrollRegion className="max-lg:overflow-x-auto" label={label}>
      <ol aria-label="ความคืบหน้าแต่ละครั้ง" className="flex flex-wrap max-lg:flex-nowrap max-lg:[&>li]:shrink-0">
        {entries.map((entry) => {
          const pill = (
            <span
              aria-hidden="true"
              className={`${PILL_CLASS_NAME} ${ROUND_STRIP_STATE_CLASSES[entry.state]} transition-shadow group-hover:ring-2 group-hover:ring-brand-pale group-focus-visible:ring-4 group-focus-visible:ring-focus-ring motion-reduce:transition-none`}
            >
              {entry.roundNumber}
              <RoundStateGlyph state={entry.state} />
            </span>
          );

          return (
            <li data-round-state={entry.state} key={entry.roundNumber}>
              {entry.state === "LOCKED" ? (
                <span className="flex min-h-11 min-w-11 items-center justify-center" data-round-hit-area="">
                  {pill}
                  <span className="sr-only">{roundStripName(entry)}</span>
                </span>
              ) : (
                <Link
                  aria-current={isCurrentRound(entry.state) ? "step" : undefined}
                  aria-label={roundStripName(entry)}
                  className="group flex min-h-11 min-w-11 items-center justify-center rounded-full focus-visible:outline-none"
                  data-round-hit-area=""
                  href={hrefForRound(entry.roundNumber)}
                >
                  {pill}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </ScrollRegion>
  );
}
