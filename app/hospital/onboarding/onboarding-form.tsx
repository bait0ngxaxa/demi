"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import {
  PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLabelClassName, publicFormLinkClassName, type PublicFormStep,
} from "@/components/public-form/public-form-shell";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  initialHospitalOnboardingSubmitActionState,
  type HospitalOnboardingSubmitActionState,
} from "@/modules/hospital-onboarding/transport/action-state";
import {
  searchOnboardingHospitalsAction,
  submitHospitalOnboardingAction,
} from "@/modules/hospital-onboarding/transport/server-actions";
import { useServerSearch } from "@/components/search/use-server-search";
import {
  HOSPITAL_SEARCH_MAX_LENGTH,
  HOSPITAL_SEARCH_RESULT_LIMIT,
  ONBOARDING_HOSPITAL_SEARCH_MIN_LENGTH,
} from "@/shared/search/hospital-search";

import {
  groupOnboardingHospitals,
  hospitalRoleLabel,
  type OnboardingHospitalOption,
} from "./hospital-groups";
import { hospitalDisplayNames } from "@/modules/hospital-hierarchy/presentation/hospital-display-names";
import { PasswordInput } from "@/components/ui/password-input";
import { SearchInput } from "@/components/ui/search-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT } from "@/modules/auth/domain/password-policy-copy";
import { LegalAcceptanceFields } from "@/components/legal/legal-acceptance-fields";
import type { AccountCreationLegalView } from "@/modules/legal/domain/legal-views";

type HospitalOnboardingFormProps = {
  legal: AccountCreationLegalView;
};

const HOSPITAL_SEARCH_ERROR = "ไม่สามารถค้นหาโรงพยาบาลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง";

const ONBOARDING_STEPS: readonly PublicFormStep[] = [
  { label: "ส่งคำขอ" },
  { label: "รอการอนุมัติ", note: "โดยผู้ดูแลระบบ DEMI" },
  { label: "เข้าสู่ระบบ" },
];

/** The applicant has only one thing to do, so phones show no counter; the line under the `h1` tells the rest. */
function onboardingShell(content: ReactNode, currentStep: 1 | 2): React.JSX.Element {
  return (
    <PublicFormShell artwork="hospital-operations" currentStep={currentStep} showMobileProgress={false} steps={ONBOARDING_STEPS} title="ขอใช้งานสำหรับโรงพยาบาล" width="wide">
      {content}
    </PublicFormShell>
  );
}

