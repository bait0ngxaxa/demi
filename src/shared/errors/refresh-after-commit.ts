import "server-only";

import { reportUnexpectedError } from "./unexpected-error-report";

/**
 * Runs the cache invalidation of a write that is already committed. A failure here cannot undo the write, so it is
 * reported and never turned into a failed save. Returns false when the page may still show the old data.
 */
export function refreshAfterCommit(scope: string, refresh: () => void): boolean {
  try {
    refresh();
    return true;
  } catch (error: unknown) {
    reportUnexpectedError(`${scope}.refresh`, error);
    return false;
  }
}
