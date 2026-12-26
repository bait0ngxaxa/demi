import assert from "node:assert/strict";
import { randomInt } from "node:crypto";

// Browser Back while a one-time link is live (DESIGN.md "Credential hand-off"), with the real Next router: jsdom does
// not run it. It creates invitations, so the audit runs it after every route. The link stays in this process: no
// screenshot shows it, and a failure names only the step.

export const CREDENTIAL_HANDOFF_VIEWPORTS = ["390x844", "1280x800"];
/** Its name in summary.json. */
export const CREDENTIAL_HANDOFF_ROUTE = "/app/family (Back during a one-time link)";

/** The last invitation, opened signed out: the form that creates a caregiver account. Its name in summary.json. */
export const NEW_ACCOUNT_ROUTE = "/app/family/invitations (new caregiver account)";
export const NEW_ACCOUNT_SCREENSHOT = "app__family__invitations-new-account.png";

/** Lists the family page at every width: in its own menu on a phone, in the sidebar on a desktop. */
const PREVIOUS_PATH = "/app/more";
const FAMILY_PATH = "/app/family";

function syntheticNationalId() {
  const body = `8${String(randomInt(10 ** 11)).padStart(11, "0")}`;
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (13 - index), 0);
  return `${body}${(11 - (sum % 11)) % 10}`;
}

/**
 * @param {import("playwright").Page} page A signed-in Patient.
 * @returns {Promise<string>} The fragment of the invitation that was handed over, which shares everything on offer.
 */
export async function exerciseCredentialHandoffBack(page, { base }) {
  const dialog = page.locator("dialog[open]");
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const link = dialog.locator("input[readonly]");
  const path = () => new URL(page.url()).pathname;
  let step = "";

  async function createInvitation({ shareEverything = false } = {}) {
    await page.locator("#caregiver-national-id").fill(syntheticNationalId());
    await page.locator("#caregiver-invitation-label").selectOption({ index: 1 });
    if (shareEverything) {
      for (const scope of await page.locator("form:has(#caregiver-national-id) input[type=checkbox]").all()) await scope.check();
    }
    await page.getByRole("button", { name: "สร้างลิงก์คำเชิญ", exact: true }).click();
    await link.waitFor();
    return link.inputValue();
  }
  async function goBackToConfirmation() {
    const url = page.url();
    await page.goBack();
    await button("กลับไปที่ลิงก์").waitFor();
    // A router that followed the event would change the page a moment later.
    await page.waitForTimeout(500);
    assert(await button("กลับไปที่ลิงก์").isVisible() && page.url() === url);
  }

  try {
    step = "open the family page through a link";
    await page.goto(`${base}${PREVIOUS_PATH}`, { waitUntil: "networkidle" });
    await page.locator(`a[href="${FAMILY_PATH}"]:visible`).first().click();
    await page.waitForURL((url) => url.pathname === FAMILY_PATH);

    step = "create an invitation";
    const first = await createInvitation();
    step = "Back asks and keeps the page";
    await goBackToConfirmation();
    step = "return to the same link";
    await button("กลับไปที่ลิงก์").click();
    await link.waitFor();
    assert(await link.inputValue() === first);

    step = "Back again, then close without handing over";
    await goBackToConfirmation();
    await button("ปิดโดยไม่ส่งมอบ").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("ปิดลิงก์โดยยังไม่ได้ส่งมอบ", { exact: true }).waitFor();
    assert(path() === FAMILY_PATH);

    step = "hand over another invitation";
    const handedOver = await createInvitation({ shareEverything: true });
    assert(handedOver !== first);
    await button("ส่งมอบแล้ว").click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText("ส่งมอบลิงก์แล้ว", { exact: true }).waitFor();
    assert(path() === FAMILY_PATH);

    step = "one Back returns to the previous page";
    await page.goBack();
    await page.waitForURL((url) => url.pathname === PREVIOUS_PATH);
    await page.locator("h1:visible").first().waitFor();
    return new URL(handedOver).hash;
  } catch (error) {
    // The original message can quote the page, and with it the link.
    throw new Error(`Credential hand-off: "${step}" failed (${error instanceof Error ? error.name : "unknown error"})`);
  }
}

/** @param {import("playwright").Page} page Signed out. Leaves the page on the form, with the token gone from the address. */
export async function openNewAccountInvitation(page, { base, fragment }) {
  let step = "open the invitation signed out";
  try {
    await page.goto(`${base}/app/family/invitations${fragment}`);
    await page.locator("#caregiver-claim-national-id").waitFor();
    await page.waitForLoadState("networkidle");
    step = "one heading, and no token in the address";
    assert(await page.locator("h1:visible").count() === 1 && new URL(page.url()).hash === "");
  } catch (error) {
    // The original message can quote the address, and with it the token.
    throw new Error(`New caregiver account: "${step}" failed (${error instanceof Error ? error.name : "unknown error"})`);
  }
}
