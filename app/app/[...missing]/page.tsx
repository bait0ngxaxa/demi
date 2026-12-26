import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "ไม่พบหน้านี้",
};

/**
 * Every address under /app that no page answers. Without it the router's request gets a bare 404, reloads the document,
 * and the proxy sends that document back to the same request until the loop guard stops it on a connection error.
 * Below the protected layout it ends on app/app/not-found.tsx, or on /login when nobody is signed in.
 */
export default function UnmatchedApplicationPage(): never {
  notFound();
}
