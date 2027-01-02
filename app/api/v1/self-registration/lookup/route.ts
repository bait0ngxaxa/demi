import { THAI_NATIONAL_ID_MESSAGES, thaiNationalIdError } from "@/modules/identity/schemas/identity-schemas";
import { InfrastructureError, ValidationError } from "@/shared/errors/application-error";
import {
  lookupPublicSelfRegistration,
  SELF_REGISTRATION_RETRY_MESSAGE,
  SelfRegistrationRateLimitedError,
} from "@/modules/self-registration/services/self-registration-service";
import {
  getTrustedClientIpAddress,
  publicSelfRegistrationJson,
  readBoundedJsonBody,
} from "@/modules/self-registration/transport/http-response";

/** The reason the number has the wrong shape; it never depends on whether a person or an account exists. */
function nationalIdMessage(body: unknown): string {
  const nationalId = typeof body === "object" && body !== null && "nationalId" in body ? body.nationalId : undefined;

  return thaiNationalIdError(nationalId) ?? THAI_NATIONAL_ID_MESSAGES.length;
}

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await readBoundedJsonBody(request);
  } catch {
    return publicSelfRegistrationJson({ message: THAI_NATIONAL_ID_MESSAGES.missing }, 400);
  }

  try {
    const outcome = await lookupPublicSelfRegistration(
      body,
      { ipAddress: getTrustedClientIpAddress(request) ?? "" },
    );
    return publicSelfRegistrationJson(outcome);
  } catch (error: unknown) {
    if (error instanceof SelfRegistrationRateLimitedError) {
      return publicSelfRegistrationJson({ outcome: "RETRY", message: SELF_REGISTRATION_RETRY_MESSAGE }, 429);
    }
    if (error instanceof ValidationError) {
      return publicSelfRegistrationJson({ message: nationalIdMessage(body) }, 400);
    }
    if (error instanceof InfrastructureError) {
      return publicSelfRegistrationJson({ outcome: "RETRY", message: SELF_REGISTRATION_RETRY_MESSAGE }, 503);
    }
    return publicSelfRegistrationJson({ outcome: "RETRY", message: SELF_REGISTRATION_RETRY_MESSAGE }, 503);
  }
}