export function HospitalOnboardingForm({ legal }: HospitalOnboardingFormProps): React.JSX.Element {
  const router = useRouter();
  const [state, formAction, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<
    HospitalOnboardingSubmitActionState,
    FormData
  >(submitHospitalOnboardingAction, initialHospitalOnboardingSubmitActionState);
  // The server answers at most ten matches for two or more characters; the registry never reaches the browser.
  const hospitalSearch = useServerSearch<OnboardingHospitalOption>({
    scope: "onboarding",
    search: (query) => searchOnboardingHospitalsAction(query),
    errorMessage: HOSPITAL_SEARCH_ERROR,
    minLength: ONBOARDING_HOSPITAL_SEARCH_MIN_LENGTH,
  });
  const [selectedHospital, setSelectedHospital] = useState<OnboardingHospitalOption | null>(null);
  const selectedHospitalId = selectedHospital?.id ?? "";
  const formRef = useRef<HTMLFormElement>(null);
  const successStatusRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const changeHospitalButtonRef = useRef<HTMLButtonElement>(null);
  const focusAfterSelectionRef = useRef<"search" | "change" | null>(null);
  const searchResults = hospitalSearch.shown?.items;
  const visibleSelectionGroups = useMemo(() => groupOnboardingHospitals(searchResults ?? []), [searchResults]);
  // Same-named options are told apart by registration date; codes are never shown.
  const optionNames = useMemo(() => hospitalDisplayNames((searchResults ?? []).map(({ id, name, createdAt }) => ({ id, name, registeredAt: createdAt }))), [searchResults]);
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);
  const selectedHospitalContext = selectedHospital ? hospitalRoleLabel(selectedHospital) : null;
  const selectedHospitalStatus = selectedHospital
    ? `เลือกแล้ว: ${selectedLabel ?? selectedHospital.name}${selectedHospitalContext ? ` ${selectedHospitalContext}` : ""}`
    : "กรุณาเลือกโรงพยาบาลจากรายการ";
  const hasVisibleHospitals = visibleSelectionGroups.length > 0;
  const errorMessage = state.status === "ERROR" ? state.message : undefined;
  const fieldErrors = state.status === "ERROR" ? state.fieldErrors ?? {} : {};

  // A newer Terms/Privacy version was published meanwhile: reload the versions and ask again.
  const legalVersionChanged = state.status === "ERROR" && state.code === "LEGAL_VERSION_CHANGED";
  useEffect(() => {
    if (legalVersionChanged) router.refresh();
  }, [legalVersionChanged, router]);

  function selectHospital(hospital: OnboardingHospitalOption): void {
    focusAfterSelectionRef.current = "change";
    setSelectedHospital(hospital);
    setSelectedLabel(optionNames.get(hospital.id) ?? hospital.name);
    hospitalSearch.setQuery("");
  }

  useEffect(() => {
    const focusTarget = focusAfterSelectionRef.current;
    focusAfterSelectionRef.current = null;

    if (focusTarget === "change") changeHospitalButtonRef.current?.focus();
    if (focusTarget === "search") searchInputRef.current?.focus();
  }, [selectedHospitalId]);

  useEffect(() => {
    if (state.status !== "ERROR" || !state.fieldErrors) {
      return;
    }

    if (state.fieldErrors.hospitalCode) {
      (selectedHospital ? changeHospitalButtonRef.current : searchInputRef.current)?.focus();
      return;
    }

    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [selectedHospital, state]);

  useEffect(() => {
    if (state.status === "SUCCESS") {
      successStatusRef.current?.focus();
    }
  }, [state.status]);

  if (state.status === "SUCCESS") {
    return onboardingShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="hospital-onboarding-success" role="status" statusRef={successStatusRef} title="ส่งคำขอแล้ว" tone="success">
          <p>กรุณารอผู้ดูแลระบบ DEMI ตรวจสอบและอนุมัติก่อนเข้าสู่ระบบ</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          กลับไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
      2,
    );
  }

  return onboardingShell(
    <form action={formAction} className="space-y-7" onSubmit={submitPreservingInput(formAction)} ref={formRef}>
      <div>
        <PublicFormTitle>ส่งคำขอ</PublicFormTitle>
        <p className="mt-2 text-base leading-7 text-text-muted">เข้าสู่ระบบได้หลังคำขอได้รับอนุมัติ</p>
      </div>

      <fieldset
        aria-invalid={fieldErrors.hospitalCode ? true : undefined}
        aria-describedby={fieldErrors.hospitalCode ? "hospitalCode-error" : undefined}
        className="space-y-4"
      >
        <legend className="text-lg font-semibold text-text">โรงพยาบาล</legend>
        {selectedHospital ? (
          <div className="flex items-start justify-between gap-4 rounded-panel border border-brand bg-brand-soft p-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-6 text-brand-strong">เลือกแล้ว</p>
              <p className="mt-1 break-words font-semibold text-text">{selectedLabel ?? selectedHospital.name}</p>
              {selectedHospitalContext ? (
                <p className="mt-1 break-words text-sm leading-6 text-text-muted">
                  {selectedHospitalContext}
                </p>
              ) : null}
            </div>
            <Button
              className="shrink-0"
              disabled={pending}
              ref={changeHospitalButtonRef}
              size="compact"
              variant="secondary"
              onClick={() => {
                focusAfterSelectionRef.current = "search";
                setSelectedHospital(null);
                hospitalSearch.setQuery("");
              }}
            >
              เปลี่ยนโรงพยาบาล
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <label className={publicFormLabelClassName} htmlFor="hospitalSearch">
                ค้นหาชื่อโรงพยาบาลแม่ข่าย
              </label>
              <SearchInput
                autoComplete="off"
                disabled={pending}
                id="hospitalSearch"
                maxLength={HOSPITAL_SEARCH_MAX_LENGTH}
                onChange={(event) => hospitalSearch.setQuery(event.target.value)}
                placeholder="เช่น โรงพยาบาลแก่งคอย"
                ref={searchInputRef}
                value={hospitalSearch.query}
              />
              <p className="text-sm leading-6 text-text-muted">พิมพ์อย่างน้อย {ONBOARDING_HOSPITAL_SEARCH_MIN_LENGTH} ตัวอักษร ระบบแสดงไม่เกิน {HOSPITAL_SEARCH_RESULT_LIMIT} แห่งที่ตรงกัน</p>
            </div>

            <div
              aria-label="รายการโรงพยาบาลที่เลือกได้"
              aria-describedby={fieldErrors.hospitalCode ? "hospitalCode-error" : undefined}
              className="max-h-80 min-w-0 space-y-3 overflow-y-auto rounded-panel border border-border bg-canvas p-2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
              role="region"
              tabIndex={0}
            >
              {hospitalSearch.belowMinimum ? (
                <p className="px-3 py-4 text-sm leading-6 text-text-muted">
                  พิมพ์ชื่อโรงพยาบาลเพื่อค้นหา
                </p>
              ) : !hospitalSearch.shown ? (
                <p className="px-3 py-4 text-sm leading-6 text-text-muted" role="status">
                  กำลังค้นหาโรงพยาบาล...
                </p>
              ) : hospitalSearch.shown.error && !hasVisibleHospitals ? (
                <div className="px-3 py-4 text-sm leading-6 text-text-muted" role="alert">
                  <p>{hospitalSearch.shown.error}</p>
                  <Button
                    className="mt-2"
                    disabled={pending || !hospitalSearch.answered}
                    onClick={hospitalSearch.retry}
                    size="compact"
                    variant="secondary"
                  >
                    ลองอีกครั้ง
                  </Button>
                </div>
              ) : !hasVisibleHospitals ? (
                <p className="px-3 py-4 text-sm leading-6 text-text-muted">
                  ไม่พบโรงพยาบาลที่เปิดรับคำขอที่ตรงกับคำค้นหา
                </p>
              ) : (
                <>
                  {visibleSelectionGroups.map((group) => {
                    const headingId = `hospital-group-${group.key}`;

                    return (
                      <section aria-labelledby={headingId} className="min-w-0" key={group.key}>
                        <h3
                          className="break-words px-3 py-2 text-sm font-semibold text-text"
                          id={headingId}
                        >
                          {group.title}
                        </h3>
                        <ul className="space-y-2">
                          {group.hospitals.map((hospital) => (
                            <li key={hospital.id}>
                              <button
                                aria-label={`เลือกโรงพยาบาล ${optionNames.get(hospital.id) ?? hospital.name}`}
                                className="w-full rounded-control border border-transparent bg-surface px-3 py-3 text-left transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
                                disabled={pending}
                                onClick={() => selectHospital(hospital)}
                                type="button"
                              >
                                <span className="block break-words font-semibold text-text">
                                  {optionNames.get(hospital.id) ?? hospital.name}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })}
                </>
              )}
            </div>
          </>
        )}

        <input name="hospitalCode" type="hidden" value={selectedHospital?.hospitalCode ?? ""} />
        <p className="min-h-6 text-sm leading-6 text-text-muted" aria-live="polite" role="status">
          {selectedHospitalStatus}
        </p>
        {fieldErrors.hospitalCode ? (
          <p className="text-sm leading-6 text-danger" id="hospitalCode-error">
            {fieldErrors.hospitalCode}
          </p>
        ) : null}
      </fieldset>

      {/* The line is on a wrapper: a legend would sit on top of its own fieldset border. */}
      <div className="border-t border-border pt-7">
        <fieldset className="space-y-5">
          <legend className="text-lg font-semibold text-text">ผู้สมัคร</legend>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <label className={publicFormLabelClassName} htmlFor="givenName">
                ชื่อ
              </label>
              <Input
                aria-describedby={fieldErrors.givenName ? "givenName-error" : undefined}
                aria-invalid={fieldErrors.givenName ? true : undefined}
                autoComplete="given-name"
                disabled={pending}
                id="givenName"
                maxLength={120}
                name="givenName"
                required
                type="text"
              />
              {fieldErrors.givenName ? (
                <p className="text-sm leading-6 text-danger" id="givenName-error">
                  {fieldErrors.givenName}
                </p>
              ) : null}
            </div>
            <div className="space-y-2">
              <label className={publicFormLabelClassName} htmlFor="familyName">
                นามสกุล
              </label>
              <Input
                aria-describedby={fieldErrors.familyName ? "familyName-error" : undefined}
                aria-invalid={fieldErrors.familyName ? true : undefined}
                autoComplete="family-name"
                disabled={pending}
                id="familyName"
                maxLength={120}
                name="familyName"
                required
                type="text"
              />
              {fieldErrors.familyName ? (
                <p className="text-sm leading-6 text-danger" id="familyName-error">
                  {fieldErrors.familyName}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <label className={publicFormLabelClassName} htmlFor="nationalId">
              เลขบัตรประชาชน
            </label>
            <Input
              aria-describedby={fieldErrors.nationalId ? "nationalId-error" : undefined}
              aria-invalid={fieldErrors.nationalId ? true : undefined}
              autoCapitalize="none"
              autoComplete="username"
              disabled={pending}
              id="nationalId"
              inputMode="numeric"
              maxLength={13}
              name="nationalId"
              pattern="[0-9]{13}"
              placeholder="เลข 13 หลัก"
              required
              spellCheck={false}
              type="text"
            />
            {fieldErrors.nationalId ? (
              <p className="text-sm leading-6 text-danger" id="nationalId-error">
                {fieldErrors.nationalId}
              </p>
            ) : null}
          </div>
        </fieldset>
      </div>

      <div className="border-t border-border pt-7">
        <fieldset className="space-y-5">
          <legend className="text-lg font-semibold text-text">รหัสผ่าน</legend>
          <div className="space-y-2">
            <label className={publicFormLabelClassName} htmlFor="password">
              รหัสผ่าน
            </label>
            <PasswordInput
              aria-describedby={fieldErrors.password ? "password-error" : "password-hint"}
              aria-invalid={fieldErrors.password ? true : undefined}
              autoComplete="new-password"
              className={inputClassName}
              disabled={pending}
              id="password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="password"
              required
            />
            {fieldErrors.password ? (
              <p className="text-sm leading-6 text-danger" id="password-error">
                {fieldErrors.password}
              </p>
            ) : (
              <p className="text-sm leading-6 text-text-muted" id="password-hint">
                {PASSWORD_POLICY_HINT}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label className={publicFormLabelClassName} htmlFor="passwordConfirmation">
              ยืนยันรหัสผ่าน
            </label>
            <PasswordInput
              aria-describedby={
                fieldErrors.passwordConfirmation ? "passwordConfirmation-error" : undefined
              }
              aria-invalid={fieldErrors.passwordConfirmation ? true : undefined}
              autoComplete="new-password"
              className={inputClassName}
              disabled={pending}
              id="passwordConfirmation"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="passwordConfirmation"
              required
            />
            {fieldErrors.passwordConfirmation ? (
              <p
                className="text-sm leading-6 text-danger"
                id="passwordConfirmation-error"
              >
                {fieldErrors.passwordConfirmation}
              </p>
            ) : null}
          </div>
        </fieldset>
      </div>

      <LegalAcceptanceFields
        disabled={pending}
        error={fieldErrors.acceptLegal}
        idPrefix="hospital-onboarding"
        key={`${legal.terms.id}:${legal.privacy.id}`}
        legal={legal}
      />

      {state.status === "ERROR" && errorMessage && !Object.keys(fieldErrors).length ? (
        <Alert role="alert" variant={state.code === "UNAVAILABLE" || state.code === "LEGAL_VERSION_CHANGED" ? "warning" : "danger"}>
          {errorMessage}
        </Alert>
      ) : null}

      <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />

      <div className="space-y-2">
        <Button className="w-full" disabled={unknownOutcome || !selectedHospital} loading={pending} type="submit">
          {pending ? "กำลังส่งคำขอ..." : "ส่งคำขอ"}
        </Button>
        <p className="text-center text-sm text-text-muted">
          มีบัญชีแล้ว{" "}
          <Link className={publicFormLinkClassName} href="/login">เข้าสู่ระบบ</Link>
        </p>
      </div>
    </form>,
    1,
  );
}
