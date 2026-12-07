// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { RoundState } from "../domain/round-steps";
import { ROUND_STRIP_STATE_CLASSES, ROUND_STRIP_STATE_LABELS, RoundStrip, type RoundStripEntry } from "./round-strip";

const entries: RoundStripEntry[] = [
  { roundNumber: 1, state: "COMPLETED" },
  { roundNumber: 2, state: "IN_PROGRESS" },
  { roundNumber: 3, state: "NOT_STARTED" },
  { roundNumber: 4, state: "LOCKED" },
];

function render(props: Partial<Parameters<typeof RoundStrip>[0]> = {}): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(createElement(RoundStrip, { label: "ความคืบหน้าแต่ละครั้งของ ทดสอบ", entries, ...props }));
  return container;
}

function pill(root: HTMLElement, state: RoundState): HTMLElement | null {
  return root.querySelector(`li[data-round-state="${state}"] span[aria-hidden="true"]`);
}

describe("RoundStrip", () => {
  it("styles each state, puts the number before the glyph and names the state in text", () => {
    const root = render();
    for (const entry of entries) {
      const marker = pill(root, entry.state);
      for (const name of ROUND_STRIP_STATE_CLASSES[entry.state].split(" ")) expect(marker?.classList.contains(name)).toBe(true);
      expect(marker?.firstChild?.textContent).toBe(String(entry.roundNumber));
    }
    expect(pill(root, "COMPLETED")?.querySelector("svg path")?.getAttribute("d")).toBe("m5 12 4 4L19 6");
    expect(pill(root, "IN_PROGRESS")?.querySelector("svg circle")).not.toBeNull();
    expect(pill(root, "NOT_STARTED")?.querySelector("svg")).toBeNull();
    expect(pill(root, "LOCKED")?.querySelector("svg rect")).not.toBeNull();
    expect([...root.querySelectorAll(".sr-only")].map((label) => label.textContent)).toEqual(
      entries.map(({ roundNumber, state }) => `ครั้งที่ ${roundNumber} ${ROUND_STRIP_STATE_LABELS[state]}`),
    );
    expect(root.querySelector("a")).toBeNull();
    expect(root.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it("renders nothing without rounds", () => {
    expect(render({ entries: [] }).innerHTML).toBe("");
  });

  it("links every unlocked round with a 44px hit area, an accessible name and the current round marked", () => {
    const root = render({ hrefForRound: (roundNumber) => `/rounds#round-${roundNumber}` });
    const links = [...root.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/rounds#round-1", "/rounds#round-2", "/rounds#round-3"]);
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual(["ครั้งที่ 1 จบแล้ว", "ครั้งที่ 2 กำลังทำ", "ครั้งที่ 3 ยังไม่เริ่ม"]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([null, "step", "step"]);
    for (const area of root.querySelectorAll("[data-round-hit-area]")) {
      expect(area.classList.contains("min-h-11")).toBe(true);
      expect(area.classList.contains("min-w-11")).toBe(true);
    }
    for (const link of links) {
      expect(link.className).toContain("focus-visible:outline-none");
      expect(link.querySelector('span[aria-hidden="true"]')?.className).toContain("group-focus-visible:ring-focus-ring");
    }
    const locked = root.querySelector('li[data-round-state="LOCKED"]');
    expect(locked?.querySelector("a")).toBeNull();
    expect(locked?.textContent).toContain("ครั้งที่ 4 ยังเปิดไม่ได้");
  });
});
