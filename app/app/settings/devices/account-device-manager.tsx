"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, useTransition, type Dispatch } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { classNames } from "@/components/ui/class-names";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { STALE_SESSION_AFTER_DAYS } from "@/modules/auth/domain/account-session-retention";
import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";
import type { AccountSessionActionResult } from "@/modules/auth/transport/account-session-action-state";
import {
  listMyAccountSessionsAction,
  revokeAllOtherMyAccountSessionsAction,
  revokeMyAccountSessionAction,
} from "@/modules/auth/transport/account-session-actions";

import { AccountDeviceIdentity } from "./account-device-identity";
import {
  groupOtherDevices,
  initialAccountDeviceListState,
  reduceAccountDeviceList,
  type AccountDeviceListEvent,
  type AccountDeviceListState,
} from "./account-device-list-state";
import { sameLookingOrdinals, signOutDeviceLabel } from "./account-device-presentation";

type Operation = "REVOKE_ONE" | "REVOKE_OTHERS" | "REFRESH" | "LOAD_MORE";
/** `expectedCurrentSessionId` is taken when the dialog opens: it is the session the person is deciding for. */
type Confirmation = { expectedCurrentSessionId: string } & (
  | { kind: "ONE"; session: AccountSessionSummary }
  | { kind: "OTHERS"; retry: boolean }
);
/** What the last sign-out of all others may claim. It is shown only as far as the current server state allows. */
type OthersOutcome = "CONFIRMED" | "LOCAL_ONLY";
type Feedback = { variant: "success" | "info" | "warning" | "danger"; message: string };
type FailureCode = Extract<AccountSessionActionResult<never>, { status: "ERROR" }>["code"] | "CONNECTION";
type Settled<T> = { status: "SUCCESS"; data: T } | { status: "ERROR"; code: FailureCode };

const FAILURE_FEEDBACK: Readonly<Record<"INVALID_INPUT" | "UNAVAILABLE" | "CONNECTION", Feedback>> = {
  INVALID_INPUT: { variant: "warning", message: "ดำเนินการกับรายการนี้ไม่ได้ กรุณาตรวจสอบรายการล่าสุด" },
  UNAVAILABLE: { variant: "danger", message: "ยังดำเนินการไม่ได้ในขณะนี้ กรุณาลองอีกครั้ง" },
  // The request may or may not have reached DEMI, so this claims neither.
  CONNECTION: { variant: "warning", message: "การเชื่อมต่อขัดข้อง จึงยังยืนยันผลไม่ได้ กรุณาตรวจสอบรายการล่าสุดก่อนลองอีกครั้ง" },
};

const OTHERS_FEEDBACK: Readonly<Record<OthersOutcome, Feedback>> = {
  CONFIRMED: { variant: "success", message: "ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว คุณยังใช้งานบนอุปกรณ์นี้ได้ตามปกติ" },
  LOCAL_ONLY: { variant: "info", message: "DEMI ได้ป้องกันการเข้าใช้งานจากอุปกรณ์อื่นแล้ว คุณยังใช้งานบนอุปกรณ์นี้ได้ตามปกติ" },
};

const SESSION_CHANGED_FEEDBACK: Feedback = {
  variant: "warning",
  message: "บัญชีหรือการเข้าสู่ระบบของคุณมีการเปลี่ยนแปลง กรุณาตรวจสอบรายการอุปกรณ์อีกครั้ง",
};

async function settle<T>(request: Promise<AccountSessionActionResult<T>>): Promise<Settled<T>> {
  try {
    return await request;
  } catch (error: unknown) {
    unstable_rethrow(error);
    return { status: "ERROR", code: "CONNECTION" };
  }
}

/**
 * Self-service list of the signed-in account's own sessions. The Server Actions decide everything; this component
 * never removes a session before the server confirms, and never repeats a sign-out on its own.
 *
 * The panel is keyed by the list's identity: when the current session is another one, its dialog, messages, warning
 * and pending requests are dropped with it instead of being cleared one by one.
 */
