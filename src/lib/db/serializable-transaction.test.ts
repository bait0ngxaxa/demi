import { Prisma } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

import {
  runSerializableTransaction,
  type SerializableTransactionDatabase,
  type SerializableTransactionOptions,
} from "./serializable-transaction";
import type { UniqueConstraint } from "./transaction-error";

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("database error", { code, clientVersion: "6.19.3", meta });

/** Every attempt gets its own client, as Prisma does; `outcomes` are the errors the first attempts end with. */
function createDatabase(outcomes: readonly unknown[] = []) {
  const clients: Prisma.TransactionClient[] = [];
  const transaction = vi.fn(async (operation: (client: Prisma.TransactionClient) => Promise<unknown>, options: unknown) => {
    void options;
    const attempt = clients.length;
    const client = { attempt } as unknown as Prisma.TransactionClient;
    clients.push(client);
    const result = await operation(client);
    if (attempt < outcomes.length) throw outcomes[attempt];
    return result;
  });
  return { database: { $transaction: transaction } as unknown as SerializableTransactionDatabase, transaction, clients };
}

const races: readonly UniqueConstraint[] = [
  { model: "ScreeningAssessment", fields: ["patientProgramId", "instrument"] },
  { model: "AuditEvent", expression: "(metadata ->> 'submissionNonce'::text)" },
];

afterEach(() => vi.useRealTimers());

describe("runSerializableTransaction", () => {
  it.each([
    ["P2034", known("P2034")],
    ["raw 40001", known("P2010", { code: "40001" })],
    ["raw 40P01", known("P2010", { code: "40P01" })],
  ])("runs the whole callback again on a new client after %s", async (_name, conflict) => {
    const { database, clients } = createDatabase([conflict]);
    const operation = vi.fn(async (client: Prisma.TransactionClient) => client);
    const committed = await runSerializableTransaction(database, operation);
    expect(committed).toBe(clients[1]);
    expect(operation.mock.calls.map(([client]) => client)).toEqual(clients);
    expect(clients).toHaveLength(2);
    expect(clients[0]).not.toBe(clients[1]);
  });

  it.each([[0, 1], [1, 2], [2, 3], [undefined, 3]])("with retryLimit %s runs at most %i times", async (retryLimit, executions) => {
    const failures = Array.from({ length: 5 }, () => known("P2034"));
    const { database, transaction } = createDatabase(failures);
    // The error of the last attempt, not a copy and not an earlier one.
    await expect(runSerializableTransaction(database, async () => "done", retryLimit)).rejects.toBe(failures[executions - 1]);
    expect(transaction).toHaveBeenCalledTimes(executions);
  });

  it.each<[string, unknown]>([
    ["check violation", known("P2010", { code: "23514" })],
    ["invalid SQL", known("P2010", { code: "42601" })],
    ["raw error without metadata", known("P2010")],
    ["foreign key violation", known("P2003")],
    ["missing record", known("P2025")],
    ["connection loss", known("P1001")],
    ["connection timeout", known("P1002")],
    ["closed connection with an unknown commit outcome", known("P1017")],
    ["pool timeout", known("P2024")],
    ["expired transaction", known("P2028")],
    ["unique violation without a policy", known("P2002", { modelName: "ScreeningAssessment", target: ["patientProgramId", "instrument"] })],
    ["authentication", new UnauthenticatedError()],
    ["authorization", new ForbiddenError()],
    ["validation", new ValidationError("invalid")],
    ["stale version", new ConflictError("stale")],
    ["look-alike object", { code: "P2034", meta: { code: "40P01" } }],
    ["programming error", new TypeError("undefined is not a function")],
  ])("throws %s at once", async (_name, failure) => {
    const { database, transaction } = createDatabase([failure]);
    await expect(runSerializableTransaction(database, async () => "done")).rejects.toBe(failure);
    expect(transaction).toHaveBeenCalledOnce();
  });

  it.each<[string, Record<string, unknown> | undefined, number]>([
    ["a listed constraint", { modelName: "ScreeningAssessment", target: ["patientProgramId", "instrument"] }, 2],
    ["a listed constraint in another column order", { modelName: "ScreeningAssessment", target: ["instrument", "patientProgramId"] }, 2],
    ["a listed expression index", { modelName: "AuditEvent", target: ["(metadata ->> 'submissionNonce'::text)"] }, 2],
    ["another constraint of the model", { modelName: "ScreeningAssessment", target: ["submissionNonce"] }, 1],
    ["a subset of the columns", { modelName: "ScreeningAssessment", target: ["patientProgramId"] }, 1],
    ["a superset of the columns", { modelName: "ScreeningAssessment", target: ["patientProgramId", "instrument", "id"] }, 1],
    ["the same columns on another model", { modelName: "PatientProgram", target: ["patientProgramId", "instrument"] }, 1],
    ["an index name instead of columns", { modelName: "ScreeningAssessment", target: "patientProgramId_instrument" }, 1],
    ["no model", { target: ["patientProgramId", "instrument"] }, 1],
    ["an empty target", { modelName: "ScreeningAssessment", target: [] }, 1],
    ["no metadata", undefined, 1],
  ])("with a unique-race policy, %s leads to the expected number of attempts", async (_name, meta, attempts) => {
    const failure = known("P2002", meta);
    const { database, transaction } = createDatabase([failure]);
    const run = runSerializableTransaction(database, async () => "done", undefined, { retryUniqueViolations: races });
    await (attempts === 2 ? expect(run).resolves.toBe("done") : expect(run).rejects.toBe(failure));
    expect(transaction).toHaveBeenCalledTimes(attempts);
  });

  it("does not retry a listed unique race when retries are disabled", async () => {
    const failure = known("P2002", { modelName: "ScreeningAssessment", target: ["patientProgramId", "instrument"] });
    const { database, transaction } = createDatabase([failure]);
    await expect(runSerializableTransaction(database, async () => "done", 0, { retryUniqueViolations: races })).rejects.toBe(failure);
    expect(transaction).toHaveBeenCalledOnce();
  });

  it.each<[SerializableTransactionOptions | undefined, object]>([
    [undefined, {}],
    [{ timeout: 60_000 }, { timeout: 60_000 }],
    [{ maxWait: 5_000 }, { maxWait: 5_000 }],
    [{ timeout: 20_000, maxWait: 1_000, retryUniqueViolations: races }, { timeout: 20_000, maxWait: 1_000 }],
  ])("passes Serializable and only the requested budgets on every attempt (%o)", async (options, expected) => {
    const { database, transaction } = createDatabase([known("P2034")]);
    await runSerializableTransaction(database, async () => "done", 1, options);
    for (const [, passed] of transaction.mock.calls) {
      expect(passed).toEqual({ isolationLevel: Prisma.TransactionIsolationLevel.Serializable, ...expected });
    }
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it("waits only for the caller's own delay, between attempts", async () => {
    vi.useFakeTimers();
    const { database, transaction } = createDatabase([known("P2034"), known("P2034")]);
    const retryDelayMs = vi.fn((retry: number) => retry * 10);
    const run = runSerializableTransaction(database, async () => "done", 2, { retryDelayMs });
    await vi.advanceTimersByTimeAsync(9);
    expect(transaction).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(transaction).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(20);
    await expect(run).resolves.toBe("done");
    expect(retryDelayMs.mock.calls).toEqual([[1], [2]]);
  });
});
