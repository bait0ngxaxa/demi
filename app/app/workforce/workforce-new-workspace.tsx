"use client";

import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { submitPreservingInput } from "@/components/ui/mutation-action-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { ActivationPresentation } from "@/components/workforce/activation-presentation";
import { thaiNationalIdFormatError } from "@/modules/identity/schemas/identity-schemas";
import { hospitalMemberProvisionSchema } from "@/modules/workforce/schemas/workforce-person-schemas";
import type { WorkforceHospital } from "@/modules/workforce/services/workforce-service";
import {
  initialWorkforceActivationActionState,
  initialWorkforceProvisionActionState,
  type WorkforceActivationActionState,
  type WorkforceExistingCheckState,
  type WorkforceProvisionActionState,
  type WorkforceProvisionResultState,
} from "@/modules/workforce/transport/action-state";
import {
  checkExistingWorkforcePersonAction,
  provisionHospitalMemberAction,
  provisionOsmAction,
  regenerateWorkforceActivationAction,
  startAssistedWorkforceActivationAction,
} from "@/modules/workforce/transport/server-actions";
import { firstSchemaError } from "@/shared/forms/field-errors";
import {
  classifyWorkforceState,
  formString,
  standardNotice,
  useScopedMutation,
  useScopedMutationSession,
  type MutationNotice,
  type MutationVerdict,
} from "./scoped-mutation";
import { workforceStatuses } from "./workforce-status";

type ProvisionKind = "HOSPITAL_MEMBER" | "OSM";
type Delivery = "REMOTE" | "ASSISTED" | "LATER";
type Step = 1 | 2 | 3;
type Handoff = {
  activationUrl: string;
  activationExpiresAt: string;
  activationMode: "REMOTE" | "ASSISTED";
  maskedName: string;
};

type Draft = {
  givenName: string;
  familyName: string;
  nationalId: string;
  profession: string;
  contactPhone: string;
};

type DetailErrors = Partial<Record<keyof Draft, string>>;

const detailFields = ["givenName", "familyName", "nationalId", "contactPhone", "profession"] as const satisfies readonly (keyof Draft)[];

/** The refused fields that step 2 can show; null when the refusal names none of them. */
function detailErrorsOf(state: WorkforceProvisionActionState): DetailErrors | null {
  if (state.status !== "ERROR" || !state.fieldErrors) return null;
  const errors: DetailErrors = {};
  for (const field of detailFields) {
    if (state.fieldErrors[field]) errors[field] = state.fieldErrors[field];
  }
  return Object.keys(errors).length > 0 ? errors : null;
}

/** Every wrong field of step 2, from the schema of the server. The check digit of the national ID is left to the server. */
function findDetailErrors(kind: ProvisionKind, draft: Draft): DetailErrors {
  const errors: DetailErrors = {};
  for (const field of detailFields) {
    if (field === "profession" && kind === "OSM") continue;
    const message = field === "nationalId"
      ? thaiNationalIdFormatError(draft.nationalId)
      : firstSchemaError(hospitalMemberProvisionSchema.shape[field], draft[field]);
    if (message) errors[field] = message;
  }
  return errors;
}

function describeField(field: keyof Draft, error: string | undefined, hintId?: string): { "aria-describedby"?: string; "aria-invalid"?: true } {
  return error ? { "aria-describedby": `workforce-${field}-error`, "aria-invalid": true } : { "aria-describedby": hintId };
}

function DetailError({ field, message }: { field: keyof Draft; message?: string }): React.JSX.Element | null {
  return message ? <span className="block text-sm font-normal text-danger" id={`workforce-${field}-error`}>{message}</span> : null;
}

const ALREADY_LISTED_MESSAGE = "มีรายชื่อนี้ในโรงพยาบาลนี้แล้ว ไม่ได้เพิ่มซ้ำ";
const CHECK_FAILED_MESSAGE = "ตรวจสอบรายชื่อเดิมไม่สำเร็จ ยังไม่ได้บันทึกข้อมูล กรุณากด “ถัดไป” อีกครั้ง";

