import { expect, it } from "vitest";
import { promsResultSchema } from "./screening-schemas";

it("permits at most the four PROMs problem items", () => {
  const result = { hasProblem: true, itemScores: {}, problemItemKeys: ["proms-1", "proms-2", "proms-3", "proms-4"] };
  expect(promsResultSchema.safeParse(result).success).toBe(true);
  expect(promsResultSchema.safeParse({ ...result, problemItemKeys: [...result.problemItemKeys, "extra"] }).success).toBe(false);
});
