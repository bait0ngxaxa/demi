"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { Alert } from "@/components/ui/alert";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { ConfirmableActionForm } from "@/components/ui/confirmable-action-form";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { dispatchFormDataPreservingInput, submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { notify } from "@/components/ui/notify";
import { useDialogFormDraft } from "@/components/ui/use-dialog-form-draft";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  initialHospitalNetworkActionState,
  type HospitalNetworkActionState,
} from "@/modules/hospital-service-areas/transport/action-state";

type NetworkAction = (previous: HospitalNetworkActionState, formData: FormData) => Promise<HospitalNetworkActionState>;

/**
 * One network mutation (attach, end, transfer, role, registry). The server re-authorizes every request;
 * success refreshes the page so the authoritative state replaces the form, and errors stay inline.
 */
export function NetworkMutationForm({
  action,
  children,
  className,
  confirmation,
  taskDialog,
  hidden,
  onSuccess,
  returnFocusTarget,
  pendingLabel = "กำลังบันทึก...",
  resetOnSuccess = false,
  submitDisabled = false,
  submitLabel,
  submitVariant = "secondary",
}: {
  action: NetworkAction;
  children?: ReactNode;
  className?: string;
  confirmation?: { title: string; description: string; details?: ReactNode; confirmLabel: string; destructive?: boolean };
  /** One modal surface for a bounded edit or a destructive form that includes required fields. */
  taskDialog?: {
    title: string;
    triggerLabel: string;
    /** Changes when the user-facing task context changes outside the hidden mutation payload. */
    contextKey?: string;
    description?: ReactNode;
    destructive?: boolean;
    initialFocusRef?: RefObject<HTMLElement | null>;
    returnFocusTarget?: () => HTMLElement | null;
    size?: "default" | "compact" | "fullscreen";
  };
  hidden: Record<string, string>;
  onSuccess?: () => void;
  returnFocusTarget?: () => HTMLElement | null;
  pendingLabel?: string;
  /** Clears the fields after a confirmed success, for a form that stays on the page to enter the next item. */
  resetOnSuccess?: boolean;
  /** Client-side guard only (e.g. nothing selected); the server still validates every request. */
  submitDisabled?: boolean;
  submitLabel: string;
  submitVariant?: ButtonVariant;
}): React.JSX.Element {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  const [state, dispatch, pending, unknownOutcome] = useMutationActionState(action, initialHospitalNetworkActionState);
  const handled = useRef<HospitalNetworkActionState | null>(null);
  const [taskDialogOpen, setTaskDialogOpen] = useState(false);
  const [taskDialogBaseline, setTaskDialogBaseline] = useState(state);
  const taskDialogContextKey = JSON.stringify({
    hidden: Object.entries(hidden).sort(([left], [right]) => left.localeCompare(right)),
    task: taskDialog?.contextKey ?? null,
  });
  const [dialogHidden, setDialogHidden] = useState<{ contextKey: string; values: Record<string, string> } | null>(null);
  const formId = useId();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const taskFlightRef = useRef(false);
  const taskResultAtSubmitRef = useRef<HospitalNetworkActionState>(state);
  const taskDialogSucceeded = taskDialogOpen && state.status === "SUCCESS" && state !== taskDialogBaseline;
  const visibleTaskDialogOpen = taskDialogOpen && !taskDialogSucceeded;
  const taskDialogContextChanged = Boolean(taskDialogOpen && dialogHidden && dialogHidden.contextKey !== taskDialogContextKey);
  const { formRef, preserveDraft, clearDraft } = useDialogFormDraft(visibleTaskDialogOpen, taskDialogContextKey);

  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state.status === "SUCCESS") {
      if (taskDialog && taskDialogSucceeded) clearDraft();
      if (resetOnSuccess) container.current?.querySelector("form")?.reset();
      onSuccess?.();
      notify.success(state.message);
      router.refresh();
    } else if (state.status === "ERROR" && state.code === "FORBIDDEN") {
      notify.error(state.message);
    }
  }, [clearDraft, onSuccess, resetOnSuccess, router, state, taskDialog, taskDialogSucceeded]);

  useEffect(() => {
    if (!pending && !unknownOutcome && taskFlightRef.current && !Object.is(state, taskResultAtSubmitRef.current)) {
      taskFlightRef.current = false;
    }
  }, [pending, state, unknownOutcome]);

  function handleTaskSubmit(event: React.FormEvent<HTMLFormElement>): void {
    if (pending || unknownOutcome || taskFlightRef.current || taskDialogContextChanged) {
      event.preventDefault();
      return;
    }
    taskFlightRef.current = true;
    taskResultAtSubmitRef.current = state;
    setTaskDialogBaseline(state);
    dispatchFormDataPreservingInput(event, dispatch);
  }

  const fields = (
    <>
      {Object.entries(hidden).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
      {children}
      <Button
        className={children ? "mt-3" : undefined}
        disabled={pending || unknownOutcome || submitDisabled}
        loading={pending}
        size="compact"
        type="submit"
        variant={submitVariant}
      >
        {pending ? pendingLabel : submitLabel}
      </Button>
    </>
  );

  if (taskDialog) {
    const closeTaskDialog = (): void => {
      if (!pending) {
        if (taskDialogContextChanged || !preserveDraft()) clearDraft();
        setDialogHidden(null);
        setTaskDialogOpen(false);
      }
    };

    return (
      <div className={className}>
        <Button
          disabled={pending || unknownOutcome}
          onClick={() => {
            setDialogHidden({ contextKey: taskDialogContextKey, values: { ...hidden } });
            setTaskDialogBaseline(state);
            setTaskDialogOpen(true);
          }}
          size="compact"
          type="button"
          variant={submitVariant}
        >
          {taskDialog.triggerLabel}
        </Button>
        {taskDialogOpen && !taskDialogSucceeded ? (
          <ModalDialog
            description={taskDialog.description}
            dismissible={!pending}
            footer={
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                <Button ref={cancelButtonRef} className="w-full sm:w-auto" disabled={pending} onClick={closeTaskDialog} variant="secondary">
                  ยกเลิก
                </Button>
                <Button
                  className="w-full sm:w-auto"
                  disabled={pending || unknownOutcome || submitDisabled || taskDialogContextChanged}
                  form={formId}
                  loading={pending}
                  size="compact"
                  type="submit"
                  variant={taskDialog.destructive ? "danger" : submitVariant === "primary" ? "primary" : "secondary"}
                >
                  {pending ? pendingLabel : submitLabel}
                </Button>
              </div>
            }
            initialFocusRef={taskDialog.destructive ? cancelButtonRef : taskDialog.initialFocusRef}
            onRequestClose={closeTaskDialog}
            returnFocusTarget={taskDialog.returnFocusTarget}
            size={taskDialog.size ?? "compact"}
            title={taskDialog.title}
          >
            <form action={dispatch} id={formId} onSubmit={handleTaskSubmit} ref={formRef}>
              {Object.entries(dialogHidden?.values ?? hidden).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
              <fieldset className="m-0 min-w-0 border-0 p-0" disabled={pending || unknownOutcome || submitDisabled || taskDialogContextChanged}>
                {children}
              </fieldset>
            </form>
            {taskDialogContextChanged ? (
              <Alert className="mt-3" role="alert" variant="warning">
                ข้อมูลของรายการนี้เปลี่ยนแล้ว ปิดหน้าต่างนี้แล้วเปิดอีกครั้งเพื่อตรวจสอบข้อมูลล่าสุดก่อนบันทึก
              </Alert>
            ) : null}
            {state.status === "ERROR" ? (
              <Alert className="mt-3" role="alert" variant={state.code === "CONFLICT" || state.code === "NOT_FOUND" ? "warning" : "danger"}>
                {state.message}
              </Alert>
            ) : null}
            {unknownOutcome ? <UnknownOutcomeAlert active recovery={{ kind: "reload" }} /> : null}
          </ModalDialog>
        ) : null}
        {!taskDialogOpen && state.status === "ERROR" ? (
          <Alert className="mt-3" role="alert" variant={state.code === "CONFLICT" || state.code === "NOT_FOUND" ? "warning" : "danger"}>
            {state.message}
          </Alert>
        ) : null}
        {!taskDialogOpen ? <UnknownOutcomeAlert active={unknownOutcome} className="mt-3" recovery={{ kind: "reload" }} /> : null}
      </div>
    );
  }

  return (
    <div className={className} ref={container}>
      {confirmation ? (
        <ConfirmableActionForm
          action={dispatch}
          recovery={<UnknownOutcomeAlert active={unknownOutcome} className="mt-3" recovery={{ kind: "reload" }} />}
          confirmation={{
            title: confirmation.title,
            description: confirmation.description,
            details: confirmation.details,
            confirmLabel: confirmation.confirmLabel,
            confirmVariant: confirmation.destructive ? "destructive" : "default",
          }}
          outcome={state.status === "SUCCESS" ? "success" : state.status === "ERROR" ? "error" : unknownOutcome ? "unknown" : "idle"}
          pending={pending}
          resultKey={state}
          returnFocusTarget={returnFocusTarget}
        >
          {fields}
        </ConfirmableActionForm>
      ) : (
        <form action={dispatch} onSubmit={submitPreservingInput(dispatch)}>{fields}</form>
      )}
      {state.status === "ERROR" ? (
        <Alert className="mt-3" role="alert" variant={state.code === "CONFLICT" || state.code === "NOT_FOUND" ? "warning" : "danger"}>
          {state.message}
        </Alert>
      ) : null}
      {confirmation ? null : <UnknownOutcomeAlert active={unknownOutcome} className="mt-3" recovery={{ kind: "reload" }} />}
    </div>
  );
}
