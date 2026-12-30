import {
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
  AppointmentLocationType,
  AppointmentStatus,
  AppointmentType,
  FollowupActivityProgressStatus,
  HospitalStatus,
  PatientProgramStatus,
  Profession,
} from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type {
  PatientSelfAppointmentHistory,
  PatientSelfCareJourney,
  PatientSelfFollowupDetail,
  PatientSelfGoalPlanDetail,
  PatientSelfProgramDetail,
} from "@/modules/patient-self/services/patient-self-care-query-service";

import { PatientSelfCareJourneyView } from "./patient-self-care-journey-view";
import {
  PatientSelfAppointmentDetailView,
  PatientSelfAppointmentHistoryView,
  PatientSelfFollowupDetailView,
  PatientSelfGoalPlanDetailView,
} from "./patient-self-record-detail-views";
import { PatientSelfProgramDetailView } from "./patient-self-program-detail-view";
import { PatientSelfRelationshipNavigation } from "./patient-self-relationship-navigation";

vi.mock("next/navigation", () => ({
  usePathname: () => null, useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/modules/appointments/transport/reschedule-request-actions", () => ({
  submitRescheduleRequestAction: vi.fn(),
  rejectRescheduleRequestAction: vi.fn(),
}));

const ownRelationship = {
  relationshipId: "11111111-1111-4111-8111-111111111111",
  hospitalCode: "H-001",
  hospitalName: "โรงพยาบาล ก",
  hospitalNumber: "HN-001",
  hospitalStatus: HospitalStatus.SUSPENDED,
  careEndedAt: null,
};

const anotherRelationship = {
  relationshipId: "22222222-2222-4222-8222-222222222222",
  hospitalCode: "H-002",
  hospitalName: "โรงพยาบาล ข",
  hospitalNumber: null,
  hospitalStatus: HospitalStatus.ACTIVE,
  careEndedAt: null,
};

const startedAt = new Date("2026-01-03T00:00:00.000Z");
const recordedAt = new Date("2026-08-05T10:30:00.000Z");
const program = {
  status: PatientProgramStatus.COMPLETED,
  startedAt,
  completedAt: recordedAt,
};

const journey: PatientSelfCareJourney = {
  relationship: ownRelationship,
  screenings: [{ submittedAt: recordedAt, status: "RECORDED" }],
  baseline: {
    recordedOn: new Date("2026-01-02T00:00:00.000Z"),
    measurements: {
      weight: 72,
      heightCm: 165,
      waistCircumference: 88,
      systolicBloodPressure: 120,
      diastolicBloodPressure: 80,
      bloodSugarDtx: 106,
      hba1c: 5.6,
    },
  },
  programs: [
    {
      programId: "33333333-3333-4333-8333-333333333333",
      ...program,
    },
  ],
  goalPlans: [
    {
      goalPlanId: "44444444-4444-4444-8444-444444444444",
      roundNumber: 7,
      createdAt: recordedAt,
      primaryGoalLabel: "น้ำหนักลด",
      program,
    },
  ],
  followups: [
    {
      followupId: "55555555-5555-4555-8555-555555555555",
      roundNumber: 7,
      recordedAt,
      serviceDate: recordedAt,
      program,
    },
  ],
  historyPages: {
    screenings: { page: 1, hasMore: true },
    programs: { page: 1, hasMore: false },
    goalPlans: { page: 1, hasMore: false },
    followups: { page: 1, hasMore: true },
  },
};

const programDetail: PatientSelfProgramDetail = {
  relationship: ownRelationship,
  programId: "33333333-3333-4333-8333-333333333333",
  ...program,
  serviceOne: [
    { label: "Routine", recordedAt },
    { label: "Floating Chart", recordedAt: null },
    { label: "Dream Card", recordedAt },
    { label: "Confidence", recordedAt },
  ],
  goalPlans: journey.goalPlans,
  followups: journey.followups,
  historyPages: {
    goalPlans: { page: 1, hasMore: true },
    followups: { page: 1, hasMore: false },
  },
  finalAssessment: {
    recordedAt,
    measurements: {
      weight: 68,
      waistCircumference: 84,
      systolicBloodPressure: 118,
      diastolicBloodPressure: 78,
    },
  },
};

