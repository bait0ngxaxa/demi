import type { Metadata } from "next";
import { connection } from "next/server";
import { getPublicLineAccountEntryUrl } from "@/modules/line/services/line-deep-link-builder";

import { LegalDocumentsUnavailable } from "@/components/legal/legal-acceptance-fields";
import { PublicFormShell, PublicFormTitle } from "@/components/public-form/public-form-shell";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";

import { WorkforceActivationForm } from "./workforce-activation-form";

export const metadata: Metadata = {
  title: "ตั้งรหัสผ่านบัญชี DEMI",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function WorkforceActivationPage(): Promise<React.JSX.Element> {
  await connection();
  // LG-D6: staff, อสม. and OWNER activation accept Terms + Privacy only; no consents.
  const legal = await getAccountCreationLegalView({ includeConsents: false });

  if (legal) return <WorkforceActivationForm legal={legal} lineAccountUrl={getPublicLineAccountEntryUrl()} />;
  return (
    <PublicFormShell artwork="account-linking" title="ตั้งรหัสผ่านบัญชี">
      <PublicFormTitle>ตั้งรหัสผ่านบัญชี</PublicFormTitle>
      <LegalDocumentsUnavailable />
    </PublicFormShell>
  );
}
