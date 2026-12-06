import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import "../../../../tests/support/sharp-test-settings";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { createLineRichMenuAssetManifest } from "../../../../scripts/line-rich-menu-asset-manifest";
import {
  getLineRichMenuActionVisual,
  getLineRichMenuIllustrationBuffer,
  type LineRichMenuArtworkKey,
} from "../../../../scripts/line-rich-menu-illustrations";
import { getLineRichMenuActionLines, getLineRichMenuColors, renderLineRichMenuImage } from "../../../../scripts/line-rich-menu-renderer";
import { ARTWORK_KEYS } from "../../../lib/artwork/registry";
import { LINE_RICH_MENU_CATALOG } from "./catalog";
import { getLineMenuLayout } from "./layout";
import linuxImageHashes from "./fixtures/assets-linux.sha256.json";

// Native image rendering can approach the default deadline under suite load.
const ILLUSTRATION_MAPPING_TEST_TIMEOUT_MS = 10_000;

const assetDirectory = join(dirname(fileURLToPath(import.meta.url)), "../../../../public/line/rich-menus");

describe("DEMI LINE Rich Menu PNG assets", () => {
  it("contains exactly one valid, correctly sized asset per catalog variant below 1 MiB", async () => {
    expect(LINE_RICH_MENU_CATALOG).toHaveLength(18);

    const actualFiles = (await readdir(assetDirectory)).filter((file) => file.endsWith(".png")).sort();
    const expectedFiles = LINE_RICH_MENU_CATALOG.map((menu) => menu.assetFile).sort();
    expect(actualFiles).toEqual(expectedFiles);

    for (const assetFile of expectedFiles) {
      const assetPath = join(assetDirectory, assetFile);
      const [image, fileStats] = await Promise.all([readFile(assetPath), stat(assetPath)]);
      const metadata = await sharp(image).metadata();
      expect(metadata.format, assetFile).toBe("png");
      expect(metadata.width, assetFile).toBe(2500);
      expect(metadata.height, assetFile).toBe(1686);
      expect(fileStats.size, assetFile).toBeLessThanOrEqual(1024 * 1024);
    }
  });

  it("uses the same shared bounds for rendered asset actions and LINE tappable areas", () => {
    const manifest = createLineRichMenuAssetManifest();
    expect(manifest).toHaveLength(LINE_RICH_MENU_CATALOG.length);

    for (const menu of LINE_RICH_MENU_CATALOG) {
      const assetMenu = manifest.find((entry) => entry.key === menu.key);
      if (!assetMenu) throw new Error(`Missing asset manifest entry for ${menu.key}.`);
      expect(assetMenu.actions.map((action) => action.bounds)).toEqual(
        getLineMenuLayout(menu).actionAreas.map(({ bounds }) => bounds),
      );
    }
  });

  it("maps catalog actions to canonical, role-aware artwork independent of labels", async () => {
    const expected: Record<string, LineRichMenuArtworkKey> = {
      LINK_ACCOUNT: "account-linking",
      OPEN_PATIENT_APPOINTMENTS: "patient-appointment-history", OPEN_PATIENT_WELLNESS: "patient-wellness-recording",
      OPEN_PATIENT_MEDICATIONS: "patient-medication-review", OPEN_PATIENT_CARE: "patient-care-guidance",
      OPEN_OSM_ASSIGNED_PATIENTS: "osm-community-workspace",
      START_OSM_FOLLOWUP: "osm-home-visit", OPEN_PATIENT_WORKSPACE: "patient-workspace",
      OPEN_WORK_WORKSPACE: "osm-workflow-coordination",
    };
    const roles = { PATIENT: "patient-workspace", OSM: "osm-workflow-coordination", HOSPITAL: "hospital-operations" } as const;
    const seenIllustrations = new Set<LineRichMenuArtworkKey>();
    for (const menu of LINE_RICH_MENU_CATALOG) {
      for (const action of menu.actions) {
        if (action.type === "uri" && action.intent === "MANAGE_ACCOUNT") {
          expect(() => getLineRichMenuActionVisual(menu, action)).toThrow("has no illustration");
          continue;
        }
        const visual = getLineRichMenuActionVisual(menu, { ...action, label: "เปลี่ยนข้อความทดสอบ" });
        const expectedIllustration = action.type === "message" ? "patient-appointment-consultation"
          : action.type === "richmenuswitch" ? roles[action.role]
          : action.intent === "OPEN_WORK_WORKSPACE" && menu.key.startsWith("HOSPITAL_") ? "hospital-operations"
          : expected[action.intent];
        expect(visual.illustration, `${menu.key}: ${action.label}`).toBe(expectedIllustration);
        seenIllustrations.add(visual.illustration);
      }
    }
    expect(seenIllustrations.size).toBe(11);
    for (const illustration of seenIllustrations) {
      const image = await getLineRichMenuIllustrationBuffer(illustration, 243);
      const metadata = await sharp(image).metadata();
      expect(metadata.format).toBe("png");
      expect(metadata.hasAlpha).toBe(true);
      expect(metadata.width).toBe(243);
      expect(metadata.height).toBe(243);
    }
  }, ILLUSTRATION_MAPPING_TEST_TIMEOUT_MS);

  it("rejects artwork requests for an unknown key or Work workspace context", async () => {
    const menu = LINE_RICH_MENU_CATALOG.find(({ key }) => key === "PATIENT_DIRECT");
    if (!menu) throw new Error("Missing Patient menu");
    expect(() => getLineRichMenuActionVisual(menu, {
      type: "uri", intent: "OPEN_WORK_WORKSPACE", label: "งานทั้งหมด",
    })).toThrow("No Work workspace illustration is defined for PATIENT_DIRECT");
    await expect(getLineRichMenuIllustrationBuffer("unknown-artwork" as LineRichMenuArtworkKey, 243))
      .rejects.toThrow("Unknown DEMI artwork");
    const supported = new Set<string>([
      "patient-appointment-consultation", "patient-appointment-history", "patient-wellness-recording",
      "patient-medication-review", "patient-care-guidance", "patient-workspace", "osm-home-visit",
      "osm-community-workspace", "osm-workflow-coordination", "hospital-operations", "account-linking",
    ]);
    for (const key of ARTWORK_KEYS.filter((key) => !supported.has(key))) {
      await expect(getLineRichMenuIllustrationBuffer(key as LineRichMenuArtworkKey, 243))
        .rejects.toThrow(`No Rich Menu illustration is defined for ${key}`);
    }
  });

  it("renders Manage Account only as a settings utility and keeps the ineligible status non-interactive", () => {
    const manifest = createLineRichMenuAssetManifest();
    expect(manifest).toHaveLength(18);
    expect(JSON.stringify(manifest)).not.toContain("account-management");

    for (const menu of manifest) {
      const utilityActions = menu.actions.filter((action) => action.region === "utility");
      const primaryActions = menu.actions.filter((action) => action.region === "primary");
      expect(utilityActions, menu.key).toHaveLength(menu.key === "UNLINKED" ? 0 : 1);
      expect(primaryActions.some((action) => action.intent === "MANAGE_ACCOUNT"), menu.key).toBe(false);
      for (const action of utilityActions) {
        expect(action).toMatchObject({ region: "utility", icon: "settings", label: "จัดการบัญชี" });
        expect("illustration" in action).toBe(false);
        expect("tone" in action).toBe(false);
      }
    }

    const unlinked = manifest.find((menu) => menu.key === "UNLINKED");
    const ineligible = manifest.find((menu) => menu.key === "LINKED_INELIGIBLE");
    expect(unlinked?.status).toBeNull();
    expect(ineligible?.status).toEqual({
      label: "บัญชีนี้ยังไม่มีเมนูให้ใช้งาน",
      bounds: { x: 220, y: 620, width: 2060, height: 420 },
    });
    expect(ineligible?.actions).toHaveLength(1);
    expect(ineligible?.actions[0]).toMatchObject({ region: "utility", icon: "settings" });
  });

  it("preserves every Thai label through intentional line breaks", () => {
    for (const menu of LINE_RICH_MENU_CATALOG) {
      for (const action of menu.actions) {
        const lines = getLineRichMenuActionLines(action.label);
        expect(lines.length).toBeLessThanOrEqual(2);
        expect(lines.join("").replaceAll(/\s/gu, "")).toBe(action.label.replaceAll(/\s/gu, ""));
        expect(lines.join("")).not.toContain("�");
      }
    }
  });

  it("renders every complete Thai label without overflow and reproduces exact platform PNG bytes", async () => {
    const manifest = createLineRichMenuAssetManifest();
    const hashes: Record<string, { committed: string; linux: string }> = linuxImageHashes;
    expect(Object.keys(hashes).sort()).toEqual(manifest.map((menu) => menu.assetFile).sort());
    for (const menu of manifest) {
      const image = await renderLineRichMenuImage(menu);
      const committed = await readFile(join(assetDirectory, menu.assetFile));
      const expected = hashes[menu.assetFile];
      if (!expected) throw new Error(`Missing PNG reference for ${menu.key}`);
      expect(createHash("sha256").update(committed).digest("hex"), `${menu.key}: committed PNG`).toBe(expected.committed);
      // Native Pango/librsvg rasterization differs across OS builds. Keep exact
      // Linux references; never replace byte equality with a visual tolerance.
      if (process.platform === "linux") {
        expect(createHash("sha256").update(image).digest("hex"), menu.key).toBe(expected.linux);
      } else {
        expect(image.equals(committed), menu.key).toBe(true);
      }
    }
  }, 30_000);

  it("rejects overflowing text instead of silently clipping or shrinking it", async () => {
    const menu = createLineRichMenuAssetManifest()[0];
    if (!menu) throw new Error("Missing unlinked menu");
    await expect(renderLineRichMenuImage({
      ...menu,
      actions: menu.actions.map((action) => ({ ...action, label: action.label.repeat(20) })),
    })).rejects.toThrow("refusing to shrink or truncate");
  });

  it("decodes opaque PNGs with separate artwork and label content inside the tappable fields", async () => {
    const colors = getLineRichMenuColors();
    const rgb = (hex: string): number[] => [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
    const tones = {
      patient: { primary: "#FFFCFA", secondary: "#FCF7F5" },
      osm: { primary: "#F7FCF9", secondary: "#EDF5F0" },
      hospital: { primary: "#F8FBFE", secondary: "#EEF4F9" },
      account: { primary: "#FAF7FD", secondary: "#F6F2FA" },
    } as const;

    for (const menu of createLineRichMenuAssetManifest()) {
      const { data, info } = await sharp(await readFile(join(assetDirectory, menu.assetFile)))
        .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let offset = 3; offset < data.length; offset += info.channels) {
        if (data[offset] !== 255) throw new Error(`${menu.key} contains a non-opaque pixel`);
      }
      const pixel = (x: number, y: number): number[] => {
        const offset = (y * info.width + x) * info.channels;
        return [...data.subarray(offset, offset + 3)];
      };
      for (const [index, action] of menu.actions.entries()) {
        const { x, y, width, height } = action.bounds;
        if (action.region === "utility") {
          expect(action.bounds).toEqual({ x: 80, y: 1366, width: 2340, height: 320 });
          expect(pixel(x + Math.floor(width / 2), y + 5), menu.key).toEqual(rgb(colors.utilitySurface));
          expect(pixel(x - 1, y + Math.floor(height / 2)), menu.key).toEqual(rgb(colors.canvas));
          expect(pixel(x + Math.floor(width / 2), y - 1), menu.key).toEqual(rgb(colors.canvas));
          continue;
        }
        const primary = menu.key.startsWith("CHOOSER_") ? action.kind === "richmenuswitch"
          : menu.key.startsWith("PATIENT_")
            ? action.kind === "message" || (action.intent !== null && [
              "OPEN_PATIENT_APPOINTMENTS", "OPEN_PATIENT_WELLNESS", "OPEN_PATIENT_MEDICATIONS", "OPEN_PATIENT_CARE",
            ].includes(action.intent))
            : menu.key.startsWith("OSM_")
              ? action.intent !== null && [
                "OPEN_OSM_ASSIGNED_PATIENTS", "START_OSM_FOLLOWUP", "OPEN_WORK_WORKSPACE",
              ].includes(action.intent)
              : menu.actions.length === 1 || index === 0;

        expect(pixel(x, y), menu.key).toEqual(rgb(colors.canvas));
        expect(pixel(x - 1, y + Math.floor(height / 2)), menu.key).toEqual(rgb(colors.canvas));
        const [red, green, blue] = rgb(tones[action.tone][primary ? "primary" : "secondary"]);
        expect(pixel(x + Math.floor(width / 2), y + 5), menu.key).toEqual([red, green, blue]);
        expect(pixel(x + Math.floor(width / 2), y + height), menu.key).toEqual(rgb(colors.canvas));
        // Sample a horizontal seam between the visible artwork and the shaped text.
        const seam = Math.round(height * (width >= 1000 ? 0.533 : 0.447));
        let artworkPixels = 0;
        let labelPixels = 0;
        for (let row = 32; row < height - 32; row += 1) {
          for (let column = 32; column < width - 32; column += 1) {
            const offset = ((y + row) * info.width + x + column) * info.channels;
            if (data[offset] === red && data[offset + 1] === green && data[offset + 2] === blue) continue;
            if (row < seam - 2) artworkPixels += 1;
            else if (row > seam + 2) labelPixels += 1;
            else throw new Error(`${menu.key} action “${action.label}” paints across its artwork/text seam`);
          }
        }
        expect(artworkPixels, `${menu.key}: ${action.label} artwork`).toBeGreaterThan(1000);
        expect(labelPixels, `${menu.key}: ${action.label} label`).toBeGreaterThan(1000);
      }
      if (menu.status) {
        const { x, y, width } = menu.status.bounds;
        expect(pixel(x + Math.floor(width / 2), y + 5), menu.key).toEqual(rgb(colors.canvas));
      }
    }
  });
});
