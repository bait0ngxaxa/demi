// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { readRepoSource } from "../tests/support/repo-source-index";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/app/no-such-page",
}));

import ApplicationNotFound from "./app/not-found";
import ErrorPage from "./error";
import GlobalError from "./global-error";
import NotFound, { metadata } from "./not-found";

const LINE = "ลิงก์อาจไม่ถูกต้อง หรือบัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้";

function render(element: React.JSX.Element): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(element);
  return root;
}
const headings = (root: ParentNode): (string | null)[] => [...root.querySelectorAll("h1")].map(({ textContent }) => textContent);
const actions = (root: ParentNode): HTMLElement[] => [...root.querySelectorAll<HTMLElement>("main a, main button")];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe("not-found pages", () => {
  it("outside the shell: one Thai heading, one line and one 48px way home", () => {
    const root = render(<NotFound />);
    expect(headings(root)).toEqual(["ไม่พบหน้านี้"]);
    expect(root.textContent).toBe(`DEMIไม่พบหน้านี้${LINE}ไปหน้าแรก`);
    expect(actions(root).map((link) => link.getAttribute("href"))).toEqual(["/app"]);
    expect(actions(root)[0]?.classList.contains("min-h-12")).toBe(true);
    expect(metadata.title).toBe("ไม่พบหน้านี้");
  });

  it("inside the shell: the same words, and no second main", () => {
    const root = render(<ApplicationNotFound />);
    expect(headings(root)).toEqual(["ไม่พบหน้านี้"]);
    expect(root.textContent).toContain(LINE);
    expect([...root.querySelectorAll("a")].at(-1)?.textContent).toBe("ไปหน้าแรก");
    expect([...root.querySelectorAll("a")].at(-1)?.getAttribute("href")).toBe("/app");
    expect(root.querySelector("main")).toBeNull();
  });
});

describe("error pages without a shell", () => {
  it("app/error.tsx keeps its words and both recovery actions", () => {
    const root = render(<ErrorPage error={new Error("private data")} retry={() => undefined} />);
    expect(root.textContent).toBe("DEMIระบบไม่พร้อมใช้งานชั่วคราวไม่สามารถตรวจสอบการเข้าใช้งานได้ในขณะนี้ กรุณาลองใหม่อีกครั้งลองอีกครั้งกลับไปหน้าเข้าสู่ระบบ");
    expect(root.querySelector('a[href="/login"]')).not.toBeNull();
    expect(actions(root).every((action) => action.classList.contains("min-h-12"))).toBe(true);
  });

  it("app/global-error.tsx is a whole Thai document that names no detail of the failure", () => {
    const markup = renderToStaticMarkup(<GlobalError error={new Error("private data")} retry={() => undefined} />);
    const page = new DOMParser().parseFromString(markup, "text/html");
    expect(page.documentElement.lang).toBe("th");
    expect(page.title).toBe("ระบบไม่พร้อมใช้งานชั่วคราว | DEMI");
    expect(headings(page)).toEqual(["ระบบไม่พร้อมใช้งานชั่วคราว"]);
    expect(page.body.textContent).toContain("กรุณาลองใหม่อีกครั้ง");
    expect(markup).not.toContain("private data");
    // The root layout that normally loads the styles has failed.
    expect(readRepoSource("app/global-error.tsx")).toContain('import "./globals.css";');
  });

  it.each([["error", ErrorPage], ["global-error", GlobalError]] as const)("%s retries through Next.js", async (_name, Page) => {
    const retry = vi.fn();
    const container = document.implementation.createHTMLDocument();
    const root = createRoot(Page === GlobalError ? container : container.body);
    await act(async () => root.render(<Page error={new Error("synthetic")} retry={retry} />));
    await act(async () => container.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(retry).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });
});
