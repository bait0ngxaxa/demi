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

/** The account a link belongs to; a row without a value is left out. */
export function ActivationDetails({ rows, children }: { rows: readonly (readonly [label: string, value: string | null | undefined])[]; children?: ReactNode }): React.JSX.Element {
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

export function ActivationSuccess({
  lineAccountUrl,
  statusRef,
}: {
  lineAccountUrl: string | null;
  statusRef: Ref<HTMLDivElement>;
}): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PublicFormStatus idPrefix="activation-success" role="status" statusRef={statusRef} title="เปิดใช้งานบัญชีสำเร็จ!" tone="success">
        <p>
          {lineAccountUrl
            ? "เชื่อมบัญชี LINE เพื่อใช้งานเมนู DEMI จากแชตได้สะดวก โดยไม่ต้องค้นหาเว็บไซต์ทุกครั้ง"
            : "ขณะนี้ยังเปิดหน้าเชื่อม LINE ไม่ได้ คุณเข้าสู่ระบบผ่านเว็บก่อนได้ แล้วเชื่อม LINE ภายหลังจากเมนูบัญชีในแชต DEMI"}
        </p>
      </PublicFormStatus>
      <div className="space-y-3">
        {lineAccountUrl ? (
          <a className={buttonClassName({ className: "w-full" })} href={lineAccountUrl} rel="noreferrer" referrerPolicy="no-referrer">
            เชื่อม LINE เพื่อเริ่มใช้งาน
          </a>
        ) : null}
        <Link className={buttonClassName({ variant: lineAccountUrl ? "secondary" : "primary", className: "w-full" })} href="/login">
          เข้าสู่ระบบผ่านเว็บก่อน
        </Link>
      </div>
    </div>
  );
}
