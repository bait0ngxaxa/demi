# Self-registration no-window handoff (SR-D8)

- Branch `feat/self-registration-no-window`
- คำตัดสิน Product Owner 2026-12-12 (ยอมรับความเสี่ยง): ลงทะเบียนเองด้วยเลขบัตรได้โดยไม่มีกำหนดเวลาหลังโรงพยาบาลเพิ่มบุคคล ดู [SR-D8](../requirements/WB_ALIGNMENT_DECISIONS.md#sr-1-การลงทะเบียนเองด้วยเลขบัตร-product-owner-2026-10-22) และ [ADR-0020 amendment 2026-12-12 — no eligibility window](../adr/0020-self-registration-by-national-id.md#amendment-2026-12-12--no-eligibility-window)

## สิ่งที่เปลี่ยน

| เรื่อง | กติกา |
| --- | --- |
| Eligibility | `self-registration-eligibility.ts` ไม่ตรวจ `createdAt` ของ MEMBER membership, OSM relationship และ Patient relationship อีกต่อไป (ลบ `isRecent`). เกณฑ์อื่นของ SR-D1 คงเดิมทุกข้อ และยังตรวจทั้งตอน lookup และตอน completion |
| Completion guards | `updateMany` ตอน completion ใน `patient-activation-service.ts` และ `workforce-service.ts` ไม่มีช่วง `createdAt` แล้ว แต่ยังตรวจ ended / สถานะ PROVISIONED / ยังไม่ลงทะเบียนเอง / Hospital ACTIVE + switch เปิด จึงยัง fail closed เมื่อมีการเปลี่ยนแปลงพร้อมกัน |
| ค่าคงที่ | ลบ `SELF_REGISTRATION_ELIGIBILITY_WINDOW_MS`. ฟังก์ชัน eligibility ไม่รับ `now` แล้วเพราะไม่มีกติกาใดใช้เวลา และไม่ select `createdAt` |
| การเปิดการดูแลอีกครั้ง (ADR-0032) | ผล `SELF_REGISTRATION_OPEN` ขึ้นกับกติกาที่เหลือเท่านั้น ข้อความใน `reopen-actions.ts` ไม่เคยพูดถึงกรอบเวลา จึงไม่เปลี่ยน |

ไม่มี migration และไม่มีการเปลี่ยนข้อมูล

## ความเสี่ยงที่ยอมรับ

record ที่โรงพยาบาลเพิ่มไว้แต่ไม่มีใครมารับ จะยังถูกรับได้โดยใครก็ตามที่มีเลขบัตรของบุคคลนั้น ตราบที่ switch ของโรงพยาบาลเปิดอยู่. การควบคุมที่เหลือคือ rate limit (SR-D3), switch ของ OWNER (SR-D2), badge “ลงทะเบียนเอง” ใน roster (SR-D4) และ “บัญชีนี้ไม่ใช่เจ้าของจริง” (UM-1). G-01 / ก-25 ไม่เปลี่ยน

## หลักฐาน

- Unit: `src/modules/self-registration/services/self-registration-eligibility.test.ts` (เอากรณี “created outside the window”, “created after now”, “older than 30 days” และ “future-dated relationship” ออก; กรณีปฏิเสธอื่นคงเดิม)
- PostgreSQL: `tests/integration/self-registration.integration.test.ts` “completes for MEMBER, OSM and Patient records the Hospital added a year ago (SR-D8: no eligibility window)”; กรณี NOT_FOUND ไม่มี record อายุ 31 วันแล้ว (9 คำตอบ)
- PostgreSQL: `tests/integration/patient-care-reopen.integration.test.ts` relationship ที่สร้างไว้ 1 ปีรายงาน `SELF_REGISTRATION_OPEN`; Hospital ที่ปิด switch ยังรายงาน `ACTIVATION_LINK_REQUIRED`
