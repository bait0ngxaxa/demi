import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createJiti } from "jiti";

// The importable part of scripts/identity-hash-rotate.mjs; importing it runs nothing.
// Adds the newest key of DEMI_IDENTITY_HASH_WRAP_KEYS to every stored identity, session and LINE hash (ADR-0046, runbook
// in docs/operations/DEPLOY_VPS.md §5). Run it with the NEW environment file while the application is stopped. Without
// --apply nothing is changed. Prints layer numbers and counts only: no key, hash or person.
//
// Exit codes: 0 applied, already applied or, in a dry run, ready to apply; 1 invalid options or an unexpected failure;
// 2 refused, because the keys, the data or a running application do not allow it, and nothing was changed.

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const USAGE = "Usage: identity-hash-rotate [--dry-run | --apply] [--batch-size N]";

/** What the operator does next, by the reason of the refusal. */
export const REFUSAL_ADVICE = {
  KEYS_NOT_RECORDED: "The database has no recorded keys. Start this release with the OLD environment file, log in once, then try again.",
  KEYS_DO_NOT_MATCH: "The environment file must hold every old key unchanged and exactly one new key at the end.",
  UNKNOWN_LINE_KEY: "A LINE account was linked under another key. Do not continue; ask engineering.",
  DATABASE_IN_USE: "Something still writes to the database. Stop the application and the scheduler timer, then try again.",
  ROW_COUNT_MISMATCH: "The number of changed rows was not the expected one. Do not continue; ask engineering.",
};

/** Returns the service input, or null when the arguments are not exactly understood. The service checks the range. */
export function parseRotationOptions(args) {
  const input = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run" || argument === "--apply") {
      if ("mode" in input) return null;
      input.mode = argument === "--apply" ? "APPLY" : "DRY_RUN";
      continue;
    }
    index += 1;
    const value = args[index];
    if (argument !== "--batch-size" || "batchSize" in input || value === undefined || !/^[1-9]\d{0,5}$/u.test(value)) return null;
    input.batchSize = Number(value);
  }
  return input;
}

async function loadRotation() {
  const jiti = createJiti(import.meta.url, {
    alias: { "server-only": resolve(repositoryRoot, "node_modules", "server-only", "empty.js") },
    tsconfigPaths: true,
  });
  const service = await jiti.import(resolve(repositoryRoot, "src", "modules", "identity", "services", "identity-hash-rotation-service.ts"));
  return service.rotateIdentityHashKeys;
}

export async function runRotation(args, { load = loadRotation, log = console.log, logError = console.error } = {}) {
  const input = parseRotationOptions(args);
  if (!input) {
    logError(`identity_hash_rotation INVALID_OPTIONS. ${USAGE}`);
    return 1;
  }
  try {
    const report = await (await load())(input);
    log("identity_hash_rotation", JSON.stringify(report));
    return 0;
  } catch (error) {
    const { code, reason } = typeof error === "object" && error !== null ? error : {};
    if (code === "VALIDATION") {
      logError(`identity_hash_rotation INVALID_OPTIONS. ${USAGE}`);
      return 1;
    }
    if (typeof reason === "string" && Object.hasOwn(REFUSAL_ADVICE, reason)) {
      logError(`identity_hash_rotation REFUSED ${reason}. Nothing was changed. ${REFUSAL_ADVICE[reason]}`);
      return 2;
    }
    // The cause may hold connection details, so only the class of failure is printed. A connection lost during the commit
    // looks the same here, so the operator asks the database instead of assuming a rollback.
    logError("identity_hash_rotation FAILED. All of the work was committed or none of it. Run the command again without --apply: ALREADY_APPLIED means committed, READY means that nothing was changed.");
    return 1;
  }
}
