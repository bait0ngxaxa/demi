import { mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import { createLineRichMenuAssetManifest } from "./line-rich-menu-asset-manifest";
import { assertBundledLineRichMenuFont } from "./line-rich-menu-font";
import {
  LINE_RICH_MENU_CANVAS,
  getLineRichMenuActionLines,
  getLineRichMenuColors,
  renderThaiTextBuffer,
  type LineRichMenuAssetManifestEntry,
} from "./line-rich-menu-renderer";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUTPUT_DIRECTORY = "docs/verification/rich-menu-visual-identity";
const DEFAULT_INPUT_DIRECTORY = "public/line/rich-menus";
const CONTACT_WIDTHS = [320, 360, 390, 430] as const;
const CONTACT_GUTTER = 14;
const CONTACT_LABEL_HEIGHT = 24;
type ImageOverlay = { input: Buffer; left: number; top: number };

function parseArguments(args: readonly string[]): {
  outputDirectory: string;
  inputDirectory: string;
  beforeDirectory: string | null;
} {
  const outputIndex = args.indexOf("--output");
  const inputIndex = args.indexOf("--input");
  const beforeIndex = args.indexOf("--before");
  const outputDirectory = outputIndex === -1 ? DEFAULT_OUTPUT_DIRECTORY : args[outputIndex + 1];
  const inputDirectory = inputIndex === -1 ? DEFAULT_INPUT_DIRECTORY : args[inputIndex + 1];
  if (!outputDirectory) throw new Error("--output requires a directory path.");
  if (!inputDirectory) throw new Error("--input requires a directory path.");
  const beforeDirectory = beforeIndex === -1 ? null : args[beforeIndex + 1];
  if (beforeDirectory === undefined || beforeDirectory === "") {
    throw new Error("--before requires a baseline PNG directory path.");
  }
  return { outputDirectory, inputDirectory, beforeDirectory };
}

function svgLabel(text: string, width: number, height: number): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><text x="2" y="17" font-family="Arial" font-size="14" font-weight="700" fill="#102620">${text}</text></svg>`,
  );
}

async function addTapAreaOverlay(input: Buffer, menu: LineRichMenuAssetManifestEntry): Promise<Buffer> {
  const { width, height } = LINE_RICH_MENU_CANVAS;
  const outline = menu.actions.map(({ bounds, region }) => {
    const stroke = region === "utility" ? "#4253A4" : "#16755E";
    // The outer edge of the diagnostic stroke coincides with the LINE rectangle.
    return `<rect x="${bounds.x + 5}" y="${bounds.y + 5}" width="${bounds.width - 10}" height="${bounds.height - 10}" fill="none" stroke="${stroke}" stroke-width="10"/>`;
  }).join("");
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${outline}</svg>`);
  return sharp(input).composite([{ input: svg }]).png().toBuffer();
}

async function writeContactSheet(
  manifest: readonly LineRichMenuAssetManifestEntry[],
  inputDirectory: string,
  outputDirectory: string,
  width: number,
  options: { beforeDirectory?: string; markTapAreas?: boolean } = {},
): Promise<void> {
  const { beforeDirectory, markTapAreas = false } = options;
  const columns = beforeDirectory ? 4 : 3;
  const variantsPerRow = beforeDirectory ? 2 : columns;
  const imageHeight = Math.round(width * LINE_RICH_MENU_CANVAS.height / LINE_RICH_MENU_CANVAS.width);
  const tileHeight = CONTACT_LABEL_HEIGHT + imageHeight;
  const rows = Math.ceil(manifest.length / variantsPerRow);
  const composites: ImageOverlay[] = [];

  for (const [index, menu] of manifest.entries()) {
    const column = (index % variantsPerRow) * (beforeDirectory ? 2 : 1);
    const y = CONTACT_GUTTER + Math.floor(index / variantsPerRow) * (tileHeight + CONTACT_GUTTER);
    const panels = beforeDirectory
      ? [{ directory: beforeDirectory, label: menu.key }, { directory: inputDirectory, label: "CONCEPT D" }]
      : [{ directory: inputDirectory, label: menu.key }];
    for (const [panelIndex, panel] of panels.entries()) {
      const x = CONTACT_GUTTER + (column + panelIndex) * (width + CONTACT_GUTTER);
      const input = await readFile(resolve(panel.directory, menu.assetFile));
      const annotated = markTapAreas ? await addTapAreaOverlay(input, menu) : input;
      const { data, info } = await sharp(annotated)
        .resize({ width, kernel: "lanczos3" })
        .png()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== width || info.height !== imageHeight) {
        throw new Error(`${menu.assetFile} did not resize to the expected ${width}px mobile preview.`);
      }
      composites.push({ input: svgLabel(panel.label, width, CONTACT_LABEL_HEIGHT), left: x, top: y });
      composites.push({ input: data, left: x, top: y + CONTACT_LABEL_HEIGHT });
    }
  }

  const sheetWidth = columns * width + (columns + 1) * CONTACT_GUTTER;
  const sheetHeight = rows * tileHeight + (rows + 1) * CONTACT_GUTTER;
  const suffix = beforeDirectory ? "before-after" : markTapAreas ? "tap-areas" : "contact";
  await sharp({
    create: {
      width: sheetWidth,
      height: sheetHeight,
      channels: 3,
      background: "#EEF2F0",
    },
  })
    .composite(composites)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(resolve(outputDirectory, `rich-menu-${suffix}-${width}.png`));
}

