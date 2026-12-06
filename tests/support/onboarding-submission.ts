import type { PublicSelfRegistrationRateLimiter } from "@/modules/self-registration/services/public-self-registration-rate-limit";

/** The trusted client address a public Hospital onboarding submission comes from in tests. */
export const ONBOARDING_TEST_CLIENT = { ipAddress: "127.0.0.1" } as const;

/**
 * Submission rate limiting is covered by its own tests; workflow tests and fixtures submit freely, so a shared
 * disposable database never carries one test's budget into another.
 */
export const allowEveryOnboardingSubmission: PublicSelfRegistrationRateLimiter = {
  consume: async (): Promise<boolean> => true,
};
