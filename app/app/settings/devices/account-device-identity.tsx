import type { ReactNode } from "react";

import { classNames } from "@/components/ui/class-names";
import type { AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

import { accountDeviceDetail, accountDeviceName, formatObservedAt } from "./account-device-presentation";

const glyphPaths: Readonly<Record<AccountSessionSummary["deviceType"], ReactNode>> = {
  DESKTOP: (
    <>
      <rect height="11.5" rx="1.5" width="17" x="3.5" y="4.5" />
      <path d="M12 16v3.5M8.5 19.5h7" />
    </>
  ),
  MOBILE: (
    <>
      <rect height="17" rx="2" width="10" x="7" y="3.5" />
      <path d="M11 17.5h2" />
    </>
  ),
  TABLET: (
    <>
      <rect height="17" rx="2" width="14" x="5" y="3.5" />
      <path d="M11 17.5h2" />
    </>
  ),
  UNKNOWN: (
    <>
      <rect height="11.5" rx="1.5" width="12" x="3.5" y="5" />
      <path d="M7 19.5h5M18.5 9.5h1a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V16" />
    </>
  ),
};

function ObservedAt({ iso, label }: { iso: string; label: string }): React.JSX.Element {
  const text = formatObservedAt(iso);
  return (
    <div className="flex flex-col leading-5 max-sm:mt-1 sm:flex-row sm:gap-x-2 sm:leading-6">
      <dt className="text-text-muted">{label}</dt>
      <dd className="text-text">{text ? <time dateTime={iso}>{text}</time> : "ไม่ทราบเวลา"}</dd>
    </div>
  );
}

/** Device icon, name and the two DEMI observations. Neither time is a sign-in time or proof of being online. */
export function AccountDeviceIdentity({
  children,
  emphasis = false,
  ordinal,
  session,
}: {
  children?: ReactNode;
  emphasis?: boolean;
  /** From `sameLookingOrdinals`: tells apart entries that would otherwise read the same. */
  ordinal?: number;
  session: AccountSessionSummary;
}): React.JSX.Element {
  const detail = accountDeviceDetail(session);
  return (
    <div className="flex min-w-0 flex-1 items-start gap-3">
      <span
        aria-hidden="true"
        className={classNames("flex size-10 shrink-0 items-center justify-center rounded-control", emphasis ? "bg-brand text-white" : "bg-surface-muted text-text-muted")}
      >
        <svg className="size-5" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7" viewBox="0 0 24 24">
          {glyphPaths[session.deviceType]}
        </svg>
      </span>
      <div className="min-w-0 flex-1 text-sm leading-6">
        <p className="break-words text-base font-semibold leading-6 text-text">{accountDeviceName(session, ordinal)}</p>
        {detail ? <p className="break-words text-text-muted">{detail}</p> : null}
        <dl className="mt-1">
          <ObservedAt iso={session.lastObservedAt} label="พบการใช้งานล่าสุด" />
          <ObservedAt iso={session.firstObservedAt} label="พบครั้งแรก" />
        </dl>
        {children}
      </div>
    </div>
  );
}
