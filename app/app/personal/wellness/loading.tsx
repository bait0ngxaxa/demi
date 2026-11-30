import { MobileTopBarSkeleton } from "@/components/ui/mobile-top-bar-skeleton";

export default function Loading(): React.JSX.Element {
  return (
    <>
      <MobileTopBarSkeleton />
      <p role="status" className="text-text-muted">กำลังโหลดบันทึกสุขภาพ...</p>
    </>
  );
}
