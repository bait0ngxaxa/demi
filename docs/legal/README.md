# เอกสารกฎหมาย DEMI สำหรับ UAT

สถานะร่างเท่านั้น G-01 ยังเปิดอยู่ การเปิดจริงที่วางแผนในปี 2027 ไม่ใช่วันมีผล ไม่มีการนำเข้าเอกสารจากโฟลเดอร์นี้อัตโนมัติ

1. ตรวจ [ทะเบียนข้อมูล](DATA_INVENTORY.md) [เส้นทาง](DATA_FLOW.md) [กิจกรรม](PROCESSING_ACTIVITIES.md) [ผู้ให้บริการ](THIRD_PARTY_PROCESSORS.md) และ [ช่องว่าง](CONSENT_GAP_ANALYSIS.md)
2. เจ้าของโครงการ โรงพยาบาล DPO และฝ่ายกฎหมายทบทวน [คำถาม](OWNER_DECISION_CHECKLIST.md) [ฐานกฎหมาย](LEGAL_BASIS_MATRIX.md) และ [ข้อความรอยืนยัน](PLACEHOLDER_REGISTER.md)
3. ใช้ [ข้อกำหนด](drafts/TERMS_AND_CONDITIONS_TH.md) [นโยบาย](drafts/PRIVACY_NOTICE_TH.md) และ [ความยินยอม](drafts/HEALTH_DATA_CONSENT_TH.md) ตาม [คู่มือ](ADMIN_PUBLISHING_GUIDE_TH.md) ใน UAT แยกเท่านั้น

ขอบเขต อสม. ในร่างเป็นตัวเลือกให้พิจารณา ยังไม่ใช่คำตัดสินหรือข้อจำกัดในบริการ ก่อนใช้จริงต้องตรวจว่าข้อความตรงกับข้อมูลที่เห็นจริง ตัดสินผลปฏิเสธและถอน แยกบัญชีและหลักฐานทดสอบ และรับอนุมัติรายฉบับจากผู้มีอำนาจ ดู [ADR-0028](../adr/0028-legal-documents-and-consent-records.md) และ [G-01](../operations/RELEASE_GATE.md)
