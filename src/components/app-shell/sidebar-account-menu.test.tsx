// @vitest-environment jsdom

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ pathname: "/app" }));
const logoutAction = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, onClick, ...props }: { prefetch?: boolean; onClick?: () => void; children?: ReactNode }) => {
    void prefetch;
    return <a {...props} onClick={(event) => { event.preventDefault(); onClick?.(); }} />;
  },
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("@/modules/auth/transport/server-actions", () => ({ logoutAction }));

import type { ActorContext } from "@/modules/auth/types/actor-context";

import { AppSidebar } from "./app-sidebar";
import { projectApplicationNavigation } from "./application-navigation";
import { getAvailableApplicationWorkspaces } from "./application-workspace-context";
import { NavigationWorkspaceProvider } from "./navigation-workspace-provider";
import { getDisplayNameInitial } from "./sidebar-account-menu";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const active = { hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE };

let container: HTMLDivElement;
let root: Root;
let roles: Role[];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  logoutAction.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Renders, or re-renders after a navigation, the shell sidebar of an account with these roles. */
function visit(pathname: string, nextRoles: Role[] = roles): void {
  location.pathname = pathname;
  roles = nextRoles;
  const actor: ActorContext = {
    userId: "22222222-2222-4222-8222-222222222222",
    personId: "33333333-3333-4333-8333-333333333333",
    roles,
    hospitalMemberships: roles.includes(Role.HOSPITAL) ? [{ ...active, membershipType: MembershipType.OWNER, profession: Profession.NURSE }] : [],
    osmHospitalRelationships: [],
  };
  const availableWorkspaces = getAvailableApplicationWorkspaces(actor);
  act(() => root.render(
    <NavigationWorkspaceProvider availableWorkspaces={availableWorkspaces}>
      <AppSidebar availableWorkspaces={availableWorkspaces} displayName="สมชาย ใจดี" navigation={projectApplicationNavigation(actor, [])} roleLabels={["แอดมินโรงพยาบาล"]} />
    </NavigationWorkspaceProvider>,
  ));
}

const button = (): HTMLButtonElement => {
  const found = [...container.querySelectorAll<HTMLButtonElement>("aside button[aria-expanded]")].at(-1);
  if (!found) throw new Error("Missing account button");
  return found;
};
const panel = (): HTMLElement | null => document.getElementById(button().getAttribute("aria-controls") ?? "");
const labels = (): (string | null)[] => [...(panel()?.querySelectorAll("a") ?? [])].map(({ textContent }) => textContent);
const logoutRow = (): HTMLButtonElement | null | undefined => panel()?.querySelector<HTMLButtonElement>('button[type="submit"]');
function open(): void {
  act(() => {
    button().focus();
    button().click();
  });
  expect(button().getAttribute("aria-expanded")).toBe("true");
  expect(panel()).not.toBeNull();
}
function expectClosed(): void {
  expect(button().getAttribute("aria-expanded")).toBe("false");
  expect(button().hasAttribute("aria-controls")).toBe(false);
  expect(container.querySelector('button[type="submit"]')).toBeNull();
}

