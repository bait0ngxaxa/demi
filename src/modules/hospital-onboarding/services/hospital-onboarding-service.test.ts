import { HospitalStatus } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { InfrastructureError, ValidationError } from "@/shared/errors/application-error";
import {
  PUBLIC_SELF_REGISTRATION_RATE_LIMITS,
  type PublicSelfRegistrationRateLimitCategory,
  type PublicSelfRegistrationRateLimiter,
} from "@/modules/self-registration/services/public-self-registration-rate-limit";

import {
  HospitalOnboardingSubmissionRateLimitedError,
  submitHospitalOnboarding,
  type HospitalOnboardingDatabase,
} from "./hospital-onboarding-service";
import { publicOnboardableHospitalWhere } from "./onboarding-hospital-service";
import { legalAcceptanceFixture, legalTablesMock } from "../../../../tests/support/legal-fixtures";

// The key guard has its own PostgreSQL tests (tests/integration/identity-hash-keys.integration.test.ts).
vi.mock("@/modules/identity/services/identity-hash-key-state", () => ({ assertIdentityHashKeysMatch: vi.fn() }));

const personId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const applicationId = "33333333-3333-4333-8333-333333333333";
const hospitalId = "44444444-4444-4444-8444-444444444444";
const providerSubject = "55555555-5555-4555-8555-555555555555";

/** ADR-0037: the national ID row written inside the applicant identity transaction. */
const nationalIdentityUpsert = vi.fn();

