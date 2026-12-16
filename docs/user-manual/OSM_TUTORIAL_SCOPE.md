# ขอบเขตคู่มือ อสม. T2B.2

ใช้ชื่อหัวข้อในตารางต่อท้าย `osm-` สถานะ FIXTURE_REQUIRED หมายถึงยังต้องเตรียมหรือพิสูจน์ข้อมูลและเส้นทางก่อนเผยแพร่ ไม่ใช่ผลรับรองวิดีโอ

**A** บัญชี อสม. และโรงพยาบาลใช้งานได้ ความสัมพันธ์กับโรงพยาบาลและผู้ป่วยยังมีผล เป็นผู้ดูแลปัจจุบันของผู้ป่วยรายนั้น ทุกกิจกรรมในรอบต้องตรวจโปรแกรม รอบที่ยังเปิด และรายการที่ยังทำได้ในแผนจริง

**B** ผู้รับผิดชอบเฉพาะนัด ต้องมีความสัมพันธ์กับโรงพยาบาลที่ใช้งานได้ เป็นผู้รับผิดชอบนัดปัจจุบัน นัดยังเป็น SCHEDULED และเวลาไม่เกิน 24 ชั่วโมงหลังเวลานัด รวมขอบเขตที่ครบ 24 ชั่วโมงพอดี เปลี่ยนผู้รับผิดชอบหรือยกเลิกนัดแล้วสิทธิ์เดิมสิ้นสุดทันที

การได้รับมอบหมายเฉพาะนัด ไม่ได้หมายความว่าได้รับมอบหมายให้ดูแลผู้ป่วยรายนี้เป็นประจำ

