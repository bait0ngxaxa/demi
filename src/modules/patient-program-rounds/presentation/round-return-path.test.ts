import { describe, expect, it } from "vitest";

import { parseRoundReturnPath } from "./round-return-path";

const program = "/app/patients/11111111-1111-4111-8111-111111111111/programs/22222222-2222-4222-8222-222222222222";

describe("parseRoundReturnPath", () => {
  it.each([1, 6, 7, 12])("accepts round %i, with or without a step to resume", (round) => {
    for (const suffix of ["", "?after=VITALS", "?step=HEALTHY_PLAN"]) {
      const path = `${program}/rounds/${round}${suffix}`;
      expect(parseRoundReturnPath(path)).toBe(path);
    }
  });

  it("reads the first of repeated values", () => {
    expect(parseRoundReturnPath([`${program}/rounds/7`, "https://evil.example/"])).toBe(`${program}/rounds/7`);
  });

  it.each(["0", "13", "07", "1a", "-1", "1.5", "1e1", "100", ""])("rejects round %j", (round) => {
    expect(parseRoundReturnPath(`${program}/rounds/${round}`)).toBeNull();
  });

  it.each([
    ["an external URL", `https://evil.example${program}/rounds/7`],
    ["a protocol-relative URL", `//evil.example${program}/rounds/7`],
    ["an extra query parameter", `${program}/rounds/7?after=VITALS&next=1`],
    ["an unknown query parameter", `${program}/rounds/7?next=VITALS`],
    ["a malformed step", `${program}/rounds/7?after=vitals`],
    ["a fragment", `${program}/rounds/7#top`],
    ["a trailing line break", `${program}/rounds/7\n`],
    ["a path below the round", `${program}/rounds/7/edit`],
    ["another app path", "/app/settings"],
    ["a relationship id that is not a UUID", "/app/patients/relationship/programs/22222222-2222-4222-8222-222222222222/rounds/7"],
    ["a missing value", undefined],
  ])("rejects %s", (_name, value) => {
    expect(parseRoundReturnPath(value)).toBeNull();
  });
});
