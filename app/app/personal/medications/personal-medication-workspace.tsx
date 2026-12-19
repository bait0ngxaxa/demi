"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { useRetainedDraft } from "@/components/ui/use-retained-draft";
import { MODULE_HEADER_ARTWORK } from "@/components/artwork/workspace-header-artwork";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { SavedRecordActions, SavedRecordCard } from "../saved-record-card";
import type { PersonalMedicationDetailDto, PersonalMedicationDto, PersonalMedicationPage } from "@/modules/medications/domain/personal-medication-definitions";
import type { PersonalMedicationActionState } from "@/modules/medications/transport/action-state";
import type { OwnMedicationLineReminderPreference } from "@/modules/medications/services/medication-line-reminder-preference-service";
import {
  MedicationEditor,
  MedicationStopForm,
  MedicationScheduleEditor,
  MedicationFeedback,
  type MedicationScheduleDraft,
  type MedicationTextDraft,
  type MutationCoordination,
} from "./personal-medication-controls";

type MedicationDialog = "TEXT" | "SCHEDULE" | null;

/** Return focus to the dialog trigger, or to the detail heading once the trigger is gone or locked. */
function focusReturnTarget(trigger: HTMLButtonElement | null): HTMLElement | null {
  return trigger?.isConnected && !trigger.disabled ? trigger : document.getElementById("medication-detail-heading");
}

const TRACKING_LABEL = { ACTIVE: "กำลังติดตาม", STOPPED: "หยุดติดตามแล้ว" } as const;

/** Tracking status in DEMI only; it never describes whether the medicine is actually taken. */
function TrackingBadge({ status }: { status: "ACTIVE" | "STOPPED" }): React.JSX.Element {
  // STOPPED also renders on muted history cards, so its neutral pill needs its own edge to stay legible.
  return <StatusBadge variant={status === "ACTIVE" ? "success" : "neutral"} className={status === "STOPPED" ? "ring-1 ring-inset ring-border-strong" : undefined}>{TRACKING_LABEL[status]}</StatusBadge>;
}

/** Saved daily HH:mm values exactly as recorded (Asia/Bangkok); wraps and scrolls vertically, never horizontally. */
function RecordedTimes({ times, label }: { times: { localTime: string }[]; label: string }): React.JSX.Element {
  if (times.length === 0) return <p className="text-text-muted">ยังไม่ได้บันทึกเวลา</p>;
  return <ul aria-label={label} tabIndex={0} className="flex min-w-0 max-h-96 flex-wrap gap-2 overflow-x-hidden overflow-y-auto rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring">
    {times.map(({ localTime }) => <li key={localTime} className="rounded-control border border-border bg-surface-muted px-3 py-1.5 text-base font-semibold tabular-nums text-text"><time dateTime={localTime}>{localTime}</time></li>)}
  </ul>;
}

/** Recorded name and patient-entered text, read-only. */
function RecordedMedicationText({ item }: { item: PersonalMedicationDto }): React.JSX.Element {
  return <dl className="space-y-3">
    <div><dt className="text-sm text-text-muted">ชื่อยา</dt><dd className="mt-0.5 break-words font-semibold text-text">{item.medicationName}</dd></div>
    <div><dt className="text-sm text-text-muted">ข้อความประกอบที่คุณบันทึก</dt>
      <dd className={`mt-0.5 max-w-prose whitespace-pre-wrap break-words leading-relaxed ${item.instructionText ? "text-text" : "text-text-muted"}`}>{item.instructionText ?? "ไม่ได้บันทึกข้อความประกอบ"}</dd></div>
  </dl>;
}

function needsAttention(state: PersonalMedicationActionState): boolean {
  return state.status === "CONFLICT" || Boolean(state.refreshRequired) || Boolean(state.loginHref);
}

/**
 * Owns mutation authority for the selected ACTIVE medication: one `blocked` flag locks text edit,
 * schedule edit and stop together, and an open dialog cannot be dismissed while its request runs.
 * Fresh detail after a confirmed change remounts this component (key includes `updatedAt`).
 */
