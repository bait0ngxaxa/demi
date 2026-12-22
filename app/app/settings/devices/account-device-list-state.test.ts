import { describe, expect, it } from "vitest";

import type { AccountProviderConfirmation, AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

import { groupOtherDevices, initialAccountDeviceListState, reduceAccountDeviceList, type AccountDeviceListEvent, type AccountDeviceListState } from "./account-device-list-state";

const server = { staleBefore: "2026-09-23T03:24:00.000Z", providerConfirmationPending: false };

function session(id: string, isCurrent = false): AccountSessionSummary {
  return {
    id, isCurrent, deviceType: "DESKTOP", browserName: "Chrome", osName: "Windows", clientType: "WEB",
    firstObservedAt: "2026-12-20T02:30:00.000Z", lastObservedAt: "2026-12-22T03:24:00.000Z",
  };
}

function firstPage(ids: readonly string[], nextCursor: string | null = null): AccountSessionPage {
  return { sessions: [session("current", true), ...ids.map((id) => session(id))], nextCursor, ...server };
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
    const state = initialAccountDeviceListState({ sessions: [session("a")], nextCursor: null, ...server });

    expect(state).toMatchObject({ view: "UNAVAILABLE", current: null, others: [] });
  });

  it("appends the next page without duplicates and stops at the last page", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const next = reduceAccountDeviceList(start, {
      type: "MORE_LOADED", generation: start.generation, identity: 0, page: { sessions: [session("b"), session("c")], nextCursor: null, ...server },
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
      type: "MORE_LOADED", generation: start.generation, identity: 0, page: { sessions: [session("c")], nextCursor: "c", ...server },
    });

    expect(late).toBe(refreshed);
  });

  it("keeps a revoked session out of every later response", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const ended = reduceAccountDeviceList(start, { type: "ENDED", ids: ["a"], identity: 0 });
    expect(idsOf(ended)).toEqual(["b"]);

    const stale = firstPage(["a", "b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "REFRESHED", page: stale, generation: ended.generation, identity: 0 }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "SERVER_PAGE", page: stale }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, {
      type: "MORE_LOADED", generation: ended.generation, identity: 0, page: { sessions: [session("a"), session("c")], nextCursor: null, ...server },
    }))).toEqual(["b", "c"]);
  });

  it("ends the sessions on screen, whichever of the result and the new page arrives first", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const event = { type: "OTHERS_ENDED", ids: ["a", "b"], generation: start.generation, identity: 0, providerConfirmation: "SETTLED" } as const;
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
    for (const event of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED", generation: start.generation, identity: 0 }] as const) {
      const failed = reduceAccountDeviceList(start, event);
      expect(failed).toMatchObject({ view: "READY", stale: true });
      expect(idsOf(failed)).toEqual(["a"]);
      expect(reduceAccountDeviceList(failed, { type: "REFRESHED", page: firstPage(["a"]), generation: failed.generation, identity: 0 }).stale).toBe(false);
    }
  });

  it("recovers from an unavailable first load", () => {
    const start = initialAccountDeviceListState(null);
    expect(start.view).toBe("UNAVAILABLE");
    expect(reduceAccountDeviceList(start, { type: "REFRESHED", page: firstPage(["a"]), generation: start.generation, identity: 0 }).view).toBe("READY");
  });

  it("clears private data once access is lost and ignores later pages", () => {
    const lost = reduceAccountDeviceList(initialAccountDeviceListState(firstPage(["a"])), { type: "ACCESS_LOST", view: "SIGNED_OUT", identity: 0 });
    expect(lost).toMatchObject({ view: "SIGNED_OUT", current: null, others: [], nextCursor: null });
    expect(reduceAccountDeviceList(lost, { type: "SERVER_PAGE", page: firstPage(["a"]) })).toMatchObject({ view: "SIGNED_OUT", others: [] });
    expect(reduceAccountDeviceList(lost, { type: "REFRESHED", page: firstPage(["a"]), generation: lost.generation, identity: 0 })).toBe(lost);
  });
});

