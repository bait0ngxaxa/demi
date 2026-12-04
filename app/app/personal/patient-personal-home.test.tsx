import { Role } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { projectApplicationNavigation } from "@/components/app-shell/application-navigation";
import { projectHomeTopMenu } from "@/components/home/home-top-menu";

import { PatientPersonalHome } from "./patient-personal-home";

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: React.ComponentProps<"a"> & { prefetch: boolean }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  ),
}));

function renderHome(roles: Role[], failed: boolean): string {
  const navigation = projectApplicationNavigation({
    userId: "synthetic", personId: "synthetic-person", roles, osmHospitalRelationships: [], hospitalMemberships: [],
  }, []);
  return renderToStaticMarkup(
    <PatientPersonalHome
      knowledgeFailed={failed}
      menu={projectHomeTopMenu(navigation, "personal")}
      newsFailed={failed}
      nextAppointment={failed ? "UNAVAILABLE" : null}
      nextMedicationDose={failed ? "UNAVAILABLE" : null}
      patient={{ person: { givenName: "ผู้ป่วย", familyName: "ตัวอย่าง" } }}
      selectedHospital={{ relationshipId: "selected&hospital", hospitalName: "โรงพยาบาลตัวอย่าง", hospitalContact: { status: "UNAVAILABLE" } }}
    />,
  );
}

describe("Patient Personal Home artwork integration", () => {
  it("keeps the visible navigation order, conditional family entry and relationship locators", () => {
    const markup = renderHome([Role.PATIENT], false);
    const firstNav = /<nav\b[^>]*>([\s\S]*?)<\/nav>/u.exec(markup)?.[1] ?? "";
    const links = [...firstNav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gu)];
    expect(links.map(([, href]) => href)).toEqual([
      "/app/personal/appointments?subject=me&amp;tab=history&amp;hospital=selected%26hospital",
      "/app/family", "/app/personal/medications", "/app/personal/wellness",
      "/app/personal?hospital=selected%26hospital#personal-hospital-contact",
    ]);
    expect(firstNav).toContain("ครอบครัวของฉัน");
    expect(firstNav).toContain("Food &amp; Finess");
    expect(firstNav).toContain('src="/assets/artwork/hospital-contact.svg"');
    expect(firstNav).not.toContain('data-prefetch="true"');
    expect(markup).toContain("ยังไม่มีข้อมูลติดต่อ");
  });

  it("keeps the family restriction and the existing optional data failure messages", () => {
    const markup = renderHome([Role.PATIENT, Role.ADMIN], true);
    expect(markup).not.toContain('href="/app/family"');
    expect(markup).not.toContain("family-care.svg");
    expect(markup).toContain("โหลดข่าวสารไม่สำเร็จ");
    expect(markup).toContain("โหลดสื่อความรู้ไม่สำเร็จ");
    expect(markup).toContain('href="/app/personal?hospital=selected%26hospital"');
    expect(markup).toContain('src="/assets/artwork/appointment-history.svg"');
  });
});
