import { expect, it } from "vitest";
import { rateLimitPrincipalForIp, trustedClientIpAddress } from "./trusted-client-ip";

it.each(["192.0.2.1", "::ffff:192.0.2.1", "0:0:0:0:0:FFFF:C000:0201"])("shares the IPv4 principal for %s", (ip) => {
  expect(rateLimitPrincipalForIp(ip)).toBe("192.0.2.1");
});

it("groups only the same canonical IPv6 prefix", () => {
  for (const ip of ["2001:DB8:0:1::1", "2001:0db8:0000:0001:ffff:0:0:ffff", "2001:db8:0:1::192.0.2.1"]) {
    expect(rateLimitPrincipalForIp(ip)).toBe("2001:db8:0:1::/64");
  }
  expect(rateLimitPrincipalForIp("2001:db8:0:2::1")).toBe("2001:db8:0:2::/64");
  expect(rateLimitPrincipalForIp("::1")).toBe("0:0:0:0::/64");
  expect(trustedClientIpAddress(new Headers({ "x-real-ip": "2001:DB8::1" }))).toBe("2001:DB8::1");
});

it("rejects invalid input", () => {
  expect(trustedClientIpAddress(new Headers({ "x-real-ip": "invalid" }))).toBeNull();
  expect(() => rateLimitPrincipalForIp("invalid")).toThrowError(expect.objectContaining({ code: "INFRASTRUCTURE" }));
});
