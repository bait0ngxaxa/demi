import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createJiti } from "jiti";

// Retention maintenance of the account session registry (ADR-0042, docs/operations/ACCOUNT_SESSION_MAINTENANCE.md).
// Without --apply nothing is changed. Prints aggregate counts only: no account, session or hash.
//
// Exit codes: 0 every eligible record was handled (or, in a dry run, counted); 1 invalid options or at least one step
// failed; 2 no failure, but eligible records remain, so run it again.

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const USAGE = "Usage: account-session-cleanup [--dry-run | --apply] [--batch-size N] [--max-batches N]";
const NUMBER_OPTIONS = { "--batch-size": "batchSize", "--max-batches": "maxBatches" };

/** Returns the service input, or null when the arguments are not exactly understood. The service checks the ranges. */
export function parseCleanupOptions(args) {
  const input = {};
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--dry-run" || argument === "--apply") {
      if ("mode" in input) return null;
      input.mode = argument === "--apply" ? "APPLY" : "DRY_RUN";
      continue;
    }
    const name = Object.hasOwn(NUMBER_OPTIONS, argument) ? NUMBER_OPTIONS[argument] : null;
    index += 1;
    const value = args[index];
    if (!name || name in input || value === undefined || !/^[1-9]\d{0,5}$/u.test(value)) return null;
    input[name] = Number(value);
  }
  return input;
}

export function cleanupExitCode(report) {
  if (report.errors > 0) return 1;
  return report.moreWork ? 2 : 0;
}

async function loadMaintenance() {
  const jiti = createJiti(import.meta.url, {
    alias: { "server-only": resolve(repositoryRoot, "node_modules", "server-only", "empty.js") },
    tsconfigPaths: true,
  });
  const service = await jiti.import(resolve(repositoryRoot, "src", "modules", "auth", "services", "account-session-maintenance-service.ts"));
  return service.runAccountSessionMaintenance;
}

export async function runCleanup(args, { load = loadMaintenance, log = console.log, logError = console.error } = {}) {
  const input = parseCleanupOptions(args);
  if (!input) {
    logError(`account_session_maintenance INVALID_OPTIONS. ${USAGE}`);
    return 1;
  }
  try {
    const report = await (await load())(input);
    log("account_session_maintenance", JSON.stringify(report));
    return cleanupExitCode(report);
  } catch (error) {
    const invalid = typeof error === "object" && error !== null && "code" in error && error.code === "VALIDATION";
    // The cause may hold connection details, so only the class of failure is printed.
    logError(invalid
      ? `account_session_maintenance INVALID_OPTIONS. ${USAGE}`
      : "account_session_maintenance FAILED before any record was changed. Check the environment file and the database connection, then run it again.");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCleanup(process.argv.slice(2));
}
