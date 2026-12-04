import Link from "next/link";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import { classNames } from "@/components/ui/class-names";

import { resolveHomeArtwork } from "./home-artwork";
import type { WorkHomeProjection } from "./work-home-projection";

export function WorkHomeToolGroups({
  groups,
  showArtwork,
}: {
  groups: WorkHomeProjection["toolGroups"];
  showArtwork: boolean;
}): React.JSX.Element {
  return (
    <section aria-labelledby="work-home-tools-heading">
      <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="work-home-tools-heading">
        เครื่องมือที่ใช้บ่อย
      </h2>
      <div className="mt-4 grid gap-x-8 gap-y-6 @2xl/home-main:grid-cols-2">
        {groups.map(({ id, label, tools }) => (
          <div className="min-w-0" key={id}>
            <h3 className="text-sm font-semibold text-text-muted">{label}</h3>
            <ul className="mt-2">
              {tools.map(({ href, label: toolLabel, description, prefetch }) => {
                const artwork = showArtwork ? resolveHomeArtwork(href) : undefined;
                const text = <>
                  <span className="block text-sm font-semibold text-brand-strong group-hover:underline">{toolLabel}</span>
                  {description ? <span className="block text-sm leading-6 text-text-muted">{description}</span> : null}
                </>;
                return (
                  <li className="border-t border-surface-muted" key={href}>
                    <Link
                      className={classNames(
                        "group min-h-11 focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring",
                        artwork ? "flex items-center gap-2.5" : "block",
                        artwork && !description ? "py-1.5" : "py-2.5",
                      )}
                      href={href}
                      prefetch={prefetch ?? false}
                    >
                      {artwork ? <>
                        <CanonicalArtwork artwork={artwork} className="size-8 shrink-0" size={32} />
                        <span className="min-w-0">{text}</span>
                      </> : text}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
