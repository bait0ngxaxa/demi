"use client";

import liff from "@line/liff";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { LineDisconnectionStatus } from "@/modules/line/services/line-disconnection-service";
import { disconnectionStatusSchema, initializeLineAccountLiff, LineDisconnectionNotice, LineRecoveryPanel } from "./line-recovery-panel";
import { AppointmentNotificationPreference, type AppointmentNotificationPreferenceView } from "./appointment-notification-preference";
import { LineDemiAccountSwitch } from "./line-demi-account-switch";
import { LinePasswordRecoveryRequestForm } from "../../recover/line/line-password-recovery-request-form";
import { connectionFailureMessage } from "@/components/ui/mutation-action-state";
import { LoadingIndicator } from "@/components/ui/loading-indicator";
import { PasswordInput } from "@/components/ui/password-input";
import { LineWorkspaceLink } from "@/components/line/line-account-navigation";
import { recordCurrentLiffBrowserEntry } from "@/components/line/liff-browser-context-store";

type InitialStatus = {
  status: "UNAUTHENTICATED" | "UNLINKED" | "LINKED" | "INELIGIBLE" | "UNAVAILABLE";
  canUnlink: boolean;
  reachability: "UNKNOWN" | "FRIEND" | "NOT_FRIEND" | null;
  menuState: "UNKNOWN" | "APPLIED" | "MISMATCH" | "UNAVAILABLE" | null;
  cleanupState: "PENDING" | "CONFIRMED_CLEAN" | "MISMATCH" | "UNAVAILABLE" | "UNKNOWN" | null;
};

type MenuPresentation = NonNullable<InitialStatus["menuState"]>;
type CleanupPresentation = NonNullable<InitialStatus["cleanupState"]>;
type Intent = { intentId: string; challenge: string };
type LiffState = "LOADING" | "READY" | "LOGIN_REQUIRED" | "UNAVAILABLE";
type ViewState = "READY" | "LINK_CONFIRM" | "UNLINK_CONFIRM" | "BUSY" | "SUCCESS" | "FAILURE" | "LINK_CONFLICT" | "LINK_UNCONFIRMED";
type SuccessAction = "LINK" | "UNLINK" | null;
type RelinkEligibility = "ELIGIBLE" | "BLOCKED" | "UNVERIFIED";
/** DEMI session end that follows a committed unlink; never repeats the unlink. */
export type LineSignOutState =
  | { state: "IDLE" }
  | { state: "PENDING" }
  | { state: "FAILED" }
  /** The browser now holds another User or session; it is never signed out. */
  | { state: "SESSION_CHANGED" }
  /** The commit proof no longer authorizes sign-out; ordinary logout remains. */
  | { state: "PROOF_EXPIRED" }
  | { state: "REDIRECTING"; redirectTo: string };

export type LineAccountLifecycleReadiness =
  | { state: "READY" }
  | { state: "DEGRADED"; history: "PRESENT" | "NONE" | "UNKNOWN" }
  | { state: "NOT_CHECKED" };

const safeFailure = "ทำรายการไม่สำเร็จ กรุณาลองใหม่";
const openInLineMessage = "กรุณาเปิดหน้านี้ผ่าน LINE แล้วลองใหม่";
const linkUnconfirmedMessage = "ยังยืนยันผลการเชื่อมบัญชี LINE ไม่ได้ กรุณาโหลดหน้าอีกครั้งเพื่อดูสถานะล่าสุด";
const unlinkLabel = "ยกเลิกการเชื่อมต่อ LINE";
/** Names neither side of the other binding: the person may not own it. */
const linkConflictMessage = `LINE นี้หรือบัญชี DEMI นี้เชื่อมกับอีกบัญชีหนึ่งอยู่ หากต้องการเปลี่ยนบัญชี ให้เข้าสู่ระบบด้วยบัญชี DEMI ที่เชื่อมอยู่เดิม แล้วกด “${unlinkLabel}” ก่อน จากนั้นเข้าสู่ระบบด้วยบัญชีใหม่แล้วเชื่อมอีกครั้ง`;
const menuStates = new Set<MenuPresentation>(["UNKNOWN", "APPLIED", "MISMATCH", "UNAVAILABLE"]);
const cleanupStates = new Set<CleanupPresentation>(["PENDING", "CONFIRMED_CLEAN", "MISMATCH", "UNAVAILABLE", "UNKNOWN"]);
const primaryButtonClass = "inline-flex min-h-12 w-full items-center justify-center rounded-control bg-brand px-5 py-3 text-center font-semibold text-white hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring";
const secondaryButtonClass = "inline-flex min-h-12 w-full items-center justify-center rounded-control border border-line-strong bg-surface px-5 py-3 text-center font-semibold text-ink hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring";

type LineRequestErrorCode = "LINE_BINDING_CONFLICT" | "CURRENT_PASSWORD_REQUIRED";

class LineRequestError extends Error {
  constructor(message: string, readonly currentPasswordError?: string, readonly retryAfter = 0, readonly code?: LineRequestErrorCode, readonly status?: number) {
    super(message);
    this.name = "LineRequestError";
  }
}

/** The request or its answer was lost, so the server may or may not have acted. */
class LineConnectionError extends Error {
  constructor() {
    super("The LINE account request got no answer");
    this.name = "LineConnectionError";
  }
}

/** Only our server's Thai message or fixed copy: a browser or LIFF error text never reaches the screen. */
function requestFailureMessage(error: unknown): string {
  if (error instanceof LineRequestError) return error.message;
  return error instanceof LineConnectionError ? connectionFailureMessage : safeFailure;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function responseRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(safeFailure);
  return value;
}

function parseIntent(value: unknown): Intent {
  const record = responseRecord(value);
  if (typeof record.intentId !== "string" || typeof record.challenge !== "string") throw new Error(safeFailure);
  return { intentId: record.intentId, challenge: record.challenge };
}

/** Fails safe: the password is left out only on an explicit `false` together with a name to show. */
function parseLinkIntent(value: unknown): { intent: Intent; passwordRequired: boolean; demiAccountName: string | null } {
  const record = responseRecord(value);
  const demiAccountName = typeof record.demiAccountName === "string" ? record.demiAccountName.trim() || null : null;
  return { intent: parseIntent(value), passwordRequired: record.passwordRequired !== false || !demiAccountName, demiAccountName };
}

