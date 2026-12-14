import assert from "node:assert/strict";
import { setTimeout as pace } from "node:timers/promises";
import { profiles, readingTime } from "./scenario-schema.mjs";
import { place, present } from "./overlay.mjs";

/** @returns {Promise<object>} */
export async function record({ browser, base, storageState, resolveRoute }, scenario, device, dir) {
  const mobile = device === "mobile";
  const viewport = profiles[device];
  const options = { storageState, viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" };
  const path = (state) => resolveRoute(state.path);
  for (const recording of [false, true]) {
    const context = await browser.newContext(
      recording ? { ...options, recordVideo: { dir, size: viewport } } : options,
    );
    let failure;
    try {
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
      );
      await context.addInitScript({ content: "window.tutorialPlace = " + place.toString() });
      const page = await context.newPage();
      page.setDefaultTimeout(90000);
      let pageError = false;
      page.on("pageerror", () => {
        pageError = true;
      });
      const find = ({ role, name, mobile: phone }) => {
        const label = mobile && phone ? phone : name;
        if (role === "label") return page.getByLabel(label, { exact: true });
        if (role === "text") return page.getByText(label, { exact: true });
        if (role === "testId") return page.getByTestId(label);
        return page.getByRole(role, { name: label, exact: true });
      };
      const verify = async (state) => {
        await page.waitForURL((url) => url.origin === base && url.pathname === path(state));
        const element = find(state.visible);
        await element.waitFor();
        if (state.value !== undefined) assert.equal(await element.inputValue(), state.value);
        await page.evaluate(() => document.fonts.ready.then(() => true));
        assert(!pageError);
      };
      const start = performance.now();
      await page.goto(base + path(scenario.initial));
      await verify(scenario.initial);
      if (!recording) {
        const visited = new Set([scenario.initial.path]);
        for (const { expected } of scenario.steps) {
          if (visited.has(expected.path)) continue;
          visited.add(expected.path);
          await page.goto(base + path(expected));
          await verify({ ...expected, value: undefined });
        }
        continue;
      }
      const trim = (performance.now() - start) / 1000;
      for (const [i, step] of scenario.steps.entries()) {
        console.log(device, i + 1, step.action);
        const target = find(step.target);
        await target.waitFor();
        await target.evaluate((el) =>
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }),
        );
        await target.scrollIntoViewIfNeeded();
        await present(target, { ...step, mobile, index: i + 1, total: scenario.steps.length });
        await pace(readingTime(step) + 600);
        if (["click", "fill", "select"].includes(step.action)) {
          await page.evaluate(() => window.tutorialPulse());
          await pace(300);
        }
        if (i < scenario.steps.length - 1 || step.action !== "instruction") {
          await page.evaluate(() => window.tutorialHide());
        }
        switch (step.action) {
          case "navigate":
            await page.goto(base + path(step.expected));
            break;
          case "click":
            if (mobile) await target.tap();
            else await target.click();
            break;
          case "fill":
            await target.fill(step.value);
            break;
          case "select":
            await target.selectOption(step.value);
            break;
        }
        await verify(step.expected);
      }
      await verify(scenario.completion);
      return { video: page.video(), trim };
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      await context.close().catch((error) => {
        if (!failure) throw error;
      });
    }
  }
  throw Error("Missing recording");
}
