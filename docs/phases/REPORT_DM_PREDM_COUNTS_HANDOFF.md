# Report DM / Pre-DM header counts handoff

- Branch `feat/report-dm-predm-counts`
- ปิดช่องรายงานสุดท้ายของ template v2 (V2-D7 / “สถานะ DM / Pre-DM ในรายงาน v2”) ดู [C-D1..C-D5](../requirements/WB_ALIGNMENT_DECISIONS.md#report-dm--pre-dm-header-counts-2026-12-12) และ [ADR-0025 amendment 2026-12-12](../adr/0025-network-report-export.md#amendment-2026-12-12--dm--pre-dm-header-counts)

## สิ่งที่เปลี่ยน

| เรื่อง | กติกา |
| --- | --- |
| นิยาม (C-D1) | เบาหวาน (DM) = `PatientClassification` `DIABETES`, กลุ่มเสี่ยง (Pre-DM) = `RISK` |
| หน่วยนับ (C-D2) | ความสัมพันธ์ผู้ป่วย-โรงพยาบาลของกลุ่มรายงานเดียวกับ “จำนวนเคส” (ACTIVE หรือ INCLUDE_ENDED) ตามกลุ่มปัจจุบันของผู้ป่วย; ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่นับ; ไม่ใช้ประวัติกลุ่ม; ศูนย์เป็น `0` |
| ไฟล์เครือข่าย (C-D3) | แต่ละหน่วยบริการนับแยก, รวมเครือข่ายรวมรายความสัมพันธ์; แผ่น `สรุปรายหน่วยบริการ` เพิ่มสองคอลัมน์ท้าย |
| ไฟล์ Excel (C-D4) | `Dashboard ภาพรวม` D2/D3, `รายงานการจัดบริการ` D3/D4; ป้าย C2/C3, C3/C4 เดิม; แผ่น `คำอธิบาย` ไม่มีรายการช่องที่ว่างเสมอและมีบรรทัดอธิบายการนับ |
| หน้าจอ (C-D5) | หน้ารายงานโรงพยาบาล (และหน้าของ ADMIN ที่ใช้ workspace เดียวกัน) แสดงสอง `SummaryMetric` พร้อมคำอธิบาย “นับตามกลุ่มผู้ป่วยปัจจุบัน ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่นับ”; หน้าส่งออกเครือข่ายแสดงสองค่าต่อหน่วยบริการ |

## Code

- `src/modules/reporting/services/hospital-report-query-service.ts`: `loadSummary` = `loadRelationshipSummary` (เดิม) + สอง `count` บน `patientHospitalRelationship` ที่กรอง `patientProfile.patientClassification.classification` ใน `Promise.all` เดียวกัน (index `@@index([classification])`, unique `patientProfileId`; ไม่วนต่อผู้ป่วย). `sumReportingSummaries` และ `getNetworkReportExportPreview` รวมสองค่า
- `HospitalReportingSummary.classifications` ใหม่; สรุปลูกข่ายของแม่ข่ายใช้ `HospitalReportingRelationshipSummary` (ไม่มีสองค่านี้ ตาม allowlist ADR-0013 §3) และ preview ไฟล์โรงพยาบาลเดี่ยวใช้ `loadRelationshipSummary`
- `hospital-report-workbook-service.ts`: `setClassificationFacts` เขียนค่าจาก `dataset.counts.classifications` ผ่าน `setHeaderFacts` (ไฟล์โรงพยาบาลเดี่ยว, ADMIN และเครือข่ายใช้ writer เดียวกัน); `neverFilledCells` ถูกถอด; `DERIVATION_UNAPPROVED` ถูกถอด
- ป้ายและข้อความ: `src/modules/reporting/presentation/patient-classification-report-labels.ts`
- Registry: `HOSPITAL_REPORT_UNAVAILABLE_FIELDS.patientClassificationCounts`

## ไม่เปลี่ยน

- ไม่มี migration; ไม่เปลี่ยนสิทธิ์การเข้าถึงหรือ audit
- สรุปลูกข่ายที่แม่ข่ายเห็น (`parentChildSummaryFields`, workbook ของลูกข่าย) คงเก้าค่าเดิม การเพิ่ม DM / Pre-DM ที่นั่นเป็นการเปิดเผยข้อมูลใหม่ต่อแม่ข่าย ต้องตัดสินแยก

## Tests

- Unit: golden (D2/D3, D3/D4 รวม 0; `คำอธิบาย` ไม่มีรายการ), workbook service, network workbook (หัวและแผ่นสรุป), registry, query service (predicate cohort + classification), หน้ารายงานโรงพยาบาล, หน้าส่งออกเครือข่าย
- Integration (PostgreSQL): `hospital-reporting.integration.test.ts` — DIABETES/RISK/ไม่ระบุกลุ่ม, ความสัมพันธ์ที่สิ้นสุดไม่นับใน ACTIVE และนับใน INCLUDE_ENDED, โรงพยาบาลอื่นไม่นับ, โรงพยาบาลที่ไม่มีผู้ป่วยระบุกลุ่มได้ 0, ค่าในไฟล์ตรงกับหน้าจอ; สรุปลูกข่ายของแม่ข่ายไม่มีสองค่านี้. `network-report-export.integration.test.ts` — ผู้ป่วยที่ระบุกลุ่มครั้งเดียวแต่อยู่สองหน่วยนับหนึ่งครั้งในแต่ละหน่วยและสองครั้งในผลรวม, preview ตรงกับไฟล์. `report-pipeline-e2e.integration.test.ts` — ผู้ป่วยที่นำเข้าเป็น “เบาหวาน” ผ่านไฟล์นำเข้า และอีกคนไม่ระบุกลุ่ม: หัวรายงาน DM 1 / Pre-DM 0
