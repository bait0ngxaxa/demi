import sharp from "sharp";

// Keep native image processing from oversubscribing CPU across Vitest workers.
sharp.concurrency(1);
