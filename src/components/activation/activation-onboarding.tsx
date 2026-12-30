import Link from "next/link";
import type { ReactNode, Ref } from "react";

import { PublicFormShell, PublicFormStatus, PublicFormTitle, type PublicFormStep } from "@/components/public-form/public-form-shell";
import { buttonClassName } from "@/components/ui/button";
import type { ArtworkKey } from "@/lib/artwork/registry";

const ACTIVATION_STEPS: readonly PublicFormStep[] = [
  { label: "ตั้งรหัสผ่าน" },
  { label: "เชื่อมบัญชี LINE (ไม่บังคับ)" },
];

/** Leave out `currentStep` until the link is known to be usable, and for a link or result that is not. */
export function ActivationShell({
  artwork,
  title = "เปิดใช้งานบัญชี",
  currentStep,
  children,
}: {
  artwork: ArtworkKey;
  title?: string;
  currentStep?: 1 | 2;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <PublicFormShell artwork={artwork} currentStep={currentStep} steps={currentStep ? ACTIVATION_STEPS : undefined} title={title}>
      {children}
    </PublicFormShell>
  );
}

export function ActivationChecking({ children }: { children: string }): React.JSX.Element {
  return <div role="status"><PublicFormTitle>{children}</PublicFormTitle></div>;
}

/** What a link is for, on activation and invitation pages; a row without a value is left out. */
export function ActivationDetails({ rows, children }: { rows: readonly (readonly [label: string, value: ReactNode])[]; children?: ReactNode }): React.JSX.Element {
  return (
    <div className="rounded-panel border border-border bg-surface-muted px-4 py-4 text-sm leading-6 text-text">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {rows.map(([label, value]) => value ? (
          <div className="contents" key={label}>
            <dt className="text-text-muted">{label}</dt>
            <dd className="break-words font-semibold">{value}</dd>
          </div>
        ) : null)}
      </dl>
      {children}
    </div>
  );
}

/** Shown with the LINE button: linking asks for one more sign-in, which people otherwise take for a fault. */
export const NEW_ACCOUNT_LINE_NEXT_STEP =
  "กด “เชื่อมบัญชี LINE” แล้วเข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่เพิ่งตั้งอีกหนึ่งครั้ง หรือเข้าสู่ระบบผ่านเว็บไซต์";

/** What a person does after setting the first password, on activation and on /register. */
export function NewAccountActions({ lineAccountUrl }: { lineAccountUrl: string | null }): React.JSX.Element {
  return (
    <div className="space-y-3">
      {lineAccountUrl ? (
        <a className={buttonClassName({ className: "w-full" })} href={lineAccountUrl} rel="noreferrer" referrerPolicy="no-referrer">
          เชื่อมบัญชี LINE
        </a>
      ) : null}
      <Link className={buttonClassName({ variant: lineAccountUrl ? "secondary" : "primary", className: "w-full" })} href="/login">
        เข้าสู่ระบบ
      </Link>
    </div>
  );
}

export function ActivationSuccess({
  lineAccountUrl,
  statusRef,
}: {
  lineAccountUrl: string | null;
  statusRef: Ref<HTMLDivElement>;
}): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PublicFormStatus idPrefix="activation-success" role="status" statusRef={statusRef} title="เปิดใช้งานบัญชีแล้ว" tone="success">
        <p>
          {lineAccountUrl
            ? NEW_ACCOUNT_LINE_NEXT_STEP
            : "ขณะนี้ยังเชื่อมบัญชี LINE ไม่ได้ สามารถเชื่อมภายหลังจากเมนูบัญชีในแชต DEMI"}
        </p>
      </PublicFormStatus>
      <NewAccountActions lineAccountUrl={lineAccountUrl} />
    </div>
  );
}
