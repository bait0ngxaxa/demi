"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type Ref } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { ActivationDetails } from "@/components/activation/activation-onboarding";
import {
  PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLabelClassName, publicFormLinkClassName, type PublicFormStep,
} from "@/components/public-form/public-form-shell";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { connectionFailureMessage, useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  caregiverInvitationStatusLabel,
  caregiverInvitationStatusVariant,
  formatFamilyManagementDate,
} from "@/modules/family/presentation/caregiver-relationship-presentation";
import {
  caregiverAccountClaimResponseSchema,
  caregiverInvitationTokenSchema,
  type CaregiverAccountClaimShapeField,
} from "@/modules/family/schemas/caregiver-relationship-schemas";
import {
  acceptCaregiverInvitationAction,
  previewCaregiverInvitationAction,
  rejectCaregiverInvitationAction,
} from "@/modules/family/transport/server-actions";
import {
  CAREGIVER_INVITATION_UNAVAILABLE_MESSAGE,
  initialCaregiverInvitationPreviewActionState,
  initialFamilyMutationActionState,
  type CaregiverInvitationRequestedSharingView,
} from "@/modules/family/transport/action-state";
import { FAMILY_APPOINTMENT_ACCEPTANCE_TEXTS, FAMILY_APPOINTMENT_LATEST_READ_CONTRACT } from "@/modules/family/domain/appointment-grant-contract";
import { CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS, CAREGIVER_RESOURCE_LABELS } from "@/modules/family/domain/caregiver-sharing-contract";
import { PasswordInput } from "@/components/ui/password-input";
import { PersonNameText } from "@/components/ui/person-name-text";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordLengthIssue } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT, passwordPolicyMessage } from "@/modules/auth/domain/password-policy-copy";
import { THAI_NATIONAL_ID_MESSAGES, thaiNationalIdFormatError } from "@/modules/identity/schemas/identity-schemas";
import { LegalAcceptanceFields, LegalDocumentsUnavailable } from "@/components/legal/legal-acceptance-fields";
import { LEGAL_ACCEPTANCE_REQUIRED_MESSAGE } from "@/modules/legal/domain/legal-documents";
import { LEGAL_FORM_FIELDS } from "@/modules/legal/domain/legal-form-fields";
import type { AccountCreationLegalView } from "@/modules/legal/domain/legal-views";

/**
 * AF-5: the exact acceptance text of every scope the Patient chose; accepting the invitation accepts all of them
 * together with the relationship. Hospital names appear only when the server returned them.
 */
function RequestedSharing({ sharing }: { sharing: CaregiverInvitationRequestedSharingView }): React.JSX.Element | null {
  if (sharing.appointmentHospitalCount === 0 && sharing.resources.length === 0) return null;
  return (
    <Alert variant="info">
      <p className="font-semibold">เมื่อตอบรับ คุณจะได้รับสิทธิ์ดูข้อมูลต่อไปนี้</p>
      <ul className="mt-3 space-y-3">
        {sharing.appointmentHospitalCount > 0 ? (
          <li>
            <p className="font-semibold">
              นัดหมาย: {sharing.appointmentHospitalNames ? sharing.appointmentHospitalNames.join(", ") : `${sharing.appointmentHospitalCount} หน่วยบริการที่ผู้ป่วยเลือก`}
            </p>
            <p className="type-readable mt-1 text-sm leading-6">{FAMILY_APPOINTMENT_ACCEPTANCE_TEXTS[FAMILY_APPOINTMENT_LATEST_READ_CONTRACT]}</p>
          </li>
        ) : null}
        {sharing.resources.map((resource) => (
          <li key={resource}>
            <p className="font-semibold">{CAREGIVER_RESOURCE_LABELS[resource]}</p>
            <p className="type-readable mt-1 text-sm leading-6">{CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS[resource]}</p>
          </li>
        ))}
      </ul>
    </Alert>
  );
}

/** Who invites, as whom, until when, and what accepting shares: the same for a new account and a signed-in recipient. */
function InvitationDetails({ invitation }: {
  invitation: { patientDisplayName: string; expiresAt: string; requestedSharing: CaregiverInvitationRequestedSharingView };
}): React.JSX.Element {
  return (
    <>
      <ActivationDetails
        rows={[
          ["ผู้ป่วย", <PersonNameText key="patient" name={invitation.patientDisplayName} />],
          ["ความสัมพันธ์", invitation.requestedSharing.relationshipLabel],
          ["คำเชิญหมดอายุ", formatFamilyManagementDate(invitation.expiresAt)],
        ]}
      />
      <RequestedSharing sharing={invitation.requestedSharing} />
    </>
  );
}

