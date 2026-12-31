import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/modules/patient-service-requests/transport/server-actions", () => ({
  createPatientServiceRequestAction: vi.fn(),
  withdrawOwnPatientServiceRequestAction: vi.fn(),
  confirmPatientServiceRequestAction: vi.fn(),
  rejectPatientServiceRequestAction: vi.fn(),
}));

import { PatientServicesWorkspace } from "../app/personal/services/patient-services-workspace";

const relationshipId = "22222222-2222-4222-8222-222222222222";
const osmRelationshipId = "44444444-4444-4444-8444-444444444444";
const osmUserId = "55555555-5555-4555-8555-555555555555";

describe("Patient service request presentation", () => {
  it("uses preference language and avoids exposing the OSM User ID in Patient markup", () => {
    const markup = renderToStaticMarkup(
      createElement(PatientServicesWorkspace, {
        preferredDateBounds: { min: "2026-10-02", max: "2026-11-30" },
        relationships: [
          {
            relationshipId,
            hospitalName: "โรงพยาบาลทดสอบ",
            hospitalActive: true,
            careEnded: false,
            services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"] as const,
            // ADR-0023 SR-D3: only the patient's own assigned อสม. travels with the view; others are searched.
            assignedOsm: { relationshipId: osmRelationshipId, displayName: "สมใจ ผู้ดูแล" },
            requests: [
              {
                relationshipId: "relationship", appointmentId: null, requestId: "66666666-6666-4666-8666-666666666666",
                serviceCode: "SCREENING" as const,
                status: "PENDING" as const,
                preferredOsmName: "สมใจ ผู้ดูแล",
                preferredDate: "2026-10-05", preferredDatePassed: false,
                preferredSlot: "AFTERNOON" as const,
                note: "สะดวกหลังบ่ายสอง",
                rejectionReason: null,
                createdAt: new Date("2026-10-01T00:00:00.000Z"),
              },
              {
                relationshipId: "relationship", appointmentId: null, requestId: "88888888-8888-4888-8888-888888888888",
                serviceCode: "FOLLOW_UP" as const,
                status: "REJECTED" as const,
                preferredOsmName: null,
                preferredDate: "2026-10-03", preferredDatePassed: false,
                preferredSlot: "ANY" as const,
                note: null,
                rejectionReason: "ช่วงนี้ไม่มี อสม. ว่าง",
                createdAt: new Date("2026-09-30T00:00:00.000Z"),
              },
            ],
          },
        ],
      }),
    );

    // ADR-0023 SR-D3/D6: date, slot and note; the assigned อสม. is preselected; a rejection shows its reason.
    expect(markup).toContain('type="date"');
    expect(markup).toContain('min="2026-10-02"');
    expect(markup).toContain('max="2026-11-30"');
    expect(markup).toContain('name="preferredSlot"');
    expect(markup).toContain('name="note"');
    expect(markup).toContain(`name="preferredOsmRelationshipId" value="${osmRelationshipId}"`);
    expect(markup).toContain("อสม. ผู้ดูแลของคุณ · สมใจ ผู้ดูแล");
    expect(markup.indexOf("ไม่ระบุ — ให้โรงพยาบาลจัดให้")).toBeLessThan(markup.indexOf("อสม. ผู้ดูแลของคุณ · สมใจ ผู้ดูแล"));
    expect(markup).not.toContain("สมหญิง อสม.");
    expect(markup).toContain('<time dateTime="2026-10-05">5 ตุลาคม 2569</time> · บ่าย');
    expect(markup).toContain("หมายเหตุถึงโรงพยาบาล");
    expect(markup).toContain("สะดวกหลังบ่ายสอง");
    expect(markup).toContain("เหตุผลที่ไม่อนุมัติ");
    expect(markup).toContain("ช่วงนี้ไม่มี อสม. ว่าง");
    expect(markup).toContain("รอโรงพยาบาลยืนยัน");
    expect(markup).not.toContain("การส่งคำขอยังไม่ใช่การลงทะเบียนในโปรแกรม");
    // ADR-0029: all three native services are offered; the one with an open request is marked and disabled.
    expect(markup).toContain('name="serviceCode"');
    const serviceOptions = [...markup.matchAll(/<input[^>]*name="serviceCode"[^>]*>/gu)].map(([input]) => ({
      value: /value="([A-Z_]+)"/u.exec(input)?.[1],
      disabled: input.includes('disabled=""'),
      radio: input.includes('type="radio"'),
    }));
    expect(serviceOptions).toEqual([
      { value: "SCREENING", disabled: true, radio: true },
      { value: "FOLLOW_UP", disabled: false, radio: true },
      { value: "EMPOWERMENT", disabled: false, radio: true },
    ]);
    expect(markup).toMatch(/value="SCREENING"\/><span[^>]*><span[^>]*>คัดกรอง<\/span><span[^>]*>มีคำขอที่รอดำเนินการอยู่แล้ว<\/span>/u);
    expect(markup).toMatch(/value="FOLLOW_UP"\/><span[^>]*><span[^>]*>ติดตาม<\/span><\/span>/u);
    expect(markup).toMatch(/value="EMPOWERMENT"\/><span[^>]*><span[^>]*>เสริมพลังใจ<\/span><\/span>/u);
    expect(markup).not.toContain("ยังไม่ได้เปิดบริการ");
    expect(markup).not.toContain("อสม.ที่ได้รับมอบหมาย");
    expect(markup).not.toContain(osmUserId);
    expect(markup).not.toContain("authSubject");
    expect(markup).not.toContain("identityKeyHash");
  });
});
