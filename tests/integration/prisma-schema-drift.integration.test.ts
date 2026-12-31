import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";

import { assertDisposableIntegrationEnvironment } from "../../scripts/integration-environment.mjs";

/**
 * The runner has applied every migration to this database. RELEASE_GATE T-08 needs the same comparison to be empty after
 * a restore, and `prisma migrate dev` would write a migration that removes whatever schema.prisma leaves out.
 * Prisma does not compare CHECK constraints, partial indexes, triggers, functions, RLS or grants.
 */
describe("schema.prisma and the migrations", () => {
  afterAll(async () => {
    await getPrisma().$disconnect();
  });

  it("describe the same database", () => {
    const url = assertDisposableIntegrationEnvironment(process.env);
    const result = spawnSync(process.execPath, [
      resolve("node_modules/prisma/build/index.js"), "migrate", "diff",
      "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code",
    ], { encoding: "utf8", windowsHide: true });
    // A name over 63 bytes is cut by PostgreSQL: declare the name that the database has with `map:`.
    expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
  }, 60_000);

  // CHECK constraints, triggers and function bodies are outside the comparison above.
  it("keep no database object with the retired name of the round tools", async () => {
    const leftovers = await getPrisma().$queryRaw`
      SELECT 'relation' AS kind, relname::text AS name FROM pg_class WHERE relname ~* 'service_?one'
      UNION ALL SELECT 'constraint', conname::text FROM pg_constraint WHERE conname ~* 'service_?one'
      UNION ALL SELECT 'trigger', tgname::text FROM pg_trigger WHERE tgname ~* 'service_?one'
      UNION ALL SELECT 'enum', enumlabel::text FROM pg_enum WHERE enumlabel ~* 'service_?one'
      UNION ALL SELECT 'function', proname::text FROM pg_proc WHERE prosrc ~* 'service_?one'
    `;

    expect(leftovers).toEqual([]);
  });
});
