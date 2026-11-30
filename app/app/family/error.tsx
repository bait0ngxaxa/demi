"use client";

import { useEffect } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MobileTopBar } from "@/components/ui/mobile-top-bar";

export default function FamilyManagementError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}): React.JSX.Element {
  useEffect(() => {
    void error;
  }, [error]);

  return (
    <>
      <MobileTopBar breadcrumbHref={null} title="ยังไม่สามารถแสดงหน้านี้ได้" />
      <div className="max-w-3xl">
        <Alert variant="danger">
          <p className="font-semibold">ไม่สามารถโหลดรายชื่อผู้ดูแลและผู้ป่วยที่เชื่อมไว้ได้</p>
          <p className="mt-1">กรุณาลองอีกครั้ง หากยังพบปัญหาให้กลับมาใหม่ภายหลัง</p>
          <Button className="mt-4" onClick={retry} size="compact" type="button" variant="secondary">
            ลองอีกครั้ง
          </Button>
        </Alert>
      </div>
    </>
  );
}
