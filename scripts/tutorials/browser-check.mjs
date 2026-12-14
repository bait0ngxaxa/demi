// Run explicitly with node and the audit's external Playwright installation.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test, after } from "node:test";
import { place, present, validateOverlay } from "./overlay.mjs";

const { chromium } = createRequire(process.env.DEMI_PLAYWRIGHT_MODULE || import.meta.url)("playwright");
const browser = await chromium.launch({ executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE });
after(() => browser.close());

async function fixture(t, mobile = false) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: mobile,
    isMobile: mobile,
  });
  t.after(() => page.close());
  await page.addInitScript({ content: "window.tutorialPlace=" + place.toString() });
  await page.route("http://tutorial.invalid/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width"><button style="margin-top:300px">เปิด</button>',
    }),
  );
  await page.goto("http://tutorial.invalid/");
  const target = page.getByRole("button");
  const data = {
    heading: "จัดบริการ",
    description: "เลือกผู้ป่วย",
    mobile,
    index: 1,
    total: 1,
    spotlight: true,
    cursor: true,
  };
  return { page, target, show: () => present(target, data) };
}
for (const [name, issue] of Object.entries({
  remove: "disconnected",
  replace: "disconnected",
  hide: "hidden",
  overlay: "removed",
  resize: "placement",
})) {
  test("final instruction fails on " + name, async (t) => {
    const { page, target, show } = await fixture(t);
    await show();
    await validateOverlay(page, {});
    await target.evaluate((el, change) => {
      if (change === "remove") el.remove();
      if (change === "replace") el.replaceWith(el.cloneNode(true));
      if (change === "hide") el.style.visibility = "hidden";
      if (change === "overlay") document.querySelector("[popover]").remove();
      if (change === "resize") el.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
    }, name);
    await page.waitForFunction(() => !document.querySelector("[popover]"));
    const trace = {};
    await assert.rejects(validateOverlay(page, trace));
    assert.equal(trace.issue, issue);
    await page.evaluate(() => window.tutorial.dispose());
    assert.equal(await page.evaluate(() => !!window.tutorial), false);
  });
}
test("dismissal removes all visual nodes and cancels callbacks", async (t) => {
  const { page, show } = await fixture(t);
  await show();
  await validateOverlay(page, {}, true);
  assert.equal(await page.evaluate(() => window.tutorial.check()), "dismissed");
  await show();
  await validateOverlay(page, {});
  assert.equal(await page.locator("[popover]").count(), 1);
});
for (const mobile of [false, true]) {
  test(mobile ? "trusted tap and document navigation" : "trusted click and client navigation", async (t) => {
    const { page, target, show } = await fixture(t, mobile);
    const events = [];
    await page.exposeFunction("tutorialPressed", (i) => events.push(i));
    await target.evaluate((el, full) => {
      el.disabled = true;
      el.addEventListener("pointerdown", (e) => {
        sessionStorage.setItem("observed", JSON.stringify([e.isTrusted, e.pointerType, window.tutorial.check()]));
      });
      el.onclick = () => {
        if (full) location.assign(new URL("/next", location.origin));
        else history.pushState({}, "", "/next");
      };
    }, mobile);
    const action = mobile ? "tap" : "click";
    const ready = target[action]({ trial: true });
    await target.evaluate((el) => {
      el.disabled = false;
    });
    await ready;
    await show();
    await page.evaluate(() => window.tutorial.arm());
    await target.evaluate((el) => {
      el.style.marginLeft = "100px";
    });
    await validateOverlay(page, {});
    assert.deepEqual(events, []);
    await target[action]();
    await page.waitForURL("**/next");
    assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("observed"))), [
      true,
      mobile ? "touch" : "mouse",
      "dismissed",
    ]);
    assert.deepEqual(events, [1]);
    await page.locator("[popover]").waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(() => !!window.tutorial?.check && window.tutorial.check() === "active"),
      false,
    );
  });
}
test("a failed click cannot create a ripple", async (t) => {
  const { page, target, show } = await fixture(t);
  const events = [];
  await page.exposeFunction("tutorialPressed", (i) => events.push(i));
  await show();
  await page.evaluate(() => window.tutorial.arm());
  await target.evaluate((el) => el.remove());
  await assert.rejects(target.click({ timeout: 250 }));
  assert.deepEqual(events, []);
});
