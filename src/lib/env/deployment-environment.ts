import "server-only";

import { z } from "zod";

import { REPORT_CURSOR_SECRET_MIN_BYTES } from "@/modules/reporting/services/hospital-report-query-service";

import {
  getApplicationPublicOrigin,
  IDENTITY_HASH_WRAP_KEYS_VARIABLES,
  identityHashWrapKeysEnvSchema,
  lineLiffIdEnvSchema,
  lineLoginEnvSchema,
  lineMessagingEnvSchema,
  nationalIdKeyringEnvSchema,
  patientEvidenceStorageEnvSchema,
  resolveLineWorkspaceLiffId,
  serverEnvSchema,
  supabaseAdminEnvSchema,
} from "./server";

/**
 * Deployment configuration check shared by `npm run env:check` and the
 * readiness probe. It evaluates `process.env` with the same schemas and
 * resolvers the runtime uses and reports variable names and statuses only,
 * never values.
 */

export type DeploymentVariableGroup = "CORE" | "OPTIONAL" | "RETIRED";
export type DeploymentVariableStatus = "OK" | "WARN" | "PLACEHOLDER" | "UNSET" | "MISSING" | "INVALID" | "RETIRED";
export type DeploymentEnvironmentProfile = "runtime" | "production" | "preview";

export type DeploymentEnvironmentReport = {
  readonly variables: ReadonlyArray<{ name: string; group: DeploymentVariableGroup; status: DeploymentVariableStatus }>;
  /** No MISSING, INVALID or RETIRED variable in the checked groups. */
  readonly valid: boolean;
  readonly placeholders: readonly string[];
};

const GROUPS: Readonly<Record<Exclude<DeploymentVariableGroup, "RETIRED">, readonly string[]>> = {
  CORE: [
    "NODE_ENV",
    "DATABASE_URL",
    "DIRECT_URL",
    "IDENTITY_HASH_SECRET",
    "DEMI_APP_SIGNING_SECRET",
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_PATIENT_EVIDENCE_BUCKET",
    "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET",
    "DEMI_LINE_PUBLIC_ORIGIN",
    "DEMI_NATIONAL_ID_KEYS",
    "DEMI_NATIONAL_ID_KEY_CURRENT",
  ],
  OPTIONAL: [
    "DEMI_IDENTITY_HASH_WRAP_KEYS",
    "DEMI_ALLOW_TEST_NATIONAL_IDS",
    "FEATURE_MARKETING_CONSENT",
    "DEMI_LINE_LOGIN_CHANNEL_ID",
    "NEXT_PUBLIC_DEMI_LINE_LIFF_ID",
    "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID",
    "DEMI_LINE_FLEX_MESSAGES_ENABLED",
    "DEMI_LINE_LOGIN_CHANNEL_SECRET",
    "DEMI_LINE_MESSAGING_CHANNEL_SECRET",
    "DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN",
    "DEMI_LINE_MESSAGING_BOT_USER_ID",
    "DEMI_SCHEDULER_SECRET",
    "DEMI_LINE_MEDICATION_REMINDERS_WORKER_SECRET",
    "DEMI_LINE_APPOINTMENT_NOTIFICATIONS_WORKER_SECRET",
    "CRON_SECRET",
  ],
};

/** Every variable the server reads at runtime (tests-only variables excluded). */
export const DEPLOYMENT_ENVIRONMENT_VARIABLES: readonly string[] = Object.values(GROUPS).flat();

/**
 * ADR-0035 retired the LINE MINI App. No DEMI code reads these variables; one
 * still present (even empty) would leave a channel secret or keyring on a
 * server unnoticed, so the production check fails and names it, never its value.
 */
const RETIRED_VARIABLE_PREFIX = "DEMI_LINE_MINI_APP_";

function presentRetiredVariables(): string[] {
  return Object.keys(process.env).filter((name) => name.startsWith(RETIRED_VARIABLE_PREFIX)).sort();
}

