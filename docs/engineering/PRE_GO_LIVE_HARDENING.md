# DEMI ก่อนเปิดใช้งานจริง

บันทึกผลต่อ release ใน [RELEASE_GATE](../operations/RELEASE_GATE.md) ข้อ T-24 ถึง T-27 เก็บเฉพาะผลตรวจและเวลา ห้ามเก็บค่า cookie, token, URL ฐานข้อมูล หรือข้อมูลผู้ป่วย

## สิ่งที่เปลี่ยนและวิธีตรวจ

1. **F1 คุกกี้ Supabase** ทั้ง proxy และ server ตั้ง HttpOnly เพื่อลดการเข้าถึงจาก JavaScript ใช้บัญชีทดสอบผ่าน HTTPS แล้วดู Network ใน DevTools เมื่อ refresh session ตรวจว่า `Set-Cookie` ทุกส่วนของ session มี HttpOnly, Secure, SameSite=Lax, Path=/ และไม่มี Domain
2. **F2 ส่วนหัว HTTP** ปิด X-Powered-By และป้องกันการฝังหน้าเว็บ การเดาชนิดไฟล์ และการใช้สิทธิ์อุปกรณ์ที่ไม่จำเป็น ตรวจด้วยคำสั่งด้านล่าง เปิด LIFF แล้วทดสอบการกลับจาก LINE ส่วนใบเปิดใช้งานให้ตรวจ CSP ของ POST ผ่าน DevTools บน UAT ด้วยข้อมูลทดสอบ ต้องมี `default-src 'none'` แสดง QR ได้และกดพิมพ์ได้
3. **F3 TLS** ตั้ง URL ทั้งสองตาม [คู่มือ Supabase](../operations/SUPABASE_PRODUCTION.md) §1–2 ก่อนสลับ release ตรวจด้วย `npm run env:check -- --strict /etc/demi/demi.env` ในฐานะผู้ใช้แอป ต้องเห็น OK ทั้งสองตัว ตัวตรวจอ่านไฟล์ CA และตรวจพารามิเตอร์ การพิสูจน์ว่าเชื่อมต่อไม่ได้เมื่อใช้ CA ผิดให้ทำบน UAT เท่านั้น เริ่ม process ใหม่เพื่อเปิด connection ใหม่ แล้วคืน CA จริงและตรวจซ้ำ
4. **F4 Readiness** คำขอพร้อมกันใช้การตรวจเดียวกันเพื่อลดภาระ pool ผลพร้อมใช้ซ้ำได้ 10 วินาที ผลไม่พร้อม 2 วินาที ตรวจ HTTP 200, `status=ok`, checks ทั้งหมด และ `Cache-Control: no-store` หลัง deploy หากไม่พร้อมจะได้ 503
5. **F5 Dependencies** ใช้ Zod 4.6.7 และ Busboy 3.2.7 จำกัด PROMs ตามจำนวนคำถาม ส่วน LINE webhook ไม่จำกัดจำนวน events เพื่อให้รับชุดข้อมูลที่ลงลายเซ็นถูกต้องได้ครบ ระบบใช้ `z.unknown()` จึงไม่เกิดข้อผิดพลาดจากการตรวจสมาชิกแต่ละตัวในขั้นนี้ และยังจำกัดขนาดคำขอไว้ที่ 1 MiB รัน `npm audit` กับ lockfile ของ release ผลเมื่อ 2026-12-27 เหลือ 9 รายการ (สูงทั้งหมด) รายการแรกคือ `sharp` 0.35.3 ซึ่งใช้เฉพาะใน scripts และการทดสอบ รออัปเดตพร้อมรูป Rich Menu ตาม H-20 อีก 8 รายการต้องอัปเกรด major หรือยังไม่มีเวอร์ชันแก้ จึงยอมรับไว้ก่อนตาม H-34 ใน [HANDOFF](../HANDOFF.md) ได้แก่ สาย Prisma CLI (`prisma`, `@prisma/config`, `effect`, `deepmerge-ts`) ซึ่งใช้เฉพาะตอน generate และ migrate ไม่รับข้อมูลจากผู้ใช้ สาย `jsdom` กับ `parse5` ซึ่งใช้เฉพาะในการทดสอบ และสาย `exceljs` กับ `unzipper` ซึ่งช่องโหว่อยู่ที่การแตกไฟล์ลงดิสก์ แต่ DEMI อ่าน workbook ในหน่วยความจำและไม่เคยแตกไฟล์บีบอัดลงดิสก์ ตรวจผลล่าสุดก่อนอนุมัติ

   โดยปกติ `.max()`, `.min()` และ `.length()` ของสตริงใน Zod 4.6 นับ Unicode code points เช่นเดียวกับ `varchar(n)` ของ PostgreSQL ใช้ `utf16String()` เฉพาะช่องข้อความเกี่ยวกับการออกกำลังกาย อาหาร และยา ที่กำหนดเพดานเป็นหน่วย UTF-16 ให้ตรงกับ HTML `maxLength` อักขระไทยอยู่ใน BMP จึงนับได้เท่ากันทั้งสองแบบ จำนวนจะต่างกันเฉพาะอักขระนอก BMP เช่น อีโมจิบางตัว

