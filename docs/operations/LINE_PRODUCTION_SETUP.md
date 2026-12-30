# LINE_PRODUCTION_SETUP — LINE provider และ channel สำหรับ production

### UX-C.1 status-check resource limits (2026-10-26)

`/api/line/account/status` ใช้ PostgreSQL atomic buckets เดิม แยก `ACCOUNT_STATUS_USER` 6/5 นาที และ `ACCOUNT_STATUS_GLOBAL` 600/5 นาที ก่อน LINE calls; storage ไม่พร้อมให้ fail closed 503 การจำกัดแยกจาก workflow quotas ปฏิเสธด้วย private/no-store 429 และ Retry-After ไม่มี provider call ต่อจากการปฏิเสธ

เลือก synchronous Option A พร้อม deadline รวมทุก LINE call 12 วินาที (รวม verification/read-back) ผ่าน abortable fetch เดิม Route `maxDuration=20`, client 25 วินาที รอ reconciler จัดการ timeout และคืน lease ไม่มี Promise.race หรือ background continuation ของ status request CHECKED ต้องอ่าน persisted outcome หลัง attempt; BUSY/MISSING เป็น PENDING; deadline/provider/auth/storage failure เป็น error ไม่มี guaranteed provider rollback เมื่อ HTTP write timeout รายละเอียดการกลับมาตรวจแบบ manual และข้อจำกัด host kill/lease อยู่ใน [onboarding runbook](./ACTIVATION_LINE_ONBOARDING.md) ติดตาม aggregate 429/503/latency/timeout/BUSY โดยไม่ log credentials หรือ identity การตั้งค่า effective function duration และ real-device UAT ยังไม่ได้ตรวจบน deployment จริง ไม่มีการเปลี่ยน OA/provider configuration

สถานะ: runbook ยังไม่ได้ทำกับ LINE Console จริง เอกสารนี้เป็นบันทึกการตั้งค่า provider โดยผู้ดูแล ไม่ใช่ release approval หรือ application feature gate. Business behavior ถูกกำหนดจาก auth, grants, preference, lifecycle และข้อมูลปัจจุบันตาม [ADR-0010](../adr/0010-production-ready-mvp-and-deployment-neutral-runtime.md).

## 0. กฎที่ย้อนกลับไม่ได้

- LINE user ID แยกตาม **provider** และ channel **ย้าย provider ไม่ได้** (ADR-0009) production ต้องเป็น **provider ใหม่** ห้ามใช้ provider ของ demo
- binding ของ demo **ไม่ถูกย้าย** ผู้ใช้ทุกคนต้องเชื่อม LINE ใหม่กับ OA ของ production
- Account LINE Login และ Messaging API ต้องอยู่ใต้ provider production **เดียวกัน**
- ห้ามนำ NHFapp หรือแอปอื่นเข้า provider นี้

`<PROD_ORIGIN>` = origin ของ production (ตรงกับ `DEMI_LINE_PUBLIC_ORIGIN`)

## 1. Provider

1. LINE Developers Console → Create provider: ชื่อ `DEMI` (ชื่อที่ผู้ใช้เห็นบนหน้าขอสิทธิ์)
2. Roles: ให้ admin อย่างน้อย 2 คนที่เป็นบุคลากรของผู้ให้บริการ (กันบัญชีหาย) ไม่เพิ่มคนนอก

## 2. Messaging API channel (OA)

1. สร้าง LINE Official Account (LINE Official Account Manager) แล้วเปิด Messaging API โดยเลือก provider ข้อ 1 (**เลือกผิดแก้ไม่ได้**)
2. LINE Developers → channel → Messaging API:
   - **Channel access token (long-lived)** → Issue → `DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`
   - Basic settings → **Channel secret** → `DEMI_LINE_MESSAGING_CHANNEL_SECRET`
3. Bot user ID (`DEMI_LINE_MESSAGING_BOT_USER_ID`) บน VPS (พิมพ์ token แบบซ่อนค่า):

```sh
read -rs LINE_TOKEN && curl -fsS -H "Authorization: Bearer $LINE_TOKEN" https://api.line.me/v2/bot/info; unset LINE_TOKEN
```

   ใช้ค่า `userId` (ขึ้นต้นด้วย `U` ตามด้วย hex 32 ตัว)
4. Webhook (ทำหลัง deploy production และ `/api/health` ตอบ ok แล้ว):
   - Webhook URL: `<PROD_ORIGIN>/api/line/webhook`
   - กด **Verify** ต้องได้ Success (ถ้า Cloudflare บล็อก ให้ตรวจ WAF skip rule ใน `DEPLOY_VPS.md` §1.5 ข้อ 8)
   - **Use webhook**: On
   - Webhook redelivery: Off (ค่า default; reply token ของ event ที่ส่งซ้ำมักหมดอายุแล้ว และ DEMI กันซ้ำด้วย `webhookEventId` อยู่แล้ว)
5. Response settings ของ OA (LINE Official Account Manager → Settings → Response settings):

| ตั้งค่า | ค่า |
| --- | --- |
| Webhook | On |
| Auto-response messages | **Off** (ไม่งั้นจะตอบซ้ำสองข้อความ) |
| Greeting message | เลือกเองตามที่ owner ต้องการ |
| Chat (แชตด้วยคน) | เลือกเองตามที่ owner ต้องการ ถ้าเปิด เจ้าหน้าที่และ DEMI อาจตอบข้อความเดียวกันทั้งคู่ |

## 3. LINE Login channel และ Account LIFF

1. Create channel → LINE Login, provider ข้อ 1, App type: Web app
   - Channel ID → `DEMI_LINE_LOGIN_CHANNEL_ID`
   - Channel secret → `DEMI_LINE_LOGIN_CHANNEL_SECRET` (ใช้ยืนยัน remote deauthorization หลัง Unlink)
2. **Linked OA**: เลือก OA ข้อ 2
3. LIFF → Add:
   - Size: **Full**
   - Endpoint URL: `<PROD_ORIGIN>/line/account`
   - Scopes: **openid** และ **profile**
   - Add friend option: **Normal** หน้าขอสิทธิ์จะมีตัวเลือกเพิ่มเพื่อนในหน้าเดียว ส่วน Aggressive เพิ่มอีกหนึ่งหน้า ตัวเลือกนี้อาจไม่แสดงอีกหลังผู้ใช้ให้สิทธิ์แล้ว ผู้ที่ยังไม่เป็นเพื่อนหรือ block OA ใช้ปุ่ม “เพิ่ม DEMI เป็นเพื่อน” ในหน้าบัญชี LINE ซึ่งทำงานเฉพาะเมื่อ Size เป็น Full
   - LIFF ID → `NEXT_PUBLIC_DEMI_LINE_LIFF_ID` (ฝังตอน build ถ้าเปลี่ยนต้อง build ใหม่)
