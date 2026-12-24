import { MembershipStatus, MembershipType, Profession, UserStatus } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { WorkforceListResult, WorkforceListRow } from "@/modules/workforce/services/workforce-service";
import { DETAIL_ACTION_ROW_GRID, directChildren, listRows, rowSkeleton } from "../../../tests/support/detail-action-row";

vi.mock("next/navigation", () => ({ usePathname: () => null, useRouter: () => ({ push: vi.fn() }) }));

import { WorkforceWorkspace } from "./workforce-workspace";

const hospital = { id: "11111111-1111-4111-8111-111111111111", name: "โรงพยาบาล ก", hospitalCode: "H-001", scope: "OWNER" as const };
const second = { ...hospital, id: "22222222-2222-4222-8222-222222222222", name: "โรงพยาบาล ข", hospitalCode: "H-002" };
const row: WorkforceListRow = {
  id: "33333333-3333-4333-8333-333333333333",
  userId: "user",
  contactPhone: null, displayName: "บุคลากรทดสอบ",
  kind: "HOSPITAL_MEMBER",
  membershipType: MembershipType.MEMBER,
  profession: Profession.NURSE,
  relationshipStatus: MembershipStatus.ACTIVE,
  accountStatus: UserStatus.ACTIVE,
  activationRequired: false,
  activationStatus: null,
  activationExpiresAt: null,
  activationMode: null,
  selfRegisteredAt: null,
};

function render(rows: WorkforceListRow[] = [row], tab: "staff" | "osm" | "pending" = "staff", pageInfo?: Partial<WorkforceListResult["pageInfo"]>): string {
  const workforce: WorkforceListResult = {
    hospital: second,
    viewerScope: "OWNER",
    rows,
    pendingCount: 3,
    pageInfo: {
      pageSize: 25,
      serverTime: 1791849600000,
      search: "สม",
      status: "PROVISIONED",
      selfRegistration: "ALL",
      staffCursor: "staff-cursor",
      osmCursor: "osm-cursor",
      staffNextCursor: "staff-next",
      osmNextCursor: null,
      ...pageInfo,
    },
  };
  return renderToStaticMarkup(
    <WorkforceWorkspace hospitals={[hospital, second]} selectedHospitalId={second.id} tab={tab} workforce={workforce} />,
  );
}

describe("OWNER workforce roster", () => {
  it("keeps the OWNER hospital selector, roster, add action and import action in scope", () => {
    const html = render();
    expect(html).toContain("โรงพยาบาลที่จัดการ");
    expect(html).toContain(`value="${second.id}" selected=""`);
    expect(html).not.toContain("ไม่ใช่รายชื่อผู้ใช้ทั้งระบบ");
    expect(html).toContain(`href="/app/workforce/new?hospitalId=${second.id}&amp;step=1"`);
    expect(html).toContain(`href="/app/workforce/import?hospitalId=${second.id}&amp;search=%E0%B8%AA%E0%B8%A1&amp;status=PROVISIONED&amp;staffCursor=staff-cursor&amp;osmCursor=osm-cursor"`);
    expect(html).toContain(`href="/app/workforce/staff/${row.id}"`);
  });

  it("renders all three URL-backed tabs and retains the existing search, status and cursors", () => {
    const html = render();
    expect(html).toContain("เจ้าหน้าที่โรงพยาบาล");
    expect(html).toContain("อสม.");
    expect(html).toContain("รอเปิดใช้งาน (3)");
    expect(html).toContain(`href="/app/workforce?hospitalId=${second.id}&amp;tab=osm&amp;search=%E0%B8%AA%E0%B8%A1&amp;status=PROVISIONED&amp;staffCursor=staff-cursor&amp;osmCursor=osm-cursor"`);
    expect(html).toMatch(/name="tab" value="staff"/u);
    expect(html).toContain('name="search"');
    expect(html).toContain('name="status"');
  });

  it("shows pending people in their tab and sends issuance to person detail", () => {
    const pending: WorkforceListRow = {
      ...row,
      id: "pending-relationship",
      userId: "pending-user",
      contactPhone: null, displayName: "รอเปิดใช้งาน",
      relationshipStatus: MembershipStatus.PROVISIONED,
      accountStatus: UserStatus.PROVISIONED,
      activationRequired: true,
      activationStatus: "PENDING",
    };
    const html = render([pending], "pending");
    expect(html).toContain("รอเปิดใช้งาน");
    expect(html).toContain('href="/app/workforce/staff/pending-relationship"');
    expect(html).not.toContain("ออกลิงก์ใหม่</button>");
    expect(html).not.toContain("สมาชิกโรงพยาบาล");
  });

  it.each([
    ["IN_PROGRESS", "กำลังเปิดใช้งานบัญชี"],
    ["RECONCILIATION_REQUIRED", "ต้องให้ผู้ดูแลระบบ DEMI ตรวจสอบ"],
  ] as const)("labels a %s first activation", (activationStatus, label) => {
    const html = render([{
      ...row, relationshipStatus: MembershipStatus.PROVISIONED, accountStatus: UserStatus.PROVISIONED,
      activationRequired: true, activationStatus,
    }], "pending");
    expect(html).toContain(label);
  });

  it("distinguishes account suspension from hospital-specific permission suspension", () => {
    const html = render([{
      ...row,
      accountStatus: UserStatus.SUSPENDED,
      relationshipStatus: MembershipStatus.SUSPENDED,
    }]);

    expect(html).toContain("บัญชีถูกระงับ");
    expect(html).toContain("พักสิทธิ์เจ้าหน้าที่ในโรงพยาบาลนี้ชั่วคราว");
  });

  it("shows the empty roster state without MEMBER-only workspace copy", () => {
    const html = render([], "osm", { staffCursor: null, osmCursor: null, staffNextCursor: null, osmNextCursor: null });
    expect(html).toContain("ไม่พบรายการในหน้านี้หรือไม่ตรงกับการค้นหา");
    expect(html).toContain("เพิ่มเจ้าหน้าที่ / อสม.");
    expect(html).not.toContain("มุมมองสำหรับสมาชิกโรงพยาบาล");
    expect(html).not.toContain("สมาชิกโรงพยาบาล</span>");
  });
});

