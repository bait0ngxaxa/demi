import { HospitalStatus, MembershipStatus, MembershipType, Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  getActor: vi.fn(),
  listAdmin: vi.fn(),
  getAdmin: vi.fn(),
  listOwnHospitals: vi.fn(),
  listOwn: vi.fn(),
  getOwn: vi.fn(),
  redirect: vi.fn(),
  notFound: vi.fn(),
}));

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({ usePathname: () => null, redirect: mocks.redirect, notFound: mocks.notFound, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: () => mocks.getActor(),
}));
vi.mock("@/modules/support/services/support-report-service", () => ({
  listAdminSupportReports: mocks.listAdmin,
  getAdminSupportReport: mocks.getAdmin,
  listOwnSupportHospitals: mocks.listOwnHospitals,
  listOwnSupportReports: mocks.listOwn,
  getOwnSupportReport: mocks.getOwn,
}));

import { renderToStaticMarkup } from "react-dom/server";
import { SupportReportList } from "@/components/support/support-report-list";
import SupportPage from "../../support/page";
import SupportReportHistoryDetailPage from "../../support/reports/[reportId]/page";
import SupportReportHistoryPage from "../../support/reports/page";
import AdminSupportReportDetailPage from "./[reportId]/page";
import AdminSupportInboxPage from "./page";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

