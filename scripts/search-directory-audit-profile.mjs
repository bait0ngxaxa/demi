import assert from "node:assert/strict";

export const SEARCH_DIRECTORY_ROUTES = {
  OWNER: ["/app/patients", "/app/users", "/app/appointments/new"],
  OSM: ["/app/patients/assigned"],
  NETWORK_OWNER: ["/app/patients"],
};

export const SEARCH_DIRECTORY_VIEWPORTS = [320, 360, 390, 430, 768, 1024, 1280, 1440, 1920].map((width) => ({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 768,
}));

function searchForm(page) {
  return page.getByRole("form", { name: /^ค้นหา/ });
}

export async function assertSearchDirectoryLayout(page) {
  const form = searchForm(page);
  const searchbox = form.getByRole("searchbox");
  await searchbox.waitFor();
  const submit = form.getByRole("button", { name: "ค้นหา", exact: true });
  const [input, button] = await Promise.all([searchbox.boundingBox(), submit.boundingBox()]);
  assert(input && button, "Primary search and submit are visible");
  assert(input.height >= 48 && button.height >= 48, "Search and submit have 48px targets");
  assert(input.width > button.width, "Search receives more space than submit");
  assert(Math.abs(input.y + input.height / 2 - button.y - button.height / 2) < 1, "Search and submit share a row");
  assert(input.x + input.width <= button.x && button.x + button.width <= page.viewportSize().width, "Search and submit fit without overlap");
  const labels = await searchbox.evaluate((field) => [...field.labels].map((label) => label.textContent.trim()));
  assert(labels.some(Boolean), "Search label is programmatically associated");
}

function focusIsOn(locator) {
  return locator.evaluate((element) => element === document.activeElement);
}

