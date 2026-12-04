import { readFile } from "node:fs/promises";

import sharp from "sharp";

import { getArtwork, type ArtworkKey } from "../src/lib/artwork/registry";
import type { LineMenuAction, LineMenuDefinition } from "../src/modules/line/rich-menu/catalog";

export type LineRichMenuIllustrationTone = "patient" | "osm" | "hospital" | "account";

export type LineRichMenuActionVisual = {
  illustration: LineRichMenuArtworkKey;
  tone: LineRichMenuIllustrationTone;
};

const illustrationTones = {
  "patient-appointment-consultation": "patient",
  "patient-appointment-history": "patient",
  "patient-wellness-recording": "patient",
  "patient-medication-review": "patient",
  "patient-care-guidance": "patient",
  "patient-workspace": "patient",
  "osm-home-visit": "osm",
  "osm-community-workspace": "osm",
  "osm-workflow-coordination": "osm",
  "hospital-operations": "hospital",
  "account-linking": "account",
} as const satisfies Partial<Record<ArtworkKey, LineRichMenuIllustrationTone>>;

export type LineRichMenuArtworkKey = keyof typeof illustrationTones;

const roleIllustrations = {
  PATIENT: "patient-workspace",
  OSM: "osm-workflow-coordination",
  HOSPITAL: "hospital-operations",
} as const satisfies Record<"PATIENT" | "OSM" | "HOSPITAL", LineRichMenuArtworkKey>;

function actionVisual(illustration: LineRichMenuArtworkKey): LineRichMenuActionVisual {
  if (!Object.hasOwn(illustrationTones, illustration)) {
    throw new Error(`No Rich Menu illustration is defined for ${illustration}.`);
  }
  return { illustration, tone: illustrationTones[illustration] };
}

export function getLineRichMenuActionVisual(
  menu: LineMenuDefinition,
  action: LineMenuAction,
): LineRichMenuActionVisual {
  if (action.type === "message") return actionVisual("patient-appointment-consultation");
  if (action.type === "richmenuswitch") return actionVisual(roleIllustrations[action.role]);

  switch (action.intent) {
    case "LINK_ACCOUNT":
      return actionVisual("account-linking");
    case "MANAGE_ACCOUNT":
      throw new Error("MANAGE_ACCOUNT is a utility footer action and has no illustration.");
    case "OPEN_PATIENT_APPOINTMENTS":
      return actionVisual("patient-appointment-history");
    case "OPEN_PATIENT_WELLNESS":
      return actionVisual("patient-wellness-recording");
    case "OPEN_PATIENT_MEDICATIONS":
      return actionVisual("patient-medication-review");
    case "OPEN_PATIENT_CARE":
      return actionVisual("patient-care-guidance");
    case "OPEN_OSM_ASSIGNED_PATIENTS":
      return actionVisual("osm-community-workspace");
    case "START_OSM_FOLLOWUP":
      return actionVisual("osm-home-visit");
    case "OPEN_PATIENT_WORKSPACE":
      return actionVisual("patient-workspace");
    case "OPEN_WORK_WORKSPACE":
      if (menu.key.startsWith("HOSPITAL_")) return actionVisual(roleIllustrations.HOSPITAL);
      if (menu.key.startsWith("OSM_")) return actionVisual(roleIllustrations.OSM);
      throw new Error(`No Work workspace illustration is defined for ${menu.key}.`);
    default:
      throw new Error(`No Rich Menu illustration is defined for ${action.intent}.`);
  }
}

export async function getLineRichMenuIllustrationBuffer(
  illustration: LineRichMenuArtworkKey,
  size: number,
): Promise<Buffer> {
  const artwork = getArtwork(illustration);
  if (!Object.hasOwn(illustrationTones, illustration)) {
    throw new Error(`No Rich Menu illustration is defined for ${illustration}.`);
  }
  const source = await readFile(new URL(`../public${artwork.path}`, import.meta.url));
  // Rasterize at or above placement resolution, even when the SVG is displayed over 128px.
  const density = Math.ceil(72 * size / artwork.size);
  return sharp(source, { density, failOn: "warning" }).resize(size, size).png().toBuffer();
}
