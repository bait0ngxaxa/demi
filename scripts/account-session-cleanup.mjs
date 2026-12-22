import { runCleanup } from "./account-session-cleanup-command.mjs";

// Executable only, and always runs: `/srv/demi/current` is a symlink, so a comparison of import.meta.url with
// process.argv[1] is false there and would end the command with exit code 0 and no work done. Import the functions from
// account-session-cleanup-command.mjs.
process.exitCode = await runCleanup(process.argv.slice(2));
