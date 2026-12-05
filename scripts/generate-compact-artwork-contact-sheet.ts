import { mkdir, writeFile } from "node:fs/promises";

import { renderCompactArtworkContactSheet } from "./compact-artwork-contact-sheet";

// Current variant sheet. Phase VI.8 keeps its original copy.
const directory = new URL("../docs/verification/visual-identity-consolidation/", import.meta.url);

async function main(): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(new URL("compact-artwork-contact.png", directory), await renderCompactArtworkContactSheet());
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