describe("another current session", () => {
  const otherPage = (ids: readonly string[], nextCursor: string | null = null): AccountSessionPage => ({
    sessions: [session("other-current", true), ...ids.map((id) => session(id))], nextCursor, ...server,
  });

  it.each(["SERVER_PAGE", "REFRESHED"] as const)("starts over when %s belongs to another current session", (type) => {
    const start = reduceAccountDeviceList(initialAccountDeviceListState(firstPage(["a", "b"], "b")), { type: "ENDED", ids: ["a"], identity: 0 });
    // The id "a" cannot collide in practice; it shows that nothing of the earlier list filters the new one.
    const next = reduceAccountDeviceList(start, { type, page: otherPage(["a", "x"], "x"), generation: start.generation, identity: 0 });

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
      { type: "OTHERS_ENDED", ids: ["x"], generation: start.generation, identity: 0, providerConfirmation: "PENDING" },
      { type: "REFRESHED", page: firstPage(["a"]), generation: next.generation, identity: 0 },
      { type: "REFRESH_FAILED", generation: next.generation, identity: 0 },
      { type: "MORE_LOADED", page: { sessions: [session("c")], nextCursor: null, ...server }, generation: start.generation, identity: 0 },
      { type: "ACCESS_LOST", view: "SIGNED_OUT", identity: 0 },
      { type: "SESSION_CHANGED", identity: 0 },
    ];
    for (const event of late) expect(reduceAccountDeviceList(next, event)).toBe(next);
  });

  it("clears the list on a refused confirmation, keeps it clear if the reload fails, and then shows the new session", () => {
    const start = initialAccountDeviceListState(firstPage(["a"], "a"));
    const changed = reduceAccountDeviceList(start, { type: "SESSION_CHANGED", identity: 0 });
    expect(changed).toMatchObject({ view: "UNAVAILABLE", current: null, others: [], nextCursor: null, sessionId: null, identity: 1 });

    for (const failure of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED", generation: changed.generation, identity: 1 }] as const) {
      expect(reduceAccountDeviceList(changed, failure)).toMatchObject({ view: "UNAVAILABLE", current: null, others: [] });
    }
    const loaded = reduceAccountDeviceList(changed, { type: "SERVER_PAGE", page: otherPage(["x"]) });
    expect(loaded).toMatchObject({ view: "READY", identity: 1, sessionId: "other-current" });
    expect(idsOf(loaded)).toEqual(["x"]);
  });
});

describe("stale group", () => {
  const observed = (id: string, lastObservedAt: string): AccountSessionSummary => ({ ...session(id), lastObservedAt });
  const pageOf = (others: readonly AccountSessionSummary[], nextCursor: string | null = null): AccountSessionPage =>
    ({ sessions: [session("current", true), ...others], nextCursor, ...server });
  const groupIds = (state: AccountDeviceListState) => {
    const { recent, stale } = groupOtherDevices(state);
    return [recent.map(({ id }) => id), stale.map(({ id }) => id)];
  };

  it("splits at the server's cutoff, which itself is still recent", () => {
    const state = initialAccountDeviceListState(pageOf([observed("at", server.staleBefore), observed("before", "2026-09-23T03:23:59.999Z")]));
    expect(groupIds(state)).toEqual([["at"], ["before"]]);
  });

  it("never moves the current session into the group, however old its observation", () => {
    const state = initialAccountDeviceListState({
      ...pageOf([]), sessions: [{ ...observed("current", "2020-01-01T00:00:00.000Z"), isCurrent: true }],
    });
    expect(state.current?.id).toBe("current");
    expect(groupIds(state)).toEqual([[], []]);
  });

  it("keeps the first page's cutoff while the list is extended, and takes the new one when it restarts", () => {
    const start = initialAccountDeviceListState(pageOf([observed("a", server.staleBefore)], "a"));
    const later = "2026-09-24T00:00:00.000Z";
    const extended = reduceAccountDeviceList(start, {
      type: "MORE_LOADED", generation: start.generation, identity: 0,
      page: { ...server, sessions: [observed("b", "2026-09-01T00:00:00.000Z")], nextCursor: null, staleBefore: later },
    });
    expect(groupIds(extended)).toEqual([["a"], ["b"]]);
    const restarted = reduceAccountDeviceList(extended, {
      type: "REFRESHED", generation: extended.generation, identity: 0, page: { ...pageOf([observed("b", "2026-12-22T00:00:00.000Z"), observed("a", server.staleBefore)]), staleBefore: later },
    });
    // "b" was observed again, so it is a recent device now.
    expect(groupIds(restarted)).toEqual([["b"], ["a"]]);
  });
});

