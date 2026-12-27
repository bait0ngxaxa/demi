import "server-only";

export const GLOBAL_RATE_LIMIT_EXHAUSTED_EVENT = "demi.global_rate_limit_exhausted";

/** Limits shared by every user: when one is full, everyone is refused. Per-user and per-IP limits stay silent. */
const SYSTEM_WIDE_CATEGORIES: ReadonlySet<string> = new Set([
  "GLOBAL",
  "ONBOARD_GLOBAL",
  "ACCOUNT_STATUS_GLOBAL",
  "REACHABILITY_REFRESH_GLOBAL",
]);

/** Start of the last window logged per category: at most one entry for each category above. */
const lastLoggedWindows = new Map<string, number>();

/**
 * Logs a refusal by a system-wide limit once per category and window in this process. The stored hit count is capped,
 * so it cannot identify the first refusal. Only the category is logged: no principal, key hash, IP or identity.
 */
export function reportGlobalRateLimitExhausted(category: string, windowStart: Date): void {
  if (!SYSTEM_WIDE_CATEGORIES.has(category)) return;
  const startedAt = windowStart.getTime();
  // A late request of an earlier window is not a new condition either.
  if ((lastLoggedWindows.get(category) ?? -Infinity) >= startedAt) return;
  lastLoggedWindows.set(category, startedAt);
  console.warn(GLOBAL_RATE_LIMIT_EXHAUSTED_EVENT, { category });
}
