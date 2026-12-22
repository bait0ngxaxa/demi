import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

// Account device management (/app/settings/devices) in the mobile layout audit: the real page, Server Actions and
// PostgreSQL rows, with synthetic sessions. Only the provider's logout answer is controlled by the harness.

export const DEVICES_ROUTE = "/app/settings/devices";
export const DEVICES_ROUTES = { PATIENT: ["/app/settings", DEVICES_ROUTE] };
export const DEVICES_VIEWPORTS = [320, 360, 375, 390, 430, 768, 1024, 1440].map((width) => ({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 768,
}));

const PAGE_SIZE = 20;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const DEVICES = {
  windows: { deviceType: "DESKTOP", osName: "Windows", browserName: "Chrome", clientType: "WEB" },
  iphone: { deviceType: "MOBILE", osName: "iOS", browserName: "Safari", clientType: "WEB" },
  line: { deviceType: "MOBILE", osName: "Android", browserName: "Chrome", clientType: "LINE_IN_APP" },
  tablet: { deviceType: "TABLET", osName: "Android", browserName: "Samsung Internet", clientType: "WEB" },
  unknown: { deviceType: "UNKNOWN", osName: "Unknown", browserName: "Unknown", clientType: "UNKNOWN" },
};

async function addSessions(database, userId, devices, now = Date.now()) {
  await database.accountSession.createMany({
    data: devices.map((device, index) => ({
      ...device, userId, hashVersion: 1, sessionHash: randomBytes(32).toString("hex"),
      firstSeenAt: new Date(now - (index + 3) * DAY_MS), lastSeenAt: new Date(now - (index + 1) * 97 * MINUTE_MS),
    })),
  });
}

/** Unrevoked sessions that DEMI has not observed for more than the 90 days of the retention policy (ADR-0042). */
async function addStaleSessions(database, userId, devices, now = Date.now()) {
  await database.accountSession.createMany({
    data: devices.map((device, index) => ({
      ...device, userId, hashVersion: 1, sessionHash: randomBytes(32).toString("hex"),
      firstSeenAt: new Date(now - 400 * DAY_MS), lastSeenAt: new Date(now - (91 + Math.floor(index / 2)) * DAY_MS),
    })),
  });
}

/**
 * Leaves only the audited session, whichever run or fixture step made the others: it is the last one DEMI first saw,
 * and `addSessions` backdates its rows.
 */
async function endOtherSessions(database, userId) {
  const audited = await database.accountSession.findFirstOrThrow({
    where: { userId, revokedAt: null }, orderBy: { firstSeenAt: "desc" }, select: { id: true },
  });
  await database.accountSession.updateMany({
    where: { userId, revokedAt: null, id: { not: audited.id } },
    data: { revokedAt: new Date(), revokeReason: "OTHER_SESSIONS_REVOKED" },
  });
}

/** Buttons and dialogs a thumb has to reach: inside the viewport and at least 44px tall. */
async function assertReachable(page, locator, name) {
  const box = await locator.boundingBox();
  const { width, height } = page.viewportSize();
  assert(box, `${name} is visible`);
  assert(box.height >= 44, `${name} is at least 44px tall`);
  assert(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, `${name} is inside the viewport`);
}

/** The sticky mobile top bar and the bottom tabs must not cover what received focus. */
async function assertFocusedAndUncovered(locator, name) {
  assert(await isFocused(locator), `Focus moves to ${name}`);
  assert(await locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 8, box.top + Math.min(box.height / 2, 24));
    return hit !== null && element.contains(hit);
  }), `${name} is not covered`);
}

/** The bottom sheet slides in; measure and capture it at rest. */
const settled = (dialog) => dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));

const isFocused = (locator) => locator.evaluate((element) => element === document.activeElement);

/**
 * @param {{ database: import("@prisma/client").PrismaClient, userId: string, setProviderLogoutStatus: (status: number) => void,
 *   holdNextProviderLogout: () => { arrived: Promise<void>, release: (status: number) => void },
 *   stepTimeout: number, capture: (state: string, fullPage?: boolean) => Promise<void> }} harness
 */
