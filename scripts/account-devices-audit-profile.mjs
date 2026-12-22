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

async function addSessions(database, userId, devices) {
  const now = Date.now();
  await database.accountSession.createMany({
    data: devices.map((device, index) => ({
      ...device, userId, hashVersion: 1, sessionHash: randomBytes(32).toString("hex"),
      firstSeenAt: new Date(now - (index + 3) * DAY_MS), lastSeenAt: new Date(now - (index + 1) * 97 * MINUTE_MS),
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

const isFocused = (locator) => locator.evaluate((element) => element === document.activeElement);

/**
 * @param {{ database: import("@prisma/client").PrismaClient, userId: string, setProviderLogoutStatus: (status: number) => void,
 *   stepTimeout: number, capture: (state: string, fullPage?: boolean) => Promise<void> }} harness
 */
export async function exerciseAccountDevices(page, { database, userId, setProviderLogoutStatus, stepTimeout, capture }) {
  const main = page.locator("#application-main-content");
  const rows = main.getByRole("list", { name: "อุปกรณ์อื่น", exact: true }).getByRole("listitem");
  const signOutOthers = main.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true });
  const dialog = page.locator("dialog[open]");
  const heading = main.getByRole("heading", { name: "อุปกรณ์อื่น", exact: true });
  const reload = () => page.reload({ waitUntil: "networkidle" });
  const active = () => database.accountSession.count({ where: { userId, revokedAt: null } });

  // Every wait below is for a route the server has already compiled.
  page.setDefaultTimeout(20_000);
  try {
    await endOtherSessions(database, userId);
    await reload();
    await main.getByText("ไม่มีอุปกรณ์อื่นในรายการ", { exact: true }).waitFor();
    assert.equal(await active(), 1, "Only the audited session is active");
    await capture("current-only");

    // Several devices, two of them with identical metadata.
    await addSessions(database, userId, [DEVICES.windows, DEVICES.line, DEVICES.iphone, DEVICES.iphone, DEVICES.tablet, DEVICES.unknown]);
    await reload();
    assert.equal(await rows.count(), 6, "Sessions with identical metadata stay separate");
    await capture("multiple");

    const target = rows.nth(1).getByRole("button");
    await target.click();
    await dialog.getByText("Android · LINE", { exact: true }).waitFor();
    const cancel = dialog.getByRole("button", { name: "ยกเลิก", exact: true });
    const confirm = dialog.getByRole("button", { name: "ออกจากระบบ", exact: true });
    assert(await isFocused(cancel), "The dialog starts on the safe action");
    // The bottom sheet slides in; measure and capture it at rest.
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    await assertReachable(page, cancel, "Cancel");
    await assertReachable(page, confirm, "Confirm");
    await capture("single-dialog", false);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert(await isFocused(target), "Cancelling returns focus to the device's button");
    assert.equal(await active(), 7, "Cancelling signs nothing out");

    // A request that never gets an answer claims nothing and removes nothing.
    const dropActions = (route) => (route.request().method() === "POST" ? route.abort() : route.fallback());
    await page.route(`**${DEVICES_ROUTE}`, dropActions);
    await target.click();
    await confirm.click();
    await main.getByText("การเชื่อมต่อขัดข้อง", { exact: false }).waitFor();
    await dialog.waitFor({ state: "detached" });
    await main.getByText("โหลดรายการล่าสุดไม่ได้", { exact: false }).waitFor();
    assert.equal(await rows.count(), 6, "An unconfirmed request keeps the list");
    await capture("connection-error");
    await page.unroute(`**${DEVICES_ROUTE}`, dropActions);

    await target.click();
    await confirm.click();
    await main.getByText("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว", { exact: true }).waitFor();
    assert.equal(await rows.count(), 5);
    assert.equal(await active(), 6, "Exactly one session is revoked");
    await assertFocusedAndUncovered(heading, "the section heading");
    await capture("single-done");

    // More than one page.
    await addSessions(database, userId, Array.from({ length: 21 }, (_, index) => (index % 2 ? DEVICES.windows : DEVICES.iphone)));
    await reload();
    assert.equal(await rows.count(), PAGE_SIZE);
    await main.getByRole("button", { name: "แสดงเพิ่มเติม", exact: true }).click();
    await rows.nth(25).waitFor();
    assert.equal(await rows.count(), 26, "Every session appears once");
    await assertFocusedAndUncovered(rows.nth(PAGE_SIZE), "the first added device");
    await capture("paged");

    // The provider refuses: DEMI denies the devices, the warning stays and only the person can retry.
    setProviderLogoutStatus(500);
    await signOutOthers.click();
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    const confirmAll = dialog.getByRole("button", { name: "ออกจากระบบอุปกรณ์อื่นทั้งหมด", exact: true });
    await assertReachable(page, confirmAll, "Confirm all");
    await capture("all-dialog", false);
    await confirmAll.click();
    const warning = main.getByText("ยังยืนยันการออกจากระบบทั้งหมดไม่ได้", { exact: true });
    await warning.waitFor();
    await main.getByText("ไม่มีอุปกรณ์อื่นในรายการ", { exact: true }).waitFor();
    await assertFocusedAndUncovered(heading, "the section heading");
    assert.equal(await active(), 1, "Only this device keeps its session");
    await capture("partial-viewport", false);
    await capture("partial");
    await main.getByRole("button", { name: "รีเฟรชรายการ", exact: true }).click();
    await main.getByRole("button", { name: "รีเฟรชรายการ", exact: true, disabled: false }).waitFor();
    assert(await warning.isVisible(), "Refreshing the list keeps the warning");

    setProviderLogoutStatus(204);
    await main.getByRole("button", { name: "ลองอีกครั้ง", exact: true }).click();
    await dialog.getByText("รวมถึงอุปกรณ์ที่เพิ่งเข้าสู่ระบบใหม่", { exact: false }).waitFor();
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    await capture("retry-dialog", false);
    await confirmAll.click();
    await main.getByText("ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว", { exact: false }).waitFor();
    assert.equal(await warning.count(), 0, "A confirmed retry clears the warning");
    assert.equal(await active(), 1);
    await capture("all-done");
  } finally {
    page.setDefaultTimeout(stepTimeout);
    await endOtherSessions(database, userId);
  }
}
