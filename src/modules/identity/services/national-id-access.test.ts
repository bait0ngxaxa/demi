import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * ADR-0037 NID-D1: the national ID plaintext reaches only the exported report workbook. Every source file that
 * can touch the table, the key or the decrypting functions is listed here, so a new reader (a screen, an API,
 * a read model, a search) fails this test and must be reviewed against ADR-0037 first.
 */
const VAULT = "src/modules/identity/services/national-id-vault.ts";
const REPORT_LOADER = "src/modules/reporting/services/report-national-id-service.ts";

const ALLOWED: ReadonlyArray<{ pattern: RegExp; files: readonly string[] }> = [
  {
    // The table, through the Prisma accessor, the relation field or raw SQL.
    pattern: /personNationalIdentity|PersonNationalIdentity|\bnationalIdentity\b/u,
    files: [
      VAULT,
      REPORT_LOADER,
      // NID-D8: deletes the row with the Person; never reads it.
      "src/modules/user-management/services/user-record-deletion-service.ts",
    ],
  },
  {
    pattern: /DEMI_NATIONAL_ID_KEY|getNationalIdKeyring|nationalIdKeyringEnvSchema/u,
    files: ["src/lib/env/server.ts", "src/lib/env/deployment-environment.ts", VAULT],
  },
  { pattern: /\b(?:revealNationalIdsForExport|openNationalId)\b/u, files: [VAULT, REPORT_LOADER] },
  {
    pattern: /\bloadReportNationalIds\b/u,
    files: [
      REPORT_LOADER,
      "src/modules/reporting/services/hospital-report-workbook-service.ts",
      "src/modules/reporting/services/network-report-export-service.ts",
    ],
  },
];

const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u;
const TEST_FILE = /\.test\.[a-z]+$/u;
const root = process.cwd();

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [path] : [];
  });
}

describe("national ID access (ADR-0037)", () => {
  const files = ["src", "app"]
    .flatMap((directory) => sourceFiles(join(root, directory)))
    .map((path) => ({ path: relative(root, path).split(sep).join("/"), text: readFileSync(path, "utf8") }));

  it.each(ALLOWED.map(({ pattern, files: allowed }) => [String(pattern), pattern, allowed] as const))(
    "only the reviewed files match %s",
    (_label, pattern, allowed) => {
      const readers = files.filter(({ text }) => pattern.test(text)).map(({ path }) => path);

      expect(readers.filter((path) => !allowed.includes(path))).toEqual([]);
    },
  );

  it("keeps the vault out of every client and UI module", () => {
    const importers = files
      .filter(({ text }) => /from "[^"]*\/(?:national-id-vault|report-national-id-service)"/u.test(text))
      .map(({ path }) => path);

    for (const path of importers) {
      expect(path, path).toMatch(/^src\/modules\/[a-z-]+\/services\//u);
    }
  });
});
