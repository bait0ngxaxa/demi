import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { assertDisposableIntegrationEnvironment } from "../../scripts/integration-environment.mjs";

/**
 * The runner has applied every migration to this database. RELEASE_GATE T-08 needs the same comparison to be empty after
 * a restore, and `prisma migrate dev` would write a migration that removes whatever schema.prisma leaves out.
 * Prisma does not compare CHECK constraints, partial indexes, triggers, functions, RLS or grants.
 */
describe("schema.prisma and the migrations", () => {
  it("describe the same database", () => {
    const url = assertDisposableIntegrationEnvironment(process.env);
    const result = spawnSync(process.execPath, [
      resolve("node_modules/prisma/build/index.js"), "migrate", "diff",
      "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code",
    ], { encoding: "utf8", windowsHide: true });
    // A name over 63 bytes is cut by PostgreSQL: declare the name that the database has with `map:`.
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  }, 60_000);
});
