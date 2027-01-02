"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";

import { Alert } from "@/components/ui/alert";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { ConfirmableActionForm } from "@/components/ui/confirmable-action-form";
import { FormErrorSummary, useFieldErrors, type FieldRule, type FormFieldErrors } from "@/components/ui/form-field-errors";
import { Input } from "@/components/ui/input";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { dispatchFormDataPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { notify } from "@/components/ui/notify";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { useDialogFormDraft } from "@/components/ui/use-dialog-form-draft";
import { ActivationPresentation } from "@/components/workforce/activation-presentation";
import { HOSPITAL_NAME_MISSING_MESSAGE } from "@/modules/hospital-governance/schemas/hospital-governance-schemas";
import {
  initialChildOwnerInvitationActionState,
  OWNER_INVITATION_VISIBLE_FIELDS,
  type ChildOwnerInvitationActionState,
  type OwnerInvitationField,
} from "@/modules/hospital-service-areas/transport/action-state";
import { THAI_NATIONAL_ID_MESSAGES, thaiNationalIdFormatError } from "@/modules/identity/schemas/identity-schemas";
import { FAMILY_NAME_MISSING_MESSAGE, GIVEN_NAME_MISSING_MESSAGE } from "@/shared/forms/person-name-schema";

type InvitationAction = (previous: ChildOwnerInvitationActionState, formData: FormData) => Promise<ChildOwnerInvitationActionState>;

/** Who invites: a Parent OWNER for its Child (ADR-0018) or platform ADMIN for a Parent Hospital (ADR-0024). */
export type OwnerInvitationAudience = "PARENT_OWNER" | "PLATFORM_ADMIN";

const resultCopy: Record<OwnerInvitationAudience, { heldForReset: string; awaitingAcceptance: string; alreadyIssued: string }> = {
  PARENT_OWNER: {
    heldForReset: "รอผู้ดูแลระบบ DEMI ยืนยันตัวตน บัญชีนี้จะตอบรับคำเชิญหรือเข้าสู่ระบบไม่ได้จนกว่าจะกู้คืนบัญชี",
    awaitingAcceptance: "ผู้ได้รับเชิญมีบัญชี DEMI แล้ว จะเห็นคำเชิญที่หน้าหลักเมื่อเข้าสู่ระบบ และต้องตอบรับด้วยตนเองก่อนจึงจะได้รับสิทธิ์แอดมินโรงพยาบาลลูกข่าย",
    alreadyIssued: "ลิงก์เดิมแสดงได้ครั้งเดียว หากยังไม่ได้ส่งมอบ ให้ออกลิงก์ใหม่จากรายการลูกข่าย",
  },
  PLATFORM_ADMIN: {
    heldForReset: "ผู้ดูแลระบบ DEMI ต้องยืนยันตัวตนและกู้คืนบัญชีนี้ก่อน ผู้ถูกเชิญจึงจะตอบรับคำเชิญได้ด้วยตนเอง",
    awaitingAcceptance: "ผู้ได้รับเชิญมีบัญชี DEMI แล้ว จะเห็นคำเชิญที่หน้าหลักเมื่อเข้าสู่ระบบ และต้องตอบรับด้วยตนเองก่อนจึงจะได้รับสิทธิ์แอดมินโรงพยาบาล",
    alreadyIssued: "ลิงก์เดิมแสดงได้ครั้งเดียว หากยังไม่ได้ส่งมอบ ให้ออกลิงก์ใหม่จากหน้านี้",
  },
};

const FIELD_RULES: Record<OwnerInvitationField, FieldRule> = {
  name: { label: "ชื่อหน่วยบริการ", required: HOSPITAL_NAME_MISSING_MESSAGE },
  nationalId: { label: "เลขบัตรประชาชน", required: THAI_NATIONAL_ID_MESSAGES.missing, check: thaiNationalIdFormatError },
  givenName: { label: "ชื่อ", required: GIVEN_NAME_MISSING_MESSAGE },
  familyName: { label: "นามสกุล", required: FAMILY_NAME_MISSING_MESSAGE },
};

/** The inputs are children from a Server Component, so the form hands them its errors through this context. */
const InvitationErrorsContext = createContext<FormFieldErrors<OwnerInvitationField> | null>(null);

export function ChildFacilityNameField(): React.JSX.Element {
  const errors = useContext(InvitationErrorsContext);
  return (
    <div className="max-w-xl min-w-0">
      <label className="text-sm font-semibold text-text" htmlFor="create-child-name">ชื่อหน่วยบริการ</label>
      <Input className="mt-2" id="create-child-name" maxLength={200} name="name" required {...errors?.inputProps("name")} />
      {errors?.renderError("name")}
    </div>
  );
}

/** National ID, names and delivery mode of a Child OWNER invitee (ADR-0018 O-D6). */
export function ChildOwnerInviteeFields({ idPrefix, nationalIdRef }: { idPrefix: string; nationalIdRef?: RefObject<HTMLInputElement | null> }): React.JSX.Element {
  const errors = useContext(InvitationErrorsContext);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="min-w-0 sm:col-span-2">
        <label className="text-sm font-semibold text-text" htmlFor={`${idPrefix}-national-id`}>เลขบัตรประชาชนของแอดมินโรงพยาบาล</label>
        <Input
          autoComplete="off"
          className="mt-2"
          id={`${idPrefix}-national-id`}
          inputMode="numeric"
          maxLength={13}
          name="nationalId"
          pattern="[0-9]{13}"
          required
          ref={nationalIdRef}
          {...errors?.inputProps("nationalId")}
        />
        {errors?.renderError("nationalId")}
      </div>
      <div className="min-w-0">
        <label className="text-sm font-semibold text-text" htmlFor={`${idPrefix}-given-name`}>ชื่อ</label>
        <Input className="mt-2" id={`${idPrefix}-given-name`} maxLength={120} name="givenName" required {...errors?.inputProps("givenName")} />
        {errors?.renderError("givenName")}
      </div>
      <div className="min-w-0">
        <label className="text-sm font-semibold text-text" htmlFor={`${idPrefix}-family-name`}>นามสกุล</label>
        <Input className="mt-2" id={`${idPrefix}-family-name`} maxLength={120} name="familyName" required {...errors?.inputProps("familyName")} />
        {errors?.renderError("familyName")}
      </div>
      <ChildOwnerDeliveryModeField idPrefix={idPrefix} />
    </div>
  );
}

