import { act } from "react";
import { expect, vi } from "vitest";

/** A one-time link closes only after its extra history entry is gone, which the browser reports in a later task. */
export async function waitForClosedHandoff(): Promise<void> {
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector("dialog")).toBeNull();
  });
}
