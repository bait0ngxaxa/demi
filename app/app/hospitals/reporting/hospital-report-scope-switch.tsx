import { TabLinks } from "@/components/ui/tab-links";

/** The report's two scopes as links, under the header of every report view of a Hospital that has children. */
export function HospitalReportScopeSwitch({ childCount, current, ownHref, routeBase }: {
  childCount: number;
  current: "own" | "network";
  ownHref: string;
  routeBase: string;
}): React.JSX.Element {
  return (
    <TabLinks
      fillBelowLg
      items={[
        { key: "own", label: "โรงพยาบาลของฉัน", href: ownHref, current: current === "own" },
        { key: "network", label: `ลูกข่าย (${childCount})`, href: `${routeBase}?scope=network`, current: current === "network" },
      ]}
      label="ขอบเขตรายงาน"
      variant="segmented"
    />
  );
}
