import { openLinePasswordRecovery } from "@/modules/line/services/line-password-recovery-service";
import { LineFailure } from "@/modules/line/domain/line-errors";
import { readAccountJson, requireSameOrigin } from "@/modules/line/transport/account-http";
import { isKnownRefusal } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    await requireSameOrigin(request);
    const result = await openLinePasswordRecovery(await readAccountJson(request));
    return Response.json(result, { headers: { "cache-control": "private, no-store" } });
  } catch (error: unknown) {
    // `readAccountJson` refuses a malformed body with a LineFailure.
    if (!isKnownRefusal(error) && !(error instanceof LineFailure)) {
      reportUnexpectedError("line.openPasswordRecoveryRoute", error);
      return Response.json({ status: "UNAVAILABLE" }, { status: 503, headers: { "cache-control": "private, no-store" } });
    }
    return Response.json({ status: "EXPIRED" }, { headers: { "cache-control": "private, no-store" } });
  }
}
