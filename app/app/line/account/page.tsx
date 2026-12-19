import type { Metadata } from "next";
import { HospitalStatus, MembershipStatus, MembershipType, Role } from "@prisma/client";
import { connection } from "next/server";

import { LineAccountLink } from "@/components/line/line-account-navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { countSoleActiveOwnerHospitals } from "@/modules/hospital-governance/services/hospital-owner-recovery-readiness-service";
import { getLineAccountSummary } from "@/modules/line/services/line-account-service";
import { resolveLineRecoveryReadiness } from "@/modules/line/domain/line-recovery-readiness";
import { isLinePasswordRecoveryRequestConfigured } from "@/modules/line/services/line-password-recovery-configuration";

import { LinePasswordRecoveryNudge } from "../../../line/account/line-password-recovery-nudge";

export const metadata: Metadata = { title: "บัญชี LINE" };

export default async function ApplicationLineAccountPage(): Promise<React.JSX.Element> {
  await connection();
  const actor = await getRequestApplicationActor();
  const recoveryConfigured = isLinePasswordRecoveryRequestConfigured();
  const isHospitalOwner = !actor.roles.includes(Role.ADMIN) && actor.roles.includes(Role.HOSPITAL) && actor.hospitalMemberships.some((membership) =>
    membership.membershipType === MembershipType.OWNER && membership.status === MembershipStatus.ACTIVE && membership.hospitalStatus === HospitalStatus.ACTIVE);
  const [summary, soleOwnerHospitalCount] = await Promise.all([
    getLineAccountSummary().catch(() => null),
    isHospitalOwner ? countSoleActiveOwnerHospitals(actor).catch(() => null) : Promise.resolve(null),
  ]);
  const unlinked = summary?.status === "UNLINKED";
  const linked = summary?.status === "LINKED";
  const showRecoveryNudge = recoveryConfigured && unlinked && !actor.roles.includes(Role.ADMIN) && !isHospitalOwner;
  const recoveryReadiness = resolveLineRecoveryReadiness({
    accountStatus: summary?.status ?? "UNAVAILABLE",
    reachability: summary?.reachability ?? null,
    reachabilityObservedAt: summary?.reachabilityObservedAt ?? null,
    recoveryConfigured,
    now: new Date(),
  });

  return (
    <div className="min-w-0 max-w-3xl space-y-6">
      <PageHeader icon="settings" title="บัญชี LINE" description="ตรวจสอบและจัดการการเชื่อมต่อ LINE กับบัญชี DEMI ของคุณ" />
      <Panel>
        <h2 className="text-xl font-semibold text-text">สถานะการเชื่อมต่อ</h2>
        <p className="mt-2 text-sm leading-6 text-text-muted" role="status">
          {linked
            ? "บัญชี DEMI นี้ผูกกับ LINE แล้ว"
            : unlinked
              ? "บัญชี DEMI นี้ยังไม่ได้ผูกกับ LINE"
              : "ขณะนี้ตรวจสอบสถานะการเชื่อมต่อ LINE ไม่ได้"}
        </p>
        <LineAccountLink className="mt-4 inline-flex min-h-11 items-center rounded-control bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-strong focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring">
          จัดการการเชื่อมต่อ LINE
        </LineAccountLink>
        {isHospitalOwner ? (
          <LinePasswordRecoveryNudge
            href="/line/account"
            readiness={recoveryReadiness}
            soleOwnerHospitalCount={soleOwnerHospitalCount}
            userId={actor.userId}
          />
        ) : null}
        {showRecoveryNudge ? <LinePasswordRecoveryNudge key={actor.userId} userId={actor.userId} href="/line/account" /> : null}
      </Panel>
    </div>
  );
}
