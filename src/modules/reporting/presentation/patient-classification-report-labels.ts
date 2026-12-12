/**
 * C-D1..C-D5 (2026-12-12): the DM / Pre-DM header counts. เบาหวาน (DM) = PatientClassification DIABETES,
 * กลุ่มเสี่ยง (Pre-DM) = RISK, counted per Patient-Hospital relationship in the report cohort. One source for the
 * workbook and the report screens.
 */
export const REPORT_DIABETES_LABEL = "เบาหวาน (DM)";
export const REPORT_RISK_LABEL = "กลุ่มเสี่ยง (Pre-DM)";
export const REPORT_CLASSIFICATION_HINT = "นับตามกลุ่มผู้ป่วยปัจจุบัน ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่นับ";
export const REPORT_CLASSIFICATION_EXPLANATION =
  "จำนวนเบาหวาน (DM) และกลุ่มเสี่ยง (Pre-DM) นับจากกลุ่มผู้ป่วยปัจจุบันที่บันทึกในระบบ ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่ถูกนับ";
