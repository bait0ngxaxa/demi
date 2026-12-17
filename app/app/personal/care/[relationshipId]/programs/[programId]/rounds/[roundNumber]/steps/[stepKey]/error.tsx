"use client";

import Link from "next/link";
import { useParams } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { MobileTopBar } from "@/components/ui/mobile-top-bar";
import { serviceProgressHref } from "@/modules/patient-self/presentation/service-progress-card";

export default function PatientRoundStepError({ retry }: {
  error: Error & { digest?: string };
  retry: () => void;
}): React.JSX.Element {
  const { relationshipId } = useParams<{ relationshipId?: string }>();
  // The Hospital the patient was recording for, not the hub's default selection.
  const hubHref = relationshipId ? serviceProgressHref(relationshipId, "rounds") : "/app/personal/care";

  return (
    <>
      <MobileTopBar breadcrumbHref={hubHref} title="ยังไม่สามารถแสดงหน้านี้ได้" />
      <div className="max-w-5xl">
        <h1 className="text-2xl font-semibold tracking-[-0.03em] text-text">ยังเปิดแบบบันทึกไม่ได้</h1>
        <Alert className="mt-4" variant="danger">ลองโหลดอีกครั้ง หรือกลับไปหน้าบริการเพื่อดูว่ารายการนี้บันทึกแล้วหรือยัง</Alert>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button onClick={retry}>ลองอีกครั้ง</Button>
          <Link className={buttonClassName({ variant: "secondary" })} href={hubHref}>กลับไปหน้าบริการ</Link>
        </div>
      </div>
    </>
  );
}
