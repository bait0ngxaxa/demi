# หน้าแรกของ อสม.: "นัดเยี่ยมของฉัน" และตัวกรอง "นัดที่ฉันต้องไป"

- Branch `feature/osm-home-my-visits`
- ไม่เปลี่ยนสิทธิ์, schema, ขั้นตอนตอบรับ/เลื่อนนัด, LINE, Work Home ของเจ้าหน้าที่ หรือหน้าพื้นที่ส่วนตัว

## สาเหตุ

ข้อมูลและสิทธิ์ถูกต้องอยู่แล้ว แต่หน้าแรกแสดงเฉพาะนัดที่รอตอบรับ นัดที่ตอบรับแล้วจึงหายไป และคิวนั้นซ่อนบนมือถือ (`hidden lg:block`) ส่วนรายการนัดหมายรวมนัดของผู้ป่วยที่ดูแลไว้โดยไม่บอกว่านัดไหนที่ อสม. ต้องไปเอง

## ข้อตัดสินใจของเจ้าของผลิตภัณฑ์ (2026-12-17)

- นัดเยี่ยมของฉัน = นัด SCHEDULED ที่ผู้ดูเป็น `assignedOsmUserId` ทุกสถานที่ ในโรงพยาบาลที่เลือก
- หน้าแรกแสดง 3 นัด ที่ยังไม่ได้ข้อสรุปก่อน แล้วใกล้ที่สุดก่อน พร้อมจำนวนทั้งหมด
- นัดของ อสม. ในฐานะผู้ป่วยเป็นลิงก์อย่างเดียว Work Home ไม่โหลดข้อมูลนั้น

## สิ่งที่เปลี่ยน

| เรื่อง | ที่ไหน |
| --- | --- |
| Query `listMyUpcomingOsmVisits` อ่านผ่าน scope เดิม จำกัดจำนวนทุกครั้งที่อ่าน | `src/modules/appointments/services/work-appointment-query-service.ts` |
| ตัวกรอง `assignedToMe=1` (ใช้เฉพาะ scope อสม. นอกนั้นถูกละเว้น) และ `isMyVisit` ที่เทียบจาก user id | schema, cursor และ query ของรายการนัดหมาย |
| ตัวกรองและป้าย "คุณต้องไปนัดนี้" (เฉพาะนัดที่ยังเป็น SCHEDULED) | `app/app/appointments/work-appointment-view.tsx` |
| ส่วน "นัดเยี่ยมของฉัน" | `app/app/work-home-my-visits.tsx`, `app/app/page.tsx` |
| Hero และข้อความเมนูของ อสม. | `src/components/home/work-home-projection.ts`, `src/components/app-shell/application-workspace.ts` |

นัดยังอยู่ในรายการจนครบ 24 ชั่วโมงหลังเวลานัด (`VISIT_OSM_ACCESS_GRACE_MS`) หน้าแรกและแท็บ "นัดหมาย" ที่เปิดตัวกรองนี้ใช้เงื่อนไขเดียวกัน ตัวเลขใน "ดูทั้งหมด (N)" จึงตรงกับรายการ นัดที่เลยเวลาไม่เกิน 24 ชั่วโมงจึงเห็นได้ทั้งในแท็บนี้และแท็บประวัติ เมื่อไม่เปิดตัวกรอง แท็บ "นัดหมาย" เหมือนเดิม

## เทสต์

- Integration: `tests/integration/appointments.integration.test.ts` (ขอบเขต, ลำดับ, limit, จำนวน, ตัวกรอง, cursor)
- หน้าแรกและ projection: `app/app/page.test.ts`, `src/components/home/work-home-projection.test.ts`
- รายการนัดหมาย: `app/app/appointments/work-appointment-mobile.test.tsx`, `page.test.tsx` และเทสต์ schema/projection
- Chromium 390 px กับฐานข้อมูล disposable: เปิดนัดจากหน้าแรก ตอบรับ กลับมาเห็น "ตอบรับแล้ว" และ "ดูทั้งหมด" เปิดรายการที่กรองแล้ว ยังไม่ได้ตรวจกับข้อมูล Demi-dev

ภาพ (ข้อมูลสังเคราะห์): ก่อน, หลัง, หลังตอบรับ, รายการที่กรอง

![หน้าแรกของ อสม.](assets/osm-home-my-visits.png)

## พบแต่ไม่ได้แก้

ลิงก์ "ล้างตัวกรอง" ใน `/app/appointments` ใช้ `buildHref` ที่ใส่ตัวกรองเดิมกลับไปทั้งหมด จึงไม่ล้างตัวกรองใด ๆ เป็นพฤติกรรมเดิมก่อนงานนี้
