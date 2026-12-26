import type { ApplicationNavigationItem, NavigationSectionId } from "./navigation-types";

/**
 * UI-4 single source of truth for desktop sidebar and mobile More section order; `account` is last.
 * Work Home uses this order after its core care and OWNER shortcut priorities.
 */
export const NAVIGATION_SECTION_ORDER: readonly NavigationSectionId[] = [
  "primary",
  "top-menu",
  "services-knowledge",
  "home",
  "care",
  "review-queue",
  "reports-info",
  "administration",
  "governance",
  "account",
];

/** `items` only decides whether the reading section also holds the Hospital report. */
export function getNavigationSectionLabel(
  id: NavigationSectionId,
  items: readonly Pick<ApplicationNavigationItem, "href">[],
): string | null {
  switch (id) {
    case "primary":
    case "home":
      return null;
    case "top-menu":
      return "เมนูด่วน";
    case "services-knowledge":
      return "บริการและความรู้";
    case "care":
      return "ดูแลผู้ป่วย";
    case "review-queue":
      return "คำขอรอตรวจ";
    case "reports-info":
      return items.some(({ href }) => href === "/app/hospitals/reporting") ? "รายงานและข่าวสาร" : "ข่าวสารและติดต่อ";
    case "administration":
      return "บริหารโรงพยาบาล";
    case "governance":
      return "กำกับดูแล";
    case "account":
      return "บัญชีและช่วยเหลือ";
  }
}

export function compareNavigationSections(left: NavigationSectionId, right: NavigationSectionId): number {
  return NAVIGATION_SECTION_ORDER.indexOf(left) - NAVIGATION_SECTION_ORDER.indexOf(right);
}

const PRIMARY_SECTION_CANDIDATES: readonly NavigationSectionId[] = ["primary", "care", "review-queue"];

/** The one section the sidebar shows larger and on its own panel, or `null` when the actor has none of them. */
export function resolvePrimaryNavigationSection(
  visibleSections: readonly { id: NavigationSectionId }[],
): NavigationSectionId | null {
  return PRIMARY_SECTION_CANDIDATES.find((candidate) => visibleSections.some(({ id }) => id === candidate)) ?? null;
}
