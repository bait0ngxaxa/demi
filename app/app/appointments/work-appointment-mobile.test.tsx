// @vitest-environment jsdom
// M5-4: the appointments work list below lg. Presentation only: the form, tabs, rows and links keep what they post
// and where they go; the layout checks live in the "layout contract" describes.
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { WorkAppointmentPage } from "@/modules/appointments/services/work-appointment-query-service";

import { activeWorkAppointmentFilterCount, WorkAppointmentView, type WorkAppointmentPendingScope } from "./work-appointment-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/form", () => ({ default: ({ children, ...props }: ComponentProps<"form">) => <form {...props}>{children}</form> }));
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch, ...props }: { href: string; children: ReactNode; prefetch?: boolean }) => {
    void prefetch;
    return <a {...props} href={href}>{children}</a>;
  },
}));
// Marks the shared tab nav so the test can tell the work list uses it.
vi.mock("@/components/ui/horizontal-tab-nav", () => ({
  HorizontalTabNav: ({ children, className, label }: { children: ReactNode; className?: string; label: string }) => (
    <nav aria-label={label} className={className} data-horizontal-tab-nav="">{children}</nav>
  ),
}));

const item: WorkAppointmentPage["items"][number] = {
  appointmentId: "appointment-1", relationshipId: "relationship-1", scheduledAt: new Date("2026-11-03T03:00:00Z"), durationMinutes: 30,
  type: "FOLLOW_UP", locationType: "HOME_VISIT", status: "SCHEDULED", patientDisplayName: "สมชาย ใจดี", hospitalName: "โรงพยาบาล ก",
  responsibleDisplayName: null, responsibleProfession: null, osmAtCreationDisplayName: "อสม. สมศรี",
  assignedOsmDisplayName: "อสม. สมศรี", appointer: { displayName: "หมอ ก", role: "DOCTOR" },
  pendingRequestBadges: { reschedule: false, staleReschedule: false, cancellation: false }, hasUnassignedOsm: false,
  osmAcceptanceStatus: "WAITING", serviceCode: null, source: "HOSPITAL", isOneOffVisit: false, canAcceptAssignment: true, isMyVisit: true,
};

function workPage(overrides: Partial<WorkAppointmentPage> = {}): WorkAppointmentPage {
  return {
    hospital: { hospitalId: "hospital-a", hospitalName: "โรงพยาบาล ก", access: "OSM", canCreate: false, canResolveRequests: false, canAcceptAssignments: true },
    hospitals: [{ hospitalId: "hospital-a", hospitalName: "โรงพยาบาล ก" }, { hospitalId: "hospital-b", hospitalName: "โรงพยาบาล ข" }],
    tab: "AWAITING_MY_ACCEPTANCE",
    filters: {},
    items: [item],
    nextCursor: "next",
    hasNextPage: true,
    responsibleFilter: { mode: "VISIBLE", options: [] },
    canCreate: false,
    canResolveRequests: false,
    canAcceptAssignments: true,
    ...overrides,
  } as unknown as WorkAppointmentPage;
}

function render(page: WorkAppointmentPage, queryError: string | null = null, pendingScope: WorkAppointmentPendingScope | null = null): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<WorkAppointmentView page={page} pendingScope={pendingScope} queryError={queryError} />);
  return host;
}

const filterToggle = (host: HTMLElement): HTMLButtonElement | null => host.querySelector('button[aria-controls="work-appointment-filters"]');
const hospitalLine = (host: HTMLElement): Element | null => filterToggle(host)?.previousElementSibling ?? null;
const rowLink = (host: HTMLElement): HTMLAnchorElement | null => host.querySelector('a[href^="/app/patients/"]');

