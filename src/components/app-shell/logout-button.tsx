"use client";

import { useActionState, useEffect } from "react";

import { Button, LoadingSpinner } from "@/components/ui/button";
import { connectionFailureMessage, withConnectionFailure } from "@/components/ui/mutation-action-state";
import {
  initialLogoutActionState,
  type LogoutActionState,
} from "@/modules/auth/transport/action-state";
import { logoutAction } from "@/modules/auth/transport/server-actions";

type LogoutButtonProps = {
  fullWidth?: boolean;
  /** `menu-row`: a row of the desktop account menu, with its error as text under it. */
  variant?: "button" | "menu-row";
  onPendingChange?: (pending: boolean) => void;
};

export function LogoutButton({
  fullWidth = false,
  onPendingChange,
  variant = "button",
}: LogoutButtonProps = {}): React.JSX.Element {
  const [state, formAction, pending] = useActionState<LogoutActionState, FormData>(
    withConnectionFailure(logoutAction, () => ({ status: "ERROR", message: connectionFailureMessage })),
    initialLogoutActionState,
  );

  useEffect(() => {
    onPendingChange?.(pending);
  }, [onPendingChange, pending]);

  if (variant === "menu-row") {
    return (
      <form action={formAction}>
        <button
          aria-busy={pending || undefined}
          className="flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-left text-sm font-medium text-text transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring disabled:cursor-not-allowed disabled:text-text-subtle motion-reduce:transition-none"
          disabled={pending}
          type="submit"
        >
          <svg aria-hidden="true" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24">
            <path d="M14 4.5H6.5v15H14M10.5 12h10M17 8.5l3.5 3.5-3.5 3.5" />
          </svg>
          <span className="min-w-0 flex-1">{pending ? "กำลังออกจากระบบ..." : "ออกจากระบบ"}</span>
          {pending ? <LoadingSpinner className="shrink-0" /> : null}
        </button>
        {state.status === "ERROR" ? (
          <p className="px-3 pb-2 pt-1 text-sm leading-5 text-danger" role="alert">{state.message}</p>
        ) : null}
      </form>
    );
  }

  return (
    <div className={fullWidth ? "flex w-full flex-col items-stretch gap-2" : "flex flex-col items-end gap-2"}>
      <form action={formAction} className={fullWidth ? "w-full" : undefined}>
        <Button
          className={fullWidth ? "w-full" : undefined}
          loading={pending}
          size={fullWidth ? "default" : "compact"}
          type="submit"
          variant="secondary"
        >
          {pending ? "กำลังออกจากระบบ..." : "ออกจากระบบ"}
        </Button>
      </form>
      {state.status === "ERROR" ? (
        <p className={fullWidth ? "text-sm leading-5 text-danger" : "max-w-xs text-right text-sm leading-5 text-danger"} role="alert">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
