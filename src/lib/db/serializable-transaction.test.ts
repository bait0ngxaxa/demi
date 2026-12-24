import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  runSerializableTransaction,
  type SerializableTransactionDatabase,
} from "./serializable-transaction";

describe("serializable transaction helper", () => {
  it.each(["40001", "40P01", "23514", "42601"])("retries raw-query SQLSTATE %s only when the transaction was aborted", async (sqlState) => {
    const failure = new Prisma.PrismaClientKnownRequestError("raw query failed", { code: "P2010", clientVersion: "6.19.3", meta: { code: sqlState } });
    const database = { $transaction: vi.fn().mockRejectedValue(failure) } as unknown as SerializableTransactionDatabase;
    await expect(runSerializableTransaction(database, async () => "not reached")).rejects.toBe(failure);
    expect(database.$transaction).toHaveBeenCalledTimes(sqlState.startsWith("40") ? 3 : 1);
  });
  it("uses Serializable isolation and retries a bounded write conflict", async () => {
    const conflict = new Prisma.PrismaClientKnownRequestError("write conflict", {
      code: "P2034",
      clientVersion: "6.19.2",
    });
    const transaction = {} as Prisma.TransactionClient;
    const operation = vi.fn().mockResolvedValue("committed");
    const database = {
      $transaction: vi
        .fn()
        .mockRejectedValueOnce(conflict)
        .mockImplementationOnce(
          async (
            callback: (supplied: Prisma.TransactionClient) => Promise<string>,
            options: { isolationLevel: Prisma.TransactionIsolationLevel },
          ): Promise<string> => {
            expect(options).toEqual({
              isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
            });
            return callback(transaction);
          },
        ),
    } as unknown as SerializableTransactionDatabase;

    await expect(runSerializableTransaction(database, operation, 1)).resolves.toBe("committed");
    expect(database.$transaction).toHaveBeenCalledTimes(2);
    expect(operation).toHaveBeenCalledWith(transaction);
  });

  it("does not retry a non-retryable failure", async () => {
    const failure = new Error("operation failed");
    const database = {
      $transaction: vi.fn().mockRejectedValue(failure),
    } as unknown as SerializableTransactionDatabase;

    await expect(
      runSerializableTransaction(database, async () => "not reached"),
    ).rejects.toBe(failure);
    expect(database.$transaction).toHaveBeenCalledOnce();
  });

  it("passes an explicit interactive transaction budget only when asked", async () => {
    const operation = vi.fn().mockResolvedValue("done");
    const database = {
      $transaction: vi.fn(async (callback: (transaction: Prisma.TransactionClient) => Promise<string>) =>
        callback({} as Prisma.TransactionClient),
      ),
    } as unknown as SerializableTransactionDatabase;

    await runSerializableTransaction(database, operation, 0, { timeout: 60_000 });
    await runSerializableTransaction(database, operation, 0);

    expect(vi.mocked(database.$transaction).mock.calls[0]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 60_000,
    });
    expect(vi.mocked(database.$transaction).mock.calls[1]?.[1]).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  });
});
