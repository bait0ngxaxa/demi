import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";

import { isTransientTransactionError, isUniqueConstraintViolation } from "./transaction-error";

export type SerializableTransactionDatabase = Pick<PrismaClient, "$transaction">;

export type SerializableTransactionOptions = {
  /** Interactive transaction budget in milliseconds; Prisma's default applies when omitted. */
  timeout?: number;
};

export const DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES = 2;

export function isRetryableSerializableTransactionError(error: unknown): boolean {
  return isTransientTransactionError(error) || isUniqueConstraintViolation(error);
}

export async function runSerializableTransaction<T>(
  database: SerializableTransactionDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit = DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
  options: SerializableTransactionOptions = {},
): Promise<T> {
  let retryCount = 0;

  while (true) {
    try {
      return await database.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
      });
    } catch (error: unknown) {
      if (!isRetryableSerializableTransactionError(error) || retryCount >= retryLimit) {
        throw error;
      }

      retryCount += 1;
    }
  }
}
