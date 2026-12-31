// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installUpNavigationTracking, navigateUp, normalizeRoute, noteRouteChange, resolveUpTarget } from "./up-navigation";

let uninstall: () => void = () => undefined;

function router() {
  return { back: vi.fn<() => void>(), push: vi.fn<(href: string) => void>() };
}

/** Clicks an in-page link the way a person does, then lets the "router" land on its URL. */
function clickLink(href: string, init: MouseEventInit = {}, attributes: Record<string, string> = {}): HTMLAnchorElement {
  const anchor = document.createElement("a");
  anchor.href = href;
  for (const [name, value] of Object.entries(attributes)) anchor.setAttribute(name, value);
  anchor.textContent = "ลิงก์";
  document.body.append(anchor);
  anchor.addEventListener("click", (event) => event.preventDefault());
  anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));
  return anchor;
}

function arriveAt(route: string): void {
  window.history.pushState(null, "", route);
  noteRouteChange(route);
}

beforeEach(() => {
  window.history.replaceState(null, "", "/app/patients?page=2&q=%E0%B8%AA");
  uninstall = installUpNavigationTracking(document);
  noteRouteChange("/app/patients?page=2&q=%E0%B8%AA");
});

afterEach(() => {
  uninstall();
  document.body.replaceChildren();
});

describe("navigateUp", () => {
  it("pushes the parent after a deep-link entry, so Up never leaves the app", () => {
    window.history.replaceState(null, "", "/app/patients/rel-1");
    noteRouteChange("/app/patients/rel-1");
    const target = router();

    navigateUp("/app/patients", target, "/app/patients/rel-1");

    expect(target.push).toHaveBeenCalledExactlyOnceWith("/app/patients");
    expect(target.back).not.toHaveBeenCalled();
  });

  it("goes back after a link click from the parent list, keeping its query and page", () => {
    clickLink("/app/patients/rel-1");
    arriveAt("/app/patients/rel-1");
    const target = router();

    navigateUp("/app/patients?hospitalId=H", target, "/app/patients/rel-1");

    expect(target.back).toHaveBeenCalledOnce();
    expect(target.push).not.toHaveBeenCalled();
  });

  it("pushes the parent after a link click from a page that is not the parent", () => {
    window.history.replaceState(null, "", "/app/appointments");
    noteRouteChange("/app/appointments");
    clickLink("/app/patients/rel-1");
    arriveAt("/app/patients/rel-1");
    const target = router();

    navigateUp("/app/patients", target, "/app/patients/rel-1");

    expect(target.push).toHaveBeenCalledExactlyOnceWith("/app/patients");
    expect(target.back).not.toHaveBeenCalled();
  });

  it("forgets the click on popstate (system back/forward)", () => {
    clickLink("/app/patients/rel-1");
    arriveAt("/app/patients/rel-1");
    window.dispatchEvent(new PopStateEvent("popstate"));
    const target = router();

    navigateUp("/app/patients", target, "/app/patients/rel-1");

    expect(target.push).toHaveBeenCalledOnce();
    expect(target.back).not.toHaveBeenCalled();
  });

  it.each([
    ["a modifier click", { ctrlKey: true }, {}],
    ["a middle click", { button: 1 }, {}],
    ["a new-tab link", {}, { target: "_blank" }],
    ["a download link", {}, { download: "" }],
  ])("ignores %s", (_label, init, attributes) => {
    clickLink("/app/patients/rel-1", init, attributes);
    arriveAt("/app/patients/rel-1");
    const target = router();

    navigateUp("/app/patients", target, "/app/patients/rel-1");

    expect(target.push).toHaveBeenCalledOnce();
    expect(target.back).not.toHaveBeenCalled();
  });

  it("forgets a click when the route changes somewhere else", () => {
    clickLink("/app/patients/rel-1");
    arriveAt("/app/patients/rel-2");
    const target = router();

    navigateUp("/app/patients", target, "/app/patients/rel-2");

    expect(target.push).toHaveBeenCalledOnce();
  });

  it("a Parent leaves a child report for its own report: the same page with another query is pushed (H-45)", () => {
    window.history.replaceState(null, "", "/app/hospitals/reporting?hospitalId=child-1");
    noteRouteChange("/app/hospitals/reporting?hospitalId=child-1");
    clickLink("/app/hospitals/reporting?hospitalId=child-2");
    arriveAt("/app/hospitals/reporting?hospitalId=child-2");
    const target = router();

    navigateUp("/app/hospitals/reporting?hospitalId=parent", target, "/app/hospitals/reporting?hospitalId=child-2");

    expect(target.push).toHaveBeenCalledExactlyOnceWith("/app/hospitals/reporting?hospitalId=parent");
    expect(target.back).not.toHaveBeenCalled();
  });

  it("compares queries as useSearchParams serializes them", () => {
    expect(normalizeRoute("/app/patients?q=a%20b#top")).toBe(normalizeRoute("/app/patients?q=a+b"));
  });
});

describe("resolveUpTarget", () => {
  const base = { breadcrumbHref: null, activeTabHref: null, pathname: "/app/patients/rel-1", workspace: "work" as const };

  it("prefers the last linked breadcrumb", () => {
    expect(resolveUpTarget({ ...base, kind: "stack", breadcrumbHref: "/app/patients?hospitalId=H", activeTabHref: "/app/patients" }))
      .toBe("/app/patients?hospitalId=H");
  });

  it("falls back to the screen's tab when it is not this page", () => {
    expect(resolveUpTarget({ ...base, kind: "stack", activeTabHref: "/app/patients" })).toBe("/app/patients");
    expect(resolveUpTarget({ ...base, kind: "stack", activeTabHref: "/app/patients/rel-1?tab=x" })).toBeNull();
  });

  it("closes a flow to the current workspace home", () => {
    expect(resolveUpTarget({ ...base, kind: "flow" })).toBe("/app");
    expect(resolveUpTarget({ ...base, kind: "flow", workspace: "personal" })).toBe("/app/personal");
  });

  it("has no target on root screens", () => {
    expect(resolveUpTarget({ ...base, kind: "root", breadcrumbHref: "/app" })).toBeNull();
  });
});
