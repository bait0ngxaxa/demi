const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

// Preserve keys and free text so privacy assertions still catch embedded phone numbers.
export function stringifyWithoutUuidValues(value: object): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === "string" && UUID_V4.test(item) ? "[UUID]" : item,
  );
}
