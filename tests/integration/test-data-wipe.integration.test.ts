import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getApplicationReadiness } from "@/lib/health/application-readiness";
import { getNotificationSchedulerReadiness } from "@/modules/notification-scheduler/services/notification-scheduler-readiness-service";

import { assertDisposableIntegrationDatabase, assertDisposableIntegrationEnvironment } from "../../scripts/integration-environment.mjs";

/**
 * Rehearses "Rebuild the schema" of docs/operations/SUPABASE_PRODUCTION.md §8 with the SQL that is written there, in a
 * second database of the disposable cluster: the shared one has fixtures in `public` that the rebuild would remove.
 * Plain PostgreSQL with Supabase's default grants to its Data API roles; Supabase itself is not tested here.
 */
const DATABASE = "demi_wipe_rehearsal";
const DATA_API_ROLES = ["anon", "authenticated"];
const TIMEOUT_MS = 180_000;

const cluster = new PrismaClient();
let url = "";
let database: PrismaClient;

function documentedRebuildSql(): string {
  const runbook = readFileSync("docs/operations/SUPABASE_PRODUCTION.md", "utf8").replaceAll("\r\n", "\n");
  const blocks = [...runbook.matchAll(/^ *```sql\n([\s\S]*?)^ *```$/gmu)].map(([, sql]) => sql ?? "").filter((sql) => /drop schema/iu.test(sql));
  expect(blocks).toHaveLength(1);
  return blocks[0] ?? "";
}

function prisma(args: string[], input = ""): Promise<{ code: number | null; output: string }> {
  return new Promise((settle, reject) => {
    const child = spawn(process.execPath, [resolve("node_modules/prisma/build/index.js"), ...args], {
      env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += String(chunk); });
    child.stderr.on("data", (chunk) => { output += String(chunk); });
    child.once("error", reject);
    child.once("close", (code) => settle({ code, output }));
    child.stdin.end(input);
  });
}

async function migrate(): Promise<void> {
  const result = await prisma(["migrate", "deploy"]);
  expect(result.code, result.output).toBe(0);
}

/** Differences from schema.prisma. The migrations themselves leave some, mostly names, so only a new one is a problem. */
async function drift(): Promise<{ code: number | null; output: string }> {
  const result = await prisma(["migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"]);
  expect([0, 2], result.output).toContain(result.code);
  return result;
}

/** Everything in `public` that the migrations own, with the privileges that the Data API roles and PUBLIC really have. */
async function schemaSnapshot(): Promise<string[]> {
  const rows = await database.$queryRaw<Array<{ line: string }>>`
    WITH roles AS (SELECT rolname FROM pg_roles WHERE rolname = ANY(${DATA_API_ROLES}))
    SELECT 'relation ' || c.relkind::text || ' ' || c.relname || ' rls=' || c.relrowsecurity || ' owner=' || pg_get_userbyid(c.relowner) AS line
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S', 'v', 'm')
    UNION ALL
    SELECT 'column ' || c.relname || '.' || a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' notnull=' || a.attnotnull || ' default=' || coalesce(pg_get_expr(d.adbin, d.adrelid), '')
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL
    SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL
    SELECT 'trigger ' || pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
    UNION ALL
    SELECT 'function ' || pg_get_functiondef(oid) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'enum ' || t.typname || ' ' || string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typnamespace = 'public'::regnamespace GROUP BY t.typname
    UNION ALL
    SELECT 'table grant ' || c.relname || ' ' || r.rolname FROM pg_class c CROSS JOIN roles r
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND has_table_privilege(r.rolname, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
    UNION ALL
    SELECT 'function grant ' || p.proname || ' ' || r.rolname FROM pg_proc p CROSS JOIN roles r
      WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')
  `;
  return rows.map(({ line }) => line).sort();
}

/** What a table and a function that a future migration creates would give away. */
async function futureGrants(): Promise<{ table: boolean; execute: boolean }> {
  await database.$executeRaw`CREATE TABLE public.wipe_probe (id integer)`;
  await database.$executeRaw`CREATE FUNCTION public.wipe_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'`;
  const [row] = await database.$queryRaw<Array<{ table: boolean; execute: boolean }>>`
    SELECT bool_or(has_table_privilege(rolname, 'public.wipe_probe', 'SELECT, INSERT, UPDATE, DELETE')) AS "table",
           bool_or(has_function_privilege(rolname, 'public.wipe_probe()', 'EXECUTE')) AS "execute"
    FROM pg_roles WHERE rolname = ANY(${DATA_API_ROLES})`;
  await database.$executeRaw`DROP FUNCTION public.wipe_probe()`;
  await database.$executeRaw`DROP TABLE public.wipe_probe`;
  if (!row) throw new Error("The Data API roles are missing");
  return row;
}

