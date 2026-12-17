"use client";

import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { MobileTopBar } from "@/components/ui/mobile-top-bar";

const HUB_HREF = "/app/personal/care";

export default function PatientRoundStepError({ retry }: {
  error: Error & { digest?: string };
  retry: () => void;
}): React.JSX.Element {
  return (
    <>
      <MobileTopBar breadcrumbHref={HUB_HREF} title="ยังไม่สามารถแสดงหน้านี้ได้" />
      <div className="max-w-5xl">
        <h1 className="text-2xl font-semibold tracking-[-0.03em] text-text">ยังเปิดแบบบันทึกไม่ได้</h1>
        <Alert className="mt-4" variant="danger">ลองโหลดอีกครั้ง หรือกลับไปหน้าบริการเพื่อดูว่ารายการนี้บันทึกแล้วหรือยัง</Alert>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button onClick={retry}>ลองอีกครั้ง</Button>
          <Link className={buttonClassName({ variant: "secondary" })} href={HUB_HREF}>กลับไปหน้าบริการ</Link>
        </div>
      </div>
    </>
  );
}
