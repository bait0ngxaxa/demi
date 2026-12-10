// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { IdentityAssurance, MembershipStatus, UserStatus } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { UserDirectoryPage, UserDirectoryRow } from "@/modules/user-management/services/user-directory-service";
import { DETAIL_ACTION_ROW_GRID, directChildren, listRows, rowSkeleton } from "../../../tests/support/detail-action-row";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/form", () => ({
  default: ({ children, action, onSubmit, "aria-label": label }: ComponentProps<"form">) => (
    <form action={action} aria-label={label} onSubmit={onSubmit}>{children}</form>
  ),
}));

import { UsersDirectory } from "./users-directory";

const hospital = { id: "11111111-1111-4111-8111-111111111111", hospitalCode: "H-001", name: "โรงพยาบาล ก" };
const ROW = "border-t border-line px-4 py-4 first:border-t-0 sm:px-6";

const fullRow: UserDirectoryRow = {
  kind: "patient",
  relationshipId: "row-three-badges",
  userId: "user-full",
  displayName: "สมหญิง ผู้ป่วย",
  hospitalNumber: "HN-001",
  status: "ACTIVE",
  accountStatus: UserStatus.ACTIVE,
  relationshipStatus: MembershipStatus.ACTIVE,
  identityAssurance: IdentityAssurance.CAREGIVER_INVITATION,
  method: "SELF_REGISTERED",
  selfRegisteredAt: new Date("2026-11-01T00:00:00.000Z"),
  addedAt: new Date("2026-10-01T00:00:00.000Z"),
  latestPasswordReset: { completedAt: new Date("2026-11-20T00:00:00.000Z"), verificationMethod: "IN_PERSON_ID_CARD", path: "ตรวจบัตรประชาชน" },
};

const minimalRow: UserDirectoryRow = {
  ...fullRow,
  relationshipId: "row-one-badge",
  userId: null,
  displayName: "สมชาย ผู้ป่วย",
  hospitalNumber: null,
  status: "PENDING",
  accountStatus: null,
  identityAssurance: IdentityAssurance.HOSPITAL_PROOFED,
  method: "NOT_ACTIVATED",
  selfRegisteredAt: null,
  latestPasswordReset: null,
};

const cases = [
  { fixture: fullRow, badges: ["ต้องยืนยันตัวตนก่อนใช้งาน", "บัญชีใช้งานได้", "อยู่ในการดูแลของโรงพยาบาลนี้"] },
  { fixture: minimalRow, badges: ["อยู่ในการดูแลของโรงพยาบาลนี้"] },
];

function rows(): string[] {
  const page: UserDirectoryPage = { hospital, rows: [fullRow, minimalRow], nextCursor: null };
  const html = renderToStaticMarkup(
    <UsersDirectory
      filters={{ kind: "patient", status: null, method: null, search: "", cursor: null }}
      hospitals={[{ id: hospital.id, name: hospital.name }]}
      page={page}
    />,
  );
  const rendered = listRows(html, ROW);
  expect(rendered).toHaveLength(2);
  return rendered;
}

describe("layout contract — users directory rows", () => {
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
    expect(rendered[0]).toContain("ลงทะเบียนเองเมื่อ");
    expect(rendered[0]).toContain("บัญชีนี้สร้างผ่านคำเชิญจากญาติหรือผู้ดูแล");
    expect(rendered[0]).toContain("รีเซ็ตรหัสผ่านล่าสุด");
    expect(rendered[1]).not.toContain("ลงทะเบียนเองเมื่อ");
    expect(rendered[1]).not.toContain("ต้องยืนยันตัวตนก่อนใช้งาน");
  });

  it("puts only the detail link in the action column, as the last element of the row grid", () => {
    rows().forEach((rowMarkup, index) => {
      const gridChildren = directChildren(directChildren(rowMarkup)[0]?.markup ?? "");
      expect(gridChildren.map((child) => child.tag)).toEqual(["div", "a"]);
      expect(gridChildren[1]?.markup).toMatch(new RegExp(`^<a [^>]*href="/app/users/patient/${cases[index]?.fixture.relationshipId}"[^>]*>ดูรายละเอียด</a>$`, "u"));
    });
  });

  it("renders the same row skeleton for three-badge and one-badge rows", () => {
    const [full, minimal] = rows();
    expect(rowSkeleton(minimal ?? "")).toBe(rowSkeleton(full ?? ""));
  });
});

describe("users directory applied filters", () => {
  it("keeps search edits separate from filter submissions and reconciles normalized terms", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const submitted: FormData[] = [];
    host.addEventListener("submit", (event) => {
      event.preventDefault();
      if (event.target instanceof HTMLFormElement) submitted.push(new FormData(event.target));
    });
    function render(search: string, status: "ACTIVE" | "PENDING" = "ACTIVE"): void {
      act(() => root.render(
        <UsersDirectory
          filters={{ kind: "patient", status, method: null, search, cursor: null }}
          hospitals={[hospital]}
          page={{ hospital, rows: [], nextCursor: null }}
        />,
      ));
    }
    try {
      render("HN-001");
      const input = host.querySelector<HTMLInputElement>("#users-search");
      const fields = host.querySelector<HTMLFormElement>('form[aria-label="ตัวกรองผู้ใช้"]');
      if (!input || !fields) throw new Error("Missing search or filter form");
      const type = (value: string): void => {
        act(() => {
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      const notice = "ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า";
      expect(host.textContent).not.toContain(notice);
      type("สมชาย");
      expect(host.textContent).toContain(notice);
      expect(submitted).toHaveLength(0);
      act(() => fields.requestSubmit());
      expect(submitted[0]?.get("search")).toBe("HN-001");
      render("HN-001", "PENDING");
      expect(input.value).toBe("สมชาย");
      expect(host.textContent).toContain(notice);
      act(() => input.form?.requestSubmit());
      expect(submitted[1]?.get("status")).toBe("PENDING");
      render("สมชาย", "PENDING");
      expect(host.textContent).not.toContain(notice);
      type("  สมชาย  ");
      act(() => input.form?.requestSubmit());
      expect(input.value).toBe("สมชาย");
      type("");
      expect(host.textContent).toContain(notice);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("keeps the tab and Hospital, resets the cursor, and clears filters independently of the term", () => {
    const html = renderToStaticMarkup(
      <UsersDirectory
        filters={{ kind: "patient", status: "ACTIVE", method: "ASSISTED", search: "HN-001", cursor: "next-page" }}
        hospitals={[{ id: hospital.id, name: hospital.name }]}
        page={{ hospital, rows: [], nextCursor: null }}
      />,
    );
    const query = `hospitalId=${hospital.id}&amp;tab=patient`;
    expect(html).toContain(`href="/app/users?${query}&amp;search=HN-001">ล้างตัวกรอง`);
    expect(html).toContain(`href="/app/users?${query}">ล้างทั้งหมด`);
    expect(html).toContain("ตัวกรอง (2)");
    expect(html).toContain("ค้นหาชื่อหรือ HN");
    expect(html).toContain("ไม่พบผู้ใช้ตามเงื่อนไขที่เลือก");
    expect(html.indexOf("ค้นหาชื่อหรือ HN")).toBeLessThan(html.indexOf("รีเซ็ตรหัสผ่านบัญชีผู้ดูแลญาติ"));
  });
});
