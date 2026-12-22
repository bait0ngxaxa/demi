import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { recordPersonNationalId } from "@/modules/identity/services/national-id-vault";
import { importPatientRoster } from "@/modules/patient-provisioning/services/patient-roster-import-service";
import { provisionHospitalMember } from "@/modules/workforce/services/workforce-service";

import {
  cleanupNationalIdFixtures,
  hospital,
  identityHash,
  owner,
  patient,
  personIdOf,
  storedRow,
  thaiNationalId,
  trackPerson,
  trackUser,
} from "./support/national-id";
import { signedInActor } from "../support/signed-in-actor";
import { readTemplateCandidates } from "./support/patient-import-template-upload";

/** ADR-0037 NID-D2..NID-D6, NID-D8: the national ID is stored encrypted when a Person is added from it. */

const db = getPrisma();

describe("ADR-0037 encrypted national ID storage / PostgreSQL", () => {
  beforeAll(async () => { await db.$connect(); });
  afterEach(cleanupNationalIdFixtures);
  afterAll(async () => { await db.$disconnect(); });

  it("stores the national ID encrypted on roster import, never as plaintext, and backfills a re-imported Patient", async () => {
    const target = await hospital("รพ. นำเข้าเลขบัตร");
    const actor = await owner(target.id);
    const nationalId = thaiNationalId();
    const row = { nationalId, givenName: "สมชาย", familyName: "นำเข้า", hospitalNumber: `HN-${nationalId.slice(-4)}` };

    const first = await importPatientRoster(actor, target.id, await readTemplateCandidates(target, [row]), { transactionRetries: 2 });
    expect(first).toMatchObject({ imported: 1 });
    const personId = await personIdOf(nationalId);
    const stored = await storedRow(personId);
    expect(stored).toMatchObject({ keyVersion: 1 });
    expect(stored?.iv.byteLength).toBe(12);
    expect(stored?.authTag.byteLength).toBe(16);

    // NID-D2: the stored bytes never contain the digits, in any column.
    const raw = await db.$queryRaw<Array<{ row: string }>>`
      SELECT concat_ws(' ', encode("ciphertext", 'escape'), encode("ciphertext", 'hex'), encode("iv", 'escape'),
        encode("authTag", 'escape'), "keyVersion"::text) AS "row"
      FROM "PersonNationalIdentity" WHERE "personId" = ${personId}::uuid`;
    expect(raw).toHaveLength(1);
    expect(raw[0]?.row).not.toContain(nationalId);
    expect(Buffer.from(stored?.ciphertext ?? new Uint8Array()).includes(Buffer.from(nationalId, "utf8"))).toBe(false);

    // A Patient added before ADR-0037 has no row; importing them again (ALREADY_EXISTS) backfills it.
    await db.personNationalIdentity.delete({ where: { personId } });
    const again = await importPatientRoster(actor, target.id, await readTemplateCandidates(target, [row]), { transactionRetries: 2 });
    expect(again).toMatchObject({ imported: 0, alreadyExists: 1 });
    expect(await storedRow(personId)).toMatchObject({ keyVersion: 1 });
  });

  it("backfills a matched Person without a row when another Hospital imports them, and writes on workforce add", async () => {
    const first = await hospital("รพ. ที่มีบุคคลอยู่แล้ว");
    const second = await hospital("รพ. ที่นำเข้าภายหลัง");
    const firstOwner = await owner(first.id);
    const secondOwner = await owner(second.id);
    const nationalId = thaiNationalId();
    const personId = await patient(firstOwner, first.id, nationalId);
    await db.personNationalIdentity.delete({ where: { personId } });

    const imported = await importPatientRoster(secondOwner, second.id, await readTemplateCandidates(second, [{
      nationalId, givenName: "ผู้ป่วย", familyName: `เลขบัตร ${nationalId.slice(-4)}`, hospitalNumber: "HN-SECOND",
    }]), { transactionRetries: 2 });
    expect(imported).toMatchObject({ imported: 1 });
    expect(await storedRow(personId)).toMatchObject({ keyVersion: 1 });

    const staffNationalId = thaiNationalId();
    const staff = await provisionHospitalMember(await signedInActor(firstOwner), {
      contactPhone: "0812345678",
      nationalId: staffNationalId,
      givenName: "สมหญิง",
      familyName: "บุคลากร",
      targetHospitalId: first.id,
      profession: "NURSE",
    });
    trackUser(staff.userId);
    expect(await storedRow(await personIdOf(staffNationalId))).toMatchObject({ keyVersion: 1 });
  });

  it("removes the stored national ID with its Person (NID-D8)", async () => {
    const nationalId = thaiNationalId();
    const person = await db.person.create({ data: { identityKeyHash: identityHash(nationalId) }, select: { id: true } });
    trackPerson(person.id);
    await recordPersonNationalId(db, { personId: person.id, identityKeyHash: identityHash(nationalId), nationalId });
    expect(await storedRow(person.id)).not.toBeNull();

    await db.person.delete({ where: { id: person.id } });

    expect(await db.personNationalIdentity.count({ where: { personId: person.id } })).toBe(0);
  });
});
