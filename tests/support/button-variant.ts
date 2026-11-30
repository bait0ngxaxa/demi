import { buttonClassName, type ButtonSize, type ButtonVariant } from "@/components/ui/button";

const VARIANTS: readonly ButtonVariant[] = ["primary", "secondary", "ghost", "danger"];
const SIZES: readonly ButtonSize[] = ["default", "compact"];

/**
 * The `Button` variant a rendered element was styled with, read through `buttonClassName` (the single source of the
 * variant classes) so tests assert emphasis — primary, danger — without repeating Tailwind strings that a redesign
 * changes. Returns null for an element that is not styled as a `Button`.
 */
export function buttonVariantOf(element: Element | null | undefined): ButtonVariant | null {
  const className = element?.getAttribute("class") ?? "";
  for (const variant of VARIANTS) {
    for (const size of SIZES) {
      const base = buttonClassName({ variant, size });
      if (className === base || className.startsWith(`${base} `)) return variant;
    }
  }
  return null;
}
