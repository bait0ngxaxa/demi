import type { Metadata } from "next";
import { connection } from "next/server";
import { getPublicLineAccountEntryUrl } from "@/modules/line/services/line-deep-link-builder";

import { LegalDocumentsUnavailable } from "@/components/legal/legal-acceptance-fields";
import { PublicFormShell, PublicFormTitle } from "@/components/public-form/public-form-shell";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";

import { PatientActivationForm } from "./patient-activation-form";

export const metadata: Metadata = {
  title: "เปิดใช้งานบัญชีผู้ป่วย",
};

export default async function PatientActivationPage(): Promise<React.JSX.Element> {
  await connection();
  // LG-D4/LG-D6: a PATIENT screen offers the two optional consents next to the required acceptance.
  const legal = await getAccountCreationLegalView({ includeConsents: true });

  if (legal) return <PatientActivationForm legal={legal} lineAccountUrl={getPublicLineAccountEntryUrl()} />;
  return (
    <PublicFormShell artwork="patient-workspace" title="เปิดใช้งานบัญชี">
      <PublicFormTitle>เปิดใช้งานบัญชี</PublicFormTitle>
      <LegalDocumentsUnavailable />
    </PublicFormShell>
  );
}
