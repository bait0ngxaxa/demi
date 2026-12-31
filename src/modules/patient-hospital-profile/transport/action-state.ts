export type PatientHospitalProfileUpdateActionState = {
  status: "IDLE" | "SUCCESS" | "ERROR";
  code?: "INVALID_INPUT" | "CONFLICT" | "FORBIDDEN" | "UNAVAILABLE";
  message?: string;
};

export const initialPatientHospitalProfileUpdateActionState: PatientHospitalProfileUpdateActionState = {
  status: "IDLE",
};
