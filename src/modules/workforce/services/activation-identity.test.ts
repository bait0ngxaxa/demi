import { describe, expect, it } from "vitest";

import { hashIdentityReference } from "@/modules/identity/services/identity-service";

import { maskPersonName, maskPersonNameForSelfConfirmation, matchesPersonNationalId } from "./activation-identity";

describe("workforce activation masked name", () => {
  it("keeps at most two leading characters per name part and never the full name", () => {
    expect(maskPersonName("สมชาย", "ใจดี")).toBe("สม*** ใจ***");
    expect(maskPersonName("Somchai", "Jaidee")).toBe("So*** Ja***");
  });

  it("always hides at least one character of short names", () => {
    expect(maskPersonName("ก", "ขค")).toBe("*** ข***");
    expect(maskPersonName("สม", "ใจ")).toBe("ส*** ใ***");
  });

  it("never reveals a whole short or combining-mark name", () => {
    const masked = maskPersonName("เกื้อ", "กูล");

    expect(masked).not.toContain("เกื้อ");
    expect(masked).not.toContain("กูล");
    expect(masked.split(" ")).toHaveLength(2);
    expect(masked.split(" ").every((part) => part.endsWith("***"))).toBe(true);
  });

  it("falls back to a fully masked value for missing names", () => {
    expect(maskPersonName(null, undefined)).toBe("***");
    expect(maskPersonName("  ", "")).toBe("***");
  });
});

describe("self-confirmation name (N-D1)", () => {
  it("shows the given name in full and the family name as its first two graphemes", () => {
    expect(maskPersonNameForSelfConfirmation("สุรชัย", "ทองดี")).toBe("สุรชัย ทอ***");
    expect(maskPersonNameForSelfConfirmation("  สุรชัย  ", "ทองดี")).toBe("สุรชัย ทอ***");
  });

  it("always hides at least one grapheme of the family name", () => {
    expect(maskPersonNameForSelfConfirmation("สมชาย", "ก")).toBe("สมชาย ***");
    expect(maskPersonNameForSelfConfirmation("สมชาย", "ใจ")).toBe("สมชาย ใ***");
  });

  it("keeps Thai combining marks with their base character", () => {
    // ทิพย์ = ทิ · พ · ย์: two graphemes shown, ย์ hidden whole.
    expect(maskPersonNameForSelfConfirmation("สมชาย", "ทิพย์")).toBe("สมชาย ทิพ***");
    expect(maskPersonNameForSelfConfirmation("สมชาย", "กูล")).toBe("สมชาย กู***");
  });

  it("shows only the masked family name without a given name, and *** without either", () => {
    expect(maskPersonNameForSelfConfirmation(null, "ทองดี")).toBe("ทอ***");
    expect(maskPersonNameForSelfConfirmation("  ", "ทองดี")).toBe("ทอ***");
    expect(maskPersonNameForSelfConfirmation("สุรชัย", null)).toBe("สุรชัย");
    expect(maskPersonNameForSelfConfirmation(null, undefined)).toBe("***");
    expect(maskPersonNameForSelfConfirmation(" ", "")).toBe("***");
  });

  it("leaves the staff-facing maskPersonName unchanged (N-D2)", () => {
    expect(maskPersonName("สุรชัย", "ทองดี")).toBe("สุร*** ทอ***");
  });
});

describe("workforce activation national ID match", () => {
  const nationalId = "1000000000009";
  const personHash = hashIdentityReference({ namespace: "thai-national-id", value: nationalId });

  it("accepts the national ID hashed with the identity service", () => {
    expect(matchesPersonNationalId(personHash, nationalId)).toBe(true);
  });

  it("rejects a different national ID and a malformed stored hash", () => {
    expect(matchesPersonNationalId(personHash, "1000000000017")).toBe(false);
    expect(matchesPersonNationalId("short", nationalId)).toBe(false);
    expect(matchesPersonNationalId("", nationalId)).toBe(false);
  });
});