const goalPlanDetail: PatientSelfGoalPlanDetail = {
  relationship: ownRelationship,
  ...journey.goalPlans[0],
  primaryGoalNote: "บันทึกเป้าหมายตามที่บันทึกไว้",
  weeklyNote: null,
  items: [
    {
      activityLabel: "เดินออกกำลังกาย",
      targetDays: 3,
      targetValue: 15,
      targetUnit: "minutes",
    },
  ],
};

const followupDetail: PatientSelfFollowupDetail = {
  relationship: ownRelationship,
  ...journey.followups[0],
  measurements: {
    weight: 70,
    waistCircumference: 87,
    systolicBloodPressure: 121,
    diastolicBloodPressure: 81,
  },
  planAdjusted: null,
  hasObstacle: null,
  activityProgress: [
    { activityLabel: "เดินออกกำลังกาย", status: FollowupActivityProgressStatus.DONE, achievedDays: null, targetDays: 3 },
  ],
  achievement: null,
};

const contactPhones = { assignedOsmPhone: null, hospitalPhone: "021234567", patientPhone: null };
const appointment: PatientSelfAppointmentHistory["appointments"][number] = {
  appointmentId: "66666666-6666-4666-8666-666666666666", serviceCode: null, source: "HOSPITAL",
  type: AppointmentType.EDUCATION,
  scheduledAt: recordedAt,
  durationMinutes: 30,
  locationType: AppointmentLocationType.CLINIC,
  locationDetail: "อาคารผู้ป่วยนอก",
  status: AppointmentStatus.SCHEDULED,
  updatedAt: recordedAt,
  responsibleDisplayName: "Doctor Example",
  responsibleProfession: Profession.DOCTOR,
  osmAtCreationDisplayName: "OSM Example", assignedOsmDisplayName: null, appointer: { displayName: "พยาบาลผู้นัด", role: "NURSE" },
  acknowledgement: null,
  cancellationRequests: [
    {
      source: AppointmentInteractionSource.OSM_PROXY,
      status: AppointmentCancellationRequestStatus.REJECTED,
      submittedAt: recordedAt,
      sourceAppointmentUpdatedAt: recordedAt,
    },
  ],
  pendingReschedule: false,
};
const rescheduleHistory = { requests: [], canRequest: true, canReview: false, updatedAt: recordedAt, scheduled: true };

describe("return targets (ADR-0036)", () => {
  const id = ownRelationship.relationshipId;
  const appointmentProps = { detail: { ...appointment, parentHospitalName: null, contactPhones, relationship: ownRelationship }, cancellationRequestNonce: "n", rescheduleHistory, rescheduleNonce: "r" };

  it.each([
    ["ประวัติการรับบริการ", <PatientSelfCareJourneyView journey={journey} key="j" />, `/app/personal/care?tab=rounds&relationshipId=${id}`, "กลับไปบริการ"],
    ["โปรแกรม", <PatientSelfProgramDetailView detail={programDetail} key="p" relationshipId={id} />, `/app/personal/care/${id}`, "กลับไปประวัติการรับบริการ"],
    ["แผนสุขภาพ", <PatientSelfGoalPlanDetailView detail={goalPlanDetail} key="g" />, `/app/personal/care?tab=followups&relationshipId=${id}`, "กลับไปบริการ"],
    ["การติดตาม", <PatientSelfFollowupDetailView detail={followupDetail} key="f" />, `/app/personal/care?tab=followups&relationshipId=${id}`, "กลับไปบริการ"],
    ["นัดหมาย", <PatientSelfAppointmentDetailView {...appointmentProps} key="a" />, "/app/personal/appointments", "กลับไปนัดหมาย"],
  ])("%s has one back button in its body, with the fallback of an unknown origin", (_name, view, href, label) => {
    const markup = renderToStaticMarkup(view);
    const body = markup.slice(markup.indexOf("</header>"));
    const links = [...body.matchAll(/<a\b[^>]*>(กลับ[^<]*)<\/a>/gu)];

    expect(links.map((link) => link[1])).toEqual([label]);
    expect(links[0]?.[0]).toContain(`href="${href.replaceAll("&", "&amp;")}"`);
    // The header's own control is the same target, and nothing else there starts with "กลับ".
    const header = markup.slice(0, markup.indexOf("</header>"));
    expect(header.match(/data-header-back=/gu)).toHaveLength(1);
    expect(header).not.toContain("กลับประวัติการรับบริการ");
  });
});

