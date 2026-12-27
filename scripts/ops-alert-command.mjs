// The importable part of scripts/ops-alert.mjs; importing it runs nothing.
// Emails the operator when the app or the notification scheduler is unhealthy, or when the app logged an event that
// needs attention. Run every 5 minutes by deploy/systemd/demi-ops-alert.timer (docs/operations/DEPLOY_VPS.md §1.12).
// No output and no message holds a log line, a response body, a secret, an address or an identifier of a person.

import { spawn } from "node:child_process";
import * as nodeFs from "node:fs/promises";
import { join } from "node:path";

export const APP_HEALTH_URL = "http://127.0.0.1:3000/api/health";
export const SCHEDULER_READINESS_URL = "http://127.0.0.1:3000/api/internal/scheduler/readiness";
export const APP_ERROR_LOG = "/var/log/demi/app-error.log";
export const CURL_ARGUMENTS = ["--config", "/etc/demi/ops-alert.curlrc", "--silent", "--show-error", "--max-time", "30", "--upload-file", "-"];
export const CHECK_TIMEOUT_MS = 20_000;
/** Longer than a normal `pm2 reload`, so that a deploy sends nothing. */
export const RETRY_DELAY_MS = 60_000;
export const MAIL_TIMEOUT_MS = 30_000;
/** One message per condition. */
export const MAX_MAILS_PER_RUN = 3;
export const REMINDER_INTERVAL_MS = 6 * 60 * 60_000;
export const EVENT_DIGEST_INTERVAL_MS = 60 * 60_000;
/** Read per run; the next run continues where this one stopped. */
export const MAX_LOG_BYTES_PER_RUN = 16 * 1024 * 1024;
export const EVENT_NAMES = ["demi.unexpected_error", "demi.global_rate_limit_exhausted", "supabase_auth_rate_limited"];

const LOG_CHUNK_BYTES = 64 * 1024;
const STATE_FILE = "ops-alert-state.json";
const NEWLINE = 0x0a;
/** An event at the start of a line, after the optional time that PM2 writes: `2026-12-26T10:00:00: demi.… {`. */
const EVENT_LINE = new RegExp(`^(?:\\d{4}-[\\dTZ:+. -]*: )?(${EVENT_NAMES.map((name) => name.replaceAll(".", "\\.")).join("|")})(?=\\s|$)`, "u");
/** One plain ASCII address: no display name, list, space or line break. */
const FROM_ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$/u;
const RUNBOOK = "docs/operations/DEPLOY_VPS.md หัวข้อ 1.12";

const CONDITIONS = {
  app: { problem: "แอป DEMI ไม่พร้อมใช้งาน", recovered: "แอป DEMI กลับมาพร้อมใช้งานแล้ว" },
  scheduler: { problem: "ระบบส่งข้อความแจ้งเตือนตามเวลาทำงานไม่ปกติ", recovered: "ระบบส่งข้อความแจ้งเตือนตามเวลากลับมาทำงานปกติแล้ว" },
};

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function isTimeOrNull(value) {
  return value === null || isCount(value);
}

// ---------------------------------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------------------------------

function parseIncident(value) {
  return isRecord(value) && isCount(value.since) && isCount(value.sentAt) ? { since: value.since, sentAt: value.sentAt } : null;
}

function parseEvents(value) {
  if (!isRecord(value) || !isCount(value.offset) || !isTimeOrNull(value.sentAt) || !isTimeOrNull(value.since) || !isRecord(value.counts)) return null;
  const counts = {};
  for (const name of EVENT_NAMES) {
    if (value.counts[name] === undefined) continue;
    if (!isCount(value.counts[name])) return null;
    counts[name] = value.counts[name];
  }
  return { offset: value.offset, sentAt: value.sentAt, since: value.since, counts };
}

/** A missing or damaged part starts clean: `null` means healthy, or for events that the log was never read. */
async function readState(fs, path) {
  let value;
  try {
    value = JSON.parse(await fs.readFile(path, "utf8"));
  } catch {
    value = null;
  }
  const state = isRecord(value) ? value : {};
  return { app: parseIncident(state.app), scheduler: parseIncident(state.scheduler), events: parseEvents(state.events) };
}

async function writeState(fs, path, state) {
  const temporary = `${path}.tmp`;
  await fs.writeFile(temporary, `${JSON.stringify(state)}\n`, { encoding: "utf8", mode: 0o600 });
  await fs.rename(temporary, path);
}

// ---------------------------------------------------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------------------------------------------------

/** `status` is null when no answer came. The body is never kept. */
async function request(fetchImpl, url, headers, isHealthy) {
  try {
    const response = await fetchImpl(url, { method: "GET", headers, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) });
    return { status: response.status, healthy: response.status === 200 && await isHealthy(response) };
  } catch {
    return { status: null, healthy: false };
  }
}

async function checkApp(fetchImpl) {
  return request(fetchImpl, APP_HEALTH_URL, {}, async (response) => {
    await response.body?.cancel();
    return true;
  });
}

