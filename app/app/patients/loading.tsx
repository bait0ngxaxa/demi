import { DirectorySkeleton } from "@/components/ui/loading-skeletons";
import { PatientLookupSkeletonControls } from "@/modules/patient-directory/presentation/patient-lookup-skeleton-controls";

export default function PatientDirectoryLoading(): React.JSX.Element {
  return (
    <DirectorySkeleton
      artwork
      className="content-workspace"
      controls={<PatientLookupSkeletonControls kind="hospital" />}
      label="กำลังโหลดรายชื่อผู้ป่วย..."
    />
  );
}