4. Rich Menu URI ของหน้าเชื่อมบัญชีคือ `https://liff.line.me/<LIFF_ID>` ไม่ต้องต่อ path เพราะ LINE นำ path หลัง LIFF ID ไปต่อท้าย Endpoint URL ถ้าใส่ `/line/account` ซ้ำ ปลายทางจะผิด
5. เปลี่ยนสถานะ channel จาก **Developing เป็น Published** เมื่อพร้อมให้ผู้ใช้จริงใช้ (ตอน Developing จะมีแต่ admin/tester ที่เปิด LIFF ได้)

### 3.1 Workspace LIFF (ADR-0031)

LIFF ตัวที่สองใน **LINE Login channel เดิมของข้อ 3** ใช้เปิดงาน Patient/OSM/Hospital จาก Rich Menu และ Quick Reply ใน Full LIFF browser (ไม่มี footer ของ in-app browser) **ห้ามสร้าง Provider หรือ channel ใหม่ และห้ามแก้หรือแทน Account LIFF**

1. LINE Developers Console → Provider DEMI เดิม → LINE Login channel เดิม (Channel ID เดียวกับ `DEMI_LINE_LOGIN_CHANNEL_ID`) → แท็บ **LIFF** → **Add**
   - LIFF app name: **DEMI Workspace**
   - Size: **Full**
   - Endpoint URL: `<PROD_ORIGIN>/` (origin เดียวกับ `DEMI_LINE_PUBLIC_ORIGIN` ตามด้วย `/` เท่านั้น ไม่มี path/query)
   - Scopes: **openid** และ **profile** เท่านั้น
   - Add friend option: **Normal** (เหมือน Account LIFF)
   - ไม่เปิด Scan QR หรือ scope อื่น
2. คัดลอก **LIFF ID** ของแอปใหม่ → `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID`
3. แยก identity ให้ถูก:

   | สิ่งที่ดู | Account LIFF | Workspace LIFF |
   | --- | --- | --- |
   | channel | LINE Login (ข้อ 3) | LINE Login (ข้อ 3) ตัวเดียวกัน |
   | Endpoint URL | `<PROD_ORIGIN>/line/account` | `<PROD_ORIGIN>/` |
   | ตัวแปร | `NEXT_PUBLIC_DEMI_LINE_LIFF_ID` | `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID` |
   | ID ขึ้นต้นด้วย | `DEMI_LINE_LOGIN_CHANNEL_ID-` | `DEMI_LINE_LOGIN_CHANNEL_ID-` |

   `env:check` จะ INVALID ถ้า Workspace ID ไม่ขึ้นต้นด้วย Login Channel ID หรือซ้ำกับ Account LIFF ID
4. ตัวแปรนี้เป็น `NEXT_PUBLIC_*` ถูกฝังตอน `next build` ต้อง build ใหม่ทุกครั้งที่เปลี่ยน และสคริปต์ Rich Menu ต้องรันด้วยไฟล์ env เดียวกับที่ใช้ build
5. ตรวจ Endpoint: เปิด LIFF app ใน Console ดูว่า Endpoint URL ตรงกับ `<PROD_ORIGIN>/` ทุกตัวอักษร แล้วบนมือถือเปิด `https://liff.line.me/<WORKSPACE_LIFF_ID>/app/personal` จากแชตตัวเอง ต้องไปที่ `/app/personal` (หรือหน้า login DEMI) ใน LIFF browser ทดสอบได้โดย**ไม่ต้องเปลี่ยน Rich Menu** ([UAT](./LINE_WORKSPACE_LIFF_UAT.md))
6. สถานะ channel ใช้ตัวเดียวกับ Account LIFF (Developing/Published) ไม่มีการตั้งค่าแยก

ถ้าไม่ใส่ `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID` ปุ่มงานยังเป็นลิงก์เว็บปกติเหมือนก่อน ADR-0031 (Account LIFF และเว็บ DEMI ใช้งานได้ตามเดิม)

### 3.2 Flex notification cards (ADR-0033)

`DEMI_LINE_FLEX_MESSAGES_ENABLED` (server-only, ค่าเริ่มต้นปิด) — ใส่ `true` ตรงตัวเท่านั้นจึงส่งการแจ้งเตือนเชิงรุก (นัดหมาย คำขอรับบริการ เตือนยา รหัสผ่าน) เป็น Flex card ที่มีปุ่มเปิดหน้า DEMI ผ่าน Workspace LIFF; ว่างหรือ `false` ส่งข้อความตัวอักษรแบบเดิมทุกตัวอักษร (ใช้ย้อนกลับได้ทันทีโดยไม่ต้อง build ใหม่ แค่ restart server)

1. ต้องตั้ง `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID` ให้ถูกต้องก่อน (ข้อ 3.1) — `env:check` จะ INVALID ถ้าเปิด flag แต่ไม่มี Workspace LIFF ที่ใช้ได้ ปุ่มของการ์ดไม่ย้อนไปเป็นลิงก์เว็บปกติ
2. `npm run line:flex:validate` (รันด้วยมือ ไม่อยู่ใน CI) สร้างตัวอย่างการ์ดทุกประเภทด้วยข้อมูลสังเคราะห์แล้วส่งให้ LINE ตรวจที่ validate endpoint โดยไม่ส่งถึงผู้ใช้ พิมพ์เฉพาะ pass/fail ต่อประเภท ใช้ env ของ channel staging
3. ตรวจบน LINE จริง (iOS, Android, PC): layout, การตัดคำภาษาไทย, ปุ่มเปิด Workspace LIFF, ผู้ใช้ที่ยังไม่มี session DEMI เห็นหน้า login หนึ่งครั้งแล้วกลับไปหน้าที่ปุ่มระบุ, ข้อความบน lock screen/รายการแชต (altText) ไม่มีชื่อผู้ป่วย ชื่อยา หรือ URL

## 4. MINI App (ยกเลิกแล้ว)

LINE MINI App ถูกยกเลิกตาม [ADR-0035](../adr/0035-retire-line-mini-app.md) ไม่ต้องสร้าง channel และห้ามตั้งตัวแปร `DEMI_LINE_MINI_APP_*` (`env:check` จะ FAILED ถ้ายังมี) ขั้นตอนลบ channel เดิมอยู่ใน ADR

## 5. ใส่ค่าใน server

