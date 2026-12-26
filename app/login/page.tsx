import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { resolveCurrentActorAccess } from "@/modules/auth/services/actor-context-service";
import { Alert } from "@/components/ui/alert";
import {
  isLineQuickActionLoginReturnTo,
  loginReturnToSchema,
} from "@/modules/auth/schemas/login-schema";

import { getLineWorkspaceLiffId } from "@/lib/env/server";

import { WorkspaceLiffHistory } from "../workspace-liff-history";
import { ClearHospitalContentRecoveryOnLogin } from "./clear-hospital-content-recovery";
import { PublicFormShell, PublicFormTitle, publicFormLinkClassName } from "@/components/public-form/public-form-shell";
import { ListRow, ListSection } from "@/components/ui/list-row";

import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "เข้าสู่ระบบ",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}): Promise<React.JSX.Element> {
  await connection();
  const query = await searchParams;
  const parsedReturnTo = loginReturnToSchema.safeParse(query.returnTo);
  const safeReturnTo = parsedReturnTo.success ? parsedReturnTo.data : null;
  const loginHint = query.reset === "1" || query.activated === "1"
    ? "หากเพิ่งตั้งรหัสผ่าน ให้ลองเข้าสู่ระบบด้วยรหัสผ่านนั้น หากยังเข้าสู่ระบบไม่ได้ กรุณาติดต่อโรงพยาบาลที่ดูแล"
    : null;
  const access = await resolveCurrentActorAccess();

  if (access.status === "AUTHORIZED") {
    redirect(
      safeReturnTo === "/line/account" || isLineQuickActionLoginReturnTo(safeReturnTo)
        ? safeReturnTo
        : "/app",
    );
  }

  return (
    <PublicFormShell artwork="workspace-entry" mobileHeader="brand" subtitle="สำหรับโรงพยาบาล อสม. และผู้ป่วย" title="ระบบบริการสุขภาพ">
      <ClearHospitalContentRecoveryOnLogin />
      <WorkspaceLiffHistory liffId={getLineWorkspaceLiffId()} />
      <PublicFormTitle>เข้าสู่ระบบ</PublicFormTitle>

      {safeReturnTo === "/line/account" ? (
        <Alert className="mt-5" variant="info">
          <p className="font-semibold">อีกหนึ่งขั้นตอนก่อนใช้งานผ่าน LINE</p>
          <p className="mt-1">เข้าสู่ระบบ DEMI แล้วระบบจะพาคุณกลับไปเชื่อมบัญชี LINE</p>
        </Alert>
      ) : null}

      {loginHint ? (
        <Alert className="mt-5" variant="info">
          <p className="font-semibold">คำแนะนำสำหรับเข้าสู่ระบบ</p>
          <p className="mt-1">{loginHint}</p>
        </Alert>
      ) : null}

      <LoginForm applicationAccessDenied={access.status === "APPLICATION_ACCESS_DENIED"} safeReturnTo={safeReturnTo} />

      <p className="mt-2 text-center text-sm">
        <Link className={publicFormLinkClassName} href="/recover">ลืมรหัสผ่าน</Link>
      </p>

      {/* LG-D1: no acceptance step at login; the shell keeps the legal documents one tap away. */}
      <ListSection className="mt-4 border-t border-border pt-5" title="ยังไม่มีบัญชี" titleId="login-entry-options-title">
        <ListRow href="/register" meta="สำหรับเจ้าหน้าที่โรงพยาบาล อสม. และผู้ป่วยที่โรงพยาบาลเพิ่มข้อมูลไว้แล้ว" title="ลงทะเบียนครั้งแรก" />
        <ListRow href="/hospital/onboarding" meta="สำหรับผู้แทนโรงพยาบาลแม่ข่ายที่ต้องการส่งคำขอใช้งานระบบ" title="ขอใช้งาน DEMI สำหรับโรงพยาบาล" />
      </ListSection>
    </PublicFormShell>
  );
}
