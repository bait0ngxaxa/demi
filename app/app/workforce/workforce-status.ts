import type { StatusVariant } from "@/components/ui/status-badge";
import type { WorkforceListRow } from "@/modules/workforce/services/workforce-service";

type WorkforceStatusSource = Pick<WorkforceListRow, "kind" | "accountStatus" | "relationshipStatus"> &
  Partial<Pick<WorkforceListRow, "activationStatus">>;

/** The status of one person in one Hospital, in the words of the staff and อสม. list. */
export function workforceStatuses(row: WorkforceStatusSource): { label: string; variant: StatusVariant }[] {
  const statuses: { label: string; variant: StatusVariant }[] = [];
  if (row.accountStatus === "SUSPENDED") statuses.push({ label: "บัญชีถูกระงับ", variant: "danger" });
  if (row.relationshipStatus === "SUSPENDED") {
    statuses.push({ label: row.kind === "OSM" ? "พักสิทธิ์ อสม. ในโรงพยาบาลนี้ชั่วคราว" : "พักสิทธิ์เจ้าหน้าที่ในโรงพยาบาลนี้ชั่วคราว", variant: "danger" });
  } else if (row.relationshipStatus === "ENDED") {
    statuses.push({ label: "สิ้นสุดการทำงานกับโรงพยาบาลนี้", variant: "neutral" });
  }
  if (statuses.length > 0) return statuses;

  if (row.accountStatus === "ACTIVE" && row.relationshipStatus === "ACTIVE") {
    return [{ label: "พร้อมใช้งาน", variant: "success" }];
  }
  if (row.accountStatus === "INVITED" || row.relationshipStatus === "INVITED") {
    return [{ label: "รอตอบรับคำเชิญ", variant: "neutral" }];
  }
  if (row.activationStatus === "RECONCILIATION_REQUIRED") {
    return [{ label: "ต้องให้ผู้ดูแลระบบ DEMI ตรวจสอบ", variant: "danger" }];
  }
  return [{ label: row.activationStatus === "IN_PROGRESS" ? "กำลังเปิดใช้งานบัญชี" : "รอเปิดใช้งานบัญชี", variant: "warning" }];
}