function createDatabase(overrides: {
  existingPerson?: boolean;
  existingApplication?: boolean;
  applicationCreate?: () => Promise<{ id: string }>;
  /** Hospital status re-read inside the application transaction (a concurrent retire). */
  statusAtCommit?: HospitalStatus;
  /** The code names a Hospital outside the onboardable-Parent predicate (e.g. a Parent-created Child). */
  notOnboardable?: boolean;
} = {}): HospitalOnboardingDatabase {
  const statusAtCommit = overrides.statusAtCommit ?? HospitalStatus.PENDING_VERIFICATION;
  nationalIdentityUpsert.mockReset().mockResolvedValue({ personId });
  const transaction = {
    ...legalTablesMock(),
    hospital: {
      // The predicate filters a non-pending Hospital out, as the database would.
      findFirst: vi.fn().mockResolvedValue(statusAtCommit === HospitalStatus.PENDING_VERIFICATION ? { status: statusAtCommit } : null),
    },
    person: {
      create: vi.fn().mockResolvedValue({ id: personId }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    personNationalIdentity: {
      upsert: nationalIdentityUpsert,
    },
    user: {
      create: vi.fn().mockResolvedValue({ id: userId }),
      findUnique: vi.fn().mockResolvedValue({
        authSubject: providerSubject,
        status: "PROVISIONED",
      }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    hospitalOnboardingApplication: {
      create: overrides.applicationCreate ?? vi.fn().mockResolvedValue({ id: applicationId }),
    },
    auditEvent: {
      create: vi.fn().mockResolvedValue({}),
    },
  };

  return {
    ...legalTablesMock(),
    hospital: {
      findFirst: vi.fn().mockResolvedValue(overrides.notOnboardable ? null : { id: hospitalId, status: HospitalStatus.PENDING_VERIFICATION }),
    },
    hospitalOnboardingApplication: {
      findFirst: vi
        .fn()
        .mockResolvedValue(overrides.existingApplication ? { id: applicationId } : null),
    },
    person: {
      findUnique: vi.fn().mockResolvedValue(overrides.existingPerson ? { id: personId } : null),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ authSubject: providerSubject, status: "PROVISIONED" }),
    },
    $transaction: vi.fn(async (callback: (value: typeof transaction) => unknown) => callback(transaction)),
  } as unknown as HospitalOnboardingDatabase;
}

const validInput = {
  hospitalCode: "KANG",
  nationalId: "1000000000009",
  givenName: "สมชาย",
  familyName: "ใจดี",
  password: "correct-horse-battery-staple",
  passwordConfirmation: "correct-horse-battery-staple",
  acceptLegal: legalAcceptanceFixture,
  channel: "WEB" as const,
};

const CLIENT = { ipAddress: "203.0.113.7" };
const NOW = new Date("2026-12-06T03:00:00.000Z");

function allowEverySubmission(): PublicSelfRegistrationRateLimiter {
  return { consume: vi.fn().mockResolvedValue(true) };
}

/** One fixed window per category, counted in memory the way the persisted limiter counts. */
function countingLimiter(seed: Partial<Record<`${PublicSelfRegistrationRateLimitCategory}:${string}`, number>> = {}) {
  const counts = new Map<string, number>(
    Object.entries(seed).filter((entry): entry is [string, number] => typeof entry[1] === "number"),
  );
  return {
    consume: vi.fn(async (category: PublicSelfRegistrationRateLimitCategory, principal: string): Promise<boolean> => {
      const key = `${category}:${principal}`;
      const hits = (counts.get(key) ?? 0) + 1;
      counts.set(key, hits);
      return hits <= PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit;
    }),
  };
}

describe("hospital onboarding submission rate limits", () => {
  it("shares ONBOARD_IP across a /64", async () => {
    const rateLimiter = { consume: vi.fn().mockResolvedValue(false) };
    for (const ipAddress of ["2001:db8::1", "2001:db8::2"]) {
      await expect(submitHospitalOnboarding(validInput, { ipAddress }, { rateLimiter, now: () => NOW }))
        .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
    }
    expect(rateLimiter.consume.mock.calls).toEqual(Array(2).fill(["ONBOARD_IP", "2001:db8:0:0::/64", NOW]));
  });

  it("limits each client IP to ten submissions an hour and the platform to two hundred a day", () => {
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.ONBOARD_IP).toEqual({ limit: 10, windowMs: 60 * 60 * 1000 });
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.ONBOARD_GLOBAL).toEqual({ limit: 200, windowMs: 24 * 60 * 60 * 1000 });
  });

  it("consumes the client IP and global budgets before parsing", async () => {
    const rateLimiter = countingLimiter();

    await expect(submitHospitalOnboarding({ ...validInput, nationalId: "invalid" }, CLIENT, { database: createDatabase(), rateLimiter, now: () => NOW }))
      .rejects.toBeInstanceOf(ValidationError);
    expect(rateLimiter.consume.mock.calls).toEqual([["ONBOARD_IP", CLIENT.ipAddress, NOW], ["ONBOARD_GLOBAL", "GLOBAL", NOW]]);
  });

  it("refuses the 11th submission from one IP within the hour before parsing or any read", async () => {
    const rateLimiter = countingLimiter();
    const provisionIdentity = vi.fn().mockResolvedValue({ userId, authSubject: providerSubject });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(submitHospitalOnboarding(validInput, CLIENT, { database: createDatabase(), rateLimiter, provisionIdentity }))
        .resolves.toEqual({ applicationId, applicantUserId: userId });
    }
    const database = createDatabase();

    await expect(submitHospitalOnboarding({ ...validInput, password: "short" }, CLIENT, { database, rateLimiter, provisionIdentity }))
      .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
    expect(database.hospital.findFirst).not.toHaveBeenCalled();
    expect(database.person.findUnique).not.toHaveBeenCalled();
    expect(provisionIdentity).toHaveBeenCalledTimes(10);
    await expect(submitHospitalOnboarding(validInput, { ipAddress: "203.0.113.8" }, { database: createDatabase(), rateLimiter, provisionIdentity }))
      .resolves.toEqual({ applicationId, applicantUserId: userId });
  });

  it("counts invalid input toward the client IP budget", async () => {
    const rateLimiter = countingLimiter();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(submitHospitalOnboarding({ ...validInput, hospitalCode: "" }, CLIENT, { database: createDatabase(), rateLimiter }))
        .rejects.toBeInstanceOf(ValidationError);
    }

    await expect(submitHospitalOnboarding(validInput, CLIENT, { database: createDatabase(), rateLimiter }))
      .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
  });

  it("refuses the 201st submission of the day from any IP before any read", async () => {
    const rateLimiter = countingLimiter({ "ONBOARD_GLOBAL:GLOBAL": 200 });
    const database = createDatabase();

    await expect(submitHospitalOnboarding(validInput, { ipAddress: "198.51.100.200" }, { database, rateLimiter }))
      .rejects.toBeInstanceOf(HospitalOnboardingSubmissionRateLimitedError);
    expect(database.hospital.findFirst).not.toHaveBeenCalled();
  });

  it.each(["", "x".repeat(65)])("fails closed without a usable client IP (%#) and leaves the budgets alone", async (ipAddress) => {
    const rateLimiter = countingLimiter();
    const database = createDatabase();

    await expect(submitHospitalOnboarding(validInput, { ipAddress }, { database, rateLimiter }))
      .rejects.toBeInstanceOf(InfrastructureError);
    expect(rateLimiter.consume).not.toHaveBeenCalled();
    expect(database.hospital.findFirst).not.toHaveBeenCalled();
  });
});

