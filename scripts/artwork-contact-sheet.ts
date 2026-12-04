import { readFile } from "node:fs/promises";

import sharp from "sharp";

import { ARTWORK_KEYS, ARTWORK_SIZE, getArtwork } from "../src/lib/artwork/registry";

export async function renderArtworkContactSheet(): Promise<Buffer> {
  const columns = 3;
  const cellWidth = 324;
  const cellHeight = 188;
  const width = columns * cellWidth;
  const height = Math.ceil(ARTWORK_KEYS.length / columns) * cellHeight;
  const cells = await Promise.all(ARTWORK_KEYS.map(async (key, index) => {
    const { path } = getArtwork(key);
    const source = await readFile(new URL(`../public${path}`, import.meta.url));
    const left = (index % columns) * cellWidth;
    const top = Math.floor(index / columns) * cellHeight;
    const label = `<svg xmlns="http://www.w3.org/2000/svg" width="${cellWidth}" height="${cellHeight}">
      <rect x="6" y="6" width="312" height="176" rx="12" fill="#ffffff" stroke="#d5e0dc"/>
      <text x="19" y="29" fill="#102620" font-family="monospace" font-size="13">${key}</text>
      <path d="M173 49v115" stroke="#d5e0dc"/>
      <g fill="#536b64" font-family="monospace" font-size="11" text-anchor="middle">
        <text x="86" y="171">128 px</text>
        <text x="212" y="99">32 px</text>
        <text x="278" y="99">40 px</text>
        <text x="212" y="170">48 px</text>
        <text x="278" y="170">56 px</text>
      </g>
    </svg>`;
    const placements = [
      { size: ARTWORK_SIZE, x: 22, y: 43 },
      { size: 32, x: 196, y: 53 },
      { size: 40, x: 258, y: 49 },
      { size: 48, x: 188, y: 109 },
      { size: 56, x: 250, y: 105 },
    ];
    // Secondary raster sizes keep the 128 px original visible alongside actual Home scales.
    const artwork = await Promise.all(placements.map(async ({ size, x, y }) => ({
      input: await sharp(source, { failOn: "warning" }).resize(size, size).png().toBuffer(),
      left: left + x, top: top + y,
    })));
    return [{ input: Buffer.from(label), left, top }, ...artwork];
  }));
  return sharp({ create: { width, height, channels: 3, background: "#f3f7f5" } })
    .composite(cells.flat())
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
}
