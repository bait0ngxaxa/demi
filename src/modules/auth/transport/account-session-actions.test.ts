import { beforeEach, expect, it, vi } from "vitest";
import { InfrastructureError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), list: vi.fn(), revoke: vi.fn(), revokeAll: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("../services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("../services/account-session-management-service", () => ({
  listMyAccountSessions: mocks.list, revokeMyAccountSession: mocks.revoke, revokeAllOtherMyAccountSessions: mocks.revokeAll,
}));

import {
  listMyAccountSessionsAction,
  revokeAllOtherMyAccountSessionsAction,
  revokeMyAccountSessionAction,
} from "./account-session-actions";

const actor = { userId: "u" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue(actor);
});

it("resolves the actor freshly for every action and passes only the server-side actor", async () => {
  mocks.list.mockResolvedValue({ sessions: [], nextCursor: null });
  mocks.revoke.mockResolvedValue({ status: "REVOKED" });
  mocks.revokeAll.mockResolvedValue({ revokedCount: 1, providerInvalidation: "CONFIRMED" });
  expect(await listMyAccountSessionsAction("c")).toEqual({ status: "SUCCESS", data: { sessions: [], nextCursor: null } });
  expect(await revokeMyAccountSessionAction("id")).toEqual({ status: "SUCCESS", data: { status: "REVOKED" } });
  expect(await revokeAllOtherMyAccountSessionsAction()).toEqual({ status: "SUCCESS", data: { revokedCount: 1, providerInvalidation: "CONFIRMED" } });
  expect(mocks.actor).toHaveBeenCalledTimes(3);
  expect(mocks.list).toHaveBeenCalledWith(actor, { cursor: "c" });
  expect(mocks.revoke).toHaveBeenCalledWith(actor, { accountSessionId: "id" });
  expect(mocks.revokeAll).toHaveBeenCalledWith(actor);
});

it("revalidates the device page after a settled revocation only", async () => {
  mocks.list.mockResolvedValue({ sessions: [], nextCursor: null });
  await listMyAccountSessionsAction();
  mocks.revoke.mockRejectedValueOnce(new InfrastructureError("database detail"));
  await revokeMyAccountSessionAction("id");
  mocks.revokeAll.mockRejectedValueOnce(new UnauthenticatedError());
  await revokeAllOtherMyAccountSessionsAction();
  expect(mocks.revalidate).not.toHaveBeenCalled();

  mocks.revoke.mockResolvedValue({ status: "NOT_ACTIVE" });
  await revokeMyAccountSessionAction("id");
  mocks.revokeAll.mockResolvedValue({ revokedCount: 0, providerInvalidation: "FAILED" });
  await revokeAllOtherMyAccountSessionsAction();
  expect(mocks.revalidate.mock.calls).toEqual([["/app/settings/devices"], ["/app/settings/devices"]]);
});

it("keeps a revoked or missing session distinct from a temporary failure and leaks no details", async () => {
  mocks.actor.mockRejectedValueOnce(new UnauthenticatedError());
  expect(await revokeAllOtherMyAccountSessionsAction()).toEqual({ status: "ERROR", code: "UNAUTHENTICATED" });
  mocks.revoke.mockRejectedValueOnce(new ValidationError("Account session reference is invalid"));
  expect(await revokeMyAccountSessionAction("bad")).toEqual({ status: "ERROR", code: "INVALID_INPUT" });
  mocks.list.mockRejectedValueOnce(new InfrastructureError("database detail"));
  expect(await listMyAccountSessionsAction()).toEqual({ status: "ERROR", code: "UNAVAILABLE" });
  mocks.list.mockRejectedValueOnce(new Error("raw"));
  expect(JSON.stringify(await listMyAccountSessionsAction())).not.toContain("raw");
});
