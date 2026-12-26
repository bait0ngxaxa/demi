// @vitest-environment jsdom

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ pathname: "/app" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: { prefetch?: boolean }) => {
    void prefetch;
    return <a {...props} />;
  },
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("./logout-button", () => ({ LogoutButton: () => <button type="submit">ออกจากระบบ</button> }));

import type { ActorContext } from "@/modules/auth/types/actor-context";

import { AppSidebar } from "./app-sidebar";
import { projectApplicationNavigation } from "./application-navigation";
import { getAvailableApplicationWorkspaces } from "./application-workspace-context";
import { NavigationWorkspaceProvider } from "./navigation-workspace-provider";
import { SidebarActionLink } from "./sidebar-action-link";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const active = { hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE };

function render(roles: Role[], pathname: string, membershipType: MembershipType = MembershipType.OWNER): HTMLElement {
  location.pathname = pathname;
  const actor: ActorContext = {
    userId: "22222222-2222-4222-8222-222222222222",
    personId: "33333333-3333-4333-8333-333333333333",
    roles,
    hospitalMemberships: roles.includes(Role.HOSPITAL) ? [{ ...active, membershipType, profession: Profession.NURSE }] : [],
    osmHospitalRelationships: roles.includes(Role.OSM) ? [active] : [],
  };
  const availableWorkspaces = getAvailableApplicationWorkspaces(actor);
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <NavigationWorkspaceProvider availableWorkspaces={availableWorkspaces}>
      <AppSidebar availableWorkspaces={availableWorkspaces} displayName="สมชาย ใจดี" navigation={projectApplicationNavigation(actor, [])} roleLabels={[]} />
    </NavigationWorkspaceProvider>,
  );
  return root;
}

const appointmentLinks = (root: HTMLElement): Element[] => [...root.querySelectorAll('a[href="/app/appointments/new"]')];

describe("sidebar action button", () => {
  it.each([MembershipType.OWNER, MembershipType.MEMBER])("offers นัดหมายใหม่ once to a Hospital %s, above the scrolling list", (membershipType) => {
    const root = render([Role.HOSPITAL], "/app", membershipType);
    const [button, ...rows] = appointmentLinks(root);

    expect(button?.textContent).toBe("นัดหมายใหม่");
    expect(button?.getAttribute("aria-current")).toBeNull();
    expect(button?.closest("nav")).toBeNull();
    expect(rows).toEqual([]);
  });

  it.each([
    ["อสม.", [Role.OSM], "/app"],
    ["ADMIN", [Role.ADMIN], "/app"],
    ["a Patient", [Role.PATIENT], "/app/personal"],
    ["a Hospital account in its Personal workspace", [Role.PATIENT, Role.HOSPITAL], "/app/personal"],
  ] as const)("is absent for %s", (_name, roles, pathname) => {
    expect(appointmentLinks(render([...roles], pathname))).toEqual([]);
  });

  it("is the current page on its own route while รายการนัดหมาย is the current menu", () => {
    const root = render([Role.HOSPITAL], "/app/appointments/new");

    expect(appointmentLinks(root)[0]?.getAttribute("aria-current")).toBe("page");
    expect([...root.querySelectorAll('nav a[aria-current="page"]')].map((link) => link.textContent)).toEqual(["รายการนัดหมาย"]);
  });

  it("is a named icon with a tooltip on the rail", () => {
    location.pathname = "/app";
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<SidebarActionLink collapsed item={{ href: "/app/appointments/new", label: "นัดหมายใหม่", match: "exact", kind: "action" }} />);
    const link = root.querySelector("a");

    expect(link?.textContent).toBe("");
    expect(link?.getAttribute("aria-label")).toBe("นัดหมายใหม่");
    expect(link?.dataset.navigationTooltip).toBe("นัดหมายใหม่");
    expect(link?.querySelector("svg")).not.toBeNull();
  });
});
