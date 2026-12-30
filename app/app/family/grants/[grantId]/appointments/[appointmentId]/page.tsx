import { connection } from "next/server";
import { pageBackFallback } from "@/components/app-shell/back-target";
import { BackButton } from "@/components/ui/back-control";
import { PageHeader } from "@/components/ui/page-header";
import { getDelegatedAppointmentPageContext } from "@/modules/family/transport/appointment-grant-page-context";
import { AppointmentStatusBadge } from "../../../../../appointment-summary";
import { FamilyAppointmentSummary } from "../appointment-fields";
import { RefreshDelegatedRead } from "../refresh-delegated-read";
import { personalAppointmentHubHref } from "../../../../../personal/appointments/personal-appointment-hub-href";

export default async function DelegatedAppointmentPage({ params }: { params: Promise<{ grantId: string; appointmentId: string }> }): Promise<React.JSX.Element> {
  await connection();
  const { grantId, appointmentId } = await params;
  const appointment = await getDelegatedAppointmentPageContext(grantId, appointmentId);
  const hubHref = personalAppointmentHubHref({ subject: grantId, tab: "upcoming" });
  const back = pageBackFallback(hubHref);
  return <div className="max-w-4xl"><RefreshDelegatedRead />
    <PageHeader back={back} actions={<AppointmentStatusBadge status={appointment.status} />} title="นัดหมาย" breadcrumbs={[{ label: "ผู้ดูแล", href: "/app/family" }, { label: "นัดหมาย", href: hubHref }, { label: "รายละเอียด" }]} />
    <div className="space-y-6 pt-6"><FamilyAppointmentSummary appointment={appointment} /><BackButton {...back} /></div>
  </div>;
}
