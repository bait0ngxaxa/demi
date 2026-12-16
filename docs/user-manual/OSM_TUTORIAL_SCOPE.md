# ขอบเขตคู่มือ อสม. T2B.2

สถานะ FIXTURE_REQUIRED หมายถึงยังต้องเตรียมหรือพิสูจน์ข้อมูลและเส้นทางก่อนเผยแพร่ ไม่ใช่ผลรับรองวิดีโอ

**A** บัญชี อสม. และโรงพยาบาลใช้งานได้ ความสัมพันธ์กับโรงพยาบาลและผู้ป่วยยังมีผล เป็นผู้ดูแลปัจจุบันของผู้ป่วยรายนั้น ทุกกิจกรรมในรอบต้องตรวจโปรแกรม รอบที่ยังเปิด และรายการที่ยังทำได้ในแผนจริง

**B** ผู้รับผิดชอบเฉพาะนัด ต้องมีความสัมพันธ์กับโรงพยาบาลที่ใช้งานได้ เป็นผู้รับผิดชอบนัดปัจจุบัน นัดยังเป็น SCHEDULED และเวลาไม่เกิน 24 ชั่วโมงหลังเวลานัด รวมขอบเขตที่ครบ 24 ชั่วโมงพอดี เปลี่ยนผู้รับผิดชอบหรือยกเลิกนัดแล้วสิทธิ์เดิมสิ้นสุดทันที

การได้รับมอบหมายเฉพาะนัด ไม่ได้หมายความว่าได้รับมอบหมายให้ดูแลผู้ป่วยรายนี้เป็นประจำ

## สิทธิ์และหลักฐาน

ชื่อย่อในตารางอ้างถึงนโยบายและบริการใน src/modules และข้อกำหนดที่ยอมรับแล้ว การตรวจแบบฟอร์มเพียงอย่างเดียวไม่ยืนยันสิทธิ์

- D ใช้ patient-directory-policy และ patient-directory-query-service จำกัดรายชื่อด้วยผู้รับผิดชอบปัจจุบันและโรงพยาบาลที่ใช้งาน ตรวจด้วย patient-osm-assignment.integration.test.ts และการค้นหาชื่อซ้ำในข้อมูลสมมติ
- B0 ใช้ patient-baseline-policy และ patient-baseline.integration.test.ts การสร้างต้องยังไม่มีข้อมูลตั้งต้นของความสัมพันธ์นั้น การเปิดดูไม่ใช่การบันทึกใหม่
- P ใช้ patient-program-policy, patient-program-service และ patient-program-query-service เมื่อยังไม่มีโปรแกรมที่เปิดอยู่จึงเปิดใหม่ได้ ตัวอย่างเลือกผู้ป่วยที่มีข้อมูลตั้งต้นแล้ว
- R ใช้ ADR-0022, round-steps, round-plan-write-service และ patient-program-rounds.integration.test.ts ตรวจรายการที่ยังใช้ได้ในแผนจริง ไม่กำหนดให้ทำทุกกิจกรรม รอบ 1–6 เปิดตามลำดับอัตโนมัติ รอบ 7–12 ต้องเพิ่มเองหลังปิดรอบก่อนหน้า เริ่มด้วยแผนว่าง จบไม่ได้จนกว่าจะทำอย่างน้อยหนึ่งรายการ ตัดออกได้เฉพาะรายการที่ยังไม่ได้ทำ การข้ามโดยเลือกเหตุผลต่างจาก NOT_DONE_AT_CLOSE เมื่อจบรอบ
- S ใช้ screening-policy และแบบ booklet-v1 ตรวจแบบ คำตอบ ผู้บันทึก และการเชื่อมกับรอบ แบบละหนึ่งครั้งต่อโปรแกรม
- G ใช้ goal-policy และ followup-policy รอบสองมีบันทึกทบทวนเฉพาะ แผนเดือนแรกไม่มีผลติดตามต้นทาง เริ่มติดตามครั้งแรกในรอบสามโดยอ้างแผนเดิม แผนที่ปรับต้องเชื่อมกับผลติดตามต้นทาง
- V ใช้ ADR-0023, ADR-0027, appointment-policy, work-appointment-query-service, appointments.integration.test.ts และ patient-core-flow.integration.test.ts ตอบรับได้เฉพาะผู้รับผิดชอบนัดปัจจุบัน การรับทราบแทนผู้ป่วยและการประสานงานเป็นคนละเหตุการณ์ คำขอเลื่อนยังไม่เปลี่ยนเวลา นัดใหม่ของ อสม. ต้องเป็นการเยี่ยมบ้านในขอบเขตประจำ มอบหมายตนเองโดยไม่มีผู้รับผิดชอบคลินิก
- E ใช้ patient-program-rounds.integration.test.ts และ patient-program-service ประเมินสุดท้ายเมื่อมีอย่างน้อยหกรอบและจบครบทุกรอบที่เปิดแล้ว จบโปรแกรมเมื่อมีผลประเมินสุดท้าย รายงานรายบุคคลตรวจด้วย program-report-policy.test.ts