| ตัวแปร | ค่าจาก |
| --- | --- |
| `DEMI_LINE_PUBLIC_ORIGIN` | `<PROD_ORIGIN>` เป็น HTTPS และไม่มี `/` ปิดท้าย |
| `DEMI_LINE_MESSAGING_CHANNEL_SECRET`, `DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN`, `DEMI_LINE_MESSAGING_BOT_USER_ID` | §2 |
| `DEMI_LINE_LOGIN_CHANNEL_ID`, `DEMI_LINE_LOGIN_CHANNEL_SECRET`, `NEXT_PUBLIC_DEMI_LINE_LIFF_ID` | §3 |
| `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID` | §3.1 |

- ห้ามใส่ secret หรือ token ในตัวแปร `NEXT_PUBLIC_*`, source control, URL ของ LIFF, analytics หรือ log
- `DEMI_LINE_MESSAGING_BOT_USER_ID` ต้องตรงกับ `destination` ที่ LINE ส่งมาใน webhook
- ลบ `DEMI_LINE_DISCONNECTION_ENABLED`, `DEMI_LINE_DISCONNECTION_MANIFEST` และ `DEMI_LINE_PROVIDER_TOKEN_VERIFY_QUERY_ENABLED` ถ้ายังมีจากการตั้งค่าเก่า ระบบไม่อ่านค่าเหล่านี้แล้ว
- เครื่องพัฒนาใช้ `http://localhost` กับ LINE Login ได้ production ต้องเป็น HTTPS

ใส่ค่าจาก §2–§3 ลง `/etc/demi/demi.env` แล้วทำ `DEPLOY_VPS.md` §4 (`LIFF ID` เป็น `NEXT_PUBLIC_*` จึงต้องทำ §2 build ใหม่ด้วย) จากนั้นตรวจ:

```sh
sudo -u demi -H sh -c 'cd /srv/demi/current && npm run env:check -- --strict /etc/demi/demi.env'
```

### 5.1 เตรียมบัญชีทดสอบ

เตรียมบัญชี DEMI ที่ไม่ใช่ข้อมูลจริงคู่กับบัญชี LINE จริง: ยังไม่เชื่อม, เชื่อมแล้วแต่ไม่มีเมนูให้ใช้, ผู้ป่วย, อสม., เจ้าหน้าที่ และผู้ป่วยที่เป็น อสม. หรือเจ้าหน้าที่ด้วย ทดสอบการเชื่อม, เชื่อมซ้ำด้วยผู้ใช้เดิม, ยกเลิก, ทำต่อหลัง LINE ขัดข้อง, เพิ่มและ block OA, สลับบทบาท และการแสดงผลบนมือถือ บันทึกผลการตั้งค่า provider และผลบนอุปกรณ์แยกจากผลทดสอบอัตโนมัติ ห้ามใส่เลขบัตรประชาชน HN หรือข้อมูลสุขภาพในขั้นตอนเชื่อม LINE

### 5.2 เปลี่ยนบัญชี DEMI ที่เชื่อมกับ LINE

LINE หนึ่งบัญชีเชื่อมกับบัญชี DEMI ได้ทีละบัญชี การออกจากระบบ DEMI ไม่ยกเลิกการเชื่อม LINE

1. เปิดหน้า “บัญชี LINE” จาก Rich Menu กด “ยกเลิกการเชื่อมต่อ LINE” แล้วยืนยัน ระบบจะออกจากบัญชีเดิมและพาไปหน้าเข้าสู่ระบบ
2. เข้าสู่ระบบด้วยบัญชีใหม่ แล้วกลับมาหน้า “บัญชี LINE”
3. กด “เชื่อมบัญชี LINE นี้” ตรวจชื่อบัญชี DEMI และ LINE แล้วยืนยัน ถ้าเข้าสู่ระบบมาเกิน 10 นาที ระบบจะขอรหัสผ่าน DEMI ด้วย เมนู LINE จะเปลี่ยนเป็นของบัญชีใหม่

- ถ้ายังไม่ได้เชื่อม LINE แต่เข้าสู่ระบบผิดบัญชี ให้กด “ใช้บัญชี DEMI อื่น” ซึ่งออกจากระบบอย่างเดียว
- ถ้ากดเชื่อมขณะที่ LINE หรือบัญชี DEMI ยังเชื่อมกับอีกบัญชี หน้านี้จะบอกขั้นตอนเปลี่ยนบัญชีข้างต้น พร้อมปุ่ม “ใช้บัญชี DEMI อื่น”
- ถ้าระบบแจ้งว่ายังเชื่อมไม่ได้หลังเพิ่งยกเลิก ให้รอ 1–2 นาทีแล้วลองใหม่ ระบบอาจกำลังล้างเมนูของบัญชีเดิม

## 6. Rich Menu

ชุดเมนูมี 18 รายการ (`public/line/rich-menus/` + `LINE_RICH_MENU_CATALOG`) คำสั่ง reconcile จะสร้างเมนูที่ยังไม่มี → อัปโหลดรูปและอ่านกลับมาตรวจ → สร้าง/ปรับ alias → ตั้งเมนูเริ่มต้นเป็น `UNLINKED` ตามลำดับนี้ในคำสั่งเดียว ชื่อเมนูมาจาก hash ของ definition และรูป จึงรันซ้ำได้อย่างปลอดภัย และ**ไม่ลบ**เมนูเก่า

### 6.1 Dry-run

```sh
sudo -u demi -H sh -c 'cd /srv/demi/current && node --env-file=/etc/demi/demi.env scripts/line-rich-menu-reconcile.mjs'
```

### 6.2 Apply

```sh
sudo -u demi -H sh -c 'cd /srv/demi/current && node --env-file=/etc/demi/demi.env scripts/line-rich-menu-reconcile.mjs --apply'
```

### 6.3 ตรวจ

- รันข้อ 6.1 ซ้ำ ต้องได้ `สร้าง 0, ใช้ซ้ำ 18, อัปโหลดภาพ 0, สร้าง alias 0, ปรับ alias 0, เปลี่ยนเมนูเริ่มต้น ไม่`
- ใน LINE app (บัญชีที่ยังไม่เชื่อม) ต้องเห็นเมนู UNLINKED
- หลังมีผู้ใช้เชื่อมบัญชีแล้วและต้องการซ่อมเมนูรายคน: ดูก่อนด้วย `--repair --limit=50` แล้วค่อยใส่ `--apply` เพิ่ม และทำต่อด้วย `--after=<UUID>` ตามที่คำสั่งพิมพ์ออกมา

### 6.4 Rollback Rich Menu

เมนูชุดเก่ายังอยู่ที่ LINE (reconcile ไม่ลบ) ให้รันข้อ 6.2 จากโฟลเดอร์ของ release ที่ rollback ไป (alias และเมนูเริ่มต้นจะชี้กลับไปที่ชุดนั้น) แล้วซ่อมเมนูรายคนด้วย `--repair --apply` ถ้าเมนูชุดเก่าถูกลบไปแล้ว คำสั่งจะสร้างใหม่จาก asset ของ release นั้นเอง

