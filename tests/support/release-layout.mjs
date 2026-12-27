import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The VPS layout of docs/operations/DEPLOY_VPS.md in a temporary directory: releases/<id> holds real copies, `current`
// is a real directory symlink to one of them. Commands run in a real child process of the current Node.js.

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPTS = ["account-session-cleanup.mjs", "account-session-cleanup-command.mjs", "identity-hash-rotate.mjs", "identity-hash-rotate-command.mjs", "ops-alert.mjs", "ops-alert-command.mjs", "scheduler-tick.mjs", "scheduler-tick-command.mjs"];
/** The layout has one environment file, which takes the place of each of these. */
const ENV_FILES = ["/etc/demi/demi.env", "/etc/demi/ops-alert.env"];

/** Environment that a process needs to start at all; everything else has to come from --env-file, as on the VPS. */
const BASE_ENVIRONMENT = Object.fromEntries(
  ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE"]
    .flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])),
);

/**
 * Prisma Client reads the repository's own .env for a variable that is missing, and a developer's .env can name a shared
 * database. So a child process always gets an explicit database: this one, where nothing listens, unless a test names
 * the disposable one.
 */
export const UNREACHABLE_DATABASE = {
  DATABASE_URL: "postgresql://demi:unreachable-password@127.0.0.1:1/demi_test",
  DIRECT_URL: "postgresql://demi:unreachable-password@127.0.0.1:1/demi_test",
};

export function createReleaseLayout() {
  const root = mkdtempSync(join(tmpdir(), "demi-release-layout-"));
  const current = join(root, "current");
  const links = new Set();
  // "junction" matters on Windows only, where it needs no privilege.
  const link = (target, path) => { symlinkSync(target, path, "junction"); links.add(path); };
  const unlink = (path) => { if (links.delete(path)) unlinkSync(path); };

  return {
    root,
    current,
    envFile: join(root, "demi.env"),
    /** `sources` also copies src/, which only a command that reaches the service needs. */
    addRelease(name, { sources = false } = {}) {
      const release = join(root, "releases", name);
      mkdirSync(join(release, "scripts"), { recursive: true });
      for (const script of SCRIPTS) {
        const source = join(repositoryRoot, "scripts", script);
        if (existsSync(source)) cpSync(source, join(release, "scripts", script));
      }
      for (const file of ["package.json", "tsconfig.json"]) cpSync(join(repositoryRoot, file), join(release, file));
      if (sources) cpSync(join(repositoryRoot, "src"), join(release, "src"), { recursive: true });
      link(join(repositoryRoot, "node_modules"), join(release, "node_modules"));
      return release;
    },
    switchTo(release) {
      unlink(current);
      link(release, current);
    },
    writeEnvironment(values) {
      writeFileSync(join(root, "demi.env"), Object.entries({ ...UNREACHABLE_DATABASE, ...values }).map(([name, value]) => `${name}=${JSON.stringify(value)}\n`).join(""), "utf8");
    },
    /** Links go first, by themselves, so that nothing behind them can be reached by the recursive removal. */
    remove() {
      for (const path of [...links]) unlink(path);
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Arguments of a deployed `node` command, with the VPS paths replaced by those of the layout. */
export function inLayout(args, layout) {
  return args.map((argument) => ENV_FILES.reduce((text, file) => text.replace(file, layout.envFile), argument).replace("/srv/demi/current", layout.current));
}

/** Arguments after /usr/bin/node in the ExecStart line of a unit in deploy/systemd. */
function unitArguments(name) {
  const unit = readFileSync(join(repositoryRoot, "deploy/systemd", name), "utf8");
  const command = unit.match(/^ExecStart=\/usr\/bin\/node (.+)$/mu)?.[1];
  if (!command) throw new Error(`${name} has no node command`);
  return command.trim().split(/\s+/u);
}

/**
 * With --env-file the file names the database (writeEnvironment always writes one); any other process gets it here.
 *
 * @param {string[]} args
 * @param {{ cwd?: string, env?: Record<string, string> }} [options]
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string }>}
 */
export function runNode(args, { cwd, env = {} } = {}) {
  const database = args.some((argument) => argument.startsWith("--env-file=")) ? {} : UNREACHABLE_DATABASE;
  return new Promise((settle, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: { ...BASE_ENVIRONMENT, ...database, ...env }, windowsHide: true });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += String(chunk); });
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.once("error", reject);
    child.once("close", (code) => settle({ code, stdout, stderr }));
  });
}

export const cleanupUnitArguments = () => unitArguments("demi-account-session-cleanup.service.example");
export const schedulerUnitArguments = () => unitArguments("demi-scheduler.service");
export const opsAlertUnitArguments = () => unitArguments("demi-ops-alert.service");

/** The report of a finished run. Exit code 0 alone is no evidence that anything ran. */
export function reportOf({ stdout, stderr }) {
  const line = stdout.split(/\r?\n/u).find((text) => text.startsWith("account_session_maintenance {"));
  if (!line) throw new Error(`The command printed no report: ${stdout}${stderr}`);
  return JSON.parse(line.slice("account_session_maintenance ".length));
}
