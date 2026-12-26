"use client";

import Link from "next/link";

import { Button, buttonClassName } from "@/components/ui/button";
import { NoticePage } from "@/components/ui/notice-page";

type ErrorPageProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

export default function ErrorPage({ retry }: ErrorPageProps): React.JSX.Element {
  return (
    <NoticePage
      actions={(
        <>
          <Button onClick={retry}>ลองอีกครั้ง</Button>
          <Link className={buttonClassName({ variant: "secondary" })} href="/login">กลับไปหน้าเข้าสู่ระบบ</Link>
        </>
      )}
      description="ไม่สามารถตรวจสอบการเข้าใช้งานได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง"
      title="ระบบไม่พร้อมใช้งานชั่วคราว"
    />
  );
}
