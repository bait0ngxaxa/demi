"use client";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { MobileTopBar } from "@/components/ui/mobile-top-bar";
export default function ErrorPage({ retry }: { retry: () => void }): React.JSX.Element {
  return (
    <>
      <MobileTopBar breadcrumbHref={null} title="ยังไม่สามารถแสดงหน้านี้ได้" />
      <Alert variant="danger">ยังโหลดบันทึกไม่ได้ <Button variant="secondary" onClick={retry}>ลองโหลดใหม่</Button></Alert>
    </>
  );
}
