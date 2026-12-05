import { mkdir, writeFile } from "node:fs/promises";

import { renderCompactArtworkContactSheet } from "./compact-artwork-contact-sheet";

// Phase VI.8 compact navigation sheet. The canonical sheets of VI.1–VI.7 stay as their own verification evidence.
const directory = new URL("../docs/verification/navigation-visual-identity/", import.meta.url);

async function main(): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(new URL("compact-artwork-contact.png", directory), await renderCompactArtworkContactSheet());
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
