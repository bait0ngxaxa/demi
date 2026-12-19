import { classNames } from "./class-names";

type LocalNavigationItem<TValue extends string> = {
  label: string;
  value: TValue;
};

type LocalNavigationProps<TValue extends string> = {
  ariaLabel: string;
  items: readonly LocalNavigationItem<TValue>[];
  value: TValue;
  onChange: (value: TValue) => void;
  disabled?: boolean;
  /** Below `lg`, stretch to the full width with equal segments (mobile two-view switches). */
  fillBelowLg?: boolean;
};

/** The segmented look, shared with in-page switches that are links because each segment has its own URL. */
export function localNavigationClassName({ fillBelowLg = false }: { fillBelowLg?: boolean } = {}): string {
  return classNames("flex w-fit gap-1 rounded-panel bg-surface-muted p-1", fillBelowLg && "max-lg:w-full");
}

export function localNavigationItemClassName({ fillBelowLg = false, selected }: { fillBelowLg?: boolean; selected: boolean }): string {
  return classNames(
    "min-h-11 rounded-control px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring",
    fillBelowLg && "max-lg:flex-1",
    selected
      ? "bg-surface text-brand-strong shadow-surface"
      : "text-text-muted hover:bg-surface/70 hover:text-text",
  );
}

export function LocalNavigation<TValue extends string>({
  ariaLabel,
  items,
  value,
  onChange,
  disabled = false,
  fillBelowLg = false,
}: LocalNavigationProps<TValue>): React.JSX.Element {
  return (
    <div aria-label={ariaLabel} className={localNavigationClassName({ fillBelowLg })} role="group">
      {items.map((item) => {
        const selected = value === item.value;

        return (
          <button
            aria-pressed={selected}
            className={classNames(
              localNavigationItemClassName({ fillBelowLg, selected }),
              "disabled:cursor-not-allowed disabled:text-text-subtle disabled:hover:bg-transparent",
            )}
            disabled={disabled}
            key={item.value}
            onClick={() => onChange(item.value)}
            type="button"
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
