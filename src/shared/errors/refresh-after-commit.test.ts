import { afterEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, InfrastructureError, NotFoundError, UnauthenticatedError, ValidationError } from "./application-error";
import { refreshAfterCommit } from "./refresh-after-commit";
import { isUnconfirmedOutcome } from "./unconfirmed-outcome";
import { UNEXPECTED_ERROR_EVENT } from "./unexpected-error-report";

afterEach(() => vi.restoreAllMocks());

describe("refreshAfterCommit", () => {
  it("runs the refresh once and reports nothing", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const refresh = vi.fn();
    expect(refreshAfterCommit("module.action", refresh)).toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalled();
  });

  it("keeps the committed result and records the failure without its message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(refreshAfterCommit("module.action", () => { throw new Error("private detail"); })).toBe(false);
    expect(log).toHaveBeenCalledExactlyOnceWith(UNEXPECTED_ERROR_EVENT, expect.objectContaining({ scope: "module.action.refresh" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("private detail");
  });
});

describe("isUnconfirmedOutcome", () => {
  it.each([new ValidationError(), new UnauthenticatedError(), new ForbiddenError(), new ConflictError(), new NotFoundError()])(
    "$name is a decision taken without saving",
    (error) => expect(isUnconfirmedOutcome(error)).toBe(false),
  );

  it.each([["an infrastructure error", new InfrastructureError()], ["an unknown error", new Error("lost")], ["a thrown value", "lost"]])(
    "%s can also follow a commit",
    (_name, error) => expect(isUnconfirmedOutcome(error)).toBe(true),
  );
});