export async function exercisePatientDirectorySearch(page, capture) {
  const form = searchForm(page);
  const input = form.getByRole("searchbox");
  const name = form.getByRole("radio", { name: "ค้นหาด้วยชื่อ" });
  const hn = form.getByRole("radio", { name: "ค้นหาด้วย HN" });
  const toggle = page.getByRole("button", { name: /^ตัวกรอง/ });
  const count = page.getByRole("status").filter({ hasText: /^พบ \d+ รายการ/ });
  const patients = page.getByRole("list", { name: "รายชื่อผู้ป่วย", exact: true });
  const hospitalNumber = (await patients.getByRole("link").first().locator("dd").first().textContent()).trim();
  const originalLocation = page.url();
  const searchDraft = page.getByText("ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า", { exact: false });
  const newSearchDraft = page.getByText("กดค้นหาเพื่อใช้เงื่อนไขใหม่", { exact: true });
  const filterDraft = page.getByText("ยังไม่ได้ใช้ตัวกรอง", { exact: true });
  const clearAll = page.getByRole("link", { name: "ล้างทั้งหมด", exact: true });
  const filters = page.getByRole("form", { name: "ตัวกรองรายชื่อผู้ป่วย" });
  const registration = filters.getByLabel("ลงทะเบียนด้วยตนเอง");

  assert(await name.isChecked(), "Default mode is NAME");
  assert.equal(await input.getAttribute("maxlength"), "120");
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await name.press("ArrowRight");
  assert(await hn.isChecked(), "Arrow keys change the native radio selection");
  await newSearchDraft.waitFor();
  assert.equal(page.url(), originalLocation, "Changing mode does not navigate");
  assert.equal(await input.getAttribute("maxlength"), "64");
  assert.equal(await input.getAttribute("placeholder"), "เช่น HN-001");
  await form.getByRole("searchbox", { name: "HN", exact: true }).waitFor();
  await input.fill(hospitalNumber);
  await input.press("Enter");
  await page.waitForURL((url) => url.searchParams.get("value") === hospitalNumber && url.searchParams.get("lookupType") === "HOSPITAL_NUMBER");
  await count.filter({ hasText: /^พบ 1 รายการ$/ }).waitFor();
  await capture("hn");
  const appliedLocation = page.url();
  await input.fill("HN-SYNTHETIC-MISSING");
  await searchDraft.waitFor();
  assert.equal(page.url(), appliedLocation, "Editing an applied HN leaves the results in place");
  await count.filter({ hasText: /^พบ 1 รายการ$/ }).waitFor();
  await capture("search-draft");
  await input.fill(hospitalNumber);
  await searchDraft.waitFor({ state: "hidden" });
  await input.fill(`  ${hospitalNumber}  `);
  const normalizedNavigation = page.waitForURL((url) => url.href !== appliedLocation && url.searchParams.get("value")?.trim() === hospitalNumber);
  await input.press("Enter");
  await normalizedNavigation;
  await page.waitForFunction((expected) => document.querySelector('form[aria-label="ค้นหาผู้ป่วย"] input[type="search"]').value === expected, hospitalNumber);
  await searchDraft.waitFor({ state: "hidden" });

  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await registration.selectOption("SELF_REGISTERED");
  await filterDraft.waitFor();
  await capture("filters-expanded");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await filterDraft.waitFor();
  await capture("filters-draft-collapsed");

  await input.fill("HN-SYNTHETIC-MISSING");
  await input.press("Enter");
  await page.getByText("ไม่พบผู้ป่วยตามคำค้นหา", { exact: true }).waitFor();
  assert.notEqual(new URL(page.url()).searchParams.get("selfRegistration"), "SELF_REGISTERED");
  await filterDraft.waitFor();
  await input.fill(hospitalNumber);
  await input.press("Enter");
  await count.filter({ hasText: /^พบ 1 รายการ$/ }).waitFor();

  await toggle.click();
  assert.equal(await registration.inputValue(), "SELF_REGISTERED", "Search submission preserves an unrelated filter draft");
  await name.press("Space");
  await input.fill("ร่างที่ยังไม่ได้ส่ง");
  await filters.getByRole("button", { name: "ใช้ตัวกรอง" }).click();
  await page.waitForURL((url) => url.searchParams.get("selfRegistration") === "SELF_REGISTERED" && url.searchParams.get("value") === hospitalNumber);
  await page.getByText("ไม่พบผู้ป่วยตามเงื่อนไขที่เลือก", { exact: true }).waitFor();
  assert.equal(new URL(page.url()).searchParams.has("page"), false);
  assert.equal(await input.inputValue(), "ร่างที่ยังไม่ได้ส่ง", "Applying filters preserves an unrelated search draft");
  await searchDraft.waitFor();
  await filterDraft.waitFor({ state: "hidden" });
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await page.getByRole("link", { name: "เอาตัวกรอง ลงทะเบียนเองแล้ว ออก" }).waitFor();
  await capture("filters-applied");

  await hn.press("Space");
  assert.equal(await input.inputValue(), hospitalNumber);
  await input.press("Escape");
  await page.waitForURL((url) => !url.searchParams.get("value") && url.searchParams.get("selfRegistration") === "SELF_REGISTERED");
  await page.getByText("ไม่พบผู้ป่วยตามตัวกรอง", { exact: true }).waitFor();
  assert(await focusIsOn(input), "Clearing returns focus to the search field");
  await capture("filter-empty");

  await input.fill("ร่างที่จะถูกคืนค่า");
  await newSearchDraft.waitFor();
  await page.goBack();
  await page.getByText("ไม่พบผู้ป่วยตามเงื่อนไขที่เลือก", { exact: true }).waitFor();
  assert.equal(await input.inputValue(), hospitalNumber, "Back restores the applied search");
  await page.goForward();
  await page.getByText("ไม่พบผู้ป่วยตามตัวกรอง", { exact: true }).waitFor();
  assert.equal(await input.inputValue(), "", "Forward restores the cleared search");
  await page.getByRole("link", { name: "ล้างตัวกรอง", exact: true }).click();
  await count.filter({ hasText: /^พบ [1-9]/ }).waitFor();
  assert(await focusIsOn(toggle), "Clearing filters returns focus to the disclosure");

  await input.fill(hospitalNumber);
  await input.press("Enter");
  await count.filter({ hasText: /^พบ 1 รายการ$/ }).waitFor();
  const hospitalId = new URL(page.url()).searchParams.get("hospitalId");
  await input.fill("HN-DRAFT");
  await toggle.click();
  await registration.selectOption("SELF_REGISTERED");
  await clearAll.click();
  await page.waitForURL((url) => url.searchParams.get("lookupType") === "NAME" && !url.searchParams.has("value"));
  await page.getByRole("radio", { name: "ค้นหาด้วยชื่อ", checked: true }).waitFor();
  assert.equal(await input.inputValue(), "");
  assert.equal(new URL(page.url()).searchParams.get("hospitalId"), hospitalId);
  assert.equal(await registration.inputValue(), "ALL");
  assert(await focusIsOn(toggle), "Clear All returns focus to the filter disclosure");

  const clearedLocation = page.url();
  await hn.press("Space");
  await input.fill("HN-DRAFT-ONLY");
  await registration.selectOption("SELF_REGISTERED");
  await newSearchDraft.waitFor();
  await filterDraft.waitFor();
  await clearAll.click();
  await newSearchDraft.waitFor({ state: "hidden" });
  await filterDraft.waitFor({ state: "hidden" });
  assert.equal(page.url(), clearedLocation, "Clear All also reconciles drafts when the URL stays the same");
  assert(await name.isChecked(), "Clear All resets an unapplied lookup mode");
  assert.equal(await input.inputValue(), "");
  assert.equal(await registration.inputValue(), "ALL");
  assert(await focusIsOn(toggle), "Same-URL reset keeps predictable keyboard focus");
  await capture("drafts-cleared");
}

