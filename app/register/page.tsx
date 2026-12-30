import type { Metadata } from "next";

import { LegalDocumentsUnavailable } from "@/components/legal/legal-acceptance-fields";
import { PublicFormShell, PublicFormTitle } from "@/components/public-form/public-form-shell";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";
import { getPublicLineAccountEntryUrl } from "@/modules/line/services/line-deep-link-builder";

import { SelfRegistrationForm } from "./self-registration-form";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  title: "ลงทะเบียนครั้งแรก",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function RegisterPage(): Promise<React.JSX.Element> {
  // ADR-0028: Terms + Privacy only; the lookup never reveals whether the person is a Patient, so no consents here.
  const legal = await getAccountCreationLegalView({ includeConsents: false });
  if (legal) return <SelfRegistrationForm legal={legal} lineAccountUrl={getPublicLineAccountEntryUrl()} />;
  return (
    <PublicFormShell artwork="account-linking" title="ลงทะเบียนครั้งแรก">
      <PublicFormTitle>ลงทะเบียนครั้งแรก</PublicFormTitle>
      <LegalDocumentsUnavailable />
    </PublicFormShell>
  );
}
