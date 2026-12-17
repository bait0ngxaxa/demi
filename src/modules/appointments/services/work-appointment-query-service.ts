import "server-only";

import { appointmentSource, isOneOffVisitOsm, type AppointmentSource } from "../domain/appointment-service-definitions";
import { appointmentAppointerSelect, toAppointmentAppointer, type AppointmentAppointer } from "../domain/appointment-people";
import type { PatientServiceCode } from "@prisma/client";

import {
  AppointmentCancellationRequestStatus,
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Profession,
  Role,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { isActiveHospitalOperator } from "@/modules/identity/services/hospital-authority";
import { activePatientHospitalRelationshipWhere } from "@/modules/patient-hospital-relationship/domain/patient-hospital-relationship-lifecycle";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  buildNetworkReadableChildHospitalWhere,
  findNetworkPatientReadParent,
  listNetworkScopes,
  recordNetworkPatientRead,
} from "@/modules/hospital-service-areas/services/hospital-network-access";
import { ApplicationError, ForbiddenError, ValidationError } from "@/shared/errors/application-error";

import {
  type AppointmentLocationValue,
  type AppointmentStatusValue,
  type AppointmentTypeValue,
} from "../domain/appointment-definitions";
import { VISIT_OSM_ACCESS_GRACE_MS } from "../policies/appointment-policy";
import {
  WORK_APPOINTMENT_PAGE_SIZE,
  workAppointmentQuerySchema,
  workAppointmentResponsibleSearchSchema,
  type WorkAppointmentFilters,
  type WorkAppointmentQueryInput,
  type WorkAppointmentTab,
} from "../schemas/work-appointment-schemas";
import {
  decodeWorkAppointmentCursor,
  encodeWorkAppointmentCursor,
  type WorkAppointmentCursorContext,
  type WorkAppointmentCursorPosition,
} from "./work-appointment-cursor";
import { searchResponsibleMembers, type AppointmentAssigneePage } from "./appointment-query-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type WorkAppointmentDatabase = PrismaClient | Prisma.TransactionClient;

export type WorkAppointmentQueryDependencies = {
  database?: WorkAppointmentDatabase;
  now?: () => Date;
};

export type WorkAppointmentHospitalScope = {
  hospitalId: string;
  hospitalName: string;
  access: "DIRECT" | "OSM" | "NETWORK";
  canCreate: boolean;
  canResolveRequests: boolean;
  canAcceptAssignments: boolean;
};

export type WorkAppointmentResponsibleOption = {
  userId: string;
  displayName: string;
  profession: Profession | null;
};

export type WorkAppointmentListItem = {
  serviceCode: PatientServiceCode | null;
  source: AppointmentSource;
  isOneOffVisit: boolean;
  appointmentId: string;
  relationshipId: string;
  scheduledAt: Date;
  durationMinutes: number | null;
  type: AppointmentTypeValue;
  locationType: AppointmentLocationValue | null;
  status: AppointmentStatusValue;
  patientDisplayName: string;
  hospitalName: string;
  responsibleDisplayName: string | null;
  responsibleProfession: Profession | null;
  osmAtCreationDisplayName: string | null;
  /** ADR-0027 (AP-5): the assignee อสม. (one assignee: this or the staff member) and "ผู้นัดหมาย". */
  assignedOsmDisplayName: string | null;
  appointer: AppointmentAppointer;
  pendingRequestBadges: {
    reschedule: boolean;
    staleReschedule: boolean;
    cancellation: boolean;
  };
  hasUnassignedOsm: boolean;
  canAcceptAssignment: boolean;
  /** The viewer is this appointment's อสม.; decided by user id, never by display name. */
  isMyVisit: boolean;
  osmAcceptanceStatus: "WAITING" | "ACCEPTED" | "RESCHEDULE_REQUESTED" | "NONE";
};

/** The nearest visits of one อสม. at one Hospital, and how many there are in all. */
export type MyUpcomingOsmVisits = { items: WorkAppointmentListItem[]; totalCount: number };

export type WorkAppointmentPage = {
  hospital: WorkAppointmentHospitalScope;
  hospitals: WorkAppointmentHospitalScope[];
  tab: WorkAppointmentTab;
  filters: WorkAppointmentFilters;
  items: WorkAppointmentListItem[];
  nextCursor: string | null;
  hasNextPage: boolean;
  canCreate: boolean;
  canResolveRequests: boolean;
  canAcceptAssignments: boolean;
  /**
   * The responsible-person filter. A direct operator searches the Hospital's operators on the server and sees the
   * chosen person named even when not on the page; a network or อสม. reader picks from the people on the page.
   */
  responsibleFilter:
    | { mode: "SEARCH"; selected: WorkAppointmentResponsibleOption | null }
    | { mode: "VISIBLE"; options: WorkAppointmentResponsibleOption[] };
};

type ResolvedHospitalScope = {
  hospitalId: string;
  hospitalName: string;
  directRead: boolean;
  osmRead: boolean;
  networkRead: boolean;
  osmCanCreate: boolean;
};

type StoredActor = {
  id: string;
  roles: Role[];
};

const activeDirectMembershipWhere = (actorUserId: string): Prisma.HospitalMembershipWhereInput => ({
  userId: actorUserId,
  status: MembershipStatus.ACTIVE,
  membershipType: { in: [MembershipType.OWNER, MembershipType.MEMBER] },
  user: {
    is: {
      status: UserStatus.ACTIVE,
      roles: { some: { role: Role.HOSPITAL } },
    },
  },
});

function getDatabase(database?: WorkAppointmentDatabase): WorkAppointmentDatabase {
  return database ?? getPrisma();
}

function toDisplayName(person: {
  givenName: string | null;
  familyName: string | null;
}): string {
  const parts = [person.givenName, person.familyName]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));
  return parts.join(" ") || "ไม่ระบุชื่อ";
}

function ensureActor(actor: ActorContext | null | undefined): ActorContext {
  if (!actor) throw new ForbiddenError();
  return actor;
}

