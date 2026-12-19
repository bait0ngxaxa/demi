import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";

/** The current Hospital on the header surface: the glyph stays on the first line and a long name wraps under itself. */
export function HomeHospitalName({ name }: { name: string }): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-start gap-1.5 text-base font-semibold leading-6 text-brand-strong">
      <span className="mt-0.5 shrink-0"><MobileNavigationGlyph icon="hospital" /></span>
      <span className="min-w-0 break-words">{name}</span>
    </span>
  );
}
