import { connection } from "next/server";
import { randomUUID } from "node:crypto";
import { getLineLiffId, getLineLoginEnv } from "@/lib/env/server";
import { isLinePasswordRecoveryRequestConfigured } from "@/modules/line/services/line-password-recovery-configuration";
import { getActorDisplayName, UNNAMED_ACTOR_DISPLAY_NAME } from "@/modules/auth/services/actor-display-name-service";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { getOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import { getLineAccountSummary } from "@/modules/line/services/line-account-service";
import { getLineDisconnectionStatus, getLineRecoveryHandoffScope, hasLineLifecycleHistoryForCurrentOwner, type LineDisconnectionStatus } from "@/modules/line/services/line-disconnection-service";
import { requireLineDisconnectionReadiness } from "@/modules/line/services/line-disconnection-configuration";
import { scheduleCurrentLineAccountReconciliation } from "@/modules/line/transport/line-reconciliation-scheduler";
import { getPublicLineWorkspaceEntryUrl } from "@/modules/line/services/line-deep-link-builder";
import { UnauthenticatedError } from "@/shared/errors/application-error";

import { LineAccountClient, type LineAccountLifecycleReadiness } from "./line-account-client";
import type { AppointmentNotificationPreferenceView } from "./appointment-notification-preference";

export const dynamic = "force-dynamic";

export default async function LineAccountPage(): Promise<React.JSX.Element> {
  await connection();
  let disconnection: LineDisconnectionStatus | undefined;
  let recoveryHandoffScope: string | null = null;
  let initial: {
    status: "UNAUTHENTICATED" | "UNLINKED" | "LINKED" | "INELIGIBLE" | "UNAVAILABLE";
    canUnlink: boolean;
    reachability: "UNKNOWN" | "FRIEND" | "NOT_FRIEND" | null;
    menuState: "UNKNOWN" | "APPLIED" | "MISMATCH" | "UNAVAILABLE" | null;
    cleanupState: "PENDING" | "CONFIRMED_CLEAN" | "MISMATCH" | "UNAVAILABLE" | "UNKNOWN" | null;
  };
  let lifecycleReadiness: LineAccountLifecycleReadiness = { state: "NOT_CHECKED" };
  let notificationPreference: AppointmentNotificationPreferenceView | null = null;
  let demiAccountName: string | null = null;
  try {
    initial = await getLineAccountSummary();
  } catch (error: unknown) {
    initial = error instanceof UnauthenticatedError
      ? { status: "UNAUTHENTICATED", canUnlink: false, reachability: null, menuState: null, cleanupState: null }
      : { status: "UNAVAILABLE", canUnlink: false, reachability: null, menuState: null, cleanupState: null };
  }

  const accountManagementAvailable = initial.status !== "UNAUTHENTICATED" && initial.status !== "UNAVAILABLE" &&
    (initial.status !== "INELIGIBLE" || initial.canUnlink);
  if (initial.status !== "UNAUTHENTICATED" && initial.status !== "UNAVAILABLE") {
    try {
      const actor = await getRequestApplicationActor();
      notificationPreference = await getOwnAppointmentLineNotificationPreference(actor);
    } catch {
      // The LINE Account screen remains available if preference lookup cannot be completed.
    }
  }
  if (initial.status === "UNLINKED") {
    try {
      const displayName = await getActorDisplayName(await getRequestApplicationActor());
      demiAccountName = displayName === UNNAMED_ACTOR_DISPLAY_NAME ? null : displayName;
    } catch {
      // Without a name the confirmation cannot show who is linked, so the client asks for the password.
    }
  }
  if (accountManagementAvailable) {
    let configurationReady = false;
    try {
      const inventory = await requireLineDisconnectionReadiness();
      disconnection = await getLineDisconnectionStatus({ inventory });
      lifecycleReadiness = { state: "READY" };
      configurationReady = true;
    } catch {
      // Keep the independent Account summary usable; Link/Recovery remain fenced.
    }
    if (configurationReady && disconnection?.state === "RECOVERY_REQUIRED") {
      try {
        recoveryHandoffScope = await getLineRecoveryHandoffScope();
      } catch {
        // Without a scope the client resumes no stored handoff; Recovery restarts explicitly.
      }
    }

    if (!configurationReady) {
      try {
        const hasHistory = await hasLineLifecycleHistoryForCurrentOwner();
        lifecycleReadiness = { state: "DEGRADED", history: hasHistory ? "PRESENT" : "NONE" };
      } catch {
        lifecycleReadiness = { state: "DEGRADED", history: "UNKNOWN" };
      }
    }

    try {
      await scheduleCurrentLineAccountReconciliation();
    } catch {
      // Rich Menu reconciliation is non-authoritative and must not hide Account management.
    }
  }

  let publicOrigin = "";
  try {
    publicOrigin = getLineLoginEnv().DEMI_LINE_PUBLIC_ORIGIN;
  } catch {
    // The client displays a safe configuration state when the dedicated LINE configuration is missing.
  }
  return <LineAccountClient key={randomUUID()} initial={initial} demiAccountName={demiAccountName} liffId={getLineLiffId()} publicOrigin={publicOrigin} linePasswordRecoveryAvailable={isLinePasswordRecoveryRequestConfigured()} disconnection={disconnection} recoveryHandoffScope={recoveryHandoffScope} lifecycleReadiness={lifecycleReadiness} notificationPreference={notificationPreference} workspaceLiffUrl={getPublicLineWorkspaceEntryUrl()} />;
}
