# เก็บงานหลัง PR #110–#112

- Branch `fix/cleanup-after-pr110-112` แยกหนึ่ง commit ต่อข้อ
- ไม่เปลี่ยนสิทธิ์, schema, แถวที่ query คืน, server action, LINE, การส่งออกรายงาน หรือ layout ของ Work Home

## D1 — กลับไปหน้าครั้งที่ 7–12 ได้

- สาเหตุ: `parseRoundReturnPath` เขียนช่วงครั้งไว้ใน regex เป็น `[1-6]` ขณะที่โปรแกรมมีได้ถึง `MAX_PROGRAM_ROUNDS` (12) การติดตามที่บันทึกจากครั้งที่ 7 ขึ้นไปจึงไม่กลับหน้าเดิม
- สิ่งที่เปลี่ยน: อ่านเลขครั้งจาก path แล้วตรวจด้วย `isValidRoundNumber` ขีดจำกัดจึงมีที่เดียว เงื่อนไขอื่นของ `returnTo` คงเดิม
- เทสต์: `round-return-path.test.ts` และ `programs/[programId]/followups/new/page.test.tsx`

## D2 — หน้าผิดพลาดของการบันทึกกลับไปโรงพยาบาลเดิม

- สาเหตุ: `error.tsx` ของหน้าบันทึกลิงก์ไป `/app/personal/care` เฉย ๆ hub จึงเลือกโรงพยาบาลเริ่มต้นแทนแห่งที่ผู้ป่วยอยู่
- สิ่งที่เปลี่ยน: อ่าน `relationshipId` ด้วย `useParams()` แล้วใช้ `serviceProgressHref` ทั้งปุ่มบนแถบและลิงก์ในหน้า ถ้าไม่มีค่าใช้ปลายทางเดิม
- เทสต์: `steps/[stepKey]/error.test.tsx`

## D3 — ถอด `surface` ออกจาก `ScreeningForm`

- สาเหตุ: #111 เพิ่ม prop นี้ไว้แต่ไม่มีหน้าใดส่ง `"nested"`
- สิ่งที่เปลี่ยน: ถอด prop และ class ที่เกี่ยวข้อง `embedded` ทำงานเหมือนเดิม `SurfaceMode` ยังใช้กับ `ServiceOneToolStep` DESIGN.md ไม่ได้ระบุชื่อ `ScreeningForm` จึงไม่ต้องแก้
- เทสต์: `screening-form-contract.test.tsx` ตรวจว่า `embedded` ไม่มี `pt-8`

## D4 — ข้อความสำหรับ อสม. ในรายการนัดหมาย

- สาเหตุ: หัวหน้า `/app/appointments` ใช้คำอธิบายของเจ้าหน้าที่เสมอ และป้ายตอบรับพูดถึง "อสม." แม้ผู้ดูคือ อสม. คนนั้นเอง
- สิ่งที่เปลี่ยน:
  - scope ที่ `access === "OSM"` ใช้ `OSM_WORK_APPOINTMENTS_DESCRIPTION` ร่วมกับเมนูงานของ อสม.
  - `osmAcceptanceBadge` ใน `app/app/work-home-my-visits.tsx` เลือกป้ายตาม `isMyVisit` และใช้ทั้งสองหน้า ป้ายบน Work Home จึงเปลี่ยนจาก "ขอเลื่อนนัด" / "ตอบรับแล้ว" เป็น "คุณขอเลื่อนนัด" / "คุณตอบรับแล้ว"
  - สคริปต์ tutorial `osm-appointments.mjs` หาป้ายเดิมแบบตรงตัว จึงเปลี่ยนเป็น "รอคุณตอบรับ"
- เทสต์: `work-appointment-mobile.test.tsx`, `app/app/page.test.ts`

## D5 — เทสต์กันคำ "OSM" ตรวจทุกไฟล์

- สาเหตุ: เทสต์ตรวจเฉพาะบางโฟลเดอร์ แต่ข้อความไทยอยู่ใน `src/components`, server action, route handler และ service ด้วย
- สิ่งที่เปลี่ยน: ตรวจ `.ts` และ `.tsx` ทุกไฟล์ใต้ `app/` และ `src/` ที่ไม่ใช่เทสต์ ไม่พบคำหลุดเพิ่ม
- เทสต์: `app/thai-copy-domain-term-guard.test.ts`

## D6 — เอกสาร

เพิ่มเอกสารนี้ และถอดหมายเหตุค้างเรื่อง `parseRoundReturnPath` ออกจาก `M6_PATIENT_RECORDING_FLOW.md`

## Open product question

ควรซ่อนบรรทัด "อสม. ตอนสร้างนัด" ในแถวรายการนัดหมายเมื่อเป็นคนเดียวกับ อสม. ผู้รับผิดชอบปัจจุบันหรือไม่ P17D-APT-13 อนุมัติให้แสดง งานนี้จึงไม่เปลี่ยน
