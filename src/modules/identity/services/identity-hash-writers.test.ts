import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * ADR-0046: a freshly computed identity, session or LINE hash is stored only under the key guard. A new file that writes
 * one of the columns fails here until it runs the guard in the same transaction and is added to the list.
 */
const root = process.cwd();
const GUARD = "assertIdentityHashKeysMatch(";
/** Files that write one of the columns, each inside a transaction that ran the guard first. */
const GUARDED_WRITERS = [
  "src/modules/auth/services/account-session-registry.ts",
  "src/modules/family/services/caregiver-account-claim-service.ts",
  "src/modules/family/services/caregiver-relationship-service.ts",
  "src/modules/hospital-onboarding/services/hospital-onboarding-service.ts",
  "src/modules/identity/services/identity-service.ts",
  "src/modules/line/services/line-account-service.ts",
  "src/modules/platform-admin-bootstrap/services/platform-admin-bootstrap-service.ts",
];
/** Copies the fingerprint of the LINE binding into its recovery capability; it computes no hash. */
const COPYING_WRITER = "src/modules/account-security/services/mediated-password-reset-service.ts";

const MODELS = ["person", "caregiverInvitation", "patientAccessRequest", "accountSession", "lineAccountBinding", "linePasswordRecoveryCapability"];
const TABLES = "Person|CaregiverInvitation|PatientAccessRequest|AccountSession|LineAccountBinding|LinePasswordRecoveryCapability";
const COLUMNS = "identityKeyHash|recipientIdentityKeyHash|sessionHash|lineSubjectFingerprint";
const WRITES = [
  // A new row, through the model or nested in the write of a related one.
  new RegExp(`\\.(?:${MODELS.join("|")})\\s*\\.(?:create|createMany|createManyAndReturn|upsert)\\(`, "u"),
  /\b(?:person|accountSessions|lineAccountBindings|caregiverInvitations\w*|passwordRecoveryCapabilities)\s*:\s*\{\s*(?:create|createMany|upsert|connectOrCreate)\s*:/u,
  new RegExp(`INSERT INTO\\s+"(?:${TABLES})"`, "u"),
  // A new value in an existing row. Removing one (null) needs no key.
  new RegExp(`\\.(?:${MODELS.join("|")})\\s*\\.update\\w*\\([^;]*?\\bdata\\s*:\\s*\\{[^{}]*\\b(?:${COLUMNS})\\s*(?::(?!\\s*null)|,)`, "u"),
  new RegExp(`\\bSET\\b[^;\`]*?"(?:${COLUMNS})"\\s*=\\s*\\$\\{[^;\`]*?\\bWHERE\\b`, "u"),
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx|mjs)$/u.test(entry.name) && !/\.test\.[a-z]+$/u.test(entry.name) ? [path] : [];
  });
}

describe("writers of the identity hash columns", () => {
  const writers = ["src", "app"].flatMap((directory) => sourceFiles(join(root, directory)))
    .map((path) => ({ path: relative(root, path).split(sep).join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ text }) => WRITES.some((pattern) => pattern.test(text)));

  it("are the reviewed files", () => {
    expect(writers.map(({ path }) => path).sort()).toEqual([...GUARDED_WRITERS, COPYING_WRITER].sort());
  });

  it("run the key guard, except the one that only copies", () => {
    expect(writers.filter(({ text }) => !text.includes(GUARD)).map(({ path }) => path)).toEqual([COPYING_WRITER]);
    const copying = writers.find(({ path }) => path === COPYING_WRITER)?.text ?? "";
    expect(copying).not.toContain("createLineSubjectFingerprint");
  });

  it.each([
    "await tx.person.create({ data });",
    "await tx.user.create({ data: { person: { create: { identityKeyHash } } } });",
    'await tx.$executeRaw`INSERT INTO "AccountSession" ("id") VALUES (1)`;',
    "await tx.person.update({ where: { id }, data: { identityKeyHash: hash } });",
    'await tx.$executeRaw`UPDATE "Person" SET "identityKeyHash" = ${hash} WHERE "id" = 1`;',
  ])("are recognized: %s", (statement) => {
    expect(WRITES.some((pattern) => pattern.test(statement))).toBe(true);
  });
});
