import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env/server", () => ({ getServerEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co" }) }));

import { parseSessionClaims, passwordAuthenticatedAtFromClaims } from "./session-claims";

const now = new Date("2026-12-30T03:00:00.000Z");
const seconds = (offset = 0): number => now.getTime() / 1000 + offset;
const at = (offset: number): Date => new Date(now.getTime() + offset * 1000);
const read = (amr: unknown): Date | null => passwordAuthenticatedAtFromClaims({ amr }, now);

describe("password sign-in time from verified claims", () => {
  it("reads the password entry and takes the newest of several", () => {
    expect(read([{ method: "password", timestamp: seconds(-30) }])).toEqual(at(-30));
    expect(read([
      { method: "password", timestamp: seconds(-900) },
      { method: "token_refresh", timestamp: seconds(-5) },
      { method: "password", timestamp: seconds(-300) },
      { method: "totp", timestamp: seconds(-10) },
    ])).toEqual(at(-300));
  });

  it("allows 60 seconds of clock skew and refuses more", () => {
    expect(read([{ method: "password", timestamp: seconds(60) }])).toEqual(at(60));
    expect(read([{ method: "password", timestamp: seconds(61) }])).toBeNull();
    expect(read([{ method: "password", timestamp: seconds(-30) }, { method: "password", timestamp: seconds(61) }])).toBeNull();
  });

  it.each([
    ["a string array", ["password"]],
    ["a missing value", undefined],
    ["null", null],
    ["an empty list", []],
    ["only a token refresh", [{ method: "token_refresh", timestamp: seconds(-5) }]],
    ["a text timestamp", [{ method: "password", timestamp: String(seconds(-5)) }]],
    ["no timestamp", [{ method: "password" }]],
    ["milliseconds", [{ method: "password", timestamp: now.getTime() }]],
    ["an unsafe number", [{ method: "password", timestamp: Number.POSITIVE_INFINITY }]],
    ["one malformed entry", [{ method: "password", timestamp: seconds(-5) }, null]],
    ["an object", { method: "password", timestamp: seconds(-5) }],
  ])("returns null for %s", (_label, amr) => {
    expect(read(amr)).toBeNull();
  });

  it.each([undefined, null, "claims", 1, []])("never throws for claims %s", (claims) => {
    expect(passwordAuthenticatedAtFromClaims(claims, now)).toBeNull();
  });

  it("does not change what the session claims accept or return", () => {
    const claims = {
      sub: "5e0b6a1e-7c2f-4f7c-9d55-6a3c1c0e9f11", session_id: "70f59f2e-c97a-46d2-8c9f-bf35de411057",
      iss: "https://test.supabase.co/auth/v1", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 600,
    };
    expect(parseSessionClaims({ ...claims, amr: "malformed" })).toEqual(claims);
    expect(parseSessionClaims({ ...claims, amr: [{ method: "password", timestamp: 1 }] })).toEqual(claims);
  });
});