describe("layout contract — workforce rows", () => {
  const ROW = "border-t border-line px-4 py-4 first:border-t-0 sm:px-6";
  const oneBadge: WorkforceListRow = { ...row, id: "row-one-badge" };
  const twoBadges: WorkforceListRow = {
    ...row,
    id: "row-two-badges",
    accountStatus: UserStatus.SUSPENDED,
    relationshipStatus: MembershipStatus.SUSPENDED,
    activationExpiresAt: new Date("2026-12-20T03:00:00.000Z"),
    selfRegisteredAt: new Date("2026-11-01T00:00:00.000Z"),
  };
  const cases = [
    { fixture: oneBadge, badges: ["พร้อมใช้งาน"] },
    { fixture: twoBadges, badges: ["บัญชีถูกระงับ", "พักสิทธิ์เจ้าหน้าที่ในโรงพยาบาลนี้ชั่วคราว"] },
  ];

  function rows(): string[] {
    const rendered = listRows(render([oneBadge, twoBadges]), ROW);
    expect(rendered).toHaveLength(2);
    return rendered;
  }

  it("lays each row out as the content and detail-action grid from the workspace container breakpoint", () => {
    for (const rowMarkup of rows()) expect(rowMarkup).toContain(`<div class="${DETAIL_ACTION_ROW_GRID}">`);
  });

  it("keeps the badges in the content column before the detail link", () => {
    const rendered = rows();
    cases.forEach(({ badges }, index) => {
      const rowMarkup = rendered[index] ?? "";
      const [content] = directChildren(directChildren(rowMarkup)[0]?.markup ?? "");
      expect(content?.className).toBe("min-w-0");
      for (const badge of badges) {
        expect(content?.markup).toContain(`>${badge}</span>`);
        expect(rowMarkup.indexOf(badge)).toBeLessThan(rowMarkup.indexOf("<a "));
      }
    });
    expect(rendered[1]).toContain("ลิงก์ล่าสุดหมดอายุ");
    expect(rendered[1]).toContain("ลงทะเบียนเองเมื่อ");
    expect(rendered[0]).not.toContain("ลงทะเบียนเองเมื่อ");
  });

  it("puts only the detail link in the action column, as the last element of the row grid", () => {
    rows().forEach((rowMarkup, index) => {
      const gridChildren = directChildren(directChildren(rowMarkup)[0]?.markup ?? "");
      expect(gridChildren.map((child) => child.tag)).toEqual(["div", "a"]);
      expect(gridChildren[1]?.markup).toMatch(new RegExp(`^<a [^>]*href="/app/workforce/staff/${cases[index]?.fixture.id}"[^>]*>ดูรายละเอียด</a>$`, "u"));
    });
  });

  it("renders the same row skeleton for one-badge and two-badge rows", () => {
    const [first, second] = rows();
    expect(rowSkeleton(second ?? "")).toBe(rowSkeleton(first ?? ""));
  });
});
