import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import ts from "typescript";
import { expect, it, vi } from "vitest";

import { propagateSupabaseCookies } from "./supabase-proxy";

it.each(["production", "development"] as const)("serializes refreshed session cookies in %s", async (mode) => {
  vi.stubEnv("NODE_ENV", mode);
  vi.resetModules();
  try {
    const { SUPABASE_AUTH_COOKIE_OPTIONS } = await import("./auth-cookie-options");
    const response = propagateSupabaseCookies(new NextRequest("https://example.org/"), [
      { name: "sb-session", value: "refreshed", options: SUPABASE_AUTH_COOKIE_OPTIONS },
    ], {});
    const flags = response.headers.get("set-cookie")?.toLowerCase().split("; ");
    expect(flags).toEqual(expect.arrayContaining(["sb-session=refreshed", "httponly", "path=/", "samesite=lax"]));
    expect(flags?.includes("secure")).toBe(mode === "production");
    expect(flags?.some((flag) => flag.startsWith("domain="))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
  }
});

it("requires shared cookie options at every server client call", () => {
  let calls = 0;
  for (const root of ["src", "app", "scripts", "."]) {
    for (const file of readdirSync(root, { recursive: root !== ".", encoding: "utf8" })) {
      if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
      const path = join(root, file);
      const source = readFileSync(path, "utf8");
      if (!source.includes("createServerClient")) continue;
      const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
      function inspect(node: ts.Node): void {
        if (ts.isCallExpression(node) && node.expression.getText(tree).split(".").at(-1) === "createServerClient") {
          calls++;
          const options = node.arguments[2];
          expect(options && ts.isObjectLiteralExpression(options) && options.properties.some((property) =>
            ts.isPropertyAssignment(property) && property.name.getText(tree) === "cookieOptions" &&
            property.initializer.getText(tree) === "SUPABASE_AUTH_COOKIE_OPTIONS"), path).toBe(true);
        }
        ts.forEachChild(node, inspect);
      }
      inspect(tree);
    }
  }
  expect(calls).toBeGreaterThanOrEqual(2);
});
