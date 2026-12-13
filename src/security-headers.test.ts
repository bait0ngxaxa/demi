import { expect, it } from "vitest";
import config from "../next.config";

it("sets only the baseline headers globally before registration overrides", async () => {
  expect(config.poweredByHeader).toBe(false);
  const rules = await config.headers?.();
  expect(rules?.[0]).toEqual({
    source: "/:path*",
    headers: [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    ],
  });
  for (const source of ["/register", "/api/v1/self-registration/:path*"]) {
    expect(rules?.find((rule) => rule.source === source)?.headers).toEqual(expect.arrayContaining([
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Cache-Control", value: "no-store, max-age=0" },
    ]));
  }
});