const LINE_ACCOUNT_VARIABLES = [
  "DEMI_LINE_LOGIN_CHANNEL_ID",
  "NEXT_PUBLIC_DEMI_LINE_LIFF_ID",
  "DEMI_LINE_LOGIN_CHANNEL_SECRET",
] as const;
const LINE_MESSAGING_VARIABLES = [
  "DEMI_LINE_MESSAGING_CHANNEL_SECRET",
  "DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN",
  "DEMI_LINE_MESSAGING_BOT_USER_ID",
] as const;
// Same bound as the HMAC worker and scheduler secret schemas.
const workerSecretSchema = z.string().min(32).max(1024);
const optionalBooleanSchema = z.enum(["true", "false"]).optional();
const lineChannelSecretSchema = z.string().regex(/^[A-Za-z0-9+/=_-]{16,1024}$/u);

/** Example-file convention: a value containing "placeholder", or an all-zero ID. */
export function isPlaceholderValue(value: string): boolean {
  return /placeholder/iu.test(value) || /^(?:U?0{4,}|0{4,}-.*)$/u.test(value);
}

function read(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value;
}

function schemaFailures(schema: z.ZodType, names: readonly string[]): string[] {
  const result = schema.safeParse(Object.fromEntries(names.map((name) => [name, process.env[name]])));
  return result.success ? [] : [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
}

function succeeds(operation: () => unknown): boolean {
  try {
    operation();
    return true;
  } catch {
    return false;
  }
}

/**
 * Secrets and keys that must each be unique: one shared value would let a leak
 * or rotation of one silently affect another. Compared trimmed, as the schemas
 * read them; only names are reported.
 */
const DISTINCT_SECRET_VARIABLES = [
  "IDENTITY_HASH_SECRET",
  "DEMI_APP_SIGNING_SECRET",
  "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
] as const;

function sharedSecretValues(): string[] {
  const namesByValue = new Map<string, string[]>();
  for (const name of DISTINCT_SECRET_VARIABLES) {
    const value = read(name)?.trim();
    if (value === undefined) continue;
    namesByValue.set(value, [...(namesByValue.get(value) ?? []), name]);
  }
  return [...namesByValue.values()].filter((names) => names.length > 1).flat();
}

function invalidCore(): string[] {
  return [
    ...schemaFailures(serverEnvSchema, ["NODE_ENV", "DATABASE_URL", "DIRECT_URL", "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]),
    ...sharedSecretValues(),
    ...schemaFailures(supabaseAdminEnvSchema, ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"]),
    ...schemaFailures(patientEvidenceStorageEnvSchema, ["SUPABASE_PATIENT_EVIDENCE_BUCKET"]),
    ...(Buffer.byteLength(read("DEMI_HOSPITAL_REPORTING_CURSOR_SECRET") ?? "", "utf8") < REPORT_CURSOR_SECRET_MIN_BYTES
      ? ["DEMI_HOSPITAL_REPORTING_CURSOR_SECRET"]
      : []),
    ...(succeeds(getApplicationPublicOrigin) ? [] : ["DEMI_LINE_PUBLIC_ORIGIN"]),
    // ADR-0037 NID-D4: the keyring parses, the current version exists and no key repeats another secret.
    ...schemaFailures(nationalIdKeyringEnvSchema, ["DEMI_NATIONAL_ID_KEYS", "DEMI_NATIONAL_ID_KEY_CURRENT", "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "DEMI_IDENTITY_HASH_WRAP_KEYS"])
      .filter((name) => name === "DEMI_NATIONAL_ID_KEYS" || name === "DEMI_NATIONAL_ID_KEY_CURRENT"),
  ];
}

function invalidProduction(): string[] {
  return [
    ...(process.env.NODE_ENV === "production" ? [] : ["NODE_ENV"]),
  ];
}

function invalidOptional(): string[] {
  // ADR-0046: well-formed, versions 2, 3, … and no key repeats another secret, national ID key or layer.
  const invalid = schemaFailures(identityHashWrapKeysEnvSchema, IDENTITY_HASH_WRAP_KEYS_VARIABLES);
  if (!optionalBooleanSchema.safeParse(read("FEATURE_MARKETING_CONSENT")).success) {
    invalid.push("FEATURE_MARKETING_CONSENT");
  }
  const testNationalIds = read("DEMI_ALLOW_TEST_NATIONAL_IDS");
  if (!optionalBooleanSchema.safeParse(testNationalIds).success) {
    invalid.push("DEMI_ALLOW_TEST_NATIONAL_IDS");
  }

  if (LINE_ACCOUNT_VARIABLES.some((name) => read(name) !== undefined)) {
    invalid.push(...schemaFailures(lineLoginEnvSchema, ["DEMI_LINE_LOGIN_CHANNEL_ID", "DEMI_LINE_PUBLIC_ORIGIN", "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET"]));
    if (!lineLiffIdEnvSchema.safeParse(process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID).success) {
      invalid.push("NEXT_PUBLIC_DEMI_LINE_LIFF_ID");
    }
  }
  // Workspace LIFF is optional; once set it must belong to the Account Login channel and stay distinct.
  if (read("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID") !== undefined &&
      resolveLineWorkspaceLiffId().status !== "CONFIGURED") {
    invalid.push("NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID");
  }
  // ADR-0033 D2: Flex buttons open only the Workspace LIFF, so the flag needs a valid one.
  const flexMessages = read("DEMI_LINE_FLEX_MESSAGES_ENABLED");
  if (!optionalBooleanSchema.safeParse(flexMessages).success) {
    invalid.push("DEMI_LINE_FLEX_MESSAGES_ENABLED");
  } else if (flexMessages === "true" && resolveLineWorkspaceLiffId().status !== "CONFIGURED") {
    invalid.push("DEMI_LINE_FLEX_MESSAGES_ENABLED", "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID");
  }
  if (read("DEMI_LINE_LOGIN_CHANNEL_SECRET") !== undefined &&
      !lineChannelSecretSchema.safeParse(read("DEMI_LINE_LOGIN_CHANNEL_SECRET")).success) {
    invalid.push("DEMI_LINE_LOGIN_CHANNEL_SECRET");
  }
  if (LINE_MESSAGING_VARIABLES.some((name) => read(name) !== undefined)) {
    invalid.push(...schemaFailures(lineMessagingEnvSchema, LINE_MESSAGING_VARIABLES));
  }

  for (const name of ["DEMI_SCHEDULER_SECRET", "DEMI_LINE_MEDICATION_REMINDERS_WORKER_SECRET", "DEMI_LINE_APPOINTMENT_NOTIFICATIONS_WORKER_SECRET", "CRON_SECRET"]) {
    const value = read(name);
    if (value !== undefined && !workerSecretSchema.safeParse(value).success) invalid.push(name);
  }
  return invalid;
}

function hasVerifiedTls(value: string): boolean {
  const params = URL.parse(value)?.searchParams;
  return params !== undefined && params.getAll("sslmode").length === 1 && params.get("sslmode") === "require" &&
    params.getAll("sslaccept").length === 1 && params.get("sslaccept") === "strict" &&
    params.getAll("sslcert").length <= 1 && params.get("sslcert") !== "";
}

export function checkDeploymentEnvironment(profile: DeploymentEnvironmentProfile): DeploymentEnvironmentReport {
  const checked: Array<keyof typeof GROUPS> = profile !== "runtime" ? ["CORE", "OPTIONAL"] : ["CORE"];
  const invalid = new Set([
    ...invalidCore(),
    ...(profile !== "runtime" ? [...invalidProduction(), ...invalidOptional()] : []),
  ]);
  const required = new Set<DeploymentVariableGroup>(["CORE"]);
  const configured = checked.flatMap((group) => GROUPS[group].map((name) => {
    const value = read(name);
    let status: DeploymentVariableStatus;
    if (value === undefined && !invalid.has(name)) status = "UNSET";
    else if (value === undefined) status = required.has(group) ? "MISSING" : "INVALID";
    else if (invalid.has(name)) status = "INVALID";
    else if ((name === "DATABASE_URL" || name === "DIRECT_URL") &&
      (profile !== "runtime" || process.env.NODE_ENV === "production") && !hasVerifiedTls(value)) {
      status = profile === "preview" ? "WARN" : "INVALID";
    } else status = isPlaceholderValue(value) ? "PLACEHOLDER" : "OK";
    return { name, group, status };
  }));
  const retired = profile !== "runtime"
    ? presentRetiredVariables().map((name) => ({ name, group: "RETIRED" as const, status: "RETIRED" as const }))
    : [];
  const variables = [...configured, ...retired];
  return {
    variables,
    valid: variables.every(({ status }) => status !== "MISSING" && status !== "INVALID" && status !== "RETIRED"),
    placeholders: variables.filter(({ status }) => status === "PLACEHOLDER").map(({ name }) => name),
  };
}
