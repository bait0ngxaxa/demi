# DEPLOY_VPS — ติดตั้งและ deploy DEMI บน VPS เครื่องเดียว (PM2 + nginx หลัง Cloudflare)

สถานะ: runbook ยังไม่ได้รันบน VPS จริง (agent ไม่มีสิทธิ์เข้า VPS, Cloudflare, Supabase หรือ LINE Console)

## 0. Topology และ placeholder

```text
ผู้ใช้ / LINE ──HTTPS──▶ Cloudflare (proxy เมฆส้ม, SSL Full (strict))
                          │ mTLS (Authenticated Origin Pulls)
                          ▼
                        nginx :443 (Cloudflare Origin CA cert) ──▶ next start 127.0.0.1:3000 (PM2, fork, 1 instance)
                                                                       ▲
                        systemd timer ทุก 1 นาที ── scripts/scheduler-tick.mjs ┘ (เรียก 127.0.0.1 ตรง ไม่ผ่าน nginx)
                        Supabase Pro (project production ใหม่; region ap-southeast-1 สิงคโปร์ ส่วน VPS อยู่ในประเทศไทย)
```

| Placeholder | ความหมาย |
| --- | --- |
| `<PROD_ORIGIN>` | `https://demiplus.app` ไม่มี `/` ท้าย ต้องตรงกับ `DEMI_LINE_PUBLIC_ORIGIN` |
| `<PROD_HOST>` | `demiplus.app` (host ของ `<PROD_ORIGIN>` ไม่มี `https://`) |
| `<GIT_SHA>` | commit ที่อนุมัติให้ขึ้น production |

**โดเมน:** ใช้ `demiplus.app` เป็น host เดียว ไม่มี `www` โดเมนนี้**ยังไม่ได้จดทะเบียน** ต้องจดทะเบียนและย้าย nameserver มาที่ Cloudflare ให้เสร็จก่อน §1.5 และก่อนตั้งค่าใด ๆ ใน LINE

`.app` อยู่ใน HSTS preload list ของเบราว์เซอร์ เบราว์เซอร์จึงไม่เปิดโดเมนนี้และ subdomain ทั้งหมดผ่าน `http://` เลย ต้องมี HTTPS ที่ใช้งานได้ก่อนทดสอบด้วยเบราว์เซอร์

`DEMI_LINE_PUBLIC_ORIGIN` ต้องเป็น origin สาธารณะจริงแบบตรงตัว (`https://` + host, ไม่มี path และไม่มี `/` ปิดท้าย) และต้องตรงกับ origin ที่ตั้งไว้ใน LINE Login, LIFF และ webhook ทุก endpoint ใน production Proxy จะตอบ 308 ไปยัง origin นี้โดยคง path และ query เมื่อ `Host` ไม่ตรง ค่า `Host` ของ request จะไม่ถูกนำไปใช้สร้าง URL ปลายทาง

ข้อยกเว้นของการเปลี่ยน canonical origin มีเฉพาะ `/api/health*` สำหรับ health probes และ `GET /api/internal/scheduler/tick`, `GET /api/internal/scheduler/readiness` ที่ systemd timer เรียกผ่าน `127.0.0.1:3000` เท่านั้น ตัว tick เรียกงาน drain ภายในเอง; timer ปัจจุบันไม่ได้เรียก HMAC drain routes โดยตรง nginx ยังคงตอบ 404 ให้ `/api/internal/*` จากภายนอก

ทุกคำสั่งด้านล่างคัดลอกไปวางได้ แต่ต้องตั้งตัวแปรนี้ก่อนในทุก shell ใหม่:

```sh
export PROD_HOST='<PROD_HOST>'
```

เครื่อง: Ubuntu 24.04 LTS, 3 vCPU, RAM 8 GB, SSD 250 GB, IPv4 แบบคงที่ ใน data center ในประเทศไทย ผู้ดูแลมี `sudo`, DNS ของ `<PROD_HOST>` อยู่บน Cloudflare แบบ Proxied

## 1. ติดตั้งครั้งแรก

### 1.1 แพ็กเกจ, Node.js 24 LTS และ PM2

```sh
sudo apt-get update
sudo apt-get install -y nginx git ufw ca-certificates curl
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
node --version
sudo npm install -g pm2@6
```

`node --version` ต้องเป็น v24.x ซึ่งเป็น major เดียวกับที่ CI ใช้ทดสอบ (`.node-version`) เลข patch ที่ติดตั้งอาจใหม่กว่าใน CI ได้ จึงต้องบันทึก `node --version` ทุกครั้งที่ deploy ตาม §6 และ systemd unit ใช้ `/usr/bin/node`

เพิ่ม swap ขนาด 4 GB เพราะ `next build` (§2.3) ทำงานบนเครื่องเดียวกับที่ให้บริการแอป คำสั่งนี้ไม่ทำอะไรถ้าเครื่องมี swap ที่ใช้งานอยู่แล้ว และ `/etc/fstab` ทำให้ swap กลับมาหลัง reboot:

```sh
if [ -n "$(swapon --show --noheadings)" ]; then
  echo "มี swap อยู่แล้ว"
else
  sudo install -m 0600 -o root -g root /dev/null /swapfile &&
    sudo fallocate -l 4G /swapfile &&
    sudo mkswap /swapfile &&
    sudo swapon /swapfile &&
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
fi
swapon --show
```

### 1.2 ผู้ใช้ระบบและโฟลเดอร์

```sh
sudo adduser --system --group --home /srv/demi --shell /bin/bash demi
sudo install -d -o demi -g demi /srv/demi/releases /var/log/demi
sudo install -d -m 0750 -o root -g demi /etc/demi
```

### 1.3 ไฟล์ environment

```sh
sudo install -m 0640 -o root -g demi /dev/null /etc/demi/demi.env
sudoedit /etc/demi/demi.env
```

คัดลอกเนื้อหาจาก `.env.production.example` แล้วแทนค่าทุกตัวที่มีคำว่า `placeholder` หรือเป็นเลขศูนย์ล้วน ค่า secret แบบสุ่มสร้างด้วย:

```sh
openssl rand -base64 48
```

กฎ:
- ห้ามวางไฟล์ `.env*` ไว้ในโฟลเดอร์ release (`next start` จะอ่าน `.env` ใน cwd เพิ่ม)
- `IDENTITY_HASH_SECRET` ตั้งครั้งเดียวและห้ามแก้ค่า ถ้าต้องเปลี่ยน key ให้เพิ่มชั้นใหม่ใน `DEMI_IDENTITY_HASH_WRAP_KEYS` ตาม §5.1 เท่านั้น ก่อนหมุนครั้งแรกไม่ต้องตั้งตัวแปรนี้
- `DEMI_APP_SIGNING_SECRET` สุ่มอย่างน้อย 32 bytes (`openssl rand -hex 32`) ใช้ลงนาม cursor, rate-limit/throttle bucket, request binding และ LINE intent อายุสั้น; rotate ได้ทุกเมื่อ (ดู §5)
- `DEMI_NATIONAL_ID_KEYS` / `DEMI_NATIONAL_ID_KEY_CURRENT` ([ADR-0037](../adr/0037-encrypted-national-id-for-report-export.md)) ต้องตั้งก่อน deploy release ที่มี ADR-0037: สร้าง key ด้วย `openssl rand -base64 32` แล้วตั้ง `DEMI_NATIONAL_ID_KEYS=1:<key>` และ `DEMI_NATIONAL_ID_KEY_CURRENT=1`; key ต้องยาว 32 bytes และไม่ซ้ำ secret อื่น. **สำรองทุก version ไว้ใน secret store/password manager ของทีม** — ถ้า key หายทั้งหมด เลขบัตรที่เก็บไว้จะอ่านไม่ได้ (กลับมาได้โดยนำเข้าบุคคลเหล่านั้นใหม่เท่านั้น). ไม่ตั้ง = `env:check` และ `/api/health` รายงาน MISSING และการเพิ่มบุคคล/การส่งออกรายงานล้มเหลว
- secret ทุกตัวต้องมีค่าไม่ซ้ำกัน และห้ามใช้ค่าเดียวกับ Supabase key ใด ๆ: `env:check` และ `/api/health` รายงาน INVALID (เฉพาะชื่อ ไม่แสดงค่า) เมื่อ `IDENTITY_HASH_SECRET`, `DEMI_APP_SIGNING_SECRET`, `DEMI_HOSPITAL_REPORTING_CURSOR_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` หรือ `NEXT_PUBLIC_SUPABASE_ANON_KEY` คู่ใดมีค่าเท่ากัน
- ตั้งเฉพาะ provider integration ที่จะใช้ตาม `.env.production.example`; optional LINE integration อาจไม่ถูก provisioned โดยไม่มีผลต่อส่วนอื่นของระบบ

