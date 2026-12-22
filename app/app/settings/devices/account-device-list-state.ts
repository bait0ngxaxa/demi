import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

/**
 * The list the person sees, reconciled from three sources: the page rendered by the server (again after every
 * mutation, through revalidation), an explicit refresh, and further cursor pages.
 *
 * A revoked session never becomes active again, so its id goes to `endedIds` and no later response can bring it back.
 * `generation` changes whenever the list restarts from its first page; a cursor page requested before that is dropped.
 */
export type AccountDeviceListState = {
  view: "READY" | "UNAVAILABLE" | "SIGNED_OUT" | "FORBIDDEN";
  /** The server-rendered page already taken into this state, compared by identity. */
  serverPage: AccountSessionPage | null;
  current: AccountSessionSummary | null;
  others: readonly AccountSessionSummary[];
  nextCursor: string | null;
  endedIds: ReadonlySet<string>;
  generation: number;
  /** The latest attempt to reload the list failed; what is shown is older. */
  stale: boolean;
};

export type AccountDeviceListEvent =
  | { type: "SERVER_PAGE"; page: AccountSessionPage | null }
  | { type: "REFRESHED"; page: AccountSessionPage }
  | { type: "REFRESH_FAILED" }
  | { type: "MORE_LOADED"; page: AccountSessionPage; generation: number }
  | { type: "ENDED"; ids: readonly string[] }
  /** `ids` and `generation` are those on screen when the person confirmed. */
  | { type: "OTHERS_ENDED"; ids: readonly string[]; generation: number }
  | { type: "ACCESS_LOST"; view: "SIGNED_OUT" | "FORBIDDEN" };

function otherSessions(
  sessions: readonly AccountSessionSummary[],
  endedIds: ReadonlySet<string>,
): AccountSessionSummary[] {
  const byId = new Map<string, AccountSessionSummary>();
  for (const session of sessions) {
    if (!session.isCurrent && !endedIds.has(session.id) && !byId.has(session.id)) byId.set(session.id, session);
  }
  return [...byId.values()];
}

function withFirstPage(state: AccountDeviceListState, page: AccountSessionPage): AccountDeviceListState {
  const current = page.sessions.find(({ isCurrent }) => isCurrent);
  // Without a verified current session nothing here is safe to act on; never guess one from metadata.
  if (!current) return { ...state, view: "UNAVAILABLE", current: null, others: [], nextCursor: null, generation: state.generation + 1 };
  return {
    ...state,
    view: "READY",
    current,
    others: otherSessions(page.sessions, state.endedIds),
    nextCursor: page.nextCursor,
    generation: state.generation + 1,
    stale: false,
  };
}

function withoutEnded(state: AccountDeviceListState, ids: readonly string[]): AccountDeviceListState {
  const endedIds = new Set([...state.endedIds, ...ids]);
  return { ...state, endedIds, others: state.others.filter(({ id }) => !endedIds.has(id)) };
}

export function initialAccountDeviceListState(page: AccountSessionPage | null): AccountDeviceListState {
  const empty: AccountDeviceListState = {
    view: "UNAVAILABLE", serverPage: page, current: null, others: [], nextCursor: null, endedIds: new Set(), generation: 0, stale: false,
  };
  return page ? withFirstPage(empty, page) : empty;
}

export function reduceAccountDeviceList(
  state: AccountDeviceListState,
  event: AccountDeviceListEvent,
): AccountDeviceListState {
  if (event.type === "SERVER_PAGE") {
    const seen = { ...state, serverPage: event.page };
    if (state.view === "SIGNED_OUT" || state.view === "FORBIDDEN") return seen;
    if (event.page) return withFirstPage(seen, event.page);
    return { ...seen, stale: state.view === "READY" };
  }
  if (state.view === "SIGNED_OUT" || state.view === "FORBIDDEN") return state;

  switch (event.type) {
    case "REFRESHED":
      return withFirstPage(state, event.page);
    case "REFRESH_FAILED":
      return { ...state, stale: state.view === "READY" };
    case "MORE_LOADED":
      if (event.generation !== state.generation) return state;
      // Only a first page carries the current session: the server answers with one when the cursor is no longer usable.
      if (event.page.sessions.some(({ isCurrent }) => isCurrent)) return withFirstPage(state, event.page);
      return {
        ...state,
        others: otherSessions([...state.others, ...event.page.sessions], state.endedIds),
        nextCursor: event.page.nextCursor,
      };
    case "ENDED":
      return withoutEnded(state, event.ids);
    case "OTHERS_ENDED": {
      const next = withoutEnded(state, event.ids);
      // Pages not loaded yet were revoked too, unless a newer first page has already replaced the list.
      return event.generation === state.generation ? { ...next, nextCursor: null } : next;
    }
    case "ACCESS_LOST":
      return { ...state, view: event.view, current: null, others: [], nextCursor: null };
  }
}
