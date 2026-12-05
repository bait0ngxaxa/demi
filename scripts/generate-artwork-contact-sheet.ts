import { mkdir, writeFile } from "node:fs/promises";

import { renderArtworkContactSheet } from "./artwork-contact-sheet";

// Current registry sheet. Earlier phase sheets remain as their own verification evidence.
const directory = new URL("../docs/verification/workspace-liff-visual-identity/", import.meta.url);

async function main(): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(new URL("artwork-contact.png", directory), await renderArtworkContactSheet());
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
