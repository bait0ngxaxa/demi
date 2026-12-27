import { EventEmitter } from "node:events";
import { Writable } from "node:stream";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createReleaseLayout, inLayout, opsAlertUnitArguments, runNode } from "../tests/support/release-layout.mjs";
import {
  APP_ERROR_LOG, APP_HEALTH_URL, buildMessage, CURL_ARGUMENTS, MAX_LOG_BYTES_PER_RUN, RETRY_DELAY_MS, runOpsAlert, SCHEDULER_READINESS_URL, sendWithCurl,
} from "./ops-alert-command.mjs";

const SECRET = "scheduler-secret-".padEnd(40, "s");
const FROM = "alerts@example.invalid";
const STATE_DIRECTORY = "/state";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.parse("2026-12-26T10:00:30.000Z");
const PRIVATE = "U1234 private log text 1103700012345";
const event = (name) => `2026-12-26T17:00:00: ${name} {\n  scope: '${PRIVATE}'\n}\n`;

function memoryFs(files) {
  const missing = () => Object.assign(new Error("missing"), { code: "ENOENT" });
  return {
    readFile: async (path) => { if (!files.has(path)) throw missing(); return files.get(path).toString("utf8"); },
    writeFile: async (path, text) => { files.set(path, Buffer.from(text)); },
    rename: async (from, to) => { files.set(to, files.get(from)); files.delete(from); },
    open: async (path) => {
      if (!files.has(path)) throw missing();
      const content = files.get(path);
      return {
        stat: async () => ({ size: content.length }),
        read: async (buffer, offset, length, position) => ({ bytesRead: content.copy(buffer, offset, position, Math.min(content.length, position + length)) }),
        close: async () => undefined,
      };
    },
  };
}

/** A server whose health a test changes, a clock that the retry moves, and the mails that were accepted. */
function harness() {
  const files = new Map([[APP_ERROR_LOG, Buffer.from(event("demi.unexpected_error"))]]);
  const world = { time: START, app: 200, scheduler: 200, schedulerBody: { healthy: true }, mailFails: false, files, mails: [], logs: [], requests: [] };
  const fetchImpl = vi.fn(async (url, options) => {
    world.requests.push(url);
    const status = url === APP_HEALTH_URL ? world.app : world.scheduler;
    if (status === null || (url !== APP_HEALTH_URL && world.app === null)) throw new Error(`ECONNREFUSED ${PRIVATE}`);
    if (url === SCHEDULER_READINESS_URL) expect(options.headers.authorization).toBe(`Bearer ${SECRET}`);
    return new Response(JSON.stringify(url === APP_HEALTH_URL ? { status: PRIVATE } : { ...world.schedulerBody, detail: PRIVATE }), { status });
  });
  const sleep = vi.fn(async (milliseconds) => { world.time += milliseconds; world.duringRetry?.(); });
  const sendMail = vi.fn(async (message) => {
    if (world.mailFails) throw new Error(`smtp.example.invalid refused ${PRIVATE}`);
    world.mails.push(message);
  });
  const run = async (options = {}) => runOpsAlert({
    environment: { DEMI_SCHEDULER_SECRET: SECRET, DEMI_OPS_ALERT_FROM: FROM, STATE_DIRECTORY },
    fetchImpl, sleep, sendMail, now: () => world.time, fs: memoryFs(files), log: (...entry) => world.logs.push(entry), ...options,
  });
  return {
    world, run, sleep, sendMail,
    /** Runs once, `later` after the previous run, and returns the subjects and bodies of the mails it sent. */
    async tick({ later = 5 * MINUTE, exitCode = 0 } = {}) {
      world.time += later;
      const before = world.mails.length;
      await expect(run()).resolves.toBe(exitCode);
      return world.mails.slice(before).map(readMail);
    },
    append: (text) => files.set(APP_ERROR_LOG, Buffer.concat([files.get(APP_ERROR_LOG) ?? Buffer.alloc(0), Buffer.from(text)])),
    statePath: () => [...files.keys()].find((path) => path.includes("ops-alert-state")),
  };
}

function readMail(message) {
  const [head, body] = message.split("\r\n\r\n");
  return { subject: head.match(/^Subject: \[DEMI\] (.+)$/mu)[1], text: Buffer.from(body, "base64").toString("utf8") };
}

