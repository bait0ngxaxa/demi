import { Panel, PANEL_COMPACT_BELOW_LG_CLASS_NAME } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";

export function PatientLookupSkeletonControls({ kind }: { kind: "hospital" | "assigned" | "picker" }): React.JSX.Element {
  return (
    <>
      {kind !== "assigned" ? <Skeleton className="h-6 w-full max-w-72" /> : null}
      <Panel aria-hidden="true" className={`space-y-2 ${kind === "assigned" ? PANEL_COMPACT_BELOW_LG_CLASS_NAME : ""}`}>
        <Skeleton className="h-14 w-full max-w-56" />
        <Skeleton className="h-5 w-24" />
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 @lg/workspace:gap-3">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-20" />
        </div>
        <Skeleton className="h-5 w-36" />
        {kind !== "picker" ? (
          <div className="mt-3 border-t border-border pt-3"><Skeleton className="h-12 w-24" /></div>
        ) : null}
      </Panel>
      {kind === "hospital" ? (
        <div aria-hidden="true">
          <Skeleton className="h-6 w-52" />
          <div className="mt-3 grid grid-cols-2 gap-3 @xl/workspace:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => <Skeleton className="h-12 w-16" key={index} />)}
          </div>
        </div>
      ) : null}
    </>
  );
}
