import { createHash } from "node:crypto";

import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
} from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import { patientOsmBulkAssignmentRequestSchema } from "@/modules/patient-assignment/schemas/patient-osm-assignment-schemas";
import { ForbiddenError, ValidationError } from "@/shared/errors/application-error";

import {
  assignOsmToPatients,
  type PatientOsmAssignmentDatabase,
} from "./patient-osm-assignment-service";
import { BulkAssignmentSelectionUnavailableError } from "./patient-osm-bulk-assignment-errors";
import { boundActor, withAuthorizedSession } from "../../../../tests/support/authorized-session-mock";

type AuditRecord = {
  actorUserId: string | null;
  action: string;
  resourceType: string;
  resourceId?: string;
  metadata?: Record<string, string | number | boolean | null>;
};

const mockedAudit = vi.hoisted(() => vi.fn());

const mockedAssignedIntent = vi.hoisted(() => vi.fn());

vi.mock("@/modules/appointments/services/appointment-line-notification-outbox-service", () => ({
  createAppointmentLineNotificationIntent: vi.fn(),
  createPatientOsmAssignmentLineNotificationIntent: mockedAssignedIntent,
}));
vi.mock("@/modules/audit/services/audit-service", () => ({
  recordAuditEvent: vi.fn(),
  recordAuditEvents: mockedAudit,
}));

const hospitalId = "11111111-1111-4111-8111-111111111111";
const otherHospitalId = "99999999-9999-4999-8999-999999999999";
const ownerUserId = "33333333-3333-4333-8333-333333333333";
const osmUserId = "44444444-4444-4444-8444-444444444444";
const nonce = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const now = new Date("2026-08-16T05:00:00.000Z");

function relationshipIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  );
}

function fingerprintOf(ids: readonly string[]): string {
  return createHash("sha256").update([...ids].sort().join(",")).digest("hex");
}

function actorWith(membershipType: MembershipType, overrides: Partial<ActorContext> = {}): ActorContext {
  return boundActor({
    userId: ownerUserId,
    personId: "77777777-7777-4777-8777-777777777777",
    roles: [Role.HOSPITAL],
    hospitalMemberships: [
      {
        hospitalId,
        membershipType,
        profession: null,
        status: MembershipStatus.ACTIVE,
        hospitalStatus: HospitalStatus.ACTIVE,
      },
    ],
    osmHospitalRelationships: [],
    ...overrides,
  });
}

type FakeRelationship = {
  id: string;
  hospitalId: string;
  patientRole: boolean;
  assignments: Array<{ id: string; osmUserId: string; endedAt: Date | null }>;
};

/**
 * Minimal in-memory model of the tables the bulk assignment touches. `$transaction`
 * snapshots the state and restores it when the operation throws, so all-or-nothing
 * behavior is observable.
 */
