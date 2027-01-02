import type { NeedsConfirmationState, SaveWarning } from "../save-warnings/save-warning";

export type ApplicationErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "VALIDATION"
  | "CONFLICT"
  | "NOT_FOUND"
  | "INFRASTRUCTURE";

export class ApplicationError extends Error {
  readonly code: ApplicationErrorCode;

  constructor(code: ApplicationErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ApplicationError";
    this.code = code;
  }
}

export class UnauthenticatedError extends ApplicationError {
  constructor(message = "Authentication is required") {
    super("UNAUTHENTICATED", message);
    this.name = "UnauthenticatedError";
  }
}

export class ForbiddenError extends ApplicationError {
  constructor(message = "The requested operation is not allowed") {
    super("FORBIDDEN", message);
    this.name = "ForbiddenError";
  }
}

export class ValidationError extends ApplicationError {
  constructor(message = "The submitted data is invalid") {
    super("VALIDATION", message);
    this.name = "ValidationError";
  }
}

/** The service refuses one identifiable field. `message` is fixed Thai text, shown to the user at that field. */
export class FieldValidationError extends ValidationError {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = "FieldValidationError";
    this.field = field;
  }
}

/**
 * The save is allowed, but the user should confirm it first. Thrown before the first write, so nothing is saved.
 * A caller that does not know it reports an ordinary validation error.
 */
export class ConfirmationRequiredError extends ValidationError {
  readonly warnings: readonly SaveWarning[];

  constructor(warnings: readonly SaveWarning[]) {
    super("The submitted data needs a confirmation");
    this.name = "ConfirmationRequiredError";
    this.warnings = warnings;
  }
}

/** The action state of an unconfirmed save, or null for every other error. */
export function toNeedsConfirmationState(error: unknown): NeedsConfirmationState | null {
  return error instanceof ConfirmationRequiredError
    ? { status: "NEEDS_CONFIRMATION", warnings: error.warnings }
    : null;
}

export class ConflictError extends ApplicationError {
  constructor(message = "The requested state conflicts with existing data") {
    super("CONFLICT", message);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends ApplicationError {
  constructor(message = "The requested resource was not found") {
    super("NOT_FOUND", message);
    this.name = "NotFoundError";
  }
}

const KNOWN_REFUSAL_CODES: ReadonlySet<ApplicationErrorCode> = new Set(["NOT_FOUND", "CONFLICT", "FORBIDDEN", "VALIDATION"]);

/** The server decided "no". Any other error (a system failure) says nothing about the request and may be retried. */
export function isKnownRefusal(error: unknown): boolean {
  return error instanceof ApplicationError && KNOWN_REFUSAL_CODES.has(error.code);
}

export type InfrastructureErrorOptions = {
  /** The original unexpected error; kept on the server only and never part of a client response. */
  cause?: unknown;
};

export class InfrastructureError extends ApplicationError {
  constructor(message = "A dependent service is unavailable", options?: InfrastructureErrorOptions) {
    super("INFRASTRUCTURE", message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "InfrastructureError";
  }
}
