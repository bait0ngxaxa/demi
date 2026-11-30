// @vitest-environment jsdom

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PageHeader } from "@/components/ui/page-header";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import { AppShell } from "./app-shell";
import { projectApplicationNavigation } from "./application-navigation";
import { forgetLinkArrival } from "./up-navigation";

const navigation = vi.hoisted(() => ({ pathname: "/app", search: "", push: vi.fn(), back: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: navigation.push, back: navigation.back, refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("./logout-button", () => ({ LogoutButton: () => <button type="button">ออกจากระบบ</button> }));

const hospitalId = "11111111-1111-4111-8111-111111111111";
const owner: ActorContext = {
  userId: "22222222-2222-4222-8222-222222222222",
  personId: "33333333-3333-4333-8333-333333333333",
  roles: [Role.HOSPITAL],
  hospitalMemberships: [{ hospitalId, membershipType: MembershipType.OWNER, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
  osmHospitalRelationships: [],
};
const workNavigation = projectApplicationNavigation(owner, []);
const patientBreadcrumbs = [{ label: "รายชื่อผู้ป่วย", href: "/app/patients?hospitalId=H" }, { label: "สมชาย" }];

function shell(page: React.ReactNode): React.JSX.Element {
  return <AppShell displayName="ผู้ดูแล" navigation={workNavigation} roleLabels={[]}>{page}</AppShell>;
}

function render(pathname: string, page: React.ReactNode = <PageHeader title="หน้า" />): HTMLElement {
  navigation.pathname = pathname;
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(shell(page));
  return root;
}

const upLink = (root: ParentNode): HTMLAnchorElement | null => root.querySelector("[data-mobile-top-bar] a[data-up-navigation]");

beforeEach(() => {
  navigation.search = "";
  navigation.push.mockReset();
  navigation.back.mockReset();
  forgetLinkArrival();
});

describe("AppShell mobile chrome per screen kind", () => {
  it("shows the DEMI header and the tabs on a root screen, without a top bar", () => {
    const root = render("/app/patients", <PageHeader breadcrumbs={patientBreadcrumbs} title="รายชื่อผู้ป่วย" />);
    expect(root.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen")).toBe("root");
    expect(root.querySelector("header.app-shell-header")?.textContent).toContain("DEMI");
    expect(root.querySelector('nav[aria-label="เมนูหลักบนมือถือ"]')).not.toBeNull();
    expect(root.querySelector("[data-mobile-top-bar]")).toBeNull();
  });

  it("replaces the header with a back bar on a stack screen and keeps the tabs", () => {
    const root = render("/app/patients/rel-1", <PageHeader breadcrumbs={patientBreadcrumbs} title="สมชาย" />);
    expect(root.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen")).toBe("stack");
    expect(root.querySelector("header.app-shell-header")).toBeNull();
    expect(root.querySelector('nav[aria-label="เมนูหลักบนมือถือ"]')).not.toBeNull();
    expect(upLink(root)?.getAttribute("aria-label")).toBe("ย้อนกลับ");
    expect(upLink(root)?.getAttribute("href")).toBe("/app/patients?hospitalId=H");
    // The bar title waits until the heading scrolls under it.
    expect(root.querySelector("[data-mobile-top-bar] p")?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelectorAll("h1")).toHaveLength(1);
  });

  it("shows a close bar with its title and no tabs on a flow screen", () => {
    const root = render("/app/appointments/new", <PageHeader title="นัดหมายใหม่" />);
    expect(root.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen")).toBe("flow");
    expect(root.querySelector('nav[aria-label="เมนูหลักบนมือถือ"]')).toBeNull();
    expect(upLink(root)?.getAttribute("aria-label")).toBe("ปิด");
    // No breadcrumb: the flow's tab (นัดหมาย) is the Close target.
    expect(upLink(root)?.getAttribute("href")).toBe("/app/appointments");
    expect(root.querySelector("[data-mobile-top-bar] p")?.hasAttribute("aria-hidden")).toBe(false);
    expect(root.querySelector("[data-mobile-top-bar] p")?.textContent).toBe("นัดหมายใหม่");
  });

  it("renders the bar without a button when a stack screen has no Up target", () => {
    const root = render("/app/settings", <PageHeader title="ตั้งค่า" />);
    expect(root.querySelector("[data-mobile-screen]")?.getAttribute("data-mobile-screen")).toBe("stack");
    expect(root.querySelector("[data-mobile-top-bar]")).not.toBeNull();
    expect(upLink(root)).toBeNull();
  });

  it("keeps the lg breadcrumb list unchanged on every kind", () => {
    for (const pathname of ["/app/patients", "/app/patients/rel-1"]) {
      const trail = render(pathname, <PageHeader breadcrumbs={patientBreadcrumbs} title="สมชาย" />).querySelector('nav[aria-label="ลำดับหน้า"] ol');
      expect(Array.from(trail?.children ?? [], (item) => item.textContent?.replace(/^\//u, ""))).toEqual(["รายชื่อผู้ป่วย", "สมชาย"]);
    }
  });
});

describe("Up through the navigation guard", () => {
  let container: HTMLDivElement;
  let root: Root;
  const descriptors: Array<[object, string, PropertyDescriptor | undefined]> = [];

  beforeAll(() => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    for (const [target, name, value] of [
      [HTMLDialogElement.prototype, "showModal", function showModal(this: HTMLDialogElement): void { this.setAttribute("open", ""); }],
      [HTMLDialogElement.prototype, "close", function close(this: HTMLDialogElement): void { this.removeAttribute("open"); }],
      [HTMLElement.prototype, "scrollTo", (): void => undefined],
    ] as const) {
      descriptors.push([target, name, Object.getOwnPropertyDescriptor(target, name)]);
      Object.defineProperty(target, name, { configurable: true, value });
    }
  });

  afterAll(() => {
    for (const [target, name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else Reflect.deleteProperty(target, name);
    }
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function mount(page: React.ReactNode): void {
    navigation.pathname = "/app/patients/rel-1";
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(shell(page)));
  }

  function click(element: Element | null): void {
    if (!element) throw new Error("Missing element");
    act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
  }

  it("navigates Up at once when nothing is pending", () => {
    mount(<PageHeader breadcrumbs={patientBreadcrumbs} title="สมชาย" />);
    click(upLink(container));
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/app/patients?hospitalId=H");
  });

  it("asks first while an action is pending, then runs Up on confirmation", () => {
    mount(<><PageHeader breadcrumbs={patientBreadcrumbs} title="สมชาย" /><button aria-busy="true" disabled type="button">กำลังบันทึก</button></>);
    click(upLink(container));
    expect(navigation.push).not.toHaveBeenCalled();
    const confirm = [...container.querySelectorAll("dialog[open] button")].find((button) => button.textContent === "เปลี่ยนหน้า");
    click(confirm ?? null);
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith("/app/patients?hospitalId=H");
  });

  it("lets a page exit guard on the breadcrumbs handle Up first", () => {
    const onBreadcrumbClick = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => event.preventDefault());
    mount(<PageHeader breadcrumbs={patientBreadcrumbs} onBreadcrumbClick={onBreadcrumbClick} title="สมชาย" />);
    click(upLink(container));
    expect(onBreadcrumbClick).toHaveBeenCalledOnce();
    expect(navigation.push).not.toHaveBeenCalled();
  });
});
