// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { connectionFailureMessage } from "@/components/ui/mutation-action-state";
import { LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE } from "@/modules/line/domain/line-password-recovery-copy";

import { installFormContractEnvironment } from "../../../tests/support/form-contract";

import { LinePasswordRecoveryRequestForm } from "./line-password-recovery-request-form";

const fetcher = vi.fn<typeof fetch>();
let container: HTMLDivElement;
let root: Root;

beforeAll(() => installFormContractEnvironment());
beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<LinePasswordRecoveryRequestForm />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function input(): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>('input[name="nationalId"]');
  if (!found) throw new Error("Missing national ID");
  return found;
}
async function send(nationalId: string): Promise<void> {
  input().value = nationalId;
  await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
}

describe("LINE password recovery request (V11)", () => {
  it.each([
    ["", "กรุณากรอกเลขบัตรประชาชน"],
    ["123", "เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก"],
    ["0101700203450", "เลขบัตรประชาชนต้องขึ้นต้นด้วยเลข 1–8"],
  ])("%j is refused at the field, before any request", async (nationalId, message) => {
    await send(nationalId);
    expect(fetcher).not.toHaveBeenCalled();
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(`[id="${input().getAttribute("aria-describedby")}"]`)?.textContent).toBe(message);
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe(nationalId);
  });

  it.each([
    ["a lost request", (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"))],
    ["a non-OK response", (): Promise<Response> => Promise.resolve(new Response("", { status: 502 }))],
  ])("%s does not claim that a link was sent, and keeps the number", async (_name, answer) => {
    fetcher.mockImplementation(answer);
    await send("1101700203450");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(connectionFailureMessage);
    expect(container.textContent).not.toContain(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
    expect(input().value).toBe("1101700203450");
  });

  it("every answer of the server gets the one neutral message", async () => {
    fetcher.mockImplementation(async () => Response.json({ message: "anything" }));
    await send("1101700203450");
    expect(container.querySelector('[role="status"]')?.textContent).toBe(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(input().value).toBe("");
  });
});
