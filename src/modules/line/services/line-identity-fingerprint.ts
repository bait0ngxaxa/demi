import "server-only";

import { getLineLoginEnv } from "@/lib/env/server";
import { persistentHash, persistentHashKeyId } from "@/modules/identity/services/persistent-hash";

export const LINE_FINGERPRINT_NAMESPACE = "DEMI_LINE_SUBJECT_V1";

/** The identifier stored next to a fingerprint: it names the outermost of `layers` keys (all of them by default). */
export function lineFingerprintKeyId(layers?: number): string {
  return persistentHashKeyId("DEMI_LINE_FINGERPRINT_KEY_ID_V1", layers).slice(0, 24);
}

export function createLineSubjectFingerprint(subject: string): {
  fingerprint: string;
  keyId: string;
} {
  // Throws when LINE Login is not configured; the keys themselves do not depend on LINE.
  getLineLoginEnv();
  return { fingerprint: persistentHash(`${LINE_FINGERPRINT_NAMESPACE}:${subject}`), keyId: lineFingerprintKeyId() };
}
