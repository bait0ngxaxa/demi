import assert from "node:assert/strict";
import { setTimeout as pace } from "node:timers/promises";
import { profiles, readingTime } from "./scenario-schema.mjs";
import { place, present, validateOverlay } from "./overlay.mjs";

/** @returns {void} */
export function captureDate(observed, key, value) {
  const appointment = key === "schedule";
  assert((appointment ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/u : /^\d{4}-\d{2}-\d{2}$/u).test(value));
  const date = new Date(value + (appointment ? ":00Z" : "T00:00:00Z"));
  assert.equal(date.toISOString().slice(0, value.length), value);
  assert(!Object.hasOwn(observed, key) || observed[key] === value, "Captured date changed");
  observed[key] = value;
}

/** @returns {boolean} */
export function matchesQuery(url, state, programId) {
  const query = state.search === undefined ? state.query ?? {} : { value: state.search };
  // The server action can refresh the same round in place. In that case
  // the exact current heading (checked by verify) identifies the step.
  if (state.query?.instrument && (!programId || url.searchParams.getAll("programId").length !== 1 ||
      url.searchParams.get("programId") !== programId)) return false;
  if (state.query?.step && !state.requireStep && !url.searchParams.has("step")) return true;
  return Object.entries(query).every(([key, value]) =>
    url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value);
}

/** @returns {string} */
export function nextWeek(now) {
  return bangkokDate(now + 7 * 86400000) + "T10:30";
}

function bangkokDate(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now));
}

/** @returns {string | undefined} */
export function createdAppointment(path, directory) {
  if (!path.startsWith(directory + "/")) return;
  const id = path.slice(directory.length + 1);
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u.test(id)) return id;
}