function createFakeDatabase(input: {
  relationships: FakeRelationship[];
  eligibleOsmUserIds?: string[];
  ownerMembership?: boolean;
  failCreate?: boolean;
  failAudit?: boolean;
  existingAudits?: AuditRecord[];
}) {
  const state = {
    relationships: new Map(
      input.relationships.map((relationship) => [relationship.id, structuredClone(relationship)]),
    ),
    audits: [...(input.existingAudits ?? [])],
  };
  const eligibleOsm = new Set(input.eligibleOsmUserIds ?? [osmUserId]);
  let assignmentSequence = 0;

  function activeAssignments(relationship: FakeRelationship) {
    return relationship.assignments.filter((assignment) => assignment.endedAt === null);
  }

  const transaction = {
    user: {
      findUnique: vi.fn(async () => ({ status: UserStatus.ACTIVE, roles: [{ role: Role.HOSPITAL }] })),
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        eligibleOsm.has(where.id) ? { id: where.id } : null,
      ),
    },
    hospitalMembership: {
      findFirst: vi.fn(async () => (input.ownerMembership === false ? null : { id: "membership" })),
    },
    patientHospitalRelationship: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => {
        const relationship = state.relationships.get(where.id);
        return relationship?.patientRole
          ? { id: relationship.id, hospitalId: relationship.hospitalId }
          : null;
      }),
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.flatMap((id) => {
          const relationship = state.relationships.get(id);
          return relationship?.patientRole
            ? [{
                id: relationship.id,
                hospitalId: relationship.hospitalId,
                osmAssignments: activeAssignments(relationship).slice(0, 1).map(({ id: assignmentId }) => ({
                  id: assignmentId,
                })),
              }]
            : [];
        }),
      ),
    },
    patientOsmAssignment: {
      createManyAndReturn: vi.fn(
        async ({ data }: { data: Array<{ patientHospitalRelationshipId: string; osmUserId: string }> }) => {
          if (input.failCreate) {
            throw new Prisma.PrismaClientKnownRequestError("unique", {
              code: "P2002",
              clientVersion: "test",
            });
          }

          return data.map((row) => {
            assignmentSequence += 1;
            const id = `assignment-${assignmentSequence}`;
            state.relationships
              .get(row.patientHospitalRelationshipId)
              ?.assignments.push({ id, osmUserId: row.osmUserId, endedAt: null });
            return { id, patientHospitalRelationshipId: row.patientHospitalRelationshipId };
          });
        },
      ),
    },
    auditEvent: {
      findFirst: vi.fn(async ({ where }: { where: { action: string; resourceType: string; resourceId: string } }) => {
        const found = state.audits.find(
          (audit) =>
            audit.action === where.action &&
            audit.resourceType === where.resourceType &&
            audit.resourceId === where.resourceId,
        );
        return found ? { actorUserId: found.actorUserId, metadata: found.metadata ?? null } : null;
      }),
    },
  };
  const database = {
    $transaction: vi.fn(async (operation: (client: Prisma.TransactionClient) => Promise<unknown>) => {
      const snapshot = {
        relationships: new Map(
          [...state.relationships].map(([id, relationship]) => [id, structuredClone(relationship)]),
        ),
        audits: [...state.audits],
      };

      try {
        return await operation(withAuthorizedSession(transaction) as unknown as Prisma.TransactionClient);
      } catch (error: unknown) {
        state.relationships = snapshot.relationships;
        state.audits = snapshot.audits;
        throw error;
      }
    }),
  } as unknown as PatientOsmAssignmentDatabase;

  mockedAudit.mockImplementation(async (records: AuditRecord[]) => {
    if (input.failAudit) {
      throw new Error("audit failed");
    }

    state.audits.push(...records);
  });

  return { database, state, transaction };
}

function freeRelationships(ids: readonly string[], overrides: Partial<FakeRelationship> = {}): FakeRelationship[] {
  return ids.map((id) => ({
    id,
    hospitalId,
    patientRole: true,
    assignments: [],
    ...overrides,
  }));
}

function request(ids: readonly string[], overrides: Record<string, unknown> = {}) {
  return {
    hospitalId,
    osmUserId,
    patientHospitalRelationshipIds: [...ids],
    submissionNonce: nonce,
    ...overrides,
  };
}

function activeCount(state: ReturnType<typeof createFakeDatabase>["state"]): number {
  return [...state.relationships.values()].reduce(
    (total, relationship) =>
      total + relationship.assignments.filter((assignment) => assignment.endedAt === null).length,
    0,
  );
}

