import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createWorkforceActivationUrlBuilder,
  getLineLiffId,
  getLineWorkspaceLiffId,
  isLineFlexMessagesEnabled,
  lineLoginEnvSchema,
  identityHashWrapKeysEnvSchema,
  nationalIdKeyringEnvSchema,
  resolveLineWorkspaceLiffId,
  serverEnvSchema,
} from "./server";

describe("workforce activation URL builder", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses the configured public origin and keeps the encoded token in the fragment", () => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://public.demi.example");
    const urls = createWorkforceActivationUrlBuilder();

    expect(urls.origin).toBe("https://public.demi.example");
    expect(urls.build("token#with?reserved/chars")).toBe(
      "https://public.demi.example/activate/workforce#token%23with%3Freserved%2Fchars",
    );
  });

  it("fails with the configured-origin error when no public origin is set", () => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "");

    expect(() => createWorkforceActivationUrlBuilder()).toThrow(
      "Application public origin is unavailable",
    );
  });
});

describe("Workspace LIFF configuration", () => {
  afterEach(() => vi.unstubAllEnvs());

  function configure(values: Record<string, string | undefined>): void {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "1234567890-Account");
    for (const [name, value] of Object.entries(values)) vi.stubEnv(name, value);
  }

  it("accepts a distinct Workspace LIFF inside the existing DEMI LINE Login channel", () => {
    configure({ NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: "1234567890-Workspace" });
    expect(resolveLineWorkspaceLiffId()).toEqual({ status: "CONFIGURED", liffId: "1234567890-Workspace" });
    expect(getLineWorkspaceLiffId()).toBe("1234567890-Workspace");
    expect(getLineLiffId()).toBe("1234567890-Account");
  });

  it.each([
    [undefined, "UNSET"],
    ["", "UNSET"],
    ["   ", "UNSET"],
    ["not-a-liff-id", "INVALID_FORMAT"],
    ["1234567890-Work?returnTo=https://evil.example", "INVALID_FORMAT"],
    ["https://liff.line.me/1234567890-Workspace", "INVALID_FORMAT"],
    ["9999999999-Workspace", "NOT_IN_LOGIN_CHANNEL"],
    ["2000000001-OtherWorkspace", "NOT_IN_LOGIN_CHANNEL"],
    ["1234567890-Account", "SAME_AS_ACCOUNT_LIFF"],
  ] as const)("is unavailable for %j (%s) and never falls back to another LIFF identity", (value, issue) => {
    configure({ NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: value });
    expect(resolveLineWorkspaceLiffId()).toEqual({ status: "UNAVAILABLE", issue });
    expect(getLineWorkspaceLiffId()).toBeNull();
  });

  it("requires the Login channel to prove channel membership", () => {
    configure({ DEMI_LINE_LOGIN_CHANNEL_ID: "", NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: "1234567890-Workspace" });
    expect(resolveLineWorkspaceLiffId()).toEqual({ status: "UNAVAILABLE", issue: "LOGIN_CHANNEL_UNAVAILABLE" });
  });

  it("does not make the Account LIFF depend on Workspace configuration", () => {
    configure({ NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID: "garbage" });
    expect(getLineLiffId()).toBe("1234567890-Account");
  });
});

describe("LINE Flex notification flag", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    [undefined, false],
    ["", false],
    ["false", false],
    ["TRUE", false],
    ["1", false],
    [" true", false],
    ["true", true],
  ] as const)("reads %s as %s", (value, expected) => {
    vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", value);
    expect(isLineFlexMessagesEnabled()).toBe(expected);
  });
});

describe("identity and app signing secrets", () => {
  const identity = "schema-test-identity-hash-secret-32-characters";
  const signing = "schema-test-app-signing-secret-32-characters!";
  const server = {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://postgres:password@localhost:5432/demi_test",
    DIRECT_URL: "postgresql://postgres:password@localhost:5432/demi_test",
    IDENTITY_HASH_SECRET: identity,
    DEMI_APP_SIGNING_SECRET: signing,
    NEXT_PUBLIC_SUPABASE_URL: "https://test-project.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
  };
  const lineLogin = {
    DEMI_LINE_LOGIN_CHANNEL_ID: "1234567890",
    DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org",
    IDENTITY_HASH_SECRET: identity,
    DEMI_APP_SIGNING_SECRET: signing,
  };

  it.each([
    ["server", serverEnvSchema, server],
    ["LINE Login", lineLoginEnvSchema, lineLogin],
  ] as const)("%s env requires a distinct DEMI_APP_SIGNING_SECRET of at least 32 characters", (_name, schema, valid) => {
    expect(schema.safeParse(valid).success).toBe(true);

    for (const value of [undefined, "", "short-signing-secret"]) {
      const result = schema.safeParse({ ...valid, DEMI_APP_SIGNING_SECRET: value });
      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path[0])).toContain("DEMI_APP_SIGNING_SECRET");
    }

    const shared = schema.safeParse({ ...valid, DEMI_APP_SIGNING_SECRET: ` ${identity} ` });
    expect(shared.success).toBe(false);
    expect(shared.error?.issues).toEqual([
      expect.objectContaining({ path: ["DEMI_APP_SIGNING_SECRET"] }),
    ]);
    expect(JSON.stringify(shared.error?.issues)).not.toContain(identity);
  });
});

