import "server-only";

import { timingSafeEqual } from "node:crypto";

import type { Prisma, PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { isTransientTransactionError, isUniqueConstraintViolation } from "@/lib/db/transaction-error";
import { ConflictError, ValidationError } from "@/shared/errors/application-error";

import {
  createPersonInputSchema,
  identityReferenceSchema,
  type CreatePersonInput,
  type IdentityReference,
} from "../schemas/identity-schemas";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";
import { assertIdentityHashKeysMatch } from "./identity-hash-key-state";
import { persistentHash } from "./persistent-hash";

export type PersonRecord = {
  id: string;
  identityKeyHash: string;
  givenName: string | null;
  familyName: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type IdentityStore = {
  findPersonByIdentityHash(identityKeyHash: string): Promise<PersonRecord | null>;
  createPerson(input: {
    identityKeyHash: string;
    givenName?: string;
    familyName?: string;
  }): Promise<PersonRecord>;
};

export type IdentityDatabase = Pick<PrismaClient, "person" | "$transaction"> | Prisma.TransactionClient;

/** The key check and the insert share one transaction: the caller's, or a new one for a plain client. */
function createPersonRow(database: IdentityDatabase, data: Prisma.PersonCreateInput): Promise<PersonRecord> {
  const create = async (transaction: Prisma.TransactionClient): Promise<PersonRecord> => {
    await assertIdentityHashKeysMatch(transaction);
    return transaction.person.create({ data });
  };
  return "$transaction" in database ? database.$transaction(create) : create(database);
}

function parseIdentityReference(input: IdentityReference): IdentityReference {
  const result = identityReferenceSchema.safeParse(input);

  if (!result.success) {
    throw new ValidationError("A valid identity reference is required");
  }

  return result.data;
}

export function hashIdentityReference(input: IdentityReference): string {
  const normalized = parseIdentityReference(input);
  return persistentHash(`${normalized.namespace}\u0000${normalized.value}`);
}

export function identityKeyHashesMatch(expectedHash: string, actualHash: string): boolean {
  const expected = Buffer.from(expectedHash, "utf8");
  const actual = Buffer.from(actualHash, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createIdentityStore(database: IdentityDatabase): IdentityStore {
  return {
    async findPersonByIdentityHash(identityKeyHash): Promise<PersonRecord | null> {
      try {
        return await database.person.findUnique({
          where: { identityKeyHash },
        });
      } catch (error: unknown) {
        if (isTransientTransactionError(error)) {
          throw error;
        }

        throw toInfrastructureError("identity.findPersonByIdentityHash", error);
      }
    },

    async createPerson(input): Promise<PersonRecord> {
      try {
        return await createPersonRow(database, input);
      } catch (error: unknown) {
        if (isTransientTransactionError(error)) {
          throw error;
        }

        if (isUniqueConstraintViolation(error)) {
          throw new ConflictError("A person with this identity already exists");
        }

        throw toInfrastructureError("identity.createPerson", error);
      }
    },
  };
}

const prismaIdentityStore: IdentityStore = {
  findPersonByIdentityHash(identityKeyHash) {
    return createIdentityStore(getPrisma()).findPersonByIdentityHash(identityKeyHash);
  },
  createPerson(input) {
    return createIdentityStore(getPrisma()).createPerson(input);
  },
};

export async function findPersonByIdentity(
  identity: IdentityReference,
  store: IdentityStore = prismaIdentityStore,
): Promise<PersonRecord | null> {
  return store.findPersonByIdentityHash(hashIdentityReference(identity));
}

export async function createPerson(
  input: CreatePersonInput,
  store: IdentityStore = prismaIdentityStore,
): Promise<PersonRecord> {
  const parsed = createPersonInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Person identity data is invalid");
  }

  const identityKeyHash = hashIdentityReference(parsed.data.identity);
  const existing = await store.findPersonByIdentityHash(identityKeyHash);

  if (existing) {
    throw new ConflictError("A person with this identity already exists");
  }

  return store.createPerson({
    identityKeyHash,
    givenName: parsed.data.givenName,
    familyName: parsed.data.familyName,
  });
}

export async function resolvePerson(
  input: CreatePersonInput,
  store: IdentityStore = prismaIdentityStore,
): Promise<PersonRecord> {
  const parsed = createPersonInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Person identity data is invalid");
  }

  const identityKeyHash = hashIdentityReference(parsed.data.identity);
  const existing = await store.findPersonByIdentityHash(identityKeyHash);

  if (existing) {
    return existing;
  }

  try {
    return await store.createPerson({
      identityKeyHash,
      givenName: parsed.data.givenName,
      familyName: parsed.data.familyName,
    });
  } catch (error: unknown) {
    if (error instanceof ConflictError) {
      const concurrentMatch = await store.findPersonByIdentityHash(identityKeyHash);

      if (concurrentMatch) {
        return concurrentMatch;
      }
    }

    throw error;
  }
}
