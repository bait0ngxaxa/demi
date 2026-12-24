import { Prisma, type PrismaClient } from "@prisma/client";

import { backendPid } from "./postgres-locks";

type Transaction = Prisma.TransactionClient;
type Transact = <T>(operation: (transaction: Transaction) => Promise<T>, options?: object) => Promise<T>;

export type AttemptHooks = {
  /** Runs inside the transaction before the operation; may return a wrapped client for it. */
  begin?: (attempt: number, transaction: Transaction) => Promise<Transaction | void>;
  /** Runs inside the transaction after the operation and before the commit; throwing aborts the attempt. */
  beforeCommit?: (attempt: number, transaction: Transaction) => Promise<void>;
};

export type ObservedDatabase = {
  database: PrismaClient;
  attempts: () => number;
  /** What each aborted attempt ended with, exactly as Prisma threw it. */
  failures: readonly unknown[];
};

/** The same client, with every interactive transaction observed. The service keeps its own options and retry policy. */
export function observeTransactions(client: PrismaClient, hooks: AttemptHooks): ObservedDatabase {
  let attempts = 0;
  const failures: unknown[] = [];
  const transact = client.$transaction.bind(client) as Transact;
  const observed: Transact = (operation, options) => {
    const attempt = attempts += 1;
    return transact(async (transaction) => {
      const supplied = await hooks.begin?.(attempt, transaction) ?? transaction;
      const result = await operation(supplied);
      await hooks.beforeCommit?.(attempt, transaction);
      return result;
    }, { ...options, timeout: 15_000 }).catch((error: unknown) => {
      failures.push(error);
      throw error;
    });
  };
  const database = new Proxy(client, {
    get: (target, property) => property === "$transaction" ? observed : Reflect.get(target, property, target) as unknown,
  });
  return { database, attempts: () => attempts, failures };
}

export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

/** Holds the first transaction open after all its statements, until `release`. */
export function holdFirstCommit(client: PrismaClient): ObservedDatabase & { held: Promise<number>; release: () => void } {
  const held = deferred<number>();
  const gate = deferred();
  const observed = observeTransactions(client, {
    beforeCommit: async (attempt, transaction) => {
      if (attempt !== 1) return;
      held.resolve(await backendPid(transaction));
      await gate.promise;
    },
  });
  return { ...observed, held: held.promise, release: () => gate.resolve() };
}

/** Reports the backend of the first transaction before its first statement. */
export function reportFirstBackend(client: PrismaClient): ObservedDatabase & { started: Promise<number> } {
  const started = deferred<number>();
  const observed = observeTransactions(client, {
    begin: async (attempt, transaction) => {
      if (attempt === 1) started.resolve(await backendPid(transaction));
    },
  });
  return { ...observed, started: started.promise };
}

/** The three ways Prisma reports that PostgreSQL aborted a transaction because of a concurrent one. */
export const transientErrors = [
  ["P2034", () => new Prisma.PrismaClientKnownRequestError("write conflict", { code: "P2034", clientVersion: "test" })],
  ["raw 40001", () => new Prisma.PrismaClientKnownRequestError("raw query failed", { code: "P2010", clientVersion: "test", meta: { code: "40001" } })],
  ["raw 40P01", () => new Prisma.PrismaClientKnownRequestError("raw query failed", { code: "P2010", clientVersion: "test", meta: { code: "40P01" } })],
] as const;

/** Aborts the first `count` attempts after all their statements, so everything they wrote is really rolled back. */
export function abortFirstAttempts(client: PrismaClient, count: number, failure: () => Error, betweenAttempts?: () => Promise<void>): ObservedDatabase {
  return observeTransactions(client, {
    // No statement has run yet, so what `betweenAttempts` commits is in the snapshot of this attempt.
    begin: async (attempt) => { if (attempt === 2) await betweenAttempts?.(); },
    beforeCommit: async (attempt) => { if (attempt <= count) throw failure(); },
  });
}
