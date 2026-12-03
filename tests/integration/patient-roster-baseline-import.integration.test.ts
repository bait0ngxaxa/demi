import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { stringifyWithoutUuidValues } from "../support/stringify-without-uuid-values";

import { getPatientDirectoryDetail } from "@/modules/patient-directory/services/patient-directory-query-service";
import { getOwnPatientHospitalProfile, updateOwnPatientHospitalProfile } from "@/modules/patient-hospital-profile/services/patient-hospital-profile-service";
import { PatientProfileView } from "../../app/app/patients/[relationshipId]/patient-profile-view";
import { previewPatientImportAction, confirmPatientImportAction } from "@/modules/patient-provisioning/transport/server-actions";

const authenticatedActor = vi.hoisted(() => vi.fn());
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: authenticatedActor }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { createPatientBaseline } from "@/modules/patient-baseline/services/patient-baseline-service";
import {
  readPatientImportCandidates,
  readPatientImportFile,
  type PatientImportUpload,
} from "@/modules/patient-provisioning/adapters/excel-patient-import-adapter";
import { PATIENT_IMPORT_TEMPLATE_COLUMNS } from "@/modules/patient-provisioning/import/patient-import-template-contract";
import { PATIENT_IMPORT_CONTRACT_VERSION } from "@/modules/patient-provisioning/import/patient-import-contract";
import { importPatientProvisioning,
  previewPatientProvisioning,
  type PatientProvisioningServiceDependencies,
  type ProvisionPatientInput } from "@/modules/patient-provisioning/services/patient-provisioning-service";
import { provisionPatientFixture as provisionPatient } from "./support/patient-provisioning";
import {
  createPatientImportPreviewBinding,
  hashPatientImportFile,
} from "@/modules/patient-provisioning/transport/patient-import-file-binding";
import { createPatientImportFailedRowsDownload } from "@/modules/patient-provisioning/transport/patient-import-downloads";

import {
  createTemplateUpload,
  importTargetOf,
  readTemplateCandidates,
  type ImportTestHospital,
  type TemplateRow,
} from "./support/patient-import-template-upload";

const prisma = getPrisma();
const transactionNow = new Date("2026-08-25T05:00:00.000Z");
const batchDate = "2026-08-01";

const nationalIds = {
  allFields: "1000000000009",
  partialFields: "1000000000017",
  noBaseline: "1000000000025",
  existingWithoutBaseline: "1000000000033",
  sameImport: "1000000000041",
  blankHeight: "1000000000050",
  concurrent: "1000000000131",
  rollback: "1000000000149",
  independentValid: "1000000000157",
  independentConflict: "1000000000165",
} as const;

/** A valid Thai national ID for a numeric seed (13th digit is the mod-11 check digit). */
function thaiNationalId(seed: number): string {
  const digits = String(100000000000 + seed).slice(-12).split("").map(Number);
  const sum = digits.reduce((total, digit, index) => total + digit * (13 - index), 0);
  return `${digits.join("")}${(11 - (sum % 11)) % 10}`;
}

let sequence = 0;

async function clearDatabase(): Promise<void> {
  await prisma.patientClassificationHistory.deleteMany();
  await prisma.patientClassification.deleteMany();
  await prisma.patientBaseline.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientHospitalHealthHistory.deleteMany();
  await prisma.patientHospitalRelationship.deleteMany();
  await prisma.patientProfile.deleteMany();
  await prisma.workforceActivation.deleteMany();
  await prisma.osmHospitalRelationship.deleteMany();
  await prisma.hospitalOnboardingApplication.deleteMany();
  await prisma.hospitalMembership.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    prisma.hospitalServiceArea.deleteMany(),
  ]);
  await prisma.hospitalServiceAreaEligibility.deleteMany();
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

async function createHospital(): Promise<ImportTestHospital> {
  sequence += 1;

  return prisma.hospital.create({
    data: {
      hospitalCode: "PHASE-16D2-" + sequence,
      name: "โรงพยาบาลทดสอบ Phase 16D.2 " + sequence,
      status: HospitalStatus.ACTIVE,
    },
    select: { id: true, hospitalCode: true, name: true },
  });
}

async function createOwnerActor(hospitalId: string): Promise<ActorContext> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: "phase-16d2-owner-" + sequence },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: {
      userId: user.id,
      hospitalId,
      membershipType: MembershipType.OWNER,
      status: MembershipStatus.ACTIVE,
    },
  });

  return {
    userId: user.id,
    personId: person.id,
    roles: [Role.HOSPITAL],
    hospitalMemberships: [
      {
        hospitalId,
        membershipType: MembershipType.OWNER,
        profession: null,
        status: MembershipStatus.ACTIVE,
        hospitalStatus: HospitalStatus.ACTIVE,
      },
    ],
    osmHospitalRelationships: [],
  };
}

function patientInput(
  nationalId: string,
  hospitalId: string,
  familyName = "ทดสอบนำเข้า",
): ProvisionPatientInput {
  return {
    identity: { namespace: "thai-national-id", value: nationalId },
    givenName: "สมชาย",
    familyName,
    hospitalNumber: "HN-" + nationalId.slice(-4),
    targetHospitalId: hospitalId,
  };
}

function templateRow(
  nationalId: string,
  familyName: string,
  extra: TemplateRow = {},
): TemplateRow {
  return {
    nationalId,
    givenName: "สมชาย",
    familyName,
    hospitalNumber: "HN-" + nationalId.slice(-4),
    ...extra,
  };
}

async function readCandidate(hospital: ImportTestHospital, row: TemplateRow) {
  const [candidate] = await readTemplateCandidates(hospital, [row]);

  if (!candidate) {
    throw new Error("The synthetic template row was not parsed");
  }

  return candidate;
}

function importDependencies(
  database?: PrismaClient,
): PatientProvisioningServiceDependencies {
  return { database, now: () => transactionNow, transactionRetries: 2 };
}

function createBaselineFailureDatabase(): PrismaClient {
  return new Proxy(prisma, {
    get(target, property, receiver): unknown {
      if (property !== "$transaction") {
        return Reflect.get(target, property, receiver);
      }

      return (
        operation: (transaction: Prisma.TransactionClient) => Promise<unknown>,
      ) =>
        target.$transaction(async (transaction) => {
          const failingBaseline = new Proxy(transaction.patientBaseline, {
            get(delegate, delegateProperty, delegateReceiver): unknown {
              if (delegateProperty === "create") {
                return async (): Promise<never> => {
                  throw new Error("forced baseline write failure");
                };
              }

              return Reflect.get(delegate, delegateProperty, delegateReceiver);
            },
          });
          const transactionWithFailure = new Proxy(transaction, {
            get(transactionTarget, transactionProperty, transactionReceiver): unknown {
              if (transactionProperty === "patientBaseline") {
                return failingBaseline;
              }

              return Reflect.get(transactionTarget, transactionProperty, transactionReceiver);
            },
          });

          return operation(transactionWithFailure as unknown as Prisma.TransactionClient);
        });
    },
  }) as unknown as PrismaClient;
}