## รายการบทเรียน

สถานะ SCENARIO_IMPLEMENTED ยืนยันเฉพาะนิยามบทเรียน สถานะวิดีโอและการตรวจภาพแยกจากการอนุมัติของเจ้าของ ทุกฉากเป็นตัวอย่างอิสระทั้งคอมพิวเตอร์และมือถือ

### 1 เริ่มต้นใช้งานและค้นหาผู้ป่วยที่รับผิดชอบ

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-workspace-navigation|A / พื้นที่ทำงาน|patient:read|อ่าน|D · เข้าสู่พื้นที่ทำงาน อสม. และมีผู้ป่วยที่ได้รับมอบหมาย|osm-directory|SCENARIO_IMPLEMENTED|
|osm-assigned-patient-search|A / ผู้ป่วยที่ดูแล|patient:read|อ่าน|D · เข้าสู่พื้นที่ทำงาน อสม. และมีผู้ป่วยที่ได้รับมอบหมาย|osm-directory|SCENARIO_IMPLEMENTED|

### 2 การตรวจข้อมูลผู้ป่วยและเข้าสู่การจัดบริการ

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-patient-baseline|A / ผู้ป่วยที่ดูแล|patient:read|อ่าน|B0 · เปิดรายชื่อผู้ป่วยที่คุณดูแลและเลือกผู้ป่วยที่มีข้อมูลสุขภาพตั้งต้นแล้ว|osm-baseline|SCENARIO_IMPLEMENTED|
|osm-patient-baseline-create|A / ผู้ป่วยที่ดูแล|patient:baseline:create|บันทึก|B0 · ผู้ป่วยที่คุณดูแลยังไม่มีข้อมูลตั้งต้นและยังไม่เปิดโปรแกรม|osm-intake|SCENARIO_IMPLEMENTED|
|osm-program-open|A / ผู้ป่วยที่ดูแล|program:manage|บันทึก|P · เลือกผู้ป่วยที่คุณดูแลซึ่งมีข้อมูลตั้งต้นแล้วและยังไม่มีโปรแกรมที่เปิดอยู่|osm-open|SCENARIO_IMPLEMENTED|
|osm-services|A / จัดบริการ|program:read|อ่าน|R · เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก|assigned-round|SCENARIO_IMPLEMENTED|

### 3 การจัดบริการครั้งแรกและแบบประเมิน

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-round-vitals-save|A / จัดบริการ|program:manage|บันทึก|R · เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก|round-vitals-ready|SCENARIO_IMPLEMENTED|
|osm-round-know-self|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งบริการแรกที่ยังไม่มีชื่อที่อยากให้เรียก|osm-name|SCENARIO_IMPLEMENTED|
|osm-round-pam|A / จัดบริการ|screening:submit|บันทึก|S · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดโปรแกรมที่มีแบบประเมินนี้ในแผนครั้งแรกและยังไม่ได้บันทึกคำตอบ|osm-pam|SCENARIO_IMPLEMENTED|
|osm-round-proms|A / จัดบริการ|screening:submit|บันทึก|S · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดโปรแกรมที่มีแบบประเมินนี้ในแผนครั้งแรกและยังไม่ได้บันทึกคำตอบ|osm-proms|SCENARIO_IMPLEMENTED|

### 4 เครื่องมือสุขภาพและกิจกรรมตามแผน

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-round-floating-chart|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งบริการที่มีรายการนี้ในแผนและยังไม่ได้บันทึกผล|osm-chart|SCENARIO_IMPLEMENTED|
|osm-round-confidence|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ จบครั้งแรกแล้ว ครั้งที่สองมีรายการทบทวนแผนสุขภาพ|osm-ruler|SCENARIO_IMPLEMENTED|
|osm-round-routine|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งบริการที่มีรายการนี้ในแผนและยังไม่ได้บันทึกผล|osm-routine|SCENARIO_IMPLEMENTED|
|osm-round-health-choice|A / จัดบริการ|program:manage|บันทึก|R · เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก|osm-choice|SCENARIO_IMPLEMENTED|
|osm-round-micro-habit|A / จัดบริการ|program:manage|บันทึก|R · เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก|osm-habit|SCENARIO_IMPLEMENTED|
|osm-round-dream|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งบริการที่มีรายการนี้ในแผนและยังไม่ได้บันทึกผล|osm-dream|SCENARIO_IMPLEMENTED|
|osm-round-my-change|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งบริการที่มีรายการนี้ในแผนและยังไม่ได้บันทึกผล|osm-change|SCENARIO_IMPLEMENTED|

