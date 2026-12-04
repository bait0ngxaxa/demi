import "../../../tests/support/sharp-test-settings";
import sharp from "sharp";
import { expect, it } from "vitest";

import { ARTWORK_KEYS } from "./registry";
import { renderArtworkContactSheet } from "../../../scripts/artwork-contact-sheet";

it("renders a reproducible sheet with a full-size and a 32 px drawing for every registry key", async () => {
  const png = await renderArtworkContactSheet();
  expect(await renderArtworkContactSheet()).toEqual(png);
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 972, height: Math.ceil(ARTWORK_KEYS.length / 3) * 188, channels: 3 });
  ARTWORK_KEYS.forEach((key, index) => {
    const left = (index % 3) * 324;
    const top = Math.floor(index / 3) * 188;
    for (const { x, y, size } of [{ x: 22, y: 43, size: 128 }, { x: 196, y: 53, size: 32 }]) {
      let coloredPixels = 0;
      for (let row = top + y; row < top + y + size; row += 1) {
        for (let column = left + x; column < left + x + size; column += 1) {
          if (data[(row * info.width + column) * info.channels] < 230) coloredPixels += 1;
        }
      }
      expect(coloredPixels, `${key} at ${size}px`).toBeGreaterThan(size);
    }
  });
}, 15_000);
