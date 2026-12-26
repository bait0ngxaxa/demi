import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { PublicFormShell, PublicFormStatus } from "@/components/public-form/public-form-shell";
import { buttonClassName } from "@/components/ui/button";
import { getLineLiffId } from "@/lib/env/server";
import { isLinePasswordRecoveryCompletionConfigured } from "@/modules/line/services/line-password-recovery-configuration";
import { LinePasswordRecoveryClient } from "./line-password-recovery-client";

export const metadata: Metadata = {
  title: "ตั้งรหัสผ่านใหม่",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function LinePasswordRecoveryPage(): Promise<React.JSX.Element> {
  await connection();
  if (!isLinePasswordRecoveryCompletionConfigured()) {
    return (
      <PublicFormShell artwork="account-linking" title="กู้คืนรหัสผ่าน">
        <div className="space-y-6">
          <PublicFormStatus idPrefix="line-recovery-unavailable" title="กู้คืนรหัสผ่านผ่าน LINE ยังไม่พร้อมให้บริการ" tone="warning">
            <p>กรุณาติดต่อโรงพยาบาลที่ดูแลเพื่อขอรีเซ็ตรหัสผ่าน</p>
          </PublicFormStatus>
          <div className="space-y-3">
            <Link className={buttonClassName({ className: "w-full" })} href="/recover#recover-hospital">ดูวิธีติดต่อโรงพยาบาล</Link>
            <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
          </div>
        </div>
      </PublicFormShell>
    );
  }
  return <LinePasswordRecoveryClient liffId={getLineLiffId()} />;
}
