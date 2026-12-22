"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useEffect, useReducer, useRef, useState, useTransition } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";
import type { AccountSessionActionResult } from "@/modules/auth/transport/account-session-action-state";
import {
  listMyAccountSessionsAction,
  revokeAllOtherMyAccountSessionsAction,
  revokeMyAccountSessionAction,
} from "@/modules/auth/transport/account-session-actions";

import { AccountDeviceIdentity } from "./account-device-identity";
import { initialAccountDeviceListState, reduceAccountDeviceList } from "./account-device-list-state";
import { accountDeviceName, formatObservedAt } from "./account-device-presentation";

type Operation = "REVOKE_ONE" | "REVOKE_OTHERS" | "REFRESH" | "LOAD_MORE";
type Confirmation = { kind: "ONE"; session: AccountSessionSummary } | { kind: "OTHERS"; retry: boolean };
type Feedback = { variant: "success" | "info" | "warning" | "danger"; message: string };
type FailureCode = Extract<AccountSessionActionResult<never>, { status: "ERROR" }>["code"] | "CONNECTION";
type Settled<T> = { status: "SUCCESS"; data: T } | { status: "ERROR"; code: FailureCode };

const FAILURE_FEEDBACK: Readonly<Record<"INVALID_INPUT" | "UNAVAILABLE" | "CONNECTION", Feedback>> = {
  INVALID_INPUT: { variant: "warning", message: "ดำเนินการกับรายการนี้ไม่ได้ กรุณาตรวจสอบรายการล่าสุด" },
  UNAVAILABLE: { variant: "danger", message: "ยังดำเนินการไม่ได้ในขณะนี้ กรุณาลองอีกครั้ง" },
  // The request may or may not have reached DEMI, so this claims neither.
  CONNECTION: { variant: "warning", message: "การเชื่อมต่อขัดข้อง จึงยังยืนยันผลไม่ได้ กรุณาตรวจสอบรายการล่าสุดก่อนลองอีกครั้ง" },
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
 */
export function AccountDeviceManager({ initialPage }: { initialPage: AccountSessionPage | null }): React.JSX.Element {
  const router = useRouter();
  const [list, dispatch] = useReducer(reduceAccountDeviceList, initialPage, initialAccountDeviceListState);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  /** Stays until the provider confirms a sign-out of all other devices, whatever else happens to the list. */
  const [providerUnconfirmed, setProviderUnconfirmed] = useState(false);
  const [, startTransition] = useTransition();
  const operationLock = useRef(false);
  const othersHeadingRef = useRef<HTMLHeadingElement>(null);
  const othersListRef = useRef<HTMLUListElement>(null);
  const focusRowRef = useRef<number | null>(null);
  const outcomeReached = useRef(false);

  // A revalidated page replaces the list while this component, and so the outcome it reports, stays mounted.
  if (list.serverPage !== initialPage) dispatch({ type: "SERVER_PAGE", page: initialPage });

  const { current, others } = list;
  const busy = operation !== null;

  useEffect(() => {
    if (focusRowRef.current === null) return;
    const row = othersListRef.current?.children[focusRowRef.current];
    focusRowRef.current = null;
    if (row instanceof HTMLElement) row.focus();
  }, [others]);

  /** One operation at a time: a list read can never overtake a sign-out, and a second click does nothing. */
  function run(next: Operation, task: () => Promise<void>): void {
    if (operationLock.current) return;
    operationLock.current = true;
    focusRowRef.current = null;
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

  function leaveOnLostAccess(code: FailureCode): code is "UNAUTHENTICATED" | "FORBIDDEN" {
    if (code !== "UNAUTHENTICATED" && code !== "FORBIDDEN") return false;
    dispatch({ type: "ACCESS_LOST", view: code === "FORBIDDEN" ? "FORBIDDEN" : "SIGNED_OUT" });
    if (code === "UNAUTHENTICATED") router.replace("/login");
    return true;
  }

  async function reloadList(): Promise<void> {
    const result = await settle(listMyAccountSessionsAction());
    if (result.status === "SUCCESS") dispatch({ type: "REFRESHED", page: result.data });
    else if (!leaveOnLostAccess(result.code)) dispatch({ type: "REFRESH_FAILED" });
  }

  async function reportMutationFailure(code: FailureCode): Promise<void> {
    if (leaveOnLostAccess(code)) return;
    setFeedback(FAILURE_FEEDBACK[code]);
    if (code !== "UNAVAILABLE") await reloadList();
  }

  function refresh(): void {
    setFeedback(null);
    run("REFRESH", reloadList);
  }

  function loadMore(): void {
    const { generation, nextCursor } = list;
    if (!nextCursor) return;
    setFeedback(null);
    run("LOAD_MORE", async () => {
      const result = await settle(listMyAccountSessionsAction(nextCursor));
      if (result.status === "SUCCESS") {
        focusRowRef.current = others.length;
        dispatch({ type: "MORE_LOADED", page: result.data, generation });
      } else if (!leaveOnLostAccess(result.code)) {
        setFeedback({ variant: "danger", message: "ยังแสดงรายการเพิ่มเติมไม่ได้ กรุณาลองอีกครั้ง" });
      }
    });
  }

  function revokeOne(session: AccountSessionSummary): void {
    run("REVOKE_ONE", async () => {
      const result = await settle(revokeMyAccountSessionAction(session.id));
      closeAfterOutcome();
      if (result.status === "ERROR") return reportMutationFailure(result.code);
      if (result.data.status === "CURRENT_SESSION") {
        setFeedback({ variant: "info", message: "อุปกรณ์นี้เป็นอุปกรณ์ที่คุณกำลังใช้งาน หากต้องการออกจากระบบ กรุณาใช้เมนูออกจากระบบ" });
        return;
      }
      dispatch({ type: "ENDED", ids: [session.id] });
      setFeedback(result.data.status === "REVOKED"
        ? { variant: "success", message: "ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว" }
        : { variant: "info", message: "อุปกรณ์นี้ออกจากระบบไปแล้ว หรือไม่มีอยู่ในรายการล่าสุด" });
    });
  }

  function revokeOthers(): void {
    const { generation } = list;
    const ids = others.map(({ id }) => id);
    run("REVOKE_OTHERS", async () => {
      const result = await settle(revokeAllOtherMyAccountSessionsAction());
      closeAfterOutcome();
      if (result.status === "ERROR") return reportMutationFailure(result.code);
      dispatch({ type: "OTHERS_ENDED", ids, generation });
      const confirmed = result.data.providerInvalidation === "CONFIRMED";
      setProviderUnconfirmed(!confirmed);
      setFeedback(confirmed
        ? { variant: "success", message: "ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว คุณยังใช้งานบนอุปกรณ์นี้ได้ตามปกติ" }
        : null);
    });
  }

  function confirm(next: Confirmation): void {
    if (operationLock.current) return;
    outcomeReached.current = false;
    setFeedback(null);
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

  if (list.view === "SIGNED_OUT") {
    return (
      <Alert role="alert" variant="danger">
        <p>อุปกรณ์นี้ออกจากระบบแล้ว กรุณาเข้าสู่ระบบอีกครั้ง</p>
        <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4" href="/login">เข้าสู่ระบบ DEMI</Link>
      </Alert>
    );
  }

  if (list.view === "FORBIDDEN") {
    return (
      <Alert role="alert" variant="danger">
        <p>บัญชีของคุณยังจัดการอุปกรณ์ไม่ได้ในขณะนี้</p>
        <Link className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4" href="/app">กลับหน้าหลัก</Link>
      </Alert>
    );
  }

  if (list.view === "UNAVAILABLE" || !current) {
    return (
      <Alert role="alert" variant="danger">
        <p className="font-semibold">ยังแสดงรายการอุปกรณ์ไม่ได้ในขณะนี้</p>
        <p className="mt-1">กรุณาลองอีกครั้ง หรือกลับมาใหม่ภายหลัง</p>
        <Button className="mt-3" loading={operation === "REFRESH"} onClick={refresh} size="compact" variant="secondary">
          {operation === "REFRESH" ? "กำลังโหลด..." : "ลองอีกครั้ง"}
        </Button>
      </Alert>
    );
  }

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
          {feedback ? <Alert className="mt-3" role="group" variant={feedback.variant}>{feedback.message}</Alert> : null}
          {list.stale ? <Alert className="mt-3" role="group" variant="warning">โหลดรายการล่าสุดไม่ได้ รายการด้านล่างอาจไม่เป็นปัจจุบัน กรุณากดรีเฟรชรายการ</Alert> : null}
        </div>
        {providerUnconfirmed ? (
          <Alert className="mt-3" role="alert" variant="warning">
            <p className="font-semibold">ยังยืนยันการออกจากระบบทั้งหมดไม่ได้</p>
            <p className="mt-1">DEMI ได้ระงับการเข้าถึงจากอุปกรณ์อื่นตามที่ดำเนินการแล้ว แต่ยังยืนยันการออกจากระบบกับผู้ให้บริการไม่ได้ กรุณาลองอีกครั้ง</p>
            <Button className="mt-3" disabled={busy} onClick={() => confirm({ kind: "OTHERS", retry: true })} size="compact" variant="secondary">
              ลองอีกครั้ง
            </Button>
          </Alert>
        ) : null}

        {others.length > 0 ? (
          <ul aria-labelledby="other-devices-heading" className="mt-3 divide-y divide-border rounded-panel border border-border bg-surface" ref={othersListRef}>
            {others.map((session) => (
              <li
                className="flex scroll-mb-28 scroll-mt-24 flex-col gap-3 p-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring sm:flex-row sm:items-center sm:gap-5 sm:p-5"
                key={session.id}
                tabIndex={-1}
              >
                <AccountDeviceIdentity session={session} />
                <Button
                  aria-label={`ออกจากระบบ ${accountDeviceName(session)} พบการใช้งานล่าสุด ${formatObservedAt(session.lastObservedAt) ?? "ไม่ทราบเวลา"}`}
                  className="shrink-0 max-sm:ml-[52px] max-sm:self-start"
                  disabled={busy}
                  onClick={() => confirm({ kind: "ONE", session })}
                  size="compact"
                  variant="secondary"
                >
                  ออกจากระบบ
                </Button>
              </li>
            ))}
          </ul>
        ) : list.nextCursor === null ? (
          <EmptyState className="mt-3" title="ไม่มีอุปกรณ์อื่นในรายการ">ขณะนี้ DEMI ยังไม่พบการเข้าใช้งานจากอุปกรณ์อื่น</EmptyState>
        ) : null}

        {list.nextCursor !== null ? (
          <Button className="mt-3 w-full sm:w-auto" disabled={busy} loading={operation === "LOAD_MORE"} onClick={loadMore} size="compact" variant="secondary">
            {operation === "LOAD_MORE" ? "กำลังโหลด..." : "แสดงเพิ่มเติม"}
          </Button>
        ) : null}

        <p className="type-readable mt-3 text-sm leading-6 text-text-muted">
          รายการนี้แสดงการเข้าใช้งานที่ DEMI ตรวจพบ อุปกรณ์เดียวกันอาจปรากฏมากกว่าหนึ่งรายการ หากใช้ต่างเบราว์เซอร์หรือเข้าสู่ระบบหลายครั้ง เวลาการใช้งานล่าสุดอาจอัปเดตช้ากว่าการใช้งานจริงเล็กน้อย
        </p>
      </section>

      <section aria-labelledby="sign-out-others-heading" className="border-t border-border pt-6">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="sign-out-others-heading">ออกจากระบบอุปกรณ์อื่นทั้งหมด</h2>
        <p className="type-readable mt-1 text-sm leading-6 text-text-muted">
          คุณจะยังคงใช้งานบนอุปกรณ์นี้ได้ตามปกติ ส่วนอุปกรณ์อื่นจะต้องเข้าสู่ระบบใหม่เพื่อใช้งาน DEMI
          {others.length === 0 ? " ใช้ได้แม้ไม่มีอุปกรณ์อื่นในรายการ" : null}
        </p>
        <Button className="mt-4 w-full sm:w-auto" disabled={busy} onClick={() => confirm({ kind: "OTHERS", retry: providerUnconfirmed })} variant="danger">
          ออกจากระบบอุปกรณ์อื่นทั้งหมด
        </Button>
      </section>

      <ConfirmDialog
        confirmLabel="ออกจากระบบ"
        confirmVariant="destructive"
        description="อุปกรณ์ที่เลือกจะต้องเข้าสู่ระบบใหม่เพื่อใช้งาน DEMI"
        details={confirmation?.kind === "ONE" ? <AccountDeviceIdentity session={confirmation.session} showFirstObserved={false} /> : null}
        onCancel={() => setConfirmation(null)}
        onConfirm={() => { if (confirmation?.kind === "ONE") revokeOne(confirmation.session); }}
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
        onConfirm={revokeOthers}
        open={confirmation?.kind === "OTHERS"}
        pending={operation === "REVOKE_OTHERS"}
        pendingLabel="กำลังออกจากระบบ..."
        returnFocusTarget={returnFocusTarget}
        title="ออกจากระบบอุปกรณ์อื่นทั้งหมดหรือไม่?"
      />
    </>
  );
}
