import { describe, expect, it } from "vitest";

import { isRecentSignInForLineLink, LINE_LINK_RECENT_SIGN_IN_MS } from "./line-link-step-up";

const intentCreatedAt = new Date("2026-12-30T03:00:00.000Z");
const signedIn = (secondsBefore: number): Date => new Date(intentCreatedAt.getTime() - secondsBefore * 1000);

describe("recent sign-in for a LINE link", () => {
  it("is ten minutes", () => expect(LINE_LINK_RECENT_SIGN_IN_MS).toBe(600_000));

  it.each([
    ["at the same moment", 0, true],
    ["exactly 10 minutes before", 600, true],
    ["10 minutes and 1 second before", 601, false],
    ["60 seconds after, as clock skew", -60, true],
    ["61 seconds after", -61, false],
  ])("a sign-in %s the intent", (_label, secondsBefore, expected) => {
    expect(isRecentSignInForLineLink(intentCreatedAt, signedIn(secondsBefore))).toBe(expected);
  });

  it.each([null, undefined])("is not recent when the time is %s", (value) => {
    expect(isRecentSignInForLineLink(intentCreatedAt, value)).toBe(false);
  });
});
