# ไฟล์รายงาน: คอลัมน์วันที่อ่านได้ และไม่มีแถวว่างใต้ข้อมูล (PR-E2)

- Branch `feat/report-date-width-grid-trim`
- ใช้กับไฟล์โรงพยาบาลเดี่ยว (`generateHospitalReportWorkbook`) และไฟล์เครือข่าย (`generateNetworkReportWorkbook`) ซึ่งใช้ writer เดียวกัน

## คำตัดสินของ Product Owner (2026-12-17)

- ไม่ใส่ตัวกรองและการตรึงหัวตารางในไฟล์ ผู้ใช้เปิดตัวกรองใน Excel เอง (ปิด PR #114 โดยไม่ merge)
- แผ่นรายงานมีแถวตีกรอบเท่าจำนวนแถวข้อมูลที่เขียนจริง (Program × แถวต่อเนื่อง)

## สาเหตุและการแก้

| เรื่อง | สาเหตุ | การแก้ |
| --- | --- | --- |
| E1 วันที่ขึ้น `#####` | `setExcelDate` ใช้รูปแบบ `dd/mm/yyyy` แต่ template ตั้งคอลัมน์วันที่แคบ (ประมาณ 7–8) | `widenDateColumns` ตั้งความกว้างอย่างน้อย 11 ให้คอลัมน์ใน `DASHBOARD_PROGRAM_DATE_COLUMNS`, `SERVICE_PROGRAM_DATE_COLUMNS` และ `SERVICE_FOLLOWUP_COLUMNS[*].date` ซึ่งเป็นค่าคงที่ชุดเดียวกับที่ writer ใช้ คอลัมน์อื่นกว้างเท่า template |
| E2 แถวว่างมีกรอบใต้ข้อมูล | ไฟล์เก็บแถวกรอกข้อมูลของ template ไว้ทั้งหมด แม้ข้อมูลมีน้อยกว่า | `fitGridToDataRows` ลบแถวที่ไม่ใช้ด้วย `spliceRows` และเลื่อนหมายเหตุตามขึ้นมา ลบจากกลางกรอบเพื่อให้แถวสุดท้ายยังมีเส้นปิดตาราง |

ExcelJS 4.4.0 ทิ้งแถวเก่าค้างไว้เมื่อ `spliceRows` ครั้งเดียวลบมากกว่าจำนวนแถวที่เลื่อนขึ้นมา จึงลบครั้งละหนึ่งแถว

## ระยะของหมายเหตุ: ต่างจากที่สเปกอธิบาย

สเปกระบุว่ากรอบจบแถว 29 ทั้งสองแผ่น แต่แผ่น `รายงานการจัดบริการ` จบที่แถว 30 (22 แถว) และ “หมายเหตุ” อยู่แถว 31 ติดกรอบ เดิมจึงไม่มีแถวว่างคั่น ทั้งกรณีปกติและกรณีข้อมูลเกินกรอบ

ไฟล์ใหม่มีแถวว่างหนึ่งแถวก่อน “หมายเหตุ” เสมอ ตามหัวข้อ Tests ของสเปก ผลคือเมื่อข้อมูลมีตั้งแต่ 22 แถว หมายเหตุอยู่ต่ำกว่าเดิมหนึ่งแถว (25 แถว: AJ34 → AJ35) ส่วนอื่นของกรณีข้อมูลเกินกรอบเหมือนเดิม ประโยคขอบเขตรายงานยังอยู่ใต้ “หมายเหตุ” หกแถว หมายเหตุใน template ไม่มีเซลล์ที่ผสาน

## Tests

- `report-workbook-layout.test.ts` ทั้งสองไฟล์: คอลัมน์ที่มีวันที่กว้างอย่างน้อย 11 และคอลัมน์อื่นเท่า template; ข้อมูล 0, 1, 2, 21, 22, 23 และ 40 แถว (มี Program ที่ใช้แถวต่อเนื่อง) ตรวจแถวตีกรอบ, ตำแหน่ง/ค่า/รูปแบบของหมายเหตุ, merge ทั้งแผ่น และหัวตาราง
- แก้ตำแหน่งหมายเหตุที่คาดไว้ใน `hospital-report-workbook-service.test.ts`, `hospital-report-workbook-golden.test.ts` และ `report-pipeline-e2e.integration.test.ts` ส่วนค่าในเซลล์ไม่เปลี่ยน
- Microsoft Excel (ข้อมูลสังเคราะห์): เปิดไฟล์ 0, 1 และ 30 Program ของโรงพยาบาลเดี่ยว และ 1 และ 30 Program ของเครือข่าย ทุกเซลล์วันที่แสดงเต็ม ไม่มี `#####` และหมายเหตุอยู่ใต้ข้อมูลโดยเว้นหนึ่งแถว ไม่ได้ตรวจใน LibreOffice

## ภาพจาก Excel (ไฟล์โรงพยาบาลเดี่ยว)

30 Program มี 31 แถว เพราะ Program แรกมีการติดตาม 5 ครั้ง

| | 1 Program | 30 Program |
| --- | --- | --- |
| Dashboard | ![](./assets/report-date-width-grid-trim/dashboard-1-program.png) | ![](./assets/report-date-width-grid-trim/dashboard-30-program.png) |
| รายงานการจัดบริการ | ![](./assets/report-date-width-grid-trim/service-1-program-left.png) | ![](./assets/report-date-width-grid-trim/service-30-program-left.png) |
| หมายเหตุ | ![](./assets/report-date-width-grid-trim/service-1-program-notes.png) | ![](./assets/report-date-width-grid-trim/service-30-program-notes.png) |

## ไม่เปลี่ยน

ค่าในเซลล์, ลำดับคอลัมน์, ไฟล์ template, คอลัมน์ “หน่วยบริการ”, สิทธิ์, audit, ขีดจำกัด, ชื่อไฟล์ และ dependency
