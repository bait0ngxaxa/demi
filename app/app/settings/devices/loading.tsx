import { LoadingRegion, PageHeaderSkeleton } from "@/components/ui/loading-skeletons";
import { Skeleton } from "@/components/ui/skeleton";

export default function AccountDevicesLoading(): React.JSX.Element {
  return (
    <LoadingRegion className="min-w-0 max-w-3xl space-y-6" label="กำลังโหลดรายการอุปกรณ์...">
      <PageHeaderSkeleton />
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-32 w-full rounded-panel" />
      </div>
      <div aria-hidden="true" className="space-y-3">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-64 w-full rounded-panel" />
      </div>
    </LoadingRegion>
  );
}
