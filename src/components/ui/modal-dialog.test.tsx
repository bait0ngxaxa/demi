// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, StrictMode, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ModalDialog } from "./modal-dialog";

type HarnessProps = {
  open: boolean;
  triggerVisible?: boolean;
  stepKey?: string;
  focusOnStepChange?: boolean;
  initialFocus?: boolean;
  preferredFocusDisabled?: boolean;
  dismissible?: boolean;
  returnFocusTarget?: () => HTMLElement | null;
  onRequestClose?: () => void;
  onClosed?: () => void;
  size?: "default" | "compact" | "fullscreen";
};

function Harness({
  open,
  triggerVisible = true,
  stepKey = "initial",
  focusOnStepChange = false,
  initialFocus = false,
  preferredFocusDisabled = false,
  dismissible = true,
  returnFocusTarget,
  onRequestClose = () => undefined,
  onClosed,
  size = "fullscreen",
}: HarnessProps): React.JSX.Element {
  const preferredFocusRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      {triggerVisible ? <button type="button">เปิดหน้าต่าง</button> : null}
      <button id="logical-return-target" type="button">กลับไปทำงานต่อ</button>
      {open ? (
        <ModalDialog
          dismissible={dismissible}
          focusOnStepChange={focusOnStepChange}
          initialFocusRef={initialFocus ? preferredFocusRef : undefined}
          onClosed={onClosed}
          onRequestClose={onRequestClose}
          returnFocusTarget={returnFocusTarget}
          size={size}
          stepKey={stepKey}
          title="แก้ไขข้อมูล"
          description="ตรวจสอบข้อมูลที่ต้องการแก้ไข"
        >
          <label>
            ข้อมูล
            <input aria-label="ข้อมูล" />
          </label>
          <button disabled={preferredFocusDisabled} ref={preferredFocusRef} type="button">ดำเนินการต่อ</button>
        </ModalDialog>
      ) : null}
    </>
  );
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let originalActEnvironment: boolean | undefined;
let originalShowModal: PropertyDescriptor | undefined;
let originalClose: PropertyDescriptor | undefined;
const showModalCalls = vi.fn<(dialog: HTMLDialogElement) => void>();
const closeCalls = vi.fn<(dialog: HTMLDialogElement) => void>();

function render(props: HarnessProps): void {
  act(() => {
    root?.render(createElement(Harness, props));
  });
}

function mount(props: HarnessProps): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render(props);
}

function requiredElement<T extends Element>(selector: string): T {
  const element = container?.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => queueMicrotask(resolve));
}

beforeAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  originalActEnvironment = globalWithActFlag.IS_REACT_ACT_ENVIRONMENT;
  globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = true;
  originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement): void {
      showModalCalls(this);
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement): void {
      if (!this.open) return;
      closeCalls(this);
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
});

afterAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  if (originalActEnvironment === undefined) {
    Reflect.deleteProperty(globalWithActFlag, "IS_REACT_ACT_ENVIRONMENT");
  } else {
    globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  }
  if (originalShowModal) {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", originalShowModal);
  } else {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  }
  if (originalClose) {
    Object.defineProperty(HTMLDialogElement.prototype, "close", originalClose);
  } else {
    Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  }
});

afterEach(async () => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  await flushMicrotasks();
  container?.remove();
  container = null;
  document.body.style.overflow = "";
  document.documentElement.style.overflow = "";
  showModalCalls.mockClear();
  closeCalls.mockClear();
});

