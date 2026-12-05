import { DirectorySkeleton } from "@/components/ui/loading-skeletons";

export default function PatientSelfCareLoading(): React.JSX.Element {
  return (
    <DirectorySkeleton
      artwork
      label="กำลังโหลดบริการ..."
      rows={4}
    />
  );
}
