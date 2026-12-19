import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StatusBadge } from "./status-badge";

describe("layout contract — StatusBadge", () => {
  it("is a 14px pill with 4px vertical padding and keeps the caller's classes", () => {
    const html = renderToStaticMarkup(<StatusBadge className="mt-2" variant="success">พร้อมใช้งาน</StatusBadge>);
    const classes = /class="([^"]+)"/u.exec(html)?.[1]?.split(" ") ?? [];
    expect(classes).toEqual(expect.arrayContaining(["type-status", "rounded-full", "px-3", "py-1", "text-sm", "bg-success-soft", "text-success", "mt-2"]));
    expect(html).toContain(">พร้อมใช้งาน</span>");
  });
});