function personHref(kind: ProvisionKind, relationshipId: string): string {
  return `/app/workforce/${kind === "OSM" ? "osm" : "staff"}/${encodeURIComponent(relationshipId)}`;
}

/** The stored name, not the typed one: a wrong ID may belong to somebody else on the list. */
function existingPersonMessage(person: Extract<WorkforceExistingCheckState, { status: "EXISTS" }>): string {
  const status = workforceStatuses(person).map(({ label }) => label).join(" · ");
  return `เลขบัตรนี้มีอยู่ในโรงพยาบาลนี้แล้ว: ${person.displayName} (${person.kind === "OSM" ? "อสม." : "เจ้าหน้าที่"} · ${status})`;
}

const professionLabels = {
  DOCTOR: "แพทย์",
  NURSE: "พยาบาล",
  COORDINATOR: "ผู้ประสานงาน",
  OTHER: "อื่น ๆ",
} as const;

function maskName(draft: Draft): string {
  const maskPart = (value: string): string => `${Array.from(value.trim())[0] ?? "*"}***`;
  return `${maskPart(draft.givenName)} ${maskPart(draft.familyName)}`;
}

function provisionMatches(state: WorkforceProvisionActionState, formData: FormData): boolean {
  return state.status === "SUCCESS" &&
    state.result.kind === formString(formData, "kind") &&
    state.result.hospitalId === formString(formData, "targetHospitalId");
}

function provisionNotice(verdict: MutationVerdict, state: WorkforceProvisionActionState): MutationNotice | null {
  if (verdict === "SUCCESS" && state.status === "SUCCESS") {
    if (state.result.idempotent) return { level: "warning", message: ALREADY_LISTED_MESSAGE };
    return { level: "success", message: state.result.kind === "OSM" ? "เพิ่มข้อมูล อสม. แล้ว" : "เพิ่มข้อมูลเจ้าหน้าที่แล้ว" };
  }
  // A conflict about the details is shown at its field in step 2.
  if (verdict === "CONFLICT") return detailErrorsOf(state) ? null : { level: "warning", message: "ไม่สามารถเพิ่มบุคคลนี้ได้ กรุณาตรวจสอบข้อมูล" };
  if (verdict === "FORBIDDEN") return { level: "error", message: "ไม่มีสิทธิ์เพิ่มเจ้าหน้าที่หรือ อสม. ในโรงพยาบาลนี้" };
  return null;
}

function activationMatches(state: WorkforceActivationActionState, formData: FormData): boolean {
  return state.status === "SUCCESS" &&
    state.result.userId === formString(formData, "userId") &&
    state.result.hospitalId === formString(formData, "targetHospitalId") &&
    state.result.kind === formString(formData, "kind");
}

