import { beforeEach, expect, it, vi } from "vitest";
import { InfrastructureError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), list: vi.fn(), revoke: vi.fn(), revokeAll: vi.fn(), revalidate: vi.fn(), Changed: class AccountSessionChangedError extends Error {} }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("../services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("../services/account-session-management-service", () => ({
  AccountSessionChangedError: mocks.Changed,
  listMyAccountSessions: mocks.list, revokeMyAccountSession: mocks.revoke, revokeAllOtherMyAccountSessions: mocks.revokeAll,
}));

import {
  listMyAccountSessionsAction,
  revokeAllOtherMyAccountSessionsAction,
  revokeMyAccountSessionAction,
} from "./account-session-actions";

const actor = { userId: "u" };
const one = { accountSessionId: "target", expectedCurrentSessionId: "mine" };
const others = { expectedCurrentSessionId: "mine" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue(actor);
});

it("resolves the actor freshly for every action and passes only the server-side actor", async () => {
  mocks.list.mockResolvedValue({ sessions: [], nextCursor: null });
  mocks.revoke.mockResolvedValue({ status: "REVOKED" });
  mocks.revokeAll.mockResolvedValue({ revokedCount: 1, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "SETTLED" });
  expect(await listMyAccountSessionsAction({ cursor: "c", expectedCurrentSessionId: "mine" })).toEqual({ status: "SUCCESS", data: { sessions: [], nextCursor: null } });
  expect(await revokeMyAccountSessionAction(one)).toEqual({ status: "SUCCESS", data: { status: "REVOKED" } });
  expect(await revokeAllOtherMyAccountSessionsAction(others)).toEqual({ status: "SUCCESS", data: { revokedCount: 1, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "SETTLED" } });
  expect(mocks.actor).toHaveBeenCalledTimes(3);
  expect(mocks.list).toHaveBeenCalledWith(actor, { cursor: "c", expectedCurrentSessionId: "mine" });
  expect(mocks.revoke).toHaveBeenCalledWith(actor, one);
  expect(mocks.revokeAll).toHaveBeenCalledWith(actor, others);
});

it("revalidates the device page after a settled revocation only", async () => {
  mocks.list.mockResolvedValue({ sessions: [], nextCursor: null });
  await listMyAccountSessionsAction();
  mocks.revoke.mockRejectedValueOnce(new InfrastructureError("database detail"));
  await revokeMyAccountSessionAction(one);
  mocks.revokeAll.mockRejectedValueOnce(new UnauthenticatedError());
  await revokeAllOtherMyAccountSessionsAction(others);
  expect(mocks.revalidate).not.toHaveBeenCalled();

  mocks.revoke.mockResolvedValue({ status: "NOT_ACTIVE" });
  await revokeMyAccountSessionAction(one);
  mocks.revokeAll.mockResolvedValue({ revokedCount: 0, providerInvalidation: "FAILED", accountProviderConfirmation: "PENDING" });
  await revokeAllOtherMyAccountSessionsAction(others);
  expect(mocks.revalidate.mock.calls).toEqual([["/app/settings/devices"], ["/app/settings/devices"]]);
});

it("keeps a revoked or missing session distinct from a temporary failure and leaks no details", async () => {
  mocks.actor.mockRejectedValueOnce(new UnauthenticatedError());
  expect(await revokeAllOtherMyAccountSessionsAction(others)).toEqual({ status: "ERROR", code: "UNAUTHENTICATED" });
  mocks.revoke.mockRejectedValueOnce(new ValidationError("Account session reference is invalid"));
  expect(await revokeMyAccountSessionAction(one)).toEqual({ status: "ERROR", code: "INVALID_INPUT" });
  mocks.list.mockRejectedValueOnce(new InfrastructureError("database detail"));
  expect(await listMyAccountSessionsAction()).toEqual({ status: "ERROR", code: "UNAVAILABLE" });
  mocks.list.mockRejectedValueOnce(new Error("raw"));
  expect(JSON.stringify(await listMyAccountSessionsAction())).not.toContain("raw");
});

it("reports a changed session as its own outcome and sends the page of the session that is signed in", async () => {
  mocks.revoke.mockRejectedValueOnce(new mocks.Changed("detail"));
  expect(await revokeMyAccountSessionAction(one)).toEqual({ status: "ERROR", code: "SESSION_CHANGED" });
  mocks.revokeAll.mockRejectedValueOnce(new mocks.Changed("detail"));
  expect(await revokeAllOtherMyAccountSessionsAction(others)).toEqual({ status: "ERROR", code: "SESSION_CHANGED" });
  expect(mocks.revalidate).toHaveBeenCalledTimes(2);

  mocks.revalidate.mockClear();
  const answer = (id: string) => ({ sessions: [{ id, isCurrent: true }], nextCursor: null });
  mocks.list.mockResolvedValueOnce(answer("mine")).mockResolvedValueOnce(answer("other")).mockResolvedValueOnce(answer("other"));
  await listMyAccountSessionsAction(others);
  await listMyAccountSessionsAction();
  expect(mocks.revalidate).not.toHaveBeenCalled();
  await listMyAccountSessionsAction(others);
  expect(mocks.revalidate.mock.calls).toEqual([["/app/settings/devices"]]);
});
