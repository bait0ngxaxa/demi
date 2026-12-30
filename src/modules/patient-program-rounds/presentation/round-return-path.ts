import { isValidRoundNumber } from "../domain/round-catalog";

const UUID = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
/** `roundStepKey`: a step code, or the plan item id of a CUSTOM step. */
const STEP = `(?:[A-Z_]{1,32}|${UUID})`;

/** Only a round page of this app, optionally resuming after a step (same-origin, no open redirect). */
const ROUND_RETURN_PATH = new RegExp(
  `^/app/patients/${UUID}/programs/${UUID}/rounds/(?<round>[1-9][0-9]*)(?:\\?(?:after|step)=${STEP})?$`,
  "u",
);

/** R1-D: `returnTo` of the Goal Plan and Follow-up pages; anything else is ignored. */
export function parseRoundReturnPath(value: unknown): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (typeof candidate !== "string") return null;

  const round = ROUND_RETURN_PATH.exec(candidate)?.groups?.round;
  return isValidRoundNumber(Number(round)) ? candidate : null;
}

export function buildRoundReturnQuery(returnTo: string | null): string {
  return returnTo ? `returnTo=${encodeURIComponent(returnTo)}` : "";
}

/** The round and step a form was opened from, for its Cancel and Close: `after` names that step, not the next one. */
export function sameRoundStepPath(returnPath: string): string {
  return returnPath.replace("?after=", "?step=");
}

export function roundNumberOfReturnPath(returnPath: string): number {
  return Number(ROUND_RETURN_PATH.exec(returnPath)?.groups?.round);
}