### 5 การจัดบริการต่อเนื่องและจบรอบบริการ

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-round-repeat-vitals|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยที่คุณดูแลจบครั้งแรกแล้วและมีรายการสัญญาณชีพในแผนครั้งที่สอง|osm-repeat|SCENARIO_IMPLEMENTED|
|osm-round-plan-management|A / ผู้ป่วยที่ดูแล|program:manage|บันทึก|R · ผู้ป่วยที่คุณดูแลจบหกครั้งแรกแล้วและต้องจัดบริการเพิ่มเติม|osm-manage|SCENARIO_IMPLEMENTED|
|osm-round-skip|A / จัดบริการ|program:manage|บันทึก|R · เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก|osm-skip|SCENARIO_IMPLEMENTED|
|osm-round-complete|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ โปรแกรมยังเปิดอยู่และมีกิจกรรมที่ทำแล้วอย่างน้อยหนึ่งรายการในครั้งแรก|osm-closing|SCENARIO_IMPLEMENTED|
|osm-extra-round-open|A / ผู้ป่วยที่ดูแล|program:manage|บันทึก|R · เลือกผู้ป่วยที่คุณดูแลซึ่งจบครั้งที่ 1–6 แล้วและโปรแกรมยังเปิดอยู่|osm-extra|SCENARIO_IMPLEMENTED|

### 6 แผนสุขภาพและการติดตามผล

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-health-plan-view|A / ผู้ป่วยที่ดูแล|goal:read|อ่าน|G · ผู้ป่วยที่คุณดูแลมีแผนสุขภาพในโปรแกรมปัจจุบัน|osm-plan|SCENARIO_IMPLEMENTED|
|osm-round-plan-review|A / จัดบริการ|program:manage|บันทึก|G · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ จบครั้งแรกแล้ว ครั้งที่สองมีรายการทบทวนแผนสุขภาพ|osm-review|SCENARIO_IMPLEMENTED|
|osm-health-plan-create|A / จัดบริการ|goal:plan|บันทึก|G · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ ครั้งที่สองยังเปิดอยู่ มีรายการแผนดูแลตนเองและยังไม่มีแผนแรก|osm-goal|SCENARIO_IMPLEMENTED|
|osm-program-followup|A / จัดบริการ|followup:record|บันทึก|G · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ มีแผนแรกและเปิดบริการครั้งที่สามซึ่งยังไม่ได้บันทึกผลติดตาม|osm-follow|SCENARIO_IMPLEMENTED|
|osm-health-plan-adjust|A / จัดบริการ|goal:plan|บันทึก|G · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ ครั้งที่สี่มีผลติดตามที่เลือกปรับแผนและยังไม่ได้สร้างแผนฉบับใหม่|osm-adjust|SCENARIO_IMPLEMENTED|

### 7 การนัดหมายและการลงพื้นที่

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-appointment-list|A / รายการนัดหมาย|appointment:read|อ่าน|V · มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด|osm-appointments|SCENARIO_IMPLEMENTED|
|osm-appointment-accept|A / รายการนัดหมาย|appointment:accept-assignment|บันทึก|V · มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด|osm-accept|SCENARIO_IMPLEMENTED|
|osm-appointment-acknowledge|A / รายการนัดหมาย|appointment:acknowledge|บันทึก|V · มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด|osm-acknowledge|SCENARIO_IMPLEMENTED|
|osm-appointment-reschedule-request|A / รายการนัดหมาย|appointment:request-reschedule|บันทึก|V · มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด|osm-request|SCENARIO_IMPLEMENTED|
|osm-appointment-coordination|A / รายการนัดหมาย|appointment:record-coordination|บันทึก|V · มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด|osm-coordinate|SCENARIO_IMPLEMENTED|
|osm-home-visit-create|A / ผู้ป่วยที่ดูแล|appointment:create|บันทึก|V · เปิดรายชื่อผู้ป่วยที่คุณรับผิดชอบและตกลงวันเวลากับผู้ป่วยแล้ว|osm-home|SCENARIO_IMPLEMENTED|
|osm-one-off-visit|B / รายการนัดหมาย|appointment:read|อ่าน|V · คุณได้รับมอบหมายเฉพาะนัดที่ยังมีผลในโรงพยาบาลที่คุณสังกัด|osm-visit|SCENARIO_IMPLEMENTED|
|osm-one-off-visit-accept|B / รายการนัดหมาย|appointment:accept-assignment|บันทึก|V · คุณได้รับมอบหมายเฉพาะนัดที่ยังมีผลในโรงพยาบาลที่คุณสังกัด|—|REQUIREMENT_BLOCKED|
|osm-one-off-visit-coordination|B / รายการนัดหมาย|appointment:record-coordination|บันทึก|V · คุณได้รับมอบหมายเฉพาะนัดที่ยังมีผลในโรงพยาบาลที่คุณสังกัด|—|REQUIREMENT_BLOCKED|