describe("app and scheduler alerts", () => {
  it("sends nothing while healthy, or when the retry succeeds as during a reload", async () => {
    const { world, sleep, tick } = harness();
    expect(await tick()).toEqual([]);
    expect(sleep).not.toHaveBeenCalled();

    world.app = null;
    world.duringRetry = () => { world.app = 200; };
    expect(await tick()).toEqual([]);
    expect(sleep.mock.calls).toEqual([[RETRY_DELAY_MS]]);
  });

  it("alerts once, reminds every 6 hours with the first time, and reports the recovery once", async () => {
    const { world, tick } = harness();
    await tick();
    world.scheduler = 503;
    const [alert, ...others] = await tick();
    expect(others).toEqual([]);
    expect(alert.subject).toBe("ALERT scheduler");
    // 10:10:30 UTC plus the retry.
    expect(alert.text).toContain("26 ธ.ค. 2569 17:11 น.");
    expect(alert.text).toContain("HTTP 503");
    expect(alert.text).toContain("DEPLOY_VPS.md หัวข้อ 1.12");

    expect(await tick()).toEqual([]);
    expect(await tick({ later: 5 * HOUR })).toEqual([]);
    const [reminder] = await tick({ later: HOUR });
    expect(reminder.subject).toBe("REMINDER scheduler");
    expect(reminder.text).toContain("17:11 น.");
    expect(await tick()).toEqual([]);

    world.scheduler = 200;
    const [recovered] = await tick();
    expect(recovered.subject).toBe("RECOVERED scheduler");
    expect(await tick()).toEqual([]);
  });

  it("needs healthy: true, not only HTTP 200", async () => {
    const { world, tick } = harness();
    await tick();
    world.schedulerBody = { healthy: "true" };
    expect((await tick()).map(({ subject }) => subject)).toEqual(["ALERT scheduler"]);
  });

  it("sends one mail when the app does not answer and keeps the scheduler's own state", async () => {
    const { world, tick } = harness();
    await tick();
    world.scheduler = 503;
    await tick();
    world.app = null;
    world.requests = [];
    const mails = await tick({ later: 7 * HOUR });
    expect(mails.map(({ subject }) => subject)).toEqual(["ALERT app"]);
    expect(mails[0].text).toContain("เรียกไม่ถึง");
    expect(world.requests).toEqual([APP_HEALTH_URL, APP_HEALTH_URL]);

    world.app = 200;
    world.scheduler = 200;
    expect((await tick()).map(({ subject }) => subject)).toEqual(["RECOVERED app", "RECOVERED scheduler"]);
  });

  it("checks both when the app answers with an error", async () => {
    const { world, tick } = harness();
    await tick();
    world.app = 503;
    world.scheduler = 503;
    expect((await tick()).map(({ subject }) => subject)).toEqual(["ALERT app", "ALERT scheduler"]);
  });

  it("retries a failed alert and a failed recovery on the next run, with exit code 1", async () => {
    const { world, tick } = harness();
    await tick();
    world.app = 503;
    world.mailFails = true;
    await tick({ exitCode: 1 });
    world.mailFails = false;
    expect((await tick()).map(({ subject }) => subject)).toEqual(["ALERT app"]);

    world.app = 200;
    world.mailFails = true;
    await tick({ exitCode: 1 });
    world.mailFails = false;
    expect((await tick()).map(({ subject }) => subject)).toEqual(["RECOVERED app"]);
  });
});