/** @returns {Promise<object>} */
export async function record({ browser, base, storageState, resolveRoute }, scenario, device, dir, trace = {}) {
  const mobile = device === "mobile";
  const viewport = profiles[device];
  const options = { storageState, viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" };
  const path = (state) => resolveRoute(state.path);
  const recording = !!dir;
  trace.stage = "context";
  const context = await browser.newContext(
    recording ? { ...options, recordVideo: { dir, size: viewport } } : options,
  );
  let failure;
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    await context.addInitScript({ content: "window.tutorialPlace = " + place.toString() });
    const start = performance.now();
    const page = await context.newPage();
    let pressed;
    await page.exposeFunction("tutorialPressed", (index) => {
      pressed = index;
    });
    page.setDefaultTimeout(90000);
    let pageError = false;
    page.on("pageerror", () => {
      pageError = true;
    });
    page.on("response", (response) => {
      if (
        response.status() >= 400 &&
        new URL(response.url()).origin === base &&
        ["document", "fetch", "xhr"].includes(response.request().resourceType())
      )
        pageError = true;
    });
    const find = ({ role, name, mobile: phone, scope: landmark, question, group, level }) => {
      const scope = !mobile && landmark === "reviewedPath"
        ? page.getByRole("list", { name: "ขั้นตอนของครั้งนี้", exact: true })
          .getByRole("link").filter({ hasText: "ทบทวนเส้นทางสุขภาพ" })
        : group ? page.getByRole("group", { name: group, exact: true })
        : question ? page.getByRole("group", { name: new RegExp("^" + question + "[.] ") })
        : mobile && landmark === "mobileNavigation"
        ? page.getByRole("navigation", { name: "เมนูหลักบนมือถือ", exact: true })
        : landmark === "dialog" ? page.getByRole("dialog")
        : landmark === "timeline" ? page.getByRole("list", { name: "ขั้นตอนของครั้งนี้", exact: true })
        : landmark === "main" ? page.getByRole("main") : page;
      const label = mobile && phone ? phone : name;
      // Two links share the same name and destination. The summary card comes before the step's own link.
      if (landmark === "followupSummary") return scope.getByRole("link", { name: label, exact: true }).first();
      // From lg the page header names the same destination as the page's own back button.
      if (landmark === "backButton") return scope.getByRole("link", { name: label, exact: true })
        .and(page.locator("[data-back-button]"));
      if (role === "label") return scope.getByLabel(label, { exact: true });
      if (role === "status") return scope.getByRole("status").filter({ hasText: label });
      if (role === "text") return scope.getByText(label, { exact: true });
      if (role === "testId") return scope.getByTestId(label);
      return scope.getByRole(role, { name: label, exact: true, level });
    };
    const observed = {};
    const verify = async (state) => {
      trace.stage = "state";
      const programId = state.query?.instrument ? resolveRoute("[pid]") : undefined;
      if (state.path.endsWith("/[created]") && !observed.appointmentId) {
        const directory = resolveRoute("/app/patients/[rel]/appointments");
        await page.waitForURL(url => url.origin === base && Boolean(createdAppointment(url.pathname, directory)));
        observed.appointmentId = createdAppointment(new URL(page.url()).pathname, directory);
        assert(observed.appointmentId);
      }
      const expectedPath = path(state).replace("[created]", observed.appointmentId ?? "");
      await page.waitForURL((url) => url.origin === base && url.pathname === expectedPath &&
        matchesQuery(url, state, programId));
      const element = find(state.visible);
      await element.waitFor();
      const current = new URL(page.url());
      assert(current.origin === base && current.pathname === expectedPath && matchesQuery(current, state, programId));
      if (state.value !== undefined) assert.equal(await element.inputValue(), state.value);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      assert(!pageError);
      assert.equal(
        await page
          .getByRole("alert")
          .filter({ hasText: /ไม่สำเร็จ|เกิดข้อผิดพลาด|ไม่มีสิทธิ์/ })
          .count(),
        0,
      );
    };
    trace.stage = "navigation";
    await page.goto(base + path(scenario.initial));
    await verify(scenario.initial);
    if (!recording) {
      for (const [index, destination] of (scenario.warmup ?? []).entries()) {
        Object.assign(trace, { action: "warmup", step: index + 1 });
        await page.goto(base + path(destination));
        await verify(destination);
      }
      return;
    }
    const trim = (performance.now() - start) / 1000;
    const steps = scenario.steps.filter(step => mobile || !step.mobileOnly);
    for (const [i, step] of steps.entries()) {
      const index = i + 1;
      Object.assign(trace, { step: index, action: step.action, stage: "target" });
      console.log(device, index, step.action);
      const target = find(step.target);
      await target.waitFor();
      trace.stage = "actionability";
      await target.evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }));
      await target.scrollIntoViewIfNeeded();
      const click = mobile ? "tap" : "click";
      if (step.action === "click") await target[click]({ trial: true });
      await target.evaluate(async (el) => {
        let previous;
        for (let i = 0; i < 120; i++) {
          await new Promise(requestAnimationFrame);
          const rect = JSON.stringify(el.getBoundingClientRect());
          if (rect === previous) return;
          previous = rect;
        }
        throw Error("Unstable target");
      });
      trace.stage = "presentation";
      await present(target, { ...step, mobile, index, total: steps.length });
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await validateOverlay(page, trace);
      await pace(readingTime(step) + 600);
      const final = index === steps.length && step.action === "instruction";
      await validateOverlay(page, trace, !final && step.action !== "click");
      trace.stage = "interaction";
      if (step.action === "instruction" && step.capture) captureDate(observed, step.capture, await target.inputValue());
      switch (step.action) {
        case "navigate":
          await page.goto(base + path(step.expected));
          break;
        case "click":
          await page.evaluate(() => window.tutorial.arm());
          await target[click]();
          assert.equal(pressed, index);
          break;
        case "today":
        case "schedule": {
          const value = step.action === "today" ? bangkokDate(Date.now()) : nextWeek(Date.now());
          const expected = step.capture === "schedule" ? value : value.slice(0, 10);
          await target.fill(expected);
          captureDate(observed, step.capture, await target.inputValue());
          assert.equal(observed[step.capture], expected);
          break;
        }
        case "fill":
          await target.fill(step.value);
          break;
        case "select":
          if (step.byLabel) {
            await target.selectOption({ label: step.value });
            assert.equal(await target.evaluate(el => el.selectedOptions[0]?.label), step.value);
          } else {
            await target.selectOption(step.value);
          }
          break;
      }
      await verify(step.expected);
    }
    await verify(scenario.completion);
    if (steps.at(-1).action === "instruction") {
      trace.stage = "presentation";
      await validateOverlay(page, trace);
    }
    trace.stage = "finalization";
    return { video: page.video(), trim, observed };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await context.close().catch((error) => {
      trace.cleanup = true;
      if (!failure) throw error;
    });
  }
}
