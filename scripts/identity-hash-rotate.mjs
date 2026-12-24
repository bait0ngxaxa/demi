import { runRotation } from "./identity-hash-rotate-command.mjs";

// Executable only, and always runs, like account-session-cleanup.mjs: `/srv/demi/current` is a symlink, so a comparison
// of import.meta.url with process.argv[1] is false there. Import the functions from identity-hash-rotate-command.mjs.
process.exitCode = await runRotation(process.argv.slice(2));
