import osm from "./osm-services.mjs";
import { measurements } from "../fixtures.mjs";

const round = osm.completion;
const submit = { role: "button", name: "บันทึกสัญญาณชีพ" };
const next = { path: round.path, query: { step: "KNOW_SELF" }, visible: { role: "heading", name: "รู้จักตัวฉันเอง" } };

const scenario = {
  ...osm,
  id: "osm-round-vitals-save",
  title: "การบันทึกข้อมูลสัญญาณชีพในการจัดบริการสำหรับ อสม.",
  fixture: "round-vitals-ready",
  purpose: "บันทึกค่าที่วัดได้ในการให้บริการครั้งแรก",
  outcome: "บันทึกสัญญาณชีพแล้ว และในตัวอย่างนี้ระบบเปิดขั้น “รู้จักตัวฉันเอง”",
  caution: "ตัวเลขทั้งหมดเป็นข้อมูลสมมติสำหรับสาธิต ไม่ใช่ค่าเป้าหมายของผู้ป่วย",
  completion: next,
  steps: [
    ...osm.steps.slice(0, 3),
    {
      action: "instruction", capture: "serviceDate", target: { role: "label", name: "วันที่ให้บริการ" },
      heading: "ตรวจสอบวันที่ให้บริการ",
      description: "ตรวจสอบวันที่ก่อนกรอกค่า ตัวเลขต่อไปนี้ใช้สาธิตเท่านั้น ไม่ใช่ค่าเป้าหมายของผู้ป่วย",
      expected: round, cursor: false,
    },
    ...Object.values(measurements).map(([name, value]) => {
      // The height label includes an additional hint inside the same label element.
      const target = { role: "label", name: name === measurements.heightCm[0]
        ? name + "แสดงค่าล่าสุดที่บันทึกไว้ แก้ไขได้ในครั้งที่ 1–2" : name };
      return {
        action: "fill", target, value, heading: "กรอก" + name.split(" (")[0],
        description: "กรอกค่าที่วัดได้ในช่อง “" + name + "” ตัวอย่างนี้ใช้ " + value,
        expected: { ...round, visible: target, value },
      };
    }),
    {
      action: "click", target: submit, heading: "ตรวจสอบแล้วบันทึก",
      description: "ตรวจสอบชื่อผู้ป่วย วันที่ และค่าที่กรอกให้ถูกต้อง แล้วเลือก “บันทึกสัญญาณชีพ”",
      expected: next,
    },
    {
      action: "instruction", target: next.visible, heading: "บันทึกสัญญาณชีพแล้ว",
      description: "ระบบแสดงขั้น “รู้จักตัวฉันเอง” เพื่อทำรายการต่อในบริการครั้งเดิม",
      cursor: false, expected: next,
    },
  ],
};
export default scenario;
