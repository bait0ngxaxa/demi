import { runOpsAlert } from "./ops-alert-command.mjs";

// Executable only, and always runs, for the reason given in scheduler-tick.mjs. Import the functions from
// ops-alert-command.mjs.
process.exitCode = await runOpsAlert({ args: process.argv.slice(2) });
