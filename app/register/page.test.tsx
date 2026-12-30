import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ entry: vi.fn() }));
vi.mock("@/modules/legal/transport/legal-page-context", async () => ({
  getAccountCreationLegalView: async () => (await import("../../tests/support/legal-fixtures")).accountCreationLegalViewFixture(),
}));
vi.mock("@/modules/line/services/line-deep-link-builder", () => ({ getPublicLineAccountEntryUrl: mocks.entry }));
vi.mock("./self-registration-form", () => ({ SelfRegistrationForm: ({ lineAccountUrl }: { lineAccountUrl: string | null }) => <div data-entry={lineAccountUrl ?? "none"} /> }));

import RegisterPage from "./page";

describe("server-configured LINE entry on /register", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ["https://liff.line.me/1234567890-Test", "https://liff.line.me/1234567890-Test"],
    [null, "none"],
  ])("passes the public destination %s to the form", async (url, expected) => {
    mocks.entry.mockReturnValue(url);
    expect(renderToStaticMarkup(await RegisterPage())).toContain(`data-entry="${expected}"`);
  });
});