### 8 การทบทวนผลและข้อจำกัดด้านสิทธิ์

| รหัส | ผู้ใช้ / ทางเข้า | สิทธิ์ | งาน | เงื่อนไขและหลักฐาน | ชุดข้อมูล | สถานะ |
|---|---|---|---|---|---|---|
|osm-health-path-review|A / จัดบริการ|program:manage|บันทึก|R · ผู้ป่วยอยู่ในความรับผิดชอบของคุณ เปิดครั้งที่หก มีข้อมูลสัญญาณชีพครั้งแรกและรายการทบทวนเส้นทางสุขภาพ|osm-path|SCENARIO_IMPLEMENTED|
|osm-round-history|A / ผู้ป่วยที่ดูแล|program:read|อ่าน|R · เปิดรายชื่อผู้ป่วยที่คุณดูแลและเลือกผู้ป่วยที่มีประวัติการจัดบริการในโปรแกรม|osm-history|SCENARIO_IMPLEMENTED|
|osm-final-assessment|A / ผู้ป่วยที่ดูแล|program:manage|บันทึก|E · เปิดรายชื่อผู้ป่วยที่คุณดูแล โปรแกรมยังเปิดอยู่ มีครั้งบริการอย่างน้อยหกครั้งและจบทุกครั้งที่เปิดแล้ว|osm-final|SCENARIO_IMPLEMENTED|
|osm-program-complete|A / ผู้ป่วยที่ดูแล|program:manage|บันทึก|E · เปิดรายชื่อผู้ป่วยที่คุณดูแล ตัวอย่างนี้ใช้โปรแกรมที่จบทุกครั้งบริการและมีผลประเมินสุดท้ายแล้ว|osm-end|SCENARIO_IMPLEMENTED|
|osm-program-report|A / ผู้ป่วยที่ดูแล|report:program:read|อ่าน|E · เปิดรายชื่อผู้ป่วยที่คุณดูแลและเลือกผู้ป่วยที่มีประวัติการจัดบริการในโปรแกรม|osm-report|SCENARIO_IMPLEMENTED|

## ข้อยกเว้น


- ผู้ป่วยในโรงพยาบาลเดียวกันที่ไม่ได้มอบหมาย การมอบหมายสิ้นสุด หรือความสัมพันธ์โรงพยาบาลไม่ใช้งาน ไม่ให้สิทธิ์ A ดู program-report-policy.test.ts และ patient-directory-policy.ts
- B ไม่ให้สิทธิ์ค้นผู้ป่วย ดูประวัติ โปรแกรม ประเมิน วางแผน ติดตาม หรือเปิดนัดอื่น การขยายสิทธิ์ทางคลินิก SR-B2 เป็น REQUIREMENT_BLOCKED ดู patient-core-flow.integration.test.ts
- การแนบไฟล์และภาพเป็น PROVIDER_REQUIRED จนกว่าจะมีพื้นที่เก็บข้อมูลแยก ห้ามข้ามหลักฐานบังคับ
- การส่ง HEALTH_PATH ครั้งแรกแยกต่างหากเป็น NOT_APPLICABLE เช่นเดียวกับการจัดกลุ่ม นำเข้ารายชื่อ มอบหมายผู้ดูแล และรายงานทั้งโรงพยาบาล ดู ADR-0022, ADR-0026 และ patient-classification-policy
- Achieve Score เป็น NOT_APPLICABLE สำหรับ อสม. ตามข้อจำกัด AS-1 ใน patient-program-policy ซึ่งสงวนไว้สำหรับเจ้าหน้าที่โรงพยาบาลที่ดูแลโดยตรง
- ข้อจำกัดหน้ารายละเอียดนัดเฉพาะครั้ง (B) พบระหว่าง warm-up ขั้นที่ 2 บนเดสก์ท็อป หน้า app/app/patients/[relationshipId]/appointments/[appointmentId]/page.tsx โหลด getPatientProgramPageContext พร้อมข้อมูลนัด แต่จัดการเฉพาะ ForbiddenError สำหรับโปรแกรม เมื่อไม่มีการมอบหมายประจำ ตัวกรองใน patient-program-access-service.ts ทำให้ได้ NotFoundError และหน้าเรียก notFound() แม้บริการนัดอนุญาตตาม V ดูหลักฐานใน patient-core-flow.integration.test.ts ฉาก B จึงใช้รายการนัดเท่านั้น ส่วนการตอบรับ ประสานงาน รับทราบแทนผู้ป่วย และขอเลื่อนสาธิตได้ใน A เท่านั้น รอแก้หน้ารายละเอียดแยกต่างหากและคงข้อจำกัด SR-B2