function SelectedMedicationForms({ item, onFeedback }: { item: PersonalMedicationDetailDto; onFeedback: (state: PersonalMedicationActionState) => void }): React.JSX.Element {
  const [blocked, setBlocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [dialog, setDialog] = useState<MedicationDialog>(null);
  // A result that still needs the user's attention stays on the page after its dialog closes.
  const [notice, setNotice] = useState<PersonalMedicationActionState | null>(null);
  const textDraft = useRetainedDraft<MedicationTextDraft>();
  const scheduleDraft = useRetainedDraft<MedicationScheduleDraft>();
  const textTrigger = useRef<HTMLButtonElement>(null);
  const scheduleTrigger = useRef<HTMLButtonElement>(null);
  const draftKey = `${item.id}:${item.updatedAt}`;
  const onSubmit = useCallback(() => { setBlocked(true); setSubmitting(true); }, []);
  const onResult = useCallback((state: PersonalMedicationActionState) => {
    setSubmitting(false);
    setBlocked(state.status === "SUCCESS" || state.status === "CONFLICT" || Boolean(state.refreshRequired));
    if (state.status === "SUCCESS") onFeedback(state);
  }, [onFeedback]);
  const coordination: MutationCoordination = { blocked, onSubmit, onResult };
  const { clear: clearTextDraft } = textDraft;
  const { clear: clearScheduleDraft } = scheduleDraft;
  const onDialogResult = useCallback((state: PersonalMedicationActionState) => {
    onResult(state);
    if (state.status === "SUCCESS") {
      clearTextDraft();
      clearScheduleDraft();
      setNotice(null);
      setDialog(null);
    } else {
      setNotice(needsAttention(state) ? state : null);
    }
  }, [clearScheduleDraft, clearTextDraft, onResult]);
  const dialogCoordination: MutationCoordination = { blocked, onSubmit, onResult: onDialogResult };

  function openDialog(next: Exclude<MedicationDialog, null>): void {
    if (blocked || submitting) return;
    setNotice(null);
    setDialog(next);
  }

  function closeDialog(): void {
    if (submitting) return;
    if (dialog === "TEXT") textDraft.retain(draftKey);
    if (dialog === "SCHEDULE") scheduleDraft.retain(draftKey);
    setDialog(null);
  }

  return <>
    <section aria-labelledby="medication-text-heading" className="space-y-3 border-t border-border pt-5">
      <h3 id="medication-text-heading" className="text-lg font-semibold">ข้อมูลที่บันทึกไว้</h3>
      <RecordedMedicationText item={item} />
      <Button ref={textTrigger} variant="secondary" disabled={blocked} onClick={() => openDialog("TEXT")}>แก้ไขชื่อยาและข้อความประกอบ</Button>
    </section>
    <section aria-labelledby="medication-schedule-heading" className="space-y-3 border-t border-border pt-5">
      <h3 id="medication-schedule-heading" className="text-lg font-semibold">เวลาที่ต้องการแจ้งเตือน</h3>
      <RecordedTimes times={item.schedules} label="เวลาที่บันทึกไว้" />
      <Button ref={scheduleTrigger} variant="secondary" disabled={blocked} onClick={() => openDialog("SCHEDULE")}>แก้ไขเวลา</Button>
    </section>
    {notice && dialog === null ? <div role="status"><MedicationFeedback state={notice} /></div> : null}
    <section aria-labelledby="medication-tracking-heading" className="space-y-1 border-t border-border pt-5">
      <h3 id="medication-tracking-heading" className="text-lg font-semibold">การติดตามใน DEMI</h3>
      <MedicationStopForm item={item} coordination={coordination} />
    </section>
    {dialog === "TEXT" ? <ModalDialog
      description={<span className="break-words">{item.medicationName}</span>}
      dismissible={!submitting}
      onRequestClose={closeDialog}
      returnFocusTarget={() => focusReturnTarget(textTrigger.current)}
      title="แก้ไขชื่อยาและข้อความประกอบ"
    >
      <MedicationEditor item={item} coordination={dialogCoordination} initialDraft={textDraft.retained(draftKey)} draftRef={textDraft.draftRef} onCancel={closeDialog} />
    </ModalDialog> : null}
    {dialog === "SCHEDULE" ? <ModalDialog
      description={<span className="break-words">{item.medicationName}</span>}
      dismissible={!submitting}
      onRequestClose={closeDialog}
      returnFocusTarget={() => focusReturnTarget(scheduleTrigger.current)}
      size="fullscreen"
      title="แก้ไขเวลาที่ต้องการแจ้งเตือน"
    >
      <MedicationScheduleEditor item={item} coordination={dialogCoordination} initialDraft={scheduleDraft.retained(draftKey)} draftRef={scheduleDraft.draftRef} onCancel={closeDialog} />
    </ModalDialog> : null}
  </>;
}

/**
 * Below lg the secondary button becomes a right-aligned text link whose ::after covers its card (the card is
 * `max-lg:relative`), so the whole row is one target; from lg it is the plain secondary button.
 */
const detailRowLinkClass = "max-lg:min-h-11 max-lg:justify-end max-lg:gap-1 max-lg:border-0 max-lg:bg-transparent max-lg:px-0 max-lg:py-0 max-lg:font-semibold max-lg:text-brand-strong max-lg:hover:bg-transparent max-lg:after:absolute max-lg:after:inset-0 max-lg:after:rounded-panel";

function MedicationList({ page, status, selectedId }: { page: PersonalMedicationPage; status: "ACTIVE" | "STOPPED"; selectedId?: string }): React.JSX.Element {
  const label = TRACKING_LABEL[status];
  const cursorParam = status === "ACTIVE" ? "activeCursor" : "stoppedCursor";
  return <section aria-label={label} className="space-y-4 max-lg:space-y-3">
    <h2 className="text-xl font-semibold text-text max-lg:text-lg">{label}</h2>
    {page.items.length === 0 ? <EmptyState title={status === "ACTIVE" ? "ยังไม่มีรายการที่กำลังติดตาม" : "ยังไม่มีประวัติหยุดติดตาม"} /> :
      <ul aria-label={`รายการยา${label}`} className="space-y-3 max-lg:space-y-2">{page.items.map((item) => {
        const selected = item.id === selectedId;
        const recordedOn = new Date(status === "ACTIVE" ? item.createdAt : item.stoppedAt ?? item.updatedAt).toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok" });
        // Stopped records are history: flat and muted, never styled like the ACTIVE list. Below lg each card is a
        // compact row whose "ดูรายละเอียด" link covers the whole card (no time chips: the list DTO has no schedules).
        return <SavedRecordCard as="li" className="max-lg:relative" density="compact" key={item.id} tone={status === "STOPPED" ? "history" : "current"} selected={selected}>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <h3 className="min-w-0 break-words text-base font-semibold text-text">{item.medicationName}</h3>
            <TrackingBadge status={status} />
          </div>
          <p className="mt-1 text-sm text-text-muted">{status === "ACTIVE" ? "เพิ่มรายการเมื่อ" : "หยุดติดตามเมื่อ"} {recordedOn}</p>
          {item.instructionText ? <p className="mt-3 line-clamp-3 max-w-prose whitespace-pre-wrap break-words leading-relaxed text-text max-lg:mt-2 max-lg:line-clamp-2">{item.instructionText}</p> : null}
          <SavedRecordActions density="row">
            <Link className={buttonClassName({ variant: "secondary", className: detailRowLinkClass })} aria-current={selected ? "true" : undefined} aria-label={`ดูรายละเอียด ${item.medicationName}`} href={`?item=${item.id}#medication-detail`}>
              {selected ? "กำลังแสดงรายละเอียด" : "ดูรายละเอียด"}<ChevronGlyph className="size-4 shrink-0 lg:hidden" direction="right" />
            </Link>
          </SavedRecordActions>
        </SavedRecordCard>;
      })}</ul>}
    {page.nextCursor ? <Link className={buttonClassName({ variant: "secondary" })} href={`?${cursorParam}=${page.nextCursor}`}>ดูรายการก่อนหน้า · {label}</Link> : null}
  </section>;
}

const MEDICATION_CREATE_DISCLOSURE_ID = "medication-create";

/**
 * Create entry behind an explicit disclosure. The form stays mounted while collapsed, so a draft,
 * a pending request or an unconfirmed result is never discarded by closing it.
 */
function MedicationCreateDisclosure({ initiallyOpen, onOpenChange }: {
  initiallyOpen: boolean;
  /** Reports the disclosure's final open state after every toggle, so the page can hide its sticky add bar. */
  onOpenChange: (open: boolean) => void;
}): React.JSX.Element {
  const details = useRef<HTMLDetailsElement>(null);
  // Covers the native submit event before React commits the pending render.
  const critical = useRef(false);
  const [locked, setLocked] = useState(false);
  // The disclosure remounts when the selected item closes; report its actual state so the page's add bar matches.
  useEffect(() => { onOpenChange(details.current?.open ?? initiallyOpen); }, [initiallyOpen, onOpenChange]);
  const onSubmit = useCallback(() => {
    critical.current = true;
    setLocked(true);
    if (details.current) details.current.open = true;
  }, []);
  const onResult = useCallback((state: PersonalMedicationActionState) => {
    const reviewRequired = needsAttention(state) || (state.status === "ERROR" && !state.fieldErrors);
    critical.current = reviewRequired;
    setLocked(reviewRequired);
    if (details.current) details.current.open = true;
  }, []);
  return <section aria-labelledby="medication-create-heading">
    <details ref={details} id={MEDICATION_CREATE_DISCLOSURE_ID} open={initiallyOpen} onToggle={(event) => {
      // Toggle is not cancellable; restore visibility after other native interactions too.
      if (critical.current && !event.currentTarget.open) event.currentTarget.open = true;
      onOpenChange(event.currentTarget.open);
    }} className="group rounded-panel border border-border bg-surface">
      <summary aria-disabled={locked || undefined} onClick={(event) => { if (critical.current) event.preventDefault(); }} className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-panel px-5 py-3 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring sm:px-7 [&::-webkit-details-marker]:hidden">
        <span id="medication-create-heading" className="text-lg font-semibold text-brand-strong">เพิ่มรายการยา</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5 shrink-0 text-brand-strong transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 8 5 5 5-5" /></svg>
      </summary>
      <div className="space-y-4 border-t border-border px-5 pb-5 pt-5 sm:px-7 sm:pb-7">
        <MedicationEditor coordination={{ blocked: false, onSubmit, onResult }} />
      </div>
    </details>
  </section>;
}

/** Read-only readback of the LINE reminder preference; changes stay in Settings. */
function MedicationReminderStatus({ reminder }: { reminder: OwnMedicationLineReminderPreference }): React.JSX.Element {
  const state = reminder.enabled ? "เปิด" : "ปิด";
  const needsLine = !reminder.enabled && !reminder.canEnable;
  // Below lg the section is one ListRow-like link to Settings (title left, state right); its name comes from its
  // content: "แจ้งเตือนทาง LINE: เปิด · ตั้งค่า". From lg it is the heading plus the inline link, as before.
  return <section aria-labelledby="medication-reminder-status-heading" className="space-y-2 rounded-panel border border-border bg-surface px-5 py-4 max-lg:space-y-0 max-lg:p-0">
    <h2 id="medication-reminder-status-heading" className="text-base font-semibold text-text max-lg:hidden">แจ้งเตือนทาง LINE: {state}{needsLine ? <span className="font-normal text-text-muted"> (ต้องเชื่อม LINE ก่อน)</span> : null}</h2>
    <Link className="inline-flex min-h-11 items-center font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring max-lg:flex max-lg:min-h-14 max-lg:w-full max-lg:gap-3 max-lg:rounded-panel max-lg:px-4 max-lg:py-3 max-lg:text-text max-lg:no-underline max-lg:hover:bg-surface-muted max-lg:focus-visible:ring-inset" href="/app/settings">
      <span className="max-lg:hidden">ตั้งค่าการแจ้งเตือนยา</span>
      <span className="min-w-0 flex-1 text-[15px] lg:hidden" data-reminder-row-text>แจ้งเตือนทาง LINE<span className="sr-only">: </span></span>
      <span className="text-right text-sm lg:hidden" data-reminder-row-text>
        <span className="block">{state}</span>
        {needsLine ? <span className="block font-normal text-text-muted">ต้องเชื่อม LINE ก่อน</span> : null}
        <span className="sr-only"> · ตั้งค่า</span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-text-muted lg:hidden"><ChevronGlyph direction="right" /></span>
    </Link>
  </section>;
}

/** Opens the create disclosure from the sticky bar: expand it, bring it into view and focus its summary. */
function openCreateDisclosure(): void {
  const details = document.getElementById(MEDICATION_CREATE_DISCLOSURE_ID);
  if (!(details instanceof HTMLDetailsElement)) return;
  details.open = true;
  details.scrollIntoView({ block: "start" });
  details.querySelector("summary")?.focus({ preventScroll: true });
}

export function PersonalMedicationWorkspace({ active, stopped, selected, safeError, reminder = null }: {
  active: PersonalMedicationPage; stopped: PersonalMedicationPage; selected: PersonalMedicationDetailDto | null; safeError?: string;
  reminder?: OwnMedicationLineReminderPreference | null;
}): React.JSX.Element {
  const [feedback, setFeedback] = useState<PersonalMedicationActionState>({ status: "IDLE" });
  // Captured once: a refreshed list after a confirmed create must not collapse the form showing its result.
  const [createInitiallyOpen] = useState(active.items.length === 0);
  const [createOpen, setCreateOpen] = useState(createInitiallyOpen);
  return <div className="max-w-4xl space-y-6">
    <PageHeader artwork={MODULE_HEADER_ARTWORK.patientMedications} breadcrumbs={[{ href: "/app/personal", label: "พื้นที่ส่วนตัว" }, { label: "ยาของฉัน" }]} title="ยาของฉัน" />
    {reminder ? <MedicationReminderStatus reminder={reminder} /> : null}
    {safeError ? <Alert variant="danger">{safeError} <Link className="underline" href="/app/personal/medications">โหลดรายการล่าสุด</Link></Alert> : null}
    {selected && feedback.item?.id === selected.id ? <div role="status"><MedicationFeedback state={feedback} /></div> : null}
    {selected ? <section id="medication-detail" aria-labelledby="medication-detail-heading"><Panel><div className="space-y-5">
      <div className="space-y-2">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <h2 id="medication-detail-heading" className="min-w-0 break-words text-xl font-semibold" tabIndex={-1}>{selected.medicationName}</h2>
          <TrackingBadge status={selected.status} />
        </div>
      </div>
      {selected.status === "ACTIVE" ? <SelectedMedicationForms key={`${selected.id}:${selected.updatedAt}`} item={selected} onFeedback={setFeedback} /> :
        <><section aria-labelledby="medication-text-heading" className="space-y-3 border-t border-border pt-5">
            <h3 id="medication-text-heading" className="text-lg font-semibold">ข้อมูลที่บันทึกไว้</h3>
            <RecordedMedicationText item={selected} />
          </section>
          <section className="space-y-3 border-t border-border pt-5" aria-label="เวลาที่บันทึกไว้ก่อนหยุดติดตามรายการนี้">
            <h3 className="text-lg font-semibold">เวลาที่บันทึกไว้ก่อนหยุดติดตามรายการนี้</h3>
            <RecordedTimes times={selected.schedules} label="เวลาที่บันทึกไว้ก่อนหยุดติดตาม" />
          </section>
          <p className="rounded-control bg-surface-muted px-4 py-3 text-sm text-text-muted">หากต้องการติดตามอีกครั้ง ให้เพิ่มรายการใหม่</p></>}
      <Link className={buttonClassName({ variant: "ghost" })} href="/app/personal/medications">กลับไปที่รายการ</Link>
    </div></Panel></section> : <MedicationCreateDisclosure initiallyOpen={createInitiallyOpen} onOpenChange={setCreateOpen} />}
    <MedicationList page={active} status="ACTIVE" selectedId={selected?.id} />
    <MedicationList page={stopped} status="STOPPED" selectedId={selected?.id} />
    <Link className={buttonClassName({ variant: "ghost" })} href="/app/personal/medications">รายการล่าสุด</Link>
    {/* Below lg only, while no item is selected and the disclosure is closed; last child of the page container so
        it sticks across the whole page. */}
    {!selected && !createOpen ? <StickyActionBar className="lg:hidden">
      <Button onClick={openCreateDisclosure}>เพิ่มรายการยา</Button>
    </StickyActionBar> : null}
  </div>;
}