describe("ModalDialog", () => {
  describe("layout contract — DESIGN.md Responsive Layout / Mobile", () => {
    it("fills the phone viewport and keeps clear of the bottom safe area in the full-screen variant", () => {
      mount({ open: true });
      const dialog = requiredElement<HTMLDialogElement>("dialog");

      expect(dialog.className).toContain("max-sm:h-[100dvh]");
      expect(dialog.className).toContain("env(safe-area-inset-bottom,0px)");
    });
  });

  it("opens natively, focuses its heading, and restores trigger and document scroll styles", () => {
    document.body.style.overflow = "auto";
    document.documentElement.style.overflow = "scroll";
    mount({ open: false });
    const trigger = requiredElement<HTMLButtonElement>("button");
    const triggerFocus = vi.spyOn(trigger, "focus");
    act(() => trigger.focus());

    render({ open: true });

    const dialog = requiredElement<HTMLDialogElement>("dialog");
    expect(showModalCalls).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(dialog.querySelector("h2"));
    expect(dialog.getAttribute("aria-labelledby")).toBe(dialog.querySelector("h2")?.id);
    expect(dialog.getAttribute("aria-describedby")).toBe(dialog.querySelector("header div div")?.id);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.documentElement.style.overflow).toBe("hidden");

    render({ open: false });

    expect(closeCalls).toHaveBeenCalledOnce();
    expect(document.body.style.overflow).toBe("auto");
    expect(document.documentElement.style.overflow).toBe("scroll");
    expect(document.activeElement).toBe(trigger);
    expect(triggerFocus).toHaveBeenLastCalledWith({ preventScroll: true });
  });

  it("uses the preferred initial focus and a logical fallback when the trigger is removed", () => {
    mount({ open: false });
    const trigger = requiredElement<HTMLButtonElement>("button");
    const fallback = requiredElement<HTMLButtonElement>("#logical-return-target");
    const fallbackFocus = vi.spyOn(fallback, "focus");
    act(() => trigger.focus());
    render({
      open: true,
      initialFocus: true,
      returnFocusTarget: () => fallback,
    });

    const preferredAction = requiredElement<HTMLButtonElement>("dialog button:not([aria-label])");
    expect(document.activeElement).toBe(preferredAction);

    render({ open: true, triggerVisible: false, initialFocus: true, returnFocusTarget: () => fallback });
    render({ open: false, triggerVisible: false, returnFocusTarget: () => fallback });

    expect(document.activeElement).toBe(fallback);
    expect(fallbackFocus).toHaveBeenLastCalledWith({ preventScroll: false });
  });

  it("falls back to the heading when a preferred initial target is disabled", () => {
    mount({ open: true, initialFocus: true, preferredFocusDisabled: true });

    const dialog = requiredElement<HTMLDialogElement>("dialog");
    expect(document.activeElement).toBe(dialog.querySelector("h2"));
  });

  it("does not steal focus on an ordinary step key change unless the owner requests it", () => {
    mount({ open: true, stepKey: "review" });
    const field = requiredElement<HTMLInputElement>("input[aria-label='ข้อมูล']");
    const dialog = requiredElement<HTMLDialogElement>("dialog");
    const body = Array.from(dialog.children).find((child) => child.tagName === "DIV");
    if (!body) throw new Error("Missing dialog content region");
    body.scrollTop = 80;
    act(() => field.focus());

    render({ open: true, stepKey: "review-updated" });

    expect(document.activeElement).toBe(field);
    expect(body.scrollTop).toBe(0);

    render({ open: true, stepKey: "result", focusOnStepChange: true });

    expect(document.activeElement).toBe(dialog.querySelector("h2"));
  });

  it("ignores Strict Mode effect cleanup as a close notification and closes once on real unmount", async () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    const onClosed = vi.fn();
    act(() => {
      root?.render(createElement(StrictMode, null, createElement(Harness, { open: true, onClosed })));
    });
    await flushMicrotasks();

    expect(requiredElement<HTMLDialogElement>("dialog").open).toBe(true);
    expect(showModalCalls).toHaveBeenCalledTimes(2);
    expect(closeCalls).toHaveBeenCalledTimes(1);
    expect(onClosed).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    await flushMicrotasks();

    expect(closeCalls).toHaveBeenCalledTimes(2);
    expect(onClosed).toHaveBeenCalledOnce();
    expect(document.body.style.overflow).toBe("");
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("requests close once for a native close and reopens when dismissal is blocked", () => {
    const onRequestClose = vi.fn();
    mount({ open: true, onRequestClose });
    const dialog = requiredElement<HTMLDialogElement>("dialog");
    act(() => dialog.close());

    expect(onRequestClose).toHaveBeenCalledOnce();

    render({ open: false, onRequestClose });
    render({ open: true, dismissible: false, onRequestClose });
    const busyDialog = requiredElement<HTMLDialogElement>("dialog");
    act(() => busyDialog.close());

    expect(onRequestClose).toHaveBeenCalledOnce();
    expect(busyDialog.open).toBe(true);
  });
});