describe("sidebar account menu", () => {
  it("names the person and holds the account links in order, then logout; the list does not repeat them", () => {
    visit("/app", [Role.HOSPITAL]);
    expect(button().querySelector("[aria-hidden]")?.textContent).toBe("ส");
    expect(button().textContent).toContain("เมนูบัญชี สมชาย ใจดีแอดมินโรงพยาบาล");
    expect(container.querySelector("#desktop-application-navigation")?.textContent).not.toContain("บัญชีและช่วยเหลือ");
    expect(container.querySelector('aside a[href="/app/settings"]')).toBeNull();
    expectClosed();

    open();
    expect(labels()).toEqual(["ครอบครัวและผู้ดูแล", "ตั้งค่าบัญชีส่วนตัว", "แจ้งปัญหาการใช้งาน"]);
    expect(logoutRow()?.textContent).toBe("ออกจากระบบ");
    // A disclosure with ordinary links, not an ARIA menu.
    expect(container.querySelector('[role="menu"], [role="menuitem"]')).toBeNull();
    expect(container.querySelector("aside")?.classList.contains("z-40")).toBe(true);

    act(() => button().click());
    expectClosed();
    expect(container.querySelector("aside")?.classList.contains("z-40")).toBe(false);
  });

  it("closes on Escape and returns the focus to the button", () => {
    visit("/app", [Role.HOSPITAL]);
    open();
    const link = panel()?.querySelector("a");
    act(() => link?.focus());
    act(() => void link?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    expectClosed();
    expect(document.activeElement).toBe(button());
  });

  it("closes on a press outside, not on one inside", () => {
    visit("/app", [Role.HOSPITAL]);
    open();
    act(() => void panel()?.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(panel()).not.toBeNull();
    act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expectClosed();
  });

  it("closes when the focus moves to another control, not between its own rows", () => {
    visit("/app", [Role.HOSPITAL]);
    open();
    act(() => panel()?.querySelector("a")?.focus());
    act(() => logoutRow()?.focus());
    expect(panel()).not.toBeNull();
    const outside = container.querySelector<HTMLAnchorElement>('a[href="/app/patients"]');
    act(() => outside?.focus());
    expectClosed();
    expect(document.activeElement).toBe(outside);
  });

  it("closes after a navigation, stays closed on the way back, and keeps the keyboard on the button", () => {
    visit("/app", [Role.HOSPITAL]);
    open();
    act(() => panel()?.querySelector<HTMLAnchorElement>('a[href="/app/settings"]')?.focus());
    visit("/app/settings");
    expectClosed();
    expect(document.activeElement).toBe(button());
    visit("/app");
    expectClosed();
  });

  it("closes when the chosen page is already open", () => {
    visit("/app/settings", [Role.HOSPITAL]);
    open();
    act(() => panel()?.querySelector<HTMLAnchorElement>('a[href="/app/settings"]')?.click());
    expectClosed();
  });

  it.each([
    ["/app/settings/devices", "ตั้งค่าบัญชีส่วนตัว", [Role.HOSPITAL]],
    ["/app/family", "ครอบครัวและผู้ดูแล", [Role.HOSPITAL]],
    ["/app/support", "แจ้งปัญหาการใช้งาน", [Role.HOSPITAL]],
    ["/app/personal/profile", "ข้อมูลของฉัน", [Role.PATIENT]],
  ] as const)("shows the person where they are at %s", (pathname, label, currentRoles) => {
    visit(pathname, [...currentRoles]);
    expect(button().getAttribute("aria-current")).toBe("true");
    expect(button().classList.contains("bg-navigation-active")).toBe(true);
    expect(container.querySelector('#desktop-application-navigation a[aria-current="page"]')).toBeNull();
    open();
    expect([...(panel()?.querySelectorAll('a[aria-current="page"]') ?? [])].map(({ textContent }) => textContent)).toEqual([label]);
  });

  it("does not mark the button on an ordinary page", () => {
    visit("/app/patients", [Role.HOSPITAL]);
    expect(button().hasAttribute("aria-current")).toBe(false);
  });

  it("gives an ADMIN-only account logout alone and a CAREGIVER-only account its own links", () => {
    visit("/app", [Role.ADMIN]);
    open();
    expect(labels()).toEqual([]);
    expect(panel()?.querySelector("ul")).toBeNull();
    expect(logoutRow()).not.toBeNull();
    act(() => button().click());

    visit("/app/family", [Role.CAREGIVER]);
    expect([...container.querySelectorAll("#desktop-application-navigation a")].map(({ textContent }) => textContent)).toEqual(["ครอบครัวของฉัน"]);
    expect(button().hasAttribute("aria-current")).toBe(false);
    open();
    expect(labels()).toEqual(["ตั้งค่าบัญชีส่วนตัว", "แจ้งปัญหาการใช้งาน"]);
  });

  it("follows the selected workspace of an account with both", () => {
    visit("/app", [Role.PATIENT, Role.HOSPITAL]);
    expect(container.querySelector("[data-navigation-action]")).not.toBeNull();
    expect(container.querySelector("[data-navigation-primary] p")?.textContent).toBe("ดูแลผู้ป่วย");
    open();
    expect(labels()).toEqual(["ครอบครัวและผู้ดูแล", "ตั้งค่าบัญชีส่วนตัว", "แจ้งปัญหาการใช้งาน"]);

    visit("/app/personal");
    expect(container.querySelector("[data-navigation-action]")).toBeNull();
    expect(container.querySelector("[data-navigation-primary]")?.textContent).toContain("ข้อมูลสุขภาพ");
    open();
    expect(labels()).toEqual(["ข้อมูลของฉัน", "ตั้งค่าบัญชีส่วนตัว", "แจ้งปัญหาการใช้งาน"]);

    // A shared page keeps the Personal workspace that was selected before it.
    visit("/app/settings");
    expect(container.querySelector("[data-navigation-action]")).toBeNull();
  });

  it("stays open with a disabled row while signing out, then shows the error as text", async () => {
    let answer: (state: { status: "ERROR"; message: string }) => void = () => undefined;
    logoutAction.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    visit("/app", [Role.HOSPITAL]);
    open();
    await act(async () => {
      logoutRow()?.focus();
      logoutRow()?.click();
    });
    expect(logoutRow()?.disabled).toBe(true);
    expect(logoutRow()?.textContent).toBe("กำลังออกจากระบบ...");

    act(() => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    act(() => button().click());
    expect(panel()).not.toBeNull();

    await act(async () => answer({ status: "ERROR", message: "ออกจากระบบไม่สำเร็จ" }));
    const alert = panel()?.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("ออกจากระบบไม่สำเร็จ");
    expect(alert?.classList.contains("sr-only")).toBe(false);
    expect(logoutRow()?.disabled).toBe(false);
    act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" })));
    expectClosed();
  });

  it.each([["เสาวนีย์", "ส"], ["  somchai", "S"], ["123", null], ["", null]])("takes the initial of %j", (name, initial) => {
    expect(getDisplayNameInitial(name)).toBe(initial);
  });
});
