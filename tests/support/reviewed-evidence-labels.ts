import { CUSTOMER_TOP_MENU } from "../../src/components/app-shell/customer-navigation";

const WELLNESS_HREF = "/app/personal/wellness";
const WELLNESS_LABEL = CUSTOMER_TOP_MENU.find(({ id }) => id === "food-fitness")!.label;
const LABEL_FIELDS = ["text", "name", "label", "tooltip"] as const;

/**
 * The two reviewed audit summaries that remain under docs/verification (Home and Navigation) were captured before the owner-approved "Food & Fitness"
 * spelling correction (docs/requirements/WB_ALIGNMENT_DECISIONS.md, "UI label correction (2026-12-13)"). They stay
 * exactly as captured; checks that validate them against today's profile read them through this, which gives every
 * captured `/app/personal/wellness` link today's label and leaves everything else as recorded.
 */
export function withCurrentWellnessLabel<T>(evidence: T): T {
  const copy = structuredClone(evidence);
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (record.href === WELLNESS_HREF) {
      for (const field of LABEL_FIELDS) {
        if (typeof record[field] === "string") record[field] = WELLNESS_LABEL;
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(copy);
  return copy;
}
