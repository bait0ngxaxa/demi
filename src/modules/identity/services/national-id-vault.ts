import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { getNationalIdKeyring, type NationalIdKeyring } from "@/lib/env/server";
import { InfrastructureError } from "@/shared/errors/application-error";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

import { THAI_NATIONAL_IDENTITY_NAMESPACE, thaiNationalIdFormatSchema } from "../schemas/identity-schemas";
import { hashIdentityReference, identityKeyHashesMatch } from "./identity-service";
import type { UniqueConstraint } from "@/lib/db/transaction-error";

/** The vault row is find-or-create per Person; an existing row is kept. */
export const PERSON_NATIONAL_ID_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "PersonNationalIdentity", fields: ["personId"] },
];

/**
 * ADR-0037: the only code that holds the national ID key. The plaintext leaves this module only through
 * `revealNationalIdsForExport`, whose single caller builds the exported report workbook (NID-D1).
 *
 * AES-256-GCM, a fresh 96-bit IV per write, and AAD bound to the Person row, so a ciphertext copied to another
 * row does not decrypt (NID-D3). Every read is checked against `Person.identityKeyHash` (NID-D5).
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const AAD_PREFIX = "demi:person-national-id:v1:";

export type SealedNationalId = {
  ciphertext: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  authTag: Uint8Array<ArrayBuffer>;
  keyVersion: number;
};

export type NationalIdVaultFailureReason =
  | "UNKNOWN_KEY_VERSION"
  | "DECRYPTION_FAILED"
  | "INVALID_PLAINTEXT"
  | "IDENTITY_HASH_MISMATCH";

/** Carries a reason only; never the value, the key or the ciphertext. */
export class NationalIdVaultError extends Error {
  constructor(readonly reason: NationalIdVaultFailureReason) {
    super(`National ID could not be read: ${reason}`);
    this.name = "NationalIdVaultError";
  }
}

export type NationalIdVaultDatabase = Pick<PrismaClient, "personNationalIdentity"> | Prisma.TransactionClient;

function additionalData(personId: string): Buffer {
  return Buffer.from(`${AAD_PREFIX}${personId}`, "utf8");
}

/** The 13 digits hashed by `hashIdentityReference`, or null when the value is not a national ID. */
export function normalizeNationalIdForVault(value: string): string | null {
  const parsed = thaiNationalIdFormatSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function requireNationalId(value: string): string {
  const normalized = normalizeNationalIdForVault(value);
  if (normalized === null) throw new NationalIdVaultError("INVALID_PLAINTEXT");
  return normalized;
}

export function sealNationalId(
  input: { personId: string; nationalId: string },
  keyring: NationalIdKeyring = getNationalIdKeyring(),
): SealedNationalId {
  const key = keyring.keys.get(keyring.currentVersion);
  if (!key) throw new NationalIdVaultError("UNKNOWN_KEY_VERSION");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
  cipher.setAAD(additionalData(input.personId));
  const ciphertext = Buffer.concat([cipher.update(requireNationalId(input.nationalId), "utf8"), cipher.final()]);

  return {
    ciphertext: new Uint8Array(ciphertext),
    iv: new Uint8Array(iv),
    authTag: new Uint8Array(cipher.getAuthTag()),
    keyVersion: keyring.currentVersion,
  };
}

export function openNationalId(
  input: { personId: string; sealed: SealedNationalId },
  keyring: NationalIdKeyring = getNationalIdKeyring(),
): string {
  const key = keyring.keys.get(input.sealed.keyVersion);
  if (!key) throw new NationalIdVaultError("UNKNOWN_KEY_VERSION");
  if (input.sealed.iv.byteLength !== IV_BYTES || input.sealed.authTag.byteLength !== AUTH_TAG_BYTES) {
    throw new NationalIdVaultError("DECRYPTION_FAILED");
  }

  let plaintext: string;
  try {
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(input.sealed.iv), { authTagLength: AUTH_TAG_BYTES });
    decipher.setAAD(additionalData(input.personId));
    decipher.setAuthTag(Buffer.from(input.sealed.authTag));
    plaintext = Buffer.concat([decipher.update(Buffer.from(input.sealed.ciphertext)), decipher.final()]).toString("utf8");
  } catch {
    throw new NationalIdVaultError("DECRYPTION_FAILED");
  }

  const normalized = normalizeNationalIdForVault(plaintext);
  if (normalized === null || normalized !== plaintext) throw new NationalIdVaultError("INVALID_PLAINTEXT");
  return normalized;
}

/** NID-D5: the decrypted value must hash to the Person's identity key. */
export function nationalIdMatchesIdentityHash(nationalId: string, identityKeyHash: string): boolean {
  return identityKeyHashesMatch(
    identityKeyHash,
    hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId }),
  );
}

/**
 * NID-D6: stores the national ID of a Person created from it, or of a matched Person that has no row yet
 * (verified backfill). An existing row is kept: it was verified against the same identity hash. Run it in the
 * transaction that created or matched the Person. A value that is not a 13-digit national ID (an admin login
 * identifier, a synthetic fixture identity) writes nothing; a value that does not hash to `identityKeyHash` fails.
 */
export async function recordPersonNationalId(
  database: NationalIdVaultDatabase,
  input: { personId: string; identityKeyHash: string; nationalId: string },
): Promise<void> {
  const nationalId = normalizeNationalIdForVault(input.nationalId);
  if (nationalId === null) return;
  if (!nationalIdMatchesIdentityHash(nationalId, input.identityKeyHash)) {
    throw new InfrastructureError("The national ID does not match the Person identity");
  }

  let sealed: SealedNationalId;
  try {
    sealed = sealNationalId({ personId: input.personId, nationalId });
  } catch (error: unknown) {
    throw toInfrastructureError("identity.recordPersonNationalId", error, "National ID storage is unavailable");
  }

  await database.personNationalIdentity.upsert({
    where: { personId: input.personId },
    create: { personId: input.personId, ...sealed },
    update: {},
    select: { personId: true },
  });
}

/**
 * NID-D1/NID-D7: the national IDs of the given Persons, for the exported report workbook only. One query for the
 * batch. A Person without a row, or whose row fails decryption or the hash check (NID-D5), is absent from the
 * result; the server log names only the Person and the reason.
 */
export async function revealNationalIdsForExport(
  database: NationalIdVaultDatabase,
  persons: readonly { personId: string; identityKeyHash: string }[],
  keyring: NationalIdKeyring = getNationalIdKeyring(),
): Promise<ReadonlyMap<string, string>> {
  const hashes = new Map(persons.map(({ personId, identityKeyHash }) => [personId, identityKeyHash]));
  if (hashes.size === 0) return new Map();

  const rows = await database.personNationalIdentity.findMany({
    where: { personId: { in: [...hashes.keys()] } },
    select: { personId: true, ciphertext: true, iv: true, authTag: true, keyVersion: true },
    take: hashes.size,
  });

  const revealed = new Map<string, string>();
  for (const { personId, ...sealed } of rows) {
    const identityKeyHash = hashes.get(personId);
    if (identityKeyHash === undefined) continue;
    try {
      const nationalId = openNationalId({ personId, sealed }, keyring);
      if (!nationalIdMatchesIdentityHash(nationalId, identityKeyHash)) {
        throw new NationalIdVaultError("IDENTITY_HASH_MISMATCH");
      }
      revealed.set(personId, nationalId);
    } catch (error: unknown) {
      const reason = error instanceof NationalIdVaultError ? error.reason : "DECRYPTION_FAILED";
      console.warn("national_id_vault.unavailable", { personId, reason });
    }
  }
  return revealed;
}
