"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmableActionForm } from "@/components/ui/confirmable-action-form";
import { PANEL_COMPACT_BELOW_LG_CLASS_NAME, Panel } from "@/components/ui/panel";
import { useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  APPOINTMENT_CANCELLATION_REQUEST_STATUS_LABELS,
  APPOINTMENT_ACKNOWLEDGEMENT_GUIDANCE,
  APPOINTMENT_CANCELLATION_REQUEST_GUIDANCE,
  APPOINTMENT_INTERACTION_SOURCE_LABELS,
  APPOINTMENT_RESCHEDULE_GUIDANCE,
} from "@/modules/appointments/domain/appointment-interaction-definitions";
import type {
  AppointmentAcknowledgementSummary,
  AppointmentCancellationRequestSummary,
  AppointmentCoordinationSummary,
} from "@/modules/appointments/services/appointment-query-service";
import {
  acknowledgeAppointmentOnBehalfOfPatientAction,
  approveAppointmentCancellationRequestAction,
  recordAppointmentCoordinationAction,
  rejectAppointmentCancellationRequestAction,
  requestAppointmentCancellationOnBehalfOfPatientAction,
} from "@/modules/appointments/transport/server-actions";
import { APPOINTMENT_CANCELLATION_REVIEW_HEADING_ID } from "./pending-request-summary";
import {
  initialAppointmentInteractionActionState,
  type AppointmentInteractionActionState,
} from "@/modules/appointments/transport/action-state";

type AppointmentInteractionControlsProps = {
  relationshipId: string;
  appointmentId: string;
  expectedUpdatedAt: string;
  status: string;
  canProxyPatientActions: boolean;
  canRequestCancellationOnBehalf: boolean;
  canRecordCoordination: boolean;
  canManage: boolean;
  acknowledgement: AppointmentAcknowledgementSummary | null;
  cancellationRequests: AppointmentCancellationRequestSummary[];
  coordinationEvents: AppointmentCoordinationSummary[];
  cancellationRequestNonce: string;
  coordinationSubmissionNonce: string;
};

