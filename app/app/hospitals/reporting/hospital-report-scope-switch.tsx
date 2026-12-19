import Link from "next/link";

import { classNames } from "@/components/ui/class-names";
import { localNavigationClassName, localNavigationItemClassName } from "@/components/ui/local-navigation";

function scopeLinkClassName(selected: boolean): string {
  return classNames("inline-flex items-center justify-center text-center no-underline", localNavigationItemClassName({ fillBelowLg: true, selected }));
}

/** The report's two scopes as links, under the header of every report view of a Hospital that has children. */
export function HospitalReportScopeSwitch({ childCount, current, ownHref, routeBase }: {
  childCount: number;
  current: "own" | "network";
  ownHref: string;
  routeBase: string;
}): React.JSX.Element {
  return (
    <nav aria-label="ขอบเขตรายงาน" className={localNavigationClassName({ fillBelowLg: true })}>
      <Link aria-current={current === "own" ? "page" : undefined} className={scopeLinkClassName(current === "own")} href={ownHref}>โรงพยาบาลของฉัน</Link>
      <Link aria-current={current === "network" ? "page" : undefined} className={scopeLinkClassName(current === "network")} href={`${routeBase}?scope=network`}>ลูกข่าย ({childCount})</Link>
    </nav>
  );
}
