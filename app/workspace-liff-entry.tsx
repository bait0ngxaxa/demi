"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import { Button } from "@/components/ui/button";
import { AttentionGlyph } from "@/components/ui/glyphs";
import { SLOW_LOADING_HINT, useSlowLoadingHint } from "@/components/line/use-slow-loading-hint";

import { getCurrentDocumentLiffApp, recordCurrentLiffBrowserEntry, recordCurrentWorkspaceInitResult } from "@/components/line/liff-browser-context-store";
import { clearWorkspaceLiffHandoff, prepareWorkspaceLiffHandoff } from "@/components/line/workspace-liff-document";
import { hasLiffCredentialFragment } from "@/modules/line/domain/line-workspace-liff-entry";

import {
  clearWorkspaceLiffEntryAttempts,
  closeWorkspaceLiffWindow,
  hasWorkspaceLiffInitialization,
  isLineLoginReturnSearch,
  loadWorkspaceLiffSdk,
  sessionAttemptStore,
  startWorkspaceLiffEntry,
  type WorkspaceLiffSdkLoader,
} from "./workspace-liff-gateway";

/** Decided on the server before any SDK work. */
export type WorkspaceLiffEntryMode = "ORDINARY" | "LIFF" | "NAVIGATION_INVALID";
export type WorkspaceLiffEntryState = "CONTINUING" | "REDIRECTING" | "INITIALIZING" | "INIT_FAILED" | "UNAVAILABLE" | "NAVIGATION_INVALID" | "LOOP_STOPPED" | "CONTINUATION_FAILED";

type Copy = { title: string; body: string; busy?: boolean };

const copy: Record<WorkspaceLiffEntryState, Copy> = {
  CONTINUING: { title: "กำลังเปิด DEMI", body: "กรุณารอสักครู่", busy: true },
  INITIALIZING: { title: "กำลังเชื่อมต่อกับ LINE", body: "กรุณารอสักครู่", busy: true },
  REDIRECTING: { title: "กำลังเปิดหน้า DEMI", body: "กรุณารอสักครู่", busy: true },
  INIT_FAILED: { title: "เปิดผ่าน LINE ไม่สำเร็จ", body: "กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง" },
  UNAVAILABLE: { title: "ยังเปิด DEMI ผ่าน LINE ไม่ได้", body: "บริการนี้ยังไม่พร้อมใช้งานใน LINE คุณยังใช้ DEMI บนเว็บได้ตามปกติ" },
  NAVIGATION_INVALID: { title: "ลิงก์นี้ไม่ถูกต้อง", body: "กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง" },
  LOOP_STOPPED: { title: "เปิดผ่าน LINE ซ้ำหลายครั้ง", body: "ระบบหยุดการเปิดซ้ำไว้ก่อน กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง" },
  CONTINUATION_FAILED: { title: "เชื่อมต่อ DEMI ไม่สำเร็จ", body: "ระบบหยุดการโหลดซ้ำไว้ก่อน กรุณาตรวจสอบการเชื่อมต่อแล้วลองเปิดอีกครั้งภายหลัง หากเปิดจาก LINE ให้ปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE" },
};

// Track circle of the 120-unit mark: radius on the disc's 3px border, a quarter of the circumference drawn.
const ARC_RADIUS = 58.5;
const ARC_CIRCUMFERENCE = 2 * Math.PI * ARC_RADIUS;
const ARC_DASH = `${ARC_CIRCUMFERENCE / 4} ${(ARC_CIRCUMFERENCE * 3) / 4}`;

/** ENTRY-A (DESIGN.md Loading): centred mark, no card, wordmark from `lg` only. */
export function WorkspaceLiffEntryScreen({
  state,
  onClose,
}: {
  state: WorkspaceLiffEntryState;
  /** LIFF-only close action; shown for error states only, never while SDK work is running. */
  onClose?: () => void;
}): React.JSX.Element {
  const current = copy[state];
  const showSlowHint = useSlowLoadingHint(state, Boolean(current.busy));
  return (
    <main className="flex min-h-dvh flex-col bg-canvas text-ink">
      <section
        aria-labelledby="workspace-liff-status"
        aria-busy={current.busy ? true : undefined}
        className="flex flex-1 flex-col items-center justify-center px-6 pt-6 pb-[calc(4.5rem+env(safe-area-inset-bottom))] text-center lg:pb-[calc(6rem+env(safe-area-inset-bottom))]"
      >
        {/* Brand identity for every state: a neutral workspace, never a sign of sign-in, linking or loaded data. */}
        <div aria-hidden="true" className="relative flex size-[120px] shrink-0 items-center justify-center lg:size-[136px]">
          <span className="absolute inset-0 rounded-full border-[3px] border-line bg-surface" />
          {current.busy ? (
            // The whole svg rotates about its centre; reduced motion keeps a static arc (same rule as LoadingIndicator).
            <svg className="absolute inset-0 size-full text-brand motion-safe:animate-spin" fill="none" viewBox="0 0 120 120">
              <circle cx="60" cy="60" r={ARC_RADIUS} stroke="currentColor" strokeDasharray={ARC_DASH} strokeLinecap="round" strokeWidth="3" />
            </svg>
          ) : null}
          <CanonicalArtwork artwork="workspace-entry" className="relative size-16 lg:size-[4.5rem]" size={72} />
          {current.busy ? null : (
            <span className="absolute right-0 bottom-0 flex size-[38px] items-center justify-center rounded-full border-[3px] border-canvas bg-warning-soft text-warning">
              <AttentionGlyph className="size-[22px]" />
            </span>
          )}
        </div>
        <div className="mt-7 flex max-w-[18.75rem] flex-col items-center gap-2 lg:max-w-[27.5rem]" role="status" aria-live="polite">
          <h1 id="workspace-liff-status" className="text-[1.375rem] leading-[1.3] tracking-[-0.01em] lg:text-[1.625rem]">{current.title}</h1>
          <p className="type-readable text-base text-muted">{current.body}</p>
          {showSlowHint ? <p className="mt-3 rounded-[14px] bg-info-soft px-4 py-2.5 text-sm text-info">{SLOW_LOADING_HINT}</p> : null}
        </div>
        {onClose && !current.busy ? (
          <Button className="mt-7 w-full max-w-xs" onClick={onClose} type="button" variant="primary">ปิดหน้านี้</Button>
        ) : null}
      </section>
      <p className="hidden justify-center pb-[calc(2.25rem+env(safe-area-inset-bottom))] text-sm font-bold tracking-[0.12em] text-brand lg:flex">DEMI</p>
    </main>
  );
}

