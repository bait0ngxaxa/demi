import type { ReactNode } from "react";

/** A whole page that only says one thing, for places without an app shell: not found, or an error (DESIGN.md NoticePage). */
export function NoticePage({ title, description, actions }: {
  title: string;
  description: string;
  actions: ReactNode;
}): React.JSX.Element {
  return (
    <main className="flex min-h-svh items-center justify-center bg-canvas px-6 py-12 text-ink">
      <div className="w-full max-w-lg text-center">
        <p className="text-2xl font-bold tracking-[-0.03em] text-brand-strong">DEMI</p>
        <h1 className="mt-8 text-balance break-words text-3xl font-semibold tracking-[-0.03em]">{title}</h1>
        <p className="mt-4 break-words text-base leading-7 text-muted">{description}</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">{actions}</div>
      </div>
    </main>
  );
}
