# LINE Rich Menu · Concept D

Phase VI.1–VI.3 ใช้ [ภาพ SVG ต้นฉบับของ DEMI](../../design/visual-identity.md) ใน Rich Menu ครบ 18 แบบ เก็บภาพก่อนแก้ไขจาก PNG ใน `a59ec1dd612f8f64e30c2a7422741d39283b8ca5` ซึ่งเป็น HEAD ก่อนเริ่มงาน

## ภาพสำหรับตรวจทาน

| รายการ | ภาพ |
| --- | --- |
| ภาพ SVG ทั้ง 11 แบบที่ 128 และ 32 px | [Artwork contact sheet](artwork-contact.png) |
| ภาพก่อนและหลังครบ 18 แบบ ข้างซ้ายคือ baseline ข้างขวาคือ Concept D | [320 px](rich-menu-before-after-320.png) · [430 px](rich-menu-before-after-430.png) |
| ภาพใหม่ครบ 18 แบบ แสดงตามความกว้างจริง | [320 px](rich-menu-contact-320.png) · [360 px](rich-menu-contact-360.png) · [390 px](rich-menu-contact-390.png) · [430 px](rich-menu-contact-430.png) |
| กรอบพื้นที่กดจาก layout โดยสีเขียวคืองานหลัก สีครามคือแถบจัดการบัญชี | [ทั้ง 18 แบบ](rich-menu-tap-areas-390.png) · [ผู้ป่วยแบบแน่นที่สุด](tap-areas-patient_patient_osm_hospital.png) · [บัญชีที่ยังไม่มีเมนู](tap-areas-linked_ineligible.png) |
| ตัวอย่างขนาดเต็ม 2500 × 1686 | [ผู้ป่วย](../../../public/line/rich-menus/patient_direct.png) · [อสม.](../../../public/line/rich-menus/osm_direct.png) · [โรงพยาบาล](../../../public/line/rich-menus/hospital_direct.png) · [ตัวเลือกสามบทบาท](../../../public/line/rich-menus/chooser_patient_osm_hospital.png) · [ผู้ป่วยแบบแน่นที่สุด](../../../public/line/rich-menus/patient_patient_osm_hospital.png) |
| สระ วรรณยุกต์ และป้ายจาก catalog ด้วยฟอนต์ที่ bundle ไว้ | [Thai glyph samples](thai-glyph-samples.png) |

ตรวจภาพเรนเดอร์ครบทั้ง 18 แบบ โดยเน้นจอ 320 px และกริดผู้ป่วยที่มี 8 การ์ดกับหนึ่งแถบจัดการบัญชี ปฏิทินสองแบบแยกกันด้วยเครื่องหมายถูกและแถบรายการ งาน อสม. แยกทะเบียนผู้ป่วย บ้านพร้อมบันทึกการจัดบริการ และกระดานงานออกจากกัน ชุดแรกมีช่องว่างระหว่างภาพกับป้ายมากเกินไปในการ์ดใหญ่ จึงขยับภาพลงมา เพิ่มความชัดของเส้นขอบ และจัดคำว่า “โรงพยาบาล” ไว้บนบรรทัดเดียวเมื่อจำเป็นต้องตัดบรรทัด ภาพขนาดเต็มแสดงวรรณยุกต์และสระบนล่างครบ สีป้ายงานหลักมี contrast อย่างน้อย 14.18:1 กับพื้นการ์ดตามค่าพาเลต หัวเรื่องย่อยบนสีเขียวเข้มมี contrast 10.17:1

พื้นที่สถานะใช้ตัวอักษรบนพื้น canvas และมีพื้นที่กดเฉพาะแถบจัดการบัญชี ผลตรวจมาจาก PNG ออฟไลน์ การแสดงผลและการกดบน LINE จริงยังต้องยืนยันบนอุปกรณ์

## ขนาดไฟล์

PNG ทุกไฟล์มีขนาด 2500 × 1686 พิกเซล ถอดรหัสได้ ทึบทั้งภาพ และอยู่ต่ำกว่า 1 MiB รวมจาก **8,640,912** เหลือ **2,641,919 ไบต์** หรือลดลง **69.43%**

