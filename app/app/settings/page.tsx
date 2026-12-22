import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PageHeader } from "@/components/ui/page-header";
import { getSettingsPageContext } from "@/modules/account-settings/transport/settings-page-context";
import { ContactSettingsForm } from "./contact-settings-form";

export const metadata: Metadata = { title: "ตั้งค่าบัญชีส่วนตัว" };

export default async function SettingsPage(): Promise<React.JSX.Element> {
  await connection();
  const context = await getSettingsPageContext();
  return (
    <div className="min-w-0 max-w-4xl space-y-6">
      <PageHeader title="ตั้งค่าบัญชีส่วนตัว" description="ข้อมูลติดต่อ การแจ้งเตือน และความปลอดภัยของบัญชีของคุณ" />
      <ContactSettingsForm initial={context.contact} patient={context.patient} />
      <section aria-labelledby="settings-legal-heading" className="border-t border-border pt-6">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="settings-legal-heading">เงื่อนไขและการใช้งาน</h2>
        <p className="mt-1 text-sm leading-6 text-text-muted">ข้อกำหนดการใช้บริการ นโยบายการคุ้มครองข้อมูลส่วนบุคคล และความยินยอมของคุณ</p>
        <Link
          className="mt-2 inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
          href="/app/settings/legal"
        >
          ดูเงื่อนไขและการใช้งาน
        </Link>
      </section>
      <section aria-labelledby="settings-security-heading" className="border-t border-border pt-6">
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="settings-security-heading">ความปลอดภัยของบัญชี</h2>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
          {context.canChangePassword ? (
            <Link
              className="inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
              href="/app/personal/password"
            >
              เปลี่ยนรหัสผ่าน
            </Link>
          ) : null}
          {/* Every signed-in account has sessions, so this link does not follow the password rule. */}
          <Link
            className="inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
            href="/app/settings/devices"
          >
            อุปกรณ์ที่เข้าสู่ระบบ
          </Link>
          {context.canChangePassword ? (
            <Link
              className="inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
              href="/app/line/account"
            >
              บัญชี LINE
            </Link>
          ) : null}
        </div>
      </section>
    </div>
  );
}
