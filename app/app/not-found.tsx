import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";

/** For a page without its own not-found file. Like app/not-found.tsx, it does not tell a missing record from a forbidden one. */
export default function ApplicationNotFound(): React.JSX.Element {
  return (
    <div className="max-w-4xl">
      <PageHeader breadcrumbs={[{ href: "/app", label: "หน้าหลัก" }, { label: "ไม่พบหน้านี้" }]} title="ไม่พบหน้านี้" />
      <div className="pt-8">
        <Alert variant="neutral">ลิงก์อาจไม่ถูกต้อง หรือบัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้</Alert>
        <Link className={buttonClassName({ className: "mt-6" })} href="/app">ไปหน้าแรก</Link>
      </div>
    </div>
  );
}
