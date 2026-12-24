import { type ApplicationReadiness, getApplicationReadiness } from "@/lib/health/application-readiness";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: { result: ApplicationReadiness; expiresAt: number } | undefined;
let inFlight: Promise<ApplicationReadiness> | undefined;

function publicReadiness(): Promise<ApplicationReadiness> {
  if (cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.result);
  inFlight ??= getApplicationReadiness().then((result) => {
    cached = { result, expiresAt: Date.now() + (result.ready ? 10_000 : 2_000) };
    return result;
  }).finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

/**
 * Readiness: database reachable, shipped migrations applied, core configuration valid, identity hash keys those
 * of the database. Booleans only. `checks.jitOff`
 * is reported but advisory: it never turns the response into 503.
 */
export async function GET(): Promise<Response> {
  const { ready, checks } = await publicReadiness();
  return Response.json(
    { status: ready ? "ok" : "unavailable", checks },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