type InvitationTokenSnapshot =
  | { status: "LOADING" }
  | { status: "INVALID" }
  | { status: "READY"; token: string };

const initialInvitationTokenSnapshot: InvitationTokenSnapshot = { status: "LOADING" };

type ClaimField = CaregiverAccountClaimShapeField | "password" | "acceptLegal";
type ClaimFieldErrors = Partial<Record<ClaimField, string>>;

type AccountClaimState =
  | { status: "IDLE" }
  | { status: "PENDING" }
  | { status: "ACCEPTED" }
  /** The account may exist: the request or its answer was lost, or the server could not confirm the result. */
  | { status: "UNCONFIRMED" }
  | { status: "INVALID"; fieldErrors: ClaimFieldErrors }
  | { status: "ERROR"; message: string; legal?: "VERSION_CHANGED" };

const claimShapeMessages: Record<CaregiverAccountClaimShapeField, string> = {
  // The form checks the format before it sends, so the server can only refuse the check digit.
  nationalId: THAI_NATIONAL_ID_MESSAGES.checkDigit,
  givenName: "กรุณากรอกชื่อ",
  familyName: "กรุณากรอกนามสกุล",
  passwordConfirmation: "รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน",
};

/** Shape only; the server checks the password policy, the identity and the invitation. */
function claimFieldErrors(formData: FormData): ClaimFieldErrors {
  const text = (name: string): string => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  const errors: ClaimFieldErrors = {};
  const nationalIdError = thaiNationalIdFormatError(text("nationalId"));
  if (nationalIdError) errors.nationalId = nationalIdError;
  if (!text("givenName").trim()) errors.givenName = claimShapeMessages.givenName;
  if (!text("familyName").trim()) errors.familyName = claimShapeMessages.familyName;
  const passwordIssue = passwordLengthIssue(text("password"));
  if (passwordIssue) errors.password = passwordPolicyMessage(passwordIssue);
  if (text("password") !== text("passwordConfirmation")) errors.passwordConfirmation = claimShapeMessages.passwordConfirmation;
  // LG-D4: the required box carries the exact versions shown.
  if (formData.get(LEGAL_FORM_FIELDS.accept) !== "on") errors.acceptLegal = LEGAL_ACCEPTANCE_REQUIRED_MESSAGE;
  return errors;
}

/** `aria-*` of one field: the error replaces the hint while there is one. */
function describeField(id: string, error: string | undefined, hintId?: string): { "aria-describedby"?: string; "aria-invalid"?: true } {
  return error ? { "aria-describedby": `${id}-error`, "aria-invalid": true } : { "aria-describedby": hintId };
}

function FieldError({ id, message }: { id: string; message?: string }): React.JSX.Element | null {
  return message ? <p className="text-sm leading-6 text-danger" id={`${id}-error`}>{message}</p> : null;
}