async function checkScheduler(fetchImpl, secret) {
  return request(fetchImpl, SCHEDULER_READINESS_URL, { authorization: `Bearer ${secret ?? ""}` }, async (response) => {
    const body = await response.json().catch(() => null);
    return isRecord(body) && body.healthy === true;
  });
}

async function withRetry(check, sleep) {
  const first = await check();
  if (first.healthy) return first;
  await sleep(RETRY_DELAY_MS);
  return check();
}

/**
 * Counts the events between `offset` and the end of the log, at most MAX_LOG_BYTES_PER_RUN. Only complete lines are
 * counted, and the returned offset is the start of the first line that was not.
 */
async function readNewEvents(fs, path, previousOffset) {
  let file;
  try {
    file = await fs.open(path, "r");
  } catch (error) {
    if (error?.code === "ENOENT") return { offset: 0, counts: {} };
    throw error;
  }
  try {
    const { size } = await file.stat();
    if (previousOffset === null) return { offset: size, counts: {} };
    // A smaller file was rotated.
    const start = size < previousOffset ? 0 : previousOffset;
    const end = Math.min(size, start + MAX_LOG_BYTES_PER_RUN);
    const counts = {};
    const buffer = Buffer.alloc(LOG_CHUNK_BYTES);
    let position = start;
    let lineStart = start;
    // Event names are ASCII, so a character that a chunk cuts in two does not matter.
    let head = "";
    while (position < end) {
      const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, end - position), position);
      if (bytesRead === 0) break;
      const chunk = buffer.subarray(0, bytesRead);
      let from = 0;
      for (let index = chunk.indexOf(NEWLINE); index !== -1; index = chunk.indexOf(NEWLINE, from)) {
        const name = EVENT_LINE.exec(head + chunk.toString("latin1", from, index))?.[1];
        if (name) counts[name] = (counts[name] ?? 0) + 1;
        head = "";
        from = index + 1;
        lineStart = position + from;
      }
      // An event is at the start of its line, so the rest of a long line is not kept.
      if (head.length < LOG_CHUNK_BYTES) head += chunk.toString("latin1", from);
      position += bytesRead;
    }
    // One line longer than the whole read would stop every later run at the same place.
    return { offset: lineStart === start && position - start >= MAX_LOG_BYTES_PER_RUN ? position : lineStart, counts };
  } finally {
    await file.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Message
// ---------------------------------------------------------------------------------------------------------------------

function bangkokTime(time) {
  const text = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(time);
  return `${text} น. (เวลาประเทศไทย)`;
}

export function buildMessage({ from, subject, lines, now }) {
  const body = Buffer.from(`${lines.join("\r\n")}\r\n`, "utf8").toString("base64").replace(/.{76}(?=.)/gu, "$&\r\n");
  return [
    `From: DEMI Operations <${from}>`,
    "To: undisclosed-recipients:;",
    `Subject: [DEMI] ${subject}`,
    `Date: ${new Date(now).toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
    "",
  ].join("\r\n");
}

function resultText({ status }) {
  if (status === null) return "เรียกไม่ถึง";
  return status === 200 ? "HTTP 200 แต่ผลตรวจไม่ผ่าน" : `HTTP ${status}`;
}

function incidentMail(condition, kind, since, result, now) {
  const { problem, recovered } = CONDITIONS[condition];
  if (kind === "RECOVERED") {
    return { subject: `RECOVERED ${condition}`, lines: [recovered, `ตรวจพบปัญหาตั้งแต่: ${bangkokTime(since)}`, `ตรวจพบว่ากลับมาปกติ: ${bangkokTime(now)}`, `คู่มือ: ${RUNBOOK}`] };
  }
  return {
    subject: `${kind} ${condition}`,
    lines: [
      kind === "REMINDER" ? `${problem} และยังไม่กลับมาปกติ` : problem,
      `ตรวจพบตั้งแต่: ${bangkokTime(since)}`,
      `ผลตรวจล่าสุด: ${resultText(result)}`,
      `สิ่งที่ต้องทำ: ตรวจตามคู่มือ ${RUNBOOK}`,
    ],
  };
}

function eventsMail(since, counts) {
  return {
    subject: "ALERT events",
    lines: [
      "พบเหตุการณ์ที่ต้องตรวจสอบใน log ของแอป DEMI",
      `ตรวจพบตั้งแต่: ${bangkokTime(since)}`,
      ...EVENT_NAMES.filter((name) => counts[name] > 0).map((name) => `${name}: ${counts[name]} ครั้ง`),
      `สิ่งที่ต้องทำ: ตรวจตามคู่มือ ${RUNBOOK}`,
    ],
  };
}

/**
 * Resolves only when the mail server accepted the message. curl's own error text can name the server, so it is
 * discarded and only the exit code is reported. curl gets none of the secrets in this process's environment.
 */
export function sendWithCurl(message, { spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl("curl", CURL_ARGUMENTS, { shell: false, stdio: ["pipe", "ignore", "ignore"], env: { PATH: process.env.PATH }, windowsHide: true });
    child.once("error", () => reject(new MailError(null)));
    child.once("close", (code) => (code === 0 ? resolve() : reject(new MailError(code))));
    // curl may stop before it has read everything; its exit code tells the result.
    child.stdin.once("error", () => undefined);
    child.stdin.end(message, "utf8");
  });
}

class MailError extends Error {
  constructor(curlExitCode) {
    super("The alert email was not accepted");
    this.curlExitCode = curlExitCode;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------------------------------------------------

/** Due after the interval, and also when the clock moved back. */
function isDue(sentAt, interval, now) {
  return sentAt === null || now < sentAt || now - sentAt >= interval;
}

/** Exit code 0: every check ran and every due email was accepted, whatever the checks found. */
export async function runOpsAlert({
  args = [],
  environment = process.env,
  fetchImpl = fetch,
  now = Date.now,
  sleep = (milliseconds) => new Promise((resolve) => { setTimeout(resolve, milliseconds); }),
  fs = nodeFs,
  sendMail = sendWithCurl,
  log = (event, details) => console.log(event, JSON.stringify(details)),
} = {}) {
  const report = (details) => log("ops_alert", details);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--test")) {
    report({ outcome: "INVALID_OPTIONS" });
    return 1;
  }
  const from = environment.DEMI_OPS_ALERT_FROM;
  if (!from || !FROM_ADDRESS.test(from)) {
    report({ outcome: "NOT_CONFIGURED" });
    return 1;
  }

  /** @returns {Promise<boolean>} whether the mail server accepted the message */
  const send = async (condition, { subject, lines }) => {
    try {
      await sendMail(buildMessage({ from, subject, lines, now: now() }));
    } catch (error) {
      report({ condition, outcome: "SEND_FAILED", curlExitCode: error instanceof MailError ? error.curlExitCode : null });
      return false;
    }
    report({ condition, outcome: "SENT", kind: subject.split(" ")[0] });
    return true;
  };

  if (args[0] === "--test") {
    const lines = ["ข้อความทดสอบการแจ้งเตือนของระบบ DEMI", `ส่งเมื่อ: ${bangkokTime(now())}`, "ไม่ต้องดำเนินการใด ๆ", `คู่มือ: ${RUNBOOK}`];
    return await send("test", { subject: "TEST", lines }) ? 0 : 1;
  }

  const statePath = join(environment.STATE_DIRECTORY || "/var/lib/demi-ops-alert", STATE_FILE);
  let state = await readState(fs, statePath);
  let failed = false;
  /** Called only after the mail for this change was accepted, or when the change needs none. */
  const save = async (change) => {
    state = { ...state, ...change };
    try {
      await writeState(fs, statePath, state);
    } catch {
      report({ outcome: "STATE_NOT_WRITTEN" });
      failed = true;
    }
  };

  const handleIncident = async (condition, result) => {
    const incident = state[condition];
    const time = now();
    if (result.healthy) {
      if (!incident) return;
      if (await send(condition, incidentMail(condition, "RECOVERED", incident.since, result, time))) await save({ [condition]: null });
      else failed = true;
      return;
    }
    if (incident && !isDue(incident.sentAt, REMINDER_INTERVAL_MS, time)) return;
    const since = incident?.since ?? time;
    if (await send(condition, incidentMail(condition, incident ? "REMINDER" : "ALERT", since, result, time))) await save({ [condition]: { since, sentAt: time } });
    else failed = true;
  };

  const app = await withRetry(() => checkApp(fetchImpl), sleep);
  await handleIncident("app", app);
  // Nothing can be said about the scheduler while the app does not answer: its state stays as it is.
  if (app.status !== null) {
    await handleIncident("scheduler", await withRetry(() => checkScheduler(fetchImpl, environment.DEMI_SCHEDULER_SECRET), sleep));
  }

  let read;
  try {
    read = await readNewEvents(fs, APP_ERROR_LOG, state.events?.offset ?? null);
  } catch {
    report({ condition: "events", outcome: "LOG_NOT_READABLE" });
    return 1;
  }
  const events = state.events ?? { offset: 0, sentAt: null, since: null, counts: {} };
  const counts = Object.fromEntries(EVENT_NAMES
    .map((name) => [name, (events.counts[name] ?? 0) + (read.counts[name] ?? 0)])
    .filter(([, count]) => count > 0));
  const time = now();
  const since = Object.keys(counts).length > 0 ? events.since ?? time : null;
  if (since !== null && isDue(events.sentAt, EVENT_DIGEST_INTERVAL_MS, time)) {
    if (await send("events", eventsMail(since, counts))) await save({ events: { offset: read.offset, sentAt: time, since: null, counts: {} } });
    else failed = true;
  } else if (!state.events || read.offset !== events.offset) {
    await save({ events: { offset: read.offset, sentAt: events.sentAt, since, counts } });
  }

  if (failed) return 1;
  report({ outcome: "OK", app: app.healthy ? "HEALTHY" : "UNHEALTHY" });
  return 0;
}
