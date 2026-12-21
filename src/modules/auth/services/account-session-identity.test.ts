import { createHmac, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { accountDevice } from "./account-device";
import { verifiedSessionHash } from "./account-session-identity";

const key = randomUUID();
vi.mock("@/lib/env/server", () => ({ getServerEnv: () => ({
  NEXT_PUBLIC_SUPABASE_URL: "https://example.org", IDENTITY_HASH_SECRET: key,
}) }));

it("binds verified subject and stable canonical session, separate from LINE", async () => {
  const sub = randomUUID();
  const id = randomUUID();
  const hash = (session_id: string, subject = sub) => verifiedSessionHash("transport", subject, {
    getClaims: async () => ({ data: { claims: { sub, session_id, iss: "https://example.org/auth/v1",
      aud: "authenticated", exp: Math.floor(Date.now()/1000) + 60 } }, error: null }),
  });
  const digest = await hash(id);
  expect(digest).toBe(createHmac("sha256", key).update("DEMI_ACCOUNT_SESSION_V1:" + id).digest("hex"));
  expect(await hash(id.toUpperCase())).toBe(digest);
  expect(await hash(randomUUID())).not.toBe(digest);
  expect(digest).not.toBe(createHmac("sha256", key).update("DEMI_LINE_SESSION_V1:" + id).digest("hex"));
  await expect(hash("bad")).rejects.toThrow();
  await expect(hash(id, randomUUID())).rejects.toThrow();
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
