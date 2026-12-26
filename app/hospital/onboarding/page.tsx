import type { Metadata } from "next";
import { connection } from "next/server";

import { LegalDocumentsUnavailable } from "@/components/legal/legal-acceptance-fields";
import { PublicFormShell, PublicFormTitle } from "@/components/public-form/public-form-shell";
import { getAccountCreationLegalView } from "@/modules/legal/transport/legal-page-context";

import { HospitalOnboardingForm } from "./onboarding-form";

export const metadata: Metadata = {
  title: "ขอใช้งาน DEMI สำหรับโรงพยาบาล",
};

export default async function HospitalOnboardingPage(): Promise<React.JSX.Element> {
  await connection();
  // LG-D6: an OWNER applicant accepts Terms + Privacy only.
  const legal = await getAccountCreationLegalView({ includeConsents: false });

  if (legal) return <HospitalOnboardingForm legal={legal} />;
  return (
    <PublicFormShell artwork="hospital-operations" title="ขอใช้งานสำหรับโรงพยาบาล" width="wide">
      <PublicFormTitle>ขอใช้งานสำหรับโรงพยาบาล</PublicFormTitle>
      <LegalDocumentsUnavailable />
    </PublicFormShell>
  );
}
