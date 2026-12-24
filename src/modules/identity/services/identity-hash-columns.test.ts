import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { IDENTITY_HASH_COLUMNS } from "./identity-hash-rotation-service";

/** ADR-0046: a rotation must reach every hash under IDENTITY_HASH_SECRET. A new column fails here until somebody decides. */
/** Named like a hash, but not a value to wrap: other keys, no key, or no hash at all. */
const NOT_THIS_KEY = [
  // Random single-use tokens, stored as a plain digest.
  "CaregiverInvitation.tokenHash", "AccountRecovery.tokenHash", "LinePasswordRecoveryCapability.tokenHash",
  "PatientActivation.tokenHash", "WorkforceActivation.tokenHash",
  // Digests of a submission, for idempotency.
  "PatientAppointment.creationRequestHash", "PatientFollowup.submissionRequestHash", "WorkforceBulkSubmission.requestFingerprint",
  // DEMI_APP_SIGNING_SECRET, for minutes. Some buckets are keyed by an identity hash and simply start again.
  "LineAccountActionIntent.challengeHash", "LineAccountActionIntent.sessionHash", "LineConversationReplyThrottle.keyHash",
  "LineWorkflowRateLimitBucket.keyHash", "PublicSelfRegistrationRateLimitBucket.keyHash", "AuthenticationAttemptThrottleBucket.keyHash",
  // The version of the message format.
  "AccountSession.hashVersion",
  // Identifies the outermost key; the rotation replaces it instead of wrapping it.
  "LineAccountBinding.lineSubjectFingerprintKeyId",
];

describe("columns of the identity hash keys", () => {
  it("classifies every schema column named like a hash or a fingerprint", () => {
    const schema = readFileSync(join(process.cwd(), "prisma", "schema.prisma"), "utf8");
    const named = [...schema.matchAll(/^model (\w+) \{\r?\n([\s\S]*?)^\}/gmu)].flatMap(([, model, body]) =>
      [...body.matchAll(/^ {2}(\w+)\s/gmu)].map(([, field]) => field).filter((field) => /hash|fingerprint/iu.test(field)).map((field) => `${model}.${field}`));
    const wrapped = IDENTITY_HASH_COLUMNS.map(({ table, column }) => `${table}.${column}`);

    expect(named.length).toBeGreaterThan(20);
    expect([...named].sort()).toEqual([...wrapped, ...NOT_THIS_KEY].sort());
  });
});
