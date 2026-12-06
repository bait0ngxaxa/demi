import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

import { writeEvidenceFile } from "./artifact-output-path.mjs";

/** Compose the declared screenshots in order, sharing the caller's manifest ledger. */
export async function composeEvidenceComparisons(beforeDir, afterDir, names, written) {
  for (const name of names) {
    const before = resolve(beforeDir, name);
    const after = resolve(afterDir, name);
    assert(existsSync(before) && existsSync(after), `Missing comparison screenshot: ${name}`);
    await writeEvidenceFile(afterDir, `compare/${name}`, async () => {
      const [left, right] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
      const gap = 24;
      return sharp({ create: { width: left.width + gap + right.width, height: Math.max(left.height, right.height), channels: 3, background: "#ffffff" } })
        .composite([{ input: before, left: 0, top: 0 }, { input: after, left: left.width + gap, top: 0 }])
        .png().toBuffer();
    }, written);
  }
}
