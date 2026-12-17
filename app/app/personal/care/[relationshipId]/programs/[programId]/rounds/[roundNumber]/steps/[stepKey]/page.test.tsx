import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildProgramRoundDetail, buildProgramRoundsOverview, type ProgramRoundRecord } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientSelfProgramRounds } from "@/modules/patient-self/services/patient-self-care-query-service";

import { progressPatient, progressProgram, progressStaff } from "../../../../../../../../../../../tests/support/service-progress";

const context = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (href: string) => { throw new Error(`REDIRECT:${href}`); },
  unstable_rethrow: vi.fn(),
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/modules/patient-self/transport/patient-self-care-page-context", () => ({ getPatientSelfProgramRoundsPageContext: context.load }));
vi.mock("@/modules/screening/transport/server-actions", () => ({ submitScreeningAction: vi.fn() }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({
  addProgramRoundAction: vi.fn(), addRoundPlanItemAction: vi.fn(), completePatientProgramRoundAction: vi.fn(), markCustomItemDoneAction: vi.fn(),
  recordPatientProgramRoundProfileAction: vi.fn(), recordPatientProgramRoundVitalsAction: vi.fn(), removeRoundPlanItemAction: vi.fn(),
  skipPatientProgramRoundStepAction: vi.fn(), unmarkCustomItemDoneAction: vi.fn(), unskipPatientProgramRoundStepAction: vi.fn(),
}));
vi.mock("@/modules/patient-program/transport/patient-program-service-one-server-actions", () => ({
  associatePatientProgramServiceOneArtifactAction: vi.fn(), recordPatientProgramServiceOneConfidenceAction: vi.fn(),
  recordPatientProgramServiceOneDreamCardAction: vi.fn(), recordPatientProgramServiceOneFloatingChartAction: vi.fn(),
  recordPatientProgramServiceOneHealthChoiceAction: vi.fn(), recordPatientProgramServiceOneMicroHabitAction: vi.fn(),
  recordPatientProgramServiceOneMyChangeAction: vi.fn(), recordPatientProgramServiceOnePlanReviewAction: vi.fn(),
  recordPatientProgramServiceOneRoutineAction: vi.fn(),
}));

import PatientRoundStepPage from "./page";

const program = progressProgram();
const relationshipId = program.patientHospitalRelationshipId;
const programId = program.id;
const hub = `/app/personal/care?tab=rounds&relationshipId=${relationshipId}`;
const roundsHref = `/app/personal/care/${relationshipId}/programs/${programId}/rounds#round-1`;

function selfRounds(record: ProgramRoundRecord, canSelfRecord = true): PatientSelfProgramRounds {
  const options = { recorderNames: false };
  const overview = buildProgramRoundsOverview(record, options);
  return {
    relationship: { relationshipId, hospitalCode: "T", hospitalName: "โรงพยาบาลทดสอบ", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null },
    overview,
    rounds: overview.rounds.map(({ roundNumber }) => buildProgramRoundDetail(record, roundNumber, { displayName: "" }, { canManage: false, canSelfRecord, options })),
  };
}

function confidenceBy(recordedByUser: typeof progressPatient): ProgramRoundRecord {
  return {
    ...program,
    serviceOneConfidences: [{ roundNumber: 1, score: 7, reflection: null, recordedAt: new Date("2026-12-01T00:00:00Z"), recordedByUser }],
  } as unknown as ProgramRoundRecord;
}

async function open(stepKey: string, { roundNumber = "1", returnTo }: { roundNumber?: string; returnTo?: string | string[] } = {}): Promise<string> {
  return renderToStaticMarkup(await PatientRoundStepPage({
    params: Promise.resolve({ relationshipId, programId, roundNumber, stepKey }),
    searchParams: Promise.resolve({ returnTo }),
  }));
}

describe("patient step recording page", () => {
  beforeEach(() => {
    context.load.mockReset();
    context.load.mockResolvedValue(selfRounds(program));
  });

  it("renders the form of a self-recordable step through the SELF page context", async () => {
    const markup = await open("PAM");
    expect(context.load).toHaveBeenCalledWith(relationshipId, programId);
    expect(markup).toContain("<form");
    expect(markup).toContain('value="PAM"');
    expect(markup).toContain("ครั้งที่ 1 · โรงพยาบาลทดสอบ");
  });

  it("opens a CUSTOM item by its plan item id", async () => {
    const custom = { id: "44444444-4444-4444-8444-444444444444", stepCode: "CUSTOM", customTitle: "เดินรอบบ้าน", position: 20, removedAt: null, origin: "ADDED", doneAt: null, doneByUser: null, doneNote: null };
    const record = { ...program, rounds: program.rounds.map((round) => ({ ...round, planItems: [...round.planItems, custom] })) } as unknown as ProgramRoundRecord;
    context.load.mockResolvedValue(selfRounds(record));
    expect(await open(custom.id)).toContain("เดินรอบบ้าน");
    await expect(open("CUSTOM")).rejects.toThrow("NOT_FOUND");
  });

  it("links back to the page the patient came from, and to the hub for anything else", async () => {
    const lastLink = (markup: string): string | undefined => {
      const links = [...markup.slice(0, markup.indexOf("<h1")).matchAll(/href="([^"]+)"/gu)];
      return links.at(-1)?.[1]?.replaceAll("&amp;", "&");
    };
    expect(lastLink(await open("PAM"))).toBe(hub);
    expect(lastLink(await open("PAM", { returnTo: roundsHref }))).toBe(roundsHref);
    expect(lastLink(await open("PAM", { returnTo: "https://evil.example/" }))).toBe(hub);
  });

  it.each([
    ["a step only staff record", "HEALTH_PATH", "1"],
    ["an unknown step", "NOPE", "1"],
    ["a step of a locked round", "VITALS", "2"],
    ["a round that does not exist", "PAM", "99"],
    ["a malformed round number", "PAM", "01"],
  ])("answers not found for %s", async (_name, stepKey, roundNumber) => {
    await expect(open(stepKey, { roundNumber })).rejects.toThrow("NOT_FOUND");
  });

  it("answers not found when the patient cannot record in this relationship", async () => {
    context.load.mockResolvedValue(selfRounds(program, false));
    await expect(open("PAM")).rejects.toThrow("NOT_FOUND");
  });

  it("answers not found when the SELF page context denies another patient's relationship", async () => {
    context.load.mockRejectedValue(new Error("NOT_FOUND"));
    await expect(open("PAM")).rejects.toThrow("NOT_FOUND");
  });

  it("answers not found for a step staff already recorded", async () => {
    context.load.mockResolvedValue(selfRounds(confidenceBy(progressStaff)));
    await expect(open("CONFIDENCE_RULER")).rejects.toThrow("NOT_FOUND");
  });

  it("goes back when the step is the patient's own record, as it is right after a save", async () => {
    context.load.mockResolvedValue(selfRounds(confidenceBy(progressPatient)));
    await expect(open("CONFIDENCE_RULER")).rejects.toThrow(`REDIRECT:${hub}`);
    await expect(open("CONFIDENCE_RULER", { returnTo: roundsHref })).rejects.toThrow(`REDIRECT:${roundsHref}`);
  });
});
