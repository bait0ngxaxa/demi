import "server-only";

import { z } from "zod";

const postgresUrlSchema = z
  .url()
  .refine((value) => value.startsWith("postgres://") || value.startsWith("postgresql://"), {
    message: "Database connection URL must be a PostgreSQL connection URL",
  });

/**
 * IDENTITY_HASH_SECRET keys persistent identity hashes. DEMI_APP_SIGNING_SECRET
 * keys short-lived cursors, rate-limit buckets and request bindings and may be
 * rotated at any time. The two must never be the same key.
 */
const identityHashSecretSchema = z.string().trim().min(32);
const appSigningSecretSchema = z.string().trim().min(32);
const DISTINCT_APP_SIGNING_SECRET_MESSAGE = "DEMI_APP_SIGNING_SECRET must differ from IDENTITY_HASH_SECRET";

function appSigningSecretIsDistinct(value: {
  IDENTITY_HASH_SECRET: string;
  DEMI_APP_SIGNING_SECRET: string;
}): boolean {
  return value.DEMI_APP_SIGNING_SECRET !== value.IDENTITY_HASH_SECRET;
}

export const serverEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: postgresUrlSchema,
    DIRECT_URL: postgresUrlSchema,
    IDENTITY_HASH_SECRET: identityHashSecretSchema,
    DEMI_APP_SIGNING_SECRET: appSigningSecretSchema,
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().trim().min(1),
  })
  .refine(appSigningSecretIsDistinct, {
    path: ["DEMI_APP_SIGNING_SECRET"],
    message: DISTINCT_APP_SIGNING_SECRET_MESSAGE,
  });

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * ADR-0037 NID-D4: the national ID keyring. `DEMI_NATIONAL_ID_KEYS` is a comma-separated list of
 * `version:base64key` entries, each key exactly 32 bytes; `DEMI_NATIONAL_ID_KEY_CURRENT` names the version that
 * encrypts new rows. Rows are decrypted with the version they were written with, so an old version stays listed
 * until its rows are re-encrypted. No key may equal IDENTITY_HASH_SECRET or DEMI_APP_SIGNING_SECRET.
 */
export const NATIONAL_ID_KEY_BYTES = 32;
const NATIONAL_ID_KEY_ENTRY = /^([1-9]\d{0,8}):([A-Za-z0-9+/]+={0,2})$/u;
const NATIONAL_ID_KEYRING_UNAVAILABLE_MESSAGE = "National ID keyring is not configured correctly";

export type NationalIdKeyring = {
  readonly currentVersion: number;
  readonly keys: ReadonlyMap<number, Buffer>;
};

function nationalIdKeyEqualsSecret(entry: { encoded: string; key: Buffer }, secret: string | undefined): boolean {
  if (secret === undefined) return false;
  const trimmed = secret.trim();
  return entry.encoded === trimmed || entry.key.equals(Buffer.from(trimmed, "utf8"));
}

export const nationalIdKeyringEnvSchema = z
  .object({
    DEMI_NATIONAL_ID_KEYS: z.string().trim().min(1).max(4096),
    DEMI_NATIONAL_ID_KEY_CURRENT: z.string().trim().regex(/^[1-9]\d{0,8}$/u),
    IDENTITY_HASH_SECRET: z.string().optional(),
    DEMI_APP_SIGNING_SECRET: z.string().optional(),
  })
  .transform((value, context): NationalIdKeyring => {
    const keys = new Map<number, Buffer>();
    for (const raw of value.DEMI_NATIONAL_ID_KEYS.split(",")) {
      const match = NATIONAL_ID_KEY_ENTRY.exec(raw.trim());
      const version = match ? Number(match[1]) : Number.NaN;
      const encoded = match?.[2] ?? "";
      const key = Buffer.from(encoded, "base64");
      if (!match || key.length !== NATIONAL_ID_KEY_BYTES || key.toString("base64") !== encoded) {
        context.addIssue({ code: "custom", path: ["DEMI_NATIONAL_ID_KEYS"], message: "Each national ID key must be version:base64 of exactly 32 bytes" });
        return z.NEVER;
      }
      if (keys.has(version)) {
        context.addIssue({ code: "custom", path: ["DEMI_NATIONAL_ID_KEYS"], message: "National ID key versions must be unique" });
        return z.NEVER;
      }
      if (
        nationalIdKeyEqualsSecret({ encoded, key }, value.IDENTITY_HASH_SECRET) ||
        nationalIdKeyEqualsSecret({ encoded, key }, value.DEMI_APP_SIGNING_SECRET)
      ) {
        context.addIssue({ code: "custom", path: ["DEMI_NATIONAL_ID_KEYS"], message: "National ID keys must differ from every other secret" });
        return z.NEVER;
      }
      if ([...keys.values()].some((existing) => existing.equals(key))) {
        context.addIssue({ code: "custom", path: ["DEMI_NATIONAL_ID_KEYS"], message: "National ID key versions must hold different keys" });
        return z.NEVER;
      }
      keys.set(version, key);
    }
    const currentVersion = Number(value.DEMI_NATIONAL_ID_KEY_CURRENT);
    if (!keys.has(currentVersion)) {
      context.addIssue({ code: "custom", path: ["DEMI_NATIONAL_ID_KEY_CURRENT"], message: "The current national ID key version is not in the keyring" });
      return z.NEVER;
    }
    return { currentVersion, keys };
  });

