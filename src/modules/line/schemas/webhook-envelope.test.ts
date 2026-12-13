import { expect, it } from "vitest";
import { lineWebhookEnvelopeSchema } from "./line-schemas";

it("bounds LINE webhook batches even for unknown events", () => {
  const destination = "U" + "1".repeat(32);
  const events = Array.from({ length: 100 }, () => ({}));
  expect(lineWebhookEnvelopeSchema.safeParse({ destination, events }).success).toBe(true);
  expect(lineWebhookEnvelopeSchema.safeParse({ destination, events: [...events, {}] }).success).toBe(false);
});