### 6.5 เปลี่ยนปุ่ม “ตรวจสอบนัดหมาย” เป็น message action (2026-10-26)

ปุ่มนี้ในเมนู Patient ทั้ง 4 แบบ (`PATIENT_DIRECT`, `PATIENT_PATIENT_OSM`, `PATIENT_PATIENT_HOSPITAL`, `PATIENT_PATIENT_OSM_HOSPITAL`) เปลี่ยนจาก postback เป็น `{"type":"message","label":"ตรวจสอบนัดหมาย","text":"นัด"}` ใน release วันที่ 2026-10-26 ดูข้อความที่ใช้ปัจจุบันใน §6.7 ภาพไม่เปลี่ยน แต่ hash ของ definition เปลี่ยน การ deploy โค้ดอย่างเดียว**ไม่**เปลี่ยนเมนูที่ LINE ต้องทำตามลำดับนี้หลัง deploy release ที่มีการเปลี่ยนนี้

1. Dry-run ตามข้อ 6.1 ผลที่คาดไว้: `สร้าง 4, ใช้ซ้ำ 14, อัปโหลดภาพ 0, สร้าง alias 0, ปรับ alias 4, เปลี่ยนเมนูเริ่มต้น ไม่` ถ้าตัวเลขต่างจากนี้ให้หยุดและตรวจก่อน
2. Apply ตามข้อ 6.2 (ต้องได้รับอนุมัติก่อน)
3. รันข้อ 6.1 ซ้ำ ต้องได้ `สร้าง 0, ใช้ซ้ำ 18, ...` ตามข้อ 6.3
4. ผู้ใช้ที่เชื่อมบัญชีแล้วถูกผูกเมนูรายคนไว้กับ richMenuId เดิม ให้ย้ายไปเมนูใหม่ด้วย `--repair --limit=50` (ดูก่อน) แล้ว `--repair --apply --limit=50` ต่อด้วย `--after=<UUID>` จนครบ
5. ตรวจในแอป LINE ด้วยบัญชี Patient จริง: แตะ “ตรวจสอบนัดหมาย” ต้องเห็นข้อความของตัวเองขึ้นทันที (ดูข้อความที่ใช้ปัจจุบันใน §6.7) แล้วได้คำตอบนัดหมายถัดไป (หรือข้อความว่าไม่มีนัด) ทดสอบปุ่ม Quick Reply เดียวกันหลังพิมพ์ “เมนู” ด้วย

webhook ยังรับ postback `DEMI_LINE_PATIENT_NEXT_APPOINTMENT_V1` เดิมต่อไป เมนูเก่าที่ยังผูกอยู่ระหว่างทางจึงใช้งานได้ ห้ามลบ handler นี้

### 6.6 ย้ายปุ่มงานไป Workspace LIFF (ADR-0031)

ปุ่ม URI ของงาน Patient/OSM/Hospital ในทุกเมนูเปลี่ยนจาก `<PROD_ORIGIN>/app/...` เป็น `https://liff.line.me/<WORKSPACE_LIFF_ID>/app/...` ปุ่มจัดการ/เชื่อมบัญชี (Account LIFF), ปุ่ม message และ richmenuswitch ไม่เปลี่ยน ภาพไม่เปลี่ยน แต่ hash ของ definition เปลี่ยน ทุกขั้นต้องทำโดย operator และขั้นที่เขียนข้อมูลต้องได้รับอนุมัติก่อน

1. Deploy release ที่มี ADR-0031 **โดยยังไม่ใส่** Workspace ID ก่อนก็ได้ (ปุ่มยังเป็นเว็บปกติ ไม่มีอะไรเปลี่ยนที่ LINE)
2. ตั้งค่า Workspace LIFF ตาม §3.1 ใส่ ID ใน `/etc/demi/demi.env` รัน `env:check --strict` แล้ว build/deploy ใหม่ (DEPLOY_VPS §2/§4)
3. ทดสอบบนอุปกรณ์จริงด้วยลิงก์ทดสอบใน [UAT](./LINE_WORKSPACE_LIFF_UAT.md) ก่อนแตะ Rich Menu (ก่อน deploy อาจรัน `npm run build` แล้ว `npm run test:workspace-liff:next-smoke` บนเครื่องที่ไม่ใช่ production เพื่อตรวจลำดับ redirect ก่อน login; ไม่เรียก LINE และไม่ใช่หลักฐาน UAT)
4. ดู URI ที่จะส่ง (อ่านอย่างเดียว ไม่เรียก LINE):

   ```sh
   sudo -u demi -H sh -c 'cd /srv/demi/current && node --env-file=/etc/demi/demi.env scripts/line-rich-menu-uris.mjs'
   ```

   ต้องเห็น `ordinary web 0` และปุ่มงานทุกปุ่มเป็น `[workspaceLiff]` ปุ่มบัญชีเป็น `[otherLiff]` (Account LIFF)
5. Dry-run ตาม §6.1 เมนูที่มีปุ่มงาน 12 แบบ (`PATIENT_*`, `OSM_*`, `HOSPITAL_*`) จะถูกสร้างใหม่ ส่วน `UNLINKED`, `LINKED_INELIGIBLE` และ `CHOOSER_*` 4 แบบไม่เปลี่ยน ผลที่คาดไว้เมื่อ LINE มีชุดล่าสุดอยู่แล้ว: `สร้าง 12, ใช้ซ้ำ 6, อัปโหลดภาพ 12, สร้าง alias 0, ปรับ alias 12, เปลี่ยนเมนูเริ่มต้น ไม่` ถ้าไม่ตรงให้หยุดตรวจก่อน
6. ตรวจรายชื่อเมนูและ alias ที่จะเปลี่ยนจากผลข้อ 4–5 ร่วมกับผู้อนุมัติ
7. Apply ตาม §6.2 **หลังได้รับอนุมัติเท่านั้น** แล้วรัน §6.1 ซ้ำ ต้องได้ `สร้าง 0, ใช้ซ้ำ 18, ...`
8. ซ่อมเมนูรายคน: `--repair --limit=50` (ดูก่อน) แล้ว `--repair --apply --limit=50` ต่อด้วย `--after=<UUID>` จนครบ
9. ตรวจว่าไม่มีผู้ใช้ค้างเมนูเก่า: รัน `--repair --limit=50` ซ้ำ ต้องไม่มีรายการ MISMATCH ค้าง และทดสอบกับบัญชีจริงแต่ละบทบาทตาม UAT
10. ข้อความที่ส่งไปแล้วในแชต (เช่น Quick Reply เก่า) แก้ย้อนหลังไม่ได้ จะยังเปิดเว็บปกติ ซึ่งยังใช้งานได้และยังตรวจสิทธิ์ตามเดิม