async function writeThaiGlyphProof(
  manifest: readonly LineRichMenuAssetManifestEntry[],
  outputDirectory: string,
): Promise<void> {
  const samples = [...new Set(manifest.flatMap((menu) => [
    ...menu.actions.map(({ label }) => label),
    ...(menu.status ? [menu.status.label] : []),
  ]))];
  const proofWidth = 1800;
  const headerHeight = 80;
  const rowHeight = 440;
  const proofHeight = headerHeight + samples.length * rowHeight;
  const colors = getLineRichMenuColors();
  const composites: ImageOverlay[] = [];

  for (const [index, label] of samples.entries()) {
    const lines = getLineRichMenuActionLines(label);
    const image = await renderThaiTextBuffer(lines.join("\n"), {
      fontSize: 140,
      weight: "Bold",
      color: colors.brand,
    });
    const metadata = await sharp(image).metadata();
    if (metadata.width === undefined || metadata.height === undefined ||
      metadata.width > proofWidth - 120 || metadata.height > rowHeight - 36) {
      throw new Error(
        `Thai glyph proof text ${label} measures ${metadata.width}×${metadata.height}px; row text area is ${proofWidth - 120}×${rowHeight - 36}px.`,
      );
    }
    composites.push({
      input: image,
      left: Math.round((proofWidth - metadata.width) / 2),
      top: headerHeight + index * rowHeight + Math.round((rowHeight - metadata.height) / 2),
    });
  }

  const rowSvg = samples.map((_, index) => {
    const y = headerHeight + index * rowHeight;
    const fill = index % 2 === 0 ? colors.surface : colors.brandSoft;
    return `<rect x="0" y="${y}" width="${proofWidth}" height="${rowHeight}" fill="${fill}"/><path d="M0 ${y}H${proofWidth}" stroke="#D5E0DC" stroke-width="2"/>`;
  }).join("");
  const background = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${proofWidth}" height="${proofHeight}"><rect width="100%" height="100%" fill="${colors.canvas}"/><rect width="${proofWidth}" height="${headerHeight}" fill="${colors.brand}"/><text x="40" y="52" font-family="Arial" font-size="30" font-weight="700" fill="#FFFFFF">DEMI · THAI GLYPH SAMPLES</text>${rowSvg}</svg>`,
  );

  await sharp(background)
    .composite(composites)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(resolve(outputDirectory, "thai-glyph-samples.png"));
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  const outputDirectory = resolve(REPOSITORY_ROOT, options.outputDirectory);
  const inputDirectory = resolve(REPOSITORY_ROOT, options.inputDirectory);
  const manifest = createLineRichMenuAssetManifest();
  if (manifest.length !== 18) throw new Error(`Expected 18 menu variants; found ${manifest.length}.`);
  assertBundledLineRichMenuFont();
  if (!sharp.versions.pango || !sharp.versions.harfbuzz) {
    throw new Error("Rich Menu previews require Sharp with Pango and HarfBuzz support.");
  }

  await mkdir(outputDirectory, { recursive: true });
  for (const width of CONTACT_WIDTHS) await writeContactSheet(manifest, inputDirectory, outputDirectory, width);
  await writeContactSheet(manifest, inputDirectory, outputDirectory, 390, { markTapAreas: true });
  for (const key of ["LINKED_INELIGIBLE", "PATIENT_PATIENT_OSM_HOSPITAL"]) {
    const menu = manifest.find((entry) => entry.key === key);
    if (!menu) throw new Error(`Expected a Rich Menu variant for overlay: ${key}`);
    const input = await readFile(resolve(inputDirectory, menu.assetFile));
    await sharp(await addTapAreaOverlay(input, menu))
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toFile(resolve(outputDirectory, `tap-areas-${menu.assetFile}`));
  }
  if (options.beforeDirectory) {
    const beforeDirectory = resolve(REPOSITORY_ROOT, options.beforeDirectory);
    for (const width of [320, 430]) {
      await writeContactSheet(manifest, inputDirectory, outputDirectory, width, { beforeDirectory });
    }
  }
  await writeThaiGlyphProof(manifest, outputDirectory);
  process.stdout.write(`Generated 18-menu contact sheets at ${CONTACT_WIDTHS.join(", ")}px, tap overlays and Thai glyph samples in ${outputDirectory}.\n`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`Rich Menu preview generation failed: ${message}\n`);
  process.exitCode = 1;
});