function formatInteractionTime(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

type Interaction = "acknowledgement" | "cancellation" | "coordination" | "approval" | "rejection";

function ActionError({ state }: { state: AppointmentInteractionActionState }): React.JSX.Element | null {
  return state.status === "ERROR" ? (
    <Alert className="mt-4" variant={state.code === "CONFLICT" ? "warning" : "danger"}>
      {state.message}
    </Alert>
  ) : null;
}

export function AppointmentInteractionControls({
  relationshipId,
  appointmentId,
  expectedUpdatedAt,
  status,
  canProxyPatientActions,
  canRequestCancellationOnBehalf,
  canRecordCoordination,
  canManage,
  acknowledgement,
  cancellationRequests,
  coordinationEvents,
  cancellationRequestNonce,
  coordinationSubmissionNonce,
}: AppointmentInteractionControlsProps): React.JSX.Element | null {
  const router = useRouter();
  const [acknowledgementState, acknowledgeAction, acknowledgementPending, acknowledgementUnknown, resendAcknowledgement] = useMutationActionState<
    AppointmentInteractionActionState,
    FormData
  >(acknowledgeAppointmentOnBehalfOfPatientAction, initialAppointmentInteractionActionState);
  const [cancellationState, cancellationAction, cancellationPending, cancellationUnknown, resendCancellation] = useMutationActionState<
    AppointmentInteractionActionState,
    FormData
  >(requestAppointmentCancellationOnBehalfOfPatientAction, initialAppointmentInteractionActionState);
  const [coordinationState, coordinationAction, coordinationPending, coordinationUnknown, resendCoordination] = useMutationActionState<
    AppointmentInteractionActionState,
    FormData
  >(recordAppointmentCoordinationAction, initialAppointmentInteractionActionState);
  const [approvalState, approvalAction, approvalPending, approvalUnknown] = useMutationActionState<
    AppointmentInteractionActionState,
    FormData
  >(approveAppointmentCancellationRequestAction, initialAppointmentInteractionActionState);
  const [rejectionState, rejectionAction, rejectionPending, rejectionUnknown, resendRejection] = useMutationActionState<
    AppointmentInteractionActionState,
    FormData
  >(rejectAppointmentCancellationRequestAction, initialAppointmentInteractionActionState);

  useEffect(() => {
    if (
      acknowledgementState.status === "SUCCESS" ||
      cancellationState.status === "SUCCESS" ||
      coordinationState.status === "SUCCESS" ||
      approvalState.status === "SUCCESS" ||
      rejectionState.status === "SUCCESS"
    ) {
      router.refresh();
    }
  }, [
    acknowledgementState,
    approvalState,
    cancellationState,
    coordinationState,
    rejectionState,
    router,
  ]);

  const isScheduled = status === "SCHEDULED";
  const pending = acknowledgementPending || (canRequestCancellationOnBehalf && cancellationPending) || coordinationPending || approvalPending || rejectionPending;
  const unknownOutcome = acknowledgementUnknown || (canRequestCancellationOnBehalf && cancellationUnknown) || coordinationUnknown || approvalUnknown || rejectionUnknown;
  // Each action keeps its own last state, so only the latest submission's result is shown.
  const [latest, setLatest] = useState<Interaction | null>(null);
  const settled = !pending && !unknownOutcome ? latest : null;
  const latestState = {
    acknowledgement: acknowledgementState,
    cancellation: cancellationState,
    coordination: coordinationState,
    approval: approvalState,
    rejection: rejectionState,
  };
  const submitAs = (interaction: Interaction, dispatch: (formData: FormData) => void) => (formData: FormData): void => {
    setLatest(interaction);
    dispatch(formData);
  };
  const pendingRequest = cancellationRequests.find((request) => request.status === "PENDING");
  const reviewState = settled === "approval" ? approvalState : settled === "rejection" ? rejectionState : null;
  const reviewWasSuperseded =
    reviewState?.status === "SUCCESS" && reviewState.operation === "CANCELLATION_SUPERSEDED";

  return (
    <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
      <div className="space-y-6">
        <UnknownOutcomeAlert active={acknowledgementUnknown} recovery={{ kind: "resend", onResend: resendAcknowledgement, resending: acknowledgementPending }} />
        <UnknownOutcomeAlert active={coordinationUnknown} recovery={{ kind: "resend", onResend: resendCoordination, resending: coordinationPending }} />
        <UnknownOutcomeAlert active={rejectionUnknown} recovery={{ kind: "resend", onResend: resendRejection, resending: rejectionPending }} />
        <section aria-labelledby="appointment-acknowledgement-heading">
          <h2 className="text-lg font-semibold" id="appointment-acknowledgement-heading">การรับทราบนัดหมาย</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">{APPOINTMENT_ACKNOWLEDGEMENT_GUIDANCE}</p>
          <p className="mt-2 break-words text-sm text-text" role="status">
            {acknowledgement
              ? `รับทราบนัดหมายแล้วโดย ${acknowledgement.recordedByDisplayName ?? APPOINTMENT_INTERACTION_SOURCE_LABELS[acknowledgement.source]} · ${formatInteractionTime(acknowledgement.acknowledgedAt)}`
              : "ยังไม่มีการรับทราบนัดหมายสำหรับกำหนดการนี้"}
          </p>
        </section>
        {canProxyPatientActions ? (
          <section aria-labelledby="appointment-osm-interactions-heading" className="space-y-4">
            <div>
              <h2 className="text-xl font-semibold tracking-[-0.02em]" id="appointment-osm-interactions-heading">
                การประสานงานกับผู้ป่วย
              </h2>
              <p className="mt-2 text-sm leading-6 text-text-muted">บันทึกแทนผู้ป่วย</p>
            </div>

            {acknowledgement ? null : isScheduled ? (
              <form action={submitAs("acknowledgement", acknowledgeAction)}>
                <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
                <input name="appointmentId" type="hidden" value={appointmentId} />
                <input name="expectedUpdatedAt" type="hidden" value={expectedUpdatedAt} />
                <Button className="w-full sm:w-auto" disabled={pending || unknownOutcome} loading={acknowledgementPending} type="submit">
                  {acknowledgementPending ? "กำลังบันทึก..." : "บันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว"}
                </Button>
              </form>
            ) : (
              <p className="text-sm text-text-muted">นัดหมายนี้ไม่อยู่ในสถานะที่รับทราบได้</p>
            )}
            {settled === "acknowledgement" && acknowledgementState.status === "SUCCESS" ? (
              <Alert variant="success">บันทึกการรับทราบแทนผู้ป่วยแล้ว</Alert>
            ) : null}

            {canRequestCancellationOnBehalf ? (
              <>
                <UnknownOutcomeAlert active={cancellationUnknown} recovery={{ kind: "resend", onResend: resendCancellation, resending: cancellationPending }} />
                <p className="text-sm leading-6 text-text-muted">{APPOINTMENT_CANCELLATION_REQUEST_GUIDANCE}</p>

                {pendingRequest ? (
                  <p className="text-sm font-semibold text-text" role="status">
                    {APPOINTMENT_CANCELLATION_REQUEST_STATUS_LABELS[pendingRequest.status]}
                  </p>
                ) : isScheduled ? (
                  <form action={submitAs("cancellation", cancellationAction)}>
                    <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
                    <input name="appointmentId" type="hidden" value={appointmentId} />
                    <input name="expectedUpdatedAt" type="hidden" value={expectedUpdatedAt} />
                    <input name="submissionNonce" type="hidden" value={cancellationRequestNonce} />
                    <Button
                      className="w-full sm:w-auto"
                      disabled={pending || unknownOutcome}
                      loading={cancellationPending}
                      type="submit"
                      variant="secondary"
                    >
                      {cancellationPending ? "กำลังส่งคำขอ..." : "ส่งคำขอยกเลิกแทนผู้ป่วย"}
                    </Button>
                  </form>
                ) : null}
                {settled === "cancellation" && cancellationState.status === "SUCCESS" ? (
                  <Alert variant="success">ส่งคำขอยกเลิกไปยังโรงพยาบาลแล้ว นัดหมายยังไม่ถูกยกเลิก</Alert>
                ) : null}
              </>
            ) : null}
            {isScheduled ? (
              <p className="border-t border-border pt-4 text-sm leading-6 text-text-muted">
                {APPOINTMENT_RESCHEDULE_GUIDANCE}
              </p>
            ) : null}
          </section>
        ) : null}

        {canRecordCoordination ? (
          <section aria-labelledby="appointment-coordination-heading" className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold text-text" id="appointment-coordination-heading">
                บันทึกการประสานงาน
              </h2>
              <p className="mt-1 text-sm leading-6 text-text-muted">
                บันทึกเวลาและผู้ประสานงานเท่านั้น ไม่เปลี่ยนสถานะนัดหรือบันทึกการรับทราบแทนผู้ป่วย
              </p>
            </div>
            <form action={submitAs("coordination", coordinationAction)}>
              <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
              <input name="appointmentId" type="hidden" value={appointmentId} />
              <input name="submissionNonce" type="hidden" value={coordinationSubmissionNonce} />
              <Button className="w-full sm:w-auto" disabled={pending || unknownOutcome} loading={coordinationPending} type="submit" variant="secondary">
                {coordinationPending ? "กำลังบันทึก..." : "บันทึกว่าประสานงานแล้ว"}
              </Button>
            </form>
            {settled === "coordination" && coordinationState.status === "SUCCESS" ? (
              <Alert variant="success">บันทึกเวลาและผู้ประสานงานแล้ว</Alert>
            ) : null}
            {coordinationEvents.length > 0 ? (
              <ul className="space-y-1 text-sm text-text-muted">
                {coordinationEvents.map((event, index) => (
                  <li key={`${event.recordedAt.toISOString()}-${index}`}>
                    ประสานงานโดย {event.recordedByDisplayName ?? "ไม่ระบุชื่อ"} · {formatInteractionTime(event.recordedAt)}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {canManage && pendingRequest ? (
          <section aria-labelledby={APPOINTMENT_CANCELLATION_REVIEW_HEADING_ID} className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold text-text" id={APPOINTMENT_CANCELLATION_REVIEW_HEADING_ID} tabIndex={-1}>
                พิจารณาคำขอยกเลิกนัด
              </h2>
              <p className="text-sm leading-6 text-text-muted">
                การอนุมัติจะยกเลิกนัดหมายทันที ส่วนการปฏิเสธจะคงนัดหมายไว้ตามเดิม
              </p>
              <p className="break-words text-sm text-text-muted">
                ส่งคำขอโดย {pendingRequest.submittedByDisplayName ?? APPOINTMENT_INTERACTION_SOURCE_LABELS[pendingRequest.source]} · {formatInteractionTime(pendingRequest.submittedAt)}
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <ConfirmableActionForm
                action={submitAs("approval", approvalAction)}
                confirmation={{
                  title: "อนุมัติคำขอยกเลิกนัดหรือไม่",
                  description: "เมื่ออนุมัติแล้ว ระบบจะยกเลิกนัดหมายนี้ทันที",
                  confirmLabel: "อนุมัติและยกเลิกนัด",
                  confirmVariant: "destructive",
                }}
                outcome={approvalUnknown ? "unknown" : approvalState.status === "SUCCESS" ? "success" : approvalState.status === "ERROR" ? "error" : "idle"}
                pending={pending}
                resultKey={approvalState}
              >
                <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
                <input name="appointmentId" type="hidden" value={appointmentId} />
                <input name="requestId" type="hidden" value={pendingRequest.requestId} />
                <Button
                  className="w-full sm:w-auto"
                  disabled={pending || unknownOutcome}
                  loading={approvalPending}
                  type="submit"
                >
                  {approvalPending ? "กำลังยกเลิกนัด..." : "อนุมัติและยกเลิกนัด"}
                </Button>
              </ConfirmableActionForm>
              <form action={submitAs("rejection", rejectionAction)}>
                <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
                <input name="appointmentId" type="hidden" value={appointmentId} />
                <input name="requestId" type="hidden" value={pendingRequest.requestId} />
                <Button
                  className="w-full sm:w-auto"
                  disabled={pending || unknownOutcome}
                  loading={rejectionPending}
                  type="submit"
                  variant="secondary"
                >
                  {rejectionPending ? "กำลังบันทึก..." : "ปฏิเสธคำขอ"}
                </Button>
              </form>
            </div>
          </section>
        ) : null}

        {canManage && reviewState?.status === "SUCCESS" ? (
          <Alert variant={reviewWasSuperseded ? "warning" : "success"}>
            {reviewState.operation === "CANCELLATION_APPROVED"
              ? "อนุมัติและยกเลิกนัดหมายแล้ว"
              : reviewState.operation === "CANCELLATION_REJECTED"
                ? "ปฏิเสธคำขอแล้ว โดยไม่เปลี่ยนสถานะนัดหมาย"
                : "คำขอนี้สิ้นผลแล้ว เพราะนัดหมายมีการเปลี่ยนแปลง"}
          </Alert>
        ) : null}

        {cancellationRequests.length > 0 ? (
          <section aria-labelledby="appointment-cancellation-history-heading">
            <h2 className="text-sm font-semibold text-text" id="appointment-cancellation-history-heading">
              คำขอยกเลิกล่าสุด (ไม่เกิน 5 รายการ)
            </h2>
            <ul className="mt-2 space-y-2 text-sm text-text-muted">
              {cancellationRequests.map((request) => (
                <li key={request.requestId}>
                  {APPOINTMENT_CANCELLATION_REQUEST_STATUS_LABELS[request.status]} · {APPOINTMENT_INTERACTION_SOURCE_LABELS[request.source]} · {formatInteractionTime(request.submittedAt)}
                  {request.resolvedByDisplayName
                    ? ` · พิจารณาโดย ${request.resolvedByDisplayName}`
                    : ""}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {settled ? <ActionError state={latestState[settled]} /> : null}
      </div>
    </Panel>
  );
}
