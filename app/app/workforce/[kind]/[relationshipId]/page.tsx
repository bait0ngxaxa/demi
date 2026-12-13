import { WorkforceContactPhoneControl } from "./workforce-contact-phone-control";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { PersonNameText } from "@/components/ui/person-name-text";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import {
  findPatientsAssignedToOsmInHospital,
  type WorkforceOsmPatientPage,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import {
  getWorkforceDetail,
  type WorkforceDetail,
} from "@/modules/workforce/services/workforce-service";
import {
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors/application-error";

import { WorkforceManagementControls } from "./workforce-management-controls";
import {
  WorkforceOsmAssignedPatientsSection,
  type WorkforceOsmAssignedPatientsState,
} from "./workforce-osm-assigned-patients-section";

export const metadata: Metadata = {
  title: "รายละเอียดการทำงานกับโรงพยาบาล",
};

type WorkforceDetailPageProps = {
  params: Promise<{ kind: string; relationshipId: string }>;
  searchParams?: Promise<{ [key: string]: string | string[] | undefined }>;
};

function resolvePatientPage(value: unknown): number {
  if (typeof value !== "string" || !/^\d+$/u.test(value)) {
    return 1;
  }

  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

function relationshipStatusLabel(status: WorkforceDetail["relationshipStatus"]): string {
  switch (status) {
    case "ENDED":
      return "สิ้นสุดสิทธิ์การทำงานแล้ว";
    case "ACTIVE":
      return "สิทธิ์การทำงานเปิดอยู่";
    case "SUSPENDED":
      return "พักสิทธิ์ชั่วคราว";
    case "INVITED":
      return "รอตอบรับคำเชิญ";
    case "PROVISIONED":
      return "รอเปิดใช้งานบัญชี";
  }
}

function relationshipStatusVariant(status: WorkforceDetail["relationshipStatus"]): StatusVariant {
  if (status === "ACTIVE") {
    return "success";
  }

  if (status === "SUSPENDED") {
    return "danger";
  }

  if (status === "INVITED") {
    return "neutral";
  }

  return "warning";
}

function accountStatusLabel(status: WorkforceDetail["accountStatus"]): string {
  switch (status) {
    case "ACTIVE":
      return "บัญชีใช้งานอยู่";
    case "SUSPENDED":
      return "บัญชีถูกระงับ";
    case "INVITED":
      return "บัญชีได้รับคำเชิญแล้ว";
    case "PROVISIONED":
      return "บัญชียังไม่เปิดใช้งาน";
  }
}

function accountStatusVariant(status: WorkforceDetail["accountStatus"]): StatusVariant {
  if (status === "ACTIVE") {
    return "success";
  }

  if (status === "SUSPENDED") {
    return "danger";
  }

  if (status === "INVITED") {
    return "neutral";
  }

  return "warning";
}

function hospitalStatusLabel(status: WorkforceDetail["hospital"]["status"]): string {
  switch (status) {
    case "ACTIVE":
      return "เปิดใช้งาน";
    case "PENDING_VERIFICATION":
      return "รอตรวจสอบ";
    case "SUSPENDED":
      return "ระงับการใช้งาน";
    case "RETIRED":
      return "ยุติการใช้งาน";
  }
}

function WorkforceDetailView({
  detail,
  assignedPatients,
}: {
  detail: WorkforceDetail;
  assignedPatients: WorkforceOsmAssignedPatientsState | null;
}): React.JSX.Element {
  const isStaff = detail.kind === "staff";
  const professionLabel = detail.profession
    ? {
        DOCTOR: "แพทย์",
        NURSE: "พยาบาล",
        COORDINATOR: "ผู้ประสานงาน",
        OTHER: "อื่น ๆ",
      }[detail.profession]
    : "ยังไม่ระบุวิชาชีพ";

  return (
    <div className="max-w-5xl">
      <PageHeader
        actions={
          <StatusBadge variant={relationshipStatusVariant(detail.relationshipStatus)}>
            {relationshipStatusLabel(detail.relationshipStatus)}
          </StatusBadge>
        }
        breadcrumbs={[
          { href: `/app/workforce?hospitalId=${encodeURIComponent(detail.hospital.id)}`, label: "จัดการเจ้าหน้าที่" },
          { label: "รายละเอียดการทำงาน" },
        ]}
        title={detail.displayName}
        titleIsPersonName
      />

      <div className="space-y-6 pt-8">
        <Panel>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-sm text-text-muted">{isStaff ? "เจ้าหน้าที่โรงพยาบาล" : "อสม."}</p>
              <h2 className="mt-1 text-2xl font-semibold tracking-[-0.03em] text-text">
                <PersonNameText name={detail.displayName} />
              </h2>
            </div>
            <StatusBadge variant={accountStatusVariant(detail.accountStatus)}>
              {accountStatusLabel(detail.accountStatus)}
            </StatusBadge>
          </div>

          <dl className="mt-6 grid gap-4 border-y border-border py-5 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-text-muted">โรงพยาบาล</dt>
              <dd className="mt-1 font-semibold text-text">{detail.hospital.name}</dd>
            </div>
            <div>
              <dt className="text-sm text-text-muted">สถานะโรงพยาบาล</dt>
              <dd className="mt-1 font-semibold text-text">{hospitalStatusLabel(detail.hospital.status)}</dd>
            </div>
            {isStaff ? (
              <div>
                <dt className="text-sm text-text-muted">วิชาชีพ</dt>
                <dd className="mt-1 font-semibold text-text">{professionLabel}</dd>
              </div>
            ) : null}
            <div>
              <dt className="text-sm text-text-muted">สถานะการทำงานกับโรงพยาบาล</dt>
              <dd className="mt-1 font-semibold text-text">
                {relationshipStatusLabel(detail.relationshipStatus)}
              </dd>
            </div>
            {!isStaff ? (
              <div>
                <dt className="text-sm text-text-muted">รายการมอบหมายที่ยังไม่สิ้นสุด</dt>
                <dd className="mt-1 font-semibold text-text">
                  {detail.currentAssignmentCount ?? 0} รายการ
                </dd>
              </div>
            ) : null}
          </dl>
        </Panel>

        {!isStaff && assignedPatients ? (
          <WorkforceOsmAssignedPatientsSection
            currentAssignmentCount={detail.currentAssignmentCount ?? 0}
            relationshipId={detail.relationshipId}
            state={assignedPatients}
          />
        ) : null}

        {detail.viewerScope === "OWNER" ? <WorkforceContactPhoneControl kind={detail.kind} relationshipId={detail.relationshipId} targetHospitalId={detail.hospital.id} expectedUpdatedAt={detail.relationshipUpdatedAt.toISOString()} contactPhone={detail.contactPhone} ended={detail.relationshipStatus === "ENDED"} /> : null}

        <WorkforceManagementControls detail={detail} />
        <Link
          className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          href={`/app/workforce?hospitalId=${encodeURIComponent(detail.hospital.id)}`}
        >
          กลับไปจัดการเจ้าหน้าที่
        </Link>
      </div>
    </div>
  );
}

async function resolveActor() {
  try {
    return await getRequestApplicationActor();
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) {
      redirect("/login");
    }

    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }
}

export default async function WorkforceDetailPage({
  params,
  searchParams,
}: WorkforceDetailPageProps): Promise<React.JSX.Element> {
  await connection();
  const actor = await resolveActor();
  const route = await params;
  const query = searchParams ? await searchParams : {};
  const requestedPatientPage = typeof query.patientsPage === "string"
    ? resolvePatientPage(query.patientsPage)
    : 1;
  let detail: WorkforceDetail;

  try {
    detail = await getWorkforceDetail(actor, route);
  } catch (error: unknown) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      notFound();
    }

    if (error instanceof ForbiddenError) {
      redirect("/app/workforce");
    }

    throw error;
  }

  let assignedPatients: WorkforceOsmAssignedPatientsState | null = null;
  if (detail.kind === "osm") {
    try {
      const page: WorkforceOsmPatientPage = await findPatientsAssignedToOsmInHospital(actor, {
        hospitalId: detail.hospital.id,
        osmUserId: detail.userId,
        page: requestedPatientPage,
      });
      assignedPatients = { status: "READY", page };
    } catch (error: unknown) {
      if (error instanceof ForbiddenError) {
        assignedPatients = { status: "SUMMARY_ONLY" };
      } else if (error instanceof InfrastructureError || error instanceof ValidationError) {
        assignedPatients = { status: "ERROR" };
      } else {
        throw error;
      }
    }
  }

  return <WorkforceDetailView assignedPatients={assignedPatients} detail={detail} />;
}
