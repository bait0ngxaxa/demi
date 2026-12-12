# Booklet guideline PR2b handoff

- Branch `feat/booklet-guideline-pr2b`
- PR สุดท้ายของการปรับให้ตรงกับ “แนวทางการทำงาน อสม.” และ “สมุดสุขภาพ DiActive Journey” (ฉบับ 9 ต.ค. Final) ดู [G-D10–G-D14](../requirements/WB_ALIGNMENT_DECISIONS.md#booklet-guideline-2026-12-11), [ADR-0022](../adr/0022-plan-driven-service-rounds.md) และ [PR2a handoff](./BOOKLET_GUIDELINE_PR2A_HANDOFF.md)

## สิ่งที่เปลี่ยน

| เรื่อง | กติกา |
| --- | --- |
| แผน 1 เดือน (G-D10–G-D12) | แผนแรก (ครั้งที่ 2) และแผนที่ปรับในครั้งที่ 3 ใช้แบบฟอร์ม **แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน** (สมุด p.15): คุมอาหาร, ออกกำลังกาย / เพิ่มกิจกรรมทางกาย และ อื่นๆ (ไม่จำเป็นต้องเกี่ยวกับโรคเบาหวาน) เลือกอย่างน้อย 1 ข้อ ไม่มีเป้าหมาย “สุขภาพดี” และ “หลังลองทำไปแล้ว 1 เดือน”. แผนที่ปรับตั้งแต่ครั้งที่ 4 และแผนนอก Program ใช้แบบ 3 เดือนเดิม. server กำหนด horizon จากครั้งบริการ ไม่รับจาก client |
| การเปลี่ยนแปลงของฉัน (G-D13) | รายการใหม่ `MY_CHANGE` ในแนวทางครั้งที่ 1 (ปัจจุบัน / อนาคต) และครั้งที่ 5 (3 เดือนต่อมา พร้อมแสดงครั้งที่ 1 แบบอ่านอย่างเดียว) แนบรูปหลักฐานได้ บันทึกได้โดยเจ้าหน้าที่ อสม. ที่รับผิดชอบ และผู้ป่วยในครั้งที่เปิดของตนเอง. “เพิ่มรายการ” เสนอได้เฉพาะครั้งที่ 1 และ 5 ไม่อยู่ในรายงาน |
| ทบทวนเส้นทาง (G-D14) | ชื่อจุดเวลา 1 สัปดาห์ / 2 สัปดาห์ / 3 สัปดาห์ / 4 สัปดาห์ / 2 เดือน / 5–6 เดือน, “จุดเริ่มต้น” ก่อนครั้งที่ 1 และหมายเหตุ “ไม่ต้องเจาะน้ำตาลทุกครั้ง แต่ให้บันทึกทุกครั้งที่เจาะ” |

| ครั้ง | รายการแนะนำตามลำดับ (ต่างจาก PR2a เฉพาะครั้งที่ 1 และ 5) |
| --- | --- |
| 1 | สัญญาณชีพ, รู้จักตัวเอง, PAM, PROMs, กราฟวัดลอยจม, ตารางชีวิต, ทางเลือกสุขภาพ, เป้าหมายพฤติกรรมเล็กๆ, การเปลี่ยนแปลงของฉัน |
| 5 | สัญญาณชีพ, ทบทวนแผนสุขภาพ, ตารางชีวิต, การเปลี่ยนแปลงของฉัน |

## ฐานข้อมูล

Migration `20261214100000_booklet_guideline_pr2b` เพิ่มอย่างเดียว:

- enum `PatientGoalPlanHorizon`; `PatientGoalPlan.planHorizon` NOT NULL DEFAULT `THREE_MONTH`, `otherPlanText`, `otherStartDate`; CHECK `PatientGoalPlan_horizon_check` และ `PatientGoalPlan_other_check`
- ค่า enum `MY_CHANGE` / `SERVICE_ONE_MY_CHANGE`; ตาราง `PatientProgramServiceOneMyChange` (composite key, unique ต่อครั้ง, CHECK ครั้งที่ 1/5, CHECK ช่องตามครั้ง, CHECK trim), trigger plan-required, คอลัมน์ `myChangeId` ของรูปหลักฐานและ `num_nonnulls(...) = 1`

## ข้อมูลเดิม

- แผนที่สร้างก่อน PR นี้ทั้งหมดเป็น `THREE_MONTH` เพราะสร้างด้วยแบบฟอร์ม 3 เดือน ไม่มี backfill
- ครั้งที่เปิดแล้วคงแผนเดิม จึงไม่มี “การเปลี่ยนแปลงของฉัน” ในครั้งที่ 1/5 ที่เปิดไปก่อน (เพิ่มได้เองผ่าน “เพิ่มรายการ”) DEMI เป็น demo/UAT ให้ reset ข้อมูล demo เพื่อเห็นรายการใหม่

## หลักฐาน

- Unit: `goal-plan-horizon.test.ts`, `goal-validation.test.ts`, `goal-plan-booklet.test.tsx`, `goal-plan-form-contract.test.tsx`, `round-steps.test.ts`, `patient-program-service-one-schemas.test.ts`, `service-one-form-contracts.test.tsx`, `program-rounds-views.test.tsx`
- PostgreSQL: `tests/integration/patient-program-rounds.integration.test.ts` บล็อก “Booklet 1-month and 3-month Goal Plans (G-D10/G-D11)” และ “การเปลี่ยนแปลงของฉัน (G-D13)”; `report-pipeline-e2e.integration.test.ts` ใช้แผนครั้งที่ 2 แบบ 1 เดือนและแผนที่ปรับครั้งที่ 4 แบบ 3 เดือนโดยผลรายงานไม่เปลี่ยน

ช่องว่างรายงานที่ยังเหลือคือจำนวน DM / Pre-DM ในหัวรายงานเท่านั้น ดู [gap register](../requirements/REMAINING_GAPS.md)
