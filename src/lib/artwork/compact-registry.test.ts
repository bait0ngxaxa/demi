import { readdir, readFile } from "node:fs/promises";

import "../../../tests/support/sharp-test-settings";
import { SaxesParser } from "saxes";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  COMPACT_ARTWORK_DIRECTORY, COMPACT_ARTWORK_KEYS, COMPACT_ARTWORK_SIZE, getCompactArtwork, hasCompactArtwork,
  type CompactArtworkKey,
} from "./compact-registry";
import { ARTWORK_KEYS, getArtwork } from "./registry";

const compactDirectory = new URL(`../../../public${COMPACT_ARTWORK_DIRECTORY}/`, import.meta.url);
const publicFile = (path: string): URL => new URL(`../../../public${path}`, import.meta.url);
// Flat drawings: no gradients, definitions, clipping, text, images, scripts or foreign content.
const allowedElements = new Set(["svg", "rect", "path", "circle", "g"]);
const allowedAttributes = new Set([
  "xmlns", "viewBox", "width", "height", "x", "y", "rx", "cx", "cy", "r", "d", "fill", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin",
]);
const SAFE_AREA = 2;

function parseCompact(file: string, source: string): string[] {
  const colors: string[] = [];
  const parser = new SaxesParser({ xmlns: false, fileName: file });
  parser.on("doctype", () => { throw new Error(`Unexpected XML document type in ${file}`); });
  parser.on("processinginstruction", () => { throw new Error(`Unexpected XML instruction in ${file}`); });
  parser.on("cdata", () => { throw new Error(`Unexpected CDATA in ${file}`); });
  parser.on("comment", () => { throw new Error(`Unexpected comment in ${file}`); });
  parser.on("text", (value) => expect(value.trim()).toBe(""));
  let firstTag = true;
  parser.on("opentag", ({ name, attributes }) => {
    if (firstTag) {
      expect(name).toBe("svg");
      expect(attributes).toEqual({ xmlns: "http://www.w3.org/2000/svg", viewBox: "0 0 32 32", width: "32", height: "32" });
      firstTag = false;
    }
    expect(allowedElements.has(name), `${file}: <${name}>`).toBe(true);
    for (const [attribute, value] of Object.entries(attributes)) {
      expect(allowedAttributes.has(attribute), `${file}: ${attribute}`).toBe(true);
      // Local geometry only: no external or internal references, entities or escapes.
      if (attribute !== "xmlns") expect(value, `${file}: ${attribute}`).not.toMatch(/url|[:&\\]/u);
      if (attribute === "fill" || attribute === "stroke") {
        expect(value, `${file}: ${attribute}`).toMatch(/^(?:#[a-f0-9]{6}|none)$/u);
        if (value !== "none") colors.push(value);
      }
    }
  });
  parser.write(source).close();
  return colors;
}

/** WCAG relative luminance of an sRGB pixel. */
function luminance(r: number, g: number, b: number): number {
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

describe("compact navigation artwork (Phase VI.8)", () => {
  it("registers each variant under an existing canonical identity, with the canonical file name", async () => {
    expect(COMPACT_ARTWORK_KEYS).toEqual([
      "patient-workspace", "patient-appointment-history", "patient-care-guidance", "patient-wellness-recording",
      "patient-medication-review", "family-care", "hospital-contact", "osm-community-workspace",
      "hospital-patient-directory", "osm-workflow-coordination", "appointment-create", "hospital-patient-import",
      "hospital-reporting", "hospital-user-permissions", "hospital-publishing", "hospital-reading",
      "hospital-network-management",
    ]);
    expect(new Set(COMPACT_ARTWORK_KEYS).size).toBe(COMPACT_ARTWORK_KEYS.length);
    const files = COMPACT_ARTWORK_KEYS.map((key) => {
      expect(ARTWORK_KEYS).toContain(key);
      const compact = getCompactArtwork(key);
      expect(compact).toMatchObject({ key, size: COMPACT_ARTWORK_SIZE });
      expect(compact.path.split("/").pop()).toBe(getArtwork(key).path.split("/").pop());
      return compact.path.slice(COMPACT_ARTWORK_DIRECTORY.length + 1);
    });
    expect(files.sort()).toEqual((await readdir(compactDirectory)).sort());
  });

  it("keeps identities without a navigation consumer, and unknown keys, out of the compact set", () => {
    for (const key of ["workspace-entry", "hospital-operations", "account-linking", "hospital-network-reporting", "osm-home-visit"] as const) {
      expect(hasCompactArtwork(key), key).toBe(false);
    }
    for (const unknown of ["missing", "constructor", "__proto__", "workspace-entry"]) {
      expect(() => getCompactArtwork(unknown as CompactArtworkKey)).toThrow("Unknown DEMI compact artwork");
    }
  });

  it.each(COMPACT_ARTWORK_KEYS)("validates, rasterizes and contrasts %s within its safe area", async (key) => {
    const { path } = getCompactArtwork(key);
    const file = path.split("/").pop() ?? "";
    const source = await readFile(publicFile(path), "utf8");
    const colors = parseCompact(file, source);
    // Semantic palette: every colour is taken from the canonical drawing of the same identity.
    const canonical = await readFile(publicFile(getArtwork(key).path), "utf8");
    for (const color of new Set(colors)) expect(canonical, `${file}: ${color}`).toContain(color);

    const { data, info } = await sharp(Buffer.from(source), { failOn: "warning" })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 32, height: 32, channels: 4 });
    let painted = 0;
    const opaque: number[] = [];
    for (let y = 0; y < info.height; y += 1) {
      for (let x = 0; x < info.width; x += 1) {
        const offset = (y * info.width + x) * info.channels;
        if (data[offset + 3] === 0) continue;
        if (x < SAFE_AREA || x >= info.width - SAFE_AREA || y < SAFE_AREA || y >= info.height - SAFE_AREA) {
          throw new Error(`${file} paints beyond its ${SAFE_AREA}-unit safe area at (${x}, ${y})`);
        }
        painted += 1;
        if (data[offset + 3] === 255) opaque.push(luminance(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0));
      }
    }
    // A solid silhouette whose darkest and lightest tenth differ by the WCAG 3:1 non-text contrast, so the semantic
    // marks read against the face. Never an empty or one-tone square.
    expect(painted).toBeGreaterThan(400);
    opaque.sort((left, right) => left - right);
    const darkest = opaque[Math.floor(opaque.length * 0.1)] ?? 1;
    const lightest = opaque[Math.floor(opaque.length * 0.9)] ?? 0;
    expect((lightest + 0.05) / (darkest + 0.05), `${file} contrast`).toBeGreaterThanOrEqual(3);
  });
});