export function ChildOwnerDeliveryModeField({ idPrefix }: { idPrefix: string }): React.JSX.Element {
  return (
    <fieldset className="min-w-0 sm:col-span-2">
      <legend className="text-sm font-semibold text-text">วิธีส่งมอบลิงก์</legend>
      <div className="mt-2 flex flex-col gap-2 text-sm text-text sm:flex-row sm:gap-6">
        <label className="flex min-h-11 items-center gap-2" htmlFor={`${idPrefix}-mode-remote`}>
          <input defaultChecked id={`${idPrefix}-mode-remote`} name="mode" type="radio" value="REMOTE" />
          ส่งลิงก์หรือคิวอาร์โค้ด (ใช้ได้ 24 ชั่วโมง)
        </label>
        <label className="flex min-h-11 items-center gap-2" htmlFor={`${idPrefix}-mode-assisted`}>
          <input id={`${idPrefix}-mode-assisted`} name="mode" type="radio" value="ASSISTED" />
          เปิดใช้งานต่อหน้าบนเครื่องนี้ (ใช้ได้ 15 นาที)
        </label>
      </div>
      <p className="mt-1 text-xs leading-5 text-text-muted">
        หากบุคคลนี้มีบัญชี DEMI ที่ใช้งานอยู่แล้ว ระบบจะไม่ออกลิงก์ เจ้าตัวต้องเข้าสู่ระบบและตอบรับคำเชิญด้วยตนเอง
      </p>
    </fieldset>
  );
}

export function InvitationResult({
  audience = "PARENT_OWNER",
  state,
}: {
  audience?: OwnerInvitationAudience;
  state: Extract<ChildOwnerInvitationActionState, { status: "SUCCESS" }>;
}): React.JSX.Element {
  const invitation = state.invitation;
  const copy = resultCopy[audience];
  if (invitation.kind === "ADMIN_RESET_REQUIRED") {
    return (
      <Alert className="mt-4" variant="warning">
        <p className="font-semibold">{state.message}</p>
        <p className="mt-1">{copy.heldForReset}</p>
      </Alert>
    );
  }
  if (invitation.kind === "AWAITING_ACCEPTANCE") {
    return (
      <Alert className="mt-4" variant="success">
        <p className="font-semibold">{state.message}</p>
        <p className="mt-1">{copy.awaitingAcceptance}</p>
      </Alert>
    );
  }
  if (invitation.kind === "ALREADY_ISSUED") {
    return (
      <Alert className="mt-4" variant="info">
        <p className="font-semibold">คำขอนี้ถูกบันทึกไปแล้ว</p>
        <p className="mt-1">{copy.alreadyIssued}</p>
      </Alert>
    );
  }
  return (
    <div className="mt-4">
      <ActivationPresentation
        activationUrl={invitation.activationUrl}
        assisted={invitation.activationMode === "ASSISTED"}
        expiresAt={invitation.activationExpiresAt}
        title={state.message}
      />
    </div>
  );
}

