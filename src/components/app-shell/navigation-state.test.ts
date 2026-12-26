import { describe, expect, it } from "vitest";

import {
  getWorkspaceContextForPathname,
  isNavigationItemActive,
  resolveSelectedWorkspaceContext,
  resolveActiveNavigationHrefs,
  resolveWorkspaceContextForPathname,
} from "./navigation-state";
import { getMoreNavigationIcon } from "./mobile-navigation-glyph";

describe("workspace context presentation", () => {
  it("matches nested routes on segment boundaries and keeps Work Home exact", () => {
    const item = { href: "/app/admin/hospitals", label: "โรงพยาบาล", match: "prefix" as const };
    expect(isNavigationItemActive("/app/admin/hospitals/H", item)).toBe(true);
    expect(isNavigationItemActive("/app/admin/hospitals-other", item)).toBe(false);
    // A Hospital's system report page keeps "รายงานระบบ" current.
    const reporting = { href: "/app/admin/reporting", label: "รายงานระบบ", match: "prefix" as const };
    expect(isNavigationItemActive("/app/admin/reporting/hospitals/11111111-1111-4111-8111-111111111111", reporting)).toBe(true);
    expect(isNavigationItemActive("/app/personal", { href: "/app", label: "งาน", match: "exact" })).toBe(false);
    expect(getWorkspaceContextForPathname("/app/personal-other")).toBeNull();
  });
  it("derives workspace context only from workspace-specific route segments", () => {
    expect(getWorkspaceContextForPathname("/app/personal/profile")).toBe("personal");
    expect(getWorkspaceContextForPathname("/app/personal-other")).toBeNull();
    expect(getWorkspaceContextForPathname("/app")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/patients/assigned")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/admin/reporting")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/admin/reporting/hospitals/H")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/hospitals/reporting")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/workforce")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/family")).toBeNull();
    expect(getWorkspaceContextForPathname("/app/settings/contact")).toBeNull();
    expect(getWorkspaceContextForPathname("/app/support")).toBeNull();
    expect(getWorkspaceContextForPathname("/app/more?workspace=personal")).toBe("personal");
    expect(getWorkspaceContextForPathname("/app/more", "workspace=work")).toBe("work");
    expect(getWorkspaceContextForPathname("/app/more?workspace=admin")).toBeNull();
    expect(getWorkspaceContextForPathname("/app/more?workspace=personal&workspace=work")).toBeNull();
  });

  it("falls back to an available context when the selected route is stale", () => {
    expect(resolveSelectedWorkspaceContext(["work"], "personal")).toBe("work");
    expect(resolveSelectedWorkspaceContext(["personal"], "work")).toBe("personal");
    expect(resolveSelectedWorkspaceContext([], "personal")).toBeNull();
  });

  it("defaults multi-context users to Work when no context is selected", () => {
    expect(resolveSelectedWorkspaceContext(["personal", "work"], null)).toBe("work");
  });

  it("preserves the selected workspace on shared routes and resolves direct links deterministically", () => {
    const bothContexts = ["personal", "work"] as const;

    expect(
      resolveWorkspaceContextForPathname("/app/family", bothContexts, "personal"),
    ).toBe("personal");
    expect(
      resolveWorkspaceContextForPathname("/app/settings", bothContexts, "work"),
    ).toBe("work");
    expect(
      resolveWorkspaceContextForPathname("/app/family", bothContexts, null),
    ).toBe("work");
    expect(
      resolveWorkspaceContextForPathname("/app/family", ["personal"], null),
    ).toBe("personal");
    expect(
      resolveWorkspaceContextForPathname("/app/patients/assigned", bothContexts, "personal"),
    ).toBe("work");
    expect(
      resolveWorkspaceContextForPathname("/app/more?workspace=personal", bothContexts, "work"),
    ).toBe("personal");
    expect(
      resolveWorkspaceContextForPathname("/app/more?workspace=personal", ["work"], "work"),
    ).toBe("work");
  });
});

describe("current navigation item", () => {
  const item = (href: string, match: "exact" | "prefix" = "prefix", kind?: "action") => ({ href, label: href, match, ...(kind ? { kind } : {}) });

  it("prefers the longest path, then the more specific query on that path", () => {
    const items = [item("/app/a"), item("/app/a/b"), item("/app/a/b?tab=history")];
    expect([...resolveActiveNavigationHrefs("/app/a/b/c", "", items)]).toEqual(["/app/a/b"]);
    expect([...resolveActiveNavigationHrefs("/app/a/b", "tab=history", items)]).toEqual(["/app/a/b?tab=history"]);
    expect([...resolveActiveNavigationHrefs("/app/a/c", "tab=history", items)]).toEqual(["/app/a"]);
  });

  it("never marks an action as current, even when nothing else matches", () => {
    expect([...resolveActiveNavigationHrefs("/app/a/new", "", [item("/app/a"), item("/app/a/new", "exact", "action")])]).toEqual(["/app/a"]);
    expect([...resolveActiveNavigationHrefs("/app/a/new", "", [item("/app/a/new", "exact", "action")])]).toEqual([]);
  });

  it("shows the people icon on the user directory", () => {
    expect(getMoreNavigationIcon("/app/users")).toBe("workforce");
  });
});
