import "server-only";

import { Prisma } from "@prisma/client";

/** PostgreSQL serialization_failure and deadlock_detected: the server rolled the whole transaction back. */
const TRANSIENT_SQLSTATES: ReadonlySet<string> = new Set(["40001", "40P01"]);

/**
 * Prisma 6 reports a deadlock on an ORM statement (unlike one on a raw query) as an unknown request error with no code
 * and no meta, so the engine's own `PostgresError { code: "40P01", … }` text is the only evidence. Quotes inside values
 * are escaped in that text (`\"`), so row data cannot produce this unescaped sequence.
 */
const ENGINE_DEADLOCK_PATTERN = /PostgresError \{ code: "40P01", /;

/** SQLSTATE of a failed raw query (`P2010`), read only from the structured metadata of a real Prisma error. */
function rawQuerySqlState(error: Prisma.PrismaClientKnownRequestError): string | null {
  if (error.code !== "P2010") return null;
  const sqlState = error.meta?.code ?? error.meta?.sqlState;
  return typeof sqlState === "string" ? sqlState : null;
}

/**
 * True only when PostgreSQL confirmed that it aborted the transaction because of a concurrent one (P2034, or SQLSTATE
 * 40001 / 40P01). Connection loss, timeouts (P1001, P1017, P2024, P2028) and unknown commit outcomes are never
 * transient here: they do not prove a rollback.
 */
export function isTransientTransactionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") return true;
    const sqlState = rawQuerySqlState(error);
    return sqlState !== null && TRANSIENT_SQLSTATES.has(sqlState);
  }
  return error instanceof Prisma.PrismaClientUnknownRequestError && ENGINE_DEADLOCK_PATTERN.test(error.message);
}

export function isUniqueConstraintViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