**Rollback** (ไม่ต้องลบทรัพยากร LINE และไม่แตะ database, binding, role หรือ membership):

- เร็วที่สุด: ลบค่า `NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID` จาก env, build/deploy ใหม่ แล้วรัน §6.1 → §6.2 → `--repair --apply` เมนูชุดเดิม (ลิงก์เว็บปกติ) ยังอยู่ที่ LINE เพราะ reconcile ไม่ลบ ชื่อเมนูจาก hash จะตรงกับชุดเดิมจึงถูกใช้ซ้ำ
- หรือ rollback release ตาม §6.4
- Workspace LIFF app ใน Console ปล่อยไว้ได้ (ไม่ต้องลบ) Account LIFF ไม่ถูกแตะในทั้งสองทาง ลิงก์ Workspace ที่ผู้ใช้เปิดหลัง rollback จะได้หน้า “ยังเปิด DEMI ผ่าน LINE ไม่ได้” พร้อมปุ่มไปที่ DEMI

### 6.7 เปลี่ยนข้อความปุ่ม ตรวจสอบนัดหมาย (2026-11-18)

message action ของเมนู Patient ทั้ง 4 แบบที่ระบุใน §6.5 เปลี่ยนข้อความจาก “นัด” เป็น “ตรวจสอบนัดหมาย” ภาพเดิมจะถูกใช้กับเมนูใหม่ และ hash ของ definition เปลี่ยนเฉพาะ 4 เมนูนี้ การ deploy โค้ดอย่างเดียวไม่เปลี่ยนเมนูที่ LINE ให้ operator ทำตามขั้นตอนนี้หลัง deploy

1. Dry-run ตาม §6.1 ผลที่คาดไว้เมื่อ LINE มีชุดก่อนเปลี่ยนข้อความครบแล้ว: `สร้าง 4, ใช้ซ้ำ 14, อัปโหลดภาพ 0, สร้าง alias 0, ปรับ alias 4, เปลี่ยนเมนูเริ่มต้น ไม่` ถ้าผลต่างจากนี้ให้หยุดและตรวจก่อน
2. Apply ตาม §6.2 หลังได้รับอนุมัติ การสร้างเมนูใหม่ 4 รายการจะอัปโหลดไฟล์ภาพเดิมให้กับแต่ละเมนู
3. รัน §6.1 ซ้ำ ต้องได้ `สร้าง 0, ใช้ซ้ำ 18` และไม่มีการอัปโหลดภาพ สร้างหรือปรับ alias หรือเปลี่ยนเมนูเริ่มต้น
4. ย้ายผู้ใช้ที่ยังผูกกับ `richMenuId` เดิมด้วย `--repair --limit=50` เพื่อตรวจรายการก่อน แล้วรัน `--repair --apply --limit=50` ทำต่อทีละชุดโดยเพิ่ม `--after=<UUID>` ตามค่าที่คำสั่งแสดงจนครบ
5. ใช้บัญชี Patient จริงแตะปุ่ม “ตรวจสอบนัดหมาย” ใน Rich Menu ต้องเห็นข้อความ “ตรวจสอบนัดหมาย” ของตัวเองและได้รับคำตอบนัดหมายถัดไป (หรือข้อความว่าไม่มีนัด) พิมพ์ “นัด” เพื่อยืนยันว่าได้คำตอบเช่นกัน จากนั้นพิมพ์ “เมนู” แล้วแตะ Quick Reply “ตรวจสอบนัดหมาย” ต้องส่งข้อความ “ตรวจสอบนัดหมาย” และได้รับคำตอบนัดหมาย

“นัด” ต้องคงเป็น keyword ที่รองรับ ห้ามลบ เมนูรายคนเดิมยังส่งคำนี้จนกว่าจะซ่อมเมนู Quick Reply ที่เคยส่งไปแล้วแก้ย้อนหลังไม่ได้ และผู้ใช้ยังพิมพ์คำนี้เองได้

## 7. Runtime behavior and operational control

ไม่มี application activation flags. Account link/recovery ใช้ Account Login configuration และ permanent proof/security rules. Appointment notifications and medication reminders are queued and delivered only for currently eligible recipients with active bindings and their own enabled preferences; caregiver appointment messages additionally require a current accepted appointment grant. Missing optional provider configuration fails only the relevant integration.

หากผู้ดูแลต้องหยุดงานส่ง notification ชั่วคราว ให้หยุด external scheduler trigger (systemd timer, Vercel Cron หรือ worker ที่เรียก `/api/internal/scheduler/tick`) แล้วรอ tick ที่ทำงานอยู่จบก่อนหยุด process. Pending outbox rows and retry keys remain persisted; เมื่อกลับมาเริ่ม scheduler ระบบจะตรวจ source, recipient, preference, binding, lease และ delivery window ตาม business rules ก่อนส่ง. ห้ามแก้สถานะ outbox ด้วย SQL หรือเปลี่ยน user preference แทนผู้ใช้.

### 7.1 ความสดของสถานะเพื่อน LINE (J4A-OD05, 2026-11-16)

การแจ้งเตือนนัดหมายและเตือนยาจะส่งเฉพาะเมื่อ binding มีผลตรวจว่าเป็นเพื่อน (FRIEND) ที่อายุไม่เกิน 30 วัน ผลที่เก่ากว่า, UNKNOWN หรือ NOT_FRIEND ทำให้รายการถูก suppress เป็น `LINE_INELIGIBLE` เสมอ (fail closed) และการที่ LINE ตอบรับ Push (`ACCEPTED`) ไม่ถือเป็นหลักฐานว่าเป็นเพื่อน

`reachabilityObservedAt` ถูกปรับเมื่อ:

1. เชื่อมบัญชี LINE
2. ได้ follow/unfollow webhook ที่ลายเซ็นถูกต้อง
3. ผู้ใช้เปิดหน้าบัญชี LINE (`/api/line/account/reachability` หรือ `/api/line/account/status`)
4. ผู้ใช้เปิด DEMI ผ่าน Workspace LIFF **ภายในแอป LINE** แล้ว entry พร้อม (`READY`): browser ส่ง `/api/line/account/reachability/refresh` แบบ fire-and-forget ไม่เกินหนึ่งครั้งต่อการโหลดหน้า (document) และส่งซ้ำในการโหลดหน้าครั้งถัดไปของ session เดิมจนกว่าจะสำเร็จหนึ่งครั้ง (HTTP 2xx: `REFRESHED`, `FRESH` หรือ `NO_BINDING`); 401, 429, 503, network error หรือ timeout ไม่นับว่าสำเร็จ และไม่มี timer หรือ retry loop ฝั่ง server ตรวจ session DEMI, ID token ต้องเป็น LINE user ของ binding ที่ active แล้วถาม LINE friendship status เหมือนหน้าบัญชี ถ้าผล FRIEND ล่าสุดอายุน้อยกว่า 24 ชั่วโมงจะไม่เรียก LINE (`LINE_REACHABILITY_BACKGROUND_REFRESH_MIN_AGE_MS`) จำกัด 3 ครั้งต่อผู้ใช้และ 600 ครั้งรวมต่อ 5 นาที (`REACHABILITY_REFRESH_USER` / `REACHABILITY_REFRESH_GLOBAL` ใน `LineWorkflowRateLimitBucket`) และไม่ reconcile Rich Menu