async function resolveWorkScopes(
  actor: ActorContext,
  database: WorkAppointmentDatabase,
): Promise<ResolvedHospitalScope[]> {
  const storedActor = await database.user.findUnique({
    where: { id: actor.userId },
    select: {
      id: true,
      status: true,
      roles: { select: { role: true } },
    },
  });

  if (!storedActor || storedActor.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError();
  }

  const persistedActor: StoredActor = {
    id: storedActor.id,
    roles: storedActor.roles.map(({ role }) => role),
  };
  const hasHospitalRole = persistedActor.roles.includes(Role.HOSPITAL);
  const hasOsmRole = persistedActor.roles.includes(Role.OSM);
  const scopes = new Map<string, ResolvedHospitalScope>();
  const order: string[] = [];

  function getOrAdd(hospital: { id: string; name: string }): ResolvedHospitalScope {
    const existing = scopes.get(hospital.id);
    if (existing) return existing;

    const created: ResolvedHospitalScope = {
      hospitalId: hospital.id,
      hospitalName: hospital.name,
      directRead: false,
      osmRead: false,
      networkRead: false,
      osmCanCreate: false,
    };
    scopes.set(hospital.id, created);
    order.push(hospital.id);
    return created;
  }

  if (hasHospitalRole) {
    const directHospitals = await database.hospital.findMany({
      where: {
        status: HospitalStatus.ACTIVE,
        memberships: { some: activeDirectMembershipWhere(persistedActor.id) },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true },
    });

    for (const hospital of directHospitals) {
      getOrAdd(hospital).directRead = true;
    }
  }

  if (hasOsmRole) {
    const osmHospitals = await database.hospital.findMany({
      where: {
        status: HospitalStatus.ACTIVE,
        osmHospitalRelationships: {
          some: {
            userId: persistedActor.id,
            status: MembershipStatus.ACTIVE,
            user: {
              is: {
                status: UserStatus.ACTIVE,
                roles: { some: { role: Role.OSM } },
              },
            },
          },
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: {
        id: true,
        name: true,
        patientRelationships: {
          where: {
            ...activePatientHospitalRelationshipWhere,
            patientProfile: {
              is: {
                person: {
                  is: {
                    user: { is: { roles: { some: { role: Role.PATIENT } } } },
                  },
                },
              },
            },
            osmAssignments: {
              some: {
                osmUserId: persistedActor.id,
                endedAt: null,
              },
            },
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    for (const hospital of osmHospitals) {
      const scope = getOrAdd(hospital);
      scope.osmRead = true;
      scope.osmCanCreate = hospital.patientRelationships.length > 0;
    }
  }

  if (hasHospitalRole) {
    const networkScopes = await listNetworkScopes(database, persistedActor.id, "PATIENT_READ");
    for (const network of networkScopes) {
      for (const child of network.children) {
        getOrAdd(child).networkRead = true;
      }
    }
  }

  return order.map((hospitalId) => scopes.get(hospitalId)).filter(
    (scope): scope is ResolvedHospitalScope => scope !== undefined,
  );
}

function toPublicScope(scope: ResolvedHospitalScope): WorkAppointmentHospitalScope {
  const access = scope.directRead
    ? "DIRECT"
    : scope.osmRead
      ? "OSM"
      : "NETWORK";

  return {
    hospitalId: scope.hospitalId,
    hospitalName: scope.hospitalName,
    access,
    canCreate: scope.directRead || scope.osmCanCreate,
    canResolveRequests: scope.directRead,
    canAcceptAssignments: scope.osmRead,
  };
}

export async function listWorkAppointmentScopes(
  actorInput: ActorContext | null | undefined,
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<WorkAppointmentHospitalScope[]> {
  const actor = ensureActor(actorInput);

  try {
    const database = getDatabase(dependencies.database);
    const scopes = await resolveWorkScopes(actor, database);
    if (scopes.length === 0) throw new ForbiddenError();
    return scopes.map(toPublicScope);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.listWorkAppointmentScopes", error, "Appointment work scopes could not be loaded");
  }
}

function activeOsmAssignmentWhere(
  actorUserId: string,
  hospitalId: string,
): Prisma.PatientOsmAssignmentWhereInput {
  return {
    osmUserId: actorUserId,
    endedAt: null,
    osmUser: {
      is: {
        status: UserStatus.ACTIVE,
        roles: { some: { role: Role.OSM } },
        osmHospitalRelationships: {
          some: {
            hospitalId,
            status: MembershipStatus.ACTIVE,
            hospital: { is: { status: HospitalStatus.ACTIVE } },
          },
        },
      },
    },
  };
}

function currentOsmAssignmentWhere(hospitalId: string): Prisma.PatientOsmAssignmentWhereInput {
  return {
    endedAt: null,
    osmUser: {
      is: {
        status: UserStatus.ACTIVE,
        roles: { some: { role: Role.OSM } },
        osmHospitalRelationships: {
          some: {
            hospitalId,
            status: MembershipStatus.ACTIVE,
            hospital: { is: { status: HospitalStatus.ACTIVE } },
          },
        },
      },
    },
  };
}

function appointmentRelationshipReadWhere(
  actorUserId: string,
  scope: ResolvedHospitalScope,
): Prisma.PatientHospitalRelationshipWhereInput {
  const readPaths: Prisma.PatientHospitalRelationshipWhereInput[] = [];

  if (scope.directRead) {
    readPaths.push({
      hospital: { is: { memberships: { some: activeDirectMembershipWhere(actorUserId) } } },
    });
  }

  if (scope.osmRead) {
    readPaths.push({
      osmAssignments: { some: activeOsmAssignmentWhere(actorUserId, scope.hospitalId) },
    });
  }

  if (scope.networkRead) {
    readPaths.push({
      hospital: {
        is: {
          id: scope.hospitalId,
          ...buildNetworkReadableChildHospitalWhere(actorUserId),
        },
      },
    });
  }

  return {
    ...activePatientHospitalRelationshipWhere,
    hospitalId: scope.hospitalId,
    hospital: { is: { status: HospitalStatus.ACTIVE } },
    patientProfile: {
      is: {
        person: {
          is: {
            user: { is: { roles: { some: { role: Role.PATIENT } } } },
          },
        },
      },
    },
    OR: readPaths,
  };
}

/**
 * ADR-0023 (SR-B) / ADR-0027: a one-off visiting อสม. sees the appointment they visit for, with the same window as
 * `hasOneOffVisitOsmScope`: SCHEDULED and no later than 24 hours past its time. The caller has already
 * resolved the actor as an ACTIVE อสม. of this ACTIVE Hospital (`scope.osmRead`).
 */
function visitOsmAppointmentWhere(
  actorUserId: string,
  scope: ResolvedHospitalScope,
  now: Date,
): Prisma.PatientAppointmentWhereInput {
  return {
    assignedOsmUserId: actorUserId,
    status: "SCHEDULED",
    scheduledAt: { gte: new Date(now.getTime() - VISIT_OSM_ACCESS_GRACE_MS) },
    patientHospitalRelationship: {
      is: {
        ...activePatientHospitalRelationshipWhere,
        hospitalId: scope.hospitalId,
        hospital: { is: { status: HospitalStatus.ACTIVE } },
        patientProfile: {
          is: {
            person: {
              is: {
                user: { is: { roles: { some: { role: Role.PATIENT } } } },
              },
            },
          },
        },
      },
    },
  };
}

/**
 * "นัดที่ฉันต้องไป": the SCHEDULED appointments this อสม. is responsible for, at any location, until the one-off visit
 * window closes. Only narrows a read already scoped by `buildAppointmentWhere`; Work Home's count and the filtered
 * UPCOMING list both use it, so they hold the same appointments.
 */
function myUpcomingVisitWhere(actorUserId: string, now: Date): Prisma.PatientAppointmentWhereInput {
  return {
    assignedOsmUserId: actorUserId,
    status: "SCHEDULED",
    scheduledAt: { gte: new Date(now.getTime() - VISIT_OSM_ACCESS_GRACE_MS) },
  };
}

function bangkokDayStart(value: string): Date {
  return new Date(value + "T00:00:00.000+07:00");
}

function bangkokDayAfter(value: string): Date {
  return new Date(bangkokDayStart(value).getTime() + 24 * 60 * 60 * 1000);
}

function buildAppointmentWhere(
  actorUserId: string,
  scope: ResolvedHospitalScope,
  filters: WorkAppointmentFilters,
  now: Date,
): Prisma.PatientAppointmentWhereInput {
  const scheduledAt: Prisma.DateTimeFilter<"PatientAppointment"> = {};
  if (filters.dateFrom) scheduledAt.gte = bangkokDayStart(filters.dateFrom);
  if (filters.dateTo) scheduledAt.lt = bangkokDayAfter(filters.dateTo);
  if (filters.unassignedOsm || filters.unassigned) scheduledAt.gt = now;

  const relationshipRead: Prisma.PatientAppointmentWhereInput = {
    patientHospitalRelationship: {
      is: appointmentRelationshipReadWhere(actorUserId, scope),
    },
  };

  return {
    AND: [
      scope.osmRead
        ? { OR: [relationshipRead, visitOsmAppointmentWhere(actorUserId, scope, now)] }
        : relationshipRead,
      ...(filters.unassignedOsm
        ? [{ assignedOsmUserId: null, locationType: "HOME_VISIT" as const, status: "SCHEDULED" as const }]
        : []),
      ...(filters.unassigned
        ? [{ assignedOsmUserId: null, responsibleUserId: null, status: "SCHEDULED" as const }]
        : []),
      ...(filters.assignedToMe ? [{ assignedOsmUserId: actorUserId }] : []),
    ],
    ...(Object.keys(scheduledAt).length === 0 ? {} : { scheduledAt }),
    ...(filters.status === undefined ? {} : { status: filters.status }),
    ...(filters.type === undefined ? {} : { type: filters.type }),
    ...(filters.locationType === undefined ? {} : { locationType: filters.locationType }),
    ...(filters.responsibleUserId === undefined
      ? {}
      : { responsibleUserId: filters.responsibleUserId }),
  };
}

function awaitingOsmAcceptanceQuery(
  input: {
    hospitalId?: string;
    actorUserId?: string;
    now: Date;
    filters: WorkAppointmentFilters;
    /**
     * The first `limit` appointments the อสม. has not settled: the acceptance queue plus those whose own reschedule
     * request is still open, the latter also when their time has passed but is not before `since`.
     */
    unsettled?: { since: Date; limit: number };
  },
  aggregate = false,
): Prisma.Sql {
  const dateFrom = input.filters.dateFrom
    ? Prisma.sql`AND appointment."scheduledAt" >= ${bangkokDayStart(input.filters.dateFrom)}`
    : Prisma.empty;
  const dateTo = input.filters.dateTo
    ? Prisma.sql`AND appointment."scheduledAt" < ${bangkokDayAfter(input.filters.dateTo)}`
    : Prisma.empty;
  const status = input.filters.status
    ? Prisma.sql`AND appointment."status"::text = ${input.filters.status}`
    : Prisma.empty;
  const type = input.filters.type
    ? Prisma.sql`AND appointment."type"::text = ${input.filters.type}`
    : Prisma.empty;
  const location = input.filters.locationType
    ? Prisma.sql`AND appointment."locationType"::text = ${input.filters.locationType}`
    : Prisma.empty;
  const responsible = input.filters.responsibleUserId
    ? Prisma.sql`AND appointment."responsibleUserId" = ${input.filters.responsibleUserId}::uuid`
    : Prisma.empty;
  const assignee = input.actorUserId
    ? Prisma.sql`AND appointment."assignedOsmUserId" = ${input.actorUserId}::uuid`
    : Prisma.empty;
  const hospital = input.hospitalId
    ? Prisma.sql`AND hospital."id" = ${input.hospitalId}::uuid`
    : Prisma.empty;
  const openReschedule = Prisma.sql`EXISTS (
        SELECT 1 FROM "PatientAppointmentRescheduleRequest" AS request
        WHERE request."appointmentId" = appointment."id"
          AND request."sourceAppointmentUpdatedAt" = appointment."updatedAt"
          AND request."status" = 'PENDING'
      )`;
  const queue = input.unsettled
    ? Prisma.sql`AND (
        appointment."scheduledAt" > ${input.now}
        OR (appointment."scheduledAt" >= ${input.unsettled.since} AND ${openReschedule})
      )`
    : Prisma.sql`AND appointment."scheduledAt" > ${input.now} AND NOT ${openReschedule}`;
  const limit = input.unsettled ? Prisma.sql`LIMIT ${input.unsettled.limit}` : Prisma.empty;
  return Prisma.sql`
    SELECT ${aggregate ? Prisma.sql`hospital."id" AS "hospitalId", COUNT(*)::int AS "count"` : Prisma.sql`appointment."id"`}
    FROM "PatientAppointment" AS appointment
    JOIN "PatientHospitalRelationship" AS relationship
      ON relationship."id" = appointment."patientHospitalRelationshipId"
    JOIN "Hospital" AS hospital ON hospital."id" = relationship."hospitalId"
    JOIN "User" AS osm ON osm."id" = appointment."assignedOsmUserId" AND osm."status" = 'ACTIVE'
    WHERE hospital."status" = 'ACTIVE'
      -- ADR-0027: the patient's current อสม. or a one-off visiting อสม. (any ACTIVE อสม. of the Hospital, checked
      -- below), at any location; a future SCHEDULED appointment is inside the one-off window.
      AND relationship."endedAt" IS NULL
      AND appointment."status" = 'SCHEDULED'
      ${queue}
      AND appointment."assignedOsmUserId" IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM "OsmHospitalRelationship" AS osmHospital
        WHERE osmHospital."userId" = osm."id"
          AND osmHospital."hospitalId" = hospital."id"
          AND osmHospital."status" = 'ACTIVE'
      )
      AND EXISTS (
        SELECT 1
        FROM "PatientProfile" AS profile
        JOIN "Person" AS person ON person."id" = profile."personId"
        JOIN "User" AS patient ON patient."personId" = person."id"
        JOIN "UserRole" AS patientRole ON patientRole."userId" = patient."id" AND patientRole."role" = 'PATIENT'
        WHERE profile."id" = relationship."patientProfileId"
      )
      AND EXISTS (
        SELECT 1 FROM "UserRole" AS osmRole
        WHERE osmRole."userId" = osm."id" AND osmRole."role" = 'OSM'
      )
      AND NOT EXISTS (
        SELECT 1 FROM "PatientAppointmentAssigneeAcceptance" AS acceptance
        WHERE acceptance."appointmentId" = appointment."id"
          AND acceptance."sourceAppointmentUpdatedAt" = appointment."updatedAt"
      )
      ${hospital}
      ${assignee}
      ${dateFrom}
      ${dateTo}
      ${status}
      ${type}
      ${location}
      ${responsible}
    ${aggregate ? Prisma.sql`GROUP BY hospital."id"` : Prisma.sql`ORDER BY appointment."scheduledAt" ASC, appointment."id" ASC`}
    ${limit}
  `;
}

async function findAppointmentsAwaitingOsmAcceptance(
  database: WorkAppointmentDatabase,
  input: Parameters<typeof awaitingOsmAcceptanceQuery>[0],
): Promise<string[]> {
  const rows = await database.$queryRaw<Array<{ id: string }>>(awaitingOsmAcceptanceQuery(input));
  return rows.map(({ id }) => id);
}

/** Same predicate as the acceptance queue, one aggregate row per Hospital, never appointment IDs. */
export async function countWorkAppointmentAcceptanceByHospital(
  actor: ActorContext,
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<Array<{ hospitalId: string; count: number }>> {
  if (!actor.roles.includes(Role.OSM) || actor.roles.includes(Role.ADMIN)) return [];
  try {
    return await getDatabase(dependencies.database).$queryRaw<Array<{ hospitalId: string; count: number }>>(
      awaitingOsmAcceptanceQuery({ actorUserId: actor.userId, now: dependencies.now?.() ?? new Date(), filters: {} }, true),
    );
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.countAcceptance", error, "Pending appointments could not be counted");
  }
}

/**
 * SQL form of the direct-read PENDING_REQUESTS predicate (`buildAppointmentWhere` with a direct scope and no filters:
 * `appointmentRelationshipReadWhere` + any PENDING reschedule or cancellation request), grouped by Hospital. Prisma
 * `groupBy` cannot group appointments by their relationship's Hospital. Rows are appointments, so an appointment with
 * both request types and duplicate membership rows count once in `count` (EXISTS, no fan-out); the per-kind counts
 * filter the same rows, so such an appointment counts in both of them. Count/list parity is enforced by the
 * PostgreSQL integration suite. Every value is a bound parameter.
 */
function pendingRequestCountByHospitalQuery(actorUserId: string, hospitalIds: readonly string[]): Prisma.Sql {
  const pendingReschedule = Prisma.sql`EXISTS (
    SELECT 1 FROM "PatientAppointmentRescheduleRequest" AS reschedule
    WHERE reschedule."appointmentId" = appointment."id" AND reschedule."status" = 'PENDING'
  )`;
  const pendingCancellation = Prisma.sql`EXISTS (
    SELECT 1 FROM "PatientAppointmentCancellationRequest" AS cancellation
    WHERE cancellation."appointmentId" = appointment."id" AND cancellation."status" = 'PENDING'
  )`;
  return Prisma.sql`
    SELECT hospital."id" AS "hospitalId", COUNT(*)::int AS "count",
      (COUNT(*) FILTER (WHERE ${pendingReschedule}))::int AS "rescheduleCount",
      (COUNT(*) FILTER (WHERE ${pendingCancellation}))::int AS "cancellationCount"
    FROM "PatientAppointment" AS appointment
    JOIN "PatientHospitalRelationship" AS relationship
      ON relationship."id" = appointment."patientHospitalRelationshipId"
    JOIN "Hospital" AS hospital ON hospital."id" = relationship."hospitalId"
    WHERE hospital."id" IN (${Prisma.join(hospitalIds.map((hospitalId) => Prisma.sql`${hospitalId}::uuid`))})
      AND hospital."status" = 'ACTIVE'
      AND relationship."endedAt" IS NULL
      AND EXISTS (
        SELECT 1
        FROM "HospitalMembership" AS membership
        JOIN "User" AS operator ON operator."id" = membership."userId" AND operator."status" = 'ACTIVE'
        JOIN "UserRole" AS operatorRole ON operatorRole."userId" = operator."id" AND operatorRole."role" = 'HOSPITAL'
        WHERE membership."hospitalId" = hospital."id"
          AND membership."userId" = ${actorUserId}::uuid
          AND membership."status" = 'ACTIVE'
          AND membership."membershipType" IN ('OWNER', 'MEMBER')
      )
      AND EXISTS (
        SELECT 1
        FROM "PatientProfile" AS profile
        JOIN "Person" AS person ON person."id" = profile."personId"
        JOIN "User" AS patient ON patient."personId" = person."id"
        JOIN "UserRole" AS patientRole ON patientRole."userId" = patient."id" AND patientRole."role" = 'PATIENT'
        WHERE profile."id" = relationship."patientProfileId"
      )
      AND (${pendingReschedule} OR ${pendingCancellation})
    GROUP BY hospital."id"
  `;
}

export type WorkAppointmentRequestCount = {
  hospitalId: string;
  /** Distinct appointments with any PENDING request: the PENDING_REQUESTS queue length. */
  count: number;
  /** Appointments with a PENDING reschedule request: the `requestType=RESCHEDULE` queue length. */
  rescheduleCount: number;
  /** Appointments with a PENDING cancellation request: the `requestType=CANCELLATION` queue length. */
  cancellationCount: number;
};

/**
 * Distinct appointments per Hospital matching the deduplicated PENDING_REQUESTS list, with the per-kind queue lengths,
 * in one round trip that returns at most one row per requested Hospital and never appointment IDs. Every Hospital
 * must be an ACTIVE direct OWNER/MEMBER scope of the actor; ADMIN never counts Hospital queues. Hospitals with no
 * pending work are returned as 0.
 */
export async function countWorkAppointmentRequestsByHospital(
  actor: ActorContext,
  hospitalIds: readonly string[],
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<WorkAppointmentRequestCount[]> {
  const uniqueHospitalIds = [...new Set(hospitalIds)];
  if (actor.roles.includes(Role.ADMIN) || uniqueHospitalIds.some((hospitalId) => !isActiveHospitalOperator(actor, hospitalId))) {
    throw new ForbiddenError();
  }
  if (uniqueHospitalIds.length === 0) return [];
  try {
    const rows = await getDatabase(dependencies.database).$queryRaw<WorkAppointmentRequestCount[]>(
      pendingRequestCountByHospitalQuery(actor.userId, uniqueHospitalIds),
    );
    const counts = new Map(rows.map((row) => [row.hospitalId, row]));
    return uniqueHospitalIds.map((hospitalId) => {
      const row = counts.get(hospitalId);
      return {
        hospitalId,
        count: row?.count ?? 0,
        rescheduleCount: row?.rescheduleCount ?? 0,
        cancellationCount: row?.cancellationCount ?? 0,
      };
    });
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.countPendingRequests", error, "Pending appointment requests could not be counted");
  }
}

export async function countWorkAppointmentsAwaitingMyAcceptance(
  actorInput: ActorContext | null | undefined,
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<number> {
  const actor = ensureActor(actorInput);
  if (!actor.roles.includes(Role.OSM)) return 0;
  const counts = await countWorkAppointmentAcceptanceByHospital(actor, dependencies);
  return counts.reduce((total, row) => total + row.count, 0);
}

function workAppointmentSelect(hospitalId: string) {
  return {
    id: true,
    assignedOsmUserId: true,
    sourceServiceRequestId: true,
    updatedAt: true,
    responsibleUserId: true,
    patientHospitalRelationshipId: true,
    scheduledAt: true,
    durationMinutes: true,
    type: true,
    serviceCode: true,
    locationType: true,
    status: true,
    responsibleUser: {
      select: {
        person: { select: { givenName: true, familyName: true } },
        memberships: { where: { hospitalId }, select: { profession: true } },
      },
    },
    osmAssignmentAtCreation: {
      select: {
        osmUser: {
          select: {
            person: { select: { givenName: true, familyName: true } },
          },
        },
      },
    },
    assignedOsmUser: { select: { person: { select: { givenName: true, familyName: true } } } },
    createdByUser: { select: appointmentAppointerSelect(hospitalId) },
    patientHospitalRelationship: {
      select: {
        hospital: { select: { name: true } },
        patientProfile: {
          select: {
            person: { select: { givenName: true, familyName: true } },
          },
        },
        osmAssignments: {
          where: currentOsmAssignmentWhere(hospitalId),
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { osmUserId: true },
          take: 1,
        },
      },
    },
    rescheduleRequests: {
      where: { status: AppointmentCancellationRequestStatus.PENDING },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      select: { id: true, sourceAppointmentUpdatedAt: true },
      take: 1,
    },
    assigneeAcceptances: {
      orderBy: [{ sourceAppointmentUpdatedAt: "desc" }, { id: "desc" }],
      select: { sourceAppointmentUpdatedAt: true },
      take: 1,
    },
    cancellationRequests: {
      where: { status: AppointmentCancellationRequestStatus.PENDING },
      orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
      select: { id: true },
      take: 1,
    },
  } satisfies Prisma.PatientAppointmentSelect;
}

type WorkAppointmentRecord = Prisma.PatientAppointmentGetPayload<{
  select: ReturnType<typeof workAppointmentSelect>;
}>;

function toWorkAppointmentItem(record: WorkAppointmentRecord, now: Date, audience?: { hospitalRead: boolean; osmRead: boolean; actorUserId: string }): WorkAppointmentListItem {
  const currentOsmUserId = record.patientHospitalRelationship.osmAssignments[0]?.osmUserId ?? null;
  // ADR-0023 / ADR-0027: the appointment's อสม. is the patient's current one or a one-off visiting อสม.
  const hasCurrentAssignment = record.assignedOsmUserId !== null;
  const hasCurrentAcceptance = hasCurrentAssignment && record.assigneeAcceptances.some(
    (acceptance) => acceptance.sourceAppointmentUpdatedAt.getTime() === record.updatedAt.getTime(),
  );
  const hasCurrentReschedule = hasCurrentAssignment && record.rescheduleRequests.some(
    (request) => request.sourceAppointmentUpdatedAt.getTime() === record.updatedAt.getTime(),
  );
  const hasPendingReschedule = record.rescheduleRequests.length > 0;
  const isWaiting = Boolean(
    hasCurrentAssignment &&
    record.status === "SCHEDULED" &&
    record.scheduledAt.getTime() > now.getTime() &&
    !hasCurrentAcceptance &&
    !hasCurrentReschedule,
  );
  const isMyVisit = Boolean(audience?.osmRead && record.assignedOsmUserId === audience.actorUserId);
  return {
    serviceCode: record.serviceCode,
    source: appointmentSource(record.sourceServiceRequestId),
    isOneOffVisit: Boolean(audience?.hospitalRead || isMyVisit) && isOneOffVisitOsm({
      appointmentOsmUserId: record.assignedOsmUserId,
      assignedOsmUserId: currentOsmUserId,
    }),
    appointmentId: record.id,
    relationshipId: record.patientHospitalRelationshipId,
    scheduledAt: record.scheduledAt,
    durationMinutes: record.durationMinutes,
    type: record.type,
    locationType: record.locationType,
    status: record.status,
    patientDisplayName: toDisplayName(record.patientHospitalRelationship.patientProfile.person),
    hospitalName: record.patientHospitalRelationship.hospital.name,
    responsibleDisplayName: record.responsibleUser
      ? toDisplayName(record.responsibleUser.person)
      : null,
    responsibleProfession: record.responsibleUser?.memberships[0]?.profession ?? null,
    osmAtCreationDisplayName: record.osmAssignmentAtCreation
      ? toDisplayName(record.osmAssignmentAtCreation.osmUser.person)
      : null,
    assignedOsmDisplayName: record.assignedOsmUser ? toDisplayName(record.assignedOsmUser.person) : null,
    appointer: toAppointmentAppointer(record.createdByUser, toDisplayName),
    pendingRequestBadges: {
      reschedule: hasPendingReschedule,
      staleReschedule: hasPendingReschedule && !hasCurrentReschedule,
      cancellation: record.cancellationRequests.length > 0,
    },
    hasUnassignedOsm: Boolean(
      record.assignedOsmUserId === null &&
      record.locationType === "HOME_VISIT" &&
      record.status === "SCHEDULED" &&
      record.scheduledAt.getTime() > now.getTime(),
    ),
    canAcceptAssignment: isWaiting && isMyVisit,
    isMyVisit,
    osmAcceptanceStatus: hasCurrentAcceptance
      ? "ACCEPTED"
      : hasCurrentReschedule && hasCurrentAssignment
        ? "RESCHEDULE_REQUESTED"
        : isWaiting
          ? "WAITING"
          : "NONE",
  };
}

function appointmentCursorWhere(
  position: WorkAppointmentCursorPosition,
  ascending: boolean,
): Prisma.PatientAppointmentWhereInput {
  return ascending
    ? {
        OR: [
          { scheduledAt: { gt: position.sortAt } },
          { scheduledAt: position.sortAt, id: { gt: position.appointmentId } },
        ],
      }
    : {
        OR: [
          { scheduledAt: { lt: position.sortAt } },
          { scheduledAt: position.sortAt, id: { lt: position.appointmentId } },
        ],
      };
}

function pendingRequestCursorWhere(
  position: WorkAppointmentCursorPosition,
): Prisma.PatientAppointmentRescheduleRequestWhereInput {
  const notAfterBoundary = [
    { submittedAt: { lt: position.sortAt } },
    { submittedAt: position.sortAt, appointmentId: { lte: position.appointmentId } },
  ];

  return {
    AND: [
      {
        OR: [
          { submittedAt: { gt: position.sortAt } },
          { submittedAt: position.sortAt, appointmentId: { gt: position.appointmentId } },
        ],
      },
      {
        NOT: {
          appointment: {
            is: {
              OR: [
                {
                  rescheduleRequests: {
                    some: {
                      status: AppointmentCancellationRequestStatus.PENDING,
                      OR: notAfterBoundary,
                    },
                  },
                },
                {
                  cancellationRequests: {
                    some: {
                      status: AppointmentCancellationRequestStatus.PENDING,
                      OR: notAfterBoundary,
                    },
                  },
                },
              ],
            },
          },
        },
      },
    ],
  };
}

function pendingCancellationRequestCursorWhere(
  position: WorkAppointmentCursorPosition,
): Prisma.PatientAppointmentCancellationRequestWhereInput {
  const notAfterBoundary = [
    { submittedAt: { lt: position.sortAt } },
    { submittedAt: position.sortAt, appointmentId: { lte: position.appointmentId } },
  ];

  return {
    AND: [
      {
        OR: [
          { submittedAt: { gt: position.sortAt } },
          { submittedAt: position.sortAt, appointmentId: { gt: position.appointmentId } },
        ],
      },
      {
        NOT: {
          appointment: {
            is: {
              OR: [
                {
                  rescheduleRequests: {
                    some: {
                      status: AppointmentCancellationRequestStatus.PENDING,
                      OR: notAfterBoundary,
                    },
                  },
                },
                {
                  cancellationRequests: {
                    some: {
                      status: AppointmentCancellationRequestStatus.PENDING,
                      OR: notAfterBoundary,
                    },
                  },
                },
              ],
            },
          },
        },
      },
    ],
  };
}

function toPublicHospitalScope(scope: ResolvedHospitalScope): WorkAppointmentHospitalScope {
  return toPublicScope(scope);
}

/**
 * The name of the person the filter is set to: a current operator of the Hospital, or someone who was a member of it
 * (an Appointment keeps its responsible person after they leave). Nobody outside the Hospital is named.
 */
async function findSelectedResponsible(
  database: WorkAppointmentDatabase,
  hospitalId: string,
  userId: string | undefined,
): Promise<WorkAppointmentResponsibleOption | null> {
  if (!userId) return null;
  const membership = await database.hospitalMembership.findFirst({
    where: { hospitalId, userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { userId: true, profession: true, user: { select: { person: { select: { givenName: true, familyName: true } } } } },
  });
  return membership
    ? { userId: membership.userId, displayName: toDisplayName(membership.user.person), profession: membership.profession }
    : null;
}

/**
 * ADR-0027 (AP-1): one page of a selected work Hospital's operators for the list's responsible-person filter. Only a
 * direct operator of that Hospital, as on the list itself, where a network or อสม. reader picks from the page.
 */
export async function searchWorkAppointmentResponsibleFilter(
  actorInput: ActorContext | null | undefined,
  input: unknown,
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<AppointmentAssigneePage<WorkAppointmentResponsibleOption>> {
  const actor = ensureActor(actorInput);
  const parsed = workAppointmentResponsibleSearchSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Work appointment responsible search is invalid");
  try {
    const database = getDatabase(dependencies.database);
    const scopes = await resolveWorkScopes(actor, database);
    const scope = scopes.find(({ hospitalId }) => hospitalId === parsed.data.hospitalId);
    if (!scope?.directRead) throw new ForbiddenError();
    return await searchResponsibleMembers(database, { hospitalId: scope.hospitalId, value: parsed.data.value, page: parsed.data.page });
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.searchWorkAppointmentResponsibleFilter", error, "Responsible Hospital members could not be loaded");
  }
}

function visibleResponsibleOptions(
  records: readonly WorkAppointmentRecord[],
): WorkAppointmentResponsibleOption[] {
  const options = new Map<string, WorkAppointmentResponsibleOption>();
  for (const record of records) {
    if (!record.responsibleUserId || !record.responsibleUser) continue;
    options.set(record.responsibleUserId, {
      userId: record.responsibleUserId,
      displayName: toDisplayName(record.responsibleUser.person),
      profession: record.responsibleUser.memberships[0]?.profession ?? null,
    });
  }
  return [...options.values()].sort((left, right) =>
    left.displayName.localeCompare(right.displayName, "th") || left.userId.localeCompare(right.userId),
  );
}

function parseQuery(input: unknown): WorkAppointmentQueryInput {
  const parsed = workAppointmentQuerySchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Work appointment query is invalid");
  }
  return parsed.data;
}

function buildCursorContext(
  actorId: string,
  scope: ResolvedHospitalScope,
  tab: WorkAppointmentTab,
  filters: WorkAppointmentFilters,
): WorkAppointmentCursorContext {
  return { actorId, hospitalId: scope.hospitalId, tab, filters };
}

async function auditNetworkRead(
  database: WorkAppointmentDatabase,
  actorUserId: string,
  scope: ResolvedHospitalScope,
  records: WorkAppointmentRecord[],
): Promise<void> {
  if (!scope.networkRead || scope.directRead) return;

  const parent = await findNetworkPatientReadParent(database, actorUserId, scope.hospitalId);
  if (!parent) throw new ForbiddenError();

  const uniqueRelationships = new Map<string, string>();
  for (const record of records) {
    const relationshipId = record.patientHospitalRelationshipId;
    // The select is the patient's current OSM (anyone); only the actor's own assignment is a direct OSM read.
    const hasDirectOsmRead = scope.osmRead &&
      record.patientHospitalRelationship.osmAssignments[0]?.osmUserId === actorUserId;
    if (!hasDirectOsmRead) uniqueRelationships.set(relationshipId, relationshipId);
  }

  if (uniqueRelationships.size === 0 && records.length === 0) {
    await recordNetworkPatientRead(database, {
      actorUserId,
      parentHospitalId: parent.id,
      childHospitalId: scope.hospitalId,
      resourceType: "Hospital",
      resourceId: scope.hospitalId,
      scope: "appointment-list",
    });
    return;
  }

  for (const relationshipId of uniqueRelationships.keys()) {
    await recordNetworkPatientRead(database, {
      actorUserId,
      parentHospitalId: parent.id,
      childHospitalId: scope.hospitalId,
      resourceType: "PatientHospitalRelationship",
      resourceId: relationshipId,
      scope: "appointment",
    });
  }
}

export async function listWorkAppointments(
  actorInput: ActorContext | null | undefined,
  input: unknown,
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<WorkAppointmentPage> {
  const actor = ensureActor(actorInput);
  const parsed = parseQuery(input);
  const { hospitalId, tab, cursor, assignedToMe, ...sharedFilters } = parsed;

  try {
    const database = getDatabase(dependencies.database);
    const scopes = await resolveWorkScopes(actor, database);
    if (scopes.length === 0) throw new ForbiddenError();

    const resolvedScope =
      scopes.find(({ hospitalId: candidate }) => candidate === hospitalId) ?? scopes[0];
    if (!resolvedScope) throw new ForbiddenError();
    // Only an อสม. scope has visits of its own; any other scope drops the filter instead of failing.
    const filters: WorkAppointmentFilters = {
      ...sharedFilters,
      ...(assignedToMe && resolvedScope.osmRead ? { assignedToMe } : {}),
    };
    if (tab === "PENDING_REQUESTS" && !resolvedScope.directRead) {
      throw new ForbiddenError();
    }
    if (tab === "AWAITING_MY_ACCEPTANCE" && !resolvedScope.osmRead) {
      throw new ForbiddenError();
    }
    if (filters.awaitingOsmAcceptance && (!resolvedScope.directRead || tab !== "UPCOMING")) {
      throw new ForbiddenError();
    }
    if ((filters.unassignedOsm || filters.unassigned) && (!resolvedScope.directRead || tab !== "UPCOMING")) {
      throw new ForbiddenError();
    }

    const cursorContext = buildCursorContext(actor.userId, resolvedScope, tab, filters);
    const position = decodeWorkAppointmentCursor(cursor, cursorContext);
    const now = dependencies.now?.() ?? new Date();
    const baseWhere = buildAppointmentWhere(actor.userId, resolvedScope, filters, now);
    let waitingAppointmentIds: string[] | null = null;
    if (tab === "AWAITING_MY_ACCEPTANCE") {
      waitingAppointmentIds = await findAppointmentsAwaitingOsmAcceptance(database, {
        hospitalId: resolvedScope.hospitalId,
        actorUserId: actor.userId,
        now,
        filters,
      });
    } else if (filters.awaitingOsmAcceptance) {
      waitingAppointmentIds = await findAppointmentsAwaitingOsmAcceptance(database, {
        hospitalId: resolvedScope.hospitalId,
        now,
        filters,
      });
    }

    let records: WorkAppointmentRecord[] = [];
    let nextCursor: string | null = null;

    if (tab === "PENDING_REQUESTS") {
      const appointmentScope = {
        status: AppointmentCancellationRequestStatus.PENDING,
        appointment: { is: baseWhere },
      };
      // `requestType` narrows the queue to one source; ordering and cursor semantics are those of the merged queue.
      const [reschedules, cancellations] = await Promise.all([
        filters.requestType === "CANCELLATION" ? [] : database.patientAppointmentRescheduleRequest.findMany({
          where: {
            ...appointmentScope,
            ...(position ? pendingRequestCursorWhere(position) : {}),
          },
          orderBy: [{ submittedAt: "asc" }, { appointmentId: "asc" }, { id: "asc" }],
          take: WORK_APPOINTMENT_PAGE_SIZE + 1,
          select: {
            submittedAt: true,
            appointmentId: true,
            appointment: { select: workAppointmentSelect(resolvedScope.hospitalId) },
          },
        }),
        filters.requestType === "RESCHEDULE" ? [] : database.patientAppointmentCancellationRequest.findMany({
          where: {
            ...appointmentScope,
            ...(position ? pendingCancellationRequestCursorWhere(position) : {}),
          },
          orderBy: [{ submittedAt: "asc" }, { appointmentId: "asc" }, { id: "asc" }],
          take: WORK_APPOINTMENT_PAGE_SIZE + 1,
          select: {
            submittedAt: true,
            appointmentId: true,
            appointment: { select: workAppointmentSelect(resolvedScope.hospitalId) },
          },
        }),
      ]);

      const pendingByAppointment = new Map<
        string,
        { submittedAt: Date; record: WorkAppointmentRecord }
      >();
      for (const candidate of [...reschedules, ...cancellations]) {
        const current = pendingByAppointment.get(candidate.appointmentId);
        if (!current || candidate.submittedAt.getTime() < current.submittedAt.getTime()) {
          pendingByAppointment.set(candidate.appointmentId, {
            submittedAt: candidate.submittedAt,
            record: candidate.appointment,
          });
        }
      }

      const pendingRows = [...pendingByAppointment.entries()]
        .map(([appointmentId, value]) => ({ appointmentId, ...value }))
        .sort((left, right) =>
          left.submittedAt.getTime() - right.submittedAt.getTime() ||
          left.appointmentId.localeCompare(right.appointmentId),
        );
      const pageRows = pendingRows.slice(0, WORK_APPOINTMENT_PAGE_SIZE);
      records = pageRows.map(({ record }) => record);
      if (pendingRows.length > WORK_APPOINTMENT_PAGE_SIZE && pageRows.length > 0) {
        const last = pageRows[pageRows.length - 1];
        if (last) {
          nextCursor = encodeWorkAppointmentCursor(
            { sortAt: last.submittedAt, appointmentId: last.appointmentId },
            cursorContext,
          );
        }
      }
    } else {
      const ascending = tab === "UPCOMING" || tab === "AWAITING_MY_ACCEPTANCE";
      const tabWhere: Prisma.PatientAppointmentWhereInput =
        tab === "UPCOMING"
          ? {
              AND: [
                baseWhere,
                ...(waitingAppointmentIds ? [{ id: { in: waitingAppointmentIds } }] : []),
                ...(filters.assignedToMe
                  ? [myUpcomingVisitWhere(actor.userId, now)]
                  : [{ status: "SCHEDULED" as const }, { scheduledAt: { gte: now } }]),
              ],
            }
          : tab === "AWAITING_MY_ACCEPTANCE"
            ? {
                AND: [
                  baseWhere,
                  { id: { in: waitingAppointmentIds ?? [] } },
                  { status: "SCHEDULED" },
                  { scheduledAt: { gte: now } },
                ],
              }
          : {
              AND: [
                baseWhere,
                {
                  OR: [
                    { status: { not: "SCHEDULED" } },
                    { scheduledAt: { lt: now } },
                  ],
                },
              ],
            };
      const where = position
        ? { AND: [tabWhere, appointmentCursorWhere(position, ascending)] }
        : tabWhere;
      const rows = await database.patientAppointment.findMany({
        where,
        orderBy: [{ scheduledAt: ascending ? "asc" : "desc" }, { id: ascending ? "asc" : "desc" }],
        take: WORK_APPOINTMENT_PAGE_SIZE + 1,
        select: workAppointmentSelect(resolvedScope.hospitalId),
      });
      const pageRows = rows.slice(0, WORK_APPOINTMENT_PAGE_SIZE);
      records = pageRows;
      if (rows.length > WORK_APPOINTMENT_PAGE_SIZE && pageRows.length > 0) {
        const last = pageRows[pageRows.length - 1];
        if (last) {
          nextCursor = encodeWorkAppointmentCursor(
            { sortAt: last.scheduledAt, appointmentId: last.id },
            cursorContext,
          );
        }
      }
    }

    await auditNetworkRead(database, actor.userId, resolvedScope, records);
    const responsibleFilter: WorkAppointmentPage["responsibleFilter"] = resolvedScope.directRead
      ? { mode: "SEARCH", selected: await findSelectedResponsible(database, resolvedScope.hospitalId, filters.responsibleUserId) }
      : { mode: "VISIBLE", options: visibleResponsibleOptions(records) };

    const publicScope = toPublicHospitalScope(resolvedScope);
    return {
      hospital: publicScope,
      hospitals: scopes.map(toPublicHospitalScope),
      tab,
      filters,
      items: records.map((record) => toWorkAppointmentItem(record, now, { hospitalRead: resolvedScope.directRead || resolvedScope.networkRead, osmRead: resolvedScope.osmRead, actorUserId: actor.userId })),
      nextCursor,
      hasNextPage: nextCursor !== null,
      canCreate: publicScope.canCreate,
      canResolveRequests: publicScope.canResolveRequests,
      canAcceptAssignments: publicScope.canAcceptAssignments,
      responsibleFilter,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.listWorkAppointments", error, "Work appointments could not be loaded");
  }
}

/**
 * Work Home "นัดเยี่ยมของฉัน": the nearest appointments this อสม. must go to at one Hospital, those still waiting for
 * their answer first. Reads the same scope as the work list; a Hospital where the actor is not an ACTIVE อสม. is empty.
 */
export async function listMyUpcomingOsmVisits(
  actorInput: ActorContext | null | undefined,
  { hospitalId, limit = 3 }: { hospitalId: string; limit?: number },
  dependencies: WorkAppointmentQueryDependencies = {},
): Promise<MyUpcomingOsmVisits> {
  const actor = ensureActor(actorInput);

  try {
    const database = getDatabase(dependencies.database);
    const scope = (await resolveWorkScopes(actor, database)).find((candidate) => candidate.hospitalId === hospitalId);
    if (!scope?.osmRead) return { items: [], totalCount: 0 };

    const now = dependencies.now?.() ?? new Date();
    const where: Prisma.PatientAppointmentWhereInput = {
      AND: [buildAppointmentWhere(actor.userId, scope, {}, now), myUpcomingVisitWhere(actor.userId, now)],
    };
    const [totalCount, unsettledIds] = await Promise.all([
      database.patientAppointment.count({ where }),
      findAppointmentsAwaitingOsmAcceptance(database, {
        hospitalId: scope.hospitalId,
        actorUserId: actor.userId,
        now,
        filters: {},
        unsettled: { since: new Date(now.getTime() - VISIT_OSM_ACCESS_GRACE_MS), limit },
      }),
    ]);
    const read = (idWhere: Prisma.PatientAppointmentWhereInput, take: number): Promise<WorkAppointmentRecord[]> =>
      take > 0
        ? database.patientAppointment.findMany({
            where: { AND: [where, idWhere] },
            orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
            take,
            select: workAppointmentSelect(scope.hospitalId),
          })
        : Promise.resolve([]);
    const unsettled = await read({ id: { in: unsettledIds } }, unsettledIds.length);
    const settled = await read({ id: { notIn: unsettledIds } }, limit - unsettled.length);

    return {
      items: [...unsettled, ...settled].map((record) => toWorkAppointmentItem(record, now, {
        hospitalRead: scope.directRead || scope.networkRead, osmRead: scope.osmRead, actorUserId: actor.userId,
      })),
      totalCount,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("appointments.listMyUpcomingOsmVisits", error, "Upcoming visits could not be loaded");
  }
}

export const workAppointmentQueryInternals = {
  activeDirectMembershipWhere,
  activeOsmAssignmentWhere,
  appointmentRelationshipReadWhere,
  bangkokDayAfter,
  bangkokDayStart,
  buildAppointmentWhere,
  resolveWorkScopes,
  toDisplayName,
  toWorkAppointmentItem,
};