export function AccountDeviceManager({ initialPage }: { initialPage: AccountSessionPage | null }): React.JSX.Element {
  const router = useRouter();
  const [list, dispatch] = useReducer(reduceAccountDeviceList, initialPage, initialAccountDeviceListState);

  // A revalidated page replaces the list while the panel, and so the outcome it reports, stays mounted.
  if (list.serverPage !== initialPage) dispatch({ type: "SERVER_PAGE", page: initialPage });

  const signedOut = list.view === "SIGNED_OUT";
  useEffect(() => {
    if (signedOut) router.replace("/login");
  }, [router, signedOut]);

  return <AccountDevicePanel dispatch={dispatch} key={list.identity} list={list} />;
}

function AccountDevicePanel({ dispatch, list }: {
  dispatch: Dispatch<AccountDeviceListEvent>;
  list: AccountDeviceListState;
}): React.JSX.Element {
  const { current, identity, others, view } = list;
  const sessionChanged = identity > 0;
  const [operation, setOperation] = useState<Operation | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(sessionChanged ? SESSION_CHANGED_FEEDBACK : null);
  const [othersOutcome, setOthersOutcome] = useState<OthersOutcome | null>(null);
  const [staleExpanded, setStaleExpanded] = useState(false);
  const [, startTransition] = useTransition();
  const operationLock = useRef(false);
  const othersHeadingRef = useRef<HTMLHeadingElement>(null);
  const othersListRef = useRef<HTMLUListElement>(null);
  const staleListRef = useRef<HTMLUListElement>(null);
  const staleToggleRef = useRef<HTMLButtonElement>(null);
  /** Rows of each group on screen when more were requested; focus moves to the first row after them. */
  const loadedBeforeRef = useRef<{ recent: number; stale: number } | null>(null);
  const outcomeReached = useRef(false);
  const unavailableRef = useRef<HTMLDivElement>(null);

  const busy = operation !== null;
  const { recent, stale } = groupOtherDevices(list);
  const providerSettled = list.providerConfirmation === "SETTLED";
  // The banner below speaks for a state that is not settled, so no success can stand beside it.
  const shownFeedback = feedback ?? (othersOutcome && providerSettled ? OTHERS_FEEDBACK[othersOutcome] : null);
  /** The newest list, for requests that start after an earlier answer: their own answer is compared with it. */
  const generationRef = useRef(list.generation);
  useEffect(() => { generationRef.current = list.generation; }, [list.generation]);

  useEffect(() => {
    const before = loadedBeforeRef.current;
    if (before === null) return;
    loadedBeforeRef.current = null;
    const row = othersListRef.current?.children[before.recent] ?? staleListRef.current?.children[before.stale];
    // Inside the closed group a row cannot take focus; its toggle says that there is something new.
    if (row instanceof HTMLElement) (row.closest("[hidden]") ? staleToggleRef.current : row)?.focus();
  }, [others]);

  // The change replaced whatever had focus, often an open dialog. Focus held elsewhere, such as the menu, is left alone.
  useEffect(() => {
    if (!sessionChanged || document.activeElement !== document.body) return;
    (view === "READY" ? othersHeadingRef.current : unavailableRef.current)?.focus();
  }, [sessionChanged, view]);

  /** One operation at a time: a list read can never overtake a sign-out, and a second click does nothing. */
  function run(next: Operation, task: () => Promise<void>): void {
    if (operationLock.current) return;
    operationLock.current = true;
    loadedBeforeRef.current = null;
    setOperation(next);
    startTransition(async () => {
      try {
        await task();
      } finally {
        operationLock.current = false;
        setOperation(null);
      }
    });
  }

  /** The list on screen no longer belongs to this request's session, or to any. */
  function leaveOnLostSession(code: FailureCode): code is "UNAUTHENTICATED" | "FORBIDDEN" | "SESSION_CHANGED" {
    if (code === "SESSION_CHANGED") dispatch({ type: "SESSION_CHANGED", identity });
    else if (code === "FORBIDDEN") dispatch({ type: "ACCESS_LOST", view: "FORBIDDEN", identity });
    else if (code === "UNAUTHENTICATED") dispatch({ type: "ACCESS_LOST", view: "SIGNED_OUT", identity });
    else return false;
    return true;
  }

  async function reloadList(): Promise<void> {
    const generation = generationRef.current;
    const result = await settle(listMyAccountSessionsAction({ expectedCurrentSessionId: list.sessionId ?? undefined }));
    if (result.status === "SUCCESS") dispatch({ type: "REFRESHED", page: result.data, generation, identity });
    else if (!leaveOnLostSession(result.code)) dispatch({ type: "REFRESH_FAILED", generation, identity });
  }

  async function reportMutationFailure(code: FailureCode): Promise<void> {
    if (leaveOnLostSession(code)) return;
    setFeedback(FAILURE_FEEDBACK[code]);
    if (code !== "UNAVAILABLE") await reloadList();
  }

  function clearFeedback(): void {
    setFeedback(null);
    setOthersOutcome(null);
  }

  function refresh(): void {
    clearFeedback();
    run("REFRESH", reloadList);
  }

  function loadMore(): void {
    const { generation, nextCursor } = list;
    if (!nextCursor || !current) return;
    clearFeedback();
    run("LOAD_MORE", async () => {
      const result = await settle(listMyAccountSessionsAction({ cursor: nextCursor, expectedCurrentSessionId: current.id }));
      if (result.status === "SUCCESS") {
        loadedBeforeRef.current = { recent: recent.length, stale: stale.length };
        dispatch({ type: "MORE_LOADED", page: result.data, generation, identity });
      } else if (!leaveOnLostSession(result.code)) {
        setFeedback({ variant: "danger", message: "ยังแสดงรายการเพิ่มเติมไม่ได้ กรุณาลองอีกครั้ง" });
      }
    });
  }

  function revokeOne(session: AccountSessionSummary, expectedCurrentSessionId: string): void {
    run("REVOKE_ONE", async () => {
      const result = await settle(revokeMyAccountSessionAction({ accountSessionId: session.id, expectedCurrentSessionId }));
      closeAfterOutcome();
      if (result.status === "ERROR") return reportMutationFailure(result.code);
      if (result.data.status === "CURRENT_SESSION") {
        setFeedback({ variant: "info", message: "อุปกรณ์นี้เป็นอุปกรณ์ที่คุณกำลังใช้งาน หากต้องการออกจากระบบ กรุณาใช้เมนูออกจากระบบ" });
        return;
      }
      dispatch({ type: "ENDED", ids: [session.id], identity });
      setFeedback(result.data.status === "REVOKED"
        ? { variant: "success", message: "ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว" }
        : { variant: "info", message: "อุปกรณ์นี้ออกจากระบบไปแล้ว หรือไม่มีอยู่ในรายการล่าสุด" });
    });
  }

  function revokeOthers(expectedCurrentSessionId: string): void {
    const { generation } = list;
    const ids = others.map(({ id }) => id);
    run("REVOKE_OTHERS", async () => {
      const result = await settle(revokeAllOtherMyAccountSessionsAction({ expectedCurrentSessionId }));
      closeAfterOutcome();
      if (result.status === "ERROR") return reportMutationFailure(result.code);
      const { accountProviderConfirmation } = result.data;
      dispatch({ type: "OTHERS_ENDED", ids, generation, identity, providerConfirmation: accountProviderConfirmation });
      setOthersOutcome(accountProviderConfirmation === "SETTLED" ? "CONFIRMED" : "LOCAL_ONLY");
    });
  }

  function confirm(next: Confirmation): void {
    if (operationLock.current) return;
    outcomeReached.current = false;
    clearFeedback();
    setConfirmation(next);
  }

  /** The row that opened the dialog may be gone, so focus goes to the heading above the outcome message. */
  function closeAfterOutcome(): void {
    outcomeReached.current = true;
    setConfirmation(null);
  }

  /** Null after a cancel: the dialog then returns focus to the button that opened it. */
  function returnFocusTarget(): HTMLElement | null {
    return outcomeReached.current ? othersHeadingRef.current : null;
  }

  if (view === "SIGNED_OUT") {
    return (
      <Alert role="alert" variant="danger">
        <p>อุปกรณ์นี้ออกจากระบบแล้ว กรุณาเข้าสู่ระบบอีกครั้ง</p>
        <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4" href="/login">เข้าสู่ระบบ DEMI</Link>
      </Alert>
    );
  }

  if (view === "FORBIDDEN") {
    return (
      <Alert role="alert" variant="danger">
        <p>บัญชีของคุณยังจัดการอุปกรณ์ไม่ได้ในขณะนี้</p>
        <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4" href="/app">กลับหน้าหลัก</Link>
      </Alert>
    );
  }

  if (view === "UNAVAILABLE" || !current) {
    return (
      <div className="scroll-mt-24 rounded-panel focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" ref={unavailableRef} tabIndex={-1}>
        <Alert role="alert" variant={feedback?.variant ?? "danger"}>
          {feedback ? <p>{feedback.message}</p> : (
            <>
              <p className="font-semibold">ยังแสดงรายการอุปกรณ์ไม่ได้ในขณะนี้</p>
              <p className="mt-1">กรุณาลองอีกครั้ง หรือกลับมาใหม่ภายหลัง</p>
            </>
          )}
          <Button className="mt-3" loading={operation === "REFRESH"} onClick={refresh} size="compact" variant="secondary">
            {operation === "REFRESH" ? "กำลังโหลด..." : feedback ? "โหลดรายการอุปกรณ์" : "ลองอีกครั้ง"}
          </Button>
        </Alert>
      </div>
    );
  }

  const ordinals = sameLookingOrdinals(others);
  const expectedCurrentSessionId = current.id;
  const nothingListed = others.length === 0 && list.nextCursor === null;
  // While the provider state is not settled the warning already explains the empty list.
  const explainEmptyList = nothingListed && providerSettled;

  const deviceRow = (session: AccountSessionSummary): React.JSX.Element => (
    <li
      className="flex scroll-mb-28 scroll-mt-24 flex-col gap-3 p-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring sm:flex-row sm:items-center sm:gap-5 sm:p-5"
      key={session.id}
      tabIndex={-1}
    >
      <AccountDeviceIdentity ordinal={ordinals.get(session.id)} session={session} />
      <Button
        aria-label={signOutDeviceLabel(session, ordinals.get(session.id))}
        className="shrink-0 max-sm:ml-[52px] max-sm:self-start"
        disabled={busy}
        onClick={() => confirm({ kind: "ONE", session, expectedCurrentSessionId })}
        size="compact"
        variant="secondary"
      >
        ออกจากระบบ
      </Button>
    </li>
  );
  const loadMoreButton = (className: string): React.JSX.Element => (
    <Button className={classNames("w-full sm:w-auto", className)} disabled={busy} loading={operation === "LOAD_MORE"} onClick={loadMore} size="compact" variant="secondary">
      {operation === "LOAD_MORE" ? "กำลังโหลด..." : "แสดงเพิ่มเติม"}
    </Button>
  );

  return (
    <>
      <section aria-labelledby="current-device-heading">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="current-device-heading">อุปกรณ์นี้</h2>
        <div className="mt-3 rounded-panel border border-brand-muted bg-surface p-4 sm:p-5">
          <AccountDeviceIdentity emphasis session={current}>
            <p className="mt-2 font-medium text-brand-strong">คุณกำลังใช้บัญชี DEMI จากอุปกรณ์นี้</p>
          </AccountDeviceIdentity>
        </div>
      </section>

      <section aria-labelledby="other-devices-heading">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <h2
            className="scroll-mt-24 rounded-control text-xl font-semibold tracking-[-0.02em] text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
            id="other-devices-heading"
            ref={othersHeadingRef}
            tabIndex={-1}
          >
            อุปกรณ์อื่น
          </h2>
          <Button className="-mr-3.5" disabled={busy} loading={operation === "REFRESH"} onClick={refresh} size="compact" variant="ghost">
            {operation === "REFRESH" ? "กำลังรีเฟรช..." : "รีเฟรชรายการ"}
          </Button>
        </div>

        <div aria-live="polite">
          {shownFeedback ? <Alert className="mt-3" role="group" variant={shownFeedback.variant}>{shownFeedback.message}</Alert> : null}
          {list.stale ? <Alert className="mt-3" role="group" variant="warning">โหลดรายการล่าสุดไม่ได้ รายการด้านล่างอาจไม่เป็นปัจจุบัน กรุณากดรีเฟรชรายการ</Alert> : null}
        </div>
        {list.providerConfirmation === "UNKNOWN" ? (
          <Alert className="mt-3" role="alert" variant="warning">
            DEMI ได้ป้องกันการเข้าใช้งานจากอุปกรณ์อื่นแล้ว แต่ยังตรวจสอบสถานะการออกจากระบบได้ไม่ครบถ้วน กรุณารีเฟรชรายการอีกครั้ง
          </Alert>
        ) : null}
        {list.providerConfirmation === "PENDING" ? (
          <Alert className="mt-3" role="alert" variant="warning">
            <p className="font-semibold">ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน</p>
            <p className="mt-1">DEMI ได้ป้องกันการเข้าใช้งานจากอุปกรณ์ที่สั่งออกจากระบบแล้ว แต่ยังไม่ได้รับการยืนยันจากผู้ให้บริการครบถ้วน หากเพิ่งทำรายการ กรุณารอสักครู่แล้วรีเฟรชรายการก่อนลองอีกครั้ง</p>
            <Button className="mt-3" disabled={busy} onClick={() => confirm({ kind: "OTHERS", retry: true, expectedCurrentSessionId })} size="compact" variant="secondary">
              ลองอีกครั้ง
            </Button>
          </Alert>
        ) : null}

        {recent.length > 0 ? (
          <ul aria-labelledby="other-devices-heading" className="mt-3 divide-y divide-border rounded-panel border border-border bg-surface" ref={othersListRef}>
            {recent.map(deviceRow)}
          </ul>
        ) : stale.length > 0 ? (
          <p className="mt-3 text-sm leading-6 text-text-muted">{`ไม่มีอุปกรณ์อื่นที่ DEMI พบการใช้งานใน ${STALE_SESSION_AFTER_DAYS} วันที่ผ่านมา`}</p>
        ) : nothingListed ? (
          <EmptyState className="mt-3" title="ไม่มีอุปกรณ์อื่นในรายการ">
            {explainEmptyList ? "ขณะนี้ DEMI ยังไม่พบการเข้าใช้งานจากอุปกรณ์อื่น" : null}
          </EmptyState>
        ) : null}

        {list.nextCursor !== null && stale.length === 0 ? loadMoreButton("mt-3") : null}

        <p className="type-readable mt-3 text-sm leading-6 text-text-muted">
          รายการนี้แสดงการเข้าใช้งานที่ DEMI ตรวจพบ อุปกรณ์เดียวกันอาจปรากฏมากกว่าหนึ่งรายการ หากใช้ต่างเบราว์เซอร์หรือเข้าสู่ระบบหลายครั้ง เวลาการใช้งานล่าสุดอาจอัปเดตช้ากว่าการใช้งานจริงเล็กน้อย
        </p>
      </section>

      {stale.length > 0 ? (
        <section aria-labelledby="stale-devices-heading" className="rounded-panel border border-border bg-surface">
          <h2 className="text-base font-semibold text-text" id="stale-devices-heading">
            <button
              aria-controls="stale-devices"
              aria-expanded={staleExpanded}
              className="flex min-h-14 w-full scroll-mb-28 scroll-mt-24 items-center justify-between gap-3 rounded-panel px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring sm:px-5"
              onClick={() => setStaleExpanded((expanded) => !expanded)}
              ref={staleToggleRef}
              type="button"
            >
              <span className="min-w-0">
                อุปกรณ์ที่ไม่ได้ใช้งานมานาน{" "}
                <span className="whitespace-nowrap font-normal text-text-muted">
                  {list.nextCursor === null ? `(${stale.length} รายการ)` : `(มากกว่า ${stale.length} รายการ)`}
                </span>
              </span>
              <ChevronGlyph
                className={classNames("size-5 shrink-0 text-text-muted transition-transform motion-reduce:transition-none", staleExpanded ? "rotate-180" : undefined)}
                direction="down"
              />
            </button>
          </h2>
          <div className="border-t border-border" hidden={!staleExpanded} id="stale-devices">
            <p className="type-readable px-4 pt-4 text-sm leading-6 text-text-muted sm:px-5">
              {`DEMI ไม่พบการใช้งานจากอุปกรณ์เหล่านี้นานกว่า ${STALE_SESSION_AFTER_DAYS} วัน คุณยังสามารถออกจากระบบอุปกรณ์ที่ไม่ต้องการใช้งานได้`}
            </p>
            <ul aria-labelledby="stale-devices-heading" className="divide-y divide-border" ref={staleListRef}>
              {stale.map(deviceRow)}
            </ul>
            {list.nextCursor !== null ? <div className="border-t border-border p-4 sm:px-5">{loadMoreButton("")}</div> : null}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="sign-out-others-heading" className="border-t border-border pt-6">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="sign-out-others-heading">
          {explainEmptyList ? "ต้องการออกจากระบบอุปกรณ์อื่นเพื่อความปลอดภัย?" : "ออกจากระบบอุปกรณ์อื่นทั้งหมด"}
        </h2>
        <p className="type-readable mt-1 text-sm leading-6 text-text-muted">
          {explainEmptyList
            ? "คุณสามารถสั่งออกจากระบบอุปกรณ์อื่นได้ แม้อุปกรณ์นั้นจะไม่ปรากฏในรายการ โดยอุปกรณ์นี้จะยังใช้งานได้ตามปกติ"
            : "คุณจะยังคงใช้งานบนอุปกรณ์นี้ได้ตามปกติ ส่วนอุปกรณ์อื่นจะต้องเข้าสู่ระบบใหม่เพื่อใช้งาน DEMI"}
        </p>
        <Button className="mt-4 w-full sm:w-auto" disabled={busy} onClick={() => confirm({ kind: "OTHERS", retry: !providerSettled, expectedCurrentSessionId })} variant="danger">
          ออกจากระบบอุปกรณ์อื่นทั้งหมด
        </Button>
      </section>

      <ConfirmDialog
        confirmLabel="ออกจากระบบ"
        confirmVariant="destructive"
        description="อุปกรณ์ที่เลือกจะต้องเข้าสู่ระบบใหม่เพื่อใช้งาน DEMI"
        details={confirmation?.kind === "ONE" ? <AccountDeviceIdentity ordinal={ordinals.get(confirmation.session.id)} session={confirmation.session} /> : null}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => { if (confirmation?.kind === "ONE") revokeOne(confirmation.session, confirmation.expectedCurrentSessionId); }}
        open={confirmation?.kind === "ONE"}
        pending={operation === "REVOKE_ONE"}
        pendingLabel="กำลังออกจากระบบ..."
        returnFocusTarget={returnFocusTarget}
        title="ออกจากระบบอุปกรณ์นี้หรือไม่?"
      />
      <ConfirmDialog
        confirmLabel="ออกจากระบบอุปกรณ์อื่นทั้งหมด"
        confirmVariant="destructive"
        description={confirmation?.kind === "OTHERS" && confirmation.retry
          ? "อุปกรณ์อื่นทั้งหมดที่ใช้บัญชีของคุณอยู่ในขณะนี้ รวมถึงอุปกรณ์ที่เพิ่งเข้าสู่ระบบใหม่ จะต้องเข้าสู่ระบบอีกครั้ง คุณยังคงใช้งานบนอุปกรณ์นี้ได้ตามปกติ"
          : "อุปกรณ์อื่นที่ใช้บัญชีของคุณจะต้องเข้าสู่ระบบใหม่ คุณยังคงใช้งานบนอุปกรณ์นี้ได้ตามปกติ"}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => { if (confirmation?.kind === "OTHERS") revokeOthers(confirmation.expectedCurrentSessionId); }}
        open={confirmation?.kind === "OTHERS"}
        pending={operation === "REVOKE_OTHERS"}
        pendingLabel="กำลังออกจากระบบ..."
        returnFocusTarget={returnFocusTarget}
        title="ออกจากระบบอุปกรณ์อื่นทั้งหมดหรือไม่?"
      />
    </>
  );
}
