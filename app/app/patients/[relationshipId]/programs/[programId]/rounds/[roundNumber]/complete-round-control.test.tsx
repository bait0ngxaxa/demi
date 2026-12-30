// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";

import { serviceDateWarnings } from "@/shared/time/service-date-warnings";

import {
  clickButton,
  installFormContractEnvironment,
  interactWithForm,
  submitForm,
} from "../../../../../../../../tests/support/form-contract";

vi.mock("next/navigation", () => ({ usePathname: () => null, useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({
  completePatientProgramRoundAction: vi.fn(),
  recordPatientProgramRoundProfileAction: vi.fn(),
  skipPatientProgramRoundStepAction: vi.fn(),
  unskipPatientProgramRoundStepAction: vi.fn(),
}));

import { RoundWritesProvider } from "./round-writes";
import { CompleteRoundControl, type RoundServiceDateReview } from "./round-step-controls";

const previous = { serviceDate: "2026-12-10", roundNumber: 2 };

async function confirmationText(serviceDates: readonly RoundServiceDateReview[]): Promise<string> {
  let text = "";
  await interactWithForm({
    render: () => (
      <RoundWritesProvider currentStep="SUMMARY" relationshipId="relationship" roundNumber={3}>
        <CompleteRoundControl
          serviceDates={serviceDates}
          submissionNonce="33333333-3333-4333-8333-333333333333"
          target={{ patientHospitalRelationshipId: "relationship", patientProgramId: "program", roundNumber: 3 }}
        />
      </RoundWritesProvider>
    ),
    interact: (container) => {
      submitForm(container.querySelector("form"));
      text = container.querySelector("dialog")?.textContent ?? "";
      clickButton(container, "ยกเลิก");
    },
  });
  return text;
}

describe("CompleteRoundControl service date", () => {
  beforeAll(() => installFormContractEnvironment());

  it("shows the date the round keeps, with the warnings of the same rule", async () => {
    const serviceDate = "2025-12-25";
    const text = await confirmationText([
      { serviceDate, warnings: serviceDateWarnings(serviceDate, "2026-12-25", previous) },
    ]);

    expect(text).toContain("วันที่ให้บริการ 25 ธันวาคม 2568");
    expect(text).toContain("วันที่ 25 ธันวาคม 2568 อยู่ก่อนครั้งที่ 2 (10 ธันวาคม 2569)");
    expect(text).toContain("วันที่นี้ย้อนหลัง 365 วัน");
    expect(text).toContain("จบบริการครั้งที่ 3");
  });

  it("shows a likely date without a warning, and nothing for a round without a date", async () => {
    const likely = await confirmationText([
      { serviceDate: "2026-12-20", warnings: serviceDateWarnings("2026-12-20", "2026-12-25", previous) },
    ]);
    expect(likely).toContain("วันที่ให้บริการ 20 ธันวาคม 2569");
    expect(likely).not.toContain("อาจไม่ถูกต้อง");
    expect(await confirmationText([])).not.toContain("วันที่ให้บริการ");
  });
});
