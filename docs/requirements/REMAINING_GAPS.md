# งานที่ยังเหลือของ DEMI

- **ปรับปรุง:** 2026-12-12 — Report DM / Pre-DM header counts
- **หลักฐาน:** [canonical register](./BUSINESS_FLOW_GAP_CANONICAL.md), [decision register §EC-2026-11-07](./WB_ALIGNMENT_DECISIONS.md#ec-2026-11-07), source/tests ที่อ้างในแต่ละแถว และคำยืนยัน Product Owner ในงาน Final Engineering Cleanup
- **วิธีอ่าน:** implementation, เนื้อหาภายนอก, หลักฐาน operations และ governance เป็นคนละเรื่อง คำยืนยัน Product Owner ไม่ใช่ผล automated tests หรือหลักฐาน production

## Product implementation / reporting content gap

**2026-12-11:** “ผลลัพธ์ที่ได้” (`CARE-15`, `WB-PD-02`, `RELEASE_GATE C-02`) ปิดแล้ว — template รายงาน v2 ที่ Product Owner อนุมัติกำหนดเกณฑ์จากอัตราความสำเร็จ (ปรับปรุง < 50%, ปานกลาง 50–80%, ดีมาก ≥ 80%; [V2-D2](./WB_ALIGNMENT_DECISIONS.md#report-template-v2-2026-12-11)) รายงานและแอปแสดงผลลัพธ์ตามเกณฑ์นี้แล้ว

**Booklet guideline PR2a:** ปิดช่องรายงาน v2 ตาม [G-D8](./WB_ALIGNMENT_DECISIONS.md#booklet-guideline-2026-12-11) ด้วยบันทึกจริง ได้แก่ **ทางเลือกสุขภาพ A / B / C** ครั้งที่ 1 และ 4, **เป้าหมายพฤติกรรมเล็กๆ ทำ/ไม่ทำ** ครั้งที่ 1 และ **ปรับแผนใหม่** ครั้งที่ 2 แผ่น `คำอธิบาย` เหลือเฉพาะ DM / Pre-DM ตาม V2-D7

Work navigation และโครงสร้าง UI ตาม role ปัจจุบันได้รับการยอมรับ ไม่ค้างงานออกแบบให้เหมือน Canva เดิม แนวทาง clinical/defaults ปัจจุบันได้รับการยอมรับเช่นกัน ไม่ค้างการออกแบบ PAM/PROMs หรือ health path ใหม่ Product Owner รายงานว่า cross-role และ mobile/LINE ผ่านการทดสอบ/ใช้งาน แต่ยังไม่มี logs, อุปกรณ์, environment หรือ artifacts รายกรณีในหลักฐานที่ส่งมาครั้งนี้

**Booklet guideline PR2b (ปิดการปรับตามสมุด):** แผนครั้งที่ 2–3 ใช้แบบฟอร์ม **แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน** (สมุด p.15) ครั้งที่ 4+ ใช้แบบ 3 เดือน, เพิ่ม **การเปลี่ยนแปลงของฉัน** ในครั้งที่ 1 และ 5 และชื่อจุดเวลา **ทบทวนเส้นทาง** ตามสมุด p.47 ([G-D10..G-D14](./WB_ALIGNMENT_DECISIONS.md#booklet-guideline-2026-12-11), [handoff](../phases/BOOKLET_GUIDELINE_PR2B_HANDOFF.md)). รายการจากสมุดไม่มีค้าง

**2026-12-12:** จำนวน **เบาหวาน (DM)** และ **กลุ่มเสี่ยง (Pre-DM)** ในหัวรายงานมีค่าแล้วตามนิยามของ Product Owner ([C-D1..C-D5](./WB_ALIGNMENT_DECISIONS.md#report-dm--pre-dm-header-counts-2026-12-12), [handoff](../phases/REPORT_DM_PREDM_COUNTS_HANDOFF.md)). Template รายงาน v2 ไม่มีช่องที่ยังไม่มีแหล่งข้อมูลเหลืออยู่

## เนื้อหาภายนอกที่ยังไม่ยืนยันว่าได้รับ

| รายการ | รหัส / เจ้าของ | ขอบเขตที่ยังเหลือ |
| --- | --- | --- |
| ถ้อยคำ/เกณฑ์ PAM/PROMs ฉบับทางการและคำแนะนำผู้ประเมิน | CARE-01/02, C-03 · ลูกค้า/ผู้รับผิดชอบ clinical | คง CONTENT_PENDING เฉพาะ official source content ที่ยังไม่มีหลักฐานรับมอบ การยอมรับ behavior/defaults รวม Q1/Q6 ไม่ใช่การส่งมอบข้อความ/เกณฑ์ใหม่ ห้ามแต่งหรือเปลี่ยน scoring ใน cleanup นี้ |
| ~~รายการคำ “ผลลัพธ์ที่ได้”~~ | CARE-15, WB-PD-02, C-02 · ลูกค้า | ปิด 2026-12-11 ด้วย template v2 (V2-D2) |
| ~~สถานะ DM / Pre-DM ในรายงาน v2~~ | V2-D7 · ลูกค้า/Product Owner | ปิด 2026-12-12 ด้วยนิยาม Product Owner (C-D1) และ C-D2..C-D5 |
| Terms, Privacy และข้อความความยินยอมฉบับจริง | ACCOUNT-01/02/05/09/10, G-01 · หน่วยงาน/DPO | Software มีแล้วตาม ADR-0028; ฉบับปัจจุบันยังเป็น placeholder ที่ระบุชัด การรับ acceptance/consent ไม่ใช่การอนุมัติฐานกฎหมายหรือ disclosure |

C-01 / WB-PD-01 เดิมที่รอแบบฟอร์มเส้นทางสุขภาพถูกแทนที่สำหรับ behavior ที่ใช้อยู่ด้วย SR-D9 และ CARE-25: timeline สัญญาณชีพครั้งที่ 1–6 และการยืนยันทบทวน ไม่ได้อ้างว่าได้รับเอกสารทางการใหม่ หากลูกค้าจะส่งเอกสารเพิ่มเติมให้เก็บเป็น external input แยกจาก implementation ที่ยอมรับแล้ว ไม่สร้างฟอร์มหรือ scoring ทดแทนเอง

## Operational / deployment evidence

T-01..T-21 และหลักฐาน production/provider ใน [RELEASE_GATE.md](../operations/RELEASE_GATE.md) ยังต้องตรวจตามรายการ: configuration, scheduler/queues, backup/restore, rollback, monitoring/security, LINE provider และ device UAT ที่ระบุรายละเอียดจริง คำรายงาน Product Owner ไม่ปิด checklist เหล่านี้โดยอัตโนมัติ ผล automated checks ของ cleanup จะบันทึกใน [FINAL_ENGINEERING_CLOSURE.md](../engineering/FINAL_ENGINEERING_CLOSURE.md) เมื่อรันจริง

## Agency governance (ไม่ใช่ runtime feature gate)

| รหัส | เรื่องที่ผู้รับผิดชอบภายนอกต้องตัดสิน/บันทึก |
| --- | --- |
| G-01 | PDPA/ฐานกฎหมาย/ผู้ควบคุมข้อมูล, Terms/Privacy/consent, self-registration disclosure และการใช้ข้อมูลจริง; ADR-0028 ส่งมอบ software แล้วแต่ไม่แทนคำตัดสินหน่วยงาน |
| G-02 | Data residency ของฐานข้อมูล, edge/provider และ backup |
| G-03 | Record-time disclosure ใน Parent summary ซึ่งใช้ operational association ปัจจุบัน |
| G-04 | Small-count suppression: ยังไม่มีเกณฑ์ที่รับมอบ ห้ามตั้ง threshold เอง |
| G-05 | ผู้รับ ชุดข้อมูลและกระบวนการส่งต่อ export; audit ไม่ใช่ blanket disclosure approval |
| G-06 | ข้อเสนอแนะข้อความ generic LINE recovery; ไม่ใช่ activation condition |
| WB-PD-07 / FAM-04/05 | Governance การใช้ข้อมูลญาติ; runtime ต้องมี valid relationship และ resource-specific grant ของผู้ป่วยที่ผู้ดูแลยอมรับเสมอ |

## รายการเดิมที่ปิดหรือ superseded พร้อมหลักฐาน

| รายการในฉบับเดิม | ข้อสรุปปัจจุบัน |
| --- | --- |
| หน้าจอ/บันทึก Terms, Privacy, consent (เดิม product ข้อ 1) | IMPLEMENTED โดย [ADR-0028](../adr/0028-legal-documents-and-consent-records.md), `src/modules/legal/**`, migration `20261204100000_legal_documents_and_consents`, `tests/integration/legal-consent.integration.test.ts`; G-01 ยังคงเปิด |
| Program report สัญญาณชีพและ PAM/PROMs (เดิม product ข้อ 2) | RPT-01 VERIFIED_COMPLETE ตาม RD-1/RD-2: `program-report-projection.ts`, `program-screening-report.ts`; `tests/integration/program-reporting.integration.test.ts` และ `src/modules/reporting/transport/program-report-page.test.ts` ไม่ใช่ช่องว่างปัจจุบัน |
| Hospital Network Phase A ที่ระบุ AREA-02..05 เป็น PARTIAL | Superseded โดย ADR-0015/0016/0017/0018/0026 และ canonical AREA-02..05 VERIFIED_COMPLETE: operational associations, ADMIN classification/transfer, Parent-led Child onboarding และ scoped Patient read; ไม่มี Hospital Master ใหม่ |
| CVD risk score / WB-PD-03 / C-04 | ปิดแล้วตาม D7 → WB-DF-17 และคำตอบ จ-8: เจ้าหน้าที่กรอก % ไม่คำนวณ ไม่ขอ confirmation ซ้ำ |
| P-19 ปรับแผน / WB-PD-11 เวลานัด | เก็บเป็นประวัติคำถาม: ยอมรับ behavior ปัจจุบัน แผนใหม่ยังสร้างแยกได้; WB-PD-11 ปิดโดย Phase D ก-23 (§ง/B-01 ใน decision register) ไม่ใช่งาน redesign ค้าง |
| NOTIF-03 ค่า lateness 15 นาที | ยังเป็น provisional engineering default ตาม register การรายงาน mobile/LINE ผ่านไม่ได้ยืนยัน threshold นี้โดยเฉพาะ เก็บเป็น technical decision follow-up ไม่เปลี่ยน runtime และไม่อ้างว่า production deadline ผ่าน |

Technical query debt ที่เลื่อนพร้อมเหตุผลอยู่ใน [QUERY_HARDENING_AUDIT.md](../engineering/QUERY_HARDENING_AUDIT.md) ไม่ใช่ product redesign backlog ประวัติ phase/ADRs เดิมยังคงไว้และต้องอ่านร่วมกับ amendments ที่ใหม่กว่า
