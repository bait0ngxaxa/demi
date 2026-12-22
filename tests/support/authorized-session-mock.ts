import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";

/** Unit-test counterpart of signedInActor: binds the exact actor object to a session that only the mock below knows. */
export function boundActor<T extends ActorContext>(actor: T): T {
  bindVerifiedAccountSession(actor, "a".repeat(64) as AccountSessionHash);
  return actor;
}

type QueryRaw = (query: TemplateStringsArray | { strings: readonly string[] }, ...values: unknown[]) => unknown;

/**
 * An in-memory transaction client that answers the ADR-0041 session statements with an unrevoked session of an
 * eligible account and passes every other statement through. Domain unit tests use it to reach their own rules; the
 * session rules themselves are tested on PostgreSQL (sensitive-session-authorization.integration.test.ts).
 */
export function withAuthorizedSession<T extends object>(transaction: T): T {
  const domainQueryRaw = (transaction as { $queryRaw?: QueryRaw }).$queryRaw;
  const $queryRaw: QueryRaw = (query, ...values) => {
    const sql = ("strings" in query ? query.strings : query).join("?");
    if (/FROM "(?:User|AccountSession)"/u.test(sql)) return Promise.resolve([{ id: "session", generation: 0 }]);
    if (!domainQueryRaw) throw new Error("Unexpected raw statement");
    return domainQueryRaw(query, ...values);
  };
  return { ...transaction, $queryRaw };
}
