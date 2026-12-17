# Appointment row: "OSM" label — handoff

- Branch `fix/appointment-osm-label`
- ขอบเขต: ข้อความบน UI เท่านั้น ไม่เปลี่ยน query, DTO, สิทธิ์, schema, LINE Flex, มุมมองผู้ดูแลในครอบครัว หรือความหมายของ snapshot `osmAtCreationDisplayName` (P17D-APT-13)

## สาเหตุ

- แถวในหน้า งาน → นัดหมาย พิมพ์ป้าย `OSM ณ เวลาสร้างนัด` ไว้ใน JSX โดยตรง ขณะที่ประวัตินัดและรายละเอียดนัดพิมพ์ `อสม. ตอนสร้างนัด` แยกกันเอง ฟิลด์เดียวกันจึงมีป้ายไม่ตรงกัน
- ป้ายแหล่งที่มาของการรับทราบ/คำขอยกเลิก `OSM_PROXY` ก็เป็น `OSM บันทึกแทนผู้ป่วย` และแสดงในประวัตินัดและรายละเอียดนัด
- ไม่มีเทสต์ที่กันคำในโค้ด ("OSM") หลุดเข้าข้อความภาษาไทย
- แถวเดียวกันแสดง `ติดตาม · ติดตาม` เพราะ `appointmentServiceText` ต่อชื่อบริการเสมอ แม้ซ้ำกับชื่อประเภทนัด

## สิ่งที่เปลี่ยน

| เรื่อง | ที่ไหน |
| --- | --- |
| ป้ายเดียว `APPOINTMENT_OSM_AT_CREATION_LABEL` = `อสม. ตอนสร้างนัด` | `src/modules/appointments/domain/appointment-people.ts` |
| ใช้ป้ายร่วมทั้งสามหน้า | `app/app/appointments/work-appointment-view.tsx`, `app/app/patients/[relationshipId]/appointments/appointment-history-view.tsx`, `app/app/patients/[relationshipId]/appointments/[appointmentId]/page.tsx` |
| `OSM_PROXY` = `อสม. บันทึกแทนผู้ป่วย` (พบเพิ่มระหว่างทำ) | `src/modules/appointments/domain/appointment-interaction-definitions.ts` |
| ไม่แสดงชื่อบริการซ้ำเมื่อตรงกับประเภทนัด | `app/app/appointment-service-source.tsx` (ใช้ร่วมกับหน้านัดของผู้ป่วยและผู้ดูแลในครอบครัว จึงมีผลที่นั่นด้วย) |
| เทสต์ | `app/app/appointments/work-appointment-mobile.test.tsx`, `app/app/appointment-service-source.test.ts`, `app/app/personal/appointments/patient-appointment-distill.test.tsx` |

## เทสต์กันถดถอย

`app/thai-copy-domain-term-guard.test.ts` อ่านไฟล์ `.tsx` ใต้ `app/` และ `src/**/presentation/` รวมถึง `.ts` ใต้ `src/**/domain/` (ที่เก็บป้ายร่วม) ด้วย TypeScript compiler API แล้วล้มเหลวพร้อมไฟล์และบรรทัด เมื่อ JSX text, string หรือส่วนของ template เดียวกันมีทั้งอักษรไทยและคำว่า `OSM` ไม่นับคอมเมนต์ identifier ค่า enum และไฟล์เทสต์

ข้อจำกัด: ไม่ตรวจไฟล์ `.ts` นอก `domain/`, `src/components/` และข้อความที่ประกอบจากหลาย literal

## คำถามที่รอเจ้าของผลิตภัณฑ์

ควรซ่อนบรรทัด `อสม. ตอนสร้างนัด` เมื่อเป็นคนเดียวกับ อสม. ผู้รับผิดชอบนัดปัจจุบันหรือไม่ งานนี้ไม่เปลี่ยนเงื่อนไขการแสดงผล
