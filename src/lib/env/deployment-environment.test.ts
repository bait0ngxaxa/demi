import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkDeploymentEnvironment, DEPLOYMENT_ENVIRONMENT_VARIABLES, isPlaceholderValue } from "./deployment-environment";

const nationalIdKey = Buffer.alloc(32, "n").toString("base64");

const core = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:pass@db.example.org:5432/postgres?sslmode=require&sslaccept=strict",
  DIRECT_URL: "postgresql://user:pass@db.example.org:5432/postgres?sslmode=require&sslaccept=strict",
  IDENTITY_HASH_SECRET: "i".repeat(40),
  DEMI_APP_SIGNING_SECRET: "s".repeat(40),
  NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  SUPABASE_PATIENT_EVIDENCE_BUCKET: "patient-evidence",
  DEMI_HOSPITAL_REPORTING_CURSOR_SECRET: "r".repeat(32),
  DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org",
  DEMI_NATIONAL_ID_KEYS: `1:${nationalIdKey}`,
  DEMI_NATIONAL_ID_KEY_CURRENT: "1",
};

const status = (report: ReturnType<typeof checkDeploymentEnvironment>, name: string) =>
  report.variables.find((variable) => variable.name === name)?.status;

describe("deployment environment check", () => {
  beforeEach(() => {
    for (const name of DEPLOYMENT_ENVIRONMENT_VARIABLES) vi.stubEnv(name, undefined);
    // A developer .env may still carry retired MINI variables; each case sets its own.
    for (const name of Object.keys(process.env).filter((key) => key.startsWith("DEMI_LINE_MINI_APP_"))) vi.stubEnv(name, undefined);
    for (const [name, value] of Object.entries(core)) vi.stubEnv(name, value);
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each(["DATABASE_URL", "DIRECT_URL"])("requires verified TLS in production for %s", (name) => {
    for (const query of ["", "?sslmode=require", "?sslaccept=strict", "?sslmode=require&sslaccept=strict&sslmode=prefer"]) {
      vi.stubEnv(name, "postgresql://localhost/test" + query);
      expect(status(checkDeploymentEnvironment("production"), name)).toBe("INVALID");
      expect(checkDeploymentEnvironment("runtime").valid).toBe(false);
    }
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv(name, "postgresql://localhost/test");
    expect(checkDeploymentEnvironment("runtime").valid).toBe(true);
  });

  it("accepts the runtime core and checks only that group for readiness", () => {
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(true);
    expect(new Set(report.variables.map(({ group }) => group))).toEqual(new Set(["CORE"]));
  });

  it.each([
    ["DATABASE_URL", "mysql://user:pass@db.example.org/x"],
    ["IDENTITY_HASH_SECRET", "too-short"],
    ["DEMI_APP_SIGNING_SECRET", "too-short"],
    ["DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "r".repeat(31)],
    ["DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org/"],
    ["NODE_ENV", "staging"],
    ["SUPABASE_SERVICE_ROLE_KEY", "anon-key"],
  ])("reports %s as invalid without exposing its value", (name, value) => {
    vi.stubEnv(name, value);
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, name)).toBe("INVALID");
    expect(JSON.stringify(report)).not.toContain(value);
  });

  // ADR-0037 NID-D4.
  it.each([
    ["DEMI_NATIONAL_ID_KEYS", `1:${Buffer.alloc(31, "n").toString("base64")}`],
    ["DEMI_NATIONAL_ID_KEYS", `1:${nationalIdKey},1:${Buffer.alloc(32, "m").toString("base64")}`],
    ["DEMI_NATIONAL_ID_KEYS", `0:${nationalIdKey}`],
    ["DEMI_NATIONAL_ID_KEY_CURRENT", "2"],
  ])("reports the national ID keyring variable %s as invalid without exposing it", (name, value) => {
    vi.stubEnv(name, value);
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, name)).toBe("INVALID");
    expect(JSON.stringify(report)).not.toContain(value);
  });

  it("reports a national ID key equal to another secret as invalid", () => {
    const shared = Buffer.alloc(32, "k");
    vi.stubEnv("IDENTITY_HASH_SECRET", shared.toString("utf8"));
    vi.stubEnv("DEMI_NATIONAL_ID_KEYS", `1:${shared.toString("base64")}`);
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, "DEMI_NATIONAL_ID_KEYS")).toBe("INVALID");
  });

  // ADR-0046.
  it("treats the identity hash wrap keys as optional and validates them once set", () => {
    const name = "DEMI_IDENTITY_HASH_WRAP_KEYS";
    const wrapKey = Buffer.alloc(32, "w").toString("base64");
    expect(status(checkDeploymentEnvironment("production"), name)).toBe("UNSET");
    vi.stubEnv(name, `2:${wrapKey}`);
    expect(status(checkDeploymentEnvironment("production"), name)).toBe("OK");
    expect(checkDeploymentEnvironment("production").valid).toBe(true);
    vi.stubEnv(name, `3:${wrapKey}`);
    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(false);
    expect(status(report, name)).toBe("INVALID");
    expect(JSON.stringify(report)).not.toContain(wrapKey);
  });

  it("reports one key used for national IDs and for identity hashes under both names", () => {
    vi.stubEnv("DEMI_IDENTITY_HASH_WRAP_KEYS", `2:${nationalIdKey}`);
    const report = checkDeploymentEnvironment("production");
    expect(status(report, "DEMI_IDENTITY_HASH_WRAP_KEYS")).toBe("INVALID");
    expect(status(report, "DEMI_NATIONAL_ID_KEYS")).toBe("INVALID");
    expect(checkDeploymentEnvironment("runtime").valid).toBe(false);
  });

  it("reports a wrap key equal to another compared secret", () => {
    const shared = Buffer.alloc(32, "r").toString("base64");
    vi.stubEnv("DEMI_IDENTITY_HASH_WRAP_KEYS", `2:${shared}`);
    // The same 32 bytes as the reporting cursor secret of this fixture.
    expect(status(checkDeploymentEnvironment("production"), "DEMI_IDENTITY_HASH_WRAP_KEYS")).toBe("INVALID");
  });

  it.each(["DEMI_NATIONAL_ID_KEYS", "DEMI_NATIONAL_ID_KEY_CURRENT"])("reports a missing %s as MISSING", (name) => {
    vi.stubEnv(name, "");
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, name)).toBe("MISSING");
  });

  it("reports a missing DEMI_APP_SIGNING_SECRET as MISSING", () => {
    vi.stubEnv("DEMI_APP_SIGNING_SECRET", "");
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, "DEMI_APP_SIGNING_SECRET")).toBe("MISSING");
  });

  it.each([
    ["IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "shared-secret-value-".repeat(3)],
    ["DEMI_APP_SIGNING_SECRET", "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "shared-secret-value-".repeat(3)],
    ["IDENTITY_HASH_SECRET", "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "shared-secret-value-".repeat(3)],
    ["IDENTITY_HASH_SECRET", "SUPABASE_SERVICE_ROLE_KEY", "shared-secret-value-".repeat(3)],
    ["DEMI_APP_SIGNING_SECRET", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "shared-secret-value-".repeat(3)],
    ["DEMI_HOSPITAL_REPORTING_CURSOR_SECRET", "SUPABASE_SERVICE_ROLE_KEY", "shared-secret-value-".repeat(3)],
  ])("reports %s and %s sharing one value as INVALID without exposing it", (first, second, value) => {
    vi.stubEnv(first, value);
    vi.stubEnv(second, value);
    for (const profile of ["runtime", "production"] as const) {
      const report = checkDeploymentEnvironment(profile);
      expect(report.valid).toBe(false);
      expect(status(report, first)).toBe("INVALID");
      expect(status(report, second)).toBe("INVALID");
      expect(JSON.stringify(report)).not.toContain(value);
    }
  });

  it("compares secrets as the runtime reads them, ignoring surrounding whitespace", () => {
    vi.stubEnv("DEMI_APP_SIGNING_SECRET", ` ${core.IDENTITY_HASH_SECRET} `);
    const report = checkDeploymentEnvironment("runtime");
    expect(status(report, "IDENTITY_HASH_SECRET")).toBe("INVALID");
    expect(status(report, "DEMI_APP_SIGNING_SECRET")).toBe("INVALID");
  });

  it("validates the LINE Login signing secret alongside the identity secret once LINE is provisioned", () => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-Account");
    vi.stubEnv("DEMI_APP_SIGNING_SECRET", "too-short");
    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(false);
    expect(status(report, "DEMI_APP_SIGNING_SECRET")).toBe("INVALID");
  });

  it("reports a missing core variable as MISSING", () => {
    vi.stubEnv("SUPABASE_PATIENT_EVIDENCE_BUCKET", "");
    const report = checkDeploymentEnvironment("runtime");
    expect(report.valid).toBe(false);
    expect(status(report, "SUPABASE_PATIENT_EVIDENCE_BUCKET")).toBe("MISSING");
  });

  it("does not require deployment labels or optional providers for a production check", () => {
    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(true);
    expect(status(report, "DEMI_LINE_MESSAGING_CHANNEL_SECRET")).toBe("UNSET");
    expect(status(report, "DEMI_SCHEDULER_SECRET")).toBe("UNSET");
    expect(report.variables.some(({ name }) => name === "DEMI_DEPLOYMENT_STAGE")).toBe(false);
  });

  it.each([undefined, "true", "false", "TRUE", "yes"])("checks optional marketing consent configuration %j", (value) => {
    vi.stubEnv("FEATURE_MARKETING_CONSENT", value);
    const report = checkDeploymentEnvironment("production");
    const valid = value === undefined || value === "true" || value === "false";
    expect(report.valid).toBe(valid);
    expect(status(report, "FEATURE_MARKETING_CONSENT")).toBe(value === undefined ? "UNSET" : valid ? "OK" : "INVALID");
  });

  it("allows the explicit National ID test override in production mode", () => {
    vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "true");

    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(true);
    expect(status(report, "DEMI_ALLOW_TEST_NATIONAL_IDS")).toBe("OK");
  });

  it.each(["false", "yes", "TRUE"]) ("reports invalid National ID test flag %j", (value) => {
    vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", value);

    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(value === "false");
    expect(status(report, "DEMI_ALLOW_TEST_NATIONAL_IDS")).toBe(value === "false" ? "OK" : "INVALID");
  });

  it("validates a provisioned LINE Messaging integration as a complete configuration", () => {
    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_SECRET", "channel-secret");

    const incomplete = checkDeploymentEnvironment("production");
    expect(incomplete.valid).toBe(false);
    expect(status(incomplete, "DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN")).toBe("INVALID");
    expect(status(incomplete, "DEMI_LINE_MESSAGING_BOT_USER_ID")).toBe("INVALID");

    vi.stubEnv("DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN", "access-token");
    vi.stubEnv("DEMI_LINE_MESSAGING_BOT_USER_ID", "U1234567890abcdef1234567890abcdef");
    expect(checkDeploymentEnvironment("production").valid).toBe(true);
  });

  it("treats the Workspace LIFF as optional and validates it only once set", () => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-Account");
    expect(status(checkDeploymentEnvironment("production"), "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID")).toBe("UNSET");
    expect(checkDeploymentEnvironment("production").valid).toBe(true);

    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-Workspace");
    expect(status(checkDeploymentEnvironment("production"), "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID")).toBe("OK");
    expect(checkDeploymentEnvironment("runtime").variables.some(({ name }) => name === "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID")).toBe(false);
  });

  it.each(["1234567890-Account", "9999999999-OtherChannel", "not-a-liff-id"])("reports Workspace LIFF %s as invalid without exposing it", (value) => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-Account");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", value);
    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(false);
    expect(status(report, "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID")).toBe("INVALID");
    expect(JSON.stringify(report)).not.toContain(value);
  });

  it("keeps Flex notifications off by default and requires a valid Workspace LIFF once enabled", () => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-Account");
    expect(status(checkDeploymentEnvironment("production"), "DEMI_LINE_FLEX_MESSAGES_ENABLED")).toBe("UNSET");
    expect(checkDeploymentEnvironment("production").valid).toBe(true);

    vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", "false");
    expect(checkDeploymentEnvironment("production").valid).toBe(true);

    vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", "true");
    const withoutWorkspace = checkDeploymentEnvironment("production");
    expect(withoutWorkspace.valid).toBe(false);
    expect(status(withoutWorkspace, "DEMI_LINE_FLEX_MESSAGES_ENABLED")).toBe("INVALID");
    expect(status(withoutWorkspace, "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID")).toBe("INVALID");

    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-Account");
    expect(checkDeploymentEnvironment("production").valid).toBe(false);

    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", "1234567890-Workspace");
    const enabled = checkDeploymentEnvironment("production");
    expect(enabled.valid).toBe(true);
    expect(status(enabled, "DEMI_LINE_FLEX_MESSAGES_ENABLED")).toBe("OK");
  });

  it.each([
    ["a channel secret", "DEMI_LINE_MINI_APP_CHANNEL_SECRET", "leftover-channel-secret-value"],
    ["a keyring", "DEMI_LINE_MINI_APP_CONTEXT_KEYRING", '{"currentKid":"k1"}'],
    ["an empty line", "DEMI_LINE_MINI_APP_ENVIRONMENT", ""],
    ["an unlisted name", "DEMI_LINE_MINI_APP_DISABLED", "true"],
  ])("ADR-0035: fails the production check on a leftover retired MINI variable (%s), naming it only", (_label, name, value) => {
    vi.stubEnv(name, value);
    const report = checkDeploymentEnvironment("production");
    expect(report.valid).toBe(false);
    expect(report.variables).toContainEqual({ name, group: "RETIRED", status: "RETIRED" });
    if (value) expect(JSON.stringify(report)).not.toContain(value);
    expect(DEPLOYMENT_ENVIRONMENT_VARIABLES).not.toContain(name);
  });

  it("does not list retired variables when none is present", () => {
    const report = checkDeploymentEnvironment("production");
    expect(report.variables.some(({ group }) => group === "RETIRED")).toBe(false);
  });

  it.each(["TRUE", "1", "yes"])("rejects the non-boolean Flex flag value %s", (value) => {
    vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", value);
    expect(status(checkDeploymentEnvironment("production"), "DEMI_LINE_FLEX_MESSAGES_ENABLED")).toBe("INVALID");
  });

  it.each([
    ["placeholder-secret", true],
    ["https://prod-origin.placeholder.invalid", true],
    ["0000000000", true],
    ["0000000000-placeholder", true],
    ["U00000000000000000000000000000000", true],
    ["0", false],
    ["false", false],
    ["1234567890", false],
  ])("treats %j as placeholder: %s", (value, expected) => {
    expect(isPlaceholderValue(value)).toBe(expected);
  });
});
