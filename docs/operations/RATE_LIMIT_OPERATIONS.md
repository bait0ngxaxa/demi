# RATE_LIMIT_OPERATIONS — Supabase Auth rate limit (R1 ระยะสั้น) และ Cloudflare rate limiting rule (R4)

เขียน 2026-12-06 · อ้างอิง docs Supabase/Cloudflare ฉบับปัจจุบัน ผู้ทำ: ผู้ดูแลระบบ (มีสิทธิ์ Owner/Admin ของ Supabase project และ Cloudflare zone) · ใช้เวลาประมาณ 30–45 นาที · ไม่ต้อง deploy โค้ด

หลักฐานของทั้งสองส่วนบันทึกใน [`RELEASE_GATE.md`](RELEASE_GATE.md) T-22 และ T-23

แอปจำกัดคำขอของผู้ใช้ IPv6 ร่วมกันต่อเครือข่าย /64 ส่วน IPv4 และ IPv4-mapped IPv6 ใช้โควตาต่อที่อยู่ IPv4

## 1. Supabase Auth: เพิ่มเพดานที่ VPS ใช้ร่วมกันทั้งระบบ (R1 ระยะสั้น)

### ทำไมต้องทำ

DEMI เรียก Supabase Auth จาก server ทุกครั้ง (login, ตรวจรหัสเดิมตอนเปลี่ยนรหัส, ต่ออายุ session ใน proxy ผ่าน `getClaims()`) Supabase จำกัด endpoint `/auth/v1/token` ต่อ IP และครอบคลุมทั้ง password grant และ refresh token ผู้ใช้ทุกคนจึงใช้เพดานเดียวกันคือ IP ของ VPS ค่าเริ่มต้นประมาณ 150 ครั้ง/5 นาที (≈1,800/ชม.) burst 30 ถ้าชนเพดาน login และการต่อ session ของทุกคนจะล้มพร้อมกัน