export function WorkforceNewWorkspace({
  hospitals,
  selectedHospitalId,
  initialKind,
  initialStep,
}: {
  hospitals: WorkforceHospital[];
  selectedHospitalId: string;
  initialKind: ProvisionKind | null;
  initialStep: Step;
}): React.JSX.Element {
  const router = useRouter();
  const [kind, setKind] = useState<ProvisionKind | null>(initialKind);
  const [step, setStep] = useState<Step>(initialStep);
  const [draft, setDraft] = useState<Draft>({ givenName: "", familyName: "", nationalId: "", profession: "", contactPhone: "" });
  const [detailErrors, setDetailErrors] = useState<DetailErrors>({});
  const detailsFormRef = useRef<HTMLFormElement>(null);
  /** Set by a refusal only, so correcting one field never moves the focus to another one. */
  const focusErrorRef = useRef(false);
  /** The page of the person that the national ID error names. */
  const [existingHref, setExistingHref] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  /** Changes whenever the running check no longer matches the screen, so its answer is dropped. */
  const checkRef = useRef(0);
  const [delivery, setDelivery] = useState<Delivery>("REMOTE");
  /** The person of the national ID in `draft`, kept while that ID, the kind and the Hospital stay the same. */
  const [created, setCreated] = useState<WorkforceProvisionResultState | null>(null);
  const [outcome, setOutcome] = useState<"LATER" | "INVITED" | "EXISTING" | null>(null);
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const handoffContext = useRef<{ maskedName: string } | null>(null);
  const navigatedAssistedUrls = useRef<Set<string>>(new Set());

  const activationSession = useScopedMutationSession<WorkforceActivationActionState>({ scope: selectedHospitalId });
  const remote = useScopedMutation(activationSession, {
    kind: "remote",
    action: regenerateWorkforceActivationAction,
    initialState: initialWorkforceActivationActionState,
    classify: (state, formData) => classifyWorkforceState(state, activationMatches(state, formData)),
    notice: standardNotice({ success: "ออกลิงก์เปิดใช้งานแล้ว", conflict: "ออกลิงก์ไม่ได้ กรุณาตรวจสอบสถานะล่าสุด", forbidden: "ไม่มีสิทธิ์ออกลิงก์เปิดใช้งาน" }),
    onSettled: ({ state, verdict }) => {
      if (verdict === "SUCCESS" && state.status === "SUCCESS") {
        const context = handoffContext.current;
        setHandoff({ ...state.result, maskedName: context?.maskedName ?? "* ***" });
      }
    },
  });
  const assisted = useScopedMutation(activationSession, {
    kind: "assisted",
    action: startAssistedWorkforceActivationAction,
    initialState: initialWorkforceActivationActionState,
    classify: (state, formData) => classifyWorkforceState(state, activationMatches(state, formData)),
    notice: standardNotice({ conflict: "เริ่มการช่วยเปิดใช้งานไม่ได้ กรุณาตรวจสอบสถานะล่าสุด", forbidden: "ไม่มีสิทธิ์ช่วยเปิดใช้งานบัญชีนี้" }),
    onSettled: ({ state, verdict }) => {
      if (verdict !== "SUCCESS" || state.status !== "SUCCESS") return;
      const { activationUrl } = state.result;
      if (navigatedAssistedUrls.current.has(activationUrl)) return;
      navigatedAssistedUrls.current.add(activationUrl);
      window.location.replace(activationUrl);
    },
  });

  const provisionSession = useScopedMutationSession<WorkforceProvisionActionState>({ scope: selectedHospitalId });
  const provision = useScopedMutation(provisionSession, {
    kind: "provision",
    action: (previous, formData) => formString(formData, "kind") === "OSM"
      ? provisionOsmAction(previous, formData)
      : provisionHospitalMemberAction(previous, formData),
    initialState: initialWorkforceProvisionActionState,
    classify: (state, formData) => classifyWorkforceState(state, provisionMatches(state, formData)),
    notice: provisionNotice,
    onSettled: ({ state, verdict, formData, inScope }) => {
      const refusedDetails = inScope ? detailErrorsOf(state) : null;
      if (refusedDetails) {
        focusErrorRef.current = true;
        setDetailErrors(refusedDetails);
        setExistingHref(null);
        setRouteStep(2);
        return;
      }
      if (verdict !== "SUCCESS" || state.status !== "SUCCESS") return;
      const result = state.result;
      setCreated(result);

      // Nobody was added. A new link would revoke one that may already be handed over, so none is issued from here.
      if (result.idempotent) {
        setOutcome("EXISTING");
        return;
      }
      deliver(result, formData);
    },
  });

  /** Shows the result for a person whom this screen added, or issues the chosen link. Nothing is added here. */
  function deliver(result: WorkforceProvisionResultState, formData: FormData): void {
    if (result.accountStatus === "ACTIVE" || result.accountStatus === "INVITED" || result.relationshipStatus === "INVITED") {
      setOutcome("INVITED");
      return;
    }
    if (formString(formData, "delivery") === "LATER") {
      setOutcome("LATER");
      return;
    }

    const mode = formString(formData, "delivery") === "ASSISTED" ? "ASSISTED" : "REMOTE";
    handoffContext.current = { maskedName: maskName(draft) };
    const activationForm = new FormData();
    activationForm.set("userId", result.userId);
    activationForm.set("targetHospitalId", result.hospitalId);
    activationForm.set("kind", result.kind);
    (mode === "ASSISTED" ? assisted.action : remote.action)(activationForm);
  }

  /** After a refused link, the person is already added: only the delivery is repeated. */
  function submitDelivery(formData: FormData): void {
    if (created && created.hospitalId === selectedHospitalId && created.kind === kind) {
      if (!provisionSession.locked && !activationSession.locked) deliver(created, formData);
      return;
    }
    provision.action(formData);
  }

  function dropCheck(): void {
    checkRef.current += 1;
    setChecking(false);
    setCheckError(null);
  }

  function setRouteStep(nextStep: Step, nextKind = kind): void {
    dropCheck();
    setStep(nextStep);
    const params = new URLSearchParams({ hospitalId: selectedHospitalId, step: String(nextStep) });
    if (nextKind) params.set("kind", nextKind);
    router.replace(`/app/workforce/new?${params.toString()}`, { scroll: false });
  }

  function submitDetails(event: React.FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (!kind) return;
    const errors = findDetailErrors(kind, draft);
    showDetailErrors(errors);
    if (Object.keys(errors).length === 0) checkExistingPerson(kind);
  }

  function showDetailErrors(errors: DetailErrors, href: string | null = null): void {
    focusErrorRef.current = Object.keys(errors).length > 0;
    setDetailErrors(errors);
    setExistingHref(href);
  }

  /** Only an answer that nobody is on the list opens the next step. Nothing is saved here, so a failure can be repeated. */
  function checkExistingPerson(checkedKind: ProvisionKind): void {
    dropCheck();
    const check = checkRef.current;
    setChecking(true);
    startTransition(async () => {
      let answer: WorkforceExistingCheckState | null = null;
      try {
        answer = await checkExistingWorkforcePersonAction({
          kind: checkedKind,
          nationalId: draft.nationalId,
          targetHospitalId: selectedHospitalId,
        });
      } catch (error) {
        unstable_rethrow(error);
      }
      if (check !== checkRef.current) return;
      setChecking(false);

      if (answer?.status === "CLEAR") {
        setRouteStep(3);
      } else if (answer?.status === "EXISTS") {
        showDetailErrors({ nationalId: existingPersonMessage(answer) }, personHref(answer.kind, answer.relationshipId));
      } else if (answer?.status === "ERROR" && answer.fieldErrors?.nationalId) {
        showDetailErrors({ nationalId: answer.fieldErrors.nationalId });
      } else {
        setCheckError(answer?.status === "ERROR" && answer.code === "FORBIDDEN" ? answer.message : CHECK_FAILED_MESSAGE);
      }
    });
  }

  function updateDraft(field: keyof Draft, value: string): void {
    setDraft((current) => ({ ...current, [field]: value }));
    setDetailErrors((current) => ({ ...current, [field]: undefined }));
    if (field === "nationalId") {
      setExistingHref(null);
      setCreated(null);
    }
  }

  // Another Hospital, or leaving the page, makes the running check and the added person meaningless.
  useEffect(() => {
    return () => {
      checkRef.current += 1;
      setChecking(false);
      setCreated(null);
    };
  }, [selectedHospitalId]);

  useEffect(() => {
    // A locked field cannot take the focus.
    if (step !== 2 || checking || !focusErrorRef.current) return;
    focusErrorRef.current = false;
    detailsFormRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [checking, detailErrors, step]);

  const relationshipHref = created
    ? personHref(created.kind, created.relationshipId)
    : `/app/workforce?hospitalId=${encodeURIComponent(selectedHospitalId)}&tab=pending`;
  // A refusal of the details is shown at their fields in step 2.
  const failureState = provision.state.status === "ERROR" && !detailErrorsOf(provision.state) ? provision.state : null;
  // The latest attempt only: a retry may use the other delivery choice.
  const activationState = activationSession.latest?.state;
  const activationFailure = activationState?.status === "ERROR" ? activationState : null;
  const readyForProvision = kind !== null && Object.keys(findDetailErrors(kind, draft)).length === 0;

  return (
    <div className="content-workspace mx-auto max-w-3xl break-words">
      <PageHeader
        breadcrumbs={[{ label: "จัดการเจ้าหน้าที่", href: `/app/workforce?hospitalId=${encodeURIComponent(selectedHospitalId)}` }, { label: "เพิ่มเจ้าหน้าที่ / อสม." }]}
        description={`เพิ่มรายชื่อสำหรับ ${hospitals.find(({ id }) => id === selectedHospitalId)?.name ?? "โรงพยาบาล"}`}
        title="เพิ่มเจ้าหน้าที่ / อสม."
      />

      <ol aria-label="ขั้นตอนการเพิ่มเจ้าหน้าที่" className="mt-6 grid grid-cols-3 gap-2">
        {([ [1, "ประเภท"], [2, "ข้อมูล"], [3, "วิธีส่งมอบ"] ] as const).map(([number, label]) => (
          <li aria-current={step === number ? "step" : undefined} className={`flex min-h-14 items-center gap-2 border-b-2 px-2 py-2 text-sm ${step === number ? "border-action-primary font-semibold text-brand-strong" : "border-border text-text-muted"}`} key={number}>
            <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${step === number ? "bg-brand-soft text-brand-strong" : "bg-surface-muted"}`}>{number}</span>
            <span>{label}</span>
          </li>
        ))}
      </ol>

      {handoff ? (
        <div className="mt-6">
          <ActivationPresentation
            activationUrl={handoff.activationUrl}
            expiresAt={handoff.activationExpiresAt}
            maskedName={handoff.maskedName}
            onFinish={() => router.push(`/app/workforce?hospitalId=${encodeURIComponent(selectedHospitalId)}&tab=pending`)}
            title={handoff.activationMode === "ASSISTED" ? "พร้อมช่วยเปิดใช้งานบนเครื่องนี้" : "ส่งคำเชิญแล้ว · ลิงก์พร้อมส่งมอบ"}
          />
          <Link
            className={`${buttonClassName({ variant: "secondary" })} mt-4`}
            href={`/app/workforce/new?hospitalId=${encodeURIComponent(selectedHospitalId)}&step=1`}
            onClick={(event) => {
              event.preventDefault();
              setHandoff(null);
              setDraft({ givenName: "", familyName: "", nationalId: "", profession: "", contactPhone: "" });
              setCreated(null);
              setOutcome(null);
              setKind(null);
              setStep(1);
              router.push(`/app/workforce/new?hospitalId=${encodeURIComponent(selectedHospitalId)}&step=1`);
            }}
          >เพิ่มเจ้าหน้าที่ / อสม. อีกคน</Link>
        </div>
      ) : outcome ? (
        <Panel className="mt-6">
          {outcome === "EXISTING" ? (
            <Alert variant="warning">
              <p className="font-semibold">{ALREADY_LISTED_MESSAGE}</p>
              <p className="mt-1">ระบบไม่ได้ออกลิงก์เปิดใช้งานใหม่ หากต้องส่งลิงก์ ให้ออกในหน้ารายละเอียด</p>
            </Alert>
          ) : (
            <Alert variant="success">
              <p className="font-semibold">{outcome === "LATER" ? "เพิ่มรายชื่อแล้ว · รอเปิดใช้งาน" : "ส่งคำเชิญแล้ว ผู้ใช้ต้องเข้าสู่ระบบเพื่อยอมรับ"}</p>
              <p className="mt-1">{maskName(draft)}</p>
            </Alert>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <Link className={buttonClassName({ variant: "primary" })} href={relationshipHref}>ดูรายละเอียด</Link>
            <Link className={buttonClassName({ variant: "secondary" })} href={`/app/workforce?hospitalId=${encodeURIComponent(selectedHospitalId)}&tab=pending`}>กลับรายชื่อ</Link>
          </div>
        </Panel>
      ) : (
        <Panel className="mt-6">
          <p className="text-sm leading-6 text-muted">โรงพยาบาลที่เลือก: <strong className="text-text">{hospitals.find(({ id }) => id === selectedHospitalId)?.name ?? "โรงพยาบาล"}</strong></p>
          {step === 1 ? (
            <fieldset className="mt-5 space-y-3">
              <legend className="text-lg font-semibold">เลือกประเภทผู้ปฏิบัติงาน</legend>
              {([ ["HOSPITAL_MEMBER", "เจ้าหน้าที่โรงพยาบาล"], ["OSM", "อสม."] ] as const).map(([value, label]) => (
                <label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-control border px-4 py-3 ${kind === value ? "border-action-primary bg-brand-soft" : "border-border bg-surface"}`} key={value}>
                  <input checked={kind === value} name="workforce-kind" onChange={() => { setKind(value); setCreated(null); }} type="radio" value={value} />
                  <span className="font-semibold">{label}</span>
                </label>
              ))}
              <Button className="mt-3 w-full" disabled={!kind} onClick={() => setRouteStep(2)} type="button">ถัดไป</Button>
            </fieldset>
          ) : null}

          {step === 2 ? (
            <form className="mt-5 space-y-4" noValidate onSubmit={submitDetails} ref={detailsFormRef}>
              <h2 className="text-lg font-semibold">กรอกข้อมูล{kind === "OSM" ? " อสม." : "เจ้าหน้าที่โรงพยาบาล"}</h2>
              <fieldset className="min-w-0 space-y-4" disabled={checking}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="space-y-2 text-sm font-semibold"><span>ชื่อ</span><Input {...describeField("givenName", detailErrors.givenName)} autoComplete="given-name" maxLength={120} onChange={(event) => updateDraft("givenName", event.target.value)} required value={draft.givenName} /><DetailError field="givenName" message={detailErrors.givenName} /></label>
                <label className="space-y-2 text-sm font-semibold"><span>นามสกุล</span><Input {...describeField("familyName", detailErrors.familyName)} autoComplete="family-name" maxLength={120} onChange={(event) => updateDraft("familyName", event.target.value)} required value={draft.familyName} /><DetailError field="familyName" message={detailErrors.familyName} /></label>
              </div>
              <label className="block space-y-2 text-sm font-semibold"><span>เลขบัตรประชาชน</span><Input {...describeField("nationalId", detailErrors.nationalId)} autoComplete="off" inputMode="numeric" maxLength={13} onChange={(event) => updateDraft("nationalId", event.target.value)} required value={draft.nationalId} /><DetailError field="nationalId" message={detailErrors.nationalId} /></label>
              {detailErrors.nationalId && existingHref ? <Link className="inline-flex min-h-11 items-center text-sm font-semibold underline" href={existingHref}>ดูรายละเอียด</Link> : null}
              <label className="block space-y-2 text-sm font-semibold"><span>เบอร์ติดต่อ</span>
                <Input autoComplete="tel" inputMode="tel" maxLength={32} required value={draft.contactPhone} onChange={(event) => updateDraft("contactPhone", event.target.value)} {...describeField("contactPhone", detailErrors.contactPhone, kind === "OSM" ? "osm-phone-help" : undefined)} />
                <DetailError field="contactPhone" message={detailErrors.contactPhone} />
                {kind === "OSM" ? <span className="block text-sm font-normal text-muted" id="osm-phone-help">เบอร์นี้จะแสดงให้ผู้ป่วยที่ อสม. ดูแลเห็น</span> : null}
              </label>
              {kind === "HOSPITAL_MEMBER" ? (
                <label className="block space-y-2 text-sm font-semibold"><span>วิชาชีพ</span>
                  <Select {...describeField("profession", detailErrors.profession)} onChange={(event) => updateDraft("profession", event.target.value)} required value={draft.profession}>
                    <option disabled value="">เลือกวิชาชีพ</option>
                    {Object.entries(professionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                  <DetailError field="profession" message={detailErrors.profession} />
                </label>
              ) : null}
              </fieldset>
              {checkError ? <Alert role="alert" variant="danger">{checkError}</Alert> : null}
              <div className="flex flex-wrap justify-between gap-3 pt-2">
                <Button onClick={() => setRouteStep(1)} type="button" variant="secondary">ย้อนกลับ</Button>
                <Button loading={checking} type="submit">{checking ? "กำลังตรวจสอบ..." : "ถัดไป"}</Button>
              </div>
            </form>
          ) : null}

          {step === 3 ? (
            <div className="mt-5">
              <h2 className="text-lg font-semibold">เลือกวิธีส่งมอบ</h2>
              <p className="mt-1 text-sm text-muted">{maskName(draft)}</p>
              <form action={submitDelivery} className="mt-4 space-y-3" onSubmit={(event) => submitPreservingInput(submitDelivery)(event)}>
                <input name="targetHospitalId" type="hidden" value={selectedHospitalId} />
                <input name="kind" type="hidden" value={kind ?? ""} />
                <input name="givenName" type="hidden" value={draft.givenName} />
                <input name="familyName" type="hidden" value={draft.familyName} />
                <input name="nationalId" type="hidden" value={draft.nationalId} />
                <input name="contactPhone" type="hidden" value={draft.contactPhone} />
                {kind === "HOSPITAL_MEMBER" ? <input name="profession" type="hidden" value={draft.profession} /> : null}
                <input name="deferActivation" type="hidden" value="true" />
                {([
                  ["REMOTE", "ส่งคำเชิญ (ลิงก์ / QR)", "ออกลิงก์ใช้ครั้งเดียวให้ผู้ใช้ตั้งรหัสผ่านเอง"],
                  ["ASSISTED", "ช่วยตั้งรหัสผ่านบนเครื่องนี้", "ออกลิงก์ช่วยเหลือชั่วคราวและออกจากระบบผู้ดูแลก่อนส่งมอบเครื่อง"],
                  ["LATER", "ทำภายหลัง", "เพิ่มรายชื่อโดยยังไม่ออกลิงก์"],
                ] as const).map(([value, label, description]) => (
                  <label className={`flex min-h-16 cursor-pointer gap-3 rounded-control border px-4 py-3 ${delivery === value ? "border-action-primary bg-brand-soft" : "border-border bg-surface"}`} key={value}>
                    <input checked={delivery === value} name="delivery" onChange={() => setDelivery(value)} type="radio" value={value} />
                    <span><span className="block font-semibold">{label}</span><span className="mt-1 block text-sm text-muted">{description}</span></span>
                  </label>
                ))}
                {failureState && !provisionSession.unconfirmed ? <Alert role="alert" variant={failureState.code === "CONFLICT" ? "warning" : "danger"}>{failureState.message}</Alert> : null}
                <UnknownOutcomeAlert active={provision.unknownOutcome || provisionSession.unconfirmed} recovery={{ kind: "reload", label: "ตรวจสอบรายชื่อ", message: "ผลการเพิ่มอาจบันทึกแล้ว กรุณาตรวจสอบรายชื่อก่อนเริ่มรายการใหม่" }} />
                {activationFailure && !activationSession.unconfirmed ? <Alert role="alert" variant={activationFailure.code === "CONFLICT" ? "warning" : "danger"}>{activationFailure.message}</Alert> : null}
                <UnknownOutcomeAlert active={remote.unknownOutcome || assisted.unknownOutcome || activationSession.unconfirmed} recovery={{ kind: "reload", label: "ตรวจสอบรายละเอียด", message: "เพิ่มรายชื่อแล้ว แต่ระบบยังยืนยันผลการออกลิงก์ไม่ได้ กรุณาตรวจสอบรายชื่อก่อนออกลิงก์อีกครั้ง" }} />
                {created ? <Link className="text-sm font-semibold underline" href={relationshipHref}>ดูรายละเอียดรายชื่อที่เพิ่มแล้ว</Link> : null}
                <div className="flex flex-wrap justify-between gap-3 pt-2">
                  <Button disabled={provision.pending || provisionSession.unconfirmed || activationSession.locked} onClick={() => setRouteStep(2)} type="button" variant="secondary">ย้อนกลับ</Button>
                  <Button className="min-w-44" disabled={!readyForProvision || provision.pending || provisionSession.unconfirmed || activationSession.locked || outcome !== null} loading={provision.pending || remote.pending || assisted.pending} type="submit">
                    {provision.pending ? "กำลังบันทึก..." : remote.pending || assisted.pending ? "กำลังเตรียมลิงก์..." : "ยืนยันและดำเนินการ"}
                  </Button>
                </div>
              </form>
            </div>
          ) : null}
        </Panel>
      )}
    </div>
  );
}
