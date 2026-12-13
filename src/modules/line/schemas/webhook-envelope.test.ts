import { expect, it } from "vitest";
import { lineWebhookEnvelopeSchema } from "./line-schemas";

it("accepts a LINE webhook batch with 101 unknown events", () => {
  const destination = "U" + "1".repeat(32);
  const events = Array.from({ length: 101 }, () => ({}));
  expect(lineWebhookEnvelopeSchema.safeParse({ destination, events }).success).toBe(true);
});