6. **F6 โควตา IP** IPv6 ใช้โควตาร่วมต่อ /64 เพื่อป้องกันการเปลี่ยนเลขท้ายที่อยู่ ส่วน IPv4-mapped ใช้โควตาเดียวกับ IPv4 ตรวจบน UAT ผ่าน proxy ที่เชื่อถือได้ด้วยสองที่อยู่ใน /64 เดียวกัน ทดสอบให้ถึงเพดานด้วยบัญชีทดสอบและยืนยันว่าที่อยู่ที่สองถูกจำกัดด้วย
7. **F8 RLS** เปิด RLS สำหรับทุกตารางปกติใน public เพื่อปิดการเข้าถึงโดยปริยายสำหรับ role ที่ไม่มี policy เจ้าของตารางยังใช้ได้ ตรวจด้วย SQL ด้านล่าง ต้องได้ 0 และ readiness ต้องผ่าน ทุก migration ที่เพิ่มตารางต้องเปิด RLS ทันที
8. **ส่งมอบ** ผู้ดูแลระบบบันทึกผล T-24 ถึง T-27 แยกจาก CI ตรวจการตั้งค่า [getClaims](https://supabase.com/docs/reference/javascript/auth-getclaims) และ [อายุ session](https://supabase.com/docs/guides/auth/sessions) ก่อนเปิดใช้งาน

## ตรวจจากภายนอกและในฐานข้อมูล

ตั้ง `ORIGIN` เป็น HTTPS origin ของระบบ แล้วตรวจโดยไม่เก็บค่า Set-Cookie

```sh
for path in / /register /api/v1/self-registration/lookup /api/health
do
  curl -sS -D - -o /dev/null "$ORIGIN$path" | grep -Ei '^(HTTP/|X-Frame-Options:|Content-Security-Policy:|X-Content-Type-Options:|Permissions-Policy:|X-Powered-By:|Referrer-Policy:|Cache-Control:)'
done
curl -fsS "$ORIGIN/api/health"
```

ตรวจ DENY, nosniff และ CSP ที่มี `frame-ancestors 'none'`, `base-uri 'self'`, `object-src 'none'` พร้อม Permissions-Policy ที่ปิด camera, microphone, geolocation, payment และ usb ต้องไม่มี X-Powered-By ทั้งสองเส้นทางลงทะเบียนต้องมี no-referrer และ no-store, max-age=0 การเรียก GET ไปยัง endpoint ที่รับเฉพาะ POST อาจตอบ 405

```sql
SELECT count(*)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;
```
