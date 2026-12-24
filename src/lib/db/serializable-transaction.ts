import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";

import { isTransientTransactionError, violatesUniqueConstraint, type UniqueConstraint } from "./transaction-error";

export type SerializableTransactionDatabase = Pick<PrismaClient, "$transaction">;

export type SerializableTransactionOptions = {
  /** Interactive transaction budget in milliseconds; Prisma's default applies when omitted. */
  timeout?: number;
  /** Time to wait for a pooled connection in milliseconds; Prisma's default applies when omitted. */
  maxWait?: number;
  /**
   * Unique constraints whose violation is a lost race that the operation resolves by reading the committed winner, so
   * the whole callback runs again. Every other P2002 is a definitive answer and is thrown at once.
   */
  retryUniqueViolations?: readonly UniqueConstraint[];
  /** Pause before retry number `retry` (1-based) in milliseconds; none when omitted. */
  retryDelayMs?: (retry: number) => number;
};

export const DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES = 2;

/**
 * The one retry loop for Serializable transactions (ADR-0043). `retryLimit` counts retries, so 0 runs the operation
 * exactly once and 2 at most three times. A retry runs the whole callback on a new transaction: the callback must read
 * its authority and state again and must have no effect outside the transaction. The last error is thrown unchanged.
 */
export async function runSerializableTransaction<T>(
  database: SerializableTransactionDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit = DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
  options: SerializableTransactionOptions = {},
): Promise<T> {
  const { timeout, maxWait, retryUniqueViolations = [], retryDelayMs } = options;
  let retryCount = 0;

  while (true) {
    try {
      return await database.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        ...(timeout === undefined ? {} : { timeout }),
        ...(maxWait === undefined ? {} : { maxWait }),
      });
    } catch (error: unknown) {
      const retryable = isTransientTransactionError(error) || violatesUniqueConstraint(error, retryUniqueViolations);
      if (!retryable || retryCount >= retryLimit) throw error;
    }

    retryCount += 1;
    if (retryDelayMs) {
      const delay = retryDelayMs(retryCount);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