describe("provider confirmation", () => {
  const pending = (value: boolean): AccountSessionPage => ({ ...firstPage(["a"]), providerConfirmationPending: value });
  const ended = (state: AccountDeviceListState, generation: number, providerConfirmation: AccountProviderConfirmation) => reduceAccountDeviceList(state, {
    type: "OTHERS_ENDED", ids: ["a"], generation, identity: 0, providerConfirmation,
  });

  it("follows every page of the server, further pages included", () => {
    const start = initialAccountDeviceListState(pending(true));
    const { generation } = start;
    const more = (value: boolean): AccountDeviceListEvent => ({ type: "MORE_LOADED", generation, identity: 0, page: { ...pending(value), sessions: [session("b")] } });
    expect(start.providerConfirmation).toBe("PENDING");
    expect(reduceAccountDeviceList(start, more(true)).providerConfirmation).toBe("PENDING");
    expect(reduceAccountDeviceList(start, more(false)).providerConfirmation).toBe("SETTLED");
    expect(reduceAccountDeviceList(start, { type: "REFRESHED", page: pending(true), generation, identity: 0 }).providerConfirmation).toBe("PENDING");
    expect(reduceAccountDeviceList(start, { type: "REFRESHED", page: pending(false), generation, identity: 0 }).providerConfirmation).toBe("SETTLED");
    expect(reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: pending(false) }).providerConfirmation).toBe("SETTLED");
  });

  it("keeps the last known state when the server cannot be read", () => {
    const start = initialAccountDeviceListState(pending(true));
    for (const event of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED", generation: start.generation, identity: 0 }] as const) {
      expect(reduceAccountDeviceList(start, event)).toMatchObject({ providerConfirmation: "PENDING", stale: true });
    }
  });

  it.each(["SETTLED", "PENDING", "UNKNOWN"] as const)("takes a sign-out's %s answer while no newer page has arrived", (answer) => {
    for (const before of [true, false]) {
      const start = initialAccountDeviceListState(pending(before));
      expect(ended(start, start.generation, answer).providerConfirmation).toBe(answer);
    }
  });

  // Before the review of PR #135 a late failed answer added the warning to a newer settled page. That page read the
  // account after the answer did, so the warning was already resolved and nothing on screen would have removed it.
  it.each([
    [true, "PENDING", "SETTLED"], [true, "PENDING", "UNKNOWN"], [false, "SETTLED", "PENDING"], [false, "SETTLED", "UNKNOWN"],
  ] as const)("keeps a newer page (pending %s, so %s) when an older sign-out answers %s", (pagePending, expected, answer) => {
    const start = initialAccountDeviceListState(pending(!pagePending));
    const newer = reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: pending(pagePending) });
    const late = ended(newer, start.generation, answer);
    expect(late.providerConfirmation).toBe(expected);
    // What it ended is still ended.
    expect(idsOf(late)).toEqual([]);
  });

  it("drops a refresh that was requested before the page on screen", () => {
    const start = initialAccountDeviceListState(pending(false));
    const newer = reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: pending(true) });
    expect(reduceAccountDeviceList(newer, { type: "REFRESHED", page: pending(false), generation: start.generation, identity: 0 })).toBe(newer);
    expect(reduceAccountDeviceList(newer, { type: "REFRESH_FAILED", generation: start.generation, identity: 0 })).toBe(newer);
  });

  it("belongs to one signed-in session", () => {
    const start = initialAccountDeviceListState(pending(true));
    const changed = reduceAccountDeviceList(start, { type: "SESSION_CHANGED", identity: 0 });
    expect(changed).toMatchObject({ view: "UNAVAILABLE", providerConfirmation: "UNKNOWN" });
    expect(ended(changed, start.generation, "PENDING")).toBe(changed);
  });
});