// ADR-0037 NID-D4.
describe("national ID keyring", () => {
  const key = (fill: string, bytes = 32): string => Buffer.alloc(bytes, fill).toString("base64");
  const secrets = {
    IDENTITY_HASH_SECRET: "i".repeat(40),
    DEMI_APP_SIGNING_SECRET: "s".repeat(40),
  };

  it("parses every version and the current one", () => {
    const parsed = nationalIdKeyringEnvSchema.parse({
      ...secrets,
      DEMI_NATIONAL_ID_KEYS: ` 1:${key("a")}, 2:${key("b")} `,
      DEMI_NATIONAL_ID_KEY_CURRENT: "2",
    });

    expect(parsed.currentVersion).toBe(2);
    expect([...parsed.keys.keys()]).toEqual([1, 2]);
    expect(parsed.keys.get(1)?.equals(Buffer.alloc(32, "a"))).toBe(true);
  });

  it.each([
    ["the current version is missing from the keyring", `1:${key("a")}`, "2"],
    ["the current version is unset", `1:${key("a")}`, undefined],
    ["a key is 31 bytes", `1:${key("a", 31)}`, "1"],
    ["a key is 33 bytes", `1:${key("a", 33)}`, "1"],
    ["a version repeats", `1:${key("a")},1:${key("b")}`, "1"],
    ["two versions hold one key", `1:${key("a")},2:${key("a")}`, "1"],
    ["a version is zero", `0:${key("a")}`, "0"],
    ["an entry has no version", key("a"), "1"],
    ["a key is not canonical base64", `1:${key("a").replace("=", "")}`, "1"],
  ])("rejects a keyring where %s", (_case, keys, current) => {
    expect(nationalIdKeyringEnvSchema.safeParse({
      ...secrets,
      DEMI_NATIONAL_ID_KEYS: keys,
      DEMI_NATIONAL_ID_KEY_CURRENT: current,
    }).success).toBe(false);
  });

  it.each(["IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET"] as const)("rejects a key equal to %s", (name) => {
    // The same 32 bytes, or the same text as the secret.
    const secret = "k".repeat(32);
    expect(nationalIdKeyringEnvSchema.safeParse({
      ...secrets,
      [name]: secret,
      DEMI_NATIONAL_ID_KEYS: `1:${Buffer.from(secret, "utf8").toString("base64")}`,
      DEMI_NATIONAL_ID_KEY_CURRENT: "1",
    }).success).toBe(false);
    const encodedSecret = key("e");
    expect(nationalIdKeyringEnvSchema.safeParse({
      ...secrets,
      [name]: encodedSecret,
      DEMI_NATIONAL_ID_KEYS: `1:${encodedSecret}`,
      DEMI_NATIONAL_ID_KEY_CURRENT: "1",
    }).success).toBe(false);
  });

  it("rejects a key that is also an identity hash wrap key", () => {
    expect(nationalIdKeyringEnvSchema.safeParse({
      ...secrets,
      DEMI_NATIONAL_ID_KEYS: `1:${key("a")},2:${key("b")}`,
      DEMI_NATIONAL_ID_KEY_CURRENT: "1",
      DEMI_IDENTITY_HASH_WRAP_KEYS: `2:${key("c")},3:${key("b")}`,
    }).success).toBe(false);
  });

  it("never echoes a key in its issues", () => {
    const secretKey = key("z", 31);
    const result = nationalIdKeyringEnvSchema.safeParse({
      ...secrets,
      DEMI_NATIONAL_ID_KEYS: `1:${secretKey}`,
      DEMI_NATIONAL_ID_KEY_CURRENT: "1",
    });

    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).not.toContain(secretKey);
  });
});

// ADR-0046.
describe("identity hash wrap keys", () => {
  const key = (fill: string, bytes = 32): string => Buffer.alloc(bytes, fill).toString("base64");
  const parse = (list: string | undefined, others: Record<string, string> = {}) =>
    identityHashWrapKeysEnvSchema.safeParse({ IDENTITY_HASH_SECRET: "i".repeat(40), ...others, DEMI_IDENTITY_HASH_WRAP_KEYS: list });

  it.each([undefined, "", "  "])("is one layer when the list is %j", (list) => {
    expect(parse(list).data).toEqual([]);
  });

  it("returns the keys in layer order", () => {
    expect(parse(` 3:${key("c")}, 2:${key("b")} `).data).toEqual([Buffer.alloc(32, "b"), Buffer.alloc(32, "c")]);
  });

  it.each([
    ["the first version is 1", `1:${key("a")}`],
    ["the first version is 3", `3:${key("a")}`],
    ["a version is missing", `2:${key("a")},4:${key("b")}`],
    ["a version repeats", `2:${key("a")},2:${key("b")}`],
    ["two versions hold one key", `2:${key("a")},3:${key("a")}`],
    ["a key is 31 bytes", `2:${key("a", 31)}`],
    ["a key is 33 bytes", `2:${key("a", 33)}`],
    ["a key is not canonical base64", `2:${key("a").replace("=", "")}`],
    ["an entry has no version", key("a")],
    ["the list ends with a comma", `2:${key("a")},`],
    ["the list is too long", `2:${key("a")}${" ".repeat(4096)},3:${key("b")}`],
  ])("rejects a list where %s, without echoing it", (_case, list) => {
    const result = parse(list);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).not.toContain(key("a").slice(0, 20));
  });

  it.each([
    "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  ])("rejects a key equal to %s, as text or as bytes", (name) => {
    expect(parse(`2:${key("k")}`, { [name]: "k".repeat(32) }).success).toBe(false);
    expect(parse(`2:${key("k")}`, { [name]: ` ${key("k")} ` }).success).toBe(false);
  });

  it("rejects a key that is also a national ID key", () => {
    expect(parse(`2:${key("k")}`, { DEMI_NATIONAL_ID_KEYS: `1:${key("n")}, 2:${key("k")}` }).success).toBe(false);
    expect(parse(`2:${key("k")}`, { DEMI_NATIONAL_ID_KEYS: `1:${key("n")}` }).success).toBe(true);
  });
});