การป้องกันจริงต่อบุคคล/IP อยู่ในแอปแล้ว (identity 5 ครั้ง, IP 30 ครั้ง ต่อ 15 นาที — PR #88) เพดานฝั่ง Supabase ในสถานะนี้จึงทำหน้าที่เป็น "เพดานรวมของทั้งแอป" การยกขึ้นไม่ลดการป้องกันต่อบุคคล

### 1.1 อ่านค่าปัจจุบัน (บันทึกไว้ก่อนแก้)

ใช้ personal access token จาก https://supabase.com/dashboard/account/tokens (ไม่ต้องเก็บไว้ใน shell history):

```sh
read -rp "PROJECT_REF: " PROJECT_REF
read -rsp "SUPABASE_ACCESS_TOKEN: " SUPABASE_ACCESS_TOKEN; echo
curl -fsS "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  | jq 'to_entries | map(select(.key | startswith("rate_limit_") or . == "security_sb_forwarded_for_enabled")) | from_entries'
```

จดค่า `rate_limit_token_refresh` และ `rate_limit_otp` (และ `security_sb_forwarded_for_enabled` ซึ่งควรเป็น `false` ในตอนนี้) ลง operational record

### 1.2 คำนวณค่าที่จะตั้ง

ค่าทั้งสองเป็น "จำนวนครั้งต่อ 5 นาทีต่อ IP" (ตามหน้า Authentication → Rate Limits)

```text
refresh_per_5min ≈ ผู้ใช้ที่ active พร้อมกันช่วงพีก ÷ 12        (access token อายุ 1 ชม. → ต่อ ~1 ครั้ง/ชม./คน)
login_per_5min   ≈ จำนวนคนที่ login ในช่วง 5 นาทีที่หนาแน่นที่สุด (เช่นวันเปิดบัญชีที่หน้างาน)
token_refresh    = (refresh_per_5min + login_per_5min) × 3        (เผื่อ 3 เท่า)
```

ค่าตั้งต้นที่แนะนำสำหรับ MVP (รองรับผู้ใช้ active ราว 2,000–3,000 คนและ login พร้อมกันหลายร้อยคน): `rate_limit_token_refresh = 1000` และ `rate_limit_otp = 300`

หมายเหตุ: docs ของ Supabase ระบุว่า limit ของ token endpoint ครอบคลุม password grant ส่วนหน้า Studio ใช้ `RATE_LIMIT_OTP` เป็นช่อง "Rate limit for sign-ups and sign-ins" docs ไม่ชัดว่า password sign-in ของ DEMI นับที่ช่องไหน จึงยกทั้งสองช่อง (ปลอดภัย เพราะการป้องกันต่อบุคคลอยู่ในแอป)

### 1.3 ตั้งค่า

ทาง Dashboard: Project → Authentication → Rate Limits → แก้สองช่องตามข้อ 1.2 → Save

หรือทาง Management API (ใช้ตัวแปรจากข้อ 1.1):

```sh
curl -fsS -X PATCH "https://api.supabase.com/v1/projects/$PROJECT_REF/config/auth" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rate_limit_token_refresh": 1000, "rate_limit_otp": 300}' \
  | jq '{rate_limit_token_refresh, rate_limit_otp}'
unset SUPABASE_ACCESS_TOKEN
```

**ห้าม**แก้ `rate_limit_email_sent`, `rate_limit_sms_sent`, `rate_limit_verify` หรือเปิด `security_sb_forwarded_for_enabled` ในขั้นนี้ (การเปิด IP forwarding ต้องใช้ secret key `sb_secret_…` และแก้โค้ด เป็นงาน R1 ระยะยาวที่ต้องออกแบบแยก)

### 1.4 ตรวจหลังตั้งค่า

1. รันข้อ 1.1 ซ้ำ ค่าต้องตรงกับที่ตั้ง
2. Login เข้า DEMI production ด้วยบัญชีทดสอบ 1 ครั้ง สำเร็จตามปกติ
3. เปิด Logs → Auth ใน Dashboard ตั้ง filter Status = 429 ช่วง 24 ชม. ที่ผ่านมา ควรไม่มี (ถ้ามี ให้บันทึกเวลาและ path เป็นหลักฐานว่าก่อนหน้านี้ชนเพดาน)

### 1.5 เฝ้าระวังประจำ

- สัปดาห์ละครั้ง และหลังวันเปิดบัญชีที่หน้างานทุกครั้ง: Logs → Auth, Status = 429 (หรือ Event message iLike `%over_request_rate_limit%`)
- ถ้าพบ 429 ที่ path `/token`: ยกค่าตามสูตรข้อ 1.2 อีกรอบ และเร่ง R1 ระยะยาว (IP forwarding)
- ถ้าต้องการดึงผ่าน API (ClickHouse SQL ของ Supabase logs):

```sh
read -rsp "SUPABASE_ACCESS_TOKEN: " SUPABASE_ACCESS_TOKEN; echo
curl -fsS "https://api.supabase.com/v1/projects/$PROJECT_REF/analytics/endpoints/logs" --get \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" \
  --data-urlencode "sql=select countIf(toInt32OrNull(log_attributes['status']) = 429) as auth_429, count() as auth_events from logs where source = 'auth_logs'" \
  --data-urlencode "iso_timestamp_start=$(date -u -d '-24 hours' +%Y-%m-%dT%H:%M:%SZ)" \
  --data-urlencode "iso_timestamp_end=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
unset SUPABASE_ACCESS_TOKEN
```

#### สัญญาณเพิ่มเติมจากแอป: `supabase_auth_rate_limited`

เมื่อ Supabase ตอบ 429 / `over_request_rate_limit` ตอน login ด้วยรหัสผ่านหรือตอนตรวจรหัสผ่านปัจจุบันก่อนเปลี่ยนรหัส แอปเขียน log หนึ่งบรรทัดต่อครั้ง (ไม่มี identifier และไม่มี body ของ provider):

```text
supabase_auth_rate_limited { operation: 'PASSWORD_LOGIN' }
supabase_auth_rate_limited { operation: 'PASSWORD_CHANGE_VERIFY' }
```

ผู้ใช้เห็นข้อความ "ระบบมีผู้ใช้งานจำนวนมากในขณะนี้ กรุณาลองใหม่ในอีกสักครู่" ครั้งนั้นไม่นับเป็นการกรอกรหัสผิดใน throttle ของแอป log นี้เป็น `console.warn` (stderr) จึงอยู่ใน `/var/log/demi/app-error.log` ตรวจบน VPS ได้ด้วย:

```sh
grep -c "supabase_auth_rate_limited" /var/log/demi/app-error.log
grep "supabase_auth_rate_limited" /var/log/demi/app-error.log | tail -n 20
```

ถ้าพบ ให้ปฏิบัติเหมือนพบ 429 ที่ path `/token` ข้างต้น log นี้ไม่ครอบคลุมการต่อ session ใน proxy (`getClaims()`) จึงยังต้องดู Logs → Auth ของ Supabase ด้วย

#### สัญญาณจากแอป: `demi.global_rate_limit_exhausted`

เมื่อเพดานรวมของทั้งระบบเต็ม ผู้ใช้ทุกคนจะถูกปฏิเสธจนกว่าจะขึ้นช่วงเวลาใหม่ แอปเขียน log หนึ่งครั้งต่อเพดานและช่วงเวลาในแต่ละ process โดยมีเฉพาะชื่อเพดาน:

| `category` | เพดาน | สิ่งที่ถูกปฏิเสธ |
| --- | --- | --- |
| `GLOBAL` | 1,000 ครั้งต่อชั่วโมง | การลงทะเบียนด้วยตนเอง |
| `ONBOARD_GLOBAL` | 200 ครั้งต่อวัน | การส่งคำขอขึ้นทะเบียนโรงพยาบาล |
| `ACCOUNT_STATUS_GLOBAL` | 600 ครั้งต่อ 5 นาที | การตรวจสถานะบัญชี LINE |
| `REACHABILITY_REFRESH_GLOBAL` | 600 ครั้งต่อ 5 นาที | การตรวจสถานะเพื่อนใน LINE เบื้องหลัง |

ถ้าพบ ให้ดู nginx access log ช่วงเวลานั้นว่าคำขอมาจากไม่กี่ IP หรือจากการใช้งานจริง ถ้าเป็นการถล่มให้ใช้กฎในส่วนที่ 2 ถ้าเป็นการใช้งานจริงให้แจ้งทีมพัฒนา เพราะเพดานอยู่ในโค้ด

event ทั้งสองแบบส่งอีเมลถึงผู้ดูแลด้วยตาม [DEPLOY_VPS](./DEPLOY_VPS.md) §1.12

### 1.6 ย้อนกลับ

PATCH ค่าเดิมที่จดไว้ในข้อ 1.1 กลับด้วยคำสั่งเดียวกับข้อ 1.3

## 2. Cloudflare: rate limiting rule หน้าด่าน (R4)

### ทำไมต้องทำ

ตอนนี้ไม่มีการจำกัดที่ Cloudflare และ nginx คำขอทุกครั้งวิ่งถึง Node และเขียน bucket ใน PostgreSQL (pool 5 connection) กฎนี้เป็น **เพดานหยาบกันการถล่ม** ไม่ใช่ตัวกันเดารหัส (ตัวนั้นอยู่ในแอปแล้ว) จึงต้องตั้งให้สูงกว่าการใช้งานจริงของคนทั้งห้องที่ใช้ Wi-Fi เดียวกัน

### ข้อจำกัดของแพ็กเกจ Free (ตรวจแล้ว ธ.ค. 2569)

ได้ 1 กฎ, เงื่อนไขใช้ได้เฉพาะ Path (และ Verified Bot) — กรอง method ไม่ได้, นับตาม IP เท่านั้น, ช่วงนับ 10 วินาที, ระยะบล็อก 10 วินาที, action Block, ใช้ custom response ไม่ได้ (ได้ 429 มาตรฐานของ Cloudflare) ถ้าใช้แพ็กเกจ Pro ขึ้นไปให้ปรับตามหมายเหตุท้ายส่วนนี้

### 2.1 Path ที่ครอบคลุม

ทั้งหมดเป็นทางเข้าสาธารณะที่ไม่ต้อง login (Server Action ของ Next.js ส่ง POST ไปที่ path ของหน้านั้นเอง เพราะกรอง method ไม่ได้ การโหลดหน้าจึงถูกนับด้วย):

| Path | ทำอะไร |
| --- | --- |
| `/login` | หน้า login + `loginAction` |
| `/recover` | กู้บัญชีผ่านโรงพยาบาล (RECOVERY_IDENTITY) |
| `/register` | หน้าลงทะเบียนเองด้วยเลขบัตร |
| `/api/v1/self-registration/lookup` | ค้นหาเลขบัตร |
| `/api/v1/self-registration/complete` | ตั้งรหัสผ่านหลังค้นเจอ |
| `/api/account-recovery/line/request` | ลืมรหัสผ่านผ่าน LINE |
| `/api/v1/family/caregiver-invitations/accept-account` | รับคำเชิญผู้ดูแล |
| `/hospital/onboarding` | หน้าสมัครโรงพยาบาล + submit/search actions |

**ห้ามใส่**: `/api/line/webhook` (LINE ส่งมาจาก IP ของ LINE ถ้าโดนบล็อกจะไม่ได้รับข้อความ), `/_next/*`, `/api/health*`, `/activate*`, `/line/*` (LIFF), หน้าใน `/app/*`

### 2.2 สร้างกฎ

Cloudflare dashboard → เลือก zone ของ production → Security → Security rules (หรือ WAF) → Create rule → Rate limiting rules

- **Rule name**: `demi-public-auth-flood-ceiling`
- **If incoming requests match**: กด Edit expression แล้ววาง

  ```text
  (http.request.uri.path in {"/login" "/recover" "/register" "/api/v1/self-registration/lookup" "/api/v1/self-registration/complete" "/api/account-recovery/line/request" "/api/v1/family/caregiver-invitations/accept-account" "/hospital/onboarding"})
  ```

- **With the same characteristics**: IP (ค่าเดียวที่ Free มี)
- **When rate exceeds**: Requests 40, Period 10 seconds
- **Then take action**: Block, Duration 10 seconds
- กด **Deploy**

เหตุผลของ 40 คำขอ/10 วินาที/IP (≈4 คำขอ/วินาทีต่อเนื่อง): ห้องที่มีคน 30 คนบน Wi-Fi เดียวกันเปิดหน้า login แล้วกดเข้าสู่ระบบพร้อมกัน ใช้ราว 2–3 คำขอต่อคนกระจายในหลายวินาที ยังไม่ชน ขณะที่สคริปต์ถล่มจะชนภายในไม่กี่วินาที

### 2.3 ตรวจหลังตั้งค่า

1. เปิด `https://<PROD_HOST>/login` แล้ว login ด้วยบัญชีทดสอบ สำเร็จตามปกติ
2. ทดสอบว่ากฎทำงาน (จากเครื่องที่ไม่ใช่เครือข่ายโรงพยาบาล เพราะจะบล็อก IP นั้น 10 วินาที):

   ```sh
   for i in $(seq 1 60); do curl -s -o /dev/null -w "%{http_code}\n" "https://<PROD_HOST>/login"; done | sort | uniq -c
   ```

   ต้องเห็น 200 ช่วงแรกและ 429 ช่วงท้าย รอ 10 วินาทีแล้วเปิดหน้าได้ปกติ
3. LINE Developers → Messaging API → Webhook → กด **Verify** ยังได้ Success (ยืนยันว่า webhook ไม่โดนกฎ)
4. ดู Security → Events กรองด้วยชื่อกฎ เห็นเหตุการณ์จากข้อ 2 เท่านั้น

### 2.4 เฝ้าระวังและปรับ

- หลังวันเปิดบัญชีที่หน้างาน: Security → Events กรองชื่อกฎ ถ้าเห็น IP ของโรงพยาบาลถูกบล็อก ให้ขยับเป็น 60/10 วินาที
- ถ้าเห็นการถล่มต่อเนื่องจาก IP เดิม ให้เพิ่ม IP Access Rule (Block) แยกต่างหาก ไม่ต้องลดเพดานของกฎนี้

### 2.5 ย้อนกลับ

Security rules → `demi-public-auth-flood-ceiling` → ปิด (toggle) หรือ Delete

### หมายเหตุสำหรับแพ็กเกจ Pro ขึ้นไป

แยกเป็น 2 กฎและกรอง `http.request.method eq "POST"`: (1) POST บน path ข้างต้น 20/60 วินาที/IP block 10 นาที (2) ทุก method 120/60 วินาที/IP และตั้ง custom response ภาษาไทย "มีการใช้งานจากเครือข่ายนี้มากเกินไป กรุณารอสักครู่แล้วลองใหม่"
