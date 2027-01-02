import { z } from "zod";

import { pageNumberSchema } from "@/shared/pagination/page-number";
import { HOSPITAL_SEARCH_MAX_LENGTH, HOSPITAL_SEARCH_RESULT_LIMIT } from "@/shared/search/hospital-search";

import { hospitalNameSchema } from "@/modules/hospital-governance/schemas/hospital-governance-schemas";
import { thaiNationalIdSchema } from "@/modules/identity/schemas/identity-schemas";
import { workforceActivationModeSchema } from "@/modules/workforce/schemas/workforce-schemas";
import { familyNameSchema, givenNameSchema } from "@/shared/forms/person-name-schema";

const id = z.string().uuid().transform((value) => value.toLowerCase());
const reason = z.string().trim().min(1).max(500);
const pagination = { afterId: id.optional(), limit: z.number().int().min(1).max(100).default(50) };
export const serviceAreaParentSchema = z.object({ parentHospitalId: id }).strict();
export const serviceAreaAttachSchema = serviceAreaParentSchema.extend({ childHospitalId: id });
export const serviceAreaEndSchema = serviceAreaParentSchema.extend({
  areaId: id,
  confirm: z.literal(true),
  endReason: reason,
});
export const serviceAreaPageSchema = serviceAreaParentSchema.extend(pagination);
export const serviceAreaCandidatePageSchema = serviceAreaPageSchema.extend({
  query: z.string().trim().max(100).optional(),
});

// Parent OWNER Child facility onboarding (ADR-0018).
const childOwnerInvitee = {
  nationalId: thaiNationalIdSchema,
  givenName: givenNameSchema,
  familyName: familyNameSchema,
  mode: workforceActivationModeSchema,
};
export const childFacilityCreateSchema = serviceAreaParentSchema.extend({
  name: hospitalNameSchema,
  ...childOwnerInvitee,
  // Rendered per request; a replay returns the Child it already created.
  submissionNonce: z.uuid(),
});
export const childFacilityTargetSchema = serviceAreaParentSchema.extend({ childHospitalId: id });
export const childOwnerLinkIssueSchema = childFacilityTargetSchema.extend({ mode: workforceActivationModeSchema });
export const childOwnerInviteeSchema = childFacilityTargetSchema.extend(childOwnerInvitee);
export const childFacilityCancelSchema = childFacilityTargetSchema.extend({ confirm: z.literal(true), reason });
export const childFacilityRenameSchema = childFacilityTargetSchema.extend({
  name: hospitalNameSchema,
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
});
export const childOwnerInvitationResponseSchema = z.object({ membershipId: id }).strict();

// Platform ADMIN network governance (ADR-0015).
export const networkRoleSetSchema = z.object({
  hospitalId: id,
  kind: z.enum(["PARENT", "CHILD"]),
}).strict();
export const governedHospitalIdSchema = id;
export const networkRoleClearSchema = z.object({ hospitalId: id, confirm: z.literal(true) }).strict();
export const governedAreaPageSchema = serviceAreaPageSchema;
export const governedAreaEndSchema = z.object({ areaId: id, confirm: z.literal(true), endReason: reason }).strict();
export const governedAreaTransferSchema = z.object({
  areaId: id,
  toParentHospitalId: id,
  confirm: z.literal(true),
  reason,
}).strict();

// Platform ADMIN governance directory: one counted page per filter, optionally narrowed by name or code.
export const HOSPITAL_DIRECTORY_FILTER_VALUES = ["network", "pending", "retired"] as const;
export const HOSPITAL_DIRECTORY_PAGE_SIZE = 25;
export const HOSPITAL_DIRECTORY_SEARCH_MAX_LENGTH = HOSPITAL_SEARCH_MAX_LENGTH;
const directorySearch = z
  .string()
  .trim()
  .max(HOSPITAL_DIRECTORY_SEARCH_MAX_LENGTH)
  .optional()
  .transform((value) => value || undefined);
// Network-structure narrowing, applied only to the network view.
export const HOSPITAL_DIRECTORY_PLACEMENT_VALUES = ["all", "parent", "child_unplaced", "unclassified"] as const;
export const hospitalDirectoryQuerySchema = z.object({
  filter: z.enum(HOSPITAL_DIRECTORY_FILTER_VALUES).default("network"),
  placement: z.enum(HOSPITAL_DIRECTORY_PLACEMENT_VALUES).default("all"),
  value: directorySearch,
  page: pageNumberSchema,
}).strict();
export type HospitalDirectoryQuery = z.infer<typeof hospitalDirectoryQuerySchema>;

// Transfer target search: the first matches only; the ADMIN narrows by name or code.
export const HOSPITAL_TRANSFER_TARGET_SEARCH_LIMIT = HOSPITAL_SEARCH_RESULT_LIMIT;
export const transferTargetSearchSchema = z.object({ hospitalId: id, value: directorySearch }).strict();
