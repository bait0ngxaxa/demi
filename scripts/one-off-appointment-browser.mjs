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

async function assertAppointmentOnly(page) {
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "กลับไปรายการนัดหมาย", exact: true }).waitFor();
  for (const name of [
    "ส่งคำขอยกเลิกแทนผู้ป่วย", "ยกเลิกนัดหมาย", "ทำเครื่องหมายว่าเสร็จสิ้น",
    "ทำเครื่องหมายว่าไม่มาตามนัด", "อนุมัติและยกเลิกนัด", "ปฏิเสธคำขอ", "ปฏิเสธคำขอพร้อมเหตุผล",
  ]) {
    assert.equal(await main.getByRole("button", { name, exact: true, includeHidden: true }).count(), 0, name);
  }
  for (const name of ["เลื่อนนัดหมาย", "อนุมัติโดยแก้ไขวันเวลานัดหมาย"]) {
    assert.equal(await main.getByRole("link", { name, exact: true, includeHidden: true }).count(), 0, name);
  }
  assert.equal(await main.getByText("การส่งคำขอไม่ได้ยกเลิกนัดทันที").count(), 0);
  // Patient, edit, program and follow-up destinations all live under the patient route.
  assert.equal(await main.locator('a[href^="/app/patients/"]').count(), 0);
}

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
          await assertAppointmentOnly(page);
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
          await page.reload();
          await button(operations.coordinate[0]).waitFor();
          await assertAppointmentOnly(page);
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