function CaregiverAccountClaimForm({ legal, state, onSubmit }: {
  legal: AccountCreationLegalView;
  state: AccountClaimState;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}): React.JSX.Element {
  const pending = state.status === "PENDING";
  const formRef = useRef<HTMLFormElement>(null);
  const errors: ClaimFieldErrors = state.status === "INVALID" ? state.fieldErrors : {};

  useEffect(() => {
    if (state.status === "INVALID") formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  return (
    <form className="space-y-5" noValidate onSubmit={onSubmit} ref={formRef}>
      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="caregiver-claim-national-id">เลขบัตรประชาชน 13 หลัก</label>
        <Input {...describeField("caregiver-claim-national-id", errors.nationalId)} autoComplete="off" disabled={pending} id="caregiver-claim-national-id" inputMode="numeric" maxLength={13} name="nationalId" pattern="[0-9]{13}" required type="text" />
        <FieldError id="caregiver-claim-national-id" message={errors.nationalId} />
      </div>
      <div className="space-y-2">
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-4">
          <div className="min-w-0 space-y-2">
            <label className={publicFormLabelClassName} htmlFor="caregiver-claim-given-name">ชื่อ</label>
            <Input {...describeField("caregiver-claim-given-name", errors.givenName, "caregiver-claim-name-hint")} autoComplete="given-name" disabled={pending} id="caregiver-claim-given-name" maxLength={120} name="givenName" required type="text" />
            <FieldError id="caregiver-claim-given-name" message={errors.givenName} />
          </div>
          <div className="min-w-0 space-y-2">
            <label className={publicFormLabelClassName} htmlFor="caregiver-claim-family-name">นามสกุล</label>
            <Input {...describeField("caregiver-claim-family-name", errors.familyName, "caregiver-claim-name-hint")} autoComplete="family-name" disabled={pending} id="caregiver-claim-family-name" maxLength={120} name="familyName" required type="text" />
            <FieldError id="caregiver-claim-family-name" message={errors.familyName} />
          </div>
        </div>
        <p className="text-sm leading-6 text-text-muted" id="caregiver-claim-name-hint">ผู้ป่วยจะเห็นชื่อนี้ในรายการครอบครัว</p>
      </div>
      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="caregiver-claim-password">รหัสผ่าน</label>
        <PasswordInput {...describeField("caregiver-claim-password", errors.password, "caregiver-claim-password-hint")} autoComplete="new-password" className={inputClassName} disabled={pending} id="caregiver-claim-password" maxLength={PASSWORD_MAX_LENGTH} minLength={PASSWORD_MIN_LENGTH} name="password" required />
        {errors.password
          ? <FieldError id="caregiver-claim-password" message={errors.password} />
          : <p className="text-sm leading-6 text-text-muted" id="caregiver-claim-password-hint">{PASSWORD_POLICY_HINT}</p>}
      </div>
      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="caregiver-claim-password-confirmation">ยืนยันรหัสผ่าน</label>
        <PasswordInput {...describeField("caregiver-claim-password-confirmation", errors.passwordConfirmation)} autoComplete="new-password" className={inputClassName} disabled={pending} id="caregiver-claim-password-confirmation" maxLength={PASSWORD_MAX_LENGTH} minLength={PASSWORD_MIN_LENGTH} name="passwordConfirmation" required />
        <FieldError id="caregiver-claim-password-confirmation" message={errors.passwordConfirmation} />
      </div>
      <LegalAcceptanceFields
        disabled={pending}
        error={errors.acceptLegal}
        idPrefix="caregiver-claim"
        key={`${legal.terms.id}:${legal.privacy.id}`}
        legal={legal}
      />
      {state.status === "ERROR" ? (
        <Alert role="alert" variant={state.legal === "VERSION_CHANGED" ? "warning" : "danger"}>{state.message}</Alert>
      ) : null}
      <Button className="w-full" disabled={pending} loading={pending} type="submit">
        {pending ? "กำลังสร้างบัญชี..." : "สร้างบัญชีและตอบรับคำเชิญ"}
      </Button>
    </form>
  );
}

function createInvitationTokenStore(): {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => InvitationTokenSnapshot;
  getServerSnapshot: () => InvitationTokenSnapshot;
  hydrate: () => void;
} {
  let snapshot = initialInvitationTokenSnapshot;
  let hydrated = false;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return snapshot;
    },
    getServerSnapshot() {
      return initialInvitationTokenSnapshot;
    },
    hydrate() {
      if (hydrated) {
        return;
      }
      hydrated = true;

      let decodedToken = "";
      try {
        decodedToken = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        decodedToken = "";
      }

      const parsedToken = caregiverInvitationTokenSchema.safeParse(decodedToken);
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      snapshot = parsedToken.success
        ? { status: "READY", token: parsedToken.data }
        : { status: "INVALID" };
      listeners.forEach((listener) => listener());
    },
  };
}

/** The only way the token leaves this page: in the fragment, which is never sent to a server. */
function loginHref(token: string): string {
  return `/login#${encodeURIComponent(token)}`;
}

const NEW_ACCOUNT_STEPS: readonly PublicFormStep[] = [{ label: "สร้างบัญชี" }, { label: "เข้าสู่ระบบ" }];

function PrimaryLink({ href, children }: { href: string; children: string }): React.JSX.Element {
  return <Link className={buttonClassName({ className: "w-full" })} href={href}>{children}</Link>;
}

function InvitationResult({ title, tone, statusRef, role, children, action }: {
  title: string;
  tone: "success" | "info" | "warning";
  role?: "status" | "alert";
  statusRef?: Ref<HTMLDivElement>;
  children?: ReactNode;
  action: ReactNode;
}): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PublicFormStatus idPrefix="caregiver-invitation-result" role={role} statusRef={statusRef} title={title} tone={tone}>{children}</PublicFormStatus>
      {action}
    </div>
  );
}

