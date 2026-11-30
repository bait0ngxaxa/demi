import { describe, expect, it } from "vitest";

import { matchesRoutePattern, resolveMobileScreenKind } from "./mobile-screen-kind";
import type { MobileNavigationTab } from "./mobile-tab-projection";

function tab(id: string, href: string): MobileNavigationTab {
  return { id, href, label: id, accessibleLabel: id, icon: "default", match: "prefix", activeRoute: "navigation-item" };
}

const workTabs = [tab("home", "/app"), tab("patients", "/app/patients/assigned?task=all"), tab("service", "/app/services"), tab("more", "/app/more")];

describe("resolveMobileScreenKind", () => {
  it.each([
    ["/app", "root"],
    ["/app/personal", "root"],
    ["/app/more", "root"],
    ["/app/more?workspace=work", "root"],
    ["/app/services/", "root"],
    // A tab href's query is ignored.
    ["/app/patients/assigned", "root"],
    ["/app/patients/rel-1", "stack"],
    ["/app/patients/rel-1/appointments/new", "flow"],
    ["/app/patients/rel-1/appointments/apt-1/edit", "flow"],
    ["/app/personal/password", "flow"],
    ["/app/personal/profile/rel-1", "flow"],
    ["/app/patients/rel-1/baseline", "flow"],
    // Segment matching, not substring matching.
    ["/app/personal/password-help", "stack"],
    ["/app/personal/profile", "stack"],
    ["/app/patients/rel-1/baseline/history", "stack"],
    ["/app/newsroom", "stack"],
  ] as const)("%s is %s", (pathname, kind) => {
    expect(resolveMobileScreenKind(pathname, workTabs)).toBe(kind);
  });

  it("matches one dynamic segment per [param]", () => {
    expect(matchesRoutePattern("/app/patients/x/baseline", "/app/patients/[relationshipId]/baseline")).toBe(true);
    expect(matchesRoutePattern("/app/patients/x/y/baseline", "/app/patients/[relationshipId]/baseline")).toBe(false);
  });
});