async function connect(): Promise<void> {
  database = new PrismaClient({ datasources: { db: { url } } });
  await database.$connect();
}

describe("wipe of the test data before the first real Hospital", () => {
  beforeAll(async () => {
    const target = new URL(assertDisposableIntegrationEnvironment(process.env));
    await assertDisposableIntegrationDatabase(cluster);
    await cluster.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await cluster.$executeRawUnsafe(`CREATE DATABASE ${DATABASE}`);
    target.pathname = `/${DATABASE}`;
    url = target.toString();
    await connect();
    // Supabase grants these to its Data API roles before the first migration.
    for (const kind of ["TABLES", "SEQUENCES", "FUNCTIONS"]) {
      await database.$executeRawUnsafe(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON ${kind} TO ${DATA_API_ROLES.join(", ")}`);
    }
    await migrate();
  }, TIMEOUT_MS);

  afterAll(async () => {
    await database?.$disconnect();
    await cluster.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${DATABASE} WITH (FORCE)`);
    await cluster.$disconnect();
  });

  it("gives back the migrated schema, its seeded rows and its privileges, without any test data", async () => {
    const before = await schemaSnapshot();
    expect(before.length).toBeGreaterThan(1_000);
    expect(before.filter((line) => /^(?:table|function) grant /u.test(line))).toEqual([]);
    const driftBefore = await drift();
    const legalBefore = await database.legalDocumentVersion.findMany({ orderBy: { kind: "asc" }, select: { kind: true, versionLabel: true, status: true, isPlaceholder: true } });

    const person = await database.person.create({ data: { identityKeyHash: "wipe-rehearsal" }, select: { id: true } });
    await database.user.create({ data: { personId: person.id } });
    await database.hospital.create({ data: { hospitalCode: "WIPE", name: "โรงพยาบาลทดสอบ" } });
    await database.notificationSchedulerState.update({ where: { id: 1 }, data: { lastTickCompletedAt: new Date(), lastTickStatus: "COMPLETED" } });
    await database.$disconnect();

    const rebuild = await prisma(["db", "execute", "--stdin", "--url", url], documentedRebuildSql());
    expect(rebuild.code, rebuild.output).toBe(0);
    await connect();
    expect(await database.$queryRaw`SELECT relname::text FROM pg_class WHERE relnamespace = 'public'::regnamespace`).toEqual([]);
    await migrate();

    expect(await schemaSnapshot()).toEqual(before);
    expect(await futureGrants()).toEqual({ table: false, execute: false });
    const [rls] = await database.$queryRaw<Array<{ disabled: number }>>`
      SELECT count(*)::int AS disabled FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`;
    expect(rls).toEqual({ disabled: 0 });

    expect(await Promise.all([database.hospital.count(), database.user.count(), database.person.count(), database.identityHashKeyState.count()])).toEqual([0, 0, 0, 0]);
    expect(await Promise.all([
      database.notificationSchedulerState.count(), database.appointmentLineNotificationWorkerState.count(), database.medicationLineReminderWorkerState.count(),
    ])).toEqual([1, 1, 1]);
    expect(legalBefore.length).toBeGreaterThan(0);
    expect(await database.legalDocumentVersion.findMany({ orderBy: { kind: "asc" }, select: { kind: true, versionLabel: true, status: true, isPlaceholder: true } })).toEqual(legalBefore);

    await expect(getApplicationReadiness({ database: () => database, configurationValid: () => true })).resolves.toMatchObject({ ready: true });
    // Healthy only after the first tick, which needs the seeded state row.
    await expect(getNotificationSchedulerReadiness({ database })).resolves.toMatchObject({ healthy: false, lastTickStatus: null });

    const status = await prisma(["migrate", "status"]);
    expect(status.code, status.output).toBe(0);
    expect(await drift()).toEqual(driftBefore);
  }, TIMEOUT_MS);
});
