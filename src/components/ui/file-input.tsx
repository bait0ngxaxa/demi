import type { ComponentProps } from "react";

import { classNames } from "./class-names";

export const fileInputClassName = classNames(
  "block min-h-12 w-full min-w-0 max-w-full rounded-control border border-border bg-surface px-3 py-3 text-sm font-normal text-text",
  "focus:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring aria-invalid:border-danger",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-text-subtle",
  "file:mr-3 file:min-h-9 file:cursor-pointer file:rounded-control file:border-0 file:bg-brand-soft file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-strong file:transition-colors",
  "file:hover:bg-brand-pale disabled:file:cursor-not-allowed disabled:file:opacity-60",
);

/** The only file picker in the app (DESIGN.md FILE-INPUT). The selector button keeps the browser's own text. */
export function FileInput({ className, ...props }: Omit<ComponentProps<"input">, "type">): React.JSX.Element {
  return <input {...props} className={classNames(fileInputClassName, className)} type="file" />;
}
