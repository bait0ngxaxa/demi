import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { PageHeader } from "@/components/ui/page-header";
import { listMyAccountSessions, type AccountSessionPage } from "@/modules/auth/services/account-session-management-service";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";

import { AccountDeviceManager } from "./account-device-manager";

export const metadata: Metadata = { title: "อุปกรณ์ที่เข้าสู่ระบบ" };

/**
 * The signed-in account's own first page of sessions. Null means the list is temporarily unavailable: the manager
 * stays mounted either way, so the outcome of an operation survives a revalidation whose list query failed.
 */
async function loadInitialPage(): Promise<AccountSessionPage | null> {
  try {
    return await listMyAccountSessions(await getRequestApplicationActor());
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) redirect("/login");
    if (error instanceof ForbiddenError) redirect("/app");
    if (error instanceof InfrastructureError) return null;
    throw error;
  }
}

export default async function AccountDevicesPage(): Promise<React.JSX.Element> {
  await connection();
  const initialPage = await loadInitialPage();

  return (
    <div className="min-w-0 max-w-3xl space-y-6">
      <PageHeader
        breadcrumbs={[
          { label: "พื้นที่ส่วนตัว", href: "/app/personal" },
          { label: "ตั้งค่า", href: "/app/settings" },
          { label: "อุปกรณ์ที่เข้าสู่ระบบ" },
        ]}
        description="ตรวจสอบอุปกรณ์ที่ใช้บัญชี DEMI ของคุณ และออกจากระบบอุปกรณ์ที่ไม่รู้จักหรือไม่ได้ใช้งานแล้ว"
        icon="settings"
        title="อุปกรณ์ที่เข้าสู่ระบบ"
      />
      <AccountDeviceManager initialPage={initialPage} />
      <Link
        className="inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
        href="/app/settings"
      >
        กลับไปตั้งค่า
      </Link>
    </div>
  );
}