describe("log event alerts", () => {
  it("starts at the end of the log, alerts at once, then sends at most one digest per hour", async () => {
    const { append, tick } = harness();
    expect(await tick()).toEqual([]);

    append(event("demi.unexpected_error"));
    const [first] = await tick();
    expect(first.subject).toBe("ALERT events");
    expect(first.text).toContain("demi.unexpected_error: 1 ครั้ง");
    expect(first.text).not.toContain("supabase");

    append(event("demi.unexpected_error") + event("demi.global_rate_limit_exhausted"));
    expect(await tick()).toEqual([]);
    append(event("supabase_auth_rate_limited") + event("demi.unexpected_error"));
    expect(await tick()).toEqual([]);
    const [digest, ...others] = await tick({ later: 50 * MINUTE });
    expect(others).toEqual([]);
    expect(digest.text).toContain("demi.unexpected_error: 2 ครั้ง");
    expect(digest.text).toContain("demi.global_rate_limit_exhausted: 1 ครั้ง");
    expect(digest.text).toContain("supabase_auth_rate_limited: 1 ครั้ง");
    expect(await tick({ later: 2 * HOUR })).toEqual([]);
  });

  it("counts an event only at the start of a line, with or without the PM2 time", async () => {
    const { append, tick } = harness();
    await tick();
    append("demi.unexpected_error {\nuser text demi.unexpected_error\ndemi.unexpected_error_other {}\nภาษาไทย\n2026-12-26T17:00:00: demi.unexpected_error {\n");
    expect((await tick())[0].text).toContain("demi.unexpected_error: 2 ครั้ง");
  });

  it("counts a line that was still being written once", async () => {
    const { append, tick } = harness();
    await tick();
    append("demi.unexpected_error");
    expect(await tick()).toEqual([]);
    append(" {\n}\n");
    expect((await tick())[0].text).toContain("demi.unexpected_error: 1 ครั้ง");
  });

  it("counts the same events again after a failed send", async () => {
    const { world, append, tick } = harness();
    await tick();
    append(event("demi.unexpected_error"));
    world.mailFails = true;
    await tick({ exitCode: 1 });
    await tick({ exitCode: 1 });
    world.mailFails = false;
    expect((await tick())[0].text).toContain("demi.unexpected_error: 1 ครั้ง");
  });

  it("starts from 0 after rotation, and accepts a missing log", async () => {
    const { world, append, tick } = harness();
    append("x".repeat(500));
    await tick();
    world.files.set(APP_ERROR_LOG, Buffer.from(event("demi.unexpected_error")));
    expect(await tick()).toHaveLength(1);

    world.files.delete(APP_ERROR_LOG);
    expect(await tick({ later: 2 * HOUR })).toEqual([]);
    append(event("supabase_auth_rate_limited"));
    expect((await tick())[0].text).toContain("supabase_auth_rate_limited: 1 ครั้ง");
  });

  it("reads a bounded part of the log per run and continues there, also past one endless line", async () => {
    const { append, tick } = harness();
    await tick();
    append(`${"x".repeat(MAX_LOG_BYTES_PER_RUN + 10)}\n${event("demi.unexpected_error")}`);
    expect(await tick()).toEqual([]);
    expect((await tick())[0].text).toContain("demi.unexpected_error: 1 ครั้ง");
  });

  it("fails visibly when the log cannot be read, after the other checks", async () => {
    const { world, run } = harness();
    world.app = 503;
    const fs = { ...memoryFs(world.files), open: async () => { throw Object.assign(new Error(PRIVATE), { code: "EACCES" }); } };
    await expect(run({ fs })).resolves.toBe(1);
    expect(world.mails.map((mail) => readMail(mail).subject)).toEqual(["ALERT app"]);
    expect(world.logs.at(-1)).toEqual(["ops_alert", { condition: "events", outcome: "LOG_NOT_READABLE" }]);
  });
});

describe("state, options and privacy", () => {
  it.each(["{", "[]", "null", JSON.stringify({ app: { since: "x" }, scheduler: 5, events: { offset: -1 } })])("starts clean from the damaged state %s", async (text) => {
    const { world, append, statePath, tick } = harness();
    await tick();
    append(event("demi.unexpected_error"));
    world.files.set(statePath(), Buffer.from(text));
    expect(await tick()).toEqual([]);
    append(event("demi.unexpected_error"));
    expect(await tick()).toHaveLength(1);
  });

  it("exits 1 when the state cannot be written", async () => {
    const { world, run } = harness();
    await expect(run({ fs: { ...memoryFs(world.files), writeFile: async () => { throw new Error(PRIVATE); } } })).resolves.toBe(1);
    expect(world.logs).toContainEqual(["ops_alert", { outcome: "STATE_NOT_WRITTEN" }]);
  });

  it("sends a test message without a check or a state change", async () => {
    const { world, run, statePath } = harness();
    await expect(run({ args: ["--test"] })).resolves.toBe(0);
    expect(world.mails.map((mail) => readMail(mail).subject)).toEqual(["TEST"]);
    expect(world.requests).toEqual([]);
    expect(statePath()).toBeUndefined();
    world.mailFails = true;
    await expect(run({ args: ["--test"] })).resolves.toBe(1);
  });

  it("refuses other options and a From address that could add a header", async () => {
    const { world, run } = harness();
    await expect(run({ args: ["--bogus"] })).resolves.toBe(1);
    for (const address of [undefined, "", "a@b.invalid\r\nBcc: c@d.invalid", "A <a@b.invalid>"]) {
      await expect(run({ environment: { DEMI_SCHEDULER_SECRET: SECRET, DEMI_OPS_ALERT_FROM: address, STATE_DIRECTORY } })).resolves.toBe(1);
    }
    expect(world.mails).toEqual([]);
    expect(world.requests).toEqual([]);
  });

  it("puts no secret, log text, response body or address in the output, the state or a message", async () => {
    const { world, append, statePath, tick } = harness();
    await tick();
    append(event("demi.unexpected_error"));
    world.scheduler = 503;
    await tick();
    world.app = null;
    await tick();
    world.mailFails = true;
    await tick({ later: 7 * HOUR, exitCode: 1 });
    expect(world.mails).toHaveLength(3);
    const texts = [JSON.stringify(world.logs), world.files.get(statePath()).toString(), ...world.mails.map((mail) => mail.replace(`From: DEMI Operations <${FROM}>`, "") + readMail(mail).text)];
    for (const text of texts) {
      for (const hidden of [SECRET, PRIVATE, "example.invalid", "127.0.0.1", "ECONNREFUSED"]) expect(text).not.toContain(hidden);
    }
  });
});

