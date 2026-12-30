"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { patientBackFallback } from "@/components/app-shell/back-target";
import { openerOf } from "@/components/app-shell/page-opener";
import { useMutationActionState } from "@/components/ui/mutation-action-state";
import { notify } from "@/components/ui/notify";
import {
  initialPatientProgramRoundActionState,
  type PatientProgramRoundActionState,
} from "@/modules/patient-program-rounds/transport/action-state";
import { completePatientProgramRoundAction } from "@/modules/patient-program-rounds/transport/server-actions";

type RoundAction = (
  previous: PatientProgramRoundActionState,
  formData: FormData,
) => Promise<PatientProgramRoundActionState>;

type RoundRouter = ReturnType<typeof useRouter>;

/** One confirmed result; `onSuccess` is fixed when the form is submitted, so later props cannot change it. */
type SettledWrite = { state: PatientProgramRoundActionState; onSuccess: (router: RoundRouter) => void };

type RoundCompletion = {
  state: PatientProgramRoundActionState;
  action: (formData: FormData) => void;
  pending: boolean;
  unknownOutcome: boolean;
  resendUnconfirmed: () => void;
};

const SettleRoundWriteContext = createContext<((write: SettledWrite) => void) | null>(null);
const RoundCompletionContext = createContext<RoundCompletion | null>(null);

/**
 * Handles the results of the writes on a round page (ADR-0036). Every action revalidates this page, which can replace
 * the submitting control before an effect of its own runs, so the page would stay where it is. The provider never
 * unmounts while the page is open: a success navigates once, a conflict refreshes, and anything else changes nothing.
 * It also owns "จบบริการครั้งที่ N", whose error or unknown outcome outlives the summary step.
 */
export function RoundWritesProvider({ children, currentStep, relationshipId, roundNumber }: {
  children: ReactNode;
  /** The step on screen: a settled completion error is dropped when it changes. */
  currentStep: string;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [settled, settle] = useState<SettledWrite | null>(null);
  const handled = useRef<SettledWrite | null>(null);

  useEffect(() => {
    if (!settled || handled.current === settled) return;
    handled.current = settled;

    if (settled.state.status === "SUCCESS") {
      settled.onSuccess(router);
    } else if (settled.state.status === "ERROR" && settled.state.code === "CONFLICT") {
      router.refresh();
    }
  }, [router, settled]);

  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundActionState, FormData>(
    async (previous, formData) => {
      const result = await completePatientProgramRoundAction(previous, formData);
      settle({
        state: result,
        onSuccess: (currentRouter) => {
          notify.success(`จบบริการครั้งที่ ${roundNumber} แล้ว`);
          currentRouter.push(openerOf(pathname) ?? patientBackFallback(relationshipId).fallbackHref);
        },
      });
      return result;
    },
    initialPatientProgramRoundActionState,
  );

  const [shown, setShown] = useState<{ step: string; dismissed: PatientProgramRoundActionState | null }>({ step: currentStep, dismissed: null });
  if (shown.step !== currentStep) {
    // An unknown outcome is not settled: its notice and its resend stay until the server answers.
    const settledError = state.status === "ERROR" && !pending && !unknownOutcome;
    setShown({ step: currentStep, dismissed: settledError ? state : shown.dismissed });
  }
  const completionState = state === shown.dismissed ? initialPatientProgramRoundActionState : state;

  return (
    <SettleRoundWriteContext.Provider value={settle}>
      <RoundCompletionContext.Provider value={{ state: completionState, action, pending, unknownOutcome, resendUnconfirmed }}>
        {children}
      </RoundCompletionContext.Provider>
    </SettleRoundWriteContext.Provider>
  );
}

export function useRoundCompletion(): RoundCompletion {
  const completion = useContext(RoundCompletionContext);
  if (!completion) throw new Error("CompleteRoundControl must be rendered inside RoundWritesProvider");
  return completion;
}

/** Moves to `nextHref` after a confirmed write, or refreshes on a conflict so the latest state shows. */
export function useAfterWrite(state: PatientProgramRoundActionState, nextHref: string | null, enabled = true): void {
  const router = useRouter();

  useEffect(() => {
    if (!enabled) return;

    if (state.status === "SUCCESS") {
      if (nextHref) {
        router.push(nextHref);
      } else {
        router.refresh();
      }
      return;
    }

    if (state.status === "ERROR" && state.code === "CONFLICT") {
      router.refresh();
    }
  }, [enabled, nextHref, router, state]);
}

/**
 * The action state of a control that its own success can remove from the page. On a round page the provider moves on to
 * `nextHref`, unless the person has already opened another step. The patient's recording page has no provider: it
 * redirects by itself, and the control handles its own result as before.
 */
export function useRoundWriteState(
  action: RoundAction,
  nextHref: string | null,
): ReturnType<typeof useMutationActionState<PatientProgramRoundActionState, FormData>> {
  const settle = useContext(SettleRoundWriteContext);
  const result = useMutationActionState<PatientProgramRoundActionState, FormData>(
    async (previous, formData) => {
      const submittedFrom = window.location.search;
      const state = await action(previous, formData);
      settle?.({
        state,
        onSuccess: (router) => {
          if (!nextHref) router.refresh();
          else if (window.location.search === submittedFrom) router.push(nextHref);
        },
      });
      return state;
    },
    initialPatientProgramRoundActionState,
  );
  useAfterWrite(result[0], nextHref, settle === null);

  return result;
}
