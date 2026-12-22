import { describe, expect, it } from "vitest";

import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

import { initialAccountDeviceListState, reduceAccountDeviceList, type AccountDeviceListEvent, type AccountDeviceListState } from "./account-device-list-state";

function session(id: string, isCurrent = false): AccountSessionSummary {
  return {
    id, isCurrent, deviceType: "DESKTOP", browserName: "Chrome", osName: "Windows", clientType: "WEB",
    firstObservedAt: "2026-12-20T02:30:00.000Z", lastObservedAt: "2026-12-22T03:24:00.000Z",
  };
}

function firstPage(ids: readonly string[], nextCursor: string | null = null): AccountSessionPage {
  return { sessions: [session("current", true), ...ids.map((id) => session(id))], nextCursor };
}

const idsOf = (state: AccountDeviceListState): string[] => state.others.map(({ id }) => id);

describe("account device list state", () => {
  it("separates the current session, keeps server order and collapses only equal ids", () => {
    const state = initialAccountDeviceListState(firstPage(["b", "a", "b"], "b"));

    expect(state.view).toBe("READY");
    expect(state.current?.id).toBe("current");
    expect(idsOf(state)).toEqual(["b", "a"]);
    expect(state.nextCursor).toBe("b");
  });

  it("never picks a current session when the server marks none", () => {
    const state = initialAccountDeviceListState({ sessions: [session("a")], nextCursor: null });

    expect(state).toMatchObject({ view: "UNAVAILABLE", current: null, others: [] });
  });

  it("appends the next page without duplicates and stops at the last page", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const next = reduceAccountDeviceList(start, {
      type: "MORE_LOADED", generation: start.generation, identity: 0, page: { sessions: [session("b"), session("c")], nextCursor: null },
    });

    expect(idsOf(next)).toEqual(["a", "b", "c"]);
    expect(next.nextCursor).toBeNull();
  });

  it("restarts from the first page when the server no longer accepts the cursor", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "gone"], "gone"));
    const next = reduceAccountDeviceList(start, {
      type: "MORE_LOADED", generation: start.generation, identity: 0, page: firstPage(["a", "c"], null),
    });

    expect(next.current?.id).toBe("current");
    expect(idsOf(next)).toEqual(["a", "c"]);
    expect(next.nextCursor).toBeNull();
  });

  it("drops a page requested before the list restarted", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const refreshed = reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: firstPage(["a"]) });
    const late = reduceAccountDeviceList(refreshed, {
      type: "MORE_LOADED", generation: start.generation, identity: 0, page: { sessions: [session("c")], nextCursor: "c" },
    });

    expect(late).toBe(refreshed);
  });

  it("keeps a revoked session out of every later response", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const ended = reduceAccountDeviceList(start, { type: "ENDED", ids: ["a"], identity: 0 });
    expect(idsOf(ended)).toEqual(["b"]);

    const stale = firstPage(["a", "b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "REFRESHED", page: stale, identity: 0 }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "SERVER_PAGE", page: stale }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, {
      type: "MORE_LOADED", generation: ended.generation, identity: 0, page: { sessions: [session("a"), session("c")], nextCursor: null },
    }))).toEqual(["b", "c"]);
  });

  it("ends the sessions on screen, whichever of the result and the new page arrives first", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const event = { type: "OTHERS_ENDED", ids: ["a", "b"], generation: start.generation, identity: 0 } as const;
    // "new" signed in after the operation, so the fresh page lists it.
    const page = { type: "SERVER_PAGE", page: firstPage(["new"], "new") } as const;

    const resultFirst = reduceAccountDeviceList(start, event);
    expect(resultFirst).toMatchObject({ others: [], nextCursor: null });
    for (const state of [reduceAccountDeviceList(resultFirst, page), reduceAccountDeviceList(reduceAccountDeviceList(start, page), event)]) {
      expect(idsOf(state)).toEqual(["new"]);
      expect(state.nextCursor).toBe("new");
      expect(state.current?.id).toBe("current");
    }
  });

  it("keeps the list and marks it stale when a reload fails", () => {
    const start = initialAccountDeviceListState(firstPage(["a"]));
    for (const event of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED", identity: 0 }] as const) {
      const failed = reduceAccountDeviceList(start, event);
      expect(failed).toMatchObject({ view: "READY", stale: true });
      expect(idsOf(failed)).toEqual(["a"]);
      expect(reduceAccountDeviceList(failed, { type: "REFRESHED", page: firstPage(["a"]), identity: 0 }).stale).toBe(false);
    }
  });

  it("recovers from an unavailable first load", () => {
    const start = initialAccountDeviceListState(null);
    expect(start.view).toBe("UNAVAILABLE");
    expect(reduceAccountDeviceList(start, { type: "REFRESHED", page: firstPage(["a"]), identity: 0 }).view).toBe("READY");
  });

  it("clears private data once access is lost and ignores later pages", () => {
    const lost = reduceAccountDeviceList(initialAccountDeviceListState(firstPage(["a"])), { type: "ACCESS_LOST", view: "SIGNED_OUT", identity: 0 });
    expect(lost).toMatchObject({ view: "SIGNED_OUT", current: null, others: [], nextCursor: null });
    expect(reduceAccountDeviceList(lost, { type: "SERVER_PAGE", page: firstPage(["a"]) })).toMatchObject({ view: "SIGNED_OUT", others: [] });
    expect(reduceAccountDeviceList(lost, { type: "REFRESHED", page: firstPage(["a"]), identity: 0 })).toBe(lost);
  });
});

