import { FormSkeleton } from "@/components/ui/loading-skeletons";

export default function PatientProvisioningLoading(): React.JSX.Element {
  return <FormSkeleton artwork label="กำลังโหลดหน้านำเข้าผู้ป่วย..." sections={2} />;
}
