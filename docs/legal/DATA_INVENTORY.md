# ทะเบียนข้อมูล DEMI สำหรับตรวจร่วมกับโรงพยาบาล

ฐานตรวจ 1f5ab5e4 จาก prisma/schema.prisma และบริการใน [ทะเบียนกิจกรรม](PROCESSING_ACTIVITIES.md) ไม่ได้อ่านข้อมูลบุคคลจากฐานจริง ใช้รหัสเดียวกันกับแผนภาพและทะเบียนฐานกฎหมาย ข้อมูลทั่วไปที่เชื่อมกับการรักษาอาจเปิดเผยสุขภาพได้ ให้จำกัดการเข้าถึงทั้งชุด

## ข้อมูลทั่วไปและตัวระบุที่มีความเสี่ยงสูง

- A บัญชีทุกบทบาทและผู้ขอกู้บัญชี — Person ชื่อ นามสกุล สถานะชื่อที่แจ้งเอง identityKeyHash สำหรับจับคู่เลขประชาชน, User รหัสบัญชี authSubject providerLoginAlias สถานะ, UserRole, UserContactSetting.email และเวอร์ชัน ผู้ใช้กรอกรหัสผ่านเพื่อพิสูจน์ตัวกับระบบยืนยันตัวตน ไม่พบช่องรหัสผ่านตรงใน User
- A เซสชันและอุปกรณ์ของผู้ที่เข้าสู่ระบบทุกบทบาท — AccountSession รหัสบัญชี sessionHash (HMAC ของรหัสเซสชันจากระบบยืนยันตัวตน), hashVersion, ประเภทอุปกรณ์ (คอมพิวเตอร์ มือถือ แท็บเล็ต ไม่ทราบ), ชื่อเบราว์เซอร์และระบบปฏิบัติการแบบกลุ่ม, ชนิดไคลเอนต์ (เว็บ แอป LINE ไม่ทราบ), signedInAt, firstSeenAt, lastSeenAt, revokedAt และ revokeReason; AccountSessionBoundary รหัสบัญชี ลำดับ generation เวลาสร้างและ providerConfirmedAt ทั้งสองตารางไม่มีช่อง IP, user agent ฉบับเต็ม หรือโทเคน
- B ผู้สมัครหน่วยงาน บุคลากรและ อสม. — HospitalOnboardingApplication ผู้สมัคร ผู้พิจารณา เหตุผลปฏิเสธ, HospitalMembership ประเภทสมาชิก โทรศัพท์ ผู้เชิญ สิทธิส่งออกรายงานและอ่านข้ามเครือข่าย, OsmHospitalRelationship สังกัดและสถานะ, WorkforceActivation วิธีตรวจ จำนวนครั้งที่ผิด tokenHash วันหมดอายุและใช้จริง
- C ผู้ป่วยและผู้ติดต่อฉุกเฉิน — PatientProfile วันเกิด เพศ โทรศัพท์ ที่อยู่ อาชีพ การศึกษา ชื่อและโทรศัพท์ผู้ติดต่อ, PatientHospitalRelationship เลข HN โรงพยาบาลและวันจบการดูแล, PatientHospitalProfile ที่อยู่ระดับบ้าน หมู่ ถนน ตำบล อำเภอ จังหวัด แยกรายความสัมพันธ์, PatientAccessRequest และ PatientActivation เก็บค่าจับคู่หรือแฮชโทเคน สถานะและเวลา
- D ผู้เชิญและผู้รับเชิญ — CaregiverInvitation รหัสผู้ป่วย ผู้ออก ผู้รับหรือ recipientIdentityKeyHash, tokenHash สถานะ เวลาออก หมดอายุ ตอบรับหรือปฏิเสธ, CaregiverRelationship และสิทธิรายทรัพยากร
- I ผู้เขียนและบุคคลในสื่อ — HospitalContent ชื่อเรื่อง เนื้อหา แหล่งที่มา วันเผยแพร่, HospitalContentImage ตำแหน่งไฟล์ ชนิด ขนาด ลำดับและแฮช รูปอาจระบุตัวบุคคล
- J ผู้ผูก LINE — LineAccountBinding.lineUserId ลายนิ้วมือตัวระบุ เวลาผูกและเลิกผูก สถานะติดต่อ เวอร์ชันการผูก, LineAccountActionIntent ค่าแฮชคำท้าและเซสชัน, LineWebhookEventReceipt และค่าตั้งเตือน
- K เลขประชาชนที่มีข้อมูลให้ส่งออก — PersonNationalIdentity ผูก personId เก็บ ciphertext, iv, authTag, keyVersion แยกจากแฮชค้นหา รายงานที่ถอดได้เสี่ยงสูง ไม่สรุปว่ารายการเก่ามีเลขครบ ดู ADR-0037
- L ผู้แจ้งปัญหาและผู้กระทำรายการ — SupportReport ข้อความ โรงพยาบาล ผู้รายงาน ผู้ปรับสถานะ เวลาแก้ไข, AuditEvent ผู้กระทำ การกระทำ ประเภทและรหัสทรัพยากร metadata เวลา, บันทึกข้อผิดพลาดทางเทคนิค
- M ผู้ใช้และผู้ประกาศ — LegalDocumentVersion ประเภท ป้ายรุ่น เนื้อหา ผู้สร้าง ผู้ประกาศ เวลา, LegalAcceptance รหัสผู้ใช้ คู่ฉบับ เวลา ช่องทางและที่มา, ConsentEvent ประเภท ฉบับ การให้หรือถอน เวลา ช่องทางและ nonce
- N ผู้ถูกระงับหรือสิ้นสุดความสัมพันธ์ — สถานะบัญชี สังกัด ผู้ยุติ เหตุผลและเวลา, ProviderIdentityCleanup รหัสผู้ให้บริการ จำนวนครั้งและเวลาล้าง

