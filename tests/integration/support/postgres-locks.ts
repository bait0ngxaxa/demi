import type { PrismaClient } from "@prisma/client";
import { expect, vi } from "vitest";

type Queryable = Pick<PrismaClient, "$queryRaw">;

/** The PostgreSQL backend of this very connection; read it from the transaction that takes part in the lock wait. */
export async function backendPid(transaction: Queryable): Promise<number> {
  return (await transaction.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`)[0].pid;
}

/** The backends that block exactly `waiterPid`; lock waits of any other session are not in the answer. */
export async function blockersOf(observer: Queryable, waiterPid: number): Promise<number[]> {
  return (await observer.$queryRaw<{ blockers: number[] }[]>`SELECT pg_blocking_pids(${waiterPid}::int) AS "blockers"`)[0].blockers;
}

/** Resolves once `waiterPid` is blocked by `holderPid` and by nothing else; bounded, so a broken test fails here. */
export async function waitUntilBlockedBy(observer: Queryable, waiterPid: number, holderPid: number): Promise<void> {
  await vi.waitFor(async () => {
    expect(await blockersOf(observer, waiterPid)).toEqual([holderPid]);
  }, { timeout: 3_000, interval: 20 });
}