describe("bulk OSM assignment request schema", () => {
  it("bounds the batch to 1..500 unique patients and requires a nonce", () => {
    const ids = relationshipIds(500);

    expect(patientOsmBulkAssignmentRequestSchema.safeParse(request(ids)).success).toBe(true);
    expect(patientOsmBulkAssignmentRequestSchema.safeParse(request([])).success).toBe(false);
    expect(patientOsmBulkAssignmentRequestSchema.safeParse(request(relationshipIds(501))).success).toBe(false);
    expect(patientOsmBulkAssignmentRequestSchema.safeParse(request([ids[0], ids[0]])).success).toBe(false);
    expect(
      patientOsmBulkAssignmentRequestSchema.safeParse(request(ids.slice(0, 2), { submissionNonce: "x" })).success,
    ).toBe(false);
    expect(
      patientOsmBulkAssignmentRequestSchema.safeParse(request(ids.slice(0, 2), { extra: true })).success,
    ).toBe(false);
  });
});

describe("assignOsmToPatients", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("assigns every selected patient, writes one audit per assignment and one batch marker", async () => {
    const ids = relationshipIds(3);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids) });

    const result = await assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), {
      database,
      now: () => now,
    });

    expect(result).toEqual({ operation: "ASSIGNED", hospitalId, osmUserId, assignedCount: 3 });
    expect(activeCount(state)).toBe(3);
    expect(state.audits.filter(({ action }) => action === "patient.osm_assigned")).toHaveLength(3);
    expect(state.audits.filter(({ action }) => action === "patient.osm_bulk_assigned")).toEqual([
      {
        actorUserId: ownerUserId,
        action: "patient.osm_bulk_assigned",
        resourceType: "PatientOsmBulkAssignment",
        resourceId: nonce,
        metadata: { hospitalId, osmUserId, assignedCount: 3, selectionFingerprint: fingerprintOf(ids) },
      },
    ]);
  });

  it("handles the maximum batch of 500 in one transaction with a bounded timeout", async () => {
    const ids = relationshipIds(500);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids) });

    const result = await assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), {
      database,
      now: () => now,
    });

    expect(result.assignedCount).toBe(500);
    expect(activeCount(state)).toBe(500);
    expect(database.$transaction).toHaveBeenCalledTimes(1);
    expect(state.audits).toHaveLength(501);
    expect(vi.mocked(database.$transaction).mock.calls[0]?.[1]).toMatchObject({ timeout: 60_000 });
  });

  it("assigns for an ACTIVE MEMBER like the OWNER (ADR-0026)", async () => {
    const ids = relationshipIds(2);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids) });

    const result = await assignOsmToPatients(actorWith(MembershipType.MEMBER), request(ids), { database, now: () => now });

    expect(result.assignedCount).toBe(2);
    expect(activeCount(state)).toBe(2);
  });

  it("denies a SUSPENDED MEMBER before touching any patient", async () => {
    const ids = relationshipIds(2);
    const { database, state, transaction } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const suspended = actorWith(MembershipType.MEMBER);

    await expect(
      assignOsmToPatients(
        boundActor({ ...suspended, hospitalMemberships: suspended.hospitalMemberships.map((membership) => ({ ...membership, status: MembershipStatus.SUSPENDED })) }),
        request(ids),
        { database, now: () => now },
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(activeCount(state)).toBe(0);
    expect(transaction.patientHospitalRelationship.findMany).not.toHaveBeenCalled();
  });

  it("denies an actor who owns another hospital only", async () => {
    const ids = relationshipIds(1);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const actor = actorWith(MembershipType.OWNER, {
      hospitalMemberships: [
        {
          hospitalId: otherHospitalId,
          membershipType: MembershipType.OWNER,
          profession: null,
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
    });

    await expect(assignOsmToPatients(actor, request(ids), { database, now: () => now })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(activeCount(state)).toBe(0);
  });

  it("denies a patient of another hospital and rolls back the whole batch", async () => {
    const ids = relationshipIds(3);
    const relationships = freeRelationships(ids);
    relationships[2] = { ...relationships[2]!, hospitalId: otherHospitalId };
    const { database, state } = createFakeDatabase({ relationships });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(activeCount(state)).toBe(0);
    expect(state.audits).toEqual([]);
  });

  it("denies an OSM of another hospital", async () => {
    const ids = relationshipIds(2);
    const { database, state } = createFakeDatabase({
      relationships: freeRelationships(ids),
      eligibleOsmUserIds: [],
    });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(activeCount(state)).toBe(0);
  });

  it("denies self-assignment", async () => {
    const ids = relationshipIds(2);
    const { database, state } = createFakeDatabase({
      relationships: freeRelationships(ids),
      eligibleOsmUserIds: [ownerUserId],
    });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids, { osmUserId: ownerUserId }), {
        database,
        now: () => now,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(activeCount(state)).toBe(0);
  });

  it("rejects a selection that includes an already-assigned patient, without reassigning", async () => {
    const ids = relationshipIds(3);
    const relationships = freeRelationships(ids);
    relationships[1] = {
      ...relationships[1]!,
      assignments: [{ id: "existing", osmUserId: "55555555-5555-4555-8555-555555555555", endedAt: null }],
    };
    const { database, state } = createFakeDatabase({ relationships });

    const rejected = assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now });
    await expect(rejected).rejects.toBeInstanceOf(BulkAssignmentSelectionUnavailableError);
    await expect(rejected).rejects.toMatchObject({ code: "CONFLICT", unavailableRelationshipIds: [ids[1]] });
    expect(activeCount(state)).toBe(1);
    expect(state.relationships.get(ids[1]!)?.assignments).toEqual([
      { id: "existing", osmUserId: "55555555-5555-4555-8555-555555555555", endedAt: null },
    ]);
    expect(state.audits).toEqual([]);
  });

  it("names an unknown or ended patient as unavailable and rolls back", async () => {
    const ids = relationshipIds(3);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids.slice(0, 2)) });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT", unavailableRelationshipIds: [ids[2]] });
    expect(activeCount(state)).toBe(0);
    expect(state.audits).toEqual([]);
  });

  it("names a patient without the patient role as unavailable", async () => {
    const ids = relationshipIds(2);
    const relationships = freeRelationships(ids);
    relationships[0] = { ...relationships[0]!, patientRole: false };
    const { database, state } = createFakeDatabase({ relationships });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT", unavailableRelationshipIds: [ids[0]] });
    expect(activeCount(state)).toBe(0);
  });

  it("names every missing and already-assigned patient at once, sorted, and only submitted ids", async () => {
    const ids = relationshipIds(5);
    const relationships = freeRelationships(ids.slice(0, 4));
    relationships[3] = {
      ...relationships[3]!,
      assignments: [{ id: "existing", osmUserId: "55555555-5555-4555-8555-555555555555", endedAt: null }],
    };
    relationships[0] = {
      ...relationships[0]!,
      assignments: [{ id: "existing-0", osmUserId: "55555555-5555-4555-8555-555555555555", endedAt: null }],
    };
    const { database, state } = createFakeDatabase({ relationships });
    const submitted = [ids[4]!, ids[3]!, ids[2]!, ids[1]!, ids[0]!];

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(submitted), { database, now: () => now }),
    ).rejects.toMatchObject({ unavailableRelationshipIds: [ids[0], ids[3], ids[4]] });
    expect(activeCount(state)).toBe(2);
    expect(state.audits).toEqual([]);
  });

  it("keeps a patient of another Hospital a denial even when others are unavailable", async () => {
    const ids = relationshipIds(3);
    const relationships = freeRelationships(ids.slice(0, 2));
    relationships[1] = { ...relationships[1]!, hospitalId: otherHospitalId };
    const { database, state } = createFakeDatabase({ relationships });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(activeCount(state)).toBe(0);
  });

  it("rolls back every assignment and persists no replay marker when the audit write fails", async () => {
    const ids = relationshipIds(5);
    const { database, state } = createFakeDatabase({
      relationships: freeRelationships(ids),
      failAudit: true,
    });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), {
        database,
        now: () => now,
        transactionRetries: 0,
      }),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    expect(activeCount(state)).toBe(0);
    expect(state.audits).toEqual([]);
  });

  it("maps a unique-index conflict on insert to CONFLICT and assigns nobody", async () => {
    const ids = relationshipIds(5);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids), failCreate: true });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), {
        database,
        now: () => now,
        transactionRetries: 0,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids, { submissionNonce: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }), {
        database,
        now: () => now,
        transactionRetries: 0,
      }),
    ).rejects.not.toBeInstanceOf(BulkAssignmentSelectionUnavailableError);
    expect(activeCount(state)).toBe(0);
    expect(state.audits).toEqual([]);
  });

  it("runs the shared checks and the writes once, not once per patient", async () => {
    const ids = relationshipIds(500);
    const { database, transaction } = createFakeDatabase({ relationships: freeRelationships(ids) });

    await assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now });

    expect(transaction.user.findUnique).toHaveBeenCalledTimes(1);
    expect(transaction.hospitalMembership.findFirst).toHaveBeenCalledTimes(1);
    expect(transaction.user.findFirst).toHaveBeenCalledTimes(1);
    expect(transaction.patientHospitalRelationship.findMany).toHaveBeenCalledTimes(1);
    expect(transaction.patientHospitalRelationship.findFirst).not.toHaveBeenCalled();
    expect(transaction.patientOsmAssignment.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(mockedAudit).toHaveBeenCalledTimes(1);
  });

  it("H-11: queues one notification for the batch, anchored on the lowest relationship id, and none for a replay", async () => {
    const ids = relationshipIds(500);
    const { database, transaction } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const createManyAndReturn = transaction.patientOsmAssignment.createManyAndReturn.getMockImplementation();
    // PostgreSQL does not promise the order of the returned rows.
    transaction.patientOsmAssignment.createManyAndReturn.mockImplementation(async (args) => (await createManyAndReturn?.(args) ?? []).reverse());
    const actor = actorWith(MembershipType.OWNER);

    await assignOsmToPatients(actor, request([...ids].reverse()), { database, now: () => now });
    await assignOsmToPatients(actor, request(ids), { database, now: () => now });

    expect(mockedAssignedIntent.mock.calls).toEqual([[
      expect.anything(),
      { assignmentId: "assignment-1", patientHospitalRelationshipId: ids[0], osmUserId, sourceUpdatedAt: now },
      now,
    ]]);
  });

  it("replays a double submit of the same nonce and selection instead of assigning twice", async () => {
    const ids = relationshipIds(3);
    const { database, state, transaction } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const actor = actorWith(MembershipType.OWNER);

    const first = await assignOsmToPatients(actor, request(ids), { database, now: () => now });
    const second = await assignOsmToPatients(actor, request(ids), { database, now: () => now });

    expect(first.operation).toBe("ASSIGNED");
    expect(second).toEqual({ operation: "REPLAYED", hospitalId, osmUserId, assignedCount: 3 });
    expect(transaction.patientOsmAssignment.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(activeCount(state)).toBe(3);
    expect(state.audits.filter(({ action }) => action === "patient.osm_bulk_assigned")).toHaveLength(1);
  });

  it("replays a reordered selection of the same patients", async () => {
    const ids = relationshipIds(4);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const actor = actorWith(MembershipType.OWNER);

    await assignOsmToPatients(actor, request(ids), { database, now: () => now });
    const replay = await assignOsmToPatients(actor, request([...ids].reverse()), { database, now: () => now });

    expect(replay.operation).toBe("REPLAYED");
    expect(activeCount(state)).toBe(4);
  });

  it("rejects a reused nonce for different patients without claiming success", async () => {
    const first = relationshipIds(3);
    const others = relationshipIds(6).slice(3);
    const { database, state } = createFakeDatabase({ relationships: freeRelationships([...first, ...others]) });
    const actor = actorWith(MembershipType.OWNER);

    await assignOsmToPatients(actor, request(first), { database, now: () => now });

    await expect(
      assignOsmToPatients(actor, request(others), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(activeCount(state)).toBe(3);
    for (const id of others) {
      expect(state.relationships.get(id)?.assignments).toEqual([]);
    }
  });

  it("rejects a reused nonce for a subset or superset of the original selection", async () => {
    const ids = relationshipIds(4);
    const { database } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const actor = actorWith(MembershipType.OWNER);

    await assignOsmToPatients(actor, request(ids.slice(0, 3)), { database, now: () => now });

    await expect(
      assignOsmToPatients(actor, request(ids.slice(0, 2)), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      assignOsmToPatients(actor, request(ids), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects a reused nonce for a different OSM", async () => {
    const ids = relationshipIds(2);
    const otherOsmUserId = "55555555-5555-4555-8555-555555555555";
    const { database, state } = createFakeDatabase({
      relationships: freeRelationships(ids),
      eligibleOsmUserIds: [osmUserId, otherOsmUserId],
    });
    const actor = actorWith(MembershipType.OWNER);

    await assignOsmToPatients(actor, request(ids), { database, now: () => now });

    await expect(
      assignOsmToPatients(actor, request(ids, { osmUserId: otherOsmUserId }), {
        database,
        now: () => now,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(activeCount(state)).toBe(2);
  });

  it("rejects a reused nonce for a different hospital", async () => {
    const ids = relationshipIds(2);
    const { database } = createFakeDatabase({ relationships: freeRelationships(ids) });
    const owner = actorWith(MembershipType.OWNER, {
      hospitalMemberships: [
        ...actorWith(MembershipType.OWNER).hospitalMemberships,
        {
          hospitalId: otherHospitalId,
          membershipType: MembershipType.OWNER,
          profession: null,
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
    });

    await assignOsmToPatients(owner, request(ids), { database, now: () => now });

    await expect(
      assignOsmToPatients(owner, request(ids, { hospitalId: otherHospitalId }), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects a reused nonce from a different actor", async () => {
    const ids = relationshipIds(2);
    const { database } = createFakeDatabase({ relationships: freeRelationships(ids) });

    await assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now });

    await expect(
      assignOsmToPatients(
        actorWith(MembershipType.OWNER, { userId: "66666666-6666-4666-8666-666666666666" }),
        request(ids),
        { database, now: () => now },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it.each<[string, Record<string, unknown> | null]>([
    ["has no metadata", null],
    ["has no fingerprint (legacy marker)", { hospitalId, osmUserId, assignedCount: 3 }],
    ["has a malformed fingerprint", { hospitalId, osmUserId, assignedCount: 3, selectionFingerprint: "xyz" }],
    ["has a non-integer count", { hospitalId, osmUserId, assignedCount: 2.5, selectionFingerprint: "a".repeat(64) }],
  ])("fails closed when the stored replay marker %s", async (_name, metadata) => {
    const ids = relationshipIds(3);
    const { database, state } = createFakeDatabase({
      relationships: freeRelationships(ids),
      existingAudits: [
        {
          actorUserId: ownerUserId,
          action: "patient.osm_bulk_assigned",
          resourceType: "PatientOsmBulkAssignment",
          resourceId: nonce,
          ...(metadata ? { metadata: metadata as AuditRecord["metadata"] } : {}),
        },
      ],
    });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), request(ids), { database, now: () => now }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(activeCount(state)).toBe(0);
  });

  it("rejects malformed input before any database work", async () => {
    const { database } = createFakeDatabase({ relationships: [] });

    await expect(
      assignOsmToPatients(actorWith(MembershipType.OWNER), { hospitalId: "x" }, { database }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(assignOsmToPatients(null, request(relationshipIds(1)), { database })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    expect(database.$transaction).not.toHaveBeenCalled();
  });
});
