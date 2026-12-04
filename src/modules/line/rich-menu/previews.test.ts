import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import "../../../../tests/support/sharp-test-settings";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const previewDirectory = join(dirname(fileURLToPath(import.meta.url)), "../../../../docs/verification/rich-menu-visual-identity");
const expectedContactSheets = [
  { filename: "rich-menu-contact-320.png", width: 1016, height: 1538 },
  { filename: "rich-menu-contact-360.png", width: 1136, height: 1700 },
  { filename: "rich-menu-contact-390.png", width: 1226, height: 1820 },
  { filename: "rich-menu-contact-430.png", width: 1346, height: 1982 },
  { filename: "rich-menu-before-after-320.png", width: 1350, height: 2300 },
  { filename: "rich-menu-before-after-430.png", width: 1790, height: 2966 },
  { filename: "rich-menu-tap-areas-390.png", width: 1226, height: 1820 },
  { filename: "tap-areas-linked_ineligible.png", width: 2500, height: 1686 },
  { filename: "tap-areas-patient_patient_osm_hospital.png", width: 2500, height: 1686 },
  { filename: "thai-glyph-samples.png", width: 1800, height: 6680 },
] as const;

describe("DEMI LINE Rich Menu mobile previews", () => {
  it.each(expectedContactSheets)("ships $filename at its intended dimensions", async ({ filename, width, height }) => {
    const image = await readFile(join(previewDirectory, filename));
    const metadata = await sharp(image).metadata();

    expect(metadata.format).toBe("png");
    expect(metadata.width).toBe(width);
    expect(metadata.height).toBe(height);
  });
});
