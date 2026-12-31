import { beforeEach, describe, expect, it, vi } from "vitest";

import { LineFailure } from "@/modules/line/domain/line-errors";
import { ForbiddenError, NotFoundError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ byToken: vi.fn(), sameOrigin: vi.fn(), verify: vi.fn() }));

vi.mock("@/modules/account-security/services/mediated-password-reset-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/account-security/services/mediated-password-reset-service")>()),
  getLinePasswordRecoveryAvailability: mocks.byToken,
}));
vi.mock("@/modules/line/adapters/line-login-client", () => ({ verifyFreshLineIdToken: mocks.verify }));
vi.mock("@/modules/line/services/line-identity-fingerprint", () => ({ createLineSubjectFingerprint: () => ({ fingerprint: "a".repeat(64) }) }));
vi.mock("@/modules/line/transport/account-http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/line/transport/account-http")>()),
  requireSameOrigin: mocks.sameOrigin,
}));

import { POST } from "./route";

const token = "t".repeat(43);
async function open(body = JSON.stringify({ token, idToken: "i".repeat(40) })): Promise<unknown> {
  const response = await POST(new Request("https://demi.example.org/api/account-recovery/line/open", { method: "POST", body }));
  return response.json();
}

describe("POST /api/account-recovery/line/open", () => {
  beforeEach(() => {
    mocks.sameOrigin.mockReset().mockResolvedValue(undefined);
    mocks.verify.mockReset().mockResolvedValue({ subject: `U${"1".repeat(32)}`, verifiedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
    mocks.byToken.mockReset().mockResolvedValue("READY");
  });

  it("answers READY for a usable link", async () => {
    await expect(open()).resolves.toEqual({ status: "READY" });
  });

  it.each([
    ["another origin", () => mocks.sameOrigin.mockRejectedValue(new ForbiddenError())],
    ["an invalid LINE token", () => mocks.verify.mockRejectedValue(new LineFailure("LINE_TOKEN_INVALID_OR_EXPIRED"))],
    ["an unknown link", () => mocks.byToken.mockRejectedValue(new NotFoundError())],
  ])("keeps EXPIRED for %s", async (_name, arrange) => {
    arrange();
    await expect(open()).resolves.toEqual({ status: "EXPIRED" });
  });

  it("keeps EXPIRED for a malformed body", async () => {
    await expect(open("{")).resolves.toEqual({ status: "EXPIRED" });
  });

  it.each([
    ["LINE does not answer", () => mocks.verify.mockRejectedValue(new LineFailure("LINE_PROVIDER_TRANSIENT"))],
    ["the database does not answer", () => mocks.byToken.mockRejectedValue(new Error(`connection lost ${token}`))],
    ["the origin cannot be read", () => mocks.sameOrigin.mockRejectedValue(new Error("LINE environment is missing"))],
  ])("does not call the link expired when %s, and never logs the token", async (_name, arrange) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    arrange();
    await expect(open()).resolves.toEqual({ status: "UNAVAILABLE" });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain(token);
    log.mockRestore();
  });
});
