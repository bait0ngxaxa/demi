import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors/application-error";

import { isTransientTransactionError, isUniqueConstraintViolation } from "./transaction-error";

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("database error", { code, clientVersion: "6.19.3", meta });
const unknown = (message: string) =>
  new Prisma.PrismaClientUnknownRequestError(message, { clientVersion: "6.19.3" });

/** Shape produced by Prisma 6.19.3 for a deadlock on an ORM write. */
const ormDeadlockMessage =
  'Error occurred during query execution:\nConnectorError(ConnectorError { user_facing_error: None, kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected", severity: "ERROR", detail: Some("Process 1 waits for ShareLock"), column: None, hint: None }), transient: false })';

describe("isTransientTransactionError", () => {
  it.each<[string, unknown]>([
    ["P2034", known("P2034")],
    ["raw 40001", known("P2010", { code: "40001", message: "could not serialize access" })],
    ["raw 40P01", known("P2010", { code: "40P01", message: "deadlock detected" })],
    ["raw 40P01 in meta.sqlState", known("P2010", { sqlState: "40P01" })],
    ["ORM deadlock", unknown(ormDeadlockMessage)],
  ])("accepts %s", (_name, error) => {
    expect(isTransientTransactionError(error)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["check violation", known("P2010", { code: "23514" })],
    ["invalid SQL", known("P2010", { code: "42601" })],
    ["raw unique violation", known("P2010", { code: "23505" })],
    ["unknown SQLSTATE", known("P2010", { code: "ZZZZZ" })],
    ["missing metadata", known("P2010")],
    ["non-string SQLSTATE", known("P2010", { code: 40001 })],
    ["SQLSTATE only in the message", known("P2010", { message: "40P01" })],
    ["matching meta on another code", known("P2003", { code: "40001" })],
    ["unique violation", known("P2002", { modelName: "Person", target: ["identityKeyHash"] })],
    ...["P1001", "P1002", "P1017", "P2003", "P2024", "P2025", "P2028"].map((code): [string, unknown] => [code, known(code)]),
    ["ORM check violation", unknown('PostgresError { code: "23514", message: "violates check constraint" }')],
    ["row data that quotes a deadlock", unknown('PostgresError { code: "23514", detail: Some("(PostgresError { code: \\"40P01\\", x)") }')],
    ["connection loss", new Prisma.PrismaClientInitializationError("cannot connect", "6.19.3", "P1001")],
    ["engine crash", new Prisma.PrismaClientRustPanicError("panic", "6.19.3")],
    ["plain object P2034", { code: "P2034" }],
    ["plain object 40P01", { code: "40P01", meta: { code: "40P01" }, message: ormDeadlockMessage }],
    ["Error with a code", Object.assign(new Error(ormDeadlockMessage), { code: "P2034" })],
    ["wrapped cause", new InfrastructureError("wrapped", { cause: known("P2034") })],
    ["authentication", new UnauthenticatedError()],
    ["authorization", new ForbiddenError()],
    ["validation", new ValidationError("invalid")],
    ["business conflict", new ConflictError("stale")],
    ["null", null],
    ["undefined", undefined],
  ])("rejects %s", (_name, error) => {
    expect(isTransientTransactionError(error)).toBe(false);
  });
});

describe("isUniqueConstraintViolation", () => {
  it("accepts only a real Prisma P2002", () => {
    expect(isUniqueConstraintViolation(known("P2002"))).toBe(true);
    expect(isUniqueConstraintViolation(known("P2034"))).toBe(false);
    expect(isUniqueConstraintViolation(known("P2010", { code: "23505" }))).toBe(false);
    expect(isUniqueConstraintViolation({ code: "P2002" })).toBe(false);
  });
});
