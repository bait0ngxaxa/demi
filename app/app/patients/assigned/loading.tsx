import { DirectorySkeleton } from "@/components/ui/loading-skeletons";
import { PatientLookupSkeletonControls } from "@/modules/patient-directory/presentation/patient-lookup-skeleton-controls";

export default function AssignedPatientDirectoryLoading(): React.JSX.Element {
  return (
    <DirectorySkeleton
      artwork
      className="content-workspace"
      controls={<PatientLookupSkeletonControls kind="assigned" />}
      label="กำลังโหลดผู้ป่วยที่รับผิดชอบ..."
    />
  );
}
