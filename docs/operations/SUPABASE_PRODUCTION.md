# SUPABASE_PRODUCTION — project production บน Supabase Pro

สถานะ: runbook ยังไม่ได้ทำกับ project จริง (agent ไม่มีสิทธิ์สร้างหรือแก้ Supabase project) `Demi-dev` ยังเป็น demo บน Free ต่อไป และ**ห้าม**ใช้กับข้อมูลผู้ป่วยจริง: Free project จะ pause เมื่อไม่มีการใช้งานนาน 7 วัน, ไม่มี backup ให้ดาวน์โหลด และเปิด leaked-password protection ไม่ได้

| Placeholder | ความหมาย |
| --- | --- |
| `<SUPABASE_REGION>` | `ap-southeast-1` คือ Southeast Asia (Singapore) (Product Owner เลือก 2026-12-30) |
| `<PROJECT_REF>` | project ref ของ production |
| `<PROD_ORIGIN>` | `https://demiplus.app` (โดเมนยังไม่ได้จดทะเบียน ดู [DEPLOY_VPS.md](DEPLOY_VPS.md) §0) |
| `<VPS_PUBLIC_IP>` | IP ขาออกของ VPS |

สร้าง project และทดสอบด้วยข้อมูลสังเคราะห์ได้เลย แต่**ห้าม**ใส่ข้อมูลผู้ป่วยจริงจนกว่า G-01 และ G-02 ใน [RELEASE_GATE.md](RELEASE_GATE.md) จะปิด หน่วยงานพันธมิตรหรือ DPO ยังไม่ได้ยืนยันการเก็บข้อมูลที่สิงคโปร์ ถ้าหน่วยงานกำหนด region อื่น ต้องสร้าง project ใหม่ เพราะเปลี่ยน region ของ project เดิมไม่ได้

## 1. สร้าง project

1. Organization ที่เป็น **Pro plan** → New project
2. Name: `demi-production`; Region: เลือก region เฉพาะ **Southeast Asia (Singapore)** (`<SUPABASE_REGION>`) ไม่ใช่ตัวเลือกรวม APAC; Database password: สุ่มยาว ≥ 32 ตัว เก็บใน password manager ของทีม (ไม่ส่งในแชต)
3. Compute: เริ่มที่ค่า default ของ Pro แล้วดูการใช้งานจริงก่อนปรับ
4. บันทึก `<PROJECT_REF>` ลงหลักฐานใน `RELEASE_GATE.md`

5. ดาวน์โหลด CA ของฐานข้อมูลจาก Project Settings → Database → SSL Configuration แล้วติดตั้งบน VPS ด้วย `sudo install -o root -g root -m 0644 supabase-ca.crt /etc/demi/supabase-ca.crt` เพิ่ม `sslmode=require&sslaccept=strict&sslcert=/etc/demi/supabase-ca.crt` ในทั้งสอง URL ตาม §2 โดยแทนที่พารามิเตอร์เดิมที่ชื่อซ้ำ

## 2. Database connection และ network

