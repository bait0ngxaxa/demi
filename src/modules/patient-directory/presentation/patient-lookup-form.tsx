"use client";

import Form from "next/form";
import { useId, useRef, useState, type ReactNode } from "react";

import { DirectorySearchRow } from "@/components/ui/directory-search-row";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { SearchInput } from "@/components/ui/search-input";
import {
  PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH,
  PATIENT_DIRECTORY_NAME_MAX_LENGTH,
  type PatientDirectoryLookupType,
} from "../schemas/patient-directory-schemas";

const lookupPresentation = {
  NAME: {
    mode: "ค้นหาด้วยชื่อ",
    label: "ชื่อผู้ป่วย",
    placeholder: "พิมพ์ชื่อหรือนามสกุล",
    hint: "ชื่อพิมพ์บางส่วนได้",
    maxLength: PATIENT_DIRECTORY_NAME_MAX_LENGTH,
  },
  HOSPITAL_NUMBER: {
    mode: "ค้นหาด้วย HN",
    label: "HN",
    placeholder: "เช่น HN-001",
    hint: "HN ต้องตรงทั้งหมด",
    maxLength: PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH,
  },
} satisfies Record<PatientDirectoryLookupType, {
  mode: string; label: string; placeholder: string; hint: string; maxLength: number;
}>;

const modes = ["NAME", "HOSPITAL_NUMBER"] as const;

export function PatientLookupForm({
  action,
  appliedKey,
  lookupType,
  value,
  children,
}: {
  action: string;
  appliedKey: string;
  lookupType: PatientDirectoryLookupType;
  value: string;
  /** Hidden inputs for the current Hospital and any applied secondary filters. */
  children: ReactNode;
}): React.JSX.Element {
  const id = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const clearForm = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState({ appliedKey, mode: lookupType, term: value });
  if (draft.appliedKey !== appliedKey) {
    // Apply the server snapshot on history navigation without replacing the focused search field.
    setDraft({ appliedKey, mode: lookupType, term: value });
  }

  const presentation = lookupPresentation[draft.mode];

  return (
    <>
      <Form action={action} aria-label="ค้นหาผู้ป่วย" className="space-y-2" scroll={false}>
        {children}
        <fieldset className="min-w-0">
          <legend className="sr-only">ค้นหาด้วย</legend>
          <div className="inline-grid max-w-full grid-cols-2 gap-1 rounded-control bg-surface-muted p-1">
            {modes.map((mode) => (
              <label className="min-w-0 cursor-pointer" key={mode}>
                <input
                  checked={draft.mode === mode}
                  className="peer sr-only"
                  name="lookupType"
                  onChange={() => setDraft({ appliedKey, mode, term: mode === lookupType ? value : "" })}
                  type="radio"
                  value={mode}
                />
                <span className="flex min-h-12 items-center justify-center rounded-control border border-transparent px-2 text-center text-sm font-semibold text-text-muted hover:text-text peer-checked:border-border-strong peer-checked:bg-surface peer-checked:text-brand-strong peer-focus-visible:ring-4 peer-focus-visible:ring-focus-ring">
                  {lookupPresentation[mode].mode}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-sm font-semibold text-text" htmlFor={id}>{presentation.label}</label>
        <DirectorySearchRow>
          <SearchInput
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            id={id}
            maxLength={presentation.maxLength}
            name="value"
            onClear={() => {
              setDraft({ ...draft, term: "" });
              if (value) clearForm.current?.requestSubmit();
            }}
            onInput={(event) => setDraft({ ...draft, term: event.currentTarget.value })}
            placeholder={presentation.placeholder}
            ref={searchInput}
            submitOnClear={false}
            value={draft.term}
          />
        </DirectorySearchRow>
        <p className="text-sm text-text-muted" id={`${id}-hint`}>
          {presentation.hint}
          {value && draft.mode !== lookupType ? " ผลลัพธ์ยังใช้คำค้นที่ส่งก่อนหน้า" : ""}
        </p>
      </Form>
      <Form
        action={action}
        hidden={!value || !!draft.term}
        onSubmit={() => searchInput.current?.focus({ preventScroll: true })}
        ref={clearForm}
        scroll={false}
      >
        {children}
        <input name="lookupType" type="hidden" value={lookupType} />
        <PendingSubmitButton pendingLabel="กำลังล้างคำค้นหา…" variant="ghost">ล้างคำค้นหาที่ใช้</PendingSubmitButton>
      </Form>
    </>
  );
}