describe("mail", () => {
  it("has ASCII headers, CRLF line endings and a base64 body in short lines", () => {
    const message = buildMessage({ from: FROM, subject: "ALERT app", lines: ["ข้อความภาษาไทย".repeat(20), "สอง"], now: START });
    const [head, body] = message.split("\r\n\r\n");
    expect(head.split("\r\n")).toEqual([
      `From: DEMI Operations <${FROM}>`,
      "To: undisclosed-recipients:;",
      "Subject: [DEMI] ALERT app",
      "Date: Sat, 26 Dec 2026 10:00:30 +0000",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: base64",
    ]);
    expect(message).toMatch(/^[\x20-\x7e\r\n]+$/u);
    expect(message.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/u);
    expect(Math.max(...body.split("\r\n").map((line) => line.length))).toBe(76);
    expect(Buffer.from(body, "base64").toString("utf8")).toBe(`${"ข้อความภาษาไทย".repeat(20)}\r\nสอง\r\n`);
  });

  it("gives curl the message on stdin, no shell and none of the environment's secrets", async () => {
    vi.stubEnv("DEMI_SCHEDULER_SECRET", SECRET);
    let received = "";
    const spawnWith = (code) => vi.fn(() => {
      const child = new EventEmitter();
      child.stdin = new Writable({ write: (chunk, _encoding, done) => { received += chunk; done(); } });
      child.stdin.on("finish", () => child.emit("close", code));
      return child;
    });
    const accepted = spawnWith(0);
    await expect(sendWithCurl("message", { spawnImpl: accepted })).resolves.toBeUndefined();
    expect(received).toBe("message");
    const [command, args, options] = accepted.mock.calls[0];
    expect([command, ...args].join(" ")).toBe("curl --config /etc/demi/ops-alert.curlrc --silent --show-error --max-time 30 --upload-file -");
    expect(args).toBe(CURL_ARGUMENTS);
    expect(options).toMatchObject({ shell: false, stdio: ["pipe", "ignore", "ignore"], env: { PATH: process.env.PATH } });
    expect(JSON.stringify(options)).not.toContain(SECRET);
    vi.unstubAllEnvs();

    await expect(sendWithCurl("message", { spawnImpl: spawnWith(67) })).rejects.toMatchObject({ curlExitCode: 67 });
  });
});

// A real process behind a real `current` symlink, as the installed unit starts it on the VPS.
describe("ops alert executable in the release layout", () => {
  const layout = createReleaseLayout();
  beforeAll(() => layout.switchTo(layout.addRelease("release-001")));
  afterAll(() => layout.remove());

  it("runs through the release symlink and reports a refused option", async () => {
    layout.writeEnvironment({ DEMI_SCHEDULER_SECRET: SECRET, DEMI_OPS_ALERT_FROM: FROM });
    const run = await runNode([...inLayout(opsAlertUnitArguments(), layout), "--bogus"]);
    expect(run).toEqual({ code: 1, stdout: 'ops_alert {"outcome":"INVALID_OPTIONS"}\n', stderr: "" });
  });
});