ข้อความ `message`/`postback` จาก webhook **ไม่ได้** ใช้เป็นหลักฐานความเป็นเพื่อน เพราะเอกสาร LINE ไม่ระบุว่าผู้ใช้ที่ block OA ส่ง event เหล่านี้ไม่ได้

ผลที่ตามมา: ผู้ใช้ที่ไม่เปิด DEMI ใน LINE (Workspace LIFF หรือหน้าบัญชี LINE) และไม่มี follow event ใหม่ภายใน 30 วัน จะหยุดได้รับการแจ้งเตือนจนกว่าจะเปิด DEMI ใน LINE อีกครั้ง ผู้ใช้ที่เปิด DEMI ใน browser ภายนอกเท่านั้นจะไม่ได้รับการต่ออายุจากข้อ 4 scheduler readiness ยังคง `healthy` ในกรณีนี้ ให้ดู `outboxes.*.lineIneligibleSuppressedLast24Hours` (จำนวนอย่างเดียว ไม่มีผลต่อ `healthy` เพราะการ block OA เป็นเรื่องปกติ)

ใช้ `/api/health`, scheduler readiness และ queue depth/age เพื่อการปฏิบัติการ; หลักฐานในเอกสารนี้ไม่ใช่เงื่อนไขที่ application ตรวจเพื่ออนุญาต feature.

## 8. ประเมิน quota ข้อความ

นับเฉพาะ **push** และนับ **ต่อผู้รับ** (push หนึ่งครั้งถึงผู้รับหนึ่งคน = 1 ข้อความ; DEMI ส่งข้อความเดียวต่อ push ทั้งแบบ text และ Flex) reply ที่ตอบ keyword/postback เช่น “ตรวจสอบนัดหมาย” ไม่นับ quota และ push ถึงผู้ใช้ที่ block OA ไม่นับ quota ผู้รับที่นับได้ต้องผ่านเงื่อนไขส่งทั้งหมด: binding ที่ active, เปิดรับการแจ้งเตือนชนิดนั้นเอง และผลตรวจเพื่อน FRIEND ที่ยังสด (§7.1) แถวที่ถูก suppress ไม่เกิด push

ผู้รับของการแจ้งเตือนนัดหมายแยกตามชนิดเหตุการณ์ (จาก `appointment-line-notification-outbox-service.ts` และ `appointment-line-notification-recipient-service.ts`; ผู้ใช้คนเดียวถูกนับครั้งเดียวต่อเหตุการณ์ แม้เป็นทั้ง อสม. และผู้ดูแล):

| ชนิดเหตุการณ์ | เกิดเมื่อ | ผู้รับ |
| --- | --- | --- |
| `CREATED` | สร้างนัด | ผู้ป่วย (PATIENT) + ผู้ดูแลทุกคนที่มี appointment grant สถานะ ACTIVE + อสม. ประจำตัวผู้ป่วยในขณะนั้น **เฉพาะเมื่อนัดยังไม่มี อสม. ผู้รับผิดชอบ** |
| `RESCHEDULED` | เปลี่ยนวันเวลานัด | ผู้ป่วย + ผู้ดูแลที่มี grant ACTIVE + อสม. ประจำตัวผู้ป่วย + อสม. ผู้รับผิดชอบนัด (เมื่อเป็นคนละคนกับ อสม. ประจำตัว และไม่ได้เปลี่ยนผู้รับผิดชอบในการแก้ไขครั้งเดียวกัน) |
| `CANCELLED` | ยกเลิกนัด | ผู้ป่วย + ผู้ดูแลที่มี grant ACTIVE + อสม. ประจำตัวผู้ป่วย + อสม. ผู้รับผิดชอบนัด (เมื่อเป็นคนละคนกับ อสม. ประจำตัว) |
| `CANCELLED` เพราะสิ้นสุดการดูแล | สิ้นสุดการดูแลผู้ป่วยที่มีนัดในอนาคต | อสม. ผู้รับผิดชอบนัดนั้นเท่านั้น 1 คนต่อนัด; ผู้ป่วย ผู้ดูแล และนัดที่เลยเวลาแล้วไม่มีข้อความ |
| `OSM_APPOINTMENT_ASSIGNED` | สร้างนัดที่มี อสม. ผู้รับผิดชอบ, เปลี่ยน อสม. ผู้รับผิดชอบ หรือย้ายนัดในอนาคตไปให้ อสม. ประจำตัวคนใหม่ | อสม. ผู้รับผิดชอบนัดนั้น ไม่เกิน 1 คน |
| `OSM_APPOINTMENT_UNASSIGNED` | แก้ไขนัดในอนาคตแล้วนำ อสม. ผู้รับผิดชอบที่ไม่ใช่ อสม. ประจำตัวออก หรือเปลี่ยนเป็นคนอื่น | อสม. คนเดิม 1 คน |
| `OSM_RESCHEDULE_REQUESTED` | อสม. (ที่ไม่ใช่ผู้สร้างนัด) ขอเลื่อนนัด | เจ้าหน้าที่ผู้สร้างนัด (STAFF_CREATOR) 1 คน |
| `OSM_SERVICE_REQUESTED` | ผู้ป่วยส่งคำขอรับบริการ | อสม. ที่ผู้ป่วยเลือก หรือ อสม. ประจำตัวเมื่อไม่ได้เลือก 1 คน |
| `OSM_PATIENT_ASSIGNED` | มอบหมายผู้ป่วยให้ อสม. หรือเปลี่ยน อสม. ประจำตัว | อสม. ที่ได้รับมอบหมาย 1 คน; การมอบหมายหลายคนพร้อมกัน (สูงสุด 500 คน) นับเป็น 1 ข้อความ |

ค่าต่อเดือน:

```text
medication  = Σ ผู้ป่วยที่เปิดรับเตือนยา (จำนวนเวลาแจ้งเตือนที่ไม่ซ้ำกันต่อวันของคนนั้น) × 30
appointment = (CREATED + RESCHEDULED + CANCELLED) × (ผู้ป่วย 1 + ผู้ดูแลที่มี grant ACTIVE เฉลี่ยต่อผู้ป่วย + อสม. ประจำตัว 1)
              − CREATED ที่มี อสม. ผู้รับผิดชอบตั้งแต่สร้าง × (อสม. ประจำตัว 1)   (นับไปอยู่ใน OSM_APPOINTMENT_ASSIGNED แทน)
              + (RESCHEDULED + CANCELLED) ของนัดที่ อสม. ผู้รับผิดชอบไม่ใช่ อสม. ประจำตัว × 1
              + นัดในอนาคตที่มี อสม. ผู้รับผิดชอบและถูกยกเลิกเพราะสิ้นสุดการดูแล × 1   (ไม่นับซ้ำใน CANCELLED บรรทัดแรก)
              + OSM_APPOINTMENT_ASSIGNED + OSM_APPOINTMENT_UNASSIGNED + OSM_RESCHEDULE_REQUESTED + OSM_SERVICE_REQUESTED
              + OSM_PATIENT_ASSIGNED (นับจำนวนครั้งที่มอบหมาย ไม่ใช่จำนวนผู้ป่วย)
รวม = medication + appointment   (เผื่อ retry และค่าคลาดเคลื่อนอีก 10%)
```

พจน์ medication นับ **เวลาที่ไม่ซ้ำกัน** ต่อผู้ป่วยต่อวัน ไม่ใช่จำนวนยา × เวลา: ยาทุกตัวของผู้ป่วยคนเดียวกันที่ถึงเวลาในนาทีเดียวกันรวมเป็น push เดียว ([ADR-0038](../adr/0038-grouped-medication-reminders.md)) ส่วนเวลาที่ต่างกันแม้ 5 นาที เช่น 07:00 กับ 07:05 นับเป็น 2 ข้อความ

ทุกพจน์นับเฉพาะผู้รับที่ผ่านเงื่อนไขส่งข้างต้น (เช่น ผู้ป่วยที่ไม่ได้เปิดรับการแจ้งเตือนนัดหมายไม่นับ) ส่วน 10% เผื่อไว้สำหรับ retry และกรณีที่ผลไม่แน่ชัด

ตัวอย่างวิธีคิด (ตัวเลขสมมติ): ผู้ป่วย 200 คนเปิดรับเตือนยา แต่ละคนมียา 3 ตัว ทุกตัวตั้งเวลา 07:00 และ 19:00 = 2 เวลาที่ไม่ซ้ำกันต่อวัน → 200 × 2 × 30 = 12,000 (ไม่ใช่ 200 × 3 × 2 × 30 = 36,000); นัดสร้าง/เลื่อน/ยกเลิก 300 ครั้งต่อเดือน ผู้รับต่อเหตุการณ์เฉลี่ย = ผู้ป่วย 1 + ผู้ดูแล 0.5 + อสม. ประจำตัว 1 = 2.5 → 750; ในนั้นมีนัดที่สร้างพร้อม อสม. ผู้รับผิดชอบ 80 ครั้ง → หัก 80; เลื่อนหรือยกเลิกนัดที่ อสม. ผู้รับผิดชอบไม่ใช่ อสม. ประจำตัว 10 ครั้ง → บวก 10; สิ้นสุดการดูแลทำให้นัดในอนาคตที่มี อสม. ผู้รับผิดชอบถูกยกเลิก 4 นัด → บวก 4; มอบหมายผู้ป่วยทีละคน 25 ครั้งและแบบหลายคน 5 ครั้ง → `OSM_PATIENT_ASSIGNED` 30; `OSM_APPOINTMENT_ASSIGNED` 100 + `OSM_APPOINTMENT_UNASSIGNED` 6 + `OSM_RESCHEDULE_REQUESTED` 20 + `OSM_SERVICE_REQUESTED` 50 + `OSM_PATIENT_ASSIGNED` 30 = 206 → appointment = 750 − 80 + 10 + 4 + 206 = 890; รวม 12,890 → เผื่อ 10% ≈ 14,179 ข้อความต่อเดือน

ให้เทียบกับ quota ของแพ็กเกจ OA ที่ใช้อยู่ (ตรวจในหน้า OA Manager → Settings → Plan ราคาและ quota เปลี่ยนตามประเทศและเวลา จึงไม่ระบุตัวเลขไว้ที่นี่)

### 8.1 เมื่อ quota หมด และการติดตาม quota

LINE ตอบ HTTP 429 ได้จากหลายสาเหตุ และแยกได้จาก `message` ใน body เท่านั้น DEMI อ่าน body เฉพาะ push ที่ได้ 429 (ไม่ log ไม่คืนค่า ไม่บันทึก body):

- `message` มีคำว่า “monthly limit” (quota รายเดือนหมด) → `QUOTA_EXHAUSTED`: LINE ไม่ได้รับข้อความ จึงคืนแถว outbox โดย **ไม่นับ attempt** (คืน `attemptCount`, `firstAttemptAt`, `lastAttemptAt`, `safeOutcome` เดิม และไม่เปลี่ยน `dueAt`) แล้วหยุด drain รอบนั้นทันที retry key เดิมใช้ซ้ำได้ภายหลัง
- 429 อื่น (rate limit) หรืออ่าน body ไม่ได้ → retry แบบ bounded เดิม (3 attempts พร้อม backoff และ retry key เดิม)

เมื่อ quota หมด scheduler tick จะหยุดเรียก drain ของ **ทั้งสอง queue** (ใช้ quota ช่องทางเดียวกัน) ทันทีหลัง 429 แรก และรายงาน drain ที่ยังไม่จบเป็น `DEFERRED` / `deferredReason: "LINE_QUOTA_EXHAUSTED"` (purge ยังทำงาน) จึงมี push ทดสอบ (probe) ได้ไม่เกิน 1 ครั้งต่อ tick ระหว่างที่ quota หมด:

- การแจ้งเตือนนัดหมาย: รอจนมี quota แล้วส่งตามปกติ (แถวที่เคยถูก retry แล้วยังอยู่ใต้กรอบ retry key 23 ชั่วโมงเดิม) เว้นแต่เวลานัด (`scheduledAt` ปัจจุบัน; ของ `RESCHEDULED` คือเวลาใหม่) ถึงหรือผ่านไปแล้ว แถวของ `CREATED`, `RESCHEDULED`, `CANCELLED`, `OSM_APPOINTMENT_ASSIGNED` และ `OSM_RESCHEDULE_REQUESTED` จะถูก suppress เป็น `DELIVERY_WINDOW_EXPIRED` (ไม่ push จึงไม่ใช้ quota) ส่วน `OSM_SERVICE_REQUESTED` และ `OSM_PATIENT_ASSIGNED` ยังส่งตราบที่คำขอยัง PENDING หรือยังมีผู้ป่วยอย่างน้อยหนึ่งคนจากการมอบหมายครั้งนั้นที่การมอบหมายยัง active กฎนี้ใช้ทุกครั้งที่ส่ง รวมถึงหลัง scheduler หยุดนาน
- เตือนยา: ไม่เปลี่ยนกรอบเวลา ถ้าส่งครั้งแรกไม่ได้ภายใน 15 นาทีหลังเวลาที่ตั้ง จะถูก suppress เป็น `DELIVERY_WINDOW_EXPIRED` ตามเดิม

tick บันทึก `NotificationSchedulerState.lineQuotaExhaustedAt` เป็นเวลาที่พบครั้งแรก (tick ถัดไปที่ยังหมดจะไม่เขียนทับ) และล้างเมื่อ tick ถัดมามี push ที่ LINE รับแล้ว readiness แสดงเป็น `lineQuota.exhaustedSince` และ **ทำให้ `healthy: false`** ตลอดช่วงนั้น route ภายใน `/api/internal/line/*/drain` ที่เรียก drain ตรงจะคืนจำนวน `quotaExhausted` ใน JSON แต่ไม่ปรับค่านี้ (มีแต่ scheduler tick ที่ปรับ) หลัง owner เพิ่มแพ็กเกจหรือขึ้นรอบเดือนใหม่ `lineQuota.exhaustedSince` จะล้างก็ต่อเมื่อ tick ถัดไปมี push ที่ LINE รับแล้ว ระหว่างนั้น readiness อาจยังตอบ 503

scheduler tick ยังอ่าน quota (`GET /v2/bot/message/quota`) และยอดใช้เดือนนี้ (`GET /v2/bot/message/quota/consumption`) ต่อกันหลัง drain และ purge **ไม่บ่อยกว่าทุก 15 นาที** และเฉพาะเมื่อยังอยู่ใน launch budget แล้วบันทึกทั้งสี่ค่าพร้อมกันเมื่ออ่านสำเร็จทั้งคู่ (ผลรายงานใน tick เป็น `lineQuotaSnapshot`: `REFRESHED`, `SKIPPED_FRESH`, `SKIPPED_BUDGET` หรือ `UNAVAILABLE`; ไม่มีผลต่อสถานะ tick) readiness อ่านจากฐานข้อมูลอย่างเดียว:

- `lineQuota.type` (`NONE` = ไม่จำกัด, `LIMITED`), `limit`, `usage`, `observedAt`
- `lineQuota.usageRatio` = `usage / limit` เฉพาะ `LIMITED` ที่ `limit > 0`
- `lineQuota.warning` = `usageRatio >= 0.8` — เป็นสัญญาณให้ติดต่อ owner เรื่องแพ็กเกจ ไม่มีผลต่อ `healthy` (snapshot ที่เก่าก็ไม่มีผล)

LINE ระบุว่ายอดใช้จาก endpoint นี้เป็นค่าประมาณ และรวมข้อความที่ส่งจาก OA Manager ด้วย ถ้า readiness ยังไม่มี snapshot หรือต้องการตรวจด้วยตนเอง ให้ใช้คำสั่งนี้ (token ไม่ถูกเก็บใน history):

```sh
read -rs LINE_TOKEN && curl -fsS -H "Authorization: Bearer $LINE_TOKEN" https://api.line.me/v2/bot/message/quota && echo && curl -fsS -H "Authorization: Bearer $LINE_TOKEN" https://api.line.me/v2/bot/message/quota/consumption; unset LINE_TOKEN
```

ตัวเลขผู้รับสำหรับ capacity planning อาจนับด้วย SQL ที่คืนเฉพาะจำนวน (ไม่ดึงตัวตน) และบันทึกผลใน operational record; ไม่ใช่ข้อกำหนดเปิดหรือปิด business behavior

การทดสอบ capacity ด้วยข้อมูลสังเคราะห์เป็นแนวทางวางแผนของ operator ไม่ใช่ runtime gate; ห้ามนำผล local synthetic มาอ้างเป็น production measurement. ติดตั้งและ monitor timer ตาม topology ที่เลือก. หากเกิด 429 จาก rate limit ให้รักษา backoff/retry key เดิมและตรวจ rate limit ไม่เพิ่ม workers เพื่อเร่งฝ่า limit; หาก quota หมด (`lineQuota.exhaustedSince` ไม่เป็น null) ให้ owner เพิ่มแพ็กเกจหรือรอรอบเดือนใหม่ ห้ามแก้สถานะ outbox ด้วย SQL

## การเปิดบัญชีครั้งแรกและเชื่อม LINE (UX-A + UX-B)

UX-C.1 เพิ่ม explicit status check ที่ `/api/line/account/status` บน verified session + LINE proof เดิม โดยรอ leased reconciler ก่อนอ่าน persisted summary; ไม่ถือ scheduling acceptance จาก `after()` ว่าเสร็จ และไม่ polling หากติด lease ให้รอแล้วตรวจใหม่ UNKNOWN, MISMATCH/UNAVAILABLE, NOT_FRIEND และพร้อมจริงแสดงแยกกัน ไม่มีการแก้ provider configuration หรือ scheduler ดู [flow/ข้อจำกัด](./ACTIVATION_LINE_ONBOARDING.md) และ [รายการทดสอบบนอุปกรณ์จริง](./ACTIVATION_LINE_ONBOARDING.md#manual-uat--ต้องทดสอบกับอุปกรณ์จริง) การ abort บน browser ไม่รับรองว่างาน provider ฝั่ง server ถูกยกเลิกแล้ว

หน้า activation ใช้ LIFF root จาก configuration ข้อ 3 ผ่าน deep-link builder เดิม และมีทางเข้าสู่เว็บเมื่อ integration ยังไม่พร้อม การตั้งรหัสผ่านไม่สร้าง session หรือ binding; LINE อาจต้อง login DEMI ใหม่เพราะเบราว์เซอร์ไม่แชร์ cookies จากนั้นยังต้องยืนยันรหัสผ่านเพื่อเชื่อมบัญชี การเป็นเพื่อนและ Rich Menu พร้อมเป็นคนละสถานะ การแจ้งเตือนนัดหมายยังต้อง opt-in เอง ดู [เส้นทางและ UAT](./ACTIVATION_LINE_ONBOARDING.md) การปรับ UX ไม่ต้องเปลี่ยน provider configuration หรือรันคำสั่ง reconcile เพิ่มเป็นขั้นตอน deploy
