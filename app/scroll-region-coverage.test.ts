import { join, relative } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource, REPO_SCAN_TEST_TIMEOUT_MS } from "../tests/support/repo-source-index";

const EXEMPT: Readonly<Record<string, string>> = {
  "app/app/appointments/work-appointment-view.tsx": "The tabs are links in HorizontalTabNav.",
  "app/app/hospitals/reporting/hospital-report-workspace.tsx": "LocalNavigation items are buttons.",
  "app/app/patients/[relationshipId]/page.tsx": "The patient detail tabs are links in HorizontalTabNav.",
  "app/app/personal/appointments/personal-appointment-hub.tsx": "The scrollable tab and filter rows contain links.",
  "app/app/services/care-tracking-workspace-view.tsx": "The two filter rows contain submit buttons. RoundStrip uses ScrollRegion.",
  "src/components/hospital-content/hospital-content-image-carousel.tsx": "The carousel scroller already has a tab stop and handles arrow keys.",
  "src/modules/patient-self/presentation/service-progress-card.tsx": "The patient-facing round strip is excluded from M6-4 by scope. Open rounds are links; locked rounds are text.",
};

const OVERFLOW_UTILITY = /(?:^|[\s:])!?overflow-x-(?:auto|scroll)!?(?=\s|$)/u;

function scrollerCoverage(path: string, source: string): { scroller: boolean; covered: boolean } {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  let scroller = false;
  let covered = false;

  function visit(node: ts.Node): void {
    if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && OVERFLOW_UTILITY.test(node.text)) scroller = true;
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
      && ts.isIdentifier(node.tagName) && node.tagName.text === "ScrollRegion") covered = true;
    ts.forEachChild(node, visit);
  }

  visit(tree);
  return { scroller, covered };
}

it("covers horizontal scrollers with ScrollRegion or a documented exemption", () => {
  const stale = new Set(Object.keys(EXEMPT));
  const missing: string[] = [];
  for (const directory of ["app", "src"]) {
    for (const entry of listRepoSourceFiles(directory)) {
      if (!entry.name.endsWith(".tsx") || /\.(?:test|spec)\.tsx$/u.test(entry.name)) continue;
      const absolutePath = join(entry.parentPath, entry.name);
      const source = readRepoSource(absolutePath);
      if (!/overflow-x-(?:auto|scroll)/u.test(source)) continue;
      const path = relative(process.cwd(), absolutePath).replaceAll("\\", "/");
      const { scroller, covered } = scrollerCoverage(path, source);
      if (!scroller) continue;
      if (!stale.delete(path) && !covered) missing.push(path);
    }
  }
  expect({ missing, stale: [...stale] }).toEqual({ missing: [], stale: [] });
}, REPO_SCAN_TEST_TIMEOUT_MS);