## ข้อมูลสุขภาพและข้อมูลที่บอกบริบทการรับบริการ

- C และ E ผู้ป่วยและญาติที่อาจระบุตัวได้ — PatientHospitalHealthHistory เบาหวาน ความดัน โรคอื่น ปีวินิจฉัย ประวัติครอบครัวด้านเบาหวาน ความดัน หัวใจและหลอดเลือดสมอง เป็นคำตอบเกี่ยวกับประวัติ ไม่ใช่บัญชีญาติ PatientBaseline น้ำหนัก ส่วนสูง รอบเอว ความดัน DTX HbA1c คะแนนเสี่ยงหัวใจ ความมั่นใจ อุปสรรค คำแนะนำ ผู้บันทึกและวันที่
- E และ F ผู้เข้าร่วม — PatientClassification และประวัติ, ScreeningAssessment เครื่องมือ รุ่นคำถามและการคิดคะแนน responses และ result, PatientProgram รอบ แผน เป้าหมาย พฤติกรรม, PatientFollowup วันที่ ความก้าวหน้า อุปสรรค ค่าตรวจ ความเห็น, PatientFinalAssessment ผลครั้งสุดท้าย
- G ผู้จดบันทึก — PatientSelfMeasurement เวลา น้ำหนัก ความดัน น้ำตาล หมายเหตุ, PersonalMealEntry อาหารและวัน, PersonalExerciseEntry กิจกรรมและนาที, PersonalWeightGoal น้ำหนักเป้าหมายและวัน, PersonalMedication ชื่อยา วิธีใช้ วันหยุดและ MedicationSchedule.localTime
- H ผู้ป่วย ผู้รับงาน และ อสม. — PatientOsmAssignment ความสัมพันธ์และผู้รับผิดชอบ, PatientServiceRequest บริการ วันที่ ช่วงเวลา ผู้ที่ต้องการ หมายเหตุ เหตุผลปฏิเสธ, PatientAppointment รายการนัดและประวัติรับทราบ เลื่อน ยกเลิก
- I PatientEvidenceArtifact ไฟล์ คำบรรยาย object key ชนิด ขนาด แฮช ผู้ส่งและเหตุผลนำออก แยกจากสื่อความรู้
- D/J/K/L/M การเชื่อมผู้ดูแล การเตือนนัดและยา รายงาน ข้อความอิสระ และการตัดสินใจเรื่องข้อมูลสุขภาพอาจเผยสถานะผู้ป่วย แม้ไม่มีผลตรวจโดยตรง
