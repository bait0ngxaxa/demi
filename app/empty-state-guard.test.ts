import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource, REPO_SCAN_TEST_TIMEOUT_MS } from "../tests/support/repo-source-index";

// DESIGN.md EMPTY-STATE (2026-12-19): an empty section, list or search uses `EmptyState`. A dashed border written in a
// page is how the hand-made copies looked, so each other use of it needs a reason here.
const ALLOWED: readonly { file: string; reason: string }[] = [
  { file: "src/components/ui/empty-state.tsx", reason: "the shared component" },
  { file: "src/modules/patient-program-rounds/presentation/round-strip.tsx", reason: "marks the round in progress" },
];

const DASHED_BORDER = /(?<![\w-])border(?:-[xytrblse])?-dashed(?![\w-])/u;

function dashedFiles(directory: string): string[] {
  return listRepoSourceFiles(directory)
    .filter(({ name }) => !/\.(?:test|spec)\./u.test(name))
    .map((entry) => relative(process.cwd(), join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
    .filter((file) => DASHED_BORDER.test(readRepoSource(file)));
}

describe("DESIGN.md EMPTY-STATE — no hand-written empty boxes", () => {
  it("has dashed borders only in the allowed files, and no allowance that is no longer used", () => {
    expect(["app", "src"].flatMap(dashedFiles).sort()).toEqual(ALLOWED.map(({ file }) => file).sort());
  }, REPO_SCAN_TEST_TIMEOUT_MS);
});
