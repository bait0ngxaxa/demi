# National ID in the report export — handoff

- Branch `feat/national-id-export`
- Authority: [ADR-0037](../adr/0037-encrypted-national-id-for-report-export.md); decisions [NID-D1..NID-D8](../requirements/WB_ALIGNMENT_DECISIONS.md#national-id-in-the-report-export-2026-12-12); network export amendment in [ADR-0025](../adr/0025-network-report-export.md#amendment-2026-12-13--national-id-in-column-d)
- Product Owner requirement 2026-12-12: คอลัมน์ D "ID" ของ template รายงานคือเลขบัตรประจำตัวประชาชน ไม่ใช่ HN

## ก่อน deploy: ตั้ง env (ทุก environment)

1. สร้าง key: `openssl rand -base64 32`
2. ตั้งในไฟล์ env ของ environment นั้น (VPS: `/etc/demi/demi.env`; local: `.env`):

   ```sh
   DEMI_NATIONAL_ID_KEYS=1:<ผลจาก openssl rand -base64 32>
   DEMI_NATIONAL_ID_KEY_CURRENT=1
   ```

3. ตรวจ: `npm run env:check -- --strict /etc/demi/demi.env` (ต้องไม่มี MISSING/INVALID; รายงานเฉพาะชื่อ ไม่แสดงค่า)
4. สำรอง key ไว้ใน secret store/password manager ของทีม — ถ้า key หายทั้งหมด เลขบัตรที่เก็บไว้จะอ่านไม่ได้ จนกว่าจะนำเข้าบุคคลเหล่านั้นใหม่
5. VPS/PM2: `prisma migrate deploy` (migration `20261215100000_person_national_identity`) แล้ว reload ตาม [DEPLOY_VPS.md](../operations/DEPLOY_VPS.md) §4; `/api/health` ต้องผ่าน

ถ้าไม่ตั้ง: `env:check` และ `/api/health` รายงาน MISSING, การเพิ่มบุคคลจากเลขบัตร (นำเข้า, เพิ่มเจ้าหน้าที่, onboarding ฯลฯ) และการส่งออกรายงานล้มเหลวแบบปิด (fail closed)

Key ต้องยาว 32 bytes, ไม่ซ้ำ `IDENTITY_HASH_SECRET`/`DEMI_APP_SIGNING_SECRET` และแต่ละ version ต้องเป็น key ต่างกัน. การ rotate: ADR-0037 §Rotation procedure และ DEPLOY_VPS.md §5

## ข้อมูลเดิม: demo reset / นำเข้าใหม่

ไม่มี data migration (บุคคลเดิมไม่มีเลขบัตรจริงให้กู้คืนจาก hash). หลัง deploy:

- ผู้ป่วยที่มีอยู่แล้ว: นำเข้าไฟล์รายชื่อเดิมของโรงพยาบาลนั้นอีกครั้ง แถวที่เป็น "มีอยู่แล้ว" (ALREADY_EXISTS) จะไม่เปลี่ยนข้อมูลอื่น แต่เก็บเลขบัตรให้ (backfill หลังตรวจว่า hash ตรงกับบุคคล)
- เจ้าหน้าที่/อสม. ที่มีอยู่แล้ว: ได้เลขบัตรเมื่อถูกเพิ่มเข้าโรงพยาบาลครั้งถัดไป (การเพิ่มซ้ำในโรงพยาบาลเดิมที่ถูกปฏิเสธจะไม่เขียน)
- หรือ demo reset แล้วนำเข้าใหม่ทั้งหมด
- ก่อน backfill: คอลัมน์ D ของบุคคลนั้นว่าง (ไม่ใช่ HN)

## สิ่งที่เปลี่ยน

| เรื่อง | ที่ไหน |
| --- | --- |
| ตาราง `PersonNationalIdentity` (NID-D2) | `prisma/schema.prisma`, `prisma/migrations/20261215100000_person_national_identity` (CHECK ความยาว iv/tag/ciphertext, `keyVersion > 0`, RLS, revoke Data API roles) |
| Keyring (NID-D4) | `src/lib/env/server.ts` (`nationalIdKeyringEnvSchema`, `getNationalIdKeyring`), `src/lib/env/deployment-environment.ts` (CORE), `.env.example`, `.env.production.example` |
| Vault (NID-D3, D5) | `src/modules/identity/services/national-id-vault.ts` |
| Write paths (NID-D6) | `patient-provisioning-transaction.ts` (`resolvePatientPerson`), `patient-roster-import-service.ts` (`backfillExistingPatientNationalId`), `workforce-service.ts` (`resolveWorkforceGrantee`: เพิ่มเดี่ยว/กลุ่ม, เชิญ OWNER ของ child facility และ parent owner), `hospital-onboarding-service.ts`, `caregiver-account-claim-service.ts`, `platform-admin-bootstrap-service.ts` |
| ลบ (NID-D8) | `user-record-deletion-service.ts` ลบแถวก่อน Person และจัด `Person.nationalIdentity` ใน registry |
| Export (NID-D7) | `report-national-id-service.ts` (batch), `hospital-report-workbook-service.ts` (คอลัมน์ D ข้อความ `@`, ไม่มี HN; audit), `network-report-export-service.ts`, `network-report-audit-service.ts`, `global-reporting-access-service.ts`, ข้อความยืนยัน `app/app/hospitals/reporting/export/network-export-panel.tsx` |
| สคริปต์ที่เปิดแอปเอง | `scripts/mobile-layout-audit.mjs`, `scripts/workspace-liff-browser.mjs`, `scripts/workspace-liff-entry-visual.mjs` ใช้ keyring สุ่มต่อรอบ |

## Tests

- Unit: `national-id-vault.test.ts` (round trip, IV สุ่ม, AAD/Person อื่น, tag/ciphertext ถูกแก้, version ไม่รู้จัก/key ผิด, ถอด version เก่าหลังเปลี่ยน current, hash ไม่ตรง = ว่าง, log ไม่มีเลข), `national-id-access.test.ts` (ไฟล์ที่เข้าถึงตาราง/key/ฟังก์ชันถอดรหัสได้), `server.test.ts` + `deployment-environment.test.ts` (ไม่มี current, key 31/33 bytes, version ซ้ำ, key เท่ากับ secret อื่น), workbook golden + service (ข้อความ 13 หลัก `@`, ว่างเมื่อไม่มี, ไม่มี HN), `report-export-audit-metadata.test.ts`, onboarding/bootstrap (เขียน ciphertext ไม่ใช่เลข; bootstrap ที่ไม่ใช่ 13 หลักไม่เขียน)
- Integration (PostgreSQL): `national-id-storage.integration.test.ts` (นำเข้าเขียนแถว, bytes ไม่มีเลข, นำเข้าซ้ำ backfill, โรงพยาบาลอื่นนำเข้าบุคคลเดิม backfill, เพิ่มเจ้าหน้าที่เขียนแถว, ลบ Person ลบแถว), `national-id-export.integration.test.ts` (โรงพยาบาล/ADMIN/เครือข่ายมีเลขในคอลัมน์ D, โรงพยาบาลอื่นไม่มี, ไม่มีแถว/แถวที่ย้ายมาจากคนอื่น = ว่าง, audit มีแต่จำนวน)

## ไม่เปลี่ยน

- การจับคู่บุคคล, login, ลงทะเบียนเอง, การเปิดใช้งาน และการค้นหายังใช้ `identityKeyHash`
- รายงานบนหน้าจอยังแสดง HN; ไม่มีหน้าจอหรือ API ใดแสดงเลขบัตร
- สิทธิ์การส่งออก, ขั้นยืนยัน และขีดจำกัดเดิม; สรุปลูกข่ายของแม่ข่าย (RPT-32) ไม่มีข้อมูลผู้ป่วยเหมือนเดิม

## เรื่องที่ต้องแจ้งต่อ

- หน่วยงานพันธมิตร: ไฟล์ส่งออกมีเลขบัตรประจำตัวประชาชนแล้ว (PDPA/ธรรมาภิบาลข้อมูลเป็นของหน่วยงาน)
- ยังไม่มีสคริปต์เข้ารหัสแถวเก่าใหม่ตอน rotate (ADR-0037 ระบุเป็นงานถัดไป)
