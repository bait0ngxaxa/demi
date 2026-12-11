"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { getCurrentDocumentLiffApp, recordCurrentLiffBrowserEntry, recordCurrentWorkspaceInitResult } from "@/components/line/liff-browser-context-store";
import { clearWorkspaceLiffHandoff, consumeWorkspaceLiffHandoff, isWorkspaceLiffHistoryEntry, markWorkspaceLiffHistoryEntry, prepareWorkspaceLiffSdkReturn } from "@/components/line/workspace-liff-document";
import { isLinePlatformParameterName } from "@/modules/line/domain/line-navigation-intents";
import { hasLiffCredentialFragment } from "@/modules/line/domain/line-workspace-liff-entry";

import { WorkspaceLiffEntryScreen, type WorkspaceLiffEntryState } from "./workspace-liff-entry";
import { clearWorkspaceLiffEntryAttempts, closeWorkspaceLiffWindow, decideDocumentProtectedContinuation, hasWorkspaceLiffInitialization, isLineLoginReturnSearch, loadWorkspaceLiffSdk, readyWorkspaceLiffSdk, sendWorkspaceLiffReachabilityRefresh, sessionAttemptStore, startWorkspaceLiffEntry, type WorkspaceLiffSdkLoader } from "./workspace-liff-gateway";

/**
 * Proxy rewrites document GETs to this public shell. The protected tree
 * (including its server redirects and meta refresh) is requested via RSC only
 * after the document's required transport initialization has completed.
 * Ordinary web documents request it immediately, without loading the SDK.
 */
export function WorkspaceLiffBootstrap({
  liffId,
  load = loadWorkspaceLiffSdk,
}: {
  liffId: string | null;
  load?: WorkspaceLiffSdkLoader;
}): React.JSX.Element {
  const router = useRouter();
  const [state, setState] = useState<WorkspaceLiffEntryState>("CONTINUING");
  // Decided when an error is shown: only this document's SDK reporting the LINE client makes closeWindow() usable.
  const [closable, setClosable] = useState(false);
  const continued = useRef(false);

  useEffect(() => {
    if (window.location.pathname === "/workspace-liff-document") {
      router.replace("/login");
      return;
    }
    let active = true;
    const fail = (next: WorkspaceLiffEntryState): void => {
      setClosable(getCurrentDocumentLiffApp() === "WORKSPACE");
      setState(next);
    };
    const initializeDocument = async (): Promise<Awaited<ReturnType<typeof startWorkspaceLiffEntry>> | "ORDINARY" | "CONTINUATION_FAILED"> => {
      // A failed protected RSC request makes Next.js reload this same URL. Stop a
      // persistent failure before another SDK init or RSC request; a rendered tree clears it.
      // Decided once per document, so StrictMode effect re-runs are not new attempts.
      if (decideDocumentProtectedContinuation(sessionAttemptStore(), window.location.pathname + window.location.search) === "LOOP_STOPPED") {
        return "CONTINUATION_FAILED";
      }
      const handoff = liffId ? consumeWorkspaceLiffHandoff(liffId) : false;
      if (!liffId || (!handoff && !isWorkspaceLiffHistoryEntry(liffId) && !hasWorkspaceLiffInitialization(liffId))) {
        // A callback with lost/expired storage cannot establish Workspace identity.
        // It also cannot safely continue and discard SDK-owned parameters.
        const platformReturn = isLineLoginReturnSearch(window.location.search) || hasLiffCredentialFragment(window.location.hash) ||
          [...new URLSearchParams(window.location.search).keys()].some(isLinePlatformParameterName);
        return platformReturn ? "INIT_FAILED" : "ORDINARY";
      }
      return startWorkspaceLiffEntry(load, liffId, sessionAttemptStore(), isLineLoginReturnSearch(window.location.search), {
        onSdkLoaded: (sdk) => {
          if (sdk.isInClient()) {
            recordCurrentLiffBrowserEntry("WORKSPACE");
            prepareWorkspaceLiffSdkReturn(liffId);
          }
        },
      });
    };
    void initializeDocument().then((result) => {
      if (!active) return;
      if (result === "READY" || result === "ORDINARY") {
        clearWorkspaceLiffHandoff();
        if (result === "READY" && liffId) {
          clearWorkspaceLiffEntryAttempts(sessionAttemptStore());
          recordCurrentWorkspaceInitResult("READY");
          markWorkspaceLiffHistoryEntry(liffId);
        }
        if (!continued.current) {
          continued.current = true;
          router.refresh();
        }
        // After navigation is requested, so it can never delay or change entry.
        const sdk = result === "READY" && liffId ? readyWorkspaceLiffSdk(liffId) : null;
        if (sdk) sendWorkspaceLiffReachabilityRefresh(sdk, sessionAttemptStore());
      } else if (result === "CONTINUATION_FAILED") {
        clearWorkspaceLiffHandoff();
        fail("CONTINUATION_FAILED");
      } else {
        // A timeout cannot cancel a later SDK redirect. Actual rejection can.
        if (!liffId || !hasWorkspaceLiffInitialization(liffId)) clearWorkspaceLiffHandoff();
        recordCurrentWorkspaceInitResult("FAILED");
        fail(result === "LOOP_STOPPED" ? "LOOP_STOPPED" : "INIT_FAILED");
      }
    });
    return () => { active = false; };
  }, [liffId, load, router]);

  // Timeout cannot cancel the SDK: recovery is close and reopen from LINE, never a retry or reload here.
  return (
    <>
      <WorkspaceLiffEntryScreen state={state} onClose={closable ? () => void closeWorkspaceLiffWindow(load) : undefined} />
      <noscript><p className="px-4 pb-8 text-center text-ink">กรุณาเปิด JavaScript เพื่อใช้งาน DEMI</p></noscript>
    </>
  );
}
