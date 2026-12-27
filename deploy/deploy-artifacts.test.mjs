import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { APP_ERROR_LOG, APP_HEALTH_URL, CHECK_TIMEOUT_MS, CURL_ARGUMENTS, MAIL_TIMEOUT_MS, MAX_MAILS_PER_RUN, RETRY_DELAY_MS, SCHEDULER_READINESS_URL } from "../scripts/ops-alert-command.mjs";
import { SCHEDULER_TICK_TIMEOUT_MS, SCHEDULER_TICK_URL } from "../scripts/scheduler-tick-command.mjs";
import { createReleaseLayout, inLayout, runNode } from "../tests/support/release-layout.mjs";

const deployDirectory = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = resolve(deployDirectory, "..");
const read = (path) => readFileSync(join(deployDirectory, path), "utf8");
const { apps } = createRequire(import.meta.url)("./pm2/ecosystem.config.cjs");

describe("Node.js version", () => {
  const major = read("../.node-version").match(/^(\d+)\.\d+\.\d+\s*$/u)?.[1];

  it("is one major in .node-version, package.json and the VPS runbook", () => {
    expect(major).toBeDefined();
    expect(JSON.parse(read("../package.json")).engines).toEqual({ node: `${major}.x` });
    const runbook = read("../docs/operations/DEPLOY_VPS.md");
    const documented = [
      ...runbook.matchAll(/^### 1\.1 .*Node\.js (\d+) LTS/gmu),
      ...runbook.matchAll(/deb\.nodesource\.com\/setup_(\d+)\.x/gu),
      ...runbook.matchAll(/`node --version` ต้องเป็น v(\d+)\.x/gu),
    ].map(([, value]) => value);
    expect(documented).toEqual([major, major, major]);
  });

  it("reaches every workflow through node-version-file only", () => {
    const directory = join(repositoryRoot, ".github/workflows");
    const workflows = readdirSync(directory).filter((name) => /\.ya?ml$/u.test(name)).map((name) => ({ name, text: readFileSync(join(directory, name), "utf8") }));
    expect(workflows.some(({ text }) => text.includes("actions/setup-node@"))).toBe(true);
    for (const { name, text } of workflows) {
      expect(text, name).not.toMatch(/\bnode-version\s*:/u);
      expect(text.match(/node-version-file: \.node-version\s*$/gmu)?.length ?? 0, name).toBe(text.match(/actions\/setup-node@/gu)?.length ?? 0);
    }
  });
});

describe("PM2 ecosystem", () => {
  const [app] = apps;

  it("defines exactly one fork-mode instance", () => {
    expect(apps).toHaveLength(1);
    expect(app.exec_mode).toBe("fork");
    expect(app.instances).toBe(1);
  });

  it("lets Next.js drain after() callbacks for at least 30 seconds before SIGKILL", () => {
    expect(app.kill_timeout).toBeGreaterThanOrEqual(30_000);
    expect(app.listen_timeout).toBeGreaterThan(0);
    expect(app.max_memory_restart).toMatch(/^\d+[MG]$/u);
  });

  it("binds next start to loopback on the port the scheduler tick calls", () => {
    expect(app.script).toBe(`${app.cwd}/node_modules/next/dist/bin/next`);
    expect(app.args).toBe(`start --hostname 127.0.0.1 --port ${new URL(SCHEDULER_TICK_URL).port}`);
    expect(new URL(SCHEDULER_TICK_URL).hostname).toBe("127.0.0.1");
  });

  it("loads secrets with --env-file and passes none through PM2's env", () => {
    expect(app.node_args).toBe("--env-file=/etc/demi/demi.env");
    expect(app.env).toEqual({ NODE_ENV: "production" });
    expect(app.out_file).toMatch(/^\/var\/log\/demi\//u);
    expect(app.error_file).toMatch(/^\/var\/log\/demi\//u);
  });
});

describe("systemd scheduler units", () => {
  const service = read("systemd/demi-scheduler.service");
  const timer = read("systemd/demi-scheduler.timer");

  it("runs the tick script once per activation with the env file and a bounded timeout", () => {
    expect(service).toMatch(/^Type=oneshot$/mu);
    expect(service).toMatch(/^ExecStart=\/usr\/bin\/node --env-file=\/etc\/demi\/demi\.env \/srv\/demi\/current\/scripts\/scheduler-tick\.mjs$/mu);
    const timeout = Number(service.match(/^TimeoutStartSec=(\d+)$/mu)?.[1]);
    expect(timeout * 1000).toBeGreaterThan(SCHEDULER_TICK_TIMEOUT_MS);
  });

  it("fires every minute and catches up after downtime", () => {
    expect(timer).toContain("OnCalendar=*-*-* *:*:00");
    expect(timer).toMatch(/^AccuracySec=1s$/mu);
    expect(timer).toMatch(/^Persistent=true$/mu);
    expect(timer).toMatch(/^Unit=demi-scheduler\.service$/mu);
  });
});

describe("systemd operations alert units", () => {
  const service = read("systemd/demi-ops-alert.service");
  const timer = read("systemd/demi-ops-alert.timer");

  it("runs the alert script as demi, with one writable directory and the hardening of the scheduler unit", () => {
    expect(service).toMatch(/^Type=oneshot$/mu);
    expect(service).toMatch(/^ExecStart=\/usr\/bin\/node --env-file=\/etc\/demi\/demi\.env --env-file=\/etc\/demi\/ops-alert\.env \/srv\/demi\/current\/scripts\/ops-alert\.mjs$/mu);
    expect(service).toMatch(/^StateDirectory=demi-ops-alert$/mu);
    const hardening = (unit) => unit.match(/^(?:User|Group|NoNewPrivileges|PrivateTmp|ProtectSystem|ProtectHome)=.+$/gmu);
    expect(hardening(service)).toEqual(hardening(read("systemd/demi-scheduler.service")));
    expect(service).not.toMatch(/^(?:InaccessiblePaths|TemporaryFileSystem|OnFailure)=/mu);
  });

  it("allows both checks with their retry and every email before the timeout", () => {
    const timeout = Number(service.match(/^TimeoutStartSec=(\d+)$/mu)?.[1]);
    expect(MAIL_TIMEOUT_MS).toBe(Number(CURL_ARGUMENTS[CURL_ARGUMENTS.indexOf("--max-time") + 1]) * 1000);
    expect(timeout * 1000).toBeGreaterThan(2 * (2 * CHECK_TIMEOUT_MS + RETRY_DELAY_MS) + MAX_MAILS_PER_RUN * MAIL_TIMEOUT_MS);
  });

  it("checks the port and the log file that PM2 uses", () => {
    expect(new URL(APP_HEALTH_URL).host).toBe(new URL(SCHEDULER_TICK_URL).host);
    expect(new URL(SCHEDULER_READINESS_URL).host).toBe(new URL(SCHEDULER_TICK_URL).host);
    expect(APP_ERROR_LOG).toBe(apps[0].error_file);
  });

  it("fires every 5 minutes away from the tick and does not catch up", () => {
    expect(timer).toMatch(/^OnCalendar=\*-\*-\* \*:0\/5:30$/mu);
    expect(timer).toMatch(/^Persistent=false$/mu);
    expect(timer).toMatch(/^Unit=demi-ops-alert\.service$/mu);
  });

  it("is the only alert setup, and is documented", () => {
    expect(readdirSync(join(deployDirectory, "systemd")).filter((name) => name.includes("readiness"))).toEqual([]);
    const runbook = read("../docs/operations/DEPLOY_VPS.md");
    for (const text of ["demi-ops-alert.service", "demi-ops-alert.timer", "/etc/demi/ops-alert.curlrc", "/etc/demi/ops-alert.env", "ops-alert.mjs --test"]) expect(runbook).toContain(text);
    expect(runbook).not.toContain("--insecure");
  });
});

describe("account session cleanup example units", () => {
  const service = read("systemd/demi-account-session-cleanup.service.example");
  const timer = read("systemd/demi-account-session-cleanup.timer.example");

  it("runs the bounded command once a day outside the application and accepts unfinished work", () => {
    expect(service).toMatch(/^Type=oneshot$/mu);
    expect(service).toMatch(/^ExecStart=\/usr\/bin\/node --env-file=\/etc\/demi\/demi\.env \/srv\/demi\/current\/scripts\/account-session-cleanup\.mjs --apply$/mu);
    expect(service).toMatch(/^SuccessExitStatus=2$/mu);
    expect(timer).toMatch(/^OnCalendar=\*-\*-\* 03:15:00 Asia\/Bangkok$/mu);
    expect(timer).toMatch(/^Unit=demi-account-session-cleanup\.service$/mu);
  });
});

describe("operator commands in the runbooks", () => {
  const layout = createReleaseLayout();
  const runbook = read("../docs/operations/ACCOUNT_SESSION_MAINTENANCE.md");
  /** Working directory and node arguments of every documented `sudo … sh -c 'cd … && /usr/bin/node …'` command. */
  const commands = [...runbook.matchAll(/^sudo -u demi -H sh -c 'cd (\S+) && \/usr\/bin\/node ([^'\n]+)'$/gmu)]
    .map(([, directory, args]) => ({ directory, args: args.split(" ") }));
  beforeAll(() => {
    layout.switchTo(layout.addRelease("release-001"));
    layout.writeEnvironment({ DEMI_RUNBOOK_SECRET: "synthetic-secret-value" });
  });
  afterAll(() => layout.remove());

  it("starts the documented dry run and apply through the release symlink", async () => {
    expect(commands.map(({ args }) => args.at(-1))).toEqual(["--dry-run", "--apply"]);
    for (const { directory, args } of commands) {
      expect(directory).toBe("/srv/demi/current");
      // An unknown last option proves that the command itself ran, without reaching a database.
      const run = await runNode([...inLayout(args, layout), "--bogus"], { cwd: layout.current });
      expect(run).toEqual({ code: 1, stdout: "", stderr: expect.stringContaining("account_session_maintenance INVALID_OPTIONS") });
      expect(run.stderr).not.toContain("synthetic-secret-value");
    }
  });

  it("loads the environment file, and stops visibly without one", async () => {
    const [environmentOption] = inLayout(commands[0].args, layout);
    expect(await runNode([environmentOption, "-p", "process.env.DEMI_RUNBOOK_SECRET.length"])).toMatchObject({ code: 0, stdout: "22\n" });
    const missing = await runNode([`${environmentOption}.missing`, ...commands[0].args.slice(1)], { cwd: layout.current });
    expect(missing).toMatchObject({ code: 9, stdout: "" });
    expect(missing.stderr).toContain("not found");
  });

  it("documents no --env-file in NODE_OPTIONS, which Node.js refuses", async () => {
    const [environmentOption] = inLayout(commands[0].args, layout);
    const refused = await runNode(["-e", "0"], { env: { NODE_OPTIONS: environmentOption } });
    expect(refused.code).toBe(9);
    expect(refused.stderr).toContain("not allowed in NODE_OPTIONS");
    const runbooks = readdirSync(join(repositoryRoot, "docs/operations")).filter((name) => name.endsWith(".md"));
    for (const name of runbooks) expect(read(`../docs/operations/${name}`), name).not.toMatch(/NODE_OPTIONS=\S*--env-file/u);
  });
});

describe("scheduler and restore release gates", () => {
  const scheduler = read("../src/modules/notification-scheduler/services/notification-scheduler-tick-service.ts");
  const readiness = read("../src/modules/notification-scheduler/services/notification-scheduler-readiness-service.ts");
  const releaseGate = read("../docs/operations/RELEASE_GATE.md");
  const restoreRunbook = read("../docs/operations/SUPABASE_PRODUCTION.md");
  const schedulerStatusMigration = read("../prisma/migrations/20261029120000_notification_scheduler_tick_status/migration.sql");

  it("defines bounded per-queue scheduler work and a successful-tick readiness signal", () => {
    expect(scheduler).toContain("NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE");
    expect(scheduler).toContain('"DEFERRED"');
    expect(readiness).toContain("NOTIFICATION_SCHEDULER_HEALTHY_MAX_AGE_MS");
    expect(readiness).toContain("healthy:");
    expect(readiness).toContain("lastTickStatus");
    expect(schedulerStatusMigration).toContain('ADD COLUMN "lastTickStatus"');
    expect(schedulerStatusMigration).toContain('"lastTickCompletedAt" IS NOT NULL THEN \'COMPLETED\'::"NotificationSchedulerTickStatus"');
    expect(releaseGate).toContain("DEFERRED");
    expect(releaseGate).toContain("NOT_STARTED");
    expect(releaseGate).toContain("lastTickStatus=COMPLETED");
  });

  it("requires format-specific fail-fast restore and validation evidence", () => {
    expect(restoreRunbook).toContain("ON_ERROR_STOP=1");
    expect(restoreRunbook).not.toContain("ON_ERROR_STOP=0");
    expect(restoreRunbook).toContain("pg_restore");
    expect(restoreRunbook).toContain("migrate diff");
    expect(restoreRunbook).toContain("backup-time reference");
    expect(releaseGate).toContain("backup-time reference");
  });

  it("keeps code, operational, and business acceptance as separate states", () => {
    expect(releaseGate).toContain("CODE VERIFIED");
    expect(releaseGate).toContain("OPERATIONALLY VERIFIED");
    expect(releaseGate).toContain("BUSINESS APPROVED");
  });
});

describe("nginx example", () => {
  const nginx = read("nginx/demi.conf.example");
  const limits = [...nginx.matchAll(/location ([^{]+)\{[^}]*?client_max_body_size (\d+)k;/gu)]
    .map(([, location, kib]) => ({ location: location.trim(), bytes: Number(kib) * 1024 }));

  it("keeps the global body limit at 1m and blocks /api/internal/", () => {
    expect(nginx).toMatch(/^\s*client_max_body_size 1m;/mu);
    expect(nginx).toMatch(/location \^~ \/api\/internal\/ \{\s*return 404;/u);
  });

  it("raises the body limit only for upload routes, to exactly what the validators accept", async () => {
    const jiti = (await import("jiti")).createJiti(import.meta.url, {
      alias: { "server-only": join(repositoryRoot, "node_modules", "server-only", "empty.js"), "@": join(repositoryRoot, "src") },
    });
    const { PATIENT_EVIDENCE_MAX_MULTIPART_BYTES } = await jiti.import(join(repositoryRoot, "src/modules/patient-evidence/transport/patient-evidence-upload-parser.ts"));
    const { MAX_PATIENT_IMPORT_BYTES } = await jiti.import(join(repositoryRoot, "src/modules/patient-provisioning/adapters/excel-patient-import-adapter.ts"));
    const nextConfig = (await jiti.import(join(repositoryRoot, "next.config.ts"))).default;
    // next.config.ts serverActions.bodySizeLimit ("6mb", binary megabytes) bounds the import Server Action.
    const serverActionBytes = Number.parseInt(nextConfig.experimental.serverActions.bodySizeLimit, 10) * 1024 * 1024;
    expect(limits).toEqual([
      { location: "= /app/patients/provision", bytes: serverActionBytes },
      // app/api/v1/hospital/patient-import/failed-rows/route.ts: MAX_REQUEST_BYTES = MAX_PATIENT_IMPORT_BYTES + 256 KiB.
      { location: "= /api/v1/hospital/patient-import/failed-rows", bytes: MAX_PATIENT_IMPORT_BYTES + 256 * 1024 },
      { location: "~ ^/app/patients/[^/]+/evidence/upload$", bytes: PATIENT_EVIDENCE_MAX_MULTIPART_BYTES },
      { location: "~ ^/api/hospital-content/[^/]+/images$", bytes: PATIENT_EVIDENCE_MAX_MULTIPART_BYTES },
    ]);
  });

  it("accepts only Cloudflare-originated TLS and restores the client address from Cloudflare ranges", () => {
    expect(nginx).toContain("ssl_certificate /etc/ssl/cloudflare/<PROD_HOST>.origin.pem;");
    expect(nginx).toContain("ssl_client_certificate /etc/ssl/cloudflare/origin-pull-ca.pem;");
    expect(nginx).toMatch(/^\s*ssl_verify_client on;/mu);
    expect(nginx).toContain("include /etc/nginx/snippets/cloudflare-real-ip.conf;");
    expect(nginx).not.toMatch(/letsencrypt|certbot/u);
  });

  it("keeps every proxy read timeout below Cloudflare's 100 s limit", () => {
    const timeouts = [...nginx.matchAll(/proxy_read_timeout (\d+)s;/gu)].map(([, seconds]) => Number(seconds));
    expect(timeouts.length).toBeGreaterThan(0);
    expect(Math.max(...timeouts)).toBeLessThan(100);
  });

  it("forwards the original host and scheme, overwrites X-Forwarded-For and disables buffering for streamed pages", () => {
    expect(nginx).toContain("proxy_set_header Host $host;");
    expect(nginx).toContain("proxy_set_header X-Forwarded-Proto $scheme;");
    expect(nginx).toContain("proxy_set_header X-Forwarded-For $remote_addr;");
    expect(nginx).toContain("proxy_buffering off;");
    expect(nginx).toMatch(/Strict-Transport-Security/u);
    expect(nginx).not.toMatch(/demi\.example|\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b(?<!127\.0\.0\.1)/u);
  });
});

describe("canonical origin and public client-IP trust boundary", () => {
  const runbook = read("../docs/operations/DEPLOY_VPS.md");
  const environmentExample = read("../.env.example");

  it("requires an exact public origin without a trailing slash that matches LINE endpoints", () => {
    expect(environmentExample).toMatch(/#.*canonical public origin.*no trailing slash.*LINE.*endpoint/iu);
    expect(runbook).toContain("DEMI_LINE_PUBLIC_ORIGIN");
    expect(runbook).toContain("ไม่มี `/` ปิดท้าย");
    expect(runbook).toMatch(/LINE.*endpoint/iu);
    expect(runbook).toContain("/api/health");
    expect(runbook).toContain("/api/internal/scheduler/tick");
    expect(runbook).toContain("/api/internal/scheduler/readiness");
  });

  it("keeps Next.js loopback-only because public rate limits trust nginx client-IP headers", () => {
    expect(runbook).toContain("127.0.0.1");
    expect(runbook).toMatch(/rate limit/iu);
    expect(runbook).toMatch(/X-Real-IP/iu);
    expect(runbook).toMatch(/X-Forwarded-For/iu);
  });
});