describe("ModalDialog compact (bottom sheet below sm)", () => {
  function mockSheetViewport(matches: boolean): void {
    Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string): MediaQueryList => ({
      matches: matches && query === "(max-width: 39.999rem)",
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }) });
  }

  function mockKeyboard(height: number): void {
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight - height, offsetTop: 0 });
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  }

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, "visualViewport");
    Reflect.deleteProperty(window, "matchMedia");
  });

  it("shows a decorative grabber and keeps the close button, Escape, focus and dismissal unchanged", () => {
    const onRequestClose = vi.fn();
    mount({ open: true, onRequestClose, size: "compact" });
    const dialog = requiredElement<HTMLDialogElement>("dialog");
    const grabber = dialog.querySelector("[data-sheet-grabber]");

    expect(grabber?.getAttribute("aria-hidden")).toBe("true");
    expect(grabber?.textContent).toBe("");
    expect(document.activeElement).toBe(dialog.querySelector("h2"));

    act(() => dialog.querySelector<HTMLButtonElement>("button[aria-label='ปิดหน้าต่าง']")?.click());
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    expect(onRequestClose).toHaveBeenCalledTimes(2);

    render({ open: true, onRequestClose, size: "compact", dismissible: false });
    const cancel = new Event("cancel", { cancelable: true });
    act(() => {
      dialog.dispatchEvent(cancel);
    });
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog.querySelector<HTMLButtonElement>("button[aria-label='ปิดหน้าต่าง']")?.disabled).toBe(true);
    expect(onRequestClose).toHaveBeenCalledTimes(2);
  });

  it("does not close on a click outside the dialog content", () => {
    const onRequestClose = vi.fn();
    mount({ open: true, onRequestClose, size: "compact" });
    const dialog = requiredElement<HTMLDialogElement>("dialog");

    act(() => dialog.click());

    expect(onRequestClose).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
  });

  it("renders no grabber for the default and full-screen sizes", () => {
    mount({ open: true, size: "default" });
    expect(requiredElement<HTMLDialogElement>("dialog").querySelector("[data-sheet-grabber]")).toBeNull();

    render({ open: false, size: "default" });
    render({ open: true, size: "fullscreen" });
    expect(requiredElement<HTMLDialogElement>("dialog").querySelector("[data-sheet-grabber]")).toBeNull();
  });

  it("lifts a compact dialog above the on-screen keyboard only below sm", () => {
    mockSheetViewport(true);
    mockKeyboard(320);
    mount({ open: true, size: "compact" });

    expect(requiredElement<HTMLDialogElement>("dialog").style.getPropertyValue("--sheet-keyboard-inset")).toBe("320px");
  });

  it("sets no keyboard inset from sm up or for other sizes", () => {
    mockSheetViewport(false);
    mockKeyboard(320);
    mount({ open: true, size: "compact" });
    expect(requiredElement<HTMLDialogElement>("dialog").style.getPropertyValue("--sheet-keyboard-inset")).toBe("");

    render({ open: false, size: "compact" });
    vi.restoreAllMocks();
    mockSheetViewport(true);
    mockKeyboard(320);
    render({ open: true, size: "fullscreen" });
    expect(requiredElement<HTMLDialogElement>("dialog").style.getPropertyValue("--sheet-keyboard-inset")).toBe("");
  });

  describe("layout contract — DESIGN.md Dialog (compact sheet below sm)", () => {
    it("anchors the compact dialog to the bottom edge below sm and keeps the centred 32rem dialog from sm", () => {
      mount({ open: true, size: "compact" });
      const dialog = requiredElement<HTMLDialogElement>("dialog");
      const classes = dialog.className.split(" ");

      expect(classes).toEqual(expect.arrayContaining([
        "m-auto",
        "w-[min(32rem,calc(100vw-2rem))]",
        "rounded-dialog",
        "app-sheet-dialog",
        "max-sm:mx-0",
        "max-sm:mt-auto",
        "max-sm:mb-[var(--sheet-keyboard-inset,0px)]",
        "max-sm:w-screen",
        "max-sm:max-w-none",
        "max-sm:max-h-[calc(min(85dvh,calc(100dvh-env(safe-area-inset-top,0px)-1rem))-var(--sheet-keyboard-inset,0px))]",
        "max-sm:rounded-b-none",
        "max-sm:border-x-0",
        "max-sm:border-b-0",
      ]));
      expect(classes.filter((name) => name.startsWith("sm:"))).toEqual([]);
      expect(dialog.querySelector("[data-sheet-grabber]")?.className).toContain("sm:hidden");
      expect(dialog.querySelector("header")?.className).toContain("max-sm:pl-[max(1.25rem,env(safe-area-inset-left,0px))]");
      expect(dialog.querySelector("header")?.className).toContain("max-sm:pr-[max(1.25rem,env(safe-area-inset-right,0px))]");
      expect(dialog.querySelector("header + div")?.className).toContain("max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]");
    });

    it("pads the footer, not the body, for the bottom safe area when there is a footer", () => {
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
      act(() => {
        root?.render(
          <ModalDialog footer={<button type="button">ยืนยัน</button>} onRequestClose={() => undefined} size="compact" title="ยืนยัน">
            เนื้อหา
          </ModalDialog>,
        );
      });
      const dialog = requiredElement<HTMLDialogElement>("dialog");

      expect(dialog.querySelector("footer")?.className).toContain("max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]");
      expect(dialog.querySelector("header + div")?.className).not.toContain("safe-area-inset-bottom");
    });

    it("leaves the default and full-screen sizes without the sheet classes", () => {
      mount({ open: true, size: "default" });
      expect(requiredElement<HTMLDialogElement>("dialog").className).not.toContain("app-sheet-dialog");
      expect(requiredElement<HTMLDialogElement>("dialog").className).toContain("w-[min(64rem,calc(100vw-2rem))]");

      render({ open: false, size: "default" });
      render({ open: true, size: "fullscreen" });
      expect(requiredElement<HTMLDialogElement>("dialog").className).not.toContain("app-sheet-dialog");
      expect(requiredElement<HTMLDialogElement>("dialog").className).not.toContain("max-sm:mt-auto");
    });

    it("slides the sheet in below sm only, without motion when reduced motion is requested", () => {
      const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");

      expect(css).toMatch(/@keyframes demi-sheet-enter \{\s*from \{\s*transform: translateY\(100%\);/u);
      expect(css).toMatch(
        /@media \(max-width: 39\.999rem\) and \(prefers-reduced-motion: no-preference\) \{\s*dialog\.app-sheet-dialog\[open\] \{\s*animation: demi-sheet-enter 200ms/u,
      );
    });
  });
});
