import "server-only";

import { Prisma } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { deriveCareStage, type CareStage } from "@/modules/care-tracking/domain/care-stage";
import { PATIENT_PROGRAM_READ_CAPABILITY } from "@/modules/patient-program/policies/patient-program-policy";
import { canPatientRecordStep } from "@/modules/patient-program-rounds/domain/patient-round-recording";
import { roundStepKey, type RoundState, type RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import {
  buildProgramRoundDetail,
  buildProgramRoundsOverview,
  programRoundSelect,
  roundFollowupSummary,
  type ProgramRoundDetail,
} from "@/modules/patient-program-rounds/services/round-query-service";
import { ApplicationError, InfrastructureError } from "@/shared/errors/application-error";

import { assertPatientSelfReadPolicy } from "../policies/patient-self-policy";
import { patientSelfQueryInternals, type PatientSelfQueryDependencies, type PatientSelfRelationshipContext } from "./patient-self-query-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type ServiceProgress = {
  relationshipId: string;
  hospitalName: string;
  stage: CareStage;
  stageLabel: string;
  programId: string | null;
  currentRound: {
    number: number;
    title: string;
    doneItems: number;
    plannedItems: number;
    /** The round's steps in plan order: no recorder names, done notes or skip notes. */
    steps: readonly RoundStepState[];
    /** `roundStepKey` of each TODO step the patient can record now (`canPatientRecordStep`). */
    selfRecordableStepKeys: readonly string[];
    /** Rounds 3-12: the round's behaviour-practice Follow-up is recorded. */
    followupRecorded: boolean;
  } | null;
  /** Opened rounds of the active Program only, with the state the staff strip uses. */
  rounds: Array<{ number: number; state: RoundState; completedAt: Date | null }>;
  /** undefined means the caller has no appointment grant; render no hint of appointment data. */
  nextAppointment?: { scheduledAt: Date } | null;
};

export type OwnServiceProgress = ServiceProgress & {
  relationship: PatientSelfRelationshipContext;
  recordingRound: ProgramRoundDetail | null;
};

/** Shared read facts only. Callers must constrain this selection by their own SELF or exact grant policy. */
export const serviceProgressRelationshipSelect = {
  id: true,
  hospitalNumber: true,
  endedAt: true,
  hospital: { select: { name: true, hospitalCode: true, status: true } },
  baseline: { select: { id: true } },
  _count: { select: { programs: { where: { status: "COMPLETED" } } } },
  programs: {
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    where: { status: "ACTIVE" },
    take: 1,
    select: programRoundSelect,
  },
} satisfies Prisma.PatientHospitalRelationshipSelect;

type ProgressRecord = Prisma.PatientHospitalRelationshipGetPayload<{ select: typeof serviceProgressRelationshipSelect }>;

const PATIENT_STAGE_WORDING: Readonly<Record<CareStage, string>> = {
  NOT_STARTED: "ยังไม่เริ่ม",
  READY_FOR_PROGRAM: "รอเริ่มโปรแกรม",
  IN_ROUND: "กำลังรับบริการ",
  IN_EXTRA_ROUND: "ครั้งเพิ่มเติม",
  AWAITING_AFTER: "รอการประเมินสุดท้าย",
  AWAITING_PROGRAM_END: "รอจบโปรแกรม",
  PROGRAM_COMPLETED: "จบโปรแกรมแล้ว",
  CARE_ENDED: "สิ้นสุดการดูแลแล้ว",
};

/**
 * Drops free text and recorder names that the timeline could otherwise show to a patient or caregiver. The done note
 * is left out entirely (not nulled), so the projection never carries that field.
 */
function toProgressStep({ doneNote, ...step }: RoundStepState): RoundStepState {
  void doneNote;
  return {
    ...step,
    evidence: step.evidence ? { ...step.evidence, byDisplayName: null } : null,
    skip: step.skip ? { ...step.skip, note: null, byDisplayName: null } : null,
  };
}

