// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";

import ApplicationPage from "./page";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { scheduleCurrentLineAccountReconciliation } from "@/modules/line/transport/line-reconciliation-scheduler";
import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { listActorHospitalWorkspaces } from "@/modules/auth/services/actor-workspace-service";
import { listHospitalWorkContent } from "@/modules/hospital-content/services/hospital-content-work-query-service";
import { listHospitalOwnerInvitationsForActor } from "@/modules/hospital-service-areas/services/child-facility-service";
import { listMyUpcomingOsmVisits, type WorkAppointmentListItem } from "@/modules/appointments/services/work-appointment-query-service";
import { getPendingActions } from "@/modules/pending-actions/services/pending-action-service";
import { ForbiddenError, InfrastructureError } from "@/shared/errors/application-error";

const { mockedRedirect } = vi.hoisted(() => ({ mockedRedirect: vi.fn() }));

vi.mock("next/server", () => ({ connection: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({ redirect: mockedRedirect, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: vi.fn(),
}));
vi.mock("@/modules/auth/services/actor-workspace-service", () => ({
  listActorHospitalWorkspaces: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/modules/appointments/services/work-appointment-query-service", () => ({
  countWorkAppointmentsAwaitingMyAcceptance: vi.fn().mockResolvedValue(0),
  listMyUpcomingOsmVisits: vi.fn(),
}));
vi.mock("@/modules/pending-actions/services/pending-action-service", () => ({
  getPendingActions: vi.fn(),
}));

vi.mock("@/modules/hospital-content/services/hospital-content-work-query-service", () => ({
  listHospitalWorkContent: vi.fn(),
}));

vi.mock("@/modules/hospital-service-areas/services/child-facility-service", () => ({
  listHospitalOwnerInvitationsForActor: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/modules/hospital-service-areas/transport/server-actions", () => ({
  acceptChildOwnerInvitationAction: vi.fn(),
  declineChildOwnerInvitationAction: vi.fn(),
}));

vi.mock("@/modules/line/transport/line-reconciliation-scheduler", () => ({
  scheduleCurrentLineAccountReconciliation: vi.fn().mockResolvedValue(undefined),
}));

const patientActor: ActorContext = {
  userId: "22222222-2222-4222-8222-222222222222",
  personId: "33333333-3333-4333-8333-333333333333",
  roles: [Role.PATIENT],
  hospitalMemberships: [],
  osmHospitalRelationships: [],
};

describe("application home workspace routing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getProtectedApplicationActor).mockResolvedValue(patientActor);
    vi.mocked(listActorHospitalWorkspaces).mockResolvedValue([]);
    vi.mocked(listHospitalWorkContent).mockResolvedValue({ items: [], nextCursor: null });
    vi.mocked(getPendingActions).mockResolvedValue({ status: "READY", checkedAt: 1, indicators: [] });
    vi.mocked(listMyUpcomingOsmVisits).mockResolvedValue({ items: [], totalCount: 0 });
    mockedRedirect.mockImplementation((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    });
  });

  it("sends a Patient-only account to Personal Home", async () => {
    await expect(ApplicationPage()).rejects.toThrow("NEXT_REDIRECT:/app/personal");
    expect(mockedRedirect).toHaveBeenCalledWith("/app/personal");
    expect(scheduleCurrentLineAccountReconciliation).not.toHaveBeenCalled();
  });

  it("keeps a Patient-only account with a pending Child OWNER invitation on this page to answer it (ADR-0018)", async () => {
    vi.mocked(listHospitalOwnerInvitationsForActor).mockResolvedValueOnce([{
      kind: "CHILD",
      membershipId: "44444444-4444-4444-8444-444444444444",
      hospital: { id: "55555555-5555-4555-8555-555555555555", hospitalCode: "H-ABCDEF", name: "รพ.สต.บ้านใหม่" },
      parent: { id: "66666666-6666-4666-8666-666666666666", hospitalCode: "PARENT", name: "โรงพยาบาลแม่ข่าย" },
      invitedAt: new Date("2026-10-21T00:00:00.000Z"),
    }]);

    const markup = renderToStaticMarkup(await ApplicationPage());

    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(markup).toContain("คำเชิญเป็นผู้ดูแล รพ.สต.บ้านใหม่");
    expect(markup).toContain("จาก โรงพยาบาลแม่ข่าย (แม่ข่าย)");
    expect(markup).toContain("ตอบรับ");
    expect(markup).toContain("ปฏิเสธ");
  });

  it("names the Parent Hospital and platform ADMIN on an ADMIN Parent OWNER invitation (ADR-0024)", async () => {
    vi.mocked(listHospitalOwnerInvitationsForActor).mockResolvedValueOnce([{
      kind: "PARENT",
      membershipId: "77777777-7777-4777-8777-777777777777",
      hospital: { id: "88888888-8888-4888-8888-888888888888", hospitalCode: "H-PARENT", name: "โรงพยาบาลชุมชนใหม่" },
      invitedAt: new Date("2026-10-31T00:00:00.000Z"),
    }]);

    const markup = renderToStaticMarkup(await ApplicationPage());

    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(markup).toContain("คำเชิญเป็นผู้ดูแล โรงพยาบาลชุมชนใหม่");
    expect(markup).toContain("จาก ผู้ดูแลระบบ DEMI</p>");
    expect(markup).not.toContain("H-PARENT");
    expect(markup).toContain("คุณจะเป็นแอดมินโรงพยาบาลนี้");
    expect(markup).not.toContain("(แม่ข่าย)");
  });

  it("keeps a multi-role Patient and OSM on the Work home by default", async () => {
    vi.mocked(getProtectedApplicationActor).mockResolvedValue({
      ...patientActor,
      roles: [Role.OSM, Role.PATIENT],
      osmHospitalRelationships: [
        {
          hospitalId: "44444444-4444-4444-8444-444444444444",
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
    });

    const page = await ApplicationPage();

    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(getProtectedApplicationActor).toHaveBeenCalledOnce();
    expect(page).toBeDefined();
  });
  async function renderHome(actor: ActorContext, status: HospitalStatus = HospitalStatus.ACTIVE, query: Record<string, string> = {}): Promise<string> {
    vi.mocked(getProtectedApplicationActor).mockResolvedValue(actor);
    vi.mocked(listActorHospitalWorkspaces).mockResolvedValue(
      [...new Set([...actor.hospitalMemberships, ...actor.osmHospitalRelationships].map(({ hospitalId }) => hospitalId))].map((hospitalId) => ({ hospitalId, hospitalName: `โรงพยาบาล ${hospitalId}`, hospitalCode: hospitalId, hospitalStatus: status, network: { hospitalId, name: `โรงพยาบาล ${hospitalId}` }, networkRole: null, hasActiveDirectChildren: false })),
    );
    return renderToStaticMarkup(await ApplicationPage({ searchParams: Promise.resolve(query) }));
  }

  /** Markup of one `<section aria-labelledby=...>` (home sections do not nest). */
  function section(html: string, headingId: string): string {
    const start = html.indexOf(`<section aria-labelledby="${headingId}"`);
    return start === -1 ? "" : html.slice(start, html.indexOf("</section>", start));
  }

  const hospitalId = "44444444-4444-4444-8444-444444444444";
  function staff(membershipType: MembershipType, roles: readonly Role[] = [Role.HOSPITAL]): ActorContext {
    return { ...patientActor, roles, hospitalMemberships: [{ hospitalId, membershipType, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] };
  }

  async function renderOwnerHomeWithQueue(): Promise<string> {
    vi.mocked(getPendingActions).mockResolvedValueOnce({
      status: "READY",
      checkedAt: 1,
      indicators: [{
        count: 12,
        href: "/app/patients/service-requests?group=PENDING",
        label: "คำขอรับบริการรอพิจารณา",
        navigationHref: "/app/patients/service-requests",
      }],
    });
    const actor = staff(MembershipType.OWNER);
    return renderHome({
      ...actor,
      hospitalMemberships: [...actor.hospitalMemberships, {
        hospitalId: "55555555-5555-4555-8555-555555555555",
        membershipType: MembershipType.OWNER,
        profession: Profession.NURSE,
        status: MembershipStatus.SUSPENDED,
        hospitalStatus: HospitalStatus.ACTIVE,
      }],
    });
  }

  it("renders desktop work sections and the mobile menu with one copy of each shared section", async () => {
    const html = await renderOwnerHomeWithQueue();

    expect(getPendingActions).toHaveBeenCalledExactlyOnceWith();
    const pendingAt = html.indexOf('<section aria-labelledby="work-home-pending-heading"');
    const toolsAt = html.indexOf('<section aria-labelledby="work-home-tools-heading"');
    expect(pendingAt).toBeGreaterThan(-1);
    expect(toolsAt).toBeGreaterThan(pendingAt);
    expect(section(html, "work-home-menu-heading")).not.toBe("");
    expect(section(html, "work-home-pending-heading")).toContain('href="/app/patients/service-requests?group=PENDING"');
    expect(section(html, "work-home-heading")).not.toContain("รายการ</span>");
    expect(html.match(/<h1\b/g)).toHaveLength(1);
    for (const heading of ["shared", "news", "unavailable"]) {
      expect(html.match(new RegExp(`id="work-home-${heading}-heading"`, "g"))).toHaveLength(1);
    }
    expect(html.match(/<details\b/g)).toHaveLength(1);
    expect(html.match(/เครื่องมือแสดงตามสิทธิ์ของคุณในโรงพยาบาลนี้/g)).toHaveLength(1);
  });

  describe("layout contract — DESIGN.md UI-3 / WORK-HOME-A Work Home breakpoints", () => {
    it("shows the queue and tools from lg, the icon menu below lg, and news in the right column", async () => {
      const html = await renderOwnerHomeWithQueue();

      expect(html).toContain('<div class="hidden lg:block"><section aria-labelledby="work-home-pending-heading"');
      expect(html).toContain('<div class="mt-8 hidden lg:block"><section aria-labelledby="work-home-tools-heading"');
      expect(html).toContain('class="contents lg:block lg:min-w-0 lg:@container/home-main"');
      const tools = section(html, "work-home-tools-heading");
      expect(tools).toContain("@2xl/home-main:grid-cols-2");
      expect(tools).not.toMatch(/\/workspace:grid-cols-|grid-cols-3/);
      expect(html).toContain("lg:@4xl/workspace:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]");
      expect(section(html, "work-home-news-heading")).toContain("lg:@4xl/workspace:col-start-2");
      expect(html).toContain('<div class="lg:hidden"><section aria-labelledby="work-home-menu-heading"');
    });
  });

  it("shows the unavailable queue without reporting an empty queue or blocking the other sections", async () => {
    vi.mocked(getPendingActions).mockResolvedValueOnce({ status: "UNAVAILABLE", checkedAt: 1 });
    const html = await renderHome(staff(MembershipType.OWNER));

    expect(section(html, "work-home-pending-heading")).toContain("ยังตรวจสอบงานที่รอดำเนินการไม่ได้ ลองโหลดหน้าใหม่อีกครั้ง");
    expect(section(html, "work-home-pending-heading")).not.toContain("ไม่มีงานรอดำเนินการในตอนนี้");
    expect(section(html, "work-home-tools-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
    expect(section(html, "work-home-news-heading")).toContain("ข่าวสารทีมงาน");
  });

  it("propagates authorization failures from the pending-actions loader", async () => {
    const error = new ForbiddenError();
    vi.mocked(getPendingActions).mockRejectedValueOnce(error);
    await expect(renderHome(staff(MembershipType.OWNER))).rejects.toBe(error);
  });

  it("prioritizes patient care and keeps direct administration for OWNER", async () => {
    const type = MembershipType.OWNER;
    const html = await renderHome(staff(type));
    expect(html).toContain(`/app/patients?hospitalId=${hospitalId}`);
    expect(html.indexOf(`/app/patients?hospitalId=${hospitalId}`)).toBeLessThan(html.indexOf("ข้อมูลบัญชีและสิทธิ์"));
    for (const path of ["/app/hospitals/reporting", "/app/users", "/app/hospitals/knowledge"]) {
      expect(section(html, "work-home-menu-heading")).toContain(`href="${path}?hospitalId=${hospitalId}"`);
    }
    expect(html).toContain('href="/app/patients/service-requests"');
    expect(html).not.toContain('/app/patients/access-requests');
    expect(html).toContain("ไม่จำกัดเฉพาะโรงพยาบาลที่เลือก");
    expect(section(html, "work-home-menu-heading")).toContain('href="/app/more"');
    expect(html).not.toContain("สมาชิกเพิ่มและดูแลการเปิดใช้งานบัญชี อสม. ได้เท่านั้น");
    expect(html).toContain("เครื่องมือแสดงตามสิทธิ์ของคุณในโรงพยาบาลนี้");
    // The patient directory remains the primary care action; the grid follows navigation order.
    expect(section(html, "work-home-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
    expect(html).not.toContain('href="/app/patients/activation"');
    expect(html).not.toContain('href="/app/patients/service-catalog"');
    // Overflowed administration actions remain on the shared More destination.
    expect(section(html, "work-home-menu-heading")).toContain('href="/app/more"');
    expect(html).not.toContain("จัดการ อสม. · สิทธิ์สมาชิกโดยตรง");
    expect(scheduleCurrentLineAccountReconciliation).toHaveBeenCalledOnce();
    expect(html).not.toMatch(/งานถัดไป|งานค้าง|วันนี้|เปอร์เซ็นต์/);
    expect(html).toContain("focus-visible:ring-focus-ring");
    expect(html).toContain('aria-labelledby="work-home-menu-heading"');
    // Cross-hospital actions are rows outside the Hospital grid.
    const grid = section(html, "work-home-menu-heading");
    for (const shared of ["/app/patients/service-requests", "/app/patients/access-requests"]) {
      expect(grid).not.toContain(shared);
    }
    expect(section(html, "work-home-shared-heading")).toContain('href="/app/patients/service-requests"');
    expect(html).toContain("การเลือกโรงพยาบาลไม่เพิ่มสิทธิ์ให้บัญชี");
  });

  // ADR-0026: a MEMBER has the OWNER's operational work (reports, request review); import, activation,
  // workforce, catalog and other administration stay OWNER-only.
  it("shows a MEMBER patient care, reports and request review, without OWNER administration", async () => {
    const html = await renderHome(staff(MembershipType.MEMBER));
    expect(section(html, "work-home-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
    expect(section(html, "work-home-menu-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
    for (const ownerOnly of ["/app/patients/provision", "/app/patients/activation", "/app/workforce", "/app/users", "/app/patients/access-requests", "/app/patients/service-catalog", "/app/hospitals/settings", "/app/hospitals/knowledge"]) {
      expect(html).not.toContain(ownerOnly);
    }
    expect(section(html, "work-home-menu-heading")).toContain(`href="/app/hospitals/reporting?hospitalId=${hospitalId}"`);
    expect(section(html, "work-home-shared-heading")).toContain('href="/app/patients/service-requests"');
    expect(html).not.toContain("จัดการ อสม. · สิทธิ์สมาชิกโดยตรง");
    expect(html).toContain("การเลือกโรงพยาบาลไม่เพิ่มสิทธิ์ให้บัญชี");
  });

  it("shows the appointment hub and assigned care without general directory or bulk import", async () => {
    const html = await renderHome({ ...patientActor, roles: [Role.OSM], osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] });
    expect(html).toContain(`href="/app/appointments?hospitalId=${hospitalId}"`);
    expect(html).not.toContain("/app/patients/provision");
    expect(section(html, "work-home-heading")).toContain(`href="/app/appointments?hospitalId=${hospitalId}&amp;assignedToMe=1"`);
    const grid = section(html, "work-home-menu-heading");
    expect(grid).toContain(`href="/app/services?hospitalId=${hospitalId}"`);
    // CT-3 / OSM-SCREENING-IN-ROUND1: no follow-up or screening task tile; screening is in round 1 of จัดบริการ.
    expect(grid).not.toContain("task=followup");
    expect(grid).not.toContain("task=screening");
    expect(html).not.toContain(`/app/patients?hospitalId=${hospitalId}`);
    expect(html).not.toContain("นำเข้าผู้ป่วย");
    expect(html).not.toContain("/app/workforce");
    expect(html).not.toContain("/app/personal");
  });

  describe("นัดเยี่ยมของฉัน (อสม.)", () => {
    const osmActor = (roles: readonly Role[] = [Role.OSM]): ActorContext => ({
      ...patientActor, roles: [...roles], osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
    });
    const visit = (index: number, overrides: Partial<WorkAppointmentListItem> = {}): WorkAppointmentListItem => ({
      appointmentId: `appointment-${index}`, relationshipId: `relationship-${index}`, scheduledAt: new Date("2026-12-28T02:00:00.000Z"), durationMinutes: null,
      type: "FOLLOW_UP", serviceCode: "FOLLOW_UP", locationType: "HOME_VISIT", status: "SCHEDULED", patientDisplayName: `ผู้ป่วย ${index}`, hospitalName: "โรงพยาบาล",
      responsibleDisplayName: null, responsibleProfession: null, osmAtCreationDisplayName: null, assignedOsmDisplayName: "อสม.", appointer: { displayName: "หมอ", role: "DOCTOR" },
      pendingRequestBadges: { reschedule: false, staleReschedule: false, cancellation: false }, hasUnassignedOsm: false, source: "HOSPITAL", isOneOffVisit: false,
      canAcceptAssignment: false, isMyVisit: true, osmAcceptanceStatus: "ACCEPTED", ...overrides,
    });
    const headingId = "work-home-my-visits-heading";

    it("lists the visits before the tools with date, place, acceptance and a link to the whole filtered list", async () => {
      vi.mocked(listMyUpcomingOsmVisits).mockResolvedValue({
        items: [visit(1, { osmAcceptanceStatus: "WAITING" }), visit(2, { osmAcceptanceStatus: "RESCHEDULE_REQUESTED", locationType: null }), visit(3)], totalCount: 7,
      });
      const html = await renderHome(osmActor());
      const visits = section(html, headingId);

      expect(listMyUpcomingOsmVisits).toHaveBeenCalledExactlyOnceWith(osmActor(), { hospitalId });
      expect(visits.match(/<li>/gu)).toHaveLength(3);
      for (const text of ["นัดเยี่ยมของฉัน", "28 ธ.ค. 2569 09:00", "ติดตาม · ", "ไม่ระบุสถานที่", "รอคุณตอบรับ", "คุณขอเลื่อนนัด", "คุณตอบรับแล้ว", "ดูทั้งหมด (7)"]) expect(visits.replaceAll("<!-- -->", "")).toContain(text);
      expect(visits.replaceAll("<!-- -->", "")).not.toContain("ติดตาม · ติดตาม");
      expect(visits).toContain('href="/app/patients/relationship-1/appointments/appointment-1"');
      expect(visits).toContain(`href="/app/appointments?hospitalId=${hospitalId}&amp;assignedToMe=1"`);
      const at = html.indexOf(`aria-labelledby="${headingId}"`);
      expect(at).toBeGreaterThan(html.indexOf('aria-labelledby="work-home-pending-heading"'));
      expect(at).toBeLessThan(html.indexOf('aria-labelledby="work-home-tools-heading"'));
      expect(at).toBeLessThan(html.indexOf('aria-labelledby="work-home-menu-heading"'));
    });

    it("says there is no visit, and keeps a load failure inside the section", async () => {
      const empty = section(await renderHome(osmActor()), headingId);
      expect(empty).toContain("ยังไม่มีนัดที่คุณต้องไป");
      expect(empty).toContain(`href="/app/appointments?hospitalId=${hospitalId}"`);
      expect(empty).not.toContain("assignedToMe");

      vi.mocked(listMyUpcomingOsmVisits).mockRejectedValue(new InfrastructureError("down"));
      const html = await renderHome(osmActor());
      expect(section(html, headingId)).toContain("โหลดนัดเยี่ยมไม่สำเร็จ");
      expect(section(html, "work-home-menu-heading")).toContain("/app/services");

      vi.mocked(listMyUpcomingOsmVisits).mockRejectedValue(new ForbiddenError());
      await expect(renderHome(osmActor())).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("links to the อสม.'s own patient appointments only with a Personal workspace", async () => {
      const html = await renderHome(osmActor([Role.OSM, Role.PATIENT]));
      expect(html).toContain("นัดของฉันในฐานะผู้ป่วย");
      expect(html).toContain('href="/app/personal/appointments"');
      expect(await renderHome(osmActor())).not.toContain("/app/personal/appointments");
    });

    it("loads no patient-self data on Work Home", () => {
      for (const file of ["app/app/page.tsx", "app/app/work-home-my-visits.tsx"]) {
        expect(readFileSync(file, "utf8")).not.toContain("@/modules/patient-self");
      }
    });

    it("starts an อสม. from their visits and leaves staff Work Home unchanged", async () => {
      const hero = section(await renderHome(osmActor()), "work-home-heading");
      expect(hero).toContain("นัดที่คุณเป็น อสม. ผู้รับผิดชอบ");

      vi.mocked(listMyUpcomingOsmVisits).mockClear();
      const staffHome = await renderHome(staff(MembershipType.MEMBER, [Role.HOSPITAL, Role.PATIENT]));
      expect(listMyUpcomingOsmVisits).not.toHaveBeenCalled();
      expect(staffHome).not.toContain("นัดเยี่ยมของฉัน");
      expect(staffHome).not.toContain("นัดของฉันในฐานะผู้ป่วย");
      expect(section(staffHome, "work-home-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
    });

    it("layout contract — shows the section on every breakpoint", async () => {
      const root = new DOMParser().parseFromString(await renderHome(osmActor()), "text/html");
      expect(root.getElementById(headingId)).not.toBeNull();
      for (let node = root.getElementById(headingId); node; node = node.parentElement) {
        expect([...node.classList].filter((name) => /^(?:(?:max-)?(?:sm|md|lg|xl):)?hidden$/u.test(name))).toEqual([]);
      }
    });
  });

  it.each([Role.OSM, Role.HOSPITAL])("keeps Work and Personal distinct for %s + Patient", async (role) => {
    const html = await renderHome(role === Role.HOSPITAL ? staff(MembershipType.MEMBER, [role, Role.PATIENT]) : { ...patientActor, roles: [role, Role.PATIENT] });
    expect(mockedRedirect).not.toHaveBeenCalled();
    expect(html).toContain('href="/app/personal"');
    expect(html).toContain("หน้านี้เป็นพื้นที่ทำงาน");
  });

  it("makes governance the first operational area for ADMIN without patient access", async () => {
    const html = await renderHome({ ...patientActor, roles: [Role.ADMIN] });
    expect(html).toContain('href="/app/admin/reporting"');
    expect(html).toContain('href="/app/admin/hospitals"');
    expect(html).toContain('href="/app/admin/hospital-onboarding"');
    expect(html).toContain("ระบบ DEMI ทั้งหมด");
    expect(section(html, "work-home-heading")).toContain('href="/app/admin/reporting"');
    expect(section(html, "work-home-menu-heading")).toContain('href="/app/admin/hospital-onboarding"');
    expect(html).not.toContain('/app/patients');
    expect(html).not.toContain('id="work-home-news-heading"');
    expect(html).not.toContain('id="work-home-shared-heading"');
    expect(listHospitalWorkContent).not.toHaveBeenCalled();
    expect(html.indexOf('href="/app/admin/reporting"')).toBeLessThan(html.indexOf("ข้อมูลบัญชีและสิทธิ์"));
  });

  describe("hero workspace artwork (Phase VI.7)", () => {
    const heroImages = (html: string): string[] =>
      Array.from(section(html, "work-home-heading").matchAll(/<img [^>]*src="([^"]+)"/gu), (match) => match[1] ?? "");

    it("shows the Hospital workspace for a Hospital Member, Owner and Patient + Member", async () => {
      for (const actor of [staff(MembershipType.MEMBER), staff(MembershipType.OWNER), staff(MembershipType.MEMBER, [Role.PATIENT, Role.HOSPITAL])]) {
        const html = await renderHome(actor);
        const hero = section(html, "work-home-heading");
        expect(heroImages(html)).toEqual(["/assets/artwork/hospital-workspace.svg"]);
        expect(hero).toMatch(/<img alt="" aria-hidden="true"/u);
        expect(hero.match(/<h1 /gu)).toHaveLength(1);
      }
    });

    it("shows the OSM workspace for an OSM and a Patient + OSM", async () => {
      for (const roles of [[Role.OSM], [Role.PATIENT, Role.OSM]]) {
        const html = await renderHome({ ...patientActor, roles, osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] });
        expect(heroImages(html)).toEqual(["/assets/artwork/osm-workspace.svg"]);
      }
    });

    it("stays neutral for a restricted workspace and keeps Platform governance unchanged", async () => {
      const restricted = await renderHome({ ...patientActor, roles: [Role.OSM], osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.SUSPENDED, hospitalStatus: HospitalStatus.ACTIVE }] });
      expect(heroImages(restricted)).toEqual(["/assets/artwork/workspace-entry.svg"]);
      for (const roles of [[Role.ADMIN], [Role.PATIENT, Role.ADMIN]]) {
        const governance = section(await renderHome({ ...patientActor, roles }), "work-home-heading");
        expect(governance).not.toContain("<img");
        expect(governance).toContain("ระบบ DEMI ทั้งหมด");
      }
    });
  });

  it("renders a truthful empty state for unassociated OSM", async () => {
    const html = await renderHome({ ...patientActor, roles: [Role.OSM] });
    expect(html).toContain("ยังไม่มีการดำเนินงานที่พร้อมใช้งาน");
    expect(html).not.toContain('/app/patients');
  });

  it("marks a suspended association without exposing active operations", async () => {
    const html = await renderHome({ ...patientActor, roles: [Role.OSM], osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.SUSPENDED, hospitalStatus: HospitalStatus.ACTIVE }] });
    expect(html).toContain("พักสิทธิ์ชั่วคราว");
    expect(html).toContain("ยังไม่มีการดำเนินงานที่พร้อมใช้งาน");
    expect(html).not.toContain('/app/patients');
  });

  it.each([HospitalStatus.SUSPENDED, HospitalStatus.PENDING_VERIFICATION])("marks %s hospitals without active operations", async (status) => {
    const actor = staff(MembershipType.OWNER);
    const html = await renderHome({ ...actor, hospitalMemberships: actor.hospitalMemberships.map((item) => ({ ...item, hospitalStatus: status })) }, status);
    expect(html).toContain(status === HospitalStatus.SUSPENDED ? "โรงพยาบาลถูกระงับ" : "โรงพยาบาลยังไม่เปิดใช้งาน");
    expect(html).not.toContain('/app/patients');
    expect(html).not.toContain('/app/workforce');
  });

  it("shows shared requests once while keeping multiple Hospital contexts distinct", async () => {
    const actor = staff(MembershipType.OWNER);
    const secondId = "55555555-5555-4555-8555-555555555555";
    const html = await renderHome({ ...actor, hospitalMemberships: [...actor.hospitalMemberships, { hospitalId: secondId, membershipType: MembershipType.OWNER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] });
    expect(html.match(/href="\/app\/patients\/service-requests"/g)).toHaveLength(1);
    expect(html).not.toContain('/app/patients/access-requests');
    expect(html).not.toContain('href="/app/patients/service-catalog"');
    // The grid shows only the selected (default: first) Hospital; the other is a chip option.
    expect(html).toContain(`/app/patients?hospitalId=${hospitalId}`);
    expect(html).not.toContain(`/app/patients?hospitalId=${secondId}`);
    expect(html).toContain('id="work-home-hospital"');
    expect(html).toContain('name="hospitalId"');
    expect(html).toContain(`value="${secondId}"`);
    expect(html).not.toContain('href="/app/patients/service-catalog?hospitalId=');
    expect(html).not.toContain('href="/app/patients/access-requests?hospitalId=');
    expect(html).not.toContain('href="/app/patients/service-requests?hospitalId=');
    expect(html.indexOf('id="work-home-menu-heading"')).toBeLessThan(html.indexOf('id="work-home-shared-heading"'));
    expect(html).not.toContain("บริหารบุคลากรโรงพยาบาลนี้</summary>");

    vi.mocked(listHospitalWorkContent).mockClear();
    const second = await renderHome({ ...actor, hospitalMemberships: [...actor.hospitalMemberships, { hospitalId: secondId, membershipType: MembershipType.OWNER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] }, HospitalStatus.ACTIVE, { hospitalId: secondId });
    expect(second).toContain(`/app/patients?hospitalId=${secondId}`);
    expect(section(second, "work-home-menu-heading")).toContain('href="/app/more"');
    expect(second).not.toContain(`/app/patients?hospitalId=${hospitalId}`);
    expect(second).toContain(`value="${secondId}" selected=""`);
    expect(second.match(/href="\/app\/patients\/service-requests"/g)).toHaveLength(1);
    expect(listHospitalWorkContent).toHaveBeenCalledWith(expect.anything(), { hospitalId: secondId, limit: 3 });
  });

  describe("STAFF-04 responsibility-area selector (ADR-0013 §2)", () => {
    const parentId = "66666666-6666-4666-8666-666666666666";
    const childId = "77777777-7777-4777-8777-777777777777";
    const otherChildId = "88888888-8888-4888-8888-888888888888";
    const membership = (id: string, membershipType = MembershipType.MEMBER, status: MembershipStatus = MembershipStatus.ACTIVE) => ({
      hospitalId: id, membershipType, profession: Profession.NURSE, status, hospitalStatus: HospitalStatus.ACTIVE,
    });
    function mockWorkspaces(entries: readonly { id: string; name: string; network: { hospitalId: string; name: string } }[]): void {
      vi.mocked(listActorHospitalWorkspaces).mockResolvedValue(entries.map(({ id, name, network }) => ({
        hospitalId: id, hospitalName: name, hospitalCode: id, hospitalStatus: HospitalStatus.ACTIVE, network, networkRole: null, hasActiveDirectChildren: false,
      })));
    }
    const parentNetwork = { hospitalId: parentId, name: "รพ.แม่ข่ายสังเคราะห์" };

    it("groups direct work contexts under their parent network", async () => {
      const actor: ActorContext = { ...patientActor, roles: [Role.HOSPITAL, Role.OSM], hospitalMemberships: [membership(childId)], osmHospitalRelationships: [{ hospitalId: otherChildId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] };
      vi.mocked(getProtectedApplicationActor).mockResolvedValue(actor);
      mockWorkspaces([
        { id: childId, name: "รพ.สต.ลูกข่ายหนึ่ง", network: parentNetwork },
        { id: otherChildId, name: "รพ.สต.ลูกข่ายสอง", network: parentNetwork },
      ]);
      const html = renderToStaticMarkup(await ApplicationPage());
      expect(html.match(/<optgroup label="เครือข่าย รพ\.แม่ข่ายสังเคราะห์">/g)).toHaveLength(1);
      expect(html).toContain(`value="${childId}"`);
      expect(html).toContain(`value="${otherChildId}"`);
    });

    it("never lists a Child for a Parent-only member and excludes inactive direct relationships", async () => {
      const actor: ActorContext = { ...patientActor, roles: [Role.HOSPITAL], hospitalMemberships: [membership(parentId), membership(otherChildId, MembershipType.MEMBER, MembershipStatus.SUSPENDED)] };
      vi.mocked(getProtectedApplicationActor).mockResolvedValue(actor);
      mockWorkspaces([
        { id: parentId, name: "รพ.แม่ข่ายสังเคราะห์", network: parentNetwork },
        { id: otherChildId, name: "รพ.สต.ลูกข่ายสอง", network: parentNetwork },
      ]);
      const html = renderToStaticMarkup(await ApplicationPage());
      // One active direct context only: the selector stays hidden, as for any single-Hospital user.
      expect(html).not.toContain('id="work-home-hospital"');
      expect(html).not.toContain(childId);
      expect(html).not.toContain(`hospitalId=${otherChildId}`);
    });

    it("keeps the single-Hospital home unchanged (no selector)", async () => {
      const html = await renderHome(staff(MembershipType.OWNER));
      expect(html).not.toContain('id="work-home-hospital"');
      expect(html).toContain(`/app/patients?hospitalId=${hospitalId}`);
    });
  });

  describe("UI-3 Hospital selection and team news", () => {
    const secondId = "55555555-5555-4555-8555-555555555555";
    const parentId = "66666666-6666-4666-8666-666666666666";
    const childId = "77777777-7777-4777-8777-777777777777";
    const member = (id: string, status: MembershipStatus = MembershipStatus.ACTIVE) => ({
      hospitalId: id, membershipType: MembershipType.MEMBER, profession: Profession.NURSE, status, hospitalStatus: HospitalStatus.ACTIVE,
    });
    const forgedActor: ActorContext = {
      ...patientActor,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [member(hospitalId), member(parentId), member(secondId, MembershipStatus.SUSPENDED)],
    };

    function mockForgedWorkspaces(): void {
      vi.mocked(getProtectedApplicationActor).mockResolvedValue(forgedActor);
      vi.mocked(listActorHospitalWorkspaces).mockResolvedValue([hospitalId, parentId, secondId, childId].map((id) => ({
        hospitalId: id,
        hospitalName: `โรงพยาบาล ${id.slice(0, 4)}`,
        hospitalCode: id,
        hospitalStatus: HospitalStatus.ACTIVE,
        network: id === childId ? { hospitalId: parentId, name: "เครือข่ายแม่ข่าย" } : { hospitalId: id, name: `เครือข่าย ${id.slice(0, 4)}` },
        networkRole: null, hasActiveDirectChildren: false,
      })));
    }

    it.each([
      ["a Hospital without any relationship", "99999999-9999-4999-8999-999999999999"],
      ["a Child reached only through a Parent membership", childId],
      ["an inactive direct membership", secondId],
      ["a repeated parameter", [parentId, parentId]],
    ])("falls back to the default Hospital for a forged hospitalId: %s", async (_label, forged) => {
      mockForgedWorkspaces();
      const html = renderToStaticMarkup(await ApplicationPage({ searchParams: Promise.resolve({ hospitalId: forged }) }));

      // The default is the first candidate in network order (เครือข่าย 4444 before เครือข่าย 6666).
      expect(html).toContain(`value="${hospitalId}" selected=""`);
      expect(section(html, "work-home-menu-heading")).toContain(`/app/patients?hospitalId=${hospitalId}`);
      expect(html).not.toContain(`hospitalId=${childId}`);
      expect(html).not.toContain(`hospitalId=${secondId}`);
      expect(listHospitalWorkContent).toHaveBeenCalledWith(forgedActor, { hospitalId, limit: 3 });
    });

    it("selects a valid direct work area and lists the other non-selectable Hospitals with status only", async () => {
      mockForgedWorkspaces();
      const html = renderToStaticMarkup(await ApplicationPage({ searchParams: Promise.resolve({ hospitalId: parentId.toUpperCase() }) }));

      expect(html).toContain(`value="${parentId}" selected=""`);
      expect(section(html, "work-home-menu-heading")).toContain(`/app/patients?hospitalId=${parentId}`);
      expect(section(html, "work-home-menu-heading")).not.toContain(`/app/patients?hospitalId=${hospitalId}`);
      const unavailable = section(html, "work-home-unavailable-heading");
      expect(unavailable).toContain("โรงพยาบาล 5555");
      expect(unavailable).toContain("เจ้าหน้าที่โรงพยาบาล (พักสิทธิ์ชั่วคราว)");
      expect(unavailable).not.toContain("href=");
      expect(listHospitalWorkContent).toHaveBeenCalledWith(forgedActor, { hospitalId: parentId, limit: 3 });
    });

    it("shows the latest team news of the selected Hospital with a filtered 'ดูทั้งหมด' link", async () => {
      vi.mocked(listHospitalWorkContent).mockResolvedValue({
        items: [{ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: "ประชุมทีม <อสม.>", category: "NEWS", latestPublishedAt: "2026-10-19T03:00:00.000Z", imageIds: [], hospital: { hospitalCode: hospitalId, name: "โรงพยาบาลทดสอบ" } }],
        nextCursor: "next",
      });
      const html = await renderHome(staff(MembershipType.MEMBER));
      const news = section(html, "work-home-news-heading");

      expect(news).toContain('href="/app/hospitals/content/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"');
      expect(news).toContain("ประชุมทีม &lt;อสม.&gt;");
      expect(news).toContain(`href="/app/hospitals/content?hospitalId=${hospitalId}"`);
      expect(listHospitalWorkContent).toHaveBeenCalledWith(expect.anything(), { hospitalId, limit: 3 });
    });

    it("keeps an empty team news state and the workspace switch for OSM + Patient", async () => {
      const html = await renderHome({ ...patientActor, roles: [Role.OSM, Role.PATIENT], osmHospitalRelationships: [{ hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }] });

      expect(section(html, "work-home-news-heading")).toContain(`ยังไม่มีข่าวสารสำหรับทีมงานจากโรงพยาบาล ${hospitalId}`);
      expect(section(html, "work-home-heading")).toContain('href="/app/personal"');
      expect(section(html, "work-home-heading")).toContain(`href="/app/appointments?hospitalId=${hospitalId}&amp;assignedToMe=1"`);
    });

    it("stays usable at 320px: the Hospital select is labelled", async () => {
      const actor = staff(MembershipType.OWNER);
      const html = await renderHome({ ...actor, hospitalMemberships: [...actor.hospitalMemberships, { ...actor.hospitalMemberships[0]!, hospitalId: secondId }] });

      expect(html).toMatch(/<label[^>]*for="work-home-hospital"[^>]*>/u);
      expect(html).toMatch(/<select[^>]*id="work-home-hospital"/u);
    });

    describe("layout contract — DESIGN.md UI-4.1 mobile shortcut grid", () => {
      it("keeps a four-column wrapping grid and no fixed widths at 320px", async () => {
        const actor = staff(MembershipType.OWNER);
        const html = await renderHome({ ...actor, hospitalMemberships: [...actor.hospitalMemberships, { ...actor.hospitalMemberships[0]!, hospitalId: secondId }] });

        expect(section(html, "work-home-menu-heading")).toContain("grid min-w-0 grid-cols-4");
        expect(section(html, "work-home-menu-heading")).toContain("min-h-[2lh] line-clamp-2");
        expect(section(html, "work-home-menu-heading")).not.toContain("auto-rows-fr");
        expect(html).toContain('class="content-workspace min-w-0 break-words"');
        expect(html).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d+px\]/u);
      });
    });
  });

  describe("UI-3.1 review fixes", () => {
    const secondId = "55555555-5555-4555-8555-555555555555";
    const osmAt = (...ids: string[]): ActorContext => ({
      ...patientActor,
      roles: [Role.OSM, Role.PATIENT],
      osmHospitalRelationships: ids.map((id) => ({ hospitalId: id, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE })),
    });

    it("scopes OSM task tiles to the selected Hospital for a multi-Hospital OSM", async () => {
      const grid = section(await renderHome(osmAt(hospitalId, secondId), HospitalStatus.ACTIVE, { hospitalId: secondId }), "work-home-menu-heading");

      expect(grid).toContain(`href="/app/services?hospitalId=${secondId}"`);
      expect(grid).not.toContain(hospitalId);
    });

    it("uses the standard focus ring on every focusable hero element", async () => {
      const hero = section(await renderHome(osmAt(hospitalId, secondId)), "work-home-heading");

      expect(hero).toContain("<select");
      expect(hero).toContain('type="submit"');
      expect(hero).toContain('href="/app/personal"');
      expect(hero.match(/focus-visible\]?:ring-focus-ring/gu)).toHaveLength(4);
    });

    describe("layout contract — DESIGN.md HEADER-A", () => {
      it("renders the hero on the soft-tint header panel, not the dark brand surface", async () => {
        const hero = section(await renderHome(osmAt(hospitalId, secondId)), "work-home-heading");

        expect(hero).toContain("rounded-[16px] border border-header-border bg-header-surface");
        expect(hero).toContain("bg-surface p-4 shadow-surface");
        expect(hero).not.toMatch(/bg-brand-deep|text-white|ring-brand-bright/u);
      });
    });

    it("keeps the hero and grid when the team news feed fails, with a retry link to the same Hospital", async () => {
      vi.mocked(listHospitalWorkContent).mockRejectedValue(new InfrastructureError("feed down"));
      const html = await renderHome(staff(MembershipType.OWNER));
      const news = section(html, "work-home-news-heading");

      expect(news).toContain("โหลดข่าวสารไม่สำเร็จ");
      expect(news).toContain(`href="/app?hospitalId=${hospitalId}"`);
      expect(section(html, "work-home-heading")).toContain(`href="/app/patients?hospitalId=${hospitalId}"`);
      expect(section(html, "work-home-menu-heading")).toContain('href="/app/more"');
      expect(section(html, "work-home-shared-heading")).toContain('href="/app/patients/service-requests"');
    });

    it("does not swallow an authorization error from the team news feed", async () => {
      vi.mocked(listHospitalWorkContent).mockRejectedValue(new ForbiddenError());

      await expect(renderHome(staff(MembershipType.OWNER))).rejects.toBeInstanceOf(ForbiddenError);
    });
  });
});
