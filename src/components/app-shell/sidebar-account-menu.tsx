"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { classNames } from "@/components/ui/class-names";

import { LogoutButton } from "./logout-button";
import { getNavigationItemIcon, MobileNavigationGlyph } from "./mobile-navigation-glyph";
import { NavigationPendingHint } from "./navigation-list";
import type { ApplicationNavigationItem } from "./navigation-types";

const THAI_LEADING_VOWELS = /^[\u0E40-\u0E44]/u;

/** One visible initial: the first letter of the name, skipping Thai leading vowels (เ แ โ ใ ไ). */
export function getDisplayNameInitial(displayName: string): string | null {
  const first = displayName.trim().replace(THAI_LEADING_VOWELS, "").charAt(0);
  return /\p{L}/u.test(first) ? first.toLocaleUpperCase("th-TH") : null;
}

type SidebarAccountMenuProps = {
  activeHrefs: ReadonlySet<string>;
  collapsed: boolean;
  displayName: string;
  /** The visible `account` section; empty for a Platform ADMIN, who only signs out here. */
  items: readonly ApplicationNavigationItem[];
  /** The sidebar rises above the page content while the panel is open. */
  onOpenChange: (open: boolean) => void;
  roleLine: string;
};

/**
 * The identity row as a disclosure: a button and a normal list of links. It closes on Escape, on a press outside,
 * when focus moves elsewhere and after a navigation, but stays open while signing out so an error can be read.
 */
export function SidebarAccountMenu({
  activeHrefs,
  collapsed,
  displayName,
  items,
  onOpenChange,
  roleLine,
}: SidebarAccountMenuProps): React.JSX.Element {
  const pathname = usePathname() ?? "";
  const location = `${pathname}?${useSearchParams()?.toString() ?? ""}`;
  /** The location the panel was opened at; any other location means a navigation has finished. */
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const open = openedAt !== null;
  const current = items.some(({ href }) => activeHrefs.has(href));
  const initial = getDisplayNameInitial(displayName);

  const changeSigningOut = useCallback((pending: boolean): void => {
    setSigningOut(pending);
    // The disabled row lost the focus; after an error the keyboard continues from the account button.
    if (!pending && document.activeElement === document.body) buttonRef.current?.focus();
  }, []);

  if (openedAt !== null && openedAt !== location) setOpenedAt(null);

  useEffect(() => {
    onOpenChange(open);
    if (!open) return undefined;
    const button = buttonRef.current;
    // Closing removes the focused link; without this, the next Tab would start again at the top of the page.
    return () => {
      if (document.activeElement === null || document.activeElement === document.body) button?.focus();
    };
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open || signingOut) return undefined;
    function closeOnOutsidePointer(event: PointerEvent): void {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) setOpenedAt(null);
    }
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      setOpenedAt(null);
      buttonRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open, signingOut]);

  return (
    <div
      className={classNames("relative shrink-0 border-t border-white/12", collapsed ? "p-2" : "px-3 py-2")}
      onBlur={(event) => {
        // No related target: a press on plain text in the panel, or the browser window lost focus.
        if (!signingOut && event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpenedAt(null);
      }}
      ref={containerRef}
    >
      <button
        aria-controls={open ? panelId : undefined}
        aria-current={current ? "true" : undefined}
        aria-expanded={open}
        aria-label={collapsed ? `เมนูบัญชี · ${displayName} · ${roleLine}` : undefined}
        className={classNames(
          "flex min-h-12 w-full items-center rounded-control text-left transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-bright motion-reduce:transition-none",
          collapsed ? "justify-center" : "gap-3 px-2",
          current ? "bg-navigation-active text-brand-deep" : open ? "bg-navigation-hover text-white" : "text-white hover:bg-navigation-hover",
        )}
        data-navigation-tooltip={collapsed && !open ? `${displayName} · ${roleLine}` : undefined}
        onClick={() => {
          if (!signingOut) setOpenedAt(open ? null : location);
        }}
        ref={buttonRef}
        type="button"
      >
        <span
          aria-hidden="true"
          className={classNames(
            "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
            current ? "bg-brand text-white" : "bg-white/14 text-white",
          )}
        >
          {initial ?? <MobileNavigationGlyph icon="profile" />}
        </span>
        {collapsed ? null : (
          <>
            <span className="min-w-0 flex-1">
              <span className="sr-only">เมนูบัญชี </span>
              <span className="block truncate text-sm font-semibold leading-5">{displayName}</span>
              <span className={classNames("block truncate text-xs leading-4", current ? "text-brand-deep/80" : "text-white/70")}>{roleLine}</span>
            </span>
            <svg aria-hidden="true" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24">
              <path d="m8 9.5 4-4 4 4M8 14.5l4 4 4-4" />
            </svg>
          </>
        )}
      </button>
      {open ? (
        <div
          className={classNames(
            "z-10 max-h-[calc(100svh-6rem)] overflow-y-auto rounded-panel border border-border bg-surface p-1.5 text-text shadow-floating",
            // Fixed on the rail: the sidebar clips its own overflow sideways.
            collapsed ? "fixed bottom-2 left-[calc(var(--app-sidebar-collapsed-width)+0.5rem)] w-64" : "absolute inset-x-3 bottom-full mb-2",
          )}
          id={panelId}
        >
          {items.length > 0 ? (
            <ul aria-label="บัญชีและช่วยเหลือ" className="mb-1.5 border-b border-border pb-1.5">
              {items.map((item) => {
                const active = activeHrefs.has(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      aria-current={active ? "page" : undefined}
                      className={classNames(
                        "flex min-h-11 min-w-0 items-center gap-3 rounded-control px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring motion-reduce:transition-none",
                        active ? "bg-brand-soft font-bold text-brand-deep" : "font-medium hover:bg-surface-muted",
                      )}
                      href={item.href}
                      onClick={() => {
                        // The page is already open, so no navigation will close the panel.
                        if (item.href === pathname) setOpenedAt(null);
                      }}
                      prefetch={item.prefetch}
                    >
                      <MobileNavigationGlyph icon={getNavigationItemIcon(item)} />
                      <span className="min-w-0 flex-1">{item.label}</span>
                      <NavigationPendingHint />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <LogoutButton onPendingChange={changeSigningOut} variant="menu-row" />
        </div>
      ) : null}
    </div>
  );
}
