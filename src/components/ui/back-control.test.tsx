// @vitest-environment jsdom

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/app-shell/app-shell";
import { projectApplicationNavigation } from "@/components/app-shell/application-navigation";
import { pageBackFallback, patientBackFallback, patientListBackFallback, resolveBackTarget, type BackFallback } from "@/components/app-shell/back-target";
import { openerOf } from "@/components/app-shell/page-opener";
import { installFormContractEnvironment } from "../../../tests/support/form-contract";

import { PatientSelfAppointmentHistoryView } from "../../../app/app/personal/patient-self-record-detail-views";
import { BackButton, OtherPageLink } from "./back-control";
import { PageHeader } from "./page-header";

const navigation = vi.hoisted(() => ({ pathname: "/app", search: "", push: vi.fn<(href: string) => void>(), back: vi.fn<() => void>() }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
  useRouter: () => ({ push: navigation.push, back: navigation.back, refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/app-shell/logout-button", () => ({ LogoutButton: () => null }));

const patientId = "11111111-1111-4111-8111-111111111111";
const patient = `/app/patients/${patientId}`;
const rounds = `${patient}/programs/22222222-2222-4222-8222-222222222222/rounds`;
const round = `${rounds}/3`;
const program = rounds.replace(/\/rounds$/u, "");
const ownCare = `/app/personal/care/${patientId}`;
const ownProgram = `${ownCare}/programs/22222222-2222-4222-8222-222222222222`;
const ownRounds = `${ownProgram}/rounds`;
const services = "/app/services?hospitalId=H&stage=IN_PROGRAM&page=2";
const list = "/app/patients?hospitalId=H";

const shellNavigation = projectApplicationNavigation({
  userId: "u", personId: "p", roles: [Role.HOSPITAL], osmHospitalRelationships: [],
  hospitalMemberships: [{ hospitalId: "H", membershipType: MembershipType.OWNER, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
}, []);

/** Two pages of the real shape: a round (or any patient subpage) and the patient page, plus one page without `back`. */
function Page({ onBreadcrumbClick, pending = false }: { onBreadcrumbClick?: React.MouseEventHandler<HTMLAnchorElement>; pending?: boolean }): React.JSX.Element {
  const isPatient = navigation.pathname === patient;
  const back: BackFallback | undefined = isPatient ? patientListBackFallback(list, false)
    : navigation.pathname.startsWith(`${patient}/`) ? patientBackFallback(patientId) : undefined;
  return (
    <>
      <PageHeader
        back={back}
        breadcrumbs={isPatient
          ? [{ href: list, label: "รายชื่อผู้ป่วยของโรงพยาบาล" }, { label: "รายละเอียดผู้ป่วย" }]
          : [{ href: patient, label: "รายละเอียดผู้ป่วย" }, { href: rounds, label: "การจัดบริการรายครั้ง" }, { label: "ครั้งที่ 3" }]}
        onBreadcrumbClick={onBreadcrumbClick}
        title="หน้า"
      />
      {back ? <BackButton {...back} /> : null}
      {pending ? <button aria-busy="true" disabled type="button">กำลังบันทึก</button> : null}
    </>
  );
}

let container: HTMLDivElement;
let root: Root | undefined;
/** Called for every render: the mocked router hooks do not re-render an element that stayed the same. */
let page: () => React.ReactNode;

const shell = (): React.JSX.Element => <AppShell displayName="ผู้ดูแล" navigation={shellNavigation} roleLabels={[]}>{page()}</AppShell>;

/** The router lands on `href`. */
function land(href: string): void {
  const url = new URL(href, "http://app.invalid");
  navigation.pathname = url.pathname;
  navigation.search = url.searchParams.toString();
  window.history.pushState(null, "", href);
  act(() => root?.render(shell()));
}

function click(element: Element | null | undefined): void {
  if (!element) throw new Error("Missing element");
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })));
}

/** Clicks an in-page link, without its route change. */
function clickLink(href: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.addEventListener("click", (event) => event.preventDefault());
  container.append(anchor);
  click(anchor);
  anchor.remove();
}

function follow(href: string): void {
  clickLink(href);
  land(href);
}

function open(href: string): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  land(href);
}

const bar = () => container.querySelector<HTMLAnchorElement>("[data-mobile-top-bar] a[data-up-navigation]");
const headerBack = () => container.querySelector<HTMLAnchorElement>("[data-header-back]");
const button = () => container.querySelector<HTMLAnchorElement>("[data-back-button]");
const targets = () => [bar(), headerBack(), button()].map((link) => link?.getAttribute("href"));
const crumbs = () => [...container.querySelectorAll('nav[aria-label="ลำดับหน้า"] li')].map((item) => item.textContent?.replace(/^\//u, ""));

installFormContractEnvironment();

beforeEach(() => {
  navigation.push.mockReset();
  navigation.back.mockReset();
  page = () => <Page />;
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container.remove();
});

describe("back control", () => {
  it("offers the opener in the top bar, the header and the page's button", () => {
    open(services);
    follow(round);
    expect(targets()).toEqual([services, services, services]);
    expect([headerBack()?.textContent, button()?.textContent]).toEqual(["กลับไปรายการจัดบริการ", "กลับไปรายการจัดบริการ"]);
    expect(bar()?.getAttribute("aria-label")).toBe("ปิด");
    expect(crumbs()).toEqual(["รายละเอียดผู้ป่วย", "การจัดบริการรายครั้ง", "ครั้งที่ 3"]);
  });

  it("falls back to the patient page on a direct arrival, and offers that page once", () => {
    open(round);
    expect(targets()).toEqual([patient, patient, patient]);
    expect(headerBack()?.textContent).toBe("กลับไปรายละเอียดผู้ป่วย");
    expect(crumbs()).toEqual(["การจัดบริการรายครั้ง", "ครั้งที่ 3"]);
    click(bar());
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith(patient);
    expect(navigation.back).not.toHaveBeenCalled();
  });

  it("changes from the fallback once the route change confirms the opener", () => {
    open(services);
    clickLink(round);
    expect(openerOf(round)).toBeNull();
    land(round);
    expect(openerOf(round)).toBe(services);
    expect(headerBack()?.getAttribute("href")).toBe(services);
  });

  it("goes back in history only straight from the opener", () => {
    open(services);
    follow(round);
    click(button());
    expect(navigation.back).toHaveBeenCalledOnce();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("asks first while an action is pending", () => {
    page = () => <Page pending />;
    open(round);
    for (const control of [bar, headerBack, button]) {
      navigation.push.mockReset();
      click(control());
      expect(navigation.push).not.toHaveBeenCalled();
      click([...container.querySelectorAll("dialog[open] button")].find(({ textContent }) => textContent === "เปลี่ยนหน้า"));
      expect(navigation.push).toHaveBeenCalledExactlyOnceWith(patient);
    }
  });

  it("lets the page's exit guard handle the header's control", () => {
    const guard = vi.fn((event: React.MouseEvent) => event.preventDefault());
    page = () => <Page onBreadcrumbClick={guard} />;
    open(round);
    click(headerBack());
    click(bar());
    expect(guard).toHaveBeenCalledTimes(2);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("renders the fallback on the server and hydrates without a mismatch", () => {
    open(services);
    follow(round);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = document.createElement("div");
    host.innerHTML = renderToString(<BackButton {...patientBackFallback(patientId)} />);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(patient);
    let hydrated: Root | undefined;
    act(() => { hydrated = hydrateRoot(host, <BackButton {...patientBackFallback(patientId)} />); });
    expect(host.querySelector("a")?.getAttribute("href")).toBe(services);
    expect(errors).not.toHaveBeenCalled();
    act(() => hydrated?.unmount());
    errors.mockRestore();
  });

  it("forgets every opener when the shell unmounts", () => {
    open(services);
    follow(round);
    act(() => root?.unmount());
    root = undefined;
    expect(openerOf(round)).toBeNull();
  });
});

describe("the last linked breadcrumb of a page without back", () => {
  const plainList = "/app/users?hospitalId=H&tab=patient";
  const filteredList = `${plainList}&status=SUSPENDED&q=${encodeURIComponent("สมพร")}`;
  const detail = `/app/users/patient/${patientId}`;
  const links = () => [...container.querySelectorAll<HTMLAnchorElement>('nav[aria-label="ลำดับหน้า"] a')];

  function showDetail(onBreadcrumbClick?: React.MouseEventHandler<HTMLAnchorElement>, pending = false): void {
    page = () => (
      <>
        <PageHeader
          breadcrumbs={[{ href: "/app", label: "หน้าหลัก" }, { href: plainList, label: "จัดการผู้ใช้งาน" }, { label: "รายละเอียด" }]}
          onBreadcrumbClick={onBreadcrumbClick}
          title="หน้า"
        />
        <BackButton fallbackHref={plainList} fallbackLabel="กลับไปรายชื่อ" />
        {pending ? <button aria-busy="true" disabled type="button">กำลังบันทึก</button> : null}
      </>
    );
  }

  it("is the only breadcrumb that is an Up control", () => {
    showDetail();
    open(detail);
    expect(links().map((link) => [link.getAttribute("href"), link.hasAttribute("data-up-navigation")])).toEqual([["/app", false], [plainList, true]]);
  });

  it("goes back in history to the filtered list, and so does the page's button", () => {
    showDetail();
    open(filteredList);
    for (const control of [() => links()[1], button]) {
      navigation.back.mockReset();
      follow(detail);
      click(control());
      expect(navigation.back).toHaveBeenCalledOnce();
      expect(navigation.push).not.toHaveBeenCalled();
      window.dispatchEvent(new PopStateEvent("popstate"));
      land(filteredList);
    }
  });

  it("opens the plain list on a direct arrival", () => {
    showDetail();
    open(detail);
    click(links()[1]);
    click(button());
    expect(navigation.push.mock.calls).toEqual([[plainList], [plainList]]);
    expect(navigation.back).not.toHaveBeenCalled();
    expect(button()?.textContent).toBe("กลับไปรายชื่อ");
  });

  it("leaves a modified click to the browser", () => {
    showDetail();
    open(filteredList);
    follow(detail);
    let prevented: boolean | undefined;
    const observe = (event: MouseEvent): void => {
      prevented = event.defaultPrevented;
      event.preventDefault();
    };
    window.addEventListener("click", observe);
    act(() => links()[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true })));
    window.removeEventListener("click", observe);
    expect(prevented).toBe(false);
    expect(navigation.back).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("lets the page's exit guard stop it, and asks first while an action is pending", () => {
    const guard = vi.fn((event: React.MouseEvent) => event.preventDefault());
    showDetail(guard);
    open(detail);
    click(links()[1]);
    expect(guard).toHaveBeenCalledOnce();
    expect(navigation.push).not.toHaveBeenCalled();

    showDetail(undefined, true);
    land(detail);
    click(links()[1]);
    expect(navigation.push).not.toHaveBeenCalled();
    click([...container.querySelectorAll("dialog[open] button")].find(({ textContent }) => textContent === "เปลี่ยนหน้า"));
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith(plainList);
  });

  it("stays a plain link on a root screen", () => {
    showDetail();
    open("/app/patients?hospitalId=H");
    expect(links().map((link) => link.hasAttribute("data-up-navigation"))).toEqual([false, false]);
  });
});

describe("one Hospital's appointments", () => {
  const history = `/app/personal/appointments/${patientId}`;

  it.each([
    ["the care history that opened it", `${ownCare}?programPage=2`, `${ownCare}?programPage=2`, "กลับไปประวัติการรับบริการ"],
    ["the appointment hub when opened from elsewhere", "/app/more", "/app/personal/appointments", "กลับไปนัดหมาย"],
  ])("returns to %s", (_name, from, href, label) => {
    page = () => (
      <PatientSelfAppointmentHistoryView
        history={{
          relationship: { relationshipId: patientId, hospitalCode: "H-1", hospitalName: "โรงพยาบาล ก", hospitalNumber: null, hospitalStatus: HospitalStatus.ACTIVE, careEndedAt: new Date("2026-12-01T00:00:00.000Z") },
          appointments: [],
          historyPage: { page: 1, hasMore: false },
        }}
      />
    );
    open(from);
    follow(history);
    expect([headerBack()?.getAttribute("href"), headerBack()?.textContent]).toEqual([href, label]);
    expect(bar()?.getAttribute("href")).toBe(href);
    follow(`${history}?page=2`);
    expect(headerBack()?.getAttribute("href")).toBe(href);
  });
});

describe("chains", () => {
  it("returns to the same page and filter of จัดบริการ after two steps", () => {
    open(services);
    follow(round);
    follow(`${round}?step=PAM`);
    follow(`${round}?step=PROMS`);
    click(bar());
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith(services);
  });

  it("goes round, patient page, จัดบริการ when the patient page was between them", () => {
    open(services);
    follow(patient);
    follow(round);
    click(bar());
    expect(navigation.back).toHaveBeenCalledOnce();
    // Browser history, not a link: the map stays as it was.
    window.dispatchEvent(new PopStateEvent("popstate"));
    land(patient);
    expect(headerBack()?.textContent).toBe("กลับไปรายการจัดบริการ");
    click(bar());
    expect(navigation.push).toHaveBeenCalledExactlyOnceWith(services);
  });

  it("returns a patient from a Follow-up to the rounds, and from there to the same tab of บริการ", () => {
    const hub = `/app/personal/care?tab=rounds&relationshipId=${patientId}`;
    page = () => <BackButton {...pageBackFallback(navigation.pathname === ownRounds ? "/app/personal/care" : "/app/personal/care?tab=followups")} />;
    open(hub);
    follow(ownRounds);
    follow(`${ownCare}/followups/${patientId}`);
    expect([button()?.textContent, button()?.getAttribute("href")]).toEqual(["กลับไปการรับบริการรายครั้ง", ownRounds]);
    click(button());
    window.dispatchEvent(new PopStateEvent("popstate"));
    land(ownRounds);
    expect([button()?.textContent, button()?.getAttribute("href")]).toEqual(["กลับไปบริการ", hub]);
  });

  it("never records the back control itself", () => {
    open(round);
    click(bar());
    land(patient);
    expect(openerOf(patient)).toBeNull();
    expect(bar()?.getAttribute("href")).toBe(list);
  });
});

describe("the other links of a page", () => {
  const history = `${patient}/screenings`;
  const back = pageBackFallback(history);
  const record = `${history}/33333333-3333-4333-8333-333333333333`;
  const links = (): string[] => [...container.querySelectorAll("main a")].map((link) => link.textContent);

  function openRecordFrom(from: string): void {
    page = () => (
      <>
        <BackButton {...back} />
        <OtherPageLink back={back} href={history}>ดูประวัติการประเมิน</OtherPageLink>
        <OtherPageLink back={back} href={round}>ไปครั้งที่ 3</OtherPageLink>
        <OtherPageLink back={back} href={`${patient}#patient-care`}>ไปรายละเอียดผู้ป่วย</OtherPageLink>
      </>
    );
    open(from);
    follow(record);
  }

  it.each([
    ["the round", `${round}?step=PAM`, ["กลับไปครั้งที่ 3", "ดูประวัติการประเมิน", "ไปรายละเอียดผู้ป่วย"]],
    ["the history", history, ["กลับไปประวัติการประเมิน", "ไปครั้งที่ 3", "ไปรายละเอียดผู้ป่วย"]],
    ["the patient page", `${patient}?tab=history`, ["กลับไปรายละเอียดผู้ป่วย", "ดูประวัติการประเมิน", "ไปครั้งที่ 3"]],
    ["an unknown page", "/app/more", ["กลับไปประวัติการประเมิน", "ไปครั้งที่ 3", "ไปรายละเอียดผู้ป่วย"]],
  ])("leave out the one the back button opens, from %s", (_name, from, expected) => {
    openRecordFrom(from);
    expect(links()).toEqual(expected);
  });
});

describe("labels", () => {
  it.each([
    [services, "กลับไปรายการจัดบริการ"],
    ["/app/patients?page=2", "กลับไปรายชื่อผู้ป่วย"],
    ["/app/patients/assigned", "กลับไปผู้ป่วยที่ดูแล"],
    [`${patient}?tab=history`, "กลับไปรายละเอียดผู้ป่วย"],
    [rounds, "กลับไปการจัดบริการรายครั้ง"],
    [program, "กลับไปรายละเอียดโปรแกรม"],
    ["/app?hospitalId=H", "กลับไปหน้าหลัก"],
    ["/app/appointments?tab=past", "กลับไปรายการนัดหมาย"],
    ["/app/patients/service-requests", "กลับไปคำขอรับบริการ"],
    ["/app/hospitals/reporting?view=programs", "กลับไปรายงานโรงพยาบาล"],
    [`/app/workforce/osm/${patientId}?page=2`, "กลับไปข้อมูล อสม."],
    [`/app/users/patient/${patientId}`, "กลับไปรายละเอียดผู้ใช้"],
    [`${rounds}/12?step=PAM`, "กลับไปครั้งที่ 12"],
    [`${patient}/baseline`, "กลับไปข้อมูลตั้งต้น"],
    [`${patient}/profile`, "กลับไปข้อมูลสำหรับโรงพยาบาล"],
    [`${patient}/appointments`, "กลับไปประวัตินัดหมาย"],
    [`${patient}/goals`, "กลับไปประวัติแผนสุขภาพ"],
    [`${patient}/followups`, "กลับไปประวัติการติดตามผล"],
    [`${patient}/screenings`, "กลับไปประวัติการประเมิน"],
    [`${program}/goals`, "กลับไปประวัติแผนสุขภาพ"],
    [`${program}/followups?cursor=c`, "กลับไปประวัติการติดตามผล"],
    ["/app/personal", "กลับไปหน้าหลัก"],
    ["/app/personal/care?tab=followups", "กลับไปบริการ"],
    ["/app/personal/health", "กลับไปข้อมูลสุขภาพ"],
    ["/app/personal/appointments?subject=me&tab=history", "กลับไปนัดหมาย"],
    [`/app/personal/appointments/${patientId}?page=2`, "กลับไปนัดหมาย"],
    ["/app/personal/services", "กลับไปขอรับบริการ"],
    [`${ownCare}?programPage=2`, "กลับไปประวัติการรับบริการ"],
    [ownProgram, "กลับไปโปรแกรม"],
    [ownRounds, "กลับไปการรับบริการรายครั้ง"],
    [`/app/family/members/${patientId}`, "กลับไปสรุปสุขภาพ"],
  ])("names %s", (opener, label) => {
    expect(resolveBackTarget(opener, { fallbackHref: "/app/more", fallbackLabel: "?" })).toEqual({ href: opener, label });
  });

  it("keeps the network list's meaning for a network read, opened from it or not", () => {
    const fallback = patientListBackFallback(list, true);
    expect(fallback.fallbackLabel).toBe("กลับไปรายชื่อผู้ป่วยของลูกข่าย");
    expect(resolveBackTarget("/app/patients?page=2", fallback)).toEqual({ href: "/app/patients?page=2", label: fallback.fallbackLabel });
    expect(patientListBackFallback(list, false).fallbackLabel).toBe("กลับไปรายชื่อผู้ป่วย");
    expect(patientListBackFallback("/app/patients/assigned", false).fallbackLabel).toBe("กลับไปผู้ป่วยที่ดูแล");
  });
});