export const supabaseAdminEnvSchema = z
  .object({
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().trim().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().trim().min(1),
  })
  .refine(
    (value) => value.SUPABASE_SERVICE_ROLE_KEY !== value.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      path: ["SUPABASE_SERVICE_ROLE_KEY"],
      message: "Supabase administration requires a privileged server credential",
    },
  );

export type SupabaseAdminEnv = Pick<
  z.infer<typeof supabaseAdminEnvSchema>,
  "NEXT_PUBLIC_SUPABASE_URL" | "SUPABASE_SERVICE_ROLE_KEY"
>;

export const patientEvidenceStorageEnvSchema = z.object({
  SUPABASE_PATIENT_EVIDENCE_BUCKET: z.string().trim().min(1).max(100),
});

export const lineLoginEnvSchema = z.object({
  DEMI_LINE_LOGIN_CHANNEL_ID: z.string().trim().regex(/^\d{4,20}$/u),
  DEMI_LINE_PUBLIC_ORIGIN: z.string().trim().url(),
  IDENTITY_HASH_SECRET: identityHashSecretSchema,
  DEMI_APP_SIGNING_SECRET: appSigningSecretSchema,
}).superRefine((value, context) => {
  if (!appSigningSecretIsDistinct(value)) {
    context.addIssue({
      code: "custom",
      path: ["DEMI_APP_SIGNING_SECRET"],
      message: DISTINCT_APP_SIGNING_SECRET_MESSAGE,
    });
  }

  const origin = new URL(value.DEMI_LINE_PUBLIC_ORIGIN);
  const localDevelopmentOrigin =
    process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "::1"].includes(origin.hostname);

  if (origin.origin !== value.DEMI_LINE_PUBLIC_ORIGIN || (origin.protocol !== "https:" && !localDevelopmentOrigin)) {
    context.addIssue({
      code: "custom",
      path: ["DEMI_LINE_PUBLIC_ORIGIN"],
      message: "DEMI LINE origin must be a canonical HTTPS origin",
    });
  }
});

export const lineMessagingEnvSchema = z.object({
  DEMI_LINE_MESSAGING_CHANNEL_SECRET: z.string().trim().min(1).max(1024),
  DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: z.string().trim().min(1).max(8192),
  DEMI_LINE_MESSAGING_BOT_USER_ID: z.string().trim().regex(/^U[0-9a-f]{32}$/iu),
});

export const lineMessagingPushEnvSchema = lineMessagingEnvSchema.pick({
  DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: true,
});

export const lineLiffIdEnvSchema = z.string().trim().regex(/^\d{4,20}-[A-Za-z0-9]+$/u);

export type PatientEvidenceStorageEnv = SupabaseAdminEnv & {
  SUPABASE_PATIENT_EVIDENCE_BUCKET: string;
};
export type LineLoginEnv = z.infer<typeof lineLoginEnvSchema>;
export type LineMessagingEnv = z.infer<typeof lineMessagingEnvSchema>;
export type LineMessagingPushEnv = z.infer<typeof lineMessagingPushEnvSchema>;

/** The configured public application origin also used by LINE; never use request Host. */
export function getApplicationPublicOrigin(): string {
  const parsed = z.url().safeParse(process.env.DEMI_LINE_PUBLIC_ORIGIN);
  if (!parsed.success) {
    throw new Error("Application public origin is unavailable");
  }
  const url = new URL(parsed.data);
  const local = process.env.NODE_ENV !== "production" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.origin !== parsed.data || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Application public origin must be canonical HTTPS");
  }
  return url.origin;
}