### 1.4 สิทธิ์อ่าน repository (deploy key แบบ read-only)

```sh
sudo -u demi -H ssh-keygen -t ed25519 -N '' -C demi-vps-deploy -f /srv/demi/.ssh/id_ed25519
sudo cat /srv/demi/.ssh/id_ed25519.pub
```

นำ public key ไปเพิ่มที่ GitHub → `bait0ngxaxa/demi` → Settings → Deploy keys (ไม่ติ๊ก Allow write access) แล้ว:

```sh
sudo -u demi -H git clone --bare git@github.com:bait0ngxaxa/demi.git /srv/demi/repo.git
```

### 1.5 Cloudflare (ทำใน dashboard ของ zone)

1. DNS: record ของ `<PROD_HOST>` ชี้ไป IP ของ VPS และเป็น **Proxied** (เมฆส้ม)
2. SSL/TLS → Overview: **Full (strict)**
3. SSL/TLS → Edge Certificates: **Always Use HTTPS** = On, **Minimum TLS Version** = 1.2
4. SSL/TLS → Origin Server → **Create Certificate** (RSA, hostname `<PROD_HOST>`, อายุตามนโยบาย) เก็บ certificate และ private key ไว้ชั่วคราว (key แสดงครั้งเดียว)
5. SSL/TLS → Origin Server → **Authenticated Origin Pulls** = On (zone-level)
6. Speed / Optimization: ปิด **Rocket Loader** และ HTML minify (ถ้ามี) เพราะแก้ JavaScript/HTML ของ Next.js
7. Caching: **ห้าม**ใช้ Cache Rule แบบ "Cache Everything" กับ HTML หรือ `/api/*` (หน้าและ API เป็นข้อมูลส่วนบุคคล) ค่า default ของ Cloudflare cache เฉพาะไฟล์ static ซึ่งรวม `/_next/static/*` ที่ Next.js ตั้งเป็น immutable อยู่แล้ว
8. Security → WAF → Custom rules: เพิ่มกฎ **Skip** (ข้าม Bot Fight Mode/Managed rules ที่บล็อกได้) สำหรับ `http.request.uri.path eq "/api/line/webhook"` และ method `POST` ถ้าไม่ทำ LINE อาจถูก challenge แล้ว webhook ไม่เข้า (ลายเซ็น `x-line-signature` ยังตรวจที่ app เสมอ)
9. Security → Security rules → Rate limiting rules: สร้างกฎ `demi-public-auth-flood-ceiling` ตาม [`RATE_LIMIT_OPERATIONS.md`](RATE_LIMIT_OPERATIONS.md) §2 (ห้ามรวม `/api/line/webhook`)

### 1.6 Certificate ฝั่ง origin, mTLS CA และ real IP

```sh
sudo install -d -m 0750 -o root -g root /etc/ssl/cloudflare
sudoedit "/etc/ssl/cloudflare/$PROD_HOST.origin.pem"
sudoedit "/etc/ssl/cloudflare/$PROD_HOST.origin.key"
sudo chmod 0600 "/etc/ssl/cloudflare/$PROD_HOST.origin.key"
sudo curl -fsSL -o /etc/ssl/cloudflare/origin-pull-ca.pem https://developers.cloudflare.com/ssl/static/authenticated_origin_pull_ca.pem
```

วาง Origin Certificate ลงไฟล์ `.origin.pem` และ private key ลงไฟล์ `.origin.key` ส่วน `origin-pull-ca.pem` เป็น CA ของ client certificate ที่ Cloudflare ใช้ตอนต่อเข้ามา (Authenticated Origin Pulls)

สร้าง snippet คืน IP จริงของผู้ใช้จาก `CF-Connecting-IP` (เชื่อเฉพาะช่วง IP ของ Cloudflare):

```sh
{ for ip in $(curl -fsS https://www.cloudflare.com/ips-v4) $(curl -fsS https://www.cloudflare.com/ips-v6); do echo "set_real_ip_from $ip;"; done; echo "real_ip_header CF-Connecting-IP;"; } | sudo tee /etc/nginx/snippets/cloudflare-real-ip.conf
```

รันคำสั่งนี้ซ้ำแล้ว `sudo nginx -t && sudo systemctl reload nginx` เมื่อ Cloudflare ประกาศเปลี่ยนช่วง IP (ทบทวนอย่างน้อยไตรมาสละครั้ง)

### 1.7 Firewall

```sh
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

พอร์ต 3000 bind อยู่ที่ 127.0.0.1 จึงเข้าจากภายนอกไม่ได้ ถึง 443 จะเปิดอยู่ nginx ก็ตอบเฉพาะ connection ที่มี client certificate ของ Cloudflare (ที่อื่นได้ 400) จะจำกัด 80/443 ให้รับเฉพาะ IP ของ Cloudflare ด้วย ufw ซ้อนอีกชั้นก็ได้ (ไม่บังคับ)

ต้องให้ Next.js listen เฉพาะ `127.0.0.1` หลัง nginx และห้ามเปิดพอร์ต 3000 สู่เครือข่ายสาธารณะ DEMI ใช้เฉพาะ `X-Real-IP` สำหรับ rate limit โดย nginx เขียนทับค่านี้เป็น `$remote_addr` หลังตรวจ `CF-Connecting-IP` จาก Cloudflare ranges ที่เชื่อถือแล้ว ห้ามอ่าน `X-Forwarded-For` ในแอป และห้ามตั้ง proxy อื่นที่ส่ง `X-Real-IP` จากค่าที่ผู้ใช้กำหนดเอง

### 1.8 Release แรก

ทำ §2.1–§2.4 แล้วสร้าง symlink ครั้งแรก (ยังไม่มี process และ timer จึงข้ามคำสั่งหยุด/reload):

```sh
sudo -u demi -H ln -sfn "$REL" /srv/demi/current
```

จากนั้นทำ §1.9–§1.12 ต่อ

### 1.9 nginx

```sh
sudo install -m 0644 /srv/demi/current/deploy/nginx/demi-log-format.conf.example /etc/nginx/conf.d/demi-log-format.conf
sudo sed "s/<PROD_HOST>/$PROD_HOST/g" /srv/demi/current/deploy/nginx/demi.conf.example | sudo tee /etc/nginx/sites-available/demi.conf >/dev/null
sudo ln -sfn /etc/nginx/sites-available/demi.conf /etc/nginx/sites-enabled/demi.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

ตัวอย่าง nginx กำหนด access log แบบ `demi_redacted` สำหรับทั้ง HTTP redirect และ HTTPS โดยเก็บ IP, เวลา, path, method, status, ขนาด response, เวลา proxy และ user agent แต่ไม่บันทึก query string, fragment หรือ `Referer`; ห้ามเปลี่ยน `$uri` เป็น `$request`, `$request_uri` หรือ `$args` เพราะ LIFF อาจพก `liff.state` ใน query ได้ หลังติดตั้งให้ตรวจว่า `/etc/nginx/conf.d/demi-log-format.conf` ถูกโหลดใน `http` context และสุ่มตรวจ access log ด้วย URL สังเคราะห์ที่มี `liff.state` ว่าไม่มีค่า query อยู่ใน log

