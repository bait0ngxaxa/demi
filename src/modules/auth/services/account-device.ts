import "server-only";
import type { AccountDevice, AccountClient } from "@prisma/client";

type Device = { deviceType: AccountDevice; browserName: string; osName: string; clientType: AccountClient };

export function accountDevice(header: string | null): Device {
  const ua = header && header.length <= 1024 && /^[ -~]+$/.test(header) ? header : "";
  const ios = /iPhone|iPad|iPod|Macintosh.*Mobile\//i.test(ua);
  const android = /Android/i.test(ua);
  const osName = ios ? "iOS" : android ? "Android" : /Windows/i.test(ua) ? "Windows"
    : /Macintosh|Mac OS X/i.test(ua) ? "macOS" : /Linux/i.test(ua) ? "Linux" : "Unknown";
  const tablet = /iPad|Tablet|Macintosh.*Mobile\//i.test(ua) || (android && !/Mobile/i.test(ua));
  const browserName = /\bEdg(e|A|iOS)?\//i.test(ua) ? "Edge"
    : /\bSamsungBrowser\//i.test(ua) ? "Samsung Internet"
    : /\b(Firefox|FxiOS)\//i.test(ua) ? "Firefox"
    : /\b(Chrome|CriOS)\//i.test(ua) ? "Chrome"
    : /Version\/.*Safari\//i.test(ua) ? "Safari" : "Unknown";
  return {
    browserName, osName,
    deviceType: tablet ? "TABLET" : ios || android || /Mobile/i.test(ua) ? "MOBILE"
      : osName === "Unknown" ? "UNKNOWN" : "DESKTOP",
    clientType: /\bLine\/\d/i.test(ua) ? "LINE_IN_APP" : browserName === "Unknown" ? "UNKNOWN" : "WEB",
  };
}
