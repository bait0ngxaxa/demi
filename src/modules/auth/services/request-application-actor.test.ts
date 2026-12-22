import { AsyncLocalStorage } from "node:async_hooks";

import { UserStatus } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";

/**
 * Vitest resolves the client React build, whose `cache()` never memoizes. This models the server render contract that
 * Next.js documents and React's Flight dispatcher implements (`getCacheForType` uses the active request's cache, or a
 * fresh Map when no render request is active): memoized within one render request, never across requests, and not at
 * all outside a render request.
 */
const renderRequest = new AsyncLocalStorage<Map<unknown, unknown>>();

function inRenderRequest<T>(render: () => Promise<T>): Promise<T> {
  return renderRequest.run(new Map(), render);
}

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  findUnique: vi.fn(),
  authorizeSession: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    cache: <T>(fn: () => T): (() => T) => () => {
      const requestCache = renderRequest.getStore();
      if (!requestCache) return fn();
      if (!requestCache.has(fn)) requestCache.set(fn, fn());
      return requestCache.get(fn) as T;
    },
  };
});
// The real provider binds the registry decision to its own getUser response (covered in actor-provider.test.ts).
vi.mock("./actor-provider", () => ({
  createActorProvider: async () => ({
    getUser: async () => ({ ...(await mocks.getUser()), authorizeSession: mocks.authorizeSession }),
  }),
}));
vi.mock("@/lib/db/prisma", () => ({
  getPrisma: () => ({ user: { findUnique: mocks.findUnique } }),
}));

import { getProtectedApplicationActor } from "./application-access-service";
import { getRequestApplicationActor } from "./request-application-actor";

const activeUser = {
  id: "user-1",
  personId: "person-1",
  status: UserStatus.ACTIVE,
  roles: [],
  memberships: [],
  osmHospitalRelationships: [],
};

/** The protected layout and its page resolve the actor independently, as separate server component trees do. */
async function renderLayoutAndPage(): Promise<unknown[]> {
  return Promise.all([getRequestApplicationActor(), getRequestApplicationActor(), getRequestApplicationActor()]);
}

describe("request-scoped protected application actor", () => {
  beforeEach(() => {
    mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "auth-subject-1" } }, error: null });
    mocks.findUnique.mockReset().mockResolvedValue(activeUser);
    mocks.authorizeSession.mockReset().mockResolvedValue("ALLOWED");
  });

  it("shares one provider session check and one actor read across one render request", async () => {
    const actors = await inRenderRequest(renderLayoutAndPage);

    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    expect(mocks.findUnique).toHaveBeenCalledTimes(1);
    expect(mocks.authorizeSession).toHaveBeenCalledTimes(1);
    expect(new Set(actors).size).toBe(1);
    expect(actors[0]).toMatchObject({ userId: "user-1", personId: "person-1" });
  });

  it("resolves again for every new request, so a revocation applies from the next request", async () => {
    await inRenderRequest(renderLayoutAndPage);
    mocks.findUnique.mockResolvedValue({ ...activeUser, status: UserStatus.SUSPENDED });

    await expect(inRenderRequest(getRequestApplicationActor)).rejects.toBeInstanceOf(ForbiddenError);
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    expect(mocks.findUnique).toHaveBeenCalledTimes(2);
  });

  it("denies a revoked session as unauthenticated on its next request without caching across requests", async () => {
    await inRenderRequest(renderLayoutAndPage);
    mocks.authorizeSession.mockResolvedValue("REVOKED");

    await expect(inRenderRequest(renderLayoutAndPage)).rejects.toBeInstanceOf(UnauthenticatedError);
    await expect(getProtectedApplicationActor()).rejects.toBeInstanceOf(UnauthenticatedError);
    expect(mocks.authorizeSession).toHaveBeenCalledTimes(3);
  });

  it("reports a registry outage as a service failure, never as a sign-out", async () => {
    mocks.authorizeSession.mockRejectedValue(new InfrastructureError("Account session could not be verified"));

    await expect(getProtectedApplicationActor()).rejects.toBeInstanceOf(InfrastructureError);
  });

  it("gives every caller in one request the same denial", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: null });

    const outcomes = await inRenderRequest(() => Promise.allSettled([getRequestApplicationActor(), getRequestApplicationActor()]));

    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    for (const outcome of outcomes) {
      expect(outcome.status).toBe("rejected");
      expect(outcome.status === "rejected" && outcome.reason).toBeInstanceOf(UnauthenticatedError);
    }
  });

  it("does not memoize outside a render request", async () => {
    await getRequestApplicationActor();
    await getRequestApplicationActor();

    expect(mocks.getUser).toHaveBeenCalledTimes(2);
    expect(mocks.findUnique).toHaveBeenCalledTimes(2);
  });

  it("keeps the uncached resolver fresh on every call, even inside a render request", async () => {
    await inRenderRequest(async () => {
      await getRequestApplicationActor();
      await getProtectedApplicationActor();
      await getProtectedApplicationActor();
    });

    expect(mocks.getUser).toHaveBeenCalledTimes(3);
    expect(mocks.findUnique).toHaveBeenCalledTimes(3);
  });
});
