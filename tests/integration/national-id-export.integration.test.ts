import ExcelJS from "exceljs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { attachHospitalServiceArea } from "@/modules/hospital-service-areas/services/hospital-service-area-service";
import {
  exportGlobalAdminHospitalReportingWorkbook,
  exportHospitalReportingWorkbook,
} from "@/modules/reporting/services/hospital-report-workbook-service";
import { exportNetworkReportWorkbook } from "@/modules/reporting/services/network-report-export-service";

import { signedInActor } from "../support/signed-in-actor";
import {
  admin,
  cleanupNationalIdFixtures,
  hospital,
  owner,
  patient,
  storedRow,
  thaiNationalId,
} from "./support/national-id";

/** ADR-0037 NID-D1, NID-D7: only the exported report workbook carries the national ID, in column D "ID". */

const db = getPrisma();
const SHEETS = ["Dashboard ภาพรวม", "รายงานการจัดบริการ"] as const;

/** Column D of both template sheets, from row 9, as written in the file. */
async function columnD(buffer: Buffer): Promise<Array<{ sheet: string; value: unknown; numFmt: string }>> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  return SHEETS.flatMap((name) => {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) throw new Error(`Missing worksheet ${name}`);
    const cells: Array<{ sheet: string; value: unknown; numFmt: string }> = [];
    for (let rowNumber = 9; rowNumber <= sheet.rowCount; rowNumber += 1) {
      const cell = sheet.getCell(rowNumber, 4);
      if (cell.value !== null && cell.value !== "") cells.push({ sheet: name, value: cell.value, numFmt: cell.numFmt });
    }
    return cells;
  });
}

async function workbookText(buffer: Buffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(buffer).buffer);
  const values: string[] = [];
  workbook.eachSheet((sheet) => sheet.eachRow((row) => row.eachCell((cell) => values.push(cell.text))));
  return values.join(" ");
}

describe("ADR-0037 national ID in the report ID column / PostgreSQL", () => {
  beforeAll(async () => { await db.$connect(); });
  afterEach(cleanupNationalIdFixtures);
  afterAll(async () => { await db.$disconnect(); });

  it("puts the national ID in column D of the hospital and ADMIN exports, audits a count only, and keeps it out of other Hospitals", async () => {
    const hospitalA = await hospital("รพ. ส่งออก ก");
    const hospitalB = await hospital("รพ. ส่งออก ข");
    const ownerA = await owner(hospitalA.id);
    const ownerB = await owner(hospitalB.id);
    const nationalIdA = thaiNationalId();
    const nationalIdB = thaiNationalId();
    await patient(ownerA, hospitalA.id, nationalIdA);
    await patient(ownerB, hospitalB.id, nationalIdB);

    const hospitalExport = await exportHospitalReportingWorkbook(ownerA, { hospitalId: hospitalA.id });
    const cellsA = await columnD(hospitalExport.buffer);
    expect(cellsA).toEqual(SHEETS.map((sheet) => ({ sheet, value: nationalIdA, numFmt: "@" })));
    expect(await workbookText(hospitalExport.buffer)).not.toContain(nationalIdB);

    const unrelated = await exportHospitalReportingWorkbook(ownerB, { hospitalId: hospitalB.id });
    expect((await columnD(unrelated.buffer)).map(({ value }) => value)).toEqual([nationalIdB, nationalIdB]);
    expect(await workbookText(unrelated.buffer)).not.toContain(nationalIdA);

    const adminActor = await admin();
    const adminExport = await exportGlobalAdminHospitalReportingWorkbook(adminActor, { hospitalId: hospitalA.id });
    expect(await columnD(adminExport.buffer)).toEqual(SHEETS.map((sheet) => ({ sheet, value: nationalIdA, numFmt: "@" })));

    const events = await db.auditEvent.findMany({
      where: { actorUserId: { in: [ownerA.userId, adminActor.userId] }, action: { in: ["hospital_reporting.export.prepared", "global_reporting.export.prepared"] } },
      select: { action: true, metadata: true },
    });
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event.metadata).toMatchObject({ includesIdentityNumber: true, identityNumberCount: 1 });
    }
    const allAudits = JSON.stringify(await db.auditEvent.findMany({ select: { metadata: true } }));
    expect(allAudits).not.toContain(nationalIdA);
    expect(allAudits).not.toContain(nationalIdB);
  });

  it("leaves column D empty for a Patient without a stored ID or whose ID no longer matches the Person", async () => {
    const target = await hospital("รพ. ไม่มีเลขบัตร");
    const actor = await owner(target.id);
    const nationalId = thaiNationalId();
    const personId = await patient(actor, target.id, nationalId);
    await db.personNationalIdentity.delete({ where: { personId } });

    const missing = await exportHospitalReportingWorkbook(actor, { hospitalId: target.id });
    expect(await columnD(missing.buffer)).toEqual([]);

    // NID-D5: a row copied from another Person fails its AAD and stays empty.
    const otherId = thaiNationalId();
    const otherPersonId = await patient(actor, target.id, otherId);
    const copied = await storedRow(otherPersonId);
    if (!copied) throw new Error("The other Patient has no stored national ID");
    await db.personNationalIdentity.create({ data: { personId, ...copied } });

    const tampered = await exportHospitalReportingWorkbook(actor, { hospitalId: target.id });
    expect((await columnD(tampered.buffer)).map(({ value }) => value)).toEqual([otherId, otherId]);
    const [event] = await db.auditEvent.findMany({
      where: { actorUserId: actor.userId, action: "hospital_reporting.export.prepared" },
      orderBy: { createdAt: "desc" },
      take: 1,
      select: { metadata: true },
    });
    expect(event?.metadata).toMatchObject({ includesIdentityNumber: true, identityNumberCount: 1 });
  });

  it("puts the national ID in column D of the network export for every selected Hospital", async () => {
    const parent = await hospital("รพ. แม่ข่าย เลขบัตร", "PARENT");
    const child = await hospital("รพ.สต. ลูกข่าย เลขบัตร", "CHILD");
    const outside = await hospital("รพ. นอกเครือข่าย เลขบัตร");
    const parentOwner = await owner(parent.id);
    const childOwner = await owner(child.id);
    const outsideOwner = await owner(outside.id);
    await attachHospitalServiceArea(await signedInActor(parentOwner), { parentHospitalId: parent.id, childHospitalId: child.id });
    const parentId = thaiNationalId();
    const childId = thaiNationalId();
    const outsideId = thaiNationalId();
    await patient(parentOwner, parent.id, parentId);
    await patient(childOwner, child.id, childId);
    await patient(outsideOwner, outside.id, outsideId);

    const { buffer } = await exportNetworkReportWorkbook(parentOwner, { parentHospitalId: parent.id, hospitalIds: "ALL" });
    const values = (await columnD(buffer)).map(({ value }) => value);
    expect(values.filter((value) => value === parentId)).toHaveLength(2);
    expect(values.filter((value) => value === childId)).toHaveLength(2);
    expect(await workbookText(buffer)).not.toContain(outsideId);

    const [event] = await db.auditEvent.findMany({
      where: { actorUserId: parentOwner.userId, action: "hospital_reporting.network_export.prepared" },
      select: { metadata: true },
    });
    expect(event?.metadata).toMatchObject({ includesIdentityNumber: true, identityNumberCount: 2 });
    expect(JSON.stringify(event)).not.toContain(parentId);
  });
});
