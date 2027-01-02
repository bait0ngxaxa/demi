import { z } from "zod";

// The browser loads this file. Never import a password schema here: it would bring the common-password list along.

export const caregiverInvitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export const RELATIONSHIP_LABEL_MISSING_MESSAGE = "กรุณาเลือกความสัมพันธ์";
export const RELATIONSHIP_LABEL_OTHER_MISSING_MESSAGE = "กรุณาระบุความสัมพันธ์";

export const ADD_CAREGIVER_VISIBLE_FIELDS = ["nationalId", "relationshipLabel", "relationshipLabelOther"] as const;
export type AddCaregiverField = (typeof ADD_CAREGIVER_VISIBLE_FIELDS)[number];

/** What the person typed can have the wrong shape here; saying so reveals nothing about the invitation or an account. */
export const caregiverAccountClaimShapeFieldSchema = z.enum(["nationalId", "givenName", "familyName", "passwordConfirmation"]);
export type CaregiverAccountClaimShapeField = z.infer<typeof caregiverAccountClaimShapeFieldSchema>;

export const caregiverAccountClaimResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ACCEPTED") }).strict(),
  z.object({
    status: z.literal("ERROR"),
    /** ADR-0028: a recoverable legal outcome; the screen reloads the versions or asks for the checkbox. */
    code: z.enum(["LEGAL_VERSION_CHANGED", "LEGAL_ACCEPTANCE_REQUIRED", "PASSWORD_POLICY_REJECTED", "INVALID_FIELDS"]).optional(),
    /** Only with INVALID_FIELDS. */
    fields: z.array(caregiverAccountClaimShapeFieldSchema).min(1).optional(),
    message: z.string().min(1).max(200),
  }).strict(),
]);
