import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "literal-test-identity-hash-secret-32-characters";
const K2 = Buffer.alloc(32, "w").toString("base64");
const K3 = Buffer.alloc(32, "x").toString("base64");

// Literals on purpose: they were computed with the formulas that DEMI used before ADR-0046 (first column) and with an
// independent HMAC of the wrap chain. A changed value would make every stored hash unreachable.
const EXPECTED = {
  identity: [
    "e003e386cafed3c14231d1a2a00b5584acdfcc08aba17d5c5458f572e5f320b8",
    "d79676eef4621ec209c5388f440ddb78e84ccc3ea07aa1a725ecab9556517c03",
    "d49d1037e08d6d56a68f28a1b532d1324c7ebbf0919360dfe7d014ef90aadff2",
  ],
  session: [
    "ace8fc29094609d978d988107ec04e8261cb719521ef1a9015c103e0a9bb466d",
    "009da938ef34b0dac106bc9709720808ea8f33a27222878a7f6c38909ef7f1e1",
    "1db563baa7ba2f27d41d465d7e941fb64005ce4ee4d01f9bf66953445ee09891",
  ],
  line: [
    "4eff6d4aa5aba738fd32fcd7dfab7eb909a6d0cd60ec2024fff78a92de6abcf8",
    "21f799162acf1922030e58c7fe721721607240bc3842060b1ce1122dff7174b1",
    "14b33418366e70ef2651640cc5b57e7306b49302fcc11e0590ec681678549972",
  ],
  lineKeyId: ["a8fecb1d6489c6d285619d78", "d0217c886af449021a7722e4", "617b243bcbfbde49890af3f6"],
} as const;

/** The environment is read once per process, so every case loads the modules again. */
async function load(wrapKeys: string | undefined) {
  vi.resetModules();
  vi.stubEnv("DEMI_IDENTITY_HASH_WRAP_KEYS", wrapKeys);
  const [hash, identity, session, line] = await Promise.all([
    import("./persistent-hash"),
    import("./identity-service"),
    import("@/modules/auth/services/account-session-identity"),
    import("@/modules/line/services/line-identity-fingerprint"),
  ]);
  return { ...hash, ...identity, ...session, ...line };
}

describe("persistent identity hashes (ADR-0046)", () => {
  beforeEach(() => {
    vi.stubEnv("IDENTITY_HASH_SECRET", SECRET);
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["one layer", undefined, 1],
    ["one layer with an empty variable", "", 1],
    ["two layers", `2:${K2}`, 2],
    ["three layers", `2:${K2},3:${K3}`, 3],
  ])("gives the fixed values with %s", async (_label, wrapKeys, layers) => {
    const app = await load(wrapKeys);
    expect(app.persistentHashLayers()).toBe(layers);
    expect(app.hashIdentityReference({ namespace: "thai-national-id", value: "1234567890121" })).toBe(EXPECTED.identity[layers - 1]);
    expect(app.hashAccountSessionId("70F59F2E-c97a-46d2-8c9f-bf35de411057")).toBe(EXPECTED.session[layers - 1]);
    expect(app.createLineSubjectFingerprint("U1234567890abcdef1234567890abcdef")).toEqual({
      fingerprint: EXPECTED.line[layers - 1], keyId: EXPECTED.lineKeyId[layers - 1],
    });
  });

  it("brings a stored hash of the old layers to the value that a lookup computes", async () => {
    expect((await load(`2:${K2}`)).wrapPersistentHash(EXPECTED.session[0])).toBe(EXPECTED.session[1]);
    const three = await load(`2:${K2},3:${K3}`);
    expect(three.wrapPersistentHash(EXPECTED.session[1])).toBe(EXPECTED.session[2]);
    expect(three.lineFingerprintKeyId(2)).toBe(EXPECTED.lineKeyId[1]);
    expect(() => three.persistentHash("message", 4)).toThrow("layer is not configured");
  });

  it("refuses to wrap without a wrap key", async () => {
    const one = await load(undefined);
    expect(() => one.wrapPersistentHash(EXPECTED.identity[0])).toThrow("no identity hash wrap key");
  });

  it("computes nothing with an invalid key list, and its error names no key", async () => {
    const app = await load(`3:${K2}`);
    const hash = () => app.hashIdentityReference({ namespace: "thai-national-id", value: "1234567890121" });
    expect(hash).toThrow("Identity hash wrap keys are not configured correctly");
    expect(hash).not.toThrow(K2);
  });

  it("still requires the LINE configuration for a fingerprint", async () => {
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", undefined);
    const app = await load(undefined);
    expect(() => app.createLineSubjectFingerprint("U1")).toThrow("DEMI LINE Login configuration is unavailable");
  });
});