| ไฟล์ | ก่อน (ไบต์) | หลัง (ไบต์) |
| --- | ---: | ---: |
| `chooser_osm_hospital.png` | 584739 | 136013 |
| `chooser_patient_hospital.png` | 596461 | 138441 |
| `chooser_patient_osm.png` | 567812 | 133119 |
| `chooser_patient_osm_hospital.png` | 502041 | 152668 |
| `hospital_direct.png` | 340215 | 95155 |
| `hospital_osm_hospital.png` | 580159 | 130185 |
| `hospital_patient_hospital.png` | 593612 | 133388 |
| `hospital_patient_osm_hospital.png` | 497038 | 147203 |
| `linked_ineligible.png` | 73386 | 73118 |
| `osm_direct.png` | 513262 | 138093 |
| `osm_osm_hospital.png` | 382364 | 144244 |
| `osm_patient_osm.png` | 378275 | 146289 |
| `osm_patient_osm_hospital.png` | 455253 | 167329 |
| `patient_direct.png` | 495523 | 185616 |
| `patient_patient_hospital.png` | 570449 | 206442 |
| `patient_patient_osm.png` | 564451 | 200801 |
| `patient_patient_osm_hospital.png` | 641338 | 223710 |
| `unlinked.png` | 304534 | 90105 |

## สร้างซ้ำและตรวจสอบ

บน Windows ใช้ Node 24.22.1 และ dependencies จาก lockfile

```powershell
npm run line:rich-menu:assets
npm run line:rich-menu:assets -- --check
npm run line:rich-menu:assets -- --check --asset-file patient_direct.png
npm run line:rich-menu:previews
npm run test -- src/lib/artwork src/modules/line scripts/line-rich-menu-uris.test.mjs
```

หากต้องสร้างภาพเทียบใหม่ ให้แตกชุด baseline จาก Git ลงโฟลเดอร์ชั่วคราว และส่งตำแหน่ง `public/line/rich-menus` ของ baseline ให้ `npm run line:rich-menu:previews -- --before <baseline-menu-directory>` ตัวเลือก `--output` ใช้กำหนดตำแหน่งหลักฐานใหม่ และ `--input` ใช้ทดสอบชุด PNG อื่น รูปใน `docs/line/rich-menu-previews/` เป็นหลักฐานย้อนหลัง

บน Linux ให้ใช้ lockfile เดียวกันและสร้างด้วย `npm run line:rich-menu:assets -- --output <linux-output>` จากนั้นรันซ้ำด้วย `--check --output <linux-output>` แล้วคำนวณ SHA-256 จากไฟล์ผลลัพธ์จริงตาม [fixture workflow](../../../src/modules/line/rich-menu/fixtures/README.md) ใช้ค่าของแต่ละแพลตฟอร์มกับ native runtime ของแพลตฟอร์มนั้น

เปรียบเทียบสัญญาเมนูเดิมและใหม่ครบ 18 variants และ 79 พื้นที่กด โดย serialize `{ menu, layout, payload }` จาก catalog, layout และ provider payload builder ด้วย ID จำลองของ Account และ Workspace LIFF ได้ SHA-256 ตรงกันที่ `74cf6929083d6febf38f357de53f2a4e78143b586bca43c8ef66a878d7b7144f` ชื่อ provider manifest เปลี่ยนทั้ง 18 แบบตาม digest ของภาพ และ alias คงเดิม ผลทดสอบ mocked provider ครอบคลุมการรันซ้ำ การตรวจภาพที่อ่านกลับ และการทำงานต่อเมื่ออัปโหลดขาดช่วง

## Phase VI.4 · ข้อกำหนดก่อน rollout

1. เมื่อ owner อนุมัติ rollout ให้สำรวจ Rich Menu IDs ที่ใช้อยู่ เก็บ alias → ID, default ID และรายการ binding เดิมที่ต้องใช้สำหรับการกู้คืน กำหนด rollback mapping และผู้มีอำนาจสั่งหยุด
2. เตรียมเมนูรูปเวอร์ชันใหม่และตรวจ payload กับภาพที่อ่านกลับจาก provider ให้ครบก่อนเปลี่ยน alias หรือ default menu ดำเนินการเปลี่ยนเป้าหมายแบบควบคุมและบันทึกผลที่ตรวจได้ในแต่ละขั้น
3. Reconcile เมนูที่ผูกกับผู้ใช้และตรวจตัวแทนแต่ละบทบาท รวมผู้ใช้หลายบทบาท บัญชีที่ยังไม่ได้เชื่อม และบัญชีที่ยังไม่มีสิทธิ์ใช้เมนู ตรวจการสลับบทบาทและ LIFF บนอุปกรณ์จริง
4. หากสำเร็จเพียงบางส่วน ให้หยุดการเปลี่ยนเพิ่มเติม เทียบสถานะจริงกับ snapshot และเลือก resume แบบ idempotent หรือคืน alias/default และ assignment ไปยัง ID เดิมตามแผน เก็บเมนูเก่าไว้จนตรวจผลและปิดช่วง rollback แล้ว

ขั้นตอนนี้เป็นข้อกำหนดสำหรับงานในอนาคต ดู [คู่มือ LINE Production Setup](../../operations/LINE_PRODUCTION_SETUP.md) งาน VI.1–VI.3 ใช้ไฟล์ในเครื่องและ provider จำลอง
