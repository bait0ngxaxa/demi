"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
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

type RoundCompletion = {
  state: PatientProgramRoundActionState;
  action: (formData: FormData) => void;
  pending: boolean;
  unknownOutcome: boolean;
  resendUnconfirmed: () => void;
};

const RoundCompletionContext = createContext<RoundCompletion | null>(null);

/**
 * Owns "จบบริการครั้งที่ N" for the whole round page. The action revalidates this page, which replaces the submit
 * control with the finished notice before an effect of its own could run, so the result is handled here, where nothing
 * unmounts: a success goes back to the page the round was opened from, once.
 */
export function RoundCompletionProvider({ children, relationshipId, roundNumber }: {
  children: ReactNode;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundActionState, FormData>(
    completePatientProgramRoundAction,
    initialPatientProgramRoundActionState,
  );
  const handledState = useRef(state);

  useEffect(() => {
    if (handledState.current === state) return;
    handledState.current = state;

    if (state.status === "SUCCESS") {
      notify.success(`จบบริการครั้งที่ ${roundNumber} แล้ว`);
      // Read now: the opener is not a dependency that could navigate a second time.
      router.push(openerOf(pathname) ?? patientBackFallback(relationshipId).fallbackHref);
    } else if (state.status === "ERROR" && state.code === "CONFLICT") {
      router.refresh();
    }
  }, [pathname, relationshipId, roundNumber, router, state]);

  return (
    <RoundCompletionContext.Provider value={{ state, action, pending, unknownOutcome, resendUnconfirmed }}>
      {children}
    </RoundCompletionContext.Provider>
  );
}

export function useRoundCompletion(): RoundCompletion {
  const completion = useContext(RoundCompletionContext);
  if (!completion) throw new Error("CompleteRoundControl must be rendered inside RoundCompletionProvider");
  return completion;
}
