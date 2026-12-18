import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { legalDraftCreateSchema } from "@/modules/legal/schemas/legal-schemas";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";
import { getPublicLegalDocumentContext } from "@/modules/legal/transport/legal-public-page-context";
import { currentLegalVersionRows } from "../../../tests/support/legal-fixtures";
import { LegalAcceptanceFields } from "./legal-acceptance-fields";
import { LegalDocumentBody } from "./legal-document-body";

vi.mock("@/lib/db/prisma", () => ({
  getPrisma: () => ({ legalDocumentVersion: { findMany: async () => currentLegalVersionRows } }),
}));
vi.mock("@/modules/auth/services/request-application-actor", () => ({ getRequestApplicationActor: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));

afterEach(() => { vi.unstubAllEnvs(); });

describe("marketing offer", () => {
  it.each([undefined, "false", "TRUE", "true"])("renders the server offer for %s", async (value) => {
    vi.stubEnv("FEATURE_MARKETING_CONSENT", value);
    for (const includeConsents of [false, true]) {
      const legal = await getAccountCreationLegalView({ includeConsents });
      if (!legal) throw new Error("Missing required pair");
      const html = renderToStaticMarkup(<LegalAcceptanceFields idPrefix="uat" legal={legal} />);
      expect(html).toContain('name="acceptLegal"');
      expect(html.includes("consent.HEALTH_DATA_DISCLOSURE_CONSENT")).toBe(includeConsents);
      expect(html.includes("marketing-consent")).toBe(includeConsents && value === "true");
      expect(html.includes("consent.MARKETING_CONSENT")).toBe(includeConsents && value === "true");
      expect(html).not.toContain("checked");
    }
  });

  it("returns not found for both public marketing routes by default", async () => {
    vi.stubEnv("FEATURE_MARKETING_CONSENT", undefined);
    await expect(getPublicLegalDocumentContext("marketing-consent")).rejects.toThrow("not found");
    await expect(getPublicLegalDocumentContext("marketing-consent", "placeholder-1")).rejects.toThrow("not found");
  });
});

describe("Thai UAT drafts", () => {
  const register = readFileSync("docs/legal/PLACEHOLDER_REGISTER.md", "utf8");
  it.each([
    ["TERMS", "TERMS_AND_CONDITIONS_TH", "uat-terms-01"],
    ["PRIVACY_POLICY", "PRIVACY_NOTICE_TH", "uat-privacy-01"],
    ["HEALTH_DATA_DISCLOSURE_CONSENT", "HEALTH_DATA_CONSENT_TH", "uat-health-01"],
  ])("accepts and renders the entire %s body", (kind, file, versionLabel) => {
    const body = readFileSync(`docs/legal/drafts/${file}.md`, "utf8").replaceAll("\r\n", "\n");
    const title = body.match(/^# (.+)$/mu)?.[1];
    expect(legalDraftCreateSchema.safeParse({ kind, title, body, versionLabel }).success).toBe(true);
    expect(body.startsWith("เอกสารฉบับร่างสำหรับการทดสอบระบบ (UAT)")).toBe(true);
    expect(body).not.toMatch(/[<>|\x60*\[\]�]|^---|^#{4}|\d{9,}|\S+@\S+/mu);
    const html = renderToStaticMarkup(<LegalDocumentBody body={body} />);
    expect(html).toContain(`>${title}</h2>`);
    expect(html.match(/<h3 /gu)?.length).toBeGreaterThanOrEqual(9);
    expect(html).toContain("<ul ");
    for (const line of body.split("\n").filter(Boolean)) {
      expect(html).toContain(line.replace(/^(?:#{1,3}|-) /u, ""));
    }
    for (const token of body.match(/\{\{[A-Z_]+\}\}/gu) ?? []) {
      expect(register).toContain(`|${token}|`);
    }
  });
});
