import { expect, it } from "vitest";
import { selfRegistrationRelationshipsSchema } from "./self-registration-schemas";

it("bounds stored snapshots by the space needed for both UUIDs", () => {
  expect(selfRegistrationRelationshipsSchema.toJSONSchema().maxItems).toBe(Math.floor(2 ** 30 / 72));
});