export async function exerciseAccountDevices(page, { database, userId, setProviderLogoutStatus, holdNextProviderLogout, stepTimeout, capture }) {
  const main = page.locator("#application-main-content");
  const rows = main.getByRole("list", { name: "อุปกรณ์อื่น", exact: true }).getByRole("listitem");
  const signOutOthers = main.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true });
  const dialog = page.locator("dialog[open]");
  const heading = main.getByRole("heading", { name: "อุปกรณ์อื่น", exact: true });
  const reload = () => page.reload({ waitUntil: "networkidle" });
  const staleToggle = main.getByRole("button", { name: /^อุปกรณ์ที่ไม่ได้ใช้งานมานาน/u });
  const staleRows = main.getByRole("list", { name: /^อุปกรณ์ที่ไม่ได้ใช้งานมานาน/u }).getByRole("listitem");
  const emptyList = main.getByText("ไม่มีอุปกรณ์อื่นในรายการ", { exact: true });
  const generation = async () => (await database.user.findUniqueOrThrow({ where: { id: userId }, select: { accountSessionGeneration: true } })).accountSessionGeneration;
  const active = () => database.accountSession.count({ where: { userId, revokedAt: null } });

  // Every wait below is for a route the server has already compiled.
  page.setDefaultTimeout(20_000);
  try {
    await endOtherSessions(database, userId);
    await reload();
    await main.getByText("ไม่มีอุปกรณ์อื่นในรายการ", { exact: true }).waitFor();
    assert.equal(await active(), 1, "Only the audited session is active");
    await capture("current-only");

    // Several devices. The first two phones look exactly alike, observation times included.
    const seededAt = Date.now();
    await addSessions(database, userId, [DEVICES.iphone, DEVICES.line, DEVICES.windows, DEVICES.iphone, DEVICES.tablet, DEVICES.unknown], seededAt);
    await addSessions(database, userId, [DEVICES.iphone], seededAt);
    await reload();
    assert.equal(await rows.count(), 7, "Sessions with identical metadata stay separate");
    const names = await rows.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    assert.equal(new Set(names).size, names.length, "Every sign-out button has its own name");
    await capture("multiple");

    await rows.nth(1).getByRole("button").click();
    await dialog.getByText("iOS · Safari (รายการที่ 2)", { exact: true }).waitFor();
    await dialog.getByText("พบครั้งแรก", { exact: true }).waitFor();
    await settled(dialog);
    await capture("same-looking-dialog", false);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });

    const target = rows.nth(2).getByRole("button");
    await target.click();
    await dialog.getByText("Android · LINE", { exact: true }).waitFor();
    const cancel = dialog.getByRole("button", { name: "ยกเลิก", exact: true });
    const confirm = dialog.getByRole("button", { name: "ออกจากระบบ", exact: true });
    assert(await isFocused(cancel), "The dialog starts on the safe action");
    await settled(dialog);
    await assertReachable(page, cancel, "Cancel");
    await assertReachable(page, confirm, "Confirm");
    await capture("single-dialog", false);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert(await isFocused(target), "Cancelling returns focus to the device's button");
    assert.equal(await active(), 8, "Cancelling signs nothing out");

    // A request that never gets an answer claims nothing and removes nothing.
    const dropActions = (route) => (route.request().method() === "POST" ? route.abort() : route.fallback());
    await page.route(`**${DEVICES_ROUTE}`, dropActions);
    await target.click();
    await confirm.click();
    await main.getByText("การเชื่อมต่อขัดข้อง", { exact: false }).waitFor();
    await dialog.waitFor({ state: "detached" });
    await main.getByText("โหลดรายการล่าสุดไม่ได้", { exact: false }).waitFor();
    assert.equal(await rows.count(), 7, "An unconfirmed request keeps the list");
    await capture("connection-error");
    await page.unroute(`**${DEVICES_ROUTE}`, dropActions);

    await target.click();
    await confirm.click();
    await main.getByText("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว", { exact: true }).waitFor();
    assert.equal(await rows.count(), 6);
    assert.equal(await active(), 7, "Exactly one session is revoked");
    await assertFocusedAndUncovered(heading, "the section heading");
    await capture("single-done");

    // Only devices that were not used for a long time: no empty state, and the group opens by keyboard.
    await endOtherSessions(database, userId);
    const phone = { ...DEVICES.iphone, osName: "Android", browserName: "Chrome" };
    // The first two differ only by device type; their times are equal.
    await addStaleSessions(database, userId, [phone, { ...phone, deviceType: "TABLET" }, DEVICES.unknown]);
    await reload();
    await staleToggle.waitFor();
    assert.equal(await emptyList.count(), 0, "Old devices alone are not an empty list");
    assert.equal(await staleToggle.getAttribute("aria-expanded"), "false");
    assert.equal(await staleRows.count(), 0, "The closed group exposes no control");
    await capture("stale-only");
    await staleToggle.focus();
    await page.keyboard.press("Enter");
    await staleRows.first().waitFor();
    assert.equal(await staleToggle.getAttribute("aria-expanded"), "true");
    const staleNames = await staleRows.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")));
    assert.equal(new Set(staleNames).size, 3, "Devices that differ only by type have their own names");
    assert(staleNames.some((name) => name.includes("Android · Chrome แท็บเล็ต")) && staleNames.some((name) => name.includes("Android · Chrome โทรศัพท์มือถือ")));

    // Recent and old devices together.
    await addSessions(database, userId, [DEVICES.windows, DEVICES.line]);
    await reload();
    assert.equal(await rows.count(), 2);
    await capture("recent-and-stale");
    await staleToggle.click();
    await staleRows.nth(2).waitFor();
    await capture("stale-expanded");
    const tablet = staleRows.getByRole("button", { name: /แท็บเล็ต/u });
    await tablet.scrollIntoViewIfNeeded();
    await tablet.click();
    await dialog.getByText("แท็บเล็ต", { exact: true }).waitFor();
    await settled(dialog);
    await assertReachable(page, dialog.getByRole("button", { name: "ออกจากระบบ", exact: true }), "Confirm for an old device");
    await capture("stale-dialog", false);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await assertFocusedAndUncovered(tablet, "the old device's button");
    await tablet.click();
    await confirm.click();
    await main.getByText("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว", { exact: true }).waitFor();
    assert.equal(await staleRows.count(), 2);
    assert.equal(await active(), 5, "Exactly the chosen old session is revoked");

    // Old devices that only the second page reaches.
    await endOtherSessions(database, userId);
    await addSessions(database, userId, Array.from({ length: PAGE_SIZE }, () => DEVICES.windows));
    await addStaleSessions(database, userId, [phone]);
    await reload();
    assert.equal(await staleToggle.count(), 0);
    await main.getByRole("button", { name: "แสดงเพิ่มเติม", exact: true }).click();
    await staleToggle.waitFor();
    await assertFocusedAndUncovered(staleToggle, "the group that appeared");
    await endOtherSessions(database, userId);

    // More than one page.
    await addSessions(database, userId, Array.from({ length: 27 }, (_, index) => (index % 2 ? DEVICES.windows : DEVICES.iphone)));
    await reload();
    assert.equal(await rows.count(), PAGE_SIZE);
    await main.getByRole("button", { name: "แสดงเพิ่มเติม", exact: true }).click();
    await rows.nth(26).waitFor();
    assert.equal(await rows.count(), 27, "Every session appears once");
    await assertFocusedAndUncovered(rows.nth(PAGE_SIZE), "the first added device");
    await capture("paged");
    // These stay in the closed group while everything is signed out.
    await addStaleSessions(database, userId, [phone, DEVICES.windows]);
    await reload();

    // The provider refuses: DEMI denies the devices, the warning stays and only the person can retry.
    setProviderLogoutStatus(500);
    await signOutOthers.click();
    await settled(dialog);
    const confirmAll = dialog.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true });
    await assertReachable(page, confirmAll, "Confirm all");
    await capture("all-dialog", false);
    await confirmAll.click();
    const warning = main.getByText("ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน", { exact: true });
    await warning.waitFor();
    await main.getByText("ไม่มีอุปกรณ์อื่นในรายการ", { exact: true }).waitFor();
    await assertFocusedAndUncovered(heading, "the section heading");
    assert.equal(await active(), 1, "Only this device keeps its session");
    await capture("partial-viewport", false);
    await capture("partial");
    await main.getByRole("button", { name: "รีเฟรชรายการ", exact: true }).click();
    await main.getByRole("button", { name: "รีเฟรชรายการ", exact: true, disabled: false }).waitFor();
    assert(await warning.isVisible(), "Refreshing the list keeps the warning");

    // The warning is server state: a reload, another page and another tab show it, and none of them signs anything out.
    const requested = await generation();
    await reload();
    await warning.waitFor();
    assert.equal(await warning.count(), 1, "One warning after a reload");
    await capture("partial-after-reload");
    await page.goto(new URL("/app/settings", page.url()).toString(), { waitUntil: "networkidle" });
    await page.goBack({ waitUntil: "networkidle" });
    await warning.waitFor();
    const tab = await page.context().newPage();
    try {
      await tab.goto(page.url(), { waitUntil: "networkidle" });
      await tab.getByText("ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน", { exact: true }).waitFor();
    } finally {
      await tab.close();
    }
    assert.equal(await generation(), requested, "Opening the page never repeats the sign-out");

    setProviderLogoutStatus(204);
    await main.getByRole("button", { name: "ลองอีกครั้ง", exact: true }).click();
    await dialog.getByText("รวมถึงอุปกรณ์ที่เพิ่งเข้าสู่ระบบใหม่", { exact: false }).waitFor();
    await settled(dialog);
    await capture("retry-dialog", false);
    await confirmAll.click();
    await main.getByText("ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว", { exact: false }).waitFor();
    assert.equal(await warning.count(), 0, "A confirmed retry clears the warning");
    assert.equal(await active(), 1);
    await capture("all-done");
    await reload();
    await emptyList.waitFor();
    assert.equal(await warning.count(), 0, "The resolved warning does not come back");

    // Two tabs of the same session: this one's provider answer is still open while the other one's sign-out fails.
    const done = "ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว";
    const second = await page.context().newPage();
    const held = holdNextProviderLogout();
    try {
      await second.goto(page.url(), { waitUntil: "networkidle" });
      await signOutOthers.click();
      await confirmAll.click();
      await held.arrived;
      setProviderLogoutStatus(500);
      await second.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true }).click();
      await second.locator("dialog[open]").getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true }).click();
      await second.getByText("ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน", { exact: true }).waitFor();
      held.release(204);
      await dialog.waitFor({ state: "detached" });
      await warning.waitFor();
      assert.equal(await warning.count(), 1, "The newer unresolved sign-out keeps one warning");
      assert.equal(await main.getByText(done, { exact: false }).count(), 0, "An older confirmation claims no success beside it");
      const boundaries = await database.accountSessionBoundary.findMany({
        where: { userId }, orderBy: { generation: "desc" }, take: 2, select: { providerConfirmedAt: true },
      });
      assert.deepEqual(boundaries.map(({ providerConfirmedAt }) => providerConfirmedAt !== null), [false, true]);
      await capture("concurrent-pending");
    } finally {
      held.release(204);
      setProviderLogoutStatus(204);
      await second.close();
    }
    await main.getByRole("button", { name: "ลองอีกครั้ง", exact: true }).click();
    await confirmAll.click();
    await main.getByText(done, { exact: false }).waitFor();
    assert.equal(await warning.count(), 0);
  } finally {
    page.setDefaultTimeout(stepTimeout);
    await endOtherSessions(database, userId);
  }
}