/**
 * A Child OWNER invitation mutation whose success may carry a one-time activation link (create Child, change invitee,
 * replacement OWNER, new link). The server re-authorizes every request; the list refreshes after success.
 */
export function ChildOwnerInvitationForm({
  action,
  audience = "PARENT_OWNER",
  children,
  className,
  confirmation,
  taskDialog,
  hidden,
  idempotent = false,
  onSuccess,
  returnFocusTarget,
  submitLabel,
  submitVariant = "secondary",
}: {
  action: InvitationAction;
  audience?: OwnerInvitationAudience;
  children?: ReactNode;
  className?: string;
  /** Asks in a dialog before submitting (never `window.confirm`). */
  confirmation?: { title: string; description: string; confirmLabel: string; destructive?: boolean };
  /** One focused task surface that contains the invitee fields and final submit action. */
  taskDialog?: {
    title: string;
    triggerLabel: string;
    /** Changes when the invitation being edited changes, even if its hidden target stays the same. */
    contextKey?: string;
    description?: ReactNode;
    destructive?: boolean;
    initialFocusRef?: RefObject<HTMLElement | null>;
    returnFocusTarget?: () => HTMLElement | null;
    size?: "default" | "compact" | "fullscreen";
  };
  hidden: Record<string, string>;
  /** The submission carries a nonce the server deduplicates, so an unconfirmed request may be resent. */
  idempotent?: boolean;
  /** Lifts the one-time result to a parent that stays mounted when this form disappears after the refresh. */
  onSuccess?: (state: Extract<ChildOwnerInvitationActionState, { status: "SUCCESS" }>) => void;
  returnFocusTarget?: () => HTMLElement | null;
  submitLabel: string;
  submitVariant?: ButtonVariant;
}): React.JSX.Element {
  const router = useRouter();
  const container = useRef<HTMLDivElement>(null);
  const [state, dispatch, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState(action, initialChildOwnerInvitationActionState);
  const handled = useRef<ChildOwnerInvitationActionState | null>(null);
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
  const taskResultAtSubmitRef = useRef<ChildOwnerInvitationActionState>(state);
  const taskDialogSucceeded = taskDialogOpen && state.status === "SUCCESS" && state !== taskDialogBaseline;
  const visibleTaskDialogOpen = taskDialogOpen && !taskDialogSucceeded;
  const taskDialogContextChanged = Boolean(taskDialogOpen && dialogHidden && dialogHidden.contextKey !== taskDialogContextKey);
  const { formRef, preserveDraft, clearDraft } = useDialogFormDraft(visibleTaskDialogOpen, taskDialogContextKey);
  const pageFormRef = useRef<HTMLFormElement>(null);
  const errors = useFieldErrors<OwnerInvitationField>({ formRef: taskDialog ? formRef : pageFormRef, result: state, rules: FIELD_RULES });

  useEffect(() => {
    if (state === handled.current) return;
    handled.current = state;
    if (state.status === "SUCCESS") {
      if (taskDialog && taskDialogSucceeded) clearDraft();
      notify.success("บันทึกคำเชิญแอดมินโรงพยาบาลแล้ว");
      container.current?.querySelector("form")?.reset();
      onSuccess?.(state);
      router.refresh();
    }
  }, [clearDraft, onSuccess, router, state, taskDialog, taskDialogSucceeded]);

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
    // Before the flight lock: a refused check sends nothing, so nothing would release it.
    if (!errors.validate(event.currentTarget)) {
      event.preventDefault();
      return;
    }
    taskFlightRef.current = true;
    taskResultAtSubmitRef.current = state;
    setTaskDialogBaseline(state);
    dispatchFormDataPreservingInput(event, dispatch);
  }

  function handlePageSubmit(event: React.FormEvent<HTMLFormElement>): void {
    if (!errors.validate(event.currentTarget)) {
      event.preventDefault();
      return;
    }
    dispatchFormDataPreservingInput(event, dispatch);
  }

  const resultConflicts = state.status === "ERROR" && (state.code === "CONFLICT" || state.code === "NOT_FOUND");
  const formContents = (
    <>
      {Object.entries(hidden).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
      {children}
    </>
  );
  const submitButton = (
    <Button
      className={children ? "mt-4" : undefined}
      disabled={pending || unknownOutcome}
      loading={pending}
      size="compact"
      type="submit"
      variant={submitVariant}
    >
      {pending ? "กำลังบันทึก..." : submitLabel}
    </Button>
  );
  const fields = <>{formContents}{submitButton}</>;

  if (taskDialog) {
    const closeTaskDialog = (): void => {
      if (!pending) {
        if (taskDialogContextChanged || !preserveDraft()) {
          clearDraft();
          OWNER_INVITATION_VISIBLE_FIELDS.forEach(errors.clear);
        }
        setDialogHidden(null);
        setTaskDialogOpen(false);
      }
    };

    return (
      <div className={className} ref={container}>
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
                  disabled={pending || unknownOutcome || taskDialogContextChanged}
                  form={formId}
                  loading={pending}
                  size="compact"
                  type="submit"
                  variant={taskDialog.destructive ? "danger" : submitVariant === "primary" ? "primary" : "secondary"}
                >
                  {pending ? "กำลังบันทึก..." : submitLabel}
                </Button>
              </div>
            }
            initialFocusRef={taskDialog.destructive ? cancelButtonRef : taskDialog.initialFocusRef}
            onRequestClose={closeTaskDialog}
            returnFocusTarget={taskDialog.returnFocusTarget}
            size={taskDialog.size ?? "fullscreen"}
            title={taskDialog.title}
          >
            <form {...errors.formProps} action={dispatch} id={formId} onSubmit={handleTaskSubmit} ref={formRef}>
              {Object.entries(dialogHidden?.values ?? hidden).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
              <fieldset className="m-0 min-w-0 border-0 p-0" disabled={pending || unknownOutcome || taskDialogContextChanged}>
                <InvitationErrorsContext value={errors}>{children}</InvitationErrorsContext>
              </fieldset>
            </form>
            {taskDialogContextChanged ? (
              <Alert className="mt-3" role="alert" variant="warning">
                ข้อมูลคำเชิญเปลี่ยนแล้ว ปิดหน้าต่างนี้แล้วเปิดอีกครั้งเพื่อตรวจสอบข้อมูลล่าสุดก่อนบันทึก
              </Alert>
            ) : null}
            <FormErrorSummary className="mt-3" conflict={resultConflicts} errors={errors} />
            <UnknownOutcomeAlert
              active={unknownOutcome}
              className="mt-3"
              recovery={idempotent ? { kind: "resend", onResend: resendUnconfirmed, resending: pending } : { kind: "reload" }}
            />
          </ModalDialog>
        ) : null}
        {!taskDialogOpen && state.status === "ERROR" && !state.fieldErrors ? (
          <Alert className="mt-3" role="alert" variant={state.code === "CONFLICT" || state.code === "NOT_FOUND" ? "warning" : "danger"}>
            {state.message}
          </Alert>
        ) : null}
        {!taskDialogOpen ? (
          <UnknownOutcomeAlert
            active={unknownOutcome}
            className="mt-3"
            recovery={idempotent ? { kind: "resend", onResend: resendUnconfirmed, resending: pending } : { kind: "reload" }}
          />
        ) : null}
        {state.status === "SUCCESS" && !onSuccess ? <InvitationResult audience={audience} state={state} /> : null}
      </div>
    );
  }

  return (
    <div className={className} ref={container}>
      {confirmation ? (
        <ConfirmableActionForm
          action={dispatch}
          recovery={
            <UnknownOutcomeAlert
              active={unknownOutcome}
              className="mt-3"
              recovery={idempotent ? { kind: "resend", onResend: resendUnconfirmed, resending: pending } : { kind: "reload" }}
            />
          }
          confirmation={{
            title: confirmation.title,
            description: confirmation.description,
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
        <form {...errors.formProps} action={dispatch} onSubmit={handlePageSubmit} ref={pageFormRef}>
          <InvitationErrorsContext value={errors}>{fields}</InvitationErrorsContext>
        </form>
      )}
      {state.status === "SUCCESS" && !onSuccess ? <InvitationResult audience={audience} state={state} /> : null}
      <FormErrorSummary className="mt-3" conflict={resultConflicts} errors={errors} />
      {confirmation ? null : (
        <UnknownOutcomeAlert
          active={unknownOutcome}
          className="mt-3"
          recovery={idempotent ? { kind: "resend", onResend: resendUnconfirmed, resending: pending } : { kind: "reload" }}
        />
      )}
    </div>
  );
}
