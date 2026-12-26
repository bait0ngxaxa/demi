import type { Metadata } from "next";
import { connection } from "next/server";

import { isLinePasswordRecoveryRequestConfigured } from "@/modules/line/services/line-password-recovery-configuration";

import { PublicAccountRecoveryForm } from "./public-account-recovery-form";

export const metadata: Metadata = {
  title: "การกู้คืนรหัสผ่าน",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function RecoverAccountPage(): Promise<React.JSX.Element> {
  await connection();
  return <PublicAccountRecoveryForm lineRecoveryAvailable={isLinePasswordRecoveryRequestConfigured()} />;
}