describe("M5-4 appointments work list", () => {
  describe("active filter count (A1)", () => {
    it("counts only the listed filters that differ from their empty default", () => {
      expect(activeWorkAppointmentFilterCount({})).toBe(0);
      expect(activeWorkAppointmentFilterCount({ status: "SCHEDULED", dateFrom: "2026-11-01" })).toBe(2);
      expect(activeWorkAppointmentFilterCount({
        status: "SCHEDULED", type: "FOLLOW_UP", locationType: "CLINIC", responsibleUserId: "11111111-1111-4111-8111-111111111111",
        awaitingOsmAcceptance: "true", unassignedOsm: "true", unassigned: "true", requestType: "RESCHEDULE", dateFrom: "2026-11-01", dateTo: "2026-11-30",
      })).toBe(10);
    });

    it("ignores the Hospital and the tab, which are not in the counted set", () => {
      const host = render(workPage({ filters: {}, tab: "HISTORY" }));
      expect(filterToggle(host)?.textContent).toBe("ตัวกรอง");
    });
  });

  it("folds the filter form behind one toggle, rendering the form once, and labels the toggle with the active count", () => {
    const host = render(workPage({ filters: { status: "SCHEDULED", dateFrom: "2026-11-01" } }));
    const toggle = filterToggle(host);

    expect(host.querySelectorAll('form[action="/app/appointments"]')).toHaveLength(1);
    expect(host.querySelectorAll('[name="hospitalId"]')).toHaveLength(1);
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle?.textContent).toBe("ตัวกรอง (2)");
    expect(host.querySelector("#work-appointment-filters form")).not.toBeNull();
    // The toggle is outside the form, so it adds nothing to the submitted fields.
    expect(toggle?.closest("form")).toBeNull();
  });

  it("clears every filter, in the link and in the fields, and stays on the Hospital and tab", async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const show = (filters: WorkAppointmentPage["filters"]) =>
      act(async () => root.render(<WorkAppointmentView page={workPage({ tab: "UPCOMING", filters })} queryError={null} />));
    const values = (): unknown[] => ["status", "assignedToMe", "dateFrom"].map((name) => new FormData(container.querySelector("form") ?? undefined).get(name));
    const clear = (): HTMLAnchorElement | undefined => [...container.querySelectorAll("a")].find((link) => link.textContent === "ล้างตัวกรอง");

    await show({ status: "SCHEDULED", assignedToMe: "1", dateFrom: "2026-11-01" });
    expect(values()).toEqual(["SCHEDULED", "1", "2026-11-01"]);
    expect(clear()?.getAttribute("href")).toBe("/app/appointments?hospitalId=hospital-a&tab=UPCOMING");

    // Following the link re-renders the same page without filters; the pressed link keeps its place and focus.
    const pressed = clear();
    pressed?.focus();
    await show({});
    expect(values()).toEqual(["", "", ""]);
    expect(document.activeElement).toBe(pressed);

    await act(async () => root.unmount());
    container.remove();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  });

  it("starts open when there is a filter error, so the error's form is never folded away", () => {
    const host = render(workPage(), "กรุณาตรวจสอบช่วงวันที่ แล้วลองค้นหาอีกครั้ง");

    expect(filterToggle(host)?.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("#work-appointment-filters")?.classList.contains("max-lg:hidden")).toBe(false);
  });

  it("shows the selected hospital above the folded toggle and keeps one hospital picker", () => {
    const page = workPage();
    const hospital = { ...page.hospital, ...page.hospitals[1] };
    const host = render({ ...page, hospital });
    expect(filterToggle(host)?.getAttribute("aria-expanded")).toBe("false");
    expect(hospitalLine(host)?.textContent).toBe(`โรงพยาบาล: ${hospital.hospitalName}`);
    expect(host.querySelectorAll('select[name="hospitalId"]')).toHaveLength(1);
    expect(host.querySelector<HTMLSelectElement>('select[name="hospitalId"]')?.value).toBe(hospital.hospitalId);
  });

  it("omits the hospital line when there is only one hospital", () => {
    const page = workPage();
    const host = render({ ...page, hospitals: page.hospitals.slice(0, 1) });
    expect(hospitalLine(host)).toBeNull();
    expect(host.querySelectorAll('select[name="hospitalId"]')).toHaveLength(1);
  });

  it("uses the shared tab nav for the list tabs, keeping aria-current and hrefs", () => {
    const host = render(workPage({ canResolveRequests: true, filters: { status: "SCHEDULED" } }));
    const nav = host.querySelector('nav[aria-label="ส่วนของรายการนัดหมาย"]');
    const links = [...(nav?.querySelectorAll("a") ?? [])];

    expect(nav?.hasAttribute("data-horizontal-tab-nav")).toBe(true);
    expect(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
      ["นัดหมาย", "/app/appointments?hospitalId=hospital-a&tab=UPCOMING&status=SCHEDULED", null],
      ["ประวัติการนัดหมาย", "/app/appointments?hospitalId=hospital-a&tab=HISTORY&status=SCHEDULED", null],
      ["คำขอที่รอดำเนินการ", "/app/appointments?hospitalId=hospital-a&tab=PENDING_REQUESTS&status=SCHEDULED", null],
      ["รอฉันตอบรับ", "/app/appointments?hospitalId=hospital-a&tab=AWAITING_MY_ACCEPTANCE&status=SCHEDULED", "page"],
    ]);
  });

  it("keeps each row's href, every line in order, and the patient name, date and status in the link's text", () => {
    const host = render(workPage());
    const link = rowLink(host);
    const text = link?.textContent ?? "";
    const date = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(item.scheduledAt);

    expect(link?.getAttribute("href")).toBe("/app/patients/relationship-1/appointments/appointment-1");
    for (const part of ["สมชาย ใจดี", date, "นัดหมายแล้ว", "รอคุณตอบรับ"]) expect(text).toContain(part);
    const order = ["สมชาย ใจดี", "โรงพยาบาล ก", date, "ผู้นัดหมาย:", "อสม. ตอนสร้างนัด:", "เปิดรายละเอียดนัดหมาย"].map((part) => text.indexOf(part));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(text).not.toContain("OSM");
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(link?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  describe("นัดที่ฉันต้องไป (อสม. scope)", () => {
    const control = (host: HTMLElement): HTMLSelectElement | null => host.querySelector('select[name="assignedToMe"]');

    it("offers the filter only where the viewer works as an อสม., keeps it in links and counts it", () => {
      const host = render(workPage({ tab: "UPCOMING", filters: { assignedToMe: "1" } }));
      expect(control(host)?.value).toBe("1");
      expect(filterToggle(host)?.textContent).toBe("ตัวกรอง (1)");
      const links = [...host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="ส่วนของรายการนัดหมาย"] a')];
      expect(links.length).toBeGreaterThan(0);
      expect(links.every((link) => new URL(link.href, "https://demi.invalid").searchParams.get("assignedToMe") === "1")).toBe(true);
      expect(control(render(workPage({ tab: "UPCOMING", canAcceptAssignments: false })))).toBeNull();
    });

    it("marks only the viewer's own scheduled visits", () => {
      const badge = (overrides: Partial<typeof item>): boolean =>
        rowLink(render(workPage({ items: [{ ...item, ...overrides }] })))?.textContent?.includes("คุณต้องไปนัดนี้") ?? false;
      expect(badge({})).toBe(true);
      // The same display name is not enough.
      expect(badge({ isMyVisit: false })).toBe(false);
      expect(badge({ status: "COMPLETED" })).toBe(false);
    });
  });

  describe("wording for the viewer", () => {
    const OSM_DESCRIPTION = "นัดของผู้ป่วยที่คุณดูแล และนัดที่คุณต้องไป";
    const STAFF_DESCRIPTION = "ดูนัดหมายที่อ่านได้ในโรงพยาบาลที่เลือก และตรวจคำขอที่รอดำเนินการตามสิทธิ์";

    it.each([
      ["OSM", OSM_DESCRIPTION, STAFF_DESCRIPTION],
      ["DIRECT", STAFF_DESCRIPTION, OSM_DESCRIPTION],
      ["NETWORK", STAFF_DESCRIPTION, OSM_DESCRIPTION],
    ] as const)("describes the page for a %s scope", (access, shown, hidden) => {
      const page = workPage();
      const text = render({ ...page, hospital: { ...page.hospital, access } }).textContent;
      expect(text).toContain(shown);
      expect(text).not.toContain(hidden);
    });

    it.each([
      ["WAITING", "รอคุณตอบรับ", "รอ อสม. ตอบรับ"],
      ["RESCHEDULE_REQUESTED", "คุณขอเลื่อนนัด", "อสม. ขอเลื่อนนัด"],
      ["ACCEPTED", "คุณตอบรับแล้ว", "อสม. ตอบรับแล้ว"],
    ] as const)("speaks to the อสม. about their own %s visit and names the อสม. to anyone else", (osmAcceptanceStatus, own, other) => {
      const badges = (isMyVisit: boolean): (string | null)[] => {
        const row = { ...item, osmAcceptanceStatus, isMyVisit, canAcceptAssignment: false };
        return [...(rowLink(render(workPage({ items: [row] })))?.querySelectorAll("span") ?? [])].map((span) => span.textContent);
      };
      expect(badges(true)).toEqual(expect.arrayContaining(["คุณต้องไปนัดนี้", own]));
      expect(badges(true)).not.toContain(other);
      expect(badges(false)).toContain(other);
      expect(badges(false)).not.toContain(own);
    });
  });

  describe("layout contract — M5-4 work list (below lg only)", () => {
    it("only displays the selected hospital line below lg", () => {
      expect(hospitalLine(render(workPage()))?.classList.contains("lg:hidden")).toBe(true);
    });

    it("pads rows 16px below lg, keeps px-7 py-5 from lg, hides the footer below lg and shows a chevron only below lg", () => {
      const link = rowLink(render(workPage()));
      const footer = [...(link?.querySelectorAll("p") ?? [])].find((line) => line.textContent === "เปิดรายละเอียดนัดหมาย");
      const row = link?.firstElementChild;

      expect(link?.className).toContain("px-4 py-4");
      expect(link?.className).toContain("lg:px-7 lg:py-5");
      expect(link?.className).not.toContain("sm:px-7");
      expect(row?.className).toContain("lg:flex-row lg:items-start lg:justify-between");
      expect(row?.className).not.toContain("sm:flex-row");
      expect(footer?.classList.contains("max-lg:hidden")).toBe(true);
      expect(link?.querySelector("svg")?.getAttribute("class")).toContain("lg:hidden");
    });

    it("compacts the filter Panel, widens the search and next-page buttons, and narrows tab padding below lg", () => {
      const host = render(workPage({ canResolveRequests: true }));
      const search = [...host.querySelectorAll("button")].find((button) => button.textContent === "ค้นหา");
      const next = [...host.querySelectorAll("a")].find((link) => link.textContent?.trim() === "ดูรายการถัดไป");
      const tab = host.querySelector('nav[aria-label="ส่วนของรายการนัดหมาย"] a');
      const clear = [...host.querySelectorAll("a")].find((link) => link.textContent === "ล้างตัวกรอง");

      expect(host.querySelector("form")?.closest("section")?.className).toContain("sm:max-lg:p-4");
      expect(search?.className).toContain("max-lg:w-full");
      expect(clear?.className).not.toContain("w-full");
      expect(next?.className).toContain("max-lg:w-full");
      expect(tab?.classList.contains("px-4")).toBe(true);
      expect(tab?.classList.contains("max-lg:px-3")).toBe(true);
      expect(tab?.className).toContain("min-h-12");
    });

    it("tightens the pending-scope summary and the empty state below lg, keeping the hospital links", () => {
      const scope: WorkAppointmentPendingScope = {
        tab: "PENDING_REQUESTS", label: "คำขอนัดหมายรอพิจารณา", totalCount: 3,
        hospitals: [{ hospitalId: "hospital-a", hospitalName: "โรงพยาบาล ก", count: 1 }, { hospitalId: "hospital-b", hospitalName: "โรงพยาบาล ข", count: 2 }],
      };
      const host = render(workPage({ tab: "PENDING_REQUESTS", canResolveRequests: true, items: [], hasNextPage: false }), null, scope);
      const summary = host.querySelector('section[aria-labelledby="pending-scope-heading"]');
      const empty = [...host.querySelectorAll("div")].find((box) => box.className.includes("border-dashed"));

      expect(summary?.className).toContain("px-4 py-3 lg:px-7 lg:py-4");
      expect(summary?.querySelectorAll("a")).toHaveLength(2);
      for (const token of ["px-4", "py-6", "lg:px-7", "lg:py-9"]) expect(empty?.classList.contains(token)).toBe(true);
    });
  });
});
