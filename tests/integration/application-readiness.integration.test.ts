import { readdirSync } from "node:fs";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { GET } from "../../app/api/health/route";
import { getPrisma } from "@/lib/db/prisma";
import { getApplicationReadiness } from "@/lib/health/application-readiness";

const database = getPrisma();

describe("application readiness on PostgreSQL", () => {
  beforeAll(async () => {
    const url = process.env.DEMI_TEST_DATABASE_URL;
    if (!url || process.env.DATABASE_URL !== url || process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) throw new Error("Verified local disposable PostgreSQL required");
    await database.$connect();
  });
  afterAll(async () => { await database.$disconnect(); });

  it("requires RLS for every public table including future migrations and preserves owner readiness", async () => {
    const rows = await database.$queryRaw<Array<{ disabled: bigint; foreign_owner: bigint; username: string }>>`
      SELECT count(*) FILTER (WHERE NOT c.relrowsecurity) AS disabled,
             count(*) FILTER (WHERE pg_get_userbyid(c.relowner) <> current_user) AS foreign_owner,
             current_user::text AS username
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'`;
    expect(rows).toEqual([{ disabled: BigInt(0), foreign_owner: BigInt(0), username: "demi_test" }]);

    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role");
    vi.stubEnv("SUPABASE_PATIENT_EVIDENCE_BUCKET", "test-evidence");
    vi.stubEnv("DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "r".repeat(32));
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    try {
      const response = await GET();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: "ok", checks: { database: true, migrations: true, configuration: true, identityHashKeys: true } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("reports the migrated test database as ready against the repository's migration directories", async () => {
    expect(readdirSync("prisma/migrations").length).toBeGreaterThan(0);
    await expect(getApplicationReadiness({ database: () => database, configurationValid: () => true }))
      .resolves.toEqual({ ready: true, checks: { database: true, migrations: true, configuration: true, identityHashKeys: true, jitOff: true } });
  });

  it("is not ready when the build ships a migration the database has not applied", async () => {
    const shipped = readdirSync("prisma/migrations", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    await expect(getApplicationReadiness({ database: () => database, configurationValid: () => true, listMigrations: async () => [...shipped, "99991231000000_not_applied"] }))
      .resolves.toEqual({ ready: false, checks: { database: true, migrations: false, configuration: true, identityHashKeys: true, jitOff: true } });
  });
});