/** Display only: the server verifies the raw ID token itself and never receives this name. */
function readLineDisplayName(): string | null {
  try {
    const name: unknown = liff.getDecodedIDToken()?.name;
    return typeof name === "string" && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

function parseMenuResult(value: unknown): { presentation: MenuPresentation } {
  const record = responseRecord(value);
  if (typeof record.presentation !== "string" || !menuStates.has(record.presentation as MenuPresentation)) {
    throw new Error(safeFailure);
  }
  return { presentation: record.presentation as MenuPresentation };
}

function parseCleanupResult(value: unknown): { cleanup: CleanupPresentation; disconnection?: LineDisconnectionStatus } {
  const record = responseRecord(value);
  if (typeof record.cleanup !== "string" || !cleanupStates.has(record.cleanup as CleanupPresentation)) {
    throw new Error(safeFailure);
  }
  const disconnection = disconnectionStatusSchema.safeParse(record.disconnection);
  return { cleanup: record.cleanup as CleanupPresentation, ...(disconnection.success ? { disconnection: disconnection.data } : {}) };
}

/** Only SIGNED_OUT carries server evidence that the UNLINK committed. */
type SignOutAttempt =
  | { outcome: "SIGNED_OUT" | "SESSION_ABSENT"; redirectTo: string }
  | { outcome: "NOT_COMMITTED" | "SESSION_CHANGED" | "PROOF_EXPIRED" | "FAILED" };

const sessionChangedMessage = "บัญชีที่เข้าสู่ระบบในเครื่องนี้เปลี่ยนไปแล้ว ระบบจึงไม่ออกจากระบบให้ กรุณาโหลดหน้าอีกครั้งเพื่อดูสถานะล่าสุด";
const sessionAbsentMessage = "การเข้าสู่ระบบ DEMI สิ้นสุดแล้ว ระบบจึงยืนยันผลการยกเลิกการเชื่อมต่อ LINE ไม่ได้ กรุณาเข้าสู่ระบบอีกครั้งเพื่อตรวจสอบสถานะ";
const isLoginPath = (value: unknown): value is string => typeof value === "string" && value.startsWith("/login");

/**
 * Asks the server to end the DEMI session only if the submitted UNLINK intent
 * committed for this exact session. Read-only for LINE: never resends Unlink.
 */
async function postLineSignOut(unlinkIntent: Intent): Promise<SignOutAttempt> {
  let response: Response;
  let value: unknown;
  try {
    response = await fetch("/api/line/account/sign-out", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(unlinkIntent),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    value = await response.json();
  } catch {
    return { outcome: "FAILED" };
  }
  const record = isRecord(value) ? value : {};
  if (response.ok) {
    // Same-origin login path only; the server fixes the destination.
    return record.status === "SIGNED_OUT" && isLoginPath(record.redirectTo)
      ? { outcome: "SIGNED_OUT", redirectTo: record.redirectTo }
      : { outcome: "FAILED" };
  }
  if (response.status === 401 && record.code === "SESSION_ABSENT") {
    return isLoginPath(record.redirectTo) ? { outcome: "SESSION_ABSENT", redirectTo: record.redirectTo } : { outcome: "FAILED" };
  }
  if (response.status === 409 && (record.code === "NOT_COMMITTED" || record.code === "SESSION_CHANGED" || record.code === "PROOF_EXPIRED")) {
    return { outcome: record.code };
  }
  // The server can no longer match this proof (for example an expired intent was removed).
  if (response.status === 403) return { outcome: "PROOF_EXPIRED" };
  return { outcome: "FAILED" };
}

export async function refreshLineAccountFriendship(options?: { checkMenu: true; signal: AbortSignal }): Promise<Pick<InitialStatus, "reachability" | "cleanupState" | "menuState"> & { reconciliationPending?: boolean; accountChanged?: boolean }> {
  const idToken = liff.getIDToken();
  const accessToken = liff.getAccessToken();
  if (!idToken || !accessToken) throw new Error(safeFailure);
  const response = await fetch(options ? "/api/line/account/status" : "/api/line/account/reachability", {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idToken, accessToken }),
    signal: options?.signal ?? AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    if (response.status === 429 && options) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new LineRequestError("ตรวจสอบสถานะบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่", undefined,
        Number.isInteger(seconds) && seconds > 0 && seconds <= 300 ? seconds : 60);
    }
    throw new Error("ยังตรวจสอบสถานะ LINE ไม่สำเร็จ กรุณาลองใหม่ภายหลัง");
  }
  const value = responseRecord(await response.json());
  const reachability = value.reachability;
  const cleanupState = value.cleanupState;
  const menuState = value.menuState;
  if (options && value.reconciliation !== "CHECKED" && value.reconciliation !== "PENDING") throw new Error(safeFailure);
  if (
    (reachability !== "FRIEND" && reachability !== "NOT_FRIEND" && reachability !== "UNKNOWN" && reachability !== null) ||
    (cleanupState !== null && (typeof cleanupState !== "string" || !cleanupStates.has(cleanupState as CleanupPresentation))) ||
    (menuState !== null && (typeof menuState !== "string" || !menuStates.has(menuState as MenuPresentation)))
  ) {
    throw new Error(safeFailure);
  }
  return {
    reachability,
    cleanupState: cleanupState as InitialStatus["cleanupState"],
    menuState: menuState as InitialStatus["menuState"],
    ...(options ? { reconciliationPending: value.reconciliation === "PENDING", accountChanged: value.status !== "LINKED" } : {}),
  };
}

export async function requestLineFriendshipAndRefresh(): Promise<Pick<InitialStatus, "reachability" | "cleanupState" | "menuState">> {
  await liff.requestFriendship();
  return refreshLineAccountFriendship();
}

export function closeLineLiffWindow(isInClient: boolean): void {
  if (isInClient) liff.closeWindow();
}

type LineAccountScreenProps = {
  lifecycleReadiness: LineAccountLifecycleReadiness;
  notificationPreference?: AppointmentNotificationPreferenceView | null;
  preferenceUiGeneration: number;
  relinkEligibility: RelinkEligibility;
  recoveryContent?: React.ReactNode;
  currentPassword: string;
  currentPasswordError: string;
  /** False only when the server accepted the recent sign-in and the DEMI account name is shown. */
  passwordRequired?: boolean;
  demiAccountName?: string | null;
  lineDisplayName?: string | null;
  initial: InitialStatus;
  accountStatus: InitialStatus["status"];
  canUnlink: boolean;
  linePasswordRecoveryAvailable: boolean;
  liffState: LiffState;
  isInClient: boolean;
  friendshipSupported: boolean;
  canRefreshReachability: boolean;
  reachabilityBusy: boolean;
  friendshipBusy: boolean;
  friendshipWarning: boolean;
  view: ViewState;
  successAction: SuccessAction;
  message: string;
  providerWarning: boolean;
  /** Remote settlement observed by the committed unlink; null when it could not be read. */
  unlinkDisconnection?: LineDisconnectionStatus | null;
  signOut?: LineSignOutState;
  confirmationRef: React.RefObject<HTMLButtonElement | null>;
  onStartLineLogin: () => void;
  onBeginLink: () => void;
  /** The single Disconnection: unlink, deauthorize where provable, then end the DEMI session. */
  onBeginUnlink: () => void;
  onRetrySignOut?: () => void;
  onConfirmLink: () => void;
  onCurrentPasswordChange: (value: string) => void;
  onConfirmUnlink: () => void;
  onRequestFriendship: () => void;
  onRefreshReachability: () => void;
  onReturnToLine: () => void;
  onCancel: () => void;
  onRestart: () => void;
  onReload: () => void;
  menuCheckPending?: boolean;
  menuCheckComplete?: boolean;
  statusCheckMessage?: string;
  statusRetryAfter?: number;
  /** Server-built Workspace LIFF URL (null when not configured); used only inside the Account LIFF. */
  workspaceLiffUrl?: string | null;
};

/** COPY-DISTILL F9: one short title per linked LINE state; the action under it says what to do. */
export function selectLineReadinessMessage(input: { friendshipWarning: boolean; notFriend: boolean; menuReady: boolean; menuPending: boolean; menuState: InitialStatus["menuState"]; menuCheckPending: boolean }): string {
  if (input.friendshipWarning) return "ตรวจสอบไม่ได้";
  if (input.notFriend) return "ต้องเพิ่มเพื่อน";
  if (input.menuReady) return "พร้อมใช้งาน";
  if (!input.menuPending) return "ตรวจสอบไม่ได้";
  // A checked, not-ready menu must not read as still in progress (UNKNOWN/null/check pending only).
  return input.menuState === "UNKNOWN" || input.menuState === null || input.menuCheckPending ? "กำลังตั้งค่าเมนู" : "เมนูยังไม่พร้อม";
}

export function LineAccountScreen({
  workspaceLiffUrl = null,
  lifecycleReadiness,
  notificationPreference,
  preferenceUiGeneration,
  relinkEligibility,
  recoveryContent,
  currentPassword,
  currentPasswordError,
  passwordRequired = true,
  demiAccountName = null,
  lineDisplayName = null,
  initial,
  accountStatus,
  canUnlink,
  linePasswordRecoveryAvailable,
  liffState,
  isInClient,
  friendshipSupported,
  canRefreshReachability,
  reachabilityBusy,
  friendshipBusy,
  friendshipWarning,
  view,
  successAction,
  message,
  unlinkDisconnection,
  signOut = { state: "IDLE" },
  confirmationRef,
  onStartLineLogin,
  onBeginLink,
  onBeginUnlink,
  onRetrySignOut,
  onConfirmLink,
  onCurrentPasswordChange,
  onConfirmUnlink,
  onRequestFriendship,
  onRefreshReachability,
  onReturnToLine,
  onCancel,
  onRestart,
  onReload,
  menuCheckPending = false,
  statusCheckMessage = "",
  statusRetryAfter = 0,
}: LineAccountScreenProps): React.JSX.Element {
  const busy = view === "BUSY";
  const statusCheckDisabled = busy || view === "UNLINK_CONFIRM" || reachabilityBusy || friendshipBusy || statusRetryAfter > 0;
  const linked = accountStatus === "LINKED" || (accountStatus === "INELIGIBLE" && canUnlink);
  const busyMessage = linked
    ? "กำลังยกเลิกการเชื่อมต่อ LINE..."
    : "กำลังเชื่อมบัญชี LINE...";
  const menuReady = accountStatus === "LINKED" && initial.reachability === "FRIEND" && initial.menuState === "APPLIED" && !menuCheckPending && !friendshipWarning;
  const notFriend = accountStatus === "LINKED" && initial.reachability === "NOT_FRIEND";
  const hasFriendshipAction = notFriend && (
    (friendshipSupported && liffState === "READY") || liffState === "LOGIN_REQUIRED"
  );
  const showReachabilityRetry = accountStatus === "LINKED" && canRefreshReachability &&
    !menuReady &&
    (initial.reachability === "UNKNOWN" || initial.reachability === "NOT_FRIEND" || initial.reachability === null);

  const menuPending = accountStatus === "LINKED" && initial.reachability === "FRIEND" && !menuReady;
  const linkedNames = [["บัญชี DEMI", demiAccountName], ["บัญชี LINE", lineDisplayName]].filter(([, name]) => name);
  const readinessMessage = selectLineReadinessMessage({ friendshipWarning, notFriend, menuReady, menuPending, menuState: initial.menuState, menuCheckPending });

  return (
    <main className="min-h-dvh bg-canvas px-4 py-8 text-ink sm:py-12">
      <div className="mx-auto w-full max-w-xl">
        <header className="mb-8">
          {/* Same Account LIFF -> Workspace LIFF resolver as the web link below; ordinary browsers keep "/". */}
          <LineWorkspaceLink workspaceLiffUrl={workspaceLiffUrl} webHref="/" className="inline-flex min-h-11 items-center text-sm font-semibold text-brand underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring">
            DEMI
          </LineWorkspaceLink>
          <h1 className="mt-5 text-3xl">บัญชี LINE</h1>
        </header>

        <section className="rounded-panel border border-line bg-surface p-5 shadow-surface sm:p-7" aria-labelledby="line-account-status">
          {view === "SUCCESS" ? (
            <div className="space-y-4" role="status" aria-live="polite">
              <h2 id="line-account-status" className="text-2xl font-semibold text-success">
                {successAction === "LINK" ? readinessMessage : "ยกเลิกการเชื่อมต่อ LINE แล้ว"}
              </h2>
              {successAction === "LINK" ? (
                <>
                  <p className="text-base text-ink">เชื่อมบัญชี LINE แล้ว</p>
                  {initial.reachability === "NOT_FRIEND" && friendshipSupported && liffState === "READY" ? (
                    <button type="button" disabled={statusCheckDisabled} onClick={onRequestFriendship} className={primaryButtonClass}>
                      {friendshipBusy ? "กำลังเปิดหน้าเพิ่มเพื่อน..." : "เพิ่ม DEMI เป็นเพื่อน"}
                    </button>
                  ) : null}
                  {initial.reachability === "NOT_FRIEND" && !friendshipSupported && liffState !== "LOGIN_REQUIRED" ? (
                    <p className="text-sm text-muted">เพิ่ม DEMI เป็นเพื่อนในแชท LINE แล้วกดตรวจสอบอีกครั้ง</p>
                  ) : null}
                  {initial.reachability === "NOT_FRIEND" && liffState === "LOGIN_REQUIRED" ? (
                    <button type="button" onClick={onStartLineLogin} className={primaryButtonClass}>เข้าสู่ระบบ LINE</button>
                  ) : null}
                  {showReachabilityRetry ? (
                    <button type="button" disabled={statusCheckDisabled} onClick={onRefreshReachability} className={secondaryButtonClass}>
                      {reachabilityBusy ? "กำลังตรวจสอบ..." : "ตรวจสอบอีกครั้ง"}
                    </button>
                  ) : null}
                </>
              ) : (
                <>
                  {unlinkDisconnection ? <LineDisconnectionNotice status={unlinkDisconnection} /> : (
                    <p className="rounded-control bg-warning-soft px-4 py-3 text-sm text-warning">
                      หยุดการเชื่อมต่อแล้ว แต่ยังยืนยันกับ LINE ไม่ได้
                    </p>
                  )}
                  {signOut.state === "IDLE" || signOut.state === "PENDING" ? (
                    <p role="status" className="text-sm text-muted">กำลังออกจากระบบ DEMI…</p>
                  ) : null}
                  {signOut.state === "REDIRECTING" ? (
                    <div className="space-y-3">
                      <p role="status" className="text-sm text-muted">ออกจากระบบ DEMI แล้ว กำลังไปหน้าเข้าสู่ระบบ</p>
                      <Link href={signOut.redirectTo} className={primaryButtonClass}>ไปหน้าเข้าสู่ระบบ DEMI</Link>
                    </div>
                  ) : null}
                  {signOut.state === "SESSION_CHANGED" ? (
                    <div className="space-y-3 rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="alert">
                      <p>ยกเลิกการเชื่อมต่อ LINE แล้ว แต่{sessionChangedMessage}</p>
                      <button type="button" onClick={onReload} className={secondaryButtonClass}>โหลดหน้าอีกครั้ง</button>
                    </div>
                  ) : null}
                  {signOut.state === "PROOF_EXPIRED" ? (
                    <div className="space-y-3 rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="alert">
                      <p>ยกเลิกการเชื่อมต่อ LINE แล้ว กรุณาออกจากระบบ DEMI เอง</p>
                      <LineDemiAccountSwitch label="ออกจากระบบ DEMI" className={secondaryButtonClass} />
                    </div>
                  ) : null}
                  {signOut.state === "FAILED" ? (
                    <div className="space-y-3 rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="alert">
                      <p>ยกเลิกการเชื่อมต่อ LINE แล้ว แต่ยังออกจากระบบ DEMI ไม่สำเร็จ บัญชี DEMI นี้ยังเข้าสู่ระบบอยู่ในเครื่องนี้</p>
                      <button type="button" onClick={onRetrySignOut} className={secondaryButtonClass}>ลองออกจากระบบอีกครั้ง</button>
                    </div>
                  ) : null}
                </>
              )}
              {successAction !== "LINK" ? null : isInClient ? (
                <button type="button" onClick={onReturnToLine} className={!menuReady ? secondaryButtonClass : primaryButtonClass}>
                  กลับไปที่ LINE
                </button>
              ) : (
                <p className="rounded-control bg-surface-muted px-4 py-3 text-sm text-muted">
                  กลับไปที่แชท LINE เพื่อใช้งานต่อ
                </p>
              )}
            </div>
          ) : (
            <>
              {linked ? (
                <div className="space-y-4">
                  <div>
                    <h2 id="line-account-status" className={`flex items-center gap-2 text-2xl font-semibold ${menuReady ? "text-success" : "text-ink"}`}>
                      {menuReady ? <svg aria-hidden="true" className="h-6 w-6 shrink-0" fill="none" viewBox="0 0 24 24">
                        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
                        <path d="m7.5 12.5 3 3 6-7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
                      </svg> : null}
                      {accountStatus === "INELIGIBLE" ? "ยังไม่มีเมนู LINE" : readinessMessage}
                    </h2>
                    <p className="mt-2 text-base text-muted">เชื่อมบัญชี LINE แล้ว</p>
                  </div>
                  {notFriend && friendshipSupported && liffState === "READY" ? (
                    <button type="button" disabled={statusCheckDisabled} onClick={onRequestFriendship} className={primaryButtonClass}>
                      {friendshipBusy ? "กำลังเปิดหน้าเพิ่มเพื่อน..." : "เพิ่ม DEMI เป็นเพื่อน"}
                    </button>
                  ) : notFriend && liffState === "LOGIN_REQUIRED" ? (
                    <button type="button" onClick={onStartLineLogin} className={primaryButtonClass}>เข้าสู่ระบบ LINE</button>
                  ) : null}

                  {notFriend && !friendshipSupported && liffState !== "LOGIN_REQUIRED" ? (
                    <p className="text-sm text-muted">เพิ่ม DEMI เป็นเพื่อนในแชท LINE แล้วกดตรวจสอบอีกครั้ง</p>
                  ) : null}


                  {isInClient ? (
                    <button
                      type="button"
                      onClick={onReturnToLine}
                      className={menuReady ? primaryButtonClass : secondaryButtonClass}
                    >
                      กลับไปที่ LINE
                    </button>
                  ) : (
                    <p className="text-sm text-muted">กลับไปที่แชท LINE เพื่อใช้งานต่อ</p>
                  )}

                  {showReachabilityRetry ? (
                    <button type="button" disabled={statusCheckDisabled} onClick={onRefreshReachability} className={secondaryButtonClass}>
                      {reachabilityBusy ? "กำลังตรวจสอบ..." : "ตรวจสอบอีกครั้ง"}
                    </button>
                  ) : null}

                  {liffState === "UNAVAILABLE" ? (
                    <div className="space-y-3">
                      <p role="status" className="text-sm text-muted">ยังเปิดข้อมูล LINE ไม่ได้</p>
                      <button type="button" onClick={onReload} className={secondaryButtonClass}>ลองอีกครั้ง</button>
                    </div>
                  ) : null}

                  {canUnlink && view === "READY" ? (
                    <button type="button" disabled={busy || reachabilityBusy || friendshipBusy} onClick={onBeginUnlink} className={secondaryButtonClass}>
                      {unlinkLabel}
                    </button>
                  ) : null}
                  {lifecycleReadiness.state === "DEGRADED" ? (
                    <p className="rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="status" aria-live="polite">
                      ตรวจสอบกับ LINE ไม่ได้ในขณะนี้ คุณยังยกเลิกการเชื่อมต่อได้
                    </p>
                  ) : null}
                </div>
              ) : (
                <>
                  <h2 id="line-account-status" tabIndex={-1} className="text-xl">{accountStatus === "UNLINKED" ? relinkEligibility === "BLOCKED" ? "ตรวจสอบ LINE ก่อนเชื่อมใหม่" : "ยังไม่ได้เชื่อม LINE" : "บัญชี LINE"}</h2>
                  <p className="mt-2 text-base text-muted" aria-live="polite">
                    {accountStatus === "UNAUTHENTICATED" && "เข้าสู่ระบบ DEMI ก่อนเชื่อม LINE"}
                    {accountStatus === "INELIGIBLE" && "บัญชีนี้ยังใช้ LINE ไม่ได้"}
                    {accountStatus === "UNAVAILABLE" && "ยังโหลดข้อมูลไม่ได้"}
                  </p>

                  {accountStatus === "UNAUTHENTICATED" ? (
                    <div className="mt-6">
                      <p className="mb-4 text-sm leading-6 text-muted">ใช้เลขบัตรประชาชนและรหัสผ่าน DEMI</p>
                      <Link href="/login?returnTo=%2Fline%2Faccount" className={primaryButtonClass}>
                        เข้าสู่ระบบ DEMI
                      </Link>
                      {linePasswordRecoveryAvailable ? (
                        <section className="mt-7 border-t border-line pt-6" aria-labelledby="line-recovery-request-title">
                          <h3 id="line-recovery-request-title" className="text-lg font-semibold text-ink">ลืมรหัสผ่าน?</h3>
                          <p className="mt-2 text-sm leading-6 text-muted">ขอลิงก์ตั้งรหัสผ่านใหม่ทาง LINE ที่ผูกกับบัญชี DEMI ของคุณ</p>
                          <LinePasswordRecoveryRequestForm />
                        </section>
                      ) : (
                        <section className="mt-7 border-t border-line pt-6" aria-labelledby="line-recovery-unavailable-title">
                          <h3 id="line-recovery-unavailable-title" className="text-lg font-semibold text-ink">กู้คืนรหัสผ่านผ่าน LINE ยังไม่พร้อมให้บริการ</h3>
                          <p className="mt-2 text-sm leading-6 text-muted">กรุณาติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและขอรีเซ็ตรหัสผ่าน</p>
                          <Link className="mt-3 inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-focus-ring" href="/recover#recover-hospital">ดูวิธีติดต่อโรงพยาบาล</Link>
                        </section>
                      )}
                    </div>
                  ) : null}

                  {accountStatus === "UNAVAILABLE" ? (
                    <button type="button" onClick={onReload} className={secondaryButtonClass + " mt-6"}>ลองอีกครั้ง</button>
                  ) : null}

                  {accountStatus === "UNLINKED" ? (
                    <div className="mt-6 space-y-4">
                      {lifecycleReadiness.state === "DEGRADED" ? (
                        <div className="space-y-3 rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="status" aria-live="polite">
                          <p>ตรวจสอบสถานะ LINE ไม่ได้ในขณะนี้ คุณยังใช้ DEMI ได้ตามปกติ</p>
                          <button type="button" onClick={onReload} className={secondaryButtonClass}>ตรวจสอบสถานะอีกครั้ง</button>
                        </div>
                      ) : null}
                      {relinkEligibility === "ELIGIBLE" && liffState === "LOGIN_REQUIRED" ? (
                        <div className="space-y-3">
                          <p className="text-sm leading-6 text-muted">เข้าสู่ระบบ LINE เพื่อเลือกบัญชีที่จะเชื่อม</p>
                          <button type="button" onClick={onStartLineLogin} className={primaryButtonClass}>เข้าสู่ระบบ LINE</button>
                        </div>
                      ) : null}
                      {relinkEligibility === "ELIGIBLE" && liffState === "READY" && view === "READY" ? (
                        <button type="button" disabled={busy} onClick={onBeginLink} className={primaryButtonClass}>
                          เชื่อมบัญชี LINE นี้
                        </button>
                      ) : null}
                      {relinkEligibility === "ELIGIBLE" && liffState === "LOADING" ? (
                        <p role="status" className="rounded-control bg-surface-muted px-4 py-3 text-sm text-muted">กำลังเตรียมการเชื่อมต่อ LINE…</p>
                      ) : null}
                      {relinkEligibility === "ELIGIBLE" && liffState === "UNAVAILABLE" ? (
                        <div className="space-y-3">
                          <p role="status" className="rounded-control bg-surface-muted px-4 py-3 text-sm text-muted">ยังเปิดการเชื่อมต่อ LINE ไม่ได้</p>
                          <button type="button" onClick={onReload} className={secondaryButtonClass}>ลองอีกครั้ง</button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {(accountStatus === "UNLINKED" || accountStatus === "INELIGIBLE") && view === "READY" ? (
                    <div className="mt-4">
                      <LineDemiAccountSwitch label="ใช้บัญชี DEMI อื่น" className={secondaryButtonClass}
                        hint="ออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีอื่น" />
                    </div>
                  ) : null}
                </>
              )}

              {view === "LINK_CONFIRM" ? (
                <div className="mt-6 rounded-control border border-line bg-surface-muted p-4" aria-labelledby="link-confirm-title">
                  <h3 id="link-confirm-title" tabIndex={-1} className="text-lg">ยืนยันการเชื่อมบัญชี</h3>
                  {linkedNames.length > 0 ? (
                    <>
                      <p className="mt-2 text-sm text-muted">ตรวจสอบว่าเป็นบัญชีของผู้ใช้คนเดียวกัน</p>
                      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-base leading-6">
                        {linkedNames.map(([label, name]) => (
                          <div className="contents" key={label}>
                            <dt className="text-muted">{label}</dt>
                            <dd className="break-words font-semibold text-ink">{name}</dd>
                          </div>
                        ))}
                      </dl>
                    </>
                  ) : null}
                  {passwordRequired ? (
                    <>
                      <p className="mt-4 text-sm text-muted">กรุณายืนยันรหัสผ่าน DEMI เพื่อเชื่อมกับบัญชี LINE นี้</p>
                      <label htmlFor="line-link-current-password" className="mt-4 grid gap-1 text-sm font-medium text-ink">
                        รหัสผ่านบัญชี DEMI ปัจจุบัน
                        <PasswordInput
                          autoComplete="current-password"
                          aria-describedby={currentPasswordError ? "line-link-current-password-error" : undefined}
                          aria-invalid={currentPasswordError ? true : undefined}
                          className="min-h-12 rounded-control border border-line-strong bg-surface px-3 text-base text-ink focus-visible:outline-2 focus-visible:outline-focus-ring"
                          disabled={busy}
                          id="line-link-current-password"
                          name="currentPassword"
                          onChange={(event) => onCurrentPasswordChange(event.target.value)}
                          required
                          value={currentPassword}
                        />
                        {currentPasswordError ? <span id="line-link-current-password-error" className="font-normal text-danger">{currentPasswordError}</span> : null}
                      </label>
                    </>
                  ) : null}
                  {message ? <p className="mt-2 text-sm text-danger" role="alert">{message}</p> : null}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <button ref={confirmationRef} type="button" disabled={busy || (passwordRequired && !currentPassword)} onClick={onConfirmLink} className={primaryButtonClass}>ยืนยันเชื่อมบัญชี</button>
                    <button type="button" disabled={busy} onClick={onCancel} className={secondaryButtonClass}>กลับ</button>
                  </div>
                  <div className="mt-3">
                    <LineDemiAccountSwitch label="ใช้บัญชี DEMI อื่น" className={secondaryButtonClass} disabled={busy}
                      hint="ออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีอื่น" />
                  </div>
                </div>
              ) : null}

              {view === "UNLINK_CONFIRM" ? (
                <div className="mt-6 rounded-control border border-danger/40 bg-danger-soft p-4" aria-labelledby="unlink-confirm-title">
                  <h3 id="unlink-confirm-title" className="text-base">ยกเลิกการเชื่อมต่อ LINE?</h3>
                  <p className="mt-2 text-sm text-ink">LINE จะใช้เข้าถึง DEMI ไม่ได้ และระบบจะออกจากบัญชี DEMI ของคุณ ข้อมูลเดิมไม่ถูกลบ</p>
                  {lifecycleReadiness.state !== "READY" ? <p className="mt-2 text-sm text-warning">ขณะนี้ยังยืนยันการถอนสิทธิ์จาก LINE ไม่ได้</p> : null}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <button ref={confirmationRef} type="button" disabled={busy} onClick={onConfirmUnlink} className="min-h-12 rounded-control bg-danger px-4 py-3 font-semibold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring">ยืนยันยกเลิก</button>
                    <button type="button" disabled={busy} onClick={onCancel} className={secondaryButtonClass}>กลับ</button>
                  </div>
                </div>
              ) : null}

              {busy ? <p className="mt-5 flex items-center gap-2 text-sm text-muted" role="status"><LoadingIndicator size="sm" />{busyMessage}</p> : null}
              {view === "FAILURE" ? (
                <div className="mt-5 space-y-3">
                  <p className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">{message || safeFailure}</p>
                  <button type="button" onClick={onRestart} className={secondaryButtonClass}>ลองใหม่</button>
                </div>
              ) : null}
              {view === "LINK_UNCONFIRMED" ? (
                <div className="mt-5 space-y-3">
                  <p className="rounded-control bg-warning-soft px-4 py-3 text-sm text-warning" role="alert">{linkUnconfirmedMessage}</p>
                  <button type="button" onClick={onReload} className={primaryButtonClass}>โหลดหน้าอีกครั้ง</button>
                </div>
              ) : null}
              {view === "LINK_CONFLICT" ? (
                <div className="mt-5 space-y-3">
                  <p className="rounded-control bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">{linkConflictMessage}</p>
                  <LineDemiAccountSwitch label="ใช้บัญชี DEMI อื่น" className={primaryButtonClass}
                    hint="ออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีอื่น" />
                  <button type="button" onClick={onRestart} className={secondaryButtonClass}>ลองใหม่</button>
                </div>
              ) : null}
            </>
          )}
          {recoveryContent}
        </section>

        {accountStatus === "LINKED" && view !== "BUSY" ? (
          <div className="mt-5 space-y-3 text-sm leading-6 text-muted">
            {reachabilityBusy ? <p>กำลังตรวจสอบสถานะ LINE และเมนู…</p> : null}
            {friendshipWarning ? <p>{statusCheckMessage || "ยังตรวจสอบสถานะ LINE ไม่สำเร็จ กรุณาลองใหม่ภายหลัง"} คุณยังใช้ DEMI ผ่านเว็บได้</p> : null}
            {statusRetryAfter > 0 ? <p>กรุณารอประมาณ {statusRetryAfter} วินาทีก่อนตรวจสอบอีกครั้ง</p> : null}
            {menuPending ? (
              <>
                {canRefreshReachability ? (
                  <button type="button" onClick={onRefreshReachability} disabled={statusCheckDisabled} aria-busy={reachabilityBusy} className={secondaryButtonClass}>
                    {reachabilityBusy ? "กำลังตรวจสอบ…" : "ตรวจสอบสถานะเมนูอีกครั้ง"}
                  </button>
                ) : liffState === "LOGIN_REQUIRED" ? (
                  <button type="button" onClick={onStartLineLogin} className={secondaryButtonClass}>เข้าสู่ระบบ LINE เพื่อตรวจสอบสถานะ</button>
                ) : <p>กรุณาเปิดหน้าบัญชีจากแชต DEMI เพื่อตรวจสอบสถานะ LINE</p>}
              </>
            ) : null}
            {!menuReady && !menuPending && liffState === "LOGIN_REQUIRED" && !hasFriendshipAction ? (
              <button type="button" onClick={onStartLineLogin} className={secondaryButtonClass}>เข้าสู่ระบบ LINE เพื่อตรวจสอบสถานะ</button>
            ) : null}
            {view === "SUCCESS" && liffState === "UNAVAILABLE" ? (
              <button type="button" onClick={onReload} className={secondaryButtonClass}>ลองเปิด LINE อีกครั้ง</button>
            ) : null}
          </div>
        ) : null}

        <div className="mt-5 space-y-3 text-sm leading-6 text-muted">
          {!isInClient ? <p>หากเปิดแอป LINE ไม่ได้ ใช้ DEMI ผ่านเว็บได้</p> : null}
          {/* Account LIFF -> Workspace LIFF transition inside LINE; the existing /app link elsewhere. */}
          <LineWorkspaceLink workspaceLiffUrl={workspaceLiffUrl} className={secondaryButtonClass}>ใช้งาน DEMI ผ่านเว็บ</LineWorkspaceLink>
        </div>

        {notificationPreference ? <AppointmentNotificationPreference key={preferenceUiGeneration} initial={notificationPreference} /> : null}

      </div>
    </main>
  );
}

export function LineAccountClient({
  initial,
  liffId,
  publicOrigin,
  linePasswordRecoveryAvailable,
  disconnection,
  recoveryHandoffScope = null,
  lifecycleReadiness,
  notificationPreference,
  workspaceLiffUrl = null,
}: {
  initial: InitialStatus;
  liffId: string | null;
  publicOrigin: string;
  linePasswordRecoveryAvailable: boolean;
  disconnection?: LineDisconnectionStatus;
  /** Server-derived for the current DEMI session; null disables handoff resume. */
  recoveryHandoffScope?: string | null;
  lifecycleReadiness: LineAccountLifecycleReadiness;
  notificationPreference?: AppointmentNotificationPreferenceView | null;
  workspaceLiffUrl?: string | null;
}): React.JSX.Element {
  const termination = disconnection;
  const [liffState, setLiffState] = useState<LiffState>(liffId ? "LOADING" : "UNAVAILABLE");
  const [view, setView] = useState<ViewState>("READY");
  const [intent, setIntent] = useState<Intent | null>(null);
  const [message, setMessage] = useState("");
  const [providerWarning, setProviderWarning] = useState(false);
  const [accountStatus, setAccountStatus] = useState(initial.status);
  const [canUnlink, setCanUnlink] = useState(initial.canUnlink);
  const [summary, setSummary] = useState(initial);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [menuCheckPending, setMenuCheckPending] = useState(false);
  const [menuCheckComplete, setMenuCheckComplete] = useState(false);
  const [statusCheckMessage, setStatusCheckMessage] = useState("");
  const [statusRetryAfter, setStatusRetryAfter] = useState(0);
  const statusRequest = useRef<AbortController | null>(null);
  const [friendshipBusy, setFriendshipBusy] = useState(false);
  const [isInClient, setIsInClient] = useState(false);
  const [friendshipSupported, setFriendshipSupported] = useState(false);
  const [canRefreshReachability, setCanRefreshReachability] = useState(false);
  const [successAction, setSuccessAction] = useState<SuccessAction>(null);
  const [unlinkDisconnection, setUnlinkDisconnection] = useState<LineDisconnectionStatus | null>(null);
  const [signOut, setSignOut] = useState<LineSignOutState>({ state: "IDLE" });
  // Synchronous fences: a second click can arrive before React re-renders.
  const unlinkRunning = useRef(false);
  const signOutRunning = useRef(false);
  // The submitted UNLINK intent, memory only: the server's evidence for which session may end.
  const unlinkProof = useRef<Intent | null>(null);
  const lastAction = useRef<"LINK" | "UNLINK" | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [currentPasswordError, setCurrentPasswordError] = useState("");
  const [passwordRequired, setPasswordRequired] = useState(true);
  /** Of the session that created the intent, not of the session that rendered this page. */
  const [demiAccountName, setDemiAccountName] = useState<string | null>(null);
  const [lineDisplayName, setLineDisplayName] = useState<string | null>(null);
  const focusPasswordField = useRef(false);
  const [appointmentPreference, setAppointmentPreference] = useState(notificationPreference);
  const [preferenceUiGeneration, setPreferenceUiGeneration] = useState(0);
  const refreshAttempted = useRef(false);
  const initialSummary = useRef(initial);
  const confirmationRef = useRef<HTMLButtonElement>(null);
  const privateRoot = useRef<HTMLDivElement>(null);
  const previousView = useRef(view);
  const relinkEligibility: RelinkEligibility = lifecycleReadiness.state === "READY"
    ? termination?.canRelink ? "ELIGIBLE" : "BLOCKED"
    : "UNVERIFIED";


  useEffect(() => {
    if (!liffId) return;
    if (disconnection && !disconnection.canRelink) return;
    let active = true;
    initializeLineAccountLiff(liffId).then(() => {
      if (!active) return;
      const loggedIn = liff.isLoggedIn();
      const inClient = liff.isInClient();
      setIsInClient(inClient);
      // This LIFF browser session is now in the Account LIFF (presentation state, never authority).
      if (inClient) recordCurrentLiffBrowserEntry("ACCOUNT");
      let supportsFriendship = false;
      try {
        supportsFriendship = inClient && liff.getContext()?.viewType === "full";
      } catch {
        supportsFriendship = false;
      }
      setFriendshipSupported(supportsFriendship);
      setCanRefreshReachability(loggedIn);
      setLiffState(loggedIn ? "READY" : "LOGIN_REQUIRED");
      const owned = initialSummary.current;
      const useful = (owned.canUnlink || (owned.status === "UNLINKED" && owned.cleanupState !== null && owned.cleanupState !== "CONFIRMED_CLEAN")) &&
        (owned.reachability === "UNKNOWN" || owned.reachability === "NOT_FRIEND");
      if (!loggedIn || !useful || refreshAttempted.current) return;
      refreshAttempted.current = true;
      setRefreshBusy(true);
      void refreshLineAccountFriendship().then((updated) => {
        if (active) {
          setSummary((current) => ({ ...current, ...updated }));
        }
      }).catch(() => {
        if (active) setRefreshFailed(true);
      }).finally(() => {
        if (active) setRefreshBusy(false);
      });
    }).catch(() => {
      if (active) {
        setLiffState("UNAVAILABLE");
        setCanRefreshReachability(false);
        setFriendshipSupported(false);
      }
    });
    return () => { active = false; };
  }, [liffId, disconnection]);

  useEffect(() => {
    const hide = (): void => {
      const request = statusRequest.current;
      statusRequest.current = null;
      request?.abort();
      if (privateRoot.current) { privateRoot.current.hidden = true; privateRoot.current.inert = true; }
    };
    const restore = (event: PageTransitionEvent): void => { if (event.persisted) { hide(); window.location.reload(); } };
    const history = (): void => { hide(); window.location.reload(); };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("popstate", history);
    return () => { window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", restore); window.removeEventListener("popstate", history); };
  }, []);

  useEffect(() => {
    if (view === "LINK_CONFIRM") {
      privateRoot.current?.querySelector<HTMLElement>(focusPasswordField.current ? "#line-link-current-password" : "#link-confirm-title")?.focus();
      focusPasswordField.current = false;
    }
    if (view === "UNLINK_CONFIRM") confirmationRef.current?.focus();
    if (view === "READY" && (previousView.current === "LINK_CONFIRM" || previousView.current === "UNLINK_CONFIRM")) {
      const heading = privateRoot.current?.querySelector<HTMLElement>("#line-account-status");
      if (heading) { heading.tabIndex = -1; heading.focus(); }
    }
    previousView.current = view;
  }, [view]);

  useEffect(() => () => {
    const request = statusRequest.current;
    statusRequest.current = null;
    request?.abort();
  }, []);

  useEffect(() => {
    if (statusRetryAfter <= 0) return;
    const timer = window.setTimeout(() => setStatusRetryAfter(0), statusRetryAfter * 1000);
    return () => window.clearTimeout(timer);
  }, [statusRetryAfter]);

  useEffect(() => {
    if (view === "SUCCESS" || view === "FAILURE" || view === "LINK_CONFLICT" || view === "LINK_UNCONFIRMED") {
      const target = privateRoot.current?.querySelector<HTMLElement>(view === "SUCCESS" ? "#line-account-status" : '[role="alert"]');
      if (target) { target.tabIndex = -1; target.focus(); }
    }
  }, [view]);

  async function postJson<T>(path: string, body: unknown, parse: (value: unknown) => T): Promise<T> {
    let response: Response;
    try {
      response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new LineConnectionError();
    }
    let value: unknown;
    try { value = await response.json(); } catch { throw new LineConnectionError(); }
    if (!response.ok || !value || typeof value !== "object") {
      const record = isRecord(value) ? value : null;
      const error = record && typeof record.error === "string"
        ? record.error
        : safeFailure;
      const currentPasswordError = record && isRecord(record.fieldErrors) && typeof record.fieldErrors.currentPassword === "string"
        ? record.fieldErrors.currentPassword
        : undefined;
      const code = record?.code === "LINE_BINDING_CONFLICT" || record?.code === "CURRENT_PASSWORD_REQUIRED" ? record.code : undefined;
      throw new LineRequestError(error, currentPasswordError, 0, code, response.status);
    }
    return parse(value);
  }

  async function begin(action: "LINK" | "UNLINK"): Promise<void> {
    if (statusRequest.current || refreshBusy || friendshipBusy) return;
    if (action === "LINK" && relinkEligibility !== "ELIGIBLE") return;
    if (action === "LINK") { setCurrentPassword(""); setCurrentPasswordError(""); }
    setView("BUSY");
    setMessage("");
    try {
      if (action === "LINK") {
        const created = await postJson("/api/line/account/intents", { action }, parseLinkIntent);
        setIntent(created.intent);
        setPasswordRequired(created.passwordRequired);
        setDemiAccountName(created.demiAccountName);
        setLineDisplayName(readLineDisplayName());
      } else {
        setIntent(await postJson("/api/line/account/intents", { action }, parseIntent));
      }
      setView(action === "LINK" ? "LINK_CONFIRM" : "UNLINK_CONFIRM");
    } catch (error: unknown) {
      setMessage(requestFailureMessage(error));
      setView("FAILURE");
    }
  }

  async function confirmLink(): Promise<void> {
    if (!intent) return;
    lastAction.current = "LINK";
    setView("BUSY");
    setMessage("");
    let idToken: string | null = null;
    try { idToken = liff.getIDToken(); } catch { /* the same as no token: nothing was sent */ }
    if (!idToken) {
      setMessage(openInLineMessage);
      setView("FAILURE");
      return;
    }
    try {
      let accessToken: string | null = null;
      try { accessToken = liff.getAccessToken(); } catch { accessToken = null; }
      const result = await postJson("/api/line/account/link", {
        ...intent,
        idToken,
        ...(passwordRequired ? { currentPassword } : {}),
        ...(accessToken ? { accessToken } : {}),
      }, parseMenuResult);
      setProviderWarning(result.presentation !== "APPLIED");
      setSummary((current) => ({
        ...current,
        status: "LINKED",
        canUnlink: true,
        reachability: "UNKNOWN",
        menuState: result.presentation,
      }));
      setAccountStatus("LINKED");
      setCanUnlink(true);
      setSuccessAction("LINK");
      if (appointmentPreference) {
        setAppointmentPreference({ enabled: false, canEnable: true });
        setPreferenceUiGeneration((current) => current + 1);
      }
      setRefreshFailed(false);
      setView("SUCCESS");
      setIntent(null);
      setCurrentPassword("");
      setCurrentPasswordError("");
      if (accessToken && !refreshAttempted.current) {
        refreshAttempted.current = true;
        setRefreshBusy(true);
        void refreshLineAccountFriendship().then((updated) => {
          setSummary((current) => ({ ...current, ...updated }));
          if (updated.menuState !== null) setProviderWarning(updated.menuState !== "APPLIED");
        }).catch(() => {
          setRefreshFailed(true);
        }).finally(() => {
          setRefreshBusy(false);
        });
      }
    } catch (error: unknown) {
      if (error instanceof LineRequestError && error.code === "CURRENT_PASSWORD_REQUIRED") {
        // The server did not consume the intent; the same one continues with the password.
        setPasswordRequired(true);
        setCurrentPasswordError(error.currentPasswordError ?? error.message);
        focusPasswordField.current = true;
        setView("LINK_CONFIRM");
        return;
      }
      if (error instanceof LineRequestError && error.currentPasswordError) {
        setCurrentPasswordError(error.currentPasswordError);
        setMessage("ยืนยันรหัสผ่านปัจจุบันไม่สำเร็จ");
        setView("LINK_CONFIRM");
        return;
      }
      if (error instanceof LineRequestError && error.code === "LINE_BINDING_CONFLICT") {
        // The server consumed the intent, and the next step can be another DEMI account.
        setIntent(null);
        setCurrentPassword("");
        setCurrentPasswordError("");
        setView("LINK_CONFLICT");
        return;
      }
      if (error instanceof LineRequestError && error.status !== undefined && error.status < 500) {
        setMessage(error.message);
        setView("FAILURE");
        return;
      }
      // No usable answer, or a 5xx: the link may be committed. The request is never sent again; the reload reads the binding.
      setIntent(null);
      setCurrentPassword("");
      setCurrentPasswordError("");
      setView("LINK_UNCONFIRMED");
    }
  }

  function showUnlinked(result: { cleanup: CleanupPresentation; disconnection?: LineDisconnectionStatus } | null): void {
    // The DEMI session ends next; the previous owner's Recovery is not offered here.
    setUnlinkDisconnection(result?.disconnection ?? null);
    setProviderWarning(result?.cleanup !== "CONFIRMED_CLEAN");
    setSummary((current) => ({ ...current, status: "UNLINKED", canUnlink: false, cleanupState: result?.cleanup ?? "PENDING" }));
    if (appointmentPreference) {
      setAppointmentPreference({ enabled: false, canEnable: false });
      setPreferenceUiGeneration((current) => current + 1);
    }
    setAccountStatus("UNLINKED");
    setCanUnlink(false);
    setSuccessAction("UNLINK");
    setView("SUCCESS");
  }

  /** Only after an observed or server-proven commit. */
  function applySignOut(attempt: SignOutAttempt): void {
    if (attempt.outcome === "SESSION_CHANGED") { setSignOut({ state: "SESSION_CHANGED" }); return; }
    if (attempt.outcome === "PROOF_EXPIRED") { setSignOut({ state: "PROOF_EXPIRED" }); return; }
    // After an observed commit, NOT_COMMITTED is not evidence of anything; keep the retry.
    // SESSION_ABSENT here means the session is already gone, so login is the next step.
    if (attempt.outcome !== "SIGNED_OUT" && attempt.outcome !== "SESSION_ABSENT") { setSignOut({ state: "FAILED" }); return; }
    // Navigation failure keeps the explicit login link visible.
    setSignOut({ state: "REDIRECTING", redirectTo: attempt.redirectTo });
    try { window.location.replace(attempt.redirectTo); } catch { /* manual link remains */ }
  }

  async function endDemiSession(): Promise<void> {
    // Sign-out only: retries never issue a new unlink intent or deauthorization.
    const proof = unlinkProof.current;
    if (!proof || signOutRunning.current) return;
    signOutRunning.current = true;
    setSignOut({ state: "PENDING" });
    const attempt = await postLineSignOut(proof);
    signOutRunning.current = false;
    applySignOut(attempt);
  }

  /** A lost or failed Unlink response: ask the server whether it committed instead of resending it. */
  async function resolveUncertainUnlink(failureMessage: string, retry: boolean): Promise<void> {
    const proof = unlinkProof.current;
    if (!proof) { reloadPage(); return; }
    if (signOutRunning.current) return;
    signOutRunning.current = true;
    setView("BUSY");
    setMessage("");
    const attempt = await postLineSignOut(proof);
    signOutRunning.current = false;
    // SIGNED_OUT is the only outcome proving the UNLINK committed for this session.
    if (attempt.outcome === "SIGNED_OUT") { showUnlinked(null); applySignOut(attempt); return; }
    if (attempt.outcome === "SESSION_CHANGED" || attempt.outcome === "SESSION_ABSENT") {
      // Nothing proves the outcome here; retry reloads the page, which requires a fresh sign-in.
      unlinkProof.current = null;
      setMessage(attempt.outcome === "SESSION_CHANGED" ? sessionChangedMessage : sessionAbsentMessage);
      setView("FAILURE");
      return;
    }
    // Too old to authorize sign-out: the reloaded page shows the authoritative binding.
    if (attempt.outcome === "PROOF_EXPIRED") { reloadPage(); return; }
    // Still not committed on an explicit retry: the reloaded page is authoritative.
    if (attempt.outcome === "NOT_COMMITTED" && retry) { reloadPage(); return; }
    setMessage(failureMessage);
    setView("FAILURE");
  }

  async function confirmUnlink(): Promise<void> {
    if (!intent || unlinkRunning.current) return;
    unlinkRunning.current = true;
    lastAction.current = "UNLINK";
    const submitted = intent;
    unlinkProof.current = submitted;
    setIntent(null);
    setView("BUSY");
    setMessage("");
    try {
      let accessToken: string | null = null;
      try { if (liffState === "READY") accessToken = liff.getAccessToken(); } catch { /* local unlink remains independent */ }
      showUnlinked(await postJson("/api/line/account/unlink", { ...submitted, ...(accessToken ? { accessToken } : {}) }, parseCleanupResult));
    } catch (error: unknown) {
      // A lost response may hide a committed unlink; the server decides, never a resend.
      await resolveUncertainUnlink(requestFailureMessage(error), false);
      return;
    }
    await endDemiSession();
  }

  async function refreshReachability(): Promise<void> {
    if (view !== "READY" && view !== "SUCCESS") return;
    if (!canRefreshReachability || refreshBusy || friendshipBusy || statusRequest.current || statusRetryAfter > 0) return;
    const controller = new AbortController();
    statusRequest.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    setRefreshBusy(true);
    setRefreshFailed(false);
    setStatusCheckMessage("");
    setMenuCheckComplete(false);
    try {
      const updated = await refreshLineAccountFriendship({ checkMenu: true, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (updated.accountChanged) { reloadPage(); return; }
      setSummary((current) => ({ ...current, ...updated }));
      setMenuCheckPending(updated.reconciliationPending ?? false);
      setMenuCheckComplete(true);
      if (updated.menuState !== null) setProviderWarning(updated.menuState !== "APPLIED");
    } catch (error: unknown) {
      if (statusRequest.current === controller) {
        setRefreshFailed(true);
        setStatusCheckMessage(error instanceof LineRequestError ? error.message : "ยังตรวจสอบสถานะ LINE ไม่สำเร็จ กรุณาลองใหม่ภายหลัง");
        if (error instanceof LineRequestError && error.retryAfter > 0) setStatusRetryAfter(error.retryAfter);
      }
    } finally {
      window.clearTimeout(timeout);
      if (statusRequest.current === controller) {
        statusRequest.current = null;
        setRefreshBusy(false);
      }
    }
  }

  async function requestFriendship(): Promise<void> {
    if (view !== "READY" && view !== "SUCCESS") return;
    if (!friendshipSupported || friendshipBusy || refreshBusy) return;
    setFriendshipBusy(true);
    setRefreshFailed(false);
    try {
      const updated = await requestLineFriendshipAndRefresh();
      setSummary((current) => ({ ...current, ...updated }));
      if (updated.menuState !== null) setProviderWarning(updated.menuState !== "APPLIED");
      if (successAction === "LINK") {
        setSuccessAction(null);
        setView("READY");
      }
    } catch {
      setRefreshFailed(true);
    } finally {
      setFriendshipBusy(false);
    }
  }

  async function startLineLogin(): Promise<void> {
    if (accountStatus === "UNLINKED" && relinkEligibility !== "ELIGIBLE") return;
    if (!liffId || !publicOrigin) {
      setLiffState("UNAVAILABLE");
      setCanRefreshReachability(false);
      setFriendshipSupported(false);
      return;
    }
    try {
      // Existing bindings need LINE authentication for status checks, not a new
      // Link intent (which can be fenced by Relink policy or rate limiting).
      if (termination && accountStatus === "UNLINKED") await postJson("/api/line/account/intents", { action: "LINK" }, parseIntent);
      liff.login({ redirectUri: publicOrigin + "/line/account" });
    } catch {
      setLiffState("UNAVAILABLE");
      setCanRefreshReachability(false);
      setFriendshipSupported(false);
    }
  }

  function returnToLine(): void {
    closeLineLiffWindow(isInClient);
  }

  function reloadPage(): void {
    if (privateRoot.current) { privateRoot.current.hidden = true; privateRoot.current.inert = true; }
    window.location.reload();
  }

  return (
    <div ref={privateRoot}>
    <LineAccountScreen
      lifecycleReadiness={lifecycleReadiness}
      notificationPreference={appointmentPreference}
      workspaceLiffUrl={workspaceLiffUrl}
      preferenceUiGeneration={preferenceUiGeneration}
      relinkEligibility={relinkEligibility}
      recoveryContent={lifecycleReadiness.state === "READY" && successAction !== "UNLINK" && termination && termination.state !== "NONE" ? <LineRecoveryPanel status={termination} handoffScope={recoveryHandoffScope} liffId={liffId} publicOrigin={publicOrigin} onReload={reloadPage} /> : undefined}
      initial={summary}
      accountStatus={accountStatus}
      canUnlink={canUnlink}
      linePasswordRecoveryAvailable={linePasswordRecoveryAvailable}
      liffState={liffState}
      isInClient={isInClient}
      friendshipSupported={friendshipSupported}
      canRefreshReachability={canRefreshReachability}
      reachabilityBusy={refreshBusy}
      friendshipBusy={friendshipBusy}
      friendshipWarning={refreshFailed}
      menuCheckPending={menuCheckPending}
      menuCheckComplete={menuCheckComplete}
      statusCheckMessage={statusCheckMessage}
      statusRetryAfter={statusRetryAfter}
      view={view}
      successAction={successAction}
      message={message}
      providerWarning={providerWarning}
      confirmationRef={confirmationRef}
      currentPassword={currentPassword}
      currentPasswordError={currentPasswordError}
      passwordRequired={passwordRequired}
      demiAccountName={demiAccountName}
      lineDisplayName={lineDisplayName}
      onStartLineLogin={() => void startLineLogin()}
      onBeginLink={() => void begin("LINK")}
      onBeginUnlink={() => void begin("UNLINK")}
      unlinkDisconnection={unlinkDisconnection}
      signOut={signOut}
      onRetrySignOut={() => void endDemiSession()}
      onConfirmLink={() => void confirmLink()}
      onCurrentPasswordChange={(value) => { setCurrentPassword(value); setCurrentPasswordError(""); setMessage(""); }}
      onConfirmUnlink={() => void confirmUnlink()}
      onRequestFriendship={() => void requestFriendship()}
      onRefreshReachability={() => void refreshReachability()}
      onReturnToLine={returnToLine}
      onCancel={() => { setView("READY"); setIntent(null); setCurrentPassword(""); setCurrentPasswordError(""); }}
      onRestart={() => {
        // An unlink failure may have committed; ask the server again, never resend it.
        if (lastAction.current === "UNLINK") { void resolveUncertainUnlink(message || safeFailure, true); return; }
        setIntent(null); setMessage(""); setView("READY");
      }}
      onReload={reloadPage}
    />
    </div>
  );
}
