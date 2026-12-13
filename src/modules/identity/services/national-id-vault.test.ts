import { afterEach, describe, expect, it, vi } from "vitest";

import type { NationalIdKeyring } from "@/lib/env/server";

import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "../schemas/identity-schemas";
import { hashIdentityReference } from "./identity-service";
import {
  NationalIdVaultError,
  openNationalId,
  recordPersonNationalId,
  revealNationalIdsForExport,
  sealNationalId,
  type NationalIdVaultDatabase,
  type SealedNationalId,
} from "./national-id-vault";

const personId = "11111111-1111-4111-8111-111111111111";
const otherPersonId = "22222222-2222-4222-8222-222222222222";
const nationalId = "1000000000009";
const otherNationalId = "1100000000008";

function keyring(currentVersion: number, versions: Record<number, string>): NationalIdKeyring {
  return {
    currentVersion,
    keys: new Map(Object.entries(versions).map(([version, fill]) => [Number(version), Buffer.alloc(32, fill)])),
  };
}

const KEYRING = keyring(1, { 1: "a" });

function identityHash(value: string): string {
  return hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value });
}

function reasonOf(operation: () => unknown): string | null {
  try {
    operation();
    return null;
  } catch (error: unknown) {
    return error instanceof NationalIdVaultError ? error.reason : "OTHER";
  }
}

describe("national ID vault encryption (ADR-0037 NID-D3)", () => {
  it("round-trips the 13 digits and never stores them in the clear", () => {
    const sealed = sealNationalId({ personId, nationalId: ` ${nationalId} ` }, KEYRING);

    expect(sealed.keyVersion).toBe(1);
    expect(sealed.iv.byteLength).toBe(12);
    expect(sealed.authTag.byteLength).toBe(16);
    expect(sealed.ciphertext.byteLength).toBe(13);
    expect(Buffer.from(sealed.ciphertext).toString("utf8")).not.toBe(nationalId);
    expect(openNationalId({ personId, sealed }, KEYRING)).toBe(nationalId);
  });

  it("uses a fresh random IV, so two encryptions of one value differ", () => {
    const first = sealNationalId({ personId, nationalId }, KEYRING);
    const second = sealNationalId({ personId, nationalId }, KEYRING);

    expect(Buffer.from(first.iv).equals(Buffer.from(second.iv))).toBe(false);
    expect(Buffer.from(first.ciphertext).equals(Buffer.from(second.ciphertext))).toBe(false);
  });

  it("binds the ciphertext to its Person: another personId (AAD) does not decrypt", () => {
    const sealed = sealNationalId({ personId, nationalId }, KEYRING);

    expect(reasonOf(() => openNationalId({ personId: otherPersonId, sealed }, KEYRING))).toBe("DECRYPTION_FAILED");
  });

  it("rejects a tampered tag or ciphertext", () => {
    const sealed = sealNationalId({ personId, nationalId }, KEYRING);
    const tag = new Uint8Array(sealed.authTag);
    tag[0] = (tag[0] ?? 0) ^ 1;
    const ciphertext = new Uint8Array(sealed.ciphertext);
    ciphertext[3] = (ciphertext[3] ?? 0) ^ 1;

    expect(reasonOf(() => openNationalId({ personId, sealed: { ...sealed, authTag: tag } }, KEYRING))).toBe("DECRYPTION_FAILED");
    expect(reasonOf(() => openNationalId({ personId, sealed: { ...sealed, ciphertext } }, KEYRING))).toBe("DECRYPTION_FAILED");
  });

  it("refuses an unknown key version and a wrong key", () => {
    const sealed = sealNationalId({ personId, nationalId }, KEYRING);

    expect(reasonOf(() => openNationalId({ personId, sealed: { ...sealed, keyVersion: 9 } }, KEYRING))).toBe("UNKNOWN_KEY_VERSION");
    expect(reasonOf(() => openNationalId({ personId, sealed }, keyring(1, { 1: "b" })))).toBe("DECRYPTION_FAILED");
  });

  it("decrypts a row written with an old key version after the current version changes", () => {
    const old = sealNationalId({ personId, nationalId }, KEYRING);
    const rotated = keyring(2, { 1: "a", 2: "b" });
    const fresh = sealNationalId({ personId, nationalId }, rotated);

    expect(fresh.keyVersion).toBe(2);
    expect(openNationalId({ personId, sealed: old }, rotated)).toBe(nationalId);
    expect(openNationalId({ personId, sealed: fresh }, rotated)).toBe(nationalId);
  });

  it("refuses to encrypt a value that is not 13 digits", () => {
    expect(reasonOf(() => sealNationalId({ personId, nationalId: "DEMI-ADMIN-ROOT" }, KEYRING))).toBe("INVALID_PLAINTEXT");
    expect(reasonOf(() => sealNationalId({ personId, nationalId: "1-0000-00000-00-9" }, KEYRING))).toBe("INVALID_PLAINTEXT");
  });
});

