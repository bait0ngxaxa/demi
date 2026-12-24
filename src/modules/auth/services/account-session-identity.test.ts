import { createHmac, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { accountDevice } from "./account-device";
import { hashAccountSessionId as hash } from "./account-session-identity";

const key = randomUUID();
vi.mock("@/lib/env/server", () => ({ getServerEnv: () => ({
  NEXT_PUBLIC_SUPABASE_URL: "https://example.org", IDENTITY_HASH_SECRET: key,
}), getIdentityHashWrapKeys: () => [] }));

it("binds stable canonical session, separate from LINE", () => {
  const id = randomUUID();
  const digest = hash(id);
  expect(digest).toBe(createHmac("sha256", key).update("DEMI_ACCOUNT_SESSION_V1:" + id).digest("hex"));
  expect(hash(id.toUpperCase())).toBe(digest);
  expect(hash(randomUUID())).not.toBe(digest);
  expect(digest).not.toBe(createHmac("sha256", key).update("DEMI_LINE_SESSION_V1:" + id).digest("hex"));
  expect(() => hash("bad")).toThrow();
});

it.each([
  ["Windows NT 10.0 Chrome/120", "Windows", "Chrome", "DESKTOP"],
  ["Windows Chrome/120 Edg/120", "Windows", "Edge", "DESKTOP"],
  ["Linux Firefox/100", "Linux", "Firefox", "DESKTOP"],
  ["Macintosh Version/17 Safari/605", "macOS", "Safari", "DESKTOP"],
  ["iPhone Version/17 Mobile/1 Safari/605", "iOS", "Safari", "MOBILE"],
  ["Android Mobile Chrome/120", "Android", "Chrome", "MOBILE"],
  ["Android Chrome/120 SamsungBrowser/22", "Android", "Samsung Internet", "TABLET"],
])("normalizes %s", (ua, osName, browserName, deviceType) => {
  expect(accountDevice(ua)).toEqual({ osName, browserName, deviceType, clientType: "WEB" });
});
it("bounds untrusted input and only labels LINE", () => {
  expect(accountDevice("iPhone Line/14").clientType).toBe("LINE_IN_APP");
  for (const value of [null, "private", "Windows\nChrome/12", "Chrome/" + "1".repeat(1024)]) {
    expect(accountDevice(value)).toEqual({ browserName: "Unknown", osName: "Unknown", deviceType: "UNKNOWN", clientType: "UNKNOWN" });
  }
});