const admin: ActorContext = {
  userId: "11111111-1111-4111-8111-111111111111",
  personId: "22222222-2222-4222-8222-222222222222",
  roles: [Role.ADMIN],
  hospitalMemberships: [],
  osmHospitalRelationships: [],
};
const owner: ActorContext = {
  ...admin,
  roles: [Role.HOSPITAL],
  hospitalMemberships: [{ hospitalId: "33333333-3333-4333-8333-333333333333", membershipType: MembershipType.OWNER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
};
const reportId = "44444444-4444-4444-8444-444444444444";
const inboxPage = (params: Record<string, string> = {}) => AdminSupportInboxPage({ searchParams: Promise.resolve(params) });
const detailPage = () => AdminSupportReportDetailPage({ params: Promise.resolve({ reportId }) });

// WB-DF-14 (Product Owner 2026-10-26): only the platform ADMIN reads and manages usage-problem reports.
describe("Platform ADMIN support inbox routes", () => {
  it("marks NEW reports only for reviewers and removes the dot after acknowledgment", () => {
    const row = { id: reportId, category: "BUG" as const, status: "NEW" as const, createdAt: "2026-11-14T00:00:00Z", hospitalName: null };
    const props = { detailHref: (id: string): string => `/app/admin/support/${id}`, emptyText: "ไม่มีรายงาน" };
    expect(renderToStaticMarkup(<SupportReportList {...props} canReview items={[row]} />)).toContain("รายงานปัญหารอดำเนินการ 1 รายการ");
    expect(renderToStaticMarkup(<SupportReportList {...props} items={[row]} />)).not.toContain("animate-pulse");
    expect(renderToStaticMarkup(<SupportReportList {...props} canReview items={[{ ...row, status: "ACKNOWLEDGED" }]} />)).not.toContain("animate-pulse");
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.connection.mockResolvedValue(undefined);
    mocks.getActor.mockResolvedValue(admin);
    mocks.listAdmin.mockResolvedValue({ items: [], nextCursor: null, status: "NEW" });
    mocks.getAdmin.mockResolvedValue({
      id: reportId, category: "BUG", status: "NEW", createdAt: "2026-10-26T01:00:00.000Z", updatedAt: "2026-10-26T01:00:00.000Z",
      resolvedAt: null, hospitalName: null, hospital: null, message: "ข้อความรายงาน",
      reporter: { displayName: "สมหญิง ทดสอบ", roles: [Role.PATIENT, Role.CAREGIVER] },
    });
    mocks.listOwnHospitals.mockResolvedValue([]);
    mocks.redirect.mockImplementation((href: string) => { throw new Error(`REDIRECT:${href}`); });
    mocks.notFound.mockImplementation(() => { throw new Error("NOT_FOUND"); });
  });

  it("loads the cross-Hospital inbox with the requested filters for an ADMIN", async () => {
    await inboxPage({ status: "NEW", category: "ACCESS" });

    expect(mocks.listAdmin).toHaveBeenCalledWith(admin, { status: "NEW", category: "ACCESS" });
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("redirects a Hospital OWNER from the inbox and detail before any report is read", async () => {
    mocks.getActor.mockResolvedValue(owner);

    await expect(inboxPage()).rejects.toThrow("REDIRECT:/app");
    await expect(detailPage()).rejects.toThrow("REDIRECT:/app");

    expect(mocks.listAdmin).not.toHaveBeenCalled();
    expect(mocks.getAdmin).not.toHaveBeenCalled();
  });

  it("redirects an ADMIN the database no longer confirms", async () => {
    mocks.listAdmin.mockRejectedValue(new ForbiddenError());
    mocks.getAdmin.mockRejectedValue(new ForbiddenError());

    await expect(inboxPage()).rejects.toThrow("REDIRECT:/app");
    await expect(detailPage()).rejects.toThrow("REDIRECT:/app");
  });

  it("sends an unauthenticated requester to login", async () => {
    mocks.getActor.mockRejectedValue(new UnauthenticatedError());

    await expect(inboxPage()).rejects.toThrow("REDIRECT:/login");
    expect(mocks.listAdmin).not.toHaveBeenCalled();
  });

  it("keeps an ADMIN, alone or with another role, out of the submit form", async () => {
    for (const roles of [[Role.ADMIN], [Role.ADMIN, Role.PATIENT], [Role.ADMIN, Role.HOSPITAL]]) {
      mocks.getActor.mockResolvedValue({ ...admin, roles });
      await expect(SupportPage()).rejects.toThrow("REDIRECT:/app");
    }
    expect(mocks.listOwnHospitals).not.toHaveBeenCalled();
  });

  it("opens the submit form for a CAREGIVER-only account without a Hospital", async () => {
    const caregiver = { ...admin, roles: [Role.CAREGIVER] };
    mocks.getActor.mockResolvedValue(caregiver);

    await SupportPage();

    expect(mocks.listOwnHospitals).toHaveBeenCalledWith(caregiver);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  // WB-DF-14 P1 (Product Owner 2026-10-26).
  it("opens on the server-resolved NEW view and links every status explicitly", async () => {
    mocks.listAdmin.mockResolvedValue({ items: [], nextCursor: null, status: "NEW" });

    const markup = renderToStaticMarkup(await inboxPage());

    expect(mocks.listAdmin).toHaveBeenCalledWith(admin, {});
    expect(markup).toMatch(/<a aria-current="true"[^>]*href="\/app\/admin\/support\?status=NEW"[^>]*>ใหม่<\/a>/u);
    expect(markup).toContain('href="/app/admin/support?status=ALL"');
    expect(markup).toContain('href="/app/admin/support?status=NEW&amp;category=BUG"');
    expect(markup).not.toContain('href="/app/admin/support"');
  });

  it("keeps the explicit ALL view and Hospital filter in every inbox link", async () => {
    mocks.listAdmin.mockResolvedValue({ items: [], nextCursor: "supportreportcur_v1_next", status: "ALL" });

    const markup = renderToStaticMarkup(await inboxPage({ status: "ALL", hospitalId: "33333333-3333-4333-8333-333333333333" }));

    expect(markup).toMatch(/<a aria-current="true"[^>]*href="\/app\/admin\/support\?status=ALL&amp;hospitalId=[^"]+"[^>]*>ทั้งหมด<\/a>/u);
    expect(markup).toContain('href="/app/admin/support?status=ALL&amp;hospitalId=33333333-3333-4333-8333-333333333333&amp;cursor=supportreportcur_v1_next"');
    expect(markup).toContain('href="/app/admin/support?status=ALL">แสดงทุกโรงพยาบาล');
  });

  it("redirects an unknown status to the default inbox", async () => {
    mocks.listAdmin.mockRejectedValue(new ValidationError("Support report inbox query is invalid"));

    await expect(inboxPage({ status: "OPEN" })).rejects.toThrow("REDIRECT:/app/admin/support");
  });

  // WB-DF-14 P2 (Product Owner 2026-10-26).
  it("shows the reporter name and Thai role labels on the ADMIN detail", async () => {
    const markup = renderToStaticMarkup(await detailPage());

    expect(markup).toContain("ผู้แจ้ง");
    expect(markup).toContain("สมหญิง ทดสอบ");
    expect(markup).toContain("บทบาทของผู้แจ้ง");
    expect(markup).toContain("ผู้ป่วย · ญาติหรือผู้ดูแล");
  });

  it("redirects an ADMIN away from the reporter history pages before any read", async () => {
    for (const roles of [[Role.ADMIN], [Role.ADMIN, Role.PATIENT]]) {
      mocks.getActor.mockResolvedValue({ ...admin, roles });
      await expect(SupportReportHistoryPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("REDIRECT:/app");
      await expect(SupportReportHistoryDetailPage({ params: Promise.resolve({ reportId }) })).rejects.toThrow("REDIRECT:/app");
    }
    expect(mocks.listOwn).not.toHaveBeenCalled();
    expect(mocks.getOwn).not.toHaveBeenCalled();
  });
});
