# ข้อกำหนดปัจจุบัน: Reporting Access

> **Report template v2 — 2026-12-11:** CARE-15 / WB-PD-02 / C-02 are closed: the approved template v2 derives “ผลลัพธ์ที่ได้” from the BR-04 achievement rate (V2-D2 in [WB_ALIGNMENT_DECISIONS.md](./WB_ALIGNMENT_DECISIONS.md#report-template-v2-2026-12-11)). The remaining reporting gap is the v2 columns without a definition yet (ทางเลือกสุขภาพ A/B/C, เป้าหมายสุขภาพเล็กๆ, round-2 ปรับแผนใหม่ — PR2); they stay empty and are listed on `คำอธิบาย`. Access rules are unchanged.
>
> **Current reporting closure — 2026-11-07:** Product Owner accepts current reporting behavior; the only confirmed remaining reporting content gap is “ผลลัพธ์ที่ได้” (CARE-15 / WB-PD-02 / C-02), whose customer phrase/value list has not been supplied. RPT-01 already includes round vitals and Program PAM/PROMs. Earlier recommendations for a next implementation slice below are historical where superseded by the capability evidence in [BUSINESS_FLOW_GAP_CANONICAL.md](./BUSINESS_FLOW_GAP_CANONICAL.md). Scope authorization and agency disclosure decisions remain unchanged; this is not production verification.

> **Current decision — 2026-10-21:** [ADR-0019](../adr/0019-owner-administration-and-import-only-roster.md) supersedes MEMBER/OSM Hospital administration, ADR-0008 2026-10-14 D1 OSM provisioning/read, delegated MEMBER report export and manual patient registration. ACTIVE direct OWNER administers the exact ACTIVE Hospital and imports strict Excel v2 (including one row). MEMBER/OSM retain resource-scoped care; personal self-service and separately authorized Platform ADMIN recovery remain. Earlier decisions below are historical where inconsistent.

> **Bounded dashboard enhancement — 2026-10-27 ([RPT-DASH-01](../phases/PHASE_RPT_DASH_01_HOSPITAL_SERVICE_DASHBOARD.md)):** exact-Hospital report pages (direct OWNER, Global ADMIN selected Hospital) แสดง KPI และกราฟจาก source-backed values เดิม และเพิ่ม `serviceProcess` (จำนวน Program ที่มีบันทึก Routine / Floating Chart / Dream Card / Confidence ตาม cohort ที่เลือก) ด้วย predicate เดียวกับ exact-Child summary. หน้า Parent exact-Child วาดกราฟจาก 9 ค่าเดิมเท่านั้น. ไม่เพิ่ม clinical metric, percentage, trend, network/global aggregate, export field, role หรือ capability และไม่ปลด real-data gate ใน §5.

> **MEMBER operational parity — 2026-11-01 ([ADR-0026](../adr/0026-member-operational-parity.md)):** ACTIVE MEMBER ของโรงพยาบาลที่ ACTIVE อ่าน dashboard, รายแถว, export ทั้ง cohort `ACTIVE` และ `INCLUDE_ENDED` ได้เหมือน OWNER (audit `accessBasis: MEMBER`) และ MEMBER ของ Parent อ่าน/ส่งออกสรุปลูกข่าย RPT-32 ได้ `reportExportGrantedAt` ยังไม่มีผล ข้อความด้านล่างที่ว่า dashboard/รายแถว/`INCLUDE_ENDED`/Parent→Child เป็น OWNER-only หรือ Parent MEMBER ถูกปฏิเสธ ถูกแทนที่แล้ว ขอบเขต Child/Parent/sibling, OSM, PATIENT และ Platform ADMIN คงเดิม

> **Network report export — 2026-11-01 ([ADR-0025](../adr/0025-network-report-export.md)):** ACTIVE OWNER **หรือ** MEMBER ของ Parent ที่ ACTIVE (network role PARENT) ส่งออก .xlsx ไฟล์เดียวจาก customer template ของแม่ข่ายและลูกข่ายทั้งเครือข่ายหรือที่เลือก (`GET /api/v1/hospital/reporting/network/export`) โดยไม่ต้องมี grant รวมแถวระดับผู้ป่วยของลูกข่าย, cohort `INCLUDE_ENDED` ได้ทั้ง OWNER/MEMBER, ไม่เกิน 5,000 Program ต่อไฟล์, ยืนยันก่อนดาวน์โหลดและ audit `hospital_reporting.network_export.*` พร้อม `parent_child_reporting.export.prepared` (`scope: NETWORK_EXPORT`) ต่อลูกข่าย. แทนที่ HN-M08 และการปฏิเสธ patient-level export ของ ADR-0013 §3 **เฉพาะ export นี้**; RPT-32, หน้าสรุปลูกข่าย 9 ค่า และ Platform ADMIN selected-Hospital export คงเดิม. ข้อความด้านล่างที่ว่า Parent ไม่มี patient-level export หรือ Parent MEMBER ถูกปฏิเสธ เป็นประวัติสำหรับ operation อื่น. คำถาม record-time disclosure / small-count ใน §5 ยังเปิด.

- **สถานะ:** `CONFIRMED_OWNER_REQUIREMENT` สำหรับ OR-RPT-01–05; เอกสารนี้เป็นแหล่งความจริงปัจจุบันด้าน product intent
- **ปรับปรุง:** 2026-10-17
- **ขอบเขต:** การอ่านและส่งออกผลรายงานของ Hospital; ไม่อนุมัติ runtime changes หรือการเปิดเผย field ที่ยังไม่ยืนยัน และไม่ถือ implementation evidence เป็น real-data release approval

เอกสารนี้กำหนดว่า reporting ต้องรองรับงานใด ส่วน [ADR-0002](../adr/0002-role-capability-scope-authorization.md), [ADR-0005](../adr/0005-server-side-application-boundary.md) และ [ADR-0010](../adr/0010-production-ready-mvp-and-deployment-neutral-runtime.md) กำหนดขอบเขตสถาปัตยกรรมและความปลอดภัย โค้ดและการทดสอบปัจจุบันเป็นหลักฐานว่าอะไรทำงานแล้ว ไม่ใช่เพดานของ product scope เอกสาร Phase 17K–19 เป็นหลักฐานทางประวัติศาสตร์เมื่อขัดกับข้อกำหนดที่ยืนยันในที่นี้

## สถานะที่ใช้

| สถานะ | ความหมาย |
| --- | --- |
| `CONFIRMED_OWNER_REQUIREMENT` | Owner ยืนยัน business flow แล้ว; ไม่ได้หมายถึง runtime เสร็จหรือ field disclosure ทุกชนิดได้รับอนุญาต |
| `VERIFIED_IMPLEMENTED` | พฤติกรรมตรวจสอบแล้วใน runtime source; ระบุ scope จริงไว้ด้วย |
| `IMPLEMENTATION_GAP` | Product flow ยืนยันแล้ว แต่ runtime ยังไม่รองรับครบ |
| `OPEN_REQUIREMENT` | Product behavior หรือ field-level choice ยังไม่ได้ระบุ |
| `FUTURE_NOT_PRIORITIZED` | ไม่อยู่ใน initial delivery; เริ่มเมื่อมีการจัดลำดับงานใหม่ |
| `SUPERSEDED_PRODUCT_ASSUMPTION` | การตีความเก่าที่ห้ามใช้กำหนด current product intent |
| `SECURITY_OR_GOVERNANCE_DECISION_PENDING` | ข้อกำหนด security/privacy/audit หรือ disclosure เฉพาะ operation/field ยังต้องตัดสิน |

## 1. Owner-confirmed business objectives

### OR-RPT-01 — Parent Hospital อ่านรายงาน Child Hospital เป็นรายแห่ง

สถานะ `CONFIRMED_OWNER_REQUIREMENT` — Parent Hospital ที่มี qualifying OWNER ต้องเปิดรายงานของ Hospital ตนเอง ระบุและเลือก eligible direct Child Hospital เปิดดูผลรายงานของ Child นั้น และสลับไปดู Child อื่นใน network ได้ทีละ Hospital นี่คือการอ่าน **per-Hospital report**; Network total เพียงค่าเดียวไม่ตอบโจทย์นี้

Parent OWNER ไม่ต้องมี direct OWNER membership ที่ Child เพื่ออ่านรายงานตาม network relationship ที่ server ยืนยัน Parent/Child reporting grant ไม่เปลี่ยน Parent ให้เป็นผู้จัดการ Child และไม่เพิ่มสิทธิ์ workforce, configuration หรือ Patient mutation โดยอัตโนมัติ

รายงาน Parent-to-Child initial แสดงเฉพาะ Hospital-level summary ที่ระบุไว้ใน §5: จำนวน Patient–Hospital relationship, relationship ที่ไม่มี Program, Program ตามสถานะ ACTIVE/COMPLETED และจำนวน Program ที่มี ServiceOne record แต่ละประเภท ขอบเขตนี้ไม่รวม Patient identifiers, clinical measurements, individual Program details หรือ mutation; การส่งออกจำกัดที่ 9 ค่าเดียวกันตาม RPT-32 ([ADR-0013](../adr/0013-responsibility-areas.md), Accepted 2026-10-17). H5 กำหนด current hierarchy authorization เท่านั้น; ไม่ได้กำหนดว่าข้อมูลต้นทางซึ่งเกิดก่อนการเชื่อม Child กับ Parent ปัจจุบันเปิดเผยได้หรือไม่ และไม่ปิดความเสี่ยงจาก aggregate จำนวนต่ำ; ดู release gate ใน §5.

### OR-RPT-02 — Global ADMIN อ่าน/ส่งออกรายงาน Hospital ที่เลือก

สถานะ `CONFIRMED_OWNER_REQUIREMENT` — authenticated ACTIVE Platform ADMIN เลือก eligible Hospital ใดก็ได้ ไม่ว่ามี Parent/Child affiliation แบบใด แล้วดูและส่งออกรายงานของ Hospital นั้นโดยไม่ต้องเป็น Hospital OWNER การเปลี่ยน Hospital คือการเปิดรายงานอีกแห่งแยกกัน ไม่ใช่การรวมผลหลาย Hospital

วัตถุประสงค์รวมถึงการจัดทำรายงานเพื่อส่งต่อแก่หน่วยงานที่เกี่ยวข้อง แต่ recipient, data set สำหรับส่งต่อ และวิธีส่งยังต้องกำหนดแยก การดาวน์โหลดไม่ใช่ blanket authorization สำหรับ disclosure ภายนอก

### OR-RPT-03 — Global Aggregation ไม่ใช่ initial requirement

สถานะ `CONFIRMED_OWNER_REQUIREMENT` — ไม่มีข้อกำหนด initial ให้รวมหลาย Hospital เป็น dashboard, metric, comparison หรือ workbook เดียว ชื่อ `GLOBAL ADMIN` ไม่สร้าง aggregation entitlement

### OR-RPT-04 — Network Aggregation ไม่ใช่เงื่อนไขของ per-Hospital Child report

สถานะ `CONFIRMED_OWNER_REQUIREMENT` — N-only Network Summary ไม่ใช่ acceptance target หลักของ Parent reporting และไม่ใช่ prerequisite สำหรับอ่าน exact report ของ Child Hospital ทีละแห่ง

HN-A01–A06 และ HN-M01–M06 ยังคง traceable เป็น historical aggregate contracts; HN-M07 ยังคงเปิดสำหรับ aggregate disclosure; HN-M08 ยังคง deferred สำหรับ Network Export การตัดสินเหล่านี้ไม่ปิดหรือยกเลิก per-Hospital Child reporting

### OR-RPT-05 — Authorization และการคุ้มครองข้อมูล

สถานะ `CONFIRMED_OWNER_REQUIREMENT` สำหรับขอบเขตต่อไปนี้:

- Parent reporting ต้องมาจาก authenticated ACTIVE User, current `Role.HOSPITAL`, direct ACTIVE OWNER membership ที่ exact ACTIVE Parent Hospital และ current direct-child relationship ที่ server resolve จาก authoritative database state
- อ่านเฉพาะ eligible direct Child Hospital ตาม current hierarchy และ accepted lifecycle status; ห้ามขยายเป็น sibling, grandchild หรือ unrelated Hospital
- Child-only OWNER, MEMBER-only, ADMIN-only ที่ไม่มี qualifying HOSPITAL/Parent OWNER, OSM-only, PATIENT-only, inactive user หรือ stale/revoked scope ไม่ให้ Parent reporting authority
- ADMIN reporting แยกจาก Parent reporting: authenticated ACTIVE User ที่มี current database `Role.ADMIN` อ่าน/ส่งออก exact report ของ eligible selected Hospital โดยไม่ต้องมี OWNER membership
- ตรวจ authorization ซ้ำใน protected operations, ลด field ที่ส่งคืน, ใช้ safe errors และ audit ตาม operation ที่อนุมัติ
- Parent network reporting ไม่ให้ Patient mutation, workforce management, Hospital configuration หรือ unrestricted clinical access

ข้อกำหนดเหล่านี้กำหนด HOW ให้ปลอดภัย แต่ไม่เปลี่ยน business flow ใน OR-RPT-01/02

## 2. Role / operation / scope matrix

| Actor และ operation | Scope | สถานะปัจจุบัน / ขอบเขต |
| --- | --- | --- |
| Hospital OWNER — view report | Hospital ที่มี direct ACTIVE OWNER membership; ACTIVE Hospital | `VERIFIED_IMPLEMENTED`; exact-Hospital report |
| Hospital OWNER — export report | Hospital เดียวกัน | `VERIFIED_IMPLEMENTED`; exact-Hospital XLSX |
| Parent OWNER — list/select Child for report | Current eligible direct children ของ exact ACTIVE Parent ที่ผู้ใช้เป็น ACTIVE OWNER | `VERIFIED_IMPLEMENTED` สำหรับ selector แบบจัดกลุ่มตาม Parent; แสดงเฉพาะ ACTIVE direct Child และแยก Parent ของแต่ละตัวเลือก |
| Parent OWNER — authorize exact selected Child report target | exact ACTIVE direct Child Hospital ของ exact ACTIVE Parent; ไม่ต้องมี Child OWNER membership | `VERIFIED_IMPLEMENTED` — RPT-NET-02 เรียกใช้ RPT-NET-01 resolver ซ้ำในขอบเขต read operation |
| Parent OWNER — read selected Child report | exact ACTIVE direct Child Hospital ใน Parent scope; ไม่ต้องมี Child OWNER membership | `VERIFIED_IMPLEMENTED` — RPT-NET-02B/C ใช้ RPT-NET-01 resolver, RepeatableRead และ final authorization recheck; ส่ง Dashboard summary 5 ค่าและ Service Process record-presence summary 4 ค่า เฉพาะ Child ที่เลือก |
| Parent OWNER หรือ MEMBER — export selected Child report | exact selected eligible Child | `IMPLEMENTED` (Phase H, ADR-0013 จ-2 / RPT-32) — capability `hospital-network:child-report:export` แยกจาก read และไม่ใช้ `reportExportGrantedAt`; .xlsx มีเฉพาะชื่อ Parent/Child, เวลาที่สร้าง และ 9 ค่า (ACTIVE cohort); re-resolve ใน RepeatableRead แล้วตรวจซ้ำหลังสร้างไฟล์; audit `parent_child_reporting.export.prepared/denied/failed`; Parent MEMBER ได้ตั้งแต่ [ADR-0026](../adr/0026-member-operational-parity.md) (เดิมถูกปฏิเสธ) |
| Parent OWNER หรือ MEMBER — network report export | exact ACTIVE Parent + ลูกข่าย ACTIVE ที่มี active association ทั้งหมดหรือที่เลือก (≤ 200 ids) | `IMPLEMENTED` ([ADR-0025](../adr/0025-network-report-export.md)) — customer template + คอลัมน์ "หน่วยบริการ" + ชีต "สรุปรายหน่วยบริการ"; แถวระดับผู้ป่วย; ≤ 5,000 Program; re-resolve ใน RepeatableRead และตรวจซ้ำหลังสร้างไฟล์; id ที่ไม่อยู่ในเครือข่าย → 409; audit `hospital_reporting.network_export.prepared/denied/failed` + `parent_child_reporting.export.prepared` ต่อลูกข่าย |
| Platform ADMIN — select/view Hospital report | eligible ACTIVE Hospital ใดก็ได้ในระบบ | `VERIFIED_IMPLEMENTED`; current database ACTIVE `Role.ADMIN`, exact-Hospital query |
| Platform ADMIN — export selected Hospital report | exact selected eligible ACTIVE Hospital | `VERIFIED_IMPLEMENTED`; XLSX ของ Hospital ที่เลือกเท่านั้น |
| Global ADMIN — merged multi-Hospital report | ระบบหรือชุด Hospital | `FUTURE_NOT_PRIORITIZED`; ไม่อยู่ใน initial scope |
| Network — merged P/C/N aggregate | ตาม historical HN scopes | `FUTURE_NOT_PRIORITIZED`; HN-M07 และ temporal gates ใช้กับ aggregate ตามขอบเขตของมัน |

Multi-role actor ใช้เฉพาะ authorization path ของ operation ที่เรียก: `ADMIN` เพียงอย่างเดียวไม่ grant Parent scope; `HOSPITAL + ADMIN` ใช้ Parent path ได้ต่อเมื่อผ่าน current HOSPITAL + direct Parent OWNER checks และใช้ Global path ได้เมื่อผ่าน current ADMIN checks. หากผู้ใช้เป็น direct OWNER ของ Child ที่เลือก ระบบคงใช้ direct OWNER operation; Parent operation ใช้เมื่อสิทธิ์มาจาก Parent เท่านั้น

## 3. ตรวจสอบ baseline จาก runtime ปัจจุบัน

| Capability | Classification | Source evidence |
| --- | --- | --- |
| Direct Hospital OWNER report view | `VERIFIED_IMPLEMENTED` | [Hospital report access](../../src/modules/reporting/services/hospital-report-access-service.ts) จำกัด ACTIVE User/Role.HOSPITAL, direct ACTIVE OWNER และ ACTIVE exact Hospital; [Phase 18D.1 handoff](../phases/PHASE_18D1_HOSPITAL_REPORTING_IMPLEMENTATION_HANDOFF.md) |
| Direct Hospital OWNER XLSX | `VERIFIED_IMPLEMENTED` | `/api/v1/hospital/reporting/export`, shared exact-Hospital workbook projection; [Phase 18D.1 handoff](../phases/PHASE_18D1_HOSPITAL_REPORTING_IMPLEMENTATION_HANDOFF.md) |
| Global ADMIN selected-Hospital report view | `VERIFIED_IMPLEMENTED` | [Global reporting policy](../../src/modules/reporting/policies/global-reporting-policy.ts), access service และ `/app/admin/reporting`; ไม่ต้องมี Hospital membership; [Phase 18D.2 handoff](../phases/PHASE_18D2_GLOBAL_ADMIN_REPORTING_IMPLEMENTATION_HANDOFF.md) |
| Global ADMIN selected-Hospital XLSX | `VERIFIED_IMPLEMENTED` | `/api/v1/admin/reporting/export` revalidates current ADMIN และ selected ACTIVE Hospital; [Phase 18D.2 handoff](../phases/PHASE_18D2_GLOBAL_ADMIN_REPORTING_IMPLEMENTATION_HANDOFF.md) |
| Parent OWNER structural hierarchy context | `VERIFIED_IMPLEMENTED` บางส่วน | [Hospital hierarchy service](../../src/modules/hospital-hierarchy/services/hospital-hierarchy-service.ts) มี owner context และ `resolveHospitalNetworkScope()`; resolver ไม่ใช่ report capability |
| Parent OWNER exact Child report-target authorization | `VERIFIED_IMPLEMENTED` — RPT-NET-01 foundation only | [Parent-to-Child access resolver](../../src/modules/reporting/services/parent-child-hospital-report-access-service.ts) ใช้ [owner-specific direct-child resolver](../../src/modules/hospital-hierarchy/services/hospital-hierarchy-service.ts), rechecks current Parent OWNER/Role.HOSPITAL/status/relationship และคืน target เดียว; ไม่เรียก report query/projection |
| Parent OWNER Child selection | `VERIFIED_IMPLEMENTED` — RPT-NET-02 | `/app/hospitals/reporting` ใช้ selector เดียว จัด Child ตาม Parent ที่ actor เป็น direct ACTIVE OWNER; Child options ส่งเฉพาะ ID และชื่อ และแสดงเฉพาะ ACTIVE direct Child |
| Parent OWNER selected Child report consumer | `VERIFIED_IMPLEMENTED` — RPT-NET-02B/C | `getParentChildHospitalReportingPage()` re-resolves RPT-NET-01 authority in RepeatableRead, selects structural Parent/Child identity for the exact pair, and revalidates before return. It reuses `loadSummary()` predicates for relationship and Program counts, then counts ServiceOne records through the same exact-Child ACTIVE/COMPLETED Program predicate. The dedicated projection sends only Parent/Child identity and the nine Hospital-level summary values; no source rows, patient/program identifiers, clinical values, or detail links are included. |
| Parent OWNER report result fields — initial summary set | `VERIFIED_IMPLEMENTED` | Dashboard: relationship count, relationships without Program, total/ACTIVE/COMPLETED Programs. Service Process: Programs with Routine, Floating Chart, Dream Card, and Confidence records. Values use existing exact-Hospital semantics; record presence does not mean service completion or success. |
| Parent OWNER patient/clinical/individual Program details | `OPEN_REQUIREMENT` | Projection excludes Patient names/identifiers/Hospital Numbers, clinical measurements, Baseline/Final, Goal Plan/Follow-up details, and exact Program links. The initial summary release does not grant access to Patient workspaces or mutations. |
| Global merged aggregation / comparison | `FUTURE_NOT_PRIORITIZED` | ไม่มี initial product requirement; ไม่ใช่ dependency ของ selected-Hospital ADMIN reporting |
| N-only Network aggregate as next primary slice | `SUPERSEDED_PRODUCT_ASSUMPTION` | ถูกแทนที่เป็น primary target ด้วย OR-RPT-01; aggregate contracts ยังคง historical/future |

หน้า `/app/hospitals/reporting` ใช้ selector เดียวสำหรับ My Hospitals และ Child Hospitals ภายใต้ Parent แต่ละแห่ง การเลือก Parent Hospital ใช้ direct OWNER report เดิม; Child ที่ไม่ได้ direct-owned ใช้ `PARENT_CHILD_REPORT` และ RPT-NET-01 resolver. RPT-NET-02B/C ส่งและแสดง summary ของ Child ที่เลือกจริง โดย browser ได้เฉพาะ Parent/Child identity กับตัวเลขเก้าค่าที่กำหนดไว้; ไม่มี Patient/Program detail, clinical values หรือ detail links; ปุ่มส่งออก RPT-32 ส่งออกเฉพาะ 9 ค่าเดียวกัน (Phase H) และหน้า `/app/hospitals/areas` แสดงลูกข่าย ACTIVE ทุกแห่งของ Parent ผ่าน read path เดียวกันทีละแห่ง

## 4. ขอบเขต initial และ implementation priorities

1. **RPT-NET-01 — Parent-to-Child Reporting Authorization:** `VERIFIED_IMPLEMENTED` เฉพาะ backend policy/access resolver ที่คืน exact ACTIVE direct Child target จาก current Parent OWNER scope; ไม่เชื่อม report query, page, Patient/clinical fields หรือ export และไม่เปลี่ยน direct OWNER หรือ Global ADMIN policy เดิม
2. **RPT-NET-02 — Parent Child-Hospital Reporting Consumer:** grouped selector, exact-target authorization boundary, typed projection และ UI integration `VERIFIED_IMPLEMENTED`.
3. **RPT-NET-02B — Parent Reporting Content Integration:** exact-Child source queries, dedicated minimal projection boundary, and minimal operation audit events `VERIFIED_IMPLEMENTED`; source definitions reuse exact-Hospital direct OWNER summary semantics.
4. **RPT-NET-02C — Parent Summary Report Activation:** Dashboard’s five relationship/Program values and Service Process’s four Program record-presence values are returned and rendered for the exact selected Child. The Parent summary business flow is `VERIFIED_IMPLEMENTED`; no arbitrary cell-suppression threshold was introduced because no such applicable policy exists. Patient/clinical/individual Program details remain outside this released slice; the nine-value Parent export was later released as RPT-32 (Phase H, ADR-0013).
5. **RPT-GLOBAL-01 — Global ADMIN Per-Hospital Reporting:** ตรวจสอบและรักษา Phase 18D.2 implementation; ไม่ทำซ้ำ
6. **RPT-GLOBAL-02 — Global ADMIN Single-Hospital Export:** ตรวจสอบและรักษา XLSX ของ selected eligible Hospital; ไม่เปลี่ยนเป็น combined workbook
7. **RPT-FUTURE-01 — Optional Network Aggregation:** เก็บ P/C/N และ HN metric/privacy/history work เป็น future scope; ไม่เป็น dependency ของ RPT-NET-01/02/02B/02C
8. **RPT-FUTURE-02 — Optional Global Aggregation:** defer merged metrics, multi-Hospital comparison และ combined exports จนกว่าจะจัด priority ใหม่ — Parent network combined workbook ถูกแยกออกและ implement แล้วใน [ADR-0025](../adr/0025-network-report-export.md); Platform ADMIN multi-Hospital export ยังคง deferred

รายการ tracking ใหม่นี้ไม่แทน HN/GR/RPT-24 decision IDs และไม่ใช่ runtime authorization จากเอกสารนี้

## 5. OPEN requirements และ governance questions

ข้อกำหนดการเข้าถึง per-Hospital และชุด summary 9 ค่าของ Parent รวมถึง RPT-32 export **ยืนยันแล้ว** (H2/H5); field ที่อยู่นอกชุดนี้ยังเปิด และการเปิดเผย real data ยังคง requirement-gated สำหรับ provenance ของ record เทียบกับ current Parent link และความเสี่ยงจาก aggregate จำนวนต่ำ:

| Open requirement | ขอบเขตที่ต้องตัดสิน |
| --- | --- |
| Parent OWNER ดู Patient-identifying rows หรือเฉพาะ non-identifying view | `OPEN_REQUIREMENT` สำหรับ Patient names/Hospital Numbers/identifiers, individual rows, clinical measurements, Baseline/Final, Goal Plan/Follow-up และ exact Program links; RPT-NET-02C projection ไม่ส่ง fields เหล่านี้ และไม่ให้ access ไปยัง Patient workspace |
| Parent-to-Child current hierarchy authorization after reparenting — **ปิด (Phase H, H5)** | Current Parent/Child link เป็นตัวกำหนด present authorization; เมื่อ link เปลี่ยน Parent เดิมถูกปฏิเสธทันที. นี่เป็นการตัดสินสิทธิ์ปัจจุบัน ไม่ใช่การอนุญาตหรือปฏิเสธ record ตามเวลาที่สร้าง; schema เก็บ current `parentHospitalId` เท่านั้น |
| Record-time disclosure and small-count aggregate privacy for real-data Parent summary view/export — `SECURITY_OR_GOVERNANCE_DECISION_PENDING` | Query ใช้ active Patient–Hospital cohort ของ Child ปัจจุบันและไม่มีข้อมูล effective date ของ Parent–Child link จึงพิสูจน์หรือกรองไม่ได้ว่า relationship, Program หรือ Service Process record เกิดก่อน link ปัจจุบันหรือไม่. **คำถาม Owner:** H5 อนุญาตให้ Parent OWNER ปัจจุบันเห็น 9 ค่า active-cohort ที่อาจรวม source records ก่อน current link หรือจำกัดเฉพาะ records หลัง link (และถ้าจำกัด ใช้ timestamp/source ใดเป็นหลักฐาน)? ต้องมี safeguard/disclosure review ใดสำหรับ aggregate จำนวนต่ำ? ไม่สร้าง effective date, consent rule หรือ suppression threshold ขึ้นเอง. Interim: คง aggregate-only demonstration ด้วย synthetic fixtures ใน controlled test database; ไม่มี runtime mode แยกข้อมูล synthetic/real. ห้ามใช้ Parent summary view/export กับ real data จนกว่าจะมีคำตอบและการทบทวนที่เกี่ยวข้อง |
| ~~Parent OWNER export selected Child report~~ | **ปิด (Phase H, ADR-0013 จ-2):** อนุญาตเฉพาะ 9 ค่า summary ต่อ Child หนึ่งแห่ง (RPT-32) |
| ~~Child report export fields/formats~~ | **ปิด (Phase H):** ชีตเดียว ชื่อ Parent/Child + 9 ค่า; ไม่ขยายจาก direct OWNER XLSX หรือ Global XLSX; field อื่นยังต้องตัดสินแยกตามแถวด้านบน |
| Clinical measurements และ exact Program details | ยืนยันทีละ field/section ว่าจะแสดงใน Parent-to-Child view หรือไม่ และจาก source/projection ใด |
| Audit, minimization และ disclosure safeguards | RPT-32 ใช้ AuditEvent เดิมสำหรับ `parent_child_reporting.export.prepared|denied|failed`; exact-Child read ใช้ `parent_child_reporting.access.read|denied|failed`. เมื่อ resolve `ActorContext` แล้ว export service เขียนหนึ่ง event ต่อผลลัพธ์ รวม authenticated scope denial และ application failure; route ไม่เขียนซ้ำ. พารามิเตอร์ผิดหลัง authentication เขียน denied event โดยผูก Actor แต่ไม่เก็บ locator. Session ที่ยืนยันแล้วแต่ถูกปฏิเสธก่อนมี ActorContext เขียน actorless denied event โดยไม่มี request-supplied IDs; unauthenticated requests และ authentication-resolution failures ที่ยังยืนยัน actor ไม่ได้ไม่สร้าง audit event เพื่อลด anonymous log amplification. Audit มีเฉพาะ actor (เมื่อมี), Parent/Child IDs (เมื่อผ่าน validation), operation/outcome/reason และ database timestamp; ไม่มี report values, Patient/Program IDs หรือ clinical values. หาก audit ที่จำเป็นของ export เขียนไม่สำเร็จ จะไม่ส่งไฟล์และตอบ service unavailable. Readers, retention และ external audit governance ยังคง `OPEN_REQUIREMENT`; ห้ามเพิ่ม retention/schema/roles โดยอนุมาน |
| Global ADMIN onward distribution | ระบุ intended recipient, dataset และ transfer process; selected-Hospital download ไม่อนุมัติ arbitrary external sharing |
| Child selector display fields | ใช้ minimum field ที่จำเป็นต่อการระบุ eligible Child; `hospitalCode` หรือ metadata เพิ่มเติมต้องมีเหตุผลและ disclosure review |

หาก field ใดไม่มีการตัดสิน ให้คง field นั้นนอก projection จนกว่าจะมีข้อกำหนด; อย่าให้ field ที่เปิดค้างหยุดการออกแบบ/ทดสอบ Parent authorization ที่ไม่เปิดเผย field ดังกล่าว

### RPT-NET-02C exact-Child summary fields

Queries below run only inside the authorized server read boundary. The Parent projection returns only these summary values plus Parent/Child identity. Relationship and Program measures reuse the direct report's `loadSummary()` definition; Service Process values count unique per-Program record presence, not completed services or treatment outcomes. A source error fails the read; a successful count of zero is returned and displayed as `0`. No accepted minimum-cell threshold exists for this operation, so none is invented; each selected Child remains an independent exact-Hospital result and no combined network result is computed.

| Released field | Source and grain / exact-Child predicate | Parent availability | Data semantics and boundaries |
| --- | --- | --- | --- |
| Patient–Hospital relationship count | `PatientHospitalRelationship.count`; one relationship per row; `hospitalId = selected Child`, matching direct OWNER summary | Yes | Count is the exact selected Child's relationship-row count; no cross-Hospital combination |
| Relationships without Program | `PatientHospitalRelationship.count` with `programs: { none: {} }`; relationship grain; exact selected Child; absence predicate covers any Program status, matching direct summary | Yes | Separate value may correlate with total relationships; no additional inverse-derived metric or network view is provided |
| Total, ACTIVE, COMPLETED Programs | `PatientProgram.groupBy(status)`; Program grain; selected Child relationship; only ACTIVE and COMPLETED are included and total is their sum, matching direct summary | Yes | Statuses and denominator retain existing direct-report semantics; other statuses are excluded |
| Routine record presence | `PatientProgramServiceOneRoutine`; unique `patientProgramId`, Program grain; exact Child and ACTIVE/COMPLETED Program predicate | Yes | Count means Programs with a Routine record, not service completion or success |
| Floating Chart record presence | `PatientProgramServiceOneFloatingChart`; unique `patientProgramId`, Program grain; exact Child and ACTIVE/COMPLETED Program predicate | Yes | Count means Programs with a Floating Chart record, not service completion or success |
| Dream Card record presence | `PatientProgramServiceOneDreamCard`; unique `patientProgramId`, Program grain; exact Child and ACTIVE/COMPLETED Program predicate | Yes | Count means Programs with a Dream Card record, not service completion or success |
| Confidence record presence | `PatientProgramServiceOneConfidence`; unique `patientProgramId`, Program grain; exact Child and ACTIVE/COMPLETED Program predicate | Yes | Only record presence is returned; score and improvement plan remain excluded |

## 6. Security และ technical acceptance boundaries

- ใช้ current server-resolved actor, operation และ Hospital scope; browser IDs เป็น locators เท่านั้น
- Parent target ต้องอยู่ใน current direct-child set ของ qualifying Parent และผ่าน eligibility/status ที่ exact-Hospital report ใช้อยู่; revalidate account, role, membership, Parent/Child status และ relationship ใน protected request
- Query ต้อง bind exact selected Hospital ID หลัง authorization; ห้ามใช้ hierarchy scope เพื่ออ่าน sibling, grandchild หรือ unrelated Hospital
- รักษา report field projection แบบ allowlist ต่อ audience; ไม่คัดลอก Patient/clinical fields ไป Parent path เพียงเพราะ exact OWNER viewer ใช้อยู่
- Global ADMIN ยังคงเป็น operation-specific selected-Hospital read/export; ไม่เปิด mutation, Patient workspace ทั่วระบบ หรือ merged aggregate
- HN-M07 เป็น gate สำหรับ Network aggregates. H5 ยืนยัน current-hierarchy authorization ของ exact Child และการเพิกถอนอดีต Parent แต่ไม่กำหนด record-time provenance หรือความเสี่ยงจากจำนวน aggregate ต่ำ; real-data Parent exact-Child summary view/export จึงยังติด gate แยกตาม §5 โดยไม่ขยาย field/capability หรือสร้าง suppression policy
- Audit, revocation, cache, read consistency และ safe error controls ให้ตัดสิน/ทดสอบตาม operation; ห้ามอ้างว่า open aggregate decisions อนุมัติหรือปิด controls สำหรับ Parent report

## 7. Historical assumptions และ traceability

| Historical source/ID | Current interpretation |
| --- | --- |
| Phase 17K HN-A01 | ใช้เป็น actor boundary: ACTIVE HOSPITAL user + direct ACTIVE OWNER ที่ exact Parent; ไม่ต้องเป็น OWNER ของ Child ตาม OR-RPT-01 |
| HN-A02/A03 และ HN-M01–M06 | คงนิยาม hierarchy/P/C/N/metrics สำหรับ aggregate track `RPT-FUTURE-01`; ไม่ใช่ข้อกำหนดทดแทน per-Hospital Child reporting |
| HN-M07, HN-C1-D03/D04/D05–D07 | `OPEN` สำหรับ Network aggregate disclosure, historical attribution และ differencing. Phase H แยก current Parent-to-Child authorization ออกจาก record-time provenance; real-data Parent summary view/export gate ระบุไว้ใน §5 |
| HN-C1-D01/D02 | Historical capability/directory proposals สำหรับ Network scope; ไม่ใช่ Parent-to-Child report capability acceptance |
| HN-C1-D08/D09/D11 | Security/consistency/audit questions ต้องประเมินตาม operation; ไม่ขยายเป็น blanket product veto |
| HN-M08 | **Superseded for the network report export by [ADR-0025](../adr/0025-network-report-export.md) (2026-11-01).** Historical text: Network aggregate export `DEFERRED / NOT AUTHORIZED`; Parent exact-Child RPT-32 export ได้รับการยืนยันใน H2 และ implemented แล้ว ส่วน real-data Parent summary view/export ยังคง gate ตาม §5 |
| Phase 18C.1A GR-REQ-01 และ GR-SEC registers | Broad Global summary/comparison/discovery proposals ไม่ใช่ initial requirement; คง security questions ไว้เฉพาะ scope ที่ยังอาจพิจารณา |
| Phase 19A / 19B.0 N-only หรือ directory-only first-slice recommendations | `SUPERSEDED_PRODUCT_ASSUMPTION` สำหรับลำดับงานปัจจุบัน; OR-RPT-01 เป็น next business target |
| Phase 18D.1 / 18D.2 | หลักฐาน implementation ปัจจุบันสำหรับ direct OWNER report/XLSX และ Global ADMIN selected-Hospital report/XLSX ตาม scope ใน §3 |
| RPT-24 / R24A-D01–D15 / RPT-24C | แยกจาก Dashboard/Service Process XLSX ที่ยืนยันว่ามีใน Phase 18D.1/18D.2; on-demand Patient Program workbook contract และ field/snapshot/export gates ใช้กับ workbook นั้น ไม่ได้ยกเลิก selected-Hospital ADMIN export หรืออนุมัติ Parent Child export |
| Phase 17 backlog RPT-02 | map เป็น RPT-NET-01/02 พร้อมคง RPT-GLOBAL-01/02 และ RPT-FUTURE-01/02 แยกตาม §4 |

เอกสารนี้ไม่เปลี่ยน status ของ historical decision IDs, ไม่รับรอง independent legal/security sign-off ที่ไม่มีหลักฐาน และไม่อนุญาต runtime implementation ด้วยตัวเอง
