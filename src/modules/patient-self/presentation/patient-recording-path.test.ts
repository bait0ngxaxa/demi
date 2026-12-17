import { describe, expect, it } from "vitest";

import { parsePatientRecordingReturnPath, patientRecordingHref, patientRoundHref } from "./patient-recording-path";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const programId = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const target = { relationshipId, programId, roundNumber: 1 };
const hub = `/app/personal/care?tab=rounds&relationshipId=${relationshipId}`;
const rounds = `/app/personal/care/${relationshipId}/programs/${programId}/rounds#round-1`;

describe("parsePatientRecordingReturnPath", () => {
  it("accepts the hub and the rounds page of the same relationship and Program", () => {
    expect(parsePatientRecordingReturnPath(hub, target)).toBe(hub);
    expect(parsePatientRecordingReturnPath(rounds, target)).toBe(rounds);
  });

  it("accepts every round a Program can have", () => {
    const last = { ...target, roundNumber: 12 };
    expect(parsePatientRecordingReturnPath(patientRoundHref(last), last)).toBe(rounds.replace("#round-1", "#round-12"));
  });

  it.each([
    ["nothing", undefined],
    ["a repeated parameter", [rounds, rounds]],
    ["another relationship's rounds", rounds.replace(relationshipId, other)],
    ["another Program's rounds", rounds.replace(programId, other)],
    ["another relationship's hub", hub.replace(relationshipId, other)],
    ["the other hub tab", hub.replace("tab=rounds", "tab=followups")],
    ["an external URL", `https://evil.example${rounds}`],
    ["a protocol-relative URL", `//evil.example${rounds}`],
    ["a backslash host", `/\\evil.example${rounds}`],
    ["an encoded slash", rounds.replace("/app/", "/%2Fapp/")],
    ["a dot segment", rounds.replace("/rounds", "/rounds/../../..")],
    ["a trailing line break", `${rounds}\n`],
    ["a script URL", "javascript:alert(1)"],
    ["another app path", "/app/patients"],
  ])("falls back to the hub for %s", (_name, value) => {
    expect(parsePatientRecordingReturnPath(value, target)).toBe(hub);
  });
});

it("builds a flow link whose return path survives the query string", () => {
  const url = new URL(patientRecordingHref({ ...target, stepKey: "PAM" }, rounds), "https://demi.invalid");
  expect(url.pathname).toBe(`/app/personal/care/${relationshipId}/programs/${programId}/rounds/1/steps/PAM`);
  expect(url.hash).toBe("");
  expect(parsePatientRecordingReturnPath(url.searchParams.get("returnTo"), target)).toBe(rounds);
});
