import { DirectorySkeleton } from "@/components/ui/loading-skeletons";

export default function PatientSelfAppointmentsLoading(): React.JSX.Element {
  return (
    <DirectorySkeleton
      artwork
      label="กำลังโหลดรายการนัดหมาย..."
      rows={4}
    />
  );
}