describe("Patient roster import (template v2, new patients only) PostgreSQL workflow", () => {
  function completeRow(nationalId: string): TemplateRow {
    return templateRow(nationalId, "ทดสอบนำเข้า", {
      dateOfBirth: "15/01/2523", gender: "หญิง", phoneNumber: "0812345678",
      houseNumber: "99/1", villageNumber: "07", villageName: "บ้านสุขใจ", soi: "สุขใจ", road: "ประชาร่วมใจ",
      province: "เชียงใหม่", district: "เมืองเชียงใหม่", subdistrict: "สุเทพ", postalCode: "01234",
      emergencyContactName: "สมใจ ทดสอบ", emergencyContactPhone: "0891234567", emergencyContactRelationship: "พี่สาว",
      diabetesClassification: "เบาหวาน", weight: 72.5, height: 170, waistCircumference: 85, bloodSugarDtx: 126, hba1c: 6.5,
    });
  }

  async function patientSnapshot(): Promise<unknown> {
    return {
      people: await prisma.person.findMany({ orderBy: { id: "asc" } }),
      users: await prisma.user.findMany({ orderBy: { id: "asc" } }),
      roles: await prisma.userRole.findMany({ orderBy: [{ userId: "asc" }, { role: "asc" }] }),
      profiles: await prisma.patientProfile.findMany({ orderBy: { id: "asc" } }),
      relationships: await prisma.patientHospitalRelationship.findMany({ orderBy: { id: "asc" } }),
      hospitalProfiles: await prisma.patientHospitalProfile.findMany({ orderBy: { id: "asc" } }),
      baselines: await prisma.patientBaseline.findMany({ orderBy: { id: "asc" } }),
      classifications: await prisma.patientClassification.findMany({ orderBy: { id: "asc" } }),
      history: await prisma.patientClassificationHistory.findMany({ orderBy: { id: "asc" } }),
      audits: await prisma.auditEvent.findMany({ orderBy: { id: "asc" } }),
    };
  }

  it.each([
    ["phoneNumber", "invalid", "ALREADY_EXISTS"],
    ["postalCode", "1234", "ALREADY_EXISTS"],
    ["emergencyContactPhone", "invalid", "ALREADY_EXISTS"],
    ["houseNumber", "ก".repeat(201), "ALREADY_EXISTS"],
    ["diabetesClassification", "invalid", "ALREADY_EXISTS"],
    ["weight", "invalid", "ALREADY_EXISTS"],
    ["dateOfBirth", "31/02/2523", "ALREADY_EXISTS"],
    ["dateOfBirth", "16/01/2523", "CONFLICT"],
    ["hospitalNumber", "HN-other", "CONFLICT"],
    ["givenName", "ชื่ออื่น", "CONFLICT"],
    ["familyName", "นามสกุลอื่น", "CONFLICT"],
    ["nationalId", "invalid", "INVALID"],
    ["givenName", null, "INVALID"],
    ["hospitalNumber", 71, "INVALID"],
  ] as const)("existing %s=%s keeps identity rules and never writes (%s)", async (field, value, expected) => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const row = completeRow(nationalIds.allFields);
    await importPatientProvisioning(actor, hospital.id, await readTemplateCandidates(hospital, [row]), importDependencies(), { effectiveDate: batchDate });
    const before = await patientSnapshot();
    const candidates = await readTemplateCandidates(hospital, [{ ...row, [field]: value }]);
    // Existing rows do not need a baseline effective date even when baseline values are present.
    expect((await previewPatientProvisioning(actor, hospital.id, candidates, prisma)).rows[0]?.classification).toBe(expected);
    expect((await importPatientProvisioning(actor, hospital.id, candidates, importDependencies())).rows[0]?.result).toBe(expected);
    expect(await patientSnapshot()).toEqual(before);
  });

  it("appends a complete patient beside malformed ignored existing fields and exports only invalid new rows", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    authenticatedActor.mockResolvedValue(actor);
    const rowA = completeRow(nationalIds.allFields);
    await importPatientProvisioning(actor, hospital.id, await readTemplateCandidates(hospital, [rowA]), importDependencies(), { effectiveDate: batchDate });
    const before = await prisma.patientHospitalRelationship.findFirstOrThrow({ where: { hospitalId: hospital.id }, include: { hospitalProfile: true, patientProfile: true, baseline: true } });
    const rowB = completeRow(nationalIds.partialFields);
    const upload = await createTemplateUpload(hospital, [
      { ...rowA, phoneNumber: "invalid", postalCode: "wrong", houseNumber: "ก".repeat(201), dateOfBirth: "invalid", diabetesClassification: "invalid", weight: "invalid" },
      rowB,
      { ...completeRow(nationalIds.noBaseline), phoneNumber: "invalid-source" },
      { ...completeRow(nationalIds.rollback), postalCode: "bad" },
      { ...completeRow(nationalIds.independentValid), dateOfBirth: "bad" },
      { ...completeRow(nationalIds.independentConflict), weight: "bad" },
    ], { rowNumbers: [7, 8, 10, 11, 12, 13] });
    const form = new FormData();
    form.set("file", new File([await upload.arrayBuffer()], upload.name));
    form.set("targetHospitalId", hospital.id);
    form.set("effectiveDate", batchDate);
    const preview = await previewPatientImportAction(form);
    if (preview.status !== "SUCCESS") throw new Error("Preview failed");
    expect(preview.preview.rows.map((row) => row.classification)).toEqual(["ALREADY_EXISTS", "READY", "INVALID", "INVALID", "INVALID", "INVALID"]);
    expect(preview.preview.rows[0]?.diagnosticCodes.length).toBeGreaterThan(0);
    form.set("previewTargetHospitalId", hospital.id);
    form.set("fileFingerprint", preview.preview.fileFingerprint);
    form.set("previewBinding", preview.preview.previewBinding);
    form.set("importContractVersion", preview.preview.importContractVersion);
    const confirmed = await confirmPatientImportAction(form);
    if (confirmed.status !== "SUCCESS") throw new Error("Confirmation failed");
    expect(confirmed.summary).toMatchObject({ alreadyExists: 1, imported: 1, invalid: 4 });
    expect(await prisma.patientHospitalRelationship.findUniqueOrThrow({ where: { id: before.id }, include: { hospitalProfile: true, patientProfile: true, baseline: true } })).toEqual(before);
    expect(await prisma.patientHospitalRelationship.count()).toBe(2);
    const storedB = await prisma.patientHospitalRelationship.findFirstOrThrow({ where: { hospitalNumber: rowB.hospitalNumber as string }, include: { hospitalProfile: true, patientProfile: true } });
    const profileFields = ["gender", "phoneNumber", "houseNumber", "villageNumber", "villageName", "soi", "road", "province", "district", "subdistrict", "postalCode", "emergencyContactName", "emergencyContactPhone", "emergencyContactRelationship"] as const;
    const profileB = Object.fromEntries(profileFields.map((field) => [field, rowB[field]]));
    expect(storedB.hospitalProfile).toMatchObject(profileB);
    expect(storedB.patientProfile.dateOfBirth).toEqual(new Date("1980-01-15T00:00:00.000Z"));
    const detail = await getPatientDirectoryDetail(actor, storedB.id);
    expect(detail.profile).toMatchObject({ phoneNumber: "0812345678", emergencyContactRelationship: "พี่สาว" });
    expect(detail.profile.addressText).toContain("01234");
    expect((await getPatientDirectoryDetail(actor, before.id)).profile).toEqual(detail.profile);
    const download = await createPatientImportFailedRowsDownload(actor, { targetHospitalId: hospital.id, previewTargetHospitalId: hospital.id, fileFingerprint: preview.preview.fileFingerprint, previewBinding: preview.preview.previewBinding, effectiveDate: batchDate, importContractVersion: PATIENT_IMPORT_CONTRACT_VERSION, failedRowNumbers: [] }, upload);
    const bytes = Uint8Array.from(download.buffer);
    const failed = await readPatientImportFile({ name: download.filename, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer }, importTargetOf(hospital));
    expect(failed.candidates).toHaveLength(4);
    const firstFailed = failed.candidates[0];
    if (!firstFailed) throw new Error("Failed row missing");
    const phoneIndex = PATIENT_IMPORT_TEMPLATE_COLUMNS.findIndex(({ field }) => field === "phoneNumber");
    expect(failed.sourceRows.get(firstFailed.rowNumber)?.[phoneIndex]).toBe("invalid-source");
    expect(firstFailed.canonicalRow.fieldAssessments.phoneNumber.diagnostics).toContain("INVALID_VALUE");
  });

  it("rechecks a relationship created after preview and again inside the Serializable transaction", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    authenticatedActor.mockResolvedValue(actor);
    const rowAfterPreview = completeRow(nationalIds.partialFields);
    const upload = await createTemplateUpload(hospital, [{ ...rowAfterPreview, phoneNumber: "invalid", weight: "invalid", dateOfBirth: "invalid" }]);
    const form = new FormData();
    form.set("file", new File([await upload.arrayBuffer()], upload.name));
    form.set("targetHospitalId", hospital.id);
    const preview = await previewPatientImportAction(form);
    if (preview.status !== "SUCCESS") throw new Error("Preview failed");
    expect(preview.preview.rows[0]?.classification).toBe("INVALID");
    await importPatientProvisioning(actor, hospital.id, await readTemplateCandidates(hospital, [rowAfterPreview]), importDependencies(), { effectiveDate: batchDate });
    const afterCreated = await patientSnapshot();
    form.set("previewTargetHospitalId", hospital.id);
    form.set("fileFingerprint", preview.preview.fileFingerprint);
    form.set("previewBinding", preview.preview.previewBinding);
    form.set("importContractVersion", preview.preview.importContractVersion);
    expect(await confirmPatientImportAction(form)).toMatchObject({ status: "SUCCESS", summary: { alreadyExists: 1, imported: 0 } });
    expect(await patientSnapshot()).toEqual(afterCreated);
    const row = completeRow(nationalIds.allFields);
    const candidates = await readTemplateCandidates(hospital, [row]);
    expect((await previewPatientProvisioning(actor, hospital.id, candidates, prisma, { effectiveDate: batchDate })).rows[0]?.classification).toBe("READY");
    let created = false;
    let before: unknown;
    const raceDatabase = new Proxy(prisma, {
      get(target, property, receiver): unknown {
        if (property !== "$transaction") return Reflect.get(target, property, receiver);
        return async (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>, options: Parameters<PrismaClient["$transaction"]>[1]): Promise<unknown> => {
          if (!created) {
            created = true;
            await importPatientProvisioning(actor, hospital.id, candidates, importDependencies(), { effectiveDate: batchDate });
            before = await patientSnapshot();
          }
          return target.$transaction(operation, options);
        };
      },
    });
    expect(await importPatientProvisioning(actor, hospital.id, candidates, importDependencies(raceDatabase), { effectiveDate: batchDate })).toMatchObject({ alreadyExists: 1, imported: 0, baselineCreated: 0, classificationCreated: 0 });
    expect(await patientSnapshot()).toEqual(before);
    const ignored = await readTemplateCandidates(hospital, [{ ...row, phoneNumber: "invalid", weight: "invalid", dateOfBirth: "invalid" }]);
    expect(await importPatientProvisioning(actor, hospital.id, ignored, importDependencies())).toMatchObject({ alreadyExists: 1, imported: 0 });
    expect(await patientSnapshot()).toEqual(before);
  });

  it("reconciles all 26 Excel fields through bound preview/confirm, detail, duplicates and hospital-local self edits", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    authenticatedActor.mockResolvedValue(actor);
    const address = {
      houseNumber: "99/1", villageNumber: "07", villageName: "บ้านสุขใจ",
      soi: "สุขใจ", road: "ประชาร่วมใจ", province: "เชียงใหม่",
      district: "เมืองเชียงใหม่", subdistrict: "สุเทพ", postalCode: "01234",
    };
    const row = templateRow(nationalIds.allFields, "ทดสอบนำเข้า", {
      sourceSequenceNumber: "0001", hospitalNumber: "000071",
      dateOfBirth: "15 มกราคม 2523", gender: "หญิง", phoneNumber: "0812345678",
      ...address, emergencyContactName: "สมใจ ทดสอบ", emergencyContactPhone: "0891234567",
      emergencyContactRelationship: "พี่สาว", diabetesClassification: "เบาหวาน",
      weight: 72.5, height: 170, waistCircumference: 85, bloodSugarDtx: 126, hba1c: 6.5,
    });
    const file = await createTemplateUpload(hospital, [row], { rowNumbers: [7] });
    const form = new FormData();
    form.set("file", new File([await file.arrayBuffer()], file.name));
    form.set("targetHospitalId", hospital.id);
    form.set("effectiveDate", batchDate);
    const preview = await previewPatientImportAction(form);
    expect(preview.status).toBe("SUCCESS");
    if (preview.status !== "SUCCESS") throw new Error("Preview did not succeed");
    expect(preview.preview.rows[0]).toMatchObject({ classification: "READY", rowNumber: 7, sourceSequenceNumber: "0001", requirementGatedFields: [] });
    form.set("previewTargetHospitalId", hospital.id);
    form.set("fileFingerprint", preview.preview.fileFingerprint);
    form.set("previewBinding", preview.preview.previewBinding);
    form.set("importContractVersion", preview.preview.importContractVersion);
    const confirmed = await confirmPatientImportAction(form);
    expect(confirmed).toMatchObject({ status: "SUCCESS", summary: { imported: 1, baselineCreated: 1, classificationCreated: 1 } });

    const stored = await prisma.patientHospitalRelationship.findFirstOrThrow({
      where: { hospitalId: hospital.id }, include: { hospitalProfile: true, patientProfile: { include: { person: { include: { user: true } } } } },
    });
    expect(stored.hospitalNumber).toBe("000071");
    expect(stored.patientProfile.dateOfBirth).toEqual(new Date("1980-01-15T00:00:00.000Z"));
    expect(stored.hospitalProfile).toMatchObject({ ...address, addressText: null,
      gender: "หญิง", phoneNumber: "0812345678", emergencyContactName: "สมใจ ทดสอบ",
      emergencyContactPhone: "0891234567", emergencyContactRelationship: "พี่สาว", occupation: null, educationLevel: null,
    });
    expect(await prisma.patientBaseline.findFirstOrThrow({ where: { patientHospitalRelationshipId: stored.id } })).toMatchObject({
      recordedOn: new Date(`${batchDate}T00:00:00.000Z`), weight: 72.5, heightCm: 170,
      waistCircumference: 85, bloodSugarDtx: 126, hba1c: 6.5,
    });
    const detail = await getPatientDirectoryDetail(actor, stored.id);
    expect(detail).toMatchObject({ displayName: "สมชาย ทดสอบนำเข้า", hospitalNumber: "000071", classification: "DIABETES", profileSource: "HOSPITAL_LOCAL" });
    expect(detail.profile.addressText).toBe("99/1 หมู่ 07 บ้านสุขใจ ซอยสุขใจ ถนนประชาร่วมใจ ตำบลสุเทพ อำเภอเมืองเชียงใหม่ จังหวัดเชียงใหม่ 01234");
    const markup = renderToStaticMarkup(createElement(PatientProfileView, { profile: detail.profile, profileSource: detail.profileSource }));
    for (const value of ["15 มกราคม 2523", "หญิง", "0812345678", "สมใจ ทดสอบ", "0891234567", "พี่สาว", detail.profile.addressText]) expect(markup).toContain(value);
    expect(markup).not.toContain("ตรวจสอบความต้องการ");
    const repeated = await confirmPatientImportAction(form);
    expect(repeated).toMatchObject({ status: "SUCCESS", summary: { imported: 0, alreadyExists: 1 } });
    expect(await prisma.patientHospitalProfile.findUnique({ where: { patientHospitalRelationshipId: stored.id } })).toEqual(stored.hospitalProfile);
    const changed = await readTemplateCandidates(hospital, [{ ...row, phoneNumber: "0800000000", houseNumber: "ใหม่" }]);
    expect(await importPatientProvisioning(actor, hospital.id, changed)).toMatchObject({ alreadyExists: 1, imported: 0 });
    expect(await prisma.patientHospitalProfile.findUnique({ where: { patientHospitalRelationshipId: stored.id } })).toEqual(stored.hospitalProfile);

    const hospitalB = await createHospital();
    const actorB = await createOwnerActor(hospitalB.id);
    const conflictingBirth = await readTemplateCandidates(hospitalB, [{ ...row, dateOfBirth: "1981-01-15" }]);
    expect(await importPatientProvisioning(actorB, hospitalB.id, conflictingBirth)).toMatchObject({ conflict: 1, imported: 0 });
    expect(await prisma.patientHospitalRelationship.count({ where: { hospitalId: hospitalB.id } })).toBe(0);
    const other = await readTemplateCandidates(hospitalB, [{ ...row, phoneNumber: "0822222222", houseNumber: "22/2" }]);
    expect(await importPatientProvisioning(actorB, hospitalB.id, other, {}, { effectiveDate: batchDate })).toMatchObject({ imported: 1, classificationCreated: 0 });
    const storedB = await prisma.patientHospitalRelationship.findFirstOrThrow({ where: { hospitalId: hospitalB.id } });
    const detailB = await getPatientDirectoryDetail(actorB, storedB.id);
    expect(detailB.profile.phoneNumber).toBe("0822222222");
    expect(detailB.profile.addressText).toContain("22/2");
    await expect(getPatientDirectoryDetail(actor, storedB.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getPatientDirectoryDetail(actor, stored.id)).profile.phoneNumber).toBe("0812345678");
    const conflict = await readTemplateCandidates(hospitalB, [{ ...row, dateOfBirth: "1981-01-15" }]);
    expect(await previewPatientProvisioning(actorB, hospitalB.id, conflict)).toMatchObject({ rows: [{ classification: "CONFLICT" }] });
    expect(await importPatientProvisioning(actorB, hospitalB.id, conflict)).toMatchObject({ conflict: 1, imported: 0 });

    const user = stored.patientProfile.person.user;
    if (!user) throw new Error("Imported patient user is missing");
    await prisma.user.update({ where: { id: user.id }, data: { status: UserStatus.ACTIVE, authSubject: randomUUID() } });
    const patientActor: ActorContext = { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
    const own = await getOwnPatientHospitalProfile(patientActor, stored.id);
    expect(own.profile.addressText).toBe(detail.profile.addressText);
    expect(own.emergencyContactRelationship).toBe("พี่สาว");
    await updateOwnPatientHospitalProfile(patientActor, stored.id, { expectedVersion: 1, phoneNumber: "0833333333", addressText: own.profile.addressText });
    expect(await prisma.patientHospitalProfile.findUniqueOrThrow({ where: { patientHospitalRelationshipId: stored.id } })).toMatchObject({ ...address, addressText: null, version: 2, emergencyContactRelationship: "พี่สาว" });
    await expect(updateOwnPatientHospitalProfile(patientActor, stored.id, { expectedVersion: 1, phoneNumber: "0844444444" })).rejects.toMatchObject({ code: "CONFLICT" });
    await updateOwnPatientHospitalProfile(patientActor, stored.id, { expectedVersion: 2, addressText: "ที่อยู่ใหม่ของผู้ป่วย" });
    expect(await prisma.patientHospitalProfile.findUniqueOrThrow({ where: { patientHospitalRelationshipId: stored.id } })).toMatchObject({ houseNumber: null, villageNumber: null, villageName: null, soi: null, road: null, province: null, district: null, subdistrict: null, postalCode: null, addressText: "ที่อยู่ใหม่ของผู้ป่วย", version: 3, emergencyContactRelationship: "พี่สาว" });
    expect((await getPatientDirectoryDetail(actor, stored.id)).profile.addressText).toBe("ที่อยู่ใหม่ของผู้ป่วย");
    expect((await getOwnPatientHospitalProfile(patientActor, storedB.id)).profile.phoneNumber).toBe("0822222222");
    const audits = stringifyWithoutUuidValues(await prisma.auditEvent.findMany({ select: { metadata: true } }));
    for (const privateValue of [nationalIds.allFields, "0812345678", "สมใจ ทดสอบ", "99/1"]) expect(audits).not.toContain(privateValue);
  }, 20000);

  it("rejects malformed populated profile cells in both actual preview and confirmation", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    authenticatedActor.mockResolvedValue(actor);
    const file = await createTemplateUpload(hospital, [
      templateRow(nationalIds.allFields, "วันเกิดผิด", { dateOfBirth: "31/02/2523" }),
      templateRow(nationalIds.partialFields, "รหัสผิด", { postalCode: "1234" }),
      templateRow(nationalIds.noBaseline, "สูตรโทรศัพท์", { phoneNumber: { formula: "1+1", result: 2 } }),
    ]);
    const form = new FormData();
    form.set("file", new File([await file.arrayBuffer()], file.name));
    form.set("targetHospitalId", hospital.id);
    const preview = await previewPatientImportAction(form);
    if (preview.status !== "SUCCESS") throw new Error("Preview should report invalid rows");
    expect(preview.preview.rows.map((row) => row.classification)).toEqual(["INVALID", "INVALID", "INVALID"]);
    form.set("previewTargetHospitalId", hospital.id);
    form.set("fileFingerprint", preview.preview.fileFingerprint);
    form.set("previewBinding", preview.preview.previewBinding);
    form.set("importContractVersion", preview.preview.importContractVersion);
    expect(await confirmPatientImportAction(form)).toMatchObject({ status: "SUCCESS", summary: { imported: 0, invalid: 3 } });
    expect(await prisma.patientProfile.count()).toBe(0);
    expect(await prisma.patientHospitalProfile.count()).toBe(0);
  });
  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("persists all approved Baseline fields with one shared date and bounded audits", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.allFields, "ทดสอบนำเข้า", {
        weight: 72.5,
        height: 170,
        waistCircumference: 85,
        bloodSugarDtx: 126,
        hba1c: 6.5,
        bloodPressureSystolic: 132,
        bloodPressureDiastolic: 84,
        cvdRiskScore: 12.5,
        dateOfBirth: "15 มกราคม 2523",
        gender: "หญิง",
        phoneNumber: "0812345678",
      }),
    );

    const preview = await previewPatientProvisioning(actor, hospital.id, [candidate], prisma, {
      effectiveDate: batchDate,
    });
    const summary = await importPatientProvisioning(
      actor,
      hospital.id,
      [candidate],
      importDependencies(),
      { effectiveDate: batchDate },
    );

    expect(preview.rows[0]).toMatchObject({
      classification: "READY",
      baselineStatus: "BASELINE_READY",
    });
    expect(summary).toMatchObject({ imported: 1, baselineCreated: 1 });
    expect(await prisma.patientProfile.findFirstOrThrow()).toMatchObject({
      dateOfBirth: new Date("1980-01-15T00:00:00.000Z"),
    });
    expect(await prisma.patientHospitalProfile.findFirstOrThrow()).toMatchObject({
      gender: "หญิง", phoneNumber: "0812345678",
    });
    expect(summary.rows[0]).toMatchObject({
      result: "IMPORTED",
      baselineStatus: "BASELINE_CREATED",
    });

    const baseline = await prisma.patientBaseline.findFirstOrThrow({
      select: {
        id: true,
        patientHospitalRelationshipId: true,
        recordedOn: true,
        weight: true,
        heightCm: true,
        waistCircumference: true,
        bloodSugarDtx: true,
        hba1c: true,
        bloodPressureSystolic: true,
        bloodPressureDiastolic: true,
        cvdRiskScore: true,
      },
    });
    expect(baseline).toMatchObject({
      recordedOn: new Date(batchDate + "T00:00:00.000Z"),
      weight: 72.5,
      heightCm: 170,
      waistCircumference: 85,
      bloodSugarDtx: 126,
      hba1c: 6.5,
      bloodPressureSystolic: 132,
      bloodPressureDiastolic: 84,
      cvdRiskScore: 12.5,
    });
    expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "patient_baseline.created" } })).toBe(1);
    const baselineAudit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: "patient_baseline.created" },
      select: { metadata: true },
    });
    expect(baselineAudit.metadata).toStrictEqual({
      source: "ROSTER_IMPORT",
      patientBaselineId: baseline.id,
      patientHospitalRelationshipId: baseline.patientHospitalRelationshipId,
    });
  });

  it("creates a partial Baseline only when at least one approved value exists", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const partialCandidate = await readCandidate(
      hospital,
      templateRow(nationalIds.partialFields, "บางส่วน", { weight: 70, height: "", hba1c: "" }),
    );
    const noBaselineCandidate = await readCandidate(
      hospital,
      templateRow(nationalIds.noBaseline, "ไม่มีข้อมูลตั้งต้น", { weight: "", height: "", hba1c: "" }),
    );

    const partialSummary = await importPatientProvisioning(
      actor,
      hospital.id,
      [partialCandidate],
      importDependencies(),
      { effectiveDate: batchDate },
    );
    const noBaselineSummary = await importPatientProvisioning(
      actor,
      hospital.id,
      [noBaselineCandidate],
      importDependencies(),
    );

    expect(partialSummary).toMatchObject({ imported: 1, baselineCreated: 1 });
    expect(noBaselineSummary).toMatchObject({ imported: 1, baselineCreated: 0 });
    const withoutProfileFields = await prisma.patientHospitalRelationship.findFirstOrThrow({
      where: { patientProfile: { person: { identityKeyHash: hashIdentityReference({ namespace: "thai-national-id", value: nationalIds.noBaseline }) } } },
      include: { patientProfile: true, hospitalProfile: true },
    });
    expect(withoutProfileFields.patientProfile.dateOfBirth).toBeNull();
    expect(withoutProfileFields.hospitalProfile).toMatchObject({ gender: null, phoneNumber: null,
      addressText: null, houseNumber: null, villageNumber: null, villageName: null, soi: null,
      road: null, province: null, district: null, subdistrict: null, postalCode: null,
      emergencyContactName: null, emergencyContactPhone: null, emergencyContactRelationship: null,
    });
    expect(await prisma.patientBaseline.count()).toBe(1);
    expect(await prisma.patientBaseline.findFirstOrThrow({ select: { weight: true, heightCm: true, hba1c: true } })).toEqual({
      weight: 70,
      heightCm: null,
      hba1c: null,
    });
  });

  it("creates a Baseline from a row whose only Baseline value is the CVD risk score (v4)", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const candidate = await readCandidate(hospital, templateRow(thaiNationalId(4101), "ซีวีดีอย่างเดียว", { cvdRiskScore: 7.5 }));

    const summary = await importPatientProvisioning(actor, hospital.id, [candidate], importDependencies(), {
      effectiveDate: batchDate,
    });

    expect(summary).toMatchObject({ imported: 1, baselineCreated: 1 });
    expect(await prisma.patientBaseline.findFirstOrThrow({
      select: { cvdRiskScore: true, weight: true, bloodPressureSystolic: true },
    })).toEqual({ cvdRiskScore: 7.5, weight: null, bloodPressureSystolic: null });
  });

  it.each([
    ["an out-of-range systolic value", { bloodPressureSystolic: 301, bloodPressureDiastolic: 80 }, "ความดันตัวบนต้องอยู่ระหว่าง 40–300 มม.ปรอท"],
    ["an out-of-range diastolic value", { bloodPressureDiastolic: 201 }, "ความดันตัวล่างต้องอยู่ระหว่าง 20–200 มม.ปรอท"],
    ["systolic not above diastolic", { bloodPressureSystolic: 90, bloodPressureDiastolic: 90 }, "ความดันตัวบนต้องมากกว่าความดันตัวล่าง"],
    ["an out-of-range CVD risk score", { cvdRiskScore: 101 }, "CVD risk score ต้องอยู่ระหว่าง 0–100% และมีทศนิยมไม่เกิน 1 ตำแหน่ง"],
    ["a CVD risk score with two decimals", { cvdRiskScore: 12.25 }, "CVD risk score ต้องอยู่ระหว่าง 0–100% และมีทศนิยมไม่เกิน 1 ตำแหน่ง"],
  ] as const)("reports %s on its row, keeps the original cells in the failed-rows export and imports nothing", async (_name, values, reason) => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    authenticatedActor.mockResolvedValue(actor);
    const upload = await createTemplateUpload(hospital, [templateRow(thaiNationalId(4201), "ค่าผิด", { weight: 70, ...values })]);
    const form = new FormData();
    form.set("file", new File([await upload.arrayBuffer()], upload.name));
    form.set("targetHospitalId", hospital.id);
    form.set("effectiveDate", batchDate);
    const preview = await previewPatientImportAction(form);
    if (preview.status !== "SUCCESS") throw new Error("Preview failed");

    expect(preview.preview.rows).toHaveLength(1);
    expect(preview.preview.rows[0]).toMatchObject({
      rowNumber: 3,
      classification: "INVALID",
      baselineStatus: "BASELINE_DATA_INVALID",
      reason,
    });

    const download = await createPatientImportFailedRowsDownload(actor, {
      targetHospitalId: hospital.id,
      previewTargetHospitalId: hospital.id,
      fileFingerprint: preview.preview.fileFingerprint,
      previewBinding: preview.preview.previewBinding,
      effectiveDate: batchDate,
      importContractVersion: PATIENT_IMPORT_CONTRACT_VERSION,
      failedRowNumbers: [],
    }, upload);
    const bytes = Uint8Array.from(download.buffer);
    const failed = await readPatientImportFile(
      { name: download.filename, size: bytes.byteLength, arrayBuffer: async () => bytes.slice().buffer },
      importTargetOf(hospital),
    );
    const exportedRow = failed.candidates[0];
    if (!exportedRow) throw new Error("Failed row missing");
    const exported: Readonly<Record<string, unknown>> = exportedRow.canonicalRow.clinicalCandidates;
    for (const [field, value] of Object.entries(values)) {
      expect(exported[field]).toBe(value);
    }
    expect(await prisma.patientBaseline.count()).toBe(0);
  });

  it("rolls back a newly provisioned Patient core when the Baseline write fails", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.rollback, "แถวล้มเหลว", { weight: 72.5 }),
    );

    const summary = await importPatientProvisioning(
      actor,
      hospital.id,
      [candidate],
      importDependencies(createBaselineFailureDatabase()),
      { effectiveDate: batchDate },
    );

    expect(summary).toMatchObject({ imported: 0, failed: 1 });
    expect(summary.rows[0]).toMatchObject({ result: "FAILED" });
    expect(
      await prisma.person.count({
        where: {
          identityKeyHash: hashIdentityReference({
            namespace: "thai-national-id",
            value: nationalIds.rollback,
          }),
        },
      }),
    ).toBe(0);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.userRole.count({ where: { role: Role.PATIENT } })).toBe(0);
    expect(await prisma.patientProfile.count()).toBe(0);
    expect(await prisma.patientHospitalRelationship.count()).toBe(0);
    expect(await prisma.patientHospitalProfile.count()).toBe(0);
    expect(await prisma.patientBaseline.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: "patient_baseline.created" } })).toBe(0);
  });

  it("keeps independent rows independent when one existing patient does not match", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    await provisionPatient(
      actor,
      patientInput(nationalIds.independentConflict, hospital.id, "แถวขัดแย้ง"),
    );
    const candidates = await readTemplateCandidates(hospital, [
      templateRow(nationalIds.independentValid, "แถวสำเร็จ", { weight: 71 }),
      templateRow(nationalIds.independentConflict, "ชื่อไม่ตรงกัน", { weight: 71 }),
    ]);

    const summary = await importPatientProvisioning(
      actor,
      hospital.id,
      candidates,
      importDependencies(),
      { effectiveDate: batchDate },
    );

    expect(summary).toMatchObject({ imported: 1, conflict: 1, baselineCreated: 1 });
    expect(summary.rows.map(({ result }) => result)).toEqual(["IMPORTED", "CONFLICT"]);
    expect(await prisma.patientHospitalRelationship.count()).toBe(2);
    expect(await prisma.patientBaseline.count()).toBe(1);
  });

  it("never changes an existing patient: changed baseline values are ignored and nothing is overwritten", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const patient = await provisionPatient(
      actor,
      patientInput(nationalIds.sameImport, hospital.id, "ข้อมูลเดิม"),
    );
    await createPatientBaseline(
      actor,
      {
        patientHospitalRelationshipId: patient.relationshipId,
        recordedOn: batchDate,
        weight: 70,
        waistCircumference: 85,
        bloodPressureSystolic: 120,
        bloodPressureDiastolic: 80,
        summary: "สรุปเดิม",
      },
      importDependencies(),
    );
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.sameImport, "ข้อมูลเดิม", {
        weight: 99,
        waistCircumference: 120,
        height: 190,
        hba1c: 9,
      }),
    );

    const preview = await previewPatientProvisioning(actor, hospital.id, [candidate], prisma, {
      effectiveDate: "2026-08-15",
    });
    const summary = await importPatientProvisioning(
      actor,
      hospital.id,
      [candidate],
      importDependencies(),
      { effectiveDate: "2026-08-15" },
    );

    expect(preview.rows[0]).toMatchObject({ classification: "ALREADY_EXISTS", baselineStatus: "NOT_APPLICABLE" });
    expect(summary).toMatchObject({ imported: 0, alreadyExists: 1, conflict: 0, baselineCreated: 0 });
    expect(await prisma.patientBaseline.count()).toBe(1);
    expect(
      await prisma.patientBaseline.findFirstOrThrow({
        select: {
          recordedOn: true,
          weight: true,
          waistCircumference: true,
          heightCm: true,
          hba1c: true,
          bloodPressureSystolic: true,
          summary: true,
        },
      }),
    ).toEqual({
      recordedOn: new Date(batchDate + "T00:00:00.000Z"),
      weight: 70,
      waistCircumference: 85,
      heightCm: null,
      hba1c: null,
      bloodPressureSystolic: 120,
      summary: "สรุปเดิม",
    });
  });

  it("does not create a Baseline for an existing patient that has none, and does not need a date for it", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    await provisionPatient(
      actor,
      patientInput(nationalIds.existingWithoutBaseline, hospital.id, "มี core แล้ว"),
    );
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.existingWithoutBaseline, "มี core แล้ว", { weight: 70 }),
    );

    const preview = await previewPatientProvisioning(actor, hospital.id, [candidate], prisma);
    const summary = await importPatientProvisioning(actor, hospital.id, [candidate], importDependencies());

    expect(preview.baselineDateRequired).toBe(false);
    expect(summary).toMatchObject({ imported: 0, alreadyExists: 1, baselineCreated: 0 });
    expect(summary.rows[0]).toMatchObject({ result: "ALREADY_EXISTS", baselineStatus: "NOT_APPLICABLE" });
    expect(await prisma.patientHospitalRelationship.count()).toBe(1);
    expect(await prisma.patientBaseline.count()).toBe(0);
    expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(1);
  });

  it("does not fill in a missing HN or touch a blank source height of an existing patient", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const patient = await provisionPatient(actor, {
      ...patientInput(nationalIds.blankHeight, hospital.id, "ส่วนสูงเดิม"),
      hospitalNumber: undefined,
    });
    await createPatientBaseline(
      actor,
      {
        patientHospitalRelationshipId: patient.relationshipId,
        recordedOn: batchDate,
        weight: 70,
        heightCm: 170,
      },
      importDependencies(),
    );
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.blankHeight, "ส่วนสูงเดิม", { weight: 70, height: "" }),
    );

    const summary = await importPatientProvisioning(
      actor,
      hospital.id,
      [candidate],
      importDependencies(),
      { effectiveDate: batchDate },
    );

    expect(summary).toMatchObject({ alreadyExists: 1, conflict: 0 });
    expect(await prisma.patientBaseline.findFirstOrThrow({ select: { heightCm: true } })).toEqual({
      heightCm: 170,
    });
    expect(
      await prisma.patientHospitalRelationship.findFirstOrThrow({ select: { hospitalNumber: true } }),
    ).toEqual({ hospitalNumber: null });
    expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(1);
  });

  it("requires an explicit date for new patients with Baseline data and never fabricates it", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.allFields, "ต้องระบุวันที่", { weight: 70 }),
    );

    const preview = await previewPatientProvisioning(actor, hospital.id, [candidate], prisma);

    expect(preview).toMatchObject({
      effectiveDate: null,
      baselineDateRequired: true,
    });
    expect(preview.rows[0]).toMatchObject({
      classification: "INVALID",
      baselineStatus: "BASELINE_DATE_REQUIRED",
    });
    await expect(importPatientProvisioning(actor, hospital.id, [candidate], importDependencies())).rejects.toMatchObject({
      code: "VALIDATION",
    });
    expect(await prisma.patientHospitalRelationship.count()).toBe(0);
  });

  it("keeps concurrent confirmations idempotent without duplicate core or Baseline rows", async () => {
    const hospital = await createHospital();
    const actor = await createOwnerActor(hospital.id);
    const candidate = await readCandidate(
      hospital,
      templateRow(nationalIds.concurrent, "พร้อมกัน", { weight: 70, height: 170 }),
    );

    const outcomes = await Promise.all([
      importPatientProvisioning(actor, hospital.id, [candidate], importDependencies(), {
        effectiveDate: batchDate,
      }),
      importPatientProvisioning(actor, hospital.id, [candidate], importDependencies(), {
        effectiveDate: batchDate,
      }),
    ]);

    expect(outcomes.every((summary) => summary.failed === 0 && summary.conflict === 0)).toBe(true);
    expect(outcomes.reduce((total, summary) => total + summary.imported, 0)).toBe(1);
    expect(outcomes.reduce((total, summary) => total + summary.alreadyExists, 0)).toBe(1);
    expect(
      await prisma.person.count({
        where: {
          identityKeyHash: hashIdentityReference({
            namespace: "thai-national-id",
            value: nationalIds.concurrent,
          }),
        },
      }),
    ).toBe(1);
    expect(await prisma.userRole.count({ where: { role: Role.PATIENT } })).toBe(1);
    expect(await prisma.patientHospitalRelationship.count()).toBe(1);
    expect(await prisma.patientBaseline.count()).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "patient_baseline.created" } })).toBe(1);
  });

  describe("append-only re-import", () => {
    const names = (seed: number): TemplateRow =>
      templateRow(thaiNationalId(seed), "ผู้ป่วยต่อท้าย", { weight: 60 + (seed % 20) });

    it("imports 100, then re-imports 130: 30 new, 100 already exist, no duplicates, existing data unchanged", async () => {
      const hospital = await createHospital();
      const actor = await createOwnerActor(hospital.id);
      const first = Array.from({ length: 100 }, (_, index) => names(index));
      const firstSummary = await importPatientProvisioning(
        actor,
        hospital.id,
        await readTemplateCandidates(hospital, first),
        importDependencies(),
        { effectiveDate: batchDate },
      );

      expect(firstSummary).toMatchObject({ imported: 100, alreadyExists: 0 });
      const patientAudits = await prisma.auditEvent.count({ where: { action: "patient.provisioned" } });
      const baselineBefore = await prisma.patientBaseline.findMany({
        orderBy: { patientHospitalRelationshipId: "asc" },
        select: { patientHospitalRelationshipId: true, weight: true, recordedOn: true },
      });

      // The 30 appended patients are new; the first 100 now carry *different* values in the file.
      const appended = Array.from({ length: 30 }, (_, index) => names(1000 + index));
      const changedExisting = first.map((row) => ({ ...row, weight: 200, diabetesClassification: "เบาหวาน" }));
      const secondSummary = await importPatientProvisioning(
        actor,
        hospital.id,
        await readTemplateCandidates(hospital, [...changedExisting, ...appended]),
        importDependencies(),
        { effectiveDate: "2026-09-01" },
      );

      expect(secondSummary).toMatchObject({
        imported: 30,
        alreadyExists: 100,
        conflict: 0,
        failed: 0,
        invalid: 0,
        classificationCreated: 0,
      });
      expect(await prisma.patientHospitalRelationship.count()).toBe(130);
      expect(await prisma.patientProfile.count()).toBe(130);
      expect(await prisma.auditEvent.count({ where: { action: "patient.provisioned" } })).toBe(patientAudits + 30);
      expect(await prisma.patientClassification.count()).toBe(0);

      const baselineAfter = await prisma.patientBaseline.findMany({
        where: { patientHospitalRelationshipId: { in: baselineBefore.map((row) => row.patientHospitalRelationshipId) } },
        orderBy: { patientHospitalRelationshipId: "asc" },
        select: { patientHospitalRelationshipId: true, weight: true, recordedOn: true },
      });
      expect(baselineAfter).toEqual(baselineBefore);
      expect(await prisma.patientBaseline.count()).toBe(130);
    }, 120_000);

    it("keeps imported patients free of an OSM", async () => {
      const hospital = await createHospital();
      const actor = await createOwnerActor(hospital.id);

      await importPatientProvisioning(
        actor,
        hospital.id,
        await readTemplateCandidates(hospital, [names(1), names(2)]),
        importDependencies(),
        { effectiveDate: batchDate },
      );

      expect(await prisma.patientOsmAssignment.count()).toBe(0);
    });
  });

  describe("hospital binding", () => {
    it("rejects hospital B's file for hospital A without writing anything", async () => {
      const hospitalA = await createHospital();
      const hospitalB = await createHospital();
      await createOwnerActor(hospitalA.id);

      await expect(
        readTemplateCandidates(hospitalB, [names(1)], {}, hospitalA),
      ).rejects.toMatchObject({ code: "VALIDATION" });
      expect(await prisma.patientHospitalRelationship.count()).toBe(0);
    });

    function names(seed: number): TemplateRow {
      return templateRow(thaiNationalId(seed), "ผู้ป่วยโรงพยาบาล");
    }
  });

  describe("failed-rows export", () => {
    it("exports only the rows that were not imported, and the fixed file imports", async () => {
      const hospital = await createHospital();
      const actor = await createOwnerActor(hospital.id);
      await provisionPatient(actor, patientInput(nationalIds.independentConflict, hospital.id, "แถวขัดแย้ง"));
      const upload: PatientImportUpload = await createTemplateUpload(hospital, [
        templateRow(nationalIds.independentValid, "แถวสำเร็จ"),
        templateRow(nationalIds.independentConflict, "แถวขัดแย้ง"),
        templateRow(thaiNationalId(9001), "ข้อมูลผิด", { nationalId: "123" }),
        templateRow(nationalIds.independentConflict, "ชื่อไม่ตรงกัน"),
      ]);
      const fileFingerprint = await hashPatientImportFile(upload);
      const previewBinding = createPatientImportPreviewBinding(fileFingerprint, hospital.id, actor.userId);
      const candidates = await readPatientImportCandidates(upload, importTargetOf(hospital));

      const summary = await importPatientProvisioning(actor, hospital.id, candidates, importDependencies());
      expect(summary).toMatchObject({ imported: 1, alreadyExists: 0, conflict: 0 });
      expect(summary.rows.map(({ result }) => result)).toEqual([
        "IMPORTED",
        "DUPLICATE_IN_FILE",
        "INVALID",
        "DUPLICATE_IN_FILE",
      ]);

      const download = await createPatientImportFailedRowsDownload(
        actor,
        {
          targetHospitalId: hospital.id,
          previewTargetHospitalId: hospital.id,
          fileFingerprint,
          previewBinding,
          importContractVersion: PATIENT_IMPORT_CONTRACT_VERSION,
          failedRowNumbers: [],
        },
        upload,
      );
      const failedUpload: PatientImportUpload = {
        name: download.filename,
        size: download.buffer.byteLength,
        arrayBuffer: async () =>
          download.buffer.buffer.slice(
            download.buffer.byteOffset,
            download.buffer.byteOffset + download.buffer.byteLength,
          ) as ArrayBuffer,
      };
      const failedCandidates = await readPatientImportCandidates(failedUpload, importTargetOf(hospital));

      // Rows 5 (invalid) and the two duplicates come back; the imported and existing rows do not.
      expect(failedCandidates.map(({ rowNumber }) => rowNumber)).toEqual([3, 4, 5]);
      expect(failedCandidates.map(({ canonicalRow }) => canonicalRow.identity.familyName)).toEqual([
        "แถวขัดแย้ง",
        "ข้อมูลผิด",
        "ชื่อไม่ตรงกัน",
      ]);
    });
  });
});