export function FamilyInvitationPreview({ legal }: { legal: AccountCreationLegalView | null }): React.JSX.Element {
  const store = useMemo(() => createInvitationTokenStore(), []);
  const tokenSnapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  const token = tokenSnapshot.status === "READY" ? tokenSnapshot.token : null;
  const router = useRouter();
  const [preview, setPreview] = useState(initialCaregiverInvitationPreviewActionState);
  /** Why the last check gave no answer; the preview it could not replace is kept. */
  const [checkFailure, setCheckFailure] = useState<string | null>(null);
  const [statusCheckPending, setStatusCheckPending] = useState(false);
  const [statusVerifiedAfterUnknown, setStatusVerifiedAfterUnknown] = useState(false);
  const [lastAnswer, setLastAnswer] = useState<"ACCEPT" | "REJECT" | null>(null);
  const [claim, setClaim] = useState<AccountClaimState>({ status: "IDLE" });
  const resultRef = useRef<HTMLDivElement>(null);
  const [acceptance, acceptAction, accepting, acceptingUnknown] = useMutationActionState(
    acceptCaregiverInvitationAction,
    initialFamilyMutationActionState,
  );
  const [rejection, rejectAction, rejecting, rejectingUnknown] = useMutationActionState(
    rejectCaregiverInvitationAction,
    initialFamilyMutationActionState,
  );

  useEffect(() => {
    store.hydrate();
  }, [store]);

  useEffect(() => {
    if (tokenSnapshot.status !== "READY") {
      return;
    }

    let active = true;
    previewCaregiverInvitationAction(tokenSnapshot.token).then(
      (result) => {
        if (!active) return;
        if (result.status === "ERROR") setCheckFailure(result.message);
        else setPreview(result);
      },
      () => {
        if (active) {
          setCheckFailure(connectionFailureMessage);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [tokenSnapshot]);

  // The form or button that produced the result is gone, so focus continues at the result.
  const hasResult = claim.status === "ACCEPTED" || acceptance.status === "SUCCESS" || rejection.status === "SUCCESS";
  useEffect(() => {
    if (hasResult) resultRef.current?.focus();
  }, [hasResult]);

  const answerUnknown = acceptingUnknown || rejectingUnknown;
  const canRetryAfterStatusCheck =
    statusVerifiedAfterUnknown &&
    preview.status === "READY" &&
    preview.invitation.invitationStatus === "PENDING";

  async function verifyInvitationStatus(): Promise<void> {
    if (!token || statusCheckPending) {
      return;
    }

    setStatusCheckPending(true);
    try {
      const nextPreview = await previewCaregiverInvitationAction(token);
      if (nextPreview.status === "ERROR") {
        setCheckFailure(nextPreview.message);
        return;
      }
      setCheckFailure(null);
      setPreview(nextPreview);
      setStatusVerifiedAfterUnknown(answerUnknown && nextPreview.status === "READY");
    } catch {
      setCheckFailure(connectionFailureMessage);
    } finally {
      setStatusCheckPending(false);
    }
  }

  function submitAcceptance(formData: FormData): void {
    setStatusVerifiedAfterUnknown(false);
    setLastAnswer("ACCEPT");
    acceptAction(formData);
  }

  function submitRejection(formData: FormData): void {
    setStatusVerifiedAfterUnknown(false);
    setLastAnswer("REJECT");
    rejectAction(formData);
  }

  async function submitClaim(event: FormEvent<HTMLFormElement>, shownLegal: AccountCreationLegalView): Promise<void> {
    event.preventDefault();
    if (claim.status === "PENDING" || !token) return;
    const formData = new FormData(event.currentTarget);
    const fieldErrors = claimFieldErrors(formData);
    if (Object.keys(fieldErrors).length > 0) {
      setClaim({ status: "INVALID", fieldErrors });
      return;
    }
    setClaim({ status: "PENDING" });

    try {
      const response = await fetch("/api/v1/family/caregiver-invitations/accept-account", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          nationalId: formData.get("nationalId"),
          givenName: formData.get("givenName"),
          familyName: formData.get("familyName"),
          password: formData.get("password"),
          passwordConfirmation: formData.get("passwordConfirmation"),
          acceptLegal: { termsVersionId: shownLegal.terms.id, privacyVersionId: shownLegal.privacy.id },
        }),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      const parsed = caregiverAccountClaimResponseSchema.safeParse(await response.json());
      if (response.ok && parsed.success && parsed.data.status === "ACCEPTED") {
        setClaim({ status: "ACCEPTED" });
        return;
      }
      if (response.ok || response.status >= 500 || !parsed.success || parsed.data.status !== "ERROR") {
        setClaim({ status: "UNCONFIRMED" });
        return;
      }
      const { code, fields, message } = parsed.data;
      if (code === "LEGAL_VERSION_CHANGED") {
        // A newer Terms/Privacy version was published meanwhile: the invitation stays usable; reload and ask again.
        setClaim({ status: "ERROR", message, legal: "VERSION_CHANGED" });
        router.refresh();
      } else if (code === "LEGAL_ACCEPTANCE_REQUIRED") {
        setClaim({ status: "INVALID", fieldErrors: { acceptLegal: message } });
      } else if (code === "PASSWORD_POLICY_REJECTED") {
        setClaim({ status: "INVALID", fieldErrors: { password: message } });
      } else if (code === "INVALID_FIELDS" && fields) {
        setClaim({ status: "INVALID", fieldErrors: Object.fromEntries(fields.map((field) => [field, claimShapeMessages[field]])) });
      } else {
        setClaim({ status: "ERROR", message });
      }
    } catch {
      // The request or its answer was lost: the account may exist.
      setClaim({ status: "UNCONFIRMED" });
    }
  }

  function answerNotice(): React.JSX.Element | null {
    if (answerUnknown && !statusVerifiedAfterUnknown) {
      return (
        <UnknownOutcomeAlert
          active
          recovery={{
            kind: "verify",
            label: "ตรวจสอบสถานะคำเชิญ",
            // A failed check stays in this alert, so its leave-page guard is never lifted without an answer.
            message: checkFailure ?? "ระบบอาจบันทึกคำตอบแล้ว ตรวจสอบสถานะปัจจุบันก่อน คำเชิญที่ตอบแล้วจะใช้ซ้ำไม่ได้",
            onVerify: () => void verifyInvitationStatus(),
            verifying: statusCheckPending,
          }}
        />
      );
    }
    const answer = lastAnswer === "REJECT" ? rejection : acceptance;
    const answerConfirmed = lastAnswer === "REJECT" ? !rejectingUnknown : !acceptingUnknown;
    if (answerConfirmed && answer.status === "ERROR") return <Alert variant="danger">{answer.message}</Alert>;
    return canRetryAfterStatusCheck ? <Alert role="status" variant="info">คำเชิญยังรอคุณตอบรับ</Alert> : null;
  }

  /** Exactly one state, each with its own `h1`; `newAccountStep` only while a new account is needed. */
  function currentState(): { content: ReactNode; newAccountStep?: 1 | 2 } {
    if (claim.status === "ACCEPTED") {
      return {
        newAccountStep: 2,
        content: (
          <InvitationResult action={<PrimaryLink href="/login">เข้าสู่ระบบ</PrimaryLink>} role="status" statusRef={resultRef} title="สร้างบัญชีและตอบรับคำเชิญแล้ว" tone="success">
            <p>เข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่ตั้งไว้</p>
          </InvitationResult>
        ),
      };
    }
    if (claim.status === "UNCONFIRMED" && token) {
      return {
        content: (
          <InvitationResult action={<PrimaryLink href={loginHref(token)}>ลองเข้าสู่ระบบ</PrimaryLink>} role="alert" title="ยังยืนยันผลการสร้างบัญชีไม่ได้" tone="warning">
            <p>ลองเข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่ตั้งไว้ก่อน หากเข้าไม่ได้ ให้เปิดลิงก์คำเชิญอีกครั้ง</p>
          </InvitationResult>
        ),
      };
    }
    if (acceptance.status === "SUCCESS") {
      return { content: <InvitationResult action={<PrimaryLink href="/app/family">ไปหน้าครอบครัวและผู้ดูแล</PrimaryLink>} role="status" statusRef={resultRef} title={acceptance.message} tone="success" /> };
    }
    if (rejection.status === "SUCCESS") {
      return { content: <InvitationResult action={<PrimaryLink href="/app">ไปหน้าแรก</PrimaryLink>} role="status" statusRef={resultRef} title={rejection.message} tone="success" /> };
    }
    if (tokenSnapshot.status === "INVALID" || preview.status === "INVALID") {
      return {
        content: (
          <InvitationResult action={<PrimaryLink href="/app">ไปหน้าแรก</PrimaryLink>} role="status" title={preview.status === "INVALID" ? preview.message : CAREGIVER_INVITATION_UNAVAILABLE_MESSAGE} tone="warning">
            <p>กรุณาขอคำเชิญใหม่จากผู้ป่วย</p>
          </InvitationResult>
        ),
      };
    }
    // Nothing to show yet: either no check has answered, or the answer was an error.
    if (!token || preview.status === "LOADING" || preview.status === "ERROR") {
      const failure = checkFailure ?? (preview.status === "ERROR" ? preview.message : null);
      if (failure === null) return { content: <div role="status"><PublicFormTitle>กำลังตรวจสอบคำเชิญ...</PublicFormTitle></div> };
      return {
        content: (
          <div className="space-y-6">
            <PublicFormStatus idPrefix="caregiver-invitation-check-failed" role="alert" title="ตรวจสอบคำเชิญไม่สำเร็จ" tone="danger"><p>{failure}</p></PublicFormStatus>
            <Button className="w-full" loading={statusCheckPending} onClick={() => void verifyInvitationStatus()}>
              {statusCheckPending ? "กำลังตรวจสอบสถานะ..." : "ลองอีกครั้ง"}
            </Button>
          </div>
        ),
      };
    }
    if (preview.status === "NEEDS_LOGIN") {
      return {
        content: (
          <InvitationResult action={<PrimaryLink href={loginHref(token)}>เข้าสู่ระบบ</PrimaryLink>} role="status" title={preview.message} tone="info">
            <p>หลังเข้าสู่ระบบ ระบบจะกลับมาตรวจสอบคำเชิญนี้อีกครั้ง</p>
          </InvitationResult>
        ),
      };
    }
    if (preview.status === "NEEDS_ACCOUNT") {
      return {
        newAccountStep: 1,
        content: (
          <div className="space-y-5">
            <PublicFormTitle>สร้างบัญชีผู้ดูแล</PublicFormTitle>
            <InvitationDetails invitation={preview.invitation} />
            {legal ? <CaregiverAccountClaimForm legal={legal} onSubmit={(event) => void submitClaim(event, legal)} state={claim} /> : <LegalDocumentsUnavailable />}
            <p className="text-center text-sm"><Link className={publicFormLinkClassName} href={loginHref(token)}>มีบัญชีแล้ว เข้าสู่ระบบ</Link></p>
          </div>
        ),
      };
    }
    // After a lost answer, or an old link opened again. The patient may have ended the sharing since, so it is not claimed.
    if (preview.invitation.invitationStatus === "ACCEPTED") {
      return { content: <InvitationResult action={<PrimaryLink href="/app/family">ไปหน้าครอบครัวและผู้ดูแล</PrimaryLink>} role="status" title="ตอบรับคำเชิญนี้แล้ว" tone="success" /> };
    }
    if (preview.invitation.invitationStatus !== "PENDING") {
      return {
        content: (
          <div className="space-y-6">
            <div role="status">
              <StatusBadge variant={caregiverInvitationStatusVariant(preview.invitation.invitationStatus)}>
                {caregiverInvitationStatusLabel(preview.invitation.invitationStatus)}
              </StatusBadge>
              <PublicFormTitle className="mt-4">คำเชิญนี้ใช้ไม่ได้แล้ว</PublicFormTitle>
            </div>
            <PrimaryLink href="/app">ไปหน้าแรก</PrimaryLink>
          </div>
        ),
      };
    }
    const answersDisabled = accepting || rejecting || (answerUnknown && !canRetryAfterStatusCheck);
    return {
      content: (
        <div className="space-y-5">
          <PublicFormTitle>คำเชิญเป็นผู้ดูแล</PublicFormTitle>
          <InvitationDetails invitation={preview.invitation} />
          {answerNotice()}
          <div className="space-y-3">
            <form action={submitAcceptance}>
              <input name="token" type="hidden" value={token} />
              <Button className="w-full" disabled={answersDisabled} loading={accepting} type="submit">
                {accepting ? "กำลังตอบรับคำเชิญ..." : "ยอมรับคำเชิญเป็นผู้ดูแล"}
              </Button>
            </form>
            <form action={submitRejection}>
              <input name="token" type="hidden" value={token} />
              <Button className="w-full" disabled={answersDisabled} loading={rejecting} type="submit" variant="secondary">
                {rejecting ? "กำลังปฏิเสธ..." : "ปฏิเสธคำเชิญ"}
              </Button>
            </form>
          </div>
        </div>
      ),
    };
  }

  const { content, newAccountStep } = currentState();
  return (
    <PublicFormShell artwork="family-care" currentStep={newAccountStep} steps={newAccountStep ? NEW_ACCOUNT_STEPS : undefined} title="คำเชิญผู้ดูแล">
      {content}
    </PublicFormShell>
  );
}
