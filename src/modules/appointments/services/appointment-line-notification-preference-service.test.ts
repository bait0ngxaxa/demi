import { Prisma, Role, type PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ConflictError, ForbiddenError, InfrastructureError } from "@/shared/errors/application-error";

import { appointmentLineNotificationPreferenceInternals, setOwnAppointmentLineNotificationPreference } from "./appointment-line-notification-preference-service";

afterEach(() => vi.restoreAllMocks());

describe("appointment LINE opt-in binding generation", () => {
  const currentBinding = [{ id: "binding-current", lifecycleVersion: 3, lineUserId: "synthetic-line-user" }];

  it("requires explicit enabled preference for exactly the current binding generation", () => {
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: true,
      bindingId: "binding-current",
      bindingLifecycleVersion: 3,
    }, currentBinding)).toBe(true);
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding(null, currentBinding)).toBe(false);
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: false,
      bindingId: "binding-current",
      bindingLifecycleVersion: 3,
    }, currentBinding)).toBe(false);
  });

  it("invalidates previous opt-in on unlink, relink, duplicate, or missing LINE authority", () => {
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: true,
      bindingId: "binding-current",
      bindingLifecycleVersion: 2,
    }, currentBinding)).toBe(false);
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: true,
      bindingId: "binding-old",
      bindingLifecycleVersion: 3,
    }, currentBinding)).toBe(false);
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: true,
      bindingId: "binding-current",
      bindingLifecycleVersion: 3,
    }, [...currentBinding, { id: "binding-conflict", lifecycleVersion: 1, lineUserId: "synthetic-2" }])).toBe(false);
    expect(appointmentLineNotificationPreferenceInternals.isPreferenceEnabledForCurrentBinding({
      enabled: true,
      bindingId: "binding-current",
      bindingLifecycleVersion: 3,
    }, [{ id: "binding-current", lifecycleVersion: 3, lineUserId: null }])).toBe(false);
  });
});

describe("appointment LINE preference transaction failures", () => {
  const actor: ActorContext = { userId: "11111111-1111-4111-8111-111111111111", personId: "22222222-2222-4222-8222-222222222222", roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  const known = (code: string, meta?: Record<string, unknown>) => new Prisma.PrismaClientKnownRequestError("private database detail", { code, clientVersion: "test", meta });

  it.each([
    ["write conflict", known("P2034"), 3, ConflictError],
    ["raw serialization failure", known("P2010", { code: "40001" }), 3, ConflictError],
    ["raw deadlock", known("P2010", { code: "40P01" }), 3, ConflictError],
    ["concurrent first opt-in", known("P2002", { modelName: "LineAppointmentNotificationPreference", target: ["userId"] }), 3, ConflictError],
    ["unidentified unique violation", known("P2002"), 1, ConflictError],
    ["foreign key violation", known("P2003"), 1, InfrastructureError],
    ["refusal", new ForbiddenError(), 1, ForbiddenError],
  ])("answers a lasting %s with a safe error", async (_name, failure, attempts, expected) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const transaction = vi.fn().mockRejectedValue(failure);
    const error = await setOwnAppointmentLineNotificationPreference(actor, true, { database: { $transaction: transaction } as unknown as PrismaClient }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(expected);
    expect((error as Error).message).not.toContain("private");
    expect(transaction).toHaveBeenCalledTimes(attempts);
  });
});