- Project Settings → Database → **SSL enforcement**: On
- **Network restrictions**: อนุญาตเฉพาะ `<VPS_PUBLIC_IP>/32` (และ IP ของผู้ดูแลชั่วคราวเฉพาะตอนทำ restore drill)
- **Host ของ Session pooler:** กด **Connect** ใน dashboard เลือก Session pooler แล้วคัดลอก host ทั้งค่า ห้ามประกอบเองจาก region เพราะเลขใน `aws-<เลข>-…` เป็นลำดับของ pooler cluster ไม่ใช่ส่วนหนึ่งของชื่อ region ถ้า host หรือ username ผิดจะได้ error `Tenant or user not found` ([เอกสาร Supabase](https://supabase.com/docs/guides/troubleshooting/tenant-or-user-not-found))
- connection string ที่ใช้ใน `/etc/demi/demi.env`:
  - `DATABASE_URL`: **Session pooler** (port 5432, host ที่คัดลอกจาก **Connect**, user `postgres.<PROJECT_REF>`) ต่อท้าย `?connection_limit=5&sslmode=require&sslaccept=strict&sslcert=/etc/demi/supabase-ca.crt` server เป็น process เดียวที่รันยาว ไม่ต้องใช้ transaction pooler (6543) ต้องให้ pool ≥ 2 เพราะ scheduler tick ถือ connection หนึ่งไว้สำหรับ lock (E1 §2)
  - `DIRECT_URL`: Session pooler ตัวเดียวกัน (ไม่ต้องมี `connection_limit`) หรือ Direct connection ถ้า VPS มี IPv6 ต่อท้าย `?sslmode=require&sslaccept=strict&sslcert=/etc/demi/supabase-ca.crt`
- app ต่อด้วย role `postgres` ผ่าน Prisma ต้องอ่าน `_prisma_migrations` ได้ (readiness และ LINE disconnection readiness ใช้ตารางนี้)
- **JIT ต้องปิด** (`jit = off` เป็นค่าเริ่มต้นของ Supabase ห้ามเปิด) ถ้าเปิด JIT statement ของหน้าจัดบริการ (care tracking) จะเสียเวลา compile ราว 2 วินาทีทุก request เมื่อโรงพยาบาลมีผู้ป่วยตั้งแต่หลักพันคนขึ้นไป (ดู [CARE_TRACKING_PERF.md](../engineering/CARE_TRACKING_PERF.md)) ตรวจด้วย role ที่ app ใช้: `select current_setting('jit');` ต้องได้ `off` และ `select setconfig from pg_db_role_setting where array_to_string(setconfig, ',') ilike '%jit%';` ต้องไม่มีแถวที่ตั้ง `jit=on` หลัง deploy ค่า `checks.jitOff` ของ `/api/health` ต้องเป็น `true` (ตรวจด้วย role ที่แอปใช้จริง)

## 3. API และ Data API

- Project Settings → API Keys: คัดลอก Project URL → `NEXT_PUBLIC_SUPABASE_URL`, publishable/anon key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`, secret/service_role key → `SUPABASE_SERVICE_ROLE_KEY` (server-only ห้ามซ้ำกับ anon)
- DEMI อ่านเขียนข้อมูลผ่าน Prisma ตรง และใช้ Supabase เฉพาะ Auth กับ Storage ไม่เรียก Data API (PostgREST) เลย ให้ **ปิด Data API** (Project Settings → Data API → Enable Data API = Off) หรืออย่างน้อยเอา `public` ออกจาก Exposed schemas เพื่อไม่ให้ตารางใน `public` เข้าถึงได้ด้วย anon key

## 4. Auth

DEMI สร้างผู้ใช้ผ่าน admin API (`auth.admin.createUser` ด้วยอีเมล alias ภายในและ `email_confirm: true`) และ login ด้วย `signInWithPassword` ไม่มี OAuth, magic link, OTP หรือ signup สาธารณะ

| ตั้งค่า | ค่า |
| --- | --- |
| Authentication → Sign In / Providers → Allow new users to sign up | **Off** (admin API ยังสร้างผู้ใช้ได้) |
| Email provider | **On** (password login ใช้ email alias) |
| Phone, Anonymous sign-ins, OAuth providers ทั้งหมด | Off |
| Password → Minimum password length | **8** (ตรงกับ `PASSWORD_MIN_LENGTH` ใน `src/modules/auth/domain/password-policy.ts`, ADR-0030) |
| Password → Password Requirements | **No required characters** (ADR-0030 ไม่มีกฎบังคับชนิดตัวอักษร; blocklist และการตรวจข้อมูลส่วนตัวทำใน DEMI) |
| Password → **Leaked password protection** | **On** (มีเฉพาะ Pro) |
| URL Configuration → Site URL | `<PROD_ORIGIN>` |
| URL Configuration → Redirect URLs | `<PROD_ORIGIN>` เท่านั้น (ไม่มี wildcard; DEMI ไม่มี redirect flow) |
| Attack protection / rate limits | ยก `rate_limit_token_refresh` และ `rate_limit_otp` ตาม [`RATE_LIMIT_OPERATIONS.md`](RATE_LIMIT_OPERATIONS.md) §1 (ช่องอื่นคงค่า default) |

ข้อควรระวัง: เมื่อเปิด leaked-password protection ถ้าผู้ใช้ตั้งรหัสที่รั่วไหล Supabase จะปฏิเสธ แต่ปัจจุบัน DEMI แสดงข้อความปฏิเสธแบบทั่วไป ไม่ได้บอกว่ารหัสรั่ว ต้องทดสอบใน UAT (`RELEASE_GATE.md` T-12)

นโยบายรหัสผ่าน (ADR-0030): ถ้า Minimum password length ใน Supabase สูงกว่า 8 หรือยังตั้ง Password Requirements ไว้ Supabase จะปฏิเสธรหัสผ่าน 8–11 ตัวที่ DEMI ยอมรับแล้วด้วยข้อความทั่วไป ตั้งค่าที่ Authentication → Providers → Email (หรือ Authentication → Policies/Attack Protection ตามเมนูของ dashboard รุ่นปัจจุบัน) Supabase ปฏิเสธรหัสที่ยาวเกิน 72 bytes เสมอ ซึ่ง DEMI ตรวจและแจ้งเหตุผลก่อนแล้ว repository นี้ไม่มี `supabase/config.toml` (ไม่มี Supabase local stack) ถ้าเพิ่มในอนาคตให้ตั้ง `[auth] minimum_password_length = 8` และ `password_requirements = ""` ให้ตรงกัน ตรวจผลตาม `RELEASE_GATE.md` T-21

## 5. Storage

โค้ดใช้ bucket ส่วนตัว **หนึ่ง** bucket (`SUPABASE_PATIENT_EVIDENCE_BUCKET`) ร่วมกันสำหรับรูปหลักฐานผู้ป่วยและรูปในเนื้อหาของโรงพยาบาล เข้าถึงด้วย service role ฝั่ง server เท่านั้น และให้ผู้ใช้ดูผ่าน signed URL อายุสั้น

SQL Editor:

```sql
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('patient-evidence', 'patient-evidence', false, 8388608, array['image/jpeg', 'image/png', 'image/webp']);
```

- `8388608` = `NORMALIZED_UPLOAD_MAX_BYTES` (8 MiB) ใน `src/modules/patient-evidence/policies/patient-evidence-image-policy.ts`
- **ห้าม**สร้าง policy บน `storage.objects` ให้ `anon` หรือ `authenticated` (service role ข้าม RLS อยู่แล้ว ถ้าไม่มี policy อื่นจะถูกปฏิเสธเป็นค่าเริ่มต้น)
- ตรวจ: `select id, public, file_size_limit, allowed_mime_types from storage.buckets;` ต้องได้แถวเดียวที่ `public = false`

## 6. Migration และ advisors

หลัง migration ทุกครั้ง ต้องได้ 0 รวมถึงตาราง `_prisma_migrations` ด้วย ทุก migration ที่สร้างตารางใน `public` ต้องเปิด RLS ให้ตารางนั้น

```sql
SELECT count(*)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;
```

1. รัน migration จาก VPS ตาม `DEPLOY_VPS.md` §2.4 (ไม่รันจากเครื่องส่วนตัว)
2. ตรวจใน SQL Editor:

```sql
select count(*) filter (where finished_at is not null and rolled_back_at is null) as applied,
       count(*) filter (where finished_at is null and rolled_back_at is null) as failed
from _prisma_migrations;
```

   `failed` ต้องเป็น 0 และ `applied` ต้องเท่ากับจำนวนโฟลเดอร์ใน `prisma/migrations` ของ release (`/api/health` ตรวจเรื่องเดียวกันแล้วตอบเป็น `migrations: true/false`)
3. Advisors → **Security Advisor** และ **Performance Advisor** กด Rerun ทั้งสองตัว
   - **เกณฑ์ผ่าน: 0 ERROR และ 0 WARN ทั้งสองตัว** ส่วน INFO ให้ทบทวนและบันทึกเหตุผลที่คงไว้
   - การแก้ที่ต้องเปลี่ยน schema ให้ทำเป็น migration ใน phase แยก (เหมือน E1 §8 `function_search_path_mutable`) ห้ามแก้ใน dashboard ตรงๆ เพราะ migration history จะไม่ตรงกับ database
   - บันทึก screenshot หรือ export ผล advisor พร้อมวันที่ลงใน `RELEASE_GATE.md` T-07

## 7. Backup และ restore drill

### 7.1 นโยบาย (owner ต้องอนุมัติ)

| เรื่อง | Supabase Pro | ต้องตัดสินใจ |
| --- | --- | --- |
| Database | backup รายวันอัตโนมัติ เก็บ 7 วัน ดาวน์โหลดได้ ถ้าไม่มี PITR จะเสียข้อมูลได้สูงสุดราว 24 ชั่วโมง (RPO) | จะซื้อ PITR add-on หรือไม่ (RPO เป็นนาที) |
| Storage objects (รูปหลักฐาน) | **ไม่รวม**ใน database backup | วิธีสำรองรูปแยก หรือยอมรับความเสี่ยงเป็นลายลักษณ์อักษร |
| สำเนานอก Supabase | ไม่มีโดย default | ถ้าจะทำ `pg_dump` เก็บนอก Supabase ต้องอยู่ในประเทศ/ที่เก็บที่ผ่าน ก-25 และเข้ารหัส |

### 7.2 Restore drill (ทำก่อน go-live และซ้ำทุกไตรมาส)

ใช้เฉพาะ scratch project ใน region ที่อนุมัติและมี access จำกัด การ drill หลังมีข้อมูลจริงเป็นการประมวลผลข้อมูลส่วนบุคคล ห้ามชี้คำสั่ง restore ไปยัง production ห้าม reset/migrate production ระหว่าง drill และห้ามจบงานว่า pass หากคำสั่ง restore หรือ validation ใดล้มเหลว

ตรวจชนิด backup และขั้นตอนของ provider ตาม [Supabase backups](https://supabase.com/docs/guides/platform/backups) และ [Supabase restore/migration guidance](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore); ใช้ตัวเลือก PostgreSQL ตามเอกสาร [`pg_dump`](https://www.postgresql.org/docs/current/app-pgdump.html), [`pg_restore`](https://www.postgresql.org/docs/current/app-pgrestore.html) และ [`psql`](https://www.postgresql.org/docs/current/app-psql.html) ที่ตรงกับ client/server version

1. เลือก backup และจด provider, backup ID, รูปแบบ, เวลาที่สร้าง, เวลาจุดกู้คืน และเวลาที่เริ่ม drill ก่อน restore ให้จัดเตรียม **backup-time reference** สำหรับตารางสำคัญ (`_prisma_migrations`, `User`, `Hospital`, `PatientProfile`, `PatientAppointment`) จากหลักฐานที่ผูกกับ snapshot เวลานั้น ไม่ใช้ counts จาก production ปัจจุบันแทน หากไม่มี reference ที่เชื่อถือได้ T-08 ยังไม่ผ่าน
2. แยก backup ตามรูปแบบจริงและเอกสารของแหล่งที่มา ไม่อนุมานจากนามสกุลไฟล์เพียงอย่างเดียว:
   - Physical/PITR backup ให้ใช้ Supabase **Restore to a new project / Restore to another project** ตามชนิด backup นั้น ไม่ป้อนเข้า `psql` หรือ `pg_restore` เอง
   - Plain SQL หรือ plain SQL ที่บีบอัด (`.sql`, `.sql.gz` หรือไฟล์ที่เอกสาร Supabase ระบุว่าเป็น SQL) ใช้ `psql` เท่านั้น; decompress ก่อนหรือ pipe โดยเปิด shell `pipefail` และหยุดเมื่อคำสั่งใดผิดพลาด
   - PostgreSQL custom, tar หรือ directory archive ใช้ `pg_restore` เท่านั้น ตรวจรายการ archive (`pg_restore --list`) ให้สำเร็จก่อน restore
   - หาก format ไม่ชัด, archive listing ไม่ผ่าน, client major version ไม่รองรับ หรือ dump มีคำสั่งที่ใช้กับ single transaction ไม่ได้ ให้หยุดและเลือกวิธี restore ที่ Supabase รองรับ; ห้ามลองหลาย tool แล้วถือ partial restore ว่าสำเร็จ
3. สำหรับ logical backup ให้สร้าง scratch project ว่างชื่อ `demi-restore-drill-<YYYYMMDD>` ใน region ที่อนุมัติ แล้วเตรียมไฟล์ใน directory สิทธิ์ `0700` โดยไม่เก็บ connection string ใน shell history/log. ใช้ PostgreSQL client รุ่นที่เข้ากันกับ server; ใน shell ของผู้ดูแลเปิด `set -euo pipefail`, `set +x` แล้วรับค่า URL ของ scratch แบบไม่ echo (`read -rsp 'Scratch DB URL: ' SCRATCH_DB_URL; printf '\n'; export SCRATCH_DB_URL; trap 'unset SCRATCH_DB_URL' EXIT`). ห้ามใช้ URL ของ production. คำสั่งตัวอย่างด้านล่างทำงานกับ scratch URL เท่านั้น:

   Plain SQL:

```sh
gzip -t -- ./<BACKUP_FILE>.sql.gz
set -o pipefail
gzip -dc -- ./<BACKUP_FILE>.sql.gz | psql --dbname="$SCRATCH_DB_URL" --single-transaction --set=ON_ERROR_STOP=1 --file=-
```

   หากเป็น `.sql` ที่ไม่บีบอัด ให้ใช้ `psql --dbname="$SCRATCH_DB_URL" --single-transaction --set=ON_ERROR_STOP=1 --file=./<BACKUP_FILE>.sql`.

   Custom/tar archive (directory archive ส่ง path ของ directory แทนไฟล์):

```sh
pg_restore --list ./<BACKUP_ARCHIVE> > ./<PRIVATE_DIR>/archive.list
pg_restore --dbname="$SCRATCH_DB_URL" --single-transaction --exit-on-error ./<BACKUP_ARCHIVE>
```

   `--single-transaction` และ `--exit-on-error` ทำให้ restore ที่มี error ไม่กลายเป็นสำเร็จบางส่วน หาก dump ชนกับ Supabase-managed role, extension, ownership หรือ grant ให้หยุด ตรวจเอกสาร backup และ object ที่เกี่ยวข้อง แล้วเริ่มใหม่บน scratch ที่สะอาดด้วยขั้นตอนที่รองรับและบันทึก mapping/validation ที่อนุมัติแล้ว อาจใช้ `--no-owner` หรือ `--no-privileges` กับ archive ได้เฉพาะเมื่อมีการทบทวน role/grant mapping แยกและตรวจสิทธิ์ที่ได้จริง; ห้ามปิด error handling หรือมอง error ว่า “ปกติ” โดยไม่ตรวจ
4. เมื่อ restore command จบ exit code 0 เท่านั้น จึงเริ่ม validation: เปรียบเทียบ counts ของตารางสำคัญกับ **backup-time reference** ของ snapshot เดียวกันและบันทึกค่าคาดหวัง/ค่าที่ restore ได้; ตรวจ `_prisma_migrations` ผ่าน SQL ใน §6 และ `prisma migrate status`; จาก release ที่ต้องการตรวจ รัน read-only schema diff:

```sh
cd /srv/demi/current
DATABASE_URL="$SCRATCH_DB_URL" DIRECT_URL="$SCRATCH_DB_URL" node_modules/.bin/prisma migrate status
DATABASE_URL="$SCRATCH_DB_URL" DIRECT_URL="$SCRATCH_DB_URL" node_modules/.bin/prisma migrate diff --from-url "$SCRATCH_DB_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
```

   ต้องได้ migration status `Database schema is up to date!`, schema diff exit code `0` (ไม่มี diff) และ checks ของ §6 ผ่านทั้งหมด สำหรับ RLS, grants, extensions, functions, triggers หรือ database objects ที่ Prisma diff ไม่ครอบคลุม ให้ตรวจด้วย query/assertion ใน §6 ที่เกี่ยวข้อง หากข้อใด fail, มี restore error ที่ยังไม่แก้ หรือไม่มี backup-time reference ให้ T-08 เป็น `ไม่ผ่าน`/`เปิด`; ห้ามอธิบาย count ที่ต่างด้วยการเทียบกับข้อมูลปัจจุบัน

   ใช้ query แบบ aggregate นี้บน scratch แล้วเทียบแต่ละค่า กับ backup-time reference ของ snapshot เดียวกัน:

```sql
select (select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null) as migrations,
       (select count(*) from "User") as users,
       (select count(*) from "Hospital") as hospitals,
       (select count(*) from "PatientProfile") as patients,
       (select count(*) from "PatientAppointment") as appointments,
       now() as measured_at;
```

   เก็บเฉพาะตัวเลขและเวลาวัด ห้ามแนบ row/sample data หรือข้อมูลระบุตัวบุคคล
5. วัด RTO ตั้งแต่เวลาที่เริ่ม recovery drill จน restore **และ validation** เสร็จ วัด RPO จากเวลา recovery point ของ backup เทียบเวลาที่เกิดเหตุ/จุดอ้างอิงที่กำหนด บันทึกเวลาจริงพร้อม timezone, restore exit status, validation results และการนับที่ไม่ระบุตัวบุคคล จากนั้นลบ scratch project และปิด IP ชั่วคราวใน network restrictions
6. บันทึกหลักฐานใน `RELEASE_GATE.md` T-08:

| หลักฐาน | ค่า |
| --- | --- |
| วันที่/ผู้ทำ/เขตเวลา | |
| backup ID, format, เวลาที่สร้างและ recovery point | |
| backup-time reference (ที่มาและเวลา; ไม่มีแล้ว T-08 ไม่ผ่าน) | |
| วิธี/tool/client version ที่ใช้ | |
| restore exit status และ error review | |
| count reference เทียบ scratch (เฉพาะ aggregate) | |
| ผล §6, `prisma migrate status`, schema diff exit code | |
| เวลาเริ่มถึง validation เสร็จ (RTO ที่วัดได้) | |
| อายุ recovery point ตามจุดอ้างอิง (RPO ที่วัดได้) | |
| ลบ scratch project แล้ว (เวลา) | |

ห้ามใส่ข้อมูลผู้ป่วย, connection string, token หรือรหัสผ่านลงในหลักฐาน

## 8. ล้างข้อมูลทดสอบก่อนโรงพยาบาลจริงแห่งแรก (ทำครั้งเดียว)

> **ลบข้อมูลทั้งหมดและย้อนกลับไม่ได้** ทำได้ครั้งเดียว และเฉพาะก่อนลงทะเบียนโรงพยาบาลจริงแห่งแรก **หลังจากนั้นห้ามทำอีกไม่ว่ากรณีใด**

ก่อนเริ่มต้องครบทุกข้อ ถ้าขาดข้อใดให้หยุด

- ซ้อมทั้งขั้นตอนนี้บน Supabase project ที่ไม่ใช่ production แล้วหนึ่งรอบ และผลตรวจในขั้นที่ 6 ผ่านทุกข้อ การทดสอบใน repository ใช้ PostgreSQL ธรรมดา ไม่ได้ยืนยันพฤติกรรมของ Supabase
- ผู้ดูแลเปิดรายชื่อโรงพยาบาลและบัญชีทั้งหมดบน production และยืนยันเป็นลายลักษณ์อักษรว่าเป็นข้อมูลทดสอบทุกรายการ
- สำรองฐานข้อมูลแล้ว และรู้วิธี restore ตาม §7
- เตรียม `<PROJECT_REF>` ของ production ไว้เทียบทุกครั้งก่อนรัน SQL หรือกดลบใน Dashboard

ห้ามเปลี่ยน secret ใด ๆ ระหว่างทำ โดยเฉพาะ `IDENTITY_HASH_SECRET`, `DEMI_IDENTITY_HASH_WRAP_KEYS` และ `DEMI_NATIONAL_ID_KEYS` ให้ใช้ค่าเดิมทั้งหมดต่อไป

1. **ให้ผู้ทดสอบทุกคนยกเลิกการเชื่อมต่อ LINE ใน DEMI** ตาม `LINE_PRODUCTION_SETUP.md` §5.2 เพื่อไม่ให้ Rich Menu หรือการอนุญาตค้างอยู่ใน LINE รอ 1–2 นาทีแล้วตรวจใน SQL Editor ต้องได้ 0 ทั้งสองค่า ถ้าไม่ใช่ ให้แก้ให้เสร็จก่อน เพราะหลังล้างแล้วระบบจะไม่รู้จักบัญชีเหล่านั้นอีก

   ```sql
   select count(*) filter (where "unlinkedAt" is null) as still_linked,
          count(*) filter (where "unlinkedAt" is not null and "providerCleanupState" is distinct from 'CONFIRMED_CLEAN') as menu_not_confirmed_clean
   from "LineAccountBinding";
   ```

2. **หยุด timer รอ service ที่กำลังทำงาน แล้วหยุดแอป** บน VPS

   ```sh
   sudo systemctl stop demi-ops-alert.timer demi-scheduler.timer
   if systemctl cat demi-account-session-cleanup.timer >/dev/null 2>&1; then sudo systemctl stop demi-account-session-cleanup.timer; fi
   while systemctl is-active --quiet demi-ops-alert.service || systemctl is-active --quiet demi-scheduler.service || systemctl is-active --quiet demi-account-session-cleanup.service; do sleep 5; done
   sudo -u demi -H pm2 stop demi
   ```

3. **สร้าง schema `public` ใหม่** ห้ามใช้ `TRUNCATE` เพราะจะลบแถวที่ migration ใส่ไว้และแอปต้องใช้ (`NotificationSchedulerState`, `AppointmentLineNotificationWorkerState`, `MedicationLineReminderWorkerState` และเอกสารฉบับชั่วคราวใน `LegalDocumentVersion`)

   ตรวจใน SQL Editor ของ production ก่อนว่าไม่มี extension อยู่ใน `public` ต้องไม่ได้แถวใด ถ้ามีให้หยุด เพราะคำสั่งถัดไปจะลบ extension นั้นด้วย

   ```sql
   select e.extname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where n.nspname = 'public';
   ```

   แล้วรันด้วย role `postgres` ซึ่งเป็น role เดียวกับที่แอปและ migration ใช้

   ```sql
   BEGIN;
   DROP SCHEMA public CASCADE;
   CREATE SCHEMA public;
   COMMIT;
   ```

   ไม่ต้อง `GRANT` ให้ `anon`, `authenticated` หรือ `service_role`: DEMI ไม่ใช้ Data API (§3) และ schema ใหม่ที่ไม่มี grant เริ่มต้นเข้มกว่าเดิม จากนั้นรัน migration ของ release ปัจจุบันบน VPS

   ```sh
   sudo -u demi -H sh -c 'cd /srv/demi/current && node --env-file=/etc/demi/demi.env node_modules/prisma/build/index.js migrate deploy'
   ```

   migration จะเปิด RLS และถอนสิทธิ์ของ role ใน Data API ให้เหมือนเดิม

4. **ลบผู้ใช้ Supabase Auth ทั้งหมด** ที่ Authentication → Users ([Supabase: Deleting users](https://supabase.com/docs/guides/auth/managing-user-data#deleting-users)) token ที่ออกไปแล้วใช้กับ DEMI ไม่ได้ เพราะไม่มีบัญชีใน DEMI แล้ว

5. **ล้างไฟล์ใน bucket `patient-evidence`** ที่ Storage ใน Dashboard (Empty bucket) หรือผ่าน Storage API และ**คง bucket กับการตั้งค่าไว้** ห้ามลบแถวใน `storage.objects` ด้วย SQL เพราะไฟล์จริงจะค้างอยู่ ([Supabase: Delete Objects](https://supabase.com/docs/guides/storage/management/delete-objects))

6. **เปิดแอปและ scheduler แล้วตรวจซ้ำ**

   ```sh
   sudo -u demi -H pm2 startOrReload /srv/demi/current/deploy/pm2/ecosystem.config.cjs
   curl -fsS http://127.0.0.1:3000/api/health
   sudo -u demi -H sh -c 'cd /srv/demi/current && node --env-file=/etc/demi/demi.env node_modules/prisma/build/index.js migrate status'
   sudo systemctl start demi-scheduler.timer
   ```

   - `/api/health` ได้ 200 และทุก check เป็น `true`; `migrate status` ได้ `Database schema is up to date!`
   - จำนวนตารางที่ไม่ได้เปิด RLS ตาม §6 เป็น 0; Security Advisor และ Performance Advisor ผ่านเกณฑ์ใน §6
   - หลัง tick แรก readiness ของ scheduler ได้ 200 และ `healthy: true` ตาม `DEPLOY_VPS.md` §1.11
   - SQL นี้ต้องได้ 0 ทุกค่าใน 5 คอลัมน์แรก, `seeded_states` เป็น 3 และ `legal_placeholders` เป็น 4

   ```sql
   select (select count(*) from "Hospital") as hospitals,
          (select count(*) from "User") as users,
          (select count(*) from "Person") as persons,
          (select count(*) from auth.users) as auth_users,
          (select count(*) from storage.objects where bucket_id = 'patient-evidence') as evidence_files,
          (select count(*) from "NotificationSchedulerState") + (select count(*) from "AppointmentLineNotificationWorkerState")
            + (select count(*) from "MedicationLineReminderWorkerState") as seeded_states,
          (select count(*) from "LegalDocumentVersion" where "isPlaceholder") as legal_placeholders;
   ```

   ผ่านทุกข้อแล้วจึงเปิด timer ที่เหลือ: `sudo systemctl start demi-ops-alert.timer` และ `demi-account-session-cleanup.timer` ถ้าติดตั้งไว้

7. **ตั้งต้นข้อมูลจริงตามลำดับ**
   1. สร้าง Platform ADMIN ตัวจริงด้วย `admin-bootstrap.mjs` (T-19 ข้อ 1) แล้วเข้าสู่ระบบหนึ่งครั้งทันที เพราะบันทึก key ของ hash ตัวตนเริ่มใหม่และจะเชื่อ key ที่พบในการเขียนครั้งแรก (T-18) ถ้าเข้าไม่ได้ทั้งที่รหัสผ่านถูก ให้หยุดและตรวจ `IDENTITY_HASH_SECRET`
   2. ประกาศเอกสารกฎหมายฉบับจริงที่ `/app/admin/legal` แทนฉบับชั่วคราว
   3. ลงทะเบียนโรงพยาบาลจริงแห่งแรก (T-19) นับจากจุดนี้ห้ามใช้ขั้นตอนนี้อีก

backup ที่ทำก่อนล้างยังมีข้อมูลทดสอบอยู่จนกว่าจะหมดอายุ (backup รายวันเก็บ 7 วัน ส่วนสำเนาที่ดาวน์โหลดเองต้องลบเอง) และ**ห้ามนำกลับมา restore บน production หลังเปิดใช้**

บันทึกผลใน `RELEASE_GATE.md` T-33 เฉพาะวันที่ ผู้ทำ และจำนวน ห้ามใส่รายชื่อหรือ connection string