/** Allowlist projection: never returns recorder names, clinical answers, free-text notes or staff controls. */
export function buildServiceProgress(
  record: ProgressRecord,
  nextAppointment: ServiceProgress["nextAppointment"],
  { readOnly = true }: { readOnly?: boolean } = {},
): { progress: ServiceProgress; recordingRound: ProgramRoundDetail | null } {
  const program = record.programs.find(({ status }) => status === "ACTIVE") ?? null;
  const completed = new Set(program?.roundCompletions.map(({ roundNumber }) => roundNumber));
  const opened = program?.rounds.map(({ roundNumber }) => roundNumber) ?? [];
  const current = opened.find((number) => !completed.has(number)) ?? null;
  const stage = deriveCareStage({
    careEnded: record.endedAt !== null,
    baselineRecorded: record.baseline !== null,
    completedProgramExists: record._count.programs > 0,
    activeProgram: program ? {
      openedRounds: opened.length,
      completedRounds: opened.filter((number) => completed.has(number)).length,
      currentOpenRound: current,
      finalAssessmentRecorded: program.finalAssessment !== null,
    } : null,
  });
  const round = program && current !== null
    ? buildProgramRoundDetail(program, current, { displayName: "" }, {
        canManage: false,
        canSelfRecord: record.endedAt === null && record.hospital.status === "ACTIVE",
        options: { recorderNames: false },
      })
    : null;
  const steps = (round?.status.steps ?? []).map(toProgressStep);
  const openedRounds = new Set(opened);

  return {
    progress: {
      relationshipId: record.id,
      hospitalName: record.hospital.name,
      stage,
      stageLabel: PATIENT_STAGE_WORDING[stage],
      programId: program?.id ?? null,
      currentRound: round ? {
        number: round.roundNumber,
        title: round.title,
        doneItems: steps.filter((step) => step.status === "DONE").length,
        plannedItems: steps.length,
        steps,
        // The hub offers only open (TODO) steps; a skipped step stays with staff/อสม. here.
        selfRecordableStepKeys: steps.filter((step) => step.status === "TODO" && canPatientRecordStep(round, step)).map(roundStepKey),
        followupRecorded: program !== null && roundFollowupSummary(program, round.roundNumber) !== null,
      } : null,
      rounds: program ? buildProgramRoundsOverview(program, { recorderNames: false }).rounds
        .filter((summary) => openedRounds.has(summary.roundNumber))
        .map((summary) => ({ number: summary.roundNumber, state: summary.state, completedAt: summary.completedAt })) : [],
      ...(nextAppointment === undefined ? {} : { nextAppointment }),
    },
    recordingRound: readOnly ? null : round,
  };
}

/** One batched load for all ongoing own Hospitals; neither staff scope nor client-supplied ownership is used. */
export async function getOwnServiceProgress(
  actor: ActorContext | null | undefined,
  dependencies: PatientSelfQueryDependencies & { now?: Date } = {},
): Promise<OwnServiceProgress[]> {
  const input = { actor, capability: PATIENT_PROGRAM_READ_CAPABILITY };
  assertPatientSelfReadPolicy(input);
  const now = dependencies.now ?? new Date();
  if (Number.isNaN(now.getTime())) throw new InfrastructureError("Current service time could not be captured");
  try {
    const person = await (dependencies.database ?? getPrisma()).person.findFirst({
      where: patientSelfQueryInternals.ownPatientWhere(input.actor),
      select: { patientProfile: { select: { hospitalRelationships: {
        where: { endedAt: null, hospital: { is: { status: "ACTIVE" } } },
        orderBy: [{ hospital: { name: "asc" } }, { id: "asc" }],
        select: {
          ...serviceProgressRelationshipSelect,
          appointments: {
            where: { status: "SCHEDULED", scheduledAt: { gte: now } },
            orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: 1,
            select: { scheduledAt: true },
          },
        },
      } } } },
    });
    return (person?.patientProfile?.hospitalRelationships ?? []).map((record) => {
      const { progress, recordingRound } = buildServiceProgress(record, record.appointments[0] ?? null, { readOnly: false });
      return { ...progress, recordingRound, relationship: patientSelfQueryInternals.toRelationshipNavigation(record) };
    });
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("patient-self.getOwnServiceProgress", error, "Patient service progress could not be loaded");
  }
}