/**
 * Two tabs of one browser context, so one cookie jar. The first tab keeps a confirmation open while the second signs
 * out and in again: first as another account, then as the same account with a new provider session. The first tab gets
 * no hint of it, so only the server can refuse the stale confirmation.
 *
 * @param {{ base: string, password: string, database: import("@prisma/client").PrismaClient, contextOptions: object,
 *   first: { identity: string, userId: string }, second: { identity: string, userId: string },
 *   renewProviderSession: (account: object) => void, stepTimeout: number,
 *   capture: (page: import("playwright").Page, state: string) => Promise<void> }} harness
 */
export async function exerciseStaleDeviceConfirmation(browser, {
  base, password, database, contextOptions, first, second, renewProviderSession, stepTimeout, capture,
}) {
  const startedAt = new Date();
  const owners = [first.userId, second.userId];
  const context = await browser.newContext(contextOptions);
  context.setDefaultTimeout(stepTimeout);
  const changed = "บัญชีหรือการเข้าสู่ระบบของคุณมีการเปลี่ยนแปลง";
  /** Everything a revocation could change, for both accounts. */
  const state = () => Promise.all([
    database.accountSession.findMany({ where: { userId: { in: owners }, revokedAt: null, lastSeenAt: { lt: startedAt } }, select: { id: true }, orderBy: { id: "asc" }, take: 100 }),
    database.user.findMany({ where: { id: { in: owners } }, select: { id: true, accountSessionGeneration: true }, orderBy: { id: "asc" }, take: 2 }),
    database.accountSessionBoundary.count({ where: { userId: { in: owners } } }),
    database.auditEvent.count({ where: { actorUserId: { in: owners }, action: "OTHER_SESSIONS_REVOKED" } }),
  ]);
  async function signIn(tab, account) {
    renewProviderSession(account);
    await tab.goto(`${base}/login`);
    await tab.locator("#nationalId").fill(account.identity);
    await tab.locator("#password").fill(password);
    await tab.locator('button[type="submit"]').click();
    await tab.waitForURL((url) => url.pathname.startsWith("/app"));
  }
  async function signOut(tab) {
    await tab.goto(`${base}/app/more`, { waitUntil: "networkidle" });
    await tab.getByRole("button", { name: "ออกจากระบบ", exact: true }).filter({ visible: true }).first().click();
    await tab.waitForURL((url) => url.pathname === "/login");
  }

  try {
    await addSessions(database, first.userId, [DEVICES.windows]);
    await addSessions(database, second.userId, [DEVICES.tablet]);
    const stale = await context.newPage();
    // The shell refreshes on focus; correctness must not depend on that.
    await stale.addInitScript(() => {
      for (const [target, event] of [[window, "focus"], [document, "visibilitychange"]]) {
        target.addEventListener(event, (signal) => signal.stopImmediatePropagation(), true);
      }
    });
    const main = stale.locator("#application-main-content");
    const rows = main.getByRole("list", { name: "อุปกรณ์อื่น", exact: true }).getByRole("listitem");
    const dialog = stale.locator("dialog[open]");

    await signIn(stale, first);
    await stale.goto(`${base}${DEVICES_ROUTE}`, { waitUntil: "networkidle" });
    await rows.getByText("Windows · Chrome", { exact: true }).waitFor();
    await main.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true }).click();
    await dialog.waitFor();

    const other = await context.newPage();
    await signOut(other);
    await signIn(other, second);
    let before = await state();
    assert(await dialog.isVisible(), "The first tab does not know about the change");
    await dialog.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true }).click();
    await main.getByText(changed, { exact: false }).waitFor();
    await rows.getByText("Android · Samsung Internet", { exact: true }).waitFor();
    assert.equal(await dialog.count(), 0);
    assert.equal(await rows.getByText("Windows · Chrome", { exact: true }).count(), 0, "The first account's devices are gone");
    assert.deepEqual(await state(), before, "A confirmation made as another account changes nothing");
    await capture(stale, "session-changed");

    // The same account again, with a new session: the row dialog this time.
    await rows.first().getByRole("button").click();
    await dialog.waitFor();
    await signOut(other);
    await signIn(other, second);
    before = await state();
    await dialog.getByRole("button", { name: "ออกจากระบบ", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await main.getByText(changed, { exact: false }).waitFor();
    await rows.getByText("Android · Samsung Internet", { exact: true }).waitFor();
    assert.deepEqual(await state(), before, "A confirmation made before a new sign-in changes nothing");

    // A fresh confirmation in the reloaded tab works.
    await rows.getByText("Android · Samsung Internet", { exact: true }).locator("xpath=ancestor::li").getByRole("button").click();
    await dialog.getByRole("button", { name: "ออกจากระบบ", exact: true }).click();
    await main.getByText("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว", { exact: true }).waitFor();
  } finally {
    await context.close();
    // Only what this exercise created: the audit's own signed-in sessions are older.
    await database.accountSession.updateMany({
      where: { userId: { in: owners }, revokedAt: null, createdAt: { gte: startedAt } },
      data: { revokedAt: new Date(), revokeReason: "OTHER_SESSIONS_REVOKED" },
    });
  }
}
