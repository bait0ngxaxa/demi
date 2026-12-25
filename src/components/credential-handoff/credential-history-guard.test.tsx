// @vitest-environment jsdom

import { act, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

vi.mock("@/lib/qr/branded-qr-png.client", () => ({ createBrandedQrPngDataUrl: () => new Promise(() => {}) }));

import { waitForClosedHandoff } from "../../../tests/support/credential-handoff";
import { CredentialHandoffDialog, useCredentialHandoffLeave, type CredentialHandoffDialogProps } from "./credential-handoff-dialog";

const firstUrl = "https://demi.example/activate/workforce#first-secret";
const secondUrl = "https://demi.example/activate/workforce#second-secret";
const pageState = { __NA: true, demiWorkspaceLiff: "marker" };
let container: HTMLDivElement;
let root: Root;
/** Entries added since the page was opened, without the ones a test's own navigation adds. */
let added: MockInstance<History["pushState"]>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

beforeEach(() => {
  window.history.pushState(null, "", "/list");
  window.history.pushState(pageState, "", "/page?tab=pending");
  added = vi.spyOn(window.history, "pushState");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  // An entry without a choice is removed in a later task; do not let it reach the next test.
  await pause();
});

function pause(): Promise<void> {
  return act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
}

function Dialog(overrides: Partial<CredentialHandoffDialogProps>): React.JSX.Element {
  return (
    <CredentialHandoffDialog
      expiresAt={null}
      link={{ label: "ลิงก์", shareTitle: "ลิงก์" }}
      onDiscard={() => {}}
      onHandedOver={() => {}}
      oneTimeNotice="ใช้ได้ครั้งเดียว"
      open
      qr={{ alt: "QR", fileName: "qr.png", shareTitle: "QR" }}
      title="ลิงก์พร้อมส่งมอบ"
      url={firstUrl}
      {...overrides}
    />
  );
}

/** Closes like the flows do: the choice unmounts the dialog. */
function Flow({ onChoice, ...overrides }: Partial<CredentialHandoffDialogProps> & { onChoice?: (choice: string) => void }): React.JSX.Element {
  const [choice, setChoice] = useState<string | null>(null);
  const choose = (value: string) => () => { setChoice(value); onChoice?.(value); };
  return <Dialog {...overrides} onDiscard={choose("discarded")} onHandedOver={choose("handed over")} open={choice === null} />;
}

async function render(element: React.JSX.Element): Promise<void> {
  await act(async () => root.render(element));
  await act(async () => { await Promise.resolve(); });
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

const press = (label: string): void => act(() => button(label).click());
const closeButton = (): HTMLButtonElement | null => container.querySelector('button[aria-label="ปิดหน้าต่าง"]');
const shownLink = (): string | undefined => container.querySelector<HTMLInputElement>("input[readonly]")?.value;
const confirming = (): boolean => container.textContent?.includes("ยังไม่ได้ส่งมอบลิงก์") ?? false;
const page = (): string => `${window.location.pathname}${window.location.search}`;

async function goBack(steps = 1): Promise<void> {
  window.history.go(-steps);
  await pause();
}

describe("Back while a one-time link is shown", () => {
  it("adds one entry with the same URL and state, and none for a reissue", async () => {
    const length = window.history.length;
    await render(<Dialog />);
    expect(window.history.length).toBe(length + 1);
    expect(page()).toBe("/page?tab=pending");
    expect(window.history.state).toEqual(pageState);

    await render(<Dialog busy />);
    await render(<Dialog url={secondUrl} />);
    expect(shownLink()).toBe(secondUrl);
    expect(added).toHaveBeenCalledOnce();
  });

  it("asks, stays on the page and adds nothing until the user returns to the same link", async () => {
    await render(<Dialog />);
    await goBack();
    expect(confirming()).toBe(true);
    expect(page()).toBe("/page?tab=pending");
    expect(added).toHaveBeenCalledOnce();

    press("กลับไปที่ลิงก์");
    expect(shownLink()).toBe(firstUrl);
    expect(added).toHaveBeenCalledTimes(2);
    await goBack();
    expect(confirming()).toBe(true);
    expect(page()).toBe("/page?tab=pending");
  });

  it("keeps a confirmation opened with the close button, and adds an entry again only when Back used it", async () => {
    await render(<Dialog />);
    act(() => closeButton()?.click());
    press("กลับไปที่ลิงก์");
    expect(added).toHaveBeenCalledOnce();

    act(() => closeButton()?.click());
    await goBack();
    expect(confirming()).toBe(true);
    expect(page()).toBe("/page?tab=pending");
    expect(added).toHaveBeenCalledOnce();
    // × and Esc in the confirmation return to the link too.
    act(() => { container.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(shownLink()).toBe(firstUrl);
    expect(added).toHaveBeenCalledTimes(2);
  });

  it("lets a second Back leave once the user was warned", async () => {
    await render(<Dialog />);
    await goBack();
    await goBack();
    expect(page()).toBe("/list");
  });

  it("shows nothing while a reissue runs and protects the link again when it ends", async () => {
    await render(<Dialog />);
    await render(<Dialog busy />);
    await goBack();
    expect(confirming()).toBe(false);
    expect(shownLink()).toBe(firstUrl);
    expect(page()).toBe("/page?tab=pending");
    expect(added).toHaveBeenCalledOnce();

    await render(<Dialog url={secondUrl} />);
    expect(added).toHaveBeenCalledTimes(2);
    await goBack();
    expect(confirming()).toBe(true);
  });

  it("hides our entry from other popstate listeners and passes a longer jump on", async () => {
    const other = vi.fn();
    window.addEventListener("popstate", other);
    try {
      await render(<Dialog />);
      await goBack();
      expect(other).not.toHaveBeenCalled();
      press("กลับไปที่ลิงก์");
      await goBack(2);
      expect(page()).toBe("/list");
      expect(other).toHaveBeenCalledOnce();
      expect(confirming()).toBe(false);
    } finally {
      window.removeEventListener("popstate", other);
    }
  });

  it("asks also when a listener before ours, such as the router's, receives the event", async () => {
    const router = vi.fn();
    window.addEventListener("popstate", router, true);
    try {
      await render(<Dialog />);
      await goBack();
      expect(router).toHaveBeenCalledOnce();
      expect(confirming()).toBe(true);
      expect(page()).toBe("/page?tab=pending");
    } finally {
      window.removeEventListener("popstate", router, true);
    }
  });
});

describe("closing a one-time link", () => {
  it.each([["ส่งมอบแล้ว", "handed over", false], ["ปิดโดยไม่ส่งมอบ", "discarded", true]] as const)(
    "%s runs the callback once, after the entry is gone, and leaves no dead entry", async (label, choice, confirm) => {
      const onChoice = vi.fn();
      await render(<Flow onChoice={onChoice} />);
      if (confirm) act(() => closeButton()?.click());
      const target = button(label);
      act(() => { target.click(); target.click(); });
      expect(onChoice).not.toHaveBeenCalled();
      expect(target.disabled).toBe(true);
      expect(closeButton()?.disabled).toBe(true);
      if (confirm) expect(button("กลับไปที่ลิงก์").disabled).toBe(true);
      act(() => { container.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true })); });
      expect(container.querySelector("dialog")).not.toBeNull();

      await waitForClosedHandoff();
      expect(onChoice).toHaveBeenCalledExactlyOnceWith(choice);
      expect(page()).toBe("/page?tab=pending");
      expect(added).toHaveBeenCalledOnce();
      await goBack();
      expect(page()).toBe("/list");
    });

  it("starts the flow's navigation from the page, not from the extra entry", async () => {
    await render(<Flow onChoice={() => window.history.pushState(null, "", "/next")} />);
    press("ส่งมอบแล้ว");
    await waitForClosedHandoff();
    await pause();
    expect(page()).toBe("/next");
    await goBack();
    expect(page()).toBe("/page?tab=pending");
    await goBack();
    expect(page()).toBe("/list");
  });

  it("closes at once and stays on the page when Back already used the entry", async () => {
    const onChoice = vi.fn();
    const back = vi.spyOn(window.history, "back");
    await render(<Flow onChoice={onChoice} />);
    await goBack();
    press("ปิดโดยไม่ส่งมอบ");
    expect(onChoice).toHaveBeenCalledExactlyOnceWith("discarded");
    expect(container.querySelector("dialog")).toBeNull();
    await pause();
    expect(back).not.toHaveBeenCalled();
    expect(page()).toBe("/page?tab=pending");
  });

  it("follows the clicked link only after the entry is gone", async () => {
    const followed = vi.fn((event: React.MouseEvent) => {
      event.preventDefault();
      window.history.pushState(null, "", "/followed");
    });
    // eslint-disable-next-line @next/next/no-html-link-for-pages -- a plain anchor stands in for next/link.
    await render(<><a href="/app/workforce" onClick={followed}>รายชื่อ</a><Flow /></>);
    act(() => container.querySelector("a")?.click());
    // Back while this confirmation is shown must not lose the destination.
    await goBack();
    press("กลับไปที่ลิงก์");
    act(() => container.querySelector("a")?.click());
    press("ปิดโดยไม่ส่งมอบ");
    expect(followed).not.toHaveBeenCalled();
    await waitForClosedHandoff();
    expect(followed).toHaveBeenCalledOnce();
    await goBack();
    expect(page()).toBe("/page?tab=pending");
  });

  it("continues after one second when the browser reports nothing", async () => {
    const onHandedOver = vi.fn();
    await render(<Dialog onHandedOver={onHandedOver} />);
    vi.useFakeTimers();
    vi.spyOn(window.history, "back").mockImplementation(() => {});
    press("ส่งมอบแล้ว");
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(onHandedOver).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(onHandedOver).toHaveBeenCalledOnce();
  });

  it("replaces the entry when a flow leaves on purpose, and assigns when Back already used it", async () => {
    const location = { href: window.location.href, assign: vi.fn(), replace: vi.fn() };
    const original = Object.getOwnPropertyDescriptor(window, "location");
    function Start(): React.JSX.Element {
      const leaveTo = useCredentialHandoffLeave();
      return <button onClick={() => leaveTo(firstUrl)} type="button">เริ่ม</button>;
    }
    try {
      await render(<Dialog extraActions={<Start />} />);
      await render(<Dialog busy extraActions={<Start />} />);
      await goBack();
      Object.defineProperty(window, "location", { configurable: true, value: location });
      press("เริ่ม");
      expect(location.assign).toHaveBeenCalledExactlyOnceWith(firstUrl);
      expect(location.replace).not.toHaveBeenCalled();
      await render(<Dialog extraActions={<Start />} />);
      press("เริ่ม");
      expect(location.replace).toHaveBeenCalledExactlyOnceWith(firstUrl);
      expect(location.assign).toHaveBeenCalledOnce();
    } finally {
      if (original) Object.defineProperty(window, "location", original);
    }
  });
});

describe("unmounting without a choice", () => {
  it("survives the Strict Mode remount with one entry and no confirmation", async () => {
    const back = vi.spyOn(window.history, "back");
    await render(<StrictMode><Dialog /></StrictMode>);
    await pause();
    expect(added).toHaveBeenCalledOnce();
    expect(back).not.toHaveBeenCalled();
    expect(shownLink()).toBe(firstUrl);
    await goBack();
    expect(confirming()).toBe(true);
  });

  it("removes the entry when the page stays", async () => {
    await render(<Dialog />);
    await render(<p>ปิดแล้ว</p>);
    await pause();
    expect(page()).toBe("/page?tab=pending");
    await goBack();
    expect(page()).toBe("/list");
  });

  it("goes nowhere when the page changed", async () => {
    const back = vi.spyOn(window.history, "back");
    await render(<Dialog />);
    window.history.pushState(null, "", "/elsewhere");
    await render(<p>หน้าอื่น</p>);
    await pause();
    expect(back).not.toHaveBeenCalled();
    expect(page()).toBe("/elsewhere");
  });

  it("hands the entry to a dialog that replaces it", async () => {
    await render(<Dialog key="first" />);
    await render(<Dialog key="second" url={secondUrl} />);
    await pause();
    await goBack();
    expect(confirming()).toBe(true);
    press("กลับไปที่ลิงก์");
    expect(shownLink()).toBe(secondUrl);
    expect(page()).toBe("/page?tab=pending");
  });

  it("goes back once when the next dialog closes while the first entry is still being removed", async () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const onHandedOver = vi.fn();
    await render(<Dialog key="first" />);
    await render(<p>ปิดแล้ว</p>);
    await pause();
    await render(<Dialog key="second" onHandedOver={onHandedOver} url={secondUrl} />);
    press("ส่งมอบแล้ว");
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
    await goBack();
    expect(onHandedOver).toHaveBeenCalledOnce();
    expect(page()).toBe("/page?tab=pending");
  });
});