ขนาด body ที่อนุญาตตรงกับ validator ในโค้ด (อ้างอิงอยู่ใน comment ของไฟล์และ `deploy/deploy-artifacts.test.mjs`) เปลี่ยน validator เมื่อไหร่ต้องแก้ไฟล์นี้ตามด้วย

### 1.10 PM2 (ให้รันในฐานะผู้ใช้ `demi` และเริ่มเองหลัง reboot)

```sh
sudo -u demi -H pm2 start /srv/demi/current/deploy/pm2/ecosystem.config.cjs
sudo env PATH="$PATH:/usr/bin" pm2 startup systemd -u demi --hp /srv/demi
sudo -u demi -H pm2 save
sudo -u demi -H pm2 install pm2-logrotate
sudo -u demi -H pm2 set pm2-logrotate:max_size 50M
sudo -u demi -H pm2 set pm2-logrotate:retain 14
sudo -u demi -H pm2 set pm2-logrotate:compress true
```

เหตุผลของค่าใน `ecosystem.config.cjs`:
- **1 instance, fork mode**: ถ้ามีหลาย process แต่ละตัวจะสร้าง Server Action encryption key และ action ID ของตัวเอง ฟอร์มที่ process หนึ่ง render จะใช้กับอีก process ไม่ได้ ถ้าจะรันหลายตัวต้องมี `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`, `deploymentId` และ cache ที่ใช้ร่วมกัน ซึ่ง MVP ยังไม่มี
- **`kill_timeout: 30000`**: LINE reactive reply และ Rich Menu reconciliation รันใน `after()` และไม่มี durable retry Next.js จะรัน callback ที่ค้างให้เสร็จเมื่อได้ SIGINT/SIGTERM ถ้ามีเวลา drain แต่ค่า default ของ PM2 ให้แค่ 1.6 วินาทีแล้ว SIGKILL
- secret **ไม่**ผ่าน env ของ PM2 (ไม่ไปอยู่ใน `~/.pm2/dump.pm2`) Node โหลดเองด้วย `--env-file=/etc/demi/demi.env` และถ้าไม่มีไฟล์ process จะไม่ start

log: `/var/log/demi/app-out.log` และ `app-error.log` (pm2-logrotate หมุนให้), log ของ nginx หมุนโดย logrotate ของระบบ, log ของ scheduler อยู่ใน journald (`journalctl -u demi-scheduler.service`)

### 1.11 Scheduler timer

```sh
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-scheduler.service /srv/demi/current/deploy/systemd/demi-scheduler.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now demi-scheduler.timer
systemctl list-timers demi-scheduler.timer
```

timer ยิงทุก 1 นาที (`OnCalendar=*-*-* *:*:00`, `AccuracySec=1s`) (`Persistent=true` จะรันรอบที่พลาดหนึ่งครั้งหลังเครื่องกลับมา) ตัว tick เองจะข้ามถ้า tick อื่นถือ lock อยู่ หรือ tick ล่าสุดจบไม่ถึง 60 วินาที `/api/internal/*` ถูก nginx ตอบ 404 เสมอ timer จึงเรียก `127.0.0.1:3000` ตรง

บน self-hosted Node process ค่า route `maxDuration=300` เป็น metadata ของ deployment platform ไม่ใช่ตัวตัด request ของ systemd/PM2 เอง; tick จึงมี Prisma transaction timeout 290 วินาที, CLI timeout 320 วินาที และ systemd `TimeoutStartSec=330` เป็นขอบเขตแยกกัน ห้ามเพิ่มเวลาใดเวลาหนึ่งโดยไม่ทบทวนลำดับ deadline ทั้งชุด

ตรวจ readiness ของ scheduler (บน VPS เท่านั้น):

```sh
sudo -u demi -H node --env-file=/etc/demi/demi.env -e 'fetch("http://127.0.0.1:3000/api/internal/scheduler/readiness",{headers:{authorization:`Bearer ${process.env.DEMI_SCHEDULER_SECRET}`}}).then(async(r)=>console.log(r.status,await r.text()))'
journalctl -u demi-scheduler.service -n 20 --no-pager
```

ผลปกติต้องเป็น HTTP `200` และ JSON มี `healthy: true`; `lastTickAgeSeconds` ต้องอยู่ระหว่าง 0–600 วินาที และ `lastTickStatus=COMPLETED` หรือ `DEFERRED` ชั่วคราวตามเกณฑ์ด้านล่าง; `healthy: false` ตอบ HTTP `503` แม้ endpoint ยังส่ง aggregate queue counts/age ได้ การข้าม `LOCK_BUSY` และ `TOO_SOON` เป็นผลปกติของ tick; `FAILED`, `DEFERRED`, `NOT_STARTED`, `INVALID_RESPONSE`, `HTTP_ERROR` หรือ `UNREACHABLE` ทำให้ systemd unit ล้มเหลวและต้องตรวจ log ห้ามสรุปว่า health ผ่านจาก HTTP 200 ของ tick เพียงอย่างเดียว

`OK`/`COMPLETED` ยืนยันว่าแต่ละ bounded step จบและผล delivery ถูกบันทึกตาม service contract ไม่ได้ยืนยันว่า LINE ยอมรับทุกข้อความ ตรวจ aggregate `providerAccepted`, `retryScheduled`, `suppressed`, `permanentFailure` และ `unknownOutcome` ใน log; triage `permanentFailure`/`unknownOutcome` ที่ยังไม่อธิบาย และติดตาม retry/backlog จนคลี่คลาย

แต่ละ tick สลับ medication → appointment ครั้งละไม่เกิน 5 claims แล้ววนต่อเมื่อ query ยืนยันว่ายังมี due work; queue ว่างออกจาก rotation ทันที จำกัด 80 batches / 400 claims ต่อ queue (รวม 800), materialize ยาสูงสุด 400 occurrences และ provider in-flight รวม 1 request จึงยังใช้ connection ของ scheduler สูงสุด 2 จาก pool 5 เดิม ไม่ต้องเพิ่ม pool ขณะ request เดิมยังทำงาน timer จะไม่สร้าง service ซ้อน และ advisory lock ป้องกัน caller อื่นอีกชั้น

หยุดเริ่ม claim/dispatch ที่ 180 วินาที รอ attempt ที่เริ่มแล้วบันทึกผลก่อนตอบกลับ; lease ของงานที่ยังไม่ได้ dispatch ถูกคืนพร้อมย้อน reservation ที่ยังไม่ได้ใช้ ไม่ทิ้ง promise ทำงานเบื้องหลัง LINE timeout ยังเป็น 8 วินาที; DB latency/connection contention ต้องวัดรวมในเวลาแต่ละรายการและตรวจ headroom ก่อน transaction 290 วินาทีตาม T-16 ห้ามอ้างว่า transaction timeout เป็นตัว cancel งานทุกอย่างใน callback

`remainingDue` เป็นจำนวน due rows ที่ claim ได้ ณ จบ batch (snapshot ไม่รวม active lease ของ worker อื่นหรืองานที่ยังไม่ materialize); ไม่บวกรวมข้ามรอบ batch พอดีเต็มแต่เหลือ 0 ถือว่าจบได้ `DEFERRED/BATCH_LIMIT` หมายถึงชนเพดาน 80 batches ขณะยังมีงาน; `DEFERRED/EXECUTION_BUDGET` หมายถึงหยุดเพราะเวลา ทั้งคู่ยังทำให้ CLI exit 1 เพื่อให้เห็น unfinished work

readiness อาจยัง healthy ในช่วง defer สั้น ๆ หาก last fully completed tick อายุไม่เกิน 600 วินาที โดยต้องไม่มี due ยาอายุ ≥300 วินาที, due appointment อายุ ≥600 วินาที, `deliveryWindowExpiredLast10Minutes` หรือ `terminalDeliveryFailuresLast10Minutes` มากกว่า 0 สถานะ `FAILED` ทำให้ unhealthy ทันที lastTickCompletedAt ไม่เลื่อนเมื่อ defer/fail; จึงไม่ซ่อน persistent saturation การเกิด 503 จาก buffer ของ burst เริ่มลดลงเป็นสัญญาณ capacity ให้ตรวจ ไม่ใช่หลักฐานว่าข้อความหาย