describe("Patient Personal care read views", () => {
  it("keeps each Hospital relationship as a separate navigation choice", () => {
    const markup = renderToStaticMarkup(
      <PatientSelfRelationshipNavigation
        area="care"
        emptyMessage="ยังไม่มีประวัติ"
        relationships={[ownRelationship, anotherRelationship]}
      />,
    );

    expect(markup).toContain("โรงพยาบาล ก");
    expect(markup).toContain("โรงพยาบาล ข");
    expect(markup).toContain('href="/app/personal/care/11111111-1111-4111-8111-111111111111"');
    expect(markup).toContain('href="/app/personal/care/22222222-2222-4222-8222-222222222222"');
    expect(markup).not.toContain('href="/app/personal/appointments/');
    expect(markup).toContain("สถานะโรงพยาบาล: ถูกระงับการใช้งาน");
    expect(markup).not.toContain("โรงพยาบาลหลัก");
    expect(markup).toContain("min-h-11");
    expect(markup).toContain("min-w-0");
  });

  it("shows factual care history including Follow-up round 7 without gated interpretation", () => {
    const markup = renderToStaticMarkup(<PatientSelfCareJourneyView journey={journey} />);

    for (const content of [
      "การคัดกรอง",
      "บันทึกแล้ว",
      "ข้อมูลเริ่มต้น / Baseline",
      "72 kg",
      "165 cm",
      "แผนสุขภาพ รอบที่ 7",
      "การติดตาม",
      "ครั้งที่ 9 · ติดตาม",
      "โปรแกรมการดูแล",
      "โรงพยาบาล ก",
    ]) {
      expect(markup).toContain(content);
    }

    expect(markup).toContain("106 DTX / mg/dL");
    expect(markup).toContain("screeningPage=2");
    expect(markup).toContain("followupPage=2");
    for (const withheld of ["PAM", "PROM", "คะแนน", "ระดับความเสี่ยง", "BMI", "การวินิจฉัย", "คำแนะนำทางการแพทย์"]) {
      expect(markup).not.toContain(withheld);
    }
    expect(markup).not.toContain("<table");
    expect(markup).toContain("break-words");
  });

  it("shows multiple Screening records with their persisted date and status, and keeps the empty state", () => {
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          screenings: [
            { submittedAt: recordedAt, status: "RECORDED" },
            { submittedAt: recordedAt, status: "RECORDED" },
          ],
        }}
      />,
    );

    expect(markup.match(/<time\b/gu)).toHaveLength(2);
    expect(markup.match(/บันทึกแล้ว/gu)).toHaveLength(2);
    expect(markup).not.toContain("screeningId");
    expect(markup).not.toMatch(/href="[^"]*screenings/u);

    const emptyMarkup = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          screenings: [],
          historyPages: { ...journey.historyPages, screenings: { page: 1, hasMore: false } },
        }}
      />,
    );
    expect(emptyMarkup).toContain("ยังไม่มีข้อมูลการคัดกรอง");
    expect(emptyMarkup).not.toContain("screeningPage=2");
  });

  it("keeps Baseline separate when absent and preserves every missing-value label", () => {
    const absent = renderToStaticMarkup(
      <PatientSelfCareJourneyView journey={{ ...journey, baseline: null }} />,
    );
    expect(absent).toContain("ยังไม่มีข้อมูลเริ่มต้น");

    const missingValues = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          baseline: {
            recordedOn: journey.baseline!.recordedOn,
            measurements: {
              weight: null,
              heightCm: null,
              waistCircumference: null,
              systolicBloodPressure: null,
              diastolicBloodPressure: null,
              bloodSugarDtx: null,
              hba1c: null,
            },
          },
        }}
      />,
    );
    expect(missingValues).toContain("วันที่บันทึก");
    expect(missingValues.match(/ไม่ระบุ/gu)).toHaveLength(6);
    expect(missingValues).toContain("ระดับน้ำตาลในเลือด (DTX)");
    expect(missingValues).toContain("ความดันโลหิต");
    expect(missingValues).not.toContain("DTX / mg/dL");
    expect(missingValues).not.toContain("mmHg");
  });

  it("gives each Program detail link a unique accessible name and preserves its destination", () => {
    const firstProgram = {
      programId: "77777777-7777-4777-8777-777777777777",
      status: PatientProgramStatus.ACTIVE,
      startedAt: new Date("2026-02-12T00:00:00.000Z"),
      completedAt: null,
    };
    const secondProgram = {
      programId: "99999999-9999-4999-8999-999999999999",
      status: PatientProgramStatus.COMPLETED,
      startedAt: new Date("2026-04-16T00:00:00.000Z"),
      completedAt: new Date("2026-08-05T10:30:00.000Z"),
    };
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView journey={{ ...journey, programs: [firstProgram, secondProgram] }} />,
    );
    const programLinks = [
      ...markup.matchAll(
        /<a\b(?=[^>]*href="([^"]*\/programs\/[^"]+)")[^>]*>([\s\S]*?)<\/a>/gu,
      ),
    ];

    expect(
      programLinks.map((link) =>
        (link[2] ?? "").replace(/<[^>]*>/gu, "").replace(/\s+/gu, " ").trim(),
      ),
    ).toEqual([
      "โปรแกรมการดูแล เริ่ม 12 กุมภาพันธ์ 2569",
      "โปรแกรมการดูแล เริ่ม 16 เมษายน 2569",
    ]);
    expect(programLinks.map((link) => link[1] ?? "")).toEqual([
      "/app/personal/care/" + ownRelationship.relationshipId + "/programs/" + firstProgram.programId,
      "/app/personal/care/" + ownRelationship.relationshipId + "/programs/" + secondProgram.programId,
    ]);
  });

  it("distinguishes ACTIVE and COMPLETED Programs with their original dates and scoped detail links", () => {
    const activeProgram = {
      programId: "77777777-7777-4777-8777-777777777777",
      status: PatientProgramStatus.ACTIVE,
      startedAt: new Date("2026-02-12T00:00:00.000Z"),
      completedAt: null,
    };
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView journey={{ ...journey, programs: [activeProgram, journey.programs[0]!] }} />,
    );

    expect(markup).toContain("กำลังดำเนินการ");
    expect(markup).toContain("สิ้นสุดแล้ว");
    expect(markup).toContain("เริ่ม 12 กุมภาพันธ์ 2569");
    expect(markup).toContain("สิ้นสุด 5 สิงหาคม 2569");
    expect(markup).toContain(`/app/personal/care/${ownRelationship.relationshipId}/programs/${activeProgram.programId}`);
    expect(markup).toContain(`/app/personal/care/${ownRelationship.relationshipId}/programs/${journey.programs[0]!.programId}`);
    expect(markup.match(/bg-surface shadow-surface/gu)).toHaveLength(2);
    expect(markup.match(/bg-surface-muted/gu)?.length).toBeGreaterThan(0);
    expect(markup).not.toMatch(/\b\d+%/u);
    expect(markup).not.toContain("ความก้าวหน้า");
  });

  it("shows a Program that care closed with its own label and the Bangkok date care ended (ADR-0045)", () => {
    // 01:30 on 25 December in Bangkok, still 24 December in UTC.
    const relationship = { ...ownRelationship, careEndedAt: new Date("2026-12-24T18:30:00.000Z") };
    const closed = { status: "CARE_ENDED" as const, startedAt, completedAt: null };
    const programId = "77777777-7777-4777-8777-777777777777";
    const journeyMarkup = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          relationship,
          programs: [{ programId, ...closed }],
          goalPlans: [{ ...journey.goalPlans[0]!, program: closed }],
          followups: [{ ...journey.followups[0]!, program: closed }],
        }}
      />,
    );
    const detailMarkup = renderToStaticMarkup(
      <PatientSelfProgramDetailView
        detail={{
          relationship,
          programId,
          ...closed,
          serviceOne: [],
          goalPlans: [],
          followups: [],
          historyPages: { goalPlans: { page: 1, hasMore: false }, followups: { page: 1, hasMore: false } },
          finalAssessment: null,
        }}
        relationshipId={relationship.relationshipId}
      />,
    );

    expect(journeyMarkup.match(/สิ้นสุดการดูแลก่อนจบโปรแกรม/gu)).toHaveLength(3);
    expect(journeyMarkup).toContain("เริ่ม 3 มกราคม 2569 · สิ้นสุด 25 ธันวาคม 2569");
    expect(detailMarkup).toMatch(/สิ้นสุดเมื่อ<\/dt><dd[^>]*>25 ธันวาคม 2569<\/dd>/u);
    for (const markup of [journeyMarkup, detailMarkup]) {
      expect(markup).toContain("สิ้นสุดการดูแลแล้วเมื่อ 25 ธันวาคม 2569");
      expect(markup).not.toContain("24 ธันวาคม 2569");
      expect(markup).not.toContain("กำลังดำเนินการ");
    }
  });

  it("keeps Goal Plan and Follow-up history within the selected Hospital and read-only", () => {
    const longHospitalName = "โรงพยาบาลชุมชนสำหรับการทดสอบชื่อยาว".repeat(4);
    const longGoalLabel = "เป้าหมายสุขภาพที่บันทึกไว้".repeat(8);
    const followupWithoutProgram = {
      ...journey.followups[0]!,
      followupId: "88888888-8888-4888-8888-888888888888",
      roundNumber: 8,
      program: null,
    };
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          relationship: { ...ownRelationship, hospitalName: longHospitalName },
          goalPlans: [{ ...journey.goalPlans[0]!, primaryGoalLabel: longGoalLabel }],
          followups: [journey.followups[0]!, followupWithoutProgram],
        }}
      />,
    );

    expect(markup).toContain(longHospitalName);
    expect(markup).toContain("break-words");
    expect(markup).toContain(longGoalLabel);
    expect(markup).toContain("โปรแกรมเริ่ม 3 มกราคม 2569 · สิ้นสุดแล้ว");
    expect(markup).toContain("ไม่ได้เชื่อมกับโปรแกรม");
    expect(markup).toContain(`/app/personal/care/${ownRelationship.relationshipId}/goal-plans/${journey.goalPlans[0]!.goalPlanId}`);
    expect(markup).toContain(`/app/personal/care/${ownRelationship.relationshipId}/followups/${journey.followups[0]!.followupId}`);
    expect(markup).toContain(`/app/personal/care/${ownRelationship.relationshipId}/followups/${followupWithoutProgram.followupId}`);
    expect(markup).not.toContain(anotherRelationship.relationshipId);
    expect(markup).toContain(`/app/personal/appointments/${ownRelationship.relationshipId}`);
    expect(markup).not.toMatch(/<form\b|<button\b/u);
    expect(markup).not.toContain("ครบ 6 รอบ");
    expect(markup).not.toContain("ความก้าวหน้า");
  });

  it("increments only the requested history page and preserves the other page positions", () => {
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{
          ...journey,
          historyPages: {
            screenings: { page: 2, hasMore: true },
            programs: { page: 1, hasMore: true },
            goalPlans: { page: 3, hasMore: true },
            followups: { page: 4, hasMore: true },
          },
        }}
      />,
    );

    expect(markup).toContain("screeningPage=3&amp;goalPlanPage=3&amp;followupPage=4");
    expect(markup).toContain("screeningPage=2&amp;programPage=2&amp;goalPlanPage=3&amp;followupPage=4");
    expect(markup).toContain("screeningPage=2&amp;goalPlanPage=4&amp;followupPage=4");
    expect(markup).toContain("screeningPage=2&amp;goalPlanPage=3&amp;followupPage=5");
  });

  it("lists the current health plan and previous versions read-only (D4)", () => {
    const previous = { ...journey.goalPlans[0]!, goalPlanId: "44444444-4444-4444-8444-444444444445", roundNumber: 6 };
    const markup = renderToStaticMarkup(
      <PatientSelfCareJourneyView journey={{ ...journey, goalPlans: [journey.goalPlans[0]!, previous] }} />,
    );

    expect(markup).toContain("แผนสุขภาพ");
    expect(markup.indexOf("แผนสุขภาพ รอบที่ 7")).toBeLessThan(markup.indexOf("แผนปัจจุบัน"));
    expect(markup.indexOf("แผนปัจจุบัน")).toBeLessThan(markup.indexOf("แผนสุขภาพ รอบที่ 6"));
    expect(markup.match(/แผนปัจจุบัน/gu)).toHaveLength(1);
    expect(markup).toContain("ฉบับก่อนหน้า");
    expect(markup).toContain("/goal-plans/44444444-4444-4444-8444-444444444445");
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain("<button");

    // Later history pages only hold previous versions.
    const page2 = renderToStaticMarkup(
      <PatientSelfCareJourneyView
        journey={{ ...journey, goalPlans: [previous], historyPages: { ...journey.historyPages, goalPlans: { page: 2, hasMore: false } } }}
      />,
    );
    expect(page2).not.toContain("แผนปัจจุบัน");
    expect(page2).toContain("ฉบับก่อนหน้า");

    expect(renderToStaticMarkup(<PatientSelfGoalPlanDetailView detail={goalPlanDetail} />)).not.toContain("<form");
  });

  it("gives every care history link a 44px touch target", () => {
    const markup = renderToStaticMarkup(<PatientSelfCareJourneyView journey={journey} />);
    const historyLinks = markup.match(/<a[^>]*href="\/app\/personal\/care\/[^"]+\/(?:programs|goal-plans|followups)\/[^"]+"[^>]*>/gu) ?? [];

    expect(historyLinks).toHaveLength(3);
    for (const link of historyLinks) expect(link).toMatch(/class="[^"]*\binline-flex min-h-11\b/u);
  });

  it("presents Program and Final records as workflow facts without an outcome judgment", () => {
    const markup = renderToStaticMarkup(
      <PatientSelfProgramDetailView detail={programDetail} relationshipId={ownRelationship.relationshipId} />,
    );

    for (const content of [
      "สิ้นสุดแล้ว",
      "Routine",
      "Floating Chart",
      "Dream Card",
      "Confidence",
      "แผนสุขภาพ รอบที่ 7",
      "ครั้งที่ 9 · ติดตาม",
      "การประเมินสิ้นสุด",
      "68 kg",
    ]) {
      expect(markup).toContain(content);
    }
    expect(markup).toContain("goalPlanPage=2");
    expect(markup).not.toContain("DTX / mg%");
    expect(markup).not.toContain("101");

    for (const withheld of ["สำเร็จ", "หายดี", "ผลลัพธ์ทางคลินิก", "confidenceScore", "improvementPlan"]) {
      expect(markup).not.toContain(withheld);
    }
  });

  it("shows canonical Goal Plan and raw Follow-up detail, including round 7", () => {
    const goalMarkup = renderToStaticMarkup(
      <PatientSelfGoalPlanDetailView detail={goalPlanDetail} />,
    );
    const followupMarkup = renderToStaticMarkup(
      <PatientSelfFollowupDetailView detail={followupDetail} />,
    );

    expect(goalMarkup).toContain("แผนสุขภาพ รอบที่ 7");
    expect(goalMarkup).toContain("เดินออกกำลังกาย");
    expect(goalMarkup).toContain("เป้าหมาย 3 วัน");
    expect(goalMarkup).not.toContain("Health Plan");
    expect(goalMarkup).not.toContain("PAM");

    expect(followupMarkup).toContain("ครั้งที่ 9 · การติดตาม");
    expect(followupMarkup).toContain("70 kg");
    expect(followupMarkup).toContain("121 / 81 mmHg");
    expect(followupMarkup).toContain("เดินออกกำลังกาย");
    expect(followupMarkup).not.toContain("mg%");
    expect(followupMarkup).not.toContain("109");
    expect(followupMarkup).not.toContain("confidenceScore");
    expect(followupMarkup).not.toContain("สำเร็จ");
  });

  it("shows approved patient interactions without implying attendance or exposing staff-only data", () => {
    const history: PatientSelfAppointmentHistory = {
      relationship: ownRelationship,
      appointments: [appointment],
      historyPage: { page: 1, hasMore: true },
    };
    const historyMarkup = renderToStaticMarkup(
      <PatientSelfAppointmentHistoryView history={history} />,
    );
    const detailMarkup = renderToStaticMarkup(
      <PatientSelfAppointmentDetailView
        cancellationRequestNonce="77777777-7777-4777-8777-777777777777"
        detail={{ ...appointment, parentHospitalName: null, contactPhones, relationship: { ...ownRelationship, hospitalStatus: HospitalStatus.ACTIVE } }}
        rescheduleHistory={rescheduleHistory}
        rescheduleNonce="88888888-8888-4888-8888-888888888888"
      />,
    );

    for (const content of ["อาคารผู้ป่วยนอก", "ใช้เวลาประมาณ 30 นาที", "โรงพยาบาล ก", "แพทย์ผู้ดูแล"]) {
      expect(detailMarkup).toContain(content);
    }
    // PATIENT-APPT-DISTILL: a list row is when, what · where and status; details live on the detail page.
    for (const detailOnly of ["อาคารผู้ป่วยนอก", "30 นาที", "แพทย์ผู้ดูแล", "ผู้นัดหมาย", "OSM", "เปิดรายละเอียดนัดหมาย"]) {
      expect(historyMarkup).not.toContain(detailOnly);
    }
    expect(historyMarkup).toContain("ให้ความรู้ · ที่คลินิก/โรงพยาบาล");
    expect(historyMarkup).toContain("รอคุณรับทราบ");
    expect(detailMarkup).toContain("สิ่งที่ทำได้");
    expect(detailMarkup).toContain("รับทราบนัดหมาย");
    expect(detailMarkup).toContain("ขอเลื่อนนัด");
    expect(detailMarkup).toContain("ขอยกเลิกนัด");
    for (const policy of ["ส่งคำขอพร้อมวันเวลาที่สะดวก 1–3 ตัวเลือกและเหตุผล", "ไม่ใช่การยืนยันว่าจะมาตามนัด", "การส่งคำขอไม่ได้ยกเลิกนัดทันที", "แสดงรายการในหน้านี้ตามวันนัด"]) {
      expect(detailMarkup).not.toContain(policy);
      expect(historyMarkup).not.toContain(policy);
    }
    expect(detailMarkup).not.toMatch(/<button[^>]*>ยืนยันว่าจะมา/);
    for (const withheld of ["ผู้สร้างนัด", "internal note", "responsibleUserId", "createdByUserId", "เบอร์โทร"]) {
      expect(historyMarkup).not.toContain(withheld);
      expect(detailMarkup).not.toContain(withheld);
    }
    expect(historyMarkup).toContain('href="/app/personal/appointments/11111111-1111-4111-8111-111111111111/66666666-6666-4666-8666-666666666666"');
    expect(historyMarkup).toContain('href="/app/personal/appointments/11111111-1111-4111-8111-111111111111?page=2"');
    expect(detailMarkup).not.toContain("กลับไปนัดหมายของโรงพยาบาลนี้");
    expect(detailMarkup).not.toContain("กลับพื้นที่ส่วนตัว");
    expect(detailMarkup).toContain('href="/app/personal/appointments"');
  });

  it.each([AppointmentStatus.COMPLETED, AppointmentStatus.CANCELLED, AppointmentStatus.NO_SHOW])("keeps %s factual and separate from Program/Follow-up evidence", (status) => {
    const markup = renderToStaticMarkup(<PatientSelfAppointmentDetailView cancellationRequestNonce="nonce" detail={{ ...appointment, parentHospitalName: null, contactPhones, relationship: anotherRelationship, status }} rescheduleHistory={{ ...rescheduleHistory, scheduled: false }} rescheduleNonce="nonce-2" />);
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain("สิ่งที่ทำได้");
    for (const policy of ["เป็นประวัติผลนัด", "สถานะเสร็จสิ้นไม่ได้ยืนยัน", "เป็นข้อมูลเมื่อสร้างนัด", "OSM"]) {
      expect(markup).not.toContain(policy);
    }
    expect(markup).toContain(anotherRelationship.hospitalName);
    expect(markup).not.toContain(ownRelationship.hospitalName);
    expect(markup).not.toMatch(/href="\/app\/patients|ส่ง LINE แล้ว/);
  });

  it.each([
    ["doctor", Profession.DOCTOR, "แพทย์ผู้ดูแล"],
    ["nurse", Profession.NURSE, "พยาบาลผู้ดูแล"],
    ["historical coordinator", Profession.COORDINATOR, "เจ้าหน้าที่ผู้ดูแล"],
    ["historical other", Profession.OTHER, "เจ้าหน้าที่ผู้ดูแล"],
    ["historical null profession", null, "เจ้าหน้าที่ผู้ดูแล"],
  ] as const)("labels %s appointment responsibility accurately", async (_label, profession, heading) => {
    const detailMarkup = renderToStaticMarkup(
      <PatientSelfAppointmentDetailView
        cancellationRequestNonce="77777777-7777-4777-8777-777777777777"
        rescheduleHistory={rescheduleHistory}
        rescheduleNonce="88888888-8888-4888-8888-888888888888"
        detail={{
          contactPhones,
          parentHospitalName: null,
          ...appointment,
          responsibleDisplayName: "Responsible Person",
          responsibleProfession: profession,
          relationship: ownRelationship,
        }}
      />,
    );

    expect(detailMarkup).toContain(heading);
    expect(detailMarkup).toContain("Responsible Person");
    if (profession !== Profession.DOCTOR) {
      expect(detailMarkup).not.toContain("แพทย์ผู้ดูแล");
    }
    if (profession !== Profession.NURSE) {
      expect(detailMarkup).not.toContain("พยาบาลผู้ดูแล");
    }
  });

  it("omits an unassigned responsible person instead of a placeholder", () => {
    const detailMarkup = renderToStaticMarkup(
      <PatientSelfAppointmentDetailView
        cancellationRequestNonce="77777777-7777-4777-8777-777777777777"
        rescheduleHistory={rescheduleHistory}
        rescheduleNonce="88888888-8888-4888-8888-888888888888"
        detail={{
          contactPhones,
          parentHospitalName: null,
          ...appointment,
          responsibleDisplayName: null,
          responsibleProfession: null,
          relationship: ownRelationship,
        }}
      />,
    );

    expect(detailMarkup).not.toContain("ผู้รับผิดชอบ");
    expect(detailMarkup).not.toContain("ไม่ระบุ");
    expect(detailMarkup).not.toContain("แพทย์ผู้ดูแล");
    expect(detailMarkup).not.toContain("พยาบาลผู้ดูแล");
  });

  it("renders honest empty states across care and appointment history", () => {
    const emptyJourney: PatientSelfCareJourney = {
      relationship: ownRelationship,
      screenings: [],
      baseline: null,
      programs: [],
      goalPlans: [],
      followups: [],
      historyPages: {
        screenings: { page: 1, hasMore: false },
        programs: { page: 1, hasMore: false },
        goalPlans: { page: 1, hasMore: false },
        followups: { page: 1, hasMore: false },
      },
    };
    const emptyProgram: PatientSelfProgramDetail = {
      relationship: ownRelationship,
      programId: "33333333-3333-4333-8333-333333333333",
      status: PatientProgramStatus.ACTIVE,
      startedAt,
      completedAt: null,
      serviceOne: [
        { label: "Routine", recordedAt: null },
        { label: "Floating Chart", recordedAt: null },
        { label: "Dream Card", recordedAt: null },
        { label: "Confidence", recordedAt: null },
      ],
      goalPlans: [],
      followups: [],
      historyPages: {
        goalPlans: { page: 1, hasMore: false },
        followups: { page: 1, hasMore: false },
      },
      finalAssessment: null,
    };
    const emptyAppointmentHistory: PatientSelfAppointmentHistory = {
      relationship: ownRelationship,
      appointments: [],
      historyPage: { page: 1, hasMore: false },
    };

    const journeyMarkup = renderToStaticMarkup(
      <PatientSelfCareJourneyView journey={emptyJourney} />,
    );
    const programMarkup = renderToStaticMarkup(
      <PatientSelfProgramDetailView detail={emptyProgram} relationshipId={ownRelationship.relationshipId} />,
    );
    const appointmentMarkup = renderToStaticMarkup(
      <PatientSelfAppointmentHistoryView history={emptyAppointmentHistory} />,
    );

    for (const emptyState of [
      "ยังไม่มีข้อมูลการคัดกรอง",
      "ยังไม่มีข้อมูลเริ่มต้น",
      "ยังไม่มีโปรแกรมการดูแล",
      "ยังไม่มีแผนสุขภาพ",
      "ยังไม่มีข้อมูลติดตาม",
    ]) {
      expect(journeyMarkup).toContain(emptyState);
    }
    expect(programMarkup).toContain("ยังไม่มีการประเมินสิ้นสุด");
    expect(appointmentMarkup).toContain("ยังไม่มีรายการนัดหมาย");
  });
});
