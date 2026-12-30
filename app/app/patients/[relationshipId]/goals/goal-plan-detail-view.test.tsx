import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => null, useSearchParams: () => new URLSearchParams(), useRouter: () => ({}) }));

import type { GoalPlanDetail } from "@/modules/goals/services/goal-query-service";

import { GoalPlanDetailView, type GoalPlanDetailViewScope } from "./goal-plan-detail-view";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const patientProgramId = "22222222-2222-4222-8222-222222222222";
const patient = `/app/patients/${relationshipId}`;

function render(scope: GoalPlanDetailViewScope): string {
  const detail: GoalPlanDetail = {
    patient: { patientHospitalRelationshipId: relationshipId, displayName: "สมชาย ผู้ป่วย", hospitalNumber: "HN-001", hospital: { id: "hospital", name: "โรงพยาบาล ก" } },
    goalPlanId: "33333333-3333-4333-8333-333333333333",
    patientProgramId: scope.kind === "program" ? patientProgramId : null,
    roundNumber: 1, createdAt: new Date("2026-10-01T03:00:00.000Z"), createdByDisplayName: "เจ้าหน้าที่",
    primaryGoalCode: "healthy-plan", primaryGoalLabel: "แผนสุขภาพดีของฉัน", primaryGoalNote: null, weeklyNote: null,
    templateKey: "template", templateVersion: "1", sourceScreening: null, items: [], booklet: null,
    programRoundNumber: null, signedPageEvidence: null,
  };
  const markup = renderToStaticMarkup(<GoalPlanDetailView detail={detail} scope={scope} />);
  return markup.slice(markup.indexOf("</header>"));
}

describe("leaving a Goal Plan", () => {
  it.each([
    ["the Program's history", { kind: "program", relationshipId, patientProgramId, canManage: true, programStatus: "ACTIVE" }, `${patient}/programs/${patientProgramId}/goals`],
    ["the patient's history", { kind: "relationship", relationshipId }, `${patient}/goals`],
  ] as const)("has one back button, to %s when nobody knows where it was opened", (_name, scope, history) => {
    const markup = render(scope);
    expect(markup.match(/>กลับ[^<]*/gu)).toEqual([">กลับไปประวัติแผนสุขภาพ"]);
    expect(markup).toContain(`data-back-button="" data-up-navigation="" href="${history}"`);
    expect(markup).not.toContain("ดูประวัติแผนสุขภาพ");
    expect(markup).toContain(`href="${patient}">ไปรายละเอียดผู้ป่วย</a>`);
  });
});