ติดตาม snapshots ทุกนาที: `pending`, `oldestPendingAgeSeconds`, `oldestDueAgeSeconds`, `remainingDue`, claimed/accepted/retry/expired และ duration ต่อ queue เปรียบเทียบ trend อย่างน้อย 3 ticks; due backlog ที่ไม่ลดหรือ queue ไม่มี claims ทั้งที่มี eligible work ให้ตรวจทันที งานหมดหน้าต่างแยกนับ `deliveryWindowExpired` จาก suppression สาเหตุอื่น ถ้า queue มี progress แต่ backlog โตต่อเนื่อง ให้ operator หยุด external scheduler trigger หรือปรับ capacity ของ worker ตาม topology แล้วตรวจงานที่ค้างก่อนเริ่มใหม่; ไม่ replay ข้อความที่หมดเวลา ขอบเขตที่รองรับอยู่ใน [แบบจำลอง capacity](#แบบจำลอง-capacity-ของ-scheduler) ด้านล่าง

#### แบบจำลอง capacity ของ scheduler

ตัวเลขชุดนี้มาจากการจำลอง ไม่ใช่ผลวัดจาก LINE หรือ production และไม่ได้พิสูจน์ว่าข้อความถึงเครื่องผู้รับ

ให้ L เป็นเวลารวมต่อรายการเป็นวินาที (LINE + ฐานข้อมูล + บันทึกผล) หนึ่ง tick ทำได้ประมาณ `min(800, floor(180 / L))` รายการ แบ่งกันระหว่างสอง queue ขณะที่ทั้งสองยังมีงาน

| งานที่ถึงเวลาพร้อมกันในแต่ละ queue | L ≈ 0.15 วินาที: เวลาทำงาน | L = 0.4 วินาที: เวลาทำงาน | L = 1.2 วินาที: จำนวน tick / รอครั้งแรกนานสุด |
| --- | --- | --- | --- |
| 10 + 10 | 3 วินาที | 8 วินาที | 1 / 82.8 วินาที |
| 50 + 50 | 15 วินาที | 40 วินาที | 1 / 178.8 วินาที |
| 100 + 100 | 30 วินาที | 80 วินาที | 2 / 358.8 วินาที |
| 200 + 200 | 60 วินาที | 160 วินาที | 3 / 658.8 วินาที |

- **ขอบเขตที่รองรับตามแบบจำลอง:** เตือนยา 200 รายการและนัดหมาย 200 รายการที่ถึงเวลาพร้อมกัน, L ไม่เกิน 1.2 วินาที, ไม่มีงานใหม่เข้าต่อเนื่อง, LINE ไม่ล้มเหลวต่อเนื่อง, scheduler ไม่หยุดนาน และ timer ทำงานทุกนาที เตือนยาครั้งแรกรายการสุดท้ายเริ่มที่ 658.8 วินาที ซึ่งยังไม่เกิน 15 นาที
- **กรณีเลวร้าย:** ถ้า LINE ใช้ 8 วินาทีต่อรายการ เตือนยาส่งครั้งแรกทันเพียง 49 จาก 200 รายการ ที่เหลือหมดเวลา นัดหมายทั้ง 200 รายการยังส่งได้ในที่สุด tick นานสุด 187.45 วินาที
- **เมื่อค่าจริงเกินขอบเขต:** ลดจำนวนผู้รับที่ถึงเวลาพร้อมกันให้อยู่ในค่าที่วัดได้ ตรวจที่ตั้งและ query ของฐานข้อมูล LINE และ quota แล้ววัด L ซ้ำตามขั้นตอนด้านล่าง ห้ามเพิ่มจำนวน request พร้อมกันโดยไม่ทบทวน connection pool และ lease ห้ามขยายเวลา 15 นาที และห้ามส่งเตือนยาที่หมดเวลาแล้วซ้ำ

คำนวณแบบจำลองซ้ำได้ด้วยคำสั่งนี้บนเครื่องพัฒนา:

```sh
npm run test -- src/modules/notification-scheduler/services/notification-scheduler-capacity.test.ts
```

#### วัด L จริง (T-16)

ไม่ทดสอบด้วยการส่ง 200 + 200 รายการพร้อมกัน เพราะเตือนยาของคนเดียวกันในนาทีเดียวกันรวมเป็นข้อความเดียว ([ADR-0038](../adr/0038-grouped-medication-reminders.md)) และ LINE หนึ่งบัญชีเชื่อมกับบัญชี DEMI ได้บัญชีเดียว จึงต้องใช้ผู้ทดสอบ 200 คน ให้วัดเวลาต่อข้อความจากการส่งจริงแล้วเทียบกับแบบจำลองแทน จำนวน 200 + 200 ยังเป็นค่าจากการจำลอง ไม่ใช่ค่าที่วัดได้

1. ใช้บัญชีทดสอบที่เชื่อม LINE แล้วและเปิดรับการแจ้งเตือนไม่กี่บัญชี ตั้งเตือนยาของทุกบัญชีเป็นเวลาเดียวกัน และสร้างนัดหมายหลายรายการในนาทีก่อนหน้านั้น เพื่อให้หนึ่ง tick มี**อย่างน้อย 10 ข้อความ** เช่น 5 บัญชี ได้เตือนยา 5 ข้อความและนัดหมายอีก 5 ข้อความ
2. อ่าน log ของ tick นั้น

   ```sh
   journalctl -u demi-scheduler.service -o cat --since '-15 min' | grep 'scheduler_tick {"outcome":"OK"'
   ```

3. จำนวนข้อความที่ส่ง N = `steps.medicationDrain.counts.providerAccepted` + `steps.appointmentDrain.counts.providerAccepted` ใช้เฉพาะ tick ที่ `claimed` รวมเท่ากับ N, ที่ `suppressed`, `retryScheduled`, `permanentFailure`, `unknownOutcome` และ `quotaExhausted` เป็น 0 ทั้งสอง queue และที่ `lineQuotaSnapshot` เป็น `SKIPPED_FRESH` เพราะ `REFRESHED` มีการเรียก LINE เพิ่มอีกสองครั้ง
4. L (วินาที) = `durationMs` ÷ 1000 ÷ N วัดอย่างน้อย 3 tick และใช้ค่าที่สูงที่สุด **ผ่านเมื่อ L ไม่เกิน 1.2 วินาที**

`durationMs` รวมเวลาคงที่ของ tick เช่น การเตรียมงานและการลบข้อมูลเก่า tick ที่มีเพียง 1–2 ข้อความจึงได้ L สูงเกินจริงและใช้ตัดสินว่าไม่ผ่านไม่ได้ ที่ 10 ข้อความ เวลาคงที่เหลือหนึ่งในสิบต่อข้อความ ดูขนาดของเวลาคงที่ได้จาก `durationMs` ของ tick ที่ไม่มีงาน

หลังเปิดใช้ ให้ติดตาม `deliveryWindowExpired`, `oldestDueAgeSeconds` และ readiness ทุกวันในช่วงสัปดาห์แรก ๆ เพราะจำนวนผู้รับจริงเพิ่มขึ้นทีละน้อย ความผิดปกติระหว่างนั้นแจ้งทางอีเมลตาม §1.12 (T-32)

release นี้เปลี่ยน timer artifact: ขณะ timer หยุดและ service เดิมจบแล้ว ต้องติดตั้งไฟล์ `.service`/`.timer` จาก release ใหม่ตาม §1.11 แล้ว `daemon-reload` ก่อนเปิด timer; rollback ต้องใช้ unit ของ release ที่ย้อนกลับด้วย การสลับ symlink อย่างเดียวไม่อัปเดต `/etc/systemd/system`

### 1.12 แจ้งเตือนผู้ดูแลทางอีเมล (ต้องติดตั้ง)

timer `demi-ops-alert.timer` ตรวจทุก 5 นาที (วินาทีที่ 30 เพื่อไม่ชนรอบ tick) แล้วส่งอีเมลเมื่อมีเรื่องต้องแก้ ไม่ส่งผ่าน LINE เพราะถ้า LINE ขัดข้องหรือ quota หมด การแจ้งเตือนจะเงียบไปด้วย เตือนยาที่ช้าเกิน 15 นาทีจะไม่ถูกส่งอีก จึงต้องรู้ทันทีเมื่อ scheduler หยุด

> **ข้อจำกัด:** ถ้า VPS หรือเครือข่ายของ VPS ล่มทั้งหมด อีเมลนี้ส่งไม่ได้ กรณีนั้นใช้ uptime monitor ภายนอกตาม [T-05](RELEASE_GATE.md) ซึ่งต้องแจ้งเตือนทางอีเมลด้วย

| หัวข้อ | ผิดปกติเมื่อ | ส่งเมื่อ |
| --- | --- | --- |
| `app` | `/api/health` ไม่ได้ HTTP 200 หรือเรียกไม่ถึง | ครั้งแรกที่ผิดปกติ (`ALERT`) ทุก 6 ชั่วโมงที่ยังผิดปกติ (`REMINDER`) และเมื่อกลับมาปกติ (`RECOVERED`) |
| `scheduler` | `/api/internal/scheduler/readiness` ไม่ได้ HTTP 200 พร้อม `healthy: true` หรือเรียกไม่ถึง | เหมือน `app` |
| `events` | `app-error.log` มี `demi.unexpected_error`, `demi.global_rate_limit_exhausted` หรือ `supabase_auth_rate_limited` ใหม่ | ทันทีเมื่อพบครั้งแรก จากนั้นสรุปจำนวนไม่เกินชั่วโมงละหนึ่งฉบับ |

- `app` และ `scheduler` ตรวจซ้ำอีกครั้งหลัง 60 วินาทีก่อนแจ้ง `pm2 reload` ตามปกติจึงไม่ทำให้มีอีเมล ถ้าเรียกแอปไม่ถึง จะส่งเฉพาะอีเมลของ `app`
- รอบแรกหลังติดตั้งเริ่มอ่าน log จากท้ายไฟล์ บรรทัดที่เขียนหลังรอบตรวจล่าสุดแล้วถูกหมุนไปก่อนรอบถัดไปจะไม่ถูกนับ
- ถ้าส่งไม่สำเร็จ unit จะล้มเหลว (exit 1) และรอบถัดไปจะลองส่งใหม่ ถ้าส่งสำเร็จ unit จะ exit 0 แม้ระบบยังผิดปกติ
- อีเมลและ journal มีเฉพาะชื่อหัวข้อ เวลา HTTP status และจำนวน ไม่มีข้อความใน log, secret หรือข้อมูลที่ระบุตัวบุคคล

**1. บัญชี SMTP** ใช้บัญชีที่ส่งอีเมลได้อย่างเดียวและไม่ใช้ร่วมกับงานอื่น

```sh
sudo install -m 0640 -o root -g demi /dev/null /etc/demi/ops-alert.curlrc
sudoedit /etc/demi/ops-alert.curlrc
```

```text
url = "smtp://<SMTP_HOST>:587"
ssl-reqd
user = "<SMTP_USER>:<SMTP_PASSWORD>"
mail-from = "<ALERT_FROM>"
mail-rcpt = "<ALERT_TO>"
```

ผู้รับหลายคนให้เพิ่มบรรทัด `mail-rcpt` คนละบรรทัด ถ้าผู้ให้บริการใช้พอร์ต 465 ให้ใช้ `smtps://<SMTP_HOST>:465` ห้ามปิดการตรวจ certificate

**2. ที่อยู่ผู้ส่งในหัวอีเมล** ค่านี้ไม่ใช่ secret และต้องตรงกับ `mail-from` เก็บแยกจาก `demi.env` เพราะแอปไม่ได้ใช้

```sh
sudo install -m 0640 -o root -g demi /dev/null /etc/demi/ops-alert.env
sudoedit /etc/demi/ops-alert.env   # DEMI_OPS_ALERT_FROM=<ALERT_FROM>
```

**3. ส่งข้อความทดสอบ** ต้องได้ `"outcome":"SENT"` และผู้รับทุกคนได้อีเมล `[DEMI] TEST`

```sh
sudo -u demi -H /usr/bin/node --env-file=/etc/demi/demi.env --env-file=/etc/demi/ops-alert.env /srv/demi/current/scripts/ops-alert.mjs --test
```

ถ้าได้ `SEND_FAILED` ให้ดู `curlExitCode` ใน [รายการ exit code ของ curl](https://curl.se/libcurl/c/libcurl-errors.html) เช่น 6 หรือ 7 คือต่อเซิร์ฟเวอร์ไม่ได้, 26 คืออ่านไฟล์ตั้งค่าไม่ได้, 60 คือ certificate ไม่น่าเชื่อถือ และ 67 คือชื่อผู้ใช้หรือรหัสผ่านผิด

**4. เปิด timer**

```sh
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-ops-alert.service /srv/demi/current/deploy/systemd/demi-ops-alert.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now demi-ops-alert.timer
sudo systemctl start demi-ops-alert.service && journalctl -u demi-ops-alert.service -n 5 --no-pager
```

**ระหว่างปิดปรับปรุงที่วางแผนไว้** ให้หยุด timer ก่อนหยุดแอปหรือ scheduler และเปิดใหม่หลังตรวจว่าระบบปกติแล้ว

```sh
sudo systemctl stop demi-ops-alert.timer
while systemctl is-active --quiet demi-ops-alert.service; do sleep 5; done
# ... ทำงานปิดปรับปรุง ...
sudo systemctl start demi-ops-alert.timer
```

**เมื่อได้รับอีเมล**

| หัวเรื่อง | ตรวจอะไร |
| --- | --- |
| `ALERT app`, `REMINDER app` | `sudo -u demi -H pm2 status` และ `curl -sS http://127.0.0.1:3000/api/health` ถ้าเรียกไม่ถึงให้ดูว่า process หยุดหรือไม่ ถ้าได้ 503 ให้ดู check ที่เป็น `false` ตาม §2.6 ถ้าเพิ่ง deploy ให้ rollback ตาม §3 |
| `ALERT scheduler`, `REMINDER scheduler` | `systemctl list-timers demi-scheduler.timer`, `journalctl -u demi-scheduler.service -n 50 --no-pager` และผล readiness ตาม §1.11 ถ้า `lineQuota.exhaustedSince` ไม่เป็น null ให้ทำตาม [LINE_PRODUCTION_SETUP](./LINE_PRODUCTION_SETUP.md) §8.1 |
| `ALERT events` ที่มี `demi.unexpected_error` | หา event นี้ใน `/var/log/demi/app-error.log` แล้วดู scope ตามคำอธิบายด้านล่าง |
| `ALERT events` ที่มี `demi.global_rate_limit_exhausted` หรือ `supabase_auth_rate_limited` | ผู้ใช้ทุกคนอาจถูกปฏิเสธ ให้ทำตาม [RATE_LIMIT_OPERATIONS](./RATE_LIMIT_OPERATIONS.md) §1.5 |
| `RECOVERED …` | ไม่ต้องแก้ไข ให้บันทึกช่วงเวลาและหาสาเหตุ ถ้าเป็น `scheduler` ให้ตรวจ `deliveryWindowExpired` ใน journal ว่ามีเตือนยาที่ไม่ได้ส่งหรือไม่ |

`demi.unexpected_error` ของ scheduler: ทุก step ที่ `FAILED` (`notification-scheduler.medicationDrain`, `.appointmentDrain`, `.appointmentPurge`, `.medicationPurge`) และความล้มเหลวก่อนเริ่ม step (`notification-scheduler.tick`) จะบันทึก scope, error class, Prisma code, SQLSTATE, ชื่อ constraint และ stack frames เท่านั้น ไม่มีข้อความ error, ค่า query หรือ identifier ของผู้ใช้/binding/นัดหมาย/ยา ความล้มเหลวที่เป็น `ApplicationError` (เช่น `InfrastructureError` เมื่อไม่มีแถว `NotificationSchedulerState`) ไม่ถูกบันทึกโดย reporter นี้ตามการออกแบบ `outboxes.*.lineIneligibleSuppressedLast24Hours` เป็นข้อมูลประกอบเท่านั้นและไม่ทำให้ unhealthy (ดู [LINE_PRODUCTION_SETUP](./LINE_PRODUCTION_SETUP.md) §7.1)

### 1.13 ดูแลข้อมูล session ของบัญชี (ตัวอย่าง)

งานรายวันที่ลด metadata ของ session ที่ถูกยกเลิกเกิน 90 วันและลบ boundary ที่ผู้ให้บริการยืนยันแล้วเกิน 90 วัน ใช้ systemd timer ตัวเดียวต่อ deployment และย้อนกลับไม่ได้ถ้าไม่มี backup repository มีเพียงไฟล์ตัวอย่าง ดูคำสั่ง ผลลัพธ์ และวิธีติดตั้งใน [ACCOUNT_SESSION_MAINTENANCE.md](./ACCOUNT_SESSION_MAINTENANCE.md)

## 2. Deploy (ทุก release)

ลำดับ: build ใน release ใหม่ → migrate deploy → หยุด timer → สลับ symlink → `pm2 startOrReload` (drain 30 วินาที) → ตรวจ → เปิด timer ทุกคำสั่งรันจาก shell ของผู้ดูแล (`sudo`) โดยงานของแอปรันในฐานะ `demi` ผ่าน `sudo -u demi -H` (`-H` ให้ PM2 และ npm ใช้ home `/srv/demi`)

### 2.1 ดึง commit และแตกเป็น release ใหม่

```sh
export SHA='<GIT_SHA>'
export REL="/srv/demi/releases/$SHA"
sudo -u demi -H git -C /srv/demi/repo.git fetch origin '+refs/heads/*:refs/heads/*'
sudo -u demi -H git -C /srv/demi/repo.git cat-file -e "$SHA^{commit}"
sudo -u demi -H mkdir "$REL"
sudo -u demi -H sh -c 'git -C /srv/demi/repo.git archive "$1" | tar -x -C "$2"' sh "$SHA" "$REL"
```

### 2.2 ติดตั้ง dependency และตรวจ env

```sh
sudo -u demi -H sh -c 'cd "$1" && npm ci --include=dev && node_modules/.bin/prisma generate' sh "$REL"
sudo -u demi -H sh -c 'cd "$1" && npm run env:check -- --strict /etc/demi/demi.env' sh "$REL"
```

`env:check` แสดงแค่ชื่อตัวแปรกับสถานะ ไม่แสดงค่า ถ้าเห็น `FAILED` ให้หยุดทันที

### 2.3 Build

```sh
sudo -u demi -H sh -c 'cd "$1" && node --env-file=/etc/demi/demi.env node_modules/next/dist/bin/next build' sh "$REL"
```

ค่า `NEXT_PUBLIC_*` ถูกฝังตอน build ถ้าเปลี่ยนค่าเหล่านี้ต้องสร้าง release ใหม่

### 2.4 Database migration (forward-only)

```sh
sudo -u demi -H sh -c 'cd "$1" && node --env-file=/etc/demi/demi.env node_modules/prisma/build/index.js migrate status' sh "$REL"
sudo -u demi -H sh -c 'cd "$1" && node --env-file=/etc/demi/demi.env node_modules/prisma/build/index.js migrate deploy' sh "$REL"
```

migration รันก่อนสลับ app ระหว่างนั้น release เก่ายังทำงานบน schema ใหม่ release ต้องเป็นแบบ expand-only (เพิ่มได้ ห้ามลบหรือเปลี่ยนชื่อสิ่งที่ release เก่าใช้) ถ้า release ไหนมี migration แบบอื่น ให้ประกาศ maintenance และทำตาม `SUPABASE_PRODUCTION.md` §7 (ยืนยัน backup ล่าสุด) ก่อน

### 2.5 สลับ release และ reload

```sh
sudo systemctl stop demi-scheduler.timer
while systemctl is-active --quiet demi-scheduler.service; do sleep 5; done
sudo -u demi -H sh -c 'readlink -f /srv/demi/current > /srv/demi/previous-release || true'
sudo -u demi -H sh -c 'ln -sfn "$1" /srv/demi/current.next && mv -Tf /srv/demi/current.next /srv/demi/current' sh "$REL"
sudo -u demi -H pm2 startOrReload /srv/demi/current/deploy/pm2/ecosystem.config.cjs
sudo -u demi -H pm2 save
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-scheduler.service /srv/demi/current/deploy/systemd/demi-scheduler.timer /srv/demi/current/deploy/systemd/demi-ops-alert.service /srv/demi/current/deploy/systemd/demi-ops-alert.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start demi-scheduler.timer
```

ใน fork mode reload คือหยุดแล้ว start ใหม่ PM2 ส่ง SIGINT แล้วรอได้ถึง 30 วินาทีให้ `after()` ทำงานจนจบ ระหว่างนั้นอาจมีช่วงสั้นๆ ที่ตอบ 502 (Cloudflare จะแสดงหน้า error ของตัวเอง) ควร deploy ช่วงที่มีผู้ใช้น้อย ส่วน timer หยุดไว้เพื่อไม่ให้ tick ที่กำลังรันถูกตัดกลางทาง (ถ้าถูกตัดก็ปลอดภัย เพราะ lock และ lease จะคลายเอง แต่จะเสียรอบนั้นไป)

### 2.6 ตรวจหลัง deploy

`/api/health` ใช้ผลตรวจร่วมกันใน process สูงสุด 10 วินาทีเมื่อพร้อม และ 2 วินาทีเมื่อยังไม่พร้อม

```sh
test "$(sudo readlink -f /proc/$(sudo -u demi -H pm2 pid demi)/cwd)" = "$(readlink -f /srv/demi/current)" && echo "running release OK"
curl -fsS http://127.0.0.1:3000/api/health/live
curl -fsS http://127.0.0.1:3000/api/health
curl -fsS "https://$PROD_HOST/api/health"
```

`/api/health` ต้องได้ `{"status":"ok","checks":{"database":true,"migrations":true,"configuration":true,"identityHashKeys":true,"jitOff":true}}` (ค่าใน checks เป็น boolean ล้วน) ถ้าได้ 503 ให้ดู check ที่เป็น `false` แล้ว rollback (§3) ส่วน `jitOff` เป็นค่าเตือน ไม่ทำให้ได้ 503 และ rollback แอปไม่ช่วย ถ้าได้ `false` ให้หยุดการ deploy ไว้ก่อนแล้วแก้ค่า `jit` ของฐานข้อมูลตาม [SUPABASE_PRODUCTION.md](SUPABASE_PRODUCTION.md) §2 ส่วน uptime monitor ภายนอกให้ใช้ `https://<PROD_HOST>/api/health` ซึ่งตรวจเฉพาะว่าระบบพร้อมใช้งาน (status code) จึงมองไม่เห็นกรณี `jitOff` เป็น `false` เพราะ response ยังเป็น 200 ค่า `jitOff` ต้องตรวจด้วยขั้นตอนนี้ทุกครั้งที่ deploy

`identityHashKeys` เป็น `false` เมื่อ key ของ hash ตัวตนใน env ไม่ตรงกับที่ฐานข้อมูลบันทึกไว้ ให้แก้ `IDENTITY_HASH_SECRET` และ `DEMI_IDENTITY_HASH_WRAP_KEYS` ให้ถูกต้อง ห้ามแก้แถวใน `IdentityHashKeyState` และการ rollback ไม่ช่วย

**ครั้งแรกที่ deploy release ที่มี [ADR-0046](../adr/0046-identity-hash-key-rotation.md)** ฐานข้อมูลยังไม่มีบันทึกนี้ และจะเชื่อ key ที่พบในการเขียนครั้งแรก ให้เข้าสู่ระบบด้วยบัญชีเดิมหนึ่งครั้งทันทีหลัง deploy ถ้าเข้าไม่ได้ทั้งที่รหัสผ่านถูก ให้หยุดแอปและตรวจ `IDENTITY_HASH_SECRET` ก่อนเปิดให้ใช้

หลัง tick รอบถัดไป (timer ทุกนาที; `TOO_SOON` อาจทำให้รออีกหนึ่งรอบหลัง completed) ให้ตรวจ readiness ของ scheduler ตาม §1.11

**หลัง deploy ครั้งแรก** ให้นำเข้าผู้ป่วยสังเคราะห์ 50 คนในไฟล์เดียวที่ `/app/patients/provision` หนึ่งครั้งแล้วจับเวลา ต้องเสร็จภายใน 90 วินาที ซึ่งเป็น `proxy_read_timeout` ของ nginx สำหรับหน้านี้ บันทึกเวลาที่ได้ตาม §6

### 2.7 ล้าง release เก่า (เก็บ 3 ล่าสุด)

```sh
ls -1dt /srv/demi/releases/*/ | tail -n +4 | grep -v -e "$(readlink -f /srv/demi/current)" -e "$(cat /srv/demi/previous-release)" | sudo xargs -r rm -rf
```

## 3. Rollback

ใช้เมื่อ release ใหม่มีปัญหาและ **migration ของ release ใหม่เป็น expand-only** (release เก่าใช้ schema ใหม่ได้):

```sh
sudo systemctl stop demi-scheduler.timer
while systemctl is-active --quiet demi-scheduler.service; do sleep 5; done
sudo -u demi -H sh -c 'ln -sfn "$(cat /srv/demi/previous-release)" /srv/demi/current.next && mv -Tf /srv/demi/current.next /srv/demi/current'
sudo -u demi -H pm2 startOrReload /srv/demi/current/deploy/pm2/ecosystem.config.cjs
sudo -u demi -H pm2 save
sudo install -m 0644 /srv/demi/current/deploy/systemd/demi-scheduler.service /srv/demi/current/deploy/systemd/demi-scheduler.timer /srv/demi/current/deploy/systemd/demi-ops-alert.service /srv/demi/current/deploy/systemd/demi-ops-alert.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start demi-scheduler.timer
curl -fsS http://127.0.0.1:3000/api/health
```

- ไม่มีการ "migrate down" ถ้า schema ใหม่ใช้กับ release เก่าไม่ได้ ทางเดียวคือแก้ไปข้างหน้า (release ใหม่) หรือ restore database (`SUPABASE_PRODUCTION.md` §7) ซึ่งข้อมูลหลังเวลา backup จะหาย ต้องให้ owner ตัดสินใจ
- **หลังหมุน key ของ hash ตัวตนแล้ว (§5.1) ห้าม rollback ไป release ที่เก่ากว่า ADR-0046** เพราะ release เก่าไม่รู้จักตัวแปรใหม่และไม่มีการป้องกัน จะหาบัญชีเดิมไม่พบ สร้างบุคคลซ้ำ และรับ session ที่ถูกยกเลิกกลับเข้ามา
- ถ้า release ที่ rollback มีชุด Rich Menu ต่างกัน ให้ทำ rollback Rich Menu ตาม `LINE_PRODUCTION_SETUP.md` §6.4
- ถ้าตัว nginx หรือ systemd unit เปลี่ยนใน release ให้ติดตั้งไฟล์ของ release ที่ rollback กลับไปด้วย (§1.9, §1.11, §1.12)
- ถ้า release ที่ rollback ไม่มี `scripts/ops-alert.mjs` คำสั่งติดตั้ง unit ข้างต้นจะล้มเหลว ให้ติดตั้งเฉพาะ unit ของ scheduler และรัน `sudo systemctl disable --now demi-ops-alert.timer` ระหว่างนั้นไม่มีอีเมลแจ้งเตือนจาก VPS

## 4. เปลี่ยนค่า env โดยไม่ deploy โค้ด

```sh
sudoedit /etc/demi/demi.env
sudo -u demi -H sh -c 'cd /srv/demi/current && npm run env:check -- --strict /etc/demi/demi.env'
sudo -u demi -H pm2 reload demi
curl -fsS http://127.0.0.1:3000/api/health
```

process อ่าน env file ตอน start เท่านั้น ส่วน timer อ่านใหม่ทุกครั้งที่รัน ค่า `NEXT_PUBLIC_*` ต้อง build ใหม่ (§2)

## 5. Rotate secret

| ตัวแปร | วิธี | ผลระหว่างเปลี่ยน |
| --- | --- | --- |
| `IDENTITY_HASH_SECRET` / `DEMI_IDENTITY_HASH_WRAP_KEYS` | ห้ามแก้หรือลบค่าเดิม: เพิ่มชั้นใหม่ต่อท้ายตาม §5.1 | ต้องหยุดแอปและ timer ระหว่างหมุน; session, LINE และการเข้าสู่ระบบเดิมใช้ต่อได้ ตัวนับ rate-limit ที่ผูกกับเลขบัตรเริ่มใหม่ |
| `DEMI_APP_SIGNING_SECRET` | rotate ได้ทุกเมื่อ: สร้างค่าใหม่ (`openssl rand -hex 32`, ต้องไม่ซ้ำกับ secret อื่นหรือ Supabase key) → §4 | รายการที่เปิดค้างไว้กลับไปเริ่มหน้าแรก, ตัวนับ rate-limit/throttle เริ่มใหม่, พรีวิวนำเข้าผู้ป่วย, การลองส่งรายชื่อเจ้าหน้าที่ซ้ำ หรือคำขอยกเลิกเชื่อม/กู้คืนบัญชีผ่าน LINE ที่ค้างอยู่ต้องเริ่มใหม่; ไม่กระทบข้อมูลผู้ใช้หรือการเข้าสู่ระบบ |
| `DEMI_NATIONAL_ID_KEYS` / `DEMI_NATIONAL_ID_KEY_CURRENT` | ห้ามลบ version เดิมที่ยังมีแถวใช้อยู่: เพิ่ม version ใหม่ (`2:<openssl rand -base64 32>`) ต่อท้าย → ตั้ง `DEMI_NATIONAL_ID_KEY_CURRENT=2` → `env:check --strict` → §4; ลบ version เก่าได้หลังเข้ารหัสแถวเก่าใหม่แล้วเท่านั้น (ขั้นตอนใน ADR-0037) | แถวใหม่ใช้ version ใหม่ แถวเดิมยังถอดด้วย version เดิม; ไม่กระทบการเข้าสู่ระบบ |
| `DEMI_SCHEDULER_SECRET` | สร้างค่าใหม่ → §4 timer กับ app อ่านไฟล์เดียวกัน | tick ที่ยิงระหว่าง reload อาจได้ 404 รอบถัดไปตามทัน |
| `DEMI_HOSPITAL_REPORTING_CURSOR_SECRET` | §4 | cursor แบ่งหน้าเดิมใช้ไม่ได้ ผู้ใช้โหลดรายงานใหม่ |
| `DATABASE_URL` / `DIRECT_URL` (รหัสผ่าน DB) | Supabase → Database → Reset password → แก้ทั้งสองค่า → §4 | ช่วงสั้นๆ ระหว่างเปลี่ยนรหัสจนถึง reload จะต่อ DB ไม่ได้ |
| `SUPABASE_SERVICE_ROLE_KEY` / anon key | สร้าง key ใหม่ใน Supabase API Keys → แก้ค่า → anon/publishable เป็น `NEXT_PUBLIC_*` ต้อง build ใหม่ (§2) → revoke key เก่า | ใช้ทั้งสอง key ได้จนกว่าจะ revoke |
| `DEMI_LINE_MESSAGING_CHANNEL_ACCESS_TOKEN` | ออก long-lived token ใหม่ใน LINE Developers → §4 | token เดิมใช้ได้จนกด revoke |
| `DEMI_LINE_MESSAGING_CHANNEL_SECRET` | Reissue ใน LINE Developers → §4 **ทันที** | webhook ที่เข้ามาก่อน reload จะไม่ผ่านการตรวจลายเซ็น (401) |
| `DEMI_LINE_LOGIN_CHANNEL_SECRET` | Reissue → §4 | remote deauthorization ช่วงนั้นเป็น "unconfirmed" |
| `DEMI_LINE_MINI_APP_*` | ยกเลิกแล้วตาม [ADR-0035](../adr/0035-retire-line-mini-app.md): ลบออกจาก `/etc/demi/demi.env` แล้วรัน `env:check` | — |
| รหัสผ่าน SMTP (`/etc/demi/ops-alert.curlrc`) | สร้างรหัสใหม่ที่ผู้ให้บริการอีเมล → `sudoedit /etc/demi/ops-alert.curlrc` → ส่งข้อความทดสอบด้วย `--test` ตาม §1.12 → ยกเลิกรหัสเก่า; ไม่ต้อง reload แอป | ถ้ารหัสในไฟล์ใช้ไม่ได้ จะไม่มีอีเมลแจ้งเตือนจนกว่าจะแก้ |
| HMAC worker secrets | VPS ไม่ใช้ เพราะ timer เรียก tick ซึ่งทำงานของทั้งสอง queue เอง ถ้าตั้งค่าไว้ ให้เปลี่ยนพร้อมกันกับผู้เรียก drain route แล้วทำ §4 | — |
| Cloudflare Origin certificate | ออกใบใหม่ใน Cloudflare → แทนไฟล์ §1.6 → `sudo nginx -t && sudo systemctl reload nginx` ก่อนใบเดิมหมดอายุ | ไม่มี |

ห้ามใช้ค่าเดียวกันกับสองวัตถุประสงค์ และห้ามนำค่าจาก demo (Vercel / `Demi-dev`) มาใช้

### 5.1 หมุน key ของ hash ตัวตน

เหตุผลและข้อจำกัดอยู่ใน [ADR-0046](../adr/0046-identity-hash-key-rotation.md) คำสั่งนี้เพิ่ม key ใหม่ครอบ hash เดิมทุกแถว ของเดิมจึงต้องอยู่ครบตลอดไป

**ทำเมื่อ** `IDENTITY_HASH_SECRET` หรือ key ชั้นใดรั่วหรือสงสัยว่ารั่ว หรือผู้ที่เคยเห็นค่าพ้นหน้าที่ ถ้าเครื่องหรือไฟล์ env ถูกเข้าถึง ให้จัดการเครื่องให้ปลอดภัยก่อนแล้วจึงหมุน ไม่ต้องหมุนตามรอบเวลา

**ต้องรู้ก่อนเริ่ม**

- **หลังหมุนแล้ว ห้ามกลับไปใช้ release ที่เก่ากว่า ADR-0046** เพราะ release เก่าไม่รู้จักตัวแปรใหม่และไม่มีการป้องกัน ตรวจว่า `/srv/demi/previous-release` ไม่ใช่ release เก่าแบบนั้น
- หลัง commit ย้อนกลับไม่ได้ นอกจาก restore จาก backup
- backup ที่ทำก่อนหมุนต้องใช้กับจำนวนชั้นเดิม ถ้า restore ให้เอา key ที่เพิ่มหลังเวลานั้นออกจาก env ด้วย
- การหมุนป้องกันเฉพาะสำเนาข้อมูลในอนาคต ไฟล์ dump ที่รั่วไปพร้อม key เดิมยังค้นได้ตลอดไป และต้องจัดการเป็นเหตุละเมิดข้อมูลส่วนบุคคล
- ห้ามลบชั้นเก่า และต้องเก็บทุกชั้นไว้ใน password manager ของทีม ถ้าหายหนึ่งชั้น ทุกคนจะเข้าระบบไม่ได้

**ขั้นตอน**

1. ยืนยันว่ามี backup ล่าสุดที่ restore ได้ (`SUPABASE_PRODUCTION.md` §7) และจดจำนวนชั้นที่ใช้อยู่ไว้กับ backup
2. สร้าง key ด้วย `openssl rand -base64 32` แล้วเก็บลง password manager ก่อนใช้
3. หยุด timer และแอป ถ้าติดตั้ง timer ดูแล session ตาม §1.13 ไว้ ให้หยุดด้วย

   ```sh
   sudo systemctl stop demi-ops-alert.timer demi-scheduler.timer
   while systemctl is-active --quiet demi-ops-alert.service || systemctl is-active --quiet demi-scheduler.service; do sleep 5; done
   sudo -u demi -H pm2 stop demi
   ```

4. เพิ่ม key ต่อท้ายหนึ่งตัวเท่านั้น ครั้งแรกคือ `DEMI_IDENTITY_HASH_WRAP_KEYS=2:<key>` ครั้งต่อไปคือ `2:<key เดิม>,3:<key ใหม่>` แล้วตรวจไฟล์

   ```sh
   sudoedit /etc/demi/demi.env
   sudo -u demi -H sh -c 'cd /srv/demi/current && npm run env:check -- --strict /etc/demi/demi.env'
   ```

5. Dry run ไม่แก้ข้อมูล ต้องได้ `"status":"READY"`, `toLayers` มากกว่า `fromLayers` หนึ่งชั้น และจำนวนแถวที่สมเหตุสมผล

   ```sh
   sudo -u demi -H sh -c 'cd /srv/demi/current && /usr/bin/node --env-file=/etc/demi/demi.env scripts/identity-hash-rotate.mjs --dry-run'
   ```

6. หมุนจริง ต้องได้ `"status":"APPLIED"`

   ```sh
   sudo -u demi -H sh -c 'cd /srv/demi/current && /usr/bin/node --env-file=/etc/demi/demi.env scripts/identity-hash-rotate.mjs --apply'
   ```

7. เปิดแอป ตรวจ health แล้วเปิด timer

   ```sh
   sudo -u demi -H pm2 startOrReload /srv/demi/current/deploy/pm2/ecosystem.config.cjs
   curl -fsS http://127.0.0.1:3000/api/health
   sudo systemctl start demi-scheduler.timer demi-ops-alert.timer
   ```

   `identityHashKeys` ต้องเป็น `true` จากนั้นเข้าสู่ระบบด้วยบัญชีเดิมหนึ่งครั้ง

| Exit code | ความหมาย | ทำต่อ |
| --- | --- | --- |
| 0 | `READY`, `APPLIED` หรือ `ALREADY_APPLIED` (ทำไปแล้ว ไม่มีอะไรเปลี่ยน) | ขั้นถัดไป |
| 1 | ตัวเลือกผิด หรือล้มเหลวโดยไม่ทราบสาเหตุ | รัน dry run อีกครั้งก่อนตัดสินใจ |
| 2 | ปฏิเสธเพราะ key, ข้อมูล หรือแอปที่ยังทำงานอยู่ ไม่มีอะไรเปลี่ยน | ทำตามข้อความที่แสดง |

**ถ้า `--apply` ไม่สำเร็จ** ให้รัน dry run ก่อน เพราะการเชื่อมต่ออาจหลุดตอน commit ถ้าได้ `ALREADY_APPLIED` แปลว่าหมุนสำเร็จแล้ว ให้เก็บ key ใหม่ไว้และทำขั้นที่ 7 ถ้าได้ผลอื่นแปลว่าข้อมูลยังเหมือนเดิม ให้เอา key ใหม่ออกจากไฟล์ env แล้วเปิดแอปและ timer ตามเดิม

## 6. หลักฐานที่ต้องบันทึก (ส่งเข้า `RELEASE_GATE.md`)

ทุกครั้งที่ deploy production ให้บันทึก: วันที่, `<GIT_SHA>`, ผล `node --version`, ผล `env:check --strict`, ผล `migrate status` ก่อนและหลัง, ผล `/api/health`, ผล readiness ของ scheduler หลัง tick แรก และผู้ดำเนินการ ห้ามคัดลอกค่า secret หรือข้อมูลผู้ป่วยลงในหลักฐาน
