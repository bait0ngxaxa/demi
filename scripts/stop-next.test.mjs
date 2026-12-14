import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";
import { stopNext } from "./stop-next.mjs";

it.each([{ exitCode: 0 }, { signalCode: "SIGTERM" }])("leaves exited children alone %o", async state => {
  const kill = vi.fn();
  await stopNext(state, kill);
  expect(kill).not.toHaveBeenCalled();
});

it("waits for the actual child", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { windowsHide: true });
  try {
    await stopNext(child);
    expect(child.exitCode ?? child.signalCode).not.toBeNull();
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
});

it("observes synchronous signal exit", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 1 });
  await stopNext(child, () => {
    child.signalCode = "SIGTERM";
    return child.emit("exit");
  });
  expect(child.listenerCount("exit")).toBe(0);
});

it("fails cleanup on timeout and preserves a primary error", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 1 });
  const failures = await runCleanupSteps([["Next", () => stopNext(child, () => true, 1)]]);
  expect(child.listenerCount("exit")).toBe(0);
  expect(failures[0].error.message).toMatch(/timed out/);
  expect(() => settleRun({ failed: false }, failures, vi.fn())).toThrow(AggregateError);
  const error = Error("recording");
  expect(() => settleRun({ failed: true, error }, failures, vi.fn())).toThrow(error);
});