export function isApplicationPublicOriginConfigurationError(error: unknown): boolean {
  return error instanceof Error && (
    error.message === "Application public origin is unavailable" ||
    error.message === "Application public origin must be canonical HTTPS"
  );
}

export type ApplicationCredentialPath =
  | "/activate/workforce"
  | "/activate/patient"
  | "/recover"
  | "/app/family/invitations";

/** Creates a canonical application credential URL builder; request Host is never consulted. */
export function createApplicationCredentialUrlBuilder(path: ApplicationCredentialPath): {
  origin: string;
  build: (token: string) => string;
} {
  const origin = getApplicationPublicOrigin();
  const credentialPath = new URL(path, origin).toString();

  return {
    origin,
    build: (token: string) => `${credentialPath}#${encodeURIComponent(token)}`,
  };
}

/** Creates the canonical workforce activation URL builder from the configured public origin. */
export function createWorkforceActivationUrlBuilder(): {
  origin: string;
  build: (token: string) => string;
} {
  return createApplicationCredentialUrlBuilder("/activate/workforce");
}

let cachedServerEnv: ServerEnv | undefined;
let cachedSupabaseAdminEnv: SupabaseAdminEnv | undefined;
let cachedPatientEvidenceStorageEnv: PatientEvidenceStorageEnv | undefined;

export function getServerEnv(): ServerEnv {
  if (cachedServerEnv) {
    return cachedServerEnv;
  }

  const result = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    DIRECT_URL: process.env.DIRECT_URL,
    IDENTITY_HASH_SECRET: process.env.IDENTITY_HASH_SECRET,
    DEMI_APP_SIGNING_SECRET: process.env.DEMI_APP_SIGNING_SECRET,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });

  if (!result.success) {
    throw new Error("Server environment is not configured correctly");
  }

  cachedServerEnv = result.data;
  return cachedServerEnv;
}

let cachedNationalIdKeyring: NationalIdKeyring | undefined;

/**
 * ADR-0037: read only by `src/modules/identity/services/national-id-vault.ts`. Fails closed: without a valid
 * keyring no national ID is written or read, and the error never carries a key or a value.
 */
export function getNationalIdKeyring(): NationalIdKeyring {
  if (cachedNationalIdKeyring) {
    return cachedNationalIdKeyring;
  }

  const result = nationalIdKeyringEnvSchema.safeParse({
    DEMI_NATIONAL_ID_KEYS: process.env.DEMI_NATIONAL_ID_KEYS,
    DEMI_NATIONAL_ID_KEY_CURRENT: process.env.DEMI_NATIONAL_ID_KEY_CURRENT,
    IDENTITY_HASH_SECRET: process.env.IDENTITY_HASH_SECRET,
    DEMI_APP_SIGNING_SECRET: process.env.DEMI_APP_SIGNING_SECRET,
  });

  if (!result.success) {
    throw new Error(NATIONAL_ID_KEYRING_UNAVAILABLE_MESSAGE);
  }

  cachedNationalIdKeyring = result.data;
  return cachedNationalIdKeyring;
}

export function getSupabaseAdminEnv(): SupabaseAdminEnv {
  if (cachedSupabaseAdminEnv) {
    return cachedSupabaseAdminEnv;
  }

  const result = supabaseAdminEnvSchema.safeParse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  });

  if (!result.success) {
    throw new Error("Supabase administration environment is not configured correctly");
  }

  cachedSupabaseAdminEnv = {
    NEXT_PUBLIC_SUPABASE_URL: result.data.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: result.data.SUPABASE_SERVICE_ROLE_KEY,
  };
  return cachedSupabaseAdminEnv;
}

export function getPatientEvidenceStorageEnv(): PatientEvidenceStorageEnv {
  if (cachedPatientEvidenceStorageEnv) {
    return cachedPatientEvidenceStorageEnv;
  }

  const result = patientEvidenceStorageEnvSchema.safeParse({
    SUPABASE_PATIENT_EVIDENCE_BUCKET: process.env.SUPABASE_PATIENT_EVIDENCE_BUCKET,
  });

  if (!result.success) {
    throw new Error("Patient evidence storage environment is not configured correctly");
  }

  cachedPatientEvidenceStorageEnv = {
    ...getSupabaseAdminEnv(),
    SUPABASE_PATIENT_EVIDENCE_BUCKET: result.data.SUPABASE_PATIENT_EVIDENCE_BUCKET,
  };

  return cachedPatientEvidenceStorageEnv;
}

