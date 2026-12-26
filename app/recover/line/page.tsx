import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";

import { PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLinkClassName } from "@/components/public-form/public-form-shell";
import { buttonClassName } from "@/components/ui/button";
import { isLinePasswordRecoveryRequestConfigured } from "@/modules/line/services/line-password-recovery-configuration";
import { LinePasswordRecoveryRequestForm } from "./line-password-recovery-request-form";

export const metadata: Metadata = { title: "กู้คืนรหัสผ่านผ่าน LINE", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function LineRecoveryEntryPage(): Promise<React.JSX.Element> {
  await connection();
  if (!isLinePasswordRecoveryRequestConfigured()) {
    return (
      <PublicFormShell artwork="account-linking" title="กู้คืนรหัสผ่าน">
        <PublicFormStatus idPrefix="line-recovery-unavailable" title="กู้คืนรหัสผ่านผ่าน LINE ยังไม่พร้อมให้บริการ" tone="warning">
          <p>ขณะนี้ไม่สามารถขอลิงก์กู้คืนผ่าน LINE ได้ กรุณาติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและขอรีเซ็ตรหัสผ่าน</p>
        </PublicFormStatus>
        <div className="mt-6 space-y-2 text-center text-sm">
          <Link className={buttonClassName({ className: "w-full" })} href="/recover#recover-hospital">ดูวิธีติดต่อโรงพยาบาล</Link>
          <Link className={publicFormLinkClassName} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
        </div>
      </PublicFormShell>
    );
  }
  return (
    <PublicFormShell artwork="account-linking" title="กู้คืนรหัสผ่าน">
      <PublicFormTitle>รับลิงก์ทาง LINE</PublicFormTitle>
      <p className="mt-2 text-sm leading-6 text-text-muted">หากบัญชีผูก LINE ไว้ ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ไปยัง LINE ที่เชื่อมกับบัญชีนั้น ลิงก์ใช้ได้ 15 นาที</p>
      <LinePasswordRecoveryRequestForm />
      <p className="mt-6 text-sm leading-6 text-text-muted">ถ้าไม่ได้รับลิงก์ ให้ตรวจว่ายังเป็นเพื่อนกับ LINE OA ของ DEMI หรือติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตน</p>
      <p className="mt-2 text-center text-sm"><Link className={publicFormLinkClassName} href="/recover">กลับไปเลือกวิธีกู้คืน</Link></p>
    </PublicFormShell>
  );
}
