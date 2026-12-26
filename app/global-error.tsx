"use client";

import { Button } from "@/components/ui/button";
import { NoticePage } from "@/components/ui/notice-page";

import "./globals.css";

type GlobalErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

/** Replaces the root layout after it failed, so it brings its own document and loads no web font or provider. */
export default function GlobalError({ retry }: GlobalErrorProps): React.JSX.Element {
  return (
    <html className="h-full antialiased" lang="th">
      <body className="min-h-full">
        <title>ระบบไม่พร้อมใช้งานชั่วคราว | DEMI</title>
        <NoticePage
          actions={<Button onClick={retry}>ลองอีกครั้ง</Button>}
          description="กรุณาลองใหม่อีกครั้ง"
          title="ระบบไม่พร้อมใช้งานชั่วคราว"
        />
      </body>
    </html>
  );
}
