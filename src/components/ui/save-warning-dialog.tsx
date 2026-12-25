"use client";

import { startTransition, useRef, useState, type RefObject } from "react";

import {
  CONFIRM_WARNINGS_FIELD,
  saveWarningText,
  type NeedsConfirmationState,
  type SaveWarning,
} from "@/shared/save-warnings/save-warning";

import { Alert } from "./alert";
import { ConfirmDialog } from "./confirm-dialog";

export const SAVE_WARNING_BACK_LABEL = "กลับไปแก้ไข";

/** One line for each warning; the owner supplies the heading of the decision. */
export function SaveWarningList({
  className,
  heading,
  warnings,
}: {
  className?: string;
  heading: string;
  warnings: readonly SaveWarning[];
}): React.JSX.Element {
  return (
    <Alert className={className} role="alert" variant="warning">
      <p className="font-semibold">{heading}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {warnings.map((warning) => {
          const text = saveWarningText(warning);
          return <li key={text}>{text}</li>;
        })}
      </ul>
    </Alert>
  );
}

/**
 * "Warn, then confirm" for a form on the page (DESIGN.md, Dialog). The server decides: the dialog opens when the
 * action answers NEEDS_CONFIRMATION, and only its confirm button sends the same form again with the confirmation.
 * Going back keeps every value, and the next ordinary save is checked again. A form that already has its own dialog
 * shows `SaveWarningList` inside that one instead.
 */
export function SaveWarningDialog({
  confirmLabel,
  description,
  dispatch,
  fieldId,
  formRef,
  heading,
  pending,
  state,
  title,
  unknownOutcome,
}: {
  confirmLabel: string;
  description: string;
  dispatch: (formData: FormData) => void;
  /** The date or time field that receives focus after going back. */
  fieldId: string;
  formRef: RefObject<HTMLFormElement | null>;
  heading: string;
  pending: boolean;
  state: NeedsConfirmationState | { status: "IDLE" | "ERROR" | "SUCCESS" };
  title: string;
  unknownOutcome: boolean;
}): React.JSX.Element | null {
  const [dismissedState, setDismissedState] = useState<object | null>(null);
  const returnToFieldRef = useRef(false);

  // An unknown outcome is resolved on the page, where the exact payload, confirmation included, can be sent again.
  if (state.status !== "NEEDS_CONFIRMATION" || state === dismissedState || unknownOutcome) {
    return null;
  }

  function goBack(): void {
    returnToFieldRef.current = true;
    setDismissedState(state);
  }

  function confirm(): void {
    if (!formRef.current) {
      return;
    }

    returnToFieldRef.current = false;
    const formData = new FormData(formRef.current);
    formData.set(CONFIRM_WARNINGS_FIELD, "true");
    startTransition(() => dispatch(formData));
  }

  return (
    <ConfirmDialog
      cancelLabel={SAVE_WARNING_BACK_LABEL}
      confirmLabel={confirmLabel}
      description={description}
      details={<SaveWarningList heading={heading} warnings={state.warnings} />}
      onCancel={goBack}
      onConfirm={confirm}
      open
      pending={pending}
      pendingLabel="กำลังบันทึก…"
      returnFocusTarget={() => (returnToFieldRef.current ? document.getElementById(fieldId) : null)}
      title={title}
    />
  );
}