describe("another current session", () => {
  const otherPage = (ids: readonly string[], nextCursor: string | null = null): AccountSessionPage => ({
    sessions: [session("other-current", true), ...ids.map((id) => session(id))], nextCursor,
  });

  it.each(["SERVER_PAGE", "REFRESHED"] as const)("starts over when %s belongs to another current session", (type) => {
    const start = reduceAccountDeviceList(initialAccountDeviceListState(firstPage(["a", "b"], "b")), { type: "ENDED", ids: ["a"], identity: 0 });
    // The id "a" cannot collide in practice; it shows that nothing of the earlier list filters the new one.
    const next = reduceAccountDeviceList(start, { type, page: otherPage(["a", "x"], "x"), identity: 0 });

    expect(next).toMatchObject({ view: "READY", identity: 1, sessionId: "other-current", nextCursor: "x" });
    expect(next.current?.id).toBe("other-current");
    expect(idsOf(next)).toEqual(["a", "x"]);
    expect(next.endedIds.size).toBe(0);
  });

  it("keeps the identity for the same current session", () => {
    const start = initialAccountDeviceListState(firstPage(["a"]));
    expect(reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: firstPage(["b"]) }).identity).toBe(0);
  });

  it("replaces the list, never extends it, when the next page answers for another current session", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const next = reduceAccountDeviceList(start, { type: "MORE_LOADED", generation: start.generation, identity: 0, page: otherPage(["x"]) });
    expect(next.identity).toBe(1);
    expect(idsOf(next)).toEqual(["x"]);
  });

  it("ignores every late answer to a request of the earlier session", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const next = reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: otherPage(["x"], "x") });
    const late: AccountDeviceListEvent[] = [
      { type: "ENDED", ids: ["x"], identity: 0 },
      { type: "OTHERS_ENDED", ids: ["x"], generation: start.generation, identity: 0 },
      { type: "REFRESHED", page: firstPage(["a"]), identity: 0 },
      { type: "REFRESH_FAILED", identity: 0 },
      { type: "MORE_LOADED", page: { sessions: [session("c")], nextCursor: null }, generation: start.generation, identity: 0 },
      { type: "ACCESS_LOST", view: "SIGNED_OUT", identity: 0 },
      { type: "SESSION_CHANGED", identity: 0 },
    ];
    for (const event of late) expect(reduceAccountDeviceList(next, event)).toBe(next);
  });

  it("clears the list on a refused confirmation, keeps it clear if the reload fails, and then shows the new session", () => {
    const start = initialAccountDeviceListState(firstPage(["a"], "a"));
    const changed = reduceAccountDeviceList(start, { type: "SESSION_CHANGED", identity: 0 });
    expect(changed).toMatchObject({ view: "UNAVAILABLE", current: null, others: [], nextCursor: null, sessionId: null, identity: 1 });

    for (const failure of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED", identity: 1 }] as const) {
      expect(reduceAccountDeviceList(changed, failure)).toMatchObject({ view: "UNAVAILABLE", current: null, others: [] });
    }
    const loaded = reduceAccountDeviceList(changed, { type: "SERVER_PAGE", page: otherPage(["x"]) });
    expect(loaded).toMatchObject({ view: "READY", identity: 1, sessionId: "other-current" });
    expect(idsOf(loaded)).toEqual(["x"]);
  });
});
