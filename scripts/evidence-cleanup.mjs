// Independent cleanup for local evidence scripts: every step is attempted even when an earlier one throws, and the
// run's original failure is never replaced by a cleanup failure.

/**
 * Runs each named step in order, awaiting it, and isolates its failure.
 * @param {ReadonlyArray<readonly [string, () => unknown]>} steps
 * @returns {Promise<Array<{ name: string, error: unknown }>>} failed steps, in order
 */
export async function runCleanupSteps(steps) {
  const failures = [];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      failures.push({ name, error });
    }
  }
  return failures;
}

const describe = (error) => (error instanceof Error ? error.message : String(error));

/**
 * Reports cleanup failures, then rethrows the original run failure if there was one. Otherwise it throws an
 * AggregateError naming every failed cleanup step. Returns normally only when the run and all cleanup succeeded.
 * @param {{ failed: boolean, error?: unknown }} run
 * @param {Array<{ name: string, error: unknown }>} failures
 */
export function settleRun(run, failures, report = (line) => console.error(line)) {
  for (const { name, error } of failures) report(`Cleanup step "${name}" failed: ${describe(error)}`);
  if (run.failed) throw run.error;
  if (failures.length > 0) {
    throw new AggregateError(failures.map(({ error }) => error), `Cleanup failed: ${failures.map(({ name }) => name).join(", ")}`);
  }
}
