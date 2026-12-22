import { describe, expect, it } from "vitest";

import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

import { initialAccountDeviceListState, reduceAccountDeviceList, type AccountDeviceListState } from "./account-device-list-state";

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
      type: "MORE_LOADED", generation: start.generation, page: { sessions: [session("b"), session("c")], nextCursor: null },
    });

    expect(idsOf(next)).toEqual(["a", "b", "c"]);
    expect(next.nextCursor).toBeNull();
  });

  it("restarts from the first page when the server no longer accepts the cursor", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "gone"], "gone"));
    const next = reduceAccountDeviceList(start, {
      type: "MORE_LOADED", generation: start.generation, page: firstPage(["a", "c"], null),
    });

    expect(next.current?.id).toBe("current");
    expect(idsOf(next)).toEqual(["a", "c"]);
    expect(next.nextCursor).toBeNull();
  });

  it("drops a page requested before the list restarted", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const refreshed = reduceAccountDeviceList(start, { type: "SERVER_PAGE", page: firstPage(["a"]) });
    const late = reduceAccountDeviceList(refreshed, {
      type: "MORE_LOADED", generation: start.generation, page: { sessions: [session("c")], nextCursor: "c" },
    });

    expect(late).toBe(refreshed);
  });

  it("keeps a revoked session out of every later response", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const ended = reduceAccountDeviceList(start, { type: "ENDED", ids: ["a"] });
    expect(idsOf(ended)).toEqual(["b"]);

    const stale = firstPage(["a", "b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "REFRESHED", page: stale }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, { type: "SERVER_PAGE", page: stale }))).toEqual(["b"]);
    expect(idsOf(reduceAccountDeviceList(ended, {
      type: "MORE_LOADED", generation: ended.generation, page: { sessions: [session("a"), session("c")], nextCursor: null },
    }))).toEqual(["b", "c"]);
  });

  it("ends the sessions on screen, whichever of the result and the new page arrives first", () => {
    const start = initialAccountDeviceListState(firstPage(["a", "b"], "b"));
    const event = { type: "OTHERS_ENDED", ids: ["a", "b"], generation: start.generation } as const;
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
    for (const event of [{ type: "SERVER_PAGE", page: null }, { type: "REFRESH_FAILED" }] as const) {
      const failed = reduceAccountDeviceList(start, event);
      expect(failed).toMatchObject({ view: "READY", stale: true });
      expect(idsOf(failed)).toEqual(["a"]);
      expect(reduceAccountDeviceList(failed, { type: "REFRESHED", page: firstPage(["a"]) }).stale).toBe(false);
    }
  });

  it("recovers from an unavailable first load", () => {
    const start = initialAccountDeviceListState(null);
    expect(start.view).toBe("UNAVAILABLE");
    expect(reduceAccountDeviceList(start, { type: "REFRESHED", page: firstPage(["a"]) }).view).toBe("READY");
  });

  it("clears private data once access is lost and ignores later pages", () => {
    const lost = reduceAccountDeviceList(initialAccountDeviceListState(firstPage(["a"])), { type: "ACCESS_LOST", view: "SIGNED_OUT" });
    expect(lost).toMatchObject({ view: "SIGNED_OUT", current: null, others: [], nextCursor: null });
    expect(reduceAccountDeviceList(lost, { type: "SERVER_PAGE", page: firstPage(["a"]) })).toMatchObject({ view: "SIGNED_OUT", others: [] });
    expect(reduceAccountDeviceList(lost, { type: "REFRESHED", page: firstPage(["a"]) })).toBe(lost);
  });
});
