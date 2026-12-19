import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource, REPO_SCAN_TEST_TIMEOUT_MS } from "../tests/support/repo-source-index";

// DESIGN.md Typography (UI-POLISH, 2026-12-19): patients, caregivers and อสม. read these screens on phones, so body,
// helper and label text is at least 14px (`text-sm`).
const GUARDED_DIRECTORIES = [
  "app/app/personal",
  "app/app/family",
  "app/line",
  "app/app/patients/assigned",
  "src/modules/patient-self/presentation",
] as const;

/** Shared components those screens also use (UI-FINISH, 2026-12-19). */
const GUARDED_FILES = [
  "src/components/ui/status-badge.tsx",
  "src/modules/patient-program-rounds/presentation/round-step-timeline.tsx",
] as const;

/** Decorative labels inside a graphic only, each with its reason. */
const ALLOWED: readonly { file: string; reason: string }[] = [];

const SMALL_TEXT = /(?<![\w-])text-(?:xs|\[(?:\d|1[0-3])(?:\.\d+)?px\]|\[0?\.(?:[0-7]\d*|8(?:[0-6]\d*)?)rem\])(?![\w-])/u;

function smallTextLines(source: string, file: string): string[] {
  return source.split(/\r?\n/u).flatMap((line, index) => {
    const match = SMALL_TEXT.exec(line);
    return match ? [`${file}:${index + 1} ${match[0]}`] : [];
  });
}

describe("DESIGN.md Typography — at least 14px on patient, caregiver and อสม. screens", () => {
  it.each(GUARDED_DIRECTORIES)("%s has no smaller text", (directory) => {
    const files = listRepoSourceFiles(directory)
      .filter(({ name }) => !/\.(?:test|spec)\./u.test(name))
      .map((entry) => relative(process.cwd(), join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
    expect(files.length).toBeGreaterThan(0);
    expect(files
      .filter((file) => !ALLOWED.some((entry) => entry.file === file))
      .flatMap((file) => smallTextLines(readRepoSource(file), file))).toEqual([]);
  }, REPO_SCAN_TEST_TIMEOUT_MS);

  it.each(GUARDED_FILES)("%s has no smaller text", (file) => {
    expect(smallTextLines(readRepoSource(file), file)).toEqual([]);
  });

  it("recognises small sizes at any breakpoint and leaves 14px and up alone", () => {
    for (const name of ["text-xs", "max-lg:text-xs", "text-xs/5", "text-[12px]", "lg:text-[13.5px]", "text-[0.75rem]"]) {
      expect(smallTextLines(`<p className="mt-1 ${name} leading-5">`, "example.tsx"), name).toHaveLength(1);
    }
    for (const name of ["text-sm", "text-[14px]", "text-[15px]", "text-[0.875rem]", "text-base"]) {
      expect(smallTextLines(`<p className="mt-1 ${name} leading-5">`, "example.tsx"), name).toEqual([]);
    }
  });
});
