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

/**
 * For error mapping only: the database refused the write because of a concurrent or already committed one, so the safe
 * answer is a CONFLICT. It does not mean that running the operation again is useful or allowed.
 */
export function isTransactionConflictError(error: unknown): boolean {
  return isTransientTransactionError(error) || isUniqueConstraintViolation(error);
}

/**
 * One unique constraint, named as Prisma reports it on P2002: `model` is the model of the failed client call (for a
 * nested create, the outer one) and `fields` the indexed columns; an expression index reports its SQL text instead.
 */
export type UniqueConstraint = {
  [Model in Prisma.ModelName]: {
    readonly model: Model;
    readonly fields: readonly Extract<keyof Prisma.TypeMap["model"][Model]["payload"]["scalars"], string>[];
  };
}[Prisma.ModelName] | { readonly model: Prisma.ModelName; readonly expression: string };

/** Fails closed: a violation without usable `meta.modelName` and `meta.target` matches nothing. */
export function violatesUniqueConstraint(error: unknown, constraints: readonly UniqueConstraint[]): boolean {
  if (!isUniqueConstraintViolation(error)) return false;
  const { modelName, target } = error.meta ?? {};
  if (typeof modelName !== "string" || !Array.isArray(target) || target.length === 0) return false;
  const violated = new Set<unknown>(target);
  return constraints.some((constraint) => {
    const fields: readonly string[] = "expression" in constraint ? [constraint.expression] : constraint.fields;
    return constraint.model === modelName && fields.length === violated.size && fields.every((field) => violated.has(field));
  });
}
