import type { AccountProviderConfirmation, AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

/**
 * The list the person sees, reconciled from three sources: the page rendered by the server (again after every
 * mutation, through revalidation), an explicit refresh, and further cursor pages.
 *
 * A revoked session never becomes active again, so its id goes to `endedIds` and no later response can bring it back.
 * `generation` changes whenever the list restarts from its first page. An answer to a request made before that is older
 * than the page on screen: it is dropped, and the result of a sign-out only removes what it ended.
 *
 * Everything here belongs to one current session. When the verified current session is another one (another account, or
 * a new sign-in of the same one), `identity` changes, nothing is carried over, and answers to requests made under the
 * earlier identity are ignored.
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
  /** The current session the list belongs to; kept while the list itself is unavailable. Null when not known. */
  sessionId: string | null;
  identity: number;
  /** Cutoff of the stale group, from the first page of this list; later pages do not move it. */
  staleBefore: string;
  /** Server state of the whole account. UNKNOWN only until the next page that the server could read. */
  providerConfirmation: AccountProviderConfirmation;
  /** The latest attempt to reload the list failed; what is shown is older. */
  stale: boolean;
};

export type AccountDeviceListEvent =
  | { type: "SERVER_PAGE"; page: AccountSessionPage | null }
  | { type: "REFRESHED"; page: AccountSessionPage; generation: number; identity: number }
  | { type: "REFRESH_FAILED"; generation: number; identity: number }
  | { type: "MORE_LOADED"; page: AccountSessionPage; generation: number; identity: number }
  | { type: "ENDED"; ids: readonly string[]; identity: number }
  /** `ids` and `generation` are those on screen when the person confirmed. */
  | { type: "OTHERS_ENDED"; ids: readonly string[]; generation: number; identity: number; providerConfirmation: AccountProviderConfirmation }
  | { type: "ACCESS_LOST"; view: "SIGNED_OUT" | "FORBIDDEN"; identity: number }
  /** The server refused an operation because this list belongs to an earlier session. */
  | { type: "SESSION_CHANGED"; identity: number };

const providerConfirmationOf = (page: AccountSessionPage): AccountProviderConfirmation =>
  page.providerConfirmationPending ? "PENDING" : "SETTLED";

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
  const changed = state.sessionId !== null && state.sessionId !== current.id;
  const endedIds = changed ? new Set<string>() : state.endedIds;
  return {
    ...state,
    view: "READY",
    sessionId: current.id,
    identity: changed ? state.identity + 1 : state.identity,
    endedIds,
    current,
    others: otherSessions(page.sessions, endedIds),
    nextCursor: page.nextCursor,
    staleBefore: page.staleBefore,
    providerConfirmation: providerConfirmationOf(page),
    generation: state.generation + 1,
    stale: false,
  };
}

function withoutEnded(state: AccountDeviceListState, ids: readonly string[]): AccountDeviceListState {
  const endedIds = new Set([...state.endedIds, ...ids]);
  return { ...state, endedIds, others: state.others.filter(({ id }) => !endedIds.has(id)) };
}

/**
 * The other sessions in two groups, both in list order. ISO instants from the server compare as text. The server lists
 * recent sessions before stale ones, so once a stale one is loaded every recent one is too.
 */
export function groupOtherDevices(
  { others, staleBefore }: Pick<AccountDeviceListState, "others" | "staleBefore">,
): { recent: AccountSessionSummary[]; stale: AccountSessionSummary[] } {
  return {
    recent: others.filter(({ lastObservedAt }) => lastObservedAt >= staleBefore),
    stale: others.filter(({ lastObservedAt }) => lastObservedAt < staleBefore),
  };
}

export function initialAccountDeviceListState(page: AccountSessionPage | null): AccountDeviceListState {
  const empty: AccountDeviceListState = {
    view: "UNAVAILABLE", serverPage: page, current: null, others: [], nextCursor: null, endedIds: new Set(), generation: 0,
    sessionId: null, identity: 0, staleBefore: "", providerConfirmation: "UNKNOWN", stale: false,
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
  if ("identity" in event && event.identity !== state.identity) return state;
  if (state.view === "SIGNED_OUT" || state.view === "FORBIDDEN") return state;

  switch (event.type) {
    case "REFRESHED":
      if (event.generation !== state.generation) return state;
      return withFirstPage(state, event.page);
    case "REFRESH_FAILED":
      if (event.generation !== state.generation) return state;
      return { ...state, stale: state.view === "READY" };
    case "MORE_LOADED":
      if (event.generation !== state.generation) return state;
      // Only a first page carries the current session: the server answers with one when the cursor is no longer usable.
      if (event.page.sessions.some(({ isCurrent }) => isCurrent)) return withFirstPage(state, event.page);
      return {
        ...state,
        others: otherSessions([...state.others, ...event.page.sessions], state.endedIds),
        nextCursor: event.page.nextCursor,
        providerConfirmation: providerConfirmationOf(event.page),
      };
    case "ENDED":
      return withoutEnded(state, event.ids);
    case "OTHERS_ENDED": {
      const next = withoutEnded(state, event.ids);
      // Pages not loaded yet were revoked too, unless a newer first page has already replaced the list. That page also
      // read the account's provider state later than this result did, so the result neither clears nor recreates it.
      return event.generation === state.generation
        ? { ...next, nextCursor: null, providerConfirmation: event.providerConfirmation }
        : next;
    }
    case "ACCESS_LOST":
      return { ...state, view: event.view, current: null, others: [], nextCursor: null };
    case "SESSION_CHANGED":
      return {
        ...state, view: "UNAVAILABLE", current: null, others: [], nextCursor: null, endedIds: new Set(),
        generation: state.generation + 1, sessionId: null, identity: state.identity + 1,
        staleBefore: "", providerConfirmation: "UNKNOWN", stale: false,
      };
  }
}
