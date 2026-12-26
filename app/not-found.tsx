import type { Metadata } from "next";
import Link from "next/link";

import { buttonClassName } from "@/components/ui/button";
import { NoticePage } from "@/components/ui/notice-page";

export const metadata: Metadata = {
  title: "ไม่พบหน้านี้",
};

/** Never says which of the two it is: a missing record and a forbidden one look the same. */
export default function NotFound(): React.JSX.Element {
  return (
    <NoticePage
      actions={<Link className={buttonClassName()} href="/app">ไปหน้าแรก</Link>}
      description="ลิงก์อาจไม่ถูกต้อง หรือบัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้"
      title="ไม่พบหน้านี้"
    />
  );
}
