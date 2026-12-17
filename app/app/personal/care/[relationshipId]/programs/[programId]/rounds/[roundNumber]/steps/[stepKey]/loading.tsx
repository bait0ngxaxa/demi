import { FormSkeleton } from "@/components/ui/loading-skeletons";

export default function PatientRoundStepLoading(): React.JSX.Element {
  return <FormSkeleton label="กำลังโหลดแบบบันทึก..." sections={1} />;
}