describe("recordPersonNationalId (NID-D6)", () => {
  function database(): { database: NationalIdVaultDatabase; upsert: ReturnType<typeof vi.fn> } {
    const upsert = vi.fn().mockResolvedValue({ personId });
    return { database: { personNationalIdentity: { upsert } } as unknown as NationalIdVaultDatabase, upsert };
  }

  it("creates the row once and keeps an existing one", async () => {
    const { database: db, upsert } = database();

    await recordPersonNationalId(db, { personId, identityKeyHash: identityHash(nationalId), nationalId });

    expect(upsert).toHaveBeenCalledWith({
      where: { personId },
      create: expect.objectContaining({ personId, keyVersion: 1 }),
      update: {},
      select: { personId: true },
    });
  });

  it("writes nothing for a value that is not a 13-digit national ID", async () => {
    const { database: db, upsert } = database();

    for (const value of ["DEMI-ADMIN-ROOT", "9000000000001"]) {
      await recordPersonNationalId(db, { personId, identityKeyHash: identityHash(value), nationalId: value });
    }
    expect(upsert).not.toHaveBeenCalled();
  });

  it("writes nothing when the value does not hash to the Person identity", async () => {
    const { database: db, upsert } = database();

    await expect(
      recordPersonNationalId(db, { personId, identityKeyHash: identityHash(otherNationalId), nationalId }),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe("revealNationalIdsForExport (NID-D5)", () => {
  afterEach(() => vi.restoreAllMocks());

  function database(rows: ({ personId: string } & SealedNationalId)[]): {
    database: NationalIdVaultDatabase;
    findMany: ReturnType<typeof vi.fn>;
  } {
    const findMany = vi.fn().mockResolvedValue(rows);
    return { database: { personNationalIdentity: { findMany } } as unknown as NationalIdVaultDatabase, findMany };
  }

  it("reads the batch in one query and returns only verified values", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const tampered = sealNationalId({ personId: otherPersonId, nationalId: otherNationalId }, KEYRING);
    const tag = new Uint8Array(tampered.authTag);
    tag[0] = (tag[0] ?? 0) ^ 1;
    const { database: db, findMany } = database([
      { personId, ...sealNationalId({ personId, nationalId }, KEYRING) },
      { personId: otherPersonId, ...tampered, authTag: tag },
    ]);

    const revealed = await revealNationalIdsForExport(db, [
      { personId, identityKeyHash: identityHash(nationalId) },
      { personId: otherPersonId, identityKeyHash: identityHash(otherNationalId) },
      { personId: "33333333-3333-4333-8333-333333333333", identityKeyHash: identityHash(nationalId) },
    ], KEYRING);

    expect(findMany).toHaveBeenCalledOnce();
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({ take: 3 });
    expect([...revealed]).toEqual([[personId, nationalId]]);
    expect(warn).toHaveBeenCalledWith("national_id_vault.unavailable", { personId: otherPersonId, reason: "DECRYPTION_FAILED" });
  });

  it("leaves a value empty when it does not match Person.identityKeyHash, logging no digits", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { database: db } = database([{ personId, ...sealNationalId({ personId, nationalId }, KEYRING) }]);

    const revealed = await revealNationalIdsForExport(db, [
      { personId, identityKeyHash: identityHash(otherNationalId) },
    ], KEYRING);

    expect(revealed.size).toBe(0);
    expect(warn).toHaveBeenCalledWith("national_id_vault.unavailable", { personId, reason: "IDENTITY_HASH_MISMATCH" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(nationalId);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(otherNationalId);
  });

  it("does not query for an empty batch", async () => {
    const { database: db, findMany } = database([]);

    expect((await revealNationalIdsForExport(db, [], KEYRING)).size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});
