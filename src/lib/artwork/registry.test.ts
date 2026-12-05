import { readdir, readFile } from "node:fs/promises";

import "../../../tests/support/sharp-test-settings";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { ARTWORK_DIRECTORY, ARTWORK_KEYS, ARTWORK_SIZE, getArtwork, type ArtworkKey } from "./registry";

const artworkDirectory = new URL(`../../../public${ARTWORK_DIRECTORY}/`, import.meta.url);
const allowedElements = new Set(["svg", "defs", "linearGradient", "stop", "clipPath", "rect", "path", "circle", "g"]);
const allowedAttributes = new Set([
  "xmlns", "viewBox", "width", "height", "id", "x1", "y1", "x2", "y2", "offset", "stop-color",
  "x", "y", "rx", "cx", "cy", "r", "d", "fill", "stroke", "stroke-width", "stroke-linecap",
  "stroke-linejoin", "transform", "clip-path",
]);

describe("canonical DEMI artwork", () => {
  it("registers all semantic identities and exactly one distinct bundled SVG per identity", async () => {
    expect(ARTWORK_KEYS).toEqual([
      "patient-appointment-consultation", "patient-appointment-history",
      "patient-wellness-recording", "patient-medication-review", "patient-care-guidance",
      "patient-workspace", "osm-community-workspace", "osm-home-visit",
      "osm-workflow-coordination", "hospital-operations", "account-linking",
      "family-care", "hospital-contact", "appointment-create", "hospital-patient-directory",
      "hospital-reporting", "hospital-network-reporting", "hospital-user-permissions",
      "hospital-publishing", "hospital-patient-import",
      "hospital-network-management", "hospital-reading", "workspace-entry",
    ]);
    expect(new Set(ARTWORK_KEYS).size).toBe(ARTWORK_KEYS.length);
    const files = ARTWORK_KEYS.map((key) => {
      const artwork = getArtwork(key);
      expect(artwork).toMatchObject({ key, size: 128 });
      expect(artwork.path).toMatch(/^\/assets\/artwork\/[a-z-]+\.svg$/u);
      return artwork.path.slice(ARTWORK_DIRECTORY.length + 1);
    });
    expect(files.sort()).toEqual((await readdir(artworkDirectory)).sort());
    for (const unknown of ["missing", "constructor", "__proto__"]) {
      expect(() => getArtwork(unknown as ArtworkKey)).toThrow("Unknown DEMI artwork");
    }
  });

  it.each(ARTWORK_KEYS)("validates and rasterizes self-contained geometry for %s", async (key) => {
    const { path } = getArtwork(key);
    const file = path.slice(ARTWORK_DIRECTORY.length + 1);
    const stem = file.slice(0, -4);
    const source = await readFile(new URL(file, artworkDirectory), "utf8");
    const ids: string[] = [];
    const references: string[] = [];
    const parser = new SaxesParser({ xmlns: false, fileName: file });
    parser.on("doctype", () => { throw new Error(`Unexpected XML document type in ${file}`); });
    parser.on("processinginstruction", () => { throw new Error(`Unexpected XML instruction in ${file}`); });
    parser.on("cdata", () => { throw new Error(`Unexpected CDATA in ${file}`); });
    parser.on("text", (value) => expect(value.trim()).toBe(""));
    let firstTag = true;
    parser.on("opentag", ({ name, attributes }) => {
      if (firstTag) {
        expect(name).toBe("svg");
        expect(attributes).toMatchObject({
          xmlns: "http://www.w3.org/2000/svg", viewBox: "0 0 128 128", width: "128", height: "128",
        });
        firstTag = false;
      }
      expect(allowedElements.has(name), name).toBe(true);
      for (const [attribute, value] of Object.entries(attributes)) {
        expect(allowedAttributes.has(attribute), attribute).toBe(true);
        if (attribute === "xmlns") {
          expect(value).toBe("http://www.w3.org/2000/svg");
        } else {
          expect(value).not.toMatch(/[:&\\]/u);
        }
        if (attribute === "id") {
          expect(value.startsWith(`${stem}-`)).toBe(true);
          ids.push(value);
        }
        if (attribute === "fill" || attribute === "stroke" || attribute === "clip-path") {
          if (/^(?:#[a-f0-9]{6}|none)$/iu.test(value)) continue;
          const match = /^url\(#([a-z-]+)\)$/u.exec(value);
          if (!match?.[1]) throw new Error(`Expected local SVG reference in ${file}`);
          references.push(match[1]);
        }
      }
    });
    parser.write(source).close();
    expect(new Set(ids).size).toBe(ids.length);
    expect(references.every((id) => ids.includes(id))).toBe(true);

    const { data, info } = await sharp(Buffer.from(source), { failOn: "warning" })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: ARTWORK_SIZE, height: ARTWORK_SIZE, channels: 4 });
    let paintedPixels = 0;
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        if (data[(y * info.width + x) * info.channels + 3] === 0) continue;
        if (x < 8 || x >= info.width - 8 || y < 8 || y >= info.height - 8) {
          throw new Error(`${file} paints beyond its 8-unit safe area at (${x}, ${y})`);
        }
        paintedPixels += 1;
      }
    }
    expect(paintedPixels).toBeGreaterThan(3_500);
  });
});