|บท / หัวข้อ|ผู้ใช้และจุดเข้า|สิทธิ์และการทำงาน|เงื่อนไขเพิ่มเติม / หลักฐาน|สถานะ|
|---|---|---|---|---|
|1 workspace-navigation, assigned-patient-search|A พื้นที่ทำงาน → ผู้ป่วยที่รับผิดชอบ|patient:read อ่าน|เฉพาะรายที่มอบหมาย ตรวจเทียบผู้ป่วยอื่นในโรงพยาบาลเดียวกัน ตาม patient-directory-policy|FIXTURE_REQUIRED|
|2 services|A จัดบริการ|program:read อ่าน|รอบแรกเปิดอยู่ ตาม patient-program-policy|SCENARIO_IMPLEMENTED|
|2 patient-baseline|A ข้อมูลผู้ป่วย|อ่านข้อมูลเดิม|ต้องตรวจสิทธิ์และลิงก์ข้อมูลตั้งต้นแยกจากหน้ารายละเอียด|FIXTURE_REQUIRED|
|3 round-vitals-save|A จัดบริการ → ครั้งแรก|program:manage เขียน|รายการสัญญาณชีพ ตาม ADR-0022|SCENARIO_IMPLEMENTED|
|3 round-know-self|A จัดบริการ|program:manage เขียน|ยังไม่มีผลรู้จักตนเอง ตาม ADR-0022|FIXTURE_REQUIRED|
|3 round-pam, round-proms|A จัดบริการ → แบบประเมิน|screening:submit เขียน|ครั้งเดียวต่อแบบต่อโปรแกรม ตรวจ booklet-v1 และกิจกรรมที่เชื่อมกัน ตาม screening-policy|FIXTURE_REQUIRED|
|4 round-floating-chart, round-confidence, round-routine, round-health-choice, round-micro-habit, round-dream, round-my-change|A จัดบริการ → กิจกรรม|program:manage เขียน|ตรวจแผนและผลเดิมของเครื่องมือแต่ละชนิด ตาม ADR-0022|FIXTURE_REQUIRED|
|5 round-repeat-vitals, round-plan-management, round-skip, round-complete, extra-round-open|A จัดบริการ → แผนรอบ|program:manage เขียน|เพิ่มหรือลบเฉพาะรายการที่เข้าเกณฑ์ ข้ามเองต้องเลือกเหตุผล จบรอบแล้วรายการค้างเป็น NOT_DONE_AT_CLOSE ครั้ง 1–6 ดำเนินต่ออัตโนมัติ ครั้ง 7–12 เปิดเพิ่มเอง ตาม ADR-0022|FIXTURE_REQUIRED|
|6 health-plan-view|A แผนสุขภาพ|goal:read อ่าน|มีแผนเดิม ตาม goal-policy|FIXTURE_REQUIRED|
|6 round-plan-review, health-plan-create|A จัดบริการครั้งที่ 2|program:manage และ goal:plan เขียนตามรายการ|แยกการทบทวนจากแผนเดือนแรก ตาม ADR-0022 และ goal-policy|FIXTURE_REQUIRED|
|6 program-followup, health-plan-adjust|A จัดบริการตั้งแต่ครั้งที่ 3|followup:record และ goal:plan เขียนตามรายการ|ตรวจแผนต้นทางและการเชื่อมแผนใหม่กับผลติดตาม ตาม followup-policy และ goal-policy|FIXTURE_REQUIRED|
|7 appointment-list, one-off-visit|A นัดผู้ป่วย หรือ B นัดหมายงาน|appointment:read อ่าน|B เห็นเฉพาะนัดที่เข้าเกณฑ์ ตาม ADR-0023 และ ADR-0027|FIXTURE_REQUIRED|
|7 appointment-accept, appointment-acknowledge, appointment-reschedule-request, appointment-coordination, one-off-visit-accept, one-off-visit-coordination|A หรือ B รายละเอียดนัด|appointment:accept-assignment, appointment:acknowledge, appointment:request-reschedule, appointment:record-coordination เขียน|ตรวจผู้รับผิดชอบและสถานะก่อนทำแต่ละรายการ การขอเลื่อนไม่เปลี่ยนเวลาเอง ตาม appointment-policy และ ADR-0027|FIXTURE_REQUIRED|
|7 home-visit-create|A นัดผู้ป่วย → สร้างนัด|appointment:create เขียน|HOME_VISIT ไม่มีเจ้าหน้าที่ผู้รับผิดชอบ ตรวจการมอบหมายให้ตนเอง ตาม appointment-policy|FIXTURE_REQUIRED|
|8 health-path-review|A จัดบริการ → ทบทวน|program:manage เขียน|เฉพาะทบทวนเมื่อแผนกำหนด ตาม ADR-0022|FIXTURE_REQUIRED|
|8 program-report, round-history|A โปรแกรมผู้ป่วย|อ่านรายบุคคล|ตรวจสิทธิ์รายงานแยกจาก program:read ตาม program-report-policy และ patient-program-policy|FIXTURE_REQUIRED|

## ข้อยกเว้น

- ผู้ป่วยในโรงพยาบาลเดียวกันที่ไม่ได้มอบหมาย การมอบหมายสิ้นสุด หรือความสัมพันธ์โรงพยาบาลไม่ใช้งาน ไม่ให้สิทธิ์ A ดู program-report-policy.test.ts และ patient-directory-policy.ts
- B ไม่ให้สิทธิ์ค้นผู้ป่วย ดูประวัติ โปรแกรม ประเมิน วางแผน ติดตาม หรือเปิดนัดอื่น การขยายสิทธิ์ทางคลินิก SR-B2 เป็น REQUIREMENT_BLOCKED ดู patient-core-flow.integration.test.ts
- การแนบไฟล์และภาพเป็น PROVIDER_REQUIRED จนกว่าจะมีพื้นที่เก็บข้อมูลแยก ห้ามข้ามหลักฐานบังคับ
- การส่ง HEALTH_PATH ครั้งแรกแยกต่างหากเป็น NOT_APPLICABLE เช่นเดียวกับการจัดกลุ่ม นำเข้ารายชื่อ มอบหมายผู้ดูแล และรายงานทั้งโรงพยาบาล ดู ADR-0022, ADR-0026 และ patient-classification-policy
- การสร้างข้อมูลตั้งต้น เปิดโปรแกรม Achieve Score Final Assessment และจบโปรแกรมยังต้องตรวจเงื่อนไขรายคำสั่ง (FIXTURE_REQUIRED) สิทธิ์ program:manage เพียงอย่างเดียวไม่ยืนยันว่าทำได้ทุกคำสั่ง