export function getLineLoginEnv(): LineLoginEnv {
  const result = lineLoginEnvSchema.safeParse({
    DEMI_LINE_LOGIN_CHANNEL_ID: process.env.DEMI_LINE_LOGIN_CHANNEL_ID,
    DEMI_LINE_PUBLIC_ORIGIN: process.env.DEMI_LINE_PUBLIC_ORIGIN,
    IDENTITY_HASH_SECRET: process.env.IDENTITY_HASH_SECRET,
    DEMI_APP_SIGNING_SECRET: process.env.DEMI_APP_SIGNING_SECRET,
  });

  if (!result.success) {
    throw new Error("DEMI LINE Login configuration is unavailable");
  }

  return result.data;
}

export function getLineMessagingEnv(): LineMessagingEnv {
  const result = lineMessagingEnvSchema.safeParse({
    DEMI_LINE_MESSAGING_CHANNEL_SECRET: process.env.DEMI_LINE_MESSAGING_CHANNEL_SECRET,
    DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: process.env.DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN,
    DEMI_LINE_MESSAGING_BOT_USER_ID: process.env.DEMI_LINE_MESSAGING_BOT_USER_ID,
  });

  if (!result.success) {
    throw new Error("DEMI LINE Messaging API configuration is unavailable");
  }

  return result.data;
}

export function getLineMessagingPushEnv(): LineMessagingPushEnv {
  const result = lineMessagingPushEnvSchema.safeParse({
    DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN: process.env.DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN,
  });

  if (!result.success) {
    throw new Error("DEMI LINE Messaging API push configuration is unavailable");
  }

  return result.data;
}

export function getLineLiffId(): string | null {
  const result = lineLiffIdEnvSchema.safeParse(process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID);
  return result.success ? result.data : null;
}

export type LineWorkspaceLiffIdIssue =
  | "UNSET"
  | "INVALID_FORMAT"
  | "LOGIN_CHANNEL_UNAVAILABLE"
  | "NOT_IN_LOGIN_CHANNEL"
  | "SAME_AS_ACCOUNT_LIFF";

export type LineWorkspaceLiffIdResult =
  | { status: "CONFIGURED"; liffId: string }
  | { status: "UNAVAILABLE"; issue: LineWorkspaceLiffIdIssue };

/**
 * The Workspace LIFF is a separate LIFF app inside the existing DEMI LINE Login
 * channel. A LIFF ID is `<channelId>-<suffix>`, so its prefix must equal
 * DEMI_LINE_LOGIN_CHANNEL_ID; it must never equal the Account LIFF ID.
 * Any problem makes it unavailable; nothing falls back to another LIFF identity.
 */
export function resolveLineWorkspaceLiffId(): LineWorkspaceLiffIdResult {
  const raw = process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID;
  if (raw === undefined || raw.trim() === "") return { status: "UNAVAILABLE", issue: "UNSET" };
  const parsed = lineLiffIdEnvSchema.safeParse(raw);
  if (!parsed.success) return { status: "UNAVAILABLE", issue: "INVALID_FORMAT" };
  const liffId = parsed.data;
  const loginChannel = lineLoginEnvSchema.shape.DEMI_LINE_LOGIN_CHANNEL_ID.safeParse(process.env.DEMI_LINE_LOGIN_CHANNEL_ID);
  if (!loginChannel.success) return { status: "UNAVAILABLE", issue: "LOGIN_CHANNEL_UNAVAILABLE" };
  if (liffId.slice(0, liffId.indexOf("-")) !== loginChannel.data) return { status: "UNAVAILABLE", issue: "NOT_IN_LOGIN_CHANNEL" };
  if (liffId === process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID?.trim()) return { status: "UNAVAILABLE", issue: "SAME_AS_ACCOUNT_LIFF" };
  return { status: "CONFIGURED", liffId };
}

export function getLineWorkspaceLiffId(): string | null {
  const result = resolveLineWorkspaceLiffId();
  return result.status === "CONFIGURED" ? result.liffId : null;
}

/**
 * ADR-0033: server-only rollback switch for the format of proactive LINE Push
 * notifications. Only exact "true" sends Flex cards; anything else keeps the
 * existing text messages. It changes presentation only, never who is notified
 * or what they may open. The only place this variable is read.
 */
export function isLineFlexMessagesEnabled(): boolean {
  return process.env.DEMI_LINE_FLEX_MESSAGES_ENABLED === "true";
}
