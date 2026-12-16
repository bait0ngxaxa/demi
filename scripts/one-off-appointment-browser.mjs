import assert from "node:assert/strict";
import { runBrowserHarness } from "./mobile-layout-audit.mjs";
import { prepareVisit, reason } from "./tutorials/fixtures/visits.mjs";
import { nextWeek } from "./tutorials/recorder.mjs";
import { profiles } from "./tutorials/scenario-schema.mjs";

const operations = {
  accept: ["ตอบรับนัดหมาย", "อสม. ตอบรับนัดหมายแล้ว"],
  acknowledge: ["บันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว", "บันทึกการรับทราบแทนผู้ป่วยแล้ว"],
  coordinate: ["บันทึกว่าประสานงานแล้ว", "บันทึกเวลาและผู้ประสานงานแล้ว"],
  request: ["ขอเลื่อนนัด", "รอพิจารณา"],
};

let operation;
await runBrowserHarness({
  role: "OSM", stage: "visit", trace: {},
  async verifyFixture(db, fixture) {
    const account = fixture.accounts.find(candidate => candidate.role === "OSM");
    const actor = await db.user.findUniqueOrThrow({
      where: { authSubject: account.authSubject, status: "ACTIVE" }, select: { id: true },
    });
    return prepareVisit({ db, actor, fixture }, true, operation);
  },
  async record(_, fresh) {
    for (const [device, viewport] of Object.entries(profiles)) {
      for (operation of Object.keys(operations)) {
        const { browser, base, storageState, resolveRoute, verifyOutcome } = await fresh();
        const mobile = device === "mobile";
        const context = await browser.newContext({ storageState, viewport, isMobile: mobile, hasTouch: mobile });
        try {
          const page = await context.newPage();
          const button = name => page.getByRole("button", { name, exact: true });
          const path = resolveRoute("/app/patients/[rel]/appointments/[aid]");
          await page.goto(base + "/app/appointments");
          await page.locator(`a[href="${path}"]:visible`).first().click();
          await page.waitForURL(base + path);
          for (const [label] of Object.values(operations)) await button(label).waitFor();
          const back = page.getByRole("link", { name: "กลับไปรายการนัดหมาย", exact: true });
          assert.equal(await back.getAttribute("href"), "/app/appointments");
          assert.equal(await page.locator('main a[href^="/app/patients/"]').count(), 0);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
          const [label, result] = operations[operation];
          await button(label).click();
          const schedule = nextWeek(Date.now());
          if (operation === "accept") await button("ยืนยันตอบรับ").click();
          if (operation === "request") {
            await page.getByLabel("ตัวเลือก 1 (จำเป็น)").fill(schedule);
            await page.getByLabel("เหตุผลที่ขอเลื่อนนัด").fill(reason);
            await button("ส่งคำขอเลื่อนนัด").click();
          }
          await page.getByText(result).first().waitFor();
          await verifyOutcome({ schedule });
          await back.click();
          await page.waitForURL(base + "/app/appointments");
          await page.locator(`a[href="${path}"]:visible`).first().waitFor();
          console.log(device, operation, "passed");
        } finally {
          await context.close();
        }
      }
    }
  },
});
