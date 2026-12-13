import { isIP } from "node:net";

import { InfrastructureError } from "@/shared/errors/application-error";

/** Only for throttling. Preserve the original address for audit and logging. */
export function rateLimitPrincipalForIp(ip: string): string {
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6) throw new InfrastructureError("Rate limit client address is unavailable");

  // URL canonicalizes case, leading zeros and dotted IPv4 tails. Drop the local zone identifier.
  const address = new URL("http://[" + ip.split("%")[0] + "]").hostname.slice(1, -1);
  const [left, right] = address.split("::");
  const head = left ? left.split(":") : [];
  const tail = right ? right.split(":") : [];
  const words = [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail];
  if (words.slice(0, 6).join(":") === "0:0:0:0:0:ffff") {
    return words.slice(6).flatMap((word) => {
      const value = Number.parseInt(word, 16);
      return [value >> 8, value & 255];
    }).join(".");
  }
  return words.slice(0, 4).join(":") + "::/64";
}

/** Nginx overwrites this header after resolving Cloudflare's trusted real IP. */
export const TRUSTED_PROXY_CLIENT_IP_HEADER = "x-real-ip";

export function trustedClientIpAddress(headers: Pick<Headers, "get">): string | null {
  const value = headers.get(TRUSTED_PROXY_CLIENT_IP_HEADER)?.trim();
  return value && isIP(value) ? value : null;
}