/**
 * Root entry for ordinary browsers and the Workspace LIFF primary redirect.
 * The LIFF SDK is loaded only when LIFF parameters or credentials are present;
 * LINE initialization is UI transport state, never DEMI authentication.
 */
export function WorkspaceLiffEntry({
  mode,
  liffId,
  destination,
  fallbackHref,
  load = loadWorkspaceLiffSdk,
}: {
  mode: WorkspaceLiffEntryMode;
  liffId: string | null;
  /** Allowlisted destination from `liff.state`; null continues to `fallbackHref`. */
  destination: string | null;
  fallbackHref: string;
  load?: WorkspaceLiffSdkLoader;
}): React.JSX.Element {
  const [state, setState] = useState<WorkspaceLiffEntryState>(
    mode === "NAVIGATION_INVALID" ? "NAVIGATION_INVALID"
      : mode === "LIFF" && !liffId ? "UNAVAILABLE"
        : mode === "LIFF" ? "INITIALIZING" : !liffId ? "UNAVAILABLE" : "CONTINUING",
  );
  // Decided when an error is shown: only this document's SDK reporting the LINE client makes closeWindow() usable.
  const [closable, setClosable] = useState(false);

  useEffect(() => {
    const fail = (next: WorkspaceLiffEntryState): void => {
      setClosable(getCurrentDocumentLiffApp() === "WORKSPACE");
      setState(next);
    };
    if (mode === "NAVIGATION_INVALID" || (mode === "LIFF" && !liffId)) {
      // Never initialize another identity or edit SDK-owned parameters.
      return;
    }
    if (mode === "ORDINARY" && !hasLiffCredentialFragment(window.location.hash)) {
      queueMicrotask(() => {
        flushSync(() => setState("REDIRECTING"));
        window.location.replace(fallbackHref);
      });
      return;
    }
    if (!liffId) {
      // Credentials exist but there is no configured SDK identity to consume them.
      return;
    }
    let active = true;
    // No URL change before init resolves: the SDK consumes liff.state and credentials first.
    void startWorkspaceLiffEntry(load, liffId, sessionAttemptStore(), isLineLoginReturnSearch(window.location.search), {
      // Scopes Workspace-only behavior (Account LIFF links, per-page init) to a LIFF browser session the SDK
      // itself reports (liff.isInClient() is documented as callable before init). Presentation state, never authority.
      onSdkLoaded: (sdk) => {
        if (sdk.isInClient()) {
          recordCurrentLiffBrowserEntry("WORKSPACE");
          if (destination) prepareWorkspaceLiffHandoff(liffId, destination);
        }
      },
    }).then((result) => {
      // Recorded even after unmount: it describes this document's SDK state, never authority.
      if (result === "READY" || result === "INIT_FAILED") recordCurrentWorkspaceInitResult(result === "READY" ? "READY" : "FAILED");
      if (!active) return;
      if (result === "READY") {
        // Reached only when the SDK did not perform the secondary redirect itself.
        clearWorkspaceLiffEntryAttempts(sessionAttemptStore());
        prepareWorkspaceLiffHandoff(liffId, destination ?? fallbackHref);
        // Commit the progress copy before handing this document to the browser.
        flushSync(() => setState("REDIRECTING"));
        window.location.replace(destination ?? fallbackHref);
        return;
      }
      if (!hasWorkspaceLiffInitialization(liffId)) clearWorkspaceLiffHandoff();
      // The root entry is always a fresh document, so another LIFF app cannot own it; treat it as a failure.
      fail(result === "OTHER_LIFF_APP" ? "INIT_FAILED" : result);
    });
    // A BFCache-restored entry must not resume an earlier attempt.
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) fail("INIT_FAILED");
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      active = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [destination, fallbackHref, liffId, load, mode]);

  return (
    <>
      <WorkspaceLiffEntryScreen state={state} onClose={closable ? () => void closeWorkspaceLiffWindow(load) : undefined} />
      {/* Inert when JavaScript/SDK work can run; preserves the ordinary root's no-script exit. */}
      {mode === "ORDINARY" ? (
        <noscript>
          <p className="px-4 pb-8 text-center text-ink">
            <a className="font-semibold text-brand underline" href={fallbackHref}>ไปที่ DEMI</a>
          </p>
        </noscript>
      ) : null}
    </>
  );
}
