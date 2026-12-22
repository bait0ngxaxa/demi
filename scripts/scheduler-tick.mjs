import { runSchedulerTick } from "./scheduler-tick-command.mjs";

// Executable only, and always runs: `/srv/demi/current` is a symlink, so a comparison of import.meta.url with
// process.argv[1] is false there and would end the tick with exit code 0 and nothing sent. Import the functions from
// scheduler-tick-command.mjs.
process.exitCode = await runSchedulerTick({ log: (event, details) => console.log(event, JSON.stringify(details)) });
