import { readFile } from "node:fs/promises";

import sharp from "sharp";

import { COMPACT_ARTWORK_KEYS, getCompactArtwork } from "../src/lib/artwork/compact-registry";
import { getArtwork } from "../src/lib/artwork/registry";

/** Display sizes checked for every compact drawing (Phase VI.8): 20 and 24 px navigation, 26 px tabs, 32 px intrinsic. */
export const COMPACT_SHEET_SIZES = [20, 24, 26, 32] as const;

/** Backgrounds a compact drawing is shown on: the sidebar and mobile active fill (#dceee9), and a white surface. */
export const COMPACT_SHEET_BACKGROUNDS = ["#dceee9", "#ffffff"] as const;

export const COMPACT_SHEET_LAYOUT = Object.freeze({ columns: 2, cellWidth: 486, cellHeight: 112, canonicalX: 18, canonicalY: 36, canonicalSize: 56 });

/** x of each size sample within a cell for background `b` (0 or 1). */
export function compactSampleX(sizeIndex: number, backgroundIndex: number): number {
  return 112 + backgroundIndex * 184 + sizeIndex * 44;
}

/** One row per compact identity: the canonical drawing at 56 px, then the compact drawing at each size on each background. */
export async function renderCompactArtworkContactSheet(): Promise<Buffer> {
  const { columns, cellWidth, cellHeight, canonicalX, canonicalY, canonicalSize } = COMPACT_SHEET_LAYOUT;
  const width = columns * cellWidth;
  const height = Math.ceil(COMPACT_ARTWORK_KEYS.length / columns) * cellHeight;
  const cells = await Promise.all(COMPACT_ARTWORK_KEYS.map(async (key, index) => {
    const left = (index % columns) * cellWidth;
    const top = Math.floor(index / columns) * cellHeight;
    const compact = await readFile(new URL(`../public${getCompactArtwork(key).path}`, import.meta.url));
    const canonical = await readFile(new URL(`../public${getArtwork(key).path}`, import.meta.url));
    const swatches = COMPACT_SHEET_BACKGROUNDS.map((fill, b) =>
      `<rect x="${compactSampleX(0, b) - 8}" y="34" width="176" height="60" rx="8" fill="${fill}" stroke="#d5e0dc"/>`).join("");
    const labels = COMPACT_SHEET_BACKGROUNDS.flatMap((_, b) => COMPACT_SHEET_SIZES.map((size, s) =>
      `<text x="${compactSampleX(s, b) + 16}" y="106">${size}</text>`)).join("");
    const label = `<svg xmlns="http://www.w3.org/2000/svg" width="${cellWidth}" height="${cellHeight}">
      <rect x="4" y="4" width="${cellWidth - 8}" height="${cellHeight - 8}" rx="10" fill="#ffffff" stroke="#d5e0dc"/>
      <text x="16" y="25" fill="#102620" font-family="monospace" font-size="12">${key}</text>
      ${swatches}
      <g fill="#536b64" font-family="monospace" font-size="10" text-anchor="middle">${labels}</g>
    </svg>`;
    const samples = await Promise.all(COMPACT_SHEET_BACKGROUNDS.flatMap((_, b) => COMPACT_SHEET_SIZES.map(async (size, s) => ({
      input: await sharp(compact, { failOn: "warning", density: 72 * (size / 32) * 4 }).resize(size, size).png().toBuffer(),
      left: left + compactSampleX(s, b) + Math.round((32 - size) / 2),
      top: top + 48 + Math.round((32 - size) / 2),
    }))));
    return [
      { input: Buffer.from(label), left, top },
      { input: await sharp(canonical, { failOn: "warning" }).resize(canonicalSize, canonicalSize).png().toBuffer(), left: left + canonicalX, top: top + canonicalY },
      ...samples,
    ];
  }));
  return sharp({ create: { width, height, channels: 3, background: "#f3f7f5" } })
    .composite(cells.flat())
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}
