import osm from "./osm-services.mjs";
import vitals from "./osm-round-vitals-save.mjs";
import { explain } from "./staff.mjs";

export const navigation = {
  ...osm, id: "hospital-staff-service-round-navigation", role: "MEMBER",
  title: "การเปิดครั้งบริการของผู้ป่วยสำหรับเจ้าหน้าที่โรงพยาบาล",
  fixture: "staff-round",
  prerequisite: "เข้าสู่พื้นที่ทำงานของโรงพยาบาลและมีผู้ป่วยที่เปิดโปรแกรมแล้ว",
  steps: [
    { ...osm.steps[0], description: "เลือกจัดบริการเพื่อดูผู้ป่วยของโรงพยาบาลและครั้งบริการปัจจุบัน" },
    ...osm.steps.slice(1, 3),
    explain(osm.completion, "ตรวจสอบกิจกรรมครั้งนี้", "เริ่มจากข้อมูลทั่วไปและสัญญาณชีพในตัวอย่างนี้ กิจกรรมแต่ละครั้งขึ้นอยู่กับแผนบริการ"),
  ],
};

export const staffVitals = {
  ...vitals, id: "hospital-staff-round-vitals-save", role: "MEMBER",
  title: "การบันทึกสัญญาณชีพสำหรับเจ้าหน้าที่โรงพยาบาล",
  prerequisite: navigation.prerequisite,
  steps: [...navigation.steps.slice(0, 3), ...vitals.steps.slice(3)],
};