describe("hospital onboarding application service", () => {
  it("creates a new provisioned applicant and pending application without granting authority", async () => {
    const database = createDatabase();
    const provisionIdentity = vi.fn().mockResolvedValue({ userId, authSubject: providerSubject });

    await expect(
      submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database, provisionIdentity }),
    ).resolves.toEqual({ applicationId, applicantUserId: userId });

    expect(provisionIdentity).toHaveBeenCalledWith({
      userId,
      password: validInput.password,
    });
    // ADR-0037 NID-D6: the national ID is stored with the new Person, encrypted.
    expect(nationalIdentityUpsert).toHaveBeenCalledOnce();
    const [{ create }] = nationalIdentityUpsert.mock.calls[0] as [{ create: Record<string, unknown> }];
    expect(create).toMatchObject({ personId, keyVersion: 1 });
    expect(Buffer.from(create.ciphertext as Uint8Array).toString("utf8")).not.toContain(validInput.nationalId);
    expect(database.hospitalOnboardingApplication.findFirst).toHaveBeenCalledWith({
      where: { hospitalId },
      select: { id: true },
    });
    expect(database.hospital.findFirst).toHaveBeenCalledWith({
      where: { hospitalCode: validInput.hospitalCode, ...publicOnboardableHospitalWhere },
      select: { id: true, status: true },
    });
  });

  it("refuses a known code outside the onboardable-Parent predicate before any account is created (ADR-0018)", async () => {
    const database = createDatabase({ notOnboardable: true });
    const provisionIdentity = vi.fn();

    await expect(submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database, provisionIdentity })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it("fails closed for an existing identity without creating another account", async () => {
    const database = createDatabase({ existingPerson: true });
    const provisionIdentity = vi.fn();

    await expect(
      submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database, provisionIdentity }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(database.$transaction).not.toHaveBeenCalled();
  });

  it("compensates the new Person/User when provider provisioning fails", async () => {
    const database = createDatabase();
    const provisionIdentity = vi
      .fn()
      .mockRejectedValue(new InfrastructureError("provider unavailable"));

    await expect(
      submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database, provisionIdentity }),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

    expect(database.$transaction).toHaveBeenCalledTimes(2);
  });

  it("compensates provider and new identity when application persistence fails", async () => {
    const database = createDatabase({
      applicationCreate: vi.fn().mockRejectedValue(new Error("database unavailable")),
    });
    const provisionIdentity = vi.fn().mockResolvedValue({ userId, authSubject: providerSubject });
    const deleteProviderIdentity = vi.fn().mockResolvedValue(undefined);

    await expect(
      submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(),
        database,
        provisionIdentity,
        deleteProviderIdentity,
      }),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });

    expect(deleteProviderIdentity).toHaveBeenCalledWith(providerSubject);
    expect(database.$transaction).toHaveBeenCalledTimes(3);
  });

  it("refuses and compensates when the Hospital was retired before the application committed", async () => {
    const applicationCreate = vi.fn().mockResolvedValue({ id: applicationId });
    const database = createDatabase({ statusAtCommit: HospitalStatus.RETIRED, applicationCreate });
    const provisionIdentity = vi.fn().mockResolvedValue({ userId, authSubject: providerSubject });
    const deleteProviderIdentity = vi.fn().mockResolvedValue(undefined);

    await expect(
      submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database, provisionIdentity, deleteProviderIdentity }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(applicationCreate).not.toHaveBeenCalled();
    expect(deleteProviderIdentity).toHaveBeenCalledWith(providerSubject);
  });

  it("does not allow a second pending application for a hospital", async () => {
    const database = createDatabase({ existingApplication: true });

    await expect(submitHospitalOnboarding(validInput, CLIENT, { rateLimiter: allowEverySubmission(), database })).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });
});