export async function exerciseNetworkDirectoryScope(page) {
  const form = searchForm(page);
  const input = form.getByRole("searchbox");
  await form.getByRole("radio", { name: "ค้นหาด้วย HN" }).press("Space");
  await input.fill("HN-SYNTHETIC-MISSING");
  await input.press("Enter");
  await page.getByText("ไม่พบผู้ป่วยตามคำค้นหา", { exact: true }).waitFor();
  const toggle = page.getByRole("button", { name: /^ตัวกรอง/ });
  await toggle.click();
  await page.getByRole("combobox", { name: "สถานะผู้ป่วย", exact: true }).selectOption("RISK");
  await page.getByText("ยังไม่ได้ใช้ตัวกรอง", { exact: true }).waitFor();
  await input.fill("HN-UNAPPLIED");
  const scope = page.getByRole("region", { name: "โรงพยาบาลที่ดำเนินการ" });
  const selector = scope.getByRole("combobox", { name: "เลือกโรงพยาบาล" });
  const original = await selector.inputValue();
  const child = await selector.locator("option").filter({ hasText: /ลูกข่าย · ดูอย่างเดียว/ }).first().getAttribute("value");
  assert(child && child !== original, "The fixture offers an authorized read-only child");
  await selector.selectOption(child);
  assert.equal(new URL(page.url()).searchParams.get("hospitalId"), original, "A scope draft leaves the current Hospital in effect");
  await scope.getByRole("button", { name: "เปลี่ยนโรงพยาบาล", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("hospitalId") === child);
  await scope.getByText("ดูอย่างเดียว", { exact: true }).waitFor();
  await scope.getByText(/การเปิดดูถูกบันทึก/).waitFor();
  assert.equal(await input.inputValue(), "", "An exact HN is not carried into the other Hospital");
  assert.equal(new URL(page.url()).searchParams.has("lookupType"), false);
  await page.getByText("ยังไม่ได้ใช้ตัวกรอง", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
}
