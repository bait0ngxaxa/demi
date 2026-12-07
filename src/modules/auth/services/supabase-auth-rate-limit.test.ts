import { AuthApiError, AuthError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InfrastructureError } from "@/shared/errors/application-error";

import {
  AuthProviderRateLimitedError,
  isSupabaseAuthRateLimited,
  supabaseAuthRateLimited,
} from "./supabase-auth-rate-limit";

describe("Supabase Auth rate-limit detection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["the documented API response", new AuthApiError("Request rate limit reached", 429, "over_request_rate_limit")],
    ["a 429 status without a code", new AuthApiError("Too many requests", 429, undefined)],
    ["the rate-limit code without an HTTP status", new AuthError("Request rate limit reached", undefined, "over_request_rate_limit")],
  ])("recognizes %s", (_label, error) => {
    expect(isSupabaseAuthRateLimited(error)).toBe(true);
  });

  it.each([
    ["invalid credentials", new AuthApiError("Invalid login credentials", 400, "invalid_credentials")],
    ["an email send limit", new AuthApiError("Email rate limit exceeded", 400, "over_email_send_rate_limit")],
    ["a provider outage", new AuthRetryableFetchError("Service unavailable", 503)],
    ["a plain error with status 429", Object.assign(new Error("Too many requests"), { status: 429, code: "over_request_rate_limit" })],
    ["a non-error value", { status: 429 }],
    ["no error", null],
  ])("does not treat %s as a provider rate limit", (_label, error) => {
    expect(isSupabaseAuthRateLimited(error)).toBe(false);
  });

  it("records one identifier-free signal and returns an infrastructure error", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const error = supabaseAuthRateLimited("PASSWORD_LOGIN");

    expect(error).toBeInstanceOf(AuthProviderRateLimitedError);
    expect(error).toBeInstanceOf(InfrastructureError);
    expect(error.message).toBe("Authentication provider is rate limited");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("supabase_auth_rate_limited", { operation: "PASSWORD_LOGIN" });
  });
});
