import { ConflictError } from "@/shared/errors/application-error";

/** This submission already saved an entry with other values, so the values of this request are not saved. */
export class SelfMeasurementSubmissionUsedError extends ConflictError {
  constructor() {
    super("This submission was already saved with different values");
    this.name = "SelfMeasurementSubmissionUsedError";
  }
}
