import "../../../tests/support/sharp-test-settings";
import sharp from "sharp";
import { expect, it } from "vitest";

import { COMPACT_ARTWORK_KEYS } from "./compact-registry";
import {
  COMPACT_SHEET_BACKGROUNDS, COMPACT_SHEET_LAYOUT, COMPACT_SHEET_SIZES, compactSampleX, renderCompactArtworkContactSheet,
} from "../../../scripts/compact-artwork-contact-sheet";

it("renders a reproducible compact sheet with every variant at 20, 24, 26 and 32 px on both backgrounds", async () => {
  expect(COMPACT_SHEET_SIZES).toEqual([20, 24, 26, 32]);
  const png = await renderCompactArtworkContactSheet();
  expect(await renderCompactArtworkContactSheet()).toEqual(png);
  const { columns, cellWidth, cellHeight } = COMPACT_SHEET_LAYOUT;
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: columns * cellWidth, height: Math.ceil(COMPACT_ARTWORK_KEYS.length / columns) * cellHeight, channels: 3 });
  COMPACT_ARTWORK_KEYS.forEach((key, index) => {
    const left = (index % columns) * cellWidth;
    const top = Math.floor(index / columns) * cellHeight;
    COMPACT_SHEET_BACKGROUNDS.forEach((_, b) => COMPACT_SHEET_SIZES.forEach((size, s) => {
      const x = left + compactSampleX(s, b) + Math.round((32 - size) / 2);
      const y = top + 48 + Math.round((32 - size) / 2);
      let dark = 0;
      for (let row = y; row < y + size; row += 1) {
        for (let column = x; column < x + size; column += 1) {
          if ((data[(row * info.width + column) * info.channels + 1] ?? 255) < 150) dark += 1;
        }
      }
      expect(dark, `${key} at ${size}px on background ${b}`).toBeGreaterThan(size);
    }));
  });
}, 20_000);
