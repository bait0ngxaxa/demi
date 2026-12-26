import type { Metadata } from "next";
import Link from "next/link";

import { PublicFormShell, PublicFormStatus } from "@/components/public-form/public-form-shell";
import { buttonClassName } from "@/components/ui/button";
import { getLineWorkspaceLiffId } from "@/lib/env/server";
import { PLATFORM_ADMIN_CAREGIVER_INVITATION_MESSAGE } from "@/modules/family/domain/family-access";
import { isSignedInPlatformAdminViewer } from "@/modules/family/transport/appointment-grant-page-context";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";

import { WorkspaceLiffHistory } from "../../../../workspace-liff-history";
import { FamilyInvitationPreview } from "./family-invitation-preview";

export const metadata: Metadata = {
  title: "คำเชิญผู้ดูแล",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** A signed-in platform ADMIN gets the terminal state before the invitation token is read or previewed. */
function PlatformAdminInvitationNotice(): React.JSX.Element {
  return (
    <PublicFormShell artwork="family-care" title="คำเชิญผู้ดูแล">
      <div className="space-y-6">
        <PublicFormStatus idPrefix="caregiver-invitation-admin" role="status" title={PLATFORM_ADMIN_CAREGIVER_INVITATION_MESSAGE} tone="warning" />
        <Link className={buttonClassName({ className: "w-full" })} href="/app">ไปหน้าแรก</Link>
      </div>
    </PublicFormShell>
  );
}

async function InvitationContent(): Promise<React.JSX.Element> {
  if (await isSignedInPlatformAdminViewer()) return <PlatformAdminInvitationNotice />;
  // LG-D6: a caregiver account accepts Terms + Privacy only.
  const legal = await getAccountCreationLegalView({ includeConsents: false });
  return <FamilyInvitationPreview legal={legal} />;
}

/** Outside app/app on purpose: a relative without an account opens it, so it must not depend on the protected layout. */
export default async function FamilyInvitationPage(): Promise<React.JSX.Element> {
  return (
    <>
      <WorkspaceLiffHistory liffId={getLineWorkspaceLiffId()} />
      {await InvitationContent()}
    </>
  );
}
