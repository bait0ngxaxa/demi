export function patientDirectoryEmptyCopy(value: string, filterCount: number, noPatients: string): string {
  if (value && filterCount > 0) return "ไม่พบผู้ป่วยตามเงื่อนไขที่เลือก";
  if (value) return "ไม่พบผู้ป่วยตามคำค้นหา";
  if (filterCount > 0) return "ไม่พบผู้ป่วยตามตัวกรอง";
  return noPatients;
}
