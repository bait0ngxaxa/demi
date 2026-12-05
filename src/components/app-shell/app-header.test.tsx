// @vitest-environment jsdom

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { PageHeader } from "@/components/ui/page-header";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import { AppShell } from "./app-shell";
import { projectApplicationNavigation } from "./application-navigation";

const navigation = vi.hoisted(() => ({ pathname: "/app", search: "" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("./logout-button", () => ({ LogoutButton: () => <button type="button">ออกจากระบบ</button> }));

const hospitalId = "11111111-1111-4111-8111-111111111111";
const base = { userId: "22222222-2222-4222-8222-222222222222", personId: "33333333-3333-4333-8333-333333333333", osmHospitalRelationships: [] };
const patient: ActorContext = { ...base, roles: [Role.PATIENT], hospitalMemberships: [] };
const admin: ActorContext = { ...base, roles: [Role.ADMIN], hospitalMemberships: [] };
const owner: ActorContext = {
  ...base,
  roles: [Role.PATIENT, Role.HOSPITAL],
  hospitalMemberships: [{ hospitalId, membershipType: MembershipType.OWNER, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
};

function render(subject: ActorContext, pathname: string, page: React.ReactNode = <PageHeader title="หน้า" />): HTMLElement {
  navigation.pathname = pathname;
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <AppShell displayName="ผู้ใช้" navigation={projectApplicationNavigation(subject, [])} roleLabels={[]}>{page}</AppShell>,
  );
  return root;
}

const appHeader = (root: ParentNode): HTMLElement | null => root.querySelector("header.app-shell-header");

describe("AppHeader brand artwork (Phase VI.7)", () => {
  it("shows the neutral DEMI artwork beside the wordmark and label in the Personal workspace", () => {
    const header = appHeader(render(patient, "/app/personal"));
    const image = header?.querySelector("img");
    expect(image?.getAttribute("src")).toBe("/assets/artwork/workspace-entry.svg");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.getAttribute("aria-hidden")).toBe("true");
    expect(image?.getAttribute("width")).toBe("32");
    expect(image?.classList).toContain("size-8");
    expect(header?.textContent).toBe("DEMIพื้นที่ส่วนตัว");
  });

  it("keeps the bar's contract: root only, sticky, 56px minimum, hidden from lg, no new controls", () => {
    const header = appHeader(render(patient, "/app/personal"));
    for (const name of ["sticky", "top-0", "z-30", "min-h-app-mobile-bar", "lg:hidden", "app-shell-horizontal-gutter"]) {
      expect(header?.classList).toContain(name);
    }
    expect(header?.querySelectorAll("a, button, [tabindex], input, select")).toHaveLength(0);
    expect(header?.querySelector("h1")).toBeNull();
  });

  it("keeps the original bar for Work and Platform governance contexts", () => {
    for (const [subject, pathname, label] of [[owner, "/app", "พื้นที่งาน"], [admin, "/app", "พื้นที่งาน"]] as const) {
      const header = appHeader(render(subject, pathname));
      expect(header?.querySelector("img")).toBeNull();
      expect(header?.firstElementChild?.className).toBe("min-w-0");
      expect(header?.textContent).toBe(`DEMI${label}`);
    }
  });

  it("is absent from stack and flow screens, whose top bar carries no artwork", () => {
    for (const pathname of ["/app/personal/medications", "/app/personal/password"]) {
      const root = render(patient, pathname, <PageHeader artwork="patient-medication-review" breadcrumbs={[{ label: "พื้นที่ส่วนตัว", href: "/app/personal" }, { label: "ยาของฉัน" }]} title="ยาของฉัน" />);
      expect(appHeader(root)).toBeNull();
      expect(root.querySelector("[data-mobile-top-bar]")).not.toBeNull();
      expect(root.querySelector("[data-mobile-top-bar] img")).toBeNull();
    }
  });
});
